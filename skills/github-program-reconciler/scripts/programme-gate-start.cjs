'use strict';

// What refuses a gate's start, each refusal naming the command that works instead (#1030 row 113):
// - refuseAssign: what the task's own gate refuses (programme-state.cjs assignGate).
// - The start check (programme.cjs refuseStart, INT-TK421-1673), three layers in order:
//   1. The lane cap (programme.cjs laneCapRefusal) holds every new plan or build and always comes first: the
//      start must not take the pull request cycles that move now (programme-state.cjs lanesInUse: one lane each,
//      whichever task it is on, INT-TK1808-9, -31) past this computer's lane cap (toolkit-controller-settings.cjs
//      liveLanes, 9 by default and where no settings are kept). Nothing running is ever stopped. A start inside a
//      running cycle (a review, a fix round, a successor, a repeated order) adds no lane and passes; the next step of a landing
//      that holds none needs a free one, and new work leaves one for each landing that can go on (INT-TK1808-34). The later
//      layers never get around it, and never free or add a lane.
//   2. refuseOutOfOrder: the queue order, for a new plan or build.
//   3. refuseNewBuild: the task's own ready pull requests, for G1 builds; fix rounds with --for-pr and
//      successors of a live G1 pass it.
// Nothing is written here: the document and the live reads are passed in, and a refusal is thrown. The scripts
// that start gates require this one, so it requires none of them back.

const { ProgrammeError } = require('./resolve-executable.cjs');
const { landingText, nextLane, nextText, orderText, setArgs } = require('./programme-queue-numbers.cjs');
const { CHOICE_LIST, GOES_ON, NO_CHAT_STEP, SKIPPED, answerText, choiceExample, choiceOver, choicesText, readNoChat, readQueueFull } = require('./programme-queue-answers.cjs');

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

// Layer 3 of the start check. A ready PR holds its own task's next build (INT-TK421-1643, INT-TK1467-1,
// landing-route.cjs buildRefusal): a new G1 build (assign, or reopening an accepted gate into a G1) is refused while a
// ready pull request of that same task waits to land (LAND_FIRST), naming what to land; a ready PR of another task holds
// nothing here. How many builds run is the lane cap's alone (INT-TK1808-6). Nothing is written, and there is no
// override. Never held by this layer (the lane cap still holds them): a G0 or G2, a fix round, main merge
// or CI fix on the task's open pull request (`--for-pr <n>`, checked live by NewBuildReader fixRoundPr), and a successor that supersedes a G1 still being built
// (SUCCESSOR_STATES: ASSIGNED or ACTIVE, a lost builder session) on the same open task, since it replaces that
// build. `again` is this start as a command without --for-pr, which a G0 or G2 is refused with. A G1 that returned (SUBMITTED) or waits on the owner (WAITING_OWNER) is no build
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
    throw new ProgrammeError('READ_FAILED', `G1 build not assigned: the live read of the open PRs and task states did not finish (${error.code}), so its ready PRs could not be checked. Nothing was written; run it again.`);
  }
  if (refusal) throw new ProgrammeError(refusal.code, refusal.message);
}

