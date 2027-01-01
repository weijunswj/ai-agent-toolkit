'use strict';

const { MAIN, isSha, sliceText, taskPrHeads } = require('./programme-jobs.cjs');
const { QUIET_HOURS } = require('./programme-quiet.cjs');
const { checksMove, openPrFact } = require('./programme-open-prs.cjs');

// How a job of a task is tied to an open pull request, the surest first: its builders returned on it or its fix round
// works on it; its reviewers returned on it; something no record names a role for returned on it; its builder's pull request
// is not known yet and this one is its (PullMakers), or the task tracks this one, opened since it began; its review is at work on it; the task merely tracks it.
const TIES = Object.freeze([
  (job, number) => job.built.has(number),
  (job, number) => job.reviewed.has(number),
  (job, number) => job.unsure.has(number),
  (job, number) => job.makes(number),
  (job, number) => job.tracked === number && Boolean(job.build?.seeking) && !job.jobs.openBefore(number, job.build.since),
  (job, number) => job.on === number,
  (job, number) => job.jobs.trackedOpen === number,
]);
const SEEKING = [3, 4];
const grouped = (list, key) => list.reduce((map, item) => map.set(key(item), [...(map.get(key(item)) || []), item]), new Map());
const tie = (job, number) => (job.open.has(number) ? TIES.findIndex(test => test(job, number)) : -1);

