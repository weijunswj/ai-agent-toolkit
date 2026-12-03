'use strict';

// Gates on record (#1265 rows 1, 2, 5, 6): every gate kind goes through the one path (assign, return
// --record, return --consume), the sweep flags a gate GitHub shows that the state lacks
// (GATE_UNRECORDED) and an accepted plan nobody builds (PLAN_WITHOUT_BUILD), and one assignment may hold
// several sessions (gate-session --add), each closed on its own. Red on S4's head: none of it existed.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const START = Date.parse('2026-12-01T09:00:00Z');
const HOUR = 3600000;
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const HEAD = sha('5');
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: iso(START), checkSuite: { app: { databaseId: 15368 } }, isRequired: false }];
const verdict = (word, head = HEAD) => `Toolkit-G2: ${word} ${head} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER`;
const PLAN = 'https://github.com/acme/state-store/blob/abc1234/plans/5.md';

// Task #5 with open PR #50 at HEAD. `gate` and `history` set its gate and gate trail; `prCreated` and
// `issueCreated` date its PR and issue. Each pass runs at the fixture clock, which `at` moves.
function fixture({ gate = null, history = [], lifecycle = 'ACTIVE', review = null, prCreated = START - HOUR, issueCreated = START - 30 * 24 * HOUR, sessions = [] } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  let clock = START;
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(5, { parent: 421, createdAt: iso(issueCreated) });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(clock), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const doc = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(doc, { lifecycle, pr: { ...doc.pr, number: 50, state: 'OPEN', head: HEAD },
    ...(gate ? { gate: { role: gate.role, state: gate.state, session_id: null, assignment: { id: gate.assignment, role: gate.role }, route: null, returns: [] } } : {}),
    ...(review ? { review } : {}),
    private: { ...doc.private, ...(history.length ? { gate_history: history } : {}), ...(sessions.length ? { gate_sessions: sessions } : {}) } });
  store.write('child', 5, doc, { sha: null, previous: null });
  github.addPr(50, { head: HEAD, contexts: GREEN, branch: 'toolkit/5-work', body: 'Change.\n\nRefs #5', files: ['src/a.js'], createdAt: iso(prCreated) });
  github.mainContexts = GREEN;
  const fx = { github, store, binding };
  fx.at = ms => { clock = ms; github.clock = ms; };
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = () => store.read('child', 5).doc;
  fx.pass = (extra = {}) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(clock), ...extra }).run({ apply: true });
  fx.open = code => (fx.parent().attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)).map(entry => [entry.issue, entry.kind ?? null, entry.head ?? null]);
  fx.change = change => store.mutate('child', 5, { writer: controller, parentDoc: fx.parent(), change });
  return fx;
}

const accepted = (at, assignment = 'g0-5') => [{ assignment, role: 'G0', ended: 'CONSUMED', return_id: 'r0', verdict: 'ACCEPT', ...(at ? { at: iso(at) } : {}) }];

