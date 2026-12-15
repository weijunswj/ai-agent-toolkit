'use strict';

// What a takeover inherits, read live from the evidence store: the gate chats the old controller left open
// (with the ones it assigned and never started), and the build slots that are free. programme-takeover.cjs
// reports both in its dry run and, read again after the claim, in its done line. Failures this prevents
// (seen 10 and 13 December 2026): gate chats left reporting to a chat nobody reads, launches nobody made,
// and free slots nobody filled.
//
// The cost is fixed however many tasks there are: the state folder in one snapshot, the live gates'
// checkpoint times in one batched read, the open pull requests, and the signed-in account. It writes nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('./programme-state.cjs');
const attentionCache = require('./programme-attention-cache.cjs');
const { GATE_COMPUTER_READERS_SINCE, readersReady } = require('./programme-readers.cjs');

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

// The tasks free lanes take next, in pick order, at most `limit`: [{ issue, pr }], pr the task's own open
// pull request or null. Shared with the turn-end check's cache (programme.cjs laneFacts).
function lanePicks(parent, docs, board, limit) {
  const picks = [];
  const skip = new Set();
  for (let next = state.freeLanePick(parent, docs, board); next !== null && picks.length < limit; next = state.freeLanePick(parent, docs, board, { skip })) {
    skip.add(next);
    const pr = docs.get(next)?.pr;
    picks.push({ issue: next, pr: pr?.state === 'OPEN' && Number.isSafeInteger(pr.number) ? pr.number : null });
  }
  return picks;
}

// One gate chat the old controller left, and what the new one does about it (`route`):
//   launch    assigned, no launch recorded and no checkpoint: start it now, with the same assignment
//   message   reachable here (this computer, or a host in the account): message it, take it over
//   ask       on another computer, or nothing says where: the owner says whether it still runs
//   archive   finished, and reachable here: archive it and record the close
//   leave     finished, on another computer: archive it there
class OpenGate {
  constructor({ issue, role, assignment, kind, state: gateState, host, session = null, place, computer, seen }) {
    Object.assign(this, { issue, role, assignment, kind, state: gateState, host, session, place, computer, seen });
    const reachable = place === 'here' || place === 'account';
    this.route = kind === 'finished' ? (reachable ? 'archive' : 'leave') : place === null ? 'launch' : reachable ? 'message' : 'ask';
    Object.freeze(this);
  }

  // Where it runs, in words. The computer's name or id is for the controller, never for a public line.
  where() {
    const on = { here: 'this computer', account: 'your account', elsewhere: `the computer ${this.computer}`, unknown: this.computer ? `the computer ${this.computer}` : 'a computer no record names' }[this.place];
    return this.host ? `${this.host} on ${on}` : on || null;
  }

  // A few words for the public done line: no computer, no session.
  brief() {
    const words = { launch: 'never started', message: 'message it', ask: 'not reachable here', archive: 'finished, archive it', leave: 'finished, on another computer' }[this.route];
    return `#${this.issue} ${this.assignment} (${words})`;
  }

  line() {
    const status = this.kind === 'live' ? this.state : this.kind === 'kept' ? 'kept for fix rounds' : 'finished';
    return `#${this.issue} ${this.role} ${this.assignment}: ${status}, ${this.route === 'launch' ? 'assigned, never started' : this.where()}${this.seen ? `, last seen ${this.seen}` : ''}`;
  }

  // What to do about it, once the claim stands: private, like the session it names.
  step(controller) {
    const chat = this.session ? ` (session ${this.session})` : '';
    const record = flag => `gate-session --issue ${this.issue} --assignment ${this.assignment} ${flag}`;
    return { launch: `start it now with this same assignment, then ${record('--host <host> --host-session <id>')}`,
      message: `message it${chat} that ${controller} is now its controller and that it detaches itself from the old controller's chat${this.kind === 'live' ? `; once it answers, ${record('--seen')}` : ''}`,
      ask: 'do what the owner answers: leave it, or replace it',
      archive: `archive its chat${chat}, then ${record('--closed')}`,
      leave: `archive its chat${chat} on that computer, then ${record('--closed')}` }[this.route];
  }

  // The report: every field but the session, which only the owed lines after the claim name.
  toJSON() { return { issue: this.issue, role: this.role, assignment: this.assignment, kind: this.kind, state: this.state, host: this.host, place: this.place, computer: this.computer, seen: this.seen, route: this.route }; }
}

class TakeoverWork {
  // `here` is hereOf's answer; `records` this computer's own gate session records (readGateSessions), which
  // say what was launched from here when a document names no computer. `lanes` is the live-lane setting.
  constructor({ store, transport, repository, now, here = { id: null }, records = [] }) {
    Object.assign(this, { store, transport, repository, now, here, records: records || [] });
  }

  // { gates, slots, unreadable } as the records stand now, or { unread } with the reason. A read that fails
  // never stops a takeover: it is said, and the controller reads it again.
  read(parent, { lanes = null } = {}) {
    try {
      const snapshot = this.store.readSnapshot();
      const { docs, unreadable } = require('./programme-handover.cjs').readChildren(parent.outcomes, issue => this.store.snapshotDoc(snapshot, 'child', issue).doc);
      const reader = new state.BoardFactsReader({ store: this.store, now: this.now });
      const board = reader.facts(parent, docs);
      return { unread: null, unreadable: unreadable.map(entry => entry.issue), gates: this.openGates(parent, docs, reader.times), slots: this.slots(parent, docs, board, lanes) };
    } catch (error) {
      if (!error.code) throw error;
      return { unread: error.code, unreadable: [], gates: [], slots: null };
    }
  }

