'use strict';

// A blocker naming the task itself or the programme's parent is the lane's own wait, never a prerequisite
// (#1808, INT-TK421-1675, -1702). On 10 Dec 2026 fifteen tasks read NOW · BLOCKED on such blockers ("task
// #421: all 6 non-v4 build slots are in use ...; this task's next G1 starts when one frees", "task #421:
// controller chat winding down for a handover ...", and #466's own "task #466: ... its G1 starts when a
// build slot frees"), which hid real completion on the parent page; #1258 showed "Blocked: task #1258" for
// a builder that had finished days before. Blocked tasks are also read first at the turn end, and a blocker
// no check can read is named at once. Driven through the real reconcile pass on the in-memory GitHub; the
// parent here is #1, the tasks #2 and #3, and #1592 an outside task.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { laneWait } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-blockers.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-10T04:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// The 10 Dec blockers, renumbered for this fixture: the parent #421 is #1 here, the task itself #2.
const SLOT_ON_PARENT = 'task #1: all 6 non-v4 build slots are in use (PRs 1958, 1960, 1961, 1964 and builds on #1585 and #1005); this task\'s next G1 starts when one frees';
const HANDOVER_ON_PARENT = 'task #1: controller chat winding down for a handover (owner chose it, 10 Dec); the next G1 for #2 starts from the new controller chat';
const SLOT_ON_ITSELF = 'task #2: PR 1960 landed (791afbe); the last row (Actions (read) on the existing App install, then the sweep token) needs the owner\'s acceptance on GitHub once 3.279.2 is installed; its G1 starts when a build slot frees';
const FINISHED_GATE_ON_ITSELF = 'task #2: G1 g1-2-a finished; its report is in the evidence store';
const REAL = 'task #1592: automation reruns setup on its own PC once 1592 lands';

// Tasks #2 and #3, each started with an interrupted G2 and one row of two still to build, #2 listing `two`
// and #3 listing `three` as blockers.
function fixture(two, three = []) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'],
    min_toolkit: require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs')).NEW_READERS_SINCE };
  const outcomes = [2, 3].map((issue, i) => ({ issue, label: `Task ${issue}`, class: 'COMMITTED', parent: 1, order: i + 1 }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1, body: '## DONE WHEN\n\n- [x] First slice.\n- [ ] Last row.\n' });
  github.addIssue(1592, { title: 'Outside task' });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  for (const [issue, pr, list] of [[2, 1960, two], [3, 1961, three]]) {
    github.addPr(pr, { head: String(issue).repeat(40).slice(0, 40).replace(/[^0-9a-f]/g, 'a'), body: `Refs #${issue}`, merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
    mutate(issue, doc => ({ ...state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number: pr } }, { assignment: `g2-${issue}-a`, role: 'G2' }), { reason: 'stopped' }),
      blockers: list, private: { ...doc.private, done_when: { ticked: 1, total: 2 } } }));
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.282.0', now: clock });
  const parent = () => store.read('parent', 1).doc;
  const docs = () => new Map([2, 3].map(issue => [issue, store.read('child', issue).doc]));
  const facts = () => state.boardFacts(parent(), docs(), { now: clock() });
  const outcome = n => parent().outcomes.find(entry => entry.issue === n);
  return {
    github, binding, store, mutate, parent, docs, facts, clock,
    run: () => pass().run({ apply: true }),
    time: ms => { now = ms; },
    open: code => state.openFindings(parent().attention || []).filter(entry => entry.code === code).map(entry => entry.issue),
    band: n => state.taskBand(outcome(n), docs().get(n), facts()),
    close: n => Object.assign(github.issues.get(n), { state: 'closed', state_reason: 'completed', closed_at: clock() }),
  };
}

