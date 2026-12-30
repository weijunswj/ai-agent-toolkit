'use strict';

// Waits that end by themselves (#1808 row 392, points 3 to 5). On 29 Dec 2026 a release went live and 21 tasks still read
// "blocked by it" an hour later, as each met blocker needed a save by the controller. A full pass now takes out every blocker it
// read as met, and nothing else; which tasks it freed is told once. Driven through the real `refresh` command and the real
// pass over the in-memory GitHub, on made-up tasks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const scripts = name => require(path.join(ROOT, 'skills/github-program-reconciler/scripts', name));
const state = scripts('programme-state.cjs');
const cli = scripts('programme.cjs');
const cacheModule = scripts('programme-attention-cache.cjs');
const blockers = scripts('programme-blockers.cjs');
const { BLOCKER_PARTS_READERS_SINCE: READERS } = scripts('programme-readers.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-29T04:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const page = rows => `## DONE WHEN\n\n<!-- programme-rows last=${Math.max(0, ...Object.keys(rows).map(Number))} -->\n${Object.entries(rows).map(([id, [ticked, text]]) => `- [${ticked ? 'x' : ' '}] **${id}.** ${text}`).join('\n')}\n`;
const RELEASE = { 1: [true, 'The code is merged.'], 5: [false, '**Release live:** the release is out.'], 6: [false, 'The notes are written.'] };
const ticked = (rows, ...ids) => Object.fromEntries(Object.entries(rows).map(([id, [done, text]]) => [id, [done || ids.includes(Number(id)), text]]));

// The parent #1, the release task #2 and `waiting`, { <issue>: { started, list, after? } }. #30 to #39 are tasks of nobody's
// programme here, open until a test closes them.
function fixture(waiting) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], min_toolkit: READERS };
  const issues = Object.keys(waiting).map(Number);
  const outcomes = [2, ...issues].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  github.addIssue(1);
  github.addIssue(2, { parent: 1, body: page(RELEASE) });
  for (const issue of issues) github.addIssue(issue, { parent: 1, body: page({ 1: [false, 'The work.'] }) });
  for (let n = 30; n < 40; n += 1) github.addIssue(n, { body: page(RELEASE) });
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  for (const issue of issues) {
    const { started, list } = waiting[issue];
    mutate(issue, doc => ({ ...(started ? state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE' }, { assignment: `g1-${issue}-a`, role: 'G1', now: new Date(epoch - HOUR).toISOString() }), { reason: 'stopped' }) : {}), blockers: list }));
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freed-tasks-')); temps.push(dir);
  let version = null;
  github.intercept(call => (call.method === 'GET' && call.path.endsWith('/contents/repo/contracts/toolkit-local-bridge/version.json')
    ? (version ? { status: 200, json: { content: Buffer.from(JSON.stringify({ version })).toString('base64') } } : { status: 404, json: {} }) : undefined));
  const f = { github, store, mutate, output: '' };
  const reconciler = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: READERS, now: clock });
  f.run = () => reconciler().run({ apply: true });
  f.hour = () => { now += HOUR; return f.run(); };
  // The real command, which also writes this computer's attention cache for the turn-end check.
  f.refresh = (more = {}) => { now += HOUR; f.output = ''; return cli.main(['refresh', '--json'], { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: READERS,
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), environment: {}, now: clock, stdout: { write: text => { f.output += text; } }, stderr: { write: () => {} }, ...more }); };
  f.told = () => cacheModule.readCache(binding.repository, { attentionDir: path.join(dir, 'attention') })?.freed;
  f.parent = () => store.read('parent', 1).doc;
  f.docs = () => new Map(outcomes.map(({ issue }) => [issue, store.read('child', issue).doc]));
  f.facts = () => state.boardFacts(f.parent(), f.docs(), { now: clock() });
  f.status = n => state.taskBand(f.parent().outcomes.find(outcome => outcome.issue === n), f.docs().get(n), f.facts()).status;
  f.can = n => state.canStart(state.pickOrder(f.parent(), f.docs(), f.facts()).rows.find(row => row.outcome.issue === n));
  f.left = n => store.read('child', n).doc.blockers;
  f.open = code => state.openFindings(f.parent().attention || []).filter(entry => entry.code === code).map(entry => entry.issue).sort((a, b) => a - b);
  const touch = (n, change) => Object.assign(github.issues.get(n), change, { updated_at: clock() });
  f.rows = (n, rows) => touch(n, { body: page(rows) });
  f.close = (n, reason = 'completed') => touch(n, { state: 'closed', state_reason: reason, closed_at: clock() });
  f.setVersion = value => { version = value; };
  // The pages drawn for the first time, which takes more requests than one usual pass has.
  f.settle = () => { for (let i = 0; i < 2; i += 1) f.refresh({ requestCap: 3000 }); };
  f.lanes = () => state.lanesInUse(f.parent(), f.docs(), f.facts());
  return f;
}
const ISSUES = Array.from({ length: 21 }, (_, i) => 100 + i);

test('red-first (points 3 and 4): one row ticked, one refresh, and none of the 21 tasks that waited for the release reads blocked', () => {
  const started = n => n % 2 === 0;
  // A task waits by the row's number or its label, one of them for a part of itself.
  const forms = ['task #2 row 5: starts on the live release', 'task #2 row Release live: starts on the live release', 'task #2 row 5 holds row 1: starts on the live release'];
  const f = fixture(Object.fromEntries(ISSUES.map((n, i) => [n, { started: started(n), list: [forms[i % 3]] }])));
  f.settle();
  assert.deepEqual(ISSUES.filter(n => f.status(n) !== 'BLOCKED'), [], 'all 21 wait');
  const before = f.told();
  f.rows(2, ticked(RELEASE, 5));
  assert.equal(f.refresh(), 0, f.output);
  assert.deepEqual(ISSUES.filter(n => f.left(n).length), [], 'no save by the controller');
  assert.deepEqual(ISSUES.map(f.status), ISSUES.map(n => (started(n) ? 'UNBLOCKED' : 'NEXT UP')));
  assert.deepEqual(ISSUES.filter(n => !f.can(n)), [], 'each can be picked');
  assert.equal(Number(f.lanes()?.count ?? f.lanes()), 0, 'and none took a lane by itself');
  assert.doesNotMatch(f.github.issues.get(1).body, /Blocked: task #2|waits on task #2/);
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKER_CLOSED'), f.open('BOARD_ROW_STALE')], [[], [], []], 'and nobody is asked to take one out');
  assert.deepEqual([before, f.told().map(entry => entry.issue)], [[], ISSUES], 'one list of what was freed, for the turn-end check');
  // The list stays as it was: the same tasks at the same time, so a chat that was told is not told again.
  const first = f.told();
  f.refresh();
  assert.deepEqual(f.told(), first);
  assert.doesNotMatch(f.github.issues.get(1).body, /Blocked: task #2/);
});

test('red-first (point 3): a pass with too few requests to read each task frees all 21 all the same, as it read the row once', () => {
  const f = fixture(Object.fromEntries(ISSUES.map(n => [n, { started: true, list: ['task #2 row 5: starts on the live release'] }])));
  f.settle();
  f.rows(2, ticked(RELEASE, 5));
  f.refresh({ requestCap: 130 });
  const { sweep } = JSON.parse(f.output);
  assert.ok(sweep.tasks.includes(2) && sweep.tasks.length < 15, `the pass read ${sweep.tasks.length} tasks`);
  assert.deepEqual(ISSUES.filter(n => f.left(n).length || f.status(n) !== 'UNBLOCKED'), []);
  // It had no request left to read the documents for the list, so the next run tells it.
  assert.deepEqual(f.told(), []);
  // The hold a paused run leaves on the sweep ends by the real clock, minutes later.
  assert.ok([...f.github.files.keys()].filter(key => key.endsWith('sweep-lease.json')).every(key => f.github.files.delete(key)));
  f.refresh();
  assert.deepEqual(f.told().map(entry => entry.issue), ISSUES);
});

test('red-first (point 3): each readable form goes once it is met', () => {
  const list = { 100: 'task #30: the design lands', 101: 'pr #77: the schema lands', 102: 'toolkit 3.359.0: the fix ships there', 103: 'task #31 row 5: the release there' };
  const f = fixture(Object.fromEntries(Object.entries(list).map(([n, text]) => [n, { started: true, list: [text, 'Waits for the printer'] }])));
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
  f.setVersion('3.358.9');
  f.run();
  for (const n of [100, 101, 102, 103]) assert.equal(f.left(n).length, 2, `#${n} still waits`);
  f.close(30);
  Object.assign(f.github.prs.get(77), { merged: true, state: 'MERGED', mergedAt: '2026-12-29T04:30:00Z' });
  f.setVersion('3.359.0');
  f.rows(31, ticked(RELEASE, 5));
  f.hour();
  for (const n of [100, 101, 102, 103]) assert.deepEqual(f.left(n), ['Waits for the printer'], `#${n}: the met one went, plain words are the controller's`);
});

// Point 5. Each case: the blocker, what happens, and who says why it stays.
const STAYS = [
  ['a row that is still open', 'task #30 row 5: the release', f => f.rows(30, ticked(RELEASE, 6)), null],
  ['a row ticked and opened again before the pass', 'task #30 row 5: the release', f => { f.rows(30, ticked(RELEASE, 5)); f.rows(30, RELEASE); }, null],
  ['a row that moved to another task', 'task #30 row 5: the release', f => f.rows(30, { ...RELEASE, 5: [true, '**Release live:** moved to #31, which owns it'] }), 'BLOCKER_DEAD'],
  ['a row that was dropped', 'task #30 row 5: the release', f => f.rows(30, { ...RELEASE, 5: [true, '~~**Release live:** the release is out.~~ **Dropped (owner, 29 Dec 2026):** not built.'] }), 'BLOCKER_DEAD'],
  ['a row number that is gone', 'task #30 row 5: the release', f => f.rows(30, { 1: [true, 'The code is merged.'], 7: [true, '**Release live:** the release is out.'] }), 'BLOCKER_DEAD'],
  ['a label two rows have', 'task #30 row Release live: the release', f => f.rows(30, { ...ticked(RELEASE, 5), 7: [false, '**Release live:** the second one.'] }), 'BLOCKED_RECHECK'],
  ['a task closed as not planned', 'task #30: the design', f => f.close(30, 'not_planned'), 'UNBLOCKED'],
  ['a task closed as a duplicate', 'task #30: the design', f => f.close(30, 'duplicate'), 'UNBLOCKED'],
  ['a task closed for a reason GitHub does not give', 'task #30: the design', f => f.close(30, null), 'UNBLOCKED'],
  ['a task closed with that row open', 'task #30 row 5: the release', f => f.close(30), 'BLOCKER_DEAD'],
  ['a pull request closed unmerged', 'pr #77: the schema', f => Object.assign(f.github.prs.get(77), { state: 'CLOSED' }), 'BLOCKER_DEAD'],
  ['a release not live yet', 'toolkit 3.360.0: the fix', f => f.setVersion('3.359.0'), null],
  ['a release where no version can be read', 'toolkit 3.359.0: the fix', () => {}, 'BLOCKED_RECHECK'],
  ['a step of the owner with a record since that day', 'owner #30 after 2026-12-29: picks the colour', f => f.github.addComment(30, { body: 'TEST-30 OWNER-DECISION: the merge order is picked\n---\n- owner', createdAt: '2026-12-29T04:30:00Z' }), 'UNBLOCKED'],
  ['the lane\'s own wait', 'task #1: no lane is free', () => {}, 'UNBLOCKED'],
  ['plain words', 'Waits for task #30', f => f.close(30), 'BLOCKED_RECHECK'],
];
test('point 5: what is not met, or not read for certain, stays, and what the controller has to do about it is said', () => {
  const cases = Object.fromEntries(STAYS.map(([, text], i) => [100 + i, { started: true, list: [text] }]));
  // One pass each, as cases share #30.
  for (const [i, [what, text, change, code]] of STAYS.entries()) {
    const f = fixture({ 100: cases[100 + i] });
    f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
    f.run();
    change(f);
    f.hour();
    assert.deepEqual(f.left(100), [text], what);
    for (const other of ['UNBLOCKED', 'BLOCKER_DEAD', 'BLOCKED_RECHECK']) assert.deepEqual(f.open(other), other === code ? [100] : [], `${what}: ${other}`);
  }
});

test('red-first (point 5): a fact that could not be read frees nothing, and the next pass that reads it does', () => {
  const waits = { 100: 'task #30: the design', 101: 'task #31 row 5: the release', 102: 'pr #77: the schema', 103: 'toolkit 3.359.0: the fix' };
  const f = fixture(Object.fromEntries(Object.entries(waits).map(([n, text]) => [n, { started: true, list: [text] }])));
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change', merged: true, state: 'MERGED', mergedAt: '2026-12-29T03:00:00Z' });
  f.close(30); f.rows(31, ticked(RELEASE, 5)); f.setVersion('3.359.0');
  let failing = true;
  f.github.hooks.unshift(call => (failing && call.method === 'GET' && /(issues\/3[01]|pulls\/77|version\.json)$/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  f.run();
  for (const [n, text] of Object.entries(waits)) assert.deepEqual([f.left(Number(n)), f.status(Number(n))], [[text], 'BLOCKED'], text);
  failing = false;
  f.hour();
  for (const n of Object.keys(waits)) assert.deepEqual(f.left(Number(n)), [], waits[n]);
});

test('a row opened again after its task was freed: the task stays free, and a new wait is written like any other', () => {
  const f = fixture({ 100: { started: true, list: ['task #30 row 5: the release'] } });
  f.rows(30, ticked(RELEASE, 5));
  f.run();
  f.rows(30, RELEASE);
  f.hour();
  assert.deepEqual([f.left(100), f.status(100)], [[], 'UNBLOCKED']);
  f.mutate(100, () => ({ blockers: ['task #30 row 5: the release is taken back'] }));
  f.hour();
  assert.deepEqual([f.left(100).length, f.status(100)], [1, 'BLOCKED']);
});

// The row writer never gives a number twice (programme-child-rows.cjs), so only a page rewritten by hand does this. A blocker holds
// no words of the row it waits for but its label, so the number alone is what it goes by.
test('a row number that names another row, on a page rewritten by hand: a number follows the number and a label its words', () => {
  const f = fixture(Object.fromEntries([[100, 'task #30 row 5: x'], [101, 'task #30 row Release live: x'], [102, 'task #31 row 5: x'], [103, 'task #31 row Release live: x']].map(([n, text]) => [n, { started: true, list: [text] }])));
  f.rows(30, { 5: [false, '**Notes:** written.'], 7: [true, '**Release live:** the release is out.'] });
  f.rows(31, { 5: [true, '**Notes:** written.'], 7: [false, '**Release live:** the release is out.'] });
  f.run();
  assert.deepEqual([100, 101, 102, 103].map(n => f.left(n).length), [1, 0, 0, 1]);
});
test('red-first: only what the pass read as met leaves the document as it stands at the write: one the controller added a moment ago stays', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: the design', 'pr #77: the schema'] }, 101: { started: true, list: ['task #30: the design'] } });
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
  f.close(30);
  // The controller's save lands between the pass's plan and its commit, once.
  let raced = false;
  f.github.hooks.unshift(call => {
    if (raced || call.method === 'GET' || !/\/git\/(trees|commits|refs)/.test(call.path)) return undefined;
    raced = true;
    f.mutate(100, doc => ({ blockers: [...doc.blockers, 'task #31: added a moment ago'] }));
    return undefined;
  });
  f.run();
  assert.equal(raced, true, 'the save landed inside the pass');
  assert.ok(f.left(100).includes('task #31: added a moment ago') && f.left(100).includes('pr #77: the schema'), JSON.stringify(f.left(100)));
  assert.deepEqual(f.left(101), [], 'the task nobody touched is free with this pass');
  f.hour();
  assert.deepEqual(f.left(100), ['pr #77: the schema', 'task #31: added a moment ago'], 'and the met one goes with the next');
});

test('red-first: what was freed is told also when the pass wrote it and never got to the telling', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: the design'] }, 101: { started: true, list: ['task #31: the page'] } });
  f.close(30);
  f.run();
  assert.deepEqual([f.left(100), f.told()], [[], undefined], 'freed, and no list written: the run ended there');
  f.refresh();
  assert.deepEqual(f.told().map(entry => entry.issue), [100], 'the next run lists it');
  // A gate that takes it up, or plain words still on it, ends that.
  f.mutate(100, doc => state.assignGate(doc, { assignment: 'g1-100-b', role: 'G1', now: new Date(epoch + 90 * 60000).toISOString() }));
  f.refresh();
  assert.deepEqual(f.told(), []);
});

test('a task closed or finished is left alone, while the one beside it is freed', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: the design'] }, 101: { started: true, list: ['task #30: the design'] } });
  f.close(30); f.close(100);
  f.mutate(100, () => ({ lifecycle: 'DONE', completed_at: '2026-12-29T03:00:00Z' }));
  f.run();
  assert.deepEqual([f.left(100), f.left(101)], [['task #30: the design'], []]);
});

test('red-first: the board, the pick, the turn-end read and the pass give one answer for a finished task whose blocker names a second one', () => {
  const text = 'task #100: starts after #100 and #101';
  const f = fixture({ 100: { started: true, list: [] }, 101: { started: true, list: [] }, 102: { started: true, list: [text] }, 103: { started: false, list: [text] } });
  f.run();
  f.close(100);
  f.mutate(100, () => ({ lifecycle: 'DONE', completed_at: '2026-12-29T04:10:00Z' }));
  // Between passes, by the documents alone.
  assert.deepEqual([102, 103].map(n => [f.status(n), f.can(n)]), [['BLOCKED', false], ['BLOCKED', false]]);
  assert.deepEqual(state.prerequisiteWaits(f.parent(), f.docs(), { now: '2026-12-29T04:10:00Z' }), [], 'the turn-end read does not call it cleared');
  f.hour();
  assert.deepEqual([102, 103].map(n => [f.left(n), f.status(n), f.can(n)]), [[[text], 'BLOCKED', false], [[text], 'BLOCKED', false]]);
  assert.deepEqual([f.open('BLOCKER_CLOSED'), f.open('BOARD_ROW_STALE'), f.open('UNBLOCKED')], [[], [], []], 'and nothing says to take it out');
  f.close(101);
  f.mutate(101, () => ({ lifecycle: 'DONE', completed_at: '2026-12-29T05:10:00Z' }));
  f.hour();
  assert.deepEqual([102, 103].map(n => [f.left(n), f.can(n)]), [[[], true], [[], true]]);
});

test('red-first (point 3): in a programme too big to read each task in a pass, every kind of wait still ends in the next one', () => {
  const issues = Array.from({ length: 60 }, (_, i) => 100 + i), texts = ['toolkit 9.9.10: x', 'pr #77: x', 'task #30: x', 'task #2 row 5: x'];
  const f = fixture(Object.fromEntries(issues.map(n => [n, { started: false, list: [texts[n % 4]] }])));
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
  f.setVersion('9.9.9');
  f.settle(); f.refresh();
  assert.deepEqual(issues.filter(n => f.left(n).length), issues);
  f.close(30); f.rows(2, ticked(RELEASE, 5)); f.setVersion('9.9.10');
  Object.assign(f.github.prs.get(77), { merged: true, state: 'MERGED', mergedAt: '2026-12-29T07:30:00Z', updated_at: '2026-12-29T07:30:00Z' });
  f.refresh();
  assert.deepEqual(issues.filter(n => f.left(n).length).map(n => `${n} ${f.left(n)}`), []);
});
test('red-first: a blocker the controller adds while the pass reads what the others wait for stays, and the met one still goes with that pass', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: the design', 'pr #77: the schema'] } });
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
  f.close(30);
  let raced = false;
  f.github.hooks.unshift(call => {
    if (raced || !/pulls\/77$/.test(call.path)) return undefined;
    raced = true;
    f.mutate(100, doc => ({ blockers: [...doc.blockers, 'task #31: added a moment ago'] }));
    return undefined;
  });
  f.run();
  assert.deepEqual([raced, f.left(100)], [true, ['pr #77: the schema', 'task #31: added a moment ago']]);
});
test('red-first: at full load 21 waiting tasks add no read of their own: one of the row they wait for, however many wait', () => {
  const reads = count => {
    const f = fixture(Object.fromEntries(ISSUES.slice(0, count).map(n => [n, { started: true, list: ['task #30 row 5: the release'] }])));
    f.run();
    f.rows(30, ticked(RELEASE, 5));
    f.github.calls.length = 0;
    f.hour();
    assert.deepEqual(ISSUES.slice(0, count).filter(n => f.left(n).length), []);
    return { row: f.github.calls.filter(call => /issues\/30$/.test(call.path)).length, commits: f.github.calls.filter(call => call.method === 'POST' && /\/git\/commits$/.test(call.path) && call.path.includes('store')).length };
  };
  const one = reads(1), all = reads(21);
  assert.deepEqual([all.row, all.commits], [one.row, one.commits], JSON.stringify({ one, all }));
});

test('the list of freed tasks: nothing where the cache holds none, or one that does not read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freed-cache-')); temps.push(dir);
  const deps = { attentionDir: dir, now: () => '2026-12-29T04:00:00.000Z' }, at = '2026-12-29T03:00:00.000Z';
  const write = freed => cacheModule.writeCache('example.test/app', { complete: true, net: [], ownerSteps: [], agentUats: [], builders: [], waits: [], freed }, deps);
  write([{ issue: 5, at, extra: 'dropped' }]);
  assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [{ issue: 5, at }]);
  // An answer to a finding writes the cache with no task documents read: the list stays.
  cacheModule.writeCache('example.test/app', { complete: true, net: [] }, deps);
  assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [{ issue: 5, at }]);
  for (const bad of ['5', [{ issue: 0, at }], [{ issue: 5 }], [null], { issue: 5, at }]) { write(bad); assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [], JSON.stringify(bad)); }
});

