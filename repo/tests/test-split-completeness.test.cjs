'use strict';

// The test-split engine's completeness model, as one table per decision. The engine
// (repo/scripts/test-split/engine.cjs) decides from the runner pieces' claims, the leg manifest,
// the CI job results and the leg summaries whether CI proved the whole suite passed. Each row below
// is one case of a decision; every row names its expected verdict. The older runner and shard tests
// cover the guards no row here names.
//
// Model (who may do what, what must always be true):
// - Pieces claim units. A runner piece (repo/scripts/test-split/pieces/) finds its own test units.
//   A unit belongs to exactly one piece: a unit two pieces claim, or two pieces with one id, stops
//   every runner mode before anything is read or run, so a unit never runs twice or under the wrong
//   runner. A file no piece claims is not a unit: it is not run, and nothing reports it yet.
// - One run, several pieces. A run (a leg, or named files) may hold units of several pieces: one run
//   folder and one summary, each piece's runner started in turn over only its own units. A piece's
//   result counts only for its own units, so one piece never stands in for another's missing unit.
//   Any piece's runner failing fails the run. Summary fields two pieces both set stop the run before
//   anything starts. Every piece's unit errors stop every mode; a clock-ahead run hands each piece
//   only its own units, and a moved clock on a unit whose piece cannot move it is refused before any
//   run folder exists.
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
const { writeTestConfig } = require('./support/test-config-fixture.cjs');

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

// A runner piece a test stands in for. Its runner refuses to start unless the test gives it one, so
// a run the rules should have stopped fails the test instead of running anything.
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

// Piece ids: [name, pieces, expected error or null]. Units are keyed by piece id, so two pieces with
// one id would merge their claims silently, and the id names the piece's results file.
const PIECE_ID_ROWS = [
  ['distinct plain ids are usable', [['first', [A]], ['second', [B]]], null],
  ['two pieces with one id stop the run', [['same', [A]], ['same', [B]]], /runner piece id same is bound twice/],
  ['an id that is not lower-case letters, digits and dashes', [['Bad/Id', [A]]], /runner piece id "Bad\/Id" must be lower-case letters, digits and dashes/],
];

