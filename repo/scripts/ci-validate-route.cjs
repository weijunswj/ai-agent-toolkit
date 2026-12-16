#!/usr/bin/env node
'use strict';

// Full or light runs of Toolkit's two CI workflows: Validate (.github/workflows/validate.yml, its
// clock-ahead and hook-pack jobs) and Toolkit Tests (.github/workflows/toolkit-tests.yml, its legs).
//
//   node repo/scripts/ci-validate-route.cjs route validate|tests   the route job: prints mode=full or
//                                                   mode=light; for tests also each system's legs
//                                                   (linux=, windows=: the shard ids, as JSON, from
//                                                   the test config), which the leg jobs' matrix reads
//   node repo/scripts/ci-validate-route.cjs legs validate|tests    the gate or tests-gate job: the test job
//                                                   results and the run whose summaries to read
//   node repo/scripts/ci-validate-route.cjs tests-result           the tests-result job: waits for the
//                                                   newest Toolkit Tests run of this event on HEAD_SHA
//                                                   and fails unless its tests job passed
//
// A pull request title or body edit changes no code, so when an earlier run of the same workflow
// already tested exactly the same code, the edit run reuses that run's results of the workflow's
// reusable jobs (ci-test-shards.cjs WORKFLOWS) instead of running them again. "Exactly the same code"
// means all of these hold for the earlier run:
//   - it is the newest completed pull_request run of this workflow file, for the same head commit
//     and head repository, that ran its reusable jobs (an earlier light run, whose reusable jobs were
//     all skipped, is passed over; a newer run that ran and failed them means a full run), and not
//     this run;
//   - in its newest attempt every reusable job (each matrix member) concluded success;
//   - it kept every summary artifact the workflow names its tested commit by (each leg's summary for
//     Toolkit Tests, the clock-ahead summary for Validate) whose name ends with one tested commit, not
//     expired: this run's own (GITHUB_SHA, the pull request merge commit), or an older merge commit
//     of the same head into a base commit that today's base still contains. Today's base is the first
//     parent of this run's own merge commit; the base the event names can be older. Both rulesets on main
//     require the checks strictly, so a head behind the base merges only after an update (a new
//     head and a full run), and no later run at the head tested anything else, so reusing them
//     after a body edit adds no untested code, while the edit's own run checks the body and the
//     repository checks again. A merge commit that is not
//     the head merged into an ancestor of today's base, or any doubt reading it, means a full run.
// The route job reads the event: only the `edited` action without a base change can be light. Any
// other event, any doubt and any error is a full run, and the route job always exits 0, so it can
// only ever choose more testing. The gate job checks the chosen run again before it reuses it; there
// a failed check fails the job, since the route job had just accepted that run.
// The token is the workflow's own read-only token (actions: read). Nothing is written to GitHub.

const fs = require('node:fs');
const path = require('node:path');
const shards = require('./ci-test-shards.cjs');

