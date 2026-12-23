'use strict';

// A gate whose pull request merged and whose chat is closed, while nobody accepted its return: its board row says
// "assigned, session closed" for good. A pass retires it when the newest verdict on that pull request is a PASS at the
// merged head, and otherwise raises GATE_LEFT_OPEN, naming the job, the assignment and the pull request. Nobody asked
// for this retirement, so it never happens, and no finding is raised, in any of these states:
//   - the gate is SUBMITTED, WAITING_OWNER, INTERRUPTED, RETIRED or not assigned, or is a G0 plan gate;
//   - a chat of the assignment is open, was seen or checkpointed after its close, or no chat is recorded at all;
//   - two sessions checkpoint on the assignment, or a checkpoint of it could not be read (the pass reports those);
//   - its pull request is open, a draft or closed unmerged, or it has none known while one of the job is open;
//   - the pull request merged before the assignment was given, so it is not this gate's work;
//   - this pass did not read all of the task's pull requests or journals: an open finding is kept, nothing new is said.
// It is never retired, and the finding says why, when:
//   - the newest verdict there is a FAIL, names another head, or there is none that counts (another account's, or one
//     from an account that cannot write here, never does), or the verdicts could not be read, which never reads as none;
//   - nothing recorded proves the pull request is this assignment's own (its fix round, a return of its own on it, or for
//     a review the newest builder's return of the same job on it);
//   - another pull request that may be the job's is open, or a return at a head that is not the merged pull request's waits
//     for a verdict. (Returns on that pull request are closed with the gate, as accepting its review closes them.)
// Pure apart from `readComments`, which is asked only for a merged pull request that passed every other check.

const { MAIN, standing, taskPrHeads } = require('./programme-jobs.cjs');
const { newestVerdict, postedVerdicts, verdictFor } = require('./g2-verdict.cjs');

// The reviewer recorded for a PASS the records tie to nobody.
const NOT_NAMED = 'a reviewer the record does not name';
const listOf = value => (Array.isArray(value) ? value : []);
const time = value => Date.parse(value ?? '');

// The assignment of `view` (one job's document) when its gate stands as assigned or active and every chat of it is
// closed: { id, role, since, closed }, else null. Read again on the document a write holds.
function leftOpen(view) {
  const gate = standing(view);
  return gate && gate.closed !== null && ['G1', 'G2'].includes(gate.role) ? gate : null;
}

// Whether the checkpoint journals of assignment `gate` (leftOpen) leave its chat in doubt: one that could not be read,
// two sessions on it, or a checkpoint written after the chat was closed.
function journalDoubt(gate, bound, files) {
  const own = files.filter(file => file.assignment === gate.id);
  const sessions = new Set([...own.map(file => file.session_hash), ...(own.length && bound ? [bound] : [])]);
  return sessions.size > 1 || own.some(file => file.error || !file.doc || time(file.doc.volatile?.written_at) > gate.closed);
}

class LandedGates {
  // `jobsOf`, `changeJob` and `logGate` are programme-state.cjs's; `readComments(pr)` gives the comments our own account
  // wrote on a pull request, or null when they, or whose account this is, could not be read.
  constructor({ jobsOf, changeJob, logGate, assignmentRole, readComments = () => null }) {
    Object.assign(this, { jobsOf, changeJob, logGate, assignmentRole, readComments });
    Object.freeze(this);
  }

