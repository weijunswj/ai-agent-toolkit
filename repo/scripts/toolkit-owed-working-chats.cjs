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

// ---- the waiter that wakes this chat ----

const path = require('node:path');

const WAITER = path.join(__dirname, 'toolkit-claude-session-waiter.cjs');
const titles = working => working.map(entry => entry.title || '(no title)').join('; ');
// How the controller starts the waiter, one home for every text that asks for it.
const startStep = () => `Start the waiter now, as a background command of the Bash tool (run_in_background true) on its own, exactly: \`node "${WAITER.replace(/\\/g, '/')}"\`. It ends when one returns, which opens a turn here; read its output then.`;

// The entry while sessions this chat started are at work (`working`) and no waiter runs among the host's `tasks`
// (the turn end's background_tasks).
function waiterOwed(working, tasks) {
  if (!working.length || (Array.isArray(tasks) ? tasks : []).some(task => task?.status === 'running' && String(task.command).includes(path.basename(WAITER)))) return [];
  return [{ key: `watch:${working.map(entry => entry.session).sort().join(',')}`, section: 'watch', daily: true, text: `${working.length} at work: ${titles(working)}` }];
}

module.exports = Object.freeze({ startStep, titles, waiterOwed, WorkingChats });
