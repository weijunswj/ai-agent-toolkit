'use strict';

// Reads the user's typed merge approvals out of one message: which pull requests its lines name, and nothing about who sent it or
// whether it counts. The merge hold (toolkit-merge-hold.cjs) says what an approval is worth, records it and spends it.

const MAX_PROMPT_CHARS = 8000;
const LONGEST = `${MAX_PROMPT_CHARS.toLocaleString('en-GB')} characters`;
const SLUG = '[A-Za-z0-9._-]+\\/[A-Za-z0-9._-]+';
const MAX_APPROVAL_LINE = 200;
// The closed approval shape (owner decision of 13 Dec 2026): a typed approval is one whole line of
//   [yes|ok|okay[,]] merge [pr] <target> [(, | & | and | , and) <target>]... [at <sha>] [. | !]
// and nothing else, in any letter case, with ASCII spaces or tabs as the only blanks. A target is N,
// #N, owner/name#N or a pull request link (github.com/owner/name/pull/N, with or without https:// and
// www.), N being 1 to 6 digits with no leading zero. A head SHA (7 to 40 hex characters) goes with one
// target only. The line is read after trimming spaces and tabs at its ends and one matching run of 1
// to 3 backticks around it (`merge 618`, the way hosts show a suggested reply). Every other line
// approves nothing: anything more on the line (a hold word, a question, a quote, a condition) fails
// the whole match, so there is no list of exceptions to keep up. A list names only bare numbers or
// only named targets (owner/name#N or links): a mixed one (shapeApprovals) leaves the bare number's
// repository unnamed, so it is not the shape.
const SHAPE_BLANK = '[ \\t]';
const SHAPE_NUMBER = '[1-9]\\d{0,5}';
const SHAPE_LINK = `(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/(${SLUG})\\/pull\\/(${SHAPE_NUMBER})`;
// One target: groups 1 and 2 (owner/name#N), 3 and 4 (a link), 5 (bare or #N). The named forms come
// first, so reading the targets one by one never takes the digits that start an owner's name
// (`merge 1password/cli#5`) as a pull request number.
const SHAPE_TARGET = `(?:(${SLUG})#(${SHAPE_NUMBER})|${SHAPE_LINK}|#?(${SHAPE_NUMBER}))`;
// A comma needs a blank after it: `merge 622,623` reads as one number written with a separator.
const SHAPE_JOIN = `(?:${SHAPE_BLANK}*,${SHAPE_BLANK}+and${SHAPE_BLANK}+|${SHAPE_BLANK}*,${SHAPE_BLANK}+|${SHAPE_BLANK}*&${SHAPE_BLANK}*|${SHAPE_BLANK}+and${SHAPE_BLANK}+)`;
// The shape's opening, up to its first target: the optional yes or ok, merge and an optional pr.
const SHAPE_OPENING = `(?:(?:yes|ok|okay)${SHAPE_BLANK}*,?${SHAPE_BLANK}+)?merge${SHAPE_BLANK}+(?:pr${SHAPE_BLANK}+)?`;
const UNCAPTURED_TARGET = SHAPE_TARGET.replace(/\((?!\?)/g, '(?:');
// Group 1: the targets; group 2: the head SHA.
const APPROVAL_SHAPE = new RegExp(`^${SHAPE_OPENING}(${UNCAPTURED_TARGET}(?:${SHAPE_JOIN}${UNCAPTURED_TARGET})*)(?:${SHAPE_BLANK}+at${SHAPE_BLANK}+([0-9a-f]{7,40}))?[.!]?$`, 'i');
const SHAPE_TARGETS = new RegExp(SHAPE_TARGET, 'gi');
// The merges a text names anywhere, group 1 their targets.
const NAMED_MERGES = new RegExp(`(?<![\\w-])merge${SHAPE_BLANK}+(?:pr${SHAPE_BLANK}+)?(${UNCAPTURED_TARGET}(?:${SHAPE_JOIN}${UNCAPTURED_TARGET})*)`, 'gi');
// A line's list number as Markdown has one, up to two blanks in, and the rest of the line. A merge line behind one
// (`1. merge 618`) counts only where that item of the list the owner was shown is that merge (toolkit-numbered-approval.cjs).
const NUMBERED = /^ {0,2}([1-9]\d{0,2})[.)](?:[ \t]+(.*))?$/;
// The start of such a line that becomes an approval if it loses its end. Its target is whole, since numbered steps in a
// brief often merge a branch ("1. Merge origin/main").
const NUMBERED_START = new RegExp(`^ {0,2}\`{0,3}${SHAPE_BLANK}*[1-9]\\d{0,2}[.)]${SHAPE_BLANK}+\`{0,3}${SHAPE_BLANK}*${SHAPE_OPENING}${UNCAPTURED_TARGET}`, 'i');
// The start of a line that becomes an approval if it loses its end (the brief check,
// plantedApproval): after blanks and up to 3 backticks and blanks, the shape's opening and the first
// character of a target (#, a digit, owner/ or a link).
const SHAPE_START = new RegExp(`^${SHAPE_BLANK}*\`{0,3}${SHAPE_BLANK}*${SHAPE_OPENING}(?:[#0-9]|[A-Za-z0-9._-]+\\/|(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/)`, 'i');
// What the chat is told when a line holds merge and a number but is not the shape (recordPromptNote).
const SHAPE_TEXT = 'a typed merge approval is one line that is only `merge 618`, with an optional `yes, ` or `ok, ` before it, `PR` before the number, `#618`, `owner/name#618` or the pull request link for the number, a list such as `merge 601, 605 and 609` (only numbers, or only `owner/name#N` and links), `at <sha>` after a single pull request, and one `.` or `!` at the end';
// One list marker: a bullet, a checkbox, a footnote's label ([^1]:), (1), 1. 1) 1: (not the start of a time such as
// 17:00), or a letter marker such as a) or b. A fence is looked for under any number of them (openedBlock).
const LIST_MARKER = /^\s*(?:[-*+\u2022]|\[[ x]?\]|\[\^[^ \t]+?\]:|\(\d{1,9}\)|\d{1,9}[.):](?!\d)|[a-z][.)](?!\d+\s))\s*/i;

