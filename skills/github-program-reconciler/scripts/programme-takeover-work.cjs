'use strict';

// What a takeover inherits, read live from the evidence store: the gate chats the old controller left open
// (with the ones it assigned and never started), the build slots that are free, and the open tasks with no queue
// number or a shared one, read from the live task list so a sweep that did not run hides none. programme-takeover.cjs
// reports all three in its dry run and, read again after the claim, beside its claim line. They feed three of the nine
// steps (programme-takeover-steps.cjs); the takeover is done once every step is settled. Failures this prevents
// (seen 10 and 13 December 2026): gate chats left reporting to a chat nobody reads, launches nobody made,
// and free slots nobody filled.
//
// The cost is fixed however many tasks there are: the state folder in one snapshot, the live gates'
// checkpoint times in one batched read, the open pull requests, the signed-in account, and the open issues (one
// request per hundred). It writes nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('./programme-state.cjs');
const attentionCache = require('./programme-attention-cache.cjs');
const { GATE_COMPUTER_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
const { QueueNumberReader } = require('./programme-number.cjs');
const { dueText, problemText, startPicks } = require('./programme-queue-numbers.cjs');

const HOSTS = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'repo', 'contracts', 'controller-kernel', 'gate-hosts.json'), 'utf8')).hosts);
const hostOf = host => (host && Object.hasOwn(HOSTS, host) ? HOSTS[host] : null);
const newest = times => times.filter(time => Number.isFinite(Date.parse(time || ''))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) || null;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const refs = issues => issues.map(issue => `#${issue}`).join(', ');

// This computer, for a command that records or reads where a gate runs: { id, home, environment }. A cloud
// run, or one that brings its own GitHub (a test), has none unless it names one (`deps.here`).
function hereOf(context, deps = {}) {
  if (deps.here !== undefined) return deps.here;
  if (context.cloud || deps.originUrl) return { id: null, home: null, environment: {} };
  return { id: require('../../../repo/scripts/toolkit-computer-id.cjs').computerId(), home: os.homedir(), environment: process.env };
}

// The computer to record with a launch on `host`: { id, name? }, the name being the device name the owner
// gave this computer's controller settings. Null for a host that runs in the account, where the computer
// is not known, and until every Toolkit copy here reads the key.
function launchComputer(context, host, deps = {}) {
  if (hostOf(host)?.runs_on !== 'computer' || !readersReady(context.binding, GATE_COMPUTER_READERS_SINCE)) return null;
  const { id } = hereOf(context, deps);
  if (!id) return null;
  const name = context.settingsHome ? require('../../../repo/scripts/toolkit-controller-settings.cjs').deviceName({ ...context.settingsHome, repository: context.repository }) : null;
  return { id, ...(name ? { name } : {}) };
}

// Where the free lanes go, in pick order (state.freeLanePick, INT-TK1808-9, -10): [{ issue, pr, more, owed }], pr
// the task's own open pull request or null, `more` true for a task with live work, whose lane is for another
// conflict-free slice beside its running one. `owed` marks a task a start skipped with no chat to open, which goes
// first; the queue number orders the rest, and no lane goes back to a home. One
// per build slot (landing-route.cjs OPEN_PR_CAP), within the size the turn-end check's cache keeps
// (programme-attention-cache.cjs LANE_PICKS; programme.cjs laneFacts). `unreadable` tasks are never picked: nothing
// says whether one is at work.
function lanePicks(parent, docs, board, unreadable = []) {
  const { OPEN_PR_CAP: slots } = require('./landing-route.cjs');
  const picks = [];
  const skip = new Set(unreadable);
  for (let row = state.lanePickRow(parent, docs, board, { skip }); row && picks.length < slots; row = state.lanePickRow(parent, docs, board, { skip })) {
    const next = row.outcome.issue;
    skip.add(next);
    const pr = docs.get(next)?.pr;
    picks.push({ issue: next, pr: pr?.state === 'OPEN' && Number.isSafeInteger(pr.number) ? pr.number : null, more: row.more, ...(row.owed ? { owed: true } : {}) });
  }
  return picks;
}

