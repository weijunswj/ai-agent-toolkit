'use strict';

// The owner steps the turn-end owed check (repo/scripts/toolkit-owed-check-hook.cjs) reminds the owner
// about, read from what programme state already says (programme-state.cjs ownerWaits); nothing new is
// stored in programme state. One entry per task waiting on the owner, and one more for a merge held for
// the owner's OK (mergeHeld), with no free text:
//   { issue, kind, pr, at_head, needs } and, on a held merge only, merge: true
//   kind     'decision': a gate or task waits on the owner's answer (a question, a card, a typed merge OK;
//            with merge: true, the OK to merge the open PR at at_head);
//            'uat': a test the owner owes, once the agent's UAT PASSED or found it owner-only;
//            'close_ok': only the owner's OK to close is left (an open OWNER_OK_CLOSE finding, or a close the
//            controller handed over with ack --owner).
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
// The review is that of the job the tracked PR belongs to (programme-jobs.cjs final).
function mergeHeld(outcome, child, carries) {
  const pr = child?.pr;
  if (!child || state.isFinished(outcome, child) || child.lifecycle !== 'WAITING_OWNER' || state.jobsOf(child).live().some(({ doc }) => doc.gate.state === 'WAITING_OWNER')
    || pr?.state !== 'OPEN' || !pr.number || !SHA.test(String(pr.head))) return false;
  const { review } = state.jobsOf(child).final();
  if (review?.state !== 'PASSED') return false;
  const verdicts = Array.isArray(review.verdicts) ? review.verdicts : [];
  const reviewed = verdicts.some(verdict => verdict?.head === pr.head) ? pr.head : verdicts.at(-1)?.head;
  const atReviewed = verdicts.filter(verdict => verdict?.head === reviewed);
  if (!SHA.test(String(reviewed)) || !atReviewed.every(verdict => verdict.verdict === 'PASSED')) return false;
  if (state.OWED_UAT_STATES.includes(child.uat?.state) && [pr.head, reviewed].includes(child.uat.at_head)) return false;
  return reviewed === pr.head || carries(reviewed, pr.head) !== false;
}

