#!/usr/bin/env node
'use strict';

// The tests-result job of Validate (.github/workflows/validate.yml): waits for the newest run of the
// named workflow (Toolkit Tests) of this event on HEAD_SHA and fails unless its tests job passed.
//
//   node repo/scripts/ci-tests-result.cjs toolkit-tests.yml
//
// It only waits: it loads none of this repository's files, so the CI check-up can read that from this
// file alone and never calls the job slow (onlyWaits in the secure-ci-cd skill's ci-checkup.cjs). The
// route and legs jobs read GitHub through this script too (ci-validate-route.cjs). The token is the
// workflow's own read-only token (actions: read). Nothing is written to GitHub.

const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RUN_ID = /^[1-9][0-9]{0,19}$/;
const WORKFLOW_FILE = /^[A-Za-z0-9_-]+\.ya?ml$/;
// How long the tests-result job waits for the Toolkit Tests run of its commit: for it to start, and in all.
const TESTS_START_WAIT_MS = 5 * 60 * 1000;
const TESTS_WAIT_MS = 40 * 60 * 1000;
const TESTS_POLL_MS = 20 * 1000;

class RouteError extends Error {}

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

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The Toolkit Tests result on this commit: { ok, line }. Waits for the newest run of the workflow file
// `workflow` of this event on HEAD_SHA to finish and passes only when that run's tests job concluded
// success in its newest attempt. No run within TESTS_START_WAIT_MS, a run still going
// after TESTS_WAIT_MS, or any read that fails, fails it.
async function testsResult({ workflow, env = process.env, fetchImpl = globalThis.fetch, sleep = pause, now = Date.now, startWaitMs = TESTS_START_WAIT_MS, waitMs = TESTS_WAIT_MS, pollMs = TESTS_POLL_MS } = {}) {
  const head = env.HEAD_SHA || '';
  const event = env.GITHUB_EVENT_NAME || '';
  if (!SHA.test(head) || !/^[a-z_]+$/.test(event)) throw new RouteError('HEAD_SHA and GITHUB_EVENT_NAME are needed to find the Toolkit Tests run.');
  const call = apiClient(env, fetchImpl);
  const started = now();
  for (;;) {
    const listed = (await call(`actions/workflows/${workflow}/runs?event=${event}&head_sha=${head}&per_page=20`)).workflow_runs;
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

const USAGE = 'Usage: node repo/scripts/ci-tests-result.cjs <workflow file name>';

async function main(argv = process.argv.slice(2), { env = process.env, fetchImpl = globalThis.fetch, out = process.stdout, err = process.stderr, sleep = pause, now = Date.now } = {}) {
  if (argv.length !== 1 || !WORKFLOW_FILE.test(argv[0])) { err.write(`${USAGE}\n`); return 2; }
  let result;
  try { result = await testsResult({ workflow: argv[0], env, fetchImpl, sleep, now }); }
  catch (error) { result = { ok: false, line: `The Toolkit Tests result could not be read: ${error.message}` }; }
  (result.ok ? out : err).write(`${result.line}\n`);
  return result.ok ? 0 : 1;
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = Object.freeze({ RUN_ID, RouteError, SHA, SLUG, TESTS_START_WAIT_MS, TESTS_WAIT_MS, apiClient, main, testsResult });
