'use strict';

// The Claude desktop app's own record of a chat, read for Claude Code's hooks only (no Codex entry
// loads this file) and, for the name of the app's message tool alone, by a takeover's check of this
// computer's scheduled tasks (toolkit-claude-computer-tasks.cjs). Six readers, and the turn-end entry that asks
// for the waiter (waiterOwed):
//
//   - startedBySession says whether another session (a side session) or a scheduled task started this
//     chat, so standing task auto-merge is refused there.
//   - scheduledChatLine gives the session-start line of a chat a scheduled task started, else ''.
//   - sessionFiles lists the app's session files, <data>/claude-code-sessions/<a>/<b>/local_<id>.json,
//     in each of the app's data folders on this platform (dataFolders).
//   - startedChats reads, of those files, the chats one chat started, within a time.
//   - rewindAncestors says whether the app's own record proves that this Claude Code session is the
//     app's Rewind of an earlier session of the same chat, and which earlier sessions it came from.
//   - movedChat says whether that record shows the chat was rewound at all, whichever session asks:
//     the rewound chat's shell never gets the host-session variable, so a start or resume there is
//     treated as a launch from the chat's shell (see movedChat).
//
// The failure it prevents: the app's Rewind moves a chat onto a new Claude Code session id and runs
// no session-start hook for it, so the chat the owner started loses its session-start mark and the
// merge card refuses with "no readable session-start mark" (#1807; 6 of 6 rewinds from 21 Nov to
// 4 Dec 2026). The session-mark owner (toolkit-governance-gate.cjs SessionEpochs) asks this reader
// through its neutral `continuation` input and carries the earlier session's mark over, exactly.
//
// Default deny. Proof needs every one of: no Toolkit launcher marker; the host-session variable
// Toolkit exports to a session's shell absent or naming this session; the app's chat id in
// CLAUDE_CODE_HOST_SESSION_ID (`local_<uuid>`); exactly one session file named for that chat, a
// plain file of at most 4 MB that parses as one JSON object whose sessionId is that chat id and
// whose cliSessionId is this session; and a rewindEdges list (at most 256 items, each { parent,
// child } of session uuids, no child twice, no cycle) with one edge whose child is this session.
// The earlier sessions are its parent, then that parent's own parent in the same record, and so on,
// at most four. Nothing typed is read. Anything else is no proof (null), or, where the
// record is there but cannot be trusted, a refusal the merge hold names.
//
// Accepted gaps (hook-design playbook, Proportionate): an agent that deliberately edits the app's
// session record to add a Rewind edge naming its own session could borrow the earlier session's
// mark, the same class as hand-editing Toolkit's user state; and a fork the app records anywhere but
// rewindEdges, or the terminal's own --fork-session, stays without a mark. A copy of a chat's record
// left in a second data folder (a Windows data move that failed part way) is two records: refused.
// A data folder the user chose themselves (the app's --user-data-dir) is not read.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { HOST_SESSION_VARIABLE, LAUNCHER_MARKERS } = require('./toolkit-governed-repo.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const CHAT_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const MAX_EDGES = 256;
const MAX_STEPS = 4;
const UNREADABLE = 'continuation-record-unreadable';

// A folder's entries, [] for one that is not there. One that could not be read is [] too, and noted in `failed` where a
// caller passes one, since it may hold what the caller then does not find.
const list = (dir, failed = []) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { if (error.code !== 'ENOENT') failed.push(error.code); return []; } };

// The app's data folders on this platform, by the app's own rule: Electron's appData folder (the
// user's %APPDATA% on Windows, ~/Library/Application Support on macOS, an absolute $XDG_CONFIG_HOME or
// ~/.config on Linux) holds "Claude", or "Claude-3p" in the app's third-party mode (%LOCALAPPDATA% on Windows);
// a Windows install moves its data into %LOCALAPPDATA%\Claude-Data\claude_<package>, which is read on
// every platform (absent outside Windows). The home folder is the environment's own (USERPROFILE on
// Windows, else HOME). `deps` may name the platform, home and %LOCALAPPDATA%.
function dataFolders(env, deps = {}) {
  const platform = deps.platform || process.platform;
  const named = platform === 'win32' ? env.USERPROFILE : env.HOME;
  const home = deps.home || (typeof named === 'string' && path.isAbsolute(named) ? named : os.homedir());
  const local = deps.localAppData || env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const moved = path.join(local, 'Claude-Data');
  const appData = platform === 'win32' ? env.APPDATA || path.join(home, 'AppData', 'Roaming')
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
      : typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
  return [
    ...list(moved, deps.failed).filter(entry => entry.isDirectory() && /^claude_/.test(entry.name)).map(entry => path.join(moved, entry.name)),
    path.join(appData, 'Claude'),
    path.join(platform === 'win32' ? local : appData, 'Claude-3p'),
  ];
}

