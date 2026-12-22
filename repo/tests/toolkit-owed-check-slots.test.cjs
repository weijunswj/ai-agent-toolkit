'use strict';

// The turn-end owed check's free build slots (repo/scripts/toolkit-owed-check-hook.cjs freeSlots): the
// open-PR cap less the open task work, counted as assign counts it (open task pull requests read live, plus
// builds with no PR yet from the attention cache), gives one pick per free slot in the cached pick order,
// leaving out a task whose own ready pull request waits to land (it holds only that task's next build). Every test builds its
// own temp home, checkout, transcript, desktop session files and fake GitHub (support/owed-check-fixture.cjs)
// and runs the hook's own check.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { NOW, HOUR, iso, fixture, GREEN_RUN, sectionOf } = require('./support/owed-check-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const hook = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));
const { OPEN_PR_CAP } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'landing-route.cjs'));

// The reviewer's route stamp, its model read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require(path.join(ROOT, 'repo', 'contracts', 'controller-kernel', 'stack-registry-v3.json'));
const stack = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY));
const ROUTE = `Route: host-verified ${stack.routes.BUILDER.model}/xhigh pin=owner-claude/opus`;
const SLOTS = 'Free build slots (read live from GitHub)';
const slotsOf = result => sectionOf(result, SLOTS);
// The pick order the sweep wrote: six tasks, more than the free slots in any case here.
const PICKS = [{ issue: 6, pr: null }, { issue: 9, pr: null }, { issue: 11, pr: null }, { issue: 14, pr: null }, { issue: 15, pr: null }, { issue: 17, pr: null }];

// A controller chat whose open task work is `prs` open task pull requests (none ready: no review yet) plus
// `builds` (as the cache holds them), with the cached pick order and the default lane cap of 9.
function slotsCase(t, { prs, builds, picks = PICKS, net = [] }) {
  const fx = fixture(t).controller().writeTranscript().desktop();
  fx.lanes = { in_use: prs.length, picks, chores: { items: [], count: 0 }, held: [], builds };
  fx.net(net);
  fx.deps.liveLanes = () => 9;
  fx.github.mainContexts = GREEN_RUN;
  for (const number of prs) fx.github.addPr(number, { head: String(number % 10).repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 3 * HOUR), branch: `toolkit/task-${number}` });
  return fx;
}

