'use strict';

// Close due for finished gate sessions: `assign` and `reopen` open a gate session entry, the
// controller records the launch and the close with `gate-session`, and the sweep raises CLOSE_DUE
// (one per assignment, kind = its assignment ID) once an assignment is finished with nothing owed,
// until its close is recorded. Rows follow the #1225 G0 plan's close-due matrices (D rows for the
// sweep, G rows for the command).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const holderOrder = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const attentionCache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const owedCheck = require('../scripts/toolkit-owed-check-hook.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const HOUR = 3600 * 1000;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const sha = n => String(n).repeat(40).slice(0, 40);
const localId = n => `local_${String(n).repeat(8).slice(0, 8)}-aaaa-4bbb-8ccc-${String(n).repeat(12).slice(0, 12)}`;
const CHECKS = { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null };
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'close-due-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const NOW = '2026-11-23T10:00:00.000Z';
// The builder's pinned model, as a brief names it and as the app records it.
const PIN = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER.model;
const BUILDER = { model: PIN, recorded: `claude-${PIN.replace('.', '-')}` };
// Pure document steps, as the commands run them.
const assign = (doc, assignment, role, supersede = false) => state.assignGate(doc, { assignment, role, supersede, reason: supersede ? 'next gate' : null, now: NOW });
const launch = (doc, assignment, host = 'claude-code', session = host === 'claude-code' ? localId(assignment.length) : null) => state.recordGateSession(doc, { assignment, host, session, now: NOW });
const withReturn = (doc, returnId, atHead) => { doc.gate.returns.push({ return_id: returnId, verdict: null, consumed: false, epoch: doc.fence.epoch, assignment: doc.gate.assignment.id, at_head: atHead }); return doc; };
const setGate = (doc, gateState) => { doc.gate.state = gateState; return doc; };

// A programme under #421 whose tasks each get a state document from `build(newChild)`, and the PRs
// given ({ number, head, state, issue }), so a full refresh pass reads the same facts.
function fixture(tasks, prs = []) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = tasks.map((task, i) => ({ issue: task.issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const task of tasks) github.addIssue(task.issue, { parent: 421, body: 'Nearest child: none, a new area\n\n## DONE WHEN\n\n- [ ] The task is done.\n', state: task.state || 'open' });
  for (const pr of prs) github.addPr(pr.number, { head: pr.head, state: pr.state, merged: pr.state === 'MERGED', body: `Refs #${pr.issue}` });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  tasks.forEach((task, i) => {
    const doc = state.newChild({ repository, outcome: catalogue[i] });
    store.write('child', task.issue, task.build ? task.build(doc) : doc, { sha: null, previous: null });
  });
  // Gate starts on several tasks: this computer has 9 lanes, Toolkit's default.
  const fx = { github, store, binding, lanesHome: laneSettingsHome({ repository, directory: tmp() }) };
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = issue => store.read('child', issue).doc;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: fx.attentionDir || tmp(), userStateDir: fx.userStateDir || tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = (argv, { json = true, writer = true, session = controller.session, environment = null } = {}) => {
    fx.output = '';
    const deps = fx.deps();
    if (environment) deps.environment = environment;
    try {
      cli.main([...argv, ...(writer ? ['--session', session, '--controller'] : []), ...(json ? ['--json'] : [])], deps);
      return { result: json ? JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)) : fx.output, error: null };
    } catch (error) { return { result: null, error }; }
  };
  fx.reconciler = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() });
  fx.pass = () => fx.reconciler().run({ apply: true });
  fx.due = () => (fx.parent().attention || []).filter(entry => entry.code === 'CLOSE_DUE' && ['new', 'acknowledged'].includes(entry.state)).map(entry => `#${entry.issue} ${entry.kind}`).sort();
  return fx;
}

// ---- the steps printed after a build's hand-over (#1808 row 179) ----------------------------------

