'use strict';

// A gate's returns: the controller records one (recordReturn) or gives its verdict (consumeReturn), and a pass
// captures one from its session's checkpoint journal (foldJournals). Each acts inside the job its assignment
// belongs to (programme-jobs.cjs). Nothing is read or written here: the document, the journal files and the
// review are passed in, and the changed document is given back. programme-state.cjs loads this file when the
// first of them runs and passes in what it shares with the other gate commands, so it is not required back.

const { ProgrammeError } = require('./resolve-executable.cjs');
const { MAIN, sliceText, withHeads } = require('./programme-jobs.cjs');

class GateReturns {
  #parts;
  constructor(parts) {
    this.#parts = parts;
    Object.freeze(this);
  }

  // The controller records an executor's return from its report, for a session without the turn-end
  // hook (cloud and Projects threads): completion mode toolkit_assisted. Returns are kept by return ID, in the
  // job its assignment belongs to; one at another job's pull request is refused (returnProblem). `seen` is what the
  // caller read live of the heads no sweep has seen (programme-job-heads.cjs).
  recordReturn(doc, { returnId, assignment, atHead = null, mode = 'toolkit_assisted', seen = [] }) {
    const { ASSIGNMENT_ID, RETURN_ID, jobsOf, changeJob, keepHeads, optional, isSha } = this.#parts;
    if (!RETURN_ID.test(String(returnId || ''))) throw new ProgrammeError('USAGE', 'return --record needs a return ID (letters, digits, dot, dash or underscore; up to 80).');
    if (!ASSIGNMENT_ID.test(String(assignment || ''))) throw new ProgrammeError('USAGE', 'return --record needs --assignment <id>.');
    if (!optional(atHead, isSha)) throw new ProgrammeError('USAGE', '--at-head must be a full 40-character SHA.');
    const name = jobsOf(doc).ofAssignment(assignment) ?? MAIN;
    const problem = this.#returnProblem(withHeads(doc, seen), name, { returnId, assignment, atHead });
    if (problem) throw new ProgrammeError(problem.code, `${problem.text}. Nothing was written.`);
    return keepHeads(changeJob(doc, name, view => this.#recordJobReturn(view, { returnId, assignment, atHead, mode })), seen);
  }

  // Why a return cannot be job `name`'s: another job holds its ID, or the pull request it was made on. Null when it can.
  #returnProblem(doc, name, { returnId, assignment, atHead }) {
    const { jobsOf, shortSha, isSha } = this.#parts;
    const jobs = jobsOf(doc);
    const used = jobs.ofReturn(returnId);
    if (used !== null && used !== name) return { code: 'RETURN_CONFLICT', text: `Return ${returnId} is already on ${sliceText(used)} of #${doc.issue}; a new submission needs a new return ID` };
    const holder = isSha(atHead) ? jobs.returnHolder(name, { assignment, head: atHead }) : null;
    return holder === null ? null : { code: 'PR_HELD', text: `Head ${shortSha(atHead)} is on the pull request of ${sliceText(holder)} of #${doc.issue}, and two jobs never return on one pull request` };
  }

  #recordJobReturn(doc, { returnId, assignment, atHead, mode }) {
    const { LIVE_GATE_STATES, clone } = this.#parts;
    const next = clone(doc);
    const gate = next.gate;
    if (gate.assignment?.id !== assignment || !LIVE_GATE_STATES.includes(gate.state)) {
      throw new ProgrammeError('STALE_ASSIGNMENT', `Assignment ${assignment} is not the live assignment of #${next.issue} (current: ${gate.assignment?.id || 'none'}, ${gate.state || 'no gate'}); its return is not recorded.`);
    }
    const existing = gate.returns.find(entry => entry.return_id === returnId);
    if (existing) {
      if (existing.consumed) throw new ProgrammeError('RETURN_CONFLICT', `Return ${returnId} was already consumed as ${existing.verdict}; a new submission needs a new return ID.`);
      return null;
    }
    if (!['ASSIGNED', 'ACTIVE'].includes(gate.state)) {
      throw new ProgrammeError('GATE_STATE', `#${next.issue} is ${gate.state}; a new return is recorded only while the gate is assigned or active.`);
    }
    gate.returns.push({ return_id: returnId, verdict: null, consumed: false, epoch: next.fence.epoch, assignment, at_head: atHead, mode });
    gate.state = 'SUBMITTED';
    next.next_action = `Controller: consume return ${returnId}`;
    return next;
  }

