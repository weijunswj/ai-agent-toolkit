'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// An approved move of Codex's Toolkit marketplace from another folder, cut off after each of its steps. Before it
// changed anything, the next plain run asks for the approval again and an approved one runs. Between the marketplace
// remove and add, setup refuses and prints the command that puts the old folder back. After that, a plain run finishes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, repoRoot, tmpRoot, writeOldMarketplace, writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');
const { cutOff, runCutAfter, stepsOf } = require('./support/codex-cut-off.cjs');

const STEPS = [
  ['record marketplace-remove', 'asks again'],
  ['plugin marketplace remove', 'refuses'],
  ['record marketplace-add', 'refuses'],
  ['plugin marketplace add', 'finishes'],
  ['record marketplace-rebound', 'finishes'],
  ['record plugin-replacement', 'finishes'],
  ['plugin remove', 'finishes'],
  ['record plugin-add', 'finishes'],
  ['plugin add at work', 'finishes'],
  ['plugin add landed', 'finishes'],
  ['record completed']
];

function rebind() {
  const from = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: from });
  return { from, scenario, approval: ['--rebind-marketplace-from', from] };
}

function assertFinished(scenario, result) {
  assert.equal(result.status, 0, describeRun(result));
  assert.equal(JSON.parse(result.stdout).version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.equal(scenario.journal().status, 'completed');
}

function assertAsksForApproval(scenario, result, from) {
  assert.equal(result.status, 1, describeRun(result));
  assert.match(result.stderr, /already bound to a different source/);
  assert.ok(result.stderr.includes(`--rebind-marketplace-from "${from}"`), 'and says how to approve it');
  assert.ok(['in-progress', 'failed-unverified'].includes(scenario.journal().status), 'a run that only asks leaves the record to the folder it is from');
}

test('the steps of a whole rebind are the ones cut off below', () => {
  const { scenario, approval } = rebind();
  const whole = runCutAfter(scenario, 0, approval);
  assert.equal(whole.status, 0, describeRun(whole));
  assert.deepEqual(stepsOf(scenario), STEPS.map(([step]) => step));
});

for (const [index, [step, then]] of STEPS.slice(0, -1).entries()) {
  test(`a rebind cut off after "${step}" (step ${index + 1}): the next plain run ${then}`, () => {
    const { from, scenario, approval } = rebind();
    cutOff(scenario, index + 1, step, approval);
    const calls = scenario.calls();
    const next = scenario.run();
    if (then === 'finishes') return assertFinished(scenario, next);
    if (then === 'refuses') {
      assert.equal(next.status, 1, describeRun(next));
      assert.match(next.stderr, /Next: the marketplace is missing, and the record is at a rebind that had not bound the new source yet/);
      const [, folder] = /Restore the previous source with `codex plugin marketplace add "([^"]+)" --json`/.exec(next.stderr);
      assert.equal(folder, from);
      assert.deepEqual(scenario.calls(), calls, 'setup itself starts nothing');
      assert.equal(scenario.journal().status, 'in-progress');
      assert.ok(next.stderr.includes(`If that folder is gone, add this Toolkit folder instead with \`codex plugin marketplace add "${repoRoot}" --json\``), next.stderr);
      // The printed command works, and the run after it says what is next.
      assert.equal(scenario.codex(['plugin', 'marketplace', 'add', folder, '--json']).status, 0);
      assertAsksForApproval(scenario, scenario.run(), from);
    } else {
      assertAsksForApproval(scenario, next, from);
      assert.deepEqual(scenario.calls(), calls, 'a plain run moves nothing');
    }
    assertFinished(scenario, scenario.run(approval));
  });
}

test('a rebind cut off with its old folder gone is finished from this folder, with the second command setup prints', () => {
  const { from, scenario, approval } = rebind();
  cutOff(scenario, 2, STEPS[1][0], approval);
  fs.rmSync(from, { recursive: true });
  const [, folder] = /If that folder is gone, add this Toolkit folder instead with `codex plugin marketplace add "([^"]+)" --json`/.exec(scenario.run().stderr);
  assert.equal(scenario.codex(['plugin', 'marketplace', 'add', folder, '--json']).status, 0);
  assertFinished(scenario, scenario.run());
});

// The record holds the limit of one fresh replacement for the folder that began it.
test('a plain run from another folder leaves the record of the folder that is bound as it was, byte for byte', () => {
  const { from, scenario } = rebind();
  writeUnfinishedReplacement(scenario.codexHome, { from: '2.10.11', to: '2.10.12', step: 'plugin-add', status: 'failed-unverified', requested: { marketplace_root: from }, previous_entry: { carried_on: 'add-cut-part-way' } });
  const record = fs.readFileSync(setup.setupJournalPath(scenario.codexHome));
  for (let run = 0; run < 2; run += 1) assertAsksForApproval(scenario, scenario.run(), from);
  assert.deepEqual(fs.readFileSync(setup.setupJournalPath(scenario.codexHome)), record);
});

test('a rebind cut off before it changed anything can be approved again at once', () => {
  const { scenario, approval } = rebind();
  cutOff(scenario, 1, STEPS[0][0], approval);
  assertFinished(scenario, scenario.run(approval));
  assert.equal(scenario.journal().previous_entry.carried_on, 'previous-source-bound');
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
