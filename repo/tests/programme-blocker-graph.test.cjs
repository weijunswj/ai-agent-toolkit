'use strict';

// Blocker checks find wait loops and waits that can never clear (#1808, owner 13 Dec 2026, INT-TK421-1721).
// On 13 Dec #1256 and #1546 waited on each other, so #1047 and the P0 #1678 behind them could never start and
// the queue left them out with no finding; #1256 also waited on all of #1467, which gains review rows as fast
// as it ticks them; and #1047 still named closed #1293. Every pass now follows each `task #n` blocker through
// the graph and raises one finding per case, naming the tasks and the one step that clears it. The fixture is
// that 13 Dec graph, driven through the real reconcile pass on the in-memory GitHub. Red on b5bf9f6: no pass
// raised any of these findings.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-13T00:00:00Z');
const CODES = ['BLOCKER_LOOP', 'BLOCKER_CLOSED', 'BLOCKER_WHOLE_TASK', 'BLOCKER_CHAIN_STUCK'];
const PAGE = 'Nearest child: none, a new area\n\n## DONE WHEN\n\n- [ ] The task is done.\n';
const GAINING = 'Nearest child: none, a new area\n\n## DONE WHEN\n\n- [x] The controller fix.\n- [ ] **PR 2062 G2 L2 (wording, row):** three texts are out of date.\n';

// The 13 Dec graph: `blockers` per task (the loop #1256 <-> #1546, #1256 on all of #1467, #1047 on #1256 and
// closed #1293, the P0 #1678 on #1047). Each task listed with blockers is started (an accepted G0 plan); #1467
// is a lane's work in progress (rows ticked, nothing blocks it). `extra` adds outcomes or changes them.
function fixture({ blockers = {}, pages = {}, outcomes: extra = {}, docs: docChanges = {}, readers = true } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'],
    ...(readers ? { min_toolkit: require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs')).NEW_READERS_SINCE } : {}) };
  const numbers = [1047, 1256, 1467, 1546, 1678, ...Object.keys(extra).map(Number).filter(n => ![1047, 1256, 1467, 1546, 1678].includes(n))];
  const outcomes = numbers.map((issue, i) => ({ issue, label: `Task ${issue}`, class: 'COMMITTED', parent: 421, order: i + 1, ...(issue === 1678 || issue === 1546 ? { priority: 'P0' } : {}), ...(extra[issue] || {}) }));
  github.addIssue(421);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421, body: pages[outcome.issue] ?? (outcome.issue === 1467 ? GAINING : PAGE) });
  github.addIssue(1293, { title: 'Closed task', state: 'closed' });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 421, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 421).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const accepted = doc => ({ lifecycle: 'ACTIVE', gate: { ...doc.gate, role: 'G0', state: 'RETIRED', assignment: { id: `g0-${doc.issue}`, role: 'G0' } } });
  for (const [issue, list] of Object.entries(blockers)) mutate(Number(issue), doc => ({ ...accepted(doc), blockers: list }));
  mutate(1467, doc => ({ lifecycle: 'ACTIVE', private: { ...doc.private, started_at: clock(), done_when: { ticked: 1, total: 2 } } }));
  for (const [issue, change] of Object.entries(docChanges)) mutate(Number(issue), change);
  let report = null;
  const run = () => (report = new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 421).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.311.3', now: clock }).run({ apply: true }));
  const parent = () => store.read('parent', 421).doc;
  const open = () => state.openFindings(parent().attention || []).filter(entry => CODES.includes(entry.code)).map(entry => `${entry.code} #${entry.issue}`).sort();
  // A finding's detail as the last pass reported it (the stored entry keeps its code, issue and state).
  const detail = (code, issue) => report.findings.find(entry => entry.code === code && entry.issue === issue)?.detail;
  return { github, store, mutate, run, parent, open, detail, time: ms => { now = ms; } };
}

const LOOP = {
  1678: ['task #1047: the G0 starts only after #1047 lands its owner-confirmed removals'],
  1047: ['task #1256: closes first; then PR 2 of the removals', 'task #1293: the old audit lands first'],
  1256: ['task #1467: the full sync test runs after the controller-fix rows land', 'task #1546: the plug-and-play switches land first'],
  1546: ['task #1256: the automation catch-up row is proved only after automation first sets'],
};

