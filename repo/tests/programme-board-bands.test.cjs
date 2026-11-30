'use strict';

// The board's NOW bands tell the truth: a task reads NOW · IN PROGRESS only while a gate session for
// it is live (or it owes only proof: AGENT UAT, CLOSE CHECK); any other started task reads NOW ·
// BLOCKED with what it waits on, and never goes back to QUEUED, which is kept for tasks never started.
// Fixtures are shaped like the 29 Nov 2026 board: #1546 (G2 interrupted, merged, rows 3 of 4) and
// #1256 (G1 still assigned after its session closed). Driven through the real reconcile pass.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const SHA = 'a'.repeat(40);
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-11-29T00:00:00Z');
const ROWS_3_OF_4 = '## DONE WHEN\n\n- [x] One\n- [x] Two\n- [x] Three\n- [ ] Four\n';
const BLOCKER_1256 = 'Waits on #1592 landing, then automation reruns setup on its own PC';
const BLOCKER_1546 = 'Row 3: automation follows main once its fresh setup has run (after #1592)';

// `tasks` are outcome fields plus `lifecycle` (default PLANNED) and `body` (the issue page).
function fixture(tasks) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = tasks.map(({ lifecycle: _lifecycle, body: _body, ...task }, i) => ({ label: `Task ${task.issue}`, class: 'COMMITTED', parent: 1, order: i + 1, ...task }));
  github.addIssue(1);
  for (const [i, outcome] of outcomes.entries()) github.addIssue(outcome.issue, { parent: 1, body: tasks[i].body || '' });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const [i, outcome] of outcomes.entries()) {
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = tasks[i].lifecycle || 'PLANNED';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const rows = () => github.issues.get(1).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim()));
  const row = n => rows().find(([issue]) => issue === `#${n}`);
  const parent = () => store.read('parent', 1).doc;
  return { github, store, pass, run: () => pass().run({ apply: true }), mutate, rows, row, parent, child: n => store.read('child', n).doc, time: ms => { now = ms; } };
}

// #1546 on 29 Nov 2026: G2 assigned then interrupted, its task PR merged, rows 3 of 4 ticked.
function shaped1546(f, n, blockers = []) {
  f.github.addPr(1579, { head: SHA, body: `Refs #${n}`, merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
  f.mutate(n, doc => ({ ...state.interruptGate(state.assignGate({ ...doc, pr: { ...doc.pr, number: 1579 } }, { assignment: `g2-${n}-refresh-line`, role: 'G2' }), { reason: 'session stopped' }), blockers }));
}

// #1256 on 29 Nov 2026: G1 still ASSIGNED, its gate session recorded closed (`session`: 'closed'),
// or open with its host recorded ('open'), or not launched yet ('unlaunched').
function shaped1256(f, n, { session = 'closed', blockers = [] } = {}) {
  const assignment = `g1-${n}-audit`;
  f.mutate(n, doc => {
    let next = state.assignGate(doc, { assignment, role: 'G1', now: new Date(epoch - 2 * HOUR).toISOString() });
    if (session !== 'unlaunched') next = state.recordGateSession(next, { assignment, host: 'claude-code' });
    if (session === 'closed') next = state.recordGateSession(next, { assignment, closed: true, now: new Date(epoch - HOUR).toISOString() });
    return { ...next, blockers };
  });
}

test('red-first: a #1546-shaped task (G2 interrupted, merged, rows 3 of 4, no blocker) reads NOW · BLOCKED with an Unrecorded wait, never the dead gate', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE', body: ROWS_3_OF_4 }]);
  shaped1546(f, 2);
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'NOW · BLOCKED', 'Progress: 3/4, Unrecorded: G2 interrupted']);
});

test('red-first: a #1546-shaped task with a stopgap blocker reads NOW · BLOCKED, never QUEUED', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE', body: ROWS_3_OF_4 }, { issue: 3 }]);
  shaped1546(f, 2, [BLOCKER_1546]);
  f.run();
  assert.deepEqual(f.rows(), [['#2', 'NOW · BLOCKED', `Progress: 3/4, Blocked: ${BLOCKER_1546}`], ['#3', 'QUEUED', '-']]);
});

