'use strict';

// Whose lane a pull request is (#1808 row 296). A pull request may name two tasks, and one task may have several open
// ones, so each open pull request is one lane of the task whose build or review worked on it. The failure this prevents:
// #250 tracked #690, which #260 had built, and had its own build in review on #697. The count gave #690 to #250 as the
// lower number, #697 to nobody and #260 none, so a third plan started at a cap of two.
//
// Every row goes through the real assign, return and review commands on a fake GitHub and a scratch store. What a pass
// writes is written as it writes it. Each row says the lanes in use, and the board's rows, `show --queue`, the turn-end
// file and the start check must all give that count.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { cycleText } = require('../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
const { openPrLoad } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { LaneWorld, REPOSITORY, head } = require('./support/lane-world.cjs');

const TASKS = [250, 260, 270, 300];
const world = () => new LaneWorld({ tasks: TASKS });
const short = (number, turn) => head(number, turn).slice(0, 7);

// The row's own state: #260 built and passed #690, which names both tasks and which #250 tracks. Its checks run again, so it holds a lane.
function shared(w, { seen = true } = {}) {
  w.checking.add(690);
  w.built(260, 690, { names: [250, 260], seen });
  if (seen) w.passed(260, 690);
  w.pass(250, 690);
}
const ownBuild = w => { shared(w); w.built(250, 697, { tracks: 690, others: [697] }); };
// #250's own #140 passed and lands, its checks running, and its next build, #141, is at work.
const waitingAndNext = w => { w.checking.add(140); w.built(250, 140); w.passed(250, 140); w.reopened(250, 'G1', 'g1-141'); };
// #260's build is known only by the pull request it tracks: it returned at a head no pass saw.
const unreadBuild = w => { w.gate(260, 'G1', 'g1-690'); w.pr(690, [250, 260]); w.pass(250, 690); w.pass(260, 690); w.pr(690, [], 2); w.back(260, 'g1-690', head(690, 2)); };

