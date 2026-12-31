'use strict';

// The break list of the lane limit (#1808 rows 443, 250 and 414): each place that lets a start or a landing step through, leaves
// something out, takes two things as one or says that nothing is left, with inputs that meet its condition and must still be stopped,
// counted or shown, through the real commands on a store of its own.
// The failure it prevents: a check that is right for the plain case and wrong for the one beside it.

const assert = require('node:assert/strict');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');

const [A, B, C, D, E] = [250, 260, 270, 280, 290];
const world = (live, ...all) => { const w = new LaneWorld({ tasks: [A, B, C, D, E] }); w.lanes(live); for (const step of all) step(w); return w; };
const gate = (issue, role, id, options) => w => w.gate(issue, role, id, options);
const read = (issue, number, facts, others = [], rest = []) => w => w.pass(issue, number, others, new Map([[number, facts], ...rest]));
const built = (issue, number) => w => w.built(issue, number);
const finished = (issue, number, facts = {}) => w => { w.built(issue, number); w.passed(issue, number); read(issue, number, facts)(w); };
// A second finished pull request of a task that has one, from a slice of its own.
const second = (issue, first, number, facts = {}) => w => {
  w.gate(issue, 'G1', `g1-${number}`, { slice: 'second' });
  w.pr(number, [issue]);
  w.back(issue, `g1-${number}`, head(number));
  w.pass(issue, first, [number]);
  w.passed(issue, number);
  read(issue, first, facts, [number], [[number, facts]])(w);
};
const now = (number, facts) => w => w.onGitHub(number, facts);
const unread = w => w.unread();
const aboard = { train: { pr: 900, checks: 'RUNNING' } };

const code = ({ error }) => error?.code ?? 'starts';
const full = answers => ['--queue-full', Object.entries(answers).map(([issue, choice]) => `${issue}=${choice}`).join('; ')];
// New work on task `issue`, each task ahead of it answered.
const plan = (issue, answers = {}, id = 'g0-new') => w => code(w.start(issue, 'G0', id, { queue: full(answers) }));
const ordered = (issue, role = 'G0') => w => code(w.start(issue, role, 'g-ordered'));
const look = (issue, number) => w => code(w.reopen(issue, 'G2', 'g2-look'));
const step = (...prs) => w => { const asked = cli.landingLane('.', prs, w.deps()); return asked?.refuse ? 'waits' : asked?.note ? 'goes on and says so' : 'goes on'; };
const next = w => { const { queue } = w.ok('show --queue'); return queue.landing ? queue.landing.prs.map(({ pr }) => pr).join(' ') : [queue.next, ...(queue.also ?? []), queue.then].filter(Boolean).join(' '); };
const picks = w => w.kept().lanes.picks.map(({ issue, landing, more }) => (landing ? landing.prs.map(({ pr }) => `PR ${pr}`).join('+') : more ? `${issue} again` : `${issue}`)).join(', ');
const page = (...issues) => w => issues.map(issue => /· (.*)$/.exec(w.cells(issue)[3].replace(/^.*?PROGRESS/, ''))?.[1] ?? '-').join(', ');
const last = (...all) => w => { let said; for (const one of all) said = one(w); return said; };

