'use strict';

// Frozen task pages (the #1540 plan 5.6, #1599 slice 8). A closed task's page is frozen once: written
// whole with everything it needs on GitHub and no generated block, then never written again until its
// issue is open again. Its last line is the one mark:
//
//   <!-- toolkit-frozen v1 task=<n> sha256=<12 hex of everything above it> -->
//
// A frozen page reads, from the top: `# PATH` and its `#<parent> > #<n>` line as plain text, `# TASK`
// with the hand-written parts and, under DONE WHEN, the rows as a plain table (the ROWS table without
// its markers), then the other hand-written text, then `# RECORD` (generated: PRs, plan, decisions,
// UAT and the closing story) and the mark. This file reads that shape: the mark, the rows from the
// table, and the hand-written text a reopened page is laid out from again (thaw). Pure functions only;
// the freeze itself is written by the sweep.

const crypto = require('node:crypto');
const layout = require('./programme-page-layout.cjs');
const { leftOut } = require('./writer-standing.cjs');

const MARK = /^<!-- toolkit-frozen v1 task=([1-9][0-9]{0,8}) sha256=([0-9a-f]{12}) -->$/;
const RECORD_HEADING = 'RECORD';
const TABLE_HEAD = '| Row | What | PRs |';

const tidy = text => String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
const digest = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);

// The mark line for a frozen page whose text above the mark is `above` (ending in a line break).
function markLine(task, above) {
  return `<!-- toolkit-frozen v1 task=${Number(task)} sha256=${digest(tidy(above))} -->`;
}

// The page's mark, or null when its last line is none: { task, sha, intact }, `intact` when the text
// above it is the text it was written over (a hand edit since makes it false).
function markOf(body) {
  const text = tidy(body).replace(/(?<!\n)\n+$/, '');
  const at = text.lastIndexOf('\n');
  const found = MARK.exec(text.slice(at + 1));
  if (!found) return null;
  const above = at < 0 ? '' : text.slice(0, at + 1);
  return { task: Number(found[1]), sha: found[2], intact: digest(above) === found[2] };
}

// The top-level lines of a page, with the frozen-page parts found: the PATH heading and its line, the
// rows table with its count line, and RECORD to the mark (or to the end of the page when the mark was
// taken out by hand).
function parts(body) {
  const text = tidy(body);
  const { lines } = layout.markdownLines(text);
  const top = lines.filter(line => line.top);
  const cut = [];
  const first = top[0];
  if (first && /^# PATH[ \t]*$/.test(first.text)) {
    const chain = top[1] && /^#\d+(?: > #\d+)+[ \t]*$/.test(top[1].text) ? top[1] : null;
    cut.push({ start: first.start, end: (chain || first).end });
  }
  let table = null;
  const head = top.findIndex(line => line.text.trim() === TABLE_HEAD);
  if (head >= 0) {
    let end = head;
    while (top[end + 1] && /^\|/.test(top[end + 1].text)) end += 1;
    const count = top[end + 1] && /^\d+ of \d+\b/.test(top[end + 1].text) ? top[end + 1] : null;
    table = { start: top[head].start, end: (count || top[end]).end, rows: top.slice(head + 2, end + 1).map(line => line.text), count: count ? count.text.trim() : null };
    cut.push({ start: table.start, end: table.end });
  }
  const record = top.find(line => new RegExp(`^# ${RECORD_HEADING}[ \\t]*$`).test(line.text));
  if (record) {
    const mark = lines.find(line => line.start > record.start && MARK.test(line.text.trim()));
    cut.push({ start: record.start, end: mark ? mark.end : text.length });
  }
  return { text, cut: cut.sort((a, b) => a.start - b.start), table };
}

// The hand-written text of a frozen page, as a reopened page is laid out from it: the page without its
// PATH lines, its rows table and its RECORD part (and the mark). Text after the mark is kept.
function thawText(body) {
  const { text, cut } = parts(body);
  let out = '', from = 0;
  for (const span of cut) { out += text.slice(from, span.start); from = span.end; }
  return `${out}${text.slice(from)}`.replace(/^(?:[ \t]*\n)+/, '').replace(/\n{3,}/g, '\n\n').replace(/(?<!\n)\n+$/, '\n');
}

