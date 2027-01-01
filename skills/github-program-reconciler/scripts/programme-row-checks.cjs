'use strict';

// ROWS_UNCHECKED: the open rows of an open task that nothing at work covers and nobody has checked for a day
// (#1808 rows 299 and 361, INT-TK1808-29). A row settled by an email, an owner decision or a live step has no merged pull request to say so, and
// no other check reads it: two such rows stood open for a month. One entry per task, never one per row, and it clears by
// the work alone: the row is ticked, reworded or confirmed as still open (`row-write --confirm`).
//
// When each row was last checked is kept in the parent document's private part, never on a page:
//   row_checks: { "<task>": [{ at, waits, note?, rows: [[id, digest], ...] }, ...] }
// `id` is the row's number (0: it has none), `digest` tells its words without holding them, and `waits` is what the
// controller said it waits on, or for a row nobody answered yet `seen` once a refresh looked at it and `unseen` before that. A
// row that waits to be built (`build`) is left out until it is reworded, one that waits on a date until that date, which
// opens its note (`until 2027-01-15: `, so that a Toolkit copy that does not know it keeps it too); any other comes back
// every CHECK_DAYS. One that waits on a person, a reply or a live step comes back at once when an owner record or the result of
// the owner's test is posted on its task (#1808 row 392): `news` is when, kept until the row is answered again. A Toolkit copy
// that does not know it drops it, and the row comes back with its day. A task a
// refresh looked at and found no open row on keeps an empty list, so the next one is as new as the look that finds it, and
// a task with no entry is one nothing has looked at. What does not read as written there counts as never checked.
// Older Toolkit copies keep the key as it is; it and the finding are written only once the binding's min_toolkit is at
// programme-readers.cjs ROW_CHECKS_READERS_SINCE.
//
// `pageRows` is programme-rows.cjs and `state` programme-state.cjs, both passed in: the state reads this module.

const crypto = require('node:crypto');
// Whether two values say the same, in whatever order their keys stand: the store sorts them.
const { isDeepStrictEqual: same } = require('node:util');
const childRows = require('./programme-child-rows.cjs');
const { UNCHECKED_FOR } = require('./programme-finding-facts.cjs');
const { ROW_CHECKS_READERS_SINCE, readersReady } = require('./programme-readers.cjs');

const CODE = 'ROWS_UNCHECKED';
const CHECK_DAYS = 1;
const DAY = 24 * 60 * 60 * 1000;
const NOTE_LIMIT = 200;
// A date further off than this is taken for a slip of the pen: it would hide the row for as long.
const DATE_DAYS = 366;
// At most this many task numbers in a takeover's line of the ones not looked at yet.
const NAMED = 10;
const SEEN = 'seen';
const UNSEEN = 'unseen';
const UNANSWERED = Object.freeze([SEEN, UNSEEN]);
// What a confirmed row waits on, as --waits takes it.
const WAITS = Object.freeze({ build: 'to be built', person: 'on a person', reply: 'on a reply', date: 'on a date', live: 'on a live step' });
// Those that somebody's word can end.
const WORD = Object.freeze(['person', 'reply', 'live']);
const AT_WORK = Object.freeze(['ASSIGNED', 'ACTIVE']);
const NEVER = new Date(0).toISOString();

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value));
const digestOf = text => crypto.createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
// The time a day given as 2027-01-15 starts (UTC), or null where it is no day of the calendar.
const dayOf = text => { const at = /^\d{4}-\d\d-\d\d$/.test(text ?? '') ? Date.parse(text) : NaN; return Number.isFinite(at) && new Date(at).toISOString().startsWith(text) ? at : null; };
const untilOf = note => dayOf(/^until (\S{10}): /.exec(note ?? '')?.[1]);
// Whether a recorded wait still stands at `now`: one on somebody until a record is posted, one on a date until that day. An
// answer dated ahead (a clock that was wrong) and a date with no day to read stand for nothing.
const stands = ({ at, waits, note, news }, now) => !news && now - Date.parse(at) > -DAY && (waits === 'date' ? now < (untilOf(note) ?? now) : WORD.includes(waits));
// The newest record a check, or a stored group of them, knows of.
const knownTo = ({ at, news }) => Date.parse(news ?? at);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const openEntry = (parent, issue) => (parent.attention || []).find(entry => entry.code === CODE && entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)) || null;

