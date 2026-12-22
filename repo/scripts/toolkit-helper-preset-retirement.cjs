'use strict';

// Retires the two Toolkit helper presets, toolkit-g0-helper and toolkit-g1-helper, that setup used to
// write for Claude Code (<Claude config>/agents/*.md) and Codex (<Codex home>/agents/*.toml). Agents now
// set each subagent's model and effort when they start it, under the cost rule of the agent-cost-control
// skill, so the presets are no longer needed (owner decision on #1466) and a refresh removes the copies
// Toolkit installed.
//
// A file is removed only when it carries the marker Toolkit's generator wrote into it, and only after
// its exact bytes are copied to a timestamped backup folder and read back. A file without the marker
// (the user's own), one that cannot be read, one that is not a regular file, or one that changed after
// it was backed up is left in place and reported. Project copies (<project>/.claude/agents,
// <project>/.codex/agents) are reported, never touched. `remove toolkit` scans for the same markers, so a
// computer that never refreshed is cleaned there too. Remove this module at the next major version.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PRESETS = Object.freeze(['toolkit-g0-helper', 'toolkit-g1-helper']);
// The markers and file checks the retired generators used: a Claude definition held its marker in the
// body, a Codex agent file started with its marker line.
const CLAUDE_MARKER = '<!-- ai-agent-toolkit:generated claude-helper-agent v1 -->';
const CODEX_MARKER = '# ai-agent-toolkit:generated codex-helper-agent v1';
const APPS = Object.freeze({
  'claude-code': Object.freeze({ label: 'Claude Code', extension: '.md', marker: CLAUDE_MARKER, managed: text => text.includes(CLAUDE_MARKER) }),
  codex: Object.freeze({ label: 'Codex', extension: '.toml', marker: CODEX_MARKER, managed: text => text.startsWith(`${CODEX_MARKER}\n`) }),
});

function fail(code, message) { throw Object.assign(new Error(message || code), { code }); }

// The user's home as the given environment names it (USERPROFILE on Windows, HOME elsewhere, as
// os.homedir() reads them), so a caller that passes an isolated environment never reaches the process's
// own home; the process home only when the environment names none.
function homeOf(environment = process.env, platform = process.platform) {
  const named = platform === 'win32' ? environment.USERPROFILE || environment.HOME : environment.HOME || environment.USERPROFILE;
  return named || os.homedir();
}

// The Codex home Codex itself uses: CODEX_HOME, else ~/.codex.
function codexHome(environment = process.env, home = homeOf(environment)) { return environment.CODEX_HOME || path.join(home, '.codex'); }

// Where each app's presets were installed, and where their backups have always gone: Claude Code's
// under ~/.ai-agent-toolkit/backups, Codex's beside the Codex home's owning folder. Every folder comes
// from `environment` (and `home`, which defaults to the environment's own).
function locations(app, environment = process.env, home = homeOf(environment)) {
  if (app === 'claude-code') {
    const config = environment.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
    return { directory: path.join(config, 'agents'), backupRoot: path.join(home, '.ai-agent-toolkit', 'backups', 'claude-helper-agents') };
  }
  if (app === 'codex') {
    const codex = codexHome(environment, home);
    return { directory: path.join(codex, 'agents'), backupRoot: path.join(path.dirname(path.resolve(codex)), '.ai-agent-toolkit', 'backups', 'codex-helper-agents') };
  }
  return fail('HELPER_PRESETS_APP_UNKNOWN');
}

// Owns one app's user-level agents folder for the retirement: finds the presets Toolkit wrote, backs
// each up, removes it and reads back that it is gone.
class RetiredHelperPresets {
  #app; #spec; #directory; #backupRoot; #now;
  constructor({ app, directory, backupRoot, now = () => new Date() }) {
    if (!Object.hasOwn(APPS, app)) fail('HELPER_PRESETS_APP_UNKNOWN');
    if (typeof directory !== 'string' || !directory || typeof backupRoot !== 'string' || !backupRoot) fail('HELPER_PRESETS_FOLDER_REQUIRED');
    this.#app = app;
    this.#spec = APPS[app];
    this.#directory = path.resolve(directory);
    this.#backupRoot = path.resolve(backupRoot);
    this.#now = now;
  }

  static forApp(app, { environment = process.env, home = homeOf(environment), now } = {}) {
    return new RetiredHelperPresets({ app, ...locations(app, environment, home), now });
  }