test('each gate kind (G0, G1, G2 and a G2 recheck) records its start and its result through the one path, and the sweep sees it on record', () => {
  const records = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-gate-records.cjs'));
  const parentDoc = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }] }), controller, {});
  let doc = state.claimDocument(state.newChild({ repository: 'acme/app', outcome: { issue: 5, class: 'COMMITTED', parent: 421, order: 1 } }), controller, { parentDoc });
  doc.pr = { ...doc.pr, number: 50, state: 'OPEN', head: HEAD };
  const run = (role, assignment, result, review) => {
    doc = state.assignGate(doc, { assignment, role, now: iso(START) });
    assert.deepEqual([doc.gate.role, doc.gate.state], [role, 'ASSIGNED'], `${assignment}: the start is on record`);
    assert.ok(doc.private.gate_sessions.some(entry => entry.assignment === assignment && entry.role === role), `${assignment}: its session entry opens`);
    doc = state.recordReturn(doc, { returnId: `${assignment}.r`, assignment, atHead: HEAD });
    doc = state.consumeReturn(doc, { returnId: `${assignment}.r`, verdict: result, writer: controller, parentDoc, liveHead: HEAD, review, now: iso(START + HOUR) });
    const ended = doc.private.gate_history.at(-1);
    assert.deepEqual([ended.assignment, ended.role, ended.ended, ended.verdict, ended.at], [assignment, role, 'CONSUMED', result, iso(START + HOUR)], `${assignment}: the result is on record`);
    assert.ok(records.hadRole(doc, role), `${assignment}: the sweep sees a ${role} on record`);
  };
  run('G0', 'g0-5', 'ACCEPT');
  run('G1', 'g1-5', 'REOPEN');
  run('G2', 'g2-5', 'REOPEN', { verdict: 'FAIL', head: HEAD, link: 'https://github.com/acme/app/pull/50#issuecomment-1' });
  assert.equal(doc.review.state, 'NOT_PASSED');
  run('G2', 'g2-5-recheck', 'ACCEPT', { verdict: 'PASS', head: HEAD, link: 'https://github.com/acme/app/pull/50#issuecomment-2' });
  assert.deepEqual(doc.review.verdicts.map(entry => [entry.head, entry.verdict]), [[HEAD, 'PASSED']], 'the recheck\'s PASS is the review on record');
});

test('T16 the first pass starts the check and raises nothing for older evidence', () => {
  const fx = fixture({ gate: { role: 'G1', state: 'ACTIVE', assignment: 'g1-5' }, history: accepted(START - 48 * HOUR) });
  fx.github.addComment(50, { body: verdict('PASS'), createdAt: iso(START - HOUR) });
  const report = fx.pass();
  assert.equal(fx.parent().private.gate_check_since, iso(START));
  assert.deepEqual(report.findings.filter(entry => entry.code === 'GATE_UNRECORDED'), []);
  fx.at(START + HOUR);
  fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [], 'a verdict from before the check started is never raised');
  assert.equal(fx.parent().private.gate_check_since, iso(START), 'the start stays where it was');
});

test('T15 G2: a verdict on a task still at G1 raises GATE_UNRECORDED at its head; an untrusted author raises nothing; recording the G2 clears it', () => {
  const fx = fixture({ gate: { role: 'G1', state: 'ACTIVE', assignment: 'g1-5' }, sessions: [{ assignment: 'g1-5', role: 'G1', at: iso(START - 2 * HOUR), host: null, session: null, closed_at: null }] });
  fx.pass();
  fx.at(START + HOUR);
  fx.github.addComment(50, { body: verdict('PASS'), createdAt: iso(START + HOUR), association: 'CONTRIBUTOR' });
  fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [], 'an account that cannot write here gives no verdict');
  fx.at(START + 2 * HOUR);
  fx.github.addComment(50, { body: verdict('PASS'), createdAt: iso(START + 2 * HOUR) });
  const report = fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [[5, 'G2', HEAD]]);
  assert.equal(report.findings.find(entry => entry.code === 'GATE_UNRECORDED').detail, 'a G2 PASS at 5555555 on PR #50 is not on record for this task');
  assert.ok(state.WORK_QUEUE_CODES.has('GATE_UNRECORDED'));
  const id = fx.parent().attention.find(entry => entry.code === 'GATE_UNRECORDED').id;
  assert.throws(() => state.answerFinding(JSON.parse(JSON.stringify(fx.parent())), { id, state: 'acknowledged', next: 'later', now: iso(START) }), { code: 'QUEUE_FINDING_NEEDS_ACTION' });
  // A controller reconcile (not a refresh pass) reads no verdicts, so it holds the finding as it is.
  fx.at(START + 3 * HOUR);
  fx.pass({ refreshFacts: false });
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [[5, 'G2', HEAD]], 'held, not resolved');
  fx.change(doc => state.assignGate(doc, { assignment: 'g2-5', role: 'G2', now: iso(START + 3 * HOUR) }));
  fx.at(START + 4 * HOUR);
  fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [], 'the G2 is on record');
});

