'use strict';

// One work queue on the programme graph: tasks in flight keep their bands on top, every other open
// task is QUEUED in work order (priority, then quick wins, then other work, then tasks marked last),
// with hard dependencies held and `order` as the tie-break. Driven through the real reconcile pass.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const SHA = 'a'.repeat(40);
const epoch = Date.parse('2026-11-08T00:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// `tasks` are outcome fields plus `lifecycle` (default PLANNED, so the task is queued).
function fixture(tasks, { repository = 'example.test/app' } = {}) {
  const github = new FakeGitHub({ repository, store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = tasks.map(({ lifecycle: _lifecycle, ...task }, i) => ({ label: `Task ${task.issue}`, class: 'COMMITTED', parent: 1, order: i + 1, ...task }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1 });
  let now = epoch;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(now).toISOString() });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const [i, outcome] of outcomes.entries()) {
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = tasks[i].lifecycle || 'PLANNED';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: () => new Date(now).toISOString() });
  const child = n => store.read('child', n).doc;
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const rows = () => github.issues.get(1).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim()));
  return { github, binding, store, pass, run: () => pass().run({ apply: true }), child, mutate, rows, parent: () => store.read('parent', 1).doc, time: ms => { now = ms; } };
}
const issuesOf = rows => rows.map(([issue]) => Number(issue.slice(1)));
const openCodes = f => (f.parent().attention || []).filter(entry => ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.code);

// Large P1, small P1, small normal, a dependent pair (the dependent first by hand order), a normal
// task with no size, a task marked last and an optional task.
const WORK_ORDER = [
  { issue: 2, priority: 'P1', size: 'L' },
  { issue: 3, priority: 'P1', size: 'S' },
  { issue: 4, size: 'S' },
  { issue: 8, after: [9] },
  { issue: 9 },
  { issue: 5 },
  { issue: 6, last: true },
  { issue: 7, class: 'OPTIONAL' },
];

