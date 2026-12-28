#!/usr/bin/env node
'use strict';

// Toolkit's own check of the installed Claude Code result. Setup runs it last; the installed
// session-start hook runs it after its maintenance. It gives one result:
//   passed            what Toolkit installed is current and in use
//   restart-required  this run changed the install; the next Claude Code session confirms it
//   action-required   something needs a person; `actions` lists the steps in plain words
// A check that could not be completed is action-required, never passed.
//
// Checks: the Claude Code plugin (setup only; from the setup verifier's summary), the update
// record in the Toolkit hub, the retired Toolkit helper files (removed when Toolkit wrote them), the
// global rules (refreshed when stale), the Toolkit-owned Claude Code depth setting against the selected topology, and,
// once toolkit env is in use, its store and connected MCP entries (by key name only).
// Notices that block nothing: an older saved Projects controller skill, and an older Toolkit copy
// from the user's claude.ai account in the Claude desktop app (read only; claude.ai alone updates it).
// At session start only: Toolkit's skill copies in Antigravity, refreshed from the managed checkout
// once the user chose them in setup (reported only when changed or failed), and Toolkit's records of the
// skills it copied (reported only when one does not read).
// It never reports Codex's Toolkit state: Codex reports that in its own setup and checks.
//
// Usage (session-start hook): node repo/scripts/toolkit-install-health.cjs --session-start [--hub <path>]
// Prints the result as JSON. Exit 0 when the check ran, 1 when it could not run.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { samePath } = require('./toolkit-canonical-path.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
const { RetiredHelperPresets, describe: describeHelperPresets } = require('./toolkit-helper-preset-retirement.cjs');
const { GlobalRules, describeResult: describeGlobalRules } = require('./toolkit-global-rules.cjs');
const { ClaudeSubagentDepthSetting, SETTING: DEPTH_SETTING, STATES: DEPTH } = require('./toolkit-claude-subagent-depth.cjs');
const { ToolkitEnv } = require('./toolkit-env.cjs');
const { accountCopyBehind, claudeAccountPluginFolders, claudeAccountToolkitVersion } = require('./toolkit-claude-account-copy.cjs');
const { skillCard, defaultSyncedDir } = require('./toolkit-projects-skill-card.cjs');
const { addSessionRefreshChecks, AntigravitySessionRefresh, refreshLock } = require('./toolkit-antigravity-project-skills.cjs');
const { InstallChecks } = require('./toolkit-update-report-causes.cjs');
const { hideInData, hideSecrets } = require('./toolkit-secret-words.cjs');

const STATUS = Object.freeze({ PASSED: 'passed', RESTART: 'restart-required', ACTION: 'action-required' });
const RECORDED_SOURCES = Object.freeze(['claude-plugin', 'repo']);
const DEFAULT_RETENTION_DAYS = 7;

function compareVersions(left, right) {
  const a = String(left).split('.').map(Number), b = String(right).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? 1 : -1;
  return 0;
}

function readJsonIfExists(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  return JSON.parse(text.replace(/^﻿/, ''));
}

function slash(value) { return String(value || '').replace(/\\/g, '/'); }

const PROJECTS_SKILL_REL = path.join('repo', 'contracts', 'claude-projects', 'web-controller-projects', 'SKILL.md');
// The claude.ai skill card refuses a SKILL.md body over 48 KB; the exact cut is not published, so the
// stricter 48,000-byte reading is used. The body is the text after the frontmatter.
const SKILL_CARD_LIMIT = 48000;
const skillBody = (buffer) => buffer.toString('utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');

class ToolkitInstallHealthCheck {
  #toolkitRoot; #expectedVersion; #hubPath; #helpers; #globalRules; #depth; #env; #syncedSkillsDir; #accountPluginFolders; #antigravity;

  // envHealth: an object with health() (see toolkit-env.cjs), or null to skip that check.
  // syncedSkillsDir: where Claude Code keeps skills synced from claude.ai, or null to skip the Projects skill check.
  // accountPluginFolders: the Claude desktop app's account-plugin folders, or null to skip that check.
  // antigravitySkills: an AntigravitySessionRefresh (session start only), or null to skip it.
  constructor({ toolkitRoot, expectedVersion, hubPath, helperPresets, globalRules, depthSetting, envHealth = null, syncedSkillsDir = null, accountPluginFolders = null, antigravitySkills = null }) {
    this.#toolkitRoot = path.resolve(toolkitRoot);
    this.#expectedVersion = expectedVersion;
    this.#hubPath = hubPath;
    this.#helpers = helperPresets;
    this.#globalRules = globalRules;
    this.#depth = depthSetting;
    this.#env = envHealth;
    this.#syncedSkillsDir = syncedSkillsDir;
    this.#accountPluginFolders = accountPluginFolders;
    this.#antigravity = antigravitySkills;
  }

