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
const { BLOCKER_PARTS_READERS_SINCE } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-findings-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const sha = n => n.toString(16).padStart(40, 'a');
const green = name => ({ __typename: 'CheckRun', databaseId: 1, name, status: 'COMPLETED', conclusion: 'SUCCESS', isRequired: false, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } } });
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nP.\n\n### FIX\n\nF.\n\n### IF WE SKIP\n\nS.\n\n## DONE WHEN\n\n- [ ] One\n\nNearest child: none, a new area.\n';
const ITEMS = [{ id: 1, slice: 'S1', text: 'First' }, { id: 2, slice: 'S2', text: 'Second' }, { id: 3, slice: 'You', text: 'The owner tries it' }];

function fixture({ page = PAGE, minToolkit = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
    ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(30, { parent: 421, body: page });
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
  assert.match(ready.detail, /; 1 of 1 row done; /);
});

// #1808 row 145: READY_TO_CLOSE took a plain ack for a day, so a task whose close was the owner's left both the
// controller's list and the owner's for 5 hours. Red on 3.331.2: the plain ack was taken.
const ready = (options = {}) => {
  const fx = fixture({ ...options, page: PAGE.replace('- [ ] One', '- [x] One') });
  const { doc, sha: blob } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, candidate: { ...doc.candidate, branch: 'feature' } }, { sha: blob, previous: doc });
  fx.merged = () => new Date(fx.github.clock).toISOString();
  fx.pr(60, '1', { branch: 'feature', contexts: [green('validate')], mergedAt: fx.merged() });
  fx.verdict(60, '1');
  fx.pass();
  const attentionDir = tmp();
  const deps = fx.deps;
  fx.deps = () => ({ ...deps(), attentionDir });
  fx.hold = argv => fx.run([...argv, '--controller', '--session', controller.session, '--prefix', controller.prefix]);
  fx.finding = () => fx.open('READY_TO_CLOSE')[0];
  fx.cell = () => fx.github.issues.get(421).body.split('\n').find(line => line.includes('|#30|')).split('|').slice(3, 5).join(' | ');
  fx.steps = () => { fx.run(['attention']); return require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-attention-cache.cjs')).readCache('acme/app', fx.deps()).owner_steps; };
  return fx;
};

test('red-first (row 145): a plain ack of READY_TO_CLOSE is refused and names every way on', () => {
  const fx = ready();
  assert.match(fx.cell(), /^WORKING · IN PROGRESS · 0 lanes \| .*Sign-off due: Controller: close it$/);
  const { id } = fx.finding();
  assert.throws(() => fx.hold(['ack', '--finding', id, '--next', 'close it tomorrow']), error => {
    assert.equal(error.code, 'FINDING_ACK_OWNER_ONLY');
    for (const way of [/close the task/, /add the rows still owed/, /record what it waits on as a blocker/, /hand it over with ack --owner/]) assert.match(error.message, way);
    return true;
  });
  assert.equal(fx.finding().state, 'new', 'nothing was written');
});

// #1808 row 146: live switch-ons stood in a task's FIX part and in no DONE WHEN row, so ticking the rows made it read
// ready to close. Red on 3.331.8: nothing quoted the FIX part, and the story was posted.
const FIX = 'Two parts:\n\n- **Reader:** it reads the table.\n- Turn the sweep on for the live repository\n  once it ships.\n\nNobody switches it on by hand. The docs say so.';
test('red-first (row 146): a ready close quotes each FIX item, one no row names too, in the report and the attention list', () => {
  const fx = ready();
  fx.github.issues.get(30).body = fx.github.issues.get(30).body.replace('### FIX\n\nF.', `### FIX\n\n${FIX}`);
  const found = fx.pass().findings.find(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30);
  assert.match(found.detail, /; check each against the rows before the close, FIX items: 1\. \*\*Reader:\*\* it reads the table\.; 2\. Turn the sweep on for the live repository once it ships\.; 3\. Nobody switches it on by hand\.; 4\. The docs say so\.$/);
  const listed = fx.run(['attention']).findings.find(entry => entry.code === 'READY_TO_CLOSE');
  assert.deepEqual(listed.fix_items, ['**Reader:** it reads the table.', 'Turn the sweep on for the live repository once it ships.', 'Nobody switches it on by hand.', 'The docs say so.']);
  assert.match(listed.next_action, /check each FIX item on its page against the rows .* add a row for any item left/);
  fx.output = '';
  cli.main(['attention'], fx.deps());
  assert.match(fx.output, /FIX items to check against the rows:\n {2}- \*\*Reader:\*\* it reads the table\.\n {2}- Turn the sweep on/);
  // A page that could not be read says so, and the list still shows.
  const { request } = fx.github;
  fx.github.request = function refusePage(...args) { return args[0] === 'GET' && /issues\/30$/.test(args[1]) ? { status: 502, json: {} } : request.apply(this, args); };
  fx.output = '';
  cli.main(['attention'], fx.deps());
  fx.github.request = request;
  assert.match(fx.output, /Its FIX part could not be read here: read it on the page/);
});

