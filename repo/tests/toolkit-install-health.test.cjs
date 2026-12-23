'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The install check never reports a check it could not complete as passed. Unit cases use
// stand-in helper-file and depth owners; the setup cases run setup.cjs against a temporary home,
// Claude config folder and fake setup repo.

const test = require('node:test');
const os = require('node:os');
const { ToolkitInstallHealthCheck, STATUS } = require('../scripts/toolkit-install-health.cjs');
const { accountCopyBehind, claudeAccountPluginFolders, claudeAccountToolkitVersion, claudeAppCopyLine } = require('../scripts/toolkit-claude-account-copy.cjs');
const { CLAUDE_MARKER } = require('../scripts/toolkit-helper-preset-retirement.cjs');
const {
  assert, fs, path, repoRoot, tmpRoot, isolatedHomeEnv, writeFile, run, runTestGit, createGitBackedSetupRepo, escapeRegExp,
} = require('./toolkit-setup-test-support.cjs');

const { canonicalPath } = require('../scripts/toolkit-canonical-path.cjs');
const { plantOldTaskRecord } = require('./support/old-task-record.cjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'plugin.json'), 'utf8')).version;

const CURRENT_GLOBAL_RULES = Object.freeze({ status: 'current', files: [], covered: [], backup_dir: null, detail: '' });
const NO_HELPER_FILES = Object.freeze({ retire: () => ({ app: 'claude-code', status: 'none', kept: [] }), check: () => ({ app: 'claude-code', status: 'none', toolkit: [], kept: [], project_copies: [] }) });
const fakeGlobalRules = (result = CURRENT_GLOBAL_RULES) => ({ refresh: () => { if (result instanceof Error) throw result; return result; } });

test('setup names the Claude app copy and points to the steps only when it is behind', () => {
  assert.equal(claudeAppCopyLine('', '9.9.1'), 'no claude.ai copy found on this PC');
  assert.equal(claudeAppCopyLine('9.9.1', '9.9.1'), 'claude.ai copy 9.9.1, which only claude.ai updates');
  assert.equal(claudeAppCopyLine('9.10.0', '9.9.1'), 'claude.ai copy 9.10.0, which only claude.ai updates');
  assert.equal(claudeAppCopyLine('9.8.0', '9.9.1'),
    'claude.ai copy 9.8.0, which only claude.ai updates; it is behind this PC, so follow the "Claude app account copy" steps under Install check');
  assert.equal(claudeAppCopyLine('9.8.0', 'unknown'), 'claude.ai copy 9.8.0, which only claude.ai updates');
});

function unit(t, { helpers = { app: 'claude-code', status: 'none', kept: [] }, projectCopies = [], depth = { state: 'claude-default' }, recorded = null, globalRules = CURRENT_GLOBAL_RULES } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-install-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hubPath = path.join(root, 'hub');
  if (recorded) writeFile(path.join(hubPath, 'state.json'), JSON.stringify({ bridge_versions_by_source: recorded }));
  const helperPresets = {
    retire: () => { if (helpers instanceof Error) throw helpers; return helpers; },
    check: () => ({ ...(helpers instanceof Error ? {} : helpers), project_copies: projectCopies }),
  };
  return new ToolkitInstallHealthCheck({ toolkitRoot: root, expectedVersion: VERSION, hubPath, helperPresets,
    globalRules: fakeGlobalRules(globalRules), depthSetting: { inspect: () => depth } });
}

test('the global rules check passes when current or updated, reports covered sections, and holds on broken markers', (t) => {
  const file = path.join(os.tmpdir(), 'CLAUDE.md');
  const updated = unit(t, { globalRules: { status: 'updated', backup_dir: os.tmpdir(), detail: '',
    files: [{ harness: 'claude-code', file, state: 'current', action: 'refreshed' }], covered: [{ file, title: 'Toolkit Controller Bootstrap' }] } })
    .run({ topology: 'root-only' });
  assert.equal(updated.status, STATUS.PASSED);
  assert.equal(byId(updated, 'global-rules').updated, true, 'a write this run goes into the update report');
  assert.match(byId(updated, 'global-rules').summary, /Claude Code \(.*CLAUDE\.md\): refreshed/);
  assert.match(byId(updated, 'global-rules').summary, /hand-written "Toolkit Controller Bootstrap" section .* Toolkit does not edit it/);
  const held = unit(t, { globalRules: { status: 'held', backup_dir: null, covered: [], detail: 'broken',
    files: [{ harness: 'claude-code', file, state: 'broken', detail: 'BEGIN GLOBAL-RULES without END', action: 'held' }] } }).run({ topology: 'root-only' });
  assert.equal(held.status, STATUS.ACTION);
  assert.match(held.actions.join(' '), /Toolkit markers are broken \(BEGIN GLOBAL-RULES without END\)/);
  const failed = unit(t, { globalRules: new Error('source missing') }).run({ topology: 'root-only' });
  assert.equal(failed.status, STATUS.ACTION);
  assert.match(byId(failed, 'global-rules').summary, /could not be checked: source missing/);
});

const plugin = (root, extra = {}) => ({ installed: true, current: true, running_copy: root, updated_this_run: false, ...extra });
const byId = (result, id) => result.checks.find((entry) => entry.id === id);

test('everything current passes with no actions', (t) => {
  const passed = unit(t).run({ topology: 'root-only' });
  assert.equal(passed.status, STATUS.PASSED);
  assert.deepEqual(passed.actions, []);
  assert.deepEqual(passed.checks.map((entry) => entry.id), ['update-record', 'helpers', 'global-rules', 'depth']);
});

test('the result names only the checks that looked: one that was skipped or busy is left out, a silent one is not', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-install-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const looked = (extra, options = { topology: 'root-only' }) => {
    const result = new ToolkitInstallHealthCheck({ toolkitRoot: root, expectedVersion: VERSION, hubPath: path.join(root, 'hub'), helperPresets: NO_HELPER_FILES,
      globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) }, ...extra }).run(options);
    return JSON.parse(JSON.stringify(result)).looked; // the session start reads it as printed JSON
  };
  const antigravity = (status) => ({ antigravitySkills: { run: () => ({ status }) } });
  const env = (state) => ({ envHealth: { health: () => ({ state, summary: '', actions: [] }) } });
  assert.ok(looked(antigravity('current')).includes('antigravity-skills'));
  for (const status of ['busy', 'no-source', 'unread']) assert.equal(looked(antigravity(status)).includes('antigravity-skills'), false, status);
  assert.ok(looked(env('not-set-up')).includes('env'));
  assert.equal(looked(env('skipped')).includes('env'), false);
  assert.ok(looked({}).includes('depth'));
  assert.equal(looked({}, {}).includes('depth'), false, 'no topology, no depth check');
  for (const id of ['install-check', 'update-record', 'helpers', 'global-rules']) assert.ok(looked({}).includes(id), id);
  assert.equal(looked({}).includes('plugin'), false, 'a session start has no plugin facts');
});

