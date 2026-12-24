'use strict';

// The review round cap and Lows as rows, read one way for every reader (gate rules, G2 review and Round
// cap). The merge train finder
// (`find`), the sweep's boarding read (programme-state.cjs boardingOf, so LAND_DUE and TRAIN_BOARD_DUE),
// the board's Fix due cell, FIX_DUE and the controller's turn-end owed check all call landingReview, so
// none of them can say a pull request lands while another says it owes a fix.
//
// The failure it prevents: from review round 2 a PASS that lists Lows or Mediums was refused by `find`
// and the sweep in every round, so four round-2 PASSes landed alone by hand on 6 Dec 2026, and the
// controller was pushed toward fix rounds the round cap forbids; and two gaps let findings land with no
// record at all (a PASS with no count lines read as clean, and a PASS with Lows stopped counting once
// main was merged into its pull request). Lows as rows (#1030 S3): every round-1 Low owed a builder fix
// round, so five Low-only fix rounds (PRs 1883, 1884, 1890, 1893 and 1894) were pulled back by hand on
// 8 Dec 2026 (INT-TK421-1643); now only a Medium or a Low the reviewer marks `then=fix` does.
//
// A G2 verdict comment (g2-verdict.cjs) carries, in its header (the lines after the first up to the first
// blank line; the second is the route stamp), in any order:
//
//   Lows: <n>
//   Mediums: <n>
//   Finding: <L|M><1-99> kind=<real|rare-tested|rare-untested> family=<a-z, 0-9 and -, 1 to 40> [fix=<https URL or store path>] [then=<row|fix|text>]
//
// exactly one Lows and one Mediums line, one Finding line per counted finding (its id starts L for a Low,
// M for a Medium), ids unique, `fix=` on a rare-tested finding only (where the tested fix is), and
// `then=` on a Low only, saying what happens to it before merge (INT-TK421-1643): `row` a row on its task,
// built with its next slice; `fix` a real defect in new code, the builder's fix; `text` a pull request body
// or wording Low, the controller's fix, recorded as a ticked row. The review post check
// (toolkit-gate-route.cjs) refuses a verdict with an unmarked Low; this reader still reads one (a verdict
// written before the mark) and holds it as a fix owed. The reader is default-deny: a header line holding
// anything but printable ASCII, a count or Finding line of any other shape, a second count line or a block
// that does not match the counts makes the block invalid. A FAIL carries the same lines.
//
// A rare Low nobody saw happen is a row only with proof (#1467, INT-TK421-1807): 51 of one task's 68 rows came
// from reviews, at least 15 of them never seen to happen, and each cost a build and a review. Two more header
// lines, outside the counts above:
//
//   Proof: <L id> <input|trace|guard|data|secret|customer> <where the proof is, or what is at risk>
//   Accepted Lows: <n>
//   Accepted: <L id> kind=rare-untested family=<family> file=<repository path[:line]> not=guard,data,secret,customer why=<the reason>
//
// A `rare-untested` Low marked `then=row` needs a Proof line (a failing input, or a real path traced to where it
// breaks); one that may loosen a safety guard, lose data, show a secret or harm the customer of a live app (a wrong
// price or amount, a wrong or missing document, a step they cannot finish) names that instead and needs no proof.
// Any other is an Accepted line: no row, no hold, its reason in the posted verdict. `not=guard,data,secret,customer` is the
// reviewer's own statement that it is none of those; in doubt it is a row. A missing or unreadable Proof is refused
// when the verdict is written and posted (proofProblems: toolkit-gate-post.cjs, toolkit-gate-route.cjs), never at
// landing, so a verdict posted before the rule keeps its meaning. An Accepted line of any other shape, a count that
// differs, or an id another verdict listed as a Finding makes the verdict invalid. Copies older than the rule
// read both lines as nothing, which is what they hold: a mark on the Finding line itself would have made those
// copies refuse the whole verdict. acceptedIn gives a verdict's accepted Lows to the search a later review runs
// (toolkit-lookup.cjs --accepted).
//
// The round is the verdict's place among the pull request's verdict comments from accounts that can write
// here, in the order they were first written, with comments of the same first line counted once (a verdict
// posted twice, or edited, is one round). Then, for the verdict that stands (at the head, or carried over
// clean main merges):
//   - no Lows and Mediums lines: `invalid` (never read as clean);
//   - Lows and Mediums 0: `ready`;
//   - round 1 with a Medium, a `then=fix` Low or an unmarked Low: `fix`, the builder's fix round, with
//     `owed` naming those findings (a round-1 verdict with counts and no Finding lines at all still reads as
//     `fix`, so FIX_DUE holds for verdicts written before the block existed);
//   - round 1 whose findings are all `then=row` or `then=text` Lows (Lows as rows), and round 2 or later
//     whatever the marks (the round cap): each finding must be a row on a task the pull request names (its
//     Closes, Fixes, Resolves, Completes or Refs lines, programme-rows.cjs namedTasks): a checkbox list item
//     at the top level of the DONE WHEN section (not in code, quotes, comments, generated blocks or nested
//     lists), ticked or not (ticked for a `then=text` Low), whose text starts `**PR <n> G2 <id>` or
//     `**PR <n> G2d <id>` (several ids joined by `, ` or ` and `), then ` (` or `:**`. With every finding
//     rowed it is `ready`; with some not, `rows`: the controller adds the rows (and fixes the body or
//     wording of a `then=text` Low before ticking its row), never a builder fix round. `unrowed` names every
//     finding still holding the landing, `unticked` those whose row is there but not ticked, `wording` the
//     `then=text` ones. A fix round answers only the fix it owed, so from round 2 the `then=row` and
//     `then=text` Lows of every earlier round's verdict (`carried`) need the same rows, text ones ticked,
//     even under a PASS that lists no findings of its own. No block, a block that does not match, an id an earlier verdict's block on the same
//     pull request already used, or a pull request that names no task is `invalid`; a task page that could
//     not be read is `unread`, never ready.
// A row stands for the fix to come: a rare finding with no tested fix counts as handled for landing once it
// is a row (INT-TK421-1602), and the row still blocks closing its task until it is fixed or the owner parks it.
// A parked finding is an entry of the page's ACCEPTED KNOWN LIMITS section with the same tag
// (programme-child-rows.cjs knownLimits): it counts as rowed, never as ticked. One whose approval does not
// hold blocks closing its task as an open row does, so it lands as an unticked row would.
//
// Accepted gap: a task whose rows are set (programme.cjs rows, a ROWS block) keeps no hand-written DONE WHEN
// list, so a finding row has to be written in the words under it; one written as a table row is not read.
// Pure: it loads its sibling readers and reads nothing but its arguments.

