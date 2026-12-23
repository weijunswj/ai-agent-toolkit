'use strict';

// A gate whose pull request merged with its chat closed and nobody having accepted its return (#1808 row 282), through
// the real commands and refresh passes. Red on 3.343.4: the gate stayed "assigned, session closed" and no finding named
// it. The table of states in which a pass must not retire a gate is the rule's safety half: each starts from the one
// state it retires and changes one thing.

const assert = require('node:assert/strict');
const test = require('node:test');
const { BELOW, HEAD, HOUR, MINUTE, TASK, fixture, landed, sha, state } = require('./support/stale-findings-fixture.cjs');

for (const slice of ['api', null]) test(`red-first: a pass retires the gate of ${slice ? 'a slice' : 'the task\'s own job'} whose review passed at the merged head, and says so on the trail`, () => {
  const fx = landed({ slice });
  assert.equal(fx.holder().gate.state, 'ASSIGNED');
  assert.deepEqual(fx.after(), ['RETIRED', null]);
  const { gate, review, history, next_action: next } = fx.holder();
  assert.deepEqual(gate.returns.map(entry => [entry.return_id, entry.consumed, entry.verdict]), [['ret-g1-a', true, 'ACCEPT']]);
  assert.deepEqual([gate.assignment.id, review.state, review.verdicts.at(-1)], ['g2-a', 'PASSED', { reviewer: 'g2-a', head: HEAD, verdict: 'PASSED' }]);
  assert.deepEqual((({ assignment, ended, pr }) => ({ assignment, ended, pr }))(history.at(-1)), { assignment: 'g2-a', ended: 'MERGED', pr: 60 });
  assert.match(next, /^Controller: PR #60 merged on a PASS/);
  if (!slice) assert.equal(fx.raised('NEXT_ACTION_STALE'), null, 'the step was set with it');
  assert.deepEqual(state.validateChild(fx.child()), []);
  const settled = JSON.stringify(fx.child());
  fx.after();
  assert.equal(JSON.stringify(fx.child()), settled, 'the next pass changes nothing');
});

test('red-first: with no PASS at the merged head one finding names the slice, the assignment and the pull request', () => {
  const fx = landed({ word: 'FAIL' });
  assert.deepEqual(fx.after(), ['ASSIGNED', 'failed']);
  const entry = fx.open('GATE_LEFT_OPEN');
  assert.deepEqual([entry.kind, entry.diagnostics], ['g2-a', { pr: 60, why: 'failed', job: 'api' }]);
  assert.match(state.findingText(entry), /PR #60 \(slice api\) merged .* the newest verdict at its merged head is not a PASS/);
  assert.match(fx.prints('attention'), /GATE_LEFT_OPEN[^]*slice api/);
  fx.after();
  assert.equal(fx.parent().attention.filter(item => item.code === 'GATE_LEFT_OPEN').length, 1);
  // Its routes clear it: the return given its verdict, or the gate ended.
  fx.ok(`interrupt --issue ${TASK} --slice api --reason landed-by-hand`);
  assert.deepEqual(fx.after(), ['INTERRUPTED', null]);
});

test('the finding\'s other route: a recorded return consumed as ACCEPT where the review passed', () => {
  const fx = landed();
  fx.patch(doc => { doc.private.jobs[0].gate.returns = []; });
  assert.deepEqual(fx.after(), ['ASSIGNED', 'unproven']);
  fx.returned('g2-a', 60);
  fx.ok(`return --issue ${TASK} --consume ret-g2-a --verdict ACCEPT`);
  assert.deepEqual(fx.after(), ['RETIRED', null]);
});

// A builder's fix round on pull request #60 after its review was accepted, its chat closed with nothing pushed.
function fixRound({ slice = 'api', fixSlice = slice } = {}) {
  const fx = fixture();
  const on = name => (name ? ` --slice ${name}` : '');
  fx.openPr(60); fx.pass();
  fx.gate('g1-a', 'G1', slice); fx.returned('g1-a', 60); fx.close('g1-a');
  fx.gate('g2-a', 'G2', slice, true); fx.verdict(60, 'PASS'); fx.returned('g2-a', 60);
  fx.ok(`return --issue ${TASK} --consume ret-g2-a --verdict ACCEPT`); fx.close('g2-a');
  fx.ok(`reopen --issue ${TASK}${on(fixSlice)} --role G1 --assignment g1-b --for-pr 60 --reason a-low`);
  fx.ok(`gate-session --issue ${TASK} --assignment g1-b --host codex-app --host-session chat-g1-b`);
  fx.close('g1-b'); fx.merge(60); fx.later(MINUTE); fx.pass();
  return fx;
}
for (const slice of ['api', null]) test(`red-first: a fix round ${slice ? 'on a slice' : 'of the task\'s own'} retired by its merge never records its builder as the reviewer`, () => {
  const fx = fixRound({ slice });
  const { gate, review } = slice ? fx.job(slice) : fx.child();
  assert.deepEqual([gate.assignment.id, gate.state], ['g1-b', 'RETIRED']);
  assert.deepEqual(review.verdicts, [{ reviewer: 'g2-a', head: HEAD, verdict: 'PASSED' }], 'the reviewer on record');
});

const patchJob = change => fx => fx.patch(doc => change(doc.private.jobs[0], doc));
// Another writer's change lands just before the pass's own first commit reaches the store.
const beforeCommit = (fx, change) => {
  fx.fails = (method, endpoint, body) => {
    if (!(method !== 'GET' && /state-store/.test(endpoint))) return false;
    fx.fails = () => false;
    fx.raced = true;
    fx.patch(change);
    return false;
  };
};
const patchChat = change => fx => fx.patch(doc => change(doc.private.gate_sessions.find(entry => entry.assignment === 'g2-a'), doc));
const comments = (method, endpoint, body) => /files\(first:100\)/.test(body?.query || '');
// [what, how the one retired state differs, the change made to it, what a pass must leave: [gate state, finding]]
const NEVER = [
  ['the newest verdict is a FAIL', { word: 'FAIL' }, null, ['ASSIGNED', 'failed']],
  ['a FAIL came after the PASS at the same head', {}, fx => fx.verdict(60, 'FAIL'), ['ASSIGNED', 'failed']],
  ['a FAIL at another head came after the PASS', {}, fx => fx.verdict(60, 'FAIL', sha(77)), ['ASSIGNED', 'other_head']],
  ['the PASS names an earlier head', { head: sha(59) }, null, ['ASSIGNED', 'other_head']],
  ['no verdict was posted', { word: null }, null, ['ASSIGNED', 'no_verdict']],
  ['another account wrote the PASS', { verdict: { login: 'someone-else', association: 'COLLABORATOR' } }, null, ['ASSIGNED', 'no_verdict']],
  ['an account that cannot write here wrote it', { verdict: { association: 'NONE' } }, null, ['ASSIGNED', 'no_verdict']],
  ['the verdicts could not be read', {}, fx => { fx.fails = comments; }, ['ASSIGNED', 'unread']],
  ['nothing recorded ties the pull request to the gate', {}, patchJob(job => { job.gate.returns = []; }), ['ASSIGNED', 'unproven']],
  ['a return at a head that is not the pull request\'s waits for its verdict', {}, patchJob(job => { job.gate.returns.push({ return_id: 'ret-old', verdict: null, consumed: false, epoch: 1, assignment: 'g1-a', at_head: sha(58), mode: 'native' }); }), ['ASSIGNED', 'return_waiting']],
  ['another pull request that may be the slice\'s is open', {}, fx => fx.openPr(61), ['ASSIGNED', 'open_pr']],
  ['its pull request is still open', { merge: false }, null, ['ASSIGNED', null]],
  ['its pull request was closed unmerged', { merge: false }, fx => { fx.github.prs.get(60).state = 'CLOSED'; }, ['ASSIGNED', null]],
  ['its chat is still open', { close: false }, null, ['ASSIGNED', null]],
  ['no chat was ever recorded', { slice: null }, fx => fx.patch(doc => { doc.private.gate_sessions = doc.private.gate_sessions.filter(entry => entry.assignment !== 'g2-a'); }), ['ASSIGNED', null]],
  ['a second chat of the assignment is open', {}, patchChat((chat, doc) => { doc.private.gate_sessions.push({ ...chat, session: 'chat-second', at: new Date(Date.parse(chat.closed_at) + 1).toISOString(), closed_at: null }); }), ['ASSIGNED', null]],
  ['its chat was seen at work after the close', {}, patchChat(chat => { chat.seen_at = new Date(Date.parse(chat.closed_at) + HOUR).toISOString(); }), ['ASSIGNED', null]],
  ['the pull request merged before the assignment was given', {}, fx => { fx.github.prs.get(60).mergedAt = '2026-12-19T00:00:00Z'; }, ['ASSIGNED', null]],
  ['its return waits for the controller', {}, fx => fx.returned('g2-a', 60), ['SUBMITTED', null]],
  ['it waits for the owner', {}, patchJob(job => { job.gate.state = 'WAITING_OWNER'; }), ['WAITING_OWNER', null]],
  ['it was interrupted', {}, patchJob(job => { job.gate.state = 'INTERRUPTED'; }), ['INTERRUPTED', null]],
  ['it is a plan gate', {}, patchJob(job => { job.gate.role = 'G0'; job.gate.assignment.role = 'G0'; }), ['ASSIGNED', null]],
  ['the pull request list could not be read', {}, fx => { fx.fails = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || ''); }, ['ASSIGNED', null]],
];
for (const [what, options, change, expected] of NEVER) test(`never retired: ${what}`, () => {
  const fx = landed(options);
  change?.(fx);
  assert.deepEqual(fx.after(), expected);
});

test('a pass that could not read the pull requests or the verdicts keeps the finding, and the next good one retires the gate', () => {
  const fx = landed();
  fx.fails = comments;
  assert.deepEqual(fx.after(), ['ASSIGNED', 'unread']);
  fx.fails = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || '');
  assert.deepEqual(fx.after(), ['ASSIGNED', 'unread'], 'kept, never cleared');
  fx.fails = () => false;
  assert.deepEqual(fx.after(), ['RETIRED', null]);
});