test('T15 G1: a pull request opened after the check started on a task that never had a G1 raises GATE_UNRECORDED; assigning the G1 clears it', () => {
  const fx = fixture({ gate: { role: 'G0', state: 'RETIRED', assignment: 'g0-5' }, history: accepted(START), prCreated: START + HOUR });
  fx.pass();
  fx.at(START + 2 * HOUR);
  const report = fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [[5, 'G1', null]]);
  assert.equal(report.findings.find(entry => entry.code === 'GATE_UNRECORDED').detail, 'PR #50 opened with no G1 on record for this task');
  fx.change(doc => state.assignGate(doc, { assignment: 'g1-5', role: 'G1', now: iso(START + 2 * HOUR) }));
  fx.at(START + 3 * HOUR);
  fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), []);
});

test('T15 G0: a task opened after the check started whose handover file names a plan, with no G0 on record, raises GATE_UNRECORDED; assigning the G0 clears it', () => {
  const fx = fixture({ issueCreated: START + HOUR });
  fx.pass();
  const { HandoverKeeper } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-handover.cjs'));
  fx.at(START + 2 * HOUR);
  new HandoverKeeper({ context: { binding: fx.binding, transport: fx.github, repository: 'acme/app', store: fx.store }, now: () => iso(START + 2 * HOUR) }).write(5, { gate: 'G0', plan: PLAN });
  const report = fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), [[5, 'G0', null]]);
  assert.equal(report.findings.find(entry => entry.code === 'GATE_UNRECORDED').detail, `its handover file names a plan (${PLAN}) with no G0 on record for this task`);
  fx.change(doc => state.assignGate(doc, { assignment: 'g0-5', role: 'G0', now: iso(START + 2 * HOUR) }));
  fx.at(START + 3 * HOUR);
  fx.pass();
  assert.deepEqual(fx.open('GATE_UNRECORDED'), []);
});

test('T17 PLAN_WITHOUT_BUILD: an accepted G0 with no build is raised just after 24 hours, not before; a started G1 or a parked task clears it', () => {
  const fx = fixture({ gate: { role: 'G0', state: 'RETIRED', assignment: 'g0-5' }, history: accepted(START) });
  fx.at(START + 24 * HOUR - 60000);
  fx.pass();
  assert.deepEqual(fx.open('PLAN_WITHOUT_BUILD'), [], '23 hours 59 minutes');
  fx.at(START + 24 * HOUR + 60000);
  const report = fx.pass();
  assert.deepEqual(fx.open('PLAN_WITHOUT_BUILD'), [[5, null, null]]);
  assert.equal(report.findings.find(entry => entry.code === 'PLAN_WITHOUT_BUILD').detail, 'its G0 plan was accepted at 2026-12-01T09:00Z and no G1 has been assigned since');
  assert.ok(state.WORK_QUEUE_CODES.has('PLAN_WITHOUT_BUILD'));
  fx.change(doc => state.assignGate(doc, { assignment: 'g1-5', role: 'G1', now: iso(START + 25 * HOUR) }));
  fx.at(START + 25 * HOUR);
  fx.pass();
  assert.deepEqual(fx.open('PLAN_WITHOUT_BUILD'), [], 'a started G1');
  const parked = fixture({ gate: { role: 'G0', state: 'RETIRED', assignment: 'g0-5' }, history: accepted(START), lifecycle: 'PLANNED' });
  parked.at(START + 30 * HOUR);
  parked.pass();
  assert.deepEqual(parked.open('PLAN_WITHOUT_BUILD'), [], 'a parked task');
});

