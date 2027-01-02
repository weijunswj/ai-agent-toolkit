#!/usr/bin/env node
'use strict';

// Landed check: after a pull request merges (a merge train or one landing alone), reads the checks
// GitHub runs on the default branch for the commit it landed as, and says plainly whether main stayed
// green. Nothing else reads main's push checks after a landing: on 5 Dec 2026 main's push Validate went
// red after a lone merge (the `gate` job's test-duration check) and another pull request merged on top
// of it before anyone saw. It only reads: it never merges, reruns, comments or writes to GitHub.
//
//   node repo/scripts/toolkit-landed-check.cjs --pr <n> [--wait <minutes>] [--repo <owner/name>] [--live <file>] [--json]
//
// It reads the pull request's merge commit, then the checks at that commit, once a minute until the
// required checks of the merged binding (every check there when it lists none, leaving out a name whose
// runs were all skipped or neutral) have finished or --wait
// minutes (default 45; 0 reads once) have passed. A required check with no run yet counts as running for
// ten minutes after the commit (issue-closure.cjs mainCheckMayStart: GitHub makes a push's check runs a
// little after it lands), and for as long as its own workflow has a run there that is not finished
// (required-checks.cjs checkResults), when a pass is not said either; after that a check with no run there (one that runs on pull requests only) is
// listed as not run and decides nothing. Results (required-checks.cjs, the reader every merge path
// shares): green when every required check that ran passed and at least one did; red when one failed,
// a run cancelled with nothing newer included; else not finished. Red names each failing check run at
// the commit, required or not (the job that broke, such as `gate`, beside the `validate` that reports
// it), with its failing step names and the `gh run view <run> --log-failed` line for its logs. A read
// that fails is never green.
//
// --live reads GitHub facts from a JSON file instead of `gh api` (REST), read again on each poll:
//   { "<pr>": { "state": "MERGED", "merge_commit_sha": "<sha>" },
//     "committed_at": { "<sha>": "<ISO>" },
//     "checks": { "<sha>": [ <check run> ] }, "workflow_runs": { "<sha>": [ <workflow run> ] }, "statuses": { "<sha>": [ <status> ] },
//     "jobs": { "<check run id>": { "run_id": <n>, "steps": [ { "name": "...", "conclusion": "failure" } ] } } }
// (check runs, workflow runs and statuses as toolkit-merge-train-finder.cjs reads them).
//
// Exit 0: green. Exit 1: red or not finished. Exit 2: not merged, unreadable or bad arguments.

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const finder = require('./toolkit-merge-train-finder.cjs');
const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const { mainCheckMayStart } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*)\/[A-Za-z0-9._-]+$/;
// Validate took 14 minutes on main on 5 Dec 2026; the wait leaves room for a queue and a slow runner.
const DEFAULT_WAIT_MINUTES = 45;
const MAX_WAIT_MINUTES = 120;
const POLL_MS = 60 * 1000;
// What each result exits with.
const EXIT = Object.freeze({ green: 0, red: 1, running: 1, none: 1, unmerged: 2, unread: 2 });

class LandedCheckError extends Error {
  constructor(message, code = 2) { super(message); this.code = code; }
}

function gh(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(result.error ? result.error.message : (result.stderr || '').trim() || `gh ${args[0]} failed`);
  return result.stdout;
}

// GitHub's facts through `gh api` (REST; some hosts refuse GraphQL).
class GitHubReader {
  constructor(repository) { this.repository = repository; }
  pull(number) {
    const value = JSON.parse(gh(['api', `repos/${this.repository}/pulls/${number}`]));
    return { state: value.merged ? 'MERGED' : String(value.state || '').toUpperCase(), merge_commit_sha: value.merge_commit_sha || null };
  }
  committedAt(sha) { return gh(['api', `repos/${this.repository}/commits/${sha}`, '--jq', '.commit.committer.date']).trim(); }
  checks(sha) { return finder.readCommitChecks(this.repository, sha); }
  job(id) {
    const value = JSON.parse(gh(['api', `repos/${this.repository}/actions/jobs/${id}`]));
    return { run_id: value.run_id, steps: Array.isArray(value.steps) ? value.steps : [] };
  }
}