test('red-first (#1808 row 179): the steps printed after a hand-over are taken by the programme wherever the task stands, each refused one with what to do in its place', () => {
  const { reviewSteps } = require('../scripts/toolkit-owed-parked-gates.cjs');
  const text = reviewSteps(args => `programme.cjs ${args}`, 'claude-code');
  const [H1, H2] = [sha('a1'), sha('b2')];
  const [, record, assignIt, reopenIt, name] = /1\) record its return: `([^`]+)`.*2\) Assign its review: `([^`]+)`.*Where its last review was accepted, that is refused too, so run this in its place: `([^`]+)`.*3\) [^`]*`([^`]+)`/s.exec(text);
  assert.match(text, /where that is refused, since its fix order was only a message or nothing was recorded for it, leave this step out/);
  // A task at `start`, then the steps with their blanks filled in, as a controller runs them: each one's refusal, or 'ok'.
  const follow = (start, { build = 'g1-30-a', head = H1, holds = true } = {}) => {
    const fx = fixture([{ issue: 30, build: start }], [{ number: 300, head, state: 'OPEN', issue: 30 }]);
    const blanks = { '<n>': '30', '<return_id>': 'g1-30-r9', '<its assignment id>': build, '<full head SHA>': head, "<the review's id>": 'g2-30-9', '<why>': 'handed-over', '<its session_id>': localId(9), '<your writer name>': controller.session };
    const run = line => (({ error }) => (error ? error.code : 'ok'))(fx.run((holds ? line : line.replace(' --supersede --reason <why>', '')).replace('programme.cjs ', '').replace(/<[^>]+>/g, blank => blanks[blank]).split(' '), { writer: false }));
    const said = [run(record), run(assignIt)];
    if (said[1] !== 'ok') said.push(run(reopenIt));
    said.push(run(name));
    const { gate } = fx.child(30);
    assert.deepEqual([gate.role, gate.state, gate.assignment.id], ['G2', 'ASSIGNED', 'g2-30-9'], 'the review holds the job at the end');
    return said.join();
  };
  const built = doc => launch(assign(doc, 'g1-30-a', 'G1'), 'g1-30-a');
  const reviewed = doc => launch(assign(withReturn(built(doc), 'g1-30-r1', H1), 'g2-30-1', 'G2', true), 'g2-30-1');
  for (const [where, found, right] of [
    ['no return recorded yet', follow(built), 'ok,ok,ok'],
    ['its return waits already', follow(doc => setGate(withReturn(built(doc), 'g1-30-r9', H1), 'SUBMITTED')), 'ok,ok,ok'],
    ['a fix round that was assigned', follow(doc => launch(assign(withReturn(reviewed(doc), 'g2-30-1-r1', H1), 'g1-30-b', 'G1', true), 'g1-30-b'), { build: 'g1-30-b', head: H2 }), 'ok,ok,ok'],
    ['a fix order sent only as a message', follow(doc => setGate(withReturn(reviewed(doc), 'g2-30-1-r1', H1), 'SUBMITTED'), { head: H2 }), 'STALE_ASSIGNMENT,ok,ok'],
    ['its last review accepted', follow(doc => setGate(reviewed(doc), 'RETIRED'), { head: H2 }), 'STALE_ASSIGNMENT,GATE_STATE,ok,ok'],
    ['nothing recorded for it', follow(doc => doc, { holds: false }), 'STALE_ASSIGNMENT,ok,ok'],
    ['its build stopped before', follow(doc => state.interruptGate(built(doc), { reason: 'stopped' }), { holds: false }), 'STALE_ASSIGNMENT,ok,ok'],
  ]) assert.equal(found, right, where);
});

// The sweep matrix: each task one row; the expected list names the rows that raise CLOSE_DUE.
function matrix() {
  const H = { d6: sha(6), d7: sha(7), d8: sha(8), d9a: sha('9a'), d9b: sha('9b'), d10: sha('a1') };
  const tasks = [
    { issue: 101, build: doc => launch(assign(doc, 'd1', 'G1'), 'd1') },                                            // D1 live
    { issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') },                         // D2 accepted
    { issue: 103, build: doc => setGate(launch(assign(doc, 'd3', 'G0'), 'd3'), 'WAITING_OWNER') },                   // D3 still live
    { issue: 104, build: doc => assign(launch(assign(doc, 'd4a', 'G0'), 'd4a'), 'd4b', 'G1', true) },                // D4 superseded
    { issue: 105, build: doc => assign(setGate(launch(assign(doc, 'd5', 'G2'), 'd5'), 'RETIRED'), 'd5b', 'G1') },     // D5 slot moved on
    // D6: a G1 superseded by its G2 while its PR is open.
    { issue: 106, build: doc => assign(withReturn(launch(assign(Object.assign(doc, { pr: { number: 61, state: 'OPEN', head: H.d6, checks: CHECKS } }), 'd6', 'G1'), 'd6'), 'd6.r1', H.d6), 'd6g2', 'G2', true) },
    // D7: its PR merged, UAT owed there, the agent's UAT not handed on.
    { issue: 107, build: doc => assign(withReturn(launch(assign(Object.assign(doc, { pr: { number: 71, state: 'MERGED', head: H.d7, checks: CHECKS }, uat: { state: 'PENDING', at_head: H.d7 } }), 'd7', 'G1'), 'd7'), 'd7.r1', H.d7), 'd7g2', 'G2', true) },
    // D8: as D7 with the agent's UAT PASSED there.
    { issue: 108, build: doc => assign(withReturn(launch(assign(Object.assign(doc, { pr: { number: 81, state: 'MERGED', head: H.d8, checks: CHECKS }, uat: { state: 'PENDING', at_head: H.d8 },
      private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: H.d8, evidence: 'evidence/uat/REPORT.md' } } }), 'd8', 'G1'), 'd8'), 'd8.r1', H.d8), 'd8g2', 'G2', true) },
    // D9: one PR closed unmerged, the other merged.
    { issue: 109, build: doc => assign(withReturn(withReturn(launch(assign(Object.assign(doc, { pr: { number: 92, state: 'MERGED', head: H.d9b, checks: CHECKS },
      prs: [{ number: 91, state: 'CLOSED', merge_sha: null }], private: { ...doc.private, pr_heads: [{ pr: 91, head: H.d9a }, { pr: 92, head: H.d9b }] } }), 'd9', 'G1'), 'd9'), 'd9.r1', H.d9a), 'd9.r2', H.d9b), 'd9g2', 'G2', true) },
    // D10: its PR still open, a later G1 on the task took over.
    { issue: 110, build: doc => launch(assign(withReturn(launch(assign(Object.assign(doc, { pr: { number: 111, state: 'OPEN', head: H.d10, checks: CHECKS } }), 'd10a', 'G1'), 'd10a'), 'd10a.r1', H.d10), 'd10b', 'G1', true), 'd10b', 'claude-code', localId(10)) },
    { issue: 111, build: doc => state.interruptGate(launch(assign(doc, 'd11', 'G1'), 'd11'), { reason: 'session lost' }) },   // D11
    { issue: 113, build: doc => Object.assign(doc, { gate: { ...doc.gate, role: 'G0', state: 'RETIRED', assignment: { id: 'd13', role: 'G0' } } }) }, // D13 before C1
    { issue: 114, build: doc => setGate(assign(doc, 'd14', 'G0'), 'RETIRED') },                                      // D14 not recorded
    { issue: 115, build: doc => setGate(launch(assign(doc, 'd15', 'G0'), 'd15', 'codex-exec', 'run-0123456789'), 'RETIRED') }, // D15
  ];
  const prs = [
    { number: 61, head: H.d6, state: 'OPEN', issue: 106 }, { number: 71, head: H.d7, state: 'MERGED', issue: 107 }, { number: 81, head: H.d8, state: 'MERGED', issue: 108 },
    { number: 91, head: H.d9a, state: 'CLOSED', issue: 109 }, { number: 92, head: H.d9b, state: 'MERGED', issue: 109 }, { number: 111, head: H.d10, state: 'OPEN', issue: 110 },
  ];
  return { tasks, prs, expected: ['#102 d2', '#104 d4a', '#105 d5', '#108 d8', '#109 d9', '#110 d10a', '#111 d11', '#114 d14'].sort() };
}

test('C-1: assign and reopen each open one gate session entry with its time; older children load unchanged', () => {
  const doc = state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED', parent: 421, order: 1 } });
  assert.deepEqual(state.validateChild(doc), [], 'a child with no gate_sessions loads');
  const one = assign(doc, 'a1', 'G0');
  assert.deepEqual(one.private.gate_sessions, [{ assignment: 'a1', role: 'G0', at: NOW, host: null, session: null, closed_at: null }]);
  assert.equal(assign(one, 'a1', 'G0'), null, 'a repeated assign is a no-op and adds no entry');
  const reopened = state.reopenGate(setGate(one, 'RETIRED'), { reason: 'correction', assignment: 'a2', now: NOW });
  assert.deepEqual(reopened.private.gate_sessions.map(entry => [entry.assignment, entry.role]), [['a1', 'G0'], ['a2', 'G0']]);
  assert.deepEqual(state.validateChild(reopened), []);
  // D18: past the limit the oldest closed entry goes first, then the oldest open one.
  let many = assign(doc, 'b0', 'G0');
  many = state.recordGateSession(many, { assignment: 'b0', closed: true, now: NOW });
  for (let n = 1; n < state.GATE_SESSIONS_LIMIT; n += 1) many = assign(setGate(many, 'INTERRUPTED'), `b${n}`, 'G0');
  const full = assign(setGate(many, 'INTERRUPTED'), 'b20', 'G0');
  assert.equal(full.private.gate_sessions.length, state.GATE_SESSIONS_LIMIT);
  assert.equal(full.private.gate_sessions.some(entry => entry.assignment === 'b0'), false, 'the closed entry left first');
  const past = assign(setGate(full, 'INTERRUPTED'), 'b21', 'G0');
  assert.equal(past.private.gate_sessions[0].assignment, 'b2', 'then the oldest open one');
});

test('C-1 D18: assign reports the gate session entries it pushed out, and their findings resolve', () => {
  const fx = fixture([{ issue: 30, build: doc => {
    let next = doc;
    for (let n = 0; n < state.GATE_SESSIONS_LIMIT; n += 1) next = assign(setGate(next, n ? 'INTERRUPTED' : next.gate.state), `e${n}`, 'G0');
    return setGate(next, 'INTERRUPTED');
  } }]);
  fx.pass();
  assert.equal(fx.due().length, state.GATE_SESSIONS_LIMIT);
  const out = fx.run(['assign', '--issue', '30', '--role', 'G0', '--assignment', 'e20']);
  assert.equal(out.error, null, out.error?.message);
  assert.deepEqual(out.result.dropped_gate_sessions, ['e0']);
  assert.match(out.result.gate_sessions_note, /e0 left it/);
  fx.pass();
  assert.equal(fx.due().includes('#30 e0'), false, 'the dropped entry\'s finding resolved');
});

test('C-3, C-5, C-6, C-7, C-9: a full pass raises CLOSE_DUE exactly where the sweep matrix says, one per assignment', () => {
  const { tasks, prs, expected } = matrix();
  tasks.push({ issue: 117, state: 'closed', build: doc => setGate(launch(assign(doc, 'd17', 'G0'), 'd17'), 'RETIRED') }); // D17
  const fx = fixture(tasks, prs);
  fx.pass();
  assert.deepEqual(fx.due(), [...expected, '#117 d17'].sort());
  const ids = new Set((fx.parent().attention || []).filter(entry => entry.code === 'CLOSE_DUE').map(entry => entry.id));
  assert.equal(ids.size, expected.length + 1, 'one finding ID per assignment');
  const d2 = fx.parent().attention.find(entry => entry.kind === 'd2');
  assert.equal(d2.id, state.findingId('reconcile', 'CLOSE_DUE', 102, null, 'd2'));
  assert.deepEqual(fx.parent().private.close_due[d2.id], { host: 'claude-code', session: localId(2) }, 'the parent private part names the session');
  const d14 = fx.parent().attention.find(entry => entry.kind === 'd14');
  assert.deepEqual(fx.parent().private.close_due[d14.id], { host: null, session: null });
  assert.equal(JSON.stringify(fx.parent().attention).includes('local_'), false, 'no session in the findings');
  // A second pass changes nothing.
  const before = JSON.stringify(fx.parent().attention);
  fx.pass();
  assert.equal(JSON.stringify(fx.parent().attention), before);
});

test('C-3 detail: a recorded session names its host; an unrecorded one says to find it by the assignment ID', () => {
  const fx = fixture([
    { issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') },
    { issue: 114, build: doc => setGate(assign(doc, 'd14', 'G0'), 'RETIRED') },
  ]);
  const report = fx.pass();
  const details = report.findings.filter(finding => finding.code === 'CLOSE_DUE').map(finding => finding.detail).sort();
  assert.deepEqual(details, [
    'G0 assignment d14 on #114 is finished (accepted); its session was not recorded: find it by the assignment ID or title',
    'G0 assignment d2 on #102 is finished (accepted); close its claude-code session',
  ]);
  assert.equal(JSON.stringify(report).includes('local_'), false, 'the pass report carries no session ID');
});

test('C-4: --closed resolves the finding on the next pass and prunes the parent\'s session copy (D12)', () => {
  const fx = fixture([{ issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') }]);
  fx.pass();
  assert.deepEqual(fx.due(), ['#102 d2']);
  const closed = fx.run(['gate-session', '--issue', '102', '--assignment', 'd2', '--closed']);
  assert.equal(closed.error, null, closed.error?.message);
  assert.match(fx.child(102).private.gate_sessions[0].closed_at, /^\d{4}-/);
  fx.pass();
  assert.deepEqual(fx.due(), []);
  assert.deepEqual(fx.parent().private.close_due, {}, 'pruned with the finding');
});

test('C-8: a task whose document the pass cannot read keeps its CLOSE_DUE as it stands (D16)', () => {
  const fx = fixture([{ issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') }]);
  fx.pass();
  const id = fx.parent().attention.find(entry => entry.code === 'CLOSE_DUE').id;
  const reconciler = fx.reconciler();
  const findings = [];
  reconciler.diffCloseDue(fx.parent(), new Map(), { issues: new Map() }, null, findings);
  assert.deepEqual(findings, [], 'nothing raised for an unread task');
  assert.deepEqual(reconciler.closeDueHolds, [id], 'its finding is held');
});

test('C-2: the gate-session command rows G1 to G9 through programme.cjs', () => {
  const fx = fixture([{ issue: 30 }]);
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']).error, null);
  const record = (...extra) => fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', ...extra]);
  // G1 recorded, G2 the same again is a no-op.
  assert.equal(record('--host', 'claude-code', '--host-session', localId(1)).error, null);
  assert.deepEqual(fx.child(30).private.gate_sessions[0], { assignment: 'g1', role: 'G1', at: fx.child(30).private.gate_sessions[0].at, host: 'claude-code', session: localId(1), closed_at: null });
  const again = record('--host', 'claude-code', '--host-session', localId(1));
  assert.equal(again.error, null);
  assert.equal(again.result.outcome, 'NOOP');
  // G3 other values refused, naming the host and never the ID; G4 with --replace --reason.
  const other = record('--host', 'claude-code', '--host-session', localId(2));
  assert.equal(other.error?.code, 'GATE_SESSION_RECORDED');
  assert.match(other.error.message, /already has its claude-code session recorded/);
  assert.equal(other.error.message.includes(localId(1)), false);
  assert.equal(record('--host', 'claude-code', '--host-session', localId(2), '--replace', '--reason', 'relaunched').error, null);
  assert.equal(fx.child(30).private.gate_sessions[0].session, localId(2));
  assert.equal(fx.child(30).private.gate_sessions[0].reason, 'relaunched');
  // G5 closed, G6 closed again is a no-op.
  assert.equal(record('--closed').error, null);
  assert.equal(record('--closed').result.outcome, 'NOOP');
  // G7 an assignment with no entry.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'nope', '--closed']).error?.code, 'STALE_ASSIGNMENT');
  // G9 another session, and a launcher-started executor.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--closed'], { session: 'someone-else' }).error?.code, 'STALE_WRITER');
  const executor = fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--closed'], { environment: { TOOLKIT_GATE_ROLE: 'G1' } });
  assert.equal(executor.error?.code, 'USAGE');
  assert.match(executor.error.message, /executor/);
  // Usage: exactly one of --host or --closed.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1']).error?.code, 'USAGE');
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--closed', '--host', 'claude-code']).error?.code, 'USAGE');
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G2', '--assignment', 'g2', '--closed']).error?.code, 'USAGE', '--closed goes with gate-session only');
});

test('C-2: the controller\'s own session is never recorded as a gate session', () => {
  const fx = fixture([{ issue: 30 }]);
  fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']);
  const own = fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'codex-app', '--host-session', controller.session]);
  assert.equal(own.error?.code, 'ROLE_REFUSED');
  assert.match(own.error.message, /controller session/);
  // The calling session's own desktop ID (never held in state) is refused too, and nothing is recorded.
  const self = fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'claude-code', '--host-session', localId(9)], { environment: { CLAUDE_CODE_HOST_SESSION_ID: localId(9) } });
  assert.equal(self.error?.code, 'ROLE_REFUSED');
  assert.equal(self.error.message.includes(localId(9)), false, 'the refusal never prints the ID');
  assert.equal(fx.child(30).private.gate_sessions[0].session, null);
  // Another session's ID is still recorded from the same calling session.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'claude-code', '--host-session', localId(8)], { environment: { CLAUDE_CODE_HOST_SESSION_ID: localId(9) } }).error, null);
  assert.equal(fx.child(30).private.gate_sessions[0].session, localId(8));
});

test('C-2: G8, a lane that does not hold the child is refused; G11 a holder order runs gate-session', () => {
  assert.deepEqual(holderOrder.OPS['gate-session'], { required: ['issue', 'assignment'], optional: ['host', 'host-session', 'closed', 'seen', 'replace', 'reason'] });
  const order = ops => ({ schema: holderOrder.SCHEMA, order_id: 'order-1', parent_issue: 421, holder_session: controller.session, epoch: 1, expires_at: new Date(Date.now() + HOUR).toISOString(), record: 'INT-TK421-1', ops });
  assert.doesNotThrow(() => holderOrder.validateOrder(order([{ command: 'gate-session', issue: 30, assignment: 'g1', host: 'claude-code', 'host-session': localId(1) }])));
  assert.doesNotThrow(() => holderOrder.validateOrder(order([{ command: 'gate-session', issue: 30, assignment: 'g1', closed: true }])));
  assert.throws(() => holderOrder.validateOrder(order([{ command: 'gate-session', issue: 30, assignment: 'g1' }])), /exactly one of host, seen or closed/);
  assert.throws(() => holderOrder.validateOrder(order([{ command: 'gate-session', issue: 30, assignment: 'g1', closed: 'yes' }])), /closed as true or false/);
  // The run: a holder order's write goes through the same command.
  const fx = fixture([{ issue: 30 }]);
  fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']);
  const file = path.join(tmp(), 'order.json');
  const parent = fx.parent();
  fs.writeFileSync(file, JSON.stringify({ ...order([{ command: 'gate-session', issue: 30, assignment: 'g1', host: 'claude-code', 'host-session': localId(1) }]),
    epoch: parent.fence.epoch, expires_at: new Date(fx.github.clock + HOUR).toISOString() }));
  fx.output = '';
  cli.main(['run-order', '--order', file, '--session', controller.session, '--json'], { ...fx.deps(), orderClock: () => fx.github.clock });
  assert.equal(fx.child(30).private.gate_sessions[0].session, localId(1), fx.output);
  // G8: the same writer check as assign (requireGateWriter): a lane that does not hold the child is refused.
  const lane = fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--closed', '--prefix', 'INT-TK999-'], { session: 'lane-1' });
  assert.ok(lane.error, 'a lane that does not hold the child is refused');
});

// The turn-end owed check reads what gate-session accepted from this computer's cache, so the cache
// holds every accepted result, however the command was run, and nothing a refusal left behind.
test('C-2: an accepted gate-session is kept in this computer\'s cache; a refused or rehearsed one is not', () => {
  const fx = fixture([{ issue: 30 }]);
  fx.attentionDir = tmp();
  const kept = () => attentionCache.readGateSessions('acme/app', { attentionDir: fx.attentionDir }).map(({ issue, assignment, sessions, closed }) => ({ issue, assignment, sessions, closed }));
  const hash = n => attentionCache.gateSessionHash(localId(n));
  const record = (...extra) => fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', ...extra]);
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']).error, null);
  // assign keeps the assignment with no session (#1467 R2), so a launch never tried is seen at the turn end.
  const assigned = [{ issue: 30, assignment: 'g1', sessions: [], closed: false }];
  assert.deepEqual(kept(), assigned, 'assign records no session');
  // Refused: no entry, not the writer, the controller's own session, a bad ID.
  assert.ok(fx.run(['gate-session', '--issue', '30', '--assignment', 'nope', '--host', 'claude-code', '--host-session', localId(1)]).error);
  assert.ok(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'claude-code', '--host-session', localId(1)], { session: 'someone-else' }).error);
  assert.ok(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'claude-code', '--host-session', localId(9)], { environment: { CLAUDE_CODE_HOST_SESSION_ID: localId(9) } }).error);
  assert.ok(record('--host', 'claude-code', '--host-session', 'not-an-id').error);
  assert.deepEqual(kept(), assigned);
  assert.equal(record('--host', 'claude-code', '--host-session', localId(1)).error, null);
  assert.deepEqual(kept(), [{ issue: 30, assignment: 'g1', sessions: [hash(1)], closed: false }]);
  // A refused change leaves the record as it was; the accepted replacement becomes the current session.
  assert.ok(record('--host', 'claude-code', '--host-session', localId(2)).error);
  assert.deepEqual(kept()[0].sessions, [hash(1)]);
  assert.equal(record('--host', 'claude-code', '--host-session', localId(2), '--replace', '--reason', 'relaunched').error, null);
  assert.deepEqual(kept()[0].sessions, [hash(1), hash(2)]);
  // A no-op is accepted too: on a computer whose cache lost the record, the same command restores it.
  fx.attentionDir = tmp();
  assert.equal(record('--host', 'claude-code', '--host-session', localId(2)).result.outcome, 'NOOP');
  assert.deepEqual(kept(), [{ issue: 30, assignment: 'g1', sessions: [hash(2)], closed: false }]);
  // The close keeps the session, so an archived session is matched to its closed assignment.
  fx.attentionDir = tmp();
  assert.equal(record('--closed').error, null);
  assert.deepEqual(kept(), [{ issue: 30, assignment: 'g1', sessions: [hash(2)], closed: true }]);
  // A holder order: its dry run keeps nothing, its run keeps the record. The builder's READY is recorded
  // first: a G2 never takes over a builder that has not returned (READY_NOT_RECORDED).
  assert.equal(fx.run(['return', '--issue', '30', '--record', 'g1.r1', '--assignment', 'g1']).error, null);
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G2', '--assignment', 'g2', '--supersede', '--reason', 'next']).error, null);
  const file = path.join(tmp(), 'order.json');
  const order = { schema: holderOrder.SCHEMA, order_id: 'order-2', parent_issue: 421, holder_session: controller.session, record: 'INT-TK421-1', epoch: fx.parent().fence.epoch,
    expires_at: new Date(fx.github.clock + HOUR).toISOString(), ops: [{ command: 'gate-session', issue: 30, assignment: 'g2', host: 'claude-code', 'host-session': localId(3) }] };
  fs.writeFileSync(file, JSON.stringify(order));
  const run = (...extra) => { fx.output = ''; cli.main(['run-order', '--order', file, '--session', controller.session, '--json', ...extra], { ...fx.deps(), orderClock: () => fx.github.clock }); };
  run('--dry-run');
  // g1's closed record and g2's assignment, which the dry run left with no session.
  assert.deepEqual(kept().map(entry => `${entry.assignment} ${entry.sessions.length}`).sort(), ['g1 1', 'g2 0']);
  // End to end: the owed check lists the launch until that run records it, and the archive until its close is.
  const owed = transcript => owedCheck.owedList({ repository: 'acme/app', transcript, cache: { net: [] }, cacheModule: attentionCache, env: {}, deps: { attentionDir: fx.attentionDir } }).items.map(item => item.key);
  const launched = { launches: [{ session: localId(3), gate: 'G2', title: 'Review', held: false, assignment: 'g2' }] };
  assert.deepEqual(owed(launched), [`record:${localId(3)}`]);
  run();
  assert.deepEqual(kept().find(entry => entry.assignment === 'g2'), { issue: 30, assignment: 'g2', sessions: [hash(3)], closed: false });
  assert.deepEqual(owed(launched), []);
  assert.deepEqual(owed({ launches: [], archiveCalls: new Map([[localId(3), { archived: true, at: Date.now(), archivedAt: Date.now() }]]) }), ['closed:g2']);
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g2', '--closed']).error, null);
  assert.deepEqual(owed({ launches: [], archiveCalls: new Map([[localId(3), { archived: true, at: Date.now(), archivedAt: Date.now() }]]) }), []);
});

// #1467 row 73 (PR 1877 G2 L5): a close the task's state can no longer take (it keeps the newest gate
// sessions only, and older assignments have none) answers STALE_ASSIGNMENT. Before, nothing closed this
// computer's own record, so the owed check listed it daily for 30 days.
test('row 73: a close answered STALE_ASSIGNMENT closes this computer\'s own record; a refused writer closes nothing', () => {
  const fx = fixture([{ issue: 30 }]);
  fx.attentionDir = tmp();
  const options = { attentionDir: fx.attentionDir };
  const kept = assignment => attentionCache.readGateSessions('acme/app', options).find(entry => entry.assignment === assignment);
  assert.equal(attentionCache.writeGateSession('acme/app', { issue: 30, assignment: 'dropped', host: 'claude-code', session: localId(5) }, options), true);
  assert.equal(kept('dropped').closed, false);
  // Not the writer: refused before the state is read, so nothing here is closed.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'dropped', '--closed'], { session: 'someone-else' }).error?.code, 'STALE_WRITER');
  assert.equal(kept('dropped').closed, false);
  const stale = fx.run(['gate-session', '--issue', '30', '--assignment', 'dropped', '--closed']);
  assert.equal(stale.error?.code, 'STALE_ASSIGNMENT');
  assert.match(stale.error.message, / This computer's record of it is closed, so it needs nothing more\.$/);
  assert.deepEqual(kept('dropped'), { ...kept('dropped'), closed: true, sessions: [attentionCache.gateSessionHash(localId(5))], host: 'claude-code' });
  // A record this computer never had stays unrecorded; only --closed closes one.
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'never', '--closed']).error?.code, 'STALE_ASSIGNMENT');
  assert.equal(kept('never'), undefined);
  assert.equal(attentionCache.writeGateSession('acme/app', { issue: 30, assignment: 'open', host: null }, options), true);
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'open', '--host', 'claude-code', '--host-session', localId(6)]).error?.code, 'STALE_ASSIGNMENT');
  assert.equal(kept('open').closed, false);
});

// #1467 R2 (rows 4 and 15): assign and reopen keep the assignment on this computer with no host, so the
// turn-end owed check lists one never launched after 30 minutes; a launch named in the chat owes its record
// instead, and an assignment that ends before any launch (interrupt, a successor over it) is closed here.
// Red on main: assign and reopen kept nothing, so the owed check had no record of a launch never tried.
test('red-first (#1467 R2): assign and reopen keep the assignment here with no host; one ended before its launch is closed here', () => {
  const fx = fixture([{ issue: 30 }, { issue: 31, build: doc => setGate(launch(assign(doc, 'd1', 'G0'), 'd1'), 'RETIRED') }, { issue: 32 }]);
  fx.attentionDir = tmp();
  const kept = () => attentionCache.readGateSessions('acme/app', { attentionDir: fx.attentionDir })
    .map(({ issue, assignment, host, sessions, closed }) => ({ issue, assignment, host, sessions: sessions.length, closed })).sort((a, b) => a.issue - b.issue || a.assignment.localeCompare(b.assignment));
  const owed = (minutes, launches = []) => owedCheck.owedList({ repository: 'acme/app', transcript: { launches }, cache: { net: [] }, cacheModule: attentionCache, env: {},
    deps: { attentionDir: fx.attentionDir, nowMs: start + minutes * 60000 } }).items.map(item => item.key).sort();
  const start = fx.github.clock;
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']).error, null);
  assert.equal(fx.run(['reopen', '--issue', '31', '--reason', 'a correction', '--assignment', 'd2', '--queue-skip', 'INT-TEST-1']).error, null);
  assert.deepEqual(kept(), [{ issue: 30, assignment: 'g1', host: null, sessions: 0, closed: false }, { issue: 31, assignment: 'd2', host: null, sessions: 0, closed: false }]);
  assert.deepEqual(owed(29), []);
  assert.deepEqual(owed(31), ['unlaunched:30:g1', 'unlaunched:31:d2']);
  // A repeated order keeps the time it was first given.
  fx.github.clock += 20 * 60000;
  assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1']).result.outcome, 'NOOP');
  assert.deepEqual(owed(31), ['unlaunched:30:g1', 'unlaunched:31:d2']);
  // A launch this chat named owes its record instead, and the record clears it.
  assert.deepEqual(owed(31, [{ session: localId(1), gate: 'G1', title: 'Build', held: false, assignment: 'g1' }]), [`record:${localId(1)}`, 'unlaunched:31:d2']);
  assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1', '--host', 'claude-code', '--host-session', localId(1)]).error, null);
  assert.deepEqual(owed(31), ['unlaunched:31:d2']);
  // Stopped before its launch: an interrupt, or a successor assigned over it, closes it here; the live one stays.
  assert.equal(fx.run(['interrupt', '--issue', '31', '--reason', 'not needed']).error, null);
  assert.equal(fx.run(['assign', '--issue', '31', '--role', 'G0', '--assignment', 'p1', '--queue-skip', 'INT-TEST-1']).error, null);
  assert.equal(fx.run(['assign', '--issue', '31', '--role', 'G0', '--assignment', 'p2', '--supersede', '--reason', 'replanned']).error, null);
  assert.deepEqual(owed(120), ['unlaunched:31:p2']);
  assert.deepEqual(kept().filter(entry => entry.closed).map(entry => entry.assignment), ['d2', 'p1']);
  assert.equal(kept().find(entry => entry.assignment === 'g1').host, 'claude-code', 'a launched record is never closed by an end it did not record');
});

test('C-10: CLOSE_DUE acks up to 24 h, falls due again after, and is never disposed', () => {
  const fx = fixture([{ issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') }]);
  fx.pass();
  const id = fx.parent().attention.find(entry => entry.code === 'CLOSE_DUE').id;
  const now = new Date(fx.github.clock).toISOString();
  const doc = fx.parent();
  const over = new Date(fx.github.clock + 25 * HOUR).toISOString();
  assert.throws(() => state.answerFinding(doc, { id, state: 'acknowledged', next: 'the owner reads it first', due: over, now }), /at most 24 hours ahead for CLOSE_DUE/);
  assert.throws(() => state.answerFinding(doc, { id, state: 'disposed', reason: 'keep it', now }), error => error.code === 'FINDING_NO_DISPOSE' && /gate-session/.test(error.message));
  const acked = state.answerFinding(doc, { id, state: 'acknowledged', next: 'the owner reads it first', due: new Date(fx.github.clock + 24 * HOUR).toISOString(), now });
  assert.equal(acked.attention.find(item => item.id === id).state, 'acknowledged');
  const later = new Date(fx.github.clock + 25 * HOUR).toISOString();
  const callout = state.netCallout(acked.attention, later);
  assert.deepEqual(callout.entries.map(item => [item.code, item.state]), [['CLOSE_DUE', 'overdue']], 'past due it is in the callout');
});

test('C-11: attention shows the host and session beside each CLOSE_DUE; the session-start cache holds no session', () => {
  const fx = fixture([
    { issue: 102, build: doc => setGate(launch(assign(doc, 'd2', 'G0'), 'd2'), 'RETIRED') },
    { issue: 114, build: doc => setGate(launch(assign(doc, 'd14', 'G0'), 'd14', 'codex-app', null), 'RETIRED') },
  ]);
  fx.pass();
  const deps = fx.deps();
  fx.output = '';
  cli.main(['attention', '--json'], deps);
  const json = JSON.parse(fx.output);
  const due = json.findings.filter(entry => entry.code === 'CLOSE_DUE').map(entry => [entry.issue, entry.kind, entry.host, entry.session]).sort();
  assert.deepEqual(due, [[102, 'd2', 'claude-code', localId(2)], [114, 'd14', 'codex-app', null]]);
  fx.output = '';
  cli.main(['attention'], deps);
  assert.match(fx.output, new RegExp(`CLOSE_DUE d2 #102: Controller: .*\\n  Session: claude-code ${localId(2)}`));
  assert.match(fx.output, /CLOSE_DUE d14 #114: .*\n {2}Session: codex-app, no session ID recorded: find it by the assignment ID or title/);
  const cache = fs.readdirSync(deps.attentionDir).map(name => fs.readFileSync(path.join(deps.attentionDir, name), 'utf8')).join('\n');
  assert.ok(cache.length > 0, 'the cache was written');
  assert.equal(cache.includes('local_'), false, 'no session in the cache');
});

