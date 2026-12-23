'use strict';

// Closing a gate's chat without locking one that works on. One chat may carry on under a newer assignment (a
// fix round), so closing the old one must neither be asked for nor take its push right. The failure it
// prevents: on 16 December 2026 three builders were asked to close, and then refused every push, while still
// building under a new assignment (INT-TK421-1727). The push check itself is toolkit-gate-chats.cjs.

const isText = value => typeof value === 'string' && value.trim() !== '';
const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const entriesOf = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);
const OVER = ['MERGED', 'CLOSED'];
// The full heads an assignment's returns name.
const returnedHeads = (doc, entry) => (doc?.gate?.returns || []).filter(item => item.assignment === entry.assignment && isSha(item.at_head)).map(item => item.at_head);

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
        const heads = returnedHeads(doc, entry);
        const numbers = heads.map(head => headPr.get(head));
        if (numbers.some(number => !number)) return;
        if (numbers.some(number => !OVER.includes(prs.get(number)?.state))) return;
        const prHeads = new Set([...heads, ...[...headPr].filter(([, number]) => numbers.includes(number)).map(([head]) => head)]);
        if (uatOwedAt(doc, prHeads)) return;
        if (numbers.length) why += `; PR ${[...new Set(numbers)].map(number => `#${number}`).join(', ')} merged or closed`;
      } else why += '; a later G1 took over its PRs';
    }
    due.push({ entry, why });
  });
  return due;
}

// The open entries with a session whose assignment is not finished, the only ones that may still be at work.
function unfinished(doc, facts) {
  const done = new Set(finishedGatesOf(doc, facts).map(({ entry }) => entry));
  return entriesOf(doc).filter(entry => isText(entry.session) && !entry.closed_at && !done.has(entry));
}

// The gate entries of a task whose chat still has live work. "Not finished" is no proof of it: a returned head
// replaced before a pass saw it keeps its assignment unfinished for good, and a finished chat then dropped out
// of every list that asks for its close (G2 M1 on PR 2130). Live work is the task's live assignment (`live`),
// whatever the task's lifecycle, since a closed issue marks a task done under a builder correcting it; for a G1
// also an open pull request that could be its own (the ones its returns name, or any of the task's while a
// returned head names none), or a UAT still owed at those, unless the task is over (`over`).
function workingGates(doc, facts) {
  const { prs, headPr, uatOwedAt, live, over } = facts;
  return unfinished(doc, facts).filter(entry => {
    if (entry.assignment === live) return true;
    if (entry.role !== 'G1') return false;
    const heads = returnedHeads(doc, entry);
    const named = heads.map(head => headPr.get(head));
    const own = new Set(named.length && named.every(Boolean) ? named : prs.keys());
    if ([...own].some(number => prs.has(number) && !OVER.includes(prs.get(number).state))) return true;
    return !over && uatOwedAt(doc, new Set([...heads, ...[...headPr].filter(([, number]) => own.has(number)).map(([head]) => head)]));
  });
}

// The chats with live work on a task, over its jobs' views ([{ name, doc }]), each session once: [{ session, frees }];
// `gatesOf(view)` is workingGates with the programme's facts, `heldBy(view)` the cycle a job at no work still holds
// (programme-state.cjs returnedCycle). `frees` is the slice whose interrupt frees a lane now, or
// false: a plan at work, or a build at work that has no pull request yet. A lane is a pull request's cycle
// (programme-state.cjs liveCycles), so interrupting a review, a fix round or a build whose pull request is open frees
// none, and neither does stopping a chat's turn. The failure it prevents: the governance advice named a chat to pause
// whose lane stayed held, so the governance gate was refused at the cap (#1808 row 218).
function workingChats(views, { gatesOf, heldBy }) {
  const chats = new Map();
  for (const { name, doc } of views) {
    const { state, assignment, returns } = doc?.gate || {};
    const atWork = ['ASSIGNED', 'ACTIVE'].includes(state) ? assignment?.id : null;
    const pending = ['OPEN', 'DRAFT'].includes(doc?.pr?.state) || doc?.private?.fix_round?.assignment === atWork
      || (returns || []).some(entry => entry.assignment === atWork && isSha(entry.at_head)) || Boolean(doc?.gate && heldBy(doc)?.pr);
    const frees = assignment?.role === 'G0' || (assignment?.role === 'G1' && !pending) ? name : false;
    for (const entry of gatesOf(doc)) chats.set(entry.session, chats.get(entry.session) || (atWork && entry.assignment === atWork ? frees : false));
  }
  return [...chats].map(([session, frees]) => ({ session, frees }));
}

// The returned heads no pass has seen, of the G1 entries with no live work known: [{ entry, head }]. Such a
// head is either an old one, replaced before a pass, or on a pull request no pass has read yet, so a close asks
// GitHub which (GateChatClose).
function unseenReturns(doc, facts) {
  const working = new Set(workingGates(doc, facts));
  return unfinished(doc, facts).filter(entry => entry.role === 'G1' && !working.has(entry))
    .flatMap(entry => returnedHeads(doc, entry).filter(head => !facts.headPr.has(head)).map(head => ({ entry, head })));
}