// One gate chat the old controller left, and what the new one does about it (`route`):
//   answer    its return is in, or it waits on the owner: the records say so, so nothing is asked
//   launch    no chat is on it (no launch recorded, or its chat recorded closed): start it now
//   message   reachable here (this computer, or a host in the account): message it, take it over
//   ask       on another computer, or nothing says where: the owner says whether it still runs
//   archive   finished, and reachable here: archive it and record the close
//   leave     finished, and not reachable here: archive it where it runs
const ANSWERED = new Map([['SUBMITTED', 'its return is in'], ['WAITING_OWNER', 'waits on the owner']]);
class OpenGate {
  // `slice` is the task's named job the gate is on, or null for a task with none (programme-jobs.cjs).
  // `fresh` marks a plan or build that goes on with no open pull request of its job.
  constructor({ issue, slice = null, role, assignment, kind, state: gateState, host, session = null, place, computer, seen, fresh = false }) {
    Object.assign(this, { issue, slice, role, assignment, kind, state: gateState, host, session, place, computer, seen });
    this.reachable = place === 'here' || place === 'account';
    this.route = ANSWERED.has(gateState) ? 'answer' : kind === 'finished' ? (this.reachable ? 'archive' : 'leave') : place === null || place === 'closed' ? 'launch' : this.reachable ? 'message' : 'ask';
    // A new plan or build assigned and never started: it starts last, after every step of the takeover.
    this.last = this.route === 'launch' && place === null && fresh;
    Object.freeze(this);
  }

  // Where it runs, in words. The computer's name or id is for the controller, never for a public line.
  where() {
    const on = { here: 'this computer', account: 'your account', elsewhere: `the computer ${this.computer}`, unknown: this.computer ? `the computer ${this.computer}` : 'a computer no record names' }[this.place];
    return this.host ? `${this.host} on ${on}` : on || null;
  }

  // A few words for the public done line: no computer, no session.
  brief() {
    const words = { answer: ANSWERED.get(this.state), launch: this.place === 'closed' ? 'its chat is closed' : 'never started', message: 'message it', ask: 'not reachable here', archive: 'finished, archive it', leave: 'finished, not reachable here' }[this.route];
    return `#${this.issue} ${this.assignment} (${words})`;
  }

  line() {
    const status = this.kind === 'live' ? this.state : this.kind === 'kept' ? 'kept for fix rounds' : 'finished';
    return `#${this.issue} ${this.role} ${this.assignment}: ${status}, ${this.route === 'answer' ? ANSWERED.get(this.state) : this.route !== 'launch' ? this.where() : this.place === 'closed' ? 'its chat is recorded closed' : 'assigned, never started'}${this.seen ? `, last seen ${this.seen}` : ''}`;
  }

  // What to do about it, once the claim stands: private, like the session it names. `commands` is
  // takeoverCommands' answer; `seen` whether every Toolkit copy here reads a gate marked seen.
  step(controller, commands, seen) {
    const chat = this.session ? ` (session ${this.session})` : '';
    const record = flag => commands.write(`gate-session --issue ${this.issue} --assignment ${this.assignment} ${flag}`);
    const message = `message it${chat} that ${controller} is now its controller and that it detaches itself from the old controller's chat`;
    return { answer: `act on it: run ${commands.read(`show --issue ${this.issue} --include-private`)}${this.reachable ? `; then ${message}` : ''}`,
      // A closed entry takes no new launch, so its gate starts again under an assignment of its own.
      launch: this.place === 'closed' ? `start it again under a new assignment: run ${commands.write(`assign --issue ${this.issue}${this.slice === null ? '' : ` --slice ${this.slice}`} --role ${this.role} --assignment <new id> --supersede --reason "its chat was closed before the takeover"`)}`
        : `start it now with this same assignment, then run ${record('--host <host> --host-session <id>')}`,
      message: `${message}${this.kind === 'live' && seen ? `; once it answers, run ${record('--seen')}` : ''}`,
      ask: 'do what the owner answers: leave it, or replace it',
      archive: `archive its chat${chat}, then run ${record('--closed')}`,
      leave: `archive its chat${chat} where it runs, then run ${record('--closed')}` }[this.route];
  }

