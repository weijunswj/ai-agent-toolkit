'use strict';

// What the page says of a task (#1808 row 367, INT-TK421-1829): one table of every state, read through the three places that
// say it (the PROGRAMME GRAPH row, CURRENT's In progress line and `status`), then the break list of the words.
// `says` was written before the run.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { boardShapes } = require('./support/board-shapes.cjs');
const { withCycles } = require('./support/board-facts.cjs');

const HOUR = 60 * 60 * 1000;
// 21:00 in Singapore.
const T0 = Date.parse('2026-12-02T13:00:00Z');
const [SHA, OLD] = ['a'.repeat(40), 'b'.repeat(40)];
const REPO = 'example.test/app';
const N = 700, PR = 7000;
const iso = ms => new Date(ms).toISOString();
const { shape } = boardShapes(state, { at: T0, repository: REPO });

const gate = (role, gateState = 'ACTIVE', extra = {}) => ({ role, id: `${role.toLowerCase()}-${N}-a`, state: gateState, at: T0 - 9 * HOUR, session: 'open', ...extra });
const open = (extra = {}) => ({ number: PR, state: 'OPEN', head: SHA, ...extra });
const checks = checkState => ({ state: checkState, at_head: SHA, required_total: 1, required_passed: 0 });
const review = verdict => ({ state: verdict, verdicts: [{ reviewer: 'g2', head: SHA, verdict }] });
const change = (task, edit) => { edit(task.doc); assert.deepEqual(state.validateChild(task.doc), []); return task; };
// The chat of the task's gate stopped for a known reason 7 hours ago.
const stopped = why => change(shape(N, { gate: gate('G1') }), doc => {
  doc.private.gate_sessions = doc.private.gate_sessions.map(entry => ({ ...entry, session: 'local_00000000-0000-4000-8000-000000000700', stopped: { at: iso(T0 - 7 * HOUR), ...why } }));
});
const fixing = (task, pr = PR) => change(task, doc => { doc.private.fix_round = { assignment: doc.gate.assignment.id, pr }; });
// The task's own job built its pull request: its review returned at the head and was read.
const reviewed = (extra = {}) => change(shape(N, { gate: gate('G2', 'RETIRED', { session: 'closed' }), pr: open(), ...extra }), doc => {
  doc.gate.returns = [{ return_id: 'r1', assignment: `g2-${N}-a`, verdict: 'ACCEPT', at_head: SHA, consumed: true, epoch: 1 }]; });
const worked = (task, hours) => change(task, doc => { doc.private.worked_at = iso(T0 - hours * HOUR); });
// The task's review failed at the head and was taken in: its chat is still open.
const failed = (extra = {}) => change(shape(N, { gate: gate('G2'), pr: open(), review: review('NOT_PASSED'), ...extra }), doc => {
  doc.gate.returns = [{ return_id: 'r1', assignment: `g2-${N}-a`, verdict: 'REOPEN', at_head: SHA, consumed: true, epoch: 1 }]; });
const passedWith = state => shape(N, { pr: open({ checks: checks(state) }), review: review('PASSED') });
const held = entry => ({ reviewHeld: new Map([[`${PR}:${SHA}`, { round: 2, carried: [], unticked: [], unrowed: [], ...entry }]]) });
// A second live job of the task beside its own.
const slice = (task, name, role, gateState = 'ACTIVE') => {
  const assignment = `${role.toLowerCase()}-${N}-${name}`;
  task.doc = state.recordGateSession(state.assignGate(task.doc, { slice: name, assignment, role, now: iso(T0 - HOUR) }), { assignment, host: 'claude-code' });
  return change(task, doc => { doc.private.jobs.find(job => job.name === name).gate.state = gateState; });
};
const WAIT = 'task #701: its schema lands first';
const TEST = 'task #701 holds the owner test: the page opens there';