test('T17 an acceptance from before the trail kept times counts from the first pass that saw it, and says so', () => {
  const fx = fixture({ gate: { role: 'G0', state: 'RETIRED', assignment: 'g0-5' }, history: accepted(null) });
  fx.pass();
  assert.equal(fx.child().private.plan_seen_at, iso(START));
  fx.at(START + 25 * HOUR);
  const report = fx.pass();
  assert.deepEqual(fx.open('PLAN_WITHOUT_BUILD'), [[5, null, null]]);
  assert.equal(report.findings.find(entry => entry.code === 'PLAN_WITHOUT_BUILD').detail, 'its G0 plan was accepted first seen at 2026-12-01T09:00Z and no G1 has been assigned since');
  fx.change(doc => state.assignGate(doc, { assignment: 'g1-5', role: 'G1', now: iso(START + 25 * HOUR) }));
  fx.at(START + 26 * HOUR);
  fx.pass();
  assert.equal(fx.child().private.plan_seen_at, undefined, 'the stamp goes once the plan no longer waits');
});

test('a second builder session on one assignment is added without --replace, each is closed on its own, and the task stays IN PROGRESS while either is open', () => {
  const parentDoc = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }] }), controller, {});
  const outcome = parentDoc.outcomes[0];
  let doc = state.assignGate(state.newChild({ repository: 'acme/app', outcome }), { assignment: 'g1-5', role: 'G1', now: iso(START) });
  doc.lifecycle = 'ACTIVE';
  const first = 'local_00000000-0000-4000-8000-000000000001';
  const second = 'local_00000000-0000-4000-8000-000000000002';
  doc = state.recordGateSession(doc, { assignment: 'g1-5', host: 'claude-code', session: first, now: iso(START) });
  assert.throws(() => state.recordGateSession(doc, { assignment: 'g1-5', host: 'claude-code', session: second }), { code: 'GATE_SESSION_RECORDED' }, 'without --add it is a change of the one session');
  doc = state.recordGateSession(doc, { assignment: 'g1-5', host: 'claude-code', session: second, add: true, now: iso(START + HOUR) });
  assert.deepEqual(doc.private.gate_sessions.map(entry => [entry.assignment, entry.session, entry.closed_at]), [['g1-5', first, null], ['g1-5', second, null]]);
  assert.equal(state.recordGateSession(doc, { assignment: 'g1-5', host: 'claude-code', session: second, add: true }), null, 'the same session again is a no-op');
  assert.throws(() => state.recordGateSession(doc, { assignment: 'g1-5', closed: true }), { code: 'USAGE' }, 'two open sessions: name the one to close');
  const band = current => state.taskBand(outcome, current, state.boardFacts({ ...parentDoc, attention: [] }, new Map([[5, current]]), { now: START + 2 * HOUR, journals: new Map([[5, { assignment: 'g1-5', at: iso(START + 2 * HOUR - 60000) }]]) }));
  doc = state.recordGateSession(doc, { assignment: 'g1-5', closed: true, session: first, now: iso(START + 2 * HOUR) });
  assert.deepEqual(doc.private.gate_sessions.map(entry => Boolean(entry.closed_at)), [true, false]);
  assert.equal(band(doc).status, 'NOW · IN PROGRESS', 'the second session is still at work');
  assert.deepEqual(state.closeDueOf(doc).map(item => item.entry.session), [], 'the live assignment\'s sessions are not due to close');
  doc = state.recordGateSession(doc, { assignment: 'g1-5', closed: true, now: iso(START + 3 * HOUR) });
  assert.deepEqual(doc.private.gate_sessions.map(entry => Boolean(entry.closed_at)), [true, true], 'with one left open, --closed closes it');
  assert.notEqual(band(doc).status, 'NOW · IN PROGRESS', 'no session open');
  assert.throws(() => state.recordGateSession(state.assignGate(doc, { assignment: 'g2-5', role: 'G2', now: iso(START) }), { assignment: 'g1-5', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000003', add: true }),
    { code: 'GATE_STATE' }, 'only the live assignment takes another session');
});
