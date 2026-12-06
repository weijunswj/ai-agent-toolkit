'use strict';

// The rows' findings and close checks (#1599 slice 7d, the #1540 plan 5.5 and matrix R11, R12, R22,
// R31, R39, R40). ROWS_CLAIM names a claim the sweep cannot act on; ROWS_EDITED says once that a hand
// edit to the table was put back; READY_TO_CLOSE, OWNER_OK_CLOSE and CLOSED_ROWS_UNTICKED read a task
// with rows by its rows' saved states, not by checkboxes its page no longer has. A holder order can set
// rows, so a cloud controller can too.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const order = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-holder-order.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-findings-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const sha = n => n.toString(16).padStart(40, 'a');
const green = name => ({ __typename: 'CheckRun', databaseId: 1, name, status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } });
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n\nNearest child: none, a new area.\n';
const ITEMS = [{ id: 1, slice: 'S1', text: 'First' }, { id: 2, slice: 'S2', text: 'Second' }, { id: 3, slice: 'You', text: 'The owner tries it' }];

function fixture() {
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
  store.write('child', 30, { ...state.newChild({ repository, outcome: catalogue[0] }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store };
  fx.child = () => store.read('child', 30).doc;
  fx.open = code => (store.read('parent', 421).doc.attention || []).filter(entry => entry.code === code && entry.issue === 30 && ['new', 'acknowledged'].includes(entry.state));
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } });
  fx.run = argv => { fx.output = ''; cli.main([...argv, '--json'], fx.deps()); return JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)); };
  fx.reconciler = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() });
  fx.pass = () => fx.reconciler().run({ apply: true });
  github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: the owner confirmed the scope.' });
  fx.record = github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-101: rows set.' });
  fx.setRows = (items = ITEMS) => { const file = path.join(tmp(), 'rows.json'); fs.writeFileSync(file, JSON.stringify({ items })); return fx.run(['rows', '--issue', '30', '--file', file, '--record', String(fx.record), '--session', controller.session, '--controller']); };
  fx.pr = (number, rows, extra = {}) => github.addPr(number, { head: sha(number), merged: true, mergedAt: '2026-12-02T01:00:00Z', body: `Refs #30\n\nRows: ${rows}`, ...extra });
  fx.verdict = (number, rows) => github.addComment(number, { body: `Toolkit-G2: PASS ${sha(number)} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER\nRows: ${rows}` });
  return fx;
}

