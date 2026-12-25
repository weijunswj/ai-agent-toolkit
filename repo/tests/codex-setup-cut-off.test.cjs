'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex plugin setup that is cut off after any of its steps is finished by the next plain run: the plugin is
// installed and current, no step is refused because of the record the cut run left, and that record is kept. The move
// from another Toolkit folder has its own file (codex-setup-cut-off-rebind.test.cjs), and so have half-made and
// half-deleted copies (codex-setup-cut-off-copies.test.cjs).
const assert = require('node:assert/strict');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun } = require('./support/fake-codex-cli.cjs');
const { assertFinished, cutOff, runCutAfter, stepsOf } = require('./support/codex-cut-off.cjs');

const [MAJOR] = setup.EXPECTED_TOOLKIT_VERSION.split('.');
const REPLACE = ['record plugin-replacement', 'plugin remove', 'record plugin-add', 'plugin add at work', 'plugin add landed', 'record completed'];
const STARTS = [
  ['a stale copy of the same version', () => bindingScenario({ installed: true, staleCache: true }), REPLACE],
  ['an older version', () => bindingScenario({ installed: true, installedVersion: `${MAJOR}.0.0` }), REPLACE],
  ['a damaged copy of the same version', () => bindingScenario({ installed: true, brokenHooks: true }), REPLACE],
  ['a first install', () => bindingScenario({ marketplaceRoot: '' }),
    ['record marketplace-add', 'plugin marketplace add', 'record marketplace-added', ...REPLACE.filter((step) => step !== 'plugin remove')]]
];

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