  // The report: every field but the session, which only the owed lines after the claim name.
  toJSON() { return { issue: this.issue, ...(this.slice === null ? {} : { slice: this.slice }), role: this.role, assignment: this.assignment, kind: this.kind, state: this.state, host: this.host, place: this.place, computer: this.computer, seen: this.seen, route: this.route }; }
}

class TakeoverWork {
  // `here` is hereOf's answer; `records` this computer's own gate session records (readGateSessions), which
  // say what was launched from here when a document names no computer. `lanes` is the live-lane setting.
  constructor({ store, transport, repository, binding, now, here = { id: null }, records = [] }) {
    Object.assign(this, { store, transport, repository, binding, now, here, records: records || [] });
  }

  // { gates, slots, unreadable } as the records stand now; `unread` holds the reason for each of the two
  // that could not be read, else null, and `unreadable` the tasks whose document could not. A read that
  // fails never stops a takeover, and never reads as "none" or "free": it is said, and the controller reads it again.
  read(parent, { lanes = null } = {}) {
    // `numbers`: the live open tasks with no queue number or a shared one (numberProblems), null when there are none.
    // `merges`: the tasks whose merge is due ({ issue, pr }), which no build slot names; null when they were not read.
    // `rows`: the open rows with no check on record, as lines, from the parent document alone (programme-row-checks.cjs).
    const work = { unread: { gates: null, slots: null, numbers: null }, unreadable: [], gates: [], slots: null, numbers: null, merges: null,
      rows: require('./programme-row-checks.cjs').takeoverLines(parent, this.binding, require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('row-write')) };
    try { work.numbers = new QueueNumberReader(this).read(parent).problems; }
    catch (error) { if (!error.code) throw error; work.unread.numbers = error.code; }
    const reader = new state.BoardFactsReader({ store: this.store, now: this.now });
    let docs;
    let board;
    try {
      const snapshot = this.store.readSnapshot();
      const children = require('./programme-handover.cjs').readChildren(parent.outcomes, issue => this.store.snapshotDoc(snapshot, 'child', issue).doc);
      docs = children.docs;
      work.unreadable = children.unreadable.map(entry => entry.issue);
      board = reader.facts(parent, docs);
    } catch (error) {
      if (!error.code) throw error;
      return { ...work, unread: { ...work.unread, gates: error.code, slots: error.code } };
    }
    work.gates = this.openGates(parent, docs, reader.times);
    work.merges = state.laneChores(parent, docs, board, { limit: Infinity }).items.filter(chore => chore.kind === 'merge').map(({ issue }) => ({ issue, pr: docs.get(issue)?.pr?.number ?? null }));
    try { work.slots = this.slots(parent, docs, board, lanes, work.unreadable); }
    catch (error) { if (!error.code) throw error; work.unread.slots = error.code; }
    return work;
  }

  // ---- the gate chats ------------------------------------------------------------------------

