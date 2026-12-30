'use strict';

// Holder orders: a controller with no shell hands a session its exact writes, and that session runs
// only those, as the holder, with a trail in the parent's private part.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const orders = require('../../skills/github-program-reconciler/scripts/programme-holder-order.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const ADDED = state.findingId('reconcile', 'CHILD_ADDED', 423);
const NO_TASK = state.findingId('reconcile', 'PR_WITHOUT_TASK', 851);
const NOW = Date.parse('2026-11-12T12:00:00.000Z');
const HOLDER = 'toolkit-421-projects-controller';
const controller = { session: HOLDER, prefix: 'INT-TK421-' };
const CATALOGUE = [
  { issue: 423, class: 'COMMITTED', parent: 421, order: 1 },
  { issue: 424, class: 'COMMITTED', parent: 421, order: 2 },
];

function setup(t) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = { schema: state.SCHEMA.binding, repository, parent_issue: 421, record_prefix: 'INT-TK421-', writer_prefix: 'INT-TK421-',
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'] };
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of CATALOGUE) github.addIssue(outcome.issue, { body: `Body of ${outcome.issue}`, parent: 421 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(NOW).toISOString(), toolkitVersion: '3.74.0' });
  const parent = state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: CATALOGUE }), controller, {});
  parent.attention = [
    { id: ADDED, source: 'reconcile', code: 'CHILD_ADDED', issue: 423, head: null, state: 'new', first_seen: '2026-11-12T10:00:00.000Z', changed_at: '2026-11-12T10:00:00.000Z' },
    { id: NO_TASK, source: 'reconcile', code: 'PR_WITHOUT_TASK', issue: 851, head: null, state: 'new', first_seen: '2026-11-12T10:00:00.000Z', changed_at: '2026-11-12T10:00:00.000Z' },
  ];
  store.write('parent', 421, parent, { sha: null, previous: null });
  store.write('child', 423, state.newChild({ repository, outcome: CATALOGUE[0] }), { sha: null, previous: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holder-order-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const parentDoc = () => store.read('parent', 421).doc;
  const order = (extra = {}) => ({ schema: orders.SCHEMA, order_id: 'clear-backlog-1', parent_issue: 421, holder_session: HOLDER, epoch: parentDoc().fence.epoch,
    expires_at: new Date(NOW + 2 * 3600 * 1000).toISOString(), record: 'INT-TK421-900', ops: [
      { command: 'ack', finding: ADDED, next: 'Confirm #423 in the catalogue today.' },
      { command: 'dispose', finding: NO_TASK, reason: 'A docs-only PR with no task.' },
      { command: 'update', issue: 423, patch: { next_action: 'Controller: owner test after merge' } },
    ], ...extra });
  const run = (body, argv = [], { environment = {}, clock = () => NOW } = {}) => {
    const file = path.join(dir, `order-${Math.random().toString(16).slice(2)}.json`);
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
    let output = '';
    let error = null;
    let code = null;
    try {
      code = cli.main(['run-order', '--order', file, '--session', 'records-thread-7', ...argv], { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: '.',
        toolkitVersion: '3.74.0', now: () => new Date(NOW).toISOString(), orderClock: clock, environment, stdout: { write: text => { output += text; } } });
    } catch (thrown) { error = thrown; }
    return { code, error, report: output ? JSON.parse(output) : null };
  };
  return { github, store, parentDoc, order, run };
}

const finding = (doc, id) => doc.attention.find(entry => entry.id === id);

test('an order runs exactly its writes as the holder and logs each one', t => {
  const f = setup(t);
  const result = f.run(f.order());
  assert.equal(result.error, null, result.error?.message);
  assert.equal(result.report.outcome, 'DONE');
  assert.deepEqual(result.report.results.map(entry => entry.command), ['ack', 'dispose', 'update']);
  assert.equal(finding(f.parentDoc(), ADDED).state, 'acknowledged');
  assert.equal(finding(f.parentDoc(), NO_TASK).state, 'disposed');
  assert.equal(f.store.read('child', 423).doc.next_action, 'Controller: owner test after merge');
  const log = f.parentDoc().private.holder_orders;
  assert.equal(log.length, 1);
  assert.equal(log[0].order_id, 'clear-backlog-1');
  assert.equal(log[0].digest, result.report.digest);
  assert.match(log[0].by, /^[0-9a-f]+$/, 'the running session is logged by hash');
  assert.notEqual(log[0].by, 'records-thread-7');
  assert.deepEqual(log[0].done, [0, 1, 2]);
  assert.ok(log[0].finished_at);
  // The holder is unchanged: the order wrote as it, never took it over.
  assert.equal(f.parentDoc().fence.holder_session, HOLDER);
  assert.deepEqual(state.validateParent(f.parentDoc()), []);
});

test('a dry run checks the order against the parent and writes nothing', t => {
  const f = setup(t);
  const before = f.github.commits;
  const result = f.run(f.order(), ['--dry-run']);
  assert.equal(result.report.mode, 'dry-run');
  assert.equal(result.report.ops.length, 3);
  assert.equal(f.github.commits, before);
  assert.equal(finding(f.parentDoc(), ADDED).state, 'new');
});

test('a re-run skips finished writes; a changed order under the same id is refused', t => {
  const f = setup(t);
  const order = f.order();
  f.run(order);
  const again = f.run(order);
  assert.equal(again.report.outcome, 'DONE');
  assert.deepEqual(again.report.results.map(entry => entry.outcome), ['DONE_EARLIER', 'DONE_EARLIER', 'DONE_EARLIER']);
  const changed = f.run({ ...order, ops: [{ command: 'ack', finding: NO_TASK, next: 'Link PR 851 to a task.' }] });
  assert.equal(changed.error?.code, 'ORDER_CHANGED');
});

test('a refused write stops the order there, and a later run continues from it', t => {
  const f = setup(t);
  const order = f.order({ ops: [
    { command: 'ack', finding: ADDED, next: 'Confirm #423 in the catalogue today.' },
    { command: 'update', issue: 423, patch: { gate: { state: 'ACCEPTED' } } },
    { command: 'dispose', finding: NO_TASK, reason: 'Never reached.' },
  ] });
  const first = f.run(order);
  assert.equal(first.report.outcome, 'STOPPED');
  assert.equal(first.report.results.length, 2, 'the third write never ran');
  assert.equal(first.report.results[1].outcome, 'REFUSED');
  assert.equal(first.report.results[1].code, 'PATCH_REFUSED');
  assert.equal(finding(f.parentDoc(), NO_TASK).state, 'new', 'nothing after the refused write ran');
  assert.deepEqual(f.parentDoc().private.holder_orders[0].done, [0]);
  // A rerun of the same order starts again at the refused write, not the finished one.
  const rerun = f.run(order);
  assert.deepEqual(rerun.report.results.map(entry => entry.outcome), ['DONE_EARLIER', 'REFUSED']);
});

// The row is ticked, so the write is done: the order goes on, and the line is named to whoever ran it. The log keeps the start of it.
test('a row write that is done but may lack an earlier edit names that line in full, however long it is, and does not stop the order', t => {
  const f = setup(t), order = f.order({ ops: [{ command: 'row-write', issue: 423, tick: ['Alpha row'] }, { command: 'ack', finding: ADDED, next: 'Confirm #423 today.' }] });
  const [open, ticked] = [' ', 'x'].map(box => `## DONE WHEN\n\n- [${box}] Alpha row\n`), long = `A note ${'with many words '.repeat(40)}and an end.`;
  // Somebody ticked the row too, right before a command that was cut off wrote over the note after it.
  const pages = [open, ticked, `${ticked}\n${long}\n`, ticked], issue = f.github.issues.get(423);
  issue.body = ticked;
  issue.edits = pages.map((diff, at) => ({ id: `edit-${at}`, editedAt: new Date(NOW - 3600000 + at * 1000).toISOString(), diff })).reverse();
  const { outcome, results: [result, next] } = f.run(order).report;
  assert.deepEqual([outcome, result.outcome, next.outcome], ['DONE', 'WARNED', 'WRITTEN']);
  assert.ok(result.detail.includes(`"${long}"`), result.detail);
  const [{ done, results: [logged] }] = f.parentDoc().private.holder_orders;
  assert.deepEqual([done, logged.outcome, logged.detail], [[0, 1], 'WARNED', result.detail.slice(0, 300)]);
  assert.equal(issue.body, ticked);
});

for (const [label, change, code] of [
  ['an expired order', { expires_at: new Date(NOW - 1000).toISOString() }, 'ORDER_EXPIRED'],
  ['an order valid for more than a day', { expires_at: new Date(NOW + 25 * 3600 * 1000).toISOString() }, 'ORDER_INVALID'],
  ['an order from before a takeover', { epoch: 99 }, 'ORDER_STALE'],
  ['an order for another holder', { holder_session: 'someone-else' }, 'ORDER_STALE'],
  ['an order for another parent', { parent_issue: 422 }, 'ORDER_INVALID'],
  ['a claim', { ops: [{ command: 'claim', parent: true }] }, 'ORDER_INVALID'],
  ['a takeover', { ops: [{ command: 'takeover', session: 'desk-controller-2' }] }, 'ORDER_INVALID'],
  ['a takeover by migrate-state', { ops: [{ command: 'migrate-state' }] }, 'ORDER_INVALID'],
  ['a write with an unknown field', { ops: [{ command: 'ack', finding: ADDED, next: 'x', takeover: true }] }, 'ORDER_INVALID'],
  ['an order without its record', { record: '' }, 'ORDER_INVALID'],
  ['an unknown top-level field', { controller: true }, 'ORDER_INVALID'],
]) test(`${label} is refused and writes nothing`, t => {
  const f = setup(t);
  const before = f.github.commits;
  const result = f.run(f.order(change));
  assert.equal(result.error?.code, code, result.error?.message);
  assert.equal(f.github.commits, before, 'nothing written');
});

test('the command line takes only its own options; a launcher-started gate never runs an order', t => {
  const f = setup(t);
  assert.throws(() => cli.parseArgs(['run-order', '--order', 'x.json']), /needs --order <file> and --session/);
  assert.throws(() => cli.parseArgs(['run-order', '--order', 'x.json', '--session', 's', '--controller']), /run-order takes only/);
  assert.throws(() => cli.parseArgs(['ack', '--finding', ADDED, '--controller', '--session', 's', '--order', 'x.json']), /--order goes with run-order/);
  const gate = f.run(f.order(), [], { environment: { TOOLKIT_GATE_ROLE: 'G2' } });
  assert.match(gate.error?.message || '', /executor/);
  const dry = f.run(f.order(), ['--dry-run'], { environment: { TOOLKIT_GATE_ROLE: 'G2' } });
  assert.equal(dry.report.mode, 'dry-run', 'a gate may still check an order');
});

test('the order digest ignores key order', () => {
  assert.equal(orders.orderDigest({ a: 1, b: { c: 2, d: 3 } }), orders.orderDigest({ b: { d: 3, c: 2 }, a: 1 }));
});

// The dry run must refuse what the apply refuses. On 13 Nov three writes passed a dry run and were
// refused by the real run: a dispose reason over the limit, a candidate patch with no head, tree or
// base, and an answer to a finding that was no longer new.
test('a dry run reports each write the apply would refuse, with its code, and writes nothing', t => {
  const f = setup(t);
  const long = f.run(f.order({ ops: [{ command: 'dispose', finding: NO_TASK, reason: 'x'.repeat(201) }] }), ['--dry-run']);
  assert.equal(long.error?.code, 'ORDER_INVALID', 'an over-long reason is refused before any write');
  assert.match(long.error.message, /at most 200 characters/);
  f.store.mutate('parent', 421, { writer: controller, change: doc => state.answerFinding(doc, { id: NO_TASK, state: 'disposed', reason: 'Docs-only PR.', now: new Date(NOW).toISOString() }) });
  const before = f.github.commits;
  const result = f.run(f.order({ ops: [
    { command: 'ack', finding: ADDED, next: 'Confirm #423 in the catalogue today.' },
    { command: 'update', issue: 423, patch: { candidate: { head: 'not-a-sha' } } },
    { command: 'ack', finding: NO_TASK, next: 'Link PR 851 to a task.' },
  ] }), ['--dry-run']);
  assert.equal(result.error, null, result.error?.message);
  assert.equal(result.report.outcome, 'WOULD_STOP');
  assert.deepEqual(result.report.ops.map(op => op.status), ['WOULD_RUN', 'REFUSED', 'REFUSED']);
  assert.ok(['STATE_INVALID', 'PATCH_REFUSED'].includes(result.report.ops[1].code), result.report.ops[1].code);
  assert.equal(result.report.ops[2].code, 'FINDING_STATE');
  assert.match(result.report.next_action, /would stop at write 2/);
  assert.equal(f.github.commits, before, 'nothing written');
  assert.equal(finding(f.parentDoc(), ADDED).state, 'new');
  const clean = f.run(f.order({ order_id: 'clean-1' }), ['--dry-run']);
  assert.equal(clean.report.outcome, 'READY');
});

test('an ack in an order carries its next step, and a due time it gives must be a date', t => {
  const f = setup(t);
  assert.equal(f.run(f.order({ ops: [{ command: 'ack', finding: ADDED }] })).error?.code, 'ORDER_INVALID');
  assert.equal(f.run(f.order({ ops: [{ command: 'ack', finding: ADDED, next: 'x', due: 'soon' }] })).error?.code, 'ORDER_INVALID');
  assert.equal(f.run(f.order({ ops: [{ command: 'ack', finding: ADDED, next: 'x', due: '2026-11-12T18:00:00' }] })).error?.code, 'ORDER_INVALID', 'a due time needs its zone');
  const due = new Date(NOW + 6 * 3600 * 1000).toISOString();
  const result = f.run(f.order({ ops: [{ command: 'ack', finding: ADDED, next: 'Confirm #423 today.', due }] }));
  assert.equal(result.report.outcome, 'DONE');
  assert.equal(finding(f.parentDoc(), ADDED).due, due);
  assert.equal(f.parentDoc().private.attention_notes[ADDED], 'Confirm #423 today.');
});

// An order accepted before its expiry must not keep writing after it: the clock is read again before
// every write, a run that meets the deadline stops there with its receipts, and a retry writes nothing.
// `lateAfter(n)` moves the clock past the expiry once the parent has taken n writes.
function lateAfter(f, parentPuts) {
  const expiry = NOW + 2 * 3600 * 1000;
  let late = false;
  let puts = 0;
  const request = f.github.request.bind(f.github);
  f.github.request = (method, endpoint, body, options) => {
    const response = request(method, endpoint, body, options);
    if (method === 'PUT' && endpoint.includes('parent-421.json') && ++puts >= parentPuts) late = true;
    return response;
  };
  return () => (late ? expiry + 1000 : NOW);
}

test('an order that expires mid-run stops before its next write and keeps its receipts', t => {
  const f = setup(t);
  // Parent writes: 1 the order's log entry, 2 the ack. The deadline passes as the ack lands.
  const clock = lateAfter(f, 2);
  const order = f.order();
  const plan = f.store.read('child', 423).doc.next_action;
  const start = f.github.commits;
  const result = f.run(order, [], { clock });
  assert.equal(result.error, null, result.error?.message);
  assert.equal(result.report.outcome, 'STOPPED');
  assert.deepEqual(result.report.results.map(entry => entry.outcome).slice(1), ['EXPIRED']);
  assert.equal(result.report.results[1].code, 'ORDER_EXPIRED');
  assert.equal(result.report.results.length, 2, 'the third write is never tried');
  assert.match(result.report.next_action, /expired/);
  assert.equal(finding(f.parentDoc(), ADDED).state, 'acknowledged', 'the write before the deadline stands');
  assert.equal(finding(f.parentDoc(), NO_TASK).state, 'new', 'no write after the deadline');
  assert.equal(f.store.read('child', 423).doc.next_action, plan, 'no write after the deadline');
  const [entry] = f.parentDoc().private.holder_orders;
  assert.deepEqual(entry.done, [0], 'the receipt for the finished write is kept');
  // Three writes: the log entry, the ack and its receipt. Nothing after the deadline, not even the log.
  assert.equal(f.github.commits - start, 3);
  // A retry of the same order is refused at once and writes nothing, not even the log.
  const before = f.github.commits;
  const retry = f.run(order, [], { clock });
  assert.equal(retry.error?.code, 'ORDER_EXPIRED');
  assert.equal(f.github.commits, before);
});

test('an order that expires after its checks but before its first write writes nothing', t => {
  const f = setup(t);
  const order = f.order();
  let late = false;
  const request = f.github.request.bind(f.github);
  // The deadline passes while the run reads the parent for its fence check.
  f.github.request = (method, endpoint, body, options) => {
    if (method === 'GET' && endpoint.includes('parent-421.json')) late = true;
    return request(method, endpoint, body, options);
  };
  const before = f.github.commits;
  const result = f.run(order, [], { clock: () => (late ? NOW + 3 * 3600 * 1000 : NOW) });
  assert.equal(result.error?.code, 'ORDER_EXPIRED');
  assert.equal(f.github.commits, before, 'nothing written, not even the log entry');
  assert.equal(f.parentDoc().private?.holder_orders, undefined);
});

test('a same-role gate after an accepted one is a reopen under a new assignment, as the gate route says', t => {
  const f = setup(t);
  let n = 0;
  const ops = list => f.run(f.order({ order_id: `gate-${++n}`, ops: list })).report.results.map(entry => `${entry.command}:${entry.outcome}${entry.code ? `:${entry.code}` : ''}`);
  const gate = () => f.store.read('child', 423).doc.gate;
  const end = id => assert.deepEqual(ops([{ command: 'return', issue: 423, record: `${id}.r1`, assignment: id },
    { command: 'return', issue: 423, consume: `${id}.r1`, verdict: 'ACCEPT' }]), ['return:WRITTEN', 'return:WRITTEN']);
  const sameRole = (role, id, label) => {
    assert.equal(gate().state, 'RETIRED', `${label}: the last gate is accepted`);
    assert.equal(gate().role, role);
    assert.deepEqual(ops([{ command: 'assign', issue: 423, role, assignment: id }]), ['assign:REFUSED:GATE_STATE'], `${label}: plain assign`);
    assert.deepEqual(ops([{ command: 'assign', issue: 423, role, assignment: id, supersede: true, reason: `${role} follows ${role}` }]), ['assign:REFUSED:GATE_STATE'], `${label}: assign --supersede`);
    assert.deepEqual(ops([{ command: 'reopen', issue: 423, assignment: id, reason: `${role} follows accepted ${role}` }]), ['reopen:WRITTEN'], `${label}: reopen`);
    assert.equal(gate().state, 'ASSIGNED', `${label}: live again`);
    assert.equal(gate().role, role, `${label}: reopen keeps the role`);
    assert.equal(gate().assignment.id, id, `${label}: under the new assignment`);
    assert.equal(state.completionAccepted(f.store.read('child', 423).doc), false, `${label}: completion waits for the new verdict`);
    end(id);
    assert.equal(gate().state, 'RETIRED', `${label}: its ACCEPT ends it`);
    assert.equal(gate().assignment.id, id);
  };
  assert.deepEqual(ops([{ command: 'assign', issue: 423, role: 'G0', assignment: 'g0' }]), ['assign:WRITTEN']);
  end('g0');
  sameRole('G0', 'g0-second', 'second G0');
  assert.deepEqual(ops([{ command: 'assign', issue: 423, role: 'G1', assignment: 'g1' }]), ['assign:WRITTEN'], 'another role after an accepted gate is a plain assign');
  assert.deepEqual(ops([{ command: 'return', issue: 423, record: 'g1.r1', assignment: 'g1' }]), ['return:WRITTEN']);
  assert.deepEqual(ops([{ command: 'assign', issue: 423, role: 'G2', assignment: 'g2', supersede: true, reason: 'G2 follows G1' }]), ['assign:WRITTEN']);
  // A G2 is accepted only on its trusted PASS verdict on the task PR, at the head its return judged.
  const head = 'c'.repeat(40);
  f.github.addPr(540, { head, branch: 'feature' });
  f.github.addComment(540, { body: `Toolkit-G2: PASS ${head} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER\nLows: 0\nMediums: 0` });
  assert.deepEqual(ops([{ command: 'update', issue: 423, patch: { candidate: { branch: 'feature' } } }]), ['update:WRITTEN']);
  end('g2');
  assert.equal(state.completionAccepted(f.store.read('child', 423).doc), true);
  sameRole('G2', 'g2-delta', 'delta G2 after a PASS');
  sameRole('G2', 'g2-recheck', 'G2 recheck with no G1 round between');
  assert.equal(state.completionAccepted(f.store.read('child', 423).doc), true);
  assert.deepEqual(state.validateParent(f.parentDoc()), []);
  // The documented routes name this; if the state machine ever lets `assign` take an accepted gate's own role, change both.
  const root = path.join(__dirname, '..', '..');
  const route = fs.readFileSync(path.join(root, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'reference', 'periodic-runs.md'), 'utf8')
    .split('\n').find(line => line.startsWith('- **Gate assignments**'));
  assert.ok(route.includes("When the task's last gate is an accepted one of the same role") && route.includes('both `assign` forms are refused (`GATE_STATE`)')
    && route.includes('queue `reopen --issue <n> --assignment <id> --reason'), 'the Projects gate route names the reopen');
  const skill = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'SKILL.md'), 'utf8').split('\n').find(line => line.startsWith('**Gates.**'));
  assert.ok(skill.includes("`assign` for an accepted gate's own role is refused with or without `--supersede` (`GATE_STATE`)")
    && skill.includes('is a `reopen` under a new `--assignment`'), 'the reconciler Gates line names the reopen');
});