const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RUN_ID = /^[1-9][0-9]{0,19}$/;
// How many earlier runs at the same head the route job looks at, newest first.
const MAX_CANDIDATES = 5;
// Files whose change on the base means an older base's results do not stand for today's run.
const RUN_INPUTS = Object.freeze([/^repo\/tests\//, /^repo\/contracts\/ci\//, /^\.github\/workflows\//, /^\.github\/actions\//, /^\.github\/toolkit-tests\.json$/, /^package(?:-lock)?\.json$/, /^\.nvmrc$/]);
// How long the tests-result job waits for the Toolkit Tests run of its commit: for it to start, and in all.
const TESTS_START_WAIT_MS = 5 * 60 * 1000;
const TESTS_WAIT_MS = 40 * 60 * 1000;
const TESTS_POLL_MS = 20 * 1000;

class RouteError extends Error {}

// The workflow a route, legs or tests-result call serves, by name (ci-test-shards.cjs WORKFLOWS).
function workflowProfile(name) {
  if (!Object.hasOwn(shards.WORKFLOWS, name)) throw new RouteError(`unknown workflow ${name}`);
  return shards.WORKFLOWS[name];
}

function readEvent(env) {
  if (!env.GITHUB_EVENT_PATH) return null;
  try { return JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')); } catch { return null; }
}

// What the event allows: a light run only for a pull request title or body edit with no base change.
// Returns { light: false, reason } or { light: true, head, headRepository, tested }.
function eventVerdict(env, event) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return { light: false, reason: `a ${env.GITHUB_EVENT_NAME || 'unknown'} event always runs in full` };
  if (!event || typeof event !== 'object') return { light: false, reason: 'the event could not be read' };
  if (event.action !== 'edited') return { light: false, reason: `a pull request ${event.action || 'unknown'} event always runs in full` };
  const changes = event.changes && typeof event.changes === 'object' ? event.changes : {};
  if (Object.hasOwn(changes, 'base')) return { light: false, reason: 'the base branch changed' };
  const pr = event.pull_request || {};
  const head = pr.head && pr.head.sha;
  const headRepository = pr.head && pr.head.repo && pr.head.repo.full_name;
  const tested = env.GITHUB_SHA;
  if (!SHA.test(head || '') || !SLUG.test(headRepository || '') || !SHA.test(tested || '')) return { light: false, reason: 'the event does not name the head, its repository or the tested commit' };
  return { light: true, head, headRepository, tested };
}

function apiClient(env, fetchImpl) {
  const repository = env.GITHUB_REPOSITORY || '';
  if (!SLUG.test(repository) || !env.GH_TOKEN) throw new RouteError('GITHUB_REPOSITORY and GH_TOKEN are needed to read earlier runs.');
  const base = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');
  return async (route) => {
    const response = await fetchImpl(`${base}/repos/${repository}/${route}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${env.GH_TOKEN}`, 'x-github-api-version': '2022-11-28' },
    });
    if (!response.ok) throw new RouteError(`GitHub answered ${response.status} for ${route.split('?')[0]}.`);
    return response.json();
  };
}

// Why the earlier run `run` cannot stand in for this run's test jobs, or null when it can. `jobs` is
// its newest attempt's job list and `artifacts` its artifact list. On success also returns the legs
// in the shape of toJSON(needs) for the test jobs.
function reuseProblem({ run, jobs, artifacts, want, manifest, profile = shards.WORKFLOWS.validate }) {
  if (!run || typeof run !== 'object') return { problem: 'the run could not be read' };
  if (String(run.id) === String(want.currentRunId)) return { problem: 'it is this run' };
  if (run.event !== 'pull_request') return { problem: `it ran for a ${run.event} event` };
  if (run.path !== profile.path) return { problem: `it ran ${run.path}, not ${profile.path}` };
  if (run.status !== 'completed') return { problem: `it is ${run.status}, not completed` };
  if (run.head_sha !== want.head) return { problem: 'it tested another head commit' };
  if (!run.head_repository || run.head_repository.full_name !== want.headRepository) return { problem: 'it ran for another head repository' };
  const byName = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!byName.has(job.name)) byName.set(job.name, []);
    byName.get(job.name).push(job);
  }
  const legs = {};
  for (const [job, names] of Object.entries(profile.checkNames(manifest))) {
    for (const name of names) {
      const found = byName.get(name) || [];
      if (!found.length) return { problem: `its newest attempt has no ${name} job` };
      const bad = found.find((entry) => entry.status !== 'completed' || entry.conclusion !== 'success');
      if (bad) return { problem: `${name} finished as ${bad.conclusion || bad.status}, not success` };
    }
    legs[job] = { result: 'success', outputs: {} };
  }
  const kept = new Set((Array.isArray(artifacts) ? artifacts : []).filter((artifact) => artifact && artifact.expired === false).map((artifact) => artifact.name));
  // The commits every summary artifact names; this run's own tested commit first.
  const commitsOf = (prefix) => new Set([...kept].map((name) => new RegExp(`^${prefix}-attempt-[1-9][0-9]*-([0-9a-f]{40})$`).exec(name)).filter(Boolean).map((match) => match[1]));
  let common = null;
  for (const prefix of profile.artifactPrefixes(manifest)) {
    const found = commitsOf(prefix);
    if (!found.size) return { problem: `it kept no ${prefix} artifact for any tested commit` };
    common = common === null ? found : new Set([...common].filter((commit) => found.has(commit)));
  }
  if (!common || !common.size) return { problem: 'its summary artifacts name no one same tested commit' };
  if (common.has(want.tested)) return { problem: null, legs, tested: want.tested };
  if (common.size > 1) return { problem: 'its summary artifacts name more than one older tested commit' };
  return { problem: null, legs, tested: [...common][0], olderBase: true };
}

