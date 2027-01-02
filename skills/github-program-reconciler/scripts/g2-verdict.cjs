'use strict';

// The one reader of `Toolkit-G2:` review verdict comments, shared by the merge train finder
// (repo/scripts/toolkit-merge-train-finder.cjs) and the programme sweep's boarding read
// (programme-state.cjs boardingOf). A verdict is a pull request comment whose first line is exactly
// `Toolkit-G2: PASS <40-hex head> tier=LIGHT|NORMAL|RISKY` (or FAIL), written by an account that can
// write to the repository (writer-standing.cjs); every other comment is ignored, and one whose author's right
// could not be read stops the reader (WriterUnread). After the route stamp (the second line) a verdict may carry `Lows: <n>`, the number of Low
// findings it lists (0 to 999), so ready work with Lows left is visible, and `Mediums: <n>`, the open Medium
// findings a PASS leaves (0 to 999); with no such line the count is unknown (null). The verdict's header is its
// lines after the first up to the first blank line (headerLines): the route stamp, then the count lines and the
// findings block that review-cap.cjs reads. It reads nothing but its arguments: each comment's own reader is asked for
// its author, last, once the comment holds a verdict.

const { counted, lastCounted } = require('./writer-standing.cjs');

const VERDICT = /^Toolkit-G2: (PASS|FAIL) ([0-9a-f]{40}) tier=(LIGHT|NORMAL|RISKY)[ \t]*$/;
const LOWS = /^Lows: (\d{1,3})[ \t]*$/;
const MEDIUMS = /^Mediums: (\d{1,3})[ \t]*$/;
// A verdict that failed only its pull request body carries the reviewer's UAT state to the fixed body.
const CARRY = /^Carry: body-only uat=(NOT_REQUIRED|OWNER_TEST_NEEDED|PASSED)[ \t]*$/;
// A short resolution review (gate rules, Fixes and delta reviews) names the PASS whose head it starts from.
const RESOLUTION = /^Review class: merge-resolution from=([0-9a-f]{40})[ \t]*$/;

