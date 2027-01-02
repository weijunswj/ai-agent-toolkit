'use strict';

// A lane is held only by work that moves, and a lane that opens takes one task, by its status and then its queue number
// (#1808 row 395), with the board saying what really comes next for each open pull request (row 396). The failures this
// prevents: 16 lanes were counted while five chats worked, the others finished or parked pull requests, so no start had
// room; and `merge due` was said of drafts, clashes with main and pull requests that waited for the owner.
//
// Every row goes through the real commands on a fake GitHub and a scratch store. The table of states says for each state
// how many lanes are in use and what the board reads, both ways it can be wrong: a lane counted free while a chat works,
// and one counted held while nobody does.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { QUEUE_ZERO_READERS_SINCE } = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
const { LaneWorld, head, since } = require('./support/lane-world.cjs');

const HOUR = 3600000;
const waits = (w, issue, ...blockers) => w.change(issue, doc => { doc.blockers = blockers; return doc; });
const on = (w, number, facts) => Object.assign(w.github.prs.get(number), facts);
const status = (w, issue) => { const docs = w.docs(); return state.statusCell(w.parent().outcomes.find(entry => entry.issue === issue), docs.get(issue), w.board(docs)).replace('WORKING · ', ''); };
// The lanes in use, the same on the page, in `show --queue` and in the turn-end check. `live` is the queue's count where GitHub, which it
// reads as a start does, already says more than the last pass.
function lanes(w, live = null) {
  const { board, queue, cached } = w.told();
  assert.deepEqual([queue, cached], [live ?? board, board], 'the page, the queue and the turn-end check count the same lanes');
  return board;
}
const next = w => w.ok('show --queue').queue.next;
// A parked draft: its build returned, was taken in, and no review started.
function parked(w, issue, number) {
  w.built(issue, number);
  w.change(issue, doc => { doc.gate.state = 'RETIRED'; doc.pr.state = 'DRAFT'; doc.private.open_prs[0].draft = true; return doc; });
}

test('red-first: ten started tasks hold the lanes of the four at work, before and after their waits are taken out', () => {
  const tasks = Array.from({ length: 10 }, (_, i) => 110 + i * 10), other = 900;
  const w = new LaneWorld({ tasks: [...tasks, other] });
  const [plan, build, review, fix, ...idle] = tasks;
  w.gate(plan, 'G0', 'g0-plan');
  w.gate(build, 'G1', 'g1-build');
  w.built(review, 1300); w.gate(review, 'G2', 'g2-review', { over: true });
  w.built(fix, 1400); w.reviewed(fix, 1400, 'FAIL'); w.gate(fix, 'G1', 'g1-fix', { over: true, fix: 1400 });
  for (const issue of idle.slice(0, 3)) { w.built(issue, issue * 10); w.passed(issue, issue * 10); }
  for (const issue of idle.slice(3)) parked(w, issue, issue * 10);
  const wait = `task #${other}: its contract lands first`;
  for (const issue of tasks) waits(w, issue, wait);
  assert.equal(lanes(w), 4);
  assert.deepEqual(tasks.map(issue => status(w, issue)), [...Array(4).fill('IN PROGRESS'), ...Array(6).fill('BLOCKED')]);
  for (const issue of tasks) waits(w, issue);
  assert.equal(lanes(w), 4, 'being unblocked takes no lane');
  assert.deepEqual(tasks.map(issue => status(w, issue)), [...Array(4).fill('IN PROGRESS'), ...Array(3).fill('WAITING MERGE'), ...Array(3).fill('UNBLOCKED')]);
});

for (const [say, checks] of [['still run', 'RUNNING'], ['could not be read', 'UNREAD']]) {
  test(`red-first: a blocked task whose checks ${say} keeps its lane and is still never the next pick`, () => {
    const [held, other, fresh] = [110, 900, 120];
    const w = new LaneWorld({ tasks: [held, other, fresh] });
    w.lanes(4);
    w.built(held, 1100);
    w.change(held, doc => { doc.gate.state = 'RETIRED'; Object.assign(doc.private.open_prs[0], { checks }); return doc; });
    w.onGitHub(1100, { checks });
    waits(w, held, `task #${other}: its contract lands first`);
    assert.deepEqual([lanes(w), status(w, held)], [1, 'IN PROGRESS']);
    const picks = w.cached().picks.map(({ issue }) => issue);
    assert.ok(!picks.includes(held), `picked: ${picks}`);
    assert.ok(picks.includes(fresh), `picked: ${picks}`);
  });
}

