'use strict';

// What a start may say of the tasks ahead of it in the queue, and what it then owes them (#1808 row 298). The failure this
// prevents: a plan for the task at queue 15 passed the tasks at 10 and 12 with "has no builder chat open yet". Any words
// were a reason, so it started, and nothing then named the two: the next free lane went to a lower number again.
//
// Every row goes through the real assign, reopen, return and holder order commands on a fake GitHub and a scratch store.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const number = require('../../skills/github-program-reconciler/scripts/programme-number.cjs');
const holderOrder = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
const { LaneOrder } = require('../scripts/toolkit-owed-lane-order.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');

// Queue 1 is at work and may take another slice; 306 and 390 are the tasks passed over; 250 is the start.
const [LOW, SHORT, SKIP, START] = [210, 306, 390, 250];
const full = (...pairs) => ['--queue-full', pairs.map(([issue, why]) => `${issue}=${why}`).join('; ')];
const noChat = (...issues) => ['--queue-no-chat', issues.join(',')];
const GOOD = 'files g1-low';
function fixture() {
  const w = new LaneWorld({ tasks: [LOW, SHORT, SKIP, START] });
  w.gate(LOW, 'G1', 'g1-low');
  return w;
}
const start = (w, ...queue) => w.start(START, 'G0', w.id ?? 'g0-start', { queue });
const passes = (w, run) => { assert.equal(run.error, null, run.error?.message); return w; };
const refused = run => { assert.equal(run.error?.code, 'QUEUE_ORDER', run.error?.message || 'started'); return run.error.message; };
const queue = w => w.ok('show --queue');
// A holder order of one write: true, or why it is refused.
function orderCheck(op) {
  const now = '2026-12-23T00:00:00.000Z';
  const order = { schema: holderOrder.SCHEMA, order_id: 'order-1', parent_issue: 421, holder_session: 'controller-1', epoch: 1, record: 'INT-TK421-1', expires_at: '2026-12-23T01:00:00.000Z', ops: [op] };
  try { holderOrder.validateOrder(order, { nowMs: () => Date.parse(now) }); return true; } catch (error) { assert.equal(error.code, 'ORDER_INVALID', error.stack); return error.message; }
}
// The skipped start of the story: 390 had no chat, 306 and the task at work gave a reason.
const skipped = (w = fixture()) => passes(w, start(w, ...full([LOW, GOOD], [SHORT, 'waits 9.9.9']), ...noChat(SKIP)));
const owed = w => queue(w).queue.next === SKIP;

