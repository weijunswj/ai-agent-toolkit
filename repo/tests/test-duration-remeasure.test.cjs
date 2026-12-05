'use strict';

// A passing shard re-measures its files over the per-file time budget once each, alone, and the
// duration check accepts a file only when that re-run passed within the same budget. These tests
// prove the check passes only that case, keeps today's failure for every other, and that the runner
// re-runs only a passing shard's most-over files and fails the shard when a re-run fails.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const shards = require('../scripts/ci-test-shards.cjs');
const runner = require('../scripts/run-tests.cjs');
const durations = require('../scripts/check-test-durations.cjs');

const BUDGETS = Object.freeze({ seconds_per_file: { linux: 120, windows: 120 } });
const FILE = 'repo/tests/a.test.cjs';

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function summary(entry, extra = {}) {
  return { schema: shards.SUMMARY_SCHEMA, system: 'windows', exit_code: 0, node: 'v22', shard: 'windows-1', run_attempt: 1, run_id: '700', files: [{ file: FILE, tests: 3, passed: 3, failed: 0, skipped: 0, todo: 0, cancelled: 0, skipped_tests: [], ...entry }], missing: [], ...extra };
}

// The CI check over one summary, in attempt 2 of run 700: a passing attempt-1 time gets the rerun note.
function ciCheck(t, value, budgets = BUDGETS) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'remeasure-check-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(temp, 'test-summaries'));
  fs.writeFileSync(path.join(temp, 'test-summaries', 'test-summary-windows-1-attempt-1.json'), JSON.stringify(value));
  fs.mkdirSync(path.join(temp, 'repo', 'contracts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(temp, 'repo', 'contracts', 'ci', 'test-shards.json'), JSON.stringify({ budgets }));
  const out = sink();
  const err = sink();
  const code = durations.main(['--ci'], { root: temp, out, err, env: { RUNNER_TEMP: temp, GITHUB_RUN_ATTEMPT: '2', GITHUB_RUN_ID: '700' } });
  return { code, out: out.text(), err: err.text() };
}

const RERUN_NOTE = '; measured in attempt 1 of shard windows-1, which passed and was not run again: a failed-only rerun reads this same time; rerun all jobs';

test('a file over budget in the shard run passes when its re-run alone passed within the same budget, and both times print', (t) => {
  const result = ciCheck(t, summary({ seconds: 136.7, remeasure: { seconds: 61.2, exit_code: 0 } }));
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /^windows: repo\/tests\/a\.test\.cjs took 136\.7 s in the shard run and 61\.2 s re-measured alone, within its 120 s budget$/m);
  assert.match(result.out, /Test duration check passed\./);
  assert.equal(result.err, '');
  // At the limit counts as within it, as the shard-run check always has.
  assert.equal(ciCheck(t, summary({ seconds: 130, remeasure: { seconds: 120, exit_code: 0 } })).code, 0);
  // A raised budget is the limit for its re-measure too.
  const raised = { ...BUDGETS, raised: { [`windows:${FILE}`]: { seconds: 180, reason: 'a measured reason for the raise' } } };
  const within = ciCheck(t, summary({ seconds: 200, remeasure: { seconds: 150, exit_code: 0 } }), raised);
  assert.equal(within.code, 0, within.err);
  assert.match(within.out, /200 s in the shard run and 150 s re-measured alone, within its 180 s budget \(raised\)$/m);
});

