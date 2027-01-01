'use strict';

// Check facts in GitHub's own shapes, for tests of the readers that judge required checks
// (required-checks.cjs). The shapes copy a real pull request head read on 6 December 2026: REST check
// runs (`commits/<sha>/check-runs`) carry their app and check suite, the workflow runs at that head
// (`actions/runs?head_sha=<sha>`) carry the check suite, workflow file and event, and GraphQL rollup
// nodes carry the same through `checkSuite { app workflowRun { event file { path } } }`.
//
// A run spec: { name = 'validate', id = 1, status = 'completed', conclusion = 'success' (null while
// running), workflow = '.github/workflows/validate.yml', event = 'pull_request', app = 15368,
// rules = null (the repository of an organisation's required workflow, whose file `workflow` then is: read live
// on 17 December 2026, its run gives the plain path, and only the workflow's address names the other repository),
// minute = id (when it completed), joined = true (false: its workflow run is not listed), suite = id (its
// check suite; a re-run of a job keeps its workflow run's suite, and the run list shows that run once), jobs = true
// (false: a workflow run with no check run yet), runStatus = status (its workflow run's, where that goes on after it) }.

const ACTIONS = 15368;
const START = Date.UTC(2026, 11, 6, 8, 0);

function spec(run) {
  return { name: 'validate', id: 1, status: 'completed', conclusion: 'success', workflow: '.github/workflows/validate.yml', event: 'pull_request', app: ACTIONS, rules: null, joined: true, jobs: true, runStatus: run.status ?? 'completed', ...run, minute: run.minute ?? run.id ?? 1 };
}

const suiteOf = run => 128577000000 + (run.suite ?? run.id);
const completedAt = run => (run.status === 'completed' ? new Date(START + run.minute * 60000).toISOString() : null);

const REPOSITORY = 'example/repo';
// A workflow's page in this repository, as GraphQL gives it.
const workflowPage = run => `/${REPOSITORY}/actions/workflows/${run.rules ? `required/${run.rules}/${run.workflow}` : run.workflow.split('/').at(-1)}`;

// REST: { check_runs, workflow_runs }. Only Actions runs belong to a workflow run.
function rest(runs) {
  const all = runs.map(spec);
  return {
    check_runs: all.filter(run => run.jobs).map(run => ({ id: 145767000000 + run.id, name: run.name, status: run.status, conclusion: run.conclusion, completed_at: completedAt(run), app: { id: run.app }, check_suite: { id: suiteOf(run) } })),
    workflow_runs: [...new Map(all.filter(run => run.app === ACTIONS && run.joined).map(run => [suiteOf(run), run])).values()]
      .map(run => ({ id: 47550000000 + (run.suite ?? run.id), check_suite_id: suiteOf(run), event: run.event, path: run.workflow, status: run.runStatus, conclusion: run.runStatus === 'completed' ? run.conclusion : null,
        workflow_url: `https://api.github.com/repos/${REPOSITORY}/actions/${run.rules ? 'required_workflows' : 'workflows'}/372043429` })),
  };
}

// A REST commit status: { context, state }.
const status = (state, context = 'validate') => ({ context, state });

// The keys a find or land --live file holds for the checks at `sha` (null: main's head).
function live(sha, runs, statuses = []) {
  const { check_runs: checks, workflow_runs: workflowRuns } = rest(runs);
  if (sha === null) return { main_checks: checks, main_workflow_runs: workflowRuns, main_statuses: statuses };
  return { checks: { [sha]: checks }, workflow_runs: { [sha]: workflowRuns }, statuses: { [sha]: statuses } };
}

// Several heads' --live keys merged: entries are [sha, runs, statuses?].
function liveAll(entries) {
  const out = { checks: {}, workflow_runs: {}, statuses: {} };
  for (const [sha, runs, statuses = []] of entries) {
    const one = live(sha, runs, statuses);
    Object.assign(out.checks, one.checks);
    Object.assign(out.workflow_runs, one.workflow_runs);
    Object.assign(out.statuses, one.statuses);
  }
  return out;
}

