'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { FAKE_CONFIG_PREFIX, PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, bindingScenario, runSetupWrite, tmpRoot, treeDigest, writeFakeCodex, writeJson, writeOldMarketplace } = require('./support/fake-codex-cli.cjs');

// Marketplace-source binding safety: every destructive plugin or cache effect requires a positive,
// independently read binding of ai-agent-toolkit-local to the requested source.

function assertNoEffects(scenario, result, pattern) {
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  if (pattern) assert.match(result.stderr, pattern);
  assert.deepEqual(scenario.calls(), []);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore, 'plugin cache must be byte-identical');
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore, 'Codex config must be byte-identical');
  assert.equal(fs.readFileSync(scenario.sentinel, 'utf8'), 'unchanged\n');
  assert.equal(scenario.journal(), null, 'no setup journal is written before a native mutation starts');
}

test('source mismatch causes zero marketplace, plugin removal and cache effects', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot });
  const result = scenario.run();
  assertNoEffects(scenario, result, /already bound to a different source/i);
  assert.match(result.stderr, /No marketplace, plugin or cache changes were made/i);
  assert.match(result.stderr, /--rebind-marketplace-from/);
});

test('same-version stale cache under a different marketplace source is never removed', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, staleCache: true, marketplaceRoot: oldRoot });
  assertNoEffects(scenario, scenario.run(), /already bound to a different source/i);
});

test('rebind authority naming a different current source fails before any effect', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const wrongRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot });
  assertNoEffects(scenario, scenario.run(['--rebind-marketplace-from', wrongRoot]), /does not match the current marketplace source/i);
});

test('rebind refuses when the current source is there but cannot take the marketplace back', () => {
  const emptyOldRoot = tmpRoot();
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: emptyOldRoot });
  assertNoEffects(scenario, scenario.run(['--rebind-marketplace-from', emptyOldRoot]), /holds no Toolkit copy that setup could go back to/i);
});

test('rebind authority is rejected when the marketplace is already bound or absent', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const bound = bindingScenario({ installed: true, staleCache: true });
  assertNoEffects(bound, bound.run(['--rebind-marketplace-from', oldRoot]), /only applies when the marketplace is bound to a different source/i);
  const absent = bindingScenario({ marketplaceRoot: '' });
  assertNoEffects(absent, absent.run(['--rebind-marketplace-from', oldRoot]), /only applies when the marketplace is bound to a different source/i);
});

for (const [label, behaviour, pattern] of [
  ['native marketplace list fails', { marketplaceListFails: true }, /marketplace list --json failed/i],
  ['native marketplace list reports unexpected metadata', { marketplaceListExtraKey: true }, /unexpected native metadata/i],
  ['native marketplace list reports a duplicate identity', { duplicateMarketplaceEntry: true }, /ambiguous/i],
  ['config readback has duplicate marketplace sections', { duplicateConfigSection: true }, /ambiguous/i],
  ['config readback disagrees with the native source', { configSourceOverride: 'C:/somewhere-else' }, /config readback .*does not match/i],
  ['config readback reports an unsupported source type', { configSourceType: 'git' }, /unsupported source type/i],
  ['installed plugin reports a different marketplace source', { pluginMarketplaceSourceOverride: 'C:/somewhere-else' }, /installed plugin marketplace source/i]
]) {
  test(`unverifiable binding (${label}) causes zero plugin removals and cache writes`, () => {
    const scenario = bindingScenario({ installed: true, staleCache: true, behaviour });
    assertNoEffects(scenario, scenario.run(), pattern);
  });
}

test('a refused marketplace add for an absent marketplace stops before plugin installation', () => {
  const scenario = bindingScenario({ marketplaceRoot: '', behaviour: { marketplaceAddFails: true } });
  const result = scenario.run();
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [`plugin marketplace add ${repoRoot}`]);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
  assert.equal(scenario.journal().status, 'failed-no-effect');
});

test('a marketplace add that binds an unexpected source stops before plugin installation', () => {
  const elsewhere = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ marketplaceRoot: '', behaviour: { marketplaceAddBindsElsewhere: elsewhere } });
  const result = scenario.run();
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [`plugin marketplace add ${repoRoot}`]);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  assert.equal(scenario.journal().status, 'failed-unverified');
});

