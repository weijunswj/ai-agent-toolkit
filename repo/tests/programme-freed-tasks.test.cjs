'use strict';

// Waits that end by themselves (#1808 row 392, points 3 to 5). On 29 Dec 2026 a release went live and 21 tasks still read
// "blocked by it" an hour later, as each met blocker needed a save by the controller. A full pass now takes out a met blocker that
// is one readable wait, alone or with a marked note, and nothing else; which tasks it freed is told once. Driven through the real `refresh` command and the real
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
  f.run = (more = {}) => reconciler().run({ apply: true, ...more });
  f.hour = () => { now += HOUR; return f.run(); };
  // The real command, which also writes this computer's attention cache for the turn-end check.
  f.refresh = ({ argv = ['refresh', '--json'], ...more } = {}) => { now += HOUR; f.output = ''; return cli.main(argv, { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: READERS,
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), environment: {}, now: clock, stdout: { write: text => { f.output += text; } }, stderr: { write: () => {} }, ...more }); };
  f.cache = () => cacheModule.readCache(binding.repository, { attentionDir: path.join(dir, 'attention') });
  f.told = () => f.cache()?.freed;
  f.parent = () => store.read('parent', 1).doc;
  f.docs = () => new Map(outcomes.map(({ issue }) => [issue, store.read('child', issue).doc]));
  f.facts = () => state.boardFacts(f.parent(), f.docs(), { now: clock() });
  f.status = n => state.taskBand(f.parent().outcomes.find(outcome => outcome.issue === n), f.docs().get(n), f.facts()).status;
  f.can = n => state.canStart(state.pickOrder(f.parent(), f.docs(), f.facts()).rows.find(row => row.outcome.issue === n));
  // The stored document as another copy may leave it, past this copy's own stamps.
  f.raw = (n, change) => { const doc = store.read('child', n).doc; change(doc); [...github.files].find(([file]) => file.endsWith(`issue-${n}.json`))[1].text = JSON.stringify(doc); };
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
  const forms = ['task #2 row 5', 'task #2 row Release live: note: starts on the live release', 'task #2 row 5 holds row 1: note: starts on the live release'];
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
  assert.deepEqual([before, f.told().map(({ issue, took }) => [issue, took])], [[], ISSUES.map((n, i) => [n, [forms[i % 3]]])], 'one list of what was freed, each with the text that went, for the turn-end check');
  assert.doesNotMatch([...f.github.issues.values()].map(issue => issue.body).join(''), /starts on the live release/, 'which no page shows');
  // The list stays as it was: the same tasks at the same time, so a chat that was told is not told again.
  const first = f.told();
  f.refresh();
  assert.deepEqual(f.told(), first);
  assert.doesNotMatch(f.github.issues.get(1).body, /Blocked: task #2/);
});

