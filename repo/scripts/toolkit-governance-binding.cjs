'use strict';

// The programme binding as merged on the repository's default branch, which is what decides
// Toolkit's GitHub governance on every computer. A working tree, another branch or a fork's copy
// never does.
//
//   refresh   asks the origin remote for its default branch (`git ls-remote --symref origin HEAD`),
//             fetches that one branch (bounded), reads `.github/toolkit-programme.json` at its tip
//             and writes the result to this computer's cache. Only `toolkit governance status`
//             and the session-start hook refresh; prompts refresh after a known proposal closes.
//   read      returns the cached result for one repository identity, or null. Every other caller,
//             every hook on every tool call included, reads only the cache: no network per tool use.
//
// The cache holds only GitHub observations in
// ~/.ai-agent-toolkit/user-state/governance-binding-cache/, one file per repository identity, so the
// hook gate's refusal of agent edits to user-state files covers it too. A cache entry names the
// identity it was read for; an entry for another identity is ignored. A damaged entry reads as no
// entry (governed effects then hold until the next refresh), never as a binding.
//
// No model calls, no gh, no writes outside the cache (the fetch updates only the remote-tracking
// ref of the default branch, and a lock that fetch left when its timeout stopped it is removed).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { validateRemoteIdentity, repositoryIdForCanonicalRemote } = require('./toolkit-repository-identity.cjs');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');

const CACHE_SCHEMA = 'toolkit.governance-binding-cache.v1';
const CACHE_DIR = 'governance-binding-cache';
const BINDING_PATH = '.github/toolkit-programme.json';
const BINDING_READ_LIMIT = 64 * 1024;
const CACHE_READ_LIMIT = 256 * 1024;
// At most this many cache files are read when listing every cached binding (evidence stores).
const CACHE_SCAN_LIMIT = 256;
const CACHE_FILE = /^[0-9a-f]{32}\.json$/;
const GIT_TIMEOUT_MS = 5000;
// A call stopped at its time limit returns a moment after it; one that failed to start returns at once.
const TIMEOUT_SLACK_MS = 25;
// Gate admission, finality and governed writes need a read no older than this.
const FRESH_MS = 24 * 60 * 60 * 1000;
const BRANCH = /^[A-Za-z0-9._\/-]{1,200}$/;
const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// Settings in the repository's own config that change where or how git fetches without changing the
// URL --get-url reports: a transport command (core.sshCommand, core.gitProxy, the origin's
// uploadpack, vcs or proxy) or an HTTP proxy, TLS or name-resolution override. git lowercases section
// and key names; an http.<url>.* subsection keeps its case, so the URL part matches anything.
const TRANSPORT_OVERRIDES = '^(core\\.sshcommand|core\\.gitproxy|remote\\.origin\\.(uploadpack|vcs|proxy)|http\\..*(proxy|sslverify|curloptresolve))$';
// The repository's own config, and command-scope config (git -c, GIT_CONFIG_COUNT/KEY/VALUE,
// GIT_CONFIG_PARAMETERS) that whoever runs the refresh can set. The user's global and system config
// are not held here.
const HELD_SCOPES = Object.freeze(['local', 'worktree', 'command']);
// GIT_CONFIG_PARAMETERS (git -c from a parent process) changes the config for every git call of the
// refresh and is held whole: no host needs it. GIT_CONFIG_COUNT is judged key by key (SHELL_CONFIG_MATRIX).
// For an ssh origin only, the ssh command is held too (GIT_SSH and GIT_SSH_COMMAND do nothing for
// https, and Plink or TortoiseGit setups set them for good). The rest of the user's environment is trusted.
const HELD_CONFIG_PARAMETERS = 'GIT_CONFIG_PARAMETERS';
// A Claude Code cloud container (CLAUDE_CODE_REMOTE=true) sets command-scope config through
// GIT_CONFIG_COUNT for every git call: ssh spellings of github.com rewritten to canonical https, and
// no credential prompts. Exactly these pairs are accepted there without the per-key judgement; any
// other key or value, or the same pairs outside a cloud session, are judged by SHELL_CONFIG_MATRIX
// (which refuses the rewrites). The effective-URL check below still has to resolve to the same repository.
const CLOUD_CONFIG_PAIRS = Object.freeze([
  ['url.https://github.com/.insteadof', 'git@github.com:'],
  ['url.https://github.com/.insteadof', 'ssh://git@github.com/'],
  ['credential.interactive', 'false'],
]);

// Whether this process runs in a cloud session (a cloud container or a GitHub Actions runner), which
// has no computer of its own: this computer's parts (its Toolkit permissions) are not its parts.
function cloudSession(environment = process.env) {
  return Boolean(environment) && (environment.CLAUDE_CODE_REMOTE === 'true' || environment.GITHUB_ACTIONS === 'true');
}

// Whether GIT_CONFIG_COUNT carries only the cloud container's own rewrite pairs, in a cloud session.
function cloudContainerConfig(environment) {
  if (!environment || environment.CLAUDE_CODE_REMOTE !== 'true') return false;
  if (typeof environment.GIT_CONFIG_PARAMETERS === 'string' && environment.GIT_CONFIG_PARAMETERS !== '') return false;
  const count = environment.GIT_CONFIG_COUNT;
  if (typeof count !== 'string' || !/^[1-9]$/.test(count)) return false;
  for (let index = 0; index < Number(count); index += 1) {
    const key = environment[`GIT_CONFIG_KEY_${index}`];
    const value = environment[`GIT_CONFIG_VALUE_${index}`];
    if (typeof key !== 'string' || typeof value !== 'string') return false;
    if (!CLOUD_CONFIG_PAIRS.some(([k, v]) => k === key.toLowerCase() && v === value)) return false;
  }
  return true;
}