// Whether a row's own words, past what it says of its source in brackets, read as waiting on a person, a reply, a
// date or a live step. A guess, used only for the order of the list and a word of warning, never to leave a row out.
const WAITING = new RegExp([String.raw`^\W*owner(?:'s)?(?: own)? (?:UAT|test|check|step|answer|decision|OK)\b`, String.raw`\bowner UAT\b`,
  String.raw`\bwait(?:s|ing)? (?:for|on|until) (?:(?:the|an?|their|his|her) )?(?:owner|reply|answer|person|member|client|customer|vendor|provider|decision|approval|date|live|deploy|release|\d)`,
  String.raw`\bthe owner (?:confirms|picks|decides|answers|approves|chooses|agrees|tests|tries|runs|checks|reads)\b`, String.raw`\bon the owner's (?:\w+ )?(?:computer|phone|PC|desktop|account)\b`,
  String.raw`\b(?:by|sent an?|an?|the) e-?mail\b|\be-?mailed\b|\b(?:has|have|had) (?:not )?replied\b|\bno reply yet\b|\basked (?:them|the (?:member|client|customer|vendor|provider)|by e-?mail)\b`,
  String.raw`\b(?:not before|on or after|after|until|by) \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)`, String.raw`\bon live\b|\blive (?:step|check|run|test|proof|site)\b|\bgoes live\b|\bonce deployed\b|\bafter (?:the )?(?:deploy|go-live)`].join('|'), 'i');
const readsWaiting = text => WAITING.test(String(text).replace(/\*\*/g, '').replace(/\([^()]*\)/g, ' '));

// The open rows of a task as they stand: { rows: [{ id, text, placed? }] }, `id` null where no number names it and `placed` when
// it is only the row's place, or { unread } with why they are not known. A task with rows set keeps them in its document
// (`doc`), and its page alone gives the same words; a box added by hand under them has no number, and `partly` says when the page could not be read for one.
const added = text => childRows.openBoxes(text).map(box => ({ id: null, text: box.text }));
function openRows({ body, doc, pageRows }) {
  const text = typeof body === 'string' ? body.replace(/\r\n/g, '\n') : null;
  const doubt = text === null ? null : childRows.unreadable(text);
  if (doc?.private?.rows) {
    const partly = text === null || Boolean(doubt);
    return { rows: [...pageRows.rowsLeft(doc.private.rows).map(item => ({ id: item.id, text: item.text })), ...(partly ? [] : added(text))], partly };
  }
  if (text === null) return { unread: 'its page was not read' };
  if (doubt) return { unread: `its page cannot be read for certain (${doubt})` };
  if (!/^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS /m.test(text)) return { rows: childRows.openBoxes(text) };
  const page = pageRows.pageRows(text);
  return page.unreadable ? { unread: page.unreadable } : { table: true, rows: [...page.rows.filter(row => !row.settled).map(({ id, words }) => ({ id, text: words })), ...added(text)] };
}

// One task's stored groups, or null when nothing is kept for it or any of it does not read as written.
function readGroups(stored) {
  const group = value => isObject(value) && isTime(value.at) && (UNANSWERED.includes(value.waits) || Object.hasOwn(WAITS, value.waits))
    && (value.note === undefined || typeof value.note === 'string') && (value.news === undefined || isTime(value.news)) && (value.pr === undefined || (Number.isSafeInteger(value.pr) && value.pr > 0)) && Array.isArray(value.rows)
    && value.rows.every(row => Array.isArray(row) && row.length === 2 && Number.isSafeInteger(row[0]) && row[0] >= 0 && /^[0-9a-f]{12}$/.test(row[1]));
  return Array.isArray(stored) && stored.every(group) ? stored : null;
}