test('red-first (row 298): a missing chat is no reason to pass a task, in any words: the refusal names the task and what to do', () => {
  const w = fixture();
  const before = JSON.stringify(w.child(START));
  // Every wording the review of this change got past a check of words, alone and behind each choice.
  const words = ['has no builder chat open yet', 'its brief is not written', 'its go-ahead is not sent', 'its builder is still being set up', 'the app refused the start', 'nobody is building it', 'its window did not open', 'no slot in the app',
    'its next build is ready, but the app starts its chat only once the owner writes', 'a chat', 'its chat', 'chat 1'];
  for (const [i, why] of words.flatMap(text => ['', 'files ', 'pr ', 'building ', 'waits ', 'owner '].map(kind => kind + text)).entries()) {
    const { error } = start(w, ...full([LOW, GOOD], [SHORT, GOOD], [SKIP, why]));
    assert.equal(error?.code, 'USAGE', why);
    if (i === 0) assert.match(error.message, /^What --queue-full says of #390 is not one of its choices\. .* A chat that is not open yet is none of these: open that task's chat first, .* name the task in --queue-no-chat "<task>,<task>" instead, and it is owed the next free lane\.$/);
  }
  // One name alone reads as a build, and none of that name is at work.
  assert.match(refused(start(w, ...full([LOW, GOOD], [SHORT, GOOD], [SKIP, 'building chat']))), /#390: building chat: no such plan or build is at work on #390\. /);
  // The good answers are kept in the command it prints, and that task's chat is what to open.
  const message = refused(start(w, ...full([LOW, GOOD], [SHORT, 'waits 9.9.9'])));
  assert.ok(message.includes(`run assign --issue 250 --role G0 --assignment g0-start --queue-full "${LOW}=${GOOD}; ${SHORT}=waits 9.9.9; ${SKIP}=<choice>"`), message);
  assert.match(message, /A chat that is not open yet is none of these: open that task's chat first, at the next turn the app allows it, and give it this lane\./);
  assert.equal(JSON.stringify(w.child(START)), before, 'nothing written');
  passes(w, start(w, ...full([LOW, GOOD], [SHORT, 'waits 9.9.9']), ...noChat(SKIP)));
});

// #390 has PR 690 in review and a slice at work, #306 a plan; PR 141 of #390 merged.
function busy() {
  const w = new LaneWorld({ tasks: [LOW, SHORT, SKIP, START] });
  w.gate(LOW, 'G1', 'g1-low');
  w.gate(SHORT, 'G0', 'g0-short');
  w.built(SKIP, 690);
  w.gate(SKIP, 'G2', 'g2-690', { over: true });
  w.gate(SKIP, 'G1', 'g1-slice', { slice: 'b' });
  w.pr(141, [SKIP]);
  w.merged(141);
  w.pass(SKIP, 690, [141]);
  return w;
}
const HOLDS = {
  passes: ['files g1-low', 'files g0-short', 'files 690', 'files #690', 'pr 690', 'building g1-690', 'building g1-slice', 'building 690', 'waits 9.9.9', 'waits 10 pushes', 'waits 2027-01-05', 'owner', 'building g1-slice, waits 10 pushes, owner'],
  over: ['pr 141', 'files 141', 'building 141', 'pr 999', 'building g1-low', 'building g0-short', 'files g1-gone', 'building g2-690', 'waits 2025-01-05', 'building g1-slice, pr 141'],
};
for (const [kind, said] of Object.entries(HOLDS)) test(`red-first (row 298): what holds a task's rows, by what is at work: ${kind}`, () => {
  for (const why of said) {
    const w = busy();
    const run = start(w, ...full([LOW, GOOD], [SHORT, 'building g0-short'], [SKIP, why]));
    if (kind === 'passes') passes(w, run); else assert.match(refused(run), /#390: [^:]*: (?:no such|that day)[^;]*\. A lane takes .*390=<choice>"/, why);
  }
});

test('red-first (row 298): a skipped task is owed the next free lane, for every reader, until its own new plan or build starts', () => {
  const w = skipped();
  const entry = () => w.child(START).private.gate_sessions.at(-1);
  assert.equal(entry().reason, `skipped, no chat could open: #${SKIP}; queue ahead can take no more lanes: #${LOW} ${GOOD}; #${SHORT} waits 9.9.9`);
  assert.deepEqual(state.validateChild(w.child(START)), []);
  const shown = queue(w);
  assert.match(number.formatQueue(shown), /Next: #390\.\n3\. #390 .* owed the next free lane, as a start skipped it with no chat to open\n1\. #210 /);
  assert.ok(number.formatQueue(shown).includes(`#${START} g0-start: ${entry().reason}`), 'the start says why it went out of order');
  assert.deepEqual(w.cached().picks.slice(0, 2), [{ issue: SKIP, pr: null, owed: true }, { issue: LOW, pr: null, more: true }], 'the turn-end check reads the same order, #210 at work for another slice');
  w.lanes(2);
  assert.match(w.start(SHORT, 'G0', 'g0-short').error.message, /When a lane frees, it goes to #390 \(queue 3, skipped before with no chat to open\)\./);
  w.lanes(9);
  // It still is once the start that skipped it is over and its chat closed.
  w.ok(`return --issue ${START} --record r-start --assignment g0-start --at-head ${head(1)}`);
  w.ok(`gate-session --issue ${START} --assignment g0-start --closed`);
  assert.ok(owed(w), 'the chat of the start closed');
  // A lower number is asked about it, and its own start is asked about no lower number.
  assert.match(refused(w.start(SHORT, 'G0', 'g0-short', { queue: full([LOW, GOOD]) })), /#390 \(queue 3, skipped before with no chat to open\), #210 \(queue 1, at work\) come first, .* a task skipped before goes ahead of its group/);
  passes(w, w.start(SKIP, 'G0', 'g0-skip', { queue: [] }));
  assert.ok(!owed(w), 'paid by its own plan');
  assert.deepEqual(w.cached().picks.map(pick => [pick.issue, pick.owed]).filter(([, is]) => is), []);
  w.launched(SKIP, 'g0-skip');
  w.ok(`interrupt --issue ${SKIP} --reason over`);
  assert.equal(queue(w).queue.next, LOW, 'and it is back at its own number');
});

test('red-first (row 298): work already going on at a skipped task pays nothing; its next build does', () => {
  const w = new LaneWorld({ tasks: [LOW, SHORT, SKIP, START] });
  w.gate(LOW, 'G1', 'g1-low');
  w.built(SKIP, 140);
  skipped(w);
  const still = what => assert.ok(owed(w) || w.cached().chores.items.some(entry => entry.issue === SKIP), what);
  const debt = () => require('../../skills/github-program-reconciler/scripts/programme-queue-answers.cjs').owedFirst(w.docs(), 20).has(SKIP);
  w.reviewed(SKIP, 140, 'FAIL');
  assert.ok(debt(), 'a review');
  w.gate(SKIP, 'G1', 'g1-fix', { over: true, fix: 140, queue: [] });
  assert.ok(debt(), 'a fix round');
  assert.equal(w.child(SKIP).private.gate_sessions.at(-1).reason, 'goes on with work already started');
  w.gate(SKIP, 'G1', 'g1-fix-2', { over: true, queue: [] });
  assert.ok(debt(), 'the successor of a lost chat');
  w.launched(SKIP, 'g1-fix-2');
  w.ok(`gate-session --issue ${SKIP} --assignment g1-fix-2 --host codex-app --host-session chat-other --replace --reason wrong-chat`);
  assert.ok(debt(), 'a chat replaced on it');
  still('at work, it takes the next lane for another slice');
  w.gate(SKIP, 'G1', 'g1-more', { slice: 'more', queue: [] });
  assert.ok(!debt(), 'a new build');
});

// What the first start of a skipped task's own does to its debt, by how that start went on. Red at the first review of this change.
const STARTS = {
  'a plan interrupted before its chat opened': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.ok(`interrupt --issue ${SKIP} --reason no-chat`); }, true],
  'a build interrupted before its chat opened': [w => { w.gate(SKIP, 'G1', 'g1-a', { queue: [] }); w.ok(`interrupt --issue ${SKIP} --reason no-chat`); }, true],
  'a slice interrupted before its chat opened': [w => { w.gate(SKIP, 'G1', 'g1-a', { slice: 'a', queue: [] }); w.ok(`interrupt --issue ${SKIP} --slice a --reason no-chat`); }, true],
  'its successor never opened either': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.gate(SKIP, 'G0', 'g0-b', { over: true, queue: [] }); w.ok(`interrupt --issue ${SKIP} --reason no-chat`); }, true],
  'its successor is at work': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.gate(SKIP, 'G0', 'g0-b', { over: true, queue: [] }); }, false],
  'a plan at work, its chat not recorded yet': [w => w.gate(SKIP, 'G0', 'g0-a', { queue: [] }), false],
  'a plan interrupted after its chat opened': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.launched(SKIP, 'g0-a'); w.ok(`interrupt --issue ${SKIP} --reason over`); }, false],
  'a plan that returned with no chat recorded': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.back(SKIP, 'g0-a', head(1)); w.ok(`interrupt --issue ${SKIP} --reason over`); }, false],
  'started again after one that never opened': [w => { w.gate(SKIP, 'G0', 'g0-a', { queue: [] }); w.ok(`interrupt --issue ${SKIP} --reason no-chat`); w.gate(SKIP, 'G0', 'g0-b', { queue: [] }); }, false],
};
for (const [what, [steps, owes]] of Object.entries(STARTS)) test(`red-first (row 298): what a skipped task's own start pays: ${what}`, () => {
  const w = skipped();
  steps(w);
  assert.equal(require('../../skills/github-program-reconciler/scripts/programme-queue-answers.cjs').owedFirst(w.docs(), 20).has(SKIP), owes);
});

