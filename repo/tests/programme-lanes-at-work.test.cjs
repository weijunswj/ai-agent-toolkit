'use strict';

// Work at work holds its lane whatever its task waits on (#1808 row 372, INT-TK421-1837), through the real commands: the
// day it went wrong, then the break list, every place in the change that leaves a lane out, says a task is held or takes
// two pull requests as the same, each with inputs that meet its condition as coded and must still be counted or shown.
// `expected` was written before the run.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, head, since } = require('./support/lane-world.cjs');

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
  assert.deepEqual(w.ok('show --queue').lanes.waiting, []);
  const docs = w.docs(), facts = w.board(docs);
  const outcome = w.parent().outcomes.find(entry => entry.issue === B);
  assert.equal(state.statusCell(outcome, docs.get(B), facts), 'WORKING · IN PROGRESS');
  assert.match(state.waitingCell(outcome, docs.get(B), facts), new RegExp(`^new build - G1; then waits on ${WHOLE}$`));
  // One of them stops: its lane is free, and the start goes.
  w.ok(`interrupt --issue ${B} --reason parked`);
  assert.deepEqual(w.told(), { board: 3, queue: 3, cached: 3 });
  assert.equal(w.start(E, 'G0', 'g0-310').error, null);
});

// The pull request of a task passed its review and waits only for the owner's test; then it gets head `turn` as a pass reads it.
function passedWait(w, issue, number, ...blockers) { w.built(issue, number); w.passed(issue, number); waits(w, issue, ...blockers); }
const moved = (w, issue, number, turn = 2, others = []) => { w.pr(number, [issue], turn); w.pass(issue, number, others); };
const judged = (w, issue, number, turn, verdict) => w.change(issue, doc => { doc.review = { state: verdict, verdicts: [...doc.review.verdicts, { reviewer: `g2-${turn}`, head: head(number, turn), verdict }] }; return doc; });

test('red-first (PR 2443 review M1): main merged into a passed pull request holds its lane until it merges, and its delta review starts at a full cap', () => {
  const w = world();
  w.lanes(1);
  passedWait(w, A, 140, TEST);
  assert.deepEqual(w.row(A), [0, `PR #140 - merge due; the owner test waits on task #${E}`]);
  w.checking.add(140);
  moved(w, A, 140);
  assert.deepEqual(w.row(A), [1, `PR #140 - checks running; the owner test waits on task #${E}`]);
  assert.deepEqual(w.told(), { board: 1, queue: 1, cached: 1 });
  assert.equal(w.start(B, 'G0', 'g0-b').error?.code, 'LANE_CAP');
  w.checking.clear();
  w.pass(A, 140);
  assert.deepEqual(w.row(A), [1, `PR #140 - reviewed before its last push; the owner test waits on task #${E}`]);
  assert.equal(w.start(B, 'G0', 'g0-b').error?.code, 'LANE_CAP');
  assert.equal(w.reopen(A, 'G2', 'g2-delta').error, null);
});

const at = (issue, steps) => {
  const w = world();
  steps(w);
  const docs = w.docs(), facts = w.board(docs), outcome = w.parent().outcomes.find(entry => entry.issue === issue);
  const { board, queue, cached } = w.told();
  assert.deepEqual([queue, cached], [board, board], 'the page, the queue and the turn-end check count the same lanes');
  return `${state.statusCell(outcome, docs.get(issue), facts).split(' ').at(-1)} ${facts.lanesOn(issue).length} of ${board}`;
};
// The tasks another open task blocks, with nobody at work on them, which the turn-end check starts nothing on.
const out = steps => { const w = world(); steps(w); return state.blockedTasks(w.parent(), w.docs()).map(entry => entry.issue).join() || 'none'; };
const cell = (issue, steps) => { const w = world(); steps(w); return w.row(issue)[1]; };
const holds = (w, issue, id, role = 'G1') => { w.gate(issue, role, id); w.launched(issue, id); };
const quiet = w => { w.github.clock += 5 * 3600000; };
// Who is told of a chat: the chore the turn end lists for the task, its findings after a whole pass, and the lanes in use.
const told = (issue, steps) => {
  const w = world();
  steps(w);
  const { in_use: lanes, chores } = w.cached();
  w.ok('reconcile --apply');
  const found = (w.parent().attention || []).filter(entry => entry.issue === issue && entry.code === 'TASK_IDLE' && entry.state === 'new').map(entry => entry.code);
  return `${lanes} ${chores.items.find(entry => entry.issue === issue)?.kind ?? '-'} ${found.join() || '-'}`;
};
// What a start refused at the cap says of the starts that take no lane; another task's plan has the last lane.
const refused = (steps, start) => {
  const w = world();
  steps(w);
  w.lanes(w.cycles().length + 1);
  w.gate(B, 'G0', 'g0-b');
  const { error } = start(w);
  if (!error) return 'goes';
  assert.equal(error.code, 'LANE_CAP');
  return /takes no other\./.test(error.message) ? 'takes none' : /(Nobody was at work .*? needs a free one\.)/.exec(error.message)[1];
};
const over = (issue, id, options = {}) => w => w.start(issue, options.role || 'G2', id, { over: true, ...options });

