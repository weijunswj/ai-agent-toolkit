'use strict';

// Every open task keeps one fixed queue number (programme-queue-numbers.cjs), and work is taken by it: only the
// controller's number command gives or changes one, the page lists the open tasks in number order, the pick is the
// lowest number that can start, and a task with none or a shared one raises QUEUE_NUMBER_DUE. Driven through the
// real reconcile pass and the real command.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { placed } = require('./support/queue-numbers.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const SHA = 'a'.repeat(40);
// A release whose readers know new finding codes, and the binding that lets writers rely on it.
const VERSION = '3.320.0';
const epoch = Date.parse('2026-11-08T00:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// `tasks` are outcome fields plus `lifecycle` (default PLANNED, so the task is queued); each is numbered by its
// place in the list unless `order` says otherwise. `recorded: false` stores the numbers as an older Toolkit did.
// `minToolkit` is the binding's (VERSION by default, which reads no queue 0).
function fixture(tasks, { repository = 'example.test/app', recorded = true, minToolkit = VERSION } = {}) {
  const github = new FakeGitHub({ repository, store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], min_toolkit: minToolkit };
  const outcomes = tasks.map(({ lifecycle: _lifecycle, ...task }, i) => ({ class: 'COMMITTED', parent: 1, order: i + 1, ...task }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1 });
  let now = epoch;
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(now).toISOString() });
  store.write('parent', 1, state.claimDocument((recorded ? placed : doc => doc)(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes })), holder, {}), { sha: null, previous: null });
  for (const [i, outcome] of outcomes.entries()) {
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = tasks[i].lifecycle || 'PLANNED';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: VERSION, now: () => new Date(now).toISOString() });
  const child = n => store.read('child', n).doc;
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const rows = () => github.issues.get(1).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|').slice(2, 5).map(cell => cell.trim()));
  // Each graph row as `#<issue> <status> <Queue #>`, in page order.
  const queue = () => github.issues.get(1).body.split('\n').filter(line => /^\|[^|]*\|#\d+\|/.test(line)).map(line => line.split('|')).map(cells => `${cells[2]} ${cells[3]} ${cells.at(-2)}`);
  // The real command, as the controller runs it: { code, result, error }.
  const command = (argv, { writer = holder } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-number-')); temps.push(dir);
    let out = '';
    const deps = { transport: github, binding, originUrl: `https://github.com/${repository}.git`, repoRoot: dir, localAppData: dir, toolkitVersion: VERSION, lockFile: path.join(dir, 'pass.lock'),
      attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), environment: {}, now: () => new Date(now).toISOString(), stdout: { write: text => { out += text; } }, stderr: { write: () => true } };
    try {
      const code = cli.main([...argv, ...(writer ? ['--controller', '--session', writer.session, '--prefix', writer.prefix] : []), '--json'], deps);
      return { code, result: JSON.parse(out), dir };
    } catch (error) { if (!error.code) throw error; return { error }; }
  };
  return { github, binding, store, queue, command, pass, run: () => pass().run({ apply: true }), child, mutate, rows, parent: () => store.read('parent', 1).doc, time: ms => { now = ms; } };
}
const issuesOf = rows => rows.map(([issue]) => Number(issue.slice(1)));
const openCodes = f => (f.parent().attention || []).filter(entry => ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.code);

