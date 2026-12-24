'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex plugin setup that is cut off after any of its steps is finished by the next plain run: the plugin is
// installed and current, no step is refused because of the record the cut run left, and that record is kept. The move
// from another Toolkit folder has its own file (codex-setup-cut-off-rebind.test.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, bindingScenario, describeRun, repoRoot, runSetupWrite } = require('./support/fake-codex-cli.cjs');
const { cutOff, runCutAfter, stepsOf } = require('./support/codex-cut-off.cjs');

const [MAJOR] = setup.EXPECTED_TOOLKIT_VERSION.split('.');
const REPLACE = ['record plugin-replacement', 'plugin remove', 'record plugin-add', 'plugin add at work', 'plugin add landed', 'record completed'];
const STARTS = [
  ['a stale copy of the same version', () => bindingScenario({ installed: true, staleCache: true }), REPLACE],
  ['an older version', () => bindingScenario({ installed: true, installedVersion: `${MAJOR}.0.0` }), REPLACE],
  ['a damaged copy of the same version', () => bindingScenario({ installed: true, brokenHooks: true }), REPLACE],
  ['a first install', () => bindingScenario({ marketplaceRoot: '' }),
    ['record marketplace-add', 'plugin marketplace add', 'record marketplace-added', ...REPLACE.filter((step) => step !== 'plugin remove')]]
];

function assertFinished(scenario, result) {
  assert.equal(result.status, 0, describeRun(result));
  assert.equal(JSON.parse(result.stdout).version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.equal(scenario.journal().status, 'completed');
  const again = scenario.run();
  assert.equal(again.status, 0, `and the run after it has nothing to do: ${describeRun(again)}`);
}

for (const [start, make, steps] of STARTS) {
  test(`the steps of a whole run from ${start} are the ones cut off below`, () => {
    const scenario = make();
    const whole = runCutAfter(scenario, 0);
    assert.equal(whole.status, 0, describeRun(whole));
    assert.deepEqual(stepsOf(scenario), steps);
  });
  // A run cut off after its last record has finished.
  for (const [index, step] of steps.slice(0, -1).entries()) {
    test(`from ${start}, a run cut off after "${step}" (step ${index + 1}) is finished by the next one`, () => {
      const scenario = make();
      const left = cutOff(scenario, index + 1, step);
      assert.equal(left.status, 'in-progress');
      const marketplaceAdds = scenario.calls().filter((call) => call.startsWith('plugin marketplace add')).length;
      assertFinished(scenario, scenario.run());
      const journal = scenario.journal();
      const kept = [journal, journal.previous_entry].find((entry) => entry?.started_at === left.started_at);
      assert.ok(kept, 'the record of the cut run is kept');
      assert.ok(['carried-on', 'completed'].includes(kept.status), kept.status);
      const added = scenario.calls().filter((call) => call.startsWith('plugin marketplace add')).length;
      if (marketplaceAdds) assert.equal(added, marketplaceAdds, 'a marketplace that landed is not added again');
    });
  }
}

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
  const verified = require('./support/fake-codex-cli.cjs').runSetupVerify(scenario.codexHome, scenario.fakeCodex);
  assert.equal(verified.status, 1);
  assert.deepEqual(scenario.calls(), []);
  assert.deepEqual(fs.readFileSync(path.join(scenario.codexHome, path.basename(setup.setupJournalPath(scenario.codexHome)))), record);
});