test('red-first (#1808, INT-TK421-1721): the 13 Dec graph raises one finding per case, naming the tasks and the step that clears it', () => {
  const f = fixture({ blockers: LOOP });
  f.run();
  assert.deepEqual(f.open(), ['BLOCKER_CLOSED #1047', 'BLOCKER_LOOP #1256', 'BLOCKER_WHOLE_TASK #1256'], 'the loop, the closed blocker and the whole-task wait; the chain ends in the loop, so no stuck finding');
  // (a) the loop names every task in it, its blockers and the tasks waiting behind it.
  const loop = f.detail('BLOCKER_LOOP', 1256);
  assert.match(loop, /^#1256, #1546 \(P0\) wait on each other in a loop/);
  assert.match(loop, /#1256 "task #1546: the plug-and-play switches land first"; #1546 \(P0\) "task #1256: the automation catch-up row/);
  assert.match(loop, /waiting behind it: #1047, #1678 \(P0\)/);
  assert.match(loop, /one of these blockers removed or narrowed clears it/);
  // (b) the closed task's blocker, to remove.
  assert.match(f.detail('BLOCKER_CLOSED', 1047), /names closed #1293: "task #1293: the old audit lands first".*remove it/);
  // (c) the whole of a task that keeps gaining rows, to narrow.
  assert.match(f.detail('BLOCKER_WHOLE_TASK', 1256), /waits on the whole of #1467, which keeps gaining rows \(its page lists open review rows\).*narrow it/);
  for (const code of CODES) assert.ok(state.FINDING_CODES[code], `${code} is a finding code`);
  for (const code of ['BLOCKER_LOOP', 'BLOCKER_CLOSED', 'BLOCKER_CHAIN_STUCK']) assert.equal(state.FINDING_CODES[code].queue, true, `${code} is the controller's step now`);
  assert.deepEqual(state.findingCodeProblems(state.FINDING_CODES), []);
});

test('#1808 (INT-TK421-1721): breaking the loop as the owner did clears it, and the unblocked task with an accepted plan shows in the queue', () => {
  const f = fixture({ blockers: LOOP });
  f.run();
  // INT-TK421-1721: #1256 no longer waits on #1546; #1047 drops its closed and #1256 blockers (S1 takes a slot).
  f.mutate(1256, () => ({ blockers: [LOOP[1256][0]] }));
  f.mutate(1047, () => ({ blockers: [] }));
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open(), ['BLOCKER_WHOLE_TASK #1256'], 'the loop and the closed blocker resolve; the whole-task wait stays until it is narrowed');
  const docs = new Map(f.parent().outcomes.map(outcome => [outcome.issue, f.store.read('child', outcome.issue).doc]));
  const queue = state.explainQueue(f.parent(), docs, state.boardFacts(f.parent(), docs, { now: epoch + HOUR }));
  assert.ok(queue.rows.some(row => row.issue === 1047 && !row.waits), '#1047 (accepted plan, no blocker) is in the pick order and not skipped');
});

test('#1808 (INT-TK421-1721): (d) a chain ending at a task no lane holds and no build can start names that task and the tasks behind it', () => {
  const f = fixture({ blockers: { 1678: LOOP[1678], 1047: ['task #1256: closes first'], 1256: ['task #1785: the sync audit lands first'] },
    outcomes: { 1785: {} }, docs: { 1785: () => ({ lifecycle: 'HOLD', private: { started_at: new Date(epoch).toISOString() } }) } });
  f.run();
  assert.deepEqual(f.open(), ['BLOCKER_CHAIN_STUCK #1785']);
  const stuck = f.detail('BLOCKER_CHAIN_STUCK', 1785);
  assert.match(stuck, /^#1047, #1256, #1678 \(P0\) wait on it through their blockers, but no lane holds it and no build can start \(put on hold\)/);
  assert.match(stuck, /it is the first task that could move/);
  // Taken off hold, it is a free lane's pick: the chain moves and the finding resolves.
  f.mutate(1785, () => ({ lifecycle: 'ACTIVE' }));
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open(), []);
});

test('#1808 (INT-TK421-1721): a chain ending at a task at work, or one a free lane picks, raises nothing', () => {
  const f = fixture({ blockers: { 1678: LOOP[1678], 1047: ['task #1467: the controller-fix rows land first'] }, pages: { 1467: PAGE } });
  f.run();
  assert.deepEqual(f.open(), [], '#1467 is held by its lane and gains no rows');
});

// A chain end whose pull request merged with every row ticked and a UAT owed (the owner test after merge,
// or the agent's UAT first) waits outside the task graph: the UAT clears it, so it is not stuck (PR 2107 G2
// M1: the owner's UAT owed read as stuck, WAITING_OWNER and ACTIVE alike).
const HEAD = 'c'.repeat(40);
const DONE = 'Nearest child: none, a new area\n\n## DONE WHEN\n\n- [x] The task is done.\n';
const MERGED_END = { blockers: { 1047: ['task #1785: the sync audit lands first'] }, outcomes: { 1785: {} }, pages: { 1785: DONE } };
for (const [lifecycle, agent] of [['WAITING_OWNER', 'PASSED'], ['ACTIVE', 'PASSED'], ['ACTIVE', null]]) {
  test(`#1808 (INT-TK421-1721): a chain end merged with ${agent ? 'the owner\'s' : 'the agent\'s'} UAT owed (${lifecycle}) is not stuck`, () => {
    const f = fixture({ ...MERGED_END, docs: { 1785: doc => ({ lifecycle, pr: { ...doc.pr, number: 450 }, uat: { state: 'PENDING', at_head: HEAD },
      private: { ...doc.private, started_at: new Date(epoch).toISOString(), done_when: { ticked: 1, total: 1 }, ...(agent ? { agent_uat: { state: agent, at_head: HEAD, evidence: 'evidence/uat/REPORT.md' } } : {}) } }) } });
    f.github.addPr(450, { head: HEAD, body: 'Refs #1785', merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
    f.run();
    assert.deepEqual(f.open(), [], f.detail('BLOCKER_CHAIN_STUCK', 1785));
  });
}

// Each way a chain end moves without any task moving (PR 2107 G2 L1): one state per guard in the stuck check,
// built so that guard alone keeps it off the stuck list.
const started = doc => ({ ...doc.private, started_at: new Date(epoch).toISOString() });
const ENDS = {
  'a free lane picks it (never started, nothing blocks it)': {},
  'it waits on another task\'s open pull request': { blockers: { 1785: ['pr #450: the store migration merges first'] }, prs: { 450: { head: HEAD, body: 'Refs #1546' } } },
  'its gate asks the owner a question': { docs: doc => ({ lifecycle: 'WAITING_OWNER', gate: { ...doc.gate, role: 'G0', state: 'WAITING_OWNER', assignment: { id: 'g0-1785', role: 'G0' } }, private: { ...started(doc), done_when: { ticked: 1, total: 1 } } }), page: DONE },
  'its next step is the controller\'s (merged, every row ticked, no UAT owed)': { docs: doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 450 }, uat: { state: 'NOT_REQUIRED', at_head: HEAD }, private: { ...started(doc), done_when: { ticked: 1, total: 1 } } }), page: DONE, prs: { 450: { head: HEAD, body: 'Refs #1785', merged: true, mergedAt: new Date(epoch - HOUR).toISOString() } } },
  'its lane holds it (rows left, nobody at work)': { docs: doc => ({ lifecycle: 'ACTIVE', private: { ...started(doc), done_when: { ticked: 1, total: 2 } } }) },
  'a builder is at work on it': { docs: doc => ({ lifecycle: 'ACTIVE', gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-1785', role: 'G1' } }, private: { ...started(doc), done_when: { ticked: 1, total: 1 }, gate_sessions: [{ assignment: 'g1-1785', role: 'G1', at: new Date(epoch).toISOString(), host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000001785', closed_at: null, seen_at: new Date(epoch).toISOString() }] } }), page: DONE },
};
for (const [name, end] of Object.entries(ENDS)) {
  test(`#1808 (INT-TK421-1721): a chain end is not stuck when ${name}`, () => {
    const f = fixture({ blockers: { 1047: ['task #1785: the sync audit lands first'], ...(end.blockers || {}) }, outcomes: { 1785: {} },
      ...(end.page ? { pages: { 1785: end.page } } : {}), ...(end.docs ? { docs: { 1785: end.docs } } : {}) });
    for (const [number, pr] of Object.entries(end.prs || {})) f.github.addPr(Number(number), pr);
    f.run();
    assert.deepEqual(f.open(), [], f.detail('BLOCKER_CHAIN_STUCK', 1785));
  });
}