test('red-first: a #1256-shaped task (G1 assigned, session closed, blocker listed) reads NOW · BLOCKED; the closed gate does not outrank the blocker', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  shaped1256(f, 2, { blockers: [BLOCKER_1256] });
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'NOW · BLOCKED', `Blocked: ${BLOCKER_1256}`]);
});

test('red-first: a #1256-shaped task with no blocker reads NOW · BLOCKED, Unrecorded: G1 assigned, session closed', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  shaped1256(f, 2);
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'NOW · BLOCKED', 'Unrecorded: G1 assigned, session closed']);
});

for (const session of ['open', 'unlaunched']) test(`a #1256-shaped task whose gate session is ${session} stays NOW · IN PROGRESS over its blocker`, () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  shaped1256(f, 2, { session, blockers: [BLOCKER_1256] });
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'NOW · IN PROGRESS', `G1, then Blocked: ${BLOCKER_1256}`]);
});

test('bands sort IN PROGRESS, AGENT UAT, CLOSE CHECK, BLOCKED, then QUEUED and COMPLETED; CURRENT lists only work in flight and counts the blocked row as a hold', () => {
  const MERGED = { merged: true, mergedAt: new Date(epoch - HOUR).toISOString() };
  const f = fixture([{ issue: 2, lifecycle: 'RETIRED' }, { issue: 3, lifecycle: 'DONE' }, { issue: 4 }, { issue: 5, lifecycle: 'ACTIVE', body: ROWS_3_OF_4 },
    { issue: 6, lifecycle: 'ACTIVE' }, { issue: 7, lifecycle: 'ACTIVE' }, { issue: 8, lifecycle: 'ACTIVE' }]);
  shaped1546(f, 5);
  f.github.addPr(66, { head: SHA, body: 'Refs #6', ...MERGED }); f.github.addPr(77, { head: SHA, body: 'Refs #7', ...MERGED });
  f.mutate(6, doc => ({ pr: { ...doc.pr, number: 66 } }));
  f.mutate(7, doc => ({ pr: { ...doc.pr, number: 77 }, uat: { state: 'PENDING', at_head: SHA } }));
  shaped1256(f, 8, { session: 'open' });
  f.run();
  assert.deepEqual(f.rows().map(([issue, status]) => `${issue} ${status}`),
    ['#8 NOW · IN PROGRESS', '#7 NOW · AGENT UAT', '#6 NOW · CLOSE CHECK', '#5 NOW · BLOCKED', '#4 QUEUED', '#3 COMPLETED'], 'a RETIRED row sits in the archive, after them');
  const body = f.github.issues.get(1).body;
  const current = body.split('**In progress**')[1].split('\n\n')[0];
  assert.deepEqual(current.trim().split('\n').map(line => line.split(' ')[1]), ['#8', '#7', '#6'], 'a NOW · BLOCKED row is not work in flight');
  assert.match(body, /Holds: 1 /, 'the NOW · BLOCKED row counts as a hold');
  assert.match(body, /Order: NOW · IN PROGRESS, NOW · AGENT UAT, NOW · CLOSE CHECK, NOW · BLOCKED, then QUEUED \(tasks not started\)/);
});