test('red-first: the queue runs priority (small first), quick wins, other work with the dependent after its prerequisite, then tasks marked last', () => {
  const f = fixture(WORK_ORDER);
  f.run();
  assert.deepEqual(f.rows().map(([issue, status]) => `${issue} ${status}`), ['#3 QUEUED', '#2 QUEUED', '#4 QUEUED', '#9 QUEUED', '#8 QUEUED', '#5 QUEUED', '#6 QUEUED', '#7 QUEUED']);
  assert.deepEqual(f.github.issues.get(1).subs, [3, 2, 4, 9, 8, 5, 6, 7], 'native sub-issues follow the queue');
  assert.match(f.github.issues.get(1).body, /Order: WORKING · IN PROGRESS, WORKING · AWAITING SIGN-OFF, WORKING · LANE HELD, WORKING · PAUSED, BLOCKED \(each in queue order: by Queue #, else in work order\), then QUEUED \(tasks not started\) in work order \(priority, then quick wins, then other work, then tasks marked last; a task follows the tasks it waits for, and one waiting on another keeps its place\)/);
  assert.equal(f.pass().plan().effects.filter(effect => effect.kind === 'reorder').length, 0, 'a second pass plans no reorder');
});

test('P0 leads P1 and size breaks ties inside the priority step; order and then the child number break the rest', () => {
  const f = fixture([{ issue: 2, priority: 'P1' }, { issue: 3, priority: 'P1', size: 'M' }, { issue: 4, priority: 'P0', size: 'L' }, { issue: 5, size: 'S', order: 9 }, { issue: 6, size: 'S', order: 9 }]);
  f.run();
  assert.deepEqual(issuesOf(f.rows()), [4, 3, 2, 5, 6]);
  assert.match(f.pass().plan().findings.find(entry => entry.code === 'ORDER_TIE').detail, /^#5, #6 share order 9 in the quick step of the queue/);
});

test('no new fields: started tasks never queue (WORKING · LANE HELD, with a note or not); planned rows queue by order, then issue', () => {
  const f = fixture([{ issue: 2, order: 5 }, { issue: 3, order: 2, lifecycle: 'ACTIVE' }, { issue: 4, order: 3 }, { issue: 5, order: 1, lifecycle: 'ACTIVE' }, { issue: 6, order: 3 }]);
  f.mutate(5, () => ({ blockers: ['Laptop offline'] }));
  f.run();
  assert.deepEqual(f.rows(), [['#5', 'WORKING · LANE HELD', 'Note: Laptop offline (replace with a readable blocker)'], ['#3', 'WORKING · LANE HELD', 'Nobody on it'], ['#4', 'QUEUED', '-'], ['#6', 'QUEUED', '-'], ['#2', 'QUEUED', '-']]);
});

test('started tasks stay above the queue: a gate starting over a note, a sign-off, the agent\'s owed UAT and a readable blocker; CURRENT lists only work in flight', () => {
  const MERGED = { merged: true, mergedAt: '2026-11-07T00:00:00Z' };
  const f = fixture([{ issue: 2, priority: 'P0' }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4, lifecycle: 'ACTIVE' }, { issue: 5, lifecycle: 'ACTIVE' }, { issue: 6, lifecycle: 'ACTIVE' }]);
  f.github.addPr(33, { head: SHA, body: 'Refs #3', ...MERGED }); f.github.addPr(44, { head: SHA, body: 'Refs #4', ...MERGED });
  f.mutate(3, doc => ({ pr: { ...doc.pr, number: 33 }, uat: { state: 'PENDING', at_head: SHA } }));
  f.mutate(4, doc => ({ pr: { ...doc.pr, number: 44 } }));
  f.mutate(5, doc => ({ ...state.assignGate(doc, { assignment: 'g1-a1', role: 'G1', now: new Date(epoch).toISOString() }), blockers: ['Waiting for a key'] }));
  f.mutate(6, () => ({ blockers: ['task #2: the P0 task lands first'] }));
  f.run();
  assert.deepEqual(f.rows().map(([issue, status, waiting]) => `${issue} ${status} ${waiting}`), ['#5 WORKING · IN PROGRESS G1 starting', '#4 WORKING · AWAITING SIGN-OFF Controller: close it',
    '#3 WORKING · PAUSED Agent: UAT on PR #33 owed, not started', '#6 BLOCKED Blocked: task #2: the P0 task lands first', '#2 QUEUED -']);
  const current = f.github.issues.get(1).body.split('**In progress**')[1].split('\n\n')[0];
  assert.deepEqual(current.trim().split('\n').map(line => line.split(' ')[1]), ['#5'], 'only work a session is at leaves the holds');
  assert.match(f.github.issues.get(1).body, /Holds: 3 /, 'the sign-off, the owed agent UAT and the blocked task are holds');
});

test('the same state always gives the same bytes, whatever order the catalogue lists its tasks in', () => {
  const f = fixture(WORK_ORDER);
  f.run();
  const parent = f.parent();
  const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)]));
  const facts = doc => state.boardFacts(doc, children, { now: epoch });
  const render = doc => [state.renderParentBlockBody(doc, children, new Map(), new Map(), facts(doc)), state.renderCurrentBlockBody(doc, children, new Map(), new Date(epoch).toISOString(), null, facts(doc))].join('\n');
  const shuffled = { ...parent, outcomes: [...parent.outcomes].reverse() };
  assert.equal(render(shuffled), render(parent));
  assert.equal(render(parent), render(structuredClone(parent)));
  assert.deepEqual(state.queueOrder([...parent.outcomes].reverse()).rows.map(outcome => outcome.issue), state.queueOrder(parent.outcomes).rows.map(outcome => outcome.issue));
});

