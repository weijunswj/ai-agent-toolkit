'use strict';

// The one strict reader of "are the required checks green at this head", shared by every Toolkit merge
// path: the programme (READY_TO_CLOSE, boarding and main's CI), the merge-train finder and `land`, the
// refresh landing and the merge card check. Pure: it starts no process and reads nothing itself; the
// callers read GitHub and pass the check contexts in (readRest reads through the caller's own REST GET).
//
// The failure it prevents: a merge path reading GREEN while a required check is red or still running,
// because a second run, a second workflow, another app or a commit status reports the same name and the
// reader let the wrong one decide. Where GitHub cannot protect the branch (a private repository on
// GitHub Free) these readers are the only gate before a merge.
//
// Who may do what, for one required check name at one head:
//   its own workflow file        GitHub Actions (app 15368) runs from the one workflow file the default
//                                branch's job named for the check sits in (the producer P3 places,
//                                toolkit-governance-protection.cjs requiredCheckProducers) are the only
//                                ones that can make the check pass;
//   another Actions workflow     a producer of its own: its newest run must pass too, but its pass alone
//                                never counts as the check's pass. So is an organisation's required
//                                workflow, whose file sits in another repository though GitHub gives its
//                                path as if it were in this one (workflowFile);
//   any other app                its runs can only fail it, hold it (running) or make it unknown;
//   a commit status              the same: never a pass on its own, a failed or pending one holds it;
//   a second event               a producer of its own: its newest run must pass too.
// A producer is (app, workflow file, event). Within a producer the newest run (highest id) decides; an
// older run beside it, cancelled or not, is set aside. A merge path acts only on GREEN at the exact head.
//
// The callers pass each name's own workflow file (`producers`, a Map read from the default branch's tree,
// never the head's, since a pull request can rewrite its own workflows). A `pull_request` run still runs
// the head's copy of its own file, so a pull request that edits that file's job is outside this reader:
// the owner's review of a workflow change covers it. A name the map leaves out (P3
// finds no producer, several, or a job whose expression, matrix or reusable name could report it) reads
// as before: any Actions producer's pass counts, a stated limit that P3 reports to the controller. With
// no map at all (the default branch's workflows could not be read) no name reads as passed.
//
// Each required name reads as:
//   passed   a run from the name's own workflow file exists (any Actions run for a name the map leaves
//            out), every producer's newest run completed SUCCESS, and no same-named status is failed,
//            pending or unreadable;
//   failed   a deciding run or a status failed, or a deciding run ended skipped, neutral, cancelled with
//            nothing newer, timed out, stale or any other conclusion that is not SUCCESS;
//   pending  a deciding run or a status is still running;
//   missing  nothing failed or runs, but no run from the name's own workflow file exists (another
//            workflow's, another app's or a status's pass alone, or only a matrix leg such as
//            `validate (x)`, which is another name);
//   unknown  a run's id or app, or an Actions run's workflow file or event, cannot be read, or a
//            completed run or a status has a result this reader does not know, or it would pass but the
//            default branch's workflows could not be read.
// The order is failed, then pending, then unknown, then missing, then passed.
//
// A check that has not failed is running too for as long as its own workflow file has a run at the head that is not
// finished, whatever the clock says, and with no run of its own yet it then reads pending, not missing. The failure it
// prevents: a job that waits for all the others has no check run until they end, so main read as passed while its tests
// still ran, and they ended red. A passed check still reads passed, so a run that a changed description starts holds no merge.
//
// A check is running when a deciding run or a status is still going, or when a run that cannot be placed
// (its id, app, workflow file or event unreadable) has not completed: main's CI and a lone landing wait on it.
// A failed check is `skipped` when only skipped or neutral runs failed it (a matrix placeholder, a job
// its workflow skipped): it fails a required check all the same, but is not a failing job to name.
//
// Which workflow file and event made an Actions run comes from the workflow runs at the head (REST
// `actions/runs`, GraphQL `checkSuite.workflowRun`). A token reads them only with the Actions (read)
// permission on a private repository; a refused read is never read as passed or as done: the callers
// stop with RUNS_REFUSED (code RUNS_REFUSED_CODE), which names the permission. GitHub answers a spent
// rate limit with 403 too, so a 403 or 404 counts as that refusal only when it is not a rate limit
// (runsReadFailure); a rate-limited read stops as the failed read it is, never naming the permission.
// GitHub may also hide the runs without refusing them: its REST list documents only 200 and 304, and
// `workflowRun` is nullable, with no documented error for a field an App may not read. So GitHub Actions
// check runs with not one workflow run beside them (runsHidden: an empty REST runs list, or every
// GraphQL `workflowRun` null) stop the same way, never read as "no runs": a token reads all of a head's
// workflow runs or none. One unplaced run beside a placed one, or a REST runs list that places none of
// them, reads unknown, as before; a head whose only Actions check runs were made outside any workflow
// run at it (by a workflow at another commit, through the Checks API) holds on that stop too, never passes.
//
// evaluate() turns those into one state: RED (a failed check), PENDING (a pending or missing check),
// UNKNOWN (an unknown check; or the read is not at the exact head, is cut short, lists no required
// check, or comes with no producer map: PRODUCERS_UNREADABLE), else GREEN.

