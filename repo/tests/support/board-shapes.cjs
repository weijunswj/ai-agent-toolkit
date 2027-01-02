'use strict';

// Task documents in the shapes the board's status rule reads (programme-state.cjs taskBand), and the board facts for one task.
const assert = require('node:assert/strict');
const { openPr, withCycles } = require('./board-facts.cjs');

const HOUR = 60 * 60 * 1000;
const iso = ms => new Date(ms).toISOString();

// `state` is the programme state module under test, `at` the tests' clock.
function boardShapes(state, { at: T0, repository: REPO }) {
  // A task's document in one shape. `gate`: { role, id, state, at (assigned and launched), session: 'open' |
  // 'closed' | 'unlaunched' | 'none', closedAt, host (the recorded host, claude-code unless given), seen (when
  // the controller last saw it working) }. Every shape is a document the validator accepts.
  function shape(issue, { lifecycle = 'ACTIVE', gate = null, pr = null, prs = undefined, uat = null, agent = null, blockers = [], rows = null, next = null, after, review = null, reads = {} } = {}) {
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
    // A pull request whose review passed has green checks at its head, unless the test gives its checks.
    if (pr) doc.pr = { ...doc.pr, ...(review?.state === 'PASSED' && pr.head ? { checks: { state: 'GREEN', at_head: pr.head, required_total: 1, required_passed: 1 } } : {}), ...pr };
    // What a pass keeps of an open one: its checks as given (green unless the test says), with `reads` over it; null for none kept.
    if (['OPEN', 'DRAFT'].includes(pr?.state) && pr.head && reads) doc.private = { ...doc.private, open_prs: [openPr(pr.number, pr.head, { ...(pr.checks ? { checks: pr.checks.at_head === pr.head ? { GREEN: 'GREEN', RED: 'RED', PENDING: 'RUNNING' }[pr.checks.state] ?? 'UNREAD' : 'UNREAD' } : {}), draft: pr.state === 'DRAFT', ...reads })] };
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
  // current assignment, the UNBLOCKED tasks and the finished ones; no wait is recorded for a row.
  function factsFor({ outcome, doc }, { now = T0, journal, unblocked = false, finished = [], fixOwed = null, owedMerged = new Map(), reviewHeld = new Map(), rowsDue = false, closeHanded = false } = {}) {
    const journals = new Map(journal !== undefined ? [[outcome.issue, new Map([[doc.gate.assignment.id, journal === null ? null : iso(journal)]])]] : []);
    const facts = { now, journals, unblocked: new Set(unblocked ? [outcome.issue] : []), finished: new Set(finished), fixOwed, owedMerged, reviewHeld, rowsDue: new Set(rowsDue ? [outcome.issue] : []), closesHanded: new Set(closeHanded ? [outcome.issue] : []), rowWaits: () => null };
    return withCycles(state, facts, { outcomes: [outcome] }, new Map([[outcome.issue, doc]]));
  }

  return { shape, factsFor };
}

module.exports = { boardShapes };