// 11 Dec 2026 (owner: "Not 8?", "Huh why wait till i ask to do it"): with 3 of 8 slots free the check named
// one task, and the free count showed only in the landing finder's load line. Red on the parent: no section.
// The cap is 9 since INT-TK1467-1.
test('S-1 six of nine slots in use lists three picks, lowest queue number first, with the load line', t => {
  // Five open task PRs, a build with no PR yet (#30) and a build whose PR is open (#40 tracks PR 25):
  // counted once, as its PR. Six of nine.
  const fx = slotsCase(t, { prs: [21, 22, 23, 24, 25], builds: [{ issue: 30, pr: null }, { issue: 40, pr: 25 }] });
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  const slots = slotsOf(first);
  assert.match(slots, /^Free build slots \(read live from GitHub\) \(1\):\n- Open task work: 6 of 9 \(5 PRs #21, #22, #23, #24, #25, 1 build with no PR yet on #30\); new builds may start\. 3 build slots free: fill from the lowest queue number that can start: #6, then #9, then #11 \(a task that waits or is a controller chore is skipped\)\n/);
  assert.match(slots, /Each free build slot is owed work: start one gate per free slot this turn, the named tasks \(/);
  assert.doesNotMatch(first.output.reason, /#11, #14|Free lanes while/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same picks at the same load stop once');
  // One more build frees one slot less: a new entry with one pick.
  fx.lanes.builds.push({ issue: 31, pr: null });
  fx.net([]);
  const next = fx.run();
  assert.equal(next.outcome, 'BLOCK');
  assert.match(slotsOf(next), /7 of 9 .*2 build slots free: fill from the lowest queue number that can start: #6, then #9 \(/);
});

// #1808 row 181 (owner, 21 Dec 2026, INT-TK1808-9): lanes fill the lowest queue number first, as many slices of it as
// it has. Queue 1 has a G1 at work and queue 2 can start, with 2 lanes free: the line says to fill from #1 (another
// conflict-free slice beside its running one) then #2, never "one start each". Red on main: "one start each: the
// lowest queue numbers that can start are #1, #2", with nothing saying #1 is already at work.
test('red-first (#1808 rows 181, 198): S-11 a task at work keeps its place for another conflict-free slice, then the next task', t => {
  const fx = slotsCase(t, { prs: [], builds: [{ issue: 1, pr: null }], picks: [{ issue: 1, pr: null }, { issue: 2, pr: null }] });
  fx.lanes.in_use = 1;
  fx.lanes.working = [{ issue: 1, session: cache.gateSessionHash('g1-1'), queue: 1 }];
  fx.deps.liveLanes = () => 3;
  fx.net([]);
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(slotsOf(result), /1 of 9 \(0 PRs, 1 build with no PR yet on #1\); new builds may start\. 8 build slots free: fill from the lowest queue number that can start: #1 \(another conflict-free slice beside its running one, as many as it has\), then #2 \(a task that waits or is a controller chore is skipped\)/);
  assert.doesNotMatch(result.output.reason, /one start each/);
});

test('S-2 nine of nine slots in use lists no picks and no free-lane pick', t => {
  const fx = slotsCase(t, { prs: [21, 22, 23, 24, 25, 26, 27, 28], builds: [{ issue: 30, pr: null }] });
  const result = fx.run();
  assert.equal(slotsOf(result), '');
  assert.doesNotMatch(result.output.reason, /build slots? (?:free|is)|start #6/);
  // Only the parked start of #6, which takes no slot until its go-ahead (#1808 row 18).
  assert.match(sectionOf(result, 'Gates to start now, parked, so each begins with no owner turn'), /- the next gate by queue number, #6 /);
});

// INT-TK1467-1 (1A, owner 11 Dec 2026): a ready pull request holds only its own task's next build. Red on
// 3d869fd: the ready PR of #9 held every slot ("held for that landing") and no task was named.
test('S-3 a ready pull request holds only its own task: the other picks are named beside it', t => {
  const fx = slotsCase(t, { prs: [21, 22, 23, 24], builds: [] });
  // PR 2 is ready for #9 (its body claims it): a G2 PASS for its head and green checks, with main free.
  fx.github.addPr(2, { head: 'a'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Refs #9' });
  fx.github.addComment(2, { body: `Toolkit-G2: PASS ${'a'.repeat(40)} tier=NORMAL\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const slots = slotsOf(result);
  assert.match(slots, /^Free build slots \(read live from GitHub\) \(1\):\n- Open task work: 5 of 9 \(5 PRs #2, #21, #22, #23, #24, 0 builds with no PR yet\); new builds may start; 1 ready PR #2 \(task #9\) waits to land first, holding only its own task's next build\. 4 build slots free: fill from the lowest queue number that can start: #6, then #11, then #14, then #15 \(a task that waits or is a controller chore is skipped, and so is one whose own ready PR waits to land\)\n/);
  assert.match(slots, /Each free build slot is owed work: start one gate per free slot this turn/);
  assert.doesNotMatch(slots, /held for that landing|land before new builds|#9,/);
  assert.match(result.output.reason, /- LAND_DUE on PR #2: /, 'the landing itself is listed by the landing rule');
  // A ready PR held on purpose at its head holds nothing: #9 comes back.
  const held = slotsCase(t, { prs: [21, 22, 23, 24], builds: [] });
  held.github.addPr(2, { head: 'a'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), body: 'Refs #9' });
  held.github.addComment(2, { body: `Toolkit-G2: PASS ${'a'.repeat(40)} tier=NORMAL\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  cache.writeCache(held.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [], waits: [], lanes: held.lanes, heldLandings: [{ pr: 2, head: 'a'.repeat(40) }], net: [] }, { home: held.home, now: () => iso(NOW) });
  assert.match(slotsOf(held.run()), /4 build slots free: fill from the lowest queue number that can start: #6, then #9, then #11, then #14 \(a task that waits or is a controller chore is skipped\)/);
});

test('S-4 picks skip a stacked start and never pass the free lanes', t => {
  const fx = slotsCase(t, { prs: [21, 22], builds: [], net: [{ code: 'MERGE_WAIT_IDLE', issue: 9, state: 'new', changed_at: iso(NOW - HOUR) }] });
  const result = fx.run();
  assert.match(slotsOf(result), /2 of 9 .*7 build slots free: fill from the lowest queue number that can start: #6, then #11, then #14, then #15, then #17 \(a task that waits or is a controller chore is skipped\); no more tasks can start/);
  // A lane cap with two lanes free: two picks, and the reason the rest wait.
  const capped = slotsCase(t, { prs: [21, 22], builds: [] });
  capped.deps.liveLanes = () => 4;
  assert.match(slotsOf(capped.run()), /7 build slots free: fill from the lowest queue number that can start: #6, then #9 .*; only 2 lanes free \(2 lanes in use, cap 4\)/);
});

test('S-5 a cache with no builds (an older Toolkit wrote it) is a read to repair, and no slot is listed', t => {
  const fx = slotsCase(t, { prs: [21], builds: [] });
  delete fx.lanes.builds;
  fx.net([]);
  const result = fx.run();
  assert.equal(slotsOf(result), '');
  assert.match(JSON.stringify(result.output), /free build slots were not checked: the attention cache does not hold the builds the open-PR cap counts \(an older Toolkit wrote it, or it had more builds than it keeps\)\. Run node/);
  // A lanes list its writer could not read names why.
  const unread = slotsCase(t, { prs: [21], builds: [] });
  cache.writeCache(unread.repository, { complete: true, net: [], lanes: null, lanesUnknown: 'CHILDREN_UNREADABLE' }, { home: unread.home, now: () => iso(NOW) });
  assert.match(JSON.stringify(unread.run().output), /does not hold the builds the open-PR cap counts \(the last pass could not read it\)/);
  // No lanes part ever written (the cloud sweep holds the parent): nothing is said, as the free-lane check says nothing.
  const none = fixture(t).controller().writeTranscript().desktop().net([]);
  none.deps.liveLanes = () => 9;
  none.github.addPr(21, { head: '1'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 3 * HOUR), branch: 'toolkit/task-21' });
  assert.equal(cache.readCache(none.repository, { home: none.home }).lanes_unknown, 'NOT_RECORDED');
  assert.doesNotMatch(JSON.stringify(none.run().output), /build slot|open-PR cap/);
});

test('S-6 the cache keeps a pick per build slot and the builds, and refuses a malformed builds list whole', t => {
  assert.equal(cache.LANE_PICKS, OPEN_PR_CAP, 'one pick per build slot (lanePicks)');
  const fx = fixture(t);
  const deps = { home: fx.home, now: () => iso(NOW) };
  const write = lanes => { cache.writeCache(fx.repository, { complete: true, net: [], lanes }, deps); const read = cache.readCache(fx.repository, deps); return [read.lanes, read.lanes_unknown]; };
  const base = { in_use: 1, picks: [], chores: { items: [], count: 0 } };
  assert.deepEqual(write({ ...base, builds: [{ issue: 30, pr: null }, { issue: 40, pr: 25, since: iso(NOW), fix: 26 }] })[0].builds, [{ issue: 30, pr: null, since: null, fix: null }, { issue: 40, pr: 25, since: iso(NOW), fix: 26 }]);
  // Two slices of one task at build are two builds (programme-jobs.cjs).
  assert.equal(write({ ...base, builds: [{ issue: 30, pr: null }, { issue: 30, pr: 5 }] })[0].builds.length, 2);
  assert.equal(write(base)[0].builds, null, 'no builds key reads as unknown, never none');
  for (const builds of [[{ issue: 30, pr: 0 }], [{ issue: 30 }], [{ issue: 30, pr: null }, { issue: 30, pr: 0 }], 'x', [{ issue: -1, pr: null }], [{ issue: 30, pr: null, since: 'soon' }], [{ issue: 30, pr: null, fix: 0 }]]) {
    assert.deepEqual(write({ ...base, builds }), [null, 'MALFORMED'], JSON.stringify(builds));
  }
});

test('S-7 assign and the cache count the same builds (programme-state.cjs buildTasks)', () => {
  const doc = (role, gateState, lifecycle, pr) => ({ gate: { role, state: gateState }, lifecycle, ...(pr ? { pr: { number: pr } } : {}) });
  const live = state.LIVE_GATE_STATES[0];
  const children = new Map([[5, doc('G1', live, 'BUILD', 50)], [3, doc('G1', live, 'BUILD')], [7, doc('G2', live, 'BUILD')], [8, doc('G1', live, 'DONE')], [9, doc('G0', live, 'PLAN')]]);
  assert.deepEqual(state.buildTasks(children), { builds: [{ issue: 3, pr: null, since: null, fix: null }, { issue: 5, pr: 50, since: null, fix: null }], skipped: [8] });
  const open = [50, 51].map(number => ({ number, state: 'OPEN', head_repo: 'o/r', author: 'someone', branch: `toolkit/x-${number}`, body: '', train: [] }));
  // The signed-in account opened both pull requests, so both count.
  const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
  assert.deepEqual(state.buildLoad({ open, builds: state.buildTasks(children).builds, blocked: [], repository: 'o/r', account: OwnAccount.of('someone') }), { count: 3, prs: [50, 51], builds: [3], others: [], waits: [], unread: null });
});

// INT-TK421-1759: the turn-end check leaves the work of a blocked task out as assign does, from the cached `blocked`
// list, and says so. Red on the parent: 4 of 9, with the blocked task's pull request and build counted.
test('S-10 the work of a blocked task takes no slot and is named; a cache without the list counts it', t => {
  const fx = slotsCase(t, { prs: [21, 22], builds: [{ issue: 30, pr: null }, { issue: 31, pr: null }] });
  fx.lanes.blocked = [{ issue: 12, pr: 22, on: [8] }, { issue: 31, pr: null, on: [8, 9] }];
  fx.net([]);
  assert.match(slotsOf(fx.run()), /Open task work: 2 of 9 \(1 PR #21, 1 build with no PR yet on #30; not counted while another task blocks it: PR #22 on #12, which waits for #8; the build on #31, which waits for #8, #9\); new builds may start\. 7 build slots free/);
  delete fx.lanes.blocked;
  fx.net([]);
  assert.match(slotsOf(fx.run()), /Open task work: 4 of 9/);
  const deps = { home: fx.home, now: () => iso(NOW) };
  const write = lanes => { cache.writeCache(fx.repository, { complete: true, net: [], lanes }, deps); return cache.readCache(fx.repository, deps).lanes; };
  const base = { in_use: 0, picks: [], chores: { items: [], count: 0 }, builds: [] };
  assert.deepEqual(write({ ...base, blocked: [{ issue: 12, pr: null, on: [8] }] }).blocked, [{ issue: 12, pr: null, on: [8] }]);
  assert.equal(write({ ...base, blocked: [{ issue: 12, pr: null, on: [] }] }), null, 'a malformed list refuses the lanes whole');
  // A controller write on one task keeps the list true: its own entry goes or comes, and a finished task blocks no other.
  write({ ...base, blocked: [{ issue: 12, pr: null, on: [8] }, { issue: 13, pr: null, on: [8, 9] }] });
  const after = (issue, patch) => { assert.equal(cache.patchLanes(fx.repository, issue, patch, deps), true); return cache.readCache(fx.repository, deps).lanes.blocked; };
  assert.deepEqual(after(8, { blocked: null, finished: true }), [{ issue: 13, pr: null, on: [9] }]);
  assert.deepEqual(after(7, { blocked: { issue: 7, pr: 70, on: [9] } }), [{ issue: 7, pr: 70, on: [9] }, { issue: 13, pr: null, on: [9] }]);
  assert.deepEqual(after(13, { blocked: null }), [{ issue: 7, pr: 70, on: [9] }]);
});

// G2 round 1 M1 (g2-1467-pr2011): once the cache held builds, the free-lane item (INT-TK421-1445, -1526) was
// left out even when the slot check named no pick, so a merge waiting only for the owner's card left lanes
// idle again. Red on 28318b1: P2 named no free lane. Since INT-TK1467-1 the owner-wait landing holds only #6,
// so under the cap the slot picks name the free lane's task (P1) and only a full cap leaves it to the free lane.
test('S-8 a merge waiting only for the owner keeps its free-lane pick when the slot check names none', t => {
  const LANES = 'Free lanes while a merge waits for the owner';
  const ownerWait = (fx, prs) => {
    // A RISKY ready pull request for #6: it waits only for the owner's merge card.
    fx.github.addPr(60, { head: 'c'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), files: ['repo/scripts/a.cjs'] });
    fx.github.addComment(60, { body: `Toolkit-G2: PASS ${'c'.repeat(40)} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
    return fx.run();
  };
  const picks = [{ issue: 6, pr: 60 }, ...PICKS.slice(1)];
  // P1: 3 of 9 in use; the landing holds only #6, so the slot picks start at #9 and the free lane's #9 is named once.
  const p1 = ownerWait(slotsCase(t, { prs: [21], builds: [{ issue: 30, pr: null }], picks }));
  assert.equal(p1.outcome, 'BLOCK', JSON.stringify(p1));
  assert.match(slotsOf(p1), /3 of 9 .*; 1 ready PR #60 \(task #6\) waits to land first, holding only its own task's next build\. 6 build slots free: fill from the lowest queue number that can start: #9, then #11, then #14, then #15, then #17 \(/);
  assert.equal(sectionOf(p1, LANES), '');
  assert.equal(p1.output.reason.match(/#9\b/g).length, 1, p1.output.reason);
  // P2: every build slot in use: no slot item, and the free lane still named.
  const p2 = ownerWait(slotsCase(t, { prs: [21, 22, 23, 24, 25, 26, 27, 28], builds: [], picks }));
  assert.equal(p2.outcome, 'BLOCK', JSON.stringify(p2));
  assert.equal(slotsOf(p2), '');
  assert.match(sectionOf(p2, LANES), /PR #60 waits only for the owner's merge card: start #9, the lowest queue number that can start/);
});

// PR 2011 G2 L3: the other side of S-8. A ready RISKY pull request waiting only for the owner's card, held on
// purpose at its head, holds no build slot, so the slot check names picks while the free-lane check also
// fires; the free lane's pick is one of the slot picks, so the task is named once. Red on a copy whose
// free-lane item is pushed whatever the slot check named: #9 is named twice.
test('S-9 a held owner-wait landing: the slot picks name the free lane\'s task once', t => {
  const fx = slotsCase(t, { prs: [21], builds: [{ issue: 30, pr: null }], picks: [{ issue: 6, pr: 60 }, ...PICKS.slice(1)] });
  fx.github.addPr(60, { head: 'c'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), files: ['repo/scripts/a.cjs'] });
  fx.github.addComment(60, { body: `Toolkit-G2: PASS ${'c'.repeat(40)} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  cache.writeCache(fx.repository, { complete: true, ownerSteps: [], agentUats: [], builders: [], waits: [], lanes: fx.lanes, heldLandings: [{ pr: 60, head: 'c'.repeat(40) }], net: [] }, { home: fx.home, now: () => iso(NOW) });
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(slotsOf(result), /3 of 9 .*6 build slots free: fill from the lowest queue number that can start: #9, then #11, then #14, then #15, then #17 \(/);
  assert.equal(sectionOf(result, 'Free lanes while a merge waits for the owner'), '');
  assert.equal(result.output.reason.match(/#9\b/g).length, 1, result.output.reason);
});

// #1546 row 161 (owner, 18 December 2026, INT-TK421-1768): governance setup goes first. A task the governance
// table filed for the controller has no queue number, so the pick order never reached it and SQAG's
// governance row waited. It now takes the next lane and build slot before any queue pick, and with every
// lane in use a plan, or a build with no pull request yet, gives its lane to it. Red on main: the slots named #6, #9,
// #11 only, and nothing was said with every lane in use.
const governanceOwes = (fx, who = 'your controller, task #41') => fx.net([]) && require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-parts.cjs'))
  .recordOwed({ userHome: fx.home, testOnly: true }, 'repo-id-owed', [{ label: '1.5 Branch protection and rulesets', who }], { repository: fx.repository, now: new Date(NOW - 2 * HOUR) });

test('red-first: S-gov-1 a task a governance row waits on takes the next build slot before any queue pick', t => {
  const fx = slotsCase(t, { prs: [21, 22, 23, 24, 25, 26], builds: [] });
  fx.lanes.working = [];
  governanceOwes(fx);
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  assert.match(slotsOf(result), /3 build slots free: #41 first, as governance waits on it \(it goes before any queue pick\), then fill from the lowest queue number that can start: #6, then #9 \(/);
  assert.equal(sectionOf(result, 'Governance work waits for a lane'), '', 'a lane is free, so nothing pauses');
  // At work already, or the chats at work not known: it is never named to start.
  for (const working of [[{ issue: 41, session: cache.gateSessionHash('g'), queue: null }], null]) {
    const busy = slotsCase(t, { prs: [21, 22, 23, 24, 25, 26], builds: [] });
    busy.lanes.working = working;
    governanceOwes(busy);
    assert.match(slotsOf(busy.run()), /fill from the lowest queue number that can start: #6, then #9, then #11 \(/, JSON.stringify(working));
  }
});

// #1808 row 218 (PR 2269 G2 L3): a lane is a pull request's cycle, so stopping a chat frees none. Red before: it said
// "pause #9's chat", whose lane stayed held, and nothing at all with no chat at work.
test('red-first: S-gov-2 with every lane in use, the freeing gate with the highest queue number is named to interrupt for the governance task', t => {
  const fx = slotsCase(t, { prs: [21, 22], builds: [] });
  fx.deps.liveLanes = () => 2;
  const chat = (issue, session, queue, frees) => ({ issue, session: cache.gateSessionHash(session), queue, ...(frees === undefined ? {} : { frees }) });
  // #11 has the highest number, but its lane is an open pull request's.
  fx.lanes.working = [chat(6, 'a', 3, 'main'), chat(9, 'b', 7, 'docs'), chat(11, 'c', 12, false)];
  governanceOwes(fx);
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const pause = sectionOf(result, 'Governance work waits for a lane');
  assert.match(pause, /^Governance work waits for a lane \(1\):\n- every lane is in use \(2 lanes in use, cap 2\) while governance waits on #41: interrupt #9's gate on slice docs, the one with the highest queue number \(7\) whose lane an interrupt frees, start #41's gate in its lane, and assign the interrupted gate again once #41's gate is done\n/);
  assert.match(pause, /stop its chat's turn \(it keeps its context; never archive or close it[^)]*\), then interrupt the gate, which is what frees its lane \(node "[^"]+programme\.cjs" interrupt --issue <n> --slice <name> --reason "governance goes first"\)/);
  assert.equal(slotsOf(result), '', 'no lane is free for a new start');
  const adviceFor = working => {
    const full = slotsCase(t, { prs: [21, 22], builds: [] });
    full.deps.liveLanes = () => 2;
    full.lanes.working = working;
    governanceOwes(full);
    return sectionOf(full.run(), 'Governance work waits for a lane');
  };
  // A freeing gate with no queue number here, or a chat an older cache says nothing more about: none is guessed.
  for (const working of [[chat(6, 'a', 3, 'main'), chat(9, 'b', null, 'main')], [chat(6, 'a', 3, 'main'), chat(9, 'b', 7)]]) {
    assert.match(adviceFor(working), /interrupt the plan, or build with no pull request yet, that has the highest queue number \(not every working gate's lane or queue number is known here, so show --queue names it\)/);
  }
  // Every lane is a pull request's, with chats at work on them or none: no pause is named, and what frees a lane is.
  for (const working of [[chat(6, 'a', 3, false), chat(9, 'b', null, false)], []]) {
    const none = adviceFor(working);
    assert.match(none, /\n- every lane is in use \(2 lanes in use, cap 2\) while governance waits on #41: no chat at work holds a plan or a build with no pull request yet, so no pause or interrupt of one frees a lane\. #41's gate starts once a pull request that holds a lane merges or closes, or the owner raises the cap \(toolkit governance, Live lanes\)\n/);
    assert.doesNotMatch(none, /#6|#9/);
  }
  // A task another open task blocks takes no lane (#1808 row 257), so interrupting its gate frees none.
  const held = slotsCase(t, { prs: [21, 22], builds: [] });
  held.deps.liveLanes = () => 2;
  Object.assign(held.lanes, { working: [chat(6, 'a', 3, 'main'), chat(9, 'b', 7, 'docs')], blocked: [{ issue: 9, pr: null, on: [50] }] });
  governanceOwes(held);
  assert.match(sectionOf(held.run(), 'Governance work waits for a lane'), /interrupt #6's gate on slice main/);
  // Lanes free under the cap: no lane is full, so nothing pauses.
  const free = slotsCase(t, { prs: [21, 22], builds: [] });
  free.lanes.working = fx.lanes.working;
  governanceOwes(free);
  assert.equal(sectionOf(free.run(), 'Governance work waits for a lane'), '');
});

// PR 2186 G2 L6: the task is closed, but the last governance table still names it.
test('red-first: S-gov-3 a task closed since the last governance table is no longer named first; one that cannot be read stays named', t => {
  const fx = slotsCase(t, { prs: [21, 22, 23, 24, 25, 26], builds: [] });
  fx.lanes.working = [];
  governanceOwes(fx, 'your controller, tasks #41 and #42');
  fx.github.addIssue(41, { state: 'closed' });
  fx.github.addIssue(42);
  assert.match(slotsOf(fx.run()), /#42 first, as governance waits on it \(it goes before any queue pick\), then /);
  // No lane pauses for a closed task either.
  const full = slotsCase(t, { prs: [21, 22], builds: [] });
  full.deps.liveLanes = () => 1;
  full.lanes.working = [{ issue: 6, session: cache.gateSessionHash('a'), queue: 3 }];
  governanceOwes(full);
  full.github.addIssue(41, { state: 'closed' });
  assert.equal(sectionOf(full.run(), 'Governance work waits for a lane'), '');
  const unread = slotsCase(t, { prs: [21, 22, 23, 24, 25, 26], builds: [] });
  unread.lanes.working = [];
  governanceOwes(unread);
  unread.github.addIssue(41, { state: 'closed' });
  unread.github.prerequisitesRefused = true;
  const result = unread.run();
  assert.match(slotsOf(result), /#41 first, as governance waits on it/, 'not read is never read as closed');
  assert.match(result.output.reason, /Not checked live: whether the tasks governance waits on are closed \(GitHub answered HTTP 502\)/);
});

// PR 2186 G2 L3: a paused lane was remembered nowhere, so nothing said to start it again.
test('red-first: S-gov-4 a paused lane is kept with its reason and named at turn end until it is resumed, and no second lane is paused for the same task', t => {
  const fx = slotsCase(t, { prs: [21, 22], builds: [] });
  fx.deps.liveLanes = () => 2;
  fx.lanes.working = [{ issue: 6, session: cache.gateSessionHash('a'), queue: 3, frees: 'main' }, { issue: 9, session: cache.gateSessionHash('b'), queue: 7, frees: 'main' }];
  governanceOwes(fx);
  fx.github.addIssue(41);
  const said = { out: '', err: '' };
  const run = (name, args, deps = {}) => {
    said.out = ''; said.err = '';
    return hook.pauseMain(name)(args, { cwd: fx.work, home: fx.home, nowMs: NOW - HOUR, pausedState: () => ({ state: 'ENABLED', repository_id: 'repo-id-owed', repository: fx.repository }),
      stdout: { write: text => { said.out += text; } }, stderr: { write: text => { said.err += text; } }, ...deps });
  };
  assert.match(sectionOf(fx.run(), 'Governance work waits for a lane'), /record the pause so each turn end names it until it is resumed \(node "[^"]+toolkit-owed-check-hook\.cjs" pause <issue> --for <governance task> --because "<reason>"\)/);
  // Nothing is saved without both tasks and a reason, or where governance is not on.
  for (const args of [[], ['9'], ['9', '--for', '41'], ['9', '--for', '9', '--because', 'x'], ['9', '--for', '41', '--because', ''], ['x', '--for', '41', '--because', 'y']]) {
    assert.equal(run('pause', args), 1, JSON.stringify(args));
    assert.match(said.err, /^Usage: toolkit-owed-check-hook\.cjs pause/);
  }
  assert.equal(run('pause', ['9', '--for', '41', '--because', 'governance goes first'], { pausedState: () => ({ state: 'DISABLED' }) }), 1);
  assert.match(said.err, /^Not saved: run this in a checkout of the governed repository/);
  assert.equal(run('pause', ['#9', '--for', '#41', '--because', 'governance goes first']), 0, said.err);
  assert.match(said.out, /^Saved: #9 is paused for #41 \(governance goes first\)\./);
  const named = fx.run();
  assert.equal(named.outcome, 'BLOCK');
  assert.match(sectionOf(named, 'Lanes paused for governance work'), /^Lanes paused for governance work \(1\):\n- #9 has been paused since 2026-11-23T11:00Z for #41 \(governance goes first\)\n/);
  assert.match(sectionOf(named, 'Lanes paused for governance work'), /assign each paused task's interrupted gate again under a new assignment, record it with the same chat, send each paused chat a message to carry on[^\n]* resume <issue>/);
  assert.equal(sectionOf(named, 'Governance work waits for a lane'), '', 'one lane is paused for it already');
  // Its governance task is done: a new stop says to resume it, and it stays until the resume is recorded.
  fx.github.issues.get(41).state = 'closed';
  const due = fx.run();
  assert.equal(due.outcome, 'BLOCK');
  assert.match(sectionOf(due, 'Lanes paused for governance work'), /: governance no longer waits on #41, so resume #9 now\n/);
  assert.equal(run('resume', ['7']), 1);
  assert.match(said.err, /no pause of #7 is on record here/);
  assert.equal(run('resume', ['9']), 0, said.err);
  assert.doesNotMatch(JSON.stringify(fx.run()), /Lanes paused for governance work/);
});