test('red-first: twenty tasks freed at once with one lane free take it one at a time', () => {
  const tasks = Array.from({ length: 20 }, (_, i) => 200 + i), [busy, other] = [300, 301];
  const w = new LaneWorld({ tasks: [...tasks, busy, other] });
  w.lanes(2);
  w.gate(busy, 'G1', 'g1-busy');
  // Each was started, and has a parked draft.
  for (const issue of tasks) w.change(issue, doc => {
    doc.pr = { ...doc.pr, number: issue * 10, state: 'DRAFT', head: head(issue * 10) };
    doc.blockers = [`task #${other}: its contract lands first`];
    doc.private = { ...doc.private, open_prs: [{ pr: issue * 10, head: head(issue * 10), checks: 'GREEN', draft: true, conflict: false }] };
    return doc;
  });
  assert.equal(lanes(w), 1);
  for (const issue of tasks) waits(w, issue);
  assert.equal(lanes(w), 1);
  assert.deepEqual([...new Set(tasks.map(issue => status(w, issue)))], ['UNBLOCKED']);
  assert.equal(next(w), tasks[0]);
  assert.equal(w.start(tasks[0], 'G0', 'g0-first').error, null);
  assert.equal(lanes(w), 2);
  assert.equal(w.start(tasks[1], 'G0', 'g0-second').error?.code, 'LANE_CAP');
});

// #1808 row 19 (INT-TK1808-6): the owner lowers the cap below the lanes held. Nothing is stopped, and nothing new starts
// until the lanes held are under it.
test('a cap of 5 with 8 lanes held starts no plan or build until fewer than 5 are held', () => {
  const holders = Array.from({ length: 8 }, (_, i) => 200 + i), [plan, build] = [300, 301];
  const w = new LaneWorld({ tasks: [...holders, plan, build] });
  w.lanes(9);
  for (const issue of holders) w.gate(issue, 'G1', `g1-${issue}`);
  w.lanes(5);
  const refused = () => [w.start(plan, 'G0', 'g0-plan').error?.code, w.start(build, 'G1', 'g1-build').error?.code];
  assert.equal(lanes(w), 8);
  assert.deepEqual(refused(), ['LANE_CAP', 'LANE_CAP']);
  for (const issue of holders.slice(0, 3)) w.change(issue, doc => { doc.gate.state = 'RETIRED'; return doc; });
  assert.equal(lanes(w), 5);
  assert.deepEqual(refused(), ['LANE_CAP', 'LANE_CAP']);
  w.change(holders[3], doc => { doc.gate.state = 'RETIRED'; return doc; });
  assert.equal(w.start(build, 'G1', 'g1-build').error, null);
  assert.equal(w.start(plan, 'G0', 'g0-plan').error?.code, 'LANE_CAP');
});

