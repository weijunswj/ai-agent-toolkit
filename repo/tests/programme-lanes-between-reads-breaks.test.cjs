'use strict';

// Break list (#1808 rows 473, 490, 493 and 495): each place of the count, of the file it is kept in and of the turn end that leaves a piece of work out, takes two as one or calls a number known, by four inputs that meet its condition and must still be
// counted right: plain, a second job or pull request beside it, a second one open, and a read that failed or a second write. Each world is made by the real commands, its right number written first; the queue, a start at that limit and the turn end are asked.
// Each input: [the right number, the world before the last whole read, what came after it, what main said, what the branch said before this]. The last two are queue/turn end, left out or null where both were right.

const assert = require('node:assert/strict');
const test = require('node:test');
const { head } = require('./support/lane-world.cjs');
const S = require('./support/lane-steps.cjs');
const { A, B, C, aboard, build, counted, ends, go, inherits, keptThrough, later, opens, rehearsed, stop, world } = require('./support/lane-moments.cjs');

const UNKNOWN = 'not known';
const step = (...prs) => w => { assert.equal(S.step(w, ...prs), 'goes on'); };
const all = (...acts) => w => { for (const act of acts) act(w); };
// The page of `issue` names its pull request, whose checks no pass read there.
const unseen = (w, issue) => w.change(issue, doc => ({ ...doc, pr: { ...doc.pr, checks: { ...doc.pr.checks, state: 'PENDING', at_head: null } }, private: { ...doc.private, open_prs: [] } }));
const review = (w, slice, issue) => go(w, issue, 'G2', `g2-${slice}`, { slice });
const unread = (w, issue, number, others = []) => w.pass(issue, number, others, new Map([[number, { checks: 'UNREAD' }]]));
// 140 named for #260, whose builder returned on it and was stopped, beside the builder of #250, which began before it was opened.
const named = w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.back(B, `g1-${B}`, head(140)); later(w); stop(w, null, B); w.pass(B, 140); w.pass(A, 140); };
// A builder at work on #250, and `numbers` its page lists, opened before it began.
const older = (...numbers) => w => { for (const number of numbers) opens(w, number, [A], false); build(w, 'a'); opens(w, 149, [A], false); w.pass(A, 149, numbers); };
const finished = (issue, number, names = [issue]) => w => { later(w); w.built(issue, number, { names }); w.passed(issue, number); w.pass(issue, number); };
// The landing of #250's 140 under way: it was pushed to after its review.
const landing = (issue, number, names) => w => { finished(issue, number, names)(w); later(w); S.pushed(issue, number, { checks: 'GREEN' })(w); w.pass(issue, number); };
const fixing = (issue, number) => w => { later(w); w.built(issue, number); w.reviewed(issue, number, 'FAIL'); go(w, issue, 'G1', `g1-fix-${number}`, { fix: number, over: true }); w.pass(issue, number); };
const runs = (issue, number) => w => { w.checking.add(number); w.pass(issue, number); };
const train = (issue, number, checks = 'RUNNING', on = 170) => w => { finished(issue, number)(w); aboard(w, issue, { [number]: on }, checks); };
// Trains that stand still: seven hours after their last push, so no landing is under way.
const still = (...trains) => w => { all(...trains)(w); w.github.clock += 7 * 60 * 60000; };
const waits = (issue, on) => S.patched(issue, { blockers: [`task #${on}: its page`] });
const done = issue => w => S.patched(issue, { lifecycle: 'DONE', completed_at: w.now() })(w);
const returned = (issue, number) => w => { later(w); w.built(issue, number); };
const plan = (issue, more) => w => go(w, issue, 'G0', `g0-${issue}`, more);
const none = () => {};

