'use strict';

// A task's own pull requests and the next step on them, for the board's status rule (programme-state.cjs
// taskBand). Each reads only the task document and the board facts it is given, and writes nothing.

const { HAND_OVER_MS, isOpen, knownPr, taskPrHeads } = require('./programme-jobs.cjs');
const { checksMove, onlyOwner, openPrFact } = require('./programme-open-prs.cjs');
const { MERGE_DUE } = require('./programme-queue-numbers.cjs');

const sameNumber = (pr, number) => pr?.number === number;

// The task's document with the pull request its own lane is on as the tracked one, while the open one it does track is
// another task's cycle (`facts.cyclesOn`, programme-lane-cycles.cjs): the one a gate is at work on, else the newest. The
// failure it prevents: a row counted a lane for its own pull request and named the other task's.
function onOwnLane(child, facts) {
  const lanes = (facts?.cyclesOn?.(child?.issue) || []).filter(cycle => cycle.pr !== null);
  if (!isOpen(child?.pr) || !lanes.length || lanes.some(cycle => cycle.pr === child.pr.number)) return child;
  return withPr(child, [...lanes].sort((a, b) => (b.role !== null) - (a.role !== null) || b.pr - a.pr)[0].pr);
}
// The document with `number`, a pull request it lists, as the tracked one.
const withPr = (child, number) => ((child.prs || []).some(pr => sameNumber(pr, number)) ? { ...child, pr: knownPr(child, number) } : child);

// Whether another unfinished task tracks pull request `number` (`facts.tracked`, boardFacts) and this one's builders did not make it, so it is that task's.
const trackedElsewhere = (child, facts) => number => [...(facts?.tracked?.get?.(number) || [])].some(issue => issue !== child?.issue) && !facts.makers?.().of(number).some(({ issue }) => issue === child?.issue);

// Whether another unfinished task's builders made pull request `number` and no gate of this task worked on it (`facts.makers`, boardFacts),
// so it is that task's work whichever of the two tracks it: a pass tracks the newest one that names the task. The failure it prevents: a
// task that only tracked such a one read BLOCKED beside a wait of its owner's test, and dropped out of the picks (#1808 row 478).
const madeElsewhere = (child, facts) => number => (facts?.makers?.().elsewhere(child?.issue, number) ?? null) !== null;

