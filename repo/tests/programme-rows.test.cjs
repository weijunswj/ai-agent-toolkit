'use strict';

// The `Rows:` line (INT-TK421-1427, the #1540 plan 5.1): a PR names the DONE WHEN rows it settles; a PR
// that merges naming a task with no such line raises ROWS_UNTICKED on the pass that sees the merge,
// until a record comment on the task settles it. The reader is default-deny. Driven through the real
// reconcile pass on the in-memory GitHub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const SHA = 'a'.repeat(40);
// A reviewer's route line, for the G2 verdicts below.
const ROUTE = 'Route: host-verified opus-5.5/high pin=owner-claude/REVIEW';
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-02T00:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const rows = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-rows.cjs'));
const PAGE = '# TASK\n\n## DONE WHEN\n\n- [x] Row one\n- [ ] Row two\n';

// Task #2 (started) with merged PRs: `prs` is [{ number, body, mergedAt }].
function fixture(prs, { page = PAGE } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = [{ issue: 2, class: 'COMMITTED', parent: 1, order: 1 }];
  github.addIssue(1);
  github.addIssue(2, { parent: 1, body: page, createdAt: '2026-11-20T00:00:00Z' });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  const doc = state.newChild({ repository: binding.repository, outcome: outcomes[0] });
  doc.lifecycle = 'ACTIVE';
  store.write('child', 2, doc, { sha: null, previous: null });
  for (const pr of prs) github.addPr(pr.number, { head: SHA, body: pr.body, merged: true, mergedAt: pr.mergedAt || new Date(epoch - HOUR).toISOString() });
  const reconciler = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock });
  const pass = () => reconciler().run({ apply: true });
  const open = () => state.openFindings(store.read('parent', 1).doc.attention || []).filter(entry => entry.code === 'ROWS_UNTICKED').map(entry => entry.issue);
  return { github, binding, store, pass, reconciler, open, clock, time: ms => { now = ms; } };
}

test('red-first: a merged PR that names the task with no rows line raises ROWS_UNTICKED on the pass that sees the merge, though a row is ticked', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }]);
  const report = f.pass();
  assert.deepEqual(f.open(), [2]);
  assert.match(report.findings.find(entry => entry.code === 'ROWS_UNTICKED').detail, /^merged PR #22 names this task with no rows line$/);
  assert.equal(state.FINDING_CODES.ROWS_UNTICKED.queue, true, 'a work-queue finding, raised at once');
});

// A whole claim on a row the page still shows unticked raises it too (#1808 S2: programme-row-findings.test.cjs).
test('a rows line whose rows are ticked or only part done, Rows: none, or a PR merged before the line was asked for raises nothing', () => {
  for (const prs of [[{ number: 22, body: 'Rows: 1\nRefs #2' }], [{ number: 22, body: 'Rows: none\nCloses #2' }],
    [{ number: 22, body: 'Refs #2', mergedAt: '2026-11-29T00:00:00Z' }], [{ number: 22, body: 'Rows #2: 1 (part)\nRows #9: none\nRefs #2, #9' }]]) {
    const f = fixture(prs);
    f.pass();
    assert.deepEqual(f.open(), [], JSON.stringify(prs));
  }
});

test('a record comment that names the PR and says which rows it settled resolves the finding on the next pass', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }, { number: 23, body: 'Refs #2' }]);
  f.pass();
  assert.deepEqual(f.open(), [2]);
  f.github.addComment(2, { body: 'TEST-50 GATE-RECORD: PR #22 settled no row\n\nRows #2: none\n', createdAt: new Date(epoch + HOUR).toISOString() });
  f.time(epoch + 2 * HOUR);
  const report = f.pass();
  assert.match(report.findings.find(entry => entry.code === 'ROWS_UNTICKED').detail, /^merged PR #23 names/, 'only the unsettled PR is left');
  f.github.addComment(2, { body: 'TEST-51 GATE-RECORD: PR #23 finished row two\n\nRows: 2\n', createdAt: new Date(epoch + 3 * HOUR).toISOString() });
  f.time(epoch + 4 * HOUR);
  // The record stands in for PR #23's rows line, so row two, which it settled whole, is still to tick.
  assert.equal(f.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED').detail, 'merged PR #23 settled row 2 still unticked on the page');
  f.github.issues.get(2).body = PAGE.replace('- [ ] Row two', '- [x] Row two');
  f.time(epoch + 5 * HOUR);
  f.pass();
  assert.deepEqual(f.open(), []);
});

