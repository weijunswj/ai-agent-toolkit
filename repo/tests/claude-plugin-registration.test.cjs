'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The Claude plugin registration matrix: a run-in-place plugin whose install record lags, leads or
// matches the managed checkout, driven through the real helper with a fake CLI that keeps real
// registry files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const { repoRoot, setup, tmpRoot, writeJson, expectedVersion, installedList, runSetup, listWhileHalfWritten } = require('./support/claude-plugin-run.cjs');

// --- Registration matrix (G0 plan for refresh keeping the registered copy current, section 3) ---

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A version `steps` minor releases from `version` (negative: older).
function releasesFrom(version, steps) {
  const [major, minor] = version.split('.').map(Number);
  if (minor + steps >= 0) return `${major}.${minor + steps}.0`;
  return `${major - 1}.${minor + steps + 100}.0`;
}

const REGISTRY_FAKE_PLUGIN_ID = `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`;
const ZERO_CALLS = Object.freeze({ update: 0, install: 0, uninstall: 0, marketplaceAdd: 0 });

function registryPaths(stateDir) {
  const configDir = path.join(stateDir, '.claude');
  const pluginsDir = path.join(configDir, 'plugins');
  return {
    configDir,
    pluginsDir,
    installed: path.join(pluginsDir, 'installed_plugins.json'),
    known: path.join(pluginsDir, 'known_marketplaces.json'),
    settings: path.join(configDir, 'settings.json'),
    calls: path.join(stateDir, 'calls.json'),
    events: path.join(stateDir, 'events.log'),
    cacheFor: (version) => path.join(pluginsDir, 'cache', setup.TOOLKIT_MARKETPLACE_NAME, setup.TOOLKIT_PLUGIN_NAME, version),
    backupDir: path.join(stateDir, '.ai-agent-toolkit', 'backups', 'claude-settings'),
  };
}

// A fake Claude Code CLI that keeps the registry files Claude Code 2.1.329 keeps (G0 probes):
// known_marketplaces.json and installed_plugins.json under <CLAUDE_CONFIG_DIR>/plugins, a cache copy
// per registered version, and a path-less `plugin list --json` entry with installPath (the record's
// copy), readFromFolder (the marketplace folder it runs) and folderVersion. `plugin update` rewrites a
// lagging record to the folder version, writes a new cache copy and marks the old one `.orphaned_at`;
// when current it changes nothing. `plugin install` on an installed id changes nothing.
//   recordVersion   the registered version at the start
//   updateNoop      update exits 0 and changes nothing (a CLI that leaves the record stale)
//   installStale    a fresh install registers recordVersion again (the fallback still stale)
//   corruptRegistry update crashes after writing invalid JSON to installed_plugins.json, and later
//                   install or uninstall commands refuse the unreadable registry
//   updateFails     update exits 1 and changes nothing
//   installFails    install exits 1 and changes nothing (a reinstall that cannot complete)
//   updateDisables  update turns the plugin off in settings.json and exits 1 (an update that breaks
//                   the copy Claude Code runs)
//   updateMovesSource  update points the marketplace at another folder and exits 1 (the plugin stays on
//                   but fails setup's checks)
//   listFailsAfterUpdate  every `plugin list` after an update acts exits 1 (no state can be read after it)
//   updateDelayMs   update waits this long before it acts, as a real update does work before it writes,
//                   so the helper's first `plugin list` reads the state from before the update
// The fake also appends to events.log, in order: `list` as each `plugin list` starts, and `update-done`
// or `install-done` as that command exits by itself (a command the helper stops logs nothing).
function writeRegistryFakeClaude(stateDir, options = {}) {
  const paths = registryPaths(stateDir);
  const recordVersion = options.recordVersion || expectedVersion();
  const stamp = '2026-11-22T16:50:20.000Z';
  writeJson(paths.known, { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot }, installLocation: repoRoot, lastUpdated: stamp } });
  writeJson(paths.installed, { version: 2, plugins: { [REGISTRY_FAKE_PLUGIN_ID]: [{
    scope: 'user', installPath: paths.cacheFor(recordVersion), version: recordVersion, installedAt: stamp, lastUpdated: stamp, gitCommitSha: 'b'.repeat(40),
  }] } });
  writeJson(path.join(paths.cacheFor(recordVersion), '.claude-plugin', 'plugin.json'), { name: setup.TOOLKIT_PLUGIN_NAME, version: recordVersion });
  writeJson(paths.settings, { enabledPlugins: { [REGISTRY_FAKE_PLUGIN_ID]: true } });
  writeJson(paths.calls, { ...ZERO_CALLS });
  const script = path.join(stateDir, 'fake-claude-registry.cjs');
  fs.writeFileSync(script, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readWhole, writeWhole } = require(${JSON.stringify(path.join(__dirname, 'support', 'whole-file.cjs'))});
