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
// stops: it is not the owner's step yet. `programme.cjs attention` and refresh write the whole list to
// this computer's attention cache, and every accepted controller write on a task replaces that task's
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

// The owner steps of the tasks in `docs` (a Map of child documents), in Programme Graph order.
// `versionAt(head)` gives a UAT's needs and `carries(from, to)` whether a passed review at `from` still
// holds at the PR head `to` (carryReader; without it, only a verdict at the PR head counts). A held
// merge is its own step (a decision with `merge: true`), first on its task, and never folded into a test
// owed there: it shows even while the agent owes that test, and replaces the plain decision the task's
// wait would give.
function ownerSteps({ parent, docs, versionAt, carries = () => false }) {
  const closeOk = new Set(state.openFindings(parent.attention).filter(entry => entry.code === 'OWNER_OK_CLOSE').map(entry => entry.issue));
  const waits = new Map(state.ownerWaits(parent, docs).map(wait => [wait.issue, wait]));
  return state.graphOrder(parent, docs, new Map()).flatMap(outcome => {
    const { issue } = outcome;
    const child = docs.get(issue);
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

// The carry reader: whether a passed review at `from` still holds at the PR head `to`. It holds when
// every commit on the first-parent path from `to` back to `from` is either a clean merge of the default
// branch (its second parent is on that branch, and against that parent the merge changes exactly the
// lines the branch already changed, so nothing was resolved by hand) or a commit that changes only
// version stamps and changelog notes (the merge train's bump reader). Gives true or false, or 'unknown'
// when a read fails or GitHub cuts a list short; mergeHeld counts 'unknown' as held, since a reminder
// the controller checks beats a merge the owner never hears of. GitHub reads only, a few per held merge,
// and each pair is read once per reader.
const MAX_CARRY_COMMITS = 20;
const MAX_COMPARE_FILES = 300;
function carryReader({ transport, repository }) {
  const memo = new Map();
  let defaultBranch = null;
  const get = apiPath => {
    const response = transport.request('GET', apiPath);
    if (response?.status !== 200 || !response.json || typeof response.json !== 'object') throw new Error('unreadable');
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
  const sameChanges = (a, b) => a.size === b.size && [...a].every(([name, lines]) => b.get(name) === lines);
  const cleanMainMerge = (merge, [first, second]) => {
    defaultBranch ??= get(`repos/${repository}`).default_branch;
    if (typeof defaultBranch !== 'string' || !defaultBranch) throw new Error('unreadable');
    if (!['ahead', 'identical'].includes(get(`repos/${repository}/compare/${second}...${encodeURIComponent(defaultBranch)}`).status)) return false;
    const before = changedLines(get(`repos/${repository}/compare/${second}...${first}`).files);
    const after = changedLines(get(`repos/${repository}/compare/${second}...${merge}`).files);
    if (!before || !after) return 'unknown';
    return sameChanges(before, after);
  };
  const carried = (from, to) => {
    const compare = get(`repos/${repository}/compare/${from}...${to}`);
    if (compare.status !== 'ahead') return false;
    if (!Array.isArray(compare.commits) || compare.commits.length !== compare.total_commits) return 'unknown';
    const commits = new Map(compare.commits.map(entry => [shaOf(entry), (entry.parents || []).map(shaOf)]));
    const path = [];
    for (let at = to; at !== from; at = commits.get(at)[0]) {
      if (!commits.has(at) || path.length >= MAX_CARRY_COMMITS) return false;
      path.push(at);
    }
    let result = true;
    for (const sha of path) {
      const parents = commits.get(sha);
      if (parents.length === 1) {
        const { trainBumpFiles } = require('../../../repo/scripts/toolkit-issue-closure.cjs');
        if (!trainBumpFiles(get(`repos/${repository}/commits/${sha}`).files)) return false;
      } else if (parents.length === 2) {
        const clean = cleanMainMerge(sha, parents);
        if (clean === false) return false;
        if (clean === 'unknown') result = 'unknown';
      } else return false;
    }
    return result;
  };
  return (from, to) => {
    const key = `${from}...${to}`;
    if (!memo.has(key)) {
      let result;
      try { result = SHA.test(String(from)) && SHA.test(String(to)) ? carried(from, to) : false; } catch { result = 'unknown'; }
      memo.set(key, result);
    }
    return memo.get(key);
  };
}

module.exports = Object.freeze({ VERSION_PATH, carryReader, ownerSteps, versionReader });
