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
  const text = tidy(body).replace(/\n+$/, '');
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
    table = { start: top[head].start, end: (count || top[end]).end, rows: top.slice(head + 2, end + 1).map(line => line.text) };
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
  return `${out}${text.slice(from)}`.replace(/^(?:[ \t]*\n)+/, '').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, '\n');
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
    const text = (waits ? what.slice(0, waits.index) : what).replace(/\\\|/g, '|').replace(/\\\\/g, '\\');
    const prs = cells[2] ? cells[2].split(/,\s*/).map(value => Number(value.replace(/^#/, ''))) : [];
    if (prs.some(pr => !Number.isSafeInteger(pr) || pr < 1)) return null;
    items.push({ id: Number(id[1]), slice: named[1], text, ...(waits ? { waits: waits[1].split(', ') } : {}), ...(prs.length ? { prs } : {}) });
  }
  return items.length ? items : null;
}

module.exports = Object.freeze({ MARK, RECORD_HEADING, markLine, markOf, thawText, rowsFromTable });
