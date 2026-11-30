'use strict';

// Rows rebuilt from the page (#1599 slice 11; the #1540 plan R35, R36, F19 and invariant I6). A task
// whose state lost its rows (a lost or emptied store) keeps the rows its page shows: the sweep leaves
// the page as it is and raises ROWS_LOST, and `rows --rebuild` sets them back from the ROWS block, or
// from the table of a frozen page reopened, with the record its count line links. The next pass then
// ticks every row from GitHub again and draws the same table. Driven through the real command and pass
// on the in-memory GitHub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const freeze = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freeze.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rows-rebuild-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const sha = n => n.toString(16).padStart(40, 'a');
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n- [ ] Two\n\nNearest child: none, a new area.\n';
const ITEMS = [
  { id: 1, slice: 'S1', text: 'The command sets the rows' },
  { id: 2, slice: 'S2', text: 'The page draws them | with a pipe', waits: ['S1'] },
  { id: 3, slice: 'You', text: 'The owner reads the table' },
];
const PLAN = { url: 'https://github.com/acme/app/blob/main/PLAN.md', tier: 'RISKY' };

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
  fx.page = () => github.issues.get(30).body;
  fx.run = argv => {
    let output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } };
    try { cli.main([...argv, '--json'], deps); return JSON.parse(output.split(/\n(?=\{)/).at(-1)); } catch (error) { return { error }; }
  };
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.rebuild = (extra = ['--session', controller.session, '--controller']) => fx.run(['rows', '--issue', '30', '--rebuild', ...extra]);
  // The task's state document is lost (an emptied store); the parent document stays.
  fx.lose = () => {
    for (const [key, entry] of [...github.files.entries()].filter(([key]) => /\/issue-30\.json$/.test(key))) {
      const response = github.request('DELETE', `repos/acme/state-store/contents/${key}`, { sha: entry.sha, message: 'lose the task state', branch: 'main' });
      assert.equal(response.status, 200, 'the state document is deleted');
    }
    assert.equal(store.read('child', 30).doc, null, 'the store has no state document for the task');
  };
  // Rows set as the controller sets them, then row 2 delivered by a merged PR with a PASS listing it.
  github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: the owner confirmed the scope.' });
  fx.record = github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-101: rows set.' });
  const file = path.join(tmp(), 'rows.json');
  fs.writeFileSync(file, JSON.stringify({ items: ITEMS, plan: PLAN }));
  fx.run(['rows', '--issue', '30', '--file', file, '--record', String(fx.record), '--session', controller.session, '--controller']);
  github.addPr(50, { head: sha(50), merged: true, state: 'MERGED', mergedAt: '2026-12-02T01:00:00Z', body: 'Refs #30\n\nRows: 2' });
  github.addComment(50, { association: 'OWNER', body: `Toolkit-G2: PASS ${sha(50)} tier=RISKY\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/REVIEWER\nRows: 2` });
  fx.pass();
  return fx;
}

