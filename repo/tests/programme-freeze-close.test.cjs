'use strict';

// Freeze at close (#1599 slice 9, the #1540 plan 5.6, matrix F1 to F3, F6, F18 and L11). A day after a
// task closes, once nothing can still need its page open and every Toolkit that may run here reads
// frozen pages (min_toolkit in the binding), the sweep writes the page whole: hand-written text byte for
// byte, PATH and the rows table as plain text, then RECORD and the mark. The present page is saved first.
// A block with no finding of its own raises FREEZE_HELD a day after the close.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const freeze = () => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-freeze.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const HOUR = 3600000;
const PAGE = '# TASK\n\n## WHY\n\n### PROBLEM\n\nPages drift.\n\n### FIX\n\nFreeze them.\n\n### IF WE SKIP\n\nNothing holds.\n\n## DONE WHEN\n\n- [x] Freeze at close\n\nNearest child: none, a new area.\n\n## Notes\n\nHand notes kept byte for byte.\n';
const STORY = '<!-- toolkit-closing kind=story -->';

// `sibling` adds an open task #32, so the parent stays open after #30 closes.
function fixture({ sibling = false, minToolkit = '3.9.0', readers = '3.9.0', story = `${STORY}\nPlan in short: one frozen page per closed task.\n\nIt shipped.` } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }], ...(minToolkit ? { min_toolkit: minToolkit } : {}),
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  const catalogue = [{ issue: 30, class: 'COMMITTED', parent: 421, order: 1 }, ...(sibling ? [{ issue: 32, class: 'COMMITTED', parent: 421, order: 2 }] : [])];
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { parent: 421, body: PAGE });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  for (const outcome of catalogue) store.write('child', outcome.issue, { ...state.newChild({ repository, outcome }), lifecycle: 'ACTIVE' }, { sha: null, previous: null });
  const fx = { github, store };
  fx.page = () => github.issues.get(30).body;
  fx.child = () => store.read('child', 30).doc;
  fx.reconciler = (pass = null) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(store.read('parent', 421).doc), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString(), frozenReadersSince: readers, pass });
  fx.pass = (pass = null) => fx.reconciler(pass).run({ apply: true });
  // Closed as completed with its story; its lifecycle is DONE.
  fx.close = number => {
    Object.assign(github.issues.get(number), { state: 'closed', state_reason: 'completed', closed_at: new Date(github.clock).toISOString() });
    const { doc, sha } = store.read('child', number);
    store.write('child', number, { ...doc, lifecycle: 'DONE', completed_at: new Date(github.clock).toISOString() }, { sha, previous: doc });
    if (story) github.addComment(number, { body: story });
  };
  // Drawn while open, then #30 closes.
  fx.pass();
  fx.drawn = fx.page();
  fx.close(30);
  fx.later = hours => { github.clock += hours * HOUR; };
  fx.parentOf = number => github.issues.get(number).parent || null;
  fx.frozen = number => Boolean(freeze().markOf(github.issues.get(number).body));
  return fx;
}