test('C-12: a recorded host session copied into a public field is refused, on the child and on the parent', () => {
  const child = launch(assign(state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED', parent: 421, order: 1 } }), 'g1', 'G1'), 'g1', 'claude-code', localId(1));
  assert.doesNotThrow(() => state.publicView('child', child));
  assert.throws(() => state.publicView('child', { ...child, next_action: `Controller: archive ${localId(1)}` }), /raw session ID is in the public part/);
  const parent = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }] }), controller, {});
  const id = state.findingId('reconcile', 'CLOSE_DUE', 30, null, 'g1');
  const withDue = { ...parent, private: { ...parent.private, close_due: { [id]: { host: 'claude-code', session: localId(1) } } } };
  assert.deepEqual(state.validateParent(withDue), []);
  assert.doesNotThrow(() => state.publicView('parent', withDue));
  assert.throws(() => state.publicView('parent', { ...withDue, outcomes: [{ ...withDue.outcomes[0], description: `archive ${localId(1)}` }] }), /raw session ID/);
  assert.notDeepEqual(state.validateParent({ ...withDue, private: { close_due: { [id]: { host: 'claude-code', session: 'not-a-local-id' } } } }), [], 'the parent reader checks the copy too');
});

test('C-13: validateAttention takes kind on CLOSE_DUE as an assignment ID and still refuses kind on other codes', () => {
  const at = '2026-11-23T10:00:00.000Z';
  const entry = (code, kind) => ({ id: state.findingId('reconcile', code, 30, null, kind), source: 'reconcile', code, issue: 30, head: null, state: 'new', first_seen: at, changed_at: at, ...(kind ? { kind } : {}) });
  const parent = state.claimDocument(state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes: [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }] }), controller, {});
  const errors = list => state.validateParent({ ...parent, attention: list });
  assert.deepEqual(errors([entry('CLOSE_DUE', 'G1.r2_x-1')]), []);
  assert.notDeepEqual(errors([entry('CLOSE_DUE', null)]), [], 'a close-due finding needs its assignment');
  assert.notDeepEqual(errors([entry('CLOSE_DUE', 'has space')]), []);
  assert.notDeepEqual(errors([entry('TASK_IDLE', 'g1')]), [], 'kind on another code is still refused');
  assert.deepEqual(errors([entry('CLOSING_COMMENT_MISSING', 'pr')]), []);
});

