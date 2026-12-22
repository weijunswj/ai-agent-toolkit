'use strict';

// The board shows what is really happening (INT-TK421-1507, -1516): every status is worked out at
// render time from facts the sweep already reads, in the owner's bands. Part 1 is the status rule's
// closure matrix (g0-1671-board-truth plan, revision 2), one row per shape the 2 Dec 2026 boards held
// (Toolkit, SQAG #334 and #306), through statusCell and waitingCell with the board facts. Part 2 drives
// the same rule through the real reconcile pass, with checkpoint journals written to the store.
// Red-first: on main before this change, statusCell ignores the facts and reads the stored gate, so
// the parked, quiet and long-returned gates read WORKING · IN PROGRESS, SQAG #334 (a G1 just returned with
// its session open and a listed note) reads BLOCKED, #1256 reads BLOCKED and a done task
// reads WORKING · CLOSE CHECK.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const checkpoint = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-checkpoint.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { placed } = require('./support/queue-numbers.cjs');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-02T17:00:00Z');
const SHA = 'a'.repeat(40);
const REPO = 'example.test/app';
const iso = ms => new Date(ms).toISOString();
// Synthetic stand-ins for the 2 Dec documents' free text (names and text replaced).
const NOTE_334 = 'The automatic step stays held until the independent test exports all pass.';
const NEXT_306 = 'Lane 2 paused by the owner: resume slice D from its saved checkpoint (store evidence/306/checkpoint-slice-d.md) once the owner reopens lane 2 and its test copy is ready';

// A task's document in one shape. `gate`: { role, id, state, at (assigned and launched), session: 'open' |
// 'closed' | 'unlaunched' | 'none', closedAt, host (the recorded host, claude-code unless given), seen (when
// the controller last saw it working) }. Every shape is a document the validator accepts.
function shape(issue, { lifecycle = 'ACTIVE', gate = null, pr = null, prs = undefined, uat = null, agent = null, blockers = [], rows = null, next = null, after, review = null } = {}) {
  const outcome = { issue, class: 'COMMITTED', parent: 1, order: issue, ...(after ? { after } : {}) };
  let doc = state.newChild({ repository: REPO, outcome });
  if (gate) {
    doc = state.assignGate(doc, { assignment: gate.id, role: gate.role, now: iso(gate.at ?? T0 - 2 * HOUR) });
    if (['open', 'closed'].includes(gate.session)) doc = state.recordGateSession(doc, { assignment: gate.id, host: gate.host || 'claude-code' });
    if (gate.seen !== undefined) doc.private.gate_sessions = doc.private.gate_sessions.map(entry => (entry.assignment === gate.id ? { ...entry, seen_at: iso(gate.seen) } : entry));
    if (gate.session === 'closed') doc = state.recordGateSession(doc, { assignment: gate.id, closed: true, now: iso(gate.closedAt ?? T0 - HOUR) });
    if (gate.session === 'none') doc.private = { ...doc.private, gate_sessions: [] };
    if (gate.state) doc.gate.state = gate.state;
  }
  doc.lifecycle = lifecycle;
  if (pr) doc.pr = { ...doc.pr, ...pr };
  if (prs) doc.prs = prs;
  if (uat) doc.uat = uat;
  if (agent) doc.private = { ...doc.private, agent_uat: agent };
  if (rows) doc.private = { ...doc.private, done_when: rows };
  if (next) doc.next_action = next;
  if (review) doc.review = review;
  doc.blockers = blockers;
  assert.deepEqual(state.validateChild(doc), [], `the #${issue} shape is a valid document`);
  return { outcome, doc };
}

// The board facts for one task, built as the reader gives them: the clock, the journal time of the
// current assignment, the UNBLOCKED tasks and the finished ones.
function factsFor({ outcome, doc }, { now = T0, journal, unblocked = false, finished = [], fixOwed = null, owedMerged = new Map(), reviewHeld = new Map(), rowsDue = false, closeHanded = false } = {}) {
  const journals = new Map(journal !== undefined ? [[outcome.issue, new Map([[doc.gate.assignment.id, journal === null ? null : iso(journal)]])]] : []);
  return { now, journals, unblocked: new Set(unblocked ? [outcome.issue] : []), finished: new Set(finished), fixOwed, owedMerged, reviewHeld, rowsDue: new Set(rowsDue ? [outcome.issue] : []), closesHanded: new Set(closeHanded ? [outcome.issue] : []) };
}