test('a marketplace add that landed with an error stops that run, and the next one goes on without a second add', () => {
  const scenario = bindingScenario({ marketplaceRoot: '', behaviour: { marketplaceAddExitsAfterEffect: true } });
  const first = scenario.run();
  assert.equal(first.status, 1, `${first.stdout}\n${first.stderr}`);
  assert.deepEqual(scenario.calls(), [`plugin marketplace add ${repoRoot}`]);
  assert.equal(scenario.journal().status, 'failed-unverified');
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  const second = scenario.run();
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
  assert.deepEqual(scenario.calls(), [`plugin marketplace add ${repoRoot}`, PLUGIN_ADD_CALL], 'the marketplace reads back as bound, so it is not added again');
  assert.equal(scenario.journal().previous_entry.carried_on, 'no-copy');
});

test('a failed marketplace remove during rebind stops before add and plugin replacement', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot, behaviour: { marketplaceRemoveFails: true } });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), ['plugin marketplace remove ai-agent-toolkit-local']);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
  assert.equal(scenario.journal().status, 'failed-no-effect');
});

test('an ambiguous marketplace remove during rebind is never followed by add, rollback or plugin effects', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot, behaviour: { marketplaceRemoveExitsAfterEffect: true } });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), ['plugin marketplace remove ai-agent-toolkit-local']);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  const journal = scenario.journal();
  assert.equal(journal.status, 'failed-unverified');
  assert.equal(journal.rollback.marketplace_root, oldRoot);
  assert.match(result.stderr, new RegExp(`codex plugin marketplace add "${escapeForRegex(oldRoot)}" --json`));
  const retry = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(retry.status, 1);
  assert.deepEqual(scenario.calls(), ['plugin marketplace remove ai-agent-toolkit-local']);
});

test('a failed add after rebind remove restores the exact preimage and skips plugin replacement', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot, behaviour: { marketplaceAddFailsForRoot: repoRoot } });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [
    'plugin marketplace remove ai-agent-toolkit-local',
    `plugin marketplace add ${repoRoot}`,
    `plugin marketplace add ${oldRoot}`
  ]);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
  assert.equal(scenario.journal().status, 'rolled-back');
  assert.match(result.stderr, /restored the previous marketplace source/i);
});

test('already-correct registration performs no marketplace add and no effects when current', () => {
  const scenario = bindingScenario({ installed: true });
  const result = scenario.run();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), []);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
  assert.equal(JSON.parse(result.stdout).marketplace_transition, 'none');
});

test('already-correct registration replaces a stale cache exactly once without a duplicate add', () => {
  const scenario = bindingScenario({ installed: true, staleCache: true });
  const first = scenario.run();
  assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
  const second = scenario.run();
  assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL], 'idempotent replay adds no effects');
});

test('exactly one permitted plugin replacement succeeds under a positively verified binding', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12' });
  const result = scenario.run();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.deepEqual(setup.verifyInstalledCacheFreshness(summary.cache_root, repoRoot), []);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8').startsWith(FAKE_CONFIG_PREFIX), true, 'unrelated config is preserved');
  assert.equal(fs.readFileSync(scenario.sentinel, 'utf8'), 'unchanged\n');
  assert.equal(scenario.journal().status, 'completed');
});

test('gated rebind performs one marketplace transition and one plugin replacement with readback', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [
    'plugin marketplace remove ai-agent-toolkit-local',
    `plugin marketplace add ${repoRoot}`,
    PLUGIN_REMOVE_CALL,
    PLUGIN_ADD_CALL
  ]);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.marketplace_transition, 'rebound');
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8').startsWith(FAKE_CONFIG_PREFIX), true);
  const journal = scenario.journal();
  assert.equal(journal.status, 'completed');
  assert.equal(journal.rollback.marketplace_root, oldRoot);
  const replay = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(replay.status, 1, 'a replayed rebind authority is refused once the binding is current');
  assert.equal(scenario.calls().length, 4);
});

test('a failed plugin add after verified removal preserves rollback state and unrelated content', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', behaviour: { pluginAddFails: true } });
  const result = scenario.run();
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
  const journal = scenario.journal();
  assert.equal(journal.status, 'failed-unverified');
  assert.equal(journal.preimage.installed_version, '2.10.12');
  assert.equal(journal.preimage.marketplace_root, repoRoot);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8').startsWith(FAKE_CONFIG_PREFIX), true);
  assert.equal(fs.readFileSync(scenario.sentinel, 'utf8'), 'unchanged\n');
  const retry = scenario.run();
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /plugin add .* exited with 1/, 'the next run tries once more and says why it failed');
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL, PLUGIN_ADD_CALL]);
  assert.equal(scenario.journal().status, 'failed-unverified');
});

