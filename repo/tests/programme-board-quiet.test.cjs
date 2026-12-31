'use strict';

// The board's quiet times, stopped chats and lane counts (#1808 rows 193, 194, 258 and 259), through the status rule
// (programme-state.cjs taskBand, renderParentBlockBody) with the board facts.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { boardShapes } = require('./support/board-shapes.cjs');
const { withCycles } = require('./support/board-facts.cjs');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-02T17:00:00Z');
const SHA = 'a'.repeat(40);
const REPO = 'example.test/app';
const iso = ms => new Date(ms).toISOString();
const { shape, factsFor } = boardShapes(state, { at: T0, repository: REPO });
const bandOf = (task, options = {}) => { const read = state.taskBand(task.outcome, task.doc, factsFor(task, options)); return `${read.status} | ${read.reason}`; };

const PASSED = { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] };
const workedAt = (task, hours) => { task.doc.private = { ...task.doc.private, worked_at: iso(T0 - hours * HOUR) }; assert.deepEqual(state.validateChild(task.doc), []); return task; };
const checks = running => ({ state: running ? 'PENDING' : 'GREEN', at_head: SHA, required_total: 1, required_passed: running ? 0 : 1 });
const QUIET = '; quiet since 2026-12-02 20:00 SGT';
// #1808 row 259 (22 Dec 2026): a merge due for two days read the same as one due for a minute. A row that is not held, with no work
// for 3 hours says since when, whatever its next step.
test('red-first (#1808 row 259): a row with no work for 3 hours ends with "quiet since <time>", whatever its next step', () => {
  const open = (issue, extra = {}) => shape(issue, { pr: { number: issue * 10, state: 'OPEN', head: SHA }, ...extra });
  const cases = [
    ['a merge due', open(140, { review: PASSED }), {}, 'WAITING MERGE | Merge due: PR #1400'],
    ['a fix due', open(141, { review: PASSED }), { fixOwed: new Set([`1410:${SHA}`]) }, 'NEXT UP | Fix due: PR #1410 (its G2 PASS lists fixes)'],
    ['a review due', open(142), {}, 'NEXT UP | PR #1420 open: waits for its review'],
    ['a closed session', open(143, { gate: { role: 'G1', id: 'g1-143-a', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'closed', closedAt: T0 - 5 * HOUR } }), { journal: T0 - 6 * HOUR }, 'NEXT UP | G1 active, session closed'],
    ['a sign-off due from the controller', shape(144, { pr: { number: 1440, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 } }), {}, 'WORKING · IN PROGRESS | Sign-off due: Controller: close it'],
  ];
  for (const [what, task, options, reason] of cases) {
    assert.equal(bandOf(workedAt(task, 5), options), `${reason}${QUIET}`, what);
    assert.equal(bandOf(workedAt(task, 2), options), `${reason}`, `${what}, worked on 2 hours ago`);
  }
});