const g2 = require('./g2-verdict.cjs');
const { namedTasks } = require('./programme-rows.cjs');
const layout = require('./programme-page-layout.cjs');
const { doneWhenChecks, knownLimits } = require('./programme-child-rows.cjs');

const ID = '[LM][1-9][0-9]?';
const COUNT = /^(Lows|Mediums): (0|[1-9][0-9]{0,2})[ \t]*$/;
const COUNT_LIKE = /^[ \t]*(?:lows|mediums)\b/i;
const FINDING = /^Finding: ([LM][1-9][0-9]?) kind=(real|rare-tested|rare-untested) family=([a-z0-9-]{1,40})(?: fix=(https:\/\/[!-~]{1,300}|[A-Za-z0-9_][A-Za-z0-9._/-]{0,299}))?(?: then=(row|fix|text))?[ \t]*$/;
const FINDING_LIKE = /^[ \t]*finding\b/i;
const PRINTABLE = /^[\x20-\x7e\t]*$/;
const LINE_MAX = 400;
const ACCEPTED_COUNT = /^Accepted Lows: (0|[1-9][0-9]{0,2})[ \t]*$/;
const ACCEPTED = /^Accepted: (L[1-9][0-9]?) kind=rare-untested family=([a-z0-9-]{1,40}) file=([^\s/\\:~][^\s\\:]*)(:[0-9]+(?:-[0-9]+)?)? not=guard,data,secret,customer why=(.+)$/;
const PROOF = /^Proof: (L[1-9][0-9]?) (?:input|trace|guard|data|secret|customer) (.+)$/;
// Any line whose first word starts so, behind list, quote or bold marks too, is held to the shape.
const ACCEPTED_LIKE = /^[^A-Za-z]*accept/i;
const PROOF_LIKE = /^[^A-Za-z]*proof/i;
// A reason or a place in words, not `x`, `n/a` or `not tested`, and with no other line run into it, which nobody would count.
const says = text => (text.match(/[A-Za-z0-9]{2,}/g) || []).length >= 3 && !/\b(?:Finding|Accepted|Proof): ?[LM][0-9]/i.test(text);
// A Proof line that says there is none, and a file that is a stand-in for one.
const NO_PROOF = /^\W*(?:no|none|not|never|nothing|unknown|without)(?=[\s,;:]|$)/i;
const NO_FILE = /^(?:n\/a|none|unknown|tbd|various|[^A-Za-z0-9]+)$/i;
const ROW_TAG = new RegExp(`^\\*\\*PR ([1-9][0-9]{0,8}) G2d? (${ID}(?:(?:, | and )${ID})*)(?: \\(|:\\*\\*)`);