  // The pull request job `view`'s assignment worked on, by what is recorded, or null.
  #provenPr(view, { id, role }, headPr) {
    const fix = view.private?.fix_round;
    if (fix?.assignment === id) return fix.pr;
    const returns = listOf(view.gate.returns).filter(entry => headPr.has(entry.at_head));
    const own = returns.findLast(entry => entry.assignment === id)
      ?? (role === 'G2' ? returns.findLast(entry => entry.assignment && this.assignmentRole(view, entry.assignment) === 'G1') : null);
    return own ? headPr.get(own.at_head) : null;
  }

  // What this pass does about one task (one not finished): { retire: [{ job, assignment, pr, head, merged, closes, passed }],
  // findings, unread }, `closes` the waiting returns that go with the gate and `passed` whether the PASS was written since
  // the gate was given out. `doc` is the task's document with this
  // pass's facts, `seen` its pull requests (discovery) and `journals` its checkpoint journals, each as read this pass.
  judge(doc, { seen, journals }) {
    const jobs = this.jobsOf(doc);
    const out = { retire: [], findings: [], unread: false };
    for (const { name, doc: view } of jobs.gated()) {
      const gate = leftOpen(view);
      if (!gate) continue;
      if (!seen?.complete || !Array.isArray(seen.prs) || !Array.isArray(journals?.files)) { out.unread = true; continue; }
      if (journalDoubt(gate, view.gate.session_id, journals.files)) continue;
      const live = new Map(seen.prs.map(pr => [pr.number, pr]));
      const { headPr } = taskPrHeads(doc);
      for (const pr of seen.prs) if (pr.head) headPr.set(pr.head, pr.number);
      const others = number => ![null, name].includes(jobs.holding(number));
      const open = seen.prs.some(pr => ['OPEN', 'DRAFT'].includes(pr.state) && !others(pr.number));
      const after = pr => pr?.state === 'MERGED' && time(pr.merged_at) > gate.since;
      const proven = this.#provenPr(view, gate, headPr);
      const pr = proven === null ? seen.prs.filter(entry => after(entry) && !others(entry.number)).sort((a, b) => time(b.merged_at) - time(a.merged_at))[0] : live.get(proven);
      if (!after(pr) || (open && proven === null)) continue;
      const waiting = listOf(view.gate.returns).filter(entry => !entry.consumed);
      const { why, at } = proven === null ? { why: 'unproven' } : open ? { why: 'open_pr' } : waiting.some(entry => headPr.get(entry.at_head) !== pr.number) ? { why: 'return_waiting' } : this.#judged(pr);
      if (why) out.findings.push({ code: 'GATE_LEFT_OPEN', issue: doc.issue, kind: gate.id, diagnostics: { pr: pr.number, why, ...(name === MAIN ? {} : { job: name }) } });
      else out.retire.push({ job: name, assignment: gate.id, pr: pr.number, head: pr.head, merged: pr.merged_at, closes: waiting.map(entry => entry.return_id), passed: time(at) >= gate.since });
    }
    return out;
  }

  // What the verdicts on merged pull request `pr` say: { why } against retiring its gate, or { at } for a PASS at the
  // merged head, when it was first written.
  #judged(pr) {
    const comments = this.readComments(pr.number);
    if (!Array.isArray(comments) || !pr.head) return { why: 'unread' };
    const newest = newestVerdict(comments);
    if (!newest) return { why: 'no_verdict' };
    // The newest by its writing and by its last edit: an old PASS edited after a newer FAIL never decides alone.
    const last = [newest, postedVerdicts(comments).at(-1)];
    if (last.some(entry => entry.head !== pr.head)) return { why: 'other_head' };
    const passed = verdictFor(comments, pr.head);
    return last.every(entry => entry.verdict === 'PASS') && passed.resolution !== 'invalid' ? { at: passed.created } : { why: 'failed' };
  }

  // `doc` with the gate of `entry` (one of judge's `retire`) retired, its verdict recorded and the job's next step set;
  // `doc` itself when that gate has moved on since it was judged. A step that is the owner's, or was set after the merge
  // or at a time nobody kept, keeps its words, and stampNextAction keeps the time it was set. The reviewer any job recorded
  // for a PASS at that head stays; with none, this gate is named only as a review whose PASS came after it was given out.
  retire(doc, { job, assignment, pr, head, merged, closes, passed }, now) {
    const known = this.jobsOf(doc).views().flatMap(({ doc: view }) => listOf(view.review?.verdicts)).find(item => item.head === head && item.verdict === 'PASSED');
    const setAt = job === MAIN ? doc.private?.next_action_at : listOf(doc.private?.jobs).find(entry => entry.name === job)?.next_action_at;
    return this.changeJob(doc, job, view => {
      const next = JSON.parse(JSON.stringify(view));
      const { gate, review } = next;
      const open = listOf(gate?.returns).filter(entry => !entry.consumed);
      if (leftOpen(next)?.id !== assignment || open.some(entry => !closes.includes(entry.return_id))) return null;
      for (const entry of open) {
        entry.consumed = true;
        const role = entry.assignment ? this.assignmentRole(next, entry.assignment) : null;
        entry.verdict = role === 'G1' && entry.at_head === head ? 'ACCEPT' : 'REOPEN';
        this.logGate(next, { assignment: entry.assignment || null, role, ended: 'CLOSED_BY_MERGE', return_id: entry.return_id, verdict: entry.verdict, at: now });
      }
      gate.state = 'RETIRED';
      review.verdicts = [...review.verdicts.filter(item => item.head !== head), { reviewer: known?.reviewer ?? (passed && gate.assignment.role === 'G2' ? assignment : NOT_NAMED), head, verdict: 'PASSED' }];
      review.state = 'PASSED';
      this.logGate(next, { assignment, role: gate.assignment.role, ended: 'MERGED', pr, at: now });
      if (time(setAt) <= time(merged) && !/^\s*Owner\b/i.test(next.next_action)) next.next_action = `Controller: PR #${pr} merged on a PASS, so its ${gate.assignment.role} gate is retired; assign the next gate or record completion`;
      return next;
    }) ?? doc;
  }
}

module.exports = Object.freeze({ LandedGates });
