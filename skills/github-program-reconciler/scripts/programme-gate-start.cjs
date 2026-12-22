'use strict';

// What refuses a gate's start, each refusal naming the command that works instead (#1030 row 113):
// - refuseAssign: what the task's own gate refuses (programme-state.cjs assignGate).
// - The start check (programme.cjs refuseStart, INT-TK421-1673), three layers in order:
//   1. The lane cap (programme.cjs laneCapRefusal) holds every new plan or build and always comes first: the
//      start must not take the pull request cycles running now (programme-state.cjs lanesInUse: one lane each,
//      whichever task it is on, INT-TK1808-9) past this computer's lane cap (toolkit-controller-settings.cjs
//      liveLanes, 9 by default and where no settings are kept). Nothing running is ever stopped. A start inside a
//      running cycle (a review, a fix round, a successor, a repeated order) adds no lane and passes. The later
//      layers never get around it, and never free or add a lane.
//   2. refuseOutOfOrder: the queue order, for a new plan or build.
//   3. refuseNewBuild: the open-PR cap and ready pull requests, for G1 builds; fix rounds with --for-pr and
//      successors of a live G1 pass it.
// Nothing is written here: the document and the live reads are passed in, and a refusal is thrown. The scripts
// that start gates require this one, so it requires none of them back.

const { ProgrammeError } = require('./resolve-executable.cjs');
const { setArgs } = require('./programme-queue-numbers.cjs');

// The two commands that start a gate, as the refusals print them.
const sliceArg = slice => (slice === null ? '' : ` --slice ${slice}`);
const assignCommand = ({ issue, role, assignment, supersede = false, forPr = null, slice = null }) => `assign --issue ${issue}${sliceArg(slice)} --role ${role} --assignment ${assignment}${supersede ? ' --supersede --reason <why>' : ''}${forPr === null ? '' : ` --for-pr ${forPr}`}`;
const reopenCommand = ({ issue, role, assignment, slice = null }) => `reopen --issue ${issue}${sliceArg(slice)} --role ${role} --assignment ${assignment} --reason <why>`;

// Refuses an assignment the task's gate cannot take now. `live` says whether the gate holds a live assignment, and
// `slice` is the job it is for (--slice; null for the task's own): `child` is then the document as that job sees it.
// A G2 never takes over a live G1 that has not returned (ASSIGNED or ACTIVE, no unconsumed return of its own):
// its READY could then no longer be recorded (only the live assignment returns), so REVIEW_DUE could never name
// it. A reviewer parked with its builder (INT-TK421-1452) is launched early but assigned at its go-ahead, after
// the READY return is recorded; to review without one, the builder is interrupted first.
function refuseAssign(child, { assignment, role, supersede, forPr, slice = null, live }) {
  const { issue, gate } = child;
  // An accepted gate's own role again is a correction: the refusal names the reopen that starts it, with this same id.
  const accepted = gate.state === 'RETIRED' && gate.role === role;
  const reopen = `The ${role} gate of #${issue} was accepted. Controller: reopen it instead of assigning it again (${reopenCommand({ issue, role, assignment, slice })}${role === 'G1' ? `, with --for-pr ${forPr ?? '<n>'} for a fix round on its open PR` : ''}).`;
  if (!supersede) {
    if (live) throw new ProgrammeError('ASSIGNMENT_LIVE', `#${issue} has a live ${gate.role} assignment ${gate.assignment?.id || '(none recorded)'} (${gate.state})${slice === null ? '' : ` on slice ${slice}`}. Controller: interrupt it first, or assign with --supersede --reason. For a separate piece of work beside it, with its own pull request or review, give the new assignment a ${slice === null ? '' : 'different '}slice name of its own (--slice <name>); the live one then goes on untouched.`);
    if (accepted) throw new ProgrammeError('GATE_STATE', reopen);
    return;
  }
  if (!live) throw new ProgrammeError('GATE_STATE', `--supersede replaces a live assignment, and #${issue} has none (${gate.state || 'no gate'}). ${accepted ? reopen : `Controller: assign it without --supersede and --reason (${assignCommand({ issue, role, assignment, forPr, slice })}).`}`);
  const submitted = gate.returns.some(entry => entry.assignment === gate.assignment?.id && !entry.consumed);
  if (role !== 'G2' || gate.role !== 'G1' || !['ASSIGNED', 'ACTIVE'].includes(gate.state) || submitted) return;
  const builder = gate.assignment?.id || '(none recorded)';
  // A return consumed as REOPEN is spent: its ID never counts again, so the same head needs a second return.
  const spent = gate.returns.filter(entry => entry.assignment === gate.assignment?.id && entry.verdict === 'REOPEN').at(-1);
  throw new ProgrammeError('READY_NOT_RECORDED', `#${issue}'s builder ${builder} has not returned READY (${gate.state}), so its review is not assigned yet.${spent ? ` Its return ${spent.return_id} was sent back (REOPEN) and no longer counts: the same head needs a second return, under a new ID.` : ''} Controller: record its READY return first (return --record ${spent ? '<new id>' : '<id>'} --issue ${issue} --assignment ${builder} --at-head ${spent?.at_head || '<sha>'}), then assign the G2; a reviewer parked with its builder is launched early but assigned at its go-ahead. To review without a return, interrupt the builder first (interrupt --issue ${issue}${sliceArg(slice)} --reason <why>).`);
}