// What a verdict's header lines (g2-verdict.cjs headerLines) carry: { ok, lows, mediums, findings:
// [{ id, kind, family, fix, then }], blockless, problem } (`then` row, fix, text or null). `blockless` is true when the counts read and are not
// both 0 but no Finding line is there (the shape before the block existed). `accepted` holds the accepted Lows
// ([{ id, family, file, why }]) and `proofs` the Proof lines as written. `ok` is false with `problem`
// naming why for anything else that does not read.
function readBlock(lines) {
  const out = { ok: false, lows: null, mediums: null, findings: [], accepted: [], proofs: [], blockless: false, problem: null };
  let acceptedCount = null;
  const fail = problem => ({ ...out, ok: false, problem });
  for (const raw of Array.isArray(lines) ? lines : []) {
    const line = String(raw ?? '');
    if (line.length > LINE_MAX) return fail(`a header line is longer than ${LINE_MAX} characters`);
    if (!PRINTABLE.test(line)) return fail(`a header line holds a character that is not printable ASCII: \`${line.slice(0, 80).replace(/[^\x20-\x7e]/g, '?')}\``);
    if (COUNT_LIKE.test(line)) {
      const count = COUNT.exec(line);
      if (!count) return fail(`a count line does not read: \`${line.slice(0, 80)}\` (write \`Lows: <n>\` and \`Mediums: <n>\`)`);
      const key = count[1] === 'Lows' ? 'lows' : 'mediums';
      if (out[key] !== null) return fail(`it has two \`${count[1]}:\` lines`);
      out[key] = Number(count[2]);
      continue;
    }
    if (PROOF_LIKE.test(line)) { out.proofs.push(line); continue; }
    if (ACCEPTED_LIKE.test(line)) {
      const count = ACCEPTED_COUNT.exec(line);
      if (count) {
        if (acceptedCount !== null) return fail('it has two `Accepted Lows:` lines');
        acceptedCount = Number(count[1]);
        continue;
      }
      const entry = acceptedLow(line);
      if (!entry) return fail(`an Accepted line does not read: \`${line.slice(0, 80)}\` (${ACCEPTED_FORMAT})`);
      if (out.accepted.some(({ id }) => id === entry.id)) return fail(`${entry.id} is accepted twice`);
      out.accepted.push(entry);
      continue;
    }
    if (FINDING_LIKE.test(line)) {
      const found = FINDING.exec(line);
      if (!found) return fail(`a Finding line does not read: \`${line.slice(0, 80)}\` (${FINDING_FORMAT})`);
      const [, id, kind, family, fix = null, then = null] = found;
      if (kind === 'rare-tested' && !fix) return fail(`Finding ${id} is rare-tested with no \`fix=\` naming where the tested fix is`);
      if (kind !== 'rare-tested' && fix) return fail(`Finding ${id} is ${kind}, so it takes no \`fix=\` (only a rare-tested finding names its tested fix)`);
      if (fix && !fix.startsWith('https://') && fix.split('/').includes('..')) return fail(`Finding ${id}'s fix= path climbs out with ..`);
      if (then && id[0] === 'M') return fail(`Finding ${id} is a Medium, so it takes no \`then=\` (only a Low is marked row, fix or text; a Medium owes a fix in round 1)`);
      if (out.findings.some(entry => entry.id === id)) return fail(`Finding ${id} is listed twice`);
      out.findings.push({ id, kind, family, fix, then });
    }
  }
  const both = out.accepted.find(({ id }) => out.findings.some(entry => entry.id === id));
  if (both) return fail(`${both.id} is both a Finding and accepted: a Low is one or the other`);
  if ((acceptedCount ?? 0) !== out.accepted.length) return fail(`its \`Accepted Lows:\` count (${acceptedCount ?? 'none'}) and its Accepted lines (${out.accepted.length}) differ`);
  if (out.lows === null || out.mediums === null) return fail(`it has no ${out.lows === null && out.mediums === null ? '`Lows:` and `Mediums:` lines' : out.lows === null ? '`Lows:` line' : '`Mediums:` line'}`);
  const lows = out.findings.filter(entry => entry.id[0] === 'L').length;
  const mediums = out.findings.length - lows;
  if (!out.findings.length && out.lows + out.mediums > 0) return { ...out, ok: true, blockless: true };
  if (lows !== out.lows || mediums !== out.mediums) return fail(`its counts (Lows ${out.lows}, Mediums ${out.mediums}) and its Finding lines (${lows} L, ${mediums} M) differ`);
  return { ...out, ok: true };
}

