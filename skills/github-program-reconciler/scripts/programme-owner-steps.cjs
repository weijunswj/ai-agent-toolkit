'use strict';

// The owner steps the turn-end owed check (repo/scripts/toolkit-owed-check-hook.cjs) reminds the owner
// about, read from what programme state already says (programme-state.cjs ownerWaits); nothing new is
// stored in programme state. One entry per task waiting on the owner, with no free text:
//   { issue, kind, pr, at_head, needs }
//   kind     'decision': a gate or task waits on the owner's answer (a question, a card, a typed merge OK);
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

// The owner steps of the tasks in `docs` (a Map of child documents), in Programme Graph order.
// `versionAt(head)` gives a UAT's needs.
function ownerSteps({ parent, docs, versionAt }) {
  const closeOk = new Set(state.openFindings(parent.attention).filter(entry => entry.code === 'OWNER_OK_CLOSE').map(entry => entry.issue));
  // ownerWaits gives a full SHA or null for head, and an owner's UAT always has its full uat_head.
  return state.ownerWaits(parent, docs).filter(wait => !wait.after).map(wait => {
    if (wait.ask === 'decision') return { issue: wait.issue, kind: 'decision', pr: wait.pr, at_head: wait.head, needs: null };
    const pr = owedPr(docs.get(wait.issue), wait.uat_head);
    if (closeOk.has(wait.issue)) return { issue: wait.issue, kind: 'close_ok', pr, at_head: wait.uat_head, needs: null };
    return { issue: wait.issue, kind: 'uat', pr, at_head: wait.uat_head, needs: versionAt(wait.uat_head) };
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

module.exports = Object.freeze({ VERSION_PATH, ownerSteps, versionReader });