// The owner steps of the tasks in `docs` (a Map of child documents), in the graph's order (graphOrder).
// `versionAt(head)` gives a UAT's needs and `carries(from, to)` whether a passed review at `from` still
// holds at the PR head `to` (carryReader; without it, only a verdict at the PR head counts). A held
// merge is its own step (a decision with `merge: true`), first on its task, and never folded into a test
// owed there: it shows even while the agent owes that test, and replaces the plain decision the task's
// wait would give.
// `owed` is what the tasks' merged pull requests owe (programme-owed-tests.cjs `of`): with a test owed, or without that answer,
// no step is an OK to close.
function ownerSteps({ parent, docs, versionAt, carries = () => false, owed = null }) {
  const closeOk = new Set(state.openFindings(parent.attention).filter(entry => entry.code === 'OWNER_OK_CLOSE').map(entry => entry.issue));
  const waits = new Map(state.ownerWaits(parent, docs, owed).map(wait => [wait.issue, wait]));
  return state.graphOrder(parent, docs, new Map()).flatMap(outcome => {
    const { issue } = outcome;
    const child = docs.get(issue);
    // ownerWaits already leaves out what a blocker holds; a held merge reads it here (state.waitsOnBlocker).
    if (state.waitsOnBlocker(child, parent.parent_issue)) return [];
    const held = mergeHeld(outcome, child, carries) ? [{ issue, kind: 'decision', merge: true, pr: child.pr.number, at_head: child.pr.head, needs: null }] : [];
    const wait = waits.get(issue);
    if (!wait || wait.after) return held;
    // ownerWaits gives a full SHA or null for head, and an owner's UAT always has its full uat_head.
    if (wait.ask === 'decision') return held.length ? held : [{ issue, kind: 'decision', pr: wait.pr, at_head: wait.head, needs: null }];
    if (wait.close) return [...held, { issue, kind: 'close_ok', pr: owedPr(child, null), at_head: wait.head, needs: null }];
    if (wait.test) {
      const landed = (child.prs || []).find(pr => pr.number === wait.test)?.merge_sha ?? null;
      return [...held, { issue, kind: 'uat', pr: wait.test, at_head: landed, needs: landed ? versionAt(landed) : 'unknown' }];
    }
    const pr = owedPr(child, wait.uat_head);
    if (closeOk.has(issue) && owed && !owed.has(issue)) return [...held, { issue, kind: 'close_ok', pr, at_head: wait.uat_head, needs: null }];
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
// branch, a commit that changes only version stamps and changelog notes (the merge train's bump
// reader), or one that only rewords the pull request's own changelog note (ownNoteWording). A merge of the default branch is clean when its second parent is on that branch and both:
// - git makes it with no conflict: in each file both sides changed against their merge base (the branch,
//   and the default branch), no block of changed lines on one side overlaps or touches a block on the
//   other (changedBlocks), and neither side added, removed or renamed it; or each file where they meet is
//   fixed by hand to exactly both sides' changes, each applied at its own place (INT-TK421-1647 and -1649:
//   a fix that only keeps both sides' lines carries with no review). That is read from the file's text at
//   the merge base, both parents and the merge (toolkit-review-carry.cjs mergeLines, inPlace): changes
//   that only touch apply in place when one changes a line for mostly the same line or both only remove lines, while two
//   sides changing the same lines, or a new line on one side touching any other change (an unlike line swapped
//   in counts as new, and a removal as a change), never carry. A fix that differs is a short resolution review: `resolution`
//   lists, per file, the lines that differ from that in-place merge (or, with none, from main's text), each
//   run of them with its line number in the merge and the line before and after it;
// - the merge changes, against each parent, the lines the other side changed since the merge base: against
//   its second parent the branch's lines, and against its first parent main's lines. Each is compared per
//   file as the added and the removed lines, without their positions, so an edit after the merge that adds,
//   drops or changes a line fails, and so does one that only moves the branch's lines (they then show
//   against the first parent). Two edits that move lines yet leave both comparisons alike are not caught.
//   A file fixed by hand is judged by its texts instead; any other file that differs is no short review;
// - a file GitHub lists with no patch (it leaves out a large one, and every later one once a comparison is past its
//   size limit, with a count of 0 changed lines) is judged by the blob each list gives for it, and so is a file both
//   sides changed alike (git merges it with no conflict, though its patches meet): one that only one side changed, or
//   both changed alike, must be that blob in the merge. Only where the sides changed it differently are its
//   texts read: the merge must hold exactly both sides' changes there, and where those meet it is a generated
//   file or a fix by hand, as above.
// A merge whose only meeting files are generated text CI checks also carries (else each main merge that
// moves a synced block's version stamp asks for a delta review of one marker line): each such file is a
// sync output (toolkit-review-carry.cjs OUTPUTS) both sides modified, its hand-written rest (its managed blocks each one placeholder line; a
// whole projected file has none) is exactly both sides' changes merged as git would (mergeLines), the
// PR head's Validate workflow runs both syncs' `--check` and its sync code is this Toolkit's own (so the
// generated text of every listed file is proved against its sources there; syncCheckProblem), and every
// other file passes the two checks above.
// Gives true or false, or 'unknown' when a read fails, GitHub cuts a list short or its lists do not agree on a file with
// no patch (a file whose mode alone changed on one side can be one), or a file both sides changed is too large to read
// or compare here, or not text.
// mergeHeld counts 'unknown' as held, since a reminder the controller checks beats a merge the owner never
// hears of; a reader that would act on a carried verdict must read 'unknown' as not carried. GitHub reads
// only, a few per held merge, and each pair is judged and each answer fetched once per reader (the failure it
// prevents: pull requests that merged the same main, and one merge's own comparisons, asked for the same thing
// again and the turn-end read ran out of time). A read that fails is never kept: `unread: true` on an UNKNOWN
// says GitHub gave no answer, as against one it cut short. `reader.resolution(from, to)` gives
// the same answer as a class: { verdict: CARRY (true), SHORT (false, but every commit since is a main
// merge or a bump and only hand-fixed files hold lines to check, listed in `files`: [{ file, lines }]),
// FULL (false otherwise) or UNKNOWN ('unknown', with the files it could not judge in `cannot`: [{ file, why }]) }.
// A listing of over MAX_SHORT_LINES changed lines is FULL. `reader.older(one, other)` says whether `one` is an older commit of
// `other`'s line: true, false, or 'unknown' where GitHub did not say.
const MAX_CARRY_COMMITS = 20;
const MAX_COMPARE_FILES = 300;
const MAX_SHORT_LINES = 200;
// What a pass and the turn end judge a finished pull request with (programme-finished-prs.cjs): whether its review still stands,
// and its route. Handed to the reader (programme-state.cjs ProgrammeGraphReader), as each of them requires that module.
function landingJudges({ transport, repository }) {
  return { carries: carryReader({ transport, repository }), gateRoute: require('../../../repo/scripts/toolkit-gate-route.cjs'), carry: require('../../../repo/scripts/toolkit-review-carry.cjs') };
}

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
  // Whether GitHub gave a whole list of changed files, each with its name.
  const whole = files => Array.isArray(files) && files.length < MAX_COMPARE_FILES && files.every(file => typeof file?.filename === 'string');
  const names = file => [file.filename, file.previous_filename].filter(name => typeof name === 'string');
  // Each file's added and removed lines, hunk headers and context aside; a file with no patch is left to its texts.
  const changedLines = files => {
    const { patchChanges } = require('./issue-closure.cjs');
    return new Map(files.filter(file => typeof file.patch === 'string').map(file => {
      const { added, removed } = patchChanges(file.patch);
      return [file.filename, JSON.stringify([[...added].sort(), [...removed].sort()])];
    }));
  };
  // Each map without the files in `skip`, which their texts judge instead.
  const sameChanges = (a, b, skip) => {
    const kept = map => [...map].filter(([name]) => !skip.has(name));
    const [left, right] = [kept(a), new Map(kept(b))];
    return left.length === right.size && left.every(([name, lines]) => right.get(name) === lines);
  };
  // Where the branch's and the default branch's changes since their merge base meet, as a git conflict:
  // 'hard' (a file added, removed or renamed on a side both changed), or the set of modified files whose
  // changed lines meet by their patches (empty: none).
  const conflicts = (branchFiles, mainFiles) => {
    const branch = new Map(branchFiles.flatMap(file => names(file).map(name => [name, file])));
    const meet = new Set();
    for (const file of mainFiles) {
      const other = names(file).map(name => branch.get(name)).find(Boolean);
      if (!other) continue;
      if (file.status !== 'modified' || other.status !== 'modified') return 'hard';
      if (typeof file.patch === 'string' && typeof other.patch === 'string' && blocksMeet(changedBlocks(file.patch), changedBlocks(other.patch))) meet.add(file.filename);
    }
    return meet;
  };
  // A file's text at a commit: its text, null when it is not there, or a throw naming the file ('unknown')
  // when the read fails or GitHub sends no content (a file over 1 MB).
  const text = (ref, file) => {
    let response;
    try { response = answerOf(`repos/${repository}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`); } catch (error) { throw Object.assign(error, { cannot: { file, why: 'GitHub did not answer the read of its text' } }); }
    if (response.status === 404) return null;
    const { json } = response;
    if (!json || json.encoding !== 'base64' || typeof json.content !== 'string') throw Object.assign(new Error('unreadable'), { cannot: { file, why: 'GitHub sends no text for it' } });
    const bytes = Buffer.from(json.content, 'base64'), read = bytes.toString('utf8');
    // Two different runs of bytes that are not UTF-8 read as the same text, so such a file is not judged.
    if (!Buffer.from(read).equals(bytes)) throw Object.assign(new Error('unreadable'), { cannot: { file, why: 'its text is not UTF-8' } });
    return read;
  };
  const TOO_LARGE = 'too large to compare here', GONE = 'listed as changed on both sides, but not there at one of the merge\'s commits';
  const DISAGREE = 'GitHub\'s lists of changed files do not show the same file for it', MODE = 'only its mode changed on one side';
  // How a merge treats a file judged by its texts: 'clean' (the merge holds exactly both sides' changes, and they
  // do not meet), 'meet' (they do, as git's merge would: proved as a generated file or a fix by hand next), 'other'
  // (it holds anything else) or { why } it cannot be judged.
  const textMerge = (file, refs) => {
    const { mergeLines } = require('../../../repo/scripts/toolkit-review-carry.cjs');
    const texts = refs.map(ref => text(ref, file));
    if (texts.includes(null)) return { why: GONE };
    const [atBase, atFirst, atSecond, atMerge] = texts;
    if (atFirst === atBase || atSecond === atBase) return { why: MODE };
    const merged = mergeLines(...[atBase, atFirst, atSecond].map(entry => entry.split('\n')));
    if (merged === undefined) return { why: TOO_LARGE };
    if (merged === null) return 'meet';
    return merged.join('\n') === atMerge ? 'clean' : 'other';
  };
  // The same answers for a file with no patch in one of the lists, from its entry in each (undefined: not listed, so
  // not changed): `branch` and `main` against the merge base, `againstMain` and `againstBranch` the merge's against
  // each parent. `read` judges its texts, asked only where the two sides changed it differently.
  const blobMerge = ({ branch, main, againstMain, againstBranch }, read) => {
    const same = (a, b) => SHA.test(shaOf(a)) && shaOf(a) === shaOf(b);
    if (!branch && !main) return 'other';
    if (!branch || !main) {
      if (branch ? againstBranch : againstMain) return 'other';
      return same(branch || main, branch ? againstMain : againstBranch) ? 'clean' : { why: DISAGREE };
    }
    if (![branch, main].every(entry => SHA.test(shaOf(entry)))) return { why: DISAGREE };
    if (!same(branch, main)) return read();
    const merged = againstMain || againstBranch;
    return !merged ? 'clean' : same(branch, merged) ? { why: MODE } : 'other';
  };
  // Whether the generated files where both sides met hold only generated conflicts: true or false, with a
  // file listed as modified that is not there at a commit, or too large to compare, added to `cannot`.
  const generatedOnly = (files, { base, first, second, merge, head }, cannot) => {
    const carry = require('../../../repo/scripts/toolkit-review-carry.cjs');
    if (carry.syncCheckProblem(text, head)) return false;
    for (const file of files) {
      const texts = [base, first, second, merge].map(ref => text(ref, file));
      if (texts.includes(null)) { cannot.set(file, GONE); continue; }
      const [atBase, atFirst, atSecond, atMerge] = texts.map(entry => carry.maskGenerated(file, entry));
      if ([atBase, atFirst, atSecond, atMerge].includes(null)) return false;
      const merged = carry.mergeLines(atBase, atFirst, atSecond);
      if (merged === undefined) { cannot.set(file, TOO_LARGE); continue; }
      if (!merged || merged.join('\n') !== atMerge.join('\n')) return false;
    }
    return true;
  };
  // The files where the two sides met that were fixed by hand: [] when each is exactly both sides' changes
  // applied in place, else [{ file, lines }] for a short review; one that cannot be compared here is added to
  // `cannot`. `lines` are the merge's differences (`- ` dropped, `+ ` added) from the in-place merge, or from
  // main's text where the sides changed the same lines or one adds a line beside the other's change. Each run
  // of them comes after its line number in the merge and between the merge's lines around it (`  `), so the
  // reviewer can judge its order.
  const handFixes = (files, { base, first, second, merge }, cannot) => {
    const carry = require('../../../repo/scripts/toolkit-review-carry.cjs');
    const short = [];
    for (const file of [...files].sort()) {
      const texts = [base, first, second, merge].map(ref => text(ref, file));
      if (texts.includes(null)) { cannot.set(file, GONE); continue; }
      const [atBase, atFirst, atSecond, atMerge] = texts.map(entry => entry.split('\n'));
      const inPlace = carry.mergeLines(atBase, atFirst, atSecond, { inPlace: true });
      if (inPlace && inPlace.join('\n') === atMerge.join('\n')) continue;
      const against = inPlace || atSecond;
      const hunks = carry.lineHunks(against, atMerge);
      if (!hunks) { cannot.set(file, TOO_LARGE); continue; }
      let moved = 0; // how far a line of `against` has moved in the merge
      const lines = hunks.flatMap(hunk => {
        const at = hunk.start + moved, after = at + hunk.lines.length;
        moved += hunk.lines.length - (hunk.end - hunk.start);
        return [`@@ line ${at + 1} of the merge @@`, ...atMerge.slice(Math.max(0, at - 1), at).map(line => `  ${line}`),
          ...against.slice(hunk.start, hunk.end).map(line => `- ${line}`), ...hunk.lines.map(line => `+ ${line}`), ...atMerge.slice(after, after + 1).map(line => `  ${line}`)];
      });
      short.push({ file, lines: lines.length ? lines : ['(the merge keeps main\'s text here: the pull request\'s own change to this file is gone)'] });
    }
    return short;
  };
  // The default branch's name, read once.
  const mainName = () => {
    defaultBranch ??= get(`repos/${repository}`).default_branch;
    if (typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('unreadable');
    return encodeURIComponent(defaultBranch);
  };
  // Whether a commit changes nothing but the wording of the pull request's own changelog note
  // (toolkit-version-at-merge.cjs wordingOnly, read from the note's two texts): true, false or 'unknown' (a
  // list cut short). Its own note is the one note the branch adds against the default branch: with another one
  // there, as on a branch stacked on another pull request, whose it is cannot be told, so it never carries; nor
  // does a note that came with the lower pull request (addedHere). `from` and `to` are the reviewed head and the
  // pull request's head now.
  const ownNoteWording = (sha, parent, files, from, to) => {
    const { isFragment, wordingOnly } = require('../../../repo/scripts/toolkit-version-at-merge.cjs');
    if (!Array.isArray(files) || files.length !== 1 || files[0]?.status !== 'modified' || !isFragment(files[0].filename)) return false;
    const branch = get(`repos/${repository}/compare/${mainName()}...${sha}`).files;
    if (!whole(branch)) return 'unknown';
    const notes = branch.filter(file => names(file).some(isFragment));
    if (notes.length !== 1 || notes[0].status !== 'added' || notes[0].filename !== files[0].filename) return false;
    const [before, after] = [parent, sha].map(ref => text(ref, files[0].filename));
    return before !== null && after !== null && wordingOnly(before, after) && addedHere(files[0].filename, sha, from, to);
  };
  // Whether the pull request at head `to` added `note` itself, by the commit that first wrote it: true, false or
  // 'unknown' (a list cut short). A pull request stacked on this one's reviewed head `from` holds that commit as
  // well, so it does not count against it; any other that holds it may be the one this branch is stacked on.
  const addedHere = (note, sha, from, to) => {
    const list = endpoint => {
      const rows = get(`repos/${repository}/${endpoint}per_page=100`);
      return Array.isArray(rows) && rows.length < 100 ? rows : null;
    };
    const written = list(`commits?sha=${sha}&path=${encodeURIComponent(note)}&`);
    const holding = written && list(`commits/${shaOf(written.at(-1))}/pulls?`);
    if (!holding) return 'unknown';
    const mine = holding.filter(pull => pull.state === 'open' && shaOf(pull.head) === to);
    if (mine.length !== 1) return false;
    const others = holding.filter(pull => pull.number !== mine[0].number);
    if (!others.length) return true;
    const above = list(`commits/${from}/pulls?`);
    return above ? others.every(pull => above.some(({ number }) => number === pull.number)) : 'unknown';
  };
  // One merge of the default branch: true (clean, generated-only or fixed in place), false, 'unknown' (a list
  // of changed files is cut short), { cannot } (files it could not judge) or { short } (only hand-fixed files
  // hold lines to check).
  const cleanMainMerge = (merge, [first, second], head) => {
    if (!['ahead', 'identical'].includes(get(`repos/${repository}/compare/${second}...${mainName()}?per_page=1`).status)) return false;
    // compare A...B is B against the merge base of A and B, so these two share one base.
    const branchCompare = get(`repos/${repository}/compare/${second}...${first}`);
    const branchFiles = branchCompare.files;
    const mainFiles = get(`repos/${repository}/compare/${first}...${second}`).files;
    if (!whole(branchFiles) || !whole(mainFiles)) return 'unknown';
    const meet = conflicts(branchFiles, mainFiles);
    if (meet === 'hard') return false;
    const cannot = new Map();
    const unpatched = (...lists) => new Set(lists.flat().filter(file => typeof file.patch !== 'string').flatMap(names));
    // The files judged by their blobs (blobMerge): each that a list gives with its blob and no patch, and each both
    // sides changed alike (the same blob), whose patches meet although git merges them with no conflict. A file the
    // other side's list gives with neither is still judged by the two patches compared here.
    const byBlob = (...lists) => new Set(lists.flat().filter(file => typeof file.patch !== 'string' && SHA.test(shaOf(file))).flatMap(names));
    const mainBlobs = new Map(mainFiles.flatMap(file => names(file).map(name => [name, shaOf(file)])));
    const alike = new Set(branchFiles.filter(file => SHA.test(shaOf(file)) && names(file).some(name => mainBlobs.get(name) === shaOf(file))).flatMap(names));
    // The merge against each parent: the other side's changes, and nothing else, in every file both lists show
    // (the files judged another way aside, and any with no patch in the two lists compared).
    const same = (side, merged) => sameChanges(changedLines(side), changedLines(merged),
      new Set([...meet, ...alike, ...byBlob(branchFiles, mainFiles, merged), ...unpatched(side, merged)]));
    const againstMain = get(`repos/${repository}/compare/${second}...${merge}`).files;
    if (!whole(againstMain)) return 'unknown';
    if (!same(branchFiles, againstMain)) return false;
    const againstBranch = get(`repos/${repository}/compare/${first}...${merge}`).files;
    if (!whole(againstBranch)) return 'unknown';
    if (!same(mainFiles, againstBranch)) return false;
    const base = shaOf(branchCompare.merge_base_commit);
    const blobbed = new Set([...unpatched(branchFiles, mainFiles, againstMain, againstBranch), ...alike]);
    if ((meet.size || blobbed.size) && !SHA.test(base)) return 'unknown';
    const commits = { base, first, second, merge, head };
    const listed = Object.entries({ branch: branchFiles, main: mainFiles, againstMain, againstBranch })
      .map(([list, files]) => [list, new Map(files.flatMap(file => names(file).map(name => [name, file])))]);
    for (const file of blobbed) {
      const found = blobMerge(Object.fromEntries(listed.map(([list, files]) => [list, files.get(file)])), () => textMerge(file, [base, first, second, merge]));
      if (found === 'other') return false;
      if (found.why) cannot.set(file, found.why);
      meet[found === 'meet' ? 'add' : 'delete'](file);
    }
    // A meeting file that is generated text is proved as such; any other is a fix by hand, read by its texts.
    const outputs = require('../../../repo/scripts/toolkit-review-carry.cjs').OUTPUTS;
    const generated = [...meet].filter(file => outputs.has(file));
    if (generated.length && !generatedOnly(generated, commits, cannot)) return false;
    const short = handFixes([...meet].filter(file => !outputs.has(file)), commits, cannot);
    if (cannot.size) return { cannot: [...cannot].map(([file, why]) => ({ file, why })) };
    return short.length ? { short } : true;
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
    const cannot = [], files = [];
    for (const sha of path) {
      const parents = commits.get(sha);
      if (parents.length === 1) {
        const { trainBumpFiles } = require('../../../repo/scripts/toolkit-train-bump.cjs');
        const changed = get(`repos/${repository}/commits/${sha}`).files;
        const carries = trainBumpFiles(changed) || ownNoteWording(sha, parents[0], changed, from, to);
        if (!carries) return { verdict: 'FULL' };
        if (carries === 'unknown') unknown = true;
      } else if (parents.length === 2) {
        const clean = cleanMainMerge(sha, parents, to);
        if (clean === false) return { verdict: 'FULL' };
        if (clean === 'unknown') unknown = true;
        else if (clean.cannot) cannot.push(...clean.cannot);
        else if (clean !== true) files.push(...clean.short.map(entry => ({ merge: sha, ...entry })));
      } else return { verdict: 'FULL' };
    }
    if (unknown || cannot.length) return { verdict: 'UNKNOWN', ...(cannot.length ? { cannot } : {}) };
    if (!files.length) return { verdict: 'CARRY' };
    // Only the lines to check count, not the line numbers and the lines around them.
    return files.reduce((sum, entry) => sum + entry.lines.filter(line => !/^[ @]/.test(line)).length, 0) > MAX_SHORT_LINES ? { verdict: 'FULL' } : { verdict: 'SHORT', files };
  };
  const resolution = (from, to) => {
    const key = `${from}...${to}`;
    if (!memo.has(key)) {
      let result;
      try { result = SHA.test(String(from)) && SHA.test(String(to)) ? carried(from, to) : { verdict: 'FULL' }; } catch (error) { result = { verdict: 'UNKNOWN', ...(error.unread ? { unread: true } : {}), ...(error.cannot ? { cannot: [error.cannot] } : {}) }; }
      memo.set(key, Object.freeze(result));
    }
    return memo.get(key);
  };
  const answer = { CARRY: true, SHORT: false, FULL: false, UNKNOWN: 'unknown' };
  const older = (one, other) => { try { return get(`repos/${repository}/compare/${one}...${other}`).status === 'ahead'; } catch { return 'unknown'; } };
  return Object.assign((from, to) => answer[resolution(from, to).verdict], { resolution, older });
}

module.exports = Object.freeze({ VERSION_PATH, carryReader, landingJudges, ownerSteps, versionReader });
