'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A record that holds a step open from before: another Toolkit folder left it, or Toolkit was removed from the home after
// it. It holds back neither an approval nor a new install. Moves cut off after each step are in
// codex-setup-cut-off-rebind.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, tmpRoot, writeOldMarketplace, writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');
const { assertAsksForApproval, assertFinished, rebind } = require('./support/codex-rebind.cjs');

// The record holds the limit of one fresh replacement for the folder that began it.
test('a plain run from another folder leaves the record of the folder that is bound as it was, byte for byte', () => {
  const { from, scenario } = rebind();
  writeUnfinishedReplacement(scenario.codexHome, { from: '2.10.11', to: '2.10.12', step: 'plugin-add', status: 'failed-unverified', requested: { marketplace_root: from }, previous_entry: { carried_on: 'add-cut-part-way' } });
  const record = fs.readFileSync(setup.setupJournalPath(scenario.codexHome));
  for (let run = 0; run < 2; run += 1) assertAsksForApproval(scenario, scenario.run(), from);
  assert.deepEqual(fs.readFileSync(setup.setupJournalPath(scenario.codexHome)), record);
});

// Toolkit was removed from the home after the rebind had landed: nothing is left to restore, so setup installs anew.
// Before: setup refused, and the first version of this rule blamed the rebind and asked for the old folder back.
for (const [step, status] of [['marketplace-rebound', 'in-progress'], ['plugin-replacement', 'in-progress'], ['plugin-add', 'in-progress'], ['plugin-add', 'failed-unverified']]) {
  test(`a rebind left open at "${step}" (${status}) in a home without Toolkit: the next plain run finishes`, () => {
    const scenario = bindingScenario({ marketplaceRoot: '' });
    writeUnfinishedReplacement(scenario.codexHome, { from: '2.10.12', to: setup.EXPECTED_TOOLKIT_VERSION, step, status, rollback: writeOldMarketplace(tmpRoot()) });
    assertFinished(scenario, scenario.run());
    assert.equal(scenario.journal().previous_entry.carried_on, 'nothing-installed');
  });
}

// Another Toolkit folder is bound and left its own step open. That record holds no approval back: a plain run asks for
// the rebind and an approved one runs. Before: both refused.
for (const [step, status, fields] of [
  ['plugin-replacement', 'in-progress', {}],
  ['plugin-add', 'failed-unverified', {}],
  ['marketplace-added', 'in-progress', {}],
  ['marketplace-rebound', 'in-progress', { rollback: 'C:/older toolkit' }],
  ['plugin-add', 'in-progress', { previous_entry: { carried_on: 'add-cut-part-way' } }]
]) {
  test(`a step another folder left open at "${step}" (${status}${Object.keys(fields).map((name) => `, ${name}`).join('')}): a plain run asks, an approved one finishes`, () => {
    for (const plainFirst of [true, false]) {
      const { from, scenario, approval } = rebind();
      writeUnfinishedReplacement(scenario.codexHome, { from: '2.10.11', to: '2.10.12', step, status, requested: { marketplace_root: from }, ...fields });
      if (plainFirst) {
        assertAsksForApproval(scenario, scenario.run(), from);
        assert.deepEqual(scenario.calls(), [], 'a plain run moves nothing');
      }
      const approved = scenario.run(approval);
      assertFinished(scenario, approved);
      if (!plainFirst) assert.equal(scenario.journal().previous_entry.carried_on, 'other-folder-bound');
    }
  });
}