// Open tasks of every kind, numbered 1 to 8 in an order no status or wait agrees with.
const NUMBERED = [
  { issue: 2, order: 5 },
  { issue: 3, order: 2, after: [9] },
  { issue: 4, order: 8 },
  { issue: 8, order: 1, after: [9] },
  { issue: 9, order: 7 },
  { issue: 5, order: 4 },
  { issue: 6, order: 3, class: 'OPTIONAL' },
  { issue: 7, order: 6 },
];
// The Queue # column of each status, top to bottom: { <status>: [numbers] }.
const byStatus = lines => lines.reduce((found, line) => { const [, status, number] = /^#\d+ (.+) (\S+)$/.exec(line); (found[status] ||= []).push(number); return found; }, {});

// The page of 17 December 2026: with numbers 1, 2 and 4 saved on three tasks in one status, it showed 1, 4, 2,
// because each number was a place worked out again from the statuses and a row drawn alone kept its neighbours'.
test('red-first: the page shows the queue numbers in order, a blocked task its number too, and one write keeps them so (17 Dec: 1, 4, 2)', () => {
  const f = fixture([{ issue: 2, order: 1, lifecycle: 'ACTIVE' }, { issue: 3, order: 4, lifecycle: 'ACTIVE' }, { issue: 4, order: 2, lifecycle: 'ACTIVE' }, { issue: 5, order: 3, lifecycle: 'ACTIVE' }, { issue: 6, order: 5 }]);
  f.mutate(5, () => ({ blockers: ['task #6: lands first'] }));
  f.run();
  assert.deepEqual(f.queue(), ['#2 NEXT UP 1', '#4 NEXT UP 2', '#5 BLOCKED 3', '#3 NEXT UP 4', '#6 NEXT UP 5'], 'the number alone');
  // The blocker goes: the one row drawn on that write keeps its number and its place under its new status.
  const patch = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-patch-')), 'patch.json'); temps.push(path.dirname(patch));
  fs.writeFileSync(patch, JSON.stringify({ blockers: [] }));
  assert.equal(f.command(['update', '--issue', '5', '--patch', patch]).code, 0);
  assert.deepEqual(f.queue(), ['#2 NEXT UP 1', '#4 NEXT UP 2', '#5 UNBLOCKED 3', '#3 NEXT UP 4', '#6 NEXT UP 5']);
});

// INT-TK421-1783 (#1808 row 147): the page listed the open tasks by status first, so a blocked 3 sat below a
// running 4 and the top rows were not 1, 2, 3.
test('red-first (INT-TK421-1783): a blocked 3 sits between a running 2 and a running 4, on the page, in CURRENT, in the native order and after one write; the pick is unchanged', () => {
  const f = fixture([{ issue: 11, order: 1 }, { issue: 12, order: 2, lifecycle: 'ACTIVE' }, { issue: 13, order: 3, lifecycle: 'ACTIVE' }, { issue: 14, order: 4, lifecycle: 'ACTIVE' },
    { issue: 15, order: 5, lifecycle: 'HOLD' }, { issue: 16, order: 6, lifecycle: 'ACTIVE' }, { issue: 17, order: 7, after: [13] }, { issue: 18, order: 8, lifecycle: 'DONE' }]);
  Object.assign(f.github.issues.get(18), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  for (const issue of [12, 14]) f.mutate(issue, doc => state.assignGate(doc, { assignment: `g1-${issue}`, role: 'G1', now: new Date(epoch).toISOString() }));
  f.mutate(13, () => ({ blockers: ['task #17: lands first'] }));
  f.run();
  const page = ['#11 NEXT UP 1', '#12 WORKING · IN PROGRESS · 1 lane 2', '#13 BLOCKED 3', '#14 WORKING · IN PROGRESS · 1 lane 4', '#15 ON HOLD 5', '#16 NEXT UP 6', '#17 BLOCKED 7', '#18 COMPLETED -'];
  assert.deepEqual(f.queue(), page);
  const current = f.github.issues.get(1).body.split('**In progress**')[1].split('\n\n')[0].trim().split('\n');
  assert.deepEqual(current.map(line => line.split(' ')[1]), ['#12', '#14'], 'the In progress list in the same order');
  assert.deepEqual(f.github.issues.get(1).subs.filter(issue => issue !== 18), [11, 12, 13, 14, 15, 16, 17], 'the native sub-issues too');
  const { parent, children, facts } = boardOf(f);
  assert.equal(state.freeLanePick(parent, children, facts), 11, 'a free lane still takes the lowest number that can start');
  assert.deepEqual(state.pickOrder(parent, children, facts).rows.filter(row => row.waits || row.working).map(row => row.outcome.issue), [12, 13, 14, 15, 17]);
  // One controller write draws one row: the blocked 3 becomes next up and keeps its place.
  const patch = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-patch-')), 'patch.json'); temps.push(path.dirname(patch));
  fs.writeFileSync(patch, JSON.stringify({ blockers: [] }));
  assert.equal(f.command(['update', '--issue', '13', '--patch', patch]).code, 0);
  assert.deepEqual(f.queue(), page.map(line => line.replace('#13 BLOCKED', '#13 UNBLOCKED')));
});

// PR 2193 G2 L2 (#1808 row 136): between two Toolkit releases the page holds a status word this copy does not
// know; the painter sorted it below the finished rows and blanked its Queue #.
test('red-first (row 136): one write on a page another release drew keeps a status word this copy does not know in its place, with its Queue #', () => {
  const f = fixture([{ issue: 2, order: 1, lifecycle: 'ACTIVE' }, { issue: 3, order: 2, lifecycle: 'ACTIVE' }, { issue: 4, order: 3, lifecycle: 'ACTIVE' }, { issue: 5, order: 4, lifecycle: 'DONE' }]);
  Object.assign(f.github.issues.get(5), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  f.run();
  const page = f.github.issues.get(1);
  const { block } = state.findStateBlock(page.body);
  const other = block.body.replace('|#3|NEXT UP|', '|#3|WORKING · ANOTHER WORD|');
  assert.notEqual(other, block.body);
  page.body = page.body.slice(0, block.start) + state.renderBlock(other, VERSION, state.BLOCK_NAME) + page.body.slice(block.end);
  const patch = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-patch-')), 'patch.json'); temps.push(path.dirname(patch));
  fs.writeFileSync(patch, JSON.stringify({ lifecycle: 'HOLD' }));
  assert.equal(f.command(['update', '--issue', '2', '--patch', patch]).code, 0);
  assert.deepEqual(f.queue(), ['#2 ON HOLD 1', '#3 WORKING · ANOTHER WORD 2', '#4 NEXT UP 3', '#5 COMPLETED -']);
  assert.equal(f.command(['number', '--set', '3=3,4=2', '--reason', 'swapped']).code, 0);
  assert.deepEqual(f.queue(), ['#2 ON HOLD 1', '#4 NEXT UP 2', '#3 WORKING · ANOTHER WORD 3', '#5 COMPLETED -'], 'the number command draws it the same way');
});

test('red-first: the queue, the page and the native order go by the number alone: no class, wait or size moves a task', () => {
  const f = fixture(NUMBERED);
  f.run();
  assert.deepEqual(f.queue(), ['#8 BLOCKED 1', '#3 BLOCKED 2', '#6 NEXT UP 3', '#5 NEXT UP 4', '#2 NEXT UP 5', '#7 NEXT UP 6', '#9 NEXT UP 7', '#4 NEXT UP 8']);
  assert.deepEqual(f.github.issues.get(1).subs, [8, 3, 6, 5, 2, 7, 9, 4], 'native sub-issues follow the page');
  assert.match(f.github.issues.get(1).body, /Order: every open task by Queue #, lowest first, whatever its status, then the latest \d+ COMPLETED/);
  assert.equal(f.pass().plan().effects.filter(effect => effect.kind === 'reorder').length, 0, 'a second pass plans no reorder');
});

test('red-first: a task keeps its number through every status until it closes', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4 }]);
  const shown = () => { f.run(); return f.queue().find(line => line.startsWith('#3 ')); };
  assert.equal(shown(), '#3 NEXT UP 2');
  f.mutate(3, doc => state.assignGate(doc, { assignment: 'g1-a1', role: 'G1', now: new Date(epoch).toISOString() }));
  assert.equal(shown(), '#3 WORKING · IN PROGRESS · 1 lane 2');
  f.mutate(3, () => ({ ...state.newChild({ repository: 'example.test/app', outcome: { issue: 3 } }), lifecycle: 'ACTIVE', blockers: ['task #4: lands first'] }));
  assert.equal(shown(), '#3 BLOCKED 2', 'a blocked task keeps and shows its number');
  f.mutate(3, () => ({ lifecycle: 'HOLD', blockers: [] }));
  assert.equal(shown(), '#3 ON HOLD 2');
  assert.deepEqual(f.parent().outcomes.map(outcome => outcome.order), [1, 2, 3], 'no pass changed a stored number');
  f.mutate(3, () => ({ lifecycle: 'DONE' }));
  Object.assign(f.github.issues.get(3), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  assert.equal(shown(), '#3 COMPLETED -');
});

// ---- the finding and the one command --------------------------------------------------------

const due = report => report.findings.find(entry => entry.code === 'QUEUE_NUMBER_DUE');
test('red-first: a task the sweep finds has no number, is never picked, and the finding names it and the command until the controller places it', () => {
  const f = fixture([{ issue: 2, order: 1 }]);
  f.run();
  assert.ok(!openCodes(f).includes('QUEUE_NUMBER_DUE'), 'nothing is due while every task has its own');
  f.github.addIssue(5, { title: 'A task filed by hand', parent: 1 });
  f.run();
  const found = f.parent().outcomes.find(outcome => outcome.issue === 5);
  assert.equal(found.order, 0, 'the sweep gives it no number');
  const finding = due(f.run());
  assert.match(finding.detail, /^no queue number: #5\. Controller: give each its own number now, 1 first, with node ".*programme\.cjs" number --set 5=<number> --reason <why> --controller --session <id>/);
  assert.deepEqual(f.queue(), ['#2 NEXT UP 1', '#5 NEXT UP -']);
  // It is never picked, even with every numbered task out of the way.
  f.mutate(2, () => ({ blockers: ['owner #2 after 2027-01-09: waits'] }));
  const { parent, children, facts } = boardOf(f);
  assert.equal(state.freeLanePick(parent, children, facts), null);
  assert.equal(state.explainQueue(parent, children, facts).next, null);
  // The stored finding tells the controller which tasks and how, and no dispose hides it.
  const listed = f.command(['attention'], { writer: null }).result.findings.find(entry => entry.code === 'QUEUE_NUMBER_DUE');
  assert.match(listed.next_action, /no queue number: #5\. .*number --set 5=<number>/);
  assert.equal(f.command(['dispose', '--finding', listed.id, '--reason', 'later']).error.code, 'FINDING_NO_DISPOSE');
  const set = f.command(['number', '--set', '5=1', '--reason', 'it goes first', '--shift']);
  assert.equal(set.code, 0);
  assert.deepEqual(set.result.changed, [{ issue: 2, from: 1, to: 2 }, { issue: 5, from: 0, to: 1 }]);
  assert.equal(set.result.problems, null);
  assert.deepEqual(f.queue(), ['#5 NEXT UP 1', '#2 NEXT UP 2'], 'the command draws the page itself');
  assert.deepEqual(f.parent().private.queue_numbers[5], { at: new Date(epoch).toISOString(), why: 'it goes first' });
  f.run();
  assert.ok(!openCodes(f).includes('QUEUE_NUMBER_DUE'), 'settled on the next pass');
});

// SQAG takeover review A4 (18 December 2026): #605 had its number and `number --check` was clean, but
// QUEUE_NUMBER_DUE stayed until a later sweep, and both ack and dispose refused it, each naming the other.
test('red-first: the number command settles QUEUE_NUMBER_DUE in its own write, or leaves it naming only what is still missing; ack and dispose name the number command, never each other', () => {
  const f = fixture([{ issue: 2, order: 1 }]);
  f.github.addIssue(5, { title: 'A task filed by hand', parent: 1 });
  f.github.addIssue(6, { title: 'Another filed by hand', parent: 1 });
  f.run();
  assert.ok(due(f.run()));
  const finding = f.parent().attention.find(entry => entry.code === 'QUEUE_NUMBER_DUE');
  assert.deepEqual(finding.diagnostics, { missing: [5, 6], shared: [] });
  // Neither answer sends the controller to the other one, which refuses too.
  const ack = f.command(['ack', '--finding', finding.id, '--next', 'number them']).error;
  assert.equal(ack.code, 'QUEUE_FINDING_NEEDS_ACTION');
  assert.doesNotMatch(ack.message, /dispose --finding/);
  assert.match(ack.message, /no queue number: #5, #6\. [^]*number --set 5=<number>,6=<number>/);
  const dispose = f.command(['dispose', '--finding', finding.id, '--reason', 'numbered']).error;
  assert.equal(dispose.code, 'FINDING_NO_DISPOSE');
  assert.doesNotMatch(dispose.message, /ack --finding/);
  assert.match(dispose.message, /no queue number: #5, #6\. [^]*number --set 5=<number>,6=<number>/);
  // One of the two placed: the finding stays, naming only the one still missing.
  assert.equal(f.command(['number', '--set', '5=2', '--reason', 'next after #2']).code, 0);
  const left = f.parent().attention.find(entry => entry.id === finding.id);
  assert.equal(left.state, 'new');
  assert.deepEqual(left.diagnostics, { missing: [6], shared: [] });
  assert.match(f.command(['attention'], { writer: null }).result.findings.find(entry => entry.id === finding.id).next_action, /^no queue number: #6\. /);
  // The last one placed: settled in that same write, with no sweep in between.
  const set = f.command(['number', '--set', '6=3', '--reason', 'last']);
  assert.equal(set.code, 0);
  assert.equal(set.result.problems, null);
  assert.ok(!openCodes(f).includes('QUEUE_NUMBER_DUE'), 'settled by the command that placed the last task');
  assert.match(set.result.next_action, /QUEUE_NUMBER_DUE is settled/);
  // The next pass agrees and raises nothing.
  f.run();
  assert.ok(!openCodes(f).includes('QUEUE_NUMBER_DUE'));
});

test('red-first: two open tasks sharing a number raise the finding with both named; a closed one sharing it does not', () => {
  const f = fixture([{ issue: 2, order: 3 }, { issue: 3, order: 3 }, { issue: 4, order: 1 }, { issue: 5, order: 1, lifecycle: 'DONE' }]);
  const report = f.run();
  assert.match(due(report).detail, /^queue number 3 is shared by #2, #3\. Controller: .*number --set 3=<number>/);
  assert.ok(openCodes(f).includes('QUEUE_NUMBER_DUE'));
  assert.equal(state.FINDING_CODES.QUEUE_NUMBER_DUE.queue, true, 'the controller\'s work queue, never the owner\'s');
});

test('the number command refuses a shared number, a closed or unknown task, a bad list and a session that does not hold the parent, and writes nothing then', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4, lifecycle: 'DONE' }]);
  Object.assign(f.github.issues.get(4), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  f.run();
  const before = f.parent().revision;
  const refused = (set, options) => f.command(['number', '--set', set, '--reason', 'a reason'], options).error;
  assert.match(refused('3=1').message, /#2 already has 1: two open tasks never share a number\. Give it another in the same command, or add --shift/);
  assert.match(refused('4=9').message, /#4 is not open, and only an open task has a queue number/);
  assert.match(refused('77=9').message, /#77 is not in the outcome catalogue yet: run refresh first/);
  for (const set of ['3', '3=-1', '3=00', '3=1.5', '3=4,3=5', '2=4,3=4']) assert.equal(refused(set).code, 'USAGE', set);
  assert.ok(refused('3=9', { writer: { session: 'someone-else', prefix: 'TEST-' } }).code, 'only the parent\'s holder');
  assert.equal(f.parent().revision, before, 'nothing was written');
  // A swap names both tasks, so neither number is ever shared.
  assert.equal(f.command(['number', '--set', '2=2,3=1', '--reason', 'swapped']).code, 0);
  assert.deepEqual(f.queue().slice(0, 2), ['#3 NEXT UP 1', '#2 NEXT UP 2']);
});

test('--shift moves only the tasks in the way, each to the next number free, in their own order', () => {
  const f = fixture([{ issue: 2, order: 1 }, { issue: 3, order: 2 }, { issue: 4, order: 4 }, { issue: 5, order: 9 }]);
  const set = f.command(['number', '--set', '5=1', '--reason', 'first now', '--shift']);
  assert.deepEqual(set.result.changed, [{ issue: 2, from: 1, to: 2 }, { issue: 3, from: 2, to: 3 }, { issue: 5, from: 9, to: 1 }]);
  assert.deepEqual(f.parent().outcomes.map(outcome => outcome.order), [2, 3, 4, 1]);
});

test('number --check judges the live task list, not the stored finding: exit 1 and the same words while a task is due, 0 once none is', () => {
  const f = fixture([{ issue: 2 }]);
  f.run();
  assert.deepEqual([f.command(['number', '--check'], { writer: null }).code, f.command(['number', '--check'], { writer: null }).result.text], [0, 'Queue numbers: every open task has its own (1)']);
  // Filed since the last sweep: the catalogue does not hold it and no finding is stored.
  f.github.addIssue(6, { title: 'Filed since the last sweep', parent: 1 });
  f.github.addIssue(7, { title: 'Not the programme\'s' });
  const writes = () => f.github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  const before = writes();
  const check = f.command(['number', '--check'], { writer: null });
  assert.equal(check.code, 1);
  assert.match(check.result.text, /^no queue number: #6\. Controller: /);
  assert.equal(writes(), before, 'read-only');
});

test('the number is set nowhere else: a patch that moves one, brings back a retired field or writes its record is refused', () => {
  const doc = placed(state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, order: 1 }, { issue: 3, class: 'COMMITTED', parent: 1, order: 2 }] }));
  const refused = (patch, message) => assert.throws(() => state.applyPatch('parent', doc, patch), error => error.code === 'PATCH_REFUSED' && message.test(error.message), JSON.stringify(patch));
  refused({ outcome: { issue: 2, order: 5 } }, /cannot set order\. .*a queue number is set with the number command/);
  refused({ outcome: { issue: 2, priority: 'P0' } }, /cannot set priority/);
  refused({ outcomes: [{ ...doc.outcomes[0], order: 2 }, doc.outcomes[1]] }, /#2: a queue number \(order\) is set only with the number command/);
  refused({ outcomes: [{ ...doc.outcomes[0], size: 'S' }, doc.outcomes[1]] }, /#2: last, priority, size are gone/);
  refused({ private: { queue_numbers: {} } }, /private\.queue_numbers cannot be patched/);
  const added = state.applyPatch('parent', doc, { outcomes: [...doc.outcomes.map(({ order: _order, ...rest }) => rest), { issue: 9, class: 'COMMITTED', parent: 1 }] });
  assert.deepEqual(added.outcomes.map(outcome => outcome.order), [1, 2, 0], 'a list without numbers keeps them, and a new task has none');
});

test('red-first: the first pass of this release takes away the automatic orders and the old fields, draws no made-up number, and keeps every number the controller gave', () => {
  const tasks = [{ issue: 2, order: 1, priority: 'P0', size: 'S' }, { issue: 3, order: 2, last: true }, { issue: 4, order: 3 }];
  const f = fixture(tasks, { recorded: false });
  const report = f.run();
  assert.match(due(report).detail, /^no queue number: #2, #3, #4\./);
  f.run();
  assert.deepEqual(f.queue(), ['#2 NEXT UP -', '#3 NEXT UP -', '#4 NEXT UP -']);
  assert.deepEqual(f.parent().outcomes.map(({ order, priority, size, last }) => [order, priority, size, last]), [[0, undefined, undefined, undefined], [0, undefined, undefined, undefined], [0, undefined, undefined, undefined]]);
  const g = fixture(tasks);
  g.run();
  assert.deepEqual(g.queue(), ['#2 NEXT UP 1', '#3 NEXT UP 2', '#4 NEXT UP 3'], 'recorded numbers stay');
  assert.ok(g.parent().outcomes.every(outcome => ['priority', 'size', 'last'].every(key => !Object.hasOwn(outcome, key))));
});

// ---- the pick -------------------------------------------------------------------------------

test('the page lists every status by queue number: a gate starting over a note, a sign-off, the agent\'s owed UAT and a readable blocker; CURRENT lists only work in flight', () => {
  const MERGED = { merged: true, mergedAt: '2026-11-07T00:00:00Z' };
  const f = fixture([{ issue: 2 }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4, lifecycle: 'ACTIVE' }, { issue: 5, lifecycle: 'ACTIVE' }, { issue: 6, lifecycle: 'ACTIVE' }]);
  f.github.addPr(33, { head: SHA, body: 'Refs #3', ...MERGED }); f.github.addPr(44, { head: SHA, body: 'Refs #4', ...MERGED });
  f.mutate(3, doc => ({ pr: { ...doc.pr, number: 33 }, uat: { state: 'PENDING', at_head: SHA } }));
  f.mutate(4, doc => ({ pr: { ...doc.pr, number: 44 } }));
  f.mutate(5, doc => ({ ...state.assignGate(doc, { assignment: 'g1-a1', role: 'G1', now: new Date(epoch).toISOString() }), blockers: ['Waiting for a key'] }));
  f.mutate(6, () => ({ blockers: ['task #2: lands first'] }));
  f.run();
  assert.deepEqual(f.rows().map(([issue, status, waiting]) => `${issue} ${status} ${waiting}`), ['#2 NEXT UP -', '#3 NEXT UP Agent: UAT on PR #33 owed, not started',
    '#4 WORKING · IN PROGRESS · 0 lanes Sign-off due: Controller: close it', '#5 WORKING · IN PROGRESS · 1 lane new build - G1; then waits: Waiting for a key', '#6 BLOCKED Blocked: task #2: lands first']);
  const current = f.github.issues.get(1).body.split('**In progress**')[1].split('\n\n')[0];
  assert.deepEqual(current.trim().split('\n').map(line => line.split(' ')[1]), ['#4', '#5'], 'the two rows the graph shows in progress');
  assert.match(f.github.issues.get(1).body, /Holds: 2 /, 'the owed agent UAT and the blocked task are holds');
});

test('the same state always gives the same bytes, whatever order the catalogue lists its tasks in', () => {
  const f = fixture(NUMBERED);
  f.run();
  const parent = f.parent();
  const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)]));
  const facts = doc => state.boardFacts(doc, children, { now: epoch });
  const render = doc => [state.renderParentBlockBody(doc, children, new Map(), facts(doc)), state.renderCurrentBlockBody(doc, children, new Map(), new Date(epoch).toISOString(), null, facts(doc))].join('\n');
  const shuffled = { ...parent, outcomes: [...parent.outcomes].reverse() };
  assert.equal(render(shuffled), render(parent));
  assert.equal(render(parent), render(structuredClone(parent)));
  assert.deepEqual(state.pickOrder(shuffled, children, facts(parent)).rows.map(row => row.outcome.issue), state.pickOrder(parent, children, facts(parent)).rows.map(row => row.outcome.issue));
});

const boardOf = f => { const parent = f.parent(); const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)])); return { parent, children, facts: new state.BoardFactsReader({ store: f.store, now: new Date(epoch).toISOString() }).facts(parent, children) }; };
// INT-TK421-1744: the pick is the lowest number that can start. A started task is not ahead of a lower number
// (INT-TK421-1507 put it first), and a task that waits is skipped and keeps its number (INT-TK421-1473).
test('red-first: the lowest number that can start wins over a started task; one that waits is skipped, keeps its number and is taken once it can start', () => {
  const f = fixture([{ issue: 2, after: [9] }, { issue: 3 }, { issue: 4 }, { issue: 5, after: [2] }, { issue: 9, lifecycle: 'ACTIVE' }]);
  f.run();
  assert.deepEqual(f.rows().map(([issue, status, waiting]) => `${issue} ${status} ${waiting}`),
    ['#2 BLOCKED Not started, waits on #9', '#3 NEXT UP -', '#4 NEXT UP -', '#5 BLOCKED Not started, waits on #2', '#9 NEXT UP Nobody on it']);
  const { parent, children, facts } = boardOf(f);
  const queue = state.explainQueue(parent, children, facts);
  assert.deepEqual(queue.rows.map(row => [row.number, row.issue, row.band, row.waits]),
    [[1, 2, 'BLOCKED', true], [2, 3, 'NEXT UP', false], [3, 4, 'NEXT UP', false], [4, 5, 'BLOCKED', true], [5, 9, 'NEXT UP', false]]);
  assert.equal(queue.next, 3, 'number 2 starts before the started number 5');
  assert.equal(state.freeLanePick(parent, children, facts), 3, 'the free-lane line takes the same one');
  assert.equal(queue.rows[0].why, 'waits (Not started, waits on #9), after #9');
  assert.equal(state.explainQueue(parent, children, facts, { lanesFree: 1 }).next, 3, 'a started task nobody is on holds no lane');
  assert.equal(state.explainQueue(parent, children, facts, { lanesFree: 0 }).next, null, 'and starts in none when none is free');
  // Once #9 closes, number 1 can start.
  f.mutate(9, () => ({ lifecycle: 'DONE' }));
  Object.assign(f.github.issues.get(9), { state: 'closed', state_reason: 'completed', closed_at: new Date(epoch).toISOString() });
  f.run();
  const after = boardOf(f);
  assert.equal(state.explainQueue(after.parent, after.children, after.facts).next, 2);
  assert.deepEqual(f.queue().slice(0, 4), ['#2 NEXT UP 1', '#3 NEXT UP 2', '#4 NEXT UP 3', '#5 BLOCKED 4']);
});

