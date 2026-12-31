'use strict';

// What the board offers can be started, and what a start refuses is what the board names first (#1808 rows 19, 395 and 396):
// the status, the pick, the start check, the to-do list and the turn-end file ask one function what holds a task
// (programme-state.cjs holdsOn). The failures this prevents: a finished pull request beside a wait in plain words read
// WAITING MERGE and was never picked, and a start was refused for a task the pick never named. Landings go first, together or
// one by one (programme-queue-numbers.cjs joinLandings).
//
// Every board is made with the real commands on a fake GitHub and a scratch store (support/lane-world.cjs).

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { TRAIN_CAP, readyReport } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { freeSlots } = require('../scripts/toolkit-owed-landing-items.cjs');
const { rowErrors } = require('../scripts/toolkit-hook-pack.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');

const HOUR = 3600000;
const later = (w, hours) => { w.github.clock += hours * HOUR; };
const change = (w, issue, edit) => w.change(issue, doc => { edit(doc); return doc; });
const waits = (w, issue, ...blockers) => change(w, issue, doc => { doc.blockers = blockers; });
const read = (w, issue, number, facts) => w.pass(issue, number, [], new Map([[number, facts]]));
const finished = (w, issue, number, facts) => { w.built(issue, number); w.passed(issue, number); if (facts) read(w, issue, number, facts); };
const status = (w, issue) => { const docs = w.docs(); return state.statusCell(w.parent().outcomes.find(entry => entry.issue === issue), docs.get(issue), w.board(docs)).replace('WORKING · ', ''); };
const queue = w => w.ok('show --queue').queue;
const plan = (w, issue, id, options = {}) => w.start(issue, 'G0', id, { queue: [], ...options }).error;
// What the turn-end check says of the free lanes, from the file a whole read left.
const freeLanes = (w, live) => freeSlots({ cache: { lanes: w.cached(), net: [] }, landing: { read: true, open: [], ownerWait: [] }, governed: [], liveLanes: () => live, report: () => readyReport({}) }).items[0]?.text ?? '';
// The tasks a start was refused for, in the order the refusal names them.
const refusedFor = error => [...error.message.split(' first, ')[0].split(' on #')[1].matchAll(/#(\d+) \(queue/g)].map(([, issue]) => Number(issue));

// Finished pull requests that take no lane never stop new work, however many wait (row 19): the ways they can wait.
const WAITING = {
  'wait for the owner': { owner: true },
  'are drafts that wait for the owner': { owner: true, draft: true },
};
for (const count of [TRAIN_CAP, TRAIN_CAP + 1, TRAIN_CAP + 3]) for (const [how, facts] of Object.entries(WAITING)) test(`red-first: with ${count} finished pull requests that ${how}, the next task is picked, told at the turn end and its build starts`, () => {
  const tasks = Array.from({ length: count }, (_, i) => 110 + i), fresh = 200;
  const w = new LaneWorld({ tasks: [...tasks, fresh] });
  w.lanes(1);
  for (const issue of tasks) finished(w, issue, issue * 10, facts);
  assert.deepEqual(w.told(), { board: 0, queue: 0, cached: 0 });
  assert.equal(queue(w).next, fresh);
  assert.match(freeLanes(w, 1), new RegExp(`^1 lane free .*#${fresh} `));
  const { error } = w.start(fresh, 'G1', 'g1-fresh', { queue: [] });
  assert.equal(error, null, error?.message);
});

test(`${TRAIN_CAP + 1} finished pull requests that all clash with main are landed one by one, and a start past them names each`, () => {
  const tasks = Array.from({ length: TRAIN_CAP + 1 }, (_, i) => 110 + i), fresh = 200;
  const w = new LaneWorld({ tasks: [...tasks, fresh] });
  for (const issue of tasks) finished(w, issue, issue * 10, { conflict: true });
  assert.deepEqual(queue(w).landing, { prs: [{ issue: tasks[0], pr: tasks[0] * 10, why: 'conflicts with main' }], apart: [] });
  assert.deepEqual(w.cached().picks.map(({ issue }) => issue), tasks.slice(0, 9));
  // Each has a landing of its own and there are more of them than lanes, so no lane is left for new work (#1808 row 443).
  const error = plan(w, fresh, 'g0-fresh');
  assert.equal(error.code, 'LANE_CAP');
  assert.deepEqual([...error.message.matchAll(/PR #\d+ of #(\d+) \(conflicts with main\)/g)].map(([, issue]) => Number(issue)), tasks);
});

// Landings come first, all of them (INT-TK1808-33): each free lane takes the next one before unblocked or new work.
test('a second and a third free lane land what cannot join the first landing before they take unblocked or new work', () => {
  const [one, two, clash, bump, freed, fresh, other] = [110, 120, 130, 140, 150, 160, 170];
  const w = new LaneWorld({ tasks: [fresh, freed, clash, bump, one, two, other] });
  for (const issue of [one, two]) finished(w, issue, issue * 10);
  finished(w, clash, 1300, { conflict: true });
  finished(w, bump, 1400, { missing: 'version' });
  waits(w, freed, `task #${other}: its contract lands first`); waits(w, freed);
  assert.deepEqual(w.cached().picks.map(({ issue, landing }) => [issue, landing?.prs.map(({ pr }) => pr) ?? null]),
    [[one, [1100, 1200]], [clash, [1300]], [bump, [1400]], [freed, null], [fresh, null], [other, null]]);
  assert.deepEqual(refusedFor(plan(w, freed, 'g0-freed')).slice(0, 4), [one, two, clash, bump]);
});

test('red-first: tasks whose merge train only waits for the owner hold up no other start', () => {
  const w = new LaneWorld({ tasks: [110, 120, 130] });
  for (const issue of [110, 120]) finished(w, issue, issue * 10, { train: { pr: 900, checks: 'GREEN', owner: true } });
  assert.deepEqual([status(w, 110), status(w, 120), queue(w).next], ['WAITING MERGE', 'WAITING MERGE', 130]);
  assert.equal(plan(w, 130, 'g0-next'), null);
});

// With no train to join they land one by one by queue number, under the same rule: [what stops it, the switch, what the pass meets].
for (const [what, why, step] of [
  ['merge trains are off', {}, w => { w.binding.task_prs = { auto_merge: 'after-gates', merge_train: 'off' }; w.ok('reconcile --apply'); w.ok('number --set 110=1,120=2,130=3,140=4 --reason order'); }],
  ['no pass read whether they can join one', { why: 'review passed, landing not checked yet' }, w => [120, 130, 140].forEach(issue => change(w, issue, doc => { delete doc.private.open_prs; doc.pr.checks = { state: 'GREEN', at_head: doc.pr.head, required_total: 1, required_passed: 1 }; })) || w.unread()],
]) test(`red-first: where ${what}, each finished pull request is a landing of its own by queue number, before other work`, () => {
  const w = new LaneWorld({ tasks: [110, 120, 130, 140] });
  for (const issue of [140, 120, 130]) finished(w, issue, issue * 10);
  step(w);
  const alone = issue => ({ prs: [{ issue, pr: issue * 10, ...why }], apart: [] });
  assert.deepEqual(queue(w).landing, why.why ? null : alone(120), 'the queue offers none where it could not read them');
  assert.deepEqual(w.cached().picks.map(({ issue, landing }) => [issue, landing ?? null]), [[120, alone(120)], [130, alone(130)], [140, alone(140)], [110, null]]);
  const error = plan(w, 110, 'g0-fresh');
  assert.deepEqual(refusedFor(error), [120, 130, 140]);
  assert.doesNotMatch(error.message, /merge train/);
});

// A task nobody started reads NEXT UP, or BLOCKED where something holds it (INT-TK1808-33): [how it stands, its step, its status].
for (const [what, step, reads] of [
  ['nothing before it', () => {}, 'NEXT UP'],
  ['a blocker on an open task', w => waits(w, 120, 'task #130: its contract lands first'), 'BLOCKED'],
  ['a wait in plain words', w => waits(w, 120, 'the supplier answers'), 'BLOCKED'],
  ['a blocker on a finished task', w => { change(w, 130, doc => { doc.lifecycle = 'DONE'; }); waits(w, 120, 'task #130: its contract lands first'); }, 'NEXT UP'],
]) test(`red-first: a task never started, with ${what}, reads ${reads}, and is picked only when it reads NEXT UP`, () => {
  const w = new LaneWorld({ tasks: [120, 130] });
  change(w, 120, doc => { doc.lifecycle = 'PLANNED'; });
  step(w);
  assert.equal(status(w, 120), reads);
  assert.equal(queue(w).next, reads === 'NEXT UP' ? 120 : 130);
  assert.equal(plan(w, 130, 'g0-next')?.code ?? null, reads === 'NEXT UP' ? 'QUEUE_ORDER' : null);
});

test('open pull requests of other people, on no task here, hold no lane and stop no start', () => {
  const w = new LaneWorld({ tasks: [110, 120] });
  w.lanes(1);
  for (let number = 501; number <= 500 + TRAIN_CAP + 1; number += 1) Object.assign(w.github.addPr(number, { head: head(number), branch: `theirs/${number}`, body: 'A change of ours' }) ?? w.github.prs.get(number), { author: 'someone-else' });
  w.ok('reconcile --apply');
  w.ok('number --set 110=1,120=2 --reason order');
  assert.deepEqual(w.told(), { board: 0, queue: 0, cached: 0 });
  assert.equal(queue(w).next, 110);
  const { error } = w.start(110, 'G1', 'g1-first', { queue: [] });
  assert.equal(error, null, error?.message);
});

// What stands beside a finished pull request, and whether it holds the landing.
const [A, B, C] = [110, 120, 130];
const BESIDE = {
  'a wait in plain words': [w => waits(w, A, 'the supplier answers'), true],
  'a day in plain words': [w => waits(w, A, 'the price list is agreed on Friday'), true],
  'a blocker whose task is finished': [w => { change(w, C, doc => { doc.lifecycle = 'DONE'; }); waits(w, A, `task #${C}: its contract lands first`); }, true],
  'its own pull request as blocker': [w => waits(w, A, 'pr #1100: it lands first'), true],
  'plain words and its own pull request': [w => waits(w, A, 'pr #1100: it lands first', 'the supplier answers'), true],
  'another task that is open': [w => waits(w, A, `task #${C}: its contract lands first`), false],
  'plain words and another task that is open': [w => waits(w, A, 'the supplier answers', `task #${C}: its contract lands first`), false],
  'a release that is not out': [w => waits(w, A, 'toolkit 99.0.0: the fix ships there'), false],
  'a day the owner named': [w => waits(w, A, 'owner #421 after 2099-01-02: the owner picks the day'), false],
  'a hold': [w => change(w, A, doc => { doc.lifecycle = 'HOLD'; }), false],
};
for (const [what, [step, lands]] of Object.entries(BESIDE)) test(`${lands ? 'red-first: ' : ''}a finished pull request beside ${what} is ${lands ? 'landed first by every reader' : 'held for every reader'}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  finished(w, A, 1100);
  step(w);
  const shown = queue(w), picks = w.cached().picks, error = plan(w, B, 'g0-b');
  assert.equal(status(w, A) === 'WAITING MERGE', lands);
  assert.deepEqual(shown.landing?.prs ?? null, lands ? [{ issue: A, pr: 1100 }] : null);
  assert.deepEqual(shown.chores.filter(({ issue }) => issue === A).map(({ kind }) => kind), lands ? ['merge'] : []);
  assert.equal(picks[0].issue, lands ? A : B);
  assert.equal(error?.code ?? null, lands ? 'QUEUE_ORDER' : null);
  if (lands) assert.deepEqual(refusedFor(error), [A]);
});

// Plain words hold new work until the controller reads them, also once the task they stand beside is finished.
for (const [what, blockers, next] of [
  ['a finished task and plain words', [`task #${C}: its contract lands first`, 'the supplier answers'], B],
  ['plain words alone', ['the supplier answers'], B],
  ['a finished task alone', [`task #${C}: its contract lands first`], A],
]) test(`a started task that lists ${what} is ${next === A ? 'the next pick' : 'a note for the controller and never the next pick'}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  change(w, C, doc => { doc.lifecycle = 'DONE'; });
  change(w, A, doc => { doc.lifecycle = 'ACTIVE'; });
  waits(w, A, ...blockers);
  const shown = queue(w);
  assert.equal(status(w, A), next === A ? 'UNBLOCKED' : 'NEXT UP');
  assert.deepEqual([shown.next, w.cached().picks[0].issue], [next, next]);
  assert.deepEqual(shown.chores.filter(({ issue }) => issue === A).map(({ kind }) => kind), next === A ? [] : ['note']);
  assert.equal(plan(w, B, 'g0-b')?.code ?? null, next === A ? 'QUEUE_ORDER' : null);
});

// A build that came back keeps its lane for six hours, as the controller's to-do; after them its review is the next start.
for (const full of [false, true]) test(`red-first: a returned build is the controller's to-do and not at work, and after six hours the first pick${full ? ', on a full board too' : ''}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  w.built(A, 1100);
  if (full) w.gate(B, 'G1', 'g1-b');
  const why = shown => shown.rows.find(({ issue }) => issue === A).why;
  later(w, 5);
  const within = queue(w);
  assert.equal(status(w, A), 'IN PROGRESS');
  assert.deepEqual(within.chores.filter(({ issue }) => issue === A).map(({ kind }) => kind), ['returned']);
  assert.doesNotMatch(why(within), /at work now/);
  later(w, 2);
  const after = queue(w);
  assert.equal(status(w, A), 'UNBLOCKED');
  assert.deepEqual([after.next, after.more, after.chores.filter(({ issue }) => issue === A).map(({ kind }) => kind)], [A, false, ['returned']]);
  assert.equal(refusedFor(plan(w, C, 'g0-c'))[0], A, 'a start past it is refused for the task the pick names');
  w.lanes(full ? 1 : 2);
  assert.equal(w.start(A, 'G2', 'g2-a', { over: true, queue: [] }).error?.code ?? null, full ? 'LANE_CAP' : null);
});

test(`one landing takes at most ${TRAIN_CAP} finished pull requests, and names the others`, () => {
  const tasks = Array.from({ length: TRAIN_CAP + 2 }, (_, i) => 110 + i);
  const w = new LaneWorld({ tasks });
  for (const issue of tasks) finished(w, issue, issue * 10);
  const { landing } = queue(w);
  assert.deepEqual(landing.prs.map(({ issue }) => issue), tasks.slice(0, TRAIN_CAP));
  assert.deepEqual(landing.apart, tasks.slice(TRAIN_CAP).map(issue => ({ issue, pr: issue * 10, why: 'waits for the next train' })));
});

test('red-first: one that clashes, waits for the owner or lacks what the landing asks joins no landing, a draft too, and says why', () => {
  const apart = {
    120: [{ draft: true, conflict: true }, 'conflicts with main, still a draft'],
    130: [{ draft: true, owner: true }, "waits for the owner's OK, still a draft"],
    140: [{ behind: true, owner: true }, 'behind main'],
    150: [{ missing: 'uat' }, 'its body has no valid `UAT:` line'],
    160: [{ draft: true, missing: 'version' }, 'draft'],
    170: [{ missing: 'a reason a newer copy wrote' }, 'cannot land with others now'],
  };
  const w = new LaneWorld({ tasks: [A, ...Object.keys(apart).map(Number), 180] });
  finished(w, A, 1100);
  for (const [issue, [facts]] of Object.entries(apart)) finished(w, Number(issue), issue * 10, facts);
  finished(w, 180, 1800, { draft: true });
  const { landing } = w.cached().picks[0]; // As the last pass read them.
  assert.deepEqual(landing.prs.map(({ issue }) => issue), [A, 180], 'a draft with nothing else in its way joins');
  // One that waits only for the owner comes last, as nobody else has a step on it.
  assert.deepEqual(landing.apart, [120, 140, 150, 160, 170, 130].map(issue => ({ issue, pr: issue * 10, why: apart[issue][1] })));
});

for (const [what, asked, clash] of [['the open list and the landings', /toolkitMarker/, false], ['every read of a pull request', /pullRequest/, null]]) test(`a pass where ${what} failed forgets the last answers on a clash and on the owner, so merge due is not said on an old read`, () => {
  const w = new LaneWorld({ tasks: [A, B] });
  w.binding.task_prs = { auto_merge: 'after-gates' };
  finished(w, A, 1100);
  w.ok('reconcile --apply');
  assert.match(w.row(A)[1], /merge due$/);
  w.github.intercept(call => (asked.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  w.ok('reconcile --apply');
  assert.match(w.row(A)[1], /not known whether it can merge$/);
  const [kept] = w.child(A).private.open_prs;
  assert.deepEqual([kept.conflict, kept.owner], [clash, null]);
});

test('red-first: where checks nobody has read hold every lane, the refusal names the pass that ends it, as a command', () => {
  const w = new LaneWorld({ tasks: [A, B] });
  w.lanes(1);
  finished(w, A, 1100, { checks: 'UNREAD' });
  const unread = plan(w, B, 'g0-b', { queue: ['--queue-skip', 'INT-TEST-1'] });
  assert.equal(unread?.code, 'LANE_CAP');
  assert.match(unread.message, /run `node "[^"]+programme\.cjs" refresh`, then try again/);
  read(w, A, 1100, { checks: 'RUNNING' });
  assert.doesNotMatch(plan(w, B, 'g0-b2', { queue: ['--queue-skip', 'INT-TEST-1'] }).message, /refresh`/, 'checks a pass read as running end by themselves');
});

for (const [what, hold] of [
  ['a blocked task', doc => { doc.blockers = [`task #${C}: its contract lands first`]; }],
  ['a task that waits for the owner\'s decision', doc => { doc.lifecycle = 'WAITING_OWNER'; doc.next_action = 'Owner: choose the supplier'; }],
]) test(`red-first: ${what} whose checks run gets no WAIT_AGED a day after its last work`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  finished(w, A, 1100);
  change(w, A, hold);
  later(w, 30);
  const pr = w.github.prs.get(1100);
  pr.contexts = pr.contexts.map(check => ({ ...check, status: 'IN_PROGRESS', conclusion: null, completedAt: null, startedAt: w.now() }));
  w.ok('reconcile --apply');
  assert.equal(status(w, A), 'IN PROGRESS');
  assert.equal(w.parent().attention.some(({ code, issue }) => code === 'WAIT_AGED' && issue === A), false);
});

test('red-first: a hook pack row whose wait has a key nobody reads is refused', () => {
  const row = wait => rowErrors({ id: 'GOV.fixture', hosts: ['claude'], event: 'Stop', payload: {}, kind: 'hostile', fixture: { repo: { governance: 'enabled' }, attention_net: [], waits: [{ issue: 7, on: [{ kind: 'pr', number: 5, cleared: true, ...wait }] }] }, expect: { decision: 'allow' }, status: 'pass' }).filter(text => /^fixture\.waits/.test(text));
  assert.deepEqual(row({}), []);
  assert.equal(row({ own: true }).length, 1);
});

// Boards made up from a seed: each task gets one shape. Whatever the pick names can be started, and where a start is refused
// for the queue order, the pick names every task it is refused for, in the same order.
const SHAPES = {
  'never started': (w, issue) => change(w, issue, doc => { doc.lifecycle = 'PLANNED'; }),
  'started, nobody on it': () => {},
  'a plan at work': (w, issue) => w.gate(issue, 'G0', `g0-${issue}`),
  'a build at work': (w, issue) => w.gate(issue, 'G1', `g1-${issue}`),
  'a build returned': (w, issue) => w.built(issue, issue * 10),
  'a build returned that took no lane since': (w, issue) => { w.built(issue, issue * 10); change(w, issue, doc => { for (const entry of doc.gate.returns) entry.at = new Date(w.github.clock - 7 * HOUR).toISOString(); }); },
  'a review that failed': (w, issue) => { w.built(issue, issue * 10); w.reviewed(issue, issue * 10, 'FAIL'); },
  'a finished one': (w, issue) => finished(w, issue, issue * 10),
  'a finished one that clashes': (w, issue) => finished(w, issue, issue * 10, { conflict: true }),
  'a finished draft for the owner': (w, issue) => finished(w, issue, issue * 10, { draft: true, owner: true }),
  'a finished one for the owner': (w, issue) => finished(w, issue, issue * 10, { owner: true }),
  'a finished one whose checks run': (w, issue) => finished(w, issue, issue * 10, { checks: 'RUNNING' }),
  'a finished one whose checks were not read': (w, issue) => finished(w, issue, issue * 10, { checks: 'UNREAD' }),
  'a finished one beside plain words': (w, issue) => { finished(w, issue, issue * 10); waits(w, issue, 'the supplier answers'); },
  'plain words, nobody on it': (w, issue) => waits(w, issue, 'the supplier answers'),
  'blocked': (w, issue) => waits(w, issue, 'toolkit 99.0.0: the fix ships there'),
  'freed': (w, issue) => { waits(w, issue, 'toolkit 99.0.0: the fix ships there'); waits(w, issue); },
  'on hold': (w, issue) => change(w, issue, doc => { doc.lifecycle = 'HOLD'; }),
};
const numbers = seed => { let at = seed; return below => { at = (at * 48271) % 2147483647; return at % below; }; };
const BOARDS = 24, SIZE = 6;
for (let seed = 1; seed <= BOARDS; seed += 1) test(`made-up board ${seed}: what the pick names can be started, and what a start is refused for the pick names first`, () => {
  const roll = numbers(seed * 7919), names = Object.keys(SHAPES), tasks = Array.from({ length: SIZE }, (_, i) => 110 + i * 10), fresh = 300;
  const w = new LaneWorld({ tasks: [...tasks, fresh] });
  const made = tasks.map(issue => { const name = names[roll(names.length)]; SHAPES[name](w, issue); return `#${issue} ${name}`; }).join('; ');
  const docs = w.docs(), board = w.board(docs), parent = w.parent(), picks = [], landed = new Set();
  for (let row; (row = state.lanePickRow(parent, docs, board, { skip: new Set(picks.map(({ issue }) => issue)) }));) { picks.push({ issue: row.outcome.issue, landing: Boolean(row.landing), more: row.more }); for (const { issue } of row.landing?.prs ?? []) landed.add(issue); }
  const named = [...new Set([...landed, ...picks.map(({ issue }) => issue)])];
  // The first pick starts at once, or is a landing, which is no start.
  const [first] = picks;
  if (!first.landing) assert.deepEqual(state.tasksAhead(parent, docs, board, first.issue).map(({ issue }) => issue), [], `the first pick, #${first.issue}, waits for no other: ${made}`);
  // A new plan of the last task is refused for exactly what a free lane is offered before it, but for a next step that is no new work.
  const error = plan(w, fresh, 'g0-fresh'), asked = error ? refusedFor(error) : [];
  assert.equal(error?.code ?? 'QUEUE_ORDER', 'QUEUE_ORDER', error?.message);
  assert.deepEqual(asked.filter(issue => !named.includes(issue)), [], `the pick names every task a start is refused for: ${made}`);
  assert.deepEqual([...asked].sort((a, b) => named.indexOf(a) - named.indexOf(b)), asked, `in the same order: ${made}`);
  assert.equal(picks.at(-1).issue, fresh, `the last task is the last pick: ${made}`);
  // The first pick starts for real: another slice of a task with open work, a landing by its pull request, or the task's own next gate.
  if (first.landing) return;
  const { role, state: at } = w.child(first.issue).gate, next = role === 'G1' && at === 'SUBMITTED' ? 'G2' : role === 'G2' ? 'G1' : 'G0', open = ['SUBMITTED', 'ACTIVE'].includes(at);
  const started = first.more ? plan(w, first.issue, 'g0-first', { slice: 'more' })
    : w.start(first.issue, next, 'first', { over: open, fix: role === 'G2' ? first.issue * 10 : null, queue: [] }).error;
  assert.equal(started, null, `the first pick, #${first.issue}, starts: ${started?.message} ${made}`);
});
