'use strict';

// Blocked tasks are rechecked on every sweep pass and at the controller's turn end (INT-TK421-1425).
// A blocker written in a readable clause (task #n:, pr #n:, toolkit x.y.z:, owner #n after date:)
// goes with the pass that reads what it names as true; one whose task was closed as not planned, or that waits on the owner,
// raises UNBLOCKED instead; an unreadable one comes back as BLOCKED_RECHECK every
// day for a hand recheck. The first fixture is shaped like #1546 on 29 Nov 2026: G2 interrupted,
// merged, waiting on #1592. Driven through the real reconcile pass on the in-memory GitHub.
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
const HOUR = 3600 * 1000;
const epoch = Date.parse('2026-11-29T00:00:00Z');
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const blockers = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-blockers.cjs'));

// Task #2 is shaped like #1546 (started, no live gate) with `list` as its blockers; #3 never started.
function fixture(list, { queuedBlockers = [], readers = true } = {}) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 1, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: ['validate'], ...(readers ? { min_toolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE } : {}) };
  const outcomes = [2, 3].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 1, order: i + 1 }));
  github.addIssue(1);
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 1 });
  github.addIssue(1592, { title: 'Outside task' });
  let now = epoch;
  const clock = () => new Date(now).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now: clock });
  store.write('parent', 1, state.claimDocument(state.newParent({ repository: binding.repository, parentIssue: 1, outcomes }), holder, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository: binding.repository, outcome }), { sha: null, previous: null });
  const mutate = (n, change) => store.mutate('child', n, { writer: holder, parentDoc: store.read('parent', 1).doc, change: doc => ({ ...doc, ...change(doc) }) });
  github.addPr(1579, { head: SHA, body: 'Refs #2', merged: true, mergedAt: new Date(epoch - HOUR).toISOString() });
  mutate(2, doc => ({ ...state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 1579 } }, { assignment: 'g2-2-a', role: 'G2' }), { reason: 'stopped' }), blockers: list }));
  mutate(3, () => ({ blockers: queuedBlockers }));
  const pass = () => new state.Reconciler({ store, binding, writer: state.refreshWriter(store.read('parent', 1).doc), refreshFacts: true,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock });
  // The holder's own reconcile (no refresh facts): one task with `issue`, else the whole parent.
  const holderRun = (issue = null) => new state.Reconciler({ store, binding, writer: holder, refreshFacts: false,
    reader: new state.ProgrammeGraphReader({ transport: github, repository: binding.repository }),
    mutator: new state.GitHubMutator({ transport: github, repository: binding.repository }), toolkitVersion: '3.55.1', now: clock }).run({ apply: true, issue });
  const parent = () => store.read('parent', 1).doc;
  const open = code => state.openFindings(parent().attention || []).filter(entry => entry.code === code).map(entry => entry.issue);
  let version = null;
  github.intercept(call => (call.method === 'GET' && call.path.endsWith('/contents/repo/contracts/toolkit-local-bridge/version.json') && call.path.includes(github.repository)
    ? (version ? { status: 200, json: { content: Buffer.from(JSON.stringify({ version })).toString('base64') } } : { status: 404, json: {} }) : undefined));
  const close = (n, reason = 'completed') => Object.assign(github.issues.get(n), { state: 'closed', state_reason: reason, closed_at: clock() });
  const list_ = n => store.read('child', n).doc.blockers;
  // The status a read of the board shows now (no gate here is live, so no journal is read).
  const status = n => { const docs = new Map([2, 3].map(issue => [issue, store.read('child', issue).doc])); return state.statusCell(parent().outcomes.find(outcome => outcome.issue === n), docs.get(n), state.boardFacts(parent(), docs, { now: clock() })); };
  const waiting = n => { const docs = new Map([2, 3].map(issue => [issue, store.read('child', issue).doc])); return state.waitingCell(parent().outcomes.find(outcome => outcome.issue === n), docs.get(n), state.boardFacts(parent(), docs, { now: clock() })); };
  return { github, binding, store, mutate, run: () => pass().run({ apply: true }), holderRun, parent, open, close, left: list_, time: ms => { now = ms; }, setVersion: value => { version = value; }, clock, status, waiting };
}

test('red-first: a #1546-shaped task blocked on `task #1592: ...` raises UNBLOCKED once #1592 closes as not planned, and not before', () => {
  const f = fixture(['task #1592: automation reruns setup on its own PC once 1592 lands']);
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], '#1592 is still open');
  assert.equal(f.status(2), 'BLOCKED');
  f.close(1592, 'not_planned');
  f.time(epoch + HOUR); const report = f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2]);
  assert.deepEqual([f.status(2), f.waiting(2)], ['UNBLOCKED', 'Ready: task #1592 met'], 'met: ready for the next free lane');
  assert.equal(state.FINDING_CODES.UNBLOCKED.queue, true, 'a work-queue finding: the controller resumes the task');
  assert.match(report.findings.find(entry => entry.code === 'UNBLOCKED').detail, /every blocker it lists is met now: "task #1592: automation reruns/);
  // Once the controller removes the met blockers, the finding resolves.
  f.mutate(2, () => ({ blockers: [] }));
  f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), []);
});

// #1808 row 395: a freed task holds no lane, whatever freed it, so UNBLOCKED's step says when a free one comes to it.
test('red-first (#1808 row 395): UNBLOCKED resumes a task when a free lane comes to it, whatever it waited on', () => {
  assert.equal(state.FINDING_CODES.UNBLOCKED.next_action, 'Controller: every blocker it lists is met. The pass left these to judge (the owner or a day, a task closed as not completed, the lane\'s own wait): remove them with update --patch and resume it when a free lane comes to it: after a finished pull request to land and before new work, by queue number');
});

test('`pr #n:` is met when the PR merges', () => {
  const f = fixture(['pr #1600: the governance setup step lands']);
  f.github.addPr(1600, { head: 'b'.repeat(40), body: 'Refs #9' });
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), []);
  assert.equal(f.left(2).length, 1);
  Object.assign(f.github.prs.get(1600), { merged: true, state: 'MERGED', mergedAt: f.clock() });
  f.time(epoch + HOUR); f.run();
  assert.deepEqual([f.left(2), f.open('UNBLOCKED')], [[], []], 'the pass took it out');
});

