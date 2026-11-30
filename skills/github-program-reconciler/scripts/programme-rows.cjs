'use strict';

// The `Rows:` line (the #1540 plan 5.1, #1599 slice 6, INT-TK421-1427): a pull request body says, in
// one line per task it names, which DONE WHEN rows of that task it settles, so rows are ticked when due
// instead of when someone remembers.
//
//   Rows: 5, 6 (part)          the PR names one task (a closing word, Completes or Refs, then #n)
//   Rows #1599: 5, 6 (part)    one line per task when it names several
//   Rows: none                 it settles no row of that task
//
// An item is a row id, 1 to 99 with no leading zero, alone (the PR finishes that row) or followed by
// ` (part)` (part of it) or ` (undo)` (it takes the row back). A record comment on the task (a record ID
// of the binding's prefix) may also say `(dropped)`, or `(moved #<n>)` for a row that moved to task n.
// Lines are read at the top level of the text only (outside code, quotes, lists, comments and generated
// blocks: the page layout reader's `top` lines); any other line there that starts `Rows` is a bad claim.
// Default-deny: nothing is inferred from free text. Pure functions only.

const layout = require('./programme-page-layout.cjs');

const LINE = /^Rows(?: #([1-9][0-9]{0,8}))?: (.+)$/;
const ITEM = /^([1-9][0-9]?)(?: \((part|undo|dropped|moved #([1-9][0-9]{0,8}))\))?$/;
const PR_KINDS = new Set(['done', 'part', 'undo']);
// GitHub's closing words (close, closes, closed, fix, fixes, fixed, resolve, resolves, resolved), Completes
// and Refs, before a list of `#n` or `owner/repo#n` references.
const NAMED = /\b(?:refs|completes|close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+((?:(?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|and)\s*)?)+)/gi;
const REFERENCE = /(?:([\w.-]+\/[\w.-]+))?#(\d+)/g;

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

// The top-level lines of a text that start `Rows` (each to be read as a claim).
function rowsLines(text) {
  const body = layout.withoutBlocks(String(text ?? '').replace(/\r\n?/g, '\n'));
  return layout.markdownLines(body).lines.filter(line => line.top).map(line => line.text.replace(/[ \t]+$/, '')).filter(line => /^Rows\b/.test(line));
}

// The issue numbers a PR body names with a closing word, Completes or Refs, in order, once each. An
// `owner/repo#n` reference names task n only when it is `repository` (owner/name, any case).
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
  for (const line of rowsLines(body)) {
    const parsed = parseRowsLine(line, { record });
    if (!parsed) { problems.push(`\`${line.slice(0, 80)}\` does not read as a rows line (Rows: 5, 6 (part), or Rows #<task>: ..., or Rows: none)`); continue; }
    if (parsed.task === null && tasks.length !== 1) { problems.push(tasks.length ? `a bare \`Rows:\` line needs one named task; this PR names ${tasks.map(n => `#${n}`).join(', ')}: write \`Rows #<task>: ...\`` : 'a `Rows:` line, but the PR names no task with Closes or Refs'); continue; }
    const task = parsed.task ?? tasks[0];
    if (!tasks.includes(task)) { problems.push(`a rows line for #${task}, which the PR does not name with Closes or Refs`); continue; }
    seen.set(task, (seen.get(task) || 0) + 1);
    claims.set(task, parsed);
  }
  for (const [task, count] of seen) if (count > 1) { problems.push(`#${task} has ${count} rows lines; give it one`); claims.delete(task); }
  for (const task of tasks) if (!seen.has(task)) problems.push(`no rows line for #${task}: add \`${tasks.length === 1 ? 'Rows' : `Rows #${task}`}: <row ids>\` naming the rows it settles, or \`: none\``);
  return { tasks, claims, problems };
}

// True when a record comment's text settles pull request `pr` for `task`: it names `PR #<pr>` and holds a
// readable rows line (record kinds allowed) for that task, bare or `Rows #<task>:`.
function recordSettles(text, { task, pr }) {
  if (!new RegExp(`\\bPR #${Number(pr)}\\b`).test(String(text ?? ''))) return false;
  return rowsLines(text).some(line => { const parsed = parseRowsLine(line, { record: true }); return Boolean(parsed) && (parsed.task === null || parsed.task === task); });
}

// The newest trusted G2 verdict on a pull request at any head (the #1540 plan 5.1: a verdict at an
// earlier head still counts, since the bump or a main merge lands after it), or null: { verdict, carry,
// rows }. Trusted: a comment by an account that can write here whose first line is a `Toolkit-G2:` line
// (g2-verdict.cjs); `rows` is its readable `Rows:` line after the route line, or null; `carry` its
// `Carry: body-only` UAT floor (toolkit-review-carry.cjs), or null. An edited verdict counts from its edit.
function newestVerdict(comments, { carryFloor = () => null } = {}) {
  const { VERDICT, WRITERS } = require('./g2-verdict.cjs');
  const found = (Array.isArray(comments) ? comments : []).filter(comment => comment && WRITERS.includes(comment.author_association))
    .map(comment => ({ comment, lines: String(comment.body || '').replace(/\r\n?/g, '\n').split('\n') }))
    .map(entry => ({ ...entry, match: VERDICT.exec(entry.lines[0]) })).filter(entry => entry.match)
    .sort((a, b) => Date.parse(a.comment.updated_at || a.comment.created_at) - Date.parse(b.comment.updated_at || b.comment.created_at));
  const last = found[found.length - 1];
  if (!last) return null;
  const rest = last.lines.slice(2, last.lines.indexOf('---') > 1 ? last.lines.indexOf('---') : undefined);
  const line = rest.find(text => /^Rows\b/.test(text));
  return { verdict: last.match[1], carry: carryFloor(last.lines.slice(2)), rows: line ? parseRowsLine(line) : null };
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
    for (const line of rowsLines(entry.text)) {
      const parsed = parseRowsLine(line, { record: true });
      if (!parsed || parsed.none || (parsed.task !== null && parsed.task !== task)) continue;
      for (const item of parsed.items) byRow.set(item.id, [...(byRow.get(item.id) || []), { at: entry.created_at, owner, kind: item.kind, ...(item.to ? { to: item.to } : {}) }]);
    }
  }
  return byRow;
}

// The pull requests a PR body reverts with GitHub's own words (`Reverts #n` or `Reverts owner/repo#n`
// for `repository`), as numbers.
function revertsOf(body, repository = '') {
  const own = String(repository).toLowerCase();
  return [...String(body ?? '').matchAll(/^Reverts (?:([\w.-]+\/[\w.-]+))?#([1-9][0-9]*)\b/gim)]
    .filter(match => !match[1] || match[1].toLowerCase() === own).map(match => Number(match[2]));
}

module.exports = Object.freeze({ parseRowsLine, rowsLines, namedTasks, prClaims, recordSettles, newestVerdict, verdictAgrees, rowState, rowRecords, revertsOf });