  // `times` holds the newest checkpoint of each live assignment (BoardFactsReader).
  openGates(parent, docs, times) {
    const sessions = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);
    const names = new Map([...docs.values()].flatMap(sessions).filter(entry => entry.computer?.name).map(entry => [entry.computer.id, entry.computer.name]));
    const rows = [];
    for (const [outcome, task, name, doc] of parent.outcomes.flatMap(outcome => state.jobsOf(docs.get(outcome.issue)).views().map(job => [outcome, docs.get(outcome.issue), job.name, job.doc]))) {
      if (!doc) continue;
      const slice = state.jobsOf(task).named ? name : null;
      const isNew = (role, assignment) => role === 'G0' || (role === 'G1' && !state.jobsOf(task).goesOnWith(assignment));
      const gate = doc.gate || {};
      const live = !state.isFinished(outcome, doc) && state.LIVE_GATE_STATES.includes(gate.state) ? gate.assignment?.id || null : null;
      // A chat with one assignment due has no live work, so its every other one is finished too, not kept.
      const due = new Set(state.closeDueOf(task).map(item => item.entry.session || item.entry));
      const open = sessions(doc).filter(entry => !entry.closed_at);
      const add = (entry, kind, journal = null) => rows.push(new OpenGate({ issue: outcome.issue, slice, role: entry.role, assignment: entry.assignment, kind, state: kind === 'live' ? gate.state : null,
        host: entry.host || null, session: entry.session || null, ...this.place(outcome.issue, entry, names, Boolean(journal) || gate.state !== 'ASSIGNED'), seen: newest([entry.seen_at, journal, ...(entry.host ? [entry.at] : [])]), fresh: isNew(entry.role, entry.assignment) }));
      for (const entry of open) {
        if (entry.assignment === live) add(entry, 'live', times.get(`${outcome.issue}:${live}`));
        // A run that ended with its process, or an old assignment no launch was recorded for, has no chat.
        else if (entry.host && !hostOf(entry.host)?.ends_with_run) add(entry, due.has(entry.session || entry) ? 'finished' : 'kept');
      }
      // A live gate with no open entry: one an older Toolkit issued, or whose chat was closed while it ran.
      // Nothing says whether the first was ever started, so it is never called unstarted.
      if (live && ['ASSIGNED', 'ACTIVE'].includes(gate.state) && !open.some(entry => entry.assignment === live)) {
        const journal = times.get(`${outcome.issue}:${live}`) || null;
        const place = sessions(doc).some(entry => entry.assignment === live) ? 'closed' : 'unknown';
        rows.push(new OpenGate({ issue: outcome.issue, slice, role: gate.role, assignment: live, kind: 'live', state: gate.state, host: null, place, computer: null, seen: journal }));
      }
    }
    return rows.sort((a, b) => a.issue - b.issue);
  }

  // { place, computer }: 'here', 'account', 'elsewhere', 'unknown', or null for a gate never started.
  place(issue, entry, names, started) {
    if (!entry.host) return { place: started ? 'unknown' : null, computer: null };
    if (hostOf(entry.host)?.runs_on === 'account') return { place: 'account', computer: null };
    const named = entry.computer ? names.get(entry.computer.id) || entry.computer.id : null;
    if (named && this.here.id) return entry.computer.id === this.here.id ? { place: 'here', computer: null } : { place: 'elsewhere', computer: named };
    const own = this.records.some(record => record.issue === issue && record.assignment === entry.assignment && record.host === entry.host && !record.closed);
    return own ? { place: 'here', computer: null } : { place: 'unknown', computer: named };
  }

  // ---- the build slots -----------------------------------------------------------------------

  // The open task work against the cap, as `assign` counts it (buildLoad), and what to start in the free
  // slots. A task whose own open pull request is not a draft is named to land, never to start. A task whose
  // document could not be read may be building, so it counts as in use, in slots and lanes alike.
  slots(parent, docs, board, lanes, unreadable) {
    const { OPEN_PR_CAP: cap } = require('./landing-route.cjs');
    const { recordedOn } = require('./own-account.cjs');
    const reader = new state.ProgrammeGraphReader({ transport: this.transport, repository: this.repository });
    const open = reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN');
    const { builds } = state.buildTasks(docs);
    const account = reader.ownAccount();
    const load = state.buildLoad({ open, builds, blocked: state.blockedTasks(parent, docs), repository: this.repository, account });
    const inUse = load.count + unreadable.length;
    const free = Math.max(0, cap - inUse);
    const lanesUsed = state.lanesInUse(parent, docs, board) + unreadable.length;
    const lanesFree = Number.isInteger(lanes) ? Math.max(0, lanes - lanesUsed) : null;
    // A task's own pull request: the one its record tracks, or one that claims the task and no pass has
    // recorded yet. Another account's pull request claims none (own-account.cjs).
    const ready = new Set(open.filter(pr => !pr.draft).map(pr => pr.number));
    const claims = state.referencedIssues(open, { repository: this.repository, account, recorded: recordedOn(issue => docs.get(issue)) });
    // A task with live work keeps its place for another conflict-free slice; its own pull request is its running cycle, never one to land first.
    const picks = lanePicks(parent, docs, board, unreadable).map(({ issue, pr, more }) => ({ issue, more, pr: more ? null : [pr, ...(claims.get(issue) || [])].find(number => ready.has(number)) || null }));
    const chosen = startPicks(picks.filter(pick => !pick.pr), { lanesFree: lanesFree ?? Infinity, limit: free });
    return { cap, in_use: inUse, waits: load.waits, unreadable, account_unread: !account.known, free, lanes_free: lanesFree, start: chosen.map(pick => pick.issue), more: chosen.filter(pick => pick.more).map(pick => pick.issue),
      land: picks.filter(pick => pick.pr).slice(0, cap).map(({ issue, pr }) => ({ issue, pr })) };
  }
}

