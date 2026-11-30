'use strict';

// Rows set and drawn (#1599 slice 7b, the #1540 plan 5.2 to 5.4, matrix R1 to R5 and R31 to R34). The
// controller sets a task's rows once its scope is confirmed (programme.cjs rows); the sweep then draws
// them as a table under DONE WHEN (the ROWS block) and takes the hand-written list they replace off the
// page, but only while that list is exactly the one they were set from. Ticks come from GitHub facts in
// the next slice; here every row reads not started.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const layout = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs'));
const rows = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-rows.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { prText } = require('./support/personal-data-fixtures.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rows-set-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const PAGE = [
  '# TASK', '', '## WHY', '', '### PROBLEM', '', 'Rows drift from the work.', '', '### FIX', '', 'Rows from facts.', '', '### IF WE SKIP', '', 'Ticks lie.', '',
  '## DONE WHEN', '', '- [ ] The command sets the rows', '- [x] The page draws them', '  as a table', '', 'Nearest child: #1540, the page work.', '',
  '**Not in scope:** freezing pages.', '',
].join('\n');
const ITEMS = [
  { id: 1, slice: 'S7b', text: 'The command sets the rows' },
  { id: 2, slice: 'S7b', text: 'The page draws them as a table', waits: ['S7c'] },
  { id: 3, slice: 'S7c', text: 'Ticks come from GitHub facts', waits: ['#1540'] },
  { id: 4, slice: 'You', text: 'The owner reads the table on a phone' },
];