  // ---- the gate chats ------------------------------------------------------------------------

  // `times` holds the newest checkpoint of each live assignment (BoardFactsReader).
  openGates(parent, docs, times) {
    const sessions = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);
    const names = new Map([...docs.values()].flatMap(sessions).filter(entry => entry.computer?.name).map(entry => [entry.computer.id, entry.computer.name]));
    const rows = [];
    for (const outcome of parent.outcomes) {
      const doc = docs.get(outcome.issue);
      if (!doc) continue;
      const gate = doc.gate || {};
      const live = !state.isFinished(outcome, doc) && state.LIVE_GATE_STATES.includes(gate.state) ? gate.assignment?.id || null : null;
      const due = new Set(state.closeDueOf(doc).map(item => item.entry));
      const open = sessions(doc).filter(entry => !entry.closed_at);
      const add = (entry, kind, journal = null) => rows.push(new OpenGate({ issue: outcome.issue, role: entry.role, assignment: entry.assignment, kind, state: kind === 'live' ? gate.state : null,
        host: entry.host || null, session: entry.session || null, ...this.place(outcome.issue, entry, names, Boolean(journal) || gate.state !== 'ASSIGNED'), seen: newest([entry.seen_at, journal, ...(entry.host ? [entry.at] : [])]) }));
      for (const entry of open) {
        if (entry.assignment === live) add(entry, 'live', times.get(`${outcome.issue}:${live}`));
        // A run that ended with its process, or an old assignment no launch was recorded for, has no chat.
        else if (entry.host && !hostOf(entry.host)?.ends_with_run) add(entry, due.has(entry) ? 'finished' : 'kept');
      }
      // A live gate with no open entry: one an older Toolkit issued, or whose chat was closed while it ran.
      if (live && ['ASSIGNED', 'ACTIVE'].includes(gate.state) && !open.some(entry => entry.assignment === live)) add({ assignment: live, role: gate.role }, 'live', times.get(`${outcome.issue}:${live}`));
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
  // slots. A task whose own open pull request is not a draft is named to land, never to start.
  slots(parent, docs, board, lanes) {
    const { OPEN_PR_CAP: cap } = require('./landing-route.cjs');
    const reader = new state.ProgrammeGraphReader({ transport: this.transport, repository: this.repository });
    const open = reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN');
    const { builds } = state.buildTasks(docs);
    const load = state.buildLoad({ open, builds, repository: this.repository, account: reader.ownAccount() });
    const free = Math.max(0, cap - load.count);
    const lanesUsed = state.lanesInUse(parent, docs, board);
    const lanesFree = Number.isInteger(lanes) ? Math.max(0, lanes - lanesUsed) : null;
    // A task's own pull request: the one its record tracks, or one that claims the task and no pass has recorded yet.
    const ready = new Set(open.filter(pr => !pr.draft).map(pr => pr.number));
    const claims = state.referencedIssues(open, { repository: this.repository });
    const picks = lanePicks(parent, docs, board, cap).map(({ issue, pr }) => ({ issue, pr: [pr, ...(claims.get(issue) || [])].find(number => ready.has(number)) || null }));
    const start = picks.filter(pick => !pick.pr).slice(0, lanesFree === null ? free : Math.min(free, lanesFree)).map(pick => pick.issue);
    return { cap, in_use: load.count, free, lanes_free: lanesFree, start, land: picks.filter(pick => pick.pr) };
  }
}

// The slots in one line for the report and the done line.
function slotsLine(slots) {
  const used = `build slots: ${slots.in_use} of ${slots.cap} in use`;
  if (!slots.free) return used;
  const short = slots.lanes_free !== null && slots.lanes_free < slots.free ? ` (${plural(slots.lanes_free, 'live lane')} free)` : '';
  return `${used}, ${slots.free} free${short}: ${slots.start.length ? `start ${refs(slots.start)} now` : 'the pick order names no task to start'}`;
}

// The open gate chats in one line for the done line.
function gatesLine(gates) { return `open gate chats: ${gates.length ? gates.map(gate => gate.brief()).join(', ') : 'none'}`; }

// What the records say is owed as soon as the claim stands, one line each.
function owedLines(work, controller) {
  if (work.unread) return [`The old controller's open gates and the free build slots were not read (${work.unread}): run takeover as a dry run again, or read \`attention\`, before anything else.`];
  return [...work.unreadable.map(issue => `#${issue}: its task document could not be read, so its gate is not listed: read \`show --issue ${issue}\`.`),
    ...work.gates.map(gate => `${gate.line()}: ${gate.step(controller)}.`),
    ...(work.slots ? work.slots.land.map(pick => `#${pick.issue}: its PR #${pick.pr} is open: land it or give it its next gate before a new build.`) : []),
    ...(work.slots?.start.length ? [`Start ${refs(work.slots.start)} now: ${plural(work.slots.free, 'build slot')} free, and a free slot never waits for an owner message.`] : [])];
}

module.exports = Object.freeze({ HOSTS, OpenGate, TakeoverWork, gatesLine, hereOf, lanePicks, launchComputer, owedLines, slotsLine });
