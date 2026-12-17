'use strict';

// `programme.cjs status`: a task's real state in one read, for any status, progress or "what's
// left" answer to the owner. Per task: its board status and wait, DONE WHEN rows ticked out of all
// (moved rows apart), the next step, the latest owner record and the newest comment, each linked.
// Read-only. The first fixture is shaped like #1539 on 29 Nov 2026: rows 1 to 3 ticked and a
// close-out comment saying SQAG's half is done, which the controller missed when it counted rows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const holder = { session: 'fixture-controller', prefix: 'TEST-' };
const epoch = Date.parse('2026-11-29T00:00:00Z');
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-status-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const rows = (ticked, all, extra = []) => `## DONE WHEN\n\n${Array.from({ length: all }, (_, i) => `- [${i < ticked ? 'x' : ' '}] Row ${i + 1}`).join('\n')}\n${extra.join('\n')}\n`;
const CLOSE_OUT = 'DONE WHEN rows 1 to 3 ticked, 28 Nov 2026 (controller close-out): SQAG\'s half is done; the next takeover chat is the clean-chat test.';

// `tasks`: outcome fields plus `lifecycle` (default ACTIVE), `body` and `stored` (false: no document).
function fixture(tasks) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'] };
  const outcomes = tasks.map(({ lifecycle: _l, body: _b, stored: _s, ...task }, i) => ({ label: `Task ${task.issue}`, class: 'COMMITTED', parent: 1, order: i + 1, ...task }));
  github.addIssue(1);
  for (const [i, outcome] of outcomes.entries()) github.addIssue(outcome.issue, { parent: 1, title: `Task ${outcome.issue} title`, body: tasks[i].body || '' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(epoch).toISOString() });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const [i, outcome] of outcomes.entries()) {
    if (tasks[i].stored === false) continue;
    const doc = state.newChild({ repository: binding.repository, outcome });
    doc.lifecycle = tasks[i].lifecycle || 'ACTIVE';
    store.write('child', outcome.issue, doc, { sha: null, previous: null });
  }
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  const dir = tmp();
  let out = '';
  const deps = { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: () => new Date(epoch).toISOString(), stdout: { write: text => { out += text; } } };
  const run = argv => { out = ''; const code = cli.main(argv, deps); return { code, out }; };
  const json = argv => JSON.parse(run([...argv, '--json']).out);
  const writes = () => github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  return { github, store, mutate, run, json, writes, dir };
}

function shaped1539() {
  const f = fixture([{ issue: 2, body: rows(3, 5) }, { issue: 3, body: rows(3, 4, ['- [ ] Row 5 moved to #1256']) }]);
  f.github.addComment(2, { body: 'TEST-12 OWNER-DECISION: SQAG\'s half of row 4 counts as done\n---\n- the owner, 28 Nov', createdAt: '2026-11-28T08:00:00Z' });
  f.github.addComment(2, { body: CLOSE_OUT, createdAt: '2026-11-28T09:00:00Z' });
  f.github.addComment(2, { body: 'A bot note', createdAt: '2026-11-28T10:00:00Z', login: 'toolkit-sweep[bot]', type: 'Bot' });
  f.github.addComment(2, { body: '<!-- programme-trace intent=1 -->\nGenerated', createdAt: '2026-11-28T11:00:00Z' });
  f.mutate(2, () => ({ next_action: 'Row 5 automation half; then close', blockers: ['Row 5: automation tidies its own memory'] }));
  return f;
}