// The Git settings a shell may set for every git command (GIT_CONFIG_COUNT pairs, and keys they
// include, which git lists in the `command` scope) that the read accepts, judged by Git's normalised
// section and final key name, never by value. One table for the reader and its tests. `applies`:
//   any     judged wherever the key is scoped (credential keys by name, so Git's credential URL
//           fallback never matters);
//   origin  an http key judged only when Git's own URL matcher applies it to origin's URL;
//   other   an http key Git does not apply to origin's URL: Git does not use it for this read (U1).
// A key no row names is refused (R9): a key joins ACCEPT only through a new row with a cited source.
// Moves origin or trust = changes which URL git fetches, which server answers or which certificate
// it accepts.
const SHELL_CONFIG_MATRIX = Object.freeze([
  { row: 'A1', section: 'credential', keys: ['helper'], applies: 'any', verdict: 'accept', why: 'supplies a username or password when the server asks; the server is still the TLS-checked origin' },
  { row: 'A2', section: 'credential', keys: ['interactive'], applies: 'any', verdict: 'accept', why: 'prompting only' },
  { row: 'A3', section: 'credential', keys: ['usehttppath'], applies: 'any', verdict: 'accept', why: 'which stored credential is picked' },
  { row: 'A4', section: 'credential', keys: ['username'], applies: 'any', verdict: 'accept', why: 'the username sent' },
  { row: 'A5', section: 'http', keys: ['extraheader'], applies: 'origin', verdict: 'accept', why: 'adds request headers; TLS still checks the origin and the commit must be the one it advertised' },
  { row: 'A6', section: 'http', keys: ['version', 'postbuffer', 'lowspeedlimit', 'lowspeedtime', 'maxrequests', 'minsessions', 'keepaliveidle', 'keepaliveinterval', 'keepalivecount', 'retryafter', 'maxretries', 'maxretrytime', 'noepsv', 'useragent'], applies: 'origin', verdict: 'accept', why: 'protocol version, buffers, timing, retries and user agent' },
  { row: 'A7', section: 'http', keys: ['emptyauth', 'proactiveauth'], applies: 'origin', verdict: 'accept', why: 'when credentials are sent' },
  { row: 'A8', section: 'safe', keys: ['directory'], applies: 'any', verdict: 'accept', why: 'lets git read a repository another user owns; the repository\'s own config is still checked' },
  { row: 'U1', section: 'http', keys: '*', applies: 'other', verdict: 'accept', why: 'scoped to another site: Git does not use it for this read' },
  { row: 'R1', section: 'url', keys: ['insteadof', 'pushinsteadof'], applies: 'any', verdict: 'refuse', why: 'rewrites the URL' },
  { row: 'R2', section: 'http', keys: ['proxy', 'proxyauthmethod', 'proxysslcert', 'proxysslkey', 'proxysslcertpasswordprotected', 'proxysslcainfo'], applies: 'origin', verdict: 'refuse', why: 'a proxy sits between git and the server' },
  { row: 'R2', section: 'remote', keys: ['proxy'], applies: 'any', verdict: 'refuse', why: 'a proxy sits between git and the server' },
  { row: 'R2', section: 'core', keys: ['gitproxy'], applies: 'any', verdict: 'refuse', why: 'a proxy command sits between git and the server' },
  { row: 'R3', section: 'http', keys: ['sslverify', 'sslcainfo', 'sslcapath', 'sslbackend', 'sslcert', 'sslkey', 'sslcertpasswordprotected', 'sslcerttype', 'sslkeytype', 'sslversion', 'sslcipherlist', 'schannelcheckrevoke', 'schannelusesslcainfo', 'pinnedpubkey', 'ssltry'], applies: 'origin', verdict: 'refuse', why: 'which certificates and TLS versions are trusted' },
  { row: 'R4', section: 'http', keys: ['curloptresolve', 'followredirects'], applies: 'origin', verdict: 'refuse', why: 'name resolution, or follow-up requests to a redirected address' },
  { row: 'R5', section: 'core', keys: ['sshcommand'], applies: 'any', verdict: 'refuse', why: 'the transport program' },
  { row: 'R5', section: 'ssh', keys: ['variant'], applies: 'any', verdict: 'refuse', why: 'the transport program' },
  { row: 'R5', section: 'remote', keys: ['uploadpack', 'vcs'], applies: 'any', verdict: 'refuse', why: 'the transport program' },
  { row: 'R5', section: 'protocol', keys: ['allow', 'version'], applies: 'any', verdict: 'refuse', why: 'which transport protocols run' },
  { row: 'R6', section: 'remote', keys: '*', applies: 'any', verdict: 'refuse', why: 'defines the remote' },
  { row: 'R7', section: 'include', keys: ['path'], applies: 'any', verdict: 'refuse', why: 'pulls in other settings' },
  { row: 'R7', section: 'includeif', keys: ['path'], applies: 'any', verdict: 'refuse', why: 'pulls in other settings' },
  { row: 'R8', section: 'http', keys: ['savecookies', 'cookiefile', 'delegation'], applies: 'origin', verdict: 'refuse', why: 'writes outside the cache or changes credential delegation' },
  { row: 'R8', section: 'core', keys: ['hookspath', 'fsmonitor'], applies: 'any', verdict: 'refuse', why: 'runs programs' },
  { row: 'R8', section: 'credential', keys: ['sanitizeprompt', 'protectprotocol'], applies: 'any', verdict: 'refuse', why: 'turns off a credential protection' },
  { row: 'R8', section: 'safe', keys: ['barerepository'], applies: 'any', verdict: 'refuse', why: 'not needed' },
  { row: 'R9', section: '*', keys: '*', applies: 'any', verdict: 'refuse', why: 'unknown: refused by default' },
].map(Object.freeze));
const NAME_PART = /^[a-z0-9-]+$/;
// What a refusal may show for a key: never a value, and a subsection (which can hold a URL with a
// user and password) only as a placeholder.
const SHOWN_KEY = /^(?:[a-z0-9.<>-]{1,80}|GIT_CONFIG_COUNT)$/;
const URL_SECTIONS = Object.freeze(['credential', 'http', 'url']);