// Controller chores never take a lane (INT-TK421-1529, #1467 S6): paused tasks whose next step is the
// controller's (a merge due, a free-text note to rewrite, rows a merged PR settled to tick) keep their
// numbers, marked as the controller's to-do now, and the pick skips them for the first lane work. Red on
// the S4 head: the pick took the merge due. The rows chore needs an open ROWS_UNTICKED for the task (the
// sweep's word that a merged PR's rows wait to be ticked, #1808 S2 matrix M1).
const ROWS_DUE = { id: 'd'.repeat(12), code: 'ROWS_UNTICKED', issue: 4, state: 'new', changed_at: new Date(epoch).toISOString() };
const rowsBoard = (f, attention = []) => { const parent = { ...f.parent(), attention }; const children = new Map(parent.outcomes.map(outcome => [outcome.issue, f.child(outcome.issue)])); return { parent, children, facts: state.boardFacts(parent, children, { now: epoch }) }; };
test('red-first: a started task whose next step is a controller chore keeps its number, is marked the controller\'s to-do, and is picked only for another slice, as a start past it is asked', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4 }, { issue: 5, lifecycle: 'ACTIVE' }, { issue: 6 }]);
  f.mutate(2, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 20, state: 'OPEN', head: SHA }, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2', head: SHA, verdict: 'PASSED' }] } }));
  f.mutate(3, () => ({ lifecycle: 'ACTIVE', blockers: ['after the design review'] }));
  f.mutate(4, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 40, state: 'MERGED', head: SHA }, private: { ...doc.private, done_when: { ticked: 1, total: 3 } } }));
  const { parent, children, facts } = rowsBoard(f, [ROWS_DUE]);
  const queue = state.explainQueue(parent, children, facts);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.band, row.chore]),
    [[2, 'WORKING · IN PROGRESS', 'merge'], [3, 'NEXT UP', 'note'], [4, 'NEXT UP', 'rows'], [5, 'NEXT UP', null], [6, 'NEXT UP', null]]);
  assert.deepEqual([queue.next, queue.more, queue.then], [2, true, 5], 'the tasks with a chore are asked for a slice first, then the first lane work');
  assert.deepEqual(state.tasksAhead(parent, children, facts, 5).map(({ issue }) => issue), [2, 4], 'as a start of it is');
  assert.match(queue.rows[0].why, /another conflict-free slice can start beside its open work, if it has one, controller's to-do now \(merge due\)$/);
  assert.deepEqual(queue.chores, [{ issue: 2, kind: 'merge', step: state.CONTROLLER_CHORES.merge }, { issue: 3, kind: 'note', step: state.CONTROLLER_CHORES.note }, { issue: 4, kind: 'rows', step: state.CONTROLLER_CHORES.rows }]);
  assert.deepEqual(state.pickOrder(parent, children, facts).rows.map(row => row.chore?.kind ?? null), ['merge', 'note', 'rows', null, null], 'pickOrder carries the same test');
});