test('red-first: a lane that opens goes to a finished pull request with a high number, then an unblocked task, then queue 0', () => {
  const [low, urgent, freed, finished] = [110, 120, 130, 140];
  const w = new LaneWorld({ tasks: [low, urgent, freed, finished, 150] });
  w.built(finished, 1400); w.passed(finished, 1400);
  parked(w, freed, 1300); waits(w, freed, 'task #150: its contract lands first'); waits(w, freed);
  w.binding.min_toolkit = QUEUE_ZERO_READERS_SINCE;
  w.ok(`number --set ${urgent}=0 --reason urgent`);
  assert.equal(next(w), finished);
  const refused = w.start(urgent, 'G0', 'g0-urgent', { queue: [] }).error;
  assert.equal(refused?.code, 'QUEUE_ORDER');
  assert.match(refused.message, /#140 \(queue 4, finished PR #1400 to land\), #130 \(queue 3\) come first/);
  w.merged(1400); w.pass(finished, 1400);
  assert.equal(next(w), freed);
  w.reopened(freed, 'G1', 'g1-freed', { fix: 1300 });
  assert.equal(next(w), urgent, 'new work goes by its number, whether it was started or not');
  assert.equal(w.start(urgent, 'G0', 'g0-urgent', { queue: ['--queue-full', `${freed}=building #1300`] }).error, null);
});

test('red-first: every finished pull request that can land together is one landing on one lane, and one that cannot join is named with its reason', () => {
  const [clash, one, two, three, owner, fresh] = [110, 120, 130, 140, 150, 160];
  const w = new LaneWorld({ tasks: [clash, one, two, three, owner, fresh] });
  for (const issue of [clash, one, two, three, owner]) { w.built(issue, issue * 10); w.passed(issue, issue * 10); }
  w.pass(clash, 1100, [], new Map([[1100, { conflict: true }]]));
  w.pass(two, 1300, [], new Map([[1300, { draft: true }]]));
  w.pass(owner, 1500, [], new Map([[1500, { owner: true }]]));
  assert.equal(lanes(w), 0);
  const prs = [one, two, three].map(issue => ({ issue, pr: issue * 10 }));
  const apart = [{ issue: clash, pr: 1100, why: 'conflicts with main' }, { issue: owner, pr: 1500, why: "waits for the owner's OK" }];
  assert.deepEqual(w.ok('show --queue').queue.landing, { prs, apart });
  assert.deepEqual(w.cached().picks.map(({ issue, landing }) => [issue, landing?.prs.map(({ pr }) => pr) ?? null]), [[one, [1200, 1300, 1400]], [clash, [1100]], [fresh, null]], 'three together on the first lane, the clash alone on the next, then new work');
  assert.deepEqual([clash, one, two, three, owner].map(issue => status(w, issue)), Array(5).fill('WAITING MERGE'));
  w.lanes(1); w.gate(fresh, 'G0', 'g0-fresh');
  assert.match(w.start(fresh, 'G0', 'g0-more', { queue: ['--queue-skip', 'INT-TEST-1'], slice: 'more' }).error?.message ?? '', /it goes to the landing of PR #1200 of #120, PR #1300 of #130, PR #1400 of #140 together in one merge train \(not with them: PR #1100 of #110, conflicts with main; PR #1500 of #150, waits for the owner's OK\)/);
});

const A = 250, B = 260, C = 270;
const passed = w => { w.built(A, 140); w.passed(A, 140); };
const failed = w => { w.built(A, 140); w.reviewed(A, 140, 'FAIL'); };
const read = (facts, others = [], number = 140) => w => w.pass(A, number, others, new Map([[number, facts]]));
const steps = (...all) => w => { for (const step of all) step(w); };
const blocked = w => waits(w, A, `task #${C}: its contract lands first`);
const later = hours => w => { w.github.clock += hours * HOUR; };
const pushed = w => w.pr(140, [A], 2);
const train = (checks, facts = {}) => ({ train: { pr: 900, checks, owner: false, ...facts } });
const secondTask = w => { w.built(B, 150); w.passed(B, 150); };
const aboard = (checks, facts) => steps(passed, secondTask, read(train(checks, facts)), w => w.pass(B, 150, [], new Map([[150, train(checks, facts)]])));
const landed = facts => steps(passed, pushed, read(facts));

// [the state, its steps, the lanes in use, the task's status, what its row says]
const STATES = [
  ['a plan at work', w => w.gate(A, 'G0', 'g0'), 1, 'IN PROGRESS', 'new plan - G0'],
  ['a build at work', w => w.gate(A, 'G1', 'g1'), 1, 'IN PROGRESS', 'new build - G1'],
  ['a build at work on a blocked task', steps(w => w.gate(A, 'G1', 'g1'), blocked), 1, 'IN PROGRESS', /^new build - G1; then waits on task #270/],
  ['a chat gone quiet for ten hours', steps(w => { w.gate(A, 'G1', 'g1-a'); w.launched(A, 'g1-a'); }, later(10)), 1, 'IN PROGRESS', /quiet since/],
  ['a chat gone quiet on a task put on hold', steps(w => { w.gate(A, 'G1', 'g1-a'); w.launched(A, 'g1-a'); }, later(10), w => w.change(A, doc => { doc.lifecycle = 'HOLD'; return doc; })), 1, 'IN PROGRESS', /On hold/],
  ['a build interrupted', w => { w.gate(A, 'G1', 'g1'); w.ok(`interrupt --issue ${A} --reason stopped`); }, 0, 'NEXT UP', 'G1 interrupted'],
  ['a plan returned', w => { w.gate(A, 'G0', 'g0'); w.back(A, 'g0', head(1)); }, 0, 'NEXT UP', 'G0 returned, controller\'s step'],
  ['a build returned an hour ago', steps(w => w.built(A, 140), later(1)), 1, 'IN PROGRESS', 'PR #140 - G1 returned'],
  ['a build returned seven hours ago', steps(w => w.built(A, 140), later(7)), 0, 'UNBLOCKED', 'PR #140 - G1 returned; quiet since 08:02'],
  ['a build returned at a head no pass read, a day ago', steps(w => w.built(A, 140, { seen: false }), later(24)), 1, 'IN PROGRESS', /^new build - G1 returned; quiet since/, 0],
  ['a build returned on a pull request merged since', steps(w => w.built(A, 140), w => { w.merged(140); w.pass(A, 140); }), 0, 'IN PROGRESS', /^Sign-off due/],
  ['a build returned on a task blocked since', steps(w => w.built(A, 140), blocked), 0, 'BLOCKED', /^Blocked: task #270/],
  ['a review at work', steps(w => w.built(A, 140), w => w.gate(A, 'G2', 'g2', { over: true })), 1, 'IN PROGRESS', 'PR #140 - G2'],
  ['a review that failed, an hour ago', steps(failed, later(1)), 1, 'IN PROGRESS', 'PR #140 - G1 fix due'],
  ['a review that failed, seven hours ago', steps(failed, later(7)), 0, 'UNBLOCKED', 'PR #140 - G1 fix due; quiet since 08:05'],
  ['a review that failed on a task blocked since', steps(failed, blocked), 0, 'BLOCKED', /^Blocked: task #270/],
  ['a fix round at work', steps(failed, w => w.gate(A, 'G1', 'g1-fix', { over: true, fix: 140 })), 1, 'IN PROGRESS', 'PR #140 - G1 fix'],
  ['checks running on a parked draft', steps(w => parked(w, A, 140), read({ checks: 'RUNNING', draft: true })), 1, 'IN PROGRESS', 'PR #140 - checks running'],
  ['checks running on a blocked task', steps(passed, blocked, read({ checks: 'RUNNING' })), 1, 'IN PROGRESS', /^PR #140 - checks running; Blocked: task #270/],
  ['a check that has not started, a minute after the push', steps(passed, w => read({ checks: 'NOT_STARTED', since: w.now() })(w)), 1, 'IN PROGRESS', 'PR #140 - checks running'],
  ['a push that asked for no checks, an hour ago', steps(passed, w => read({ checks: 'NOT_STARTED', since: w.now() })(w), later(1)), 0, 'WAITING MERGE', 'PR #140 - review passed, checks not started'],
  ['checks red, nobody on it', steps(w => parked(w, A, 140), read({ checks: 'RED' })), 0, 'NEXT UP', 'PR #140 - G1 fix due, checks failed'],
  ['checks red after its review passed', steps(passed, read({ checks: 'RED' })), 0, 'WAITING MERGE', 'PR #140 - G1 fix due, checks failed'],
  ['checks nobody could read', steps(passed, read({ checks: 'UNREAD' })), 1, 'IN PROGRESS', 'PR #140 - review passed, checks not known'],
  ['a head pushed since the last pass', steps(passed, pushed, w => w.change(A, doc => { doc.pr.head = head(140, 2); return doc; })), 1, 'IN PROGRESS', 'PR #140 - review passed, landing not checked yet'],
  ['a draft set aside', w => parked(w, A, 140), 0, 'NEXT UP', 'PR #140 - draft'],
  ['a finished pull request that can merge now', passed, 0, 'WAITING MERGE', 'PR #140 - merge due'],
  ['a finished one that is a draft', steps(passed, read({ draft: true })), 0, 'WAITING MERGE', 'PR #140 - draft'],
  ['a finished draft that conflicts with main', steps(passed, read({ draft: true, conflict: true })), 0, 'WAITING MERGE', 'PR #140 - conflicts with main, still a draft'],
  ['a finished draft that waits for the owner\'s tap', steps(passed, read({ draft: true, owner: true })), 0, 'WAITING MERGE', 'PR #140 - waits for the owner\'s OK, still a draft'],
  ['a finished one whose checks did not start, before the owner\'s tap', steps(passed, w => read({ checks: 'NOT_STARTED', since: w.now(), owner: true })(w), later(1)), 0, 'WAITING MERGE', 'PR #140 - review passed, checks not started'],
  ['a finished one that conflicts with main', steps(passed, read({ conflict: true })), 0, 'WAITING MERGE', 'PR #140 - conflicts with main'],
  ['a finished one behind main', steps(passed, read({ behind: true })), 0, 'WAITING MERGE', 'PR #140 - behind main'],
  ['a finished one that waits for the owner\'s tap', steps(passed, read({ owner: true })), 0, 'WAITING MERGE', 'PR #140 - waits for the owner\'s OK'],
  ['a finished one whose merge could not be judged', steps(passed, read({ conflict: null })), 0, 'WAITING MERGE', 'PR #140 - review passed, not known whether it can merge'],
  ['a finished one on a blocked task', steps(passed, blocked), 0, 'BLOCKED', /^Blocked: task #270.*; Merge due: PR #140$/],
  ['a landing: main merged in, checks running', steps(passed, pushed, read({ checks: 'RUNNING' })), 1, 'IN PROGRESS', 'PR #140 - checks running'],
  ['a landing: its checks done', landed({}), 1, 'IN PROGRESS', 'PR #140 - reviewed before its last push'],
  ['a landing: its checks failed', landed({ checks: 'RED' }), 1, 'IN PROGRESS', 'PR #140 - G1 fix due, checks failed'],
  ['a landing: main moved on and clashes', landed({ conflict: true }), 1, 'IN PROGRESS', 'PR #140 - conflicts with main'],
  ['a landing: only the owner\'s OK left', steps(landed({ owner: true }), w => since(w.github, head(140), head(140, 2))), 0, 'WAITING MERGE', 'PR #140 - waits for the owner\'s OK'],
  ['a landing nobody finished in seven hours', steps(landed({}), later(7)), 0, 'WAITING MERGE', /^PR #140 - reviewed before its last push/],
  ['a landing whose task was blocked since', steps(landed({}), blocked), 0, 'BLOCKED', /^Blocked: task #270/],
  ['a landing that merged with rows left', steps(landed({}), w => { w.merged(140); w.pass(A, 140); w.change(A, doc => { doc.private.done_when = { ticked: 1, total: 2 }; return doc; }); }), 0, 'NEXT UP', /./],
  ['a merge train whose checks run: one lane for two members', aboard('RUNNING'), 1, 'IN PROGRESS', 'PR #140 - in train PR #900'],
  ['a merge train that is green', aboard('GREEN'), 1, 'IN PROGRESS', 'PR #140 - in train PR #900'],
  ['a merge train whose checks failed', aboard('RED'), 1, 'IN PROGRESS', 'PR #140 - in train PR #900: its checks failed'],
  ['a merge train that only waits for the owner', aboard('GREEN', { owner: true }), 0, 'WAITING MERGE', 'PR #140 - in train PR #900, which waits for the owner\'s OK'],
  ['a merge train nobody finished in seven hours', steps(aboard('GREEN'), later(7)), 0, 'WAITING MERGE', /^PR #140 - in train PR #900/],
  ['a merge train nobody could read', aboard('UNREAD'), 1, 'IN PROGRESS', 'PR #140 - in train PR #900'],
  ['a review at work on a member of a running train', steps(aboard('RUNNING'), w => w.reopened(A, 'G2', 'g2-again')), 1, 'IN PROGRESS', 'PR #140 - G2'],
  ['a wait on another task, nobody at work', steps(w => parked(w, A, 140), blocked), 0, 'BLOCKED', /^Blocked: task #270/],
  ['a wait on a release', steps(w => parked(w, A, 140), w => waits(w, A, 'toolkit 99.0.0: the fix ships there')), 0, 'BLOCKED', /^Blocked: toolkit 99.0.0/],
  ['a slice whose build returned an hour ago, its task waiting for its own first pull request', steps(passed, w => w.gate(A, 'G1', 'g1-b', { slice: 'b' }), w => { w.pr(141, [A]); w.back(A, 'g1-b', head(141)); w.pass(A, 140, [141]); }, w => waits(w, A, 'pr #140: it lands first'), later(1)), 1, 'IN PROGRESS', /PR #141 - G1 returned/],
  ['a wait taken out', steps(w => parked(w, A, 140), blocked, w => waits(w, A)), 0, 'UNBLOCKED', 'PR #140 - draft'],
  ['a wait whose task is done, before anyone takes it out', steps(w => parked(w, A, 140), blocked, w => w.change(C, doc => { doc.lifecycle = 'DONE'; return doc; })), 0, 'UNBLOCKED', /Ready: task #270 met/],
  ['a wait on two tasks, one of them done', steps(w => parked(w, A, 140), w => waits(w, A, `task #${B}: its page lands first`, `task #${C}: its contract lands first`), w => w.change(C, doc => { doc.lifecycle = 'DONE'; return doc; })), 0, 'BLOCKED', /^Blocked:/],
  ['a wait taken out, then a plan came back', steps(w => parked(w, A, 140), blocked, w => waits(w, A), w => { w.reopened(A, 'G0', 'g0-next'); w.back(A, 'g0-next', head(1)); }), 0, 'NEXT UP', /G0 returned/],
  ['a wait taken out of a finished one', steps(passed, blocked, w => waits(w, A)), 0, 'WAITING MERGE', 'PR #140 - merge due'],
  ['put on hold', steps(w => parked(w, A, 140), w => w.change(A, doc => { doc.lifecycle = 'HOLD'; return doc; })), 0, 'ON HOLD', /On hold/],
  ['put on hold with a finished one', steps(passed, w => w.change(A, doc => { doc.lifecycle = 'HOLD'; return doc; })), 0, 'ON HOLD', 'Merge due: PR #140'],
  ['two pull requests, one at work and one finished', steps(passed, w => w.reopened(A, 'G1', 'g1-next')), 1, 'IN PROGRESS', 'new build - G1 / PR #140 - merge due (no lane)'],
];
for (const [what, run, count, reads, says, live] of STATES) test(`state: ${what}: ${count} ${count === 1 ? 'lane' : 'lanes'}, ${reads}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  run(w);
  assert.equal(lanes(w, live), count);
  assert.equal(status(w, A), reads);
  const row = w.row(A)[1].replace(/^Progress: \d+\/\d+, /, '');
  if (says instanceof RegExp) assert.match(row, says); else assert.equal(row, says);
});

for (const checks of ['RUNNING', 'GREEN', 'RED']) test(`red-first: every task of a train that is landing, its checks ${checks}, is in progress on one lane, and none is picked for it`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  aboard(checks)(w);
  assert.deepEqual([lanes(w), status(w, A), status(w, B)], [1, 'IN PROGRESS', 'IN PROGRESS']);
  const { landing, rows } = w.ok('show --queue').queue;
  assert.equal(landing, null);
  assert.deepEqual(rows.filter(({ why }) => /at work now/.test(why)).map(({ issue }) => issue), [A, B]);
});

const contexts = change => w => on(w, 140, { contexts: w.github.prs.get(140).contexts.map(check => ({ ...check, ...change })) });
const byController = w => { w.binding.task_prs = { auto_merge: 'after-gates' }; };
const byOwner = w => { delete w.binding.task_prs; };
// A landing outside a train, as real passes read it: [the state on GitHub, hours after its push, the task's status, whether a lane is offered it].
for (const [what, change, hours, reads, offered] of [
  ['its checks run', contexts({ status: 'IN_PROGRESS', conclusion: null }), 0, 'IN PROGRESS', false],
  ['its checks are done', () => {}, 0, 'IN PROGRESS', false],
  ['its checks failed', contexts({ conclusion: 'FAILURE' }), 0, 'IN PROGRESS', false],
  ['nobody went on with it', () => {}, 7, 'WAITING MERGE', true],
]) test(`red-first: a landing that pushed main, ${what}: ${reads}${offered ? ', offered to a free lane again' : ''}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  byController(w);
  passed(w);
  pushed(w);
  change(w);
  later(hours)(w);
  w.ok('reconcile --apply');
  w.ok(`number --set ${A}=1,${B}=2,${C}=3 --reason order`);
  assert.deepEqual([status(w, A), lanes(w)], [reads, offered ? 0 : 1]);
  assert.deepEqual(w.ok('show --queue').queue.landing?.prs ?? null, offered ? [{ issue: A, pr: 140, why: 'needs a second review' }] : null);
});

// What a real pass reads of GitHub, in the requests it made before (row 396).
const TRAIN = members => ['## Merge train', '', '| Member | Reviewed head | Tier |', '|---|---|---|', ...members.map(number => `| #${number} | \`${head(number)}\` | NORMAL |`)].join('\n');
const unread = pattern => w => w.github.intercept(call => (pattern.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
const SECOND = steps(w => w.reopened(A, 'G1', 'g1-141'), w => w.built(A, 141, { fresh: false, tracks: 141, others: [140] }));
// [the state on GitHub, its steps, what the row says of #140]
const PASSES = [
  ['a clash with main', w => on(w, 140, { mergeable: 'CONFLICTING' }), /^PR #140 - conflicts with main$/],
  ['a draft', steps(byController, w => on(w, 140, { isDraft: true })), /^PR #140 - draft$/],
  ['a draft where every landing waits for the owner', steps(byOwner, w => on(w, 140, { isDraft: true })), /^PR #140 - waits for the owner's OK, still a draft$/],
  ['checks that run', contexts({ status: 'IN_PROGRESS', conclusion: null }), /^PR #140 - checks running$/],
  ['checks that failed', contexts({ conclusion: 'FAILURE' }), /^PR #140 - G1 fix due, checks failed$/],
  ['a base that moved on', w => on(w, 140, { mergeState: 'BEHIND' }), /^PR #140 - behind main$/],
  ['only the owner\'s OK left', byOwner, /^PR #140 - waits for the owner's OK$/],
  ['nothing left', byController, /^PR #140 - merge due$/],
  ['no UAT line', steps(byController, w => on(w, 140, { body: 'Refs #250' })), /^PR #140 - its body has no valid `UAT:` line$/],
  ['an owner test with no agent test line', steps(byController, w => on(w, 140, { body: 'Refs #250\nUAT: OWNER_TEST_NEEDED (try it)' })), /^PR #140 - its body has no `Agent UAT: PASSED` line for its owner test$/],
  ['an owner test with its agent test line', steps(byController, w => on(w, 140, { body: 'Refs #250\nUAT: OWNER_TEST_NEEDED (try it)\nAgent UAT: PASSED (evidence/x.md)' })), /^PR #140 - merge due$/],
  ['a version number of its own', steps(byController, w => on(w, 140, { files: ['repo/contracts/toolkit-local-bridge/version.json'] })), /^PR #140 - brings its own version number, so it lands alone$/],
  ['a train still open that threw it out', steps(byController, w => { w.github.addPr(900, { head: head(900), contexts: w.github.prs.get(140).contexts, branch: 'train/900', body: `${TRAIN([150])}\n\nEjected: #140 at \`${head(140)}\` (its tests fail in the train)` }); }), /^PR #140 - thrown out of its train/],
  ['a clash GitHub has not worked out yet', steps(byController, w => on(w, 140, { mergeable: 'UNKNOWN' })), /^PR #140 - review passed, not known whether it can merge$/],
  ['a place in a merge train', w => { byOwner(w); w.github.addPr(900, { head: head(900), contexts: w.github.prs.get(140).contexts, branch: 'train/900', body: TRAIN([140]) }); }, /^PR #140 - in train PR #900, which waits for the owner's OK$/],
  ['a read of the open pull requests that failed', steps(byController, unread(/toolkitMarker/)), /^PR #140 - review passed, not known whether it can merge$/],
  ['a clash, beside the one its next build is on', steps(SECOND, w => on(w, 140, { mergeable: 'CONFLICTING' })), /PR #140 - conflicts with main \(no lane\)/],
  ['a draft, beside the one its next build is on', steps(byController, SECOND, w => on(w, 140, { isDraft: true })), /PR #140 - draft \(no lane\)/],
  ['a draft whose read failed, beside the one its next build is on', steps(byController, SECOND, w => on(w, 140, { isDraft: true }), unread(/p140: pullRequest/)), /PR #140 - draft \(no lane\)/],
  ['checks that failed, beside the one its next build is on', steps(SECOND, contexts({ conclusion: 'FAILURE' })), /PR #140 - G1 fix due, checks failed \(no lane\)/],
];
for (const [what, change, says] of PASSES) test(`row 396: a pass reads ${what}, and the row says so`, () => {
  const w = new LaneWorld({ tasks: [A, B, C] });
  passed(w);
  change(w);
  w.ok('reconcile --apply');
  assert.match(w.row(A)[1].replace(/^Progress: \d+\/\d+, /, ''), says);
  const kept = JSON.stringify(w.child(A));
  w.ok('reconcile --apply');
  assert.equal(JSON.stringify(w.child(A)), kept, 'a second pass that reads the same writes nothing');
});
