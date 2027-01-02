'use strict';

// Blockers on one row, and blockers that hold only a part of the task (#1808 rows 49 and 118). A wait named a whole
// task and held a whole task, so a task waiting for one row of another stood still until every other row there was done
// too, and one row that waited stopped the rest of its own task. `task #n row <id>:` is met when that row is ticked,
// and `... holds row 5:`, `... holds the owner test:` hold only that part. Driven through the real `update` command,
// the real sweep pass and the real pick over the in-memory GitHub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const blockers = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-blockers.cjs'));
const { closureRows } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-rows.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-12-19T04:00:00Z');
const { BLOCKER_PARTS_READERS_SINCE: READERS } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocker-parts-')); temps.push(dir); return dir; };

// A task page with numbered DONE WHEN rows: { <number>: [ticked, text] }.
const page = rows => `## DONE WHEN\n\n<!-- programme-rows last=${Math.max(0, ...Object.keys(rows).map(Number))} -->\n${Object.entries(rows).map(([id, [ticked, text]]) => `- [${ticked ? 'x' : ' '}] **${id}.** ${text}`).join('\n')}\n`;
const AUDIT = { 4: [true, '**Reader (S1):** it reads.'], 5: [false, '**Audit rows:** the audit lands.'], 6: [false, '**Docs:** written.'] };
const OWN = { 1: [true, 'First slice.'], 2: [false, 'The final rerun.'], 3: [false, 'The tidy up.'] };

// The parent #1 with tasks #2 (started, its PR merged, rows 2 and 3 open), #3 (started the same way), #4 and #5 (never
// started), and #12, a task of another programme whose rows #2 waits for.
function fixture({ readers = READERS, own = OWN } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], min_toolkit: readers };
  const outcomes = [2, 3, 4, 5].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
  github.addIssue(1);
  const none = Object.fromEntries(Object.entries(own).map(([id, [, text]]) => [id, [false, text]]));
  for (const { issue } of outcomes) github.addIssue(issue, { parent: 1, body: page(issue < 4 ? own : none) });
  github.addIssue(12, { title: 'Outside task', body: page(AUDIT) });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  for (const [issue, pr] of [[2, 20], [3, 30]]) {
    github.addPr(pr, { head: String(issue).repeat(40), body: `Refs #${issue}`, merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
    mutate(issue, doc => ({ ...state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number: pr } }, { assignment: `g1-${issue}-a`, role: 'G1' }), { reason: 'stopped' }) }));
  }
  const dir = tmp();
  const f = { github, store, binding, mutate, clock, output: '' };
  f.deps = () => ({ transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: READERS, lockFile: path.join(dir, 'pass.lock'),
    attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'), environment: {}, now: clock, stdout: { write: text => { f.output += text; } }, stderr: { write: () => {} } });
  f.cli = argv => { f.output = ''; cli.main([...argv, '--json'], f.deps()); return JSON.parse(f.output.split(/\n(?=\{)/).at(-1)); };
  // The controller's own write, through the command.
  f.update = (issue, patch) => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(patch)); return f.cli(['update', '--issue', String(issue), '--patch', file, '--controller', '--session', holder.session]); };
  f.block = (issue, ...list) => f.update(issue, { blockers: list });
  f.run = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: READERS, now: clock }).run({ apply: true });
  f.hour = () => { now += HOUR; return f.run(); };
  f.parent = () => store.read('parent', 1).doc;
  f.docs = () => new Map(outcomes.map(({ issue }) => [issue, store.read('child', issue).doc]));
  f.facts = () => state.boardFacts(f.parent(), f.docs(), { now: clock() });
  f.band = n => { const { status, reason } = state.taskBand(f.parent().outcomes.find(outcome => outcome.issue === n), f.docs().get(n), f.facts()); return [status, reason]; };
  f.can = n => state.canStart(state.pickOrder(f.parent(), f.docs(), f.facts()).rows.find(row => row.outcome.issue === n));
  f.open = code => state.openFindings(f.parent().attention || []).filter(entry => entry.code === code).map(entry => entry.issue);
  f.rows = (n, rows) => { github.issues.get(n).body = page(rows); };
  f.close = n => Object.assign(github.issues.get(n), { state: 'closed', state_reason: 'completed', closed_at: clock() });
  f.owedOwner = n => state.ownerWaits(f.parent(), f.docs()).filter(wait => wait.issue === n).map(wait => wait.ask);
  return f;
}
const ticked = (rows, ...ids) => Object.fromEntries(Object.entries(rows).map(([id, [done, text]]) => [id, [done || ids.includes(Number(id)), text]]));

