'use strict';

// The turn end, `show --queue`, a refused start and the programme page name the same work for a free lane, in the same order,
// landings first (#1808 rows 250 and 414), through the real commands on a store of its own.
// The failures it prevents: the queue named a finished pull request while a refusal named new work, a task whose slice had just
// started was offered no other one, one free lane and the top task at work named no next task, and a task whose pull request rode in
// a train read "0 lanes".

const assert = require('node:assert/strict');
const test = require('node:test');
const { readyReport } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { freeSlots } = require('../scripts/toolkit-owed-landing-items.cjs');
const { TakeoverWork, slotsLine } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
const { LaneWorld, REPOSITORY } = require('./support/lane-world.cjs');

const [A, B, C, D, E] = [250, 260, 270, 280, 290];
const steps = (...all) => w => { for (const step of all) step(w); };
const world = (...all) => { const w = new LaneWorld({ tasks: [A, B, C, D, E] }); steps(...all)(w); return w; };
const gate = (issue, role, id, options) => w => w.gate(issue, role, id, options);
const finished = (issue, number, facts = {}) => w => { w.built(issue, number); w.passed(issue, number); w.pass(issue, number, [], new Map([[number, facts]])); };
const blocked = (...issues) => w => { for (const issue of issues) w.change(issue, doc => ({ ...doc, blockers: ['the supplier answers'] })); };
const freed = issue => w => { w.change(issue, doc => ({ ...doc, blockers: ['the supplier answers'] })); w.change(issue, doc => ({ ...doc, blockers: [] })); };

