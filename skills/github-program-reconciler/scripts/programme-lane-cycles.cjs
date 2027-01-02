'use strict';

const { isDeepStrictEqual } = require('node:util');
const { MAIN, isSha, sliceText, taskPrHeads } = require('./programme-jobs.cjs');
const { QUIET_HOURS } = require('./programme-quiet.cjs');
const { checksMove, openPrFact } = require('./programme-open-prs.cjs');

// Whether the builder of `job`, whose own pull request no record names, can have made open pull request `number` by its task's document alone: one of its page, opened since it began, that no builder returned on and that no other job of it has a
// return or a review on. What another task's record names is LaneCount's to ask.
const canHaveMade = (job, number) => Boolean(job.build?.loose) && job.jobs.openSince(number, job.build.since) && !(job.named.get(number) || []).some(other => other.view !== job.view || other.built.has(number));
// What makes an open pull request a task's work, the surest first: a builder of the job returned on it or its fix round works on it; its reviewers returned on it; something no record names a role for did;
// no record names a job, and it can only be this one's or this task's (PullMakers); the task tracks it; the job's builder can have made it.
const TIES = Object.freeze([
  (job, number) => job.built.has(number),
  (job, number) => job.reviewed.has(number),
  (job, number) => job.unsure.has(number),
  (job, number) => job.makes(number) !== null,
  (job, number) => job.jobs.trackedOpen === number,
  (job, number) => job.can(number),
]);
const grouped = (list, key) => list.reduce((map, item) => map.set(key(item), [...(map.get(key(item)) || []), item]), new Map());
const tie = (job, number) => (job.open.has(number) ? TIES.findIndex(test => test(job, number)) : -1);
// `list` by the first of `keys` that tells two apart, never by their places.
const sorted = (list, ...keys) => [...list].sort((a, b) => keys.reduce((said, key) => said || (key(a) > key(b)) - (key(a) < key(b)), 0));