// The base commit the merge commit `merge` was built on: its first parent, or null when the commit is
// not `head` merged into a base commit.
async function baseOfMerge(call, merge, head) {
  const commit = await call(`commits/${merge}`);
  const parents = Array.isArray(commit && commit.parents) ? commit.parents.map((parent) => parent && parent.sha) : [];
  return parents.length === 2 && SHA.test(parents[0] || '') && parents[1] === head ? parents[0] : null;
}

// Why the tested commit `tested` of an earlier run cannot stand for this run, or null: it must be
// the head merged into a base commit that this run's base still contains.
async function olderBaseProblem(call, tested, want) {
  const base = await baseOfMerge(call, tested, want.head);
  if (!base) return `its tested commit ${tested.slice(0, 12)} is not this head merged into a base commit`;
  const today = await baseOfMerge(call, want.tested, want.head);
  if (!today) return `this run's commit ${want.tested.slice(0, 12)} is not this head merged into a base commit`;
  if (base === today) return null;
  const compared = await call(`compare/${base}...${today}`);
  const mergeBase = compared && compared.merge_base_commit && compared.merge_base_commit.sha;
  if (!compared || compared.status !== 'ahead' || mergeBase !== base) return `its tested base ${base.slice(0, 12)} is not inside today's base ${today.slice(0, 12)}`;
  // The gate checks the summaries against today's test files and workflow, so a base move that
  // changed what runs (a test file, the shard manifest, the workflows or the dependencies) cannot
  // reuse them. GitHub lists at most 300 files per compare; a longer list is not read as complete.
  const files = Array.isArray(compared.files) ? compared.files.map((file) => file && file.filename) : null;
  if (!files || files.length >= 300 || files.some((name) => typeof name !== 'string')) return 'the base moved too far to list what changed';
  const runs = files.find((name) => RUN_INPUTS.some((pattern) => pattern.test(name)));
  if (runs) return `the base moved a file that decides what the tests run (${runs})`;
  return null;
}

// Whether a run's newest attempt ran any reusable job: false only for a light run, whose reusable jobs
// were all skipped (or never listed).
function ranTests(jobs, manifest, profile) {
  const keys = Object.keys(profile.checkNames(manifest));
  const testJob = (name) => keys.some((key) => name === key || String(name).startsWith(`${key} (`));
  return (Array.isArray(jobs) ? jobs : []).some((job) => job && testJob(job.name) && job.conclusion !== 'skipped');
}

async function checkRun(call, runId, want, manifest, profile) {
  const run = await call(`actions/runs/${runId}`);
  const jobs = (await call(`actions/runs/${runId}/jobs?filter=latest&per_page=100`)).jobs;
  const artifacts = (await call(`actions/runs/${runId}/artifacts?per_page=100`)).artifacts;
  const ran = ranTests(jobs, manifest, profile);
  const checked = { ...reuseProblem({ run, jobs, artifacts, want, manifest, profile }), ranTests: ran };
  if (checked.problem || !checked.olderBase) return checked;
  const problem = await olderBaseProblem(call, checked.tested, want);
  return problem ? { problem, ranTests: ran } : checked;
}

// The route job's decision: { mode: 'full' | 'light', runId, reason }.
async function route({ env = process.env, fetchImpl = globalThis.fetch, manifest = shards.loadManifest(), event = readEvent(env), workflow = 'validate' } = {}) {
  const profile = workflowProfile(workflow);
  const verdict = eventVerdict(env, event);
  if (!verdict.light) return { mode: 'full', runId: '', reason: verdict.reason };
  const want = { ...verdict, currentRunId: env.GITHUB_RUN_ID };
  const call = apiClient(env, fetchImpl);
  const listed = (await call(`actions/workflows/${path.posix.basename(profile.path)}/runs?event=pull_request&status=completed&head_sha=${want.head}&per_page=20`)).workflow_runs;
  const candidates = (Array.isArray(listed) ? listed : [])
    .filter((run) => run && RUN_ID.test(String(run.id)) && String(run.id) !== String(want.currentRunId))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, MAX_CANDIDATES);
  const reasons = [];
  // The newest run that ran its tests decides: reuse it, or run in full. Light runs are passed over.
  for (const candidate of candidates) {
    const { problem, olderBase, ranTests: ran } = await checkRun(call, candidate.id, want, manifest, profile);
    if (!problem) return { mode: 'light', runId: String(candidate.id), reason: olderBase ? `run ${candidate.id} already tested this head on an older base that today's base contains` : `run ${candidate.id} already tested this exact code` };
    reasons.push(`run ${candidate.id}: ${problem}`);
    if (ran) return { mode: 'full', runId: '', reason: `the newest run that ran its tests cannot be reused (${reasons.join('; ')})` };
  }
  return { mode: 'full', runId: '', reason: reasons.length ? `no earlier run can be reused (${reasons.join('; ')})` : 'no earlier completed run at this head' };
}

