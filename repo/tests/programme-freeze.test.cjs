'use strict';

// Frozen pages are skipped and thawed (#1599 slice 8, the #1540 plan 5.6, matrix F13 to F20). A
// closed task whose page ends with the frozen mark is never written, read past the lists or reported
// on; a reopened one is laid out from its hand-written text again, its page saved first. These readers
// ship before any page is frozen (the next slice freezes them), so every Toolkit that meets a frozen
// page already leaves it alone. The pages here are written by hand in the frozen shape.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const freeze = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freeze.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freeze-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const ABOVE = ['# PATH', '', '#421 > #30', '', '# TASK', '', '## WHY', '', '### PROBLEM', '', 'Rows drift from the work.', '', '### FIX', '', 'Rows from facts.', '', '### IF WE SKIP', '', 'Ticks lie.', '',
  '## DONE WHEN', '', '| Row | What | PRs |', '|---|---|---|', '| ✅ 1 | **S1** First \\| with a pipe | #50 |', '| ⬜ 2 | **S2** Second · waits for #77, S1 |  |', '',
  '1 of 2 · [rows set](https://github.com/acme/app/issues/30#issuecomment-5)', '', 'Nearest child: none, a new area.', '', '## Notes', '', 'Hand notes kept.', '',
  '# RECORD', '', 'PR #50 merged at aaaaaaa; G2 PASS.', '', '## CLOSING STORY', '', '> It shipped.', ''].join('\n');
const frozenPage = (above = ABOVE) => `${above}${freeze().markLine(30, above)}\n`;

function fixture(body = frozenPage(), { open = false } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMPLETED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(30, { parent: 421, body, state: open ? 'open' : 'closed' });
  if (!open) Object.assign(github.issues.get(30), { state_reason: 'completed', closed_at: '2026-12-01T00:00:00Z' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  store.write('child', 30, { ...state.newChild({ repository, outcome: catalogue[0] }), lifecycle: 'DONE' }, { sha: null, previous: null });
  const fx = { github, store };
  fx.child = () => store.read('child', 30).doc;
  fx.page = () => github.issues.get(30).body;
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.writesTo30 = () => github.calls.filter(call => call.method === 'PATCH' && /issues\/30$/.test(call.path)).length;
  fx.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
    attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: () => {} }, stderr: { write: () => {} } });
  return fx;
}

test('the mark reads back intact, and a hand edit above it shows', () => {
  const page = frozenPage();
  assert.deepEqual(freeze().markOf(page), { task: 30, sha: freeze().markOf(page).sha, intact: true });
  assert.equal(freeze().markOf(page.replace('Hand notes kept.', 'Hand notes changed.')).intact, false);
  assert.equal(freeze().markOf('# TASK\n\nOpen page.\n'), null);
  assert.equal(freeze().markOf(`${page}\nText after the mark.\n`), null, 'the mark is only the last line');
});

test('red-first F13, F14: a closed frozen page is never written; its state gets its entry once, and nothing about it is reported', () => {
  const fx = fixture();
  const first = fx.pass();
  assert.equal(fx.writesTo30(), 0, 'the page is not written');
  assert.deepEqual(fx.child().private.frozen?.sha, freeze().markOf(fx.page()).sha, 'the state records the mark once');
  assert.deepEqual(first.findings.filter(entry => entry.issue === 30).map(entry => entry.code), [], 'no finding about a frozen task');
  fx.github.addComment(30, { body: 'A late comment.' });
  fx.github.issues.get(30).labels = [{ name: 'late' }];
  const second = fx.pass();
  assert.equal(fx.writesTo30(), 0);
  assert.deepEqual(second.effects.filter(effect => effect.target?.issue === 30), [], 'the second pass plans nothing for it');
});

