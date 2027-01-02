'use strict';

// Refuses shell commands that would put AI attribution into a commit or a pull request: a
// Co-Authored-By trailer naming Claude or Anthropic, a Claude-Session trailer (: or =), a claude.ai session
// link, or a "Generated with Claude Code" footer. It looks only at `git commit` and `gh pr create` (or
// its alias `gh pr new`) / `gh pr edit` / `gh pr merge`, in the command text and in a message or body file the command names. Ordinary text
// that merely mentions Claude passes. Used by the Claude Code PreToolUse hook and the Codex helper hook.
//
// It also refuses force pushes (--force, -f, --force-with-lease, --mirror or a +refspec) in a
// Toolkit-governed (GitHub governance ENABLED, or the working-tree binding says enabled) or personal-data-guarded
// repository and to an evidence store (a TRANSPORT-* repository), since they rewrite history. Skipped
// commit and push checks (--no-verify, core.hooksPath) are a written rule, not a hook: CI is the
// backstop. This is best effort: CI and branch rules are the backstop. Not covered: remote.*.push or
// remote.*.mirror settings, and what toolkit-push-reader.cjs names as not covered. For store pushes, also
// not covered: a remote set only in a worktree's config.worktree or in a file the config includes
// (include.path), and a url.<store>.pushInsteadOf rewrite of another remote.
//
// It refuses any raw `git push` to an evidence store that an enabled merged binding cached on this
// computer names (a delete included, a dry run excepted): store work goes through toolkit-store.cjs,
// which checks the store itself. With no cached binding the push is not judged here.
//
// Last, a `git push` or `gh pr create` that passed those checks is refused when what it would send
// carries a credential or, in a repository with the personal-data guard, personal data (toolkit-push-check.cjs),
// including what a `git commit` earlier in the same command could add. A push whose folder cannot be found is refused. A push or new
// pull request the step could not check (git missing, too slow, a setting unreadable, no base branch,
// or the check itself missing, throwing or never finishing) is refused too, on every host, with the
// cause and the way through (outgoingRefusal): a credential that leaves cannot be taken back. The check
// runs in its own node process with a time limit, so one that hangs is stopped and still refuses.
// For a Codex call that names no folder, the push check finds the working tree itself or refuses.
//
// The force-push, store-push and credential checks read pushes only through the closed reader
// (toolkit-push-reader.cjs): a line that may push or open a pull request and is not wholly inside the
// shapes it knows is refused with the plain form to use. The attribution check reads commit and pull
// request text its own way.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { STORE_PUSH_MESSAGE, ShellCall, commandWord, githubSlug, mentions, plainGitLine, readGaveUp, runsProgram, shellCommands, shellOf, shellPath, spellingReadings } = require('./toolkit-shell-call.cjs');
const { readPushes } = require('./toolkit-push-reader.cjs');

