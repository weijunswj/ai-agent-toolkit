'use strict';

// One strict "are the required checks green" reader on every Toolkit merge path (required-checks.cjs).
// The closure matrix C1 to C16 runs as one table through each reader's real entry point: the shared
// module, the programme's pull request read (GraphQL rollup and its REST fallback) with evaluateChecks,
// the merge-train finder's `find` (its ready list and main's CI), the refresh landing's decision, train
// `land` and the merge card check. Who may do what, per required name at one head:
//   GitHub Actions (app 15368)   its runs alone can make the check pass;
//   any other app                can only fail it, hold it or make it unknown;
//   a commit status              the same, never a pass on its own;
//   a second workflow or event   a producer of its own: its newest run must pass too.
// Red on the parent: the programme read C2, C5, C6, C7 and C9 GREEN; the finder boarded C3, C4, C6 and
// C7; the refresh landing landed C2 to C7, C11 and C12; land never read the train's own checks. Red at the
// first review head: C15b read main's CI as done, skipped and neutral jobs were named failing, and a
// refused workflow-runs read stopped with no word of the permission it needs. Red before the follow-ups:
// the merge card check read only the newest validate.yml run, the finder boarded with no required check
// listed, a rate-limited runs read was called the missing permission, and the finder, `land` and the
// refresh landing held on a refused runs read without naming it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const facts = require('./support/check-facts.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { RefreshLanding } = require('../scripts/toolkit-cloud-workflows-land.cjs');
const { ProgrammeGraphReader, evaluateChecks } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const refreshFixture = require('./support/refresh-proof-fixture.cjs');
const { BRANCH: REFRESH_BRANCH } = require('../scripts/toolkit-cloud-workflows-refresh.cjs');

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const OTHER_WORKFLOW = '.github/workflows/validate-extra.yml';

// [case, what, runs, statuses, expected state, the check's result, running, options]
// result: passed, failed, pending (something runs), missing (no GitHub Actions run), unknown.
const CASES = [
  ['C1', 'one Actions producer passes', [{ id: 1 }], [], 'GREEN', 'passed', false],
  ['C2', 'no Actions run; another app passes', [{ id: 1, app: 99 }], [], 'PENDING', 'missing', false],
  ['C3', 'Actions passes; an older run from another app fails', [{ id: 1, app: 99, conclusion: 'failure', minute: 3 }, { id: 2, minute: 5 }], [], 'RED', 'failed', false],
  ['C3b', 'Actions passes; another app fails later and newer', [{ id: 1, minute: 3 }, { id: 2, app: 99, conclusion: 'failure', minute: 5 }], [], 'RED', 'failed', false],
  ['C4', 'Actions passes; a same-named status fails', [{ id: 1 }], [facts.status('failure')], 'RED', 'failed', false],
  ['C4b', 'Actions passes; a same-named status is pending', [{ id: 1 }], [facts.status('pending')], 'PENDING', 'pending', true],
  ['C5', 'only a same-named status passes', [], [facts.status('success')], 'PENDING', 'missing', false],
  ['C6', 'two workflow files: the older-run one fails', [{ id: 1, workflow: OTHER_WORKFLOW, conclusion: 'failure', minute: 2 }, { id: 2, minute: 5 }], [], 'RED', 'failed', false],
  ['C7', 'pull_request run fails, the newer push run passes', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, event: 'push', minute: 5 }], [], 'RED', 'failed', false],
  ['C8', 'same producer: older fails, newer passes (a re-run)', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C8b', 'a re-run of the failed job keeps its check suite and passes', [{ id: 1, conclusion: 'failure', minute: 2 }, { id: 2, suite: 1, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C9', 'same producer: an older pass completes after a newer failure', [{ id: 1, minute: 9 }, { id: 2, conclusion: 'failure', minute: 5 }], [], 'RED', 'failed', false],
  ['C10', 'same producer: the newer run is still running', [{ id: 1, minute: 2 }, { id: 2, status: 'in_progress', conclusion: null }], [], 'PENDING', 'pending', true],
  ['C11', 'the deciding run was skipped', [{ id: 1, conclusion: 'skipped' }], [], 'RED', 'failed', false],
  ['C12', 'the deciding run is neutral', [{ id: 1, conclusion: 'neutral' }], [], 'RED', 'failed', false],
  ['C13', 'the deciding run was cancelled, nothing newer', [{ id: 1, conclusion: 'cancelled' }], [], 'RED', 'failed', false],
  ['C13b', 'an older cancelled run beside a newer pass is set aside', [{ id: 1, conclusion: 'cancelled', minute: 2 }, { id: 2, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C14', 'only a matrix leg runs, under another name', [{ id: 1, name: 'validate (x)' }], [], 'PENDING', 'missing', false],
  ['C15', 'an Actions run whose workflow run cannot be read', [{ id: 1, joined: false }], [], 'UNKNOWN', 'unknown', false],
  ['C15b', 'a running Actions run whose workflow run cannot be read', [{ id: 1, status: 'in_progress', conclusion: null, joined: false }], [], 'UNKNOWN', 'unknown', true],
];

// C16: a read that is not at the exact head, or is cut short, is never GREEN.
const C16 = [
  ['C16', 'the rollup is not at the head', { rollupOid: OTHER }],
  ['C16b', 'the rollup has another page', { complete: false }],
];

test('the shared module reads C1 to C16 alike from GraphQL and REST', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  for (const [id, what, runs, statuses, state, result, running] of CASES) {
    const fromRollup = facts.rollup(runs, statuses).map(checks.fromRollup);
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    const fromRest = checks.fromRest({ checkRuns, workflowRuns, statuses });
    for (const [source, contexts] of [['rollup', fromRollup], ['rest', fromRest]]) {
      const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts, required: ['validate'] });
      assert.equal(read.state, state, `${id} ${what} (${source})`);
      const check = checks.checkResult(contexts.filter(context => context.name === 'validate'));
      assert.deepEqual({ result: check.result, running: check.running }, { result, running }, `${id} ${what} (${source})`);
      // Only C11 and C12 fail through skipped or neutral runs alone.
      assert.equal(check.skipped, ['C11', 'C12'].includes(id), `${id} ${what} (${source}): skipped`);
    }
  }
  for (const [id, what, extra] of C16) {
    const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup([{ id: 1 }]).map(checks.fromRollup), required: ['validate'], ...extra });
    assert.equal(read.state, 'UNKNOWN', `${id} ${what}`);
  }
  // A run whose id or app cannot be read is unknown too, and so is an unknown status state.
  for (const [what, contexts] of [
    ['no id', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: null, app: 15368, workflow: 'w.yml', event: 'push' }]],
    ['no app', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: 1, app: null, workflow: null, event: null }]],
    ['a completed run with no conclusion', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: null, id: 1, app: 15368, workflow: 'w.yml', event: 'push' }]],
    ['a status state it does not know', [{ kind: 'CheckRun', name: 'validate', status: 'COMPLETED', conclusion: 'SUCCESS', id: 1, app: 15368, workflow: 'w.yml', event: 'push' }, { kind: 'StatusContext', name: 'validate', state: 'MAYBE' }]],
  ]) assert.equal(checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts, required: ['validate'] }).state, 'UNKNOWN', what);
  // Several required checks: one red among green ones makes the head RED; failed outranks the rest.
  const three = [{ id: 1 }, { id: 2, name: 'plain-text', workflow: '.github/workflows/plain-text.yml' }, { id: 3, name: 'personal-data', workflow: '.github/workflows/personal-data-guard.yml', conclusion: 'failure' }, { id: 4, name: 'personal-data', workflow: '.github/workflows/personal-data-guard.yml', event: 'push', status: 'in_progress', conclusion: null }];
  const read = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup(three).map(checks.fromRollup), required: ['validate', 'plain-text', 'personal-data'] });
  assert.deepEqual([read.state, read.required_total, read.required_passed, read.failing], ['RED', 3, 2, ['personal-data']]);
  // GitHub's own isRequired flags add to the binding's list.
  const flagged = checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: facts.rollup([{ id: 1 }, { id: 2, name: 'lint', workflow: '.github/workflows/lint.yml', conclusion: 'failure' }], [], { required: true }).map(checks.fromRollup), required: [] });
  assert.deepEqual([flagged.state, flagged.failing], ['RED', ['lint']]);
  assert.equal(checks.evaluate({ head: HEAD, rollupOid: HEAD, contexts: [], required: [] }).reason, 'NO_REQUIRED_CHECKS');
});