test('red-first (point 3): a pass with too few requests to read each task frees all 21 all the same, as it read the row once', () => {
  const f = fixture(Object.fromEntries(ISSUES.map(n => [n, { started: true, list: ['task #2 row 5: note: starts on the live release'] }])));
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

// The words the 21 tasks held that day name what they wait for in no form a pass may judge: each stays and is quoted, as before.
test('the same 21 with the texts stored today: none goes, and the controller is told of each with its text', () => {
  const started = n => n % 2 === 0, text = 'task #2 row 5: starts on the live release';
  const f = fixture(Object.fromEntries(ISSUES.map(n => [n, { started: started(n), list: [text] }])));
  f.settle();
  f.rows(2, ticked(RELEASE, 5));
  f.refresh({ requestCap: 3000 });
  assert.deepEqual(ISSUES.filter(n => JSON.stringify(f.left(n)) !== JSON.stringify([text])), []);
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKER_CLOSED')], [ISSUES.filter(started), ISSUES.filter(n => !started(n))]);
  const quoted = JSON.parse(f.output).findings.filter(entry => ['UNBLOCKED', 'BLOCKER_CLOSED'].includes(entry.code) && JSON.stringify(entry).includes('task #2 row 5'));
  assert.deepEqual(quoted.map(entry => entry.issue).sort((a, b) => a - b), ISSUES);
  assert.deepEqual(f.told(), []);
});

// Point 5. Each case: the blocker, what happens, and who says why it stays.
const STAYS = [
  ['a row that is still open', 'task #30 row 5: note: the release', f => f.rows(30, ticked(RELEASE, 6)), null],
  ['a row ticked and opened again before the pass', 'task #30 row 5: note: the release', f => { f.rows(30, ticked(RELEASE, 5)); f.rows(30, RELEASE); }, null],
  ['a row that moved to another task', 'task #30 row 5: note: the release', f => f.rows(30, { ...RELEASE, 5: [true, '**Release live:** moved to #31, which owns it'] }), 'BLOCKER_DEAD'],
  ['a row that was dropped', 'task #30 row 5: note: the release', f => f.rows(30, { ...RELEASE, 5: [true, '~~**Release live:** the release is out.~~ **Dropped (owner, 29 Dec 2026):** not built.'] }), 'BLOCKER_DEAD'],
  ['a row number that is gone', 'task #30 row 5: note: the release', f => f.rows(30, { 1: [true, 'The code is merged.'], 7: [true, '**Release live:** the release is out.'] }), 'BLOCKER_DEAD'],
  ['a label two rows have', 'task #30 row Release live: note: the release', f => f.rows(30, { ...ticked(RELEASE, 5), 7: [false, '**Release live:** the second one.'] }), 'BLOCKED_RECHECK'],
  ['a task closed as not planned', 'task #30: note: the design', f => f.close(30, 'not_planned'), 'UNBLOCKED'],
  ['a task closed as a duplicate', 'task #30: note: the design', f => f.close(30, 'duplicate'), 'UNBLOCKED'],
  ['a task closed for a reason GitHub does not give', 'task #30: note: the design', f => f.close(30, null), 'UNBLOCKED'],
  ['a task closed with that row open', 'task #30 row 5: note: the release', f => f.close(30), 'BLOCKER_DEAD'],
  ['a pull request closed unmerged', 'pr #77: note: the schema', f => Object.assign(f.github.prs.get(77), { state: 'CLOSED' }), 'BLOCKER_DEAD'],
  ['a release not on main yet', 'toolkit 3.360.0: note: the fix', f => f.setVersion('3.359.0'), null],
  ['a release where no version can be read', 'toolkit 3.359.0: note: the fix', () => {}, 'BLOCKED_RECHECK'],
  ['a step of the owner with a record since that day', 'owner #30 after 2026-12-29: note: picks the colour', f => f.github.addComment(30, { body: 'TEST-30 OWNER-DECISION: the merge order is picked\n---\n- owner', createdAt: '2026-12-29T04:30:00Z' }), 'UNBLOCKED'],
  ['the lane\'s own wait', 'task #1: note: no lane is free', () => {}, 'UNBLOCKED'],
  ['plain words', 'Waits for task #30', f => f.close(30), 'BLOCKED_RECHECK'],
  ['a met wait with other words', 'task #30: the design', f => f.close(30), 'UNBLOCKED'],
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
  const waits = { 100: 'task #30: note: the design', 101: 'task #31 row 5: note: the release', 102: 'pr #77: note: the schema', 103: 'toolkit 3.359.0: note: the fix' };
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
  const f = fixture({ 100: { started: true, list: ['task #30 row 5: note: the release'] } });
  f.rows(30, ticked(RELEASE, 5));
  f.run();
  f.rows(30, RELEASE);
  f.hour();
  assert.deepEqual([f.left(100), f.status(100)], [[], 'UNBLOCKED']);
  f.mutate(100, () => ({ blockers: ['task #30 row 5: note: the release is taken back'] }));
  f.hour();
  assert.deepEqual([f.left(100).length, f.status(100)], [1, 'BLOCKED']);
});

// The row writer never gives a number twice (programme-child-rows.cjs), so only a page rewritten by hand does this. A blocker holds
// no words of the row it waits for but its label, so the number alone is what it goes by.
test('a row number that names another row, on a page rewritten by hand: a number follows the number and a label its words', () => {
  const f = fixture(Object.fromEntries([[100, 'task #30 row 5'], [101, 'task #30 row Release live: note: x'], [102, 'task #31 row 5'], [103, 'task #31 row Release live: note: x']].map(([n, text]) => [n, { started: true, list: [text] }])));
  f.rows(30, { 5: [false, '**Notes:** written.'], 7: [true, '**Release live:** the release is out.'] });
  f.rows(31, { 5: [true, '**Notes:** written.'], 7: [false, '**Release live:** the release is out.'] });
  f.run();
  assert.deepEqual([100, 101, 102, 103].map(n => f.left(n).length), [1, 0, 0, 1]);
});
test('red-first: only what the pass read as met leaves the document as it stands at the write: one the controller added a moment ago stays', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: note: the design', 'pr #77: note: the schema'] }, 101: { started: true, list: ['task #30: note: the design'] } });
  f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
  f.close(30);
  // The controller's save lands between the pass's plan and its commit, once.
  let raced = false;
  f.github.hooks.unshift(call => {
    if (raced || call.method === 'GET' || !/\/git\/(trees|commits|refs)/.test(call.path)) return undefined;
    raced = true;
    f.mutate(100, doc => ({ blockers: [...doc.blockers, 'task #31: note: added a moment ago'] }));
    return undefined;
  });
  f.run();
  assert.equal(raced, true, 'the save landed inside the pass');
  assert.ok(f.left(100).includes('task #31: note: added a moment ago') && f.left(100).includes('pr #77: note: the schema'), JSON.stringify(f.left(100)));
  assert.deepEqual(f.left(101), [], 'the task nobody touched is free with this pass');
  f.hour();
  assert.deepEqual(f.left(100), ['pr #77: note: the schema', 'task #31: note: added a moment ago'], 'and the met one goes with the next');
});
test('red-first: what was freed is told also when the pass wrote it and never got to the telling', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: note: the design'] }, 101: { started: true, list: ['task #31: note: the page'] } });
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

test('a frozen page keeps its blockers, and goes on once it is no longer frozen', () => {
  const f = fixture({ 100: { started: true, list: ['task #30'] }, 101: { started: true, list: ['task #30'] } });
  f.close(30); f.close(100);
  f.mutate(100, doc => ({ private: { ...doc.private, frozen: { at: '2026-12-29T03:00:00Z', sha: 'a'.repeat(12) } } }));
  f.run();
  assert.deepEqual([f.left(100), f.left(101)], [['task #30'], []]);
  Object.assign(f.github.issues.get(100), { state: 'open', state_reason: 'reopened', updated_at: '2026-12-29T04:30:00Z' });
  f.hour(); f.hour();
  assert.deepEqual([f.docs().get(100).private.frozen, f.left(100)], [undefined, []]);
});

test('only a whole pass frees: one limited to some tasks, or under a new holder, leaves each blocker where it is', () => {
  const f = fixture({ 100: { started: true, list: ['task #30'] } });
  f.close(30);
  for (const more of [{ issue: 100 }, { parentOverride: f.parent() }]) {
    assert.deepEqual(f.run({ ...more, apply: false }).effects.filter(entry => /take out what/.test(entry.text)), [], Object.keys(more)[0]);
  }
  f.run({ issue: 100 });
  assert.deepEqual(f.left(100), ['task #30']);
  assert.equal(f.run({ apply: false }).effects.filter(entry => /take out what/.test(entry.text)).length, 1, 'a whole one plans it');
  f.run();
  assert.deepEqual(f.left(100), []);
});

// The mark a pass leaves on a task it frees (private.freed), which the list reads: [what, what happens after, told].
const LATER = [
  ['nothing', () => {}, true],
  ['a second pass', f => f.hour(), true],
  ['three days less an hour', (f, wait) => wait(71), true], ['three days', (f, wait) => wait(72), false],
  ['a new wait', f => f.mutate(100, () => ({ blockers: ['pr #78'] })), false],
  ['a new wait taken off by hand', f => { f.mutate(100, () => ({ blockers: ['pr #78'] })); f.mutate(100, () => ({ blockers: [] })); }, false],
  ['a gate', f => f.mutate(100, doc => state.assignGate(doc, { assignment: 'g1-100-b', role: 'G1' })), false],
  ['a gate that was stopped again', f => { f.mutate(100, doc => state.assignGate(doc, { assignment: 'g1-100-b', role: 'G1' })); f.mutate(100, doc => state.interruptGate(doc, { reason: 'stopped' })); }, false],
  ['a hold', f => f.mutate(100, () => ({ lifecycle: 'HOLD' })), false],
  // An older Toolkit keeps the mark through a change of the blockers, with the change's own time.
  ['an older copy that changed the blockers', f => f.raw(100, doc => { doc.private.blockers_at = '2026-12-29T04:30:00.000Z'; }), false],
  ...[null, 'x', 5, [], {}, { at: 'x', took: ['task #30'] }, { took: ['task #30'] }].map(mark => [`a mark of ${JSON.stringify(mark)}`, f => f.raw(100, doc => { doc.private.freed = mark; }), false]),
  ...[undefined, 'task #30', [], [5], [null], ['task #30', 'the printer'], [`task #30: note: ${'x'.repeat(600)}`]].map(took => [`texts of ${JSON.stringify(took)?.slice(0, 40)}`, f => f.raw(100, doc => { doc.private.freed.took = took; }), false]),
];
test('the list names a task by the mark of the pass that freed it, until something changes; a mark that is not whole tells nothing', () => {
  for (const [what, change, told] of LATER) {
    const f = fixture({ 100: { started: true, list: ['task #30: note: the design'] }, 101: { started: true, list: ['pr #78'] }, 102: { started: true, list: [] }, 103: { started: true, list: ['task #30', 'pr #78'] } });
    f.github.addPr(78, { head: 'b'.repeat(40), body: 'Change' });
    f.close(30);
    f.run();
    // Taken off by hand, never blocked, and one of two waits gone: none of these is a task a pass freed.
    f.mutate(101, () => ({ blockers: [] }));
    assert.deepEqual(f.left(103), ['pr #78']);
    const { freed, blockers_at: at } = f.docs().get(100).private;
    assert.deepEqual(freed, { at, took: ['task #30: note: the design'] });
    let hours = 0;
    change(f, more => { hours = more; });
    const list = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freed-tasks.cjs')).freedTasks(f.parent(), f.docs(), { board: state.boardFacts(f.parent(), f.docs(), { now: Date.parse(at) + hours * HOUR }), taskBand: state.taskBand });
    assert.deepEqual(list, told ? [{ issue: 100, at, took: ['task #30: note: the design'] }] : [], what);
  }
});
test('a second pass changes nothing on a freed task, and one that frees the last of two waits quotes what it took', () => {
  const f = fixture({ 100: { started: true, list: ['task #30', 'pr #78: note: the schema'] } });
  f.github.addPr(78, { head: 'b'.repeat(40), body: 'Change' });
  f.close(30);
  f.refresh();
  assert.deepEqual([f.left(100), f.told()], [['pr #78: note: the schema'], []]);
  Object.assign(f.github.prs.get(78), { merged: true, state: 'MERGED', mergedAt: '2026-12-29T05:30:00Z' });
  f.refresh();
  const doc = f.docs().get(100), told = f.told();
  assert.deepEqual(told.map(({ issue, took }) => [issue, took]), [[100, ['pr #78: note: the schema']]]);
  f.refresh();
  assert.deepEqual([f.docs().get(100).private.freed, f.told()], [doc.private.freed, told]);
  const patch = { private: { freed: { at: doc.private.freed.at, took: ['task #31'] } } };
  assert.throws(() => f.mutate(100, stored => state.applyPatch('child', stored, patch, { writer: holder, parentDoc: f.parent() })), /private\.freed cannot be patched/);
});

test('a task closed or finished is left alone, while the one beside it is freed', () => {
  const f = fixture({ 100: { started: true, list: ['task #30: note: the design'] }, 101: { started: true, list: ['task #30: note: the design'] } });
  f.close(30); f.close(100);
  f.mutate(100, () => ({ lifecycle: 'DONE', completed_at: '2026-12-29T03:00:00Z' }));
  f.run();
  assert.deepEqual([f.left(100), f.left(101)], [['task #30: note: the design'], []]);
});

test('red-first (point 3): in a programme too big to read each task in a pass, every kind of wait still ends in the next one', () => {
  const issues = Array.from({ length: 60 }, (_, i) => 100 + i), texts = ['toolkit 9.9.10', 'pr #77', 'task #30', 'task #2 row 5: note: x'];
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
test('red-first: a wait the controller adds while the pass reads what the others wait for stays, and the met one still goes with that pass; words of its own keep both', () => {
  for (const [added, left] of [['task #31', ['pr #77', 'task #31']], ['the printer is fixed', ['task #30', 'pr #77', 'the printer is fixed']]]) {
    const f = fixture({ 100: { started: true, list: ['task #30', 'pr #77'] } });
    f.github.addPr(77, { head: 'a'.repeat(40), body: 'Change' });
    f.close(30);
    let raced = false;
    f.github.hooks.unshift(call => {
      if (raced || !/pulls\/77$/.test(call.path)) return undefined;
      raced = true;
      f.mutate(100, doc => ({ blockers: [...doc.blockers, added] }));
      return undefined;
    });
    f.run();
    assert.deepEqual([raced, f.left(100)], [true, left]);
  }
});
test('red-first: at full load 21 waiting tasks add no read of their own: one of the row they wait for, however many wait', () => {
  const reads = count => {
    const f = fixture(Object.fromEntries(ISSUES.slice(0, count).map(n => [n, { started: true, list: ['task #30 row 5: note: the release'] }])));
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
  write([{ issue: 5, at, took: ['task #6'], extra: 'dropped' }]);
  assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [{ issue: 5, at, took: ['task #6'] }]);
  // An answer to a finding writes the cache with no task documents read: the list stays.
  cacheModule.writeCache('example.test/app', { complete: true, net: [] }, deps);
  assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [{ issue: 5, at, took: ['task #6'] }]);
  for (const bad of ['5', [{ issue: 0, at, took: [] }], [{ issue: 5, took: [] }], [{ issue: 5, at }], [{ issue: 5, at, took: [5] }], [null], { issue: 5, at }]) { write(bad); assert.deepEqual(cacheModule.readCache('example.test/app', deps).freed, [], JSON.stringify(bad)); }
});

// PR 2493 G2 H2: the list of freed tasks asked the board for a task's status without the times its running chat saved, so a pass
// that freed a task somebody was at work on ended in an error, hour after hour, and nobody was told of any. Every state a chat can be in: [what, the task as the
// chat left it, whether its freed task is told]. One that waits for the owner, or is on hold, is no news yet.
const hash = '1'.repeat(16), at = hours => new Date(epoch + hours * HOUR).toISOString();
const assigned = doc => state.assignGate(doc, { assignment: `g1-${doc.issue}-b`, role: 'G1', now: at(2) });
const gated = (gate, doc) => { const next = assigned(doc); return { ...next, gate: { ...next.gate, state: gate } }; };
const session = (doc, more = {}) => ({ ...doc, private: { ...doc.private, gate_sessions: [{ assignment: `g1-${doc.issue}-b`, role: 'G1', at: at(2), host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000001', closed_at: null, ...more }] } });
const journalFile = n => `g1-${n}-b--${hash}.json`;
const saves = (f, n) => f.store.writeJournal(n, journalFile(n), scripts('programme-checkpoint.cjs').newJournal({ repository: 'example.test/app', issue: n, assignment: `g1-${n}-b`, hash }), {});
const broken = text => (f, n) => { f.mutate(n, doc => gated('ACTIVE', doc)); saves(f, n); [...f.github.files].find(([file]) => file.endsWith(journalFile(n)))[1].text = text; };
// GitHub refuses the read of the journal files, or of the whole folder (`part`), until `f.refused` is over.
const refuses = part => (f, n) => { f.mutate(n, doc => gated('ACTIVE', doc)); saves(f, n); f.refused = true;
  f.github.intercept(call => (f.refused && (call.path === 'graphql' ? /journal/i.test(call.body?.query || '') : call.path.split('?')[0].endsWith(part(n))) ? { status: 502, json: {} } : undefined)); };
const CHATS = [
  ['none', () => {}, true],
  ['assigned', (f, n) => f.mutate(n, assigned), true],
  ['assigned, its chat noted', (f, n) => f.mutate(n, doc => session(assigned(doc))), true],
  ['active, its journal saved', (f, n) => { f.mutate(n, doc => gated('ACTIVE', doc)); saves(f, n); }, true],
  ['active, its journal missing', (f, n) => f.mutate(n, doc => gated('ACTIVE', doc)), true],
  ['active, its journal cut short', broken('{"schema":'), true], ['active, its journal of another shape', broken('{"schema":"x"}'), true],
  ['active, its journal file refused', refuses(journalFile), true],
  ['submitted', (f, n) => f.mutate(n, doc => gated('SUBMITTED', doc)), true],
  ['waiting for the owner', (f, n) => f.mutate(n, doc => gated('WAITING_OWNER', doc)), false],
  ['at work, the task on hold', (f, n) => f.mutate(n, doc => ({ ...gated('ACTIVE', doc), lifecycle: 'HOLD' })), false],
  ['stopped', (f, n) => { f.mutate(n, assigned); f.mutate(n, doc => state.interruptGate(doc, { reason: 'stopped' })); }, true],
  ['closed', (f, n) => f.mutate(n, doc => session(gated('ACTIVE', doc), { closed_at: at(3) })), true],
];
// What task 100 waits for, #30 in each: alone, noted, for a row and for the owner test.
const FORMS = ['task #30', 'task #30: note: the design', 'task #30 holds row 1', 'task #30 holds the owner test: note: the design'];
// Three tasks wait for #30, a chat is on the first, and #30 closes. `elsewhere`: a pass that keeps no list here frees them first.
function threeFreed(chat, form, elsewhere) {
  const f = fixture({ 100: { started: true, list: [form] }, 101: { started: true, list: ['task #30'] }, 102: { started: false, list: ['task #30'] } });
  f.settle();
  chat(f, 100);
  const steps = [];
  const step = (argv, attention) => { let result; try { result = f.refresh({ requestCap: 3000, ...(argv ? { argv } : {}) }); } catch (error) { result = error.message; } steps.push(result); return attention; };
  step();
  const before = f.cache().as_of;
  f.close(30);
  if (elsewhere) f.hour();
  step(); step(['attention', '--json']);
  return { f, steps, before, left: [100, 101, 102].map(n => f.left(n).length), told: (f.told() || []).map(({ issue, took }) => [issue, took]), moved: f.cache().as_of > before };
}

test('red-first (PR 2493 G2 H2): three tasks freed while a chat works on one of them: refresh and attention end well, and all three are told once, as one list', () => {
  const { f, steps, left, told, moved } = threeFreed(CHATS.find(([what]) => what === 'active, its journal saved')[1], FORMS[2]);
  assert.deepEqual([steps, left, moved], [[0, 0, 0], [0, 0, 0], true], 'each command ends well, all three are freed, and the cache is this hour\'s');
  assert.deepEqual(told, [[100, [FORMS[2]]], [101, ['task #30']], [102, ['task #30']]]);
  // The same marks at the next pass, and once the chat has ended: nobody is told again.
  const first = f.told();
  f.refresh();
  f.mutate(100, doc => state.interruptGate(doc, { reason: 'stopped' }));
  f.refresh();
  assert.deepEqual(f.told(), first);
});

test('break list: whatever the chats on freed tasks are at, and whatever became of their journals, no command stops, a bad journal is named and every task that can go on is told', () => {
  const issues = CHATS.map((_, i) => 100 + i), here = (list, want) => issues.filter((_, i) => want(list[i]));
  const f = fixture(Object.fromEntries(issues.map((n, i) => [n, { started: true, list: [FORMS[i % FORMS.length]] }])));
  f.settle();
  CHATS.forEach(([, chat], i) => chat(f, issues[i]));
  f.close(30);
  assert.deepEqual([f.refresh({ requestCap: 3000 }), f.refresh({ argv: ['attention', '--json'] })], [0, 0], f.output);
  assert.deepEqual([issues.filter(n => f.left(n).length), f.told().map(({ issue }) => issue)], [[], here(CHATS, ([, , own]) => own)]);
  assert.deepEqual(f.open('JOURNAL_INVALID'), here(CHATS, ([what]) => /cut short|another shape|file refused/.test(what)));
});

test('a chat\'s journal folder that GitHub refuses: no pass goes by half a read, `attention` keeps the list it had, and a plain retry frees and tells all', () => {
  const { f, steps, left, told } = threeFreed(refuses(n => `/journal/issue-${n}`), FORMS[1]);
  assert.match(steps[1], /journal\/issue-100 failed \(502\)/);
  assert.deepEqual([steps[2], left, told, f.cache().lanes_unknown], [0, [1, 1, 1], [], 'GH_FAILED']);
  f.refused = false;
  f.settle();
  assert.deepEqual([f.left(100), f.told().map(({ issue }) => issue)], [[], [100, 101, 102]]);
});

// The break list: every place in the change that lets a blocker go or keeps it, each with inputs that come close. `want` was
// written before the run. One task for each list of blockers, and what they wait for, as it stands when the pass runs:
//   #30 closed as completed   #31 open   #32 closed as not planned   #33 open, rows 5 and 8 ticked, 6 open
//   #34 cannot be read        PR 77 merged   PR 78 open   PR 79 closed unmerged   PR 76 cannot be read   main's version 3.359.0
function world(lists, { version = '3.359.0', started = true } = {}) {
  const f = fixture(Object.fromEntries(lists.map((list, i) => [100 + i, { started, list }])));
  f.close(30); f.close(32, 'not_planned'); f.setVersion(version);
  f.rows(33, { 5: [true, '**Release live:** out.'], 6: [false, '**Docs:** written.'], 8: [true, '**Notes:** sent.'] });
  for (const [n, more] of [[76, {}], [77, { merged: true, state: 'MERGED', mergedAt: '2026-12-29T03:00:00Z' }], [78, {}], [79, { state: 'CLOSED' }]]) f.github.addPr(n, { head: String(n).repeat(20), body: 'Change', ...more });
  f.github.intercept(call => (call.method === 'GET' && /\/(issues\/34|issues\/34\/comments.*|pulls\/76)$/.test(call.path) ? { status: 502, json: {} } : undefined));
  return f;
}

// Place 1: programme-blockers.cjs `endsItself` and programme-freed-tasks.cjs `standing`, which let a blocker go. The right answer: it goes only
// when its text is one readable wait that is met, alone or with a marked note. [what, blocker, want].
const LINE = String.fromCharCode(10), ZERO_WIDTH = String.fromCodePoint(0x200b);
const MET = [
  // The wait alone, each form, and with a note: these go, whatever the note says.
  ['task', 'task #30', 'goes'], ['row', 'task #33 row 5', 'goes'], ['pull request', 'pr #77', 'goes'], ['release', 'toolkit 3.359.0', 'goes'],
  ['the owner test held', 'task #33 row 5 holds the owner test', 'goes'], ['a row held', 'task #30 holds row 1', 'goes'],
  ['task, note', 'task #30: note: the design lands', 'goes'], ['row, note', 'task #33 row 5: note: the release', 'goes'], ['row by label, note', 'task #33 row Release live: note: the release', 'goes'],
  ['pull request, note', 'pr #77: note: the reader it needs', 'goes'], ['release, note', 'toolkit 3.359.0: note: its proof needs the new build', 'goes'], ['held part, note', 'task #33 row 5 holds rows 1: note: x', 'goes'],
  ['a note that names others', 'task #30: note: after #31 and PR 78, on 2 Jan, the owner says go, see https://example.com/x, their OK', 'goes'],
  ['note twice', 'task #30: note: note: x', 'goes'], ['a note with a second sentence', 'pr #77: note: the reader. Its proof is on #31; then more', 'goes'], ['the longest note', `task #30: note: ${'x'.repeat(484)}`, 'goes'],
  // Any other words: read by nobody but the controller. The first ten each went at the first review, or named their second thing in words.
  ['today\'s words', 'task #30: the design lands', 'stays'], ['their OK', 'task #30: their OK', 'stays'], ['on the 2nd', 'pr #77: on the 2nd', 'stays'], ['both of them', 'task #30: both of them', 'stays'],
  ['a second task', 'task #30: after #30 and #31', 'stays'], ['a second pull request', 'task #30: then PR 78', 'stays'], ['a day', 'task #30: not before 2 Jan', 'stays'], ['a link', 'task #30: see https://example.com/x', 'stays'],
  ['the owner', 'pr #77: the owner says go', 'stays'], ['an open row', 'task #33 row 5: and row 6', 'stays'], ['a second one that is over too', 'task #30: after #30 and PR 77', 'stays'], ['a record in brackets', 'task #30: the clean-up (INT-TK421-1734)', 'stays'],
  ['the owner test in words', 'task #33 row 5 holds the owner test: the owner tests the upload', 'stays'],
  // Near the note's form.
  ['Note', 'task #30: Note: x', 'stays'], ['NOTE', 'task #30: NOTE: x', 'stays'], ['no space before', 'task #30:note: x', 'stays'], ['no space behind', 'task #30: note:x', 'stays'], ['a space inside', 'task #30: note : x', 'stays'],
  ['two spaces', 'task #30:  note: x', 'stays'], ['notes', 'task #30: notes: x', 'stays'], ['a footnote', 'task #30: footnote: x', 'stays'], ['no colon', 'task #30 note: x', 'stays'], ['no words', 'task #30: note:', 'stays'],
  ['in the middle', 'task #30: the design, note: x', 'stays'], ['behind a second sentence', 'task #30: and #31. note: x', 'stays'], ['in front', 'note: task #30: x', 'stays'], ['several lines', `task #30: note: a${LINE}b`, 'stays'], ['a hidden sign', `task #30: ${ZERO_WIDTH}note: x`, 'stays'],
  // Two waits in one text, with a note or alone.
  ['two tasks', 'task #30, task #33: note: x', 'stays'], ['two rows', 'task #33 rows 5 and 8: note: x', 'stays'], ['two rows by comma', 'task #33 row 5, row 8: note: x', 'stays'], ['two bare ones', 'task #30 pr #77', 'stays'], ['a slash', 'task #30/31', 'stays'], ['two numbers', 'task #30 #31', 'stays'],
  // Near a wait alone.
  ['capital', 'Task #30', 'stays'], ['a full stop', 'task #30.', 'stays'], ['a space behind', 'task #30 ', 'stays'], ['a space in front', ' task #30', 'stays'], ['a colon and no words', 'task #30:', 'stays'], ['a leading zero', 'task #030', 'stays'], ['the number alone', '#30', 'stays'],
  ['a label alone', 'task #33 row Release live', 'stays'], ['a release cut short', 'toolkit 3.359', 'stays'], ['a release and a sign', 'toolkit 3.359.0+', 'stays'], ['a row held twice', 'task #30 holds rows 1, 1', 'stays'], ['the wait and a line', `task #30${LINE}`, 'stays'],
  // On the owner: theirs, met or not, with a note too.
  ['owner alone', 'owner #33 after 2026-12-28', 'stays'], ['owner, note', 'owner #33 after 2026-12-28: note: picks the colour', 'stays'], ['owner, in words', 'owner #33 after 2026-12-28: picks the colour', 'stays'],
  // Readable, marked, and not over.
  ['still open', 'task #31', 'stays'], ['still open, note', 'task #31: note: x', 'stays'], ['not planned', 'task #32', 'stays'], ['not planned, note', 'task #32: note: x', 'stays'], ['open row', 'task #33 row 6', 'stays'], ['no such row', 'task #33 row 7: note: x', 'stays'],
  ['not read', 'task #34: note: x', 'stays'], ['a pull request as a task', 'task #77: note: x', 'stays'], ['no such task', 'task #999', 'stays'], ['open pull request', 'pr #78: note: x', 'stays'], ['closed unmerged', 'pr #79: note: x', 'stays'], ['pull request not read', 'pr #76', 'stays'],
  ['a later release', 'toolkit 3.360.0: note: x', 'stays'], ['the parent', 'task #1: note: x', 'stays'], ['plain words', 'the printer is fixed', 'stays'],
];
test('break list: a blocker goes only when its text is one readable wait that is met, alone or with a marked note', () => {
  const f = world(MET.map(([, text]) => [text]));
  f.github.addComment(33, { body: 'TEST-30 OWNER-DECISION: the merge order\n---\n- owner', createdAt: '2026-12-29T03:00:00Z' });
  f.run();
  const got = MET.map(([what, text], i) => [what, text, f.left(100 + i).length ? 'stays' : 'goes']);
  assert.deepEqual(got.filter((row, i) => row[2] !== MET[i][2]), [], 'each of these is wrong');
});

test('break list: with no version file, or one behind, a release keeps the blocker', () => {
  for (const version of [null, '3.358.9']) {
    const f = world([['toolkit 3.359.0'], ['toolkit 3.359.0: note: ships']], { version });
    f.run();
    assert.deepEqual([f.left(100).length, f.left(101).length], [1, 1], String(version));
  }
});

// Place 2: `freeTasks`, which takes nothing out of a task that lists one blocker no pass can end. [what stands beside a met one, what is left].
const over = 'task #30: note: the design';
const BESIDE = [
  ['plain words', 'waits for the printer', 2], ['words behind a wait', 'pr #78: the schema', 2], ['words behind a met wait', 'pr #77: the schema', 2], ['an owner wait', 'owner #31 after 2026-12-28: note: x', 2], ['one that can never be met', 'pr #79: note: x', 2],
  ['one not planned', 'task #32: note: x', 2], ['a row that is gone', 'task #33 row 7', 2], ['the parent', 'task #1: note: x', 2], ['the same wait with no mark', 'task #30: the design', 2], ['the same wait near the mark', 'task #30: Note: the design', 2],
  ['one not met', 'pr #78: note: x', 1], ['one not read', 'task #34', 1], ['one met', 'pr #77', 0], ['the same text', over, 0], ['the same wait alone', 'task #30', 0],
];
test('break list: a task that lists one blocker no pass can end keeps them all, and is never made ready', () => {
  for (const started of [true, false]) {
    const f = world(BESIDE.map(([, beside]) => [over, beside]), { started });
    f.run();
    assert.deepEqual(BESIDE.map(([what], i) => [what, f.left(100 + i).length]), BESIDE.map(([what, , left]) => [what, left]), started ? 'started' : 'queued');
    // A second pass changes nothing: what was left is not free by being read again.
    f.run();
    assert.deepEqual(BESIDE.map((_, i) => f.left(100 + i).length), BESIDE.map(([, , left]) => left));
  }
});
