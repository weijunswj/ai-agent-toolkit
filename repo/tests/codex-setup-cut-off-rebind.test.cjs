'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// An approved move of Codex's Toolkit marketplace from another folder, cut off after each of its steps. Before it
// changed anything, the next plain run asks for the approval again and an approved one runs. Between the marketplace
// remove and add, setup refuses and prints the command that puts the old folder back. After that, a plain run finishes. A step
// that a record holds open from elsewhere has its own file (codex-setup-cut-off-open-step.test.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const { describeRun, repoRoot } = require('./support/fake-codex-cli.cjs');
const { cutOff, runCutAfter, stepsOf } = require('./support/codex-cut-off.cjs');
const { assertAsksForApproval, assertFinished, rebind } = require('./support/codex-rebind.cjs');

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

test('a rebind cut off before it changed anything can be approved again at once', () => {
  const { scenario, approval } = rebind();
  cutOff(scenario, 1, STEPS[0][0], approval);
  assertFinished(scenario, scenario.run(approval));
  assert.equal(scenario.journal().previous_entry.carried_on, 'previous-source-bound');
});
