'use strict';

// What the lane rule must not let through (#1808 rows 395 and 396). The rule frees a lane, lets a start pass, calls a pull
// request ready or a task freed at the places below; each row is an input that meets such a place as written and must still
// count, be refused or be said. Every place has a plain one, one with a second step behind it, one with a second pull request
// or task open, and one with a read that failed.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { freeSlots } = require('../scripts/toolkit-owed-landing-items.cjs');
const { readyReport } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { governancePause } = require('../scripts/toolkit-owed-check-governance.cjs');
const { LaneWorld, head } = require('./support/lane-world.cjs');
const { laneFacts } = require('./support/lane-work.cjs');

const [A, B, C, D] = [250, 260, 270, 280];
const steps = (...all) => w => { for (const step of all) step(w); };
const later = hours => w => { w.github.clock += hours * 3600000; };
const change = (issue, edit) => w => w.change(issue, doc => { edit(doc); return doc; });
const waits = (issue, ...blockers) => change(issue, doc => { doc.blockers = blockers; });
const done = issue => change(issue, doc => { doc.lifecycle = 'DONE'; });
const read = (facts, { issue = A, number = 140, others = {} } = {}) => w => w.pass(issue, number, Object.keys(others).map(Number), new Map([[number, facts], ...Object.entries(others).map(([n, f]) => [Number(n), f])]));
const built = (issue, number) => w => w.built(issue, number);
const passed = (issue, number) => w => { w.built(issue, number); w.passed(issue, number); };
// A review of `number` at its second head that failed, taken in.
const failedAgain = w => {
  w.reopened(A, 'G1', 'g1-more', { fix: 140 }); w.pr(140, [A], 2); w.back(A, 'g1-more', head(140, 2)); read({})(w); w.gate(A, 'G2', 'g2-more', { over: true });
  w.github.addComment(140, { body: w.github.commentsOf(140).at(-1).body.replace(`PASS ${head(140)}`, `FAIL ${head(140, 2)}`).replace(/\nLows: 0\nMediums: 0/, ''), association: 'OWNER' });
  w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-more', head(140, 2))} --verdict REOPEN`);
};
const failed = w => { w.built(A, 140); w.reviewed(A, 140, 'FAIL'); };
const gate = (...args) => w => w.gate(...args);
const reopened = (...args) => w => w.reopened(...args);
// A build that was taken in with no review started, its pull request a draft.
const parked = (issue, number) => steps(built(issue, number), change(issue, doc => { doc.gate.state = 'RETIRED'; doc.pr.state = 'DRAFT'; doc.private.open_prs[0].draft = true; }));
// A second pull request of #250 beside its first, 140, by its next build.
const second = steps(reopened(A, 'G1', 'g1-141'), w => w.built(A, 141, { fresh: false, tracks: 141, others: [140] }));
const train = (pr, checks) => ({ train: { pr, checks, owner: false } });
const lone = name => `task #${name}: its contract lands first`;
const unread = pattern => w => w.github.intercept(call => (pattern.test(JSON.stringify(call.body ?? '')) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));

const status = (w, issue) => { const docs = w.docs(); return state.statusCell(w.parent().outcomes.find(entry => entry.issue === issue), docs.get(issue), w.board(docs)).replace('WORKING · ', ''); };
const words = (w, issue) => w.row(issue)[1].replace(/^Progress: \d+\/\d+, /, '');
// What a row expects: the lanes in use, the same in every place that counts them; #250's status; what its row says; the next
// pick; a start and its refusal; or that a pass was read first.
function check(w, { lanes, reads, says, unsaid, next, lands, start, refused, names, pass }) {
  if (pass) w.ok('reconcile --apply');
  if (lanes !== undefined) { const { board, queue, cached } = w.told(); assert.deepEqual([board, queue, cached], [lanes, lanes, lanes], 'lanes on the page, in the queue and at the turn end'); }
  if (reads) assert.equal(status(w, A), reads);
  if (says) assert.match(words(w, A), says);
  if (unsaid) assert.doesNotMatch(words(w, A), unsaid);
  // A task asked only for another slice stays named before the next start, and takes no lane if it has none.
  if (next !== undefined) { const { queue } = w.ok('show --queue'); assert.equal(queue.more ? queue.then : queue.next, next); }
  if (lands) assert.deepEqual(w.cached().picks.filter(pick => !pick.more).map(({ issue, landing }) => landing?.prs.map(({ pr }) => pr) ?? issue), lands, 'each landing with its pull requests, then new work, a lane for each');
  if (start) { const { error } = start(w); assert.equal(error?.code ?? null, refused); if (names) assert.match(error.message, names); }
}
const full = live => w => w.lanes(live);
const starts = (issue, role, id, options = {}) => w => w.start(issue, role, id, { queue: [], ...options });
const again = (issue, role, id, options = {}) => w => w.reopen(issue, role, id, options);

