'use strict';

// Whether a lane is free, and for whom (owner, INT-TK1808-34): the lane cap of this computer, the board it is judged on, the start that
// would run past it, the landing step that needs one, and what a task still wants one for. What wants a lane and in which order is
// state.laneClaims; what a start or a refusal says is programme-gate-start.cjs. Only a landing step's mark (LandingMarks) is written here.

const fs = require('node:fs');
const state = require('./programme-state.cjs');
const gateStart = require('./programme-gate-start.cjs');
const ownerStepsReader = require('./programme-owner-steps.cjs');
const takeoverWork = require('./programme-takeover-work.cjs');
const { cycleText } = require('./programme-lane-cycles.cjs');
const { isSha, taskPrHeads, withRead } = require('./programme-jobs.cjs');
const { StartWrite } = require('./programme-start-write.cjs');
const { LandingMarks, READ_MS, shares } = require('./programme-landing-marks.cjs');
const { ProgrammeError } = state;

const LANES_NOT_READ = "This computer's controller settings file cannot be used, so whether a lane is free is not known; a landing goes on all the same.";
const MARK_UNSAVED = 'This step could not be noted on this computer, so a start made in the next minutes may not count it.';
const marksUnread = count => `${count} ${count === 1 ? 'note' : 'notes'} of landing steps on this computer could not be read, so a landing step just let through may not be counted.`;
const heldHeads = parentDoc => new Set(state.heldLandings(parentDoc).map(({ pr, head }) => `${pr}:${head}`));
const pullsUnread = why => `What became of the open pull requests since the last pass could not be read (${why}), so the last pass's read of them stands; run it again if one merged or closed since.`;
const whyUnread = (code, late) => (late ? 'it ran out of time' : code);

// The context whose GitHub requests share that time from now on, each with what is left of it.
function inTime(context, { readClock = Date.now }) {
  const { transport } = context, ends = readClock() + READ_MS;
  return Object.assign(Object.create(context), { transport: Object.assign(Object.create(transport), { request(method, endpoint, body) {
    const timeoutMs = ends - readClock();
    if (timeoutMs <= 0) throw new ProgrammeError('GH_FAILED', 'The open pull requests were not all read in time.', { timed_out: true });
    return transport.request(method, endpoint, body, { timeoutMs });
  } }) });
}

// The documents (Map: issue -> doc) with their pull requests as `read` (readBoardVerdicts) has them now, or as they are where it gave
// no open list; nothing is saved. The failure it prevents: a start judged a finished pull request by a pass from before main moved, or
// before a landing step pushed to it, and took its lane.
function docsNow(docs, read, binding) {
  if (!read.open) return docs;
  const open = new Map(read.open.map(pr => [pr.number, isSha(pr.head_sha) ? { head: pr.head_sha } : {}])), reads = state.openPrReads(binding, { boardVerdicts: read });
  return new Map([...docs].map(([issue, doc]) => [issue, doc && reads.note(withRead(doc, new Map([...state.jobsOf(doc).open].map(number => [number, open.get(number) ?? { state: 'CLOSED' }]))))]));
}