// One task's open rows with when each was last checked. On the first look a row is as old as its task, since nothing says
// when it was written; one that appears later is as new as the look that found it.
class TaskChecks {
  constructor({ rows, stored, created, now }) {
    this.now = Date.parse(now);
    const kept = readGroups(stored);
    const left = (kept || []).flatMap(({ at, waits, note, news, pr, rows: list }) => list.map(([id, digest]) => ({ id, digest, at, waits, note, news, pr })));
    const take = test => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]; };
    const check = found => ({ at: found.at, waits: found.waits, note: found.note, news: found.news, pr: found.pr });
    const fresh = { at: kept ? new Date(this.now).toISOString() : isTime(created) ? created : NEVER, waits: kept ? SEEN : UNSEEN };
    this.rows = rows.map(({ id, text, placed = false }) => ({ id: id ?? 0, placed, text, digest: digestOf(text), check: null }));
    const match = (test, use = check) => { for (const row of this.rows.filter(entry => !entry.check)) { const found = take(old => test(old, row)); if (found) row.check = use(found); } };
    match((old, row) => old.id === row.id && old.digest === row.digest);
    // The same words at another place, or with a number given since. A row whose own number differs is another row.
    match((old, row) => old.digest === row.digest && (old.id === 0 || row.id === 0 || row.placed));
    // A reworded row. Rewording answers a listed one, so its days start again; one left out as waiting to be built is back
    // on the list, as old as that answer.
    this.reworded = [];
    match((old, row) => row.id > 0 && old.id === row.id && Boolean(this.reworded.push(row.id)), old => ({ at: old.waits === 'build' ? old.at : new Date(this.now).toISOString(), waits: SEEN }));
    for (const row of this.rows) row.check ??= fresh;
  }

  // Whether a row is to be checked again. A check dated in the future (a clock that was wrong) counts for nothing.
  due({ check }) {
    if (check.waits === 'build') return false;
    if (check.news) return true;
    if (check.waits === 'date' && untilOf(check.note) !== null) return !stands(check, this.now);
    const at = Date.parse(check.at);
    return !(this.now < at + CHECK_DAYS * DAY && this.now - at > -DAY);
  }

  // Whether these rows say all the task waits on, so that no other finding has to: each waits on a person, a reply, a live
  // step or a date, and each was named to the controller within CHECK_DAYS (listed now, or answered) or stands until its
  // date. `owner`: the task shows a wait on the owner, so one of the rows named must be about the owner.
  sayTheWait(covered, { owner = false } = {}) {
    const answered = ({ check }) => !UNANSWERED.includes(check.waits);
    const named = this.rows.filter(row => this.due(row) || (answered(row) && row.check.waits !== 'date'));
    return named.length > 0 && (!owner || named.some(row => /\bowner\b/i.test(row.text)))
      && this.rows.every(row => !(row.id && covered.has(row.id)) && (answered(row) ? row.check.waits !== 'build' : this.due(row) && readsWaiting(row.text)));
  }

  // A refresh looked at these rows.
  looked() { for (const row of this.rows) if (row.check.waits === UNSEEN) row.check = { ...row.check, waits: SEEN }; return this; }

  // The rows somebody's word can end, and those of them a record posted `at` brings back: the ones that knew of none so new,
  // since their check or the record that brought them back before (an acknowledgement answers that one alone).
  waiting() { return this.rows.filter(({ check }) => WORD.includes(check.waits)); }
  hear(at) {
    const back = this.waiting().filter(({ check }) => Date.parse(at) > knownTo(check));
    for (const row of back) row.check = { ...row.check, news: new Date(at).toISOString() };
    return back;
  }

  confirm(rows, { waits, note }) { for (const row of rows) row.check = { at: new Date(this.now).toISOString(), waits, note, pr: row.check.pr }; }

  // Keeps which open pull request settles each row (`claims`: [{ pr, items }]), part of a row not counted, for rowsWaiting.
  settledBy(claims) { for (const row of this.rows) row.check = { ...row.check, pr: claims.find(({ items }) => row.id && items?.some(item => item.kind === 'done' && item.id === row.id))?.pr }; }

  // The rows as stored: one group for each check, both in page order.
  stored() {
    const groups = [];
    for (const { id, digest, check } of this.rows) {
      const group = groups.find(entry => entry.at === check.at && entry.waits === check.waits && entry.note === check.note && entry.news === check.news && entry.pr === check.pr);
      if (group) group.rows.push([id, digest]);
      else groups.push({ at: check.at, waits: check.waits, ...(check.note === undefined ? {} : { note: check.note }), ...(check.news === undefined ? {} : { news: check.news }), ...(check.pr === undefined ? {} : { pr: check.pr }), rows: [[id, digest]] });
    }
    return groups;
  }

  // The finding's facts for the due rows no number in `covered` names (programme-finding-facts.cjs), {} with none.
  facts(covered = new Set()) {
    const due = this.rows.filter(row => this.due(row) && !(row.id && covered.has(row.id)));
    const first = due.filter(row => !UNANSWERED.includes(row.check.waits) || readsWaiting(row.text));
    const numbers = list => list.map(row => row.id).filter(Boolean).sort((a, b) => a - b);
    const loose = due.filter(row => !row.id).length;
    return require('./programme-finding-facts.cjs').rowRuns({ first: numbers(first), rest: numbers(due.filter(row => !first.includes(row))), loose });
  }
}

// The row numbers a gate's own next step names, in a rows line of its own or a sentence that is one (`Rows: 5, 6.`), or
// null when it names none. No other wording counts, so a row is never taken as covered by a guess.
function gateRows(next, issue, pageRows) {
  const lines = String(next ?? '').split(/\r?\n|(?<=[.;])\s+/).map(line => pageRows.parseRowsLine(line.trim().replace(/[.;]$/, ''))).filter(line => line && !line.none && [null, issue].includes(line.task));
  return lines.length ? lines.flatMap(line => line.items.filter(item => item.kind !== 'undo').map(item => item.id)) : null;
}