// INT-TK421-1473 (replacing "blocked sorts after ready"): a queued task waiting on another keeps its
// priority place, marked with what it waits on; the pick skips it and takes it once that task closes.
// Started work nobody is on (WORKING · LANE HELD) is picked before any queued task (INT-TK421-1507). Shaped like
// #1296 on 2 Dec 2026: a P0 task ordered after a started task (#1678).
const boardOf = f => { const parent = f.parent(); const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)])); return { parent, children, facts: state.boardFacts(parent, children, { now: epoch }) }; };
test('red-first: a queued task waiting on another keeps its place, marked; the pick skips it, takes paused work first, and takes it once the other closes', () => {
  const f = fixture([{ issue: 2, priority: 'P0', size: 'S', after: [9] }, { issue: 3, priority: 'P0', size: 'M' }, { issue: 4, size: 'S' }, { issue: 5, after: [2] }, { issue: 6 }, { issue: 9, lifecycle: 'ACTIVE' }]);
  f.run();
  assert.deepEqual(f.rows().map(([issue, status, waiting]) => `${issue} ${status} ${waiting}`),
    ['#9 WORKING · LANE HELD Nobody on it', '#2 QUEUED waits on #9', '#3 QUEUED -', '#4 QUEUED -', '#5 QUEUED waits on #2', '#6 QUEUED -'], 'the waiting P0 keeps its place at the top of the queue');
  const { parent, children, facts } = boardOf(f);
  const queue = state.explainQueue(parent, children, facts);
  assert.deepEqual(queue.rows.map(row => [row.place, row.issue, row.band, row.waits]),
    [[1, 9, 'WORKING · LANE HELD', false], [2, 2, 'QUEUED', true], [3, 3, 'QUEUED', false], [4, 4, 'QUEUED', false], [5, 5, 'QUEUED', true], [6, 6, 'QUEUED', false]]);
  assert.equal(queue.next, 9, 'paused work is picked first');
  assert.equal(queue.rows[1].why, 'priority P0, size S, order 1, after #9, waits (waits on #9), skipped by the pick');
  // Once #9 closes, #2 is the next pick from the place it kept.
  f.mutate(9, () => ({ lifecycle: 'DONE' }));
  Object.assign(f.github.issues.get(9), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  f.run();
  const after = boardOf(f);
  const next = state.explainQueue(after.parent, after.children, after.facts);
  assert.equal(next.next, 2);
  assert.deepEqual(f.rows().filter(([, status]) => status === 'QUEUED').map(([issue, , waiting]) => `${issue} ${waiting}`), ['#2 -', '#3 -', '#4 -', '#5 waits on #2', '#6 -']);
});

// Controller chores never take a lane (INT-TK421-1529, #1467 S6): paused tasks whose next step is the
// controller's (a merge due, a free-text note to rewrite, rows a merged PR settled to tick) keep their place in the
// pick order, marked as the controller's to-do now, and the pick skips them for the first lane work. Red on
// the S4 head: the pick took the P0 merge due. The rows chore needs an open ROWS_UNTICKED for the task (the
// sweep's word that a merged PR's rows wait to be ticked, #1808 S2 matrix M1).
const ROWS_DUE = { id: 'd'.repeat(12), code: 'ROWS_UNTICKED', issue: 4, state: 'new', changed_at: new Date(epoch).toISOString() };
const rowsBoard = (f, attention = []) => { const parent = { ...f.parent(), attention }; const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)])); return { parent, children, facts: state.boardFacts(parent, children, { now: epoch }) }; };
test('red-first: a paused task whose next step is a controller chore keeps its place, is marked the controller\'s to-do, and the pick skips it', () => {
  const f = fixture([{ issue: 2, priority: 'P0' }, { issue: 3, priority: 'P0' }, { issue: 4, priority: 'P0' }, { issue: 5, lifecycle: 'ACTIVE' }, { issue: 6 }]);
  f.mutate(2, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 20, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } }));
  f.mutate(3, () => ({ lifecycle: 'ACTIVE', blockers: ['after the design review'] }));
  f.mutate(4, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 40, state: 'MERGED', head: SHA }, private: { ...doc.private, done_when: { ticked: 1, total: 3 } } }));
  const { parent, children, facts } = rowsBoard(f, [ROWS_DUE]);
  const queue = state.explainQueue(parent, children, facts);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.band, row.chore]),
    [[2, 'WORKING · LANE HELD', 'merge'], [3, 'WORKING · LANE HELD', 'note'], [4, 'WORKING · LANE HELD', 'rows'], [5, 'WORKING · LANE HELD', null], [6, 'QUEUED', null]]);
  assert.equal(queue.next, 5, 'the first lane work, past the three chores');
  assert.match(queue.rows[0].why, /, controller's to-do now \(merge due\), skipped by the pick$/);
  assert.deepEqual(queue.chores, [{ issue: 2, kind: 'merge', step: state.CONTROLLER_CHORES.merge }, { issue: 3, kind: 'note', step: state.CONTROLLER_CHORES.note }, { issue: 4, kind: 'rows', step: state.CONTROLLER_CHORES.rows }]);
  assert.deepEqual(state.pickOrder(parent, children, facts).rows.map(row => row.chore?.kind ?? null), ['merge', 'note', 'rows', null, null], 'pickOrder carries the same test');
});