test('red-first (row 49): a blocker on one row is met when that row is ticked, while its task stays open', () => {
  for (const wait of ['task #12 row 5: the audit', 'task #12 row Audit rows: the audit']) {
    const f = fixture();
    f.block(2, wait);
    f.run();
    assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKED_RECHECK')], [[], []], `${wait}: row 5 is unticked`);
    assert.deepEqual(f.band(2), ['BLOCKED', `Blocked: ${wait}`]);
    assert.equal(f.can(2), false);
    f.rows(12, ticked(AUDIT, 6));
    f.hour();
    assert.deepEqual(f.open('UNBLOCKED'), [], 'another row of #12');
    f.rows(12, ticked(AUDIT, 5));
    const report = f.hour();
    assert.equal(f.github.issues.get(12).state, 'open', '#12 has work left');
    assert.deepEqual(f.open('UNBLOCKED'), [2]);
    assert.match(report.findings.find(entry => entry.code === 'UNBLOCKED').detail, /every blocker it lists is met now: "task #12 row/);
    assert.equal(f.can(2), true);
  }
});

test('red-first (row 49): a renamed, removed, moved or left-behind row reads dead, never met; the started and the queued task are both told', () => {
  const cases = [
    ['task #12 row Audit rows: the audit', f => f.rows(12, { ...ticked(AUDIT, 5), 5: [true, '**Other name:** the audit lands.'] }), /#12 has no row Audit rows/],
    ['task #12 row 5: the audit', f => { const { 5: gone, ...rest } = ticked(AUDIT, 6); f.rows(12, { ...rest, 7: [true, '**Audit rows:** again.'] }); }, /#12 has no row 5/],
    ['task #12 row 5: the audit', f => f.rows(12, { ...AUDIT, 5: [true, '**Audit rows:** moved to #40, which owns it'] }), /row 5 of #12 moved to #40/],
    ['task #12 row 5: the audit', f => f.close(12), /#12 closed with row 5 unticked/],
  ];
  for (const [wait, change, why] of cases) {
    const f = fixture();
    f.block(2, wait);
    f.block(4, wait);
    f.run();
    change(f);
    const report = f.hour();
    assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKER_DEAD').sort(), f.open('BLOCKER_CLOSED')], [[], [2, 4], []], String(why));
    for (const entry of report.findings.filter(found => found.code === 'BLOCKER_DEAD')) assert.match(entry.detail, why);
    assert.equal(f.band(2)[0], 'BLOCKED', 'it still shows what it waits on');
  }
});

// PR 2211 G2 M1: a DONE WHEN page drops a row by ticking it and saying so in its text, in the two forms live pages have.
// Red on 47f6dad: it read ticked, so the task that waited on it was UNBLOCKED.
test('red-first (PR 2211 M1): a dropped DONE WHEN row reads dead, never met; a done row that only says the word is met', () => {
  const struck = '~~**Audit rows:** the audit lands.~~ **Dropped (owner, 10 Dec 2026):** not built.';
  for (const [wait, text] of [['task #12 row 5: the audit', struck], ['task #12 row Audit rows: the audit', struck], ['task #12 row 5: the audit', '~~**Audit rows:** the audit lands.~~'],
    ['task #12 row 5: the audit', '**Dropped (owner, 17 Dec 2026): the number decides.** Was: **Audit rows:** the audit lands.']]) {
    const f = fixture();
    f.block(2, wait);
    f.block(4, wait);
    f.run();
    f.rows(12, { ...AUDIT, 5: [true, text] });
    const report = f.hour();
    assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKER_DEAD').sort(), f.open('BLOCKER_CLOSED')], [[], [2, 4], []], text);
    for (const entry of report.findings.filter(found => found.code === 'BLOCKER_DEAD')) assert.match(entry.detail, /of #12 was dropped/);
    assert.deepEqual([f.band(2)[0], f.can(2), f.can(4)], ['BLOCKED', false, false]);
    // The closing check still counts a dropped row as settled.
    assert.deepEqual(closureRows.open(f.github.issues.get(12).body).ids, [6]);
  }
  for (const text of ['**Dropped rows read dead (S2):** the reader says so.', '**Audit rows:** the audit lands. Dropped the old reader.']) {
    const f = fixture();
    f.block(2, 'task #12 row 5: the audit');
    f.rows(12, { ...AUDIT, 5: [true, text] });
    f.run();
    assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKER_DEAD')], [[2], []], text);
  }
});

test('red-first (row 49): a queued task whose row is ticked is told to take the blocker off', () => {
  const f = fixture();
  f.block(4, 'task #12 row 5: the audit');
  f.run();
  assert.deepEqual([f.open('BLOCKER_CLOSED'), f.can(4)], [[], false]);
  f.rows(12, ticked(AUDIT, 5));
  const report = f.hour();
  assert.deepEqual(f.open('BLOCKER_CLOSED'), [4]);
  assert.match(report.findings.find(entry => entry.code === 'BLOCKER_CLOSED').detail, /^it names row 5 of #12, ticked: /);
});

test('red-first (row 49): update refuses a whole-task blocker whose words name a row, with the row form to write', () => {
  const f = fixture();
  const refused = (issue, text, want) => assert.throws(() => f.block(issue, text), error => error.code === 'PATCH_REFUSED' && want.test(error.message), text);
  refused(2, 'task #12: row 5 lands before the final rerun', /`task #12 row 5: \.\.\.`/);
  refused(2, 'task #12: its audit rows land before the final rerun', /`task #12 row 5: \.\.\.`/);
  refused(2, 'task #12: rows 5 and 6 land first', /`task #12 row 5: \.\.\.` and `task #12 row 6: \.\.\.`/);
  refused(2, 'task #12 row 4: the reader', /row 4 of #12 is ticked already/);
  refused(2, 'task #12 row 9: nothing', /#12 has no row 9/);
  refused(2, 'task #12 holds row 1: done here already', /#2 has no open row 1/);
  refused(2, 'task #12 holds rows 2, 8: one is not here', /#2 has no open row 8/);
  // PR 2211 G2 L2: red on 47f6dad, which wrote a wait on a task its own read did not find.
  refused(2, 'task #999: the schema change lands first', /#999 is no task here/);
  refused(2, 'task #20: the schema change lands first', /#20 is no task here/);
  // PR 2211 G2 L3: only a form the next command takes is offered. Red on 47f6dad: `task #12 row 4` was.
  refused(2, 'task #12: row 4 is read first', /row 4 of #12 is settled already/);
  refused(2, 'task #12: rows 4 and 5 land first', /Write `task #12 row 5: \.\.\.`, met/);
  // #1808 row 372: a wait on the whole task whose words are about the owner's test is offered the form for that test alone.
  for (const words of ['the owner\'s test needs its page', 'owner UAT runs on what it ships', 'the owner tests it there', 'a test by the owner comes first', 'the owner\'s final test is of both',
    'once the owner has tested the page', 'the owner must test it first', 'its owner UAT; row 9 of another list', 'the test the owner runs opens it']) refused(2, `task #12: ${words}`, /Write `task #12 holds the owner test: \.\.\.`, which holds only that test/);
  assert.deepEqual(f.docs().get(2).blockers, [], 'nothing was written');
  for (const text of ['task #12 holds the owner test: the owner\'s test needs its page', 'task #12: the owner picks the format there', 'task #12: the owner picks which test goes first', 'task #12: its tests are shared', 'task #12: the schema change lands first', 'task #12: row 8 of another list', 'pr #20: row 5 of #12 lands with it']) {
    f.block(2, text);
    assert.deepEqual(f.docs().get(2).blockers, [text]);
  }
  // A page with no numbers names its rows by label alone: a place moves when a row is added.
  f.github.issues.get(12).body = '## DONE WHEN\n\n- [ ] **Audit rows:** the audit lands.\n- [ ] Docs.\n';
  refused(2, 'task #12 row 1: the audit', /the rows of #12 have no numbers yet/);
  f.block(2, 'task #12 row Audit rows: the audit');
  // A label the row form cannot read is never offered.
  f.github.issues.get(12).body = '## DONE WHEN\n\n- [ ] **PR 20: the reader** lands.\n- [ ] Docs.\n';
  assert.throws(() => f.block(2, 'task #12: PR 20: the reader lands first'), error => error.code === 'PATCH_REFUSED' && !/Write/.test(error.message) && /say why without naming a row/.test(error.message));
  f.github.issues.get(2).body = '## DONE WHEN\n\n- [ ] One.\n';
  refused(2, 'task #12 holds row 1: the audit', /the rows of #2 have no numbers yet/);
});

test('red-first (row 392): update says which blocker will not end by itself because of its words, and the form that does', () => {
  const f = fixture();
  const said = (...list) => f.block(2, ...list).note ?? null;
  const line = (named, form) => `${named} will not end by itself once met, as nothing says its other words are no wait. If they only explain, write them behind \`note:\`, such as \`${form}: note: ...\`; a second wait is a blocker of its own.`;
  assert.equal(said('task #12: the audit', 'pr #20: note: the reader', 'waits for the printer'), line('"task #12"', 'task #12'));
  assert.equal(said('task #12: the audit', 'pr #20 holds row 2: and PR 30', 'task #12 row 5: x'), line('"pr #20 holds row 2", "task #12 row 5"', 'pr #20 holds row 2'), 'only what this write adds');
  // What ends by itself, what no form could end, and a write with no blocker: nothing to say.
  assert.deepEqual([said('task #12'), said('task #12 row 5: note: x', 'toolkit 9.9.9'), said('owner #12 after 2026-12-19: picks the colour', 'the printer'), said(), f.update(2, { next_action: 'Controller: go on' }).note ?? null], [null, null, null, null, null]);
  // A wait alone names no row by its own words, whichever rows the awaited page has; a note that names one is still refused.
  assert.equal(said('task #12 holds row 2'), null);
  assert.throws(() => f.block(2, 'task #12: note: the audit rows'), /Write `task #12 row 5: \.\.\.`/);
});

test('red-first (row 438): update says that nothing in a note is waited for, only where the note reads like a condition', () => {
  const f = fixture(), said = (...list) => f.block(2, ...list).note ?? null, word = text => `pr #20: note: ${text}`;
  const line = named => `${named} ends by itself once met: nothing in its \`note:\` is waited for. If those words name something else to wait for, write that as a blocker of its own.`;
  const CONDITIONS = ['the build starts once its removals have landed', 'it follows the final audit and the page', 'waits for the new release to finish', 'the code freeze lands first (INT-TK421-9); then the adapter', 'new features wait until it is complete', 'after the audit', 'the printer has to answer as well', 'needs #30 too', 'not unless the owner agrees'];
  for (const text of CONDITIONS) { assert.equal(said(word(text)), line('"pr #20"'), text); said(); }
  const PLAIN = ['the reader it needs', 'it comes first in the queue', 'old duplicate comments are deleted there', 'its steps are as follows', 'the same file as #30', 'see INT-TK421-77'];
  for (const text of PLAIN) { assert.equal(said(word(text)), null, text); said(); }
  // Each such blocker that this write adds is named, beside one that will not end by itself.
  assert.equal(said(word('once it ships'), 'task #12 row 5: note: must be read', 'toolkit 9.9.9: note: the reader'), line('"pr #20", "task #12 row 5"'));
  const both = said(word('once it ships'), 'toolkit 9.9.8: the reader', 'toolkit 9.9.7: note: then wait for the page');
  assert.match(both, /^"toolkit 9\.9\.8" will not end by itself once met, .* a second wait is a blocker of its own\. "toolkit 9\.9\.7" ends by itself once met: /);
});

test('row 49: a page that could not be read writes nothing and says so', () => {
  const f = fixture();
  f.github.intercept(call => (call.method === 'GET' && /issues\/12$/.test(call.path) ? { status: 502, json: {} } : undefined));
  assert.throws(() => f.block(2, 'task #12 row 5: the audit'), error => error.code === 'BLOCKER_UNCHECKED' && /run the command again/.test(error.message));
  assert.deepEqual(f.docs().get(2).blockers, []);
});

test('readers first (rows 49 and 118): the new forms are written only once min_toolkit reads them; the old ones always', () => {
  const f = fixture({ readers: '3.331.0' });
  for (const text of ['task #12 row 5: the audit', 'task #12 holds row 2: the audit', 'toolkit 99.0.0 holds the owner test: it ships there']) {
    assert.throws(() => f.block(2, text), error => error.code === 'READERS_NOT_READY' && error.message.includes(READERS), text);
  }
  // PR 2211 G2 L3: until the row form can be written, a whole-task blocker that names a row is taken as it always was.
  // Red on 47f6dad: refused with the row form, which the next command refused too.
  for (const text of ['task #12: the schema change lands first', 'task #12: row 5 lands before the final rerun']) {
    f.block(2, text);
    assert.deepEqual(f.docs().get(2).blockers, [text]);
  }
});

test('red-first (row 118): a blocker that holds one row leaves the rest of the task in the pick by its own number, and its line says which part waits', () => {
  const f = fixture();
  f.block(2, 'task #12 row 5 holds row 2: the final rerun waits for the audit');
  f.run();
  assert.deepEqual(f.docs().get(2).private.open_rows, [2, 3]);
  const [status, reason] = f.band(2);
  assert.equal(status, 'NEXT UP');
  assert.match(reason, /; row 2 waits on task #12 row 5$/);
  assert.equal(f.can(2), true);
  assert.deepEqual(state.pickOrder(f.parent(), f.docs(), f.facts()).rows.filter(state.canStart).map(row => row.outcome.issue)[0], 2, 'its number 1 comes first');
  assert.deepEqual(state.blockedTasks(f.parent(), f.docs()), [], 'and it is no blocked task');
  // Row 3 done: nothing but the held row is left, so the task is blocked as a whole.
  f.rows(2, ticked(OWN, 3));
  f.hour();
  assert.deepEqual(f.band(2), ['BLOCKED', 'Blocked: task #12 row 5 holds row 2: the final rerun waits for the audit']);
  assert.equal(f.can(2), false);
  assert.deepEqual(state.blockedTasks(f.parent(), f.docs()).map(entry => [entry.issue, entry.on]), [[2, [12]]]);
  f.rows(12, ticked(AUDIT, 5));
  f.hour();
  assert.deepEqual([f.open('UNBLOCKED'), f.can(2)], [[2], true]);
});

test('red-first (row 118): the write itself counts the rows left, so the row reads right before the next pass; held rows together block', () => {
  const f = fixture();
  f.block(2, 'task #12 holds rows 2, 3: both wait');
  assert.deepEqual([f.docs().get(2).private.open_rows, f.band(2)[0], f.can(2)], [[2, 3], 'BLOCKED', false]);
  f.block(2, 'task #12 row 5 holds row 2: the audit', 'pr #90 holds row 3: the tidy up');
  assert.deepEqual([f.band(2)[0], f.can(2)], ['BLOCKED', false]);
  f.block(2, 'task #12 row 5 holds row 2: the audit');
  assert.equal(f.can(2), true);
  f.block(2);
  assert.equal(Object.hasOwn(f.docs().get(2).private, 'open_rows'), false, 'kept only while a blocker holds rows');
});

test('red-first (row 118): a queued task that waits for one row only is offered, and one blocked by another open task still reads so as a whole (INT-TK421-1759)', () => {
  const f = fixture();
  f.block(4, 'task #12 holds row 2: the audit');
  f.block(5, 'task #12: the schema change lands first', 'task #12 row 6 holds row 2: the docs');
  f.block(3, 'task #12: the schema change lands first', 'task #12 row 6 holds row 2: the docs');
  f.run();
  assert.deepEqual([f.band(4), f.can(4)], [['NEXT UP', 'row 2 waits on task #12'], true]);
  assert.deepEqual([f.band(5), f.can(5)], [['BLOCKED', 'Not started, waits on task #12: the schema change lands first; row 2 waits on task #12 row 6'], false]);
  assert.deepEqual([f.band(3), f.can(3)], [['BLOCKED', 'Blocked: task #12: the schema change lands first; row 2 waits on task #12 row 6'], false]);
});

test('red-first (row 118): one met part blocker beside one that is not is called out, with no UNBLOCKED', () => {
  const f = fixture();
  f.block(2, 'task #12 row 5 holds row 2: the audit', 'task #12 row 6 holds row 3: the docs');
  f.run();
  assert.deepEqual(f.open('BOARD_ROW_STALE'), []);
  f.rows(12, ticked(AUDIT, 5));
  const report = f.hour();
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BOARD_ROW_STALE')], [[], [2]]);
  assert.match(report.findings.find(entry => entry.code === 'BOARD_ROW_STALE').detail, /it still lists task #12 row 5 holding row 2, which is met: remove that blocker/);
});

test('red-first (row 118): a held owner test stays off the owner\'s list until its blocker goes; other work on the task goes on', () => {
  const f = fixture();
  const head = '2'.repeat(40);
  f.mutate(2, doc => ({ uat: { ...doc.uat, state: 'PENDING', at_head: head }, private: { ...doc.private, agent_uat: { state: 'PASSED', at_head: head, evidence: 'evidence/uat.md' } } }));
  f.run();
  assert.equal(f.owedOwner(2).length, 1, 'the test is the owner\'s now');
  f.block(2, 'toolkit 99.0.0 holds the owner test: the fix ships there');
  f.run();
  assert.deepEqual(f.owedOwner(2), []);
  assert.deepEqual([f.band(2)[0], f.can(2)], ['NEXT UP', true]);
  assert.match(f.band(2)[1], /the owner test waits on toolkit 99\.0\.0$/);
  // Every open row held, and the test not: the test is still the owner's, and no build is offered.
  f.block(2, 'task #12 holds rows 2, 3: both wait');
  assert.equal(f.owedOwner(2).length, 1);
  assert.equal(f.can(2), false);
  assert.match(f.band(2)[1], /^Owner: UAT.* owed; Blocked: task #12 holds rows 2, 3: both wait$/);
  // Every row done: only the held test is left.
  f.rows(2, ticked(OWN, 2, 3));
  f.block(2, 'task #12 holds the owner test: it needs the audit');
  f.hour();
  assert.deepEqual([f.band(2), f.owedOwner(2), f.can(2)], [['BLOCKED', 'Blocked: task #12 holds the owner test: it needs the audit'], [], false]);
  // PR 2211 G2 L4: the sign-off line says the test waits, never that it is the owner's now. Red on 47f6dad.
  f.block(2, 'toolkit 99.0.0 holds the owner test: the fix ships there');
  f.hour();
  assert.deepEqual([f.band(2), f.owedOwner(2)], [['WORKING · IN PROGRESS', 'Sign-off due: the owner test waits on toolkit 99.0.0'], []]);
  f.block(2, 'toolkit 99.0.0: the next part ships there', 'toolkit 99.0.0 holds the owner test: the fix ships there');
  f.hour();
  assert.deepEqual([f.band(2)[1].replace(/; quiet since .*$/, ''), f.owedOwner(2)], ['Sign-off due: Release 99.0.0; the owner test waits on toolkit 99.0.0', []]);
  // Met: the test is ready once the controller takes the blocker off, and no line asks for the close meanwhile.
  f.github.addComment(3, { body: 'TEST-9 OWNER-DECISION: go\n---\n- owner' });
  f.block(2, `owner #3 after ${new Date(f.github.clock).toISOString().slice(0, 10)} holds the owner test: they said when`);
  f.hour();
  assert.deepEqual([f.open('UNBLOCKED'), f.owedOwner(2)], [[2], []]);
  assert.deepEqual(f.band(2).map(cell => cell.replace(/; quiet since .*$/, '')), ['WORKING · IN PROGRESS', `Sign-off due: the owner test is ready: owner #3 after ${new Date(f.github.clock).toISOString().slice(0, 10)} met`]);
  f.block(2);
  f.hour();
  assert.equal(f.owedOwner(2).length, 1, 'the blocker is gone');
});

test('rows 49 and 118: a loop is followed by row, so waits on different rows of each other are none and two rows that wait on each other are one', () => {
  const f = fixture();
  f.block(2, 'task #3 row 3 holds row 2: after its tidy up');
  f.block(3, 'task #2 row 3 holds row 2: after its tidy up');
  f.run();
  assert.deepEqual([f.open('BLOCKER_LOOP'), f.can(2), f.can(3)], [[], true, true]);
  f.block(3, 'task #2 row 2 holds row 3: after its rerun');
  f.hour();
  assert.deepEqual(f.open('BLOCKER_LOOP'), [2]);
  assert.deepEqual(f.open('BLOCKER_WHOLE_TASK'), []);
});

test('the reader of the new forms is default-deny: a near miss is free text, which holds the whole task and is never met', () => {
  const { blockerWait, laneWait } = blockers;
  assert.deepEqual(blockerWait('task #12 row 5: a'), { kind: 'task', target: 12, row: '5' });
  assert.deepEqual(blockerWait('task #12 row PR 2207 G2 L1 holds rows 5, 6: a'), { kind: 'task', target: 12, row: 'PR 2207 G2 L1', holds: { rows: [5, 6] } });
  assert.deepEqual(blockerWait('owner #3 after 2026-12-19 holds the owner test: a'), { kind: 'owner', target: 3, after: '2026-12-19', holds: { owner_test: true } });
  for (const text of ['task #12 row : a', 'task #12 row  5: a', 'task #12 row 5 : a', 'task #12 row 5:a', 'task #12 rows 5: a', 'Task #12 row 5: a', 'task #12 row 5\u200b: a',
    'task #12 holds row 05: a', 'task #12 holds rows 5,6: a', 'task #12 holds rows 5, 5: a', 'task #12 holds row: a', 'task #12 holds owner test: a', 'task #12 holds the owner test and row 5: a',
    'task #12 row 5 holds everything: a', 'task #12 row 5 holds row 2 holds row 3: a', 'pr #12 row 5: a', 'toolkit 3.1.0 row 5: a', 'holds row 5: a', `task #12 row ${'x'.repeat(130)}: a`]) {
    assert.equal(blockerWait(text), null, text);
    assert.equal(blockers.checkBlocker(text, {}, () => 0).result, 'unreadable', text);
  }
  // A row of the task itself is the lane's own wait, as the task is; so is a slot wait in either new form.
  assert.equal(laneWait('task #2 row 3: first', { issue: 2, parent: 1 }), true);
  assert.equal(laneWait('task #12 row 5 holds row 2: build slots are full', { issue: 2, parent: 1 }), true);
});