// When the newest owner record (decision-history ownerRecords) or result of the owner's test was posted on task `issue` after `since`, by an
// account that can write here, or null. `comments` as GitHub's REST list gives them; an author that could not be read throws
// WriterUnread.
function newestRecord(issue, comments, { repository, record_prefix: prefix }, since) {
  const { ownerTestRecord } = require('./issue-closure.cjs');
  const later = comments.filter(comment => Date.parse(comment.created_at) > since).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const owner = new Set(require('./decision-history.cjs').ownerRecords(issue, later, { repo: repository, prefix }).map(({ comment }) => comment));
  return require('./writer-standing.cjs').firstCounted(later.filter(comment => owner.has(comment) || ownerTestRecord(comment)))?.created_at ?? null;
}

// The rows of `checks` such a record brings back.
function hearRecords(checks, issue, comments, binding) {
  const waiting = checks.waiting();
  if (!waiting.length) return [];
  const at = newestRecord(issue, comments, binding, Math.min(...waiting.map(({ check }) => knownTo(check))));
  return at === null ? [] : checks.hear(at);
}

// The stored checks of each task with rows somebody's word can end, by task, for this computer's turn-end check: no reason.
function rowWaits(parent) {
  const kept = isObject(parent.private?.row_checks) ? parent.private.row_checks : {};
  const open = stored => (readGroups(stored) || []).filter(group => WORD.includes(group.waits));
  return Object.fromEntries(Object.entries(kept).map(([issue, stored]) => [issue, open(stored).map(({ at, waits, news, rows }) => ({ at, waits, ...(news === undefined ? {} : { news }), rows }))]).filter(([, groups]) => groups.length));
}
const rowWaitsValid = value => isObject(value) && Object.entries(value).every(([issue, stored]) => /^[1-9]\d{0,8}$/.test(issue) && readGroups(stored) !== null);

// What the recorded waits leave of one task to build, for its board row and all that reads it, by the parent's stored checks
// and the task's own document (`child`): { build, text }, how many of its open rows can be built and which ones wait on what,
// never why; null where no wait stands or its rows are not counted. `held()` gives the rows a blocker of their own holds,
// `elsewhere()` the open pull requests that another task's builders made (Map: number -> that task): a row one of them settles waits for it. A
// row not looked at yet counts as one to build. The failure it prevents (#1808 row 447): a task whose every row waited on a
// person or a date read NEXT UP, `rows left to build`, and was the next free lane's pick.
function rowsWaiting({ parent, child, now, held, elsewhere, pageRows }) {
  const groups = readGroups(parent?.private?.row_checks?.[child.issue]) || [], { done_when: count, rows: set } = child.private || {};
  const open = count ? count.total - count.ticked : 0, made = open && groups.some(group => group.pr) ? elsewhere() : new Map(), waits = group => stands(group, now) || made.has(group.pr);
  if (!open || !groups.some(waits)) return null;
  const kept = groups.flatMap(group => group.rows.map(([id, digest]) => ({ id, digest, wait: waits(group) ? group : null })));
  const waitOf = ({ id, text }) => kept.find(row => row.id === id && row.digest === digestOf(text))?.wait ?? null;
  const rows = set ? [...pageRows.rowsLeft(set).map(item => ({ id: item.id, own: item.slice === 'You', wait: waitOf(item) })), ...kept.filter(row => !row.id)] : kept;
  const waiting = rows.filter(row => row.wait);
  if (!waiting.length) return null;
  const { runsOf, runsText } = require('./programme-finding-facts.cjs'), parts = held();
  const left = rows.filter(row => !row.wait && !row.own && !(row.id && parts.includes(row.id))).length;
  const on = new Map();
  for (const { id, wait } of waiting) { const what = !stands(wait, now) ? `for PR #${wait.pr} of #${made.get(wait.pr)}` : `${WAITS[wait.waits]}${wait.waits === 'date' ? `, ${new Date(untilOf(wait.note)).toISOString().slice(0, 10)}` : ''}`; on.set(what, [...(on.get(what) || []), id]); }
  const named = ids => { const numbers = ids.filter(Boolean).sort((a, b) => a - b), loose = ids.length - numbers.length; return [numbers.length ? `row${numbers.length === 1 ? '' : 's'} ${runsText(runsOf(numbers))}` : null, loose ? `${plural(loose, 'row')} with no number` : null].filter(Boolean).join(' and '); };
  const own = rows.filter(row => row.own && !row.wait).map(row => row.id);
  return { build: Math.min(open, left + Math.max(0, open - rows.length)),
    text: [...[...on].map(([what, ids]) => `${named(ids)} ${ids.length === 1 ? 'waits' : 'wait'} ${what}`), ...(own.length ? [`${named(own)} ${own.length === 1 ? 'is' : 'are'} the owner's test`] : [])].join('; ') };
}