// One assignment's chat on this computer, as the controller closes or records it. `records` is this
// computer's gate session records (programme-attention-cache.cjs), `readChild` a task's live document, `gates`
// the programme's own workingGates and unseenReturns of a document, and `openPullAt(head)` whether GitHub has
// an open pull request holding that commit. `gateChats()` gives the gate chat store module, passed in so this
// file requires nothing back.
class GateChatClose {
  #at;
  constructor({ repository, issue, assignment, deps, gates, records, readChild, openPullAt, gateChats }) {
    this.#at = { repository, issue, assignment, deps, gates, records, readChild, openPullAt, gateChats };
    Object.freeze(this);
  }

  // A rehearsal, or a test that gives no user state folder, never touches this computer's gate chats.
  get #off() { const { deps } = this.#at; return Boolean(deps.rehearsal || (deps.originUrl && !deps.userStateDir)); }

  // What the session with `hash` still works on in one task's document: { under } its assignment, { unread }
  // what could not be read to know, or null.
  #workIn(doc, hash) {
    const { gates, records, openPullAt } = this.#at;
    const same = entry => records.gateSessionHash(entry.session) === hash;
    const here = gates.working(doc).find(same);
    if (here) return { under: here.assignment };
    let unread = null;
    for (const { entry, head } of gates.unseen(doc).filter(item => same(item.entry))) {
      try { if (openPullAt(head)) return { under: entry.assignment }; }
      catch { unread = { unread: `the pull requests of ${head.slice(0, 7)}, which ${entry.assignment} returned, could not be read, so whether it still works is not known` }; }
    }
    return unread;
  }

  // The same over this task's document `doc` and every other task this computer recorded the session open for,
  // read live. What cannot be read never counts as no work, so an unread task never locks a builder.
  #work(hash, doc) {
    const { repository, issue, deps, records, readChild } = this.#at;
    const recorded = records.readGateSessions(repository, deps);
    let found = this.#workIn(doc, hash);
    if (recorded === null) found = found || { unread: 'the gate records on this computer could not be read, so whether it works on another task is not known' };
    for (const record of recorded || []) {
      if (found?.under) break;
      if (record.issue === issue || record.closed || record.sessions.at(-1) !== hash) continue;
      try { found = this.#workIn(readChild(record.issue), hash) || found; }
      catch { found = found || { unread: `#${record.issue} could not be read, so whether it still works there under ${record.assignment} is not known` }; }
    }
    return found;
  }

  // A builder's gate record closed releases its branch (INT-TK421-1705, gate-chats releaseClosed), except where
  // its chat has live work under another assignment, or that could not be read: that chat keeps its push right
  // until that assignment closes. Returns { said, next }, the answer's words and what they ask of the controller
  // ('' for nothing), or null with nothing to release.
  release(hashes, doc) {
    if (!hashes.length || this.#off) return null;
    const { issue, assignment, deps, gateChats } = this.#at;
    const kept = new Map(hashes.map(hash => [hash, this.#work(hash, doc)]).filter(([, work]) => work));
    const released = gateChats().releaseClosed({ directory: deps.userStateDir, hashes: hashes.filter(hash => !kept.has(hash)), reason: `gate record closed: #${issue} ${assignment}` });
    if (!kept.size) return { said: released, next: '' };
    const why = [...new Set([...kept.values()].map(({ under, unread }) => unread || `works on under ${under}`))];
    return { said: `${released}; ${kept.size} kept open (${why.join('; ')})`,
      next: [...kept.values()].some(work => work.under) ? '; its chat works on under its newer assignment, so never archive that chat yet'
        : '; whether its chat still works could not be read, so run this close again before you archive that chat' };
  }

  // A live assignment recorded for a builder chat whose earlier gate record was closed opens that chat again
  // (gate-chats reopenClosed). Returns { said }, the answer's words, or null with nothing to open: no builder, no
  // session recorded, or no live work on this task. Work that could not be read opens nothing, and is said.
  reopen(doc) {
    const { assignment, deps, records, gateChats } = this.#at;
    const entry = entriesOf(doc).find(item => item.assignment === assignment);
    if (this.#off || entry?.role !== 'G1' || !entry.session) return null;
    const hash = records.gateSessionHash(entry.session);
    const work = this.#workIn(doc, hash);
    if (!work) return null;
    const said = work.under ? gateChats().reopenClosed({ directory: deps.userStateDir, hash }) : `not reopened (${work.unread})`;
    return said ? { said } : null;
  }
}

module.exports = Object.freeze({ GateChatClose, finishedGatesOf, unseenReturns, workingChats, workingGates });