// GraphQL statusCheckRollup nodes.
function rollup(runs, statuses = [], { required = false } = {}) {
  return [
    ...runs.map(spec).map(run => ({ __typename: run.jobs ? 'CheckRun' : 'WorkflowRun', runStatus: run.runStatus.toUpperCase(), databaseId: 145767000000 + run.id, name: run.name, status: run.status.toUpperCase(), conclusion: run.conclusion ? run.conclusion.toUpperCase() : null,
      completedAt: completedAt(run), isRequired: required,
      checkSuite: { app: { databaseId: run.app }, workflowRun: run.app === ACTIONS && run.joined ? { event: run.event, file: { path: run.workflow }, workflow: { resourcePath: workflowPage(run) } } : null } })),
    ...statuses.map(entry => ({ __typename: 'StatusContext', context: entry.context, state: entry.state.toUpperCase(), isRequired: required })),
  ];
}

// A workflow run with no check run yet is in no list of check runs. GitHub leaves the runs of these events out of a commit's statusCheckRollup, and lists them everywhere else: in the
// commit's check suites and over REST. Every fake below answers both ways from one list of rollup nodes, so a reader
// that takes the rollup for the whole list fails here as it would live.
const UNROLLED = new Set(['workflow_dispatch', 'schedule', 'issues', 'issue_comment', 'workflow_run']);
const rolled = nodes => nodes.filter(node => node.__typename !== 'WorkflowRun' && !UNROLLED.has(node.checkSuite?.workflowRun?.event));

// `nodes` at one commit as GraphQL's `status` and `checkSuites` give them, a suite a run, the page of `size` suites
// after `after`.
function suites(nodes, { repository = REPOSITORY, size = 100, after = 0 } = {}) {
  const statuses = nodes.filter(node => node.__typename === 'StatusContext').map(({ context, state }) => ({ context, state }));
  const all = nodes.filter(node => node.__typename !== 'StatusContext').map(({ __typename, runStatus, checkSuite, databaseId, name, status, conclusion }) => {
    const run = checkSuite?.workflowRun || null;
    return { ...(runStatus ? { status: runStatus } : {}), app: checkSuite?.app || null, workflowRun: run && { ...run, file: run.file ? { repositoryName: repository, ...run.file } : null },
      checkRuns: { pageInfo: { hasNextPage: false }, nodes: __typename === 'WorkflowRun' ? [] : [{ databaseId, name, status, conclusion }] } };
  });
  return { status: statuses.length ? { contexts: statuses } : null, checkSuites: { pageInfo: { hasNextPage: all.length > after + size, endCursor: String(after + size) }, nodes: all.slice(after, after + size) } };
}

