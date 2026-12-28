'use strict';

// Work at work holds its lane whatever its task waits on (#1808 row 372, INT-TK421-1837), through the real commands: the
// day it went wrong, then the break list, every place in the change that leaves a lane out, says a task is held or takes
// two pull requests as the same, each with inputs that meet its condition as coded and must still be counted or shown.
// `expected` was written before the run.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld } = require('./support/lane-world.cjs');

const [A, B, C, D, E] = [250, 260, 270, 300, 310];
const WHOLE = `task #${E}: its contract lands first`;
const TEST = `task #${E} holds the owner test: the page it opens is built there`;
const world = () => new LaneWorld({ tasks: [A, B, C, D, E] });
const waits = (w, issue, ...blockers) => w.change(issue, doc => { doc.blockers = blockers; return doc; });
// The draft of task `issue` with nobody at work: its build returned, was taken in, and no review started.
function idle(w, issue, number, ...blockers) {
  w.built(issue, number);
  w.change(issue, doc => { doc.gate.state = 'RETIRED'; doc.pr.state = 'DRAFT'; return doc; });
  if (blockers.length) waits(w, issue, ...blockers);
}

test('red-first (row 372): builds at work on tasks another task blocks are lanes everywhere, and one more start is refused', () => {
  const w = world();
  w.lanes(4);
  for (const issue of [A, B, C]) w.gate(issue, 'G1', `g1-${issue}`);
  w.gate(D, 'G0', 'g0-300');
  for (const issue of [B, C]) waits(w, issue, WHOLE);
  assert.equal(w.start(E, 'G0', 'g0-310').error?.code, 'LANE_CAP');
  assert.deepEqual(w.told(), { board: 4, queue: 4, cached: 4 });
  assert.deepEqual(w.ok('show --queue').lanes.blocked, []);
  const docs = w.docs(), facts = w.board(docs);
  const outcome = w.parent().outcomes.find(entry => entry.issue === B);
  assert.equal(state.statusCell(outcome, docs.get(B), facts), 'WORKING · IN PROGRESS');
  assert.match(state.waitingCell(outcome, docs.get(B), facts), new RegExp(`^new build - G1; then waits on ${WHOLE}$`));
  // One of them stops: its lane is free, and the start goes.
  w.ok(`interrupt --issue ${B} --reason parked`);
  assert.deepEqual(w.told(), { board: 3, queue: 3, cached: 3 });
  assert.equal(w.start(E, 'G0', 'g0-310').error, null);
});

const at = (issue, steps) => {
  const w = world();
  steps(w);
  const docs = w.docs(), facts = w.board(docs), outcome = w.parent().outcomes.find(entry => entry.issue === issue);
  const { board, queue, cached } = w.told();
  assert.deepEqual([queue, cached], [board, board], 'the page, the queue and the turn-end check count the same lanes');
  return `${state.statusCell(outcome, docs.get(issue), facts).split(' ').at(-1)} ${facts.lanesOn(issue).length} of ${board}`;
};
// The tasks the open-PR cap leaves out, by the start check's own read.
const out = steps => { const w = world(); steps(w); return state.blockedTasks(w.parent(), w.docs()).map(entry => entry.issue).join() || 'none'; };
const cell = (issue, steps) => { const w = world(); steps(w); return w.row(issue)[1]; };
const holds = (w, issue, id, role = 'G1') => { w.gate(issue, role, id); w.launched(issue, id); };
const quiet = w => { w.github.clock += 5 * 3600000; };