const MATRIX = [
  { name: 'bound G0, checkpoint just now (#1671)', task: () => shape(1671, { gate: { role: 'G0', id: 'g0-1671-board-truth', state: 'ACTIVE', session: 'open' } }), journal: T0 - MIN,
    status: 'WORKING · IN PROGRESS', waiting: 'G0' },
  { name: 'G0 assigned 2 h ago, launched, never bound (#1296 parked)', task: () => shape(1296, { gate: { role: 'G0', id: 'g0-1296-disposals', at: T0 - 2 * HOUR, session: 'open' } }), journal: null,
    status: 'WORKING · IN PROGRESS', waiting: 'G0 starting' },
  { name: 'red-first (#1808 row 258): G0 assigned 4 h ago, launched, never bound', task: () => shape(1298, { gate: { role: 'G0', id: 'g0-1298-disposals', at: T0 - 4 * HOUR, session: 'open' } }), journal: null,
    status: 'WORKING · IN PROGRESS', waiting: 'G0 quiet since 2026-12-02 21:00 SGT, controller to confirm' },
  { name: 'red-first (#1808 row 258): G1 active, last checkpoint just over 3 h ago', task: () => shape(1299, { gate: { role: 'G1', id: 'g1-1299-build', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'open' } }), journal: T0 - 3 * HOUR - MIN,
    status: 'WORKING · IN PROGRESS', waiting: 'G1 quiet since 2026-12-02 21:59 SGT, controller to confirm' },
  { name: 'G1 active, last checkpoint just under 3 h ago', task: () => shape(1300, { gate: { role: 'G1', id: 'g1-1300-build', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'open' } }), journal: T0 - 3 * HOUR + MIN,
    status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'G0 assigned 25 h ago, launched, never bound', task: () => shape(1297, { gate: { role: 'G0', id: 'g0-1297-disposals', at: T0 - 25 * HOUR, session: 'open' } }), journal: null,
    status: 'WORKING · IN PROGRESS', waiting: 'G0 quiet since 2026-12-02 00:00 SGT, controller to confirm' },
  { name: 'G2 assigned and launched 20 min ago, not bound yet', task: () => shape(7, { gate: { role: 'G2', id: 'g2-7-review', at: T0 - 20 * MIN, session: 'open' } }), journal: null,
    status: 'WORKING · IN PROGRESS', waiting: 'G2 starting' },
  { name: 'G2 active, last checkpoint 49 h ago (#1599)', task: () => shape(1599, { gate: { role: 'G2', id: 'g2-1599-bind', state: 'ACTIVE', at: T0 - 60 * HOUR, session: 'open' } }), journal: T0 - 49 * HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'G2 quiet since 2026-12-01 00:00 SGT, controller to confirm' },
  // Hosts that write no checkpoint journal (M1 of the S1 review, INT-TK421-1519, -1520): the recorded launch, or the
  // controller's "seen working" stamp, is the checkpoint. Red-first: before, each read WORKING · PAUSED an hour after launch.
  { name: 'Codex app G1 active, launched 2 h ago, no journal', task: () => shape(40, { gate: { role: 'G1', id: 'g1-40-build', state: 'ACTIVE', at: T0 - 2 * HOUR, session: 'open', host: 'codex-app' } }),
    journal: null, status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'Claude Code cloud G2 assigned and launched 2 h ago (no bind there)', task: () => shape(41, { gate: { role: 'G2', id: 'g2-41-review', at: T0 - 2 * HOUR, session: 'open', host: 'claude-code-cloud' } }),
    journal: null, status: 'WORKING · IN PROGRESS', waiting: 'G2' },
  { name: 'codex-exec G1 launched 1 h ago', task: () => shape(42, { gate: { role: 'G1', id: 'g1-42-build', state: 'ACTIVE', at: T0 - HOUR, session: 'open', host: 'codex-exec' } }),
    journal: null, status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'Projects thread G1 launched 25 h ago, never seen since: quiet, still IN PROGRESS', task: () => shape(43, { gate: { role: 'G1', id: 'g1-43-build', state: 'ACTIVE', at: T0 - 25 * HOUR, session: 'open', host: 'claude-projects' } }),
    journal: null, status: 'WORKING · IN PROGRESS', waiting: 'G1 quiet since 2026-12-02 00:00 SGT, controller to confirm' },
  { name: 'Projects thread G1 launched 30 h ago, seen working 2 h ago', task: () => shape(44, { gate: { role: 'G1', id: 'g1-44-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open', host: 'claude-projects', seen: T0 - 2 * HOUR } }),
    journal: null, status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'Codex G1 returned by return --record, no journal', task: () => shape(45, { gate: { role: 'G1', id: 'g1-45-build', state: 'SUBMITTED', at: T0 - 3 * HOUR, session: 'open', host: 'codex-app' } }),
    journal: null, status: 'NEXT UP', waiting: 'G1 returned, controller\'s step' },
  { name: 'Claude Code G1, last checkpoint 30 h ago, seen working 2 h ago', task: () => shape(46, { gate: { role: 'G1', id: 'g1-46-build', state: 'ACTIVE', at: T0 - 40 * HOUR, session: 'open', seen: T0 - 2 * HOUR } }),
    journal: T0 - 30 * HOUR, status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'a quiet gate with a readable blocker reads BLOCKED (the controller recorded it blocked)', task: () => shape(47, { gate: { role: 'G1', id: 'g1-47-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open', host: 'codex-app' },
    blockers: ['task #48: its schema lands first'] }), journal: null, status: 'BLOCKED', waiting: 'Blocked: task #48: its schema lands first' },
  { name: 'a quiet gate on hold reads ON HOLD (the controller put it on hold)', task: () => shape(49, { lifecycle: 'HOLD', gate: { role: 'G1', id: 'g1-49-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open', host: 'codex-app' } }),
    journal: null, status: 'ON HOLD', waiting: 'On hold' },
  { name: 'a quiet gate whose task waits on the owner\'s UAT reads IN PROGRESS with that fact (a live gate assignment)', task: () => shape(50, { gate: { role: 'G2', id: 'g2-50-review', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open' },
    pr: { number: 500, state: 'OPEN', head: SHA }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-50/RUN.md' } }),
    journal: T0 - 26 * HOUR, status: 'WORKING · IN PROGRESS', waiting: 'Owner: UAT on PR #500 owed' },
  // #1467 row 30: an owner test that waits for a deploy is not the owner's yet; its free-text blocker is the
  // controller's to make readable, as for any other note.
  { name: 'red-first (#1467 row 30): the owner\'s UAT waiting on a free-text blocker reads as that note, not as the owner\'s',
    task: () => shape(51, { pr: { number: 510, state: 'MERGED', head: SHA }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-51/RUN.md' },
      blockers: ['waits for the next release copy to be deployed'], rows: { ticked: 2, total: 3 } }),
    status: 'NEXT UP', waiting: 'Note: waits for the next release copy to be deployed (replace with a readable blocker)' },
  // The same for a decision the task waits on the owner for: a blocker other than the owner's own record
  // holds it, so the cell names that blocker. It stays BLOCKED, never a free lane's pick (G2 round-3
  // M1): free text is the controller's note, a met prerequisite or a stopped gate changes nothing.
  { name: 'red-first (#1467 row 30 G2 Low): an owner decision a free-text blocker holds reads as that blocker, a note to make readable',
    task: () => shape(53, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the release copy', blockers: ['Laptop offline'] }),
    status: 'BLOCKED', waiting: 'Blocked: Laptop offline' },
  { name: 'red-first (#1467 row 30 G2 M1): an owner decision a met readable blocker holds stays blocked, not Ready',
    task: () => shape(56, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the release copy', blockers: ['pr #560: the release copy is built first'] }),
    unblocked: true, status: 'BLOCKED', waiting: 'Blocked: pr #560: the release copy is built first' },
  { name: 'red-first (#1467 row 30 G2 M1): an owner decision a free-text blocker holds, its G1 interrupted, stays blocked',
    task: () => shape(57, { lifecycle: 'WAITING_OWNER', gate: { role: 'G1', id: 'g1-57-build', state: 'INTERRUPTED', session: 'closed' }, next: 'Owner: pick the release copy', blockers: ['Laptop offline'] }),
    status: 'BLOCKED', waiting: 'Blocked: Laptop offline' },
  { name: 'red-first (#1467 row 30 G2 Low): an owner decision a readable blocker holds reads as that blocker',
    task: () => shape(54, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the release copy', blockers: ['pr #540: the release copy is built first'] }),
    status: 'BLOCKED', waiting: 'Blocked: pr #540: the release copy is built first' },
  { name: 'an owner decision on a task whose blocker is the owner\'s own record stays the owner\'s',
    task: () => shape(55, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the release copy', blockers: ['owner #2 after 2026-11-01: the owner picks the laptop'] }),
    status: 'BLOCKED', waiting: 'Owner: pick the release copy' },
  { name: 'red-first (revision 2): G1 just returned, session open, checkpoint 38 min ago, a note listed (SQAG #334 at 17:00Z)',
    task: () => shape(334, { gate: { role: 'G1', id: 'g1-334-s5', state: 'SUBMITTED', at: T0 - 92 * MIN, session: 'open' }, pr: { number: 471, state: 'OPEN', head: SHA },
      uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'STARTED', at_head: SHA, evidence: 'Local parts passed; the installed part runs on the next release copy.' }, blockers: [NOTE_334], rows: { ticked: 2, total: 7 } }),
    journal: T0 - 38 * MIN, status: 'WORKING · IN PROGRESS', waiting: 'G1 returned, controller\'s step' },
  { name: 'G2 returned 3 h ago, session open (#1466 at 17:00Z)', task: () => shape(1466, { gate: { role: 'G2', id: 'g2-1466-r4', state: 'SUBMITTED', session: 'open' } }), journal: T0 - 3 * HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'G2 returned, controller\'s step' },
  { name: 'G2 returned 10 h ago, session open (#1466 at 23:55Z): past the hand-off', task: () => shape(1466, { gate: { role: 'G2', id: 'g2-1466-r4', state: 'SUBMITTED', at: T0 - 12 * HOUR, session: 'open' } }), journal: T0 - 10 * HOUR,
    status: 'NEXT UP', waiting: 'G2 returned, controller\'s step' },
  { name: 'G1 returned 38 min ago with its session closed', task: () => shape(8, { gate: { role: 'G1', id: 'g1-8-build', state: 'SUBMITTED', session: 'closed', closedAt: T0 - 30 * MIN } }), journal: T0 - 38 * MIN,
    status: 'NEXT UP', waiting: 'G1 returned, controller\'s step' },
  { name: 'gate interrupted, no blocker (#1467)', task: () => shape(1467, { gate: { role: 'G2', id: 'g2-1467-review', state: 'INTERRUPTED', session: 'closed' } }),
    status: 'NEXT UP', waiting: 'G2 interrupted' },
  { name: 'gate active, its session closed (#827)', task: () => shape(827, { gate: { role: 'G1', id: 'g1-827-build', state: 'ACTIVE', session: 'closed' } }), journal: T0 - 2 * HOUR,
    status: 'NEXT UP', waiting: 'G1 active, session closed' },
  // #1808 S2 matrix M1-M6: the rows chore needs an open ROWS_UNTICKED for the task (rowsDue: a merged PR's
  // rows wait to be ticked or named); rows left after a merge with none are rows nobody built yet, lane work.
  // Red on main: M2 and M6 read `Merged; 5 of 7 rows not ticked`, the rows chore the pick skips.
  { name: 'red-first (#1808 S2 M6): set back to planned after a merge, rows 2 of 7, no ROWS_UNTICKED (#1030)', task: () => shape(1030, { lifecycle: 'PLANNED', gate: { role: 'G1', id: 'g1-1030-a', state: 'RETIRED', session: 'closed' }, pr: { number: 1040, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 7 } }),
    status: 'ON HOLD', waiting: 'Set back to planned' },
  { name: '#1808 S2 M6: set back to planned after a merge, rows 2 of 7, an open ROWS_UNTICKED', task: () => shape(1031, { lifecycle: 'PLANNED', gate: { role: 'G1', id: 'g1-1031-a', state: 'RETIRED', session: 'closed' }, pr: { number: 1041, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 7 } }),
    rowsDue: true, status: 'ON HOLD', waiting: 'Merged; 5 of 7 rows not ticked' },
  { name: '#1808 S2 M1: merged, rows 1 of 3, an open ROWS_UNTICKED (#1258 on 8 Dec)', task: () => shape(1258, { pr: { number: 1845, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }),
    rowsDue: true, status: 'NEXT UP', waiting: 'Merged; 2 of 3 rows not ticked' },
  { name: 'red-first (#1808 S2 M2): merged, rows 1 of 3, no ROWS_UNTICKED (#466 on 7 Dec)', task: () => shape(466, { pr: { number: 1822, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }),
    status: 'NEXT UP', waiting: 'Merged; 2 of 3 rows left to build' },
  { name: 'red-first (#1808 S2 M2): an earlier PR merged, the tracked one closed, rows 2 of 5, no ROWS_UNTICKED', task: () => shape(1005, { pr: { number: 1866, state: 'CLOSED', head: SHA }, prs: [{ number: 1866, state: 'CLOSED', merge_sha: null }, { number: 1865, state: 'MERGED', merge_sha: SHA }], rows: { ticked: 2, total: 5 } }),
    status: 'NEXT UP', waiting: 'Merged; 3 of 5 rows left to build' },
  { name: '#1808 S2 M5: nothing merged, rows 0 of 3, an open ROWS_UNTICKED', task: () => shape(1006, { rows: { ticked: 0, total: 3 } }),
    rowsDue: true, status: 'NEXT UP', waiting: 'Nobody on it' },
  { name: 'leftover live gate on a finished task (#1424)', task: () => shape(1424, { lifecycle: 'DONE', gate: { role: 'G1', id: 'g1-1424-build', session: 'open' } }),
    status: 'COMPLETED', waiting: '-' },
  { name: 'rows 3 of 3, task PR merged, nothing owed (#1390, SQAG #442)', task: () => shape(442, { gate: { role: 'G2', id: 'g2-442-450', state: 'RETIRED', session: 'closed' }, pr: { number: 450, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }),
    status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Controller: close it' },
  { name: 'rows 3 of 3, task PR merged, the close handed to the owner (#1808 row 145)', task: () => shape(9, { pr: { number: 90, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }),
    closeHanded: true, status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Owner: OK to close' },
  { name: 'rows 3 of 3, task PR merged, a leftover G1 whose session closed (#1390 on 3 Dec)', task: () => shape(1390, { gate: { role: 'G1', id: 'g1-1390-build', state: 'ACTIVE', session: 'closed' },
    pr: { number: 1400, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }), journal: T0 - 30 * HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Controller: close it; quiet since 2026-12-01 19:00 SGT' },
  { name: 'rows 2 of 2, task PR merged, kept open on purpose (#1467 sign-off row)', task: () => {
      const task = shape(1467, { pr: { number: 1561, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 } });
      task.doc.private = { ...task.doc.private, keep_open: { reason: 'later rows land in the next slice', at: iso(T0 - HOUR), covers: [1561] } };
      assert.deepEqual(state.validateChild(task.doc), []);
      return task;
    },
    status: 'WORKING · IN PROGRESS', waiting: 'Kept open: later rows land in the next slice' },
  { name: 'no rows counted, task PR merged, nothing owed', task: () => shape(9, { pr: { number: 90, state: 'MERGED', head: SHA } }),
    status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Controller: close it' },
  // Row 14's middle case (#1390 on 3 Dec): the owner test sat only in the merged PR's `UAT:` line. Red on
  // e1a1bcf: the cell read `Controller: close it`.
  { name: 'every row ticked, task PR merged, its UAT line still owes the owner test (#1390)', task: () => shape(1390, { pr: { number: 1400, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }),
    owedMerged: new Map([[1390, 1400]]), status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Owner: UAT on PR #1400 (its UAT line)' },
  { name: 'every row ticked, the owner owes the UAT', task: () => shape(10, { pr: { number: 100, state: 'MERGED', head: SHA }, rows: { ticked: 4, total: 4 }, uat: { state: 'PENDING', at_head: SHA },
    agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/g1-10/UAT.md' } }),
    status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Owner: UAT on PR #100' },
  { name: 'every row ticked, waiting for a release', task: () => shape(11, { pr: { number: 110, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 }, blockers: ['toolkit 3.227.0: the fix ships in the next release'] }),
    status: 'WORKING · IN PROGRESS', waiting: 'Sign-off due: Release 3.227.0' },
  { name: 'rows left, the agent owes the UAT (SQAG #167)', task: () => shape(167, { gate: { role: 'G2', id: 'g2-167-s6', state: 'RETIRED', session: 'closed' }, pr: { number: 428, state: 'MERGED', head: SHA },
    rows: { ticked: 0, total: 4 }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'STARTED', at_head: SHA, evidence: 'Local part passed at this head.' } }),
    status: 'NEXT UP', waiting: 'Agent: UAT on PR #428 owed, started' },
  { name: 'agent UAT started 2 h ago', task: () => shape(12, { pr: { number: 120, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 2 }, uat: { state: 'PENDING', at_head: SHA },
    agent: { state: 'STARTED', at_head: SHA, evidence: 'evidence/uat-12/RUN.md', at: iso(T0 - 2 * HOUR) } }),
    status: 'WORKING · IN PROGRESS', waiting: 'Agent: UAT on PR #120' },
  { name: 'a readable prerequisite not met (#1265 on task #1331)', task: () => shape(1265, { gate: { role: 'G1', id: 'g1-1265-s1', state: 'INTERRUPTED', session: 'closed' }, blockers: ['task #1331: the handover work lands first'] }),
    status: 'BLOCKED', waiting: 'Blocked: task #1331: the handover work lands first' },
  { name: 'its prerequisite met, UNBLOCKED open (#1256 after #1592 closed)', task: () => shape(1256, { gate: { role: 'G1', id: 'g1-1256-audit', session: 'closed' }, blockers: ['task #1592: automation reruns setup first'] }),
    journal: null, unblocked: true, status: 'NEXT UP', waiting: 'Ready: task #1592 met' },
  { name: 'free-text blocker only (SQAG #390)', task: () => shape(390, { blockers: ['after Alpha2'] }),
    status: 'NEXT UP', waiting: 'Note: after Alpha2 (replace with a readable blocker)' },
  { name: 'its open task PR passed review at its head, nobody on it', task: () => shape(51, { pr: { number: 510, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } }),
    status: 'WORKING · IN PROGRESS', waiting: 'Merge due: PR #510' },
  // #1467 S2 round cap: a round-2 PASS whose findings have no DONE WHEN row is the controller's chore (write
  // the rows), never a fix round for the builder.
  { name: 'its open task PR passed round-2 review with findings that have no row', task: () => shape(52, { pr: { number: 520, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } }),
    reviewHeld: new Map([[`520:${SHA}`, { number: 520, head: SHA, verdict: 'PASS', state: 'rows', round: 2, unrowed: ['L1', 'M1'] }]]),
    status: 'WORKING · IN PROGRESS', waiting: 'Rows due: PR #520 (its round-2 G2 findings L1, M1 need DONE WHEN rows; no fix round)' },
  { name: 'G1 waiting on the owner, session closed, the owner paused the lane (SQAG #306 at 17:00Z)',
    task: () => shape(306, { gate: { role: 'G1', id: 'g1-306-d', state: 'WAITING_OWNER', session: 'closed', closedAt: T0 - 37 * MIN }, pr: { number: 469, state: 'MERGED', head: SHA }, rows: { ticked: 0, total: 8 }, next: NEXT_306 }),
    journal: T0 - 56 * MIN, status: 'BLOCKED', waiting: `Owner: ${NEXT_306.slice(0, 117)}...` },
  { name: 'G0 waiting on the owner for scope, session open, checkpoint 1 h ago', task: () => shape(13, { gate: { role: 'G0', id: 'g0-13-plan', state: 'WAITING_OWNER', session: 'open' } }), journal: T0 - HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'G0, then Owner: decision' },
  { name: 'G0 waiting on the owner, hand-off over', task: () => shape(14, { gate: { role: 'G0', id: 'g0-14-plan', state: 'WAITING_OWNER', session: 'open' } }), journal: T0 - 8 * HOUR,
    status: 'BLOCKED', waiting: 'Owner: decision' },
  { name: 'another open task blocks it, its gate bound (INT-TK421-1759)', task: () => shape(15, { gate: { role: 'G1', id: 'g1-15-build', state: 'ACTIVE', session: 'open' }, blockers: ['task #16: its schema lands first'] }), journal: T0 - HOUR,
    status: 'BLOCKED', waiting: 'Blocked: task #16: its schema lands first; G1 still at work' },
  { name: 'a bound gate outranks any other blocker', task: () => shape(15, { gate: { role: 'G1', id: 'g1-15-build', state: 'ACTIVE', session: 'open' }, blockers: ['pr #16: its schema lands first'] }), journal: T0 - HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'G1, then Blocked: pr #16: its schema lands first' },
  { name: 'an older assignment with no session entry, bound an hour ago', task: () => shape(17, { gate: { role: 'G1', id: 'g1-17-build', state: 'ACTIVE', session: 'none' } }), journal: T0 - HOUR,
    status: 'WORKING · IN PROGRESS', waiting: 'G1' },
  { name: 'never started, after an open task', task: () => shape(18, { lifecycle: 'PLANNED', after: [1678] }),
    status: 'QUEUED', waiting: 'waits on #1678' },
  { name: 'never started, after a finished task', task: () => shape(19, { lifecycle: 'PLANNED', after: [1592] }), finished: [1592],
    status: 'QUEUED', waiting: '-' },
];

for (const row of MATRIX) test(`closure matrix: ${row.name} reads ${row.status} / ${row.waiting}`, () => {
  const task = row.task();
  const facts = factsFor(task, { journal: row.journal, unblocked: row.unblocked, finished: row.finished, owedMerged: row.owedMerged, reviewHeld: row.reviewHeld, rowsDue: row.rowsDue, closeHanded: row.closeHanded });
  assert.equal(state.statusCell(task.outcome, task.doc, facts), row.status);
  assert.equal(state.waitingCell(task.outcome, task.doc, facts), row.waiting);
});

test('every started open task reads exactly one started status with a reason; a month on, IN PROGRESS only as a quiet gate the controller is to confirm', () => {
  for (const row of MATRIX) {
    const task = row.task();
    const facts = factsFor(task, { journal: row.journal, unblocked: row.unblocked, finished: row.finished, owedMerged: row.owedMerged, reviewHeld: row.reviewHeld, rowsDue: row.rowsDue, closeHanded: row.closeHanded });
    const status = state.statusCell(task.outcome, task.doc, facts);
    if (!state.isFinished(task.outcome, task.doc) && state.taskStarted(task.doc)) {
      assert.ok(['WORKING · IN PROGRESS', 'NEXT UP', 'BLOCKED', 'ON HOLD'].includes(status), `${row.name}: ${status}`);
      assert.notEqual(state.waitingCell(task.outcome, task.doc, facts), '-', row.name);
    }
    // The same task a month on, with no new checkpoint, launch or agent UAT start: the board never moves a
    // quiet gate out of IN PROGRESS by itself (INT-TK421-1520), so a row read at work is only that; any other
    // IN PROGRESS row has live work (INT-TK1808-1), a live gate assignment or an open pull request of its own, or
    // its sign-off due (INT-TK1808-14).
    const later = { ...facts, now: T0 + 30 * 24 * HOUR };
    const read = state.taskBand(task.outcome, task.doc, later);
    if (read.status === 'WORKING · IN PROGRESS' && read.atWork) {
      assert.match(read.reason, /^G\d quiet since .+ SGT, controller to confirm$/, `${row.name} a month later`);
      assert.ok(state.quietGate(task.outcome, task.doc, later), row.name);
    } else if (read.status === 'WORKING · IN PROGRESS' && !read.signOff) {
      assert.ok(['ASSIGNED', 'ACTIVE'].includes(task.doc.gate?.state) || [task.doc.pr, ...(task.doc.prs || [])].some(pr => ['OPEN', 'DRAFT'].includes(pr?.state)), `${row.name} a month later has live work`);
    }
  }
});

// Controller chores never take a lane (INT-TK421-1529, #1467 S6): a task whose next step is the
// controller's own (merge due, a returned gate, a quiet gate to confirm, a free-text note to rewrite, rows to
// tick after a merge, a close) is never the free-lane pick and holds no lane. controllerChore is the one test
// of that, read off the status rule; every other row is lane work or someone else's step (null). Red-first:
// there was no such test, so the pick took a merge due or a returned gate as a lane's work.
const CHORES = new Map([
  ['G0 assigned 25 h ago, launched, never bound', 'quiet'],
  ['red-first (#1808 row 258): G0 assigned 4 h ago, launched, never bound', 'quiet'],
  ['red-first (#1808 row 258): G1 active, last checkpoint just over 3 h ago', 'quiet'],
  ['G2 active, last checkpoint 49 h ago (#1599)', 'quiet'],
  ['Projects thread G1 launched 25 h ago, never seen since: quiet, still IN PROGRESS', 'quiet'],
  ['Codex G1 returned by return --record, no journal', 'returned'],
  ['red-first (revision 2): G1 just returned, session open, checkpoint 38 min ago, a note listed (SQAG #334 at 17:00Z)', 'returned'],
  ['G2 returned 3 h ago, session open (#1466 at 17:00Z)', 'returned'],
  ['G2 returned 10 h ago, session open (#1466 at 23:55Z): past the hand-off', 'returned'],
  ['G1 returned 38 min ago with its session closed', 'returned'],
  ['#1808 S2 M6: set back to planned after a merge, rows 2 of 7, an open ROWS_UNTICKED', 'rows'],
  ['#1808 S2 M1: merged, rows 1 of 3, an open ROWS_UNTICKED (#1258 on 8 Dec)', 'rows'],
  ['rows 3 of 3, task PR merged, nothing owed (#1390, SQAG #442)', 'close'],
  ['rows 3 of 3, task PR merged, a leftover G1 whose session closed (#1390 on 3 Dec)', 'close'],
  ['no rows counted, task PR merged, nothing owed', 'close'],
  ['free-text blocker only (SQAG #390)', 'note'],
  ['red-first (#1467 row 30 G2 Low): an owner decision a free-text blocker holds reads as that blocker, a note to make readable', 'note'],
  ['red-first (#1467 row 30 G2 M1): an owner decision a free-text blocker holds, its G1 interrupted, stays blocked', 'note'],
  ['red-first (#1467 row 30): the owner\'s UAT waiting on a free-text blocker reads as that note, not as the owner\'s', 'note'],
  ['its open task PR passed review at its head, nobody on it', 'merge'],
  ['its open task PR passed round-2 review with findings that have no row', 'findings'],
]);
test('red-first (INT-TK421-1529): controllerChore names the chore a task\'s next step is, and null for lane work or anyone else\'s step', () => {
  for (const name of CHORES.keys()) assert.ok(MATRIX.some(row => row.name === name), `a matrix row named ${name}`);
  assert.deepEqual([...new Set(CHORES.values())].sort(), Object.keys(state.CONTROLLER_CHORES).sort(), 'every chore kind is shown by a real shape');
  for (const row of MATRIX) {
    const task = row.task();
    const facts = factsFor(task, { journal: row.journal, unblocked: row.unblocked, finished: row.finished, owedMerged: row.owedMerged, reviewHeld: row.reviewHeld, rowsDue: row.rowsDue, closeHanded: row.closeHanded });
    const chore = state.controllerChore(task.outcome, task.doc, facts);
    assert.equal(chore?.kind ?? null, CHORES.get(row.name) ?? null, row.name);
    if (chore) assert.equal(chore.step, state.CONTROLLER_CHORES[chore.kind], row.name);
  }
});

test('red-first (#1467 row 30 G2 M1): an owner decision a blocker holds is never a free lane\'s pick', () => {
  for (const issue of [53, 54, 56, 57]) {
    const row = MATRIX.find(entry => entry.task().outcome.issue === issue);
    const task = row.task();
    const facts = factsFor(task, { journal: row.journal, unblocked: row.unblocked });
    const parent = { outcomes: [task.outcome] };
    const docs = new Map([[issue, task.doc]]);
    assert.equal(state.freeLanePick(parent, docs, facts), null, row.name);
  }
});

// Unblocks seen at the next turn (INT-TK421-1529, #1467 S6): the tasks a cleared prerequisite would free,
// for the attention cache, so the controller's turn end reads just those prerequisites live. Red-first: no
// such list existed, so a task freed between sweeps waited for the next sweep's UNBLOCKED.
test('red-first: prerequisiteWaits lists each task waiting only on a close or a merge, and nothing a live read cannot settle', () => {
  const tasks = [
    shape(2, { lifecycle: 'PLANNED', after: [9] }),
    shape(3, { blockers: ['task #9: its schema lands first', 'pr #77: the reader ships first'] }),
    shape(4, { blockers: ['toolkit 3.300.0: the fix ships first'] }),
    shape(5, { blockers: ['task #9: first', 'after the design review'] }),
    shape(6, { gate: { role: 'G1', id: 'g1-6-build', state: 'ACTIVE', session: 'open' }, blockers: ['task #9: first'] }),
    shape(7, { blockers: ['task #9: first'] }),
    shape(8, { lifecycle: 'PLANNED', after: [10] }),
    shape(9),
    shape(10, { lifecycle: 'DONE' }),
    shape(11, { gate: { role: 'G1', id: 'g1-11-build', state: 'INTERRUPTED', session: 'closed' }, blockers: ['pr #78: first'] }),
  ];
  const parent = { outcomes: tasks.map(task => task.outcome), attention: [{ id: 'a'.repeat(12), code: 'UNBLOCKED', issue: 7, state: 'new', changed_at: iso(T0) }] };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  assert.deepEqual(state.prerequisiteWaits(parent, docs, { now: T0 }), [
    { issue: 2, on: [{ kind: 'task', number: 9 }] },
    { issue: 3, on: [{ kind: 'task', number: 9 }, { kind: 'pr', number: 77 }] },
    { issue: 11, on: [{ kind: 'pr', number: 78 }] },
  ], 'a toolkit or free-text blocker, a gate at work, a standing UNBLOCKED and a finished prerequisite leave a task out');
  assert.deepEqual(state.prerequisiteWaits(parent, docs, { now: T0, limit: 1 }).map(entry => entry.issue), [2, 11], 'more prerequisites than the limit: left to the sweep');
  assert.deepEqual(state.prerequisiteWaits(parent, new Map([[3, docs.get(3)]]), { now: T0 }), [{ issue: 3, on: [{ kind: 'task', number: 9 }, { kind: 'pr', number: 77 }] }], 'one task\'s entry, as a patch writes it');
});

// #1467 R2 (row 49): a wait on the task's own pull request (its tracked PR or one it lists) is marked
// `own`, so the controller's turn end says the task continues in its own lane, never the next free lane.
// Red on main: no wait said whose pull request it was.
test('red-first (#1467 R2, row 49): prerequisiteWaits marks a wait on the task\'s own pull request', () => {
  const tasks = [
    shape(3, { pr: { number: 77, state: 'OPEN', head: SHA }, blockers: ['pr #77: waits for the owner\'s merge card', 'pr #78: the other task lands first'] }),
    shape(4, { pr: { number: 80, state: 'MERGED', head: SHA }, prs: [{ number: 79, state: 'OPEN', merge_sha: null }, { number: 80, state: 'MERGED', merge_sha: SHA }], blockers: ['pr #79: lands first'] }),
    shape(5, { blockers: ['pr #81: another task\'s pull request', 'task #9: first'] }),
    shape(9),
  ];
  const parent = { outcomes: tasks.map(task => task.outcome), attention: [] };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  assert.deepEqual(state.prerequisiteWaits(parent, docs, { now: T0 }), [
    { issue: 3, on: [{ kind: 'pr', number: 77, own: true }, { kind: 'pr', number: 78 }] },
    { issue: 4, on: [{ kind: 'pr', number: 79, own: true }] },
    { issue: 5, on: [{ kind: 'pr', number: 81 }, { kind: 'task', number: 9 }] },
  ]);
  // The cache keeps the mark, and refuses a mark that is not `true` on a pull request wait.
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  assert.deepEqual(cache.waitsOf([{ issue: 3, on: [{ kind: 'pr', number: 77, own: true }, { kind: 'task', number: 9 }] }]), [{ issue: 3, on: [{ kind: 'pr', number: 77, own: true }, { kind: 'task', number: 9 }] }]);
  for (const bad of [{ kind: 'pr', number: 77, own: false }, { kind: 'pr', number: 77, own: 'yes' }, { kind: 'task', number: 9, own: true }]) assert.equal(cache.waitsOf([{ issue: 3, on: [bad] }]), null, JSON.stringify(bad));
});

test('a board read that left out a live gate\'s journal throws instead of reading the task idle', () => {
  const task = shape(20, { gate: { role: 'G1', id: 'g1-20-build', state: 'ACTIVE', session: 'open' } });
  assert.throws(() => state.statusCell(task.outcome, task.doc, factsFor(task)), /no journal read for #20 assignment g1-20-build/);
  assert.throws(() => state.statusCell(task.outcome, task.doc, { ...factsFor(task, { journal: T0 }), journals: new Map([[20, new Map([['g1-20-other', iso(T0)]])]]) }), /no journal read/);
});

test('boardFacts reads the UNBLOCKED findings still standing (open or disposed, #1256 on 3 Dec) and the finished tasks, and needs a clock', () => {
  const open = shape(21, { blockers: ['task #22: first'] });
  const done = shape(22, { lifecycle: 'DONE' });
  const parent = { outcomes: [open.outcome, done.outcome], attention: [
    { id: 'a'.repeat(12), code: 'UNBLOCKED', issue: 21, state: 'new', changed_at: iso(T0) }, { id: 'b'.repeat(12), code: 'UNBLOCKED', issue: 23, state: 'resolved', changed_at: iso(T0) },
    { id: 'c'.repeat(12), code: 'UNBLOCKED', issue: 24, state: 'disposed', changed_at: iso(T0) }] };
  const facts = state.boardFacts(parent, new Map([[21, open.doc], [22, done.doc]]), { now: iso(T0) });
  assert.deepEqual([...facts.unblocked], [21, 24], 'a disposed one still says the blockers are met; a resolved one does not');
  assert.deepEqual([...facts.finished], [22]);
  assert.equal(facts.now, T0);
  assert.throws(() => state.boardFacts(parent, new Map(), {}), /needs the time/);
});

// #1808 S2: rowsDue reads ROWS_UNTICKED in the open states only (new, acknowledged), unlike `unblocked`: a
// disposed one means the controller chose to leave those rows, so it keeps no chore. Red on main: no rowsDue.
test('red-first (#1808 S2): boardFacts reads rowsDue from the open ROWS_UNTICKED findings only', () => {
  const at = iso(T0);
  const parent = { outcomes: [], attention: [
    { id: 'a'.repeat(12), code: 'ROWS_UNTICKED', issue: 31, state: 'new', changed_at: at }, { id: 'b'.repeat(12), code: 'ROWS_UNTICKED', issue: 32, state: 'acknowledged', changed_at: at },
    { id: 'c'.repeat(12), code: 'ROWS_UNTICKED', issue: 33, state: 'disposed', changed_at: at }, { id: 'd'.repeat(12), code: 'ROWS_UNTICKED', issue: 34, state: 'resolved', changed_at: at },
    { id: 'e'.repeat(12), code: 'CLOSED_ROWS_UNTICKED', issue: 35, state: 'new', changed_at: at }] };
  assert.deepEqual([...state.boardFacts(parent, new Map(), { now: at }).rowsDue], [31, 32]);
  assert.deepEqual([...state.boardFacts({ outcomes: [] }, new Map(), { now: at }).rowsDue], [], 'no attention, no rows due');
});

// --- Part 2: through the real reconcile pass --------------------------------------------------------

const holder = { session: 'fixture-controller', prefix: 'TEST-' };

// `readers`: the binding's min_toolkit reads the codes and keys added after the readers-first release.
function fixture(tasks, { readers = false } = {}) {
  const github = new FakeGitHub({ repository: REPO, store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], ...(readers ? { min_toolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE } : {}) };
  const outcomes = tasks.map(({ lifecycle: _lifecycle, ...task }, i) => ({ class: 'COMMITTED', parent: 1, order: i + 1, ...task }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1, body: '' });
  let now = T0 - 6 * HOUR;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock, readers });
  store.write('parent', 1, placed(state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {})), { sha: null, previous: null });
  for (const [i, outcome] of outcomes.entries()) {
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = tasks[i].lifecycle || 'PLANNED';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const rows = () => github.issues.get(1).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim().replace(/ · \d+ lanes?$/, ''))); // The lane count has its own test (#1808 row 193).
  const at = ms => { now = ms; };
  // A gate assigned at `when` and launched in a Claude Code session.
  const launch = (n, { assignment, role, when }) => { at(when); mutate(n, doc => state.recordGateSession(state.assignGate(doc, { assignment, role, now: clock() }), { assignment, host: 'claude-code' })); };
  // The gate's session writes a checkpoint journal at `when` (its bind), and with `returned` its return.
  const journal = (n, { assignment, when, returned = false, seq = 1 }) => {
    at(when);
    const doc = { ...checkpoint.newJournal({ repository: REPO, issue: n, assignment, hash: '1'.repeat(16) }), seq,
      returns: returned ? [{ return_id: `${assignment}-r1`, verdict_requested: 'ACCEPT', at_head: SHA, next_action: 'Controller: consume the return', blockers: [] }] : [] };
    const name = `${assignment}--${'1'.repeat(16)}.json`;
    const previous = store.readJournal(n, name);
    store.writeJournal(n, name, doc, { sha: previous.sha || null, previous: previous.doc || null });
  };
  return { github, store, pass, run: (options = {}) => pass().run({ apply: true, ...options }), mutate, rows, row: n => rows().find(([issue]) => issue === `#${n}`),
    parent: () => store.read('parent', 1).doc, child: n => store.read('child', n).doc, at, launch, journal, body: () => github.issues.get(1).body,
    graph: () => github.issues.get(1).body.split('# PROGRAMME GRAPH')[1] };
}

test('red-first (SQAG #334 on 2 Dec): a G1 that returned 38 min ago with its session open reads WORKING · IN PROGRESS through the sweep; 7 hours on it reads NEXT UP', () => {
  const f = fixture([{ issue: 334, lifecycle: 'ACTIVE' }]);
  f.launch(334, { assignment: 'g1-334-s5', role: 'G1', when: T0 - 92 * MIN });
  f.journal(334, { assignment: 'g1-334-s5', when: T0 - 80 * MIN });
  f.journal(334, { assignment: 'g1-334-s5', when: T0 - 38 * MIN, returned: true, seq: 2 });
  f.mutate(334, () => ({ blockers: [NOTE_334] }));
  f.at(T0);
  f.run();
  assert.equal(f.child(334).gate.state, 'SUBMITTED', 'the pass folded the return');
  assert.deepEqual(f.row(334), ['#334', 'WORKING · IN PROGRESS', 'G1 returned, controller\'s step']);
  f.at(T0 + 7 * HOUR);
  f.run();
  assert.deepEqual(f.row(334), ['#334', 'NEXT UP', 'G1 returned, controller\'s step']);
});

test('#1466 on 2 Dec: a G2 that returned 3 h ago with its session open is the lane\'s hand-off (IN PROGRESS, not idle); 10 h after it, NEXT UP and TASK_IDLE', () => {
  const f = fixture([{ issue: 1466, lifecycle: 'ACTIVE' }]);
  f.launch(1466, { assignment: 'g2-1466-r4', role: 'G2', when: T0 - 5 * HOUR });
  f.journal(1466, { assignment: 'g2-1466-r4', when: T0 - 4 * HOUR });
  f.journal(1466, { assignment: 'g2-1466-r4', when: T0 - 3 * HOUR, returned: true, seq: 2 });
  f.at(T0);
  f.run();
  assert.deepEqual(f.row(1466), ['#1466', 'WORKING · IN PROGRESS', 'G2 returned, controller\'s step']);
  const idle = () => state.openFindings(f.parent().attention).some(entry => entry.code === 'TASK_IDLE' && entry.issue === 1466);
  assert.equal(idle(), false, 'a live hand-off is not still');
  f.at(T0 + 7 * HOUR);
  f.run();
  assert.deepEqual(f.row(1466), ['#1466', 'NEXT UP', 'G2 returned, controller\'s step']);
  assert.equal(idle(), true, 'TASK_IDLE names the quiet hand-off');
});

test('the sweep reads the journals: a bound G0 is IN PROGRESS, one parked a day IN PROGRESS for the controller to confirm, a finished task\'s leftover gate COMPLETED; the open rows go by queue number', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4, lifecycle: 'ACTIVE' }, { issue: 5 }, { issue: 6, lifecycle: 'ACTIVE' }, { issue: 7, lifecycle: 'ACTIVE' }]);
  f.launch(2, { assignment: 'g0-2-plan', role: 'G0', when: T0 - 28 * HOUR });
  f.launch(3, { assignment: 'g0-3-plan', role: 'G0', when: T0 - 3 * HOUR });
  f.journal(3, { assignment: 'g0-3-plan', when: T0 - 10 * MIN });
  f.mutate(4, () => ({ blockers: ['task #5: the schema lands first'] }));
  f.github.addPr(60, { head: SHA, body: 'Refs #6', merged: true, mergedAt: iso(T0 - 2 * HOUR) });
  f.mutate(6, doc => ({ pr: { ...doc.pr, number: 60 } }));
  f.launch(7, { assignment: 'g1-7-build', role: 'G1', when: T0 - 5 * HOUR });
  f.mutate(7, () => ({ lifecycle: 'DONE' }));
  f.github.issues.get(7).state = 'closed';
  f.at(T0);
  f.run();
  assert.deepEqual(f.rows().map(([issue, status, waiting]) => `${issue} ${status} ${waiting}`), [
    '#2 WORKING · IN PROGRESS G0 quiet since 2026-12-01 21:00 SGT, controller to confirm',
    '#3 WORKING · IN PROGRESS G0',
    '#4 BLOCKED Blocked: task #5: the schema lands first',
    '#5 QUEUED -',
    '#6 WORKING · IN PROGRESS Sign-off due: Controller: close it',
    '#7 COMPLETED -',
  ]);
  const body = f.body();
  const current = body.split('**In progress**')[1].split('\n\n')[0].trim().split('\n');
  assert.deepEqual(current, ['- #2 Issue 2 · G0 quiet since 2026-12-01 21:00 SGT, controller to confirm', '- #3 Issue 3 · G0', '- #6 Issue 6 · Sign-off due: Controller: close it'], 'CURRENT lists the IN PROGRESS rows, the quiet one with its marker');
  assert.match(body, /Holds: 1 /, 'the blocked row is a hold');
  assert.match(body, /Order: every open task by Queue #, lowest first, whatever its status/);
});

// #1808 row 56 (INT-TK421-1744, -1783): the open rows follow the tasks' own queue numbers, never the status or the
// last update, and tasks at work show theirs too.
test('row 56: the open rows follow the queue numbers, not the status or the last update, and every one shows its own', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE', order: 4 }, { issue: 3, lifecycle: 'ACTIVE', order: 2 }, { issue: 4, lifecycle: 'ACTIVE', order: 3 },
    { issue: 5, lifecycle: 'ACTIVE', order: 1 }, { issue: 6, order: 6 }, { issue: 7, order: 5 }]);
  f.at(T0 - 5 * HOUR);
  f.run();
  // In each status the higher-numbered row is updated last, so the last update would put it first.
  f.at(T0 - 4 * HOUR);
  f.mutate(3, () => ({ blockers: ['after Beta'] }));
  f.at(T0 - 3 * HOUR);
  f.mutate(2, () => ({ blockers: ['after Alpha2'] }));
  f.launch(5, { assignment: 'g1-5-build', role: 'G1', when: T0 - 2 * HOUR });
  f.journal(5, { assignment: 'g1-5-build', when: T0 - 2 * HOUR });
  f.launch(4, { assignment: 'g1-4-build', role: 'G1', when: T0 - HOUR });
  f.journal(4, { assignment: 'g1-4-build', when: T0 - HOUR });
  f.at(T0);
  f.run();
  const table = () => f.body().split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|'));
  assert.deepEqual(table().map(cells => `${cells[2]} ${cells[3]} ${cells[6]}`), [
    '#5 WORKING · IN PROGRESS · 1 lane 1',
    '#3 NEXT UP 2',
    '#4 WORKING · IN PROGRESS · 1 lane 3',
    '#2 NEXT UP 4',
    '#7 QUEUED 5',
    '#6 QUEUED 6',
  ]);
  const current = f.body().split('**In progress**')[1].split('\n\n')[0].trim().split('\n');
  assert.deepEqual(current.map(line => line.split(' ')[1]), ['#5', '#4'], 'CURRENT lists the rows at work in the same order');
  assert.match(f.body(), /Order: every open task by Queue #, lowest first, whatever its status/);
  // A later update never moves a row.
  f.at(T0 + 10 * MIN);
  f.mutate(2, () => ({ blockers: ['after Alpha3'] }));
  f.run();
  assert.deepEqual(table().map(cells => cells[2]), ['#5', '#3', '#4', '#2', '#7', '#6']);
});

test('a single-task controller pass reads the other live gates\' journals, so their rows keep their band', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }]);
  f.launch(2, { assignment: 'g1-2-build', role: 'G1', when: T0 - 3 * HOUR });
  f.journal(2, { assignment: 'g1-2-build', when: T0 - 2 * HOUR });
  f.at(T0);
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'WORKING · IN PROGRESS', 'G1']);
  f.mutate(3, () => ({ blockers: ['after Beta'] }));
  const before = f.github.calls.length;
  f.run({ issue: 3 });
  assert.deepEqual(f.row(2), ['#2', 'WORKING · IN PROGRESS', 'G1'], 'the pass did not read #2, yet its journal was read for the board');
  assert.deepEqual(f.row(3), ['#3', 'NEXT UP', 'Note: after Beta (replace with a readable blocker)']);
  assert.equal(f.github.calls.slice(before).filter(call => call.path === 'graphql' && String(call.body?.query).includes('journalTimes')).length, 1, 'one batched journal read');
});

test('the journal read falls back to REST when GitHub refuses GraphQL', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }]);
  f.launch(2, { assignment: 'g1-2-build', role: 'G1', when: T0 - 3 * HOUR });
  f.journal(2, { assignment: 'g1-2-build', when: T0 - 2 * HOUR });
  f.at(T0);
  f.run();
  f.github.hooks.push(call => (call.path === 'graphql' && String(call.body?.query).includes('journalTimes') ? { status: 502, json: { message: 'Bad gateway' } } : null));
  f.mutate(3, () => ({ blockers: ['after Beta'] }));
  f.run({ issue: 3 });
  assert.deepEqual(f.row(2), ['#2', 'WORKING · IN PROGRESS', 'G1']);
});

test('the same state, facts and clock give the same page bytes; a window running out redraws the page once', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  f.launch(2, { assignment: 'g1-2-build', role: 'G1', when: T0 - 3 * HOUR });
  f.journal(2, { assignment: 'g1-2-build', when: T0 - 2 * HOUR });
  f.at(T0);
  f.run();
  const first = f.graph();
  f.run();
  assert.equal(f.graph(), first, 'no change, no new bytes');
  f.at(T0 + 50 * MIN);
  f.run();
  assert.equal(f.graph(), first, 'still inside the window');
  f.at(T0 + HOUR + 30 * MIN);
  f.run();
  assert.deepEqual(f.row(2), ['#2', 'WORKING · IN PROGRESS', 'G1 quiet since 2026-12-02 23:00 SGT, controller to confirm'], 'quiet, it stays in progress for the controller to confirm');
  const paused = f.graph();
  f.at(T0 + 4 * HOUR);
  f.run();
  assert.equal(f.graph(), paused, 'the expired window changed the graph once, not every pass');
});