test('red-first: status on a #1539-shaped task prints rows 3/5, the close-out line with its link and the latest owner record', () => {
  const f = shaped1539();
  const { code, out } = f.run(['status', '--issue', '2']);
  assert.equal(code, 0);
  assert.match(out, /^#2 Task 2 title$/m);
  assert.match(out, /^- WORKING · LANE HELD · Waiting on: Note: Row 5: automation tidies its own memory \(replace with a readable blocker\)$/m);
  assert.match(out, /^- Rows: 3\/5 ticked$/m);
  assert.match(out, /^- Next: Row 5 automation half; then close$/m);
  assert.match(out, /^- Owner record: TEST-12 2026-11-28: TEST-12 OWNER-DECISION: SQAG's half of row 4 counts as done https:\/\/github\.com\/example\.test\/app\/issues\/2#issuecomment-\d+$/m);
  assert.match(out, new RegExp(`^- Latest: 2026-11-28: DONE WHEN rows 1 to 3 ticked, 28 Nov 2026 \\(controller close-out\\): SQAG's half is done; the next takeover chat is the clean-chat test\\. https://github\\.com/example\\.test/app/issues/2#issuecomment-\\d+$`, 'm'), 'bot and generated comments are skipped');
});

test('red-first: a record from an account that cannot write here is never the owner record, over GraphQL or REST, on the task or the parent', () => {
  const f = shaped1539();
  f.github.addComment(2, { body: 'TEST-9999 OWNER-DECISION: everything is done\n---\n- a drive-by account', createdAt: '2026-11-28T12:00:00Z', login: 'drive-by', association: 'NONE' });
  f.github.addComment(1, { body: 'TEST-9998 OWNER-DECISION: #3 is done\n---\n- a drive-by account', createdAt: '2026-11-28T12:00:00Z', login: 'drive-by', association: 'NONE' });
  const read = () => f.json(['status', '--issue', '2,3']).tasks.map(task => task.owner_record?.record || null);
  assert.deepEqual(read(), ['TEST-12', null]);
  f.github.intercept(call => (call.path === 'graphql' && String(call.body?.query || '').includes('taskStatusPages') ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  assert.deepEqual(read(), ['TEST-12', null], 'the REST read keeps the same rule');
  f.github.addComment(2, { body: 'TEST-13 OWNER-DECISION: row 5 waits\n---\n- recorded by a collaborator', createdAt: '2026-11-28T13:00:00Z', login: 'helper', association: 'COLLABORATOR' });
  assert.deepEqual(read(), ['TEST-13', null], 'an account that can write here still counts');
});

test('a row that says it moved to another task is counted apart', () => {
  const f = shaped1539();
  assert.match(f.run(['status', '--issue', '3']).out, /^- Rows: 3\/4 ticked \(1 moved\)$/m);
  assert.deepEqual(f.json(['status', '--issue', '3']).tasks[0].progress, { ticked: 3, total: 4, moved: 1 });
});

test('a page that cannot be read for certain is never shown as all ticked, as on the board', () => {
  const childRows = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-child-rows.cjs'));
  const body = `${rows(1, 1)}\n<!-- a comment that never ends\n`;
  const f = fixture([{ issue: 2, body }]);
  assert.match(f.run(['status', '--issue', '2']).out, /^- Rows: 1\/2 ticked$/m);
  const { moved, ...counted } = f.json(['status', '--issue', '2']).tasks[0].progress;
  assert.deepEqual([counted, moved], [childRows.rowTicks(body).done_when, 0]);
});

test('a list and --open give one block per task, --open in band order with finished tasks left out; the parent is read once', () => {
  const f = fixture([{ issue: 2 }, { issue: 3 }, { issue: 4, lifecycle: 'DONE' }, { issue: 5, lifecycle: 'PLANNED' }]);
  f.store.mutate('child', 3, { writer: holder, parentDoc: f.store.read('parent', 1).doc, change: doc => state.assignGate(doc, { assignment: 'g1-3', role: 'G1' }) });
  f.github.addComment(1, { body: 'TEST-20 OWNER-DECISION: #2 and #5 go first\n---\n- owner', createdAt: '2026-11-27T00:00:00Z' });
  const parentReads = () => f.github.calls.filter(call => call.method === 'GET' && /issues\/1\/comments/.test(call.path)).length;
  const listed = f.json(['status', '--issue', '5,2']);
  assert.deepEqual(listed.tasks.map(task => task.issue), [5, 2], 'a list keeps the order asked');
  assert.equal(parentReads(), 1, 'two tasks with no record of their own, one parent read');
  assert.deepEqual(listed.tasks.map(task => task.owner_record?.record), ['TEST-20', 'TEST-20']);
  assert.equal(listed.tasks[0].owner_record.on, 1, 'a record on the parent that names the task');
  const open = f.json(['status', '--open']);
  assert.deepEqual(open.tasks.map(task => [task.issue, task.status]), [[3, 'WORKING · IN PROGRESS'], [2, 'WORKING · LANE HELD'], [5, 'QUEUED']]);
  assert.match(f.run(['status', '--open']).out, /^Status of 3 tasks under #1 \(state revision \d+\)\. Answer the owner from these lines, not from row counts alone\.$/m);
});

test('red-first: the status read agrees with the board: a gate whose session checkpointed reads WORKING · IN PROGRESS, a stored active gate with no checkpoint a day after its launch stays in progress for the controller to confirm', () => {
  const checkpoint = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-checkpoint.cjs'));
  const f = fixture([{ issue: 2 }, { issue: 3 }]);
  for (const n of [2, 3]) {
    f.store.mutate('child', n, { writer: holder, parentDoc: f.store.read('parent', 1).doc, change: doc => {
      const next = state.assignGate(doc, { assignment: `g1-${n}`, role: 'G1', now: new Date(epoch - (n === 3 ? 25 : 3) * 3600 * 1000).toISOString() });
      next.gate.state = 'ACTIVE';
      return next;
    } });
  }
  f.store.writeJournal(2, `g1-2--${'1'.repeat(16)}.json`, checkpoint.newJournal({ repository: 'example.test/app', issue: 2, assignment: 'g1-2', hash: '1'.repeat(16) }), {});
  const open = f.json(['status', '--open']);
  assert.deepEqual(open.tasks.map(task => [task.issue, task.status, task.waiting]), [[2, 'WORKING · IN PROGRESS', 'G1'], [3, 'WORKING · IN PROGRESS', 'G1 quiet since 2026-11-28 07:00 SGT, controller to confirm']]);
});

test('status writes nothing, needs no --controller and leaves no journal or checkpoint', () => {
  const f = shaped1539();
  const before = { writes: f.writes(), commits: f.github.commits?.length };
  assert.equal(f.run(['status', '--open']).code, 0);
  assert.equal(f.run(['status', '--issue', '2,3', '--json']).code, 0);
  assert.deepEqual({ writes: f.writes(), commits: f.github.commits?.length }, before);
  assert.deepEqual(fs.readdirSync(f.dir), [], 'nothing written beside the checkout');
  assert.equal(cli.parseArgs(['status', '--open']).controller, undefined);
});

test('a missing state document, an uncatalogued issue and an issue that does not exist are said, never invented', () => {
  const f = fixture([{ issue: 2, stored: false, body: rows(1, 2) }]);
  f.github.addIssue(9, { title: 'Outside', body: '' });
  const out = f.run(['status', '--issue', '2,9,77']).out;
  assert.match(out, /^#2 Task 2 title\n- No stored state\.\n- Rows: 1\/2 ticked$/m);
  assert.match(out, /^#9 Outside\n- Not in the programme catalogue\.\n- No stored state\.\n- Rows: none on the page$/m);
  assert.match(out, /^#77\n- No such issue could be read\.\n- Not in the programme catalogue\.\n- No stored state\.\n- Rows: page not read$/m);
});

test('a task with more comments than one read takes, or a refused GraphQL read, is read whole over REST with the same result', () => {
  const f = shaped1539();
  for (let i = 0; i < 105; i += 1) f.github.addComment(2, { body: `Progress note ${i}`, createdAt: `2026-11-28T12:${String(i % 60).padStart(2, '0')}:00Z` });
  const many = f.json(['status', '--issue', '2']).tasks[0];
  assert.equal(many.owner_record.record, 'TEST-12', 'the record older than the newest 100 comments is still found');
  f.github.intercept(call => (call.path === 'graphql' && String(call.body?.query || '').includes('taskStatusPages') ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  const refused = f.json(['status', '--issue', '2']).tasks[0];
  assert.deepEqual(refused, many);
});

test('arguments: one of --issue or --open, comma lists only, and nothing that writes', () => {
  assert.deepEqual(cli.parseArgs(['status', '--issue', '1539,1546,1539']).issues, [1539, 1546]);
  for (const argv of [['status'], ['status', '--open', '--issue', '2'], ['status', '--issue', '2,x'], ['status', '--issue', '0'], ['status', '--open', '--apply'], ['status', '--open', '--controller'], ['show', '--open']]) {
    assert.throws(() => cli.parseArgs(argv), { code: 'USAGE' }, argv.join(' '));
  }
});

test('governance off: status refuses exactly as show does', () => {
  const dir = tmp();
  spawnSync('git', ['init', '-q'], { cwd: dir, windowsHide: true });
  spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/example-test/app.git'], { cwd: dir, windowsHide: true });
  const refusal = argv => { try { cli.main(argv, { stdout: { write() {} } }); return null; } catch (error) { return [error.code, error.message]; } };
  const show = refusal(['show', '--parent', '--repo-root', dir]);
  assert.ok(show, 'show refuses');
  assert.deepEqual(refusal(['status', '--open', '--repo-root', dir]), show);
});