// The Claude desktop app's session files. `deps.failed`, a list, is given the code of each folder that could not be read.
function sessionFiles(env, deps = {}) {
  const files = [];
  for (const data of dataFolders(env, deps)) {
    const sessions = path.join(data, 'claude-code-sessions');
    for (const a of list(sessions, deps.failed)) {
      if (!a.isDirectory()) continue;
      for (const b of list(path.join(sessions, a.name), deps.failed)) {
        if (!b.isDirectory()) continue;
        for (const entry of list(path.join(sessions, a.name, b.name), deps.failed)) {
          if (entry.isFile() && /^local_.*\.json$/.test(entry.name)) files.push(path.join(sessions, a.name, b.name, entry.name));
        }
      }
    }
  }
  return files;
}

// The records of the chats `self` started, by name, among `files`: { docs, unread, left }. A file last written before `since`, when
// `self` started, cannot be one. The rest are read newest first for `ms`, one at least; `left` is how many were not reached, and
// `unread` names these and each that is there but does not read. `memory` keeps, by `nameOf` a file, when another chat's was written,
// so it is not read again until it changes, and 0 for one of `self`'s own, read each time: so the next read reaches the rest.
function startedChats(self, files, { since, ms, memory, nameOf, clock = () => performance.now() }) {
  const known = memory.read()?.others || {}, others = {}, docs = [], unread = new Set();
  const missed = (file, error) => { if (error?.code !== 'ENOENT') unread.add(path.basename(file, '.json')); };
  const newer = files.map(file => { try { return { file, at: fs.statSync(file).mtimeMs }; } catch (error) { missed(file, error); return null; } }).filter(entry => entry?.at >= since).sort((a, b) => b.at - a.at);
  const by = clock() + ms;
  let left = 0, late = false;
  for (const { file, at } of newer) {
    const name = nameOf(file), mine = known[name] === 0;
    if (known[name] === at) { others[name] = at; continue; }
    if (late && !mine) { left += 1; missed(file); continue; }
    try {
      const text = fs.readFileSync(file, 'utf8');
      const doc = text.trimEnd().endsWith('}') && !text.includes(self) ? null : JSON.parse(text), its = doc?.spawnedFrom?.sessionId === self;
      others[name] = its ? 0 : at;
      if (its) docs.push(doc);
    } catch (error) { missed(file, error); } finally { late ||= !mine && clock() >= by; }
  }
  // One that cannot be saved costs a second read of these files, never an answer.
  if (Object.entries(others).some(([name, at]) => known[name] !== at)) memory.write({ others });
  return { docs: docs.sort((a, b) => (a.sessionId < b.sessionId ? -1 : 1)), unread, left };
}

const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// { ancestors: [id, ...] } when the app's record proves `sessionId` is a Rewind of an earlier
// session of the same chat (nearest first); { refused: reason } when the record is there but cannot be
// trusted; null when nothing proves a Rewind (not the desktop app, another chat, no edge).
function rewindAncestors(sessionId, environment = process.env, deps = {}) {
  const env = environment || {};
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  if (fromAnotherSession(env, sessionId)) return null;
  const read = chatRecord(env, deps);
  return read && read.refused ? read : read ? recordProof(read.record, read.chat, sessionId) : null;
}

// Whether a Toolkit launcher or another session's shell started this one, so the chat id it was handed
// is not its own.
const fromAnotherSession = (env, sessionId) => LAUNCHER_MARKERS.some(name => typeof env[name] === 'string' && env[name].trim() !== '')
  || (Object.hasOwn(env, HOST_SESSION_VARIABLE) && env[HOST_SESSION_VARIABLE] !== sessionId);

// The record of the chat the environment names: { chat, record } once parsed, { refused } when it is
// there but cannot be trusted (two of them, not a plain file, over 4 MB, not JSON), null when the
// environment names no app chat or the app has no record of it.
function chatRecord(env, deps) {
  const chat = env.CLAUDE_CODE_HOST_SESSION_ID;
  if (typeof chat !== 'string' || !CHAT_ID.test(chat)) return null;
  const files = sessionFiles(env, deps).filter(file => path.basename(file) === `${chat}.json`);
  if (files.length === 0) return null;
  if (files.length > 1) return { refused: UNREADABLE };
  try {
    const stat = fs.lstatSync(files[0]);
    if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) return { refused: UNREADABLE };
    return { chat, record: JSON.parse(fs.readFileSync(files[0], 'utf8')) };
  } catch { return { refused: UNREADABLE }; }
}

