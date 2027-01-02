'use strict';

// Break list (#1808 rows 476, 479, 490, 493 and 515): each place of the count of lanes that joins a job to a pull request by what another task's page says, or leaves a number unsaid, by inputs that meet its condition: plain, a second job or pull request beside it, a
// second one open, and a read that failed or a write since. The right number is written first; the queue, a start at that limit and the turn end are asked, on worlds that the real commands make.
// The failures it prevents: a fix round counted beside its own pull request, so a start below the limit was refused; and a turn end that offered a lane which the start then refused.
// Each input: [the right number, the world before the last whole read, what came after it, what main said, what the branch said before this]. The last two are queue/turn end/start at that limit, and null or left out where it said what is said now.

const assert = require('node:assert/strict');
const test = require('node:test');
const { head } = require('./support/lane-world.cjs');
const S = require('./support/lane-steps.cjs');
const { A, B, C, UNKNOWN, answers, build, counted, ends, go, inherits, keptThrough, later, opens, rehearsed, stop, world } = require('./support/lane-moments.cjs');

const all = (...acts) => w => { for (const act of acts) act(w); };
const none = () => {};
const waits = (issue, on) => S.patched(issue, { blockers: [`${on}: it is needed first`] }), note = issue => S.patched(issue, { next_action: 'Controller: another step' });
const ended = issue => S.patched(issue, { lifecycle: 'RETIRED' });
const back = (number, turn = 1) => w => { later(w); w.back(B, `g1-${B}`, head(number, turn)); };
const landing = (issue, number, more = []) => w => { w.built(issue, number); w.passed(issue, number); w.pass(issue, number, more); later(w); S.pushed(issue, number, { checks: 'GREEN' })(w); w.pass(issue, number, more); };
// B's builder is at work, and 140, which runs, is on A's page alone. `older`: A's builder is at work since before it was opened, so it can have made it.
const theirs = ({ older = false, run = true } = {}) => w => { if (older) build(w, 'a'); build(w, null, B); opens(w, 140, [A, B], run); w.pass(A, 140); };
// A's builder is at work since before 140 was opened, and A's page tracks 149 and lists 140; a fix round of B on 140 starts, which its text names, but no pass has put it on B's page.
const listed = ({ run = true, checks = {} } = {}) => w => { opens(w, 149, [A], false); build(w, 'a'); opens(w, 140, [A, B], run); w.pass(A, 149, [140], new Map([[140, checks]])); };
const fix = (number = 140, more = {}) => w => go(w, B, 'G1', `g1-fix-${number}`, { fix: number, ...more });
// B's next builder returned on 140, and the next pass finds only the landed 139 for B's page. `older`: A's builder is at work since before 140 was opened.
const dropped = ({ older = true, run = true } = {}) => w => {
  w.built(B, 139); w.passed(B, 139); w.merged(139); w.pass(B, 139); later(w);
  if (older) build(w, 'a');
  w.reopened(B, 'G1', 'g1-next'); w.launched(B, 'g1-next'); opens(w, 140, [A, B], run); w.pass(A, 140); w.pass(B, 139, [140]); w.back(B, 'g1-next', head(140)); later(w); w.pass(A, 140); w.pass(B, 139);
};
// A is back on 141 and waits for 140, which B made and tracks and which names A too.
const held = w => { w.built(A, 141); later(w); w.built(B, 140, { names: [A, B] }); w.pass(A, 141, [140]); w.pass(B, 140); waits(A, 'pr #140')(w); };