const FINDING_FORMAT = 'one `Finding: <L|M><1-99> kind=<real|rare-tested|rare-untested> family=<a-z0-9-> [fix=<where>] [then=<row|fix|text>]` line per finding (`then=` on every Low, never on a Medium)';

const ACCEPTED_FORMAT = 'one `Accepted: <L1-99> kind=rare-untested family=<a-z0-9-> file=<repository path> not=guard,data,secret,customer why=<the reason, in words>` line per accepted Low, and `Accepted Lows: <n>`; only a rare-untested Low is accepted, and never one that may loosen a safety guard, lose data, show a secret or give an app\'s customer a wrong price or amount, a wrong or missing document or a step they cannot finish';
const PROOF_FORMAT = '`Proof: <L id> <input|trace> <where the failing input or the traced real path is>`, or `Proof: <L id> <guard|data|secret|customer> <what it may loosen, lose, show or get wrong for an app\'s customer>`, which needs no proof (in doubt, use it)';

// One Accepted line as { id, family, file, why }, or null when it is not exactly that shape.
function acceptedLow(line) {
  const [, id, family, file, , why] = ACCEPTED.exec(line) || [];
  return id && !file.split('/').includes('..') && !NO_FILE.test(file) && says(why) ? { id, family, file, why: why.trim() } : null;
}

// Every accepted Low a verdict comment lists ([{ id, family, file, why }]), read line by line whatever the rest of its
// header says, so one posted by hand with a wrong count is still found again. None for any other comment.
function acceptedIn(body) {
  return g2.VERDICT.test(String(body ?? '').split(/\r?\n/)[0]) ? g2.headerLines(body).map(line => acceptedLow(line)).filter(Boolean) : [];
}