// The record's Rewind edges as child -> parent, or null when it has none, or false when its list
// cannot be trusted (not a list, over 256 items, an edge that is not { parent, child } of two
// different session ids, a child twice, or a cycle).
function rewindEdges(record) {
  if (!Object.hasOwn(record, 'rewindEdges')) return null;
  const edges = record.rewindEdges;
  if (!Array.isArray(edges) || edges.length > MAX_EDGES) return false;
  const parentOf = new Map();
  for (const edge of edges) {
    if (!plainObject(edge) || typeof edge.parent !== 'string' || typeof edge.child !== 'string'
      || !SESSION_ID.test(edge.parent) || !SESSION_ID.test(edge.child) || edge.parent === edge.child || parentOf.has(edge.child)) return false;
    parentOf.set(edge.child, edge.parent);
  }
  for (const child of parentOf.keys()) {
    const seen = new Set([child]);
    for (let at = child; parentOf.has(at);) {
      at = parentOf.get(at);
      if (seen.has(at)) return false;
      seen.add(at);
    }
  }
  return parentOf;
}

// The proof one parsed record gives for `sessionId` of chat `chat` (see rewindAncestors).
function recordProof(record, chat, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || typeof chat !== 'string' || !CHAT_ID.test(chat)) return null;
  if (!plainObject(record) || record.sessionId !== chat) return { refused: UNREADABLE };
  // The record is the chat's own, but another Claude Code session now runs it (an agent's own
  // headless fork inherits the chat id): nothing here is about this session.
  if (record.cliSessionId !== sessionId) return null;
  const parentOf = rewindEdges(record);
  if (parentOf === false) return { refused: UNREADABLE };
  if (!parentOf || !parentOf.has(sessionId)) return null;
  const ancestors = [];
  for (let at = sessionId; parentOf.has(at) && ancestors.length < MAX_STEPS;) {
    at = parentOf.get(at);
    ancestors.push(at);
  }
  return { ancestors };
}

// The function the session-mark owner takes as its `continuation` input, bound to this hook call's
// environment. A reader failure is a refusal, never a proof.
function continuation(environment = process.env, deps = {}) {
  return sessionId => {
    try { return rewindAncestors(sessionId, environment, deps); } catch { return { refused: UNREADABLE }; }
  };
}

// Whether the app's own record shows that the chat this environment names was moved by a Rewind,
// whichever session asks. The app's Rewind runs no session start, so the moved chat's shell never
// gets the host-session variable, and a session started or resumed there (an agent's
// `claude -p`, or its `--resume` of any id) cannot be told from the app reopening the chat. The
// session-mark owner takes this as its neutral `shellUnproven` input at a startup or resume. True
// only on positive proof (a record of this chat with a valid, non-empty Rewind edge list); no
// record, an untrusted one or a reader failure gives false, so a new chat whose record the app has
// not written yet keeps the old rules. Launcher markers and the variable stay the gate's own rules.
function movedChat(environment = process.env, deps = {}) {
  try {
    const read = chatRecord(environment || {}, deps);
    return Boolean(read && !read.refused && recordMoved(read.record, read.chat));
  } catch { return false; }
}

// The moved-chat fact one parsed record gives for chat `chat` (see movedChat).
function recordMoved(record, chat) {
  if (typeof chat !== 'string' || !CHAT_ID.test(chat) || !plainObject(record) || record.sessionId !== chat) return false;
  const parentOf = rewindEdges(record);
  return Boolean(parentOf && parentOf.size > 0);
}