test('plugin removal is never selected without a positively bound marketplace source', () => {
  const state = { installed: { pluginId: 'ai-agent-toolkit@ai-agent-toolkit-local' } };
  for (const status of ['absent', 'mismatch', 'ambiguous', 'unverifiable', undefined]) {
    assert.equal(setup.shouldRemoveBeforeInstall(state, { status }), false, String(status));
  }
  assert.equal(setup.shouldRemoveBeforeInstall(state, { status: 'bound' }), true);
  assert.equal(setup.shouldRemoveBeforeInstall({ installed: null }, { status: 'bound' }), false);
});

// A missing marketplace is a fresh install only when no Toolkit state survives. Leftover plugin config
// (enabled or disabled), an installed record or any retained cache means an earlier install exists,
// and the native plugin list hides that plugin once its marketplace is gone.
const ORPHANED_STATE = /is not configured, but this Codex home still holds Toolkit state/i;

function disableToolkitPlugin({ configPath }) {
  const text = fs.readFileSync(configPath, 'utf8');
  const disabled = text.replace(/(\[plugins\."ai-agent-toolkit@ai-agent-toolkit-local"\]\r?\n)enabled = true/, '$1enabled = false');
  assert.notEqual(disabled, text);
  fs.writeFileSync(configPath, disabled);
}

function nativeInstalledList(scenario) {
  const listed = spawnSync(process.execPath, [scenario.fakeCodex, 'plugin', 'list', '--json', '--available'], {
    env: { ...process.env, CODEX_HOME: scenario.codexHome },
    encoding: 'utf8',
    windowsHide: true
  });
  assert.equal(listed.status, 0, listed.stderr);
  return JSON.parse(listed.stdout).installed;
}

function placeAtCacheBase(cacheBase, create) {
  fs.mkdirSync(path.dirname(cacheBase), { recursive: true });
  create(cacheBase);
}

for (const [label, options] of [
  ['enabled plugin config and old cache', { installed: true, installedVersion: '2.10.12' }],
  ['disabled plugin config and old cache', { installed: true, installedVersion: '2.10.12', prepare: disableToolkitPlugin }],
  ['disabled plugin config without cache', { prepare: ({ configPath }) => fs.appendFileSync(configPath, '\n[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]\nenabled = false\n') }],
  ['old versioned cache only', { cacheOnly: true, installedVersion: '2.10.12' }],
  ['same-version stale cache only', { cacheOnly: true, staleCache: true }],
  ['Toolkit cache path is a file', { prepare: ({ cacheBase }) => placeAtCacheBase(cacheBase, (target) => fs.writeFileSync(target, 'not a directory\n')) }],
  ['Toolkit cache path is a link', { prepare: ({ cacheBase }) => placeAtCacheBase(cacheBase, (target) => fs.symlinkSync(writeOldMarketplace(tmpRoot()), target, process.platform === 'win32' ? 'junction' : 'dir')) }]
]) {
  test(`absent marketplace with leftover Toolkit state (${label}) stops with zero effects`, () => {
    const scenario = bindingScenario({ marketplaceRoot: '', ...options });
    assert.deepEqual(nativeInstalledList(scenario), [], 'the native plugin list omits a plugin whose marketplace is gone');
    const result = scenario.run();
    assertNoEffects(scenario, result, ORPHANED_STATE);
    assert.match(result.stderr, /No marketplace, plugin or cache changes were made/i);
    assert.match(result.stderr, new RegExp(`put the marketplace back with \`codex plugin marketplace add "${escapeForRegex(repoRoot)}" --json\``));
  });
}

test('a truly fresh Codex home adds the marketplace once and installs once', () => {
  // An empty Toolkit cache directory holds no Toolkit state.
  const scenario = bindingScenario({ marketplaceRoot: '', prepare: ({ cacheBase }) => fs.mkdirSync(cacheBase, { recursive: true }) });
  const result = scenario.run();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [`plugin marketplace add ${repoRoot}`, PLUGIN_ADD_CALL]);
  assert.equal(JSON.parse(result.stdout).marketplace_transition, 'added');
  assert.equal(scenario.journal().status, 'completed');
  const replay = scenario.run();
  assert.equal(replay.status, 0, `${replay.stdout}\n${replay.stderr}`);
  assert.equal(JSON.parse(replay.stdout).marketplace_transition, 'none');
  assert.equal(scenario.calls().length, 2, 'a replay on the fresh install adds nothing');
});