test('red-first (row 146): the closing story of a task with FIX items needs its word that they were checked', () => {
  const fx = ready();
  const page = fx.github.issues.get(30);
  page.body = page.body.replace('### FIX\n\nF.', `### FIX\n\n${FIX}`);
  const file = path.join(tmp(), 'story.txt');
  const story = (text, extra = []) => { fs.writeFileSync(file, text); fx.output = ''; cli.main(['closing-comment', '--issue', '30', '--body-file', file, ...extra], fx.deps()); return JSON.parse(fx.output); };
  Object.assign(page, { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  for (const [text, extra] of [['Shipped. Refs #30', []], ['Shipped. Refs #30', ['--dry-run']], ['Shipped.\nFIX checked:\nRefs #30', []], ['Shipped; FIX checked: yes', []]]) {
    assert.throws(() => story(text, extra), error => error.code === 'FIX_UNCHECKED' && /2\. Turn the sweep on for the live repository once it ships\./.test(error.message) && /reopen #30 and add a row for it/.test(error.message), text);
  }
  assert.equal(story('Shipped.\nFIX checked: the reader is row 1; the sweep went live with PR 60; the rest is in the docs.\nRefs #30').outcome, 'POSTED');
  // Nothing to check: closed as not planned, or a page whose FIX part is not written.
  for (const change of [{ state_reason: 'not_planned' }, { body: page.body.replace(FIX, 'Not written yet.') }]) {
    Object.assign(page, { state_reason: 'completed' }, change);
    assert.equal(story('Shipped. Refs #30', ['--dry-run', '--force-another']).outcome, 'DRY_RUN');
  }
});

test('row 146: the FIX reader takes every list line, table row and sentence, and never guesses from a page that is no task', () => {
  const { fixItems, shownItems } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-fix-items.cjs'));
  const layout = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs'));
  const on = text => fixItems(PAGE.replace('### FIX\n\nF.', `### FIX\n\n${text}`), layout);
  assert.deepEqual(on('1. One\n   - nested\n2. [x] Two\n\n| Part | What |\n| --- | --- |\n| a | b |'), ['One', 'nested', 'Two', '| Part | What |', '| a | b |']);
  assert.deepEqual(on('Use `a.cjs` v3.2 here; then switch it on. (After e.g. a release.)'), ['Use `a.cjs` v3.2 here', 'then switch it on.', '(After e.g. a release.)']);
  assert.deepEqual(on('Do it. In two steps:\n\n- a\n- b'), ['Do it.', 'a', 'b']);
  assert.deepEqual(on('One.\n\n```\n- sample\n```\n<!-- - hidden -->'), ['One.']);
  assert.deepEqual([on('Not written yet.'), fixItems('## WHY\n\n### FIX\n\nA bug report.', layout), fixItems('', layout)], [[], [], []]);
  assert.equal(on('One.\n\n<!-- never closed\n- hidden?'), null, 'a comment left open is said, never guessed at');
  assert.equal(on('```\nnever closed'), null, 'a page that cannot be split is said, never read as no FIX part');
  // #1808 row 152 (PR 2211 G2 L7): a FIX part written in another way is said, never read as none. Red on 8c9365b.
  const odd = heading => fixItems(PAGE.replace('### FIX\n\nF.', `${heading}\n\n- Switch the sweep on.`), layout);
  for (const heading of ['### FIX (owner, 3 Dec)', '### Fix: the sweep', '## FIX (owner, 3 Dec)', '#### FIX', '**FIX (owner, 3 Dec):**']) assert.equal(odd(heading), null, heading);
  assert.equal(on('```\n- Switch the sweep on.\n```'), null, 'items only inside a code block');
  assert.equal(fixItems(PAGE.replace('### FIX\n\nF.', '```\n### FIX\n\n- Switch the sweep on.\n```'), layout), null, 'the whole part inside a code block');
  assert.equal(fixItems(PAGE.replace('### FIX\n\nF.', '### FIX (owner, 3 Dec)\n\n- One.\n\n### FIX\n\n- Two.'), layout), null, 'a second part that would be missed');
  assert.deepEqual(on('- One.\n\n### FIX (owner, 3 Dec)\n\n- Two.'), ['One.', 'Two.'], 'under the FIX heading itself its items are read');
  // No FIX part at all, an empty one, and a heading that only mentions the word still read as nothing to check.
  assert.deepEqual([fixItems(PAGE.replace('### FIX\n\nF.\n', ''), layout), on(''), odd('### ROWS (problem, then fix)')], [[], [], []]);
  assert.deepEqual(fixItems(PAGE.concat('\n## Notes\n\n```\n### FIX\n```\n'), layout), ['F.'], 'an example in a code block beside a read FIX part');
  const many = shownItems(on(Array.from({ length: 23 }, (_, i) => `- item ${i + 1} ${'x'.repeat(i ? 0 : 400)}`).join('\n')));
  assert.deepEqual([many.length, many[0].length, many.at(-1)], [21, 300, 'and 3 more: read the FIX part on the page']);
});

// PR 2207 G2 L3 (#1808 row 148): a plain ack was refused, yet a dispose with any words took the close off every list
// until the next merge. Red on 3.331.8: the plain words were taken.
test('red-first (row 148): READY_TO_CLOSE is disposed only by the owner\'s own record that the task stays open', () => {
  const fx = ready();
  const day = new Date(fx.github.clock).toISOString().slice(0, 10);
  const dispose = reason => fx.hold(['dispose', '--finding', fx.finding().id, '--reason', reason]);
  const refused = (reason, want) => assert.throws(() => dispose(reason), error => error.code === 'FINDING_REASON_UNCHECKED' && want.test(error.message), reason);
  refused('later', /post their decision as an OWNER-DECISION record on #30, then give --reason "owner #30 after \d{4}-\d\d-\d\d: .*Else close the task as completed if every criterion is met, add the rows still owed/);
  refused('task #31: lands first', /post their decision/);
  refused(`owner #30 after ${day}: they want it open for the next slice`, /#30 has no owner record/);
  refused('owner #30 after 2020-01-01: an old word', /from before this finding/);
  refused(`owner #31 after ${day}: another task's record`, /read on #30 or #421, not #31/);
  fx.github.addComment(30, { body: 'INT-TK421-103 OWNER-DECISION: keep it open for the next slice\n---\n- owner' });
  const { request } = fx.github;
  fx.github.request = function refuseComments(...args) { return /issues\/30\/comments/.test(args[1]) ? { status: 502, json: {} } : request.apply(this, args); };
  refused(`owner #30 after ${day}: they want it open for the next slice`, /could not be read, so nothing was written: run the command again/);
  fx.github.request = request;
  assert.equal(fx.finding().state, 'new', 'nothing was written');
  dispose(`owner #30 after ${day}: they want it open for the next slice`);
  fx.pass();
  assert.equal(fx.finding(), undefined);
  // A later merge is a new fact, and the record from before it does not answer it.
  fx.github.clock += 48 * 60 * 60 * 1000;
  fx.github.prs.get(60).mergedAt = fx.merged();
  fx.pass();
  assert.equal(fx.finding().state, 'new');
  refused(`owner #30 after ${day}: the same word again`, /from before this finding/);
});

// PR 2207 G2 L4 (#1808 row 149): a pull request closed unmerged can never land, yet the blocker on it still hid the due
// close once its BLOCKER_DEAD was answered. Red on 3.331.8: no READY_TO_CLOSE.
test('red-first (PR 2211 L1): an owner record on the parent answers a ready close only when it names the task', () => {
  const fx = ready();
  const day = new Date(fx.github.clock).toISOString().slice(0, 10);
  const dispose = () => fx.hold(['dispose', '--finding', fx.finding().id, '--reason', `owner #421 after ${day}: the next slice`]);
  for (const body of ['INT-TK421-104 OWNER-DECISION: the lane cap is five', 'INT-TK421-105 OWNER-DECISION: #301 and other/app#30 stay open', 'Note: #30 is nearly done']) {
    fx.github.addComment(421, { body: `${body}\n---\n- owner` });
    assert.throws(dispose, error => error.code === 'FINDING_REASON_UNCHECKED' && /#421 has no owner record .* that names #30/.test(error.message), body);
  }
  fx.github.addComment(421, { body: 'INT-TK421-106 OWNER-DECISION: two tasks stay open\n---\n- #30 and #31, for the next slice' });
  dispose();
  assert.equal(fx.finding(), undefined);
});

test('red-first (PR 2211 L2): a blocker on something that does not exist is dead, and hides no due close', () => {
  for (const text of ['pr #999: its reader lands first', 'task #999: lands first', 'task #999 row 5: lands first', 'task #60: lands first']) {
    const fx = ready({ minToolkit: BLOCKER_PARTS_READERS_SINCE });
    const { doc, sha: blob } = fx.store.read('child', 30);
    fx.store.write('child', 30, { ...doc, blockers: [text] }, { sha: blob, previous: doc });
    const report = fx.pass();
    assert.ok(fx.finding(), text);
    const [dead] = fx.open('BLOCKER_DEAD');
    assert.match(report.findings.find(entry => entry.code === 'BLOCKER_DEAD').detail, /^(?:there is no pull request #999|#(?:999|60) is no task) here, so this can never be met: /);
    fx.hold(['dispose', '--finding', dead.id, '--reason', 'seen']);
    fx.github.clock += 30 * 60 * 60 * 1000;
    fx.pass();
    assert.ok(fx.finding(), `${text}: once that is answered`);
  }
  // Until min_toolkit reads BLOCKER_DEAD, the hand recheck says why instead, never nothing.
  const old = ready();
  const { doc, sha: blob } = old.store.read('child', 30);
  old.store.write('child', 30, { ...doc, blockers: ['pr #999: its reader lands first'] }, { sha: blob, previous: doc });
  const report = old.pass();
  assert.ok(old.finding());
  assert.match(report.findings.find(entry => entry.code === 'BLOCKED_RECHECK').detail, /there is no pull request #999 here/);
});

test('red-first (row 149): a blocker that can never be met does not hide a due close', () => {
  const fx = ready();
  const patch = path.join(tmp(), 'patch.json');
  fs.writeFileSync(patch, JSON.stringify({ blockers: ['pr #70: its reader lands first'] }));
  fx.github.addPr(70, { head: sha(70), body: 'Refs #31' });
  fx.hold(['update', '--issue', '30', '--patch', patch]);
  fx.pass();
  assert.equal(fx.finding(), undefined, 'PR #70 is open');
  fx.github.addPr(70, { head: sha(70), body: 'Refs #31', state: 'CLOSED', merged: false });
  fx.pass();
  assert.ok(fx.finding(), 'closed unmerged: the close shows beside BLOCKER_DEAD');
  for (const dead of fx.open('BLOCKER_DEAD')) fx.hold(['dispose', '--finding', dead.id, '--reason', 'seen']);
  fx.pass();
  assert.ok(fx.finding(), 'and once that is answered');
  assert.deepEqual(fx.reconciler().run().close_list.map(entry => entry.issue), [30]);
});

test('red-first (row 145): a close handed to the owner reads as the owner\'s OK on the page and in the owner steps, past the due time too, until a later merge', () => {
  const fx = ready();
  assert.deepEqual(fx.steps(), []);
  fx.hold(['ack', '--finding', fx.finding().id, '--next', 'reply ok to close #30', '--owner']);
  assert.match(fx.cell(), /Owner: OK to close$/, 'the ack draws the row');
  const step = [{ issue: 30, kind: 'close_ok', pr: 60, at_head: sha(60), needs: null }];
  assert.deepEqual(fx.steps(), step);
  assert.deepEqual(fx.run(['attention']).owner_waits.map(wait => [wait.issue, wait.ask]), [[30, 'OK to close']]);
  fx.pass();
  assert.match(fx.cell(), /Owner: OK to close$/);
  // A day on, the missed ask is the controller's to repeat; the close is still the owner's.
  fx.github.clock += 25 * 60 * 60 * 1000;
  fx.pass();
  assert.equal(fx.finding().state, 'new');
  assert.match(fx.cell(), /Owner: OK to close$/);
  assert.deepEqual(fx.steps(), step);
  assert.throws(() => fx.hold(['ack', '--finding', fx.finding().id, '--next', 'later']), error => error.code === 'FINDING_ACK_OWNER_ONLY');
  // Another merge is a new fact: the close is the controller's to judge again.
  fx.github.clock += 60000;
  fx.github.prs.get(60).mergedAt = fx.merged();
  fx.pass();
  assert.match(fx.cell(), /Controller: close it(?:; quiet since [^|]*)?$/);
  assert.deepEqual(fx.steps(), []);
  fx.hold(['ack', '--finding', fx.finding().id, '--next', 'reply ok to close #30', '--owner']);
  // The owner answers: closed, the finding goes.
  Object.assign(fx.github.issues.get(30), { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  fx.pass();
  assert.equal(fx.finding(), undefined);
  assert.deepEqual(fx.steps(), []);
});

test('red-first (row 145): the other ways on clear the finding: a row still owed, or a readable blocker', () => {
  const owed = ready();
  owed.github.issues.get(30).body = owed.github.issues.get(30).body.replace('- [x] One', '- [x] One\n- [ ] Two');
  owed.pass();
  assert.equal(owed.finding(), undefined, 'a row is owed');
  const blocked = ready();
  const patch = path.join(tmp(), 'patch.json');
  fs.writeFileSync(patch, JSON.stringify({ blockers: ['toolkit 99.0.0: ships the last part'] }));
  blocked.hold(['update', '--issue', '30', '--patch', patch]);
  blocked.pass();
  assert.equal(blocked.finding(), undefined, 'it waits on a release');
  // Free text and the owner's own record put nothing off: the finding stays.
  for (const text of ['waiting for a good moment', 'owner: says when']) {
    fs.writeFileSync(patch, JSON.stringify({ blockers: [text] }));
    blocked.hold(['update', '--issue', '30', '--patch', patch]);
    blocked.pass();
    assert.ok(blocked.finding(), text);
  }
});

// PR 2207 G2 M1: the hold for a listed blocker did not ask whether it was met, so once its UNBLOCKED was
// disposed nothing named the close. Red on deb22f3: no finding and an empty close list.
test('red-first (row 145): a blocker holds a ready close only while it is not met, its UNBLOCKED disposed or never raised', () => {
  const fx = ready();
  const patch = path.join(tmp(), 'patch.json');
  const blockers = list => {
    fs.writeFileSync(patch, JSON.stringify({ blockers: list }));
    fx.hold(['update', '--issue', '30', '--patch', patch]);
    fx.pass();
  };
  const closes = () => fx.reconciler().run().close_list.map(entry => entry.issue);
  fx.github.addIssue(31, { parent: null, body: 'First' });
  blockers(['task #31: lands first']);
  assert.equal(fx.finding(), undefined, 'task #31 is open');
  assert.deepEqual(closes(), []);
  Object.assign(fx.github.issues.get(31), { state: 'closed', state_reason: 'not_planned', closed_at: fx.merged() });
  fx.pass();
  assert.ok(fx.finding(), 'met: the close shows in the same pass as UNBLOCKED');
  fx.hold(['dispose', '--finding', fx.open('UNBLOCKED')[0].id, '--reason', 'met; nothing waits on it']);
  for (const hours of [0, 5, 25]) {
    fx.github.clock += hours * 60 * 60 * 1000;
    fx.pass();
    assert.ok(fx.finding(), `${hours} h on`);
    assert.deepEqual(closes(), [30]);
  }
  // A read that fails decides nothing: the finding stays as it stands.
  const { request } = fx.github;
  let refused = 0;
  fx.github.request = function refuseTask31(...args) {
    if (/issues\/31(?!\d)/.test(JSON.stringify(args))) { refused += 1; throw Object.assign(new Error('a GitHub read failed'), { code: 'GH_ERROR' }); }
    return request.apply(this, args);
  };
  fx.pass();
  fx.github.request = request;
  assert.ok(refused > 0, 'the blocker read was tried');
  assert.ok(fx.finding(), 'unread: the close stays');
  // The owner is never asked for a close the task's own blocker list still hides (ownerWaits).
  const handOver = () => fx.hold(['ack', '--finding', fx.finding().id, '--next', 'reply ok to close #30', '--owner']);
  assert.throws(handOver, error => error.code === 'FINDING_STATE' && /task #31: lands first/.test(error.message) && /update --patch/.test(error.message));
  // A note beside the met blocker raises no UNBLOCKED at all, and puts nothing off.
  blockers(['task #31: lands first', 'waiting for a good moment']);
  assert.ok(fx.finding(), 'a met blocker and a note');
  // One of two still open holds it.
  blockers(['task #31: lands first', 'toolkit 99.0.0: ships the last part']);
  assert.equal(fx.finding(), undefined, 'one of two is not met');
  blockers([]);
  handOver();
  assert.match(fx.cell(), /Owner: OK to close$/);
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

// #1467 row 16 (INT-TK421-1583): an accepted known limit the owner approved does not hold a task open, and
// one with no owner record counts as an open row. Red on main: READY_TO_CLOSE was raised with the limit
// that names no record, since nothing read the section.
test('R39c: READY_TO_CLOSE waits for each accepted known limit to name the owner\'s record; an approved one never holds it', () => {
  const fx = fixture();
  const { doc, sha: blob } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, candidate: { ...doc.candidate, branch: 'feature' } }, { sha: blob, previous: doc });
  fx.pr(60, '1', { branch: 'feature', contexts: [green('validate')] });
  fx.verdict(60, '1');
  const ticked = PAGE.replace('- [ ] One', '- [x] One');
  const limits = entry => `${ticked}\n## ACCEPTED KNOWN LIMITS\n\n${entry}\n`;
  fx.github.issues.get(30).body = limits('- **PR 60 G2 L2 (rare):** a rare shape. Doc: repo/docs/FEATURE.md#known-limits');
  const held = fx.reconciler().run();
  assert.equal(held.findings.some(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30), false, 'a limit with no owner record is an open row');
  assert.equal(held.findings.some(entry => entry.code === 'CHILD_STATE_CONFLICT' && entry.issue === 30 && /no accepted completion/.test(entry.detail)), false, 'a merged slice with a row open is no conflict');
  const comment = fx.github.addComment(30, { body: 'INT-TK421-103 OWNER-DECISION: park PR 60 G2 L2 as an accepted known limit' });
  fx.github.issues.get(30).body = limits(`- **PR 60 G2 L2 (rare):** a rare shape. Approved: INT-TK421-103 (https://github.com/acme/app/issues/30#issuecomment-${comment}). Doc: repo/docs/FEATURE.md#known-limits`);
  const ready = fx.reconciler().run().findings.find(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === 30);
  assert.ok(ready, 'only an approved limit is open: ready to close');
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

// PR 1941 G2d L8 (#1467): the rows-set branch of "a limit alone reopens nothing". A closed task whose rows are
// all settled and whose only open item is a limit that does not hold is named in CLOSED_ROWS_UNTICKED and stays
// closed; a row left beside it reopens the task. The mutant `if (left.length || limits.length) reopen(...)`
// passed every test before this one.
test('R40b: with rows set, a limit alone is named on a closed task and reopens nothing; a row left still reopens it', () => {
  const since = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs')).CHILD_REOPEN_READERS_SINCE;
  const LIMIT = '\n## ACCEPTED KNOWN LIMITS\n\n- **PR 60 G2 L2 (rare):** a rare shape. Doc: repo/docs/FEATURE.md#known-limits\n';
  const closedWith = settled => {
    const fx = fixture({ minToolkit: since });
    fx.setRows([{ id: 1, slice: 'S1', text: 'First' }]);
    if (settled) fx.github.addComment(30, { body: 'Task 30 rows\n---\nINT-TK421-103: row 1 dropped, out of scope.\n\nRows: 1 (dropped)' });
    fx.pass();
    fx.github.issues.get(30).body += LIMIT;
    Object.assign(fx.github.issues.get(30), { state: 'closed', state_reason: 'completed', closed_at: '2026-12-02T02:00:00Z' });
    const found = fx.pass().findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === 30);
    return { fx, detail: found?.detail || '' };
  };
  const limitOnly = closedWith(true);
  assert.match(limitOnly.detail, /^closed as completed with every row settled; 1 accepted known limit not holding/);
  assert.equal(limitOnly.fx.github.issues.get(30).state, 'closed', 'a limit alone reopens nothing');
  const rowLeft = closedWith(false);
  assert.match(rowLeft.detail, /^closed as completed with row 1 not done, dropped or moved; 1 accepted known limit not holding/);
  assert.equal(rowLeft.fx.github.issues.get(30).state, 'open', 'the row left reopens it');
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

// #1808 S2, sweep side (matrix R1-R9): ROWS_UNTICKED also says when a merged PR's rows line settled a page
// row whole (no later merged `(undo)`) that the page still shows unticked, so the pick reads the rows chore
// only then (boardFacts rowsDue) and offers every other merged task with rows left as lane work. A task
// with rows set ticks itself (R9). Red on main: no finding for the #1258 shape, and every merged task with
// rows left read as the rows chore.
const rowsPage = (total, ticked) => PAGE.replace('- [ ] One\n', Array.from({ length: total }, (_, i) => `- [${ticked.includes(i + 1) ? 'x' : ' '}] Row ${i + 1}\n`).join(''));
const upTo = (n, except = []) => Array.from({ length: n }, (_, i) => i + 1).filter(id => !except.includes(id));
const unticked = fx => (fx.store.read('parent', 421).doc.attention || []).filter(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30 && ['new', 'acknowledged'].includes(entry.state));
const board = fx => {
  const parent = fx.store.read('parent', 421).doc;
  const docs = new Map([[30, fx.child()]]);
  const facts = state.boardFacts(parent, docs, { now: fx.github.clock });
  return { band: state.taskBand(parent.outcomes[0], docs.get(30), facts), chore: state.controllerChore(parent.outcomes[0], docs.get(30), facts)?.kind ?? null };
};

test('red-first (#1808 S2 R2, shaped like #1258): a merged PR\'s whole rows still unticked raise ROWS_UNTICKED naming them; ticking them resolves it and the pick offers the task', () => {
  const fx = fixture({ page: rowsPage(24, upTo(18, [8])) });
  fx.pr(1845, '8, 19, 20, 21, 22');
  const found = fx.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30);
  assert.equal(found?.detail, 'merged PR #1845 settled rows 8, 19, 20, 21, 22 still unticked on the page');
  assert.equal(unticked(fx).length, 1);
  assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 7 of 24 rows not ticked', chore: 'rows' }, chore: 'rows' });
  fx.github.issues.get(30).body = rowsPage(24, upTo(21));
  assert.equal(fx.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30)?.detail, 'merged PR #1845 settled row 22 still unticked on the page', 'one row left');
  fx.github.issues.get(30).body = rowsPage(24, upTo(22));
  fx.pass();
  assert.deepEqual(unticked(fx), [], 'every settled row ticked: resolved');
  assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 2 of 24 rows left to build', chore: null }, chore: null }, 'rows 23 and 24 are lane work');
});

test('red-first (#1808 S2 R1, R3-R7, shaped like #466): only a merged whole claim on an unticked page row raises; ticked, part, undone, none and missing rows do not', () => {
  const cases = [
    { name: 'R1 no rows line', prs: [[60, null]], detail: 'merged PR #60 names this task with no rows line' },
    { name: 'R1 and R2 together', prs: [[60, null], [61, '3']], detail: 'merged PR #60 names this task with no rows line; merged PR #61 settled row 3 still unticked on the page' },
    { name: 'R3 row ticked', prs: [[60, '2']] },
    { name: 'R4 part', prs: [[60, '3 (part)']] },
    { name: 'R5 a later merged undo', prs: [[60, '3'], [61, '3 (undo)', '2026-12-02T02:00:00Z']] },
    { name: 'R5 control: an undo merged before the claim', prs: [[60, '3 (undo)', '2026-12-02T00:30:00Z'], [61, '3']], detail: 'merged PR #61 settled row 3 still unticked on the page' },
    { name: 'R6 Rows: none (#466, PR 1822)', prs: [[60, 'none']] },
    { name: 'R7 a row the page does not have', prs: [[60, '40']] },
  ];
  for (const { name, prs, detail } of cases) {
    const fx = fixture({ page: rowsPage(15, [1, 2]) });
    for (const [number, rows, mergedAt] of prs) fx.pr(number, rows, { ...(rows === null ? { body: 'Refs #30' } : {}), ...(mergedAt ? { mergedAt } : {}) });
    const found = fx.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30);
    assert.equal(found?.detail, detail, name);
    if (!detail) assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 13 of 15 rows left to build', chore: null }, chore: null }, `${name}: lane work the pick offers`);
  }
});

// The merged PRs and their bodies come from the closed pull request list; a pass that cannot read it has
// not read the task's PRs (discovery incomplete), so it decides nothing.
test('#1808 S2 R8 and M7: a pass that cannot read the merged PRs carries the open finding as it stands, and the task stays the rows chore', () => {
  const fx = fixture({ page: rowsPage(5, [1]) });
  fx.pr(60, '2');
  fx.pass();
  assert.equal(unticked(fx).length, 1);
  fx.github.issues.get(30).body = rowsPage(5, [1, 2]);
  fx.pr(61, '3');
  const refused = call => (call.method === 'GET' && /\/pulls\?state=closed&/.test(call.path) ? { status: 502, json: { message: 'unavailable' } } : null);
  fx.github.hooks.push(refused);
  const carried = fx.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30);
  assert.ok(fx.github.calls.some(refused), 'the pass asked for the merged PRs and was refused');
  assert.ok(carried && !/#61/.test(carried.detail), 'carried as it stands, though row 2 is ticked now: PR #61 was not read this pass');
  assert.equal(unticked(fx).length, 1);
  assert.equal(board(fx).chore, 'rows');
  fx.github.hooks.splice(fx.github.hooks.indexOf(refused), 1);
  const read = fx.pass().findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30);
  assert.equal(read?.detail, 'merged PR #61 settled row 3 still unticked on the page', 'read again: row 2 is ticked, PR #61\'s row 3 is not');
});

test('#1808 S2 R9: a task with rows set is never read by its page checkboxes for a merged PR\'s claim', () => {
  const fx = fixture();
  fx.setRows();
  fx.pr(50, '1');
  fx.pass();
  assert.deepEqual(unticked(fx), []);
});

test('red-first (#1808 S2 M3): a task with rows set, one done by a merged PR its verdict agrees to, the rest unbuilt, is lane work the pick offers', () => {
  const fx = fixture();
  fx.setRows();
  fx.pr(50, '1');
  fx.verdict(50, '1');
  fx.pass();
  assert.deepEqual(unticked(fx), []);
  assert.deepEqual(fx.child().private.done_when, { ticked: 1, total: 3 });
  assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 2 of 3 rows left to build', chore: null }, chore: null });
});

// G2 round 1 on PR 1888. A `Rows:` id is the row's place on the page when the PR merged, so a row added
// above it later moves it (M1, the #1467 and #1546 shapes). A record comment on the task that names the PR
// with its rows now stands in for the ids its body gave.
const pageOf = rows => PAGE.replace('- [ ] One\n', rows.map(([tick, text]) => `- [${tick ? 'x' : ' '}] ${text}\n`).join(''));
const detailOf = run => run.findings.find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30)?.detail ?? null;
const recordOn = (fx, id, text) => fx.github.addComment(30, { body: `Task 30 rows\n---\nINT-TK421-${id}: ${text}` });

test('red-first (#1808 S2 G2 M1): a record naming a merged PR with its rows now replaces the ids its body gave', () => {
  const fx = fixture({ page: pageOf([[true, 'Row A'], [false, 'Row B, built by PR 60'], [false, 'Row C']]) });
  fx.pr(60, '2');
  fx.github.clock = Date.UTC(2026, 11, 3); // records below are made after PR 60 merged
  assert.equal(detailOf(fx.pass()), 'merged PR #60 settled row 2 still unticked on the page');
  fx.github.issues.get(30).body = pageOf([[true, 'Row A'], [true, 'Row B, built by PR 60'], [false, 'Row C']]);
  fx.pass();
  assert.deepEqual(unticked(fx), [], 'ticked: resolved');
  // The owner adds a rule above row B: PR 60's row is 3 now, and row 2 is the new rule, unbuilt.
  fx.github.issues.get(30).body = pageOf([[true, 'Row A'], [false, 'New owner rule'], [true, 'Row B, built by PR 60'], [false, 'Row C']]);
  assert.equal(detailOf(fx.pass()), 'merged PR #60 settled row 2 still unticked on the page', 'the body\'s id now names the new rule');
  recordOn(fx, 200, 'PR #60 built the row now at 3; a rule was added above it.\n\nRows: 3');
  assert.equal(detailOf(fx.pass()), null, 'the record moves PR #60\'s claim to row 3, which is ticked');
  assert.deepEqual(unticked(fx), []);
  assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 2 of 4 rows left to build', chore: null }, chore: null }, 'the new rule and row C are lane work');
  const next = state.FINDING_CODES.ROWS_UNTICKED.next_action;
  assert.ok(next.length <= 300 && /moved/.test(next) && /record comment/.test(next), 'the next action says to check moved ids and record them');
});

test('#1808 S2 G2 M1: the newest record naming the PR wins, and a row it names that the page shows unticked raises', () => {
  const fx = fixture({ page: pageOf([[false, 'Row A'], [true, 'Row B']]) });
  fx.pr(60, '2');
  fx.github.clock = Date.UTC(2026, 11, 3); // records below are made after PR 60 merged
  fx.pass();
  assert.deepEqual(unticked(fx), []);
  recordOn(fx, 201, 'PR #60 built row A, not row B.\n\nRows: 1');
  assert.equal(detailOf(fx.pass()), 'merged PR #60 settled row 1 still unticked on the page');
  recordOn(fx, 202, 'PR #60 only started row A.\n\nRows: 1 (part)');
  assert.equal(detailOf(fx.pass()), null, 'the newer record wins');
  recordOn(fx, 203, 'PR #61 is another pull request.\n\nRows: none');
  assert.equal(detailOf(fx.pass()), null, 'a record naming another PR changes nothing');
});

// M2: a `You` row is the owner's own test (OWNER_OK_CLOSE already leaves it out); it is never build work.
test('red-first (#1808 S2 G2 M2): a task with rows set whose only rows left are the owner\'s test stays the rows chore, never a lane\'s pick', () => {
  const fx = fixture();
  fx.setRows();
  fx.pr(50, '1, 2');
  fx.verdict(50, '1, 2');
  fx.pass();
  assert.deepEqual(fx.child().private.done_when, { ticked: 2, total: 3 });
  assert.deepEqual(board(fx), { band: { status: 'NEXT UP', reason: 'Merged; 1 of 3 rows left: the owner\'s test', chore: 'rows' }, chore: 'rows' });
  const parent = fx.store.read('parent', 421).doc;
  const docs = new Map([[30, fx.child()]]);
  assert.equal(state.freeLanePick(parent, docs, state.boardFacts(parent, docs, { now: fx.github.clock })), null);
});

// L1: one finding per task (code and issue) covers every merged PR on it. A dispose answers the merges it
// saw; a PR that merges after it is a changed fact (fact_at), so the finding opens again for it.
test('red-first (#1808 S2 G2 L1): a dispose answers the merges it saw; a PR that merges after it opens the finding again', () => {
  const fx = fixture({ page: pageOf([[true, 'Row A'], [false, 'Row B']]) });
  fx.pr(60, '2');
  fx.github.clock = Date.UTC(2026, 11, 3);
  fx.pass();
  const entry = unticked(fx)[0];
  assert.ok(entry);
  fx.store.mutate('child', 30, { writer: controller, parentDoc: fx.store.read('parent', 421).doc, change: doc => ({ ...doc, blockers: ['pr #90: row B needs it'] }) });
  fx.github.addPr(90, { head: sha(90), body: 'Other work' });
  const disposed = fx.run(['dispose', '--finding', entry.id, '--reason', 'row B waits for a later slice', '--session', controller.session, '--controller']);
  assert.equal(disposed.error ?? null, null, JSON.stringify(disposed));
  fx.pass();
  assert.deepEqual(unticked(fx), [], 'the merge it saw stays answered');
  fx.github.addPr(61, { head: sha(61), merged: true, mergedAt: '2026-12-04T01:00:00Z', body: 'Refs #30' });
  fx.github.clock = Date.UTC(2026, 11, 5);
  assert.match(detailOf(fx.pass()), /merged PR #61 names this task with no rows line/);
  assert.deepEqual(unticked(fx).map(item => item.state), ['new'], 'PR #61 needs its own answer');
});

// PR 1888 G2 L3: a record counted for every PR it mentioned, whenever it was written, so a plan written
// before the merge, or a record naming two PRs, could stand in for a PR's rows. A record now stands in for
// a merged PR only when it names that PR alone and was made at or after its merge; otherwise the PR's own
// body decides. Red on 2f3576b: L3-1 and L3-2 raised nothing.
test('PR 1888 G2 L3: a record stands in for a merged PR only when it names that PR alone and was made after its merge', () => {
  const at = text => Date.parse(text);
  const passed = (pr, why) => `a comment with a rows line was found but not counted for PR #${pr}, since ${why}: https://github.com/acme/app/issues/30#issuecomment-7000000003`;
  const run = (records, prs = [[60, null, '2026-12-02T01:00:00Z']]) => {
    const fx = fixture({ page: pageOf([[true, 'Row A'], [false, 'Row B']]) });
    for (const [number, rows, mergedAt] of prs) fx.pr(number, rows, { mergedAt, ...(rows === null ? { body: 'Refs #30' } : {}) });
    for (const [id, text, when] of records) { fx.github.clock = at(when); recordOn(fx, id, text); }
    fx.github.clock = at('2026-12-03T00:00:00Z');
    return detailOf(fx.pass());
  };
  assert.equal(run([[300, 'PR #60 will build row B.\n\nRows: 2 (part)', '2026-12-02T00:00:00Z']]), `merged PR #60 names this task with no rows line; ${passed(60, 'it was made before the merge')}`,
    'L3-1: a record made before the merge (a plan) does not stand in for the line');
  assert.equal(run([[301, 'PR #60 and PR #61 built row B.\n\nRows: 2 (part)', '2026-12-02T02:00:00Z']], [[60, null, '2026-12-02T01:00:00Z'], [61, null, '2026-12-02T01:00:00Z']]),
    `${[61, 60].map(n => `merged PR #${n} names this task with no rows line`).join('; ')}; ${[61, 60].map(n => passed(n, 'it names more than one pull request')).join('; ')}`, 'L3-2: a record naming two PRs speaks for neither');
  assert.equal(run([[302, 'PR #60 started row B.\n\nRows: 2 (part)', '2026-12-02T01:00:00Z']]), null, 'L3-3 control: a record naming the PR alone, made at its merge, stands in');
  assert.equal(run([[303, 'PR #60 built row B.\n\nRows: 2', '2026-12-02T02:00:00Z'], [304, 'PR #60 only started row B.\n\nRows: 2 (part)', '2026-12-02T03:00:00Z']]), null,
    'L3-4 control: of two qualifying records the newest wins');
  assert.equal(run([[305, 'PR #60 only started row B.\n\nRows: 2 (part)', '2026-12-02T02:00:00Z'], [306, 'PR #60 built row B.\n\nRows: 2', '2026-12-02T03:00:00Z']]),
    'merged PR #60 settled row 2 still unticked on the page', 'L3-4 control: the newest qualifying record wins the other way too');
  // A record naming two PRs, made after a PR whose own body has a line: the body decides.
  assert.equal(run([[307, 'PR #60 and PR #61: none of this.\n\nRows: none', '2026-12-02T02:00:00Z']], [[60, '2', '2026-12-02T01:00:00Z']]),
    `merged PR #60 settled row 2 still unticked on the page; ${passed(60, 'it names more than one pull request')}`, 'the body line decides when no record names the PR alone');
});