// [what, the steps, the lanes in use]
const OWNED = [
  ['the lower task tracks the shared pull request and its own build is in review', w => { ownBuild(w); w.gate(250, 'G2', 'g2-697', { over: true }); }, ['#250 PR #697', '#260 PR #690']],
  ['its own build returned and waits for its review', ownBuild, ['#250 PR #697', '#260 PR #690']],
  ['its own build is at work with no pull request known', w => { shared(w); w.gate(250, 'G1', 'g1-697'); }, ['#250 G1', '#260 PR #690']],
  ['its own build returned at a head no pass saw', w => { shared(w); w.built(250, 697, { seen: false }); }, [`#250 build at ${short(697)}`, '#260 PR #690']],
  ['its own build is in a fix round', w => { ownBuild(w); w.gate(250, 'G1', 'g1-fix', { over: true, fix: 697 }); }, ['#250 PR #697', '#260 PR #690']],
  ['the higher task built it, the lower is idle', w => shared(w), ['#260 PR #690']],
  ['the higher task\'s builder just opened it and has not returned', w => { w.gate(260, 'G1', 'g1-690'); w.pr(690, [250, 260]); w.pass(250, 690); w.pass(260, 690); }, ['#260 PR #690']],
  ['the lower task only reviewed it', w => { shared(w); w.gate(250, 'G2', 'g2-look'); w.back(250, 'g2-look', head(690)); }, ['#260 PR #690']],
  ['the lower task has a review at work on it', w => { shared(w); w.gate(250, 'G2', 'g2-look'); }, ['#250 PR #690']],
  ['the lower task only planned at its head', w => { shared(w); w.gate(250, 'G0', 'g0-plan'); w.back(250, 'g0-plan', head(690)); }, ['#260 PR #690']],
  ['the lower task planned at its head and no record names that role any more', w => {
    shared(w); w.gate(250, 'G0', 'g0-plan'); w.back(250, 'g0-plan', head(690)); w.ok('interrupt --issue 250 --reason over');
    w.change(250, doc => { doc.gate.assignment = null; doc.private = { ...doc.private, gate_history: [], gate_sessions: [] }; return doc; });
  }, ['#260 PR #690']],
  ['the higher task returned again at a head no pass saw', w => { shared(w, { seen: false }); w.pass(260, 690); w.pr(690, [], 2); w.gate(260, 'G1', 'g1-again', { over: true }); w.back(260, 'g1-again', head(690, 2)); }, ['#260 PR #690']],
  ['the higher task returned only at a head no pass saw', unreadBuild, ['#260 PR #690']],
  ['and its review is at work', w => { unreadBuild(w); w.gate(260, 'G2', 'g2-690', { over: true }); }, ['#260 PR #690']],
  ['both tasks\' builds returned on it, and the higher one is at work', w => { shared(w); w.gate(250, 'G1', 'g1-both', { fix: 690 }); w.back(250, 'g1-both', head(690)); w.reopened(260, 'G1', 'g1-fix', { fix: 690 }); }, ['#260 PR #690']],
  ['one task built two open pull requests', w => { waitingAndNext(w); w.built(250, 141, { fresh: false, tracks: 140, others: [141] }); }, ['#250 PR #140', '#250 PR #141']],
  ['its passed pull request lands and its next build is at work', waitingAndNext, ['#250 PR #140', '#250 G1']],
  ['and that build returned at a head no pass saw', w => { waitingAndNext(w); w.built(250, 141, { fresh: false, seen: false }); }, ['#250 PR #140', `#250 build at ${short(141)}`]],
  ['and its review is at work', w => { waitingAndNext(w); w.built(250, 141, { fresh: false, seen: false }); w.gate(250, 'G2', 'g2-141', { over: true }); }, ['#250 PR #140', '#250 G2']],
  ['two slices, one with two open pull requests', w => {
    w.checking.add(140);
    for (const [slice, number] of [['main', 140], ['b', 142]]) { w.gate(250, 'G1', `g1-${number}`, { slice }); w.pr(number, [250]); w.back(250, `g1-${number}`, head(number)); }
    w.pass(250, 140, [142]);
    w.gate(250, 'G2', 'g2-140', { slice: 'main', over: true }); w.gate(250, 'G1', 'g1-141', { slice: 'main', over: true });
    w.pr(141, [250]); w.back(250, 'g1-141', head(141)); w.pass(250, 140, [141, 142]);
  }, ['#250 slice main PR #140', '#250 slice main PR #141', '#250 slice b PR #142']],
  // Right before this row too, and still.
  ['a shared pull request no gate worked on is the lower task\'s', w => { w.checking.add(690); w.pr(690, [250, 260]); w.pass(250, 690); w.pass(260, 690); }, ['#250 PR #690']],
  ['an open pull request the page only lists adds none', w => { w.built(250, 140); w.pr(141, [250]); w.pass(250, 140, [141]); }, ['#250 PR #140']],
  ['a builder that just opened the tracked one', w => { w.gate(250, 'G1', 'g1-140'); w.pr(140, [250]); w.pass(250, 140); }, ['#250 PR #140']],
  ['a build returned at a newer head no pass saw', w => { w.gate(250, 'G1', 'g1-140'); w.pr(140, [250]); w.pass(250, 140); w.pr(140, [], 2); w.back(250, 'g1-140', head(140, 2)); }, ['#250 PR #140']],
  ['a successor of a lost builder', w => { w.gate(250, 'G1', 'g1-lost'); w.pr(140, [250]); w.pass(250, 140); w.gate(250, 'G1', 'g1-next', { over: true }); }, ['#250 PR #140']],
  ['a successor of a lost builder whose return was sent back', w => { w.built(250, 140); w.ok('reopen --issue 250 --reason again'); w.gate(250, 'G1', 'g1-next', { over: true }); }, ['#250 PR #140']],
  ['a plan beside the task\'s own open pull request', w => { w.checking.add(140); w.built(250, 140); w.passed(250, 140); w.gate(250, 'G0', 'g0-next'); }, ['#250 G0', '#250 PR #140']],
  ['the tracked pull request merged, its list entry still open', w => { w.built(250, 140); w.change(250, doc => { doc.pr.state = 'MERGED'; return doc; }); }, []],
];
for (const [what, steps, lanes] of OWNED) {
  test(`row 296: ${what}: ${lanes.join(', ') || 'no lane'}`, () => {
    const w = world();
    steps(w);
    assert.deepEqual(w.cycles(), lanes);
    const count = lanes.length;
    assert.deepEqual(w.told(), { board: count, queue: count, cached: count });
    // The start check holds the same count: a new plan starts under it and not past it.
    if (!count) return;
    w.lanes(count);
    assert.equal(w.start(270, 'G0', 'g0-270').error?.code, 'LANE_CAP', 'at the cap');
    w.lanes(count + 1);
    assert.equal(w.start(270, 'G0', 'g0-270').error, null, 'one lane free');
  });
}

