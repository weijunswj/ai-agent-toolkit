'use strict';

const { MAIN, sliceText } = require('./programme-jobs.cjs');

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

  // The lanes on each task now: Map<issue, cycles>, the same cycles as the lane cap counts (#1808 row 193), so the board
  // and a refused start never disagree. A task not in it has none.
  byTask(parent, docs, board) {
    const lanes = new Map();
    for (const cycle of this.#cycles(parent, docs, board, { blocked: false, signs: false })) lanes.set(cycle.issue, [...(lanes.get(cycle.issue) || []), cycle]);
    return lanes;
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

// Why a task is parked, in words, or null: put on hold, or set back to planned (setBack).
function laneParked(child) {
  if (child?.lifecycle === 'HOLD') return 'put on hold';
  return setBack(child) ? 'set back to planned' : null;
}

// True when a started task reads PLANNED because it was set back, not because it was never moved on (#1808 row 211):
// PLANNED with no open pull request of its own (a planned task with its PR open is started by that PR), unless only
// merged work started it. A task filed PLANNED whose rows a pull request built for another task landed (no gate ever
// worked on it, and a merged pull request or a ticked row is what started it) was never set back: it is lane work.
// A gate's trail (a role, a return or a recorded gate session) means a gate worked on it, so PLANNED again is a set-back.
function setBack(child) {
  if (child?.lifecycle !== 'PLANNED' || ['OPEN', 'DRAFT'].includes(child.pr?.state)) return false;
  const gated = Boolean(child.gate?.role || child.gate?.returns?.length || child.private?.gate_sessions?.length);
  const merged = [child.pr, ...(child.prs || [])].some(pr => pr?.state === 'MERGED') || (child.private?.done_when?.ticked || 0) > 0;
  return gated || !merged;
}

// A row's reason, naming every lane its status cell counts and no other (#1808 row 266). `lead` is what the row leads with and
// `beside` the task's other live jobs, each { name, reason, live }; `cycles` are its lanes (byTask); `stepOf(cycle)` says what a
// lane nobody is at work on waits for, such as its merge; `moving` is false on a BLOCKED or ON HOLD row, whose words say what holds
// the task. Each job's words stand for the lane it works on, the pull request they name or, on a moving row, any lane of its own. A
// lane none stands for is added with its step, and a live job beside others that holds no lane, such as a returned plan, says so.
// The failure it prevents: a row counted three lanes and named the two with a chat at work, so the owner counted 8 on a page of 9.
function nameLanes({ lead, beside, cycles, stepOf, moving }) {
  const left = [...cycles];
  const take = test => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]; };
  const own = (job, cycle) => (cycle.slice ?? job.name) === job.name;
  const says = (job, cycle) => cycle.pr !== null && new RegExp(`PR #${cycle.pr}\\b`).test(job.reason);
  const jobs = [lead, ...beside];
  const held = jobs.map(job => (job.live ? take(cycle => own(job, cycle) && cycle.role !== null) : null)
    ?? take(cycle => says(job, cycle) && (!job.live || own(job, cycle))) ?? (moving ? take(cycle => own(job, cycle)) : null));
  const waiting = left.map(cycle => ({ name: cycle.slice, reason: stepOf(cycle) }));
  const several = jobs.length + waiting.length > 1;
  const label = (name, reason) => (name === null ? reason : `${sliceText(name)}: ${reason}`);
  const slices = beside.length > 0 || lead.name !== MAIN || cycles.some(cycle => cycle.slice !== null);
  const said = jobs.map((job, index) => {
    // The task's own job alone needs no name, and neither does what holds the whole task.
    const name = job.live ? (slices && (several || job.name !== MAIN) ? job.name : null) : several ? held[index]?.slice ?? null : null;
    return label(name, `${job.reason}${moving && several && job.live && !held[index] ? ' (no lane)' : ''}`);
  });
  return [...said, ...waiting.map(({ name, reason }) => label(name, reason))].filter(text => text !== '-').join('; ') || '-';
}

module.exports = Object.freeze({ LaneCycles, laneParked, nameLanes, setBack });
