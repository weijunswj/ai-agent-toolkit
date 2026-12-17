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
// check suite; a re-run of a job keeps its workflow run's suite, and the run list shows that run once) }.

const ACTIONS = 15368;
const START = Date.UTC(2026, 11, 6, 8, 0);

function spec(run) {
  return { name: 'validate', id: 1, status: 'completed', conclusion: 'success', workflow: '.github/workflows/validate.yml', event: 'pull_request', app: ACTIONS, rules: null, joined: true, ...run, minute: run.minute ?? run.id ?? 1 };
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
    check_runs: all.map(run => ({ id: 145767000000 + run.id, name: run.name, status: run.status, conclusion: run.conclusion, completed_at: completedAt(run), app: { id: run.app }, check_suite: { id: suiteOf(run) } })),
    workflow_runs: [...new Map(all.filter(run => run.app === ACTIONS && run.joined).map(run => [suiteOf(run), run])).values()]
      .map(run => ({ id: 47550000000 + (run.suite ?? run.id), check_suite_id: suiteOf(run), event: run.event, path: run.workflow, status: run.status, conclusion: run.conclusion,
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
    ...runs.map(spec).map(run => ({ __typename: 'CheckRun', databaseId: 145767000000 + run.id, name: run.name, status: run.status.toUpperCase(), conclusion: run.conclusion ? run.conclusion.toUpperCase() : null,
      completedAt: completedAt(run), isRequired: required,
      checkSuite: { app: { databaseId: run.app }, workflowRun: run.app === ACTIONS && run.joined ? { event: run.event, file: { path: run.workflow }, workflow: { resourcePath: workflowPage(run) } } : null } })),
    ...statuses.map(entry => ({ __typename: 'StatusContext', context: entry.context, state: entry.state.toUpperCase(), isRequired: required })),
  ];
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

module.exports = Object.freeze({ ACTIONS, GREEN, RUNNING, UNPLACED, WORKFLOWS, bindAt, live, liveAll, rest, rollup, status, workflow, workflowTree, workflowsCommit });
