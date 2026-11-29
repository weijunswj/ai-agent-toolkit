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
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-ticks-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const sha = n => n.toString(16).padStart(40, 'a');
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n- [ ] Two\n\nNearest child: none, a new area.\n';
const ITEMS = [
  { id: 1, slice: 'S1', text: 'The command sets the rows' },
  { id: 2, slice: 'S2', text: 'The page draws them' },
  { id: 3, slice: 'S3', text: 'Ticks come from facts' },
  { id: 4, slice: 'You', text: 'The owner reads the table' },
  { id: 5, slice: 'UAT', text: 'The agent sets and reads real rows' },
];

function fixture({ lifecycle = 'ACTIVE' } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(30, { parent: 421, body: PAGE });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  store.write('child', 30, { ...state.newChild({ repository, outcome: catalogue[0] }), lifecycle }, { sha: null, previous: null });
  const fx = { github, store };
  fx.child = () => store.read('child', 30).doc;
  fx.edit = change => { const { doc, sha: blob } = store.read('child', 30); store.write('child', 30, change(JSON.parse(JSON.stringify(doc))), { sha: blob, previous: doc }); };
  fx.states = () => Object.fromEntries(Object.entries(fx.child().private.rows.facts?.states || {}).map(([id, entry]) => [id, entry.state]));
  fx.run = argv => {
    let output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } };
    cli.main([...argv, '--json'], deps);
    return JSON.parse(output.split(/\n(?=\{)/).at(-1));
  };
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  // Rows set as the controller sets them: a confirmed scope, a record, then the rows command.
  github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: the owner confirmed the scope.' });
  const record = github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-101: rows set.' });
  const file = path.join(tmp(), 'rows.json');
  fs.writeFileSync(file, JSON.stringify({ items: ITEMS }));
  fx.run(['rows', '--issue', '30', '--file', file, '--record', String(record), '--session', controller.session, '--controller']);
  // A PR that names the task and claims rows; merged ones merge an hour apart, in order.
  let hour = 0;
  fx.pr = (number, rows, { merged = true, state: prState = merged ? 'MERGED' : 'OPEN', extra = '' } = {}) => github.addPr(number, { head: sha(number), merged,
    state: prState, mergedAt: merged ? new Date(Date.parse('2026-12-02T00:00:00Z') + (hour += 1) * 3600000).toISOString() : null, body: `${extra}Refs #30\n\nRows: ${rows}` });
  fx.verdict = (number, rows, verdict = 'PASS', { association = 'OWNER', carry = '' } = {}) => github.addComment(number, { association,
    body: `Toolkit-G2: ${verdict} ${sha(number)} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER${carry}\nRows: ${rows}` });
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
  assert.notEqual(state.statusCell(outcome, fx.child()), 'QUEUED');
});
