'use strict';

// The break list of #1808 row 392, points 3 to 5: every place in the change that takes a blocker out, skips one, hides a finding,
// takes two things as the same or says none, each with inputs that meet its condition as coded and must still be left alone or
// said. `want` was written before the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const scripts = name => require(path.join(ROOT, 'skills/github-program-reconciler/scripts', name));
const state = scripts('programme-state.cjs');
const { BLOCKER_PARTS_READERS_SINCE: READERS } = scripts('programme-readers.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-30T04:00:00Z');
const at = ms => new Date(epoch + ms).toISOString();
const page = rows => `## DONE WHEN\n\n<!-- programme-rows last=9 -->\n${Object.entries(rows).map(([id, [ticked, text]]) => `- [${ticked ? 'x' : ' '}] **${id}.** ${text}`).join('\n')}\n`;

// One programme, one task for each blocker list, and what they wait for, all as it stands when the pass runs:
//   #30 closed as completed   #31 open   #32 closed as not planned   #33 open, rows 5 and 8 ticked, 6 open
//   #34 cannot be read        PR 77 merged   PR 78 open   PR 79 closed unmerged   PR 76 cannot be read
//   main's version 3.359.0    the day 2026-12-30   #40 and #41 tasks of this programme, #40 finished and closed
function world(lists, { version = '3.359.0', started = true } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], min_toolkit: READERS };
  const issues = lists.map((_, i) => 100 + i), outcomes = [40, 41, ...issues].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
  let now = epoch - HOUR;
  const clock = () => new Date(now).toISOString();
  github.addIssue(1);
  for (const { issue } of outcomes) github.addIssue(issue, { parent: 1, body: page({ 1: [false, 'The work.'] }) });
  for (const n of [30, 31, 32, 34]) github.addIssue(n);
  github.addIssue(33, { body: page({ 5: [true, '**Release live:** out.'], 6: [false, '**Docs:** written.'], 8: [true, '**Notes:** sent.'] }) });
  for (const [n, reason] of [[30, 'completed'], [32, 'not_planned'], [40, 'completed']]) Object.assign(github.issues.get(n), { state: 'closed', state_reason: reason, closed_at: clock() });
  for (const [n, more] of [[76, {}], [77, { merged: true, state: 'MERGED', mergedAt: at(-2 * HOUR) }], [78, {}], [79, { state: 'CLOSED' }]]) github.addPr(n, { head: String(n).repeat(20), body: 'Change', ...more });
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  mutate(40, () => ({ lifecycle: 'DONE', completed_at: at(-2 * HOUR) }));
  lists.forEach((list, i) => mutate(100 + i, doc => ({ ...(started ? state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE' }, { assignment: `g1-${100 + i}-a`, role: 'G1', now: at(-2 * HOUR) }), { reason: 'stopped' }) : {}), blockers: list })));
  github.intercept(call => {
    if (call.method !== 'GET') return undefined;
    if (/\/(issues\/34|issues\/34\/comments.*|pulls\/76)$/.test(call.path)) return { status: 502, json: {} };
    if (!call.path.endsWith('/version.json')) return undefined;
    return version ? { status: 200, json: { content: Buffer.from(JSON.stringify({ version })).toString('base64') } } : { status: 404, json: {} };
  });
  now = epoch;
  const f = { github, store, mutate, binding };
  f.parent = () => store.read('parent', 1).doc;
  f.docs = () => new Map(outcomes.map(({ issue }) => [issue, store.read('child', issue).doc]));
  f.left = n => store.read('child', n).doc.blockers;
  f.open = (code, n) => state.openFindings(f.parent().attention || []).some(entry => entry.code === code && entry.issue === n);
  f.can = n => state.pickOrder(f.parent(), f.docs(), state.boardFacts(f.parent(), f.docs(), { now: clock() })).rows.some(row => row.outcome.issue === n && state.canStart(row));
  f.run = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(f.parent()), refreshFacts: true, reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: READERS, now: clock }).run({ apply: true });
  return f;
}

// Place 1: programme-freed-tasks.cjs `over`, which takes a blocker out, and programme-blockers.cjs `alsoNamed`, which says that one
// whose clause is met still waits. The right answer: it goes only when all it names is there. [what, blocker, want].
const MET = [
  // The clause alone, each form: these go.
  ['task', 'task #30: the design lands', 'goes'], ['row', 'task #33 row 5: the release', 'goes'], ['row by label', 'task #33 row Release live: the release', 'goes'],
  ['pull request', 'pr #77: the schema lands', 'goes'], ['release', 'toolkit 3.359.0: the fix ships', 'goes'],
  ['a second one that is over too', 'task #30: after #30 and PR 77, row 6 of another list, release 3.358.0, since 2026-12-01', 'goes'],
  // A decision record in brackets is where it was settled; anywhere else, or with more beside it, it is not taken so.
  ['a record in brackets', 'task #30: the clean-up follows it (INT-TK421-1734)', 'goes'], ['records in brackets', 'task #30: the order (its after list, INT-TK421-1712, INT-TK421-1741 D2)', 'goes'],
  ['a record still to come', 'task #30: and INT-TK421-1734 is answered', 'stays'], ['a record and a task in brackets', 'task #30: the design (INT-TK421-1734, #31)', 'stays'], ['a record and a range in brackets', 'task #30: the design (INT-TK421-1734, tasks 30-33)', 'stays'], ['a range as a record', 'task #30: the design (PR77-79)', 'stays'],
  // A second issue or pull request in the words, not over.
  ['#n', 'task #30: after #30 and #31', 'stays'], ['PR n', 'task #30: then PR 78', 'stays'], ['PRn', 'task #30: with PR78', 'stays'], ['PR-n', 'task #30: with pr-78 too', 'stays'], ['a list', 'task #30: PRs 77, 78', 'stays'],
  ['a list by or', 'task #30: tasks 30, or 31', 'stays'], ['a slash', 'task #30: tasks 30/31', 'stays'], ['a plus', 'task #30: tasks 30 + 31', 'stays'], ['an ampersand', 'task #30: tasks 30 & 31', 'stays'], ['glued', 'task #30: #30+#31', 'stays'],
  ['a range', 'task #30: tasks 30 to 33', 'stays'], ['a dashed range', 'task #30: tasks 30-33', 'stays'], ['a long dash', `task #30: #30${String.fromCodePoint(0x2013)}#33`, 'stays'], ['in brackets', 'task #30: the design (and #31)', 'stays'],
  ['closed unmerged', 'task #30: PR 79 lands', 'stays'], ['no such one', 'task #30: and #999', 'stays'], ['a task not read', 'task #30: and #34', 'stays'], ['a pull request not read', 'task #30: and PR 76', 'stays'],
  ['another repository', 'task #30: and example/other#3', 'stays'], ['a link', 'task #30: see https://example.com/x', 'stays'], ['behind a merged one', 'pr #77: its follow-up is task 31', 'stays'], ['behind a release', 'toolkit 3.359.0: and #31', 'stays'],
  // A second row of the awaited task.
  ['an open row', 'task #33 row 5: and row 6', 'stays'], ['a list of rows', 'task #33 row 5: rows 5, 8 and 6', 'stays'], ['rows by slash', 'task #33 row 5: rows 5/6', 'stays'], ['row #n', 'task #33 row 5: with row #6', 'stays'], ['ticked rows only', 'task #33 row 5: rows 5 and 8', 'goes'],
  // A later release, or a day to come.
  ['a later release', 'task #30: once 3.360.0 is out', 'stays'], ['v and a release', 'toolkit 3.359.0: then v3.360.0', 'stays'], ['a day to come', 'task #30: not before 2027-01-02', 'stays'], ['the next day', 'task #33 row 5: from 2026-12-31', 'stays'], ['today', 'task #30: from 2026-12-30', 'goes'],
  ['a day in words', 'task #30: not before 2 Jan', 'stays'], ['another day in words', 'task #30: from January 2nd', 'stays'], ['a weekday', 'pr #77: on Friday', 'stays'], ['next week', 'task #33 row 5: next week', 'stays'],
  // The owner's step: ends by their record or their tick, never by this.
  ['the owner in the words', 'task #30: and the owner says go', 'stays'], ['the owner\'s OK', 'pr #77: Owner\'s OK on the summary', 'stays'], ['an owner clause with a record since', 'owner #33 after 2026-12-29: picks the colour', 'stays'], ['an owner clause with none', 'owner #31 after 2026-12-29: picks the colour', 'stays'],
  // The owner's test is what these hold, not what they wait for, but a day or a second thing still counts.
  ['the owner test held', 'task #33 row 5 holds the owner test: the owner tests the upload on the next full version', 'goes'], ['the owner test held on a day', 'task #33 row 5 holds the owner test: the owner tests it on Friday', 'stays'],
  ['the owner test and a pull request', 'task #33 row 5 holds the owner test: the owner tests it with PR 78', 'stays'], ['the owner test and an open row', 'task #33 row 5 holds the owner test: the owner tests it after row 6', 'stays'], ['the owner test, not planned', 'task #32 holds the owner test: the owner tests it', 'stays'],
  ['a row held behind the owner', "task #33 row 5 holds row 1: live after the owner's own test", 'stays'], ['the owner test held by an owner clause', 'owner #33 after 2026-12-29 holds the owner test: the owner tests it', 'stays'],
  // Not met at all, or closed for another reason.
  ['not planned', 'task #32: the design', 'stays'], ['still open', 'task #31: the design', 'stays'], ['not read', 'task #34: the design', 'stays'], ['a pull request as a task', 'task #77: the schema', 'stays'],
  ['the parent', 'task #1: no lane is free', 'stays'], ['near the form', 'Task #30: the design', 'stays'], ['two clauses', 'task #30, task #31: both', 'stays'], ['plain words', 'the printer is fixed', 'stays'],
];
test('break list: a blocker goes only when all it names is there', () => {
  const f = world(MET.map(([, text]) => [text]));
  f.github.addComment(33, { body: 'TEST-30 OWNER-DECISION: the merge order\n---\n- owner', createdAt: at(-HOUR) });
  f.run();
  const got = MET.map(([what, text], i) => [what, text, f.left(100 + i).length ? 'stays' : 'goes']);
  assert.deepEqual(got.filter((row, i) => row[2] !== MET[i][2]), [], 'each of these is wrong');
});

test('break list: with no version file, or one behind, a release named anywhere keeps the blocker', () => {
  for (const version of [null, '3.358.9']) {
    const f = world([['task #30: with release 3.359.0'], ['toolkit 3.359.0: ships'], ['pr #77: needs node 22.1.0'], ['task #33 row 5: on 3.359.0']], { version });
    f.run();
    assert.deepEqual([0, 1, 2, 3].map(i => f.left(100 + i).length), [1, 1, 1, 1], String(version));
  }
});

// Place 2: `withoutMet`, which takes two texts as the same only when each letter is. Place 3: `freeTasks`, which skips a task.
test('break list: only the very text that was read as met goes, and one written twice goes whole', () => {
  const same = 'task #30: the design';
  const f = world([[same, `${same} `], [same, 'task #30: The design', 'task #30: the design and #31'], [same, same], [same, 'Task #30: the design'], ['task #34: the design', same], [same, 'pr #78: x', 'plain words']]);
  f.run();
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => f.left(100 + i)), [[], ['task #30: the design and #31'], [], ['Task #30: the design'], ['task #34: the design'], ['pr #78: x', 'plain words']]);
});
test('break list: a task that is closed, finished or on hold is not freed for a lane, and a queued one is as a started one', () => {
  const f = world(Array.from({ length: 4 }, () => ['task #30: the design']));
  Object.assign(f.github.issues.get(100), { state: 'closed', state_reason: 'completed', closed_at: at(-HOUR) });
  f.mutate(101, () => ({ lifecycle: 'HOLD' }));
  f.mutate(102, () => ({ lifecycle: 'WAITING_OWNER', next_action: 'Owner: pick the colour' }));
  f.run();
  const freed = () => scripts('programme-freed-tasks.cjs').freedTasks(f.parent(), f.docs(), { now: at(0), ...state }).map(entry => entry.issue);
  assert.deepEqual([100, 101, 102, 103].map(n => f.can(n)), [false, false, false, true]);
  assert.deepEqual(freed(), [103], 'only the one a lane can take is told');
  const queued = world([['task #30: the design'], ['task #30: and #31']], { started: false });
  queued.run();
  assert.deepEqual([[queued.left(100), queued.can(100)], [queued.left(101).length, queued.can(101)]], [[[], true], [1, false]]);
});