// --- Readers before writers (I6) -------------------------------------------------------------------
// The bundle's later slices write four new keys; this release's readers accept each and still refuse
// anything else, so no computer on this release refuses a document a later one writes. Red-first: on
// main before this change, a STARTED agent UAT with its time, and a second session on one assignment,
// are refused; a bad worked_at or promise is not.

test('readers first: private.agent_uat may carry its time, and nothing else new', () => {
  const { doc } = shape(30, { pr: { number: 300, state: 'MERGED', head: SHA }, uat: { state: 'PENDING', at_head: SHA } });
  const agent = { state: 'STARTED', at_head: SHA, evidence: 'evidence/uat-30/RUN.md' };
  const with_ = extra => ({ ...doc, private: { ...doc.private, agent_uat: { ...agent, ...extra } } });
  assert.deepEqual(state.validateChild(with_({ at: '2026-12-02T15:00:00.000Z' })), []);
  for (const bad of [{ at: 'yesterday' }, { at: '2026-12-02 15:00' }, { host: 'claude-code' }]) {
    assert.ok(state.validateChild(with_(bad)).some(error => error.startsWith('private.agent_uat')), JSON.stringify(bad));
  }
});

test('readers first: one assignment may hold several gate sessions, never two alike', () => {
  const { doc } = shape(31, { gate: { role: 'G1', id: 'g1-31-build', state: 'ACTIVE', session: 'open' } });
  const [entry] = doc.private.gate_sessions;
  const second = { ...entry, session: 'local_00000000-0000-4000-8000-000000000031', host: 'claude-code', at: '2026-12-02T16:00:00.000Z' };
  const first = { ...entry, session: 'local_00000000-0000-4000-8000-000000000030' };
  const listed = list => ({ ...doc, private: { ...doc.private, gate_sessions: list } });
  assert.deepEqual(state.validateChild(listed([first, second])), [], 'a second builder session on the same assignment');
  assert.ok(state.validateChild(listed([first, { ...first }])).some(error => error.startsWith('private.gate_sessions')), 'the same session twice');
  assert.ok(state.validateChild(listed([first, { ...second, extra: 1 }])).some(error => error.startsWith('private.gate_sessions')), 'an unknown key');
  // Either open session keeps the gate's session open on the board.
  const facts = { now: T0, journals: new Map([[31, new Map([['g1-31-build', iso(T0 - HOUR)]])]]), unblocked: new Set(), finished: new Set() };
  const closedFirst = listed([{ ...first, closed_at: '2026-12-02T16:30:00.000Z' }, second]);
  assert.equal(state.statusCell(shape(31).outcome, closedFirst, facts), 'WORKING · IN PROGRESS');
});