const PR = { [A]: 'pr #140' };
// place: { input: [the board, what is asked of it, the right answer] }
const PLACES = {
  'a start that adds no lane passes': {
    'another slice of a task at work': [world.bind(null, 1, gate(A, 'G1', 'g1-a')), w => code(w.start(A, 'G1', 'g1-two', { slice: 'two' })), 'LANE_CAP'],
    'a look at a finished one whose task has other work running': [() => world(1, finished(A, 140), gate(A, 'G0', 'g0-two', { slice: 'two' })), look(A, 140), 'LANE_CAP'],
    'a fix round of the second open one while the first one moves': [() => world(1, finished(A, 140), w => { w.lanes(2); second(A, 140, 141)(w); w.lanes(1); }, read(A, 140, { checks: 'RUNNING' }, [141])), w => code(w.start(A, 'G1', 'g1-fix', { fix: 141, slice: 'second' })), 'LANE_CAP'],
    'new work where GitHub cannot be read': [() => world(1, finished(A, 140, { checks: 'RUNNING' }), unread), plan(B, PR), 'LANE_CAP'],
  },
  'what finished work does not want is free for new work': {
    'its checks failed': [() => world(1, finished(A, 140, { checks: 'RED' })), plan(B, PR), 'LANE_CAP'],
    'its checks never started': [() => world(1, finished(A, 140, { checks: 'NOT_STARTED' })), plan(B, PR), 'LANE_CAP'],
    'its task has other work running': [() => world(2, finished(A, 140, { behind: true }), gate(A, 'G0', 'g0-two', { slice: 'two' })), plan(B, PR), 'LANE_CAP'],
    'two of one task that cannot land together': [() => world(9, finished(A, 140), second(A, 140, 141, { conflict: true }), w => w.lanes(2)), last(plan(B, PR, 'g0-one')), 'LANE_CAP'],
    'one that lands with another task\'s, and one that cannot': [() => world(9, finished(A, 140), finished(B, 150), second(B, 150, 151), read(B, 150, {}, [151], [[151, { conflict: true }]]), w => w.lanes(2)), plan(C, { ...PR, [B]: 'pr #150' }), 'LANE_CAP'],
    'main moved since the pass, and GitHub cannot be read': [() => world(1, finished(A, 140), now(140, { behind: true }), unread), plan(B, PR), 'LANE_CAP'],
  },
  'one that waits only for the owner keeps no lane': {
    'it is behind main too': [() => world(1, finished(A, 140, { owner: true, behind: true })), plan(B, PR), 'LANE_CAP'],
    'it clashes with main': [() => world(1, finished(A, 140, { owner: true, conflict: true })), plan(B, PR), 'LANE_CAP'],
    'the one beside it can land': [() => world(1, finished(A, 140, { owner: true }), finished(B, 150)), plan(C, { ...PR, [B]: 'pr #150' }), 'LANE_CAP'],
    'its checks cannot be read': [() => world(1, finished(A, 140, { owner: true }), now(140, { owner: true, checks: 'UNREAD' })), plan(B, PR), 'LANE_CAP'],
    'nothing else is to do': [() => world(1, finished(A, 140, { owner: true })), plan(B, PR), 'starts'],
  },
  "the owner's recorded order goes before finished work": {
    'at the limit': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c')), ordered(B), 'LANE_CAP'],
    'a second one after it': [() => world(1, finished(A, 140)), last(ordered(B), w => code(w.start(C, 'G0', 'g0-again'))), 'LANE_CAP'],
    'no record, only answers': [() => world(1, finished(A, 140)), plan(B, PR), 'LANE_CAP'],
    'a build of the finished one\'s own task': [() => world(2, finished(A, 140)), w => { const { error } = w.run(`assign --issue ${A} --role G1 --assignment g1-more --slice more`, '--queue-skip', 'INT-TEST-1'); return error?.code ?? 'starts'; }, 'LAND_FIRST'],
  },
  'a landing step goes on where something could not be read': {
    'the look that landed it': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), unread), look(A, 140), 'starts'],
    'a new plan': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), unread), plan(B, PR), 'LANE_CAP'],
    'a review of one that has not passed': [() => world(1, finished(A, 140), w => { w.lanes(2); w.built(B, 150); w.github.clock += 7 * 3600000; w.lanes(1); }, gate(C, 'G1', 'g1-c'), unread), w => code(w.start(B, 'G2', 'g2-b', { over: true })), 'LANE_CAP'],
    'other work of its own task': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), unread), w => code(w.start(A, 'G0', 'g0-two', { slice: 'two' })), 'LANE_CAP'],
  },
  'a step of a landing that holds its lane goes on': {
    'only other work of its task holds one': [() => world(1, finished(A, 140), gate(A, 'G0', 'g0-two', { slice: 'two' })), step(140), 'waits'],
    'only another pull request of its task holds one': [() => world(9, finished(A, 140), second(A, 140, 141), read(A, 140, {}, [141], [[141, { checks: 'RUNNING' }]]), w => w.lanes(1)), step(140), 'waits'],
    'a train without it holds one': [() => world(1, finished(A, 140), finished(B, 150, aboard)), step(140), 'waits'],
    'its checks ran at the last pass and are done now': [() => world(1, finished(A, 140, { checks: 'RUNNING' }), w => { w.github.clock += 7 * 3600000; }, now(140, {}), w => { w.lanes(9); w.gate(C, 'G1', 'g1-c'); w.lanes(1); }), step(140), 'waits'],
    'its train holds one, on another member': [() => world(9, finished(A, 140, aboard), finished(B, 150, aboard), w => w.lanes(1)), step(150), 'goes on'],
  },
  'a landing step goes on where its lane cannot be judged': {
    'the store cannot be read': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c'), w => w.unread(/./)), step(140), 'goes on and says so'],
    'a pull request no task has': [() => world(1, finished(A, 140), gate(C, 'G1', 'g1-c')), step(999), 'waits'],
    'governance is on and its settings here are out of date': [() => null, () => { const f = fixture({ after: test.after }); return cli.landingLane(f.repo, [140])?.note ? 'goes on and says so' : 'goes on'; }, 'goes on and says so'],
    'a fault of Toolkit\'s own': [() => world(1, finished(A, 140)), w => { try { cli.landingLane('.', [140], { ...w.deps(), now: () => { throw new TypeError('a fault'); } }); return 'hidden'; } catch (error) { return error.message; } }, 'a fault'],
  },
  'GitHub is read only where a task has a finished pull request': {
    'it passed its review after the last pass': [() => world(1, built(A, 140), w => { w.passed(A, 140); w.onGitHub(140, { behind: true }); }), plan(B, PR), 'LANE_CAP'],
    'its train closed since the pass': [() => world(1, finished(A, 140, aboard), w => { w.github.prs.delete(900); w.github.clock += 7 * 3600000; }), plan(B, PR), 'LANE_CAP'],
    'a second one beside one that waits for the owner': [() => world(1, finished(A, 140, { owner: true }), finished(B, 150, { owner: true }), now(150, { owner: true, behind: true })), plan(C, { ...PR, [B]: 'pr #150' }), 'LANE_CAP'],
    'none, and GitHub cannot be read': [() => world(1, unread), w => code(w.start(A, 'G0', 'g0-a', { queue: [] })), 'starts'],
  },
  'a pull request missing from the open ones is closed': {
    'one of two merged': [() => world(1, finished(A, 140), finished(B, 150), w => w.merged(140)), next, '150'],
    'merged, and its lane is given at once': [() => world(1, finished(A, 140), w => w.merged(140)), w => code(w.start(B, 'G0', 'g0-b')), 'starts'],
    'the open ones cannot be read, so no landing is offered': [() => world(1, finished(A, 140), unread), next, '250 260'],
    'its own task goes on after it': [() => world(2, finished(A, 140), w => w.merged(140)), next, '250'],
  },
  'a started task leaves the saved picks': {
    'its other slices stay': [() => world(9), last(w => w.cached(), gate(A, 'G0', 'g0-a'), picks), '250 again, 260, 270, 280, 290'],
    'a second start of it': [() => world(9), last(w => w.cached(), gate(A, 'G0', 'g0-a'), gate(A, 'G0', 'g0-two', { slice: 'two' }), picks), '250 again, 260, 270, 280, 290'],
    'its finished one stays beside other work': [() => world(9, finished(A, 140)), last(w => w.cached(), gate(A, 'G0', 'g0-two', { slice: 'two' }), w => picks(w).split(',')[0]), 'PR 140'],
    'one of its two finished ones is started': [() => world(9, finished(A, 140), second(A, 140, 141, { conflict: true })), last(w => w.cached(), w => assert.match(picks(w), /^PR 140, PR 141, /), w => { const { error } = w.start(A, 'G1', 'g1-fix', { fix: 141, slice: 'second' }); assert.equal(error, null, error?.message); }, w => picks(w).split(', 2')[0]), 'PR 140'],
    'another task of the same train stays': [() => world(9, finished(A, 140), finished(B, 150)), last(w => w.cached(), w => w.reopened(A, 'G2', 'g2-look'), w => picks(w).split(',')[0]), 'PR 150'],
  },
  "a member of a train shares its train's lane": {
    'other work of its task holds one of its own': [() => world(9, finished(A, 140, aboard), finished(B, 150, aboard), gate(B, 'G0', 'g0-two', { slice: 'two' })), page(A, B), '1 lane, 1 lane'],
    'a second train': [() => world(9, finished(A, 140, aboard), finished(B, 150, aboard), finished(C, 160, { train: { pr: 901, checks: 'RUNNING' } }), finished(D, 170, { train: { pr: 901, checks: 'RUNNING' } })), page(A, B, C, D), '1 lane, shares 1 lane, 1 lane, shares 1 lane'],
    'one that is in no train': [() => world(9, finished(A, 140, aboard), finished(B, 150, aboard), finished(C, 160, { checks: 'RUNNING' })), page(A, B, C), '1 lane, shares 1 lane, 1 lane'],
    "the train's checks cannot be read": [() => world(9, ...[[A, 140], [B, 150]].map(([issue, number]) => finished(issue, number, { train: { pr: 900, checks: 'UNREAD' } }))), page(A, B), '1 lane, shares 1 lane'],
  },
  'the next one is named, and the first new one after those at work': {
    'every task is at work': [() => world(9, ...[A, B, C, D, E].map(issue => gate(issue, 'G0', `g0-${issue}`))), next, '250 260 270 280 290'],
    'one between them is blocked': [() => world(9, gate(A, 'G0', 'g0-a'), w => w.change(B, doc => ({ ...doc, blockers: ['the supplier answers'] }))), next, '250 270'],
    'a finished one behind it all': [() => world(9, gate(A, 'G0', 'g0-a'), finished(E, 190)), next, '190'],
    'GitHub cannot be read': [() => world(9, gate(A, 'G0', 'g0-a'), unread), next, '250 260'],
  },
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [input, [board, ask, right]] of Object.entries(inputs)) test(`${place}: ${input}`, () => assert.equal(ask(board()), right));