// What the three places say of the task: its status cell, its words, and that all three agree.
function page(task, { sign = 1, ...extra } = {}) {
  const other = shape(701);
  const parent = { ...state.newParent({ repository: REPO, parentIssue: 1, outcomes: [task.outcome, other.outcome] }), revision: 1 };
  const docs = new Map([[N, task.doc], [701, other.doc]]);
  const live = [task.doc.gate, ...(task.doc.private.jobs || []).map(job => job.gate)].map(entry => entry.assignment?.id).filter(Boolean);
  const facts = { ...state.boardFacts(parent, docs, { now: T0, journals: new Map([[N, new Map(live.map(id => [id, iso(T0 - sign * HOUR)]))]]) }), owedMerged: new Map(), ...extra };
  withCycles(state, facts, parent, docs);
  const [status, cell] = state.renderParentBlockBody(parent, docs, new Map(), facts).split('\n').find(line => line.includes(`|#${N}|`)).split('|').slice(3, 5);
  assert.equal(state.waitingCell(task.outcome, task.doc, facts), cell.replace(/^Progress: \d+\/\d+, /, ''), 'status says what the graph says');
  const line = state.renderCurrentBlockBody(parent, docs, new Map(), iso(T0), null, facts).split('\n').find(text => text.startsWith(`- #${N} `));
  if (status.startsWith('WORKING')) assert.ok(line.endsWith(` · ${cell.replace(/^Progress: \d+\/\d+, /, '')}`), `CURRENT says what the graph says: ${line}`);
  else assert.equal(line, undefined, 'CURRENT lists only work in progress');
  assert.doesNotMatch(cell, /slice/);
  const lanes = facts.lanesOn(N).length;
  if (status.startsWith('WORKING') && lanes) assert.equal(cell.split('; ')[0].split(' / ').filter(entry => !entry.endsWith(' (no lane)')).length, lanes, 'one entry for each lane the row counts');
  return [status, cell];
}
const progress = lanes => `WORKING · IN PROGRESS · ${lanes} ${lanes === 1 ? 'lane' : 'lanes'}`;

