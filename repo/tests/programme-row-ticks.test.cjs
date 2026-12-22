'use strict';

// Rows ticked from GitHub facts (#1599 slice 7c, the #1540 plan 5.2 and DELTA-1 rows 7.a to 7.e). Each
// pass works out every set row's state from the task's PRs (their `Rows:` claims and `Reverts` lines),
// the newest trusted G2 verdict of each merged claiming PR, the agent's and the owner's recorded UAT,
// and record lines on the task from accounts that can write here; the states are saved with the rows
// and the table, the count and `status` read them. A fact the pass could not read decides nothing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
// The status a read of the board shows for one task (the board facts give a live-state gate a checkpoint now).
const { boardFactsOf } = require('./support/board-facts.cjs');
const bandOf = (parent, outcome, doc) => state.statusCell(outcome, doc, boardFactsOf(state, parent, new Map([[outcome.issue, doc]]), { now: '2026-12-01T00:00:00.000Z' }));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-ticks-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const ROUTE = 'Route: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER';
const sha = n => n.toString(16).padStart(40, 'a');
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n- [ ] Two\n\nNearest child: none, a new area.\n';
const ITEMS = [
  { id: 1, slice: 'S1', text: 'The command sets the rows' },
  { id: 2, slice: 'S2', text: 'The page draws them' },
  { id: 3, slice: 'S3', text: 'Ticks come from facts' },
  { id: 4, slice: 'You', text: 'The owner reads the table' },
  { id: 5, slice: 'UAT', text: 'The agent sets and reads real rows' },
];

function fixture({ lifecycle = 'ACTIVE', page = PAGE, withRows = true, tasks = [30] } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = tasks.map((issue, at) => ({ issue, class: 'COMMITTED', parent: 421, order: at + 1 }));
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const task of tasks) github.addIssue(task, { parent: 421, body: page });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) store.write('child', outcome.issue, { ...state.newChild({ repository, outcome }), lifecycle }, { sha: null, previous: null });
  const fx = { github, store };
  fx.child = (task = 30) => store.read('child', task).doc;
  fx.edit = change => { const { doc, sha: blob } = store.read('child', 30); store.write('child', 30, change(JSON.parse(JSON.stringify(doc))), { sha: blob, previous: doc }); };
  fx.states = task => Object.fromEntries(Object.entries(fx.child(task).private.rows.facts?.states || {}).map(([id, entry]) => [id, entry.state]));
  fx.run = argv => {
    let output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } };
    cli.main([...argv, '--json'], deps);
    return JSON.parse(output.split(/\n(?=\{)/).at(-1));
  };
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  const scoped = new Set();
  // Rows set as the controller sets them: a confirmed scope, a record, then the rows command.
  fx.setRows = (items = ITEMS, mode = ['--session', controller.session, '--controller'], task = 30) => {
    if (!scoped.has(task)) github.addComment(task, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: the owner confirmed the scope.' });
    scoped.add(task);
    const record = github.addComment(task, { body: 'Task 30 rows\n---\nINT-TK421-101: rows set.' });
    const file = path.join(tmp(), 'rows.json');
    fs.writeFileSync(file, JSON.stringify({ items }));
    return fx.run(['rows', '--issue', String(task), '--file', file, '--record', String(record), ...mode]);
  };
  if (withRows) fx.setRows();
  // A PR that names the task and claims rows; merged ones merge an hour apart, in order.
  let hour = 0;
  fx.pr = (number, rows, { merged = true, state: prState = merged ? 'MERGED' : 'OPEN', extra = '', refs = 'Refs #30' } = {}) => github.addPr(number, { head: sha(number), merged,
    state: prState, mergedAt: merged ? new Date(Date.parse('2026-12-02T00:00:00Z') + (hour += 1) * 3600000).toISOString() : null, body: `${extra}${refs}\n\nRows: ${rows}` });
  fx.verdict = (number, rows, verdict = 'PASS', { association = 'OWNER', carry = '' } = {}) => github.addComment(number, { association,
    body: `Toolkit-G2: ${verdict} ${sha(number)} tier=RISKY\n${ROUTE}${carry}\nRows: ${rows}` });
  return fx;
}