test('a comment without a record ID, or one that names another PR, settles nothing', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }]);
  f.github.addComment(2, { body: 'PR #22 settled nothing.\n\nRows #2: none\n', createdAt: new Date(epoch + HOUR).toISOString() });
  f.github.addComment(2, { body: 'TEST-52 GATE-RECORD: PR #221 settled nothing\n\nRows #2: none\n', createdAt: new Date(epoch + HOUR).toISOString() });
  f.time(epoch + 2 * HOUR);
  f.pass();
  assert.deepEqual(f.open(), [2]);
});

test('red-first: a record from an account that cannot write here settles nothing; one from a collaborator does', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }]);
  f.pass();
  f.github.addComment(2, { body: 'TEST-9999 GATE-RECORD: PR #22 settled no row' + String.fromCharCode(10).repeat(2) + 'Rows #2: none', createdAt: new Date(epoch + HOUR).toISOString(), login: 'drive-by', association: 'NONE' });
  f.time(epoch + 2 * HOUR); f.pass();
  assert.deepEqual(f.open(), [2], 'the repository can be public: any account can post a record-shaped comment');
  f.github.addComment(2, { body: 'TEST-53 GATE-RECORD: PR #22 settled no row' + String.fromCharCode(10).repeat(2) + 'Rows #2: none', createdAt: new Date(epoch + 3 * HOUR).toISOString(), login: 'helper', association: 'COLLABORATOR' });
  f.time(epoch + 4 * HOUR); f.pass();
  assert.deepEqual(f.open(), []);
});

test('red-first: every closing word GitHub reads, and this repository\u2019s owner/repo#n, name the task; another repository\u2019s does not', () => {
  const { namedTasks } = rows();
  const words = ['close', 'closes', 'closed', 'Close:', 'fix', 'fixes', 'fixed', 'resolve', 'resolves', 'resolved', 'Refs', 'Completes'];
  for (const word of words) assert.deepEqual(namedTasks(word + ' #2'), [2], word);
  assert.deepEqual(namedTasks('Fixed example.test/app#2 and #3', { repository: 'Example.test/App' }), [2, 3]);
  assert.deepEqual(namedTasks('Fixes other.test/app#2, #3', { repository: 'example.test/app' }), [3], 'another repository\u2019s issue 2 is not task 2');
  assert.deepEqual(namedTasks('Fixes example.test/app#2'), [], 'with no repository given, no prefixed reference counts');
  assert.deepEqual(namedTasks('prefixed #2, unfixed #3, closest #4'), []);
  for (const body of ['Fixed #2', 'Resolved example.test/app#2']) {
    const f = fixture([{ number: 22, body }]);
    f.pass();
    assert.deepEqual(f.open(), [2], body);
  }
  const other = fixture([{ number: 22, body: 'Fixes other.test/app#2' }]);
  other.pass();
  assert.deepEqual(other.open(), []);
});

test('a second plan on the same Reconciler reads a saved PR body again', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }]);
  const reconciler = f.reconciler();
  reconciler.run({ apply: true });
  assert.deepEqual(f.open(), [2]);
  reconciler.prBodies.set(22, 'Rows: 2' + String.fromCharCode(10) + 'Refs #2');
  assert.equal(reconciler.plan().findings.filter(entry => entry.code === 'ROWS_UNTICKED').length, 1, 'the body the first plan kept is not reused');
});

test('status --turn-end lists an open ROWS_UNTICKED until it is answered', () => {
  const f = fixture([{ number: 22, body: 'Refs #2' }]);
  f.pass();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rows-turn-end-')); temps.push(dir);
  let out = '';
  const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), environment: {}, now: f.clock, stdout: { write: text => { out += text; } } };
  assert.equal(cli.main(['status', '--turn-end'], deps), 0);
  assert.match(out, /^Open findings to answer: ROWS_UNTICKED #2$/m);
});

