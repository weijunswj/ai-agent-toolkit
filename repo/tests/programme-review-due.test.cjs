'use strict';

// Ready work nobody is on (#1430 row 10, owner decision INT-TK421-1449), the parts that do not depend on
// where the turn-end checks run: REVIEW_DUE (a builder's READY return is recorded but no review is
// assigned or started for its head), act-only on the work queue, and the `Lows: <n>` line a G2 verdict
// comment may carry (FIX_DUE's verdict side). Red on S2b's head: neither existed, so four finished
// builds waited for a review until the owner asked on 30 Nov.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const g2 = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const START = Date.parse('2026-11-30T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const HEAD = sha('5');
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: iso(START), checkSuite: { app: { databaseId: 15368 } }, isRequired: false }];
const session = (assignment, role, n) => ({ assignment, role, at: iso(START - (10 - n) * 600000), host: 'claude-code', session: `local_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, closed_at: null });

// Task #5: its builder g1-5 returned READY at HEAD on open PR #50 and the controller accepted it.
function fixture({ reviewer = false, reviewerMinutes = 10, reviewerState = 'ASSIGNED', comment = null, recorded = null, sentBack = false } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }];
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(5, { parent: 421 });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(START), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const doc = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(doc, {
    lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 50, state: 'OPEN', head: HEAD },
    gate: { role: reviewer ? 'G2' : 'G1', state: reviewer ? reviewerState : 'RETIRED', session_id: null, assignment: reviewer ? { id: 'g2-5', role: 'G2' } : { id: 'g1-5', role: 'G1' }, route: null,
      returns: [{ return_id: 'ret1', verdict: sentBack ? 'REOPEN' : 'ACCEPT', consumed: true, epoch: 0, assignment: 'g1-5', at_head: HEAD }] },
    private: { ...doc.private, gate_sessions: [session('g1-5', 'G1', 1), ...(reviewer ? [{ ...session('g2-5', 'G2', 2), at: iso(START - reviewerMinutes * 60000) }] : [])] },
    ...(recorded ? { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2-5', head: recorded, verdict: 'PASSED' }] } } : {}),
  });
  store.write('child', 5, doc, { sha: null, previous: null });
  github.addPr(50, { head: HEAD, contexts: GREEN, branch: 'toolkit/5-work', body: 'Change.\n\nRefs #5', files: ['src/a.js'], createdAt: iso(START - 3600000) });
  if (comment) github.addComment(50, { body: comment, association: 'OWNER' });
  github.mainContexts = GREEN;
  const fx = { github, store };
  fx.parent = () => store.read('parent', 421).doc;
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(START) }).run({ apply: true });
  fx.open = () => (fx.parent().attention || []).filter(entry => entry.code === 'REVIEW_DUE' && ['new', 'acknowledged'].includes(entry.state));
  return fx;
}

test('REVIEW_DUE: a READY return with no review after it is named at its head, at once, and takes no ack', () => {
  const fx = fixture();
  const report = fx.pass();
  const open = fx.open();
  assert.deepEqual(open.map(entry => [entry.issue, entry.head]), [[5, HEAD]]);
  assert.match(report.findings.find(row => row.code === 'REVIEW_DUE').detail, /^builder g1-5 returned READY at 5555555 \(PR #50\), and no G2 review is assigned or started for that head$/);
  assert.ok(state.netCallout(fx.parent().attention, START).entries.some(row => row.code === 'REVIEW_DUE'), 'called out at once');
  assert.ok(state.WORK_QUEUE_CODES.has('REVIEW_DUE'));
  assert.throws(() => state.answerFinding(JSON.parse(JSON.stringify(fx.parent())), { id: open[0].id, state: 'acknowledged', next: 'later', now: iso(START) }), { code: 'QUEUE_FINDING_NEEDS_ACTION' });
});

test('REVIEW_DUE clears or never opens once a review is assigned, a verdict names the head, or the return was sent back', () => {
  for (const [why, options] of [
    ['a G2 assigned after the builder (10 minutes ago, not bound yet)', { reviewer: true }],
    ['a G2 assigned after the builder that has bound', { reviewer: true, reviewerMinutes: 300, reviewerState: 'ACTIVE' }],
    ['a verdict comment for the head', { comment: `Toolkit-G2: FAIL ${HEAD} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus\nLows: 0` }],
    ['a verdict recorded in state', { recorded: HEAD }],
    ['the return consumed REOPEN', { sentBack: true }],
  ]) {
    const fx = fixture(options);
    fx.pass();
    assert.deepEqual(fx.open(), [], why);
  }
  // A verdict for another head does not count.
  const other = fixture({ comment: `Toolkit-G2: PASS ${sha('6')} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus` });
  other.pass();
  assert.equal(other.open().length, 1);
});

// G2 r3 L2 on PR 1653: under option A the G2 is assigned at the reviewer's go-ahead, so REVIEW_DUE cleared
// at the assignment and a parked reviewer assigned but never sent its go-ahead was named by nothing. It now
// stays owed while that assignment is the live gate and unbound an hour after it was issued; a go-ahead
// binds within minutes, so a pass right after one stays quiet (no stop after every go-ahead).
test('L2 REVIEW_DUE stays while the assigned review has not bound an hour after it was issued', () => {
  const fx = fixture({ reviewer: true, reviewerMinutes: 61 });
  const report = fx.pass();
  assert.deepEqual(fx.open().map(entry => [entry.issue, entry.head]), [[5, HEAD]]);
  assert.equal(report.findings.find(row => row.code === 'REVIEW_DUE').detail,
    `builder g1-5 returned READY at 5555555 (PR #50), and its review g2-5, assigned at ${iso(START - 61 * 60000)}, has not bound: send the reviewer its go-ahead, or start it`);
  assert.equal(state.REVIEW_BIND_HOURS, 1);
  // Inside the hour, once bound, or once the assignment ended: quiet.
  for (const [why, options] of [
    ['59 minutes after the assignment', { reviewer: true, reviewerMinutes: 59 }],
    ['bound (ACTIVE)', { reviewer: true, reviewerMinutes: 300, reviewerState: 'ACTIVE' }],
    ['returned (SUBMITTED)', { reviewer: true, reviewerMinutes: 300, reviewerState: 'SUBMITTED' }],
    ['interrupted', { reviewer: true, reviewerMinutes: 300, reviewerState: 'INTERRUPTED' }],
    ['a verdict comment for the head', { reviewer: true, reviewerMinutes: 300, comment: `Toolkit-G2: PASS ${HEAD} tier=NORMAL
Route: host-verified opus-5.5/xhigh pin=owner-claude/opus` }],
  ]) {
    const quiet = fixture(options);
    quiet.pass();
    assert.deepEqual(quiet.open(), [], why);
  }
});

test('the Lows line: a verdict carries its Low count after the route stamp; none is unknown', () => {
  const base = `Toolkit-G2: PASS ${HEAD} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`;
  const read = body => g2.verdictFor([{ body, author_association: 'OWNER', created_at: iso(START) }], HEAD);
  assert.equal(read(`${base}\nLows: 3\n---\nReport: x`).lows, 3);
  assert.equal(read(`${base}\nLows: 0`).lows, 0);
  // The gates page's order: the route, then the agreed rows, then the Low count.
  assert.equal(read(`${base}\nRows: 10\nLows: 2\n---\nReport: x`).lows, 2, 'after a Rows line');
  assert.equal(read(base).lows, null, 'no line: unknown');
  assert.equal(read(`${base}\nLows: many`).lows, null, 'not a count');
  assert.equal(read(`Lows: 2\n${base}`), null, 'a verdict still starts on its first line');
  assert.equal(read(`${base}\nLows: 4`).at, iso(START));
});

// FIX_DUE's verdict side: which open pull request heads owe their builder a fix, from what verdict and
// since when. Where the builder's idleness and messages are read waits for the owner's answer on hosts.
test('FIX_DUE verdict side: a FAIL, or a PASS that lists Lows, at the PR head owes the newest recorded builder a fix', () => {
  const doc = {
    issue: 5, pr: { number: 50, state: 'OPEN', head: HEAD }, review: { state: null, verdicts: [] },
    private: { gate_sessions: [session('g1-4', 'G1', 1), session('g2-5', 'G2', 2), session('g1-5', 'G1', 3)] },
  };
  const at = iso(START);
  const owed = state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'FAIL', lows: null, at }]);
  assert.deepEqual(owed, { issue: 5, pr: 50, head: HEAD, verdict: 'FAIL', lows: null, at,
    builder: { assignment: 'g1-5', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000003' } });
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', lows: 2, at }]).lows, 2);
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', lows: 0, at }]), null, 'a clean PASS owes nothing');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', lows: null, at }]), null, 'no Lows line: none known');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: sha('6'), verdict: 'FAIL', lows: null, at }]), null, 'a verdict for an older head');
  assert.equal(state.fixDueOf({ ...doc, review: { state: 'FAILED', verdicts: [{ reviewer: 'g2-5', head: HEAD, verdict: 'FAILED' }] } }).verdict, 'FAIL', 'a FAIL recorded in state');
  assert.equal(state.fixDueOf({ ...doc, pr: { ...doc.pr, state: 'MERGED' } }, [{ number: 50, head: HEAD, verdict: 'FAIL', lows: null, at }]), null, 'a merged PR owes nothing');
});