test('F15 and F16: a hand edit after the freeze, or the mark taken out while the state says frozen, is left alone', () => {
  const edited = fixture();
  edited.pass();
  edited.github.issues.get(30).body = frozenPage().replace('Hand notes kept.', 'Hand notes changed after.');
  edited.pass();
  assert.equal(edited.writesTo30(), 0, 'an edited frozen page is left as it is');
  const unmarked = fixture();
  unmarked.pass();
  unmarked.github.issues.get(30).body = ABOVE;
  unmarked.pass();
  assert.equal(unmarked.writesTo30(), 0, 'the state entry keeps it frozen without its mark');
});

test('F18 and F20: a reopened frozen page is saved, then laid out from its hand-written text with every hand word kept; the state entry then goes', () => {
  const fx = fixture();
  fx.pass();
  assert.ok(fx.child().private.frozen);
  fx.github.issues.get(30).body = frozenPage().replace('Hand notes kept.', 'Hand notes kept, and edited after the freeze.');
  Object.assign(fx.github.issues.get(30), { state: 'open', state_reason: null });
  const before = fx.page();
  fx.pass();
  const page = fx.page();
  assert.ok(fx.github.calls.some(call => call.method === 'PUT' && call.path.includes(`page-copies/issue-30/${state.sha256(before)}`)), 'the frozen page is saved first');
  for (const kept of ['Rows drift from the work.', 'Rows from facts.', 'Ticks lie.', 'Nearest child: none, a new area.', 'Hand notes kept, and edited after the freeze.']) assert.ok(page.includes(kept), kept);
  assert.doesNotMatch(page, /^# RECORD$|toolkit-frozen|^\| Row \| What \| PRs \|$/m, 'the RECORD part, the mark and the plain table are gone');
  assert.match(page, /BEGIN NAV[\s\S]*# TASK[\s\S]*BEGIN STATE/, 'laid out as an open page');
  fx.pass();
  assert.equal(fx.child().private.frozen, undefined, 'the state entry goes once the page shows no frozen part');
});

test('a reopened page whose mark was taken out by hand is still thawed while the state says it was frozen', () => {
  const fx = fixture();
  fx.pass();
  Object.assign(fx.github.issues.get(30), { state: 'open', state_reason: null, body: ABOVE });
  fx.pass();
  assert.doesNotMatch(fx.page(), /^# RECORD$/m);
  assert.ok(fx.page().includes('Hand notes kept.'));
});

test('the rows read back from the frozen table, pipes and waits included', () => {
  assert.deepEqual(freeze().rowsFromTable(frozenPage()), [
    { id: 1, slice: 'S1', text: 'First | with a pipe', prs: [50] },
    { id: 2, slice: 'S2', text: 'Second', waits: ['#77', 'S1'] },
  ]);
  assert.equal(freeze().rowsFromTable('# TASK\n\nNo table.\n'), null);
});

test('rows are not set on a closed frozen task, and update --patch cannot touch private.frozen', () => {
  const fx = fixture();
  fx.github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: confirmed.' });
  const record = fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-101: rows.' });
  const file = path.join(tmp(), 'rows.json');
  fs.writeFileSync(file, JSON.stringify({ items: [{ id: 1, slice: 'S1', text: 'First' }] }));
  assert.throws(() => cli.main(['rows', '--issue', '30', '--file', file, '--record', String(record), '--session', controller.session, '--controller', '--json'], fx.deps()), /page is frozen/);
  assert.throws(() => state.applyPatch('child', fx.child(), { private: { frozen: null } }), /private\.frozen cannot be patched/);
});

test('R2-L7: a mark that names another task, or whose text above was changed, freezes nothing on a page never frozen', () => {
  const foreign = fixture(`${ABOVE}${freeze().markLine(31, ABOVE)}\n`);
  foreign.pass();
  assert.equal(foreign.child().private?.frozen, undefined, 'a copied mark from #31 is not this task\'s');
  assert.ok(foreign.writesTo30() > 0, 'the page is read and drawn as any closed task');
  const edited = fixture(frozenPage().replace('Hand notes kept.', 'Hand notes changed before any pass.'));
  edited.pass();
  assert.equal(edited.child().private?.frozen, undefined, 'an edited mark is not recorded as a freeze');
});