const options = ${JSON.stringify({ recordVersion, updateNoop: Boolean(options.updateNoop), installStale: Boolean(options.installStale), corruptRegistry: Boolean(options.corruptRegistry), updateFails: Boolean(options.updateFails), installFails: Boolean(options.installFails), updateDisables: Boolean(options.updateDisables), listFailsAfterUpdate: Boolean(options.listFailsAfterUpdate), updateDelayMs: options.updateDelayMs || 0, updateMovesSource: Boolean(options.updateMovesSource) })};
const id = ${JSON.stringify(REGISTRY_FAKE_PLUGIN_ID)};
const market = ${JSON.stringify(setup.TOOLKIT_MARKETPLACE_NAME)};
const configDir = process.env.CLAUDE_CONFIG_DIR;
const pluginsDir = path.join(configDir, 'plugins');
const files = { installed: path.join(pluginsDir, 'installed_plugins.json'), known: path.join(pluginsDir, 'known_marketplaces.json'),
  settings: path.join(configDir, 'settings.json'), calls: ${JSON.stringify(paths.calls)}, events: ${JSON.stringify(paths.events)} };
const logEvent = (event) => fs.appendFileSync(files.events, event + '\\n');
const cacheFor = (version) => path.join(pluginsDir, 'cache', market, ${JSON.stringify(setup.TOOLKIT_PLUGIN_NAME)}, version);
const read = (file, fallback) => { try { return JSON.parse(readWhole(file)); } catch { return fallback; } };
const write = (file, value) => writeWhole(file, JSON.stringify(value, null, 2) + '\\n');
const count = (name) => { const calls = read(files.calls, {}); calls[name] = (calls[name] || 0) + 1; write(files.calls, calls); };
const folder = () => read(files.known, {})[market]?.source?.path || '';
const folderVersion = () => read(path.join(folder(), '.claude-plugin', 'plugin.json'), {}).version || '';
const registry = () => read(files.installed, { version: 2, plugins: {} });
const writeCopy = (version) => write(path.join(cacheFor(version), '.claude-plugin', 'plugin.json'), { name: 'ai-agent-toolkit', version });
const args = process.argv.slice(2);
const registryUnreadable = () => { try { JSON.parse(readWhole(files.installed)); return false; } catch { return true; } };
if (args[0] === 'plugin' && ['install', 'uninstall'].includes(args[1]) && options.corruptRegistry && registryUnreadable()) {
  count(args[1]);
  process.stderr.write('Failed to read installed_plugins.json\\n');
  process.exit(1);
}
const now = new Date().toISOString();
if (args[0] === 'plugin' && ['update', 'install'].includes(args[1])) process.on('exit', () => logEvent(args[1] + '-done'));
if (args[0] === '--version') { process.stdout.write('2.1.329 (Claude Code)\\n'); process.exit(0); }
if (args[0] === 'plugin' && args[1] === 'list') {
  logEvent('list');
  if (options.listFailsAfterUpdate && read(files.calls, {}).update) { process.stderr.write('Failed to list plugins\\n'); process.exit(1); }
  const records = registry().plugins[id] || [];
  const enabled = read(files.settings, {}).enabledPlugins?.[id] !== false;
  process.stdout.write(JSON.stringify(records.map((record) => ({ id, version: record.version, scope: record.scope, enabled,
    installPath: record.installPath, readFromFolder: folder(), folderVersion: folderVersion(), installedAt: record.installedAt,
    lastUpdated: record.lastUpdated, projectEnabled: false })), null, 2) + '\\n');
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  count('marketplaceAdd');
  write(files.known, { [market]: { source: { source: 'directory', path: args[3] }, installLocation: args[3], lastUpdated: now } });
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'update') {
  if (options.updateDelayMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, options.updateDelayMs);
  count('update');
  const state = registry();
  const record = (state.plugins[id] || [])[0];
  if (!record) { process.stderr.write('Plugin not installed\\n'); process.exit(1); }
  if (options.corruptRegistry) { fs.writeFileSync(files.installed, '{invalid'); process.stderr.write('Failed to save installed_plugins.json\\n'); process.exit(1); }
  if (options.updateFails) { process.stderr.write('Failed to update plugin\\n'); process.exit(1); }
  if (options.updateMovesSource) {
    const elsewhere = path.join(pluginsDir, 'elsewhere');
    fs.mkdirSync(elsewhere, { recursive: true });
    write(files.known, { [market]: { source: { source: 'directory', path: elsewhere }, installLocation: elsewhere, lastUpdated: now } });
    process.stderr.write('Failed to update plugin\\n');
    process.exit(1);
  }
  if (options.updateDisables) {
    const settings = read(files.settings, {});
    settings.enabledPlugins = { ...(settings.enabledPlugins || {}), [id]: false };
    write(files.settings, settings);
    process.stderr.write('Failed to update plugin\\n');
    process.exit(1);
  }
  if (options.updateNoop || record.version === folderVersion()) {
    process.stdout.write(id + ' is read from its folder: nothing to update.\\n');
    process.exit(0);
  }
  const target = folderVersion();
  writeCopy(target);
  fs.writeFileSync(path.join(record.installPath, '.orphaned_at'), String(Date.now()));
  Object.assign(record, { version: target, installPath: cacheFor(target), lastUpdated: now, gitCommitSha: 'c'.repeat(40) });
  write(files.installed, state);
  process.stdout.write('Plugin "ai-agent-toolkit" updated from ' + options.recordVersion + ' to ' + target + ' for scope user.\\n');
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'uninstall') {
  count('uninstall');
  const state = registry();
  delete state.plugins[id];
  write(files.installed, state);
  const settings = read(files.settings, {});
  if (settings.enabledPlugins) delete settings.enabledPlugins[id];
  write(files.settings, settings);
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'install') {
  count('install');
  if (options.installFails) { process.stderr.write('Failed to install plugin\\n'); process.exit(1); }
  const state = registry();
  if ((state.plugins[id] || []).length) { process.stdout.write('already installed\\n'); process.exit(0); }
  const version = options.installStale ? options.recordVersion : folderVersion();
  writeCopy(version);
  state.plugins[id] = [{ scope: 'user', installPath: cacheFor(version), version, installedAt: now, lastUpdated: now, gitCommitSha: 'c'.repeat(40) }];
  write(files.installed, state);
  const settings = read(files.settings, {});
  settings.enabledPlugins = { ...(settings.enabledPlugins || {}), [id]: true };
  write(files.settings, settings);
  process.exit(0);
}
process.stderr.write('unexpected fake claude args: ' + args.join(' ') + '\\n');
process.exit(9);
`, 'utf8');
  return script;
}

const readCalls = (stateDir) => readJsonFile(registryPaths(stateDir).calls);
const registeredRecord = (stateDir) => readJsonFile(registryPaths(stateDir).installed).plugins[REGISTRY_FAKE_PLUGIN_ID]?.[0];
function readJsonFile(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
const deadlineEnv = (deadlineMs) => ({ ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: String(deadlineMs), CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' });
// A fake update that exits by itself (with an error, or by making the plugin current) ends the helper's
// wait at its exit, so a long deadline costs nothing and a slow machine cannot outrun it. It stays inside
// runSetup's 30 s process timeout.
const EXITING_UPDATE_ENV = () => deadlineEnv(25000);
function runExitingUpdate(arrange) {
  const arranged = arrange();
  return { ...arranged, result: runSetup('--write', arranged.fake, [], { env: EXITING_UPDATE_ENV() }) };
}

// Plugin list reads logged after the last update or install exited by itself; null when none exited.
function listsAfterMutationExit(stateDir) {
  const file = registryPaths(stateDir).events;
  const events = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  const exited = Math.max(events.lastIndexOf('update-done'), events.lastIndexOf('install-done'));
  return exited < 0 ? null : events.slice(exited + 1).filter((event) => event === 'list').length;
}

// A fake update or install that exits 0 without making the plugin current runs the helper to its
// deadline, so the case is set up only when the command exited and the helper read the plugin list after
// seeing that exit before the deadline. Two reads logged after the exit prove a poll wait came between
// them, in which the helper sees the exit. On a loaded machine the fake can start too slowly for that, so
// such a run is repeated in a fresh state with twice the deadline. The rerun is decided from the fake's own
// log, never from what the helper reported, and every assertion runs on the run that set the case up.
const DEADLINE_RUN_FIRST_MS = 2000;
const DEADLINE_RUN_ATTEMPTS = 4; // 2, 4, 8 and 16 s: the last stays inside runSetup's 30 s process timeout
function runSetupToDeadline(t, arrange) {
  const notSetUp = [];
  for (let attempt = 0, deadlineMs = DEADLINE_RUN_FIRST_MS; attempt < DEADLINE_RUN_ATTEMPTS; attempt += 1, deadlineMs *= 2) {
    const arranged = arrange();
    const result = runSetup('--write', arranged.fake, [], { env: deadlineEnv(deadlineMs) });
    const reads = listsAfterMutationExit(arranged.stateDir);
    if (reads !== null && reads >= 2) {
      if (notSetUp.length) t.diagnostic(`deadline run set up at ${deadlineMs} ms after: ${notSetUp.join('; ')}`);
      return { ...arranged, result, deadlineMs };
    }
    notSetUp.push(`${deadlineMs} ms: ${reads === null ? 'the fake command had not exited' : `${reads} plugin list read after its exit`}`);
  }
  assert.fail(`the fake command never exited in time to be read after its exit: ${notSetUp.join('; ')}`);
}

// Matrix row 2 (verify): the main case, a registration two releases behind the folder Claude Code runs.
test('--verify reports a registration two releases behind as stale and refresh-required, changing nothing', () => {
  const stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const before = fs.readFileSync(registryPaths(stateDir).installed);
  const result = runSetup('--verify', fake);
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.notEqual(result.status, 0);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.version, expectedVersion(), 'version stays the running version');
  assert.equal(summary.registered_version, old);
  assert.equal(summary.registration_current, false);
  assert.equal(summary.current, true, 'the copy Claude Code runs is current');
  assert.match(result.stderr, new RegExp(`registration still says ${escapeRegExp(old)} \\(stale\\)`));
  assert.doesNotMatch(result.stdout + result.stderr, /\bfresh\b/i);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.deepEqual(fs.readFileSync(registryPaths(stateDir).installed), before);
});

// Matrix row 2 (write): one plugin update brings the registration current; Claude Code marks the old copy
// and Toolkit leaves it for Claude Code's own cleanup (owner answer 1A).
test('--write updates a registration two releases behind with one plugin update and reports the old copy marked orphaned', () => {
  const stateDir = tmpRoot();
  const paths = registryPaths(stateDir);
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const originalRegistry = fs.readFileSync(paths.installed);
  const result = runSetup('--write', fake);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, expectedVersion());
  assert.equal(summary.registration_current, true);
  assert.deepEqual(summary.previous_registration, { version: old, install_path: paths.cacheFor(old), orphaned: true });
  assert.equal(summary.running_copy_changed, false, 'the update rewrote only the registration');
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 });
  const record = registeredRecord(stateDir);
  assert.equal(record.version, expectedVersion());
  assert.equal(record.installPath, paths.cacheFor(expectedVersion()));
  assert.ok(fs.existsSync(path.join(paths.cacheFor(old), '.orphaned_at')), 'Claude Code marked the old copy');
  assert.ok(fs.existsSync(paths.cacheFor(old)), 'Toolkit never deletes inside the plugin cache');
  // The registry file was backed up with its exact previous bytes before the update.
  const backups = fs.readdirSync(paths.backupDir).filter((name) => name.startsWith('installed_plugins-native-'));
  assert.equal(backups.length, 1, fs.readdirSync(paths.backupDir).join(', '));
  assert.deepEqual(fs.readFileSync(path.join(paths.backupDir, backups[0])), originalRegistry);

  const again = runSetup('--verify', fake);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).registration_current, true);
  assert.equal(readCalls(stateDir).update, 1, 'verify never updates');
});

// Matrix row 1: a current registration needs no CLI mutation, so no 26 MB copy is written per refresh.
test('--write on a current registration runs no plugin command and takes no backup', () => {
  const stateDir = tmpRoot();
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: expectedVersion() });
  const result = runSetup('--write', fake);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, expectedVersion());
  assert.equal(summary.registration_current, true);
  assert.equal(summary.previous_registration, undefined);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.equal(fs.existsSync(registryPaths(stateDir).backupDir), false);
});

// Matrix row 3: a record newer than the folder is never downgraded; it is reported stale.
test('--write never downgrades a registration newer than the folder and reports it stale', () => {
  const stateDir = tmpRoot();
  const newer = releasesFrom(expectedVersion(), 2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: newer });
  const before = fs.readFileSync(registryPaths(stateDir).installed);
  const result = runSetup('--write', fake);
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.match(result.stderr, /Refusing downgrade/);
  assert.match(result.stderr, new RegExp(`registration still says ${escapeRegExp(newer)} \\(stale\\)`));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, newer);
  assert.equal(summary.registration_current, false);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.deepEqual(fs.readFileSync(registryPaths(stateDir).installed), before);
});

// Matrix rows "update exits 0 but record unchanged" and "update fails": a registration-only lag (the copy
// Claude Code runs is current) never reaches the uninstall + reinstall fallback, so a reinstall that
// cannot complete can never leave a working plugin uninstalled. Still stale is action required, naming
// both versions and the fix (owner answer 2A).
test('a registration-only lag whose update does not verify is reported stale and never uninstalled', (t) => {
  const old = releasesFrom(expectedVersion(), -2);
  for (const fakeOptions of [{ updateFails: true, installFails: true }, { updateNoop: true }]) {
    const arrange = () => {
      const stateDir = tmpRoot();
      const paths = registryPaths(stateDir);
      const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old, ...fakeOptions });
      return { stateDir, fake, registryBefore: fs.readFileSync(paths.installed), settingsBefore: fs.readFileSync(paths.settings) };
    };
    // The failing update exits by itself; the no-op update exits 0, so the helper runs to its deadline.
    const { stateDir, registryBefore, settingsBefore, result } = fakeOptions.updateNoop
      ? runSetupToDeadline(t, arrange)
      : runExitingUpdate(arrange);
    const paths = registryPaths(stateDir);
    const label = JSON.stringify(fakeOptions);
    assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, `${label}\n${result.stderr}`);
    assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 }, label);
    assert.deepEqual(fs.readFileSync(paths.installed), registryBefore, `${label}: the install record is left as it was`);
    assert.deepEqual(fs.readFileSync(paths.settings), settingsBefore, `${label}: the plugin stays turned on`);
    assert.doesNotMatch(result.stderr, /falling back to uninstall|^FAIL:/m, label);
    assert.match(result.stderr, /setup leaves the plugin installed as Claude Code runs it/, label);
    assert.match(result.stderr, new RegExp(`runs Toolkit ${escapeRegExp(expectedVersion())} .*registration still says ${escapeRegExp(old)} \\(stale\\)`), label);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.current, true, `${label}: the copy Claude Code runs is still current`);
    assert.equal(summary.registered_version, old, label);
    assert.equal(summary.registration_current, false, label);
    assert.equal(summary.running_copy_changed, false, label);
    // PR 2020 G2 L1: the update already ran and left the record unchanged, so the fix named must not
    // repeat it, directly or through refresh; it names a reinstall by hand instead.
    for (const named of [result.stderr, summary.registration_action]) {
      assert.match(named, new RegExp(`left the registration at ${escapeRegExp(old)}, so running it or \`refresh toolkit\` again will not fix it\\.`), label);
      assert.match(named, /Reinstall the plugin by hand: `claude plugin uninstall ai-agent-toolkit@ai-agent-toolkit-local --scope user --keep-data`, then `claude plugin install ai-agent-toolkit@ai-agent-toolkit-local --scope user`, then start a new Claude Code session\./, label);
      assert.doesNotMatch(named, /Run `refresh toolkit`|run `claude plugin update/, label);
    }
  }
});

// A registration still stale with no update run this time (verify) keeps the update as its fix.
test('--verify on a stale registration names the plugin update as the fix', () => {
  const stateDir = tmpRoot();
  const result = runSetup('--verify', writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2) }));
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  const action = 'Run `refresh toolkit`; if it stays stale, run `claude plugin update ai-agent-toolkit@ai-agent-toolkit-local --scope user`.';
  assert.equal(JSON.parse(result.stdout).registration_action, action);
  assert.ok(result.stderr.includes(action), result.stderr);
});

// PR 2020 G2 L2: when no `plugin list` read succeeds after the update, the helper cannot know the state,
// so it reports it unknown and fails, never the state from before the update as current. The update
// waits before it acts, so the first read always succeeds with the state from before it (PR 2030 G2 M1).
test('a registration-only lag with no state readable after the update reports unknown, not current', (t) => {
  const { stateDir, result } = runSetupToDeadline(t, () => {
    const dir = tmpRoot();
    return { stateDir: dir, fake: writeRegistryFakeClaude(dir, { recordVersion: releasesFrom(expectedVersion(), -2), updateNoop: true, listFailsAfterUpdate: true, updateDelayMs: 600 }) };
  });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), '', 'no summary claims the plugin current');
  assert.match(result.stderr, /^FAIL: No Claude Code plugin list read succeeded after `claude plugin update` finished, so whether ai-agent-toolkit@ai-agent-toolkit-local is installed, turned on and current is unknown\./m);
  assert.match(result.stderr, /Failed to list plugins/);
  assert.doesNotMatch(result.stderr, /setup leaves the plugin installed as Claude Code runs it|^STALE:/m);
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 }, 'never uninstalled');
});

// An update still running at the deadline leaves no read taken after it, so its state is unknown too,
// even though every read while it ran succeeded. The fake update cannot exit before its 5000 ms wait ends,
// so a 1500 ms deadline always comes first, however slowly the machine starts it.
test('a registration-only lag whose update is still running at the deadline reports unknown, not current', () => {
  const stateDir = tmpRoot();
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2), updateNoop: true, updateDelayMs: 5000 });
  const result = runSetup('--write', fake, [], { env: deadlineEnv(1500) });
  assert.equal(listsAfterMutationExit(stateDir), null, 'the helper stopped the update before it exited');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), '');
  assert.match(result.stderr, /^FAIL: No Claude Code plugin list read succeeded after `claude plugin update` finished/m);
  assert.match(result.stderr, /did not produce a verified install within 1500ms/);
  const calls = readCalls(stateDir);
  assert.deepEqual([calls.uninstall, calls.marketplaceAdd, calls.install], [0, 0, 0], 'never uninstalled or reinstalled');
});

// An update that breaks the copy Claude Code runs on a registration-only lag fails loudly with the state
// errors, and still never uninstalls.
test('a registration-only lag whose update breaks the running copy fails loudly and never uninstalls', () => {
  const stateDir = tmpRoot();
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2), updateDisables: true });
  const result = runSetup('--write', fake, [], { env: EXITING_UPDATE_ENV() });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^FAIL: .*not enabled/m);
  assert.doesNotMatch(result.stderr, /falling back to uninstall/);
  // PR 2020 G2 L3: the warning says what the update did, and that the next refresh reinstalls it.
  assert.match(result.stderr, /^WARN: claude plugin update turned the plugin off, so Claude Code no longer runs it; this run does not reinstall it, and the next `refresh toolkit` reinstalls it: /m);
  assert.doesNotMatch(result.stderr, /setup leaves the plugin installed as Claude Code runs it/);
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 });
  assert.ok(registeredRecord(stateDir), 'the install record is kept');
  // What the warning promises: the next refresh takes the full install path and ends current.
  const next = runSetup('--write', fake, [], { env: EXITING_UPDATE_ENV() });
  assert.equal(next.status, 0, next.stderr);
  assert.deepEqual(readCalls(stateDir), { update: 1, uninstall: 1, marketplaceAdd: 1, install: 1 });
  assert.equal(JSON.parse(next.stdout).registration_current, true);
});

// PR 2030 G2 L1: an update that leaves the plugin on but failing setup's checks is worded by what is known,
// never as a plugin Claude Code no longer runs.
test('a registration-only lag whose update leaves the plugin on but failing its checks says only that', () => {
  const stateDir = tmpRoot();
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2), updateMovesSource: true });
  const result = runSetup('--write', fake, [], { env: EXITING_UPDATE_ENV() });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^FAIL: .*not the managed Toolkit checkout/m);
  assert.match(result.stderr, /^WARN: claude plugin update left the plugin turned on but failing setup's checks \(the FAIL lines\); this run does not reinstall it, and the next `refresh toolkit` reinstalls it: /m);
  assert.doesNotMatch(result.stderr, /no longer runs it|setup leaves the plugin installed as Claude Code runs it/);
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 });
});

// A plugin that is turned off is not a registration-only lag: the full install path runs, and an install
// still stale after it is reported with both versions. The stale install exits 0, so the helper runs to
// its deadline.
test('a turned-off plugin reinstalls, and a reinstall still stale names both versions', (t) => {
  const old = releasesFrom(expectedVersion(), -2);
  const { stateDir, result } = runSetupToDeadline(t, () => {
    const dir = tmpRoot();
    const fake = writeRegistryFakeClaude(dir, { recordVersion: old, installStale: true });
    writeJson(registryPaths(dir).settings, { enabledPlugins: { [REGISTRY_FAKE_PLUGIN_ID]: false } });
    return { stateDir: dir, fake };
  });
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.match(result.stderr, new RegExp(`runs Toolkit ${escapeRegExp(expectedVersion())} .*registration still says ${escapeRegExp(old)} \\(stale\\)`));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, old);
  assert.equal(summary.registration_current, false);
  assert.equal(summary.version, expectedVersion());
  assert.equal(summary.running_copy_changed, true, 'turning the plugin on changes what Claude Code runs');
  assert.deepEqual(readCalls(stateDir), { update: 0, uninstall: 1, marketplaceAdd: 1, install: 1 });
});

// Matrix row "update fails after writing": installed_plugins.json gets the same backup and exact restore as settings.json.
test('a plugin update that leaves installed_plugins.json unreadable restores its exact bytes and names the backup', () => {
  const stateDir = tmpRoot();
  const paths = registryPaths(stateDir);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2), corruptRegistry: true });
  const original = Buffer.from(fs.readFileSync(paths.installed, 'utf8').replace(/\n/g, '\r\n'));
  fs.writeFileSync(paths.installed, original);
  const result = runSetup('--write', fake);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /Claude Code plugin registry failed the JSON read-back check\. The previous file was restored exactly\. Backup: /);
  assert.deepEqual(fs.readFileSync(paths.installed), original);
  const backup = /Backup: (.+?installed_plugins-native-[^\s]+\.json\.original)/.exec(result.stderr)?.[1];
  assert.ok(backup, result.stderr);
  assert.deepEqual(fs.readFileSync(backup), original);
});

test('a plugin list read while an update is half-way writing sees the install record whole', async () => {
  const stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const { during, after } = await listWhileHalfWritten(fake, ['update', REGISTRY_FAKE_PLUGIN_ID], 'installed_plugins.json', { ...process.env, CLAUDE_CONFIG_DIR: registryPaths(stateDir).configDir });
  // This fake takes a file it cannot read for an empty one, so half a record would list no plugin at all.
  assert.deepEqual(JSON.parse(during.stdout).map((entry) => entry.version), [old]);
  assert.deepEqual(JSON.parse(after.stdout).map((entry) => entry.version), [expectedVersion()]);
});

// The registry fake takes a record it cannot read for an empty one: it then lists no plugin, so setup says it is
// not installed, never that it is current.
test('an install record that cannot be read lists no plugin', () => {
  for (const [name, spoil] of [
    ['gone', (file) => fs.rmSync(file)],
    ['half a file, a whole one beside it', (file) => { fs.copyFileSync(file, `${file}.1.tmp`); fs.truncateSync(file, 40); }],
    ['two records in one file', (file) => fs.appendFileSync(file, fs.readFileSync(file))],
    ['a folder in its place', (file) => { fs.rmSync(file); fs.mkdirSync(file); }],
  ]) {
    const stateDir = tmpRoot();
    const fake = writeRegistryFakeClaude(stateDir, { recordVersion: expectedVersion() });
    spoil(registryPaths(stateDir).installed);
    const result = runSetup('--verify', fake);
    assert.equal(result.status, 1, `${name}: ${result.stdout}`);
    assert.match(result.stderr, /is not installed/, name);
  }
});

// Matrix rows 1 to 3 through setup's own Claude plugin step: the result names the registered version.
function runCorePluginStep(stateDir, fake, { step = 'runClaudeNativePluginSetup', args = {} } = {}) {
  const runner = path.join(stateDir, 'run-core-step.cjs');
  fs.writeFileSync(runner, `'use strict';
const core = require(${JSON.stringify(path.join(repoRoot, 'repo', 'scripts', 'setup-toolkit-core.cjs'))});
const result = core[${JSON.stringify(step)}](${JSON.stringify({ ...args, repoRoot, claudeCli: fake })});
process.stdout.write('\\nCORE-RESULT ' + JSON.stringify(result) + '\\n');
`, 'utf8');
  const env = { ...process.env, HOME: stateDir, USERPROFILE: stateDir, CLAUDE_CONFIG_DIR: registryPaths(stateDir).configDir,
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
  const result = spawnSync(process.execPath, [runner], { cwd: repoRoot, encoding: 'utf8', timeout: 120000, windowsHide: true, env });
  const line = (result.stdout || '').split(/\r?\n/).find((entry) => entry.startsWith('CORE-RESULT '));
  assert.ok(line, `${result.stdout}\n${result.stderr}`);
  return JSON.parse(line.slice('CORE-RESULT '.length));
}

test("setup's Claude plugin step reports the registered version, never the expected one by default", () => {
  let stateDir = tmpRoot();
  const newer = releasesFrom(expectedVersion(), 2);
  let result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: newer }));
  assert.equal(result.installed_version, newer);
  assert.equal(result.registered_version, newer);
  assert.equal(result.registration_current, false);
  assert.equal(result.status, 'registration stale');
  assert.equal(result.current, true, 'the copy Claude Code runs is still current');
  assert.equal(result.registration_action, `Update the managed Toolkit checkout to ${newer} or newer, or leave the newer registration as it is.`);

  stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: old }));
  // Only the registration changed, so no new Claude Code session is asked for.
  assert.equal(result.status, 'registration updated this run');
  assert.equal(result.installed_version, expectedVersion());
  assert.equal(result.registration_current, true);
  assert.equal(result.updated_this_run, false);
  assert.equal(result.restart_required, false);
  assert.equal(result.registration_line, `Claude registered Toolkit version: ${expectedVersion()} (current; updated from ${old} this run)`);
  assert.deepEqual(result.previous_registration, { version: old, install_path: registryPaths(stateDir).cacheFor(old), orphaned: true });

  stateDir = tmpRoot();
  result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: expectedVersion() }));
  assert.equal(result.status, 'already fresh');
  assert.equal(result.installed_version, expectedVersion());
  assert.equal(result.registration_current, true);
  assert.equal(result.registration_action, '');
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
});

// PR 2020 G2 L1 through setup's own plugin step: an update that ran and left the registration unchanged
// carries the reinstall fix from the write to the install check, not the update its later verify would name.
test("setup's Claude plugin step names a reinstall, not the update again, when the update left the registration stale", () => {
  const stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  const result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: old, updateNoop: true }));
  assert.equal(result.status, 'registration stale');
  assert.equal(result.registered_version, old);
  assert.match(result.registration_action, /Reinstall the plugin by hand: `claude plugin uninstall ai-agent-toolkit@ai-agent-toolkit-local --scope user --keep-data`/);
  assert.doesNotMatch(result.registration_action, /Run `refresh toolkit`|run `claude plugin update/);
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 });
});