test('red-first: a holder order that starts, reopens or sends back a gate keeps every blocker and names no lane wait', t => {
  const f = setup(t);
  const oldWait = 'Queued in NOW: one child at a time; starts when the gate lane frees (INT-TK421-1069)';
  let n = 0;
  const run = list => f.run(f.order({ order_id: `wait-${++n}`, ops: list })).report.results;
  assert.deepEqual(run([{ command: 'update', issue: 423, patch: { lifecycle: 'ACTIVE', blockers: [oldWait, 'waits for PR 1098'] } }]).map(entry => entry.outcome), ['WRITTEN']);
  const started = run([{ command: 'assign', issue: 423, role: 'G1', assignment: 'g1-wait' }]);
  assert.deepEqual(started, [{ at: 1, command: 'assign', outcome: 'WRITTEN', handover: 'WRITTEN' }], 'nothing is dropped, so nothing is listed; the task\'s handover file follows the write');
  assert.deepEqual(f.store.read('child', 423).doc.blockers, [oldWait, 'waits for PR 1098'], 'the old text is an ordinary blocker');
  const sentBack = run([{ command: 'return', issue: 423, record: 'g1-wait.r1', assignment: 'g1-wait' }, { command: 'return', issue: 423, consume: 'g1-wait.r1', verdict: 'REOPEN' },
    { command: 'return', issue: 423, record: 'g1-wait.r2', assignment: 'g1-wait' }, { command: 'reopen', issue: 423, reason: 'the owner asked for one more fix' }]);
  assert.deepEqual(sentBack.map(entry => Object.keys(entry).join()), Array(4).fill('at,command,outcome,handover'), 'each write reports its handover file');
  assert.deepEqual(f.store.read('child', 423).doc.blockers, [oldWait, 'waits for PR 1098']);
  // The documented routes no longer name lane waits or their alarm.
  const root = path.join(__dirname, '..', '..');
  const route = fs.readFileSync(path.join(root, 'repo', 'contracts', 'claude-projects', 'web-controller-projects', 'reference', 'periodic-runs.md'), 'utf8');
  const skill = fs.readFileSync(path.join(root, 'skills', 'github-program-reconciler', 'SKILL.md'), 'utf8');
  for (const text of [route, skill]) assert.doesNotMatch(text, /Queued in NOW|lane wait|dropped_lane_waits/);
  assert.doesNotMatch(skill, /^- `QUEUED_BUT_MOVING`/m);
  assert.match(skill, /`TASK_IDLE`, `TASK_MERGED_OPEN`, `UNBLOCKED`, `BLOCKER_DEAD`, `WAIT_AGED`, `BOARD_ROW_STALE` and `AGENT_UAT_UNSTARTED` are its alarms/);
});