test('`toolkit x.y.z:` is met when main\'s version reaches it; a repository with no version file reads it as unreadable', () => {
  const f = fixture(['toolkit 3.213.4: the account copy ships the fix']);
  f.run();
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKED_RECHECK')], [[], [2]], 'no version file here: a hand recheck');
  f.setVersion('3.213.3'); f.time(epoch + HOUR); f.run();
  assert.deepEqual([f.left(2).length, f.open('UNBLOCKED'), f.open('BLOCKED_RECHECK')], [1, [], []]);
  f.setVersion('3.213.4'); f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual([f.left(2), f.open('UNBLOCKED')], [[], []]);
});

test('`owner #n after date:` is met by an owner record on #n dated that day or later', () => {
  const f = fixture(['owner #2 after 2026-11-29: the owner picks the merge order']);
  f.github.addComment(2, { body: 'TEST-30 OWNER-DECISION: an older pick\n---\n- owner', createdAt: '2026-11-28T10:00:00Z' });
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], 'a record before that day does not count');
  f.github.addComment(2, { body: 'TEST-31 OWNER-DECISION: merge order picked\n---\n- owner', createdAt: '2026-11-29T09:00:00Z' });
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2]);
});

test('red-first: a record from an account that cannot write here meets no `owner #n after` blocker, in the sweep or at the turn end; one from a collaborator does', () => {
  const f = fixture(['owner #2 after 2026-11-29: the owner picks the merge order']);
  // The repository is public: any account can post a comment that reads like an owner record.
  f.github.addComment(2, { body: 'TEST-9999 OWNER-DECISION: go ahead\n---\n- a drive-by account', createdAt: '2026-11-29T09:00:00Z', login: 'drive-by', association: 'NONE' });
  f.github.addComment(2, { body: 'TEST-9998 SCOPE-CONFIRMED: go ahead\n---\n- a contributor', createdAt: '2026-11-29T09:30:00Z', login: 'contributor', association: 'CONTRIBUTOR' });
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], 'the sweep decides nothing from them');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocker-forged-')); temps.push(dir);
  let out = '';
  const deps = { transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: '3.55.1',
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: f.clock, stdout: { write: text => { out += text; } } };
  assert.equal(cli.main(['status', '--turn-end', '--json'], deps), 0);
  assert.deepEqual(JSON.parse(out).blocked.map(task => [task.issue, task.unblocked, task.entries.map(entry => entry.result)]), [[2, false, ['unmet']]], 'nor the turn-end read');
  f.github.addComment(2, { body: 'TEST-31 OWNER-DECISION: merge order picked\n---\n- owner', createdAt: '2026-11-29T10:00:00Z', login: 'helper', association: 'COLLABORATOR' });
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2], 'an account that can write here still decides');
});

test('the day an owner record counts from is its UTC day: 07:30 in Singapore on the 29th is the 28th', () => {
  const f = fixture(['owner #2 after 2026-11-29: the owner picks the merge order']);
  f.github.addComment(2, { body: 'TEST-30 OWNER-DECISION: picked early\n---\n- owner', createdAt: '2026-11-28T23:30:00Z' });
  f.github.addComment(2, { body: 'TEST-32 OWNER-DECISION: picked early, local time\n---\n- owner', createdAt: '2026-11-29T07:30:00+08:00' });
  f.github.addComment(2, { body: 'TEST-33 OWNER-DECISION: no time\n---\n- owner', createdAt: '' });
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], 'each was made on 28 Nov UTC, or at no readable time');
  assert.deepEqual(['2026-11-28T23:30:00Z', '2026-11-29T07:30:00+08:00', '2026-11-29T00:00:00Z', '', 'undated'].map(blockers().utcDay), ['2026-11-28', '2026-11-28', '2026-11-29', '', '']);
  f.github.addComment(2, { body: 'TEST-34 OWNER-DECISION: picked\n---\n- owner', createdAt: '2026-11-29T00:00:00Z' });
  f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2]);
});

test('one met entry beside a free-text one: no UNBLOCKED, and BLOCKED_RECHECK names the free text', () => {
  const f = fixture(['task #1592: setup lands', 'Waits on the automation PC usage reset']);
  f.close(1592, 'not_planned');
  const report = f.run();
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKED_RECHECK')], [[], [2]]);
  assert.match(report.findings.find(entry => entry.code === 'BLOCKED_RECHECK').detail, /no check can read "Waits on the automation PC usage reset"; the rest: task 1592 met/);
  assert.equal(state.FINDING_CODES.BLOCKED_RECHECK.ack_max_hours, 24);
});

test('a task never started raises neither, whatever its blockers say', () => {
  const f = fixture([], { queuedBlockers: ['task #1592: setup lands', 'free text'] });
  f.close(1592, 'not_planned');
  f.run();
  assert.equal(f.status(3), 'BLOCKED');
  assert.deepEqual([f.open('UNBLOCKED'), f.open('BLOCKED_RECHECK')], [[], []]);
});

test('a pass that could not read what a blocker names decides nothing: no UNBLOCKED, and an open one is kept as it stands', () => {
  const f = fixture(['task #1592: setup lands']);
  let failing = true;
  f.github.intercept(call => (failing && call.method === 'GET' && /issues\/1592$/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  f.close(1592, 'not_planned');
  f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [], 'an unread fact never unblocks');
  failing = false; f.time(epoch + HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2]);
  failing = true; f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual(f.open('UNBLOCKED'), [2], 'kept, not resolved, while the read fails');
});

test('an acknowledged BLOCKED_RECHECK is called out again after a day', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.run();
  const entry = f.parent().attention.find(item => item.code === 'BLOCKED_RECHECK');
  const now = new Date(epoch + HOUR).toISOString();
  assert.throws(() => state.answerFinding(f.parent(), { id: entry.id, state: 'acknowledged', next: 'checked by hand', due: new Date(epoch + 26 * HOUR).toISOString(), now }), /at most 24 hours/);
  const acked = state.answerFinding(f.parent(), { id: entry.id, state: 'acknowledged', next: 'checked by hand', due: new Date(epoch + 25 * HOUR).toISOString(), now });
  assert.equal(state.netCallout(acked.attention, epoch + 2 * HOUR).entries.filter(item => item.code === 'BLOCKED_RECHECK').length, 0, 'quiet while acknowledged');
  assert.deepEqual(state.netCallout(acked.attention, epoch + 26 * HOUR).entries.filter(item => item.code === 'BLOCKED_RECHECK').map(item => item.state), ['overdue'], 'back after the day');
});