// The slots in one line for the report and the done line.
function slotsLine({ slots, unread }) {
  if (!slots) return `build slots: not read (${unread.slots})`;
  const notes = [...(slots.unreadable.length ? [`${refs(slots.unreadable)} not read, counted as in use`] : []), ...(slots.account_unread ? ['your GitHub login was not read, so every open pull request counts'] : [])];
  const used = `build slots: ${slots.in_use} of ${slots.cap} in use${notes.length ? ` (${notes.join('; ')})` : ''}${require('./landing-route.cjs').waitsNote(slots)}`;
  if (!slots.free) return used;
  const short = slots.lanes_free !== null && slots.lanes_free < slots.free ? ` (${plural(slots.lanes_free, 'live lane')} free)` : '';
  return `${used}, ${slots.free} free${short}: ${slots.start.length ? `${fillText(slots)} can start once every step of the takeover is settled` : 'no task with a queue number can start'}`;
}

// The starts in queue order, each run of tasks with live work marked once as lanes for another conflict-free slice
// beside their running ones (INT-TK1808-9): "#a, #b (each at work: another conflict-free slice beside its running one,
// as many as it has), then #c, #d". With no task at work it is the plain list "#c, #d".
function fillText({ start, more = [] }) {
  const runs = [];
  for (const issue of start) {
    const atWork = more.includes(issue);
    if (runs.at(-1)?.atWork === atWork) runs.at(-1).issues.push(issue);
    else runs.push({ atWork, issues: [issue] });
  }
  return runs.map(({ atWork, issues }) => `${refs(issues)}${atWork ? ` (${issues.length === 1 ? 'at work' : 'each at work'}: another conflict-free slice beside its running one, as many as it has)` : ''}`).join(', then ');
}

// The open gate chats in one line for the done line: "none" only when every document was read.
function gatesLine({ gates, unread, unreadable }) {
  if (unread.gates) return `open gate chats: not read (${unread.gates})`;
  return `open gate chats: ${[...unreadable.map(issue => `#${issue} (not read)`), ...gates.map(gate => gate.brief())].join(', ') || 'none'}`;
}

// The queue numbers in one line for the report and the done line.
function numbersLine({ numbers, unread }) {
  if (unread.numbers) return `queue numbers: not read (${unread.numbers})`;
  return `queue numbers: ${numbers ? problemText(numbers) : 'every open task has its own'}`;
}

// The pull requests ready to merge: every task whose merge is due, then those a free slot found open and ready.
function readyMerges({ merges, slots }) {
  const due = (merges || []).map(entry => ({ ...entry, due: true }));
  return [...due, ...(slots?.land || []).filter(pick => !due.some(entry => entry.issue === pick.issue)).map(pick => ({ ...pick, due: false }))];
}
const mergeLine = ({ issue, pr, due }) => `#${issue}: ${due ? `its merge${pr ? ` of PR #${pr}` : ''} is due: give it its landing step or its named wait.` : `its PR #${pr} is open: land it or give it its next gate before a new build.`}`;

// The new plans and builds, which start only after the takeover's last step: those assigned and never started, then the
// free slots' next tasks.
function lastLine(gates, slots, commands) {
  const parts = [...gates.map(gate => `#${gate.issue} ${gate.role} ${gate.assignment}, assigned and never started: start it with this same assignment, then run ${commands.write(`gate-session --issue ${gate.issue} --assignment ${gate.assignment} --host <host> --host-session <id>`)}`),
    ...(slots?.start.length ? [`start ${fillText(slots)}: ${plural(slots.free, 'build slot')} free`] : [])];
  return parts.length ? [`Last, once every step is settled: ${parts.join('; ')}.`] : [];
}