const PLACES = {
  'programme-lane-cycles.cjs standsFor: a builder stands for one that it can have made, but none another task is named for': {
    'its one is named for another task': [2, named, none],
    'two builders beside it': [3, w => { build(w, 'b'); named(w); }, none],
    'a second one open, which the builder can have made': [2, w => { named(w); opens(w, 141); w.pass(A, 141, [140]); }, none],
    'its checks were not read': [2, w => { named(w); w.checking.delete(140); unread(w, A, 140); unread(w, B, 140); }, none],
    'it was named since the last whole read': [2, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(B, 140); w.pass(A, 140); }, w => { later(w); w.back(B, `g1-${B}`, head(140)); later(w); stop(w, null, B); }],
    'the other task has it on no page, and it runs beside that builder': [1, w => { opens(w, 149, [A], false); build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.back(B, `g1-${B}`, head(140)); later(w); stop(w, null, B); w.pass(A, 149, [140]); }, none],
  },
  'programme-lane-cycles.cjs pulls: an open one that a page only lists adds none, but its landing step does': {
    'a step of it': [2, older(140), step(140), '1/1', null],
    'no step of it': [1, older(140), none],
    'a second one, with a step each': [3, older(140, 141), all(step(140), step(141)), '1/1', null],
    'a builder of another task can have made it': [2, w => { build(w, null, B); older(140)(w); w.pass(B, 140); }, step(140)],
    'its checks were not read': [2, w => { older(140)(w); w.pass(A, 149, [140], new Map([[140, { checks: 'UNREAD' }]])); }, step(140), '1/1', null],
  },
  'programme-lane-cycles.cjs pulls: two pages of one pull request are one piece, and one that never read it says nothing': {
    'both say its checks run': [2, w => { plan(C)(w); returned(A, 140)(w); stop(w, null); runs(B, 140)(w); w.pass(A, 140); }, none],
    'a second one that runs on both': [2, w => { plan(C)(w); returned(A, 140)(w); stop(w, null); runs(B, 140)(w); w.checking.delete(140); opens(w, 141, [A, B]); w.pass(A, 140, [141]); w.pass(B, 141); }, none],
    'the other never read it': [1, w => { plan(C)(w); returned(A, 140)(w); stop(w, null); w.pass(A, 140); w.pass(B, 140); unseen(w, B); }, none],
    'the lower task never read it': [1, w => { plan(C)(w); returned(B, 140)(w); stop(w, null, B); w.pass(B, 140); w.pass(A, 140); unseen(w, A); }, none],
    'only the lower task read that its checks run': [1, w => { returned(B, 140)(w); stop(w, null, B); w.pass(B, 140); runs(A, 140)(w); }, none, '1/0', null],
    'only the higher one did': [1, w => { returned(A, 140)(w); stop(w, null); w.pass(A, 140); runs(B, 140)(w); }, none, '1/0', null],
    'a job of the other is on it': [2, w => { plan(C)(w); returned(A, 140)(w); stop(w, null); runs(A, 140)(w); w.checking.delete(140); w.pass(B, 140); review(w, 'r', B); }, none, '2/3', null],
  },
  'programme-lane-cycles.cjs pulls: a landing under way moves': {
    'plain': [1, landing(A, 140), none],
    'a job at work beside it': [2, w => { landing(A, 140)(w); plan(C)(w); }, none],
    'two of them, and one more step': [3, all(landing(A, 140), landing(B, 145), finished(C, 150)), step(150), '2/2', null],
    'its checks were not read': [1, w => { landing(A, 140)(w); unread(w, A, 140); }, none],
    'a step of it': [1, landing(A, 140), step(140)],
  },
  'programme-lane-cycles.cjs trains: a train adds none where its own pull request moves or a job is on it': {
    'its own pull request runs': [1, all(train(B, 145), runs(C, 170)), none],
    'a job at work beside it': [2, all(train(B, 145), runs(C, 170), plan(A)), none],
    'a second train': [2, all(train(B, 145), train(A, 140, 'RUNNING', 180), runs(C, 170)), none],
    'its own checks are done, and a review of it is at work': [1, w => { train(B, 145)(w); w.pass(C, 170); review(w, 'train', C); }, none, '2/2', null],
    'the train of a member was not read, and its own runs': [1, all(train(B, 145, 'UNREAD'), runs(C, 170)), none],
  },
  'programme-lane-cycles.cjs steps: a step adds none where its landing moves': {
    'its checks run': [1, all(finished(A, 140), runs(A, 140)), step(140)],
    'its fix round is at work': [1, fixing(A, 140), step(140)],
    'its train is built': [1, train(B, 145), step(145)],
    'the train\'s own pull request runs': [1, all(still(train(B, 145, 'GREEN')), runs(C, 170)), step(145)],
    'a review of its train is at work': [1, w => { still(train(B, 145, 'GREEN'))(w); w.pass(C, 170); review(w, 'train', C); }, step(145)],
    'its checks were not read': [1, w => { finished(A, 140)(w); unread(w, A, 140); }, step(140)],
    'a second one, which stands still': [2, all(finished(A, 140), runs(A, 140), finished(B, 145)), all(step(140), step(145)), '1/1', null],
    'its train stands still': [1, still(train(B, 145, 'GREEN')), step(145), '0/0', null],
  },
  'programme-lane-cycles.cjs steps: two steps of one landing are one piece': {
    'one of two together goes on alone': [1, all(finished(A, 140), finished(B, 145)), all(step(140, 145), step(145)), '0/0', null],
    'two members of one train that stands still': [1, still(train(A, 140, 'GREEN'), train(B, 145, 'GREEN')), all(step(140), step(145)), '0/0', '2/2'],
    'the train and a member': [1, still(train(B, 145, 'GREEN')), all(step(145), step(170)), '0/0', '2/2'],
    'members of two trains': [2, still(train(A, 140, 'GREEN'), train(B, 145, 'GREEN', 180)), all(step(140), step(145)), '0/0', null],
    'two that no task has': [2, all(S.update(301), S.update(302)), all(step(301), step(302)), '0/0', null],
  },
  'programme-lane-cycles.cjs match: a step is in the lane of a builder that can have made it, one each': {
    'a fix round at work on another': [2, all(fixing(A, 140), finished(B, 145)), step(145), '1/1', null],
    'two builders and three steps': [3, w => { build(w, 'a'); build(w, 'b'); for (const number of [140, 141, 142]) opens(w, number, [A], false); w.pass(A, 142, [140, 141]); }, all(step(140), step(141), step(142)), '2/2', '2/2, starts'],
    'one runs and one has a step': [2, w => { build(w, 'a'); opens(w, 140, [A], false); opens(w, 141); w.pass(A, 141, [140]); }, step(140), '1/1', null],
    'the builder is stopped after the step': [1, w => { build(w, 'a'); opens(w, 140, [A], false); w.pass(A, 140); }, all(step(140), w => { later(w); stop(w, 'a'); }), '0/1', null],
    'its train has another that the builder can have made': [1, still(w => { build(w, 'a'); opens(w, 140, [A], false); aboard(w, A, { 140: 170 }, 'GREEN'); }, train(B, 145, 'GREEN')), step(145)],
    'a plan follows the builder that can have made it, and it runs': [2, w => { build(w, 'a'); later(w); stop(w, 'a'); go(w, A, 'G0', 'g0-a', { slice: 'a' }); opens(w, 140, [A], false); runs(A, 140)(w); }, none],
    'a plan at work makes none': [2, w => { plan(A)(w); opens(w, 140, [A], false); w.pass(A, 140); }, step(140), '1/1', null],
  },
  'programme-attention-cache.cjs withWork: what a task waits on is not in its own record': {
    'its blocker is done': [UNKNOWN, all(returned(A, 140), plan(C), waits(A, B)), done(B), '2/1', '2/1'],
    'a second job of it is at work': [UNKNOWN, w => { build(w, 's'); returned(A, 140)(w); waits(A, B)(w); }, done(B), '2/1', '2/1'],
    'a write on it while it waits': [UNKNOWN, all(returned(A, 140), waits(A, B), plan(C)), S.patched(A, { next_action: 'Controller: reads it' }), '1/1', '1/1'],
    'a write on a third task changes nothing of it': [2, all(returned(A, 140), waits(A, B), plan(C)), plan(B), '2/1', null],
    'a second write after one that left it not known': [UNKNOWN, all(returned(A, 140), plan(C), waits(A, B)), all(done(B), w => { later(w); stop(w, null, C); }), '1/1', '1/0'],
  },
  'programme-attention-cache.cjs withWork: a landing of one that two tasks have hangs on whose it is': {
    'the other task is written': [UNKNOWN, w => { landing(A, 140)(w); w.pass(B, 140); }, plan(B), '2/1', '2/2'],
    'it is written itself': [UNKNOWN, w => { landing(A, 140)(w); w.pass(B, 140); }, S.patched(A, { next_action: 'Controller: lands it' }), '1/1', '1/1'],
    'a task that does not have it': [2, w => { landing(A, 140)(w); w.pass(B, 140); }, plan(C), '2/1', null],
    'no other task has it': [2, landing(A, 140), all(plan(B), S.patched(A, { next_action: 'Controller: lands it' })), '2/1', null],
    'the builder of another returns at its head, and its page does not list it': [2, w => { build(w, null, B); landing(A, 140)(w); }, w => { later(w); w.back(B, `g1-${B}`, head(140, 2)); }],
    'the other task is finished': [UNKNOWN, w => { landing(A, 140)(w); plan(C)(w); w.pass(B, 140); }, done(B), '2/2', '2/2'],
    'a fix round of another task starts on it': [UNKNOWN, w => { landing(A, 140, [A, B])(w); opens(w, 145, [B], false); w.pass(B, 145, [140]); }, w => go(w, B, 'G1', 'g1-fix-140', { fix: 140 }), '1/1', '1/1'],
    'the builder of another task returns on it, which its page lists': [UNKNOWN, w => { landing(A, 140, [A, B])(w); opens(w, 145, [B], false); build(w, null, B); w.pass(B, 145, [140]); }, w => { later(w); w.back(B, `g1-${B}`, head(140, 2)); }, '1/2', '1/1'],
    'the page of the other task only lists it': [2, w => { landing(A, 140)(w); opens(w, 145, [B], false); w.pass(B, 145, [140]); }, plan(B), '2/1', null],
  },
  'programme-attention-cache.cjs withPatched: a write that came while a whole read ran stays in what it saves': {
    'a plan started': [1, none, S.midPass(plan(B)), '1/0', null],
    'two did': [2, none, S.midPass(plan(B), plan(C)), '2/0', null],
    'a builder returned on one that another task\'s builder can have made': [2, w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); }, S.midPass(w => w.back(B, `g1-${B}`, head(140)))],
    'the task that another waits on was done': [UNKNOWN, all(returned(A, 140), plan(C), waits(A, B)), S.midPass(done(B)), '2/1', '2/1'],
    'one came when the number was not known already': [UNKNOWN, all(returned(A, 140), plan(C), waits(A, B)), all(done(B), S.midPass(S.patched(A, { next_action: 'Controller: reads it' }))), '2/2', '2/1'],
  },
};