// The real board on 29 Nov 2026 held 21 never-started planned tasks whose PR history lists merged PRs that only mention them, so a merged PR alone does not start a task.
test('a started task never returns to QUEUED: a planned task with a ticked row or a gate reads NOW · BLOCKED; a merged PR in its history alone leaves it QUEUED', () => {
  const f = fixture([{ issue: 2, body: ROWS_3_OF_4 }, { issue: 3 }, { issue: 4 }, { issue: 5 }]);
  f.github.addPr(55, { head: SHA, body: 'Refs #5', merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
  f.mutate(5, doc => ({ prs: [{ number: 55, state: 'MERGED', merge_sha: SHA }] }));
  f.github.addPr(33, { head: SHA, body: 'Refs #3', merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
  f.mutate(3, doc => ({ pr: { ...doc.pr, number: 33 }, gate: { ...doc.gate, role: 'G1', state: 'INTERRUPTED' } }));
  f.run();
  assert.deepEqual(f.rows(), [['#2', 'NOW · BLOCKED', 'Progress: 3/4, Unrecorded: set back to planned'], ['#3', 'NOW · BLOCKED', 'Unrecorded: G1 interrupted'], ['#4', 'QUEUED', '-'], ['#5', 'QUEUED', '-']]);
});

// The closure matrix of the G0 plan (slice 1), one row per state: started, gate, session, blocker,
// PR or owed check, then the expected Status and Waiting on. Read straight from the stored document.
const MATRIX = [
  ['not started, ready', {}, 'QUEUED', '-'],
  ['not started, blocked', { blockers: ['Projects paused'] }, 'QUEUED', 'Blocked: Projects paused'],
  ['assigned, session open, blocker', { lifecycle: 'ACTIVE', gate: ['G1', 'ASSIGNED', 'open'], blockers: ['A key'] }, 'NOW · IN PROGRESS', 'G1, then Blocked: A key'],
  ['active, session not launched', { lifecycle: 'ACTIVE', gate: ['G2', 'ACTIVE', 'unlaunched'] }, 'NOW · IN PROGRESS', 'G2'],
  ['assigned, session closed, no blocker', { lifecycle: 'ACTIVE', gate: ['G1', 'ASSIGNED', 'closed'] }, 'NOW · BLOCKED', 'Unrecorded: G1 assigned, session closed'],
  ['assigned, no session entry (older assignment)', { lifecycle: 'ACTIVE', gate: ['G1', 'ASSIGNED', 'none'] }, 'NOW · IN PROGRESS', 'G1'],
  ['waiting on the owner, session open', { lifecycle: 'ACTIVE', gate: ['G0', 'WAITING_OWNER', 'open'] }, 'NOW · IN PROGRESS', 'Owner: decision'],
  ['waiting on the owner, session open, blocker', { lifecycle: 'ACTIVE', gate: ['G0', 'WAITING_OWNER', 'open'], blockers: ['A key'] }, 'NOW · BLOCKED', 'Owner: decision'],
  ['submitted, session open', { lifecycle: 'ACTIVE', gate: ['G2', 'SUBMITTED', 'open'] }, 'NOW · IN PROGRESS', 'G2'],
  ['submitted, session open, blocker', { lifecycle: 'ACTIVE', gate: ['G2', 'SUBMITTED', 'open'], blockers: ['A key'] }, 'NOW · BLOCKED', 'Blocked: A key'],
  ['interrupted, no blocker', { lifecycle: 'ACTIVE', gate: ['G2', 'INTERRUPTED', 'closed'] }, 'NOW · BLOCKED', 'Unrecorded: G2 interrupted'],
  ['interrupted, blocker', { lifecycle: 'ACTIVE', gate: ['G2', 'INTERRUPTED', 'closed'], blockers: ['A key'] }, 'NOW · BLOCKED', 'Blocked: A key'],
  ['retired gate, merged, agent owes UAT', { lifecycle: 'ACTIVE', gate: ['G2', 'RETIRED', 'closed'], pr: 'MERGED', uat: true }, 'NOW · AGENT UAT', 'Agent: UAT on PR #9, not started'],
  ['retired gate, merged, nothing owed', { lifecycle: 'ACTIVE', gate: ['G2', 'RETIRED', 'closed'], pr: 'MERGED' }, 'NOW · CLOSE CHECK', '-'],
  ['no gate, merged, blocker', { lifecycle: 'ACTIVE', pr: 'MERGED', blockers: ['A key'] }, 'NOW · BLOCKED', 'Blocked: A key'],
  ['retired gate, open PR with a G2 PASS at its head', { lifecycle: 'ACTIVE', gate: ['G2', 'RETIRED', 'closed'], pr: 'OPEN', pass: true }, 'NOW · BLOCKED', 'Unrecorded: merge due'],
  ['retired gate, open PR, no verdict', { lifecycle: 'ACTIVE', gate: ['G1', 'RETIRED', 'closed'], pr: 'OPEN' }, 'NOW · BLOCKED', 'Unrecorded: G1 retired'],
  ['held, no gate', { lifecycle: 'HOLD' }, 'NOW · BLOCKED', 'Unrecorded: no gate'],
  ['waiting on the owner, no gate (owed check due)', { lifecycle: 'WAITING_OWNER' }, 'NOW · IN PROGRESS', 'Owner: decision'],
  ['gate waiting on the owner, session closed (owed check due)', { lifecycle: 'ACTIVE', gate: ['G0', 'WAITING_OWNER', 'closed'] }, 'NOW · IN PROGRESS', 'Owner: decision'],
  ['no gate, open PR, agent owes UAT (owed check due)', { lifecycle: 'ACTIVE', pr: 'OPEN', uat: true }, 'NOW · IN PROGRESS', 'Agent: UAT on PR #9'],
  ['no gate, open PR, agent owes UAT, blocker', { lifecycle: 'ACTIVE', pr: 'OPEN', uat: true, blockers: ['A key'] }, 'NOW · BLOCKED', 'Blocked: A key'],
  ['done', { lifecycle: 'DONE' }, 'COMPLETED', '-'],
  ['retired', { lifecycle: 'RETIRED' }, 'RETIRED', '-'],
];

function matrixDoc(spec) {
  const outcome = { issue: 2, label: 'Task 2', class: 'COMMITTED', parent: 1, order: 1 };
  const doc = state.newChild({ repository: 'example.test/app', outcome });
  doc.lifecycle = spec.lifecycle || 'PLANNED';
  doc.blockers = spec.blockers || [];
  if (spec.gate) {
    const [role, gateState, session] = spec.gate;
    const assignment = `${role.toLowerCase()}-2-a`;
    doc.gate = { ...doc.gate, role, state: gateState, assignment: { id: assignment, role } };
    if (session !== 'none') {
      doc.private = { ...doc.private, gate_sessions: [{ assignment, role, at: new Date(epoch).toISOString(), host: session === 'unlaunched' ? null : 'claude-code', session: null, closed_at: session === 'closed' ? new Date(epoch).toISOString() : null }] };
    }
  }
  if (spec.pr) doc.pr = { ...doc.pr, number: 9, state: spec.pr, head: SHA };
  if (spec.pass) doc.review = { ...doc.review, state: 'PASSED', verdicts: [{ head: SHA, verdict: 'PASS' }] };
  if (spec.uat) doc.uat = { ...doc.uat, state: 'PENDING', at_head: SHA };
  return { outcome, doc };
}

for (const [name, spec, status, waiting] of MATRIX) test(`closure matrix: ${name} reads ${status} / ${waiting}`, () => {
  const { outcome, doc } = matrixDoc(spec);
  assert.equal(state.statusCell(outcome, doc), status);
  assert.equal(state.waitingCell(outcome, doc), waiting);
  // I1 and I3: QUEUED only while nothing has started, and a started open task is never QUEUED.
  if (!['COMPLETED', 'RETIRED'].includes(status)) assert.equal(status === 'QUEUED', !state.taskStarted(doc));
  // I2: in progress only with a live gate session, or a blocker-free owed check (an owner or agent step).
  if (status === 'NOW · IN PROGRESS') assert.ok(state.gateSessionLive(doc) || (!doc.blockers.length && /^(?:Owner|Agent): /.test(waiting)));
  // I5: a NOW · BLOCKED row always names a recorded wait or says it is unrecorded.
  if (status === 'NOW · BLOCKED') assert.match(waiting, /^(?:Owner: |Agent: |Blocked: |Unrecorded: )/);
  // I6: the same stored state always gives the same cell.
  assert.equal(state.statusCell(outcome, structuredClone(doc)), status);
});

test('red-first: the sweep raises TASK_IDLE for a #1256-shaped task (closed session, no blocker) after 7 quiet hours, and its next step records a blocker, never "planned"', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  shaped1256(f, 2);
  f.run();
  f.time(epoch + 7 * HOUR);
  const report = f.run();
  const idle = report.findings.filter(entry => entry.code === 'TASK_IDLE' && entry.issue === 2);
  assert.equal(idle.length, 1);
  assert.match(idle[0].detail, /^shown NOW · BLOCKED \(ACTIVE\) with no moving PR, no live gate session and no holder/);
  assert.match(state.FINDING_CODES.TASK_IDLE.next_action, /record what it waits on as a blocker/);
  for (const code of ['TASK_IDLE', 'TASK_MERGED_OPEN']) assert.doesNotMatch(state.FINDING_CODES[code].next_action, /planned|queued/i, `${code} never sends a started task back to the queue`);
});

test('the same task with its gate session still open raises no TASK_IDLE', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  shaped1256(f, 2, { session: 'open' });
  f.run();
  f.time(epoch + 7 * HOUR);
  assert.ok(!f.run().findings.some(entry => entry.code === 'TASK_IDLE'));
});