// FIX_DUE's data: the attention cache keeps each open PR's builder as a session hash only, written whole
// by attention and refresh and patched on accepted writes; a malformed list is refused whole, and an older
// cache reads as not recorded.
test('the cache builders part: hashes only, refused whole when malformed, patched per task', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'builders-cache-'));
  try {
    const deps = { attentionDir: dir, now: () => iso(START) };
    const hash = cache.gateSessionHash('local_00000000-0000-4000-8000-000000000003');
    assert.equal(cache.writeCache('acme/app', { complete: true, net: [], builders: [{ issue: 5, pr: 50, builder: hash }] }, deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders, [{ issue: 5, pr: 50, builder: hash }]);
    assert.doesNotMatch(fs.readFileSync(cache.cacheFile('acme/app', deps), 'utf8'), /local_/, 'no session ID in the cache');
    assert.equal(cache.patchBuilders('acme/app', 6, [{ issue: 6, pr: 60, builder: hash }], deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders.map(entry => entry.pr), [50, 60]);
    assert.equal(cache.patchBuilders('acme/app', 5, [], deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders.map(entry => entry.pr), [60]);
    cache.writeCache('acme/app', { complete: true, net: [], builders: [{ issue: 5, pr: 50, builder: 'not-a-hash' }] }, deps);
    assert.deepEqual([cache.readCache('acme/app', deps).builders, cache.readCache('acme/app', deps).builders_unknown], [null, 'MALFORMED']);
    // From the task documents: each open PR's newest builder with a recorded session.
    const doc = { issue: 5, pr: { number: 50, state: 'OPEN', head: HEAD }, private: { gate_sessions: [session('g1-4', 'G1', 1), session('g1-5', 'G1', 2)] } };
    assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 5 }] }, new Map([[5, doc]])), [{ issue: 5, pr: 50, session: 'local_00000000-0000-4000-8000-000000000002' }]);
    assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 5 }] }, new Map([[5, { ...doc, pr: { ...doc.pr, state: 'MERGED' } }]])), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// G2 r2 M1 on PR 1653 (disputed; the controller chose to fix the real path, option A). The reviewer's
