'use strict';

// ROWS_UNCHECKED: the open rows of an open task that nothing at work covers and nobody has checked for CHECK_DAYS
// (#1808 row 299). A row settled by an email, an owner decision or a live step has no merged pull request to say so, and
// no other check reads it: two such rows stood open for a month. One entry per task, never one per row, and it clears by
// the work alone: the row is ticked, reworded or confirmed as still open (`row-write --confirm`).
//
// When each row was last checked is kept in the parent document's private part, never on a page:
//   row_checks: { "<task>": [{ at, waits, note?, rows: [[id, digest], ...] }, ...] }
// `id` is the row's number (0: it has none), `digest` tells its words without holding them, and `waits` is what the
// controller said it waits on, or `seen` for a row nobody answered yet. A row that waits to be built (`build`) is left out
// until it is reworded; any other comes back every CHECK_DAYS. What does not read as written there counts as never checked.
// Older Toolkit copies keep the key as it is; it and the finding are written only once the binding's min_toolkit is at
// programme-readers.cjs ROW_CHECKS_READERS_SINCE.
//
// `pageRows` is programme-rows.cjs and `state` programme-state.cjs, both passed in: the state reads this module.

const crypto = require('node:crypto');
const childRows = require('./programme-child-rows.cjs');
const { ROW_CHECKS_READERS_SINCE, readersReady } = require('./programme-readers.cjs');

const CODE = 'ROWS_UNCHECKED';
const CHECK_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const NOTE_LIMIT = 200;
const SEEN = 'seen';
// What a confirmed row waits on, as --waits takes it.
const WAITS = Object.freeze({ build: 'to be built', person: 'on a person', reply: 'on a reply', date: 'on a date', live: 'on a live step' });
const AT_WORK = Object.freeze(['ASSIGNED', 'ACTIVE']);
const NEVER = new Date(0).toISOString();

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && Number.isFinite(Date.parse(value));
const digestOf = text => crypto.createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const openEntry = (parent, issue) => (parent.attention || []).find(entry => entry.code === CODE && entry.issue === issue && ['new', 'acknowledged'].includes(entry.state)) || null;

// Whether a row's own words, past what it says of its source in brackets, read as waiting on a person, a reply, a
// date or a live step. A guess, used only for the order of the list and a word of warning, never to leave a row out.
const WAITING = new RegExp([String.raw`^\W*owner(?:'s)?(?: own)? (?:UAT|test|check|step|answer|decision|OK)\b`, String.raw`\bowner UAT\b`,
  String.raw`\bwait(?:s|ing)? (?:for|on|until) (?:(?:the|an?|their|his|her) )?(?:owner|reply|answer|person|member|client|customer|vendor|provider|decision|approval|date|live|deploy|release|\d)`,
  String.raw`\bthe owner (?:confirms|picks|decides|answers|approves|chooses|agrees|tests|tries|runs|checks|reads)\b`, String.raw`\bon the owner's (?:\w+ )?(?:laptop|computer|phone|PC|desktop|account)\b`,
  String.raw`\b(?:by|sent an?|an?|the) e-?mail\b|\be-?mailed\b|\b(?:has|have|had) (?:not )?replied\b|\bno reply yet\b|\basked (?:them|the (?:member|client|customer|vendor|provider)|by e-?mail)\b`,
  String.raw`\b(?:not before|on or after|after|until|by) \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)`, String.raw`\bon live\b|\blive (?:step|check|run|test|proof|site)\b|\bgoes live\b|\bonce deployed\b|\bafter (?:the )?(?:deploy|go-live)`].join('|'), 'i');
const readsWaiting = text => WAITING.test(String(text).replace(/\*\*/g, '').replace(/\([^()]*\)/g, ' '));