test('the reader is default-deny: hostile shapes, look-alikes and near misses are unreadable, never met', () => {
  const { blockerWait } = blockers();
  assert.deepEqual(blockerWait('task #1592: setup lands'), { kind: 'task', target: 1592 });
  assert.deepEqual(blockerWait('pr #1600: lands'), { kind: 'pr', target: 1600 });
  assert.deepEqual(blockerWait('toolkit 3.213.4: ships'), { kind: 'toolkit', target: '3.213.4' });
  assert.deepEqual(blockerWait('owner #1599 after 2026-11-29: picks'), { kind: 'owner', target: 1599, after: '2026-11-29' });
  const near = ['task #1592 closed', 'Task #1592: x', '#1592: x', 'task  #1592: x', 'task #01592: x', 'task #1592:x', 'task #1592: ', 'task #0: x', 'pr #1600 : x',
    'owner #2 after 2026-02-30: x', 'owner #2 after 2026-11-29 x', 'owner #2: x', 'toolkit 3.213: x', 'toolkit v3.213.4: x', 'toolkit 03.213.4: x', ' task #1592: x',
    `t${String.fromCodePoint(0x0430)}sk #1592: x`, `task #${String.fromCodePoint(0xff11)}592: x`, `task #1592${String.fromCodePoint(0xff1a)} x`, `task #1592: x${String.fromCodePoint(0x2028)}pr #1: y`,
    `task #1592: x${String.fromCodePoint(0x200b)}`, `${String.fromCodePoint(0xfeff)}task #1592: x`, 'task #1592: x'.repeat(60), null, 42];
  for (const text of near) assert.equal(blockerWait(text), null, JSON.stringify(text));
  hostile.expectDefaultDeny(assert, text => blockerWait(text) !== null, hostile.cases(hostile.FAMILIES, ['text']));
  hostile.expectDefaultDeny(assert, text => blockerWait(text) !== null, hostile.variants('task #1592: setup lands\npr #1600: a second clause on a hidden line').map(variant => ({ ...variant, family: 'line-breaks' })));
});