// The same facts from a --live file, read again on each call so a test can move them between polls.
class LiveReader {
  constructor(file) { this.file = file; }
  #facts() { return JSON.parse(fs.readFileSync(this.file, 'utf8')); }
  pull(number) {
    const entry = this.#facts()[String(number)];
    if (!entry) throw new Error(`--live has no entry for #${number}`);
    return { state: entry.state, merge_commit_sha: entry.merge_commit_sha || null };
  }
  committedAt(sha) { return (this.#facts().committed_at || {})[sha] || null; }
  checks(sha) { return finder.liveChecks(this.#facts(), sha); }
  job(id) {
    const entry = (this.#facts().jobs || {})[String(id)];
    if (!entry) throw new Error(`--live has no job ${id}`);
    return { run_id: entry.run_id, steps: Array.isArray(entry.steps) ? entry.steps : [] };
  }
}

// Where the checks at one commit stand (pure). `required` is the merged binding's list (every check
// there when empty, a skipped-only name left out); `producers` each required check's own workflow file
// (required-checks.cjs checkResults: without it no check reads passed). { state: green | red | running |
// none | unread, failed, running, unread, not_run, passed }.
function judge(contexts, required, { committedAt = null, now = Date.now(), producers = null } = {}) {
  const mayStart = mainCheckMayStart(committedAt, now);
  // With no required list nothing is placed, so every check there reads as it is.
  const results = requiredChecks.checkResults(contexts, required.length ? required : null, required.length ? producers : new Map());
  const named = test => [...results].filter(([, check]) => test(check)).map(([name]) => name).sort();
  // With no required list, a name whose runs were all skipped or neutral is no failure (failingJobs's rule).
  const failed = named(check => check.result === 'failed' && (required.length > 0 || !check.skipped));
  const running = named(check => check.running || check.result === 'pending' || (check.result === 'missing' && mayStart));
  const unread = named(check => check.result === 'unknown' && !check.running);
  const notRun = named(check => check.result === 'missing' && !mayStart);
  const passed = named(check => check.result === 'passed' && !check.running);
  let state = 'green';
  if (!results.size) state = mayStart ? 'running' : 'none';
  else if (failed.length && !running.length) state = 'red';
  else if (running.length) state = 'running';
  else if (unread.length) state = 'unread';
  else if (!passed.length) state = 'none';
  return { state, failed, running, unread, not_run: notRun, passed };
}

// Reads main's push checks at the commit a pull request landed as, waiting for them to finish. The
// reader (GitHubReader or LiveReader), the clock and the sleep are passed in, so a test runs the wait
// without waiting.
class LandedCheck {
  // `producers` is each required check's own workflow file (protection mergedProducers); null reads no
  // check as passed.
  constructor({ reader, repository = null, required = [], producers = null, now = () => Date.now(), sleep = ms => new Promise(done => setTimeout(done, ms)), pollMs = POLL_MS }) {
    this.reader = reader;
    this.repository = repository;
    this.required = required;
    this.producers = producers;
    this.now = now;
    this.sleep = sleep;
    this.pollMs = pollMs;
  }

  async run({ pr, waitMinutes = DEFAULT_WAIT_MINUTES }) {
    let pull;
    try { pull = this.reader.pull(pr); } catch (error) { return this.#result('unread', { pr, problem: `could not read #${pr} (${error.message}): run the landed check again` }); }
    if (pull.state !== 'MERGED') return this.#result('unmerged', { pr, problem: `#${pr} is ${pull.state || 'unknown'}, not merged: the landed check reads main once it has merged` });
    const commit = pull.merge_commit_sha;
    if (!SHA.test(String(commit || ''))) return this.#result('unread', { pr, problem: `#${pr} merged with no readable merge commit: read it again` });
    const deadline = this.now() + waitMinutes * 60 * 1000;
    let committedAt = null;
    let last = null;
    let problem = null;
    for (;;) {
      try {
        committedAt ??= this.reader.committedAt(commit);
        last = judge(this.reader.checks(commit), this.required, { committedAt, now: this.now(), producers: this.producers });
        problem = null;
      } catch (error) {
        problem = `main's checks at ${commit.slice(0, 12)} could not be read (${error.message})`;
      }
      const settled = last && !problem && last.state !== 'running';
      if (settled || this.now() + this.pollMs > deadline) break;
      await this.sleep(this.pollMs);
    }
    if (!last) return this.#result('unread', { pr, commit, problem: `${problem}: run the landed check again` });
    // A required check that failed is red even while another still runs at the deadline.
    const state = last.state === 'running' && last.failed.length ? 'red' : last.state;
    // Without each check's own workflow file no check reads passed: say why, never "read it again" alone.
    if (state === 'unread' && !problem && this.required.length && !(this.producers instanceof Map)) problem = `main's checks at ${commit.slice(0, 12)} cannot read green: the default branch's workflow files could not be read here (git at the commit the merged binding was read from); run toolkit-governance.cjs status online, then the landed check again`;
    return this.#result(state, { pr, commit, ...last, ...(state === 'red' ? { jobs: this.#failingJobs(commit) } : {}), ...(problem ? { problem } : {}) });
  }

  // Each failing check run at the commit, required or not, with its failing steps and log line.
  #failingJobs(commit) {
    let contexts;
    try { contexts = this.reader.checks(commit); } catch { return []; }
    const required = new Set(this.required);
    const results = requiredChecks.checkResults(contexts);
    return [...results].filter(([name, check]) => check.result === 'failed' && (!check.skipped || required.has(name))).map(([name]) => {
      const runs = contexts.filter(context => context.kind === 'CheckRun' && context.name === name && context.app === requiredChecks.ACTIONS_APP && Number.isSafeInteger(context.id));
      const newest = runs.sort((a, b) => b.id - a.id)[0];
      if (!newest) return { name, steps: [], log: null };
      try {
        const job = this.reader.job(newest.id);
        const steps = job.steps.filter(step => String(step?.conclusion || '').toLowerCase() === 'failure').map(step => String(step.name || '').replace(/[\r\n]+/g, ' ').slice(0, 120));
        return { name, steps, log: Number.isSafeInteger(job.run_id) ? `gh run view ${job.run_id}${this.repository ? ` --repo ${this.repository}` : ''} --log-failed` : null };
      } catch { return { name, steps: [], log: null, unread: true }; }
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  #result(state, fields) {
    const at = fields.commit ? ` at ${fields.commit.slice(0, 12)}` : '';
    const list = names => names.join(', ');
    const lines = {
      green: () => `main's push checks passed${at} (${list(fields.passed)})${fields.not_run?.length ? `; no run there: ${list(fields.not_run)}` : ''}`,
      red: () => `main is red${at}: ${(fields.jobs || []).length ? fields.jobs.map(job => `${job.name} failed${job.steps.length ? ` at step ${job.steps.map(step => `"${step}"`).join(', ')}` : job.unread ? ' (its steps could not be read)' : ''}${job.log ? ` (${job.log})` : ''}`).join('; ') : `${list(fields.failed)} failed`}${fields.running?.length ? `; still running: ${list(fields.running)}` : ''}. Report it this turn and fix main before the next landing`,
      running: () => `main's push checks${at} had not finished in the wait (still running: ${list(fields.running)}): run the landed check again`,
      none: () => `no required check ran${at}${fields.not_run?.length ? ` (no run there: ${list(fields.not_run)})` : ''}: nothing shows main stayed green; read main's checks by hand (gh run list --commit ${fields.commit})`,
      unread: () => fields.problem || `a required check's result${at} could not be read (${list(fields.unread || [])}): run the landed check again`,
      unmerged: () => fields.problem,
    };
    return { ...fields, ok: state === 'green', state, exit: EXIT[state], summary: lines[state]() };
  }
}

function parseArgs(argv) {
  const options = { json: false, wait: DEFAULT_WAIT_MINUTES };
  const takes = new Set(['--pr', '--wait', '--repo', '--live']);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') { options.json = true; continue; }
    if (!takes.has(arg) || index + 1 >= argv.length) throw new LandedCheckError(`unknown or incomplete argument: ${arg}`);
    options[arg.slice(2)] = argv[++index];
  }
  if (!/^[1-9]\d*$/.test(String(options.pr || ''))) throw new LandedCheckError('--pr must be the merged pull request number');
  options.pr = Number(options.pr);
  if (!/^\d+$/.test(String(options.wait)) || Number(options.wait) > MAX_WAIT_MINUTES) throw new LandedCheckError(`--wait takes whole minutes from 0 to ${MAX_WAIT_MINUTES}`);
  options.wait = Number(options.wait);
  if (options.repo !== undefined && !SLUG.test(options.repo)) throw new LandedCheckError('--repo must be owner/name');
  return options;
}

// `registryOptions` is only for tests (an isolated Toolkit user-state folder); `clock` lets a test
// run the wait without waiting.
async function run(argv, cwd = process.cwd(), { registryOptions, clock } = {}) {
  const options = parseArgs(argv);
  const repository = options.repo || governance.remoteSlug(governance.readIdentity(cwd).remote);
  if (!options.live && !repository) throw new LandedCheckError('this folder has no github.com repository: pass --repo owner/name');
  const required = governance.mergedBinding(cwd, registryOptions || {})?.required_checks || [];
  // Each required check passes only from its own workflow file on the default branch (required-checks.cjs);
  // with no required list there is nothing to place (judge).
  const producers = required.length ? require('./toolkit-governance-protection.cjs').mergedProducers(cwd, required, registryOptions || {}) : null;
  const reader = options.live ? new LiveReader(options.live) : new GitHubReader(repository);
  return new LandedCheck({ reader, repository, required: [...required], producers, ...(clock || {}) }).run({ pr: options.pr, waitMinutes: options.wait });
}

if (require.main === module) {
  const json = process.argv.includes('--json');
  run(process.argv.slice(2)).then(result => {
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : `${result.summary}\n`);
    process.exitCode = result.exit;
  }, error => {
    const code = error instanceof LandedCheckError ? error.code : 2;
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: error.message }, null, 2)}\n`);
    else process.stderr.write(`${error.message}\n`);
    process.exitCode = code;
  });
}

module.exports = { DEFAULT_WAIT_MINUTES, LandedCheck, LandedCheckError, LiveReader, GitHubReader, judge, run };