test('readers first: private.worked_at is a UTC time', () => {
  const { doc } = shape(32);
  assert.deepEqual(state.validateChild({ ...doc, private: { ...doc.private, worked_at: '2026-12-02T15:00:00.000Z' } }), []);
  assert.ok(state.validateChild({ ...doc, private: { ...doc.private, worked_at: 'yesterday' } }).some(error => error.startsWith('private.worked_at')));
});

test('readers first: the parent\'s private.promises are checked strictly', () => {
  const parent = state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] });
  const promise = { id: 'INT-TK421-P1', text: 'Tell the owner when the board release ships', when: 'the release merges', by: '1'.repeat(16), at: '2026-12-02T15:00:00.000Z' };
  const kept = list => ({ ...parent, private: { ...parent.private, promises: list } });
  assert.deepEqual(state.validateParent(kept([promise, { ...promise, id: 'INT-TK421-P2', issue: 1671, due: '2026-12-05T00:00:00.000Z' },
    { ...promise, id: 'INT-TK421-P3', done_at: '2026-12-03T00:00:00.000Z', note: 'Told in the controller chat' }])), []);
  for (const [why, list] of [
    ['a line break', [{ ...promise, text: 'one\ntwo' }]],
    // String.raw keeps the backslashes, so only the path rule can refuse these.
    ['a Windows path on a computer', [{ ...promise, text: String.raw`see C:\Users\someone\notes.md` }]],
    ['a home folder path on a computer', [{ ...promise, text: 'see /home/someone/notes.md' }]],
    ['a repeated id', [promise, { ...promise }]],
    ['a note on an open promise', [{ ...promise, note: 'early' }]],
    ['an unknown key', [{ ...promise, owner: 'x' }]],
    ['a bad maker', [{ ...promise, by: 'controller' }]],
    ['too many open', Array.from({ length: 31 }, (_, i) => ({ ...promise, id: `INT-TK421-P${i + 1}` }))],
  ]) assert.ok(state.validateParent(kept(list)).some(error => error.startsWith('private.promises')), why);
});

// --- Loud waits (S2) --------------------------------------------------------------------------------

// #1671 row 8: a sign-off due and PAUSED cannot sit unseen. Shaped like SQAG #167 and #442 on 2 Dec:
// a task waiting on the owner (never idle by TASK_IDLE) with nothing changing for a day raises WAIT_AGED
// naming the wait, and each further day of the same wait is a new finding.
test('red-first: a sign-off or a paused wait left a day raises WAIT_AGED naming it, and again each day', () => {
  const f = fixture([{ issue: 442, lifecycle: 'ACTIVE' }, { issue: 167, lifecycle: 'ACTIVE' }], { readers: true });
  const HEAD = 'c'.repeat(40);
  f.github.addPr(450, { head: HEAD, body: 'Refs #442', merged: true, mergedAt: iso(T0 - 7 * HOUR) });
  f.github.addPr(428, { head: HEAD, body: 'Refs #167', merged: true, mergedAt: iso(T0 - 7 * HOUR) });
  f.at(T0 - 6 * HOUR);
  f.mutate(442, doc => ({ lifecycle: 'WAITING_OWNER', pr: { ...doc.pr, number: 450 }, uat: { state: 'PENDING', at_head: HEAD },
    private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: HEAD, evidence: 'evidence/uat-442/REPORT.md' } } }));
  f.mutate(167, doc => ({ lifecycle: 'WAITING_OWNER', pr: { ...doc.pr, number: 428 }, uat: { state: 'PENDING', at_head: HEAD },
    private: { ...doc.private, agent_uat: { state: 'STARTED', at_head: HEAD, evidence: 'Local part passed at this head.' } } }));
  f.run();
  const aged = () => state.openFindings(f.parent().attention).filter(entry => entry.code === 'WAIT_AGED').map(entry => `${entry.issue} ${entry.kind}`).sort();
  assert.deepEqual(f.rows().map(([issue, status]) => `${issue} ${status}`), ['#442 WORKING · IN PROGRESS', '#167 WORKING · IN PROGRESS'], 'the agent UAT started 6 hours ago is at work');
  assert.deepEqual(aged(), [], 'under a day: nothing');
  f.at(T0 + 20 * HOUR);
  const report = f.run();
  assert.deepEqual(aged(), ['167 1d', '442 1d']);
  assert.match(report.findings.find(entry => entry.code === 'WAIT_AGED' && entry.issue === 442).detail, /^shown WORKING · IN PROGRESS \(Sign-off due: Owner: UAT on PR #450\), with no work on it since .*Z \(1 day\)$/);
  assert.equal(state.FINDING_CODES.WAIT_AGED.queue, true, 'a work-queue finding: act, or dispose with a reason');
  f.at(T0 + 44 * HOUR);
  f.run();
  assert.deepEqual(aged(), ['167 2d', '442 2d'], 'the next day is a new finding, so a dispose holds only a day');
});

// #1467 row 232 (owner, 22 Dec 2026, INT-TK1467-5; PR 2286 G2 L1): agents post records with the owner's account,
// so a record comment is no work and never holds WAIT_AGED off. Red on defe178: the comment an hour before the
// pass reset the clock and nothing was raised.
test('red-first (#1467 row 232): a record comment on a sign-off wait left a day does not hold WAIT_AGED off', () => {
  const f = fixture([{ issue: 442, lifecycle: 'ACTIVE' }], { readers: true });
  const HEAD = 'c'.repeat(40);
  f.github.addPr(450, { head: HEAD, body: 'Refs #442', merged: true, mergedAt: iso(T0 - 7 * HOUR) });
  f.at(T0 - 6 * HOUR);
  f.mutate(442, doc => ({ lifecycle: 'WAITING_OWNER', pr: { ...doc.pr, number: 450 }, uat: { state: 'PENDING', at_head: HEAD },
    private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: HEAD, evidence: 'evidence/uat-442/REPORT.md' } } }));
  f.run();
  f.github.addComment(442, { body: 'TEST-7 OWNER-DECISION: the owner tests it after the release\n---\nWhat was decided.', createdAt: iso(T0 + 19 * HOUR) });
  f.at(T0 + 20 * HOUR);
  const report = f.run();
  assert.equal(f.row(442)[2], 'Sign-off due: Owner: UAT on PR #450');
  assert.deepEqual(state.openFindings(f.parent().attention).filter(entry => entry.code === 'WAIT_AGED').map(entry => `${entry.issue} ${entry.kind}`), ['442 1d']);
  assert.match(report.findings.find(entry => entry.code === 'WAIT_AGED').detail, /, with no work on it since 2026-12-02T11:00Z \(1 day\)$/);
});

// S2 review round 2: the one skip that rests on no finding is a lane holding the task; it ends with the hold.
test('a sign-off wait a lane holds raises no WAIT_AGED; once the lane lets go it ages daily', () => {
  const f = fixture([{ issue: 442, lifecycle: 'ACTIVE' }], { readers: true });
  const HEAD = 'c'.repeat(40);
  f.github.addPr(450, { head: HEAD, body: 'Refs #442', merged: true, mergedAt: iso(T0 - 7 * HOUR) });
  f.at(T0 - 6 * HOUR);
  f.mutate(442, doc => ({ lifecycle: 'WAITING_OWNER', pr: { ...doc.pr, number: 450 }, uat: { state: 'PENDING', at_head: HEAD },
    private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: HEAD, evidence: 'evidence/uat-442/REPORT.md' } } }));
  f.mutate(442, doc => ({ fence: { epoch: doc.fence.epoch + 1, holder_prefix: 'LANE-', holder_session: 'lane-1' } }));
  const aged = () => state.openFindings(f.parent().attention).filter(entry => entry.code === 'WAIT_AGED').map(entry => `${entry.issue} ${entry.kind}`);
  f.at(T0 + 20 * HOUR);
  f.run();
  assert.equal(f.row(442)[2], 'Sign-off due: Owner: UAT on PR #450');
  assert.deepEqual(aged(), [], 'a lane holds it');
  f.mutate(442, doc => ({ fence: { epoch: doc.fence.epoch + 1, holder_prefix: null, holder_session: null } }));
  f.at(T0 + 44 * HOUR);
  f.run();
  assert.equal(aged().length, 1);
});

// #1671 row 7: TASK_IDLE names the gate that went quiet (it stays IN PROGRESS, INT-TK421-1520).
test('red-first: TASK_IDLE names a gate quiet for a day by its last checkpoint', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }]);
  f.launch(2, { assignment: 'g1-2-build', role: 'G1', when: T0 - 40 * HOUR });
  f.journal(2, { assignment: 'g1-2-build', when: T0 - 30 * HOUR });
  f.at(T0 - 29 * HOUR);
  f.run();
  f.at(T0);
  const report = f.run();
  assert.match(report.findings.find(entry => entry.code === 'TASK_IDLE' && entry.issue === 2)?.detail || '', /^shown WORKING · IN PROGRESS, but its G1 has no checkpoint since 2026-12-01T11:00Z \(over 3 hours\)/);
});

// --- Lane hold (INT-TK421-1603, -1604) -----------------------------------------------------------
// A lane stays on its task until every row is done: CI, review, a merge, a fix and owner waits never free
// it; only a prerequisite on another task or pull request does, and the task is held again once that
// clears. No record names a lane, so the hold is read off each task (laneHeld). Red on 6fb81c3: those
// tasks read paused, took no lane and were picked after nothing in particular.
function laneBoard(tasks, { unblocked = [] } = {}) {
  const parent = { outcomes: tasks.map(task => task.outcome) };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  // No checkpoint journal for any gate, as the reader gives it for a gate that never wrote one.
  const journals = new Map(tasks.filter(task => task.doc.gate?.assignment?.id).map(task => [task.outcome.issue, new Map([[task.doc.gate.assignment.id, null]])]));
  const facts = { ...factsFor(tasks[0]), journals, unblocked: new Set(unblocked) };
  const band = issue => state.statusCell(docs.get(issue) && parent.outcomes.find(outcome => outcome.issue === issue), docs.get(issue), facts);
  return { parent, docs, facts, band };
}

