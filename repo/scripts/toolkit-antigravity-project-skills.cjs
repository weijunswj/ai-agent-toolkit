#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CopiesRecordUnread, ManagedSkillCopies, copySummary } = require('./toolkit-skill-copies.cjs');
const { OfficialN8nSkills } = require('./toolkit-n8n-official-skills.cjs');
const { say } = require('./toolkit-secret-words.cjs');

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PORTABLE_SKILLS_RELATIVE_PATH = path.join('.agents', 'skills');
// Skills that only run Toolkit itself; the native plugins carry them, the portable copy does not.
// The toolkit class in repo/contracts/skill-publication.json is the record; this list and
// repo/docs/SKILL-SAFETY-MATRIX.md "Packaging" follow it (validate-toolkit.cjs checks both).
const INTERNAL_SKILLS = Object.freeze([
  'controller-bootstrap', 'github-program-reconciler', 'repository-agent-rules', 'toolkit-env', 'toolkit-playbooks', 'toolkit-setup'
]);

function parseArgs(argv = process.argv.slice(2)) {
  const args = { projectRoot: '', write: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--project-root') args.projectRoot = argv[++index] || '';
    else if (arg.startsWith('--project-root=')) args.projectRoot = arg.slice('--project-root='.length);
    else if (arg === '--write') args.write = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.help && !args.projectRoot) throw new Error('--project-root <absolute-path> is required');
  if (args.projectRoot && !path.isAbsolute(args.projectRoot)) throw new Error('--project-root must be an absolute path');
  return args;
}

function lstatIfExists(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function listPortableSkills(sourceSkillsRoot) {
  const rootInfo = lstatIfExists(sourceSkillsRoot);
  if (!rootInfo || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error('Toolkit source skills directory is unavailable');
  }
  const skills = [];
  for (const entry of fs.readdirSync(sourceSkillsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !SKILL_NAME_PATTERN.test(entry.name) || INTERNAL_SKILLS.includes(entry.name)) continue;
    const skillRoot = path.join(sourceSkillsRoot, entry.name);
    const manifest = lstatIfExists(path.join(skillRoot, 'SKILL.md'));
    if (!manifest) continue;
    if (manifest.isSymbolicLink() || !manifest.isFile()) throw new Error('Toolkit source skill manifest is not a regular file');
    const files = [];
    const visit = (directory, relativeDirectory = '') => {
      for (const child of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const fullPath = path.join(directory, child.name);
        const relativePath = path.join(relativeDirectory, child.name);
        const info = fs.lstatSync(fullPath);
        if (info.isSymbolicLink()) throw new Error('Toolkit source skill contains a symbolic link; refusing to copy it');
        if (info.isDirectory()) visit(fullPath, relativePath);
        else if (info.isFile()) files.push({ relativePath, content: fs.readFileSync(fullPath) });
      }
    };
    visit(skillRoot);
    skills.push({ name: entry.name, files });
  }
  if (!skills.length) throw new Error('Toolkit source contains no portable skills');
  return skills;
}

function inspectDirectory(projectRoot, relativePath, missingDirectories) {
  const fullPath = path.join(projectRoot, relativePath);
  const info = lstatIfExists(fullPath);
  if (!info) {
    missingDirectories.add(fullPath);
    return false;
  }
  if (info.isSymbolicLink()) throw new Error('Antigravity skills target cannot contain a symbolic link or junction');
  if (!info.isDirectory()) throw new Error('Antigravity skills target path is not a directory');
  return true;
}

function inspectProjectRoot(projectRoot) {
  if (!path.isAbsolute(projectRoot)) throw new Error('--project-root must be an absolute path');
  const info = lstatIfExists(projectRoot);
  if (!info) throw new Error('Project root does not exist');
  if (info.isSymbolicLink()) throw new Error('Project root cannot be a symbolic link or junction');
  if (!info.isDirectory()) throw new Error('Project root must be a directory');
  return path.resolve(projectRoot);
}

function collectCopyPlan(projectRoot, sourceSkillsRoot) {
  const root = inspectProjectRoot(projectRoot);
  const skills = listPortableSkills(sourceSkillsRoot);
  const missingDirectories = new Set();
  inspectDirectory(root, '.agents', missingDirectories);
  inspectDirectory(root, PORTABLE_SKILLS_RELATIVE_PATH, missingDirectories);
  const missingFiles = [];
  let sourceFileCount = 0;

  for (const skill of skills) {
    const skillRelativeRoot = path.join(PORTABLE_SKILLS_RELATIVE_PATH, skill.name);
    const skillRootExists = inspectDirectory(root, skillRelativeRoot, missingDirectories);
    for (const file of skill.files) {
      sourceFileCount += 1;
      const fileRelativePath = path.join(skillRelativeRoot, file.relativePath);
      const fullPath = path.join(root, fileRelativePath);
      let parentExists = skillRootExists;
      const components = file.relativePath.split(path.sep);
      for (let index = 0; index < components.length - 1; index += 1) {
        const parentRelative = path.join(skillRelativeRoot, ...components.slice(0, index + 1));
        const parentPath = path.join(root, parentRelative);
        const info = parentExists ? lstatIfExists(parentPath) : null;
        if (!info) {
          parentExists = false;
          missingDirectories.add(parentPath);
          continue;
        }
        if (info.isSymbolicLink()) throw new Error('Antigravity skills target cannot contain a symbolic link or junction');
        if (!info.isDirectory()) throw new Error('Antigravity skills target path is not a directory');
      }

      const info = parentExists ? lstatIfExists(fullPath) : null;
      if (!info) {
        missingFiles.push({ fullPath, relativePath: fileRelativePath, content: file.content });
        continue;
      }
      if (info.isSymbolicLink()) throw new Error('Antigravity skill file cannot be a symbolic link or junction');
      if (!info.isFile()) throw new Error('Antigravity skill target exists and is not a regular file');
      if (!fs.readFileSync(fullPath).equals(file.content)) {
        throw new Error(`Antigravity skill file already exists with different content; refusing to overwrite: ${fileRelativePath.split(path.sep).join('/')}`);
      }
    }
  }

  return {
    root,
    skills,
    sourceFileCount,
    missingDirectories: [...missingDirectories].sort((a, b) => a.length - b.length),
    missingFiles
  };
}

function ensureDirectory(directory) {
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (!error || error.code !== 'EEXIST') throw error;
  }
  const info = lstatIfExists(directory);
  if (!info || info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error('Antigravity skills target changed during copy; refusing to continue');
  }
}