test('the page reader gives back the rows, the record and the plan a drawn ROWS block shows', () => {
  const fx = fixture();
  const shown = freeze.rowsFromPage(fx.page(), 30);
  assert.deepEqual(shown, { items: [ITEMS[0], { ...ITEMS[1], prs: [50] }, ITEMS[2]], record: String(fx.record), plan: PLAN });
  assert.match(freeze.rowsFromPage(fx.page(), 31).refused, /does not name the record that set the rows on #31/, 'another task\'s table is not this one\'s');
  assert.match(freeze.rowsFromPage(PAGE, 30).refused, /shows no rows/);
});

test('red-first R35: with the state lost the page keeps its rows (ROWS_LOST), and rebuild sets them back to the same table', () => {
  const fx = fixture();
  const drawn = fx.page();
  assert.match(drawn, /^\| ✅ 2 \|/m, 'row 2 is done before the store is lost');
  fx.lose();
  const held = fx.pass();
  assert.equal(fx.page(), drawn, 'a pass never draws rows away that the state does not hold');
  assert.deepEqual(held.findings.filter(entry => entry.issue === 30 && entry.code === 'ROWS_LOST').length, 1);
  assert.equal(fx.child()?.private?.rows, undefined, 'the pass made a new state document without rows');
  const dry = fx.rebuild(['--dry-run']);
  assert.equal(dry.error, undefined, dry.error?.message);
  assert.equal(dry.rebuilt, true);
  assert.equal(dry.would_write.record, String(fx.record));
  assert.equal(fx.child()?.private?.rows, undefined, 'a dry run writes nothing');
  const done = fx.rebuild();
  assert.equal(done.error, undefined, done.error?.message);
  const rows = fx.child().private.rows;
  assert.deepEqual([rows.record, rows.taken, rows.plan, rows.items.map(item => item.id)], [String(fx.record), null, PLAN, [1, 2, 3]]);
  const settled = fx.pass();
  const table = body => state.findStateBlock(body, 'ROWS').block.body;
  assert.equal(table(fx.page()), table(drawn), 'the next pass draws the same table bytes, row 2 ticked from GitHub again');
  assert.deepEqual(fx.child().private.done_when, { ticked: 1, total: 3 });
  assert.equal(settled.findings.some(entry => entry.issue === 30 && entry.code === 'ROWS_LOST'), false, 'the finding resolves');
});

test('R36: a ROWS block edited by hand is not rebuilt, and the page is still left as it is', () => {
  const fx = fixture();
  fx.github.issues.get(30).body = fx.page().replace('| ✅ 2 |', '| ⬜ 2 |');
  const edited = fx.page();
  fx.lose();
  fx.pass();
  assert.equal(fx.page(), edited);
  const refused = fx.rebuild();
  assert.equal(refused.error?.code, 'ROWS_REFUSED');
  assert.match(refused.error.message, /edited by hand/);
  assert.equal(fx.child()?.private?.rows, undefined);
});

test('rebuild refuses when rows are set, and the record it names must still be a writer\'s record', () => {
  const fx = fixture();
  assert.match(fx.rebuild().error?.message || '', /has its rows set: there is nothing to rebuild/);
  fx.lose();
  fx.pass();
  fx.github.comments.get(fx.record).association = 'NONE';
  assert.match(fx.rebuild().error?.message || '', /is not a record comment on #30/);
});

test('red-first F19: a frozen page reopened with an empty store keeps its table until rebuilt, then thaws with the same rows and ticks', () => {
  const fx = fixture();
  const drawn = fx.page();
  // Frozen as the freeze writes it (renderFrozen), then reopened.
  const frozen = freeze.renderFrozen({ task: 30, chain: [421, 30], page: drawn, record: { prs: [{ number: 50, state: 'MERGED', merge_sha: sha(50), verdict: null }], story: 'It shipped.' } }).body;
  assert.ok(frozen && freeze.markOf(frozen)?.intact);
  fx.github.issues.get(30).body = frozen;
  fx.lose();
  const held = fx.pass();
  assert.equal(fx.page(), frozen, 'the reopened frozen page is not thawed while its rows are only on the page');
  assert.equal(held.findings.filter(entry => entry.issue === 30 && entry.code === 'ROWS_LOST').length, 1);
  assert.ok(fx.child(), 'the open task gets a state document again');
  const done = fx.rebuild();
  assert.equal(done.error, undefined, done.error?.message);
  fx.pass();
  const page = fx.page();
  assert.doesNotMatch(page, /toolkit-frozen|^# RECORD$/m, 'thawed');
  assert.equal(state.findStateBlock(page, 'ROWS').block.body, state.findStateBlock(drawn, 'ROWS').block.body, 'the same rows and ticks (I6)');
  assert.equal(state.taskStarted(fx.child()), true, 'its ticked row keeps it started, never QUEUED');
});

test('S11-L1 red-first: a frozen table counts only under its own intact mark: edited by hand, or marked for another task, rebuilds nothing', () => {
  const above = ['# PATH', '', '#421 > #30', '', '# TASK', '', '## DONE WHEN', '', '| Row | What | PRs |', '|---|---|---|',
    '| ✅ 1 | **S1** The command sets the rows | #50 |', '| ⬜ 2 | **S2** The page draws them |  |',
    '1 of 2 · [rows set](https://github.com/acme/app/issues/30#issuecomment-123)', '', '# RECORD', '', '## CLOSING STORY', '', '> done', ''].join('\n');
  const frozen = `${above}${freeze.markLine(30, above)}\n`;
  assert.deepEqual(freeze.rowsFromPage(frozen, 30).items.map(item => item.id), [1, 2], 'the frozen page as written rebuilds');
  const edited = frozen.replace('The page draws them |  |', 'The page draws them, and anything else |  |\n| ⬜ 3 | **S3** A row nobody set |  |');
  assert.match(freeze.rowsFromPage(edited, 30).refused || '', /edited by hand since the freeze/);
  assert.match(freeze.rowsFromPage(`${above}${freeze.markLine(31, above)}\n`, 30).refused || '', /names #31, not #30/);
  assert.match(freeze.rowsFromPage(above, 30).refused || '', /not a frozen page with its mark/, 'a RECORD part with no mark is not enough');
});
