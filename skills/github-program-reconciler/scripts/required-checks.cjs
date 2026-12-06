'use strict';

// The one strict reader of "are the required checks green at this head", shared by every Toolkit merge
// path: the programme (READY_TO_CLOSE, boarding and main's CI), the merge-train finder and `land`, and
// the refresh landing. Pure: the callers read GitHub and pass the check contexts in.
//
// The failure it prevents: a merge path reading GREEN while a required check is red or still running,
// because a second run, a second workflow, another app or a commit status reports the same name and the
// reader let the wrong one decide. Where GitHub cannot protect the branch (a private repository on
// GitHub Free) these readers are the only gate before a merge.
//
// Who may do what, for one required check name at one head:
//   GitHub Actions (app 15368)   its runs are the only ones that can make the check pass;
//   any other app                its runs can only fail it, hold it (running) or make it unknown;
//   a commit status              the same: never a pass on its own, a failed or pending one holds it;
//   a second workflow or event   a producer of its own: its newest run must pass too.
// A producer is (app, workflow file, event). Within a producer the newest run (highest id) decides; an
// older run beside it, cancelled or not, is set aside. A merge path acts only on GREEN at the exact head.
//
// Each required name reads as:
//   passed   at least one Actions producer exists, every producer's newest run completed SUCCESS, and
//            no same-named status is failed, pending or unreadable;
//   failed   a deciding run or a status failed, or a deciding run ended skipped, neutral, cancelled with
//            nothing newer, timed out, stale or any other conclusion that is not SUCCESS;
//   pending  a deciding run or a status is still running;
//   missing  nothing failed or runs, but no Actions run exists (another app's pass or a status alone,
//            or only a matrix leg such as `validate (x)`, which is another name);
//   unknown  a run's id or app, or an Actions run's workflow file or event, cannot be read, or a
//            completed run or a status has a result this reader does not know.
// The order is failed, then pending, then unknown, then missing, then passed.
//
// A check is running when a deciding run or a status is still going, or when a run that cannot be placed
// (its id, app, workflow file or event unreadable) has not completed: main's CI and a lone landing wait on it.
// A failed check is `skipped` when only skipped or neutral runs failed it (a matrix placeholder, a job
// its workflow skipped): it fails a required check all the same, but is not a failing job to name.
//
// Which workflow file and event made an Actions run comes from the workflow runs at the head (REST
// `actions/runs`, GraphQL `checkSuite.workflowRun`). An App installation token reads them only with the
// Actions (read) permission on a private repository; a refused read is never read as passed or as done:
// the callers stop with RUNS_REFUSED, which names the permission.
//
// evaluate() turns those into one state: RED (a failed check), PENDING (a pending or missing check),
// UNKNOWN (an unknown check; or the read is not at the exact head, is cut short, or lists no required
// check), else GREEN.