test('status --turn-end rechecks each blocked task live, `toolkit` against the installed copy, and writes nothing', () => {
  const f = fixture(['toolkit 3.213.4: the account copy ships the fix', 'task #1592: setup lands']);
  f.close(1592, 'not_planned');
  f.run();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocker-turn-end-')); temps.push(dir);
  let out = '';
  const deps = installed => ({ transport: f.github, binding: f.binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: dir, toolkitVersion: installed,
    lockFile: path.join(dir, 'pass.lock'), attentionDir: path.join(dir, 'attention'), stateCheckpointDir: path.join(dir, 'checkpoints'),
    environment: {}, now: f.clock, stdout: { write: text => { out += text; } } });
  const writes = () => f.github.calls.filter(call => call.method !== 'GET' && call.path !== 'graphql').length;
  const before = writes();
  out = ''; assert.equal(cli.main(['status', '--turn-end', '--json'], deps('3.213.3')), 0);
  const below = JSON.parse(out);
  assert.deepEqual(below.blocked.map(task => [task.issue, task.unblocked, task.entries.map(entry => entry.result)]), [[2, false, ['unmet', 'met']]]);
  assert.equal(below.installed, '3.213.3');
  out = ''; cli.main(['status', '--turn-end'], deps('3.213.4'));
  assert.match(out, /^Turn-end check of #1 \(state revision \d+\); installed Toolkit: 3\.213\.4\.$/m);
  assert.match(out, /^#2 BLOCKED: UNBLOCKED: the next pass takes its blockers out; remove one it leaves by hand and resume it when a free lane comes to it: after a finished pull request to land and before new work, by its own queue number\n- met: toolkit 3\.213\.4: the account copy ships the fix\n- met: task #1592: setup lands$/m);
  assert.match(out, /^Open findings to answer: BOARD_ROW_STALE #2, BLOCKED_RECHECK #2$/m, 'the sweep, with no version file here, asked for a hand recheck');
  assert.equal(writes(), before, 'read-only');
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('red-first: the parent comments a sweep reads from its read cache carry who wrote them, so a cached owner record still meets `owner #n after`', () => {
  const { ReadCache, SCHEMA } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-read-cache.cjs'));
  const history = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/decision-history.cjs'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recheck-cache-'));
  temps.push(dir);
  const lock = path.join(dir, 'pass.lock');
  const record = { id: 101, user: { login: 'owner', type: 'User' }, body: 'TEST-41 OWNER-DECISION: ship slice 3\n---\n- owner', created_at: '2026-11-29T10:00:00Z' };
  const cached = (schema, comments) => {
    fs.writeFileSync(`${lock}.reads`, JSON.stringify({ schema, repository: 'example.test/app', parent: 1, discussion: { bookmark: '2026-11-30T00:00:00Z', comments } }) + '\n');
    return new ReadCache({ file: lock, lock: null, repository: 'example.test/app', parent: 1 }).discussion;
  };
  // A copy an older build saved (no author_association) is not built on: the next pass reads in full.
  assert.equal(cached('toolkit.programme-read-cache.v1', [record]), null, 'an older copy is read in full again');
  assert.equal(cached(SCHEMA, [record]), null, 'a copy whose comments do not say who wrote them is read in full again');
  const kept = cached(SCHEMA, [{ ...record, author_association: 'OWNER' }]);
  assert.ok(kept, 'a copy from this build is built on');
  const facts = new (blockers().BlockerFacts)({ request: () => ({ status: 500 }), repository: 'example.test/app', prefix: 'TEST-', history,
    readComments: () => { throw new Error('not read: the pass holds the parent comments'); }, comments: new Map([[1, kept.comments]]) });
  assert.equal(blockers().recheck(['owner #1 after 2026-11-29: the owner says go'], facts, () => 0).unblocked, true, 'the cached owner record meets the blocker');
});

// #1671 row 5: a blocker naming a pull request that was closed unmerged can never be met. Before, it
// read unmet for ever with nothing said.
test('red-first: a `pr #n:` blocker whose PR closed unmerged raises BLOCKER_DEAD naming it, never UNBLOCKED', () => {
  const f = fixture(['pr #1601: the schema change lands first']);
  f.github.addPr(1601, { head: 'c'.repeat(40), body: 'Refs #9' });
  f.run();
  assert.deepEqual([f.open('BLOCKER_DEAD'), f.open('UNBLOCKED')], [[], []], 'open: still unmet');
  Object.assign(f.github.prs.get(1601), { state: 'CLOSED' });
  f.time(epoch + HOUR); const report = f.run();
  assert.deepEqual([f.open('BLOCKER_DEAD'), f.open('UNBLOCKED')], [[2], []]);
  assert.match(report.findings.find(entry => entry.code === 'BLOCKER_DEAD').detail, /closed unmerged, so this can never be met: "pr #1601: the schema change lands first"/);
  assert.equal(state.FINDING_CODES.BLOCKER_DEAD.queue, true, 'a work-queue finding: rewrite or remove the blocker');
  f.mutate(2, () => ({ blockers: [] }));
  f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual(f.open('BLOCKER_DEAD'), [], 'it resolves once the blocker is gone');
});

// #1671 row 9: a free-text blocker comes back every day until it is rewritten, whatever the task's band;
// before, a task with a gate at work over its note was never rechecked.
test('red-first: a free-text blocker under a gate at work raises BLOCKED_RECHECK too', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  const checkpoint = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-checkpoint.cjs'));
  f.mutate(2, doc => ({ gate: { ...doc.gate, role: 'G1', state: 'ACTIVE', assignment: { id: 'g1-2-fix', role: 'G1' } } }));
  f.store.writeJournal(2, `g1-2-fix--${'1'.repeat(16)}.json`, checkpoint.newJournal({ repository: f.binding.repository, issue: 2, assignment: 'g1-2-fix', hash: '1'.repeat(16) }), {});
  f.run();
  const docs = new Map([2, 3].map(issue => [issue, f.store.read('child', issue).doc]));
  const facts = state.boardFacts(f.parent(), docs, { now: f.clock(), journals: new Map([[2, new Map([['g1-2-fix', f.clock()]])]]) });
  assert.equal(state.statusCell(f.parent().outcomes[0], docs.get(2), facts), 'WORKING · IN PROGRESS', 'a gate at work');
  assert.deepEqual(f.open('BLOCKED_RECHECK'), [2]);
});

// --- Loud waits and the readers gate (S2 review, M1 and M2) ---------------------------------------

const aged = f => state.openFindings(f.parent().attention || []).filter(entry => entry.code === 'WAIT_AGED').map(entry => `${entry.issue} ${entry.kind}`);
const disposeOpen = (f, code, reason) => {
  const entry = state.openFindings(f.parent().attention).find(item => item.code === code && item.issue === 2);
  assert.ok(entry, `${code} is open to dispose`);
  const answered = state.answerFinding(f.parent(), { id: entry.id, state: 'disposed', reason, now: f.clock() });
  f.store.mutate('parent', 1, { writer: state.refreshWriter(f.parent()), change: doc => ({ ...doc, attention: answered.attention }) });
};

// M1: WAIT_AGED and BLOCKER_DEAD are codes older Toolkit copies refuse, so they wait for the binding's
// min_toolkit to reach the readers release.
test('red-first: BLOCKER_DEAD and WAIT_AGED are raised only once the binding\'s min_toolkit reads them', () => {
  for (const readers of [false, true]) {
    const f = fixture(['pr #1601: the schema change lands first', 'toolkit 3.300.0: the release ships'], { readers });
    f.github.addPr(1601, { head: 'c'.repeat(40), body: 'Refs #9' });
    f.run();
    Object.assign(f.github.prs.get(1601), { state: 'CLOSED' });
    f.time(epoch + 26 * HOUR); f.run();
    const codes = state.openFindings(f.parent().attention).map(entry => entry.code).filter(code => ['BLOCKER_DEAD', 'WAIT_AGED'].includes(code)).sort();
    assert.deepEqual(codes, readers ? ['BLOCKER_DEAD'] : [], `readers ${readers}`);
    assert.doesNotThrow(() => state.assertValid('parent', f.parent()));
  }
});

// M2: a disposed UNBLOCKED no longer says why the task waits, so the Ready wait ages like any other.
test('red-first: a Ready task whose UNBLOCKED was disposed raises WAIT_AGED daily; while it is open it does not', () => {
  const f = fixture(['task #1592: automation reruns setup on its own PC once 1592 lands']);
  f.close(1592, 'not_planned');
  f.time(epoch + HOUR); f.run();
  assert.deepEqual([f.status(2), f.waiting(2), f.open('UNBLOCKED')], ['UNBLOCKED', 'Ready: task #1592 met', [2]]);
  f.time(epoch + 26 * HOUR); f.run();
  assert.deepEqual(aged(f), [], 'the open UNBLOCKED says why it waits');
  disposeOpen(f, 'UNBLOCKED', 'resumes after the release train');
  f.time(epoch + 27 * HOUR); f.run();
  assert.deepEqual([f.waiting(2), f.open('UNBLOCKED'), aged(f)], ['Ready: task #1592 met', [], ['2 1d']]);
  f.time(epoch + 51 * HOUR); f.run();
  assert.deepEqual(aged(f), ['2 2d'], 'and again the next day');
});

test('red-first: a waiting task whose BLOCKED_RECHECK was disposed raises WAIT_AGED daily', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.run();
  assert.deepEqual([f.status(2), f.open('BLOCKED_RECHECK')], ['NEXT UP', [2]]);
  disposeOpen(f, 'BLOCKED_RECHECK', 'the owner resets it on Friday');
  f.time(epoch + 26 * HOUR); f.run();
  assert.deepEqual([f.open('BLOCKED_RECHECK'), aged(f)], [[], ['2 1d']]);
  f.time(epoch + 50 * HOUR); f.run();
  assert.deepEqual(aged(f), ['2 2d']);
});

// M2: a sign-off waiting on a release or on the owner was skipped by the idle check for a week.
for (const [clause, reason] of [['toolkit 3.300.0: the account copy ships the fix', 'Release 3.300.0'], ['owner #1592 after 2027-01-30: picks the layout', 'Owner: owner #1592 after 2027-01-30: picks the layout']]) {
  test(`red-first: a sign-off waiting on \`${clause.split(':')[0]}\` raises WAIT_AGED daily`, () => {
    const f = fixture([clause]);
    f.setVersion('3.229.0');
    f.run();
    assert.deepEqual([f.status(2), f.waiting(2)], ['WORKING · IN PROGRESS', `Sign-off due: ${reason}`]);
    f.time(epoch + 26 * HOUR); f.run();
    assert.deepEqual(aged(f), ['2 1d']);
    f.time(epoch + 50 * HOUR); f.run();
    assert.deepEqual(aged(f), ['2 2d']);
  });
}

// L1: an open PR list it could not read could be moving the task, so the pass raises no WAIT_AGED and
// keeps the one it holds.
test('red-first: a pass that could not read every open PR raises no WAIT_AGED and keeps the open one', () => {
  const f = fixture(['toolkit 3.300.0: the account copy ships the fix']);
  f.setVersion('3.229.0');
  f.run();
  f.time(epoch + 26 * HOUR); f.run();
  const before = state.openFindings(f.parent().attention).find(entry => entry.code === 'WAIT_AGED');
  assert.equal(before?.kind, '1d');
  const request = f.github.request.bind(f.github);
  f.github.request = (method, path, ...rest) => method === 'GET' && /\/pulls\?state=open&per_page=100&sort=updated/.test(path) ? { status: 502, json: null, headers: {} } : request(method, path, ...rest);
  f.time(epoch + 50 * HOUR); const report = f.run();
  assert.deepEqual(report.findings.filter(entry => entry.code === 'WAIT_AGED'), []);
  assert.deepEqual(state.openFindings(f.parent().attention).filter(entry => entry.code === 'WAIT_AGED'), [before]);
});

// --- S2 review round 2, H1: a disposal never ends the daily repeat ----------------------------------

// The reviewer's trace: a free-text blocker, its BLOCKED_RECHECK disposed, ages daily; the idle finding a
// week on says why it waits while it is open; once that is disposed too, the daily repeat comes back.
test('red-first: a disposed TASK_IDLE or TASK_MERGED_OPEN never silences WAIT_AGED: it comes back the next day and every day after', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.time(epoch + HOUR); f.run();
  disposeOpen(f, 'BLOCKED_RECHECK', 'the owner resets it on Friday');
  const idle = () => state.openFindings(f.parent().attention).find(entry => ['TASK_IDLE', 'TASK_MERGED_OPEN'].includes(entry.code) && entry.issue === 2);
  const days = {};
  for (let day = 1; day <= 11; day += 1) {
    if (day === 8) disposeOpen(f, idle().code, 'the owner picks it up next week');
    f.time(epoch + day * 24 * HOUR + HOUR);
    const report = f.run();
    days[day] = [report.findings.filter(entry => entry.code === 'WAIT_AGED' && entry.issue === 2).map(entry => entry.kind).join(), idle() ? idle().code : '-'];
  }
  assert.deepEqual(days, {
    1: ['1d', '-'], 2: ['2d', '-'], 3: ['3d', '-'], 4: ['4d', '-'], 5: ['5d', '-'], 6: ['6d', '-'],
    7: ['', 'TASK_MERGED_OPEN'],
    8: ['8d', '-'], 9: ['9d', '-'], 10: ['10d', '-'], 11: ['11d', '-'],
  });
});