// What a verdict about to be written or posted lacks in proof, in words: each `rare-untested` Low marked `then=row`
// with no Proof line, and each Proof line that does not read or names no Low of `findings`.
function proofProblems({ findings, proofs }) {
  const read = proofs.map(line => { const [, id, text] = PROOF.exec(line) || []; return { line, id: id && says(text) && !NO_PROOF.test(text) ? id : null }; });
  const lows = findings.filter(({ id }) => id[0] === 'L');
  const bad = read.filter(({ id }) => !id).map(({ line }) => `a Proof line does not read: \`${line.slice(0, 80)}\` (${PROOF_FORMAT})`);
  const stray = read.filter(({ id }) => id && !lows.some(low => low.id === id)).map(({ id }) => `the Proof line for ${id} names no Low this verdict lists as a Finding`);
  const unproved = lows.filter(({ id, kind, then }) => kind === 'rare-untested' && then === 'row' && !read.some(proof => proof.id === id))
    .map(({ id }) => `${id} is rare-untested and marked then=row with no proof: add ${PROOF_FORMAT}; else accept it with ${ACCEPTED_FORMAT}`);
  return [...bad, ...stray, ...unproved];
}

// The findings of a read block that owe the builder's fix in round 1: every Medium, and every Low marked
// `then=fix` or not marked at all.
const fixOwed = block => block.findings.filter(entry => entry.id[0] === 'M' || entry.then !== 'row' && entry.then !== 'text').map(entry => entry.id);

// True when the verdict's findings land as rows rather than a fix round: from round 2 always (the round
// cap), in round 1 when no finding owes a fix (Lows as rows). Only a block with Finding lines rows.
const rowsDecide = (block, round) => block.ok && !block.blockless && block.findings.length > 0 && (round >= 2 || !fixOwed(block).length);

// The verdict comments of writers, oldest first by when each was first written: [{ line, header, at }].
function verdictComments(comments) {
  return (Array.isArray(comments) ? comments : [])
    .filter(comment => comment && g2.WRITERS.includes(comment.author_association))
    .map((comment, index) => {
      const lines = String(comment.body || '').split(/\r?\n/);
      return { line: lines[0].replace(/[ \t]+$/, ''), header: g2.headerLines(comment.body), at: Date.parse(comment.created_at || '') || 0, index };
    })
    .filter(entry => g2.VERDICT.test(entry.line))
    .sort((a, b) => a.at - b.at || a.index - b.index);
}

// The verdicts' first lines in round order, each once.
function roundLines(comments) {
  return [...new Set(verdictComments(comments).map(entry => entry.line))];
}

// The round of the verdict whose first line is `line` (1 for the first), or the round after the last when
// no writer's comment carries it.
function roundOf(comments, line) {
  const lines = roundLines(comments);
  const at = lines.indexOf(String(line ?? '').replace(/[ \t]+$/, ''));
  return at < 0 ? lines.length + 1 : at + 1;
}

// The Finding lines (FINDING matches) that verdicts of earlier rounds than `line` listed in their header
// (each Finding line that reads, whatever the rest of that block).
function earlierFindings(comments, line) {
  const lines = roundLines(comments);
  const at = lines.indexOf(line);
  const earlier = new Set(at < 0 ? lines : lines.slice(0, at));
  return verdictComments(comments).filter(entry => earlier.has(entry.line))
    .flatMap(entry => entry.header.map(text => FINDING.exec(String(text))).filter(Boolean));
}

// The ids of the `then=row` and `then=text` Lows earlier rounds listed, each mapped to its mark (`text`
// wins when two copies differ). A fix round answers only the fix it owed, so these still need their rows,
// text ones ticked, whichever round lands the pull request; `then=fix` Lows and Mediums were fixed.
function carriedLows(comments, line) {
  const out = new Map();
  for (const [, id, , , , then] of earlierFindings(comments, line)) {
    if (id[0] === 'L' && (then === 'row' || then === 'text') && out.get(id) !== 'text') out.set(id, then);
  }
  return out;
}

