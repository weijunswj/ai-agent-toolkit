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
const { asked } = require('./support/writer-permissions.cjs');

const START = Date.parse('2026-11-30T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const HEAD = sha('5');
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const GREEN = [{ __typename: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: iso(START), databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false }];
const session = (assignment, role, n) => ({ assignment, role, at: iso(START - (10 - n) * 600000), host: 'claude-code', session: `local_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, closed_at: null });

// Task #5: its builder g1-5 returned READY at HEAD on open PR #50 and the controller accepted it.
// `moved`: PR #50's head moved on to this SHA after the READY; `association`: the verdict comment's author.
function fixture({ reviewer = false, reviewerMinutes = 10, reviewerState = 'ASSIGNED', comment = null, recorded = null, sentBack = false, moved = null, association = 'OWNER' } = {}) {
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
    lifecycle: 'ACTIVE', pr: { ...doc.pr, number: 50, state: 'OPEN', head: moved || HEAD },
    gate: { role: reviewer ? 'G2' : 'G1', state: reviewer ? reviewerState : 'RETIRED', session_id: null, assignment: reviewer ? { id: 'g2-5', role: 'G2' } : { id: 'g1-5', role: 'G1' }, route: null,
      returns: [{ return_id: 'ret1', verdict: sentBack ? 'REOPEN' : 'ACCEPT', consumed: true, epoch: 0, assignment: 'g1-5', at_head: HEAD }] },
    private: { ...doc.private, gate_sessions: [session('g1-5', 'G1', 1), ...(reviewer ? [{ ...session('g2-5', 'G2', 2), at: iso(START - reviewerMinutes * 60000) }] : [])] },
    ...(recorded ? { review: { state: 'PASSED', verdicts: [{ reviewer: 'g2-5', head: recorded, verdict: 'PASSED' }] } } : {}),
  });
  store.write('child', 5, doc, { sha: null, previous: null });
  github.addPr(50, { head: moved || HEAD, contexts: GREEN, branch: 'toolkit/5-work', body: 'Change.\n\nRefs #5', files: ['src/a.js'], createdAt: iso(START - 3600000) });
  if (comment) github.addComment(50, { body: comment, association });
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

// #1467 S2 (INT-TK421-1525 3A): a verdict may also carry `Mediums: <n>`, the open Mediums a round-cap
// PASS leaves. Read like the Lows line: the first one after the route stamp, else unknown (null). A
// reader that does not know the line still reads the verdict and its Lows unchanged.
test('the Mediums line: read like Lows, and it never changes the verdict or its Lows', () => {
  const base = `Toolkit-G2: PASS ${HEAD} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`;
  const read = body => g2.verdictFor([{ body, author_association: 'OWNER', created_at: iso(START) }], HEAD);
  assert.equal(read(`${base}\nRows: 10\nLows: 2\nMediums: 1\n---\nReport: x`).mediums, 1);
  assert.equal(read(`${base}\nLows: 2\nMediums: 1`).lows, 2);
  assert.equal(read(`${base}\nMediums: 0`).mediums, 0);
  assert.equal(read(`${base}\nLows: 3`).mediums, null, 'no line: unknown');
  assert.equal(read(`${base}\nMediums: few`).mediums, null, 'not a count');
  assert.equal(read(`${base}\nMediums: 2\nMediums: 5`).mediums, 2, 'the first line counts');
  assert.equal(read(`Mediums: 1\n${base}`), null, 'a verdict still starts on its first line');
  assert.equal(read(`${base.replace('\nRoute', '\nMediums: 4\nRoute')}`).mediums, null, 'never in place of the route stamp');
  assert.equal(read(`${base}\nMediums: 1`).verdict, 'PASS');
});

// FIX_DUE's verdict side: which open pull request heads owe their builder a fix, from what verdict and
// since when. Where the builder's idleness and messages are read waits for the owner's answer on hosts.
test('FIX_DUE verdict side: a FAIL, or a round-1 PASS that lists findings, at the PR head owes the newest recorded builder a fix', () => {
  const doc = {
    issue: 5, pr: { number: 50, state: 'OPEN', head: HEAD }, review: { state: null, verdicts: [] },
    private: { gate_sessions: [session('g1-4', 'G1', 1), session('g2-5', 'G2', 2), session('g1-5', 'G1', 3)] },
  };
  const at = iso(START);
  const owed = state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'FAIL', lows: null, at }]);
  assert.deepEqual(owed, { issue: 5, pr: 50, head: HEAD, verdict: 'FAIL', lows: null, mediums: null, at,
    builder: { assignment: 'g1-5', host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000003' } });
  // #1467 S2 round cap: a PASS owes a fix only when its landing read says 'fix' (round 1 with findings).
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'fix', lows: 2, at }]).lows, 2);
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'ready', lows: 0, at }]), null, 'a clean PASS owes nothing');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'invalid', lows: null, at }]), null, 'no count lines: the verdict is reposted, not fixed');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'rows', round: 2, lows: 2, at }]), null, 'round 2 on: rows, no fix round');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', lows: 2, at }]), null, 'no landing state read: nothing known to owe');
  // #1467 S2: open Mediums owe a fix like Lows; zero owes nothing.
  const medium = state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'fix', lows: 0, mediums: 1, at }]);
  assert.deepEqual([medium?.verdict, medium?.lows, medium?.mediums], ['PASS', 0, 1], 'an open Medium owes a fix');
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'fix', lows: 0, mediums: 2, at }])?.mediums, 2);
  assert.equal(state.fixDueOf(doc, [{ number: 50, head: HEAD, verdict: 'PASS', state: 'ready', lows: 0, mediums: 0, at }]), null, 'Mediums: 0 owes nothing');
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
    assert.equal(cache.writeCache('acme/app', { complete: true, net: [], builders: [{ issue: 5, pr: 50, builder: hash, at: iso(START) }] }, deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders, [{ issue: 5, pr: 50, builder: hash, at: iso(START) }]);
    assert.doesNotMatch(fs.readFileSync(cache.cacheFile('acme/app', deps), 'utf8'), /local_/, 'no session ID in the cache');
    assert.equal(cache.patchBuilders('acme/app', 6, [{ issue: 6, pr: 60, builder: hash, at: iso(START) }], deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders.map(entry => entry.pr), [50, 60]);
    assert.equal(cache.patchBuilders('acme/app', 5, [], deps), true);
    assert.deepEqual(cache.readCache('acme/app', deps).builders.map(entry => entry.pr), [60]);
    cache.writeCache('acme/app', { complete: true, net: [], builders: [{ issue: 5, pr: 50, builder: 'not-a-hash', at: iso(START) }] }, deps);
    assert.deepEqual([cache.readCache('acme/app', deps).builders, cache.readCache('acme/app', deps).builders_unknown], [null, 'MALFORMED']);
    // From the task documents: each open PR's newest builder with a recorded session.
    const doc = { issue: 5, pr: { number: 50, state: 'OPEN', head: HEAD }, private: { gate_sessions: [session('g1-4', 'G1', 1), session('g1-5', 'G1', 2)] } };
    assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 5 }] }, new Map([[5, doc]])), [{ issue: 5, pr: 50, session: 'local_00000000-0000-4000-8000-000000000002', at: session('g1-5', 'G1', 2).at }]);
    assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 5 }] }, new Map([[5, { ...doc, pr: { ...doc.pr, state: 'MERGED' } }]])), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #1467 row "The owed check knows the builder of every open task PR" (3 Dec 2026, PRs 1731, 1733 and 1734):
// the task's tracked `pr` still named merged PR 1561 while its stacked PRs were open, so they got no builder
// and FIX_DUE could not name who owed their fix. Every open PR the task knows (its `pr` and its PR history,
// `prs`) gets the builder. Red on 0025a8b: only the tracked PR was read, so this listed nothing.
test('red-first: prBuilders names the builder of every open task PR, the tracked one merged and stacked ones open', () => {
  const doc = { issue: 1467, pr: { number: 1561, state: 'MERGED', head: HEAD },
    prs: [{ number: 1561, state: 'MERGED', merge_sha: HEAD }, { number: 1731, state: 'OPEN', merge_sha: null }, { number: 1733, state: 'OPEN', merge_sha: null }, { number: 1600, state: 'CLOSED', merge_sha: null }],
    private: { gate_sessions: [session('g1-a', 'G1', 1), session('g1-b', 'G1', 2)] } };
  const builder = 'local_00000000-0000-4000-8000-000000000002';
  assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 1467 }] }, new Map([[1467, doc]])), [{ issue: 1467, pr: 1731, session: builder, at: iso(START - 8 * 600000) }, { issue: 1467, pr: 1733, session: builder, at: iso(START - 8 * 600000) }]);
  // The tracked PR open too, and listed again in the history: once each.
  const open = { ...doc, pr: { number: 1733, state: 'OPEN', head: HEAD } };
  assert.deepEqual(state.prBuilders({ outcomes: [{ issue: 1467 }] }, new Map([[1467, open]])).map(entry => entry.pr), [1731, 1733]);
});

// #1808 "One PR on two tasks empties the builder list" (16 Dec 2026): two tasks held one pull request, the
// writer listed it once per task, and the reader refuses a repeated pull request, so EVERY builder was lost
// ("the pull requests' builders, MALFORMED"). The real writer, hash and reader. Red on 00850f8: null, MALFORMED.
const CACHE = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const builderCache = t => {
  const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'builders-shared-'));
  t.after(() => require('node:fs').rmSync(dir, { recursive: true, force: true }));
  return { attentionDir: dir, now: () => iso(START) };
};
const shown = deps => (CACHE.readCache('acme/app', deps).builders || []).map(entry => [entry.issue, entry.pr, entry.builder]);
const LOCAL = n => `local_00000000-0000-4000-8000-00000000000${n}`;
const holder = (issue, prs, sessions) => [issue, { issue, pr: null, prs: prs.map(number => ({ number, state: 'OPEN' })), private: { gate_sessions: sessions } }];

test('a pull request two tasks hold gets one builder, the newest, and the other pull requests keep theirs', t => {
  const deps = builderCache(t);
  const docs = new Map([holder(5, [50, 51], [session('g1-5', 'G1', 1)]), holder(6, [50], [session('g1-6', 'G1', 2)])]);
  const hashed = CACHE.hashBuilders(state.prBuilders({ outcomes: [{ issue: 5 }, { issue: 6 }] }, docs));
  CACHE.writeCache('acme/app', { complete: true, net: [], builders: hashed }, deps);
  assert.equal(CACHE.readCache('acme/app', deps).builders_unknown, null);
  assert.deepEqual(shown(deps), [[5, 51, CACHE.gateSessionHash(LOCAL(1))], [6, 50, CACHE.gateSessionHash(LOCAL(2))]]);
});

// Its second hole: after a write on ONE task, the patch dropped the other task's entry for the same pull
// request, so a write on the older task put the older builder back. Red on 00850f8: task 5's builder.
test('a write on the older of two tasks keeps the newer builder of the pull request both hold', t => {
  const deps = builderCache(t);
  const docs = new Map([holder(5, [50, 51], [session('g1-5', 'G1', 1)]), holder(6, [50], [session('g1-6', 'G1', 2)])]);
  const only = issue => CACHE.hashBuilders(state.prBuilders({ outcomes: [{ issue }] }, docs));
  CACHE.writeCache('acme/app', { complete: true, net: [], builders: only(6) }, deps);
  assert.equal(CACHE.patchBuilders('acme/app', 5, only(5), deps), true);
  assert.deepEqual(shown(deps), [[6, 50, CACHE.gateSessionHash(LOCAL(2))], [5, 51, CACHE.gateSessionHash(LOCAL(1))]]);
  // The newer task's own write still replaces the older builder, in either order.
  CACHE.writeCache('acme/app', { complete: true, net: [], builders: only(5) }, deps);
  assert.equal(CACHE.patchBuilders('acme/app', 6, only(6), deps), true);
  assert.deepEqual(shown(deps), [[5, 51, CACHE.gateSessionHash(LOCAL(1))], [6, 50, CACHE.gateSessionHash(LOCAL(2))]]);
  // Two entries for one pull request, or one with no time, still refuse the list: a broken writer is seen.
  for (const broken of [[...only(5), ...only(6)], only(5).map(({ at: _at, ...entry }) => entry)]) {
    CACHE.writeCache('acme/app', { complete: true, net: [], builders: broken }, deps);
    assert.deepEqual([CACHE.readCache('acme/app', deps).builders, CACHE.readCache('acme/app', deps).builders_unknown], [null, 'MALFORMED']);
  }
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

// #1703: REVIEW_DUE fired on #1602 on 2 Dec 2026 for work already reviewed and merged. Its newest builder
// return (READY at an older head, never consumed) was followed by a review assignment that never bound and
// was left ASSIGNED after the task's last PR merged; the READY head was an earlier PR's, merged too, and not
// among the heads the sweep saw. REVIEW_DUE now fires only while the READY head is still open work.
const H1 = sha('1');
const H3 = sha('3');
const OTHER = sha('9');
const DAY = 86400000;
const ret = (returnId, assignment, atHead) => ({ return_id: returnId, verdict: null, consumed: false, epoch: 0, assignment, at_head: atHead, mode: 'toolkit_assisted' });
// #1602's state (Toolkit store 769059e, issue-1602.json) with fake numbers, heads and sessions: the READY
// head H1 maps to no PR the task knows, every task PR is merged or closed, and the review g2-5-r3 was
// issued two days ago, its session closed, the gate never bound, retired or interrupted.
function shape1602() {
  const doc = state.newChild({ repository: 'acme/app', outcome: { issue: 5, class: 'COMMITTED', parent: 421, order: 1 } });
  return Object.assign(doc, {
    lifecycle: 'ACTIVE',
    pr: { ...doc.pr, number: 50, state: 'MERGED', head: H3 },
    prs: [{ number: 50, state: 'MERGED', merge_sha: sha('c') }, { number: 48, state: 'MERGED', merge_sha: sha('d') }, { number: 45, state: 'CLOSED', merge_sha: null }],
    gate: { role: 'G2', state: 'ASSIGNED', session_id: null, assignment: { id: 'g2-5-r3', role: 'G2' }, route: null,
      returns: [ret('g1-5-fix1-ret1', 'g1-5-fix1', H1), ret('g2-5-recheck1-ret1', 'g2-5-recheck1', H1)] },
    private: { ...doc.private, pr_heads: [{ pr: 48, head: sha('4') }, { pr: 50, head: H3 }], gate_sessions: [
      { ...session('g1-5-fix1', 'G1', 1), at: iso(START - 3 * DAY) },
      { ...session('g2-5-recheck1', 'G2', 2), at: iso(START - 3 * DAY + 3600000) },
      { ...session('g2-5-r3', 'G2', 3), at: iso(START - 2 * DAY), closed_at: iso(START - DAY) }] },
  });
}
const unboundAtH1 = { head: H1, assignment: 'g1-5-fix1', unbound: { assignment: 'g2-5-r3', at: iso(START - 2 * DAY) } };
const withPr = (doc, number, prState, head = null) => {
  doc.prs = doc.prs.map(pr => pr.number === number ? { ...pr, state: prState, merge_sha: prState === 'MERGED' ? pr.merge_sha || sha('f') : null } : pr);
  if (doc.pr.number === number) doc.pr = { ...doc.pr, state: prState, ...(head ? { head } : {}) };
  return doc;
};

test('#1703 T1: #1602\'s shape (older READY head, every task PR merged or closed) owes no review', () => {
  assert.equal(state.reviewDueOf(shape1602(), iso(START)), null);
  assert.equal(state.reviewDueOf(shape1602(), iso(START), { openHeads: new Set([OTHER]) }), null, 'an open PR elsewhere at another head');
});

test('#1703 T3: a READY head on a known merged or closed task PR owes no review (no G2 after it)', () => {
  for (const [why, prState] of [['merged', 'MERGED'], ['closed', 'CLOSED']]) {
    const doc = shape1602();
    doc.gate = { role: 'G1', state: 'RETIRED', session_id: null, assignment: { id: 'g1-5-fix1', role: 'G1' }, route: null, returns: [ret('g1-5-fix1-ret1', 'g1-5-fix1', H1)] };
    doc.private.gate_sessions = doc.private.gate_sessions.slice(0, 1);
    doc.private.pr_heads.push({ pr: 48, head: H1 });
    withPr(doc, 48, prState);
    assert.equal(state.reviewDueOf(doc, iso(START)), null, why);
    // The head's own PR decides, even while the task has a newer open PR (its work needs its own READY).
    withPr(doc, 50, 'OPEN', sha('6'));
    assert.equal(state.reviewDueOf(doc, iso(START)), null, `${why}, a newer task PR open`);
  }
});

test('#1703 C1: REVIEW_DUE still fires while the READY head is open work', () => {
  // The head is the head of an open pull request in the repository, linked to the task or not.
  assert.deepEqual(state.reviewDueOf(shape1602(), iso(START), { openHeads: new Set([OTHER, H1]) }), unboundAtH1);
  // The head maps to a task PR still open (its head moved on since the READY).
  const mapped = withPr(shape1602(), 50, 'OPEN');
  mapped.private.pr_heads.push({ pr: 50, head: H1 });
  assert.deepEqual(state.reviewDueOf(mapped, iso(START), { openHeads: new Set([H3]) }), unboundAtH1);
  // The head maps to a PR the task's list does not hold: not known to be finished.
  const unknown = shape1602();
  unknown.private.pr_heads.push({ pr: 44, head: H1 });
  assert.deepEqual(state.reviewDueOf(unknown, iso(START)), unboundAtH1);
  // Unmapped head while a task PR is open (OPEN or DRAFT).
  assert.deepEqual(state.reviewDueOf(withPr(shape1602(), 50, 'OPEN'), iso(START)), unboundAtH1);
  const draft = shape1602();
  draft.pr = { ...draft.pr, number: 51, state: 'DRAFT', head: sha('6') };
  assert.deepEqual(state.reviewDueOf(draft, iso(START)), unboundAtH1);
  // The task knows no PR: nothing to judge by.
  const none = shape1602();
  Object.assign(none, { pr: { ...none.pr, number: null, state: null, head: null }, prs: [] });
  none.private.pr_heads = [];
  assert.deepEqual(state.reviewDueOf(none, iso(START)), unboundAtH1);
  // The gate-order rules still apply after the guard: an unbound review under an hour old is quiet.
  const fresh = withPr(shape1602(), 50, 'OPEN');
  fresh.private.gate_sessions[2] = { ...fresh.private.gate_sessions[2], at: iso(START - 30 * 60000), closed_at: null };
  assert.equal(state.reviewDueOf(fresh, iso(START)), null);
});

// The sweep: #1602's shape on open task #5, with an unrelated open PR #60 so the open list and the boarding
// read are complete.
function sweep1602({ openHead = OTHER } = {}) {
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
  store.write('child', 5, shape1602(), { sha: null, previous: null });
  github.addPr(50, { head: H3, state: 'MERGED', merged: true, mergedAt: iso(START - DAY), contexts: GREEN, branch: 'toolkit/5-fix', body: 'Fix.\n\nCloses #5', files: ['src/a.js'], createdAt: iso(START - 4 * DAY) });
  github.addPr(60, { head: openHead, contexts: GREEN, branch: 'toolkit/other', body: 'Other work.', files: ['src/b.js'], createdAt: iso(START - 3600000) });
  github.mainContexts = GREEN;
  const parent = () => store.read('parent', 421).doc;
  const report = new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(START) }).run({ apply: true });
  return { report, open: (parent().attention || []).filter(entry => entry.code === 'REVIEW_DUE' && ['new', 'acknowledged'].includes(entry.state)) };
}

test('#1703 T2: the sweep raises no REVIEW_DUE for #1602\'s shape, and still does when the head is an open PR\'s', () => {
  assert.deepEqual(sweep1602().open, []);
  // Control: the same state with the READY head on an open pull request (here unlinked) is still owed.
  const control = sweep1602({ openHead: H1 });
  assert.deepEqual(control.open.map(entry => [entry.issue, entry.head]), [[5, H1]]);
  assert.match(control.report.findings.find(row => row.code === 'REVIEW_DUE').detail, /^builder g1-5-fix1 returned READY at 1111111 \(PR #50\), and its review g2-5-r3, assigned at .*, has not bound/);
});

test('#1703 T4: a writer\'s verdict on an older head of the open PR counts; anyone else\'s does not', () => {
  const verdict = `Toolkit-G2: PASS ${HEAD} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus`;
  const moved = fixture({ comment: verdict, moved: sha('6') });
  moved.pass();
  assert.deepEqual(moved.open(), [], 'the PR head moved on after the verdict');
  const outsider = fixture({ comment: verdict, moved: sha('6'), association: 'NONE' });
  outsider.pass();
  assert.deepEqual(outsider.open().map(entry => [entry.issue, entry.head]), [[5, HEAD]], 'not an account that can write here');
  // The reader: every head a writer's verdict names, PASS or FAIL, oldest first, once each.
  const comments = [
    { body: `Toolkit-G2: FAIL ${sha('7')} tier=RISKY`, author_association: 'MEMBER' },
    { body: verdict, author_association: 'COLLABORATOR' },
    { body: `Toolkit-G2: PASS ${sha('8')} tier=RISKY`, author_association: 'CONTRIBUTOR' },
    { body: `Toolkit-G2: PASS ${sha('7')} tier=RISKY`, author_association: 'OWNER' },
    { body: `Note.\nToolkit-G2: PASS ${sha('b')} tier=RISKY`, author_association: 'OWNER' },
  ];
  assert.deepEqual(g2.verdictHeads(asked(comments)), [sha('7'), HEAD]);
  assert.deepEqual(g2.verdictHeads(null), []);
});

// G2 L1 on PR 1708: the tracked `pr` is refreshed every pass, but `prs` only by a complete discovery, so a
// PR closed and then reopened can read CLOSED in `prs` while `pr` says OPEN. The shared head-to-PR map lets
// the `prs` entry win; read alone, a READY head on that reopened PR (its head moved on since) went quiet.
test('#1703 G2 L1: a stale CLOSED entry in prs does not hide a reopened PR the tracked pr shows open', () => {
  const H2 = sha('2');
  const reopened = () => {
    const doc = withPr(shape1602(), 50, 'CLOSED');
    doc.prs = doc.prs.filter(pr => pr.number === 50);
    doc.pr = { ...doc.pr, state: 'OPEN', head: H2 };
    doc.private.pr_heads = [{ pr: 50, head: H1 }, { pr: 50, head: H2 }];
    return doc;
  };
  // The reviewer's reproducer: READY at H1 on PR #50, which moved to H2; the open list holds H2 only.
  assert.deepEqual(state.reviewDueOf(reopened(), iso(START), { openHeads: new Set([H2]) }), unboundAtH1);
  // The same through the unmapped branch: H1 on no PR the task knows.
  const unmapped = reopened();
  unmapped.private.pr_heads = [{ pr: 50, head: H2 }];
  assert.deepEqual(state.reviewDueOf(unmapped, iso(START), { openHeads: new Set([H2]) }), unboundAtH1);
  // Control: both records say CLOSED, so the PR is finished and no review is owed.
  const closed = reopened();
  closed.pr = { ...closed.pr, state: 'CLOSED' };
  assert.equal(state.reviewDueOf(closed, iso(START), { openHeads: new Set([OTHER]) }), null);
});

// G2 L2 on PR 1708: REVIEW_DUE reads the open list's heads, so a pass that could not read every open pull
// request holds its open findings and judges nothing: a READY head on an unread open PR would otherwise be
// judged by the task's own facts alone, and an open finding could settle.
test('#1703 G2 L2: a pass whose open pull request list is incomplete holds REVIEW_DUE: none raised, none settled', () => {
  const fx = fixture();
  fx.pass();
  const before = fx.open();
  assert.deepEqual(before.map(entry => [entry.issue, entry.head]), [[5, HEAD]], 'control: a pass that read every open PR raised it');
  // A writer's verdict for the head would settle it, but this pass cannot read the whole open list.
  fx.github.addComment(50, { body: `Toolkit-G2: PASS ${HEAD} tier=NORMAL\nRoute: host-verified opus-5.5/xhigh pin=owner-claude/opus` });
  const request = fx.github.request.bind(fx.github);
  fx.github.request = (method, path, ...rest) => method === 'GET' && /\/pulls\?state=open&per_page=100&sort=updated/.test(path) ? { status: 502, json: null, headers: {} } : request(method, path, ...rest);
  fx.pass();
  assert.deepEqual(fx.open(), before, 'held as it stood');
  // The next pass that reads the whole list settles it.
  fx.github.request = request;
  fx.pass();
  assert.deepEqual(fx.open(), []);
});

// The same hold where it guards the open heads read itself: on the sweep the boarding read is skipped
// when the open list is incomplete, so this calls the check with a boarding read present.
test('#1703 G2 L2: REVIEW_DUE never reads a partial open list, even with a boarding read present', () => {
  const doc = withPr(shape1602(), 50, 'OPEN');
  const parent = { outcomes: [{ issue: 5, class: 'COMMITTED', parent: 421, order: 1 }], attention: [{ id: 'held-1', code: 'REVIEW_DUE', issue: 5, head: H1, state: 'new' }] };
  const check = openComplete => {
    const reconciler = Object.assign(Object.create(state.Reconciler.prototype), { now: () => iso(START) });
    const findings = [];
    reconciler.diffReviewDue(parent, new Map([[5, doc]]), { openPrs: { boarding: { reviewed: [], verdicts: [] } }, prGraph: { openComplete, openListed: [] }, issues: new Map() }, findings);
    return { findings: findings.map(row => [row.code, row.issue, row.head]), holds: reconciler.reviewDueHolds };
  };
  assert.deepEqual(check(false), { findings: [], holds: ['held-1'] });
  assert.deepEqual(check(true), { findings: [['REVIEW_DUE', 5, H1]], holds: [] }, 'control: a complete list judges the task');
});