const STATES = [
  ['a plan at work', () => shape(N, { gate: gate('G0') }), {}, progress(1), 'new plan - G0'],
  ['a build just launched', () => shape(N, { gate: gate('G1', 'ASSIGNED', { at: T0 - HOUR }) }), {}, progress(1), 'new build - G1'],
  ['a build at work with no pull request', () => shape(N, { gate: gate('G1') }), {}, progress(1), 'new build - G1'],
  ['a build at work, its pull request open', () => shape(N, { gate: gate('G1'), pr: open() }), {}, progress(1), `PR #${PR} - G1`],
  ['a fix round at work', () => fixing(shape(N, { gate: gate('G1'), pr: open(), review: review('NOT_PASSED') })), {}, progress(1), `PR #${PR} - G1 fix`],
  ['a review at work', () => shape(N, { gate: gate('G2'), pr: open() }), {}, progress(1), `PR #${PR} - G2`],
  ['a build returned with no pull request known', () => change(shape(N, { gate: gate('G1', 'SUBMITTED') }), doc => {
    doc.gate.returns = [{ return_id: 'r1', assignment: `g1-${N}-a`, verdict: null, at_head: OLD, consumed: false, epoch: 1 }]; }), {}, progress(1), 'new build - G1 returned'],
  ['a build returned on its pull request', () => shape(N, { gate: gate('G1', 'SUBMITTED'), pr: open() }), {}, progress(1), `PR #${PR} - G1 returned`],
  ['a review returned', () => shape(N, { gate: gate('G2', 'SUBMITTED'), pr: open() }), {}, progress(1), `PR #${PR} - G2 returned`],
  ['a gate whose chat was closed', () => shape(N, { gate: gate('G1', 'ACTIVE', { session: 'closed' }), pr: open() }), {}, 'NEXT UP', `PR #${PR} - G1, chat closed`],
  ['a review stopped', () => shape(N, { gate: gate('G2', 'INTERRUPTED', { session: 'closed' }), pr: open() }), {}, 'NEXT UP', `PR #${PR} - G2 interrupted`],
  ['no sign of work for hours, today', () => shape(N, { gate: gate('G1') }), { sign: 6 }, progress(1), 'new build - G1, quiet since 15:00'],
  ['no sign of work since an earlier day', () => shape(N, { gate: gate('G1') }), { sign: 30 }, progress(1), 'new build - G1, quiet since 1 Dec 15:00'],
  ['a chat at its usage limit', () => stopped({ why: 'limit', until: iso(T0 + 2 * HOUR) }), { sign: 7 }, progress(1), 'new build - G1, stopped at a usage limit until 23:00'],
  ['a chat that waits for the owner', () => stopped({ why: 'owner' }), { sign: 7 }, progress(1), "new build - G1, waits for the owner's answer"],
  ['a chat that is parked', () => stopped({ why: 'parked' }), { sign: 7 }, progress(1), 'new build - G1, parked'],
  ['checks running', () => shape(N, { pr: open({ checks: checks('PENDING') }) }), {}, progress(1), `PR #${PR} - checks running`],
  ['its checks failed', () => shape(N, { pr: open({ checks: checks('RED') }) }), {}, 'NEXT UP', `PR #${PR} - G1 fix due, checks failed`],
  ['its review failed, nobody on it yet', () => shape(N, { pr: open(), review: review('NOT_PASSED') }), {}, 'NEXT UP', `PR #${PR} - G1 fix due`],
  ['its review passed with fixes listed', () => shape(N, { pr: open(), review: review('PASSED') }), { fixOwed: new Set([`${PR}:${SHA}`]) }, 'NEXT UP', `PR #${PR} - G1 fix due`],
  ['no step known', () => shape(N, { pr: open() }), {}, 'NEXT UP', `PR #${PR} - waits for its review`],
  ['a merge due', () => shape(N, { pr: open(), review: review('PASSED') }), {}, 'WAITING MERGE', `PR #${PR} - merge due`],
  ['a review passed, its checks still running', () => passedWith('PENDING'), {}, progress(1), `PR #${PR} - checks running`],
  ['a review passed, a check failed', () => passedWith('RED'), {}, 'WAITING MERGE', `PR #${PR} - G1 fix due, checks failed`],
  ['a review passed, its checks not known', () => passedWith('UNKNOWN'), {}, progress(1), `PR #${PR} - review passed, checks not known`],
  ['a failed review taken in 9 hours ago, its chat still open', () => failed(), {}, 'UNBLOCKED', `PR #${PR} - G1 fix due`],
  ['a merge due for hours', () => worked(shape(N, { pr: open(), review: review('PASSED') }), 6), {}, 'WAITING MERGE', `PR #${PR} - merge due; quiet since 15:00`],
  ['a merge due that waits for a row', () => shape(N, { pr: open(), review: review('PASSED') }), held({ state: 'rows', unrowed: ['L1'] }), 'WAITING MERGE', `PR #${PR} - stuck: missing row`],
  ['a merge due that waits for a tick', () => shape(N, { pr: open(), review: review('PASSED') }), held({ state: 'rows', unrowed: ['L1'], unticked: ['L1'] }), 'WAITING MERGE', `PR #${PR} - stuck: row to tick`],
  ['a verdict that cannot land', () => shape(N, { pr: open(), review: review('PASSED') }), held({ state: 'invalid' }), 'WAITING MERGE', `PR #${PR} - stuck: review to post again`],
  ['a verdict that could not be read', () => shape(N, { pr: open(), review: review('PASSED') }), { verdictsUnread: true }, 'WAITING MERGE', `PR #${PR} - merge or fix due, review not read`],
  ['a lane and a finished pull request beside it', () => slice(reviewed({ review: review('PASSED') }), 'answers', 'G1'), {}, progress(1), `new build - G1 / PR #${PR} - merge due (no lane)`],
  ['a build at work on a blocked task', () => shape(N, { gate: gate('G1'), blockers: [WAIT] }), {}, progress(1), `new build - G1; then waits on ${WAIT}`],
  ['a returned plan', () => shape(N, { gate: gate('G0', 'SUBMITTED') }), {}, 'NEXT UP', "G0 returned, controller's step"],
  ['blocked, nobody at work', () => shape(N, { blockers: [WAIT] }), {}, 'BLOCKED', `Blocked: ${WAIT}`],
  ['a decision of the owner', () => shape(N, { lifecycle: 'WAITING_OWNER', next: 'Owner: pick the copy' }), {}, 'BLOCKED', 'Owner: pick the copy'],
  ['not started', () => shape(N, { lifecycle: 'PLANNED' }), {}, 'NEXT UP', '-'],
  ['not started, blocked', () => shape(N, { lifecycle: 'PLANNED', blockers: [WAIT] }), {}, 'BLOCKED', `Not started, waits on ${WAIT}`],
  ['a sign-off due', () => shape(N, { pr: { number: PR, state: 'MERGED', head: SHA }, rows: { ticked: 2, total: 2 } }), {}, progress(0), 'Progress: 2/2, Sign-off due: Controller: close it'],
  ['rows left to build', () => shape(N, { pr: { number: PR, state: 'MERGED', head: SHA }, rows: { ticked: 1, total: 3 } }), {}, 'NEXT UP', 'Progress: 1/3, Merged; 2 of 3 rows left to build'],
  ['on hold', () => shape(N, { lifecycle: 'HOLD' }), {}, 'ON HOLD', 'On hold'],
  ['done', () => shape(N, { lifecycle: 'DONE' }), {}, 'COMPLETED', '-'],
];
for (const [what, task, facts, status, says] of STATES) {
  test(`red-first (row 367): the page says of ${what}: ${says}`, () => {
    const [shown, cell] = page(task(), facts);
    assert.deepEqual([shown, cell.replace(/^Progress: \d+\/\d+, (?!Merged|Sign-off)/, '')], [status, says]);
  });
}