// #1546 row 95: a check that could not read what it checks counted as looked at, so it closed an open problem.
test('a check that could not read what it checks is not named as looked, whatever it reports', (t) => {
  const hubPath = path.join(tmpRoot(), 'hub');
  writeFile(path.join(hubPath, 'state.json'), 'not json');
  const run = ({ helpers = NO_HELPER_FILES, globalRules = fakeGlobalRules(), depth = {}, env = {}, hub = path.join(hubPath, 'none') } = {}) => JSON.parse(JSON.stringify(
    new ToolkitInstallHealthCheck({ toolkitRoot: repoRoot, expectedVersion: VERSION, hubPath: hub, helperPresets: helpers, globalRules,
      depthSetting: { inspect: () => ({ state: 'claude-default', ...depth }) }, envHealth: { health: () => { if (env instanceof Error) throw env; return { state: 'passed', summary: 'fine', actions: [], ...env }; } } })
      .run({ topology: 'root-only' })));
  const kept = (why) => ({ ...NO_HELPER_FILES, retire: () => ({ app: 'claude-code', status: 'none', kept: [{ name: 'a.md', file: 'a.md', why }] }) });
  for (const id of ['update-record', 'helpers', 'global-rules', 'depth', 'env']) assert.ok(run().looked.includes(id), id);
  assert.ok(run({ helpers: kept('edited') }).looked.includes('helpers'), 'a file the user keeps was read');
  for (const [id, options] of [
    ['update-record', { hub: hubPath }],
    ['helpers', { helpers: kept('unreadable') }],
    ['global-rules', { globalRules: fakeGlobalRules(new Error('EBUSY')) }],
    ['depth', { depth: { unread: true } }],
    ['env', { env: { unread: true } }],
    ['env', { env: new Error('locked') }],
    ['env', { env: { state: 'not-set-up', unread: true } }],
  ]) {
    const result = run(options);
    assert.equal(result.looked.includes(id), false, id);
    assert.equal(result.checks.some((entry) => 'unread' in entry), false, 'the mark is not part of a printed entry');
  }
});

test('the plugin check follows the setup facts and the copy Claude Code runs', (t) => {
  const check = unit(t);
  const toolkitRoot = path.dirname(path.join(os.tmpdir(), 'x')); // any folder other than the check root
  const elsewhere = check.run({ plugin: plugin(toolkitRoot), topology: 'root-only' });
  assert.equal(elsewhere.status, STATUS.ACTION);
  assert.match(byId(elsewhere, 'plugin').summary, /does not run Toolkit from the managed checkout/);
  const missing = check.run({ plugin: plugin('', { installed: false, current: false }) });
  assert.equal(missing.status, STATUS.ACTION);
  // Matrix row A10: a missing or disabled plugin (setup's verify fails, so installed is false) is not enforced.
  assert.match(byId(missing, 'plugin').summary, /is not installed, enabled and current in Claude Code, so its hooks are not enforced\./);
  assert.match(missing.actions[0], /Run `setup toolkit` and choose to install or refresh the Claude Code plugin/);
});