const PROMPT_LINES = /\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/;

// A fenced code block's opening or closing line (``` or ~~~, after any indent or list marker); a
// backtick fence never has a backtick after its run, so ```merge 618``` is a code span, not a fence.
const FENCE = /^(`{3,})[^`]*$|^(~{3,})/;
// The line ends Markdown knows. In a message that has them, what PROMPT_LINES breaks off elsewhere is no line of its own, so
// it opens or closes nothing for sure.
const LINE_ENDS = /\r\n|[\n\r]/;
// Characters nobody sees, which hide no opening line.
const HIDDEN = /\p{Default_Ignorable_Code_Point}/gu;
// What stands before the ticks of a line that surely opens a block: blanks, bullets and 1. (another number may be text).
const SURE_OPENING = /^[ \t]*(?:(?:[-*+]|1[.)])[ \t]+)*(?=`{3}|~{3})/;
// How many columns a text takes, a tab going on to the next fourth one as in Markdown.
const columnsOf = text => [...text].reduce((columns, sign) => columns + (sign === '\t' ? 4 - columns % 4 : 1), 0);
const CLOSING = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;
// A footnote's label behind the marks of the list items that hold it, and one that surely opens a block right behind it. The
// footnote holds the lines that stand at least FOOTNOTE_COLUMN columns in from where it stands, and blank ones.
const FOOTNOTE_COLUMN = 4;
const FOOTNOTE = /^([ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*)\[\^[^\] \t]+\]:/;
const FOOTNOTE_OPENING = /^\[\^[^\] \t]+\]:[ \t]*(?=`{3}|~{3})/;
// The column left of which a line surely stands outside the footnote `raw` starts. With no list mark before it, the label may
// stand up to three columns further in than what holds it.
function footnoteEdge(raw) {
  const [, before] = FOOTNOTE.exec(raw) ?? [];
  if (before === undefined) return 1;
  return before.trim() ? columnsOf(before) + FOOTNOTE_COLUMN : Math.max(FOOTNOTE_COLUMN, columnsOf(before) + 1);
}
// The start of a comment, or of a <?, <!X or CDATA mark, that Markdown takes whole up to the line that holds its end: ticks in
// it open nothing. It starts a line, or stands right behind the marks of a list item or a footnote.
const COMMENT = /^((?:[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]|\[\^[^\] \t]+\]:))*[ \t]*)(<!--|<\?|<!\[CDATA\[|<![A-Z])/i;
const COMMENT_ENDS = Object.freeze({ '<!--': '-->', '<?': '?>', '<![CDATA[': ']]>' });
const SURE_COMMENT = /^<(?:!--|\?|!\[CDATA\[|![A-Z])/;

// The code block a line may open: { ticks, column }, or null. The rule: whatever may open a block opens it, and only what
// surely ends that block closes it, so a line never counts where Markdown may show it as code. `column` is where the ticks
// stand, Infinity where no line can be known to close the block: it then runs to the end of the message. `leave` is the
// column left of which a line surely stands outside the footnote that holds the block, and ends both; 0 where none holds it.
function openedBlock({ raw, whole }) {
  let text = raw.replace(HIDDEN, '').trim();
  let labelled = false;
  for (let mark = LIST_MARKER.exec(text); mark; mark = LIST_MARKER.exec(text)) {
    labelled ||= mark[0].includes('[^');
    text = text.slice(mark[0].length);
  }
  const [, ticks, tildes] = FENCE.exec(text) ?? [];
  if (!ticks && !tildes) return null;
  const before = whole ? SURE_OPENING.exec(raw) : null;
  const column = before ? columnsOf(before[0]) : whole && FOOTNOTE_OPENING.test(raw) ? FOOTNOTE_COLUMN : Infinity;
  return { ticks: ticks || tildes, column, leave: labelled ? footnoteEdge(raw) : 0 };
}

// The block that is open after a line inside `block`, or null where the line closes it: nothing but the same marks, as many
// or more, in the column of the opening ones (or up to three blanks in). A line further left may end the list item that
// holds the block, and the next ticks then open another, so nothing closes it for sure any more.
function blockAfter(block, { raw, whole }) {
  const [, blanks, ticks] = (whole && CLOSING.exec(raw)) || [];
  const column = columnsOf(blanks ?? /^[ \t]*/.exec(raw)[0]);
  if (ticks?.startsWith(block.ticks) && column >= block.column && column <= Math.max(block.column, 3)) return null;
  return column < block.column && /[^ \t]/.test(raw) ? { ...block, column: Infinity } : block;
}

// The comment a line may start: { end, column, sure }, or null. A line further left than `column` is outside the list item or
// footnote that holds it, and so outside the comment. `sure` says it can be nothing else.
function startedComment({ raw, whole }) {
  const [, before, mark] = COMMENT.exec(raw) ?? [];
  if (!mark) return null;
  const column = before.includes('[^') ? footnoteEdge(raw) : before.trim() ? columnsOf(before) : 0;
  return { end: COMMENT_ENDS[mark.toUpperCase()] ?? '>', column, sure: whole && SURE_COMMENT.test(raw) };
}

// One way to read a message up to a line: outside everything, right behind a comment (`behind`, where a line four columns in is
// code), in a code block or in a comment. Where a line may start a comment and may not, the message is read both ways from
// there, and a merge line counts only where no way has it as code.
const CODE_COLUMN = 4;
const OUTSIDE = Object.freeze({});
const BEHIND = Object.freeze({ behind: true });
const inComment = (comment, { raw, whole }) => (!raw.includes(comment.end) ? [{ comment }] : whole ? [comment.sure ? BEHIND : OUTSIDE] : [OUTSIDE, { comment }]);

// What a line is in one reading, and the readings behind it: { code, opens, next }.
function readLine(reading, line) {
  const { block, comment, behind } = reading, { raw, first } = line;
  const blank = !/[^ \t]/.test(raw), column = columnsOf(/^[ \t]*/.exec(raw)[0]);
  const leftOf = edge => first && !blank && column < edge;
  if (block && !leftOf(block.leave)) {
    const after = blockAfter(block, line);
    return { code: true, next: [after ? { block: after } : OUTSIDE] };
  }
  if (comment && !leftOf(comment.column)) return { code: false, next: inComment(comment, line) };
  const opened = openedBlock(line);
  if (opened) return { code: true, opens: true, next: [{ block: opened }] };
  if (behind && (blank || column >= CODE_COLUMN)) return { code: !blank, next: [reading] };
  const started = startedComment(line);
  return { code: false, next: started ? [...(started.sure ? [] : [OUTSIDE]), ...inComment(started, line)] : [OUTSIDE] };
}

// The readings of a message, each once.
const readingKey = ({ block, comment, behind }) => (block ? `${block.ticks} ${block.column} ${block.leave}` : comment ? `${comment.end} ${comment.column} ${comment.sure}` : String(behind));
const eachOnce = readings => (readings.length > 1 ? [...new Map(readings.map(reading => [readingKey(reading), reading])).values()] : readings);

// A line without its blanks at the ends and one matching run of 1 to 3 backticks around it.
function shapeLine(line) {
  const trimmed = line.replace(/^[ \t]+|[ \t]+$/g, '');
  const span = /^(`{1,3})([^`]*)\1$/.exec(trimmed);
  return span ? span[2].replace(/^[ \t]+|[ \t]+$/g, '') : trimmed;
}

// The pull requests a text of targets names, each once: [{ repository|null, pr }].
function targetsIn(text) {
  const found = [];
  for (const target of text.matchAll(SHAPE_TARGETS)) {
    const repository = target[1] || target[3] || null;
    const pr = Number(target[2] || target[4] || target[5]);
    if (!found.some(item => item.pr === pr && (item.repository || '').toLowerCase() === (repository || '').toLowerCase())) found.push({ repository, pr });
  }
  return found;
}
// The merges a text names, wherever they stand in it: [{ repository|null, pr }].
const mergesNamed = text => [...text.matchAll(NAMED_MERGES)].flatMap(([, targets]) => targetsIn(targets));

// One line's approvals: [{ repository|null, pr, sha|null }], or null when the line is not the shape.
function shapeApprovals(line) {
  if (line.length > MAX_APPROVAL_LINE) return null;
  const match = APPROVAL_SHAPE.exec(line);
  if (!match) return null;
  const found = targetsIn(match[1]);
  // A list that mixes a named target (owner/name#N or a link) with a bare N or #N names no single
  // repository for the bare one: "merge owner/b#5 and 6" may mean owner/b's 6, not this folder's,
  // so the line is not the shape in either order.
  if (found.some(item => item.repository) && found.some(item => !item.repository)) return null;
  // A head SHA pins one pull request; after a list it names no single head, so the line is not one.
  const sha = match[2] ? match[2].toLowerCase() : null;
  if (sha && found.length !== 1) return null;
  return found.map(item => ({ ...item, sha }));
}

// One line as { number, text, approval } where it starts with a list number, `approval` the one merge the rest of it
// approves or null; else null. The ticks may stand around the whole line or around the merge alone.
function numberedLine(raw) {
  const [, number, text = ''] = NUMBERED.exec(raw) ?? NUMBERED.exec(/^ {0,2}`/.test(raw) ? shapeLine(raw) : '') ?? [];
  if (!number) return null;
  const items = raw.length > MAX_APPROVAL_LINE ? null : shapeApprovals(shapeLine(text));
  return { number: Number(number), text, approval: items?.length === 1 ? items[0] : null };
}

// Whether a line names a merge and a number, so that somebody may have meant it as an approval.
const namesMerge = line => /merge/i.test(line) && /\d/.test(line);

// What the chat is told when a plain message has a line with merge and a number but no line in the
// approval shape: nothing was approved, the shape, and that the merge card is the normal way.
const SHAPE_NOTE = `Toolkit recorded no merge approval from this message: ${SHAPE_TEXT}, and nothing else on the line, in a message of at most ${LONGEST}. The merge card is the normal way to approve (the hold shows it when the merge runs); a typed line is the fallback. Do not ask the user to type it again unless they want to approve.`;

// What the chat is told of a message past the limit with such a line in it.
const CUT_NOTE = `Toolkit recorded no merge approval from this message: it is longer than the ${LONGEST} Toolkit reads of one, and what stands past them may change what a merge line in it means. If the user meant to approve a merge with it, tell them in one line that it did not count and how to approve it; where this app has a merge card, the card asks them when the merge runs.`;

// What the chat is told of a merge line that a code block with no sure end took with it.
const BLOCK_NOTE = 'Toolkit did not count a merge line in this message: it stands behind a code block whose end is not clear, so it may be part of the code. A block ends for sure only at a line with nothing but the marks that opened it, right below them. If the user meant to approve a merge with that line, tell them in one line that it did not count and that it does in a message of its own; where this app has a merge card, the card asks them when the merge runs.';

// The approvals in one typed message, its lines with a list number (numberedLine), whether a line outside a fence held
// merge and a number without being either, and whether anything at all stands beside the numbered lines, a fence
// included: { found: [{ repository|null, pr, sha|null }], numbered, missed, loose, cutNote, note }. `cutNote` is what the chat
// is told where a merge line was left out and none counts, `note` the same beside lines that may, each '' for nothing to say.
// A message longer than MAX_PROMPT_CHARS approves nothing, whatever stands past them, blanks too.
// The failure that prevents: "1. merge 5", "Do not do it yet" and blanks past the limit lost its last line without a word
// and approved the merge. No line inside a fenced code block counts, so pasted output in a fence carries no approval; one
// with no sure end runs to the end of the message, and a merge line in it, or in one that may be none, is told (BLOCK_NOTE).
function readApprovals(prompt) {
  const found = [];
  const numbered = [];
  let missed = false;
  let loose = false;
  let readings = [OUTSIDE], inBlock = [];
  const unclear = [];
  // A byte order mark at its head is no part of the first line.
  const text = String(prompt || '').replace(/^\ufeff/, '');
  if (text.length > MAX_PROMPT_CHARS) return { found, numbered, missed, loose: true, cutNote: text.split(PROMPT_LINES).some(namesMerge) ? CUT_NOTE : '', note: '' };
  const lines = text.split(LINE_ENDS.test(text) ? LINE_ENDS : PROMPT_LINES).flatMap(line => line.split(PROMPT_LINES).map((raw, at, parts) => ({ raw, whole: parts.length === 1, first: at === 0 })));
  for (const line of lines) {
    const { raw } = line;
    const ways = readings.map(reading => readLine(reading, line)), code = ways.filter(way => way.code);
    readings = eachOnce(ways.flatMap(way => way.next));
    if (code.length) {
      loose = true;
      if (code.every(way => way.opens)) inBlock = [];
      else inBlock.push(raw);
      if (code.length < ways.length) unclear.push(raw);
      continue;
    }
    const items = shapeApprovals(shapeLine(raw));
    const answer = items ? null : numberedLine(raw);
    if (answer) numbered.push(answer);
    else if (raw.trim()) loose = true;
    if (items) found.push(...items);
    else if (!answer?.approval && namesMerge(raw)) missed = true;
  }
  const note = [...(readings.some(({ block }) => block) ? inBlock : []), ...unclear].some(raw => shapeApprovals(shapeLine(raw)) || numberedLine(raw)?.approval) ? BLOCK_NOTE : '';
  return { found, numbered, missed, loose, cutNote: found.length || numbered.some(line => line.approval) ? '' : note, note };
}

// The approvals in one typed message: [{ repository|null, pr, sha|null }].
function approvalsIn(prompt) { return readApprovals(prompt).found; }

// Whether a message holds a merge line, with a list number in front of it or without, and what the chat is told where the
// only ones were left out: { holds, cutNote }.
function holdsMergeLine(prompt) {
  const { found, numbered, cutNote } = readApprovals(prompt);
  return { holds: found.length > 0 || numbered.some(line => line.approval), cutNote };
}

// The merge lines one prompt can approve with, whichever chat it is in: { message } and what readApprovals gives, with
// `message` as `gate` (the governance gate module) reads the prompt, and no line where its markup bars it.
function mergeLines(prompt, gate) {
  const message = gate.ownerMessage(prompt);
  const barred = message.wrapped ? !message.approvalEligible : message.markup || gate.hasFrameMarkup(message.text);
  return { message, ...(barred ? { found: [], numbered: [], missed: false, loose: false, cutNote: '', note: '' } : readApprovals(message.text)) };
}

// Whether a line could become an approval when the host cuts it: it starts with the shape's opening
// and a target. A cut only ever removes a line's end, so a line that does not start this way never
// becomes the shape, and every line the reader counts starts this way (the brief check, S2).
function shapeStart(line) { return SHAPE_START.test(line) || NUMBERED_START.test(line); }

module.exports = Object.freeze({ MAX_APPROVAL_LINE, PROMPT_LINES, SHAPE_NOTE, SLUG, approvalsIn, holdsMergeLine, mergeLines, mergesNamed, shapeStart });