// The programme's pull request read: GraphQL first, and its REST fallback.
function programmeRead(runs, statuses, { rollupOid = HEAD, complete = true } = {}) {
  const graphql = new ProgrammeGraphReader({ repository: 'owner/a', transport: { graphql: () => ({ repository: { defaultBranchRef: { name: 'main' }, pullRequest: {
    number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, baseRefName: 'main', mergeable: 'MERGEABLE',
    commits: { nodes: [{ commit: { oid: rollupOid, statusCheckRollup: { state: 'SUCCESS', contexts: { pageInfo: { hasNextPage: !complete }, nodes: facts.rollup(runs, statuses) } } } }] },
  } } }) } }).pullRequest(7);
  const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
  const answers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length + (complete ? 0 : 100), check_runs: checkRuns },
    [`repos/owner/a/actions/runs?head_sha=${HEAD}&per_page=100`]: { total_count: workflowRuns.length, workflow_runs: workflowRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: statuses.length, statuses },
  };
  const rest = new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: (method, endpoint) => (Object.hasOwn(answers, endpoint) ? { status: 200, json: answers[endpoint] } : { status: 404, json: null }) } }).restPullRequest(7);
  return [['graphql', graphql], ['rest', rest]];
}

test('the programme reads C1 to C16 the strict way, from its GraphQL read and its REST fallback', () => {
  for (const [id, what, runs, statuses, state] of CASES) {
    for (const [source, pr] of programmeRead(runs, statuses)) {
      const read = evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, configured: ['validate'] });
      assert.equal(read.state, state, `${id} ${what} (${source})`);
    }
  }
  const [[, offHead]] = programmeRead([{ id: 1 }], [], { rollupOid: OTHER });
  assert.equal(evaluateChecks({ head: offHead.head, rollupOid: offHead.rollupOid, contexts: offHead.contexts, complete: offHead.complete, configured: ['validate'] }).state, 'UNKNOWN', 'C16 off the head');
  for (const [source, pr] of programmeRead([{ id: 1 }], [], { complete: false })) {
    assert.equal(evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, configured: ['validate'] }).state, 'UNKNOWN', `C16b cut short (${source})`);
  }
});