// The finding ids a task page rows for pull request `pr`, each mapped to whether a row of it is ticked: the
// DONE WHEN rows (programme-child-rows.cjs doneWhenChecks) whose text starts with that pull request's tag, and the
// ACCEPTED KNOWN LIMITS entries with that tag (never ticked).
function rowTags(page, pr) {
  const ids = new Map();
  const body = layout.withoutBlocks(String(page ?? '').replace(/\r\n/g, '\n'));
  for (const row of doneWhenChecks(body)) {
    const tag = row.sure && row.top ? ROW_TAG.exec(row.text) : null;
    if (!tag || Number(tag[1]) !== pr) continue;
    for (const id of tag[2].split(/, | and /)) ids.set(id, ids.get(id) === true || row.ticked);
  }
  for (const limit of knownLimits(body)) {
    if (limit.tag?.pr !== pr) continue;
    for (const id of limit.tag.ids) if (!ids.has(id)) ids.set(id, false);
  }
  return ids;
}

// The task page text of a number a pull request body names, from GitHub's answer for it, read alike by `find`
// (the REST issues endpoint) and the sweep's boarding read (GraphQL issueOrPullRequest): an issue's body;
// a pull request (REST `pull_request`, GraphQL `__typename` PullRequest) has no task page and reads empty,
// so the row tags its body may quote never count; anything else reads as no answer (null).
function taskPageText(answer) {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
  if (answer.pull_request || answer.__typename === 'PullRequest') return '';
  return typeof answer.body === 'string' ? answer.body : answer.body === null ? '' : null;
}

// The task numbers a verdict whose findings land as rows needs read to judge it (rows on them), or [].
function tasksToRead({ comments, verdict, body, repository = null }) {
  if (!verdict) return [];
  const block = readBlock(verdict.header);
  const carried = block.ok && !block.blockless && carriedLows(comments, verdict.line).size > 0;
  if (!carried && !rowsDecide(block, roundOf(comments, verdict.line))) return [];
  return namedTasks(body, { repository });
}

