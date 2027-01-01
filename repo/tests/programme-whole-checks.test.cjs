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
const finder = require(path.join(ROOT, 'repo/scripts/toolkit-merge-train-finder.cjs'));
const { LandedCheck } = require(path.join(ROOT, 'repo/scripts/toolkit-landed-check.cjs'));
const { CommitChecks } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/commit-checks.cjs'));
const { OpenPrReads, openPrFact } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-open-prs.cjs'));

const START = Date.parse('2026-12-20T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const HEAD = sha('8');
const PASS = { id: 1 };
const FAILED_BY_HAND = { id: 2, event: 'workflow_dispatch', conclusion: 'failure' };
const RUNNING_BY_HAND = { id: 2, event: 'workflow_dispatch', status: 'in_progress', conclusion: null };
const GREEN = facts.rollup([PASS]);
const BY_HAND = [['failed', FAILED_BY_HAND, 'RED'], ['running', RUNNING_BY_HAND, 'PENDING']];

function fixture({ required = ['validate'], contexts = GREEN, main = GREEN, workflows = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  Object.assign(github, { clock: START, mainHead: sha('9'), mainContexts: main, defaultWorkflows: workflows });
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

// Task 1030 row 156. `validate` is the last job of its workflow, so GitHub shows no such check until every other job is done:
// 20 minutes and more after a merge. Red before: ten minutes after the commit all four readers took it for one that does
// not run there, so "main's push checks passed" was said of a commit whose tests then ended red.
const OWN = '.github/workflows/validate.yml', OTHER = '.github/workflows/other.yml';
const on = event => ({
  'its run waits, with no job yet': [{ id: 5, event, jobs: false, status: 'queued', conclusion: null }],
  'its run is held back, with no job yet': [{ id: 5, event, jobs: false, status: 'pending', conclusion: null }],
  'its other jobs run': [{ id: 5, event, name: 'gate' }, { id: 6, event, name: 'tests (1)', status: 'in_progress', conclusion: null }],
  'its other jobs are done, and its run is not': [{ id: 5, event, name: 'gate', runStatus: 'in_progress' }],
  'an older run of it is done without the check, and a newer one waits': [{ id: 4, event, name: 'gate' }, { id: 5, event, jobs: false, status: 'queued', conclusion: null }],
});
const not = event => ({
  'its workflow has no run there': [{ id: 5, event, name: 'other', workflow: OTHER }],
  'its workflow ended without it': [{ id: 5, event, name: 'gate' }],
  'the run of another workflow waits': [{ id: 5, event, jobs: false, workflow: OTHER, status: 'queued', conclusion: null }, { id: 6, event, name: 'other', workflow: OTHER }],
  'a run of a required workflow of the organisation at the same path waits': [{ id: 5, event, jobs: false, rules: 'acme/rules', status: 'queued', conclusion: null }, { id: 6, event, name: 'other', workflow: OTHER }],
  'the list of another app waits for ever, with no run': [{ id: 5, event, jobs: false, app: 1236702, status: 'queued', conclusion: null }, { id: 6, event, name: 'other', workflow: OTHER }],
});
const COMMITTED = START - 11 * 60000, PRODUCERS = new Map([['validate', OWN]]);
const READERS = {
  'the landed check': async (runs, producers = PRODUCERS) => {
    const reader = { pull: () => ({ state: 'MERGED', merge_commit_sha: HEAD }), committedAt: () => iso(COMMITTED), checks: () => finder.liveChecks(facts.live(HEAD, runs), HEAD), job: () => ({ steps: [] }) };
    return new LandedCheck({ reader, required: ['validate'], producers, now: () => START }).run({ pr: 12, waitMinutes: 0 });
  },
  'the train finder': async (runs, producers = PRODUCERS) => {
    const ask = query => facts.wholeAnswer(query, () => facts.rollup(runs)).data.repository;
    const { contexts } = new CommitChecks({ repository: 'example/repo', ask }).at([HEAD]).get(HEAD);
    return { state: finder.mainRunning(contexts, ['validate'], { committedAt: iso(COMMITTED), now: START, producers }) ? 'running' : 'done' };
  },
  'the sweep': async runs => {
    const fx = fixture({ main: facts.rollup(runs), workflows: facts.workflowTree() });
    fx.github.mainCommittedAt = iso(COMMITTED);
    return { state: fx.turnEnd().inflight === 'main\'s required checks' ? 'running' : 'done' };
  },
};
const openPr = runs => {
  const fx = fixture({ contexts: facts.rollup(runs), workflows: facts.workflowTree() });
  const read = new Map([[8, { ...fx.reader().boardingFacts([8], { required: ['validate'] }).pulls.get(8), committed_at: iso(COMMITTED) }]]);
  const evaluate = pr => state.evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: ['validate'] });
  return openPrFact(new OpenPrReads({ evaluate, passed: () => false }).addAll(read).note({ pr: { number: 8, head: HEAD, state: 'OPEN' } }), 8, START).checks;
};

test('ten minutes on, a required check runs for as long as its own workflow has a run there that is not finished', async t => {
  for (const [who, read] of Object.entries(READERS)) await t.test(who, async () => {
    for (const [what, runs] of Object.entries(on('push'))) assert.equal((await read(runs)).state, 'running', what);
    for (const [what, runs] of Object.entries(not('push'))) assert.notEqual((await read(runs)).state, 'running', what);
  });
  await t.test('an open pull request', () => {
    for (const [what, runs] of Object.entries(on('pull_request'))) assert.equal(openPr(runs), 'RUNNING', what);
    for (const [what, runs] of Object.entries(not('pull_request'))) assert.equal(openPr(runs), 'NOT_STARTED', what);
  });
});

test('"passed" is not said of a commit while the check\'s own workflow has a run there, and what failed is red at once', async () => {
  const waits = { id: 5, event: 'push', jobs: false, status: 'queued', conclusion: null }, landed = READERS['the landed check'];
  const again = await landed([{ id: 1, event: 'push' }, { ...waits, event: 'workflow_dispatch' }]);
  assert.deepEqual([again.state, again.passed, again.running], ['running', [], ['validate']]);
  assert.match(again.summary, /had not finished in the wait \(still running: validate\)/);
  assert.equal((await landed([{ id: 1, event: 'push', conclusion: 'failure' }, waits])).state, 'red');
  // Two workflows with a check of that name: nobody can say which is its own, so as before.
  const unplaced = await landed([{ id: 1, event: 'push' }, waits], new Map());
  assert.deepEqual([unplaced.state, unplaced.passed], ['green', ['validate']]);
});

test('where the runs a push started cannot be read, or only in part, no reader takes the check for one that does not run there', () => {
  const runs = on('push')['its run waits, with no job yet'];
  const given = answer => {
    const fx = fixture({ main: facts.rollup(runs), workflows: facts.workflowTree() }), request = fx.github.request.bind(fx.github);
    fx.github.mainCommittedAt = iso(COMMITTED);
    fx.github.request = (method, endpoint, ...rest) => (/actions\/runs\?head_sha=.*event=push/.test(endpoint) ? answer(request(method, endpoint, ...rest)) : request(method, endpoint, ...rest));
    return fx;
  };
  const refused = given(() => ({ status: 502, json: { message: 'Bad gateway' } }));
  assert.match(refused.turnEnd().ready[0].detail, /could not be read, so the train finder decides$/);
  assert.throws(() => refused.reader().boardingFacts([8], { required: ['validate'] }), { code: 'GH_FAILED' });
  const cut = given(whole => ({ ...whole, json: { ...whole.json, total_count: 500 } }));
  assert.equal(cut.reader().boardingFacts([8], { required: ['validate'] }).main.complete, false);
  assert.equal(cut.turnEnd().inflight, 'main\'s required checks');
});

test('a pull request whose check passed stays green while a changed description starts its workflow again', () => {
  for (const extra of [{ id: 5, jobs: false, status: 'queued', conclusion: null }, { id: 5, name: 'gate', status: 'in_progress', conclusion: null }]) assert.equal(openPr([{ id: 1 }, extra]), 'GREEN');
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