// The open rows of a task as they stand: { rows: [{ id, text, placed? }] }, `id` null where no number names it and `placed` when
// it is only the row's place, or { unread } with why they are not known. A task with rows set keeps them in its document
// (`doc`); a box added by hand under them has no number, and `partly` says when the page could not be read for one.
function openRows({ body, doc, pageRows }) {
  const text = typeof body === 'string' ? body.replace(/\r\n/g, '\n') : null;
  const doubt = text === null ? null : childRows.unreadable(text);
  if (doc?.private?.rows) {
    const partly = text === null || Boolean(doubt);
    return { rows: [...pageRows.rowsLeft(doc.private.rows).map(item => ({ id: item.id, text: item.text })), ...(partly ? [] : childRows.openBoxes(text).map(box => ({ id: null, text: box.text })))], partly };
  }
  if (text === null) return { unread: 'its page was not read' };
  if (doubt) return { unread: `its page cannot be read for certain (${doubt})` };
  if (!/^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS /m.test(text)) return { rows: childRows.openBoxes(text) };
  const page = pageRows.pageRows(text);
  return page.unreadable ? { unread: page.unreadable } : { rows: page.rows.filter(row => !row.settled).map(({ id, text: words }) => ({ id, text: words })) };
}

// One task's stored groups, or null when nothing is kept for it or any of it does not read as written.
function readGroups(stored) {
  const group = value => isObject(value) && isTime(value.at) && (value.waits === SEEN || Object.hasOwn(WAITS, value.waits))
    && (value.note === undefined || typeof value.note === 'string') && Array.isArray(value.rows)
    && value.rows.every(row => Array.isArray(row) && row.length === 2 && Number.isSafeInteger(row[0]) && row[0] >= 0 && /^[0-9a-f]{12}$/.test(row[1]));
  return Array.isArray(stored) && stored.every(group) ? stored : null;
}