// Seen live on another repository: #209 tracks #703, which #260's gate builds, and lists its own #702 beside it. The count said 4 of 5
// and gave #260 no lane. #209's builder there is the fix round of #702 after its review failed, started with no --for-pr. A gate that
// has not returned leaves no record of which one it builds, so every form is held.
test('red-first (row 296): the live case with its real gate trail: the fix round of #702 takes no second lane', () => {
  const w = new LaneWorld({ tasks: [209, 260, 445, 446, 575, 600] });
  w.built(209, 702);
  w.reviewed(209, 702, 'FAIL');
  w.gate(209, 'G1', 'g1-209-logout-3', { over: true });
  w.gate(260, 'G1', 'g1-260-5');
  w.pr(703, [209, 260]);
  w.pass(260, 703);
  w.pass(209, 703, [702]);
  w.built(445, 704);
  w.gate(446, 'G1', 'g1-446');
  w.built(575, 700);
  assert.deepEqual(w.cycles(), ['#209 PR #702', '#260 PR #703', '#445 PR #704', '#446 G1', '#575 PR #700']);
  assert.deepEqual([w.told(), w.row(209)[0], w.row(260)[0]], [{ board: 5, queue: 5, cached: 5 }, 1, 1]);
  w.lanes(5);
  assert.equal(w.start(600, 'G0', 'g0-600').error?.code, 'LANE_CAP');
  w.lanes(6);
  assert.equal(w.start(600, 'G0', 'g0-600').error, null);
});
for (const lower of [false, true]) for (const higher of [false, true]) {
  test(`red-first (row 296): the live case, #209 ${lower ? 'returned' : 'at work'} and #260 ${higher ? 'returned' : 'at work'}: five lanes, the shared one on #260`, () => {
    const w = new LaneWorld({ tasks: [209, 260, 445, 446, 575, 600] });
    const build = (issue, id, number, names, returned) => { w.gate(issue, 'G1', id); w.pr(number, names); if (returned) w.back(issue, id, head(number)); };
    build(260, 'g1-260-5', 703, [209, 260], higher);
    build(209, 'g1-209-logout-3', 702, [209], lower);
    w.pass(260, 703);
    w.pass(209, 703, [702]);
    w.built(445, 704);
    w.gate(446, 'G1', 'g1-446');
    w.built(575, 700);
    assert.deepEqual(w.cycles(), [lower ? '#209 PR #702' : '#209 G1', '#260 PR #703', '#445 PR #704', '#446 G1', '#575 PR #700']);
    assert.deepEqual([w.told(), w.row(209)[0], w.row(260)[0]], [{ board: 5, queue: 5, cached: 5 }, 1, 1]);
    w.lanes(5);
    assert.equal(w.start(600, 'G0', 'g0-600').error?.code, 'LANE_CAP');
    w.lanes(6);
    assert.equal(w.start(600, 'G0', 'g0-600').error, null);
  });
}