const START = /from\s*=[\s`*_"']*[0-9a-f]{7}/i;

// Whether a line names that class, however it is written: it holds the words "review class" and "merge
// resolution" (only letters count, so markup, spacing, hyphens of any kind and hidden characters never hide
// them), or a `from=<commit>`, which only that line has (cut in two, misspelt or under another label).
function namesResolution(line) {
  const letters = String(line).normalize('NFKC').toLowerCase().replace(/[^a-z]/g, '');
  return (letters.includes('reviewclass') && letters.includes('mergeresolution')) || START.test(line);
}

// The PASS head a short resolution review starts from, read from a verdict's lines after its first: its
// SHA, null when no line names that class, or 'invalid' when one does and is not the one exact line in the
// header (the lines up to the first blank one). 'invalid' is never read as a full review: a short review
// whose class line is misplaced would else cover lines nobody read.
function resolutionFrom(lines) {
  const named = lines.filter(namesResolution);
  if (!named.length) return null;
  const end = lines.findIndex(line => !String(line).trim());
  const found = lines.slice(0, end < 0 ? lines.length : end).map(line => RESOLUTION.exec(String(line))).filter(Boolean);
  return named.length === 1 && found.length === 1 ? found[0][1] : 'invalid';
}

// The UAT state a body-only carry names, from the verdict comment's lines after its first; null
// without exactly one Carry line.
function carryFloor(lines) {
  const found = lines.map(line => CARRY.exec(String(line).trim())).filter(Boolean);
  return found.length === 1 ? found[0][1] : null;
}

// The newest verdict comment for `head` from an account that can write here, or null:
// { verdict, tier, route, carry, lows, mediums, at, link, line, header, created }. `route` is the comment's second line; `carry` is
// what `carryFloor(lines after the second)` makes of the rest (null without one); `lows` is the first
// `Lows: <n>` line after the second, or null, and `mediums` the same for `Mediums: <n>`; `at` is when the verdict was written or last edited,
// `created` when it was first written; `line` is its first line and `header` its header lines (headerLines);
// `resolution` is what resolutionFrom makes of every line after the first.
function verdictFor(comments, head, { carryFloor = () => null } = {}) {
  const found = (Array.isArray(comments) ? comments : [])
    .filter(Boolean)
    .map(comment => ({ comment, lines: String(comment.body || '').split(/\r?\n/) }))
    .map(({ comment, lines }) => ({ comment, lines, route: lines[1] ?? null, carry: carryFloor(lines.slice(2)), lows: lowsOf(lines.slice(2)), mediums: lowsOf(lines.slice(2), MEDIUMS), match: VERDICT.exec(lines[0]) }))
    .filter(entry => entry.match && entry.match[2] === head)
    // An edited verdict counts from its edit.
    .sort((a, b) => Date.parse(a.comment.updated_at || a.comment.created_at) - Date.parse(b.comment.updated_at || b.comment.created_at));
  const last = lastCounted(found);
  return last ? { verdict: last.match[1], tier: last.match[3], route: last.route, carry: last.carry, lows: last.lows, mediums: last.mediums,
    at: last.comment.updated_at || last.comment.created_at || null, link: last.comment.html_url || `verdict for ${head}`,
    line: last.lines[0].replace(/(?<![ \t])[ \t]+$/, ''), header: headerOf(last.lines), created: last.comment.created_at || null, resolution: resolutionFrom(last.lines.slice(1)) } : null;
}

const verdictOf = comment => VERDICT.exec(String(comment.body || '').split(/\r?\n/)[0]);

// Every head a verdict comment from an account that can write here names, PASS or FAIL, once each in
// comment order: a review was written for each, whatever the pull request's head is now.
function verdictHeads(comments) {
  const heads = counted(comments, verdictOf).map(comment => verdictOf(comment)[2]);
  return [...new Set(heads)];
}

// Every verdict comment from an account that can write here, for any head, as [{ verdict, head, at }] in the order they
// were written. A verdict keeps its place when it is edited later (PR 2219 G2 L13: an older FAIL edited after a newer
// round's PASS decided that round).
function postedVerdicts(comments) {
  return counted(comments, verdictOf).map(comment => ({ at: comment.created_at || null, match: verdictOf(comment) }))
    .map(({ at, match }) => ({ verdict: match[1], head: match[2], at })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// The last of postedVerdicts, or null, asking only the authors it takes to find it.
function lastPosted(comments) {
  const found = (Array.isArray(comments) ? comments : []).filter(Boolean).map(comment => ({ comment, match: verdictOf(comment) })).filter(entry => entry.match)
    .sort((a, b) => Date.parse(a.comment.created_at) - Date.parse(b.comment.created_at));
  const last = lastCounted(found);
  return last ? { verdict: last.match[1], head: last.match[2], at: last.comment.created_at || null } : null;
}

// The newest verdict comment from an account that can write here, for any head: { verdict, head, at }, or
// null. An edited verdict counts from its edit.
function newestVerdict(comments) {
  const found = (Array.isArray(comments) ? comments : []).filter(Boolean).map(comment => ({ comment, match: verdictOf(comment) })).filter(entry => entry.match)
    .sort((a, b) => Date.parse(a.comment.updated_at || a.comment.created_at) - Date.parse(b.comment.updated_at || b.comment.created_at));
  const last = lastCounted(found);
  return last ? { verdict: last.match[1], head: last.match[2], at: last.comment.updated_at || last.comment.created_at || null } : null;
}

// The first line of the newest verdict comment from an account that can write here, as a closed page keeps it, or null.
function newestVerdictLine(comments) {
  const found = (comments || []).filter(comment => /^Toolkit-G2: /.test(comment.body))
    .sort((a, b) => Date.parse(a.updated_at || a.created_at) - Date.parse(b.updated_at || b.created_at)).map(comment => ({ comment }));
  return lastCounted(found)?.comment.body.split(/\r?\n/, 1)[0] || null;
}

// Whether a pull request's head moved past its last passing review (#1430 row 11, #1808 INT-TK421-1703): no
// verdict names `head`, and the newest verdict is a PASS at an earlier head. Then { from, at, carried }: the
// PASS's head and time, and what `carries(from, head)` (programme-owner-steps.cjs carryReader) answers. Only
// `carried === true` (every commit since is a version-only bump or a main merge that is clean, generated-only
// or fixed by hand to both sides' changes in place) lets
// the PASS stand for the head; false or 'unknown' means the head needs a delta review. Null otherwise. The
// merge train finder and the turn-end owed check both judge a moved head here, so they never disagree.
function movedPast(comments, head, carries) {
  if (verdictFor(comments, head)) return null;
  const newest = newestVerdict(comments);
  if (!newest || newest.verdict !== 'PASS' || newest.head === head) return null;
  return { from: newest.head, at: newest.at, carried: carries(newest.head, head) };
}

// A verdict comment's header lines: every line after the first up to the first blank one (none when the
// second line is blank). Lines are split at LF or CRLF only, so a stray CR stays in its line.
function headerLines(body) {
  return headerOf(String(body ?? '').split(/\r?\n/));
}
function headerOf(lines) {
  const end = lines.findIndex((line, index) => index > 0 && !line.trim());
  return lines.slice(1, end < 0 ? lines.length : end);
}

// The first `Lows: <n>` line's count (or the first line `pattern` matches), or null when there is none.
function lowsOf(lines, pattern = LOWS) {
  for (const line of lines) {
    const match = pattern.exec(String(line));
    if (match) return Number(match[1]);
  }
  return null;
}

module.exports = Object.freeze({ LOWS, MEDIUMS, VERDICT, CARRY, carryFloor, headerLines, lastPosted, lowsOf, movedPast, newestVerdict, newestVerdictLine, postedVerdicts, resolutionFrom, verdictFor, verdictHeads });
