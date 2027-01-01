'use strict';

const { heldWhy } = require('./toolkit-owed-unread.cjs');

// The chats this computer recorded under more than one assignment that still have live work, so no list asks to
// close or archive a builder that went on under a newer assignment (INT-TK421-1727). Which chats work is the
// cache's own list (`lanes.working`, programme-state.cjs workingGates), patched on every accepted controller
// write: an open record alone proves nothing, and read as work it hid a finished chat for good (G2 M1 on PR 2130).
// Where the cache does not say, such a chat is left out while a record of it is open (any chat while the records
// cannot be read, `recorded` null), and `note` says so.
class WorkingChats {
  #recorded;
  #working;
  #why;
  #unsure = new Set();
  constructor(cache, recorded) {
    this.#recorded = recorded;
    this.#working = cache?.lanes?.working ?? null;
    this.#why = cache?.lanes ? 'NOT_RECORDED' : cache?.lanes_unknown;
  }
  // Whether the chat with this session hash works on.
  has(session) {
    const own = this.#recorded?.filter(record => session && record.sessions.at(-1) === session);
    if (own && own.length < 2) return false;
    if (this.#working) return this.#working.some(entry => entry.session === session);
    const open = own ? own.some(record => !record.closed) : true;
    if (open) this.#unsure.add(session);
    return open;
  }
  // The same for the chat of the assignment a close due names. The sweep leaves such a close out on the
  // assignment's own task (programme-state.cjs closeDueOf), but not one whose chat went on under another task, and
  // the cache can hold one raised before the chat was bound again.
  // That assignment is finished itself, so any live work of its chat is another's, recorded here or not.
  named(close) {
    const session = this.#recorded?.find(record => record.issue === close.issue && record.assignment === close.kind)?.sessions.at(-1);
    if (!session) return false;
    return this.#working ? this.#working.some(entry => entry.session === session) : this.has(session);
  }
  get note() {
    const count = this.#unsure.size;
    return count ? { kind: 'cache:working', text: `${count} chat${count === 1 ? '' : 's'} that may have a newer assignment ${count === 1 ? 'was' : 'were'} left out of the closes and archives: the attention cache does not say which chats are at work (${heldWhy(this.#why)})` } : null;
  }
}

// How long the app's own file may show a chat as it was before an archive or a bring-back: it set 2,752 archives of the 30 days
// to 31 December 2026 within 10 minutes of the call that made them, and none later.
const LAG_MS = 10 * 60 * 1000;

// The chats that are archived now: the one list every part of the check asks (#1808 row 450). The app's own file decides, where
// one was read; a call of this chat the app did not refuse (`transcript.archiveCalls`, the last one for each chat) decides without a
// file, and for as long as the file may lag behind it, unless the file shows a later archive.
class ArchivedChats {
  #calls; #nowMs; #sessions = new Set();
  constructor({ transcript, side, nowMs }) {
    this.#calls = transcript?.archiveCalls ?? new Map();
    this.#nowMs = nowMs;
    const files = new Map((side?.started || []).map(entry => [entry.session, entry]));
    for (const session of new Set([...files.keys(), ...this.#calls.keys()])) if (this.shown(session, files.get(session))) this.#sessions.add(session);
  }
  has(session) { return this.#sessions.has(session); }
  // The same for a chat whose own file the caller read: `{ archived, archivedAt }`, or undefined.
  shown(session, file) {
    const call = this.#calls.get(session);
    if (!call || !file) return (call ?? file)?.archived === true;
    if (file.archived && file.archivedAt > call.at) return true;
    return (this.#nowMs - call.at < LAG_MS ? call : file).archived;
  }
  // The ones this chat archived itself in the last `ms`.
  ownSince(ms) { return [...this.#calls].filter(([session, call]) => this.has(session) && this.#nowMs - call.archivedAt <= ms).map(([session]) => session); }
}

module.exports = Object.freeze({ ArchivedChats, WorkingChats });
