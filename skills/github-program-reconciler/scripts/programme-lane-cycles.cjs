'use strict';

const { MAIN, sliceText } = require('./programme-jobs.cjs');

// How a job of a task is tied to an open pull request, the surest first: its builders returned on it or its fix round
// works on it; its reviewers returned on it; something no record names a role for returned on it; its builder's pull request
// is not known yet and the task tracks this one; its review is at work on it; the task merely tracks it.
const TIES = Object.freeze([
  (job, number) => job.built.has(number),
  (job, number) => job.reviewed.has(number),
  (job, number) => job.unsure.has(number),
  (job, number) => job.tracked === number && Boolean(job.build?.seeking),
  (job, number) => job.on === number,
  (job, number) => job.tracked === number,
]);
const SEEKING = 3;
const tie = (job, number) => (job.open.has(number) ? TIES.findIndex(test => test(job, number)) : -1);

// The pull request cycles live now (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 rows 180 and 296): [{ issue, slice, role,
// assignment, pr, head, quiet }], lowest issue first. A lane is one cycle, whichever task it is on, so the lane cap
// counts these: a G0 plan from its assign until it returns (ASSIGNED or ACTIVE, its session not recorded closed), and a
// build from its G1's assign through CI, every review and fix round and the owner's merge tap until its pull request
// merges or closes. So a job (a task's own, or a named slice) holds one for each open pull request its gates worked on, and
// one more for a build whose pull request is not known and is none of those, at work or returned at a head no pass has
// recorded (programme-state.cjs returnedCycle). A review, fix round or successor is inside its build's cycle and takes no lane
// of its own. A pull request two tasks track is one cycle, on the task with the surest tie to it (TIES), decided over every
// unfinished task before a blocked one is left out; of equal ties an unblocked task goes first, then the one with a gate at
// work on it, then the one that lists no open pull request of its own beside it, then the lower number. An open pull request a page only lists, that no gate of the task worked on, adds none.
// None of these takes a lane: a gate that returned or waits for the owner with no pull request of its own, a task nobody is
// on, an agent UAT, a merge train or the controller. `role` is the gate at work in the cycle or null, `pr` its pull request
// or null, `head` the head a build with no known pull request returned at (else null), and `quiet` marks a gate with no
// pull request and no sign of work for the quiet limit (programme-quiet.cjs): nothing says it stopped, so it counts until
// the controller closes it, and every reader that prints the count says so. A chat with no gate record is counted by nobody
// and named where the count is shown (programme-takeover-work.cjs unseenChats).
// Work at work holds its lane whatever its task waits on (INT-TK421-1837). Only a cycle nobody is at work in takes none while
// another open task blocks its task (heldByTask: the whole task, or the owner's test with its pull request idle, INT-TK421-1759;
// #1808 rows 257 and 372): `blocked` names those cycles, and each counts again once unblocked or worked on, over the cap or not.
// The failures it prevents: running builds on blocked tasks were counted nowhere, so a start went past the cap; a pull request
// waiting on another task for days held a lane, so a start the owner's cap had room for was refused; and a pull request two tasks
// track went to the lower task whoever built it, whose own build then counted nowhere, so a start went past the cap.
// `rules` are the programme's own readers of a task (programme-state.cjs): { isFinished, heldByTask, jobsOf, gateSessionOpen,
// jobWork, returnedCycle }. `board` holds the board's facts (boardFacts).
class LaneCycles {
  #rules;
  constructor(rules) { this.#rules = rules; Object.freeze(this); }

  live(parent, docs, board) { return this.#cycles(parent, docs, board, { blocked: false }); }

  // The cycles that take no lane: nobody is at work in them and another open task blocks theirs.
  blocked(parent, docs, board) { return this.#cycles(parent, docs, board, { blocked: true }); }

  // The lanes on each task now: Map<issue, cycles>, the same cycles as the lane cap counts (#1808 row 193), so the board
  // and a refused start never disagree. A task not in it has none.
  byTask(parent, docs, board) {
    const lanes = new Map();
    for (const cycle of this.#cycles(parent, docs, board, { blocked: false, signs: false })) lanes.set(cycle.issue, [...(lanes.get(cycle.issue) || []), cycle]);
    return lanes;
  }

  // Whether a lane is free once `stopped`, task `issue`'s document with one gate interrupted, stands in for its own.
  frees(parent, docs, board, issue, stopped) {
    const count = map => this.#cycles(parent, map, board, { blocked: false, signs: false }).length;
    return count(new Map(docs).set(issue, stopped)) < count(docs);
  }

  // `signs`: whether a cycle says it is quiet.
  #cycles(parent, docs, board, { blocked, signs = true }) {
    const jobs = this.#jobs(parent, docs, board);
    const owners = new Map([...new Set(jobs.flatMap(job => [...job.open]))].map(number => [number, LaneCycles.#owner(jobs, number)]));
    return jobs.flatMap(job => this.#held(job, [...owners].filter(([, owner]) => owner === job).map(([number]) => number).sort((a, b) => a - b), { board, signs })
      .filter(cycle => (job.blocked && cycle.role === null) === blocked));
  }

  // Every job of every unfinished task, lowest issue first, with what ties it to a pull request. `on` is the open pull
  // request its gate at work is surely on: a builder's known one; for a review that of the build it reads, else the one its
  // task tracks, else the newest its gates worked on. A review of a build returned at a head nobody has read has none yet.
  #jobs(parent, docs, board) {
    const rules = this.#rules;
    return [...parent.outcomes].sort((a, b) => a.issue - b.issue).flatMap(outcome => {
      const doc = docs.get(outcome.issue);
      if (!doc || rules.isFinished(outcome, doc)) return [];
      const jobs = rules.jobsOf(doc);
      const { open } = jobs;
      const blocked = rules.heldByTask(outcome, doc, board).length > 0;
      return jobs.views().map(({ name, doc: view }) => {
        const gate = view.gate || {};
        const role = ['ASSIGNED', 'ACTIVE'].includes(gate.state) && gate.assignment?.id && rules.gateSessionOpen(view) ? gate.role : null;
        const worked = jobs.worked(name);
        const { build, built, reviewed, unsure } = worked;
        const tracked = open.has(view.pr?.number) ? view.pr.number : null;
        const newest = Math.max(...[...built, ...reviewed, ...unsure].filter(number => open.has(number)));
        const read = build?.pr ?? (build?.seeking && build.head ? null : tracked ?? (Number.isFinite(newest) ? newest : null));
        return { ...worked, outcome, view, slice: jobs.named ? name : null, role, blocked, open, tracked, on: role === 'G1' ? build?.pr ?? null : role === 'G2' ? read : null };
      });
    });
  }

  // The job whose lane open pull request `number` is, or undefined. A gate at work on the pull request of a blocked task is
  // work running now, so it is that gate's, one on a task nothing blocks first.
  static #owner(jobs, number) {
    const another = job => [...job.open].some(other => other !== number && !jobs.some(({ outcome, open }) => outcome !== job.outcome && open.has(other)));
    const tied = jobs.map(job => ({ job, rank: tie(job, number) })).filter(({ rank }) => rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.job.blocked - b.job.blocked || (b.job.on === number) - (a.job.on === number) || another(a.job) - another(b.job)).map(({ job }) => job);
    const working = tied.filter(job => job.on === number);
    return (tied[0]?.blocked && (working.find(job => !job.blocked) || working[0])) || tied[0];
  }

  // The cycles of one job, which owns the pull requests `mine`.
  #held(job, mine, { board, signs }) {
    const { outcome, view, build, role, tracked } = job;
    const cycle = (gate, pr, head = null) => ({ issue: outcome.issue, slice: job.slice, role: gate, assignment: gate ? view.gate.assignment.id : null, pr, head,
      quiet: signs && gate !== null && pr === null && this.#rules.jobWork(outcome, view, board)?.kind === 'quiet' });
    // The tracked pull request stands for a build whose own is not known, unless another gate of the job made it.
    const stands = mine.includes(tracked) && tie(job, tracked) === SEEKING ? tracked : null;
    const atWork = role === 'G0' ? null : role;
    const on = atWork && (job.on ?? stands);
    const cycles = [...(role === 'G0' ? [cycle('G0', null)] : []), ...mine.map(number => cycle(on === number ? atWork : null, number))];
    if (atWork && on === null) cycles.push(cycle(atWork, null, build?.head ?? null));
    const loose = stands === null && (build ? build.pr === null : tracked === null && !mine.length);
    const returned = !atWork && loose ? this.#rules.returnedCycle(view) : null;
    return returned && returned.pr === null ? [...cycles, cycle(null, null, returned.head)] : cycles;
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
// `beside` the task's other live jobs, each { name, reason, live, pr, built } with `pr` the pull request it tracks and `built` its
// newest build's; `cycles` are its lanes (byTask); `stepOf(cycle)` says what a lane nobody is at work on waits for, such as its
// merge; `moving` is false on a BLOCKED or ON HOLD row, whose words say what holds the task. Each job's words stand for the lane it
// works on, the pull request they name or, on a moving row, a lane of its own they leave out: its only one, or of several the one
// its live gate last built, named then. A lane none stands for is added with its step, and a live job beside others that holds no
// lane, such as a returned plan, says so. `swapped` is true where the task tracks another task's pull request, so a lane its
// words leave out is named even as the only one.
// The failure it prevents: a row counted three lanes and named the two with a chat at work, so the owner counted 8 on a page of 9.
function nameLanes({ lead, beside, cycles, stepOf, moving, swapped = false }) {
  const left = [...cycles];
  const take = test => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]; };
  const own = (job, cycle) => (cycle.slice ?? job.name) === job.name;
  const says = (job, cycle) => cycle.pr !== null && new RegExp(`PR #${cycle.pr}\\b`).test(job.reason);
  const jobs = [lead, ...beside];
  const many = job => cycles.filter(cycle => own(job, cycle) && cycle.pr !== null).length > 1;
  const leftOut = (job, { pr }) => pr === null || (many(job) ? job.live && pr === job.built : [job.pr, job.built].includes(pr));
  const held = jobs.map(job => (job.live ? take(cycle => own(job, cycle) && cycle.role !== null) : null)
    ?? take(cycle => says(job, cycle) && (!job.live || own(job, cycle))) ?? (moving ? take(cycle => own(job, cycle) && leftOut(job, cycle)) : null));
  const waiting = left.map(cycle => ({ name: cycle.slice, reason: stepOf(cycle) }));
  const several = jobs.length + waiting.length > 1;
  const label = (name, reason) => (name === null ? reason : `${sliceText(name)}: ${reason}`);
  const slices = beside.length > 0 || lead.name !== MAIN || cycles.some(cycle => cycle.slice !== null);
  const said = jobs.map((job, index) => {
    // The task's own job alone needs no name, and neither does what holds the whole task.
    const name = job.live ? (slices && (several || job.name !== MAIN) ? job.name : null) : several ? held[index]?.slice ?? null : null;
    const on = moving && (swapped || (job.live && many(job))) && held[index] && held[index].pr !== null && !says(job, held[index]) ? ` (PR #${held[index].pr})` : '';
    return label(name, `${job.reason}${on}${moving && several && job.live && !held[index] ? ' (no lane)' : ''}`);
  });
  return [...said, ...waiting.map(({ name, reason }) => label(name, reason))].filter(text => text !== '-').join('; ') || '-';
}

// The lanes of an IN PROGRESS row as the page names them (#1808 row 367, INT-TK421-1829): `PR #<n> - <step>` for each, a gate at
// work first, or `new plan - G0` and `new build - G1` while there is no pull request, joined by ` / `; never a slice's name. `jobs`
// are the task's jobs (programme-jobs.cjs), `workOf(view)` what is at work on one (programme-state.cjs jobWork) and `stepOf(cycle)`
// the step of a pull request nobody is at work on (programme-own-prs.cjs openStep). The step is the gate's own while it is at
// work, or returned, stopped or closed there with no step known; a note follows only where nothing moves. Also gives `held`, the
// names of the jobs whose gate one of the lanes stands for. A review that failed at the head and was taken in is over though its
// chat is open: its lane says the fix that is due.
function laneWords(cycles, { jobs, workOf, stepOf }) {
  const held = new Set();
  const over = ({ role, slice, assignment }, step) => role === 'G2' && Boolean(step?.failed) && (jobs.view(slice ?? MAIN).gate?.returns || []).some(entry => entry.assignment === assignment && entry.consumed);
  const read = cycles.map(cycle => { const step = cycle.pr === null ? null : stepOf(cycle); return { cycle, step, ended: over(cycle, step) }; });
  const works = ({ cycle, ended }) => cycle.role !== null && !ended;
  const said = read.sort((a, b) => works(b) - works(a)).map(({ cycle, step: known, ended }) => {
    const name = cycle.slice ?? MAIN, view = jobs.view(name), { gate = {} } = view, { build } = jobs.worked(name);
    // The gate at work on another of its lanes, and a plan, say nothing of this one.
    const elsewhere = gate.role === 'G0' || cycles.some(other => other.role !== null && (other.slice ?? MAIN) === name);
    const on = cycle.role !== null || (!elsewhere && (cycle.pr === null || cycle.pr === (gate.role === 'G1' ? build?.pr ?? view.pr?.number : view.pr?.number)));
    if (on) held.add(name);
    const role = on && gate.role ? `${gate.role}${gate.role === 'G1' && jobs.fixes(name, cycle.pr) ? ' fix' : ''}` : null;
    const rest = { SUBMITTED: ' returned', WAITING_OWNER: ', waits for the owner', INTERRUPTED: ' interrupted', ASSIGNED: ', chat closed', ACTIVE: ', chat closed' }[gate.state];
    const step = cycle.role === null || ended ? known : null;
    const work = cycle.role === null ? null : workOf(view)?.brief;
    const words = ended ? step.brief : cycle.role !== null ? `${role}${work ? `, ${work}` : ''}` : role && rest && (!step || step.none) ? `${role}${rest}` : step?.brief ?? 'G1 returned';
    return `${cycle.pr === null ? `new ${cycle.role === 'G0' ? 'plan' : 'build'}` : `PR #${cycle.pr}`} - ${words}`;
  });
  return { text: said.join(' / '), held };
}

// The pull requests a drawn row counts a lane for, by its Status cell and its words (laneWords): their numbers, [] when it counts
// none, or null when it counts some and its words do not list them one by one, as a BLOCKED row's.
function lanesDrawn(status, words) {
  const count = Number(/ · (\d+) lanes?$/.exec(status)?.[1] ?? 0);
  const said = words.replace(/^Progress: \d+\/\d+, /, '').split(' / ').slice(0, count).map(text => /^(?:PR #(\d+)|new (?:plan|build)) - /.exec(text));
  return said.length === count && said.every(Boolean) ? said.filter(([, number]) => number).map(([, number]) => Number(number)) : null;
}

module.exports = Object.freeze({ LaneCycles, laneParked, lanesDrawn, laneWords, nameLanes, setBack });
