'use strict';

// A gate start records its own session (#2366 row 4, INT-TK421-1765). The failure it prevents: every start needed a
// `gate-session` command by hand afterwards, about a minute each on a busy computer, and the turn-end check stopped the
// controller until all were done.
//
// Two sides each know one half, and each leaves it on this computer (StartNotes), so the later one can put them together:
// - The start (the launch hook, toolkit-claude-gate-launch-hook.cjs) knows the assignment id and the session the app returned.
// - The assign or reopen (programme.cjs) knows the task, and proves that this chat is the controller.
// Start first, the usual order: the assign puts the session in the entry it writes anyway, so the record costs no write.
// Assign first: the hook starts one `gate-session` in the background, under the name that assign was accepted with, and
// never waits for it. A refused start leaves nothing, and the one that goes through later is an ordinary start. A chat given
// a second assignment by message has no start: its assign names the chat (--host claude-code --host-session <id>).
//
// Only the controller's own starts count: a start and an assign belong together when the same desktop chat made both, and the
// assign was accepted. What is not certain is never written, and is said: two starts of one assignment id, a session recorded
// for another assignment already, a start by another chat, a note that cannot be read. The turn-end check goes by this
// computer's gate session records alone, so whatever was not recorded stays on its list with the command that records it.
//
// The notes hold the started session's id, since it is what the record needs, and the chat that started it as a hash only.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const cache = require('./programme-attention-cache.cjs');

const PROGRAMME = path.join(__dirname, 'programme.cjs');
const SCHEMA = 'toolkit.programme-gate-start.v1';
// The Claude desktop app's own session id, the only one a start here returns.
const SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST = 'claude-code';
// How long a background write counts as under way while its process runs; past it the turn-end check lists the start.
const WRITE_MS = 5 * 60 * 1000;