const PLACES = {
  'LaneCount number: a return that names only a head is on the one whose head another task\'s page knows': {
    'it runs, and that page tracks it': [1, all(theirs(), back(140)), none, '2/2/waits', '1/2/waits'],
    'a builder of that task, older than it': [2, all(theirs({ older: true }), back(140)), none],
    'it returned since the last whole read': [2, theirs({ older: true }), back(140)],
    'a second one runs beside it': [2, all(theirs(), w => { opens(w, 141); w.pass(A, 141, [140]); }, back(140)), none],
    'it was stopped since, so the older builder did not make it': [2, all(theirs({ older: true }), back(140)), w => { later(w); stop(w, null, B); }, '1/2/starts', '1/1/starts'],
    'its review is at work': [2, all(theirs({ older: true }), back(140), w => go(w, B, 'G2', 'g2-140', { over: true })), none],
  },
  'LaneCount on: a job is on the surest one of its record that any page lists': {
    'a fix round on one that its own page does not list yet': [2, all(listed(), fix()), none, null, '2/3/waits'],
    'it started since the last whole read': [2, listed(), fix(), '2/1/waits', '2/3/waits'],
    'two fix rounds, each on one of its own': [3, all(listed(), w => { opens(w, 141, [A, B]); w.pass(A, 149, [140, 141]); }, fix(), fix(141, { slice: 'two' })), none, null, '3/5/waits'],
    'its checks were not read': [2, all(listed({ run: false, checks: { checks: 'UNREAD' } }), fix()), none, null, '2/3/waits'],
    'its page dropped it after a return there': [2, dropped(), none, null, '3/3/waits'],
    'its page dropped it, and no other page has it any more': [1, all(dropped({ older: false }), w => { opens(w, 142, [A], false); w.pass(A, 142); }), none],
    'the one it built first is merged and off the page, and its review reads the one its task tracks': [1, w => { w.built(B, 139); w.passed(B, 139); w.merged(139); w.pass(B, 139); later(w); opens(w, 140, [B]); w.pass(B, 140); w.reopened(B, 'G2', 'g2-140'); w.launched(B, 'g2-140'); }, none],
  },
  'LaneCount pulls: one that a task\'s record names is its work, whichever page lists it': {
    'a fix round on it is stopped': [2, all(listed(), fix(), w => { later(w); stop(w, null, B); }), none, '1/1/starts', '1/2/starts'],
    'it was stopped since the last whole read': [2, all(listed(), fix()), w => { later(w); stop(w, null, B); }, '1/2/starts', '1/2/starts'],
    'its checks are done': [1, all(listed({ run: false }), fix(), w => { later(w); stop(w, null, B); }), none],
    'its checks were not read': [2, all(listed({ run: false, checks: { checks: 'UNREAD' } }), fix(), w => { later(w); stop(w, null, B); }), none, '1/1/starts', '1/2/starts'],
    'the other builder is stopped too': [1, all(listed(), fix(), w => { later(w); stop(w, null, B); stop(w, 'a'); }), none, '0/0/starts', '0/1/starts'],
  },
  'unreadHead: a head that a pass has read is no unread one, also where its page has dropped that pull request': {
    'the build waits for its review': [1, dropped({ older: false }), none, '2/2/waits', '2/2/waits'],
    'its task waits for another, so only the running one counts': [1, all(dropped({ older: false }), waits(B, `task #${C}`)), none, '2/2/waits', '2/2/waits'],
    'the same, and that one is done': [0, all(dropped({ older: false, run: false }), waits(B, `task #${C}`)), none, '1/1/waits', '1/1/waits'],
    'a second builder of it is at work': [2, all(dropped({ older: false }), w => build(w, 'two', B), waits(B, `task #${C}`)), none, '3/3/waits', '3/3/waits'],
  },
  'LaneCount sure: a task that waits for another or for a pull request, with a job between two chats or a landing under way, leaves the number unsaid after a write': {
    'a note on it': [UNKNOWN, held, note(A), '1/1/waits', '1/2/waits'],
    'the task whose pull request it waits for ends': [UNKNOWN, held, ended(B), '1/1/waits', '1/0/waits'],
    'a write on a third task': [UNKNOWN, held, note(C), '1/1/waits', '1/1/waits'],
    'its landing is under way': [UNKNOWN, all(landing(A, 141), waits(A, `task #${B}`)), note(A), '0/0/starts'],
    'what it waited for has ended already': [UNKNOWN, all(w => w.built(A, 141), waits(A, `task #${B}`), ended(B)), note(A), '1/1/waits'],
    'it came to wait since': [UNKNOWN, w => w.built(A, 141), waits(A, `task #${B}`), '0/1/starts'],
    'its wait is lifted since': [UNKNOWN, held, S.patched(A, { blockers: [] }), '2/1/waits', '2/2/waits'],
    'nothing was written since the whole read': [1, held, none],
    'it has a gate at work and nothing between two chats': [2, all(w => build(w, null), w => build(w, null, B), waits(A, `task #${B}`)), note(B)],
    'it waits for the owner alone': [1, all(w => w.built(A, 141), S.patched(A, { blockers: ['owner: picks a name'] })), note(A)],
    'its job is stopped': [1, all(held, w => { later(w); stop(w, null); }), note(A)],
  },
  'LaneCount sure: a landing under way on one that another task has too leaves the number unsaid after a write': {
    'the other task\'s page lists it': [UNKNOWN, all(landing(A, 140), w => w.pass(B, 140)), note(C), '1/1/waits', '1/1/waits'],
    'the other task\'s builder returned at its head': [UNKNOWN, all(w => build(w, null, B), landing(A, 140)), back(140, 2), '2/2/waits', '2/2/waits'],
    'no other task has it': [1, landing(A, 140), note(A)],
    'another task has only the one beside it': [1, all(w => { opens(w, 145, [A, B], false); }, landing(A, 140, [145]), w => w.pass(B, 145)), note(B), null, '1/not known/waits'],
  },
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [what, [right, before, after, main, branch]] of Object.entries(inputs)) test(`${place}: ${what}: ${right}`, t => {
  const w = world(); w.cached(); before(w); later(w); w.cached(); later(w); after(w); later(w);
  const live = right === UNKNOWN ? counted(w) : right, { queue, end, start } = answers(t, w, right);
  assert.deepEqual({ queue, end, start }, { queue: live, end: right, start: live ? 'LANE_CAP' : 'starts' }, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
});

// What the turn end's file cannot know: it holds the heads that the last pass read, and the queue and a start ask GitHub. So one that a build pushed since is counted beside that build till the next pass, never the other way. [the queue, the turn end, the world]. Main said 2/2 and 1/1.
const LATE = {
  'its pull request runs on another task\'s page': [1, 2, all(theirs(), w => { w.pr(140, [A, B], 2); }, back(140, 2))],
  'its task waits for another, so nothing of it moves': [0, 1, all(theirs({ run: false }), w => { w.pr(140, [A, B], 2); }, back(140, 2), waits(B, `task #${C}`))],
};
for (const [what, [live, end, before]] of Object.entries(LATE)) test(`a return at a head that no pass has read: ${what}: ${live}, and ${end} at the turn end`, t => {
  const w = world(); before(w); later(w); w.cached(); later(w);
  const said = answers(t, w, 9);
  assert.deepEqual([said.queue, said.end], [live, end]);
});

// The names: whose each lane is shown as, where the page that lists the pull request is another task's.
const NAMES = {
  'a fix round on one that only another page lists': [[`#${A} slice a G1`, `#${B} PR #140`], all(listed(), fix()), '#250 slice a PR #149, #260 G1', '#250 slice a G1, #260 G1'],
  'a return that names only a head': [[`#${A} slice a G1`, `#${B} PR #140`], all(theirs({ older: true }), back(140)), '#250 slice a PR #140, #260 build at 1401aaa', '#250 slice a PR #140, #260 build at 1401aaa'],
  'the running one of a stopped fix round': [[`#${A} slice a G1`, `#${B} PR #140`], all(listed(), fix(), w => { later(w); stop(w, null, B); }), '#250 slice a PR #149', '#250 slice a G1'],
  'one that its page dropped, which another tracks': [[`#${B} PR #140`], dropped({ older: false }), '#250 PR #140, #260 build at 1401aaa', '#250 PR #140, #260 build at 1401aaa'],
};
for (const [what, [right, before, main, branch]] of Object.entries(NAMES)) test(`a lane is shown with its pull request: ${what}`, () => {
  const w = world(); before(w); later(w);
  assert.deepEqual(w.cycles(), right, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
});

// Siblings: every place that shows or uses the lanes in use, asked in one world after a whole read, after one write and with a landing step under way: one number, or "does not know" in those that read the turn end's file.
const SIBLINGS = {
  'a fix round on one that only another page lists, and then it is stopped': [all(listed(), fix()), 2, w => { later(w); stop(w, null, B); }, 2, true, 3],
  'a return that names only a head, and then its review starts': [all(theirs({ older: true }), back(140)), 2, w => go(w, B, 'G2', 'g2-140', { over: true }), 2, true, 3],
  'a task that waits for another\'s pull request, and then a note on it': [held, 1, note(A), 1, false, 2],
};
for (const [name, [before, whole, write, written, known, stepped]] of Object.entries(SIBLINGS)) test(`every place says one number: ${name}: ${whole}, ${written} and ${stepped}`, t => {
  const w = world(); w.cached(); before(w); later(w); w.cached();
  const asked = right => {
    later(w);
    const end = ends(t, w), kept = keptThrough(w), at = live => { w.lanes(live); return { dry: rehearsed(w), takeover: inherits(w) }; };
    return { end, kept, queue: w.ok('show --queue').lanes.cycles.length, full: at(right), more: at(right + 1) };
  };
  const rows = () => w.tasks.reduce((sum, issue) => sum + w.row(issue)[0], 0);
  const right = (number, sure = true) => ({ end: sure ? number : null, kept: sure ? number : null, queue: number, full: { dry: 'LANE_CAP', takeover: 0 }, more: { dry: 'WOULD_RUN', takeover: 1 } });
  assert.deepEqual([asked(whole), rows()], [right(whole), whole], 'after a whole read');
  write(w);
  assert.deepEqual([asked(written), rows()], [right(written, known), written], 'after one write');
  w.lanes(9); S.update(150)(w); later(w); assert.equal(S.step(w, 150), 'goes on');
  assert.deepEqual(asked(stepped), right(stepped, known), 'with a step under way');
  w.lanes(stepped); assert.equal(w.start(280, 'G0', 'g0-more').error?.code, 'LANE_CAP', 'a start');
  // bump-version, toolkit-rebump-prs and the merge train ask as the landing does (programme.cjs landingLane).
  S.update(151)(w); later(w); w.lanes(stepped); assert.match(S.step(w, 151), /^waits/, 'a landing'); w.lanes(stepped + 1); assert.equal(S.step(w, 151), 'goes on');
});