// The registered version (Claude Code's install record) is named beside the version that runs; a
// registration still stale after setup is action-required with both versions and the fix (owner answer 2A).
test('the plugin check names the registered version and says stale, never current, when it differs', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-install-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const check = new ToolkitInstallHealthCheck({ toolkitRoot: root, expectedVersion: VERSION, hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES, globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) } });

  const current = check.run({ plugin: plugin(root, { registered_version: VERSION, registration_current: true }), topology: 'root-only' });
  assert.equal(current.status, STATUS.PASSED);
  assert.equal(byId(current, 'plugin').summary, `Claude Code runs Toolkit ${VERSION} from the managed checkout; its registration is ${VERSION}.`);

  // The fix is the app adapter's: the update when none ran, a reinstall by hand after one left it unchanged.
  for (const action of ['Run `refresh toolkit`; if it stays stale, run `claude plugin update ai-agent-toolkit@ai-agent-toolkit-local --scope user`.',
    'Reinstall the plugin by hand: `claude plugin uninstall ai-agent-toolkit@ai-agent-toolkit-local --scope user --keep-data`, then `claude plugin install ai-agent-toolkit@ai-agent-toolkit-local --scope user`.']) {
    const stale = check.run({ plugin: plugin(root, { registered_version: '3.165.0', registration_current: false, registration_action: action }), topology: 'root-only' });
    assert.equal(stale.status, STATUS.ACTION);
    assert.equal(byId(stale, 'plugin').summary, `Toolkit ${VERSION} runs from the managed checkout, but its registration still says 3.165.0 (stale).`);
    assert.doesNotMatch(byId(stale, 'plugin').summary, /fresh|not enforced/);
    assert.equal(stale.actions[0], action);
  }

  // Updated this run: restart-required, naming the new registration and the old copy Claude Code marked for its own cleanup.
  const updated = check.run({ plugin: plugin(root, { registered_version: VERSION, registration_current: true, updated_this_run: true,
    previous_registration: { version: '3.165.0', install_path: path.join(root, 'cache', '3.165.0'), orphaned: true } }), topology: 'root-only' });
  assert.equal(updated.status, STATUS.RESTART);
  assert.match(byId(updated, 'plugin').summary, new RegExp(`Its registration is now ${escapeRegExp(VERSION)} \\(was 3\\.165\\.0\\)\\. The old 3\\.165\\.0 copy in the plugin cache is marked orphaned; the app's own cleanup removes it\\.`));
  const unmarked = check.run({ plugin: plugin(root, { registered_version: VERSION, registration_current: true, updated_this_run: true,
    previous_registration: { version: '3.165.0', install_path: path.join(root, 'cache', '3.165.0'), orphaned: false } }), topology: 'root-only' });
  assert.match(byId(unmarked, 'plugin').summary, /The old 3\.165\.0 copy in the plugin cache is not marked orphaned; Toolkit leaves it in place\./);
});

// A registration-only update (the copy Claude Code runs did not change) is named as such and asks for no
// new session: open sessions already run that copy.
test('a registration-only update is named as a registration update and asks for no restart', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-install-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const check = new ToolkitInstallHealthCheck({ toolkitRoot: root, expectedVersion: VERSION, hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES, globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) } });
  const result = check.run({ plugin: plugin(root, { registered_version: VERSION, registration_current: true, updated_this_run: false,
    previous_registration: { version: '3.165.0', install_path: path.join(root, 'cache', '3.165.0'), orphaned: true } }), topology: 'root-only' });
  const entry = byId(result, 'plugin');
  assert.equal(result.status, STATUS.PASSED);
  assert.equal(entry.status, STATUS.PASSED);
  assert.equal(entry.summary, `Claude Code runs Toolkit ${VERSION} from the managed checkout; its registration was updated this run from 3.165.0 to ${VERSION}. The old 3.165.0 copy in the plugin cache is marked orphaned; the app's own cleanup removes it.`);
  assert.doesNotMatch(entry.summary, /was installed this run/);
  assert.equal(entry.action, undefined);
  assert.notEqual(entry.updated, true, 'no new-session notice for a registration-only update');
  assert.deepEqual(result.actions, []);
});

test('a same-run install is restart-required, not passed and not action-required', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-install-health-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const check = new ToolkitInstallHealthCheck({ toolkitRoot: root, expectedVersion: VERSION, hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES, globalRules: fakeGlobalRules(),
    depthSetting: { inspect: () => ({ state: 'claude-default' }) } });
  const result = check.run({ plugin: plugin(root, { updated_this_run: true }), topology: 'root-only' });
  assert.equal(result.status, STATUS.RESTART);
  assert.match(result.actions[0], /Start a new Claude Code session, and close sessions opened before the update/);
});

test('a recorded version newer than the install is action-required with the one-time recovery', (t) => {
  const result = unit(t, { recorded: { 'claude-plugin': '99.0.0', 'codex-plugin': '99.0.0' } }).run();
  assert.equal(result.status, STATUS.ACTION);
  assert.match(byId(result, 'update-record').summary, /claude-plugin 99\.0\.0/);
  assert.doesNotMatch(byId(result, 'update-record').summary, /codex-plugin/, 'Codex keeps its own record');
  assert.match(result.actions[0], /--sync-source claude-plugin --force-downgrade/);
});