// Layer 2 of the start check. A ready PR holds its own task's next build, and at the open-PR cap new builds
// wait (INT-TK421-1643, INT-TK1467-1, landing-route.cjs buildRefusal): a new G1 build (assign, or reopening an
// accepted gate into a G1) is refused while a ready pull request of that same task waits to land (LAND_FIRST)
// or while the open task work is at the cap (OPEN_PR_CAP), naming the count and what to land; a ready PR of
// another task holds nothing here. Nothing is written, and there is no
// override. Never held by this layer (the lane cap still holds them): a G0 or G2, a fix round, main merge
// or CI fix on the task's open pull request (`--for-pr <n>`, checked live by BuildCapReader fixRoundPr), and a successor that supersedes a G1 still being built
// (SUCCESSOR_STATES: ASSIGNED or ACTIVE, a lost builder session) on the same open task, since it replaces a
// build already counted. `again` is this start as a command without --for-pr, which a G0 or G2 is refused with. A G1 that returned (SUBMITTED) or waits on the owner (WAITING_OWNER) is no build
// to replace: a new G1 over it is held like any other, or goes as a fix round with --for-pr. A read that
// fails refuses the build (READ_FAILED); a G0 or G2 reads nothing. `fixRoundPr(number)` and `buildRefusal()`
// make those live reads (programme.cjs refuseStart passes them in).
const SUCCESSOR_STATES = Object.freeze(['ASSIGNED', 'ACTIVE']);
function refuseNewBuild({ role, forPr = null, successor = false, again }, { fixRoundPr, buildRefusal }) {
  if (role !== 'G1') {
    if (forPr !== null) throw new ProgrammeError('USAGE', `--for-pr goes with a G1 fix round; a ${role} starts without it: ${again}.${role === 'G2' ? ' Its review is of the pull request the task already tracks.' : ''} Nothing was written.`);
    return;
  }
  if (successor && forPr === null) return;
  let refusal = null;
  try {
    if (forPr !== null) {
      fixRoundPr(forPr);
      return;
    }
    refusal = buildRefusal();
  } catch (error) {
    if (!error.code || error.code === 'USAGE') throw error;
    throw new ProgrammeError('READ_FAILED', `G1 build not assigned: the live read of the open PRs and task states did not finish (${error.code}), so the open-PR cap and the ready PRs could not be checked. Nothing was written; run it again.`);
  }
  if (refusal) throw new ProgrammeError(refusal.code, refusal.message);
}

// The owner's decision record a start ahead of the queue names (--queue-skip): INT-<tag>-<number>,
// nothing else. Default-deny: any other text, spacing or character is refused. parseArgs checks it with `needs`.
const QUEUE_SKIP = /^INT-[A-Z][A-Z0-9]{0,19}-[1-9][0-9]{0,6}$/;
function checkQueueSkip(command, args, needs) {
  needs(command === 'assign' || (command === 'reopen' && args.assignment), '--queue-skip goes with assign, or reopen with --assignment: it names the owner\'s decision record that let a new plan or build start ahead of the queue.');
  needs(typeof args['queue-skip'] === 'string' && QUEUE_SKIP.test(args['queue-skip']), '--queue-skip takes the owner\'s decision record ID that ordered the start out of queue order, as INT-<tag>-<number>, and nothing else.');
}

