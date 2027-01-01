'use strict';

// The turn-end owed check's ready line (repo/scripts/toolkit-owed-ready-line.cjs): which pull requests a gate
// launch is for (launchPrs). Every test builds its own temp home, checkout, transcript, desktop session files
// and fake GitHub (repo/tests/support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { CHILD, PUSH, fixture, writeSide, returnText, readyTurn, builderCli, builderDoc, sectionOf } = require('./support/owed-check-fixture.cjs');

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

// #1807 row 219 (closesGate): a return that is passed over as quoted may be the chat's own, behind a code
// block that was never closed. It is no hand-over, and the controller is still told that the turn ended with a result.
test('red-first and break list (#1807 row 219): a turn whose only return stands in a code block or a comment is listed as a result, whatever else it did', t => {
  const F = '```', back = id => returnText({ id, verdict: id.startsWith('g0') ? 'PLAN_READY' : 'WAITING_OWNER' }).replace('Ready for review.\n\n', '');
  const FORMS = {
    'behind a block that is never closed': text => `All done.\n\n${F}\nnpm test\n\n${text}`, 'in a longer code block': text => `All done.\n\n${F}${F}\n${text}\n${F}${F}`,
    'in a comment': text => `All done.\n\n<!--\n${text}\n-->`, 'two of them': text => `All done.\n\n~~~\n${text}\n\n${text}\n~~~`,
  };
  const end = (gate, text, calls) => {
    const fx = fixture(t).controller().launch(1, { gate, hoursAgo: 5, brief: `Assignment: ${gate.toLowerCase()}-11-a1` });
    fx.writeTranscript().net([]).desktop({}, [builderDoc(1)]);
    writeSide(fx, readyTurn({ n: 1, text, calls }), { cli: builderCli(1) });
    const result = fx.run();
    return { ready: sectionOf(result, 'Ready for the next gate'), listed: sectionOf(result, 'Session results not acted on') };
  };
  const wrong = [];
  for (const [gate, id] of [['G0', 'g0-11-r1'], ['G1', 'g1-11-r1'], ['G2', 'g2-11-r1']]) for (const [form, put] of Object.entries(FORMS)) for (const calls of [[], [PUSH]]) {
    const { ready, listed } = end(gate, put(back(id)), calls);
    if (ready || !/^- .*its turn ended at/m.test(listed)) wrong.push(`${gate}, ${form}, ${calls.length} calls: ${ready || listed || 'nothing said'}`);
  }
  assert.deepEqual(wrong, []);
  // Of its own and beside a quoted one it is the ready line, as before.
  const quoted = FORMS['two of them'](back('g0-10-r1')), own = back('g0-11-r1');
  for (const text of [`${quoted}\n\n${own}`, `${own}\n\n${quoted}`]) {
    const { ready, listed } = end('G0', text, []);
    assert.match(ready, /plan is ready \(g0-11-r1\)/);
    assert.equal(listed, '');
  }
});

// The same behind an earlier hand-over (PR 2514 G2 round 3, siblings): a plain return given again is told by the ready line, and a
// quoted one at the same commit was told by nothing once an order came between.
test('red-first (#1807 row 219): a quoted return is listed at the same commit as an earlier hand-over too', t => {
  const { HANDED, LOOK, ORDER, OTHER, chat, turn, waiterOf } = require('./support/chat-standing.cjs');
  const { READY_HEAD } = require('./support/owed-check-fixture.cjs');
  const quoted = text => `All done.\n\n\`\`\`\nnpm test\n\n${text}`, again = head => returnText({ id: 'g1-1-r2', head });
  const says = (text, calls, head = READY_HEAD) => waiterOf(chat(t, [...turn(120, HANDED), ...turn(30, text, { calls, sent: 41 })], { head, sent: [[41, ORDER]] })).read({ checks: true }).items
    .map(({ section, text: said }) => `${section}${/its turn ended at/.test(said) ? ', this turn' : ''}`);
  for (const [name, text, calls, head] of [['a new return', again(READY_HEAD), []], ['a new return after a look', again(READY_HEAD), [LOOK]], ['the same return', HANDED, []], ['at another commit', again(OTHER), [], OTHER]]) {
    assert.deepEqual(says(quoted(text), calls, head), ['result, this turn'], name);
    assert.deepEqual(says(text, calls, head), ['ready'], `${name}, plain`);
  }
});
