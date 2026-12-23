'use strict';

// A task's own pull requests and the next step on them, for the board's status rule (programme-state.cjs
// taskBand). Each reads only the task document and the board facts it is given, and writes nothing.

// The task's own pull requests: the one it tracks, and each its page lists that no other unfinished task
// tracks (`facts.tracked`, boardFacts). A page lists every PR that names the task, and a PR may name two or
// more tasks, so a PR another task tracks is that task's, and a wait on it a prerequisite (PR 1823 G2 L4).
function ownPrs(child, facts) {
  const tracked = facts?.tracked instanceof Map ? facts.tracked : new Map();
  const others = number => [...(tracked.get(number) || [])].some(issue => issue !== child?.issue);
  const listed = (Array.isArray(child?.prs) ? child.prs.map(entry => entry?.number) : []).filter(number => !others(number));
  return new Set([child?.pr?.number, ...listed].filter(Number.isSafeInteger));
}

// Whether a blocker entry (blockerWaits) is a readable `pr #n` naming one of the task's own pull requests
// (ownPrs). A wait on it (its CI, review or merge card) is the lane's own work.
function ownPrWait(child, facts) {
  const own = ownPrs(child, facts);
  return entry => entry.wait?.kind === 'pr' && own.has(Number(entry.wait.target));
}

// The task's own open or draft pull request (ownPrs), or null: its tracked one, else the lowest its page lists.
function ownOpenPr(child, facts) {
  const own = ownPrs(child, facts);
  const open = [child?.pr, ...(Array.isArray(child?.prs) ? child.prs : [])].filter(pr => own.has(pr?.number) && ['OPEN', 'DRAFT'].includes(pr?.state)).map(pr => pr.number);
  return open.includes(child?.pr?.number) ? child.pr.number : (open.length ? Math.min(...open) : null);
}

// What a held review's rows still need, for the board: the findings with no row need DONE WHEN rows, and
// a `then=text` Low whose row is there unticked needs its body or wording fix and the tick, naming those an
// earlier round's verdict listed (review-cap.cjs).
function rowsDue(held) {
  const unticked = held.unticked || [];
  const missing = held.unrowed.filter(id => !unticked.includes(id));
  const earlier = held.unrowed.filter(id => (held.carried || []).includes(id));
  return [missing.length ? `${missing.join(', ')} need DONE WHEN rows` : null, unticked.length ? `${unticked.join(', ')} need the body or wording fix and a ticked row` : null].filter(Boolean).join(' and ')
    + (earlier.length ? ` (${earlier.join(', ')} from an earlier round's verdict)` : '');
}

// The next step on the task's open tracked pull request once its G2 PASS is at its head, or null: a fix due
// (lane work), rows due or a review held (the findings chore), or a merge due (the merge chore).
function prStep(child, facts) {
  const pr = child.pr || {};
  if (!['OPEN', 'DRAFT'].includes(pr.state) || child.review?.state !== 'PASSED' || !(child.review.verdicts || []).some(verdict => verdict.head === pr.head)) return null;
  if (facts.fixOwed?.has(`${pr.number}:${pr.head}`)) return { text: `Fix due: PR #${pr.number} (its G2 PASS lists fixes)`, chore: null };
  const held = facts.reviewHeld?.get(`${pr.number}:${pr.head}`);
  if (held?.state === 'rows') return { text: `Rows due: PR #${pr.number} (its round-${held.round} G2 findings ${rowsDue(held)}; no fix round)`, chore: 'findings' };
  if (held) return { text: `Review held: PR #${pr.number} (${held.state === 'unread' ? 'a task page for its G2 findings was not read' : 'its G2 verdict cannot land: the reviewer posts it again'})`, chore: 'findings' };
  if (facts.verdictsUnread || facts.unjudged?.has(`${pr.number}:${pr.head}`)) return { text: `Merge or fix due: PR #${pr.number} (its G2 verdict could not be read this time)`, chore: 'merge' };
  return { text: `Merge due: PR #${pr.number}`, chore: 'merge' };
}

// What the open pull request `number` of a task or of one of its jobs (`child`) waits for, with no session at work on it: its
// step after a G2 PASS (prStep), a fix once its G2 or its checks failed at its head, its running checks, else its checks or its review.
function openStep(child, facts, number) {
  const pr = child.pr?.number === number ? child.pr : {};
  const at = entry => entry?.head === pr.head;
  const step = pr.number ? prStep(child, facts)?.text : null;
  if (step) return step;
  if (pr.number && child.review?.state === 'NOT_PASSED' && child.review.verdicts.some(at)) return `Fix due: PR #${number} (its G2 did not pass)`;
  if (pr.checks?.state === 'RED' && pr.checks.at_head === pr.head) return `Fix due: PR #${number} (its checks failed)`;
  if (pr.checks?.state === 'PENDING' && pr.checks.at_head === pr.head) return `Checks running: PR #${number}`;
  return `PR #${number} open: checks or review`;
}

// What a BLOCKED row adds when its open pull request is due to merge (prStep), else ''.
function mergeNote(child, facts) {
  const step = prStep(child, facts);
  return step?.chore === 'merge' ? `; ${step.text}` : '';
}

module.exports = Object.freeze({ ownPrs, ownPrWait, ownOpenPr, openStep, prStep, mergeNote });
