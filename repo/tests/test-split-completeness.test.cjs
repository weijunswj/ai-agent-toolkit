'use strict';

// The test-split engine's completeness model, as one table per decision. The engine
// (repo/scripts/test-split/engine.cjs) decides from the runner pieces' claims, the leg manifest,
// the CI job results and the leg summaries whether CI proved the whole suite passed. Each row below
// is one case of a decision; every row names its expected verdict. The older runner and shard tests
// cover the guards no row here names.
//
// Model (who may do what, what must always be true):
// - Pieces claim units. A runner piece (repo/scripts/test-split/pieces/) finds its own test units.
//   A unit belongs to exactly one piece: a unit two pieces claim stops every runner mode before
//   anything is read or run, so it never runs twice or under the wrong runner, and one run starts one
//   piece's runner (a run over units of two pieces is refused). A file no piece claims is not a
//   unit: it is not run, and nothing reports it yet.
// - The manifest gives units to legs. Per system, every named leg lists its units and exactly one
//   rest leg takes every unit no named leg lists; a unit in two named legs, an unknown unit, no or two
//   rest legs, or an empty rest leg makes the manifest unusable, and nothing runs from it.
// - Runs report. A run's summary keeps the engine's per-unit results and its list of units with no
//   result, whatever fields the piece adds. A run whose runner exits 0 but leaves a unit with no
//   result fails.
// - Legs report. Each leg job writes one summary of the commit it tested. Only the newest run attempt
//   of a leg counts; two summaries of one attempt, a summary of another commit, one run with a moved
//   clock, one of an unknown leg or schema each fail the proof.
// - The gate proves. It passes only when the call names its required jobs (a missing or empty list
//   fails it), every one finished as success (failure, cancelled, skipped or a missing job fails it),
//   every leg has a passing summary, and per system every unit ran in its own leg exactly once
//   with at least one test, no failure and no cancelled test. Every skipped or todo test is listed
//   for that system in the skip list, and every listed skip skipped.
// - Re-measure. A passing leg re-runs its over-budget units alone, the most over first, at most
//   three. A re-run that fails fails the leg. A passing re-run counts only when it ran the same
//   tests (same test, skipped and todo counts, same skipped tests by suite path and name); otherwise
//   it is recorded as not counted and the unit keeps its leg time. A failed leg re-runs nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../scripts/test-split/engine.cjs');
const nodeTest = require('../scripts/test-split/pieces/node-test.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const runTests = require('../scripts/run-tests.cjs');

const A = 'repo/tests/a.test.cjs';
const B = 'repo/tests/b.test.cjs';
const C = 'repo/tests/c.test.cjs';
const UNITS = Object.freeze([A, B, C]);
const COMMIT = 'a'.repeat(40);
const OTHER_COMMIT = 'b'.repeat(40);
const REQUIRED = Object.freeze(['tests-linux', 'tests-windows']);
const BUDGETS = Object.freeze({ seconds_per_file: { linux: 120, windows: 120 } });

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function manifest() {
  return {
    schema: engine.MANIFEST_SCHEMA,
    systems: {
      linux: { shards: [{ id: 'linux-1', files: [A] }, { id: 'linux-2', rest: true }] },
      windows: { shards: [{ id: 'windows-1', rest: true }] },
    },
  };
}

function entry(file, extra = {}) {
  return { file, tests: 2, passed: 2, failed: 0, skipped: 0, todo: 0, cancelled: 0, seconds: 1, skipped_tests: [], ...extra };
}

function summary(system, shard, files, extra = {}) {
  return { schema: engine.SUMMARY_SCHEMA, system, shard, exit_code: 0, node: 'v22', commit: COMMIT, files: files.map((file) => entry(file)), missing: [], ...extra };
}

// A state the gate passes: both systems ran every unit once in its own leg.
function passingState() {
  return {
    manifest: manifest(),
    discovered: [...UNITS],
    needs: { 'tests-linux': { result: 'success' }, 'tests-windows': { result: 'success' } },
    requiredJobs: [...REQUIRED],
    commit: COMMIT,
    skipList: { schema: engine.SKIPS_SCHEMA, skips: [] },
    summaries: [summary('linux', 'linux-1', [A]), summary('linux', 'linux-2', [B, C]), summary('windows', 'windows-1', [...UNITS])],
  };
}

const leg = (state, shard) => state.summaries.find((item) => item.shard === shard);
const unit = (state, shard, file) => leg(state, shard).files.find((item) => item.file === file);
const skipEntry = (file, test, systems) => ({ file, test, systems, reason: 'needs a real network to run' });

// Claims: [pieces' discovered units, expected units, expected unclaimed-by-two error or null].
const CLAIM_ROWS = [
  ['a unit claimed by one piece is a unit of that piece', { 'node-test': [B, A] }, [A, B], null],
  ['a unit claimed by two pieces stops the run, naming both pieces', { 'node-test': [A, B], other: [B] }, null, /repo\/tests\/b\.test\.cjs is claimed by both node-test and other/],
  ['two pieces with disjoint units give every unit once, sorted', { 'node-test': [C], other: [A] }, [A, C], null],
  ['no piece claims anything: no units, no error', { 'node-test': [] }, [], null],
];

test('completeness model: pieces claim each unit exactly once', () => {
  for (const [name, found, units, error] of CLAIM_ROWS) {
    const result = engine.claimUnits(found);
    if (error) {
      assert.ok(result.errors.some((text) => error.test(text)), `${name}: ${result.errors.join('; ') || 'no error'}`);
    } else {
      assert.deepEqual(result.errors, [], name);
      assert.deepEqual(result.units, units, name);
    }
  }
});

// Leg assignment: [name, manifest mutation, expected error or null].
const ASSIGN_ROWS = [
  ['the passing manifest is usable', () => {}, null],
  ['a unit in two named legs', (m) => { m.systems.linux.shards.splice(1, 0, { id: 'linux-3', files: [A] }); }, /linux: repo\/tests\/a\.test\.cjs is in both linux-1 and linux-3/],
  ['a named leg lists a unit no piece found', (m) => { m.systems.linux.shards[0].files.push('repo/tests/gone.test.cjs'); }, /gone\.test\.cjs is not a discovered test file/],
  ['no rest leg', (m) => { m.systems.windows.shards = [{ id: 'windows-1', files: [...UNITS] }]; }, /windows: exactly one shard must be the rest shard \(found 0\)/],
  ['two rest legs', (m) => { m.systems.windows.shards.push({ id: 'windows-2', rest: true }); }, /windows: exactly one shard must be the rest shard \(found 2\)/],
  ['an empty rest leg', (m) => { m.systems.linux.shards[0].files = [...UNITS]; }, /linux: the rest shard is empty/],
  ['a system missing', (m) => { delete m.systems.windows; }, /systems must be exactly linux and windows/],
];

test('completeness model: the manifest gives every unit one leg per system', () => {
  for (const [name, mutate, error] of ASSIGN_ROWS) {
    const m = manifest();
    mutate(m);
    const errors = engine.manifestErrors(m, [...UNITS]);
    if (error) assert.ok(errors.some((text) => error.test(text)), `${name}: ${errors.join('; ') || 'no error'}`);
    else {
      assert.deepEqual(errors, [], name);
      assert.deepEqual(engine.resolveShard(m, 'linux', 'linux-2', [...UNITS]), [B, C], `${name}: the rest leg takes the unnamed units`);
    }
  }
});

// The gate: [name, state mutation, expected error or null for a pass].
const GATE_ROWS = [
  ['every leg passed and ran every unit once', () => {}, null],
  ['a leg job failed', (s) => { s.needs['tests-linux'].result = 'failure'; }, /test job tests-linux finished as failure, not success/],
  ['a leg job was cancelled', (s) => { s.needs['tests-windows'].result = 'cancelled'; }, /test job tests-windows finished as cancelled, not success/],
  ['a leg job was skipped', (s) => { s.needs['tests-linux'].result = 'skipped'; }, /test job tests-linux finished as skipped, not success/],
  ['a required job is missing from needs', (s) => { delete s.needs['tests-windows']; }, /required job tests-windows is missing from needs/],
  ['the call names no required jobs', (s) => { s.requiredJobs = []; }, /the jobs the check requires are not named/],
  ['the call omits the required jobs', (s) => { delete s.requiredJobs; }, /the jobs the check requires are not named/],
  ['no job results at all', (s) => { s.needs = null; }, /the test leg results \(needs\) are missing/],
  ['a leg has no summary', (s) => { s.summaries = s.summaries.filter((item) => item.shard !== 'linux-2'); }, /linux shard linux-2 has no summary/],
  ['a leg summary exited non-zero', (s) => { leg(s, 'windows-1').exit_code = 1; }, /windows shard windows-1 exited with 1/],
  ['a leg summary tested another commit', (s) => { leg(s, 'linux-1').commit = OTHER_COMMIT; }, /summary of shard linux-1 tested commit bbbbbbbbbbbb, not aaaaaaaaaaaa/],
  ['a leg summary ran with a moved clock', (s) => { leg(s, 'linux-1').clock_offset_days = 400; }, /clock moved 400 days ahead, so it does not count as a shard run/],
  ['a summary of an unknown schema', (s) => { leg(s, 'linux-1').schema = 'other/v1'; }, /a summary does not use toolkit-test-summary\/v1/],
  ['a summary of a leg the manifest does not have', (s) => { s.summaries.push(summary('linux', 'linux-9', [])); }, /linux shard linux-9 is not in the manifest/],
  ['two summaries of one leg from the same attempt', (s) => { s.summaries.push(summary('linux', 'linux-1', [A])); }, /linux shard linux-1 reported twice/],
  ['a newer attempt replaces a failed older one', (s) => { leg(s, 'linux-1').run_attempt = 2; s.summaries.push(summary('linux', 'linux-1', [A], { run_attempt: 1, exit_code: 1 })); }, null],
  ['a unit with zero tests', (s) => { Object.assign(unit(s, 'linux-2', C), { tests: 0, passed: 0 }); }, /linux: repo\/tests\/c\.test\.cjs ran no tests/],
  ['a unit with a failed test', (s) => { Object.assign(unit(s, 'windows-1', B), { passed: 1, failed: 1 }); }, /windows: repo\/tests\/b\.test\.cjs had 1 failed and 0 cancelled tests/],
  ['a unit with a cancelled test', (s) => { Object.assign(unit(s, 'windows-1', A), { passed: 1, cancelled: 1 }); }, /windows: repo\/tests\/a\.test\.cjs had 0 failed and 1 cancelled tests/],
  ['a unit missing from its leg summary', (s) => { leg(s, 'linux-2').files = [entry(B)]; }, /linux shard linux-2 has no result for repo\/tests\/c\.test\.cjs/],
  ['a leg reported a unit another leg owns', (s) => { leg(s, 'linux-2').files.push(entry(A)); }, /linux shard linux-2 ran repo\/tests\/a\.test\.cjs, which the manifest gives to another shard/],
  ['a unit no leg ran', (s) => { s.discovered.push('repo/tests/d.test.cjs'); }, /repo\/tests\/d\.test\.cjs/],
  ['an unlisted skip', (s) => { Object.assign(unit(s, 'linux-1', A), { skipped: 1, passed: 1, skipped_tests: [{ name: 'net', kind: 'skip', suite: [] }] }); }, /linux: repo\/tests\/a\.test\.cjs skipped "net", which repo\/contracts\/ci\/test-skips\.json does not list for linux/],
  ['a skip listed for the system it skipped on', (s) => { s.skipList.skips.push(skipEntry(A, 'net', ['linux'])); Object.assign(unit(s, 'linux-1', A), { skipped: 1, passed: 1, skipped_tests: [{ name: 'net', kind: 'skip', suite: [] }] }); }, null],
  ['a listed skip that did not skip', (s) => { s.skipList.skips.push(skipEntry(A, 'net', ['windows'])); }, /windows: "net" in repo\/tests\/a\.test\.cjs is listed in repo\/contracts\/ci\/test-skips\.json but did not skip/],
  ['a unit counts more skips than it names', (s) => { Object.assign(unit(s, 'linux-1', A), { skipped: 1, passed: 1 }); }, /linux: repo\/tests\/a\.test\.cjs counted 1 skipped and 0 todo tests but its summary names 0/],
];

test('completeness model: the gate passes only when every leg proved every unit once', () => {
  for (const [name, mutate, error] of GATE_ROWS) {
    const state = passingState();
    mutate(state);
    const { errors } = engine.verifyCiSummaries(state);
    if (error) assert.ok(errors.some((text) => error.test(text)), `${name}: ${errors.join('; ') || 'no error'}`);
    else assert.deepEqual(errors, [], name);
  }
});

// A fake run for the re-measure: each re-run returns the next result.
function reruns(results) {
  const calls = [];
  return {
    calls,
    newRun: () => ({ run: (files, options) => { calls.push({ files, options }); return results.shift(); } }),
  };
}

const rerunOf = (file, fields = {}) => ({ exitCode: fields.exit === undefined ? 0 : fields.exit, summary: { files: [entry(file, { seconds: 50, ...fields.entry })] } });

// Re-measure: [name, leg exit code, leg entry over budget, re-run result, expected leg exit, expected remeasure, expected re-runs].
const REMEASURE_ROWS = [
  ['a passing re-run with the same tests counts', 0, { seconds: 150 }, rerunOf(A), 0, { seconds: 50, exit_code: 0 }, 1],
  ['a re-run with a different test count does not count', 0, { seconds: 150 }, rerunOf(A, { entry: { tests: 1, passed: 1 } }), 0, { seconds: 50, exit_code: 0, not_counted: /its second run ran 1 test\(s\), 0 skipped, 0 todo; the shard run ran 2, 0 skipped, 0 todo/ }, 1],
  ['a re-run that skipped other tests at the same counts does not count', 0, { seconds: 150, skipped: 1, passed: 1, skipped_tests: [{ name: 'x', kind: 'skip', suite: [] }] }, rerunOf(A, { entry: { skipped: 1, passed: 1, skipped_tests: [{ name: 'y', kind: 'skip', suite: [] }] } }), 0, { seconds: 50, exit_code: 0, not_counted: /did not skip the same tests/ }, 1],
  ['a failing re-run fails the leg', 0, { seconds: 150 }, rerunOf(A, { exit: 1, entry: { failed: 1, passed: 1 } }), 1, { seconds: 50, exit_code: 1 }, 1],
  ['a re-run with zero tests fails the leg', 0, { seconds: 150 }, rerunOf(A, { entry: { tests: 0, passed: 0 } }), 1, { seconds: 50, exit_code: 1 }, 1],
  ['a re-run with no result for the unit fails the leg', 0, { seconds: 150 }, { exitCode: 1, summary: { files: [] } }, 1, { exit_code: 1 }, 1],
  ['a failed leg re-runs nothing', 1, { seconds: 150 }, null, 1, undefined, 0],
  ['a unit within budget is not re-run', 0, { seconds: 120 }, null, 0, undefined, 0],
];

test('completeness model: a re-measure counts only when it ran the same tests', () => {
  for (const [name, legExit, over, again, exitCode, remeasure, runs] of REMEASURE_ROWS) {
    const state = { schema: engine.SUMMARY_SCHEMA, system: 'linux', exit_code: legExit, files: [entry(A, over)], missing: [] };
    const fake = reruns(again ? [again] : []);
    const result = new engine.ShardRemeasure({ budgets: BUDGETS, system: 'linux', newRun: fake.newRun, out: sink(), err: sink() }).apply(state, legExit);
    assert.equal(result, exitCode, name);
    assert.equal(fake.calls.length, runs, `${name}: re-runs`);
    if (runs) assert.deepEqual(fake.calls[0], { files: [A], options: { concurrency: 1, label: `re-measure of ${A} alone` } }, `${name}: re-run alone`);
    const got = state.files[0].remeasure;
    if (remeasure === undefined) { assert.equal(got, undefined, name); continue; }
    const { not_counted: why, ...rest } = remeasure;
    const { not_counted: gotWhy, ...gotRest } = got;
    assert.deepEqual(gotRest, rest, name);
    if (why) assert.match(String(gotWhy), why, name);
    else assert.equal(gotWhy, undefined, name);
    assert.equal(state.files[0].seconds, over.seconds, `${name}: the unit keeps its leg time`);
  }
});

test('completeness model: a passing leg re-runs at most three over-budget units, the most over first', () => {
  const files = ['a', 'b', 'c', 'd'].map((name, index) => entry(`repo/tests/${name}.test.cjs`, { seconds: 130 + index * 10 }));
  const state = { schema: engine.SUMMARY_SCHEMA, system: 'linux', exit_code: 0, files, missing: [] };
  const fake = reruns(files.map((item) => rerunOf(item.file)).reverse());
  assert.equal(engine.REMEASURE_MAX_FILES, 3);
  new engine.ShardRemeasure({ budgets: BUDGETS, system: 'linux', newRun: fake.newRun, out: sink(), err: sink() }).apply(state, 0);
  assert.deepEqual(fake.calls.map((call) => call.files[0]), ['repo/tests/d.test.cjs', 'repo/tests/c.test.cjs', 'repo/tests/b.test.cjs']);
});

// Claims at the runner: a unit two pieces claim stops every run-tests.cjs mode before anything is
// read or run. Each piece a runner test builds refuses to start, so a run the rule should have
// stopped fails the test instead of running anything.
const fakePiece = (id, units, extra = {}) => ({
  id,
  discover: () => [...units],
  unitErrors: () => [],
  command: () => { throw new Error(`${id} must not start`); },
  clockEnv: () => ({}),
  readResults: () => [],
  summaryFields: () => ({}),
  ...extra,
});

const SELF = 'repo/tests/test-split-completeness.test.cjs';
const SYSTEM = engine.platformSystem();
const RUNNER_MODES = [
  ['verify-ci', ['--verify-ci', 'no-such-summary-folder']],
  ['plan', ['--plan']],
  ['one shard', ['--shard', `${SYSTEM}-1`, '--os', SYSTEM]],
  ['named files', [SELF]],
  ['all', ['--all']],
  ['changed', ['--changed']],
  ['clock-ahead', ['--clock-ahead']],
];

test('completeness model: a unit two pieces claim stops every runner mode', () => {
  // Toolkit's own piece and a second piece claiming one of its units.
  assert.throws(() => shards.discoverTestFiles(engine.ROOT, [nodeTest, fakePiece('other', [SELF])]), /claimed by more than one runner piece:\n- repo\/tests\/test-split-completeness\.test\.cjs is claimed by both node-test and other/);
  const pieces = [fakePiece('first', [SELF]), fakePiece('second', [SELF])];
  for (const [name, argv] of RUNNER_MODES) {
    const out = sink();
    const err = sink();
    assert.equal(runTests.main(argv, { root: engine.ROOT, out, err, pieces }), 1, name);
    assert.match(err.text(), /Test units claimed by more than one runner piece, so nothing runs until one piece gives each up:\n- repo\/tests\/test-split-completeness\.test\.cjs is claimed by both first and second/, name);
    assert.doesNotMatch(out.text() + err.text(), /Running|Every test leg passed|file\(s\), about/, `${name}: nothing was read or run`);
  }
});

test('completeness model: one run starts one piece, the one that claims its units', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-piece-run-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const firstUnit = 'first/unit_1.x';
  const otherUnit = 'other/unit_a.py';
  // A runner that reports its one unit as passed: run-tests.cjs must start it, not the first piece's.
  const record = JSON.stringify({ file: otherUnit, counts: { tests: 1, passed: 1 }, duration_ms: 5 });
  const other = fakePiece('other', [otherUnit], {
    command: ({ resultsFile }) => ({ command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(process.argv[1], ${JSON.stringify(`${record}\n`)})`, resultsFile] }),
    readResults: nodeTest.readResults,
    summaryFields: () => ({ runner: 'other' }),
  });
  const pieces = [fakePiece('first', [firstUnit]), other];
  const runs = path.join(tempRoot, 'runs');
  const summaryFile = path.join(tempRoot, 'summary.json');
  const out = sink();
  assert.equal(runTests.main([otherUnit, '--temp-root', runs, '--summary', summaryFile], { root: engine.ROOT, out, err: sink(), pieces }), 0, out.text());
  const written = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  assert.equal(written.runner, 'other');
  assert.deepEqual(written.files.map((item) => [item.file, item.tests]), [[otherUnit, 1]]);

  const err = sink();
  assert.equal(runTests.main([firstUnit, otherUnit, '--temp-root', runs], { root: engine.ROOT, out: sink(), err, pieces }), 1);
  assert.match(err.text(), /These test files belong to more than one runner piece \(first, other\); a run starts one piece's runner/);
});

// A run's summary, from a piece whose runner the test stands in for: [name, piece fields, units the
// runner reports, runner exit, expected exit, expected missing].
const RUN_ROWS = [
  ['piece fields never replace the engine\'s lists', { files: 'piece', missing: 'piece', runner: 'fake' }, [A, B], 0, 0, []],
  ['a runner that exits 0 with a unit unreported fails the run', { runner: 'fake' }, [A], 0, 1, [B]],
  ['a runner that exits 1 fails the run', { runner: 'fake' }, [A, B], 1, 1, []],
];

test('completeness model: a run keeps the engine\'s lists and fails on a unit with no result', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-summary-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  for (const [name, fields, reported, status, exitCode, missing] of RUN_ROWS) {
    const piece = fakePiece('fake', [A, B], {
      command: () => ({ command: 'fake-runner', args: [] }),
      readResults: () => reported.map((file) => ({ file, counts: { tests: 2, passed: 2 }, duration_ms: 1000 })),
      summaryFields: () => ({ ...fields }),
    });
    const spawn = () => ({ status });
    const run = new engine.TestRun({ root: engine.ROOT, system: 'linux', tempRoot, piece, spawn, out: sink(), err: sink() });
    const result = run.run([A, B]);
    assert.equal(result.exitCode, exitCode, name);
    assert.equal(result.summary.exit_code, exitCode, `${name}: the summary records the run's result`);
    assert.equal(result.summary.runner, 'fake', `${name}: the piece's own fields are kept`);
    assert.deepEqual(result.summary.files.map((item) => item.file), reported, `${name}: files is the engine's list`);
    assert.deepEqual(result.summary.missing, missing, `${name}: missing is the engine's list`);
  }
});