test('red-first 7.a: the pass that first sees a merged PR claiming rows 2 and 3 with a PASS listing both ticks them, and no other row changes', () => {
  const fx = fixture();
  fx.pr(50, '2, 3');
  fx.verdict(50, '2, 3');
  fx.pass();
  assert.deepEqual(fx.states(), { 1: 'not started', 2: 'done', 3: 'done', 4: 'not started', 5: 'not started' });
  const page = fx.github.issues.get(30).body;
  assert.match(page, /^\| ✅ 2 \| \*\*S2\*\* The page draws them \| #50 \|$/m);
  assert.match(page, /^\| ⬜ 1 \| \*\*S1\*\* The command sets the rows \|  \|$/m);
  assert.match(page, /^2 of 5 · \[rows set\]/m);
  assert.deepEqual(fx.child().private.done_when, { ticked: 2, total: 5 }, 'the progress count is the rows done');
  const status = fx.run(['status', '--issue', '30']);
  assert.deepEqual(status.tasks[0].progress, { ticked: 2, total: 5, moved: 0 });
  assert.equal(fx.pass().effects.filter(effect => effect.target?.issue === 30).length, 0, 'facts unchanged: no write');
});

test('7.b: a verdict that lists only row 2 ticks 2; row 3 stays in work', () => {
  const fx = fixture();
  fx.pr(50, '2, 3');
  fx.verdict(50, '2');
  fx.pass();
  assert.deepEqual([fx.states()[2], fx.states()[3]], ['done', 'in work']);
  assert.match(fx.github.issues.get(30).body, /^\| \u{1F527} 3 \| \*\*S3\*\* Ticks come from facts \| #50 \|$/mu);
});

test('a verdict from an account that cannot write here, or a merged PR with no verdict, ticks nothing', () => {
  const fx = fixture();
  fx.pr(50, '2');
  fx.verdict(50, '2', 'PASS', { association: 'CONTRIBUTOR' });
  fx.pr(51, '3');
  fx.pass();
  assert.deepEqual([fx.states()[2], fx.states()[3]], ['in work', 'in work']);
});

test('R6, R7, R14: an open PR puts a row in work, closing it unmerged puts it back, and a fix round reopens a done row', () => {
  const fx = fixture();
  fx.pr(50, '1', { merged: false });
  fx.pass();
  assert.equal(fx.states()[1], 'in work');
  fx.github.prs.get(50).state = 'CLOSED';
  fx.pass();
  assert.equal(fx.states()[1], 'not started');
  fx.pr(51, '2');
  fx.verdict(51, '2');
  fx.pass();
  assert.equal(fx.states()[2], 'done');
  fx.pr(52, '2 (part)', { merged: false });
  fx.pass();
  assert.equal(fx.states()[2], 'in work', 'an open fix-round PR reopens it');
});

test('R16: GitHub\'s revert of the claiming PR, merged later, takes the row back', () => {
  const fx = fixture();
  fx.pr(50, '2');
  fx.verdict(50, '2');
  fx.pass();
  assert.equal(fx.states()[2], 'done');
  fx.pr(53, 'none', { extra: 'Reverts #50\n\n' });
  fx.pass();
  assert.equal(fx.states()[2], 'not started');
});

test('7.c: the owner test row ticks when the owner\'s UAT PASSED at the claiming PR\'s head, not at another head', () => {
  const fx = fixture();
  fx.pr(50, '4');
  fx.verdict(50, '4');
  fx.edit(doc => ({ ...doc, uat: { state: 'PASSED', at_head: sha(99) } }));
  fx.pass();
  assert.equal(fx.states()[4], 'in work', 'a PASS at another head does not tick it');
  fx.edit(doc => ({ ...doc, uat: { state: 'PASSED', at_head: sha(50) } }));
  fx.pass();
  assert.equal(fx.states()[4], 'done');
});

test('7.d: the agent UAT row ticks when the agent\'s UAT PASSED at the claiming PR\'s head', () => {
  const fx = fixture();
  fx.pr(50, '5');
  fx.pass();
  assert.equal(fx.states()[5], 'in work');
  fx.edit(doc => ({ ...doc, private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: sha(50), evidence: 'set and read the rows of a scratch task' } } }));
  fx.pass();
  assert.equal(fx.states()[5], 'done');
});

