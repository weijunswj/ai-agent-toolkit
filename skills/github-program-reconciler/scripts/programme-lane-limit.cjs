'use strict';

// Whether a lane is free, and for whom (owner, INT-TK1808-34): the lane cap of this computer, the board it is judged on, the start that
// would run past it, the landing step that needs one, and what a task still wants one for. What wants a lane and in which order is
// state.laneClaims; what a start or a refusal says is programme-gate-start.cjs. Nothing is written here.

const fs = require('node:fs');
const state = require('./programme-state.cjs');
const gateStart = require('./programme-gate-start.cjs');
const ownerStepsReader = require('./programme-owner-steps.cjs');
const takeoverWork = require('./programme-takeover-work.cjs');
const { cycleText } = require('./programme-lane-cycles.cjs');
const { ProgrammeError } = state;

const LANES_NOT_READ = "This computer's controller settings file cannot be used, so whether a lane is free is not known; a landing goes on all the same.";
const pullsUnread = code => `Whether a finished pull request changed since the last pass could not be read (${code}), so what that pass read of it stands.`;

// The board a lane question is judged on, read once: `docs` (issue -> document) and the facts of any such documents (`at`). `fresh()`
// also reads the open pull requests from GitHub (state.docsNow), for a question a lane hangs on, where a task has a finished one: only
// that read tells what is left of its landing. Where it fails the last pass's answers stand, and `unread` is its code.
class LaneBoard {
  #context; #parent; #tools; #facts; #folders = new Map(); #read = false;
  // `tools`: { children } the documents of one store snapshot, { now } the time and { verdicts } the live read.
  constructor(context, parentDoc, tools) {
    [this.#context, this.#parent, this.#tools] = [context, parentDoc, tools];
    this.docs = tools.children();
    this.unread = null;
    this.#facts = this.#reader();
  }
  #reader(read = {}) { return new state.BoardFactsReader({ store: this.#context.store, now: this.#tools.now(), folders: this.#folders, ...read }); }
  at(docs = this.docs) { return this.#facts.facts(this.#parent, docs); }
  fresh() {
    const facts = this.at();
    if (this.#read || ![...this.docs.values()].some(doc => doc && state.landing(doc, facts).length)) return this;
    this.#read = true;
    const read = this.#tools.verdicts();
    if (read.open) [this.docs, this.#facts] = [state.docsNow(this.docs, read, this.#context.binding), this.#reader({ verdicts: read.verdicts })];
    else this.unread = read.unread ?? 'ACCOUNT_UNREAD';
    return this;
  }
}

// `tools` are what the commands read with: { openContext, readParent, snapshotChildren, jobHeads, nowText, findCommand } (programme.cjs).
class LaneLimit {
  #tools;
  constructor(tools) { this.#tools = tools; }

  board(context, parentDoc, deps) {
    return new LaneBoard(context, parentDoc, { children: () => this.#tools.snapshotChildren(context, parentDoc), now: () => this.#tools.nowText(deps), verdicts: () => this.verdicts(context, deps) });
  }

  // The open pull requests and their G2 verdicts read live, as the sweep's board reads them.
  verdicts(context, deps) {
    return state.readBoardVerdicts({ reader: new state.ProgrammeGraphReader({ transport: context.transport, repository: context.repository, judges: ownerStepsReader.landingJudges(context) }), binding: context.binding, now: this.#tools.nowText(deps) });
  }

  // The lane cap's layer of the start check (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 row 180): a start that would
  // add a cycle that moves (state.liveCycles) past this computer's lane cap is refused, naming the cycles. A review, fix
  // round or successor of a cycle that holds its lane adds none, so it passes at a full cap; any
  // other on a pull request that stopped and waits needs a free lane (gateStart.noLaneText), the next step of a landing too. A repeated order adds none.
  // New work (`keeps`) also leaves a lane for each landing that can go on and has none (INT-TK1808-34); an order the owner recorded passes that, never the cap.
  // Nothing running is stopped: over a lowered cap, every running cycle goes on and only new ones wait.
  // With no settings file here, a landing's step (`lands`) and new work start as the cap alone says. Where that file or the open pull
  // requests cannot be read a landing goes on and what was not read is returned, since this order guards nothing.
  refuseStart(context, parentDoc, { issue, role, assignment, lands, keeps, next, fixRoundOf, board }, deps) {
    const { live, cloud, kept: ruled } = this.capOf(context);
    const count = docs => { const facts = board.at(docs); return { board: facts, cycles: state.liveCycles(parentDoc, docs, facts) }; };
    const step = () => (lands ? gateStart.landingStep({ docs: board.docs, issue, assignment, next, count, landing: state.landing }) : null);
    if ((live === null || !ruled) && step() !== null) return live === null ? LANES_NOT_READ : null;
    if (live === null) throw new ProgrammeError('LANE_CAP', `${role} not assigned: this computer's controller settings file cannot be used, so how many pull request cycles may run at once is not known. See what is wrong with toolkit-controller-settings.cjs show --here, and fix or remove the file on the owner's word. Nothing was written.`);
    const full = gateStart.pastLaneCap({ docs: board.docs, issue, next, live, count, fresh: () => board.fresh().docs, liveDocs: (docs, cycles) => this.#tools.jobHeads(context).cyclesNow(docs, cycles, issue),
      keeps: (docs, facts) => (keeps && ruled ? state.laneClaims(parentDoc, docs, facts).filter(row => row.landing) : []) });
    const stale = board.unread && pullsUnread(board.unread);
    const own = full && step();
    if (!full || (stale && own !== null)) return stale;
    const { docs, board: facts, cycles, then, kept } = full, unread = `${full.unread}${stale ? ` ${stale}` : ''}`;
    if (then.length <= live) {
      const briefOf = (task, number) => state.landing(docs.get(task), facts).find(({ pr, aboard }) => [pr, aboard].includes(number))?.brief;
      throw new ProgrammeError('LANE_CAP', `${role} not assigned: ${cycles.length} of ${live} lanes ${cycles.length === 1 ? 'is' : 'are'} in use${cycles.length ? ` (${cycles.map(cycleText).join(', ')})` : ''}, and what is free is kept for finished work, which lands before new work starts: ${gateStart.keptText(kept, briefOf)}. Give it its next step first: ${this.#tools.findCommand()} says how it lands, and one that clashes with main or failed its checks takes a fix round (--for-pr <n>). One that waits only for the owner's OK keeps no lane. Only an order the owner recorded goes before it (--queue-skip <record>).${unread} Nothing was written.`);
    }
    const claims = state.laneClaims(parentDoc, docs, facts);
    const where = cloud ? ` (no controller settings are kept where this runs, as in the cloud sweep, so it uses Toolkit's default of ${live})` : '';
    throw new ProgrammeError('LANE_CAP', `${role} not assigned: the lane cap${where} comes first, and every lane is in use (${cycles.length} of ${live}${cycles.length ? `: ${cycles.map(cycleText).join(', ')}` : ''}). A lane is held only by work that moves, whichever task it is on: a plan, build, fix round or review at work, checks that run, or a landing under way; a pull request that waits holds none${gateStart.noLaneText({ role, then: full.then, idle: state.waitingCycles(parentDoc, docs, facts) })}${gateStart.unreadText(cycles, () => require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('refresh'))}${takeoverWork.unseenNote(context, docs, { deps, now: this.#tools.nowText(deps) })} Nothing running is stopped: wait for one of them to end or stop, or the owner raises the cap (toolkit governance, Live lanes).${gateStart.nextLaneText(claims, [own])}${fixRoundOf(state.jobsOf(gateStart.startedDoc(next, docs.get(issue))))}${unread} Nothing was written.`);
  }

  // Whether the landing of the pull requests `prs` may take a step that has its checks run again (a version, a merge train built,
  // joined, caught up or ejected from), for the repository at `root`: null when it may, { note } when that could not be read, or { refuse } at a full
  // cap where the landing holds no lane. It keeps an order and guards nothing, so in doubt the landing goes on; a merge never asks.
  landing(root, prs, deps = {}) {
    try {
      const context = this.#tools.openContext({ command: 'show', 'repo-root': root }, deps), { live, kept } = this.capOf(context);
      if (live === null) return { note: LANES_NOT_READ };
      if (!kept) return null;
      const parentDoc = this.#tools.readParent(context), board = this.board(context, parentDoc, deps).fresh();
      const count = docs => state.liveCycles(parentDoc, docs, board.at(docs));
      const note = board.unread && { note: pullsUnread(board.unread) };
      const free = docs => count(docs).length < live || state.landingHolds(parentDoc, docs, board.at(docs), prs);
      if (note || free(board.docs)) return note || null;
      const docs = this.#tools.jobHeads(context).cyclesNow(board.docs, count(board.docs), null);
      if (free(docs)) return null;
      const cycles = count(docs), named = `PR ${prs.map(number => `#${number}`).join(', ')}`;
      return { refuse: `every lane is in use (${cycles.length} of ${live}: ${cycles.map(cycleText).join(', ')}), and the landing of ${named} holds none, so this step, which has its checks run again, waits for one.${gateStart.nextLaneText(state.laneClaims(parentDoc, docs, board.at(docs)), prs)} Nothing running is stopped, and a merge that is approved needs no lane. Run this again when one ends. Nothing was changed.` };
    } catch (error) {
      if (!error.code) throw error;
      if (error.code === 'GITHUB_GOVERNANCE_OFF' && ['DISABLED', 'UNDECIDED'].includes(error.details?.governance)) return null;
      return { note: `Whether a lane is free could not be read (${error.code}), so this landing went on without it.` };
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
  // { prs } its finished pull requests. When its chats last wrote changes nothing of that, so no journal is read.
  wants(parentDoc, issue, doc, deps) {
    const own = { ...parentDoc, outcomes: parentDoc.outcomes.filter(outcome => outcome.issue === issue) }, docs = new Map([[issue, doc]]);
    const rows = state.laneClaims(own, docs, state.boardFacts(own, docs, { now: this.#tools.nowText(deps), journals: new Map([[issue, new Map([...state.jobsOf(doc).liveAssignments()].map(id => [id, null]))]]) }));
    return { more: rows.some(row => row.more), prs: rows.flatMap(row => row.landing?.prs ?? []).map(({ pr }) => pr) };
  }
}

module.exports = Object.freeze({ LaneLimit });