  // The checks the installed session-start hook runs, wired to the real files.
  static forSessionStart({ environment = process.env, toolkitRoot = path.resolve(__dirname, '..', '..'), hubPath } = {}) {
    const hub = path.resolve(hubPath || path.join(os.homedir(), '.ai-agent-toolkit', 'current'));
    const state = readJsonIfExists(path.join(hub, 'state.json')) || {};
    const retentionDays = Number.isInteger(state.update_report_retention_days) && state.update_report_retention_days > 0
      ? state.update_report_retention_days : DEFAULT_RETENTION_DAYS;
    const manifest = readJsonIfExists(path.join(toolkitRoot, '.claude-plugin', 'plugin.json')) || {};
    return new ToolkitInstallHealthCheck({
      toolkitRoot,
      expectedVersion: manifest.version,
      hubPath: hub,
      helperPresets: RetiredHelperPresets.forApp('claude-code', { environment }),
      globalRules: new GlobalRules({ environment, toolkitRoot, harnesses: ['claude-code'], retentionDays, respectRemoval: true }),
      depthSetting: new ClaudeSubagentDepthSetting({ environment }),
      envHealth: ToolkitEnv.forUser({ environment }),
      syncedSkillsDir: defaultSyncedDir(environment),
      accountPluginFolders: claudeAccountPluginFolders(environment),
      antigravitySkills: new AntigravitySessionRefresh({ checkout: state.repo_path,
        homeDir: (process.platform === 'win32' ? environment.USERPROFILE : environment.HOME) || os.homedir(),
        lock: refreshLock(() => require('./toolkit-local-bridge.cjs')) }),
    });
  }

  // Shown only when a copy of the Projects controller skill is synced from claude.ai (the user runs a
  // Claude Project as controller). A copy whose text differs from Toolkit's (toolkit-projects-skill-card.cjs:
  // the Version line, line endings and trailing whitespace are not text) is reported with Toolkit's
  // SKILL.md, its size and sha256, which the setup agent offers as a skill card the owner saves; it blocks
  // nothing, and a Version-only difference needs no card. The coordinator reads the copy pulled from the
  // repo, never the account copy, so no case asks the owner to upload by hand: a body too large for a card
  // gets no offer, and an account copy with its own reference files keeps them (a card replaces SKILL.md only).
  #projectsSkillCheck() {
    if (!this.#syncedSkillsDir) return null;
    const source = path.join(this.#toolkitRoot, PROJECTS_SKILL_REL);
    let body;
    try { body = fs.readFileSync(source); } catch { return null; }
    const result = skillCard(this.#syncedSkillsDir, body.toString('utf8'));
    // No saved copy, an unreadable synced folder or copy, or no Version line in Toolkit's own copy: nothing to show.
    if (result.state === 'not-seen' && (!result.reason || !result.main)) return null;
    const label = 'Claude Projects controller skill';
    const repoCopy = 'the coordinator reads the copy pulled from the repo, nothing to do.';
    if (result.state === 'not-seen') return this.#check('projects-skill', label, STATUS.PASSED, `Your saved copy could not be compared (${result.reason}); ${repoCopy}`);
    if (result.state === 'current') {
      return this.#check('projects-skill', label, STATUS.PASSED, result.saved === result.main ? `Your saved copy is current (${result.main}).`
        : `Your saved copy matches Toolkit's text (saved ${result.saved}, Toolkit ${result.main}); no card needed.`);
    }
    const behind = `Your saved copy is ${result.saved}; Toolkit has ${result.main} with changed text.`;
    const copies = result.copies;
    const cardBytes = Buffer.byteLength(skillBody(body));
    if (cardBytes >= SKILL_CARD_LIMIT) {
      return this.#check('projects-skill', label, STATUS.PASSED, `${behind} Too large for a skill card (${cardBytes} bytes); ${repoCopy}`);
    }
    // The size and sha256 let the setup agent confirm it passes the file it read, unchanged.
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');
    const ownReference = copies.some((file) => this.#referenceFilesDiffer(path.dirname(file), path.dirname(source)))
      ? ' Your copy has its own reference files: the card replaces SKILL.md only, so they stay as they are.' : '';
    return this.#check('projects-skill', label, STATUS.PASSED,
      `${behind} Skill card: offer ${slash(source)} (${body.length} bytes, sha256 ${sha256}) as a skill update card to save.${ownReference} Where this session has no \`propose_skills\` tool, the card can't be offered here and nothing needs asking: the Projects daily check-in offers it, and the coordinator reads the copy pulled from the repo.`);
  }

  // Whether an account copy holds a reference/*.md file that is not byte-equal to Toolkit's. A folder
  // that cannot be read counts as differing, so the notice says those files stay as they are.
  #referenceFilesDiffer(copyDir, sourceDir) {
    const referenceDir = path.join(copyDir, 'reference');
    let names;
    try { names = fs.readdirSync(referenceDir).filter((name) => name.endsWith('.md')); }
    catch (error) { return error.code !== 'ENOENT'; }
    return names.some((name) => {
      const ours = path.join(sourceDir, 'reference', name);
      return !fs.existsSync(ours) || !fs.readFileSync(ours).equals(fs.readFileSync(path.join(referenceDir, name)));
    });
  }

