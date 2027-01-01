#!/usr/bin/env node
'use strict';

// `toolkit store`: every evidence store step in one command that checks itself, so one permission
// line per host can let it run without asking.
//
//   node repo/scripts/toolkit-store.cjs status               --store <folder> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs sync                 --store <folder> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs save                 --store <folder> --path <store path>... --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs move                 --store <folder> --from <store path> --to <store path> --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs merge-branch         --store <folder> --branch <name> --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs delete-merged-branch --store <folder> --branch <name> [--repo-root <checkout>] [--json]
//
// Every subcommand first runs the same pre-flight and writes nothing when any part fails: the merged binding on this
// computer, a full clone of that store on its bound branch with no config of its own that can change a step, Git by its
// full path with hooks, pathspec magic, grafts and replace refs off, and GitHub's word that the store is private,
// writable and has the bound branch as its default. repo/docs/TOOLKIT-LOCAL-BRIDGE.md has each check, how each step
// ends and what to do next.
//
// status   read-only: the checks above, clean or not, ahead or behind the last fetch.
// sync     fetches the bound branch and fast-forwards only, and cancels a half-done merge somebody left there.
// save     stages only the named paths (adds and changes, never deletions) inside the binding's store
//          path, archives/ or evidence/, secret-scans exactly the staged content and the message,
//          commits that and nothing else that is staged, sends the bound branch and reads it back with one
//          fetch. A file the text scan cannot read (over 5 MB, binary, not UTF-8) is refused. Run again with
//          nothing new, it sends the commits an earlier run kept, or says the files are already stored. A file
//          under a named path that Git would leave out (an ignored one, one in other letters, a link) stops the
//          save, which names it; one another program keeps writing is saved as it was read, and is in left_out.
// move     reorganises with `git mv` only, so content is kept; the target is inside the same folders, and
//          what a save would leave out stops it too. Run again, it finishes and sends the move an earlier run
//          began, or says already_moved. left_out names every text at either place that is not in the store there.
// merge-branch          merges a store branch with a merge commit, deleting no file and writing in no other folder.
//                       Run again, it pushes the merge an earlier run kept.
// delete-merged-branch  deletes a store branch, never the bound one, only while GitHub shows its tip in the bound branch.
//
// It never force-pushes, mirrors, rebases or resets anything on the remote, never pushes a branch but
// the bound one (except the checked branch delete), never touches another repository and never runs a
// program the caller names. It never deletes a file: a deletion by any subcommand, or in any commit
// checked before a push, is refused. A secret finding names file, line and rule only, never the text.
//
// Exit codes: 0 done, 1 stopped (nothing pushed unless the line says so), 2 usage.

const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { githubSlug } = require('./toolkit-permissions.cjs');
const governanceState = require('./toolkit-governance-state.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { remoteGroupRefusal } = require('./toolkit-push-destinations.cjs');
const { scanText } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');
const { resolveGit } = require('../../skills/secure-ci-cd/scripts/local-security-scan.cjs');
const { takeLock, lockState } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { plainGit } = require('./toolkit-git-words.cjs');
const { StoreBudget, gitSaid, noReason, readFailure } = require('./toolkit-store-push.cjs');
const { removeHeld } = require('./toolkit-held-remove.cjs');

class StoreError extends Error {
  constructor(stopped, next, exitCode = 1) { super(`Stopped: ${stopped} Next: ${next}`); this.exitCode = exitCode; this.stopped = stopped; this.next = next; }
}

const COMMANDS = Object.freeze(['status', 'sync', 'save', 'move', 'merge-branch', 'delete-merged-branch']);
// Every flag each subcommand takes. A test pins this table, so a new flag fails until someone
// decides whether the store permission line may still cover it.
const VALUE_FLAGS = Object.freeze({
  status: ['--store', '--repo-root'],
  sync: ['--store', '--repo-root'],
  save: ['--store', '--repo-root', '--path', '--message'],
  move: ['--store', '--repo-root', '--from', '--to', '--message'],
  'merge-branch': ['--store', '--repo-root', '--branch', '--message'],
  'delete-merged-branch': ['--store', '--repo-root', '--branch'],
});

const BRANCH = /^(?![-/.])[A-Za-z0-9._/-]{1,200}(?<![/.])$/;
const MAX_BLOB_BYTES = 5 * 1024 * 1024;
const MESSAGE = /^[^\0-\x1f\x7f]{1,200}$/;
// The only keys the store checkout's own config may hold (git lowercases section and key names).
const PLAIN_CONFIG = /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|precomposeunicode|autocrlf|safecrlf|eol|longpaths|checkstat|trustctime)|extensions\.(?:objectformat|worktreeconfig)|remote\.origin\.(?:url|pushurl|fetch)|branch\..+\.(?:remote|merge)|user\.(?:name|email)|gc\.auto)$/;
// The GIT_* variables kept from the caller's environment: the user's own ssh setup. Every other one
// (GIT_DIR, GIT_CONFIG_*, GIT_EXEC_PATH and the rest) could point Git at other data or programs.
const KEPT_GIT_ENVIRONMENT = new Set(['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT']);
// Keys in the user's global or system config that would widen what a push sends or where. The rest
// of the user's own config (credential helper, ssh command, signing) is the user's and is trusted.
const WIDENING_CONFIG = /^(?:remote\.origin\.(?!(?:url|pushurl|fetch)$)[^.]+|remote\.pushdefault|push\.(?:followtags|recursesubmodules|pushoption))$/;
// Pinned on every call: the commit-graph file is ignored (grafts are pinned by environment and
// replace refs by GIT_NO_REPLACE_OBJECTS), so ancestry and the fast-forward test read real commits.
// Git LFS is off: it would store a pointer in place of a file's text, and what that points to is never
// sent from here.
const LFS_OFF = Object.freeze(['filter.lfs.clean=', 'filter.lfs.smudge=', 'filter.lfs.process=', 'filter.lfs.required=false']);
const PINNED_CONFIG = Object.freeze(['core.fsmonitor=false', 'core.commitGraph=false', ...LFS_OFF, 'push.followTags=false', 'push.recurseSubmodules=no', 'fetch.recurseSubmodules=false', 'gc.auto=0', 'maintenance.auto=false', 'diff.autoRefreshIndex=true']);
// Another branch is fetched into this private namespace, never beside the bound branch's tracking
// ref, so a name that differs only by case cannot land on it on a case-insensitive disk.
const OTHER_REFS = 'refs/toolkit-store';
// How long one command starts new tries, from its start. Under the 10 minutes a coding app lets one
// command run, with room for the last try and the read-back.
const BUDGET_MS = 5 * 60 * 1000;
// Tries in a row that may fail for a reason Toolkit does not know, so a refusal it cannot read is not
// tried for minutes.
const UNSURE_TRIES = 4;
// The commands that change the checkout, one at a time.
const LOCKED = new Set(['sync', 'save', 'move', 'merge-branch']);
// Git steps that write the checkout or its index. Windows ends a timed-out Git with its index lock left
// behind, and a merge that takes 6 seconds on a quiet computer takes a minute on a full one.
const CHECKOUT_WRITES = new Set(['add', 'checkout', 'merge', 'mv', 'reset', 'update-index']);
// How the checkout moves on to a commit that holds its own. Said in flags, since the user's own config can ask for
// something else (merge.*, or branch.<name>.mergeoptions, which only a flag beats): a merge that only stages, a check
// of signatures, a stash of what somebody has staged, or one that writes over a file Git ignores.
const FAST_FORWARD = Object.freeze(['merge', '--ff-only', '--quiet', '--no-squash', '--no-verify-signatures', '--no-autostash', '--no-overwrite-ignore']);
// How often a save takes the named files again when one changed while it was read.
const TAKES = 3;
// How long the end of a step waits for a program that holds a file of its temp folder open.
const HELD_MS = 1000;
// Where a conflicting race merge keeps our version, beside the store's.
const CONFLICTS = 'evidence/store-conflicts';
// The longest full path of a file, and of its folder, that Git writes on Windows without core.longpaths.
const WINDOWS_PATH = Object.freeze({ file: 259, folder: 247 });
// How much of a long path a kept copy's short name still shows.
const SHOWN_END = 60;
// Git before 2.38 cannot merge beside the checkout, and answers with how to use the older form.
const OLD_GIT = /^usage: git merge-tree/m;
const NEWER_GIT = 'install Git 2.38 or newer';
// The step that loses nothing when a half-done merge holds other work too.
const OWN_CANCEL = 'copy the files you still need out of the store checkout, cancel the merge there with git merge --abort (or git merge --quit when Git refuses that), then run sync again.';
// The Next line for a kept commit the same command sends when it is run again.
const KEPT_AGAIN = 'run the same store command again; it checks the kept commit again and carries on.';
// The Next line for a step that Git refused in its own words.
const FIX_NAMED = 'fix what Git names, then run the same store command again.';
const BEHIND = why => `the store checkout could not fast-forward to the remote: ${why}.`;
const CLEAR_WAY = 'move any local files that Git says are in the way aside, or fix what else it names, then run the same store command again.';
// The one Next line for a kept commit the checks refuse: no store step will ever push it.
const KEPT_REFUSED = 'the store command never pushes that commit; copy your new files out of the store checkout, then save them from a fresh clone of the store.';
const RAW_DIFF = ['--raw', '-z', '--no-abbrev', '-M100%'];
const waitSync = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// The first names of a list, and how many more there are.
const firstOf = list => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;

// One changed path, as `git update-index --index-info` reads it: what it holds now, or that it is gone. `sha` is any
// name of an object, for its length.
const heldLine = ({ mode, sha, file }) => `${mode} ${sha}\t${file}\0`;
const goneLine = (file, sha) => `0 ${'0'.repeat(sha.length)}\t${file}\0`;

// Whether a file is one of the named paths or below one.
const under = (named, file) => named.some(name => file === name || file.startsWith(`${name}/`));

// A path in the one form that all its spellings share on a disk that takes capital and small letters as the same.
const letters = file => file.normalize('NFC').toLowerCase();
// Every way these files and their folders are spelled, by that form.
function spellings(files) {
  const spelled = new Map();
  for (const file of files) for (let end = file.length; end > 0; end = file.lastIndexOf('/', end - 1)) {
    const name = file.slice(0, end);
    const small = letters(name);
    if (!spelled.has(small)) spelled.set(small, new Set());
    else if (spelled.get(small).has(name)) break;
    spelled.get(small).add(name);
  }
  return spelled;
}