// #1808 S2 (matrix M2, M3; shaped like #466, #1030 and #1005 on 7 Dec): a started task with a merged PR and
// rows left, but no open ROWS_UNTICKED, has rows nobody built yet. That is lane work: the pick offers it, held
// by its lane. Red on main: chore `rows`, skipped by the pick.
test('red-first (#1808 S2): a merged task with rows left and no open ROWS_UNTICKED is lane work the pick offers; an acknowledged one stays a chore, a disposed or resolved one does not', () => {
  const f = fixture([{ issue: 4 }, { issue: 5 }, { issue: 6 }]);
  f.mutate(4, doc => ({ lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 40, state: 'MERGED', head: SHA }, private: { ...doc.private, done_when: { ticked: 1, total: 3 } } }));
  const free = rowsBoard(f);
  const queue = state.explainQueue(free.parent, free.children, free.facts);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.band, row.chore]), [[4, 'NEXT UP', null], [5, 'NEXT UP', null], [6, 'NEXT UP', null]]);
  assert.equal(queue.next, 4);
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

test('a never-started task listing a blocker (shaped like #1223) keeps its number, shows its blocker, and the pick skips it', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4 }]);
  f.mutate(2, () => ({ blockers: ['owner #2 after 2026-12-09: Projects scheduled tasks stay paused'] }));
  f.run();
  assert.deepEqual(f.rows().map(([issue, , waiting]) => `${issue} ${waiting}`), ['#2 Not started, waits on owner #2 after 2026-12-09: Projects scheduled tasks stay paused', '#3 -', '#4 -']);
  const { parent, children, facts } = boardOf(f);
  assert.equal(state.explainQueue(parent, children, facts).next, 3);
});

