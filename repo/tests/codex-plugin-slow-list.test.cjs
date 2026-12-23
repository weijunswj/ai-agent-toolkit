'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup's time limit for `codex plugin add` can run out while a slow `codex plugin list` is still answering. That read
// began before the add ended, so setup reads the list once more before it calls the install failed. The stand-in's slow
// list and its add wait for each other, so the order is the same on any computer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { describeRun, readFakeState, runSetupWrite, tmpRoot, writeFakeCodex, writeInstalledCache, PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL } = require('./support/fake-codex-cli.cjs');
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const LIMIT_MS = '1500';

function write(t, options) {
  const codexHome = tmpRoot();
  t.after(() => removeTempFolder(codexHome, { timeoutMs: 21_000 }));
  if (options.initialInstalled) {
    const cache = writeInstalledCache(codexHome);
    fs.appendFileSync(path.join(cache, 'repo', 'scripts', 'toolkit-agent-control.cjs'), '\n// stale cache\n');
  }
  const result = runSetupWrite(codexHome, writeFakeCodex(codexHome, { listOutlastsLimit: 'once', ...options }), { addDeadlineMs: LIMIT_MS });
  return {
    result,
    calls: readFakeState(codexHome).calls,
    // The plugin lists read once the add was at work, in order: each began `before` or `after` the add was done.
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
  ['the slow list fails in the end', { listsFail: 'slow' }, ['before', 'after']],
  ['the slow list fails in the end, and the add never ends', { listsFail: 'slow', hangAfterInstall: true }, ['before', 'after']],
  // An add that landed its install and did not end well is still said, however it is found out.
  ['the add ends with an error after its install', { exitCodeAfterInstall: 1 }, ['before']],
  ['the slow list fails in the end, and the add ends with an error after its install', { listsFail: 'slow', exitCodeAfterInstall: 1 }, ['before', 'after']]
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
// the add ended, so one more read, and only one, may call it installed. NO MORE: the last read began after it ended, so
// that read decides.
const LIMIT = /did not produce a verified install within 1500ms; installed-state verification failed: /;
for (const [place, input, options, failure] of [
  ['READ MORE', 'plain: the add ended and installed nothing', { addLandsNothing: true }, LIMIT],
  ['READ MORE', 'a second slow list behind the first', { addLandsNothing: true, listOutlastsLimit: 'always' }, LIMIT],
  ['READ MORE', 'the add installed an old version', { addedVersion: '2.4.0', omitSessionStart: true }, LIMIT],
  ['READ MORE', 'the one more read fails', { listsFail: 'all' }, /plugin list --json --available failed: Error: plugin list refused by fixture/],
  ['READ MORE', 'the add ended with an error', { behaviour: { pluginAddFails: true } }, /plugin add .* exited with 1; installed-state verification failed: /],
  ['NO MORE', 'plain: the add ended and installed nothing', { addLandsNothing: true, listOutlastsLimit: '' }, LIMIT],
  ['NO MORE', 'the add installed an old version', { addedVersion: '2.4.0', omitSessionStart: true, listOutlastsLimit: '' }, LIMIT],
  ['NO MORE', 'the reads after the add fail', { listsFail: 'all', listOutlastsLimit: '' }, /plugin list refused by fixture/],
  ['NO MORE', 'one read answers and the ones after it fail, so the failure is what is said', { listsFail: 'later', listOutlastsLimit: '' }, /verification failed: codex plugin list --json --available failed: Error: plugin list refused by fixture/],
  ['NO MORE', 'the add ended with an error', { behaviour: { pluginAddFails: true }, listOutlastsLimit: '' }, /plugin add .* exited with 1; /]
]) test(`${place}: ${input}: still called failed`, (t) => {
  const run = write(t, options);
  assert.equal(run.result.status, 1, describeRun(run.result));
  assert.match(run.result.stderr, failure);
  if (place === 'READ MORE') assert.ok(run.lists.filter((began) => began === 'after').length <= 1, `at most one read more: ${run.lists}`);
});

test('the outer limit of a setup run leaves room for the list under way at the add\'s limit and the one after it', () => {
  const names = ['CODEX_TOOLKIT_CODEX_PLUGIN_ADD_DEADLINE_MS', 'CODEX_TOOLKIT_CODEX_CLI_TIMEOUT_MS'];
  const saved = names.map((name) => process.env[name]);
  try {
    process.env[names[0]] = '7000';
    process.env[names[1]] = '900';
    assert.equal(setup.writeBudgetMs(), 7000 + 2 * 900 + 60000);
  } finally {
    names.forEach((name, index) => { if (saved[index] === undefined) delete process.env[name]; else process.env[name] = saved[index]; });
  }
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-core-codex.cjs'), 'utf8');
  assert.match(source, /setupCodexArgs\(args, '--write'\),\s+cwd: args\.repoRoot,\s+timeout: writeBudgetMs\(\)/);
});