// Every skip WAIT_AGED takes on a finding needs one open after this pass, as the fold decides: one per
// wait code and stored state.
test('red-first: waitFindingOpen counts a wait finding only while the fold leaves it open after this pass', () => {
  const now = new Date(epoch).toISOString();
  const earlier = new Date(epoch - HOUR).toISOString();
  const later = new Date(epoch + 23 * HOUR).toISOString();
  const entry = (code, stateName) => ({ id: state.findingId('reconcile', code, 2, null, null), source: 'reconcile', code, issue: 2, head: null, state: stateName, first_seen: earlier, changed_at: earlier, ...(stateName === 'acknowledged' ? { due: later } : {}) });
  assert.deepEqual([...state.WAIT_FINDING_CODES], ['TASK_IDLE', 'TASK_MERGED_OPEN', 'UNBLOCKED', 'BLOCKER_DEAD', 'BLOCKED_RECHECK']);
  for (const code of state.WAIT_FINDING_CODES) {
    const raised = [{ code, issue: 2 }];
    for (const [why, stored, seen, complete, expected] of [
      ['raised, none stored', null, raised, true, true],
      ['raised, stored new', 'new', raised, true, true],
      ['raised, stored acknowledged', 'acknowledged', raised, true, true],
      ['raised, stored resolved (reopens)', 'resolved', raised, true, true],
      ['raised, stored disposed (stays disposed)', 'disposed', raised, true, false],
      ['not raised on a complete pass (resolves)', 'new', [], true, false],
      ['not raised on a single-task pass (nothing resolves)', 'new', [], false, true],
      ['disposed, not raised, single-task pass', 'disposed', [], false, false],
    ]) {
      const open = state.waitFindingOpen({ attention: stored ? [entry(code, stored)] : [] }, seen, { complete, now });
      assert.equal(open(2), expected, `${code}: ${why}`);
      assert.equal(open(3), false, `${code}: another task`);
    }
  }
  // An UNBLOCKED raised for blockers changed after its disposal is a new event: it opens again.
  const disposed = entry('UNBLOCKED', 'disposed');
  assert.equal(state.waitFindingOpen({ attention: [disposed] }, [{ code: 'UNBLOCKED', issue: 2, since: now }], { complete: true, now: later })(2), true);
  assert.equal(state.waitFindingOpen({ attention: [disposed] }, [{ code: 'UNBLOCKED', issue: 2, since: new Date(epoch - 2 * HOUR).toISOString() }], { complete: true, now: later })(2), false);
});