test('C-15: default-deny readers for --host and --host-session refuse every hostile input', () => {
  const doc = assign(state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED', parent: 421, order: 1 } }), 'g1', 'G1');
  const takes = (host, session) => { try { state.recordGateSession(doc, { assignment: 'g1', host, session, now: NOW }); return true; } catch { return false; } };
  hostile.expectDefaultDeny(assert, text => takes(text, null), hostile.shapes);
  hostile.expectDefaultDeny(assert, text => takes('codex-app', text), hostile.shapes);
  hostile.expectDefaultDeny(assert, text => takes('claude-code', text), hostile.shapes);
  // G10 shapes the plan names.
  for (const bad of ['local_abc def', 'local_../x', 'a@b.example.com', 'https://x.test/y', `local_${'A'.repeat(8)}-aaaa-4bbb-8ccc-${'b'.repeat(12)}`, 'short']) {
    assert.equal(takes('claude-code', bad), false, bad);
  }
  assert.equal(takes('claude-code', localId(3)), true);
  assert.equal(takes('codex-app', 'thread_0123456789'), true);
  assert.equal(takes('codex-app', 'thread/0123456789'), false);
});

// #1467 (seen 3 Dec 2026 on another governed repository, twice): `reopen --role G1` on a RETIRED G2 gate
// kept role G2, so the board read "G2 starting" for a G1 correction that never launched and the task
// raised CHILD_STATE_CONFLICT. Reopening an accepted gate sets the role it names (the same role when none
// is named); a gate that is not accepted keeps its role, so --role there is refused. Red on 1436c1b.
test('red-first (#1467): reopen --role sets the role it names on an accepted gate', () => {
  const retiredG2 = doc => setGate(assign(doc, 'g2-a1', 'G2'), 'RETIRED');
  for (const role of ['G1', 'G0']) {
    const fx = fixture([{ issue: 30, build: retiredG2 }]);
    const out = fx.run(['reopen', '--issue', '30', '--reason', 'a correction round', '--assignment', `${role.toLowerCase()}-a2`, '--role', role]);
    assert.equal(out.error, null, out.error?.message);
    const gate = fx.child(30).gate;
    assert.deepEqual([gate.role, gate.assignment, gate.state], [role, { id: `${role.toLowerCase()}-a2`, role }, 'ASSIGNED']);
    assert.equal(fx.child(30).private.gate_sessions.at(-1).role, role, 'its gate session entry names the new role');
    assert.match(fx.child(30).next_action, new RegExp(`correct ${role}$`));
  }
  const same = fixture([{ issue: 30, build: retiredG2 }]);
  assert.equal(same.run(['reopen', '--issue', '30', '--reason', 'a second look', '--assignment', 'g2-a2']).error, null);
  assert.equal(same.child(30).gate.role, 'G2', 'no --role keeps the role');
  const active = fixture([{ issue: 30, build: doc => setGate(assign(doc, 'g1-a1', 'G1'), 'SUBMITTED') }]);
  assert.equal(active.run(['reopen', '--issue', '30', '--reason', 'continue', '--role', 'G2']).error?.code, 'USAGE', 'a gate that is not accepted keeps its role');
  assert.equal(fixture([{ issue: 30, build: retiredG2 }]).run(['reopen', '--issue', '30', '--reason', 'x', '--assignment', 'g3-a2', '--role', 'G3']).error?.code, 'USAGE');
});

// #1808 (INT-TK421-1705): closing a builder's gate record releases its branch. On 10 Dec 2026 fix rounds on
// PRs 1967, 1977, 1985 and 1987 were each refused at push until the controller marked the archived builder lost
// by hand. `gate-session --closed` for a G1 now ends that chat's hold in this computer's gate-chat records, so a
// fix round's new builder may push; an open or merely idle builder keeps its hold. Red on b5bf9f6: the closed
// builder still held the branch.
// A push of branch feat-a from a scratch checkout of acme/app: the effect a builder chat ties to.
function featurePush() {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, '.git', 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat-a\n');
  fs.writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/app.git\n');
  fs.writeFileSync(path.join(repo, '.git', 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  return { kind: 'push', folder: repo, remote: 'origin', destinations: ['feat-a'], all: false };
}

test('red-first (#1808, INT-TK421-1705): a closed G1 gate record frees its branch for a new builder; an unclosed one still refuses it', () => {
  const chats = require('../scripts/toolkit-gate-chats.cjs');
  const push = featurePush();
  const builder = localId(1);
  const successor = localId(2);
  const setup = () => {
    const fx = fixture([{ issue: 30 }]);
    fx.userStateDir = tmp();
    const store = new chats.GateChats({ directory: fx.userStateDir, now: () => fx.github.clock });
    const judge = id => store.judge({ chat: { id, gate: 'G1', job: null }, effects: [push] }).deny;
    assert.equal(fx.run(['assign', '--issue', '30', '--role', 'G1', '--assignment', 'g1-30-a']).error, null);
    assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', 'g1-30-a', '--host', 'claude-code', '--host-session', builder]).error, null);
    assert.equal(judge(builder), undefined, 'the first builder ties feat-a');
    return { fx, store, judge };
  };
  // Unclosed: the builder is idle (its gate returned), so its hold stands.
  const idle = setup();
  assert.match(String(idle.judge(successor)), /already holds branch feat-a/, 'an idle builder keeps its hold');
  // Closed: the controller archived it and recorded the close; the new builder pushes.
  const closed = setup();
  const out = closed.fx.run(['gate-session', '--issue', '30', '--assignment', 'g1-30-a', '--closed']);
  assert.equal(out.error, null, out.error?.message);
  assert.equal(out.result.gate_chats, 'released 1', 'the answer says the hold was released');
  assert.equal(closed.store.find(builder)[0].state, 'closed');
  assert.equal(closed.judge(successor), undefined, 'the fix round\'s builder may push');
  assert.equal(closed.store.find(successor)[0].successor_of, chats.chatHash(builder));
  assert.match(String(closed.judge(builder)), /gate record was closed/, 'the closed chat itself takes no more pushes');
  // A second close changes nothing and says so.
  assert.equal(closed.fx.run(['gate-session', '--issue', '30', '--assignment', 'g1-30-a', '--closed']).result.gate_chats, 'released 0');
});

test('#1808 (INT-TK421-1705): closing a G0 or G2 gate record leaves its gate chat as it was', () => {
  const chats = require('../scripts/toolkit-gate-chats.cjs');
  for (const role of ['G0', 'G2']) {
    const fx = fixture([{ issue: 30 }]);
    fx.userStateDir = tmp();
    const store = new chats.GateChats({ directory: fx.userStateDir, now: () => fx.github.clock });
    const id = localId(3);
    const tie = role === 'G2' ? { head: sha(1) } : { plan: 'g0-30-a' };
    store.write({ schema: chats.SCHEMA, hash: chats.chatHash(id), id, gate: role, job: null, state: role === 'G2' ? 'done' : 'open', opened_at: '2026-11-23T09:00:00.000Z', tie });
    assert.equal(fx.run(['assign', '--issue', '30', '--role', role, '--assignment', `${role.toLowerCase()}-30-a`]).error, null);
    assert.equal(fx.run(['gate-session', '--issue', '30', '--assignment', `${role.toLowerCase()}-30-a`, '--host', 'claude-code', '--host-session', id]).error, null);
    const out = fx.run(['gate-session', '--issue', '30', '--assignment', `${role.toLowerCase()}-30-a`, '--closed']);
    assert.equal(out.error, null, out.error?.message);
    assert.equal(out.result.gate_chats, undefined, `${role}: only a builder's hold is released`);
    assert.equal(store.find(id)[0].state, role === 'G2' ? 'done' : 'open');
  }
});

// A close the task's state no longer takes (STALE_ASSIGNMENT) closes this computer's own record of it (row 73)
// and releases its builder chats as gate-session --closed does (PR 2107 G2 L3). That record's sessions are
// not filtered by role, so release() keeps a review chat as it was.
test('#1808 (INT-TK421-1705): a close answered STALE_ASSIGNMENT releases this computer\'s builder chat; a review chat in the same record is left as it was', () => {
  const chats = require('../scripts/toolkit-gate-chats.cjs');
  const fx = fixture([{ issue: 30 }]);
  fx.attentionDir = tmp();
  fx.userStateDir = tmp();
  // The real clock, as the release's own store keeps it (a write prunes records idle 30 days).
  const store = new chats.GateChats({ directory: fx.userStateDir });
  const [builder, reviewer, successor] = [localId(7), localId(8), localId(9)];
  const push = featurePush();
  const judge = id => store.judge({ chat: { id, gate: 'G1', job: null }, effects: [push] }).deny;
  assert.equal(judge(builder), undefined, 'the builder ties feat-a');
  store.write({ schema: chats.SCHEMA, hash: chats.chatHash(reviewer), id: reviewer, gate: 'G2', job: null, state: 'done', opened_at: new Date().toISOString(), tie: { head: sha(1) } });
  for (const session of [builder, reviewer]) assert.equal(attentionCache.writeGateSession('acme/app', { issue: 30, assignment: 'dropped', host: 'claude-code', session }, { attentionDir: fx.attentionDir }), true);
  assert.match(String(judge(successor)), /already holds branch feat-a/);
  const stale = fx.run(['gate-session', '--issue', '30', '--assignment', 'dropped', '--closed']);
  assert.equal(stale.error?.code, 'STALE_ASSIGNMENT');
  assert.equal(store.find(builder)[0].state, 'closed', 'the builder chat is released');
  assert.equal(judge(successor), undefined, 'the fix round\'s builder may push');
  assert.equal(store.find(reviewer)[0].state, 'done', 'a review chat is not a builder\'s hold');
});

// #1808 (INT-TK421-1727): closing an old assignment never locks a working builder. On 16 Dec 2026 the builders of
// PRs 2104, 2122 and 2123 each carried on under a new assignment in the same chat; closing the old one marked
// the chat closed on this computer, binding the new one never opened it again, and every later push was refused.
// Red on 7f7100e. Each row runs the real commands and the governance hook's own decision for a push.
function builders() {
  const chats = require('../scripts/toolkit-gate-chats.cjs');
  const route = require('../scripts/toolkit-gate-route.cjs');
  const fx = fixture([{ issue: 30 }, { issue: 31 }]);
  fx.attentionDir = tmp();
  fx.userStateDir = tmp();
  // The real clock, as the command's own store keeps it.
  const store = new chats.GateChats({ directory: fx.userStateDir });
  const { folder } = featurePush();
  const transcript = path.join(tmp(), 'builder.jsonl');
  const brief = `Build it.\nGate: G1\nRoute: owner-claude BUILDER ${BUILDER.model}/high\nAssignment: g1-30-a`;
  fs.writeFileSync(transcript, [
    { type: 'user', isMeta: true, message: { role: 'user', content: `<relay from="coordinator" session="s" current-time="2026-12-04T07:40:25Z" reason="spawn">\n  Started for you by the coordinator.\n  <note>\n${brief}\n  </note>\n</relay>` } },
    { type: 'assistant', message: { model: BUILDER.recorded }, effort: 'high' }].map(row => JSON.stringify(row)).join('\n') + '\n');
  const ok = argv => { const out = fx.run(argv); assert.equal(out.error, null, `${argv.join(' ')}: ${out.error?.message}`); return out.result; };
  return {
    fx, ok,
    // The refusal a builder chat's push of feat-a gets from the hook, or null.
    push: (id, { cwd = folder, command = 'git push origin feat-a' } = {}) => route.preToolUse({ session_id: `cli-${id}`, transcript_path: transcript, cwd, effort: { level: 'high' }, tool_name: 'Bash', tool_input: { command } },
      { environment: { CLAUDE_CODE_HOST_SESSION_ID: id }, registry: route.loadRegistry(), notes: [], gateChats: store }),
    assign: (assignment, { issue = 30, over = false } = {}) => ok(['assign', '--issue', String(issue), '--role', 'G1', '--assignment', assignment, ...(over ? ['--supersede', '--reason', 'fix round'] : []), ...(issue === 30 ? [] : ['--queue-skip', 'INT-TEST-1'])]),
    bind: (assignment, id, { issue = 30 } = {}) => ok(['gate-session', '--issue', String(issue), '--assignment', assignment, '--host', 'claude-code', '--host-session', id]),
    close: (assignment, { issue = 30 } = {}) => ok(['gate-session', '--issue', String(issue), '--assignment', assignment, '--closed']),
  };
}

test('red-first (#1808, INT-TK421-1727): closing the old assignment of a chat bound to a newer live one keeps its push right, until the newer one closes', () => {
  const b = builders();
  const [chat, successor] = [localId(1), localId(2)];
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null, 'the builder ties feat-a');
  b.assign('g1-30-b', { over: true });
  assert.equal(b.fx.run(['attention'], { writer: false }).error, null);
  const working = () => attentionCache.readCache('acme/app', { attentionDir: b.fx.attentionDir }).lanes.working;
  assert.deepEqual(working(), []);
  b.bind('g1-30-b', chat);
  assert.deepEqual(working(), [{ issue: 30, session: attentionCache.gateSessionHash(chat), queue: null, frees: 'main' }], 'the turn end knows at once that it works on');
  const out = b.close('g1-30-a');
  assert.equal(b.push(chat), null, 'the builder still pushes');
  assert.equal(out.gate_chats, 'released 0; 1 kept open (works on under g1-30-b)');
  assert.match(out.next_action, /never archive/, 'the answer never sends the controller to archive a working chat');
  assert.match(String(b.push(successor)), /already holds branch feat-a/, 'and it still holds its branch');
  // Repeating the close changes nothing.
  assert.equal(b.close('g1-30-a').gate_chats, 'released 0; 1 kept open (works on under g1-30-b)');
  assert.equal(b.push(chat), null);
  // Truly closed: its newest assignment closes too.
  assert.equal(b.close('g1-30-b').gate_chats, 'released 1');
  assert.match(String(b.push(chat)), /gate record was closed/, 'a chat that is truly closed cannot push');
  assert.equal(b.push(successor), null, 'its branch is free for one successor');
});

// #1808 row 43: on 10 Dec 2026 the #466 builder pushed `main` of a scratch repository it had just made; that clone
// had no origin/HEAD and tracked no branch, so `main` became the chat's build branch and every push of its real pull
// request branch was refused. With no default branch recorded, main and master are that default and never tie.
// Red on 45104fa: the PR branch push was refused as another job.
test('red-first (#1808 row 43): a builder that first pushes main of a new scratch repository still pushes its own PR branch, and no second one', () => {
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  // A fresh clone of a new, empty repository: no origin/HEAD and no remote-tracking branch yet.
  const scratch = tmp();
  fs.mkdirSync(path.join(scratch, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(scratch, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(scratch, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/scratch-push.git\n');
  for (const name of ['main', 'master']) {
    fs.writeFileSync(path.join(scratch, '.git', 'HEAD'), `ref: refs/heads/${name}\n`);
    assert.equal(b.push(chat, { cwd: scratch, command: `git push -u origin ${name}` }), null, `the scratch repository's ${name} push passes`);
  }
  assert.equal(b.push(chat), null, 'the builder then pushes its own pull request branch');
  assert.equal(b.push(chat), null, 'and again');
  assert.match(String(b.push(chat, { command: 'git push origin feat-b' })), /this builder chat builds branch feat-a of github\.com\/acme\/app/, 'a second pull request branch is still refused');
  // A scratch repository's other branch is still a job of its own.
  fs.writeFileSync(path.join(scratch, '.git', 'refs', 'heads', 'topic'), `${'a'.repeat(40)}\n`);
  assert.equal(b.push(localId(2), { cwd: scratch, command: 'git push origin topic' }), null);
  assert.match(String(b.push(localId(2))), /this builder chat builds branch topic of github\.com\/acme\/scratch-push/);
});

test('red-first (#1808, INT-TK421-1727): binding a live assignment to a chat whose old one was closed first opens it again, unless a successor took its branch', () => {
  const b = builders();
  const [chat, successor] = [localId(1), localId(2)];
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.assign('g1-30-b', { over: true });
  assert.equal(b.close('g1-30-a').gate_chats, 'released 1', 'nothing binds the chat to the new assignment yet');
  assert.match(String(b.push(chat)), /gate record was closed/);
  const bound = b.bind('g1-30-b', chat);
  assert.equal(b.push(chat), null, 'the builder carries on');
  assert.equal(bound.gate_chats, 'reopened 1');
  assert.equal(b.bind('g1-30-b', chat).gate_chats, undefined, 'a repeated bind has nothing to open');
  // Closed for good, and a successor took the branch: binding the old chat again never gives two writers.
  b.close('g1-30-b');
  assert.equal(b.push(successor), null);
  b.assign('g1-30-c', { over: true });
  assert.match(b.bind('g1-30-c', chat).gate_chats, /^not reopened \(.*holds branch feat-a of github\.com\/acme\/app/);
  assert.match(String(b.push(chat)), /gate record was closed/);
  assert.equal(b.push(successor), null);
});

test('#1808 (INT-TK421-1727): only live work keeps or opens a chat: an older open record, an interrupted one or another chat does not', () => {
  const chat = localId(1);
  // Closing the newest assignment frees the branch though the older record is still open, and binding the older
  // one again never opens the chat.
  const older = builders();
  older.assign('g1-30-a');
  older.bind('g1-30-a', chat);
  assert.equal(older.push(chat), null);
  older.assign('g1-30-b', { over: true });
  older.bind('g1-30-b', chat);
  assert.equal(older.close('g1-30-b').gate_chats, 'released 1');
  assert.equal(older.bind('g1-30-a', chat).gate_chats, undefined);
  assert.match(String(older.push(chat)), /gate record was closed/);
  // The newer assignment was interrupted: no live work left.
  const stopped = builders();
  stopped.assign('g1-30-a');
  stopped.bind('g1-30-a', chat);
  assert.equal(stopped.push(chat), null);
  stopped.assign('g1-30-b', { over: true });
  stopped.bind('g1-30-b', chat);
  stopped.ok(['interrupt', '--issue', '30', '--reason', 'stopped']);
  assert.equal(stopped.close('g1-30-a').gate_chats, 'released 1');
  assert.match(String(stopped.push(chat)), /gate record was closed/);
  // The newer assignment runs in another chat.
  const moved = builders();
  moved.assign('g1-30-a');
  moved.bind('g1-30-a', chat);
  assert.equal(moved.push(chat), null);
  moved.assign('g1-30-b', { over: true });
  moved.bind('g1-30-b', localId(2));
  assert.equal(moved.close('g1-30-a').gate_chats, 'released 1');
  assert.equal(moved.push(localId(2)), null);
});

test('red-first (#1808, INT-TK421-1727): a chat that works on under another task\'s live assignment, or whose old close is answered STALE_ASSIGNMENT, still pushes', () => {
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.assign('g1-31-a', { issue: 31 });
  b.bind('g1-31-a', chat, { issue: 31 });
  b.ok(['interrupt', '--issue', '30', '--reason', 'moved to #31']);
  const out = b.close('g1-30-a');
  assert.equal(b.push(chat), null);
  assert.equal(out.gate_chats, 'released 0; 1 kept open (works on under g1-31-a)');
  // The task's state no longer holds the old assignment; this computer's record of it names the chat.
  assert.equal(attentionCache.writeGateSession('acme/app', { issue: 30, assignment: 'dropped', host: 'claude-code', session: chat }, { attentionDir: b.fx.attentionDir, now: () => new Date(b.fx.github.clock).toISOString() }), true);
  const stale = b.fx.run(['gate-session', '--issue', '30', '--assignment', 'dropped', '--closed']);
  assert.equal(stale.error?.code, 'STALE_ASSIGNMENT');
  assert.equal(b.push(chat), null, 'a stale close never locks a working chat');
  // Once its work is over, the close locks it.
  assert.equal(b.close('g1-31-a', { issue: 31 }).gate_chats, 'released 1');
  assert.match(String(b.push(chat)), /gate record was closed/);
});

test('red-first (#1808, INT-TK421-1727): the sweep never asks to close a chat that works on under a newer assignment, and still counts it as one lane', () => {
  const chat = localId(5);
  const twice = (doc, second = chat) => launch(assign(launch(assign(doc, 'g1-a', 'G1'), 'g1-a', 'claude-code', chat), 'g1-b', 'G1', true), 'g1-b', 'claude-code', second);
  const fx = fixture([{ issue: 30, build: doc => twice(doc) }, { issue: 31, build: doc => setGate(twice(doc), 'RETIRED') }, { issue: 32, build: doc => twice(doc, localId(6)) }]);
  fx.pass();
  assert.deepEqual(fx.due(), ['#31 g1-a', '#31 g1-b', '#32 g1-a'], 'a finished chat and a replaced one are still due');
  const parent = { ...fx.parent(), outcomes: fx.parent().outcomes.filter(outcome => outcome.issue === 30) };
  const docs = new Map([[30, fx.child(30)]]);
  assert.equal(state.lanesInUse(parent, docs, new state.BoardFactsReader({ store: fx.store, now: new Date(fx.github.clock).toISOString() }).facts(parent, docs)), 1, 'one chat is one lane');
});

// M1 (review of #1808): an assignment whose returned head no pass ever saw never counts as finished, so "not
// finished" is no proof of work. Only live work keeps a chat out of the closes: the task's live assignment, an
// open pull request that could be its own, or a UAT still owed at its pull requests.
// One chat's two builder assignments on PR `pr`, the last returned at a head no pass noted, a G2 in the slot.
const X = { a: sha('a1'), b: sha('b2'), c: sha('c3') };
const unseenReturn = ({ chat, pr, prState = 'MERGED', seen = false, uat = null }) => doc => {
  Object.assign(doc, { pr: { number: pr, state: prState, head: X.c, checks: CHECKS }, ...(uat ? { uat } : {}),
    private: { ...doc.private, pr_heads: [{ pr, head: X.a }, ...(seen ? [{ pr, head: X.b }] : []), { pr, head: X.c }] } });
  const first = withReturn(launch(assign(doc, 'g1-a', 'G1'), 'g1-a', 'claude-code', chat), 'a.r1', X.a);
  return assign(withReturn(launch(assign(first, 'g1-b', 'G1', true), 'g1-b', 'claude-code', chat), 'b.r1', X.b), 'g2-b', 'G2', true);
};

test('red-first (#1808 M1): a finished chat is asked for though its last returned head was never seen, and one with live work never is', () => {
  const rows = [
    { issue: 30, pr: 40 }, { issue: 31, pr: 41, seen: true },
    { issue: 32, pr: 42, prState: 'OPEN' }, { issue: 33, pr: 43, uat: { state: 'PENDING', at_head: X.c } },
  ];
  const fx = fixture(rows.map(({ issue, ...row }, i) => ({ issue, build: unseenReturn({ chat: localId(i + 1), ...row }) })), rows.map(row => ({ number: row.pr, head: X.c, state: row.prState || 'MERGED', issue: row.issue })));
  fx.attentionDir = tmp();
  fx.pass();
  assert.deepEqual(fx.due(), ['#30 g1-a', '#31 g1-a', '#31 g1-b'], 'merged: due; an open pull request or an owed UAT: not yet');
  // What this computer's turn end reads names the chats at work, and the answer to the close agrees.
  assert.equal(fx.run(['attention'], { writer: false }).error, null);
  const working = () => attentionCache.readCache('acme/app', { attentionDir: fx.attentionDir }).lanes?.working;
  assert.deepEqual(working(), [3, 4].map(n => ({ issue: 29 + n, session: attentionCache.gateSessionHash(localId(n)), queue: null, frees: false })));
  const closed = fx.run(['gate-session', '--issue', '30', '--assignment', 'g1-a', '--closed']);
  assert.equal(closed.error, null, closed.error?.message);
  assert.equal(closed.result.gate_chats, 'released 0');
  assert.doesNotMatch(closed.result.next_action, /never archive/);
  assert.match(fx.run(['gate-session', '--issue', '32', '--assignment', 'g1-a', '--closed']).result.gate_chats, /1 kept open \(works on under g1-b\)/);
  assert.match(fx.run(['gate-session', '--issue', '33', '--assignment', 'g1-a', '--closed']).result.gate_chats, /1 kept open \(works on under g1-b\)/);
});

test('red-first (#1808 M1): the two recorded tasks whose finished chat no list asked for (#1602, #1671) are asked for', () => {
  const h = short => short.padEnd(40, '0');
  const record = ({ lifecycle, gate, gates, returns, prs, heads }) => {
    const doc = state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED', parent: 421, order: 1 } });
    const [latest] = prs;
    return Object.assign(doc, { lifecycle, pr: { number: latest[0], state: latest[1], head: h(heads.at(-1)[1]), checks: CHECKS }, prs: prs.map(([number, at]) => ({ number, state: at, merge_sha: null })),
      gate: { ...doc.gate, role: 'G2', state: gate[1], assignment: { id: gate[0], role: 'G2' }, returns: returns.map(([assignment, head], i) => ({ return_id: `r${i}`, verdict: null, consumed: true, epoch: 1, assignment, at_head: h(head) })) },
      private: { ...doc.private, pr_heads: heads.map(([pr, head]) => ({ pr, head: h(head) })),
        gate_sessions: gates.map(([assignment, role, chat, open]) => ({ assignment, role, at: NOW, host: 'claude-code', session: localId(chat), closed_at: open ? null : NOW })) } });
  };
  const t1602 = record({ lifecycle: 'DONE', gate: ['g2-1602-r3', 'ASSIGNED'], prs: [[1625, 'MERGED'], [1613, 'MERGED'], [1612, 'MERGED'], [1661, 'CLOSED'], [1649, 'CLOSED'], [1610, 'CLOSED'], [1609, 'CLOSED']],
    gates: [['g1-1602-remind', 'G1', 2, true], ['g2-1602-r1', 'G2', 3], ['g1-1602-fix1', 'G1', 2, true], ['g2-1602-recheck1', 'G2', 4], ['g2-1602-r3', 'G2', 5]],
    returns: [['g1-1602-remind', '2bfdf5d'], ['g2-1602-r1', '4b754f7'], ['g1-1602-fix1', '4f7ec63'], ['g2-1602-recheck1', '4f7ec63']],
    heads: [[1613, '16c34dc'], [1625, 'a2c6f5c'], [1649, '40ae2c8'], [1609, '5c422dd'], [1610, '2bfdf5d'], [1625, 'd045c96'], [1612, 'cec6661'], [1625, '4704a3e'], [1661, 'ccaf86d'], [1625, 'b040189'], [1625, '26fd2bc'], [1625, '322e21c'], [1625, 'b21fb5a']] });
  const t1671 = record({ lifecycle: 'RETIRED', gate: ['g2-1671-delta-c061f68', 'RETIRED'], prs: [[1791, 'MERGED'], [1717, 'MERGED'], [1716, 'MERGED'], [1713, 'MERGED']],
    gates: [['g1-1671-board-truth', 'G1', 2], ['g1-1671-aged-wait-kept', 'G1', 4, true], ['g2-1671-aged-wait-kept', 'G2', 5], ['g1-1671-g2-lows', 'G1', 4, true], ['g2-1671-delta-c061f68', 'G2', 6]],
    returns: [['g1-1671-board-truth', '6c6c611'], ['g1-1671-aged-wait-kept', 'c6cdfb2'], ['g1-1671-g2-lows', 'c061f68'], ['g2-1671-delta-c061f68', 'c061f68']],
    heads: [[1713, '6c6c611'], [1716, '99c46f0'], [1717, 'd50568d'], [1713, '4fd5ab2'], [1716, '21d1d6b'], [1717, '771df2b'], [1791, 'c6cdfb2'], [1791, '50a554f']] });
  assert.deepEqual(state.closeDueOf(t1602).map(({ entry }) => entry.assignment), ['g1-1602-remind']);
  assert.deepEqual(state.closeDueOf(t1671).map(({ entry }) => entry.assignment), ['g1-1671-aged-wait-kept']);
  // The same task with one pull request still open: that could be the chat's own, so it works on.
  t1671.pr.state = 'OPEN';
  t1671.prs[0].state = 'OPEN';
  assert.deepEqual(state.closeDueOf(t1671), []);
});

test('red-first (#1808 M1): a close by hand asks GitHub about a returned head no pass saw, so a builder whose new pull request is not on record yet keeps its push right', () => {
  // The assignment before merged its own pull request; the newer one just returned a second, and its review holds the slot.
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.assign('g1-30-b', { over: true });
  b.bind('g1-30-b', chat);
  const { doc, sha: revision } = b.fx.store.read('child', 30);
  const next = withReturn(structuredClone(doc), 'b.r1', X.b);
  b.fx.store.write('child', 30, assign(next, 'g2-30', 'G2', true), { sha: revision, previous: doc });
  b.fx.github.addPr(44, { head: X.b, state: 'OPEN', body: 'No task named yet' });
  b.fx.github.commitPulls.set(X.b, [44]);
  assert.equal(b.close('g1-30-a').gate_chats, 'released 0; 1 kept open (works on under g1-30-b)');
  assert.equal(b.push(chat), null, 'it still pushes');
  // GitHub does not answer: kept, and said as not known.
  const request = b.fx.github.request.bind(b.fx.github);
  b.fx.github.request = (method, at, ...rest) => (/\/commits\/[0-9a-f]{40}\/pulls/.test(at) ? { status: 502, json: { message: 'x' } } : request(method, at, ...rest));
  const unread = b.close('g1-30-a');
  assert.equal(unread.gate_chats, `released 0; 1 kept open (the pull requests of ${X.b.slice(0, 7)}, which g1-30-b returned, could not be read, so whether it still works is not known)`);
  assert.match(unread.next_action, /run this close again/);
  assert.equal(b.push(chat), null);
  // That pull request merged: nothing is left, so the close holds.
  b.fx.github.request = request;
  Object.assign(b.fx.github.prs.get(44), { state: 'MERGED', merged: true });
  assert.equal(b.close('g1-30-a').gate_chats, 'released 1');
  assert.match(String(b.push(chat)), /gate record was closed/);
});

test('red-first (#1808 L3): another task that cannot be read keeps the chat open and is said as unread, never as live work', () => {
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.assign('g1-31-a', { issue: 31 });
  b.bind('g1-31-a', chat, { issue: 31 });
  b.ok(['interrupt', '--issue', '30', '--reason', 'moved to #31']);
  const request = b.fx.github.request.bind(b.fx.github);
  b.fx.github.request = (method, at, ...rest) => (/issue-31\.json|child-31\.json/.test(at) ? { status: 502, json: { message: 'x' } } : request(method, at, ...rest));
  const out = b.close('g1-30-a');
  assert.equal(b.push(chat), null, 'a task that cannot be read never locks a builder');
  assert.equal(out.gate_chats, 'released 0; 1 kept open (#31 could not be read, so whether it still works there under g1-31-a is not known)');
  assert.match(out.next_action, /run this close again/);
  assert.doesNotMatch(out.next_action, /works on/);
  // It reads again: the live assignment is named as before.
  b.fx.github.request = request;
  assert.equal(b.close('g1-30-a').gate_chats, 'released 0; 1 kept open (works on under g1-31-a)');
});

test('red-first (#1808 L3): this computer\'s gate records that cannot be read keep the chat open, said as unread', () => {
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.assign('g1-31-a', { issue: 31 });
  b.bind('g1-31-a', chat, { issue: 31 });
  b.ok(['interrupt', '--issue', '30', '--reason', 'moved to #31']);
  const gates = attentionCache.cacheFile('acme/app', { attentionDir: b.fx.attentionDir }).replace(/\.json$/, '.gates');
  fs.renameSync(gates, `${gates}.away`);
  fs.writeFileSync(gates, 'not a folder');
  const out = b.close('g1-30-a');
  assert.equal(b.push(chat), null, 'its work on #31 is not read as none');
  assert.equal(out.gate_chats, 'released 0; 1 kept open (the gate records on this computer could not be read, so whether it works on another task is not known)');
});

test('red-first (#1808 M1): a builder at work on a task its closed issue marks done is never asked to close', () => {
  // A correction on a closed task: assigning makes it active, and the next sweep reads the closed issue and marks it done again.
  const live = doc => { const next = launch(assign(withReturn(launch(assign(doc, 'g1-a', 'G1'), 'g1-a', 'claude-code', localId(1)), 'a.r1', X.a), 'g1-b', 'G1', true), 'g1-b', 'claude-code', localId(1));
    return Object.assign(next, { lifecycle: 'DONE', pr: { number: 40, state: 'MERGED', head: X.a, checks: CHECKS }, private: { ...next.private, pr_heads: [{ pr: 40, head: X.a }] } }); };
  const doc = live(state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED', parent: 421, order: 1 } }));
  assert.deepEqual(state.workingGates(doc).map(entry => entry.assignment), ['g1-b']);
  assert.deepEqual(state.closeDueOf(doc), []);
});

test('red-first (#1808 M1): recording a chat late, after it returned a pull request no pass has read, opens it again', () => {
  const b = builders();
  const chat = localId(1);
  b.assign('g1-30-a');
  b.bind('g1-30-a', chat);
  assert.equal(b.push(chat), null);
  b.ok(['interrupt', '--issue', '30', '--reason', 'fix round']);
  assert.equal(b.close('g1-30-a').gate_chats, 'released 1');
  b.assign('g1-30-b', { over: false });
  const { doc, sha: revision } = b.fx.store.read('child', 30);
  b.fx.store.write('child', 30, assign(withReturn(structuredClone(doc), 'b.r1', X.b), 'g2-30', 'G2', true), { sha: revision, previous: doc });
  const request = b.fx.github.request.bind(b.fx.github);
  b.fx.github.request = (method, at, ...rest) => (/\/commits\/[0-9a-f]{40}\/pulls/.test(at) ? { status: 502, json: { message: 'x' } } : request(method, at, ...rest));
  assert.equal(b.bind('g1-30-b', chat).gate_chats, `not reopened (the pull requests of ${X.b.slice(0, 7)}, which g1-30-b returned, could not be read, so whether it still works is not known)`);
  assert.notEqual(b.push(chat), null);
  b.fx.github.request = request;
  b.fx.github.addPr(44, { head: X.b, state: 'OPEN', body: 'No task named yet' });
  b.fx.github.commitPulls.set(X.b, [44]);
  assert.equal(b.bind('g1-30-b', chat).gate_chats, 'reopened 1');
  assert.equal(b.push(chat), null, 'it pushes again');
});