// The retired helper presets (#1466 S1): a refresh that removed them passes and asks for a new session,
// one still installed (a check that did not refresh) or a removal that failed is action-required, and a
// user's own file or a project copy is reported, never acted on.
test('retired helper files: removed passes, pending or failed is action-required, never passed', (t) => {
  const removed = unit(t, { helpers: { app: 'claude-code', status: 'removed', removed: ['/h/.claude/agents/toolkit-g0-helper.md', '/h/.claude/agents/toolkit-g1-helper.md'], backup_dir: 'B', kept: [] } }).run();
  assert.equal(removed.status, STATUS.PASSED);
  assert.equal(byId(removed, 'helpers').summary, 'removed the retired Toolkit helper files toolkit-g0-helper.md and toolkit-g1-helper.md (backup: B). Subagents now get their model and effort when they start (agent-cost-control skill).');
  assert.equal(byId(removed, 'helpers').updated, true, 'a removal asks for a new session, so open sessions stop loading the files');
  // Seen on a fresh computer (24 Nov 2026): a bare "not installed" read as passed with nothing to say why.
  assert.equal(byId(unit(t).run(), 'helpers').summary, "no Toolkit helper files; none are needed, because each subagent's model and effort are set when it starts (agent-cost-control skill).");
  const kept = byId(unit(t, { helpers: { app: 'claude-code', status: 'none', kept: [{ file: '/h/.claude/agents/toolkit-g1-helper.md', why: 'not-toolkit' }] }, projectCopies: ['/p/.claude/agents/toolkit-g0-helper.md'] })
    .run({ projectDirectories: ['/p/.claude/agents'] }), 'helpers');
  assert.equal(kept.status, STATUS.PASSED);
  assert.ok(kept.summary.includes('left /h/.claude/agents/toolkit-g1-helper.md in place (not written by Toolkit). Toolkit no longer uses it'), kept.summary);
  assert.ok(kept.summary.includes('the project copy /p/.claude/agents/toolkit-g0-helper.md is not used by Toolkit any more'), kept.summary);
  const pending = unit(t, { helpers: { app: 'claude-code', status: 'pending', toolkit: ['/h/.claude/agents/toolkit-g0-helper.md'], kept: [] } }).run({ refreshHelpers: false });
  assert.equal(pending.status, STATUS.ACTION);
  assert.equal(pending.actions[0], 'Run `setup toolkit` to remove the retired Toolkit helper files.');
  const failed = unit(t, { helpers: new Error('disk full') }).run();
  assert.equal(failed.status, STATUS.ACTION);
  assert.match(byId(failed, 'helpers').summary, /could not be removed: disk full/);
});

test('the depth check reports the old Toolkit value as an action, whatever the topology, and passes the other states', (t) => {
  const state = (depth, topology) => unit(t, { depth }).run({ topology });
  for (const topology of ['root-only', 'broader-native']) {
    assert.equal(state({ state: 'claude-default' }, topology).status, STATUS.PASSED, topology);
    assert.match(byId(state({ state: 'claude-default' }, topology), 'depth').summary, /not set by Toolkit; Claude Code's own subagent limit applies./);
    for (const value of ['1', '2']) {
      const owner = state({ state: 'owner-value', value }, topology);
      assert.equal(owner.status, STATUS.PASSED, `${topology} owner ${value}`);
      assert.equal(byId(owner, 'depth').summary, `your own CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=${value} is kept; Toolkit does not change it.`);
    }
    const old = state({ state: 'toolkit-one-layer', value: '1' }, topology);
    assert.equal(old.status, STATUS.ACTION, topology);
    assert.equal(byId(old, 'depth').summary, "Toolkit's old CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1 is still in your Claude Code user settings; Toolkit no longer sets it.");
    assert.equal(old.actions[0], 'Run `setup toolkit` to remove it; a value you set yourself is kept.');
    const unreadable = state({ state: 'unreadable', detail: 'The Claude Code user settings file is not valid JSON.' }, topology);
    assert.equal(unreadable.status, STATUS.ACTION, topology);
    assert.match(unreadable.actions[0], /Fix the Claude Code user settings file/);
  }
  assert.equal(byId(state({ state: 'claude-default' }, null), 'depth'), undefined, 'no topology, no depth check');
});

// ---- setup execution ----

function claudeSetup(root, setupRepo, origin, extra = [], env = {}) {
  return run(['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin, '--yes-recommended',
    '--claude-plugin-behavior', 'instructions', ...extra], { env: { ...isolatedHomeEnv(root), ...env }, timeout: 300000 });
}

test('setup reports a newer recorded Toolkit version as action required and exits non-zero', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  writeFile(path.join(root, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ bridge_versions_by_source: { 'claude-plugin': '99.0.0' } }));
  const result = claudeSetup(root, setupRepo, origin);
  assert.equal(result.status, 24, result.stderr || result.stdout);
  assert.match(result.stdout, /## Install check\nInstall check: action required\n/);
  assert.match(result.stdout, /Update record: The update record holds a newer version \(claude-plugin 99\.0\.0\)/);
  assert.match(result.stdout, /What to do:\n1\. If .+ is the version you want, clear the record once with: node ".+" --sync-enabled --write --sync-source claude-plugin --force-downgrade/);
});

