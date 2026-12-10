'use strict';

// Readers of a task page's checkbox rows, shared by the sweep's stale-work findings
// (programme-state.cjs) and the controller check. Pure functions over the page text; nothing here
// reads GitHub or writes anything.

// The polish child's row cap: at this many rows it is full, above it over cap.
const POLISH_CAP = 8;
const DONE_WHEN = /^#{1,6} +DONE WHEN\b.*$/im;

// The text under a heading, up to the next heading of the same or a higher level; null without it.
function sectionOf(body, heading) {
  const text = String(body || '').replace(/\r\n?/g, '\n');
  const start = heading.exec(text);
  if (!start) return null;
  const level = /^#+/.exec(start[0])[0].length;
  const rest = text.slice(start.index + start[0].length);
  const end = new RegExp(`^#{1,${level}} `, 'm').exec(rest);
  return { heading: start[0], text: end ? rest.slice(0, end.index) : rest };
}

// Polish rows are the checkboxes under the child's ROWS heading, else under DONE WHEN; the result
// says which it counted, so a body in another shape is visible rather than silently miscounted.
function polishRows(body) {
  for (const heading of [/^#{1,6} +ROWS\b.*$/im, DONE_WHEN]) {
    const found = sectionOf(body, heading);
    if (!found) continue;
    const rows = found.text.match(/^ {0,3}[-*+] \[[ xX]\] /gm) || [];
    return { rows: rows.length, under: /ROWS/i.test(found.heading) ? 'ROWS' : 'DONE WHEN' };
  }
  return { rows: 0, under: 'no ROWS or DONE WHEN heading' };
}

// The unchecked DONE WHEN rows of a page, nested ones too, and a row shown after a comment on its opening
// or closing line (text on the page, never a ticked box).
function uncheckedRows(body) {
  const doneWhen = sectionOf(body, DONE_WHEN);
  if (!doneWhen) return 0;
  let inside = false, shown = 0;
  for (const line of doneWhen.text.split('\n')) {
    const text = inside ? (line.includes('-->') ? shownText(line, true) : '') : shownAfterComment(line);
    if (/^[ \t]*[-*+] \[[ xX]\] /.test(text)) shown += 1;
    inside = inside ? !line.includes('-->') : /^ {0,3}<!--/.test(line) && commentLeftOpen(line);
  }
  return (doneWhen.text.match(/^[ \t]*[-*+] \[ \] /gm) || []).length + shown;
}

// What a reader takes of a task page to see a merged PR whose rows stay unticked. A default-deny
// reader over this subset of GitHub's Markdown, and nothing else:
//   - lines split on LF only (CRLF counts as LF); no other character starts a line;
//   - a row is `- [ ] ` or `- [x] ` (`*` or `+` for `-`, X in either case) with 0 to 3 spaces before
//     it, under an ATX heading whose text starts `DONE WHEN` or `ROWS`, up to the next heading of the
//     same or a higher level; fenced code (``` or ~~~, to its closing fence or the end) and an HTML
//     comment block (a line starting `<!--`, to the line holding `-->` after it) hold no rows or headings,
//     but a row the page shows after the comment's end, on its opening or its closing line, counts as an
//     unticked row (it shows as text);
//   - a merged PR is a row of the one STATE block the sweep draws (one BEGIN STATE line, then one END
//     STATE line) whose status cell starts MERGED and whose Merged SHA cell links a full commit.
// Only a row in that subset counts as ticked, and only such a STATE row as merged: a tab or deeper
// indent, a quote, another marker or check character, or any other shape is never read as either.
// `done_when` counts the rows under DONE WHEN alone (ticked, and all of them), for the graph's
// Progress count.
const ROWS_HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/;
const CHECKBOX = /^ {0,3}[-*+] \[([ xX])\] /;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const STATE_BEGIN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v\d+ .*-->$/;
const STATE_END = /^<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->$/;
const MERGED_ROW = /^\|.*\|#(\d+)\|MERGED(?: · [^|]*)?\|\[[0-9a-f]{7,40}\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/commit\/[0-9a-f]{40}\)\|$/;
// A generated block's BEGIN or END line (toolkit-managed-block.cjs markers).
const MANAGED = /^<!-- AI-AGENT-TOOLKIT:[^\s:]+:(BEGIN|END) /;

// The text a line shows outside its comments, '' when none: GitHub shows it as text, never as a
// checkbox. `inside`: the line starts inside a comment an earlier line opened. A comment's `-->` may
// follow its `<!--` at once (`<!-->` and `<!--->` are whole comments), and a comment left open runs to
// the line's end.
function shownText(line, inside) {
  let shown = '', at = 0;
  for (;;) {
    if (inside) {
      const end = line.indexOf('-->', at);
      if (end < 0) return shown.trim();
      at = end + 3;
    }
    const open = line.indexOf('<!--', at);
    if (open < 0) return (shown + line.slice(at)).trim();
    shown += line.slice(at, open);
    at = open + 2;
    inside = true;
  }
}

// The text a line that opens with a comment shows, or ''.
function shownAfterComment(line) {
  return /^ {0,3}<!--/.test(line) ? shownText(line, false) : '';
}

// Whether a line that opens with a comment leaves it open: Markdown ends a comment block on the first
// line holding `-->` after its `<!--`, so the next line is page text again.
function commentLeftOpen(line) {
  return !line.slice(line.indexOf('<!--') + 2).includes('-->');
}

// The one line walk both readers below share, so the rows the backfill converts are exactly the rows
// the count then counts. `top(line, index)` sees each line outside fenced code and comment blocks;
// `row(line, index, { doneWhen, generated, shown })` sees each such line that is neither a heading, a
// fence nor a comment, while it stands under a DONE WHEN or ROWS heading, and a comment line there that
// shows text after its end, with `shown` set to that text. `generated` is true between a generated
// block's BEGIN and END lines.
function walkRows(lines, { top = () => {}, row = () => {} }) {
  let fence = null, comment = false, section = 0, doneWhen = false, generated = 0;
  lines.forEach((line, index) => {
    if (fence) {
      if (new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t]*$`).test(line)) fence = null;
      return;
    }
    if (comment) {
      // The comment ends on this line; the text the page shows after its `-->` is read as on an opening line.
      if (!line.includes('-->')) return;
      comment = false;
      const shown = section ? shownText(line, true) : '';
      if (shown) row(line, index, { doneWhen, generated: generated > 0, shown });
      return;
    }
    top(line, index, generated > 0);
    const open = FENCE_OPEN.exec(line);
    if (open) { fence = open[1]; return; }
    if (/^ {0,3}<!--/.test(line)) {
      const managed = MANAGED.exec(line);
      if (managed) generated = Math.max(0, generated + (managed[1] === 'BEGIN' ? 1 : -1));
      comment = commentLeftOpen(line);
      const shown = section && !comment ? shownAfterComment(line) : '';
      if (shown) row(line, index, { doneWhen, generated: generated > 0, shown });
      return;
    }
    const heading = ROWS_HEADING.exec(line);
    if (heading) {
      if (section && heading[1].length <= section) section = 0;
      const named = /^(DONE WHEN|ROWS)\b/i.exec(heading[2]);
      if (named) { section = heading[1].length; doneWhen = /^DONE WHEN$/i.test(named[1]); }
      return;
    }
    if (section) row(line, index, { doneWhen, generated: generated > 0 });
  });
}

function rowTicks(body) {
  const lines = String(body || '').replace(/\r\n/g, '\n').split('\n');
  let ticked = 0, unticked = 0, doneTicked = 0, doneTotal = 0;
  const begins = [], ends = [];
  walkRows(lines, {
    top(line, index) {
      if (STATE_BEGIN.test(line)) begins.push(index);
      if (STATE_END.test(line)) ends.push(index);
    },
    row(line, index, { doneWhen, shown }) {
      // A row shown after a comment is text on the page, never a box: it counts as unticked.
      if (shown) { if (CHECKBOX.test(shown)) { unticked += 1; if (doneWhen) doneTotal += 1; } return; }
      const row = CHECKBOX.exec(line);
      if (row && row[1] === ' ') unticked += 1;
      else if (row) ticked += 1;
      if (row && doneWhen) { doneTotal += 1; if (row[1] !== ' ') doneTicked += 1; }
    },
  });
  const merged = begins.length === 1 && ends.length === 1 && begins[0] < ends[0]
    ? lines.slice(begins[0] + 1, ends[0]).map(line => MERGED_ROW.exec(line)).filter(Boolean).map(match => Number(match[1]))
    : [];
  return { ticked, unticked, merged: [...new Set(merged)].sort((a, b) => a - b), done_when: { ticked: doneTicked, total: doneTotal } };
}

// The DONE WHEN checkbox rows rowTicks counts, in page order: [{ ticked, text }], text after the box.
function doneWhenChecks(body) {
  const rows = [];
  walkRows(String(body || '').replace(/\r\n/g, '\n').split('\n'), {
    row(line, index, { doneWhen, shown }) {
      const row = doneWhen ? CHECKBOX.exec(shown || line) : null;
      if (row) rows.push({ ticked: !shown && row[1] !== ' ', text: (shown || line).slice(row[0].length).trim() });
    },
  });
  return rows;
}

// What the DONE WHEN backfill reads and writes, over the same walk as rowTicks. It converts only a
// page with no DONE WHEN checkbox row (rowTicks counts none), so a page that already shows a Progress
// count keeps its text. A plain row is a top-level list item under a DONE WHEN heading, above any
// `**Not in scope:**` label line there and outside any generated block: `- `, `* ` or `+ ` (the
// marker kept) or `1. ` / `1) ` (any number, written as `- `), with 0 to 3 spaces before it and text
// after it. It becomes an unticked `[ ] ` row with its text unchanged. Never converted: a checkbox
// row (counted instead), a nested item (indented past the list's first item), a thematic break, an
// item whose text already starts like a checkbox (`[ ]`, `[x]`, `[]`), a numbered line other than 1
// that continues a paragraph (GitHub shows it as text), rows in fenced code, comments, generated
// blocks or ROWS sections, and every other line. Returns { heading, checkboxes, plain, body }:
// whether a DONE WHEN heading stands outside generated blocks, its checkbox rows, the plain rows
// ({ line, from, to }) and the page with them converted, line endings kept (the same text when there
// are none).
const PLAIN_BULLET = /^( {0,3})([-*+]) +(\S.*)$/;
const PLAIN_NUMBERED = /^( {0,3})(\d{1,9})[.)] +(\S.*)$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const CHECKBOX_START = /^\[[ xX]?\]/;
const NOT_IN_SCOPE = /^ {0,3}\*\*Not in scope\b/i;
function doneWhenRows(body) {
  const text = String(body || '');
  const counted = rowTicks(text).done_when.total;
  const raw = text.split('\n');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let heading = false, checkboxes = 0, last = -2, previous = 'blank', listIndent = null, outOfScope = false;
  const plain = [];
  walkRows(lines, {
    top(line, index, generated) {
      const found = generated ? null : ROWS_HEADING.exec(line);
      if (found && /^DONE WHEN\b/i.test(found[2])) heading = true;
    },
    row(line, index, { doneWhen, generated, shown }) {
      // A comment line is never converted, and like any comment it ends the list (below).
      if (shown) return;
      // A heading, fence or comment between two lines ends the list the walk was in.
      if (index !== last + 1) { previous = 'blank'; listIndent = null; outOfScope = false; }
      last = index;
      if (NOT_IN_SCOPE.test(line)) outOfScope = true;
      if (!doneWhen || generated || outOfScope) { previous = 'blank'; listIndent = null; return; }
      if (/^[ \t]*$/.test(line) || THEMATIC_BREAK.test(line)) { previous = 'blank'; return; }
      const item = CHECKBOX.exec(line) ? { indent: /^ */.exec(line)[0].length, checkbox: true } : null;
      const bullet = item ? null : PLAIN_BULLET.exec(line);
      const numbered = item || bullet ? null : PLAIN_NUMBERED.exec(line);
      const found = item || bullet || numbered;
      if (!found) {
        if (previous !== 'item') { previous = 'text'; listIndent = null; }
        return;
      }
      const indent = item ? item.indent : found[1].length;
      const nested = listIndent !== null && indent > listIndent;
      const continues = numbered && Number(numbered[2]) !== 1 && previous === 'text';
      if (continues) return;
      if (!nested) listIndent = indent;
      previous = 'item';
      if (item) { if (!nested) checkboxes += 1; return; }
      if (nested || CHECKBOX_START.test(found[3])) return;
      const to = bullet ? `${bullet[1]}${bullet[2]} [ ] ${bullet[3]}` : `${numbered[1]}- [ ] ${numbered[3]}`;
      plain.push({ line: index + 1, from: line, to });
      raw[index] = to + (raw[index].endsWith('\r') ? '\r' : '');
    },
  });
  if (counted) return { heading, checkboxes: counted, plain: [], body: text };
  return { heading, checkboxes, plain, body: plain.length ? raw.join('\n') : text };
}

// Accepted known limits (INT-TK421-1583, -1585): a task page's `## ACCEPTED KNOWN LIMITS` section, after
// DONE WHEN, holds the findings the owner chose to park instead of fix. An entry there does not block
// closing the task and is never a DONE WHEN row (no row id, never ticked by a Rows line); one that does not
// hold counts as an open row, so a limit nobody approved still blocks the close. The failure it prevents:
// rare review findings either looped through fix rounds (PR 1787, 9 rounds) or vanished into prose, and an
// owner-parked finding had no place that let its task close.
//
// A default-deny reader over this subset, and nothing else:
//   - lines split on LF (CRLF counts as LF); fenced code (``` or ~~~) and HTML comment blocks hold nothing;
//   - the section is a `#` or `##` ATX heading whose text is `ACCEPTED KNOWN LIMITS` (any case), up to the next
//     heading of the same or a higher level;
//   - an entry is a list item at the top of that section (`-`, `*`, `+`, `1.` or `1)` with 0 to 3 spaces
//     before it, a `[ ]` or `[x]` box after it read past), with the lines straight under it up to a blank
//     line, the next item or a heading; a paragraph that reads like an entry (a `**PR <n> G2` tag, an
//     `Approved:` or a `Doc:`) is an entry too, with no nested list; a line or nested item that opens with a
//     `**PR <n> G2` tag starts an entry of its own; a comment's opening or closing line with text the page
//     shows after its `-->` is an entry; other text in the section (an opening sentence) is no entry;
//   - an entry holds exactly one `Approved: <record ID> (<link to that record's comment on this task>)`,
//     the record ID as decision records write it (`INT-TK421-1636`), and exactly one
//     `Doc: <repository path>.md#<anchor>`, the feature doc line where the limit is written down;
//   - an entry holding a comment's start or end (`<!--` or `-->`) does not hold: hidden or half-hidden text
//     never makes it hold, wherever the comment began.
// An entry may start `**PR <n> G2 <id>` (several ids as for a row) to say which review finding it parks.
const LIMITS_TITLE = 'ACCEPTED KNOWN LIMITS';
const LIMIT_ITEM = /^ {0,3}(?:[-*+]|[0-9]{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(.*)$/;
const ENTRY_SHAPED = /\*\*PR [1-9][0-9]{0,8} G2|\bApproved:|\bDoc:/;
const TAG_START = /^\*\*PR [1-9][0-9]{0,8} G2/;
const APPROVED = /(?:^|[ \t(])Approved: ([A-Z][A-Z0-9]{0,19}(?:-[A-Z0-9]{1,20}){0,3}-[1-9][0-9]{0,6}) \(https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/issues\/([1-9][0-9]{0,8})#issuecomment-([1-9][0-9]{0,19})\)/g;
const APPROVED_WORD = /\bApproved:/g;
const DOC = /(?:^|[ \t(])Doc: `?((?!\/)(?![^\s`#]*\.\.)[A-Za-z0-9_.][A-Za-z0-9_./-]{0,199}\.md)#([a-z0-9][a-z0-9-]{0,99})`?(?=$|[ \t.,;)])/g;
const DOC_WORD = /\bDoc:/g;
const LIMIT_TAG = /^\*\*PR ([1-9][0-9]{0,8}) G2d? ([LM][1-9][0-9]?(?:(?:, | and )[LM][1-9][0-9]?)*)(?: \(|:\*\*)/;
// The record kinds the owner's answer is posted as.
const OWNER_RECORD = /^(?:OWNER-DECISION|SCOPE-CONFIRMED)\b/;

// The entries of the ACCEPTED KNOWN LIMITS section, in page order: [{ line, text, tag, record, doc, problem }].
// `tag` is { pr, ids } or null; `record` is { id, repository, issue, comment } or null; `doc` is
// { path, anchor } or null; `problem` names why the entry's own text does not hold, or null.
function knownLimits(body) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const entries = [];
  let fence = null, comment = false, section = 0, entry = null;
  const close = () => { if (entry) entries.push(entry); entry = null; };
  lines.forEach((line, index) => {
    if (fence) {
      if (new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}[ \\t]*$`).test(line)) fence = null;
      return;
    }
    // Text the page shows after a comment's end, on its opening or its closing line, is an entry that never
    // holds (read): hidden or half-hidden text never makes it hold.
    if (comment) {
      if (!line.includes('-->')) return;
      comment = false;
      if (section && shownText(line, true)) entry = { line: index + 1, indent: 0, text: line.trim(), paragraph: true };
      return;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) { close(); fence = open[1]; return; }
    if (/^ {0,3}<!--/.test(line)) {
      close();
      comment = commentLeftOpen(line);
      if (section && shownAfterComment(line)) entry = { line: index + 1, indent: 0, text: line.trim(), paragraph: true };
      return;
    }
    const heading = ROWS_HEADING.exec(line);
    if (heading) {
      close();
      if (section && heading[1].length <= section) section = 0;
      if (heading[1].length <= 2 && heading[2].trim().toUpperCase() === LIMITS_TITLE) section = heading[1].length;
      return;
    }
    if (!section) return;
    if (/^[ \t]*$/.test(line)) { close(); return; }
    // A list item indented past a list entry's own marker is part of that entry (a nested list), unless it
    // opens with a finding tag; a paragraph entry has no nested list.
    const item = LIMIT_ITEM.exec(line);
    const indent = /^ */.exec(line)[0].length;
    if (item && (!entry || entry.paragraph || indent <= entry.indent || TAG_START.test(item[1].trim()))) { close(); entry = { line: index + 1, indent, text: item[1].trim() }; return; }
    // A line that opens with a finding tag starts its own entry, so it never takes the approval above it.
    if (entry && !item && TAG_START.test(line.trim())) { close(); entry = { line: index + 1, indent, text: line.trim(), paragraph: true }; return; }
    if (entry) entry.text += ` ${line.trim()}`;
    // A paragraph that reads like an entry is one, so an unapproved limit is never skipped.
    else if (ENTRY_SHAPED.test(line)) entry = { line: index + 1, indent, text: line.trim(), paragraph: true };
  });
  close();
  return entries.map(read);
}

function read({ line, text }) {
  text = text.slice(0, 4000);
  const tag = LIMIT_TAG.exec(text);
  const records = [...text.matchAll(APPROVED)];
  const docs = [...text.matchAll(DOC)];
  const out = { line, text, tag: tag ? { pr: Number(tag[1]), ids: tag[2].split(/, | and /) } : null, record: null, doc: null, problem: null };
  if (text.includes('<!--') || text.includes('-->')) return { ...out, problem: 'it holds an HTML comment: write its owner record and doc line as text the page shows' };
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
// (author association OWNER) or whose first line is not `<record ID> OWNER-DECISION` or `<record ID>
// SCOPE-CONFIRMED`. With `comments` an array that misses the record (a read that did not reach it), the
// entry does not hold: never closed on a record nobody read. Each open entry counts as an open row.
function openLimits(body, { issue = null, repository = null, comments = undefined } = {}) {
  const open = [];
  for (const entry of knownLimits(body)) {
    if (entry.problem) { open.push(entry); continue; }
    const { record } = entry;
    if (issue && repository && (record.issue !== Number(issue) || record.repository !== String(repository).toLowerCase())) {
      open.push({ ...entry, problem: `its record ${record.id} links a comment on another issue, not this task's` });
      continue;
    }
    if (!Array.isArray(comments)) continue;
    const found = comments.find(item => Number(item?.id) === record.comment);
    const first = String(found?.body || '').replace(/\r\n?/g, '\n').split('\n')[0].trim();
    const problem = !found ? `its record ${record.id} was not found among this task's comments`
      : found.author_association !== 'OWNER' ? `its record ${record.id} was not posted by the owner`
        : !first.startsWith(`${record.id} `) || !OWNER_RECORD.test(first.slice(record.id.length + 1)) ? `the comment it links is not the owner record ${record.id} (its first line must be \`${record.id} OWNER-DECISION\` or \`${record.id} SCOPE-CONFIRMED\`)`
          : null;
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

module.exports = Object.freeze({ POLISH_CAP, DONE_WHEN, LIMITS_TITLE, sectionOf, polishRows, uncheckedRows, rowTicks, doneWhenChecks, doneWhenRows, knownLimits, openLimits, limitsNote, limitsText });