test('a dependency loop is reported once and sets its own after aside: each task keeps its number, and one waiting on the loop still waits', () => {
  const f = fixture([{ issue: 2, after: [3] }, { issue: 3, after: [2] }, { issue: 4, after: [3] }, { issue: 5 }]);
  const report = f.run();
  assert.deepEqual(issuesOf(f.rows()), [2, 3, 4, 5]);
  const { parent, children, facts } = boardOf(f);
  assert.deepEqual(state.explainQueue(parent, children, facts).rows.map(row => row.waits), [false, false, true, false]);
  assert.deepEqual(report.findings.filter(entry => entry.code === 'DEPENDENCY_CYCLE').map(entry => entry.detail.split(' wait')[0]), ['#2, #3']);
  assert.deepEqual(openCodes(f).filter(code => code === 'DEPENDENCY_CYCLE'), ['DEPENDENCY_CYCLE']);
  assert.equal(state.FINDING_CODES.DEPENDENCY_CYCLE.queue, undefined, 'report-only, not a work-queue finding');
});

test('a finished prerequisite is met; one already started (NOW) is not, so the dependent waits and keeps its number', () => {
  const f = fixture([{ issue: 2, after: [4, 5] }, { issue: 3 }, { issue: 4, lifecycle: 'ACTIVE' }, { issue: 5, lifecycle: 'DONE' }]);
  f.run();
  assert.deepEqual(issuesOf(f.rows()), [2, 3, 4, 5]);
  assert.equal(f.rows().find(([issue]) => issue === '#2')[2], 'Not started, waits on #4');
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

for (const [code, issue] of [['ORDER_TIE', 1], ['BATCH_NEXT', 1], ['QUEUED_BUT_MOVING', 2], ['CHILD_NO_NEAREST', 2]]) test(`a stored ${code} finding from an older Toolkit still reads, is never listed as open, and the next write drops it`, () => {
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

test('the validator refuses a bad after list, a bad number and a bad record of who was placed, with a named error', () => {
  const doc = placed(state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, order: 1 }, { issue: 3, class: 'COMMITTED', parent: 1, order: 2 }] }));
  const errors = patch => state.validateParent({ ...doc, outcomes: [{ ...doc.outcomes[0], ...patch }, doc.outcomes[1]] });
  assert.deepEqual(errors({ after: [3] }), []);
  assert.deepEqual(errors({ order: 2 }), [], 'a shared number still reads: the finding names it');
  assert.match(errors({ order: 1.5 }).join('\n'), /outcomes\[0\]\.order must be a whole number/);
  assert.match(errors({ after: [9] }).join('\n'), /outcome 2: after names #9, which is not a catalogued task/);
  assert.match(errors({ after: [2] }).join('\n'), /outcome 2: after cannot name the task itself/);
  assert.match(errors({ after: [3, 3] }).join('\n'), /outcome 2: after names an issue twice/);
  assert.match(errors({ after: [] }).join('\n'), /outcome 2: after must be a list of issue numbers/);
  assert.match(errors({ after: '3' }).join('\n'), /outcome 2: after must be a list of issue numbers/);
  for (const bad of [[], { 2: 'why' }, { x: { at: '2026-11-08T00:00:00Z', why: 'x' } }, { 2: { at: 'soon', why: 'x' } }, { 2: { at: '2026-11-08T00:00:00Z', why: ' ' } }])
    assert.match(state.validateParent({ ...doc, private: { ...doc.private, queue_numbers: bad } }).join('\n'), /private\.queue_numbers must map/, JSON.stringify(bad));
});

test('a QUEUE_NUMBER_DUE finding holds task and queue numbers only, the same in the validator and the schema', () => {
  const Ajv2020 = require('ajv/dist/2020');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
  const bySchema = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  const base = state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, order: 1 }] });
  const due = diagnostics => ({ ...base, attention: [{ id: state.findingId('reconcile', 'QUEUE_NUMBER_DUE', 1, null), source: 'reconcile', code: 'QUEUE_NUMBER_DUE', issue: 1, head: null, state: 'new',
    first_seen: '2026-12-17T00:00:00Z', changed_at: '2026-12-17T00:00:00Z', ...(diagnostics === undefined ? {} : { diagnostics }) }] });
  for (const good of [{ missing: [2], shared: [] }, { missing: [], shared: [{ number: 1, issues: [2, 3] }] }, { missing: [4, 5], shared: [{ number: 1, issues: [2, 3] }] }]) {
    assert.deepEqual(state.validateParent(due(good)), [], JSON.stringify(good));
    assert.equal(bySchema(due(good)), true, `${JSON.stringify(good)}: ${JSON.stringify(bySchema.errors)}`);
  }
  for (const bad of [undefined, { missing: [], shared: [] }, { missing: [2] }, { missing: ['2'], shared: [] }, { missing: [2, 2], shared: [] }, { missing: [0], shared: [] }, { missing: [], shared: [{ number: 1, issues: [2] }] },
    { missing: [], shared: [{ number: 0, issues: [2, 3] }] }, { missing: [2], shared: [], note: 'words' }]) {
    assert.notDeepEqual(state.validateParent(due(bad)), [], `the validator refuses ${JSON.stringify(bad)}`);
    assert.equal(bySchema(due(bad)), false, `the schema refuses ${JSON.stringify(bad)}`);
  }
});