// #1808 S2 (matrix M2, M3; shaped like #466, #1030 and #1005 on 7 Dec): a started task with a merged PR and
// rows left, but no open ROWS_UNTICKED, has rows nobody built yet. That is lane work: the pick offers it, held
// by its lane, ahead of queued work. Red on main: chore `rows`, skipped by the pick.
test('red-first (#1808 S2): a merged task with rows left and no open ROWS_UNTICKED is lane work the pick offers; an acknowledged one stays a chore, a disposed or resolved one does not', () => {
  const f = fixture([{ issue: 4, priority: 'P0' }, { issue: 5 }, { issue: 6 }]);
  f.mutate(4, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 40, state: 'MERGED', head: SHA }, private: { ...doc.private, done_when: { ticked: 1, total: 3 } } }));
  const free = rowsBoard(f);
  const queue = state.explainQueue(free.parent, free.children, free.facts);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.band, row.chore]), [[4, 'WORKING · LANE HELD', null], [5, 'QUEUED', null], [6, 'QUEUED', null]]);
  assert.equal(queue.next, 4, 'the held task first, ahead of queued work');
  assert.deepEqual(queue.chores, []);
  assert.equal(state.taskBand(free.parent.outcomes[0], free.children.get(4), free.facts).reason, 'Merged; 2 of 3 rows left to build');
  assert.equal(state.controllerChore(free.parent.outcomes[0], free.children.get(4), free.facts), null);
  for (const [findingState, chore] of [['acknowledged', 'rows'], ['disposed', null], ['resolved', null]]) {
    const board = rowsBoard(f, [{ ...ROWS_DUE, state: findingState }]);
    assert.equal(state.pickOrder(board.parent, board.children, board.facts).rows[0].chore?.kind ?? null, chore, findingState);
  }
  const other = rowsBoard(f, [{ ...ROWS_DUE, issue: 5 }]);
  assert.equal(state.pickOrder(other.parent, other.children, other.facts).rows[0].chore, null, 'another task\'s finding does not make this one a chore');
});

test('a never-started task listing a blocker (shaped like #1223) keeps its place, shows its blocker, and the pick skips it', () => {
  const f = fixture([{ issue: 2, priority: 'P0', size: 'S' }, { issue: 3, priority: 'P0', size: 'M' }, { issue: 4, size: 'S' }]);
  f.mutate(2, () => ({ blockers: ['owner #2 after 2026-12-09: Projects scheduled tasks stay paused'] }));
  f.run();
  assert.deepEqual(f.rows().map(([issue, , waiting]) => `${issue} ${waiting}`), ['#2 Blocked: owner #2 after 2026-12-09: Projects scheduled tasks stay paused', '#3 -', '#4 -']);
  const { parent, children, facts } = boardOf(f);
  assert.equal(state.explainQueue(parent, children, facts).next, 3);
});

test('a dependency loop is reported once and never looped: both tasks keep their step order', () => {
  const f = fixture([{ issue: 2, after: [3] }, { issue: 3, after: [2] }, { issue: 4, after: [3] }, { issue: 5, size: 'S' }]);
  const report = f.run();
  assert.deepEqual(issuesOf(f.rows()), [5, 2, 3, 4], 'the loop keeps hand order; a task waiting on it still follows it');
  assert.deepEqual(report.findings.filter(entry => entry.code === 'DEPENDENCY_CYCLE').map(entry => entry.detail.split(' wait')[0]), ['#2, #3']);
  assert.deepEqual(openCodes(f).filter(code => code === 'DEPENDENCY_CYCLE'), ['DEPENDENCY_CYCLE']);
  assert.equal(state.FINDING_CODES.DEPENDENCY_CYCLE.queue, undefined, 'report-only, not a work-queue finding');
});

test('a finished prerequisite is met; one already started (NOW) is not, so the dependent waits in its place', () => {
  const f = fixture([{ issue: 2, after: [4, 5] }, { issue: 3 }, { issue: 4, lifecycle: 'ACTIVE' }, { issue: 5, lifecycle: 'DONE' }]);
  f.run();
  assert.deepEqual(issuesOf(f.rows()), [4, 2, 3, 5]);
  assert.equal(f.rows().find(([issue]) => issue === '#2')[2], 'waits on #4');
  const g = fixture([{ issue: 2, after: [5] }, { issue: 3 }, { issue: 5, lifecycle: 'DONE' }]);
  g.run();
  assert.deepEqual(issuesOf(g.rows()), [2, 3, 5], 'a finished prerequisite leaves the dependent in its own place');
});