test('lane hold: a started task with open rows comes back first whatever it waits on; on hold, set back, rows done or a task prerequisite sets it aside; idle, none takes a lane', () => {
  const tasks = [
    shape(60, { pr: { number: 600, state: 'OPEN', head: SHA } }),
    shape(61, { blockers: ['owner #61 after 2026-12-01: the owner picks the format'] }),
    shape(62, { blockers: ['toolkit 9.9.9: the next release lands'] }),
    shape(63, { blockers: ['after the next release copy is deployed'] }),
    shape(70, { lifecycle: 'HOLD' }),
    shape(71, { lifecycle: 'PLANNED', gate: { role: 'G1', id: 'g1-71-a', state: 'RETIRED', session: 'closed' }, pr: { number: 710, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 7 } }),
    shape(72, { blockers: ['task #99: its schema lands first'] }),
    shape(73, { blockers: ['pr #990: the shared change merges first'] }),
    shape(74, { pr: { number: 740, state: 'OPEN', head: SHA }, rows: { ticked: 3, total: 3 } }),
  ];
  const board = laneBoard(tasks);
  assert.deepEqual(state.heldTasks(board.parent, board.docs, board.facts), [60, 61, 62, 63], 'CI, review, merge, owner, release and note waits keep its place');
  assert.deepEqual([60, 63, 70, 71, 74].map(issue => `#${issue} ${board.band(issue)}`),
    ['#60 WORKING · IN PROGRESS', '#63 NEXT UP', '#70 ON HOLD', '#71 ON HOLD', '#74 WORKING · IN PROGRESS'], 'its open PR is live work; on hold or set back to planned: parked; every row done frees the lane');
  assert.deepEqual([61, 62, 72, 73].map(board.band), Array(4).fill('BLOCKED'), 'a blocked task keeps its band; only its place differs');
  assert.equal(state.lanesInUse(board.parent, board.docs, board.facts), 2, 'the open pull requests of #60 and #74 are a cycle each; a held or blocked task with none takes no lane');
  // Every open task keeps its place by number in the pick order, the blocked ones waiting.
  const picks = state.pickOrder(board.parent, board.docs, board.facts).rows.map(row => `#${row.outcome.issue} ${row.band}`);
  assert.deepEqual(picks, ['#60 WORKING · IN PROGRESS', '#61 BLOCKED', '#62 BLOCKED', '#63 NEXT UP', '#70 ON HOLD', '#71 ON HOLD', '#72 BLOCKED', '#73 BLOCKED', '#74 WORKING · IN PROGRESS']);
  assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), 60);
  // Once the task prerequisite clears (an UNBLOCKED), the task is held again at its own number.
  const cleared = laneBoard(tasks, { unblocked: [72] });
  assert.equal(cleared.band(72), 'NEXT UP');
  assert.deepEqual(state.heldTasks(cleared.parent, cleared.docs, cleared.facts), [60, 61, 62, 63, 72]);
  assert.equal(state.freeLanePick(cleared.parent, cleared.docs, cleared.facts), 60, 'prerequisites met puts no task ahead of a lower number');
});

test('lane hold: a quiet gate still reads IN PROGRESS and counts until the controller confirms it; a returned one takes no lane, and a controller chore is never the pick', () => {
  const quiet = shape(80, { gate: { role: 'G1', id: 'g1-80-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open' } });
  const returned = shape(81, { gate: { role: 'G1', id: 'g1-81-build', state: 'SUBMITTED', at: T0 - 30 * HOUR, session: 'closed' } });
  const board = laneBoard([quiet, returned]);
  assert.equal(board.band(80), 'WORKING · IN PROGRESS');
  assert.match(state.waitingCell(quiet.outcome, quiet.doc, board.facts), /quiet since .*, controller to confirm$/);
  assert.equal(board.band(81), 'NEXT UP');
  assert.deepEqual(state.heldTasks(board.parent, board.docs, board.facts), [80, 81]);
  assert.deepEqual(state.liveCycles(board.parent, board.docs, board.facts), [{ issue: 80, slice: null, role: 'G1', assignment: 'g1-80-build', pr: null, head: null, quiet: true }], 'the quiet build is named as quiet; the returned one returned at no head, so no cycle');
  assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), null, 'a controller chore is never the pick');
});

// INT-TK421-1738, #1808 row 180: a live lane is one pull request's cycle, whichever task it is on. Red on 8e3bcb7: a
// started task took a lane with nobody on it (the owner-waiting and idle tasks below), so the count read 7. Red on
// 489ac6f: #43's open pull request, its build returned, took no lane, so the count read 3.
test('the lane count is the pull request cycles: a plan, a build with no pull request yet and each open pull request once; owner-waiting and closed gates and idle tasks take none', () => {
  const at = T0 - HOUR;
  const gate = (role, issue, gateState, session = 'open') => ({ role, id: `${role.toLowerCase()}-${issue}-x`, state: gateState, at, session });
  const tasks = [
    shape(40, { gate: gate('G0', 40, 'ACTIVE') }),
    shape(41, { gate: gate('G1', 41, 'ACTIVE') }),
    shape(42, { pr: { number: 420, state: 'OPEN', head: SHA }, gate: gate('G2', 42, 'ASSIGNED') }),
    shape(43, { pr: { number: 430, state: 'OPEN', head: SHA }, gate: gate('G1', 43, 'SUBMITTED') }),
    shape(44, { gate: gate('G1', 44, 'WAITING_OWNER') }),
    shape(45, { gate: gate('G1', 45, 'ACTIVE', 'closed') }),
    shape(46, { rows: { ticked: 1, total: 4 } }),
  ];
  const board = laneBoard(tasks);
  assert.deepEqual(state.liveCycles(board.parent, board.docs, board.facts).map(state.cycleText), ['#40 G0', '#41 G1', '#42 PR #420', '#43 PR #430']);
  assert.equal(state.lanesInUse(board.parent, board.docs, board.facts), 4);
  assert.equal(state.lanesInUse(board.parent, new Map(), board.facts), 0, 'no task document, no gate');
});