// Whether the app's own record shows that the user did not start the chat this environment names:
// another session did (owner decision of 13 Dec 2026), or a scheduled task did. Standing task
// auto-merge is refused in such a chat, while the user's typed line and the merge card still count
// there. 'spawned' when the record holds a scheduledTaskId (a run the user later carried on
// included: the task started it), or a spawnedFrom object without userFork: true (a side chat the
// user opens with /btw is the user's own); null when the environment names no app chat, or the
// record holds neither; and 'unreadable' when the environment names a chat whose record is missing,
// is not one plain file of at most 4 MB, does not parse, is not this chat's own or holds either
// field in another form (a scheduledTaskId that is no text, a spawnedFrom that is no object).
// Default deny: nothing then shows the user started the chat. A reader failure is 'unreadable' too.
// The record is read at each call, not only at session start: both fields are written when the app
// creates the chat, and the session mark keeps the answer too.
function startedBySession(environment = process.env, deps = {}) {
  try {
    const env = environment || {};
    if (typeof env.CLAUDE_CODE_HOST_SESSION_ID !== 'string' || !CHAT_ID.test(env.CLAUDE_CODE_HOST_SESSION_ID)) return null;
    const read = chatRecord(env, deps);
    if (!read || read.refused) return 'unreadable';
    return recordStartedBy(read.record, read.chat);
  } catch { return 'unreadable'; }
}

// The startedBySession answer one parsed record gives for chat `chat`.
function recordStartedBy(record, chat) {
  if (typeof chat !== 'string' || !CHAT_ID.test(chat) || !plainObject(record) || record.sessionId !== chat) return 'unreadable';
  if (Object.hasOwn(record, 'scheduledTaskId')) return typeof record.scheduledTaskId === 'string' && record.scheduledTaskId !== '' ? 'spawned' : 'unreadable';
  if (!Object.hasOwn(record, 'spawnedFrom')) return null;
  if (!plainObject(record.spawnedFrom)) return 'unreadable';
  return record.spawnedFrom.userFork === true ? null : 'spawned';
}

// ---- the message tool of a chat a scheduled task started ----

// In a chat nobody opened, the app refuses SendMessage to another chat and names its own send_message
// tool ("SendMessage cannot reach another session from a session nobody opened in this app; use the
// send_message tool for that. Messages to this session's own agents still work.", 30 December 2026).
// Remove the line, and the entry in toolkit-claude-computer-tasks.cjs that uses the tool's name, once the app
// lets SendMessage through there.
const CHAT_MESSAGE_TOOL = 'mcp__ccd_session_mgmt__send_message';
const SCHEDULED_CHAT_LINE = `A scheduled task started this chat. To message another chat, where the task asks it, use ${CHAT_MESSAGE_TOOL} (session_id: that chat's local_ ID; load it with ToolSearch first if it is deferred). In a chat nobody opened the app refuses SendMessage to another chat; it still reaches your own agents.`;

// The line for the session a hook call names, '' unless the app's own record says a scheduled task
// started its chat. A record that cannot be read gives '': a chat a person started is never sent to the
// other tool on a guess, and a scheduled one still has the app's own refusal, which names the tool.
function scheduledChatLine(sessionId, environment = process.env, deps = {}) {
  try {
    const env = environment || {};
    if (fromAnotherSession(env, sessionId)) return '';
    const read = chatRecord(env, deps);
    if (!read || read.refused || recordStartedBy(read.record, read.chat) !== 'spawned') return '';
    return Object.hasOwn(read.record, 'scheduledTaskId') ? SCHEDULED_CHAT_LINE : '';
  } catch { return ''; }
}

// ---- the waiter that wakes this chat ----

const WAITER = path.join(__dirname, 'toolkit-claude-session-waiter.cjs');
const titles = working => working.map(entry => entry.title || '(no title)').join('; ');
// How the controller starts the waiter, one home for every text that asks for it.
const startStep = () => `Start the waiter now, as a background command of the Bash tool (run_in_background true) on its own, exactly: \`node ${quotedPath(WAITER.replace(/\\/g, '/'))}\`. It ends when one returns, which opens a turn here; read its output then.`;

// The entry while sessions this chat started are at work (`working`), or wait for something else `doing` names, and no
// waiter runs among the host's `tasks` (the turn end's background_tasks).
function waiterOwed(working, tasks, doing = 'at work') {
  if (!working.length || (Array.isArray(tasks) ? tasks : []).some(task => task?.status === 'running' && String(task.command).includes(path.basename(WAITER)))) return [];
  return [{ key: `watch:${working.map(entry => entry.session).sort().join(',')}`, section: 'watch', daily: true, text: `${working.length} ${doing}: ${titles(working)}` }];
}

module.exports = Object.freeze({ continuation, movedChat, recordMoved, recordProof, recordStartedBy, rewindAncestors, scheduledChatLine, sessionFiles, startStep, startedBySession, startedChats, titles, waiterOwed, CHAT_MESSAGE_TOOL, MAX_EDGES, MAX_RECORD_BYTES, MAX_STEPS, SCHEDULED_CHAT_LINE });