// The queue order check (owner, 21 Dec 2026, INT-TK1808-9, -10; #1808 row 198): lanes fill the lowest queue number
// first, so a new plan or build (`newWork`: a G0, or a G1 with no --for-pr that succeeds or replaces no gate of its own role still ASSIGNED or ACTIVE) is
// refused (QUEUE_ORDER) while a task ahead of it in the queue can start with nothing at work on it. A review, a fix
// round, a successor or a repeated order never is, and a task ahead with live work never refuses: its next slice is
// the controller's judgement. `aheadOf()` reads { ahead: { issue, number } | null, own } (programme.cjs, from
// state.queueAhead), only for new work. `queueSkip` (an owner's decision record ID that ordered this start ahead)
// lets it pass: it returns that ID, which the start keeps in its gate session entry, or null when nothing was ahead. A task
// with no queue number is also told how to get one (number --set), as every numbered task comes before it.
// The failure it prevents: on 21 Dec 2026 the controller started work out of queue order by hand.
function refuseOutOfOrder({ issue, role, newWork, queueSkip, again }, aheadOf) {
  if (!newWork) return null;
  const { ahead, own } = aheadOf();
  if (!ahead) return null;
  if (queueSkip) return queueSkip;
  throw new ProgrammeError('QUEUE_ORDER', `${role} not assigned on #${issue} (${own === null ? 'no queue number' : `queue ${own}`}): lanes fill the lowest queue number first, and #${ahead.issue} (queue ${ahead.number}) comes before it and can start with nothing at work on it. Start #${ahead.issue} instead${own === null ? `, or give #${issue} its place in the queue first (${setArgs({ missing: [issue], shared: [] })})` : ''}; if it cannot start, record a readable blocker on it (update --issue ${ahead.issue} --patch with its blockers) or put it on hold; where the owner ordered this start ahead of it, run ${again} --queue-skip <the owner's decision record ID, INT-...>. Nothing was written.`);
}

// The gate session entry of a start that passed a task ahead by --queue-skip keeps the record ID as its reason (an
// optional field every Toolkit reader takes), so the gate log says why it went ahead of the queue.
function noteQueueSkip(doc, assignment, queueSkip) {
  if (!queueSkip || !doc) return doc;
  const sessions = doc.private?.gate_sessions;
  if (!Array.isArray(sessions) || !sessions.some(entry => entry.assignment === assignment)) return doc;
  return { ...doc, private: { ...doc.private, gate_sessions: sessions.map(entry => (entry.assignment === assignment ? { ...entry, reason: `started ahead of the queue: ${queueSkip}` } : entry)) } };
}

// The lane count of a start that would run past the cap `live`, or null when it may start: { docs, board, cycles, unread }.
// `next` turns task `issue`'s document into the one the start would write, `count(docs)` gives { board, cycles } and
// `liveDocs(docs, cycles)` the documents with each cycle's pull request read live. That read comes before any refusal,
// so one merged or closed since the last pass holds no lane (#1808 row 238); where it fails, the last pass's count
// stands and `unread` says so.
function pastLaneCap({ docs, issue, next, live, count, liveDocs }) {
  const over = map => {
    let after;
    // A start its own write would refuse is left to that write, which names the real reason.
    try { after = next(map.get(issue) || null); } catch (error) { if (error.code) return null; throw error; }
    if (!after) return null;
    const now = count(map);
    const total = count(new Map(map).set(issue, after)).cycles.length;
    return total <= now.cycles.length || total <= live ? null : { docs: map, ...now, unread: '' };
  };
  const full = over(docs);
  if (!full) return null;
  try { return over(liveDocs(docs, full.cycles)); } catch (error) {
    if (!error.code) throw error;
    return { ...full, unread: ` Whether one of them merged or closed since the last pass could not be read (${error.code}), so run it again if one did.` };
  }
}

// Where the next free lane goes, as the LANE_CAP refusal says it: `row` is state.lanePickRow, the lowest queue
// number that can start, by its number alone (INT-TK1808-10), or null.
function nextLaneText(row) {
  if (!row) return '';
  return ` When a lane frees, it goes to ${row.more ? `another conflict-free slice of #${row.outcome.issue} beside its running one, if it has one` : `#${row.outcome.issue}`} (queue ${row.number}).`;
}

module.exports = Object.freeze({ SUCCESSOR_STATES, assignCommand, reopenCommand, refuseAssign, refuseNewBuild, checkQueueSkip, refuseOutOfOrder, noteQueueSkip, pastLaneCap, nextLaneText });
