'use strict';

// Readers of a task page's checkbox rows and accepted limits, shared by the sweep's stale-work findings
// (programme-state.cjs), the closing check, the status answer and the review cap. They all read the page through one
// reader of what GitHub draws (github-page.cjs), so none of them skips a row the page shows or counts one it hides.
// Pure functions over the page text; nothing here reads GitHub or writes anything.

const { asDrawn, readPage } = require('./github-page.cjs');
const { ownerRecords, ownerReplacements } = require('./decision-history.cjs');
const { standing } = require('./writer-standing.cjs');

// The polish child's row cap: at this many rows it is full, above it over cap.
const POLISH_CAP = 8;
const DONE_WHEN = /^#{1,6} +DONE WHEN\b.*$/im;
const ROWS = /^#{1,6} +ROWS\b.*$/im;

// The page as the readers below take it. GitHub ends a line at a lone carriage return and other tools do not, so
// from one on nothing is certain.
function pageOf(body) {
  const page = readPage(body);
  const at = page.lines.findIndex(line => line.ending === '\r') + 1;
  if (!at || at >= page.lines.length || (page.unsure && page.unsure.line <= at)) return page;
  const unsure = { line: at, why: 'a line there ends with a lone carriage return' };
  return { lines: page.lines.map((line, index) => (index < at ? line : { ...line, sure: false })), unsure, doubtFrom: () => `line ${at + 1}: ${unsure.why}` };
}

// A drawn heading as `## Words`, its emphasis and link marks read past; '' for any other line. A heading in a quote or a list
// heads nothing on the page.
const headingOf = line => line.kind === 'heading' && line.starts && line.depth === 0 && !line.hidden
  ? `${'#'.repeat(line.level)} ${line.shown.replace(/\[([^\][]*)\]\([^()]*\)/g, '$1').replace(/[*_~`]+/g, '').replace(/\s+/g, ' ').trim()}` : '';
// Whether a heading ends the section it stands in: only one GitHub certainly draws as a heading of the page itself.
const ends = (line, level) => line.level <= level && line.top && line.sure;

// The text under a heading, up to the next heading of the same or a higher level; null without it.
function sectionOf(body, heading) {
  const { lines } = pageOf(body);
  const from = lines.findIndex(line => heading.test(headingOf(line)));
  if (from < 0) return null;
  const after = lines.findIndex((line, index) => index > from && headingOf(line) && ends(line, lines[from].level));
  return { heading: headingOf(lines[from]), text: `\n${lines.slice(from + 1, after < 0 ? lines.length : after).map(line => line.text).join('\n')}` };
}

// What a reader takes of a task page to see a merged PR whose rows stay unticked, over what GitHub draws of the page
// (github-page.cjs) and default-deny:
//   - a row is a list item GitHub draws with a task box, its marker in the line's first four columns, under a heading
//     whose text starts `DONE WHEN` or `ROWS`, up to the next heading of the same or a higher level;
//   - a line the page shows as a row's words with no box (after a comment's end, in an HTML block, a bare `- [ ]`)
//     and a box under a raw tag such as `<del>` are unticked rows, and so is a box GitHub draws from another spelling: in a raw
//     `<li>` (in a table or a heading too), or with a character reference, a backslash or a line break in it (`&#91; ]`);
//   - fenced code, a quote's lines and what a comment hides are no rows;
//   - a page GitHub may draw in another way (`unsure`) counts no ticked row from that line on and one unticked row
//     more, so it never reads as all done;
//   - a merged PR is a row of the one STATE block the sweep draws (one BEGIN STATE line, then one END
//     STATE line) whose status cell starts MERGED and whose Merged SHA cell links a full commit.
// Only a row in that subset counts as ticked, and only such a STATE row as merged: a deeper indent, another marker or
// check character, or any other shape is never read as either. `done_when` counts the rows under DONE WHEN
// alone (ticked, and all of them), for the graph's Progress count, finished rows that moved off the page included.
const ROW_WORDS = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[[\sxX]\](?:\s|$)/;
const BOX_WORDS = /^\[[\sxX]\](?:\s|$)/;
const ROW_MARK = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?\[[\sxX]\]\s*/;
const STATE_BEGIN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v\d+ .*-->$/;
const STATE_END = /^<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->$/;
// A row of a task page's PR GRAPH (programme-state.cjs prGraphLines): its pull request, its state when drawn and, once merged, its commit.
const PR_ROW = /^\|.*\|#(\d+)\|(OPEN|DRAFT|MERGED|CLOSED)(?: · [^|]*)?\|(?:-|\[([0-9a-f]{7,40})\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/commit\/[0-9a-f]{40}\))\|$/;
// Its older finished pull requests, folded as one line of numbers, closed ones among them.
const EARLIER_ROW = /^#[1-9]\d*(?:, #[1-9]\d*)*$/;
// A generated block's BEGIN or END line (toolkit-managed-block.cjs markers).
const MANAGED = /^<!-- AI-AGENT-TOOLKIT:[^\s:]+:(BEGIN|END) /;