test('red-first R11, R12, R22: ROWS_CLAIM names a merged claim no verdict agrees to and a row the task does not have; a record settles it', () => {
  const fx = fixture();
  fx.setRows();
  fx.pr(50, '1, 9');
  fx.verdict(50, '9');
  fx.pr(51, '2');
  const finding = fx.pass().findings.find(entry => entry.code === 'ROWS_CLAIM' && entry.issue === 30);
  assert.ok(finding && fx.open('ROWS_CLAIM').length === 1, 'ROWS_CLAIM is raised and recorded');
  assert.match(finding.detail, /PR #50 claims row 9, which the task does not have or dropped/);
  assert.match(finding.detail, /PR #50 merged claiming row 1, which its newest G2 verdict does not list/);
  assert.match(finding.detail, /PR #51 merged claiming row 2, which no G2 verdict agrees to/);
  fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-102: rows 1 and 2 checked by hand.\n\nRows: 1, 2' });
  fx.github.prs.get(50).body = 'Refs #30\n\nRows: 1';
  fx.pass();
  assert.deepEqual(fx.open('ROWS_CLAIM'), [], 'once the claims read clean it resolves');
});

test('R31: a hand tick in the table is put back from the state and ROWS_EDITED says so until it is answered', () => {
  const fx = fixture();
  fx.setRows();
  fx.pass();
  const page = fx.github.issues.get(30).body;
  fx.github.issues.get(30).body = page.replace('| ⬜ 1 | **S1** First |', '| ✅ 1 | **S1** First |');
  fx.pass();
  assert.match(fx.github.issues.get(30).body, /^\| ⬜ 1 \| \*\*S1\*\* First \|  \|$/m, 'the tick is put back');
  assert.equal(fx.open('ROWS_EDITED').length, 1);
  fx.pass();
  assert.equal(fx.open('ROWS_EDITED').length, 1, 'it stays until it is answered');
});

test('R39: a merged, green tracked PR raises READY_TO_CLOSE only once every row is done, dropped or moved', () => {
  const fx = fixture();
  fx.setRows([{ id: 1, slice: 'S1', text: 'First' }, { id: 2, slice: 'S2', text: 'Second' }]);
  const { doc, sha: blob } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, candidate: { ...doc.candidate, branch: 'feature' } }, { sha: blob, previous: doc });
  fx.pr(60, '1', { branch: 'feature', contexts: [green('validate')] });
  fx.verdict(60, '1');
  const before = fx.reconciler().run();
  assert.equal(before.findings.some(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30), false, 'row 2 is left: not ready to close');
  fx.pass();
  fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-103: row 2 dropped, out of scope.\n\nRows: 2 (dropped)' });
  fx.pass();
  const ready = fx.reconciler().run().findings.find(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30);
  assert.ok(ready, 'every row settled: ready to close');
  assert.match(ready.detail, /; 1 of 1 row done$/);
});

// READY_TO_CLOSE fired on tasks with open DONE WHEN rows (10 on one, 2 on another, 3 Dec 2026): with no
// rows stored it read only the merge and checks. With no stored rows it now waits for the page's rows too.
// Red on S7's head: the merged, green PR raised it with the page's one row open.
test('R39b: with no rows stored, a merged, green PR raises READY_TO_CLOSE only once no DONE WHEN row on the page is open', () => {
  const fx = fixture();
  const { doc, sha: blob } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, candidate: { ...doc.candidate, branch: 'feature' } }, { sha: blob, previous: doc });
  fx.pr(60, '1', { branch: 'feature', contexts: [green('validate')] });
  fx.verdict(60, '1');
  assert.equal(fx.child().private?.rows, undefined, 'no rows stored');
  const open = fx.reconciler().run().findings;
  assert.equal(open.some(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30), false, 'one DONE WHEN row open on the page: not ready to close');
  fx.github.issues.get(30).body = PAGE.replace('- [ ] One', '- [x] One');
  const ready = fx.reconciler().run().findings.find(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30);
  assert.ok(ready, 'every page row ticked: ready to close');
  assert.match(ready.detail, /^PR #60 merged, checks GREEN at /);
  assert.doesNotMatch(ready.detail, /unchecked DONE WHEN/);
});

test('CLOSED_ROWS_UNTICKED reads a closed task with rows by its rows, not its page\'s checkboxes', () => {
  const fx = fixture();
  fx.setRows();
  fx.pass();
  Object.assign(fx.github.issues.get(30), { state: 'closed', state_reason: 'completed', closed_at: '2026-12-02T02:00:00Z' });
  const found = fx.reconciler().run().findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === 30);
  assert.ok(found);
  assert.match(found.detail, /rows 1, 2, 3 not done, dropped or moved/);
});

test('a holder order sets rows with its rows write, through the same command and its checks', () => {
  const fx = fixture();
  const make = ops => ({ schema: order.SCHEMA, order_id: 'order-rows', parent_issue: 421, holder_session: controller.session, epoch: fx.store.read('parent', 421).doc.fence.epoch,
    expires_at: new Date(fx.github.clock + 3600000).toISOString(), record: 'INT-TK421-1', ops });
  assert.throws(() => order.validateOrder({ ...make([{ command: 'rows', issue: 30, rows: [], record: String(fx.record) }]), expires_at: new Date(Date.now() + 3600000).toISOString() }), /rows as a JSON object/);
  const file = path.join(tmp(), 'order.json');
  fs.writeFileSync(file, JSON.stringify(make([{ command: 'rows', issue: 30, rows: { items: ITEMS }, record: String(fx.record) }])));
  fx.output = '';
  cli.main(['run-order', '--order', file, '--session', controller.session, '--json'], { ...fx.deps(), orderClock: () => fx.github.clock });
  assert.deepEqual(fx.child().private.rows?.items.map(item => item.id), [1, 2, 3], fx.output);
});
