'use strict';

// A gate start records its own session (#2366 row 4, INT-TK421-1765). The failure it prevents: every start needed a
// `gate-session` command by hand afterwards, about a minute each on a busy computer, and the turn-end check stopped the
// controller until all were done.
//
// Two sides each know one half, and each leaves it on this computer (StartNotes), so the later one can put them together:
// - The start (the host's launch hook) knows the assignment id and the session the app returned.
// - The assign or reopen (programme.cjs) knows the task, and proves that this chat is the controller.
// Start first, the usual order: the assign puts the session in the entry it writes anyway, so the record costs no write.
// Assign first: the hook starts one `gate-session` in the background, under the name that assign was accepted with, and
// never waits for it. A refused start leaves nothing, and the one that goes through later is an ordinary start. A chat given
// a second assignment by message has no start: its assign names the chat (--host <host> --host-session <id>).
//
// Only the controller's own starts count: a start and an assign belong together when the same desktop chat made both, and the
// assign was accepted. What is not certain is never written, and is said: two starts of one assignment id, a session recorded
// for another assignment already, a start by another chat, a note that cannot be read. The turn-end check goes by this
// computer's gate session records alone, so whatever was not recorded stays on its list with the command that records it.
//
// Each host's adapter knows its own app's chats: `repo/scripts/toolkit-<host>-gate-starts.cjs`, found by that name, gives
// `HOST` (the gate session's host), `SESSION` (the form of its session ids), `selfOf(environment)` (this chat's own id),
// `startedSession(input)` (the one session a start's result names) and `archivedIn(environment, deps)`. A start is kept under the
// repository its chat opens in, which its hook names. On a
// host with no adapter nothing is looked up, and `gate-session` records the start by hand.
//
// The notes hold the started session's id, since it is what the record needs, and the chat that started it as a hash only.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const cache = require('./programme-attention-cache.cjs');
const quotedPath = at => { try { return require('../../../repo/scripts/toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const PROGRAMME = path.join(__dirname, 'programme.cjs');
const REPO_SCRIPTS = path.join(__dirname, '..', '..', '..', 'repo', 'scripts');
const ADAPTER = /^toolkit-[a-z]+-gate-starts\.cjs$/;
const SCHEMA = 'toolkit.programme-gate-start.v1';
// How long a background write counts as under way while its process runs; past it the turn-end check lists the start.
const WRITE_MS = 5 * 60 * 1000;

const key = text => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
let adapters = null;
const hosts = () => (adapters ||= new Map(fs.readdirSync(REPO_SCRIPTS).filter(name => ADAPTER.test(name)).map(name => { const adapter = require(path.join(REPO_SCRIPTS, name)); return [adapter.HOST, adapter]; })));
// The app this chat runs in, as { host, chat, adapter }, or null where no adapter knows it.
function hereOf(environment) {
  for (const [host, adapter] of hosts()) if (adapter.SESSION.test(String(adapter.selfOf(environment) || ''))) return { host, chat: adapter.selfOf(environment), adapter };
  return null;
}
// `root`: the checkout to run it for, where that is not the reader's own.
const recordArgs = ({ issue, assignment, host, session, root = null, replace = false }) => `gate-session --issue ${issue} --assignment ${assignment} --host ${host} --host-session ${session}${replace ? ' --replace --reason <why>' : ''}${root ? ` --repo-root ${quotedPath(root)}` : ''}`;

function writeWhole(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

// The notes of one repository's gate starts on this computer, one file each, so two commands at once never write one
// file: a `start` per started session, one `given` per assignment, a `write` per background write. Each is
// { schema, kind, assignment, at, ... } and goes with the first write a month later.
class StartNotes {
  #folder;
  #now;
  constructor(repository, deps = {}) {
    const file = cache.cacheFile(repository, deps);
    this.#folder = file ? file.replace(/\.json$/, '.starts') : null;
    this.#now = deps.now || (() => new Date().toISOString());
  }

  #put(kind, assignment, part, fields) {
    if (!this.#folder) throw new Error('this repository has no folder on this computer');
    const at = this.#now();
    writeWhole(path.join(this.#folder, `${key(assignment)}.${kind}.${key(part)}.json`), { schema: SCHEMA, kind, assignment, ...fields, at });
    for (const name of fs.readdirSync(this.#folder)) {
      const file = path.join(this.#folder, name);
      try { if (Date.parse(JSON.parse(fs.readFileSync(file, 'utf8')).at) < Date.parse(at) - cache.GATE_KEEP_MS) fs.rmSync(file); } catch { /* not whole, or gone already */ }
    }
  }
  started({ assignment, host, session, by }) { this.#put('start', assignment, session, { host, session, by: cache.gateSessionHash(by) }); }
  given({ assignment, issue, by, writer, root }) { this.#put('given', assignment, 'given', { issue, by: cache.gateSessionHash(by), writer, root }); }
  writing({ assignment, host, session, pid }) { this.#put('write', assignment, session, { host, session, pid }); }

  // Every note of one kind for an assignment; throws where one cannot be read, so it never counts as none.
  of(kind, assignment) {
    let names;
    try { names = this.#folder ? fs.readdirSync(this.#folder) : []; } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.filter(name => name.startsWith(`${key(assignment)}.${kind}.`) && name.endsWith('.json')).map(name => {
      let note = null;
      try { note = JSON.parse(fs.readFileSync(path.join(this.#folder, name), 'utf8')); } catch { /* refused below */ }
      if (note?.schema !== SCHEMA || note.kind !== kind || note.assignment !== assignment || (kind !== 'given' && !hosts().get(note.host)?.SESSION.test(String(note.session)))) throw new Error('a note of its start or assign on this computer could not be read');
      return note;
    });
  }
}

// The one session chat `by` started for `assignment`, to record on task `issue`: { session }, { why } for a start that is not
// certain, or null where that chat started none, or only ones archived since (a parked chat put away; its task gets a fresh
// one). `recorded` is this computer's gate session records, `archived(session)` whether the app shows it as archived.
function ownStart(notes, { assignment, issue, by, recorded, archived }) {
  let starts;
  try { starts = notes.of('start', assignment); } catch (error) { return { why: error.message }; }
  const mine = starts.filter(note => note.by === cache.gateSessionHash(by) && !archived(note.session));
  if (!mine.length) return null;
  if (mine.length > 1) return { why: `this chat started ${mine.length} sessions for ${assignment} (${mine.map(note => note.session).join(', ')}), so which one has it is yours to say` };
  const [{ session }] = mine;
  if (!Array.isArray(recorded)) return { why: 'the gate sessions recorded on this computer could not be read' };
  const other = recorded.find(record => (record.issue !== issue || record.assignment !== assignment) && record.sessions.includes(cache.gateSessionHash(session)));
  return other ? { why: `${session} is recorded for ${other.assignment} on #${other.issue} already` } : { session };
}

// The controller's own chats, never recorded as a gate's: the parent's holder, its earlier holders and the app's chat
// running this command, whose id is never in state.
const controllerSessions = (parentDoc, writer, deps = {}) => [parentDoc.fence?.holder_session, writer.session, ...[...hosts().values()].map(adapter => adapter.selfOf(deps.environment || process.env)),
  ...(Array.isArray(parentDoc.private?.retired_holders) ? parentDoc.private.retired_holders : [])];

// The session side of one assign or reopen. `args.host` names the chat itself; otherwise this chat's own start is looked up.
class AssignedStart {
  #at;
  #here;
  #notes = null;
  #found = null;
  #why = null;
  constructor(context, { args, parentDoc, writer, deps = {}, record }) {
    this.#at = { context, args, parentDoc, writer, deps, record };
    this.#here = hereOf(deps.environment || process.env);
    if (args.host) this.#found = { host: args.host, session: args['host-session'] || null };
    // A rehearsal, or a test that names no folder, touches nothing of this computer's.
    else if (args.assignment && !deps.rehearsal && (!deps.originUrl || deps.attentionDir)) {
      this.#notes = new StartNotes(context.repository, deps);
      if (this.#here) this.#look();
    }
  }

  #look() {
    const { context, args, deps } = this.#at;
    const start = ownStart(this.#notes, { assignment: args.assignment, issue: args.issue, by: this.#here.chat, recorded: cache.readGateSessions(context.repository, deps), archived: this.#here.adapter.archivedIn(deps.environment || process.env, deps) });
    this.#found = start?.session ? { host: this.#here.host, session: start.session } : null;
    this.#why = start?.why || null;
  }

  // The document to write, with the session in its entry: `next` as the assign made it, or null for an order given again,
  // which then only adds a session still missing. A chat the command names must be one that can be recorded; a start that
  // cannot be never holds the assign.
  onto(before, next) {
    if (!this.#found || !(next || before)) return next;
    const { context, args, parentDoc, writer, deps, record } = this.#at;
    try {
      this.#why = null;
      return record(next || before, { assignment: args.assignment, ...this.#found, now: (deps.now || (() => new Date().toISOString()))(), controllerSessions: controllerSessions(parentDoc, writer, deps),
        computer: require('./programme-takeover-work.cjs').launchComputer(context, this.#found.host, deps) }) || next;
    } catch (error) {
      if (args.host || !error.code) throw error;
      this.#why = error.message;
      return next;
    }
  }

  // Once the write is in: leaves this side's half where no session is recorded yet, and says what the entry holds, and no more:
  // a record is promised only where it is being written, since a start may come from another chat or folder, or never. A
  // chat the command names may be a builder whose earlier record was closed: `chats` (gate-chat-close.cjs) opens it again.
  after(doc, chats) {
    const { context, args, writer, deps } = this.#at;
    const entry = (doc?.private?.gate_sessions || []).find(item => item.assignment === args.assignment);
    if (!entry || (!this.#notes && !args.host)) return {};
    if (entry.host) {
      const opened = args.host ? chats.reopen(doc) : null;
      const second = this.#why && this.#found && this.#found.session !== entry.session ? `; NOT recorded: ${this.#found.session}, which this chat started for it too. ` : '';
      const missed = !second ? (this.#why && !this.#found ? `; ${this.#why}` : '')
        : entry.closed_at ? `${second}The record is closed, so give that chat's work a new assignment` : `${second}If that is the chat that has it: ${recordArgs({ issue: args.issue, assignment: args.assignment, ...this.#found, replace: true })}`;
      return { gate_session: `recorded: ${entry.session || entry.host}${entry.closed_at ? ', and closed' : ''}${missed}`, ...(opened ? { gate_chats: opened.said } : {}) };
    }
    if (entry.closed_at) return { gate_session: `closed: no session is recorded for ${args.assignment} any more. Give the work a new assignment` };
    const others = knownStarts({ repository: context.repository, issue: args.issue, assignment: args.assignment, self: this.#here?.chat, recorded: cache.readGateSessions(context.repository, deps), deps: { ...deps, env: deps.environment } })
      .filter(start => !start.own && !(start.unread && this.#why)).map(start => start.say(text => text)).join('');
    // A session refused above is not named again: its command would be refused too.
    if (this.#why) this.#found = null;
    if (!this.#here) return others ? { gate_session: `none yet${others}` } : {};
    if (!this.#why) {
      try {
        this.#notes.given({ assignment: args.assignment, issue: args.issue, by: this.#here.chat, writer: { session: writer.session, prefix: writer.prefix }, root: context.repoRoot });
        // A start in the same moment may have looked for that note just before it was there.
        this.#look();
        if (this.#found) writeRecord(this.#notes, { assignment: args.assignment, ...this.#found, given: this.#notes.of('given', args.assignment)[0] }, deps);
        if (this.#found) return { gate_session: `being recorded in the background: ${this.#found.session}` };
      } catch { this.#why = this.#found ? 'the background write could not be started' : 'this assignment could not be noted on this computer, so its start will not record itself'; }
    }
    const name = recordArgs({ issue: args.issue, assignment: args.assignment, host: this.#here.host, session: this.#found?.session || '<session_id>' });
    return { gate_session: this.#why ? `NOT recorded: ${this.#why}${others}. Record it: ${name}` : `none yet${others}. ${others ? 'Else start' : 'Start'} it from this chat, or name the chat that has it with --host: ${name}` };
  }
}

// Starts the one background write of a session, as the assign's own writer, and notes its process.
function writeRecord(notes, { assignment, host, session, given }, deps = {}) {
  const args = ['gate-session', '--issue', String(given.issue), '--assignment', assignment, '--host', host, '--host-session', session, '--session', given.writer.session, '--prefix', given.writer.prefix, '--controller', '--repo-root', given.root];
  const pid = (deps.spawn || spawnQuiet)(args, given.root);
  if (!Number.isInteger(pid)) throw new Error('the background write could not be started');
  notes.writing({ assignment, host, session, pid });
}
function spawnQuiet(args, cwd) {
  const child = require('node:child_process').spawn(process.execPath, [PROGRAMME, ...args], { cwd, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

// The launch hook's half, right after a start: { said: 'noted' } where the assign still comes, 'writing' where the background
// write runs, 'over' where the assignment is closed or over here, or 'by-hand' with the command and why. Null where nothing here
// can be recorded: a helper's start, a chat no adapter knows, a result that names no one session. `repository` is the one the
// started chat opens in, null where that cannot be read, and `root` its checkout where it is not the starting chat's own.
function noteStart(input, { assignment, repository, root = null, environment, deps = {} }) {
  const { host, chat: by, adapter } = hereOf(environment) || {};
  const session = by ? adapter.startedSession(input) : null;
  if (!session || input.agent_id) return null;
  const command = fields => recordArgs({ issue: '<n>', assignment, host, session, root, ...fields });
  if (!repository) return { said: 'by-hand', why: 'it opened in a folder whose programme this computer cannot read', args: command() };
  let given = null;
  try {
    const notes = new StartNotes(repository, deps);
    notes.started({ assignment, host, session, by });
    [given = null] = notes.of('given', assignment).filter(note => note.by === cache.gateSessionHash(by));
    const recorded = cache.readGateSessions(repository, deps);
    const own = (Array.isArray(recorded) ? recorded : []).find(record => record.assignment === assignment && (!given || record.issue === given.issue)) || null;
    const issue = given?.issue ?? own?.issue ?? null;
    // Recorded for this very session already: nothing to write or say.
    if (own && own.sessions.at(-1) === cache.gateSessionHash(session)) return null;
    if (own?.closed) return { said: 'over', args: `--host ${host} --host-session ${session}` };
    const start = ownStart(notes, { assignment, issue, by, recorded, archived: adapter.archivedIn(environment, deps) });
    if (!own && !given && start.session) return { said: 'noted', args: command() };
    const why = start.why || (own?.host ? 'another session is recorded for that assignment' : given ? null : 'no assign of it by this chat is noted on this computer');
    if (why) return { said: 'by-hand', why, args: command({ issue: issue ?? '<n>', replace: Boolean(own?.host) }) };
    writeRecord(notes, { assignment, host, session, given }, deps);
    return { said: 'writing', args: command({ issue: given.issue }) };
  } catch (error) {
    return { said: 'by-hand', why: String(error?.message || error).split('\n')[0].slice(0, 160), args: command({ issue: given?.issue ?? '<n>' }) };
  }
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// This computer's open record of an assignment that names no session yet, or undefined: its start is owed whatever else
// that session is recorded for, and however long ago it started.
const unrecorded = (recorded, assignment) => recorded.find(record => record.assignment === assignment && !record.closed && record.host === null && !record.sessions.length);

// The turn-end check's view of a launch it has no record of: { writing: true } while its background write still runs, else
// { args } with the command that records it, { over: true } where its assignment is closed or over, or null where no assignment
// of it is known here. `recorded` as above, `root` as for noteStart.
function owedStart({ repository, root = null, assignment, host, session, recorded, nowMs, deps = {} }) {
  if (!assignment || !session) return null;
  try {
    const [write] = new StartNotes(repository, deps).of('write', assignment).filter(note => note.session === session);
    const age = write ? nowMs - Date.parse(write.at) : NaN;
    if (age >= 0 && age < WRITE_MS && alive(write.pid)) return { writing: true };
  } catch { /* listed, with its command */ }
  const known = recorded.filter(record => record.assignment === assignment);
  const rows = known.filter(record => !record.closed);
  if (known.length && !rows.length) return { over: true };
  return rows.length === 1 ? { args: recordArgs({ issue: rows[0].issue, assignment, host, session, root, replace: rows[0].sessions.length > 0 }) } : null;
}

// The sessions chats here started for an assignment that names none (an earlier controller's parked gate, after a takeover) and
// nobody archived: { own, say(command) } each, its words with its command, for the order and the turn-end check to name. Never
// written by itself. `self` is the chat that reads, null where no adapter knows it; `own` is its own start.
function knownStarts({ repository, issue, assignment, self, recorded, deps = {} }) {
  try {
    return new StartNotes(repository, deps).of('start', assignment).filter(note => !hosts().get(note.host).archivedIn(deps.env || process.env, deps)(note.session)).map(({ by, host, session }) => {
      const own = Boolean(self) && by === cache.gateSessionHash(self);
      const other = (recorded || []).find(record => (record.issue !== issue || record.assignment !== assignment) && record.sessions.includes(cache.gateSessionHash(session)));
      return { own, say: command => `; ${own ? 'this chat' : 'another chat here'} started ${session} for it${other ? ` (recorded for ${other.assignment} on #${other.issue} since)` : ''}, and if that session has it: ${command(recordArgs({ issue, assignment, host, session }))}` };
    });
  } catch { return [{ own: false, unread: true, say: () => '; the notes of its starts on this computer could not be read, so a chat may have it already' }]; }
}

module.exports = Object.freeze({ AssignedStart, StartNotes, WRITE_MS, controllerSessions, knownStarts, noteStart, owedStart, recordArgs, unrecorded });
