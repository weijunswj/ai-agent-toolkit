'use strict';

// Break list (#1808 rows 476, 479, 490, 493 and 515): each place of the count of lanes that joins a job to a pull request by what another task's page says, or leaves a number unsaid, by inputs that meet its condition: plain, a second job or pull request beside it, a
// second one open, and a read that failed or a write since. The right number is written first; the queue, a start at that limit and the turn end are asked, on worlds that the real commands make.
// The failures it prevents: a fix round counted beside its own pull request, so a start below the limit was refused; and a turn end that offered a lane which the start then refused.
// Each input: [the right number, `unsaid` where the turn end must say that it does not know it, the world before the last whole read, what came after it, what main said, what the branch said before this]. The last two are queue/turn end/start at that limit, and null or left out where it said what is said now.

const assert = require('node:assert/strict');
const test = require('node:test');
const { head } = require('./support/lane-world.cjs');
const S = require('./support/lane-steps.cjs');
const { A, B, C, UNKNOWN, answers, build, ends, go, inherits, keptThrough, later, opens, readsShut, rehearsed, stop, world } = require('./support/lane-moments.cjs');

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

// B's second builder returned on 140 and was stopped, and B's page, which keeps twenty heads, has dropped that one, which A's page knows. B's first builder is older than 140.
const forgot = w => {
  build(w, 'one', B); build(w, 'two', B); opens(w, 149, [A], false); opens(w, 140, [A, B]); w.pass(B, 140); w.pass(A, 149, [140]); later(w); w.back(B, 'g1-two', head(140)); stop(w, 'two', B); later(w); w.pr(140, [A, B], 2); w.pass(B, 140);
  w.change(B, doc => { doc.private.pr_heads = doc.private.pr_heads.filter(entry => entry.head !== head(140)); return doc; });
};
// B landed 139, and A's page, which tracks 149 and was read before that, still lists 139 as open with its checks running.
const landed = w => { w.built(B, 139, { names: [A, B] }); w.passed(B, 139); w.checking.add(139); opens(w, 149, [A], false); w.pass(A, 149, [139]); w.merged(139); w.pass(B, 139); };
const next = w => { later(w); opens(w, 140, [B]); w.pass(B, 140, [139]); w.reopened(B, 'G2', 'g2-140'); w.launched(B, 'g2-140'); };
// The worlds the sixth review found wrong on main as well. A is back on 141 and waits for 140, which B's builder alone can have made, as no record says who did.
const loose = w => {
  w.built(B, 139); w.passed(B, 139); w.merged(139); w.pass(B, 139); later(w);
  w.built(A, 141); w.reopened(B, 'G1', 'g1-next'); w.launched(B, 'g1-next'); opens(w, 140, [A, B], false); w.pass(A, 141, [140]); w.pass(B, 139, [140]); waits(A, 'pr #140')(w);
};
// A is at `a` with 141 and waits for 140, which B made and which has landed, so nothing holds A once B is done.
const merged = a => w => { w.built(A, 141); a(w); later(w); w.built(B, 140, { names: [A, B] }); w.passed(B, 140); w.merged(140); w.pass(A, 141, [140]); w.pass(B, 140); waits(A, 'pr #140')(w); };
const done = w => S.patched(B, { lifecycle: 'DONE', completed_at: w.now() })(w), failed = w => w.reviewed(A, 141, 'FAIL'), lands = w => { w.passed(A, 141); S.pushed(A, 141, { checks: 'GREEN' })(w); };
// A is back on 141 and waits for 140, which was opened by hand, and which B's page lists second.
const byHand = w => { w.built(A, 141); opens(w, 140, [A, B], false); opens(w, 142, [B], false); w.pass(A, 141, [140]); w.pass(B, 142, [140]); waits(A, 'pr #140')(w); };
// B's 140 was closed, which a pass wrote on B's page; it was opened again since and runs, and A's page lists it.
const again = w => { w.built(B, 140, { names: [A, B] }); later(w); stop(w, null, B); const pr = w.github.prs.get(140); pr.state = 'CLOSED'; readsShut(B, 140)(w); later(w); pr.state = 'OPEN'; w.checking.add(140); w.pass(A, 140); };
// B's builder is back on 140, which only A's page lists, and B's page lists 142 too, which somebody opened since.
const beside = w => { opens(w, 139, [B], false); w.pass(B, 139); build(w, null, B); opens(w, 140, [A], false); w.pass(A, 140); w.back(B, `g1-${B}`, head(140)); opens(w, 142, [B]); w.pass(B, 139, [142]); w.pass(A, 140); };
const unsaid = live => ({ live, end: UNKNOWN });

