'use strict';

// A blocker naming the task itself or the programme's parent is the lane's own wait, never a prerequisite
// (#1808, INT-TK421-1675, -1702). On 10 Dec 2026 fifteen tasks read BLOCKED on such blockers ("task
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
const { laneWait, checkBlocker } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-blockers.cjs'));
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
// The 14 Dec blockers (#1808 row 63), word for word: each waits only for a build slot or the pick order,
// whatever task or pull request it names, yet showed its task Blocked on the parent page.
const SLOT_WAITS = [
  'pr #2092: build slots are full; a new G1 build starts in the next free slot by the pick order',
  'pr #2090: build slots are full (7 PRs plus the #1047 and #1808 builds); a new G1 build starts in the next free slot by the pick order',
  'pr #2093: build slots are full (9 of 9 with the fix rounds); a new G1 build starts in the next free slot by the pick order',
  'task #1980: build slots go by the pick order; this task starts in a free slot after #1980',
  // The same waits in the queue number's own words.
  'pr #2092: a new G1 build starts in the next free slot by queue number',
  'task #1980: build slots go by queue number; this task starts in a free slot after #1980',
  'task #1980: waits for its queue number',
  'build slots: all in use; its next slice starts when one frees, after #1030 and #2044',
  'pr #2089: build slots are full; the next #1005 G1 (open rows 2, 3, 21, 22, 33, 35, 36, 39-42) starts in the next free slot by the pick order',
];
// Real prerequisites that mention a slot, a lane or the pick order, and a 14 Dec wait on the owner: each still holds.
const SLOT_MENTIONS = [
  'pr #2092: lands first; that frees a build slot',
  'task #1592: its schema change must land first; then this starts in the next free slot',
  'toolkit 3.311.0: the slot reader ships there',
  'pr #2092: the lane reader it adds must merge first',
  'task #1592: slots are counted by its new reader; it must land first',
  'task #1592: waits for the slot reader',
  'pr #2050: pick order fix must land first',
  'session start: the app starts gate chats only in a turn the owner opens; delta review g2d-1005-pr2090 of PR 2090 at 0cb30ee starts at the owner next message',
  // PR 2098 G2 M1: the slot, lane or pick-order word does not end its phrase, so each is a real prerequisite.
  'task #1592: waits for the pick order redesign',
  'task #1592: waits for the queue number command to land',
  'task #1592: no lane for OpenCode until #1592 ships its launcher',
  'task #1592: no lanes to run OpenCode gates until #1592 ships its launcher',
  'task #1592: waits for the lanes: #1592 ships them',
  'pr #2100: waits on the lane: its G2 is not done',
  'task #1592: the lane is full of stale assignments; clean them first',
  'pr #2000: starts in a lane that #2000 adds',
  'pr #2050: in pick order terms it lands first',
  // A dash or bracket tail is part of the reason (#1808 row 228). Red on 8c9365b: each read as a lane wait.
  'task #1592: lanes are busy - another task must land first',
  'pr #2092: build slots are full (and #2092 must land first)',
  'owner #421 after 2026-12-14: waits for a free slot the owner approves',
  'toolkit 3.311.0: no slot to run until this release ships the runner',
  // The live v4 blockers on #1335, #1474, #1599 and #1656, word for word: they wait on #1256, never on a slot.
  'task #1256: every lane is on v4 first (INT-TK421-1529); picked for a lane after the v4 sync run',
  'task #1256: every lane is on v4 first; then the joint redesign G0 on #1678 plans this (INT-TK421-1529, -1530)',
];
// The 10 Dec slot-wait wording (SLOT_ON_PARENT and SLOT_ON_ITSELF below) under a `pr #` clause, as the controller
// wrote slot waits on 14 Dec, and the same wait without "are" (PR 2098 G2 M2): each is the lane's own wait too.
const SLOT_WAITS_ON_PR = [
  'pr #1592: its G1 starts when a build slot frees',
  'pr #1592: all 6 non-v4 build slots are in use (PRs 1958, 1960); this task\'s next G1 starts when one frees',
  'pr #1592: build slots full; starts in the next free slot',
  // A comma that joins two slot waits (#1808 row 227). Red on 8c9365b: it showed Blocked.
  'pr #1592: build slots are full, its G1 starts when one frees',
];