// The one picture a lane question is judged on: `docs` (issue -> document) and the facts of any such documents (`at`), as the last pass
// left them until `now()` reads every open pull request from GitHub, once: at which head it is and what its checks and its landing are
// at (docsNow), and those a returned build is on that no pass has listed (JobHeads cyclesNow; of the task `issue` a start is for,
// every return's). Where that read fails the last pass's answers stand, and `unread` says why.
class LaneBoard {
  #context; #parent; #tools; #facts; #folders = new Map(); #live = null; #read;
  // `tools`: { children } the documents of a store snapshot, { now } the time and { live } the live read: { read, heads }.
  constructor(context, parentDoc, tools) {
    [this.#context, this.#tools] = [context, tools];
    this.from(parentDoc, context.store.readSnapshot());
  }
  // The picture on store snapshot `snapshot`: a later one keeps the live read already made.
  from(parentDoc, snapshot) {
    [this.#parent, this.snapshot, this.docs, this.unread, this.#read] = [parentDoc, snapshot, this.#tools.children(parentDoc, snapshot), null, false];
    this.#facts = this.#reader();
    this.open = null; // The open list once `read`, each with when it was `pushed` to and whether it is `held` on purpose at its head or `asks` only for the owner's OK.
    return this;
  }
  #reader(read = {}) { return new state.BoardFactsReader({ store: this.#context.store, now: this.#tools.now(), folders: this.#folders, ...read }); }
  at(docs = this.docs) { return this.#facts.facts(this.#parent, docs); }
  now(issue = null) {
    if (this.#read) return this;
    this.#read = true;
    const { read, heads } = this.#live ??= this.#tools.live();
    this.read = read;
    if (!read.open) this.unread = whyUnread(read.unread ?? 'ACCOUNT_UNREAD', read.late);
    // Which of the known ones ended the open list says, else each one's own page.
    const cycles = () => state.liveCycles(this.#parent, this.docs, this.at()), known = cycles().filter(({ head }) => head !== null || !read.open);
    const look = (which, own) => {
      try { this.docs = heads.cyclesNow(this.docs, which, own); } catch (error) {
        if (!error.code) throw error;
        this.unread ??= whyUnread(error.code, error.details?.timed_out);
      }
    };
    look(known, issue);
    const held = heldHeads(this.#parent), reads = state.openPrReads(this.#context.binding, { boardVerdicts: read });
    this.open = read.open?.map(pr => ({ ...pr, pushed: read.boarding?.pulls?.get(pr.number)?.committed_at ?? null, held: held.has(`${pr.number}:${pr.head_sha}`), asks: reads.onlyOwner(pr.number) })) ?? null;
    if (read.open) [this.docs, this.#facts] = [docsNow(this.docs, read, this.#context.binding), this.#reader(state.boardVerdictsOf({ boardVerdicts: read }))];
    // The last build of a pull request that closed now reads as one with none yet, and kept its lane, so GitHub says whose head it is.
    const bare = read.open ? cycles().filter(({ head }) => head !== null && !known.some(cycle => cycle.head === head)) : [];
    if (bare.length) look(bare, null);
    return this;
  }
}

// `tools` are what the commands read with: { openContext, readParent, snapshotChildren, jobHeads, nowText, findCommand } (programme.cjs).
class LaneLimit {
  #tools;
  constructor(tools) { this.#tools = tools; }

  board(context, parentDoc, deps) {
    return new LaneBoard(context, parentDoc, { children: (...from) => this.#tools.snapshotChildren(context, ...from), now: () => this.#tools.nowText(deps), live: () => { const timed = inTime(context, deps); return { read: this.verdicts(timed, deps), heads: this.#tools.jobHeads(timed) }; } });
  }
  // The marks of landing steps here, or null where no settings are kept, so none is left.
  #marks(context, deps) { return context.settingsHome ? new LandingMarks(context.settingsHome.registryOptions, context.repository, () => Date.parse(this.#tools.nowText(deps))) : null; }
  // The cycles of any such documents that hold a lane, and those that wait (`waits`), with the facts they are counted by. A landing step
  // let through holds one too, by its mark, until a cycle of its landing does; `counts(mark)` leaves marks out. One refused waits as a
  // cycle does, for its pull requests that no task has. The marks are read once a picture.
  #count(parentDoc, board, marks, counts = () => true) {
    let of = null, steps = [], waits = [];
    return docs => {
      const facts = board.at(docs);
      if (marks && of !== board.docs) {
        const read = marks.read(board.open);
        [of, steps, waits] = [board.docs, read.steps.filter(counts), read.waits];
      }
      const known = new Set(waits.length ? [...docs.values()].flatMap(doc => (doc ? [...taskPrHeads(doc).prs.keys()] : [])) : []);
      const landings = LandingMarks.lanes(steps, prs => state.landingHolds(parentDoc, docs, facts, prs));
      return { board: facts, cycles: [...state.liveCycles(parentDoc, docs, facts), ...landings], waits: [...state.waitingCycles(parentDoc, docs, facts), ...LandingMarks.line(waits, known)] };
    };
  }
  // What wants a lane (state.laneClaims), with the landings no task has (LandingMarks inLine), as `seen` has it where that reads more.
  #claims(parentDoc, docs, count, seen = null) {
    const { board, cycles, waits } = count(docs), facts = seen ?? board;
    return LandingMarks.inLine(state.laneClaims(parentDoc, docs, facts), waits.filter(({ moves }) => moves === 'line'), cycles.flatMap(({ moves, prs }) => (moves === 'step' ? prs : [])));
  }
  // The landings new work leaves a lane for: each that wants one, but none held on purpose, so turned back to a draft or with its finding
  // disposed of at the head it is at.
  #keeps(parentDoc, docs, facts, count) {
    const held = heldHeads(parentDoc);
    const aside = ({ issue, pr: number }) => state.landing(docs.get(issue), facts).some(({ pr, head, draft }) => pr === number && (draft || held.has(`${pr}:${head}`)));
    return this.#claims(parentDoc, docs, count).filter(({ landing }) => landing && !landing.prs.every(aside));
  }
  // Whether pull request `pr` is still open at the head a gate of its task (`doc`) last returned at, by its own page; no when that is not read.
  #stands(context, doc, pr) {
    try {
      const page = this.#tools.jobHeads(context).pull(pr);
      return Boolean(page) && !['MERGED', 'CLOSED'].includes(page.state) && state.jobsOf(doc).views().some(({ doc: { gate } }) => gate?.returns?.at(-1)?.at_head === page.head);
    } catch (error) { if (!error.code) throw error; return false; }
  }
  // The pull requests `prs` with the trains they are in, so a step of one is told of its own landing.
  #landingOf(docs, facts, prs) {
    return [...prs, ...[...docs.values()].flatMap(doc => (doc ? state.landing(doc, facts) : [])).filter(({ pr, aboard }) => aboard !== null && prs.includes(pr)).map(({ aboard }) => aboard)];
  }

  // The lanes as a start has them now, for `show --queue`: { board, cycles, waits, claims, note }, `claims(facts)` what wants one by the
  // queue's own facts, which offer no landing whose review was not read, and `note` how many landing notes could not
  // be read, or null. The failure it prevents: the queue offered a lane that a landing step had taken.
  picture(context, parentDoc, deps) {
    const marks = this.#marks(context, deps), unread = marks?.read().unread, board = this.board(context, parentDoc, deps).now(), count = this.#count(parentDoc, board, marks);
    const { cycles, waits } = count(board.docs);
    return { board, cycles, waits: waits.filter(({ moves }) => moves !== 'line'), claims: facts => this.#claims(parentDoc, board.docs, count, facts), note: unread ? marksUnread(unread) : null };
  }

  // The lanes of `docs` as the turn end's file keeps them (programme-attention-cache.cjs lanes): the `cycles` that hold one and those whose landing
  // would add none (`shares`), and every open pull request a task knows (`prs`), so it can count this computer's landing notes beside them.
  static kept(parentDoc, docs, facts) {
    const held = [...state.liveCycles(parentDoc, docs, facts), ...state.waitingCycles(parentDoc, docs, facts).filter(({ pr }) => state.landingHolds(parentDoc, docs, facts, [pr]))];
    return { cycles: held.map(({ issue, pr, assignment, moves }) => ({ issue, pr, assignment, ...(moves ? {} : { shares: true }) })), prs: [...new Set([...docs.values()].flatMap(doc => (doc ? [...state.jobsOf(doc).open] : [])))].sort((a, b) => a - b) };
  }

  // The open pull requests and their G2 verdicts read live, as the sweep's board reads them.
  verdicts(context, deps) {
    const timed = inTime(context, deps);
    return state.readBoardVerdicts({ reader: new state.ProgrammeGraphReader({ transport: timed.transport, repository: context.repository, judges: ownerStepsReader.landingJudges(timed) }), binding: context.binding, now: this.#tools.nowText(deps) });
  }

  // The lane cap's layer of the start check (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 row 180), and all that is asked of a gate
  // that goes on after it returned or waited: a start that would add a cycle that moves (state.liveCycles) past this computer's lane
  // cap is refused, naming the cycles. A review, fix round or successor of a cycle that holds its lane adds none, so it passes at a full cap; any
  // other on a pull request that stopped and waits needs a free lane (gateStart.noLaneText), the next step of a landing too. A repeated order adds none.
  // New work (`keeps`) also leaves a lane for each landing that can go on and has none (INT-TK1808-34); an order the owner recorded passes that, never the cap.
  // Nothing running is stopped: over a lowered cap, every running cycle goes on and only new ones wait.
  // With no settings file here, a landing's step (`lands`) and new work start as the cap alone says. Where that file or the open pull
  // requests cannot be read a landing goes on and what was not read is returned, since this order guards nothing.
  // Returns { note, lane }: what was not read, and what saves a start that takes a lane (StartWrite), null in a rehearsal, kept in memory.
  refuseStart(context, parentDoc, asked, deps) {
    const { board, issue, next } = asked;
    const note = this.#judge(context, parentDoc, asked, deps);
    const after = gateStart.startedDoc(next, board.docs.get(issue));
    const marks = this.#marks(context, deps), unread = marks?.read().unread;
    const count = this.#count(parentDoc, board, marks);
    const takesLane = after && count(new Map(board.docs).set(issue, after)).cycles.length > count(board.docs).cycles.length;
    const judge = (parent, snapshot) => this.#judge(context, parent, { ...asked, board: board.from(parent, snapshot) }, deps);
    return {
      note: [note, unread ? marksUnread(unread) : null].filter(Boolean).join(' ') || null,
      lane: takesLane && !deps.rehearsal ? new StartWrite({ store: context.store, parent: parentDoc.parent_issue, judged: board.snapshot, judge }) : null,
    };
  }
  #judge(context, parentDoc, { issue, role, assignment, lands, keeps, next, fixRoundOf, board }, deps) {
    const { live, cloud, kept: ruled } = this.capOf(context);
    const count = this.#count(parentDoc, board, this.#marks(context, deps));
    const step = () => (lands ? gateStart.landingStep({ docs: board.docs, issue, assignment, next, count, landing: state.landing }) : null);
    if ((live === null || !ruled) && step() !== null) return live === null ? LANES_NOT_READ : null;
    if (live === null) throw new ProgrammeError('LANE_CAP', `${role} not assigned: this computer's controller settings file cannot be used, so how many pull request cycles may run at once is not known. See what is wrong with toolkit-controller-settings.cjs show --here, and fix or remove the file on the owner's word. Nothing was written.`);
    const full = gateStart.pastLaneCap({ docs: board.docs, issue, assignment, next, live, count, stands: pr => this.#stands(context, board.docs.get(issue), pr), now: () => board.now(issue).docs, keeps: (docs, facts) => (keeps && ruled ? this.#keeps(parentDoc, docs, facts, count) : []) });
    const stale = board.unread && pullsUnread(board.unread);
    const own = full && step();
    if (!full || (stale && own !== null)) return stale;
    const { docs, board: facts, cycles, waits, then, kept } = full, unread = stale ? ` ${stale}` : '';
    if (then.length <= live) {
      const some = own => kept.some(({ landing: { prs } }) => prs.some(({ issue: task }) => (task === null) === own));
      const briefOf = (task, number) => state.landing(docs.get(task), facts).find(({ pr, aboard }) => [pr, aboard].includes(number))?.brief;
      throw new ProgrammeError('LANE_CAP', `${role} not assigned: ${cycles.length} of ${live} lanes ${cycles.length === 1 ? 'is' : 'are'} in use${cycles.length ? ` (${cycles.map(cycleText).join(', ')})` : ''}, and what is free is kept for finished work, which lands before new work starts: ${gateStart.keptText(kept, briefOf)}. Give it its next step first: ${this.#tools.findCommand()} says how it lands${some(false) ? ', and one that clashes with main or failed its checks takes a fix round (--for-pr <n>)' : ''}.${some(true) ? ' No fix round takes one without a task: repair it on its own branch and run its landing step again, or make it a draft.' : ''} One that waits only for the owner's OK keeps no lane, nor does a draft or one whose landing finding is set aside with a reason (dispose). Only an order the owner recorded goes before it (--queue-skip <record>).${unread} Nothing was written.`);
    }
    const claims = this.#claims(parentDoc, docs, count);
    const where = cloud ? ` (no controller settings are kept where this runs, as in the cloud sweep, so it uses Toolkit's default of ${live})` : '';
    throw new ProgrammeError('LANE_CAP', `${role} not assigned: the lane cap${where} comes first, and every lane is in use (${cycles.length} of ${live}${cycles.length ? `: ${cycles.map(cycleText).join(', ')}` : ''}). A lane is held only by work that moves, whichever task it is on: a plan, build, fix round or review at work, checks that run, or a landing under way; a pull request that waits holds none${gateStart.noLaneText({ role, then, idle: waits })}${gateStart.unreadText(cycles, () => require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('refresh'))}${takeoverWork.unseenNote(context, docs, { deps, now: this.#tools.nowText(deps) })} Nothing running is stopped: wait for one of them to end or stop, or the owner raises the cap (toolkit governance, Live lanes).${gateStart.nextLaneText(claims, this.#landingOf(docs, facts, [own]))}${fixRoundOf(state.jobsOf(gateStart.startedDoc(next, docs.get(issue))))}${unread} Nothing was written.`);
  }

  // Whether the landing of the pull requests `prs` may take a step that has its checks run again (a version, a merge train built,
  // joined, caught up or ejected from), for the repository at `root`: null when it may, { note } when that could not be read, or { refuse } at a full
  // cap where the landing holds no lane. It keeps an order and guards nothing, so in doubt the landing goes on; a merge never asks.
  // It leaves its mark first and then reads the others', so of two at the same moment the later one waits. An answer that lets it through
  // also has `ended()`, which takes the mark back for a step that ends with nothing to push, and gives it its place in the line again.
  landing(root, prs, deps = {}) {
    let marks = null, at = null, before = [], last = null, lost = 0;
    // `before`: the mark this one takes the place of, and its landing's own earlier steps, let through and not pushed to yet, so it has its lane.
    const ended = () => { if (marks.drop(prs, at)) for (const mark of before) marks.put(mark.prs, mark.state, mark.at, mark.refused, mark.went); };
    const goes = note => {
      const said = [note, lost ? marksUnread(lost) : null, marks && !marks.put(prs, 'goes', at, last?.refused, last?.went ?? at) ? MARK_UNSAVED : null].filter(Boolean).join(' ');
      return { ...(said ? { note: said } : {}), ...(marks ? { ended } : {}) };
    };
    try {
      const context = this.#tools.openContext({ command: 'show', 'repo-root': root }, deps), { live, kept: ruled } = this.capOf(context);
      if (live === null) return { note: LANES_NOT_READ };
      if (!ruled) return null;
      marks = this.#marks(context, deps);
      const { steps, unread } = marks.read();
      [lost, last] = [unread, marks.kept(prs)];
      before = [...(last ? [last] : []), ...steps.filter(mark => mark.state === 'goes' && shares(mark.prs, prs))];
      at = Date.parse(this.#tools.nowText(deps));
      marks.put(prs, 'asks', at, last?.refused, last?.went);
      const parentDoc = this.#tools.readParent(context), board = this.board(context, parentDoc, deps);
      const earlier = mark => mark.at < at || (mark.at === at && mark.prs[0] < Math.min(...prs));
      const count = this.#count(parentDoc, board, marks, mark => !shares(mark.prs, prs) && (mark.state === 'goes' || earlier(mark)));
      const stored = count(board.docs);
      if (stored.cycles.length + stored.waits.length < live) return goes(null);
      const { docs, unread: why } = board.now(), { board: facts, cycles } = count(docs);
      if (why) return goes(pullsUnread(why));
      if (cycles.length < live || state.landingHolds(parentDoc, docs, facts, prs) || before.some(mark => mark.state === 'goes' && marks.stands(mark, board.open))) return goes(null);
      const noted = marks.put(prs, 'waits', at, at) ? '' : ' Its place in the line could not be noted on this computer, so new work may go first.';
      const named = `PR ${prs.map(number => `#${number}`).join(', ')}`;
      return { refuse: `every lane is in use (${cycles.length} of ${live}: ${cycles.map(cycleText).join(', ')}), and the landing of ${named} holds none, so this step, which has its checks run again, waits for one.${gateStart.nextLaneText(this.#claims(parentDoc, docs, this.#count(parentDoc, board, marks)), this.#landingOf(docs, facts, prs))}${noted} Nothing running is stopped, and a merge that is approved needs no lane. Run this again when one ends. Nothing was changed.` };
    } catch (error) {
      if (!error.code) throw error;
      if (error.code === 'GITHUB_GOVERNANCE_OFF' && ['DISABLED', 'UNDECIDED'].includes(error.details?.governance)) return null;
      return goes(`Whether a lane is free could not be read (${whyUnread(error.code, error.details?.timed_out)}), so this landing went on without it.`);
    }
  }

  // The lane cap a start is held to (toolkit-controller-settings.cjs liveLanes): { live, cloud, kept }, `live` the owner's count
  // from 1 to 9, or null for a settings file that cannot be used, which holds the start with that reason. Where there is
  // no place for settings (the cloud sweep running holder orders, a repository Toolkit cannot identify) the owner set no
  // number here, so the start uses Toolkit's default (`cloud` true) and the refusal says so (#1808 row 30). `kept`: a settings file is kept here.
  capOf(context) {
    const settings = require('../../../repo/scripts/toolkit-controller-settings.cjs');
    if (!context.settingsHome) return { live: settings.defaultSettings().live_lanes, cloud: true, kept: false };
    const { repositoryId, registryOptions } = context.settingsHome;
    return { live: settings.liveLanes({ ...context.settingsHome, repository: context.repository }), cloud: false, kept: fs.existsSync(settings.localFile(repositoryId, registryOptions)) };
  }

  // What task `issue` still wants a lane for (state.laneClaims), by its own document alone: { more } another slice beside its work and
  // { lands } its finished pull requests ({ issue, pr, why, alone }), with the { cycles } it holds (kept) and the { chores } it leaves the controller. When its chats last wrote changes nothing of that, so no journal is read.
  wants(parentDoc, issue, doc, deps) {
    const own = { ...parentDoc, outcomes: parentDoc.outcomes.filter(outcome => outcome.issue === issue) }, docs = new Map([[issue, doc]]);
    const facts = state.boardFacts(own, docs, { now: this.#tools.nowText(deps), journals: new Map([[issue, new Map([...state.jobsOf(doc).liveAssignments()].map(id => [id, null]))]]) }), rows = state.laneClaims(own, docs, facts);
    return { cycles: LaneLimit.kept(own, docs, facts).cycles, more: rows.some(row => row.more), lands: rows.flatMap(({ landing, alone }) => (landing?.prs ?? []).map(entry => ({ ...entry, alone }))), chores: state.laneChores(own, docs, facts).items };
  }
}

module.exports = Object.freeze({ LaneLimit, docsNow });
