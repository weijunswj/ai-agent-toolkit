'use strict';

// Closing a gate's chat without locking one that works on. One chat may carry on under a newer assignment (a
// fix round), so closing the old one must neither be asked for nor take its push right. The failure it
// prevents: on 16 December 2026 three builders were asked to close, and then refused every push, while still
// building under a new assignment (INT-TK421-1727). The push check itself is toolkit-gate-chats.cjs.

const isText = value => typeof value === 'string' && value.trim() !== '';
const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const entriesOf = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);

// The open gate entries of a task whose assignment is finished: each entry with no close recorded, not a run
// that records none (`recordsNoClose`). Finished: it is not the live assignment (the slot holds another one,
// or holds it RETIRED or INTERRUPTED); for a G1 also every PR its returns name is merged or closed, or a
// later G1 on the task has an entry (it owns those PRs now), and no UAT is owed at those PRs' heads unless
// the agent's UAT there is handed on (PASSED or OWNER_ONLY). A return whose head names no PR the task knows
// keeps its G1 open. `prs` and `headPr` are the task's PRs and their heads (programme-state.cjs taskPrHeads).
// Returns [{ entry, why }].
function finishedGatesOf(doc, { prs, headPr, uatOwedAt, recordsNoClose }) {
  const list = entriesOf(doc);
  const gate = doc?.gate || {};
  const due = [];
  list.forEach((entry, index) => {
    if (entry.closed_at || recordsNoClose(entry)) return;
    const current = gate.assignment?.id === entry.assignment;
    if (current && !['RETIRED', 'INTERRUPTED'].includes(gate.state)) return;
    let why = !current ? 'no longer the live assignment' : gate.state === 'RETIRED' ? 'accepted' : 'interrupted';
    if (entry.role === 'G1') {
      const later = list.slice(index + 1).some(other => other.role === 'G1');
      if (!later) {
        const heads = (gate.returns || []).filter(item => item.assignment === entry.assignment && isSha(item.at_head)).map(item => item.at_head);
        const numbers = heads.map(head => headPr.get(head));
        if (numbers.some(number => !number)) return;
        if (numbers.some(number => !['MERGED', 'CLOSED'].includes(prs.get(number)?.state))) return;
        const prHeads = new Set([...heads, ...[...headPr].filter(([, number]) => numbers.includes(number)).map(([head]) => head)]);
        if (uatOwedAt(doc, prHeads)) return;
        if (numbers.length) why += `; PR ${[...new Set(numbers)].map(number => `#${number}`).join(', ')} merged or closed`;
      } else why += '; a later G1 took over its PRs';
    }
    due.push({ entry, why });
  });
  return due;
}

// The assignment a host session still works under on this task, or null: an open gate entry of that session
// that is not in `finished` (finishedGatesOf). `isSession` tells the session by its
// recorded ID, so a caller that holds only its hash can ask.
function workingUnder(doc, finished, isSession) {
  const done = new Set(finished.map(({ entry }) => entry));
  return entriesOf(doc).find(entry => isText(entry.session) && !entry.closed_at && !done.has(entry) && isSession(entry.session))?.assignment ?? null;
}

// The gate sessions of a task that are due to close: each finished entry whose session is not still at work
// under another assignment.
function closeDueOf(doc, finished) {
  return finished.filter(({ entry }) => !workingUnder(doc, finished, session => session === entry.session));
}

// One assignment's chat on this computer, as the controller closes or records it. `records` is this
// computer's gate session records (programme-attention-cache.cjs), `readChild` a task's live document and
// `workingUnder(doc, isSession)` the programme's own. `gateChats()` gives the gate chat store module, passed in
// so this file requires nothing back.
class GateChatClose {
  static KEPT_OPEN = 'kept open';
  #at;
  constructor({ repository, issue, assignment, deps, workingUnder: under, records, readChild, gateChats }) {
    this.#at = { repository, issue, assignment, deps, under, records, readChild, gateChats };
    Object.freeze(this);
  }

  // A rehearsal, or a test that gives no user state folder, never touches this computer's gate chats.
  get #off() { const { deps } = this.#at; return Boolean(deps.rehearsal || (deps.originUrl && !deps.userStateDir)); }

  // The assignment the session with `hash` still works under, or null: on this task's document `doc`, else on
  // another task this computer recorded it open for, read live; a task that cannot be read counts as work, so
  // an unread one never locks a builder.
  #worksUnder(hash, doc) {
    const { repository, issue, deps, under, records, readChild } = this.#at;
    const same = session => records.gateSessionHash(session) === hash;
    const here = under(doc, same);
    if (here) return here;
    for (const record of records.readGateSessions(repository, deps) || []) {
      if (record.issue === issue || record.closed || record.sessions.at(-1) !== hash) continue;
      let there;
      try { there = under(readChild(record.issue), same); } catch { there = record.assignment; }
      if (there) return there;
    }
    return null;
  }

  // A builder's gate record closed releases its branch (INT-TK421-1705, gate-chats releaseClosed), except where
  // its chat works on under another live assignment: that chat keeps its push right until that assignment
  // closes. Returns the answer's words, or null with nothing to release.
  release(hashes, doc) {
    if (!hashes.length || this.#off) return null;
    const { issue, assignment, deps, gateChats } = this.#at;
    const working = new Map(hashes.map(hash => [hash, this.#worksUnder(hash, doc)]).filter(([, under]) => under));
    const released = gateChats().releaseClosed({ directory: deps.userStateDir, hashes: hashes.filter(hash => !working.has(hash)), reason: `gate record closed: #${issue} ${assignment}` });
    return working.size ? `${released}; ${working.size} ${GateChatClose.KEPT_OPEN} (works on under ${[...new Set(working.values())].join(', ')})` : released;
  }

  // A live assignment recorded for a builder chat whose earlier gate record was closed opens that chat again
  // (gate-chats reopenClosed). Returns the answer's words, or null with nothing to open: no builder, no session
  // recorded, or an assignment that is no longer live.
  reopen(doc) {
    const { assignment, deps, under, records, gateChats } = this.#at;
    const entry = entriesOf(doc).find(item => item.assignment === assignment);
    if (this.#off || entry?.role !== 'G1' || !entry.session || !under(doc, session => session === entry.session)) return null;
    return gateChats().reopenClosed({ directory: deps.userStateDir, hash: records.gateSessionHash(entry.session) });
  }
}

module.exports = Object.freeze({ GateChatClose, closeDueOf, finishedGatesOf, workingUnder });
