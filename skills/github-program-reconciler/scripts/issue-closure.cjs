'use strict';

// Prevent closing an issue while any native descendant remains open. This module is also
// shipped with the copyable skill; transport and policy are explicit constructor inputs.
const REPOSITORY = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;
const { performance } = require('node:perf_hooks');
const { WriterStanding, lastCounted, unlessUnread, writes } = require('./writer-standing.cjs');
const KEYWORD = '\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b';
const TARGET = '(?:https://github\\.com/[a-z0-9_.-]+/[a-z0-9_.-]+/(?:issues|pull)/[1-9][0-9]*(?:#[a-z0-9_-]+)?|GH-0*[1-9][0-9]*|(?:[a-z0-9_.-]+/[a-z0-9_.-]+)?#0*[1-9][0-9]*)(?![a-z0-9_/#-])';
const MARKDOWN = `\\[[^\\]\\r\\n]*\\]\\([ \\t]*(${TARGET})[ \\t]*\\)`;
const REFERENCE = `(?:${MARKDOWN}|(${TARGET}))`;

// Every text is read as written, not as its page shows it: one more word read here only refuses more.
function closingReferences(text, repository) {
  if (typeof text !== 'string' || !REPOSITORY.test(repository)) throw new Error('Invalid closing-reference input.');
  if (text.length > 1024 * 1024) throw new Error('Closing-reference text exceeds the read bound.');
  let words = 0;
  for (const ignored of text.matchAll(new RegExp(KEYWORD, 'gi'))) {
    if (++words > 1000) throw new Error('Too many closing words to inspect.');
  }
  const lines = [0];
  for (let offset = 0; offset < text.length; offset += 1) if (text[offset] === '\n') lines.push(offset + 1);
  const lineAt = offset => {
    let lo = 0; let hi = lines.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (lines[mid] <= offset) lo = mid + 1; else hi = mid; }
    return lo;
  };
  const result = [];
  const add = (target, offset, pattern, word) => {
    if (result.length >= 1000) throw new Error('Too many closing targets to inspect.');
    const url = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(issues|pull)\/(\d+)/i.exec(target);
    const short = /^(?:GH-|([^#]+)?#)(\d+)/i.exec(target);
    const number = Number(url ? url[3] : short[2]);
    if (!Number.isSafeInteger(number)) throw new Error('Invalid issue number.');
    result.push({ repository: (url?.[1] || short?.[1] || repository).toLowerCase(), number,
      offset, line: lineAt(offset), wordLine: lineAt(word), pattern, pullLink: url?.[2].toLowerCase() === 'pull' });
  };
  // GitHub's documented short forms and `GH-<n>` (commits and pull request bodies of that form alone closed issues
  // in public repositories), each with leading zeros too (`GH-0013` closed issue 13), with defensive URL/Markdown matching. A `/pull/<n>` link counts too: commits with one after a
  // closing word closed those pull requests. The closing word reaches its
  // first target across any white space, line breaks and blank lines included: GitHub closed #1808 from a
  // commit message whose subject ended "the same fix" and whose body began "#1808 row 132" (c6c0524,
  // 18 Dec 2026). Lists continue only across explicit list separators, never arbitrary intervening prose.
  const adjacent = new RegExp(`${KEYWORD}\\s*(?::\\s*)?(${REFERENCE}(?:[ \\t]*(?:,|and\\b|&)[ \\t]*${REFERENCE})*)`, 'gi');
  for (const match of text.matchAll(adjacent)) {
    for (const ref of match[1].matchAll(new RegExp(REFERENCE, 'gi'))) add(ref[1] || ref[2], match.index + match[0].indexOf(match[1]) + ref.index, 'closing-keyword', match.index);
  }
  // Incident defence, not a claim about independently verified GitHub grammar.
  const incident = new RegExp(`\\b(?:closed|resolved)\\b[ \\t]*(?::[ \\t]*)?\\(see[ \\t]+${REFERENCE}[ \\t]*\\)`, 'gi');
  for (const match of text.matchAll(incident)) add(match[1] || match[2], match.index, 'incident-record-link', match.index);
  return result;
}

// What a refusal adds for a reading of `ref` no public evidence proves, "" for a proved one. `inCommit` says the
// text is a commit message, by default read from the source checkPullRequest names. Reading more than GitHub is
// proved to is the safe side: a squash merge may copy a pull request's title and body into its commit message.
function unprovedClosing(ref, inCommit = /^(?:commit|merge override) /.test(ref.source || '')) {
  const proved = ref.pullLink ? 'a /pull/ link after a closing word only in a commit message, where it names a pull request'
    : ref.wordLine !== ref.line && !inCommit ? 'a closing word across a line break only in a commit message' : null;
  return proved ? ` GitHub is proved to act on ${proved}; Toolkit counts it here to be safe.` : '';
}

// The UAT a task's generated programme STATE block records as still owed, or null, whoever owes it
// (the agent first, then the owner). Only the block's own UAT counts; text elsewhere in the body does
// not. The renderer (programme-state.cjs renderChildBlockBody) writes it as one segment of the hidden
// task status line, `<!-- Task status: <status> · UAT: <state> -->` (the PR GRAPH shows it as
// `Agent UAT owed` or `Owner UAT owed`);
// pages an older Toolkit drew still carry it in the STATUS line, `... · UAT: <state> · Review: ...`,
// or as the legacy `- UAT: <state>; review:` line. Any owed UAT segment in the block refuses, so a hand-made block or a spoofed segment can
// only add a refusal. A settled one (settledUat) counts only from a block Toolkit drew that nobody changed (IssueClosureGuard settledOnPage).
const STATE_BLOCK = /<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v\d+[^\r\n]*?-->([\s\S]*?)<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->/g;
const OWED_STATES = '(PENDING|UAT_PARTIAL_REQUIRED|UAT_FULL_REQUIRED)\\b';
const OWED_UAT = [new RegExp(`(?:^| · )UAT: ${OWED_STATES}`, 'm'), new RegExp(`^- UAT: ${OWED_STATES}[^\\r\\n]*; review: `, 'm')];
// The recorded UAT states that settle a test, and the one rule for it, the page's and the explicit close's: recorded so at that
// pull request's own head (`at` may be a short SHA).
const SETTLED_UAT = Object.freeze(['NOT_REQUIRED', 'PASSED', 'UAT_RETAINED']);
const uatSettles = ({ state, at_head: at } = {}, head) => SETTLED_UAT.includes(state) && /^[0-9a-f]{7,40}$/.test(at || '') && typeof head === 'string' && head.startsWith(at);
// The UAT a task page's STATE block says is settled, and at which commit: { state, at_head }, or null.
const SETTLED_LINE = new RegExp(`^<!-- Task status: .* \u00b7 UAT: (${SETTLED_UAT.join('|')})(?: at | \\(STALE_HEAD, was )([0-9a-f]{7,40})\\)? -->$`, 'm');
const settledUat = block => { const said = SETTLED_LINE.exec(block || ''); return said && { state: said[1], at_head: said[2] }; };
function owedUat(body) {
  if (typeof body !== 'string') return null;
  for (const block of body.matchAll(STATE_BLOCK)) for (const pattern of OWED_UAT) { const owed = pattern.exec(block[1]); if (owed) return owed[1]; }
  return null;
}

// The pull requests a PR body reverts with GitHub's own words (`Reverts #n` or `Reverts owner/repo#n`
// for `repository`), as numbers. `whole`: only those on a line of their own, as GitHub writes it, so `Reverts #n (part)` is none.
// Read as written, not as the page shows it: a revert read here only asks for proof from the files, or takes a claimed row back.
function revertsOf(body, repository = '', { whole = false } = {}) {
  const own = String(repository).toLowerCase();
  return [...String(body ?? '').matchAll(whole ? /^Reverts (?:([\w.-]+\/[\w.-]+))?#([1-9][0-9]*)[ \t]*\r?$/gim : /^Reverts (?:([\w.-]+\/[\w.-]+))?#([1-9][0-9]*)\b/gim)]
    .filter(match => !match[1] || match[1].toLowerCase() === own).map(match => Number(match[2]));
}
// The head of a programme parent page's table of tasks.
const PROGRAMME_GRAPH_HEADER = '| Task | Child # | Status | Waiting on | Last Updated (SGT) | Queue # |';
// And of a task page's table of pull requests, which a parent page never has.
const PR_GRAPH_HEADER = '| PR Task | PR # | Status | Merged SHA |';
// Whether a page is a programme parent's. Its tasks may be unlinked by the time it is finished, so its children do not tell.
const isParentPage = body => !String(body || '').includes(PR_GRAPH_HEADER) && [...String(body || '').matchAll(STATE_BLOCK)].some(block => block[1].includes(PROGRAMME_GRAPH_HEADER));

// A merge train pull request carries its members: it merges each member's reviewed head, Refs
// every member's task and holds one UAT line for the whole train (the strictest member's). Its body
// is recognised by the `## Merge train` heading and member table that toolkit-merge-train.cjs body
// writes. Returns the member PR numbers, sorted, or null for any other body.
const TRAIN_HEADING = /^## Merge train[ \t]*$/m;
// The subject of the merge commit that boards one member (toolkit-merge-train.cjs): its number and its head's first 12 letters.
const BOARDED = /^Merge train: board #([1-9]\d{0,8}) at ([0-9a-f]{12})$/;
const TRAIN_TABLE = /^\| Member \| Reviewed head \|/m;
const TRAIN_ROW = /^\| #([1-9][0-9]*) \| `([0-9a-f]{40})` \|/gm;
// The body's `### Ejected` table lists PRs that never boarded, in the same row shape as the member table.
const EJECTED_HEADING = /^### Ejected[ \t]*$/m;
// A row's review cell as toolkit-merge-train.cjs body writes it for a carried pull request: boarded inside
// the named member's head, not by a merge of its own.
const CARRIED_CELL = /\(carried by #([1-9][0-9]*): its head holds #([1-9][0-9]*)'s\) \|[ \t]*$/;
// The member rows of a train body ({ pr, head, by? }, `by` the member a carried row names), or null for any
// other body. Only rows above the `### Ejected` heading are members: a PR that never boarded was never carried. Only what the page
// certainly shows as a heading or a table counts: no comment, code or tag.
function mergeTrainRows(written) {
  if (typeof written !== 'string' || written.length > 1024 * 1024 || !TRAIN_HEADING.test(written) || !TRAIN_TABLE.test(written)) return null;
  const body = require('./github-page.cjs').readPage(written).lines.filter(({ kind, sure, top, hidden }) => sure && top && !hidden && (kind === 'heading' || kind === 'table')).map(({ text }) => text).join('\n');
  if (!TRAIN_HEADING.test(body) || !TRAIN_TABLE.test(body)) return null;
  const rows = new Map();
  for (const match of body.split(EJECTED_HEADING)[0].matchAll(TRAIN_ROW)) {
    const pr = Number(match[1]);
    if (!Number.isSafeInteger(pr) || rows.has(pr)) continue;
    const end = body.indexOf('\n', match.index);
    const carried = CARRIED_CELL.exec(body.slice(match.index, end < 0 ? body.length : end).replace(/\r$/, ''));
    rows.set(pr, { pr, head: match[2], ...(carried && Number(carried[2]) === pr && Number(carried[1]) !== pr ? { by: Number(carried[1]) } : {}) });
  }
  return rows.size ? [...rows.values()].sort((a, b) => a.pr - b.pr) : null;
}
function mergeTrainMembers(body) {
  const rows = mergeTrainRows(body);
  return rows ? rows.map(row => row.pr) : null;
}
// GitHub makes a push's check runs a little after the commit lands, so right after a merge a required
// check can have no run at main's head yet. For this long after main's head was committed such a check
// counts as running (the merge train's find and land, and the sweep's boarding check); after it, a
// required check with no run there (one that runs on pull requests only) is not running, unless its own
// workflow has a run there that is not finished (required-checks.cjs checkResults). A head with
// no readable commit time is past the window.
const MAIN_CHECKS_GRACE_MS = 10 * 60 * 1000;
// Whether a required check with no run at main's head may still start: main's head was committed
// (`committedAt`, an ISO time) less than MAIN_CHECKS_GRACE_MS before `now`.
function mainCheckMayStart(committedAt, now = Date.now()) {
  const at = Date.parse(String(committedAt || ''));
  return Number.isFinite(at) && now - at < MAIN_CHECKS_GRACE_MS;
}
// A table alone proves nothing. A member was carried by a merged train only when GitHub marked it
// merged with the train (an indirect merge lands seconds after it), and by an open train only while
// that member is open at the exact head the table names.
const TRAIN_MERGE_WINDOW_MS = 10 * 60 * 1000;
function trainCarried(train, member, head) {
  if (!train || !member) return false;
  if (train.state === 'MERGED') {
    const from = Date.parse(train.merged_at); const at = Date.parse(member.merged_at);
    return member.state === 'MERGED' && Number.isFinite(from) && Number.isFinite(at) && at >= from && at - from <= TRAIN_MERGE_WINDOW_MS;
  }
  return train.state === 'OPEN' && member.state === 'OPEN' && typeof member.head === 'string' && member.head.toLowerCase() === head;
}
// The members the reason of a train's own OWNER_TEST_NEEDED line names as owing the owner's test.
const trainOwing = reason => new Set([...reason.matchAll(/#([1-9][0-9]*)/g)].map(match => Number(match[1])));

// The owner's test result for a merged pull request, recorded on the task that PR holds: a comment
// whose first line is exactly `OWNER-UAT-RESULT: PR #<n> PASSED` (or FAILED; OWNER-UAT-RERUN is the
// same record; a record ID may go first and ` at <40-hex head>` may follow) and whose second line is
// exactly `---`. Who wrote it is the reader's to ask (ownerTestResult). A trailing
// CR and trailing spaces or tabs are ignored; anything else (another case, a second PR, extra words,
// a quote, the record below line 1) is not a record. Returns { pr, verdict, at } or null. Only a
// record as first posted counts: `at` is its posting time, and a record edited after posting (its
// update time differs from its posting time, or is missing) never releases, so it reads as FAILED
// and keeps the hold from its posting time; a change means posting a new record (owner decision).
// `REVERTED by #<m>` in place of the verdict says pull request #m took the whole change back, so there is nothing left to test: it
// counts only while that is so on GitHub (IssueClosureGuard takenBack). `by` is then #m.
const OWNER_TEST_RECORD = /^(?:[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[1-9][0-9]* )?OWNER-UAT-(?:RESULT|RERUN): PR #([1-9][0-9]*) (?:(PASSED|FAILED)(?: at [0-9a-f]{40})?|(REVERTED) by #([1-9][0-9]*))$/;
function ownerTestRecord(comment) {
  const login = comment?.user?.login;
  if (typeof login !== 'string' || typeof comment.body !== 'string') return null;
  const [first, second] = comment.body.split('\n', 2).map(line => line.replace(/\r$/, '').replace(/(?<![ \t])[ \t]+$/, ''));
  const match = OWNER_TEST_RECORD.exec(first);
  const pr = Number(match?.[1]);
  const at = Date.parse(comment.created_at);
  if (!match || second !== '---' || !Number.isSafeInteger(pr) || !Number.isFinite(at)) return null;
  return { pr, verdict: Date.parse(comment.updated_at) === at ? match[2] || match[3] : 'FAILED', at, ...(match[4] ? { by: Number(match[4]) } : {}) };
}
// The records for pull request #`pr` dated at or after `since`, oldest first (of two at one time FAILED is the later).
const ownerTestRecords = (comments, pr, since) => (Array.isArray(comments) ? comments : []).map(comment => ({ comment, record: ownerTestRecord(comment) }))
  .filter(({ record }) => record?.pr === pr && record.at >= since)
  .sort((a, b) => a.record.at - b.record.at || (a.record.verdict === 'FAILED') - (b.record.verdict === 'FAILED'));

// What the newest record for pull request #`pr`, dated at or after `since` and written by an account that can write
// here, says: PASSED, FAILED (a tie goes to FAILED) or REVERTED, or null with none. Its author is asked last (writer-standing.cjs),
// once it is a record for that very pull request; one that could not be read throws WriterUnread.
function ownerTestResult(comments, pr, since = -Infinity) {
  return lastCounted(ownerTestRecords(comments, pr, since))?.record.verdict ?? null;
}

// Whether those records settle the owner's test of #`pr`: true, false, or null where that hangs on something not read. The newest
// record that counts decides. One that would settle it, by an account whose permission could not be read, leaves the answer open
// unless an older one gives the same; one that would not keeps the test owed. `takenBack(pr, by, at)` answers for a
// REVERTED record: true, false or null. A false one is passed over for an older record. `recorded`: whether a UAT recorded at the
// head settles it (uatSettles). That decides only with no record at all: after a false REVERTED the reason for it may be gone.
function ownerTestSettled(comments, pr, { since = -Infinity, takenBack, recorded = false }) {
  let open = false, otherwise = recorded;
  for (const { comment, record } of ownerTestRecords(comments, pr, since).reverse()) {
    const counts = unlessUnread(() => writes(comment), null);
    if (counts === false) continue;
    const settles = record.verdict === 'REVERTED' ? takenBack(pr, record.by, record.at) : record.verdict === 'PASSED';
    if (settles === null) return null;
    if (!settles && record.verdict !== 'REVERTED') return open ? null : false;
    if (settles && counts) return true;
    if (settles) open = true; else otherwise = false;
  }
  return otherwise || (open ? null : false);
}

// The train's own commits (trainShape). GitHub lists at most 250 commits for a pull request and 300
// files for a commit; a train or commit beyond that cannot be proven.
const SHA40 = /^[0-9a-f]{40}$/;
const MAX_TRAIN_COMMITS = 250;
const MAX_COMMIT_FILES = 300;
// The most files GitHub lists for one pull request; a list that long may be cut.
const MAX_PR_FILES = 3000;
const lower = value => (typeof value === 'string' ? value.toLowerCase() : '');
function parentShas(parents) {
  if (!Array.isArray(parents)) return null;
  const shas = parents.map(parent => lower(parent?.sha));
  return shas.every(sha => SHA40.test(sha)) ? shas : null;
}
// The head an eject revert names, when it carries both trailers toolkit-merge-train.cjs eject writes.
function ejectHead(message) {
  const head = /^Train-Eject-Head: ([0-9a-f]{40})[ \t]*$/m.exec(message);
  return head && /^Train-Eject-PR: #[1-9][0-9]*[ \t]*$/m.test(message) ? head[1] : null;
}
// The removed and added lines of a unified diff patch as GitHub returns it, by hunk; only lines
// inside a hunk count, and "\ No newline at end of file" is not a line.
function patchChanges(patch) {
  const hunks = [];
  for (const line of String(patch).split('\n')) {
    if (line.startsWith('@@')) hunks.push({ removed: [], added: [] });
    else if (hunks.length && line.startsWith('-')) hunks[hunks.length - 1].removed.push(line.slice(1).replace(/\r$/, ''));
    else if (hunks.length && line.startsWith('+')) hunks[hunks.length - 1].added.push(line.slice(1).replace(/\r$/, ''));
  }
  return { removed: hunks.flatMap(hunk => hunk.removed), added: hunks.flatMap(hunk => hunk.added), hunks };
}
const sameLines = (a, b) => a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
// Whether one change takes out exactly the lines the other put in, and puts back those it took out.
const undoesLines = (done, back) => sameLines(done.added, back.removed) && sameLines(done.removed, back.added);

// What a read stopped by this check's own deadline says: Toolkit's time ran out, not GitHub's.
const OWN_TIME = 'Toolkit\'s check ran out of its own time for this call';
const ownTime = text => Object.assign(new Error(`${OWN_TIME} ${text}.`), { ownTime: true });
const allowed = extra => ({ status: 'allowed', ...extra });
const unknown = (reason, extra) => ({ status: 'unknown', reason, ...extra });
// The end of an answer that could not be read. One that ran out of this check's own time never blames GitHub, and one whose pages are
// more than it reads says so: a retry alone cannot settle that.
const AGAIN = 'Run the same command again: a busy computer is slower. If it stops here every time, this history is too long for the check: the owner closes the issue on github.com, once no pull request of it still waits for their test.';
const unread = (what, error, otherwise) => unknown(`${what}${error.message} ${error.ownTime || error.tooLong ? AGAIN : otherwise}`, error.ownTime || error.tooLong ? { complete: true } : {});

// Why a close of issue `target` is refused while its own page records an owed UAT; `how` adds what a closing word becomes instead.
const uatOwed = (target, owed, how = '') => `Issue ${target.repository}#${target.number} records UAT ${owed}: the owner's test is still owed. Keep it open${how} until the owner passes it and the controller records UAT PASSED. Where a merged pull request took the whole change back, no test is left: the controller records UAT NOT_REQUIRED at that head instead. Never record a pass that did not happen.`;
// The same while merged pull requests `waiting` still owe the owner's test.
function testOwed(target, waiting, how = '') {
  const lines = waiting.map(pr => `\`OWNER-UAT-RESULT: PR #${pr} PASSED\``);
  const post = lines.length === 1 ? `after the PR merged, an account with write access posts a comment there whose first line is ${lines[0]}`
    : `after the PRs merged, an account with write access posts one comment per PR there whose first lines are ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]}`;
  return `Issue ${target.repository}#${target.number} is referenced by merged PR ${waiting.map(pr => `#${pr}`).join(', ')}, whose UAT line is still OWNER_TEST_NEEDED: the owner's test is still owed. Keep it open${how} until the owner's pass is recorded on ${target.repository}#${target.number}: ${post} (a record ID may go first) and whose second line is \`---\`. Where a merged pull request took the whole change back, no test is left: the controller, or any account with write access, records that fact as \`OWNER-UAT-RESULT: PR #${waiting.length === 1 ? waiting[0] : '<n>'} REVERTED by #<that pull request>\`, then the same second line; it is not the owner's result. The merged PR's body stays as it is. An edited record never counts, and stripping a footer edits it, so post a fresh record through a route that adds no footer instead of editing one.`;
}

// The files of a change that `undo` does not put back: each one's name after the change must be there before `undo`, and its name before the
// change there after it. A renamed file has two names and an added or deleted one only one, so a file `undo` only edits or renames again is left.
// The lines go back too: a part taken back, or a line changed besides, is left. An added file only has to be gone. A file GitHub
// shows no lines for (a picture, a very long one) throws: whether it was taken back cannot be told.
function undoneBy(changed, undo) {
  const lines = file => {
    if (typeof file.patch !== 'string' && (file.status !== 'renamed' || file.changes)) throw Object.assign(new Error(`GitHub shows no lines for ${file.filename}, so whether its change was taken back whole cannot be told.`), { tooLong: true });
    return patchChanges(file.patch ?? '');
  };
  const before = file => (['added', 'copied'].includes(file.status) ? null : file.previous_filename || file.filename), after = file => (file.status === 'removed' ? null : file.filename);
  const from = new Set(undo.map(before)), to = new Set(undo.map(after));
  return changed.filter(file => {
    const [was, now] = [before(file), after(file)];
    if (!(now === null || from.has(now)) || !(was === null || to.has(was)) || now !== was && now !== null && to.has(now)) return true;
    if (was === null) return false;
    const done = lines(file), back = undo.filter(entry => now !== null && before(entry) === now || after(entry) === was).map(lines);
    // A rename taken back as one file deleted and one added shows both files whole.
    return back.length === 1 ? !undoesLines(done, back[0]) : !sameLines([done, ...back].flatMap(({ added }) => added), [done, ...back].flatMap(({ removed }) => removed));
  });
}

class IssueClosureGuard {
  // `uat`, when given, is the merge check's reader of a PR body's UAT line (toolkit-auto-merge-eligible.cjs uatVerdict:
  // `state`, NOT_REQUIRED, OWNER_TEST_NEEDED, PASSED or invalid, and `detail`, its reason); with it, closing words are also refused for a task that a merged PR still waiting on
  // the owner's test references, until the task records that test's pass (ownerTestPrs). Without it
  // that check is skipped (a copy of the skill alone).
  // `trainBump`, when given, reads the files of a merge train's bump commit (GitHub's commit `files`)
  // and returns true only when they change nothing but version stamps and changelog notes; without
  // it no train with a bump commit releases a task.
  // `readFloorMs`: the time one GitHub read needs; with less than this left of the deadline no read
  // starts, and the reason says Toolkit ran out of its own time, not GitHub. GitHub's owner and
  // repository names are case-insensitive, so the lower-cased name reads the same repository.
  // `onTargets`, when given, is told every issue the texts close before the first is read, so a transport can
  // read them together.
  constructor({ transport, repository, maxRequests = 500, maxPages = 50, deadlineMs = 30000, deadline, now = () => performance.now(), uat = null, trainBump = null, readFloorMs = 0, rows = null, onTargets = null, claims = null, stateBlock = () => null }) {
    if (!REPOSITORY.test(repository)) throw new Error('Invalid repository.');
    Object.assign(this, { transport, repository: repository.toLowerCase(), maxRequests, maxPages, deadlineMs, deadline, now, uat, trainBump, readFloorMs, rows, onTargets, claims, stateBlock });
  }

  // Merged PRs in the same repository that reference the task and still say UAT: OWNER_TEST_NEEDED.
  // The task stays open, even when the PR only said Refs and the task's own page has not recorded the
  // owed test yet, until the task itself records the owner's pass (ownerTestRecord); the merged PR's
  // body is never edited for it.
  // A UAT recorded on the task's page (`issue`, as read) settles its own pull request. A parent owes no test itself: its table lists
  // tasks, each checked when it closed, and its timeline can be too long to read.
  // For an explicit close, `own` is the pull requests the task page lists: only those and the ones whose body claims the task (`claims`)
  // count, and one GitHub's timeline does not name (linked by hand) is read by its number.
  ownerTestPrs(repository, issue, budget, own = null) {
    const number = issue.number;
    if (typeof this.uat !== 'function' || isParentPage(issue.body)) return [];
    const { merged, named } = this.linkedPrs(repository, number, budget);
    for (const pr of own || []) {
      const page = named.has(pr) ? null : this.get(`repos/${repository}/pulls/${pr}`, budget, { missing: true });
      if (page?.merged_at) merged.set(pr, { body: page.body || '', merged_at: page.merged_at });
    }
    const found = new Set();
    const counts = (pr, body) => !own || own.has(pr) || !this.claims || this.claims(body, number, pr, repository);
    const asMerged = entry => entry && { state: 'MERGED', merged_at: entry.merged_at };
    for (const [pr, { body, merged_at }] of merged) {
      const said = this.uat(body);
      if (said.state !== 'OWNER_TEST_NEEDED' || !counts(pr, body)) continue;
      // A merge train's UAT line is its strictest member's. It releases this task only when every
      // member it references here was carried by the train, owes nothing by its own strict UAT line
      // (NOT_REQUIRED or PASSED) and is not named by the train's line as owing the owner's test.
      const rows = mergeTrainRows(body);
      // An explicit close (`own`) leaves out a train that really carried a pull request counted here, as the programme page does
      // (programme-state.cjs withoutCarriers): the member answers for itself.
      if (own && rows?.some(row => row.pr !== pr && merged.has(row.pr) && counts(row.pr, merged.get(row.pr).body) && trainCarried({ state: 'MERGED', merged_at }, asMerged(merged.get(row.pr)), row.head))) continue;
      if (rows) {
        const owing = trainOwing(said.detail);
        const train = { state: 'MERGED', merged_at };
        const backing = rows.filter(row => row.pr !== pr && merged.has(row.pr) && counts(row.pr, merged.get(row.pr).body));
        if (backing.length && backing.every(row => trainCarried(train, asMerged(merged.get(row.pr)), row.head) && !owing.has(row.pr)
          && ['NOT_REQUIRED', 'PASSED'].includes(this.uat(merged.get(row.pr).body).state))
          && this.carriedHeads(repository, pr, rows, backing, budget)) continue;
      }
      found.add(pr);
    }
    if (!found.size) return [];
    let unreadPage = null, recorded = [];
    try { recorded = this.settledOnPage(repository, issue, budget); } catch (error) { if (error.ownTime) throw error; unreadPage = error; }
    const passed = this.recordedPasses(repository, number, [...found].map(pr => [pr, merged.get(pr).merged_at]), budget, recorded);
    const waiting = [...found].filter(pr => !passed.has(pr)).sort((a, b) => a - b);
    // A test the page may record as settled is not said to be owed until that was read.
    if (waiting.length && unreadPage) throw unreadPage;
    return waiting;
  }

  // The pull requests whose owner test the task page itself records as settled at their head: the page's UAT, from a block Toolkit drew
  // that nobody changed (`stateBlock`), on an issue whose author can write here. GitHub names the pull request that brought that
  // commit in; for a train, its own table names the member that was at it.
  settledOnPage(repository, issue, budget) {
    const uat = settledUat(this.stateBlock(issue.body));
    if (!uat || !this.writersOf(repository, budget).bind([issue]).some(writes)) return [];
    const brought = this.get(`repos/${repository}/commits/${uat.at_head}/pulls`, budget, { missing: [404, 410, 422] }) || [];
    return brought.flatMap(page => [{ pr: page.number, head: page.head?.sha }, ...(mergeTrainRows(page.body) || [])]).filter(({ head }) => uatSettles(uat, head)).map(({ pr }) => pr);
  }

  // Who can write here, read through this check's own budget. The first read that failed is kept in `failed`.
  writersOf(repository, budget, seen = {}) {
    return new WriterStanding({ ask: login => ({ status: 200, json: this.get(`repos/${repository}/collaborators/${login}/permission`, budget) }), stops: error => { seen.failed ||= error; return error?.ownTime === true; } });
  }

  // This repository's pull requests that GitHub's timeline of issue or pull request #`number` names: `merged`, Map(number ->
  // { body, merged_at }), and `named`, every number, merged or not.
  linkedPrs(repository, number, budget) {
    const events = this.pages(`repos/${repository}/issues/${number}/timeline`, budget);
    const merged = new Map(), named = new Set();
    for (const event of events) {
      if (event?.event !== 'cross-referenced') continue;
      const source = event.source?.issue;
      if (!source?.pull_request || !Number.isSafeInteger(source.number)) continue;
      const from = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\//.exec(source.repository_url ? `${source.repository_url}/` : '')?.[1]?.toLowerCase();
      if (from !== repository.toLowerCase()) continue;
      named.add(source.number);
      if (!source.pull_request.merged_at) continue;
      merged.set(source.number, { body: typeof source.body === 'string' ? source.body : '', merged_at: source.pull_request.merged_at });
    }
    return { merged, named };
  }

  // Whether pull request #`by` took the whole change of #`pr` back and that still stands, for a record posted `at` (ms). It is merged
  // into the default branch, after #`pr` and before the record; its body has GitHub's own line `Reverts #<n>`, alone on it, for #`pr`
  // or for the merged train that carried it; it puts back every line of every file #`pr` changed, version stamps and changelog notes aside
  // (`trainBump`: a release folds those); and every later merged pull request that reverts it, in part or whole, was itself taken
  // back whole. What cannot be read, a file list GitHub cuts short included, throws.
  takenBack(pr, by, at, repository = this.repository, budget = this.budget()) {
    const [done, undo] = [pr, by].map(number => this.get(`repos/${repository}/pulls/${number}`, budget, { missing: true }));
    if (!done?.merged_at || !undo?.merged_at) return false;
    const main = undo.base?.repo?.default_branch;
    if (!main) throw new Error(`GitHub did not name the default branch for PR #${by}.`);
    if (undo.base.ref !== main || !(Date.parse(done.merged_at) < Date.parse(undo.merged_at) && Date.parse(undo.merged_at) <= at)) return false;
    const named = revertsOf(undo.body, repository, { whole: true });
    const train = !named.length || named.includes(pr) ? null : this.carriersOf(repository, pr, done.merged_at, budget).trains.find(number => named.includes(number));
    if (!named.includes(pr) && !train) return false;
    // Another member may have changed the same file, so a train's revert is held against the file as the train landed it.
    const landed = train ? this.filesOf(repository, this.get(`repos/${repository}/pulls/${train}`, budget), budget) : [];
    const changed = this.filesOf(repository, done, budget).map(file => landed.find(entry => entry.filename === file.filename) || file);
    const left = undoneBy(changed, this.filesOf(repository, undo, budget));
    if (left.length && !(typeof this.trainBump === 'function' && this.trainBump(left) === true)) return false;
    // Each step looks only at later merges, so it ends.
    return this.revertersOf(repository, by, undo.merged_at, budget).every(([next, { merged_at }]) => this.revertersOf(repository, next, merged_at, budget, { whole: true })
      .some(([fix]) => this.takenBack(next, fix, Infinity, repository, budget)) || this.get(`repos/${repository}/pulls/${next}`, budget).base?.ref !== main);
  }

  // The merged trains that carried pull request #`pr`, merged at `merged_at` (`trains`), and the merged ones GitHub links to it (`linked`).
  carriersOf(repository, pr, merged_at, budget) {
    const linked = this.linkedPrs(repository, pr, budget).merged;
    return { linked, trains: [...linked].filter(([train, entry]) => train !== pr && mergeTrainRows(entry.body)?.some(row => row.pr === pr && trainCarried({ state: 'MERGED', merged_at: entry.merged_at }, { state: 'MERGED', merged_at }, row.head))).map(([train]) => train) };
  }

  // The later merged pull requests that revert #`pr` or a train that carried it: [[number, { body, merged_at }]].
  revertersOf(repository, pr, merged_at, budget, how) {
    const { linked, trains } = this.carriersOf(repository, pr, merged_at, budget);
    const all = new Map([linked, ...trains.map(train => this.linkedPrs(repository, train, budget).merged)].flatMap(found => [...found]));
    return [...all].filter(([, entry]) => Date.parse(entry.merged_at) > Date.parse(merged_at) && revertsOf(entry.body, repository, how).some(number => number === pr || trains.includes(number)));
  }

  // Every file a pull request changed. GitHub cuts a very long list short, which throws: part of a list never reads as all of it.
  filesOf(repository, page, budget) {
    const files = this.pages(`repos/${repository}/pulls/${page.number}/files`, budget);
    if (!files.length || files.length !== page.changed_files || files.length >= MAX_PR_FILES) throw new Error(`GitHub gave ${files.length} of the ${page.changed_files ?? 'unknown number of'} files of PR #${page.number}, so whether its change was taken back whole cannot be read.`);
    return files;
  }

  // The held PRs ([pr, merged_at]) whose owner test the task's own comments record as passed: the
  // newest record naming the PR, dated at or after its merge, says PASSED (a tie goes to FAILED). A
  // record releases only the PR it names, on the task it sits on. One paged read of the task's
  // comments from the earliest merge on (GitHub's `since` filters by update time, which is never
  // before a comment's posting time, so no record posted after the merge is left out); a failed or
  // incomplete read throws (an unknown, never a release). `recorded`: the PRs a UAT on the task's page settles, which counts only
  // where no record of the PR says otherwise.
  recordedPasses(repository, number, held, budget, recorded = []) {
    const merges = new Map(held.map(([pr, mergedAt]) => [pr, Date.parse(mergedAt)]));
    const earliest = Math.min(...[...merges.values()].filter(Number.isFinite));
    // Whole seconds, rounded down, so the read never starts after the merge.
    const since = Number.isFinite(earliest) ? `since=${new Date(earliest).toISOString().replace(/\.\d{3}Z$/, 'Z')}&` : '';
    const seen = {};
    const comments = this.writersOf(repository, budget, seen).bind(this.pages(`repos/${repository}/issues/${number}/comments`, budget, since));
    const takenBack = (pr, by, at) => this.takenBack(pr, by, at, repository, budget);
    const passed = new Set([...merges].filter(([pr, merged]) => {
      const settled = ownerTestSettled(comments, pr, { since: merged, takenBack, recorded: recorded.includes(pr) });
      if (settled === null) throw seen.failed || new Error(`Who posted the owner's result for PR #${pr} on #${number} could not be read.`);
      return settled;
    }).map(([pr]) => pr));
    // A test is said to be owed here only when every author asked for was read: until then a retry may settle it.
    if (seen.failed && passed.size < merges.size) throw seen.failed;
    return passed;
  }

  // A table and merge times can still be pasted. Each member must have merged at the head its row
  // names (one PR read each), and the train's own commits must prove it is a train (trainShape).
  carriedHeads(repository, train, rows, backing, budget) {
    for (const row of backing) if (!this.mergedAt(repository, row, budget)) return false;
    return this.trainShape(repository, train, rows, backing, budget);
  }
  // Whether the row's pull request exists and GitHub shows it merged at the head the row names.
  mergedAt(repository, row, budget) {
    const member = this.get(`repos/${repository}/pulls/${row.pr}`, budget, { missing: true });
    return member?.merged === true && String(member.head?.sha || '').toLowerCase() === row.head;
  }

  // A merged train is a train only when its first-parent commits, from its head back to the main it
  // landed on, are each one of: a member merge (its second parent is a row's reviewed head, the row
  // names another pull request GitHub shows merged at that head, a row boards at most once, and every
  // member the release relies on boards), a catch-up merge (its second
  // parent is already in that main), an eject revert (Train-Eject-Head and Train-Eject-PR trailers)
  // that exactly undoes an earlier merge of that head,
  // or a commit the `trainBump` reader accepts as changing only version stamps and changelog notes
  // after the last merge (the bump, and eject's revert of a bump and fresh bump).
  // A row marked `carried by #m` boards inside #m's head instead of by a merge of its own: it counts as
  // boarded when #m boards by its own merge and GitHub shows #m's head holds the carried head.
  // Every other commit, including a merge of a sibling branch that never reached main, keeps the hold.
  // GitHub reads only, since the guard has no checkout; a failed read throws (an unknown, never a release).
  trainShape(repository, train, rows, backing, budget) {
    const pull = this.get(`repos/${repository}/pulls/${train}`, budget);
    const head = lower(pull?.head?.sha); const landed = lower(pull?.merge_commit_sha);
    if (pull?.merged !== true || !SHA40.test(head) || !SHA40.test(landed) || !Number.isSafeInteger(pull.commits)) throw new Error('Merge train metadata unreadable.');
    if (pull.commits > MAX_TRAIN_COMMITS) throw new Error(`Merge train has more than ${MAX_TRAIN_COMMITS} commits, which GitHub cannot list.`);
    if (pull.commits < 1) return false;
    // The main it landed on is the first parent of its merge commit; a squash or rebase has no second.
    const parents = parentShas(this.get(`repos/${repository}/commits/${landed}`, budget)?.parents);
    if (parents?.length !== 2 || parents[1] !== head) return false;
    const main = parents[0];
    const listed = this.pages(`repos/${repository}/pulls/${train}/commits`, budget);
    if (listed.length !== pull.commits) throw new Error('Merge train commits incomplete.');
    const commits = new Map();
    for (const entry of listed) {
      const sha = lower(entry?.sha); const ups = parentShas(entry?.parents);
      if (!SHA40.test(sha) || !ups?.length || typeof entry.commit?.message !== 'string') throw new Error('Malformed merge train commit.');
      commits.set(sha, { sha, parents: ups, message: entry.commit.message });
    }
    const chain = [];
    for (let at = head; commits.has(at); at = commits.get(at).parents[0]) {
      if (chain.length >= commits.size) return false;
      chain.unshift(commits.get(at));
    }
    if (!chain.length || !this.holds(repository, main, chain[0].parents[0], budget)) return false;
    const rowByHead = new Map(rows.map(row => [row.head, row]));
    const boarded = new Set();
    const unreverted = new Map(); // merged head the table does not list -> its merge commit
    for (const [index, { sha, parents: ups, message }] of chain.entries()) {
      if (ups.length > 2) return false;
      if (ups.length === 2) {
        const row = rowByHead.get(ups[1]);
        if (row) {
          // A table row proves nothing alone: it must name another pull request that GitHub shows
          // merged at exactly that head (backing members were read so already).
          if (row.pr === train || boarded.has(row.pr) || !backing.includes(row) && !this.mergedAt(repository, row, budget)) return false;
          boarded.add(row.pr);
          continue;
        }
        if (this.holds(repository, main, ups[1], budget)) continue;
        if (unreverted.has(ups[1])) return false;
        unreverted.set(ups[1], sha);
        continue;
      }
      const ejected = ejectHead(message);
      if (ejected) {
        const boarding = unreverted.get(ejected);
        if (!boarding || !this.reverts(repository, sha, boarding, budget)) return false;
        unreverted.delete(ejected);
        continue;
      }
      // A bump comes after every merge: eject only adds reverts and a fresh bump on top of it.
      if (chain.slice(index + 1).some(commit => commit.parents.length !== 1) || !this.bumpOnly(repository, sha, budget)) return false;
    }
    if (unreverted.size) return false;
    return backing.every(row => boarded.has(row.pr)
      || (row.by !== undefined && boarded.has(row.by) && this.holds(repository, rows.find(entry => entry.pr === row.by).head, row.head, budget)));
  }
  // Whether `main` holds `commit` (one compare read unless they are the same commit).
  holds(repository, main, commit, budget) {
    if (commit === main) return true;
    return ['ahead', 'identical'].includes(this.get(`repos/${repository}/compare/${commit}...${main}?per_page=1`, budget)?.status);
  }
  // Whether `revert` changes exactly the lines `boarding` changed, the other way round, in the same files.
  reverts(repository, revert, boarding, budget) {
    const [undo, done] = [revert, boarding].map(sha => this.get(`repos/${repository}/commits/${sha}`, budget)?.files);
    if (!Array.isArray(undo) || !Array.isArray(done) || !done.length || undo.length !== done.length || done.length >= MAX_COMMIT_FILES) return false;
    const byName = new Map(undo.map(file => [file?.filename, file]));
    const inverse = { added: 'removed', removed: 'added', modified: 'modified' };
    return byName.size === undo.length && done.every(file => {
      const back = byName.get(file?.filename);
      if (!back || !inverse[file.status] || back.status !== inverse[file.status] || typeof file.patch !== 'string' || typeof back.patch !== 'string') return false;
      return undoesLines(patchChanges(file.patch), patchChanges(back.patch));
    });
  }
  bumpOnly(repository, sha, budget) {
    if (typeof this.trainBump !== 'function') return false;
    const files = this.get(`repos/${repository}/commits/${sha}`, budget)?.files;
    return Array.isArray(files) && files.length > 0 && files.length < MAX_COMMIT_FILES && this.trainBump(files) === true;
  }

  budget() { return { requests: 0, deadline: Math.min(this.deadline ?? Infinity, this.now() + this.deadlineMs) }; }
  get(apiPath, budget, { missing = false } = {}) {
    if (++budget.requests > this.maxRequests) throw new Error('Issue closure reads exceeded their bound.');
    const left = Math.floor(budget.deadline - this.now());
    if (left <= 0 || left < this.readFloorMs) throw ownTime(`before GET ${apiPath} (${Math.max(0, left)} ms left${this.readFloorMs ? `; a GitHub read needs about ${this.readFloorMs} ms` : ''}), so it was not started; GitHub was not asked`);
    let response;
    try { response = this.transport.request('GET', apiPath, undefined, { timeoutMs: Math.max(1, Math.ceil(budget.deadline - this.now())) }); }
    catch (error) {
      // Report only the operation and a safe failure category, never transport output. A read stopped at a
      // time limit, this check's or the read's own, is Toolkit's doing and says so.
      const timeout = error?.code === 'ETIMEDOUT' || /ETIMEDOUT|timed?\s*out|timeout/i.test(error?.message || '');
      if (timeout) throw ownTime(`while GET ${apiPath} was still waiting, so Toolkit stopped that read; GitHub had not answered yet`);
      const category = error?.code === 'GH_AUTH' ? 'gh is not signed in; run gh auth login' : error?.code === 'GH_MISSING' || error?.code === 'EXECUTABLE_NOT_FOUND' ? 'gh is unavailable; run setup toolkit, then gh auth login' : 'gh transport unavailable';
      throw new Error(`GET ${apiPath} failed: ${category}.`);
    }
    if (this.now() > budget.deadline) throw ownTime(`while GET ${apiPath} was answering, so its answer came too late to use`);
    // A transport that spent part of the time on a call GitHub refused (toolkit-closing-read.cjs) asks for this read
    // again, so it starts only with time for it and gets only what is left.
    if (response?.again === true) return this.get(apiPath, budget, { missing });
    if (missing && (missing === true ? [404, 410] : missing).includes(response?.status)) return null;
    if (response?.status !== 200) throw new Error(`GET ${apiPath} failed: ${Number.isInteger(response?.status) ? `HTTP ${response.status}` : 'missing HTTP status'}.`);
    return response.json;
  }
  // Every page of a list. `query` (each parameter followed by `&`) goes before the page parameters.
  pages(apiPath, budget, query = '') {
    const all = [];
    for (let page = 1; page <= this.maxPages; page += 1) {
      const rows = this.get(`${apiPath}?${query}per_page=100&page=${page}`, budget);
      if (!Array.isArray(rows) || rows.length > 100) throw new Error('Malformed GitHub page.');
      all.push(...rows);
      if (rows.length < 100) return all;
    }
    throw Object.assign(new Error('GitHub pagination was incomplete.'), { tooLong: true });
  }
  tree(repository, number, budget = this.budget(), path = new Set(), { full = false, resolved } = {}) {
    if (!REPOSITORY.test(repository) || !Number.isSafeInteger(number) || number < 1) throw new Error('Invalid issue target.');
    const key = `${repository.toLowerCase()}#${number}`;
    if (path.has(key) || path.size > 8) throw new Error('Native issue tree is cyclic or too deep.');
    const next = new Set([...path, key]);
    const issue = resolved || this.get(`repos/${repository}/issues/${number}`, budget);
    if (issue?.number !== number || !['open', 'closed'].includes(issue.state) || issue.pull_request) throw new Error('Malformed issue state.');
    const children = this.pages(`repos/${repository}/issues/${number}/sub_issues`, budget);
    if (Number.isInteger(issue.sub_issues_summary?.total) && issue.sub_issues_summary.total > children.length) throw new Error('Native child pages disagree with the reported total.');
    const seen = new Set();
    const descendants = [];
    for (const child of children) {
      if (!Number.isSafeInteger(child?.number) || !['open', 'closed'].includes(child.state)) throw new Error('Malformed native child state.');
      const target = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(child.url || '');
      if (!target || !REPOSITORY.test(target[1]) || Number(target[2]) !== child.number) throw new Error('Native child identity unavailable.');
      const childKey = `${target[1].toLowerCase()}#${child.number}`;
      if (next.has(childKey)) throw new Error('Native issue tree is cyclic.');
      if (seen.has(childKey)) throw new Error('Duplicate native child across pages.');
      seen.add(childKey);
      if (!full && child.sub_issues_summary?.total === 0) {
        descendants.push({ repository: target[1].toLowerCase(), number: child.number, state: child.state });
        continue;
      }
      const nested = this.tree(target[1], child.number, budget, next, { full });
      // A changed state between the list and detail cannot support a close.
      if (nested.issue.state !== child.state) throw new Error('Native child changed during the read.');
      descendants.push({ repository: target[1].toLowerCase(), number: child.number, state: nested.issue.state }, ...nested.descendants);
    }
    return { issue, children, descendants };
  }
  nativeClosable(number, repository, budget, options = {}) {
    try {
      const tree = this.tree(repository, number, budget, new Set(), options);
      const open = tree.descendants.filter(child => child.state === 'open');
      return open.length ? { status: 'refused', reason: `Issue ${repository}#${number} has open native descendants. Keep it open and use Refs for parent links.`, open, tree } : allowed({ tree });
    } catch (error) { return unread('Native child state is incomplete or changed. ', error, 'Retry after GitHub can be read completely.'); }
  }
  // An explicit close of the task (`gh issue close` and the like): its open children, then the owner's test, which holds an open
  // task whatever reason the close gives. As on the programme page, only a merged pull request that is the task's own counts, so one
  // that only mentions it never keeps a finished task open.
  assertClosable(number, repository = this.repository) {
    const budget = this.budget(), target = { repository, number }, result = this.nativeClosable(number, repository, budget);
    const issue = result.tree?.issue;
    if (result.status !== 'allowed' || issue.state !== 'open' || issue.pull_request) return result;
    const owed = owedUat(issue.body);
    if (owed) return { status: 'refused', reason: uatOwed(target, owed) };
    try {
      const waiting = this.ownerTestPrs(repository, issue, budget, new Set(require('./programme-child-rows.cjs').graphPrs(issue.body)));
      return waiting.length ? { status: 'refused', reason: testOwed(target, waiting) } : result;
    } catch (error) { return unread('Whether a merged pull request still owes the owner\'s test could not be read. ', error, 'Run the same close again when GitHub is readable.'); }
  }
  checkTexts(texts, budget = this.budget(), { sources = [], prRead = false } = {}) {
    try {
      if (!Array.isArray(texts) || texts.reduce((length, text) => length + (typeof text === 'string' ? text.length : Infinity), 0) > 1024 * 1024) throw new Error('PR text exceeds the total read bound.');
      const references = texts.flatMap((text, i) => closingReferences(text, this.repository).map(ref => ({ ...ref, source: sources[i] || `text ${i + 1}` })));
      const targets = new Map();
      for (const ref of references) targets.set(`${ref.repository}#${ref.number}`, ref);
      this.onTargets?.([...targets.values()]);
      let incomplete;
      for (const target of targets.values()) {
        let result;
        try {
          const issue = this.get(`repos/${target.repository}/issues/${target.number}`, budget, { missing: prRead && target.repository === this.repository });
          if (!issue || issue.number === target.number && issue.pull_request) continue;
          const owed = issue.state === 'open' ? owedUat(issue.body) : null;
          result = owed ? { status: 'refused', reason: uatOwed(target, owed, ' and use Refs') }
            : this.nativeClosable(target.number, target.repository, budget, { resolved: issue });
          // A task that keeps rows this PR does not settle stays open: the PR says Refs (INT-TK421-1673).
          if (result.status === 'allowed' && issue.state === 'open') result = this.rowsLeft(target, issue, texts) || result;
          // Only a target the native tree allows is checked for merged owner-test PRs, so a proven
          // refusal is never turned into an unknown by a later read.
          if (result.status === 'allowed' && issue.state === 'open') {
            const waiting = this.ownerTestPrs(target.repository, issue, budget);
            if (waiting.length) {
              result = { status: 'refused', reason: testOwed(target, waiting, ' and use Refs') };
            }
          }
        } catch (error) { result = unread('Closing target could not be read. Use Refs, or retry. ', error, 'Use Refs or retry when GitHub is readable.'); }
        const doubt = unprovedClosing(target);
        const location = `${target.source}, line ${target.line}, ${target.pattern}, target ${target.repository}#${target.number}: `;
        if (result.status === 'refused') return { ...result, reason: location + result.reason + doubt };
        if (result.status === 'unknown') incomplete = { ...result, reason: location + result.reason + doubt };
      }
      if (incomplete) return incomplete;
      return allowed({ references });
    } catch { return unknown('PR text could not be inspected. Provide explicit title and body text or files.'); }
  }
  // A refusal for a closing word on `target` (issue as read) while its page keeps rows that none of the
  // PR's `texts` settles whole, an unknown for a page whose rows cannot be read, else null. No GitHub read.
  // The readers come in as `rows` (programme-rows.cjs closureRows): every caller that runs a closing check
  // passes them (toolkit-issue-closure.cjs guardFor for the hooks and the CI job, the merge hold), and
  // requiring them here would close a require loop back through programme-state.cjs. A guard built only
  // to walk issue trees (programme-state.cjs) needs none.
  rowsLeft(target, issue, texts) {
    if (!this.rows) return null;
    const page = this.rows.open(issue.body);
    if (page.unreadable) return unknown(`Issue ${target.repository}#${target.number}: ${page.unreadable}, so Toolkit cannot tell whether rows are left. Use Refs, or mend the page so GitHub shows its rows plainly (a ROWS block goes back as the sweep draws it).`);
    if (!page.ids.length) return null;
    const settled = target.repository === this.repository ? this.rows.settled(texts, this.repository, target.number) : new Set();
    const open = page.ids.filter(id => !settled.has(id)), unnumbered = open.filter(id => id === null).length;
    if (!open.length) return null;
    const left = [...open.filter(id => id !== null), ...(unnumbered ? [`${unnumbered} with no number yet (row-write numbers them)`] : [])];
    const ref = target.repository === this.repository ? `#${target.number}` : `${target.repository}#${target.number}`;
    return { status: 'refused', reason: `Issue ${target.repository}#${target.number} keeps unticked DONE WHEN row${open.length === 1 ? '' : 's'} ${left.join(', ')} that this PR's Rows line does not settle, so merging it would close the task with work left. Use Refs ${ref} instead of a closing word, or list in a Rows line the rows this PR finishes.` };
  }
  pullRequest(number, budget) {
    if (!Number.isSafeInteger(number) || number < 1) throw new Error('Missing or invalid PR number.');
    const pr = this.get(`repos/${this.repository}/pulls/${number}`, budget);
    if (pr?.number !== number || typeof pr.title !== 'string' || typeof pr.body !== 'string' && pr.body !== null || !/^[a-f0-9]{40}$/.test(pr.head?.sha || '') || !Number.isSafeInteger(pr.commits)) throw new Error('Malformed PR metadata.');
    return pr;
  }
  checkEdit(number, { title, body } = {}) {
    try {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('Missing or invalid PR number.');
      const texts = []; const sources = [];
      if (title !== undefined) { texts.push(title); sources.push('title'); }
      if (body !== undefined) { texts.push(body); sources.push('body'); }
      // No retained text/commit reads. A closing reference first proves the PR exists.
      const references = texts.flatMap(text => closingReferences(text, this.repository));
      const budget = this.budget();
      if (references.length) this.pullRequest(number, budget);
      return this.checkTexts(texts, budget, { sources, prRead: references.length > 0 });
    } catch (error) { return unknown(`PR edit could not be inspected. ${error.message}${error.ownTime ? ' Retry the same command.' : ''}`, { complete: error.ownTime === true }); }
  }
  checkPullRequest(number, { head = null, title, body, mergeTexts = [] } = {}) {
    try {
      const budget = this.budget();
      const before = this.pullRequest(number, budget);
      if (before.commits > 250) return unknown('PRs above the 250-commit inspection limit are unsupported; split the PR before retrying.');
      if (head && (!/^[a-f0-9]{7,40}$/i.test(head) || !before.head.sha.toLowerCase().startsWith(head.toLowerCase()))) return unknown('The requested PR head changed. Read the current head and retry.');
      const commits = this.pages(`repos/${this.repository}/pulls/${number}/commits`, budget);
      if (commits.length !== before.commits || commits.some(commit => typeof commit?.commit?.message !== 'string')) throw new Error('PR commits incomplete.');
      const result = this.checkTexts([title ?? before.title, body ?? before.body ?? '', ...commits.map(commit => commit.commit.message), ...mergeTexts], budget,
        { sources: ['title', 'body', ...commits.map((commit, i) => `commit ${commit.sha || i + 1}`), ...mergeTexts.map((text, i) => `merge override ${i + 1}`)], prRead: true });
      if (result.status !== 'allowed') return result;
      const after = this.pullRequest(number, budget);
      if (JSON.stringify([before.head.sha, before.title, before.body, before.commits]) !== JSON.stringify([after.head.sha, after.title, after.body, after.commits])) return unknown('PR head or text changed during inspection. Read it again and retry.');
      return { ...result, pr: after };
    } catch (error) { return error?.ownTime ? unknown(`${error.message} Retry the same command.`, { complete: true }) : unknown(`PR metadata or commits could not be read completely. ${error.message} Retry with a current explicit PR and head.`); }
  }
}
module.exports = { BOARDED, revertsOf, PROGRAMME_GRAPH_HEADER, PR_GRAPH_HEADER, closingReferences, unprovedClosing, owedUat, ownerTestRecord, ownerTestResult, ownerTestSettled, SETTLED_UAT, uatSettles, mergeTrainRows, mergeTrainMembers, mainCheckMayStart, patchChanges, trainCarried, TRAIN_MERGE_WINDOW_MS, IssueClosureGuard };