// THE COUNT, asked of facts alone, one entry an unfinished task (LaneCycles work): { issue, named, jobs, pulls, held }. `named` are the pull requests a return, a review or a fix round of it is on. `jobs` are those of its jobs that move, each { assignment, on, may }:
// the gate at work or null, the pull request the record names for it or null, and those its builder can have made by the task's document alone. `pulls` are the open ones it lists, each { pr, work, known, moves, train, landing }: `work` is 'sure' where the task's record
// makes it its work, 'may' where only one of its jobs can have made it, else null; the rest is what it does by itself as the task read it. `held`, left out for none, is why another task's write can change the rest of its entry: 'waits' on
// what holds the task, or 'prs', whose its pull requests are.
// So what one task's record says of another's pull request is asked anew each time, and no answer is kept that another task's write makes old.
class LaneCount {
  #work;
  constructor(work) { this.#work = work; Object.freeze(this); }

  // Whether no other task's record names pull request `number`, so that one of task `issue`'s jobs can have made it.
  unnamed(issue, number) { return !this.#work.some(task => task.issue !== issue && task.named.includes(number)); }
  // Whether `job`, one that moves, stands for it: the one the record names for it, or where there is none each that its builder can have made.
  #standsFor({ issue, on, may }, number) { return on === null ? may.includes(number) && this.unnamed(issue, number) : on === number; }

  // What each open pull request that is a task's work does by itself, as the tasks that list it read it: { moves, aboard, landing }. `aboard` is what it knows of its merge train, whose checks are then its own.
  #pulls() {
    const listed = grouped(this.#work.flatMap(({ issue, pulls }) => pulls.map(pull => ({ ...pull, issue }))), ({ pr }) => pr), works = ({ issue, pr, work }) => work === 'sure' || (work === 'may' && this.unnamed(issue, pr));
    return new Map([...listed].filter(([, entries]) => entries.some(works)).sort(([a], [b]) => a - b).map(([number, entries]) => {
      const known = entries.filter(entry => entry.known), fact = (known.length ? known : entries).reduce((a, b) => (a.moves ? a : b)), aboard = fact.train, landing = Boolean(aboard?.moves) || entries.some(entry => entry.landing);
      return [number, { moves: aboard ? null : fact.moves ?? (landing ? 'landing' : null), aboard, landing }];
    }));
  }

  // { lanes, pulls, trains, over } with the landing steps `steps` ([{ prs }]), let through and not pushed yet, under way: how many lanes, each open pull request that is a task's work, the trains with what moves each, and the moving pieces that no job stands for.
  // A step is one piece more, a merge train's too, where none of its pull requests moves already, and no train they are in. How many pieces are left `over` is the same whichever are asked first; which ones is for the names, so `inOrder` puts
  // those a job's lane is shown with first, and the steps come last.
  of(steps = [], inOrder = pieces => pieces) {
    const movers = this.#work.flatMap(({ issue, jobs }) => jobs.map(job => ({ ...job, issue }))), pulls = this.#pulls();
    const trains = new Map([...grouped([...pulls].filter(([, { aboard }]) => aboard), ([, { aboard }]) => aboard.pr)].map(([train, members]) => [train, { train, numbers: members.map(([number]) => number), moves: members.map(([, pull]) => pull.aboard.moves ?? (pull.landing ? 'landing' : null)).find(Boolean) ?? null }]));
    const worked = train => movers.some(({ on }) => on === train), moves = number => pulls.get(number)?.moves || trains.get(number)?.moves || (trains.has(number) && worked(number));
    const pieces = [...[...pulls].map(([number, pull]) => ({ train: null, numbers: [number], moves: pull.moves })), ...[...trains.values()].filter(({ train }) => !pulls.get(train)?.moves && !worked(train))].filter(piece => piece.moves);
    const landed = steps.reduce((list, step) => {
      const own = step.prs.flatMap(number => [number, pulls.get(number)?.aboard?.pr ?? number]), numbers = [...new Set(own.flatMap(number => [number, ...(trains.get(number)?.numbers ?? [])]))];
      return numbers.some(number => moves(number) || list.some(piece => piece.numbers.includes(number))) ? list : [...list, { numbers, step }];
    }, []);
    const given = new Map(), give = (piece, asked) => movers.some(job => !asked.has(job) && piece.numbers.some(number => this.#standsFor(job, number)) && asked.add(job) && (!given.has(job) || give(given.get(job), asked)) && given.set(job, piece));
    const over = [...inOrder(pieces), ...landed].filter(piece => !give(piece, new Set()));
    return { lanes: movers.length + over.length, pulls, trains, over };
  }
}

// The pieces of work on the open tasks, and which of them hold a lane: [{ issue, slice, role, assignment, pr, head, quiet, moves, train, landing }], lowest issue first. How many lanes there are and whose each
// is are two questions, asked one after the other, and the second never changes the first (#1808 rows 479 and 490).
// THE COUNT (LaneCount). Each job that moves is one piece (a task's own, or a named slice: `moves` gate, unread or handover below), whatever is known of its pull request, and also where another gate works on the
// same one. Each open pull request that moves by itself and is a task's work is one more: the record names it, a task tracks it, or one of the jobs, at work or not, can have made it; one a page only
// lists adds none. Less those that a job that moves stands for, one each and as many as can be: the one the record names for it, else one that its builder can have made. So where the record cannot tell who made
// what, the lanes are the fewest pieces that can be moving. A landing step let through here and not pushed yet is a pull request that moves too. A job whose chat is closed, or that waits for the owner, moves none and stands for none.
// THE NAMES (#cycles). A job's lane is shown with a pull request only where the record names it or it can be no other's, and once: of two on one, that of the gate at work, and the other has no number. A pull request no job stands for is shown with
// no gate, under the job named for it, else the task that tracks it, else the task whose job can have made it; of equal ones an unblocked task goes first, then the one that lists no open pull request of its own beside it, then the lower
// number, then the assignment. Those that do not move are shown the same way and hold no lane. One that is counted in the lane of a job that may have made it, or whose checks are done while such a job moves (`within`), is on no row.
// What moves a piece (owner, INT-TK1808-31; #1808 row 395), as `moves` says, else null:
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

  // The cycles that hold a lane now, which every count, cap and row reads, with those of the landing `steps` under way on this computer ([{ prs, at, until }]) that no other lane holds.
  live(parent, docs, board, steps = []) { return this.#cycles(parent, docs, board, { steps }).filter(cycle => cycle.moves); }

  // The open pull requests' cycles that hold none: each stopped and waits.
  waiting(parent, docs, board) { return this.#cycles(parent, docs, board).filter(cycle => !cycle.moves); }

  // Whether the landing of the pull requests `prs` holds a lane already, with the `steps` under way: one more step would add none.
  holds(parent, docs, board, prs, steps = []) {
    const count = new LaneCount(this.work(parent, docs, board));
    return count.of([...steps, { prs }]).lanes === count.of(steps).lanes;
  }

  // What THE COUNT asks of each task (LaneCount). With `holds` each entry says what of it hangs on other tasks (`held`): it is asked again as if nothing held its task, as if all its blockers did, and as if its pull requests were another's.
  work(parent, docs, board, { holds = false } = {}) {
    const of = facts => LaneCycles.#work(this.#jobs(parent, docs, facts), board.now), work = of(board);
    if (!holds) return work;
    const as = (unblocked, others) => of({ ...board, unblocked: new Set(unblocked), finished: new Set(), tracked: { get: () => others }, makers: () => ({ of: () => [], elsewhere: () => others[0] ?? null }) });
    const all = parent.outcomes.map(({ issue }) => issue), [free, blocked, lent] = [as(all, []), as([], []), as(all, [NaN])];
    return work.map((entry, at) => { const held = !isDeepStrictEqual(free[at], blocked[at]) ? 'waits' : !isDeepStrictEqual(free[at], lent[at]) ? 'prs' : null; return held ? { ...entry, held } : entry; });
  }

  // Every cycle of each task: Map<issue, cycles>, so the board and a refused start never disagree. A task not in it has none.
  byTask(parent, docs, board) { return grouped(this.#cycles(parent, docs, board, { signs: false }).filter(cycle => !cycle.within), cycle => cycle.issue); }

  // Whether a lane is free once `stopped`, task `issue`'s document with one gate interrupted, stands in for its own.
  frees(parent, docs, board, issue, stopped) {
    const count = map => new LaneCount(this.work(parent, map, board)).of().lanes;
    return count(new Map(docs).set(issue, stopped)) < count(docs);
  }

  static #work(jobs, now) {
    return [...grouped(jobs, job => job.outcome.issue)].map(([issue, of]) => {
      const [{ doc, open, underWay, named }] = of, may = number => of.some(job => canHaveMade(job, number));
      return { issue, named: [...named.keys()], jobs: of.filter(job => job.moves).map(({ role, id, on, may: made }) => ({ assignment: role && id, on, may: made })), pulls: [...open].map(number => {
        const { known, train, stale, ...fact } = openPrFact(doc, number, now);
        return { pr: number, work: of.some(job => TIES.slice(0, 5).some(test => test(job, number))) ? 'sure' : may(number) ? 'may' : null, known, moves: checksMove({ ...fact, stale }, now), train: train && { pr: train.pr, moves: checksMove({ ...train, stale }, now) }, landing: underWay.has(number) };
      }) };
    });
  }

  // THE NAMES: a cycle for each lane of the count, and for each pull request that holds none. `signs`: whether a cycle says it is quiet.
  #cycles(parent, docs, board, { signs = true, steps = [] } = {}) {
    const jobs = this.#jobs(parent, docs, board), movers = jobs.filter(job => job.moves), count = new LaneCount(LaneCycles.#work(jobs, board.now));
    for (const job of jobs) job.can = number => canHaveMade(job, number) && count.unnamed(job.outcome.issue, number);
    const last = ({ numbers }) => [job => job.on, job => numbers.find(number => job.standsFor(number) && job.makes(number)?.name), job => job.jobs.trackedOpen].map(of => !movers.some(job => numbers.includes(of(job)))).join(), theirs = ({ numbers }) => jobs.some(job => numbers.includes(job.jobs.trackedOpen));
    const { pulls, trains, over: all } = count.of(steps, pieces => sorted(pieces, last, theirs, ({ numbers }) => numbers[0])), over = all.filter(({ step }) => !step), left = new Set(over.flatMap(({ numbers }) => numbers));
    const claim = job => job.on ?? [...pulls.keys()].find(number => !left.has(number) && job.standsFor(number) && job.makes(number)?.name) ?? null;
    const shown = new Map([...grouped(movers.filter(job => job.gate.role !== 'G0'), claim)].filter(([number]) => pulls.has(number)).map(([number, of]) => [number, sorted(of, job => job.role === null, job => job.blocked, job => tie(job, number), job => job.id)[0]]));
    const another = job => [...job.open].some(number => !jobs.some(({ outcome, open }) => outcome !== job.outcome && open.has(number)));
    const owners = new Map([...pulls.keys()].map(number => [number, shown.get(number) ?? sorted(jobs.filter(job => tie(job, number) >= 0), job => tie(job, number), job => job.blocked, another, job => job.outcome.issue, job => job.id)[0]]));
    // A train's lane is on the first of its members by queue number, the row it is offered on; each other member shares it.
    const queued = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome])), first = numbers => [...numbers].sort((a, b) => this.#rules.byNumber(...[a, b].map(number => queued.get(owners.get(number).outcome.issue))) || a - b)[0];
    const lanes = new Map(over.map(({ numbers, ...lane }) => [first(numbers), lane])), runs = ({ train, numbers, moves }) => Boolean(moves || pulls.get(train)?.moves || [train, ...numbers].some(number => shown.has(number)));
    const cycle = (job, pr, more) => ({ issue: job.outcome.issue, slice: job.slice, role: null, assignment: null, pr, head: null, quiet: false, moves: null, train: null, landing: false, ...more });
    const ofJob = (job, pr) => cycle(job, pr, { role: job.role, assignment: job.role && job.id, head: pr === null ? job.unread ?? job.build?.head ?? null : null, moves: job.handed && pr !== null ? 'handover' : job.moves,
      quiet: signs && job.role !== null && pr === null && this.#rules.jobWork(job.outcome, job.view, board)?.kind === 'quiet' });
    const ofPull = (job, number) => {
      const { moves, aboard, landing } = pulls.get(number), named = tie(job, number) < 3 || job.makes(number)?.name;
      return cycle(job, number, { ...(named ? {} : { slice: null }), landing, ...(lanes.get(number) ?? (aboard ? runs(trains.get(aboard.pr)) && { shares: true } : (moves || !named && movers.some(job => job.standsFor(number))) && { shares: true, within: true })) });
    };
    const landed = all.flatMap(({ step }) => (step ? [{ issue: null, slice: null, role: null, assignment: null, pr: step.prs[0], prs: step.prs, head: null, quiet: false, moves: 'step', at: step.at, until: step.until }] : []));
    return [...jobs.flatMap(job => {
      const own = [...owners].filter(([, owner]) => owner === job).map(([number]) => (shown.get(number) === job ? ofJob : ofPull)(job, number)), bare = job.moves && ![...shown.values()].includes(job) ? [ofJob(job, null)] : [];
      return job.role === 'G0' ? [...bare, ...own] : [...own, ...bare];
    }), ...landed];
  }

  // Every job of every unfinished task, and of one given a gate again after it was completed, lowest issue first. `moves` is why it moves, by its gate: one at work (`role`), back at the head `unread` that no pass has read, or between two chats
  // (`handed`); else null. `on` is the open pull request the record names for it then: for a builder its known one; for a review that of the build it reads, else the one its task tracks for it, else the newest its gates worked on, else
  // the one the task tracks where no other job claims it. `may`: where there is none, each that its builder can have made by the task's document alone, and `standsFor(number)`: that one, or each of those that no other task's record names.
  #jobs(parent, docs, board) {
    // What holds a task is asked without the lanes, which are only now being counted. `named`: each pull request that a return, a review or a fix round of the task is on, with those of its jobs.
    const rules = this.#rules, facts = { ...board, cyclesOn: undefined };
    return [...parent.outcomes].sort((a, b) => a.issue - b.issue).flatMap(outcome => {
      const doc = docs.get(outcome.issue);
      if (!doc || (rules.isFinished(outcome, doc) && !rules.reopened(doc))) return [];
      const jobs = rules.jobsOf(doc);
      const { open } = jobs, named = new Map();
      const blocked = rules.heldByTask(outcome, doc, facts).length > 0, underWay = rules.underWay(doc, facts);
      return jobs.views().map(({ name, doc: view }) => {
        const gate = view.gate || {};
        const role = ['ASSIGNED', 'ACTIVE'].includes(gate.state) && gate.assignment?.id && rules.gateSessionOpen(view) && !rules.reviewEnded(view) ? gate.role : null;
        const handed = role === null && rules.handOver(view, doc, facts) !== null, unread = role === null ? unreadHead(view, rules.assignmentRole) : null;
        const worked = jobs.worked(name);
        const { build, built, reviewed, unsure } = worked;
        for (const number of new Set([...built, ...reviewed, ...unsure])) named.set(number, [...(named.get(number) || []), { view, built }]);
        const tracked = open.has(view.pr?.number) ? view.pr.number : null;
        const newest = Math.max(...[...built, ...reviewed, ...unsure].filter(number => open.has(number)));
        const read = build?.pr ?? (build?.loose && build.head ? null : tracked ?? (Number.isFinite(newest) ? newest : jobs.holderOf(jobs.trackedOpen, name) !== null ? null : jobs.trackedOpen));
        const moves = role ? 'gate' : unread ? 'unread' : handed ? 'handover' : null, on = !moves || gate.role === 'G0' ? null : gate.role === 'G1' ? build?.pr ?? null : read;
        const makes = number => board.makers?.().of(number).find(made => made.issue === outcome.issue && [name, null].includes(made.name)) ?? null;
        return { ...worked, named, makes, jobs, outcome, view, gate, id: gate.assignment?.id ?? '', slice: jobs.named ? name : null, doc, role, handed, unread, moves, blocked, underWay, open, on };
      }).map(job => Object.assign(job, { may: job.on === null && job.gate.role !== 'G0' ? [...open].filter(number => canHaveMade(job, number)) : [], standsFor: number => (job.on === null ? job.may.includes(number) && job.can(number) : job.on === number) }));
    });
  }
}

// The head a job is back at that no pass has recorded yet, or null: the newest one a build or review of it returned at, when none is at work (#1808 rows 180 and 225, PR 2269 G2 M1, PR 2294 G2 M1). It holds
// a lane only within the gate that returned it or the ones that took that gate over (superseded, so a lost review leaves its build the lane): past an accepted or interrupted gate it may have landed long ago.
// A plan's head is only where it was written and never counts. The failure it prevents: on 22 Dec 2026 two builds returned on open pull requests no pass had recorded yet and counted no lane for over an hour,
// so a new plan could take their lanes and their own reviews were refused at the cap.
function unreadHead(view, assignmentRole) {
  const { state, assignment, returns } = view.gate || {};
  const builds = role => ['G1', 'G2'].includes(role);
  const last = (returns || []).findLast(entry => isSha(entry?.at_head) && builds(assignmentRole(view, entry.assignment)));
  if (!last) return null;
  const { prs, headPr } = taskPrHeads(view);
  if (prs.has(headPr.get(last.at_head))) return null;
  const trail = view.private?.gate_history || [];
  const takenOver = trail.slice(trail.findLastIndex(entry => entry.ended !== 'SUPERSEDED' || !builds(entry.role)) + 1).map(entry => entry.assignment);
  const own = !['RETIRED', 'INTERRUPTED'].includes(state) && builds(assignment?.role) && [assignment.id, ...takenOver].includes(last.assignment);
  return own ? last.at_head : null;
}

const clockText = ms => `${new Date(ms).toISOString().slice(11, 16)} UTC`;
// A live cycle as the lane count names it: `#424 G0`, `#425 PR #140`, `#430 slice b G1`, `#431 build at abc1234`
// (returned on a pull request no pass has recorded yet, no gate at work on it), with why it counts where no gate moves it; or the
// landing step `prs` that asked for its lane at `at` (programme-landing-marks.cjs), which no task's cycle shows yet.
function cycleText({ issue, slice, role, pr, head = null, quiet, moves = null, train = null, within = false, prs, at, until }) {
  if (moves === 'step') return `${prs.map(number => `PR #${number}`).join(' and ')} (a landing step from ${clockText(at)}, counted until its push, or until ${clockText(until)} if none comes)`;
  const what = pr !== null ? `PR #${pr}` : role ?? (head === null ? 'returned gate' : `build at ${String(head).slice(0, 7)}`);
  const why = pr === null ? '' : within ? ' (in the lane of a job that may have made it)' : { checks: train ? ` (the checks of its train PR #${train} run)` : ' (checks running)', unread: ` (${train ? `the checks of its train PR #${train}` : 'its checks'} were not read, so counted)`, landing: ` (${train ? `its train PR #${train}` : 'it'} is being landed)` }[moves] ?? '';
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

module.exports = Object.freeze({ clockText, cycleText, LaneCount, LaneCycles, laneParked, lanesDrawn, laneWords, nameLanes, setBack });