// G2 M1 on PR 1823 (round 1): a `pr #n` blocker naming the task's own pull request is a wait on its CI,
// review or merge, which never frees the lane (INT-TK421-1603), so it neither blocks nor frees: the task reads
// IN PROGRESS (its own PR is open) with the wait, stays on the held list and is never the free-lane pick. A `pr #n` naming
// another task's pull request stays a prerequisite. Shaped like #466 (`pr #1822`) and #1585 (`pr #1818`) on
// 6 Dec. Red on 2145b07: the own-PR task read BLOCKED and left the held list.
test('lane hold: a task waiting on its own pull request is held by its lane, never blocked; another task\'s PR still blocks', () => {
  const own = shape(61, { pr: { number: 610, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #610: G2 round 1 at aaaaaaa is running'] });
  const listed = shape(64, { pr: { number: 640, state: 'MERGED', head: SHA }, prs: [{ number: 641, state: 'OPEN', merge_sha: null }, { number: 640, state: 'MERGED', merge_sha: SHA }], rows: { ticked: 1, total: 3 }, blockers: ['pr #641: waits for the owner\'s merge card'] });
  const other = shape(62, { pr: { number: 620, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #990: the shared change merges first'] });
  const mixed = shape(65, { pr: { number: 650, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #650: review running', 'pr #990: the shared change merges first'] });
  const board = laneBoard([own, listed, other, mixed]);
  assert.deepEqual(state.heldTasks(board.parent, board.docs, board.facts), [61, 64], 'a wait on its own PR (tracked or listed) keeps the lane; one on another PR frees it');
  assert.deepEqual([61, 64, 62, 65].map(board.band), ['WORKING · IN PROGRESS', 'WORKING · IN PROGRESS', 'BLOCKED', 'BLOCKED']);
  assert.equal(state.waitingCell(own.outcome, own.doc, board.facts), 'Own PR: pr #610: G2 round 1 at aaaaaaa is running');
  assert.equal(state.lanesInUse(board.parent, board.docs, board.facts), 3, 'each open pull request is a cycle: one that waits on another pull request still counts');
  const picks = state.pickOrder(board.parent, board.docs, board.facts).rows.map(row => [row.outcome.issue, row.band, row.waits]);
  assert.deepEqual(picks, [[61, 'WORKING · IN PROGRESS', true], [62, 'BLOCKED', true], [64, 'WORKING · IN PROGRESS', true], [65, 'BLOCKED', true]], 'nothing to start while its own PR moves');
  assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), null);
});

// PR 1823 G2 round 2 L3: a started task its lane does not hold (on hold, or every row ticked) whose blocker
// names its own open pull request read paused, and was the free-lane pick while that PR was still in
// CI or review. Its own PR still moves, so it waits like a held one. Red on 3d869fd: #90 and #92 were picked.
test('PR 1823 G2 L3: a task on hold or with every row ticked, waiting on its own open PR, keeps its place and is never the free-lane pick', () => {
  const held = shape(90, { lifecycle: 'HOLD', pr: { number: 900, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #900: G2 review running'] });
  const ticked = shape(92, { pr: { number: 920, state: 'OPEN', head: SHA }, rows: { ticked: 3, total: 3 }, blockers: ['pr #920: CI running'] });
  for (const task of [held, ticked]) {
    const board = laneBoard([task]);
    assert.equal(board.band(task.outcome.issue), task === held ? 'ON HOLD' : 'WORKING · IN PROGRESS');
    assert.deepEqual(state.pickOrder(board.parent, board.docs, board.facts).rows.map(row => [row.outcome.issue, row.waits]), [[task.outcome.issue, true]]);
    assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), null, `#${task.outcome.issue} waits on its own PR`);
  }
  // Beside a held own-PR task, neither is picked; a task with every row ticked and no own-PR wait still is (an ON HOLD one never is, INT-TK421-1679).
  const lane = shape(61, { pr: { number: 610, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #610: G2 running'] });
  const two = laneBoard([lane, held]);
  assert.equal(state.freeLanePick(two.parent, two.docs, two.facts), null);
  const free = shape(91, { pr: { number: 910, state: 'OPEN', head: SHA }, rows: { ticked: 3, total: 3 } });
  const control = laneBoard([free]);
  assert.equal(state.freeLanePick(control.parent, control.docs, control.facts), 91);
});

// PR 1823 G2 round 2 L4: a task page lists every PR that names the task, and a PR may name two or more tasks
// (107 of 1,396 here), so a wait on another task's PR that also names this task read as its own and kept a
// lane. A listed PR is the task's own only when no other unfinished task tracks it. Red on 3d869fd: #70 read
// NOW · LANE HELD and stayed on the held list.
test('PR 1823 G2 L4: a wait on another task\'s tracked PR that also names this task blocks, and frees the lane', () => {
  const waiting = shape(70, { pr: { number: 700, state: 'OPEN', head: SHA }, prs: [{ number: 700, state: 'OPEN', merge_sha: null }, { number: 710, state: 'OPEN', merge_sha: null }], rows: { ticked: 1, total: 4 }, blockers: ['pr #710: the shared change merges first'] });
  const owner = shape(71, { pr: { number: 710, state: 'OPEN', head: SHA }, rows: { ticked: 1, total: 4 } });
  const parent = { parent_issue: 1, outcomes: [waiting.outcome, owner.outcome], attention: [] };
  const board = docs => {
    const facts = state.boardFacts(parent, docs, { now: T0 });
    return { facts, band: issue => state.statusCell(parent.outcomes.find(outcome => outcome.issue === issue), docs.get(issue), facts), held: () => state.heldTasks(parent, docs, facts) };
  };
  const shared = board(new Map([[70, waiting.doc], [71, owner.doc]]));
  assert.equal(shared.band(70), 'BLOCKED');
  assert.deepEqual(shared.held(), [71], 'only #71 holds a lane: #70 waits on another task\'s PR');
  assert.deepEqual(state.prerequisiteWaits(parent, new Map([[70, waiting.doc], [71, owner.doc]]), { now: T0 }).find(entry => entry.issue === 70)?.on, [{ kind: 'pr', number: 710 }], 'not its own: merging it frees the next free lane');
  // Controls: with no other task tracking PR 710 it is #70's own (a listed PR), as it is when #70 tracks it.
  const alone = board(new Map([[70, waiting.doc]]));
  assert.equal(alone.band(70), 'WORKING · IN PROGRESS');
  const finished = board(new Map([[70, waiting.doc], [71, { ...owner.doc, lifecycle: 'DONE' }]]));
  assert.equal(finished.band(70), 'WORKING · IN PROGRESS', 'a finished task tracks nothing');
  const tracked = board(new Map([[70, { ...waiting.doc, pr: { ...waiting.doc.pr, number: 710 } }], [71, owner.doc]]));
  assert.equal(tracked.band(70), 'WORKING · IN PROGRESS', 'the PR it tracks is its own, whoever else tracks it');
});

// PR 1823 G2 round 2 L5 (cell half): an own-PR wait beside a free-text note showed `Own PR: ...` and dropped
// the note. Red on 3d869fd: the cell held no note.
test('PR 1823 G2 L5: a held row waiting on its own PR also shows its free-text note', () => {
  const task = shape(93, { pr: { number: 930, state: 'OPEN', head: SHA }, rows: { ticked: 2, total: 8 }, blockers: ['pr #930: review running', 'the deploy host is being rebuilt'] });
  const board = laneBoard([task]);
  assert.equal(board.band(93), 'WORKING · IN PROGRESS');
  assert.equal(state.waitingCell(task.outcome, task.doc, board.facts), 'Own PR: pr #930: review running; Note: the deploy host is being rebuilt');
});

// --- Quiet gates (INT-TK421-1519, -1520) -----------------------------------------------------------
// A gate with no checkpoint for 3 hours (#1808 row 258) stays IN PROGRESS, shows "quiet since <time>, controller to
// confirm" and raises TASK_IDLE until the controller records it still working (gate-session --seen),
// paused or blocked. Red-first: before, a Codex, cloud or Projects gate read WORKING · PAUSED an hour after
// its launch and took no lane.

test('a Codex gate launched 2 h ago is IN PROGRESS through the sweep with no TASK_IDLE; at 4 h it stays IN PROGRESS, quiet, and raises TASK_IDLE until it is seen working', () => {
  const f = fixture([{ issue: 60, lifecycle: 'ACTIVE' }]);
  f.at(T0 - 2 * HOUR);
  f.mutate(60, doc => state.recordGateSession(state.assignGate(doc, { assignment: 'g1-60-build', role: 'G1', now: iso(T0 - 2 * HOUR) }), { assignment: 'g1-60-build', host: 'codex-app' }));
  const idle = () => state.openFindings(f.parent().attention).filter(entry => entry.code === 'TASK_IDLE' && entry.issue === 60);
  f.at(T0);
  f.run();
  assert.deepEqual(f.row(60), ['#60', 'WORKING · IN PROGRESS', 'G1']);
  assert.deepEqual(idle(), []);
  f.at(T0 + 2 * HOUR);
  f.run();
  assert.deepEqual(f.row(60), ['#60', 'WORKING · IN PROGRESS', 'G1 quiet since 2026-12-02 23:00 SGT, controller to confirm']);
  assert.equal(idle().length, 1, 'the quiet gate reaches the controller at once');
  const work = state.liveWork(f.parent().outcomes[0], f.child(60), state.boardFacts(f.parent(), new Map([[60, f.child(60)]]), { now: T0 + 2 * HOUR, journals: new Map([[60, new Map([['g1-60-build', null]])]]) }));
  assert.equal(work.kind, 'quiet');
  // Seen working: the stamp is its checkpoint, and the next pass resolves the finding.
  f.mutate(60, doc => state.recordGateSession(doc, { assignment: 'g1-60-build', seen: true, readersReady: true, now: iso(T0 + 2 * HOUR) }));
  f.run();
  assert.deepEqual(f.row(60), ['#60', 'WORKING · IN PROGRESS', 'G1']);
  assert.deepEqual(idle(), []);
});

// S1 review round 2, L2 (INT-TK421-1520), then #1808 row 258: quiet after 3 hours with no checkpoint, for every gate.
test('red-first: a Claude Code gate that never wrote a checkpoint is starting for 3 hours after its launch, then quiet, and TASK_IDLE says over 3 hours truly', () => {
  const f = fixture([{ issue: 64, lifecycle: 'ACTIVE' }]);
  f.launch(64, { assignment: 'g1-64-build', role: 'G1', when: T0 - 2 * HOUR });
  const idle = () => state.openFindings(f.parent().attention).filter(entry => entry.code === 'TASK_IDLE' && entry.issue === 64);
  f.at(T0);
  f.run();
  assert.deepEqual(f.row(64), ['#64', 'WORKING · IN PROGRESS', 'G1 starting']);
  assert.deepEqual(idle(), []);
  f.at(T0 + 50 * MIN);
  f.run();
  assert.deepEqual(f.row(64), ['#64', 'WORKING · IN PROGRESS', 'G1 starting']);
  assert.deepEqual(idle(), []);
  f.at(T0 + HOUR);
  const report = f.run();
  assert.deepEqual(f.row(64), ['#64', 'WORKING · IN PROGRESS', 'G1 quiet since 2026-12-02 23:00 SGT, controller to confirm']);
  assert.equal(idle().length, 1);
  assert.match(report.findings.find(entry => entry.code === 'TASK_IDLE').detail, /has no checkpoint since 2026-12-02T15:00Z \(over 3 hours\)/);
});

test('a quiet gate counts as a lane while it reads IN PROGRESS, and frees it once the controller records the task blocked', () => {
  const quiet = shape(61, { gate: { role: 'G1', id: 'g1-61-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open', host: 'claude-projects' } });
  const facts = factsFor(quiet, { journal: null });
  assert.equal(state.workLive(quiet.outcome, quiet.doc, facts), true);
  const blocked = { ...quiet.doc, blockers: ['task #62: its schema lands first'] };
  assert.equal(state.statusCell(quiet.outcome, blocked, facts), 'BLOCKED');
  assert.equal(state.workLive(quiet.outcome, blocked, facts), false, 'a blocked task takes no lane');
  assert.equal(state.blockerRecheckDue(quiet.outcome, blocked, facts), true, 'its blockers are checked again');
});

test('gate-session --seen: stamps the live assignment\'s open sessions, waits for the readers, and refuses a gate that is not live', () => {
  const { doc } = shape(63, { gate: { role: 'G1', id: 'g1-63-build', state: 'ACTIVE', session: 'open', host: 'codex-app' } });
  assert.throws(() => state.recordGateSession(doc, { assignment: 'g1-63-build', seen: true, now: iso(T0) }), error => error.code === 'READERS_NOT_READY' && /min_toolkit is 3\.\d+\.\d+ or later/.test(error.message));
  const seen = state.recordGateSession(doc, { assignment: 'g1-63-build', seen: true, readersReady: true, now: iso(T0) });
  assert.equal(seen.private.gate_sessions[0].seen_at, iso(T0));
  assert.deepEqual(state.validateChild(seen), []);
  assert.ok(state.validateChild({ ...seen, private: { ...seen.private, gate_sessions: [{ ...seen.private.gate_sessions[0], seen_at: 'today' }] } }).some(error => error.startsWith('private.gate_sessions')));
  assert.throws(() => state.recordGateSession({ ...doc, gate: { ...doc.gate, state: 'SUBMITTED' } }, { assignment: 'g1-63-build', seen: true, readersReady: true, now: iso(T0) }), error => error.code === 'GATE_STATE');
  const closed = state.recordGateSession(doc, { assignment: 'g1-63-build', closed: true, now: iso(T0) });
  assert.throws(() => state.recordGateSession(closed, { assignment: 'g1-63-build', seen: true, readersReady: true, now: iso(T0) }), error => error.code === 'GATE_STATE');
  assert.throws(() => state.recordGateSession(doc, { assignment: 'g1-63-build', seen: true, host: 'codex-app', readersReady: true }), error => error.code === 'USAGE');
  const gate = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');
  assert.equal(gate.readersReady({ min_toolkit: gate.NEW_READERS_SINCE }), true);
  assert.equal(gate.readersReady({ min_toolkit: '3.137.0' }), false);
  assert.equal(gate.readersReady({}), false);
});

// --- L1 of the S1 review: an UNBLOCKED counts only for the blockers it was raised for ---------------

test('a blocker rewrite after an UNBLOCKED reads BLOCKED at once, also in a single-task pass; the next full pass raises UNBLOCKED afresh once the new blockers are met', () => {
  const f = fixture([{ issue: 70, lifecycle: 'ACTIVE' }, { issue: 71, lifecycle: 'ACTIVE' }, { issue: 72, lifecycle: 'ACTIVE' }, { issue: 73, lifecycle: 'ACTIVE' }]);
  f.mutate(70, () => ({ blockers: ['task #71: the first part lands first'] }));
  f.mutate(71, () => ({ lifecycle: 'DONE' }));
  f.github.issues.get(71).state = 'closed';
  f.at(T0);
  f.run();
  const unblocked = () => (f.parent().attention || []).filter(entry => entry.code === 'UNBLOCKED' && entry.issue === 70);
  assert.equal(unblocked()[0].state, 'new');
  assert.deepEqual(f.row(70), ['#70', 'NEXT UP', 'Ready: task #71 met']);
  // The controller swaps the met blocker for an unmet one.
  f.at(T0 + 10 * MIN);
  f.mutate(70, () => ({ blockers: ['task #72: the second part lands first'] }));
  assert.ok(f.child(70).private.blockers_at, 'the write stamps when the blockers changed');
  f.run({ issue: 70 });
  assert.deepEqual(f.row(70), ['#70', 'BLOCKED', 'Blocked: task #72: the second part lands first']);
  // Swapped again for a met one: the full pass raises it afresh, so it reads met again.
  f.at(T0 + 20 * MIN);
  f.mutate(70, () => ({ blockers: ['task #71: the first part lands first'] }));
  f.at(T0 + 30 * MIN);
  f.run();
  assert.equal(unblocked()[0].state, 'new');
  assert.equal(unblocked()[0].changed_at, iso(T0 + 30 * MIN), 'counted from the pass that saw the new blockers met');
  assert.deepEqual(f.row(70), ['#70', 'NEXT UP', 'Ready: task #71 met']);
});

// S1 review round 2, M1: `since` gated reopening a resolved UNBLOCKED too, so once the blockers carried
// their stamp a resolved one never came back and a met blocker read BLOCKED with no finding.
test('red-first: a blocker met, unmet (its task reopened), then met again reads Ready again with UNBLOCKED new', () => {
  const f = fixture([{ issue: 70, lifecycle: 'ACTIVE' }, { issue: 71, lifecycle: 'ACTIVE' }]);
  f.at(T0 - 10 * MIN);
  f.mutate(70, () => ({ blockers: ['task #71: the first part lands first'] }));
  assert.ok(f.child(70).private.blockers_at);
  const unblocked = () => (f.parent().attention || []).filter(entry => entry.code === 'UNBLOCKED' && entry.issue === 70).map(entry => entry.state);
  const finish = done => { f.mutate(71, () => ({ lifecycle: done ? 'DONE' : 'ACTIVE' })); f.github.issues.get(71).state = done ? 'closed' : 'open'; };
  finish(true);
  f.at(T0);
  f.run();
  assert.deepEqual([unblocked(), f.row(70)], [['new'], ['#70', 'NEXT UP', 'Ready: task #71 met']]);
  finish(false);
  f.at(T0 + HOUR);
  f.run();
  assert.deepEqual([unblocked(), f.row(70)[1]], [['resolved'], 'BLOCKED']);
  finish(true);
  f.at(T0 + 2 * HOUR);
  f.run();
  assert.deepEqual([unblocked(), f.row(70)], [['new'], ['#70', 'NEXT UP', 'Ready: task #71 met']]);
});

test('red-first: work resumed with the met blocker still listed, then stopped, reads Ready again with UNBLOCKED new', () => {
  const f = fixture([{ issue: 70, lifecycle: 'ACTIVE' }, { issue: 71, lifecycle: 'ACTIVE' }]);
  f.at(T0 - 10 * MIN);
  f.mutate(70, () => ({ blockers: ['task #71: the first part lands first'] }));
  f.mutate(71, () => ({ lifecycle: 'DONE' }));
  f.github.issues.get(71).state = 'closed';
  const unblocked = () => (f.parent().attention || []).filter(entry => entry.code === 'UNBLOCKED' && entry.issue === 70).map(entry => entry.state);
  f.at(T0);
  f.run();
  assert.deepEqual(unblocked(), ['new']);
  // The controller resumes it in a lane and leaves the met blocker listed. Blockers are checked on every
  // pass, a session at work or not (L4), so the finding stays open and the cell names the blocker met.
  f.launch(70, { assignment: 'g1-70-resume', role: 'G1', when: T0 + 10 * MIN });
  f.journal(70, { assignment: 'g1-70-resume', when: T0 + 20 * MIN });
  f.at(T0 + HOUR);
  f.run();
  assert.deepEqual([unblocked(), f.row(70)], [['new'], ['#70', 'WORKING · IN PROGRESS', 'G1, then Ready: task #71 met']]);
  f.at(T0 + 2 * HOUR);
  f.mutate(70, doc => state.interruptGate(doc, { reason: 'the session stopped' }));
  f.at(T0 + 3 * HOUR);
  f.run();
  assert.deepEqual([unblocked(), f.row(70)], [['new'], ['#70', 'NEXT UP', 'Ready: task #71 met']]);
});

// S1 review round 2, L4: while a gate works, a blocker that is not met still reads as a blocker; one on another open
// task makes the whole task read BLOCKED (INT-TK421-1759).
test('red-first: a working gate\'s unmet task blocker reads BLOCKED, and once it is met "then Ready: ... met"', () => {
  const f = fixture([{ issue: 70, lifecycle: 'ACTIVE' }, { issue: 71, lifecycle: 'ACTIVE' }]);
  f.at(T0 - 10 * MIN);
  f.mutate(70, () => ({ blockers: ['task #71: the first part lands first'] }));
  f.launch(70, { assignment: 'g1-70-build', role: 'G1', when: T0 - 5 * MIN });
  f.journal(70, { assignment: 'g1-70-build', when: T0 - MIN });
  f.at(T0);
  f.run();
  assert.deepEqual(f.row(70), ['#70', 'BLOCKED', 'Blocked: task #71: the first part lands first; G1 still at work']);
  f.mutate(71, () => ({ lifecycle: 'DONE' }));
  f.github.issues.get(71).state = 'closed';
  f.at(T0 + HOUR);
  f.run();
  assert.deepEqual(f.row(70), ['#70', 'WORKING · IN PROGRESS', 'G1, then Ready: task #71 met']);
});

test('boardFacts: an UNBLOCKED last changed before the blockers were set is not met', () => {
  const task = shape(74, { blockers: ['task #75: first'] });
  const doc = { ...task.doc, private: { ...task.doc.private, blockers_at: iso(T0) } };
  const parent = at => ({ outcomes: [task.outcome], attention: [{ id: 'd'.repeat(12), code: 'UNBLOCKED', issue: 74, state: 'disposed', changed_at: iso(at) }] });
  assert.deepEqual([...state.boardFacts(parent(T0 - MIN), new Map([[74, doc]]), { now: T0 }).unblocked], []);
  assert.deepEqual([...state.boardFacts(parent(T0 + MIN), new Map([[74, doc]]), { now: T0 }).unblocked], [74]);
  assert.deepEqual([...state.boardFacts(parent(T0 - MIN), new Map([[74, task.doc]]), { now: T0 }).unblocked], [74], 'no stamp (written before this release): as before');
});

// --- Readers first for finding codes (INT-TK421-1521) -----------------------------------------------
// The LATER_CODE_* codes stand for codes a newer Toolkit adds.

const newer = (extra = {}) => {
  const entry = { source: 'reconcile', code: 'LATER_CODE_A', issue: 80, head: null, state: 'new', first_seen: iso(T0), changed_at: iso(T0), ...extra };
  return { ...entry, id: state.findingId(entry.source, entry.code, entry.issue, entry.head, entry.kind) };
};

test('readers first: a well-formed finding with an unknown code is read and shown by its code; a malformed one is refused', () => {
  const parent = attention => ({ ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), attention });
  assert.deepEqual(state.validateParent(parent([newer(), newer({ code: 'LATER_CODE_B', kind: 'g1-80-build', head: SHA, diagnostics: { days: 3 } })])), []);
  for (const [why, entry] of [
    ['a code that is not a code', { ...newer(), code: 'wait aged' }],
    ['an unknown source', newer({ source: 'elsewhere' })],
    ['a forged id', { ...newer(), id: '0'.repeat(12) }],
    ['an unknown field', { ...newer(), note: 'free text' }],
    ['a long kind', newer({ kind: 'x'.repeat(61) })],
    ['a short head', newer({ head: 'abc' })],
  ]) assert.ok(state.validateParent(parent([entry])).length > 0, why);
  assert.match(state.findingText(newer()), /^LATER_CODE_A #80: Controller: it was written by a newer Toolkit: refresh Toolkit/);
});

test('readers first: a fold never resolves, rewrites or drops a finding with an unknown code, and no answer is taken for it here', () => {
  const acked = newer({ code: 'LATER_CODE_B', state: 'acknowledged', due: iso(T0 - HOUR) });
  const disposed = newer({ code: 'LATER_CODE_C', state: 'disposed', changed_at: iso(T0 - 90 * 24 * HOUR) });
  const current = [newer(), acked, disposed];
  const next = state.foldAttention(current, { source: 'reconcile', seen: [], complete: true, now: iso(T0 + HOUR) });
  assert.deepEqual(next.filter(entry => current.some(old => old.id === entry.id)), current, 'kept exactly as written');
  const parentDoc = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), attention: current };
  assert.throws(() => state.answerFinding(parentDoc, { id: newer().id, state: 'disposed', reason: 'done', now: iso(T0) }), error => error.code === 'FINDING_NEWER' && /refresh Toolkit/.test(error.message));
});

// A newer copy keeps the answers its bound drops (private.attention_kept), its new codes' too: this copy
// reads such a record and every write leaves it exactly as written.
test('readers first: a kept answer with an unknown code is read, and a write leaves it as written', () => {
  const record = (code, fields = {}) => ({ code, issue: 80, answer: 'disposed', at: iso(T0 - 5 * HOUR), ...fields });
  const idOf = (code, fields = {}) => state.findingId('reconcile', code, 80, null, fields.kind || null);
  const kept = {
    [idOf('LATER_CODE_A', { kind: '3d' })]: record('LATER_CODE_A', { kind: '3d', note: 'the owner signs off on Friday', diagnostics: { days: 3 } }),
    [idOf('LATER_CODE_B')]: record('LATER_CODE_B', { answer: 'acknowledged', due: iso(T0 - 100 * HOUR) }),
  };
  const parent = (attention_kept, attention = []) => {
    const doc = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), attention };
    doc.private = { ...doc.private, attention_kept };
    return doc;
  };
  assert.deepEqual(state.validateParent(parent(kept)), []);
  const written = state.parentAttentionWrite(parent(kept, [newer({ code: 'LATER_CODE_C' })]), state.attentionFolds([{ source: 'reconcile', seen: [], complete: true }], iso(T0)), { now: iso(T0), frozen: [80] });
  assert.deepEqual(written.private.attention_kept, kept, 'kept exactly as written: no settle, drop or rewrite');
  for (const [why, id, value] of [
    ['a code that is not a code', idOf('LATER_CODE_A'), record('later code')],
    ['a key that is not its own id', '0'.repeat(12), record('LATER_CODE_A')],
    ['an unknown field', idOf('LATER_CODE_A'), record('LATER_CODE_A', { source: 'reconcile' })],
    ['a long kind', state.findingId('reconcile', 'LATER_CODE_A', 80, null, 'x'.repeat(61)), record('LATER_CODE_A', { kind: 'x'.repeat(61) })],
    ['an answer that is not one', idOf('LATER_CODE_A'), record('LATER_CODE_A', { answer: 'resolved' })],
  ]) assert.ok(state.validateParent(parent({ [id]: value })).length > 0, why);
});

test('readers first: a document this copy cannot read says a newer Toolkit may have written it', () => {
  const doc = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), attention: [{ ...newer(), id: '0'.repeat(12) }] };
  assert.throws(() => state.assertValid('parent', doc), /If a newer Toolkit wrote it, refresh Toolkit/);
});

test('readers first: NEW_READERS_SINCE names the release that ships these readers', () => {
  const fs = require('node:fs');
  const readers = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
  const { compareVersions } = require(path.join(ROOT, 'repo/scripts/toolkit-version.cjs'));
  const marker = 'a finding or kept answer with a code this Toolkit does not know';
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/toolkit-local-bridge/version.json'), 'utf8')).version;
  // A Windows checkout (`* text=auto`) has CRLF line ends, so a bare `## <version>` heading ends in \r.
  const changelog = fs.readFileSync(path.join(ROOT, 'repo/docs/CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
  const sections = changelog.split(/^## /m).slice(1);
  const shipped = sections.find(section => section.startsWith(`${readers.NEW_READERS_SINCE} `) || section.startsWith(`${readers.NEW_READERS_SINCE}\n`));
  if (shipped) {
    // Released: its own version section carries the readers, so no older copy is let off.
    assert.ok(shipped.includes(marker), `the ${readers.NEW_READERS_SINCE} section of CHANGELOG.md does not carry the readers: set NEW_READERS_SINCE to the release that does`);
    assert.ok(sections.every(section => section === shipped || !section.includes(marker)), 'the readers are in one release only');
  } else {
    // Not released yet: a pending fragment carries them, and the constant names a release after this one.
    const dir = path.join(ROOT, 'repo/docs/changelog.d');
    assert.ok(fs.readdirSync(dir).some(name => name !== 'README.md' && fs.readFileSync(path.join(dir, name), 'utf8').includes(marker)), 'a pending fragment carries the readers');
    assert.ok(compareVersions(readers.NEW_READERS_SINCE, version) > 0, `NEW_READERS_SINCE ${readers.NEW_READERS_SINCE} must be a release after ${version}`);
  }
});

// S2 review M2, then round 2 H1: a quiet gate keeps its task IN PROGRESS (INT-TK421-1520) and raises
// TASK_IDLE on every pass, which says why it waits while it is open; once it is disposed the wait ages
// daily from the last checkpoint, so a disposal cannot leave it unseen.
test('red-first: a quiet IN PROGRESS gate whose TASK_IDLE is disposed raises WAIT_AGED from its last checkpoint, again each day', () => {
  for (const readers of [true, false]) {
    const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }], { readers });
    f.launch(2, { assignment: 'g1-2-build', role: 'G1', when: T0 - 40 * HOUR });
    f.journal(2, { assignment: 'g1-2-build', when: T0 - 30 * HOUR });
    f.at(T0);
    f.run();
    const aged = () => state.openFindings(f.parent().attention).filter(entry => entry.code === 'WAIT_AGED').map(entry => `${entry.issue} ${entry.kind}`);
    const idle = () => state.openFindings(f.parent().attention).find(entry => entry.code === 'TASK_IDLE' && entry.issue === 2);
    assert.equal(f.row(2)[1], 'WORKING · IN PROGRESS');
    assert.ok(idle(), 'the quiet gate raises TASK_IDLE');
    assert.deepEqual(aged(), [], readers ? 'the open TASK_IDLE says why it waits' : 'not before the binding reads it');
    const answered = state.answerFinding(f.parent(), { id: idle().id, state: 'disposed', reason: 'the owner restarts it tomorrow', now: iso(T0) });
    f.store.mutate('parent', 1, { writer: holder, change: doc => ({ ...doc, attention: answered.attention }) });
    f.at(T0 + HOUR);
    const report = f.run();
    if (!readers) { assert.deepEqual(aged(), [], 'not before the binding reads it'); continue; }
    assert.deepEqual(aged(), ['2 1d']);
    assert.match(report.findings.find(entry => entry.code === 'WAIT_AGED').detail, /^shown WORKING · IN PROGRESS \(G1 quiet since 2026-12-01 19:00 SGT, controller to confirm\), with no checkpoint from its gate since 2026-12-01T11:00Z \(1 day\)$/);
    f.at(T0 + 25 * HOUR);
    f.run();
    assert.deepEqual(aged(), ['2 2d']);
  }
});

// --- Last Updated on real work (S3, #1671 row 11) ----------------------------------------------------
// On 2 Dec many tasks showed 08:52 with nothing new: every state write stamped the time Last Updated read.
const EARLIER = '2026-12-01T00:00:00.000Z';
const workedAfter = (doc, change) => { const next = change(structuredClone(doc)); state.stampChild(doc, next, iso(T0)); return next.private.worked_at; };

test('red-first: a bookkeeping write leaves the work time alone; real work moves it', () => {
  const { doc: base } = shape(40, { pr: { number: 400, state: 'OPEN', head: SHA }, rows: { ticked: 1, total: 3 } });
  const doc = { ...base, private: { ...base.private, worked_at: EARLIER } };
  for (const [name, change] of [
    ['journals seen', next => ({ ...next, journals_seen: { [`g1-40-a--${'1'.repeat(16)}.json`]: SHA } })],
    ['a started mark', next => ({ ...next, private: { ...next.private, started_at: iso(T0) } })],
    ['a next action', next => ({ ...next, next_action: 'Controller: read the review' })],
    ['the Toolkit version stamp', next => ({ ...next, volatile: { written_at: iso(T0), toolkit: '3.229.0' } })],
    // #1467 row 232 (owner, 22 Dec 2026, INT-TK1467-5): row ticks, blockers, releases and lifecycle writes are
    // the controller's records, not work on the task. Red on 41ad7d4: each moved the time.
    ['a row ticked', next => ({ ...next, private: { ...next.private, done_when: { ticked: 2, total: 3 } } })],
    ['a blocker recorded', next => ({ ...next, blockers: ['task #41: first'] })],
    ['a release set', next => ({ ...next, release: 'v3.340.0' })],
    ['the lifecycle', next => ({ ...next, lifecycle: 'WAITING_OWNER' })],
  ]) assert.equal(workedAfter(doc, change), EARLIER, name);
  for (const [name, change] of [
    ['a gate assigned', next => state.assignGate(next, { assignment: 'g1-40-b', role: 'G1', now: iso(T0) })],
    ['a gate return', next => ({ ...next, gate: { ...next.gate, state: 'SUBMITTED', returns: [...next.gate.returns, { return_id: 'g1-40-r1', verdict: 'READY_FOR_G2', consumed: false, epoch: 1 }] } })],
    ['a review verdict', next => ({ ...next, review: { ...next.review, verdicts: [...next.review.verdicts, { verdict: 'PASSED', head: SHA }] } })],
    ['a PR opened', next => ({ ...next, prs: [...(next.prs || []), { number: 401, state: 'OPEN', merge_sha: null }] })],
    ['a push to the task PR', next => ({ ...next, pr: { ...next.pr, head: 'b'.repeat(40) } })],
    ['the task PR merged', next => ({ ...next, pr: { ...next.pr, state: 'MERGED' } })],
    ['the task PR closed', next => ({ ...next, pr: { ...next.pr, state: 'CLOSED' } })],
    ['a UAT result', next => ({ ...next, uat: { state: 'PASSED', at_head: SHA } })],
  ]) assert.equal(workedAfter(doc, change), iso(T0), name);
  assert.equal(workedAfter(shape(42).doc, next => next), undefined, 'a document with no real work yet has no work time');
});

// No comment is an input: the pass draws the row from the task's document alone (programme-row-paint.test.cjs
// has the #1467 row 232 check that a pass reading a record comment leaves the time alone).
test('Last Updated shows the last real work, never a bookkeeping write', () => {
  const task = shape(43, { pr: { number: 430, state: 'OPEN', head: SHA } });
  task.doc.private = { ...task.doc.private, worked_at: '2026-12-02T01:00:00.000Z' };
  task.doc.volatile = { written_at: '2026-12-02T09:00:00.000Z' };
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [task.outcome] }), revision: 1 };
  const docs = new Map([[43, task.doc]]);
  const cell = () => state.renderParentBlockBody(parent, docs, new Map(), state.boardFacts(parent, docs, { now: T0 }))
    .split('\n').find(line => line.includes('|#43|')).split('|')[5];
  assert.equal(cell(), '2026-12-02 09:00', 'the last real work (01:00Z), not the 09:00Z bookkeeping write');
  delete task.doc.private.worked_at;
  assert.equal(cell(), '2026-12-02 17:00', 'before its first real work, a document shows its last write');
});

// #1467 (owner, 4 Dec 2026): #1467 read Last Updated 3 Dec 23:49 SGT while its four stacked PRs got new
// heads overnight. Its tracked PR was the merged #1561 and the stacked PRs sat in `prs`, whose entries hold
// no head, so no push changed the work digest. Each pass notes every head it sees on the task's PRs
// (notePrHeads, as desiredChild does); a new head on any open task PR is now work. Red on 1436c1b.
test('red-first (#1467): a push to a stacked open task PR moves Last Updated; a merged PR\'s head never does', () => {
  const OLD = 'b'.repeat(40);
  const NEW = 'c'.repeat(40);
  const { doc: base } = shape(45, { pr: { number: 450, state: 'MERGED', head: SHA }, prs: [{ number: 452, state: 'OPEN', merge_sha: null }, { number: 451, state: 'OPEN', merge_sha: null }, { number: 450, state: 'MERGED', merge_sha: 'd'.repeat(40) }] });
  const doc = state.notePrHeads({ ...base, private: { ...base.private, worked_at: EARLIER } }, [{ pr: 451, head: OLD }, { pr: 452, head: OLD.replace(/b/g, 'e') }]);
  assert.equal(workedAfter(doc, next => state.notePrHeads(next, [{ pr: 451, head: OLD }])), EARLIER, 'the same heads seen again are no work');
  assert.equal(workedAfter(doc, next => state.notePrHeads(next, [{ pr: 451, head: NEW }])), iso(T0), 'a new head on a stacked open PR is work');
  assert.equal(workedAfter(doc, next => state.notePrHeads(next, [{ pr: 450, head: NEW }])), EARLIER, 'a merged PR\'s head noted later is not');
});

// S3 review L2: a document from before the stamp has no worked_at, so Last Updated fell back to its
// last write, which every bookkeeping write moved. Its first bookkeeping write now keeps that time.
test('red-first: a document with no work time takes its last write as its work time on its first bookkeeping write', () => {
  const { doc: base } = shape(44, { pr: { number: 440, state: 'OPEN', head: SHA } });
  const doc = { ...base, volatile: { written_at: EARLIER } };
  assert.equal(doc.private.worked_at, undefined);
  const next = structuredClone(doc);
  next.next_action = 'Controller: read the review';
  state.stampChild(doc, next, iso(T0));
  assert.equal(next.private.worked_at, EARLIER, 'frozen at the last write, not the bookkeeping write\'s time');
  const later = { ...structuredClone(next), journals_seen: { [`g1-44-a--${'1'.repeat(16)}.json`]: SHA } };
  state.stampChild({ ...next, volatile: { written_at: iso(T0) } }, later, iso(T0 + HOUR));
  assert.equal(later.private.worked_at, EARLIER, 'and stays there through later bookkeeping');
});

// S3 review L1: the write stamps the work time and the blockers' change time, so a patch cannot set
// either (a future time would pin a task to the top of its band).
test('red-first: update --patch cannot set private.worked_at or private.blockers_at', () => {
  const { doc } = shape(45);
  const parentDoc = state.claimDocument(state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), holder, {});
  for (const key of ['worked_at', 'blockers_at']) {
    assert.throws(() => state.applyPatch('child', doc, { private: { [key]: '2030-01-01T00:00:00.000Z' } }, { writer: holder, parentDoc }),
      error => error.code === 'PATCH_REFUSED' && error.message.includes(`private.${key}`), key);
  }
});

// S3 review round 2, L1: the agent UAT's time is the write's own stamp (stampAgentUat), so a patch that
// sets it is refused, not dropped in silence; a record patched without it is stamped as before.
test('red-first: update --patch cannot set private.agent_uat.at; a record without it is still taken', () => {
  const { doc } = shape(46);
  const parentDoc = state.claimDocument(state.newParent({ repository: REPO, parentIssue: 1, outcomes: [] }), holder, {});
  const started = { state: 'STARTED', at_head: SHA, evidence: 'evidence/agent-uat/46.md' };
  assert.throws(() => state.applyPatch('child', doc, { private: { agent_uat: { ...started, at: '2026-12-01T00:00:00.000Z' } } }, { writer: holder, parentDoc }),
    error => error.code === 'PATCH_REFUSED' && error.message.includes('private.agent_uat.at'));
  const taken = state.applyPatch('child', doc, { private: { agent_uat: started } }, { writer: holder, parentDoc });
  assert.deepEqual(taken.private.agent_uat, started);
  const stamped = { ...taken, private: { ...taken.private, agent_uat: { ...started, at: '2026-12-02T00:00:00.000Z' } } };
  assert.throws(() => state.applyPatch('child', stamped, { private: { agent_uat: { at: '2026-12-03T00:00:00.000Z' } } }, { writer: holder, parentDoc }),
    error => error.code === 'PATCH_REFUSED', 'nor move a stamped one');
  assert.deepEqual(state.applyPatch('child', stamped, { private: { agent_uat: { state: 'PASSED' } } }, { writer: holder, parentDoc }).private.agent_uat.at, '2026-12-02T00:00:00.000Z', 'a new state keeps the old stamp until the write restamps it');
});

// S3 review L3: a new agent UAT run at the same head (new evidence) is new work, so it takes a new time.
test('red-first: an agent UAT restarted at the same head with new evidence takes a new start time', () => {
  const { doc: base } = shape(46);
  const first = { state: 'STARTED', at_head: SHA, evidence: 'Run 1 started.', at: EARLIER };
  const doc = { ...base, private: { ...base.private, agent_uat: first } };
  const stamp = (record, readers = true) => { const next = structuredClone(doc); next.private.agent_uat = record; state.stampChild(doc, next, iso(T0), { readers }); return next.private.agent_uat.at; };
  assert.equal(stamp({ ...first }), EARLIER, 'the same run keeps its start time');
  assert.equal(stamp({ state: 'STARTED', at_head: SHA, evidence: 'Run 2 started after the fix.' }), iso(T0), 'a new run is a new start');
  assert.equal(stamp({ state: 'STARTED', at_head: SHA, evidence: 'Run 2 started after the fix.' }, false), undefined, 'not before the binding reads the key');
});

// G2 L1 on PR 1733: a PASS that lists Lows or open Mediums owes its builder a fix first (FIX_DUE, as the
// landing read says), so its task is lane work reading Fix due, never the merge chore. The recorded verdict
// holds no Lows, so the board takes them from the verdicts a pass read (boardFacts' verdicts). Red on
// 54af00c: Merge due, the merge chore. Since the #1467 S2 round cap the verdict read carries its landing
// state: 'fix' (round 1 with findings) is Fix due; 'rows' (round 2 on, findings with no row) is the
// controller's findings chore, never a fix round.
test('red-first (G2 L1 on PR 1733): a PASS listing Lows reads Fix due, lane work; a clean PASS stays the merge chore', () => {
  const task = shape(52, { pr: { number: 520, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } });
  const read = verdicts => state.boardFacts({ outcomes: [task.outcome], attention: [] }, new Map([[52, task.doc]]), { now: T0, verdicts });
  const owed = read([{ number: 520, head: SHA, verdict: 'PASS', state: 'fix', lows: 2, mediums: 0 }]);
  assert.equal(state.statusCell(task.outcome, task.doc, owed), 'WORKING · IN PROGRESS');
  assert.equal(state.waitingCell(task.outcome, task.doc, owed), 'Fix due: PR #520 (its G2 PASS lists fixes)');
  assert.equal(state.controllerChore(task.outcome, task.doc, owed), null, 'a builder fix is lane work');
  assert.equal(state.waitingCell(task.outcome, task.doc, read([{ number: 520, head: SHA, verdict: 'PASS', state: 'fix', lows: 0, mediums: 1 }])), 'Fix due: PR #520 (its G2 PASS lists fixes)', 'an open Medium too');
  const rows = read([{ number: 520, head: SHA, verdict: 'PASS', state: 'rows', round: 2, unrowed: ['L1'], lows: 1, mediums: 0 }]);
  assert.equal(state.waitingCell(task.outcome, task.doc, rows), 'Rows due: PR #520 (its round-2 G2 findings L1 need DONE WHEN rows; no fix round)', 'round 2: rows, not a fix');
  assert.equal(state.controllerChore(task.outcome, task.doc, rows)?.kind, 'findings');
  // #1030 S3: a round-1 then=text Low whose row is there unticked needs the body or wording fix and the tick.
  const text = read([{ number: 520, head: SHA, verdict: 'PASS', state: 'rows', round: 1, unrowed: ['L1', 'L2'], unticked: ['L2'], lows: 2, mediums: 0 }]);
  assert.equal(state.waitingCell(task.outcome, task.doc, text), 'Rows due: PR #520 (its round-1 G2 findings L1 need DONE WHEN rows and L2 need the body or wording fix and a ticked row; no fix round)');
  assert.equal(state.controllerChore(task.outcome, task.doc, text)?.kind, 'findings');
  // A round-1 fix verdict's row and text Lows still hold the round-2 PASS, named as an earlier round's.
  const carried = read([{ number: 520, head: SHA, verdict: 'PASS', state: 'rows', round: 2, unrowed: ['L1', 'L2'], unticked: ['L2'], carried: ['L1', 'L2'], lows: 0, mediums: 0 }]);
  assert.equal(state.waitingCell(task.outcome, task.doc, carried), 'Rows due: PR #520 (its round-2 G2 findings L1 need DONE WHEN rows and L2 need the body or wording fix and a ticked row (L1, L2 from an earlier round\'s verdict); no fix round)');
  const invalid = read([{ number: 520, head: SHA, verdict: 'PASS', state: 'invalid', round: 1, reason: 'it has no count lines' }]);
  assert.equal(state.waitingCell(task.outcome, task.doc, invalid), 'Review held: PR #520 (its G2 verdict cannot land: the reviewer posts it again)', 'a count-less PASS is not clean');
  // A clean PASS, one at an older head, or no verdict read at all: the merge chore as before.
  for (const verdicts of [[{ number: 520, head: SHA, verdict: 'PASS', state: 'ready', lows: 0, mediums: 0 }], [{ number: 520, head: 'b'.repeat(40), verdict: 'PASS', state: 'fix', lows: 2, mediums: 0 }], undefined]) {
    assert.equal(state.controllerChore(task.outcome, task.doc, read(verdicts))?.kind, 'merge', JSON.stringify(verdicts));
  }
});

// #1808 board status rows (owner, 14 and 17 Dec 2026: INT-TK1808-1, INT-TK421-1760, INT-TK421-1679). Red on main
// (2b7a67a): a task whose pull request waits for CI, review or landing, or whose quiet builder holds a live
// assignment, read WORKING · LANE HELD; a task between slices read LANE HELD; a task on hold or set back to planned
// read WORKING · PAUSED and was a free lane's pick; a blocked task with a due merge showed only its blocker; and
// CURRENT named a merged pull request beside new work.
const bandOf = (task, options = {}) => { const read = state.taskBand(task.outcome, task.doc, factsFor(task, options)); return `${read.status} | ${read.reason}`; };

test('red-first (INT-TK1808-1): live work reads IN PROGRESS: a CI wait, a review wait, a landing and a quiet builder; a task between slices reads NEXT UP', () => {
  const ci = shape(90, { pr: { number: 900, state: 'OPEN', head: SHA }, rows: { ticked: 1, total: 3 } });
  assert.equal(bandOf(ci), 'WORKING · IN PROGRESS | PR #900 open: checks or review', 'its open pull request waits for CI or its review');
  const landing = shape(91, { pr: { number: 910, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } });
  assert.equal(bandOf(landing), 'WORKING · IN PROGRESS | Merge due: PR #910', 'a PASS at its head waits to land');
  const draft = shape(92, { pr: { number: 920, state: 'DRAFT', head: SHA } });
  assert.equal(bandOf(draft), 'WORKING · IN PROGRESS | PR #920 open: checks or review');
  const quiet = shape(93, { gate: { role: 'G1', id: 'g1-93-build', state: 'ACTIVE', at: T0 - 30 * HOUR, session: 'open' }, pr: { number: 930, state: 'OPEN', head: SHA },
    uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-93/RUN.md' } });
  assert.equal(bandOf(quiet, { journal: T0 - 26 * HOUR }), 'WORKING · IN PROGRESS | Owner: UAT on PR #930 owed', 'a live gate assignment (assigned, not returned or closed) is live work');
  const between = shape(94, { pr: { number: 940, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } });
  assert.equal(bandOf(between), 'NEXT UP | Merged; 2 of 3 rows left to build', 'between slices, nothing running: next up');
  const closed = shape(95, { gate: { role: 'G1', id: 'g1-95-build', state: 'ACTIVE', session: 'closed' } });
  assert.equal(bandOf(closed, { journal: T0 - 2 * HOUR }), 'NEXT UP | G1 active, session closed', 'a closed session is no live work');
  // A pull request another task tracks is that task's: this one waits on it, it is not its own work.
  const other = shape(96, { prs: [{ number: 961, state: 'OPEN', merge_sha: null }] });
  const read = state.taskBand(other.outcome, other.doc, { ...factsFor(other), tracked: new Map([[961, new Set([97])]]) });
  assert.equal(`${read.status} | ${read.reason}`, 'NEXT UP | Nobody on it', 'another task\'s open pull request is not this task\'s live work');
});

test('red-first (INT-TK421-1760, -1783): LANE HELD is gone; every status is listed in one list by queue number, and the order line says so', () => {
  assert.equal(state.NOW_LANE_HELD, undefined);
  assert.equal(state.NOW_PAUSED, undefined);
  const tasks = [
    shape(101, { lifecycle: 'HOLD' }),
    shape(102),
    shape(103, { pr: { number: 1030, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }),
    shape(104, { blockers: ['task #999: its schema lands first'] }),
    shape(105, { lifecycle: 'PLANNED' }),
    shape(106, { pr: { number: 1060, state: 'OPEN', head: SHA } }),
    shape(107, { pr: { number: 1070, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 4 } }),
  ];
  tasks[1].doc.private = { ...tasks[1].doc.private, started_at: iso(T0 - 48 * HOUR) };
  tasks[4].doc.private = { ...tasks[4].doc.private, started_at: iso(T0 - 48 * HOUR) };
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: tasks.map(task => task.outcome) }), revision: 1 };
  tasks.push(shape(108, { lifecycle: 'PLANNED' }));
  parent.outcomes.push(tasks[7].outcome);
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  const body = state.renderParentBlockBody(parent, docs, new Map(), state.boardFacts(parent, docs, { now: T0 }));
  const rows = body.split('\n').filter(line => /^\|[^-]/.test(line) && !line.startsWith('| Task')).map(line => `#${line.split('|')[2].slice(1)} ${line.split('|')[3]}`);
  assert.deepEqual(rows, ['#101 ON HOLD', '#102 NEXT UP', '#103 WORKING · IN PROGRESS · 0 lanes', '#104 BLOCKED', '#105 ON HOLD',
    '#106 WORKING · IN PROGRESS · 1 lane', '#107 NEXT UP', '#108 QUEUED']);
  assert.match(body, /Order: every open task by Queue #/);
  assert.doesNotMatch(body, /LANE HELD|PAUSED/);
});

test('red-first (INT-TK421-1679): ON HOLD is only a task parked on purpose; the pick never takes it and it keeps its number', () => {
  const held = shape(110, { lifecycle: 'HOLD', pr: { number: 1100, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } });
  const planned = shape(111, { lifecycle: 'PLANNED', gate: { role: 'G1', id: 'g1-111-a', state: 'RETIRED', session: 'closed' }, pr: { number: 1110, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 7 } });
  const plannedOpen = shape(112, { lifecycle: 'PLANNED', pr: { number: 1120, state: 'OPEN', head: SHA } });
  const next = shape(113, { pr: { number: 1130, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } });
  assert.equal(bandOf(held), 'ON HOLD | On hold');
  assert.equal(bandOf(planned), 'ON HOLD | Set back to planned');
  assert.equal(bandOf(plannedOpen), 'WORKING · IN PROGRESS | PR #1120 open: checks or review', 'set back to planned with its PR open is not parked');
  const board = laneBoard([held, planned, next]);
  const picks = state.pickOrder(board.parent, board.docs, board.facts).rows.map(row => `${row.number} #${row.outcome.issue} ${row.waits ? 'waits' : 'can start'}`);
  assert.deepEqual(picks, ['110 #110 waits', '111 #111 waits', '113 #113 can start'], 'each keeps its number; the parked ones wait');
  assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), 113, 'the lowest number that can start, never an ON HOLD one');
  const queue = state.explainQueue(board.parent, board.docs, board.facts);
  assert.match(queue.rows[0].why, /^waits \(On hold\)/);
});