// The break list: every place that leaves a word out, says a lane's step or takes two lanes as the same.
const two = (role, gateState, extra = {}) => slice(reviewed(extra), 'answers', role, gateState);
const BREAKS = [
  ['a live job with no lane is still said', 'a returned plan beside a merge due', () => two('G0', 'SUBMITTED', { review: review('PASSED') }), {}, `PR #${PR} - merge due; G0 returned, controller's step`],
  ['a live job with no lane is still said', 'a returned plan beside a build at work', () => slice(shape(N, { gate: gate('G1') }), 'plan', 'G0', 'SUBMITTED'), {}, "new build - G1; G0 returned, controller's step"],
  ['a live job with no lane is still said', 'two returned plans', () => slice(shape(N, { gate: gate('G0', 'SUBMITTED') }), 'more', 'G0', 'SUBMITTED'), {}, "G0 returned, controller's step"],
  ['a live job with no lane is still said', 'a plan that asks the owner, beside a build', () => slice(shape(N, { gate: gate('G1') }), 'plan', 'G0', 'WAITING_OWNER'), {}, 'new build - G1; G0, then Owner: decision'],
  ['what the whole task waits on is still said', 'an owner test owed beside a merge due', () => shape(N, { pr: open(), review: review('PASSED'), uat: { state: 'PENDING', at_head: SHA }, agent: { state: 'PASSED', at_head: SHA, evidence: 'evidence/uat/RUN.md' } }), {}, `PR #${PR} - merge due; Owner: UAT on PR #${PR} owed`],
  ['what the whole task waits on is still said', 'a met blocker still listed', () => shape(N, { pr: open(), blockers: [WAIT] }), { unblocked: new Set([N]) }, `PR #${PR} - waits for its review; Ready: task #701 met`],
  ['what the whole task waits on is still said', 'a free-text note beside a wait on its own pull request', () => shape(N, { pr: open(), blockers: [`pr #${PR}: its review runs`, 'the host is being rebuilt'] }), {}, `PR #${PR} - waits for its review; Note: the host is being rebuilt`],
  ['what the whole task waits on is still said', 'a note alone beside a build whose chat closed', () => shape(N, { gate: gate('G1', 'ACTIVE', { session: 'closed' }), pr: open(), blockers: ['the host is being rebuilt'] }), {}, `PR #${PR} - G1, chat closed; Note: the host is being rebuilt (replace with a readable blocker)`],
  ['a fix only where one was sent back', 'a new build beside a pull request whose review failed', () => two('G1', 'ACTIVE', { review: review('NOT_PASSED') }), {}, `new build - G1 / PR #${PR} - G1 fix due (no lane)`],
  ['a fix only where one was sent back', 'a build whose fix record is of an older assignment', () => change(shape(N, { gate: gate('G1'), pr: open() }), doc => { doc.private.fix_round = { assignment: 'g1-700-old', pr: PR }; }), {}, `new build - G1 / PR #${PR} - waits for its review (no lane)`],
  ['a fix only where one was sent back', 'a second pull request, the first one\'s review failed', () => fixing(shape(N, { gate: gate('G1'), pr: open(), prs: [{ number: PR, state: 'OPEN', merge_sha: null }, { number: 7001, state: 'OPEN', merge_sha: null }], review: review('NOT_PASSED') }), 7001), {}, `PR #7001 - G1 fix / PR #${PR} - G1 fix due (no lane)`],
  ['a fix only where one was sent back', 'a review of a fixed pull request', () => shape(N, { gate: gate('G2'), pr: open({ head: OLD }), review: review('NOT_PASSED') }), {}, `PR #${PR} - G2`],
  ['a wait on its own pull request is the lane\'s step', 'a wait for a build slot beside it', () => shape(N, { pr: open(), blockers: [`pr #${PR}: its review runs`, 'build slots are full'] }), {}, `PR #${PR} - waits for its review; Lane wait: build slots are full`],
  ['a wait on its own pull request is the lane\'s step', 'a wait on another task\'s one beside it, a build at work', () => shape(N, { pr: open(), gate: gate('G1'), blockers: [`pr #${PR}: its review runs`, 'pr #7100: its reader lands first'] }), {}, `PR #${PR} - G1; then waits on pr #${PR}: its review runs; pr #7100: its reader lands first`],
  ['a wait on its own pull request is the lane\'s step', 'waits on two of its own, the second only listed', () => shape(N, { pr: open(), prs: [{ number: PR, state: 'OPEN', merge_sha: null }, { number: 7001, state: 'OPEN', merge_sha: null }], blockers: [`pr #${PR}: its review runs`, 'pr #7001: its review runs'] }), {}, `PR #${PR} - waits for its review; Own PR: pr #7001: its review runs`],
  ['a wait on its own pull request is the lane\'s step', 'its merge is due', () => shape(N, { pr: open(), review: review('PASSED'), blockers: [`pr #${PR}: its review runs`] }), {}, `PR #${PR} - merge due`],
  ['the clock alone only on the same day', 'just after midnight in Singapore', () => shape(N, { gate: gate('G1') }), { sign: 20 }, 'new build - G1, quiet since 01:00'],
  ['the clock alone only on the same day', 'just before midnight in Singapore, the same day in UTC', () => shape(N, { gate: gate('G1') }), { sign: 22 }, 'new build - G1, quiet since 1 Dec 23:00'],
  ['the clock alone only on the same day', 'the same clock time a day before', () => shape(N, { gate: gate('G1') }), { sign: 24 }, 'new build - G1, quiet since 1 Dec 21:00'],
  ['the clock alone only on the same day', 'a limit that resets tomorrow', () => stopped({ why: 'limit', until: iso(T0 + 16 * HOUR) }), { sign: 7 }, 'new build - G1, stopped at a usage limit until 3 Dec 13:00'],
  ['one wait is said once', 'a returned plan in a second slice beside a merge due, the owner\'s test waits', () => two('G0', 'SUBMITTED', { review: review('PASSED'), blockers: [TEST] }), {}, `PR #${PR} - merge due; the owner test waits on task #701; G0 returned, controller's step`],
  ['one wait is said once', 'a plan that asks the owner beside it', () => two('G0', 'WAITING_OWNER', { review: review('PASSED'), blockers: [TEST] }), {}, `PR #${PR} - merge due; the owner test waits on task #701; Owner: decision`],
  ['one wait is said once', 'a returned plan alone', () => shape(N, { gate: gate('G0', 'SUBMITTED'), blockers: [TEST] }), {}, "G0 returned, controller's step; the owner test waits on task #701"],
  ['one wait is said once', 'a build at work in a second slice, the first one\'s chat closed', () => slice(shape(N, { gate: gate('G0', 'ACTIVE', { session: 'closed' }), blockers: [TEST] }), 'answers', 'G1'), {}, 'new build - G1; the owner test waits on task #701; G0 active, session closed'],
  ['one wait is said once', 'a wait for a release beside the one for a task', () => two('G0', 'SUBMITTED', { review: review('PASSED'), blockers: [TEST, 'toolkit 99.0.0 holds the owner test: the fix ships there'] }), {}, `PR #${PR} - merge due; the owner test waits on task #701; the owner test waits on toolkit 99.0.0; G0 returned, controller's step`],
  ['merge due only while the checks are green', 'green at an older head only', () => shape(N, { pr: open({ checks: { ...checks('GREEN'), at_head: OLD, required_passed: 1 } }), review: review('PASSED') }), {}, `PR #${PR} - review passed, checks not known`],
  ['merge due only while the checks are green', 'a check failed at an older head only', () => shape(N, { pr: open({ checks: { ...checks('RED'), at_head: OLD } }), review: review('PASSED') }), {}, `PR #${PR} - review passed, checks not known`],
  ['merge due only while the checks are green', 'a row is missing too, its checks running', () => passedWith('PENDING'), held({ state: 'rows', unrowed: ['L1'] }), `PR #${PR} - checks running, missing row`],
  ['merge due only while the checks are green', 'a row is missing too, a check failed', () => passedWith('RED'), held({ state: 'rows', unrowed: ['L1'] }), `PR #${PR} - G1 fix due, checks failed, missing row`],
  ['merge due only while the checks are green', 'its review was not read, a check failed', () => passedWith('RED'), { verdictsUnread: true }, `PR #${PR} - G1 fix due, checks failed`],
  ['merge due only while the checks are green', 'its passed review lists fixes, a check failed', () => passedWith('RED'), { fixOwed: new Set([`${PR}:${SHA}`]) }, `PR #${PR} - G1 fix due`],
  ['merge due only while the checks are green', 'a closed review chat, a check failed after its pass', () => change(shape(N, { gate: gate('G2', 'RETIRED', { session: 'closed' }), pr: open({ checks: checks('RED') }), review: review('PASSED') }), () => {}), {}, `PR #${PR} - G1 fix due, checks failed`],
  ['a fix is due until a builder is on it', 'the failed review\'s chat was closed', () => change(failed(), doc => { doc.private.gate_sessions = doc.private.gate_sessions.map(entry => ({ ...entry, closed_at: iso(T0 - HOUR) })); }), {}, `PR #${PR} - G1 fix due`],
  ['a fix is due until a builder is on it', 'the failed review\'s chat is quiet', () => failed(), { sign: 6 }, `PR #${PR} - G1 fix due; quiet since 15:00`],
  ['a fix is due until a builder is on it', 'the same chat reviews the next head', () => failed({ pr: open({ head: OLD }) }), {}, `PR #${PR} - G2`],
  ['a fix is due until a builder is on it', 'another review of the same head started after it', () => change(failed(), doc => { doc.gate.returns[0].assignment = 'g2-700-first'; }), {}, `PR #${PR} - G2`],
  ['a fix is due until a builder is on it', 'a new build beside it', () => slice(failed(), 'answers', 'G1'), {}, `new build - G1 / PR #${PR} - G1 fix due (no lane)`],
  ['a fix is due until a builder is on it', 'the builder is on it', () => fixing(shape(N, { gate: gate('G1'), pr: open(), review: review('NOT_PASSED') })), {}, `PR #${PR} - G1 fix`],
  ['a returned gate only where no step is known', 'its checks failed after it returned', () => shape(N, { gate: gate('G1', 'SUBMITTED'), pr: open({ checks: checks('RED') }) }), {}, `PR #${PR} - G1 fix due, checks failed`],
  ['a returned gate only where no step is known', 'its checks still run after it returned', () => shape(N, { gate: gate('G1', 'SUBMITTED'), pr: open({ checks: checks('PENDING') }) }), {}, `PR #${PR} - checks running`],
  ['a returned gate only where no step is known', 'its review could not be read', () => shape(N, { gate: gate('G2', 'SUBMITTED'), pr: open(), review: review('PASSED') }), { verdictsUnread: true }, `PR #${PR} - merge or fix due, review not read`],
  ['a returned gate only where no step is known', 'another slice returned, this one\'s pull request has no step', () => two('G1', 'ACTIVE'), {}, `new build - G1 / PR #${PR} - waits for its review (no lane)`],
];
for (const [place, input, task, facts, says] of BREAKS) test(`breaks (row 367): ${place}: ${input}`, () => assert.equal(page(task(), facts)[1], says));