// The queue order check (owner, INT-TK1808-9, -31; #1808 rows 198, 244, 298 and 395): a lane that opens goes to a finished pull
// request that can land first, then to an UNBLOCKED task, then to new work, each by the lowest queue number, as many as it can take. So a new plan or build (`newWork`: a G0, or a G1 with no --for-pr that goes on
// with no open pull request of its job and succeeds or replaces no gate of its own role still ASSIGNED or ACTIVE) is refused
// (QUEUE_ORDER) while a task ahead of it can take a lane, unless `queueFull` (--queue-full) says of each such task what holds
// all its open rows, in the fixed choices of programme-queue-answers.cjs: only the controller knows which builds a task still
// has, so it is asked, and nothing lists them. A build or pull request it names must be at work or open now (choiceOver). That a
// task has no chat open yet is something to do and no choice; where none can open before the lane would stand empty,
// `queueNoChat` (--queue-no-chat) names those tasks, and each is then owed the next free lane, ahead of every number but 0.
// `aheadOf()` reads { ahead: [{ issue, number, working, land, owed }], own, work, today } (programme.cjs, from state.tasksAhead), only
// for new work. One refusal names every task still to answer for, with the command to run again. A review, a fix round, a
// successor and a repeated order are never asked, urgent work (queue 0) only for a landing and an UNBLOCKED task, and `queueSkip` (an owner's decision record ID that
// ordered this start ahead) passes. Returns the answer the start keeps in its gate session entry, or null for none: a plan or
// build that is no new work says so there, since only new work pays what a skipped task is owed. A task with no queue number is
// also told how to get one (number --set), as every numbered task comes before it. The failures it prevents: on 21 Dec 2026 the
// controller started work out of queue order by hand, on 22 Dec it gave queue 2 one lane and moved on, though that task had two
// more builds, and later it passed two tasks as they had no builder chat open yet, in words the check took as a reason.
const prList = numbers => `PR ${numbers.map(number => `#${number}`).join(', ')}`;
const said = task => `#${task.issue} (queue ${task.number}${task.owed ? ', skipped before with no chat to open' : ''}${task.land ? `, finished ${prList(task.land)} to land` : task.working ? ', at work' : ''})`;
function refuseOutOfOrder({ issue, role, newWork, queueSkip, queueFull = null, queueNoChat = null, again, fixRound = '' }, aheadOf) {
  if (!newWork) return role === 'G2' ? null : GOES_ON;
  const { ahead, own, work, today } = aheadOf();
  if (!ahead.length) return null;
  if (queueSkip) return `${SKIPPED}${queueSkip}`;
  const answers = queueFull === null ? new Map() : readQueueFull(queueFull);
  const named = queueNoChat === null ? [] : readNoChat(queueNoChat);
  const noChat = ahead.filter(task => named.includes(task.issue));
  const asked = ahead.filter(task => !noChat.includes(task));
  const over = new Map(asked.map(task => [task, (answers.get(task.issue) || []).map(choice => choiceOver(choice, { issue: task.issue, work, today })).filter(Boolean)]));
  const open = asked.filter(task => !answers.has(task.issue) || over.get(task).length);
  if (!open.length) return answerText({ full: asked.map(task => [task.issue, answers.get(task.issue)]), noChat: noChat.map(task => task.issue) });
  // The command to run again, with each good answer kept.
  const skips = noChat.length ? ` --queue-no-chat "${noChat.map(task => task.issue).join(',')}"` : '';
  const command = `${again} --queue-full "${asked.map(task => `${task.issue}=${open.includes(task) ? '<choice>' : choicesText(answers.get(task.issue))}`).join('; ')}"${skips}`;
  const one = ahead.length === 1;
  const wrong = open.filter(task => over.get(task).length).map(task => `#${task.issue}: ${over.get(task).join('; ')}. `).join('');
  const example = choiceExample(open.map(task => task.issue), work);
  throw new ProgrammeError('QUEUE_ORDER', `${role} not assigned on #${issue} (${own === null ? 'no queue number' : `queue ${own}`}): ${ahead.map(said).join(', ')} ${one ? 'comes' : 'come'} first, with a finished pull request to land or open rows, not blocked, on hold or waiting on the owner. ${wrong}A lane takes ${orderText()}, each by the lowest queue number, as many as it can take${ahead.some(task => task.owed) ? '; a task skipped before goes ahead of its group' : ''}. Land the finished ones together, or start the next plan or build of the first one that can take a lane, instead${own === null ? `, or give #${issue} its place in the queue first (${setArgs({ missing: [issue], shared: [] })})` : ''}. Where ${one ? 'it' : 'each'} can take no more lanes now, run ${command}, each <choice> being what holds that task's open rows, one or more that together cover every one, with commas between: ${CHOICE_LIST}. For example, "${example.issue}=${example.text}". ${NO_CHAT_STEP}${fixRound} Where the owner ordered this start ahead, run ${again} --queue-skip <the owner's decision record ID, INT-...>. Nothing was written.`);
}

// Task `doc` as the start `next` would write it, or null where that write would refuse it, which then names the real reason.
function startedDoc(next, doc) { try { return next(doc || null); } catch (error) { if (error.code) return null; throw error; } }

// What a build start refused as new work is told of --for-pr, the only sign of a fix round after an accepted review: '' for
// none. `jobs` is the task with that start in it (programme-jobs.cjs), `again` the start as a command.
function fixRoundText({ role, forPr, assignment, again, jobs }) {
  const name = role === 'G1' && forPr === null ? jobs.ofAssignment(assignment) : null;
  const prs = name === null ? [] : [...jobs.open].filter(number => jobs.holderOf(number, name) === null).sort((a, b) => a - b);
  return prs.length ? ` If this build goes on with ${prs.length === 1 ? 'the task\'s open pull request' : 'one of the task\'s open pull requests'} (a fix round, main merge or CI fix), it is no new work: run ${prs.map(number => `${again} --for-pr ${number}`).join(', or ')}.` : '';
}

// The lane count of a start that would run past the cap `live`, or null when it may start: { docs, board, cycles, waits, then, kept }.
// `kept` are the landings that want a lane now and have none (`keeps(docs, board)`, rows of state.laneClaims; none unless the start is
// new work): each keeps one from it. The failure it prevents: the last free lane went to a new gate while a finished pull request had
// main to take in, which then ran past the cap.
// `next` turns task `issue`'s document into the one the start would write, `count(docs)` gives { board, cycles, waits }, those that hold a
// lane and those that hold none, and `now()` the documents with every open pull request as it is now. Whether the start adds a lane and
// whether one is free are both asked of that one picture. The failure it prevents: a start that added none by the last pass's picture
// was never asked, though its lane had gone to other work since. It is read only where the answer can hang on it: not for a write that
// puts no gate to work or keeps one at work in the same lane, nor where a lane is free even if every open pull request held one. The next
// step of a cycle between two chats needs its own pull request only: `stands(pr)` says whether that is as its last chat left it.
function pastLaneCap({ docs, issue, assignment, next, live, count, keeps, stands, now }) {
  const judge = map => {
    const after = startedDoc(next, map.get(issue));
    return after && { docs: map, ...count(map), then: count(new Map(map).set(issue, after)) };
  };
  const gates = ({ cycles }) => JSON.stringify(cycles.filter(({ role }) => role !== null).map(({ issue: task, slice, pr, head }) => [task, slice, pr, head]));
  const last = judge(docs);
  const own = last?.then.cycles.find(cycle => cycle.role !== null && cycle.issue === issue && cycle.assignment === assignment);
  if (!own || gates(last) === gates(last.then) || last.then.cycles.length + last.then.waits.length <= live) return null;
  if (own.pr !== null && last.then.cycles.length <= last.cycles.length && last.cycles.some(({ pr, moves }) => pr === own.pr && moves === 'handover') && stands(own.pr)) return null;
  const start = judge(now()), then = start?.then.cycles;
  if (!start || then.length <= start.cycles.length) return null;
  const kept = keeps(start.docs, start.board);
  return then.length + kept.length > live ? { ...start, then, kept } : null;
}

// The finished pull request the start goes on with, or null: `landing(doc, board)` names it and the start's `assignment` would work on it.
function landingStep({ docs, issue, assignment, next, count, landing }) {
  const after = docs.get(issue) && startedDoc(next, docs.get(issue));
  if (!after) return null;
  const on = count(new Map(docs).set(issue, after)).cycles.find(cycle => cycle.issue === issue && cycle.assignment === assignment)?.pr;
  return landing(docs.get(issue), count(docs).board).find(({ pr }) => pr === on)?.pr ?? null;
}

// The landings `kept` holds a lane for, each pull request with what it is at now (`briefOf(issue, pr)`).
const keptText = (kept, briefOf) => kept.map(({ landing: { prs } }) => landingText({ prs: prs.map(entry => ({ ...entry, why: entry.why ?? briefOf(entry.issue, entry.pr) })), apart: [] })).join(', then ');

// What a LANE_CAP refusal says of the starts that take no lane, where `then` are the cycles this start would leave and `idle` those
// that hold none now (state.waitingCycles). The failure it prevents: a review of a pull request that had waited was refused with
// the words that a review takes no lane.
function noLaneText({ role, then, idle }) {
  const own = role === 'G0' ? null : idle.find(cycle => then.some(({ issue, slice, pr, head, role: at }) => at !== null && (cycle.pr === null ? issue === cycle.issue && slice === cycle.slice && pr === null && head === cycle.head : pr === cycle.pr)));
  if (!own) return '. A review, fix round or successor of work that holds its lane takes no other.';
  return `. Nobody was at work on ${own.pr === null ? 'the returned build' : `PR #${own.pr}`} of #${own.issue}, so it held no lane and this ${role} needs a free one.`;
}

// The step that ends a lane held only by checks nobody has read, as the LANE_CAP refusal says it: a pass (`refresh`, its command) reads them.
function unreadText(cycles, refresh) {
  if (!cycles.some(cycle => cycle.moves === 'unread')) return '';
  return ` A lane whose checks nobody has read frees once a pass reads that they do not run: run \`${refresh()}\`, then try again.`;
}

// Where the next free lane goes, as a refusal at the cap says it: `claims` are state.laneClaims, what wants a lane in the order they are
// given (INT-TK1808-31), and `prs` the pull requests of the landing refused, if it is one.
function nextLaneText(claims, prs = []) {
  const [row] = claims;
  if (!row) return '';
  const said = row.number === null ? '' : ` (queue ${row.number}${row.owed ? ', skipped before with no chat to open' : ''})`;
  if (row.landing) return ` When a lane frees, it goes to ${row.landing.prs.some(({ pr }) => prs.includes(pr)) ? 'this landing first, ' : 'the landing of '}${landingText(row.landing)}${said}.`;
  return ` When a lane frees, it goes to ${nextText(nextLane(claims.map(({ outcome, more }) => ({ issue: outcome.issue, more })))).replace(/(, then #\d+)?$/, `${said}$1`)}.`;
}

// Agent UAT starts as each PR lands, in parallel with the gate lane: a new G0 or G1 assignment (assign, or reopening an
// accepted gate) is refused while a landed task's agent UAT has not started (`waiting`, programme-state.cjs
// unstartedAgentUats, which reads each flagged task again). G2 never waits, and a started UAT, however long, never
// blocks. Returns the refusal, or null.
function unstartedUatRefusal(role, waiting) {
  if (!['G0', 'G1'].includes(role) || !waiting.length) return null;
  const named = waiting.map(entry => `#${entry.issue} at ${entry.head.slice(0, 7)}`).join(', ');
  return new ProgrammeError('AGENT_UAT_UNSTARTED', `${role} not assigned: the agent UAT of ${named} has not started. Controller: start it now in its own lane, in parallel with the gate lane, and record its start (update --issue <n> --patch with private.agent_uat state STARTED, at_head <the full head> and where it runs), then assign again; or dispose --finding ${waiting.map(entry => entry.id).join(' / ')} --reason <why>. A started agent UAT never blocks.`);
}

module.exports = Object.freeze({ SUCCESSOR_STATES, unstartedUatRefusal, assignCommand, reopenCommand, refuseAssign, refuseNewBuild, refuseOutOfOrder, pastLaneCap, landingStep, keptText, noLaneText, unreadText, nextLaneText, startedDoc, fixRoundText });