test('the reader: every form it takes, record-only kinds only on records, and nothing else', () => {
  const { parseRowsLine } = rows();
  assert.deepEqual(parseRowsLine('Rows: 5, 6 (part), 7 (undo)'), { task: null, none: false, items: [{ id: 5, kind: 'done' }, { id: 6, kind: 'part' }, { id: 7, kind: 'undo' }] });
  assert.deepEqual(parseRowsLine('Rows #1599: none'), { task: 1599, none: true, items: [] });
  assert.deepEqual(parseRowsLine('Rows #1599: 7 (moved #1256), 8 (dropped)', { record: true }), { task: 1599, none: false, items: [{ id: 7, kind: 'moved', to: 1256 }, { id: 8, kind: 'dropped' }] });
  for (const line of ['Rows: 7 (moved #1256)', 'Rows: 8 (dropped)']) assert.equal(parseRowsLine(line), null, `${line} only in a record`);
  const near = ['rows: 5', 'Rows 5', 'Rows:5', 'Rows: 05', 'Rows: 0', 'Rows: 10000', 'Rows: 0101', 'Rows: 5,6', 'Rows: 5, 5', 'Rows: 5 (Part)', 'Rows: none, 5', 'Rows: ', 'Rows #0: 5', 'Rows # 5: 1',
    'Rows: five', 'Rows: 5.', `Rows: 5${String.fromCodePoint(0x200b)}`, `Rows: ${String.fromCodePoint(0xff15)}`, 'Rows: 5 (moved #0)', 'Rows: 5\nRows: 6', null];
  for (const line of near) assert.equal(parseRowsLine(line, { record: true }), null, JSON.stringify(line));
  hostile.expectDefaultDeny(assert, text => parseRowsLine(text, { record: true }) !== null, hostile.cases(hostile.FAMILIES, ['text']));
  hostile.expectDefaultDeny(assert, text => rows().prClaims(`${text}\nRefs #2`, { parent: 1 }).claims.size > 0,
    hostile.variants('Refs #2\n- Rows: 2').map(variant => ({ ...variant, family: 'line-breaks' })));
});

// PR 2011 G2 L2: a task page past 99 DONE WHEN rows (#1467 has more than 100) needs a Rows line, a record and a
// verdict to name row 100 and later. Red on 3d869fd: the reader took ids 1 to 99, so `Rows: 101` read as a bad
// claim and the merged PR raised ROWS_UNTICKED with its row ticked.
test('PR 2011 G2 L2: Rows lines, records and verdicts name three-digit row ids', () => {
  const { parseRowsLine, newestVerdict, closureRows } = rows();
  assert.deepEqual(parseRowsLine('Rows #1467: 101, 103 (part), 999 (undo)'), { task: 1467, none: false, items: [{ id: 101, kind: 'done' }, { id: 103, kind: 'part' }, { id: 999, kind: 'undo' }] });
  assert.deepEqual(parseRowsLine('Rows: 100 (moved #9)', { record: true }).items, [{ id: 100, kind: 'moved', to: 9 }]);
  const verdict = newestVerdict([{ author_association: 'OWNER', created_at: '2026-12-02T00:00:00Z', body: `Toolkit-G2: PASS ${SHA} tier=RISKY\n${ROUTE}\nRows: 101` }]);
  assert.deepEqual(verdict.rows.items, [{ id: 101, kind: 'done' }]);
  // A page of 101 checkbox rows, the last one open: a closing PR that settles row 101 settles it.
  const page = `# TASK\n\n## DONE WHEN\n\n${Array.from({ length: 101 }, (_, index) => `- [${index < 100 ? 'x' : ' '}] Row ${index + 1}`).join('\n')}\n`;
  assert.deepEqual(closureRows.open(page).ids, [101]);
  assert.deepEqual([...closureRows.settled(['Closes #2\nRows: 101'], 'example.test/app', 2)], [101]);
  // Through the reconcile pass: a merged PR naming ticked row 101 raises nothing.
  const f = fixture([{ number: 22, body: 'Rows: 101\nRefs #2' }], { page: page.replace('- [ ] Row 101', '- [x] Row 101') });
  f.pass();
  assert.deepEqual(f.open(), []);
});