// Over budget, and no usable passing re-measure within it: the check must fail exactly as it did
// before re-measures existed. Each case names the line the check prints about the re-measure.
const NOT_COUNTED = Object.freeze([
  ['no re-measure', { seconds: 136.7 }, {}, null],
  ['a re-run that failed', { seconds: 136.7, remeasure: { seconds: 2, exit_code: 1 } }, {}, /failed when re-run alone, so its re-measured time does not count/],
  ['a re-run with no result', { seconds: 136.7, remeasure: { exit_code: 1 } }, {}, /failed when re-run alone/],
  ['a re-run still over', { seconds: 136.7, remeasure: { seconds: 125.4, exit_code: 0 } }, {}, /took 125\.4 s re-measured alone, still over its 120 s budget/],
  ['a time that is not a number', { seconds: 136.7, remeasure: { seconds: '2', exit_code: 0 } }, {}, /re-measure has no usable time/],
  ['a negative time', { seconds: 136.7, remeasure: { seconds: -1, exit_code: 0 } }, {}, /re-measure has no usable time/],
  ['an exit code that is not 0', { seconds: 136.7, remeasure: { seconds: 2, exit_code: '0' } }, {}, /failed when re-run alone/],
  ['a re-measure that is a list', { seconds: 136.7, remeasure: [{ seconds: 2, exit_code: 0 }] }, {}, null],
  ['a re-run that did not run the same tests', { seconds: 136.7, remeasure: { seconds: 0, exit_code: 0, not_counted: 'its second run ran 3 test(s), 3 skipped, 0 todo; the shard run ran 3, 0 skipped, 0 todo' } }, {}, /re-measure does not count: its second run ran 3 test\(s\), 3 skipped/],
  ['a not-counted mark that is not text', { seconds: 136.7, remeasure: { seconds: 0, exit_code: 0, not_counted: true } }, {}, /re-measure does not count: its re-run did not run the same tests/],
  // A failed shard's summary never earns the rerun note, and its re-measure never counts.
  ['a re-measure from a failed shard', { seconds: 136.7, remeasure: { seconds: 2, exit_code: 0 } }, { exit_code: 1 }, /re-measure does not count: its shard did not pass/],
]);
// Today's failure line, word for word.
const failureLine = (extra) => `- windows: repo/tests/a.test.cjs took 136.7 s, over its 120 s budget${extra.exit_code === 1 ? '' : RERUN_NOTE}`;

test('over budget with no re-measure, a failed one, one still over or one from a failed shard fails with the same line as before', (t) => {
  for (const [label, entry, extra] of NOT_COUNTED) {
    const result = ciCheck(t, summary(entry, extra));
    assert.equal(result.code, 1, label);
    assert.ok(result.err.split('\n').includes(failureLine(extra)), `${label}: ${result.err}`);
  }
});

test('the check says why a recorded re-measure did not count', (t) => {
  for (const [label, entry, extra, note] of NOT_COUNTED) {
    if (note) assert.match(ciCheck(t, summary(entry, extra)).out, note, label);
  }
});

// A fixture repository whose one shard per system runs the given test files under a 3 s budget.
// Each fixture's "first run" marker lives in the fixture's own state folder, outside every run folder.
const SLOW = 3500;
const FIXTURES = Object.freeze({
  'slow-once.test.cjs': `const fs = require('node:fs'); const path = require('node:path');
const marker = path.join(__dirname, '..', '..', 'state', 'slow-once');
require('node:test')('slow only the first time', async () => {
  if (fs.existsSync(marker)) return;
  fs.writeFileSync(marker, '1');
  await new Promise((resolve) => setTimeout(resolve, ${SLOW}));
});
`,
  'slow-always.test.cjs': `require('node:test')('slow every time', async () => { await new Promise((resolve) => setTimeout(resolve, ${SLOW})); });
`,
  'fails-second.test.cjs': `const fs = require('node:fs'); const path = require('node:path');
const marker = path.join(__dirname, '..', '..', 'state', 'fails-second');
require('node:test')('slow and passing the first time, failing the second', async () => {
  if (fs.existsSync(marker)) throw new Error('second run fails');
  fs.writeFileSync(marker, '1');
  await new Promise((resolve) => setTimeout(resolve, ${SLOW}));
});
`,
  'fails.test.cjs': `require('node:test')('fails', () => { throw new Error('fails'); });
`,
  'skips-second.test.cjs': `const fs = require('node:fs'); const path = require('node:path');
const marker = path.join(__dirname, '..', '..', 'state', 'skips-second');
require('node:test')('slow the first time, skipped the second', async (t) => {
  if (fs.existsSync(marker)) { t.skip('second run'); return; }
  fs.writeFileSync(marker, '1');
  await new Promise((resolve) => setTimeout(resolve, ${SLOW}));
});
`,
  // The same counts both times (2 tests, 1 skipped), but the second run skips the slow test the
  // shard run ran and runs the quick one the shard run skipped.
  'swaps-skip.test.cjs': `const fs = require('node:fs'); const path = require('node:path'); const test = require('node:test');
const marker = path.join(__dirname, '..', '..', 'state', 'swaps-skip');
const first = !fs.existsSync(marker);
if (first) fs.writeFileSync(marker, '1');
test('slow the first time, skipped the second', { skip: !first && 'second run' }, async () => {
  await new Promise((resolve) => setTimeout(resolve, ${SLOW}));
});
test('skipped the first time, quick the second', { skip: first && 'first run' }, () => {});
`,
  // Two tests named "x" in two suites: the shard run runs A > x (slow) and skips B > x; the
  // second run skips A > x and runs B > x (quick). Same counts and the same leaf names both times.
  'swaps-suite-skip.test.cjs': `const fs = require('node:fs'); const path = require('node:path'); const { describe, test } = require('node:test');
const marker = path.join(__dirname, '..', '..', 'state', 'swaps-suite-skip');
const first = !fs.existsSync(marker);
if (first) fs.writeFileSync(marker, '1');
describe('A', () => {
  test('x', { skip: !first && 'second run' }, async () => { await new Promise((resolve) => setTimeout(resolve, ${SLOW})); });
});
describe('B', () => {
  test('x', { skip: first && 'first run' }, () => {});
});
`,
});

