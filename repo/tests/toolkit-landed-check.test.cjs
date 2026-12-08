'use strict';

// The landed check reads main's push checks at the commit a merged pull request landed as and reports a
// red main the same turn, naming the failing jobs and steps. Red on the parent: nothing read main after
// a landing, so on 5 Dec 2026 main's push Validate went red (every test leg passed, but the `gate` job's
// test-duration step failed and `validate` reported it) and the next pull request merged on top unseen.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const checkFacts = require('./support/check-facts.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'toolkit-landed-check.cjs');
const landed = require(SCRIPT);

const MERGE = 'c'.repeat(40);
const LANDED_AT = Date.UTC(2026, 11, 5, 15, 2);
const push = run => ({ event: 'push', ...run });
// Check run ids are 145767000000 + id and workflow run ids 47550000000 + suite (check-facts.cjs).
const jobId = id => 145767000000 + id;
const runId = id => 47550000000 + id;

// The --live facts: #12 merged as MERGE, committed at LANDED_AT, with `runs` (check-facts specs) there.
function liveFile(f, runs, { state = 'MERGED', jobs = {}, name = 'live' } = {}) {
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ 12: { state, merge_commit_sha: state === 'MERGED' ? MERGE : null },
    committed_at: { [MERGE]: new Date(LANDED_AT).toISOString() }, ...checkFacts.live(MERGE, runs.map(push)), jobs }));
  return file;
}

const check = (f, file, wait = '0') => landed.run(['--pr', '12', '--wait', wait, '--live', file], f.repo, { registryOptions: f.opts.registryOptions });

// The 5 Dec 2026 shape: the test legs passed, `gate` failed at its validation step and `validate`
// (the required check) failed at the step that checks every job passed.
const RED_5_DEC = [
  { name: 'tests-linux (1)', id: 1, suite: 1 },
  { name: 'tests-windows (1)', id: 2, suite: 1 },
  { name: 'gate', id: 3, suite: 1, conclusion: 'failure' },
  { name: 'validate', id: 4, suite: 1, conclusion: 'failure' },
];
const RED_JOBS = {
  [jobId(3)]: { run_id: runId(1), steps: [{ name: 'Set up job', conclusion: 'success' }, { name: 'Run validation', conclusion: 'failure' }, { name: 'Post checkout', conclusion: 'skipped' }] },
  [jobId(4)]: { run_id: runId(1), steps: [{ name: 'Check every job passed', conclusion: 'failure' }] },
};

test('a green push run at the landed commit exits 0', async t => {
  const f = fixture(t);
  const result = await check(f, liveFile(f, [{ name: 'tests-linux (1)', id: 1, suite: 1 }, { name: 'validate', id: 2, suite: 1 }]));
  assert.equal(result.state, 'green');
  assert.equal(result.exit, 0);
  assert.equal(result.commit, MERGE);
  assert.equal(result.summary, `main's push checks passed at ${MERGE.slice(0, 12)} (validate)`);
});

test('the 5 Dec red main: exit 1, naming every failing job, its failing step and the log line', async t => {
  const f = fixture(t);
  const result = await check(f, liveFile(f, RED_5_DEC, { jobs: RED_JOBS }));
  assert.equal(result.state, 'red');
  assert.equal(result.exit, 1);
  assert.deepEqual(result.jobs.map(job => [job.name, job.steps]), [['gate', ['Run validation']], ['validate', ['Check every job passed']]]);
  assert.equal(result.summary, `main is red at ${MERGE.slice(0, 12)}: gate failed at step "Run validation" (gh run view ${runId(1)} --repo example/repo --log-failed); validate failed at step "Check every job passed" (gh run view ${runId(1)} --repo example/repo --log-failed). Report it this turn and fix main before the next landing`);
});

test('a run cancelled with nothing newer reads red, never green', async t => {
  const f = fixture(t);
  const result = await check(f, liveFile(f, [{ name: 'validate', id: 1, conclusion: 'cancelled' }], { jobs: { [jobId(1)]: { run_id: runId(1), steps: [] } } }));
  assert.equal(result.state, 'red');
  assert.equal(result.exit, 1);
  assert.deepEqual(result.failed, ['validate']);
});

test('still running when the wait ends: exit 1, not finished, naming what runs', async t => {
  const f = fixture(t);
  const result = await check(f, liveFile(f, [{ name: 'validate', id: 1, status: 'in_progress', conclusion: null }]));
  assert.equal(result.state, 'running');
  assert.equal(result.exit, 1);
  assert.match(result.summary, /had not finished in the wait \(still running: validate\): run the landed check again$/);
});

test('a pull request that has not merged exits 2', async t => {
  const f = fixture(t);
  const result = await check(f, liveFile(f, [], { state: 'OPEN' }));
  assert.equal(result.state, 'unmerged');
  assert.equal(result.exit, 2);
  assert.equal(result.summary, '#12 is OPEN, not merged: the landed check reads main once it has merged');
});