  // LIFE-1: returns are consumed by return ID, never by session. REOPEN keeps the assignment and its
  // session; the next submission needs a new return ID. Only the parent's holder consumes a return, and a
  // G1 acceptance needs a G2 review PASSED at the live PR head (`liveHead`, else the recorded PR head).
  // A consumed verdict is final, with one exception: the newest return consumed WAITING_OWNER takes the
  // owner's answer (ACCEPT or REOPEN, with `reason`) once, while the gate still waits at the same epoch
  // and assignment; ACCEPT runs the same checks as a first ACCEPT.
  // A G2 return is judged by `review`, the newest trusted `Toolkit-G2:` verdict the caller read from the
  // PR the return was made on for the return's head ({ verdict: PASS|FAIL, head, link, pr }, else
  // { checked: [PRs read] } or null): ACCEPT needs a PASS at that head and records it in `review`; a FAIL
  // there allows only REOPEN and is recorded as NOT_PASSED. Refusals name the PR read.
  // A G2 ACCEPT closes every older assignment's unconsumed return in the same write: a G1 return at the
  // passed head as ACCEPT, any other as REOPEN. Every consume is logged in the gate trail with `now`. All of it
  // happens inside the job that holds the return: another job's gate, returns and verdicts are never read.
  consumeReturn(doc, { verdict, writer = null, parentDoc = null, seen = [], ...judged }) {
    const { VERDICTS, isDecisionHolder, jobsOf, changeJob, keepHeads } = this.#parts;
    if (!VERDICTS.includes(verdict)) throw new ProgrammeError('USAGE', '--verdict must be ACCEPT, REOPEN or WAITING_OWNER.');
    if (!isDecisionHolder(parentDoc, writer)) throw new ProgrammeError('ROLE_REFUSED', 'Only the holder of the parent document (the controller) consumes a gate return.');
    const name = jobsOf(doc).ofReturn(judged.returnId) ?? MAIN;
    return keepHeads(changeJob(doc, name, view => this.#consumeJobReturn(view, { slice: jobsOf(doc).named ? name : null, verdict, ...judged })), seen);
  }

  #consumeJobReturn(doc, { slice, returnId, verdict, liveHead = undefined, review = undefined, reason = null, now = null }) {
    const { shortSha, assignmentRole, logGate, needsReason, clone, isInt, isObject, isSha, isText } = this.#parts;
    const next = clone(doc);
    const entry = next.gate.returns.find(item => item.return_id === returnId);
    if (!entry) throw new ProgrammeError('RETURN_UNKNOWN', `No return ${returnId} on issue ${next.issue}.`);
    let answer = null;
    if (entry.consumed) {
      if (entry.verdict === verdict) return null;
      if (entry.verdict !== 'WAITING_OWNER' || verdict === 'WAITING_OWNER') {
        throw new ProgrammeError('RETURN_CONFLICT', `Return ${returnId} was already consumed as ${entry.verdict}, not ${verdict}.`);
      }
      const newest = next.gate.returns.at(-1);
      if (newest.return_id !== returnId) throw new ProgrammeError('STALE_RETURN', `Return ${returnId} is not the newest return (${newest.return_id}); only the newest return waiting on the owner takes the owner's answer.`);
    }
    if (entry.epoch !== next.fence.epoch) throw new ProgrammeError('STALE_RETURN', `Return ${returnId} was submitted at epoch ${entry.epoch}; the document is at epoch ${next.fence.epoch}.`);
    if (entry.assignment && entry.assignment !== next.gate.assignment?.id) {
      throw new ProgrammeError('STALE_ASSIGNMENT', `Return ${returnId} belongs to assignment ${entry.assignment}; the current assignment is ${next.gate.assignment?.id || 'none'}.`);
    }
    if (entry.consumed) {
      if (next.gate.state !== 'WAITING_OWNER') throw new ProgrammeError('GATE_STATE', `#${next.issue} is ${next.gate.state || 'not assigned'}; the owner's answer is recorded only while the gate still waits on the owner.`);
      answer = needsReason(reason, `return --consume ${returnId} --verdict ${verdict} (the owner's answer)`);
    } else {
      const latest = next.gate.returns.filter(item => !item.consumed).at(-1);
      if (latest.return_id !== returnId) throw new ProgrammeError('STALE_RETURN', `Return ${returnId} is not the latest submission (${latest.return_id}).`);
      if (next.gate.state !== 'SUBMITTED') throw new ProgrammeError('GATE_STATE', `#${next.issue} is ${next.gate.state || 'not assigned'}; only a submitted return is consumed.`);
    }
    if (reason != null && !isText(String(reason).trim())) throw new ProgrammeError('USAGE', '--reason needs text.');
    if (verdict === 'ACCEPT' && next.gate.role === 'G1') {
      // The command line passes the live PR head; without it the last observed head is used.
      const head = liveHead === undefined ? next.pr.head : liveHead;
      // A body-only review carry at that head (the caller read it as the landing finder does) stands too.
      const passed = isSha(head) && ((next.review.state === 'PASSED' && next.review.verdicts.some(item => item.verdict === 'PASSED' && item.head === head))
        || (review?.carried === true && review.head === head));
      if (!passed) {
        throw new ProgrammeError('EVIDENCE_STALE', `G1 is accepted only after a G2 review PASSED at the live PR head (${isSha(head) ? shortSha(head) : 'no PR head found'}). Controller: leave this return as it is and start its review (assign --issue ${next.issue}${slice === null ? '' : ` --slice ${slice}`} --role G2 --assignment <new id> --supersede --reason <why>); accepting that G2 at this return's head accepts this return too. Where that review already PASSED at that head, record its verdict first. Consume this return as REOPEN only to send the builder back to work: its review then needs a second return.`);
      }
    }
    const at = isText(now) ? now : new Date().toISOString();
    // A verdict read from a PR other than the tracked one names that PR in the gate trail.
    let reviewedOn = null;
    if (next.gate.role === 'G2' && verdict !== 'WAITING_OWNER') {
      // The verdict counts only at the head this return judged (its at_head, else the head the caller read).
      const found = isObject(review) && isSha(review.head) && (!isSha(entry.at_head) || review.head === entry.at_head) ? review : null;
      // The PR the caller read: the one the verdict came from, else every PR it checked, else the tracked one.
      const checked = isObject(review) && Array.isArray(review.checked) ? review.checked.filter(number => isInt(number, 1)) : [];
      const pr = isInt(found?.pr, 1) ? `PR #${found.pr}` : checked.length ? `${checked.length > 1 ? 'PRs' : 'PR'} ${checked.map(number => `#${number}`).join(' or ')}`
        : next.pr?.number ? `PR #${next.pr.number}` : 'the task PR';
      if (isInt(found?.pr, 1) && found.pr !== next.pr?.number) reviewedOn = found.pr;
      if (verdict === 'ACCEPT' && found?.verdict === 'FAIL') {
        throw new ProgrammeError('REVIEW_FAILED', `The newest G2 verdict on ${pr} at ${shortSha(found.head)} is FAIL (${found.link}). Controller: consume this return as REOPEN; it records the FAIL.`);
      }
      if (verdict === 'ACCEPT' && found?.verdict !== 'PASS') {
        const head = isSha(entry.at_head) ? shortSha(entry.at_head) : 'the live head';
        throw new ProgrammeError('EVIDENCE_MISSING', `No G2 PASS for ${head} on ${pr} from an account that can write here. Controller: have the G2 post its \`Toolkit-G2: PASS <head> tier=<tier>\` verdict there, then consume again, or consume as REOPEN. Nothing was written.`);
      }
      if (found && ['PASS', 'FAIL'].includes(found.verdict)) {
        const outcome = found.verdict === 'PASS' ? 'PASSED' : 'NOT_PASSED';
        if (verdict === 'ACCEPT' || outcome === 'NOT_PASSED') {
          next.review.verdicts = [...next.review.verdicts.filter(item => item.head !== found.head), { reviewer: next.gate.assignment?.id || 'G2', head: found.head, verdict: outcome }];
          next.review.state = outcome;
        }
      }
      if (verdict === 'ACCEPT') {
        for (const older of next.gate.returns) {
          if (older.consumed || older === entry || (older.assignment && older.assignment === next.gate.assignment?.id)) continue;
          const role = older.assignment ? assignmentRole(next, older.assignment) : null;
          older.consumed = true;
          older.verdict = role === 'G1' && older.at_head === found.head ? 'ACCEPT' : 'REOPEN';
          logGate(next, { assignment: older.assignment || null, role, ended: 'CLOSED_BY_G2', return_id: older.return_id, verdict: older.verdict, at });
        }
      }
    }
    entry.consumed = true;
    entry.verdict = verdict;
    next.gate.state = verdict === 'REOPEN' ? 'ACTIVE' : verdict === 'WAITING_OWNER' ? 'WAITING_OWNER' : 'RETIRED';
    const why = answer || (reason != null ? String(reason).trim() : null);
    logGate(next, { assignment: entry.assignment || next.gate.assignment?.id || null, role: next.gate.role, ended: answer ? 'OWNER_ANSWERED' : 'CONSUMED',
      return_id: returnId, verdict, ...(why ? { reason: why } : {}), ...(reviewedOn ? { pr: reviewedOn } : {}), at });
    next.next_action = verdict === 'ACCEPT' ? `Controller: ${next.gate.role} accepted; assign the next gate or record completion`
      : verdict === 'REOPEN' ? `Executor: continue ${next.gate.role}; the next return needs a new return ID`
        : `Owner: answer the question, then Controller: consume return ${returnId} again as ACCEPT or REOPEN with --reason <the answer>`;
    return next;
  }

  // Reads checkpoint journals into a child document (pure). `observation.files` lists every journal
  // file for the issue ({ name, assignment, session_hash, sha, doc, error }). Only the one session
  // journaling the live assignment moves the gate: ASSIGNED becomes ACTIVE, and a new return in its
  // journal is captured (ACTIVE becomes SUBMITTED). A journal for any other assignment, or for an
  // interrupted, retired or unassigned gate, is reported once as STALE_ASSIGNMENT and never consumed.
  // Two sessions on one live assignment hold the gate (DUPLICATE_SESSION).
  // Each live job folds only the files of its own assignment, so one job's journal never moves another's gate.
  foldJournals(doc, observation) {
    const { jobsOf, changeJob, clone } = this.#parts;
    const findings = [];
    const holds = [];
    const files = observation?.files || [];
    const seen = { ...(doc.journals_seen || {}) };
    const fresh = file => seen[file.name] !== file.sha;
    const jobs = jobsOf(doc);
    const live = jobs.liveAssignments();
    const current = jobs.gated().map(({ name, doc: { gate } }) => `${jobs.named ? `${sliceText(name)} ` : ''}${gate?.assignment?.id || 'none'} ${gate?.state || ''}`.trim()).join(', ');
    for (const file of files.filter(entry => !live.has(entry.assignment) && fresh(entry))) {
      findings.push({ code: 'STALE_ASSIGNMENT', issue: doc.issue, detail: `a checkpoint from assignment ${file.assignment} (session ${file.session_hash.slice(0, 8)}) arrived after that assignment stopped being live; current: ${current}; not consumed` });
    }
    let next = clone(doc);
    for (const { name, doc: { gate } } of jobs.live().filter(job => job.doc.gate.assignment?.id)) {
      const own = files.filter(file => file.assignment === gate.assignment.id);
      const problem = entry => this.#returnProblem(next, name, { returnId: entry.return_id, assignment: gate.assignment.id, atHead: entry.at_head });
      next = changeJob(next, name, view => this.#foldJob(clone(view), own, { fresh, findings, holds, problem }));
    }
    // Every file read is seen; one that is gone is forgotten.
    for (const file of files) seen[file.name] = file.sha;
    for (const name of Object.keys(seen)) if (!files.some(file => file.name === name)) delete seen[name];
    if (Object.keys(seen).length || next.journals_seen) next.journals_seen = seen;
    return { doc: next, findings, holds };
  }

  // One live job's own journal files (`current`) read into its document `next`, which it returns.
  #foldJob(next, current, { fresh, findings, holds, problem }) {
    const { SESSION_HASH, shortSha, clone } = this.#parts;
    const { gate, issue } = next;
    const liveId = gate.assignment.id;
    // The session the controller already saw on this assignment counts even when its journal is gone.
    const sessions = new Set(current.map(file => file.session_hash));
    if (current.length && SESSION_HASH.test(String(gate.session_id || ''))) sessions.add(gate.session_id);
    if (sessions.size > 1) {
      holds.push({ code: 'DUPLICATE_SESSION', target: `#${issue}`, scope: 'gate',
        detail: `${sessions.size} sessions are working on assignment ${liveId}; interrupt it and assign one successor` });
    } else if (current.length === 1) {
      const file = current[0];
      const journal = file.doc;
      if (!journal || journal.issue !== issue || journal.assignment !== liveId || journal.session_hash !== file.session_hash) {
        if (fresh(file)) findings.push({ code: 'JOURNAL_INVALID', issue, detail: `the checkpoint journal for assignment ${liveId} could not be used (${file.error || 'it names another issue, assignment or session'})` });
      } else {
        if (journal.last_error && fresh(file)) findings.push({ code: 'JOURNAL_ERROR', issue, since: journal.last_error.at, detail: `the executor's checkpoint hook reported ${journal.last_error.code} at ${journal.last_error.at}${(why => (why ? `: its return was not recorded, as ${why}` : ''))(require('./programme-checkpoint.cjs').journalWhy(journal.last_error.code))}` });
        if (gate.state === 'ASSIGNED') {
          gate.state = 'ACTIVE';
          gate.session_id = file.session_hash;
          gate.route = journal.route ? clone(journal.route) : null;
          next.next_action = `Executor: working on ${gate.role} (assignment ${liveId})`;
          findings.push({ code: 'GATE_ACTIVE', issue, detail: `assignment ${liveId} is bound (session ${file.session_hash.slice(0, 8)})` });
        }
        const known = new Set(gate.returns.map(entry => entry.return_id));
        const latest = journal.returns.at(-1);
        const shared = latest && !known.has(latest.return_id) ? problem(latest) : null;
        if (shared) {
          if (fresh(file)) findings.push({ code: 'JOURNAL_INVALID', issue, detail: `the return of assignment ${liveId} was not captured: ${shared.text}` });
        } else if (gate.state === 'ACTIVE' && latest && !known.has(latest.return_id)) {
          gate.returns.push({ return_id: latest.return_id, verdict: null, consumed: false, epoch: next.fence.epoch, assignment: liveId, at_head: latest.at_head, mode: 'native' });
          gate.state = 'SUBMITTED';
          next.next_action = `Controller: consume return ${latest.return_id}`;
          findings.push({ code: 'RETURN_CAPTURED', issue, detail: `return ${latest.return_id} (requested ${latest.verdict_requested || 'no verdict'}${latest.at_head ? ` at ${shortSha(latest.at_head)}` : ''}) waits for the controller's verdict` });
        }
      }
    }
    return next;
  }
}

module.exports = Object.freeze({ GateReturns });