function fixtureRepo(t, names) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'remeasure-run-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  for (const dir of [['repo', 'tests'], ['repo', 'contracts', 'ci'], ['state']]) fs.mkdirSync(path.join(work, ...dir), { recursive: true });
  for (const name of names) fs.writeFileSync(path.join(work, 'repo', 'tests', name), FIXTURES[name]);
  fs.writeFileSync(path.join(work, 'repo', 'contracts', 'ci', 'test-shards.json'), JSON.stringify({
    schema: shards.MANIFEST_SCHEMA,
    systems: { linux: { shards: [{ id: 'linux-1', rest: true }] }, windows: { shards: [{ id: 'windows-1', rest: true }] } },
    budgets: { seconds_per_file: { linux: 3, windows: 3 } },
  }));
  return work;
}

// main reads the run's identity from process.env; NODE_TEST_CONTEXT is unset so the inner node --test is a fresh run.
function runMain(work, args) {
  const names = ['GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_SHA', 'NODE_TEST_CONTEXT'];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const file = path.join(work, 'summary.json');
  const out = sink();
  const err = sink();
  let code;
  try {
    for (const name of names) delete process.env[name];
    code = runner.main([...args, '--temp-root', path.join(work, 't'), '--summary', file], { root: work, out, err });
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
  return { code, out: out.text(), err: err.text(), summary: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

const system = shards.platformSystem();
const SHARD_ARGS = ['--shard', `${system}-1`, '--os', system];
const entryOf = (result, name) => result.summary.files.find((entry) => entry.file === `repo/tests/${name}`);

test('a passing shard re-measures its over-budget files alone; the check passes the one slow only beside others and fails the one slow on its own', (t) => {
  const work = fixtureRepo(t, ['slow-once.test.cjs', 'slow-always.test.cjs']);
  const result = runMain(work, SHARD_ARGS);
  assert.equal(result.code, 0, result.err);
  assert.equal(result.summary.exit_code, 0);
  const once = entryOf(result, 'slow-once.test.cjs');
  const always = entryOf(result, 'slow-always.test.cjs');
  // The shard-run time stays the file's time; the re-run adds its own.
  assert.ok(once.seconds > 3 && always.seconds > 3, JSON.stringify(result.summary.files));
  assert.equal(once.remeasure.exit_code, 0);
  assert.ok(once.remeasure.seconds <= 3, JSON.stringify(once));
  assert.equal(always.remeasure.exit_code, 0);
  assert.ok(always.remeasure.seconds > 3, JSON.stringify(always));
  assert.match(result.out, /2 file\(s\) went over their time budget in this shard run; re-measuring each once, alone\./);
  assert.match(result.out, /Re-measured repo\/tests\/slow-once\.test\.cjs alone: [\d.]+ s \(shard run [\d.]+ s, budget 3 s\)\./);
  const out = sink();
  const err = sink();
  assert.equal(durations.main([path.join(work, 'summary.json')], { root: work, out, err }), 1);
  assert.match(out.text(), /repo\/tests\/slow-once\.test\.cjs took [\d.]+ s in the shard run and [\d.]+ s re-measured alone, within its 3 s budget/);
  assert.match(err.text(), /^- [a-z]+: repo\/tests\/slow-always\.test\.cjs took [\d.]+ s, over its 3 s budget$/m);
  assert.doesNotMatch(err.text(), /slow-once/);
});

test('a test that passes in the shard and fails when re-run alone fails the shard, named as failing on its second run', (t) => {
  const work = fixtureRepo(t, ['fails-second.test.cjs']);
  const result = runMain(work, SHARD_ARGS);
  assert.equal(result.code, 1);
  assert.equal(result.summary.exit_code, 1);
  const entry = entryOf(result, 'fails-second.test.cjs');
  assert.equal(entry.failed, 0, 'the shard run itself passed');
  assert.equal(entry.remeasure.exit_code, 1);
  assert.match(result.err, /repo\/tests\/fails-second\.test\.cjs passed in the shard run but failed on its second run, alone, so the shard fails\./);
});

test('a re-run that skips tests the shard run ran does not count: the file keeps its shard time and both outputs say why', (t) => {
  const work = fixtureRepo(t, ['skips-second.test.cjs']);
  const result = runMain(work, SHARD_ARGS);
  // Every test the shard run ran passed, so the shard itself still passes.
  assert.equal(result.code, 0, result.err);
  assert.equal(result.summary.exit_code, 0);
  const entry = entryOf(result, 'skips-second.test.cjs');
  assert.ok(entry.seconds > 3, JSON.stringify(entry));
  assert.equal(entry.skipped, 0);
  const reason = 'its second run ran 1 test(s), 1 skipped, 0 todo; the shard run ran 1, 0 skipped, 0 todo';
  assert.equal(entry.remeasure.not_counted, reason);
  assert.match(result.out, /Re-measure of repo\/tests\/skips-second\.test\.cjs does not count, so it keeps its shard-run time: its second run ran 1 test\(s\), 1 skipped/);
  const out = sink();
  const err = sink();
  assert.equal(durations.main([path.join(work, 'summary.json')], { root: work, out, err }), 1);
  assert.match(err.text(), /^- [a-z]+: repo\/tests\/skips-second\.test\.cjs took [\d.]+ s, over its 3 s budget$/m);
  assert.ok(out.text().includes(`repo/tests/skips-second.test.cjs re-measure does not count: ${reason}`), out.text());
});

test('a re-run that skips other tests than the shard run, at the same counts, does not count: both outputs name the swapped tests', (t) => {
  const work = fixtureRepo(t, ['swaps-skip.test.cjs']);
  const result = runMain(work, SHARD_ARGS);
  assert.equal(result.code, 0, result.err);
  const entry = entryOf(result, 'swaps-skip.test.cjs');
  assert.ok(entry.seconds > 3, JSON.stringify(entry));
  assert.equal(entry.tests, 2);
  assert.equal(entry.skipped, 1);
  assert.equal(entry.remeasure.exit_code, 0);
  const reason = 'its second run did not skip the same tests (second run only: "slow the first time, skipped the second" (skip); shard run only: "skipped the first time, quick the second" (skip))';
  assert.equal(entry.remeasure.not_counted, reason);
  assert.ok(result.out.includes(`Re-measure of repo/tests/swaps-skip.test.cjs does not count, so it keeps its shard-run time: ${reason}.`), result.out);
  const out = sink();
  const err = sink();
  assert.equal(durations.main([path.join(work, 'summary.json')], { root: work, out, err }), 1);
  assert.match(err.text(), /^- [a-z]+: repo\/tests\/swaps-skip\.test\.cjs took [\d.]+ s, over its 3 s budget$/m);
  assert.ok(out.text().includes(`repo/tests/swaps-skip.test.cjs re-measure does not count: ${reason}`), out.text());
});

test('a re-run that skips a same-named test in another suite does not count: the suite path tells them apart', (t) => {
  const work = fixtureRepo(t, ['swaps-suite-skip.test.cjs']);
  const result = runMain(work, SHARD_ARGS);
  assert.equal(result.code, 0, result.err);
  const entry = entryOf(result, 'swaps-suite-skip.test.cjs');
  assert.ok(entry.seconds > 3, JSON.stringify(entry));
  assert.deepEqual(entry.skipped_tests, [{ name: 'x', kind: 'skip', suite: ['B'] }]);
  assert.equal(entry.remeasure.exit_code, 0);
  const reason = 'its second run did not skip the same tests (second run only: "A > x" (skip); shard run only: "B > x" (skip))';
  assert.equal(entry.remeasure.not_counted, reason);
  const out = sink();
  const err = sink();
  assert.equal(durations.main([path.join(work, 'summary.json')], { root: work, out, err }), 1);
  assert.match(err.text(), /^- [a-z]+: repo\/tests\/swaps-suite-skip\.test\.cjs took [\d.]+ s, over its 3 s budget$/m);
  assert.ok(out.text().includes(`repo/tests/swaps-suite-skip.test.cjs re-measure does not count: ${reason}`), out.text());
});

test('the skipped-test comparison matches names and kinds as a list with repeats, and caps a long list', () => {
  const entry = (skipped_tests) => ({ tests: 9, skipped: 9, todo: 0, skipped_tests });
  const skip = (name, kind = 'skip') => ({ name, kind });
  // The same skips in another order, with a repeated name, match.
  assert.equal(runner.ShardRemeasure.unlike(entry([skip('a'), skip('b'), skip('a')]), entry([skip('a'), skip('a'), skip('b')])), '');
  // Entries from a stand-in run without lists match too.
  assert.equal(runner.ShardRemeasure.unlike({ tests: 1, skipped: 0, todo: 0 }, { tests: 1, skipped: 0, todo: 0 }), '');
  // A repeated name skipped once more on one side, the same name as another kind, or a suite only one run skipped do not.
  assert.equal(runner.ShardRemeasure.unlike(entry([skip('a'), skip('b')]), entry([skip('a'), skip('a')])),
    'its second run did not skip the same tests (second run only: "a" (skip); shard run only: "b" (skip))');
  assert.equal(runner.ShardRemeasure.unlike(entry([skip('a')]), entry([skip('a', 'todo')])),
    'its second run did not skip the same tests (second run only: "a" (todo); shard run only: "a" (skip))');
  assert.equal(runner.ShardRemeasure.unlike(entry([]), entry([skip('suite')])),
    'its second run did not skip the same tests (second run only: "suite" (skip); shard run only: none)');
  // The same name in another suite is another test; the same suite path matches.
  const inSuite = (name, suite) => ({ name, kind: 'skip', suite });
  assert.equal(runner.ShardRemeasure.unlike(entry([inSuite('x', ['A', 'inner'])]), entry([inSuite('x', ['A', 'inner'])])), '');
  assert.equal(runner.ShardRemeasure.unlike(entry([inSuite('x', ['A'])]), entry([inSuite('x', ['B'])])),
    'its second run did not skip the same tests (second run only: "B > x" (skip); shard run only: "A > x" (skip))');
  // A suite path is not a name with " > " in it.
  assert.notEqual(runner.ShardRemeasure.unlike(entry([inSuite('A > x', [])]), entry([inSuite('x', ['A'])])), '');
  const many = ['a', 'b', 'c', 'd', 'e'].map((name) => skip(name));
  assert.equal(runner.ShardRemeasure.unlike(entry(many), entry([])),
    'its second run did not skip the same tests (second run only: none; shard run only: "a" (skip), "b" (skip), "c" (skip) and 2 more)');
});

test('a failing shard and a run outside --shard re-run nothing', (t) => {
  const failing = fixtureRepo(t, ['fails.test.cjs', 'slow-always.test.cjs']);
  const failed = runMain(failing, SHARD_ARGS);
  assert.equal(failed.code, 1);
  assert.ok(entryOf(failed, 'slow-always.test.cjs').seconds > 3);
  assert.ok(failed.summary.files.every((entry) => !Object.hasOwn(entry, 'remeasure')), JSON.stringify(failed.summary.files));
  assert.doesNotMatch(failed.out, /re-measur/i);
  const named = fixtureRepo(t, ['slow-always.test.cjs']);
  const result = runMain(named, ['repo/tests/slow-always.test.cjs']);
  assert.equal(result.code, 0, result.err);
  assert.ok(entryOf(result, 'slow-always.test.cjs').seconds > 3);
  assert.equal(Object.hasOwn(entryOf(result, 'slow-always.test.cjs'), 'remeasure'), false);
  assert.doesNotMatch(result.out, /re-measur/i);
});

// A TestRun stand-in that reports each file it is given at the time the case sets.
function fakeRuns(times) {
  const calls = [];
  const newRun = () => ({
    run(files, options) {
      calls.push({ files, options });
      const file = files[0];
      return { exitCode: 0, summary: { files: [{ file, tests: 1, passed: 1, failed: 0, skipped: 0, todo: 0, cancelled: 0, seconds: times[file] }] } };
    },
  });
  return { calls, newRun };
}

test('only the three files most over their own limit are re-measured, one at a time; the rest fail the check as before', () => {
  const budgets = { seconds_per_file: { windows: 120 }, raised: { 'windows:repo/tests/raised.test.cjs': { seconds: 180, reason: 'a measured reason for the raise' } } };
  const files = { 'repo/tests/raised.test.cjs': 200, 'repo/tests/a.test.cjs': 130, 'repo/tests/b.test.cjs': 170, 'repo/tests/c.test.cjs': 150, 'repo/tests/d.test.cjs': 125, 'repo/tests/under.test.cjs': 119.9 };
  const shardSummary = { schema: shards.SUMMARY_SCHEMA, system: 'windows', exit_code: 0, files: Object.entries(files).map(([file, seconds]) => ({ file, tests: 1, passed: 1, failed: 0, skipped: 0, todo: 0, cancelled: 0, seconds })), missing: [] };
  const { calls, newRun } = fakeRuns(Object.fromEntries(Object.keys(files).map((file) => [file, 10])));
  const out = sink();
  const remeasure = new runner.ShardRemeasure({ budgets, system: 'windows', newRun, out, err: sink() });
  assert.equal(runner.REMEASURE_MAX_FILES, 3);
  assert.equal(remeasure.apply(shardSummary, 0), 0);
  // Over by: b 50, c 30, raised 20, a 10, d 5.
  assert.deepEqual(calls.map((call) => call.files), [['repo/tests/b.test.cjs'], ['repo/tests/c.test.cjs'], ['repo/tests/raised.test.cjs']]);
  assert.ok(calls.every((call) => call.options.concurrency === 1));
  assert.match(out.text(), /5 file\(s\) went over their time budget in this shard run; re-measuring the 3 most over once, alone\./);
  assert.match(out.text(), /Not re-measured \(only the 3 most over are\): repo\/tests\/a\.test\.cjs, repo\/tests\/d\.test\.cjs\./);
  const result = durations.checkDurations([durations.readReport(shardSummary)], budgets);
  assert.deepEqual(result.errors, [
    'windows: repo/tests/a.test.cjs took 130 s, over its 120 s budget',
    'windows: repo/tests/d.test.cjs took 125 s, over its 120 s budget',
  ]);
  // A failed shard calls no run at all; a shard with nothing over prints nothing.
  const idle = fakeRuns({});
  const quiet = sink();
  const none = new runner.ShardRemeasure({ budgets, system: 'windows', newRun: idle.newRun, out: quiet, err: quiet });
  assert.equal(none.apply(shardSummary, 1), 1);
  assert.equal(none.apply({ ...shardSummary, files: [{ file: 'repo/tests/under.test.cjs', seconds: 119.9 }] }, 0), 0);
  assert.equal(idle.calls.length, 0);
  assert.equal(quiet.text(), '');
  // Without a budget for the system nothing is over.
  assert.equal(new runner.ShardRemeasure({ budgets: undefined, system: 'windows', newRun: idle.newRun, out: quiet, err: quiet }).apply(shardSummary, 0), 0);
  assert.equal(idle.calls.length, 0);
});

test('a file limit is its raised budget, else the per-file budget, else none', () => {
  const budgets = { seconds_per_file: { linux: 120 }, raised: { 'linux:repo/tests/x.test.cjs': { seconds: 180, reason: 'a measured reason for the raise' } } };
  assert.equal(shards.fileLimit(budgets, 'linux', 'repo/tests/x.test.cjs'), 180);
  assert.equal(shards.fileLimit(budgets, 'linux', 'repo/tests/y.test.cjs'), 120);
  assert.equal(shards.fileLimit(budgets, 'windows', 'repo/tests/y.test.cjs'), undefined);
  assert.equal(shards.fileLimit(undefined, 'linux', 'repo/tests/y.test.cjs'), undefined);
});
