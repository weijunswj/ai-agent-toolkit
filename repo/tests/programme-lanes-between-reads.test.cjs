'use strict';

// How many lanes are in use while nobody has read the whole programme again (#1808 rows 473 and 490), through the real commands and the real turn end: after one accepted write on one task, and with landing steps let through and not
// pushed yet. Each world's right number is written first, by the rule: jobs that move and pull requests that move, less the most of those that one job each can stand for. Then every place that says or uses it is asked.
// The failures it prevents: a start went past the limit beside two landing steps that one builder stood for, and the turn end offered a lane, or kept one back, by what the other tasks had counted before the write.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const S = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

const MINUTE = 60000, [A, B, FREE] = [250, 260, 280];
const later = w => { w.github.clock += MINUTE; };
const go = (w, issue, role, id, more) => { later(w); w.gate(issue, role, id, more); w.launched(issue, id); };
const build = (w, slice, issue = A) => go(w, issue, 'G1', `g1-${slice ?? issue}`, slice ? { slice } : {});
const stop = (w, slice, issue = A) => w.ok(`interrupt --issue ${issue}${slice ? ` --slice ${slice}` : ''} --reason ended`);
const opens = (w, number, names = [A], run = true) => { later(w); w.pr(number, names); w.github.prs.get(number).createdAt ??= w.now(); if (run) w.checking.add(number); };
// Task `issue`'s pull requests, each in the train that `trains` names for it.
const aboard = (w, issue, trains, checks = 'RUNNING') => { const numbers = Object.keys(trains).map(Number); w.pass(issue, numbers[0], numbers.slice(1), new Map(numbers.map(number => [number, { train: { pr: trains[number], checks, owner: false, pushed: w.now() } }]))); };
const world = () => { const w = new LaneWorld({ tasks: [A, B, FREE] }); w.github.clock = NOW; return w; };
const counted = w => { const docs = w.docs(); return state.liveCycles(w.parent(), docs, w.board(docs)).length; };
const offers = (t, w, live) => { w.lanes(live); return Number(/(\d+) lanes? free/.exec(new LaneChat(t, w).lanes())?.[1] ?? 0); };
// What each place says of world `w`, whose right number is `right`: the queue, a start at that limit, and the turn end there and with one lane more.
const said = (t, w, right) => {
  const free = offers(t, w, right + 1), none = offers(t, w, right), queue = w.ok('show --queue').lanes.cycles.length;
  return { queue, start: w.start(FREE, 'G0', 'g0-more').error?.code ?? 'starts', none, free };
};
const ALL = right => ({ queue: right, start: 'LANE_CAP', none: 0, free: 1 });

// One build at work and 140 to 142 opened since it began, all done.
const oneBuild = (...numbers) => { const w = world(); build(w, 'a'); for (const number of numbers) opens(w, number, [A], false); w.pass(A, numbers.at(-1), numbers.slice(0, -1)); w.cached(); w.lanes(9); return w; };
for (const [words, numbers, right] of [['one landing step is in the lane of the build that may have made it', [140], 1], ['two are two pieces, as it can have made only one', [140, 141], 2], ['three are three', [140, 141, 142], 3]]) {
  test(`H5: one build at work, and ${words}`, t => {
    const w = oneBuild(...numbers);
    for (const number of numbers) assert.equal(S.step(w, number), 'goes on');
    assert.deepEqual(said(t, w, right), ALL(right));
  });
}
test('H5: at a limit of 1, with the first landing let through in the lane of the build, the second waits', () => {
  const w = oneBuild(140, 141); w.lanes(1);
  assert.deepEqual([S.step(w, 140), S.step(w, 141)], ['goes on', 'waits']);
});

const doneAndRunning = w => { build(w, 'a'); opens(w, 140, [A, B]); opens(w, 141, [A], false); w.pass(A, 141, [140]); w.pass(B, 140); };
const failed = w => { later(w); w.built(A, 140, { names: [A, B] }); w.reviewed(A, 140, 'FAIL'); w.pass(B, 140); };
const fixes = w => go(w, A, 'G1', 'g1-fix', { fix: 140, over: true });
// A fix round of #250 on 140, which #260 lists too, while the builder of #260, which began before 140 was opened, has 141.
const fixBeside = run => w => { build(w, null, B); later(w); w.built(A, 140, { names: [A, B] }); w.reviewed(A, 140, 'FAIL'); fixes(w); opens(w, 141, [B], run); w.pass(A, 140); w.pass(B, 140, [141]); };
// What is written on one task: [the right number after it, the world before it, the write].
const WRITES = {
  'a builder at work, 140, which #260 tracks, runs, 141 is done; it returns on 141': [2, doneAndRunning, w => w.back(A, 'g1-a', head(141))],
  'the same, and the builder is stopped': [1, doneAndRunning, w => stop(w, 'a')],
  'the same, and a plan starts on #260': [2, doneAndRunning, w => go(w, B, 'G0', 'g0-b')],
  'the same, and a review of 140 starts on #260': [2, doneAndRunning, w => go(w, B, 'G2', 'g2-b')],
  'the same, and a second builder starts on #250': [2, doneAndRunning, w => build(w, 'b')],
  'the same, and a fix round of 141 takes the place of the builder': [2, doneAndRunning, w => go(w, A, 'G1', 'g1-a2', { slice: 'a', fix: 141, over: true })],
  'two builders on one task, 140 and 141 run; one returns on 140': [2, w => { build(w, 'a'); build(w, 'b'); opens(w, 140); opens(w, 141); w.pass(A, 141, [140]); }, w => w.back(A, 'g1-a', head(140))],
  'a builder on each of two tasks, which both list 140; that of #260 returns on it': [2, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); }, w => w.back(B, `g1-${B}`, head(140))],
  'a builder on #250 and a stopped one on #260, both list 140 and it runs; that of #250 is stopped': [1, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); stop(w, null, B); }, w => stop(w, 'a')],
  'a review of 140 at work on #260, and its fix round starts on #250': [2, w => { failed(w); go(w, B, 'G2', 'g2-train', { slice: 'train' }); }, fixes],
  'the other way round: the fix round runs and the review starts': [2, w => { failed(w); fixes(w); }, w => go(w, B, 'G2', 'g2-train', { slice: 'train' })],
  'a train of 140 (#250) and 145 (#260) is built, and a fix round on 140 starts': [1, w => { later(w); w.built(A, 140); w.reviewed(A, 140, 'FAIL'); later(w); w.built(B, 145); w.passed(B, 145); w.pass(A, 140); aboard(w, A, { 140: 170 }); aboard(w, B, { 145: 170 }); }, fixes],
  'a fix round of #250 on 140, which #260 lists too, and the builder of #260 has 141, done; a plan starts on #260': [3, fixBeside(false), w => go(w, B, 'G0', 'g0-b', { slice: 'plan' })],
  'the same with 141 running': [3, fixBeside(true), w => go(w, B, 'G0', 'g0-b', { slice: 'plan' })],
};
for (const [name, [right, make, write]] of Object.entries(WRITES)) {
  test(`H6: ${name}: ${right} in use`, t => {
    const w = world(); make(w); later(w); w.cached(); write(w);
    assert.deepEqual({ counted: counted(w), ...said(t, w, right) }, { counted: right, ...ALL(right) });
  });
}