function fixture(body = PAGE) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(30, { parent: 421, body });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  store.write('child', 30, { ...state.newChild({ repository, outcome: catalogue[0] }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store };
  fx.child = () => store.read('child', 30).doc;
  fx.page = () => github.issues.get(30).body;
  const dir = tmp();
  fx.file = value => { const at = path.join(dir, `rows-${Math.random().toString(16).slice(2)}.json`); fs.writeFileSync(at, JSON.stringify(value)); return at; };
  fx.run = (argv, { writer = true, session = controller.session } = {}) => {
    let output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: tmp(), environment: {}, now: () => new Date(github.clock).toISOString(), stdout: { write: text => { output += text; } }, stderr: { write: () => {} } };
    try {
      cli.main([...argv, ...(writer ? ['--session', session, '--controller'] : []), '--json'], deps);
      return { result: JSON.parse(output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  };
  fx.command = (record, items = ITEMS, extra = {}) => fx.run(['rows', '--issue', '30', '--file', fx.file({ items }), '--record', String(record), ...(extra.dryRun ? ['--dry-run'] : [])], extra);
  // Until the row ticks land the command refuses a real write (ROWS_NOT_YET), so rows are set here by
  // its dry run, which checks everything, and the same state.setRows step on the value it would write.
  fx.set = (record, items = ITEMS, extra = {}) => {
    const dry = fx.command(record, items, { ...extra, dryRun: true, writer: false });
    if (dry.error || extra.dryRun) return dry;
    store.mutate('child', 30, { writer: controller, parentDoc: store.read('parent', 421).doc, change: current => state.setRows(current, dry.result.would_write) });
    return { result: dry.result, error: null };
  };
  fx.confirm = () => github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: the owner confirmed the scope.' });
  fx.record = (text = 'Rows set from the confirmed scope.') => github.addComment(30, { body: `Task 30 rows\n---\nINT-TK421-${github.clock % 100000}: ${text}` });
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  return fx;
}

test('R1: a task with no rows set keeps its hand-written list and gets no table', () => {
  const fx = fixture();
  fx.pass();
  assert.match(fx.page(), /- \[ \] The command sets the rows/);
  assert.doesNotMatch(fx.page(), /BEGIN ROWS|\| Row \| What \| PRs \|/);
});

test('red-first R2: rows without a SCOPE-CONFIRMED record are refused and nothing is written', () => {
  const fx = fixture();
  const record = fx.record();
  const before = JSON.stringify(fx.child());
  assert.equal(fx.set(record).error?.code, 'SCOPE_UNCONFIRMED');
  assert.equal(JSON.stringify(fx.child()), before);
});

test('R3: a session that does not hold the parent is refused by the fence', () => {
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  const result = fx.command(record, ITEMS, { session: 'someone-else' });
  assert.ok(result.error && result.error.code !== 'ROWS_NOT_YET', 'refused by the fence first');
  assert.equal(fx.child().private?.rows, undefined);
  assert.equal(fx.run(['rows', '--issue', '30', '--file', fx.file({ items: ITEMS }), '--record', String(record)], { writer: false }).error?.code, 'USAGE', 'a write without --controller is refused before it reads');
});

test('R4: rows set after the scope is confirmed draw as a table under DONE WHEN, all not started, and the list they replace leaves the page; every other word stays', () => {
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  const dry = fx.set(record, ITEMS, { dryRun: true, writer: false });
  assert.equal(dry.error, null, dry.error?.message);
  assert.deepEqual([dry.result.mode, dry.result.rows, dry.result.replaces.length], ['dry-run', 4, 2]);
  assert.equal(fx.child().private?.rows, undefined, 'the dry run writes nothing');
  const set = fx.set(record);
  assert.equal(set.error, null, set.error?.message);
  const saved = fx.child().private.rows;
  assert.equal(saved.record, String(record));
  assert.equal(saved.taken, rows().doneWhenList('- [ ] The command sets the rows\n- [x] The page draws them\n  as a table\n').digest);
  fx.pass();
  const page = fx.page();
  assert.doesNotMatch(page, /- \[[ x]\] The (?:command|page)/, 'the replaced list left the page');
  assert.match(page, /## DONE WHEN\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 [^\n]+ -->\n\| Row \| What \| PRs \|/);
  assert.match(page, /^\| \u2B1C 1 \| \*\*S7b\*\* The command sets the rows \|  \|$/m);
  assert.match(page, /^\| \u2B1C 3 \| \*\*S7c\*\* Ticks come from GitHub facts \u00B7 waits for #1540 \|  \|$/m);
  assert.match(page, new RegExp(`^0 of 4 \u00B7 \\[rows set\\]\\(https://github\\.com/acme/app/issues/30#issuecomment-${record}\\)$`, 'm'));
  for (const kept of ['Rows drift from the work.', 'Nearest child: #1540, the page work.', '**Not in scope:** freezing pages.']) assert.ok(page.includes(kept), kept);
  const order = ['## DONE WHEN', 'BEGIN ROWS', 'Nearest child:', '**Not in scope:**', '# PR GRAPH'].map(text => page.indexOf(text));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'heading, rows, the words under DONE WHEN, then Not in scope, then the other blocks');
  assert.ok(layout.inOrder(page), 'the drawn page is in the fixed order');
  const again = fx.pass();
  assert.deepEqual(again.effects.filter(effect => effect.target?.issue === 30).map(effect => `${effect.kind} ${JSON.stringify(effect.fields || effect.text || '')}`), [], 'a second pass changes nothing');
  assert.deepEqual(again.findings.filter(entry => entry.issue === 30 && /STALE|HELD|DONE_WHEN_ROWS_MISSING|PAGE_SHAPE|OWNER_OK_CLOSE/.test(entry.code)), [],
    'the rows stand for the DONE WHEN checkboxes: no missing-rows or shape finding, and no close offer read from an empty checkbox list');
  assert.deepEqual(require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-task-shape.cjs')).shapeProblems(page), [], 'the ROWS block is the page\'s DONE WHEN rows');
  assert.deepEqual(fx.child().private.done_when, { ticked: 0, total: 4 }, 'the progress count is the rows\'');
});

test('red-first: until the sweep ticks rows from facts a real rows write is refused and nothing is written; the dry run shows what it would write', () => {
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  const before = JSON.stringify(fx.child());
  const refused = fx.command(record);
  assert.equal(refused.error?.code, 'ROWS_NOT_YET', refused.error?.message);
  assert.match(refused.error.message, /would read 0 of 4 done/);
  assert.equal(JSON.stringify(fx.child()), before, 'no rows, so a started task keeps its ticked count and its place on the board');
  assert.equal(fx.command(record, [{ id: 1, slice: 'S1', text: 'a <!-- hidden --> note' }]).error?.code, 'ROWS_REFUSED', 'unsound rows are still named as such');
  const dry = fx.command(record, ITEMS, { dryRun: true, writer: false });
  assert.deepEqual([dry.result.would_write.record, dry.result.would_write.items], [String(record), ITEMS]);
});

test('row text with personal data or an attribution line is refused, as a filed task is', () => {
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  // Shapes built at runtime (support/personal-data-fixtures.cjs), so this source stays clean under the guard.
  for (const text of [`notes in ${['', 'mnt', 'c', 'Users', 'jtan', 'repo'].join('/')}`, `see ${prText.sessionLink()}`, prText.footer('with')]) {
    const result = fx.set(record, [{ id: 1, slice: 'S1', text }]);
    assert.equal(result.error?.code, 'ROWS_REFUSED', text);
    assert.match(result.error.message, /row 1: text holds personal data or an attribution line/);
  }
  assert.equal(fx.child().private?.rows, undefined);
});

test('R5: a list edited after the rows were set holds the page with PAGE_LAYOUT_HELD and keeps every word', () => {
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  assert.equal(fx.set(record).error, null);
  fx.github.issues.get(30).body = PAGE.replace('- [ ] The command sets the rows', '- [ ] The command sets the rows, and a new word');
  const report = fx.pass();
  assert.ok(report.findings.some(entry => entry.code === 'PAGE_LAYOUT_HELD' && entry.issue === 30 && /DONE WHEN list changed after the rows were set/.test(entry.detail)), JSON.stringify(report.findings));
  assert.match(fx.page(), /and a new word/);
  assert.doesNotMatch(fx.page(), /BEGIN ROWS/, 'a held page gets no ROWS block');
});

test('R32 and R33: a later set needs a newer record and keeps every id; a row is added under its own id', () => {
  const fx = fixture();
  fx.confirm();
  const first = fx.record();
  assert.equal(fx.set(first).error, null);
  assert.match(fx.set(first, [...ITEMS, { id: 5, slice: 'S8', text: 'Frozen pages' }]).error?.message || '', /needs a record newer/);
  const second = fx.record('Row 5 added.');
  assert.match(fx.set(second, ITEMS.slice(1)).error?.message || '', /row ids are permanent: 1 is gone/);
  assert.equal(fx.set(second, [...ITEMS, { id: 5, slice: 'S8', text: 'Frozen pages' }]).error, null);
  assert.throws(() => state.setRows(fx.child(), { ...fx.child().private.rows, record: 'not-an-id' }), /record must be the id of the record comment/, 'a malformed record is reported, never thrown as a crash');
  assert.deepEqual(fx.child().private.rows.items.map(item => item.id), [1, 2, 3, 4, 5]);
  assert.equal(fx.child().private.rows.taken, rows().doneWhenList('- [ ] The command sets the rows\n- [x] The page draws them\n  as a table\n').digest, 'a later set keeps the digest of the list the first set replaced');
});

test('the record must be a record comment from an account that can write here', () => {
  const fx = fixture();
  fx.confirm();
  const plain = fx.github.addComment(30, { body: 'Looks good to me.' });
  assert.match(fx.set(plain).error?.message || '', /is not a record comment on #30/);
  const outside = fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-900: rows.', association: 'NONE' });
  assert.match(fx.set(outside).error?.message || '', /is not a record comment/);
  const fx2 = fixture();
  fx2.github.addComment(30, { body: 'SCOPE-CONFIRMED\n---\nINT-TK421-100: confirmed.', association: 'CONTRIBUTOR' });
  assert.equal(fx2.set(fx2.record()).error?.code, 'SCOPE_UNCONFIRMED', 'a confirmation from an account that cannot write here does not count');
});

test('R34: update --patch cannot touch private.rows', () => {
  const doc = state.newChild({ repository: 'acme/app', outcome: { issue: 30, class: 'COMMITTED' } });
  assert.throws(() => state.applyPatch('child', doc, { private: { rows: null } }), /private\.rows cannot be patched/);
  assert.throws(() => state.applyPatch('child', doc, { private: { rows: { record: '1', set_at: '2026-12-01T00:00:00Z', taken: null, items: ITEMS } } }), /private\.rows cannot be patched/);
});

test('rows that are not sound are refused before anything is written, each with its reason', () => {
  const problems = items => rows().rowsProblems({ record: '5', set_at: '2026-12-01T00:00:00Z', taken: null, items }, { secret: text => /ghp_[A-Za-z0-9]{20}/.test(text) });
  assert.deepEqual(problems(ITEMS), []);
  const cases = [
    [[{ id: 1, slice: 'S1', text: 'a <!-- hidden --> note' }], /holds a hidden comment/],
    [[{ id: 1, slice: 'S1', text: 'see C:\\Users\\me\\notes' }], /holds a device path/],
    [[{ id: 1, slice: 'S1', text: 'from session_abc123' }], /holds a session id/],
    [[{ id: 1, slice: 'S1', text: `token ghp_${'a'.repeat(24)}` }], /looks like a secret/],
    [[{ id: 1, slice: 'S1', text: 'two\nlines' }], /one line/],
    [[{ id: 1, slice: 'S1', text: 'x'.repeat(301) }], /one line of 1 to 300/],
    [[{ id: 1, slice: 'S1', text: 'a' }, { id: 1, slice: 'S2', text: 'b' }], /different/],
    [[{ id: 1, slice: 'S1', text: 'a', waits: ['S9'] }], /waits must list/],
    [[{ id: 100, slice: 'S1', text: 'a' }], /id must be a whole number from 1 to 99/],
    [[{ id: 1, slice: '**bold**', text: 'a' }], /slice must be/],
    [[{ id: 1, slice: 'S1', text: 'a', done: true }], /fields it does not know: done/],
    [[], /1 to 30 rows/],
  ];
  for (const [items, pattern] of cases) assert.match(problems(items).join('\n'), pattern, JSON.stringify(items));
  const fx = fixture();
  fx.confirm();
  const record = fx.record();
  assert.equal(fx.set(record, [{ id: 1, slice: 'S1', text: 'a <!-- hidden --> note' }]).error?.code, 'ROWS_REFUSED');
  assert.equal(fx.child().private?.rows, undefined);
});

test('the layout keeps the ROWS block under DONE WHEN, lays out to the same bytes twice, and holds a ROWS block placed anywhere else', () => {
  const rowsBody = rows().rowsTableBody({ record: '7', items: ITEMS.slice(0, 2) });
  const generated = [['ROWS', rowsBody]];
  const taken = rows().doneWhenList('- [ ] The command sets the rows\n- [x] The page draws them\n  as a table\n').digest;
  const laid = layout.layoutTaskPage(PAGE, generated, '3.9.0', { rowsTaken: taken });
  assert.equal(layout.layoutTaskPage(laid.body, generated, '3.9.0', { rowsTaken: taken }).body, laid.body, 'byte-stable');
  assert.match(laid.body, /## DONE WHEN\n\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS/);
  const block = state.renderBlock(rowsBody, '3.9.0', 'ROWS');
  assert.throws(() => layout.layoutTaskPage(`${PAGE}\n## Notes\n\n${block}\n`, generated, '3.9.0', { rowsTaken: taken }), /the ROWS block is not under the DONE WHEN heading/);
  assert.throws(() => layout.layoutTaskPage(PAGE, generated, '3.9.0', { rowsTaken: null }), /DONE WHEN list changed after the rows were set/, 'a list where none was taken holds the page');
  const plain = layout.layoutTaskPage(PAGE.replace(/- \[ \][^\n]*\n- \[x\][^\n]*\n {2}as a table\n/, ''), generated, '3.9.0', { rowsTaken: null });
  assert.match(plain.body, /BEGIN ROWS[\s\S]*Nearest child:/, 'a DONE WHEN with no list takes the rows above its words');
});

test('the table escapes pipes, strikes a dropped row through and names a moved row\'s new task', () => {
  const body = rows().rowsTableBody({ record: '7', plan: { url: 'https://github.com/acme/store/blob/main/plan.md', tier: 'RISKY' },
    items: [{ id: 1, slice: 'S1', text: 'a | b' }, { id: 5, slice: 'S5', text: 'ends in a backslash \\| b' },{ id: 2, slice: 'S2', text: 'gone' }, { id: 3, slice: 'S3', text: 'elsewhere' }, { id: 4, slice: 'S4', text: 'done' }] },
  { states: new Map([[2, { state: 'dropped' }], [3, { state: 'moved', to: 1256 }], [4, { state: 'done' }]]), repository: 'acme/app', task: 30 });
  assert.match(body, /^\| \u2B1C 1 \| \*\*S1\*\* a \\\| b \|  \|$/m);
  assert.match(body, /^\| \u2B1C 2 \| ~~\*\*S2\*\* gone~~ \|  \|$/m);
  assert.ok(body.includes('| \u2B1C 5 | **S5** ends in a backslash \\\\\\| b |  |'), 'a backslash before a pipe is escaped too, so the pipe stays escaped');
  assert.match(body, /^\| \u27A1\uFE0F 3 \| \*\*S3\*\* elsewhere \u00B7 moved to #1256 \|  \|$/m);
  assert.match(body, /^1 of 3 \u00B7 \[plan\]\(https:\/\/github\.com\/acme\/store\/blob\/main\/plan\.md\) \u00B7 RISKY \u00B7 \[rows set\]/m, 'dropped and moved rows are not counted');
});