  // Shown only when the Claude desktop app holds a Toolkit copy from the user's claude.ai account.
  // The app runs that copy, and claude.ai alone updates it (from the Toolkit repository's main), so an
  // older copy is reported with the fix; Toolkit never changes it, and it blocks nothing.
  #accountPluginCheck() {
    if (!this.#accountPluginFolders?.length || !/^\d+\.\d+\.\d+$/.test(this.#expectedVersion || '')) return null;
    const account = claudeAccountToolkitVersion(this.#accountPluginFolders);
    if (!account) return null;
    const label = 'Claude app account copy';
    if (compareVersions(account, this.#expectedVersion) >= 0) return this.#check('account-plugin', label, STATUS.PASSED, `Your claude.ai account copy of Toolkit is current (${account}).`);
    return this.#check('account-plugin', label, STATUS.PASSED, accountCopyBehind(account, this.#expectedVersion));
  }

  #check(id, label, status, summary, action = '') {
    return { id, label, status, summary, ...(action ? { action } : {}) };
  }

  // plugin: { installed, current, running_copy, updated_this_run, registered_version,
  // registration_current, registration_action, previous_registration? } from setup. The registration is the
  // app's install record for the plugin; a stale one does not stop the hooks (the app runs the managed
  // checkout), but it is never reported as current: a registration still stale after setup is
  // action-required, naming the fix the app's adapter gives. updated_this_run means this run
  // changed the copy the app runs, so only it asks for a new session; a registration update alone does not.
  #plugin(plugin) {
    const label = 'Claude Code plugin';
    if (plugin.installed !== true || plugin.current !== true) {
      return this.#check('plugin', label, STATUS.ACTION, `Toolkit ${this.#expectedVersion} is not installed, enabled and current in Claude Code, so its hooks are not enforced.`,
        'Run `setup toolkit` and choose to install or refresh the Claude Code plugin.');
    }
    if (!samePath(plugin.running_copy, this.#toolkitRoot)) {
      return this.#check('plugin', label, STATUS.ACTION, 'Claude Code does not run Toolkit from the managed checkout.',
        'Run `setup toolkit` and choose to install or refresh the Claude Code plugin.');
    }
    const registered = plugin.registered_version || 'unknown';
    if (plugin.registration_current === false) {
      return this.#check('plugin', label, STATUS.ACTION,
        `Toolkit ${this.#expectedVersion} runs from the managed checkout, but its registration still says ${registered} (stale).`,
        plugin.registration_action || 'Run `refresh toolkit`.');
    }
    const previous = plugin.previous_registration;
    const oldCopy = previous ? ` ${previous.orphaned === true
      ? `The old ${previous.version} copy in the plugin cache is marked orphaned; the app's own cleanup removes it.`
      : `The old ${previous.version} copy in the plugin cache is not marked orphaned; Toolkit leaves it in place.`}` : '';
    if (plugin.updated_this_run === true) {
      const replaced = previous ? ` Its registration is now ${registered} (was ${previous.version}).${oldCopy}` : '';
      return this.#check('plugin', label, STATUS.RESTART, `Toolkit ${this.#expectedVersion} was installed this run.${replaced}`,
        `Start a new Claude Code session, and close sessions opened before the update, so it loads Toolkit ${this.#expectedVersion}. After that, each session start rechecks the update record, the retired helper files, global rules and depth setting, and reports only a problem.`);
    }
    const registration = previous ? `its registration was updated this run from ${previous.version} to ${registered}.${oldCopy}` : `its registration is ${registered}.`;
    return this.#check('plugin', label, STATUS.PASSED, `Claude Code runs Toolkit ${this.#expectedVersion} from the managed checkout; ${registration}`);
  }

  // A recorded version newer than this install makes later session starts refuse to run.
  #updateRecord() {
    const label = 'Update record';
    let state;
    try { state = readJsonIfExists(path.join(this.#hubPath, 'state.json')); }
    catch { return { ...this.#check('update-record', label, STATUS.ACTION, 'The Toolkit update record could not be read.', 'Run `setup toolkit` to repair it.'), unread: true }; }
    const recorded = state?.bridge_versions_by_source || {};
    const newer = RECORDED_SOURCES.filter((source) => /^\d+\.\d+\.\d+$/.test(String(recorded[source] || ''))
      && compareVersions(recorded[source], this.#expectedVersion) > 0);
    if (!newer.length) return this.#check('update-record', label, STATUS.PASSED, `No recorded version is newer than ${this.#expectedVersion}.`);
    const script = slash(path.join(this.#toolkitRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'));
    const versions = newer.map((source) => `${source} ${recorded[source]}`).join(', ');
    return this.#check('update-record', label, STATUS.ACTION,
      `The update record holds a newer version (${versions}) than this install (${this.#expectedVersion}), so session starts refuse to update. A newer Toolkit copy, such as a test candidate, probably ran here.`,
      `If ${this.#expectedVersion} is the version you want, clear the record once with: ${newer.map((source) => `node ${quotedPath(script)} --sync-enabled --write --sync-source ${source} --force-downgrade`).join(' ; ')}. Otherwise run \`setup toolkit\` to install the newer version.`);
  }

  // The retired helper presets (toolkit-helper-preset-retirement.cjs): a refresh removes the copies
  // Toolkit wrote, after a backup; a user's own file under the same name and project copies are only
  // reported. Setup no longer installs them: agents set a subagent's route when they start it.
  #helperPresets(refresh, projectDirectories) {
    const label = 'Toolkit helpers';
    let result;
    try { result = refresh ? this.#helpers.retire() : this.#helpers.check(); }
    catch (error) {
      return this.#check('helpers', label, STATUS.ACTION, `The retired Toolkit helper files could not be removed: ${slash(error.message)}`, 'Run `setup toolkit` again.');
    }
    const projectCopies = projectDirectories.length ? this.#helpers.check({ projectDirectories }).project_copies : [];
    const summary = describeHelperPresets({ ...result, project_copies: projectCopies }).map((line) => line.replace(/^Claude Code: /, '')).join(' ');
    const unread = (result.kept || []).some(({ why }) => why === 'unreadable');
    if (result.status === 'pending') return this.#check('helpers', label, STATUS.ACTION, summary, 'Run `setup toolkit` to remove the retired Toolkit helper files.');
    if (result.status === 'removed') return { ...this.#check('helpers', label, STATUS.PASSED, summary), updated: true, unread };
    return { ...this.#check('helpers', label, STATUS.PASSED, summary), unread };
  }

  // The Toolkit global rules block in each harness's user-level file, refreshed when stale.
  #globalRulesCheck() {
    const label = 'Global rules';
    let result;
    try { result = this.#globalRules.refresh(); }
    catch (error) {
      return { ...this.#check('global-rules', label, STATUS.ACTION, `The Toolkit global rules could not be checked: ${error.message}`, 'Run `setup toolkit` again.'), kind: 'not-checked', unread: true };
    }
    const notes = describeGlobalRules(result).join(' ');
    if (result.status === 'held') return { ...this.#check('global-rules', label, STATUS.ACTION, `held: ${notes}`, notes), kind: result.held_kind || '' };
    // A write this run (created, added, refreshed or a hand edit restored) is recorded in the update report.
    if (result.status === 'updated') return { ...this.#check('global-rules', label, STATUS.PASSED, notes), updated: true, run: result.run_id || '' };
    return this.#check('global-rules', label, STATUS.PASSED, notes);
  }

  // Toolkit no longer sets Claude Code's subagent depth (#1466): setup removes the one-layer value Toolkit
  // recorded writing, and keeps a value the owner set. The check reports a leftover Toolkit value.
  // Toolkit's record of writing that value is a check of its own: while it does not read, whose value is there
  // stays unknown, and setup puts the record right.
  #depthChecks(found) {
    const depth = this.#depth.inspect();
    found.add('depth', this.#depthEntry(depth), { unread: depth.unread === true });
    found.add('depth-record', depth.record_trouble ? this.#check('depth-record', 'Record of the Claude Code depth setting', STATUS.ACTION,
      `${depth.record_trouble}.`, 'Run `setup toolkit`: it rebuilds a damaged record and keeps the damaged one as a backup. For a record that cannot be read, close the program that holds it, then start a new session.') : null);
  }

  #depthEntry(depth) {
    const label = 'Claude Code depth setting';
    if (depth.state === DEPTH.UNREADABLE) {
      return this.#check('depth', label, STATUS.ACTION, depth.detail, 'Fix the Claude Code user settings file, then run `setup toolkit` again.');
    }
    if (depth.state === DEPTH.TOOLKIT) {
      return this.#check('depth', label, STATUS.ACTION, `Toolkit's old ${DEPTH_SETTING}=${depth.value} is still in your Claude Code user settings; Toolkit no longer sets it.`,
        'Run `setup toolkit` to remove it; a value you set yourself is kept.');
    }
    if (depth.state === DEPTH.OWNER && depth.record_trouble) return this.#check('depth', label, STATUS.PASSED, `${DEPTH_SETTING}=${depth.value} is set; Toolkit cannot tell whether it wrote it.`);
    if (depth.state === DEPTH.OWNER) return this.#check('depth', label, STATUS.PASSED, `your own ${DEPTH_SETTING}=${depth.value} is kept; Toolkit does not change it.`);
    return this.#check('depth', label, STATUS.PASSED, "not set by Toolkit; Claude Code's own subagent limit applies.");
  }


  // Shown only once toolkit env is in use (or an entry still uses the old ~/.codex/.env helper).
  #envCheck(found) {
    const label = 'Toolkit env';
    let result;
    try { result = this.#env.health(); }
    catch { return found.add('env', this.#check('env', label, STATUS.ACTION, 'The Toolkit env store and connected entries could not be checked.', 'Run `toolkit env status` to see why.'), { unread: true }); }
    if (result.state === 'skipped') return found;
    const { unread } = result;
    if (result.state === 'not-set-up') return found.add('env', null, { unread });
    if (result.state === 'passed') return found.add('env', this.#check('env', label, STATUS.PASSED, result.summary), { unread });
    return found.add('env', this.#check('env', label, STATUS.ACTION, result.summary, result.actions.join(' ')));
  }

  // plugin: setup's plugin facts, or null at session start. topology: 'root-only' |
  // 'broader-native' | null (null skips the depth check).
  run({ plugin = null, topology = null, refreshHelpers = true, projectDirectories = [] } = {}) {
    const found = new InstallChecks();
    // A check that could not read what it checks says so (`unread`) and is not named among those that looked.
    const add = (id, { unread, ...entry }) => found.add(id, entry, { unread: unread === true });
    if (plugin) add('plugin', this.#plugin(plugin));
    add('update-record', this.#updateRecord());
    add('helpers', this.#helperPresets(refreshHelpers, projectDirectories));
    add('global-rules', this.#globalRulesCheck());
    if (topology === 'root-only' || topology === 'broader-native') this.#depthChecks(found);
    if (this.#env) this.#envCheck(found);
    found.add('projects-skill', this.#projectsSkillCheck());
    found.add('account-plugin', this.#accountPluginCheck());
    const refresh = this.#antigravity?.run();
    if (refresh) addSessionRefreshChecks(found, refresh);
    return { version: this.#expectedVersion, ...found.result() };
  }
}

// The topology the installed hook enforces, or null when no Claude profile was ever stored.
function storedClaudeTopology(options = {}) {
  const agentControl = require('./toolkit-agent-control.cjs');
  if (!fs.existsSync(agentControl.profilePath('claude-code', options))) return null;
  return agentControl.readProfile('claude-code', options).topology || null;
}

function main(argv = process.argv.slice(2)) {
  let hubPath = '';
  let sessionStart = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--session-start') sessionStart = true;
    else if (argv[i] === '--hub') hubPath = argv[++i] || '';
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!sessionStart) throw new Error('Usage: node repo/scripts/toolkit-install-health.cjs --session-start [--hub <path>]');
  const check = ToolkitInstallHealthCheck.forSessionStart({ hubPath });
  return check.run({ topology: storedClaudeTopology() });
}

if (require.main === module) {
  try { process.stdout.write(`${JSON.stringify(hideInData(main()))}\n`); }
  catch (error) { process.stderr.write(`${hideSecrets(error.message)}\n`); process.exitCode = 1; }
}

module.exports = Object.freeze({ ToolkitInstallHealthCheck, STATUS, storedClaudeTopology, main });