const key = text => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
const chatOf = environment => (SESSION.test(String(environment?.CLAUDE_CODE_HOST_SESSION_ID || '')) ? environment.CLAUDE_CODE_HOST_SESSION_ID : null);
const recordArgs = ({ issue, assignment, session, replace = false }) => `gate-session --issue ${issue} --assignment ${assignment} --host ${HOST} --host-session ${session}${replace ? ' --replace --reason <why>' : ''}`;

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
  started({ assignment, session, by }) { this.#put('start', assignment, session, { session, by: cache.gateSessionHash(by) }); }
  given({ assignment, issue, by, writer, root }) { this.#put('given', assignment, 'given', { issue, by: cache.gateSessionHash(by), writer, root }); }
  writing({ assignment, session, pid }) { this.#put('write', assignment, session, { session, pid }); }

  // Every note of one kind for an assignment; throws where one cannot be read, so it never counts as none.
  of(kind, assignment) {
    let names;
    try { names = this.#folder ? fs.readdirSync(this.#folder) : []; } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.filter(name => name.startsWith(`${key(assignment)}.${kind}.`) && name.endsWith('.json')).map(name => {
      let note = null;
      try { note = JSON.parse(fs.readFileSync(path.join(this.#folder, name), 'utf8')); } catch { /* refused below */ }
      if (note?.schema !== SCHEMA || note.kind !== kind || note.assignment !== assignment || (kind !== 'given' && !SESSION.test(String(note.session)))) throw new Error('a note of its start or assign on this computer could not be read');
      return note;
    });
  }
}

// Whether the desktop app shows a session as archived, from its own file; false where no file says so.
function archivedIn(environment, deps) {
  const files = require('../../../repo/scripts/toolkit-claude-desktop-chat.cjs').sessionFiles(environment, deps);
  return session => files.filter(file => path.basename(file) === `${session}.json`).some(file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).isArchived === true; } catch { return false; } });
}

// The one session chat `by` started for `assignment`, to record on task `issue`: { session }, { why } for a start that is not
// certain, or null where that chat started none, or only ones archived since (a parked chat put away; its task gets a fresh
// one). `recorded` is this computer's gate session records, `archived(session)` as above.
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

// The controller's own chats, never recorded as a gate's: the parent's holder, its earlier holders and the desktop chat
// running this command, whose id is never in state.
const controllerSessions = (parentDoc, writer, deps = {}) => [parentDoc.fence?.holder_session, writer.session, (deps.environment || process.env).CLAUDE_CODE_HOST_SESSION_ID,
  ...(Array.isArray(parentDoc.private?.retired_holders) ? parentDoc.private.retired_holders : [])];

// The session side of one assign or reopen. `args.host` names the chat itself; otherwise this chat's own start is looked up.
class AssignedStart {
  #at;
  #by;
  #notes = null;
  #found = null;
  #why = null;
  constructor(context, { args, parentDoc, writer, deps = {}, record }) {
    this.#at = { context, args, parentDoc, writer, deps, record };
    this.#by = chatOf(deps.environment || process.env);
    if (args.host) this.#found = { host: args.host, session: args['host-session'] || null };
    // A rehearsal, or a test that names no folder, touches nothing of this computer's.
    else if (args.assignment && this.#by && !deps.rehearsal && (!deps.originUrl || deps.attentionDir)) {
      this.#notes = new StartNotes(context.repository, deps);
      this.#look();
    }
  }

  #look() {
    const { context, args, deps } = this.#at;
    const start = ownStart(this.#notes, { assignment: args.assignment, issue: args.issue, by: this.#by, recorded: cache.readGateSessions(context.repository, deps), archived: archivedIn(deps.environment || process.env, deps) });
    this.#found = start?.session ? { host: HOST, session: start.session } : null;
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

  // Once the write is in: leaves this side's half where no session is recorded yet, and says what the entry holds. A
  // chat the command names may be a builder whose earlier record was closed: `chats` (gate-chat-close.cjs) opens it again.
  after(doc, chats) {
    const { context, args, writer, deps } = this.#at;
    const entry = (doc?.private?.gate_sessions || []).find(item => item.assignment === args.assignment);
    if (!entry || (!this.#notes && !args.host)) return {};
    if (entry.host) {
      const opened = args.host ? chats.reopen(doc) : null;
      const missed = this.#why && this.#found ? `; NOT recorded: ${this.#found.session}, which this chat started for it too. If that is the chat that has it: ${recordArgs({ issue: args.issue, assignment: args.assignment, session: this.#found.session, replace: true })}` : '';
      return { gate_session: `recorded: ${entry.session || entry.host}${missed}`, ...(opened ? { gate_chats: opened.said } : {}) };
    }
    if (!this.#why && !entry.closed_at) {
      try {
        this.#notes.given({ assignment: args.assignment, issue: args.issue, by: this.#by, writer: { session: writer.session, prefix: writer.prefix }, root: context.repoRoot });
        // A start in the same moment may have looked for that note just before it was there.
        this.#look();
        if (this.#found) writeRecord(this.#notes, { assignment: args.assignment, session: this.#found.session, given: this.#notes.of('given', args.assignment)[0] }, deps);
        if (this.#found) return { gate_session: `being recorded in the background: ${this.#found.session}` };
      } catch { this.#why = this.#found ? 'the background write could not be started' : 'this assignment could not be noted on this computer, so its start will not record itself'; }
    }
    return { gate_session: this.#why ? `NOT recorded: ${this.#why}. Record it: ${recordArgs({ issue: args.issue, assignment: args.assignment, session: '<session_id>' })}`
      : 'none yet: a start of it from this chat records itself' };
  }
}

// Starts the one background write of a session, as the assign's own writer, and notes its process.
function writeRecord(notes, { assignment, session, given }, deps = {}) {
  const args = ['gate-session', '--issue', String(given.issue), '--assignment', assignment, '--host', HOST, '--host-session', session, '--session', given.writer.session, '--prefix', given.writer.prefix, '--controller', '--repo-root', given.root];
  const pid = (deps.spawn || spawnQuiet)(args, given.root);
  if (!Number.isInteger(pid)) throw new Error('the background write could not be started');
  notes.writing({ assignment, session, pid });
}
function spawnQuiet(args, cwd) {
  const child = require('node:child_process').spawn(process.execPath, [PROGRAMME, ...args], { cwd, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return child.pid;
}

// The session a start_session result names, or null. The app's own line names it as `(session_id: <id>`; a title it repeats
// may hold such text too, so only the one id the call itself did not hold counts.
function startedSession(input) {
  const ids = new Set([...JSON.stringify(input.tool_response ?? '').matchAll(/\(session_id: (local_[0-9a-f-]{36})(?=[,)])/g)].map(match => match[1]));
  const [id] = ids;
  return ids.size === 1 && SESSION.test(id) && !JSON.stringify(input.tool_input ?? '').includes(id) ? id : null;
}

// The launch hook's half, right after a start: { said: 'noted' } where the assign still comes, 'writing' where the background
// write runs, or 'by-hand' with the command and why. Null where nothing here can be recorded: a helper's start, a chat with
// no desktop id, a result that names no one session.
function noteStart(input, { assignment, repository, environment, deps = {} }) {
  const by = chatOf(environment);
  const session = startedSession(input);
  if (!by || !session || input.agent_id || !repository) return null;
  let given = null;
  try {
    const notes = new StartNotes(repository, deps);
    notes.started({ assignment, session, by });
    [given = null] = notes.of('given', assignment).filter(note => note.by === cache.gateSessionHash(by));
    const recorded = cache.readGateSessions(repository, deps);
    const own = (Array.isArray(recorded) ? recorded : []).find(record => record.assignment === assignment && (!given || record.issue === given.issue)) || null;
    const issue = given?.issue ?? own?.issue ?? null;
    // Recorded for this very session already, or its assignment over: nothing to write.
    if (own && (own.closed || own.sessions.at(-1) === cache.gateSessionHash(session))) return null;
    const start = ownStart(notes, { assignment, issue, by, recorded, archived: archivedIn(environment, deps) });
    if (!own && !given && start.session) return { said: 'noted' };
    const why = start.why || (own?.host ? 'another session is recorded for that assignment' : given ? null : 'no assign of it by this chat is noted on this computer');
    if (why) return { said: 'by-hand', why, args: recordArgs({ issue: issue ?? '<n>', assignment, session, replace: Boolean(own?.host) }) };
    writeRecord(notes, { assignment, session, given }, deps);
    return { said: 'writing', args: recordArgs({ issue: given.issue, assignment, session }) };
  } catch (error) {
    return { said: 'by-hand', why: String(error?.message || error).split('\n')[0].slice(0, 160), args: recordArgs({ issue: given?.issue ?? '<n>', assignment, session }) };
  }
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// This computer's open record of an assignment that names no session yet, or undefined: its start is owed whatever else
// that session is recorded for, and however long ago it started.
const unrecorded = (recorded, assignment) => recorded.find(record => record.assignment === assignment && !record.closed && record.host === null && !record.sessions.length);

// The turn-end check's view of a launch it has no record of: { writing: true } while its background write still runs, else
// { args } with the command that records it, or null where no assignment of it is known here. `recorded` as above.
function owedStart({ repository, assignment, session, recorded, nowMs, deps = {} }) {
  if (!assignment || !session) return null;
  try {
    const [write] = new StartNotes(repository, deps).of('write', assignment).filter(note => note.session === session);
    const age = write ? nowMs - Date.parse(write.at) : NaN;
    if (age >= 0 && age < WRITE_MS && alive(write.pid)) return { writing: true };
  } catch { /* listed, with its command */ }
  const rows = recorded.filter(record => record.assignment === assignment && !record.closed);
  return rows.length === 1 ? { args: recordArgs({ issue: rows[0].issue, assignment, session, replace: rows[0].sessions.length > 0 }) } : null;
}

// The sessions other chats here started for an assignment with no launch recorded (an earlier controller's parked gate, after
// a takeover) and nobody archived: each one's command, for the turn-end check to name. Never written by itself. `self` is
// the chat that reads: its own archived start is not another chat's.
function startsElsewhere({ repository, issue, assignment, self, deps = {} }) {
  try {
    const others = new StartNotes(repository, deps).of('start', assignment).filter(note => note.by !== cache.gateSessionHash(self));
    const archived = others.length ? archivedIn(deps.env || process.env, deps) : null;
    return others.filter(note => !archived(note.session)).map(({ session }) => recordArgs({ issue, assignment, session }));
  } catch { return []; }
}

module.exports = Object.freeze({ AssignedStart, StartNotes, WRITE_MS, controllerSessions, noteStart, owedStart, startsElsewhere, unrecorded });