  get app() { return this.#app; }

  // Read-only. `projectDirectories` are agents folders (such as <project>/.claude/agents) whose preset
  // copies are listed, never written.
  check({ projectDirectories = [] } = {}) {
    const found = this.#survey();
    const toolkit = found.filter(entry => entry.toolkit).map(entry => entry.file);
    return { app: this.#app, status: toolkit.length ? 'pending' : 'none', agents_dir: this.#directory, toolkit,
      kept: found.filter(entry => !entry.toolkit).map(({ file, why }) => ({ file, why })), project_copies: this.#projectCopies(projectDirectories) };
  }

  // Backs up every preset that carries Toolkit's marker, then removes it. Every backup is written and
  // read back before the first removal; a failure there removes nothing. A file that changed after its
  // backup is kept. Throws with the backup folder named when a removal does not take. Two runs may
  // overlap (several session starts right after an update): each gets its own backup folder, and a file
  // the other run removed first counts as removed, never as a failure.
  retire() {
    const found = this.#survey();
    const targets = found.filter(entry => entry.toolkit);
    const kept = found.filter(entry => !entry.toolkit).map(({ file, why }) => ({ file, why }));
    if (!targets.length) return { app: this.#app, status: 'none', agents_dir: this.#directory, backup_dir: null, removed: [], kept };
    let backupDir = null;
    try {
      fs.mkdirSync(this.#backupRoot, { recursive: true });
      // A unique folder per run, named for the time it started.
      backupDir = fs.mkdtempSync(path.join(this.#backupRoot, `${this.#now().toISOString().replace(/[:.]/g, '-')}-`));
      for (const { name, bytes } of targets) {
        const copy = path.join(backupDir, name);
        fs.writeFileSync(copy, bytes, { flag: 'wx' });
        if (!fs.readFileSync(copy).equals(bytes)) fail('HELPER_PRESETS_BACKUP_MISMATCH');
      }
    } catch (error) {
      fail('HELPER_PRESETS_BACKUP_FAILED', `The retired Toolkit helper files in ${this.#directory} could not be backed up (${error.code || error.message}), so none were removed.`);
    }
    const removed = [];
    for (const { file, bytes } of targets) {
      // Read again just before removal: a file that changed since its backup is no longer the one backed up.
      let now = null;
      try { now = fs.readFileSync(file); } catch { /* gone or unreadable: checked below */ }
      if (now === null) { if (!fs.existsSync(file)) removed.push(file); else kept.push({ file, why: 'unreadable' }); continue; }
      if (!now.equals(bytes)) { kept.push({ file, why: 'changed' }); continue; }
      try { fs.rmSync(file, { force: true }); } catch (error) {
        fail('HELPER_PRESETS_REMOVE_FAILED', `${file} could not be removed (${error.code || error.message}); its backup is in ${backupDir}.`);
      }
      if (fs.existsSync(file)) fail('HELPER_PRESETS_REMOVE_FAILED', `${file} is still there after its removal; its backup is in ${backupDir}.`);
      removed.push(file);
    }
    return { app: this.#app, status: removed.length ? 'removed' : 'none', agents_dir: this.#directory, backup_dir: backupDir, removed, kept };
  }

  // One entry per preset file present: Toolkit's (marker found, bytes kept for the backup) or not.
  #survey() {
    const entries = [];
    for (const preset of PRESETS) {
      const name = `${preset}${this.#spec.extension}`;
      const file = path.join(this.#directory, name);
      let stat;
      try { stat = fs.lstatSync(file); }
      catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes(error.code)) entries.push({ name, file, toolkit: false, why: 'unreadable' });
        continue;
      }
      if (!stat.isFile()) { entries.push({ name, file, toolkit: false, why: 'not-a-file' }); continue; }
      let bytes;
      try { bytes = fs.readFileSync(file); } catch { entries.push({ name, file, toolkit: false, why: 'unreadable' }); continue; }
      if (this.#spec.managed(bytes.toString('utf8'))) entries.push({ name, file, toolkit: true, bytes });
      else entries.push({ name, file, toolkit: false, why: 'not-toolkit' });
    }
    return entries;
  }

  #projectCopies(projectDirectories) {
    const copies = [];
    for (const directory of new Set(projectDirectories.map(item => path.resolve(item)))) {
      if (directory === this.#directory) continue;
      for (const preset of PRESETS) {
        const file = path.join(directory, `${preset}${this.#spec.extension}`);
        if (fs.existsSync(file)) copies.push(file);
      }
    }
    return copies;
  }
}

const slash = value => String(value).replace(/\\/g, '/');
const WHY = Object.freeze({ 'not-toolkit': 'not written by Toolkit', unreadable: 'could not be read', 'not-a-file': 'not a regular file', changed: 'changed while it was being removed' });

// Plain lines for setup and the install check: what was removed, and every file left in place with why.
function describe(result) {
  const app = APPS[result.app]?.label || result.app;
  const lines = [];
  if (result.status === 'removed') {
    lines.push(`${app}: removed the retired Toolkit helper file${result.removed.length === 1 ? '' : 's'} ${result.removed.map(file => path.basename(file)).join(' and ')} (backup: ${slash(result.backup_dir)}). Subagents now get their model and effort when they start (agent-cost-control skill).`);
  } else if (result.status === 'pending') {
    lines.push(`${app}: the retired Toolkit helper file${result.toolkit.length === 1 ? '' : 's'} ${result.toolkit.map(file => path.basename(file)).join(' and ')} ${result.toolkit.length === 1 ? 'is' : 'are'} still installed. Run setup toolkit to remove ${result.toolkit.length === 1 ? 'it' : 'them'}; a backup is kept.`);
  } else {
    lines.push(`${app}: no Toolkit helper files; none are needed, because each subagent's model and effort are set when it starts (agent-cost-control skill).`);
  }
  for (const { file, why } of result.kept || []) lines.push(`${app}: left ${slash(file)} in place (${WHY[why] || why}). Toolkit no longer uses it; remove it if nothing else does.`);
  for (const file of result.project_copies || []) lines.push(`${app}: the project copy ${slash(file)} is not used by Toolkit any more. Toolkit does not change project files; remove it if nothing else needs it.`);
  return lines;
}

module.exports = Object.freeze({ APPS, CLAUDE_MARKER, CODEX_MARKER, PRESETS, RetiredHelperPresets, codexHome, describe, homeOf, locations });