const ACTIONS_APP = 15368;
const SHA = /^[0-9a-f]{40}$/;
const RUN_FAILED = new Set(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE', 'SKIPPED', 'NEUTRAL']);
const RUN_SKIPPED = new Set(['SKIPPED', 'NEUTRAL']);
const STATUS_FAILED = new Set(['FAILURE', 'ERROR']);
const STATUS_PENDING = new Set(['PENDING', 'EXPECTED']);

const RUNS_PERMISSION = 'Actions (read)';
const RUNS_REFUSED_CODE = 'CHECKS_NEED_ACTIONS_READ';
const RUNS_REFUSED = `GitHub refused the workflow runs at the head, or gave none beside its GitHub Actions check runs; they say which workflow made each check run, and the token needs the ${RUNS_PERMISSION} permission. No check reads as passed or done without them.`;
const RATE_LIMIT = /rate limit/i;

// Whether GitHub refused a request under a rate limit, primary or secondary, from the answer it gave
// ({ status, message, headers, errors }; `gh` gives the status and message on stderr, without headers).
// GitHub's REST and GraphQL rate-limit docs: a primary limit answers 403 or 429 with x-ratelimit-remaining
// 0 (GraphQL: 200 with an error and x-ratelimit-remaining 0); a secondary limit answers 403 or 429 (GraphQL:
// 200 or 403) with a message that names it, sometimes with retry-after. So: a 429; a 403 whose message
// names a rate limit or whose headers show the limit spent or ask to retry later; or a GraphQL 200 whose
// errors name one (type RATE_LIMITED, or the message) or come with the limit spent. Any other 403 is a
// permission refusal.
function rateLimited(answer) {
  const status = Number(answer?.status);
  const headers = answer?.headers || {};
  const spent = String(headers['x-ratelimit-remaining'] ?? '') === '0';
  if (status === 429) return true;
  if (status === 403) return RATE_LIMIT.test(String(answer?.message || '')) || spent || headers['retry-after'] !== undefined;
  const errors = Array.isArray(answer?.errors) ? answer.errors : [];
  return status === 200 && errors.length > 0 && (spent || errors.some(error => error?.type === 'RATE_LIMITED' || RATE_LIMIT.test(String(error?.message || ''))));
}

// How a failed REST read of the workflow runs reads, from the answer GitHub gave: 'rate-limited' when
// GitHub refused it under a rate limit (rateLimited); 'refused' for any other 403 or 404 (the token may
// not read the runs); else 'failed'.
function runsReadFailure(answer) {
  if (rateLimited(answer)) return 'rate-limited';
  const status = Number(answer?.status);
  return status === 403 || status === 404 ? 'refused' : 'failed';
}

// The error a failed workflow-runs read stops with: the permission stop (RUNS_REFUSED) when the answer
// kept on `error.answer` is a refusal, else the error itself.
function runsReadError(error) {
  return runsReadFailure(error?.answer) === 'refused' ? runsRefusedError() : error;
}

const runsRefusedError = () => Object.assign(new Error(RUNS_REFUSED), { code: RUNS_REFUSED_CODE });

// Whether an answer hid the workflow runs (see the header): GitHub Actions check runs are there and not
// one of them carries the workflow run that made it. GraphQL's WorkflowRun.event is never null, so a run
// with neither a workflow file nor an event came with no workflow run. A REST read passes the workflow
// runs it was given (`workflowRuns`): only an empty list hid them; a list whose runs place none of the
// check runs is another fault, which reads unknown.
function runsHidden(contexts, workflowRuns = null) {
  if (Array.isArray(workflowRuns) && workflowRuns.length) return false;
  const actions = contexts.filter(context => !isStatus(context) && context.app === ACTIONS_APP);
  return actions.length > 0 && actions.every(context => !text(context.workflow) && !text(context.event));
}

// The contexts as read, or the permission stop when the answer hid the workflow runs (runsHidden). Every
// reader of GitHub's answers passes its contexts through this before judging them.
function stopIfRunsHidden(contexts, workflowRuns = null) {
  if (runsHidden(contexts, workflowRuns)) throw runsRefusedError();
  return contexts;
}

// Whether a GraphQL answer's errors refuse a check run's workflow run (`checkSuite.workflowRun`).
function runsRefused(errors) {
  return Array.isArray(errors) && errors.some(error => Array.isArray(error?.path) && error.path.includes('workflowRun')
    && (error.type === 'FORBIDDEN' || /not accessible by integration/i.test(String(error.message || ''))));
}

// The GraphQL selection a check run needs here (statusCheckRollup contexts).
const ROLLUP_CHECK_RUN = 'databaseId name status conclusion checkSuite { app { databaseId } workflowRun { event file { path } workflow { resourcePath } } }';

const upper = value => (typeof value === 'string' ? value.toUpperCase() : null);
const text = value => (typeof value === 'string' && value.trim() ? value : null);
const id = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

// The workflow file a run came from. A required workflow of an organisation runs here from a file of another
// repository, yet `path` reads like this repository's own; only the run's workflow `address` says so (read live
// on 17 December 2026: REST `workflow_url` `.../actions/required_workflows/<id>`, GraphQL `resourcePath`
// `/<owner>/<repo>/actions/workflows/required/<owner>/<repo>/<path>`). It is named apart, so it never passes a
// check whose own file sits at the same path.
const REQUIRED_WORKFLOW = /\/actions\/(?:required_workflows|workflows\/required)\//;
function workflowFile(path, address) {
  return text(path) && REQUIRED_WORKFLOW.test(String(address || '')) ? `required:${path}` : text(path);
}

function contextName(context) { return context.name || ''; }

function isStatus(context) { return context.kind === 'StatusContext'; }

// One statusCheckRollup node (GraphQL) as a context.
function fromRollup(node) {
  if (node?.__typename === 'StatusContext') return { kind: 'StatusContext', name: node.context || '', state: upper(node.state), required: node.isRequired === true };
  const run = node?.checkSuite?.workflowRun;
  return { kind: 'CheckRun', name: node?.name || '', status: upper(node?.status), conclusion: upper(node?.conclusion), required: node?.isRequired === true,
    id: id(node?.databaseId), app: id(node?.checkSuite?.app?.databaseId), workflow: workflowFile(run?.file?.path, run?.workflow?.resourcePath), event: text(run?.event) };
}

// A workflow run that is not finished, as a context with no check's name: its jobs may not be there yet. None for a
// finished one, or where GitHub did not say.
function openRun(workflow, status) {
  return text(workflow) && text(status) && upper(status) !== 'COMPLETED' ? [{ kind: 'WorkflowRun', name: '', workflow, status: upper(status), required: false }] : [];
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
        id: id(check?.id), app: id(check?.app?.id), workflow: workflowFile(run?.path, run?.workflow_url), event: text(run?.event) };
    }),
    ...workflowRuns.flatMap(run => openRun(workflowFile(run?.path, run?.workflow_url), run?.status)),
    ...statuses.map(status => ({ kind: 'StatusContext', name: status?.context || '', state: upper(status?.state), required: false })),
  ];
}