// A token without Actions (read) on a private repository: GitHub refuses the workflow runs (REST 403, or a
// GraphQL FORBIDDEN error on `checkSuite.workflowRun` with partial data). Every programme read stops and
// names the permission; none reads the checks as passed or done.
test('a refused workflow-runs read stops every programme check read, naming the Actions (read) permission', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const refusal = { code: 'CHECKS_NEED_ACTIONS_READ', message: /needs the Actions \(read\) permission/ };
  const { check_runs: checkRuns } = facts.rest([{ id: 1 }]);
  const restAnswers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length, check_runs: checkRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: 0, statuses: [] },
  };
  const restRefused = (method, endpoint) => (endpoint.startsWith('repos/owner/a/actions/runs')
    ? { status: 403, json: { message: 'Resource not accessible by integration' } } : { status: 200, json: restAnswers[endpoint] });
  assert.throws(() => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: restRefused } }).restPullRequest(7), refusal, 'REST fallback');
  // GraphQL: the rollup's workflow run is refused and comes back null beside the error.
  const forbidden = prefix => ({ type: 'FORBIDDEN', path: [...prefix, 'checkSuite', 'workflowRun'], message: 'Resource not accessible by integration' });
  const node = { ...facts.rollup([{ id: 1 }])[0], checkSuite: { app: { databaseId: checks.ACTIONS_APP }, workflowRun: null } };
  const commit = { oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: [node] } } };
  const pull = { number: 7, title: 't', body: '', state: 'OPEN', isDraft: false, merged: false, headRefOid: HEAD, headRefName: 'pr-7', baseRefName: 'main', mergeable: 'MERGEABLE',
    files: { pageInfo: { hasNextPage: false }, nodes: [] }, comments: { nodes: [] }, commits: { nodes: [{ commit }] } };
  const graphqlRefused = path => () => ({ status: 200, json: { data: { repository: { defaultBranchRef: { name: 'main', target: { oid: OTHER, committedDate: '2026-12-01T00:00:00Z', ...commit } }, p7: pull, pullRequest: pull } }, errors: [forbidden(path)] } });
  const reader = request => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request, graphql: (query, variables) => GitHubTransport.prototype.graphql.call({ request }, query, variables) } });
  const rollupPath = ['repository', 'p7', 'commits', 'nodes', 0, 'commit', 'statusCheckRollup', 'contexts', 'nodes', 0];
  assert.throws(() => reader(graphqlRefused(rollupPath)).pullRequests([7]), refusal, 'batched pull requests');
  assert.throws(() => reader(graphqlRefused(rollupPath)).boardingFacts([7]), refusal, 'boarding');
  assert.throws(() => reader(graphqlRefused(['repository', 'pullRequest', ...rollupPath.slice(2)])).pullRequest(7), refusal, 'one pull request');
  // The cloud sweep's request counter and the installation's token router answer GraphQL the same way.
  const { SweepRequests } = require('../../skills/github-program-reconciler/scripts/programme-sweep.cjs');
  const { InstallationTransport } = require('../../skills/github-program-reconciler/scripts/programme-installation.cjs');
  for (const [what, graphql] of [['sweep', SweepRequests.prototype.graphql], ['installation', InstallationTransport.prototype.graphql]]) {
    const request = graphqlRefused(['repository', 'pullRequest', ...rollupPath.slice(2)]);
    assert.throws(() => graphql.call({ request }, 'query', {}), refusal, what);
  }
  // Another GraphQL error is not called a missing permission.
  const other = () => ({ status: 200, json: { data: null, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: 'Could not resolve' }] } });
  assert.throws(() => reader(other).boardingFacts([7]), { code: 'BOARDING_UNREAD' });
  assert.equal(checks.runsRefused([{ type: 'FORBIDDEN', path: ['repository', 'p7', 'files'] }]), false, 'a refusal elsewhere is not the runs read');
});

