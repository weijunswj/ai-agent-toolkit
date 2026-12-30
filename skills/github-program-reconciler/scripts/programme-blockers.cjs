'use strict';

// Readable blockers (INT-TK421-1425): a blocker a check can read names what it waits on in one of five
// clauses, then `: ` and free text:
//   task #<n>: ...                     met when issue #n is closed (completed or not planned)
//   task #<n> row <id>: ...            met when that DONE WHEN row of #n is ticked (#1808 row 49); <id> is the number
//                                      its page gives the row, or the row's bold label
//   pr #<n>: ...                       met when pull request #n is merged
//   toolkit <x.y.z>: ...               met when the Toolkit version read is at or above x.y.z (the sweep
//                                      reads this repository's main; the controller's turn-end read the
//                                      copy the app loads for a new chat)
//   owner #<n> after <YYYY-MM-DD>: ... met when #n has an owner record (decision-history ownerRecords) from an account
//                                      that can write here, made that day or later (a UTC day, as the
//                                      record's GitHub time reads: 07:30 in Singapore on the 29th is the 28th)
// A blocker holds the whole task, or only the part of it named before the colon (#1808 row 118):
//   <clause> holds row 5: ...          these DONE WHEN rows of the task itself, by number (`holds rows 5, 6`)
//   <clause> holds the owner test: ... the owner's test of it
// Anything else is unreadable, holds the whole task and comes back for a hand recheck each day. The reader is
// default-deny over exactly this subset: lower-case clause words, single spaces, ASCII digits, a real date and text
// after the colon; nothing else is inferred from free text but the lane's own slot waits (slotWait). Pure
// functions only: the facts are read by the caller (the sweep, or the status read) and passed in.

const { firstCounted } = require('./writer-standing.cjs');

// What a blocker holds, after its clause: rows of its own task by number, or the owner's test.
const HOLDS = '(?: holds (?:rows? (?<rows>[1-9][0-9]{0,3}(?:, [1-9][0-9]{0,3}){0,29})|(?<owner>the owner test)))?';
const clause = (kind, head) => Object.freeze({ kind, pattern: new RegExp(`^${head}${HOLDS}: \\S`) });
const CLAUSES = Object.freeze([
  clause('task', 'task #(?<n>[1-9][0-9]{0,8})(?: row (?<row>[^\\s:](?:[^:]{0,118}?[^\\s:])??))?'),
  clause('pr', 'pr #(?<n>[1-9][0-9]{0,8})'),
  clause('toolkit', 'toolkit (?<version>(?:0|[1-9][0-9]{0,3})\\.(?:0|[1-9][0-9]{0,4})\\.(?:0|[1-9][0-9]{0,5}))'),
  clause('owner', 'owner #(?<n>[1-9][0-9]{0,8}) after (?<day>[0-9]{4}-[0-9]{2}-[0-9]{2})'),
]);
// Records are posted from the owner's login whoever decided, so which writer posted one proves nothing; a comment
// from an account that cannot write here is no record at all.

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

// Control characters, line and paragraph separators, a byte order mark, zero-width and direction marks:
// none belongs in a one-line blocker, and each can make the text read differently.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/;

// What one blocker waits on and holds: { kind, target, row?, after?, holds? }, or null when no check can read it.
// `row` is the id as written (a number or a label); `holds` is { rows: [number] } or { owner_test: true }, and is
// absent when the blocker holds the whole task.
function blockerWait(text) {
  if (typeof text !== 'string' || text.length > 500 || UNSAFE.test(text)) return null;
  for (const { kind, pattern } of CLAUSES) {
    const found = pattern.exec(text)?.groups;
    if (!found) continue;
    const rows = found.rows ? found.rows.split(', ').map(Number) : null;
    // A row held twice, or a `holds` the reader could only take as part of a label, is no clause.
    if ((rows && new Set(rows).size !== rows.length) || / holds\b/.test(found.row || '') || (kind === 'owner' && !realDate(found.day))) return null;
    return { kind, target: kind === 'toolkit' ? found.version : Number(found.n), ...(found.row ? { row: found.row } : {}), ...(found.day ? { after: found.day } : {}),
      ...(rows ? { holds: { rows } } : found.owner ? { holds: { owner_test: true } } : {}) };
  }
  return null;
}

// What a readable blocker waits on, as a short phrase: `task #n`, `task #n row 5`, `pr #n`, `toolkit x.y.z` or
// `owner #n after YYYY-MM-DD`; and the part of the task it holds: `row 5`, `rows 5, 6` or `the owner test`.
function waitPhrase(wait) {
  if (wait.kind === 'owner') return `owner #${wait.target} after ${wait.after}`;
  return wait.kind === 'toolkit' ? `toolkit ${wait.target}` : `${wait.kind} #${wait.target}${wait.row ? ` row ${wait.row}` : ''}`;
}
function heldPhrase(holds) {
  return holds.owner_test ? 'the owner test' : `row${holds.rows.length === 1 ? '' : 's'} ${holds.rows.join(', ')}`;
}

