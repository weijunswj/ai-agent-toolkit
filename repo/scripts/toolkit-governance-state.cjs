'use strict';

// Effective governance comes only from origin's default-branch programme file.
// Working files, pending proposals and historical local answers grant no authority.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repositoryIdentity = require('./toolkit-repository-identity.cjs');
const { userStateDirectory, managedScript } = require('./toolkit-user-state.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const managedBlock = require('./toolkit-managed-block.cjs');
const { validateRemoteIdentity } = repositoryIdentity;
const programmeState = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const SCHEMA = 'toolkit.governance-state.v1';
// GitHub governance (the reconciler and its records) supports github.com: github.com itself, its
// subdomains (ssh.github.com), and an SSH alias with no dot whose name mentions github (github-work),
// since an alias cannot be resolved from the repository alone. Any other dotted host, a GitHub
// Enterprise server included, is not github.com. The reconciler uses the same test.
const TRACKING_HOST = 'github.com';
const trackingHost = programmeState.isGitHubHost;
const STATES = Object.freeze(['ENABLED', 'DISABLED', 'UNDECIDED', 'UNAVAILABLE', 'ERROR']);
const GOVERNED_BLOCK = 'TOOLKIT-GOVERNED-RULES';
const LEGACY_GOVERNED_BLOCK = 'GLOBAL-AGENTS.MD-TEMPLATE';
const GOVERNED_BLOCK_LINE = /^<!-- AI-AGENT-TOOLKIT:[^\r\n]*:BEGIN (TOOLKIT-GOVERNED-RULES|GLOBAL-AGENTS\.MD-TEMPLATE) v\d+(?: [^\r\n]*)? -->\r?$/m;
const BINDING_FILE = Object.freeze(['.github', 'toolkit-programme.json']);
// The version 1 schema name; a v1 binding reads as enabled with one parent.
const BINDING_SCHEMA = 'toolkit.programme-binding.v1';
// An early name for the binding; reported for the owner, never read or rewritten.
const LEGACY_BINDING_FILE = Object.freeze(['.github', 'ai-agent-toolkit-programme.json']);
const AGENTS_READ_LIMIT = 1024 * 1024;
const { BINDING_READ_LIMIT } = bindingCache;
const GIT_FILE_READ_LIMIT = 4096;
const GIT_CONFIG_READ_LIMIT = 1024 * 1024;
// A "no" this clone keeps for itself (rule L1): one small file in the clone's common git folder.
const LOCAL_NO_SCHEMA = 'toolkit.governance-no.v1';
const LOCAL_NO_FILE = Object.freeze(['toolkit', 'governance-no.v1.json']);
const LOCAL_NO_READ_LIMIT = 4096;
// What the owner is told once their no is kept in this clone.
const LOCAL_NO_LINE = 'Governance stays off in this copy of the repository, and nothing was added to it. Say toolkit governance any time to set it up.';

class GovernanceStateError extends Error {
  constructor(code) {
    super(code);
    this.name = 'GovernanceStateError';
    this.code = code;
  }
}

function fail(code) { throw new GovernanceStateError(code); }

// Reads a regular file (not a link) up to `limit` bytes; null when it does not exist.
function readSmallFile(file, limit, tooLargeCode) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    fail('FILE_UNREADABLE');
  }
  if (stat.isSymbolicLink() || !stat.isFile()) fail('FILE_NOT_REGULAR');
  if (stat.size > limit) fail(tooLargeCode);
  try { return fs.readFileSync(file); } catch { fail('FILE_UNREADABLE'); }
}

// ---- identity ---------------------------------------------------------------------------------

