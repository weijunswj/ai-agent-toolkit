'use strict';

// Task 1030 row 105 (PR 2147 G2 L4). GitHub's statusCheckRollup leaves out the check runs started by hand, on a
// schedule, or by an issue, a comment or another workflow. Red before: the programme read only that list, so a required
// check with a failed or a running run started by hand, beside a pass, read green: its pull request was called ready to
// land and its task page said GREEN, while the landing check, which reads every run, refused it. The fake GitHub
// answers both lists, as GitHub does (support/check-facts.cjs UNROLLED).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const facts = require('./support/check-facts.cjs');
const { G2_STAMP } = require('./support/landing-facts.cjs');

const START = Date.parse('2026-12-20T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const HEAD = sha('8');
const PASS = { id: 1 };
const FAILED_BY_HAND = { id: 2, event: 'workflow_dispatch', conclusion: 'failure' };
const RUNNING_BY_HAND = { id: 2, event: 'workflow_dispatch', status: 'in_progress', conclusion: null };
const GREEN = facts.rollup([PASS]);
const BY_HAND = [['failed', FAILED_BY_HAND, 'RED'], ['running', RUNNING_BY_HAND, 'PENDING']];

function fixture({ required = ['validate'], contexts = GREEN, main = GREEN } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  Object.assign(github, { clock: START, mainHead: sha('9'), mainContexts: main });
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }], min_toolkit: '3.229.0',
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: required });
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addPr(8, { head: HEAD, contexts, createdAt: iso(START - 3600000) });
  github.addComment(8, { body: `Toolkit-G2: PASS ${HEAD} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, association: 'OWNER' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(START), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: [] }), { session: 'controller-1', prefix: 'INT-TK421-' }, {}), { sha: null, previous: null });
  const reader = () => new state.ProgrammeGraphReader({ transport: github, repository });
  const parent = () => store.read('parent', 421).doc;
  return { github, binding, reader,
    sweep: () => { new state.Reconciler({ store, reader: reader(), mutator: new state.GitHubMutator({ transport: github, repository }), binding, writer: state.refreshWriter(parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(START) }).run({ apply: true });
      return (parent().attention || []).filter(entry => entry.state === 'new').map(entry => entry.code); },
    turnEnd: () => state.landingDue({ reader: reader(), binding, now: iso(START) }) };
}
const checksOf = (pr, required = ['validate']) => state.evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: required }).state;

test('a required check with a failed or running run started by hand beside a pass is not ready to land, in the sweep and at a turn end', () => {
  const ready = fixture();
  assert.ok(ready.sweep().includes('LAND_DUE'), 'the pass alone is ready');
  assert.deepEqual(ready.turnEnd().ready.map(entry => [entry.number, entry.code]), [[8, 'LAND_DUE']]);
  for (const [what, run] of BY_HAND) {
    const fx = fixture({ contexts: facts.rollup([PASS, run]) });
    const codes = fx.sweep();
    assert.ok(!codes.includes('LAND_DUE') && !codes.includes('TRAIN_BOARD_DUE'), `${what}: ${codes}`);
    assert.deepEqual(fx.turnEnd().ready, [], what);
  }
});

test('every pull request read of the programme says what the whole list says, GitHub\'s required flag kept', () => {
  for (const flagged of [false, true]) {
    for (const [what, run, expected] of [...BY_HAND, ['passed', null, 'GREEN']]) {
      const fx = fixture({ contexts: facts.rollup([PASS, run].filter(Boolean), [], { required: flagged }) });
      // Flagged by GitHub, the check is required though the binding does not name it.
      const read = pr => checksOf(pr, flagged ? [] : ['validate']);
      assert.equal(read(fx.reader().pullRequest(8)), expected, `${what}: one pull request`);
      assert.equal(read(fx.reader().pullRequests([8]).get(8)), expected, `${what}: a batch`);
      assert.equal(read(fx.reader().boardingFacts([8], { required: ['validate'] }).pulls.get(8)), expected, `${what}: boarding`);
      // A sweep reading ahead knows its cost before it starts, so it leaves one that may be green to its own read.
      assert.equal(fx.reader().pullRequests([8], { rest: false }).has(8), false, `${what}: read ahead`);
    }
  }
});

test('main\'s own check run started by hand counts too: failed is MAIN_RED, running holds a lone landing', () => {
  for (const required of [['validate'], []]) {
    const red = fixture({ required, main: facts.rollup([PASS, FAILED_BY_HAND]) });
    assert.ok(red.sweep().includes('MAIN_RED'), `failed, required: ${required.length}`);
  }
  const red = fixture({ main: facts.rollup([PASS, FAILED_BY_HAND]) });
  assert.deepEqual(red.turnEnd().main_red, { head: sha('9'), failing: ['validate'], jobs: ['validate'] });
  const running = fixture({ main: facts.rollup([PASS, RUNNING_BY_HAND]) }).turnEnd();
  assert.deepEqual([running.inflight, running.ready.map(entry => entry.code)], ['main\'s required checks', ['TRAIN_BOARD_DUE']]);
});

// Main's head gathers a check suite for each issue and comment event, so its whole list runs to many pages.
test('the turn end reads main by the required check\'s name, in one request, however many suites its head has', () => {
  const events = Array.from({ length: 450 }, (_, index) => ({ id: 100 + index, name: 'gate', workflow: '.github/workflows/sweep.yml', event: 'issue_comment' }));
  const fx = fixture({ main: facts.rollup([PASS, ...events, { ...FAILED_BY_HAND, id: 900 }]) });
  assert.deepEqual(fx.turnEnd().main_red?.failing, ['validate']);
  const reads = fx.github.calls.filter(call => /check-runs|actions\/runs/.test(call.path)).map(call => call.path);
  assert.equal(reads.length, 2, reads.join('\n'));
  // With no pull request that may be green nothing can land, so main's whole list is not read at a turn end.
  const idle = fixture({ contexts: facts.rollup([{ id: 1, conclusion: 'failure' }]) });
  assert.deepEqual(idle.turnEnd().ready, []);
  assert.equal(idle.github.calls.filter(call => /check-runs/.test(call.path) || /checkSuites/.test(call.body?.query || '')).length, 0);
});

// The turn end has 8 seconds in all, and a busy computer used most of them before this read.
test('where the turn end cannot read every check in time, the landing step says so and stays', () => {
  const fx = fixture({ contexts: facts.rollup([PASS, FAILED_BY_HAND]) });
  fx.github.wholeChecksRefused = true;
  const due = fx.turnEnd();
  assert.equal(due.late, true);
  assert.match(due.ready[0].detail, /it merges alone; checks started by hand could not be read, so the train finder decides$/);
  fx.github.wholeChecksRefused = false;
  assert.deepEqual([fx.turnEnd().late, fx.turnEnd().ready], [false, []], 'a plain retry reads them');
});

test('a whole list GitHub refuses, or gives only in part, never reads green', () => {
  const fx = fixture();
  fx.github.wholeChecksRefused = true;
  assert.throws(() => fx.reader().boardingFacts([8], { required: ['validate'] }), { code: 'BOARDING_UNREAD' });
  assert.ok(!fx.sweep().includes('LAND_DUE'));
  // A pull request's list past ten pages of check suites.
  const many = fixture({ contexts: facts.rollup([PASS, ...Array.from({ length: 1000 }, (_, index) => ({ id: 10 + index, name: 'gate', event: 'workflow_dispatch' }))]) });
  assert.equal(checksOf(many.reader().pullRequest(8)), 'UNKNOWN');
  assert.deepEqual(many.turnEnd().ready, []);
});