// The pull request cycles of the open tasks, and which of them hold a lane: [{ issue, slice, role, assignment, pr, head, quiet, moves,
// train, landing }], lowest issue first. A cycle is a G0 plan until it returns, or a build from its G1's assign until its pull request merges
// or closes: a job (a task's own, or a named slice) has one for each open pull request its gates worked on, and one more for a build
// whose pull request is not known and is none of those, at work or returned at a head no pass has recorded (returnedCycle). A pull request two tasks track is one cycle, on the task with a gate at work on it, else the one with the surest tie
// to it (TIES), and on nobody's gate where no record says which of the builders at work made it; of equal ties an unblocked task goes first, then the one that lists no open pull request of its own beside it, then the
// lower number. One a page only lists, that no gate of the task worked on, adds none.
// A lane is held only by a cycle that moves (owner, INT-TK1808-31; #1808 row 395), as `moves` says, else null:
//   gate       a gate is at work in it: assigned or active, its chat not recorded closed, whatever its task waits on (INT-TK421-1837).
//              One gone quiet or stopped counts until the controller closes or interrupts it, as nothing says its work ended.
//   handover   it is between two chats of one cycle (programme-idle-status.cjs handOver), so its next step never needs a new lane.
//   checks     required checks run at its head, as after a landing brought main or a version to it.
//   landing    its landing is under way, between two of its steps (programme-idle-status.cjs underWay).
//   unread     its checks, or the pull request a build returned on, were not read: it counts and says so, and checks no longer than a
//              hand-over after its last push (programme-open-prs.cjs checksMove).
// A merge train is one landing: its members hold no lane by their own checks, and while it is under way one of them
// stands for it (`train`), unless a gate is at work on the train or on a member; `landing` marks each member meanwhile, so its task is in progress too. Everything else waits and holds none: a pull request
// that is finished, blocked, set aside or red with nobody on it, a returned plan, a gate that waits for the owner, an agent UAT.
// `role` is the gate at work in the cycle or null, `pr` its pull request or null, `head` the head a build with no known pull request
// returned at (else null), and `quiet` marks a gate with no pull request and no sign of work for the quiet limit
// (programme-quiet.cjs). A chat with no gate record is counted by nobody and named where the count is shown
// (programme-takeover-work.cjs unseenChats).
// The failures it prevents: 16 lanes were counted while five chats worked, the rest finished or parked pull requests, so no start had
// room; running builds on blocked tasks were counted nowhere, so a start went past the cap; and a pull request two tasks track went to
// the lower task whoever built it.
// `rules` are the programme's own readers of a task (programme-state.cjs): { isFinished, reopened, heldByTask, jobsOf, gateSessionOpen,
// reviewEnded, handOver, jobWork, assignmentRole }. `board` holds the board's facts (boardFacts).
class LaneCycles {
  #rules;
  constructor(rules) { this.#rules = rules; Object.freeze(this); }

  // The cycles that hold a lane now, which every count, cap and row reads.
  live(parent, docs, board) { return this.#cycles(parent, docs, board).filter(cycle => cycle.moves); }

  // The open pull requests' cycles that hold none: each stopped and waits.
  waiting(parent, docs, board) { return this.#cycles(parent, docs, board).filter(cycle => !cycle.moves); }

  // Whether the landing of the pull requests `prs` holds a lane already: one of them does, or their train.
  holds(parent, docs, board, prs) { return this.#cycles(parent, docs, board, { signs: false }).some(cycle => prs.includes(cycle.pr) && (cycle.moves || cycle.shares)); }

  // Every cycle of each task: Map<issue, cycles>, so the board and a refused start never disagree. A task not in it has none.
  byTask(parent, docs, board) { return grouped(this.#cycles(parent, docs, board, { signs: false }), cycle => cycle.issue); }

  // Whether a lane is free once `stopped`, task `issue`'s document with one gate interrupted, stands in for its own.
  frees(parent, docs, board, issue, stopped) {
    const count = map => this.#cycles(parent, map, board, { signs: false }).filter(cycle => cycle.moves).length;
    return count(new Map(docs).set(issue, stopped)) < count(docs);
  }

  // `signs`: whether a cycle says it is quiet.
  #cycles(parent, docs, board, { signs = true } = {}) {
    const jobs = this.#jobs(parent, docs, board);
    const owners = new Map([...new Set(jobs.flatMap(job => [...job.open]))].map(number => [number, LaneCycles.#owner(jobs, number, board.makers?.().taken(number))]));
    const outcomes = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
    return LaneCycles.#withTrains((a, b) => this.#rules.byNumber(outcomes.get(a.issue), outcomes.get(b.issue)) || a.pr - b.pr, jobs.flatMap(job => this.#held(job, [...owners].filter(([, owner]) => owner === job).map(([number]) => number).sort((a, b) => a - b), { board, signs })));
  }

  // The cycles with each merge train's lane on the first of its members by queue number (`order`), the row it is offered on, while
  // the train is under way and no other cycle holds a lane for it; each other member is marked `shares`. `aboard` is what a member's pull request knows of its train.
  static #withTrains(order, cycles) {
    const trains = grouped(cycles.filter(cycle => cycle.aboard), cycle => cycle.aboard.pr);
    const held = new Set([...trains].filter(([pr, members]) => [...members, ...cycles.filter(cycle => cycle.pr === pr)].some(cycle => cycle.moves)).map(([pr]) => pr));
    const stands = new Map([...trains].filter(([pr]) => !held.has(pr))
      .map(([, members]) => [...members].sort(order)[0]).map(first => [first, first.aboard.moves ?? (first.landing ? 'landing' : null)]));
    for (const [first, moves] of stands) if (moves) held.add(first.aboard.pr);
    return cycles.map(cycle => { const { aboard, ...rest } = cycle; return stands.get(cycle) ? { ...rest, moves: stands.get(cycle), train: aboard.pr } : held.has(aboard?.pr) && !rest.moves ? { ...rest, shares: true } : rest; });
  }

  // Every job of every unfinished task, and of one given a gate again after it was completed, lowest issue first, with what ties it to a pull request. `on` is the open pull
  // request its gate at work is surely on: a builder's known one; for a review that of the build it reads, else the one its
  // task tracks, else the newest its gates worked on, else the one the task tracks where no other job claims it (`read`). A review of a build returned at a head nobody has read has none yet.
  #jobs(parent, docs, board) {
    // What holds a task is asked without the lanes, which are only now being counted.
    const rules = this.#rules, facts = { ...board, cyclesOn: undefined };
    return [...parent.outcomes].sort((a, b) => a.issue - b.issue).flatMap(outcome => {
      const doc = docs.get(outcome.issue);
      if (!doc || (rules.isFinished(outcome, doc) && !rules.reopened(doc))) return [];
      const jobs = rules.jobsOf(doc);
      const { open } = jobs;
      const blocked = rules.heldByTask(outcome, doc, facts).length > 0, underWay = rules.underWay(doc, facts);
      return jobs.views().map(({ name, doc: view }) => {
        const gate = view.gate || {};
        const role = ['ASSIGNED', 'ACTIVE'].includes(gate.state) && gate.assignment?.id && rules.gateSessionOpen(view) && !rules.reviewEnded(view) ? gate.role : null;
        const handed = role === null && rules.handOver(view, doc, facts) !== null;
        const last = role ?? (handed ? gate.role : null);
        const worked = jobs.worked(name);
        const { build, built, reviewed, unsure } = worked;
        const tracked = open.has(view.pr?.number) ? view.pr.number : null;
        const newest = Math.max(...[...built, ...reviewed, ...unsure].filter(number => open.has(number)));
        const read = build?.pr ?? (build?.seeking && build.head ? null : tracked ?? (Number.isFinite(newest) ? newest : build || jobs.holderOf(jobs.trackedOpen, name) !== null ? null : jobs.trackedOpen));
        const makes = number => (build?.seeking && board.makers?.().of(number).find(made => made.issue === outcome.issue && (made.name === name || (made.name === null && !build.live)))) || null;
        return { ...worked, makes, read, jobs, outcome, view, slice: jobs.named ? name : null, doc, role, handed, blocked, underWay, open, tracked, on: last === 'G1' ? build?.pr ?? null : last === 'G2' ? read : null };
      });
    });
  }

  // The job whose cycle open pull request `number` is, or undefined: that of a gate at work on it, one on a task nothing blocks
  // first, else the surest tie.
  static #owner(jobs, number, taken = false) {
    const another = job => [...job.open].some(other => other !== number && !jobs.some(({ outcome, open }) => outcome !== job.outcome && open.has(other)));
    const tied = jobs.map(job => ({ job, rank: tie(job, number) })).filter(({ job, rank }) => rank >= 0 && !(taken && rank >= SEEKING[0] && job.on !== number))
      .sort((a, b) => a.rank - b.rank || a.job.blocked - b.job.blocked || another(a.job) - another(b.job)).map(({ job }) => job);
    const working = tied.filter(job => job.role !== null && job.on === number);
    return working.find(job => !job.blocked) ?? working[0] ?? tied[0];
  }

  // The cycles of one job, which owns the pull requests `mine`.
  #held(job, mine, { board, signs }) {
    const { outcome, view, build, role, handed } = job;
    const cycle = (gate, pr, { head = null, moves = gate && 'gate', aboard = null, landing = false } = {}) => ({ issue: outcome.issue, slice: gate === null && pr !== null && tie(job, pr) >= SEEKING[0] && !job.makes(pr)?.name ? null : job.slice, role: gate, assignment: gate ? view.gate.assignment.id : null, pr, head,
      quiet: signs && gate !== null && pr === null && this.#rules.jobWork(outcome, view, board)?.kind === 'quiet', moves, train: null, landing, aboard });
    // One it is tied to only as sought stands for a build whose own is not known: the surest tie, never the lower number.
    const stands = mine.filter(number => SEEKING.includes(tie(job, number))).sort((a, b) => tie(job, a) - tie(job, b))[0] ?? null;
    const atWork = role === 'G0' ? null : role;
    const on = (atWork || handed) && (job.on ?? stands);
    const ofPr = number => {
      const fact = openPrFact(job.doc, number, board.now), aboard = fact.train && { ...fact.train, moves: checksMove({ ...fact.train, stale: fact.stale }, board.now) };
      if (on === number) return cycle(atWork, number, { moves: atWork ? 'gate' : 'handover', aboard });
      const landing = job.underWay.has(number) || Boolean(aboard?.moves);
      return cycle(null, number, aboard ? { aboard, landing } : { moves: checksMove(fact, board.now) ?? (landing ? 'landing' : null), landing });
    };
    const cycles = [...(role === 'G0' ? [cycle('G0', null)] : []), ...mine.map(ofPr)];
    if (atWork && on === null) cycles.push(cycle(atWork, null, { head: build?.head ?? null }));
    const loose = stands === null && (build ? build.pr : job.read) === null;
    const returned = !atWork && loose ? returnedCycle(view, this.#rules.assignmentRole) : null;
    if (returned && returned.pr === null) cycles.push(cycle(null, null, { head: returned.head, moves: 'unread' }));
    else if (handed && on === null) cycles.push(cycle(null, null, { head: build?.head ?? null, moves: 'handover' }));
    return cycles;
  }
}

// The build cycle a job still holds by the newest head one of its builds or reviews returned at, when no build or review
// of the job is at work and it tracks no open pull request (#1808 rows 180 and 225, PR 2269 G2 M1, PR 2294 G2 M1): { pr,
// head } or null. A head on a pull request the task knows open (`pr`) holds its lane whatever came after: an accepted
// review waits for the merge, a new plan is a cycle beside it. One on a pull request merged or closed holds none. One no
// pass has recorded yet (`pr` null) holds it only within the gate that returned it or the ones that took that gate over
// (superseded, so a lost review leaves its build the lane): past an accepted or interrupted gate it may have landed long
// ago. A plan's head is only where it was written and never counts. The failure it prevents: on 22 Dec 2026 two builds
// returned on open pull requests no pass had recorded yet and counted no lane for over an hour, so a new plan could take
// their lanes and their own reviews were refused at the cap.
function returnedCycle(view, assignmentRole) {
  const { state, assignment, returns } = view.gate || {};
  const builds = role => ['G1', 'G2'].includes(role);
  const last = (returns || []).findLast(entry => isSha(entry?.at_head) && builds(assignmentRole(view, entry.assignment)));
  if (!last) return null;
  const { prs, headPr } = taskPrHeads(view);
  const number = headPr.get(last.at_head);
  if (prs.has(number)) return ['OPEN', 'DRAFT'].includes(prs.get(number).state) ? { pr: number, head: last.at_head } : null;
  const trail = view.private?.gate_history || [];
  const takenOver = trail.slice(trail.findLastIndex(entry => entry.ended !== 'SUPERSEDED' || !builds(entry.role)) + 1).map(entry => entry.assignment);
  const own = !['RETIRED', 'INTERRUPTED'].includes(state) && builds(assignment?.role) && [assignment.id, ...takenOver].includes(last.assignment);
  return own ? { pr: null, head: last.at_head } : null;
}

const clockText = ms => `${new Date(ms).toISOString().slice(11, 16)} UTC`;
// A live cycle as the lane count names it: `#424 G0`, `#425 PR #140`, `#430 slice b G1`, `#431 build at abc1234`
// (returned on a pull request no pass has recorded yet, no gate at work on it), with why it counts where no gate moves it; or the
// landing step `prs` that asked for its lane at `at` (programme-landing-marks.cjs), which no task's cycle shows yet.
function cycleText({ issue, slice, role, pr, head = null, quiet, moves = null, train = null, prs, at, until }) {
  if (moves === 'step') return `${prs.map(number => `PR #${number}`).join(' and ')} (a landing step from ${clockText(at)}, counted until its push, or until ${clockText(until)} if none comes)`;
  const what = pr !== null ? `PR #${pr}` : role ?? (head === null ? 'returned gate' : `build at ${String(head).slice(0, 7)}`);
  const why = pr === null ? '' : { checks: train ? ` (the checks of its train PR #${train} run)` : ' (checks running)', unread: ` (${train ? `the checks of its train PR #${train}` : 'its checks'} were not read, so counted)`, landing: ` (${train ? `its train PR #${train}` : 'it'} is being landed)` }[moves] ?? '';
  return `#${issue}${slice === null ? '' : ` ${sliceText(slice)}`} ${what}${quiet ? ` (quiet for over ${QUIET_HOURS} hours, so counted until you confirm or close it)` : why}`;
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

// The pull requests of a row nothing holds, its lanes first, as the page names them (#1808 row 367, INT-TK421-1829): `PR #<n> - <step>` for each, a gate at
// work first, or `new plan - G0` and `new build - G1` while there is no pull request, joined by ` / `; never a slice's name. `jobs`
// are the task's jobs (programme-jobs.cjs), `workOf(view)` what is at work on one (programme-state.cjs jobWork) and `stepOf(cycle)`
// the step of a pull request nobody is at work on (programme-own-prs.cjs openStep). The step is the gate's own while it is at
// work, or returned, stopped or closed there with no step known; a note follows only where nothing moves. Also gives `held`, the
// names of the jobs whose gate one of the lanes stands for. A pull request that holds no lane
// (`moves` null) says so beside one that does.
function laneWords(cycles, { jobs, workOf, stepOf }) {
  const held = new Set();
  const place = ({ role, moves }) => (role !== null ? 0 : moves ? 1 : 2);
  const said = [...cycles].sort((a, b) => place(a) - place(b)).map(cycle => {
    const name = cycle.slice ?? MAIN, view = jobs.view(name), { gate = {} } = view, { build } = jobs.worked(name);
    // The gate at work on another of its lanes, and a plan, say nothing of this one.
    const elsewhere = gate.role === 'G0' || cycles.some(other => other.role !== null && (other.slice ?? MAIN) === name);
    const on = cycle.role !== null || (!elsewhere && (cycle.pr === null || cycle.pr === (gate.role === 'G1' ? build?.pr ?? view.pr?.number : view.pr?.number)));
    if (on) held.add(name);
    const role = on && gate.role ? `${gate.role}${gate.role === 'G1' && jobs.fixes(name, cycle.pr) ? ' fix' : ''}` : null;
    const rest = { SUBMITTED: ' returned', WAITING_OWNER: ', waits for the owner', INTERRUPTED: ' interrupted', ASSIGNED: ', chat closed', ACTIVE: ', chat closed' }[gate.state];
    const step = cycle.role === null && cycle.pr !== null ? stepOf(cycle) : null;
    const work = cycle.role === null ? null : workOf(view)?.brief;
    const words = cycle.role !== null ? `${role}${work ? `, ${work}` : ''}` : role && rest && (!step || step.none) ? `${role}${rest}${step?.held ? `, ${step.brief}` : ''}` : step?.brief ?? 'G1 returned';
    return `${cycle.pr === null ? `new ${cycle.role === 'G0' ? 'plan' : 'build'}` : `PR #${cycle.pr}`} - ${words}${cycle.moves || !cycles.some(other => other.moves) ? '' : cycle.shares ? " (shares its train's lane)" : ' (no lane)'}`;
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

module.exports = Object.freeze({ clockText, cycleText, LaneCycles, laneParked, lanesDrawn, laneWords, nameLanes, setBack });