test('the setup install check reads the update record in the hub that --hub names', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const hub = path.join(root, 'candidate-hub', 'current');
  writeFile(path.join(hub, 'state.json'), JSON.stringify({ bridge_versions_by_source: { 'claude-plugin': '99.0.0' } }));
  const result = claudeSetup(root, setupRepo, origin, ['--hub', hub]);
  assert.equal(result.status, 24, result.stderr || result.stdout);
  assert.match(result.stdout, /Update record: The update record holds a newer version \(claude-plugin 99\.0\.0\)/);
  assert.equal(fs.existsSync(path.join(root, '.ai-agent-toolkit', 'current', 'state.json')), false, 'the default hub is not read or written');
});

test('setup keeps an owner depth value and reports it as passed, never as action required', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  writeFile(path.join(root, '.claude', 'settings.json'), `${JSON.stringify({ env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' } })}
`);
  const result = claudeSetup(root, setupRepo, origin, ['--claude-topology', 'root-only']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Claude Code depth setting: your own CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=2 is kept; Toolkit does not change it./);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8')).env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH, '2', 'owner value kept');
});

test('setup removes the value Toolkit used to set, and reports it gone', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const settings = path.join(root, '.claude', 'settings.json');
  writeFile(settings, `${JSON.stringify({ model: 'opus', env: { OTHER: 'x', CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' } })}
`);
  const record = path.join(root, '.ai-agent-toolkit', 'agent-control', 'claude-subagent-depth.json');
  writeFile(record, `${JSON.stringify({ schema: 'ai-agent-toolkit.claude-subagent-depth.v2', entries: { [canonicalPath(settings)]: { settings_path: settings, value: '1', created_env: false, created_file: false } } })}
`);
  const result = claudeSetup(root, setupRepo, origin, ['--claude-topology', 'root-only']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Claude Code depth setting: not set by Toolkit; Claude Code's own subagent limit applies./);
  const after = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(after.env, { OTHER: 'x' }, 'only the Toolkit key is removed from env');
  assert.equal(after.model, 'opus');
  assert.equal(fs.existsSync(record), false, 'the ownership record is gone');
});

