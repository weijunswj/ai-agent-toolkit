'use strict';

// A task's own pull requests and the next step on them, for the board's status rule (programme-state.cjs
// taskBand). Each reads only the task document and the board facts it is given, and writes nothing.

const { knownPr, taskPrHeads } = require('./programme-jobs.cjs');

const isOpen = pr => ['OPEN', 'DRAFT'].includes(pr?.state);
const sameNumber = (pr, number) => pr?.number === number;

// The task's document with the pull request its own lane is on as the tracked one, while the open one it does track is
// another task's lane (`facts.lanesOn`, programme-lane-cycles.cjs): the one a gate is at work on, else the newest. The
// failure it prevents: a row counted a lane for its own pull request and named the other task's.
function onOwnLane(child, facts) {
  const lanes = (facts?.lanesOn?.(child?.issue) || []).filter(cycle => cycle.pr !== null);
  if (!isOpen(child?.pr) || !lanes.length || lanes.some(cycle => cycle.pr === child.pr.number)) return child;
  return withPr(child, (lanes.find(cycle => cycle.role !== null) ?? lanes.at(-1)).pr);
}
// The document with `number`, a pull request it lists, as the tracked one.
const withPr = (child, number) => ((child.prs || []).some(pr => sameNumber(pr, number)) ? { ...child, pr: knownPr(child, number) } : child);

// Whether another unfinished task tracks pull request `number` (`facts.tracked`, boardFacts), so it is that task's.
const trackedElsewhere = (child, facts) => number => [...(facts?.tracked?.get?.(number) || [])].some(issue => issue !== child?.issue);