// Every item of a REST list, up to ten pages of 100, read through the caller's `get(endpoint)`: { items, complete },
// `complete` false when the list runs past ten pages or its total cannot be read.
function restPages(get, endpoint, key) {
  const items = [];
  let total = null;
  for (let page = 1; page <= 10; page += 1) {
    const read = get(`${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=100&page=${page}`) || {};
    const list = Array.isArray(read[key]) ? read[key] : [];
    items.push(...list);
    total = Number(read.total_count);
    if (list.length < 100 || items.length >= total) break;
  }
  return { items, complete: Number.isSafeInteger(total) && items.length === total };
}

// The workflow runs of one REST list (restPages). A refused read throws the permission stop, any other failure
// as `get` threw.
function runPages(get, endpoint) {
  try { return restPages(get, endpoint, 'workflow_runs'); } catch (error) { throw runsReadError(error); }
}

// One commit's contexts read through the caller's REST GET, `get(endpoint)` (parsed JSON; it throws when
// GitHub cannot be read, keeping GitHub's answer on `error.answer`): its check runs, the workflow runs at it
// (restPages), and its combined status. { contexts, complete }. A refused workflow-runs read, or one that hid
// the runs (runsHidden), throws the permission stop; any other failure throws as `get` threw.
function readRest(get, repository, sha) {
  const checks = restPages(get, `repos/${repository}/commits/${sha}/check-runs`, 'check_runs');
  const runs = runPages(get, `repos/${repository}/actions/runs?head_sha=${sha}`);
  const status = get(`repos/${repository}/commits/${sha}/status`) || {};
  const statuses = Array.isArray(status.statuses) ? status.statuses : [];
  return { contexts: stopIfRunsHidden(fromRest({ checkRuns: checks.items, workflowRuns: runs.items, statuses }), runs.items),
    complete: checks.complete && runs.complete && Number(status.total_count || 0) === statuses.length };
}