test('red-first F1, F2: under a day nothing is frozen; a day after the close the page is frozen whole, saved first, with RECORD and the mark', () => {
  const fx = fixture();
  fx.pass();
  assert.equal(freeze().markOf(fx.page()), null, 'under 24 hours it waits');
  fx.later(25);
  // With governance on, the finished task is unlinked from its parent first: a planned unlink holds the freeze.
  fx.pass();
  const before = fx.page();
  fx.pass();
  const page = fx.page();
  const mark = freeze().markOf(page);
  assert.ok(mark && mark.intact && mark.task === 30, 'the mark is on the last line, over the text it was written with');
  assert.ok(fx.github.calls.some(call => call.method === 'PUT' && call.path.includes(`page-copies/issue-30/${state.sha256(before)}`)), 'the page as it was is saved first');
  assert.match(page, /^# PATH\n\n#421 > #30\n/, 'PATH as plain text at the top');
  assert.doesNotMatch(page, /AI-AGENT-TOOLKIT/, 'no generated block is left');
  for (const kept of ['Pages drift.', 'Freeze them.', '- [x] Freeze at close', 'Nearest child: none, a new area.', '## Notes\n\nHand notes kept byte for byte.']) assert.ok(page.includes(kept), kept);
  assert.match(page, /^# RECORD$[\s\S]*^## PLAN IN SHORT\n\none frozen page per closed task\.$[\s\S]*^## CLOSING STORY\n\n> Plan in short: one frozen page per closed task\.\n>\n> It shipped\.$/m);
  fx.pass();
  assert.equal(fx.child().private.frozen?.sha, mark.sha, 'the next pass records the mark in the state');
  const calls = fx.github.calls.filter(call => call.method === 'PATCH' && /issues\/30$/.test(call.path)).length;
  fx.pass();
  assert.equal(fx.github.calls.filter(call => call.method === 'PATCH' && /issues\/30$/.test(call.path)).length, calls, 'never written again while closed');
});

test('nothing is frozen until every Toolkit that may run here reads frozen pages, and that block raises nothing', () => {
  for (const setting of [{ minToolkit: null }, { readers: null }, { minToolkit: '3.8.0' }]) {
    const fx = fixture(setting);
    fx.later(25);
    const report = fx.pass();
    assert.equal(freeze().markOf(fx.page()), null, JSON.stringify(setting));
    assert.equal(report.findings.some(entry => entry.code === 'FREEZE_HELD'), false, JSON.stringify(setting));
  }
  assert.equal(freeze().FROZEN_READERS_SINCE, '3.219.0', 'the first release that reads frozen pages (slice 8)');
});

test('F3: a day after the close, a block with no finding of its own raises FREEZE_HELD naming it; a story without its plan in short is one', () => {
  const fx = fixture({ story: `${STORY}\nIt shipped, with no short plan.` });
  fx.later(25);
  const held = fx.pass().findings.find(entry => entry.code === 'FREEZE_HELD' && entry.issue === 30);
  assert.ok(held);
  assert.match(held.detail, /no `Plan in short:` paragraph/);
  assert.equal(freeze().markOf(fx.page()), null);
});

test('F3: with no closing story at all the closing-comment finding speaks, not FREEZE_HELD', () => {
  const fx = fixture({ story: null });
  fx.later(25);
  const report = fx.pass();
  assert.equal(report.findings.some(entry => entry.code === 'FREEZE_HELD'), false);
  assert.equal(freeze().markOf(fx.page()), null);
});

test('F6, F18: a page reopened after its freeze is thawed with the same hand-written words it had', () => {
  const fx = fixture();
  fx.later(25);
  // The first pass after the close still writes the closed facts to the state (a pending effect on the
  // task) and completes the parent, the next unlinks the finished task, and the freeze comes after both.
  fx.pass();
  fx.pass();
  fx.pass();
  assert.ok(freeze().markOf(fx.page()));
  Object.assign(fx.github.issues.get(30), { state: 'open', state_reason: null });
  const { doc, sha } = fx.store.read('child', 30);
  fx.store.write('child', 30, { ...doc, lifecycle: 'ACTIVE' }, { sha, previous: doc });
  fx.pass();
  const hand = body => require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-layout.cjs')).withoutBlocks(body);
  assert.equal(hand(fx.page()), hand(fx.drawn), 'the hand-written text is as it was before the freeze');
});

test('L11: a page that would be 65,000 characters or more is held, nothing cut', () => {
  const big = freeze().renderFrozen({ task: 30, chain: [421, 30], page: `# TASK\n\n${'x'.repeat(65000)}\n`, record: {} });
  assert.match(big.refused, /at or over 65000/);
  assert.ok(freeze().renderFrozen({ task: 30, chain: [421, 30], page: '# TASK\n\nSmall.\n', record: {} }).body);
});

test('R2-L8: a later story from an account that cannot write here is not the closing story quoted in the frozen page', () => {
  const fx = fixture();
  fx.github.addComment(30, { body: `${STORY}\nPlan in short: something else.\n\nA story from outside.`, association: 'NONE' });
  fx.later(25);
  fx.pass(); // the new comment redraws a block first; the freeze waits for that pass
  fx.pass(); // and for the finished task's unlink
  fx.pass();
  const page = fx.page();
  assert.ok(freeze().markOf(page), 'frozen from the writer\'s story');
  assert.match(page, /^## PLAN IN SHORT\n\none frozen page per closed task\.$/m);
  assert.doesNotMatch(page, /A story from outside|something else/);
});

// A frozen task is never planned again, so one frozen while still under its parent would stay there for
// good, holding one of GitHub's 100 sub-issue places. With governance on it is unlinked first.
const UNLINK = /issues\/421\/sub_issue$/;
const BAD_GATEWAY = { status: 502, json: { message: 'Bad gateway' } };

test('B3: an unlink that fails twice holds the freeze until it lands; the task is never frozen under its parent', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  let pass = 0;
  fx.github.intercept(call => ((pass === 1 || pass === 2) && call.method === 'DELETE' && UNLINK.test(call.path) ? BAD_GATEWAY : undefined));
  for (pass = 1; pass <= 6; pass += 1) {
    fx.pass();
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
  }
  assert.equal(fx.parentOf(30), null, 'unlinked once GitHub answers');
  assert.ok(fx.frozen(30), 'then frozen');
});

test('E: a pass that runs out of time after its first write leaves the unlink to the next pass, never a freeze under the parent', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  let pass = 0, elapsed = 0;
  fx.github.intercept(call => {
    if (pass === 1 && call.method === 'DELETE' && UNLINK.test(call.path)) return BAD_GATEWAY;
    // Pass 2 reaches its time limit right after its first write to the repository.
    if (pass === 2 && call.method !== 'GET' && call.path.startsWith('repos/acme/app/')) elapsed = 3600000;
    return undefined;
  });
  for (pass = 1; pass <= 6; pass += 1) {
    elapsed = 0;
    const start = Date.now();
    fx.pass(new state.RefreshBudget({ nowMs: () => start + elapsed }));
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
  }
  assert.equal(fx.parentOf(30), null);
  assert.ok(fx.frozen(30));
});

// G2 round 2 L2 (probe G): a finished task with open work under it (a native sub-issue still open) is not
// unlinked yet, and the freeze did not wait for that, so it froze under its parent and, never planned
// again once frozen, kept its sub-issue place for good. With tidy-up on, a task still under its parent
// now freezes only after its unlink, whatever holds the unlink. Red on dc391f7: frozen under #421 at pass 2.
test('G: a finished task with an open sub-issue is not frozen under its parent; once that work closes it is unlinked, then frozen', () => {
  const fx = fixture({ sibling: true });
  fx.github.addIssue(33, { parent: 30, body: 'A follow-up filed under the task.' });
  fx.later(25);
  let report;
  for (let pass = 1; pass <= 4; pass += 1) {
    report = fx.pass();
    assert.ok(!fx.frozen(30), `pass ${pass}: #30 frozen while still under #421`);
    assert.equal(fx.parentOf(30), 421, `pass ${pass}: open work under #30 keeps it under #421`);
  }
  // A day past the close with no unlink planned: the hold is named, not silent.
  const held = report.findings.find(row => row.code === 'FREEZE_HELD' && row.issue === 30);
  assert.match(held?.detail || '', /still a sub-issue of its parent, which it leaves before it freezes/);
  Object.assign(fx.github.issues.get(33), { state: 'closed', state_reason: 'completed', closed_at: new Date(fx.github.clock).toISOString() });
  for (let pass = 5; pass <= 9; pass += 1) {
    report = fx.pass();
    assert.ok(!(fx.frozen(30) && fx.parentOf(30) === 421), `pass ${pass}: #30 frozen while still under #421`);
    if (report.effects.some(effect => effect.kind === 'detach' && effect.target.issue === 30)) {
      assert.equal(report.findings.some(row => row.code === 'FREEZE_HELD' && row.issue === 30 && /sub-issue of its parent/.test(row.detail)), false, 'no FREEZE_HELD for the pass that unlinks it');
    }
  }
  assert.equal(fx.parentOf(30), null, 'unlinked once the work under it closed');
  assert.ok(fx.frozen(30), 'then frozen');
});

test('F: a pass that cannot read the parent tree unlinks nothing, so the last task stays until the parent completes', () => {
  const fx = fixture({ sibling: true });
  fx.later(25);
  for (let n = 0; n < 3; n += 1) fx.pass();
  assert.equal(fx.parentOf(30), null, 'the first finished task is unlinked while #32 is open');
  fx.close(32);
  fx.later(1);
  const read = state.ProgrammeGraphReader.prototype.nativeChildState;
  state.ProgrammeGraphReader.prototype.nativeChildState = () => { throw new Error('tree read failed'); };
  let report;
  try { report = fx.pass(); } finally { state.ProgrammeGraphReader.prototype.nativeChildState = read; }
  assert.ok(report.holds.some(hold => hold.code === 'PARENT_LIFECYCLE_UNKNOWN'));
  assert.equal(report.effects.some(effect => effect.kind === 'detach'), false, 'no unlink in a pass that could not read the tree');
  assert.equal(fx.parentOf(32), 421, 'the last task stays under the parent');
  fx.pass();
  assert.equal(fx.github.issues.get(421).state, 'closed', 'the parent completes on the next pass');
});
