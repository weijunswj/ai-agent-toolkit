'use strict';

// A lane's home task and its borrowed task (#1808, INT-TK421-1707, -1708, -1710). A started task stays its
// lane's home until every row is done, through a real BLOCKED too: it stops being a home only once its rows
// are all done, it finishes, it is put on hold, or it is set back to planned with no open pull request
// (programme-state.cjs laneHome). A home is read off the task, so every started task already is one.
//
// While its home is truly blocked (a readable prerequisite on another task or pull request, never a slot,
// lane, CI, review, landing or owner wait) the home lends its lane: under a lane cap, a start that only fits
// because of that lent lane borrows it, and the start records `private.lane_borrow` = { home, at } on the
// task it starts. That record is the one stored fact here; the controller's `assign` and `reopen` write it
// (programme.cjs refuseStart), never the sweep or `update --patch` (applyPatch refuses it).
//
//   home lent (blocked, a borrower named)  -> BLOCKED, `lane lent to #<borrower>`; holds no lane
//   borrower while its home stays lent      -> holds the lent lane like any held task, even while it is
//                                              blocked itself (a borrowed lane is never lent on)
//   home unblocks                           -> held again: the lane goes back to it once the borrowed gate
//                                              ends (a running gate is never stopped)
//   borrower once its home is not lent      -> holds no lane: it waits for a free one, which goes by queue
//                                              number like every other (`Lane went back to #<home>`, or `Home task #<home> finished`, `retired`,
//                                              `put on hold`, `set back to planned` or `has every row
//                                              done`)
//   borrower's next start                   -> on a free lane: the record is removed and the task is a home;
//                                              still only fits on a lent lane: it borrows that one
//
// A home waiting only on CI, a review, a landing or the owner is not lent, so it lends nothing and a start
// past the cap is still refused (LANE_CAP). With room under the cap nothing is borrowed: every start has a lane.
// The lane cap counts the tasks that hold a lane (programme-state.cjs lanesInUse, INT-TK1808-4), busy or idle: a
// home that is not lent and a borrower whose home stays lent each hold one, and a task with a gate at work always
// does.
// Pure functions only: the documents and board facts are passed in.

const BORROW = /^[1-9][0-9]{0,8}$/;

// The home a task's borrow record names, or null when it has none (or one that does not read).
function borrowHome(child) {
  const borrow = child?.private?.lane_borrow;
  return borrow && typeof borrow === 'object' && BORROW.test(String(borrow.home)) ? Number(borrow.home) : null;
}

// The problems with a stored borrow record (validateChild): an object of exactly `home` (another task's
// issue number) and `at` (a UTC time).
function borrowProblems(borrow, issue) {
  if (!borrow || typeof borrow !== 'object' || Array.isArray(borrow)) return ['private.lane_borrow must be an object with home and at'];
  const problems = [];
  const keys = Object.keys(borrow).sort().join(',');
  if (keys !== 'at,home') problems.push('private.lane_borrow must hold exactly home and at');
  if (!Number.isSafeInteger(borrow.home) || !BORROW.test(String(borrow.home)) || borrow.home === issue) problems.push('private.lane_borrow.home must be another task\'s issue number');
  if (typeof borrow.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(borrow.at) || !Number.isFinite(Date.parse(borrow.at))) problems.push('private.lane_borrow.at must be a UTC date and time');
  return problems;
}

