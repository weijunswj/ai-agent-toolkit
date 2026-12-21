'use strict';

// What refuses a gate's start, each refusal naming the command that works instead (#1030 row 113):
// - refuseAssign: what the task's own gate refuses (programme-state.cjs assignGate).
// - refuseNewBuild: layer 2 of the start check, the open-PR cap and ready pull requests
//   (programme.cjs refuseStart, after the lane cap).
// Nothing is written here: the document and the live reads are passed in, and a refusal is thrown. The scripts
// that start gates require this one, so it requires none of them back.

const { ProgrammeError } = require('./resolve-executable.cjs');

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

module.exports = Object.freeze({ SUCCESSOR_STATES, assignCommand, reopenCommand, refuseAssign, refuseNewBuild });