// The time from which the comments of a task with these stored checks are to be read for rowsHeard.
const rowsKnownTo = stored => new Date(Math.min(...stored.map(knownTo))).toISOString();

// Which rows of task `issue` a record posted since their last check (`stored`) brings back, read from its page and newest
// comments as they stand: { at, rows: [number, 0 for none] }, { unread } where its rows are not known or older comments since
// that check were not read (`whole`: these are all since rowsKnownTo), or null.
function rowsHeard({ issue, stored, page, comments, whole, binding, now, pageRows }) {
  const read = openRows({ body: page.body, doc: null, pageRows });
  if (read.unread) return { unread: read.unread };
  const checks = new TaskChecks({ rows: read.rows, stored, created: page.created_at, now });
  // Rows that were set are drawn from the document alone, so other words there are not the ones its check was about.
  if (read.table && checks.reworded.length) return { unread: 'its rows read otherwise than at their last check' };
  const heard = hearRecords(checks, issue, comments, binding), oldest = Math.min(...comments.map(comment => Date.parse(comment.created_at)));
  if (!whole && checks.waiting().some(({ check }) => knownTo(check) < oldest)) return { unread: 'comments' };
  return heard.length ? { at: heard[0].check.news, rows: heard.map(row => row.id) } : null;
}

// What is at work on one task: { covered, gate }, the rows an open pull request or a gate at work names and whether a plan
// or a build at work names none.
function atWork(issue, doc, claims, pageRows) {
  const covered = new Set(claims.flatMap(claim => (claim.none ? [] : claim.items.filter(item => ['done', 'part'].includes(item.kind)).map(item => item.id))));
  let gate = false;
  for (const job of doc ? [{ gate: doc.gate, next_action: doc.next_action }, ...(doc.private?.jobs || [])] : []) {
    if (!AT_WORK.includes(job.gate?.state) || !job.gate.assignment) continue;
    const named = gateRows(job.next_action, issue, pageRows);
    for (const id of named || []) covered.add(id);
    if (!named && job.gate.assignment.role !== 'G2') gate = true;
  }
  return { covered, gate };
}

// The checks of one refresh pass over every open task, whichever ones it reads in full: the task list a pass starts with
// holds every page. A pass that reads no pull requests (reconcile) finds nothing new: what the last refresh listed stands, and the
// answers follow the rows as the page has them now. Null
// below the readers gate.
class RowCheckPass {
  static judge({ parent, docs, observed, now, binding, account, pageRows }) {
    return readersReady(binding, ROW_CHECKS_READERS_SINCE) ? new RowCheckPass({ parent, docs, observed, now, binding, account, pageRows }) : null;
  }