test('red-first (row 298): a fix round with no --for-pr is asked about no task ahead and pays nothing', () => {
  const w = new LaneWorld({ tasks: [LOW, SHORT, SKIP, START] });
  w.gate(LOW, 'G1', 'g1-low');
  w.built(SKIP, 140);
  skipped(w);
  w.reviewed(SKIP, 140, 'FAIL');
  w.gate(SKIP, 'G1', 'g1-fix', { over: true, queue: [] });
  assert.equal(w.child(SKIP).private.gate_sessions.at(-1).reason, 'goes on with work already started');
  assert.ok(require('../../skills/github-program-reconciler/scripts/programme-queue-answers.cjs').owedFirst(w.docs(), 20).has(SKIP));
  // After a review that passed only --for-pr can tell: the queue's refusal names it too.
  const passed = new LaneWorld({ tasks: [LOW, START] });
  passed.built(START, 150);
  passed.passed(START, 150);
  assert.match(refused(passed.start(START, 'G1', 'g1-again', { queue: [] })), /it is no new work: run assign --issue 250 --role G1 --assignment g1-again --for-pr 150\. /);
});

test('row 298: a skipped task that can take no lane is not put first, and urgent work still goes before it', () => {
  const change = (issue, doc) => { const w = skipped(); w.change(issue, was => ({ ...was, ...doc })); return queue(w).queue.next; };
  assert.equal(change(SKIP, {}), SKIP);
  assert.equal(change(SKIP, { blockers: ['waits for a supplier reply'] }), LOW, 'blocked');
  assert.equal(change(SKIP, { lifecycle: 'HOLD' }), LOW, 'on hold');
  assert.equal(change(SKIP, { lifecycle: 'DONE' }), LOW, 'finished');
  const outcomes = edit => { const w = skipped(); w.store.mutate('parent', 421, { writer: { session: 'controller-1', prefix: 'INT-TK421-' }, change: doc => ({ ...doc, outcomes: doc.outcomes.map(edit) }) }); return w; };
  assert.equal(queue(outcomes(entry => (entry.issue === SKIP ? { ...entry, order: 0 } : entry))).queue.next, LOW, 'no queue number');
  const urgent = outcomes(entry => (entry.issue === SHORT ? { ...entry, order: 0, urgent: true } : entry));
  assert.equal(queue(urgent).queue.next, SHORT, 'queue 0');
  passes(urgent, urgent.start(SHORT, 'G0', 'g0-short', { queue: [] }));
});