test('7.e: a record moving row 3 shows it moved and counts it apart; a record from an account that cannot write here does nothing', () => {
  const fx = fixture();
  fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-102: row 1 is done by hand.\n\nRows: 1', association: 'NONE' });
  fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-103: row 3 moved to its own task.\n\nRows: 3 (moved #1256)' });
  fx.pass();
  assert.deepEqual([fx.states()[1], fx.states()[3]], ['not started', 'moved']);
  assert.match(fx.github.issues.get(30).body, /^\| ➡️ 3 \| \*\*S3\*\* Ticks come from facts · moved to #1256 \|  \|$/m);
  assert.match(fx.github.issues.get(30).body, /^0 of 4 ·/m, 'a moved row is not counted');
  assert.deepEqual(fx.run(['status', '--issue', '30']).tasks[0].progress, { ticked: 0, total: 4, moved: 1 });
});

test('I3: a pass that cannot read the verdicts keeps the states it has, and a later pass ticks', () => {
  const fx = fixture();
  fx.pass();
  fx.pr(50, '2');
  fx.verdict(50, '2');
  fx.github.prCommentsRefused = true;
  fx.pass();
  assert.equal(fx.states()[2], 'not started', 'unknown never ticks');
  fx.github.prCommentsRefused = false;
  fx.pass();
  assert.equal(fx.states()[2], 'done');
});

test('a planned task with a done row reads started, never QUEUED', () => {
  const fx = fixture({ lifecycle: 'PLANNED' });
  fx.pr(50, '1');
  fx.verdict(50, '1');
  fx.pass();
  const outcome = fx.store.read('parent', 421).doc.outcomes[0];
  assert.equal(state.taskStarted(outcome, fx.child()), true);
  assert.notEqual(bandOf(fx.store.read('parent', 421).doc, outcome, fx.child()), 'QUEUED');
});

test('R2-M2 red-first: a PR naming its task as this repository\'s owner/repo#n ticks its rows like #n', () => {
  const fx = fixture();
  fx.pr(50, '2', { refs: 'Refs acme/app#30' });
  fx.verdict(50, '2');
  fx.pr(51, '3', { refs: 'Refs other/repo#30' });
  fx.verdict(51, '3');
  fx.pass();
  assert.equal(fx.states()[2], 'done', 'this repository\'s owner/repo#30 claims row 2');
  assert.equal(fx.states()[3], 'not started', 'another repository\'s #30 is not this task');
});

// A planned task started only by ticked DONE WHEN boxes (no gate, no PR): the shape the rows replace.
const TICKED = PAGE.replace('- [ ] One\n- [ ] Two\n', '- [x] One\n- [x] Two\n- [ ] Three\n');

test('R2-M3 red-first: a planned task started by ticks keeps NOW once rows are set and later passes count 0', () => {
  const fx = fixture({ lifecycle: 'PLANNED', page: TICKED, withRows: false });
  fx.pass();
  const outcome = () => fx.store.read('parent', 421).doc.outcomes[0];
  assert.equal(bandOf(fx.store.read('parent', 421).doc, outcome(), fx.child()), 'NEXT UP', 'started by its ticks, which no gate set back (#1808 row 211)');
  const startedAt = fx.child().private.started_at;
  assert.match(startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 'the pass marks it started');
  const dry = fx.setRows(ITEMS.slice(0, 3), ['--dry-run']);
  assert.deepEqual(dry.unticks, ['- [x] One', '- [x] Two'], 'the dry run names the ticked lines that will read not done');
  assert.match(dry.next_action, /2 ticked line\(s\) will read not done.*Rows #30: <ids>/);
  fx.setRows(ITEMS.slice(0, 3));
  fx.pass(); fx.pass();
  assert.deepEqual(fx.child().private.done_when, { ticked: 0, total: 3 }, 'rows tick only from facts');
  assert.equal(fx.child().private.started_at, startedAt, 'the mark is kept');
  assert.equal(bandOf(fx.store.read('parent', 421).doc, outcome(), fx.child()), 'ON HOLD', 'a started task never goes back to QUEUED (INT-TK421-1421)');
});

test('R2-M3: rows set before any pass on this build mark the task started from its stored count', () => {
  const fx = fixture({ lifecycle: 'PLANNED', page: TICKED, withRows: false });
  fx.edit(doc => ({ ...doc, private: { ...doc.private, done_when: { ticked: 2, total: 3 } } }));
  fx.setRows(ITEMS.slice(0, 3));
  assert.ok(fx.child().private.started_at, 'the rows command keeps the start');
  fx.pass();
  assert.equal(bandOf(fx.store.read('parent', 421).doc, fx.store.read('parent', 421).doc.outcomes[0], fx.child()), 'ON HOLD');
});

test('the started mark is never patched away, and a never-started task gets none', () => {
  const fx = fixture({ lifecycle: 'PLANNED', withRows: false });
  fx.pass();
  assert.equal(fx.child().private?.started_at, undefined, 'nothing started: no mark');
  assert.equal(bandOf(fx.store.read('parent', 421).doc, fx.store.read('parent', 421).doc.outcomes[0], fx.child()), 'QUEUED');
  const started = { ...fx.child(), private: { ...fx.child().private, started_at: '2026-12-01T00:00:00.000Z' } };
  assert.throws(() => state.applyPatch('child', started, { private: { started_at: null } }), error => error.code === 'PATCH_REFUSED');
  assert.throws(() => state.applyPatch('child', fx.child(), { private: { started_at: '2026-12-01T00:00:00.000Z' } }), error => error.code === 'PATCH_REFUSED');
  assert.deepEqual(state.validateChild({ ...started, private: { started_at: 'yesterday' } }).filter(error => /started_at/.test(error)), ['private.started_at must be a UTC date and time']);
});

test('R2-L6: the newest trusted verdict counts at any head, and an edited verdict counts from its edit', () => {
  const { newestVerdict } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-rows.cjs'));
  const verdict = (word, head, rows, created, updated) => ({ author_association: 'OWNER', created_at: created, updated_at: updated || created,
    body: `Toolkit-G2: ${word} ${sha(head)} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER\nRows: ${rows}` });
  const pass = verdict('PASS', 50, '2', '2026-12-02T01:00:00Z');
  const fail = verdict('FAIL', 49, '2', '2026-12-01T01:00:00Z');
  assert.deepEqual(newestVerdict([fail, pass]).rows.items.map(item => item.id), [2], 'a PASS at an earlier head than the merged one still counts');
  assert.equal(newestVerdict([fail, pass]).verdict, 'PASS');
  const edited = { ...fail, updated_at: '2026-12-03T01:00:00Z' };
  assert.equal(newestVerdict([edited, pass]).verdict, 'FAIL', 'an older verdict edited later is the newest');
});

// The verdict that landed PR 2150, as posted but for its route line, down to its first line of text: one Rows line for each of
// two tasks.
const TWO_TASK_VERDICT = `Toolkit-G2: PASS cea163a1b81e6bc722b995d86eeec7f68b098d38 tier=RISKY
${ROUTE}
Rows #1807: 46, 52
Rows #1005: 51
Lows: 2
Mediums: 0
Finding: L6 kind=real family=uncounted-line-reason-missing then=row
Finding: L7 kind=rare-untested family=train-check-time-limit-untested then=row

G2 delta review since the PASS at 6a6c0e9, assignment g2d-1807-pr2150-m1, round 2 of 2.`;

// Red when the sweep or the reader takes a verdict's first Rows line for every task: row 51 stays in work, and
// #1005's row 46, which this body claims and the verdict gives only to #1807, ticks.
test('PR 2173 G2 L1: a real two-task verdict ticks each task\u2019s rows by its own line', () => {
  const fx = fixture({ tasks: [1807, 1005], withRows: false });
  const item = id => ({ id, slice: `S${id}`, text: `Row ${id}` });
  for (const [task, ids] of [[1807, [46, 51, 52]], [1005, [46, 51]]]) fx.setRows(ids.map(item), undefined, task);
  fx.github.addPr(2150, { head: 'cea163a1b81e6bc722b995d86eeec7f68b098d38', merged: true, state: 'MERGED', body: 'Refs #1807\nRefs #1005\n\nRows #1807: 46, 52\nRows #1005: 46, 51\n' });
  fx.github.addComment(2150, { association: 'OWNER', body: TWO_TASK_VERDICT });
  fx.pass();
  assert.deepEqual(fx.states(1807), { 46: 'done', 51: 'not started', 52: 'done' });
  assert.deepEqual(fx.states(1005), { 46: 'in work', 51: 'done' });
});