test('a clean Claude setup passes the install check and exits 0', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  // An old task record an earlier Toolkit left (owner decision of 8 Dec 2026): setup no longer reads it,
  // so its closing output has no Scheduled tasks line on any platform.
  plantOldTaskRecord(root);
  // Even with the Codex limit answer given, setup in Claude Code manages and reports only Claude Code;
  // Codex refreshes its own file and limit at its own session start.
  const result = claudeSetup(root, setupRepo, origin, ['--enable-codex-doc-limit']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.doesNotMatch(result.stdout, /Scheduled tasks:|old Toolkit task/);
  assert.match(result.stdout, /## Install check\nInstall check: passed\nClaude Code plugin: Claude Code runs Toolkit (\S+) from the managed checkout; its registration is \1\.\nUpdate record: .+\nToolkit helpers: no Toolkit helper files; none are needed[^\n]*\nGlobal rules: Claude Code \(~\/\.claude\/CLAUDE\.md\): created\nClaude Code depth setting: not set by Toolkit; Claude Code's own subagent limit applies./);
  assert.equal(fs.existsSync(path.join(root, '.claude', 'settings.json')) && /CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH/.test(fs.readFileSync(path.join(root, '.claude', 'settings.json'), 'utf8')), false, 'a clean run leaves no depth key in settings.json');
  assert.match(fs.readFileSync(path.join(root, '.claude', 'CLAUDE.md'), 'utf8'), /^<!-- AI-AGENT-TOOLKIT:repo\/contracts\/agent-rules\/global-rules\.md:BEGIN GLOBAL-RULES v2 /);
  assert.equal(fs.existsSync(path.join(root, '.codex', 'AGENTS.md')), false, 'Claude setup leaves the Codex rules file alone');
  assert.equal(fs.existsSync(path.join(root, '.codex', 'config.toml')), false, 'Claude setup leaves Codex config alone');
  // B1 of the #1466 plan: setup writes no Toolkit helper preset.
  for (const name of ['toolkit-g0-helper.md', 'toolkit-g1-helper.md']) assert.equal(fs.existsSync(path.join(root, '.claude', 'agents', name)), false, `setup writes no ${name}`);
  const installCheck = result.stdout.slice(result.stdout.indexOf('## Install check'));
  assert.doesNotMatch(installCheck, /Codex|\.codex/, 'the Claude install check never describes Codex');
});

test('a same-run plugin install reports its facts and new session needed, never a bare refreshed', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const result = run(['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin, '--yes-recommended',
    '--claude-plugin-behavior', 'install'], { env: { ...isolatedHomeEnv(root), SETUP_FAKE_CLAUDE_REFRESH_REQUIRED: '1' }, timeout: 300000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Claude plugin status: installed this run/);
  assert.doesNotMatch(result.stdout, /Claude plugin status: refreshed/);
  assert.match(result.stdout, /Install check: new session needed\n/);
  assert.match(result.stdout, /Next step:\n1\. Start a new Claude Code session, and close sessions opened before the update, so it loads Toolkit \S+\. After that, each session start rechecks the update record, the retired helper files, global rules and depth setting, and reports only a problem\./);
  // Setup's last words name the app whose open sessions keep the old skill files.
  assert.match(result.stdout, /\n## Start a new session\nStart a new session in Claude Code, and close sessions opened before this run: this run changed Toolkit skill files or rules, and open sessions keep using the old ones\.\n$/);
});

test('setup ends with the new-session line only when the run changed skill files or rules', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const first = claudeSetup(root, setupRepo, origin);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  assert.match(first.stdout, /\n## Start a new session\nStart a new session in Claude Code, /, 'the first run writes the global rules');
  // The fake bridge's log would make the managed checkout look dirty to the second run.
  for (const log of ['BRIDGE_ARGS.log', 'CLAUDE_PLUGIN_SETUP.log']) fs.rmSync(path.join(setupRepo, log), { force: true });
  const again = claudeSetup(root, setupRepo, origin);
  assert.equal(again.status, 0, again.stderr || again.stdout);
  assert.match(again.stdout, /Install check: passed\n/);
  assert.doesNotMatch(again.stdout, /## Start a new session/, 'nothing changed, so no line');
});

// B2 of the #1466 plan, through setup itself: the presets Toolkit wrote are backed up and removed, a
// user's own file under a preset name stays byte for byte, and setup says both in plain words.
test('setup removes the helper presets Toolkit installed, after a backup, and keeps a file the user wrote', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const agents = path.join(root, '.claude', 'agents');
  const toolkitCopy = `---\nname: toolkit-g0-helper\nmodel: claude-haiku-5-5\neffort: xhigh\n---\n\n${CLAUDE_MARKER}\n\n# Planning helper\n`;
  const userCopy = '---\nname: toolkit-g1-helper\nmodel: claude-sonnet-5-5\n---\n\nMy own helper.\n';
  writeFile(path.join(agents, 'toolkit-g0-helper.md'), toolkitCopy);
  writeFile(path.join(agents, 'toolkit-g1-helper.md'), userCopy);
  writeFile(path.join(agents, 'reviewer.md'), '---\nname: reviewer\n---\n\nUnrelated.\n');
  const result = claudeSetup(root, setupRepo, origin);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Toolkit helpers: removed the retired Toolkit helper file toolkit-g0-helper\.md \(backup: [^)]+claude-helper-agents\/[^)]+\)\./);
  assert.match(result.stdout, /left [^\n]*\.claude\/agents\/toolkit-g1-helper\.md in place \(not written by Toolkit\)/);
  assert.equal(fs.existsSync(path.join(agents, 'toolkit-g0-helper.md')), false, 'the Toolkit copy is removed');
  assert.equal(fs.readFileSync(path.join(agents, 'toolkit-g1-helper.md'), 'utf8'), userCopy, 'the user copy stays byte for byte');
  assert.ok(fs.existsSync(path.join(agents, 'reviewer.md')), 'other agents are untouched');
  const backups = path.join(root, '.ai-agent-toolkit', 'backups', 'claude-helper-agents');
  const [folder] = fs.readdirSync(backups);
  assert.equal(fs.readFileSync(path.join(backups, folder, 'toolkit-g0-helper.md'), 'utf8'), toolkitCopy, 'the backup holds the exact bytes');
});