test('a holder order records the owner\'s answer to a G0 question on the same return, with its reason, through the one return path', t => {
  const f = setup(t);
  let n = 0;
  const run = list => f.run(f.order({ order_id: `answer-${++n}`, ops: list })).report.results.map(entry => `${entry.command}:${entry.outcome}`);
  assert.deepEqual(run([{ command: 'assign', issue: 423, role: 'G0', assignment: 'g0-q' }, { command: 'return', issue: 423, record: 'g0-q.r1', assignment: 'g0-q' },
    { command: 'return', issue: 423, consume: 'g0-q.r1', verdict: 'WAITING_OWNER' }]), ['assign:WRITTEN', 'return:WRITTEN', 'return:WRITTEN']);
  assert.equal(f.store.read('child', 423).doc.gate.state, 'WAITING_OWNER');
  assert.deepEqual(run([{ command: 'return', issue: 423, consume: 'g0-q.r1', verdict: 'ACCEPT', reason: 'the owner answered: option a' }]), ['return:WRITTEN']);
  const doc = f.store.read('child', 423).doc;
  assert.deepEqual([doc.gate.state, doc.gate.returns.map(entry => entry.verdict)], ['RETIRED', ['ACCEPT']]);
  assert.deepEqual(doc.private.gate_history.at(-1), { assignment: 'g0-q', role: 'G0', ended: 'OWNER_ANSWERED', return_id: 'g0-q.r1', verdict: 'ACCEPT', reason: 'the owner answered: option a', at: new Date(NOW).toISOString() });
  assert.throws(() => orders.validateOrder(f.order({ ops: [{ command: 'return', issue: 423, consume: 'g0-q.r1', verdict: 'ACCEPT', reason: '' }] }), { nowMs: () => NOW }), { code: 'ORDER_INVALID' }, 'a blank reason is refused whole');
});