// The gate job's legs: { legs, runId, reused, tested }: `tested` is the commit the shard summaries
// must name. A full run passes on its own test jobs' results (the
// route job's own result left out: a failed route job only means the run went full). A light run
// checks the route job's chosen run again and takes its results.
async function legs({ env = process.env, fetchImpl = globalThis.fetch, manifest = shards.loadManifest(), event = readEvent(env), workflow = 'validate' } = {}) {
  const profile = workflowProfile(workflow);
  if (env.ROUTE_MODE !== 'light') {
    let needs;
    try { needs = JSON.parse(env.NEEDS || 'null'); } catch { needs = null; }
    if (!needs || typeof needs !== 'object' || Array.isArray(needs)) throw new RouteError('NEEDS is not the toJSON(needs) object.');
    const own = Object.fromEntries(Object.entries(needs).filter(([job]) => job !== 'route'));
    if (!RUN_ID.test(env.GITHUB_RUN_ID || '')) throw new RouteError('GITHUB_RUN_ID is missing.');
    return { legs: own, runId: env.GITHUB_RUN_ID, reused: false, tested: env.GITHUB_SHA };
  }
  const verdict = eventVerdict(env, event);
  if (!verdict.light) throw new RouteError(`the route job chose a light run, but ${verdict.reason}`);
  if (!RUN_ID.test(env.ROUTE_RUN_ID || '')) throw new RouteError('the route job chose a light run without naming a run');
  const want = { ...verdict, currentRunId: env.GITHUB_RUN_ID };
  const { problem, legs: reused, tested } = await checkRun(apiClient(env, fetchImpl), env.ROUTE_RUN_ID, want, manifest, profile);
  if (problem) throw new RouteError(`run ${env.ROUTE_RUN_ID} cannot be reused: ${problem}`);
  return { legs: reused, runId: env.ROUTE_RUN_ID, reused: true, tested };
}

// Each system's legs from the test config, as the JSON lists the leg jobs' matrix reads (fromJSON).
// A config that is not usable names no legs, so every leg job fails instead of running a guess.
function legOutputs(manifest, discovered) {
  shards.assertManifest(manifest, discovered);
  return Object.fromEntries(shards.SYSTEMS.map((system) => [system, JSON.stringify(shards.shardIds(manifest, system))]));
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The tests-result job's read of the Toolkit Tests result on this commit: { ok, line }. It waits for the
// newest Toolkit Tests run of this event on HEAD_SHA to finish and passes only when that run's tests
// job concluded success in its newest attempt. No run within TESTS_START_WAIT_MS, a run still going
// after TESTS_WAIT_MS, or any read that fails, fails it.
async function testsResult({ env = process.env, fetchImpl = globalThis.fetch, sleep = pause, now = Date.now, startWaitMs = TESTS_START_WAIT_MS, waitMs = TESTS_WAIT_MS, pollMs = TESTS_POLL_MS } = {}) {
  const head = env.HEAD_SHA || '';
  const event = env.GITHUB_EVENT_NAME || '';
  if (!SHA.test(head) || !/^[a-z_]+$/.test(event)) throw new RouteError('HEAD_SHA and GITHUB_EVENT_NAME are needed to find the Toolkit Tests run.');
  const call = apiClient(env, fetchImpl);
  const file = path.posix.basename(shards.WORKFLOWS.tests.path);
  const started = now();
  for (;;) {
    const listed = (await call(`actions/workflows/${file}/runs?event=${event}&head_sha=${head}&per_page=20`)).workflow_runs;
    const runs = (Array.isArray(listed) ? listed : []).filter((run) => run && RUN_ID.test(String(run.id)) && run.head_sha === head && run.event === event);
    const newest = runs.sort((a, b) => (Date.parse(b.created_at) - Date.parse(a.created_at)) || (b.id - a.id))[0];
    const waited = now() - started;
    if (!newest && waited >= startWaitMs) return { ok: false, line: `No Toolkit Tests run started for ${head.slice(0, 12)} (${event}) within ${Math.round(startWaitMs / 60000)} minutes, so the tests did not pass.` };
    if (newest && newest.status === 'completed') {
      const jobs = (await call(`actions/runs/${newest.id}/jobs?filter=latest&per_page=100`)).jobs;
      const tests = (Array.isArray(jobs) ? jobs : []).filter((job) => job && job.name === 'tests');
      if (tests.length !== 1) return { ok: false, line: `Toolkit Tests run ${newest.id} has ${tests.length} tests jobs, not one, so the tests did not pass.` };
      if (tests[0].conclusion !== 'success') return { ok: false, line: `Toolkit Tests run ${newest.id} finished its tests job as ${tests[0].conclusion || tests[0].status}, not success; see that run.` };
      return { ok: true, line: `Toolkit Tests run ${newest.id} passed its tests job on ${head.slice(0, 12)}.` };
    }
    if (waited >= waitMs) return { ok: false, line: `Toolkit Tests run ${newest.id} was still ${newest.status} after ${Math.round(waitMs / 60000)} minutes, so the tests did not pass in time; re-run this job once it finishes.` };
    await sleep(pollMs);
  }
}

function writeOutputs(env, values) {
  const text = Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join('');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, text);
}