// INT-TK421-1738, #1808 rows 180, 186 and 30: show --queue states the lanes in use against this computer's lane cap,
// "N lanes in use, cap C", each a pull request's cycle named; over a lowered cap every cycle goes on and no new one
// starts. Red on 8e3bcb7: it compared idle started tasks with the cap and flagged a lane-hop. Red on 489ac6f: it
// listed gate chats, so the returned build #3 with its open pull request took no lane and its review took one first.
test('show --queue lists the pull request cycles running against this computer\'s lane cap', () => {
  const settings = require(path.join(ROOT, 'repo/scripts/toolkit-controller-settings.cjs'));
  // A settings file names its repository as owner/name, so this fixture uses one it accepts.
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4 }], { repository: 'example-test/app' });
  const session = { assignment: 'g1-2-x', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000002', role: 'G1', at: new Date(epoch).toISOString(), closed_at: null };
  f.mutate(2, doc => ({ gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-2-x', role: 'G1' } }, private: { ...doc.private, gate_sessions: [session] } }));
  f.mutate(3, doc => state.recordReturn({ ...doc, pr: { ...doc.pr, number: 33, state: 'OPEN', head: 'c'.repeat(40) }, gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-3-x', role: 'G1' } } },
    { returnId: 'g1-3-x-r1', assignment: 'g1-3-x', atHead: 'c'.repeat(40) }));
  f.github.addPr(33, { head: 'c'.repeat(40), branch: 'task/33', body: 'Refs #3' });
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-lanes-')); temps.push(dir);
  const home = { repositoryId: 'queue-lanes-id', registryOptions: { testOnly: true, stateDirectory: dir } };
  const quiet = { write: () => true };
  const show = (live, json = false, at = live ? home : null) => {
    if (live) {
      const made = settings.localSettings({ ...home, repository: f.binding.repository });
      assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', String(live), '--owner-said', 'lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
    }
    let out = '';
    const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example-test/app.git', repoRoot: dir, toolkitVersion: VERSION,
      lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), settingsHome: at,
      environment: {}, now: () => new Date(epoch).toISOString(), stdout: { write: text => { out += text; } } };
    assert.equal(cli.main(['show', '--queue', ...(json ? ['--json'] : [])], deps), 0);
    return json ? JSON.parse(out) : out;
  };
  const cycles = [{ issue: 2, slice: null, role: 'G1', assignment: 'g1-2-x', pr: null, head: null, quiet: false, moves: 'gate', train: null, landing: false }, { issue: 3, slice: null, role: null, assignment: null, pr: 33, head: null, quiet: false, moves: 'handover', train: null, landing: false }];
  assert.deepEqual(show(2, true).lanes, { cycles, waiting: [], live: 2, cloud: false, unseen: '', passed: [] });
  assert.equal(show(2, true).queue.next, null, 'the build of #3 just returned, so its lane is kept for its review');
  // #2 is at work, so the next free lane goes to another conflict-free slice of it first, then #4 (#1808 row 181).
  assert.deepEqual((({ next, more, then }) => [next, more, then])(show(3, true).queue), [2, true, 4]);
  assert.match(show(3), / Next: another conflict-free slice of #2 or #3 beside its open work, if it has one, then #4\.$/m);
  assert.match(show(2), /^2 lanes in use, cap 2: #2 G1, #3 PR #33\.$/m);
  assert.match(show(9), /^2 lanes in use, cap 9: #2 G1, #3 PR #33\.$/m);
  assert.match(show(1), /^2 lanes in use, cap 1: #2 G1, #3 PR #33\. Over the cap: every running cycle goes on, and no new one starts until fewer than 1 run\.$/m);
  assert.match(show(null), /^2 lanes in use, cap 9 \(Toolkit's default: no controller settings are kept where this runs\): #2 G1, #3 PR #33\.$/m, 'with no settings home (the cloud sweep) the cap is the default');
  fs.writeFileSync(settings.localFile(home.repositoryId, home.registryOptions), 'damaged');
  assert.match(show(null, false, home), /^2 lanes in use, cap not known \(the controller settings file on this computer cannot be used\): #2 G1, #3 PR #33\.$/m);
});

// The turn-end check names its picks from this computer's cache, which keeps the lanes part whole or not at all. Red
// on 3004cdc: the writer passed the cache's size as the limit per kind, so with 19 or more tasks to keep the cache
// refused the list (MALFORMED) and both free-lane lines went blank.
const attentionCache = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-attention-cache.cjs'));
const landingRoute = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/landing-route.cjs'));
const { freeSlots } = require(path.join(ROOT, 'repo/scripts/toolkit-owed-landing-items.cjs'));
const { inUse, laneFacts } = require('./support/lane-work.cjs');
// The tasks the free lanes line names, in its order: "fill in the order lanes are taken: #a, then #b (...".
const slotsNamed = text => [.../are taken: (.*?) \(a task that waits/.exec(text)[1].matchAll(/#(\d+)/g)].map(match => Number(match[1]));
for (const [queued, held] of [[16, 2], [17, 2], [18, 1], [25, 2], [9, 18], [30, 30]]) test(`with ${queued} queued tasks and ${held} started ones behind them, the turn-end cache keeps the picks and the free lanes line names them`, () => {
  const f = fixture(Array.from({ length: queued + held }, (_, i) => ({ issue: i + 2, ...(i < queued ? {} : { lifecycle: 'ACTIVE' }) })));
  const { error, dir } = f.command(['attention'], { writer: null });
  assert.equal(error, undefined, error?.message);
  const cache = attentionCache.readCache(f.binding.repository, { attentionDir: path.join(dir, 'attention'), now: () => new Date(epoch).toISOString() });
  assert.ok(cache.lanes, `the lanes part was dropped: ${cache.lanes_unknown}`);
  const cap = attentionCache.LANE_PICKS;
  const line = live => freeSlots({ repository: f.binding.repository, cache, landing: { read: true, open: [] }, cover: null, liveLanes: () => live,
    report: () => landingRoute.readyReport({}) }).items[0]?.text;
  const named = slotsNamed;
  const first = (from, count) => Array.from({ length: count }, (_, i) => from + i);
  assert.deepEqual(named(line(cap)), first(2, cap), 'one per free lane, lowest number first');
  // A started task nobody is on takes no lane, so no lane is in use, and a lane cap lets the lowest numbers start.
  assert.equal(inUse(cache.lanes), 0);
  assert.deepEqual(named(line(3)), first(2, 3), 'one per free lane');
});

// #1808 row 181 (owner, 21 Dec 2026, INT-TK1808-9, -10): a free lane goes by the queue number alone. A started task
// with nobody on it gets no lane ahead of lower numbers: after each pull request the next free lane goes to the top
// of the queue. Red before this row landed: the one free lane went back to a started task, #30, ahead of #2.
test('red-first (#1808 row 181): a free lane goes by the queue number alone', () => {
  const STARTED = 30, queued = Array.from({ length: 20 }, (_, i) => ({ issue: i + 2 }));
  const f = fixture([...queued, { issue: STARTED, lifecycle: 'ACTIVE' }, { issue: STARTED + 1, lifecycle: 'ACTIVE' }]);
  const { error, dir } = f.command(['attention'], { writer: null });
  assert.equal(error, undefined, error?.message);
  const cache = attentionCache.readCache(f.binding.repository, { attentionDir: path.join(dir, 'attention'), now: () => new Date(epoch).toISOString() });
  assert.equal(inUse(cache.lanes), 0, cache.lanes_unknown);
  const named = (live, lanes = cache.lanes) => {
    const text = freeSlots({ repository: f.binding.repository, cache: { ...cache, lanes }, landing: { read: true, open: [] }, cover: null, liveLanes: () => live,
      report: () => landingRoute.readyReport({}) }).items[0]?.text;
    return text ? slotsNamed(text) : [];
  };
  assert.deepEqual(named(1), [2], 'the one free lane goes to the top of the queue');
  assert.deepEqual(named(3), [2, 3, 4]);
  assert.deepEqual(named(9), [2, 3, 4, 5, 6, 7, 8, 9, 10], 'with every lane free the numbers decide');
  assert.deepEqual(named(1, laneFacts({ ...cache.lanes, in_use: 1 })), [], 'no free lane, no start');
  const { parent, children, facts } = boardOf(f);
  assert.deepEqual([1, 2, 0, Infinity].map(lanesFree => state.explainQueue(parent, children, facts, { lanesFree }).next), [2, 2, null, 2]);
  assert.equal(state.freeLanePick(parent, children, facts), 2);
});

// Wording for #1808 row 214 (INT-TK1808-19): a pick whose start was refused and is held (the safety check, or the
// owner said No) is named neutrally, so the line stays true whichever held it.
test('a free lane whose start was refused names it as refused and held', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4 }]);
  const { error, dir } = f.command(['attention'], { writer: null });
  assert.equal(error, undefined, error?.message);
  const cache = attentionCache.readCache(f.binding.repository, { attentionDir: path.join(dir, 'attention'), now: () => new Date(epoch).toISOString() });
  const held = { id: 'held-1', kind: 'denied', gate: 'G1', assignment: 'g1-3-s1', title: 'G1 #3', brief: 'Gate: G1', at: epoch - 3600000 };
  const cover = require(path.join(ROOT, 'repo/scripts/toolkit-claude-waiting-launches.cjs')).coverOf([], [held]);
  const text = freeSlots({ repository: f.binding.repository, cache, landing: { read: true, open: [] }, cover, liveLanes: () => 3,
    report: () => landingRoute.readyReport({}) }).items[0]?.text;
  assert.match(text, /; the start of #3 was refused and is held/);
  assert.doesNotMatch(text, /safety check/);
  assert.deepEqual(slotsNamed(text), [2, 4]);
});

// #1808 row 201: lane homes are gone, so a borrowed-lane record an older Toolkit wrote names no lane. A pass drops it
// once (the one-time cleanup in the sweep's task pass) and keeps the rest of the task's private state.
test('a pass drops a borrowed-lane record an older Toolkit left, and nothing else', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3, lifecycle: 'ACTIVE' }]);
  f.mutate(3, doc => ({ private: { ...doc.private, lane_borrow: { home: 2, at: new Date(epoch).toISOString() }, started_at: new Date(epoch).toISOString() } }));
  assert.ok(f.child(3).private.lane_borrow, 'the older record is there before the pass');
  f.run();
  assert.equal(f.child(3).private.lane_borrow, undefined);
  assert.equal(f.child(3).private.started_at, new Date(epoch).toISOString(), 'the rest is kept');
});

// #1808 row 181 (owner, 21 Dec 2026, INT-TK1808-9): a task at work keeps its place in the queue as a pick for another
// conflict-free slice beside its open work, so lanes fill the lowest number first, as many slices of it as it has,
// then the next task. Red on main: the working task left the picks, and the line read "one start each" from #3.
test('red-first (#1808 row 181): a task at work stays in its place for another slice, then the next task, on every reader', () => {
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE' }, { issue: 3 }, { issue: 4 }]);
  f.mutate(2, doc => ({ gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-2-x', role: 'G1' } },
    private: { ...doc.private, gate_sessions: [{ assignment: 'g1-2-x', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000002', role: 'G1', at: new Date(epoch).toISOString(), closed_at: null }] } }));
  const { error, dir } = f.command(['attention'], { writer: null });
  assert.equal(error, undefined, error?.message);
  const cache = attentionCache.readCache(f.binding.repository, { attentionDir: path.join(dir, 'attention'), now: () => new Date(epoch).toISOString() });
  assert.deepEqual([cache.lanes.picks.map(entry => entry.issue), cache.lanes.working.map(entry => entry.issue), inUse(cache.lanes)], [[2, 3, 4], [2], 1], cache.lanes_unknown);
  const text = freeSlots({ repository: f.binding.repository, cache, landing: { read: true, open: [] }, cover: null, liveLanes: () => 3,
    report: () => landingRoute.readyReport({}) }).items[0]?.text;
  assert.match(text, /2 lanes free \(1 in use, cap 3\): fill in the order lanes are taken: #2 \(another conflict-free slice beside its open work, as many as it has\), then #3, then #4 \(a task that waits/);
  assert.doesNotMatch(text, /one start each/);
  assert.deepEqual(slotsNamed(text), [2, 3, 4], 'both lanes still have a task where #2 has no other slice');
  const { parent, children, facts } = boardOf(f);
  const queue = state.explainQueue(parent, children, facts);
  assert.deepEqual([queue.next, queue.more, queue.then], [2, true, 3]);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.more, row.why]), [[2, true, 'at work now, another conflict-free slice can start beside its open work, if it has one'], [3, false, 'can start'], [4, false, 'can start']]);
  assert.equal(state.freeLanePick(parent, children, facts), 2);
  assert.deepEqual(state.tasksAhead(parent, children, facts, 4), [{ issue: 2, number: 1, working: true }, { issue: 3, number: 2, working: false }], 'a start is asked about the task at work too, in queue order');
  const shown = f.command(['show', '--queue'], { writer: null });
  assert.equal(shown.error, undefined, shown.error?.message);
});

// Two open tasks sharing a number (QUEUE_NUMBER_DUE until the controller settles it) start lowest issue first, the
// oldest filed, on every reader of the pick and the queue order check.
test('#1808 row 181: of two tasks sharing a queue number, the lower issue number is picked first', () => {
  const f = fixture([{ issue: 7, order: 1 }, { issue: 3, order: 1 }, { issue: 5, order: 2 }], { recorded: false });
  const { parent, children, facts } = boardOf(f);
  assert.equal(state.freeLanePick(parent, children, facts), 3);
  assert.equal(state.explainQueue(parent, children, facts).next, 3);
  assert.deepEqual(state.tasksAhead(parent, children, facts, 7), [{ issue: 3, number: 1, working: false }]);
  assert.deepEqual(state.tasksAhead(parent, children, facts, 3), []);
  assert.deepEqual(state.tasksAhead(parent, children, facts, 5).map(task => task.issue), [3, 7]);
});

test('show --queue says "can start" on each task that can, whatever its `after` names, and never on one that cannot', () => {
  // #2 is started, so its `after` holds it no more; #4 and #5 wait on each other, so both set theirs aside; #6's is closed.
  const f = fixture([{ issue: 2, lifecycle: 'ACTIVE', after: [3] }, { issue: 3 }, { issue: 4, after: [5] }, { issue: 5, after: [4] }, { issue: 6, after: [7] }, { issue: 7, lifecycle: 'DONE' }, { issue: 8, after: [3] }, { issue: 9, after: [7], order: 0 }]);
  f.run();
  const { parent, children, facts } = boardOf(f);
  const queue = state.explainQueue(parent, children, facts);
  assert.equal(queue.next, 2);
  assert.deepEqual(queue.rows.map(row => [row.issue, row.why]), [[2, 'can start (after #3 does not hold it)'], [3, 'can start'], [4, 'can start (after #5 does not hold it)'], [5, 'can start (after #4 does not hold it)'],
    [6, 'can start (after #7 does not hold it)'], [8, 'waits (Not started, waits on #3), after #3'], [9, 'no queue number yet, never picked, after #7']]);
});

test('#1467 row 173: every place that tells the controller about queue numbers says the owner agrees before an open task\'s number changes', () => {
  // The command's own help, without its comment marks and line breaks.
  const help = fs.readFileSync(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'), 'utf8').split(/^\/\/ {3}number --set/m)[1].split(/^\/\/ {3}takeover/m)[0];
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const [name, text] of [['the number command\'s help', help], ...['repo/CONTROLLER.md', 'repo/docs/TOOLKIT-DELIVERY.md', 'skills/github-program-reconciler/SKILL.md'].map(file => [file, read(file)])]) {
    const said = text.replace(/^\/\//gm, '').replace(/`/g, '').replace(/\s+/g, ' ');
    assert.match(said, /gives? a new task its first (number|one) (by itself|yourself)/i, `${name}: the first number`);
    assert.match(said, /changes? (a number|one)[^.]*--shift[^.]*only after the owner agreed[^.]*--reason/, `${name}: a change`);
  }
  // The messages that offer --shift say it too.
  const { dueText, giveNumbers } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-queue-numbers.cjs'));
  const shared = giveNumbers({ outcomes: [{ issue: 2, order: 1 }, { issue: 3, order: 0 }] }, [[3, 1]], { open: new Set([2, 3]), shift: false });
  for (const [name, text] of [['a missing number', dueText({ missing: [3], shared: [] }, words => words)], ['a number in use', shared.refused],
    ['a task setup filed', state.findingText({ code: 'SETUP_TASK_FILED', issue: 3, diagnostics: { waits: 'default-branch-protection' } })]]) {
    assert.match(text, /--shift/, name);
    assert.match(text, /only after the owner agreed, named in --reason/, name);
  }
});

test('show --queue lists every open task by its number with whether it can start, and writes nothing', () => {
  const f = fixture([...NUMBERED, { issue: 11, order: 0 }]);
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-order-')); temps.push(dir);
  let out = '';
  const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: VERSION,
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: () => new Date(epoch).toISOString(), stdout: { write: text => { out += text; } } };
  const writes = () => f.github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  const before = writes();
  assert.equal(cli.main(['show', '--queue', '--json'], deps), 0);
  const result = JSON.parse(out);
  assert.equal(result.queue.next, 6, 'the lowest number that can start: 1 and 2 wait on #9');
  assert.deepEqual(result.queue.rows.map(row => [row.number, row.issue, row.why]), [[1, 8, 'waits (Not started, waits on #9), after #9'], [2, 3, 'waits (Not started, waits on #9), after #9'], [3, 6, 'can start'], [4, 5, 'can start'],
    [5, 2, 'can start'], [6, 7, 'can start'], [7, 9, 'can start'], [8, 4, 'can start'], [null, 11, 'no queue number yet, never picked']]);
  assert.deepEqual(result.queue.problems, { missing: [11], shared: [] });
  out = '';
  assert.equal(cli.main(['show', '--queue'], deps), 0);
  assert.match(out, /^Queue of #1 \(state revision \d+\): every open task in the order a free lane takes them: WAITING MERGE first, then UNBLOCKED, then new work, each by its own queue number, lowest first; a task a start skipped as no chat could open for it goes ahead of its group\. A free lane takes the first that can start; a task that cannot is passed over and keeps its number, and a task already at work takes another conflict-free slice beside its open work, as many as it has\. Next: #6\.$/m);
  assert.match(out, /^3\. #6 · NEXT UP · can start$/m);
  assert.match(out, /^-\. #11 · NEXT UP · no queue number yet, never picked$/m);
  assert.match(out, /^Queue numbers due: no queue number: #11\. Controller: /m);
  assert.equal(writes(), before, 'read-only');
  assert.throws(() => cli.parseArgs(['show', '--queue', '--issue', '2']), { code: 'USAGE' });
  assert.throws(() => cli.parseArgs(['refresh', '--queue']), { code: 'USAGE' });
});

// #1546 row 161: the turn end names the working lane with the highest queue number to pause for governance work,
// so the cache keeps each working chat's queue number, and a task with none keeps null (never a guess), with the slice
// whose interrupt frees a lane (#1808 row 218).
test('red-first: the cache keeps each working chat with its task\'s queue number', () => {
  const f = fixture([{ issue: 2 }, { issue: 3, lifecycle: 'ACTIVE' }, { issue: 4, lifecycle: 'ACTIVE', order: 0 }, { issue: 5, lifecycle: 'ACTIVE', order: 0, urgent: true }]);
  const bind = (issue, n) => f.mutate(issue, doc => ({ gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: `g1-${issue}-x`, role: 'G1' } },
    private: { ...doc.private, gate_sessions: [{ assignment: `g1-${issue}-x`, host: 'claude-code', session: `local_00000000-0000-4000-8000-00000000000${n}`, role: 'G1', at: new Date(epoch).toISOString(), closed_at: null }] } }));
  bind(3, 3);
  bind(4, 4);
  bind(5, 5);
  const { error, dir } = f.command(['attention'], { writer: null });
  assert.equal(error, undefined, error?.message);
  const cache = attentionCache.readCache(f.binding.repository, { attentionDir: path.join(dir, 'attention'), now: () => new Date(epoch).toISOString() });
  assert.deepEqual(cache.lanes.working.map(({ issue, queue, frees }) => [issue, queue, frees]), [[3, 2, 'main'], [4, null, 'main'], [5, 0, 'main']], cache.lanes_unknown);
});

// #1808 rows 184 and 192 (INT-TK1808-4, -8): queue 0 is for urgent work (CI speed work, dependency updates).
// `number --set <task>=0` gives it, several tasks may hold it, it goes ahead of every other number and tasks
// sharing it are taken oldest filed (lowest issue number) first. Red on 233ea3d: the number command refused 0.
const readers = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
const queueZero = { minToolkit: readers.QUEUE_ZERO_READERS_SINCE };
test('red-first (#1808 rows 184, 192): queue 0 holds several tasks ahead of every number, oldest filed first, on the page, the queue and the free-lane pick', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 7 }, { issue: 5 }, { issue: 9, order: 0 }], queueZero);
  f.run();
  const set = f.command(['number', '--set', '7=0,5=0,9=0', '--reason', 'Urgent: CI speed work (owner, INT-TK1808-8)']);
  assert.equal(set.code, 0, set.error?.message);
  assert.deepEqual(set.result.changed, [{ issue: 7, from: 3, to: 0, urgent: true }, { issue: 5, from: 4, to: 0, urgent: true }, { issue: 9, from: 0, to: 0, urgent: true }]);
  assert.equal(set.result.problems, null, 'queue 0 is shared by design, so nothing is due');
  assert.deepEqual(f.queue(), ['#5 NEXT UP 0', '#7 NEXT UP 0', '#9 NEXT UP 0', '#2 NEXT UP 1', '#3 NEXT UP 2']);
  const parent = f.parent();
  assert.deepEqual(parent.outcomes.map(({ issue, order, urgent }) => [issue, order, urgent]), [[2, 1, undefined], [3, 2, undefined], [7, 0, true], [5, 0, true], [9, 0, true]]);
  assert.deepEqual(Object.keys(parent.private.queue_numbers).map(Number).sort((a, b) => a - b), [2, 3, 5, 7, 9], 'each queue 0 has its record');
  assert.deepEqual(state.validateParent(parent), []);
  f.run();
  assert.ok(!openCodes(f).includes('QUEUE_NUMBER_DUE'));
  assert.equal(f.command(['number', '--check'], { writer: null }).code, 0);
  const { parent: doc, children, facts } = boardOf(f);
  const queue = state.explainQueue(doc, children, facts);
  assert.deepEqual(queue.rows.map(row => [row.number, row.issue]), [[0, 5], [0, 7], [0, 9], [1, 2], [2, 3]]);
  assert.equal(queue.next, 5, 'the free-lane pick takes queue 0 first, the oldest filed of them');
  assert.equal(state.freeLanePick(doc, children, facts), 5);
  assert.deepEqual(state.tasksAhead(doc, children, facts, 2).map(task => task.issue), [5, 7, 9]);
  assert.deepEqual(state.tasksAhead(doc, children, facts, 5), []);
  // Any other number takes a task off queue 0; --shift moves nobody for 0.
  const off = f.command(['number', '--set', '7=3', '--reason', 'CI fix landed']);
  assert.deepEqual(off.result.changed, [{ issue: 7, from: 0, to: 3, urgent: false }]);
  assert.equal(Object.hasOwn(f.parent().outcomes.find(outcome => outcome.issue === 7), 'urgent'), false);
  assert.deepEqual(f.command(['number', '--set', '2=0', '--reason', 'Urgent now (owner agreed)', '--shift']).result.changed, [{ issue: 2, from: 1, to: 0, urgent: true }]);
  assert.deepEqual(f.queue(), ['#2 NEXT UP 0', '#5 NEXT UP 0', '#9 NEXT UP 0', '#3 NEXT UP 2', '#7 NEXT UP 3']);
});

// The risk INT-TK1808-8's queue 0 carries: a Toolkit copy older than QUEUE_ZERO_READERS_SINCE knows no `urgent` on a
// catalogue entry and refuses the whole parent document, so every programme command there would stop. No path may
// write it before the binding's min_toolkit names a release that reads it.
test('red-first (#1808 row 184): queue 0 is never written before min_toolkit reads it, by the command or by any patch', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }]);
  f.run();
  const before = f.parent();
  for (const set of ['3=0', '2=5,3=0']) {
    const { error } = f.command(['number', '--set', set, '--reason', 'urgent']);
    assert.equal(error?.code, 'READERS_NOT_READY', set);
    for (const words of [`min_toolkit must be ${readers.QUEUE_ZERO_READERS_SINCE} or later (now ${VERSION})`, 'No queue number was changed. Controller: raise min_toolkit to that release first'])
      assert.ok(error.message.includes(words), `${set}: ${error.message}`);
  }
  assert.equal(f.parent().revision, before.revision, 'nothing was written');
  assert.ok(f.parent().outcomes.every(outcome => !Object.hasOwn(outcome, 'urgent')));
  assert.equal(f.command(['number', '--set', '3=4', '--reason', 'any other number still works']).code, 0);
  // Neither patch can write it either, whatever min_toolkit says.
  const doc = f.parent();
  assert.throws(() => state.applyPatch('parent', doc, { outcomes: doc.outcomes.map(outcome => (outcome.issue === 2 ? { ...outcome, urgent: true } : outcome)) }),
    error => error.code === 'PATCH_REFUSED' && /#2: queue 0 \(urgent\) is set only with the number command/.test(error.message));
  assert.throws(() => state.applyPatch('parent', doc, { outcome: { issue: 2, urgent: true } }), error => error.code === 'PATCH_REFUSED' && /cannot set urgent/.test(error.message));
});

test('#1808 row 184: a whole outcomes patch keeps queue 0, and the release update clears one with no record', () => {
  const base = placed(state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, order: 0, urgent: true }, { issue: 3, class: 'COMMITTED', parent: 1, order: 1 }] }));
  const kept = state.applyPatch('parent', base, { outcomes: base.outcomes.map(({ order: _order, urgent: _urgent, ...rest }) => rest) });
  assert.deepEqual(kept.outcomes.map(({ issue, order, urgent }) => [issue, order, urgent]), [[2, 0, true], [3, 1, undefined]]);
  const queueNumbers = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-queue-numbers.cjs'));
  assert.equal(queueNumbers.needsClearing(base), false, 'a recorded queue 0 stays');
  const unrecorded = { ...base, private: { ...base.private, queue_numbers: { 3: base.private.queue_numbers[3] } } };
  assert.equal(queueNumbers.needsClearing(unrecorded), true);
  assert.deepEqual(queueNumbers.clearAutomatic(unrecorded).outcomes[0], { issue: 2, class: 'COMMITTED', parent: 1, order: 0 });
});

test('#1808 row 184: the validator and the schema allow urgent only as true with order 0', () => {
  const Ajv2020 = require('ajv/dist/2020');
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/programme-state/parent-state-v1.schema.json'), 'utf8'));
  const bySchema = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  const doc = outcome => placed(state.newParent({ repository: 'example.test/app', parentIssue: 1, outcomes: [{ issue: 2, class: 'COMMITTED', parent: 1, ...outcome }] }));
  assert.deepEqual(state.validateParent(doc({ order: 0, urgent: true })), []);
  assert.equal(bySchema(doc({ order: 0, urgent: true })), true, JSON.stringify(bySchema.errors));
  for (const bad of [{ order: 5, urgent: true }, { order: 0, urgent: false }, { order: 0, urgent: 'yes' }]) {
    assert.match(state.validateParent(doc(bad)).join('\n'), /outcomes\[0\]\.urgent marks queue 0: only true, and only with order 0/, JSON.stringify(bad));
    assert.equal(bySchema(doc(bad)), false, `the schema refuses ${JSON.stringify(bad)}`);
  }
});