// Setup's keep answer verifies only: a registration two releases behind exits REGISTRATION_STALE_EXIT, and
// the keep path reports it as a stale registration with both versions, never as fresh, changing nothing.
test("setup's keep path reports a registration two releases behind as stale, changing nothing", () => {
  const stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const before = fs.readFileSync(registryPaths(stateDir).installed);
  // The real dispatch for the plugin answer: keep verifies only.
  const result = runCorePluginStep(stateDir, fake, { step: 'nativePluginSetup',
    args: { host: 'claude-code', setupChoices: { claudePluginBehavior: 'keep' } } });
  assert.equal(result.status, 'registration stale');
  assert.equal(result.current, true, 'the copy Claude Code runs is current');
  assert.equal(result.running_version, expectedVersion());
  assert.equal(result.installed_version, old);
  assert.equal(result.registered_version, old);
  assert.equal(result.registration_current, false);
  assert.equal(result.registration_line, `Claude registered Toolkit version: ${old} (stale; Claude Code runs ${expectedVersion()})`);
  assert.equal(result.updated_this_run, false);
  assert.equal(result.restart_required, false);
  assert.equal(result.registration_action, 'Run `refresh toolkit`; if it stays stale, run `claude plugin update ai-agent-toolkit@ai-agent-toolkit-local --scope user`.');
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.deepEqual(fs.readFileSync(registryPaths(stateDir).installed), before);
});

