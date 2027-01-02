'use strict';

// #2069 S2 (G0 plan g0-2069-1214, gap D): the turn-end owed check's start items in a turn the owner's own message
// did not open. The Claude desktop app may refuse session starts in such a turn, and a refused start then waits
// for the owner's next message (toolkit-claude-waiting-launches.cjs). On 12-13 Dec 2026 the controller chat's
// owed check asked for the same starts at every turn end ("start ... this turn"), so 5 of its 24 waiting refusals
// repeated a title that already waited. Now a start a waiting launch already covers is not owed, and a start item
// in a turn the owner did not open asks for one start_session call, never a retry before the owner's next message.
// Every test builds its own temp home, checkout, transcript, desktop files and fake GitHub
// (support/owed-check-fixture.cjs) and runs the hook's own check (repo/scripts/toolkit-owed-check-hook.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { SESSION, NOW, HOUR, iso, fixture, GREEN_RUN, sectionOf } = require('./support/owed-check-fixture.cjs');

const REGISTRY = require(path.join(__dirname, '..', 'contracts', 'controller-kernel', 'stack-registry-v3.json'));
const stack = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY));
const ROUTE = `Route: host-verified ${stack.routes.BUILDER.model}/xhigh pin=owner-claude/opus`;
const BUILDER = `Route: owner-claude BUILDER ${stack.routes.BUILDER.model}/high`;

const REFUSED_GO = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
const SLOTS = 'Free lanes to fill (read live from GitHub)';
const AGENT_UAT = 'Landed tasks whose agent UAT has not started';
const MOVED = 'Pull requests whose head moved past their G2 PASS, with no review running (read live from GitHub)';
const ONCE = /The app may refuse session starts in this turn \(it allows them in a turn the owner's own message opened and in a side-session event right after one\): call start_session once for each start named above; a refused one waits for the owner's next message \(the prompt hook lists it at the top of that turn, and this check stops asking for it\), so never call it again before then\./;
const HEAD = 'c'.repeat(40);
const PICKS = [{ issue: 6, pr: null }, { issue: 9, pr: null }, { issue: 11, pr: null }, { issue: 14, pr: null }];

// A turn opening as Claude Code writes it: the owner's own message, or the app's side-session event.
const opens = (fx, { owner, hoursAgo }) => {
  const index = fx.rows.length;
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index },
    ...(owner ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, turnOrigin: 'system' }), message: { role: 'user', content: owner ? 'K' : '<side-sessions-event>done</side-sessions-event>' } });
  return fx;
};
// A session start the app refused, with a gate brief.
const refuse = (fx, title, lines, hoursAgo) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: true, result: REFUSED_GO,
  input: { initiation: 'user_asked', title, prompt: [...lines, 'Do it.'].join('\n') } });
const said = result => [result.output?.reason, result.output?.systemMessage].filter(Boolean).join('\n');

// A controller chat whose latest turn opened `owner` (or not), with three free lanes in the pick order.
function slotsCase(t, { owner = false, then = fx => fx } = {}) {
  const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
  then(fx);
  opens(fx, { owner, hoursAgo: 0.5 }).writeTranscript().desktop();
  fx.lanes = { in_use: 6, picks: PICKS, chores: { items: [], count: 0 }, held: [], builds: [{ issue: 30, pr: null }] };
  fx.net([]);
  fx.deps.liveLanes = () => 9;
  fx.github.mainContexts = GREEN_RUN;
  for (const number of [21, 22, 23, 24, 25]) fx.github.addPr(number, { head: String(number % 10).repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 3 * HOUR), branch: `toolkit/task-${number}` });
  return fx;
}

