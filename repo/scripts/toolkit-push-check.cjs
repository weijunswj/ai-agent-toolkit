'use strict';

// Checks what a `git push` or a new pull request (`gh pr create`) would send, before it leaves the
// computer, because a pushed credential cannot be taken back: a credential on a line any sent commit
// adds (the shared formats in skills/secure-ci-cd/scripts/secret-patterns.cjs: fixed prefixes and
// exact lengths only, placeholders skipped, `secret-scan: allow <reason>` for a reviewed exception).
// Every commit is read, so a credential added and removed again within one push is still found.
// Plain-text findings are left to CI's plain-text check: they leak nothing.
// A refusal names the file, line and rule only: never any part of the matched text.
//
// In a repository that carries the personal-data guard, the same commits are also asked for personal data, by Toolkit's
// own copy of the guard's scanner (never the repository's) and with the answer the guard gives in CI (personalFindings).
// Left to CI: branch names, pull request text, tag messages and the rest that repo/docs/TOOLKIT-LOCAL-BRIDGE.md lists.
//
// What is sent: for a push, the commits of each pushed source (the refspec's local side, else HEAD)
// that the target remote does not already have (its remote-tracking refs; every remote's when no
// remote or a URL is named, or the named remote has none yet). A name that is no configured remote
// sends nothing. For a pull request, the commits of --head (else HEAD) not on the
// base branch (--base, else origin's default branch, else origin/main or origin/master). A folder that
// is not a repository is not checked; a folder that cannot be found is refused.
//
// The check runs before the whole shell command. When a `git commit` comes earlier in the same
// command and repository, what it could commit is checked too, marked "not committed yet": the staged
// and unstaged tracked changes and, after a `git add` there, the untracked files git does not ignore.
// That is a superset of the real commit. A `git merge`, `cherry-pick`, `revert`, `am` or `rebase`
// earlier in the same command and repository refuses the push, since what it adds cannot be foreseen.
//
// A Codex call that names no folder (no `workdir`, and no `cd` or `git -C` to a full path) gives only
// the chat's folder, and the command may run in another working tree of the same repository. Then
// (`folderConfirmed: false`) a folder that is not a repository is refused (FOLDER_UNCONFIRMED). With
// more than one working tree reachable from it (the one holding it and any nested below it), so is a
// source the chat's folder cannot find; a push or pull request of HEAD is checked in every one of
// those working trees and goes only when each passes, unless an earlier step of the same command
// could move HEAD or a relative `cd` moved the unknown folder, which is refused; when the same command commits first, what it could commit is
// read in the working tree that has the pushed branch checked out, and any other source is refused.
// With one working tree, the check runs as for a named folder.
//
// When it cannot check (git is not found or cannot run, the check takes longer than 30 seconds for one
// shell command, a setting cannot be read, no base branch is found), it returns the cause as
// `unchecked`, and the attribution guard refuses the push with that cause and the way through. The guard
// runs this module in its own timed node process (toolkit-attribution-guard.cjs), so a copy that throws
// or never finishes loading refuses the push too. It moves feedback earlier and does not replace CI or
// GitHub push protection.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BUDGET_MS = 30000;
const MAX_LISTED = 10;
const MAX_PENDING_FILE_BYTES = 1024 * 1024;
const MAX_READ_BYTES = 1024 * 1024 * 1024; // of one file, as the personal-data guard's own reads in CI
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const REV_OPTIONS = new Set(['--branches', '--tags']);

class CheckSkipped extends Error {}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function isFolder(folder) {
  try { return typeof folder === 'string' && fs.statSync(folder).isDirectory(); } catch { return false; }
}

const FOLDER_MISSING = 'Toolkit could not find the folder this push or pull request runs in, so it could not check what would be sent and refused it. If the same command creates that folder first (`git clone`, `mkdir`, `git worktree add`), run that step as its own command, then the push. Otherwise check the folder in `cd` or `git -C` (`~/...`, and on Windows `C:/...` and Git Bash `/c/...`, all work).';
const FOLDER_UNREADABLE = 'Toolkit could not read the folder this push or pull request runs in, because it is written with a variable or a command the same command line does not set (such as `$(...)` or `$REPO`), so it could not check what would be sent and refused it. Write the folder out (`~/...` works), or run the command from inside that folder.';
const SOURCE_UNKNOWN = 'This command changes branches or commits before the push in the same command, and the branch it pushes does not exist yet, so Toolkit cannot tell what the push would send. Run the push as its own command after this finishes.';
const FOLDER_UNCONFIRMED = 'Codex did not say which folder this command runs in, and Toolkit could not tell from the chat\'s folder what this push or pull request would send, so it refused it. Run the commit and the push as separate commands and name the branch (`git push <remote> <branch>`), or name the folder first with `git -C <full path>` or `cd <full path>`.';