const answers = (t, w, right) => {
  const end = ends(t, w), queue = w.ok('show --queue').lanes.cycles.length, at = Math.max(1, right === UNKNOWN ? queue : right); w.lanes(at);
  return { queue, end: end ?? UNKNOWN, start: w.start(280, 'G0', 'g0-more').error?.code ?? 'starts' };
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [what, [right, before, after, main, branch]] of Object.entries(inputs)) test(`${place}: ${what}: ${right}`, t => {
  const w = world(); w.cached(); before(w); later(w); w.cached(); later(w); after(w); later(w);
  const { queue, end, start } = answers(t, w, right);
  assert.deepEqual({ queue, end, start }, { queue: right === UNKNOWN ? counted(w) : right, end: right, start: 'LANE_CAP' }, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
});

// The places that use the number, each asked what it says itself. [what it must say, the world, what came after the whole read, what it is asked, what main said, what the branch said before this].
const broken = w => { const [file] = S.marks(w); S.rewrite(w, file, '{'); };
const landingOf = (live, ...prs) => w => { w.lanes(live); return S.step(w, ...prs); };
const free = live => w => { w.lanes(live); return inherits(w); };
const TWO = w => { build(w, 'a'); opens(w, 140, [A], false); opens(w, 141, [A], false); w.pass(A, 141, [140]); };
const USES = {
  'programme-lane-cycles.cjs holds: a landing goes on at the limit where it adds no lane to the steps under way': {
    'the builder that can have made it stands for another step': ['waits', TWO, step(140), landingOf(1, 141), 'goes on', 'goes on'],
    'nothing else is under way': ['goes on', TWO, none, landingOf(1, 141)],
    'a second builder beside it, and two steps': ['waits', w => { build(w, 'a'); build(w, 'b'); for (const number of [140, 141, 142]) opens(w, number, [A], false); w.pass(A, 142, [140, 141]); }, all(step(140), step(141)), landingOf(2, 142), null, 'goes on'],
    'another step of its own train': ['goes on', still(train(A, 140, 'GREEN'), train(B, 145, 'GREEN')), step(140), landingOf(1, 145), 'waits', 'waits'],
    'one that runs is open beside it': ['waits', w => { build(w, 'a'); opens(w, 140, [A], false); opens(w, 141); w.pass(A, 141, [140]); }, none, landingOf(1, 140)],
  },
  'programme-takeover-work.cjs slots: the landing steps under way here hold a lane, and a note that does not read leaves the number open': {
    'a step': [0, finished(A, 140), step(140), free(1), '1', '1'],
    'a step that a builder stands for': [1, TWO, step(140), free(2)],
    'its pull request was closed since': [1, finished(A, 140), all(step(140), w => { w.github.prs.get(140).state = 'CLOSED'; }), free(1)],
    'its note does not read': [UNKNOWN, finished(A, 140), all(step(140), broken), free(1), '1', '1'],
    'one of two does not': [UNKNOWN, all(finished(A, 140), finished(B, 145)), all(step(140), step(145), broken), free(3), '3', '3'],
  },
  'toolkit-keep-this.cjs: a compacted chat is told a number only where it is known': {
    'a step': [1, finished(A, 140), step(140), keptThrough, '0', '0'],
    'a write on a task that waits': [UNKNOWN, all(returned(A, 140), waits(A, B), plan(C)), S.patched(A, { next_action: 'Controller: reads it' }), keptThrough, '1', '1'],
    'a note that does not read': [UNKNOWN, all(finished(A, 140), plan(C)), all(step(140), broken), keptThrough, '1', '1'],
    'a step beside the builder that can have made two': [2, TWO, all(step(140), step(141)), keptThrough, '1', '1'],
  },
};
for (const [place, inputs] of Object.entries(USES)) for (const [what, [right, before, after, ask, main, branch]] of Object.entries(inputs)) test(`${place}: ${what}: ${right}`, () => {
  const w = world(); w.cached(); before(w); later(w); w.cached(); later(w); after(w); later(w);
  assert.equal(ask(w) ?? UNKNOWN, right, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
});

// Siblings: every place that shows or uses the lanes in use, asked in one world after a whole read, after one write and with landing steps under way. bump-version, toolkit-rebump-prs and the merge train ask as the landing at the end does
// (programme.cjs landingLane). A step has no row of its own on the board. [the world, its number, one write, its number then, the steps, its number then].
const SIBLINGS = {
  'a builder that can have made the three that have a step': [w => { build(w, 'a'); for (const number of [140, 141, 142]) opens(w, number, [A], false); w.pass(A, 142, [140, 141]); }, 1, plan(B), 2, all(step(140), step(141), step(142)), 4],
  'two builders, and one of them returned on the one that runs': [w => { build(w, 'a'); build(w, null, B); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140); }, 2, w => { later(w); w.back(B, `g1-${B}`, head(140)); }, 2, all(S.update(301), later, step(301)), 3],
  'a fix round, and the step of its own': [fixing(A, 140), 1, w => { later(w); stop(w, null); }, 0, step(140), 1],
  'a train that stands still, and a step of it': [still(train(B, 145, 'GREEN')), 0, plan(A), 1, step(145), 2],
  'a landing under way, and a step of another': [all(landing(A, 140), finished(B, 145)), 1, plan(B), 2, step(145), 3],
};
for (const [name, [before, whole, write, written, steps, stepped]] of Object.entries(SIBLINGS)) test(`every place says one number: ${name}: ${whole}, ${written} and ${stepped}`, t => {
  const w = world(); w.cached(); before(w); later(w); w.cached();
  const asked = (right, more = {}) => {
    later(w);
    const end = ends(t, w), at = live => { w.lanes(live); return { dry: rehearsed(w), takeover: inherits(w) }; };
    return { end, kept: keptThrough(w), queue: w.ok('show --queue').lanes.cycles.length, full: at(Math.max(1, right)), more: at(right + 1), ...more };
  };
  const rows = () => w.tasks.reduce((sum, issue) => sum + w.row(issue)[0], 0), all = (right, more = {}) => ({ end: right, kept: right, queue: right, full: { dry: right ? 'LANE_CAP' : 'WOULD_RUN', takeover: right ? 0 : 1 }, more: { dry: 'WOULD_RUN', takeover: 1 }, ...more });
  assert.deepEqual(asked(whole, { board: rows() }), all(whole, { board: whole }), 'after a whole read');
  write(w);
  assert.deepEqual(asked(written, { board: rows() }), all(written, { board: written }), 'after one write');
  w.lanes(9); steps(w);
  assert.deepEqual(asked(stepped), all(stepped), 'with its steps under way');
  w.lanes(stepped); assert.equal(w.start(280, 'G0', 'g0-more').error?.code, 'LANE_CAP', 'a start');
  w.lanes(9); finished(C, 150)(w); later(w); w.lanes(stepped); assert.match(S.step(w, 150), /^waits/, 'a landing'); w.lanes(stepped + 1); step(150)(w);
});