test('#2069 S2 G0 1 and 4: a free lane whose start already waits is not asked for again', t => {
  // #6's G1 start was refused in an earlier turn the owner did not open, and still waits.
  const waits = fx => refuse(fx, 'G1 #6', ['Gate: G1', BUILDER, 'Assignment: g1-6-s1'], 2);
  const fx = slotsCase(t, { then: waits });
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result));
  const slots = sectionOf(result, SLOTS);
  assert.match(slots, /2 lanes free \(6 in use and 1 for a start that waits, cap 9\): fill in the order lanes are taken: #9, then #11 \(a task that waits or is a controller chore is skipped\); #6 already waits to start at the owner's next message\n/);
  assert.doesNotMatch(slots.split('\n')[1], /#14/, 'the waiting start keeps its lane');
  // With every free lane's start waiting, nothing is owed: the owner's line names them, and the next task in queue order,
  // to be parked (#1808 row 245).
  const all = slotsCase(t, { then: fx2 => ['G1 #6', 'G1 #9', 'G1 #11'].reduce((acc, title) => refuse(acc, title, ['Gate: G1', BUILDER, `Assignment: g1-${title.slice(4)}-s1`], 2), fx2) });
  const quiet = all.run();
  assert.equal(sectionOf(quiet, SLOTS), '');
  assert.equal(quiet.outcome, 'REMINDED', JSON.stringify(quiet));
  assert.match(quiet.output.systemMessage, /^4 sessions start on your next message: G1 #6; G1 #9; G1 #11; the next gate by queue number, #14$/);
  // Only a build's own start (G0 or G1) keeps a lane: a waiting agent UAT of #6 does not.
  const uat = slotsCase(t, { then: fx2 => refuse(fx2, 'Agent UAT #6', ['Agent UAT: #6', 'Assignment: uat-6'], 2) }).run();
  assert.match(sectionOf(uat, SLOTS), /fill in the order lanes are taken: #6, then #9, then #11 \(/);
});

test('#2069 S2 G0 2 and 3: a start item in a turn the owner did not open asks for one call; in the owner\'s turn it is unchanged', t => {
  const automated = slotsCase(t).run();
  const slots = sectionOf(automated, SLOTS);
  assert.match(slots, /Each free lane is owed work: start one gate per free lane, the named tasks/);
  assert.doesNotMatch(slots, /this turn/);
  assert.match(automated.output.reason, ONCE);
  const owner = slotsCase(t, { owner: true }).run();
  assert.match(sectionOf(owner, SLOTS), /Each free lane is owed work: start one gate per free lane this turn, the named tasks/);
  assert.doesNotMatch(owner.output.reason, ONCE);
});

// A landed task's agent UAT owed, in a turn opened by the owner or not, with an optional refused start for it.
function uatCase(t, { owner = false, then = fx => fx } = {}) {
  const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
  then(fx);
  opens(fx, { owner, hoursAgo: 0.5 }).writeTranscript().desktop();
  fx.agentUats = [{ issue: 34, at_head: HEAD, pr: 22 }];
  fx.net([]);
  return fx;
}

test('#2069 S2 G0 2 and 4: an agent UAT start refused earlier is not asked for again; one never tried is asked for once', t => {
  const tried = uatCase(t, { then: fx => refuse(fx, 'Agent UAT #34', [`Agent UAT: #34 at ${HEAD}`, 'Assignment: uat-34'], 2) }).run();
  assert.equal(sectionOf(tried, AGENT_UAT), '', said(tried));
  assert.equal(tried.outcome, 'REMINDED');
  assert.match(tried.output.systemMessage, /^Starts on your next message: Agent UAT #34$/);
  // A start for another head, or another task, does not cover it.
  const other = uatCase(t, { then: fx => refuse(fx, 'Agent UAT #34 old', [`Agent UAT: #34 at ${'d'.repeat(40)}`], 2) }).run();
  assert.match(sectionOf(other, AGENT_UAT), /- #34 at ccccccc \(PR #22\)/);
  const fresh = uatCase(t).run();
  assert.equal(fresh.outcome, 'BLOCK');
  assert.match(sectionOf(fresh, AGENT_UAT), /^Landed tasks whose agent UAT has not started \(1\):\n- #34 at ccccccc \(PR #22\)\nStart each now in its own lane/);
  assert.match(fresh.output.reason, ONCE);
  const owner = uatCase(t, { owner: true }).run();
  assert.equal(owner.outcome, 'BLOCK');
  assert.doesNotMatch(owner.output.reason, ONCE);
});

test('#2069 S2 G0 4: a delta review whose start waits is not asked for again', t => {
  const PASSED_AT = 'd'.repeat(40);
  const MOVED_TO = 'e'.repeat(40);
  const moved = (then = fx => fx) => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
    then(fx);
    opens(fx, { owner: false, hoursAgo: 0.5 }).writeTranscript().desktop();
    fx.net([]);
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addPr(21, { head: MOVED_TO, contexts: GREEN_RUN, createdAt: iso(NOW - 8 * HOUR), body: 'Refs #11' });
    fx.github.addComment(21, { body: `Toolkit-G2: PASS ${PASSED_AT} tier=RISKY\n${ROUTE}\nLows: 3\nMediums: 0`, association: 'OWNER', createdAt: iso(NOW - 6 * HOUR) });
    fx.github.intercept(call => {
      if (call.method !== 'GET') return undefined;
      if (call.path.endsWith(`/compare/${PASSED_AT}...${MOVED_TO}`)) return { status: 200, json: { status: 'ahead', total_commits: 1, commits: [{ sha: MOVED_TO, parents: [{ sha: PASSED_AT }] }] } };
      if (call.path.endsWith(`/commits/${MOVED_TO}`)) return { status: 200, json: { sha: MOVED_TO, files: [{ filename: 'repo/scripts/x.cjs', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }] } };
      return undefined;
    });
    return fx.run();
  };
  const named = moved();
  assert.match(sectionOf(named, MOVED), /- PR #21 moved from its G2 PASS/);
  assert.match(named.output.reason, ONCE);
  const waiting = moved(fx => refuse(fx, 'G2d PR 21', ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER'), 'Assignment: g2d-11-pr21'], 1));
  assert.equal(sectionOf(waiting, MOVED), '', said(waiting));
  // A G2 start refused before that PASS (an earlier round) covers nothing.
  const older = moved(fx => refuse(fx, 'G2 PR 21 round 1', ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER'), 'Assignment: g2-11-pr21'], 7));
  assert.match(sectionOf(older, MOVED), /- PR #21 moved from its G2 PASS/, said(older));
  // PR 2106 G2 M2: only a review covers it; a waiting fix-round build naming the PR does not.
  const build = moved(fx => refuse(fx, 'G1 fix PR 21', ['Gate: G1', BUILDER, 'Assignment: g1-11-pr21'], 1));
  assert.match(sectionOf(build, MOVED), /- PR #21 moved from its G2 PASS/, said(build));
  // PR 2106 G2d L5: nor does a waiting review of another pull request.
  const other = moved(fx => refuse(fx, 'G2 PR 22', ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER'), 'Assignment: g2-11-pr22'], 1));
  assert.match(sectionOf(other, MOVED), /- PR #21 moved from its G2 PASS/, said(other));
  // PR 2307 G2 M1, siblings: nor one of a merge train that links it as a member, nor a review of the task's other pull
  // request at work under an id that names none.
  const LINK = 'https://github.com/toolkit-test-fixture/owed/pull/21';
  const train = moved(fx => refuse(fx, 'G2 train', ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER'), 'Assignment: g2-11-train40', `Members: ${LINK}`], 1));
  assert.match(sectionOf(train, MOVED), /- PR #21 moved from its G2 PASS/, said(train));
  const beside = prs => moved(fx => {
    fx.builders = [{ issue: 11, pr: 21, builder: 'a'.repeat(32), at: iso(NOW - 9 * HOUR) }];
    fx.launch(51, { gate: 'G2', hoursAgo: 1, brief: `Assignment: g2-11-8\nJob: PR ${prs}` }).record(51, 'g2-11-8', { issue: 11 });
  });
  assert.match(sectionOf(beside(22), MOVED), /- PR #21 .*moved from its G2 PASS/);
  assert.equal(sectionOf(beside(21), MOVED), '');
});

// INT-TK2069-1 (owner, 14 Dec 2026, Q1 A): the line "Starts on your next message: ..." shows at every turn end
// while a start waits, whoever opened the turn, and asks for nothing. It replaces #2069 row 2's "only when the
// owner's message leaves a waiting launch unstarted".
test('#2069 S2 row 2 (INT-TK2069-1): the owner\'s line shows at every turn end while a start waits, and is no owner step', t => {
  const base = owner => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
    refuse(fx, 'G1 #6', ['Gate: G1', BUILDER, 'Assignment: g1-6-s1'], 2.5);
    return opens(fx, { owner, hoursAgo: 0.5 }).shell('git status', { hoursAgo: 0.4 }).writeTranscript().desktop().net([]);
  };
  const automated = base(false);
  assert.deepEqual(automated.run(), { outcome: 'REMINDED', output: { systemMessage: 'Starts on your next message: G1 #6' } }, 'a turn the owner did not open');
  assert.deepEqual(automated.run(), { outcome: 'REMINDED', output: { systemMessage: 'Starts on your next message: G1 #6' } }, 'again at the next turn end');
  // The owner's turn that left it unstarted stops once, and the turn end after that stop shows the line.
  const owner = base(true);
  const stop = owner.run();
  assert.equal(stop.outcome, 'BLOCK');
  assert.doesNotMatch(said(stop), /Waiting on you/);
  assert.deepEqual(owner.run(), { outcome: 'REMINDED', output: { systemMessage: 'Starts on your next message: G1 #6' } }, 'after the stop');
});

test('#2069 S2 G0 4: a ready line whose next gate\'s start waits is not named; one refused before the ready turn is', t => {
  const { writeSide, returnText, readyTurn, builderCli, builderDoc } = require('./support/owed-check-fixture.cjs');
  const ready = (then = fx => fx) => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 6 });
    fx.launch(1, { gate: 'G1', hoursAgo: 5, brief: 'Assignment: g1-11-a1' });
    then(fx);
    opens(fx, { owner: false, hoursAgo: 0.5 }).writeTranscript().net([]);
    fx.desktop({}, [builderDoc(1)]);
    writeSide(fx, readyTurn({ n: 1, text: returnText() }), { cli: builderCli(1) });
    return fx.run();
  };
  const READY = 'Ready for the next gate';
  const named = ready();
  assert.match(sectionOf(named, READY), /- PR #21 \(#11\) is ready for review at ccccccc; its review has not started/);
  assert.match(named.output.reason, ONCE);
  const reviewer = ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER')];
  const waiting = ready(fx => refuse(fx, 'G2 PR 21', [...reviewer, 'Assignment: g2-11-pr21'], 1));
  assert.equal(sectionOf(waiting, READY), '', said(waiting));
  assert.match(said(waiting), /Session starts waiting for the owner's next message \(1\): G2 PR 21\./);
  // A review start refused before the ready turn ended was for an older head: the line stays.
  const older = ready(fx => refuse(fx, 'G2 PR 21 old', [...reviewer, 'Assignment: g2-11-pr21'], 3));
  assert.match(sectionOf(older, READY), /- PR #21 \(#11\) is ready for review at ccccccc/, said(older));
  // PR 2106 G2 M2: a waiting review of another pull request of the same task does not cover it.
  const other = ready(fx => refuse(fx, 'G2 PR 22', [...reviewer, 'Assignment: g2-11-pr22'], 1));
  assert.match(sectionOf(other, READY), /- PR #21 \(#11\) is ready for review at ccccccc/, said(other));
  // PR 2106 G2d L5: nor does a waiting start of another gate that names the same pull request.
  const build = ready(fx => refuse(fx, 'G1 fix PR 21', ['Gate: G1', BUILDER, 'Assignment: g1-11-pr21'], 1));
  assert.match(sectionOf(build, READY), /- PR #21 \(#11\) is ready for review at ccccccc/, said(build));
});

// PR 2106 G2d L5: a G0's plan-ready line names no pull request, so only the gate and the task tell which waiting
// start covers it.
test('PR 2106 G2d L5: a plan-ready line is covered only by a waiting build of its own task', t => {
  const { writeSide, returnText, readyTurn, builderCli, builderDoc } = require('./support/owed-check-fixture.cjs');
  const planned = (then = fx => fx) => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 6 });
    fx.launch(1, { gate: 'G0', hoursAgo: 5, brief: 'Assignment: g0-11-a1' });
    then(fx);
    opens(fx, { owner: false, hoursAgo: 0.5 }).writeTranscript().net([]);
    fx.desktop({}, [builderDoc(1, { pr: null })]);
    writeSide(fx, readyTurn({ n: 1, text: returnText({ id: 'g0-r1', verdict: 'PLAN_READY', head: null }) }), { cli: builderCli(1) });
    return fx.run();
  };
  const section = result => sectionOf(result, 'Ready for the next gate');
  const NAMED = /- #11's plan is ready \(g0-r1\); its build has not started/;
  assert.match(section(planned()), NAMED);
  const waiting = planned(fx => refuse(fx, 'G1 #11', ['Gate: G1', BUILDER, 'Assignment: g1-11-s1'], 1));
  assert.equal(section(waiting), '', said(waiting));
  for (const [why, title, lines, hoursAgo] of [
    ['a waiting build of another task', 'G1 #12', ['Gate: G1', BUILDER, 'Assignment: g1-12-s1'], 1],
    ['another waiting plan of the same task', 'G0 #11', ['Gate: G0', BUILDER, 'Assignment: g0-11-a2'], 1],
    ['a build refused before the plan was ready', 'G1 #11 old', ['Gate: G1', BUILDER, 'Assignment: g1-11-s0'], 3],
  ]) {
    const result = planned(fx => refuse(fx, title, lines, hoursAgo));
    assert.match(section(result), NAMED, `${why}: ${said(result)}`);
  }
});

test('#2069: a gate session recorded on this computer for a refused start\'s assignment clears it at turn end', t => {
  const base = then => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
    refuse(fx, 'G1 #6 at aaaaaaa', ['Gate: G1', BUILDER, 'Assignment: g1-6-s1'], 2.5);
    then(fx);
    return opens(fx, { owner: false, hoursAgo: 0.5 }).shell('git status', { hoursAgo: 0.4 }).writeTranscript().desktop().net([]).run();
  };
  assert.deepEqual(base(fx => fx), { outcome: 'REMINDED', output: { systemMessage: 'Starts on your next message: G1 #6 at aaaaaaa' } }, 'nothing recorded');
  // Started elsewhere and recorded by gate-session after the refusal: nothing waits.
  assert.equal(base(fx => fx.record(7, 'g1-6-s1', { issue: 6 })).outcome, 'NOTHING_OWED');
  // A record for another assignment clears nothing.
  assert.match(said(base(fx => fx.record(7, 'g1-9-s1', { issue: 9 }))), /G1 #6 at aaaaaaa/);
});

// PR 2106 G2 M2: the free-lane pick and the unblocked tasks skip a task whose start already waits, and only that task.
test('#2069 S2 G0 4, #1808 row 479: a free lane\'s pick whose start waits moves to the next pick, and every waiting start takes one free lane', t => {
  const lane = (then, live = 3) => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
    then(fx);
    opens(fx, { owner: false, hoursAgo: 0.5 }).writeTranscript().desktop();
    fx.lanes = { in_use: 2, picks: [{ issue: 6, pr: 60 }, { issue: 9, pr: null }, { issue: 11, pr: null }], chores: { items: [], count: 0 }, held: [] };
    fx.net([]);
    fx.deps.liveLanes = () => live;
    fx.github.mainContexts = GREEN_RUN;
    fx.github.addPr(60, { head: HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - 2 * HOUR), files: ['repo/scripts/a.cjs'], body: `${ROUTE.replace('/xhigh pin=owner-claude/opus', '/high pin=owner-claude/BUILDER')}\nUAT: NOT_REQUIRED (internal)` });
    fx.github.addComment(60, { body: `Toolkit-G2: PASS ${HEAD} tier=RISKY\n${ROUTE}\nLows: 0\nMediums: 0`, association: 'OWNER' });
    const result = fx.run();
    return sectionOf(result, SLOTS) || sectionOf(result, 'Free lanes while a merge waits for the owner');
  };
  assert.match(lane(fx => fx), /1 lane free \(2 in use, cap 3\): fill in the order lanes are taken: #9 \(/);
  const nine = fx => refuse(fx, 'G1 #9', ['Gate: G1', BUILDER, 'Assignment: g1-9-s1'], 2), twelve = fx => refuse(fx, 'G1 #12', ['Gate: G1', BUILDER, 'Assignment: g1-12-s1'], 2);
  assert.match(lane(nine, 4), /1 lane free \(2 in use and 1 for a start that waits, cap 4\): fill in the order lanes are taken: #11 \(/);
  assert.match(lane(twelve, 4), /1 lane free \(2 in use and 1 for a start that waits, cap 4\): fill in the order lanes are taken: #9 \(/);
  // The one free lane is the waiting start's, whether or not its task is a pick.
  assert.equal(lane(nine), '');
  assert.equal(lane(twelve), '');
  // PR 2106 G2d L5: a waiting start that names no task covers none.
  assert.match(lane(fx => refuse(fx, 'Side job', ['Gate: none', 'Assignment: none'], 2)), /are taken: #9 \(/);
});

test('#2069 S2 G0 4: a task whose prerequisites cleared is not named while its start waits; a waiting start of another task does not hide it', t => {
  const freed = then => {
    const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
    then(fx);
    opens(fx, { owner: false, hoursAgo: 0.5 }).writeTranscript().desktop();
    fx.waits = [{ issue: 12, on: [{ kind: 'task', number: 30 }] }];
    fx.github.addIssue(30, { state: 'closed' });
    fx.net([]);
    return sectionOf(fx.run(), 'Tasks whose prerequisites cleared since the last sweep (read live from GitHub)');
  };
  assert.match(freed(fx => fx), /- #12: #30 closed/);
  assert.equal(freed(fx => refuse(fx, 'G1 #12', ['Gate: G1', BUILDER, 'Assignment: g1-12-s1'], 2)), '');
  assert.match(freed(fx => refuse(fx, 'G1 #13', ['Gate: G1', BUILDER, 'Assignment: g1-13-s1'], 2)), /- #12: #30 closed/);
  assert.match(freed(fx => refuse(fx, 'Side job', ['Gate: none', 'Assignment: none'], 2)), /- #12: #30 closed/, 'a waiting start that names no task');
});

// #1808 row 232: on 22 Dec 2026, right after PR 2268 landed, the turn end asked for starts denied a day before for a
// merged pull request and a closed task. Red on defe178.
const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [...]';
// An owner's turn that ended with a start denied two hours before still waiting.
const waitsFor = (t, title, lines, then = () => {}) => {
  const fx = opens(fixture(t).controller(), { owner: true, hoursAgo: 3 });
  fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo: 2, error: true, result: DENIED, input: { initiation: 'user_asked', title, prompt: [...lines, 'Do it.'].join('\n') } });
  then(fx.github);
  return opens(fx, { owner: true, hoursAgo: 0.5 }).shell('git status', { hoursAgo: 0.4 }).writeTranscript().desktop().net([]);
};
const REVIEW = ['Gate: G2', ROUTE.replace('host-verified', 'owner-claude REVIEWER')];
const MISSED = 'Owner turn ended without the waiting session starts';

test('red-first (#1808 row 232): a waiting start ends once its task is closed or its pull request is merged or closed, for every later reader', t => {
  const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
  const build = ['Gate: G1', BUILDER, 'Assignment: g1-2127-next'];
  const recheck = [...REVIEW, 'Assignment: g2-2068-pr2226-1'];
  const open = (github, number) => github.addPr(number, { head: HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - HOUR) });
  for (const [why, title, lines, then] of [
    ['a closed task', 'G1 #2127 rows 16-17 (parked)', build, github => github.addIssue(2127, { state: 'closed' })],
    ['a merged pull request', 'G2 recheck #2068 PR 2226 (parked)', recheck, github => { github.addIssue(2068); github.addPr(2226, { head: HEAD, state: 'MERGED', merged: true }); }],
    ['a closed pull request', 'G2 recheck #2068 PR 2226 (parked)', recheck, github => { github.addIssue(2068); github.addPr(2226, { head: HEAD, state: 'CLOSED' }); }],
    ['a pull request named in plain text', 'G2 recheck', [...REVIEW, 'Assignment: g2-2068-x (issue #2068, PR 2226)'], github => { github.addIssue(2068); github.addPr(2226, { head: HEAD, state: 'MERGED', merged: true }); }],
  ]) {
    const fx = waitsFor(t, title, lines, then);
    assert.equal(fx.run().outcome, 'NOTHING_OWED', why);
    // The pass after a stop, a turn end whose live read fails, the owner's next message and the list keep to it.
    fx.github.prerequisitesRefused = true;
    assert.equal(fx.run().outcome, 'NOTHING_OWED', `${why}: no second live read`);
    assert.equal(fx.run({ stop_hook_active: true }).output, null, `${why}: after a stop`);
    const given = { environment: { CLAUDE_CONFIG_DIR: fx.dir, CLAUDE_CODE_SESSION_ID: SESSION }, nowMs: NOW, home: fx.home, localAppData: fx.deps.localAppData };
    assert.equal(waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'p1', prompt: 'thanks', transcript_path: fx.transcript }, { ...given, governanceState: fx.deps.governanceState }), '', why);
    let out = '';
    waiting.main(['list'], { ...given, cwd: fx.work, stdout: { write: text => { out += text; } } });
    assert.equal(out, 'No waiting launches.\n', why);
  }
  // What still needs its start is asked for as before: open work, a build whose id names the merged pull request it
  // follows, and an agent UAT, which runs after both.
  for (const [why, title, lines, then] of [
    ['an open task', 'G1 #2127', build, github => github.addIssue(2127)],
    ['an open pull request', 'G2 PR 2226', recheck, github => { github.addIssue(2068); open(github, 2226); }],
    ['work GitHub does not know', 'G2 PR 2226', recheck, () => {}],
    ['a build after a merged pull request', 'G1 lows of PR 2226', ['Gate: G1', BUILDER, 'Assignment: g1-2068-pr2226-lows'], github => { github.addIssue(2068); github.addPr(2226, { head: HEAD, state: 'MERGED', merged: true }); }],
    ['an agent UAT', 'Agent UAT #34', [`Agent UAT: #34 at ${HEAD}`, 'Assignment: uat-34'], github => github.addIssue(34, { state: 'closed' })],
  ]) {
    const section = sectionOf(waitsFor(t, title, lines, then).run(), MISSED);
    assert.ok(section.includes(`- "${title}", denied by the app's safety check at `), `${why}: ${section}`);
  }
});

// PR 2292 G2 M1: builds A and B of one task were refused in one turn, only B was tried again and refused again, and once B
// started no reader named A. Red on da6a928.
test('red-first (PR 2292 G2 M1): a start refused beside another is named by every reader once the other one starts', t => {
  const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
  const fx = fixture(t).controller();
  const B = { title: 'G1 #7 B', prompt: `Gate: G1\n${BUILDER}\nAssignment: g1-7-b\nDo it.` };
  const start = (input, hoursAgo, result) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: Boolean(result), result: result || 'Started session "G1 #7 B" (session_id: local_00000000-0000-4000-9000-000000000071, name: g1-7-b). It runs on its own.', input: { initiation: 'user_asked', ...input } });
  opens(fx, { owner: true, hoursAgo: 4 });
  start({ title: 'G1 #7 A', prompt: `Gate: G1\n${BUILDER}\nAssignment: g1-7-a\nDo it.` }, 3.9, DENIED);
  start(B, 3.8, DENIED);
  opens(fx, { owner: true, hoursAgo: 3 });
  start(B, 2.9, DENIED);
  opens(fx, { owner: true, hoursAgo: 0.5 });
  start(B, 0.4);
  fx.writeTranscript().desktop().net([]);
  fx.github.addIssue(7);
  const section = sectionOf(fx.run(), MISSED);
  assert.ok(section.includes('- "G1 #7 A", denied by the app\'s safety check at '), section);
  assert.ok(!section.includes('G1 #7 B'), section);
  const given = { environment: { CLAUDE_CONFIG_DIR: fx.dir, CLAUDE_CODE_SESSION_ID: SESSION }, nowMs: NOW, home: fx.home, localAppData: fx.deps.localAppData };
  let out = '';
  waiting.main(['list'], { ...given, cwd: fx.work, stdout: { write: text => { out += text; } } });
  assert.match(out, /- G1 #7 A \(denied/, 'list');
  assert.doesNotMatch(out, /- G1 #7 B /, 'list');
  // The owner's next message, on time and with no room for the full read.
  fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW - 0.3 * HOUR), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } });
  fx.writeTranscript();
  for (const room of [true, false]) {
    const context = waiting.promptContext({ cwd: fx.work, session_id: SESSION, prompt_id: 'p1', prompt: 'thanks', transcript_path: fx.transcript }, { ...given, governanceState: fx.deps.governanceState, room });
    assert.match(context, /Start it first, before any other tool call, each with its same title and brief: G1 #7 A\./, `room ${room}`);
  }
});

// PR 2292 G2 L2: a build whose task closed stayed ended when the task opened again, and nothing asked for it.
test('red-first (#1808 row 247): a waiting start comes back when its task or pull request opens again, and stays ended while that cannot be read', t => {
  for (const [title, lines, close, reopen] of [
    ['G1 #2127', ['Gate: G1', BUILDER, 'Assignment: g1-2127-next'], github => github.addIssue(2127, { state: 'closed' }), github => github.addIssue(2127)],
    ['G2 PR 2226', [...REVIEW, 'Assignment: g2-2068-pr2226-1'], github => { github.addIssue(2068); github.addPr(2226, { head: HEAD, state: 'CLOSED' }); }, github => github.addPr(2226, { head: HEAD, contexts: GREEN_RUN, createdAt: iso(NOW - HOUR) })],
  ]) {
    const fx = waitsFor(t, title, lines, close);
    assert.equal(fx.run().outcome, 'NOTHING_OWED', title);
    reopen(fx.github);
    fx.github.prerequisitesRefused = true;
    assert.equal(fx.run().outcome, 'NOTHING_OWED', `${title}: not read`);
    fx.github.prerequisitesRefused = false;
    assert.ok(sectionOf(fx.run(), MISSED).includes(`- "${title}", denied by the app's safety check at `), title);
  }
});

// PR 2292 G2 L5: two orders that dropped a waiting start in silence. Each start: [title, assignment line, extra, turn, refused].
test('red-first (#1808 row 253): a build started again under its own id, or a fix round named on its Job line, ends no other waiting build', t => {
  const waits = starts => {
    const fx = fixture(t).controller();
    let turn = 0;
    starts.forEach(([title, id, extra, at, refused], index) => {
      if (at !== turn) opens(fx, { owner: true, hoursAgo: 6 - at });
      turn = at;
      fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo: 5.9 - at - index / 100, error: refused, result: refused ? DENIED : `Started session "${title}" (session_id: local_00000000-0000-4000-9000-00000000008${index}, name: g-${index}). It runs on its own.`,
        input: { initiation: 'user_asked', title, prompt: `Gate: G1\n${BUILDER}\nAssignment: ${id}\n${extra}\nDo it.` } });
    });
    opens(fx, { owner: true, hoursAgo: 0.5 }).writeTranscript().desktop().net([]);
    fx.github.addIssue(7);
    return [...sectionOf(fx.run(), MISSED).matchAll(/^- "([^"]+)", denied/gm)].map(match => match[1]);
  };
  const A = ['G1 #7 A', 'g1-7-a', '', 1, true];
  // B, first tried beside A, went through and was started again later.
  assert.deepEqual(waits([A, ['G1 #7 B', 'g1-7-b', '', 1, true], ['G1 #7 B', 'g1-7-b', '', 2, false], ['G1 #7 B again', 'g1-7-b', '', 3, false]]), ['G1 #7 A']);
  assert.deepEqual(waits([A, ['G1 #7 B', 'g1-7-b', '', 1, false], ['G1 #7 B', 'g1-7-b', '', 3, false]]), ['G1 #7 A']);
  // A fix round of an open pull request, named only on its Job line.
  assert.deepEqual(waits([A, ['G1 #7 fixes', 'g1-7-fix', 'Job: PR 21 fix round', 2, false]]), ['G1 #7 A']);
  // A newer build of the task still ends an older start (row 232).
  assert.deepEqual(waits([A, ['G1 #7 C', 'g1-7-c', '', 2, false]]), []);
});

test('red-first (#1808 row 254): a review started for one build never ends the waiting review of another', t => {
  const fx = fixture(t).controller();
  opens(fx, { owner: true, hoursAgo: 4 });
  const start = (title, id, by, hoursAgo, refused) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: refused, result: refused ? DENIED : 'Started session "x" (session_id: local_00000000-0000-4000-9000-000000000091, name: x). It runs on its own.', input: { initiation: 'user_asked', title, prompt: [...REVIEW, `Assignment: ${id}`, `Task: #7 (owner/repo), built by ${by}.`].join('\n') } });
  start('Review A', 'g2-7-1', 'g1-7-a', 3.9, true);
  opens(fx, { owner: true, hoursAgo: 3 });
  start('Review B', 'g2-7-2', 'g1-7-b', 2.9, false);
  opens(fx, { owner: true, hoursAgo: 0.5 }).writeTranscript().desktop().net([]);
  assert.match(sectionOf(fx.run(), MISSED), /- "Review A", denied by/);
});

test('red-first (PR 2307 G2 M1, siblings): a merge train\'s review started later never ends a build\'s waiting review', t => {
  const fx = fixture(t).controller();
  opens(fx, { owner: true, hoursAgo: 4 });
  const start = (title, id, task, hoursAgo, refused) => fx.call({ name: 'mcp__ccd_session__start_session', hoursAgo, error: refused, result: refused ? DENIED : 'Started session "x" (session_id: local_00000000-0000-4000-9000-000000000091, name: x). It runs on its own.', input: { initiation: 'user_asked', title, prompt: [...REVIEW, `Assignment: ${id}`, task].join('\n') } });
  start('Review A', 'g2-7-1', 'Task: #7 (owner/repo).', 3.9, true);
  opens(fx, { owner: true, hoursAgo: 3 });
  start('Train', 'g2-7-2', 'Task: #7 (owner/repo) merge train PR 40 (members PR 32 and PR 34).', 2.9, false);
  opens(fx, { owner: true, hoursAgo: 0.5 }).writeTranscript().desktop().net([]);
  assert.match(sectionOf(fx.run(), MISSED), /- "Review A", denied by/);
});

test('red-first (#1808 row 232): a start whose work could not be read keeps waiting, and the turn end says so', t => {
  const fx = waitsFor(t, 'G1 #2127', ['Gate: G1', BUILDER, 'Assignment: g1-2127-next'], github => { github.addIssue(2127, { state: 'closed' }); github.prerequisitesRefused = true; });
  const result = fx.run();
  assert.match(sectionOf(result, MISSED), /- "G1 #2127", denied by/);
  assert.match(result.output.reason, /Not checked live: whether the work the waiting session starts are for is still open \(GitHub answered HTTP 502\)/);
});

// PR 2106 G2 M1: 193 of 473 waiting refusals on the owner's computer since 1 Dec 2026 carried a note after the
// assignment id ("g1-6-s1 (issue #6, round 2)"); the gate-session record holds the id alone.
test('PR 2106 G2 M1: a gate session recorded for the id clears a refusal whose Assignment line carries a note', t => {
  const fx = opens(fixture(t).controller(), { owner: false, hoursAgo: 3 });
  refuse(fx, 'G1 #6 at aaaaaaa', ['Gate: G1', BUILDER, 'Assignment: `g1-6-s1` (issue #6, round 2)'], 2.5);
  fx.record(7, 'g1-6-s1', { issue: 6 });
  const run = opens(fx, { owner: false, hoursAgo: 0.5 }).shell('git status', { hoursAgo: 0.4 }).writeTranscript().desktop().net([]).run();
  assert.equal(run.outcome, 'NOTHING_OWED', JSON.stringify(run));
});