// An environment value by name, ignoring case on Windows as Windows does.
function environmentValue(environment, name, windows) {
  if (!windows) return environment[name];
  const key = Object.keys(environment).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : environment[key];
}

// The git program by absolute path, or '' when there is none. A bare `git` would make the operating
// system search for it, and on Windows that search also looks in the folder the check runs git in, so
// a git.exe inside the repository being pushed could run. In order: TOOLKIT_GIT_PATH (absolute, a
// file), each absolute PATH entry other than that folder, then the usual install locations.
function resolveGit(folder, { environment = process.env, platform = process.platform, exists = isFile } = {}) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const name = windows ? 'git.exe' : 'git';
  const same = (left, right) => (windows ? left.toLowerCase() === right.toLowerCase() : left === right);
  const own = folder ? paths.resolve(folder) : '';
  const candidates = [];
  const configured = environmentValue(environment, 'TOOLKIT_GIT_PATH', windows);
  if (configured && paths.isAbsolute(configured)) candidates.push(configured);
  for (const entry of String(environmentValue(environment, 'PATH', windows) || '').split(windows ? ';' : ':')) {
    const directory = entry.trim().replace(/^"(.*)"$/, '$1');
    if (directory && paths.isAbsolute(directory) && !same(paths.resolve(directory), own)) candidates.push(paths.join(directory, name));
  }
  if (windows) {
    for (const root of [environmentValue(environment, 'ProgramFiles', true), environmentValue(environment, 'ProgramW6432', true)]) {
      if (root && paths.isAbsolute(root)) candidates.push(paths.join(root, 'Git', 'cmd', name), paths.join(root, 'Git', 'bin', name));
    }
    const local = environmentValue(environment, 'LOCALAPPDATA', true);
    if (local && paths.isAbsolute(local)) candidates.push(paths.join(local, 'Programs', 'Git', 'cmd', name));
  } else candidates.push('/usr/bin/git', '/usr/local/bin/git');
  return candidates.find((candidate) => exists(candidate)) || '';
}

function timeLeft(deadline) {
  const left = deadline - Date.now();
  if (left <= 0) throw new CheckSkipped('it took longer than 30 seconds');
  return left;
}