// One task's open rows with when each was last checked. On the first look a row is as old as its task, since nothing says
// when it was written; one that appears later is as new as the look that found it.
class TaskChecks {
  constructor({ rows, stored, created, now }) {
    this.now = Date.parse(now);
    const kept = readGroups(stored);
    const left = (kept || []).flatMap(({ at, waits, note, rows: list }) => list.map(([id, digest]) => ({ id, digest, at, waits, note })));
    const take = test => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]; };
    const check = found => ({ at: found.at, waits: found.waits, note: found.note });
    const fresh = { at: kept ? new Date(this.now).toISOString() : isTime(created) ? created : NEVER, waits: SEEN };
    this.rows = rows.map(({ id, text, placed = false }) => ({ id: id ?? 0, placed, text, digest: digestOf(text), check: null }));
    const match = (test, use = check) => { for (const row of this.rows.filter(entry => !entry.check)) { const found = take(old => test(old, row)); if (found) row.check = use(found); } };
    match((old, row) => old.id === row.id && old.digest === row.digest);
    // The same words at another place, or with a number given since. A row whose own number differs is another row.
    match((old, row) => old.digest === row.digest && (old.id === 0 || row.id === 0 || row.placed));
    // A reworded row. Rewording answers a listed one, so its days start again; one left out as waiting to be built is back
    // on the list, as old as that answer.
    match((old, row) => row.id > 0 && old.id === row.id, old => ({ at: old.waits === 'build' ? old.at : new Date(this.now).toISOString(), waits: SEEN }));
    for (const row of this.rows) row.check ??= fresh;
  }

  // Whether a row is to be checked again. A check dated in the future (a clock that was wrong) counts for nothing.
  due({ check }) {
    const age = this.now - Date.parse(check.at);
    return check.waits !== 'build' && !(age < CHECK_DAYS * DAY && age > -DAY);
  }

  confirm(rows, { waits, note }) { for (const row of rows) row.check = { at: new Date(this.now).toISOString(), waits, note }; }

  // The rows as stored: one group for each check, both in page order.
  stored() {
    const groups = [];
    for (const { id, digest, check } of this.rows) {
      const group = groups.find(entry => entry.at === check.at && entry.waits === check.waits && entry.note === check.note);
      if (group) group.rows.push([id, digest]);
      else groups.push({ at: check.at, waits: check.waits, ...(check.note === undefined ? {} : { note: check.note }), rows: [[id, digest]] });
    }
    return groups;
  }

  // The finding's facts for the due rows no number in `covered` names (programme-finding-facts.cjs), {} with none.
  facts(covered = new Set()) {
    const due = this.rows.filter(row => this.due(row) && !(row.id && covered.has(row.id)));
    const first = due.filter(row => row.check.waits !== SEEN || readsWaiting(row.text));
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
// holds every page. Null below the readers gate.
class RowCheckPass {
  static judge({ parent, docs, observed, now, binding, account, pageRows }) {
    return readersReady(binding, ROW_CHECKS_READERS_SINCE) ? new RowCheckPass({ parent, docs, observed, now, binding, account, pageRows }) : null;
  }

  constructor({ parent, docs, observed, now, binding, account, pageRows }) {
    this.before = isObject(parent.private?.row_checks) ? parent.private.row_checks : {};
    this.next = {};
    this.findings = [];
    const graph = observed.prGraph, listed = graph?.openListed || [];
    // Whose pull requests count is the graph's to say (openReferences): with the account unread, a person's may be missing.
    const prsRead = graph?.openComplete === true && account?.known !== false;
    const claimsOf = issue => listed.filter(pr => [...(graph.openReferences?.get(issue) || [])].includes(pr.number))
      .map(pr => pageRows.prClaims(pr.body, { parent: parent.parent_issue, repository: binding.repository }).claims.get(issue)).filter(Boolean);
    for (const { issue, class: kind } of parent.outcomes) {
      const page = observed.issues.get(issue), doc = docs.get(issue) || null;
      if (page === null || page?.state === 'closed' || (page === undefined && (['COMPLETED', 'RETIRED'].includes(kind) || ['DONE', 'RETIRED'].includes(doc?.lifecycle)))) continue;
      const read = openRows({ body: page?.body, doc: page === undefined ? null : doc, pageRows });
      const unread = [...(read.unread || read.partly ? ['page'] : []), ...(prsRead ? [] : ['prs'])];
      if (read.unread) {
        // What was known of its rows stands, said as not read this time.
        if (this.before[issue] !== undefined) this.next[issue] = this.before[issue];
        this.raise(issue, { ...(openEntry(parent, issue)?.diagnostics || {}), unread });
        continue;
      }
      const checks = new TaskChecks({ rows: read.rows, stored: this.before[issue], created: page.created_at, now });
      if (checks.rows.length) this.next[issue] = checks.stored();
      const { covered, gate } = atWork(issue, doc, claimsOf(issue), pageRows), facts = checks.facts(covered);
      if (Object.keys(facts).length || read.partly) this.raise(issue, { ...facts, ...(gate ? { gate: true } : {}), ...(unread.length ? { unread } : {}) });
    }
  }

  raise(issue, diagnostics) {
    this.findings.push({ code: CODE, issue, diagnostics, detail: require('./programme-finding-facts.cjs').factsText({ code: CODE, diagnostics }) });
  }

  get changed() { return !same(this.next, this.before); }
  // Whether the document still holds the checks this pass read. A row confirmed since then is a newer answer than this pass.
  current(doc) { return same(isObject(doc.private?.row_checks) ? doc.private.row_checks : {}, this.before); }
  folds(list, doc) {
    if (this.current(doc)) return list;
    const held = (doc.attention || []).filter(entry => entry.code === CODE).map(entry => entry.id);
    return list.map(fold => ({ ...fold, seen: (fold.seen || []).filter(finding => finding.code !== CODE), hold: [...(fold.hold || []), ...held] }));
  }

  // Puts the checks on the document being written: true when that changed it.
  put(doc) {
    if (!this.changed || !this.current(doc)) return false;
    const { row_checks: old, ...rest } = doc.private || {};
    doc.private = { ...rest, ...(Object.keys(this.next).length ? { row_checks: this.next } : {}) };
    return true;
  }
}

// ---- row-write --confirm ----

const CONFIRM = '--confirm <row numbers, as 3, 7-9, or words only one open row holds> --waits <build|person|reply|date|live> --reason <why>';

// What is wrong with a command line's use of --confirm and --waits, or null.
function argsProblem(args) {
  if (args.confirm === undefined) return args.waits === undefined && args.reason === undefined ? null : '--waits and --reason go with row-write --confirm.';
  if (!Object.hasOwn(WAITS, args.waits ?? '') || !args.reason) return `row-write needs ${CONFIRM}.`;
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
  const { issue, waits } = args, note = args.reason.trim();
  if (!readersReady(context.binding, ROW_CHECKS_READERS_SINCE)) throw new ProgrammeError('READERS_NOT_READY', `A row is confirmed only once every Toolkit copy here can read it: the binding's min_toolkit must be ${ROW_CHECKS_READERS_SINCE} or later (now ${context.binding?.min_toolkit || 'not set'}). Nothing was written.`);
  if (!parentDoc.outcomes.some(outcome => outcome.issue === issue)) throw refuse(`#${issue} is not a task of this programme`);
  const [error] = screen(note, 'the reason');
  if (error) throw refuse(`The reason was not taken: ${error}`);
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
  const answer = { issue, waits, confirmed: shown, back: waits === 'build' ? 'once it is reworded; until then a takeover counts it' : `${new Date(Date.parse(now) + CHECK_DAYS * DAY).toISOString().slice(0, 10)}, if it is still open`,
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
  const groups = (readGroups(parent.private?.row_checks?.[entry.issue]) || []).filter(group => !['build', SEEN].includes(group.waits));
  return groups.length ? { confirmed_before: groups.map(({ at, waits, note, rows }) => ({ at, waits: WAITS[waits], rows: rows.map(([id]) => id || 'no number'), ...(note ? { reason: note } : {}) })) } : {};
}

// Every task with rows to check, once, for a controller that takes over: the lines, from the parent document alone. Rows
// confirmed as waiting to be built are a count. What nothing has judged is said, never shown as none.
function takeoverLines(parent, binding, command) {
  if (!readersReady(binding, ROW_CHECKS_READERS_SINCE)) return [`Open rows with no check on record: not looked for, since that needs the binding's min_toolkit at ${ROW_CHECKS_READERS_SINCE} or later (refresh governance raises it)`];
  if (!isObject(parent.private?.row_checks)) return ['Open rows with no check on record: not looked for yet: the next complete refresh does'];
  const built = Object.entries(parent.private.row_checks).map(([issue, stored]) => [Number(issue), readGroups(stored)]);
  const count = new Map(built.map(([issue, groups]) => [issue, groups ? groups.filter(group => group.waits === 'build').reduce((sum, group) => sum + group.rows.length, 0) : 0]));
  const due = parent.outcomes.map(({ issue }) => openEntry(parent, issue)).filter(Boolean);
  const waiting = [...count].filter(([, n]) => n);
  const broken = built.filter(([, groups]) => !groups).map(([issue]) => `#${issue}`);
  const total = waiting.reduce((sum, [, n]) => sum + n, 0);
  return [`Open rows with no check on record for ${CHECK_DAYS} days, as of the last refresh: ${due.length ? `on ${plural(due.length, 'task')}; tick, reword or confirm each (${command} --issue <n> --confirm <rows> --waits <build|person|reply|date|live> --reason <why>)` : 'none'}`,
    ...due.map(entry => `- #${entry.issue}: ${require('./programme-finding-facts.cjs').factsText(entry) || 'the rows were not kept: the next refresh names them'}`),
    ...(total ? [`Rows confirmed as waiting to be built, not listed: ${total} (${waiting.map(([issue, n]) => `#${issue}: ${n}`).join(', ')})`] : []),
    ...(broken.length ? [`The checks on record of ${broken.join(', ')} do not read, so the next refresh lists those rows again`] : [])];
}

module.exports = Object.freeze({ CHECK_DAYS, CODE, RowCheckPass, TaskChecks, WAITS, argsProblem, confirmRows, confirmedBefore, gateRows, openRows, readsWaiting, takeoverLines });