test('a rebind whose marketplace remove also changes the plugin or cache stops before add', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot, behaviour: { marketplaceRemoveDropsPlugin: true } });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), ['plugin marketplace remove ai-agent-toolkit-local']);
  assert.match(result.stderr, /changed the Toolkit plugin config or cache/i);
  assert.match(result.stderr, new RegExp(`codex plugin marketplace add "${escapeForRegex(oldRoot)}" --json`));
  const journal = scenario.journal();
  assert.equal(journal.status, 'failed-unverified');
  assert.equal(journal.rollback.marketplace_root, oldRoot);
});

test('the gated rebind accepts its own verified intermediate absence exactly once', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot });
  const result = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const journal = scenario.journal();
  assert.deepEqual(journal.steps, ['marketplace-remove', 'marketplace-add', 'marketplace-rebound', 'plugin-replacement', 'plugin-add']);
  assert.match(journal.rollback.residue_sha256, /^[0-9a-f]{64}$/);
  assert.equal(journal.status, 'completed');
});

test('deleting an unresolved rebind journal never permits a replay over the leftover plugin and cache', () => {
  const oldRoot = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: oldRoot, behaviour: { marketplaceAddFailCount: 2 } });
  const interrupted = [
    'plugin marketplace remove ai-agent-toolkit-local',
    `plugin marketplace add ${repoRoot}`,
    `plugin marketplace add ${oldRoot}`
  ];
  const first = scenario.run(['--rebind-marketplace-from', oldRoot]);
  assert.equal(first.status, 1, `${first.stdout}\n${first.stderr}`);
  assert.deepEqual(scenario.calls(), interrupted);
  assert.equal(scenario.journal().status, 'failed-unverified');
  assert.equal(scenario.journal().rollback.marketplace_root, oldRoot);
  assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore, 'the failed rebind left the old cache in place');
  const configAfterFailure = fs.readFileSync(scenario.configPath, 'utf8');

  const blocked = scenario.run();
  assert.equal(blocked.status, 1, `${blocked.stdout}\n${blocked.stderr}`);
  assert.match(blocked.stderr, /did not finish with verified readback/i);
  assert.match(blocked.stderr, new RegExp(`codex plugin marketplace add "${escapeForRegex(oldRoot)}" --json`));
  assert.match(blocked.stderr, /Deleting or moving the journal does not authori[sz]e/i);
  assert.match(blocked.stderr, /keep it as recovery evidence/i);
  assert.doesNotMatch(blocked.stderr, /then remove .*journal/i);
  assert.deepEqual(scenario.calls(), interrupted);

  fs.rmSync(setup.setupJournalPath(scenario.codexHome));
  for (const extraArgs of [[], ['--rebind-marketplace-from', oldRoot]]) {
    const replay = scenario.run(extraArgs);
    assert.equal(replay.status, 1, `${replay.stdout}\n${replay.stderr}`);
    if (!extraArgs.length) assert.match(replay.stderr, ORPHANED_STATE);
    assert.deepEqual(scenario.calls(), interrupted, 'no native marketplace or plugin call after the journal was deleted');
    assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore, 'the old cache is preserved byte for byte');
    assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), configAfterFailure);
    assert.equal(scenario.journal(), null, 'no new setup journal is written');
  }
});

function escapeForRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Opt-in qualification against a real Codex CLI. Set CODEX_TOOLKIT_REAL_CODEX_CLI to the exact
// executable. It runs only against a fresh temporary CODEX_HOME and first proves the CLI honours it.
const REAL_CODEX_CLI = process.env.CODEX_TOOLKIT_REAL_CODEX_CLI || '';
const REAL_RUN = { timeout: 300000, addDeadlineMs: '240000' };

