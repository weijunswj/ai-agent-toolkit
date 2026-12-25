'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex plugin setup whose add or remove stopped part-way, so the copy is missing, half-made or half-deleted: the
// next plain run finishes it with one fresh replacement, or stops and prints the command that gets it going again.
// Runs cut off after each step are in codex-setup-cut-off.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, bindingScenario, describeRun, repoRoot, runSetupVerify, runSetupWrite } = require('./support/fake-codex-cli.cjs');
const { assertFinished, cutOff } = require('./support/codex-cut-off.cjs');

const [MAJOR] = setup.EXPECTED_TOOLKIT_VERSION.split('.');

test('a run that ran out of time in its add, with the old copy already removed, is finished by the next one', () => {
  const scenario = bindingScenario({ installed: true, staleCache: true, behaviour: { addsLandNothing: 1 }, fake: { listOutlastsLimit: 'once' } });
  // The stand-in says when the limit passes, so no real time is waited for.
  const late = runSetupWrite(scenario.codexHome, scenario.fakeCodex, { addDeadlineMs: '60000', preload: 'codex-add-clock.cjs', timeout: 180000 });
  assert.equal(late.status, 1, describeRun(late));
  assert.match(late.stderr, /did not produce a verified install within 60000ms/);
  assert.equal(scenario.journal().status, 'failed-unverified');
  assertFinished(scenario, scenario.run());
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL, PLUGIN_ADD_CALL]);
  assert.equal(scenario.journal().previous_entry.carried_on, 'no-copy');
});

test('an add that left a half-made copy gets one fresh replacement, and that one is enough', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: `${MAJOR}.0.0`, behaviour: { brokenAdds: 1 } });
  assert.equal(scenario.run().status, 1);
  assertFinished(scenario, scenario.run());
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
  assert.equal(scenario.journal().previous_entry.carried_on, 'add-cut-part-way');
});

for (const [name, options] of [['an older version', { installedVersion: `${MAJOR}.0.0` }], ['the same version', { staleCache: true }]]) {
  test(`when the fresh copy is half-made too, setup from ${name} stops, and the command it prints gets it going again`, () => {
    const scenario = bindingScenario({ installed: true, ...options, behaviour: { brokenAdds: 2 } });
    assert.equal(scenario.run().status, 1);
    assert.equal(scenario.run().status, 1);
    const calls = scenario.calls();
    assert.equal(calls.length, 4, 'two replacements');
    const record = fs.readFileSync(setup.setupJournalPath(scenario.codexHome));
    const refused = scenario.run();
    assert.equal(refused.status, 1, describeRun(refused));
    assert.match(refused.stderr, /did not finish with verified readback.*Next: the one fresh copy that may follow a cut-off add was already begun/s);
    assert.deepEqual(scenario.calls(), calls, 'no third replacement');
    assert.deepEqual(fs.readFileSync(setup.setupJournalPath(scenario.codexHome)), record);
    const [, command] = /`codex (plugin remove [^`]+)`/.exec(refused.stderr);
    assert.equal(scenario.codex(command.split(' ')).status, 0);
    assertFinished(scenario, scenario.run());
  });
}

// Its hooks are good, so the copy verifies by its own shape, and only the comparison with this folder finds the gap.
test('a fresh copy that misses one script gets one fresh replacement, and that one is enough', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: `${MAJOR}.0.0`, behaviour: { addsMissScript: 1 } });
  assert.equal(scenario.run().status, 1);
  assertFinished(scenario, scenario.run());
  assert.equal(scenario.journal().previous_entry.carried_on, 'add-cut-part-way');
  assert.equal(scenario.calls().filter((call) => call === PLUGIN_ADD_CALL).length, 2);
});

for (const [name, options] of [['an older version', { installedVersion: `${MAJOR}.0.0` }], ['the same version', { staleCache: true }]]) {
  test(`when each fresh copy misses one script, setup from ${name} stops after the second`, () => {
    const scenario = bindingScenario({ installed: true, ...options, behaviour: { addsMissScript: 2 } });
    for (let run = 0; run < 2; run += 1) assert.match(scenario.run().stderr, /plugin add .* exited with 1; installed-state verification failed: .*toolkit-agent-control\.cjs/);
    const calls = scenario.calls();
    for (let again = 0; again < 2; again += 1) {
      assert.match(scenario.run().stderr, /Next: the one fresh copy that may follow a cut-off add was already begun.* Remove it with `codex plugin remove/);
      assert.deepEqual(scenario.calls(), calls, 'no third replacement');
    }
    assert.equal(calls.filter((call) => call === PLUGIN_ADD_CALL).length, 2);
  });

  // Whether setup ended with that remove or saw it fail, Codex still lists the copy.
  for (const ends of ['is cut off too', 'goes on and reports it']) {
    test(`a listed copy of ${name} that a stopped remove left half-deleted is replaced by the next run, when setup ${ends}`, () => {
      const scenario = bindingScenario({ installed: true, ...options, behaviour: { firstRemoveStopsPartWay: true } });
      if (ends === 'is cut off too') cutOff(scenario, 2, 'plugin remove');
      else assert.match(scenario.run().stderr, /plugin remove stopped by fixture/);
      assert.ok(['in-progress', 'failed-unverified'].includes(scenario.journal().status));
      assert.match(scenario.codex(['plugin', 'list', '--json']).stdout, /"installed": true/, 'the copy is still listed');
      assertFinished(scenario, scenario.run());
      assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
    });
  }
}

test('a record that `remove toolkit` left for an unfinished first install does not stop the next install', () => {
  const scenario = bindingScenario({ marketplaceRoot: '' });
  cutOff(scenario, 3, 'record marketplace-added');
  assert.equal(scenario.codex(['plugin', 'marketplace', 'remove', 'ai-agent-toolkit-local', '--json']).status, 0);
  assertFinished(scenario, scenario.run());
  assert.equal(scenario.journal().previous_entry.carried_on, 'nothing-installed');
  assert.deepEqual(scenario.calls().slice(-2), [`plugin marketplace add ${repoRoot}`, PLUGIN_ADD_CALL]);
});

test('--verify says that a step is open and starts nothing', () => {
  const scenario = bindingScenario({ installed: true, staleCache: true });
  cutOff(scenario, 1, 'record plugin-replacement');
  const record = fs.readFileSync(setup.setupJournalPath(scenario.codexHome));
  const verified = runSetupVerify(scenario.codexHome, scenario.fakeCodex);
  assert.equal(verified.status, 1);
  assert.deepEqual(scenario.calls(), []);
  assert.deepEqual(fs.readFileSync(path.join(scenario.codexHome, path.basename(setup.setupJournalPath(scenario.codexHome)))), record);
});