// A store path as typed: relative, forward slashes, plain characters, no `.` or `..` part, no `.git`
// part in any spelling. Null when refused.
function storePath(text) {
  if (typeof text !== 'string' || !text || text.length > 300) return null;
  const clean = text.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!/^[A-Za-z0-9 _.\-/]+$/.test(clean) || clean.startsWith('/') || clean.startsWith('-') || /\/\//.test(clean)) return null;
  if (clean.split('/').some(part => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git' || /^\s|\s$/.test(part))) return null;
  return clean;
}

// The names a kept copy of `file` may have in its folder, best first: the whole path, else a mark of the whole path
// and the end of it, by whole folders where they fit.
function copyNames(file) {
  const parts = file.split('/');
  let end = parts.pop().slice(-SHOWN_END);
  while (parts.length && end.length + 1 + parts[parts.length - 1].length <= SHOWN_END) end = `${parts.pop()}/${end}`;
  return [file, `${createHash('sha256').update(file).digest('hex').slice(0, 10)}/${end}`];
}

// The binding the merged default branch holds for the repository at `repoRoot`, from this
// computer's cache; never the working tree, which any agent can edit.
function mergedStoreBinding(repoRoot, { stateOptions = {}, now = new Date() } = {}) {
  let identity;
  try { identity = governanceState.readIdentity(repoRoot); } catch { identity = null; }
  if (!identity || !identity.valid) return { ok: false, reason: 'that folder is not a GitHub repository checkout with one origin' };
  let judged;
  try { judged = governanceState.judgeMerged(bindingCache.readBindingCache(identity, governanceState.userStateDirectory(stateOptions)), identity, now); } catch { judged = { status: 'unknown' }; }
  if (judged.status !== 'enabled') return { ok: false, reason: 'this computer has no enabled merged Toolkit binding for that repository' };
  if (!judged.fresh) return { ok: false, reason: 'the merged binding was not read in the last day' };
  return { ok: true, store: judged.binding.store };
}

function defaultReadGitHub(apiPath, { environment = process.env, cwd = process.cwd() } = {}) {
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
  const response = new GitHubTransport({ ghPath: resolveExecutable('gh', { environment, cwd }), timeoutMs: 30000 }).request('GET', apiPath);
  if (response?.status !== 200 || !response.json) throw Object.assign(new Error('unreadable'), { status: response?.status });
  return response.json;
}

class EvidenceStore {
  #fs; #run; #environment; #cwd; #readBinding; #readGitHub; #tmpdir; #platform; #findGit; #budget; #say; #sleep;
  #dir = null; #gitDir = null; #own = null; #indexes = 0; #gitPath = null; #repository = null; #store = null; #branch = null; #allowed = [];
  #resumed = 0; #lock = null; #sign = null;
  // Where texts went that are not at their own name: { file, ours } for a copy kept beside the store's, { file, now }
  // for one Git moved along. #placed is of the merge being sent, #told of what this run found before it.
  // #found is what #follow added to it.
  #placed = []; #told = []; #found = [];
  // Commits and blobs this run has checked and found clean. A name is the hash of its content.
  #clean = new Set();

  constructor({ fs = nodeFs, run = spawnSync, environment = process.env, cwd = process.cwd(), readBinding = mergedStoreBinding, readGitHub = defaultReadGitHub, tmpdir = os.tmpdir(), platform = process.platform, findGit = resolveGit, sleep = waitSync, clock = () => performance.now(), random = Math.random, say = () => {} } = {}) {
    this.#fs = fs; this.#run = run; this.#environment = environment; this.#cwd = cwd;
    this.#readBinding = readBinding; this.#readGitHub = readGitHub; this.#tmpdir = tmpdir; this.#platform = platform; this.#findGit = findGit; this.#say = say; this.#sleep = sleep;
    this.#budget = new StoreBudget({ limitMs: BUDGET_MS, clock, sleep, random });
  }

  #gitEnvironment() {
    const kept = {};
    for (const [key, value] of Object.entries(this.#environment)) if (!/^GIT_/i.test(key) || KEPT_GIT_ENVIRONMENT.has(key.toUpperCase())) kept[key] = value;
    // A graft file that never exists: `.git/info/grafts` could otherwise make unrelated commits look related.
    return { ...plainGit(kept), GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: path.join(this.#own, 'no-grafts') };
  }

  // Every Git call: git by its full path, pathspec magic off, hooks pointed at this run's empty
  // hooks folder, the settings in PINNED_CONFIG. `buffer` returns the raw bytes; `input` is written to stdin.
  // `index` names a file to use as Git's index in place of the checkout's own; line ends never stop a step on it.
  #git(args, { timeout = CHECKOUT_WRITES.has(args[0]) ? 300000 : 60000, buffer = false, input, index } = {}) {
    if (this.#lock && (CHECKOUT_WRITES.has(args[0]) || args[0] === 'push')) this.#stillOurs();
    const pinned = ['--literal-pathspecs', '-c', `core.hooksPath=${path.join(this.#own, 'hooks')}`, ...[...PINNED_CONFIG, ...(index ? ['core.safecrlf=false'] : [])].flatMap(setting => ['-c', setting]), '-C', this.#dir];
    const result = this.#run(this.#gitPath, [...pinned, ...args], { encoding: buffer ? 'buffer' : 'utf8', input, env: { ...this.#gitEnvironment(), ...(index ? { GIT_INDEX_FILE: index } : {}) }, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    const ok = Boolean(result) && !result.error && result.status === 0;
    return { ok, status: result?.status ?? null, signal: result?.signal ?? null, timedOut: result?.error?.code === 'ETIMEDOUT', out: buffer ? result?.stdout || Buffer.alloc(0) : String(result?.stdout || ''), err: String(result?.stderr || '') || (result?.error ? `error: Git could not be run (${result.error.code || 'no code'})` : '') };
  }

  // GitHub's own answer to "how does `to` relate to `from`": identical, ahead, behind or diverged.
  // The checkout's commit graph never decides whether a branch is merged or a push keeps history.
  #compare(from, to) {
    const failed = 'the store commits could not be compared on GitHub';
    const answer = this.#askGitHub(`repos/${this.#repository}/compare/${from}...${to}`, failed);
    if (!['identical', 'ahead', 'behind', 'diverged'].includes(answer?.status)) throw new StoreError(`${failed}: its answer names no order of the two.`, 'run the same store command again.');
    return answer.status;
  }

  // One read of GitHub, or a stop that says what `failed` and why. A read that ran out of time says so: this computer
  // is as likely the slow one as GitHub is.
  #askGitHub(apiPath, failed) {
    try { return this.#readGitHub(apiPath); } catch (error) {
      if (error?.details?.timed_out) throw new StoreError(`${failed}: the read ran out of time (a slow network or a busy computer).`, 'run the same store command again.');
      const why = { GH_AUTH: 'gh is not signed in on this computer', EXECUTABLE_NOT_FOUND: 'gh was not found on this computer' }[error?.code] || (error?.status ? `GitHub answered ${error.status}` : 'gh gave no answer');
      throw new StoreError(`${failed}: ${why}.`, 'check gh auth status and the network, then retry.');
    }
  }

  // The tip GitHub serves for a store branch, or null when the branch does not exist.
  #remoteTip(branch) {
    const listed = this.#must(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], 'the store branches could not be listed.', 'check the network, then retry.', { timeout: 120000 }).trim();
    const line = listed.split(/\r?\n/).map(entry => entry.split('\t')).find(([sha, ref]) => ref === `refs/heads/${branch}` && /^[0-9a-f]{40,64}$/.test(sha));
    return line ? line[0] : null;
  }

  #busy() { return new StoreError('another Git program is working in the store checkout, or one was stopped and left its index.lock file there.', 'wait until no Git program runs in the store checkout, then run the same store command again; if it still stops here, remove .git/index.lock there first.'); }

  // One Git step that has to work. `stopped` and `next` are the words for when it does not: the cause (#why) goes
  // behind them, or they make the line from it and Git's own error text.
  #must(args, stopped, next, options) {
    const result = this.#git(args, options);
    if (!result.ok && !options?.index && /index\.lock': File exists/.test(result.err)) throw this.#busy();
    if (result.timedOut) throw new StoreError(`git ${args[0]} ran out of time (${['fetch', 'ls-remote', 'push'].includes(args[0]) ? 'a slow network or a busy computer' : 'a busy computer'}), so this step was not finished.`, 'run the same store command again.');
    if (result.ok) return result.out;
    const why = this.#why(result);
    throw new StoreError(typeof stopped === 'function' ? stopped(why) : `${stopped.replace(/\.$/, '')}: ${why}.`, typeof next === 'function' ? next(why, result.err) : next);
  }

  // One yes or no question to Git, which answers with its exit code: 0 or 1. Anything else is no answer, so the step stops.
  #ask(args, what, next = 'run the same store command again.') {
    const result = this.#git(args);
    if (result.status !== 0 && result.status !== 1) throw new StoreError(`${what}: ${this.#why(result)}.`, next);
    return result.status === 0;
  }

  // Stops a step while something is staged that is not its own. `mine` names the paths it stages itself: a run of it
  // that was stopped before its commit left only those staged.
  #nothingStaged(mine = []) {
    const staged = this.#list(['diff', '--cached', '--name-only', '--no-renames', '-z'], 'the staged change could not be read.');
    const strays = this.#strays(mine, staged);
    const others = staged.filter(file => !under(mine, file) && !strays.includes(file));
    if (!others.length) { if (strays.length) this.#unstage(strays); return; }
    throw new StoreError(`the store checkout already has staged changes: ${firstOf(others)}.`, 'unstage them there (git restore --staged -- <file>, or git rm --cached -- <file> where Git calls one unmerged), so that only the named paths are committed; then run the same store command again.');
  }

  // Why a Git step failed, in Git's own words or the clock's, never a guess. A Git that was ended from outside, or
  // crashed, says nothing, or only what it warned of before: then how it ended is the one clue.
  #why(result) {
    if (result.timedOut) return 'Git ran out of time on this computer';
    const said = gitSaid(result.err, this.#hidden, 3);
    if (!said) return noReason(result);
    return `Git said: ${said}${/^(?:warning|hint):/i.test(said) && !result.ok ? `; ${noReason(result)}` : ''}`;
  }

  // Folders of this computer that a stop names by what they are: their paths hold the account's name.
  get #hidden() {
    const homes = [os.homedir(), this.#environment.HOME, this.#environment.USERPROFILE].map(home => [home, '~']);
    return [[this.#own, '<temp folder>'], [this.#dir, '<checkout>'], ...homes].map(([folder, words]) => [String(folder || '').replace(/[\\/]+$/, ''), words]).filter(([folder]) => folder.length > 2).sort(([a], [b]) => b.length - a.length);
  }

  // One look at the checkout before any step. `none` is the exit code by which Git says that there is no such thing,
  // and `words` what it says then, for a code that has other causes too.
  #seen(args, what, none = 0, words = null) {
    const read = this.#git(args);
    if (!read.ok && (read.status === null || read.status !== none || (words && !words.test(read.err)))) throw new StoreError(`${what} could not be read: ${this.#why(read)}.`, 'run the same store command again; if it stops here again, check the store checkout with git status.');
    return read.ok ? read.out : '';
  }

  #same(a, b) { return this.#platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }

  // ---- pre-flight -----------------------------------------------------------------------------

  open({ store, repoRoot = null }) {
    const bound = this.#readBinding(path.resolve(this.#cwd, repoRoot || '.'));
    if (!bound.ok) throw new StoreError(`no bound evidence store: ${bound.reason}.`, 'run toolkit governance status in the governed repository, or name it with --repo-root.');
    const wanted = bound.store?.kind === 'github' && typeof bound.store.repository === 'string' ? bound.store.repository.toLowerCase() : '';
    if (!wanted) throw new StoreError('the merged binding names no GitHub evidence store.', 'bind a store in the programme file first.');
    if (typeof bound.store.branch !== 'string' || !BRANCH.test(bound.store.branch) || bound.store.branch.includes('..')) throw new StoreError('the bound store branch is not a plain branch name.', 'fix the store branch in the programme file.');
    this.#store = wanted;
    this.#branch = bound.store.branch;
    const bindingPath = typeof bound.store.path === 'string' ? storePath(bound.store.path) : null;
    this.#allowed = [...new Set([...(bindingPath ? [`${bindingPath}/`] : []), 'archives/', 'evidence/'])];

    if (!store) throw new StoreError('no evidence store folder was named.', 'add --store <the store checkout folder>.', 2);
    let dir;
    try { dir = this.#fs.realpathSync.native(path.resolve(this.#cwd, store)); } catch { throw new StoreError('the --store folder does not exist.', 'clone the evidence store and name that folder.'); }
    this.#dir = dir;
    // This run's own folder: an empty hooks folder, and the indexes it makes trees with.
    try {
      this.#own = this.#fs.mkdtempSync(path.join(this.#tmpdir, 'ai-agent-toolkit-store-'));
      this.#fs.mkdirSync(path.join(this.#own, 'hooks'));
    } catch (error) { throw new StoreError(`this computer's temp folder could not be written (${error?.code || 'unknown'}), so nothing was done.`, 'free some space there, or let this account write in it, then run the same store command again.'); }
    this.#repository = bound.store.repository;
    try { this.#gitPath = this.#findGit({ env: this.#environment, platform: this.#platform, exclude: dir }); } catch { this.#gitPath = null; }
    if (!this.#gitPath) throw new StoreError('git was not found in an absolute PATH folder outside the store.', 'install Git, then retry.');

    const top = this.#seen(['rev-parse', '--show-toplevel'], 'the top folder of the store checkout', 128, /not a git repository|must be run in a work tree/i);
    let real = '';
    try { real = top ? this.#fs.realpathSync.native(top.trim()) : ''; } catch { real = ''; }
    if (!real || !this.#same(real, dir)) throw new StoreError('the --store folder is not the top of a Git checkout.', 'name the store checkout\'s top folder.');
    if (githubSlug(this.#seen(['remote', 'get-url', 'origin'], 'the address of the store checkout', 2)) !== wanted) throw new StoreError('that folder is not a checkout of the bound evidence store (its origin differs).', `name a checkout of ${bound.store.repository}.`);
    const pushTo = this.#seen(['remote', 'get-url', '--push', '--all', 'origin'], 'the push address of the store checkout', 2).split(/\r?\n/).filter(Boolean);
    if (!pushTo.length || pushTo.some(url => githubSlug(url) !== wanted)) throw new StoreError('that folder pushes somewhere other than the evidence store (its push address differs).', 'remove the extra push address from the store checkout.');
    const entries = this.#seen(['config', '--list', '--show-scope', '--includes'], 'the config of the store checkout').split(/\r?\n/).map(line => line.split('\t')).filter(([, setting]) => setting).map(([scope, setting]) => [scope, setting.split('=')[0].toLowerCase()]);
    const odd = entries.filter(([scope, key]) => ['local', 'worktree'].includes(scope) && !PLAIN_CONFIG.test(key)).map(([, key]) => key);
    if (odd.length) throw new StoreError(`the store checkout has its own config that could change a step (${[...new Set(odd)].slice(0, 5).join(', ')}).`, 'remove those settings from the store checkout, or use a fresh clone.');
    const group = remoteGroupRefusal(entries.map(([, key]) => key));
    if (group) throw new StoreError(group.stopped, group.next);
    const widening = entries.filter(([scope, key]) => ['global', 'system'].includes(scope) && WIDENING_CONFIG.test(key)).map(([, key]) => key);
    if (widening.length) throw new StoreError(`this computer's Git config has a setting that could widen a store push (${[...new Set(widening)].slice(0, 5).join(', ')}).`, 'remove it from your global Git config, then retry.');
    if (this.#seen(['rev-parse', '--is-shallow-repository'], 'the history of the store checkout').trim() !== 'false') throw new StoreError('the store checkout is shallow, so its history cannot be checked.', 'use a full clone of the store.');
    const head = this.#seen(['symbolic-ref', '-q', 'HEAD'], 'the branch of the store checkout', 1).trim();
    if (head !== `refs/heads/${this.#branch}`) throw new StoreError(`the store checkout is not on the bound branch ${this.#branch}.`, `switch the store checkout to ${this.#branch}.`);

    const repo = this.#askGitHub(`repos/${bound.store.repository}`, 'the store could not be checked on GitHub as private and writable');
    // An answer that was cut off says nothing of the store.
    if (typeof repo?.full_name !== 'string' || typeof repo.private !== 'boolean' || typeof repo.permissions?.push !== 'boolean' || typeof repo.default_branch !== 'string') throw new StoreError('the store could not be checked on GitHub as private and writable: the answer came back incomplete.', 'run the same store command again.');
    if (repo.full_name.toLowerCase() !== wanted) throw new StoreError('GitHub names a different repository for the store.', 'check the store binding.');
    if (!repo.private) throw new StoreError('the evidence store is not private.', 'make the store private before any upload.');
    if (!repo.permissions.push) throw new StoreError('this account cannot write to the evidence store.', 'sign gh in with an account that can write to it.');
    if (repo.default_branch !== this.#branch) throw new StoreError('the bound store branch is not the store\'s default branch.', 'fix the store branch in the programme file.');
    return this;
  }

  // One store command at a time in this checkout: two at once would commit each other's files, or
  // cancel each other's merge. Only a command that has ended loses its lock. A file's age proves nothing
  // about one on another computer that shares the folder, since either clock can be wrong or can jump:
  // that lock is never taken over (staleMs), and the message says what to remove when it was left behind.
  hold() {
    this.#gitDir = this.#must(['rev-parse', '--absolute-git-dir'], 'the store checkout could not be read.', 'check the store checkout with git status.').trim();
    const file = path.join(this.#gitDir, 'toolkit-store.lock');
    for (let tries = 1; ; tries += 1) {
      let refused = null;
      // Windows refuses the file for a moment while another command removes it.
      try { this.#lock = takeLock(file, { staleMs: Infinity }); } catch (error) { refused = error?.code || 'unknown'; }
      if (this.#lock) return;
      if (tries === 1) this.#say('Toolkit store: another store command is working in this checkout; waiting for it.\n');
      if (this.#budget.wait(tries, 1000)) continue;
      if (refused) throw new StoreError(`the store checkout's lock could not be taken (${refused}); nothing was changed.`, 'check that this account can write in the store checkout, then run the same store command again.');
      const host = lockState(file, Date.now()).seen?.lock?.host;
      const elsewhere = typeof host === 'string' && host !== os.hostname();
      throw new StoreError(`ran out of time waiting for another store command in this checkout${elsewhere ? ', started on another computer' : ''}; nothing was changed.`,
        `run the same store command again when that one has ended, or save from another clone of the store.${elsewhere ? ' If no store command runs in this folder on any computer, remove .git/toolkit-store.lock there first.' : ''}`);
    }
  }

  // Asked before each step that writes: a command held up for hours (a sleeping computer) can find that
  // another one took its lock over. One failed read is no answer, so it is read again.
  #stillOurs() {
    for (let reads = 1; !this.#lock.owns(); reads += 1) {
      if (reads === 3) throw new StoreError('another store command took over this checkout while this one was held up; this one changed nothing more.', 'run the same store command again; it checks what is kept here and in the store, and carries on.');
      this.#sleep(100);
    }
  }

  close() {
    if (this.#lock) this.#lock.release();
    this.#lock = null;
    // Another program can hold a file there open for a moment. What was saved does not hang on it.
    if (this.#own) { try { removeHeld(this.#own, { fs: this.#fs, timeoutMs: HELD_MS }); } catch (error) { this.#say(`Toolkit store: the folder ${path.basename(this.#own)} in this computer's temp folder could not be removed (${error?.code || 'unknown'}); it is safe to remove.\n`); } }
    this.#own = null;
  }

  // ---- shared steps ---------------------------------------------------------------------------

  get #tracking() { return `refs/remotes/origin/${this.#branch}`; }

  #fetch(branch = this.#branch) {
    const into = branch === this.#branch ? this.#tracking : `${OTHER_REFS}/${branch}`;
    this.#must(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:${into}`],
      `the store branch ${branch} could not be fetched.`, 'check the network and gh auth status, then retry.', { timeout: 120000 });
  }

  // How many commits only the checkout, and only the store as last read, holds. NaN when the store was never read here.
  #position() {
    if (!this.#ask(['rev-parse', '--quiet', '--verify', this.#tracking], 'the store checkout could not say what it last read of the store')) return { ahead: NaN, behind: NaN };
    const [ahead, behind] = this.#must(['rev-list', '--left-right', '--count', `HEAD...${this.#tracking}`], why => `the store checkout could not be compared with the store: ${why}.`, 'run the same store command again.').trim().split(/\s+/).map(Number);
    return { ahead, behind };
  }

  // The names a Git step lists with a zero byte behind each.
  #list(args, stopped) { return this.#must(args, stopped, 'run the same store command again.').split('\0').filter(Boolean); }

  // The other names in Git of the one file or folder that this disk has at `file`.
  #oneHere(file, spelled) {
    const others = [...(spelled.get(letters(file)) || [])].filter(name => name !== file);
    const real = others.length ? this.#onDisk(file) : null;
    return real === null ? [] : others.filter(name => this.#onDisk(name) === real);
  }

  #merging() { return this.#ask(['rev-parse', '--quiet', '--verify', 'MERGE_HEAD'], 'the store checkout could not say whether it has a half-done merge'); }

  // No half-done merge and nothing staged, so a step commits only its own work. The checkout is
  // brought up to the remote, and commits the remote lacks (an earlier run kept them, or they were
  // made by hand) are checked now and pushed with this step's own commit.
  #ready({ cleanTree = false, mine = [] } = {}) {
    if (this.#merging()) throw new StoreError('the store checkout has a half-done merge.', 'run sync; it cancels the half-done merge, keeps every commit and stops when the merge holds work of somebody else. Then retry.');
    this.#nothingStaged(mine);
    const changed = cleanTree ? this.#list(['diff', '--name-only', '--no-renames', '-z'], 'the changed files could not be read.') : [];
    if (changed.length) {
      const spelled = spellings(this.#list(['ls-files', '-z'], 'the tracked files could not be listed.'));
      // Neither a save nor a restore makes these clean: the disk has one text where the store has two.
      const one = changed.map(file => [file, ...this.#oneHere(file, spelled)]);
      const lone = one.filter(names => names.length === 1).flat();
      if (!lone.length) throw new StoreError(`the store holds ${firstOf(one[0])}, which are one file on this disk, so this checkout always has a changed file.`, 'do this step from a store checkout on a disk that keeps capital and small letters apart, such as one on Linux.');
      throw new StoreError(`the store checkout has changed tracked files: ${firstOf(lone)}.`, 'when an earlier store command stopped here, run that one again first; then save these files, or restore them (git restore -- <file>), and run the same store command again.');
    }
    const { ahead, behind } = this.#position();
    if (!Number.isInteger(ahead)) throw new StoreError('the store branch has no fetched remote copy to compare with.', 'run sync first.');
    this.#resumed = ahead;
    if (ahead > 0) this.#checkKept(this.#sha('HEAD'));
    else if (behind > 0) this.#follow();
  }

  // Brings the checkout up to the store as last read. A step that stopped after its merge had landed could not say
  // where that merge put our texts, so it is said now. Looked up before the checkout moves on: afterwards no run
  // finds it again.
  #follow() {
    this.#found = this.#landedPlaces(this.#sha('HEAD'), this.#tracking);
    this.#must([...FAST_FORWARD, this.#tracking], BEHIND, CLEAR_WAY);
    this.#told.push(...this.#found);
  }

  // A stop in the words `error` has, and the names #follow found, which no later run can say.
  stop(error) {
    if (!this.#found.length) return error;
    const names = this.#found.map(({ file, ours, now }) => `${file} is at ${ours || now}`);
    return new StoreError(`${error.stopped} What an earlier run sent is in the store under another name: ${names.join(', ')}.`, error.next, error.exitCode);
  }

  // Where the store command's own merge of our commit `ours` put its texts, when `tip` holds that merge.
  #landedPlaces(ours, tip) {
    const made = this.#mergeOf(ours, 0, tip);
    if (!made || !this.#must(['log', '-1', '--no-show-signature', '--format=%s', made.commit], 'the merge an earlier run made could not be read.', 'run the same store command again.').startsWith(this.#raceMessage)) return [];
    return this.#placesIn(ours, made.parents[1], made.commit);
  }

  get #raceMessage() { return `Merge the store's ${this.#branch}`; }

  // The first merge commit in `tip` that has `commit` as its parent number `place`: { commit, parents }, or undefined.
  #mergeOf(commit, place, tip) {
    const listed = this.#must(['log', '--min-parents=2', '--no-show-signature', '--format=%H %P', `${commit}..${tip}`], 'the merges since an earlier run could not be read.', 'run the same store command again.');
    return listed.split(/\r?\n/).filter(Boolean).reverse().map(line => line.split(' ')).map(([sha, ...parents]) => ({ commit: sha, parents })).find(({ parents }) => parents[place] === commit);
  }

  #sha(ref) { return this.#must(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], `${ref} could not be read.`, 'run the same store command again.').trim(); }

  // Whether `commit` is `inside` or an ancestor of it, by real commits only. A read that failed is no
  // answer: taken as "not there", it would send a commit that landed again.
  #contains(inside, commit) { return this.#ask(['merge-base', '--is-ancestor', commit, inside], 'the store checkout could not say which commits the store holds'); }

  // `theirs` merged into `ours` without the checkout: Git's answer (`merged`), the `tree` it made, or null, and
  // the files that conflict in it.
  #mergeTree(ours, theirs) {
    const merged = this.#git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]);
    const [tree, ...conflicted] = merged.out.split('\0').filter(Boolean);
    const made = /^[0-9a-f]{40,64}$/.test(tree || '') && (merged.ok || (merged.status === 1 && conflicted.length > 0));
    return { merged, tree: made ? tree : null, conflicted };
  }

  // One merge commit of `tree`, made without the checkout. It is signed when the user's own config says so, as
  // Git does for a commit in the checkout. `stopped` makes the line for when it cannot be made.
  #commitTree(tree, parents, message, stopped) {
    if (!this.#sign) {
      const asked = this.#git(['config', '--type=bool', '--get', 'commit.gpgsign']);
      if (!asked.ok && asked.status !== 1) throw new StoreError(stopped(this.#why(asked)), KEPT_AGAIN); // 1: not set
      this.#sign = asked.out.trim() === 'true' ? ['-S'] : [];
    }
    const made = this.#git(['commit-tree', ...this.#sign, ...parents.flatMap(parent => ['-p', parent]), '-m', message, tree]);
    if (!made.ok) throw new StoreError(stopped(this.#why(made)), made.timedOut ? 'run the same store command again.' : FIX_NAMED);
    return made.out.trim();
  }

  // Our commit `ours` with the store's `tip` in it: ours when it holds the tip already, else one merge
  // commit made without the checkout, which keeps both versions of what conflicts.
  #onTopOf(tip, ours) {
    this.#placed = [];
    if (this.#contains(ours, tip)) return ours;
    const { merged, tree, conflicted } = this.#mergeTree(ours, tip);
    if (!tree) throw this.#mergeFailed(merged, ours, tip);
    const whole = this.#place(ours, tip, tree, conflicted, why => `the merge with the store could not keep every text${conflicted.length ? ` (${conflicted.slice(0, 10).join(', ')})` : ''}; your commits are kept, nothing was pushed: ${why}.`);
    this.#placed = whole.places;
    const both = this.#placed.filter(({ ours: copy }) => copy).length;
    return this.#commitTree(whole.tree, [ours, tip], `${this.#raceMessage}${both ? `, keeping both versions of ${both} file(s)` : ''}`,
      why => `the merge with the store could not be committed; your commits are kept, nothing was pushed: ${why}.`);
  }

  // Why the merge beside the checkout failed, and the step that helps in that case.
  #mergeFailed(merged, ours, tip) {
    const stop = (why, next) => new StoreError(`the store moved and merging it failed; your commits are kept, nothing was pushed: ${why}.`, next);
    if (merged.timedOut) return stop(this.#why(merged), KEPT_AGAIN);
    if (OLD_GIT.test(merged.err)) return stop('this Git is too old for it', `${NEWER_GIT}, then ${KEPT_AGAIN}`);
    if (merged.status !== 1) return stop(this.#why(merged), `${KEPT_AGAIN} If it stops here again, do the same step in a fresh clone of the store.`);
    // Git found a conflict and names no file for it, as when one side split a folder into equal halves
    // and the other added a file to it. The same two sides give the same answer every time.
    const told = this.#git(['merge-tree', '--write-tree', '--name-only', '--messages', ours, tip]).out.split(/\r?\n/).find(line => line.startsWith('CONFLICT'));
    return stop(told ? `a conflict that has no file to keep both versions of. Git said: ${gitSaid(told, this.#hidden)}` : 'a conflict Git named no file for',
      'trying again here stops the same way while the store stays like this: copy your new files out of the store checkout, then do the same step in a fresh clone of the store.');
  }

  // One read of what a merge must keep: Git's answer, or a stop in `stop`'s words.
  #readFor(stop, args) {
    const read = this.#git(args, { timeout: 120000 });
    if (!read.ok) throw new StoreError(stop(this.#why(read)), 'run the same store command again.');
    return read.out;
  }

  // Every file of a commit or tree, or of these paths in it: path to { mode, sha }.
  #files(commit, stop, named = []) {
    return new Map(this.#readFor(stop, ['ls-tree', '-r', '-z', commit, '--', ...named]).split('\0').filter(Boolean).map(line => { const [, mode, sha, file] = /^(\d{6}) \w+ ([0-9a-f]+)\t([^]*)$/.exec(line); return [file, { mode, sha }]; }));
  }

  // What going from one commit or tree to another changes, a move as one file gone and one new.
  #changes(before, after, stop) { return this.#rawEntries(this.#readFor(stop, ['diff-tree', '-r', '--raw', '-z', '--no-abbrev', '--no-renames', before, after])); }

  // The texts `ours` brings that `tip` was not made from: [{ file, mode, sha }].
  #texts(ours, tip, stop) {
    const base = this.#readFor(stop, ['merge-base', ours, tip]).trim();
    return { base, texts: this.#changes(base, ours, stop).filter(({ status }) => status !== 'D') };
  }

  // Where a merge has our `texts`: { file, now } for each that is not at its own name, and { file, ours } for a copy
  // beside the store's. `final` is every file of the merge, `here` and `there` those of its two sides, `conflicts` the
  // names both sides changed. A text that is nowhere is given to `missing`, which makes its entry. Files of the
  // store that Git put under a name of its own making are named too.
  #where(texts, { final, here, there, conflicts = new Set(), base, tip, stop }, missing = () => null) {
    const made = [...final].filter(([file]) => !here.has(file) && !there.has(file));
    const taken = new Set();
    let moves = null;
    // Where the other side moved a file to, when the merge has our change there.
    const followed = (file, sha) => {
      moves ??= new Map(this.#rawEntries(this.#readFor(stop, ['diff-tree', '-r', '--raw', '-z', '--no-abbrev', '-M', '--diff-filter=R', base, tip])).map(entry => [entry.from, entry.file]));
      const now = moves.get(file);
      return final.has(now) && !conflicts.has(now) && (final.get(now).sha === sha || final.get(now).sha !== there.get(now)?.sha) ? { file, now } : null;
    };
    const place = ({ file, mode, sha }) => {
      if (final.get(file)?.sha === sha) return null;
      const same = made.filter(([name, entry]) => entry.sha === sha && !taken.has(name)).map(([name]) => name);
      const beside = same.find(name => name.startsWith(`${CONFLICTS}/`) && copyNames(file).some(copy => name.endsWith(`/${copy}`)));
      if (beside) { taken.add(beside); return { file, ours: beside }; }
      // A name that both sides have and that does not conflict holds both changes.
      if (final.has(file)) return conflicts.has(file) ? missing({ file, mode, sha }) : null;
      const now = same.find(name => path.posix.basename(name).startsWith(path.posix.basename(file))) || same[0];
      if (now) { taken.add(now); return { file, now }; }
      return followed(file, sha) || missing({ file, mode, sha });
    };
    const places = texts.map(place).filter(Boolean);
    for (const [file, { sha }] of there) {
      const now = final.has(file) ? null : made.find(([name, entry]) => entry.sha === sha && !taken.has(name));
      if (now) { taken.add(now[0]); places.push({ file, now: now[0] }); }
    }
    return places;
  }

  // Where the merge commit `merged` of `ours` and `tip` put our texts, for the names not their own.
  #placesIn(ours, tip, merged) {
    const stop = why => `where the merge ${merged.slice(0, 7)} of an earlier run put your files could not be read: ${why}.`;
    const { base, texts } = this.#texts(ours, tip, stop);
    const differ = new Set(this.#changes(ours, merged, stop).map(({ file }) => file));
    if (!texts.some(({ file }) => differ.has(file))) return [];
    const [final, here, there] = [merged, ours, tip].map(commit => this.#files(commit, stop));
    return this.#where(texts, { final, here, there, base, tip, stop });
  }

  // `tree`, a merge of `ours` and `tip`, with every text of ours in it: { tree, places }. Where both sides changed one
  // name, the store's copy stays there and ours goes beside it under evidence/store-conflicts/<time>-<our
  // commit>/<path>; so does a text of ours that the merge has nowhere. A copy whose path is too long for this checkout
  // gets the short name of copyNames. A mixture Git made with conflict marks goes.
  // The checkout and its index are not touched.
  #place(ours, tip, tree, conflicted, stop) {
    const { base, texts } = this.#texts(ours, tip, stop);
    const gone = new Set(this.#changes(ours, tree, stop).filter(({ status }) => status === 'D').map(({ file }) => file));
    if (!conflicted.length && !texts.some(({ file }) => gone.has(file))) return { tree, places: [] };
    const [merged, here, there] = [tree, ours, tip].map(commit => this.#files(commit, stop));
    const final = new Map(merged);
    const whole = new Set([...here.values(), ...there.values()].map(({ sha }) => sha));
    for (const file of conflicted) {
      const text = there.get(file) || here.get(file);
      if (text) final.set(file, text);
      else if (!whole.has(final.get(file)?.sha)) final.delete(file);
    }
    const folder = `${CONFLICTS}/${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${ours.slice(0, 7)}`;
    const places = this.#where(texts, { final, here, there, conflicts: new Set(conflicted), base, tip, stop }, ({ file, mode, sha }) => {
      const free = copyNames(file).map(name => `${folder}/${name}`).filter(name => storePath(name) && !final.has(name));
      if (!free.length) throw new StoreError(`${file} conflicts with the store, and our copy cannot be kept beside it.`, 'tell the owner; your commits are kept, nothing was pushed.');
      const target = free.find(name => this.#fits(name));
      if (!target) throw new StoreError(`${file} conflicts with the store, and the path of our copy would be too long for Git in this checkout; your commits are kept, nothing was pushed.`, `set core.longpaths to true in the store checkout, then ${KEPT_AGAIN}`);
      final.set(target, { mode, sha });
      return { file, ours: target };
    });
    const lines = [...merged.keys()].filter(file => !final.has(file)).map(file => goneLine(file, tree));
    for (const [file, { mode, sha }] of final) if (merged.get(file)?.sha !== sha || merged.get(file).mode !== mode) lines.push(heldLine({ mode, sha, file }));
    if (!lines.length) return { tree, places };
    return { tree: this.#treeWith(tree, lines, why => `the merge that keeps both versions could not be made; your commits are kept, nothing was pushed: ${why}.`, KEPT_AGAIN), places };
  }

  // The tree of `base` with the changes in `lines` (`<mode> <sha><tab><path>`, mode 0 for a path that goes), made in
  // an index of this run's own. The checkout and its index are not touched, so nothing staged there gets in.
  #treeWith(base, lines, stopped, next = 'run the same store command again.') {
    const index = path.join(this.#own, `index-${this.#indexes += 1}`);
    const step = (args, options) => this.#must(args, stopped, next, { index, timeout: 300000, ...options });
    step(['read-tree', base]);
    step(['update-index', '-z', '--index-info'], { input: lines.join('') });
    return step(['write-tree']).trim();
  }

  // Whether Git can write a file of this path here. Only Windows without core.longpaths has a limit that counts.
  #fits(file) {
    if (this.#platform !== 'win32') return true;
    const full = path.join(this.#dir, ...file.split('/'));
    if (full.length <= WINDOWS_PATH.file && path.dirname(full).length <= WINDOWS_PATH.folder) return true;
    return this.#seen(['config', '--type=bool', '--get', 'core.longpaths'], 'the long path setting of the store checkout', 1).trim() === 'true';
  }

  // Creates a target's folders inside the checkout; a link on the way is refused.
  #makeParent(target) {
    const parent = path.posix.dirname(target);
    if (parent === '.') return;
    let existing = parent;
    while (existing !== '.' && !this.#exists(existing)) existing = path.posix.dirname(existing);
    if (existing !== '.' && !this.#realInside(existing)) throw new StoreError(`${existing} leads out of the store checkout through a link.`, 'pick another target path.');
    try { this.#fs.mkdirSync(path.join(this.#dir, ...parent.split('/')), { recursive: true }); } catch (error) {
      throw new StoreError(`the folder ${parent} could not be made (${error?.code || 'unknown'}), so nothing was moved.`, 'when a file has that name, pick another target path; else let this account write there; then run the store command again.');
    }
  }

  // Every commit `commit` holds and the store's `tip` lacks, checked right before it is sent, whoever
  // made it: every blob in every commit and every commit message scanned, each single-parent commit's
  // own change and the whole change from the tip only adding, changing or exactly renaming plain files
  // inside the store folders. This covers commits an earlier run kept, commits made by hand, and blobs
  // a race merge wrote that no earlier scan saw. What this run already found clean is not read again.
  // `from` is where the whole change is measured from.
  #checkPending(tip, commit, from = tip) {
    const pending = this.#unchecked(`${tip}..${commit}`);
    const findings = [];
    const passed = [];
    for (const { type, sha } of pending) {
      if (type !== 'commit') continue;
      const raw = this.#must(['cat-file', 'commit', sha], `commit ${sha.slice(0, 7)} could not be read.`, 'run the same store command again.');
      const split = raw.indexOf('\n\n');
      const parents = (split === -1 ? raw : raw.slice(0, split)).split('\n').filter(line => line.startsWith('parent ')).map(line => line.slice(7));
      for (const hit of scanText(split === -1 ? '' : raw.slice(split + 2))) findings.push(`commit ${sha.slice(0, 7)} message:${hit.line} (${hit.rule})`);
      if (!parents.length) throw new StoreError(`commit ${sha.slice(0, 7)} has no parent, so it does not continue the store's history.`, KEPT_REFUSED);
      if (parents.length === 1) this.#checkChange(['diff-tree', '-r', ...RAW_DIFF, parents[0], sha], `commit ${sha.slice(0, 7)}`);
      passed.push(sha);
    }
    this.#checkChange(['diff-tree', '-r', ...RAW_DIFF, from, commit], `the change since the store commit ${from.slice(0, 7)}`);
    const scan = this.#scanBlobs(pending, { findings, next: KEPT_REFUSED });
    if (scan) throw scan;
    for (const sha of passed) this.#clean.add(sha);
  }

  // The same check before the store's newest commits are merged in: measured from the last commit both
  // hold, since a file only the store has would read as one we delete.
  #checkKept(ours) {
    const tip = this.#sha(this.#tracking);
    const shared = this.#git(['merge-base', tip, ours]);
    if (shared.status === 1) throw new StoreError('the kept commits do not continue the store\'s history.', KEPT_REFUSED);
    if (!shared.ok) throw new StoreError(`the last commit that the checkout and the store share could not be read: ${this.#why(shared)}.`, 'run the same store command again.');
    this.#checkPending(tip, ours, shared.out.trim());
  }

  #checkChange(args, label) {
    const entries = this.#rawEntries(this.#must(args, `${label} could not be read.`, 'run the same store command again.'));
    try { this.#check(entries, { scan: false, empty: true }); } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      throw new StoreError(`${label}: ${error.stopped}`, KEPT_REFUSED);
    }
  }

  #inside(file) { return this.#allowed.some(prefix => file.startsWith(prefix)); }

  // The staged change against a commit: [{ status, score, mode, sha, file }], renames found only when exact.
  #staged(head) {
    return this.#rawEntries(this.#must(['diff', '--cached', ...RAW_DIFF, head], 'the staged change could not be read.', 'run the same store command again.'));
  }

  #rawEntries(raw) {
    const parts = raw.split('\0');
    const entries = [];
    for (let index = 0; index < parts.length - 1;) {
      const head = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])(\d*)$/.exec(parts[index]);
      if (!head) throw new StoreError('Git listed a change in a form the store command does not read, so it was not checked.', 'run the same store command again; if it stops here again, do the step in a fresh clone of the store.');
      const renamed = head[5] === 'R' || head[5] === 'C';
      entries.push({ status: head[5], score: head[6] ? Number(head[6]) : null, mode: head[2], sha: head[4], from: renamed ? parts[index + 1] : null, file: parts[index + (renamed ? 2 : 1)] });
      index += renamed ? 3 : 2;
    }
    return entries;
  }

  // Refuses links, submodules and deletions; scans each new or changed blob as staged.
  #check(entries, { prefixes = true, scan = true, empty = false } = {}) {
    if (!entries.length && !empty) throw new StoreError('nothing would change in the store.', 'name a path with new or changed files.');
    const findings = [];
    const unread = [];
    for (const entry of entries) {
      if (entry.status === 'D' || (entry.status === 'R' && entry.score !== 100)) throw new StoreError(`${entry.from || entry.file} would be deleted or changed away; the store never loses a file this way.`, 'leave it in place.');
      if (!/^(?:A|M|R|C)$/.test(entry.status)) throw new StoreError(`${entry.file} has a change of type ${entry.status} the store command does not make.`, 'save a plain added or changed file instead.');
      if (!/^1006(?:44|55)$/.test(entry.mode)) throw new StoreError(`${entry.file} is a link or a nested repository, which the store command never commits.`, 'copy the real file in instead.');
      if (prefixes && !this.#inside(entry.file)) throw new StoreError(`${entry.file} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'write the file under one of those folders.');
      if (entry.status === 'R' || !scan) continue; // a rename keeps a blob already in the store
      this.#scanBlob(entry.sha, entry.file, findings, unread);
    }
    return { stop: this.#scanStop(findings, unread) };
  }

  // Scans one blob as stored. A blob over 5 MB, with a NUL byte or not valid UTF-8 (a compressed
  // file, UTF-16 text) cannot be read by the text scan, so it counts as unread and is refused.
  #scanBlob(sha, file, findings, unread) {
    if (this.#clean.has(sha)) return;
    const read = (args, options) => this.#must(args, why => `${file} could not be read, so it was not scanned: ${why}.`, 'run the same store command again.', options);
    if (Number(read(['cat-file', '-s', sha]).trim()) > MAX_BLOB_BYTES) { unread.push(file); return; }
    const blob = read(['cat-file', 'blob', sha], { buffer: true });
    let text = null;
    try { text = blob.includes(0) ? null : UTF8.decode(blob); } catch { text = null; }
    if (text === null) { unread.push(file); return; }
    const hits = scanText(text);
    if (!hits.length) this.#clean.add(sha);
    for (const hit of hits) findings.push(`${file}:${hit.line} (${hit.rule})`);
  }

  #scanStop(findings, unread, next = null) {
    if (findings.length) return new StoreError(`the secret scan found ${findings.length} match(es): ${[...new Set(findings)].slice(0, 10).join(', ')}.`, next || 'remove the secret (from every commit that holds it), or mark a reviewed false match with "secret-scan: allow <reason>" on its line, then retry.');
    if (unread.length) return new StoreError(`these files could not be scanned (over 5 MB, binary or not UTF-8): ${[...new Set(unread)].slice(0, 10).join(', ')}.`, next || 'store them as plain UTF-8 text under 5 MB, then retry.');
    return null;
  }

  // Every object the commits in `range` bring in and this run has not found clean, from every commit
  // (not only the final tree), so a secret added and removed again inside a branch is still found.
  #unchecked(range) {
    const listed = this.#must(['rev-list', '--objects', range], why => `the commits the remote lacks could not be listed: ${why}.`, 'run the same store command again.').split(/\r?\n/).filter(Boolean);
    const named = new Map(listed.map(line => { const [, sha, file] = /^(\S+) ?(.*)$/.exec(line); return [sha, file]; }).filter(([sha]) => !this.#clean.has(sha)));
    if (!named.size) return [];
    const types = this.#must(['cat-file', '--batch-check=%(objecttype) %(objectname)'], why => `the objects the remote lacks could not be read: ${why}.`, 'run the same store command again.', { input: `${[...named.keys()].join('\n')}\n` });
    const read = types.split(/\r?\n/).filter(Boolean).map(line => line.split(' ')).map(([type, sha]) => ({ type, sha, file: named.get(sha) }));
    if (read.length !== named.size || read.some(({ type, file }) => file === undefined || !['commit', 'tree', 'blob', 'tag'].includes(type))) throw new StoreError('some objects the remote lacks could not be read, so they were not checked; nothing was pushed.', 'run the same store command again.');
    return read;
  }

  #scanBlobs(objects, { findings = [], next = null } = {}) {
    const unread = [];
    for (const { type, sha, file } of objects) if (type === 'blob') this.#scanBlob(sha, file || sha, findings, unread);
    return this.#scanStop(findings, unread, next);
  }

  // Reads the bound branch: null, or why it could not be read (toolkit-store-push.cjs).
  #readStore() {
    const read = this.#git(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${this.#branch}:${this.#tracking}`], { timeout: this.#budget.network(120000) });
    return read.ok ? null : { ...readFailure(read, this.#hidden), doubt: false };
  }

  // A plain push of the bound branch, naming the exact commit that was checked: null, or why it failed.
  #send(commit) {
    const push = this.#git(['push', '--quiet', '--porcelain', 'origin', `${commit}:refs/heads/${this.#branch}`], { timeout: this.#budget.network(180000) });
    return push.ok ? null : readFailure(push, this.#hidden);
  }

  // Gets HEAD into the store: reads the store, merges what moved, checks what is new and pushes, again
  // and again until it lands, the budget runs out or the store refuses it for good. What decides a race
  // is the time from the read to the push, so everything that can be checked before the read is.
  // Returns the commit that landed and the store's tip before it.
  #push() {
    const ours = this.#sha('HEAD');
    this.#checkKept(ours);
    let sent = null;
    let doubt = false;
    let unsure = 0;
    const lost = { moved: 0, unreachable: 0, strained: 0, faulty: 0, unsure: 0 };
    let fault = '';
    // The commit of ours the store holds, or null: a push that timed out but landed is found here. It may be the
    // merge of an earlier try, which has our texts under names of its own.
    const landed = tip => {
      if (!this.#contains(tip, ours)) return null;
      if (sent && this.#contains(tip, sent.commit)) return sent;
      this.#placed = this.#landedPlaces(ours, tip);
      return { commit: ours, before: sent && sent.before };
    };
    const kept = () => (doubt ? 'your commit is kept in the store checkout, and whether the last push landed could not be read' : 'your commit is kept in the store checkout, not pushed');
    for (let tries = 1; ; tries += 1) {
      let failure = this.#readStore();
      if (!failure) {
        const tip = this.#sha(this.#tracking);
        const done = landed(tip);
        if (done) return done;
        doubt = false;
        const commit = this.#onTopOf(tip, ours);
        this.#checkPending(tip, commit);
        sent = { commit, before: tip };
        failure = this.#send(commit);
        if (!failure) return sent;
        doubt = failure.doubt;
      }
      if (failure.kind === 'refused') throw new StoreError(`the store refused it, and trying again cannot fix that: ${failure.reason}; ${kept()}.`, `fix what the reason names, then ${KEPT_AGAIN}`);
      lost[failure.kind] += 1;
      if (failure.kind === 'faulty') fault = failure.reason;
      unsure = failure.kind === 'unsure' ? unsure + 1 : 0;
      if (unsure < UNSURE_TRIES) {
        if (tries === 1) this.#say(`Toolkit store: the first try did not land (${failure.reason}); trying again for up to ${BUDGET_MS / 60000} minutes.\n`);
        if (this.#budget.wait(tries)) continue;
      }
      if (!this.#readStore()) {
        const done = landed(this.#sha(this.#tracking));
        if (done) return done;
        doubt = false;
      }
      if (unsure >= UNSURE_TRIES) throw new StoreError(`${unsure} tries in a row failed for a reason Toolkit does not know: ${failure.reason}; ${kept()}.`, KEPT_AGAIN);
      const why = [[lost.moved, 'another writer got in first'], [lost.unreachable, 'the store could not be reached or took too long'], [lost.strained, 'this computer was out of memory or processes'], [lost.faulty, `the store named a fault of its own, "${fault}"`], [lost.unsure, 'the reason is not known']].filter(([count]) => count).map(([count, words]) => `${words}: ${count}`).join(', ');
      throw new StoreError(`ran out of time after ${this.#budget.minutes} min and ${tries} tries (${why}); ${kept()}.`, KEPT_AGAIN);
    }
  }

  // One read made after the store took a change: when it fails, the change stands and only the check of
  // it is missing, so the line says that and why, and never that nothing was changed.
  #checkAfter(done, next, read) {
    try { return read(); } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      throw new StoreError(`${done}; only the check afterwards did not finish: ${error.stopped}`, next);
    }
  }

  #readBack(commit, before = null) {
    const after = read => this.#checkAfter(`commit ${commit.slice(0, 7)} was sent and the store took it`, 'run the same store command again; it asks the store and says when nothing is left to send.', read);
    after(() => this.#fetch());
    const tip = after(() => this.#remoteTip(this.#branch));
    if (!tip || (tip !== commit && !after(() => this.#contains(this.#tracking, commit)))) throw new StoreError(`the read-back did not find commit ${commit.slice(0, 7)} on the store branch.`, 'run status and check the store on GitHub before relying on it.');
    if (before && !['ahead', 'identical'].includes(after(() => this.#compare(before, tip)))) throw new StoreError(`GitHub no longer shows the old store tip ${before.slice(0, 7)} inside ${this.#branch}: history was replaced.`, 'tell the owner now; the old commits may still be recoverable on GitHub.');
  }

  // Stops a step before it changes anything when its `tree`, together with the commits still to send, is a change the
  // store never takes, such as an edit of a file that one of them moved. `other` is the branch a step merges, `first`
  // what has to be put back before anything else, for a step that runs before #ready.
  #onKept(tree, other = [], first = '') {
    const tip = this.#sha(this.#tracking);
    if (first ? this.#contains(tip, 'HEAD') : !this.#resumed) return; // nothing is still to send
    const from = this.#must(['merge-base', tip, 'HEAD', ...other], 'the last commit that the checkout and the store share could not be read.', 'run the same store command again.').trim();
    const check = (to, label) => this.#checkChange(['diff-tree', '-r', ...RAW_DIFF, from, to], label);
    if (first) check('HEAD', 'the commits still to send'); // else #ready did
    try { check(tree, 'this change and the commits still to send, taken together'); } catch (error) {
      if (error.next !== KEPT_REFUSED) throw error;
      throw new StoreError(`${error.stopped} Nothing was changed.`, `${first}send those commits first: run the store command that made them again, or save any other new file; then run this one again.`);
    }
  }

  // Commits `tree` on top of `head`, and the checkout then moves to it. The commit holds that tree and nothing else:
  // what another writer staged here meanwhile stays staged, and a commit they made here stops the step.
  #commit(tree, head, message) {
    const failed = why => `the commit failed, so nothing was pushed: ${why}.`;
    const commit = this.#commitTree(tree, [head], message, failed);
    this.#must([...FAST_FORWARD, commit], failed, FIX_NAMED);
    return commit;
  }

  #finish(commit, extra = {}) {
    const landed = this.#push();
    this.#readBack(landed.commit, landed.before);
    if (!this.#contains(landed.commit, commit)) throw new StoreError(`commit ${commit.slice(0, 7)} was made and is not in what was sent, so its files are not in the store.`, 'run the same store command again.');
    // The checkout follows after the race is won. A local file in the way leaves it behind, and the next
    // step says so; what was saved is in the store either way.
    let current = false;
    try { current = this.#sha('HEAD') === landed.commit || this.#git([...FAST_FORWARD, landed.commit]).ok; } catch (error) { if (!(error instanceof StoreError)) throw error; }
    return { store: this.#store, branch: this.#branch, commit: landed.commit, ...(landed.commit !== commit ? { merged_remote: true } : {}), read_back: true, ...(current ? {} : { checkout_behind: true }), ...(this.#resumed ? { resumed: this.#resumed } : {}), ...this.#places(), ...extra };
  }

  // Every text of ours that is not at its own name in the store, and where it is.
  #places() {
    const all = [...this.#told, ...this.#placed];
    const beside = all.filter(({ ours }) => ours);
    const moved = all.filter(({ now }) => now);
    return { ...(beside.length ? { conflicts: beside.map(({ file }) => file), kept_ours: beside.map(({ ours }) => ours) } : {}), ...(moved.length ? { moved: moved.map(({ file }) => file), now_at: moved.map(({ now }) => now) } : {}) };
  }

  // The files under these paths that Git does not track, the ignored ones too unless `rules` leaves them out.
  #untracked(files, rules = []) { return this.#must(['ls-files', '-z', '--others', ...rules, '--', ...files], 'the files Git does not track could not be listed.', 'run the same store command again.').split('\0').filter(Boolean); }

  // Stops a save or a move that would leave a file of the named paths out without a word: one written in other letters
  // than Git or the folder has it, one in a folder Git cannot open, one Git was told not to look at, or one Git does
  // not see. The files Git ignores are left to the step. `target` is where a move goes to. Returns every way Git spells
  // its files and folders.
  #nothingLeftOut(files, target = null) {
    const nothing = `Nothing was ${target ? 'moved' : 'saved'}.`;
    const listed = this.#must(['ls-files', '-z', '-v'], 'the tracked files could not be listed.', 'run the same store command again.').split('\0').filter(Boolean).map(entry => ({ mark: entry[0], file: entry.slice(2) }));
    const tracked = new Set(listed.map(({ file }) => file));
    const spelled = spellings(tracked);
    this.#sameLetters(files, tracked, spelled, Boolean(target), nothing);
    if (target) this.#sameFolder(target, spelled, nothing);
    const others = this.#allOpened(files, nothing);
    const unseen = listed.filter(({ mark, file }) => /[a-zS]/.test(mark) && under(files, file)).map(({ file }) => file);
    if (unseen.length) throw new StoreError(`Git was told not to look at ${unseen.length} file(s) under the named paths, so a change in them would not be saved: ${firstOf(unseen)}. ${nothing}`, 'undo that in the store checkout with git update-index --no-assume-unchanged --no-skip-worktree -- <file>, then run the same store command again.');
    const seen = [...tracked, ...others];
    for (const file of files) {
      // Git lists a new file once, in one spelling of its folder, also when it is named in both.
      if (!this.#filesAt(file).length || seen.some(name => under([file], name)) || seen.some(name => this.#asNamed([file], name))) continue;
      throw new StoreError(`Git sees no file at ${file}, so it would not be saved. ${nothing}`, 'when it is inside a Git repository of its own, copy the files out of that one first; then run the same store command again.');
    }
    return spelled;
  }

  // Git finds a file by the letters it is typed in. Where the disk takes capital and small letters as the same, a path
  // typed in other letters than the folder shows hides the new files in it, and one in other letters than Git has
  // hides the changed ones, both without a word. So each path is typed as both have it, or the step stops.
  #sameLetters(files, tracked, spelled, moving, nothing) {
    for (const file of files) {
      // One file, typed as Git has it, hides nothing, whatever the letters of its folders on the disk.
      if (tracked.has(file) && spelled.get(letters(file)).size === 1) continue;
      const real = this.#onDisk(file);
      const disk = real !== null && letters(real) === letters(file) ? real : file;
      let git = file;
      for (let end = file.length; end > 0 && git === file; end = file.lastIndexOf('/', end - 1)) {
        const typed = file.slice(0, end);
        const ways = [...(spelled.get(letters(typed)) || [])];
        // A folder above is right in any letters Git has. The path itself is not: two of Git's can be one on this disk.
        if (end < file.length && ways.includes(typed)) break;
        const other = ways.find(name => name !== typed && !under(files, name + file.slice(end)) && this.#onDisk(name) === this.#onDisk(typed));
        if (other) git = other + file.slice(end);
      }
      if (git === file && under(files, disk)) continue;
      const names = [...new Set([git, disk])];
      const both = git !== file && spelled.get(letters(file))?.has(file); // two of Git's are one here
      const apart = tracked.has(file) ? 'do this step from a store checkout on a disk that keeps capital and small letters apart, such as one on Linux' : 'move its files one at a time, each by the name Git has';
      const next = moving && both ? apart : names.length === 1 ? `type it as ${git}` : moving ? `give it the letters Git has, ${git}, on the disk too, and type it so` : `name it both ways, --path ${names.join(' --path ')}`;
      throw new StoreError(`${file} has other capital or small letters in ${[git !== file && `Git (${git})`, disk !== file && `the folder (${disk})`].filter(Boolean).join(' and in ')}, so a file there would be left out. ${nothing}`, `${next}, then run the store command again.`);
    }
  }

  // A moved file goes into the folders that are there: in other letters than Git or the disk has them, the store would
  // get a second folder that is the same one here.
  #sameFolder(target, spelled, nothing) {
    for (let end = target.lastIndexOf('/'); end > 0; end = target.lastIndexOf('/', end - 1)) {
      const typed = target.slice(0, end);
      if (spelled.get(letters(typed))?.has(typed)) return;
      const real = this.#onDisk(typed);
      const right = this.#oneHere(typed, spelled)[0] || (real !== null && letters(real) === letters(typed) ? real : typed);
      if (right !== typed) throw new StoreError(`the folder ${typed} is there in other capital or small letters (${right}), so the store would get a second one. ${nothing}`, `type it as ${right}${target.slice(end)}, then run the store command again.`);
    }
  }

  // A path as the disk itself writes it, or null when nothing is there or a link on the way leads elsewhere.
  #onDisk(file) {
    try { return path.relative(this.#dir, this.#fs.realpathSync.native(path.join(this.#dir, ...file.split('/')))).split(path.sep).join('/'); } catch (error) { return this.#missing(file, error); }
  }

  // A folder Git cannot open (its path is too long for it on Windows, or this account may not read it) is only a
  // warning to Git, which goes on without what is inside. Returns the files there that Git does not track.
  #allOpened(files, nothing) {
    const looked = this.#git(['ls-files', '-z', '--others', '--', ...files]);
    if (!looked.ok) throw new StoreError(`the files under the named paths could not be listed: ${this.#why(looked)}. ${nothing}`, 'run the same store command again.');
    if (!/could not open directory/i.test(looked.err)) return looked.out.split('\0').filter(Boolean);
    const shut = [...looked.err.matchAll(/^warning: could not open directory '(.+?)\/?': (.+)$/gm)].map(([, folder, why]) => `${folder} (${why.trim()})`);
    throw new StoreError(`Git could not open a folder under the named paths, so what is in it would not be saved: ${shut.length ? firstOf(shut) : this.#why(looked)}. ${nothing}`, 'use shorter folder names, or set core.longpaths to true in the store checkout, when the path is too long; else let this account read the folder; then run the same store command again.');
  }

  // The --message text is scanned before anything is committed, so a commit never carries a secret.
  #checkMessage(message) {
    const hits = scanText(message);
    if (hits.length) throw new StoreError(`the secret scan found ${hits.length} match(es) in --message (${[...new Set(hits.map(hit => hit.rule))].join(', ')}).`, 'write the message without the secret, then retry.');
  }

  // ---- subcommands ----------------------------------------------------------------------------

  status() {
    const { ahead, behind } = this.#position();
    const changes = this.#must(['status', '--porcelain', '--untracked-files=all'], why => `the changes in the store checkout could not be read: ${why}.`, 'run the same store command again.').split(/\r?\n/).filter(Boolean).length;
    return { store: this.#store, branch: this.#branch, folder: this.#dir, ahead: Number.isInteger(ahead) ? ahead : null, behind: Number.isInteger(behind) ? behind : null, changes, ...(this.#merging() ? { half_done_merge: true } : {}), checked: true };
  }

  // One step on a copy of Git's index, a file of this run's own. The copy keeps its time, by which Git tells what changed since.
  #onCopy(step) {
    try { return step(); } catch (error) { throw new StoreError(`Git's index could not be copied to this computer's temp folder (${error?.code || 'unknown'}), so nothing was changed.`, 'free some space there, or let this account write in it, then run the same store command again.'); }
  }

  // Cancels a half-done merge somebody left in the checkout. Git's own cancel also drops what anybody staged since and any
  // conflict solved by hand, so it runs only when all that is there came from the merge itself, and on a copy of Git's
  // index: what is staged meanwhile is not in it. That copy first gets each conflicting file as the disk has it, before its
  // text is judged, so when somebody changes one from there on, Git refuses the cancel and names it.
  #cancelMerge() {
    const { merged, tree } = this.#mergeTree('HEAD', 'MERGE_HEAD');
    if (!tree) throw new StoreError(`the half-done merge could not be told from other work, so it was left as it is: ${OLD_GIT.test(merged.err) ? 'this Git is too old for it' : this.#why(merged)}.`, OLD_GIT.test(merged.err) ? `${NEWER_GIT}, then run sync again.` : `run sync again; if it stops here again, ${OWN_CANCEL}`);
    if (this.#fs.existsSync(path.join(this.#gitDir, 'index.lock'))) throw this.#busy();
    const index = path.join(this.#own, `index-${this.#indexes += 1}`);
    this.#onCopy(() => this.#fs.cpSync(path.join(this.#gitDir, 'index'), index, { preserveTimestamps: true }));
    const others = options => this.#rawEntries(this.#must(['diff', '--cached', ...RAW_DIFF, '--no-renames', tree], 'the half-done merge could not be read.', 'run sync again.', options));
    const look = others({ index });
    const clashes = look.filter(({ status }) => status === 'U').map(({ file }) => file);
    const seen = [index, ...clashes.map(file => path.join(this.#dir, ...file.split('/')))];
    const oldest = () => Math.max(1, Math.floor(Math.min(...seen.map(file => this.#fs.lstatSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Infinity)) / 1000));
    const before = this.#onCopy(oldest);
    // The texts are stored too: by what it holds for a file, Git tells whether to change its line ends.
    const noted = this.#git(['update-index', '-z', '--add', '--remove', '--stdin'], { index, input: clashes.map(file => `${file}\0`).join('') });
    const own = look.filter(({ status, file }) => status !== 'U' || this.#solved(tree, file)).map(({ file }) => file);
    if (own.length) throw new StoreError(`the half-done merge also holds work that is not the merge's own, so it was left as it is: ${firstOf(own)}.`, OWN_CANCEL);
    if (!noted.ok) throw new StoreError(`the files that conflict in the half-done merge could not be read, so it was left as it is: ${this.#why(noted)}.`, `run sync again; if it stops here again, ${OWN_CANCEL}`);
    // Git takes a file with the same size and time for unchanged, unless the index is no newer than any time it had here.
    this.#onCopy(() => { const time = Math.min(before, oldest()); this.#fs.utimesSync(index, time, time); });
    try { this.#must(['merge', '--abort'], 'the half-done merge could not be cancelled.', 'move the local files that are not saved aside, then run sync again.', { index }); } catch (error) {
      if (this.#merging() || /: Git said: /.test(error.stopped)) throw error; // else it was ended right after its last step
    }
    try {
      // Git's own index still has the merge: its files go back to what HEAD has. What was staged since the copy stays,
      // and a conflict solved by then goes back on the disk, where the cancel wrote the old text.
      const theirs = others().filter(({ status }) => status !== 'U');
      const since = new Set(theirs.map(({ file }) => file));
      const lost = theirs.filter(({ status, file }) => status !== 'D' && look.some(was => was.file === file) && !this.#notIn('HEAD', [file]).size).map(({ file }) => file);
      if (lost.length) this.#must(['checkout', '--', ...lost], 'the files that were solved meanwhile could not be put back on the disk.', 'run sync again.');
      const head = this.#files('HEAD', why => `the files of the last commit could not be read: ${why}.`);
      const lines = this.#list(['diff', '--cached', '--name-only', '--no-renames', '-z'], 'the staged change could not be read.').filter(file => !since.has(file)).map(file => (head.has(file) ? heldLine({ ...head.get(file), file }) : goneLine(file, tree)));
      if (lines.length) this.#must(['update-index', '-z', '--index-info'], 'its files could not be unstaged.', 'run sync again.', { input: lines.join('') });
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      throw new StoreError(`the half-done merge was cancelled, and its files are still staged: ${error.stopped}`, `${error.next} When it stops for staged files, first copy out a conflict that somebody solved meanwhile (git show :<file>), since its text may be only there.`);
    }
  }

  // Whether a file that conflicts was changed since the merge wrote it: its text is not the one the merge makes. Only
  // the name of their side can differ, which is what the merge was asked for, so it still names a commit with theirs.
  #solved(tree, file) {
    let here;
    try { here = this.#fs.readFileSync(path.join(this.#dir, ...file.split('/'))); } catch { return this.#exists(file); }
    const made = this.#at(tree, file);
    if (!made) return true;
    const lines = bytes => bytes.toString('latin1').replace(/\r\n/g, '\n').split('\n');
    const merged = lines(this.#must(['cat-file', 'blob', made.split(' ')[2]], `${file} could not be read in the half-done merge.`, 'run sync again.', { buffer: true }));
    const now = lines(here);
    const names = new Set();
    const same = (line, index) => {
      if (line === now[index]) return true;
      const place = /^>{7} MERGE_HEAD(:.*)?$/.exec(line);
      if (!place || !now[index].startsWith('>>>>>>> ') || !now[index].endsWith(place[1] || '')) return false;
      names.add(now[index].slice(8, now[index].length - (place[1] || '').length));
      return true;
    };
    return merged.length !== now.length || !merged.every(same) || ![...names].every(name => this.#namesTheirs(name));
  }

  // Whether a name leads to a commit that holds the merged side. A branch has often moved on since the merge began.
  #namesTheirs(name) {
    const read = this.#git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]);
    return read.ok && this.#contains(read.out.trim(), 'MERGE_HEAD');
  }

  // Fetches and fast-forwards only, after cancelling a half-done merge (every commit stays). It never pushes and never
  // merges: commits the remote lacks are reported as pending, and the next step that sends anything checks and pushes them.
  sync() {
    this.#fetch();
    const cancelled = this.#merging();
    if (cancelled) this.#cancelMerge();
    this.#nothingStaged();
    const { ahead, behind } = this.#position();
    if (!Number.isInteger(ahead)) throw new StoreError('the store branch has no fetched remote copy to compare with.', 'check the network, then run sync again.');
    if (behind > 0 && ahead === 0) this.#follow();
    return { store: this.#store, branch: this.#branch, commit: this.#sha('HEAD'), ...(ahead > 0 ? { pending: ahead } : {}), ...(cancelled ? { cancelled_merge: true } : {}), ...this.#places() };
  }

  // What the store's branch held at `file` when it was last read, or null: after a save, the text that stands there.
  textAt(file) {
    return this.#at(this.#tracking, file) && this.#must(['show', `${this.#tracking}:${file}`], 'the saved file could not be read back.', 'run status, then the same store command again.');
  }

  save({ paths, message }) {
    const files = paths.map(storePath);
    if (!files.length || files.some(file => !file)) throw new StoreError('a --path is not a plain path inside the store.', 'name each path relative to the store top, with no .. or .git part.', 2);
    for (const file of files) {
      if (!this.#inside(`${file}/`) && !this.#inside(file)) throw new StoreError(`${file} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'write the file under one of those folders.');
      const real = this.#realInside(file);
      if (!real) throw new StoreError(`${file} does not exist in the store checkout or leads out of it through a link.`, 'write the file inside the store checkout first.');
    }
    this.#checkMessage(message);
    this.#fetch();
    this.#ready({ mine: files });
    const spelled = this.#nothingLeftOut(files);
    // An ignored file the store already tracks is saved like any other.
    const ignored = this.#untracked(files, ['--ignored', '--exclude-standard']);
    if (ignored.length) throw new StoreError(`Git ignores ${ignored.length} file(s) under the named paths, so they would not be saved: ${firstOf(ignored)}. Nothing was saved.`, 'rename them or change the ignore rule that covers them, or move the ones you do not want out of the named path, then run the same store command again.');
    const { head, entries, tree, left } = this.#orUnstaged(files, () => this.#take(files, spelled));
    const told = { files: files.length, ...(left.length ? { left_out: left } : {}) };
    // The same save run again: the files are already in the kept commit, or already in the store because
    // that commit landed (another store command in this checkout pushes it too).
    const { ahead, behind } = entries.length ? {} : this.#position();
    const there = files.every(file => this.#filesAt(file).length);
    if (there && ahead === 0 && behind === 0) return { store: this.#store, branch: this.#branch, commit: this.#sha('HEAD'), ...told, already_stored: true, ...this.#places() };
    if (there && ahead > 0) return this.#finish(this.#sha('HEAD'), told);
    if (!entries.length) this.#check(entries); // says that nothing would change
    return this.#finish(this.#orUnstaged(files, () => { this.#onKept(tree); return this.#commit(tree, head, message); }), told);
  }

  // Stages the named files and makes the tree of the commit: { head, entries, tree, left }. A file whose text is not in
  // that tree is taken again. One that Git left as it was stops the save; one another program keeps writing is `left`
  // for the answer to name, and the tree has it as it was a moment ago.
  #take(files, spelled) {
    for (let takes = 1, before = new Map(); ; takes += 1) {
      this.#must(['add', '--ignore-removal', '--', ...files], why => `git add refused the paths: ${why}.`, FIX_NAMED);
      const head = this.#sha('HEAD');
      const entries = this.#ownChange(files, spelled, head);
      const { stop } = this.#check(entries, { empty: true });
      if (stop) throw stop;
      const lines = [...entries.filter(({ from }) => from).map(({ from }) => goneLine(from, head)), ...entries.map(heldLine)];
      const tree = entries.length ? this.#treeWith(head, lines, why => `the commit failed, so nothing was pushed: ${why}.`) : head;
      const out = this.#notIn(tree, files);
      this.#allTaken([...out].filter(([file, held]) => before.get(file) === held), 'Nothing was saved.');
      if (!out.size || takes === TAKES) return { head, entries, tree, left: [...out.keys()] };
      before = out;
    }
  }

  // One step of a save of these files. When it stops, nothing they put in Git's index stays staged.
  #orUnstaged(files, step) {
    try { return step(); } catch (error) {
      this.#unstage([...files, ...this.#strays(files, this.#git(['diff', '--cached', '--name-only', '--no-renames', '-z']).out.split('\0'))]);
      throw error;
    }
  }

  // Stops a step for files that Git does not take as the disk has them: [file, held] as #notIn lists them.
  #allTaken(out, nothing) {
    const never = out.filter(([, held]) => !held);
    if (never.length) throw new StoreError(`Git keeps nothing under ${never.length} name(s) in the named paths (a link, a pipe or a file in a folder named .git), so they would be left out: ${firstOf(never.map(([file]) => file))}. ${nothing}`, 'copy the real files into a plain folder there, take those names out of the named paths, then run the same store command again.');
    if (out.length) throw new StoreError(`Git did not take ${out.length} file(s) under the named paths as they are on the disk, so they would be left out: ${firstOf(out.map(([file]) => file))}. ${nothing}`, 'write them once more, so that Git sees a change, and save them; then run the same store command again.');
  }

  // What the named files change against `head`, each by the name it was saved under. What another writer staged
  // elsewhere since is theirs to save, and a file they moved away and we named is new here.
  #ownChange(files, spelled, head) {
    const staged = this.#staged(head);
    // Git puts a new file of a folder it has in two spellings into the one it meets first, named or not.
    const strays = staged.filter(({ status, file }) => status !== 'D' && status !== 'M' && !under(files, file)).map(entry => ({ entry, typed: this.#asNamed(files, entry.file) })).filter(({ typed }) => typed);
    // Of two files in Git that are one here, the disk has one text. It is no change of the other one.
    const twins = staged.filter(({ status, file }) => status === 'M' && under(files, file)).map(entry => ({ entry, others: this.#oneHere(entry.file, spelled) })).filter(({ others }) => others.length);
    const held = twins.length ? this.#files(head, why => `the files in the store checkout could not be read: ${why}.`, twins.flatMap(({ entry, others }) => [entry.file, ...others])) : null;
    const back = twins.filter(({ entry, others }) => {
      const texts = others.map(name => held.get(name)?.sha);
      if (texts.includes(entry.sha)) return true;
      if (texts.every(sha => sha === held.get(entry.file).sha)) return false;
      throw new StoreError(`the store holds ${firstOf([entry.file, ...others])}, which are one file on this disk, so your text would replace one of them. Nothing was saved.`, 'put your text in a file with a new name, then save that one.');
    });
    const lines = [...strays.flatMap(({ entry, typed }) => [goneLine(entry.file, head), heldLine({ ...entry, file: typed })]), ...back.map(({ entry: { file } }) => heldLine({ ...held.get(file), file }))];
    if (lines.length) this.#must(['update-index', '-z', '--index-info'], 'the staged files could not be given the names they were saved by.', 'run the same store command again.', { input: lines.join('') });
    return (lines.length ? this.#staged(head) : staged).filter(({ file }) => under(files, file)).map(entry => (entry.from && !under(files, entry.from) ? { ...entry, status: 'A', score: null, from: null } : entry));
  }

  // The staged names that are files below the named paths in the other letters Git has their folder in.
  #strays(files, names) { return names.filter(file => file && !under(files, file) && this.#asNamed(files, file)); }

  // Nothing on the disk changes.
  #unstage(files) { this.#git(['reset', '--quiet', '--', ...files]); }

  // The name below the named paths of a file that Git has in other letters, when the two are one file here; else null.
  #asNamed(files, name) {
    const folder = files.find(file => under([letters(file)], letters(name)));
    const typed = folder && folder + name.slice(folder.length);
    const real = typed ? this.#onDisk(name) : null;
    return real !== null && real === this.#onDisk(typed) ? typed : null;
  }

  // The files the disk has under the named paths whose text `tree` lacks there, each with the text `tree` has in its
  // place, or '' when it has none. Git's own list of what changed is not asked: it takes a file of the same size and
  // time as unchanged. A text counts as Git would store it now, or byte for byte, since Git keeps a file's line ends.
  #notIn(tree, files) {
    const held = this.#files(tree, why => `what would be saved could not be read: ${why}.`, files);
    const spelled = spellings(held.keys());
    const here = [...new Set(files.flatMap(file => this.#filesAt(file)))];
    const out = new Map();
    let left = [];
    for (const file of here) {
      const names = [file, ...this.#oneHere(file, spelled)].filter(name => held.has(name));
      if (!names.length) out.set(file, '');
      else if (this.#look(file)?.isFile()) left.push({ file, texts: names.map(name => held.get(name).sha) }); // a link has no text of its own
    }
    for (const flags of [[], ['--no-filters']]) {
      if (!left.length) break;
      const made = this.#must(['hash-object', ...flags, '--stdin-paths'], 'the files under the named paths could not be read again.', 'run the same store command again.', { input: `${left.map(({ file }) => (/["\\\n\r\t]/.test(file) ? JSON.stringify(file) : file)).join('\n')}\n` }).split(/\r?\n/);
      left = left.filter(({ texts }, index) => !texts.includes(made[index]));
    }
    for (const { file, texts } of left) out.set(file, texts.join());
    return out;
  }

  move({ from, to, message }) {
    const source = storePath(from);
    const target = storePath(to);
    if (!source || !target) throw new StoreError('--from and --to must be plain paths inside the store.', 'name them relative to the store top, with no .. or .git part.', 2);
    if (!this.#inside(`${target}/`)) throw new StoreError(`${target} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'move it under one of those folders.');
    this.#checkMessage(message);
    this.#fetch();
    this.#finishStoppedMove(source, target, message);
    // Once the checkout holds the new place, no file moves any more: what was changed there since is theirs to save.
    this.#ready(this.#exists(target) && this.#at('HEAD', target) !== null ? { mine: [target] } : { cleanTree: true });
    if (!this.#realInside(source) || this.#exists(target) || this.#at('HEAD', target) !== null) {
      const again = this.#movedBefore(source, target);
      if (again) return again;
      if (!this.#realInside(source)) throw new StoreError(`${source} does not exist in the store checkout or leads out of it through a link.`, 'name a tracked file or folder.');
      throw new StoreError(`${target} already exists.`, 'pick a new target path.');
    }
    this.#nothingLeftOut([source], target);
    // The move is what HEAD holds at the source, under the target's name, and it is checked before a file moves.
    const head = this.#sha('HEAD');
    const tree = this.#movedTree(head, this.#heldAt(head, source), source, target);
    if (!tree) throw new StoreError(`${source} is not in the store, so there is nothing to move there.`, 'commit it with save first, then move it.');
    this.#nothingUnsaved(source);
    this.#onKept(tree);
    // git mv needs the target's folder; create it inside the checkout (a link on the way is refused).
    this.#makeParent(target);
    this.#must(['mv', '--', source, target], why => `git mv could not move ${source}: ${why}.`, FIX_NAMED);
    return this.#finish(this.#commit(tree, head, message), { from: source, to: target, ...this.#leftOut([source, target]) });
  }

  // For the answer of a move: every file at the old or the new place whose text the last commit does not hold there.
  #leftOut(files) {
    const out = [...this.#notIn('HEAD', files).keys()];
    return out.length ? { left_out: out } : {};
  }

  // The files a commit holds at `source`.
  #heldAt(head, source) { return this.#files(head, why => `${source} could not be read in the store checkout: ${why}.`, [source]); }

  // The tree of `head` with these files of `source` at `target`, checked, or null when there are none. A pure rename
  // brings no new content, so the check refuses only a link, a nested repository or a target outside the folders.
  #movedTree(head, held, source, target) {
    if (!held.size) return null;
    const lines = [...[...held.keys()].map(file => goneLine(file, head)), ...[...held].map(([file, entry]) => heldLine({ ...entry, file: `${target}${file.slice(source.length)}` }))];
    const tree = this.#treeWith(head, lines, why => `the move could not be made, and nothing was moved: ${why}.`);
    this.#checkMove(head, tree);
    return tree;
  }

  #checkMove(head, tree) {
    const { stop } = this.#check(this.#rawEntries(this.#must(['diff-tree', '-r', ...RAW_DIFF, head, tree], 'the move could not be read, and nothing was moved.', 'run the same store command again.')));
    if (stop) throw stop;
  }

  // Stops a move of a folder that holds a file the store lacks, since Git moves only what it tracks. One that Git is
  // told to ignore goes along, and the answer names it.
  #nothingUnsaved(source) {
    const unsaved = this.#untracked([source], ['--exclude-standard']);
    if (unsaved.length) throw new StoreError(`${source} holds ${unsaved.length} file(s) that are not in the store, so the move would leave them out: ${firstOf(unsaved)}. Nothing was moved.`, 'save them first with save, or move them out of that folder, then run the same store command again.');
    const ignored = this.#untracked([source]);
    this.#allTaken([...this.#notIn('HEAD', [source])].filter(([file]) => !ignored.includes(file)), 'Nothing was moved.');
  }

  // What a commit or tree holds at one path: "<mode> <type> <sha>", or null when it holds nothing there.
  #at(commit, file) {
    const line = this.#must(['ls-tree', '-z', commit, '--', file], `${file} could not be read in the store checkout.`, 'run the same store command again.').split('\0').find(entry => entry.endsWith(`\t${file}`));
    return line ? line.slice(0, line.indexOf('\t')) : null;
  }

  // Whether going from `before` to `after` is this very move: the whole of `source` is now at `target`,
  // which was free, and `source` is gone.
  #isMove(before, after, source, target) {
    const was = this.#at(before, source);
    return was !== null && was === this.#at(after, target) && this.#at(after, source) === null && this.#at(before, target) === null;
  }

  // A run of this move that was stopped before its commit left the files at the new place, staged there or, stopped
  // inside `git mv`, not staged. When every file HEAD holds at `source` is now at `target` and nothing else is
  // staged, the move is committed now, with the texts HEAD holds: a file changed since stays changed there. Anything
  // else is left as it is, and #ready says what is in the way.
  #finishStoppedMove(source, target, message) {
    if (this.#merging() || !this.#exists(target)) return;
    const head = this.#sha('HEAD');
    const held = this.#heldAt(head, source);
    const went = [...held].map(([file, entry]) => ({ ...entry, file: `${target}${file.slice(source.length)}` }));
    if (!held.size || this.#at(head, target) !== null || [...held.keys()].some(file => this.#exists(file)) || !went.every(({ file }) => this.#exists(file))) return;
    if (!this.#list(['diff', '--cached', '--name-only', '--no-renames', '-z'], 'the staged change could not be read.').every(file => under([source, target], file))) return;
    const tree = this.#movedTree(head, held, source, target);
    this.#onKept(tree, [], `move ${target} back to ${source} in the store checkout (git mv, or a plain rename when nothing is staged), then `);
    // The commit needs the move staged as it is. What they staged there since goes back on top of it, whatever comes.
    const listed = new Map(this.#list(['ls-files', '-s', '-z', '--', source, target], 'the tracked files could not be listed.').map(line => { const [, mode, sha, file] = /^(\d{6}) ([0-9a-f]+) \d\t([^]*)$/.exec(line); return [file, { mode, sha, file }]; }));
    const differ = went.filter(({ mode, sha, file }) => listed.get(file)?.sha !== sha || listed.get(file).mode !== mode);
    const stage = lines => { if (lines.length) this.#must(['update-index', '-z', '--index-info'], 'the move an earlier run began could not be staged.', FIX_NAMED, { input: lines.join('') }); };
    stage([...[...held.keys()].filter(file => listed.has(file)).map(file => goneLine(file, head)), ...differ.map(heldLine)]);
    try { this.#commit(tree, head, message); } finally { stage(differ.filter(({ file }) => listed.has(file)).map(({ file }) => heldLine(listed.get(file)))); }
  }

  // The answer for a move whose source is gone or whose target is taken, when an earlier commit made this
  // very move: sent now if the store lacks it, already_moved if the store has it. Null when none did.
  #movedBefore(source, target) {
    if (this.#at('HEAD', target) === null) return null;
    // The store never deletes a file, so the commits that took one away from `source` are moves, and few. A merge is
    // one when somebody committed theirs while the files had moved.
    const made = this.#must(['log', '--format=%H', '--diff-merges=first-parent', '--no-patch', '--no-renames', '--no-follow', '--no-show-signature', '--diff-filter=D', 'HEAD', '--', source], 'the earlier moves could not be read.', 'run the same store command again.', { timeout: 300000 }).split(/\r?\n/).filter(Boolean)
      .find(commit => this.#isMove(`${commit}^`, commit, source, target));
    if (!made) return null;
    const left = this.#leftOut([source, target]);
    if (!this.#contains(this.#tracking, made)) return this.#finish(this.#sha('HEAD'), { from: source, to: target, ...left });
    if (this.#at(this.#tracking, target) === null || this.#at(this.#tracking, source) !== null) throw new StoreError(`the store already has this move (commit ${made.slice(0, 7)}), and ${source} or ${target} changed there since.`, 'run sync, look at both paths, then name what is still to move and a new target path.');
    return { store: this.#store, branch: this.#branch, commit: made, from: source, to: target, already_moved: true, ...left, ...this.#pending() };
  }

  // Commits kept here that the store lacks, and where our texts are, for an answer that sends nothing.
  #pending() { return { ...(this.#resumed ? { pending: this.#resumed } : {}), ...this.#places() }; }

  mergeBranch({ branch, message }) {
    this.#checkBranch(branch);
    this.#checkMessage(message);
    this.#fetch();
    // A branch deleted since an earlier run merged it is still known here as it was last fetched.
    const other = `${OTHER_REFS}/${branch}`;
    const gone = this.#remoteTip(branch) === null;
    if (!gone) this.#fetch(branch);
    const known = !gone || this.#must(['for-each-ref', '--format=%(refname)', other], 'the branches fetched before could not be listed.', 'run the same store command again.').split(/\r?\n/).includes(other);
    // Once the checkout holds the merge, nothing in it changes any more, so a changed file is in nobody's way.
    const holds = () => known && this.#contains('HEAD', other);
    this.#ready({ cleanTree: !holds() });
    const here = holds();
    if (gone && !here) throw new StoreError(`the store has no branch ${branch}.`, 'check the name; a branch that was merged and deleted needs no merge.');
    if (here) {
      const side = this.#sha(other);
      const made = this.#mergeOf(side, 1, 'HEAD');
      if (made) this.#told.push(...this.#placesIn(side, made.parents[0], made.commit));
    }
    // Merged here is not merged in the store: an earlier run may have kept the merge unsent.
    if (here && this.#contains(this.#tracking, other)) return { store: this.#store, branch: this.#branch, merged: branch, nothing_to_merge: true, ...(gone ? { branch_gone: true } : {}), ...this.#pending() };
    if (here) return this.#finish(this.#sha('HEAD'), { merged: branch });
    const history = this.#scanBlobs(this.#unchecked(`HEAD..${other}`));
    if (history) throw history;
    // Made beside the checkout, which then moves to it: a step that stops on the way has nothing to undo, and no
    // other writer's files are in the commit or taken off the disk.
    const ours = this.#sha('HEAD');
    const { merged, tree } = this.#mergeTree(ours, other);
    if (merged.status === 1) throw new StoreError(`${branch} does not merge cleanly into ${this.#branch}.`, 'update that branch from the store branch first.');
    const failed = why => `merging ${branch} failed, and nothing was merged: ${why}.`;
    if (OLD_GIT.test(merged.err)) throw new StoreError(failed('this Git is too old for it'), `${NEWER_GIT}, then run the same store command again.`);
    if (!tree) throw new StoreError(failed(this.#why(merged)), 'fix what the reason names, if anything, then run the same store command again.');
    const side = this.#place(this.#sha(other), ours, tree, [], failed);
    const { stop } = this.#check(this.#rawEntries(this.#must(['diff-tree', '-r', ...RAW_DIFF, ours, side.tree], 'the merged change could not be read.', 'run the same store command again.')));
    if (stop) throw stop;
    this.#onKept(side.tree, [other]);
    this.#told.push(...side.places);
    const commit = this.#commitTree(side.tree, [ours, other], message, why => `the commit failed, so nothing was pushed: ${why}.`);
    this.#must([...FAST_FORWARD, commit], failed, CLEAR_WAY);
    return this.#finish(commit, { merged: branch });
  }

  deleteMergedBranch({ branch }) {
    this.#checkBranch(branch);
    const bound = this.#remoteTip(this.#branch);
    const tip = this.#remoteTip(branch);
    if (!tip) throw new StoreError(`the store has no branch ${branch}.`, 'nothing to delete: an earlier run deleted it, or the name is wrong.');
    // GitHub decides "already merged": the branch tip must be the bound tip or behind it.
    if (!bound || !['identical', 'behind'].includes(this.#compare(bound, tip))) throw new StoreError(`${branch} has commits that are not in ${this.#branch}, so deleting it could lose the only copy.`, `merge it first with merge-branch --branch ${branch}.`);
    // The lease makes the delete hold only while the branch tip is still the one checked above; it
    // never forces an update.
    const asked = this.#git(['push', '--quiet', '--porcelain', `--force-with-lease=refs/heads/${branch}:${tip}`, 'origin', '--delete', `refs/heads/${branch}`], { timeout: 120000 });
    // The store says what became of it, whatever the push said.
    const left = this.#checkAfter(`the delete of ${branch} was sent, and whether it is gone is not known`, 'run the same store command again; it says when the store has no such branch.', () => this.#remoteTip(branch));
    if (left && asked.ok) throw new StoreError(`the read-back still lists ${branch} on the store.`, 'check the store on GitHub.');
    if (left) throw new StoreError(`the store did not delete ${branch}: ${left === tip ? readFailure(asked, this.#hidden).reason : 'it moved meanwhile'}.`, 'fix what the reason names, if anything, then run the same store command again.');
    const deleted = read => this.#checkAfter(`${branch} is deleted from the store`, `check on GitHub that ${this.#branch} holds commit ${tip.slice(0, 7)}, the deleted branch's last one.`, read);
    const after = deleted(() => this.#remoteTip(this.#branch));
    if (!after || !['identical', 'behind'].includes(deleted(() => this.#compare(after, tip)))) throw new StoreError(`the read-back on GitHub does not show ${tip.slice(0, 7)} inside ${this.#branch}.`, 'tell the owner now; GitHub may still hold the commit.');
    return { store: this.#store, branch: this.#branch, deleted: branch, tip, read_back: true };
  }

  #checkBranch(branch) {
    if (typeof branch !== 'string' || !BRANCH.test(branch) || branch.includes('..') || branch.endsWith('.lock')) throw new StoreError('--branch is not a plain branch name.', 'name the store branch.', 2);
    if (branch.toLowerCase() === this.#branch.toLowerCase()) throw new StoreError(`${branch} is the bound store branch itself.`, 'name another store branch.');
  }

  #exists(file) { return Boolean(this.#look(file)); }

  // What the disk has at a path, or null when nothing is there. Any other fault is no answer.
  #look(file) {
    try { return this.#fs.lstatSync(path.join(this.#dir, ...file.split('/'))); } catch (error) { return this.#missing(file, error); }
  }

  // Null for a path that is not there; one this account cannot read stops the step.
  #missing(file, error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw new StoreError(`${file} could not be read in the store checkout (${error?.code || 'unknown'}).`, 'let this account read it, then run the same store command again.');
  }

  // Every file the disk has at a path: itself, or all below it. An empty folder holds no text to save.
  #filesAt(file) {
    const seen = this.#look(file);
    if (!seen || !seen.isDirectory()) return seen ? [file] : [];
    try { return this.#fs.readdirSync(path.join(this.#dir, ...file.split('/'))).flatMap(name => this.#filesAt(`${file}/${name}`)); } catch (error) {
      if (error instanceof StoreError) throw error;
      throw new StoreError(`${file} could not be opened in the store checkout (${error?.code || 'unknown'}).`, 'let this account read it, then run the same store command again.');
    }
  }

  // Whether the path exists and its real path stays inside the store checkout (no link leads out).
  #realInside(file) {
    try {
      const real = this.#fs.realpathSync.native(path.join(this.#dir, ...file.split('/')));
      const relative = path.relative(this.#dir, real);
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    } catch { return false; }
  }
}

// ---- command line --------------------------------------------------------------------------------

const USAGE = `Usage: node repo/scripts/toolkit-store.cjs <${COMMANDS.join('|')}> --store <folder> [options] [--json]\n`;

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command)) throw new StoreError(`unknown command ${JSON.stringify(command || '')}.`, 'see the usage line.', 2);
  const options = { command, json: false, paths: [] };
  const names = { '--store': 'store', '--repo-root': 'repoRoot', '--path': 'paths', '--message': 'message', '--from': 'from', '--to': 'to', '--branch': 'branch' };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--json') { options.json = true; continue; }
    const value = rest[index += 1];
    if (!VALUE_FLAGS[command].includes(arg) || value === undefined || value.startsWith('--')) throw new StoreError(`unknown or incomplete argument ${JSON.stringify(arg)} for ${command}.`, 'see the usage line.', 2);
    if (arg === '--path') options.paths.push(value);
    else if (options[names[arg]] !== undefined) throw new StoreError(`${arg} was given twice.`, 'give it once.', 2);
    else options[names[arg]] = value;
  }
  if (['save', 'move', 'merge-branch'].includes(command) && !MESSAGE.test(options.message || '')) throw new StoreError('--message is missing or not one plain line of at most 200 characters.', 'add --message "<what this saves>".', 2);
  if (command === 'save' && !options.paths.length) throw new StoreError('save needs at least one --path.', 'add --path <store path>.', 2);
  if (command === 'move' && (!options.from || !options.to)) throw new StoreError('move needs --from and --to.', 'add both.', 2);
  if (['merge-branch', 'delete-merged-branch'].includes(command) && !options.branch) throw new StoreError(`${command} needs --branch.`, 'add --branch <store branch>.', 2);
  return options;
}

function run(options, deps = {}) {
  const store = new EvidenceStore(deps);
  try {
    store.open({ store: options.store, repoRoot: options.repoRoot });
    if (LOCKED.has(options.command)) store.hold();
    switch (options.command) {
      case 'status': return store.status();
      case 'sync': return store.sync();
      case 'save': return store.save({ paths: options.paths, message: options.message });
      case 'move': return store.move({ from: options.from, to: options.to, message: options.message });
      case 'merge-branch': return store.mergeBranch({ branch: options.branch, message: options.message });
      default: return store.deleteMergedBranch({ branch: options.branch });
    }
  } catch (error) {
    throw error instanceof StoreError ? store.stop(error) : error;
  } finally { store.close(); }
}

function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.stdout || (text => process.stdout.write(text));
  const err = deps.stderr || (text => process.stderr.write(text));
  let options;
  try { options = parseArgs(argv); } catch (error) { err(`${error.message}\n${USAGE}`); return 2; }
  try {
    const result = run(options, { say: err, ...deps });
    out(options.json ? `${JSON.stringify({ command: options.command, ok: true, ...result }, null, 2)}\n`
      : `Done: ${options.command} ${Object.entries(result).map(([key, value]) => `${key}=${value}`).join(' ')}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    if (options.json) out(`${JSON.stringify({ command: options.command, ok: false, stopped: error.stopped, next: error.next }, null, 2)}\n`);
    else err(`${error.message}\n`);
    return error.exitCode;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ COMMANDS, VALUE_FLAGS, PLAIN_CONFIG, EvidenceStore, StoreError, mergedStoreBinding, parseArgs, storePath, main });