test('red-first (row 48): the 10 Dec lane-wait blockers never show NOW · BLOCKED; each reads LANE HELD with its wait as the reason', () => {
  for (const text of [SLOT_ON_PARENT, HANDOVER_ON_PARENT, SLOT_ON_ITSELF, FINISHED_GATE_ON_ITSELF]) {
    const f = fixture([text]);
    const band = f.band(2);
    assert.equal(band.status, 'NOW · LANE HELD', text);
    assert.ok(band.reason.startsWith(`Lane wait: ${text.slice(0, 80)}`), `the wait shows on the board as its own reason: ${band.reason}`);
    assert.equal(band.chore, null, 'no controller chore: the pick takes it');
  }
  // A real prerequisite beside a lane wait still blocks, and names only what holds the task.
  const mixed = fixture([SLOT_ON_PARENT, REAL]).band(2);
  assert.deepEqual([mixed.status, mixed.reason], ['NOW · BLOCKED', `Blocked: ${REAL}`]);
});

test('red-first (row 48): the pick takes a lane-wait task first, ahead of the queue', () => {
  const f = fixture([SLOT_ON_PARENT]);
  const parent = f.parent();
  const order = state.pickOrder(parent, f.docs(), f.facts());
  assert.deepEqual(order.rows.slice(0, 2).map(row => [row.outcome.issue, row.band, row.waits, row.chore]),
    [[2, 'NOW · LANE HELD', false, null], [3, 'NOW · LANE HELD', false, null]], 'held work first, nothing marked waiting');
  assert.equal(state.freeLanePick(parent, f.docs(), f.facts()), 2);
  assert.deepEqual(state.heldTasks(parent, f.docs(), f.facts()), [2, 3], 'a lane wait never frees the lane either');
});

test('red-first (row 47): a sweep clears a stale lane-wait blocker with UNBLOCKED, naming it the lane\'s own wait; a real one still waits', () => {
  for (const text of [SLOT_ON_PARENT, FINISHED_GATE_ON_ITSELF]) {
    const f = fixture([text]);
    const report = f.run();
    assert.deepEqual(f.open('UNBLOCKED'), [2], text);
    assert.ok(report.findings.find(entry => entry.code === 'UNBLOCKED').detail.startsWith(`every blocker it lists is met now or is its lane's own wait: its lane's own wait, not a prerequisite (put it in next_action): "${text.slice(0, 60)}`));
    assert.notEqual(f.band(2).status, 'NOW · BLOCKED');
    // The controller removes it; the finding resolves.
    f.mutate(2, () => ({ blockers: [] }));
    f.time(epoch + HOUR); f.run();
    assert.deepEqual(f.open('UNBLOCKED'), []);
  }
  const f = fixture([SLOT_ON_PARENT, REAL]);
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], '#1592 is still open');
  f.close(1592);
  f.time(epoch + HOUR); const report = f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2]);
  assert.match(report.findings.find(entry => entry.code === 'UNBLOCKED').detail, /^every blocker it lists is met now or is its lane's own wait: "task #1592: automation reruns setup on its own PC once 1592 lands"; its lane's own wait, not a prerequisite \(put it in next_action\): "task #1: all 6/);
});