// A normalised git config name as { section, subsection, key }; null when it has no key.
function splitConfigName(name) {
  const first = name.indexOf('.');
  const last = name.lastIndexOf('.');
  if (first <= 0 || last === name.length - 1) return null;
  return { section: name.slice(0, first), subsection: first === last ? null : name.slice(first + 1, last), key: name.slice(last + 1) };
}

// The matrix row for a key judged by name (an `http` key only once Git applied it to origin).
function shellConfigRow(section, key) {
  return SHELL_CONFIG_MATRIX.find(row => row.applies !== 'other' && (row.section === section || row.section === '*') && (row.keys === '*' || row.keys.includes(key)));
}

function shownKey(parts) {
  if (!parts) return 'GIT_CONFIG_COUNT';
  const shown = parts.subsection === null ? `${parts.section}.${parts.key}` : `${parts.section}.${URL_SECTIONS.includes(parts.section) ? '<url>' : '<name>'}.${parts.key}`;
  return SHOWN_KEY.test(shown) ? shown : 'GIT_CONFIG_COUNT';
}

// The shell's settings this read refuses, as key names to show (first refused first), from Git's own
// answers: `names`, every command-scope name git lists, and `applied`, the http keys Git's URL matcher
// applies to origin's URL from the command scope. A name whose section or key is not plain is refused.
function judgeShellConfig(names, applied) {
  const refused = [];
  const refuse = shown => { if (!refused.includes(shown)) refused.push(shown); };
  const http = [];
  for (const name of names) {
    const parts = splitConfigName(name);
    if (!parts || !NAME_PART.test(parts.section) || !NAME_PART.test(parts.key)) { refuse(shownKey(null)); continue; }
    if (parts.section === 'http') { http.push(parts); continue; }
    if (shellConfigRow(parts.section, parts.key).verdict !== 'accept') refuse(shownKey(parts));
  }
  for (const key of applied) {
    if (!NAME_PART.test(key)) { refuse(shownKey(null)); continue; }
    if (shellConfigRow('http', key).verdict === 'accept') continue;
    const listed = http.filter(parts => parts.key === key);
    refuse(shownKey(listed.length === 0 || listed.some(parts => parts.subsection === null) ? { section: 'http', subsection: null, key } : listed[0]));
  }
  return refused;
}

// `git config --list --show-scope --name-only -z`: scope NUL name NUL pairs. The command-scope names,
// or null when the output is not that shape.
function commandScopeNames(stdout) {
  const fields = stdout.toString('utf8').split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) return null;
  const names = [];
  for (let index = 0; index < fields.length; index += 2) {
    if (!/^[a-z]+$/.test(fields[index]) || fields[index + 1] === '') return null;
    if (fields[index] === 'command') names.push(fields[index + 1]);
  }
  return names;
}

// `git config --show-scope -z --get-urlmatch http <url>`: scope NUL name LF value NUL records, the
// name as `http.<key>`. The command-scope keys, or null when the output is not that shape. Values are
// dropped unread.
function commandScopeHttpKeys(stdout) {
  const fields = stdout.toString('utf8').split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) return null;
  const keys = [];
  for (let index = 0; index < fields.length; index += 2) {
    const name = fields[index + 1].split('\n', 1)[0];
    if (!/^[a-z]+$/.test(fields[index]) || !name.startsWith('http.') || name.length === 'http.'.length) return null;
    if (fields[index] === 'command') keys.push(name.slice('http.'.length));
  }
  return keys;
}

// The URL Git's matcher is asked about: the effective URL for an https origin, else (ssh) its https
// spelling on github.com, since http settings do not drive an ssh fetch and this is the stricter reading.
function matcherUrl(effectiveText, resolved) {
  if (resolved.scheme === 'https') return effectiveText;
  return `https://github.com${/\.git$/.test(resolved.path) ? resolved.path : `${resolved.path}.git`}`;
}
const HELD_SSH_ENVIRONMENT = Object.freeze(['GIT_SSH', 'GIT_SSH_COMMAND']);
const NO_HOOKS_DIR = 'no-hooks';

// A branch name git would accept, kept to plain characters: no empty, dot-led or .lock part.
function validBranch(name) {
  return typeof name === 'string' && BRANCH.test(name) && !name.split('/').some(part => part === '' || part.startsWith('.') || part.endsWith('.lock'));
}

function cacheDirFor(stateDirectory) {
  return path.join(stateDirectory, CACHE_DIR);
}

function cacheFileFor(stateDirectory, repositoryId) {
  return path.join(cacheDirFor(stateDirectory), `${cacheNameFor(repositoryId)}.json`);
}