// The rows a frozen page's table shows, for a reopened task whose state has none: [{ id, slice, text,
// waits, prs }], or null when the page has no table or a row does not read.
function rowsFromTable(body) {
  const { table } = parts(body);
  if (!table) return null;
  const items = [];
  for (const line of table.rows) {
    const cells = line.replace(/^\|/, '').replace(/\|[ \t]*$/, '').split(/(?<!\\)\|/).map(cell => cell.trim());
    if (cells.length !== 3) return null;
    const id = /(?:^|\s)([1-9][0-9]?)$/.exec(cells[0]);
    let what = cells[1].replace(/^~~([\s\S]*)~~$/, '$1');
    const named = /^\*\*([^*]+)\*\* ([\s\S]+)$/.exec(what);
    if (!id || !named) return null;
    what = named[2].replace(/ · moved to #\d+$/, '');
    const waits = / · waits for ((?:[^,]+)(?:, [^,]+)*)$/.exec(what);
    const text = (waits ? what.slice(0, waits.index) : what).replace(/\\([\\|~])/g, '$1');
    const prs = cells[2] ? cells[2].split(/,\s*/).map(value => Number(value.replace(/^#/, ''))) : [];
    if (prs.some(pr => !Number.isSafeInteger(pr) || pr < 1)) return null;
    items.push({ id: Number(id[1]), slice: named[1], text, ...(waits ? { waits: waits[1].split(', ') } : {}), ...(prs.length ? { prs } : {}) });
  }
  return items.length ? items : null;
}

// The rows a task page shows, for a task whose state has none (a lost or emptied store): read from the
// ROWS block of a drawn page, or from the plain table of a frozen page under its own intact mark. { items, record, plan }, with the id of the record comment that set them and the plan link from
// the count line, or { refused } when the page has no table, the block was edited by hand, or a row or
// the count line does not read. The sweep then works out every row's state from GitHub again.
const COUNT_LINE = /^\d+ of \d+(?: · \[plan\]\((https:\/\/github\.com\/[^\s()]+)\) · (RISKY|NORMAL|LIGHT))? · \[rows set\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/([1-9][0-9]{0,8})#issuecomment-([1-9][0-9]{0,19})\)$/;
function rowsFromPage(body, task) {
  const text = tidy(body);
  const { findStateBlock } = require('./programme-state.cjs');
  const { block, error } = findStateBlock(text, 'ROWS');
  if (error) return { refused: `its ROWS block cannot be read (${error})` };
  if (block?.tampered) return { refused: 'its ROWS block was edited by hand: put it back from the saved page copy, or set the rows again' };
  if (!block) {
    // A frozen page's table counts only under its own intact mark, as for the freeze itself: a table
    // edited by hand since, or a mark that names another task, rebuilds nothing.
    const mark = markOf(text);
    if (!mark) return { refused: 'it shows no rows: no ROWS block, and it is not a frozen page with its mark' };
    if (mark.task !== Number(task) || !mark.intact) return { refused: `its frozen mark ${mark.task !== Number(task) ? `names #${mark.task}, not #${task}` : 'does not match the text above it (edited by hand since the freeze)'}` };
  }
  const source = block ? block.body : text;
  const { table } = parts(source);
  const items = table ? rowsFromTable(source) : null;
  if (!items) return { refused: 'its rows table does not read' };
  const count = COUNT_LINE.exec(table.count || '');
  if (!count || Number(count[3]) !== Number(task)) return { refused: `its count line does not name the record that set the rows on #${task}` };
  return { items, record: count[4], plan: count[1] ? { url: count[1], tier: count[2] } : null };
}

// Freezing at close (#1599 slice 9). A page is frozen only once every Toolkit that may run a sweep here
// reads frozen pages: the merged binding's `min_toolkit` at or above the first release that does, 3.219.0
// (slice 8). A binding below it freezes nothing.
const FROZEN_READERS_SINCE = '3.219.0';
const FREEZE_AFTER_HOURS = 24;
// GitHub's limit is 65,536 characters; a frozen page is never redrawn, so it needs no headroom.
const FROZEN_LIMIT = 65000;
// A Plan in short paragraph in the closing story: one line that starts with the label.
const PLAN_IN_SHORT = /^Plan in short:[ \t]*(\S.*)$/m;

// Why a closed task's page is not frozen now, as [{ kind, text }]; none means freeze it. `facts` holds
// what the pass read: { readersReady, closed, completed, closedAt, now, lifecycle, openPrsRead, openPrs,
// liveGate, closeDue, owedUat, pending, story, rowsLeft }. OWN_FINDING kinds are reported by a finding
// of their own (or pass by themselves); the rest are what FREEZE_HELD names a day after the close.
const OWN_FINDING = Object.freeze(['young', 'prs_unread', 'close_due', 'pending', 'no_story', 'rows_left']);
// What a FREEZE_HELD finding stores as its reasons (#1808 S6): the freezeReasons kinds it can name and
// the renderFrozen refusal codes. Fixed words only, so no page text reaches the stored finding; the
// reader says each in words (HELD_TEXT). Older copies refuse any of them, so the sweep stores them only
// once the binding's min_toolkit reads them (programme-readers.cjs FREEZE_REASONS_READERS_SINCE).
const HELD_REASONS = Object.freeze(['readers', 'open', 'lifecycle', 'open_prs', 'live_gate', 'owed_uat', 'under_parent', 'no_plan',
  'notes_in_copy', 'secret_shaped', 'block_unreadable', 'unknown_block', 'too_long']);
// The most open PR numbers a FREEZE_HELD stores for `open_prs`.
const HELD_PRS_LIMIT = 20;
const HELD_TEXT = Object.freeze({
  readers: () => 'not every Toolkit that may run here reads frozen pages yet (min_toolkit in the binding)',
  open: () => 'the issue is open',
  lifecycle: () => 'its lifecycle is not DONE or RETIRED',
  open_prs: prs => `open PR ${prs.map(n => `#${n}`).join(', ')} still names or tracks it`,
  live_gate: () => 'a gate is still live on it',
  owed_uat: () => 'a UAT is still owed',
  under_parent: () => 'it is still a sub-issue of its parent, which it leaves before it freezes (open work under it waits first)',
  no_plan: () => 'its closing story has no `Plan in short:` paragraph',
  notes_in_copy: () => 'its notes are only in a saved page copy: put them back on the page first',
  secret_shaped: () => 'the page holds a secret-shaped value',
  block_unreadable: () => 'a generated block on the page cannot be read',
  unknown_block: () => 'the page holds a generated block this freeze does not know',
  too_long: () => `the frozen page would be ${FROZEN_LIMIT} characters or more`,
});

// A FREEZE_HELD finding's stored reasons in words, from its diagnostics { reasons, prs? }.
function heldText(diagnostics) {
  const sentences = diagnostics.reasons.map(kind => HELD_TEXT[kind](diagnostics.prs || []));
  return `held because ${sentences.join('; ')}; clear that and the next pass freezes it`;
}

function freezeReasons(facts) {
  const reasons = [];
  const add = (kind, text = HELD_TEXT[kind]()) => reasons.push({ kind, text });
  if (!facts.readersReady) add('readers');
  if (!facts.closed) { add('open'); return reasons; }
  const age = Date.parse(facts.now) - Date.parse(facts.closedAt || '');
  if (!Number.isFinite(age) || age < FREEZE_AFTER_HOURS * 3600000) add('young', `it closed under ${FREEZE_AFTER_HOURS} hours ago`);
  if (!['DONE', 'RETIRED'].includes(facts.lifecycle)) add('lifecycle', `its lifecycle is ${facts.lifecycle || 'unknown'}, not DONE or RETIRED`);
  if (!facts.openPrsRead) add('prs_unread', 'the open PR list was not read whole');
  else if (facts.openPrs.length) add('open_prs', HELD_TEXT.open_prs(facts.openPrs));
  if (facts.liveGate) add('live_gate');
  if (facts.closeDue) add('close_due', 'a gate session is still to be closed (CLOSE_DUE)');
  if (facts.owedUat) add('owed_uat');
  if (facts.pending) add('pending', 'an effect on it is still pending');
  // Where finished tasks are unlinked, a task still under its parent freezes only once unlinked: a frozen
  // task is never planned again, so one frozen first would keep its sub-issue place for good.
  if (facts.underParent) add('under_parent');
  if (!facts.story) add('no_story', 'it has no closing story after the close');
  else if (facts.completed && !PLAN_IN_SHORT.test(facts.story)) add('no_plan');
  if (facts.completed && facts.rowsLeft.length) add('rows_left', `row${facts.rowsLeft.length === 1 ? '' : 's'} ${facts.rowsLeft.join(', ')} not done or dropped`);
  return reasons;
}

// The frozen page for a task, from its page as drawn now (`page`, with its blocks), or a reason it
// cannot be frozen: { body } or { refused, reason }, `reason` its fixed code (HELD_REASONS). PATH and the rows table become plain text in place, the
// other generated blocks go, every hand-written byte stays, and RECORD and the mark are added at the end.
// `record` holds { prs: [{ number, state, merge_sha, verdict }], planInShort, decisions: [{ date, record,
// summary, url }], leftOut: how many it leaves out because their author cannot write here, unheard: the line that names what is none (decision-history.cjs unheardText), uat, story }, `chain` the PATH issue numbers, `secret` the caller's secret screen.
function renderFrozen({ task, chain, page, record, secret = () => false }) {
  const { findStateBlock, BLOCK_SOURCE } = require('./programme-state.cjs');
  let text = tidy(page);
  const refuse = (reason, refused = HELD_TEXT[reason]()) => ({ refused, reason });
  if (/^Archived notes: \[page copy\]\(/m.test(text)) return refuse('notes_in_copy');
  if (secret(text)) return refuse('secret_shaped');
  const replace = (name, by) => {
    const { block, error } = findStateBlock(text, name);
    if (error) throw Object.assign(new Error(error), { code: 'MANAGED_BLOCK_BROKEN' });
    if (block) text = text.slice(0, block.start) + by(block) + text.slice(block.end);
    return Boolean(block);
  };
  try {
    replace('NAV', () => `# PATH\n\n${chain.map(n => `#${n}`).join(' > ')}`);
    replace('ROWS', block => block.body.replace(/(?<!\n)\n+$/, ''));
    for (const name of ['STATE', 'TRACE']) replace(name, () => '');
  } catch (error) { return refuse('block_unreadable', `a generated block cannot be read (${error.message})`); }
  if (new RegExp(`AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:`).test(text)) return refuse('unknown_block');
  const cell = value => String(value ?? '-').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
  const quote = String(record.story || '').replace(/(?<!\n)\n+$/, '').split('\n').map(line => (line ? `> ${line}` : '>')).join('\n');
  const parts = ['# RECORD', '', '## PRS', '', '| PR | State | Merge commit | Newest G2 verdict |', '|---|---|---|---|',
    ...(record.prs || []).map(pr => `| #${pr.number} | ${cell(pr.state)} | ${cell(pr.merge_sha ? pr.merge_sha.slice(0, 7) : '-')} | ${cell(pr.verdict || '-')} |`),
    '', '## PLAN IN SHORT', '', record.planInShort || 'No short plan was written.',
    '', '## DECISIONS', '', ...((record.decisions || []).length ? record.decisions.map(entry => `- ${entry.date} ${entry.record}: ${entry.summary} ([comment](${entry.url}))`) : record.leftOut || record.unheard ? [] : ['No decision records.']), ...(record.unheard ? [record.unheard] : []), ...(record.leftOut ? [`Left out: ${leftOut(record.leftOut)}. They stand as comments on this task.`] : []),
    '', '## UAT', '', record.uat || 'No UAT recorded.', '', '## CLOSING STORY', '', quote || '>', ''];
  const above = `${text.replace(/\n{3,}/g, '\n\n').replace(/(?<!\n)\n+$/, '')}\n\n${parts.join('\n')}`;
  const body = `${above}${markLine(task, above)}\n`;
  if (body.length >= FROZEN_LIMIT) return refuse('too_long', `the frozen page would be ${body.length} characters, at or over ${FROZEN_LIMIT}`);
  return { body };
}

module.exports = Object.freeze({ MARK, RECORD_HEADING, FROZEN_READERS_SINCE, FREEZE_AFTER_HOURS, FROZEN_LIMIT, PLAN_IN_SHORT, OWN_FINDING, HELD_REASONS, HELD_PRS_LIMIT, markLine, markOf, thawText, rowsFromTable, rowsFromPage, freezeReasons, heldText, renderFrozen });
