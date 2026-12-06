'use strict';

// Check facts in GitHub's own shapes, for tests of the readers that judge required checks
// (required-checks.cjs). The shapes copy a real pull request head read on 6 December 2026: REST check
// runs (`commits/<sha>/check-runs`) carry their app and check suite, the workflow runs at that head
// (`actions/runs?head_sha=<sha>`) carry the check suite, workflow file and event, and GraphQL rollup
// nodes carry the same through `checkSuite { app workflowRun { event file { path } } }`.
//
// A run spec: { name = 'validate', id = 1, status = 'completed', conclusion = 'success' (null while
// running), workflow = '.github/workflows/validate.yml', event = 'pull_request', app = 15368,
// minute = id (when it completed), joined = true (false: its workflow run is not listed), suite = id (its
// check suite; a re-run of a job keeps its workflow run's suite, and the run list shows that run once) }.

const ACTIONS = 15368;
const START = Date.UTC(2026, 11, 6, 8, 0);

function spec(run) {
  return { name: 'validate', id: 1, status: 'completed', conclusion: 'success', workflow: '.github/workflows/validate.yml', event: 'pull_request', app: ACTIONS, joined: true, ...run, minute: run.minute ?? run.id ?? 1 };
}

const suiteOf = run => 128577000000 + (run.suite ?? run.id);
const completedAt = run => (run.status === 'completed' ? new Date(START + run.minute * 60000).toISOString() : null);

// REST: { check_runs, workflow_runs }. Only Actions runs belong to a workflow run.
function rest(runs) {
  const all = runs.map(spec);
  return {
    check_runs: all.map(run => ({ id: 145767000000 + run.id, name: run.name, status: run.status, conclusion: run.conclusion, completed_at: completedAt(run), app: { id: run.app }, check_suite: { id: suiteOf(run) } })),
    workflow_runs: [...new Map(all.filter(run => run.app === ACTIONS && run.joined).map(run => [suiteOf(run), run])).values()]
      .map(run => ({ id: 47550000000 + (run.suite ?? run.id), check_suite_id: suiteOf(run), event: run.event, path: run.workflow, status: run.status, conclusion: run.conclusion })),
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
      checkSuite: { app: { databaseId: run.app }, workflowRun: run.app === ACTIONS && run.joined ? { event: run.event, file: { path: run.workflow } } : null } })),
    ...statuses.map(entry => ({ __typename: 'StatusContext', context: entry.context, state: entry.state.toUpperCase(), isRequired: required })),
  ];
}

const GREEN = Object.freeze([{ id: 1 }]);
const RUNNING = Object.freeze([{ id: 9, status: 'in_progress', conclusion: null }]);

module.exports = Object.freeze({ ACTIONS, GREEN, RUNNING, live, liveAll, rest, rollup, status });
