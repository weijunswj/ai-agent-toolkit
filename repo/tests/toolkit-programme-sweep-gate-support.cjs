'use strict';

// What the sweep gate's test files share: a programme file, sweep runs at set ages before a fixed time,
// and a GitHub that answers the gate's reads and records what it starts.
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const gateScript = () => require(path.join(ROOT, 'repo/scripts/toolkit-programme-sweep-gate.cjs'));

function binding({ governance = 'enabled', repository = 'owner/repository', store = 'owner/evidence', publicState = false } = {}) {
  return { schema: state.SCHEMA.bindingV2, repository, governance, parents: [{ issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-' }],
    store: { kind: 'github', repository: store, branch: 'main', path: 'state/' }, required_checks: [], ...(publicState ? { state: { kind: 'branch', branch: state.STATE_BRANCH, path: state.STATE_PATH } } : {}) };
}

const HOUR = 60 * 60 * 1000;
const T = Date.parse('2026-11-13T03:00:00Z');
const done = (endedAgo, startedAgo = endedAgo + 10 * 60 * 1000) => ({ status: 'completed', conclusion: 'success', updated_at: new Date(T - endedAgo).toISOString(), run_started_at: new Date(T - startedAgo).toISOString() });
const COMPLETE = 'Board updated: 13 Nov 2026, 10:41 SGT (state revision 9)';
const PAUSED = 'Board updated: 13 Nov 2026, 10:41 SGT (state revision 9). Paused at GitHub\'s hourly App limit; the next run picks up the 340 tasks left.';
const TIMED = 'Board updated: 13 Nov 2026, 10:41 SGT (state revision 9). Paused at this pass\'s time limit; the next run picks up the 40 tasks left.';
const MIN = 60 * 1000;
const iso = ms => new Date(ms).toISOString();
const CATCH_UP_DISPATCH = 'POST actions/workflows/toolkit-programme-sweep-gate.yml/dispatches';
const SWEEP_DISPATCH = 'POST actions/workflows/toolkit-programme-sweep.yml/dispatches';
// The answer to a change put off because a sweep run ended `ago` milliseconds before now.
const declined = ago => ({ start: false, reason: 'a sweep finished within the last hour; a catch-up start picks this change up', catchUpAt: T - ago + gateScript().RESET_WAIT_MS });

const actionsToken = ['example', 'actions', 'token'].join('-');
const gateBinding = JSON.stringify(binding());
function fakeGitHub({ runs = [done(2 * HOUR)], body = COMPLETE, changed = [], binding = gateBinding, ci = [], jobs = [], gateRuns = [], runJobs = {}, notes = {}, answers = {} } = {}) {
  const calls = [], sent = [];
  const fetchImpl = async (url, options) => {
    const route = url.replace('https://api.github.com/repos/owner/repository/', '');
    calls.push(`${options.method} ${route}`);
    if (options.body) sent.push(JSON.parse(options.body));
    assert.equal(options.headers.authorization, `Bearer ${actionsToken}`);
    if (answers[route]) return { ok: false, status: answers[route], json: async () => ({}) };
    const jobsOf = /^actions\/runs\/(\d+)\/jobs$/.exec(route)?.[1];
    const notesOf = /^check-runs\/(\d+)\/annotations/.exec(route)?.[1];
    const json = jobsOf && runJobs[jobsOf] ? { jobs: runJobs[jobsOf] } : notesOf ? (notes[notesOf] || [])
      : route.startsWith('actions/workflows/toolkit-programme-sweep-gate.yml/runs') ? { workflow_runs: gateRuns }
      : route.startsWith('actions/workflows/toolkit-programme-sweep.yml/runs') ? { workflow_runs: runs }
      : route === 'issues/421' ? { body: `# Programme\n\n${body}\n` } : route.startsWith('issues?') ? changed
        : route === 'contents/.github/toolkit-programme.json?ref=main' ? { content: Buffer.from(binding).toString('base64') }
          : route.startsWith('actions/workflows/validate.yml/runs') ? { workflow_runs: ci } : /^actions\/runs\/\d+\/jobs$/.test(route) ? { jobs } : null;
    return { ok: true, status: options.method === 'POST' ? 204 : 200, json: async () => json };
  };
  return { calls, sent, fetchImpl };
}
const gateEnv = { GITHUB_REPOSITORY: 'owner/repository', GH_TOKEN: actionsToken, EVENT_NAME: 'schedule' };

const finished = id => ({ ...done(2 * HOUR), id });
const sweepJob = id => [{ id: id * 10, name: 'Refresh the programme' }, { id: id * 10 + 1, name: 'Start the next run after an early stop' }];
const note = (title, message) => [{ title, annotation_level: 'warning', message }];
function streakGitHub(findings, extra = {}) {
  const runs = findings.map((_, index) => finished(100 + index));
  const runJobs = Object.fromEntries(runs.map(run => [run.id, sweepJob(run.id)]));
  const notes = Object.fromEntries(findings.map((found, index) => [(100 + index) * 10, found]));
  return fakeGitHub({ runs, runJobs, notes, ...extra });
}

module.exports = { HOUR, MIN, T, iso, done, COMPLETE, PAUSED, TIMED, binding, gateBinding, actionsToken, fakeGitHub, gateEnv, gateScript, finished, sweepJob, note, streakGitHub, CATCH_UP_DISPATCH, SWEEP_DISPATCH, declined };