// #1808 rows 183 and 195 (owner, 21 Dec 2026, INT-TK1808-16): only IN PROGRESS keeps the `WORKING · ` prefix, so it
// marks just the tasks with work in flight or their sign-off due (row 194).
test('red-first (#1808 rows 183, 195): only IN PROGRESS reads WORKING ·; NEXT UP, ON HOLD and BLOCKED do not', () => {
  assert.deepEqual([state.NOW_IN_PROGRESS, state.NOW_NEXT_UP, state.NOW_ON_HOLD, state.NOW_BLOCKED],
    ['WORKING · IN PROGRESS', 'NEXT UP', 'ON HOLD', 'BLOCKED']);
  const tasks = [shape(120, { lifecycle: 'HOLD' }), shape(121, { pr: { number: 1210, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }),
    shape(122, { pr: { number: 1220, state: 'MERGED', head: SHA }, rows: { ticked: 3, total: 3 } }), shape(123, { pr: { number: 1230, state: 'OPEN', head: SHA } })];
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: tasks.map(task => task.outcome) }), revision: 1 };
  const docs = new Map(tasks.map(task => [task.outcome.issue, task.doc]));
  const body = state.renderParentBlockBody(parent, docs, new Map(), state.boardFacts(parent, docs, { now: T0 }));
  const cells = body.split('\n').filter(line => /^\|[^-]/.test(line) && !line.startsWith('| Task')).map(line => line.split('|')[3].trim());
  assert.deepEqual(cells, ['ON HOLD', 'NEXT UP', 'WORKING · IN PROGRESS · 0 lanes', 'WORKING · IN PROGRESS · 1 lane']);
});