  constructor({ parent, docs, observed, now, binding, account, pageRows }) {
    this.before = isObject(parent.private?.row_checks) ? parent.private.row_checks : {};
    this.next = {};
    this.findings = [];
    // Each task whose rows are known, for namesWait: { checks, covered }.
    this.known = new Map();
    const graph = observed.prGraph, listed = graph?.openListed || [];
    if (!graph) {
      this.next = this.before;
      for (const { issue } of parent.outcomes) {
        const entry = openEntry(parent, issue), page = observed.issues.get(issue);
        if (page?.state === 'closed') continue;
        if (entry) this.raise(issue, entry.diagnostics);
        const read = page ? openRows({ body: page.body, doc: docs.get(issue) || null, pageRows }) : { unread: true };
        if (read.unread || read.partly) continue;
        const checks = new TaskChecks({ rows: read.rows, stored: this.before[issue], created: page.created_at, now });
        if (entry) this.known.set(issue, { checks, covered: new Set() });
        if (this.before[issue]) this.next = { ...this.next, [issue]: checks.stored() };
      }
      return;
    }
    // Whose pull requests count is the graph's to say (openReferences): with the account unread, a person's may be missing.
    const prsRead = graph.openComplete === true && account?.known !== false;
    const claimsOf = issue => listed.filter(pr => [...(graph.openReferences?.get(issue) || [])].includes(pr.number))
      .map(pr => ({ pr: pr.number, ...pageRows.prClaims(pr.body, { parent: parent.parent_issue, repository: binding.repository }).claims.get(issue) })).filter(({ items }) => items);
    for (const { issue, class: kind } of parent.outcomes) {
      const page = observed.issues.get(issue), doc = docs.get(issue) || null;
      // A closed task has no row to check. Its answers end with it, and the days its rows had are there if it is opened again.
      if (page?.state === 'closed' || (page === undefined && (['COMPLETED', 'RETIRED'].includes(kind) || ['DONE', 'RETIRED'].includes(doc?.lifecycle)))) { this.next[issue] = (readGroups(this.before[issue]) || []).map(({ at, rows }) => ({ at, waits: SEEN, rows })); continue; }
      if (page === null) { if (this.before[issue] !== undefined) this.next[issue] = this.before[issue]; continue; }
      const read = openRows({ body: page?.body, doc: page === undefined ? null : doc, pageRows });
      const unread = [...(read.unread || read.partly ? ['page'] : []), ...(prsRead ? [] : ['prs'])];
      if (read.unread) {
        // What was known of its rows stands, said as not read this time.
        if (this.before[issue] !== undefined) this.next[issue] = this.before[issue];
        this.raise(issue, { ...(openEntry(parent, issue)?.diagnostics || {}), unread });
        continue;
      }
      const checks = new TaskChecks({ rows: read.rows, stored: this.before[issue], created: page.created_at, now }).looked();
      // Only a task this pass read the comments of can have a new one; an author not read brings nothing back this time.
      const comments = observed.comments?.get(issue);
      if (Array.isArray(comments)) require('./writer-standing.cjs').unlessUnread(() => hearRecords(checks, issue, comments, binding));
      const claims = claimsOf(issue);
      if (prsRead) checks.settledBy(claims);
      this.next[issue] = checks.stored();
      const heard = checks.rows.map(({ check }) => check.news).filter(Boolean).sort().at(-1);
      const { covered, gate } = atWork(issue, doc, claims, pageRows), facts = checks.facts(covered);
      if (!unread.length) this.known.set(issue, { checks, covered });
      if (Object.keys(facts).length || read.partly) this.raise(issue, { ...facts, ...(gate ? { gate: true } : {}), ...(unread.length ? { unread } : {}) }, heard);
    }
  }

  // `heard`: when the newest record that brought a row back was posted, which an earlier acknowledgement did not see.
  raise(issue, diagnostics, heard) {
    this.findings.push({ code: CODE, issue, ...(heard ? { fact_at: heard } : {}), ...(diagnostics ? { diagnostics } : {}), detail: require('./programme-finding-facts.cjs').factsText({ code: CODE, diagnostics }) });
  }

  // Whether a task's own rows, as this pass names them, say all it waits on (WAIT_AGED leaves it to them).
  namesWait(issue, wait) { const task = this.known.get(issue); return Boolean(task?.checks.sayTheWait(task.covered, wait)); }

  get changed() { return !same(this.next, this.before); }
  // Whether the document still holds the checks this pass read. A row confirmed since then is a newer answer than this pass.
  current(doc) { return same(isObject(doc.private?.row_checks) ? doc.private.row_checks : {}, this.before); }
  folds(list, doc) {
    if (this.current(doc)) return list;
    const held = (doc.attention || []).filter(entry => entry.code === CODE).map(entry => entry.id);
    return list.map(fold => ({ ...fold, seen: (fold.seen || []).filter(finding => finding.code !== CODE), hold: [...(fold.hold || []), ...held] }));
  }

  // `parent` with the checks this pass found, for the pages it plans; as it is where nothing changed or it holds newer ones.
  over(parent) { return this.changed && this.current(parent) ? { ...parent, private: { ...parent.private, row_checks: this.next } } : parent; }

  // Puts the checks on the document being written: true when that changed it.
  put(doc) {
    if (!this.changed || !this.current(doc)) return false;
    const { row_checks: old, ...rest } = doc.private || {};
    doc.private = { ...rest, ...(Object.keys(this.next).length ? { row_checks: this.next } : {}) };
    return true;
  }
}

// ---- row-write --confirm ----

const CONFIRM = '--confirm <row numbers, as 3, 7-9, or words only one open row holds> --waits <build|person|reply|date|live> --reason <why>, with --due <2027-01-15> for a date';

// What is wrong with a command line's use of --confirm, --waits and --due, or null.
function argsProblem(args) {
  if (args.confirm === undefined) return ['waits', 'reason', 'due'].every(key => args[key] === undefined) ? null : '--waits, --reason and --due go with row-write --confirm.';
  if (!Object.hasOwn(WAITS, args.waits ?? '') || !args.reason) return `row-write needs ${CONFIRM}.`;
  if ((args.waits === 'date') !== (args.due !== undefined) || (args.due !== undefined && dayOf(args.due) === null)) return '--waits date takes the day it waits for as --due 2027-01-15, and no other --waits takes one.';
  return args.reason.trim().length > NOTE_LIMIT || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(args.reason) ? `--reason is one line of at most ${NOTE_LIMIT} characters.` : null;
}