// A pass that cannot read what a finding rests on decides nothing (PR 2107 G2 L2): it keeps the open findings,
// so the next readable pass does not raise them again as new.
test('#1808 (INT-TK421-1721): a pass that cannot read a task\'s state or page keeps the open findings it could not judge', () => {
  const f = fixture({ blockers: LOOP });
  f.run();
  const before = ['BLOCKER_CLOSED #1047', 'BLOCKER_LOOP #1256', 'BLOCKER_WHOLE_TASK #1256'];
  assert.deepEqual(f.open(), before);
  // The closed #1293's state is not read this pass (a 502): no loop, closed or stuck finding is decided.
  f.github.hooks.push(call => (call.method === 'GET' && /\/issues\/1293$/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : null));
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open(), before, 'the loop and the closed blocker are carried');
  f.github.hooks.pop();
  // #1467's page cannot be read (a ROWS block with no end marker): the whole-task wait on it is carried.
  f.github.issues.get(1467).body = `${GAINING}\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=3.311.3 sha256=000000000000 -->\n| Row | What | PRs |\n`;
  f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual(f.open(), before, 'the whole-task wait is carried');
});

test('#1808 (INT-TK421-1721): a queued task whose every blocker names a closed task is told to remove it; a met blocker on a started task stays UNBLOCKED\'s', () => {
  const queued = fixture({ docs: { 1546: () => ({ blockers: ['task #1293: the old audit lands first'] }) } });
  queued.run();
  assert.deepEqual(queued.open(), ['BLOCKER_CLOSED #1546'], 'never started, so no UNBLOCKED is raised for it');
  const started = fixture({ blockers: { 1546: ['task #1293: the old audit lands first'] } });
  started.run();
  assert.deepEqual(started.open(), [], 'UNBLOCKED says it once');
  assert.ok(state.openFindings(started.parent().attention).some(entry => entry.code === 'UNBLOCKED' && entry.issue === 1546));
});