// probe built a task whose parked G2 was recorded after the builder's G1 and whose READY return was
// recorded after that, and expected REVIEW_DUE. Through the state machine that order cannot happen: only
// the live assignment returns, so once a G2 is assigned the builder's READY is refused (STALE_ASSIGNMENT).
// A recorded return with a G2 assigned after it means the G2 was assigned after the READY: the go-ahead,
// as #1592 ran on 2 Dec 2026. The real gap was the other order: a reviewer assigned at launch made the
// READY unrecordable, so REVIEW_DUE could never fire. Now such an assign is refused.
const H = 'a'.repeat(40);
const blankTask = () => { const doc = state.newChild({ repository: 'acme/app', outcome: { issue: 5, class: 'COMMITTED', parent: 421, order: 1 } }); doc.lifecycle = 'ACTIVE'; doc.pr = { ...doc.pr, number: 50, state: 'OPEN', head: H }; return doc; };
const assignAt = (doc, assignment, role, at, supersede = false) => state.assignGate(doc, { assignment, role, supersede, reason: supersede ? 'next gate' : null, now: at });

test('M1 path B: a G2 assigned over a builder that has not returned READY is refused, naming both routes', () => {
  for (const gateState of ['ASSIGNED', 'ACTIVE']) {
    const doc = assignAt(blankTask(), 'g1-5', 'G1', '2026-11-30T08:00:00Z');
    doc.gate.state = gateState;
    assert.throws(() => assignAt(doc, 'g2-5', 'G2', '2026-11-30T08:00:30Z', true), error => error.code === 'READY_NOT_RECORDED'
      && /record its READY return first \(return --record <id> --issue 5 --assignment g1-5 --at-head <sha>\)/.test(error.message)
      && /a reviewer parked with its builder is launched early but assigned at its go-ahead/.test(error.message)
      && /interrupt the builder first \(interrupt --issue 5 --reason <why>\)/.test(error.message), gateState);
  }
  // The second route: interrupt the builder, then assign the review.
  const interrupted = state.interruptGate(assignAt(blankTask(), 'g1-5', 'G1', '2026-11-30T08:00:00Z'), { reason: 'review what is pushed' });
  assert.equal(assignAt(interrupted, 'g2-5', 'G2', '2026-11-30T08:00:30Z').gate.role, 'G2');
  // Controls: a G2 over a submitted builder, and over a planning gate, are taken as before.
  const submitted = state.recordReturn(assignAt(blankTask(), 'g1-5', 'G1', '2026-11-30T08:00:00Z'), { returnId: 'r1', assignment: 'g1-5', atHead: H });
  assert.equal(assignAt(submitted, 'g2-5', 'G2', '2026-11-30T08:00:30Z', true).gate.state, 'ASSIGNED');
  assert.equal(assignAt(assignAt(blankTask(), 'g0-5', 'G0', '2026-11-30T08:00:00Z'), 'g2-5', 'G2', '2026-11-30T08:00:30Z', true).gate.role, 'G2');
});