test('the Projects controller skill check compares the synced claude.ai copy with the repo and blocks nothing', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-projects-skill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repoVersion = /^Version:\s*(\S+)$/m.exec(fs.readFileSync(path.join(repoRoot, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'SKILL.md'), 'utf8'))[1];
  const synced = path.join(root, 'synced');
  const check = () => new ToolkitInstallHealthCheck({ toolkitRoot: repoRoot, expectedVersion: VERSION, hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES,
    globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) }, syncedSkillsDir: synced })
    .run({ refreshHelpers: false }).checks.find((entry) => entry.id === 'projects-skill');
  assert.equal(check(), undefined, 'no synced copy: nothing is shown');
  writeFile(path.join(synced, 'abc_def', 'web-controller-projects', 'SKILL.md'), '---\nname: web-controller-projects\n---\nVersion: 2026-01-01.1\n');
  const older = check();
  assert.equal(older.status, STATUS.PASSED);
  // The update is offered as a skill card, with the file's size and sha256 so the setup agent can confirm it passes it unchanged;
  // no case asks the owner to upload by hand, because the coordinator reads the copy pulled from the repo.
  const body = fs.readFileSync(path.join(repoRoot, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'SKILL.md'));
  const sha256 = require('node:crypto').createHash('sha256').update(body).digest('hex');
  // Where the session has no propose_skills tool (Claude Code), the line says so plainly and asks nothing.
  assert.match(older.summary, new RegExp(`Your saved copy is 2026-01-01\\.1; Toolkit has ${escapeRegExp(repoVersion)} with changed text\\. Skill card: offer \\S*web-controller-projects/SKILL\\.md \\(${body.length} bytes, sha256 ${sha256}\\) as a skill update card to save\\. Where this session has no \`propose_skills\` tool, the card can't be offered here and nothing needs asking: the Projects daily check-in offers it, and the coordinator reads the copy pulled from the repo\\.$`));
  assert.doesNotMatch(older.summary, /upload (?:the|it)|by hand|\?/i);
  const reference = path.join(synced, 'abc_def', 'web-controller-projects', 'reference');
  fs.cpSync(path.join(repoRoot, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'reference'), reference, { recursive: true });
  assert.match(check().summary, /Skill card: offer/, 'reference files equal to Toolkit\'s: a card is enough');
  writeFile(path.join(reference, 'recurring-tasks.md'), 'edited on the account\n');
  // The card replaces SKILL.md only, so the account's own reference files stay as they are; the card is still offered.
  const edited = check();
  assert.match(edited.summary, /Skill card: offer \S*web-controller-projects\/SKILL\.md \(\d+ bytes, sha256 [0-9a-f]{64}\) as a skill update card to save\. Your copy has its own reference files: the card replaces SKILL\.md only, so they stay as they are\./);
  assert.doesNotMatch(edited.summary, /upload (?:the|it)|by hand/i);
  const skillFile = path.join(synced, 'abc_def', 'web-controller-projects', 'SKILL.md');
  writeFile(skillFile, body.toString('utf8'));
  assert.equal(check().summary, `Your saved copy is current (${repoVersion}).`);
  // A release that only restamped the Version line changes nothing for the owner: no card. The synced copy
  // drops the final newline; CRLF line ends are not text either.
  writeFile(skillFile, body.toString('utf8').replace(/\r\n/g, '\n').replace(/^Version: .*$/m, 'Version: 2026-01-01.1').replace(/\s+$/, '').replace(/\n/g, '\r\n'));
  const restamp = check();
  assert.equal(restamp.status, STATUS.PASSED);
  assert.equal(restamp.summary, `Your saved copy matches Toolkit's text (saved 2026-01-01.1, Toolkit ${repoVersion}); no card needed.`);
  // A copy the check cannot compare is named, with nothing to do.
  writeFile(skillFile, '# a copy with no Version line\n');
  assert.equal(check().summary, 'Your saved copy could not be compared (saved copy has no Version line); the coordinator reads the copy pulled from the repo, nothing to do.');
});

test('a Projects skill body too large for a skill card gets no card and no hand upload', (t) => {
  // The card refuses a body over 48 KB; the stricter 48,000-byte reading counts the text after the frontmatter.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-projects-skill-large-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const toolkitRoot = path.join(root, 'toolkit');
  const skillFile = path.join(toolkitRoot, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'SKILL.md');
  const synced = path.join(root, 'synced');
  writeFile(path.join(synced, 'abc_def', 'web-controller-projects', 'SKILL.md'), 'Version: 2026-01-01.1\n');
  const check = () => new ToolkitInstallHealthCheck({ toolkitRoot, expectedVersion: VERSION, hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES,
    globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) }, syncedSkillsDir: synced })
    .run({ refreshHelpers: false }).checks.find((entry) => entry.id === 'projects-skill');
  const frontmatter = '---\nname: "web-controller-projects"\ndescription: "' + 'd'.repeat(500) + '"\n---\n';
  const head = 'Version: 2026-02-01.1\n';
  writeFile(skillFile, frontmatter + head + 'x'.repeat(48000 - head.length));
  const large = check();
  assert.equal(large.status, STATUS.PASSED);
  assert.match(large.summary, /Your saved copy is 2026-01-01\.1; Toolkit has 2026-02-01\.1 with changed text\. Too large for a skill card \(48000 bytes\); the coordinator reads the copy pulled from the repo, nothing to do\.$/);
  assert.doesNotMatch(large.summary, /Skill card: offer|upload (?:the|it)|by hand/i);
  // One byte under the limit, the frontmatter not counted, the card is offered.
  writeFile(skillFile, frontmatter + head + 'x'.repeat(47999 - head.length));
  assert.match(check().summary, /Skill card: offer/);
});