const USAGE = 'Usage: node repo/scripts/ci-validate-route.cjs route validate|tests | legs validate|tests | tests-result';

async function main(argv = process.argv.slice(2), { env = process.env, fetchImpl = globalThis.fetch, out = process.stdout, err = process.stderr, root = shards.ROOT, sleep = pause, now = Date.now } = {}) {
  const [command, workflow] = argv;
  const usable = command === 'tests-result' ? argv.length === 1 : ['route', 'legs'].includes(command) && argv.length === 2 && Object.hasOwn(shards.WORKFLOWS, workflow);
  if (!usable) { err.write(`${USAGE}\n`); return 2; }
  if (command === 'tests-result') {
    let result;
    try { result = await testsResult({ env, fetchImpl, sleep, now }); }
    catch (error) { result = { ok: false, line: `The Toolkit Tests result could not be read: ${error.message}` }; }
    (result.ok ? out : err).write(`${result.line}\n`);
    return result.ok ? 0 : 1;
  }
  const profile = shards.WORKFLOWS[workflow];
  let manifest;
  try { manifest = shards.loadManifest(root); }
  catch (error) { err.write(`The test config could not be read: ${error.message}\n`); return 1; }
  if (command === 'route') {
    let outputs = {};
    if (workflow === 'tests') {
      try { outputs = legOutputs(manifest, shards.discoverTestFiles(root)); }
      catch (error) { err.write(`The legs could not be named from the test config, so no leg runs: ${error.message}\n`); return 1; }
    }
    let decision;
    try { decision = await route({ env, fetchImpl, manifest, workflow }); }
    catch (error) { decision = { mode: 'full', runId: '', reason: `could not read earlier runs (${error.message})` }; }
    writeOutputs(env, { mode: decision.mode, run_id: decision.runId, ...outputs });
    out.write(`${profile.name} runs ${decision.mode === 'light' ? 'light: its test jobs are reused because' : 'in full:'} ${decision.reason}.\n`);
    return 0;
  }
  try {
    const result = await legs({ env, fetchImpl, manifest, workflow });
    writeOutputs(env, { legs: JSON.stringify(result.legs), run_id: result.runId, reused: String(result.reused), tested: result.tested || '' });
    out.write(!result.reused ? `The ${profile.name} test job results come from this run.\n`
      : result.tested === env.GITHUB_SHA ? `The ${profile.name} test job results come from run ${result.runId}, which tested this exact code.\n`
        : `The ${profile.name} test job results come from run ${result.runId}, which tested this head merged into ${String(result.tested).slice(0, 12)}, on a base today's base contains.\n`);
    return 0;
  } catch (error) {
    err.write(`The test legs could not be found: ${error.message} Re-run this workflow run; a new commit runs in full.\n`);
    return 1;
  }
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = Object.freeze({ MAX_CANDIDATES, RUN_INPUTS, TESTS_START_WAIT_MS, TESTS_WAIT_MS, eventVerdict, legOutputs, legs, main, reuseProblem, route, testsResult });
