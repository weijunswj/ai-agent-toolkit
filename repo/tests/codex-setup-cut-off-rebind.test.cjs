'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// An approved move of Codex's Toolkit marketplace from another folder, cut off after each of its steps. Before it
// changed anything, the next plain run asks for the approval again and an approved one runs. Between the marketplace
// remove and add, setup refuses and prints the command that puts the old folder back. After that, a plain run finishes.
const assert = require('node:assert/strict');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, tmpRoot, writeOldMarketplace } = require('./support/fake-codex-cli.cjs');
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
  assert.equal(scenario.journal().status, 'carried-on', 'no step is left open');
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
      assert.match(next.stderr, /Next: the rebind stopped after it took the previous marketplace source away/);
      const [, folder] = /Restore it with `codex plugin marketplace add "([^"]+)" --json`/.exec(next.stderr);
      assert.equal(folder, from);
      assert.deepEqual(scenario.calls(), calls, 'setup itself starts nothing');
      assert.equal(scenario.journal().status, 'in-progress');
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

test('a rebind cut off before it changed anything can be approved again at once', () => {
  const { scenario, approval } = rebind();
  cutOff(scenario, 1, STEPS[0][0], approval);
  assertFinished(scenario, scenario.run(approval));
  assert.equal(scenario.journal().previous_entry.carried_on, 'previous-source-bound');
});
