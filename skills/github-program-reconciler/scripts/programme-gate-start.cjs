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

// Why each task ahead can take no more lanes (--queue-full "<task>=<why>; <task>=<why>"): a Map of task number to its few
// words, or null for text that does not read. Default-deny: each task once, 3 or more plain characters of letters, digits,
// spaces and . , : # ( ) / _ ' + - (so the "<why>" a refusal prints is no answer, and the text is safe in any shell's
// quotes), and all of them within what a gate session entry's reason holds (every Toolkit reader takes 500 characters),
// so nine tasks ahead still fit one answer each of the lengths the refusal suggests (PR 2294 G2 L2).
const FULL = 'queue ahead can take no more lanes: ';
const SKIPPED = 'started ahead of the queue: ';
const ANSWER_LIMIT = 500;
const fullText = answers => FULL + [...answers].map(([issue, why]) => `#${issue} ${why}`).join('; ');
// The most characters --queue-full may hold for `count` tasks: fullText adds FULL, and one more for each task.
const answerRoom = count => ANSWER_LIMIT - FULL.length - count;
function readQueueFull(text) {
  const parts = String(text).split(';').map(part => /^\s*#?([1-9][0-9]{0,8})=([\p{L}\p{N}][\p{L}\p{N} .,:#()/_'+-]{2,})$/u.exec(part));
  if (parts.includes(null)) return null;
  const answers = new Map(parts.map(([, issue, why]) => [Number(issue), why.trim()]));
  return answers.size === parts.length && fullText(answers).length <= ANSWER_LIMIT ? answers : null;
}
function checkQueueFull(command, args, needs, secretShapes) {
  needs(command === 'assign' || (command === 'reopen' && args.assignment), '--queue-full goes with assign, or reopen with --assignment: it says why each task ahead in the queue can take no more lanes.');
  needs(args['queue-skip'] === undefined, '--queue-full and --queue-skip are not given together: an owner\'s decision record passes the whole queue by itself.');
  needs(readQueueFull(args['queue-full']) !== null && !secretShapes.some(([, pattern]) => pattern.test(args['queue-full'])),
    `--queue-full takes "<task>=<why>; <task>=<why>": each task once, a few plain words each (letters, digits, spaces and . , : # ( ) / _ ' + -), at most ${answerRoom(String(args['queue-full']).split(';').length)} characters in all for that many tasks.`);
}

// The queue order check (owner, INT-TK1808-9, -10, -21; #1808 rows 198 and 244): lanes fill the lowest queue number first,
// as many as it can take, then the next. So a new plan or build (`newWork`: a G0, or a G1 with no --for-pr that succeeds
// or replaces no gate of its own role still ASSIGNED or ACTIVE) is refused (QUEUE_ORDER) while a task ahead of it can take
// a lane, unless `queueFull` (--queue-full) says of each such task why it can take no more: only the controller knows which
// builds a task still has, so it is asked, and nothing lists them. `aheadOf()` reads { ahead: [{ issue, number, working }],
// own } (programme.cjs, from state.tasksAhead), only for new work. One refusal names every task at once with the command to
// run again. A review, a fix round, a successor, a repeated order and urgent work (queue 0) are never asked, and
// `queueSkip` (an owner's decision record ID that ordered this start ahead) passes. Returns the answer the start keeps in
// its gate session entry, or null when nothing was ahead. A task with no queue number is also told how to get one (number
// --set), as every numbered task comes before it. The failures it prevents: on 21 Dec 2026 the controller started work out
// of queue order by hand, and on 22 Dec it gave queue 2 one lane and moved on, though that task had two more builds.
function refuseOutOfOrder({ issue, role, newWork, queueSkip, queueFull = null, again }, aheadOf) {
  if (!newWork) return null;
  const { ahead, own } = aheadOf();
  if (!ahead.length || own === 0) return null;
  if (queueSkip) return `${SKIPPED}${queueSkip}`;
  const answers = queueFull === null ? new Map() : readQueueFull(queueFull);
  if (ahead.every(task => answers.has(task.issue))) return fullText(ahead.map(task => [task.issue, answers.get(task.issue)]));
  const room = answerRoom(ahead.length);
  const each = Math.floor((room - ahead.map(task => `${task.issue}=; `).join('').length) / ahead.length);
  const tasks = ahead.map(task => `#${task.issue} (queue ${task.number}${task.working ? ', at work' : ''})`).join(', ');
  throw new ProgrammeError('QUEUE_ORDER', `${role} not assigned on #${issue} (${own === null ? 'no queue number' : `queue ${own}`}): ${tasks} ${ahead.length === 1 ? 'comes' : 'come'} first with open rows, not blocked, on hold or waiting on the owner. Lanes fill the lowest queue number first, as many as it can take, then the next. Start the next plan or build of the first one that can take a lane instead${own === null ? `, or give #${issue} its place in the queue first (${setArgs({ missing: [issue], shared: [] })})` : ''}. Where ${ahead.length === 1 ? 'it' : 'each'} can take no more lanes now, say why in a few words (rows need files of a running build; rows wait on something; its pull request waits to land), at most ${room} characters in all, about ${each} a task, and run ${again} --queue-full "${ahead.map(task => `${task.issue}=${answers.get(task.issue) ?? '<why>'}`).join('; ')}". Where the owner ordered this start ahead, run ${again} --queue-skip <the owner's decision record ID, INT-...>. Nothing was written.`);
}

// The gate session entry of a start keeps its answer to the queue (refuseOutOfOrder) as its reason (an optional field
// every Toolkit reader takes), so the gate log and `show --queue` say why it went past the tasks ahead.
function noteQueueAnswer(doc, assignment, answer) {
  if (!answer || !doc) return doc;
  const sessions = doc.private?.gate_sessions;
  if (!Array.isArray(sessions) || !sessions.some(entry => entry.assignment === assignment)) return doc;
  return { ...doc, private: { ...doc.private, gate_sessions: sessions.map(entry => (entry.assignment === assignment ? { ...entry, reason: answer } : entry)) } };
}
const queueAnswer = reason => (typeof reason === 'string' && [FULL, SKIPPED].some(start => reason.startsWith(start)) ? reason : null);
// The reason of an entry whose chat is replaced (gate-session --replace): the new reason whole, after its queue answer, which
// is cut with "..." where both pass `limit` (and dropped where too little of it would fit to say anything).
const REPLACED = '; session replaced: ';
function replacedReason(kept, reason, limit) {
  const answer = queueAnswer(kept)?.split(REPLACED)[0];
  const room = limit - REPLACED.length - reason.length;
  if (!answer || room < 2 * FULL.length) return reason;
  return `${answer.length <= room ? answer : `${answer.slice(0, room - 3)}...`}${REPLACED}${reason}`;
}
// The starts still open that went past tasks ahead, by issue: [{ issue, assignment, answer }].
function queueAnswers(docs) {
  return [...docs].flatMap(([issue, doc]) => (doc?.private?.gate_sessions || []).filter(entry => !entry.closed_at && queueAnswer(entry.reason))
    .map(entry => ({ issue, assignment: entry.assignment, answer: entry.reason }))).sort((a, b) => a.issue - b.issue);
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

module.exports = Object.freeze({ SUCCESSOR_STATES, assignCommand, reopenCommand, refuseAssign, refuseNewBuild, checkQueueSkip, checkQueueFull, refuseOutOfOrder, noteQueueAnswer, replacedReason, queueAnswers, pastLaneCap, nextLaneText });