for (const [what, change, expected] of [
  ['given out again', doc => { doc.private.jobs[0].gate.assignment = { ...doc.private.jobs[0].gate.assignment, id: 'g2-b' }; doc.private.gate_sessions.find(entry => entry.assignment === 'g2-a').assignment = 'g2-b'; }, 'g2-b'],
  ['whose chat was opened again', doc => { doc.private.gate_sessions.find(entry => entry.assignment === 'g2-a').closed_at = null; }, 'g2-a'],
  ['with a new return waiting', doc => { doc.private.jobs[0].gate.returns.push({ return_id: 'ret-new', verdict: null, consumed: false, epoch: 1, assignment: 'g2-a', at_head: HEAD, mode: 'native' }); }, 'g2-a'],
]) test(`never retired: a gate ${what} between the plan and the write`, () => {
  const fx = landed();
  beforeCommit(fx, change);
  fx.later(MINUTE);
  fx.pass();
  assert.equal(fx.raced, true);
  assert.deepEqual([fx.job('api').gate.state, fx.job('api').gate.assignment.id], ['ASSIGNED', expected]);
});

test('an earlier round\'s return on the same pull request is closed with the gate, as accepting its review closes it', () => {
  const fx = landed();
  fx.patch(doc => {
    doc.private.jobs[0].gate.returns.unshift({ return_id: 'ret-round-1', verdict: null, consumed: false, epoch: 1, assignment: 'g1-a', at_head: sha(58), mode: 'native' });
    doc.private.pr_heads = [{ pr: 60, head: sha(58) }, ...(doc.private.pr_heads || [])];
  });
  assert.deepEqual(fx.after(), ['RETIRED', null]);
  assert.deepEqual(fx.job('api').gate.returns.map(entry => [entry.consumed, entry.verdict]), [[true, 'REOPEN'], [true, 'ACCEPT']]);
});

test('the other slice at work beside it is left as it is', () => {
  const fx = landed();
  fx.openPr(61);
  fx.gate('g1-b', 'G1', 'docs');
  fx.returned('g1-b', 61);
  const docs = JSON.stringify(fx.job('docs'));
  assert.deepEqual(fx.after(), ['RETIRED', null]);
  assert.equal(JSON.stringify(fx.job('docs')), docs);
});

test('below the release whose readers know its facts, the finding waits and a proven gate still retires', () => {
  assert.deepEqual(landed({ minToolkit: BELOW, word: 'FAIL' }).after(), ['ASSIGNED', null]);
  assert.deepEqual(landed({ minToolkit: BELOW }).after(), ['RETIRED', null]);
});
