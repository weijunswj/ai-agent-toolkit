'use strict';

// The accounts a sweep had no request left to ask GitHub about ("can this account write here", writer-standing.cjs), kept
// on the parent document so the next pass asks for them before anything else and reads their tasks first (#1808 row 341).
// Without this a task waited for its next change or its rotation turn, up to twelve passes, and running it again did not help.
//
// The entry is `private.accounts_unread`: { logins, tasks }. A copy that does not know it leaves it as it is, so there an
// account only waits as before.

// A login as GitHub gives one (writer-standing.cjs), and no more of them than a few passes could ask about.
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const LOGINS_LIMIT = 200;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const listed = (value, holds) => [...new Set((Array.isArray(value) ? value : []).filter(holds))];
const lower = login => login.toLowerCase();

// What a parent document holds: { logins, tasks }, both empty when it holds none.
function held(doc) {
  const entry = isObject(doc?.private?.accounts_unread) ? doc.private.accounts_unread : {};
  return { logins: listed(entry.logins, login => typeof login === 'string' && LOGIN.test(login)), tasks: listed(entry.tasks, issue => Number.isSafeInteger(issue) && issue > 0) };
}

class UnreadAccounts {
  // `parent`: the parent document as the pass began. `writers`: the pass's WriterStanding. `tasksOf(number)`: the tasks an
  // issue or pull request number stands for.
  constructor({ parent, writers, tasksOf }) {
    Object.assign(this, { before: held(parent), writers, tasksOf });
    this.read = new Set();
    this.whole = false;
    // The logins its last write to the parent document kept, in lower case.
    this.kept = new Set();
  }

  // Asks for the accounts that waited, before any other read that can be spared, and gives their tasks, to be read first.
  first() {
    this.writers.first(this.before.logins);
    return this.before.tasks;
  }

  // The tasks this pass read, and whether it came to every one it had to.
  came(read, whole) { Object.assign(this, { read: new Set(read), whole }); }

  // What this pass leaves for the next. A task it did not come to is still first. The accounts still waiting lead, the ones
  // that waited longest before the others, so a crowd never keeps the same one last; those it asked for stay behind them
  // until a pass comes to every task, since a pass short of requests would leave them unread again.
  entry() {
    const waiting = this.writers.waiting(), unread = new Set(waiting.map(entry => lower(entry.login)));
    const missed = this.before.tasks.filter(issue => !this.read.has(issue));
    const [still, asked] = [true, false].map(want => this.before.logins.filter(login => unread.has(lower(login)) === want));
    const seen = new Set();
    const logins = [...still, ...waiting.map(entry => entry.login), ...(missed.length || !this.whole ? asked : [])]
      .filter(login => !seen.has(lower(login)) && seen.add(lower(login))).slice(0, LOGINS_LIMIT);
    return { logins, tasks: [...new Set([...missed, ...waiting.flatMap(entry => entry.numbers.flatMap(this.tasksOf))])] };
  }

  // Puts it on the parent document `doc`, an empty one taken out. Whether that changed it.
  put(doc) {
    const entry = this.entry(), empty = !entry.logins.length;
    this.kept = new Set(entry.logins.map(lower));
    if (empty ? doc.private?.accounts_unread === undefined : JSON.stringify(held(doc)) === JSON.stringify(entry)) return false;
    const { accounts_unread: _, ...rest } = isObject(doc.private) ? doc.private : {};
    doc.private = empty ? rest : { ...rest, accounts_unread: entry };
    return true;
  }

  // The words a report adds about the accounts still waiting, or null with none. `written`: whether the parent document
  // was. An account a page drawn after that write asked for in vain is not on it.
  words(written) {
    const waiting = this.writers.waiting();
    if (!waiting.length) return null;
    return written && waiting.every(entry => this.kept.has(lower(entry.login))) ? 'the next refresh asks for the ones it had no request for first'
      : 'not all of them could be kept for the next refresh, so some wait for their task\'s next turn';
  }
}

module.exports = Object.freeze({ UnreadAccounts });
