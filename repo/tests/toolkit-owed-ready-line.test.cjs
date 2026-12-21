'use strict';

// The turn-end owed check's ready line (repo/scripts/toolkit-owed-ready-line.cjs): which pull requests a gate
// launch is for (launchPrs). Every test builds its own temp home, checkout, transcript, desktop session files
// and fake GitHub (repo/tests/support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { CHILD, fixture, writeSide, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

// The reviewer's route, its model read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require(path.join(__dirname, '..', 'contracts', 'controller-kernel', 'stack-registry-v3.json'));
const stack = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY));

// Two builders on #1808, PR 1891 and PR 1892, both ready; then a review started an hour ago with `assignment`
// as its Assignment line and `text` as its brief's body. Returns the ready lines.
function readyLines(t, { assignment, text }) {
  const brief = ['Gate: G2', `Route: owner-claude opus ${stack.routes.BUILDER.model}/xhigh`, `Assignment: ${assignment}`, '', text].join('\n');
  const fx = fixture(t).controller();
  for (const n of [1, 2]) fx.launch(n, { gate: 'G1', hoursAgo: 5, brief: 'Assignment: g1-1808-a1' });
  fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo: 1,
    input: { initiation: 'user_asked', title: 'G2 #1808 S7', name: 'g2-1808-s7', prompt: brief },
    result: `Started session "G2 #1808 S7" (session_id: ${CHILD(51)}, name: g2-1808-s7). It runs on its own.` });
  fx.writeTranscript().net([]);
  fx.desktop({}, [builderDoc(1, { pr: 1891 }), builderDoc(2, { pr: 1892 })]);
  for (const n of [1, 2]) writeSide(fx, readyTurn({ n, text: returnText() }), { cli: builderCli(n) });
  return sectionOf(fx.run(), 'Ready for the next gate').split('\n').filter(line => line.startsWith('- '));
}
const LINE_1891 = '- PR #1891 (#1808) is ready for review at ccccccc; its review has not started';
const LINE_1892 = '- PR #1892 (#1808) is ready for review at ccccccc; its review has not started';

// PR 2079 G2 M2: a review for PR 1892 whose id, Assignment line and links name no pull request cites the
// sibling in its text. Red before: that mention matched it to PR 1891's builder, so PR 1891's line went silent
// though no review of it started.
test('red-first PR 2079 G2 M2: a review that only cites a sibling pull request in its brief text does not clear the sibling\'s line', t => {
  const assignment = 'g2-1808-s7 (issue weijunswj/ai-agent-toolkit#1808, round 1, full review)';
  assert.deepEqual(readyLines(t, { assignment, text: 'Full G2 review of the second slice at its head. It builds on the rows PR 1891 left open.' }), [LINE_1891, LINE_1892]);
  // Control: the Assignment line naming PR 1892 in plain text makes it that pull request's review.
  assert.deepEqual(readyLines(t, { assignment: assignment.replace('#1808, round 1', '#1808, PR 1892, round 1'), text: 'It builds on the rows PR 1891 left open.' }), [LINE_1891]);
});

// PR 2229 G2 M1: which closing words end a gate's turn as a result (firstClosing). Every line is the opening of a real
// closing of 20 Dec 2026 or before; red before: the reader matched "pass" and "fail" in any case anywhere, so a review's
// progress line read as its verdict, and a READY_FOR_G2 that still waits on CI read as a hand-over.
test('red-first PR 2229 G2 M1: progress lines are no closing, and verdicts and hand-overs in plain words still are', () => {
  const { firstClosing } = require('../scripts/toolkit-owed-ready-line.cjs');
  const closes = (text, gate) => firstClosing({ text }, [{ text }], { gate });
  for (const text of [
    'Head tests pass; the red-first run is still going in the background.',
    'Still on the checks: all five new hook rows pass on the new code and the four fixes fail on the old code as they should.',
    "Red-first: 33 of 270 fail on main's code, every new row test among them.",
    'Waiting for CI to pass before I post the verdict.',
    'Checks: 25 pass, 7 skipped, 0 failing. Main moved again (29a0ed5).',
  ]) assert.equal(closes(text, 'G2'), false, text);
  for (const text of ['READY_FOR_G2: waiting on CI at 0a5a3af before I hand over.', '**READY_FOR_G2:** not yet, CI is red at 0a5a3af.']) assert.equal(closes(text, 'G1'), false, text);
  for (const text of [
    'PASS at 0a5a3af.',
    'All four PRs pass their round 3 recheck: verdicts are posted.',
    'PR 2011 passed its delta review at 976bbd2 (RISKY): M1 and L1 are fixed, and their tests fail on the old code (28318b1).',
    'Both delta G2s pass, tier RISKY:',
    'The review is done: a pass with two small leftovers.',
  ]) assert.equal(closes(text, 'G2'), true, text);
  for (const text of ['READY_FOR_G2: I opened PR 5 at 0a5a3af with CI green.', '**READY_FOR_G2:** [PR 21](https://github.com/toolkit-test-fixture/owed/pull/21) at `0a5a3af`.']) assert.equal(closes(text, 'G1'), true, text);
});