test('red-first (row 48): update refuses to write a lane-wait blocker and says to use next_action; removing a stored one passes', () => {
  const f = fixture([]);
  const parentDoc = f.parent();
  const doc = f.docs().get(2);
  const patch = blockers => state.applyPatch('child', doc, { blockers }, { writer: holder, parentDoc });
  for (const text of [SLOT_ON_PARENT, HANDOVER_ON_PARENT, SLOT_ON_ITSELF]) {
    assert.throws(() => patch([text]), error => error.code === 'PATCH_REFUSED' && /lane's own wait, not a prerequisite, so it is never written/.test(error.message) && /in next_action instead/.test(error.message), text);
  }
  assert.deepEqual(patch([REAL]).blockers, [REAL], 'a real prerequisite is written');
  // One an older copy stored may stay beside a new real one, or be removed.
  const stored = { ...doc, blockers: [SLOT_ON_PARENT] };
  assert.deepEqual(state.applyPatch('child', stored, { blockers: [SLOT_ON_PARENT, REAL] }, { writer: holder, parentDoc }).blockers, [SLOT_ON_PARENT, REAL]);
  assert.deepEqual(state.applyPatch('child', stored, { blockers: [] }, { writer: holder, parentDoc }).blockers, []);
  // Without the parent document only the task's own number is known.
  assert.deepEqual(state.applyPatch('child', doc, { blockers: [SLOT_ON_PARENT] }, { writer: holder, parentDoc: null }).blockers, [SLOT_ON_PARENT]);
});

test('red-first (row 47): the turn-end prerequisite read leaves lane waits out, so a task never waits on its parent closing', () => {
  const f = fixture([SLOT_ON_PARENT, REAL], [HANDOVER_ON_PARENT]);
  assert.deepEqual(state.prerequisiteWaits(f.parent(), f.docs(), { now: f.clock() }), [{ issue: 2, on: [{ kind: 'task', number: 1592 }] }],
    'only #1592 is read; #3, waiting only on its lane, has nothing to read');
});

test('red-first (row 47): status --turn-end reads every NOW · BLOCKED task first, and a lane wait reads `lane`', () => {
  // #2 lists only its own lane's wait (LANE HELD, graph order first); #3 waits on the open #1592 (BLOCKED).
  const f = fixture([SLOT_ON_ITSELF], [REAL]);
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-wait-turn-end-')); temps.push(dir);
  let out = '';
  const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.282.0',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: f.clock, stdout: { write: text => { out += text; } } };
  assert.equal(cli.main(['status', '--turn-end', '--json'], deps), 0);
  const read = JSON.parse(out);
  assert.deepEqual(read.blocked.map(task => [task.issue, task.status, task.unblocked, task.entries.map(entry => entry.result)]),
    [[3, 'NOW · BLOCKED', false, ['unmet']], [2, 'NOW · LANE HELD', true, ['lane']]]);
  out = ''; cli.main(['status', '--turn-end'], deps);
  assert.match(out, /^#3 NOW · BLOCKED: still blocked\n- unmet: task #1592: automation reruns/m);
  assert.match(out, /^#2 NOW · LANE HELD: UNBLOCKED: remove its blockers \(a blocker naming the task itself or the parent is its lane's own wait: put that wait in next_action\) and resume it in its own lane when it waited only on its own pull request or its own lane, else in the next free lane\n- lane: task #2: PR 1960 landed/m);
  assert.ok(out.indexOf('#3 NOW · BLOCKED') < out.indexOf('#2 NOW · LANE HELD'), 'blocked first');
});

test('red-first (row 47): a blocker no check can read is named at the first turn end, not four hours later', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.run();
  assert.deepEqual(f.open('BLOCKED_RECHECK'), [2]);
  assert.deepEqual(state.netCallout(f.parent().attention, epoch).entries.filter(entry => entry.code === 'BLOCKED_RECHECK').map(entry => [entry.ref, entry.state]), [['#2', 'new']]);
  assert.equal(state.FINDING_CODES.BLOCKED_RECHECK.ack_max_hours, 24, 'an ack still lasts at most a day');
});

test('the lane-wait reader is default-deny: only an exact `task #<own or parent>:` clause is one', () => {
  const own = { issue: 1592, parent: 421 };
  assert.equal(laneWait('task #1592: its G1 starts when a build slot frees', own), true);
  assert.equal(laneWait('task #421: controller handover', own), true);
  for (const text of ['task #1593: another task', 'pr #1592: its own PR is ownPrWait, not this', 'Task #421: x', 'task #0421: x', 'task #421 x', '#421: x', ' task #421: x',
    'owner #421 after 2026-12-10: x', 'toolkit 3.282.0: x', `task #421: x${String.fromCodePoint(0x2028)}`, null, 421]) {
    assert.equal(laneWait(text, own), false, JSON.stringify(text));
  }
  assert.equal(laneWait('task #421: x', { issue: 1592 }), false, 'without the parent only the task itself is known');
  assert.equal(laneWait('task #1592: x', {}), false, 'nothing known: nothing is a lane wait');
  hostile.expectDefaultDeny(assert, text => laneWait(text, own), hostile.cases(hostile.FAMILIES, ['text']));
});