// The first reason a blocker gives (its text after the clause, or all of it without one, up to the first ";"
// or full stop) when that reason is a wait for a build slot, a free lane or the pick order (#1808 row 63,
// owner, 14 Dec 2026), in one of these shapes: slots or lanes that are full or in use ("build slots are
// full", "build slots: all in use", "all 6 non-v4 build slots are in use", "the gate lanes are full", "full again",
// "full until a G1 finishes"), a slot or lane cap reached ("build slot cap of 9 reached"), slots that go by the pick
// order or queue number or a wait for it, no free slot ("no slot yet"), a wait for a free slot or lane ("next G1 waits
// for a free slot"), or a start in one or when one frees ("its G1 starts when a build slot frees"). Default-deny: the
// slot, lane or pick-order word must end its phrase ("waits for the slot reader", "waits for the next slot by the pick
// order redesign" and "no lane for OpenCode until ..." are no slot waits), and only that first reason is read, so a real
// prerequisite that mentions a slot later ("lands first; that frees a build slot") holds.
// Each part of the reason, split at a comma, a dash or a bracket, is read by itself (slotParts; #1808 rows 227, 228):
// "build slots are full, its G1 starts when one frees" is a slot wait, while "lanes are busy, #2092 must land first",
// "lanes are busy - another task must land first" and "waits for the pick order (the redesign in #1678)" hold. A part
// may also be a count of what fills the slots (FILLED in a bracket, TALLY anywhere), never the only one.
const COUNT = String.raw`(?:(?:all|every|the) )?(?:[0-9]{1,3}(?:/[0-9]{1,3}| of [0-9]{1,3})? )?`;
const SLOT = String.raw`(?:non-[a-z0-9]+ )?(?:(?:next|free|open|build|gate) )*(?:slots?|lanes?)`;
const ORDER = String.raw`(?:(?:the|its) )?(?:pick order|queue numbers?)`;
const BY_ORDER = String.raw` (?:by|in) ${ORDER}$`;
const SLOT_ENDS = String.raw`(?=$|${BY_ORDER}| (?:after|when|frees?|opens?|is free|free|open|left|available|yet|now)\b)`;
// After full slots or lanes: only when ("again", "right now"), the pick order, or until a gate ends; never a task or PR.
const FULL_ENDS = String.raw`(?=$|${BY_ORDER}| (?:again|(?:right )?now)$| until (?:a|an|one|the next) (?:G[0-9]|build|gate|slice)s? (?:finishes|ends|lands|frees(?: up)?)$)`;
const SUBJECT = String.raw`(?:(?:its|this task's|the|a|new|next) )*(?:(?:G[0-9]|build|slice|gate|task)s? )*`;
const SLOT_REASON = [
  new RegExp(String.raw`^${COUNT}${SLOT}(?::| (?:are|is|were|stay|stays|remain|remains))? (?:all |still )?(?:full|in use|taken|busy|occupied|at capacity)${FULL_ENDS}`, 'i'),
  new RegExp(String.raw`^(?:the )?(?:build )?(?:slot|lane) (?:cap|limit)(?: of [0-9]{1,3})? (?:is )?(?:reached|hit)$`, 'i'),
  new RegExp(String.raw`^(?:${COUNT}${SLOT} (?:go|goes) by |(?:waits?|waiting) (?:for|on) (?:its turn in )?|by |in |next in )${ORDER}$`, 'i'),
  new RegExp(String.raw`^no (?:(?:free|open) (?:build )?(?:slots?|lanes?)(?=$| (?:until|yet|now|left|available)\b)|(?:build )?(?:slots?|lanes?) (?:(?:free|open|left|available)(?: yet| now)?|yet|right now)$)`, 'i'),
  new RegExp(String.raw`^${SUBJECT}(?:waits?|waiting|queued) (?:for|on) (?:a |an |the |the next )?${SLOT}${SLOT_ENDS}`, 'i'),
  new RegExp(String.raw`^${SUBJECT}(?:starts?|runs?|builds?|goes) (?:in|into|at|with) (?:a |an |the |the next )?${SLOT}${SLOT_ENDS}`, 'i'),
  new RegExp(String.raw`^${SUBJECT}(?:starts?|runs?) when (?:a |an |the |the next )?(?:${SLOT}|one) (?:frees(?: up)?|opens|is free)$`, 'i'),
];
// How many of the slots are taken ("9 of 9", "all 6 in use").
const TALLY = /^(?:(?:all )?[0-9]{1,3}(?:\/[0-9]{1,3}| of [0-9]{1,3})? (?:full|in use|taken|busy)|all [0-9]{1,3}|[0-9]{1,3}(?:\/| of )[0-9]{1,3})$/i;
// What fills them, in a bracket: a count or a list of pull requests or builds, and nothing but such words after it
// ("9 of 9 with the fix rounds", "7 PRs plus the #1047 and #1808 builds", "PRs 1958, 1960 and builds on #1585").
const FILLED = /^(?:(?:all |the )?[0-9]{1,3}(?:\/[0-9]{1,3}| of [0-9]{1,3})?|(?:PRs|builds(?: on)?) #?[0-9]{1,6})(?:,? (?:and|plus|with|the|on|of|PRs?|builds?|gates?|slices?|lanes?|slots?|fix rounds?|full|in use|taken|busy|G[0-9]s?|#?[0-9]{1,6}))*$/i;
// A comma that only goes on with a list of numbers ("after #1030, #2044 and #2050 land") ends no part.
const COMMA = /(?<!#[0-9]{1,6}),|,(?!\s*(?:and )?#[0-9]{1,6}(?:,? and #[0-9]{1,6})?(?: (?:land|merge|finish|close))?\s*(?:,|$))/;
const DASH = /\s-+|\s*[\u2013\u2014]\s*/;
const CLAUSE_HEAD = /^(?:task #[1-9][0-9]{0,8}(?: row [^:]+)?|pr #[1-9][0-9]{0,8}|toolkit [0-9.]+|owner #[1-9][0-9]{0,8} after [0-9-]+)(?: holds [^:]+)?: /;

// The parts of a reason: its words split at commas and dashes, and each bracket's, without a bracket that only says what
// fills the slots.
function slotParts(reason) {
  const brackets = [];
  const words = reason.replace(/ ?\(([^()]*)\)/g, (whole, inside) => { if (!FILLED.test(inside.trim())) brackets.push(inside); return ''; });
  return [words, ...brackets].flatMap(piece => piece.split(COMMA)).flatMap(piece => piece.split(DASH)).map(part => part.trim()).filter(Boolean);
}

function slotWait(text) {
  if (typeof text !== 'string' || text.length > 500 || UNSAFE.test(text)) return false;
  const parts = slotParts(text.replace(CLAUSE_HEAD, '').split(/;|\.(?:\s|$)/)[0]);
  const waits = part => SLOT_REASON.some(pattern => pattern.test(part));
  // A bracket left open or nested is not read.
  return parts.some(waits) && parts.every(part => !/[()]/.test(part) && (waits(part) || TALLY.test(part)));
}

// Whether one blocker is the lane's own wait, never a prerequisite (INT-TK421-1675, -1702; #1808 row 63): a
// readable `task #<n>` naming the task itself (`issue`) or the programme's parent (`parent`), which cannot
// be met while the task is open, or any blocker, whatever it names, whose first reason is a wait for a build
// slot, a free lane or the pick order (slotWait). On 14 Dec 2026 six tasks read Blocked on "pr #2092: build
// slots are full; a new G1 build starts in the next free slot by the pick order".
function laneWait(text, { issue = null, parent = null } = {}) {
  const wait = blockerWait(text);
  return (wait?.kind === 'task' && [issue, parent].some(number => Number.isSafeInteger(number) && number === wait.target)) || slotWait(text);
}

// One blocker checked against the facts read: 'met', 'unmet', 'dead' (it can never be met: the pull request was closed
// unmerged, what it names does not exist here, or the row left its page, moved to another task or was left unticked on a closed one; `why` says which),
// 'lane' (the lane's own wait, laneWait, given the task's `issue` and `parent` in `own`: nothing is read for it and it
// holds nothing), 'unknown' (a fact could not be read) or 'unreadable' (no clause, no version file to read a
// release from, or the page cannot say which row it names). `facts` answers:
//   issue(n)          { state, reason? } | null (no such issue) | undefined (not read)
//   row(n, id)        { state: 'ticked' | 'open' | 'gone' | 'unsure', why? } | null (no such issue) | undefined (not read)
//   pr(n)             { merged, closed } | null (no such pull request) | undefined (not read)
//   version()         'x.y.z' | null (no version to read here) | undefined (not read)
//   ownerSince(n, d)  true | false | null (no such issue) | undefined (not read)
// `compare` orders two versions (-1, 0, 1). One whose clause is met still waits while its words name something else that is
// not there (alsoNamed), so the board, the pick, the turn end and the pass that takes met blockers out read one answer.
function checkBlocker(text, facts, compare, own = {}) {
  const read = checkClause(text, facts, compare, own);
  return read.result === 'met' ? { ...read, ...alsoNamed(text, read, facts, compare, own) } : read;
}

// The rows, and the issues and pull requests, a blocker's words name after its clause: `row 5`, `rows 5, 6 and 7`, `#7`, `PRs 7/8`.
const LIST = String.raw`([1-9][0-9]{0,8}(?:(?:, (?:and |or )?| (?:and|or|&|\+) |[/+])#?[1-9][0-9]{0,8}){0,29})\b`;
const ROW_WORDS = new RegExp(String.raw`\brows? #?${LIST}`, 'gi');
const NUMBER_WORDS = new RegExp(String.raw`(?:#|\b(?:PRs?|pull requests?|tasks?|issues?)[ -]?#?)${LIST}`, 'gi');
// A decision record in brackets says where the wait was settled, so it is no thing to wait for: `(INT-TK1-23)`, `(see its list, INT-TK1-23)`.
const wordsOf = text => text.slice(text.indexOf(': ') + 2).replace(/\([^()]{1,200}\)/g, cited => cited.replace(/([(,] ?)[A-Z]{2,12}-[A-Z]{1,6}[0-9]{1,9}-[0-9]{1,9}\b/g, '$1'));
const numbersIn = (words, pattern) => [...new Set([...words.matchAll(pattern)].flatMap(match => match[1].match(/[0-9]+/g).map(Number)))];
// The issues and pull requests they name besides the one waited on, the task itself and the parent.
const othersNamed = (text, { target }, { issue = null, parent = null } = {}) => numbersIn(wordsOf(text), NUMBER_WORDS).filter(n => ![target, issue, parent].includes(n));

// Whether they name any of what alsoNamed looks up, for a reader that holds no facts: it leaves such a wait to the pass.
const LINK_WORDS = /https?:\/\/|[\w.-]\/[\w.-]{1,100}#[0-9]|(?<![-0-9])[1-9][0-9]{0,8}(?: ?[-\u2013] ?| to | through )#?[1-9][0-9]{0,8}(?![-0-9])/;
const RELEASE_WORDS = /\bv?([0-9]{1,4}\.[0-9]{1,5}\.[0-9]{1,6})\b/gi;
const DAY_WORDS = /\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/g;
const namesMore = (text, wait, own) => [LINK_WORDS, RELEASE_WORDS, DAY_WORDS].some(pattern => wordsOf(text).search(pattern) >= 0)
  || othersNamed(text, wait, own).length > 0 || Boolean(wait.row && numbersIn(wordsOf(text), ROW_WORDS).some(row => String(row) !== wait.row));

// What of that, or of the releases, days and links they name, is not over, as { result, why }, else {}. The failure it
// prevents: "task #5: after #5 and #7" ended with #5 alone, so the work behind it started too early (#1808 row 392).
function alsoNamed(text, wait, facts, compare, own) {
  const words = wordsOf(text), left = (what, result = 'unmet') => ({ result, why: `its words also name ${what}` });
  if (LINK_WORDS.test(words)) return left('a link, another repository or a range of numbers, which no check reads here', 'unreadable');
  for (const row of wait.row ? numbersIn(words, ROW_WORDS) : []) {
    if (['open', 'unsure'].includes(facts.row(wait.target, String(row))?.state)) return left(`row ${row}, which #${wait.target} does not show as done`);
  }
  for (const n of othersNamed(text, wait, own)) {
    const task = facts.issue(n), pr = task === null ? facts.pr(n) : null;
    if (task === undefined || pr === undefined) return left(`#${n}, which could not be read`, 'unknown');
    if (!task && !pr?.merged && (!pr || pr.closed)) return left(`#${n}, which ${pr ? 'was closed unmerged' : 'is not here'}`, 'unreadable');
    if (task ? task.state !== 'closed' : !pr.merged) return left(`#${n}, which is still open`);
  }
  for (const [, version] of words.matchAll(RELEASE_WORDS)) {
    const running = facts.version();
    if (!running || compare(running, version) < 0) return left(`release ${version}, which ${running ? 'is not live' : 'could not be read'}`, running ? 'unmet' : running === null ? 'unreadable' : 'unknown');
  }
  const day = (words.match(DAY_WORDS) || []).find(named => named > facts.today?.());
  return day ? left(`${day}, which is still to come`) : {};
}

function checkClause(text, facts, compare, own) {
  const wait = blockerWait(text);
  if (laneWait(text, own)) return { text, ...wait, result: 'lane' };
  if (!wait) return { text, result: 'unreadable' };
  const fact = wait.row ? facts.row(wait.target, wait.row) : wait.kind === 'task' ? facts.issue(wait.target) : wait.kind === 'pr' ? facts.pr(wait.target)
    : wait.kind === 'toolkit' ? facts.version() : facts.ownerSince(wait.target, wait.after);
  if (fact === undefined) return { text, ...wait, result: 'unknown' };
  // What does not exist is never met; with no version file to read, a release is unreadable here, not missing.
  if (fact === null) return { text, ...wait, ...(wait.kind === 'toolkit' ? { result: 'unreadable' } : { result: 'dead', why: wait.kind === 'pr' ? `there is no pull request #${wait.target} here` : wait.kind === 'owner' ? `there is no #${wait.target} here` : `#${wait.target} is no task here` }) };
  if (wait.row) return { text, ...wait, result: { ticked: 'met', open: 'unmet', gone: 'dead', unsure: 'unreadable' }[fact.state], ...(fact.why ? { why: fact.why } : {}) };
  if (wait.kind === 'pr' && fact.merged !== true && fact.closed === true) return { text, ...wait, result: 'dead', why: `PR #${wait.target} was closed unmerged` };
  const met = wait.kind === 'task' ? fact.state === 'closed' : wait.kind === 'pr' ? fact.merged === true
    : wait.kind === 'toolkit' ? compare(fact, wait.target) >= 0 : fact === true;
  return { text, ...wait, ...(wait.kind === 'toolkit' && !met ? { installed: fact } : {}), result: met ? 'met' : 'unmet' };
}

// One row of a task page as a blocker names it: { state, number?, why? }, read from the rows the closing check reads
// (programme-rows.cjs `pageRows`, passed in, not required back). 'ticked' only for a row the page shows settled on this task; 'gone' for one that is not
// on the page under that name, was dropped, moved to another task, or is unticked on a closed task, so a renamed or
// removed row never reads met; 'unsure' when the page cannot be read for certain, gives its rows no numbers (a place
// moves when a row is added) or has two rows of that name.
function rowOn(page, issue, id, pageRows) {
  const numeric = /^[1-9][0-9]{0,3}$/.test(id);
  // The label of a finished row that moved off the page is only in its copy, which the reader takes the task for.
  const read = numeric ? pageRows(page.body) : pageRows(page.body, issue);
  if (read.unreadable) return { state: 'unsure', why: `#${issue}: ${read.unreadable}` };
  if (numeric && !read.numbered && read.rows.length) return { state: 'unsure', why: `the rows of #${issue} have no numbers yet` };
  const words = text => String(text || '').replace(/\s+/g, ' ').trim().replace(/[:.]$/, '').toLowerCase();
  const named = read.rows.filter(row => (numeric ? row.id === Number(id) : row.label && [words(row.label), words(row.label.replace(/ \([^()]*\):?$/, ''))].includes(words(id))));
  if (named.length > 1) return { state: 'unsure', why: `#${issue} has ${named.length} rows named ${id}` };
  const [row] = named;
  if (!row && !numeric && read.rows.some(entry => entry.copy)) return { state: 'unsure', why: `#${issue} has no row ${id}, and finished rows moved off its page whose words cannot be read: name the row by its number` };
  if (!row) return { state: 'gone', why: `#${issue} has no row ${id}` };
  const number = row.id === null ? {} : { number: row.id };
  if (row.moved) return { state: 'gone', ...number, why: `row ${id} of #${issue} moved to #${row.moved}` };
  if (row.dropped) return { state: 'gone', ...number, why: `row ${id} of #${issue} was dropped` };
  if (row.settled) return { state: 'ticked', ...number };
  return page.state === 'closed' ? { state: 'gone', ...number, why: `#${issue} closed with row ${id} unticked` } : { state: 'open', ...number };
}

// Whether a record names a task (`#<n>`), in its topic or its words.
const namesTask = (entry, number) => new RegExp(`(?<![\\w/#-])#${number}(?![0-9])`).test(`${entry.tag || ''}\n${entry.text}`);
// Whether a record is of that day or later, names task `naming` and is `record`, each where given.
const since = (day, naming, record) => entry => utcDay(entry.created_at) >= day && (naming === null || namesTask(entry, naming)) && (record === null || entry.record === record);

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
// version file is read. `pageRows` reads the rows of a page (programme-rows.cjs; with the task named, programme-moved-rows.cjs rowReader). A read that fails is undefined (not read); a missing (404) or deleted (410)
// issue, pull request or version file null. An error whose code is in `stops` (a pass stop) is never swallowed.
class BlockerFacts {
  constructor({ request, repository, prefix, history, readComments, issues = new Map(), comments = new Map(), version = null, stops = new Set(), pageRows, now = () => new Date().toISOString() }) {
    Object.assign(this, { request, repository, prefix, history, readComments, seenIssues: issues, seenComments: comments, versionOf: version, stops, pageRows, today: () => utcDay(now()) });
    this.cache = new Map();
    this.parsed = new Map();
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

  // One row of task n as a blocker names it (rowOn), from the page the caller read whole, else one read of it.
  row(n, id) {
    return this.once(`row ${n} ${id}`, () => {
      const page = this.page(n);
      return page && rowOn(page, n, id, this.pageRows);
    });
  }

  page(n) {
    return this.once(`page ${n}`, () => {
      const seen = this.seenIssues.get(n);
      if (typeof seen?.body === 'string' && seen.complete !== false) return { state: seen.state, body: seen.body };
      const read = this.get(`issues/${n}`);
      if (read === undefined) return undefined;
      return read && !read.pull_request ? { state: read.state, body: String(read.body || '') } : null;
    });
  }

  get(endpoint) {
    const response = this.request('GET', `repos/${this.repository}/${endpoint}`);
    // A deleted issue answers 410: gone, as a missing one, as the programme's issue reader takes both.
    if (response.status === 404 || response.status === 410) return null;
    return response.status === 200 ? response.json : undefined;
  }

  issue(n) {
    return this.once(`issue ${n}`, () => {
      const read = this.seenIssues.get(n) || this.get(`issues/${n}`);
      if (read === undefined) return undefined;
      return read && !read.pull_request && !read.is_pull_request ? { state: read.state, reason: String(read.state_reason || '').toLowerCase() } : null;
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
      let version = null;
      try { version = JSON.parse(Buffer.from(String(read.content || ''), 'base64').toString('utf8'))?.version; } catch { /* a file that is no JSON names no version, however often it is read */ }
      return /^\d+\.\d+\.\d+$/.test(String(version || '')) ? version : null;
    });
  }

  // The owner records on issue n that `wanted` takes, newest first, or with `reader` the ownerReplacements; undefined when there
  // is no such issue: its comments fail to read each time, so only the issue itself tells that from a read to try again.
  said(n, wanted, reader = 'ownerRecords') {
    let read = this.seenComments.get(n);
    try { read ||= this.readComments(n); } catch (error) { if (this.stops.has(error.code) || this.get(`issues/${n}`) !== null) throw error; return undefined; }
    const key = `${reader} ${n}`;
    if (this.parsed.get(key)?.read !== read) this.parsed.set(key, { read, records: this.history[reader](n, read, { repo: this.repository, prefix: this.prefix }) });
    return this.parsed.get(key).records.filter(({ entry }) => wanted(entry)).sort((a, b) => Date.parse(b.entry.created_at) - Date.parse(a.entry.created_at));
  }

  // The newest of them by an account that can write here, or null; undefined as above.
  newest(n, wanted, reader) {
    const said = this.said(n, wanted, reader);
    if (!said) return undefined;
    const counted = firstCounted(said.map(({ comment }) => comment));
    return said.find(({ comment }) => comment === counted)?.entry ?? null;
  }

  // Whether there is one; null when there is no such issue.
  hasRecord(n, wanted) { const found = this.newest(n, wanted); return found === undefined ? null : found !== null; }

  // Whether issue n has an owner record made that day or later; with `naming`, one that names that task (`#<n>`); with
  // `record`, that very one; with `issues`, one that is not replaced (`replaced`).
  ownerSince(n, day, naming = null, record = null, issues = null) {
    const wanted = since(day, naming, record);
    return this.once(`owner ${n} ${day} ${naming} ${record} ${issues}`, () => this.hasRecord(n, entry => wanted(entry) && !(issues && this.replaced(entry.record, issues))));
  }

  // Whether the owner record `record` stands on one of `issues` and names every task in `named`: false too once another
  // owner record there replaced it (SUPERSEDES=).
  decided(record, issues, named) {
    return this.once(`decided ${record} ${issues} ${named}`, () => issues.some(n => this.hasRecord(n, entry => entry.record === record && named.every(number => namesTask(entry, number))))
      && !this.replaced(record, issues));
  }

  // The comment made after `after` that replaced `record` (ownerReplacements), or null: on `issues`, or on any task whose comments
  // this pass has read.
  replaced(record, issues, after = -Infinity) {
    const naming = [...this.seenComments].filter(([, list]) => list?.some(({ body }) => String(body).includes('SUPERSEDES=') && body.includes(record))).map(([n]) => n);
    let by = null;
    [...new Set([...issues, ...naming])].some(n => Boolean(by = this.newest(n, entry => entry.supersedes.includes(record) && Date.parse(entry.created_at) > after, 'ownerReplacements')));
    return by;
  }

  // What to write where the record an answer about task `issue` rests on is replaced: `record`, else the newest on `issues` that
  // names the task. '' where none is, or where that could not be read.
  replacedNote(record, issue, issues) {
    return this.once(`note ${record} ${issue} ${issues}`, () => {
      const [old] = issues.flatMap(n => (this.said(n, entry => (record ? entry.record === record : n === issue || namesTask(entry, issue))) || []).slice(0, 1)), by = old && this.replaced(old.entry.record, issues);
      return by ? `. ${old.entry.record} is named as replaced in ${by.url}: name the record that stands, or if none does, post the owner's decision as a new record and name that one` : '';
    }) ?? '';
  }

  // Whether the owner decision an answer given at `at` rests on still stands: a record that ownerSince could find then is there
  // and not replaced. An answer that names none may rest on any of those, so it ends too once one of them is replaced after it.
  stillDecided(n, day, naming, at, issues, record = null) {
    const then = Date.parse(at), wanted = entry => since(day, naming, record)(entry) && Date.parse(entry.created_at) <= then;
    return this.once(`still ${n} ${day} ${naming} ${at} ${issues} ${record}`, () => this.hasRecord(n, entry => wanted(entry) && !this.replaced(entry.record, issues)) === true
      && !this.said(n, wanted).some(({ entry }) => this.replaced(entry.record, issues, then)));
  }

  // Whether one of `records` was replaced after `at`.
  replacedSince(records, issues, at) { return this.once(`since ${records} ${issues} ${at}`, () => records.some(record => this.replaced(record, issues, Date.parse(at)))); }
}

// Why `reason` does not show that the owner keeps the task of this ready close open, or null when it does (#1808 row
// 148): any words used to end the finding until the next merge, with nothing to check them by. It names an owner record
// on the task, or one on the programme's parent that names the task (the parent gets owner records most days, about
// anything: PR 2211 G2 L1), no older than this finding, in a blocker's own words; `ownerSince(n, day, naming, record, issues)`
// is BlockerFacts.ownerSince: undefined when it could not be read, null when there is no such issue. `record`: the ID it names.
function keptOpenProblem(entry, reason, parentIssue, ownerSince, record = null) {
  const wait = blockerWait(reason);
  // A finding a later merge raised again is new since then, and an acknowledged one since it was first seen.
  const day = utcDay(entry.state === 'new' && !entry.due ? entry.changed_at : entry.first_seen);
  const form = `--reason "owner #${entry.issue} after ${day}: <why it stays open>"`;
  if (wait?.kind !== 'owner' || wait.holds) return `post their decision as an OWNER-DECISION record on #${entry.issue}, then give ${form}`;
  if (![entry.issue, parentIssue].includes(wait.target)) return `the record is read on #${entry.issue} or #${parentIssue}, not #${wait.target}`;
  if (wait.after < day) return `a record from before this finding (${day}) does not answer it: give ${form}`;
  const naming = wait.target === entry.issue ? null : entry.issue;
  const found = ownerSince(wait.target, wait.after, naming, record, [entry.issue, parentIssue]);
  if (found === undefined) return `the records on #${wait.target} could not be read, so nothing was written: run the command again`;
  if (found === null) return `there is no #${wait.target} here`;
  return found ? null : `#${wait.target} has no owner record${record ? ` ${record}` : ''} (a comment whose first line, or first under its topic, reads <record ID> OWNER-DECISION: <text>) since ${wait.after}${naming === null ? ' that is' : ` that names #${naming} and is`} not replaced`;
}

// Why no blocker of its task holds the work `finding` ({ code, issue, diagnostics }) waits for (#1808 rows 285 and 301),
// or null when one does: a second acknowledgement in a row, or a dispose while the fact still holds, puts that work off
// only for a wait a check reads as not met yet, that is near (farOff at `now`) and holds that very work (holdsWork).
// `entries` is what recheck read of its blockers, null when the check is missing and none for a task with no document;
// `left` what the task has left (splitWaits). One that could not be read is said as that, never as met or as none, and
// only when reading it could change the answer.
function putOffProblem(finding, entries, { left = {}, now }) {
  if (!entries) return `the blockers of #${finding.issue} could not be read, so nothing was written: run the command again`;
  const near = entries.filter(entry => ['unmet', 'unknown'].includes(entry.result) && !farOff(entry, now));
  if (holdsWork(finding, near.filter(entry => entry.result === 'unmet'), left)) return null;
  const said = (result, what, from = entries) => from.filter(entry => entry.result === result).map(entry => `${entry.kind ? `its blocker "${waitPhrase(entry)}"` : 'a blocker of it in free words'} ${typeof what === 'string' ? what : what(entry)}`);
  if (holdsWork(finding, near, left)) return `${said('unknown', 'could not be read, which says neither that it is met nor that it holds', near).join(' and ')}, so nothing was written: run the command again`;
  const little = entry => farOff(entry, now) || `holds only ${heldPhrase(entry.holds)}, and ${askedOf(finding, left, entry.holds)}`;
  return [...said('met', 'is met'), ...said('dead', 'can never be met'), ...said('lane', "is its lane's own wait"), ...said('unreadable', 'names nothing a check can read here'), ...said('unmet', little), ...said('unknown', little)].join(' and ') || `#${finding.issue} lists no blocker`;
}

// Why a wait is too far off to put work off for, or null: an owner's day that does not come within the day an
// acknowledgement lasts, or a release more than RELEASES_AHEAD past the installed one, or past the next major. The next
// release after main counts though the installed copy is a few behind.
const RELEASES_AHEAD = 10;
function farOff(entry, now) {
  if (entry.kind === 'owner') return entry.after > utcDay(new Date(now + 24 * 60 * 60 * 1000).toISOString()) ? 'waits for a day more than 24 hours away' : null;
  if (entry.kind !== 'toolkit' || !entry.installed) return null;
  const [wanted, installed] = [entry.target, entry.installed].map(version => version.split('.').map(Number));
  const step = wanted.findIndex((part, index) => part !== installed[index]);
  const far = wanted.some((part, index) => index >= step && part - (index === step ? installed[index] : 0) > (index ? RELEASES_AHEAD : 1));
  return far ? `waits for a release far past the installed ${entry.installed}` : null;
}

// The rows a finding asks for, or null when it asks for more than rows, or does not name them all.
function askedRows({ code, diagnostics }) {
  if (code !== 'ROWS_UNTICKED' || !diagnostics?.list?.length || diagnostics.more || diagnostics.list.some(entry => !entry.rows?.length || entry.more)) return null;
  return [...new Set(diagnostics.list.flatMap(entry => entry.rows))];
}
function askedOf(finding, left, holds) {
  const rows = askedRows(finding);
  if (rows) return `this finding asks for ${heldPhrase({ rows })}`;
  const unnamed = left.open === 0 || !holds.rows ? '' : !left.rows ? ' (which rows are open is not known here until the next refresh)' : left.rows.includes(0) ? ' (an open row has no number a blocker can name)' : '';
  return `this finding asks for more than that${unnamed}`;
}

// Whether these blockers hold the work a finding asks for: one that holds the whole task, or ones that hold a part and
// between them every row it names, or every row still open with no agent test owed, or the owner's test when that is all
// that is left. What is not known is never held: splitWaits guesses the other way, for builds.
function holdsWork(finding, entries, left) {
  if (entries.some(entry => !entry.holds)) return true;
  const held = new Set(entries.flatMap(entry => entry.holds.rows || [])), covers = rows => Boolean(rows?.length) && rows.every(row => held.has(row));
  if (covers(askedRows(finding))) return true;
  if (left.agent !== false) return false;
  return left.open === 0 ? finding.code !== 'ROWS_UNTICKED' && left.tested === false && entries.some(entry => entry.holds.owner_test) : covers(left.rows);
}

// The task's blockers, each with what a check reads in it (blockerWait; null for free text) and whether it
// is the lane's own wait (`lane`, laneWait: a `task #<n>` naming the task itself or
// the programme's parent `parent`, or a wait for a build slot, a free lane or the pick order, never a
// prerequisite, INT-TK421-1675, -1702; #1808 row 63). Without `parent` the parent's number is not read.
function blockerWaits(child, parent = null) {
  return (child.blockers || []).map(text => ({ text, wait: blockerWait(text), lane: laneWait(text, { issue: child.issue, parent }) }));
}

// Whether the part of the task a blocker holds still has something to hold (`left`, splitWaits).
function partStands(holds, left) {
  if (holds.owner_test) return left.open !== 0 || !left.tested;
  return left.open !== 0 && (!left.rows || holds.rows.some(row => left.rows.includes(row)));
}

// The task's blockers by what they hold now (#1808 row 118): { lane, holding, parts }.
//   lane      its lane's own waits, which hold nothing
//   holding   the blockers that hold the whole task: every blocker that names no part, or, with none of those, the
//             part blockers when together they leave nothing on the task that can start: every open row is held and no
//             agent UAT is owed, or every row is done and only the owner's test is left, held
//   parts     the part blockers that hold only their part, the rest of the task going on; a part that is done holds
//             nothing and is in neither
// `left` is what the task has left (programme-state.cjs taskLeft): { rows: [open row numbers, 0 for one with no number] or
// null when not known, open: how many rows are open, or null, tested: the owner's test is settled, agent: the agent owes
// a UAT }. With the open rows not known, as many held rows as open ones hold it: a build is never offered on a guess.
function splitWaits(child, parent = null, left = {}) {
  const waits = blockerWaits(child, parent);
  const lane = waits.filter(entry => entry.lane);
  const whole = waits.filter(entry => !entry.lane && !entry.wait?.holds);
  const parts = waits.filter(entry => !entry.lane && entry.wait?.holds && partStands(entry.wait.holds, left));
  if (whole.length) return { lane, holding: whole, parts };
  const rows = parts.filter(entry => entry.wait.holds.rows);
  const held = new Set(rows.flatMap(entry => entry.wait.holds.rows));
  const covered = rows.length && (left.rows ? left.rows.every(row => held.has(row)) : held.size >= (left.open ?? 0));
  const holding = left.agent ? [] : left.open === 0 ? parts : covered ? rows : [];
  return { lane, holding, parts: parts.filter(entry => !holding.includes(entry)) };
}

// What each blocker that holds only a part of the task adds to its row (#1808 row 118): which part waits, and on what;
// or, once an UNBLOCKED says its blockers are met, that the part is ready. '' with none.
function partsNote(parts, met) {
  return parts.map(({ wait }) => {
    const several = wait.holds.rows?.length > 1;
    return met ? `${heldPhrase(wait.holds)} ${several ? 'are' : 'is'} ready: ${waitPhrase(wait)} met` : `${heldPhrase(wait.holds)} ${several ? 'wait' : 'waits'} on ${waitPhrase(wait)}`;
  }).join('; ');
}

// What a row that is not BLOCKED says it waits on (#1808 row 266), from its blockers' own texts (`shown`, ready for the page): free
// text says itself what it waits for. Only a BLOCKED row says "Blocked", since that word means started and held.
function waitsOn(entries, shown) {
  return entries.map((entry, index) => {
    const text = shown(entry.text);
    return entry.wait ? `${index ? '' : 'waits on '}${text}` : index || /^waits? /i.test(text) ? text : `waits: ${text}`;
  }).join('; ');
}

module.exports = Object.freeze({ CLAUSES, blockerWait, waitPhrase, heldPhrase, laneWait, blockerWaits, splitWaits, utcDay, ROW_WORDS, namesMore, checkBlocker, recheck, putOffProblem, partsNote, waitsOn, keptOpenProblem, BlockerFacts });
