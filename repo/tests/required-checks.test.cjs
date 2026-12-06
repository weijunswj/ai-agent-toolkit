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
// C7; the refresh landing landed C2 to C7, C11 and C12; land never read the train's own checks.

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
  ['C9', 'same producer: an older pass completes after a newer failure', [{ id: 1, minute: 9 }, { id: 2, conclusion: 'failure', minute: 5 }], [], 'RED', 'failed', false],
  ['C10', 'same producer: the newer run is still running', [{ id: 1, minute: 2 }, { id: 2, status: 'in_progress', conclusion: null }], [], 'PENDING', 'pending', true],
  ['C11', 'the deciding run was skipped', [{ id: 1, conclusion: 'skipped' }], [], 'RED', 'failed', false],
  ['C12', 'the deciding run is neutral', [{ id: 1, conclusion: 'neutral' }], [], 'RED', 'failed', false],
  ['C13', 'the deciding run was cancelled, nothing newer', [{ id: 1, conclusion: 'cancelled' }], [], 'RED', 'failed', false],
  ['C13b', 'an older cancelled run beside a newer pass is set aside', [{ id: 1, conclusion: 'cancelled', minute: 2 }, { id: 2, minute: 5 }], [], 'GREEN', 'passed', false],
  ['C14', 'only a matrix leg runs, under another name', [{ id: 1, name: 'validate (x)' }], [], 'PENDING', 'missing', false],
  ['C15', 'an Actions run whose workflow run cannot be read', [{ id: 1, joined: false }], [], 'UNKNOWN', 'unknown', false],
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
      assert.deepEqual(checks.checkResult(contexts.filter(context => context.name === 'validate')), { result, running }, `${id} ${what} (${source})`);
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

// find's --live facts: one ready pull request (#7) with a PASS at its head, the given checks there, and
// the same checks at main's head (committed long ago, so a check with no run there is not running).
function findFacts(f, number, head, runs, statuses) {
  const G1 = 'Route: host-verified opus-5.5/high pin=owner-claude/BUILDER';
  const G2 = 'Route: host-verified opus-5.5/xhigh pin=owner-claude/opus';
  const file = path.join(f.root, `facts-${number}-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main',
    pulls: [{ number, draft: false, base: { ref: 'main' }, head: { sha: head }, body: `Change.\n\n${G1}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #1` }],
    comments: { [number]: [{ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2}`, author_association: 'OWNER', created_at: '2026-12-06T08:00:00Z' }] },
    files: { [number]: ['b.txt'] },
    ...facts.live(head, runs, statuses), ...facts.live(null, runs, statuses), main_committed_at: '2026-12-01T00:00:00Z',
  }));
  return file;
}

test('the merge-train finder boards only C1 and C8, and main\'s CI runs only while a deciding run or status does', t => {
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

test('the refresh landing lands C1 and C8 only; a failed or missing check needs attention, a running one waits, an unreadable one holds', t => {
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