test('a G2 verdict comment with its Rows line on the third line still reads as the verdict, and its carry line too', () => {
  const g2 = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/g2-verdict.cjs'));
  const carry = require(path.join(ROOT, 'repo/scripts/toolkit-review-carry.cjs'));
  const route = ROUTE;
  const comment = body => ({ author_association: 'OWNER', created_at: '2026-12-02T00:00:00Z', body });
  const pass = g2.verdictFor([comment(`Toolkit-G2: PASS ${SHA} tier=RISKY\n${route}\nRows: 5, 6\n---\nevidence/g2/REPORT.md`)], SHA, { carryFloor: carry.carryFloor });
  assert.deepEqual([pass.verdict, pass.tier, pass.route], ['PASS', 'RISKY', route]);
  const fail = g2.verdictFor([comment(`Toolkit-G2: FAIL ${SHA} tier=RISKY\n${route}\nRows: none\nCarry: body-only uat=NOT_REQUIRED\n---\nreport`)], SHA, { carryFloor: carry.carryFloor });
  assert.equal(fail.carry, 'NOT_REQUIRED');
});

// INT-TK421-1755: a row keeps its number, so a claim made before a row above it left the page, or before one was put in
// above it, still lands on the row it meant. Red on 4479dcb: ids were places, so `Rows: 3` then named another row.
const NUMBERED = '# TASK\n\n## DONE WHEN\n<!-- programme-rows last=4 -->\n\n- [x] **1.** Row one\n- [ ] **3.** Row three\n- [ ] **4.** Row four\n';
test('a Rows line names a row by its fixed number in every reader, whatever stands above it', () => {
  const { closureRows } = rows(), openPageRows = closureRows.open;
  assert.deepEqual(openPageRows(NUMBERED), { ids: [3, 4], rows: [{ id: 3, text: 'Row three' }, { id: 4, text: 'Row four' }] });
  assert.deepEqual([...closureRows.settled(['Closes #2\nRows: 3, 1234'], 'example.test/app', 2)], [3, 1234], 'numbers go past 999, since none is given twice');
  const merged = page => { const f = fixture([{ number: 22, body: 'Rows: 3\nRefs #2' }], { page }); return f.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED')?.detail; };
  assert.equal(merged(NUMBERED), 'merged PR #22 settled row 3 still unticked on the page');
  assert.equal(merged(NUMBERED.replace('- [ ] **3.**', '- [x] **3.**')), undefined, 'row 4, now the third on the page, is not the one it settled');
  assert.equal(merged(NUMBERED.replace('- [ ] **3.** Row three\n', '')), undefined, 'a row that left the page is not another row');
  // Put in by hand above the others: it has no number yet, so nothing settles it and no other row moves.
  const hand = NUMBERED.replace('- [x] **1.**', '- [ ] By hand\n- [x] **1.**');
  assert.deepEqual(openPageRows(hand).ids, [null, 3, 4]);
  assert.equal(merged(hand), 'merged PR #22 settled row 3 still unticked on the page');
  // Two rows with one number: which one was meant cannot be told, so the task does not close and the finding says what to do.
  const copied = `${NUMBERED}- [ ] **3.** A copy\n`;
  assert.match(openPageRows(copied).unreadable, /more than one of its DONE WHEN rows has the number 3/);
  assert.match(merged(copied), /^merged PR #22 settled row 3, a number more than one row on the page has/);
  // A page whose rows have no numbers reads by place, as every page did.
  assert.deepEqual(openPageRows(PAGE).ids, [2]);
});

// One pull request may deliver rows of two tasks, whose numbers are the same but mean other rows: its verdict then has
// one line per task. Red on 4479dcb: the first line stood for both.
test('a verdict on a pull request of two tasks agrees to each task\u2019s rows by that task\u2019s own line', () => {
  const { newestVerdict, verdictAgrees } = rows();
  const read = (lines, options) => newestVerdict([{ author_association: 'OWNER', created_at: '2026-12-02T00:00:00Z', body: `Toolkit-G2: PASS ${SHA} tier=RISKY\n${ROUTE}\n${lines}\n---\nreport` }], options);
  const both = task => read('Rows #2: 5\nRows #9: 5 (part), 6', { task, alone: false });
  assert.deepEqual([both(2), both(9)].map(verdict => [5, 6].map(id => verdictAgrees(verdict, id))), [[true, false], [false, true]]);
  assert.equal(both(3).rows, null);
  assert.equal(read('Rows: 5', { task: 2, alone: false }).rows, null, 'a bare line names no task of two');
  assert.deepEqual(read('Rows: 5', { task: 2, alone: true }).rows.items, [{ id: 5, kind: 'done' }]);
  for (const lines of ['Rows #2: 5\nRows #2: 6', 'Rows: 5\nRows #2: 6']) assert.equal(read(lines, { task: 2 }).rows, null, lines);
});

// #1808 row 31 (PR 1964 G2 L2): every state the sweep draws reads back as drawn, whatever marks the row's own text or the
// plan link holds. Red on 8c9365b: a dropped row whose text holds two tildes read open, and a plan link holding a pipe
// made the whole table unreadable, so the task's close waited for good.
test('red-first (#1808 row 31): the page reader reads every drawn row state back, with tildes, pipes and backslashes in the text and the plan link', () => {
  const { closureRows, rowsTableBody } = rows();
  const { rowsFromPage } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freeze.cjs'));
  const texts = ['use the new flag, not ~~old~~', 'about ~5 of them', 'ends in a tilde ~', 'ends in two ~~', '~~struck~~ and more', 'an escaped \\~ and \\~~ one', 'a | b', 'ends in a backslash \\', 'plain'];
  const states = ['done', 'in work', 'not started', 'dropped', 'moved'];
  for (const text of texts) {
    const items = states.map((_, i) => ({ id: i + 1, slice: `S${i + 1}`, text }));
    const drawn = url => `# TASK\n\n## DONE WHEN\n\n${state.renderBlock(rowsTableBody({ record: '9001', items, plan: { url, tier: 'RISKY' } },
      { states: new Map(states.map((name, i) => [i + 1, { state: name, ...(name === 'moved' ? { to: 9 } : {}) }])), repository: 'example.test/app', task: 2 }), '3.340.1', state.ROWS_BLOCK_NAME)}\n`;
    for (const url of ['https://github.com/acme/store/blob/main/plan.md', 'https://github.com/acme/store/blob/main/a|b.md']) {
      const read = closureRows.open(drawn(url));
      assert.deepEqual([read.unreadable, read.ids], [undefined, [2, 3]], `${text} ${url}`);
      const back = rowsFromPage(drawn(url), 2);
      assert.deepEqual([back.refused, back.items?.map(item => item.text), back.plan?.url], [undefined, states.map(() => text), url.replace('|', '%7C')], text);
    }
  }
});

// PR 1935 G2 L6: the ROWS-table branch of the closing check's page reader (programme-rows.cjs
// openPageRows, read alike by the sweep's reopen) is default-deny (gate rules, Input readers). A hostile
// page shape may make the table unreadable or keep the open row open; it never makes an open row read as
// settled, which would let `Closes #n` through with work left. Red on 2f3576b: `~~a~~ b ~~c~~` (GitHub
// strikes only a and c) read as a dropped row, and a summary-like line holding pipes was skipped.
test('PR 1935 G2 L6: the ROWS table reader never reads an open row as settled from a hostile page', () => {
  const { closureRows, rowsTableBody } = rows();
  const rowsSet = { record: '9001', items: [{ id: 1, slice: 'S1', text: 'the first row' }, { id: 2, slice: 'S2', text: 'the second row' }], facts: { states: { 1: { state: 'done' } } } };
  const drawn = `## WHY\n\nText.\n\n## DONE WHEN\n\n${state.renderBlock(rowsTableBody(rowsSet, { repository: 'example.test/app', task: 2 }), '3.270.2', state.ROWS_BLOCK_NAME)}\n`;
  const OPEN = '| \u2b1c 2 | **S2** the second row |  |';
  assert.ok(drawn.includes(OPEN), 'row 2 is drawn open');
  assert.deepEqual(closureRows.open(drawn), { ids: [2], rows: [{ id: 2, text: '**S2** the second row' }] });
  // Accepted means the page read, and row 2 (open on the page) read as settled.
  const settles = text => { const read = closureRows.open(text); return !read.unreadable && !read.ids.includes(2); };
  const line = text => drawn.replace(OPEN, text);
  // Every line-break shape, a byte order mark and tab indents. NEL is no line break for GitHub, so that
  // page is one heading line with no DONE WHEN heading or ROWS table on GitHub either: it holds no rows.
  hostile.expectDefaultDeny(assert, settles, hostile.variants(drawn), { allow: ['nel'] });
  // Every shared hostile shape as the row's text, and as its mark.
  hostile.expectDefaultDeny(assert, settles, hostile.shapes.map(shape => ({ ...shape, text: line(`| \u2b1c 2 | **S2** ${shape.text} |  |`) })));
  hostile.expectDefaultDeny(assert, settles, hostile.shapes.map(shape => ({ ...shape, text: line(`| ${shape.text} 2 | **S2** the second row |  |`) })));
  // Table shapes of this reader.
  const shapes = [
    ['done mark with a variation selector', '| \u2705\ufe0f 2 | **S2** the second row |  |'],
    ['moved mark without its variation selector', '| \u27a1 2 | **S2** the second row |  |'],
    ['a look-alike check mark', '| \u2714 2 | **S2** the second row |  |'],
    ['an invisible character after the id', '| \u2b1c 2\u200b | **S2** the second row |  |'],
    ['a no-break space between mark and id', '| \u2b1c\u00a02 | **S2** the second row |  |'],
    ['a strike-through split in two', '| \u2b1c 2 | ~~**S2** a~~ b ~~c~~ |  |'],
    ['a strike-through left open', '| \u2b1c 2 | ~~**S2** the second row~ |  |'],
    ['a strike-through whose end is escaped', '| \u2b1c 2 | ~~**S2** the second row\\~~ |  |'],
    ['a strike-through that ends after an escaped backslash', '| \u2b1c 2 | ~~**S2** a\\\\~~ b ~~ |  |'],
    ['an HTML strike-through', '| \u2b1c 2 | <del>**S2** the second row</del> |  |'],
    ['a summary-like line holding the row', '9 of 9 | \u2b1c 2 | **S2** the second row |'],
    ['a fourth cell', '| \u2b1c 2 | **S2** the second row |  | \u2705 |'],
    ['an escaped pipe in the mark cell', '| \u2705 2 \| \u2b1c 2 | **S2** the second row |  |'],
    ['a line not starting at the pipe', ' | \u2b1c 2 | **S2** the second row |  |'],
    ['a line with no leading pipe', '\u2b1c 2 | **S2** the second row |  |'],
    ['a byte order mark before the pipe', '\ufeff| \u2b1c 2 | **S2** the second row |  |'],
    ['an HTML comment around the row', '<!-- | \u2b1c 2 | **S2** the second row |  | -->'],
    ['the row repeated as done', `| \u2705 2 | **S2** the second row |  |\n${OPEN}`],
    ['a second begin marker', `${OPEN}\n<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=3.270.2 sha256=a371a0d93a6b -->`],
  ].map(([id, text]) => ({ id, text: line(text) }));
  hostile.expectDefaultDeny(assert, settles, shapes);
  // Controls: the drawn settled shapes still settle.
  for (const [why, text] of [['done', '| \u2705 2 | **S2** the second row |  |'], ['moved', '| \u27a1\ufe0f 2 | **S2** the second row · moved to #9 |  |'],
    ['dropped', '| \u2b1c 2 | ~~**S2** the second row~~ |  |']]) assert.deepEqual(closureRows.open(line(text)), { ids: [], rows: [] }, why);
  // A fake all-done ROWS block quoted in a code fence never hides the page's own checkbox rows.
  const fenced = `## DONE WHEN\n\n- [ ] an open checkbox row\n\n\`\`\`\n${drawn.slice(drawn.indexOf('<!--')).replace(OPEN, '| \u2705 2 | **S2** x |  |')}\`\`\`\n`;
  assert.ok(closureRows.open(fenced).unreadable, 'a fenced copy of a ROWS block is unreadable, not settled');
  // Large inputs read in linear time.
  for (const [what, build] of [['a long row text', size => line(`| \u2b1c 2 | ~~**S2** ${'a~'.repeat(size / 2)} |  |`)],
    ['many table lines', size => line(Array.from({ length: Math.max(1, Math.floor(size / 40)) }, () => OPEN).join('\n'))]]) {
    const timed = hostile.timing(text => closureRows.open(text), build);
    assert.ok(timed.ok, `${what}: ${timed.message}`);
  }
});
