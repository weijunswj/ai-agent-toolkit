'use strict';

// One strict "are the required checks green" reader on every Toolkit merge path (required-checks.cjs).
// The closure matrix C1 to C16 runs as one table through each reader's real entry point: the shared
// module, the programme's pull request read (GraphQL rollup and its REST fallback) with evaluateChecks,
// the merge-train finder's `find` (its ready list and main's CI), the refresh landing's decision, and
// train `land`. Who may do what, per required name at one head:
//   GitHub Actions (app 15368)   its runs alone can make the check pass;
//   any other app                can only fail it, hold it or make it unknown;
//   a commit status              the same, never a pass on its own;
//   a second workflow or event   a producer of its own: its newest run must pass too.
// Red on the parent: the programme read C2, C5, C6, C7 and C9 GREEN; the finder boarded C3, C4, C6 and
// C7; the refresh landing landed C2 to C7, C11 and C12; land never read the train's own checks. Red at the
// first review head: C15b read main's CI as done, skipped and neutral jobs were named failing, and a
// refused workflow-runs read stopped with no word of the permission it needs.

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

test('the refresh landing lands C1, C8 and C8b only; a failed or missing check needs attention, a running one waits, an unreadable one holds', t => {
  const ctx = refreshFixture.context(t);
  const routes = { passed: 'land', failed: 'attention', missing: 'attention', pending: 'wait', unknown: 'hold' };
  const decide = (runs, statuses, { cut = false } = {}) => {
    const { check_runs: checkRuns, workflow_runs: workflowRuns } = facts.rest(runs);
    const github = endpoint => {
      const slug = refreshFixture.SLUG;
      if (endpoint.startsWith(`repos/${slug}/pulls?state=open`)) return [{ number: 7, head: { ref: REFRESH_BRANCH, sha: HEAD, repo: { full_name: slug, owner: { type: 'User' } } }, base: { ref: 'main' } }];
      if (endpoint === `repos/${slug}/actions/variables/TOOLKIT_REF`) return null;
      if (endpoint === `repos/${slug}/commits/${HEAD}/check-runs?per_page=100&page=1`) return { total_count: checkRuns.length + (cut ? 1 : 0), check_runs: checkRuns };
      if (endpoint === `repos/${slug}/actions/runs?head_sha=${HEAD}&per_page=100&page=1`) return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      if (endpoint === `repos/${slug}/commits/${HEAD}/status`) return { total_count: statuses.length, statuses };
      throw new Error(`unexpected read ${endpoint}`);
    };
    return new RefreshLanding({ root: ctx.repo, registryOptions: ctx.registryOptions, github, fetch: () => true,
      proof: () => ({ prove: () => ({ proved: true, commit: 'c'.repeat(40), files: ['.github/workflows/plain-text.yml'] }) }) }).decide();
  };
  for (const [id, what, runs, statuses, , result] of CASES) {
    const landing = decide(runs, statuses);
    assert.equal(landing.route, routes[result], `${id} ${what}: ${landing.line}`);
    if (result === 'missing') assert.match(landing.line, /validate has no GitHub Actions run/, id);
  }
  const cut = decide([{ id: 1 }], [], { cut: true });
  assert.deepEqual([cut.route, /could not be read in full/.test(cut.line)], ['hold', true], `C16b cut short: ${cut.line}`);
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