// How a job's next builder starts with no --for-pr after #140 returned, and the lanes it then has. Red at the first review of this
// change: a review or an interrupt between two builders made a second lane, and a fix round was refused at a full cap.
const AGAIN = { over: true };
const lost = w => w.ok('interrupt --issue 250 --reason lost');
const NEXT_BUILDER = {
  'its review failed': [w => w.reviewed(250, 140, 'FAIL'), AGAIN, '#250 PR #140'],
  'its review was replaced by the builder': [w => w.gate(250, 'G2', 'g2-a', AGAIN), AGAIN, '#250 PR #140'],
  'a lost reviewer was replaced first': [w => { w.gate(250, 'G2', 'g2-a', AGAIN); w.gate(250, 'G2', 'g2-b', AGAIN); }, AGAIN, '#250 PR #140'],
  'its review was interrupted': [w => { w.gate(250, 'G2', 'g2-a', AGAIN); lost(w); }, {}, '#250 PR #140'],
  'the builder was interrupted': [lost, {}, '#250 PR #140'],
  'a second fix round, the first reviewed too': [w => { w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G1', 'g1-f1', AGAIN); w.pr(140, [250], 2); w.back(250, 'g1-f1', head(140, 2)); w.gate(250, 'G2', 'g2-b', AGAIN); }, AGAIN, '#250 PR #140'],
  'a --for-pr round interrupted before it returned': [w => { w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G1', 'g1-f1', { over: true, fix: 140 }); lost(w); }, {}, '#250 PR #140'],
  // New work: only --for-pr could tell these from a fix round. A pull request nobody is on holds no lane beside it.
  'its review passed': [w => { w.checking.add(140); w.pass(250, 140); w.passed(250, 140); }, {}, '#250 PR #140, #250 G1'],
  'a new plan was accepted since': [w => { w.reviewed(250, 140, 'FAIL'); w.gate(250, 'G0', 'g0-b', AGAIN); w.ok(`return --issue 250 --consume ${w.back(250, 'g0-b', head(140))} --verdict ACCEPT`); }, {}, '#250 G1'],
  '#140 merged': [w => { w.reviewed(250, 140, 'FAIL'); w.merged(140); w.pass(250, 140); }, AGAIN, '#250 G1'],
};
for (const [what, [before, options, lanes]] of Object.entries(NEXT_BUILDER)) test(`red-first (row 296): the next builder with no --for-pr: ${what}`, () => {
  const world = cap => { const w = new LaneWorld({ tasks: [250, 260] }); w.built(250, 140); before(w); w.lanes(cap); return w; };
  const count = lanes.split(', ').length;
  const full = world(1);
  const { error } = full.start(250, 'G1', 'g1-next', options);
  assert.equal(error?.code ?? null, count > 1 ? 'LANE_CAP' : null, error?.message);
  // A refusal names the one thing that tells a fix round, and that command starts it.
  if (error) {
    assert.match(error.message, /If this build goes on with the task's open pull request \(a fix round, main merge or CI fix\), it is no new work: run assign --issue 250 --role G1 --assignment g1-next --for-pr 140\. Nothing was written\.$/);
    full.gate(250, 'G1', 'g1-next', { fix: 140 });
    assert.deepEqual(full.cycles(), ['#250 PR #140']);
  }
  const w = world(9);
  w.gate(250, 'G1', 'g1-next', options);
  assert.equal(w.cycles().join(', '), lanes);
  assert.deepEqual(w.told(), { board: count, queue: count, cached: count });
});

test('red-first (row 296): the row of a task names the pull request its lane is on, not the other task\'s', () => {
  const w = world();
  ownBuild(w);
  w.passed(250, 697);
  assert.deepEqual([w.row(250), w.row(260)], [[0, 'PR #697 - merge due'], [1, 'PR #690 - checks running']]);
  // With a second one of its own just returned, each pull request has its words.
  w.reopened(250, 'G1', 'g1-698');
  w.built(250, 698, { fresh: false, tracks: 690, others: [697, 698] });
  assert.deepEqual(w.row(250), [1, 'PR #698 - G1 returned / PR #697 - merge due (no lane)']);
});

test('red-first (row 296): a second pull request of a task is said by its own review, never by the other one\'s', () => {
  const w = world();
  waitingAndNext(w);
  w.built(250, 141, { fresh: false, tracks: 140, others: [141] });
  w.reviewed(250, 141, 'FAIL');
  w.ok('interrupt --issue 250 --reason its-review-is-over');
  assert.deepEqual(w.row(250), [2, 'PR #140 - checks running / PR #141 - G1 fix due']);
});

test('row 296: a review or a fix round starts at a full cap wherever its pull request already holds a lane', () => {
  // The row's state after #250's build was accepted: its fix round, returned at a head no pass saw, and the recheck.
  const both = world();
  ownBuild(both);
  both.passed(250, 697);
  both.lanes(2);
  both.reopened(250, 'G1', 'g1-fix', { fix: 697 });
  both.pr(697, [], 2);
  both.back(250, 'g1-fix', head(697, 2));
  assert.deepEqual(both.cycles(), ['#250 PR #697', '#260 PR #690']);
  both.gate(250, 'G2', 'g2-again', { over: true });
  assert.deepEqual(both.cycles(), ['#250 PR #697', '#260 PR #690']);
  // One task: its first pull request merged, a fix round on the second.
  const one = world();
  waitingAndNext(one);
  one.merged(140);
  one.built(250, 141, { fresh: false, tracks: 140, others: [141] });
  one.lanes(1);
  one.gate(250, 'G1', 'g1-fix', { over: true, fix: 141 });
  one.pr(141, [], 2);
  one.back(250, 'g1-fix', head(141, 2));
  one.gate(250, 'G2', 'g2-again', { over: true });
  assert.deepEqual(one.cycles(), ['#250 PR #141']);
  // A build reviewed at a head no pass saw, beside the task's other open pull request: its next review and its fix round read it live.
  for (const next of [w => w.reopen(250, 'G2', 'g2-again'), w => w.reopen(250, 'G1', 'g1-fix', { fix: 141 })]) {
    const unseen = world();
    waitingAndNext(unseen);
    unseen.pr(141, [250]);
    unseen.back(250, 'g1-141', head(141));
    unseen.passed(250, 141);
    unseen.lanes(1);
    assert.equal(next(unseen).error, null);
  }
});

test('row 296: a blocked task that built the shared pull request keeps it, listed once as not counted', () => {
  const w = world();
  shared(w);
  w.checking.clear();
  for (const issue of [250, 260]) w.pass(issue, 690);
  w.change(260, doc => ({ ...doc, blockers: ['task #300: its reader ships first'] }));
  w.gate(250, 'G1', 'g1-697');
  const lanes = () => { const { cycles, waiting } = w.ok('show --queue').lanes; return [cycles.map(cycleText), waiting.map(cycleText)]; };
  assert.deepEqual(lanes(), [['#250 G1'], ['#260 PR #690']]);
  // Work on it from a task nothing blocks is running now, so it takes a lane.
  w.ok('interrupt --issue 250 --reason other');
  w.gate(250, 'G2', 'g2-look');
  assert.deepEqual(lanes(), [['#250 PR #690'], []]);
});

test('red-first (row 296): the open-PR cap counts a build with no pull request beside the other task\'s that names both', () => {
  const w = world();
  const account = new OwnAccount('someone', null);
  const load = () => {
    const { builds } = state.buildTasks(w.docs());
    const open = [...w.github.prs.values()].map(pr => ({ number: pr.number, state: 'OPEN', head_repo: REPOSITORY, author: 'someone', branch: pr.branch, body: pr.body, created_at: pr.createdAt, train: [] }));
    const read = list => state.buildLoad({ open, builds: list, blocked: [], repository: REPOSITORY, account });
    // The turn-end check counts from its own file, which must carry the same.
    assert.deepEqual(read(w.cached().builds), read(builds));
    return [read(builds).prs, read(builds).builds];
  };
  w.gate(250, 'G1', 'g1-697');
  w.built(260, 690, { names: [250, 260] });
  w.pass(250, 690);
  assert.deepEqual(load(), [[690], [250]]);
  w.launched(250, 'g1-697');
  assert.deepEqual(w.kept().lanes.builds.find(build => build.issue === 250).others, [690], 'a write on the task keeps what the whole read said');
  // Its own pull request stands in for it.
  w.pr(697, [250]);
  w.back(250, 'g1-697', head(697));
  w.pass(250, 690, [697]);
  assert.deepEqual(load(), [[690, 697], []]);
  // Two builds and one pull request that names both tasks, which neither has returned on: it is one build's, not both's.
  const pull = { number: 690, state: 'OPEN', head_repo: REPOSITORY, author: 'someone', branch: 'task/690', tasks: [250, 260] };
  assert.equal(openPrLoad({ open: [pull], builds: [250, 260].map(issue => ({ issue, prs: [690] })), repository: REPOSITORY, isBot: () => false, account }).count, 2);
});

test('red-first (row 296): a chat is said to free a lane exactly where its interrupt does', () => {
  const w = world();
  shared(w);
  const frees = one => one.cached().working.filter(entry => entry.issue === 250).map(entry => entry.frees);
  w.gate(250, 'G1', 'g1-697');
  w.launched(250, 'g1-697');
  assert.deepEqual(frees(w), ['main'], 'a fresh build beside another task\'s pull request');
  w.lanes(2);
  assert.equal(w.start(270, 'G0', 'g0-270').error?.code, 'LANE_CAP');
  w.ok('interrupt --issue 250 --reason first');
  assert.equal(w.start(270, 'G0', 'g0-270').error, null, 'and it does');
  const own = world();
  own.gate(250, 'G1', 'g1-140');
  own.launched(250, 'g1-140');
  own.pr(140, [250]);
  own.pass(250, 140);
  assert.deepEqual(frees(own), ['main'], 'nobody is on its pull request once it stops');
  own.lanes(1);
  assert.equal(own.start(270, 'G0', 'g0-270').error?.code, 'LANE_CAP');
  own.ok('interrupt --issue 250 --reason first');
  assert.equal(own.start(270, 'G0', 'g0-270').error, null, 'and it does');
});

test('red-first (row 296): a fix due on a shared pull request wakes the builder that made it, after a pass and after a write on the other task', () => {
  const w = world();
  w.gate(260, 'G1', 'g1-690');
  w.launched(260, 'g1-690');
  w.built(260, 690, { names: [250, 260], fresh: false });
  w.gate(250, 'G1', 'g1-697');
  w.launched(250, 'g1-697');
  w.built(250, 697, { fresh: false, tracks: 690, others: [697] });
  assert.deepEqual(state.prBuilders(w.parent(), w.docs()).map(entry => [entry.pr, entry.session]), [[697, 'chat-g1-697'], [690, 'chat-g1-690']]);
  w.cached();
  const kept = () => w.kept().builders.map(entry => [entry.pr, entry.issue]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(kept(), [[690, 260], [697, 250]]);
  w.gate(250, 'G2', 'g2-697', { over: true });
  assert.deepEqual(kept(), [[690, 260], [697, 250]]);
});