const PLACES = {
  'LaneCount number: a return that names only a head is on the one whose head another task\'s page knows': {
    'it runs, and that page tracks it': [1, all(theirs(), back(140)), none, '2/2/waits', '1/2/waits'],
    'a builder of that task, older than it': [2, all(theirs({ older: true }), back(140)), none],
    'it returned since the last whole read': [2, theirs({ older: true }), back(140)],
    'a second one runs beside it': [2, all(theirs(), w => { opens(w, 141); w.pass(A, 141, [140]); }, back(140)), none],
    'it was stopped since, so the older builder did not make it': [2, all(theirs({ older: true }), back(140)), w => { later(w); stop(w, null, B); }, '1/2/starts', '1/1/starts'],
    'its own page has dropped that head, and an older builder of it is at work': [2, forgot, none, '1/1/starts', '1/1/starts'],
    'its review is at work': [2, all(theirs({ older: true }), back(140), w => go(w, B, 'G2', 'g2-140', { over: true })), none],
  },
  'LaneCount on: a job is on the surest one of its record that any page lists': {
    'a fix round on one that its own page does not list yet': [2, all(listed(), fix()), none, null, '2/3/waits'],
    'it started since the last whole read': [2, listed(), fix(), '2/1/waits', '2/3/waits'],
    'two fix rounds, each on one of its own': [3, all(listed(), w => { opens(w, 141, [A, B]); w.pass(A, 149, [140, 141]); }, fix(), fix(141, { slice: 'two' })), none, null, '3/5/waits'],
    'its checks were not read': [2, all(listed({ run: false, checks: { checks: 'UNREAD' } }), fix()), none, null, '2/3/waits'],
    'its page dropped it after a return there': [2, dropped(), none, null, '3/3/waits'],
    'the same, and its checks are done': [2, dropped({ run: false }), none],
    'its page dropped it, and no other page has it any more': [1, all(dropped({ older: false }), w => { opens(w, 142, [A], false); w.pass(A, 142); }), none],
    'its build went on from one to the next, and its review reads that': [1, w => { w.built(B, 139); later(w); w.gate(B, 'G1', 'g1-b2', { over: true }); w.launched(B, 'g1-b2'); opens(w, 140, [B]); w.pass(B, 140, [139]); w.back(B, 'g1-b2', head(140)); w.pass(B, 140, [139]); go(w, B, 'G2', 'g2-140', { over: true }); }, none],
    'the one it built first is merged and off the page, and its review reads the one its task tracks': [1, w => { w.built(B, 139); w.passed(B, 139); w.merged(139); w.pass(B, 139); later(w); opens(w, 140, [B]); w.pass(B, 140); w.reopened(B, 'G2', 'g2-140'); w.launched(B, 'g2-140'); }, none],
  },
  'LaneCount pulls: one that a task\'s record names is its work, whichever page lists it': {
    'a fix round on it is stopped': [2, all(listed(), fix(), w => { later(w); stop(w, null, B); }), none, '1/1/starts', '1/2/starts'],
    'it was stopped since the last whole read': [2, all(listed(), fix()), w => { later(w); stop(w, null, B); }, '1/2/starts', '1/2/starts'],
    'its checks are done': [1, all(listed({ run: false }), fix(), w => { later(w); stop(w, null, B); }), none],
    'its checks were not read': [2, all(listed({ run: false, checks: { checks: 'UNREAD' } }), fix(), w => { later(w); stop(w, null, B); }), none, '1/1/starts', '1/2/starts'],
    'no other builder can have made it': [1, all(w => { opens(w, 149, [A], false); opens(w, 140, [A, B]); w.pass(A, 149, [140]); }, fix(), w => { later(w); stop(w, null, B); }), none, '0/0/starts', '0/0/starts'],
    'the other builder is stopped too': [1, all(listed(), fix(), w => { later(w); stop(w, null, B); stop(w, 'a'); }), none, '0/0/starts', '0/1/starts'],
  },
  'LaneCount pulls: one that has landed by the page of the task that made it is no piece, whatever a page that was read earlier says': {
    'nothing else moves': [0, landed, none],
    'that task has a review at work on the next one': [1, all(landed, next), none],
    'it landed since the last whole read': [0, w => { w.built(B, 139, { names: [A, B] }); w.passed(B, 139); opens(w, 149, [A], false); w.pass(A, 149, [139]); }, w => { w.merged(139); w.pass(B, 139); }],
    'an older builder of the other task is at work': [1, w => { build(w, 'a'); landed(w); }, none, null, '1/2/waits'],
    'the other page tracks it': [0, all(landed, w => { w.github.prs.get(139).merged = false; w.github.prs.get(139).state = 'OPEN'; w.pass(A, 139, [149]); w.merged(139); w.pass(B, 139); }), none, '0/1/starts', '0/1/starts'],
    'a second one of that task runs': [1, all(landed, w => { opens(w, 140, [B]); w.pass(B, 140, [139]); }), none],
  },
  'unreadHead: a head that a pass has read is no unread one, also where its page has dropped that pull request': {
    'the build waits for its review': [1, dropped({ older: false }), none, '2/2/waits', '2/2/waits'],
    'its task waits for another, so only the running one counts': [1, all(dropped({ older: false }), waits(B, `task #${C}`)), none, '2/2/waits', '2/2/waits'],
    'the same, and that one is done': [0, all(dropped({ older: false, run: false }), waits(B, `task #${C}`)), none, '1/1/waits', '1/1/waits'],
    'a second builder of it is at work': [2, all(dropped({ older: false }), w => build(w, 'two', B), waits(B, `task #${C}`)), none, '3/3/waits', '3/3/waits'],
  },
  'LaneCount sure: a task that waits for another or for a pull request, with a job between two chats or a landing under way, leaves the number unsaid after a write': {
    'a note on it': [unsaid(1), held, note(A), '1/1/waits', '1/2/waits'],
    'the task whose pull request it waits for ends': [unsaid(1), held, ended(B), '1/1/waits', '1/0/waits'],
    'a write on a third task': [unsaid(1), held, note(C), '1/1/waits', '1/1/waits'],
    'its landing is under way': [unsaid(0), all(landing(A, 141), waits(A, `task #${B}`)), note(A), '0/0/starts'],
    'what it waited for has ended already': [unsaid(1), all(w => w.built(A, 141), waits(A, `task #${B}`), ended(B)), note(A), '1/1/waits'],
    'it came to wait since': [unsaid(0), w => w.built(A, 141), waits(A, `task #${B}`), '0/1/starts'],
    'its wait is lifted since': [unsaid(2), held, S.patched(A, { blockers: [] }), '2/1/waits', '2/2/waits'],
    'nothing was written since the whole read': [1, held, none],
    'it has a gate at work and nothing between two chats': [2, all(w => build(w, null), w => build(w, null, B), waits(A, `task #${B}`)), note(B)],
    'it waits for the owner alone': [1, all(w => w.built(A, 141), S.patched(A, { blockers: ['owner: picks a name'] })), note(A)],
    'its job is stopped': [1, all(held, w => { later(w); stop(w, null); }), note(A)],
  },
  'LaneCount sure: the same where the write says whose the pull request is that the task waits for': {
    'that builder returns on another one of its page, so the awaited one is the task\'s own': [unsaid(2), all(loose, w => { opens(w, 142, [B], false); w.pass(B, 139, [140, 142]); }), w => { w.back(B, 'g1-next', head(142)); }, '2/2/waits', '2/2/waits'],
    'that builder returns at a head that no pass has read, which can be the awaited one\'s': [unsaid(1), loose, w => { w.pr(142, [B]); w.back(B, 'g1-next', head(142)); }, '2/2/waits', '1/1/waits'],
    'that builder returns on it': [unsaid(1), loose, w => { w.back(B, 'g1-next', head(140)); }, '2/2/waits', '1/1/waits'],
    'that builder is stopped, and can still have made it': [unsaid(0), loose, w => stop(w, null, B), '1/2/waits', '0/0/starts'],
    'a second builder starts there': [unsaid(2), loose, w => go(w, B, 'G1', 'g1-two', { slice: 'two' }), '3/2/waits', '2/2/waits'],
    'the task that waits gets a builder beside its return': [unsaid(2), loose, w => go(w, A, 'G1', 'g1-a-two', { slice: 'two' }), '3/2/waits', '2/3/waits'],
    'a fix round of the other task starts on it': [unsaid(1), byHand, fix(), '2/1/waits', '1/2/waits'],
    'that fix round is stopped, and the awaited one stays that task\'s': [unsaid(0), all(byHand, fix()), w => stop(w, null, B), '1/2/waits', '0/0/starts'],
    'it has landed and the other task is done': [unsaid(1), merged(none), done, '1/0/waits', '1/0/waits'],
    'the same, and the one that waited owes a fix round': [unsaid(1), merged(failed), done, '1/0/waits', '1/0/waits'],
    'the same, and its landing is under way': [unsaid(1), merged(lands), done, '1/0/waits', '1/0/waits'],
    'its wait is written again': [unsaid(1), held, waits(A, 'pr #140'), '1/1/waits', '1/2/waits'],
  },
  'LaneCount sure: a landing under way on one that another task has too leaves the number unsaid after a write': {
    'the other task\'s page lists it': [unsaid(1), all(landing(A, 140), w => w.pass(B, 140)), note(C), '1/1/waits', '1/1/waits'],
    'the other task\'s builder returned at its head': [unsaid(1), all(w => build(w, null, B), landing(A, 140)), back(140, 2), '2/2/waits', '2/2/waits'],
    'no other task has it': [1, landing(A, 140), note(A)],
    'another task has only the one beside it': [1, all(w => { opens(w, 145, [A, B], false); }, landing(A, 140, [145]), w => w.pass(B, 145)), note(B), null, '1/not known/waits'],
  },
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [what, [right, before, after, main, branch]] of Object.entries(inputs)) test(`${place}: ${what}: ${right.live ?? right}${right.end ? ', not known at the turn end' : ''}`, t => {
  const w = world(); w.cached(); before(w); later(w); w.cached(); later(w); after(w); later(w);
  const live = right.live ?? right, { queue, end, start } = answers(t, w, right.end ?? right);
  assert.deepEqual({ queue, end, start }, { queue: live, end: right.end ?? right, start: live ? 'LANE_CAP' : 'starts' }, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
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
  'two builds back on one that a third task\'s page says has landed: a hand-over each, and its number once': [[`#${A} PR #140`, `#${B} returned gate`], w => { w.built(A, 140, { names: [A, B, C] }); later(w); build(w, null, B); w.back(B, `g1-${B}`, head(140)); w.pass(B, 140); w.merged(140); w.pass(C, 140); }, '#250 PR #140', null],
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
  'one that its builder\'s page calls closed, and that runs again by another page': [again, 1, note(B), 1, true, 2],
  'a builder back on one that only another page lists, and its page lists one opened since': [beside, 1, note(B), 1, true, 2],
  'one that has landed by its builder\'s page, and still runs by another, beside a build': [all(landed, w => build(w, null, C)), 1, note(A), 1, true, 2],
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