// One-task parent patches: `outcome` sets fields on one catalogued task, so an order's size no longer grows with
// the catalogue.
const catalogue = count => Array.from({ length: count }, (_, i) => ({ issue: 1000 + i, class: 'COMMITTED', parent: 421, order: i + 1 }));
const parentWith = outcomes => state.newParent({ repository: 'acme/app', parentIssue: 421, outcomes });
const byIssue = doc => new Map(doc.outcomes.map(outcome => [outcome.issue, outcome]));

// INT-TK421-1744: a queue number is given or changed with the number command, or a holder order's `number`, only.
test('a number order gives open tasks their queue numbers, records why, and draws the page; every other field stays', t => {
  const f = setup(t);
  const before = byIssue(f.parentDoc());
  const result = f.run(f.order({ order_id: 'number-1', ops: [{ command: 'number', set: '423=2,424=1', reason: 'The owner wants the second task first' }] }));
  assert.equal(result.error, null, result.error?.message);
  const doc = f.parentDoc();
  assert.deepEqual(doc.outcomes.map(outcome => [outcome.issue, outcome.order]), [[423, 2], [424, 1]], 'catalogue entries keep their place in the list');
  for (const outcome of doc.outcomes) assert.deepEqual({ ...outcome, order: null }, { ...before.get(outcome.issue), order: null }, `#${outcome.issue}: only its number changes`);
  assert.deepEqual(Object.values(doc.private.queue_numbers).map(entry => entry.why), ['The owner wants the second task first', 'The owner wants the second task first']);
  assert.deepEqual(state.validateParent(doc), []);
});