const ACTIONS_APP = 15368;
const SHA = /^[0-9a-f]{40}$/;
const RUN_FAILED = new Set(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE', 'SKIPPED', 'NEUTRAL']);
const RUN_SKIPPED = new Set(['SKIPPED', 'NEUTRAL']);
const STATUS_FAILED = new Set(['FAILURE', 'ERROR']);
const STATUS_PENDING = new Set(['PENDING', 'EXPECTED']);

const RUNS_PERMISSION = 'Actions (read)';
const RUNS_REFUSED = `GitHub refused the workflow runs at the head, which say which workflow made each check run; the token needs the ${RUNS_PERMISSION} permission. No check reads as passed or done without them.`;

// Whether a GraphQL answer's errors refuse a check run's workflow run (`checkSuite.workflowRun`).
function runsRefused(errors) {
  return Array.isArray(errors) && errors.some(error => Array.isArray(error?.path) && error.path.includes('workflowRun')
    && (error.type === 'FORBIDDEN' || /not accessible by integration/i.test(String(error.message || ''))));
}

// The GraphQL selection a check run needs here (statusCheckRollup contexts).
const ROLLUP_CHECK_RUN = 'databaseId name status conclusion checkSuite { app { databaseId } workflowRun { event file { path } } }';

const upper = value => (typeof value === 'string' ? value.toUpperCase() : null);
const text = value => (typeof value === 'string' && value.trim() ? value : null);
const id = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

function contextName(context) { return context.name || ''; }

function isStatus(context) { return context.kind === 'StatusContext'; }

// One statusCheckRollup node (GraphQL) as a context.
function fromRollup(node) {
  if (node?.__typename === 'StatusContext') return { kind: 'StatusContext', name: node.context || '', state: upper(node.state), required: node.isRequired === true };
  const run = node?.checkSuite?.workflowRun;
  return { kind: 'CheckRun', name: node?.name || '', status: upper(node?.status), conclusion: upper(node?.conclusion), required: node?.isRequired === true,
    id: id(node?.databaseId), app: id(node?.checkSuite?.app?.databaseId), workflow: text(run?.file?.path), event: text(run?.event) };
}

// REST answers for one commit as contexts: its check runs (`commits/<sha>/check-runs`), the workflow
// runs at that head (`actions/runs?head_sha=<sha>`), joined to the check runs by check suite, and its
// combined status's statuses (`commits/<sha>/status`). REST never says which checks are required.
function fromRest({ checkRuns = [], workflowRuns = [], statuses = [] } = {}) {
  const suites = new Map();
  for (const run of workflowRuns) {
    const suite = id(run?.check_suite_id);
    if (suite) suites.set(suite, suites.has(suite) ? null : run);
  }
  return [
    ...checkRuns.map(check => {
      const run = suites.get(id(check?.check_suite?.id)) || null;
      return { kind: 'CheckRun', name: check?.name || '', status: upper(check?.status), conclusion: upper(check?.conclusion), required: false,
        id: id(check?.id), app: id(check?.app?.id), workflow: text(run?.path), event: text(run?.event) };
    }),
    ...statuses.map(status => ({ kind: 'StatusContext', name: status?.context || '', state: upper(status?.state), required: false })),
  ];
}

function runResult(run) {
  if (run.status !== 'COMPLETED') return 'pending';
  if (run.conclusion === 'SUCCESS') return 'passed';
  return RUN_FAILED.has(run.conclusion) ? 'failed' : 'unknown';
}

function statusResult(status) {
  if (status.state === 'SUCCESS') return 'passed';
  if (STATUS_PENDING.has(status.state)) return 'pending';
  return STATUS_FAILED.has(status.state) ? 'failed' : 'unknown';
}

// One name's contexts: { result, running, skipped }. `running` is true when a deciding run, a status or
// a run that cannot be placed is still going, whatever else the check shows (main's CI and lone landings
// wait on it); `skipped` when only skipped or neutral runs failed it.
function checkResult(named) {
  const results = [];
  const producers = new Map();
  let actions = false;
  let unplaced = false;
  let hard = false;
  for (const context of named) {
    if (isStatus(context)) {
      const result = statusResult(context);
      if (result === 'failed') hard = true;
      results.push(result);
      continue;
    }
    const readable = id(context.id) && id(context.app) && (context.app !== ACTIONS_APP || (text(context.workflow) && text(context.event)));
    if (!readable) {
      if (context.status !== 'COMPLETED') unplaced = true;
      results.push('unknown');
      continue;
    }
    if (context.app === ACTIONS_APP) actions = true;
    const key = JSON.stringify([context.app, context.workflow || null, context.event || null]);
    const newest = producers.get(key);
    if (!newest || context.id > newest.id) producers.set(key, context);
  }
  for (const run of producers.values()) {
    const result = runResult(run);
    if (result === 'failed' && !RUN_SKIPPED.has(run.conclusion)) hard = true;
    results.push(result);
  }
  const running = results.includes('pending') || unplaced;
  if (results.includes('failed')) return { result: 'failed', running, skipped: !hard };
  if (results.includes('pending')) return { result: 'pending', running, skipped: false };
  if (results.includes('unknown')) return { result: 'unknown', running, skipped: false };
  if (!actions) return { result: 'missing', running, skipped: false };
  return { result: 'passed', running, skipped: false };
}

// Every name's result among `contexts`: Map<name, { result, running, skipped }>, for `names` (default: every name).
function checkResults(contexts, names = null) {
  const list = names || [...new Set(contexts.map(contextName))].filter(Boolean);
  return new Map(list.map(name => [name, checkResult(contexts.filter(context => contextName(context) === name))]));
}

// Required checks at the exact head. Required = GitHub's isRequired flags plus `required` (the merged
// binding's list). { state, required_total, required_passed, at_head, missing, failing, pending,
// unknown, reason }.
function evaluate({ head, rollupOid, contexts = [], complete = true, required = [] }) {
  const empty = { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: SHA.test(String(head || '')) ? head : null, missing: [], failing: [], pending: [], unknown: [], reason: null };
  if (!SHA.test(String(head || ''))) return { ...empty, reason: 'NO_HEAD' };
  if (rollupOid !== head) return { ...empty, reason: 'ROLLUP_NOT_AT_HEAD' };
  if (complete !== true) return { ...empty, reason: 'CHECKS_INCOMPLETE' };
  const names = [...new Set([...contexts.filter(context => context.required).map(contextName), ...required])].filter(Boolean).sort();
  if (!names.length) return { ...empty, reason: 'NO_REQUIRED_CHECKS' };
  const results = checkResults(contexts, names);
  const named = result => names.filter(name => results.get(name).result === result);
  const failing = named('failed');
  const missing = named('missing');
  const pending = named('pending');
  const unknown = named('unknown');
  let state = 'GREEN';
  if (failing.length) state = 'RED';
  else if (pending.length || missing.length) state = 'PENDING';
  else if (unknown.length) state = 'UNKNOWN';
  return { state, required_total: names.length, required_passed: named('passed').length, at_head: head, missing, failing, pending, unknown, reason: null };
}

module.exports = Object.freeze({ ACTIONS_APP, ROLLUP_CHECK_RUN, RUNS_PERMISSION, RUNS_REFUSED, checkResult, checkResults, contextName, evaluate, fromRest, fromRollup, runsRefused });