test('(#1808 row 271): a builder silent in the fix round after a PASS that lists fixes is raised like any idle gate, as the task\'s own job and as a slice', () => {
  const fixOwed = number => new Set([`${number}:${SHA}`]);
  const own = shape(145, { gate: { role: 'G1', id: 'g1-145-b', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open' }, pr: { number: 1450, state: 'OPEN', head: SHA }, review: PASSED });
  const raised = (hours, owed) => state.quietGate(own.outcome, own.doc, factsFor(own, { fixOwed: owed, journal: T0 - hours * HOUR }))?.role ?? null;
  assert.equal(raised(5, fixOwed(1450)), 'G1', 'silent for 5 hours');
  assert.equal(raised(2, fixOwed(1450)), null, 'it moved 2 hours ago');
  assert.equal(raised(5, null), null, 'nothing is left to fix: the merge is due, not the builder');
  assert.equal(sliced(230, OPEN, [{ name: 'answers', ago: 5 }], fixOwed(2300)).quiet, 'slice answers G1', 'a slice, beside the fix the first build owes');
  assert.equal(sliced(230, OPEN, [{ name: 'answers', ago: 1 }], fixOwed(2300)).quiet, null, 'a slice that moved an hour ago');
});

test('(#1808 row 259): a wait on the owner, a running check, a chat at work and a row of another status get no quiet time', () => {
  const open = (issue, extra = {}) => ({ number: issue * 10, state: 'OPEN', head: SHA, ...extra });
  const cases = [
    ['an owner UAT', shape(150, { pr: { number: 1500, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-150/RUN.md' } }), {}],
    ['a running check', shape(151, { pr: open(151, { checks: checks(true) }) }), {}],
    ['a chat at work', shape(152, { gate: { role: 'G1', id: 'g1-152-a', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'open' }, pr: open(152) }), { journal: T0 - HOUR }],
    ['NEXT UP with no pull request open', shape(153, { pr: { number: 1530, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }), {}],
    ['ON HOLD', shape(154, { lifecycle: 'HOLD' }), {}],
    ['BLOCKED', shape(155, { pr: open(155), blockers: ['task #999: its schema lands first'] }), {}],
  ];
  for (const [what, task, options] of cases) assert.doesNotMatch(bandOf(workedAt(task, 30), options), /quiet since/, what);
  const finished = shape(156, { pr: open(156, { checks: checks(false) }) });
  assert.match(bandOf(workedAt(finished, 5)), /quiet since/, 'a check that finished is no running one');
  const old = shape(157, { pr: open(157, { checks: { ...checks(true), at_head: 'b'.repeat(40) } }) });
  assert.match(bandOf(workedAt(old, 5)), /quiet since/, 'nor is one of an older head');
});

// #1808 row 258: a chat that stopped for a known reason is not quiet, and a usage limit is named as that. On 20 December 2026
// builders parked at a weekly limit read "quiet, controller to confirm" for days.
test('red-first (#1808 row 258): a chat that handed over, is parked, waits for the owner or stopped at a usage limit says so and is never called quiet', () => {
  const at = T0 - 7 * HOUR;
  const task = stopped => { const made = shape(160, { gate: { role: 'G1', id: 'g1-160-a', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'open' } });
    made.doc.private.gate_sessions = made.doc.private.gate_sessions.map(entry => ({ ...entry, session: 'local_00000000-0000-4000-8000-000000000160', stopped: { at: iso(at), ...stopped } }));
    assert.deepEqual(state.validateChild(made.doc), []);
    return workedAt(made, 9); };
  const says = (stopped, journal = at + 5 * MIN) => bandOf(task(stopped), { journal });
  const until = iso(T0 + 40 * HOUR);
  assert.equal(says({ why: 'limit', until }), 'WORKING · IN PROGRESS | G1 stopped at a usage limit since 2026-12-02 18:00 SGT, which resets 2026-12-04 17:00 SGT');
  assert.equal(says({ why: 'limit' }), 'WORKING · IN PROGRESS | G1 stopped at a usage limit since 2026-12-02 18:00 SGT');
  assert.equal(says({ why: 'returned' }), "WORKING · IN PROGRESS | G1 handed over, controller's step" + '; quiet since 2026-12-02 18:05 SGT');
  assert.equal(says({ why: 'owner' }), "WORKING · IN PROGRESS | G1 waits for the owner's answer");
  assert.equal(says({ why: 'parked' }), 'WORKING · IN PROGRESS | G1 parked, waits for its go-ahead');
  assert.match(says({ why: 'limit', until }, T0 - 4 * HOUR), /^WORKING · IN PROGRESS \| G1 quiet since 2026-12-02 21:00 SGT, controller to confirm$/, 'it went on after the stop, then went quiet');
  assert.match(says({ why: 'limit', until: iso(T0 - 4 * HOUR) }), /G1 quiet since/, 'a limit that reset over 3 hours ago explains nothing any more');
  assert.doesNotMatch(says({ why: 'limit', until: iso(T0 - 2 * HOUR) }), /quiet/);
  const chore = why => { const made = task({ why }); return state.controllerChore(made.outcome, made.doc, factsFor(made, { journal: at }))?.kind ?? null; };
  assert.deepEqual(['limit', 'returned', 'owner', 'parked'].map(chore), [null, 'returned', null, null], 'only a hand-over is the controller\'s step');
});

test('(#1808 row 258): the stop on a gate session is checked strictly, and "seen working" clears it', () => {
  const { doc } = shape(161, { gate: { role: 'G1', id: 'g1-161-a', state: 'ACTIVE', session: 'open' } });
  const withStop = (stopped, session = 'local_00000000-0000-4000-8000-000000000161') => ({ ...doc, private: { ...doc.private, gate_sessions: [{ ...doc.private.gate_sessions[0], session, stopped }] } });
  const good = { why: 'limit', at: iso(T0), until: iso(T0 + HOUR) };
  assert.deepEqual(state.validateChild(withStop(good)), []);
  for (const bad of [{ ...good, why: 'asleep' }, { why: 'limit' }, { ...good, at: 'today' }, { ...good, until: 'soon' }, { ...good, note: 'x' }, 'limit']) assert.ok(state.validateChild(withStop(bad)).some(error => error.startsWith('private.gate_sessions')), JSON.stringify(bad));
  assert.ok(state.validateChild(withStop(good, null)).length, 'a stop belongs to a known chat');
  const seen = state.recordGateSession(withStop(good), { assignment: 'g1-161-a', seen: true, readersReady: true, now: iso(T0) });
  assert.equal(seen.private.gate_sessions[0].stopped, undefined);
});

// #1808 rows 193 and 194 (INT-TK1808-14, -15): an IN PROGRESS row counts the lanes on its task as the lane cap does, and the
// page shows no cap; a task waiting on its landing reads WAITING MERGE and one on its sign-off IN PROGRESS, with what is due and no lane.
test('red-first (#1808 rows 193, 194): each IN PROGRESS row counts its lanes as the cap does, with what is due and no cap on the page', () => {
  const gate = (issue, role = 'G1') => ({ role, id: `${role.toLowerCase()}-${issue}-a`, state: 'ACTIVE', at: T0 - HOUR, session: 'open' });
  const open = issue => ({ number: issue * 10, state: 'OPEN', head: SHA });
  const tasks = [
    shape(170, { gate: gate(170, 'G0'), pr: open(170) }),
    shape(171, { gate: gate(171) }),
    shape(172, { pr: open(172), review: PASSED }),
    shape(173, { pr: { number: 1730, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 } }),
    shape(174, { pr: { number: 1740, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-174/RUN.md' } }),
    shape(175, { pr: open(175), blockers: ['task #171: its schema lands first'] }),
  ].map(task => workedAt(task, 1));
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: tasks.map(task => task.outcome) }), revision: 1 };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  const journals = new Map([170, 171].map(issue => [issue, new Map([[docs.get(issue).gate.assignment.id, iso(T0 - MIN)]])]));
  const facts = state.boardFacts(parent, docs, { now: T0, journals, owedMerged: new Map() });
  const body = state.renderParentBlockBody(parent, docs, new Map(), facts);
  const rows = body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim()).join(' | '));
  assert.deepEqual(rows, [
    '#170 | WORKING · IN PROGRESS · 1 lane | new plan - G0 / PR #1700 - waits for its review (no lane)',
    '#171 | WORKING · IN PROGRESS · 1 lane | new build - G1',
    '#172 | WAITING MERGE | PR #1720 - merge due',
    '#173 | WORKING · IN PROGRESS · 0 lanes | Progress: 2/2, Sign-off due: Controller: close it',
    '#174 | WORKING · IN PROGRESS · 0 lanes | Progress: 2/2, Sign-off due: Owner: UAT on PR #1740',
    '#175 | BLOCKED | Blocked: task #171: its schema lands first; PR #1750 open: waits for its review',
  ]);
  const shown = rows.reduce((sum, row) => sum + Number(/· (\d+) lanes?/.exec(row)?.[1] || 0), 0);
  assert.equal(shown, state.lanesInUse(parent, docs, facts), 'the page adds up to the count the cap is held to');
  assert.doesNotMatch(body, /\blane cap\b|\bcap \d|\bof \d+ lanes?\b/, 'the cap is never on the page');
});

// #1808 row 266 (22 Dec 2026): the owner counted 8 gates on a page whose rows counted 9 lanes, since a slice whose pull request
// waited to land was counted and not named. One that waits is named and says it holds none.
const board = tasks => {
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: tasks.map(task => task.outcome) }), revision: 1 };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  const live = doc => [doc.gate, ...(doc.private.jobs || []).map(job => job.gate)].map(gate => gate.assignment?.id).filter(Boolean);
  const journals = new Map(tasks.map(({ outcome, doc }) => [outcome.issue, new Map(live(doc).map(id => [id, iso(T0 - MIN)]))]));
  const facts = state.boardFacts(parent, docs, { now: T0, journals });
  const row = issue => state.renderParentBlockBody(parent, docs, new Map(), facts).split('\n').find(line => line.includes(`|#${issue}|`)).split('|').slice(3, 5).map(cell => cell.trim());
  return { row, inUse: state.lanesInUse(parent, docs, facts) };
};
const slices = (task, list) => {
  for (const [slice, role, gateState] of list) {
    const assignment = `${role.toLowerCase()}-${task.outcome.issue}-${slice}`;
    task.doc = state.recordGateSession(state.assignGate(task.doc, { slice, assignment, role, now: iso(T0 - HOUR) }), { assignment, host: 'claude-code' });
    task.doc.private.jobs.find(job => job.name === slice).gate.state = gateState;
  }
  assert.deepEqual(state.validateChild(task.doc), []);
  return task;
};

test('red-first (#1808 row 266): a row names every lane it counts, and beside them the pull request that waits, with its step', () => {
  const open = (issue, extra = {}) => ({ number: issue * 10, state: 'OPEN', head: SHA, ...extra });
  const live = [['answers', 'G1', 'ACTIVE'], ['stories', 'G1', 'ACTIVE']];
  const NOT = { state: 'NOT_PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'NOT_PASSED' }] };
  const waits = [
    [{ pr: open(180), review: PASSED }, 'merge due'],
    [{ pr: open(180), review: NOT }, 'G1 fix due'],
    [{ pr: open(180, { checks: { ...checks(false), state: 'RED', required_passed: 0 } }) }, 'G1 fix due, checks failed'],
    [{ pr: open(180, { checks: checks(true) }) }, 'checks running'],
    [{ pr: open(180) }, 'waits for its review'],
  ];
  for (const [options, step] of waits) {
    // The task's own job built that pull request: its review returned at the head and was read.
    const task = shape(180, { gate: { role: 'G2', id: 'g2-180-a', state: 'RETIRED', session: 'closed' }, ...options });
    task.doc.gate.returns = [{ return_id: 'g2-180-a-r1', assignment: 'g2-180-a', verdict: 'ACCEPT', at_head: SHA, consumed: true, epoch: 1 }];
    const { row, inUse } = board([slices(task, live)]);
    const [status, reason] = row(180);
    const held = step === 'checks running' ? 3 : 2;
    assert.equal(reason, `new build - G1 / new build - G1 / PR #1800 - ${step}${held === 3 ? '' : ' (no lane)'}`);
    assert.equal(status, `WORKING · IN PROGRESS · ${held} lanes`);
    assert.deepEqual([reason.split(' / ').filter(part => !part.endsWith('(no lane)')).length, inUse], [held, held], 'the lanes it names, the lanes it counts and the lanes in use are one number');
  }
  const returned = board([slices(shape(182), [['answers', 'G1', 'ACTIVE'], ['plan', 'G0', 'SUBMITTED']])]);
  assert.deepEqual(returned.row(182), ['WORKING · IN PROGRESS · 1 lane', "new build - G1; G0 returned, controller's step"], 'a returned plan holds none and says so');
});

// A task whose first build has a pull request of its own, with G1 slices beside it: { name, ago (hours since its last checkpoint),
// state, closed }.
function sliced(issue, shapeOf, slices, fixOwed = null) {
  const task = shape(issue, { gate: { role: 'G2', id: `g2-${issue}-a`, state: 'RETIRED', session: 'closed', at: T0 - 40 * HOUR, closedAt: T0 - 30 * HOUR }, ...shapeOf });
  task.doc.gate.returns = [{ return_id: `g2-${issue}-a-r1`, assignment: `g2-${issue}-a`, verdict: 'ACCEPT', at_head: SHA, consumed: true, epoch: 1 }];
  const times = new Map([[`g2-${issue}-a`, iso(T0 - 30 * HOUR)]]);
  for (const { name, ago, state: gate = 'ACTIVE', closed } of slices) {
    const id = `g1-${issue}-${name}`;
    task.doc = state.recordGateSession(state.assignGate(task.doc, { slice: name, assignment: id, role: 'G1', now: iso(T0 - 40 * HOUR) }), { assignment: id, host: 'claude-code' });
    if (closed) task.doc = state.recordGateSession(task.doc, { assignment: id, closed: true, now: iso(T0 - ago * HOUR) });
    task.doc.private.jobs.find(job => job.name === name).gate.state = gate;
    times.set(id, iso(T0 - ago * HOUR));
  }
  workedAt(task, 30);
  const facts = { ...factsFor(task, fixOwed ? { fixOwed } : {}), journals: new Map([[issue, times]]) };
  withCycles(state, facts, { outcomes: [task.outcome] }, new Map([[issue, task.doc]]));
  const band = state.taskBand(task.outcome, task.doc, facts);
  return { row: `${band.status} | ${band.reason}`, quiet: state.quietGate(task.outcome, task.doc, facts)?.role ?? null, lanes: facts.lanesOn(issue).length };
}
const OPEN = { pr: { number: 2300, state: 'OPEN', head: SHA }, review: PASSED };
const MERGED = { pr: { number: 2300, state: 'MERGED', head: SHA } };
const OWNER_TEST = { ...MERGED, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat/RUN.md' } };
const silent = hour => `G1 quiet since 2026-12-02 ${hour}:00 SGT, controller to confirm`;

// PR 2305 G2 M2: a slice silent for hours read "Merge due" for the pull request of the task's first build.
test('red-first (#1808 row 259): a slice gone quiet says so and is raised, whatever the task itself waits on', () => {
  const answers = { name: 'answers', ago: 5 };
  const cases = [
    ['a merge due', OPEN, '; slice main: Merge due: PR #2300', 1],
    ['the owner\'s test', OWNER_TEST, '; Owner: UAT on PR #2300 owed', 1],
    ['the agent\'s test', { ...MERGED, uat: { state: 'PENDING', at_head: SHA } }, '; Agent: UAT on PR #2300 owed', 1],
    ['nothing: every row is done', { ...MERGED, rows: { ticked: 2, total: 2 } }, '', 1],
  ];
  for (const [what, task, rest, lanes] of cases) {
    assert.deepEqual(sliced(230, task, [answers]), { row: `WORKING · IN PROGRESS | slice answers: ${silent(20)}${rest}`, quiet: 'slice answers G1', lanes }, what);
  }
  assert.equal(sliced(230, OPEN, [answers, { name: 'stories', ago: 1 }]).row, `WORKING · IN PROGRESS | slice stories: G1; slice answers: ${silent(20)}; slice main: Merge due: PR #2300`);
  assert.match(sliced(230, OPEN, [answers, { name: 'stories', ago: 5 }]).row, /slice answers: G1 quiet since .*; slice stories: G1 quiet since .*; slice main: Merge due: PR #2300$/);
});

test('red-first (#1808 row 266): a slice never takes the merge or the test of another build as its own step', () => {
  assert.equal(sliced(231, OPEN, [{ name: 'answers', ago: 5, closed: true }]).row, `WAITING MERGE | slice answers: G1 active, session closed (no lane); slice main: Merge due: PR #2300${QUIET}`);
  assert.equal(sliced(231, OWNER_TEST, [{ name: 'answers', ago: 5, closed: true }]).row, 'WORKING · IN PROGRESS | Sign-off due: Owner: UAT on PR #2300');
  const testing = { ...MERGED, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'STARTED', at_head: SHA, at: iso(T0 - HOUR), evidence: 'evidence/uat/RUN.md' } };
  assert.equal(sliced(231, testing, [{ name: 'answers', ago: 5, closed: true }]).row, 'WORKING · IN PROGRESS | slice answers: G1 active, session closed; Agent: UAT on PR #2300');
  const held = sliced(231, { ...OPEN, blockers: ['task #999: its schema lands first'] }, [{ name: 'answers', ago: 5 }]).row;
  assert.equal(held.match(/Merge due/g).length, 1, held);
});

// PR 2305 G2 M3.
test('red-first (#1808 row 259): a gate that waits for the owner\'s decision never gets a quiet time, at any age', () => {
  for (const ago of [2, 4, 5.5, 8, 30]) {
    const alone = shape(232, { gate: { role: 'G1', id: 'g1-232-a', state: 'WAITING_OWNER', at: T0 - 40 * HOUR, session: 'open' } });
    const read = bandOf(workedAt(alone, 35), { journal: T0 - ago * HOUR });
    assert.match(read, /Owner: decision/, `${ago} hours`);
    assert.doesNotMatch(read, /quiet/, `${ago} hours`);
    const { row } = sliced(232, OPEN, [{ name: 'answers', ago, state: 'WAITING_OWNER' }]);
    assert.match(row, /slice answers: .*Owner: decision/, row);
    assert.doesNotMatch(row, /quiet/, row);
  }
  const { row, quiet } = sliced(232, OPEN, [{ name: 'answers', ago: 8, state: 'WAITING_OWNER' }, { name: 'stories', ago: 8 }]);
  assert.match(row, /slice stories: G1 quiet since/, 'a silent builder beside it still shows');
  assert.equal(quiet, 'slice stories G1');
});

test('red-first (#1808 row 266): a blocked or held row whose pull request waits names it and holds no lane, so the page adds up to the lanes in use', () => {
  const open = issue => ({ number: issue * 10, state: 'OPEN', head: SHA });
  const { row, inUse } = board([
    shape(183, { pr: open(183), blockers: ['toolkit 9.9.9: the next release lands'] }),
    shape(184, { pr: open(184), review: PASSED, blockers: ['toolkit 9.9.9: the next release lands'] }),
    shape(185, { pr: open(185), lifecycle: 'HOLD' }),
    shape(186, { pr: open(186), blockers: ['task #183: its schema lands first'] }),
  ]);
  assert.deepEqual(row(183), ['BLOCKED', 'Blocked: toolkit 9.9.9: the next release lands; PR #1830 open: waits for its review']);
  assert.deepEqual(row(184), ['BLOCKED', 'Blocked: toolkit 9.9.9: the next release lands; Merge due: PR #1840']);
  assert.deepEqual(row(185), ['ON HOLD', 'On hold; PR #1850 open: waits for its review']);
  assert.deepEqual(row(186), ['BLOCKED', 'Blocked: task #183: its schema lands first; PR #1860 open: waits for its review']);
  assert.equal(inUse, 0);
});

test('red-first (#1808 row 266): a task never started says what it waits on, and only a BLOCKED row says "Blocked"', () => {
  const waiting = (issue, extra) => shape(issue, { lifecycle: 'PLANNED', ...extra });
  const gate = { role: 'G1', id: 'g1-193-a', state: 'ACTIVE', at: T0 - HOUR, session: 'open' };
  const { row } = board([
    waiting(190, { blockers: ['task #193: the refactor lands first'] }),
    waiting(191, { after: [193] }),
    waiting(192, { blockers: ['waits for the vendor', 'Laptop offline'] }),
    shape(193, { gate, blockers: ['pr #16: its schema lands first'] }),
    shape(194, { blockers: ['task #193: the refactor lands first'] }),
  ]);
  assert.deepEqual(row(190), ['BLOCKED', 'Not started, waits on task #193: the refactor lands first']);
  assert.deepEqual(row(191), ['BLOCKED', 'Not started, waits on #193']);
  assert.deepEqual(row(192), ['BLOCKED', 'Not started, waits for the vendor; Laptop offline']);
  assert.deepEqual(row(193), ['WORKING · IN PROGRESS · 1 lane', 'new build - G1; then waits on pr #16: its schema lands first']);
  assert.deepEqual(row(194), ['BLOCKED', 'Blocked: task #193: the refactor lands first']);
});
