'use strict';

// What ends a failed turn-end record of a chat on this computer (programme-checkpoint.cjs keeps and lists them): a later good record of the same chat, proof that the controller has the chat's result, or the controller's own
// word. The session start and the turn-end owed check name the ones left.
//
// The failure it prevents (#1546 rows 197 and 280): chats that ended long ago, their work landed, were named at every
// session start for good, by a short code that no command found.
//
// Proof is only what came after the failure and is about the work it belongs to: the chat recorded as closed; a pull request
// its assignment returned on merged, with none of the task's still open, as the lost turn may have handed over that one;
// or that very turn's own return recorded by hand, by its id and head: another return says nothing of what was lost, and
// where the lost one is not known only the controller's word ends the line. An assignment that was only replaced or
// stopped proves nothing of its last turn.

const checkpoint = require('./programme-checkpoint.cjs');
const { ProgrammeError } = require('./resolve-executable.cjs');

const listOf = value => (Array.isArray(value) ? value : []);
const after = (time, at) => Date.parse(time ?? '') > Date.parse(at ?? '');

class FailedRecords {
  #deps;
  constructor(deps = {}) { this.#deps = deps; }

  // Of every chat of `repository` here, whichever folder it works in.
  #of(repository) { return checkpoint.failedRecords(this.#deps).filter(entry => String(entry.repository).toLowerCase() === repository.toLowerCase()); }

  // Whether this command ends records: not in a rehearsal, and a test that brings its own GitHub writes only to a folder it names.
  static kept(deps) { return !deps.rehearsal && (!deps.originUrl || Boolean(deps.sessionsDir)); }

  // The tasks whose documents settleProven asks for, each once.
  tasks(repository) { return [...new Set(this.#of(repository).map(entry => entry.issue).filter(issue => issue !== null))]; }

  // The controller checked this failure: `reason` is what they found. Refused where no such failure is open, one that the
  // chat's newer failure replaced included.
  settle(repository, name, reason) {
    const entry = this.#of(repository).find(item => item.name === name);
    if (!entry) throw new ProgrammeError('UNKNOWN_FINDING', `No failed record ${name} of ${repository} is open on this computer: it is settled, that chat failed again since (the session start names it by a new name), or it is kept on another computer. Nothing was written.`);
    if (!checkpoint.clearPending(entry.hash, entry.at, this.#deps, reason)) throw new ProgrammeError('NOT_SAVED', `${name} could not be settled: its file on this computer could not be written, or that chat failed again just now. Nothing was settled; run it again.`);
    return entry;
  }

  // Ends each open failure of `repository` that task documents prove settled, and returns those. `docOf(issue)` gives a
  // task's document, or null, and is asked once a task; `mergedAt(pr)` when a pull request merged, or null; both may throw a coded error, and
  // then that failure stays named. `returned` ({ issue, assignment, id, at_head }) is the return the controller recorded just now.
  settleProven(repository, { docOf, mergedAt, returned = null }) {
    const open = this.#of(repository).filter(entry => entry.issue !== null);
    const docs = new Map();
    const doc = issue => { if (!docs.has(issue)) docs.set(issue, docOf(issue)); return docs.get(issue); };
    const byHand = open.filter(entry => returned?.issue === entry.issue && returned.assignment === entry.assignment && checkpoint.sameReturn(entry.returned, returned));
    return open.filter(entry => {
      try {
        const why = byHand.length === 1 && byHand[0] === entry ? 'its return was recorded by hand' : this.#proof(entry, doc(entry.issue), mergedAt);
        return Boolean(why) && checkpoint.clearPending(entry.hash, entry.at, this.#deps, why);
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
    if ([...prs.keys(), ...headPr.values()].some(number => !['MERGED', 'CLOSED'].includes(prs.get(number)?.state))) return null;
    const newest = listOf(jobs.view(name).gate?.returns).findLast(entry => entry.assignment === assignment);
    const pr = prs.get(headPr.get(newest?.at_head));
    return pr?.state === 'MERGED' && after(mergedAt(pr.number), at) ? `its pull request #${pr.number} merged after it` : null;
  }
}

module.exports = Object.freeze({ FailedRecords });