// Runs git from its PATH location with no prompts. A bare `git` on Windows would first run a git.exe
// in the working folder, which is the repository being read (resolvePathExecutable). `input` feeds
// stdin, `environment` replaces process.env and `spawn` is for tests; a git that cannot be found or
// started reads as a failed call.
function defaultRunGit(args, { cwd, timeout, killSignal, input, maxBuffer = 1024 * 1024, environment = process.env, spawn = spawnSync } = {}) {
  let run;
  try {
    run = spawn(resolvePathExecutable('git', { env: environment }), args, {
      cwd, timeout, killSignal, input, windowsHide: true, maxBuffer,
      // Replace refs would make rev-parse, ls-tree and cat-file read other objects than the fetched ones.
      env: { ...environment, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_NO_REPLACE_OBJECTS: '1' },
    });
  } catch { return { status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; }
  return { status: run.error ? null : run.status, stdout: run.stdout || Buffer.alloc(0), stderr: run.stderr || Buffer.alloc(0) };
}

// The remote's default branch name, from `ref: refs/heads/<name>\tHEAD`.
function parseSymref(text) {
  const match = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(String(text));
  if (!match || !validBranch(match[1])) return null;
  return match[1];
}

// Reads the default-branch binding through git. { status: 'present', default_branch, commit, text }
// or { status: 'absent', default_branch, commit } or { status: 'unknown', error } when the remote,
// the fetch or the read failed (offline included). Never throws.
//
// `expectedRemote` is the canonical origin the identity was read from (the literal
// remote.origin.url). git's own origin also follows url.<x>.insteadOf, [include] files and
// config.worktree, so the URL git will actually use is checked first, and neither the repository's
// own config nor command-scope config may carry a transport override (TRANSPORT_OVERRIDES) that would
// fetch from somewhere else behind the same URL, nor may the environment (GIT_CONFIG_PARAMETERS, and
// HELD_SSH_ENVIRONMENT for an ssh origin): any of these is held as 'remote-redirected' and nothing is
// fetched (A1). A shell's GIT_CONFIG_COUNT pairs are judged key by key after the effective-URL check:
// Git lists them and its URL matcher says which http ones apply to origin, and a key
// SHELL_CONFIG_MATRIX does not accept holds the read as 'shell-setting-refused', naming the key (never
// its value). Every git call runs with `environment`, so what is judged is what the fetch uses. The
// fetch runs with hooks pointed at `hooksDir`, an empty folder the refresh owns, so no repository hook
// can move the tracking ref, and the ref must then be the commit the remote itself reported.
function readDefaultBranchBinding(root, { runGit = defaultRunGit, timeout = GIT_TIMEOUT_MS, deadline = null, expectedRemote = null, hooksDir = null, environment = process.env, clock = Date.now } = {}) {
  // Each call also says whether its time ran out: the budget was already spent, or the call was
  // stopped at its limit. A failure that follows such a call is 'read-timed-out', so the session line
  // can tell a slow read from a refused one.
  const git = (args, commandDeadline = deadline, gitEnvironment = environment) => {
    let remaining = 0;
    const began = clock();
    try {
      // Whole milliseconds: spawnSync throws on a fractional timeout, which would read as offline.
      remaining = Math.floor(commandDeadline === null ? timeout : Math.min(timeout, commandDeadline - clock()));
      if (!(remaining > 0)) return { status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), timedOut: true };
      const run = runGit(args, { cwd: root, timeout: remaining, environment: gitEnvironment });
      return { ...run, timedOut: run.status === null && clock() - began >= remaining - TIMEOUT_SLACK_MS };
    } catch { return { status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), timedOut: false }; }
  };
  const held = (run, error) => ({ status: 'unknown', error: run.timedOut ? 'read-timed-out' : error });
  const set = name => typeof environment[name] === 'string' && environment[name] !== '' && !(name === 'GIT_CONFIG_COUNT' && environment[name] === '0');
  const refusedShell = refused => ({ status: 'unknown', error: 'shell-setting-refused', refused_key: refused[0], refused_more: refused.length - 1 });
  // Command-scope names, or null when git could not list them (a GIT_CONFIG_COUNT git cannot read
  // stops every git call: R10).
  const LIST_CONFIG = ['config', '--list', '--show-scope', '--name-only', '-z'];
  const listShell = () => {
    const run = git(LIST_CONFIG);
    return { run, names: run.status === 0 ? commandScopeNames(run.stdout) : null };
  };
  // A listing git refused is held either way. To name the real cause, git lists the config once more
  // without the shell's GIT_CONFIG_COUNT: when that fails too, git cannot read the config files here
  // (a broken .git/config, say), so the shell's settings are not blamed; when it has no exit code at
  // all, git did not start. Only the exit status is used.
  // Any spelling of the name is left out: Windows reads environment names in any case.
  const listingRefused = listed => {
    if (listed.run.status !== 0) {
      const withoutShell = Object.fromEntries(Object.entries(environment).filter(([name]) => name.toUpperCase() !== 'GIT_CONFIG_COUNT'));
      const plain = git(LIST_CONFIG, deadline, withoutShell);
      if (plain.timedOut) return held(plain);
      if (!Number.isInteger(plain.status)) return { status: 'unknown', error: 'git-not-started' };
      if (plain.status !== 0) return { status: 'unknown', error: 'config-unreadable' };
    }
    return refusedShell(['GIT_CONFIG_COUNT']);
  };
  if (set(HELD_CONFIG_PARAMETERS)) return { status: 'unknown', error: 'remote-redirected' };
  const judgeShell = set('GIT_CONFIG_COUNT') && !cloudContainerConfig(environment);
  if (!emptyFolder(hooksDir)) return { status: 'unknown', error: 'hooks-unguarded' };
  const effective = git(['ls-remote', '--get-url', 'origin']);
  if (effective.status !== 0) {
    if (judgeShell && !effective.timedOut) {
      const listed = listShell();
      if (listed.names === null && !listed.run.timedOut) return listingRefused(listed);
    }
    return held(effective, 'remote-unreachable');
  }
  const effectiveText = effective.stdout.toString('utf8').trim();
  const resolved = validateRemoteIdentity(effectiveText);
  // Outside a repository git prints the remote's name itself ("origin") as its URL. Before calling an
  // address it cannot read a redirect, ask whether git can open this repository at all (a damaged HEAD).
  if (!resolved.valid) {
    const opened = git(['rev-parse', '--git-dir']);
    if (opened.timedOut) return held(opened);
    if (opened.status !== 0) return { status: 'unknown', error: 'repository-unreadable' };
  }
  // The same repository spelt another way (https, ssh, with or without .git) is the same origin.
  if (!expectedRemote || !resolved.valid || repositoryIdForCanonicalRemote(resolved.canonical) !== repositoryIdForCanonicalRemote(expectedRemote)) return { status: 'unknown', error: 'remote-redirected' };
  if (/^(?:ssh|scp):\/\//.test(resolved.canonical) && HELD_SSH_ENVIRONMENT.some(set)) return { status: 'unknown', error: 'remote-redirected' };
  if (judgeShell) {
    const listed = listShell();
    if (listed.names === null) return listed.run.timedOut ? held(listed.run) : listingRefused(listed);
    let applied = [];
    if (listed.names.some(name => name.startsWith('http.'))) {
      // Exit 1 is "nothing applies to this URL".
      const matched = git(['config', '--show-scope', '-z', '--get-urlmatch', 'http', matcherUrl(effectiveText, resolved)]);
      if (matched.timedOut) return held(matched);
      applied = matched.status === 1 ? [] : matched.status === 0 ? commandScopeHttpKeys(matched.stdout) : null;
      if (applied === null) return refusedShell(['GIT_CONFIG_COUNT']);
    }
    const refused = judgeShellConfig(listed.names, applied);
    if (refused.length) return refusedShell(refused);
  }
  // Exit 1 is "no such setting"; anything else that is not a clean 0 cannot be shown safe.
  const overrides = git(['config', '--show-scope', '--get-regexp', TRANSPORT_OVERRIDES]);
  if (overrides.status !== 0 && overrides.status !== 1) return held(overrides, 'remote-redirected');
  if (overrides.status === 0 && overrides.stdout.toString('utf8').split(/\r?\n/).some(line => HELD_SCOPES.includes(line.split('\t')[0]))) return { status: 'unknown', error: 'remote-redirected' };
  const symref = git(['ls-remote', '--symref', 'origin', 'HEAD']);
  if (symref.status !== 0) return held(symref, 'remote-unreachable');
  const branch = parseSymref(symref.stdout.toString('utf8'));
  if (!branch) return { status: 'unknown', error: 'default-branch-unknown' };
  const advertised = /^([0-9a-f]{40}(?:[0-9a-f]{24})?)\tHEAD$/m.exec(symref.stdout.toString('utf8'));
  if (!advertised) return { status: 'unknown', error: 'default-branch-unknown' };
  const tracking = `refs/remotes/origin/${branch}`;
  const started = Date.now();
  const fetched = git(['-c', `core.hooksPath=${hooksDir}`, 'fetch', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:${tracking}`]);
  if (fetched.status === null) removeKilledFetchLock(args => git(args, null), root, tracking, started);
  if (fetched.status !== 0) return held(fetched, 'fetch-failed');
  const head = git(['rev-parse', '--verify', '--quiet', `${tracking}^{commit}`]);
  const commit = head.status === 0 ? head.stdout.toString('utf8').trim() : '';
  if (!SHA.test(commit)) return held(head, 'commit-unreadable');
  // The remote's HEAD moved between the two reads, or something rewrote the ref: read again later.
  if (commit !== advertised[1]) return { status: 'unknown', error: 'ref-moved' };
  const tree = git(['ls-tree', '-l', commit, '--', BINDING_PATH]);
  if (tree.status !== 0) return held(tree, 'tree-unreadable');
  const line = tree.stdout.toString('utf8').trim();
  if (!line) return { status: 'absent', default_branch: branch, commit };
  const entry = /^100(?:644|755) blob ([0-9a-f]{40,64})\s+(\d+)\t/.exec(line);
  if (!entry) return { status: 'present', default_branch: branch, commit, text: null, problem: 'not a regular file' };
  if (Number(entry[2]) > BINDING_READ_LIMIT) return { status: 'present', default_branch: branch, commit, text: null, problem: 'too large' };
  const blob = git(['cat-file', 'blob', entry[1]]);
  if (blob.status !== 0) return held(blob, 'blob-unreadable');
  return { status: 'present', default_branch: branch, commit, text: blob.stdout.toString('utf8') };
}

// Whether `folder` is an existing, empty, real folder.
function emptyFolder(folder) {
  try { return typeof folder === 'string' && path.isAbsolute(folder) && fs.lstatSync(folder).isDirectory() && fs.readdirSync(folder).length === 0; } catch { return false; }
}

// A fetch stopped by the timeout can leave the tracking ref's lock behind, which would make every
// later fetch of that branch fail. Only a lock written since this fetch started is removed: an older
// one belongs to someone else.
function removeKilledFetchLock(git, root, tracking, started) {
  try {
    const common = git(['rev-parse', '--git-common-dir']);
    if (common.status !== 0) return;
    const lock = path.join(path.resolve(root, common.stdout.toString('utf8').trim()), ...tracking.split('/')) + '.lock';
    const stat = fs.lstatSync(lock);
    if (stat.isFile() && stat.mtimeMs >= started - 1000) fs.rmSync(lock, { force: true });
  } catch { /* nothing to remove */ }
}

// Why a refresh kept the last read, in plain words for `status`, or null when there is nothing to say.
// It holds every code that can reach `status` and the bank: 'refresh-failed' comes only from the
// side-by-side session-start read, and an origin that cannot be read is answered as 'not-applicable'
// (refreshMergedBinding) before 'identity-invalid' could be returned.
const SHELL_SETTING_RULE = 'Credential helper, username, useHttpPath and interactive settings, HTTP sign-in and timing settings, safe.directory and HTTP settings for other websites (but not their proxy, sslVerify or curloptResolve) are accepted; URL rewrites, other credential settings, and proxy, TLS and redirect settings for this repository\'s address, are not';
const REFRESH_REASONS = Object.freeze({
  'remote-redirected': 'git would fetch origin from somewhere else (a URL rewrite, or a transport, proxy or TLS override in this repository\'s git config, git -c, GIT_CONFIG_COUNT or GIT_CONFIG_PARAMETERS, or GIT_SSH or GIT_SSH_COMMAND for an ssh origin), so the merged binding was not read. A GIT_SSH or GIT_SSH_COMMAND set for good (Plink or TortoiseGit) keeps every refresh of an ssh origin held, and turns queued offline are then dropped unwritten after seven days; an https origin is read normally',
  'shell-setting-refused': 'a Git setting this shell sets for every git command is not one Toolkit accepts for reading the merged settings',
  'config-unreadable': 'git could not read the git config here (this repository\'s own config, or the user\'s global or system config), so the merged binding was not read; git status names the file it cannot read',
  'repository-unreadable': 'git could not open this repository here (its HEAD or git folder is damaged), so the merged binding was not read; git status names what it cannot read',
  'git-not-started': 'git could not be started here (it was not found, or this computer could not start it), so the merged binding was not read',
  'remote-unreachable': 'GitHub could not be reached (offline?)',
  'fetch-failed': 'the default branch could not be fetched',
  'read-timed-out': 'a read of GitHub ran out of time (a slow network or a busy computer); it is read again next time',
  'default-branch-unknown': 'the remote did not say which branch is its default',
  'ref-moved': 'the default branch moved while it was read; it is read again next time',
  'hooks-unguarded': 'Toolkit could not prepare its empty hooks folder, so it did not fetch',
  'commit-unreadable': 'the fetched commit could not be read',
  'tree-unreadable': 'the fetched commit could not be read',
  'blob-unreadable': 'the binding file could not be read',
  'cache-unwritable': 'this computer\'s cache of the read could not be written',
  'refresh-busy': 'another session on this computer was reading the merged binding and did not finish in time; it is read again next time',
  offline: 'governance reads are switched off here (a test run or TOOLKIT_GOVERNANCE_OFFLINE=1)',
});
// An error code from a read that threw (uppercase, such as an identity read failure) gets a generic
// line naming it; 'not-applicable' (not a github.com repository) has nothing to say. A refused shell
// setting names the key the live refresh found (`detail`: { refused_key, refused_more }), never a value.
function refreshReason(error, detail = null) {
  if (error === 'shell-setting-refused') {
    const key = detail && typeof detail.refused_key === 'string' && SHOWN_KEY.test(detail.refused_key) ? detail.refused_key : null;
    const more = key && Number.isInteger(detail.refused_more) && detail.refused_more > 0 ? ` (and ${detail.refused_more} more)` : '';
    return `${REFRESH_REASONS[error]}${key ? `: \`${key}\`${more}` : ''}. ${SHELL_SETTING_RULE}`;
  }
  if (Object.hasOwn(REFRESH_REASONS, error)) return REFRESH_REASONS[error];
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(String(error || '')) ? `the identity read failed (${error})` : null;
}

// Why a refresh kept the last read, as a few fixed words for the session-start line that says
// governance could not be checked. Only these phrases are shown, never git's output or any setting.
const REFRESH_CAUSES = Object.freeze({
  'remote-redirected': 'git settings here would send the read somewhere other than origin',
  'shell-setting-refused': 'a Git setting this shell sets is not one Toolkit accepts; toolkit governance status names it',
  'config-unreadable': 'git could not read the git config here',
  'repository-unreadable': 'git could not open this repository here',
  'git-not-started': 'git could not be started here',
  'remote-unreachable': 'GitHub could not be reached',
  'fetch-failed': 'the default branch could not be fetched',
  'read-timed-out': 'a read of GitHub ran out of time',
  'default-branch-unknown': 'GitHub did not say which branch is the default',
  'ref-moved': 'the default branch moved while it was read',
  'hooks-unguarded': 'Toolkit could not prepare its empty hooks folder',
  'commit-unreadable': 'the fetched commit could not be read',
  'tree-unreadable': 'the fetched commit could not be read',
  'blob-unreadable': 'the binding file could not be read',
  'cache-unwritable': "this computer's cache of the read could not be written",
  'identity-invalid': "this repository's origin could not be read",
  'refresh-failed': 'the read stopped with an unexpected error',
  'refresh-busy': 'another session was reading it and did not finish in time',
  offline: 'governance reads are switched off here',
});
// The cause for any code: an identity read failure (an uppercase code) names the origin, a code this
// copy does not know gets a generic phrase, and no code at all says so.
function refreshCause(error) {
  if (typeof error !== 'string' || error === '') return 'the cause was not recorded';
  if (Object.hasOwn(REFRESH_CAUSES, error)) return REFRESH_CAUSES[error];
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(error) ? "this repository's origin could not be read" : 'an unrecognised read failure';
}

// The failed refreshes that leave the last good read standing. Each says only that this read did not
// finish (out of time, offline, a fetch another program's fetch beat, git or the hooks folder or the
// cache unusable here, another session's read still running); none is a sign the merged binding
// changed, so a good read under 24 hours old stays fresh and the failure is only a note. Every other
// code, and one this copy does not know (an older or newer Toolkit copy writes into the same cache),
// says the read may not be the binding merged on origin's default branch, so governed effects hold
// until a later good read.
const TRANSIENT_REFRESH_ERRORS = Object.freeze(['read-timed-out', 'remote-unreachable', 'fetch-failed', 'git-not-started', 'hooks-unguarded', 'cache-unwritable', 'refresh-failed', 'refresh-busy']);
function transientRefreshError(error) {
  return typeof error === 'string' && TRANSIENT_REFRESH_ERRORS.includes(error);
}

// One refresh per repository at a time on this computer: worktrees of one repository share its git
// folder, so fetches that run together fail on each other's tracking-ref lock. Each repository has
// its own lock folder beside the cache (toolkit-update-lock.cjs; a lock whose session has ended is
// taken over at once, and so is one older than a refresh can run, whatever process now has its id).
// A refresh that finds the lock held waits for it, never past its own deadline (with none, one git
// call's time limit), then uses the read the other session finished meanwhile, or reads itself in
// what is left of that time.
const REFRESH_LOCKS_DIR = 'refresh-locks';
const REFRESH_WAIT_POLL_MS = 50;

function cacheNameFor(repositoryId) {
  return crypto.createHash('sha256').update(String(repositoryId)).digest('hex').slice(0, 32);
}

function refreshLockFolder(stateDirectory, repositoryId) {
  return path.join(cacheDirFor(stateDirectory), REFRESH_LOCKS_DIR, cacheNameFor(repositoryId));
}

// The lock for one folder: { acquired, refused, release }. Throws when the folder cannot be written, and on
// Windows also while another program has one of its files open (WINDOWS_SHARING_REFUSALS); `refused`
// is Windows not letting the lock file be made, which it answers alike while another session removes the last one
// (that passes, so takeRefreshLock tries again) and where this account may not write there (that does not).
function defaultRefreshLock(folder) {
  const updateLock = require('./toolkit-update-lock.cjs');
  const lock = updateLock.acquireLock(folder, { hook: true, syncSource: 'governance-refresh', overdueAfterMs: updateLock.LOCK_STALE_MS, createWaits: [] });
  return { acquired: lock.acquired === true, refused: lock.refused === true, release: () => updateLock.releaseLock(lock) };
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// The errors Windows gives for a file another program has open or is removing. A lock try can throw one
// while another session takes or releases the lock in the same folder (or a scanner reads its files), so on
// Windows it is a refusal that passes, tried again like a refused create; elsewhere they mean what they say.
const WINDOWS_SHARING_REFUSALS = Object.freeze(['EPERM', 'EBUSY', 'EACCES']);

// { acquired: true, waited, release } or { acquired: false, error }: 'refresh-busy' when another
// session held the lock and `waitUntil` came, 'cache-unwritable' when the lock folder cannot be written, which is
// also the cause when Windows refused the lock file on every try. A wait that met another holder stays busy
// whatever its last try met: that session could write there, and Windows refuses the file while it is removed.
function takeRefreshLock(folder, { lock, waitUntil, sleep, clock }) {
  let waited = false, met = false;
  for (;;) {
    let held;
    try { held = lock(folder); } catch (error) {
      if (process.platform !== 'win32' || !WINDOWS_SHARING_REFUSALS.includes(error?.code)) return { acquired: false, error: met ? 'refresh-busy' : 'cache-unwritable' };
      held = { acquired: false, refused: true };
    }
    if (held && held.acquired) return { acquired: true, waited, release: held.release };
    met ||= !held?.refused;
    const left = waitUntil - clock();
    if (!(left > 0)) return { acquired: false, error: met ? 'refresh-busy' : 'cache-unwritable' };
    waited = true;
    sleep(Math.min(REFRESH_WAIT_POLL_MS, Math.ceil(left)));
  }
}

// Whether two cache entries hold the same good read (the same fetch time and commit).
function sameRead(a, b) {
  return Boolean(a && b) && a.fetched_at === b.fetched_at && a.commit === b.commit;
}

// Atomic write of one cache entry; returns the entry. Throws on a write failure.
function writeCache(stateDirectory, entry) {
  const file = cacheFileFor(stateDirectory, entry.repository_id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  return entry;
}

// Refreshes the cache for one identity (from toolkit-governance-state readIdentity), one refresh per
// repository at a time (takeRefreshLock). A failed read keeps the existing entry and marks it with
// the failure (`refresh_error`, `refresh_error_at`): offline narrows (see freshness), it never erases
// what was merged. The mark goes only on the read this refresh began from, so a newer good read
// another session wrote meanwhile is never marked, and a transient failure never replaces a mark that
// holds. A read the remote's default branch moved under is made once more before 'ref-moved' stands.
// Returns { refreshed, entry, error }, with { shared: true } when it waited for another session's read
// and uses it, and for a refused shell setting also { refused_key, refused_more }; only the error code
// and its time go into the cache. `refreshLock`, `sleep` and `clock` (milliseconds, for every wait and
// time limit here) are for tests.
function refreshBindingCache(identity, stateDirectory, { runGit, timeout, deadline, now = () => new Date(), environment = process.env, refreshLock = defaultRefreshLock, sleep = sleepMs, clock = Date.now } = {}) {
  if (!identity || !identity.valid || !identity.root || !identity.repository_id) return { refreshed: false, entry: null, error: 'identity-invalid' };
  const began = now();
  const seen = readBindingCache(identity, stateDirectory);
  const waitUntil = Number.isFinite(deadline) ? deadline : clock() + (Number.isFinite(timeout) ? timeout : GIT_TIMEOUT_MS);
  const held = takeRefreshLock(refreshLockFolder(stateDirectory, identity.repository_id), { lock: refreshLock, waitUntil, sleep, clock });
  if (!held.acquired) return { refreshed: false, entry: seen, error: held.error };
  try {
    if (held.waited) {
      const shared = readBindingCache(identity, stateDirectory);
      if (shared && !shared.refresh_error && Date.parse(shared.fetched_at) >= began.getTime()) return { refreshed: true, shared: true, entry: shared, error: null };
      if (!(waitUntil - clock() > 0)) return { refreshed: false, entry: seen, error: 'refresh-busy' };
    }
    // The wait counts against the read: after one, it reads only in what is left of the time it waited for.
    return readAndRecord(identity, stateDirectory, seen, { runGit, timeout, deadline: held.waited ? waitUntil : deadline, now, environment, clock });
  } finally {
    try { held.release(); } catch { /* a lock this session cannot remove is taken over once its session ends */ }
  }
}

function readAndRecord(identity, stateDirectory, seen, { runGit, timeout, deadline, now, environment, clock }) {
  const hooksDir = path.join(cacheDirFor(stateDirectory), NO_HOOKS_DIR);
  try { fs.mkdirSync(hooksDir, { recursive: true }); } catch { /* emptyFolder holds the read */ }
  const options = { runGit, timeout, deadline, expectedRemote: identity.remote.canonical, hooksDir, environment, clock };
  let read = readDefaultBranchBinding(identity.root, options);
  // A merge landing mid-read moves the branch between its two reads: read it once more.
  if (read.status === 'unknown' && read.error === 'ref-moved') read = readDefaultBranchBinding(identity.root, options);
  if (read.status === 'unknown') {
    const current = readBindingCache(identity, stateDirectory);
    const keepsHold = current && typeof current.refresh_error === 'string' && current.refresh_error && !transientRefreshError(current.refresh_error) && transientRefreshError(read.error);
    if (sameRead(current, seen) && !keepsHold) {
      try { writeCache(stateDirectory, { ...current, refresh_error: read.error, refresh_error_at: now().toISOString() }); } catch { /* no new authority */ }
    }
    return { refreshed: false, entry: readBindingCache(identity, stateDirectory), error: read.error, ...(read.refused_key ? { refused_key: read.refused_key, refused_more: read.refused_more } : {}) };
  }
  const entry = {
    schema: CACHE_SCHEMA,
    repository_id: identity.repository_id,
    remote: identity.remote.canonical,
    default_branch: read.default_branch,
    commit: read.commit,
    fetched_at: now().toISOString(),
    status: read.status,
    bytes_sha256: typeof read.text === 'string' ? crypto.createHash('sha256').update(read.text, 'utf8').digest('hex') : null,
    text: typeof read.text === 'string' ? read.text : null,
    problem: read.problem || null,
  };
  try { writeCache(stateDirectory, entry); } catch { return { refreshed: false, entry: readBindingCache(identity, stateDirectory), error: 'cache-unwritable' }; }
  return { refreshed: true, entry, error: null };
}

// The cached entry for this identity, or null (none, damaged, or written for another identity).
function readBindingCache(identity, stateDirectory) {
  if (!identity || !identity.repository_id) return null;
  let parsed;
  try {
    const file = cacheFileFor(stateDirectory, identity.repository_id);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > CACHE_READ_LIMIT) return null;
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || parsed.schema !== CACHE_SCHEMA) return null;
  // Another spelling of the same origin (https or ssh) is the same repository.
  let remoteId = null;
  try { remoteId = typeof parsed.remote === 'string' ? repositoryIdForCanonicalRemote(parsed.remote) : null; } catch { remoteId = null; }
  if (parsed.repository_id !== identity.repository_id || !identity.remote || remoteId !== identity.repository_id) return null;
  if (!['present', 'absent'].includes(parsed.status) || !SHA.test(String(parsed.commit)) || !validBranch(parsed.default_branch)) return null;
  const fetched = Date.parse(parsed.fetched_at);
  if (!Number.isFinite(fetched)) return null;
  if (parsed.status === 'present') {
    if (parsed.text !== null && typeof parsed.text !== 'string') return null;
    if (typeof parsed.text === 'string' && crypto.createHash('sha256').update(parsed.text, 'utf8').digest('hex') !== parsed.bytes_sha256) return null;
  }
  return Object.freeze({ ...parsed });
}

// Every valid entry in this computer's cache, as [{ identity, entry }], at most `limit` files read.
// Each file is checked as readBindingCache checks it; a damaged or unknown file is skipped.
function readAllBindingCaches(stateDirectory, limit = CACHE_SCAN_LIMIT) {
  let names;
  try { names = fs.readdirSync(cacheDirFor(stateDirectory)); } catch { return []; }
  const found = [];
  for (const name of names.filter(file => CACHE_FILE.test(file)).sort().slice(0, limit)) {
    let remote = null;
    try {
      const file = path.join(cacheDirFor(stateDirectory), name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > CACHE_READ_LIMIT) continue;
      remote = JSON.parse(fs.readFileSync(file, 'utf8')).remote;
    } catch { continue; }
    let identity;
    try {
      const parsedRemote = validateRemoteIdentity(remote);
      if (!parsedRemote.valid) continue;
      identity = { valid: true, remote: parsedRemote, repository_id: repositoryIdForCanonicalRemote(parsedRemote.canonical) };
    } catch { continue; }
    const entry = readBindingCache(identity, stateDirectory);
    if (entry) found.push({ identity, entry });
  }
  return found;
}

// Whether a cache entry is fresh enough for gate admission, finality and governed writes.
function isFresh(entry, now = new Date()) {
  if (!entry) return false;
  const age = now.getTime() - Date.parse(entry.fetched_at);
  return age >= -5 * 60 * 1000 && age <= FRESH_MS;
}

module.exports = Object.freeze({
  BINDING_READ_LIMIT,
  cloudSession,
  CACHE_SCHEMA,
  CACHE_DIR,
  FRESH_MS,
  GIT_TIMEOUT_MS,
  BINDING_PATH,
  cacheDirFor,
  cacheFileFor,
  parseSymref,
  readDefaultBranchBinding,
  cloudContainerConfig,
  CLOUD_CONFIG_PAIRS,
  SHELL_CONFIG_MATRIX,
  judgeShellConfig,
  refreshBindingCache,
  readBindingCache,
  readAllBindingCaches,
  CACHE_SCAN_LIMIT,
  writeCache,
  isFresh,
  refreshReason,
  refreshCause,
  REFRESH_CAUSES,
  TRANSIENT_REFRESH_ERRORS,
  transientRefreshError,
  refreshLockFolder,
  defaultRunGit,
});