test('#1808 (INT-TK421-1721): a loop of `after` alone stays DEPENDENCY_CYCLE\'s; nothing is written before the readers are ready', () => {
  const after = fixture({ outcomes: { 1047: { after: [1546] }, 1546: { after: [1047] } } });
  after.run();
  assert.deepEqual(after.open(), []);
  const early = fixture({ blockers: LOOP, readers: false });
  early.run();
  assert.deepEqual(early.open(), [], 'an older Toolkit copy may still read this programme');
});

test('the graph reader: review rows, loops and chains on a fake graph', () => {
  const graph = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-blocker-graph.cjs'));
  assert.equal(graph.gainsRows([{ id: 1, text: '**PR 2062 G2 L2 (wording, row):** texts' }]), true);
  assert.equal(graph.gainsRows([{ id: 1, text: '**PR 2031 G2d M1:** a delta finding' }]), true);
  for (const text of ['The controller fix.', 'PR 2062 G2 L2 not bold', '**PR 2062 review:** no id', '**Row about PR 2062 G2 L2:** later']) assert.equal(graph.gainsRows([{ id: 1, text }]), false, text);
  const tasks = new Map([[1, { blockers: [{ target: 2, text: 'task #2: a' }], after: [] }], [2, { blockers: [{ target: 3, text: 'task #3: b' }], after: [] }], [3, { blockers: [{ target: 2, text: 'task #2: c' }], after: [] }], [4, { blockers: [{ target: 9, text: 'task #9: d' }], after: [] }]]);
  const open = n => (n === 9 ? 'closed' : 'open');
  const result = graph.blockerGraph({ tasks, state: open, gaining: () => false, moves: () => ({ moves: false, why: 'x' }) });
  assert.deepEqual(result.loops.map(loop => [loop.tasks, loop.behind]), [[[2, 3], [1]]]);
  assert.deepEqual(result.closed.map(entry => entry.issue), [4]);
  assert.deepEqual(result.stuck, [], 'a chain into a loop is the loop finding\'s');
  // A state not read decides no loop, closed or stuck finding.
  const unread = graph.blockerGraph({ tasks, state: n => (n === 3 ? undefined : open(n)), gaining: () => false, moves: () => undefined });
  assert.deepEqual([unread.undecided.graph, unread.loops, unread.closed, unread.stuck], [true, [], [], []]);
});
