'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup's time limit for `codex plugin add` can run out while a slow `codex plugin list` is still answering. That read
// began before the add ended, so setup reads the list once more before it calls the install failed. The stand-in's slow
// list and its add wait for each other, setup waits for the add to be at work, and the slow list says when the limit
// passes (support/codex-add-clock.cjs), so the order is the same however slowly a program starts, or its end is told.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { bindingScenario, describeRun, readFakeState, repoRoot, runSetupWrite, tmpRoot, writeFakeCodex, writeInstalledCache, writeOldMarketplace, writeUnfinishedReplacement, PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL } = require('./support/fake-codex-cli.cjs');
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { CONFIG_CHECK_LIMIT_MS } = require('../scripts/codex-config-load-check.cjs');
const { defineCodexSetup } = require('../scripts/setup-core-codex.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const LIMIT_MS = '60000'; // never waited for: the stand-in says when it has passed

function write(t, options) {
  const codexHome = tmpRoot();
  t.after(() => removeTempFolder(codexHome, { timeoutMs: 21_000 }));
  if (options.initialInstalled) {
    const cache = writeInstalledCache(codexHome);
    fs.appendFileSync(path.join(cache, 'repo', 'scripts', 'toolkit-agent-control.cjs'), '\n// stale cache\n');
  }
  if (options.endToldLate) fs.writeFileSync(path.join(codexHome, 'end-told-late'), '');
  const result = runSetupWrite(codexHome, writeFakeCodex(codexHome, { listOutlastsLimit: 'once', ...options }), { addDeadlineMs: LIMIT_MS, preload: 'codex-add-clock.cjs', timeout: 180000 });
  return {
    result,
    calls: readFakeState(codexHome).calls,
    // The plugin lists read once the add was at work, in order: each began `before` the add was done, `after` it, or
    // once setup had `seen` it end.
    lists: fs.readFileSync(path.join(codexHome, 'lists.log'), 'utf8').trim().split('\n')
  };
}

// LANDED: the add installed this version, so setup says so, whatever the slow list showed.
for (const [input, options, lists] of [
  // Called installed before the one more read too: with no Toolkit in the list, setup reads Codex's own config and the
  // installed copy. It could warn that an add which had long ended did not exit cleanly.
  ['the slow list shows the plugin as it was before', {}, ['before']],
  ['the same, for a stale copy that was removed first', { initialInstalled: true }, ['before']],
  ['the add never ends', { hangAfterInstall: true }, ['before']],
  // Called failed before the one more read.
  ['the slow list fails in the end', { listsFail: 'slow' }, ['before', 'seen']],
  ['the slow list fails in the end, and a busy computer tells setup late that the add ended', { listsFail: 'slow', endToldLate: true }, ['before', 'seen']],
  ['the slow list fails in the end, and the add never ends', { listsFail: 'slow', hangAfterInstall: true }, ['before', 'after']],
  // An add that landed its install and did not end well is still said, however it is found out.
  ['the add ends with an error after its install', { exitCodeAfterInstall: 1 }, ['before']],
  ['the slow list fails in the end, and the add ends with an error after its install', { listsFail: 'slow', exitCodeAfterInstall: 1 }, ['before', 'seen']],
  // The add ended before setup looked at the files behind its first list. With the add after that look it is a failure (NO
  // MORE, below).
  ['the lists after the first fail, and none is needed', { listsFail: 'later' }, ['before']]
]) test(`an install that landed is not called failed when the list outlasts the limit: ${input}`, (t) => {
  const run = write(t, options);
  assert.equal(run.result.status, 0, describeRun(run.result));
  const summary = JSON.parse(run.result.stdout);
  assert.equal(summary.version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.deepEqual(summary.warnings, options.hangAfterInstall || options.exitCodeAfterInstall ? [`codex ${PLUGIN_ADD_CALL} --json did not exit cleanly, but installed-state verification passed`] : []);
  assert.deepEqual(run.lists, lists);
  assert.equal(run.calls.filter((call) => call === PLUGIN_ADD_CALL).length, 1);
  assert.equal(run.calls.filter((call) => call === PLUGIN_REMOVE_CALL).length, options.initialInstalled ? 1 : 0);
});

// NOT LANDED: what must still fail at the limit, and did before the one more read. READ MORE: the last read began before
// the add ended, so one more read, and only one, may call it installed. NO MORE: the read that outlasts the limit began
// after setup saw the add end, so that read decides and none follows it. The add changes nothing before setup has looked at
// the installed files once, which the start of its second list shows.
const LIMIT = /did not produce a verified install within 60000ms; installed-state verification failed: /;
for (const [place, input, options, failure] of [
  ['READ MORE', 'plain: the add ended and installed nothing', { addLandsNothing: true }, LIMIT],
  ['READ MORE', 'a second slow list behind the first', { addLandsNothing: true, listOutlastsLimit: 'always' }, LIMIT],
  ['READ MORE', 'the add never ends and installed nothing', { addLandsNothing: true, hangAfterInstall: true }, LIMIT],
  ['READ MORE', 'the add installed an old version', { addedVersion: '2.4.0', omitSessionStart: true }, LIMIT],
  ['READ MORE', 'the one more read fails', { listsFail: 'all' }, /plugin list --json --available failed: Error: plugin list refused by fixture/],
  ['READ MORE', 'the add ended with an error', { behaviour: { pluginAddFails: true } }, /plugin add .* exited with 1; installed-state verification failed: /],
  ['READ MORE', 'the add ended with an error, and a busy computer tells setup so late', { behaviour: { pluginAddFails: true }, endToldLate: true }, /plugin add .* exited with 1; installed-state verification failed: /],
  ['NO MORE', 'plain: the add ended and installed nothing', { addLandsNothing: true, listOutlastsLimit: 'seen' }, LIMIT],
  ['NO MORE', 'the add installed an old version', { addedVersion: '2.4.0', omitSessionStart: true, listOutlastsLimit: 'seen' }, LIMIT],
  ['NO MORE', 'the reads after the add fail', { listsFail: 'all', listOutlastsLimit: 'seen' }, /plugin list refused by fixture/],
  ['NO MORE', 'one read answers and the ones after it fail, so the failure is what is said', { listsFail: 'later', listOutlastsLimit: 'seen' }, /verification failed: codex plugin list --json --available failed: Error: plugin list refused by fixture/],
  ['NO MORE', 'the add ended with an error', { behaviour: { pluginAddFails: true }, listOutlastsLimit: 'seen' }, /plugin add .* exited with 1; /]
]) test(`${place}: ${input}: still called failed`, (t) => {
  const run = write(t, options);
  assert.equal(run.result.status, 1, describeRun(run.result));
  assert.match(run.result.stderr, failure);
  if (place === 'READ MORE') assert.deepEqual(run.lists, ['before', options.hangAfterInstall ? 'after' : 'seen'], 'one read more, and only one');
  else {
    assert.deepEqual(run.lists.slice(0, 2), ['before', 'before'], `the add waits for the second read: ${run.lists}`);
    assert.deepEqual([run.lists.at(-1), run.lists.filter((began) => began === 'seen').length], ['seen', 1], `no read after the one that decides: ${run.lists}`);
  }
});

// The outer limit. A run ended after the plugin remove leaves no plugin until the next one installs it, so the limit must
// hold every step at its own longest. What it counts is read from how it grows; what a run needs is counted from a run.
const NAMES = { add: 'CODEX_TOOLKIT_CODEX_PLUGIN_ADD_DEADLINE_MS', call: 'CODEX_TOOLKIT_CODEX_CLI_TIMEOUT_MS' };
function limitWith(values, budget, cli = 'some-codex') {
  const saved = Object.values(NAMES).map((name) => [name, process.env[name]]);
  try {
    for (const [key, name] of Object.entries(NAMES)) process.env[name] = String(values[key]);
    return setup[budget](cli);
  } finally {
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
}
const countedCalls = (budget) => (limitWith({ add: 1000, call: 3000 }, budget) - limitWith({ add: 1000, call: 2000 }, budget)) / 1000;

// Every Codex call of one write up to its `plugin add`, the two that find the CLI and check the config left out.
function callsBeforeAdd(scenario, extraArgs) {
  const result = runSetupWrite(scenario.codexHome, scenario.fakeCodex, { extraArgs, preload: 'codex-add-clock.cjs', timeout: 180000 });
  assert.equal(result.status, 0, describeRun(result));
  const calls = fs.readFileSync(path.join(scenario.codexHome, 'all-calls.log'), 'utf8').trim().split('\n').filter((call) => !/^(__render-config|app-server|plugin --help)/.test(call));
  const add = calls.findIndex((call) => call.startsWith('plugin add '));
  assert.ok(add > 0, calls.join('; '));
  return add;
}
const stale = { installed: true, staleCache: true };
for (const [input, start, calls] of [
  ['a first install', () => [bindingScenario({ marketplaceRoot: '' })], 6],
  ['a stale copy to remove', () => [bindingScenario(stale)], 6],
  ['a stale copy, with a step left unfinished before', () => {
    const scenario = bindingScenario({ installed: true, installedVersion: '3.0.2' });
    writeUnfinishedReplacement(scenario.codexHome, { from: '3.0.0', to: '3.0.1' });
    return [scenario];
  }, 9],
  ['a rebind with a stale copy to remove', () => {
    const from = writeOldMarketplace(tmpRoot());
    return [bindingScenario({ ...stale, marketplaceRoot: from }), ['--rebind-marketplace-from', from]];
  }, 10],
  ['a rebind with a stale copy to remove, after one that was cut off', () => {
    const from = writeOldMarketplace(tmpRoot());
    const scenario = bindingScenario({ ...stale, marketplaceRoot: from });
    writeUnfinishedReplacement(scenario.codexHome, { from: setup.EXPECTED_TOOLKIT_VERSION, to: setup.EXPECTED_TOOLKIT_VERSION, step: 'marketplace-remove', rollback: from });
    return [scenario, ['--rebind-marketplace-from', from]];
  }, 11],
]) test(`the outer limit of a setup run counts every Codex call before the add: ${input}`, () => {
  assert.equal(callsBeforeAdd(...start()), calls);
  assert.ok(countedCalls('writeBudgetMs') >= calls + 2, 'and the list under way at the add\'s limit, and the one after it');
});

test('the outer limits of a setup run count each other step at its own longest', () => {
  const values = { add: 1000, call: 1000 };
  for (const budget of ['verifyBudgetMs', 'writeBudgetMs']) {
    assert.equal(limitWith(values, budget, 'another-codex') - limitWith(values, budget, ''), 10000, `${budget}: each Codex program that may be tried`);
  }
  assert.equal(countedCalls('verifyBudgetMs'), 1);
  assert.equal(limitWith({ add: 9000, call: 1000 }, 'writeBudgetMs') - limitWith(values, 'writeBudgetMs'), 8000, 'the add');
  const rest = limitWith(values, 'writeBudgetMs') - limitWith(values, 'verifyBudgetMs') - 1000 - (countedCalls('writeBudgetMs') - 1) * 1000;
  assert.equal(rest, CONFIG_CHECK_LIMIT_MS, 'the config check');
});

test('setup gives the plugin script those limits, for the CLI it was told to use', () => {
  const ran = [];
  const summary = { installed: true, enabled: true, current: true, cache_root: 'some-cache', version: setup.EXPECTED_TOOLKIT_VERSION };
  const { runCodexNativePluginSetup } = defineCodexSetup({
    expectedToolkitVersion: () => setup.EXPECTED_TOOLKIT_VERSION,
    nodeScriptArgs: (script, args) => [script, ...args],
    runNativePluginJsonPhase: (phase) => { ran.push(phase); return ran.length === 1 ? null : summary; }
  });
  runCodexNativePluginSetup({ repoRoot, codexCli: 'some-codex' });
  assert.deepEqual(ran.map((phase) => [phase.args[1], phase.timeout]), [
    ['--verify', setup.verifyBudgetMs('some-codex')], ['--write', setup.writeBudgetMs('some-codex')], ['--verify', setup.verifyBudgetMs('some-codex')]
  ]);
});