test('completeness model: every bound piece has its own plain id', () => {
  for (const [name, specs, error] of PIECE_ID_ROWS) {
    const result = engine.discoverUnits(engine.ROOT, specs.map(([id, units]) => fakePiece(id, units)));
    if (error) assert.ok(result.errors.some((text) => error.test(text)), `${name}: ${result.errors.join('; ') || 'no error'}`);
    else assert.deepEqual(result.errors, [], name);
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
// read or run.
const SELF = 'repo/tests/test-split-completeness.test.cjs';
const SYSTEM = engine.platformSystem();
const RUNNER_MODES = [
  ['verify-ci', ['--verify-ci', 'no-such-summary-folder']],
  ['plan', ['--plan']],
  ['one shard', ['--shard', `${SYSTEM}-1`, '--os', SYSTEM]],
  ['named files', [SELF]],
  ['all', ['--all']],
  ['changed', ['--changed']],
  ['affected', ['--affected']],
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

const FIRST_UNIT = 'first/unit_1.x';
const OTHER_UNIT = 'other/unit_a.py';

// A piece whose runner writes a passing record for each unit it reports (by default the units it
// was given) and exits with status; every start is recorded in calls.
const recordingPiece = (id, units, calls, { fields = {}, report = null, status = 0 } = {}) => fakePiece(id, units, {
  command: ({ files, resultsFile }) => {
    calls.push({ id, files });
    const lines = (report || files).map((file) => `${JSON.stringify({ file, counts: { tests: 1, passed: 1 }, duration_ms: 5 })}\n`).join('');
    return { command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(process.argv[1], ${JSON.stringify(lines)}); process.exitCode = ${status};`, resultsFile] };
  },
  readResults: nodeTest.readResults,
  summaryFields: () => ({ ...fields }),
});

function tempFolder(t, prefix) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('completeness model: a run over units of several pieces starts each piece\'s runner on its own units, into one summary', (t) => {
  const tempRoot = tempFolder(t, 'toolkit-piece-run-');
  const calls = [];
  const pieces = [recordingPiece('first', [FIRST_UNIT], calls, { fields: { first: 'yes' } }), recordingPiece('other', [OTHER_UNIT], calls, { fields: { runner: 'other' } })];
  const runs = path.join(tempRoot, 'runs');
  const summaryFile = path.join(tempRoot, 'summary.json');
  const out = sink();
  const err = sink();
  assert.equal(runTests.main([OTHER_UNIT, FIRST_UNIT, '--temp-root', runs, '--summary', summaryFile], { root: engine.ROOT, out, err, pieces }), 0, err.text());
  assert.deepEqual(calls, [{ id: 'first', files: [FIRST_UNIT] }, { id: 'other', files: [OTHER_UNIT] }], 'each runner gets only its own units, in the order the pieces are bound');
  assert.equal((out.text().match(/^Running /gm) || []).length, 1, 'one run folder');
  assert.deepEqual(fs.readdirSync(runs), [], 'the run folder is removed');
  const written = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  assert.deepEqual(written.files.map((item) => [item.file, item.tests]), [[OTHER_UNIT, 1], [FIRST_UNIT, 1]], 'one summary lists both, in run order');
  assert.deepEqual([written.first, written.runner, written.missing], ['yes', 'other', []], 'both pieces\' fields');
});

// A run over two pieces' units, with each runner stood in for: [name, first runner, second runner,
// expected exit, expected missing]. A runner is { status, reports } (the units its records name).
const MIXED_ROWS = [
  ['both runners pass and report their own units', { status: 0, reports: [A] }, { status: 0, reports: [B] }, 0, []],
  ['the second runner exits 0 but reports nothing for its unit', { status: 0, reports: [A] }, { status: 0, reports: [] }, 1, [B]],
  ['a runner\'s record for another piece\'s unit never counts', { status: 0, reports: [] }, { status: 0, reports: [A, B] }, 1, [A]],
  ['the second runner fails', { status: 0, reports: [A] }, { status: 1, reports: [B] }, 1, []],
  ['the first runner fails, and the second still runs', { status: 2, reports: [A] }, { status: 0, reports: [B] }, 2, []],
];

test('completeness model: a run over several pieces fails when any piece fails or leaves its unit with no result', (t) => {
  const tempRoot = tempFolder(t, 'toolkit-mixed-run-');
  for (const [name, first, second, exitCode, missing] of MIXED_ROWS) {
    const runners = { 'runner-first': first, 'runner-second': second };
    const started = [];
    const piece = (id, units) => fakePiece(id, units, {
      command: ({ files }) => ({ command: `runner-${id}`, args: files }),
      readResults: () => runners[`runner-${id}`].reports.map((file) => ({ file, counts: { tests: 2, passed: 2 }, duration_ms: 1000 })),
      summaryFields: () => ({ [id]: 'fields' }),
    });
    const spawn = (command, args) => { started.push([command, ...args]); return { status: runners[command].status }; };
    const owner = new Map([[A, 'first'], [B, 'second']]);
    const run = new engine.TestRun({ root: engine.ROOT, system: 'linux', tempRoot, pieces: [piece('first', [A]), piece('second', [B])], owner, spawn, out: sink(), err: sink() });
    const result = run.run([A, B]);
    assert.deepEqual(started, [['runner-first', A], ['runner-second', B]], `${name}: every piece's runner starts, on its own units`);
    assert.equal(result.exitCode, exitCode, name);
    assert.equal(result.summary.exit_code, exitCode, `${name}: the summary records the run's result`);
    assert.deepEqual(result.summary.missing, missing, `${name}: missing`);
    assert.deepEqual([result.summary.first, result.summary.second], ['fields', 'fields'], `${name}: both pieces' fields`);
  }
});

test('completeness model: summary fields two pieces both set, or a unit no piece of the run owns, stop the run before it starts', (t) => {
  const tempRoot = tempFolder(t, 'toolkit-mixed-stop-');
  const spawned = [];
  const spawn = (command) => { spawned.push(command); return { status: 0 }; };
  const runOf = (pieces, owner) => new engine.TestRun({ root: engine.ROOT, system: 'linux', tempRoot, pieces, owner, spawn, out: sink(), err: sink() });
  const clash = runOf([fakePiece('first', [A], { summaryFields: () => ({ python: '3.12' }) }), fakePiece('second', [B], { summaryFields: () => ({ python: '3.14' }) })], new Map([[A, 'first'], [B, 'second']]));
  assert.throws(() => clash.run([A, B]), (error) => error instanceof engine.UsageError && /Runner pieces first and second both set the summary field python; give each piece its own field names/.test(error.message));
  assert.throws(() => clash.run([A]), /Runner pieces first and second both set the summary field python/, 'a bound piece with no unit in this run is checked too');
  // A piece field named like one of the summary's own keys would replace that key's value.
  for (const key of ['schema', 'system', 'exit_code', 'files', 'missing', 'clock_offset_days', 'shard', 'run_attempt', 'run_id', 'commit']) {
    const named = runOf([fakePiece('first', [A], { summaryFields: () => ({ [key]: 'piece value' }) })], null);
    assert.throws(() => named.run([A]), (error) => error instanceof engine.UsageError && error.message === `Runner piece first sets the summary field ${key}, which the summary keeps for its own value; give the piece another field name (a generic piece's field is its id).`, key);
  }
  const unowned = runOf([fakePiece('first', [A]), fakePiece('second', [B])], new Map([[A, 'first']]));
  assert.throws(() => unowned.run([A, B]), /repo\/tests\/b\.test\.cjs belongs to no runner piece of this run/);
  const unbound = runOf([fakePiece('first', [A]), fakePiece('second', [B])], undefined);
  assert.throws(() => unbound.run([A]), /repo\/tests\/a\.test\.cjs belongs to no runner piece of this run/);
  assert.deepEqual(spawned, [], 'no runner started');
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'no run folder was made');
});

// The run-tests.cjs branches that only matter with two pieces bound.
test('completeness model: every piece\'s unit errors stop every runner mode', () => {
  const pieces = [fakePiece('first', [FIRST_UNIT]), fakePiece('other', [OTHER_UNIT], { unitErrors: () => ['other/bad name.py needs a name Python can import'] })];
  for (const [name, argv] of RUNNER_MODES) {
    const out = sink();
    const err = sink();
    assert.equal(runTests.main(argv, { root: engine.ROOT, out, err, pieces }), 1, name);
    assert.match(err.text(), /other\/bad name\.py needs a name Python can import/, name);
    assert.doesNotMatch(out.text(), /Running|Every test leg passed|file\(s\), about/, `${name}: nothing was run`);
  }
});

test('completeness model: a piece id that is not plain, or bound twice, stops every runner mode under its own heading', () => {
  for (const pieces of [[fakePiece('first', [FIRST_UNIT]), fakePiece('first', [OTHER_UNIT])], [fakePiece('Bad/Id', [FIRST_UNIT])]]) {
    for (const [name, argv] of RUNNER_MODES) {
      const out = sink();
      const err = sink();
      assert.equal(runTests.main(argv, { root: engine.ROOT, out, err, pieces }), 1, name);
      assert.match(err.text(), /^Runner pieces to fix before anything runs:\n- runner piece id (?:first is bound twice|"Bad\/Id" must be lower-case letters, digits and dashes)\n$/, name);
      assert.equal(out.text(), '', `${name}: nothing was read or run`);
    }
  }
});

// The CI check over root, given the root's configured pieces plus one more whose unit no shard ran,
// with a passing leg summary for every shard of the configured units. The manifest may name any
// configured piece's units (a shard timings refresh names the unittest piece's), so only the extra
// unit is reported as not run.
const EXTRA_UNIT = 'x/extra_test.py';
function verifyWithExtraUnit(t, root) {
  const pieces = [...shards.loadPieces(root), fakePiece('extra', [EXTRA_UNIT])];
  const configured = shards.discoverTestFiles(root, pieces.slice(0, -1));
  const manifest = shards.loadManifest(root);
  const summaries = tempFolder(t, 'toolkit-verify-extra-');
  const commit = runTests.verifyCommit();
  for (const system of engine.SYSTEMS) {
    for (const shard of shards.systemShards(manifest, system, configured)) {
      const files = shard.files.map((file) => ({ file, tests: 1, passed: 1, failed: 0, skipped: 0, todo: 0, cancelled: 0 }));
      const summary = { schema: engine.SUMMARY_SCHEMA, system, shard: shard.id, exit_code: 0, files, missing: [], ...(commit ? { commit } : {}) };
      fs.writeFileSync(path.join(summaries, `${shard.id}.json`), JSON.stringify(summary));
    }
  }
  const err = sink();
  const exitCode = runTests.main(['--verify-ci', summaries], { root, out: sink(), err, pieces });
  return { exitCode, text: err.text(), notRun: err.text().split('\n').filter((line) => / was not run by any shard$/.test(line)) };
}

test('completeness model: the CI check reads the units of the pieces it is given', (t) => {
  const result = verifyWithExtraUnit(t, engine.ROOT);
  assert.equal(result.exitCode, 1);
  assert.doesNotMatch(result.text, /is not usable/);
  assert.deepEqual(result.notRun, engine.SYSTEMS.map((system) => `- ${system}: ${EXTRA_UNIT} was not run by any shard`));
});

test('completeness model: the CI check reads a manifest that names another configured piece\'s units', (t) => {
  // The shape a shard timings refresh writes: a unittest file in a named shard and in durations_seconds.
  const root = tempFolder(t, 'toolkit-verify-pieces-');
  const PY = 'design/tests/test_design.py';
  const JS = 'repo/tests/a.test.cjs';
  for (const file of [PY, JS]) {
    fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), '');
  }
  const systems = {};
  const durations = {};
  for (const system of engine.SYSTEMS) {
    systems[system] = { shards: [{ id: `${system}-1`, files: [PY] }, { id: `${system}-2`, rest: true }] };
    durations[system] = { [PY]: 2.5, [JS]: 1 };
  }
  writeTestConfig(root, { pieces: [{ runner: 'node-test' }, { runner: 'unittest', dirs: ['design/tests'] }], systems, durations_seconds: durations });
  const result = verifyWithExtraUnit(t, root);
  assert.equal(result.exitCode, 1);
  assert.doesNotMatch(result.text, /is not usable/, 'the manifest naming the unittest unit is usable');
  assert.deepEqual(result.notRun, engine.SYSTEMS.map((system) => `- ${system}: ${EXTRA_UNIT} was not run by any shard`), 'only the extra unit is reported as not run');
});

test('completeness model: a clock-ahead run hands each piece only its own units', () => {
  const given = {};
  const dated = (id, units) => fakePiece(id, units, { dateBoundUnits: (list) => { given[id] = list; return []; } });
  const out = sink();
  assert.equal(runTests.main(['--clock-ahead'], { root: engine.ROOT, out, err: sink(), pieces: [dated('first', [FIRST_UNIT]), dated('other', [OTHER_UNIT])] }), 0);
  assert.deepEqual(given, { first: [FIRST_UNIT], other: [OTHER_UNIT] });
  assert.match(out.text(), /No test file is affected/);
});

test('completeness model: a moved clock on a unit whose piece cannot move it is refused before any run folder exists', (t) => {
  const runs = path.join(tempFolder(t, 'toolkit-clock-stop-'), 'runs');
  // No clockEnv: the piece cannot move its tests' clock. It still names date-bound units.
  const fixed = fakePiece('fixed', [OTHER_UNIT], { clockEnv: undefined, dateBoundUnits: (list) => list });
  const pieces = [fakePiece('first', [FIRST_UNIT]), fixed];
  const modes = [
    ['named files', [OTHER_UNIT, '--clock-offset-days', '5']],
    ['named files of both pieces', [FIRST_UNIT, OTHER_UNIT, '--clock-offset-days', '5']],
    ['all', ['--all', '--clock-offset-days', '5']],
    ['clock-ahead', ['--clock-ahead']],
  ];
  for (const [name, argv] of modes) {
    const out = sink();
    const err = sink();
    assert.equal(runTests.main([...argv, '--temp-root', runs], { root: engine.ROOT, out, err, pieces }), 2, name);
    assert.match(err.text(), /^The fixed runner piece cannot move the test clock, so these test files cannot run with a moved clock: other\/unit_a\.py\. Run them without --clock-offset-days or --clock-ahead\.\n/, name);
    assert.doesNotMatch(out.text(), /Running/, name);
    assert.equal(fs.existsSync(runs), false, `${name}: no run folder`);
  }
  const run = new engine.TestRun({ root: engine.ROOT, system: 'linux', tempRoot: runs, pieces: [fixed], clockOffsetDays: 5, out: sink(), err: sink() });
  assert.throws(() => run.run([OTHER_UNIT]), (error) => error instanceof engine.UsageError && /The fixed runner piece cannot move the test clock/.test(error.message));
  assert.equal(fs.existsSync(runs), false, 'the engine refuses it too, before making a run folder');
});

// A run's summary, from a piece whose runner the test stands in for: [name, piece fields, units the
// runner reports, runner exit, expected exit, expected missing]. A piece field named like one of the
// engine's own keys (files, missing and the rest) stops the run before it starts (tested above).
const RUN_ROWS = [
  ['a runner that exits 0 and reports every unit passes, with the engine\'s lists', { runner: 'fake' }, [A, B], 0, 0, []],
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
    const run = new engine.TestRun({ root: engine.ROOT, system: 'linux', tempRoot, pieces: [piece], spawn, out: sink(), err: sink() });
    const result = run.run([A, B]);
    assert.equal(result.exitCode, exitCode, name);
    assert.equal(result.summary.exit_code, exitCode, `${name}: the summary records the run's result`);
    assert.equal(result.summary.runner, 'fake', `${name}: the piece's own fields are kept`);
    assert.deepEqual(result.summary.files.map((item) => item.file), reported, `${name}: files is the engine's list`);
    assert.deepEqual(result.summary.missing, missing, `${name}: missing is the engine's list`);
  }
});
