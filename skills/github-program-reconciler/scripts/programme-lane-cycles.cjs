'use strict';

// The pull request cycles live now (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 row 180): [{ issue, slice, role,
// assignment, pr, head, quiet }], lowest issue first. A lane is one cycle, whichever task it is on, so the lane cap
// counts these. Each job of a task (its own, or a named slice) holds at most two: a G0 plan from its assign until it
// returns (ASSIGNED or ACTIVE, its session not recorded closed), and a build from its G1's assign (a G1 or G2 at work
// with no open pull request yet) through CI, every review and fix round and the owner's merge tap until its pull
// request merges or closes (the job's own tracked pull request open or draft). Between a return at a head and the pass
// that records that head's pull request (programme-state.cjs returnedCycle), the build still holds its lane, as it does while a returned
// review waits for the owner. A review, fix round or successor inside a cycle is that cycle and takes no lane of its
// own, and a pull request two tasks track is one cycle (the lower task's). None of these takes a lane: a gate that
// returned or waits for the owner with no pull request of its own, a task nobody is on, an agent UAT, a merge train
// or the controller. `role` is the gate at work in the cycle or null, `pr` its pull request or null, `head` the
// head a build returned at while no pass has recorded its pull request (else null), and `quiet` marks a gate with no pull request and no sign of work for the quiet limit (programme-quiet.cjs): nothing says
// it stopped, so it counts until the controller closes it, and every reader that prints the count says so. A chat
// with no gate record is counted by nobody and named where the count is shown (programme-takeover-work.cjs unseenChats).
// A task another open task blocks takes no lane at all, whatever runs on it (blockingTasks, the build limit's own rule, INT-TK421-1759;
// #1808 row 257): its cycles are `blocked`, named beside the count, and count again once it is unblocked. Work already
// running is never stopped when that takes the count past the cap. A wait for CI, a review, a landing or the owner still counts.
// The failure it prevents: a pull request waiting on another task for days held a lane, so a start the owner's cap had room for was refused.
// `rules` are the programme's own readers of a task (programme-state.cjs): { isFinished, blockingTasks, jobsOf, gateSessionOpen,
// jobWork, returnedCycle }. `board` holds the board's facts (boardFacts).
class LaneCycles {
  #rules;
  constructor(rules) { this.#rules = rules; Object.freeze(this); }

  live(parent, docs, board) { return this.#cycles(parent, docs, board, { blocked: false }); }

  // The cycles that take no lane. A pull request a task at work tracks too is that task's lane, so it is not named here.
  blocked(parent, docs, board) {
    const counted = new Set(this.live(parent, docs, board).map(cycle => cycle.pr).filter(Boolean));
    return this.#cycles(parent, docs, board, { blocked: true }).filter(cycle => !counted.has(cycle.pr));
  }

  // The lanes on each task now: Map<issue, count>, from the same cycles as the lane cap counts (#1808 row 193), so the board
  // and a refused start never disagree. A task not in it has none.
  byTask(parent, docs, board) {
    const counts = new Map();
    for (const { issue } of this.#cycles(parent, docs, board, { blocked: false, signs: false })) counts.set(issue, (counts.get(issue) || 0) + 1);
    return counts;
  }

  // `signs`: whether a cycle says it is quiet.
  #cycles(parent, docs, board, { blocked, signs = true }) {
    const rules = this.#rules;
    const prsSeen = new Set();
    return [...parent.outcomes].sort((a, b) => a.issue - b.issue).flatMap(outcome => {
      const doc = docs.get(outcome.issue);
      if (!doc || rules.isFinished(outcome, doc) || (rules.blockingTasks(outcome, doc, board).length > 0) !== blocked) return [];
      const jobs = rules.jobsOf(doc);
      return jobs.views().flatMap(({ name, doc: view }) => {
        const gate = view.gate || {};
        const working = ['ASSIGNED', 'ACTIVE'].includes(gate.state) && Boolean(gate.assignment?.id) && rules.gateSessionOpen(view);
        const pr = ['OPEN', 'DRAFT'].includes(view.pr?.state) && Number.isSafeInteger(view.pr.number) ? view.pr.number : null;
        const cycle = (role, number, head = null) => ({ issue: outcome.issue, slice: jobs.named ? name : null, role, assignment: role ? gate.assignment.id : null, pr: number,
          head, quiet: signs && role !== null && number === null && rules.jobWork(outcome, view, board)?.kind === 'quiet' });
        const build = working && gate.role !== 'G0' ? gate.role : null;
        const cycles = working && gate.role === 'G0' ? [cycle('G0', null)] : [];
        const returned = pr === null && !build ? rules.returnedCycle(view) : null;
        const number = pr ?? returned?.pr ?? null;
        if (number !== null && !prsSeen.has(number)) cycles.push(cycle(build, number));
        else if (number === null && build) cycles.push(cycle(build, null));
        else if (number === null && returned) cycles.push(cycle(null, null, returned.head));
        if (number !== null) prsSeen.add(number);
        return cycles;
      });
    });
  }
}

module.exports = Object.freeze({ LaneCycles });