const ROWS = {
  'a hand-over that is over frees its lane': [
    ['a build that returned just under six hours ago', steps(built(A, 140), later(5.8)), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a fix round that returned an hour ago, hours after the review that asked for it', steps(failed, later(5), gate(A, 'G1', 'g1-fix', { over: true, fix: 140 }), w => { w.pr(140, [A], 2); w.back(A, 'g1-fix', head(140, 2)); }, read({}), later(1.5)), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a second build that returned an hour ago beside a draft set aside', steps(parked(A, 140), later(8), second, later(1)), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a return with no time kept', steps(built(A, 140), change(A, doc => { for (const entry of doc.gate.returns) delete entry.at; })), { lanes: 1, reads: 'IN PROGRESS' }],
  ],
  'a review whose verdict was taken in is over': [
    ['a second review at the same head', steps(failed, gate(A, 'G2', 'g2-again', { over: true })), { lanes: 1, says: /^PR #140 - G2$/ }],
    ['a review of the fix, after the review that asked for it', steps(failed, gate(A, 'G1', 'g1-fix', { over: true, fix: 140 }), w => { w.pr(140, [A], 2); w.back(A, 'g1-fix', head(140, 2)); }, read({}), gate(A, 'G2', 'g2-fix', { over: true }), later(9)), { lanes: 1, says: /^PR #140 - G2/ }],
    ['a review of a second pull request, the first one passed', steps(passed(A, 140), second, gate(A, 'G2', 'g2-141', { over: true })), { lanes: 1, says: /^PR #141 - G2 \/ PR #140 - merge due \(no lane\)$/ }],
    ['a review that returned with its verdict not taken in', steps(built(A, 140), gate(A, 'G2', 'g2-140', { over: true }), w => w.back(A, 'g2-140', head(140))), { lanes: 1, reads: 'IN PROGRESS' }],
  ],
  'a merge train holds one lane for its members': [
    ['two trains whose checks run', steps(passed(A, 140), passed(B, 150), read(train(900, 'RUNNING')), read(train(901, 'RUNNING'), { issue: B, number: 150 })), { lanes: 2 }],
    ['a member whose task has a second pull request with checks running', steps(passed(A, 140), second, change(A, doc => { doc.gate.state = 'RETIRED'; }), read({ checks: 'RUNNING' }, { number: 141, others: { 140: train(900, 'RUNNING') } })), { lanes: 2 }],
    ['a pull request outside the train with checks running', steps(passed(A, 140), passed(B, 150), read(train(900, 'RUNNING')), read({ checks: 'RUNNING' }, { issue: B, number: 150 })), { lanes: 2 }],
    ['two trains nobody could read', steps(passed(A, 140), passed(B, 150), read(train(900, 'UNREAD')), read(train(901, 'UNREAD'), { issue: B, number: 150 })), { lanes: 2 }],
  ],
  'checks that do not run hold no lane': [
    ['a check that has not started nine minutes after the push', steps(passed(A, 140), w => read({ checks: 'NOT_STARTED', since: w.now() })(w), later(0.1)), { lanes: 1, says: /checks running/ }],
    ['a failed check that was started again', steps(passed(A, 140), read({ checks: 'RED' }), read({ checks: 'RUNNING' })), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a second pull request whose checks run, the first one green', steps(passed(A, 140), second, change(A, doc => { doc.gate.state = 'RETIRED'; }), read({}, { number: 141, others: { 140: { checks: 'RUNNING' } } })), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a second pull request whose checks could not be read', steps(passed(A, 140), second, change(A, doc => { doc.gate.state = 'RETIRED'; }), read({}, { number: 141, others: { 140: { checks: 'UNREAD' } } })), { lanes: 1, reads: 'IN PROGRESS' }],
  ],
  'merge due is said of a pull request that can merge now': [
    ['one that failed its review again at a newer head', steps(passed(A, 140), failedAgain), { reads: 'IN PROGRESS', says: /G1 fix due/, unsaid: /merge due/ }],
    ['a draft that also clashes with main', steps(passed(A, 140), read({ draft: true, conflict: true })), { lanes: 0, says: /conflicts with main, still a draft/, unsaid: /merge due/ }],
    ['a clash on the second of two finished pull requests', steps(passed(A, 140), second, w => w.passed(A, 141), read({ conflict: true }, { number: 141, others: { 140: {} } })), { lanes: 0, says: /PR #141 - conflicts with main/ }],
    ['whether it waits for the owner was not read', steps(passed(A, 140), read({ owner: null })), { lanes: 0, unsaid: /merge due|waits for the owner/ }],
  ],
  'a finished pull request reads WAITING MERGE': [
    ['one whose task waits for a day the owner named', steps(passed(A, 140), waits(A, 'owner #421 after 2026-12-30: the owner picks the day')), { lanes: 0, reads: 'BLOCKED' }],
    ['one that a second review reads', steps(passed(A, 140), reopened(A, 'G2', 'g2-late'), later(1)), { lanes: 1, reads: 'IN PROGRESS' }],
    ['one beside a second build at work', steps(passed(A, 140), reopened(A, 'G1', 'g1-141')), { lanes: 1, reads: 'IN PROGRESS' }],
    ['one no pass read after its review', steps(passed(A, 140), change(A, doc => { delete doc.private.open_prs; doc.pr.checks = { ...doc.pr.checks, state: 'UNKNOWN' }; }), w => w.onGitHub(140, { checks: 'UNREAD' })), { lanes: 1, reads: 'IN PROGRESS', unsaid: /merge due/ }],
  ],
  'a wait whose task is finished counts as met': [
    ['a task put on hold, not finished', steps(parked(A, 140), waits(A, lone(C)), change(C, doc => { doc.lifecycle = 'HOLD'; })), { lanes: 0, reads: 'BLOCKED' }],
    ['a finished task with a release wait behind it', steps(parked(A, 140), waits(A, lone(C), 'toolkit 99.0.0: the fix ships there'), done(C)), { lanes: 0, reads: 'BLOCKED' }],
    ['two tasks waiting on two others, one of those finished', steps(parked(A, 140), parked(B, 150), waits(A, lone(C)), waits(B, lone(D)), done(D)), { lanes: 0, reads: 'BLOCKED' }],
    ['a task this programme does not hold', steps(parked(A, 140), waits(A, 'task #999: its contract lands first')), { lanes: 0, reads: 'BLOCKED' }],
  ],
  'a wait taken out makes a task UNBLOCKED': [
    ['a note taken out that never held it', steps(parked(A, 140), waits(A, 'tidy the words later'), waits(A)), { lanes: 0, reads: 'NEXT UP' }],
    ['one wait taken out of two', steps(parked(A, 140), waits(A, lone(B), lone(C)), waits(A, lone(C))), { lanes: 0, reads: 'BLOCKED' }],
    ['one wait changed for another', steps(parked(A, 140), waits(A, lone(B)), waits(A, lone(C))), { lanes: 0, reads: 'BLOCKED' }],
    ['a wait put back after it was taken out', steps(parked(A, 140), waits(A, lone(C)), waits(A), waits(A, lone(C))), { lanes: 0, reads: 'BLOCKED' }],
  ],
  'a start passes the tasks that wait': [
    ['new work with a low number, an unblocked task behind it', steps(parked(C, 170), waits(C, lone(D)), waits(C)), { start: starts(A, 'G0', 'g0'), refused: 'QUEUE_ORDER', names: /#270/ }],
    ['the second of two finished pull requests, the first one answered for', steps(passed(B, 150), passed(C, 170)), { start: starts(A, 'G0', 'g0', { queue: ['--queue-full', `${B}=pr #150`] }), refused: 'QUEUE_ORDER', names: /#270/ }],
    ['more work on a task with a finished pull request, another one waiting to land', steps(passed(C, 170), w => { w.gate(A, 'G0', 'g0-a', { queue: ['--queue-skip', 'INT-TEST-1'] }); }), { start: starts(B, 'G0', 'g0-b'), refused: 'QUEUE_ORDER', names: /finished PR #170 to land/ }],
    ['a finished pull request nobody could judge', steps(passed(C, 170), read({ conflict: null, owner: null }, { issue: C, number: 170 })), { start: starts(A, 'G0', 'g0'), refused: 'QUEUE_ORDER', names: /finished PR #170 to land/ }],
  ],
  'the next step of a landing starts at a full cap': [
    ['a fix round on a draft set aside', steps(parked(A, 140), gate(B, 'G1', 'g1-b'), full(1)), { start: again(A, 'G1', 'g1-fix', { fix: 140 }), refused: 'LANE_CAP' }],
    ['a new plan on a task with a finished pull request', steps(passed(A, 140), gate(B, 'G1', 'g1-b'), full(1)), { start: again(A, 'G0', 'g0-next'), refused: 'LANE_CAP' }],
    ['a fix round on the second, unreviewed pull request of a task whose first is finished', steps(passed(A, 140), second, change(A, doc => { doc.gate.state = 'RETIRED'; }), read({}, { number: 141, others: { 140: {} } }), gate(B, 'G1', 'g1-b'), full(1)), { start: again(A, 'G1', 'g1-fix', { fix: 141 }), refused: 'LANE_CAP' }],
    ['new work while GitHub cannot be read', steps(gate(B, 'G1', 'g1-b'), full(1), unread(/pullRequest/)), { start: starts(A, 'G0', 'g0', { queue: ['--queue-skip', 'INT-TEST-1'] }), refused: 'LANE_CAP' }],
  ],
  'a finished pull request is the next pick': [
    ['one that waits only for the owner', steps(passed(A, 140), read({ owner: true })), { next: B }],
    ['one aboard a train', steps(passed(A, 140), read(train(900, 'GREEN'))), { next: B }],
    ['one that waits for the owner, a second one that clashes with main', steps(passed(B, 150), read({ owner: true }, { issue: B, number: 150 }), passed(C, 170), read({ conflict: true }, { issue: C, number: 170 })), { next: C }],
    ['one whose checks were not read', steps(passed(A, 140), read({ checks: 'UNREAD' })), { next: B }],
  ],
  'finished pull requests land together on one lane': [
    ['one that clashes with main, before the others by number', steps(passed(A, 140), read({ conflict: true }), passed(B, 150), passed(C, 170)), { lands: [[150, 170], [140], D] }],
    ['one whose checks failed after its review', steps(passed(A, 140), passed(B, 150), read({ checks: 'RED' })), { lands: [[150], [140], C, D] }],
    ['two in a train that runs already, a third finished since', steps(passed(A, 140), read(train(900, 'GREEN')), passed(B, 150), read(train(900, 'GREEN'), { issue: B, number: 150 }), passed(C, 170)), { lands: [[170], D] }],
    ['one whose clash was not read, beside one whose checks were not', steps(passed(A, 140), read({ conflict: null }), passed(B, 150), read({ checks: 'UNREAD' }, { issue: B, number: 150 })), { lands: [[140], C, D] }],
  ],
  'work that moves hides that its task is held': [
    ['a build at work on a task put on hold', steps(gate(A, 'G1', 'g1'), change(A, doc => { doc.lifecycle = 'HOLD'; })), { lanes: 1, says: /[Oo]n hold/ }],
    ['a review at work, then a release the task waits for', steps(built(A, 140), gate(A, 'G2', 'g2', { over: true }), waits(A, 'toolkit 99.0.0: the fix ships there')), { lanes: 1, says: /toolkit 99\.0\.0/ }],
    ['checks running on a second pull request of a blocked task', steps(passed(A, 140), second, change(A, doc => { doc.gate.state = 'RETIRED'; }), read({}, { number: 141, others: { 140: { checks: 'RUNNING' } } }), waits(A, lone(C))), { lanes: 1, says: /Blocked: task #270/ }],
    ['checks nobody could read on a blocked task', steps(passed(A, 140), read({ checks: 'UNREAD' }), waits(A, lone(C))), { lanes: 1, says: /Blocked: task #270/ }],
  ],
  'a pass keeps what it could not read again': [
    ['a finished pull request with no check on it', steps(passed(A, 140), w => { w.github.prs.get(140).contexts = []; }), { pass: true, unsaid: /merge due/ }],
    ['a clash that came after an earlier pass read none', steps(passed(A, 140), w => w.ok('reconcile --apply'), w => { w.github.prs.get(140).mergeable = 'CONFLICTING'; }), { pass: true, says: /conflicts with main/ }],
    ['a clash on the finished one, its next build at work', steps(passed(A, 140), reopened(A, 'G1', 'g1-141'), w => { w.github.prs.get(140).mergeable = 'CONFLICTING'; }), { pass: true, says: /PR #140 - conflicts with main/ }],
    ['a clash GitHub works out again, after a pass that read none', steps(w => { w.binding.task_prs = { auto_merge: 'after-gates' }; }, passed(A, 140), w => w.ok('reconcile --apply'), w => { w.github.prs.get(140).mergeable = 'UNKNOWN'; }), { pass: true, unsaid: /merge due/ }],
  ],
};
for (const [place, rows] of Object.entries(ROWS)) for (const [what, run, expected] of rows) test(`${place}; not for: ${what}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C, D] });
  run(w);
  check(w, expected);
});

// The turn-end check's own lines, from the lanes as its file keeps them.
const lanesPart = (picks, working = [], inUse = 1) => cache.lanesOf(laneFacts({ in_use: inUse, picks: picks.map(entry => ({ pr: null, ...entry })), chores: { items: [], count: 0 }, held: [], builds: [], working, blocked: [] }));
const slots = (picks, live, ownerWait = []) => freeSlots({ cache: { lanes: lanesPart(picks), net: [] }, landing: { read: true, open: [], ownerWait }, governed: [], liveLanes: () => live, report: () => readyReport({}) }).items[0]?.text ?? '';
const LAND = { issue: 11, pr: 110, group: 0 }, BOTH = { ...LAND, landing: { prs: [{ issue: 11, pr: 110 }, { issue: 12, pr: 120 }], apart: [{ issue: 13, pr: 130, why: 'conflicts with main' }] } };
for (const [what, text, says, unsaid] of [
  ['one lane free', () => slots([LAND, { issue: 6 }], 2), null, /#6/],
  ['two lanes free, new work behind it', () => slots([LAND, { issue: 6 }, { issue: 7 }], 3), /^1 lane free .*PR #110 of #11 lands first\): .*#6 /, /#7/],
  ['two of them that land together, two lanes free', () => slots([BOTH, { issue: 6 }, { issue: 7 }], 3), /^1 lane free .*PR #110 of #11, PR #120 of #12 together in one merge train \(not with them: PR #130 of #13, conflicts with main\) land first\): .*#6 /, /#7/],
  ['two of them, one waiting for the owner since the last pass', () => slots([BOTH, { issue: 6 }, { issue: 7 }], 3, [110]), /^1 lane free .*and PR #120 of #12 \(not with it: PR #130 of #13, conflicts with main\) lands first\): .*#6 /, /#7|PR #110/],
  ['one that turned out to wait for the owner since the last pass', () => slots([LAND, { issue: 6 }], 2, [110]), /#6/, /lands first/],
]) test(`a free lane is offered to new builds; not before a finished pull request: ${what}`, () => {
  if (says) assert.match(text(), says);
  assert.doesNotMatch(text(), unsaid);
});

const session = 'a'.repeat(32);
const pause = (working, inUse = working.length) => governancePause({ cache: { lanes: lanesPart([], working, inUse) }, governed: [9], liveLanes: () => inUse })[0]?.text ?? '';
for (const [what, working, says] of [
  ['its checks run too', [{ issue: 5, session, queue: 3, frees: false }], /no pause or interrupt of a gate frees a lane now/],
  ['the last in the queue, whose checks run too', [{ issue: 5, session, queue: 3, frees: 'main' }, { issue: 6, session, queue: 8, frees: false }], /interrupt #5's gate/],
  ['the later of two that would', [{ issue: 5, session, queue: 3, frees: 'main' }, { issue: 6, session, queue: 8, frees: 'answers' }], /interrupt #6's gate on slice answers/],
  ['one whose lane is not known', [{ issue: 5, session, queue: 3, frees: 'main' }, { issue: 6, session, queue: 8 }], /not every working gate's lane or queue number is known/],
]) test(`an interrupted gate frees its lane; not for: ${what}`, () => assert.match(pause(working), says));
