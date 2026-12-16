'use strict';

// The owner steps the turn-end owed check (repo/scripts/toolkit-owed-check-hook.cjs) reminds the owner
// about, read from what programme state already says (programme-state.cjs ownerWaits); nothing new is
// stored in programme state. One entry per task waiting on the owner, and one more for a merge held for
// the owner's OK (mergeHeld), with no free text:
//   { issue, kind, pr, at_head, needs } and, on a held merge only, merge: true
//   kind     'decision': a gate or task waits on the owner's answer (a question, a card, a typed merge OK;
//            with merge: true, the OK to merge the open PR at at_head);
//            'uat': a test the owner owes, once the agent's UAT PASSED or found it owner-only;
//            'close_ok': only the owner's OK to close is left (an open OWNER_OK_CLOSE finding).
//   pr       the pull request number, or null: for uat and close_ok the PR that merged at at_head (owedPr).
//   at_head  the head the UAT is owed at (uat, close_ok) or the PR head (decision), or null.
//   needs    uat only: the Toolkit version in repo/contracts/toolkit-local-bridge/version.json at at_head,
//            the version that ships the change (the bump lands before the merge); null when that file is
//            not there (a repository that is not the Toolkit: no version to wait for); 'unknown' when it
//            could not be read. Always null for the other kinds.
// A step the programme puts after a gate still at work (ownerStep's `after`) is left out until that gate
// stops: it is not the owner's step yet. So is every step but a gate's question on a task that lists a
// blocker other than the owner's own record (programme-state.cjs waitsOnBlocker), until the blocker is
// removed. `programme.cjs attention` and refresh write the whole list to this computer's attention cache, and every accepted controller write on a task replaces that task's
// entries, so a recorded decision clears at once.

const state = require('./programme-state.cjs');
const { SEMVER } = require('../../../repo/scripts/toolkit-version.cjs');

const VERSION_PATH = 'repo/contracts/toolkit-local-bridge/version.json';
const SHA = /^[0-9a-f]{40}$/;

// The PR a test or close OK owed at `head` is about: the task's PR that merged at that head, else the
// tracked PR when it is merged, else none. The tracked PR alone is not enough: refresh moves it to the
// next slice's PR as soon as that opens.
function owedPr(child, head) {
  const merged = (Array.isArray(child?.prs) ? child.prs : []).find(pr => pr?.state === 'MERGED' && pr.merge_sha === head);
  if (merged) return merged.number;
  return child?.pr?.state === 'MERGED' && child.pr.number ? child.pr.number : null;
}

// A merge held for the owner's OK: an unfinished task waits on the owner (not a gate's question), its
// tracked PR is open, every review verdict at the reviewed head passed, and no owner test is owed at that
// head or the PR head (a test owed before the merge is the step then). The reviewed head is the PR head
// when it has a verdict, else the newest verdict's head, which counts only when `carries` does not prove
// the commits since it are more than the landing's main merges and bump (carryReader): the merging agent
// merges main and bumps before it asks for the OK. Programme state has no merge-hold field; this reads
// what the controller records when it holds one (the finish page: the task WAITING_OWNER).
function mergeHeld(outcome, child, carries) {
  const pr = child?.pr;
  if (!child || state.isFinished(outcome, child) || child.lifecycle !== 'WAITING_OWNER' || child.gate?.state === 'WAITING_OWNER'
    || pr?.state !== 'OPEN' || !pr.number || !SHA.test(String(pr.head)) || child.review?.state !== 'PASSED') return false;
  const verdicts = Array.isArray(child.review.verdicts) ? child.review.verdicts : [];
  const reviewed = verdicts.some(verdict => verdict?.head === pr.head) ? pr.head : verdicts.at(-1)?.head;
  const atReviewed = verdicts.filter(verdict => verdict?.head === reviewed);
  if (!SHA.test(String(reviewed)) || !atReviewed.every(verdict => verdict.verdict === 'PASSED')) return false;
  if (state.OWED_UAT_STATES.includes(child.uat?.state) && [pr.head, reviewed].includes(child.uat.at_head)) return false;
  return reviewed === pr.head || carries(reviewed, pr.head) !== false;
}