const MESSAGE = 'Remove the AI attribution trailers, session links and generated footers, then retry.';
const ATTRIBUTION_PATTERNS = Object.freeze([
  /https?:\/\/claude\.ai\/(?:code\/)?(?:session|chat)[^\s"'`)]*/i,
  /Generated with \[?Claude Code/i
]);
const GIT_VALUE_OPTIONS = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
const MAX_COMMAND_CHARS = 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_DIRECTORY_OPTIONS = 64;
const DIRECTORY_LIMIT = `This shell command exceeds the attribution check's ${MAX_DIRECTORY_OPTIONS} git -C options per command. Split it into smaller commands and retry.`;
const MAX_FILE_OPTIONS = 64;
const FILE_LIMIT = `This shell command exceeds the attribution check's ${MAX_FILE_OPTIONS} file options per command or unpaired file options across the text. Split it into smaller commands and retry.`;
// Retain the old file screen when shell syntax prevents pairing an option with its command.
const FILE_OPTIONS = /(?:^|\s)(?:-F(?:=|\s+)?|--file(?:=|\s+)|--body-file(?:=|\s+))("[^"]+"|'[^']+'|[^\s"']+)/g;

// One word scan, without retrying the remainder of a line for every occurrence of git.
// Raw text deliberately includes wrappers, substitutions, here-documents and here-strings, and is
// also read as the shell spells its words (spellingReadings: gi\t commit, g\h pr create). A quoted
// '--%' stays an argument that gh refuses, so those readings do not take it for the stop-parsing word.
const QUOTED_STOP_PARSING = /(["'])--%\1/g;
function commitOrPr(text) {
  return rawCommitOrPr(text) || spellingReadings(text.replace(QUOTED_STOP_PARSING, '$1-$1')).some(rawCommitOrPr);
}
function rawCommitOrPr(text) {
  let git = false;
  for (const [word] of text.matchAll(/\bgit\b|\bcommit\b|[\n;&|]/g)) {
    if (word === 'git') git = true;
    else if (word === 'commit') { if (git) return true; }
    else git = false;
  }
  return /\bgh\s+(?:--%\s+)*pr\s+(?:create|new|edit|merge)\b/.test(text);
}

// PowerShell's stop-parsing word, `--%` unquoted, hands the rest of the line to the program as it is,
// so `gh --% pr create` still runs `gh pr create`. The word is dropped before a command is read, the
// way the closure reader drops it (toolkit-shell-call.cjs); a quoted '--%' stays an argument that gh refuses.
function withoutStopParsing(current, text) {
  const keep = current.words.map((word, index) => !(word === '--%' && text.startsWith('--%', current.offsets[index])));
  if (keep.every(Boolean)) return current;
  const kept = (list) => list.filter((_, index) => keep[index]);
  return { ...current, words: kept(current.words), offsets: kept(current.offsets), expanding: kept(current.expanding) };
}

function trailerStart(line, name) {
  let start = line.indexOf(name);
  while (start !== -1) {
    let end = start + name.length;
    while (line[end] === ' ' || line[end] === '\t') end += 1;
    if (line[end] === ':' || line[end] === '=') return start;
    start = line.indexOf(name, end);
  }
  return -1;
}

function hasAttribution(text) {
  const value = String(text || '');
  const trailer = value.toLowerCase().split('\n').some((line) => {
    if (trailerStart(line, 'claude-session') !== -1) return true;
    const start = trailerStart(line, 'co-authored-by');
    // A trailer naming Claude or an anthropic.com address; this is text matching, not URL checking.
    return start !== -1 && /claude|anthropic\.com/.test(line.slice(start));
  });
  return trailer || ATTRIBUTION_PATTERNS.some((pattern) => pattern.test(value));
}

// Find the relevant subcommand after git's global options. Each -C is relative to the previous
// folder, while gh always uses the base folder. Option values cannot be mistaken for subcommands.
// The program and subcommand words are read as the shell runs them (runsProgram, commandWord).
// gh's pull request verbs that carry a title or body; `new` is gh's own alias of `create`.
const PR_MESSAGE_VERBS = ['create', 'new', 'edit', 'merge'];
function messageCommand({ words, offsets }, root) {
  const start = words.findIndex((word) => runsProgram(word, 'git') || runsProgram(word, 'gh'));
  if (start === -1) return null;
  if (runsProgram(words[start], 'gh')) {
    return commandWord(words[start + 1] ?? '') === 'pr' && PR_MESSAGE_VERBS.includes(commandWord(words[start + 2] ?? ''))
      ? { base: root, git: false, words: words.slice(start + 3), offsets: offsets.slice(start + 3) } : null;
  }
  let base = root;
  let directories = 0;
  for (let index = start + 1; index < words.length; index += 1) {
    const word = words[index];
    if (GIT_VALUE_OPTIONS.has(word)) {
      const value = words[++index];
      if (value === undefined) return null;
      if (word === '-C') {
        if (++directories > MAX_DIRECTORY_OPTIONS) return { refusal: DIRECTORY_LIMIT };
        if (value) base = shellPath(base, value);
      }
    } else if (word.startsWith('-C') && word.length > 2) {
      if (++directories > MAX_DIRECTORY_OPTIONS) return { refusal: DIRECTORY_LIMIT };
      base = shellPath(base, word.slice(2));
    } else if (!word.startsWith('-')) return commandWord(word) === 'commit' ? { base, git: true, words: words.slice(index + 1), offsets: offsets.slice(index + 1) } : null;
    // Other global options, including --option=value and attached -c values, occupy one word.
  }
  return null;
}

function namedFiles({ words, offsets, git }) {
  const files = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const offset = offsets[index];
    if (word === '--') break;
    let raw; let fileOption = false;
    if (word === '--file' || word === '--body-file' || (!git && word === '-F')) {
      fileOption = true; raw = words[++index];
    } else if (word.startsWith('--file=')) { fileOption = true; raw = word.slice(7); }
    else if (word.startsWith('--body-file=')) { fileOption = true; raw = word.slice(12); }
    else if (!git && word.startsWith('-F')) { fileOption = true; raw = word.slice(word[2] === '=' ? 3 : 2); }
    else if (git && word.startsWith('-') && !word.startsWith('--')) {
      for (let letter = 1; letter < word.length; letter += 1) {
        if (!'mFcCt'.includes(word[letter])) continue;
        const value = word.slice(letter + 1) || words[++index];
        if (word[letter] === 'F') {
          fileOption = true; raw = value;
          // Retain the existing -F=file spelling too.
          if (raw?.startsWith('=')) raw = raw.slice(1);
        }
        break;
      }
    }
    if (fileOption) {
      files.push({ raw, offset });
      if (files.length > MAX_FILE_OPTIONS) return { refusal: FILE_LIMIT };
    }
  }
  return { files };
}

function readSmallFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return '';
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

// Cache both resolution and inspection for one call, including missing and oversized files.
class AttributionFileScreen {
  constructor(readFile = readSmallFile) {
    this.readFile = readFile;
    this.resolved = new Map();
    this.checked = new Map();
  }

  hasAttribution(base, raw) {
    if (!raw || raw === '-') return false;
    if (!this.resolved.has(base)) this.resolved.set(base, new Map());
    const paths = this.resolved.get(base);
    if (!paths.has(raw)) paths.set(raw, shellPath(base, raw));
    const file = paths.get(raw);
    if (!this.checked.has(file)) this.checked.set(file, hasAttribution(this.readFile(file)));
    return this.checked.get(file);
  }
}

// Returns the refusal reason, or '' when the command may run.
function attributionRefusal(command, cwd) {
  const text = String(command || '');
  if (text.length > MAX_COMMAND_CHARS) return `This shell command exceeds the attribution check's ${MAX_COMMAND_CHARS}-character limit. Split it into smaller commands and retry.`;
  const rawCommand = commitOrPr(text);
  if (rawCommand && hasAttribution(text)) return MESSAGE;
  const root = cwd || process.cwd();
  const commands = shellCommands(text).map((current) => messageCommand(withoutStopParsing(current, text), root)).filter(Boolean);
  if (commands.some((current) => current.refusal)) return DIRECTORY_LIMIT;
  if (!rawCommand && !commands.length) return '';
  if (hasAttribution(text)) return MESSAGE;
  const paired = new Set();
  const screen = new AttributionFileScreen();
  for (const current of commands) {
    const result = namedFiles(current);
    if (result.refusal) return result.refusal;
    for (const { raw, offset } of result.files) {
      paired.add(offset);
      if (screen.hasAttribution(current.base, raw)) return MESSAGE;
    }
  }
  // The legacy -C interpretation is retained only for unpaired files. Always check the base
  // folder too: a wrapper or an unmatched quote must not silently disable file screening.
  const legacyDirectory = /\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/.exec(text)?.[1]?.replace(/^["']|["']$/g, '');
  const bases = legacyDirectory ? [root, shellPath(root, legacyDirectory)] : [root];
  let unpaired = 0;
  for (const match of text.matchAll(FILE_OPTIONS)) {
    const offset = match.index + (/\s/.test(match[0][0]) ? 1 : 0);
    if (paired.has(offset)) continue;
    if (++unpaired > MAX_FILE_OPTIONS) return FILE_LIMIT;
    const raw = match[1].replace(/^["']|["']$/g, '');
    if (raw === '-') continue;
    for (const base of bases) if (screen.hasAttribution(base, raw)) return MESSAGE;
  }
  return '';
}

const FORCE_MESSAGE = 'This command force-pushes (--force, -f, --force-with-lease, --mirror or a +refspec). Toolkit-governed repositories and evidence stores keep their history: push a new commit or a merge commit instead, or push to a new branch.';
const PUSH_VALUE_LETTERS = 'o';
const PUSH_VALUE_OPTIONS = new Set(['--repo', '--receive-pack', '--exec', '--push-option']);

// Whether a push rewrites history on the remote: --force and its abbreviations, -f in a
// short-option bundle, --force-with-lease, --mirror, or a refspec that starts with +.
function forcePush(args) {
  let positional = 0;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { positional = Infinity; continue; }
    if (positional !== Infinity && word.startsWith('--')) {
      if (word.startsWith('--force') || (word.length >= 5 && '--force'.startsWith(word)) || word === '--mirror') return true;
      if (PUSH_VALUE_OPTIONS.has(word)) index += 1;
      continue;
    }
    if (positional !== Infinity && word.startsWith('-') && word.length > 1) {
      for (let letter = 1; letter < word.length; letter += 1) {
        if (word[letter] === 'f') return true;
        if (PUSH_VALUE_LETTERS.includes(word[letter])) { if (letter === word.length - 1) index += 1; break; }
      }
      continue;
    }
    // The first word after the options is the remote; the rest are refspecs.
    if (positional++ > 0 && word.startsWith('+')) return true;
  }
  return false;
}

// A git folder's config text. A linked worktree's own git folder (.git/worktrees/<name>) has none:
// its commondir file names the main repository's git folder, whose config it shares.
function gitDirConfig(gitDir) {
  const common = readSmallFile(path.join(gitDir, 'commondir')).trim();
  return readSmallFile(path.join(common ? path.resolve(gitDir, common) : gitDir, 'config'));
}

// The repository's git config text, also for a worktree whose .git is a file.
function gitConfigText(root) {
  const dotGit = path.join(root, '.git');
  let gitDir = dotGit;
  try {
    if (fs.statSync(dotGit).isFile()) gitDir = path.resolve(root, readSmallFile(dotGit).replace(/^gitdir:\s*/, '').trim());
  } catch { return ''; }
  return gitDirConfig(gitDir);
}

// An evidence store by its repository name: a remote URL ending in TRANSPORT-<name>.
const STORE_URL = /(?:^|[/:])transport-[\w.-]+?(?:\.git)?\/?$/i;
function storeUrl(url) { return STORE_URL.test(String(url || '').trim()); }

// Whether the repository's GitHub governance state is ENABLED (setup finished or not), or ERROR (a
// merged binding that cannot be used never quietly drops protection). A state that cannot be read, or
// a copy without the state module, counts as not enabled here; the working-tree binding and
// guard-config checks below still apply.
function governanceEnabled(root, registryOptions) {
  try { return ['ENABLED', 'ERROR'].includes(require('./toolkit-governance-state.cjs').governanceState(root, registryOptions).state); } catch { return false; }
}

// Whether the working-tree programme binding says governance is enabled, even if the rest of it does
// not parse: governed repositories no longer carry a rules block, so the binding is the file signal
// that keeps one protected while its governance state cannot be read.
const BINDING_ENABLED = /"governance"\s*:\s*"enabled"/;
function bindingSaysEnabled(root) {
  return BINDING_ENABLED.test(readSmallFile(path.join(root, '.github', 'toolkit-programme.json')));
}

// What protects the repository a folder is in: `checked` when the nearest folder with a .git entry
// carries the guard config or a working-tree binding that says enabled, or its GitHub governance is
// ENABLED, `store` when one of its remotes is an evidence store.
function repositoryKind(folder, cache, registryOptions = {}) {
  if (cache.has(folder)) return cache.get(folder);
  let answer = { checked: false, store: false };
  const current = repositoryRoot(folder);
  if (current) {
    answer = {
      checked: fs.existsSync(path.join(current, '.github', 'personal-data-guard.json'))
        || bindingSaysEnabled(current)
        || governanceEnabled(current, registryOptions),
      store: [...gitConfigText(current).matchAll(/^\s*url\s*=\s*(.+)$/gim)].some((match) => storeUrl(match[1])),
    };
  }
  cache.set(folder, answer);
  return answer;
}

// The nearest folder at or above `folder` with a .git entry, or null.
function repositoryRoot(folder) {
  for (let current = folder, depth = 0; depth < 64; depth += 1) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

// The checks below share one reading of the command line (readPushes), given as `read` when the caller
// has it. A line the reader does not wholly understand is refused by each of them with its message.
// `shell` is the shell the command runs in when the host says (shellOf), else null.
const pushesOf = (read) => read.readings.flat().filter((entry) => entry.kind === 'git' && entry.sub === 'push');

// Returns the refusal reason for a force push, or '' when the command may run. `registryOptions` is for
// tests (the governance decisions file to read).
function forceRefusal(command, cwd, { registryOptions = {}, shell = null, read = readPushes(command, { folder: cwd, shell }) } = {}) {
  if (read.refusal) return read.refusal;
  const cache = new Map();
  const refused = pushesOf(read).some(({ folder, args }) => {
    if (!forcePush(args)) return false;
    const kind = repositoryKind(folder, cache, registryOptions);
    return kind.checked || kind.store || storeUrl(args.find((word) => !word.startsWith('-')));
  });
  return refused ? FORCE_MESSAGE : '';
}

// ---- raw pushes to a bound evidence store ------------------------------------------------------

// STORE_PUSH_MESSAGE and githubSlug live in toolkit-shell-call.cjs, shared with the merge hold.

// The url and pushurl values of each remote in the repository's own config, by remote name.
function remoteUrls(configText) {
  const remotes = new Map();
  let name = null;
  for (const line of configText.split(/\r?\n/)) {
    const section = /^\s*\[\s*([^\s\]"]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (section) { name = section[1].toLowerCase() === 'remote' && section[2] !== undefined ? section[2] : null; continue; }
    const value = name !== null && /^\s*(?:url|pushurl)\s*=\s*(.+?)\s*$/i.exec(line);
    if (value) remotes.set(name, [...(remotes.get(name) || []), value[1].replace(/^"(.*)"$/, '$1')]);
  }
  return remotes;
}

// Where a push may go: the first word after its options (a remote name or URL) and --repo's value.
// git takes the word when both are given; both are judged, so either one naming a store refuses.
function pushRemoteWords(args) {
  const found = [];
  let positional = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { if (!positional && args[index + 1]) found.push(args[index + 1]); break; }
    if (word === '--repo') { if (args[index + 1]) found.push(args[index + 1]); index += 1; continue; }
    if (word.startsWith('--repo=')) { found.push(word.slice(7)); continue; }
    if (PUSH_VALUE_OPTIONS.has(word) || word === '-o') { index += 1; continue; }
    if (!word.startsWith('-') && !positional) { positional = true; found.push(word); }
  }
  return found;
}
const dryRunPush = (args) => args.some((word) => word === '--dry-run' || (/^-[A-Za-z]+$/.test(word) && word.includes('n') && !word.includes('o')));

// The evidence stores (lower-case owner/name) named by an enabled merged binding cached on this
// computer, at any freshness. None when the cache cannot be read: the push then runs as before.
function boundStores(registryOptions = {}) {
  try { return require('./toolkit-governance-state.cjs').evidenceStoreRepositories(registryOptions).stores; } catch { return new Set(); }
}

// Refuses a git push (a delete or a push of any branch included, a dry run excepted) whose target is
// an evidence store bound on this computer: the named remote's url and pushurl, a URL given in its
// place (--repo included), or every remote of the repository when none is named. Only bound stores
// count, so a computer or container with no cached binding behaves as before. Reads git config files only.
function storePushRefusal(command, cwd, { registryOptions = {}, shell = null, read = readPushes(command, { folder: cwd, shell }) } = {}) {
  if (read.refusal) return read.refusal;
  const pushes = pushesOf(read).filter(({ args }) => !dryRunPush(args));
  const stores = pushes.length ? boundStores(registryOptions) : new Set();
  if (!stores.size) return '';
  const remotesOf = new Map();
  const refused = pushes.some(({ folder, args }) => {
    if (!remotesOf.has(folder)) { const root = repositoryRoot(folder); remotesOf.set(folder, remoteUrls(root ? gitConfigText(root) : '')); }
    const remotes = remotesOf.get(folder);
    const words = pushRemoteWords(args);
    const urls = words.length ? words.flatMap((word) => remotes.get(word) || [word]) : [...remotes.values()].flat();
    return urls.some((url) => stores.has(githubSlug(url)));
  });
  return refused ? STORE_PUSH_MESSAGE : '';
}

// The value of a gh option given as `--name value`, `--name=value`, `-X value` or `-Xvalue`.
function ghOption(words, long, short) {
  let value = '';
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === long || word === short) value = words[++index] || '';
    else if (word.startsWith(`${long}=`)) value = word.slice(long.length + 1);
    else if (word.startsWith(short) && word.length > 2) value = word.slice(2);
  }
  return value;
}

// A new pull request with its base branch (--base or -B) and the branch it proposes (--head or -H,
// `owner:branch` read as `branch`), or null for a dry run. `detail` adds the repository it names
// (--repo or -R).
function pullRequestTarget(args, folder, detail = false) {
  if (args.includes('--dry-run')) return null;
  const head = ghOption(args, '--head', '-H').replace(/^[^:]*:/, '');
  return { folder, pullRequest: true, base: ghOption(args, '--base', '-B'), sources: head ? [head] : [], ...(detail ? { repo: ghOption(args, '--repo', '-R') } : {}) };
}

// What a `git push` sends: { remote, sources } from its remote and the local side of each refspec,
// or null when it only deletes. No refspec means the current branch; --all and --tags read every
// branch or tag. `detail` adds `destinations` (the remote side of each refspec) and `all` (--all,
// --branches or --mirror).
function pushTarget(args, folder, detail = false) {
  if (args.some((word) => word === '--delete' || word === '-d')) return null;
  // A dry run (`--dry-run`, `-n`, or `n` in a short-option bundle without the value-taking `o`) sends nothing.
  if (args.some((word) => word === '--dry-run' || (/^-[A-Za-z]+$/.test(word) && word.includes('n') && !word.includes('o')))) return null;
  const positional = []; const sources = []; const destinations = [];
  let all = false;
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    if (word === '--') { positional.push(...args.slice(index + 1)); break; }
    if (word === '--all' || word === '--branches') { sources.push('--branches'); all = true; } else if (word === '--mirror') all = true;
    else if (word === '--tags') sources.push('--tags');
    else if (PUSH_VALUE_OPTIONS.has(word) || word === '-o') index += 1;
    else if (!word.startsWith('-')) positional.push(word);
  }
  const [remote, ...refspecs] = positional;
  let deletes = 0;
  for (let index = 0; index < refspecs.length; index += 1) {
    let spec = refspecs[index].replace(/^\+/, '');
    if (spec === 'tag' && refspecs[index + 1]) spec = `refs/tags/${refspecs[++index]}`;
    const source = spec.includes(':') ? spec.slice(0, spec.indexOf(':')) : spec;
    if (source) { sources.push(source); destinations.push(spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) || source : source); } else deletes += 1;
  }
  if (deletes && !sources.length) return null;
  return { folder, remote: remote || '', sources, ...(detail ? { destinations, all } : {}) };
}

// git commands that change what a later push in the same command line sends: commits, the adds
// before them, and the history commands the push check refuses before a push.
const COMMIT_STEPS = new Set(['add', 'stage', 'commit', 'merge', 'cherry-pick', 'revert', 'am', 'rebase']);
// git commands that can make or move the branch a later push in the same command line sends.
const BRANCH_STEPS = new Set(['checkout', 'switch', 'branch', 'worktree']);
// git commands that leave HEAD, the index and the branches as they were; any other earlier step may
// move them before an unconfirmed-folder push, so it is kept as `other`.
const READ_STEPS = new Set(['status', 'log', 'diff', 'show', 'fetch', 'push', 'rev-parse', 'ls-files', 'ls-remote', 'describe']);
// Whether a git step is a plain read: on READ_STEPS, except a fetch that writes a local branch (a
// refspec after the repository with `:` or --update-head-ok), and `config` with only a read option.
function readStep({ sub, args }) {
  if (sub === 'config') return args.some((word) => /^(?:--get(?:-all|-regexp|-urlmatch)?|--list|-l)$/.test(word));
  if (sub === 'fetch') {
    const valueOptions = new Set(['--upload-pack', '--depth', '--deepen', '--shallow-since', '--shallow-exclude', '--negotiation-tip', '-j', '--jobs', '--filter', '--server-option', '-o', '--refmap', '--recurse-submodules-default', '--submodule-prefix']);
    let repository = false;
    let positional = false;
    for (let index = 0; index < args.length; index += 1) {
      const word = args[index];
      if (!positional && (word === '-u' || word === '--update-head-ok')) return false;
      if (!positional && word === '--') { positional = true; continue; }
      if (!positional && valueOptions.has(word)) { index += 1; continue; }
      if (!positional && word.startsWith('-')) continue;
      if (!repository) repository = true;
      else if (word.includes(':')) return false;
    }
    return true;
  }
  return READ_STEPS.has(sub);
}

// The branch a git step creates and its start point ({ name, start }, `HEAD` when none is named):
// `checkout -b|-B <name> [<start>]`, `switch -c|-C <name> [<start>]`, `branch <name> [<start>]` with
// no options, and `worktree add -b|-B <name> <path> [<start>]`. Anything else is null.
function branchCreated(sub, args) {
  const positional = (list) => list.filter((word) => !word.startsWith('-'));
  const after = (flags) => {
    const at = args.findIndex((word) => flags.includes(word));
    return at === -1 || !args[at + 1] ? null : { name: args[at + 1], rest: [...args.slice(0, at), ...args.slice(at + 2)] };
  };
  if (sub === 'checkout' || sub === 'switch') {
    const found = after(sub === 'checkout' ? ['-b', '-B'] : ['-c', '-C', '--create', '--force-create']);
    return found ? { name: found.name, start: positional(found.rest)[0] || 'HEAD' } : null;
  }
  if (sub === 'branch') {
    const words = positional(args);
    return words.length === args.length && words.length >= 1 && words.length <= 2 ? { name: words[0], start: words[1] || 'HEAD' } : null;
  }
  if (sub === 'worktree' && args[0] === 'add') {
    const found = after(['-b', '-B']);
    return found ? { name: found.name, start: positional(found.rest.slice(1))[1] || 'HEAD' } : null;
  }
  return null;
}

// What each push and new pull request in one reading of a command line sends, as toolkit-push-check.cjs
// reads it. A push that only deletes sends nothing to check. Each target carries `preceding`, the git
// steps earlier in the same line ({ folder, sub }, in order), because the check runs before any of them.
//
// A push, pull request or step read from a folder the host did not confirm (a Codex call that named
// no folder, until a cd or git -C to a folder that stands on its own) carries
// `folderConfirmed: false`. Such a push also carries `plainGit`: only a single plain git command can
// check HEAD in every reachable working tree; no other command may run alongside it. `detail` adds each
// target's destinations and named repository (pushTarget, pullRequestTarget).
function targetsOf(entries, { plainGit, detail }) {
  const found = [];
  const preceding = [];
  const marked = (target, confirmed) => (confirmed ? target : { ...target, folderConfirmed: false });
  for (const { kind, folder, confirmed, sub, args } of entries) {
    const push = kind === 'git' && sub === 'push';
    const target = push ? pushTarget(args, folder, detail) : kind === 'pullRequest' ? pullRequestTarget(args, folder, detail) : null;
    if (target) found.push({ ...marked(push && !confirmed ? { ...target, plainGit } : target, confirmed), ...(preceding.length ? { preceding: preceding.slice() } : {}) });
    if (kind !== 'git' || push) continue;
    const created = BRANCH_STEPS.has(sub) && branchCreated(sub, args);
    if (created) preceding.push(marked({ folder, sub: 'create', ...created }, confirmed));
    else if (COMMIT_STEPS.has(sub) || BRANCH_STEPS.has(sub)) preceding.push(marked({ folder, sub }, confirmed));
    else if (!readStep({ sub, args })) preceding.push(marked({ folder, sub: 'other' }, confirmed));
  }
  return found;
}

// Every push and new pull request in a command line, each once, whichever shell reads it; none when the
// line cannot be read (the checks refuse that line). `folderConfirmed` false says `cwd` may not be where
// the command runs.
function outgoingChanges(command, cwd, { folderConfirmed = true, shell = null, detail = false, read = readPushes(command, { folder: cwd, shell, confirmed: folderConfirmed }) } = {}) {
  const plainGit = plainGitLine(String(command || ''));
  const seen = new Set();
  return read.readings.flatMap((entries) => targetsOf(entries, { plainGit, detail })).filter((target) => {
    const key = JSON.stringify(target);
    return !seen.has(key) && seen.add(key);
  });
}

// The same with each target's destinations: the gate chat check ties a builder to its branch with it
// (toolkit-gate-route.cjs). A push that text only spells out (`stored`) counts too, unless nothing in the
// line can run that text (toolkit-plain-reads.cjs).
function outgoingTargets(command, cwd, shell = null) {
  let { readings } = readPushes(command, { folder: cwd, shell });
  if (readings.flat().some(({ stored }) => stored) && require('./toolkit-plain-reads.cjs').PlainReads.runsNoText(command, cwd, shell)) readings = readings.map((entries) => entries.filter(({ stored }) => !stored));
  return outgoingChanges(command, cwd, { detail: true, read: { readings } });
}

// The push check's time budget for one command line: toolkit-push-check.cjs BUDGET_MS, written out
// because reading it here would load that module in the hook's own process (a test keeps them equal).
const PUSH_BUDGET_MS = 30000;
// The time the push check's own process gets beyond its budget to start and load.
const PUSH_START_MS = 5000;
const PUSH_CHILD_FLAG = '--push-check-child';
const UNCHECKED_WAY = 'Fix that cause, then retry: for a check that took too long or read too much, push fewer new commits at a time: first an earlier commit of the same branch, `git push <remote> <earlier commit>:refs/heads/<branch>`, then the rest the same way; each part is checked in full (name a bare URL with `git remote add` first), and a pull request opens after its parts are pushed; with no base branch found, run `git fetch origin` or name `--base`; for an unreadable setting, fix the file it names; when git was not found or could not run, run `setup toolkit`, as also when the check could not start, load, answer or finish (it repairs the Toolkit plugin).';
const uncheckedRefusal = (cause) => `Toolkit could not check this push or pull request for credentials (${cause}), so it refused it.\n${UNCHECKED_WAY}`;

// The push check of each target, in order, sharing one deadline that starts at the first check;
// it stops at the first refusal. Each result is { refusal } or { unchecked: cause } or {}. The push
// check's own process runs this; `check(target, { deadline })` replaces the push check in tests.
function checkTargets(targets, { budgetMs = PUSH_BUDGET_MS, check = (target, options) => require('./toolkit-push-check.cjs').checkOutgoing(target, options) } = {}) {
  const results = [];
  let deadline;
  for (const target of targets) {
    deadline ??= Date.now() + budgetMs;
    let result;
    try { result = check(target, { deadline }) || {}; } catch { result = { unchecked: 'the check could not load' }; }
    results.push(result);
    if (result.refusal) break;
  }
  return results;
}

// A result list from the push check's own process, or null when it is not one: each entry an object
// whose refusal, unchecked or note, when present, is text.
function childResults(stdout) {
  let results;
  try { results = JSON.parse(stdout); } catch { return null; }
  const valid = Array.isArray(results) && results.length > 0 && results.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    && ['refusal', 'unchecked', 'note'].every((key) => entry[key] === undefined || typeof entry[key] === 'string'));
  return valid ? results : null;
}

// Runs checkTargets in its own node process (this file, started with PUSH_CHILD_FLAG), stopped at the
// budget plus PUSH_START_MS. A check that throws or is missing exits without an answer; one that never
// finishes loading would block this process for good, so only a separate process can be stopped. On
// Windows a git the stopped process had started runs on to its own end. Costs one node start per
// command line that pushes or opens a pull request.
function checkInOwnProcess(targets, { budgetMs = PUSH_BUDGET_MS, spawn = spawnSync } = {}) {
  const timeout = budgetMs + PUSH_START_MS;
  const result = spawn(process.execPath, [__filename, PUSH_CHILD_FLAG], {
    input: JSON.stringify({ budgetMs, targets }), encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: MAX_COMMAND_CHARS * 4,
  }) || {};
  if (result.error?.code === 'ETIMEDOUT' || (result.status === null && result.signal)) return [{ unchecked: `it did not finish within ${Math.round(timeout / 1000)} seconds` }];
  if (result.error) return [{ unchecked: `the check could not start (${result.error.code || 'error'})` }];
  if (result.status !== 0) return [{ unchecked: 'the check could not load' }];
  return childResults(String(result.stdout || '')) || [{ unchecked: 'the check gave no answer Toolkit could read' }];
}

// The text a commit in this command line can take its message from: every word of the line but the address it commits as,
// and each message file it names; null when one of those cannot be read.
const OWN_ADDRESS = /^(?:(?:user\.email|GIT_(?:AUTHOR|COMMITTER)_EMAIL)=\S*|--author=[^]*)$/;
function commitText(command, cwd) {
  const commands = shellCommands(command).map((current) => withoutStopParsing(current, command));
  const said = commands.map(({ words }) => words.filter((word, index) => !OWN_ADDRESS.test(word) && !['user.email', '--author'].includes(words[index - 1])).map((word) => (/\s/.test(word) ? `\n${word}\n` : word)).join(' '));
  const commits = commands.map((current) => messageCommand(current, cwd)).filter((current) => current?.git);
  const files = commits.flatMap((current) => (namedFiles(current).files || []).filter(({ raw }) => raw && raw !== '-').map(({ raw }) => readSmallFile(shellPath(current.base, raw))));
  return files.includes('') ? null : [...said, ...files].join('\n');
}

// Returns the refusal reason for a push or new pull request that carries a credential or personal data
// (toolkit-push-check.cjs) or that the check could not check, or ''. A credential found wins; else
// the first cause it could not check refuses, naming the cause and the way through. Every target of
// one command line shares one time budget (30 seconds, or `budgetMs` in tests). The check runs in its
// own process (checkInOwnProcess; `spawn` is for tests); `check(target, { deadline })` runs a stand-in
// in this process instead (tests). `folderConfirmed` false says `cwd` may not be where the command
// runs (outgoingChanges). `notes` takes what the agent is told about a push that goes on.
function outgoingRefusal(command, cwd, { notes = [], budgetMs = PUSH_BUDGET_MS, folderConfirmed = true, shell = null, check, spawn, read = readPushes(command, { folder: cwd, shell, confirmed: folderConfirmed }) } = {}) {
  if (read.refusal) return read.refusal;
  const targets = outgoingChanges(command, cwd, { read }).map((target) => (target.preceding?.some(({ sub }) => sub === 'commit') ? { ...target, message: commitText(command, cwd) } : target));
  if (!targets.length) return '';
  const results = check ? checkTargets(targets, { budgetMs, check }) : checkInOwnProcess(targets, { budgetMs, spawn });
  const refused = results.find((result) => result.refusal);
  if (refused) return refused.refusal;
  notes.push(...new Set(results.map((result) => result.note).filter(Boolean)));
  const unchecked = results.find((result) => result.unchecked);
  return unchecked ? uncheckedRefusal(unchecked.unchecked) : '';
}

// The push check's own process: reads { budgetMs, targets } on stdin and writes checkTargets' results.
function pushCheckChild() {
  const { budgetMs, targets } = JSON.parse(fs.readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(checkTargets(targets, { budgetMs })));
}

// A PreToolUse decision for a shell tool call, in the shape Claude Code and Codex both read. The
// hooks call it for shell calls only, so the call is read as one whatever its tool name. Every check
// reads the same text and judges the folder the command runs in (toolkit-shell-call.cjs).
// `options` is for the push check: tests set its budget or stand-ins (outgoingRefusal).
// `sessionFolderOnly` is for a host whose top-level `cwd` is the chat's folder, which may not be where
// the command runs (Codex): for a call that names no folder of its own, the push check then finds the
// folder itself or refuses (toolkit-push-check.cjs).
// A command the shell reader gave up (readGaveUp in toolkit-shell-call.cjs: too many brace expansions, or a
// place it could not get past) cannot be read: it is refused with that reason where it names git or gh, as written or as
// the shell may spell it (mentions), since every check here judges a git or gh command.
function attributionDecision(input, options = {}) {
  try { return readDecision(input, options); } catch (error) {
    if (!readGaveUp(error)) throw error;
    if (!mentions(/\b(?:git|gh)\b/i, ShellCall.from(input, { shell: true }).text)) return {};
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: error.message } };
  }
}
function readDecision(input, options) {
  const call = ShellCall.from(input, { shell: true });
  const command = call.text;
  const folderConfirmed = !(options.sessionFolderOnly && !call.folders.length);
  // `options.host` is set by the hook entry point ('claude' or 'codex'), never read from the payload.
  const shell = shellOf(input, options.host);
  const notes = [];
  const sent = () => {
    const read = readPushes(command, { folder: call.folder, shell, confirmed: folderConfirmed });
    return forceRefusal(command, call.folder, { read }) || storePushRefusal(command, call.folder, { read }) || outgoingRefusal(command, call.folder, { ...options, read, notes });
  };
  const reason = call.refusal() || (command && (attributionRefusal(command, call.folder) || sent()));
  if (reason) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } };
  return notes.length ? { notes } : {};
}

if (require.main === module && process.argv[2] === PUSH_CHILD_FLAG) pushCheckChild();

module.exports = Object.freeze({ ATTRIBUTION_PATTERNS, FORCE_MESSAGE, MESSAGE, PUSH_BUDGET_MS, STORE_PUSH_MESSAGE, storePushRefusal, attributionDecision, attributionRefusal, forceRefusal, hasAttribution, outgoingChanges, outgoingRefusal, outgoingTargets, repositoryKind });
