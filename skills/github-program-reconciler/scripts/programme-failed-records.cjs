'use strict';

// The chats on this computer whose last turn-end record failed (programme-checkpoint.cjs keeps the failures), and what
// ends one: a later good record of the same chat, proof that the controller has the chat's result, or the controller's own
// word. The session start and the turn-end owed check both name the ones left, by the name `settle` and `show` take.
//
// The failure it prevents (#1546 rows 197 and 280): chats that ended long ago, their work landed, were named at every
// session start for good, by a short code that no command found.
//
// Proof is only what came after the failure: the chat recorded as closed, a pull request its assignment returned on
// merged, or its return recorded by hand. An assignment that was only replaced or stopped proves nothing of its last turn.

const checkpoint = require('./programme-checkpoint.cjs');
const { ProgrammeError } = require('./resolve-executable.cjs');

const NAME = /^record-[0-9a-f]{16}-\d{0,20}$/;
const listOf = value => (Array.isArray(value) ? value : []);
const after = (time, at) => Date.parse(time ?? '') > Date.parse(at ?? '');

// One failure's name: its chat and its time, so a word given for one never ends the chat's next.
const nameOf = (hash, at) => `record-${hash}-${String(at ?? '').replace(/\D/g, '').slice(0, 20)}`;
const entryOf = ({ session_hash: hash, issue, assignment }, { pending }) => ({ name: nameOf(hash, pending.at), hash, issue: pending.issue ?? issue, assignment: pending.assignment ?? assignment ?? null, code: pending.code, at: pending.at });

class FailedRecords {
  #deps;
  constructor(deps = {}) { this.#deps = deps; }

  // Of the chats bound in the checkout at `root`, and of every chat of `repository` here.
  at(root) { return checkpoint.localSessionsFor(root, this.#deps).filter(session => session.errors.pending).map(session => entryOf(session.binding, session.errors)); }
  of(repository) {
    return checkpoint.localBindings(this.#deps).filter(binding => String(binding.repository).toLowerCase() === repository.toLowerCase())
      .map(binding => [binding, checkpoint.readErrors(binding.session_hash, this.#deps)]).filter(([, errors]) => errors.pending).map(found => entryOf(...found));
  }

  // The controller checked this failure: `reason` is what they found. Refused where no such failure is open, one that the
  // chat's newer failure replaced included.
  settle(repository, name, reason) {
    const entry = this.of(repository).find(item => item.name === name);
    if (!entry) throw new ProgrammeError('UNKNOWN_FINDING', `No failed record ${name} of ${repository} is open on this computer: it is settled, that chat failed again since (the session start names it by a new name), or it is kept on another computer. Nothing was written.`);
    if (!checkpoint.clearPending(entry.hash, this.#deps, { at: entry.at, reason })) throw new ProgrammeError('NOT_SAVED', `${name} could not be settled: its file on this computer could not be written, or that chat failed again just now. Nothing was settled; run it again.`);
    return entry;
  }

  // Ends each open failure of `repository` that task documents prove settled, and returns those. `docOf(issue)` gives a
  // task's document, or null; `mergedAt(pr)` when a pull request merged, or null; both may throw a coded error, and
  // then that failure stays named. `returned` ({ issue, assignment }) is whose return the controller recorded just now.
  settleProven(repository, { docOf, mergedAt, returned = null }) {
    return this.of(repository).filter(entry => {
      try {
        const why = returned?.issue === entry.issue && returned.assignment === entry.assignment ? 'its return was recorded by hand' : this.#proof(entry, docOf(entry.issue), mergedAt);
        return Boolean(why) && checkpoint.clearPending(entry.hash, this.#deps, { at: entry.at, reason: why });
      } catch (error) {
        if (!error.code) throw error;
        return false;
      }
    });
  }

  #proof({ assignment, at }, doc, mergedAt) {
    if (!doc || !assignment) return null;
    const { jobsOf } = require('./programme-state.cjs');
    const { taskPrHeads } = require('./programme-jobs.cjs');
    const chats = listOf(doc.private?.gate_sessions).filter(entry => entry.assignment === assignment);
    if (chats.length && chats.every(entry => after(entry.closed_at, at))) return 'its chat was recorded as closed after it';
    const jobs = jobsOf(doc);
    const name = jobs.ofAssignment(assignment);
    if (name === null) return null;
    const { prs, headPr } = taskPrHeads(doc);
    const newest = listOf(jobs.view(name).gate?.returns).findLast(entry => entry.assignment === assignment);
    const pr = prs.get(headPr.get(newest?.at_head));
    return pr?.state === 'MERGED' && after(mergedAt(pr.number), at) ? `its pull request #${pr.number} merged after it` : null;
  }
}

module.exports = Object.freeze({ FailedRecords, NAME });