// The lane facts of one board read: `homes`, every lane's home (isHome); `lent`, the homes lending their
// lane now (truly blocked: `blocked`); `borrowers`, each task with rows left and a borrow record (isActive)
// -> the home it names; `lentTo`, each lent home -> the lowest borrower naming it; `ended`, each home a
// borrower names that holds no lane any more -> why, in words: 'finished', 'retired', 'put on hold', 'set back
// to planned' or 'has every row done' (`ended(outcome)`). `outcomes` are the catalogue, `docs` maps issue ->
// document. A record on a task with no rows left names no lane.
function laneFacts({ outcomes, docs, isHome, isActive, blocked, ended = () => null }) {
  const homes = new Set(outcomes.filter(isHome).map(outcome => outcome.issue));
  const lent = new Set(outcomes.filter(outcome => homes.has(outcome.issue) && blocked(outcome)).map(outcome => outcome.issue));
  const borrowers = new Map(outcomes.filter(outcome => isActive(outcome) && borrowHome(docs.get(outcome.issue)) !== null)
    .map(outcome => [outcome.issue, borrowHome(docs.get(outcome.issue))]).sort((a, b) => a[0] - b[0]));
  const lentTo = new Map();
  for (const [borrower, home] of borrowers) if (lent.has(home) && !lentTo.has(home)) lentTo.set(home, borrower);
  const named = new Set(borrowers.values());
  const endedHomes = new Map(outcomes.filter(outcome => named.has(outcome.issue) && ended(outcome)).map(outcome => [outcome.issue, ended(outcome)]));
  return { homes, lent, borrowers, lentTo, ended: endedHomes };
}

// Whether the task holds a lane it borrowed: its home is still lent. It holds it even while it is blocked
// itself, since a borrowed lane is never lent on.
function holdsBorrowed(issue, lanes) {
  const home = lanes?.borrowers?.get(issue);
  return home !== undefined && lanes.lent.has(home);
}

// The home a borrower's lane went back to (its home is no longer lent), or null: a task borrowing a lane
// whose home is still lent, or one with no borrow record.
function wentBack(issue, lanes) {
  const home = lanes?.borrowers?.get(issue);
  return home === undefined || lanes.lent.has(home) ? null : home;
}

// The homes a lent lane goes back to, lowest issue first: each has a borrower on record and is not lent any more.
// A free lane is theirs before any other task's (programme-queue-numbers.cjs startPicks).
function returning(lanes) {
  return [...new Set(lanes?.borrowers?.values() || [])].filter(home => lanes.homes.has(home) && !lanes.lent.has(home)).sort((a, b) => a - b);
}

// What happened to a borrower's lane once its home is no longer lent (wentBack), in words: it went back to
// the home, or the home finished, retired, was put on hold, was set back to planned or has every row done (the
// lane is simply free).
// Null when the lane did not go back.
function backText(issue, lanes) {
  const home = wentBack(issue, lanes);
  if (home === null) return null;
  const ended = lanes.ended?.get(home);
  return ended ? `home task #${home} ${ended}` : `lane went back to #${home}`;
}

// What a gate start does to the task's borrow record, or null for no change: `{ home }` to borrow that lent
// home's lane, or `{ clear: true }` to remove a record whose home is no longer lent. `cap` is the lane cap
// (a count, 1 to 9); `before` and `after` the lanes in use without and with the start;
// `issue` the task started; `lanes` the lane facts before it; `recorded` whether its document holds a
// record. A start on a lane's own home never borrows: its lane is its own, lent or not.
function startDecision({ cap, before, after, issue, lanes, recorded }) {
  const home = lanes.borrowers.get(issue);
  if ((home !== undefined && lanes.lent.has(home)) || after <= before || lanes.homes.has(issue)) return null;
  const spare = [...lanes.lent].filter(number => !lanes.lentTo.has(number)).sort((a, b) => a - b);
  if (Number.isSafeInteger(cap) && after > cap - spare.length && spare.length) return { home: spare[0] };
  return recorded ? { clear: true } : null;
}

// The task's document with the decision applied (startDecision): the record set at `now`, or removed.
function applyStart(doc, decision, now) {
  if (!doc || !decision) return doc;
  const { lane_borrow: old, ...rest } = doc.private || {};
  if (decision.clear) return old === undefined ? doc : { ...doc, private: rest };
  return { ...doc, private: { ...rest, lane_borrow: { home: decision.home, at: new Date(Date.parse(now)).toISOString() } } };
}

module.exports = Object.freeze({ borrowHome, borrowProblems, laneFacts, holdsBorrowed, wentBack, returning, backText, startDecision, applyStart });