// One portable-skill copy into a project. The plan is a read-only inspection taken
// at construction; apply() creates only missing directories and files, exclusively,
// and never overwrites existing content.
class PortableSkillCopyOperation {
  #plan; #write;
  constructor({ projectRoot, sourceSkillsRoot, write = false }) {
    this.#plan = collectCopyPlan(projectRoot, sourceSkillsRoot);
    this.#write = write;
    Object.freeze(this);
  }

  get target() { return PORTABLE_SKILLS_RELATIVE_PATH.split(path.sep).join('/'); }

  summary() {
    return { status: 'dry-run', target: this.target, skills: this.#plan.skills.length, files: this.#plan.sourceFileCount,
      files_to_copy: this.#plan.missingFiles.length, wrote: false };
  }

  #createFile(file) {
    let descriptor;
    try {
      descriptor = fs.openSync(file.fullPath, 'wx', 0o644);
      fs.writeFileSync(descriptor, file.content);
    } catch (error) {
      if (descriptor !== undefined) {
        try { fs.closeSync(descriptor); } catch { /* preserve the original error */ }
      }
      if (error && error.code === 'EEXIST') throw new Error('Antigravity skill target appeared during copy; refusing to overwrite');
      throw error;
    }
    fs.closeSync(descriptor);
    return file.relativePath.split(path.sep).join('/');
  }