// The steps of a takeover (programme-takeover-steps.cjs) whose work this read shows to be none: never one it could not read.
function emptySteps(work) {
  const read = !work.unread.gates && !work.unreadable.length;
  return [...(read && !work.gates.some(gate => !gate.last) ? ['gates'] : []), ...(read && !work.unread.slots && work.merges && !readyMerges(work).length ? ['land'] : [])];
}

// What the records say is owed as soon as the claim stands, one line each, in the order of the takeover's steps; `table`
// holds the governance table's rows for the controller. A takeover's dry run lists nothing once the claim stands, so what
// was not read names the commands that still show it.
function owedLines(work, { controller, commands, seen, table = [] }) {
  const last = work.gates.filter(gate => gate.last);
  return [...(work.unread.numbers ? [`The live task list was not read (${work.unread.numbers}), so the queue numbers stay open until it shows every open task with its own: run ${commands.read('number --check')}`] : []),
    ...(work.numbers ? [`Every open task needs its own queue number: ${dueText(work.numbers, commands.write)}`] : []),
    ...(work.unread.gates ? [`The old controller's open gates were not read (${work.unread.gates}): before any new start, run ${commands.read('status --open')}, and for each task with a gate ${commands.read('show --issue <n> --include-private')}`] : []),
    ...work.unreadable.map(issue => `#${issue}: its task document could not be read, so its gate is not listed and nothing is started on it: run ${commands.read(`show --issue ${issue} --include-private`)}`),
    ...work.gates.filter(gate => !gate.last).map(gate => `${gate.line()}: ${gate.step(controller, commands, seen)}`),
    ...table.map(line => `Governance table, ${line}`),
    ...(work.merges ? [] : [`The ready merges were not read: run ${commands.read('show --parent --queue')}`]),
    ...readyMerges(work).map(mergeLine),
    ...(work.unread.slots ? [`The free build slots were not read (${work.unread.slots}): take the next tasks from ${commands.read('show --parent --queue')} once every step is settled (assign refuses a build past the cap)`] : []),
    ...lastLine(last, work.slots, commands)];
}

// The builder chats at work on this computer that no gate record names (toolkit-gate-chats.cjs unrecorded),
// such as a second builder on one task started without a slice of its own (assign --slice). The lane count cannot see them, so it is
// said beside the count and never added to it. [] where this run reads no user-state folder.
function unseenChats(context, docs, { deps, now }) {
  if (context.cloud || deps.rehearsal || (deps.originUrl && !deps.userStateDir)) return [];
  const recorded = new Set([...docs.values()].flatMap(doc => (doc?.private?.gate_sessions || []).filter(entry => entry.session).map(entry => attentionCache.gateSessionHash(entry.session))));
  try {
    const { GateChats } = require('../../../repo/scripts/toolkit-gate-chats.cjs');
    return new GateChats({ directory: deps.userStateDir || require('../../../repo/scripts/toolkit-user-state.cjs').userStateDirectory(), now: () => Date.parse(now) })
      .unrecorded({ repository: context.repository, recorded }).map(record => record.tie.branch);
  } catch { return null; }
}
function unseenNote(context, docs, options) {
  const branches = unseenChats(context, docs, options);
  if (branches === null) return ' This computer\'s gate chat records could not be read, so a chat with no gate record may be working uncounted.';
  return branches.length ? ` Not counted, because no gate record names ${branches.length === 1 ? 'it' : 'them'}: ${branches.length} builder ${branches.length === 1 ? 'chat' : 'chats'} on this computer (${branches.join(', ')}).` : '';
}

module.exports = Object.freeze({ HOSTS, OpenGate, TakeoverWork, gatesLine, hereOf, lanePicks, launchComputer, emptySteps, numbersLine, owedLines, slotsLine, unseenNote });