// The open rows `words` names, each once: numbers and ranges, else words one of them holds. A range takes the open rows in
// it; a number named by itself must be one.
function pick(rows, words, refuse) {
  const plain = text => String(text).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!/^[\d\s,-]+$/.test(words)) {
    const whole = rows.filter(row => plain(row.text) === plain(words)), found = whole.length ? whole : rows.filter(row => plain(row.text).includes(plain(words)));
    if (found.length !== 1) throw refuse(found.length ? `${found.length} open rows hold those words: give words only one of them holds, or their numbers` : 'No open row holds those words');
    return found;
  }
  const picked = new Set();
  for (const part of words.split(',').map(text => text.trim()).filter(Boolean)) {
    const range = /^([1-9]\d{0,3})(?:\s*-\s*([1-9]\d{0,3}))?$/.exec(part);
    if (!range) throw refuse(`"${part}" is no row number or range`);
    const from = Number(range[1]), to = Number(range[2] ?? range[1]);
    const found = rows.filter(row => row.id >= from && row.id <= to);
    if (!found.length) throw refuse(`No open row has the number ${part}${rows.some(row => row.id === null) ? ' (a number two rows share, or a row with none, is named by its words)' : ''}`);
    for (const row of found) picked.add(row);
  }
  if (!picked.size) throw refuse('Name at least one row');
  return [...picked];
}

// Confirms rows of a task as still open, for the parent holder: the page is read live, and the checks and the task's open
// ROWS_UNCHECKED change in one write. `writer` is null for a dry run; `written` words a parent write and `screen` refuses
// text that may not be stored (programme-row-write.cjs screenText).
function confirmRows({ args, parentDoc, context, writer, now, rehearsal = false, written, screen, pageRows, state }) {
  const { ProgrammeError, factsReady, settleFinding } = state;
  const refuse = why => new ProgrammeError('ROW_REFUSED', `${why}. Nothing was written.`);
  const { issue, waits, due } = args, reason = args.reason.trim(), note = due ? `until ${due}: ${reason}` : reason;
  if (!readersReady(context.binding, ROW_CHECKS_READERS_SINCE)) throw new ProgrammeError('READERS_NOT_READY', `A row is confirmed only once every Toolkit copy here can read it: the binding's min_toolkit must be ${ROW_CHECKS_READERS_SINCE} or later (now ${context.binding?.min_toolkit || 'not set'}). Nothing was written.`);
  if (!parentDoc.outcomes.some(outcome => outcome.issue === issue)) throw refuse(`#${issue} is not a task of this programme`);
  const [error] = screen(reason, 'the reason');
  if (error) throw refuse(`The reason was not taken: ${error}`);
  const ahead = due ? dayOf(due) - Date.parse(now) : null;
  if (ahead !== null && (ahead <= 0 || ahead > DATE_DAYS * DAY)) throw refuse(ahead <= 0 ? `${due} is here already: settle the row, or give the day it waits for now` : `${due} is over a year away, and nothing would name the row until then`);
  const { status, json: page } = context.transport.request('GET', `repos/${context.repository}/issues/${issue}`);
  if (status !== 200 || typeof page?.state !== 'string') throw refuse(`#${issue} could not be read (${status})`);
  if (page.state !== 'open') throw refuse(`#${issue} is closed, so it has no open row to confirm`);
  const read = openRows({ body: page.body ?? '', doc: context.store.read('child', issue)?.doc, pageRows });
  if (read.unread) throw refuse(`The rows of #${issue} are not known: ${read.unread}`);
  const picked = pick(read.rows, args.confirm, refuse);
  const shown = picked.map(row => ({ row: row.id, text: row.text.slice(0, 120) }));
  if (rehearsal && !args['dry-run']) return { outcome: 'WOULD_RUN', issue };
  // A row left out for good is worth a second look when its own words say it waits on somebody.
  const look = waits === 'build' ? picked.filter(row => readsWaiting(row.text)).map(row => row.id ?? row.text.slice(0, 60)) : [];
  const answer = { issue, waits, confirmed: shown, back: waits === 'build' ? 'once it is reworded; until then a takeover counts it' : due ? `${due}, if it is still open` : 'each day until it is settled',
    ...(look.length ? { look_again: `${look.length === 1 ? 'Row' : 'Rows'} ${look.join(', ')} read${look.length === 1 ? 's' : ''} like waiting on a person, a reply, a date or a live step: confirm with that --waits instead, or nothing brings ${look.length === 1 ? 'it' : 'them'} back` } : {}) };
  if (args['dry-run']) return { outcome: 'DRY_RUN', ...answer };
  const result = context.store.mutate('parent', parentDoc.parent_issue, { writer, change: doc => {
    const kept = isObject(doc.private?.row_checks) ? doc.private.row_checks : {};
    const checks = new TaskChecks({ rows: read.rows, stored: kept[issue], created: page.created_at, now });
    checks.confirm(checks.rows.filter((row, at) => picked.includes(read.rows[at])), { waits, note });
    const facts = openEntry(doc, issue)?.diagnostics;
    const left = facts ? require('./programme-finding-facts.cjs').withoutRows(facts, picked.map(row => row.id), checks.facts().loose || 0) : null;
    return settleFinding({ ...doc, private: { ...doc.private, row_checks: { ...kept, [issue]: checks.stored() } } }, { code: CODE, issue, diagnostics: left }, now, factsReady(context.binding));
  } });
  return { ...written(result), ...answer };
}