  apply() {
    for (const directory of this.#plan.missingDirectories) ensureDirectory(directory);
    const copied = this.#plan.missingFiles.map(file => this.#createFile(file));
    return { status: copied.length ? 'copied' : 'already-current', target: this.target, skills: this.#plan.skills.length,
      files: this.#plan.sourceFileCount, files_copied: copied.length, wrote: copied.length > 0 };
  }

  run() { return this.#write ? this.apply() : this.summary(); }
}
// Toolkit's portable skills in Antigravity's global skills folder (~/.gemini/config/skills), copied and
// kept current by setup when the user chooses it. Toolkit records its copies in
// ~/.ai-agent-toolkit/antigravity-toolkit-skills.json and only updates or removes those.
class AntigravityGlobalSkills extends ManagedSkillCopies {
  #homeDir;
  constructor({ toolkitRoot, homeDir = os.homedir(), controlRoot } = {}) {
    const sourceRoot = path.join(toolkitRoot, 'skills');
    super({
      sourceRoot,
      ledgerPath: path.join(controlRoot || path.join(homeDir, '.ai-agent-toolkit'), 'antigravity-toolkit-skills.json'),
      ledgerSchema: 'ai-agent-toolkit.antigravity-toolkit-skills.v1',
      targets: () => [path.join(homeDir, '.gemini', 'config', 'skills')],
      include: (name) => SKILL_NAME_PATTERN.test(name) && !INTERNAL_SKILLS.includes(name) && fs.existsSync(path.join(sourceRoot, name, 'SKILL.md')),
    });
    this.#homeDir = homeDir;
  }

  // Antigravity is installed when its ~/.gemini folder exists. A folder that cannot be looked at throws.
  installed() { return Boolean(fs.statSync(path.join(this.#homeDir, '.gemini'), { throwIfNoEntry: false })); }
}

function globalCopySummary(result) { return copySummary(result).join('; ') || 'nothing to copy'; }

const REFRESH_SCHEMA = 'ai-agent-toolkit.antigravity-refresh.v1';
const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// A managed checkout has both; anything else is not a source to copy from.
const CHECKOUT_FILES = Object.freeze([['skills'], ['repo', 'contracts', 'toolkit-local-bridge', 'version.json']]);

// The commit a checkout has checked out, read from its git files without running git, so an unchanged
// checkout costs a session start two small reads. '' when it cannot be read, which counts as changed.
function checkoutCommit(root) {
  const read = (file) => fs.readFileSync(file, 'utf8').trim();
  try {
    let gitDir = path.join(root, '.git');
    if (fs.statSync(gitDir).isFile()) gitDir = path.resolve(root, /^gitdir:\s*(.+)$/m.exec(read(gitDir))[1].trim());
    const head = read(path.join(gitDir, 'HEAD'));
    if (COMMIT.test(head)) return head;
    const ref = /^ref:\s*(refs\/\S+)$/.exec(head)?.[1];
    if (!ref) return '';
    let common = gitDir;
    try { common = path.resolve(gitDir, read(path.join(gitDir, 'commondir'))); } catch { /* not a linked worktree */ }
    for (const dir of new Set([gitDir, common])) {
      try { const value = read(path.join(dir, ...ref.split('/'))); if (COMMIT.test(value)) return value; } catch { /* packed */ }
    }
    const value = read(path.join(common, 'packed-refs')).split(/\r?\n/).find((line) => line.endsWith(` ${ref}`))?.split(' ')[0] || '';
    return COMMIT.test(value) ? value : '';
  } catch { return ''; }
}

// The refresh lock: the bridge's update lock (its acquireLock and releaseLock), in a folder of its own. Two
// session starts after one update never interleave their copies, and the bridge's own lock (held around
// the install check) never blocks the refresh. A hook never waits: a held lock skips this run. The caller
// hands in a loader for the bridge's two functions (this module never requires the bridge, which requires
// it), so a start on an unchanged checkout never loads the bridge.
function refreshLock(loadBridge) {
  return (folder) => {
    const bridge = loadBridge();
    const lock = bridge.acquireLock(folder, { hook: true, syncSource: 'antigravity-refresh' });
    return { acquired: lock.acquired, unproved: lock.unproved, release: () => bridge.releaseLock(lock) };
  };
}

// The refresh lock's folder, beside the refresh stamp.
const refreshFolder = (homeDir) => path.join(homeDir, '.ai-agent-toolkit', 'antigravity-refresh');

// Setup's hold on the refresh lock: setup writes Toolkit's copies in Antigravity, and the official n8n
// skills record a refresh also writes, only while it holds the lock a session-start refresh takes, so the
// two never write at the same time. Setup is not a hook: it waits for a refresh to finish (a refresh holds
// the lock for well under a second), trying again every pollMs for up to waitMs; a lock still held then
// is reported by the caller and nothing is written. The lock is taken and released around each write,
// never nested, because the bridge treats a lock held by this same process as stale.
class SetupRefreshLock {
  #folder; #lock; #waitMs; #pollMs; #sleep; #now; #unproved;
  constructor({ homeDir = os.homedir(), lock, waitMs = 10000, pollMs = 100,
    sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), now = Date.now } = {}) {
    if (typeof lock !== 'function') throw new TypeError('SetupRefreshLock needs the refresh lock (refreshLock)');
    this.#folder = refreshFolder(homeDir);
    this.#lock = lock; this.#waitMs = waitMs; this.#pollMs = pollMs; this.#sleep = sleep; this.#now = now;
  }

  get waitSeconds() { return Math.ceil(this.#waitMs / 1000); }

  // Why the lock still held after the wait may not be a Toolkit run's at all, and what to do then.
  get unproved() { return this.#unproved; }

  // { held: true } when the lock stayed held for the whole wait (write never ran), else { held: false, value }.
  run(write) {
    const deadline = this.#now() + this.#waitMs;
    let lock = this.#lock(this.#folder);
    while (!lock.acquired && this.#now() < deadline) {
      this.#sleep(this.#pollMs);
      lock = this.#lock(this.#folder);
    }
    this.#unproved = lock.unproved;
    if (!lock.acquired) return { held: true };
    try { return { held: false, value: write() }; } finally { lock.release(); }
  }
}

// Session start keeps Toolkit's copies in Antigravity's global skills folder current once the user chose
// them in setup (the Antigravity ledger exists): the portable skills and the official n8n skills there,
// copied from the managed checkout, never from the copy that runs. The checkout's commit is stamped after
// each complete refresh, so a session start on an unchanged checkout stops before taking a lock or reading
// Antigravity's folder; a skipped or failed run leaves the stamp, so the next start tries again. Only
// Toolkit's recorded folders are written: hand copies and the apps' own folders stay as they are, and a
// copy edited by hand between Toolkit updates waits for the next update or setup.
// A record of Toolkit's copies that is there but does not read says nothing about them: its copies are left
// alone, nothing is stamped, and the next start tries again. Each record is read once before the lock, which
// every start does and names what is wrong with it, and again under the lock, because another start or setup may
// have changed it in between: copies that setup removed by then stay gone. Any read stops on a record that does
// not read.
// run() never throws: { status, copied, pruned, source, error, unread, records }, status one of not-opted-in,
// no-source, current, not-installed, busy, unread, updated, failed; `unread` also marks a refresh that could read
// only one of the two records. `records` holds one line for each record that does not read.
class AntigravitySessionRefresh {
  #checkout; #folder; #lock; #portable; #n8n;
  constructor({ checkout, homeDir = os.homedir(), lock } = {}) {
    const controlRoot = path.join(homeDir, '.ai-agent-toolkit');
    this.#checkout = typeof checkout === 'string' && path.isAbsolute(checkout) ? checkout : '';
    this.#folder = refreshFolder(homeDir);
    this.#lock = lock;
    this.#portable = new AntigravityGlobalSkills({ toolkitRoot: this.#checkout, homeDir, controlRoot });
    this.#n8n = OfficialN8nSkills.antigravityOnly({ toolkitRoot: this.#checkout, homeDir, controlRoot });
  }

  #stamped() {
    try {
      const stamp = JSON.parse(fs.readFileSync(path.join(this.#folder, 'source.json'), 'utf8'));
      return stamp?.schema === REFRESH_SCHEMA && typeof stamp.source_commit === 'string' ? stamp.source_commit : '';
    } catch { return ''; }
  }

  #stamp(commit) {
    const file = path.join(this.#folder, 'source.json');
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ schema: REFRESH_SCHEMA, source_commit: commit }, null, 2)}\n`, { flag: 'wx' });
    fs.renameSync(temp, file);
  }

  // What reading an owner's record gives, or null when the record does not read, which `records` then names.
  #reading(owner, records, read) {
    try { return read(); }
    catch (error) {
      if (!(error instanceof CopiesRecordUnread)) throw error;
      records.set(owner, `${owner === this.#portable ? 'Toolkit skills in Antigravity' : 'official n8n skills'}: ${error.message}`);
      return null;
    }
  }

  #refresh(records) {
    const result = (status, extra = {}) => ({ status, copied: 0, pruned: 0, ...extra });
    const [portable] = [this.#portable, this.#n8n].map((owner) => this.#reading(owner, records, () => owner.hasCopies()));
    if (portable === null) return result('unread');
    if (!portable) return result('not-opted-in');
    if (!this.#checkout || !CHECKOUT_FILES.every((parts) => fs.existsSync(path.join(this.#checkout, ...parts)))) return result('no-source');
    const commit = checkoutCommit(this.#checkout);
    if (commit && this.#stamped() === commit) return result('current');
    if (!this.#portable.installed()) return result('not-installed');
    const lock = this.#lock(this.#folder);
    if (!lock.acquired) return result('busy');
    try {
      const still = this.#reading(this.#portable, records, () => this.#portable.hasCopies());
      if (!still) return result(still === null ? 'unread' : 'not-opted-in');
      const tried = [this.#portable, this.#n8n].map((owner) => this.#reading(owner, records, () => owner.install()));
      const runs = tried.filter(Boolean);
      const unread = runs.length < tried.length;
      if (commit && !unread) this.#stamp(commit);
      const copied = runs.reduce((sum, run) => sum + run.copied.length, 0);
      const pruned = runs.reduce((sum, run) => sum + run.pruned.length, 0);
      return result(copied || pruned ? 'updated' : unread ? 'unread' : 'current', { copied, pruned, source: commit, ...(unread ? { unread } : {}) });
    } finally { lock.release(); }
  }

  run() {
    // A file-system error is named by its code only, so no private path reaches the report.
    const records = new Map();
    let result;
    try { result = this.#refresh(records); } catch (error) { result = { status: 'failed', copied: 0, pruned: 0, error: error?.code || error?.message || String(error) }; }
    return { ...result, records: [...records.values()] };
  }
}

// Whether a refresh found out how the copies stand. Another start's refresh in progress, a checkout that is no
// source to compare with, or a record of the copies that cannot be read, leaves that open.
const sessionRefreshLooked = (result) => !['busy', 'no-source', 'unread'].includes(result.status) && result.unread !== true;

// The session-start install checks a refresh answers, added to `found` (InstallChecks): how the copies stand, and
// whether Toolkit's records of them read. The records are looked at in every start, also when nothing is copied.
function addSessionRefreshChecks(found, result) {
  found.add('antigravity-skills', sessionRefreshCheck(result), { unread: !sessionRefreshLooked(result) });
  found.add('copy-records', copyRecordsCheck(result));
}

function copyRecordsCheck({ records = [] }) {
  if (!records.length) return null;
  return { id: 'copy-records', label: 'Records of copied skills', status: 'action-required',
    summary: `${records.join('; ')}. Toolkit leaves those copies as they are until its record reads again.`,
    action: 'Run `setup toolkit`: it rebuilds a damaged record and keeps the damaged one in `~/.ai-agent-toolkit/backups/damaged-records`. For a record that cannot be read, close the program that holds it, then start a new session.' };
}

// How the copies stand: only a change or a failure reports.
function sessionRefreshCheck(result) {
  const label = 'Antigravity skills';
  if (result?.status === 'updated') {
    const done = [result.copied ? `refreshed ${result.copied} of Toolkit's copies` : '',
      result.pruned ? `removed ${result.pruned} retired skill${result.pruned === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    return { id: 'antigravity-skills', label, status: 'passed', summary: `${done}. Start a new Antigravity session to load the changed skills.`,
      updated: true, run: result.source || '' };
  }
  if (result?.status !== 'failed') return null;
  const reason = /^E[A-Z]+$/.test(result.error) ? `file error ${result.error}` : result.error;
  return { id: 'antigravity-skills', label, status: 'action-required', summary: `could not refresh Toolkit's copies (${reason}); the next session start tries again.`,
    action: "Close Antigravity, then start a new session. If this keeps happening, run `setup toolkit` and keep Toolkit's skills in Antigravity." };
}

function copyPortableSkills({ projectRoot, sourceSkillsRoot, write = false }) {return new PortableSkillCopyOperation({projectRoot,sourceSkillsRoot,write}).run();}

function printHelp() {
  console.log([
    'Copy portable Toolkit skills into an Antigravity workspace.',
    'Dry-run is the default. --write copies only skill files into .agents/skills.',
    '',
    'Usage:',
    '  node repo/scripts/toolkit-antigravity-project-skills.cjs --project-root <absolute-path>',
    '  node repo/scripts/toolkit-antigravity-project-skills.cjs --project-root <absolute-path> --write'
  ].join('\n'));
}

function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return { status: 0 };
  }
  const sourceSkillsRoot = path.resolve(__dirname, '..', '..', 'skills');
  const result = copyPortableSkills({ ...args, sourceSkillsRoot });
  say.json(result);
  return { status: 0, result };
}

if (require.main === module) {
  try {
    process.exit(run().status || 0);
  } catch (error) {
    say.error(`FAIL: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { addSessionRefreshChecks, AntigravityGlobalSkills, AntigravitySessionRefresh, INTERNAL_SKILLS, SetupRefreshLock, checkoutCommit, copyPortableSkills, globalCopySummary, parseArgs, refreshLock, run, sessionRefreshCheck, sessionRefreshLooked };