// Tasks #2 and #3, each started with an interrupted G2 and one row of two still to build, #2 listing `two`
// and #3 listing `three` as blockers.
function fixture(two, three = []) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'],
    min_toolkit: require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs')).NEW_READERS_SINCE };
  const outcomes = [2, 3].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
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

test('red-first (row 48): the 10 Dec lane-wait blockers never show BLOCKED; each reads NEXT UP with its wait as the reason', () => {
  for (const text of [SLOT_ON_PARENT, HANDOVER_ON_PARENT, SLOT_ON_ITSELF, FINISHED_GATE_ON_ITSELF]) {
    const f = fixture([text]);
    const band = f.band(2);
    assert.equal(band.status, 'NEXT UP', text);
    assert.ok(band.reason.startsWith(`Lane wait: ${text.slice(0, 80)}`), `the wait shows on the board as its own reason: ${band.reason}`);
    assert.equal(band.chore, null, 'no controller chore: the pick takes it');
  }
  // A real prerequisite beside a lane wait still blocks, and names only what holds the task.
  const mixed = fixture([SLOT_ON_PARENT, REAL]).band(2);
  assert.deepEqual([mixed.status, mixed.reason], ['BLOCKED', `Blocked: ${REAL}`]);
});

test('red-first (row 48): the pick takes a lane-wait task first, ahead of the queue', () => {
  const f = fixture([SLOT_ON_PARENT]);
  const parent = f.parent();
  const order = state.pickOrder(parent, f.docs(), f.facts());
  assert.deepEqual(order.rows.slice(0, 2).map(row => [row.outcome.issue, row.band, row.waits, row.chore]),
    [[2, 'NEXT UP', false, null], [3, 'NEXT UP', false, null]], 'held work first, nothing marked waiting');
  assert.equal(state.freeLanePick(parent, f.docs(), f.facts()), 2);
  assert.deepEqual(state.heldTasks(parent, f.docs(), f.facts()), [2, 3], 'a lane wait never frees the lane either');
});