// The task's own pull requests: the one it tracks, and each its page lists that no other unfinished task
// tracks (trackedElsewhere), but none another one made (madeElsewhere). A page lists every PR that names the task, and a PR may name two or
// more tasks, so a PR another task tracks is that task's, and a wait on it a prerequisite (PR 1823 G2 L4). While its
// own lane is on another than the one it tracks, that one stands for it (onOwnLane).
function ownPrs(child, facts) {
  const others = trackedElsewhere(child, facts), made = madeElsewhere(child, facts);
  const listed = (Array.isArray(child?.prs) ? child.prs.map(entry => entry?.number) : []).filter(number => !others(number));
  return new Set([onOwnLane(child, facts)?.pr?.number, ...listed].filter(number => Number.isSafeInteger(number) && !made(number)));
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

// What the checks at the open pull request's head ask for before anything else (`fact`, programme-open-prs.cjs openPrFact): a fix
// once one failed, or a wait while they run; null for any other.
function checkStep(pr, { checks }) {
  if (checks === 'RED') return { text: `Fix due: PR #${pr.number} (its checks failed)`, brief: `${FIX_DUE}, checks failed`, chore: null, land: true, alone: true };
  return checks === 'RUNNING' ? { text: `Checks running: PR #${pr.number}`, brief: 'checks running', chore: null } : null;
}

// Whether a review passed the task's tracked pull request: `head` at its head, `earlier` at an older one while the gate that
// accepted that review is still the newest, so only a landing pushed since (main merged in, a version), or null. A verdict on
// another pull request of the task says nothing of this one.
function reviewPassed(child) {
  const { pr, gate, review } = child;
  const verdicts = review?.verdicts || [], last = verdicts.at(-1);
  if (!isOpen(pr)) return null;
  const said = verdictAt(child, pr);
  if (said === 'PASSED') return review.state === 'PASSED' || (last.head !== pr.head && review.state === last.verdict) ? 'head' : null;
  const { headPr, prs } = taskPrHeads(child);
  return said === null && review?.state === 'PASSED' && last?.verdict === 'PASSED' && gate?.role === 'G2' && gate.state === 'RETIRED'
    && (headPr.get(last.head) ?? (prs.size === 1 ? pr.number : null)) === pr.number ? 'earlier' : null;
}
const fixOwed = (pr, facts) => Boolean(facts?.fixOwed?.has(`${pr.number}:${pr.head}`));

// The task's own open pull requests that are finished and reviewed, so only their landing is left (reviewPassed, no fix owed),
// ascending: [{ pr, text, brief, land, alone, aboard, tap, since, head, draft }], `text` and `brief` the step (prStep), `alone` true for one that cannot join a merge train as it stands, `aboard` the number of the train it is in, `why` what keeps that train from landing, `tap` for one that waits only for the owner's OK, itself or its train, `since` when a landing of its own that began last moved, else null, and `land` true for one the controller can land now, one whose train stopped too, never one whose train still moves or that waits for the owner's
// OK or for rows, or has its checks running, and one whose own gate asks the owner something is not listed. `jobs` are the task's: each pull request is read by the job that holds it.
function landing(child, facts, jobs) {
  const listed = [child?.pr, ...(child?.prs || [])].filter(isOpen).map(pr => pr.number), own = ownPrs(child, facts);
  return [...new Set(listed)].filter(number => own.has(number)).sort((a, b) => a - b).map(number => onPr(jobs.forPr(number), number))
    .filter(view => view.pr && reviewPassed(view) && !fixOwed(view.pr, facts) && !(view.gate?.state === 'WAITING_OWNER' && view.gate.role !== 'G0')).map(view => { const { text, brief, land = false, alone = false, aboard = null, why = null, tap = false } = prStep(view, facts); return { pr: view.pr.number, text, brief, land, alone, aboard, why, tap, since: landingSince(view, facts), head: view.pr.head, draft: openPrFact(view, view.pr.number, facts.now).draft === true }; });
}

// When a landing that began on a finished pull request last moved, or null: its last push after the review, or while it ran, and, where
// that needed a second review (secondPass), the time this one was taken in. Null too for one turned back to a draft, which was set
// aside, and for another account's. The failure it prevents: a landing lost its lane between its second PASS and its merge.
function landingSince(view, facts) {
  const { pushed, draft, missing } = openPrFact(view, view.pr.number, facts.now), again = secondPass(view);
  if (draft || missing === 'account' || (reviewPassed(view) !== 'earlier' && !again)) return null;
  return [pushed, again].filter(Boolean).sort().at(-1) ?? null;
}
// When the review that passed the tracked pull request at its head was taken in, where an older head of the same one passed before, also
// one its builder repaired since, as that is part of its landing; else null.
function secondPass(view) {
  const { pr, gate, review } = view, last = (gate?.returns || []).at(-1), { headPr } = taskPrHeads(view);
  if (last?.at_head !== pr.head || verdictAt(view, pr) !== 'PASSED' || !(review?.verdicts || []).some(({ head, verdict }) => verdict === 'PASSED' && head !== pr.head && headPr.get(head) === pr.number)) return null;
  return (view.private?.gate_history || []).findLast(entry => entry.return_id === last.return_id && entry.at)?.at ?? null;
}

// The next step on the task's open tracked pull request once a review passed it (reviewPassed), or null: a fix due (lane work); the
// train it is in; rows due or a review held (the findings chore); its failed or running checks (checkStep); a clash with main, or the
// owner's OK where nothing is left to do before it, both also of a draft, as neither joins a train; what its landing does first, as it is a
// draft, is behind main or lacks what the finder asks of it (`missing`); or the merge, said as due only where all of that was read and nothing holds it. `brief` is what the page's row says of it (programme-lane-cycles.cjs laneWords): the step, and in
// a few words what it is stuck on. `land` marks a step the controller can take now to land it: also of a train that stopped, with
// neither its checks at work nor a push for HAND_OVER_MS, and no wait for the owner.
function prStep(child, facts) {
  const pr = child.pr || {}, passed = reviewPassed(child);
  if (!passed) return null;
  if (fixOwed(pr, facts)) return { text: `Fix due: PR #${pr.number} (its G2 PASS lists fixes)`, brief: FIX_DUE, chore: null };
  const fact = openPrFact(child, pr.number, facts.now), { train } = fact;
  const last = fact.stale ? ', as last read' : '';
  if (train) {
    // One that waited for the owner holds no lane, so what keeps it from landing is offered to one at once.
    const why = train.why ?? (train.checks === 'RED' ? 'its checks failed' : null), asks = train.owner === true, tap = asks && !why;
    const land = !tap && !checksMove({ ...train, stale: fact.stale }, facts.now) && ((asks && train.sure) || facts.now - Date.parse(train.pushed ?? '') >= HAND_OVER_MS);
    return { text: `In train PR #${train.pr}: PR #${pr.number}${tap ? ` (the train ${OWNER_OK})` : why ? ` (${why})` : ''}`, brief: `in train PR #${train.pr}${tap ? `, which ${OWNER_OK}` : why ? `: ${why}` : land ? ', which stopped' : ''}${last}`, chore: null, aboard: train.pr, why, tap, land, alone: true };
  }
  if (fact.missing === 'account') return { text: `Not ours to land: PR #${pr.number} (another account's)`, brief: "another account's, so it is not ours to land", chore: null };
  const held = facts.reviewHeld?.get(`${pr.number}:${pr.head}`);
  const checks = checkStep(pr, fact);
  const stuck = why => (checks ? `${checks.brief}, ${why}` : `stuck: ${why}`);
  if (held?.state === 'rows') return { text: `Rows due: PR #${pr.number} (its round-${held.round} G2 findings ${rowsDue(held)}; no fix round)`, brief: stuck(held.unrowed.some(id => !(held.unticked || []).includes(id)) ? 'missing row' : 'row to tick'), chore: 'findings' };
  if (held) return { text: `Review held: PR #${pr.number} (${held.state === 'unread' ? 'a task page for its G2 findings was not read' : 'its G2 verdict cannot land: the reviewer posts it again'})`, brief: stuck(held.state === 'unread' ? 'review not read' : 'review to post again'), chore: 'findings' };
  if (checks) return checks;
  // A review of an older head that no longer stands at this one, or nobody could tell.
  const again = passed === 'earlier' && fact.carried === false, unsure = passed === 'earlier' && fact.carried === null;
  const tap = onlyOwner(fact) && !again && !unsure && !['NOT_STARTED', 'UNREAD'].includes(fact.checks);
  if (facts.verdictsUnread || facts.unjudged?.has(`${pr.number}:${pr.head}`)) return { text: `Merge or fix due: PR #${pr.number} (its G2 verdict could not be read this time)`, brief: 'merge or fix due, review not read', chore: 'merge', tap };
  const land = (words, brief = words) => ({ text: `${words[0].toUpperCase()}${words.slice(1)}: PR #${pr.number}`, brief, chore: 'merge', land: true, alone: Boolean(fact.conflict || fact.owner || fact.missing || fact.alone || again || !fact.known || fact.owner == null) });
  const draft = fact.draft ? ', still a draft' : '';
  if (fact.conflict) return land(`conflicts with main${draft}`);
  if (tap) return { text: `Waits for the owner's OK: PR #${pr.number}${draft}`, brief: `${OWNER_OK}${draft}${last}`, chore: null, tap: true };
  if (fact.draft) return land('review passed, still a draft', 'draft');
  if (fact.behind) return land('behind main');
  if (again) return land('needs a second review');
  if (fact.missing) return land(MISSING[fact.missing] ?? MISSING.other);
  if (fact.checks === 'NOT_STARTED') return land('review passed, checks not started');
  if (!fact.known || fact.owner === undefined) return land('review passed, landing not checked yet');
  if (fact.checks === 'UNREAD') return land('review passed, checks not known');
  if (fact.conflict === null || fact.owner === null) return land('review passed, not known whether it can merge');
  return passed === 'earlier' && !fact.carried ? land('reviewed before its last push') : land(MERGE_DUE);
}

// The document read for its open pull request `number`.
const onPr = (task, number) => (task.pr?.number === number ? task : withPr(task, number));

// What the open pull request `number` of a task or of one of its jobs (`task`) waits for, with no session at work on it: its
// step after a review passed it (prStep), a fix once its G2 failed at its head (`failed`), its failed or running checks (checkStep),
// else what it stands at (`none`: no step of it is known; `held` when it must do that before a review): { text, brief }.
function openStep(task, facts, number) {
  const child = onPr(task, number);
  const pr = child.pr?.number === number ? child.pr : {};
  const step = pr.number ? prStep(child, facts) : null;
  if (step) return step;
  if (pr.number && child.review?.state === 'NOT_PASSED' && verdictAt(child, pr) === 'NOT_PASSED') return { text: `Fix due: PR #${number} (its G2 did not pass)`, brief: FIX_DUE, failed: true };
  const fact = pr.number ? openPrFact(child, number, facts?.now) : { known: false };
  const words = !fact.known ? UNKNOWN_STEP : fact.draft ? 'draft' : fact.conflict ? 'conflicts with main' : { NOT_STARTED: 'checks not started', UNREAD: 'checks not known' }[fact.checks] ?? REVIEW_DUE;
  return (pr.number && checkStep(pr, fact)) || { text: `PR #${number} open: ${words}`, brief: words, none: true, held: ![UNKNOWN_STEP, REVIEW_DUE].includes(words) };
}
// What the landing read says a finished pull request lacks to go with the others now (programme-state.cjs boardingOf `missing`).
const MISSING = Object.freeze({ failed: 'its review failed since', uat: 'its body has no valid `UAT:` line', agent: 'its body has no `Agent UAT: PASSED` line for its owner test', route: 'a route stamp of its build or its review is missing or off its pin', version: 'brings its own version number, so it lands alone', ejected: 'thrown out of its train, so it needs a new commit or that train to end', other: 'cannot land with others now' });
const OWNER_OK = "waits for the owner's OK";
const FIX_DUE = 'G1 fix due';
const UNKNOWN_STEP = 'checks or review', REVIEW_DUE = 'waits for its review';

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
  const others = trackedElsewhere(child, facts), made = madeElsewhere(child, facts);
  const passed = passedPrs(child, jobs);
  const open = [...new Set([child.pr, ...(child.prs || [])].filter(pr => isOpen(pr) && !made(pr.number) && (pr.number === child.pr?.number || !others(pr.number))).map(pr => pr.number))];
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

module.exports = Object.freeze({ onePerNumber, onOwnLane, ownPrs, ownPrWait, ownOpenPr, openStep, landing, idlePrs, passedPrs, prStep, mergeNote });