test('reading a blocker takes time in step with its length: the longest text and the longest page are read at once', () => {
  // Each expression over the words repeats a fixed number of times at most, so it never goes back over the same text twice.
  const facts = { issue: () => ({ state: 'closed', reason: 'completed' }), row: () => ({ state: 'ticked' }), pr: () => null, version: () => '9.9.9', ownerSince: () => true, today: () => '2026-12-29' };
  const long = 65536, texts = ['#1, ', '#1 and ', 'rows 1, ', 'a/', 'a.', 'toolkit ', 'toolkit 1.1.', '2026-12-', '1', 'task ', 'pull request ', 'a/a#', ' '].map(part => `task #5 row 5: ${part.repeat(long).slice(0, long)}`);
  const timed = size => { const at = process.hrtime.bigint(); for (const text of texts) { blockers.namesMore(text.slice(0, size), { target: 5, row: '5' }, {}); } return Number(process.hrtime.bigint() - at) / 1e6; };
  timed(long / 8);
  const short = Math.max(timed(long / 8), 1), whole = timed(long);
  assert.ok(whole < short * 40 && whole < 5000, `an eighth took ${short.toFixed(1)} ms, the whole ${whole.toFixed(1)} ms`);
  for (const text of texts) assert.equal(typeof blockers.checkBlocker(text.slice(0, 500), facts, () => 0).result, 'string');
});