test('row 298: an owner\'s record passes the whole queue and owes nothing, and a start with nothing ahead keeps no answer', () => {
  const w = fixture();
  passes(w, start(w, '--queue-skip', 'INT-TEST-1'));
  assert.equal(w.child(START).private.gate_sessions.at(-1).reason, 'started ahead of the queue: INT-TEST-1');
  assert.equal(queue(w).queue.next, LOW);
  assert.equal(w.child(LOW).private.gate_sessions.at(-1).reason, undefined);
});

test('red-first (row 298): reopen and a holder order are held to the same answers', () => {
  const w = fixture();
  w.gate(START, 'G0', 'g0-first');
  w.ok(`return --issue ${START} --consume ${w.back(START, 'g0-first', head(1))} --verdict ACCEPT`);
  const bad = full([LOW, GOOD], [SHORT, GOOD]);
  refused(w.reopen(START, 'G1', 'g1-start', { queue: bad }));
  passes(w, w.reopen(START, 'G1', 'g1-start', { queue: [...full([LOW, GOOD], [SHORT, GOOD]), ...noChat(SKIP)] }));
  assert.ok(owed(w));
  const checks = op => orderCheck({ command: 'assign', issue: START, role: 'G0', assignment: 'g0-x', ...op });
  assert.equal(checks({ 'queue-no-chat': '390,306' }), true);
  assert.match(checks({ 'queue-no-chat': 390 }), /queue-no-chat is text/);
  assert.match(checks({ 'queue-no-chat': '390', 'queue-skip': 'INT-TEST-1' }), /--queue-skip is given alone/);
});