// The task's own pull requests: the one it tracks, and each its page lists that no other unfinished task
// tracks (trackedElsewhere). A page lists every PR that names the task, and a PR may name two or
// more tasks, so a PR another task tracks is that task's, and a wait on it a prerequisite (PR 1823 G2 L4). One it
// tracks itself is not its own while another task's gates made it (onOwnLane).
function ownPrs(child, facts) {
  const others = trackedElsewhere(child, facts);
  const listed = (Array.isArray(child?.prs) ? child.prs.map(entry => entry?.number) : []).filter(number => !others(number));
  return new Set([onOwnLane(child, facts)?.pr?.number, ...listed].filter(Number.isSafeInteger));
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
  const open = [child?.pr, ...(Array.isArray(child?.prs) ? child.prs : [])].filter(pr => own.has(pr?.number) && isOpen(pr)).map(pr => pr.number);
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

// The newest verdict of the task's reviews at the pull request's head, or null.
const verdictAt = (child, pr) => (child.review?.verdicts || []).findLast(entry => entry.head === pr.head)?.verdict ?? null;

// What the checks at the open pull request's head ask for before anything else: a fix once one failed, or a wait while they
// run; null when they are green, or not known at that head.
function checkStep(pr) {
  if (pr.checks?.at_head !== pr.head) return null;
  if (pr.checks.state === 'RED') return { text: `Fix due: PR #${pr.number} (its checks failed)`, brief: `${FIX_DUE}, checks failed`, chore: null };
  return pr.checks.state === 'PENDING' ? { text: `Checks running: PR #${pr.number}`, brief: 'checks running', chore: null } : null;
}

// The next step on the task's open tracked pull request once its G2 PASS is at its head, or null: a fix due
// (lane work), rows due or a review held (the findings chore), its failed or running checks (checkStep), or a merge due (the
// merge chore), said plainly only while its checks are green at that head. `brief` is what the
// page's row says of it (programme-lane-cycles.cjs laneWords): the step, and in a few words what it is stuck on.
function prStep(child, facts) {
  const pr = child.pr || {};
  if (!isOpen(pr) || child.review?.state !== 'PASSED' || verdictAt(child, pr) !== 'PASSED') return null;
  if (facts.fixOwed?.has(`${pr.number}:${pr.head}`)) return { text: `Fix due: PR #${pr.number} (its G2 PASS lists fixes)`, brief: FIX_DUE, chore: null };
  const held = facts.reviewHeld?.get(`${pr.number}:${pr.head}`);
  const checks = checkStep(pr);
  const stuck = why => (checks ? `${checks.brief}, ${why}` : `merge due, stuck: ${why}`);
  if (held?.state === 'rows') return { text: `Rows due: PR #${pr.number} (its round-${held.round} G2 findings ${rowsDue(held)}; no fix round)`, brief: stuck(held.unrowed.some(id => !(held.unticked || []).includes(id)) ? 'missing row' : 'row to tick'), chore: 'findings' };
  if (held) return { text: `Review held: PR #${pr.number} (${held.state === 'unread' ? 'a task page for its G2 findings was not read' : 'its G2 verdict cannot land: the reviewer posts it again'})`, brief: stuck(held.state === 'unread' ? 'review not read' : 'review to post again'), chore: 'findings' };
  if (checks) return checks;
  if (facts.verdictsUnread || facts.unjudged?.has(`${pr.number}:${pr.head}`)) return { text: `Merge or fix due: PR #${pr.number} (its G2 verdict could not be read this time)`, brief: 'merge or fix due, review not read', chore: 'merge' };
  if (pr.checks?.state === 'GREEN' && pr.checks.at_head === pr.head) return { text: `Merge due: PR #${pr.number}`, brief: 'merge due', chore: 'merge' };
  // Checks are stored for the tracked pull request alone, so another's are not known: the merge stays the controller's to look at.
  return { text: `Review passed: PR #${pr.number} (its checks are not known at this head)`, brief: 'review passed, checks not known', chore: 'merge' };
}

// What the open pull request `number` of a task or of one of its jobs (`task`) waits for, with no session at work on it: its
// step after a G2 PASS (prStep), a fix once its G2 failed at its head (`failed`), its failed or running checks (checkStep), else
// its checks or its review (`none`: no step is known): { text, brief }.
function openStep(task, facts, number) {
  const child = task.pr?.number === number ? task : withPr(task, number);
  const pr = child.pr?.number === number ? child.pr : {};
  const step = pr.number ? prStep(child, facts) : null;
  if (step) return step;
  if (pr.number && child.review?.state === 'NOT_PASSED' && verdictAt(child, pr) === 'NOT_PASSED') return { text: `Fix due: PR #${number} (its G2 did not pass)`, brief: FIX_DUE, failed: true };
  return (pr.number && checkStep(pr)) || { text: `PR #${number} open: checks or review`, brief: 'checks or review', none: true };
}
const FIX_DUE = 'G1 fix due';

// The pull requests a review recorded on a task ever passed, at any head, by any of its jobs (`jobs`, programme-jobs.cjs). A
// passed head no pass noted is the task's only pull request's, else nobody's.
function passedPrs(child, jobs) {
  const { headPr, prs } = taskPrHeads(child);
  const sole = prs.size === 1 ? [...prs.keys()][0] : null;
  return jobs.views().flatMap(({ doc }) => doc.review?.verdicts || []).filter(entry => entry.verdict === 'PASSED').map(entry => headPr.get(entry.head) ?? sole).filter(Number.isSafeInteger);
}

// The open pull requests of a task with nobody at work that wait for nobody's next step: `PR #<n> open: checks or review` for
// each, or null when it has none open, one of them has a step due or its checks running (openStep), or a review of one ever passed,
// on whichever task that is recorded (passedPrs, `facts.passed`): it is on its way to its merge, so a new head (main merged in, the
// version bump, anybody's push) waits only for its checks and a delta review. The failure it prevents: such a head read as an idle draft, so another start took its lane and the delta
// review was refused. `jobs` are the task's (programme-jobs.cjs), each pull request read by the job that holds it. It asks for no
// lane (`facts.lanesOn`), as the lane count reads it.
function idlePrs(child, facts, jobs) {
  const others = trackedElsewhere(child, facts);
  const passed = passedPrs(child, jobs);
  const open = [...new Set([child.pr, ...(child.prs || [])].filter(pr => isOpen(pr) && (pr.number === child.pr?.number || !others(pr.number))).map(pr => pr.number))];
  const steps = open.map(number => openStep(jobs.forPr(number), facts, number));
  return open.length && !open.some(number => passed.includes(number) || facts?.passed?.(number)) && steps.every(step => step.none) ? steps.map(step => step.text).join('; ') : null;
}

// What a BLOCKED row adds when its open pull request is due to merge (prStep), else ''.
function mergeNote(child, facts) {
  const step = prStep(child, facts);
  return step?.chore === 'merge' ? `; ${step.text}` : '';
}

// Pull requests read more than once (by a closing link, each cross reference, the open and the closed list), one entry
// per number: the last read, but never an open one over a merged one, which only an older read can say. What the kept
// copy did not read (a body, a title) stays from the other.
function onePerNumber(entries) {
  const byNumber = new Map();
  for (const entry of entries) {
    const other = byNumber.get(entry.number);
    byNumber.set(entry.number, other?.state === 'MERGED' && entry.state !== 'MERGED' ? { ...entry, ...other } : { ...other, ...entry });
  }
  return [...byNumber.values()];
}

module.exports = Object.freeze({ onePerNumber, onOwnLane, ownPrs, ownPrWait, ownOpenPr, openStep, idlePrs, passedPrs, prStep, mergeNote });
