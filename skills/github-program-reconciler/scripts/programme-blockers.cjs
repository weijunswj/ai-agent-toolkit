'use strict';

// Readable blockers (INT-TK421-1425): a blocker a check can read names what it waits on in one of four
// clauses, then `: ` and free text:
//   task #<n>: ...                     met when issue #n is closed (completed or not planned)
//   pr #<n>: ...                       met when pull request #n is merged
//   toolkit <x.y.z>: ...               met when the Toolkit version read is at or above x.y.z (the sweep
//                                      reads this repository's main; the controller's turn-end read the
//                                      copy the app loads for a new chat)
//   owner #<n> after <YYYY-MM-DD>: ... met when #n has an owner record (isOwnerRecord) from an account
//                                      that can write here, made that day or later (a UTC day, as the
//                                      record's GitHub time reads: 07:30 in Singapore on the 29th is the 28th)
// Anything else is unreadable and comes back for a hand recheck each day. The reader is default-deny
// over exactly this subset: lower-case clause words, single spaces, ASCII digits, a real date and text
// after the colon; nothing is inferred from free text. Pure functions only: the facts are read by the
// caller (the sweep, or the status read) and passed in.

const CLAUSES = Object.freeze([
  { kind: 'task', pattern: /^task #([1-9][0-9]{0,8}): \S/ },
  { kind: 'pr', pattern: /^pr #([1-9][0-9]{0,8}): \S/ },
  { kind: 'toolkit', pattern: /^toolkit ((?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,4})\.(?:0|[1-9][0-9]{0,5})): \S/ },
  { kind: 'owner', pattern: /^owner #([1-9][0-9]{0,8}) after ([0-9]{4}-[0-9]{2}-[0-9]{2}): \S/ },
]);
// A record whose first line names one of these kinds is an owner record. Records are posted from the
// owner's login whoever decided, so which writer posted one proves nothing; a comment from an account
// that cannot write here is no record at all (decision-history writerComments).
const OWNER_KINDS = /\b(?:OWNER-DECISION|SCOPE-CONFIRMED)\b/;

function realDate(text) {
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// The UTC day (YYYY-MM-DD) of a time GitHub gives, or '' when it is no time.
function utcDay(time) {
  const ms = Date.parse(String(time || ''));
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
}

// What one blocker waits on: { kind, target, after? }, or null when no check can read it.
function blockerWait(text) {
  // Control characters, line and paragraph separators, a byte order mark, zero-width and direction
  // marks: none belongs in a one-line blocker, and each can make the text read differently.
  if (typeof text !== 'string' || text.length > 500 || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/.test(text)) return null;
  for (const { kind, pattern } of CLAUSES) {
    const match = pattern.exec(text);
    if (!match) continue;
    if (kind === 'toolkit') return { kind, target: match[1] };
    if (kind === 'owner') return realDate(match[2]) ? { kind, target: Number(match[1]), after: match[2] } : null;
    return { kind, target: Number(match[1]) };
  }
  return null;
}

// True for a decision-history trace entry (entriesFromComments) that is an owner record.
function isOwnerRecord(entry) {
  return Boolean(entry?.record) && OWNER_KINDS.test(String(entry.text || '').split('\n').find(line => line.trim()) || '');
}

// Whether one blocker is the lane's own wait, never a prerequisite (INT-TK421-1675, -1702): a readable
// `task #<n>` naming the task itself (`issue`) or the programme's parent (`parent`). Neither can be met
// while the task is open (the task closes only once its own work is done, and the parent closes last), so
// such a blocker only ever said the task waits for a build slot, a lane, its own gate or a controller
// handover. Nothing is read from the free text: a blocker no clause reads is never a lane wait.
function laneWait(text, { issue = null, parent = null } = {}) {
  const wait = blockerWait(text);
  return wait?.kind === 'task' && [issue, parent].some(number => Number.isSafeInteger(number) && number === wait.target);
}

// One blocker checked against the facts read: 'met', 'unmet', 'dead' (a pull request it waits on was
// closed unmerged, so it can never be met), 'lane' (the lane's own wait, laneWait, given the task's
// `issue` and `parent` in `own`: nothing is read for it and it holds nothing), 'unknown' (a fact could
// not be read) or 'unreadable' (no clause, or its target does not exist). `facts` answers:
//   issue(n)          { state } | null (no such issue) | undefined (not read)
//   pr(n)             { merged, closed } | null (no such pull request) | undefined (not read)
//   version()         'x.y.z' | null (no version to read here) | undefined (not read)
//   ownerSince(n, d)  true | false | undefined (not read)
// `compare` orders two versions (-1, 0, 1).
function checkBlocker(text, facts, compare, own = {}) {
  const wait = blockerWait(text);
  if (!wait) return { text, result: 'unreadable' };
  if (laneWait(text, own)) return { text, ...wait, result: 'lane' };
  const fact = wait.kind === 'task' ? facts.issue(wait.target) : wait.kind === 'pr' ? facts.pr(wait.target)
    : wait.kind === 'toolkit' ? facts.version() : facts.ownerSince(wait.target, wait.after);
  if (fact === undefined) return { text, ...wait, result: 'unknown' };
  if (fact === null) return { text, ...wait, result: 'unreadable' };
  if (wait.kind === 'pr' && fact.merged !== true && fact.closed === true) return { text, ...wait, result: 'dead' };
  const met = wait.kind === 'task' ? fact.state === 'closed' : wait.kind === 'pr' ? fact.merged === true
    : wait.kind === 'toolkit' ? compare(fact, wait.target) >= 0 : fact === true;
  return { text, ...wait, result: met ? 'met' : 'unmet' };
}

// A task's blockers checked together: { entries, unblocked, unreadable, unknown, dead }. Unblocked only
// when every entry is readable and met, or the lane's own wait, on a complete read (`own` gives the task's
// `issue` and the programme's `parent`, checkBlocker); an unreadable or dead entry never unblocks. A task
// whose blockers are all its lane's own wait is unblocked: the stale blocker is cleared and the task goes
// back to the pick (INT-TK421-1675).
function recheck(blockers, facts, compare, own = {}) {
  const entries = (Array.isArray(blockers) ? blockers : []).map(text => checkBlocker(text, facts, compare, own));
  return {
    entries,
    unblocked: entries.length > 0 && entries.every(entry => ['met', 'lane'].includes(entry.result)),
    unreadable: entries.some(entry => entry.result === 'unreadable'),
    unknown: entries.some(entry => entry.result === 'unknown'),
    dead: entries.some(entry => entry.result === 'dead'),
  };
}

// The facts blockers name, each read at most once (the `facts` that checkBlocker takes). `request` is a
// GitHub transport's request, `comments(n)` reads an issue's comments, `issues` and `comments` maps hold
// what the caller read already, and `version` gives the version to compare against (a function
// returning 'x.y.z', null when none applies, undefined when unread), else this repository's main
// version file is read. A read that fails is undefined (not read); a missing issue, pull request or
// version file null. An error whose code is in `stops` (a pass stop) is never swallowed.
class BlockerFacts {
  constructor({ request, repository, prefix, history, readComments, issues = new Map(), comments = new Map(), version = null, stops = new Set() }) {
    Object.assign(this, { request, repository, prefix, history, readComments, seenIssues: issues, seenComments: comments, versionOf: version, stops });
    this.cache = new Map();
  }

  once(key, read) {
    if (!this.cache.has(key)) {
      try { this.cache.set(key, read()); } catch (error) { if (this.stops.has(error.code)) throw error; this.cache.set(key, undefined); }
    }
    return this.cache.get(key);
  }

  // What this pass already holds for a task (`issue`) or pull request (`pr`), reading nothing: the fact
  // a check read, else (for a task) the issue the caller read, else undefined.
  known(kind, n) {
    const key = `${kind} ${n}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const seen = kind === 'issue' ? this.seenIssues.get(n) : null;
    return seen ? { state: seen.state } : undefined;
  }

  get(endpoint) {
    const response = this.request('GET', `repos/${this.repository}/${endpoint}`);
    if (response.status === 404) return null;
    return response.status === 200 ? response.json : undefined;
  }

  issue(n) {
    return this.once(`issue ${n}`, () => {
      const seen = this.seenIssues.get(n);
      if (seen) return { state: seen.state };
      const read = this.get(`issues/${n}`);
      if (read === undefined) return undefined;
      return read && !read.pull_request ? { state: read.state } : null;
    });
  }

  pr(n) {
    return this.once(`pr ${n}`, () => { const read = this.get(`pulls/${n}`); return read ? { merged: read.merged === true || Boolean(read.merged_at), closed: read.state === 'closed' } : read; });
  }

  version() {
    return this.once('version', () => {
      if (this.versionOf) return this.versionOf();
      const read = this.get('contents/repo/contracts/toolkit-local-bridge/version.json');
      if (!read) return read;
      const version = JSON.parse(Buffer.from(String(read.content || ''), 'base64').toString('utf8')).version;
      return /^\d+\.\d+\.\d+$/.test(String(version || '')) ? version : null;
    });
  }

  ownerSince(n, day) {
    return this.once(`owner ${n} ${day}`, () => {
      const comments = this.history.writerComments(this.seenComments.get(n) || this.readComments(n));
      const { entries } = this.history.entriesFromComments(n, comments, { repo: this.repository, prefix: this.prefix });
      return entries.some(entry => isOwnerRecord(entry) && utcDay(entry.created_at) >= day);
    });
  }
}

module.exports = Object.freeze({ CLAUSES, blockerWait, laneWait, isOwnerRecord, utcDay, checkBlocker, recheck, BlockerFacts });