test('M1 path A: REVIEW_DUE is raised at the recorded READY and clears when the G2 is assigned at its go-ahead', () => {
  let doc = assignAt(blankTask(), 'g1-5', 'G1', '2026-11-30T08:00:00Z');
  assert.equal(state.reviewDueOf(doc), null, 'no READY yet');
  doc = state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-5', atHead: H });
  assert.deepEqual(state.reviewDueOf(doc), { head: H, assignment: 'g1-5' });
  doc = assignAt(doc, 'g2-5', 'G2', '2026-11-30T08:00:30Z', true);
  assert.equal(state.reviewDueOf(doc, '2026-11-30T08:01:00Z'), null, 'the go-ahead: the review is assigned for that head');
  // L2: a review assigned but never bound is owed again an hour later, naming the unbound assignment.
  assert.deepEqual(state.reviewDueOf(doc, '2026-11-30T09:00:30Z'), { head: H, assignment: 'g1-5', unbound: { assignment: 'g2-5', at: '2026-11-30T08:00:30Z' } });
  // A builder that returns again later (a new G1 after a FAIL) owes a new review at its new head.
  const fixed = 'b'.repeat(40);
  doc.gate.state = 'RETIRED';
  doc = state.recordReturn(assignAt(doc, 'g1-5b', 'G1', '2026-11-30T09:00:00Z'), { returnId: 'r2', assignment: 'g1-5b', atHead: fixed });
  assert.deepEqual(state.reviewDueOf(doc), { head: fixed, assignment: 'g1-5b' });
});

// The reviewer's probe (store evidence/g2-1430-r2/probes/r3-s2c-review-due-parked.test.cjs), its state
// kept as given, with the expectation corrected: this is the go-ahead state of path A, not a parked one.
test('M1 probe, corrected: a G1 return followed by a G2 assignment is the go-ahead, so no review is owed', () => {
  const doc = {
    issue: 5, pr: { number: 50, state: 'OPEN', head: H },
    gate: { role: 'G2', state: 'ASSIGNED', session_id: null, assignment: { id: 'g2-5', role: 'G2' }, route: null,
      returns: [{ return_id: 'r1', verdict: 'ACCEPT', consumed: false, epoch: 0, assignment: 'g1-5', at_head: H }] },
    review: { verdicts: [] },
    private: { gate_sessions: [
      { assignment: 'g1-5', role: 'G1', at: '2026-11-30T08:00:00Z', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000001', closed_at: null },
      { assignment: 'g2-5', role: 'G2', at: '2026-11-30T08:00:30Z', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000002', closed_at: null }] },
  };
  assert.equal(state.reviewDueOf(doc, '2026-11-30T08:01:00Z'), null);
});
