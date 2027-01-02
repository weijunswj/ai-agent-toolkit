'use strict';

// The `Rows:` line (the #1540 plan 5.1, #1599 slice 6, INT-TK421-1427): a pull request body says, in
// one line per task it names, which DONE WHEN rows of that task it settles, so rows are ticked when due
// instead of when someone remembers.
//
//   Rows: 5, 6 (part)          the PR names one task (a closing word, Completes or Refs, then #n)
//   Rows #1599: 5, 6 (part)    one line per task when it names several
//   Rows: none                 it settles no row of that task
//
// An item is a row id, 1 to 9999 with no leading zero (a row keeps its number for good, so the numbers only grow), alone (the PR finishes that row) or followed by
// ` (part)` (part of it) or ` (undo)` (it takes the row back). A record comment on the task (a record ID
// of the binding's prefix) may also say `(dropped)`, or `(moved #<n>)` for a row that moved to task n.
// Lines are read at the top level of the text only (outside code, quotes, lists, comments and generated
// blocks: the page layout reader's `top` lines); any other line there that starts `Rows` is a bad claim.
// Default-deny: nothing is inferred from free text. Pure functions only.

const layout = require('./programme-page-layout.cjs');
const page = () => require('./github-page.cjs');

const LINE = /^Rows(?: #([1-9][0-9]{0,8}))?: (.+)$/;
const ITEM = /^([1-9][0-9]{0,3})(?: \((part|undo|dropped|moved #([1-9][0-9]{0,8}))\))?$/;
const PR_KINDS = new Set(['done', 'part', 'undo']);
// GitHub's closing words (close, closes, closed, fix, fixes, fixed, resolve, resolves, resolved), Completes
// and Refs, before a list of `#n` or `owner/repo#n` references.
const NAMED = /\b(?:refs|completes|close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+((?:(?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|and)\s*)?)+)/gi;
const REFERENCE = /(?:(?<![\w.-])([\w.-]+\/[\w.-]+))?#(\d+)/g;

// One `Rows` line: { task (a number or null for the bare form), none, items: [{ id, kind, to? }] }, or
// null when it does not read. `record` allows the record-only kinds (dropped, moved).
function parseRowsLine(line, { record = false } = {}) {
  const text = String(line ?? '');
  if (/[^\x20-\x7e]/.test(text)) return null;
  const match = LINE.exec(text);
  if (!match) return null;
  const task = match[1] ? Number(match[1]) : null;
  if (match[2] === 'none') return { task, none: true, items: [] };
  const items = [];
  for (const part of match[2].split(', ')) {
    const item = ITEM.exec(part);
    if (!item) return null;
    const kind = !item[2] ? 'done' : item[3] ? 'moved' : item[2];
    if (!record && !PR_KINDS.has(kind)) return null;
    if (items.some(entry => entry.id === Number(item[1]))) return null;
    items.push({ id: Number(item[1]), kind, ...(item[3] ? { to: Number(item[3]) } : {}) });
  }
  return { task, none: false, items };
}

// The top-level lines of a text that start `Rows`: { line, number, seen, parsed }, `number` its line in the text, `seen` what the page says of it (github-page.cjs
// shownLines), `parsed` what it claims (parseRowsLine). One where the page is not certain is `unsure`: it settles nothing, and its undo still takes the row back.
function rowsLines(text, options) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n'), body = layout.withoutBlocks(source);
  const found = layout.markdownLines(body).lines.flatMap(({ top, text: line, start }, at) => (top && /^Rows\b/.test(line) ? [[line.replace(/(?<![ \t])[ \t]+$/, ''), at, start]] : []));
  if (!found.length) return [];
  const shown = page().shownLines(body), parts = layout.outsideBlocks(source);
  let read = 0, number = 1;
  return found.map(([line, at, start]) => {
    let from = start;
    for (const [low, high] of parts) { if (from < high - low) { from += low; break; } from -= high - low; }
    number += source.slice(read, from).split('\n').length - 1;
    read = from;
    const parsed = parseRowsLine(line, options);
    if (parsed && !page().claims(shown[at])) Object.assign(parsed, { unsure: true, items: parsed.items.map(({ id, kind }) => ({ id, kind: kind === 'undo' ? kind : 'part' })) });
    return { line, number, seen: shown[at].seen, parsed };
  });
}
const countedLines = (text, options) => rowsLines(text, options).filter(entry => page().takesBack(entry));

// Whether a person sees a `Rows:` line for `task` in a text whatever its marks (bold, italic, struck, backticks, a link, a
// list, a task box, a quote, an indent, a code block, a heading, a table cell, after a line break or a raw tag): never a
// claim, only so that a comment with one is not passed over with no word (#1808 row 303). Hidden text is not seen.
function drawsRowsLine(text, task) {
  if (!/Rows/.test(text)) return false;
  const { asDrawn, readPage } = page();
  const bare = words => asDrawn(words.replace(/\]\([^()]*\)/g, ']')).replace(/^\s*\[[ xX]\]\s/, '').replace(/[*_`~[\]]/g, '').trim();
  return readPage(layout.withoutBlocks(String(text).replace(/\r\n?/g, '\n'))).lines.some(({ parts, kind }) => parts.some((part, at) => {
    // Only the start of what follows is read, so a line of thousands of tags costs no more than a plain one.
    const found = /^Rows\s*(?:#?(\d+)\s*)?:/.exec(bare((kind === 'table' ? part : parts.slice(at, at + 12).join('')).slice(0, 400)));
    return Boolean(found) && [undefined, String(task)].includes(found[1]);
  }));
}

// The issue numbers a PR body names with a closing word, Completes or Refs, in order, once each. An
// `owner/repo#n` reference names task n only when it is `repository` (owner/name, any case).
// Read as written, not as the page shows it: one more task named only asks for one more rows line.
function namedTasks(body, { repository = null } = {}) {
  const here = String(repository || '').toLowerCase();
  const numbers = [...String(body ?? '').matchAll(NAMED)].flatMap(match => [...match[1].matchAll(REFERENCE)]
    .filter(([, repo]) => !repo || (here && repo.toLowerCase() === here)).map(([, , number]) => Number(number)));
  return [...new Set(numbers)];
}

// What a PR body claims: { tasks, claims: Map<task, parsed line>, problems: [plain lines] }. `parent` is
// the programme parent, which a PR may name without a rows line. Each other named task needs exactly
// one readable line; the bare form only when one task is named; `repository` is the PR's own
// (namedTasks); a line for a task the body does not
// name, or any unreadable `Rows` line, is a problem and claims nothing.
function prClaims(body, { parent = null, record = false, repository = null } = {}) {
  const tasks = namedTasks(body, { repository }).filter(number => number !== parent);
  const claims = new Map();
  const problems = [];
  const seen = new Map();
  const lines = rowsLines(body, { record });
  for (const { line, parsed } of lines.filter(entry => page().takesBack(entry))) {
    if (!parsed) { problems.push(`\`${line.slice(0, 80)}\` does not read as a rows line (Rows: 5, 6 (part), or Rows #<task>: ..., or Rows: none)`); continue; }
    if (parsed.task === null && tasks.length !== 1) { problems.push(tasks.length ? `a bare \`Rows:\` line needs one named task; this PR names ${tasks.map(n => `#${n}`).join(', ')}: write \`Rows #<task>: ...\`` : 'a `Rows:` line, but the PR names no task with Closes or Refs'); continue; }
    const task = parsed.task ?? tasks[0];
    if (!tasks.includes(task)) { problems.push(`a rows line for #${task}, which the PR does not name with Closes or Refs`); continue; }
    seen.set(task, (seen.get(task) || 0) + 1);
    claims.set(task, parsed);
  }
  for (const [task, count] of seen) if (count > 1) { problems.push(`#${task} has ${count} rows lines; give it one`); claims.delete(task); }
  // A line that the page does not surely show is told, a hidden one where a task has no other.
  const left = tasks.some(task => !seen.has(task));
  for (const entry of lines) if (!page().claims(entry) && (left || page().takesBack(entry))) problems.push(`the page does not surely show line ${entry.number} (\`${entry.line.slice(0, 80)}\`), so it settles nothing: write it near the top, on a line of its own outside comments, code, quotes and links`);
  for (const task of tasks) if (!seen.has(task)) problems.push(`no rows line for #${task}: add \`${tasks.length === 1 ? 'Rows' : `Rows #${task}`}: <row ids>\` naming the rows it settles, or \`: none\``);
  return { tasks, claims, problems };
}

// The rows a record comment's text gives pull request `pr` on `task`: when it names `PR #<pr>` and no other
// `PR #<n>`, its first readable rows line (record kinds allowed) for that task, bare or `Rows #<task>:`;
// else null. A record naming two PRs gives neither its rows, since its one line cannot say whose they are
// (PR 1888 G2 L3); the caller also takes only a record made after the PR merged.
function recordClaim(text, { task, pr }) {
  const named = new Set([...String(text ?? '').matchAll(/\bPR #(\d+)\b/g)].map(match => Number(match[1])));
  if (named.size !== 1 || !named.has(Number(pr))) return null;
  return countedLines(text, { record: true }).map(({ parsed }) => parsed).find(parsed => parsed && (parsed.task === null || parsed.task === task)) || null;
}

// The newest trusted G2 verdict on a pull request at any head (the #1540 plan 5.1: a verdict at an
// earlier head still counts, since the bump or a main merge lands after it), or null: { verdict, carry,
// rows }. Trusted: a comment by an account that can write here whose first line is a `Toolkit-G2:` line
// (g2-verdict.cjs); `rows` is its one readable rows line for `task` after the route line, or null: `Rows #<task>:`, or
// the bare form when the pull request names that task alone (`alone`), since row 5 of one task is not row 5 of another; `carry` its
// `Carry: body-only` UAT floor (toolkit-review-carry.cjs), or null. An edited verdict counts from its edit.
function newestVerdict(comments, { carryFloor = () => null, task = null, alone = true } = {}) {
  const { VERDICT } = require('./g2-verdict.cjs');
  const found = (Array.isArray(comments) ? comments : []).filter(Boolean)
    .map(comment => ({ comment, lines: String(comment.body || '').replace(/\r\n?/g, '\n').split('\n') }))
    .map(entry => ({ ...entry, match: VERDICT.exec(entry.lines[0]) })).filter(entry => entry.match)
    .sort((a, b) => Date.parse(a.comment.updated_at || a.comment.created_at) - Date.parse(b.comment.updated_at || b.comment.created_at));
  const last = require('./writer-standing.cjs').lastCounted(found);
  if (!last) return null;
  const rest = last.lines.slice(2, last.lines.indexOf('---') > 1 ? last.lines.indexOf('---') : undefined);
  const lines = rest.filter(text => /^Rows\b/.test(text)).map(text => parseRowsLine(text)).filter(line => line && (line.task === null ? alone : line.task === task));
  return { verdict: last.match[1], carry: carryFloor(last.lines.slice(2)), rows: lines.length === 1 ? lines[0] : null };
}

// What a verdict agrees a PR delivers whole: a PASS, or a FAIL that only failed its body (`Carry:`),
// whose rows line lists the row with no kind.
function verdictAgrees(verdict, id) {
  if (!verdict || !verdict.rows || verdict.rows.none) return false;
  if (verdict.verdict !== 'PASS' && !verdict.carry) return false;
  return verdict.rows.items.some(item => item.id === id && item.kind === 'done');
}

// One row's state from GitHub facts (the #1540 plan 5.2), first match wins:
//   dropped   its newest record line about it says `(dropped)`; `moved` when it says `(moved #n)`;
//   in work   an open or draft PR claims it in any way;
//   done      after its last undo, a merged PR claims it whole and that PR's newest trusted verdict
//             agrees (verdictAgrees), or a record line finishes it; an owner test row (`owner`) only
//             by a record whose own line names OWNER- (`record.owner`);
//   in work   after its last undo, a merged PR claims part of it, or claims it whole without the verdict;
//   not started.
// Undo time is the latest of: the merge of a PR that claims the row `(undo)`, the merge of a PR whose
// body reverts (`reverts`) a PR that claims it, and a record `(undo)`. `prs`: [{ number, state, merged_at,
// kind ('done', 'part' or 'undo' for this row, or null), verdict (newestVerdict), reverts: [PR numbers] }];
// `records`: [{ at, owner, kind, to }] for this row, from record comments on the task. Pure: the same
// facts always give the same state.
function rowState(id, { owner = false, prs = [], records = [] } = {}) {
  const newest = [...records].sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
  if (newest?.kind === 'dropped') return { state: 'dropped' };
  if (newest?.kind === 'moved') return { state: 'moved', to: newest.to };
  if (prs.some(pr => ['OPEN', 'DRAFT'].includes(pr.state) && pr.kind && pr.kind !== 'undo')) return { state: 'in work' };
  const merged = prs.filter(pr => pr.state === 'MERGED' && Number.isFinite(Date.parse(pr.merged_at || '')));
  const claimers = new Set(merged.filter(pr => pr.kind && pr.kind !== 'undo').map(pr => pr.number));
  const undoTimes = [
    ...merged.filter(pr => pr.kind === 'undo' || (pr.reverts || []).some(number => claimers.has(number))).map(pr => Date.parse(pr.merged_at)),
    ...records.filter(record => record.kind === 'undo').map(record => Date.parse(record.at)),
  ].filter(Number.isFinite);
  const undoAt = undoTimes.length ? Math.max(...undoTimes) : -Infinity;
  const after = list => list.filter(item => Date.parse(item.merged_at || item.at) > undoAt);
  const finishedByRecord = after(records).some(record => record.kind === 'done' && (!owner || record.owner));
  const finishedByPr = !owner && after(merged).some(pr => pr.kind === 'done' && verdictAgrees(pr.verdict, id));
  if (finishedByRecord || finishedByPr) return { state: 'done' };
  if (after(merged).some(pr => pr.kind === 'done' || pr.kind === 'part')) return { state: 'in work' };
  return { state: 'not started' };
}

// The record lines about a task's rows, per row id: Map<id, [{ at, owner, kind, to? }]>, from decision
// trace entries (decision-history.cjs entriesFromComments). Only entries with a record ID count, so an
// untagged comment that happens to hold a `Rows:` line changes nothing; `owner` is true when the record's
// own first line names `OWNER-` (an owner decision or test result).
function rowRecords(entries, task) {
  const byRow = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry?.record) continue;
    const owner = /\bOWNER-/.test(String(entry.text || '').split('\n').find(line => line.trim()) || '');
    for (const { parsed } of countedLines(entry.text, { record: true })) {
      if (!parsed || parsed.none || (parsed.task !== null && parsed.task !== task)) continue;
      for (const item of parsed.items) byRow.set(item.id, [...(byRow.get(item.id) || []), { at: entry.created_at, owner, kind: item.kind, ...(item.to ? { to: item.to } : {}) }]);
    }
  }
  return byRow;
}

// A task's rows, set once its scope is confirmed (programme.cjs rows, the #1540 plan 5.2): the child
// document's `private.rows`, { record, set_at, taken, plan, items: [{ id, slice, text, waits, prs }] }.
// `record` is the id of the comment that set them (a record comment on the task), `taken` the digest of
// the hand-written DONE WHEN list they replace (doneWhenList; null when the page had none), `plan` an
// optional link to the task's plan with its risk tier. An id is permanent: a later set keeps every id and
// never gives one to another row. `slice` is short free text (`You` marks a row only the owner's own
// record finishes); `waits` names issue numbers (`#1330`) or slices of this task; `prs` is only for PRs
// merged before the `Rows:` line existed. `facts` is kept for the cache the sweep fills.
const ROWS_MAX = 30;
const ROW_TEXT_MAX = 300;
const SLICE = /^[A-Za-z0-9][A-Za-z0-9 .+-]{0,23}$/;
const TIERS = Object.freeze(['RISKY', 'NORMAL', 'LIGHT']);
const ROWS_KEYS = Object.freeze(['record', 'set_at', 'taken', 'plan', 'items', 'facts']);
const ITEM_KEYS = Object.freeze(['id', 'slice', 'text', 'waits', 'prs']);
const STATES = Object.freeze(['done', 'in work', 'not started', 'dropped', 'moved']);
// Text that a page row must never carry: a hidden comment or marker, a device path or a session id.
const ROW_TEXT_REFUSED = [[/<!--/, 'a hidden comment'], [/(?:^|[\s(])(?:[A-Za-z]:\\|\\\\|\/Users\/|\/home\/)/, 'a device path'], [/\bsession_[A-Za-z0-9]/i, 'a session id']];
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const whole = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

// The problems with a rows document, as text, empty when it is sound. `secret` says whether a text
// looks like a secret (the caller's screen).
function rowsProblems(rows, { secret = () => false } = {}) {
  if (!isObject(rows)) return ['must be an object with record, set_at, taken and items'];
  const problems = [];
  // Key names in a problem: a secret-shaped key is named only as such, never repeated.
  const named = keys => keys.map(key => (secret(key) ? 'a secret-shaped key' : key)).join(', ');
  const extra = Object.keys(rows).filter(key => !ROWS_KEYS.includes(key));
  if (extra.length) problems.push(`has fields it does not know: ${named(extra)}`);
  if (!/^[1-9][0-9]{0,19}$/.test(String(rows.record ?? ''))) problems.push('record must be the id of the record comment that set the rows');
  if (typeof rows.set_at !== 'string' || !Number.isFinite(Date.parse(rows.set_at))) problems.push('set_at must be a date and time');
  if (rows.taken !== null && !/^[0-9a-f]{64}$/.test(String(rows.taken ?? ''))) problems.push('taken must be the SHA-256 of the DONE WHEN list the rows replaced, or null');
  if (rows.plan !== undefined && rows.plan !== null && !(isObject(rows.plan) && Object.keys(rows.plan).every(key => ['url', 'tier'].includes(key))
    && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:blob|tree)\/[^\s<>()]+$/.test(String(rows.plan.url || '')) && TIERS.includes(rows.plan.tier))) {
    problems.push(`plan must be null or { url, tier }: a github.com file link and one of ${TIERS.join(', ')}`);
  }
  if (rows.facts !== undefined && !isObject(rows.facts)) problems.push('facts must be an object');
  // The states the sweep last worked out (storedStates): one per row id, each a state rowState gives.
  const states = isObject(rows.facts) ? rows.facts.states : undefined;
  if (states !== undefined && !(isObject(states) && Object.entries(states).every(([id, entry]) => /^[1-9][0-9]?$/.test(id) && isObject(entry)
    && STATES.includes(entry.state) && Object.keys(entry).every(key => key === 'state' || (key === 'to' && entry.state === 'moved' && whole(entry.to, 1, 999999999))
      || (key === 'prs' && Array.isArray(entry.prs) && entry.prs.length <= 20 && entry.prs.every(pr => whole(pr, 1, 999999999))))))) {
    problems.push(`facts.states must map row ids to { state, prs? } with a state of ${STATES.join(', ')} (moved with its task) and at most 20 claiming PRs`);
  }
  const items = Array.isArray(rows.items) ? rows.items : null;
  if (!items || !items.length || items.length > ROWS_MAX) { problems.push(`items must list 1 to ${ROWS_MAX} rows`); return problems; }
  const ids = items.map(item => item?.id);
  if (new Set(ids).size !== ids.length) problems.push('row ids must be different');
  const slices = new Set(items.map(item => item?.slice));
  for (const [index, item] of items.entries()) {
    const at = `row ${isObject(item) && whole(item.id, 1, 99) ? item.id : `at ${index + 1}`}`;
    if (!isObject(item)) { problems.push(`${at} must be an object`); continue; }
    const unknown = Object.keys(item).filter(key => !ITEM_KEYS.includes(key));
    if (unknown.length) problems.push(`${at} has fields it does not know: ${named(unknown)}`);
    if (!whole(item.id, 1, 99)) problems.push(`${at}: id must be a whole number from 1 to 99`);
    if (typeof item.slice !== 'string' || !SLICE.test(item.slice)) problems.push(`${at}: slice must be 1 to 24 letters, digits, spaces or . + -, starting with a letter or digit`);
    const text = typeof item.text === 'string' ? item.text : '';
    if (!text.trim() || text !== text.trim() || text.length > ROW_TEXT_MAX || /[\r\n]/.test(text)) problems.push(`${at}: text must be one line of 1 to ${ROW_TEXT_MAX} characters`);
    for (const [pattern, what] of ROW_TEXT_REFUSED) if (pattern.test(text)) problems.push(`${at}: text holds ${what}`);
    if (text && secret(text)) problems.push(`${at}: text looks like a secret`);
    const waits = item.waits ?? [];
    if (!Array.isArray(waits) || waits.length > 5 || new Set(waits).size !== waits.length
      || !waits.every(wait => (typeof wait === 'string' && /^#[1-9][0-9]{0,8}$/.test(wait)) || (slices.has(wait) && wait !== item.slice))) {
      problems.push(`${at}: waits must list at most 5 different issue numbers (#1330) or other slices of this task`);
    }
    const prs = item.prs ?? [];
    if (!Array.isArray(prs) || prs.length > 10 || new Set(prs).size !== prs.length || !prs.every(pr => whole(pr, 1, 999999999))) problems.push(`${at}: prs must list at most 10 different PR numbers`);
  }
  return problems;
}

// The problems with setting `next` over the rows already set (`previous`, or null for the first set):
// a later set needs a newer record (GitHub comment ids grow) and keeps every id it had.
function rowsChangeProblems(previous, next) {
  if (!previous) return [];
  const problems = [];
  // A record that is not a comment id is rowsProblems' to report.
  const id = value => (/^[1-9][0-9]{0,19}$/.test(String(value ?? '')) ? BigInt(String(value)) : null);
  if (id(next.record) !== null && id(previous.record) !== null && !(id(next.record) > id(previous.record))) problems.push(`a change needs a record newer than the one that last set the rows (${previous.record})`);
  const kept = new Set((next.items || []).map(item => item.id));
  const gone = (previous.items || []).map(item => item.id).filter(id => !kept.has(id));
  if (gone.length) problems.push(`row ids are permanent: ${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} gone (drop a row with a record line, never by leaving it out)`);
  return problems;
}

// The hand-written list in a task's DONE WHEN text: its top-level list items with their continuation
// lines, as { items: [text], spans: [{ start, end }], digest } (digest null with no item). Items are read
// at the top level only (markdownLines), so a list inside code or a fold is not the list. The digest is the
// SHA-256 of the items' text with LF line endings and trailing spaces cut, one item a line block.
function doneWhenList(text) {
  const source = String(text ?? '');
  const { lines } = layout.markdownLines(source);
  const items = [];
  let current = null;
  for (const line of lines) {
    const opens = line.top && /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]/.test(line.text);
    if (opens) { current = { start: line.start, end: line.end }; items.push(current); continue; }
    if (current && (!line.top || !line.text.trim())) { if (line.text.trim()) current.end = line.end; continue; }
    current = null;
  }
  const texts = items.map(span => source.slice(span.start, span.end).replace(/\r\n?/g, '\n').replace(/(?<![ \t])[ \t]+$/gm, '').replace(/(?<!\n)\n+$/, ''));
  const digest = texts.length ? require('node:crypto').createHash('sha256').update(texts.join('\n')).digest('hex') : null;
  return { items: texts, spans: items, digest };
}

// The DONE WHEN text with its list (doneWhenList) taken out; the other words stay as written.
// Blank lines left where the list was become one.
function withoutDoneWhenList(text) {
  const source = String(text ?? '');
  const { spans } = doneWhenList(source);
  if (!spans.length) return source;
  let out = '', blank = false;
  for (const line of layout.markdownLines(source).lines) {
    if (spans.some(span => line.start >= span.start && line.start < span.end)) continue;
    if (!line.text.trim()) { if (blank || !out) continue; blank = true; } else blank = false;
    out += source.slice(line.start, line.end);
  }
  return out;
}

// Marks on the page, a word each in the machine lines.
const MARKS = Object.freeze({ done: '✅', 'in work': '\u{1F527}', 'not started': '⬜', dropped: '⬜', moved: '➡️' });

// The states the sweep last saved with the rows (rows.facts.states), as Map<id, { state, to? }>; a row
// with none reads not started.
function storedStates(rows) {
  const states = rows?.facts?.states;
  return new Map(isObject(states) ? Object.entries(states).map(([id, entry]) => [Number(id), entry]) : []);
}

// Rows done and rows counted (dropped and moved rows are not counted), from the same states the table
// draws.
function rowsCount(rows, states = storedStates(rows)) {
  let done = 0, counted = 0;
  for (const item of rows.items) {
    const found = states.get(item.id) || { state: 'not started' };
    if (!['dropped', 'moved'].includes(found.state)) { counted += 1; if (found.state === 'done') done += 1; }
  }
  return { done, counted };
}

// The rows not yet settled (done, dropped or moved), by their saved states; rows whose slice is in
// `except` (`You` for the owner's own test) are left out.
function rowsLeft(rows, { except = [] } = {}) {
  const states = storedStates(rows);
  return rows.items.filter(item => !except.includes(item.slice) && !['done', 'dropped', 'moved'].includes(states.get(item.id)?.state));
}

// The ROWS block body: the rows as a table (a mark and the id, the slice in bold and the text, the PRs),
// then `<done> of <rows>` (dropped and moved rows not counted) and the plan and the record that set them.
// `states` maps a row id to its rowState result; a row with none reads not started. `#n` references stay
// as GitHub links them. What a reader would take for the table's own marks is escaped: a pipe in the text, a tilde
// in a dropped row (whose text is struck through whole) and a pipe in the plan link.
function rowsTableBody(rows, { states = storedStates(rows), repository = '', task = null } = {}) {
  // A backslash is escaped first, so a text ending in one cannot undo the pipe's escape.
  const cell = value => String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
  const lines = ['| Row | What | PRs |', '|---|---|---|'];
  const { done, counted } = rowsCount(rows, states);
  for (const item of rows.items) {
    const found = states.get(item.id) || { state: 'not started' };
    const waits = (item.waits || []).length ? ` · waits for ${item.waits.join(', ')}` : '';
    const moved = found.state === 'moved' ? ` · moved to #${found.to}` : '';
    const what = `**${cell(item.slice)}** ${cell(item.text)}${waits}${moved}`;
    lines.push(`| ${MARKS[found.state] || MARKS['not started']} ${item.id} | ${found.state === 'dropped' ? `~~${what.replace(/~/g, '\\~')}~~` : what} | ${[...new Set([...(item.prs || []), ...(found.prs || [])])].sort((a, b) => a - b).map(pr => `#${pr}`).join(', ')} |`);
  }
  const link = repository && task ? `[rows set](https://github.com/${repository}/issues/${task}#issuecomment-${rows.record})` : 'rows set';
  const plan = rows.plan ? ` · [plan](${rows.plan.url.replace(/\|/g, '%7C')}) · ${rows.plan.tier}` : '';
  return [...lines, '', `${done} of ${counted}${plan} · ${link}`].join('\n');
}

// The row's own words, as they were set, out of the cell rowsTableBody draws for an open row. `slices` are those of the table.
const sliceOf = what => /^\*\*([^*]+)\*\* /.exec(what)?.[1];
function tableWords(what, slices) {
  const waits = / \u00b7 waits for ((?:(?! \u00b7 ).)+)$/.exec(what);
  const drawn = waits?.[1].split(', ').every(wait => /^#\d+$/.test(wait) || slices.has(wait)) ? what.slice(0, waits.index) : what;
  return drawn.replace(/^\*\*[^*]+\*\* /, '').replace(/\\([\\|])/g, '$1');
}

// The rows a task page still holds open, read alike by the closing check (issue-closure.cjs rowsLeft) and
// the sweep's reopen of a closed task (programme-state.cjs diffStaleNet) (INT-TK421-1673: a `Closes` merge
// closed a task with a DONE WHEN row unticked). { ids, rows: [{ id, text }] } in page order, or
// { unreadable } with why (a page GitHub may draw in another way too, github-page.cjs). A page with a drawn ROWS block (a task with rows set) is read from its table: a
// row counts as settled only when its mark is done or moved, or its text is struck through (dropped); any
// other line that does not read as the table the sweep draws makes the block unreadable. Any other page
// counts its DONE WHEN checkbox rows (programme-child-rows.cjs doneWhenNumbers), whose id is what a
// Rows line names: null for an open row with no number yet on a numbered page, which nothing settles, and a
// number two rows share makes the page unreadable; checkbox rows under a ROWS heading (polish rows) have no such id and are not counted.
// Pure; the readers load only for a page that holds rows. The table reader is default-deny (gate rules,
// Input readers): a row reads settled only as the sweep draws it, so a summary-like line holding a pipe
// is a table line, not the `<done> of <rows>` line, and a struck-through text counts as dropped only when
// it is struck whole, one `~~` pair around it, as GitHub shows it (`~~a~~ b ~~c~~` strikes only a and c; an
// escaped tilde is text, never part of the pair).
const ROWS_BEGIN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS /m;
// The ROWS table marks of a settled row (MARKS): done and moved.
const SETTLED_MARKS = new Set(['\u2705', '\u27a1\ufe0f']);
const STRUCK_WHOLE = /^~~(?:\\[\s\S]|(?!~~)[^\\])+~~$/;
// A ticked DONE WHEN row that was dropped, not done (PR 2211 G2 M1): struck whole, struck and then `Dropped`, or a bold
// text that starts with that word as a verdict (`**Dropped (owner, ...): ...`), never a row about dropped things.
const DROPPED_ROW = /^(?:~~(?:(?!~~)[\s\S])+~~\s*(?:(?:\*\*)?Dropped\b|$)|\*\*Dropped(?: \(|[:.]|\*\*))/i;
function openPageRows(body) {
  const page = pageRows(body);
  if (page.unreadable) return page;
  const rows = page.rows.filter(row => !row.settled).map(({ id, text }) => ({ id, text }));
  return { ids: rows.map(row => row.id), rows };
}

// Every row of a task page, read as openPageRows reads the open ones: { numbered, rows } or { unreadable }. `numbered`
// is false for DONE WHEN rows whose ids are only their places. A row is { id, text, label, settled, moved, dropped }:
// `label` the bold text it starts with or null, `settled` true when it is ticked, done, moved or dropped, `moved` the
// task it moved to (a ticked row whose text says `moved to #n`) or null, `words` a table row's own words (tableWords), `dropped` true for a struck-out table row and
// for a ticked DONE WHEN row that says so (DROPPED_ROW). A finished row that moved off a full page (programme-moved-rows.cjs)
// is one too, settled, with `copy` the link to the comment that holds its words, its label among them; a row that moved to
// another task or was dropped never leaves the page that way.
function pageRows(body) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const { readPage } = require('./github-page.cjs');
  if (ROWS_BEGIN.test(text)) {
    if (!readPage(text).lines.some(line => line.opens && ROWS_BEGIN.test(line.text))) return { unreadable: 'its ROWS block stands in code, a quote or a comment' };
    const { findStateBlock } = require('./programme-state.cjs');
    const { block, error } = findStateBlock(text, 'ROWS');
    if (error || !block) return { unreadable: `its ROWS block cannot be read (${error || 'no end marker'})` };
    const rows = [];
    for (const line of block.body.split('\n')) {
      if (!line.trim() || line === '| Row | What | PRs |' || line === '|---|---|---|' || (/^\d+ of \d+\b/.test(line) && !line.includes('|'))) continue;
      const cells = line.replace(/^\|/, '').replace(/\|[ \t]*$/, '').split(/(?<!\\)\|/).map(cell => cell.trim());
      const row = cells.length === 3 && line.startsWith('|') ? /^(\S+) ([1-9][0-9]?)$/u.exec(cells[0]) : null;
      if (!row) return { unreadable: 'its ROWS table has a line that does not read as a row' };
      const dropped = STRUCK_WHOLE.test(cells[1]);
      rows.push(rowRead(Number(row[2]), dropped ? cells[1].slice(2, -2) : cells[1], SETTLED_MARKS.has(row[1]) || dropped, { text: cells[1], dropped }));
    }
    const slices = new Set(rows.map(entry => sliceOf(entry.text)));
    return { numbered: true, rows: rows.map(entry => ({ ...entry, words: tableWords(entry.text, slices) })) };
  }
  if (!/WHEN/i.test(text)) return { numbered: false, rows: [] };
  const childRows = require('./programme-child-rows.cjs');
  const doubt = childRows.unreadable(text);
  if (doubt) return { unreadable: `it cannot be read for certain (${doubt})` };
  const { numbered } = childRows.doneWhenNumbers(text), checks = childRows.doneWhenChecks(text);
  const shared = checks.find(check => check.id === null && check.number !== null);
  if (shared) return { unreadable: `more than one of its DONE WHEN rows has the number ${shared.number}: take it off the newer one, and the next row-write gives that row its own` };
  return { numbered, rows: checks.map(check => ({ ...rowRead(check.id, check.text.replace(/^~~/, ''), check.ticked, { text: check.text, dropped: check.ticked && DROPPED_ROW.test(check.text) }), ...(check.copy ? { copy: check.copy } : {}) })) };
}

function rowRead(id, words, settled, { text = words, dropped = false } = {}) {
  const moved = settled ? require('./programme-child-rows.cjs').MOVED.exec(words) : null;
  return { id, text, label: /^\*\*((?:(?!\*\*).)+)\*\*/.exec(words)?.[1].trim() || null, settled, moved: moved ? Number(moved[1]) : null, dropped };
}

// The row ids the PR's texts settle whole for task `number` in this repository: every readable Rows line
// a text gives it (prClaims), items with no `(part)` or `(undo)`.
function settledRows(texts, repository, number) {
  const ids = new Set();
  for (const text of texts) {
    const claim = prClaims(text, { repository }).claims.get(number);
    for (const item of claim?.items || []) if (item.kind === 'done') ids.add(item.id);
  }
  return ids;
}

// The row ids a task's merged PRs settle whole, for the reopen (programme-state.cjs diffStaleNet): `claims`
// is each merged PR's claim for the task ({ merged_at, claim }, the claim parsed as prClaims or recordClaim
// gives it, or null), and a row a PR settles whole counts unless a PR that merged later takes it back
// `(undo)`. A closing PR's own Rows line settles its rows on both sides of the close, so the task its
// last-row PR closed is not reopened for them.
function mergedSettled(claims) {
  const ids = new Set();
  for (const { claim } of [...claims].sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at))) {
    for (const item of claim?.items || []) {
      if (item.kind === 'done') ids.add(item.id);
      else if (item.kind === 'undo') ids.delete(item.id);
    }
  }
  return ids;
}
// The closing check's row readers, passed into IssueClosureGuard as `rows`; the reopen reads pages with
// the same `open`.
const closureRows = Object.freeze({ open: openPageRows, settled: settledRows });

module.exports = Object.freeze({ closureRows, pageRows, DROPPED_ROW, mergedSettled, parseRowsLine, countedLines, drawsRowsLine, namedTasks, prClaims, recordClaim, newestVerdict, verdictAgrees, rowState, rowRecords,
  ROWS_MAX, rowsProblems, rowsChangeProblems, doneWhenList, withoutDoneWhenList, storedStates, rowsCount, rowsLeft, rowsTableBody });
