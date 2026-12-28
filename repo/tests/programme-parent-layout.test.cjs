'use strict';

// The parent page's locked layout: a slim CURRENT, a graph of Task | Child # | Status | Waiting on |
// Last Updated with the latest ten COMPLETED rows on the page and the rest behind one link line, a one-line
// AGENT CONTEXT, and a run-checked page budget (BODY_OVER_BUDGET). Statuses follow the status rule
// (INT-TK421-1507, -1516) with the board facts: a gate is at work only while its session checkpointed
// inside its window.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { renderScaleFixture } = require('./support/programme-render-scale.cjs');
const { boardFactsOf } = require('./support/board-facts.cjs');

const HEADER = '| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |';
const cellsOf = row => row.slice(1, -1).split(/(?<!\\)\|/);
const rowsOf = text => text.split('\n').filter(line => line.startsWith('|') && /^#\d+$/.test(cellsOf(line)[1] || ''));
// Agent UAT first: an owed UAT is the owner's step only once the agent's UAT passed at its head.
const agentPassed = child => { child.private = { ...child.private, agent_uat: { state: 'PASSED', at_head: child.uat.at_head, evidence: 'evidence/agent-uat/REPORT.md' } }; };
// renderScaleFixture's clock. The board facts give every live-state gate a checkpoint at `checkpoint`
// (default: now, so its session is at work; null: no checkpoint; an older time: quiet since then).
const NOW = '2026-11-08T00:00:00Z';
const DAYS_AGO = '2026-11-06T00:00:00Z';
const factsOf = (parent, children, checkpoint) => boardFactsOf(state, parent, children, { now: NOW, checkpoint });
const graphOf = (f, checkpoint) => state.renderParentBlockBody(f.parent, f.children, f.issues, factsOf(f.parent, f.children, checkpoint));
const currentOf = (f, checkpoint) => state.renderCurrentBlockBody(f.parent, f.children, f.issues, f.now, null, factsOf(f.parent, f.children, checkpoint));
const READABLE = 'pr #1098: the schema change lands first';

test('graph columns: the task name, its child number, one status, what it waits on and the update time; PRs stay on the task page', () => {
  const f = renderScaleFixture(state);
  const graph = graphOf(f);
  assert.ok(graph.split('\n').includes(HEADER), graph.slice(0, 600));
  assert.doesNotMatch(graph, /Task Description|OPTIONAL|LATER|WORKING · QUEUED|\| PRs? /);
  const rows = rowsOf(graph);
  assert.equal(rows.length, 72);
  for (const row of rows) {
    const cells = cellsOf(row);
    assert.equal(cells.length, 6, row);
    const issue = Number(/^#(\d+)$/.exec(cells[1])[1]);
    const child = f.children.get(issue);
    const status = child.lifecycle === 'DONE' ? 'COMPLETED' : child.lifecycle === 'RETIRED' ? 'RETIRED'
      : child.lifecycle === 'ACTIVE' ? 'NEXT UP' : 'QUEUED';
    assert.equal(cells[2], status, row);
    assert.match(cells[0], /^Programme task \d+/, 'the Task cell is the name alone; the number has its own column');
    for (const pr of [child.pr, ...child.prs]) assert.ok(!row.includes(`#${pr.number}`), `${row} names no PR`);
  }
});

test('Waiting on names the owner ask, the reason a started task waits, a readable blocker or the gate at work, and nothing for queued or finished rows', () => {
  const f = renderScaleFixture(state);
  const at = issue => cellsOf(rowsOf(graphOf(f)).find(row => cellsOf(row)[1] === `#${issue}`))[3];
  const set = (issue, change) => { const child = f.children.get(issue); change(child); };
  set(500, child => { child.lifecycle = 'WAITING_OWNER'; });
  set(501, child => { child.gate.role = 'G2'; Object.assign(child.pr, { number: 2005, state: 'OPEN', head: 'c'.repeat(40) }); Object.assign(child.uat, { state: 'PENDING', at_head: 'c'.repeat(40) }); agentPassed(child); });
  set(502, child => { child.blockers = ['waits for PR 1098']; });
  set(503, child => { Object.assign(child.gate, { role: 'G1', state: 'ACTIVE', assignment: { id: 'a-503-g1', role: 'G1' } }); });
  set(504, child => { child.blockers = [READABLE]; });
  assert.equal(at(500), 'Owner: decision');
  assert.equal(at(501), 'Owner: UAT on PR #2005 owed');
  assert.equal(at(502), 'Note: waits for PR 1098 (replace with a readable blocker)');
  assert.equal(at(503), 'new build - G1');
  assert.equal(at(504), `Blocked: ${READABLE}`);
  assert.equal(at(505), 'Nobody on it');
  assert.equal(at(510), '-', 'a queued task waits on nobody');
  assert.equal(at(520), '-', 'a finished task waits on nobody');
});

test('a gate at work is the current step and a UAT still owed shows after it; once nobody is on the gate, the owed UAT is what the task waits on', () => {
  const f = renderScaleFixture(state);
  const board = (issue, checkpoint) => { const cells = cellsOf(rowsOf(graphOf(f, checkpoint)).find(line => cellsOf(line)[1] === `#${issue}`)); return `${cells[2]} | ${cells[3]}`; };
  const child = f.children.get(504);
  Object.assign(child.pr, { number: 2017, state: 'MERGED', head: 'c'.repeat(40) });
  Object.assign(child.uat, { state: 'PENDING', at_head: 'c'.repeat(40) });
  agentPassed(child);
  Object.assign(child.gate, { role: 'G1', state: 'ACTIVE', assignment: { id: 'a-504-g1', role: 'G1' } });
  assert.equal(board(504), 'WORKING · IN PROGRESS · 1 lane | new build - G1; then Owner: UAT on PR #2017');
  assert.match(currentOf(f), /^- #504 [^\n]* · new build - G1; then Owner: UAT on PR #2017$/m, 'CURRENT names no merged PR beside the new work');
  child.gate.state = 'ASSIGNED';
  assert.equal(board(504), 'WORKING · IN PROGRESS · 1 lane | new build - G1; then Owner: UAT on PR #2017', 'an assigned gate that checkpointed is at work too');
  assert.equal(board(504, DAYS_AGO), 'WORKING · IN PROGRESS · 1 lane | Sign-off due: Owner: UAT on PR #2017', 'a gate quiet for two days is nobody at work: merged, only the owner\'s UAT is left; its open gate still holds its lane');
  for (const idle of ['SUBMITTED', 'INTERRUPTED', 'RETIRED']) {
    child.gate.state = idle;
    assert.equal(board(504, null), 'WORKING · IN PROGRESS · 0 lanes | Sign-off due: Owner: UAT on PR #2017', `a ${idle} gate with no checkpoint is the close's to tidy`);
    assert.match(currentOf(f, null), /^- #504 [^\n]* · Sign-off due: Owner: UAT on PR #2017$/m, 'CURRENT lists it as the graph does');
  }
  child.gate.state = 'ACTIVE';
  child.blockers = ['waits for PR 1098'];
  // The owner's UAT waits on that note, so it is not theirs yet (#1467 row 30): the note follows the gate.
  assert.equal(board(504), 'WORKING · IN PROGRESS · 1 lane | new build - G1; then waits for PR 1098', 'a gate at work outranks a note');
  child.blockers = [];
  child.gate.state = 'WAITING_OWNER';
  assert.equal(board(504, null), 'BLOCKED | Owner: decision');
});

test('a task waiting on the owner with a UAT still owed awaits that sign-off; a gate waiting on the owner is a decision, in progress only during its hand-off', () => {
  const f = renderScaleFixture(state);
  const board = (issue, checkpoint) => { const cells = cellsOf(rowsOf(graphOf(f, checkpoint)).find(line => cellsOf(line)[1] === `#${issue}`)); return `${cells[2]} | ${cells[3]}`; };
  const child = f.children.get(504);
  child.lifecycle = 'WAITING_OWNER';
  Object.assign(child.pr, { number: 2017, state: 'MERGED', head: 'c'.repeat(40) });
  Object.assign(child.uat, { state: 'PENDING', at_head: 'c'.repeat(40) });
  agentPassed(child);
  assert.equal(board(504), 'WORKING · IN PROGRESS · 0 lanes | Sign-off due: Owner: UAT on PR #2017');
  assert.match(currentOf(f), /^- #504 [^\n]* · Sign-off due: Owner: UAT on PR #2017$/m);
  Object.assign(child.gate, { role: 'G2', state: 'WAITING_OWNER', assignment: { id: 'a-504-g2', role: 'G2' } });
  assert.equal(board(504, null), 'BLOCKED | Owner: decision', 'the gate asked the owner something');
  assert.equal(board(504), 'WORKING · IN PROGRESS · 0 lanes | G2, then Owner: decision', 'just returned, its session open');
  assert.match(currentOf(f), /^- #504 [^\n]* · G2, then Owner: decision$/m, 'CURRENT names no merged PR beside the new work');
});

// A small programme for the owner-step cases: one outcome per child, all committed and in order.
function ownerFixture(changes) {
  const outcomes = Object.keys(changes).map((issue, i) => ({ issue: Number(issue), class: 'COMMITTED', parent: 7, order: i + 1 }));
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const children = new Map(outcomes.map(outcome => {
    const child = { ...state.newChild({ repository: 'acme/app', outcome }), lifecycle: 'ACTIVE' };
    changes[outcome.issue](child);
    return [outcome.issue, child];
  }));
  const cell = (issue, checkpoint) => cellsOf(rowsOf(state.renderParentBlockBody(parent, children, new Map(), factsOf(parent, children, checkpoint))).find(line => cellsOf(line)[1] === `#${issue}`));
  const current = checkpoint => state.renderCurrentBlockBody(parent, children, new Map(), '2026-11-18T00:00:00Z', null, factsOf(parent, children, checkpoint));
  return { parent, children, cell, current };
}

test('owner waits: one owner step per task feeds the board and the list, so the Waiting on cell says Owner: exactly for listed tasks', () => {
  const head = 'c'.repeat(40);
  const uat = (child, number, agent = true) => { Object.assign(child.pr, { number, state: 'OPEN', head }); Object.assign(child.uat, { state: 'PENDING', at_head: head }); if (agent) agentPassed(child); };
  const f = ownerFixture({
    601: child => { Object.assign(child.gate, { role: 'G2', state: 'WAITING_OWNER', assignment: { id: 'a-601', role: 'G2' } }); },
    602: child => { child.lifecycle = 'WAITING_OWNER'; uat(child, 2602); },
    603: child => { child.lifecycle = 'WAITING_OWNER'; },
    604: child => { uat(child, 2604); },
    605: child => { uat(child, 2605); Object.assign(child.gate, { role: 'G2', state: 'ACTIVE', assignment: { id: 'a-605', role: 'G2' } }); },
    606: child => { child.blockers = ['waits for #605']; },
    607: child => { child.lifecycle = 'DONE'; uat(child, 2607); },
    608: child => { child.lifecycle = 'PLANNED'; },
    609: child => { child.lifecycle = 'WAITING_OWNER'; uat(child, 2609, false); },
    610: child => { uat(child, 2610, false); },
  });
  assert.deepEqual(state.ownerWaits(f.parent, f.children), [
    { issue: 601, ask: 'decision', after: null, gate_live: true, pr: null, head: null },
    { issue: 602, ask: 'UAT on PR #2602', after: null, agent_uat: 'PASSED', uat_head: head, pr_state: 'OPEN', gate_live: false, pr: 2602, head },
    { issue: 603, ask: 'decision', after: null, gate_live: false, pr: null, head: null },
    { issue: 604, ask: 'UAT on PR #2604', after: null, agent_uat: 'PASSED', uat_head: head, pr_state: 'OPEN', gate_live: false, pr: 2604, head },
    { issue: 605, ask: 'UAT on PR #2605', after: 'G2', agent_uat: 'PASSED', uat_head: head, pr_state: 'OPEN', gate_live: true, pr: 2605, head },
  ], 'blocked, finished and queued tasks, and UATs the agent still owes, wait on nobody');
  const listed = new Set(state.ownerWaits(f.parent, f.children).map(entry => entry.issue));
  for (const issue of f.children.keys()) {
    assert.equal(/\bOwner: /.test(f.cell(issue)[3]), listed.has(issue), `#${issue}: ${f.cell(issue)[3]}`);
  }
  assert.equal(f.cell(605)[3], 'PR #2605 - G2; then Owner: UAT on PR #2605');
  assert.deepEqual([f.cell(609)[3], f.cell(610)[3]], ['PR #2609 - checks or review; Agent: UAT on PR #2609 owed', 'PR #2610 - checks or review; Agent: UAT on PR #2610 owed']);
});

test('CURRENT lists only work a session is at work on: a live gate over a blocker shows it after the gate; a decision owed by the owner is a hold', () => {
  const f = ownerFixture({ 611: child => { child.blockers = ['waits for #612']; child.gate = { ...child.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-611', role: 'G1' } }; }, 612: child => { child.lifecycle = 'WAITING_OWNER'; } });
  const current = f.current();
  assert.match(current, /^- #611 [^\n]* · new build - G1; then waits for #612$/m, 'a blocked task under a gate at work is in flight');
  assert.doesNotMatch(current, /^- #612 /m);
  assert.equal(f.cell(612)[2], 'BLOCKED');
  assert.match(current, / · Holds: 1 · /);
});

test('a gate at work outranks a listed blocker on the board, and once it returns and goes quiet the task is BLOCKED, never QUEUED again, with no blocker write', () => {
  const f = ownerFixture({ 621: child => { child.lifecycle = 'PLANNED'; child.blockers = [READABLE]; } });
  const status = checkpoint => f.cell(621, checkpoint)[2];
  assert.equal(status(), 'QUEUED', 'planned with no PR');
  assert.equal(f.cell(621)[3], `Not started, waits on ${READABLE}`);
  f.children.set(621, state.assignGate(f.children.get(621), { assignment: 'a-621-g1', role: 'G1' }));
  assert.equal(status(), 'WORKING · IN PROGRESS · 1 lane', 'a gate that checkpointed is work in progress, blocker or not');
  assert.equal(f.cell(621)[3], `new build - G1; then waits on ${READABLE}`);
  f.children.get(621).gate.state = 'ACTIVE';
  assert.equal(status(), 'WORKING · IN PROGRESS · 1 lane');
  f.children.set(621, state.recordReturn(f.children.get(621), { returnId: 'r-621-g1', assignment: 'a-621-g1' }));
  assert.equal(status(), 'WORKING · IN PROGRESS · 0 lanes', 'the hand-off just after the return');
  assert.equal(status(null), 'BLOCKED', 'with no checkpoint the return leaves the blocker standing');
  assert.equal(f.cell(621, null)[3], `Blocked: ${READABLE}`);
  assert.deepEqual(f.children.get(621).blockers, [READABLE], 'no blocker was cleared');
  f.children.get(621).lifecycle = 'PLANNED';
  assert.equal(status(null), 'BLOCKED', 'set back to planned after a gate ran: started, so never QUEUED');
});

// A blocker is a real block: a gate going live (assign, reopen, a consume REOPEN) keeps every
// blocker, and the board shows the task in flight only while a gate is at work over it.
const OLD_WAIT = 'Queued in NOW: one child at a time; starts when the gate lane frees (INT-TK421-1069)';
// A G2 is accepted only on its PASS verdict, which the command line reads from the task PR.
const G2_PASS = { verdict: 'PASS', head: 'c'.repeat(40), link: 'https://github.com/acme/app/pull/1#issuecomment-1' };

test('assign, reopen and a consume REOPEN keep every blocker, old lane-wait text included; a gate at work keeps the task in flight', () => {
  const writer = { session: 'toolkit-controller', prefix: 'INT-TK-' };
  const f = ownerFixture({ 641: child => { child.blockers = [OLD_WAIT, READABLE]; } });
  Object.assign(f.parent.fence, { holder_session: writer.session, holder_prefix: writer.prefix });
  const step = change => f.children.set(641, change(f.children.get(641)));
  const board = checkpoint => `${f.cell(641, checkpoint)[2]} | ${f.cell(641, checkpoint)[3]}`;
  assert.equal(board(), `BLOCKED | Blocked: ${OLD_WAIT}; ${READABLE}`, 'the old text is shown with the readable blocker');
  step(child => state.assignGate(child, { assignment: 'g1-641', role: 'G1' }));
  assert.deepEqual(f.children.get(641).blockers, [OLD_WAIT, READABLE], 'assign keeps every blocker');
  assert.equal(board(), `WORKING · IN PROGRESS · 1 lane | new build - G1; then waits: ${OLD_WAIT}; ${READABLE}`);
  step(child => state.recordReturn(child, { returnId: 'g1-641.r1', assignment: 'g1-641' }));
  assert.equal(f.cell(641, null)[2], 'BLOCKED', 'a quiet submitted return does not outrank the blocker');
  step(child => state.consumeReturn(child, { returnId: 'g1-641.r1', verdict: 'REOPEN', writer, parentDoc: f.parent, liveHead: null }));
  assert.deepEqual([f.children.get(641).gate.state, f.children.get(641).blockers], ['ACTIVE', [OLD_WAIT, READABLE]], 'a consume REOPEN keeps them');
  step(child => state.recordReturn(child, { returnId: 'g1-641.r2', assignment: 'g1-641' }));
  step(child => state.reopenGate(child, { reason: 'fix the review notes' }));
  assert.deepEqual(f.children.get(641).blockers, [OLD_WAIT, READABLE], 'and so does reopen');
  step(child => state.interruptGate(child, { reason: 'the thread stopped with no result' }));
  assert.equal(f.cell(641)[2], 'BLOCKED', 'an interrupted gate is not at work, and a started task never queues again');
});

// The Projects route has no executor journals: the controller's holder orders open and end every
// gate (reference/periodic-runs.md, Gate assignments). This walks that route for one task: each gate
// ends, the board drops it, and the next gate supersedes a G1 return that waits for its G2.
test('the gate route a Projects controller follows: each gate ends on its return and the next one supersedes a waiting G1', () => {
  const TRAIN = 'pr #76: the train lands first';
  const f = ownerFixture({ 631: child => { child.lifecycle = 'PLANNED'; child.blockers = [TRAIN]; } });
  const writer = { session: 'toolkit-controller', prefix: 'INT-TK-' };
  Object.assign(f.parent.fence, { holder_session: writer.session, holder_prefix: writer.prefix });
  const step = change => f.children.set(631, change(f.children.get(631)));
  const close = (id, verdict = 'ACCEPT') => {
    step(child => state.recordReturn(child, { returnId: `${id}.r1`, assignment: id }));
    if (verdict) step(child => state.consumeReturn(child, { returnId: `${id}.r1`, verdict, writer, parentDoc: f.parent, review: G2_PASS }));
  };
  const board = checkpoint => `${f.cell(631, checkpoint)[2]} | ${f.cell(631, checkpoint)[3]}`;
  step(child => state.assignGate(child, { assignment: 'g0-631', role: 'G0' }));
  assert.equal(board(), `WORKING · IN PROGRESS · 1 lane | new plan - G0; then waits on ${TRAIN}`);
  close('g0-631');
  assert.equal(f.children.get(631).gate.state, 'RETIRED');
  step(child => state.assignGate(child, { assignment: 'g1-631', role: 'G1' }));
  assert.equal(board(), `WORKING · IN PROGRESS · 1 lane | new build - G1; then waits on ${TRAIN}`, 'an accepted G0 needs no supersede');
  close('g1-631', null);
  assert.equal(board(null), `BLOCKED | Blocked: ${TRAIN}`, 'the recorded return ends the G1 on the board once its session is quiet');
  assert.throws(() => state.consumeReturn(f.children.get(631), { returnId: 'g1-631.r1', verdict: 'ACCEPT', writer, parentDoc: f.parent }), { code: 'EVIDENCE_STALE' }, 'a G1 is accepted only after a G2 PASS');
  assert.throws(() => state.assignGate(f.children.get(631), { assignment: 'g2-631', role: 'G2' }), { code: 'ASSIGNMENT_LIVE' }, 'the waiting G1 return is still live');
  step(child => state.assignGate(child, { assignment: 'g2-631', role: 'G2', supersede: true, reason: 'G2 follows G1' }));
  assert.equal(board(), `WORKING · IN PROGRESS · 1 lane | new build - G2; then waits on ${TRAIN}`);
  close('g2-631');
  assert.equal(board(), `BLOCKED | Blocked: ${TRAIN}`, 'the accepted G2 is no longer live');
  assert.ok(state.completionAccepted(f.children.get(631)), 'an accepted G2 counts toward completion');
  step(child => state.assignGate(child, { assignment: 'g1-631-r2', role: 'G1' }));
  assert.equal(board(), `WORKING · IN PROGRESS · 1 lane | new build - G1; then waits on ${TRAIN}`, 'a rework round after a G2 needs no supersede');
  step(child => state.interruptGate(child, { reason: 'the thread stopped with no result' }));
  assert.equal(board(), `BLOCKED | Blocked: ${TRAIN}`, 'an interrupted gate is not live');
});

test('CURRENT lists only tasks in flight: a task nobody is on is a hold and left out, whatever its queue number', () => {
  const outcomes = [{ issue: 2, class: 'COMMITTED', parent: 7, order: 1 }, { issue: 3, class: 'COMMITTED', parent: 7, order: 2 }];
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 7, outcomes });
  const doc = (outcome, changes) => ({ ...state.newChild({ repository: 'acme/app', outcome }), lifecycle: 'ACTIVE', ...changes });
  const children = new Map([[2, doc(outcomes[0], { blockers: ['waits for #3'] })], [3, state.assignGate(doc(outcomes[1], {}), { assignment: 'g1-3', role: 'G1' })]]);
  const listed = state.renderCurrentBlockBody(parent, children, new Map(), '2026-11-18T00:00:00Z', null, factsOf(parent, children)).split('\n')
    .filter(line => /^- #\d+ /.test(line)).map(line => Number(/^- #(\d+) /.exec(line)[1]));
  assert.deepEqual(listed, [3]);
});

// A task whose tracked task PR merged while its issue stays open, every row done and nothing left but
// the owner's sign-off, reads `Sign-off due`, never the gate that already returned. The
// fixture copies the shape the sweep recorded after two real merges: PR MERGED, lifecycle ACTIVE and an
// accepted G2 left RETIRED with its role still set.
const SIGN_OFF = 'WORKING · IN PROGRESS · 0 lanes';
const MERGED_HEAD = 'c'.repeat(40);
function mergedFixture() {
  const f = renderScaleFixture(state);
  const graph = checkpoint => graphOf(f, checkpoint);
  const row = (issue, checkpoint) => cellsOf(rowsOf(graph(checkpoint)).find(line => cellsOf(line)[1] === `#${issue}`));
  const board = (issue, checkpoint) => `${row(issue, checkpoint)[2]} | ${row(issue, checkpoint)[3]}`;
  const order = () => rowsOf(graph()).map(line => Number(cellsOf(line)[1].slice(1)));
  const current = () => currentOf(f);
  const merge = (issue, extra = {}) => {
    const child = f.children.get(issue);
    Object.assign(child.pr, { number: 3000 + issue, state: 'MERGED', head: MERGED_HEAD, merge_sha: MERGED_HEAD });
    child.prs = child.prs.map(pr => (pr.state === 'OPEN' ? { ...pr, state: 'CLOSED' } : pr));
    Object.assign(child.gate, { role: 'G2', state: 'RETIRED' });
    return Object.assign(child, extra);
  };
  return { f, graph, row, board, order, current, merge };
}

test('merged task, issue open, gate returned, nothing owed: the sign-off is due, "Controller: close it"; held on purpose it is ON HOLD', () => {
  const t = mergedFixture();
  t.merge(500);
  assert.equal(t.board(500), `${SIGN_OFF} | Sign-off due: Controller: close it`);
  t.merge(501, { lifecycle: 'HOLD' });
  assert.equal(t.board(501), 'ON HOLD | On hold');
  t.merge(502, { gate: { role: null, state: null, session_id: null, route: null, returns: [] } });
  assert.equal(t.board(502), `${SIGN_OFF} | Sign-off due: Controller: close it`, 'no gate recorded at all');
});

test('merged and waiting on the owner with a UAT owed: the agent\'s UAT first (NEXT UP), then the owner\'s sign-off names the UAT', () => {
  const t = mergedFixture();
  const child = t.merge(501, { lifecycle: 'WAITING_OWNER' });
  Object.assign(child.uat, { state: 'PENDING', at_head: MERGED_HEAD });
  assert.equal(t.board(501), 'NEXT UP | Agent: UAT on PR #3501 owed, not started', 'the agent\'s UAT comes first, and it is agent work, not sign-off');
  agentPassed(child);
  assert.equal(t.board(501), `${SIGN_OFF} | Sign-off due: Owner: UAT on PR #3501`);
});

test('the open rows go by queue number across every status, the finished ones after them, and the order line says so', () => {
  const t = mergedFixture();
  t.merge(500);
  Object.assign(t.f.children.get(501).gate, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-501', role: 'G1' } });
  t.f.children.get(503).blockers = ['task #510: the queued task lands first'];
  const order = t.order();
  const statusOf = issue => t.row(issue)[2];
  assert.equal(statusOf(501), 'WORKING · IN PROGRESS · 1 lane');
  assert.ok(order.map(statusOf).includes(SIGN_OFF), 'the merged task awaits its sign-off');
  const ranks = order.map(issue => ['COMPLETED', 'RETIRED'].indexOf(statusOf(issue)));
  assert.ok(ranks.every((rank, i) => i === 0 || rank >= ranks[i - 1]), `finished rows after the open ones: ${order.map(statusOf).join(', ')}`);
  const numbers = order.filter(issue => !['COMPLETED', 'RETIRED'].includes(statusOf(issue))).map(issue => Number(t.row(issue)[5]));
  assert.ok(numbers.length > 5 && numbers.every((number, i) => i === 0 || number > numbers[i - 1]), `queue numbers in order: ${numbers.join(', ')}`);
  assert.equal(statusOf(503), 'BLOCKED');
  assert.match(t.graph(), /Order: every open task by Queue #, lowest first, whatever its status/);
});

test('CURRENT agrees with the graph: a merged task with its sign-off due is in progress on both, and no hold', () => {
  const t = mergedFixture();
  t.merge(500);
  assert.match(t.current(), /^- #500 [^\n]* · Sign-off due: Controller: close it$/m);
  assert.match(t.current(), / · Holds: 7 · /, 'the seven other started tasks');
});

test('a readable blocker makes a merged task BLOCKED, so a multi-slice task waiting on its next slice never reads QUEUED', () => {
  const t = mergedFixture();
  const wait = 'task #501: its next slice lands first';
  t.merge(502, { blockers: [wait] });
  assert.equal(t.board(502), `BLOCKED | Blocked: ${wait}`);
  assert.equal(t.current().split('\n').find(text => text.startsWith('- #502 ')), undefined, 'a BLOCKED task leaves CURRENT');
});

test('a closed issue is COMPLETED, and a merged task set back to planned reads ON HOLD, never QUEUED or a sign-off', () => {
  const t = mergedFixture();
  t.merge(500, { lifecycle: 'DONE', completed_at: '2026-11-07T00:00:00Z' });
  t.merge(501, { lifecycle: 'PLANNED' });
  assert.equal(t.board(500), 'COMPLETED | -');
  assert.equal(t.board(501), 'ON HOLD | Set back to planned');
});

test('a task PR opened after the merge ends the sign-off: in progress under a gate at work, and in progress while that PR is open', () => {
  const t = mergedFixture();
  const tracked = t.merge(500);
  tracked.prs.push({ number: 3500, state: 'MERGED', merge_sha: MERGED_HEAD });
  Object.assign(tracked.pr, { number: 3900, state: 'OPEN', head: 'd'.repeat(40), merge_sha: null });
  Object.assign(tracked.gate, { role: 'G2', state: 'ASSIGNED', assignment: { id: 'g2-500', role: 'G2' } });
  assert.equal(t.board(500), 'WORKING · IN PROGRESS · 1 lane | PR #3900 - G2');
  for (const prState of ['OPEN', 'DRAFT']) {
    t.merge(501).prs.push({ number: 3901, state: prState, head: 'e'.repeat(40) });
    assert.equal(t.board(501), 'WORKING · IN PROGRESS · 0 lanes | PR #3901 open: checks or review', `another task PR is ${prState}, with no gate at work`);
    t.f.children.get(501).prs.pop();
  }
});

test('a gate still at the task keeps it in progress while its session checkpoints, whatever the merged PR; quiet it stays in progress for the controller to confirm; interrupted or past its hand-off it does not', () => {
  // One DONE WHEN row is still unticked, so a task nobody is on is NEXT UP with its gate's reason.
  for (const [gateState, live, quiet] of [
    ['ASSIGNED', 'WORKING · IN PROGRESS · 1 lane | Progress: 1/2, new build - G1', 'WORKING · IN PROGRESS · 1 lane | Progress: 1/2, new build - G1, quiet since 6 Nov 08:00'],
    ['ACTIVE', 'WORKING · IN PROGRESS · 1 lane | Progress: 1/2, new build - G1', 'WORKING · IN PROGRESS · 1 lane | Progress: 1/2, new build - G1, quiet since 6 Nov 08:00'],
    ['SUBMITTED', 'WORKING · IN PROGRESS · 0 lanes | Progress: 1/2, G1 returned, controller\'s step', 'NEXT UP | Progress: 1/2, G1 returned, controller\'s step'],
    ['INTERRUPTED', 'NEXT UP | Progress: 1/2, G1 interrupted', 'NEXT UP | Progress: 1/2, G1 interrupted'],
    ['WAITING_OWNER', 'WORKING · IN PROGRESS · 0 lanes | Progress: 1/2, G1, then Owner: decision', 'BLOCKED | Progress: 1/2, Owner: decision']]) {
    const t = mergedFixture();
    const child = t.merge(500);
    child.private = { ...child.private, done_when: { ticked: 1, total: 2 } };
    Object.assign(child.gate, { role: 'G1', state: gateState, assignment: { id: 'g1-500', role: 'G1' } });
    assert.equal(t.board(500), live, gateState);
    assert.equal(t.board(500, DAYS_AGO), quiet, `${gateState}, last checkpoint two days ago`);
  }
});

test('a task whose tracked PR closed unmerged or that has no PR, with its gate retired, reads NEXT UP', () => {
  const t = mergedFixture();
  Object.assign(t.merge(500).pr, { state: 'CLOSED', merge_sha: null });
  Object.assign(t.f.children.get(501).gate, { role: 'G2', state: 'RETIRED' });
  t.f.children.get(501).pr = { ...t.f.children.get(501).pr, number: null, state: null };
  t.f.children.get(501).prs = [];
  assert.equal(t.board(500), 'NEXT UP | Nobody on it');
  assert.equal(t.board(501), 'NEXT UP | Nobody on it');
});

test('rows with no merged task PR draw no sign-off', () => {
  const t = mergedFixture();
  assert.equal(t.board(500), 'NEXT UP | Nobody on it');
  assert.equal(t.board(510), 'QUEUED | -');
  assert.equal(t.board(520), 'COMPLETED | -');
  assert.ok(!rowsOf(t.graph()).some(line => cellsOf(line)[3].includes('Sign-off due')), 'the fixture draws no sign-off row until a PR merges');
});

test('CURRENT is slim: in progress, one attention line with holds, no Start next or finding lists', () => {
  const f = renderScaleFixture(state);
  f.children.get(500).blockers = ['waits for PR 1098'];
  Object.assign(f.children.get(501).gate, { role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-501', role: 'G1' } });
  f.parent.attention = state.foldAttention(f.parent.attention, { source: 'reconcile', complete: false, now: '2026-11-07T00:00:00Z',
    seen: [{ code: 'TASK_IDLE', issue: 505 }] });
  const current = currentOf(f);
  assert.doesNotMatch(current, /Start next|\*\*Work queue\*\*|\*\*Waiting on you\*\*|^- CHILD_REOPENED/m);
  assert.match(current, /^\*\*In progress\*\*$/m);
  assert.doesNotMatch(current, /^- #500 /m, 'a task with only a note and nobody on it leaves CURRENT');
  assert.match(current, /^- #501 Programme task 2: shared service behaviour/m);
  assert.match(current, /^\*\*Attention: \d+ new, 0 acknowledged, 1 in the work queue, 106 waiting on you\*\* · Holds: 7 · Full list: `programme\.cjs attention`$/m, 'the seven started tasks nobody is on');
  assert.ok(current.length < 1500, `CURRENT is ${current.length} characters`);
});

test('AGENT CONTEXT is one line: the Agent context link, archived notes and the decisions command', () => {
  const comments = [{ id: 77, body: 'Agent context\n---\nbackground', user: { login: 'owner' }, created_at: '2026-11-01T00:00:00Z' }];
  const body = state.renderContextBlockBody(421, comments, 'example.test/app', [{ title: 'Notes archived 2026-11-14 (part 1 of 1)', link: 'https://example.test/c/1' }]);
  const lines = body.split('\n').filter(line => line && !line.startsWith('#') && !line.startsWith('<!--'));
  assert.equal(lines.length, 1, body);
  assert.match(lines[0], /^Agent context: \[comment 77\]\(https:\/\/github\.com\/example\.test\/app\/issues\/421#issuecomment-77\) · Notes: \[Notes archived 2026-11-14 \(part 1 of 1\)\]\(https:\/\/example\.test\/c\/1\) · Decisions: `programme\.cjs trace 421`$/);
  const none = state.renderContextBlockBody(421, [], 'example.test/app', []).split('\n').filter(line => line && !line.startsWith('#') && !line.startsWith('<!--'));
  assert.deepEqual(none, ['Agent context: none yet · Decisions: `programme.cjs trace 421`']);
});

test('the page keeps the latest ten COMPLETED rows; older completed and retired rows sit behind one link line', () => {
  const f = renderScaleFixture(state, { proseSize: 400 });
  for (const [i, number] of [...f.children.keys()].entries()) {
    const child = f.children.get(number);
    if (child.lifecycle === 'DONE') {
      child.completed_at = `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00:00Z`;
      f.store.write('child', number, child, { sha: f.store.read('child', number).sha, previous: f.store.read('child', number).doc });
    }
  }
  const result = f.reconciler.run({ apply: true });
  assert.deepEqual(result.holds, []);
  const body = f.github.issues.get(421).body;
  const rows = rowsOf(body);
  const completed = rows.filter(row => cellsOf(row)[2] === 'COMPLETED');
  assert.equal(completed.length, 10);
  assert.equal(rows.filter(row => cellsOf(row)[2] === 'RETIRED').length, 0);
  assert.equal(rows.length, 18 + 10);
  // The ten most recent completions stay, most recent last.
  const done = [...f.children.values()].filter(child => child.lifecycle === 'DONE').sort((a, b) => a.completed_at.localeCompare(b.completed_at) || a.issue - b.issue);
  assert.deepEqual(completed.map(row => Number(cellsOf(row)[1].slice(1))), done.slice(-10).map(child => child.issue));
  const link = body.split('\n').find(line => line.startsWith('[Earlier completed'));
  assert.match(link, /^\[Earlier completed \(30\)\]\(https:\/\/github\.com\/example\.test\/app\/issues\/421#issuecomment-\d+\) · \[Retired \(14\)\]\(https:\/\/github\.com\/example\.test\/app\/issues\/421#issuecomment-\d+\)$/);
  assert.doesNotMatch(body, /^Archived: /m);
  const archived = [...f.github.comments.values()].filter(comment => comment.issue === 421 && /^<!-- programme-page-archive key=graph-/.test(comment.body));
  assert.equal(archived.length, 2);
  for (const comment of archived) assert.ok(comment.body.split('\n').includes(HEADER), comment.body.slice(0, 300));
  assert.equal(archived.reduce((sum, comment) => sum + rowsOf(comment.body).length, 0), 44);
  assert.ok(body.length < state.PAGE_BUDGETS.parent, `parent is ${body.length} characters`);
  assert.ok(!f.store.read('parent', 421).doc.attention.some(entry => entry.code === 'BODY_OVER_BUDGET'));
  // As after the release, every open task's handover file is written once; a settled pass then rewrites none.
  const keeper = new (require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-handover.cjs')).HandoverKeeper)({ context: { binding: f.reconciler.binding, transport: f.github, repository: f.reconciler.binding.repository, store: f.store } });
  for (const number of f.children.keys()) if (f.github.issues.get(number)?.state !== 'closed') keeper.write(number);
  const before = { commits: f.github.commits, writes: f.github.mutations() };
  assert.deepEqual(f.reconciler.run({ apply: true }).holds, []);
  assert.deepEqual({ commits: f.github.commits, writes: f.github.mutations() }, before, 'a settled page makes no writes');
});

test('a parent over its 10,000-character budget raises BODY_OVER_BUDGET with size diagnostics, and it clears once under', () => {
  const f = renderScaleFixture(state, { proseSize: 12000 });
  const result = f.reconciler.run({ apply: true });
  assert.deepEqual(result.holds, [], 'over budget still writes the page');
  const finding = f.store.read('parent', 421).doc.attention.find(entry => entry.code === 'BODY_OVER_BUDGET');
  assert.ok(finding, 'the finding is recorded');
  assert.equal(finding.issue, 421);
  assert.equal(finding.state, 'new');
  assert.equal(finding.diagnostics.threshold, 10000);
  assert.equal(finding.diagnostics.projected_total, f.github.issues.get(421).body.length);
  assert.ok(finding.diagnostics.largest_sections.some(part => part.kind === 'hand_written'));
  // The owner's notes go under one `## Archive` line; the next pass moves them and the finding clears.
  const issue = f.github.issues.get(421);
  issue.body = issue.body.replace('## Owner notes', '## Archive');
  f.reconciler.run({ apply: true });
  f.reconciler.run({ apply: true });
  assert.ok(f.github.issues.get(421).body.length < 10000, `${f.github.issues.get(421).body.length}`);
  assert.equal(f.store.read('parent', 421).doc.attention.find(entry => entry.code === 'BODY_OVER_BUDGET')?.state, 'resolved');
});

test('BODY_OVER_BUDGET is a known size code in runtime and schema', () => {
  assert.equal(state.FINDING_CODES.BODY_OVER_BUDGET.source, 'reconcile');
  assert.deepEqual(state.PAGE_BUDGETS, { parent: 10000, child: 4000, pr: 3000 });
  // Raised only at 5 per cent over the budget (the stale-work net's noise trim), aiming under the budget itself.
  assert.equal(state.pageBudgetFinding(421, 'x'.repeat(10499), state.PAGE_BUDGETS.parent), null);
  const over = state.pageBudgetFinding(421, 'x'.repeat(10500), state.PAGE_BUDGETS.parent);
  assert.equal(over.code, 'BODY_OVER_BUDGET');
  assert.equal(over.diagnostics.required_reduction, 501);
  const Ajv2020 = require('ajv/dist/2020');
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  const parent = state.newParent({ repository: 'acme/app', parentIssue: 421 });
  parent.attention = state.foldAttention([], { source: 'reconcile', complete: false, now: '2026-11-01T00:00:00Z', seen: [over] });
  assert.deepEqual(state.validateParent(parent), []);
  assert.equal(validate(parent), true, JSON.stringify(validate.errors));
  const bare = { ...parent, attention: [{ ...parent.attention[0], diagnostics: undefined }] };
  delete bare.attention[0].diagnostics;
  assert.equal(validate(bare), false, 'diagnostics are required');
});