// `contexts` (a statusCheckRollup at `sha`, commit-checks.cjs says what it leaves out) with every run of the
// checks `names` there that it does not hold, read by name: { contexts, complete }, throwing as readRest. For the
// default branch's head, which gathers a check suite for every issue and comment event since the last merge: 236
// of them took three pages and 6 seconds, one name under a second (read live on 20 December 2026), and the
// turn-end read has 8 seconds in all. Where a name has no run there, the runs its push started are read too: one may
// have no job yet.
function readNamed(get, repository, sha, names, contexts) {
  const seen = new Set(contexts.map(context => context.id).filter(Boolean));
  const lists = names.map(name => restPages(get, `repos/${repository}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}`, 'check_runs'));
  const hidden = [...new Map(lists.flatMap(list => list.items).filter(run => names.includes(run?.name) && !seen.has(id(run.id))).map(run => [run.id, run])).values()];
  const suites = [...new Set(hidden.filter(run => run.app?.id === ACTIONS_APP).map(run => id(run.check_suite?.id)))];
  // Their workflow runs, a suite at a time; past three, the whole list of the runs at the head costs less.
  const runs = (suites.length > 3 || suites.includes(null) ? [''] : suites.map(suite => `&check_suite_id=${suite}`))
    .map(only => (suites.length ? runPages(get, `repos/${repository}/actions/runs?head_sha=${sha}${only}`) : { items: [], complete: true }));
  const absent = names.some(name => ![...contexts, ...hidden].some(run => run.name === name));
  const pushed = absent ? runPages(get, `repos/${repository}/actions/runs?head_sha=${sha}&event=push`) : { items: [], complete: true };
  return { contexts: [...contexts, ...fromRest({ checkRuns: hidden, workflowRuns: runs.flatMap(list => list.items) }), ...fromRest({ workflowRuns: pushed.items })],
    complete: [...lists, ...runs, pushed].every(list => list.complete) };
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
// wait on it); `skipped` when only skipped or neutral runs failed it. `expected` is the name's own
// workflow file (only a run from it can pass the check), undefined for a name P3 cannot place (any
// Actions run can), or null when the default branch's workflows could not be read (nothing passes).
function checkResult(named, expected = undefined) {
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
    if (context.app === ACTIONS_APP && (typeof expected !== 'string' || context.workflow === expected)) actions = true;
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
  if (expected === null) return { result: 'unknown', running, skipped: false };
  return { result: 'passed', running, skipped: false };
}

// Every name's result among `contexts`: Map<name, { result, running, skipped }>, for `names` (default:
// every name). `producers` is the Map of each name's own workflow file (requiredCheckProducers); without
// one no name reads as passed, so a caller that decides a pass must pass it.
function checkResults(contexts, names = null, producers = null) {
  const list = names || [...new Set(contexts.map(contextName))].filter(Boolean);
  const expected = name => (producers instanceof Map ? producers.get(name) : null);
  const open = name => typeof expected(name) === 'string' && contexts.some(context => context.workflow === expected(name) && context.status !== 'COMPLETED');
  return new Map(list.map(name => {
    const check = checkResult(contexts.filter(context => contextName(context) === name), expected(name));
    return [name, check.result !== 'failed' && open(name) ? { ...check, result: check.result === 'missing' ? 'pending' : check.result, running: true } : check];
  }));
}

// Required checks at the exact head. Required = GitHub's isRequired flags plus `required` (the merged
// binding's list); `producers` is each name's own workflow file (checkResults). { state, required_total,
// required_passed, at_head, missing, failing, pending, unknown, reason }.
function evaluate({ head, rollupOid, contexts = [], complete = true, required = [], producers = null }) {
  const empty = { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: SHA.test(String(head || '')) ? head : null, missing: [], failing: [], pending: [], unknown: [], reason: null };
  if (!SHA.test(String(head || ''))) return { ...empty, reason: 'NO_HEAD' };
  if (rollupOid !== head) return { ...empty, reason: 'ROLLUP_NOT_AT_HEAD' };
  if (complete !== true) return { ...empty, reason: 'CHECKS_INCOMPLETE' };
  const names = [...new Set([...contexts.filter(context => context.required).map(contextName), ...required])].filter(Boolean).sort();
  if (!names.length) return { ...empty, reason: 'NO_REQUIRED_CHECKS' };
  if (!(producers instanceof Map)) return { ...empty, reason: 'PRODUCERS_UNREADABLE' };
  const results = checkResults(contexts, names, producers);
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

// The names whose deciding result at the head failed, each once. A failed run a newer run of the same
// producer replaced is not a failing job, and a name only skipped or neutral runs failed (a matrix
// placeholder, a job its workflow skipped) is one only when it is required.
function failingJobs(contexts, configured = []) {
  const required = new Set([...configured, ...contexts.filter(context => context.required).map(context => context.name)]);
  return [...checkResults(contexts)].filter(([name, check]) => check.result === 'failed' && (!check.skipped || required.has(name))).map(([name]) => name).sort();
}

// Whether a commit's message asks GitHub to start no push or pull request run for it, as a builder's save beside an open
// pull request does (repo/scripts/toolkit-unsaved-work.cjs). A required check then stays missing, which every reader
// above holds on; a reader that takes whatever checks there are asks this first, since those of other apps alone would
// read as all passed. The words may stand anywhere in the message, the trailer in its last lines.
const SKIPS_CHECKS = /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]|^skip-checks:[ \t]*true[ \t]*$/im;
const skipsChecks = message => typeof message === 'string' && SKIPS_CHECKS.test(message);

// Main red at its head, from the boarding read's default-branch facts: { head, failing, jobs } when a
// required check (every check there when none is required) failed, else null. `failing` names the
// required checks that failed, `jobs` every failing job (failingJobs: the job that broke, such as `gate`,
// beside the `validate` that reports it). With no required list, a name whose runs were all skipped or
// neutral is no failure (failingJobs's rule). A read cut short or missing decides nothing: { unread: true },
// which holds MAIN_RED as it stands. Pure.
function mainRedOf(main, required) {
  if (!main || !SHA.test(String(main.head || '')) || main.complete !== true || !Array.isArray(main.contexts)) return { unread: true };
  const failing = [...checkResults(main.contexts, required.length ? required : null)]
    .filter(([, check]) => check.result === 'failed' && (required.length > 0 || !check.skipped)).map(([name]) => name).sort();
  return failing.length ? { head: main.head, failing, jobs: failingJobs(main.contexts, required) } : null;
}

module.exports = Object.freeze({ ACTIONS_APP, ROLLUP_CHECK_RUN, RUNS_PERMISSION, RUNS_REFUSED, RUNS_REFUSED_CODE, checkResult, checkResults, contextName, evaluate, failingJobs, fromRest, fromRollup, mainRedOf, openRun, rateLimited, readNamed, readRest, REQUIRED_WORKFLOW,
  runsHidden, runsReadError, runsReadFailure, runsRefused, skipsChecks, stopIfRunsHidden });