// [the place, the input, what comes out, the right answer]
const BREAKS = [
  // programme-lane-cycles.cjs #cycles: a cycle nobody is at work in takes no lane on a held task.
  ['a held cycle is left out', 'a plan at work on the blocked task, beside its idle draft', () => at(A, w => { idle(w, A, 140, WHOLE); w.reopened(A, 'G0', 'g0-next'); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'a second slice at work, the first one\'s pull request idle', () => at(A, w => { idle(w, A, 140, WHOLE); w.gate(A, 'G1', 'g1-b', { slice: 'b' }); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'a review at work on the blocked task\'s pull request', () => at(A, w => { w.built(A, 140); waits(w, A, WHOLE); w.gate(A, 'G2', 'g2-140', { over: true }); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'its build gave no sign of work for hours: nothing says it stopped', () => at(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); quiet(w); }), 'BLOCKED 1 of 1'],
  ['a held cycle is left out', 'the blocker is finished', () => at(A, w => { idle(w, A, 140, WHOLE); w.change(E, doc => { doc.lifecycle = 'DONE'; return doc; }); }), 'BLOCKED 1 of 1'],
  // programme-lane-cycles.cjs #owner: one pull request of two tasks is one lane, of the gate at work on it.
  ['one lane for a shared one', 'both tasks blocked, the one that did not build it reviews it', () => at(B, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); for (const issue of [A, B]) waits(w, issue, WHOLE); w.gate(B, 'G2', 'g2-140'); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'the builder\'s task blocked and at work, the other task idle', () => at(A, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); waits(w, A, WHOLE); w.gate(A, 'G2', 'g2-140', { over: true }); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'neither blocked, nobody at work', () => at(A, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'the other task has a build of its own as well', () => at(B, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); waits(w, A, WHOLE); w.gate(B, 'G1', 'g1-own'); }), 'PROGRESS 1 of 1'],
  // programme-state.cjs idleTestWaits: only the owner's test waits, and the draft is idle.
  ['only the owner\'s test waits', 'an idle draft', () => at(A, w => idle(w, A, 140, TEST)), 'BLOCKED 0 of 0'],
  ['only the owner\'s test waits', 'a fix round at work on it', () => at(A, w => { idle(w, A, 140, TEST); w.reopened(A, 'G1', 'g1-fix', { fix: 140 }); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'its build returned and the controller has not taken it in', () => at(A, w => { w.built(A, 140); waits(w, A, TEST); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'its review passed, so its merge is due', () => at(A, w => { w.built(A, 140); w.passed(A, 140); waits(w, A, TEST); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'a second pull request beside it has its checks failed', () => at(A, w => { idle(w, A, 140, TEST); w.pr(141, [A]); w.pass(A, 141, [140]); w.change(A, doc => { doc.pr.checks = { ...doc.pr.checks, state: 'RED', at_head: doc.pr.head }; return doc; }); }), 'PROGRESS 2 of 2'],
  ['only the owner\'s test waits', 'no pull request open: its rows can be built', () => at(A, w => { w.gate(A, 'G0', 'g0-a'); w.ok(`interrupt --issue ${A} --reason done`); waits(w, A, TEST); }), 'UP 0 of 0'],
  ['only the owner\'s test waits', 'the task it waits for is done', () => at(A, w => { idle(w, A, 140, TEST); w.change(E, doc => { doc.lifecycle = 'DONE'; return doc; }); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'another task\'s pull request is on its page, none of its own', () => at(A, w => { w.gate(A, 'G0', 'g0-a'); w.ok(`interrupt --issue ${A} --reason done`); w.built(B, 150, { names: [A, B] }); w.change(A, doc => { doc.prs = [{ number: 150, state: 'OPEN', merge_sha: null }]; doc.blockers = [TEST]; return doc; }); }), 'UP 0 of 1'],
  // programme-state.cjs blockedTasks: the open-PR cap leaves out a blocked task only while nobody is at work on it.
  ['left out of the open-PR cap', 'a build just handed out on the blocked task, no chat recorded yet', () => out(w => { w.gate(A, 'G1', 'g1-a'); waits(w, A, WHOLE); }), 'none'],
  ['left out of the open-PR cap', 'a second slice at work, the task\'s own build stopped', () => out(w => { holds(w, A, 'g1-a'); w.gate(A, 'G1', 'g1-b', { slice: 'b' }); w.ok(`interrupt --issue ${A} --slice main --reason parked`); waits(w, A, WHOLE); }), 'none'],
  ['left out of the open-PR cap', 'its build quiet for hours, another blocked one idle', () => out(w => { holds(w, A, 'g1-a'); idle(w, B, 150, WHOLE); waits(w, A, WHOLE); quiet(w); }), String(B)],
  ['left out of the open-PR cap', 'its build stopped by the controller', () => out(w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); w.ok(`interrupt --issue ${A} --reason parked`); }), String(A)],
  // programme-state.cjs bandAndRows `said`: the wait is said once, and any other part's wait still is.
  ['the wait is said once', 'the owner\'s test alone', () => cell(A, w => idle(w, A, 140, TEST)), `Blocked: ${TEST}; PR #140 open: checks or review`],
  ['the wait is said once', 'the owner\'s test beside a wait on a release for it', () => cell(A, w => idle(w, A, 140, TEST, 'toolkit 99.0.0 holds the owner test: the fix ships there')), `Blocked: ${TEST}; PR #140 open: checks or review; the owner test waits on toolkit 99.0.0`],
  ['the wait is said once', 'a build at work beside the same wait', () => cell(A, w => { holds(w, A, 'g1-a'); waits(w, A, TEST); }), `new build - G1; the owner test waits on task #${E}`],
  ['the wait is said once', 'the whole task waits too, with a plan at work', () => cell(A, w => { holds(w, A, 'g0-a', 'G0'); waits(w, A, WHOLE, TEST); }), `new plan - G0; then waits on ${WHOLE}; the owner test waits on task #${E}`],
];
for (const [place, input, run, expected] of BREAKS) test(`breaks (row 372): ${place}: ${input}`, () => assert.equal(run(), expected));