test('the wait polls once a minute until the required checks finish', async t => {
  const f = fixture(t);
  const file = liveFile(f, [{ name: 'validate', id: 1, status: 'in_progress', conclusion: null }]);
  let now = LANDED_AT + 60 * 1000;
  const slept = [];
  const clock = { now: () => now, sleep: async ms => { slept.push(ms); now += ms; if (slept.length === 3) fs.writeFileSync(file, fs.readFileSync(liveFile(f, [{ name: 'validate', id: 1 }], { name: 'later' }))); } };
  const result = await landed.run(['--pr', '12', '--wait', '45', '--live', file], f.repo, { registryOptions: f.opts.registryOptions, clock });
  assert.equal(result.state, 'green');
  assert.deepEqual(slept, [60000, 60000, 60000]);
});

test('a required check that failed wins over one still running when the wait ends', async t => {
  const f = fixture(t);
  f.governed(null, { required_checks: ['validate', 'gate'] });
  const mixed = liveFile(f, [{ name: 'gate', id: 1, conclusion: 'failure' }, { name: 'validate', id: 2, status: 'in_progress', conclusion: null }], { jobs: { [jobId(1)]: { run_id: runId(1), steps: [{ name: 'Run validation', conclusion: 'failure' }] } } });
  let now = LANDED_AT + 60 * 1000;
  const slept = [];
  const clock = { now: () => now, sleep: async ms => { slept.push(ms); now += ms; } };
  const late = await landed.run(['--pr', '12', '--wait', '2', '--live', mixed], f.repo, { registryOptions: f.opts.registryOptions, clock });
  assert.deepEqual(slept, [60000, 60000]);
  assert.equal(late.state, 'red');
  assert.match(late.summary, /gate failed at step "Run validation".*; still running: validate\. Report it this turn/);
});

test('a required check with no push run counts as running for ten minutes after the commit, then decides nothing', async t => {
  const f = fixture(t);
  f.governed(null, { required_checks: ['personal-data', 'validate'] });
  const file = liveFile(f, [{ name: 'validate', id: 1 }]);
  const early = await landed.run(['--pr', '12', '--wait', '0', '--live', file], f.repo, { registryOptions: f.opts.registryOptions, clock: { now: () => LANDED_AT + 5 * 60 * 1000 } });
  assert.equal(early.state, 'running');
  assert.deepEqual(early.running, ['personal-data']);
  const later = await landed.run(['--pr', '12', '--wait', '0', '--live', file], f.repo, { registryOptions: f.opts.registryOptions, clock: { now: () => LANDED_AT + 11 * 60 * 1000 } });
  assert.equal(later.state, 'green');
  assert.equal(later.summary, `main's push checks passed at ${MERGE.slice(0, 12)} (validate); no run there: personal-data`);
  // With none of the required checks run, nothing shows main stayed green.
  const none = await landed.run(['--pr', '12', '--wait', '0', '--live', liveFile(f, [], { name: 'none' })], f.repo, { registryOptions: f.opts.registryOptions, clock: { now: () => LANDED_AT + 11 * 60 * 1000 } });
  assert.equal(none.state, 'none');
  assert.equal(none.exit, 1);
});

// PR 1858's first review (G2 r1 M2): with no required list (run with --repo outside a governed folder),
// every main commit carries a job its workflow skipped, and that read a green main as red.
test('with no required list, a job whose runs were all skipped is no failure: a green main reads green', async t => {
  const f = fixture(t);
  const file = liveFile(f, [{ name: 'validate', id: 1, suite: 1 }, { name: 'Refresh the shard timings', id: 2, suite: 2, conclusion: 'skipped', workflow: '.github/workflows/toolkit-shard-timings.yml' }]);
  const result = await new landed.LandedCheck({ reader: new landed.LiveReader(file), required: [], now: () => LANDED_AT + 20 * 60 * 1000 }).run({ pr: 12, waitMinutes: 0 });
  assert.equal(result.state, 'green', result.summary);
  assert.equal(result.exit, 0);
  // A required check whose runs were all skipped still fails it.
  const bound = await new landed.LandedCheck({ reader: new landed.LiveReader(file), required: ['Refresh the shard timings'], now: () => LANDED_AT + 20 * 60 * 1000 }).run({ pr: 12, waitMinutes: 0 });
  assert.equal(bound.state, 'red', bound.summary);
});

test('a read that fails is never green: exit 2', async () => {
  const reader = { pull: () => ({ state: 'MERGED', merge_commit_sha: MERGE }), committedAt: () => null, checks: () => { throw new Error('HTTP 502'); }, job: () => ({}) };
  const result = await new landed.LandedCheck({ reader, required: ['validate'] }).run({ pr: 12, waitMinutes: 0 });
  assert.equal(result.state, 'unread');
  assert.equal(result.exit, 2);
  assert.match(result.summary, /could not be read \(HTTP 502\): run the landed check again$/);
});

test('the command line prints the summary and exits with the result', t => {
  const f = fixture(t);
  const home = f.opts.registryOptions.userHome;
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const red = spawnSync(process.execPath, [SCRIPT, '--pr', '12', '--wait', '0', '--live', liveFile(f, RED_5_DEC, { jobs: RED_JOBS })], { cwd: f.repo, encoding: 'utf8', env });
  assert.equal(red.status, 1, red.stderr);
  assert.match(red.stdout, /^main is red at [0-9a-f]{12}: gate failed at step "Run validation"/);
  const bad = spawnSync(process.execPath, [SCRIPT, '--pr', 'x'], { cwd: f.repo, encoding: 'utf8', env });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--pr must be the merged pull request number/);
});