function runGit(folder, args, deadline, spawn, { input, encoding = 'utf8', maxBuffer = MAX_OUTPUT_BYTES } = {}) {
  const left = timeLeft(deadline);
  const result = spawn('git', ['--no-optional-locks', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', ...args], { cwd: folder, encoding, windowsHide: true, timeout: left, maxBuffer, input });
  // Output over the limit also ends with a signal and no status, so it is told apart first.
  if (result.error?.code === 'ENOBUFS') throw new CheckSkipped(`git wrote more than ${maxBuffer / 1024 / 1024} MB, more than the check reads`);
  if (result.error?.code === 'ETIMEDOUT' || (result.signal && result.status === null)) throw new CheckSkipped('it took longer than 30 seconds');
  if (result.error) throw new CheckSkipped(`git could not run (${result.error.code || 'error'})`);
  return result;
}

const shortSha = (sha) => sha.slice(0, 7);
const lines = (text) => String(text).split('\n').map((line) => line.replace(/\r$/, '')).filter(Boolean);
const looksLikeUrl = (remote) => /[:/\\]/.test(remote);

// A path as git prints it in a diff header: C-style quotes undone, and the tab git adds after a name
// with spaces dropped.
function diffPath(text) {
  const value = text.replace(/\t$/, '');
  if (!value.startsWith('"')) return value;
  try { return JSON.parse(value); } catch { return value.slice(1, -1); }
}

// Added lines per commit and file from `git log -p -U0 --format=%x00%H`:
// [{ commit, file, lines: [{ line, text }] }]. Hunk sizes are followed, so an added line that itself
// starts with "+++" is never read as a file header.
function addedLines(patch) {
  const changes = [];
  let commit = ''; let current = null; let line = 0; let oldLeft = 0; let newLeft = 0;
  for (const raw of patch.split('\n')) {
    const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (oldLeft > 0 || newLeft > 0) {
      if (text.startsWith('+')) { if (current) current.lines.push({ line, text: text.slice(1) }); line += 1; newLeft -= 1; }
      else if (text.startsWith('-')) oldLeft -= 1;
      else if (text.startsWith(' ')) { line += 1; oldLeft -= 1; newLeft -= 1; }
      continue;
    }
    if (text.startsWith('\0')) { commit = text.slice(1).trim(); current = null; continue; }
    if (text.startsWith('+++ ')) {
      const name = diffPath(text.slice(4));
      current = name === '/dev/null' ? null : { commit, file: name.replace(/^b\//, ''), lines: [] };
      if (current) changes.push(current);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      line = Number(hunk[2]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
  return changes;
}

function secretFindings(changes, patterns) {
  const findings = [];
  for (const { commit, file, lines: added, pending } of changes) {
    for (const finding of patterns.scanLines(added)) findings.push(`${file}:${finding.line} (${pending ? 'not committed yet' : `commit ${shortSha(commit)}`}): ${finding.label}`);
  }
  return findings;
}

// Two folders are one, ignoring case on Windows as Windows does.
function samePath(left, right) {
  const [a, b] = [path.resolve(left), path.resolve(right)];
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// git commands that make commits Toolkit cannot foresee when they run before a push in the same
// shell command. `git pull` is not one: what it brings in is already on a remote.
const UNFORESEEN = new Set(['merge', 'cherry-pick', 'revert', 'am', 'rebase']);
const DIFF_OPTIONS = ['-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-filter=d', '--src-prefix=a/', '--dst-prefix=b/'];

// What earlier git commands of the same shell command did in this repository: { add, commit, adds, messages,
// unforeseen, created, steps } from `preceding` ([{ folder, sub, paths, message }] in command order, toolkit-push-reader.cjs), each folder
// matched to the repository by its own top folder. `created` maps each branch a step creates
// (`sub: 'create'`, with `name` and `start`) to its start point; `steps` counts every step.
function precedingIn(root, preceding, deadline, spawn) {
  const tops = new Map();
  const same = (folder) => {
    const resolved = path.resolve(folder);
    if (!tops.has(resolved)) {
      const probe = samePath(resolved, root) ? { status: 0, stdout: root } : runGit(resolved, ['rev-parse', '--show-toplevel'], deadline, spawn);
      tops.set(resolved, probe.status === 0 && samePath(lines(probe.stdout)[0] || '', root));
    }
    return tops.get(resolved);
  };
  const found = { add: false, commit: false, adds: [], messages: [], unforeseen: '', created: new Map(), steps: 0 };
  for (const { folder, sub, name, start, paths, message } of preceding) {
    if (!same(folder)) continue;
    found.steps += 1;
    if (sub === 'create' && name && start) found.created.set(name, start);
    else if (sub === 'add' || sub === 'stage') { found.add = true; found.adds.push({ folder, paths }); }
    else if (sub === 'commit') { found.commit = true; found.messages.push(message); }
    else if (UNFORESEEN.has(sub) && !found.unforeseen) found.unforeseen = sub;
  }
  return found;
}

// The working trees of the repository at `root`, from `git worktree list --porcelain -z`:
// [{ folder, branch }], `branch` the checked-out ref or '' when detached. A bare entry is left out.
function workingTrees(root, deadline, spawn) {
  const listed = runGit(root, ['worktree', 'list', '--porcelain', '-z'], deadline, spawn);
  if (listed.status !== 0) throw new CheckSkipped('git could not list the working trees');
  const trees = [];
  let current = null;
  for (const field of String(listed.stdout).split('\0')) {
    if (field.startsWith('worktree ')) trees.push(current = { folder: path.resolve(field.slice(9)), branch: '', bare: false });
    else if (current && field.startsWith('branch ')) current.branch = field.slice(7);
    else if (current && field === 'bare') current.bare = true;
  }
  return trees.filter((tree) => !tree.bare).map(({ folder, branch }) => ({ folder, branch }));
}

// A source that names the current branch rather than a branch of its own: HEAD or @, and what
// follows from them (HEAD~1, @{u}).
const followsHead = (source) => /^(?:HEAD|@)(?:$|[~^@{])/i.test(source);

// Whether `inner` is `outer` or a folder below it.
function within(inner, outer) {
  const relative = path.relative(path.resolve(outer), path.resolve(inner));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// The working trees a Codex call from the chat's folder can run in: the one holding that folder and
// any nested below it. Codex Desktop refuses a workdir outside the chat's folder (Windows error 267,
// invalid directory), so a working tree elsewhere, such as a sibling worktree of the same
// repository, is not where the command runs.
function reachableTrees(trees, chatFolder) {
  return trees.filter((tree) => within(chatFolder, tree.folder) || within(tree.folder, chatFolder));
}

// For a target whose folder Codex did not name (`folderConfirmed: false`), the working trees whose
// changes the push can carry: { root }, { roots } or { refusal }. It matters only when the same
// command commits first or the source is HEAD, and only when more than one working tree is reachable
// from the chat's folder (reachableTrees); otherwise the chat's folder is the one. With several, a
// HEAD source is checked in every one of them (each working tree has its own HEAD) only when the
// whole line is a single plain git command (`plainGit`); every other line is refused. After a commit
// in the same command, each source must be a branch exactly one working tree has checked out, and
// that working tree is read. Otherwise the commit's folder cannot be told and the push is refused: a
// branch none has checked out (a `git checkout` or `git tag` earlier in the same command could put
// the commit on it wherever the command runs), `--all` or `--tags`, and sources held in more than one
// working tree.
function unconfirmedFolder(root, target, sources, deadline, spawn) {
  const head = sources.some(followsHead);
  if (!head && !target.preceding?.length) return { root };
  const trees = reachableTrees(workingTrees(root, deadline, spawn), target.folder);
  if (trees.length <= 1) return { root };
  // A working tree whose folder is gone (one `git worktree prune` would drop) is not where it runs.
  if (head) return target.preceding?.length || !target.plainGit ? { refusal: FOLDER_UNCONFIRMED } : { roots: trees.map((tree) => tree.folder).filter(isFolder) };
  const folders = [];
  for (const source of sources) {
    if (REV_OPTIONS.has(source)) return { refusal: FOLDER_UNCONFIRMED };
    const ref = source.startsWith('refs/') ? source : `refs/heads/${source}`;
    const holders = trees.filter((tree) => tree.branch === ref);
    if (!holders.length) return { refusal: FOLDER_UNCONFIRMED };
    for (const tree of holders) if (!folders.some((known) => samePath(known, tree.folder))) folders.push(tree.folder);
  }
  return folders.length === 1 ? { root: folders[0] } : { refusal: FOLDER_UNCONFIRMED };
}

// Whether the folder is in a repository with a single working tree reachable from it
// (reachableTrees). Not a repository: false.
function singleWorkingTree(folder, deadline, spawn) {
  const top = runGit(folder, ['rev-parse', '--show-toplevel'], deadline, spawn);
  return top.status === 0 && reachableTrees(workingTrees(path.resolve(lines(top.stdout)[0]), deadline, spawn), folder).length <= 1;
}

// The working-tree file a pending change reads, or '' when it is missing, too big or binary.
function workingText(root, file) {
  try {
    const full = path.join(root, file);
    const stat = fs.statSync(full);
    if (!stat.isFile() || stat.size > MAX_PENDING_FILE_BYTES) return '';
    const text = fs.readFileSync(full, 'utf8');
    return text.includes('\0') ? '' : text;
  } catch { return ''; }
}

// What a `git commit` earlier in the same shell command could add: a superset of the real commit,
// read before it runs. The staged and the unstaged tracked changes, and, after a `git add` in the
// same command, the untracked files git does not ignore (text files up to 1 MB). Each change is
// marked pending.
function pendingChanges(root, { add }, deadline, spawn) {
  const changes = [];
  for (const args of [['diff', '--cached', ...DIFF_OPTIONS, '--'], ['diff', ...DIFF_OPTIONS, '--']]) {
    const diff = runGit(root, args, deadline, spawn);
    if (diff.status !== 0) throw new CheckSkipped('git could not read the changes about to be committed');
    for (const change of addedLines(diff.stdout)) changes.push({ ...change, pending: true });
  }
  if (add) {
    const listed = runGit(root, ['ls-files', '--others', '--exclude-standard', '-z'], deadline, spawn);
    if (listed.status !== 0) throw new CheckSkipped('git could not list the files about to be added');
    for (const file of String(listed.stdout).split('\0').filter(Boolean)) {
      timeLeft(deadline);
      const text = workingText(root, file);
      if (text) changes.push({ commit: '', file, pending: true, lines: text.split('\n').map((value, index) => ({ line: index + 1, text: value.replace(/\r$/, '') })) });
    }
  }
  return changes;
}

// The bytes `git add` would take from the working folder; null for a folder or a file that is gone.
function workingBytes(full, place) {
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (stat?.size > MAX_READ_BYTES) throw new CheckSkipped(`${place} is larger than 1 GB, more than the check reads; leave it out of the commit`);
  if (stat?.isSymbolicLink()) return Buffer.from(fs.readlinkSync(full));
  return stat?.isFile() ? fs.readFileSync(full) : null;
}

// A message as the push reader gives it: [{ text }, { file } or { kept }], or why it is not read, which refuses.
function messageText(message, git, root) {
  const unread = (cause) => { throw new CheckSkipped(`the message of the commit in this command could not be read before it runs, because ${cause}; nothing of the command has run yet, so run it as two: first the commit on its own, then the push`); };
  const read = (file) => workingText(path.dirname(file), path.basename(file)) || unread('its file is not there, or is no text of up to 1 MB');
  return typeof message === 'string' ? unread(message) : message.map(({ text, file, kept }) => {
    if (kept === 'HEAD') return git.text(['log', '-1', '--no-show-signature', '--encoding=UTF-8', '--format=%B']);
    if (!kept) return text ?? read(file);
    const files = lines(git.text(['rev-parse', '--git-path', 'MERGE_MSG', '--git-path', 'SQUASH_MSG'])).map((name) => path.resolve(root, name)).filter((name) => fs.existsSync(name));
    return files.length ? files.map(read).join('\n') : unread('git keeps no message for it');
  }).join('\n');
}

// Whether a hook in this folder may change a commit's message: any of its two but the guard's own, which only reads it.
function changesMessages(folder) {
  const { HOOK_MARKER } = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
  return isFolder(folder) && fs.readdirSync(folder).some((name) => /^(?:prepare-)?commit-msg(?:\.exe|\.pre-personal-data-guard)?$/.test(name) && !workingText(folder, name).includes(HOOK_MARKER));
}

const GUARD_CONFIG = '.github/personal-data-guard.json';
const PENDING = 'not committed yet: ';

// What the repository's guard would refuse in the commits being sent (`sources` but `not`) and in what a commit earlier in
// the command could add (`earlier`): { items, newer, hooked }, `newer` when settings are of a shape only CI knows, `hooked` when a hook may change a message later. Each
// source is read with the settings committed on it, held to the base's as in CI; with none on either, as in a first push that
// goes in parts, with HEAD's. No text is read after `deadline`.
function personalFindings({ root, sources, not, bases, earlier }, scanner, deadline, spawn) {
  const git = new scanner.GitReader(root, { spawn: (_git, args, { cwd, input, maxBuffer }) => runGit(cwd, args, deadline, spawn, { input, encoding: 'buffer', maxBuffer }) });
  const names = (not ? sources : []).flatMap((source) => (REV_OPTIONS.has(source) ? lines(git.text(['for-each-ref', '--format=%(refname)', source === '--tags' ? 'refs/tags' : 'refs/heads'])) : [source]));
  const asked = [...names, ...[...names, ...bases, 'HEAD'].map((rev) => `${rev}:${GUARD_CONFIG}`)];
  const found = git.text(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${asked.join('\n')}\n` }).split('\n').map((line) => /^([0-9a-f]+) (tag|blob)$/.exec(line) || []);
  const settings = found.slice(names.length, asked.length).map(([, sha]) => sha);
  const base = settings.slice(names.length, -1).find(Boolean);
  const texts = git.blobs(settings.filter(Boolean));
  const result = { items: [], newer: false };
  const parse = (text) => { try { return scanner.parseConfig(text, GUARD_CONFIG); } catch (error) { if (error.newer) return error; throw error; } };
  const read = (text) => { const config = parse(text); return config.newer ? null : config; };
  let held = null;
  try { held = base ? read(texts.get(base).toString('utf8')) : null; } catch { /* as in CI, the change's own count */ }
  const scan = (text, ask) => {
    const config = read(text);
    if (!config) { result.newer = true; return; }
    const guard = new scanner.PersonalDataGuard({ config, git, beforeText: () => timeLeft(deadline) });
    if (held) guard.useBaseConfig(held);
    ask(guard, config);
    for (const { place, line, rule } of guard.findings) result.items.push(`${place}${line ? `:${line}` : ''}: ${scanner.RULES[rule].text} (${rule})`);
  };
  const groups = new Map();
  names.forEach((name, index) => { const sha = settings[index] || base || settings.at(-1); if (sha) groups.set(sha, [...(groups.get(sha) || []), index]); });
  for (const [sha, members] of groups) {
    scan(texts.get(sha).toString('utf8'), (guard) => {
      for (const index of members) if (found[index][2] === 'tag' && sources.includes(names[index])) guard.peelTag(found[index][1]);
      guard.scanCommits(git.revList(['--not', ...not], members.map((index) => names[index])));
    });
  }
  const own = settings.at(-1) || base;
  const text = !earlier.commit ? '' : own ? texts.get(own).toString('utf8') : workingText(root, GUARD_CONFIG);
  if (text) {
    scan(text, (guard, { scope }) => {
      if (scope.commit_messages) guard.scanMessage(`${PENDING}commit message`, earlier.messages.map((message) => messageText(message, git, root)).join('\n'), scanner.authorAddress);
      result.hooked = changesMessages(path.resolve(root, lines(git.text(['rev-parse', '--git-path', 'hooks']))[0]));
      guard.scanStaged(PENDING);
      const changed = git.diffTree(['diff-files', '-z', '--raw', '--no-abbrev']).filter(({ status }) => status !== 'D');
      const untracked = (folder, paths) => runGit(folder, ['--icase-pathspecs', 'ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ...paths], deadline, spawn);
      // What no `git add` names stops nothing; where git cannot tell, every new file counts.
      const taken = ({ folder, paths }) => {
        if (paths && !paths.length) return [];
        const named = paths && untracked(folder, paths);
        return (named?.status === 0 ? named : untracked(root, ['.'])).stdout.split('\0').filter(Boolean);
      };
      const added = [...new Set(earlier.adds.flatMap(taken))].map((file) => ({ path: file }));
      const before = git.blobsOf(changed.map((change) => ({ ...change, newSha: '' })));
      for (const { path: file, oldSha } of [...changed, ...added]) {
        const bytes = workingBytes(path.join(root, file), guard.placeForPath(file, PENDING));
        if (!bytes) continue;
        if (!oldSha) guard.scanPath(file, PENDING);
        guard.scanFile(file, bytes, before.has(oldSha) ? [before.get(oldSha)] : [], PENDING);
      }
    });
  }
  return result;
}

function refusalText(secrets, personal, action, pending = false) {
  const items = [...secrets, ...personal];
  const listed = items.slice(0, MAX_LISTED).map((item) => `  ${item}`);
  if (items.length > MAX_LISTED) listed.push(`  ...and ${items.length - MAX_LISTED} more.`);
  const advice = [];
  if (secrets.length) advice.push('Credentials: take each one out of the commits being sent (each item names its commit), and treat it as exposed if it was real. For a reviewed false positive, add `secret-scan: allow <reason>` on that line.');
  if (personal.length) advice.push(`Personal data: nothing was sent, so change the commits themselves (amend or rebase them; a later commit does not take it out). Use a reserved fake such as name@example.com, or put a test value together when the test runs. For a reviewed exception, add \`personal-data-guard: allow <reason>\` on that line; a file the guard cannot read goes in not_scanned in ${GUARD_CONFIG}, with a reason.`);
  if (pending) advice.push('This command commits before it sends, so Toolkit also checked the changes about to be committed (marked "not committed yet"). If that file will not be in this commit, run the commit and the push as separate commands. A commit that mends any of this is not made yet when this check runs, so run it on its own first, then the push.');
  return [`Toolkit checked what this ${action} would send and found ${items.length} item(s) to fix first:`, ...listed, ...advice, `Then ${action === 'push' ? 'push' : 'open the pull request'} again.`].join('\n');
}

function why(error) {
  return error instanceof CheckSkipped || error?.name === 'GuardError' ? error.message : `the check failed (${error?.code || error?.name || 'error'})`;
}

// { refusal } or { unchecked: cause } (or {}, or { note } for the agent on a push that goes on) for one outgoing change set. target is
//   { folder, remote?, sources?: [rev...] }               for a push, or
//   { folder, pullRequest: true, base?, sources?: [rev] } for a pull request.
// A missing or empty `sources` means HEAD.
// `deadline` (a Date.now() time) shares one budget across every target of one shell call; without
// it the budget starts now. `git` finds the git program (tests replace it).
function checkOutgoing(target, {
  spawn: spawnProgram = spawnSync,
  patterns = () => require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs'),
  scanner = () => require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs'),
  budgetMs = BUDGET_MS,
  deadline = Date.now() + budgetMs,
  git = resolveGit
} = {}) {
  let sources = target.sources?.length ? target.sources : ['HEAD'];
  // A source git would read as an option is never passed on.
  if (sources.some((source) => source.startsWith('-') && !REV_OPTIONS.has(source))) return {};
  // A folder Toolkit cannot find is refused rather than let through unchecked: either it does not
  // exist yet (made earlier in the same command, so the push can run as its own command after it),
  // or it is written in a form the check cannot read (a variable or a command substitution).
  if (!isFolder(target.folder)) return { refusal: /[$%`]/.test(String(target.folder)) ? FOLDER_UNREADABLE : FOLDER_MISSING };
  try {
    const program = git(target.folder);
    if (!program) throw new CheckSkipped('git was not found');
    // Every git call below runs this absolute path, never a name the system looks up.
    const spawn = (_name, args, options) => spawnProgram(program, args, options);
    // One call for the repository folder and the pushed commits.
    const revsOf = (list) => list.map((source) => (REV_OPTIONS.has(source) ? source : `${source}^{commit}`));
    let probe = runGit(target.folder, ['rev-parse', '--show-toplevel', ...revsOf(sources)], deadline, spawn);
    // A source that is not a commit yet. A branch an earlier step of the same shell command creates
    // (`checkout -b`, `switch -c`, `branch`, `worktree add -b`) is read at its start point, since that
    // is what the push will send. With a commit earlier in the same shell command (a first commit in
    // a new repository, say) only what it could commit is checked. After any other earlier git step
    // in this repository the push is refused, since that step could make the branch; with none, the
    // push fails on its own. Not a repository: nothing to check. When Codex did not name the folder,
    // the chat's folder may simply be the wrong one, so either is refused instead, unless the chat's
    // folder is in a repository with one working tree, which is then the one.
    let committed = true;
    if (probe.status !== 0) {
      if (target.folderConfirmed === false && !singleWorkingTree(target.folder, deadline, spawn)) return { refusal: FOLDER_UNCONFIRMED };
      if (!target.preceding?.length) return {};
      const top = runGit(target.folder, ['rev-parse', '--show-toplevel'], deadline, spawn);
      if (top.status !== 0) return {};
      const here = path.resolve(lines(top.stdout)[0]);
      const steps = (target.preceding || []).map((entry) => (entry.folderConfirmed === false ? { ...entry, folder: here } : entry));
      const before = steps.length ? precedingIn(here, steps, deadline, spawn) : { steps: 0, created: new Map() };
      const started = sources.map((source) => before.created.get(source) || source);
      if (started.some((source, index) => source !== sources[index])) {
        const again = runGit(target.folder, ['rev-parse', '--show-toplevel', ...revsOf(started)], deadline, spawn);
        if (again.status === 0) { probe = again; sources = started; }
      }
      if (probe.status !== 0) {
        if (before.commit) { probe = top; committed = false; }
        else if (before.steps) return { refusal: SOURCE_UNKNOWN };
        else return {};
      }
    }
    const out = lines(probe.stdout);
    let root = path.resolve(out[0]);
    if (target.folderConfirmed === false) {
      const found = unconfirmedFolder(root, target, sources, deadline, spawn);
      if (found.refusal) return { refusal: found.refusal };
      // The command may run in any of these working trees, so each one is checked within the same
      // budget, and the push goes only when every one passes: a refusal wins, then a cause it could not check.
      if (found.roots) {
        const results = [];
        for (const folder of found.roots) {
          const result = checkOutgoing({ ...target, folder, folderConfirmed: true, sources }, { spawn: spawnProgram, patterns, scanner, deadline, git });
          if (result.refusal) return result;
          results.push(result);
        }
        return results.find((result) => result.unchecked) || results.find((result) => result.note) || {};
      }
      root = found.root;
    }
    // Earlier git commands in the same shell command, in this repository: a commit Toolkit cannot
    // foresee refuses the push; a plain commit adds what it could commit to what is checked. A step
    // whose folder Codex did not name counts as this repository's, and a message file it names from there is not read.
    const preceding = (target.preceding || []).map((entry) => (entry.folderConfirmed === false ? { ...entry, folder: root, paths: null, message: Array.isArray(entry.message) && entry.message.some(({ loose }) => loose) && !samePath(path.resolve(out[0]), root) ? 'the folder it runs in is not certain' : entry.message } : entry));
    const earlier = preceding.length ? precedingIn(root, preceding, deadline, spawn) : {};
    const action = target.pullRequest ? 'pull request' : 'push';
    if (earlier.unforeseen) {
      return { refusal: `This command runs \`git ${earlier.unforeseen}\` before the ${action} in the same command, so Toolkit cannot tell what the ${action} would send. Run the ${action === 'push' ? 'push' : '`gh pr create`'} as its own command after this finishes.` };
    }
    const home = `refs/remotes/${target.remote && !looksLikeUrl(target.remote) ? target.remote : 'origin'}`;
    const candidates = [target.base, 'HEAD', 'main', 'master'].filter(Boolean).map((name) => `${home}/${name}`);
    let range = null;
    if (committed && target.pullRequest) {
      const found = new Set(lines(runGit(root, ['for-each-ref', '--format=%(refname)', ...candidates], deadline, spawn).stdout));
      const base = candidates.find((ref) => found.has(ref));
      if (!base) return { unchecked: 'no base branch was found on origin' };
      range = [...sources, '--not', base];
    } else if (committed) {
      // What the named remote already has; for no remote, a URL or a configured remote with no
      // remote-tracking refs yet (new or empty), what any remote has, so history another remote
      // already holds is not read again. A name that is no configured remote sends nothing: git
      // refuses the push on its own.
      const named = target.remote && !looksLikeUrl(target.remote);
      let remotes = '--remotes';
      if (named) {
        const configured = runGit(root, ['remote'], deadline, spawn);
        if (configured.status !== 0) throw new CheckSkipped('git could not list the remotes');
        if (!lines(configured.stdout).includes(target.remote)) return {};
        const tracked = runGit(root, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/${target.remote}/`], deadline, spawn);
        if (lines(tracked.stdout).length) remotes = `--remotes=${target.remote}`;
      }
      range = [...sources, '--not', remotes];
    }
    let sent = [];
    if (range) {
      const log = runGit(root, ['log', '-p', '-U0', '--format=%x00%H', ...DIFF_OPTIONS.slice(1), ...range, '--'], deadline, spawn);
      if (log.status !== 0) throw new CheckSkipped('git could not read the commits being sent');
      sent = addedLines(log.stdout);
    }
    const pending = earlier.commit ? pendingChanges(root, earlier, deadline, spawn) : [];
    const changes = [...sent, ...pending];
    const secrets = changes.length ? secretFindings(changes, patterns()) : [];
    let personal = { items: [] };
    try {
      // A new pull request sends what its remote lacks: commits pushed before, in parts say, were read then.
      const not = range && [range.at(-1), ...(target.pullRequest ? ['--remotes=origin'] : [])];
      personal = personalFindings({ root, sources, not, bases: candidates, earlier }, scanner(), deadline, spawn);
    } catch (error) { if (!secrets.length) return { unchecked: `personal data: ${why(error)}` }; }
    if (secrets.length || personal.items.length) return { refusal: refusalText(secrets, personal.items, action, Boolean(earlier.commit)) };
    return personal.newer ? { note: `Toolkit did not check this ${action} for personal data: ${GUARD_CONFIG} is of a newer shape than this Toolkit knows, so only the check on GitHub judges it. Look through the commits yourself, and run \`setup toolkit\` to update Toolkit.` } : personal.hooked ? { note: 'A hook of this repository may change the message of the commit in this command after Toolkit read it for personal data, so only the check on GitHub judges the message as it ends up.' } : {};
  } catch (error) {
    return { unchecked: why(error) };
  }
}

module.exports = Object.freeze({ BUDGET_MS, FOLDER_MISSING, FOLDER_UNCONFIRMED, FOLDER_UNREADABLE, MAX_LISTED, addedLines, checkOutgoing, diffPath, resolveGit });