// ---- what a list or a takeover says ----

// The earlier answers on the rows of a listed finding, for the attention list: { confirmed_before } or {}.
function confirmedBefore(parent, entry) {
  if (entry.code !== CODE) return {};
  const groups = (readGroups(parent.private?.row_checks?.[entry.issue]) || []).filter(group => !['build', ...UNANSWERED].includes(group.waits));
  return groups.length ? { confirmed_before: groups.map(({ at, waits, note, rows }) => ({ at, waits: WAITS[waits], rows: rows.map(([id]) => id || 'no number'), ...(note ? { reason: note } : {}) })) } : {};
}

// Every task with rows to check, once, for a controller that takes over: the lines, from the parent document alone. Rows
// confirmed as waiting to be built are a count. A task no refresh has looked at is said, never counted as having none.
function takeoverLines(parent, binding, command) {
  if (!readersReady(binding, ROW_CHECKS_READERS_SINCE)) return [`Open rows with no check on record: not looked for, since that needs the binding's min_toolkit at ${ROW_CHECKS_READERS_SINCE} or later (refresh governance raises it)`];
  const kept = isObject(parent.private?.row_checks) ? parent.private.row_checks : {};
  const built = Object.entries(kept).map(([issue, stored]) => [Number(issue), readGroups(stored)]);
  const count = new Map(built.map(([issue, groups]) => [issue, groups ? groups.filter(group => group.waits === 'build').reduce((sum, group) => sum + group.rows.length, 0) : 0]));
  const due = parent.outcomes.map(({ issue }) => openEntry(parent, issue)).filter(Boolean);
  const unseen = parent.outcomes.map(({ issue }) => issue).filter(issue => !openEntry(parent, issue) && (kept[issue] === undefined || readGroups(kept[issue])?.some(group => group.waits === UNSEEN)));
  if (unseen.length && unseen.length === parent.outcomes.length) return ['Open rows with no check on record: not looked for yet: the next complete refresh does'];
  const waiting = [...count].filter(([, n]) => n);
  const broken = built.filter(([, groups]) => !groups).map(([issue]) => `#${issue}`);
  const total = waiting.reduce((sum, [, n]) => sum + n, 0);
  return [`Open rows with no check on record ${UNCHECKED_FOR}, as of the last refresh: ${due.length ? `on ${plural(due.length, 'task')}; tick, reword or confirm each (${command} --issue <n> --confirm <rows> --waits <build|person|reply|date|live> --reason <why>, and --due <day> with date)` : unseen.length ? 'none on the tasks it looked at' : 'none'}`,
    ...due.map(entry => `- #${entry.issue}: ${require('./programme-finding-facts.cjs').factsText(entry) || 'the rows were not kept: the next refresh names them'}`),
    ...(unseen.length ? [`Not looked at yet: ${plural(unseen.length, 'task')} (${unseen.slice(0, NAMED).map(issue => `#${issue}`).join(', ')}${unseen.length > NAMED ? ` and ${unseen.length - NAMED} more` : ''}); the next complete refresh does`] : []),
    ...(total ? [`Rows confirmed as waiting to be built, not listed: ${total} (${waiting.map(([issue, n]) => `#${issue}: ${n}`).join(', ')})`] : []),
    ...(broken.length ? [`The checks on record of ${broken.join(', ')} do not read, so the next refresh lists those rows again`] : [])];
}

module.exports = Object.freeze({ CHECK_DAYS, CODE, dayOf, RowCheckPass, TaskChecks, WAITS, argsProblem, confirmRows, confirmedBefore, gateRows, openRows, readsWaiting, rowWaits, rowWaitsValid, rowsHeard, rowsKnownTo, rowsWaiting, takeoverLines });