// Measured on Claude Code 2.1.329 (11 Dec 2026, isolated zero-spend probe): a directory-marketplace
// plugin runs in place at its folder's version, but its install record (the registration) keeps the
// version and cache copy of its install until `claude plugin update` rewrites it. The copy Claude Code
// runs is current; its registration is stale, and setup says so and updates it.
test('a plugin Claude Code runs in place with a lagging install record runs current but its registration is stale', () => {
  const old = releasesFrom(expectedVersion(), -2);
  const list = installedList({ version: old });
  list.installed[0].readFromFolder = repoRoot;
  list.installed[0].folderVersion = expectedVersion();
  let state = setup.evaluateClaudeToolkitPluginState(list, { repoRoot });
  assert.deepEqual(state.errors, [], 'the copy Claude Code runs is current and enforced');
  assert.equal(state.ok, true);
  assert.equal(state.registeredVersion, old);
  assert.equal(state.registrationCurrent, false);
  assert.equal(state.registrationStale, true);
  assert.equal(state.canUpdateInPlace, true, 'plugin update rewrites the lagging registration');
  assert.match(state.registrationError, new RegExp(`registration still says ${escapeRegExp(old)} \\(stale\\)`));

  // The current list shape names no source path: the registry proves the marketplace folder; the
  // record's old version is the registration, reported stale.
  const pathLess = [{ id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`, version: old, scope: 'user', enabled: true,
    installPath: path.join(tmpRoot(), 'cache', old), readFromFolder: repoRoot, folderVersion: expectedVersion() }];
  const registryState = {
    knownMarketplaces: { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot } } },
    installedPlugins: { plugins: { [pathLess[0].id]: [{ scope: 'user', version: old, installPath: pathLess[0].installPath, gitCommitSha: 'b'.repeat(40) }] } },
    repoCommit: 'a'.repeat(40)
  };
  state = setup.evaluateClaudeToolkitPluginState(pathLess, { repoRoot, registryState });
  assert.deepEqual(state.errors, []);
  assert.equal(state.ok, true);
  assert.equal(state.sourceIdentity, 'claude-plugin-registry');
  assert.equal(state.registrationStale, true);
  assert.equal(state.canUpdateInPlace, true);

  // A record that matches the folder is a current registration, with nothing to update.
  const current = [{ ...pathLess[0], version: expectedVersion() }];
  const currentRegistry = { ...registryState, installedPlugins: { plugins: { [pathLess[0].id]: [{ ...registryState.installedPlugins.plugins[pathLess[0].id][0], version: expectedVersion() }] } } };
  state = setup.evaluateClaudeToolkitPluginState(current, { repoRoot, registryState: currentRegistry });
  assert.equal(state.ok, true);
  assert.equal(state.registrationCurrent, true);
  assert.equal(state.registrationStale, false);
  assert.equal(state.canUpdateInPlace, false);

  // The marketplace folder must still be the managed checkout.
  state = setup.evaluateClaudeToolkitPluginState(pathLess, { repoRoot, registryState: { ...registryState, knownMarketplaces: {} } });
  assert.equal(state.ok, false);
  assert.equal(state.canUpdateInPlace, false, 'a wrong source goes through the full install path, never plugin update');
});