// The owner steps of the tasks in `docs` (a Map of child documents), in the stored board order (storedOrder).
// `versionAt(head)` gives a UAT's needs and `carries(from, to)` whether a passed review at `from` still
// holds at the PR head `to` (carryReader; without it, only a verdict at the PR head counts). A held
// merge is its own step (a decision with `merge: true`), first on its task, and never folded into a test
// owed there: it shows even while the agent owes that test, and replaces the plain decision the task's
// wait would give.
function ownerSteps({ parent, docs, versionAt, carries = () => false }) {
  const closeOk = new Set(state.openFindings(parent.attention).filter(entry => entry.code === 'OWNER_OK_CLOSE').map(entry => entry.issue));
  const waits = new Map(state.ownerWaits(parent, docs).map(wait => [wait.issue, wait]));
  return state.storedOrder(parent, docs, new Map()).flatMap(outcome => {
    const { issue } = outcome;
    const child = docs.get(issue);
    // ownerWaits already leaves out what a blocker holds; a held merge reads it here (state.waitsOnBlocker).
    if (state.waitsOnBlocker(child, parent.parent_issue)) return [];
    const held = mergeHeld(outcome, child, carries) ? [{ issue, kind: 'decision', merge: true, pr: child.pr.number, at_head: child.pr.head, needs: null }] : [];
    const wait = waits.get(issue);
    if (!wait || wait.after) return held;
    // ownerWaits gives a full SHA or null for head, and an owner's UAT always has its full uat_head.
    if (wait.ask === 'decision') return held.length ? held : [{ issue, kind: 'decision', pr: wait.pr, at_head: wait.head, needs: null }];
    const pr = owedPr(child, wait.uat_head);
    if (closeOk.has(issue)) return [...held, { issue, kind: 'close_ok', pr, at_head: wait.uat_head, needs: null }];
    return [...held, { issue, kind: 'uat', pr, at_head: wait.uat_head, needs: versionAt(wait.uat_head) }];
  });
}

// The version reader: one Contents read per distinct head, and none for a head an earlier list
// (`previous`, the cache's entries) already read. A read that fails is 'unknown', never a guess.
function versionReader({ transport, repository, previous = [] }) {
  const known = new Map((Array.isArray(previous) ? previous : []).filter(entry => entry.kind === 'uat' && SHA.test(String(entry.at_head)) && entry.needs !== 'unknown')
    .map(entry => [entry.at_head, entry.needs]));
  return head => {
    if (known.has(head)) return known.get(head);
    let needs = 'unknown';
    try {
      const response = transport.request('GET', `repos/${repository}/contents/${VERSION_PATH}?ref=${head}`);
      if (response.status === 404) needs = null;
      else if (response.status === 200 && typeof response.json?.content === 'string') {
        const version = JSON.parse(Buffer.from(response.json.content, 'base64').toString('utf8')).version;
        if (SEMVER.test(String(version || ''))) needs = version;
      }
    } catch { /* 'unknown' */ }
    known.set(head, needs);
    return needs;
  };
}

// The blocks of changed lines in a unified diff patch, by old line number: [start, end) for each run of
// removed or added lines, where a run that only adds is the empty range at the old line it goes before.
function changedBlocks(patch) {
  const blocks = [];
  let old = 0;
  let open = null;
  for (const line of String(patch).split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    if (header) { open = null; old = Number(header[1]) + (header[2] === '0' ? 1 : 0); continue; }
    if (line[0] === '-' || line[0] === '+') {
      if (!open) { open = { start: old, end: old }; blocks.push(open); }
      if (line[0] === '-') { old += 1; open.end = old; }
    } else if (line[0] === ' ') { open = null; old += 1; }
  }
  return blocks;
}
// Two block lists conflict as git's merge does: a block overlaps or touches one on the other side (two
// insertions at the same line included).
const blocksMeet = (a, b) => a.some(x => b.some(y => x.start <= y.end && y.start <= x.end));