// Walks one git config file's lines as configValues reads them, calling `visit(section, subsection,
// key, hasValue, raw)` for each variable (section and key lowercased, a dotted legacy subsection too).
// Returns how many lines it could not place in git's own grammar: not blank, not a comment, not a
// section header of plain name characters, not a variable followed by nothing or `=`, a value with an
// unclosed quote or an escape git does not know, or any line holding a carriage return that is not
// part of a CRLF ending (git reads one as whitespace in some places and as a character in others).
// Such a line may be one git also refuses (a damaged file), or one git reads that this reader does
// not: configValues asks git about those and then takes git's own answer.
const CONFIG_BLANK = /^[ \t]*$/;
const CONFIG_COMMENT = /^[ \t]*[#;]/;
function scanGitConfig(text, visit) {
  let section = null;
  let subsection = null;
  let unplaced = 0;
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index];
    if (line.includes('\r')) { unplaced += 1; continue; }
    const header = /^[ \t]*\[([^\]"\s]+)(?:[ \t]+"((?:[^"\\]|\\.)*)")?\](.*)$/.exec(line);
    if (header) {
      let name = header[1];
      let sub = header[2] === undefined ? null : header[2].replace(/\\(.)/g, '$1');
      const dot = name.indexOf('.');
      if (sub === null && dot !== -1) { sub = name.slice(dot + 1).toLowerCase(); name = name.slice(0, dot); }
      if (!/^[A-Za-z0-9.-]+$/.test(header[1])) unplaced += 1;
      section = name.toLowerCase();
      subsection = sub;
      line = header[3];
      if (CONFIG_BLANK.test(line) || CONFIG_COMMENT.test(line)) continue;
    } else if (/^[ \t]*\[/.test(line)) {
      section = null;
      unplaced += 1;
      continue;
    }
    const variable = /^[ \t]*([A-Za-z][A-Za-z0-9-]*)[ \t]*(=?)(.*)$/.exec(line);
    if (!variable) {
      if (!CONFIG_BLANK.test(line) && !CONFIG_COMMENT.test(line)) unplaced += 1;
      continue;
    }
    // A key with no `=` must end its line: git refuses anything after it, a backslash included.
    if (variable[2] !== '=') {
      if (variable[3] !== '') unplaced += 1;
      if (section !== null) visit(section, subsection, variable[1].toLowerCase(), false, '');
      continue;
    }
    // A value goes on to the next line only where git's own value reader does: a backslash ending the
    // line outside a comment (inside quotes too). Those lines belong to this variable whether or not
    // it is the one wanted. A backslash ending the file's last line is left to git.
    let raw = variable[3];
    let end = gitValueLine(raw, false);
    while (end.state === 'continue' && index + 1 < lines.length && !lines[index + 1].includes('\r')) {
      index += 1;
      raw = raw.slice(0, -1) + lines[index];
      end = gitValueLine(lines[index], end.quoted);
    }
    if (end.state !== 'ok') unplaced += 1;
    if (section !== null) visit(section, subsection, variable[1].toLowerCase(), true, raw);
  }
  return unplaced;
}

// One line of a value (after `=`), read as git reads it: 'ok' when it ends there, 'continue' when a
// backslash outside a comment ends the line, 'bad' for an unclosed quote at the end or an escape git
// does not know. `quoted` carries an open quote over from the line before.
function gitValueLine(text, quoted) {
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (!quoted && (char === '#' || char === ';')) return { state: 'ok' };
    if (char === '"') quoted = !quoted;
    else if (char === '\\') {
      if (index + 1 >= text.length) return { state: 'continue', quoted };
      if (!'ntb"\\'.includes(text[index + 1])) return { state: 'bad' };
      index += 1;
    }
  }
  return { state: quoted ? 'bad' : 'ok' };
}

// Why git cannot read this checkout at all, when the identity read can tell from the files alone:
// 'config-unreadable' (the shared .git/config) or 'repository-unreadable' (this worktree's HEAD). A
// power cut can leave either file as zero bytes; git then refuses every command here, and governance
// reports an ERROR that names the file, never "no origin" (which would read as governance off).
const UNREADABLE_REPOSITORY = Object.freeze(['config-unreadable', 'repository-unreadable']);
// What git cannot read, in the words every ERROR line uses for these reasons.
const UNREADABLE_TEXT = Object.freeze({
  'config-unreadable': "git cannot read this repository's config file (.git/config)",
  'repository-unreadable': "git cannot read this checkout's HEAD file (HEAD in its git folder)",
});
function unreadableRepositoryText(reason) { return UNREADABLE_TEXT[reason] || null; }

// The values of `<section> "<subsection>"` `<key>` in one git config file (`bytes`, read from `file`),
// as `git config --file <file> --get-all` returns them, or null when the file is damaged: it holds a
// NUL byte (zero-filled, binary or UTF-16, none of which git reads as config), or git itself refuses
// it. Section and key names ignore case, the quoted subsection does not; includes are not followed.
// A file this reader can place line by line is read here with no subprocess. Otherwise git is asked
// once (`git config --file <path> --list -z`, run in `cwd`) and its own answer is the one used, so a
// line git reads that this reader cannot place never drops or misfiles a value, and one git refuses
// is never read. A git that cannot be started or answered there counts as refused (fail closed).
function configValues(cwd, file, bytes, section, subsection, key, runGit) {
  if (bytes.includes(0)) return null;
  let entries = placedConfig(bytes);
  if (entries === null) {
    let run;
    try { run = (runGit || bindingCache.defaultRunGit)(['config', '--no-includes', '--file', file, '--list', '-z'], { cwd, timeout: bindingCache.GIT_TIMEOUT_MS }); } catch { return null; }
    if (!run || run.status !== 0) return null;
    entries = listedConfig(run.stdout);
  }
  const [wantSection, wantKey] = [section.toLowerCase(), key.toLowerCase()];
  return entries.filter(entry => entry.section === wantSection && entry.subsection === subsection && entry.key === wantKey).map(entry => entry.value ?? '');
}

// Every variable in one git config file's bytes, in order, as { section, subsection, key, value } (value
// null for a key with no `=`), or null when the file holds a NUL byte or a line the reader cannot place:
// git must then be asked. Includes are not followed.
function placedConfig(bytes) {
  if (bytes.includes(0)) return null;
  const entries = [];
  const unplaced = scanGitConfig(bytes.toString('utf8'), (section, subsection, key, hasValue, raw) => entries.push({ section, subsection, key, value: hasValue ? parseGitConfigValue(raw) : null }));
  return unplaced === 0 ? entries : null;
}

// The same entries from `git config --list -z`: each is `name` NEWLINE `value` NUL, or `name` NUL for a
// key with no value. Git lowercases the section and key and prints a quoted subsection as written.
function listedConfig(stdout) {
  return String(stdout || '').split('\0').filter(Boolean).map((entry) => {
    const newline = entry.indexOf('\n');
    const name = newline === -1 ? entry : entry.slice(0, newline);
    const [first, last] = [name.indexOf('.'), name.lastIndexOf('.')];
    return { section: name.slice(0, first), subsection: first === last ? null : name.slice(first + 1, last), key: name.slice(last + 1), value: newline === -1 ? null : entry.slice(newline + 1) };
  });
}

// Whether this worktree's HEAD is damaged, judged as git's own check (validate_headref) judges it, so
// governance reports an ERROR exactly where git no longer opens the repository: a symbolic link must
// point into refs/; a file's first 255 bytes must start with `ref:`, any whitespace and `refs/`, or
// with a 40-character object id in either case (any text may follow). Windows keeps a link's target with
// backslashes, which git reads as slashes. A HEAD that is missing is left to git (hand-made test
// repositories have none).
const HEAD_READ_BYTES = 255;
function headDamaged(gitDir) {
  const file = path.join(gitDir, 'HEAD');
  let stat;
  try { stat = fs.lstatSync(file); } catch { return false; }
  try {
    if (stat.isSymbolicLink()) {
      const target = fs.readlinkSync(file);
      return !(process.platform === 'win32' ? target.replaceAll('\\', '/') : target).startsWith('refs/');
    }
    if (!stat.isFile()) return true;
    const buffer = Buffer.alloc(HEAD_READ_BYTES);
    const fd = fs.openSync(file, 'r');
    let length;
    try { length = fs.readSync(fd, buffer, 0, HEAD_READ_BYTES, 0); } finally { fs.closeSync(fd); }
    const text = buffer.subarray(0, length).toString('latin1');
    if (/^ref:[ \t\n\r]*refs\//.test(text)) return false;
    return !/^[0-9a-fA-F]{40}/.test(text);
  } catch { return true; }
}

function parseGitConfigValue(raw) {
  let out = '';
  let quoted = false;
  let pendingSpace = '';
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (!quoted && (char === '#' || char === ';')) break;
    if (char === '"') { out += pendingSpace; pendingSpace = ''; quoted = !quoted; continue; }
    if (char === '\\' && index + 1 < raw.length) {
      const next = raw[index + 1];
      index += 1;
      out += pendingSpace; pendingSpace = '';
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'b' ? '\b' : next;
      continue;
    }
    if (!quoted && (char === ' ' || char === '\t')) {
      if (out) pendingSpace += char;
      continue;
    }
    out += pendingSpace + char;
    pendingSpace = '';
  }
  return out;
}

// The nearest directory at or above `start` holding `.git` (a directory, or the file a worktree
// or submodule uses), or null.
function findGitRoot(start) {
  let current = path.resolve(start);
  for (;;) {
    let present = false;
    try { fs.lstatSync(path.join(current, '.git')); present = true; } catch { present = false; }
    if (present) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

// The git folder this clone and its worktrees share, found without a subprocess from the `.git`
// folder, or a worktree's `gitdir:` pointer and its `commondir` file.
function gitCommonDir(root) { return gitDirs(root).commonDir; }

// { gitDir, commonDir }: this worktree's own git folder (its HEAD) and the folder it shares.
function gitDirs(root) {
  const dotGit = path.join(root, '.git');
  let stat;
  try { stat = fs.lstatSync(dotGit); } catch { fail('GIT_DIR_UNREADABLE'); }
  let gitDir;
  if (stat.isDirectory()) gitDir = dotGit;
  else if (stat.isFile()) {
    const pointer = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(readSmallFile(dotGit, GIT_FILE_READ_LIMIT, 'GIT_DIR_UNREADABLE').toString('utf8'));
    if (!pointer) fail('GIT_DIR_UNREADABLE');
    gitDir = path.resolve(root, pointer[1]);
  } else fail('GIT_DIR_UNREADABLE');
  const commonDir = readSmallFile(path.join(gitDir, 'commondir'), GIT_FILE_READ_LIMIT, 'GIT_DIR_UNREADABLE');
  return { gitDir, commonDir: commonDir ? path.resolve(gitDir, commonDir.toString('utf8').trim()) : gitDir };
}

// Where this clone's own "no" is kept: never committed, pushed or cloned by Git.
function localNoPath(root) { return path.join(gitCommonDir(root), ...LOCAL_NO_FILE); }

// Whether this clone's own "no" says governance stays off here. Default-deny: only a regular file (not a
// link or a folder) under the size limit that holds a JSON object with this schema and this clone's own
// repository_id counts; anything else is ignored, so the repository stays undecided.
function declinedInThisClone(identity) {
  try {
    const bytes = readSmallFile(localNoPath(identity.root), LOCAL_NO_READ_LIMIT, 'LOCAL_NO_TOO_LARGE');
    if (!bytes) return false;
    const value = JSON.parse(bytes.toString('utf8'));
    return typeof value === 'object' && value !== null && value.schema === LOCAL_NO_SCHEMA && value.repository_id === identity.repository_id;
  } catch { return false; }
}

// Keeps this clone's own "no" (rule L1) for the repository the checkout at `root` names: the one file in
// the clone's common git folder, never committed, pushed or cloned. Written whole through a temporary
// file; a link or folder in its place is refused, never followed. Returns the path written.
function writeLocalNo(root, { now = new Date() } = {}) {
  const identity = readIdentity(root);
  if (!identity.valid || !identity.repository_id) fail('LOCAL_NO_IDENTITY');
  const file = localNoPath(identity.root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const target of [path.dirname(file), file]) {
    let stat = null;
    try { stat = fs.lstatSync(target); } catch { stat = null; }
    if (stat && (stat.isSymbolicLink() || (target === file ? !stat.isFile() : !stat.isDirectory()))) fail('LOCAL_NO_NOT_REGULAR');
  }
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify({ schema: LOCAL_NO_SCHEMA, repository_id: identity.repository_id, decided_at: now.toISOString() })}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
  return file;
}

// Drops this clone's own "no", once a turn-on merge reads back (rule M1 wins over it anyway). A link or
// folder in its place is left as it is. True when a file was removed.
function forgetLocalNo(root) {
  let file;
  try { file = localNoPath(readIdentity(root).root); } catch { return false; }
  try { if (!fs.lstatSync(file).isFile()) return false; } catch { return false; }
  fs.rmSync(file, { force: true });
  return true;
}

// { root, valid, reason, repository_id, remote } where `remote` is the parsed remote identity.
// Reads the origin from Git's own config, without a local decision store and, for a config this
// reader can place line by line, without a subprocess. A damaged config or HEAD gives reason
// 'config-unreadable' or 'repository-unreadable' (UNREADABLE_REPOSITORY). `runGit` is for tests.
function readIdentity(cwd, { runGit = null } = {}) {
  const root = findGitRoot(typeof cwd === 'string' && cwd ? cwd : process.cwd());
  if (!root) return { root: null, valid: false, reason: 'no-git-root' };
  const dirs = gitDirs(root);
  const configFile = path.join(dirs.commonDir, 'config');
  const configBytes = readSmallFile(configFile, GIT_CONFIG_READ_LIMIT, 'GIT_CONFIG_TOO_LARGE');
  const origins = configBytes ? configValues(root, configFile, configBytes, 'remote', 'origin', 'url', runGit) : [];
  if (origins === null) return { root, valid: false, reason: 'config-unreadable' };
  if (headDamaged(dirs.gitDir)) return { root, valid: false, reason: 'repository-unreadable' };
  if (origins.length === 0 || (origins.length === 1 && origins[0].trim() === '')) return { root, valid: false, reason: 'origin-missing' };
  if (origins.length !== 1) return { root, valid: false, reason: 'origin-ambiguous' };
  const remote = validateRemoteIdentity(origins[0]);
  if (!remote.valid) return { root, valid: false, reason: 'origin-unsupported' };
  return {
    root, valid: true, reason: null, remote,
    repository_id: repositoryIdentity.repositoryIdForCanonicalRemote(remote.canonical),
    legacy_repository_ids: repositoryIdentity.legacyRepositoryIdsForCanonicalRemote(remote.canonical),
  };
}

// "owner/name" for a remote whose path has exactly two segments (a trailing .git dropped).
function remoteSlug(remote) {
  if (!remote || typeof remote.path !== 'string') return null;
  const parts = remote.path.replace(/^\/+/, '').replace(/\.git$/i, '').split('/');
  return parts.length === 2 && parts.every(Boolean) ? parts.join('/') : null;
}

// ---- materials --------------------------------------------------------------------------------

function readGovernedBlock(root) {
  const bytes = readSmallFile(path.join(root, 'AGENTS.md'), AGENTS_READ_LIMIT, 'AGENTS_TOO_LARGE');
  if (!bytes) return { present: false };
  const text = bytes.toString('utf8');
  const { blocks, errors } = managedBlock.findBlocks(text);
  const block = blocks.find(entry => entry.name === GOVERNED_BLOCK) || blocks.find(entry => entry.name === LEGACY_GOVERNED_BLOCK);
  if (block) {
    return {
      present: true, name: block.name, legacy: block.name === LEGACY_GOVERNED_BLOCK, marker_errors: errors.length,
      block: { source: block.source, name: block.name, format: block.format, version: block.version, digest: block.digest, body: block.body },
    };
  }
  const line = GOVERNED_BLOCK_LINE.exec(text);
  if (line) return { present: true, name: line[1], legacy: line[1] === LEGACY_GOVERNED_BLOCK, marker_errors: Math.max(errors.length, 1), block: null };
  return { present: false, marker_errors: errors.length };
}

// The problems with a parsed binding, as the reconciler that consumes it judges them
// (validateBinding in skills/github-program-reconciler/scripts/programme-state.cjs, schema
// binding-v1.schema.json and binding-v2.schema.json under repo/contracts/programme-state/), plus the rule that the binding agrees
// with the origin identity and cannot override it. Empty when valid.
function bindingProblems(binding, identity) {
  try {
    programmeState.validateBinding(binding);
  } catch (error) {
    const errors = error && error.details && Array.isArray(error.details.errors) ? error.details.errors : [];
    return errors.length ? errors.map(String) : ['binding is invalid'];
  }
  const slug = remoteSlug(identity && identity.remote);
  return slug && slug.toLowerCase() === binding.repository.toLowerCase() ? [] : ['repository does not match the origin remote'];
}

function readBinding(root, identity) {
  const bytes = readSmallFile(path.join(root, ...BINDING_FILE), BINDING_READ_LIMIT, 'BINDING_TOO_LARGE');
  if (!bytes) return { present: false, valid: false, problems: [] };
  let parsed;
  try { parsed = JSON.parse(bytes.toString('utf8').replace(/^﻿/, '')); } catch { return { present: true, valid: false, problems: ['not valid JSON'] }; }
  const problems = bindingProblems(parsed, identity);
  const valid = problems.length === 0;
  return { present: true, valid, problems };
}

// The valid binding merged on the default branch for the repository at root, from this computer's
// cache, or null. Only this binding names the evidence store and required checks: a working tree
// any agent can edit does not.
function mergedBinding(root, options = {}) {
  return mergedBindingRead(root, options).binding;
}

// The same from one read of this computer's cache, with whether that read is fresh and, when GitHub
// could not be read last time, why: { binding, fresh, refresh_error, status, commit }. `commit` is the
// default-branch commit the binding was read from (the refresh fetched it, so git reads it here), or
// null. A failed read keeps the
// merged text and marks it (refreshBindingCache), and other sessions refresh the same cache, so
// whatever is shown together reads it once. `status` says why there is no binding: judgeMerged's
// status ('unknown' when this computer holds no readable cache entry, never read or damaged),
// 'no-origin' without a supported origin, 'other-host' for an origin not on github.com (governance
// never reads a programme file there, so it is off, never unread), or 'unreadable' when the read
// failed or git cannot read this checkout (UNREADABLE_REPOSITORY), so it is never taken as ungoverned.
function mergedBindingRead(root, options = {}) {
  const none = status => ({ binding: null, fresh: false, refresh_error: null, status, commit: null });
  try {
    const identity = readIdentity(root);
    if (!identity.valid) return none(UNREADABLE_REPOSITORY.includes(identity.reason) ? 'unreadable' : 'no-origin');
    if (notGitHubOf(identity)) return none('other-host');
    const judged = judgeMerged(bindingCache.readBindingCache(identity, userStateDirectory(options)), identity, new Date());
    return { binding: judged.status === 'enabled' ? judged.binding : null, fresh: judged.fresh === true, refresh_error: judged.refresh_error || null, status: judged.status,
      commit: typeof judged.commit === 'string' ? judged.commit : null };
  } catch { return none('unreadable'); }
}

// The evidence store the merged binding names ("owner/name"), or null. Kept out of the state result,
// which never carries repository names.
function bindingStoreRepository(root, options = {}) {
  const binding = mergedBinding(root, options);
  return binding ? binding.store.repository : null;
}

// The evidence store the working tree's binding names, or null. Only for proposals the owner
// confirms (migration marks such a store as an evidence store); it never decides governance.
function workingBindingStoreRepository(root) {
  try {
    const bytes = readSmallFile(path.join(root, ...BINDING_FILE), BINDING_READ_LIMIT, 'BINDING_TOO_LARGE');
    if (!bytes) return null;
    const parsed = JSON.parse(bytes.toString('utf8').replace(/^﻿/, ''));
    return bindingProblems(parsed, readIdentity(root)).length === 0 && parsed.store ? parsed.store.repository : null;
  } catch { return null; }
}

// The check names the merged binding requires at the head ("CI green"), or null.
function bindingRequiredChecks(root, options = {}) {
  const binding = mergedBinding(root, options);
  return binding ? [...binding.required_checks] : null;
}

// The apps that run Toolkit's hooks. Anything else is an unknown host and never merges on its own.
const HOSTS = Object.freeze(['codex', 'claude-code']);
const normaliseHost = host => host === 'claude' ? 'claude-code' : HOSTS.includes(host) ? host : null;

// The task auto-merge switch a parsed binding sets: 'after-gates', 'off', or null when it has none.
function taskSwitchOf(binding) {
  const value = binding && typeof binding.task_prs === 'object' && binding.task_prs ? binding.task_prs.auto_merge : undefined;
  return value === 'after-gates' || value === 'off' ? value : null;
}

// One resolver for reporting and enforcement. The repository's merged binding is the only switch:
// `task_prs.auto_merge` in a fresh, enabled, version 2 binding. No app-local file, label or
// project line grants anything. `answered` is false when that binding sets no switch (the upgrade).
function taskAutoMerge(root, options = {}) {
  const off = { auto_merge: 'off', answered: false, fresh: false, source: 'binding' };
  if (!root) return { ...off, reason: 'repository-required' };
  try {
    const identity = readIdentity(root);
    if (!identity.valid) return { ...off, reason: 'repository-invalid' };
    const now = typeof options.now === 'function' ? options.now() : new Date();
    const judged = judgeMerged(bindingCache.readBindingCache(identity, userStateDirectory(options)), identity, now);
    if (judged.status !== 'enabled' || judged.binding.schema !== 'toolkit.programme-binding.v2' || judged.fresh !== true) return { ...off, reason: 'fresh-enabled-binding-required' };
    const value = taskSwitchOf(judged.binding);
    if (!value) return { ...off, fresh: true, reason: 'no-switch-set' };
    return { ...off, fresh: true, answered: true, auto_merge: value, reason: value === 'after-gates' ? 'repository-on' : 'repository-off' };
  } catch { return { ...off, reason: 'binding-unreadable' }; }
}

// The merge train switch a parsed binding sets: 'on', 'off', or null when it has none.
function trainSwitchOf(binding) {
  const value = binding && typeof binding.task_prs === 'object' && binding.task_prs ? binding.task_prs.merge_train : undefined;
  return value === 'on' || value === 'off' ? value : null;
}

// What an enabled merged binding sets, freshness aside: task auto-merge ('after-gates', 'off', or
// 'unset' for a version 2 binding with no switch) and merge trains ('on' or 'off'). Only a version 2
// binding carries the switches, and there no merge_train key means on.
function mergedSwitches(binding) {
  const v2 = Boolean(binding) && binding.schema === 'toolkit.programme-binding.v2';
  return { task: v2 ? taskSwitchOf(binding) || 'unset' : 'off', train: v2 && trainSwitchOf(binding) !== 'off' ? 'on' : 'off' };
}

// The owner's one auto-merge answer as the programme file holds it (owner decision INT-TK421-1511):
// task pull requests, merge trains and Dependabot patch and minor updates, all three set together.
// { task_prs, dependency_updates }, each the members to set. A binding with no GitHub Actions answer
// also gets the safe default, `owner`; one it holds stays.
// The failure this prevents: a repository answered task auto-merge on and its Dependabot pull
// requests still waited, unasked and unseen, because the answer never reached dependency_updates.
function autoMergeChanges(on, binding = null) {
  const actions = binding?.dependency_updates?.github_actions ? {} : { github_actions: 'owner' };
  return {
    task_prs: { auto_merge: on ? 'after-gates' : 'off', merge_train: on ? 'on' : 'off' },
    dependency_updates: { auto_merge: on ? 'patch-minor' : 'off', ...actions },
  };
}

// The binding with each switch section's members set (`changes` as autoMergeChanges gives them).
function withSwitchChanges(binding, changes) {
  const out = { ...binding };
  for (const [section, members] of Object.entries(changes || {})) out[section] = { ...(binding?.[section] || {}), ...members };
  return out;
}

// The binding `text` with each switch section's members set in its own layout, so a pull request
// shows only the changed lines: a value is replaced in place inside its section, a member the section
// does not hold yet goes at the end of that (flat) section, and a section the binding lacks goes
// before the top-level closing brace. Null where the layout cannot be followed; the caller then checks
// the result parses to withSwitchChanges and otherwise writes the binding out whole.
function switchChangesText(text, parsed, changes) {
  let edited = String(text);
  for (const [section, members] of Object.entries(changes || {})) {
    if (edited === null) break;
    edited = Object.hasOwn(parsed || {}, section) ? sectionSet(edited, parsed[section], section, members) : sectionAdd(edited, section, members);
  }
  return edited;
}

function sectionSet(text, held, section, members) {
  const objects = [...text.matchAll(new RegExp(`"${section}"\\s*:\\s*\\{([^{}]*)\\}`, 'g'))];
  if (objects.length !== 1) return null;
  let inner = objects[0][1];
  for (const [name, value] of Object.entries(members)) {
    const pattern = new RegExp(`("${name}"\\s*:\\s*)"[^"]*"`, 'g');
    const found = (inner.match(pattern) || []).length;
    if (found === 1) { inner = inner.replace(pattern, `$1"${value}"`); continue; }
    if (found !== 0 || Object.hasOwn(held || {}, name)) return null;
    const trimmed = inner.replace(/\s+$/, '');
    const line = /(\r?\n)([ \t]+)"/.exec(inner);
    const member = line ? `,${line[1]}${line[2]}"${name}": "${value}"` : `${trimmed.trim() ? ',' : ''} "${name}": "${value}"`;
    inner = `${trimmed}${member}${inner.slice(trimmed.length)}`;
  }
  const start = objects[0].index + objects[0][0].length - 1 - objects[0][1].length;
  return `${text.slice(0, start)}${inner}${text.slice(start + objects[0][1].length)}`;
}

function sectionAdd(text, section, members) {
  const close = text.lastIndexOf('}');
  const body = text.slice(0, close).replace(/\s+$/, '');
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /\n([ \t]+)"/.exec(body)?.[1];
  const listed = (colon) => Object.entries(members).map(([name, value]) => `"${name}"${colon}"${value}"`).join(colon === ':' ? ',' : ', ');
  if (!(close > 0 && body.length && !body.endsWith('{'))) return null;
  return indent === undefined
    ? `${body},"${section}":{${listed(':')}}${text.slice(body.length)}`
    : `${body},${newline}${indent}"${section}": { ${listed(': ')} }${text.slice(body.length)}`;
}

// A switch member's value in a version 2 binding as its readers take it: no merge_train means on
// (mergedSwitches), and the Dependabot members take policyOf's defaults (off, owner).
// The failure this prevents: a file already in step through a missing key got an update pull request
// that changed nothing, and its repository read "not ready" (G2 M1 on PR 1730).
function switchValue(binding, section, name) {
  if (section === 'task_prs' && name === 'merge_train') return trainSwitchOf(binding) || 'on';
  if (section === 'dependency_updates' && (name === 'auto_merge' || name === 'github_actions')) return policyOf(binding)[name];
  return binding?.[section]?.[name];
}

// Whether the binding already has every value in `changes` in effect.
function holdsSwitchChanges(binding, changes) {
  return Object.entries(changes || {}).every(([section, members]) => Object.entries(members).every(([name, value]) => switchValue(binding, section, name) === value));
}

// Whether merge trains run here. Only a fresh, enabled, version 2 binding turns them on, and there
// no key means on; every other state (disabled, undecided, stale, unreadable) means off.
function mergeTrain(root, options = {}) {
  const off = { on: false, fresh: false, source: 'binding' };
  if (!root) return { ...off, reason: 'repository-required' };
  try {
    const identity = readIdentity(root);
    if (!identity.valid) return { ...off, reason: 'repository-invalid' };
    const now = typeof options.now === 'function' ? options.now() : new Date();
    const judged = judgeMerged(bindingCache.readBindingCache(identity, userStateDirectory(options)), identity, now);
    if (judged.status !== 'enabled' || judged.binding.schema !== 'toolkit.programme-binding.v2' || judged.fresh !== true) return { ...off, reason: 'fresh-enabled-binding-required' };
    if (mergedSwitches(judged.binding).train === 'off') return { ...off, fresh: true, reason: 'repository-off' };
    return { on: true, fresh: true, source: 'binding', reason: trainSwitchOf(judged.binding) ? 'repository-on' : 'default-on' };
  } catch { return { ...off, reason: 'binding-unreadable' }; }
}

// Shown once a governed repository's merged binding sets no switch yet (the upgrade): a line, not a hold.
const TASK_SWITCH_UPGRADE_LINE = 'Task auto-merge is off here until you set it; say refresh governance.';

// Older Toolkit copies reject a binding key they do not know, so a binding carrying task_prs reads as
// invalid (governance ERROR) on them. Every switch proposal says so, with this copy's version. It states
// the effect only: the owner cannot easily check every computer and cloud copy (owner UAT, 28 November
// 2026), so it never hands them that check; toolkitCopiesLine says which copies Toolkit could read.
const TOOLKIT_VERSION_FILE = Object.freeze(['repo', 'contracts', 'toolkit-local-bridge', 'version.json']);
function toolkitRelease(toolkitRoot = path.resolve(__dirname, '..', '..')) {
  let version = null;
  try { version = JSON.parse(fs.readFileSync(path.join(toolkitRoot, ...TOOLKIT_VERSION_FILE), 'utf8')).version; } catch { version = null; }
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : null;
}
function taskSwitchVersionLine(toolkitRoot = path.resolve(__dirname, '..', '..')) {
  const version = toolkitRelease(toolkitRoot);
  return `Toolkit copies older than ${version ? `Toolkit ${version}` : 'this Toolkit release'} read this switch as invalid and show governance ERROR for this repository until they update.`;
}

// The Toolkit copies this computer holds, as the release identity check read them against `version`
// (toolkit-release-identity.cjs: { copies: [{ label, state, detail }] }), or null when they could not be
// read. Copies on other computers and in cloud sessions are out of reach from here, and the line says so.
function toolkitCopiesLine(result, version) {
  const beyond = 'Toolkit cannot read the copies on other computers or in cloud sessions.';
  if (!version || !result || !Array.isArray(result.copies)) return `Toolkit could not read its copies on this computer. ${beyond}`;
  const words = result.copies.filter(copy => copy.state !== 'absent').map(copy => copy.state === 'delivered' ? `${copy.label} ${copy.detail}`
    : copy.state === 'not-delivered' ? `${copy.label} ${String(copy.detail).split(',')[0]} (older than ${version})`
      : `${copy.label} (could not be read: ${copy.detail})`);
  return `${words.length ? `Toolkit copies on this computer: ${words.join('; ')}.` : 'Toolkit found no copy of itself to read on this computer.'} ${beyond}`;
}

// The app-local answers older Toolkit versions saved. They grant nothing; this removes them, but
// only once the repository's own switch is merged and read back fresh, so a computer never has no
// switch at all. Returns the names removed (none when the switch is not yet read back).
const LEGACY_TASK_ANSWERS = Object.freeze(HOSTS.map(host => `task-auto-merge.${host}.v1.json`));
function retireLegacyTaskAnswers(root, options = {}) {
  if (!taskAutoMerge(root, options).answered) return [];
  const folder = userStateDirectory(options);
  const removed = [];
  for (const name of LEGACY_TASK_ANSWERS) {
    for (const file of [name, `${name}.lock`]) {
      try {
        const stat = fs.lstatSync(path.join(folder, file));
        if (!stat.isFile() && !stat.isSymbolicLink()) continue;
        fs.unlinkSync(path.join(folder, file));
        if (file === name) removed.push(name);
      } catch { /* absent, or not removable: it grants nothing either way */ }
    }
  }
  return removed;
}

// Whether this computer still holds an app-local answer from an older Toolkit version.
function legacyTaskAnswersPresent(options = {}) {
  try {
    const folder = userStateDirectory(options);
    return LEGACY_TASK_ANSWERS.some(name => fs.existsSync(path.join(folder, name)));
  } catch { return false; }
}

// The dependency policy of a parsed binding: { auto_merge, github_actions }. Missing keys take the
// safe defaults: auto-merge off and GitHub Actions updates kept for the owner. A binding's
// deprecated `paid_security` key is accepted and ignored when it is "off" or "on"; any other value
// makes the binding invalid.
function policyOf(binding) {
  const updates = binding && typeof binding.dependency_updates === 'object' && binding.dependency_updates ? binding.dependency_updates : {};
  return {
    auto_merge: updates.auto_merge === 'patch-minor' ? 'patch-minor' : 'off',
    github_actions: updates.github_actions === 'auto-merge' ? 'auto-merge' : 'owner',
  };
}

// The policy of binding `text` as committed on the default branch (read from GitHub by the caller,
// since this module never runs git or gh). Only a merged binding is the owner's answer: a working
// tree any agent can edit is not. { valid, policy, required_checks, problems }; an invalid binding
// has the safe defaults and no required checks.
function committedBindingPolicy(text, identity) {
  let parsed;
  try { parsed = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return { valid: false, policy: policyOf(null), required_checks: null, problems: ['not valid JSON'] }; }
  const problems = bindingProblems(parsed, identity);
  return problems.length ? { valid: false, policy: policyOf(null), required_checks: null, problems }
    : { valid: true, policy: policyOf(parsed), required_checks: Array.isArray(parsed.required_checks) ? [...parsed.required_checks] : [], problems: [] };
}

// The policy the working-tree binding asks for, or null when it is missing or invalid. Shown only
// to say what still has to be merged; it never turns anything on.
function workingBindingPolicy(root) {
  try {
    const bytes = readSmallFile(path.join(root, ...BINDING_FILE), BINDING_READ_LIMIT, 'BINDING_TOO_LARGE');
    if (!bytes) return null;
    const result = committedBindingPolicy(bytes.toString('utf8'), readIdentity(root));
    return result.valid ? result.policy : null;
  } catch { return null; }
}

function readMaterials(root, identity) {
  let legacyBinding = false;
  try { legacyBinding = fs.lstatSync(path.join(root, ...LEGACY_BINDING_FILE)).isFile(); } catch { legacyBinding = false; }
  return { governed_block: readGovernedBlock(root), binding: readBinding(root, identity), legacy_binding_file: legacyBinding };
}

// The key a git repository without a usable origin is known by on this computer: its real path.
function localRepositoryId(root) {
  let real = root;
  try { real = fs.realpathSync.native(root); } catch { real = path.resolve(root); }
  return `path:${crypto.createHash('sha256').update(process.platform === 'win32' ? real.toLowerCase() : real).digest('hex')}`;
}

// ---- evidence stores and scratch clones -------------------------------------------------------

const SCRATCH_FOLDER = '.tmp';
const SCRATCH_IGNORE_LINES = Object.freeze(['.tmp', '.tmp/', '/.tmp', '/.tmp/']);
const GITIGNORE_READ_LIMIT = 1024 * 1024;
// Exact evidence-store relationships in validated cached bindings, as lowercase owner/name values.
// Only valid, enabled bindings with a github store count, and a damaged cache file is skipped.
function evidenceStoreRepositories(options = {}, now = new Date()) {
  const stores = new Set();
  for (const { identity, entry } of bindingCache.readAllBindingCaches(userStateDirectory(options))) {
    const judged = judgeMerged(entry, identity, now);
    if (judged.status !== 'enabled' || !judged.binding.store || judged.binding.store.kind !== 'github') continue;
    stores.add(judged.binding.store.repository.toLowerCase());
  }
  return Object.freeze({ stores });
}

// The cached merged bindings with governance on, sorted by repository. Only a hint: this computer may
// not know every governed repository.
function enabledBindings(options = {}, now = new Date()) {
  const found = [];
  for (const { identity, entry } of bindingCache.readAllBindingCaches(userStateDirectory(options))) {
    const judged = judgeMerged(entry, identity, now);
    if (judged.status === 'enabled') found.push(judged.binding);
  }
  return found.sort((a, b) => String(a.repository).localeCompare(String(b.repository)));
}

// The repositories ("owner/name") whose cached merged binding has governance on, sorted. Only a hint
// for the governance App removal steps; this computer may not know every governed repository.
function enabledRepositories(options = {}, now = new Date()) {
  return enabledBindings(options, now).map(binding => binding.repository);
}

// A name or shared owner supplies no exemption.
function evidenceStoreOf(identity, scan) {
  const slug = remoteSlug(identity && identity.remote);
  if (!slug || !scan) return null;
  const lower = slug.toLowerCase();
  if (scan.stores.has(lower)) return 'evidence-store';
  return null;
}

// Whether the parent repository's root .gitignore ignores the top-level scratch folder, by an exact
// line (no git check-ignore).
function ignoresScratch(parentRoot) {
  let bytes;
  try { bytes = readSmallFile(path.join(parentRoot, '.gitignore'), GITIGNORE_READ_LIMIT, 'GITIGNORE_TOO_LARGE'); } catch { return false; }
  if (!bytes) return false;
  return bytes.toString('utf8').replace(/^﻿/, '').split(/\r?\n/).some(line => SCRATCH_IGNORE_LINES.includes(line.trim()));
}

// The git root of the repository that holds `root` in its ignored top-level `.tmp/` folder, or null.
function scratchParentOf(root) {
  const parent = findGitRootQuietly(path.dirname(root));
  if (!parent) return null;
  const inside = path.relative(parent, root).split(path.sep);
  return inside.length >= 2 && inside[0] === SCRATCH_FOLDER && ignoresScratch(parent) ? parent : null;
}

// ---- derivation -------------------------------------------------------------------------------

function result(fields) {
  const state = fields.state;
  const complete = state === 'ENABLED' && fields.materials_complete === true;
  const effectsHold = state === 'ERROR' || state === 'UNAVAILABLE' || state === 'UNDECIDED' || (complete && fields.merged_fresh !== true);
  // The canonical slug stays local to the advisory; serialised status and diagnostics stay unchanged.
  return Object.freeze(Object.defineProperty({
    schema: SCHEMA,
    state,
    rule: fields.rule,
    reason: fields.reason,
    materials_complete: state === 'ENABLED' ? complete : null,
    governed_rules_bind: complete,
    // Gate admission, finality and governed writes (programme records): only on a fresh read of
    // the merged binding (A4). Routine work follows governed_rules_bind.
    programme_records_bind: complete && !effectsHold,
    governed_effects_hold: effectsHold,
    repository_id: fields.repository_id || null,
    root: fields.root || null,
    materials: fields.materials ? Object.freeze({
      governed_block: fields.materials.governed_block.present === true,
      governed_block_legacy: fields.materials.governed_block.legacy === true,
      binding: fields.merged_binding_valid === true,
      binding_present: fields.materials.binding.present === true,
      binding_problems: Object.freeze([...(fields.materials.binding.problems || [])]),
      legacy_binding_file: fields.materials.legacy_binding_file === true,
    }) : null,
    merged: fields.merged ? Object.freeze({ ...fields.merged }) : null,
    notes: Object.freeze([...(fields.notes || [])]),
    error_code: fields.error_code || null,
    host: fields.host || null,
    folder: fields.folder || null,
  }, 'repository', { value: fields.repository || null }));
}

// What the cached default-branch binding says: { status: 'none' | 'unknown' | 'invalid' | 'foreign'
// | 'enabled' | 'disabled', version, problems, foreign_repository, commit, default_branch, fetched_at,
// fresh }. commit and default_branch are origin's default branch head that read fetched. A later
// refresh's failure (`refresh_error`) leaves a read under 24 hours old fresh when it is transient
// (toolkit-governance-binding.cjs transientRefreshError): `refresh_failed` names it as a note. Any
// other failure, one this copy does not know included, makes the read `unavailable`, never fresh.
function judgeMerged(entry, identity, now) {
  if (!entry) return { status: 'unknown', fresh: false };
  const refreshError = typeof entry.refresh_error === 'string' && entry.refresh_error ? entry.refresh_error : null;
  const transient = refreshError !== null && bindingCache.transientRefreshError(refreshError);
  const unavailable = Boolean(entry.refresh_error) && !transient;
  const base = { commit: entry.commit, default_branch: entry.default_branch || null, fetched_at: entry.fetched_at, fresh: !unavailable && bindingCache.isFresh(entry, now), unavailable, refresh_error: refreshError, refresh_failed: transient };
  if (entry.status === 'absent') return { ...base, status: 'none' };
  if (typeof entry.text !== 'string') return { ...base, status: 'invalid', problems: [entry.problem || 'unreadable'] };
  let parsed;
  try { parsed = JSON.parse(entry.text.replace(/^﻿/, '')); } catch { return { ...base, status: 'invalid', problems: ['not valid JSON'] }; }
  let valid;
  try { valid = programmeState.validateBinding(parsed); } catch (error) {
    const errors = error && error.details && Array.isArray(error.details.errors) ? error.details.errors.map(String) : ['binding is invalid'];
    return { ...base, status: 'invalid', problems: errors };
  }
  const slug = remoteSlug(identity.remote);
  if (!slug || slug.toLowerCase() !== valid.repository.toLowerCase()) return { ...base, status: 'foreign', foreign_repository: valid.repository };
  // A binding that asks for a newer Toolkit cannot be used by this copy: it may rely on rules only the
  // newer copy delivers. The running version is read only when the binding asks.
  if (valid.min_toolkit) {
    const version = require('./toolkit-version.cjs');
    const running = version.readToolkitVersion();
    if (version.compareVersions(valid.min_toolkit, running) > 0) {
      return { ...base, status: 'invalid', min_toolkit: valid.min_toolkit, problems: [`this repository needs Toolkit ${valid.min_toolkit} or later; this copy is ${running}`] };
    }
  }
  return { ...base, status: programmeState.bindingEnabled(valid) ? 'enabled' : 'disabled', version: valid.schema === BINDING_SCHEMA ? 1 : 2, binding: valid };
}

// Why programme records, gate admission and finality hold in an ENABLED repository, as words for a
// refusal: the last read failed in a way that leaves it untrusted (naming the cause), or it is over
// 24 hours old or missing. Never "over 24 hours ago" for a read minutes old.
function recordsHeldText(state) {
  if (state && Array.isArray(state.notes) && state.notes.includes('could-not-check-governance')) {
    return `the last read of the binding merged on the default branch failed (${bindingCache.refreshCause(state.merged?.refresh_error || null)}), so it is not trusted until a later read succeeds`;
  }
  return 'the binding merged on the default branch was last read over 24 hours ago or not at all';
}

// The note for a read that still stands after a later refresh failed in a transient way
// ('last-refresh-failed'): the cause (`code` when the caller's own read failed, else the recorded one),
// and the age of the read that stands. One sentence, for the session-start line and status alike.
function lastRefreshFailedText(state, now = new Date(), code = null) {
  const age = Math.max(0, now.getTime() - Date.parse(state?.merged?.fetched_at || ''));
  const minutes = Math.floor(age / 60000);
  const ageText = !Number.isFinite(age) ? 'its age not recorded' : minutes < 1 ? 'under a minute old' : minutes < 120 ? `${minutes} minute${minutes === 1 ? '' : 's'} old` : `${Math.floor(minutes / 60)} hours old`;
  return `A later read of GitHub failed (${bindingCache.refreshCause(code || state?.merged?.refresh_error || null)}); the last good read of the merged binding (${ageText}) stands, so governance applies as read, and it is read again next time.`;
}

class GovernanceState {
  #readIdentity; #readMaterials; #readMerged; #readStores; #now;

  // Readers are injectable so the derivation can be tested on its own; the defaults read the
  // real repository, the real user-state files and this computer's cache of the merged binding.
  constructor({ identityReader = readIdentity, materialsReader = readMaterials, mergedReader = null, storeReader = null, registryOptions = {}, now = () => new Date() } = {}) {
    this.#readIdentity = identityReader;
    this.#readMaterials = materialsReader;
    this.#readMerged = mergedReader || (identity => bindingCache.readBindingCache(identity, userStateDirectory(registryOptions)));
    this.#readStores = storeReader || (() => evidenceStoreRepositories(registryOptions, now()));
    this.#now = now;
  }

  // The pure rule table over already-read inputs. `merged` is judgeMerged's view of the
  // default-branch binding (read only for a github.com repository).
  // `store` is evidenceStoreOf's answer and `scratch` whether the repository is a clone of another
  // repository in a decided repository's ignored `.tmp/` folder (both read only for github.com).
  // `declined` reads this clone's own "no" and runs only where the table would otherwise say UNDECIDED.
  static derive({ identity, materials, merged = { status: 'unknown', fresh: false }, store = null, scratch = false, declined = () => false }) {
    const base = { root: identity.root, repository_id: identity.repository_id, repository: remoteSlug(identity.remote), materials };
    // Git cannot read this checkout (a damaged config or HEAD): governance cannot be read, which is an
    // ERROR that holds governed effects, never "no origin" (DISABLED, R8).
    if (identity.valid === false && UNREADABLE_REPOSITORY.includes(identity.reason)) return result({ ...base, state: 'ERROR', rule: 'E1', reason: identity.reason });
    const notGitHub = notGitHubOf(identity);
    if (notGitHub) {
      const fields = { ...base, host: notGitHub.host, reason: notGitHub.reason };
      return result({ ...fields, state: 'DISABLED', rule: 'R8' });
    }
    const view = { status: merged.status, min_toolkit: merged.min_toolkit || null, version: merged.version || null, commit: merged.commit || null, default_branch: merged.default_branch || null, fetched_at: merged.fetched_at || null, fresh: merged.fresh === true, foreign_repository: merged.foreign_repository || null, problems: merged.problems || [], refresh_error: merged.refresh_error || null, refresh_failed: merged.refresh_failed === true };
    const withMerged = { ...base, merged: view, merged_fresh: view.fresh };
    // The repository's merged binding decides, on every computer (A1, A3).
    if (merged.status === 'invalid') return result({ ...withMerged, state: 'ERROR', rule: 'M0', reason: merged.min_toolkit ? 'toolkit-too-old' : 'merged-binding-invalid' });
    if (merged.status === 'disabled') return result({ ...withMerged, state: 'DISABLED', rule: 'M2', reason: 'repository-disabled',
      notes: merged.unavailable ? ['could-not-check-governance'] : !view.fresh ? ['merged-binding-stale'] : view.refresh_failed ? ['last-refresh-failed'] : [] });
    if (merged.status === 'enabled') {
      const notes = [];
      if (merged.version === 1) notes.push('binding-v2-migration-offered');
      if (merged.unavailable) notes.push('could-not-check-governance');
      else if (!view.fresh) notes.push('merged-binding-stale');
      else if (view.refresh_failed) notes.push('last-refresh-failed');
      return result({ ...withMerged, state: 'ENABLED', rule: 'M1', reason: 'repository-enabled', materials_complete: true, merged_binding_valid: true, notes });
    }
    // Exact evidence relationships and scratch clones need no governance question.
    if (store || scratch) {
      const notes = [];
      return store
        ? result({ ...withMerged, state: 'DISABLED', rule: 'S1', reason: store, notes })
        : result({ ...withMerged, state: 'DISABLED', rule: 'R1s', reason: 'scratch-clone', notes });
    }
    const notes = [];
    if (merged.status === 'foreign') notes.push('binding-belongs-to-other-repository');
    if (materials.binding.present === true) notes.push('pending-binding-merge');
    if (merged.status === 'unknown' || !view.fresh) return result({ ...withMerged, state: 'UNAVAILABLE', rule: 'U1', reason: 'governance-unavailable', notes: [...notes, 'could-not-check-governance'] });
    if (declined()) return result({ ...withMerged, state: 'DISABLED', rule: 'L1', reason: 'declined-in-this-clone', notes });
    return result({ ...withMerged, state: 'UNDECIDED', rule: 'R7', reason: 'no-decision', notes });
  }

  evaluate(cwd, depth = 0) {
    let identity;
    try {
      identity = this.#readIdentity(cwd);
    } catch (error) {
      // Unreadable identity supplies no authority and does not stop ordinary work.
      return result({ state: 'UNAVAILABLE', rule: 'ERROR', reason: 'identity-unreadable', error_code: codeOf(error), root: findGitRootQuietly(cwd) });
    }
    if (!identity.root) {
      return result({ state: 'DISABLED', rule: 'R1', reason: 'no-git', folder: path.resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd()) });
    }
    if (!identity.valid) {
      // No usable origin: the repository is known on this computer by its path, and never by a remote.
      const local = { ...identity, repository_id: localRepositoryId(identity.root), legacy_repository_ids: [] };
      return GovernanceState.derive({ identity: local, materials: EMPTY_MATERIALS });
    }
    // GitHub-only decisions, materials and binding caches cannot affect an unsupported host.
    if (notGitHubOf(identity)) return GovernanceState.derive({ identity, materials: EMPTY_MATERIALS });
    let materials;
    try { materials = this.#readMaterials(identity.root, identity); }
    catch { materials = EMPTY_MATERIALS; } // Instruction damage never erases a repository decision.
    let store = null;
    let scratch = false;
    let entry = null;
    try { entry = this.#readMerged(identity); } catch { entry = null; }
    const merged = judgeMerged(entry, identity, this.#now());
    if (!['invalid', 'disabled', 'enabled'].includes(merged.status)) {
      try { store = evidenceStoreOf(identity, this.#readStores()); } catch { store = null; }
      if (!store) scratch = this.#scratchClone(identity, depth);
    }
    return GovernanceState.derive({ identity, materials, merged, store, scratch, declined: () => declinedInThisClone(identity) });
  }

  // Whether `identity` is a clone of a different repository inside the ignored top-level `.tmp/`
  // folder of a repository whose own state is decided (ENABLED or DISABLED). A worktree of the
  // parent itself has the parent's identity and keeps the parent's state.
  #scratchClone(identity, depth) {
    if (depth >= SCRATCH_DEPTH_LIMIT) return false;
    const parent = scratchParentOf(identity.root);
    if (!parent) return false;
    const outer = this.evaluate(parent, depth + 1);
    return ['ENABLED', 'DISABLED'].includes(outer.state) && outer.repository_id !== identity.repository_id;
  }
}

// How many enclosing repositories a scratch-clone check reads at most.
const SCRATCH_DEPTH_LIMIT = 4;

const EMPTY_MATERIALS = Object.freeze({ governed_block: Object.freeze({ present: false }), binding: Object.freeze({ present: false, valid: false, problems: [] }), legacy_binding_file: false });

// { host, reason } when the repository is not a github.com repository, else null. reason is
// 'origin-missing', 'origin-ambiguous', 'origin-unsupported' or 'other-host'.
function notGitHubOf(identity) {
  if (identity.valid === false) return { host: null, reason: identity.reason || 'origin-missing' };
  const host = identity.remote && typeof identity.remote.host === 'string' ? identity.remote.host.toLowerCase() : TRACKING_HOST;
  return trackingHost(host) ? null : { host, reason: 'other-host' };
}

function codeOf(error) {
  return error && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'UNEXPECTED';
}

function findGitRootQuietly(cwd) {
  try { return findGitRoot(typeof cwd === 'string' && cwd ? cwd : process.cwd()); } catch { return null; }
}

// The single exported entry point other lanes consume (hooks, setup, conformance, catalogue, R6).
// The command a person types to run the governance CLI, from the managed Toolkit checkout when there
// is one (managedScript). There is no `toolkit` executable, so messages show the real path.
function governanceCommand(subcommand) {
  return `node ${quotedPath(managedScript('toolkit-governance.cjs'))} ${subcommand}`;
}

function governanceState(cwd, options = {}) {
  return new GovernanceState({ registryOptions: options }).evaluate(cwd);
}

// Refreshes this computer's cache of the merged binding for the repository at cwd (`toolkit
// governance status`, session start, or a prompt after a known proposal closes). Never throws; returns
// { refreshed, error } (with { refused_key, refused_more } for a refused shell Git setting), and for
// a read made now also the repository root, the default branch and the
// commit just fetched for it (the session-start catch-up, toolkit-repo-catchup.cjs, moves to that
// commit). Nothing to refresh outside a github.com repository.
// With TOOLKIT_GOVERNANCE_OFFLINE=1 (set for test runs), or for a test registry, nothing reads the
// network unless a git runner is passed in: the last read stays, so governed effects hold once it is
// over 24 hours old.
function refreshMergedBinding(cwd, options = {}, { runGit, timeout, deadline, now, environment = process.env } = {}) {
  if (!runGit && (environment.TOOLKIT_GOVERNANCE_OFFLINE === '1' || options.testOnly === true)) return { refreshed: false, error: 'offline' };
  try {
    const identity = readIdentity(cwd);
    if (identity.root && UNREADABLE_REPOSITORY.includes(identity.reason)) return { refreshed: false, error: identity.reason };
    if (!identity.root || !identity.valid || notGitHubOf(identity)) return { refreshed: false, error: 'not-applicable' };
    const outcome = bindingCache.refreshBindingCache(identity, userStateDirectory(options), { runGit, timeout, deadline, now, environment });
    if (!outcome.refreshed) return { refreshed: false, error: outcome.error, ...(outcome.refused_key ? { refused_key: outcome.refused_key, refused_more: outcome.refused_more } : {}) };
    return { refreshed: true, error: null, root: identity.root, default_branch: outcome.entry.default_branch, commit: outcome.entry.commit };
  } catch (error) { return { refreshed: false, error: codeOf(error) }; }
}

const RULES_TEXT = Object.freeze({
  ENABLED: 'Global rules and coding gates, plus GitHub governance: programme records, decision traces and evidence custody.',
  UNAVAILABLE: "Couldn't check governance. Continue with global rules and coding gates; no governance effects or standing task auto-merge until it can be checked.",
  ERROR: 'Global rules and coding gates. The binding merged on the default branch cannot be used, so governed records, gate admission and finality hold until a pull request fixes it.',
  REPOSITORY_UNREADABLE: 'Global rules and coding gates. Git cannot read this repository here, so governance cannot be read: governed records, gate admission and finality hold until git can read it. Never treat this as ENABLED or as DISABLED.',
  DISABLED: 'Global rules and coding gates, without GitHub governance. Any governed block in AGENTS.md is an old copy and is not followed.',
  UNDECIDED: `GitHub governance is not decided yet, so it counts as off: work continues under the global rules, without governance effects or standing task auto-merge, and nothing waits on the answer, and Toolkit asks once per session. An account that can write decides by answering yes, no or later when Toolkit asks, or by saying toolkit governance and following its steps.`,
});
// The step for a repository git cannot read (rule E1), wherever a command names it.
const UNREADABLE_STEP = "`git status` names what it cannot read; restore that file from a good copy (a backup, or a fresh clone's).";

// The lines toolkit governance status prints for a state (toolkit-governance.cjs).
function stateLabel(state) {
  return state.state.replace(/_/g, ' ');
}

function stateLines(state) {
  if (state.rule === 'E1') return ['State: ERROR', `Rules: ${RULES_TEXT.REPOSITORY_UNREADABLE}`, `Problem: ${unreadableRepositoryText(state.reason)} (${state.reason}). ${UNREADABLE_STEP}`, ...(state.root ? [`Repository: ${state.root}`] : [])];
  if (state.state === 'ERROR') return ['State: ERROR', `Rules: ${RULES_TEXT.ERROR}`, `Problem: ${(state.merged && state.merged.problems.join(', ')) || 'unreadable'}`, ...(state.root ? [`Repository: ${state.root}`] : [])];
  const key = state.state;
  const lines = [`State: ${stateLabel(state)}`, `Rules: ${RULES_TEXT[key]}`];
  if (state.root) lines.push(`Repository: ${state.root}`);
  if (state.rule === 'R1') lines.push(`Folder: ${state.folder} (not a git repository, so DISABLED automatically).`);
  if (state.rule === 'M1') lines.push('Decided by the programme binding merged on the default branch, so no computer asks.');
  if (state.rule === 'M2') lines.push('The programme binding merged on the default branch sets governance to disabled; only an owner-merged pull request turns it back on.');
  if (state.rule === 'S1') lines.push('An evidence store named by an exact programme binding: agent-managed, never governed and never asked about.');
  if (state.rule === 'R1s') lines.push("A scratch clone in another repository's ignored .tmp folder: never governed and never asked about.");
  if (state.rule === 'L1') lines.push('Off: you said no in this copy of the repository (nothing committed). Say toolkit governance to set it up.');
  for (const note of state.notes || []) if (NOTE_TEXT[note]) lines.push(NOTE_TEXT[note](state));
  if (state.rule === 'R8') lines.push(`DISABLED automatically, not on github.com: ${state.host ? `this repository is on ${state.host}` : state.reason === 'origin-ambiguous' ? 'there is more than one origin remote' : 'there is no github.com origin remote'}. Toolkit asks about GitHub governance if the repository moves to github.com.`);
  return lines;
}

const NOTE_TEXT = Object.freeze({
  'could-not-check-governance': () => "Couldn't check governance. Ordinary work continues without governance effects or standing task auto-merge until it can be checked.",
  'binding-v2-migration-offered': () => 'The merged binding is version 1; the next setup pull request moves it to version 2.',
  'last-refresh-failed': state => lastRefreshFailedText(state),
  'merged-binding-stale': () => 'The last read of the merged binding is over 24 hours old, so governed records, gate admission and finality hold until it is read again online.',
  'binding-belongs-to-other-repository': state => `The default branch's binding belongs to ${state.merged.foreign_repository}, so it does not apply here.`,
  'pending-binding-merge': () => 'Pending: the working tree has a programme binding; merge it on the default branch to apply it.',
});

module.exports = Object.freeze({
  stateLabel,
  stateLines,
  UNREADABLE_STEP,
  SCHEMA,
  STATES,
  TRACKING_HOST,
  localRepositoryId,
  evidenceStoreRepositories,
  enabledBindings,
  enabledRepositories,
  evidenceStoreOf,
  GOVERNED_BLOCK,
  LEGACY_GOVERNED_BLOCK,
  BINDING_FILE: BINDING_FILE.join('/'),
  BINDING_SCHEMA,
  GovernanceState,
  GovernanceStateError,
  governanceState,
  refreshMergedBinding,
  judgeMerged,
  recordsHeldText,
  lastRefreshFailedText,
  mergedBinding,
  mergedBindingRead,
  governanceCommand,
  isGitHubHost: trackingHost,
  readIdentity,
  readMaterials,
  readGovernedBlock,
  bindingStoreRepository,
  workingBindingStoreRepository,
  bindingRequiredChecks,
  taskAutoMerge,
  mergeTrain,
  mergedSwitches,
  autoMergeChanges,
  withSwitchChanges,
  switchChangesText,
  holdsSwitchChanges,
  trainSwitchOf,
  taskSwitchOf,
  retireLegacyTaskAnswers,
  legacyTaskAnswersPresent,
  LEGACY_TASK_ANSWERS,
  TASK_SWITCH_UPGRADE_LINE,
  taskSwitchVersionLine,
  toolkitRelease,
  toolkitCopiesLine,
  HOSTS,
  normaliseHost,
  committedBindingPolicy,
  workingBindingPolicy,
  userStateDirectory,
  bindingProblems,
  configValues,
  placedConfig,
  listedConfig,
  UNREADABLE_REPOSITORY,
  unreadableRepositoryText,
  findGitRoot,
  remoteSlug,
  localNoPath,
  writeLocalNo,
  LOCAL_NO_LINE,
  forgetLocalNo,
  LOCAL_NO_SCHEMA,
});