// GitHub's answer to a whole-list GraphQL query (commit-checks.cjs), or null for any other: `nodesAt(sha)` gives the
// rollup nodes of a commit's whole list, or null for a commit GitHub does not have.
function wholeAnswer(query, nodesAt, repository = REPOSITORY) {
  const asked = [...String(query).matchAll(/(c\d+): object\(oid:"([0-9a-f]{40})"\)/g)];
  if (!asked.length) return null;
  const page = { repository, size: Number(/checkSuites\(first:(\d+)/.exec(query)[1]), after: Number(/after:"(\d+)"/.exec(query)?.[1] || 0) };
  return { data: { repository: { nameWithOwner: repository, ...Object.fromEntries(asked.map(([, key, sha]) => [key, nodesAt(sha) && suites(nodesAt(sha), page)])) } } };
}

// The REST answers to a check read by name at a commit, or null for another endpoint: its check runs, and the
// workflow runs of one of their check suites (`suite` a run's id here).
function namedAnswer(endpoint, nodesAt) {
  const url = new URL(endpoint, 'https://api.github.com/');
  const runsAt = /\/commits\/([0-9a-f]{40})\/check-runs$/.exec(url.pathname);
  const lower = value => (value ? value.toLowerCase() : null);
  const runs = sha => (nodesAt(sha) || []).filter(node => node.__typename !== 'StatusContext');
  if (runsAt && url.searchParams.has('check_name')) {
    const found = runs(runsAt[1]).filter(node => node.__typename !== 'WorkflowRun' && node.name === url.searchParams.get('check_name'));
    return { total_count: found.length, check_runs: found.map(node => ({ id: node.databaseId, name: node.name, status: lower(node.status), conclusion: lower(node.conclusion), app: node.checkSuite?.app ? { id: node.checkSuite.app.databaseId } : null, check_suite: { id: node.databaseId } })) };
  }
  if (/\/actions\/runs$/.test(url.pathname) && url.searchParams.has('head_sha')) {
    const suite = Number(url.searchParams.get('check_suite_id')), event = url.searchParams.get('event');
    const found = runs(url.searchParams.get('head_sha')).filter(node => node.checkSuite?.workflowRun && (!suite || node.databaseId === suite) && (!event || node.checkSuite.workflowRun.event === event));
    return { total_count: found.length, workflow_runs: found.map(node => ({ id: node.databaseId, check_suite_id: node.databaseId, status: lower(node.runStatus), event: node.checkSuite.workflowRun.event, path: node.checkSuite.workflowRun.file?.path, workflow_url: `https://api.github.com/repos/example/repo/actions/${/\/required\//.test(node.checkSuite.workflowRun.workflow?.resourcePath) ? 'required_workflows' : 'workflows'}/1` })) };
  }
  return null;
}

// A transport's `request` that answers every read of a commit's whole list from `nodesAt(sha)`, and the rest with `other`.
function answering(nodesAt, other, repository = REPOSITORY) {
  return (method, endpoint, body, options) => {
    const whole = endpoint === 'graphql' ? wholeAnswer(body.query, nodesAt, repository) : method === 'GET' && namedAnswer(endpoint, nodesAt);
    return whole ? { status: 200, json: whole } : other(method, endpoint, body, options);
  };
}

const GREEN = Object.freeze([{ id: 1 }]);
const RUNNING = Object.freeze([{ id: 9, status: 'in_progress', conclusion: null }]);

// The default branch's workflow files that place each required check's one producer (toolkit-governance-
// protection.cjs requiredCheckProducers): `validate` from `.github/workflows/validate.yml`, as this
// repository's own default branch has it. `workflow(job)` is one plain workflow running `job` on pull
// requests and pushes to main.
const workflow = (...jobs) => ['name: CI', 'on:', '  pull_request:', '  push:', '    branches: [main]', 'jobs:',
  ...jobs.flatMap(job => [`  ${job}:`, '    runs-on: ubuntu-latest', '    steps:', '      - run: node --version']), ''].join('\n');
const WORKFLOWS = Object.freeze({ '.github/workflows/validate.yml': workflow('validate') });
// Workflow files where P3 cannot place `validate`: two workflow files each have a job of that name.
const UNPLACED = Object.freeze({ ...WORKFLOWS, '.github/workflows/validate-extra.yml': workflow('validate') });

// The same files as GitHub's GraphQL answers `object(expression: "HEAD:.github/workflows")` (a Tree whose
// entries carry each blob's text), the shape the programme's pull request reads fold in.
function workflowTree(files = WORKFLOWS) {
  return { __typename: 'Tree', entries: Object.entries(files).map(([file, text]) => ({ name: file.replace(/^\.github\/workflows\//, ''), type: 'blob', mode: 0o100644,
    object: { byteSize: Buffer.byteLength(text), isBinary: false, isTruncated: false, text } })) };
}

// A commit in the git repository at `repo` holding only `files` (not on any branch), as git reads the
// default-branch commit a merged binding was read from. Its SHA.
function workflowsCommit(repo, files = WORKFLOWS) {
  const { spawnSync } = require('node:child_process');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'check-facts-index-')), 'index');
  const git = (args, input) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', input, env: { ...process.env, GIT_INDEX_FILE: index }, windowsHide: true });
    if (result.status !== 0) throw new Error(`git ${args[0]}: ${result.stderr}`);
    return result.stdout.trim();
  };
  try {
    for (const [file, text] of Object.entries(files)) git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], text)},${file}`]);
    return git(['commit-tree', git(['write-tree']), '-m', 'workflows']);
  } finally { fs.rmSync(path.dirname(index), { recursive: true, force: true }); }
}

// Points this computer's read of the merged binding of `repo` at `commit` (the default-branch commit it
// was read from), leaving the binding itself as it is.
function bindAt(repo, registryOptions, commit) {
  const fs = require('node:fs');
  const governance = require('../../scripts/toolkit-governance-state.cjs');
  const bindingCache = require('../../scripts/toolkit-governance-binding.cjs');
  const file = bindingCache.cacheFileFor(governance.userStateDirectory(registryOptions), governance.readIdentity(repo).repository_id);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), commit }));
}

module.exports = Object.freeze({ ACTIONS, GREEN, RUNNING, UNPLACED, WORKFLOWS, answering, bindAt, live, liveAll, namedAnswer, rest, rolled, rollup, status, suites, UNROLLED, wholeAnswer, workflow, workflowTree, workflowsCommit });