// GitHub answers a spent rate limit with 403 too (primary: a "rate limit exceeded" message and
// x-ratelimit-remaining 0; secondary: its own message, often with retry-after), or with 429. That is a
// rate limit, not the missing permission: the read still stops (GH_FAILED), but never names Actions (read).
// Red on the parent: every 403 or 404 on the workflow runs was called the missing permission.
const RATE_LIMITED = [
  ['the primary rate limit', { status: 403, json: { message: 'API rate limit exceeded for installation ID 12345.' }, headers: { 'x-ratelimit-remaining': '0' } }],
  ['the secondary rate limit', { status: 403, json: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' }, headers: { 'retry-after': '60' } }],
  ['a spent limit shown only by its headers', { status: 403, json: { message: 'Forbidden' }, headers: { 'x-ratelimit-remaining': '0' } }],
  ['a 429', { status: 429, json: { message: 'Too many requests' } }],
];
const REFUSED = [
  ['an App token without Actions (read)', { status: 403, json: { message: 'Resource not accessible by integration' }, headers: { 'x-ratelimit-remaining': '4000' } }],
  ['a fine-grained token without it', { status: 403, json: { message: 'Resource not accessible by personal access token' } }],
  ['a private repository it cannot see', { status: 404, json: { message: 'Not Found' } }],
];

test('a rate-limited workflow-runs read is named as GitHub\'s rate limit, never as the missing Actions (read) permission', () => {
  const { check_runs: checkRuns } = facts.rest([{ id: 1 }]);
  const answers = {
    'repos/owner/a/pulls/7': { number: 7, title: 't', body: '', state: 'open', draft: false, merged: false, head: { sha: HEAD }, base: { ref: 'main', repo: { default_branch: 'main' } } },
    [`repos/owner/a/commits/${HEAD}/check-runs?per_page=100`]: { total_count: checkRuns.length, check_runs: checkRuns },
    [`repos/owner/a/commits/${HEAD}/status`]: { total_count: 0, statuses: [] },
  };
  // GitHubTransport.parse keeps the headers beside the answer, not in it.
  const answer = ({ status, json, headers = {} }) => Object.defineProperty({ status, json }, 'headers', { value: headers, enumerable: false });
  const read = runs => new ProgrammeGraphReader({ repository: 'owner/a', transport: { request: (method, endpoint) => (endpoint.startsWith('repos/owner/a/actions/runs')
    ? answer(runs) : { status: 200, json: answers[endpoint] }) } }).restPullRequest(7);
  for (const [what, runs] of RATE_LIMITED) {
    assert.throws(() => read(runs), error => error.code === 'GH_FAILED' && !/Actions \(read\)/.test(error.message), what);
  }
  for (const [what, runs] of REFUSED) assert.throws(() => read(runs), { code: 'CHECKS_NEED_ACTIONS_READ', message: /needs the Actions \(read\) permission/ }, what);
});

// The person's own `gh` sign-in reads the checks for the merge-train finder and `land` (gh api
// --paginate), the refresh landing and the merge card check (gh api): gh prints GitHub's message and
// status on stderr, which each wrapper keeps on the error it throws as `answer`. A refused workflow-runs
// read stops naming the permission; a rate limit or any other failure stays the error it was. Each
// wrapper runs for real here against a stand-in `gh` that answers as GitHub's CLI does.
const GH_REFUSED = ['gh: Resource not accessible by integration (HTTP 403)', 'gh: Not Found (HTTP 404)'];
const GH_NOT_REFUSED = ['gh: API rate limit exceeded for user ID 1. (HTTP 403)', 'gh: You have exceeded a secondary rate limit. (HTTP 403)', 'gh: Server Error (HTTP 502)', 'error connecting to api.github.com'];

// Loads `file` afresh with every `gh` it starts answered by `answer(args)` ({ status, stdout, stderr });
// git and every other program run for real. `swaps` replaces modules the file requires by relative name.
function withGh(file, answer, swaps = {}) {
  const Module = require('node:module');
  const vm = require('node:vm');
  const real = require('node:child_process');
  const spawnSync = (command, args, options) => (/^gh(\.exe)?$/i.test(path.basename(String(command)))
    ? { status: 0, stdout: '', stderr: '', ...answer(args) } : real.spawnSync(command, args, options));
  const dir = path.dirname(file);
  const local = name => {
    if (name === 'node:child_process') return { ...real, spawnSync };
    if (Object.hasOwn(swaps, name)) return swaps[name];
    return require(name.startsWith('.') ? path.resolve(dir, name) : name);
  };
  local.main = null;
  const loaded = { exports: {} };
  vm.runInThisContext(Module.wrap(fs.readFileSync(file, 'utf8').replace(/^#!.*/, '')), { filename: file })(loaded.exports, local, loaded, file, dir);
  return loaded.exports;
}

// GitHub as gh shows it: the pull request and empty check lists, and the workflow runs answered by
// `runs` (gh's stderr on a failed read). --paginate --jq prints one value a line, so an empty list is
// no output.
const ghAnswer = (runs, pulls = {}) => args => {
  const endpoint = args.find(arg => arg.startsWith('repos/')) || '';
  if (endpoint.includes('/actions/runs')) return { status: 1, stderr: runs };
  const pull = /\/pulls\/(\d+)$/.exec(endpoint);
  if (pull) return { stdout: JSON.stringify(pulls[pull[1]]) };
  if (args.includes('--paginate')) return { stdout: '' };
  if (endpoint.includes('/check-runs')) return { stdout: JSON.stringify({ total_count: 0, check_runs: [] }) };
  if (endpoint.includes('/status')) return { stdout: JSON.stringify({ total_count: 0, statuses: [] }) };
  return { status: 1, stderr: `gh: unexpected read ${endpoint} (HTTP 418)` };
};
const SCRIPTS = path.resolve(__dirname, '..', 'scripts');

test('a refused workflow-runs read through each gh wrapper names the Actions (read) permission; a rate limit or other failure does not', () => {
  const checks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
  const named = /needs the Actions \(read\) permission/;
  // The merge-train finder (and land): gh api --paginate.
  for (const stderr of GH_REFUSED) {
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), ghAnswer(stderr));
    assert.throws(() => finder.readCommitChecks('owner/a', HEAD), error => error.code === checks.RUNS_REFUSED_CODE && named.test(error.message), `finder: ${stderr}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), ghAnswer(stderr));
    assert.throws(() => finder.readCommitChecks('owner/a', HEAD), error => error.code === undefined && !named.test(error.message) && error.message.includes(stderr), `finder: ${stderr}`);
  }
  // The refresh landing: gh api through its full path, read page by page.
  const refresh = stderr => withGh(path.join(SCRIPTS, 'toolkit-cloud-workflows-refresh.cjs'), ghAnswer(stderr), { './claude-process-launch.cjs': { resolvePathExecutable: name => name } });
  for (const stderr of GH_REFUSED) {
    assert.throws(() => checks.readRest(refresh(stderr).ghApi, 'owner/a', HEAD), error => error.code === checks.RUNS_REFUSED_CODE && named.test(error.message), `refresh: ${stderr}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    assert.throws(() => checks.readRest(refresh(stderr).ghApi, 'owner/a', HEAD), error => error.name === 'RefreshError' && !named.test(error.message), `refresh: ${stderr}`);
  }
  // The merge card check: gh api, exit 2 either way, naming the permission only on a refusal.
  const card = stderr => {
    const err = [];
    const pulls = { 7: { state: 'open', merged: false, head: { sha: HEAD }, base: { sha: OTHER }, body: 'UAT: NOT_REQUIRED (internal)\n' } };
    const code = withGh(path.join(SCRIPTS, 'toolkit-merge-card-ready.cjs'), ghAnswer(stderr, pulls)).main(['--repo', 'owner/a', '--pr', '7', '--head', HEAD],
      { stdout: { write: () => {} }, stderr: { write: text => err.push(text) }, scope: () => ({ eligible: true, reasons: [] }), binding: () => ({ repository: 'owner/a', required: ['validate'] }) });
    return { code, err: err.join('') };
  };
  for (const stderr of GH_REFUSED) {
    const result = card(stderr);
    assert.deepEqual([result.code, named.test(result.err)], [2, true], `card: ${stderr}: ${result.err}`);
  }
  for (const stderr of GH_NOT_REFUSED) {
    const result = card(stderr);
    assert.equal(result.code, 2, `card: ${stderr}`);
    assert.match(result.err, /^Merge card check could not finish: GitHub could not be read for repos\/owner\/a\/actions\/runs\. /, `card: ${stderr}`);
    assert.doesNotMatch(result.err, named, `card: ${stderr}`);
  }
});

// Train `land` reads main's checks and the train pull request's own through the finder's gh reads. Red
// before the follow-ups: a refused workflow-runs read said only "read them again".
test('train land names the Actions (read) permission when GitHub refuses the workflow runs, and not on a rate limit', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const trainHead = first.result.head;
  const land = stderr => {
    const answer = ghAnswer(stderr, { 50: { state: 'open', merged: false, head: { sha: trainHead }, body: '' }, 1: { state: 'open', merged: false, head: { sha: one }, body: MEMBER_BODY } });
    const finder = withGh(path.join(SCRIPTS, 'toolkit-merge-train-finder.cjs'), answer);
    const loaded = withGh(path.join(SCRIPTS, 'toolkit-merge-train.cjs'), answer, { './toolkit-merge-train-finder.cjs': finder });
    return loaded.run(['land', '--manifest', first.out, '--pr', '50', '--head', trainHead, '--main', 'main'], f.repo, f.opts);
  };
  const lines = result => result.problems.filter(problem => /checks at [0-9a-f]{12} could not be read/.test(problem));
  const refused = land(GH_REFUSED[0]);
  assert.equal(refused.ok, false);
  const permission = 'GitHub refused the workflow runs at the head, which say which workflow made each check run; the token needs the Actions (read) permission. No check reads as passed or done without them';
  assert.deepEqual(lines(refused), [
    `main's checks at ${first.result.main.slice(0, 12)} could not be read: ${permission}, then land`,
    `the train pull request's checks at ${trainHead.slice(0, 12)} could not be read: ${permission}, then land`,
  ], refused.problems.join('\n'));
  const limited = land(GH_NOT_REFUSED[0]);
  assert.equal(limited.ok, false);
  assert.deepEqual(lines(limited), [
    `main's checks at ${first.result.main.slice(0, 12)} could not be read: read them again, then land`,
    `the train pull request's checks at ${trainHead.slice(0, 12)} could not be read: read them again, then land`,
  ], limited.problems.join('\n'));
});

// find's --live facts: one ready pull request (#7) with a PASS at its head, the given checks there, and
// the same checks at main's head (committed long ago, so a check with no run there is not running).
function findFacts(f, number, head, runs, statuses) {
  const G1 = 'Route: host-verified opus-5.5/high pin=owner-claude/BUILDER';
  const G2 = 'Route: host-verified opus-5.5/xhigh pin=owner-claude/opus';
  const file = path.join(f.root, `facts-${number}-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main',
    pulls: [{ number, draft: false, base: { ref: 'main' }, head: { sha: head }, body: `Change.\n\n${G1}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #1` }],
    comments: { [number]: [{ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2}\nLows: 0\nMediums: 0`, author_association: 'OWNER', created_at: '2026-12-06T08:00:00Z' }] },
    files: { [number]: ['b.txt'] },
    ...facts.live(head, runs, statuses), ...facts.live(null, runs, statuses), main_committed_at: '2026-12-01T00:00:00Z',
  }));
  return file;
}

test('the merge-train finder boards only C1, C8 and C8b, and main\'s CI runs only while a deciding run, a status or an unplaced run does', t => {
  const f = fixture(t);
  const head = f.branch('pr-7', { 'b.txt': 'b\n' });
  for (const [id, what, runs, statuses, , result, running] of CASES) {
    const out = path.join(f.root, `found-${id}.json`);
    const found = train.run(['find', '--out', out, '--live', findFacts(f, 7, head, runs, statuses)], f.repo, f.opts);
    const boards = result === 'passed';
    // One ready pull request with main free merges alone; any other is skipped with its reason.
    assert.equal(found.skipped.some(line => /^#7: required checks not green: validate$/.test(line)), !boards, `${id} ${what}: ${JSON.stringify(found.skipped)}`);
    assert.equal(found.main_ci, running ? 'running' : 'done', `${id} ${what}: main's CI`);
  }
});

// Train `land` refuses a train while the merged binding lists no required check; the finder boards
// nothing then either, naming why. Red on the parent: the finder read an empty list as every check green.
test('the merge-train finder boards nothing while the merged binding lists no required check, as land refuses', t => {
  const f = fixture(t);
  const head = f.branch('pr-7', { 'b.txt': 'b\n' });
  f.governed(null, { required_checks: [] });
  const found = train.run(['find', '--out', path.join(f.root, 'found-empty.json'), '--live', findFacts(f, 7, head, [{ id: 1 }], [])], f.repo, f.opts);
  assert.deepEqual(found.ready, []);
  assert.equal(found.written, false);
  assert.deepEqual(found.skipped, ['#7: the merged binding lists no required check, so nothing shows it passes CI: set the required checks (refresh governance)']);
});

// The refresh landing's decision for refresh pull request #7 at HEAD with these checks. `runsError`: the
// error the person's gh sign-in throws for the workflow-runs read instead.
function refreshDecide(ctx, runs, statuses, { cut = false, runsError = null } = {}) {
  const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
  const github = endpoint => {
    const slug = refreshFixture.SLUG;
    if (endpoint.startsWith(`repos/${slug}/pulls?state=open`)) return [{ number: 7, head: { ref: REFRESH_BRANCH, sha: HEAD, repo: { full_name: slug, owner: { type: 'User' } } }, base: { ref: 'main' } }];
    if (endpoint === `repos/${slug}/actions/variables/TOOLKIT_REF`) return null;
    if (endpoint === `repos/${slug}/commits/${HEAD}/check-runs?per_page=100&page=1`) return { total_count: checkRuns.length + (cut ? 1 : 0), check_runs: checkRuns };
    if (endpoint === `repos/${slug}/actions/runs?head_sha=${HEAD}&per_page=100&page=1`) {
      if (runsError) throw runsError;
      return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
    }
    if (endpoint === `repos/${slug}/commits/${HEAD}/status`) return { total_count: statuses.length, statuses };
    throw new Error(`unexpected read ${endpoint}`);
  };
  return new RefreshLanding({ root: ctx.repo, registryOptions: ctx.registryOptions, github, fetch: () => true,
    proof: () => ({ prove: () => ({ proved: true, commit: 'c'.repeat(40), files: ['.github/workflows/plain-text.yml'] }) }) }).decide();
}

test('the refresh landing lands C1, C8 and C8b only; a failed or missing check needs attention, a running one waits, an unreadable one holds', t => {
  const ctx = refreshFixture.context(t);
  const routes = { passed: 'land', failed: 'attention', missing: 'attention', pending: 'wait', unknown: 'hold' };
  const decide = (runs, statuses, options) => refreshDecide(ctx, runs, statuses, options);
  for (const [id, what, runs, statuses, , result] of CASES) {
    const landing = decide(runs, statuses);
    assert.equal(landing.route, routes[result], `${id} ${what}: ${landing.line}`);
    if (result === 'missing') assert.match(landing.line, /validate has no GitHub Actions run/, id);
  }
  const cut = decide([{ id: 1 }], [], { cut: true });
  assert.deepEqual([cut.route, /could not be read in full/.test(cut.line)], ['hold', true], `C16b cut short: ${cut.line}`);
});

// Red on the parent: a refused workflow-runs read held with "the pull request's checks could not be read"
// and no word of the permission.
test('the refresh landing holds on a refused workflow-runs read naming the Actions (read) permission, and on a rate limit without it', t => {
  const ctx = refreshFixture.context(t);
  // As toolkit-cloud-workflows-refresh.cjs ghApi throws it: its own line, and GitHub's answer from gh's stderr.
  const refused = (status, stderr) => Object.defineProperty(new Error(`GitHub refused GET repos/x/actions/runs (HTTP ${status}).`), 'answer', { value: { status, message: stderr } });
  for (const [status, stderr] of [[403, 'gh: Resource not accessible by integration (HTTP 403)'], [404, 'gh: Not Found (HTTP 404)']]) {
    const landing = refreshDecide(ctx, [{ id: 1 }], [], { runsError: refused(status, stderr) });
    assert.equal(landing.route, 'hold', stderr);
    assert.match(landing.line, /needs the Actions \(read\) permission/, stderr);
  }
  const limited = refreshDecide(ctx, [{ id: 1 }], [], { runsError: refused(403, 'gh: API rate limit exceeded for user ID 1. (HTTP 403)') });
  assert.equal(limited.route, 'hold');
  assert.doesNotMatch(limited.line, /Actions \(read\)/);
  assert.match(limited.line, /could not be read; try again at a later turn/);
});

// The merge card check (toolkit-merge-card-ready.cjs) posts the owner's card only when the pull request's
// required checks read GREEN at its head, through the same reader. Red on the parent: it read only the
// newest validate.yml run, so another app's failure (C3, C3b), a failing status (C4, C4b), a failing
// second workflow or pull request run (C6, C7), a skipped or neutral run (C11, C12) and a red second
// required check all read ready.
test('the merge card check is ready only when every required check reads GREEN at the head (C1 to C16)', () => {
  const card = require('../scripts/toolkit-merge-card-ready.cjs');
  const BODY = 'Change.\n\nUAT: NOT_REQUIRED (internal)\n';
  const check = (runs, statuses = [], { required = ['validate'], cut = false, runsError = null } = {}) => {
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    const github = route => {
      if (route === 'repos/owner/a/pulls/7') return { state: 'open', merged: false, head: { sha: HEAD }, base: { sha: OTHER }, body: BODY };
      if (route === `repos/owner/a/commits/${HEAD}/check-runs?per_page=100&page=1`) return { total_count: checkRuns.length + (cut ? 1 : 0), check_runs: checkRuns };
      if (route === `repos/owner/a/actions/runs?head_sha=${HEAD}&per_page=100&page=1`) {
        if (runsError) throw runsError;
        return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      }
      if (route === `repos/owner/a/commits/${HEAD}/status`) return { total_count: statuses.length, statuses };
      // The parent's one read: validate.yml's runs on the head, as GitHub lists them.
      if (route.startsWith(`repos/owner/a/actions/workflows/validate.yml/runs?head_sha=${HEAD}`)) {
        return { workflow_runs: workflowRuns.filter(run => run.path === '.github/workflows/validate.yml')
          .map(run => ({ ...run, head_sha: HEAD, created_at: new Date(Date.UTC(2026, 11, 6, 8, run.id % 1000)).toISOString() })) };
      }
      throw new Error(`unexpected read ${route}`);
    };
    return card.check({ repository: 'owner/a', number: 7, head: HEAD }, { github, scope: () => ({ eligible: true, reasons: [] }), binding: () => ({ repository: 'owner/a', required }) });
  };
  const results = CASES.map(([id, what, runs, statuses, state]) => [id, what, state, check(runs, statuses)]);
  for (const [id, what, state, result] of results) assert.equal(result.ready, state === 'GREEN', `${id} ${what}: ${result.reasons.join(' | ')}`);
  for (const [id, what, state, result] of results) assert.equal(result.checks.state, state, `${id} ${what}`);
  assert.equal(check([{ id: 1 }], [], { cut: true }).ready, false, 'C16b cut short');
  // Several required checks: a red plain-text beside a green validate holds the card, naming it.
  const two = check([{ id: 1 }, { id: 2, name: 'plain-text', workflow: '.github/workflows/plain-text.yml', conclusion: 'failure' }], [], { required: ['validate', 'plain-text'] });
  assert.equal(two.ready, false);
  assert.ok(two.reasons.some(reason => /^plain-text failed at this head/.test(reason)), two.reasons.join(' | '));
  // A body edit after the last green run starts a new run: still running, so the card waits.
  const edited = check([{ id: 1 }, { id: 2, status: 'in_progress', conclusion: null }]);
  assert.ok(edited.reasons.some(reason => /^validate is still running at this head: a body, title or branch change starts a new run; wait for it to go green/.test(reason)), edited.reasons.join(' | '));
  // With no required check listed, nothing shows the head passes CI.
  const none = check([{ id: 1 }], [], { required: [] });
  assert.equal(none.ready, false);
  assert.ok(none.reasons.some(reason => /lists no required check/.test(reason)), none.reasons.join(' | '));
  // A refused workflow-runs read cannot finish the check, and says which permission it needs.
  const refused = Object.defineProperty(new card.ReadError('GitHub could not be read for repos/owner/a/actions/runs'), 'answer', { value: { status: 403, message: 'gh: Resource not accessible by integration (HTTP 403)' } });
  assert.throws(() => check([{ id: 1 }], [], { runsError: refused }), error => error instanceof card.ReadError && /needs the Actions \(read\) permission/.test(error.message));
});

test('train land refuses unless the train pull request\'s own required checks are GREEN at --head', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const trainHead = first.result.head;
  const land = (runs, statuses = []) => {
    const file = path.join(f.root, `land-${Math.random().toString(16).slice(2)}.json`);
    // main is done (its head committed long ago with validate green there).
    fs.writeFileSync(file, JSON.stringify({ 50: { state: 'OPEN', head: trainHead, body: '' }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY },
      ...facts.live(null, [{ id: 1, event: 'push' }]), main_committed_at: '2026-12-01T00:00:00Z', ...facts.live(trainHead, runs, statuses) }));
    return train.run(['land', '--manifest', first.out, '--pr', '50', '--head', trainHead, '--main', 'main', '--live', file], f.repo, f.opts);
  };
  const trainProblem = result => result.problems.filter(problem => /train pull request's (required )?checks|lists no required check/.test(problem));
  const red = land([{ id: 1, conclusion: 'failure' }]);
  assert.equal(red.ok, false);
  assert.deepEqual(trainProblem(red), [`the train pull request's required checks are not green at ${trainHead.slice(0, 12)} (validate failed): land once they are green`]);
  // One row per outcome (each land re-runs verify, so the whole table would outrun the file's time budget;
  // the module and the other readers run every row).
  for (const [id, what, runs, statuses, state] of CASES.filter(([id]) => ['C2', 'C10', 'C15'].includes(id))) {
    const result = land(runs, statuses);
    assert.equal(trainProblem(result).length === 0, state === 'GREEN', `${id} ${what}: ${result.problems.join(' | ')}`);
  }
  const green = land([{ id: 1 }]);
  assert.deepEqual(green.problems, [], green.problems.join('\n'));
  assert.equal(green.ok, true);
  // With no required check listed, nothing shows the train passes CI.
  f.governed(null, { required_checks: [] });
  assert.match(trainProblem(land([{ id: 1 }]))[0] || '', /lists no required check/);
});

// One run family per head. A required check's workflow runs on pull requests and on pushes to main only:
// a push to any other branch or a tag lands on a pull request's head (or main's) as a second producer of
// the same name, which GitHub calls ambiguous and the reader above must then read twice. Branch and tag
// pushes are scanned by the push scan workflow, under its own job name that no rule requires.
// Red on the parent: plain-text and personal-data also ran on push to every branch, and personal-data on
// every tag.
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TEMPLATES = path.join(REPO_ROOT, 'skills', 'secure-ci-cd', 'templates', 'github-actions');
// The `on:` block of a workflow as { event: { filter: [values] } }; a line it cannot place throws, so a
// trigger written another way is read, not passed.
function triggersOf(text) {
  const block = /^on:[ \t]*\n((?:[ \t]+[^\n]*\n|\n)*)/m.exec(text.replace(/\r\n/g, '\n'));
  assert.ok(block, 'the workflow has an on: block');
  const values = raw => raw.replace(/^\[|\]$/g, '').split(',').map(value => value.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const out = {};
  let event = null, filter = null;
  for (const line of block[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    let match;
    if ((match = /^ {2}([\w-]+):[ \t]*$/.exec(line))) { event = match[1]; filter = null; out[event] = {}; }
    else if (event && (match = /^ {4}([\w-]+):[ \t]*(.*)$/.exec(line))) { filter = match[1]; out[event][filter] = values(match[2]); }
    else if (filter && (match = /^ {6}- (.+)$/.exec(line))) out[event][filter].push(...values(match[1]));
    else assert.fail(`unread trigger line: ${line}`);
  }
  return out;
}
const jobNames = text => [...(text.replace(/\r\n/g, '\n').split(/^jobs:[ \t]*$/m)[1] || '').matchAll(/^ {2}([\w-]+):[ \t]*$/gm)].map(match => match[1]);
const ONCE_PER_HEAD = event => {
  const { pull_request: pullRequest, push, ...other } = event;
  assert.deepEqual(Object.keys(other), [], 'no trigger but pull_request and push to main');
  assert.ok(pullRequest, 'runs on pull requests');
  assert.deepEqual(Object.keys(pullRequest).filter(filter => filter !== 'types'), [], 'every pull request, any branch');
  assert.deepEqual(push, { branches: ['main'] }, 'push to main only: no other branch, no tag');
};

test('each required check runs once per head: on pull requests and on pushes to main only', () => {
  const binding = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github', 'toolkit-programme.json'), 'utf8'));
  const dir = path.join(REPO_ROOT, '.github', 'workflows');
  const workflows = fs.readdirSync(dir).filter(file => /\.ya?ml$/.test(file)).map(file => ({ file, text: fs.readFileSync(path.join(dir, file), 'utf8') }));
  assert.deepEqual([...binding.required_checks].sort(), ['personal-data', 'plain-text', 'validate']);
  for (const name of binding.required_checks) {
    const owners = workflows.filter(entry => jobNames(entry.text).includes(name));
    assert.equal(owners.length, 1, `${name} is a job in one workflow`);
    ONCE_PER_HEAD(triggersOf(owners[0].text));
  }
  // The shipped templates every governed repository copies carry the same triggers.
  for (const file of ['plain-text.yml', 'personal-data-guard.yml']) ONCE_PER_HEAD(triggersOf(fs.readFileSync(path.join(TEMPLATES, file), 'utf8')));
});

test('the push scan workflow scans other branches and every tag under a name no rule requires', () => {
  const binding = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github', 'toolkit-programme.json'), 'utf8'));
  const text = fs.readFileSync(path.join(TEMPLATES, 'personal-data-push.yml'), 'utf8').replace(/\r\n/g, '\n');
  assert.deepEqual(triggersOf(text), { push: { 'branches-ignore': ['main'], tags: ['**'] } });
  assert.deepEqual(jobNames(text), ['personal-data-push']);
  for (const name of binding.required_checks) assert.ok(!jobNames(text).includes(name), `${name} is not a job here`);
  assert.match(text, /^permissions:\n {2}contents: read\n/m);
  assert.match(text, /run: node \.github\/scripts\/personal-data-guard\.cjs ci\n$/);
  // The guard template and this one run the same steps with the same pins; only the triggers and the
  // job's name differ.
  const steps = body => body.replace(/\r\n/g, '\n').split(/^ {4}steps:$/m)[1];
  assert.equal(steps(text), steps(fs.readFileSync(path.join(TEMPLATES, 'personal-data-guard.yml'), 'utf8')));
  // This repository carries it as a managed copy, as any governed repository does.
  const installer = require('../../skills/secure-ci-cd/scripts/install-personal-data-guard.cjs');
  assert.equal(installer.workflowState(fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'personal-data-push.yml'), 'utf8'), 'personal-data-push').state, 'current');
  assert.ok(installer.WORKFLOWS.includes('personal-data-push'));
});