test('the setup skill turns the Projects skill notice into a skill card and never asks for a hand upload', () => {
  const text = fs.readFileSync(path.join(repoRoot, 'skills', 'toolkit-setup', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /line says `Skill card: offer <SKILL\.md path> \(<bytes> bytes, sha256 <hash>\)`, offer the update as a card the owner saves rather than asking them to upload it\. First check that file: its byte size and sha256 equal the line's, its Version line is the one the line says Toolkit has, its frontmatter `name` is `web-controller-projects`, and it holds no `&lt;`, `&gt;`, `&amp;` or `&quot;`; if any check fails, say so and stop\./);
  assert.match(text, /Then, in this session \(never through a subagent or helper\), load `propose_skills` \(ToolSearch\) and call it with one proposal: kind `improvement`, target and name `web-controller-projects`, the description copied from that SKILL\.md's frontmatter, and `skillMd` set to that file's text exactly as read \(never retyped\)\./);
  assert.match(text, /The card must carry main's SKILL\.md: when this Toolkit copy is behind main, refresh Toolkit and run the install check again first\./);
  assert.match(text, /Then tell the owner to tap Save on the card, and that saving replaces any edits made directly to their claude\.ai copy\./);
  assert.match(text, /Only when `propose_skills` does not exist in this session, or the call fails, print that line as it is, ask nothing about the card and offer no hand upload, because the Projects daily check-in offers it and the coordinator reads the copy pulled from the repo\./);
  assert.match(text, /A line that says the saved copy matches Toolkit's text or is current needs no card\./);
  assert.match(text, /When the line says too large for a skill card, offer no card\./);
  assert.doesNotMatch(text, /hand-upload step|folder upload step/);
});

test('the Claude app account copy check reports an older claude.ai copy with the fix, reads only, and blocks nothing', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-account-plugin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const localAppData = path.join(root, 'LocalAppData');
  const folder = path.join(localAppData, 'Claude-Data', 'claude_example', 'rpm', 'aaa', 'bbb');
  const put = (rel, value) => { fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true }); fs.writeFileSync(path.join(folder, rel), JSON.stringify(value)); };
  const check = (folders) => new ToolkitInstallHealthCheck({ toolkitRoot: repoRoot, expectedVersion: '9.9.1', hubPath: path.join(root, 'hub'),
    helperPresets: NO_HELPER_FILES,
    globalRules: fakeGlobalRules(), depthSetting: { inspect: () => ({ state: 'claude-default' }) }, accountPluginFolders: folders })
    .run({ refreshHelpers: false });
  const find = (result) => result.checks.find((entry) => entry.id === 'account-plugin');

  assert.deepEqual(claudeAccountPluginFolders({}), [], 'no LOCALAPPDATA: no folders');
  assert.deepEqual(claudeAccountPluginFolders({ LOCALAPPDATA: localAppData }), [], 'no Claude app data: no folders');
  assert.equal(find(check(null)), undefined, 'skipped when no folders are given');

  put('manifest.json', { plugins: [{ id: 'plugin_other', name: 'something-else' }, { id: 'plugin_toolkit', name: 'ai-agent-toolkit' }] });
  put('plugin_toolkit/.claude-plugin/plugin.json', { name: 'ai-agent-toolkit', version: '9.8.0' });
  const folders = claudeAccountPluginFolders({ LOCALAPPDATA: localAppData });
  assert.deepEqual(folders, [folder]);
  assert.equal(claudeAccountToolkitVersion(folders), '9.8.0');
  const before = fs.readFileSync(path.join(folder, 'manifest.json'));
  const result = check(folders);
  const older = find(result);
  assert.equal(older.status, STATUS.PASSED, 'an older account copy never blocks');
  assert.equal(result.status, STATUS.PASSED);
  // The same notice and steps as the Claude app's session-start reminder and the daily check-in.
  assert.equal(older.summary, accountCopyBehind('9.8.0', '9.9.1'));
  assert.doesNotMatch(older.summary, /plugin_toolkit|claude_example|LocalAppData/, 'no ids or paths in the report');
  assert.ok(fs.readFileSync(path.join(folder, 'manifest.json')).equals(before), 'the check never writes');

  put('plugin_toolkit/.claude-plugin/plugin.json', { name: 'ai-agent-toolkit', version: '9.9.1' });
  assert.match(find(check(folders)).summary, /Your claude\.ai account copy of Toolkit is current \(9\.9\.1\)\./);

  // Unsafe ids and malformed versions are ignored, so nothing is reported.
  put('manifest.json', { plugins: [{ id: '../escape', name: 'ai-agent-toolkit' }] });
  assert.equal(find(check(folders)), undefined);
  put('manifest.json', { plugins: [{ id: 'plugin_toolkit', name: 'ai-agent-toolkit' }] });
  put('plugin_toolkit/.claude-plugin/plugin.json', { version: 'latest' });
  assert.equal(find(check(folders)), undefined);
});

test('a record of the depth setting that does not read is named until it reads again, apart from the setting itself', (t) => {
  const run = (depth) => new ToolkitInstallHealthCheck({ toolkitRoot: repoRoot, expectedVersion: VERSION, hubPath: path.join(tmpRoot(), 'none'), helperPresets: NO_HELPER_FILES,
    globalRules: fakeGlobalRules(), depthSetting: { inspect: () => depth } }).run({ topology: 'root-only' });
  const trouble = { unread: true, record_trouble: "Toolkit's record of that setting is damaged" };
  for (const depth of [{ state: 'claude-default', ...trouble }, { state: 'owner-value', value: '1', ...trouble }]) {
    const result = run(depth);
    const entry = byId(result, 'depth-record');
    assert.equal(entry.status, STATUS.ACTION);
    assert.match(entry.summary, /^Toolkit's record of that setting is damaged\.$/);
    assert.ok(result.looked.includes('depth-record'));
    assert.equal(result.looked.includes('depth'), false);
    assert.doesNotMatch(byId(result, 'depth').summary, /your own/, 'whose value it is stays open');
  }
  const fine = run({ state: 'claude-default' });
  assert.equal(byId(fine, 'depth-record'), undefined);
  assert.ok(fine.looked.includes('depth-record'));
});