// The row a drawn line holds: { ticked, nested, text }, or null. `nested` is a row too deep to carry a row id.
function rowOf(line, next) {
  if (line.hidden || line.fenced || line.kind === 'blank') return null;
  // Its own words first: an item's box is read below.
  const said = line.listed && line.kind !== 'code' ? line.parts.slice(line.item ? 1 : 0).map(part => asDrawn(part).trimStart()) : [];
  // A box in raw HTML may end on the next line.
  if (said.length && /^\[\s*$/.test(said.at(-1)) && next && !next.hidden) said.push(`[ ${asDrawn(next.parts[0]).trimStart()}`);
  const raw = said.find(part => BOX_WORDS.test(part));
  if (raw !== undefined) return { ticked: false, nested: false, text: raw.replace(ROW_MARK, '').trim() };
  if (['heading', 'table'].includes(line.kind)) return null;
  const column = line.item ? line.item.column : /^[ \t]*/.exec(line.text)[0].replace(/\t/g, '    ').length;
  const nested = column > 3 || (line.item ? line.item.quote : line.quote && !line.odd);
  if (line.item?.box) return { ticked: line.item.box === 'x' && line.sure && !line.odd, nested, text: line.text.replace(/^[\s>]*/, '').replace(ROW_MARK, '').trim() };
  // Words that read as a row with no box: text on the page, never a tick. Code four columns in holds a nested one.
  const own = line.item ? [line.item.text, asDrawn(line.item.text)].find(text => BOX_WORDS.test(text)) : undefined;
  const words = own ?? line.parts.find(part => ROW_WORDS.test(part));
  if (words === undefined || (line.kind === 'code' && !/\[ \]/.test(words))) return null;
  return { ticked: false, nested, text: words.replace(ROW_MARK, '').trim() };
}

// The one line a page keeps for its finished rows that moved off it (programme-moved-rows.cjs), under DONE WHEN: how many, and the number of
// each with a link to the comment on the task that holds it in full, as `Finished rows moved off this page (4): [1-3](<link>), [5](<link>).`
// They still count, ticked, so a line that starts so and reads otherwise is a doubt: the page then never reads as all done. One changed by
// hand until it no longer starts so is plain text, and its rows drop out of the count.
const MOVED_OFF = /^Finished rows moved off this page\b/;
const anyMoved = body => /^Finished rows moved off this page\b/m.test(String(body || ''));
const MOVED_PART = /^\[([1-9][0-9, -]*)\]\((https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9][0-9]{0,8}#issuecomment-[1-9][0-9]{0,19})\)$/;
const spans = numbers => numbers.reduce((runs, number) => { const run = runs.at(-1); if (run && run[1] === number - 1) run[1] = number; else runs.push([number, number]); return runs; }, [])
  .map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ');
// The line for `off` ([{ number, url }]), each comment once, in the order of its lowest number; '' with none.
function movedOffLine(off) {
  if (!off.length) return '';
  const parts = new Map();
  for (const { number, url } of [...off].sort((a, b) => a.number - b.number)) parts.set(url, [...(parts.get(url) || []), number]);
  return `Finished rows moved off this page (${off.length}): ${[...parts].map(([url, numbers]) => `[${spans(numbers)}](${url})`).join(', ')}.`;
}
// What such a line says, or null when it is not exactly the line movedOffLine writes.
function readMovedOff(text) {
  const said = /^Finished rows moved off this page \([1-9][0-9]{0,3}\): (.+)\.[ \t]*$/.exec(text);
  const off = [];
  for (const part of said ? said[1].split(/, (?=\[)/) : []) {
    const read = MOVED_PART.exec(part);
    if (!read) return null;
    for (const span of read[1].split(', ')) {
      const [from, to = from] = span.split('-').map(Number);
      if (!(from >= 1 && to >= from && to <= ROW_NUMBER_MAX)) return null;
      for (let number = from; number <= to; number += 1) off.push({ number, url: read[2] });
    }
  }
  return new Set(off.map(({ number }) => number)).size === off.length && movedOffLine(off) === text.trimEnd() ? off : null;
}

// The one line walk every row reader below shares, so the rows the backfill converts are exactly the rows
// the count then counts. `see(line, index, { doneWhen, rows, generated, row })` sees every line in page order:
// whether it stands under a DONE WHEN or a ROWS heading (a ROWS heading inside DONE WHEN holds polish rows, which are
// no DONE WHEN rows; `under` is true there too), between a generated block's BEGIN and END lines, and the row it holds
// there (rowOf) or null. `off` are the rows a line there says moved off the page. Returns the page, in doubt from such a line on that cannot be read.
function walkRows(body, see) {
  const page = pageOf(body);
  let doneWhen = 0, rows = 0, generated = 0, doubt = null;
  page.lines.forEach((line, index) => {
    const heading = headingOf(line);
    if (heading) {
      if (ends(line, doneWhen)) doneWhen = 0;
      if (ends(line, rows)) rows = 0;
      if (!doneWhen && DONE_WHEN.test(heading)) doneWhen = line.level;
      if (!rows && ROWS.test(heading)) rows = line.level;
    }
    const managed = line.opens ? MANAGED.exec(line.text) : null;
    const inside = doneWhen > 0 && rows <= doneWhen;
    const off = inside && line.kind === 'text' && line.depth === 0 && !line.hidden && MOVED_OFF.test(line.text) ? readMovedOff(line.text) : undefined;
    if (off === null) doubt ??= index;
    see(line, index, { doneWhen: inside, off: off || null, under: doneWhen > 0, rows: rows > 0, generated: generated > 0, row: doneWhen || rows ? rowOf(line, page.lines[index + 1]) : null });
    if (managed) generated = Math.max(0, generated + (managed[1] === 'BEGIN' ? 1 : -1));
  });
  if (doubt === null || (page.unsure && page.unsure.line <= doubt)) return page;
  const unsure = { line: doubt, why: 'its line of finished rows moved off the page does not read as written' };
  return { lines: page.lines, unsure, doubtFrom: () => `line ${doubt + 1}: ${unsure.why}` };
}

// Polish rows are the checkboxes under the child's ROWS heading, else under DONE WHEN; the result
// says which it counted, so a body in another shape is visible rather than silently miscounted. Rows moved off the page count.
function polishRows(body) {
  const found = { ROWS: null, 'DONE WHEN': null };
  walkRows(body, (line, index, { doneWhen, rows, row }) => {
    for (const [under, inside] of [['ROWS', rows], ['DONE WHEN', doneWhen]]) if (inside) found[under] = (found[under] || 0) + (row && !row.nested ? 1 : 0);
  });
  if (found['DONE WHEN'] !== null) found['DONE WHEN'] += movedOff(body).length;
  const under = ['ROWS', 'DONE WHEN'].find(name => found[name] !== null);
  return under ? { rows: found[under], under } : { rows: 0, under: 'no ROWS or DONE WHEN heading' };
}

// The unticked DONE WHEN rows of a page, nested ones too, and one more on a page that cannot be read for certain.
function uncheckedRows(body) {
  let open = 0;
  const page = walkRows(body, (line, index, { under, row }) => { if (under && row && !row.ticked) open += 1; });
  return open + (page.unsure ? 1 : 0);
}

// What a walk finds between the BEGIN and END line of the page's one STATE block; nothing when there is not exactly one.
function stateBlock() {
  const begins = [], stops = [];
  return {
    see(line, index) {
      if (line.opens && line.sure && STATE_BEGIN.test(line.text)) begins.push(index);
      if (line.opens && line.sure && STATE_END.test(line.text)) stops.push(index);
    },
    inside: found => (begins.length === 1 && stops.length === 1 && begins[0] < stops[0] ? found.filter(([index]) => index > begins[0] && index < stops[0]).map(([, number]) => number) : []),
  };
}
// The pull request a line of the PR GRAPH holds: { number, merged }, or null.
function prOn(line) {
  const row = line.sure && !line.hidden ? PR_ROW.exec(line.text) : null;
  return row && { number: Number(row[1]), merged: row[2] === 'MERGED' && Boolean(row[3]) };
}

// The pull requests a task page's own PR GRAPH lists, its folded older ones too, each once and in whatever state: one drawn open may have
// merged since. A parent page's rows are tasks: none.
function graphPrs(body) {
  const block = stateBlock(), found = [];
  walkRows(body, (line, index) => {
    block.see(line, index);
    const row = prOn(line);
    if (row) found.push([index, row.number]);
    else if (line.sure && !line.hidden && EARLIER_ROW.test(line.text)) for (const number of line.text.match(/\d+/g)) found.push([index, Number(number)]);
  });
  return [...new Set(block.inside(found))];
}

function rowTicks(body) {
  let ticked = 0, unticked = 0, doneTicked = 0, doneTotal = 0;
  const block = stateBlock(), merges = [];
  const page = walkRows(body, (line, index, { doneWhen, row }) => {
    block.see(line, index);
    const pr = prOn(line);
    if (pr?.merged) merges.push([index, pr.number]);
    if (!row || row.nested) return;
    if (row.ticked) ticked += 1; else unticked += 1;
    if (doneWhen) { doneTotal += 1; if (row.ticked) doneTicked += 1; }
  });
  const merged = block.inside(merges);
  const more = page.unsure ? 1 : 0, off = movedOff(body).length;
  return { ticked: ticked + off, unticked: unticked + more, merged: [...new Set(merged)].sort((a, b) => a - b), done_when: { ticked: doneTicked + off, total: doneTotal + off + more } };
}

// A row's number, the id a PR's Rows line names, stands at the start of its text (`**12.** `), and one hidden line under the
// DONE WHEN heading holds the highest number the page ever gave, so the number of a row that left the page is never given again.
const ROW_NUMBER = /^\*\*([1-9][0-9]{0,3})\.\*\*[ \t]+(?=\S)/;
const NUMBERS_LINE = /^<!-- programme-rows last=([1-9][0-9]{0,3}) -->[ \t]*$/;
const ROW_NUMBER_MAX = 9999;
const numbersLine = last => `<!-- programme-rows last=${last} -->`;

// The DONE WHEN checkbox rows rowTicks counts and their numbers, the one place that says which row has which number:
// { numbered, last, marks, heading, rows, off, offLines }. `rows` is in page order: { id, number, ticked, text, line, sure, top }, text after the box and the
// number, the 0-based line it stands on, whether GitHub certainly draws it there and whether it is in no other row.
//   - On a page with no number yet (`numbered` false) a row's id is its place.
//   - On a numbered page it is the number the row shows. A row with none (added by hand) and rows that share one have the id null:
//     no Rows line names them until row-write gives them a number, so a claim never lands on a row it did not mean.
// `last` is the highest number given, `marks` the lines that hold it and `heading` the line of the first DONE WHEN heading (null: none).
// `off` are the finished rows that moved off the page, [{ number, url }], and `offLines` the lines that say so. Two writers at once may each
// put one there, so they are read as one; a row that stands on the page is on it, whatever such a line says.
function doneWhenNumbers(body) {
  const rows = [], marks = [], offLines = [], moved = new Map();
  let heading = null;
  walkRows(body, (line, index, { doneWhen, row, off }) => {
    if (!doneWhen) return;
    heading ??= index;
    if (off) offLines.push(index);
    for (const { number, url } of off || []) if (!moved.has(number)) moved.set(number, url);
    const mark = line.opens ? NUMBERS_LINE.exec(line.text) : null;
    if (mark) marks.push({ line: index, last: Number(mark[1]) });
    if (!row || row.nested) return;
    const number = ROW_NUMBER.exec(row.text);
    rows.push({ id: null, number: number ? Number(number[1]) : null, ticked: row.ticked, text: number ? row.text.slice(number[0].length) : row.text, line: index, sure: line.sure, top: line.depth <= 2 });
  });
  for (const { number } of rows) moved.delete(number);
  const off = [...moved].map(([number, url]) => ({ number, url })).sort((a, b) => a.number - b.number);
  const numbered = marks.length > 0 || offLines.length > 0 || rows.some(row => row.number !== null);
  const held = new Map();
  for (const { number } of rows) held.set(number, (held.get(number) || 0) + 1);
  rows.forEach((row, index) => { row.id = !numbered ? index + 1 : row.number !== null && held.get(row.number) === 1 ? row.number : null; });
  return { numbered, last: numbered ? Math.max(0, ...marks.map(mark => mark.last), ...[...rows, ...off].map(row => row.number || 0)) : rows.length, marks, heading, rows, off, offLines };
}
// Every unticked box of a page's rows, in page order: { id, text, placed }, `id` null for one no Rows line can name (no number,
// a shared one, a polish row, one inside another row), `placed` when it is the row's place and not a number of its own.
function openBoxes(body) {
  const known = new Map(doneWhenNumbers(body).rows.map(row => [row.line, row]));
  const boxes = [];
  walkRows(body, (line, index, { row }) => { if (row && !row.ticked) boxes.push({ id: known.get(index)?.id ?? null, text: known.get(index)?.text ?? row.text, placed: !known.get(index)?.number }); });
  return boxes;
}
// Every DONE WHEN row a reader counts: those on the page, then those that moved off it, each ticked, with `copy` the link to its comment.
const movedOff = body => (anyMoved(body) ? doneWhenNumbers(body).off : []);
const movedRow = ({ number, url }) => ({ id: number, number, ticked: true, text: `finished, and kept in full at ${url}`, line: null, sure: true, top: true, copy: url });
const doneWhenChecks = body => { const { rows, off } = doneWhenNumbers(body); return [...rows, ...off.map(movedRow)]; };
// A row that says its work went to another task: the task's number.
const MOVED = /\bmoved to #([1-9][0-9]{0,8})\b/i;

// Why a page's rows cannot be read for certain, in plain words, or null.
const unreadable = body => (anyMoved(body) ? walkRows(body, () => {}) : pageOf(body)).doubtFrom();

// What the DONE WHEN backfill reads and writes, over the same walk as rowTicks. It converts only a
// page with no DONE WHEN checkbox row (rowTicks counts none), so a page that already shows a Progress
// count keeps its text, and none on a page that cannot be read for certain. A plain row is an item of a top list under
// a DONE WHEN heading, above any `**Not in scope:**` label line there and outside any generated block: `- `, `* ` or
// `+ ` (the marker kept) or `1. ` / `1) ` (any number, written as `- `), with 0 to 3 spaces before it and text
// after it. It becomes an unticked `[ ] ` row with its text unchanged. Never converted: a checkbox
// row (counted instead), a nested item, an item whose text already starts like a checkbox (`[ ]`, `[x]`, `[]`), rows
// in generated blocks or ROWS sections, and every line GitHub draws as no list item. Returns
// { heading, checkboxes, plain, body }: whether a DONE WHEN heading stands outside generated blocks, its checkbox rows,
// the plain rows ({ line, from, to }) and the page with them converted, line endings kept (the same text when there
// are none).
const PLAIN_BULLET = /^( {0,3})([-*+]) +(\S.*)$/;
const PLAIN_NUMBERED = /^( {0,3})\d{1,9}[.)] +(\S.*)$/;
const CHECKBOX_START = /^\[[ xX]?\]/;
const NOT_IN_SCOPE = /^ {0,3}\*\*Not in scope\b/i;
function doneWhenRows(body) {
  const text = String(body || '');
  const counted = rowTicks(text).done_when.total;
  let heading = false, outOfScope = false;
  const plain = new Map();
  walkRows(text, (line, index, { doneWhen, rows, generated }) => {
    if (headingOf(line)) { outOfScope = false; if (!generated && DONE_WHEN.test(headingOf(line))) heading = true; return; }
    if (line.starts && !line.hidden && NOT_IN_SCOPE.test(line.text)) outOfScope = true;
    if (!doneWhen || rows || generated || outOfScope || line.hidden || !line.sure || line.odd || line.depth !== 2 || line.item?.line !== index) return;
    const bullet = PLAIN_BULLET.exec(line.text), numbered = PLAIN_NUMBERED.exec(line.text);
    const words = bullet ? bullet[3] : numbered?.[2];
    if (words && !CHECKBOX_START.test(words)) plain.set(index, { line: index + 1, from: line.text, to: bullet ? `${bullet[1]}${bullet[2]} [ ] ${words}` : `${numbered[1]}- [ ] ${words}` });
  });
  if (counted || !plain.size) return { heading, checkboxes: counted, plain: [], body: text };
  const { lines } = readPage(text);
  const start = text.slice(0, lines[0].start);
  return { heading, checkboxes: 0, plain: [...plain.values()], body: start + lines.map((line, index) => (plain.get(index)?.to ?? line.text) + line.ending).join('') };
}

// Accepted known limits (INT-TK421-1583, -1585): a task page's `## ACCEPTED KNOWN LIMITS` section, after
// DONE WHEN, holds the findings the owner chose to park instead of fix. An entry there does not block
// closing the task and is never a DONE WHEN row (no row id, never ticked by a Rows line); one that does not
// hold counts as an open row, so a limit nobody approved still blocks the close. The failure it prevents:
// rare review findings either looped through fix rounds (PR 1787, 9 rounds) or vanished into prose, and an
// owner-parked finding had no place that let its task close.
//
// A default-deny reader over what GitHub draws of the page (github-page.cjs), and nothing else:
//   - fenced code and the lines a comment hides hold nothing;
//   - the section is a `#` or `##` heading of the page whose text is `ACCEPTED KNOWN LIMITS` (any case), up to the next
//     heading of the same or a higher level;
//   - an entry is a list item at the top of that section (a `[ ]` or `[x]` box after its marker read past), with the
//     lines straight under it up to a blank line, the next item or a heading; a paragraph that reads like an entry (a
//     `**PR <n> G2` tag, an `Approved:` or a `Doc:`) is an entry too, with no nested list; a line or nested item that
//     opens with a `**PR <n> G2` tag starts an entry of its own; a comment block's line with text the page shows after
//     the comment's end is an entry; other text in the section (an opening sentence) is no entry;
//   - an entry holds exactly one `Approved: <record ID> (<link to that record's comment on this task>)`,
//     the record ID as decision records write it (`INT-TK421-1636`), and exactly one
//     `Doc: <repository path>.md#<anchor>`, the feature doc line where the limit is written down;
//   - an entry holding a comment's start or end (`<!--` or `-->`) does not hold: hidden or half-hidden text
//     never makes it hold, wherever the comment began. Neither does one GitHub may draw in another way.
// An entry may start `**PR <n> G2 <id>` (several ids as for a row) to say which review finding it parks.
const LIMITS_TITLE = 'ACCEPTED KNOWN LIMITS';
const LIMIT_ITEM = /^ {0,3}(?:[-*+]|[0-9]{1,9}[.)])[ \t]+(?![ \t])(?:\[[ xX]\][ \t]+(?![ \t]))?(.*)$/;
const ENTRY_SHAPED = /\*\*PR [1-9][0-9]{0,8} G2|\bApproved:|\bDoc:/;
const TAG_START = /^\*\*PR [1-9][0-9]{0,8} G2/;
const APPROVED = /(?:^|[ \t(])Approved: ([A-Z][A-Z0-9]{0,19}(?:-[A-Z0-9]{1,20}){0,3}-[1-9][0-9]{0,6}) \(https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/issues\/([1-9][0-9]{0,8})#issuecomment-([1-9][0-9]{0,19})\)/g;
const APPROVED_WORD = /\bApproved:/g;
const DOC = /(?:^|[ \t(])Doc: `?((?!\/)(?![^\s`#]*\.\.)[A-Za-z0-9_.][A-Za-z0-9_./-]{0,199}\.md)#([a-z0-9][a-z0-9-]{0,99})`?(?=$|[ \t.,;)])/g;
const DOC_WORD = /\bDoc:/g;
const LIMIT_TAG = /^\*\*PR ([1-9][0-9]{0,8}) G2d? ([LM][1-9][0-9]?(?:(?:, | and )[LM][1-9][0-9]?)*)(?: \(|:\*\*)/;

// The entries of the ACCEPTED KNOWN LIMITS section, in page order: [{ line, text, tag, record, doc, problem }].
// `tag` is { pr, ids } or null; `record` is { id, repository, issue, comment } or null; `doc` is
// { path, anchor } or null; `problem` names why the entry's own text does not hold, or null.
function knownLimits(body) {
  const page = pageOf(body);
  const entries = [];
  let section = 0, held = false, entry = null;
  const close = () => { if (entry) entries.push(entry); entry = null; };
  const start = (line, index, indent, text, paragraph) => { close(); entry = { line: index + 1, indent, text, paragraph, sure: line.sure }; };
  page.lines.forEach((line, index) => {
    if (line.hidden) { if (line.opens) close(); return; }
    const heading = headingOf(line);
    if (heading || line.kind === 'blank' || line.fenced) {
      close();
      if (heading && section && ends(line, section)) section = 0;
      if (heading && line.level <= 2 && heading.replace(/^#+ /, '').toUpperCase() === LIMITS_TITLE) { section = line.level; held = true; }
      return;
    }
    if (!section) return;
    // A comment block's line with text the page shows after the comment's end is an entry that never holds (read):
    // hidden or half-hidden text never makes it hold.
    if (line.comment) { close(); if (line.shown.trim()) { start(line, index, 0, line.text.trim(), true); close(); } return; }
    // A list item indented past a list entry's own marker is part of that entry (a nested list), unless it
    // opens with a finding tag; a paragraph entry has no nested list.
    const marked = LIMIT_ITEM.exec(line.text);
    const item = marked ? marked[1].trim() : line.item ? line.item.text : null;
    const indent = marked ? /^ */.exec(line.text)[0].length : line.item ? line.item.column : 0;
    if (item !== null && (!entry || entry.paragraph || indent <= entry.indent || TAG_START.test(item))) { start(line, index, indent, item, false); return; }
    // A line that opens with a finding tag starts its own entry, so it never takes the approval above it.
    if (entry && item === null && TAG_START.test(line.text.trim())) { start(line, index, indent, line.text.trim(), true); return; }
    if (entry) { entry.text += ` ${line.text.trim()}`; entry.sure = entry.sure && line.sure; }
    // A paragraph that reads like an entry is one, so an unapproved limit is never skipped.
    else if (ENTRY_SHAPED.test(line.text)) start(line, index, indent, line.text.trim(), true);
  });
  close();
  // Where the page cannot be read for certain, a limit may stand unread: one entry says so.
  if (held && page.unsure && entries.every(found => found.sure)) entries.push({ line: page.unsure.line + 1, text: page.lines[page.unsure.line].text.trim(), sure: false });
  return entries.map(found => read(found, page.doubtFrom()));
}

function read({ line, text, sure }, doubt) {
  text = text.slice(0, 4000);
  const tag = LIMIT_TAG.exec(text);
  const records = [...text.matchAll(APPROVED)];
  const docs = [...text.matchAll(DOC)];
  const out = { line, text, tag: tag ? { pr: Number(tag[1]), ids: tag[2].split(/, | and /) } : null, record: null, doc: null, problem: null };
  if (!sure) return { ...out, problem: `the page cannot be read for certain (${doubt})` };
  // The marks are refused wherever they stand (code, an arrow), so name them, not a comment there may not be.
  const marks = [['<!--', 'start'], ['-->', 'end']].filter(([mark]) => text.includes(mark));
  if (marks.length) {
    return { ...out, problem: `it holds ${marks.map(([mark]) => `\`${mark}\``).join(' and ')} (an HTML comment's ${marks.map(([, part]) => part).join(' and ')} to the page, even in code${marks.some(([mark]) => mark === '-->') ? ' or as an arrow' : ''}): write it in words, with the owner record and doc line as text the page shows` };
  }
  if (records.length !== 1 || (text.match(APPROVED_WORD) || []).length !== 1) {
    return { ...out, problem: records.length > 1 || (text.match(APPROVED_WORD) || []).length > 1 ? 'it names more than one owner record'
      : 'it names no owner record (`Approved: <record ID> (<link to the owner\'s record comment on this task>)`)' };
  }
  const [, id, repository, issue, commentId] = records[0];
  out.record = { id, repository: repository.toLowerCase(), issue: Number(issue), comment: Number(commentId) };
  if (docs.length !== 1 || (text.match(DOC_WORD) || []).length !== 1) {
    return { ...out, problem: docs.length > 1 || (text.match(DOC_WORD) || []).length > 1 ? 'it names more than one doc line' : 'it names no doc line (`Doc: <path>.md#<anchor>`, where the feature doc writes the limit down)' };
  }
  out.doc = { path: docs[0][1], anchor: docs[0][2] };
  return out;
}

// The entries of the section that do not hold, each with `problem`: its own text (knownLimits), then,
// when `issue` and `repository` are given, a record link to another task, then, when `comments` (the
// task's comments as GitHub gives them) is an array, a record that is not there, not posted by the owner
// (author association OWNER), not an owner record of `prefix`'s series (decision-history ownerRecords), or named as
// replaced on this task or on one of `seen` ([number, comments] of others the caller read). With `comments` an array that
// misses the record (a read that did not reach it), the entry does not hold: never closed on a record nobody read. Each open
// entry counts as an open row.
function openLimits(body, { issue = null, repository = null, prefix = null, comments = undefined, seen = [] } = {}) {
  const open = [];
  for (const entry of knownLimits(body)) {
    if (entry.problem) { open.push(entry); continue; }
    const { record } = entry;
    if (issue && repository && (record.issue !== Number(issue) || record.repository !== String(repository).toLowerCase())) {
      open.push({ ...entry, problem: `its record ${record.id} links a comment on another issue, not this task's` });
      continue;
    }
    if (!Array.isArray(comments)) continue;
    const found = comments.find(item => Number(item?.id) === record.comment), options = { repo: repository, prefix };
    const heard = found && ownerRecords(issue, [found], options).some(({ entry }) => entry.record === record.id);
    // One whose author could not be read may have replaced it, so it does not hold either.
    const by = heard && [[issue, comments], ...seen].flatMap(([number, list]) => ownerReplacements(number, (list || []).filter(({ body }) => String(body).includes(record.id)), options))
      .find(({ comment, entry }) => entry.supersedes.includes(record.id) && standing(comment) !== 'other');
    const problem = !found ? `its record ${record.id} was not found among this task's comments`
      : found.author_association !== 'OWNER' ? `its record ${record.id} was not posted by the owner`
        : !heard ? `the comment it links is not the owner record ${record.id} (https://github.com/${record.repository}/issues/${record.issue}#issuecomment-${record.comment}): its own line has to read \`${record.id} OWNER-DECISION: <text>\` and ask nothing`
          : by ? `its record ${record.id} is named as replaced in ${by.entry.url}: name the record that stands` : null;
    if (problem) open.push({ ...entry, problem });
  }
  return open;
}

// What a task's open limits add to a finding's detail, or ''.
function limitsNote(open) {
  if (!open.length) return '';
  return `; ${open.length} accepted known limit${open.length === 1 ? '' : 's'} not holding (line ${open.map(entry => entry.line).join(', ')}: ${open[0].problem})`;
}

// Each open limit with its line and why, for a finding or a status line of its own.
function limitsText(open) {
  return `${open.length} accepted known limit${open.length === 1 ? '' : 's'} not holding: ${open.map(entry => `line ${entry.line}: ${entry.problem}`).join('; ')}`;
}

module.exports = Object.freeze({ POLISH_CAP, DONE_WHEN, MOVED, LIMITS_TITLE, sectionOf, polishRows, uncheckedRows, rowTicks, graphPrs, ROW_NUMBER, ROW_NUMBER_MAX, numbersLine, movedOffLine, doneWhenNumbers, doneWhenChecks, openBoxes, unreadable, doneWhenRows, knownLimits, openLimits, limitsNote, limitsText });