// The landing state of `verdict` (g2-verdict.cjs verdictFor's answer for the verdict that stands) on pull
// request `number`: { state, round, lows, mediums, findings, owed, unrowed, unticked, tasks, reason }, state
// one of ready, fix, rows, invalid or unread (see the header). `issueBody(n)` gives a named task page's text,
// or null when it could not be read; it is called only for a verdict whose findings land as rows.
function landingReview({ comments, verdict, number, body, repository = null, issueBody = () => null }) {
  const round = roundOf(comments, verdict.line);
  const block = readBlock(verdict.header);
  const carriedMarks = carriedLows(comments, verdict.line);
  const carried = [...carriedMarks.keys()];
  const base = { round, lows: block.lows, mediums: block.mediums, findings: block.findings.map(entry => entry.id), carried, owed: [], unrowed: [], unticked: [], wording: [], tasks: [] };
  const invalid = reason => ({ ...base, state: 'invalid', reason });
  if (!block.ok) return invalid(block.problem);
  const reused = new Set(earlierFindings(comments, verdict.line).map(found => found[1]));
  // Any other verdict here counts, one of the same round too: accepting is never a way to drop a listed finding.
  const listed = new Set(verdictComments(comments).flatMap(entry => entry.header.map(text => FINDING.exec(String(text))?.[1])));
  const taken = block.accepted.map(({ id }) => id).filter(id => listed.has(id));
  if (taken.length) return invalid(`${taken.join(', ')} ${taken.length === 1 ? 'was' : 'were'} listed as a Finding by another verdict on this pull request, so what it owes stands: only a new Low, with a new id, is accepted`);
  if (block.lows + block.mediums === 0 && !carried.length) return { ...base, state: 'ready', reason: null };
  if (round < 2 && !rowsDecide(block, round)) return { ...base, owed: fixOwed(block), state: 'fix', reason: null };
  if (block.blockless) return invalid(`a round-${round} verdict with findings needs ${FINDING_FORMAT}`);
  const again = base.findings.filter(id => reused.has(id));
  if (again.length) return invalid(`${again.join(', ')} ${again.length === 1 ? 'was' : 'were'} already used by an earlier verdict on this pull request: a new finding takes a new id (an open one from an earlier round keeps its row and is not listed again)`);
  const tasks = namedTasks(body, { repository });
  if (!tasks.length) return invalid(`it names no task (Closes, Fixes, Resolves, Completes or Refs #<n>) to row its findings on`);
  const rowed = new Map();
  const unread = [];
  for (const task of tasks) {
    const page = issueBody(task);
    if (typeof page !== 'string') { unread.push(task); continue; }
    for (const [id, ticked] of rowTags(page, number)) rowed.set(id, rowed.get(id) === true || ticked);
  }
  // A `then=text` Low lands only with its row ticked: the controller fixed the body or wording first.
  const text = new Set([...block.findings.filter(entry => entry.then === 'text').map(entry => entry.id), ...carried.filter(id => carriedMarks.get(id) === 'text')]);
  const unrowed = [...base.findings, ...carried].filter(id => !rowed.has(id) || (text.has(id) && rowed.get(id) !== true));
  const unticked = unrowed.filter(id => rowed.has(id));
  const wording = unrowed.filter(id => text.has(id));
  if (!unrowed.length) return { ...base, tasks, state: 'ready', reason: null };
  if (unread.length) return { ...base, tasks, unrowed, unticked, wording, state: 'unread', reason: `the page of ${unread.map(task => `#${task}`).join(', ')} could not be read, so whether ${unrowed.join(', ')} ${unrowed.length === 1 ? 'has its row' : 'have their rows'} is not known` };
  return { ...base, tasks, unrowed, unticked, wording, state: 'rows', reason: rowsText({ unrowed, unticked, tasks, carried }) };
}

// What a `rows` review still lacks, in words: the findings with no row, and those whose row is not ticked,
// naming the ones an earlier round's verdict listed.
function rowsText({ unrowed, unticked, tasks, carried = [] }) {
  const on = tasks.map(task => `#${task}`).join(' or ');
  const missing = unrowed.filter(id => !unticked.includes(id));
  const earlier = unrowed.filter(id => carried.includes(id));
  return [missing.length ? `${missing.join(', ')} with no row on ${on}` : null, unticked.length ? `${unticked.join(', ')} with ${unticked.length === 1 ? 'its row' : 'their rows'} not ticked on ${on}` : null].filter(Boolean).join(' and ')
    + (earlier.length ? ` (${earlier.join(', ')} from an earlier round's verdict)` : '');
}

// The text a refused or held verdict gets: why the pull request does not land yet, and the next step.
function skipText(review, { number, head, verdict = 'PASS' }) {
  const at = String(head || '').slice(0, 12);
  const counted = [[review.lows, 'Low'], [review.mediums, 'open Medium']].filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}${count === 1 ? '' : 's'}`).join(' and ');
  if (review.state === 'fix') return `its ${verdict} for ${at} lists ${counted}: a fix is owed before it lands${review.owed?.length ? ` (${review.owed.join(', ')})` : ''}`;
  if (review.state === 'rows') {
    const unticked = review.unticked || [];
    const steps = [review.unrowed.some(id => !unticked.includes(id)) ? `adds a \`**PR ${number} G2 <id> (...)**\` DONE WHEN row for each` : null,
      (review.wording || []).length ? `fixes the pull request body or wording and ticks the row of ${review.wording.join(', ')}` : null].filter(Boolean);
    return `its round-${review.round} ${verdict} lists ${rowsText(review)}: the controller ${steps.join(', then ')} (${review.round < 2 ? 'Lows as rows' : 'round cap'}: no fix round)`;
  }
  if (review.state === 'unread') return `its round-${review.round} ${verdict} lists findings and ${review.reason}: run it again`;
  return `its ${verdict} for ${at} cannot land: ${review.reason}; the reviewer posts the verdict again with valid count lines and ${FINDING_FORMAT}`;
}

module.exports = Object.freeze({ ACCEPTED_FORMAT, FINDING, FINDING_FORMAT, PROOF_FORMAT, ROW_TAG, acceptedIn, proofProblems, readBlock, roundOf, rowTags, taskPageText, tasksToRead, landingReview, skipText });