// #1808 row 211 (owner, 21 Dec 2026): #2249 was filed PLANNED and started only by a pull request built on another task
// (PR 2241 on #1451) that landed two of its rows; nobody set it back, yet it read ON HOLD "Set back to planned". A planned
// task that only merged work started reads as started; "Set back to planned" is only for a task a gate worked on before,
// or one started some other way. Red on main: the first read WORKING · ON HOLD | Set back to planned.
test('red-first (#1808 row 211): a planned task a merged pull request started reads NEXT UP; only a real set-back reads ON HOLD', () => {
  const merged = { prs: [{ number: 2241, state: 'MERGED', merge_sha: SHA }], rows: { ticked: 2, total: 4 } };
  const split = shape(2249, { lifecycle: 'PLANNED', ...merged });
  assert.equal(bandOf(split), 'NEXT UP | Merged; 2 of 4 rows left to build', 'started by merged work, never set back');
  const worked = shape(2250, { lifecycle: 'PLANNED', gate: { role: 'G1', id: 'g1-2250-a', state: 'RETIRED', session: 'closed' }, ...merged });
  assert.equal(bandOf(worked), 'ON HOLD | Set back to planned', 'a gate worked on it before, so planned again is a set-back');
  const board = laneBoard([split, worked]);
  assert.equal(state.freeLanePick(board.parent, board.docs, board.facts), 2249, 'the started one is a pick; the set-back one is parked');
});

test('red-first (#1808 row: a due merge shows on a blocked task too): a BLOCKED row names its due merge', () => {
  const review = { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] };
  const blocked = shape(120, { pr: { number: 1200, state: 'OPEN', head: SHA }, review, blockers: ['task #999: its schema lands first'] });
  assert.equal(bandOf(blocked), 'BLOCKED | Blocked: task #999: its schema lands first; Merge due: PR #1200');
  const owner = shape(121, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the release copy', pr: { number: 1210, state: 'OPEN', head: SHA }, review });
  assert.equal(bandOf(owner), 'BLOCKED | Owner: pick the release copy; Merge due: PR #1210');
  const fix = shape(122, { pr: { number: 1220, state: 'OPEN', head: SHA }, review, blockers: ['task #999: its schema lands first'] });
  assert.equal(bandOf(fix, { fixOwed: new Set([`1220:${SHA}`]) }), 'BLOCKED | Blocked: task #999: its schema lands first', 'a fix due is no merge');
  assert.equal(state.controllerChore(blocked.outcome, blocked.doc, factsFor(blocked)), null, 'the row says it; the merge stays the controller\'s call, never a new chore');
});

test('red-first (#1808 row: CURRENT shows no merged pull request beside new work): only an open pull request is named on an In progress line', () => {
  const merged = shape(130, { gate: { role: 'G1', id: 'g1-130-build', state: 'ACTIVE', at: T0 - HOUR, session: 'open' }, pr: { number: 1300, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } });
  const open = shape(131, { gate: { role: 'G1', id: 'g1-131-build', state: 'ACTIVE', at: T0 - HOUR, session: 'open' }, pr: { number: 1310, state: 'OPEN', head: SHA } });
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [merged.outcome, open.outcome] }), revision: 1 };
  const docs = new Map([[130, merged.doc], [131, open.doc]]);
  const journals = new Map([[130, new Map([['g1-130-build', null]])], [131, new Map([['g1-131-build', null]])]]);
  const current = state.renderCurrentBlockBody(parent, docs, new Map(), iso(T0), null, state.boardFacts(parent, docs, { now: T0, journals }));
  const lines = current.split('\n').filter(line => line.startsWith('- #'));
  assert.deepEqual(lines, ['- #130 #130 · G1 starting', '- #131 #131 · PR #1310 · G1 starting']);
});

// #1808 row 259 (22 Dec 2026): a merge due for two days read the same as one due for a minute. An IN PROGRESS row with no work
// for 3 hours says since when, whatever its next step.
const PASSED = { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] };
const workedAt = (task, hours) => { task.doc.private = { ...task.doc.private, worked_at: iso(T0 - hours * HOUR) }; assert.deepEqual(state.validateChild(task.doc), []); return task; };
const checks = running => ({ state: running ? 'PENDING' : 'GREEN', at_head: SHA, required_total: 1, required_passed: running ? 0 : 1 });
const QUIET = '; quiet since 2026-12-02 20:00 SGT';
test('red-first (#1808 row 259): an IN PROGRESS row with no work for 3 hours ends with "quiet since <time>", whatever its next step', () => {
  const open = (issue, extra = {}) => shape(issue, { pr: { number: issue * 10, state: 'OPEN', head: SHA }, ...extra });
  const cases = [
    ['a merge due', open(140, { review: PASSED }), {}, 'Merge due: PR #1400'],
    ['a fix due', open(141, { review: PASSED }), { fixOwed: new Set([`1410:${SHA}`]) }, 'Fix due: PR #1410 (its G2 PASS lists fixes)'],
    ['a review due', open(142), {}, 'PR #1420 open: checks or review'],
    ['a closed session', open(143, { gate: { role: 'G1', id: 'g1-143-a', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'closed', closedAt: T0 - 5 * HOUR } }), { journal: T0 - 6 * HOUR }, 'G1 active, session closed'],
    ['a sign-off due from the controller', shape(144, { pr: { number: 1440, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 } }), {}, 'Sign-off due: Controller: close it'],
  ];
  for (const [what, task, options, reason] of cases) {
    assert.equal(bandOf(workedAt(task, 5), options), `WORKING · IN PROGRESS | ${reason}${QUIET}`, what);
    assert.equal(bandOf(workedAt(task, 2), options), `WORKING · IN PROGRESS | ${reason}`, `${what}, worked on 2 hours ago`);
  }
});

test('(#1808 row 259): a wait on the owner, a running check, a chat at work and a row of another status get no quiet time', () => {
  const open = (issue, extra = {}) => ({ number: issue * 10, state: 'OPEN', head: SHA, ...extra });
  const cases = [
    ['an owner UAT', shape(150, { pr: { number: 1500, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 }, uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat-150/RUN.md' } }), {}],
    ['a running check', shape(151, { pr: open(151, { checks: checks(true) }) }), {}],
    ['a chat at work', shape(152, { gate: { role: 'G1', id: 'g1-152-a', state: 'ACTIVE', at: T0 - 9 * HOUR, session: 'open' }, pr: open(152) }), { journal: T0 - HOUR }],
    ['NEXT UP', shape(153, { pr: { number: 1530, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }), {}],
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
// page shows no cap; a task waiting on its landing or its sign-off reads IN PROGRESS with what is due.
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
  const facts = state.boardFacts(parent, docs, { now: T0, journals });
  const body = state.renderParentBlockBody(parent, docs, new Map(), facts);
  const rows = body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim()).join(' | '));
  assert.deepEqual(rows, [
    '#170 | WORKING · IN PROGRESS · 2 lanes | G0',
    '#171 | WORKING · IN PROGRESS · 1 lane | G1',
    '#172 | WORKING · IN PROGRESS · 1 lane | Merge due: PR #1720',
    '#173 | WORKING · IN PROGRESS · 0 lanes | Progress: 2/2, Sign-off due: Controller: close it',
    '#174 | WORKING · IN PROGRESS · 0 lanes | Progress: 2/2, Sign-off due: Owner: UAT on PR #1740',
    '#175 | BLOCKED | Blocked: task #171: its schema lands first',
  ]);
  const shown = rows.reduce((sum, row) => sum + Number(/· (\d+) lanes?/.exec(row)?.[1] || 0), 0);
  assert.equal(shown, state.lanesInUse(parent, docs, facts), 'the page adds up to the count the cap is held to');
  assert.doesNotMatch(body, /\blane cap\b|\bcap \d|\bof \d+ lanes?\b/, 'the cap is never on the page');
});