// [the place, the input, what comes out, the right answer]
const BREAKS = [
  // programme-lane-cycles.cjs #cycles: a cycle nobody is at work in takes no lane on a held task.
  ['a held cycle is left out', 'a plan at work on the blocked task, beside its idle draft', () => at(A, w => { idle(w, A, 140, WHOLE); w.reopened(A, 'G0', 'g0-next'); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'a second slice at work, the first one\'s pull request idle', () => at(A, w => { idle(w, A, 140, WHOLE); w.gate(A, 'G1', 'g1-b', { slice: 'b' }); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'a review at work on the blocked task\'s pull request', () => at(A, w => { w.built(A, 140); waits(w, A, WHOLE); w.gate(A, 'G2', 'g2-140', { over: true }); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'its build gave no sign of work for hours: nothing says it stopped', () => at(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); quiet(w); }), 'PROGRESS 1 of 1'],
  ['a held cycle is left out', 'the blocker is finished', () => at(A, w => { idle(w, A, 140, WHOLE); w.change(E, doc => { doc.lifecycle = 'DONE'; return doc; }); }), 'UNBLOCKED 0 of 0'],
  // programme-lane-cycles.cjs #owner: one pull request of two tasks is one lane, of the gate at work on it.
  ['one lane for a shared one', 'both tasks blocked, the one that did not build it reviews it', () => at(B, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); for (const issue of [A, B]) waits(w, issue, WHOLE); w.gate(B, 'G2', 'g2-140'); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'the builder\'s task blocked and at work, the other task idle', () => at(A, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); waits(w, A, WHOLE); w.gate(A, 'G2', 'g2-140', { over: true }); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'neither blocked, nobody at work', () => at(A, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); }), 'PROGRESS 1 of 1'],
  ['one lane for a shared one', 'the other task has a build of its own as well', () => at(B, w => { w.built(A, 140, { names: [A, B] }); w.pass(B, 140); waits(w, A, WHOLE); w.gate(B, 'G1', 'g1-own'); }), 'PROGRESS 1 of 1'],
  // programme-state.cjs idleTestWaits: only the owner's test waits, and the draft is idle.
  ['only the owner\'s test waits', 'an idle draft', () => at(A, w => idle(w, A, 140, TEST)), 'BLOCKED 0 of 0'],
  ['only the owner\'s test waits', 'a fix round at work on it', () => at(A, w => { idle(w, A, 140, TEST); w.reopened(A, 'G1', 'g1-fix', { fix: 140 }); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'its build returned and the controller has not taken it in', () => at(A, w => { w.built(A, 140); waits(w, A, TEST); }), 'PROGRESS 1 of 1'],
  ['only the owner\'s test waits', 'its review passed, so its merge is due', () => at(A, w => { w.built(A, 140); w.passed(A, 140); waits(w, A, TEST); }), 'MERGE 0 of 0'],
  ['only the owner\'s test waits', 'a second pull request beside it has its checks failed', () => at(A, w => { idle(w, A, 140, TEST); w.pr(141, [A]); w.pass(A, 141, [140]); w.change(A, doc => { doc.pr.checks = { ...doc.pr.checks, state: 'RED', at_head: doc.pr.head }; return doc; }); }), 'BLOCKED 0 of 0'],
  ['only the owner\'s test waits', 'no pull request open: its rows can be built', () => at(A, w => { w.gate(A, 'G0', 'g0-a'); w.ok(`interrupt --issue ${A} --reason done`); waits(w, A, TEST); }), 'UP 0 of 0'],
  ['only the owner\'s test waits', 'the task it waits for is done', () => at(A, w => { idle(w, A, 140, TEST); w.change(E, doc => { doc.lifecycle = 'DONE'; return doc; }); }), 'UP 0 of 0'],
  ['only the owner\'s test waits', 'another task\'s pull request is on its page, none of its own', () => at(A, w => { w.gate(A, 'G0', 'g0-a'); w.ok(`interrupt --issue ${A} --reason done`); w.built(B, 150, { names: [A, B] }); w.change(A, doc => { doc.prs = [{ number: 150, state: 'OPEN', merge_sha: null }]; doc.blockers = [TEST]; return doc; }); }), 'UP 0 of 1'],
  // programme-own-prs.cjs idlePrs: a pull request whose review once passed is never idle, however its new head came.
  ['a passed one waits to land', 'the version bump at the merge, its checks running', () => at(A, w => { passedWait(w, A, 140, TEST); w.checking.add(140); moved(w, A, 140); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'a push of somebody else that no pass has read, hours ago', () => at(A, w => { passedWait(w, A, 140, TEST); w.pr(140, [A], 2); w.onGitHub(140); w.github.clock += 7 * 3600000; }), 'MERGE 0 of 0'],
  ['a passed one waits to land', 'a real pass reads the new head, and only the owner\'s OK is left', () => at(A, w => { delete w.binding.task_prs; passedWait(w, A, 140, TEST); w.pr(140, [A], 2); since(w.github, head(140), head(140, 2)); w.ok('reconcile --apply'); }), 'MERGE 0 of 0'],
  ['a passed one waits to land', 'three new heads, one after the other', () => at(A, w => { passedWait(w, A, 140, TEST); for (const turn of [2, 3, 4]) moved(w, A, 140, turn); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'its delta review is running', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); w.reopened(A, 'G2', 'g2-delta'); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'its delta review was stopped', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); w.reopened(A, 'G2', 'g2-delta'); w.ok(`interrupt --issue ${A} --reason lost`); }), 'UP 0 of 0'],
  ['a passed one waits to land', 'its delta review failed', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); judged(w, A, 140, 2, 'NOT_PASSED'); }), 'UP 0 of 0'],
  ['a passed one waits to land', 'its delta review failed, then another head', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); judged(w, A, 140, 2, 'NOT_PASSED'); moved(w, A, 140, 3); }), 'UP 0 of 0'],
  ['a passed one waits to land', 'a merge train carries it', () => at(A, w => { passedWait(w, A, 140, TEST); w.pr(900, []); w.pr(140, [A], 2); w.pass(A, 140, [], new Map([[140, { train: { pr: 900, checks: 'GREEN', owner: false } }]])); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'turned back to a draft', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); w.change(A, doc => { doc.pr.state = 'DRAFT'; doc.private.open_prs[0].draft = true; return doc; }); w.onGitHub(140, { draft: true }); }), 'MERGE 0 of 0'],
  ['a passed one waits to land', 'its passed head was never noted by a pass', () => at(A, w => { passedWait(w, A, 140, TEST); moved(w, A, 140); w.change(A, doc => { doc.private.pr_heads = [{ pr: 140, head: head(140, 2) }]; return doc; }); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'the pull request of a slice, passed by the slice\'s own review', () => at(A, w => { w.gate(A, 'G1', 'g1-b', { slice: 'b' }); w.pr(141, [A]); w.back(A, 'g1-b', head(141)); w.pass(A, 141); w.change(A, doc => { const job = doc.private.jobs[0]; job.gate.state = 'RETIRED'; job.review = { state: 'PASSED', verdicts: [{ reviewer: 'g2-b', head: head(141), verdict: 'PASSED' }] }; return doc; }); waits(w, A, TEST); moved(w, A, 141); }), 'UP 0 of 0'],
  ['a passed one waits to land', 'its review ran on the other task it serves', () => at(A, w => { idle(w, A, 140, TEST); w.pr(140, [A, B]); w.pass(B, 140); judged(w, B, 140, 1, 'PASSED'); w.pr(140, [A, B], 2); w.pass(A, 140); }), 'UP 0 of 0'],
  ['a passed one waits to land', 'nothing waits: a free task', () => at(A, w => { passedWait(w, A, 140); moved(w, A, 140); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'the whole task waits for another, as before the new head', () => at(A, w => { passedWait(w, A, 140, WHOLE); moved(w, A, 140); }), 'BLOCKED 0 of 0'],
  ['a passed one waits to land', 'the whole task waits, its delta review running', () => at(A, w => { passedWait(w, A, 140, WHOLE); moved(w, A, 140); w.reopened(A, 'G2', 'g2-delta'); }), 'PROGRESS 1 of 1'],
  ['a passed one waits to land', 'an earlier one passed and merged, this draft is idle', () => at(A, w => { w.built(A, 139); w.passed(A, 139); w.merged(139); w.pass(A, 139); w.reopened(A, 'G1', 'g1-140'); w.built(A, 140, { fresh: false, others: [139] }); w.change(A, doc => { doc.gate.state = 'RETIRED'; doc.pr.state = 'DRAFT'; return doc; }); waits(w, A, TEST); }), 'BLOCKED 0 of 0'],
  ['a passed one waits to land', 'its first review failed and its fix waits for the recheck: it never passed', () => at(A, w => { idle(w, A, 140, TEST); judged(w, A, 140, 1, 'NOT_PASSED'); moved(w, A, 140); }), 'BLOCKED 0 of 0'],
  ['a passed one waits to land', 'never reviewed, but the agent owes its test', () => at(A, w => { idle(w, A, 140, TEST); w.change(A, doc => { doc.uat = { ...doc.uat, state: 'PENDING', at_head: head(140) }; return doc; }); }), 'UP 0 of 0'],
  // programme-state.cjs quietGate: a chat gone quiet holds its lane, so the controller is told whatever its task waits for.
  ['a quiet chat is told', 'a build on a free task', () => told(A, w => { holds(w, A, 'g1-a'); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a build on a task another blocks', () => told(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a plan on a task another blocks', () => told(A, w => { holds(w, A, 'g0-a', 'G0'); waits(w, A, WHOLE); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a review on a task another blocks', () => told(A, w => { w.built(A, 140); waits(w, A, WHOLE); w.gate(A, 'G2', 'g2-140', { over: true }); w.launched(A, 'g2-140'); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a second slice of a blocked task', () => told(A, w => { idle(w, A, 140, WHOLE); w.gate(A, 'G1', 'g1-b', { slice: 'b' }); w.launched(A, 'g1-b'); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a task that waits for a release', () => told(A, w => { holds(w, A, 'g1-a'); waits(w, A, 'toolkit 99.0.0: the fix ships there'); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a task that waits for its own pull request', () => told(A, w => { idle(w, A, 140); w.reopened(A, 'G1', 'g1-fix', { fix: 140 }); w.launched(A, 'g1-fix'); waits(w, A, 'pr #140: its review runs'); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'a fix of failed checks after its review passed', () => told(A, w => { w.built(A, 140); w.passed(A, 140); w.reopened(A, 'G1', 'g1-ci', { fix: 140 }); w.launched(A, 'g1-ci'); w.github.prs.get(140).contexts = w.github.prs.get(140).contexts.map(check => ({ ...check, conclusion: 'FAILURE' })); w.pass(A, 140, [], new Map([[140, { checks: 'RED' }]])); quiet(w); }), '1 quiet TASK_IDLE'],
  ['a quiet chat is told', 'an hour of silence is no quiet', () => told(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); w.github.clock += 3600000; }), '1 - -'],
  ['a quiet chat is told', 'the controller saw it working', () => told(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); quiet(w); w.ok(`gate-session --issue ${A} --assignment g1-a --seen`); }), '1 - -'],
  ['a quiet chat is told', 'the controller put the blocked task on hold', () => told(A, w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); quiet(w); w.change(A, doc => { doc.lifecycle = 'HOLD'; return doc; }); }), '1 - -'],
  // programme-gate-start.cjs noLaneText: a refusal says a review takes no lane only where that is so.
  ['the refusal says why', 'a review on a task another blocks', () => refused(w => { w.built(A, 140); waits(w, A, WHOLE); }, over(A, 'g2-140')), `Nobody was at work on PR #140 of #${A}, so it held no lane and this G2 needs a free one.`],
  ['the refusal says why', 'a fix round on a task another blocks', () => refused(w => idle(w, A, 140, WHOLE), w => w.reopen(A, 'G1', 'g1-fix', { fix: 140 })), `Nobody was at work on PR #140 of #${A}, so it held no lane and this G1 needs a free one.`],
  ['the refusal says why', 'the first review of an idle draft whose owner\'s test waits', () => refused(w => idle(w, A, 140, TEST), w => w.reopen(A, 'G2', 'g2-140')), `Nobody was at work on PR #140 of #${A}, so it held no lane and this G2 needs a free one.`],
  ['the refusal says why', 'a review of a build whose pull request no pass has seen', () => refused(w => { w.built(A, 140, { seen: false }); waits(w, A, WHOLE); }, over(A, 'g2-140')), 'goes'],
  ['the refusal says why', 'a review of a returned build with no pull request yet', () => refused(w => { w.gate(A, 'G1', 'g1-a'); w.back(A, 'g1-a', head(999)); waits(w, A, WHOLE); }, over(A, 'g2-a')), 'goes'],
  ['the refusal says why', 'a plan on the blocked task', () => refused(w => idle(w, A, 140, WHOLE), w => w.reopen(A, 'G0', 'g0-a')), 'takes none'],
  ['the refusal says why', 'a new slice of the blocked task', () => refused(w => idle(w, A, 140, WHOLE), w => w.start(A, 'G1', 'g1-b', { slice: 'b' })), 'takes none'],
  ['the refusal says why', 'a plan on a free task', () => refused(() => {}, w => w.start(C, 'G0', 'g0-c')), 'takes none'],
  // programme-state.cjs blockedTasks: a blocked task is listed only while nobody is at work on it.
  ['listed as blocked', 'a build just handed out on the blocked task, no chat recorded yet', () => out(w => { w.gate(A, 'G1', 'g1-a'); waits(w, A, WHOLE); }), 'none'],
  ['listed as blocked', 'a second slice at work, the task\'s own build stopped', () => out(w => { holds(w, A, 'g1-a'); w.gate(A, 'G1', 'g1-b', { slice: 'b' }); w.ok(`interrupt --issue ${A} --slice main --reason parked`); waits(w, A, WHOLE); }), 'none'],
  ['listed as blocked', 'its build quiet for hours, another blocked one idle', () => out(w => { holds(w, A, 'g1-a'); idle(w, B, 150, WHOLE); waits(w, A, WHOLE); quiet(w); }), String(B)],
  ['listed as blocked', 'its build stopped by the controller', () => out(w => { holds(w, A, 'g1-a'); waits(w, A, WHOLE); w.ok(`interrupt --issue ${A} --reason parked`); }), String(A)],
  // programme-state.cjs bandAndRows `said`: the wait is said once, and any other part's wait still is.
  ['the wait is said once', 'the owner\'s test alone', () => cell(A, w => idle(w, A, 140, TEST)), `Blocked: ${TEST}; PR #140 open: waits for its review`],
  ['the wait is said once', 'the owner\'s test beside a wait on a release for it', () => cell(A, w => idle(w, A, 140, TEST, 'toolkit 99.0.0 holds the owner test: the fix ships there')), `Blocked: ${TEST}; PR #140 open: waits for its review; the owner test waits on toolkit 99.0.0`],
  ['the wait is said once', 'a build at work beside the same wait', () => cell(A, w => { holds(w, A, 'g1-a'); waits(w, A, TEST); }), `new build - G1; the owner test waits on task #${E}`],
  ['the wait is said once', 'the whole task waits too, with a plan at work', () => cell(A, w => { holds(w, A, 'g0-a', 'G0'); waits(w, A, WHOLE, TEST); }), `new plan - G0; then waits on ${WHOLE}; the owner test waits on task #${E}`],
];
for (const [place, input, run, expected] of BREAKS) test(`breaks (row 372): ${place}: ${input}`, () => assert.equal(run(), expected));