// An answer the attention bound drops lives on in private.attention_kept, and a finding raised again under
// its id takes it back (parentAttentionWrite): a disposal kept off the list still never counts as open,
// and a kept acknowledgement raised again is open again.
test('red-first: waitFindingOpen reads kept answers, so a disposal the bound moved off the list never hides WAIT_AGED', () => {
  const now = new Date(epoch).toISOString();
  const earlier = new Date(epoch - HOUR).toISOString();
  const due = new Date(epoch + 5 * HOUR).toISOString();
  for (const code of state.WAIT_FINDING_CODES) {
    const id = state.findingId('reconcile', code, 2, null, null);
    const parent = answer => ({ attention: [], private: { attention_kept: { [id]: { code, issue: 2, answer, at: earlier, ...(answer === 'acknowledged' ? { due } : {}) } } } });
    assert.equal(state.waitFindingOpen(parent('disposed'), [{ code, issue: 2 }], { complete: true, now })(2), false, `${code}: kept disposal, raised again`);
    assert.equal(state.waitFindingOpen(parent('disposed'), [], { complete: false, now })(2), false, `${code}: kept disposal, single-task pass`);
    assert.equal(state.waitFindingOpen(parent('acknowledged'), [{ code, issue: 2 }], { complete: true, now })(2), true, `${code}: kept acknowledgement, raised again`);
  }
});

// An answered aged wait keeps the sweep running (#1671, 4 Dec 2026): WAIT_AGED carries its whole days as
// its kind, and a disposed one the attention bound moved into private.attention_kept made the whole parent
// invalid ("private.attention_kept.<id>.kind must match its code"), so every sweep pass after it ended
// STATE_INVALID and the programme pages froze. Red on 247c6ae: the pass that keeps the disposal throws.
test('red-first (#1671): a disposed WAIT_AGED the bound keeps off the list leaves every later refresh pass valid', () => {
  const f = fixture(['Waits on the automation PC usage reset']);
  f.run();
  disposeOpen(f, 'BLOCKED_RECHECK', 'the owner resets it on Friday');
  f.time(epoch + 26 * HOUR); f.run();
  const wait = state.openFindings(f.parent().attention).find(entry => entry.code === 'WAIT_AGED');
  assert.equal(wait?.kind, '1d');
  assert.throws(() => state.answerFinding(f.parent(), { id: wait.id, state: 'acknowledged', next: 'chase the owner', now: f.clock() }),
    error => error.code === 'QUEUE_FINDING_NEEDS_ACTION', 'a work-queue finding is acted on or disposed, never acknowledged');
  const answered = state.answerFinding(f.parent(), { id: wait.id, state: 'disposed', reason: 'the owner resets it on Friday', now: f.clock() });
  f.store.mutate('parent', 1, { writer: state.refreshWriter(f.parent()), change: doc => ({ ...doc, attention: answered.attention, private: answered.private }) });
  // Newer closed entries fill the list past its bound, as on #421, so the next write moves the disposal off it.
  f.time(epoch + 26 * HOUR + 1800 * 1000);
  const filler = issue => ({ id: state.findingId('reconcile', 'ISSUE_MISSING', issue, null, null), source: 'reconcile', code: 'ISSUE_MISSING', issue, head: null,
    state: 'resolved', first_seen: f.clock(), changed_at: f.clock() });
  f.store.mutate('parent', 1, { writer: state.refreshWriter(f.parent()), change: doc => ({ ...doc, attention: [...doc.attention, ...Array.from({ length: 210 }, (_, i) => filler(5000 + i))] }) });
  f.time(epoch + 27 * HOUR);
  assert.doesNotThrow(() => f.run(), 'the pass that keeps the disposal writes a valid parent');
  const doc = f.parent();
  assert.equal(doc.attention.some(entry => entry.id === wait.id), false, 'trimmed off the list');
  assert.deepEqual(doc.private.attention_kept[wait.id], { code: 'WAIT_AGED', issue: 2, kind: '1d', answer: 'disposed', at: new Date(epoch + 26 * HOUR).toISOString(), note: 'the owner resets it on Friday' });
  assert.deepEqual(state.validateParent(doc), []);
  assert.deepEqual(aged(f), [], 'the same day\'s wait stays disposed');
  // The next day's wait is a new finding, and the kept disposal settles as its entry would.
  f.time(epoch + 50 * HOUR);
  assert.doesNotThrow(() => f.run());
  assert.deepEqual(aged(f), ['2 2d']);
  assert.deepEqual(state.validateParent(f.parent()), []);
});

// One rule decides which kind each code carries: a finding on the list and its answer kept off it read the
// same kinds, answered either way, and the parent schema's attention item states the same rule. Red on
// 247c6ae for WAIT_AGED's kept answers; red on c6cdfb2 for the schema, which refused a CLOSE_DUE kind.
test('red-first (#1671): a kept answer accepts exactly the kinds its finding accepts, code by code', () => {
  const Ajv2020 = require('ajv/dist/2020');
  const schemaFits = new Ajv2020({ strict: false, allErrors: true })
    .compile(JSON.parse(fs.readFileSync(path.join(ROOT, 'repo/contracts/programme-state/parent-state-v1.schema.json'), 'utf8')));
  const cases = {
    CLOSING_COMMENT_MISSING: { pr: true, issue: true, none: false, '1d': false },
    CLOSE_DUE: { 'g1-2-fix': true, none: false },
    PR_UNOWNED: { store: true, none: true, '1d': false, pr: false },
    WAIT_AGED: { '1d': true, '2d': true, '9999d': true, none: false, '0d': false, '10000d': false, d: false, '1h': false, store: false },
    ISSUE_MISSING: { none: true, '1d': false, store: false, pr: false },
  };
  const at = new Date(epoch).toISOString();
  const due = new Date(epoch + HOUR).toISOString();
  const kindErrors = doc => state.validateParent(doc).filter(error => /\.kind /.test(error));
  for (const [code, kinds] of Object.entries(cases)) {
    const source = state.FINDING_CODES[code].source;
    for (const [name, fits] of Object.entries(kinds)) {
      const kind = name === 'none' ? undefined : name;
      const id = state.findingId(source, code, 2, null, kind ?? null);
      const base = state.newParent({ repository: 'example.test/app', parentIssue: 1 });
      const listed = { ...base, attention: [{ id, source, code, issue: 2, head: null, state: 'disposed', first_seen: at, changed_at: at, ...(kind === undefined ? {} : { kind }) }] };
      assert.equal(kindErrors(listed).length === 0, fits, `${code} ${name}: on the list`);
      assert.equal(schemaFits(listed), fits, `${code} ${name}: on the list, by the parent schema ${JSON.stringify(schemaFits.errors)}`);
      for (const answer of ['disposed', 'acknowledged']) {
        const record = { code, issue: 2, ...(kind === undefined ? {} : { kind }), answer, at, ...(answer === 'acknowledged' ? { due } : {}) };
        const kept = { ...base, private: { ...base.private, attention_kept: { [id]: record } } };
        assert.equal(kindErrors(kept).length === 0, fits, `${code} ${name}: kept ${answer}`);
      }
    }
  }
});