test('red-first (row 47): a sweep clears a stale lane-wait blocker with UNBLOCKED, naming it the lane\'s own wait; a real one still waits', () => {
  for (const text of [SLOT_ON_PARENT, FINISHED_GATE_ON_ITSELF]) {
    const f = fixture([text]);
    const report = f.run();
    assert.deepEqual(f.open('UNBLOCKED'), [2], text);
    assert.ok(report.findings.find(entry => entry.code === 'UNBLOCKED').detail.startsWith(`every blocker it lists is met now or is its lane's own wait: its lane's own wait, not a prerequisite (put it in next_action): "${text.slice(0, 60)}`));
    assert.notEqual(f.band(2).status, 'BLOCKED');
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
  // Without the parent document only the task's own number is known; a slot wait is refused whatever it names (row 63).
  assert.deepEqual(state.applyPatch('child', doc, { blockers: [HANDOVER_ON_PARENT] }, { writer: holder, parentDoc: null }).blockers, [HANDOVER_ON_PARENT]);
  assert.throws(() => state.applyPatch('child', doc, { blockers: [SLOT_ON_PARENT] }, { writer: holder, parentDoc: null }), /never written/);
});

test('red-first (row 63): a 14 Dec slot-wait blocker never shows Blocked, whatever it names; it reads NEXT UP and the sweep raises UNBLOCKED', () => {
  for (const text of [...SLOT_WAITS, ...SLOT_WAITS_ON_PR]) {
    const f = fixture([text]);
    const band = f.band(2);
    assert.equal(band.status, 'NEXT UP', text);
    // The whole reason, once (PR 2098 G2 L1: a free-text slot wait also showed as `; Note: <text>` with a note chore).
    assert.deepEqual([band.reason, band.chore], [`Lane wait: ${text}`, null], text);
    f.run();
    assert.deepEqual(f.open('UNBLOCKED'), [2], text);
    assert.deepEqual(f.open('BLOCKED_RECHECK'), [], 'a slot wait is read, never sent for a hand recheck');
    assert.equal(checkBlocker(text, {}, () => 0, {}).result, 'lane', 'lane-held even with no task or parent known');
  }
  // Beside a real prerequisite the task still blocks, and only on that one.
  const mixed = fixture([SLOT_WAITS[0], REAL]).band(2);
  assert.deepEqual([mixed.status, mixed.reason], ['BLOCKED', `Blocked: ${REAL}`]);
});

test('red-first (row 63): update refuses a slot-wait blocker and says to use next_action; a real prerequisite mentioning a slot is written', () => {
  const f = fixture([]);
  const parentDoc = f.parent();
  const doc = f.docs().get(2);
  const patch = blockers => state.applyPatch('child', doc, { blockers }, { writer: holder, parentDoc });
  for (const text of [...SLOT_WAITS, ...SLOT_WAITS_ON_PR]) {
    assert.throws(() => patch([text]), error => error.code === 'PATCH_REFUSED' && /lane's own wait, not a prerequisite, so it is never written/.test(error.message)
      && /a build slot, a free lane or the pick order/.test(error.message) && /in next_action instead/.test(error.message), text);
    assert.throws(() => state.applyPatch('child', doc, { blockers: [text] }, { writer: holder, parentDoc: null }), /PATCH_REFUSED|never written/, 'refused without the parent too');
  }
  for (const text of SLOT_MENTIONS) {
    assert.deepEqual(patch([text]).blockers, [text], text);
    assert.equal(laneWait(text, { issue: 2, parent: 1 }), false, text);
  }
});

test('red-first (row 63): a real prerequisite that mentions a slot still shows Blocked; a free-text note is never a lane wait', () => {
  for (const text of SLOT_MENTIONS) {
    const band = fixture([text]).band(2);
    if (/^(?:task|pr|toolkit) /.test(text)) assert.deepEqual([band.status, band.reason], ['BLOCKED', `Blocked: ${text}`], text);
    else assert.ok(!band.reason.includes('Lane wait'), band.reason);
  }
});

test('red-first (row 47): the turn-end prerequisite read leaves lane waits out, so a task never waits on its parent closing', () => {
  const f = fixture([SLOT_ON_PARENT, REAL], [HANDOVER_ON_PARENT]);
  assert.deepEqual(state.prerequisiteWaits(f.parent(), f.docs(), { now: f.clock() }), [{ issue: 2, on: [{ kind: 'task', number: 1592 }] }],
    'only #1592 is read; #3, waiting only on its lane, has nothing to read');
});

test('red-first (row 47): status --turn-end reads every BLOCKED task first, and a lane wait reads `lane`', () => {
  // #2 lists only its own lane's wait (UNBLOCKED, graph order first); #3 waits on the open #1592 (BLOCKED).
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
    [[3, 'BLOCKED', false, ['unmet']], [2, 'UNBLOCKED', true, ['lane']]]);
  out = ''; cli.main(['status', '--turn-end'], deps);
  assert.match(out, /^#3 BLOCKED: still blocked\n- unmet: task #1592: automation reruns/m);
  assert.match(out, /^#2 UNBLOCKED: UNBLOCKED: remove its blockers \(a blocker naming the task itself or the parent, or waiting for a build slot, a free lane or the pick order, is no prerequisite: put that wait in next_action\) and resume it when a free lane comes to it: after a finished pull request to land and before new work, by its own queue number\n- lane: task #2: PR 1960 landed/m);
  assert.ok(out.indexOf('#3 BLOCKED') < out.indexOf('#2 UNBLOCKED'), 'blocked first');
});

test('red-first (row 47): a blocker no check can read is named at the first turn end, not four hours later', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.run();
  assert.deepEqual(f.open('BLOCKED_RECHECK'), [2]);
  assert.deepEqual(state.netCallout(f.parent().attention, epoch).entries.filter(entry => entry.code === 'BLOCKED_RECHECK').map(entry => [entry.ref, entry.state]), [['#2', 'new']]);
  assert.equal(state.FINDING_CODES.BLOCKED_RECHECK.ack_max_hours, 24, 'an ack still lasts at most a day');
});

test('the lane-wait reader is default-deny: an exact `task #<own or parent>:` clause, or a first reason that waits for a slot, a lane or the pick order', () => {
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
  // A slot wait is read only from plain one-line text: a hidden mark or a line break makes it no lane wait.
  for (const mark of [0x2028, 0x200b, 0x202e, 0x0a, 0xfeff]) {
    assert.equal(laneWait(`build slots are full${String.fromCodePoint(mark)}; x`, own), false, mark.toString(16));
  }
  assert.equal(laneWait(`build slots are full; ${'x'.repeat(500)}`, own), false, 'over 500 characters: the cap bounds the work');
});