// The carry reader: whether a passed review at `from` still holds at the PR head `to`. It holds when
// every commit on the first-parent path from `to` back to `from` is either a clean merge of the default
// branch or a commit that changes only version stamps and changelog notes (the merge train's bump
// reader). A merge of the default branch is clean when its second parent is on that branch and both:
// - git makes it with no conflict: in each file both sides changed against their merge base (the branch,
//   and the default branch), no block of changed lines on one side overlaps or touches a block on the
//   other (changedBlocks), and neither side added, removed or renamed it; or each file where they meet is
//   fixed by hand to exactly both sides' changes, each applied at its own place (INT-TK421-1647 and -1649:
//   a fix that only keeps both sides' lines carries with no review). That is read from the file's text at
//   the merge base, both parents and the merge (toolkit-review-carry.cjs mergeLines, inPlace): changes
//   that only touch apply in place when one only removes lines or changes one line for one line, while two
//   sides changing the same lines, or that may both hold a new line where they touch (whose order nobody
//   wrote, however many lines each replaces), never carry. A fix that differs is a short resolution review: `resolution`
//   lists, per file, the lines that differ from that in-place merge (or, with none, from main's text);
// - the merge changes, against each parent, the lines the other side changed since the merge base: against
//   its second parent the branch's lines, and against its first parent main's lines. Each is compared per
//   file as the added and the removed lines, without their positions, so an edit after the merge that adds,
//   drops or changes a line fails, and so does one that only moves the branch's lines (they then show
//   against the first parent). Two edits that move lines yet leave both comparisons alike are not caught.
//   A file fixed by hand is judged by its texts instead; any other file that differs is no short review.
// A merge whose only meeting files are generated text CI checks also carries (else each main merge that
// moves a synced block's version stamp asks for a delta review of one marker line): each such file is a
// sync output (toolkit-review-carry.cjs OUTPUTS) both sides modified, its hand-written rest (its managed blocks each one placeholder line; a
// whole projected file has none) is exactly both sides' changes merged as git would (mergeLines), the
// PR head's Validate workflow runs both syncs' `--check` and its sync code is this Toolkit's own (so the
// generated text of every listed file is proved against its sources there; syncCheckProblem), and every
// other file passes the two checks above.
// Gives true or false, or 'unknown' when a read fails or GitHub cuts a list short or leaves a patch out.
// mergeHeld counts 'unknown' as held, since a reminder the controller checks beats a merge the owner never
// hears of; a reader that would act on a carried verdict must read 'unknown' as not carried. GitHub reads
// only, a few per held merge, and each pair is judged and each answer fetched once per reader (the failure it
// prevents: pull requests that merged the same main, and one merge's own comparisons, asked for the same thing
// again and the turn-end read ran out of time). A read that fails is never kept: `unread: true` on an UNKNOWN
// says GitHub gave no answer, as against one it cut short. `reader.resolution(from, to)` gives
// the same answer as a class: { verdict: CARRY (true), SHORT (false, but every commit since is a main
// merge or a bump and only hand-fixed files hold lines to check, listed in `files`: [{ file, lines }]),
// FULL (false otherwise) or UNKNOWN ('unknown') }. A listing over MAX_SHORT_LINES is FULL.
const MAX_CARRY_COMMITS = 20;
const MAX_COMPARE_FILES = 300;
const MAX_SHORT_LINES = 200;
function carryReader({ transport, repository }) {
  const memo = new Map();
  let defaultBranch = null;
  const answers = new Map();
  const answerOf = apiPath => {
    if (answers.has(apiPath)) return answers.get(apiPath);
    let response;
    try { response = transport.request('GET', apiPath); } catch { /* unread, as below */ }
    const good = response?.status === 200 && response.json && typeof response.json === 'object';
    if (!good && response?.status !== 404) throw Object.assign(new Error('unread'), { unread: true });
    answers.set(apiPath, response);
    return response;
  };
  const get = apiPath => {
    const response = answerOf(apiPath);
    if (response.status !== 200) throw new Error('unreadable');
    return response.json;
  };
  const shaOf = entry => String(entry?.sha || '').toLowerCase();
  // Each file's added and removed lines, hunk headers and context aside; null when a file has no patch.
  const changedLines = files => {
    if (!Array.isArray(files) || files.length >= MAX_COMPARE_FILES) return null;
    const { patchChanges } = require('./issue-closure.cjs');
    const out = new Map();
    for (const file of files) {
      if (typeof file?.filename !== 'string' || typeof file.patch !== 'string') return null;
      const { added, removed } = patchChanges(file.patch);
      out.set(file.filename, JSON.stringify([[...added].sort(), [...removed].sort()]));
    }
    return out;
  };
  // Each map without the generated files, which the generated-text check judges instead.
  const sameChanges = (a, b, skip) => {
    const kept = map => [...map].filter(([name]) => !skip.has(name));
    const [left, right] = [kept(a), new Map(kept(b))];
    return left.length === right.size && left.every(([name, lines]) => right.get(name) === lines);
  };
  // Where the branch's and the default branch's changes since their merge base meet, as a git conflict:
  // 'hard' (a file added, removed or renamed on a side both changed), the set of modified files whose
  // changed lines meet (empty: none), or 'unknown' when a list is cut short; `unread` when a patch is
  // left out.
  const conflicts = (branchFiles, mainFiles) => {
    if (![branchFiles, mainFiles].every(files => Array.isArray(files) && files.length < MAX_COMPARE_FILES)) return 'unknown';
    const names = file => [file?.filename, file?.previous_filename].filter(name => typeof name === 'string');
    const branch = new Map(branchFiles.flatMap(file => names(file).map(name => [name, file])));
    const meet = new Set();
    let unread = false;
    for (const file of mainFiles) {
      if (!names(file).length) return 'unknown';
      const other = names(file).map(name => branch.get(name)).find(Boolean);
      if (!other) continue;
      if (file.status !== 'modified' || other.status !== 'modified') return 'hard';
      if (typeof file.patch !== 'string' || typeof other.patch !== 'string') { unread = true; continue; }
      if (blocksMeet(changedBlocks(file.patch), changedBlocks(other.patch))) meet.add(file.filename);
    }
    return { meet, unread };
  };
  // A file's text at a commit: its text, null when it is not there, or a throw ('unknown') when the read
  // fails or GitHub sends no content.
  const text = (ref, file) => {
    const response = answerOf(`repos/${repository}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`);
    if (response.status === 404) return null;
    const { json } = response;
    if (!json || json.encoding !== 'base64' || typeof json.content !== 'string') throw new Error('unreadable');
    return Buffer.from(json.content, 'base64').toString('utf8');
  };
  // Whether the generated files where both sides met hold only generated conflicts: true, false or
  // 'unknown' (a file listed as modified that cannot be read at a commit).
  const generatedOnly = (files, { base, first, second, merge, head }) => {
    const carry = require('../../../repo/scripts/toolkit-review-carry.cjs');
    if (carry.syncCheckProblem(text, head)) return false;
    let result = true;
    for (const file of files) {
      const texts = [base, first, second, merge].map(ref => text(ref, file));
      if (texts.includes(null)) { result = 'unknown'; continue; }
      const [atBase, atFirst, atSecond, atMerge] = texts.map(entry => carry.maskGenerated(file, entry));
      if ([atBase, atFirst, atSecond, atMerge].includes(null)) return false;
      const merged = carry.mergeLines(atBase, atFirst, atSecond);
      if (!merged || merged.join('\n') !== atMerge.join('\n')) return false;
    }
    return result;
  };
  // The files where the two sides met that were fixed by hand: [] when each is exactly both sides' changes
  // applied in place, else [{ file, lines }] for a short review, or 'unknown' when a text cannot be read or
  // compared here. `lines` are the merge's differences (`- ` dropped, `+ ` added) from the in-place merge,
  // or from main's text where the sides changed the same lines or may both add lines at one place.
  const handFixes = (files, { base, first, second, merge }) => {
    const carry = require('../../../repo/scripts/toolkit-review-carry.cjs');
    const short = [];
    for (const file of [...files].sort()) {
      const texts = [base, first, second, merge].map(ref => text(ref, file));
      if (texts.includes(null)) return 'unknown';
      const [atBase, atFirst, atSecond, atMerge] = texts.map(entry => entry.split('\n'));
      const inPlace = carry.mergeLines(atBase, atFirst, atSecond, { inPlace: true });
      if (inPlace && inPlace.join('\n') === atMerge.join('\n')) continue;
      const against = inPlace || atSecond;
      const hunks = carry.lineHunks(against, atMerge);
      if (!hunks) return 'unknown';
      const lines = hunks.flatMap(hunk => [...against.slice(hunk.start, hunk.end).map(line => `- ${line}`), ...hunk.lines.map(line => `+ ${line}`)]);
      short.push({ file, lines: lines.length ? lines : ['(the merge keeps main\'s text here: the pull request\'s own change to this file is gone)'] });
    }
    return short;
  };
  // One merge of the default branch: true (clean, generated-only or fixed in place), false, 'unknown', or
  // { short } (only hand-fixed files hold lines to check).
  const cleanMainMerge = (merge, [first, second], head) => {
    defaultBranch ??= get(`repos/${repository}`).default_branch;
    if (typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('unreadable');
    if (!['ahead', 'identical'].includes(get(`repos/${repository}/compare/${second}...${encodeURIComponent(defaultBranch)}?per_page=1`).status)) return false;
    // compare A...B is B against the merge base of A and B, so these two share one base.
    const branchCompare = get(`repos/${repository}/compare/${second}...${first}`);
    const branchFiles = branchCompare.files;
    const mainFiles = get(`repos/${repository}/compare/${first}...${second}`).files;
    const conflict = conflicts(branchFiles, mainFiles);
    if (conflict === 'hard') return false;
    const meet = conflict === 'unknown' ? new Set() : conflict.meet;
    // A meeting file that is generated text is proved as such; any other is a fix by hand, read by its texts.
    const outputs = require('../../../repo/scripts/toolkit-review-carry.cjs').OUTPUTS;
    const generated = new Set([...meet].filter(file => outputs.has(file)));
    const hand = new Set([...meet].filter(file => !outputs.has(file)));
    // The merge against each parent: the other side's changes, and nothing else (meeting files aside).
    const branchLines = changedLines(branchFiles);
    const againstMain = changedLines(get(`repos/${repository}/compare/${second}...${merge}`).files);
    if (!branchLines || !againstMain) return 'unknown';
    if (!sameChanges(branchLines, againstMain, meet)) return false;
    const mainLines = changedLines(mainFiles);
    const againstBranch = changedLines(get(`repos/${repository}/compare/${first}...${merge}`).files);
    if (!mainLines || !againstBranch) return 'unknown';
    if (!sameChanges(mainLines, againstBranch, meet)) return false;
    if (conflict === 'unknown') return 'unknown';
    let result = conflict.unread ? 'unknown' : true;
    const base = shaOf(branchCompare.merge_base_commit);
    if ((generated.size || hand.size) && !SHA.test(base)) return 'unknown';
    if (generated.size) {
      const proved = generatedOnly(generated, { base, first, second, merge, head });
      if (proved === false) return false;
      if (proved === 'unknown') result = 'unknown';
    }
    if (hand.size) {
      const short = handFixes(hand, { base, first, second, merge });
      if (short === 'unknown') return 'unknown';
      if (short.length && result === true) result = { short };
    }
    return result;
  };
  const carried = (from, to) => {
    const compare = get(`repos/${repository}/compare/${from}...${to}`);
    if (compare.status !== 'ahead') return { verdict: 'FULL' };
    if (!Array.isArray(compare.commits) || compare.commits.length !== compare.total_commits) return { verdict: 'UNKNOWN' };
    const commits = new Map(compare.commits.map(entry => [shaOf(entry), (entry.parents || []).map(shaOf)]));
    const path = [];
    for (let at = to; at !== from; at = commits.get(at)[0]) {
      if (!commits.has(at) || path.length >= MAX_CARRY_COMMITS) return { verdict: 'FULL' };
      path.push(at);
    }
    let unknown = false;
    const files = [];
    for (const sha of path) {
      const parents = commits.get(sha);
      if (parents.length === 1) {
        const { trainBumpFiles } = require('../../../repo/scripts/toolkit-issue-closure.cjs');
        if (!trainBumpFiles(get(`repos/${repository}/commits/${sha}`).files)) return { verdict: 'FULL' };
      } else if (parents.length === 2) {
        const clean = cleanMainMerge(sha, parents, to);
        if (clean === false) return { verdict: 'FULL' };
        if (clean === 'unknown') unknown = true;
        else if (clean !== true) files.push(...clean.short.map(entry => ({ merge: sha, ...entry })));
      } else return { verdict: 'FULL' };
    }
    if (unknown) return { verdict: 'UNKNOWN' };
    if (!files.length) return { verdict: 'CARRY' };
    return files.reduce((sum, entry) => sum + entry.lines.length, 0) > MAX_SHORT_LINES ? { verdict: 'FULL' } : { verdict: 'SHORT', files };
  };
  const resolution = (from, to) => {
    const key = `${from}...${to}`;
    if (!memo.has(key)) {
      let result;
      try { result = SHA.test(String(from)) && SHA.test(String(to)) ? carried(from, to) : { verdict: 'FULL' }; } catch (error) { result = { verdict: 'UNKNOWN', ...(error.unread ? { unread: true } : {}) }; }
      memo.set(key, Object.freeze(result));
    }
    return memo.get(key);
  };
  const answer = { CARRY: true, SHORT: false, FULL: false, UNKNOWN: 'unknown' };
  return Object.assign((from, to) => answer[resolution(from, to).verdict], { resolution });
}

module.exports = Object.freeze({ VERSION_PATH, carryReader, ownerSteps, versionReader });
