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