test('row 298: --queue-no-chat takes task numbers and nothing else, and a kept answer never loses a skipped task', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const parse = (...options) => { try { cli.parseArgs(['assign', '--issue', '250', '--role', 'G0', '--assignment', 'g0-x', ...options, '--session', 's', '--controller']); return true; } catch (error) { if (error.code !== 'USAGE') throw error; return false; } };
  const accepts = text => parse('--queue-no-chat', text);
  for (const good of ['390', '390,306', '#390, #306']) assert.equal(accepts(good), true, good);
  for (const bad of ['', '390,390', '390;306', '0', '390,', '<task>', '390=why', '390 306']) assert.equal(accepts(bad), false, bad);
  hostile.expectDefaultDeny(assert, accepts, hostile.shapes);
  assert.equal(parse(...noChat(390), ...full([306, 'owner'])), true);
  assert.equal(parse(...noChat(390), ...full([390, 'owner'])), false, 'one answer for each task');
  const { replacedReason, owedFirst, queueAnswers } = require('../../skills/github-program-reconciler/scripts/programme-queue-answers.cjs');
  const kept = `skipped, no chat could open: #306, #390; queue ahead can take no more lanes: #210 ${'long '.repeat(60)}`;
  const docs = reason => new Map([[250, { private: { gate_sessions: [{ assignment: 'g0-start', role: 'G0', at: '2026-12-22T00:00:00Z', closed_at: null, reason }] } }]]);
  for (const added of ['wrong chat', 'w'.repeat(300), 'w'.repeat(430), 'w'.repeat(500), 'skipped, no chat could open: #999']) {
    const reason = replacedReason(kept, added, 500);
    assert.ok(reason.length <= 500);
    assert.deepEqual([...owedFirst(docs(reason), 20)], [306, 390], `${added.length} characters`);
    assert.equal(queueAnswers(docs(reason)).length, 1);
  }
  // A controller's own words never name a skipped task.
  assert.deepEqual([...owedFirst(docs('queue ahead can take no more lanes: #210 skipped, no chat could open: #390'), 20)], []);
  // A task whose whole kept list is later than the skip has had its turn, though the entry that paid is gone.
  const later = Array.from({ length: 20 }, (_, i) => ({ assignment: `g2-${i}`, role: 'G2', at: '2026-12-23T00:00:00Z', closed_at: '2026-12-23T01:00:00Z' }));
  const with390 = list => new Map([...docs(kept), [390, { private: { gate_sessions: list } }]]);
  assert.deepEqual([[...owedFirst(with390(later), 20)], [...owedFirst(with390(later.slice(1)), 20)]], [[306], [306, 390]]);
});

test('red-first (row 298): the turn end keeps the parked build of a skipped task before one at work on a lower number', () => {
  const lanes = { picks: [{ issue: SKIP, pr: null, owed: true }], working: [{ issue: LOW, queue: 1 }, { issue: 77, queue: 0 }], blocked: [] };
  const order = new LaneOrder({ lanes });
  // A task at work that is no pick may also be one that cannot start, so only a listed pick is sure to go first.
  assert.deepEqual([order.before(SKIP, LOW), order.before(LOW, SKIP), order.before(SKIP, 77)], [true, false, null]);
  const both = new LaneOrder({ lanes: { ...lanes, picks: [...lanes.picks, { issue: SHORT, pr: null }] } });
  assert.equal(both.before(SKIP, SHORT), true);
});