// A code that is not text names no kind rule, though a property lookup reads ['CLOSE_DUE'] as CLOSE_DUE.
// Red on c6cdfb2: an array code took its text's kind on the list and in the kept answers alike.
test('red-first (#1671): a code that is not text carries no kind, on the list or kept', () => {
  const at = new Date(epoch).toISOString();
  const kindErrors = doc => state.validateParent(doc).filter(error => /\.kind /.test(error));
  const base = state.newParent({ repository: 'example.test/app', parentIssue: 1 });
  for (const [code, kind] of [['CLOSE_DUE', 'g1-2-fix'], ['WAIT_AGED', '1d'], ['PR_UNOWNED', 'store'], ['CLOSING_COMMENT_MISSING', 'pr']]) {
    const source = state.FINDING_CODES[code].source;
    const id = state.findingId(source, code, 2, null, kind);
    const listed = { ...base, attention: [{ id, source, code: [code], issue: 2, head: null, state: 'disposed', first_seen: at, changed_at: at, kind }] };
    assert.notDeepEqual(kindErrors(listed), [], `[${code}] ${kind}: on the list`);
    const kept = { ...base, private: { ...base.private, attention_kept: { [id]: { code: [code], issue: 2, kind, answer: 'disposed', at } } } };
    assert.notDeepEqual(kindErrors(kept), [], `[${code}] ${kind}: kept`);
  }
});

// The board checks itself (owner, 3 Dec 2026, INT-TK421-1533: the owner kept catching stale rows by eye):
// each sweep compares every NOW row with the facts it already read and raises BOARD_ROW_STALE, a
// work-queue finding, for a contradiction. Red on 0025a8b: no such check, so these rows stood unseen.
test('red-first (INT-TK421-1533): a row blocked on a task the pass read closed raises BOARD_ROW_STALE while another blocker still holds it', () => {
  const f = fixture(['task #1592: setup lands', 'pr #77: the schema lands']);
  f.github.addPr(77, { head: SHA, body: 'Change' });
  f.run();
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [], 'nothing it waits on has moved');
  f.close(1592, 'not_planned');
  f.time(epoch + HOUR); const report = f.run();
  assert.equal(f.status(2), 'BLOCKED', 'still blocked on PR #77');
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [2]);
  assert.equal(report.findings.find(entry => entry.code === 'BOARD_ROW_STALE').detail,
    'shown BLOCKED (Blocked: task #1592: setup lands; pr #77: the schema lands), but it is shown blocked on task #1592, which closed');
  assert.equal(state.FINDING_CODES.BOARD_ROW_STALE.queue, true, 'a work-queue finding: the controller acts on it');
  // Once the controller removes the met blocker, the row agrees with the facts and the finding resolves.
  f.mutate(2, () => ({ blockers: ['pr #77: the schema lands'] }));
  f.time(epoch + 2 * HOUR); f.run();
  assert.deepEqual(f.open('BOARD_ROW_STALE'), []);
  // A code older copies refuse: raised only once the binding's min_toolkit reads it.
  const old = fixture(['task #1592: setup lands', 'pr #77: the schema lands'], { readers: false });
  old.github.addPr(77, { head: SHA, body: 'Change' });
  old.close(1592, 'not_planned');
  old.run();
  assert.deepEqual(old.open('BOARD_ROW_STALE'), []);
});

// PR 1823 G2 round 2 L5 (stale half): a row held by its lane waiting on its own PR beside a free-text note
// raises no UNBLOCKED when that PR merges (the note does not read), so the stale-row check reads held rows
// too. Red on 3d869fd: it checked NOW · BLOCKED rows only and stayed quiet.
test('PR 1823 G2 L5: a held row waiting on its own PR that merged goes with the pass, and its note stays', () => {
  const f = fixture(['pr #78: review running', 'the deploy host is being rebuilt']);
  f.github.addPr(78, { head: SHA, body: 'Refs #2' });
  // Task #2 tracks PR 78 and has rows left on its page.
  f.github.issues.get(2).body = '# TASK\n\n## DONE WHEN\n\n- [x] Row one\n- [ ] Row two\n';
  f.mutate(2, doc => ({ pr: { ...doc.pr, number: 78, state: 'OPEN', head: SHA } }));
  f.run();
  assert.equal(f.status(2), 'NEXT UP', 'its own PR is open');
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [], 'its own PR is still open');
  Object.assign(f.github.prs.get(78), { merged: true, state: 'closed', mergedAt: new Date(epoch + 30 * 60000).toISOString() });
  f.time(epoch + HOUR); f.run();
  assert.deepEqual([f.left(2), f.open('UNBLOCKED'), f.open('BOARD_ROW_STALE')], [['the deploy host is being rebuilt'], [], []]);
});

