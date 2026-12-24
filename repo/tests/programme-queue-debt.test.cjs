'use strict';

// What a start may say of the tasks ahead of it in the queue, and what it then owes them (#1808 row 298). The failure this
// prevents: a plan for the task at queue 15 passed the tasks at 10 and 12 with "has no builder chat open yet". Any three
// characters were a reason, so it started, and nothing then named the two: the next free lane went to a lower number again.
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
const GOOD = 'its open rows need programme.cjs, which g1-low changes';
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
const skipped = (w = fixture()) => passes(w, start(w, ...full([LOW, GOOD], [SHORT, 'waits on a release']), ...noChat(SKIP)));
const owed = w => queue(w).queue.next === SKIP;

test('red-first (row 298): a missing chat is no reason to pass a task: only those tasks are named, and the good answers are kept', () => {
  const w = fixture();
  const none = 'has no builder chat open yet';
  const before = JSON.stringify(w.child(START));
  const message = refused(start(w, ...full([LOW, GOOD], [SHORT, none], [SKIP, none])));
  assert.match(message, /^G0 not assigned on #250 \(queue 4\): #306, #390: a chat that is not open yet is no reason to pass a task\. Open its chat first, at the next turn the app allows it/);
  assert.doesNotMatch(message, /#210/, 'the task with a good reason is not named again');
  assert.ok(message.includes(`run assign --issue 250 --role G0 --assignment g0-start --queue-full "${LOW}=${GOOD}" --queue-no-chat "306,390"`), message);
  assert.equal(JSON.stringify(w.child(START)), before, 'nothing written');
  // One of the two has a good reason: only the other is named.
  const mixed = refused(start(w, ...full([LOW, GOOD], [SHORT, 'waits on a release'], [SKIP, none])));
  assert.match(mixed, /: #390: a chat/);
  assert.ok(mixed.includes(`--queue-full "${LOW}=${GOOD}; ${SHORT}=waits on a release" --queue-no-chat "390"`), mixed);
  // The command it prints is the one that starts it.
  passes(w, start(w, ...full([LOW, GOOD], [SHORT, 'waits on a release']), ...noChat(SKIP)));
});

const SAID = {
  chat: ['has no builder chat open yet', 'its next build waits for the owner\'s next message', 'its next build is ready, but the app starts its chat only once the owner writes', 'nobody is parked for it', 'files: no chat is open for it yet',
    'rows 3 and 4 need a new chat', 'its builder is not launched yet', 'no session yet'],
  part: ['most of its rows need programme.cjs', 'its other rows wait for ten main pushes or are small test rows for its next slice', 'some rows wait on PR 7', 'all but one row wait on PR 7', 'rows 1 and 2 wait on PR 7, row 5 can start', 'because', 'busy now'],
  passes: ['rows 5 and 6 are in its running PR 2302, and rows 1 and 4 need 10 main pushes', 'its other rows need files its three running builds change', 'PR 2321 waits to land in a train', 'every other slice shares files with PR 2336', 'waits on a release',
    'rows wait on g1-1a', 'rows need files of a running build', 'its rows need toolkit-gate-chats.cjs, which g1-1a changes', 'most of its rows need a.cjs, and the rest wait on PR 7', 'its session is not finished yet, and every row needs its files',
    // Kept on purpose: it says the task's builds hold their lanes, which is neither a missing chat nor part of its rows.
    'its two builds already hold their lanes, and this is the same lane carried on'],
};
for (const [kind, said] of Object.entries(SAID)) test(`red-first (row 298): the words a reason may use: ${kind}`, () => {
  const asks = { chat: /: #390: a chat that is not open yet/, part: /: #390: the reason does not cover all its open rows\. .*390=<why>/ };
  const w = fixture();
  for (const [i, why] of said.entries()) {
    w.id = `g0-start-${i}`;
    const run = start(w, ...full([LOW, GOOD], [SHORT, GOOD], [SKIP, why]));
    if (asks[kind]) assert.match(refused(run), asks[kind], why);
    else { passes(w, run); w.ok(`interrupt --issue ${START} --reason next-case`); }
  }
});

test('red-first (row 298): a skipped task is owed the next free lane, for every reader, until its own new plan or build starts', () => {
  const w = skipped();
  const entry = () => w.child(START).private.gate_sessions.at(-1);
  assert.equal(entry().reason, `skipped, no chat could open: #${SKIP}; queue ahead can take no more lanes: #${LOW} ${GOOD}; #${SHORT} waits on a release`);
  assert.deepEqual(state.validateChild(w.child(START)), []);
  const shown = queue(w);
  assert.match(number.formatQueue(shown), /Next: #390\.\n3\. #390 .* owed the next free lane, as a start skipped it with no chat to open\n1\. #210 /);
  assert.ok(number.formatQueue(shown).includes(`#${START} g0-start: ${entry().reason}`), 'the start says why it went out of order');
  assert.deepEqual(w.cached().picks.slice(0, 2), [{ issue: SKIP, pr: null, owed: true }, { issue: LOW, pr: null }], 'the turn-end check reads the same order');
  w.lanes(2);
  assert.match(w.start(SHORT, 'G0', 'g0-short').error.message, /When a lane frees, it goes to #390 \(queue 3, skipped before with no chat to open\)\./);
  w.lanes(9);
  // It still is once the start that skipped it is over and its chat closed.
  w.ok(`return --issue ${START} --record r-start --assignment g0-start --at-head ${head(1)}`);
  w.ok(`gate-session --issue ${START} --assignment g0-start --closed`);
  assert.ok(owed(w), 'the chat of the start closed');
  // A lower number is asked about it, and its own start is asked about no lower number.
  assert.match(refused(w.start(SHORT, 'G0', 'g0-short', { queue: full([LOW, GOOD]) })), /#390 \(queue 3, skipped before with no chat to open\), #210 \(queue 1, at work\) come first .* a task skipped before goes ahead of them/);
  passes(w, w.start(SKIP, 'G0', 'g0-skip', { queue: [] }));
  assert.ok(!owed(w), 'paid by its own plan');
  assert.deepEqual(w.cached().picks.map(pick => [pick.issue, pick.owed]).filter(([, is]) => is), []);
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
  const bad = full([LOW, GOOD], [SHORT, GOOD], [SKIP, 'no chat is open for it yet']);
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
  assert.equal(parse(...noChat(390), ...full([306, 'waits here'])), true);
  assert.equal(parse(...noChat(390), ...full([390, 'waits here'])), false, 'one answer for each task');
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