test('the LATER band and its batch alarm are gone: a planned-only graph raises no BATCH_NEXT, however long it waits', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }]);
  f.run(); f.time(epoch + 3 * 3600 * 1000); const report = f.run();
  assert.ok(!report.findings.some(entry => entry.code === 'BATCH_NEXT'));
  assert.ok(!Object.hasOwn(state.FINDING_CODES, 'BATCH_NEXT'));
  assert.ok(!f.rows().some(([, status]) => /LATER|WORKING · QUEUED/.test(status)));
});

for (const [code, issue] of [['BATCH_NEXT', 1], ['QUEUED_BUT_MOVING', 2], ['CHILD_NO_NEAREST', 2]]) test(`a stored ${code} finding from an older Toolkit still reads, is never listed as open, and the next write drops it`, () => {
  const f = fixture([{ issue: 2 }]);
  f.run();
  const read = f.store.read('parent', 1);
  const doc = structuredClone(read.doc);
  const stamp = new Date(epoch).toISOString();
  doc.attention = [...(doc.attention || []), { id: state.findingId('reconcile', code, issue), source: 'reconcile', code, issue, head: null, state: 'new', first_seen: stamp, changed_at: stamp }];
  assert.deepEqual(state.validateParent(doc), [], 'the old code still reads');
  // Stored as an older Toolkit wrote it, bytes and all.
  f.github.putFile(f.store.docPath('parent', 1), doc); f.store.ownWrites?.clear();
  assert.ok(f.parent().attention.some(entry => entry.code === code), 'the stored file holds it and reads');
  assert.ok(!state.openFindings(f.parent().attention).some(entry => entry.code === code), 'never counted or listed as open');
  assert.equal(state.attentionCounts(f.parent().attention).new, state.attentionCounts(f.parent().attention.filter(entry => entry.code !== code)).new, 'nor in the attention counts');
  assert.ok(!Object.hasOwn(state.FINDING_CODES, code));
  f.time(epoch + 60 * 1000); f.run();
  assert.ok(!f.parent().attention.some(entry => entry.code === code), 'the next write drops it');
  assert.deepEqual(state.validateParent(f.parent()), []);
});

test('the validator refuses bad work-order fields with a named error', () => {
  const doc = state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, order: 1 }, { issue: 3, class: 'COMMITTED', parent: 1, order: 2 }] });
  const errors = patch => state.validateParent({ ...doc, outcomes: [{ ...doc.outcomes[0], ...patch }, doc.outcomes[1]] });
  assert.deepEqual(errors({ priority: 'P1', size: 'S', after: [3] }), []);
  assert.match(errors({ priority: 'P2' }).join('\n'), /outcomes\[0\]\.priority must be P0 or P1, or left out/);
  assert.match(errors({ size: 'XL' }).join('\n'), /outcomes\[0\]\.size must be S, M, L, or left out/);
  assert.match(errors({ priority: 'P0', last: true }).join('\n'), /priority cannot go with last or class OPTIONAL/);
  assert.match(errors({ priority: 'P0', class: 'OPTIONAL' }).join('\n'), /priority cannot go with last or class OPTIONAL/);
  assert.match(errors({ after: [9] }).join('\n'), /outcome 2: after names #9, which is not a catalogued task/);
  assert.match(errors({ after: [2] }).join('\n'), /outcome 2: after cannot name the task itself/);
  assert.match(errors({ after: [3, 3] }).join('\n'), /outcome 2: after names an issue twice/);
  assert.match(errors({ after: [] }).join('\n'), /outcome 2: after must be a list of issue numbers/);
  assert.match(errors({ after: '3' }).join('\n'), /outcome 2: after must be a list of issue numbers/);
});