// Place 4: the readers that call a wait over between two passes (`holdsOn`, `prerequisiteWaits`), or hide a finding (the graph's
// closed list, BOARD_ROW_STALE). #40 is finished, #41 is not.
test('break list: between passes a finished task ends a wait only when the words name nothing else', () => {
  const texts = ['task #40: the design', 'task #40: and #41', 'task #40: and PR 77', 'task #40: from 2027-01-02', 'task #40: tasks 40-41', 'task #40: see https://example.com/x', 'task #40: on release 3.360.0'];
  const f = world(texts.map(text => [text]));
  assert.deepEqual(texts.map((_, i) => f.can(100 + i)), [true, false, false, false, false, false, false], 'the pick');
  assert.deepEqual(state.prerequisiteWaits(f.parent(), f.docs(), { now: at(0) }).map(entry => entry.issue).filter(n => n > 100), [], 'the turn-end read');
  f.run();
  assert.deepEqual(texts.map((_, i) => f.left(100 + i).length), [0, 1, 0, 1, 1, 1, 1]);
  assert.deepEqual(texts.map((_, i) => ['BOARD_ROW_STALE', 'BLOCKER_CLOSED', 'UNBLOCKED'].filter(code => f.open(code, 100 + i))), texts.map(() => []), 'and nobody is told to take one out');
});
test('break list: a met one the pass leaves is still asked about, started or not', () => {
  const texts = ['task #32: the design', 'task #30: and the owner says go', 'task #30: not before 2 Jan', 'task #33 row 5: on Friday'];
  const started = world(texts.map(text => [text])), queued = world(texts.map(text => [text]), { started: false });
  started.run(); queued.run();
  assert.deepEqual(texts.map((_, i) => [started.open('UNBLOCKED', 100 + i), queued.open('BLOCKER_CLOSED', 100 + i)]), texts.map(() => [true, true]));
  const beside = world(texts.map(text => [text, 'pr #78: x']));
  beside.run();
  assert.deepEqual(texts.map((_, i) => beside.open('BLOCKER_CLOSED', 100 + i)), texts.map(() => true), 'beside one that is not met');
});

// Place 5: the write check reads the same row words (programme-blocker-write.cjs rowsNamed), so what it must refuse is put in
// the new forms too.
test('break list: update still refuses a whole-task blocker whose words name an open row, in each form the words now take', () => {
  const { BlockerWrite } = scripts('programme-blocker-write.cjs');
  const f = world([[]]);
  const write = new BlockerWrite({ ProgrammeError: state.ProgrammeError, binding: f.binding, request: (...args) => f.github.request(...args), repository: f.binding.repository });
  for (const words of ['row 6 first', 'rows 5 and 6', 'rows 5/6', 'rows 5 + 6', 'rows 5 & 6', 'row #6', 'rows 5, or 6', 'the docs, row 6.']) assert.throws(() => write.check({ issue: 100, next: [`task #33: ${words}`] }), /Write `task #33 row 6/, words);
  for (const words of ['row 60 of another list', 'the arrows 6', 'throw 6 away', 'step 6']) assert.doesNotThrow(() => write.check({ issue: 100, next: [`task #33: ${words}`] }), words);
});