// The turn end's words for the free lanes, from the saved picks as they stand.
const turnEnd = (w, live) => freeSlots({ cache: { lanes: w.kept().lanes, net: [] }, landing: { read: true, open: [], ownerWait: [] }, governed: [], liveLanes: () => live, report: () => readyReport({}) }).items[0]?.text ?? '';
const takeover = (w, live) => slotsLine({ slots: new TakeoverWork({ store: w.store, transport: w.github, repository: REPOSITORY, binding: w.binding, now: w.now() }).read(w.parent(), { lanes: live }).slots, unread: {} });
// The tasks and pull requests a text names, in its order, each once.
const named = text => [...new Set([...String(text).matchAll(/PR #\d+|#\d+/g)].map(([word]) => word))];

// [what waits, its steps, what the next free lane goes to, in order]
const BOARDS = [
  ['new work only', () => {}, ['#250']],
  ['the top task at work', gate(A, 'G1', 'g1-a'), ['#250', '#260']],
  ['the two top tasks at work', steps(gate(A, 'G1', 'g1-a'), gate(B, 'G0', 'g0-b')), ['#250', '#260', '#270']],
  ['a finished one behind main, last in the queue', finished(E, 290, { behind: true }), ['PR #290', '#290']],
  ['two finished ones that fit one train', steps(finished(D, 280), finished(E, 290)), ['PR #280', '#280', 'PR #290', '#290']],
  ['a finished one whose task has other work running', steps(finished(D, 280, { behind: true }), gate(D, 'G0', 'g0-more', { slice: 'more' })), ['PR #280', '#280']],
  ['a finished one that waits only for the owner', finished(E, 290, { owner: true }), ['#250']],
  ['one that is free again before new work', freed(C), ['#250']],
  ['the first ones blocked', blocked(A, B), ['#270']],
];
for (const [what, board, goes] of BOARDS) test(`the next free lane is the same in the queue, a refusal and the turn end: ${what}`, () => {
  const w = world(board);
  const { queue } = w.ok('show --queue');
  const told = queue.landing ? queue.landing.prs.flatMap(({ issue, pr }) => [`PR #${pr}`, `#${issue}`]) : [queue.next, ...(queue.also ?? []), ...(queue.then ? [queue.then] : [])].map(issue => `#${issue}`);
  assert.deepEqual(told, goes, 'show --queue');
  const inUse = w.cached().in_use;
  const said = turnEnd(w, inUse + 1).replace(/^.*?cap \d+\)?/, '');
  assert.deepEqual(named(said).slice(0, goes.length), goes, `the turn end: ${said}`);
  // Every lane taken: a start of the last task that has none is refused with the same words.
  const full = world(board);
  full.lanes(Math.max(1, inUse));
  if (!inUse) full.gate(B, 'G0', 'g0-fill');
  const { error } = full.start(C, 'G0', 'g0-refused', { slice: 'refused' });
  assert.equal(error?.code, 'LANE_CAP', error?.message);
  const goesTo = /When a lane frees, it goes to (.*?) \(queue/.exec(error.message)[1] + (/\), then (#\d+)\./.exec(error.message)?.[0] ?? '');
  assert.deepEqual(named(goesTo).slice(0, goes.length), goes, goesTo);
});

test('a task whose slice just started keeps a pick for another one, and a finished pull request beside it keeps its own (was row 201)', () => {
  const w = world(finished(D, 280), finished(E, 290));
  const picks = () => w.kept().lanes.picks.map(({ issue, landing, more }) => (landing ? landing.prs.map(({ pr }) => pr) : more ? `${issue} again` : issue));
  w.cached();
  assert.deepEqual(picks(), [[280, 290], A, B, C, D, E].filter(entry => ![D, E].includes(entry)));
  w.gate(A, 'G1', 'g1-a', { slice: 'one' });
  assert.deepEqual(picks(), [[280, 290], '250 again', B, C], 'with no pass and no whole read since');
  assert.match(turnEnd(w, 9), /#250 \(another conflict-free slice beside its open work, as many as it has\), then #260, then #270/);
  // Other work of a finished pull request's task takes none of its landing; a step of that landing does, and leaves the other one.
  w.gate(D, 'G0', 'g0-d', { slice: 'two' });
  assert.deepEqual(picks().slice(0, 1), [[280, 290]]);
  w.reopened(E, 'G2', 'g2-look');
  assert.deepEqual(picks().slice(0, 1), [[280]]);
  const now = picks();
  w.cached();
  assert.deepEqual(picks().slice(0, 2), now.slice(0, 2), 'a whole read says the same');
});

test('with one lane free and the top task at work, the turn end, the takeover line and the queue name the next task too (was row 204)', () => {
  const w = world(gate(A, 'G1', 'g1-a'));
  assert.deepEqual((({ next, more, then }) => [next, more, then])(w.ok('show --queue').queue), [A, true, B]);
  w.cached();
  assert.match(turnEnd(w, 2), /^1 lane free .*: fill in the order lanes are taken: #250 \(another conflict-free slice beside its open work, as many as it has\), then #260 \(/);
  assert.match(takeover(w, 2), /^free lanes: 1: #250 \(has open work: another conflict-free slice beside its open work, as many as it has\), then #260 can start/);
});

test('a task whose pull request rides in a train says it shares the lane, and the page still adds up (row 414)', () => {
  const aboard = { train: { pr: 900, checks: 'RUNNING' } };
  const w = world(finished(A, 140), finished(B, 150), finished(C, 160), gate(D, 'G1', 'g1-d'));
  for (const [issue, number] of [[A, 140], [B, 150], [C, 160]]) w.pass(issue, number, [], new Map([[number, aboard]]));
  const lanesSaid = issue => /(shares 1 lane|\d+ lanes?)\s*$/.exec(w.cells(issue)[3])?.[1] ?? null;
  assert.deepEqual([A, B, C, D].map(lanesSaid), ['1 lane', 'shares 1 lane', 'shares 1 lane', '1 lane']);
  assert.deepEqual(w.told(), { board: 2, queue: 2, cached: 2 });
  // Other work of a member's task is a lane of its own.
  w.gate(B, 'G0', 'g0-b', { slice: 'next' });
  assert.deepEqual([A, B, C, D].map(lanesSaid), ['1 lane', '1 lane', 'shares 1 lane', '1 lane']);
  assert.deepEqual(w.told(), { board: 3, queue: 3, cached: 3 });
  // The train only waits for the owner: nobody holds a lane, so nobody shares one.
  const waits = { train: { pr: 900, checks: 'GREEN', owner: true } };
  for (const [issue, number] of [[A, 140], [B, 150], [C, 160]]) w.pass(issue, number, [], new Map([[number, waits]]));
  assert.deepEqual([A, C].map(lanesSaid), [null, null]);
  // Landed, only its sign-off due: in progress, and truly with no lane.
  w.merged(160);
  w.pass(C, 160);
  assert.equal(lanesSaid(C), '0 lanes');
  assert.match(w.cells(C)[4], /Sign-off due/);
});