// INT-TK421-1603, -1604: a lane stays on its task until every row is done, so show --queue lists the tasks
// their lanes hold and flags a lane-hop against this computer's live lanes: more held tasks than lanes (a
// lane already left a task with open rows), or a next pick that is a new task while every lane holds one.
// Red on 6fb81c3: the queue printed neither.
test('show --queue lists the tasks their lanes hold and flags a lane-hop against this computer\'s live lanes', () => {
  const settings = require(path.join(ROOT, 'repo/scripts/toolkit-controller-settings.cjs'));
  // A settings file names its repository as owner/name, so this fixture uses one it accepts.
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4 }], { repository: 'example-test/app' });
  // Both started tasks wait on a note, a controller chore, so the next pick is the queued #4.
  for (const n of [2, 3]) f.mutate(n, () => ({ blockers: ['waits for the laptop to come back online'] }));
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-lanes-')); temps.push(dir);
  const home = { repositoryId: 'queue-lanes-id', registryOptions: { testOnly: true, stateDirectory: dir } };
  const quiet = { write: () => true };
  const show = (live, json = false) => {
    if (live) {
      const made = settings.localSettings({ ...home, repository: f.binding.repository });
      assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', String(live), '--owner-said', 'lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
    }
    let out = '';
    const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example-test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
      lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), settingsHome: live ? home : null,
      environment: {}, now: () => new Date(epoch).toISOString(), stdout: { write: text => { out += text; } } };
    assert.equal(cli.main(['show', '--queue', ...(json ? ['--json'] : [])], deps), 0);
    return json ? JSON.parse(out) : out;
  };
  assert.deepEqual(show(2, true).lanes, { held: [2, 3], live: 2, hop: { kind: 'next', held: 2, live: 2, next: 4 } });
  const next = show(2);
  assert.match(next, /^1\. #2 · held · /m);
  assert.match(next, /^Held by their lanes \(open rows, no prerequisite block\): #2, #3; live lanes: 2\.$/m);
  assert.match(next, /^Lane-hop: every lane holds a task \(2 of 2\), so starting #4 now would leave a task with open rows\. Go back to a held task, or record its prerequisite block\.$/m);
  assert.match(show(1), /^Lane-hop: 2 tasks are held for 1 lanes, so a new task started while a lane's task still had open rows\. Finish a held task before starting another\.$/m);
  assert.doesNotMatch(show(3), /Lane-hop/, 'a free lane may start a new task');
  // INT-TK421-1673: with no lane cap nothing is a lane-hop, and the line says so. Red on cac1ca1: the
  // settings refused uncapped, so the queue read the old 1-lane file and flagged a hop.
  assert.deepEqual(show('uncapped', true).lanes, { held: [2, 3], live: 'uncapped', hop: null });
  const uncapped = show('uncapped');
  assert.match(uncapped, /^Held by their lanes \(open rows, no prerequisite block\): #2, #3; live lanes: no cap, so nothing is a lane-hop\.$/m);
  assert.doesNotMatch(uncapped, /Lane-hop/);
  assert.match(show(null), /^Held by their lanes \(open rows, no prerequisite block\): #2, #3; live lanes: unknown on this computer, so lane-hops were not checked\.$/m);
});

test('show --queue explains each queued row and writes nothing', () => {
  const f = fixture(WORK_ORDER);
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-order-')); temps.push(dir);
  let out = '';
  const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: () => new Date(epoch).toISOString(), stdout: { write: text => { out += text; } } };
  const writes = () => f.github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  const before = writes();
  assert.equal(cli.main(['show', '--queue', '--json'], deps), 0);
  const result = JSON.parse(out);
  assert.equal(result.queue.next, 3, 'the next pick');
  assert.deepEqual(result.queue.rows.map(row => [row.place, row.issue, row.step]), [[1, 3, 'priority'], [2, 2, 'priority'], [3, 4, 'quick'], [4, 9, 'other'], [5, 8, 'other'], [6, 5, 'other'], [7, 6, 'last'], [8, 7, 'last']]);
  assert.equal(result.queue.rows[4].why, 'order 4, after #9, moved after #9');
  assert.equal(result.queue.rows[0].why, 'priority P1, size S, order 2');
  assert.equal(result.queue.rows[7].why, 'optional, order 8');
  out = '';
  assert.equal(cli.main(['show', '--queue'], deps), 0);
  assert.match(out, /^Pick order of #1 \(state revision \d+\): WORKING · IN PROGRESS tasks first in work order \(a lane is at work on each, so the pick skips them\), then a blocked home whose lent lane comes back, then the task that borrowed it, then WORKING · LANE HELD tasks \(a lane stays on its task until every row is done, through BLOCKED too\), then WORKING · PAUSED tasks \(in each, prerequisites met first\), then QUEUED tasks in work order/);
  assert.match(out, /Next: #3\.$/m);
  assert.match(out, /^5\. #8 · queued · other · order 4, after #9, moved after #9$/m);
  assert.equal(writes(), before, 'read-only');
  assert.throws(() => cli.parseArgs(['show', '--queue', '--issue', '2']), { code: 'USAGE' });
  assert.throws(() => cli.parseArgs(['refresh', '--queue']), { code: 'USAGE' });
});