// Row 14's middle case, through the sweep (G2 H1 on PR 1737): the sign-off cell names the owner test its
// newest merged PR's UAT line still owes, before `Controller: close it`. Red on e1a1bcf: the page cell read
// `Controller: close it` and only BOARD_ROW_STALE named the test.
test('red-first (G2 H1 on PR 1737): a sign-off row whose merged PR still owes the owner test names it in its cell; an owner pass record settles it', () => {
  const f = fixture([]);
  f.github.prs.get(1579).body = 'Refs #2\n\nUAT: OWNER_TEST_NEEDED (the owner runs setup on their own PC)';
  f.run();
  const cell = () => (f.github.issues.get(1).body.split('\n').find(line => line.includes('#2') && line.includes('Sign-off due: ')) || '');
  assert.match(cell(), /Owner: UAT on PR #1579 \(its UAT line\)/);
  assert.doesNotMatch(cell(), /Controller: close it/);
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [], 'the cell names it, so the row agrees with the facts');
  // The owner's pass, recorded on the task as the closure guard reads it, settles it.
  f.github.addComment(2, { body: 'OWNER-UAT-RESULT: PR #1579 PASSED\n---\nRan it on the PC.', createdAt: new Date(epoch + 30 * 60000).toISOString() });
  f.time(epoch + HOUR); f.run();
  assert.match(cell(), /Controller: close it/);
  // A merged PR whose UAT line owes nothing: the controller's close.
  const clean = fixture([]);
  clean.github.prs.get(1579).body = 'Refs #2\n\nUAT: NOT_REQUIRED (no behaviour change)';
  clean.run();
  assert.match(clean.github.issues.get(1).body.split('\n').find(line => line.includes('#2') && line.includes('Sign-off due: ')) || '', /Controller: close it/);
});

// The same cell through a pass that reads no other task (G2 M1 on PR 1737, round 2, and L1 on PR 1733,
// round 3, the same cause): a single-task or holder's reconcile redraws the whole parent board but reads
// only its own task's PRs. Red on d76842c: #2's cell was redrawn as `Controller: close it` until the next
// pass that read #2.
test('red-first (G2 M1 on PR 1737, round 2): a single-task or holder pass keeps another task\'s owed owner test; an owner pass record it reads settles it', () => {
  const f = fixture([]);
  f.github.prs.get(1579).body = 'Refs #2\n\nUAT: OWNER_TEST_NEEDED (the owner runs setup on their own PC)';
  f.run();
  const cell = () => (f.github.issues.get(1).body.split('\n').find(line => line.includes('#2') && line.includes('Sign-off due: ')) || '');
  const page = () => f.github.issues.get(1).body;
  assert.match(cell(), /Owner: UAT on PR #1579 \(its UAT line\)/, 'the refresh draws the owed test');
  // #3's row moves, so a single-task pass on #3 writes the parent page.
  f.mutate(3, () => ({ blockers: ['task #1592: setup lands'] }));
  let before = page();
  f.time(epoch + HOUR); f.holderRun(3);
  assert.notEqual(page(), before, 'the single-task pass redrew the parent page');
  assert.match(cell(), /Owner: UAT on PR #1579 \(its UAT line\)/, 'a single-task pass on #3 keeps #2\'s owed test');
  assert.doesNotMatch(cell(), /Controller: close it/);
  f.mutate(3, () => ({ blockers: [] }));
  before = page();
  f.time(epoch + 2 * HOUR); f.holderRun();
  assert.notEqual(page(), before, 'the holder\'s reconcile redrew the parent page');
  assert.match(cell(), /Owner: UAT on PR #1579 \(its UAT line\)/, 'the holder\'s whole-parent reconcile keeps it too');
  // The owner's pass, recorded on #2, settles it in a pass that reads #2's comments but not its PRs.
  f.github.addComment(2, { body: 'OWNER-UAT-RESULT: PR #1579 PASSED\n---\nRan it on the PC.', createdAt: new Date(epoch + 150 * 60000).toISOString() });
  f.mutate(3, () => ({ blockers: ['task #1592: setup lands'] }));
  f.time(epoch + 3 * HOUR); f.holderRun(3);
  assert.match(cell(), /Controller: close it/);
});

// #1467 row 7 (seen 3 Dec 2026 on another governed repository: four rows read "Agent: UAT on PR #<n> owed,
// started" for up to 2.5 days with no finding): an agent UAT recorded STARTED is work in progress for a
// day; past that, or with no start time recorded, BOARD_ROW_STALE names it so the controller answers with
// the result or a restart. Red on 67a402f: no check, the row stood unseen.
test('red-first (#1467): an agent UAT started more than a day ago with no result raises BOARD_ROW_STALE', () => {
  const f = fixture([]);
  // The store a binding that reads `private.agent_uat.at` opens (openStore): each new run is stamped.
  f.store.readers = true;
  const record = evidence => f.mutate(2, doc => ({ uat: { ...doc.uat, state: 'PENDING', at_head: SHA },
    private: { ...doc.private, agent_uat: { state: 'STARTED', at_head: SHA, evidence } } }));
  record('evidence/uat/REPORT.md');
  f.run();
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [], 'within its day');
  f.time(epoch + 25 * HOUR);
  const report = f.run();
  assert.equal(f.waiting(2), 'Agent: UAT on PR #1579 owed, started');
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [2]);
  assert.match(report.findings.find(entry => entry.code === 'BOARD_ROW_STALE').detail,
    /but its agent UAT at aaaaaaa started \d{4}-\d{2}-\d{2} \d{2}:\d{2} SGT and has no result after 24 hours: record its result or restart it$/);
  // A restart (a new run, so a new start time) clears it.
  record('evidence/uat/REPORT-2.md');
  f.time(epoch + 26 * HOUR); f.run();
  assert.deepEqual(f.open('BOARD_ROW_STALE'), [], 'restarted: within its day again');
  // A start recorded with no time never shows as at work, so it is named at once.
  const old = fixture([]);
  old.mutate(2, doc => ({ uat: { ...doc.uat, state: 'PENDING', at_head: SHA },
    private: { ...doc.private, agent_uat: { state: 'STARTED', at_head: SHA, evidence: 'evidence/uat/REPORT.md' } } }));
  const first = old.run();
  assert.deepEqual(old.open('BOARD_ROW_STALE'), [2]);
  assert.match(first.findings.find(entry => entry.code === 'BOARD_ROW_STALE').detail, /reads started with no start time recorded, so it never shows as at work/);
});