test('real Codex CLI: mismatch is refused with no effects, then the gated rebind replaces once', { skip: !REAL_CODEX_CLI && 'set CODEX_TOOLKIT_REAL_CODEX_CLI to qualify a real Codex CLI', timeout: 600000 }, () => {
  const codexHome = tmpRoot();
  const env = { ...process.env, CODEX_HOME: codexHome };
  const real = (args) => spawnSync(REAL_CODEX_CLI, args, { env, encoding: 'utf8', timeout: 300000, windowsHide: true, maxBuffer: setup.CODEX_JSON_MAX_OUTPUT_BYTES });
  const json = (args) => {
    const result = real([...args, '--json']);
    assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(json(['plugin', 'marketplace', 'list']), { marketplaces: [] }, 'the CLI must honour the fresh CODEX_HOME');

  const oldRoot = writeOldMarketplace(tmpRoot());
  writeJson(path.join(oldRoot, '.codex-plugin', 'plugin.json'), { name: 'ai-agent-toolkit', version: '2.10.12', description: 'previous generation fixture' });
  fs.writeFileSync(path.join(codexHome, 'config.toml'), '# user-owned comment\nmodel = "user-model"\n', 'utf8');
  json(['plugin', 'marketplace', 'add', oldRoot]);
  assert.equal(json(['plugin', 'add', 'ai-agent-toolkit@ai-agent-toolkit-local']).version, '2.10.12');
  assert.match(fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8'), /^# user-owned comment\nmodel = "user-model"\n/);

  const cacheBase = path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local');
  const configPath = path.join(codexHome, 'config.toml');
  const configBefore = fs.readFileSync(configPath, 'utf8');
  const cacheBefore = treeDigest(cacheBase);
  const refused = runSetupWrite(codexHome, REAL_CODEX_CLI, REAL_RUN);
  assert.equal(refused.status, 1, `${refused.stdout}\n${refused.stderr}`);
  assert.match(refused.stderr, /already bound to a different source/i);
  assert.equal(fs.readFileSync(configPath, 'utf8'), configBefore);
  assert.equal(treeDigest(cacheBase), cacheBefore);
  assert.equal(fs.existsSync(setup.setupJournalPath(codexHome)), false);

  const rebound = runSetupWrite(codexHome, REAL_CODEX_CLI, { ...REAL_RUN, extraArgs: ['--rebind-marketplace-from', oldRoot] });
  assert.equal(rebound.status, 0, `${rebound.stdout}\n${rebound.stderr}`);
  const summary = JSON.parse(rebound.stdout);
  assert.equal(summary.marketplace_transition, 'rebound');
  assert.equal(summary.version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.deepEqual(setup.verifyInstalledCacheFreshness(summary.cache_root, repoRoot), []);
  assert.equal(fs.existsSync(path.join(cacheBase, 'ai-agent-toolkit', '2.10.12')), false, 'exactly one replacement removed the old generation');
  assert.match(fs.readFileSync(configPath, 'utf8'), /^# user-owned comment\nmodel = "user-model"\n/);
  assert.equal(JSON.parse(fs.readFileSync(setup.setupJournalPath(codexHome), 'utf8')).status, 'completed');
  const listed = json(['plugin', 'marketplace', 'list']).marketplaces.filter((entry) => entry.name === 'ai-agent-toolkit-local');
  assert.equal(listed.length, 1);
  assert.equal(path.resolve(listed[0].root).toLowerCase(), repoRoot.toLowerCase());

  const configAfter = fs.readFileSync(configPath, 'utf8');
  const cacheAfter = treeDigest(cacheBase);
  const replay = runSetupWrite(codexHome, REAL_CODEX_CLI, REAL_RUN);
  assert.equal(replay.status, 0, `${replay.stdout}\n${replay.stderr}`);
  assert.equal(JSON.parse(replay.stdout).marketplace_transition, 'none');
  assert.equal(fs.readFileSync(configPath, 'utf8'), configAfter, 'an already-correct replay changes nothing');
  assert.equal(treeDigest(cacheBase), cacheAfter);
});


test('native plugin setup restores config bytes and holds its journal when Codex rejects the final config', () => {
  const codexHome = tmpRoot();
  const fakeCodex = writeFakeCodex(codexHome, { rejectConfigLoad: true });
  const file = path.join(codexHome, 'config.toml');
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const result = runSetupWrite(codexHome, fakeCodex);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /Codex rejected config.toml/);
  assert.match(result.stderr, /previous file was restored exactly|setup-created file was removed/);
  assert.match(result.stderr, /Native plugin or cache changes may remain/);
  if (before) assert.deepEqual(fs.readFileSync(file), before);
  else assert.equal(fs.existsSync(file), false);
  const journal = JSON.parse(fs.readFileSync(setup.setupJournalPath(codexHome), 'utf8'));
  assert.equal(journal.status, 'failed-unverified');
});