test('a number order that would share a number, names no reason or a task not open is refused and writes nothing', t => {
  const f = setup(t);
  const stored = JSON.stringify(f.parentDoc().outcomes);
  for (const [id, op, pattern] of [
    ['number-shared', { command: 'number', set: '424=1', reason: 'first' }, /#423 already has 1: two open tasks never share a number/],
    ['number-unknown', { command: 'number', set: '999=7', reason: 'first' }, /#999 is not in the outcome catalogue yet/],
    ['number-shape', { command: 'number', set: '424=1.5', reason: 'first' }, /the task 1 or more and the number a whole number/],
    // Queue 0 (#1808 row 184) waits for a min_toolkit that reads it: a holder order is held to it like the command.
    ['number-zero-early', { command: 'number', set: '424=0', reason: 'urgent' }, /READERS_NOT_READY[^]*min_toolkit must be/],
    ['number-why', { command: 'number', set: '424=7' }, /reason/],
  ]) {
    const result = f.run(f.order({ order_id: id, ops: [op] }));
    assert.match(JSON.stringify(result.report || { error: result.error?.message }), pattern, id);
    assert.equal(JSON.stringify(f.parentDoc().outcomes), stored, `${id}: the catalogue is not written`);
  }
});

test('a one-task patch sets, replaces or removes fields on that task only', () => {
  const doc = parentWith(catalogue(300));
  const patch = { outcome: { issue: 1007, description: 'One contract for both hosts', after: [1003] } };
  assert.ok(JSON.stringify(patch).length < 1024, 'the order line stays small however long the catalogue is');
  const next = state.applyPatch('parent', doc, patch);
  const before = byIssue(doc);
  assert.deepEqual(next.outcomes.filter(outcome => JSON.stringify(outcome) !== JSON.stringify(before.get(outcome.issue))).map(outcome => outcome.issue), [1007]);
  assert.deepEqual(byIssue(next).get(1007), { ...before.get(1007), description: 'One contract for both hosts', after: [1003] });
  const cleared = state.applyPatch('parent', next, { outcome: { issue: 1007, description: null } });
  assert.deepEqual(byIssue(cleared).get(1007), { ...before.get(1007), after: [1003] }, 'null removes an optional field');
  assert.deepEqual(state.validateParent(cleared), []);
});

test('a one-task patch naming an unknown task or a field it does not set, a queue number included, is refused', () => {
  const doc = parentWith(catalogue(3));
  for (const [patch, code, pattern] of [
    [{ outcome: { issue: 9 } }, 'OUTCOME_UNKNOWN', /#9 is not in the outcome catalogue/],
    [{ outcome: { issue: 1000, colour: 'red' } }, 'PATCH_REFUSED', /outcome patch cannot set colour/],
    [{ outcome: { issue: 1000, class: 'RETIRED' } }, 'PATCH_REFUSED', /outcome patch cannot set class/],
    [{ outcome: { issue: 1000, order: 9 } }, 'PATCH_REFUSED', /cannot set order.*number command/],
    [{ outcome: { issue: 1000, name: 'x' } }, 'PATCH_REFUSED', /outcome patch cannot set name/],
    [{ outcomes: doc.outcomes.map(outcome => ({ ...outcome, name: 'x' })) }, 'PATCH_REFUSED', /the pages show the issue's own title, so rename the issue/],
    [{ outcome: { description: 'x' } }, 'USAGE', /outcome patch needs the task's issue number/],
    [{ outcomes: doc.outcomes.map(outcome => ({ ...outcome, order: outcome.order + 1 })) }, 'PATCH_REFUSED', /a queue number \(order\) is set only with the number command/],
    [{ outcome: { issue: 1000, description: 'x' }, outcomes: doc.outcomes }, 'PATCH_REFUSED', /with outcomes or outcome, never both/],
  ]) assert.throws(() => state.applyPatch('parent', doc, patch), error => error.code === code && pattern.test(error.message), JSON.stringify(patch));
});

// #1296 S2 G2 L3: a finding can resolve between queuing and running an order. Its ack or dispose has
// nothing to answer: the order skips it, says so, and runs the rest (a direct ack or dispose refuses).
test('an ack or dispose of a finding already resolved is skipped and the rest of the order runs', t => {
  const f = setup(t);
  f.store.mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, attention: doc.attention.map(entry => entry.id === NO_TASK ? { ...entry, state: 'resolved', changed_at: '2026-11-12T11:00:00.000Z' } : entry) }) });
  const dry = f.run(f.order(), ['--dry-run']);
  assert.equal(dry.error, null, dry.error?.message);
  assert.deepEqual(dry.report.ops.map(op => op.status), ['WOULD_RUN', 'ALREADY_RESOLVED', 'WOULD_RUN']);
  assert.equal(dry.report.outcome, 'READY');
  const result = f.run(f.order());
  assert.equal(result.error, null, result.error?.message);
  assert.equal(result.report.outcome, 'DONE');
  assert.deepEqual(result.report.results.map(entry => [entry.command, entry.outcome]), [['ack', 'WRITTEN'], ['dispose', 'ALREADY_RESOLVED'], ['update', 'WRITTEN']]);
  assert.equal(result.report.results[1].detail, 'already resolved, nothing to do');
  assert.equal(finding(f.parentDoc(), NO_TASK).state, 'resolved', 'nothing answered it');
  assert.equal(f.store.read('child', 423).doc.next_action, 'Controller: owner test after merge', 'the write after it ran');
  assert.deepEqual(f.parentDoc().private.holder_orders[0].done, [0, 1, 2]);
  // The same order again skips its finished writes.
  assert.deepEqual(f.run(f.order()).report.results.map(entry => entry.outcome), ['DONE_EARLIER', 'DONE_EARLIER', 'DONE_EARLIER']);
});
