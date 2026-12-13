'use strict';

// The Python unittest runner piece (repo/scripts/test-split/pieces/unittest.cjs) end to end: it
// finds test*.py units in the folders it is given, the engine's TestRun runs them with real Python
// through unittest-runner.cjs, and the summary and the CI check read back counts, times and skips.
// Each test builds its own small repository of unittest files in a temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const engine = require('../scripts/test-split/engine.cjs');
const { RUNNER, defaultPython, dirsErrors, otherModules, readUnittestOutput, unittestPiece } = require('../scripts/test-split/pieces/unittest.cjs');
const nodeTest = require('../scripts/test-split/pieces/node-test.cjs');
const runTests = require('../scripts/run-tests.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { writeTestConfig } = require('./support/test-config-fixture.cjs');

const DIR = 'pkg/tests';
const unitPath = (name) => `${DIR}/${name}`;
const PASS = unitPath('test_pass.py');
const FAIL = unitPath('test_fail.py');
const SKIP = unitPath('test_skip.py');
const EMPTY = unitPath('test_empty.py');
const BROKEN = unitPath('test_broken.py');

const SOURCES = {
  // A sibling module the units import: the unit's folder is first on the import path.
  'helper.py': 'VALUE = 2\n',
  'test_pass.py': [
    'import unittest',
    'from helper import VALUE',
    '',
    'class PassTests(unittest.TestCase):',
    '    def test_one(self):',
    '        print("printed by a test")',
    '        self.assertEqual(VALUE, 2)',
    '',
    '    def test_two(self):',
    '        self.assertTrue(True)',
    '',
  ].join('\n'),
  'test_fail.py': [
    'import unittest',
    '',
    'class FailTests(unittest.TestCase):',
    '    def test_passes(self):',
    '        self.assertTrue(True)',
    '',
    '    def test_fails(self):',
    '        self.assertEqual(1, 2)',
    '',
  ].join('\n'),
  'test_skip.py': [
    'import unittest',
    '',
    'class SkipTests(unittest.TestCase):',
    '    def test_runs(self):',
    '        self.assertTrue(True)',
    '',
    '    @unittest.skip("needs a real network")',
    '    def test_later(self):',
    '        self.fail("skipped tests never run")',
    '',
  ].join('\n'),
  'test_empty.py': 'import unittest\n',
  'test_broken.py': 'import unittest\nraise ImportError("this unit does not load")\n',
};

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

// A temp repository with the unittest sources in pkg/tests; removed when the test ends.
function fixture(t, sources = SOURCES) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-piece-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ...DIR.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return root;
}

function runUnits(t, root, files, { concurrency = 3 } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-runs-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const piece = unittestPiece({ dirs: [DIR] });
  const err = sink();
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, pieces: [piece], stdio: 'ignore', out: sink(), err });
  const result = run.run(files, { concurrency });
  return { ...result, err: err.text(), piece };
}

const byFile = (summary) => Object.fromEntries(summary.files.map((item) => [item.file, item]));

test('the unittest piece finds the test*.py files in its folders, sorted', (t) => {
  const root = fixture(t);
  const piece = unittestPiece({ dirs: [DIR, 'not/there'] });
  assert.equal(piece.id, 'unittest');
  assert.deepEqual(piece.discover(root), [BROKEN, EMPTY, FAIL, PASS, SKIP]);
  assert.deepEqual(piece.unitErrors(root), []);
});

test('the unittest piece names test entries that would never run', (t) => {
  const root = fixture(t, { 'test-dashed.py': 'import unittest\n', 'test_ok.py': 'import unittest\n' });
  fs.mkdirSync(path.join(root, ...DIR.split('/'), 'test_folder.py'));
  const piece = unittestPiece({ dirs: [DIR] });
  // A badly named file is still a unit (so it is never dropped); its error stops every runner mode.
  assert.deepEqual(piece.discover(root), [unitPath('test-dashed.py'), unitPath('test_ok.py')]);
  assert.deepEqual(piece.unitErrors(root), [
    `${unitPath('test-dashed.py')} needs a name Python can import: letters, digits and underscores`,
    `${unitPath('test_folder.py')} is not a regular file, so it would never run`,
  ]);
});

test('the unittest piece refuses a unit that discover would run with a same-named file below it', (t) => {
  const root = fixture(t, { 'test_x.py': 'import unittest\n\nclass Top(unittest.TestCase):\n    def test_top(self):\n        pass\n', 'test_y.py': 'import unittest\n' });
  const dir = path.join(root, ...DIR.split('/'));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  write('sub/__init__.py', '');
  write('sub/test_x.py', 'import unittest\n\nclass Sub(unittest.TestCase):\n    def test_sub(self):\n        pass\n');
  write('sub/deeper/__init__.py', '');
  write('sub/deeper/TEST_Y.py', 'import unittest\n');
  // Not packages, so discover never looks inside them.
  write('plain/test_x.py', 'import unittest\n');
  write('sub/plain/test_y.py', 'import unittest\n');
  const piece = unittestPiece({ dirs: [DIR] });
  assert.deepEqual(piece.discover(root), [unitPath('test_x.py'), unitPath('test_y.py')]);
  assert.deepEqual(piece.unitErrors(root), [
    `${unitPath('test_x.py')} would also run ${unitPath('sub/test_x.py')}, a file of the same name in a package below it; rename one`,
    `${unitPath('test_y.py')} would also run ${unitPath('sub/deeper/TEST_Y.py')}, a file of the same name in a package below it; rename one`,
  ]);
  // The failure the refusal prevents: discover narrowed to test_x.py runs both files' tests.
  const proof = spawnSync(defaultPython(), ['-m', 'unittest', 'discover', '-s', DIR, '-p', 'test_x.py'], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.match(proof.stderr, /Ran 2 tests/, proof.stderr);
});

test('the unittest piece refuses folders that are not plain repo-relative paths', () => {
  const refused = [
    undefined, 'pkg/tests', [], [''], ['/abs'], ['C:/tests'], ['pkg\\tests'], ['../up'], ['pkg/../tests'],
    ['pkg/./tests'], ['pkg//tests'], ['pkg/tests/'], ['.hidden'], [7], [null], ['pkg/tests', 'pkg/tests'],
    ['pkg/te\nsts'], ['pkg/te sts'], ['pkg/tests;rm'],
  ];
  for (const dirs of refused) {
    assert.ok(dirsErrors(dirs).length > 0, `${JSON.stringify(dirs)} is refused`);
    assert.throws(() => unittestPiece({ dirs }), /The unittest piece is not usable/, JSON.stringify(dirs));
  }
  assert.deepEqual(dirsErrors(['pkg/tests', 'skills/a-b/tools_x/tests']), []);
  assert.throws(() => unittestPiece({ dirs: [DIR], python: '' }), /python must name the Python command/);
});

test('the unittest piece picks its Python command and runner script', () => {
  assert.equal(defaultPython({ PYTHON: '/opt/py/bin/python3.12' }, 'linux'), '/opt/py/bin/python3.12');
  assert.equal(defaultPython({}, 'win32'), 'python');
  assert.equal(defaultPython({}, 'linux'), 'python3');
  const piece = unittestPiece({ dirs: [DIR], python: 'py-cmd' });
  assert.deepEqual(piece.command({ files: [PASS, SKIP], concurrency: 2, resultsFile: 'r.jsonl' }), {
    command: process.execPath,
    args: [RUNNER, '--results', 'r.jsonl', '--jobs', '2', '--python', 'py-cmd', PASS, SKIP],
  });
  assert.deepEqual(piece.summaryFields(), { python: 'py-cmd' });
  const runner = require('../scripts/test-split/pieces/unittest-runner.cjs');
  assert.deepEqual(runner.parseArgs(['--results', 'r.jsonl', '--jobs', '2', '--python', 'py-cmd', PASS]), { units: [PASS], results: 'r.jsonl', jobs: 2, python: 'py-cmd' });
  for (const argv of [[], ['--results', 'r', '--jobs', '2', '--python', 'p'], ['--results', 'r', '--jobs', '0', '--python', 'p', PASS], ['--results', 'r', '--python', 'p', PASS], ['--results', 'r', '--jobs', '2', PASS], ['--results', 'r', '--jobs', '2', '--python', 'p', '--other', PASS], ['--results']]) {
    assert.throws(() => runner.parseArgs(argv), /Usage: node unittest-runner\.cjs/, JSON.stringify(argv));
  }
  assert.equal(piece.clockEnv, undefined, 'a Python run cannot move the test clock, so the piece offers none');
});

// What `python -m unittest -v test_skip` writes to stderr (Python 3.14, traceback trimmed): a skip
// with a docstring, a plain skip, a test that printed to stderr, two failing subtests and an
// expected failure.
const MIXED = [
  'test_doc (test_skip.SkipTests.test_doc)',
  "Has a docstring. ... skipped 'doc skip'",
  "test_later (test_skip.SkipTests.test_later) ... skipped 'needs a real network'",
  'test_runs (test_skip.SkipTests.test_runs) ... noise ok',
  'test_sub (test_skip.SkipTests.test_sub) ... ',
  '  test_sub (test_skip.SkipTests.test_sub) (i=0) ... FAIL',
  '  test_sub (test_skip.SkipTests.test_sub) (i=1) ... FAIL',
  'test_xf (test_skip.SkipTests.test_xf) ... expected failure',
  '',
  '======================================================================',
  'FAIL: test_sub (test_skip.SkipTests.test_sub) (i=0)',
  '----------------------------------------------------------------------',
  'AssertionError: 0 != 5',
  '',
  '----------------------------------------------------------------------',
  'Ran 5 tests in 0.005s',
  '',
  'FAILED (failures=2, skipped=2, expected failures=1)',
  '',
].join('\n');
const closing = (ran, status) => ['test_a (test_x.T.test_a) ... ok', '', '-'.repeat(70), ran, '', status, ''].join('\n');
const PASSED = closing('Ran 1 test in 0.001s', 'OK');

test('the unittest reader takes counts and skipped tests from unittest\'s own summary', () => {
  const mixed = { tests: 5, passed: 1, failed: 2, skipped: 2, skippedTests: [{ name: 'test_doc', kind: 'skip', suite: ['SkipTests'] }, { name: 'test_later', kind: 'skip', suite: ['SkipTests'] }] };
  assert.deepEqual(readUnittestOutput(MIXED), mixed);
  assert.deepEqual(readUnittestOutput(MIXED.split('\n').join('\r\n')), mixed, 'Windows line ends');
  assert.deepEqual(readUnittestOutput(PASSED), { tests: 1, passed: 1, failed: 0, skipped: 0, skippedTests: [] });
  // Python before 3.11 names the class, not the test, in the parentheses.
  assert.deepEqual(readUnittestOutput(['test_later (test_skip.SkipTests) ... skipped \'later\'', '', 'Ran 1 test in 0.000s', '', 'OK (skipped=1)'].join('\n')).skippedTests, [{ name: 'test_later', kind: 'skip', suite: ['SkipTests'] }]);
  // Each skipped subtest counts once in unittest's summary, so each is named.
  const subskips = [
    'test_cases (test_sub.SubTests.test_cases) ... ',
    "  test_cases (test_sub.SubTests.test_cases) (i=0) ... skipped 'case not ready'",
    "  test_cases (test_sub.SubTests.test_cases) (i=1) ... skipped 'case not ready'",
    'test_ok (test_sub.SubTests.test_ok) ... ok', '', 'Ran 2 tests in 0.003s', '', 'OK (skipped=2)',
  ].join('\n');
  assert.deepEqual(readUnittestOutput(subskips).skippedTests, [{ name: 'test_cases', kind: 'skip', suite: ['SubTests'] }, { name: 'test_cases', kind: 'skip', suite: ['SubTests'] }]);
  // A later line that only looks like a skip (a test's own output) names no second test.
  assert.equal(readUnittestOutput(["test_a (test_x.T.test_a) ... skipped 'later'", "log line ... skipped 'not a test'", '', 'Ran 1 test in 0.000s', '', 'OK (skipped=1)'].join('\n')).skippedTests.length, 1);
  assert.equal(readUnittestOutput(closing('Ran 0 tests in 0.000s', 'NO TESTS RAN')).tests, 0, 'Python 3.12 and later');
  assert.equal(readUnittestOutput(closing('Ran 0 tests in 0.000s', 'OK')).tests, 0, 'Python before 3.12');
  assert.equal(readUnittestOutput(closing('Ran 1 test in 0.002s', 'FAILED (errors=1)').replace('test_a (test_x.T.test_a) ... ok', 'test_broken (unittest.loader._FailedTest.test_broken) ... ERROR')), null, 'a module that did not import has no result');
});

test('the unittest reader refuses any summary it does not read exactly', () => {
  const NBSP = String.fromCodePoint(0xa0);
  const ZWSP = String.fromCodePoint(0x200b);
  const FULLWIDTH_TWO = String.fromCodePoint(0xff12);
  const refused = [
    ['output after the status line', `${PASSED}ResourceWarning: unclosed file\n`],
    ['no blank line before the status', PASSED.replace('s\n\nOK', 's\nOK')],
    ['a line between Ran and the status', PASSED.replace('s\n\nOK', 's\nprinted at exit\nOK')],
    ['no Ran line', PASSED.replace('Ran 1 test in 0.001s', 'Ran tests')],
    ['an unknown count', closing('Ran 1 test in 0.001s', 'OK (todo=1)')],
    ['a count given twice', closing('Ran 2 tests in 0.001s', 'FAILED (failures=1, failures=1)')],
    ['OK with failures', closing('Ran 1 test in 0.001s', 'OK (failures=1)')],
    ['FAILED with no failures', closing('Ran 1 test in 0.001s', 'FAILED')],
    ['NO TESTS RAN after tests ran', closing('Ran 2 tests in 0.001s', 'NO TESTS RAN')],
    ['a count with a leading zero', closing('Ran 1 test in 0.001s', 'OK (skipped=01)')],
    ['a test count with a leading zero', closing('Ran 02 tests in 0.001s', 'OK')],
    ['a negative test count', closing('Ran -1 tests in 0.001s', 'OK')],
    ['a time without milliseconds', closing('Ran 1 test in 1s', 'OK')],
    ['a lower-case status', closing('Ran 1 test in 0.001s', 'ok')],
    ['a space after the status', closing('Ran 1 test in 0.001s', 'OK ')],
    ['a space before Ran', closing(' Ran 1 test in 0.001s', 'OK')],
    ['a no-break space in the Ran line', closing(`Ran${NBSP}1 test in 0.001s`, 'OK')],
    ['a zero-width space in the status', closing('Ran 1 test in 0.001s', `O${ZWSP}K`)],
    ['a full-width digit', closing(`Ran ${FULLWIDTH_TWO} tests in 0.001s`, 'OK')],
    ['empty output', ''],
  ].map(([id, text]) => ({ id, text }));
  // CRLF is how Python ends lines on Windows; a byte-order mark or tabs before the verbose lines
  // leave the closing lines, which carry the counts, as unittest wrote them.
  const list = [...hostile.variants(PASSED), ...refused];
  hostile.expectDefaultDeny(assert, (text) => readUnittestOutput(text) !== null, list, { allow: ['crlf', 'bom', 'tabs'] });
  assert.equal(readUnittestOutput(null), null);
});

test('a unittest run reads back each unit\'s counts, time and skipped tests', (t) => {
  const root = fixture(t);
  const { exitCode, summary, piece } = runUnits(t, root, [PASS, FAIL, SKIP, EMPTY]);
  assert.equal(exitCode, 1, 'a failing unit fails the run');
  assert.equal(summary.exit_code, 1);
  assert.equal(summary.python, piece.python);
  assert.deepEqual(summary.missing, []);
  const files = byFile(summary);
  assert.deepEqual(summary.files.map((item) => item.file), [PASS, FAIL, SKIP, EMPTY], 'entries keep the order given');
  const counts = (file) => { const { tests, passed, failed, skipped, todo, cancelled } = files[file]; return { tests, passed, failed, skipped, todo, cancelled }; };
  assert.deepEqual(counts(PASS), { tests: 2, passed: 2, failed: 0, skipped: 0, todo: 0, cancelled: 0 });
  assert.deepEqual(counts(FAIL), { tests: 2, passed: 1, failed: 1, skipped: 0, todo: 0, cancelled: 0 });
  assert.deepEqual(counts(SKIP), { tests: 2, passed: 1, failed: 0, skipped: 1, todo: 0, cancelled: 0 });
  assert.deepEqual(counts(EMPTY), { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 });
  assert.deepEqual(files[SKIP].skipped_tests, [{ name: 'test_later', kind: 'skip', suite: ['SkipTests'] }]);
  for (const file of [PASS, FAIL, SKIP, EMPTY]) assert.ok(Number.isFinite(files[file].seconds) && files[file].seconds >= 0, `${file} has a time`);
  assert.deepEqual(fs.readdirSync(path.join(root, ...DIR.split('/'))).sort(), [...Object.keys(SOURCES)].sort(), 'the run writes nothing into the repository');
});

test('a passing unittest run exits 0, and a unit that does not import fails it as missing', (t) => {
  const root = fixture(t);
  const passing = runUnits(t, root, [PASS, SKIP], { concurrency: 1 });
  assert.equal(passing.exitCode, 0, passing.err);
  assert.deepEqual(passing.summary.files.map((item) => item.file), [PASS, SKIP]);
  const broken = runUnits(t, root, [PASS, BROKEN]);
  assert.equal(broken.exitCode, 1);
  assert.deepEqual(broken.summary.missing, [BROKEN]);
  assert.deepEqual(broken.summary.files.map((item) => item.file), [PASS]);
});

test('the CI check passes a clean unittest leg and refuses a unit with zero tests', (t) => {
  const root = fixture(t);
  const system = engine.platformSystem();
  const check = (discovered) => {
    const { summary } = runUnits(t, root, discovered);
    const legs = engine.SYSTEMS.map((name) => ({ ...summary, system: name, shard: `${name}-1` }));
    return engine.verifyCiSummaries({
      manifest: { schema: engine.MANIFEST_SCHEMA, systems: { linux: { shards: [{ id: 'linux-1', rest: true }] }, windows: { shards: [{ id: 'windows-1', rest: true }] } } },
      discovered,
      summaries: legs,
      needs: { [`tests-${system}`]: { result: 'success' } },
      requiredJobs: [`tests-${system}`],
      skipList: { schema: engine.SKIPS_SCHEMA, skips: [{ file: SKIP, test: 'test_later', systems: [...engine.SYSTEMS], reason: 'needs a real network to run' }] },
    }).errors;
  };
  assert.deepEqual(check([PASS, SKIP]), []);
  const errors = check([PASS, SKIP, EMPTY]);
  assert.ok(errors.includes(`linux: ${EMPTY} ran no tests`), errors.join('; '));
  assert.ok(errors.includes(`windows: ${EMPTY} ran no tests`), errors.join('; '));
});

// The consumers run `python -m unittest discover -s <folder>` from the repository root; each unit runs
// the same way, so code at the root imports, repo-relative files open and a module skipped at import
// counts as a skip.
test('a unittest unit runs as discover -s runs it from the repository root', (t) => {
  const root = fixture(t, {
    'test_root.py': 'import unittest\nfrom app import VALUE\n\nclass RootTests(unittest.TestCase):\n    def test_import(self):\n        self.assertEqual(VALUE, 2)\n\n    def test_read(self):\n        with open("pkg/data/value.txt") as handle:\n            self.assertEqual(handle.read().strip(), "2")\n',
    'test_modskip.py': 'import unittest\nraise unittest.SkipTest("not on this system")\n',
  });
  fs.mkdirSync(path.join(root, 'app'));
  fs.writeFileSync(path.join(root, 'app', '__init__.py'), 'VALUE = 2\n');
  fs.mkdirSync(path.join(root, 'pkg', 'data'));
  fs.writeFileSync(path.join(root, 'pkg', 'data', 'value.txt'), '2\n');
  const units = [unitPath('test_root.py'), unitPath('test_modskip.py')];
  const { exitCode, summary, err } = runUnits(t, root, units);
  assert.equal(exitCode, 0, err);
  assert.deepEqual(summary.missing, []);
  const files = byFile(summary);
  assert.deepEqual([files[units[0]].tests, files[units[0]].passed], [2, 2]);
  assert.deepEqual([files[units[1]].tests, files[units[1]].skipped], [1, 1]);
});

test('a unittest run names every skipped subtest and ignores FORCE_COLOR', (t) => {
  const root = fixture(t, { 'test_subskip.py': 'import unittest\n\nclass SubTests(unittest.TestCase):\n    def test_cases(self):\n        for i in range(2):\n            with self.subTest(i=i):\n                self.skipTest("case not ready")\n' });
  // NO_COLOR or PYTHON_COLORS in the caller's environment would turn colour off and hide a failure.
  const saved = { FORCE_COLOR: process.env.FORCE_COLOR, NO_COLOR: process.env.NO_COLOR, PYTHON_COLORS: process.env.PYTHON_COLORS };
  process.env.FORCE_COLOR = '1';
  delete process.env.NO_COLOR;
  delete process.env.PYTHON_COLORS;
  t.after(() => { for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });
  const unit = unitPath('test_subskip.py');
  const { exitCode, summary, err } = runUnits(t, root, [unit]);
  assert.equal(exitCode, 0, err);
  assert.deepEqual(summary.missing, []);
  const file = byFile(summary)[unit];
  assert.equal(file.skipped, 2);
  assert.deepEqual(file.skipped_tests.map((item) => item.name), ['test_cases', 'test_cases']);
});

test('a unittest run refuses to move the test clock before it makes a run folder', (t) => {
  const root = fixture(t);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-clock-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, pieces: [unittestPiece({ dirs: [DIR] })], clockOffsetDays: 400, stdio: 'ignore', out: sink(), err: sink() });
  assert.throws(() => run.run([PASS]), (error) => error instanceof engine.UsageError && /The unittest runner piece cannot move the test clock/.test(error.message));
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'no run folder was made');
});

test('the unittest reader names the modules a run\'s results name besides the unit\'s own', () => {
  assert.deepEqual(otherModules(MIXED, 'test_skip'), []);
  assert.deepEqual(otherModules(MIXED, 'test_other'), ['module test_skip']);
  // Python before 3.11 names the class, not the test; a package module keeps its dotted name.
  const old = ["test_a (test_x.T) ... ok", "test_s (sub.test_y.S) ... ok", "test_t (sub.Shared.test_t) ... ok", '', 'Ran 3 tests in 0.000s', '', 'OK'].join('\n');
  assert.deepEqual(otherModules(old, 'test_x'), ['module sub', 'module sub.test_y']);
  // unittest's stand-in for the unit's own module skipped at import is the unit's own; another
  // module's is not.
  const skipped = (id) => [`test_m (${id}) ... skipped 'not here'`, '', 'Ran 1 test in 0.000s', '', 'OK (skipped=1)'].join('\n');
  assert.deepEqual(otherModules(skipped('unittest.loader.ModuleSkipped.test_m'), 'test_m'), []);
  assert.deepEqual(otherModules(skipped('unittest.loader.ModuleSkipped'), 'test_m'), [], 'Python before 3.11');
  assert.deepEqual(otherModules(skipped('unittest.loader.ModuleSkipped.test_m'), 'test_other'), ['module unittest.loader']);
  // A one-part id is a module itself: a module fixture's error, or a doctest of a module-level
  // function (its description follows on the next line).
  assert.deepEqual(otherModules('setUpModule (test_m) ... ERROR', 'test_m'), []);
  assert.deepEqual(otherModules('tearDownModule (test_m) ... ERROR', 'test_m'), []);
  assert.deepEqual(otherModules('double (test_m)\nDoctest: test_m.double ... ok', 'test_m'), []);
  assert.deepEqual(otherModules('triple (lib)\nDoctest: lib.triple ... ok', 'test_m'), ['doctest lib.triple']);
  assert.deepEqual(otherModules('setUpModule (test_other) ... ERROR', 'test_m'), ['module test_other']);
  // A doctest in a top-level module's own docstring prints its header with empty brackets.
  assert.deepEqual(otherModules('test_m ()\nDoctest: test_m ... ok', 'test_m'), []);
  assert.deepEqual(otherModules('modlib ()\nDoctest: modlib ... ok', 'test_m'), ['doctest modlib']);
  // A doctest's header splits its name at the last dot, so a dotted module's doctests look like a
  // class's tests (`triple (pkg.lib)`, `lib (pkg)`); the description line after it gives the full name
  // on every Python version, and the doctest is named by it.
  assert.deepEqual(otherModules('triple (pkg.lib)\nDoctest: pkg.lib.triple ... ok', 'test_m'), ['doctest pkg.lib.triple']);
  assert.deepEqual(otherModules('lib (pkg)\nDoctest: pkg.lib ... ok', 'test_m'), ['doctest pkg.lib']);
  assert.deepEqual(otherModules('method (pkg.lib.Klass)\nDoctest: pkg.lib.Klass.method ... FAIL', 'test_m'), ['doctest pkg.lib.Klass.method']);
  assert.deepEqual(otherModules("triple (pkg.lib)\nDoctest: pkg.lib.triple ... skipped 'later'", 'test_m'), ['doctest pkg.lib.triple']);
  // The unit's own doctests, a class method's and a nested class method's included, stay its own.
  assert.deepEqual(otherModules('method (test_m.K)\nDoctest: test_m.K.method ... ok', 'test_m'), []);
  assert.deepEqual(otherModules('x (test_m.Outer.Inner)\nDoctest: test_m.Outer.Inner.x ... ok', 'test_m'), []);
  // A description line that does not repeat the header's name is a test's own docstring, not a
  // doctest's: the header is read as a test of a class (Python before 3.11).
  assert.deepEqual(otherModules('test_a (pkg.mod.C)\nDoctest: elsewhere.thing ... ok', 'test_m'), ['module pkg.mod']);
  assert.deepEqual(otherModules('test_a (test_m.C)\nDoctest: other.C.test_a ... ok', 'test_m'), []);
  assert.deepEqual(otherModules('test_a (pkg.mod.C)\nDoctest: pkg.mod.C.test_a, said its docstring ... ok', 'test_m'), ['module pkg.mod']);
  // The unit's own names are its module and the names below it, never a module whose name only starts
  // with the unit's (test_mx is not below test_m).
  assert.deepEqual(otherModules('triple (test_mx)\nDoctest: test_mx.triple ... ok', 'test_m'), ['doctest test_mx.triple']);
  assert.deepEqual(otherModules('test_mx ()\nDoctest: test_mx ... ok', 'test_m'), ['doctest test_mx']);
});

// Doctest headers the result pattern cannot read: a name that is not a plain identifier (a __test__
// key with a space or a dot, a non-ASCII function name), and the one stand-in DocTestSuite gives
// under -OO (PYTHONOPTIMIZE=2), whose header and description both say `Skipping tests from <module>`.
// Each is read from its header and the line after it, as Python 3.14 prints them.
test('the unittest reader names doctests whose header is not a plain identifier, and doctests skipped under -OO', () => {
  const pair = (header, name, result = 'ok') => `${header}\nDoctest: ${name} ... ${result}`;
  assert.deepEqual(otherModules(pair('with space (spacemod.__test__)', 'spacemod.__test__.with space'), 'test_m'), ['doctest spacemod.__test__.with space']);
  assert.deepEqual(otherModules(pair('ted key (spacemod.__test__.dot)', 'spacemod.__test__.dot.ted key'), 'test_m'), ['doctest spacemod.__test__.dot.ted key']);
  assert.deepEqual(otherModules(pair('caf\u00e9 (spacemod)', 'spacemod.caf\u00e9'), 'test_m'), ['doctest spacemod.caf\u00e9']);
  assert.deepEqual(otherModules(pair('\u00e9t\u00e9 ()', '\u00e9t\u00e9'), 'test_m'), ['doctest \u00e9t\u00e9']);
  // A name holding ` ... ` is read whole: the header decides where the name ends. Its dots split it
  // like any other dot (key `a.b ... c` prints ` c (spacemod.__test__.a.b ..)`).
  assert.deepEqual(otherModules(pair('z (spacemod.__test__.x ... y)', 'spacemod.__test__.x ... y.z'), 'test_m'), ['doctest spacemod.__test__.x ... y.z']);
  assert.deepEqual(otherModules(pair(' c (spacemod.__test__.a.b ..)', 'spacemod.__test__.a.b ... c'), 'test_m'), ['doctest spacemod.__test__.a.b ... c']);
  assert.deepEqual(otherModules(pair('with space (spacemod.__test__)', 'spacemod.__test__.with space', "skipped 'all examples were skipped'"), 'test_m'), ['doctest spacemod.__test__.with space']);
  // The unit's own, by the same rule as a plain name; test_mx is still not test_m's.
  assert.deepEqual(otherModules(pair('odd key (test_m.__test__)', 'test_m.__test__.odd key'), 'test_m'), []);
  assert.deepEqual(otherModules(pair('caf\u00e9 (test_m)', 'test_m.caf\u00e9'), 'test_m'), []);
  assert.deepEqual(otherModules(pair('odd key (test_mx.__test__)', 'test_mx.__test__.odd key'), 'test_m'), ['doctest test_mx.__test__.odd key']);
  // A description that does not give back its header names no module: the doctest is named by its
  // description, as a DocFileSuite file is, and refused (PR 2004 G2 L1).
  assert.deepEqual(otherModules(pair('with space (spacemod.__test__)', 'spacemod.__test__.other'), 'test_m'), ['doc file spacemod.__test__.other']);
  // Under -OO a module's doctests are one skipped stand-in named after the module.
  const optimised = (module) => `Skipping tests from ${module}\nSkipping tests from ${module} ... skipped 'DocTestSuite will not work with -O2 and above'`;
  assert.deepEqual(otherModules(optimised('docpkg'), 'test_m'), ['doctest docpkg']);
  assert.deepEqual(otherModules(optimised('pkg.lib'), 'test_m'), ['doctest pkg.lib']);
  assert.deepEqual(otherModules(optimised('test_mx'), 'test_m'), ['doctest test_mx']);
  assert.deepEqual(otherModules(optimised('test_m'), 'test_m'), []);
  // A class test whose docstring reads like that header is the class's test.
  assert.deepEqual(otherModules("test_a (test_m.C.test_a)\nSkipping tests from docpkg ... skipped 'later'", 'test_m'), []);
  assert.deepEqual(otherModules('Skipping tests from docpkg\nSkipping tests from elsewhere ... ok', 'test_m'), ['unread result header Skipping tests from elsewhere']);

  // The reader names each skipped one by its own header, not by the test before it.
  const tail = (ran, status) => ['', '', '-'.repeat(70), ran, '', status, ''].join('\n');
  const allSkipped = [
    'test_a (test_m.T.test_a) ... ok',
    pair('odd key (test_m.__test__)', 'test_m.__test__.odd key', "skipped 'all examples were skipped'"),
    pair('caf\u00e9 (test_m)', 'test_m.caf\u00e9', "skipped 'all examples were skipped'"),
  ].join('\n') + tail('Ran 3 tests in 0.002s', 'OK (skipped=2)');
  assert.deepEqual(readUnittestOutput(allSkipped).skippedTests, [{ name: 'odd key', kind: 'skip', suite: ['__test__'] }, { name: 'caf\u00e9', kind: 'skip', suite: ['test_m'] }]);
  const skippedModule = ['test_a (test_m.T.test_a) ... ok', optimised('test_m')].join('\n') + tail('Ran 2 tests in 0.000s', 'OK (skipped=1)');
  assert.deepEqual(readUnittestOutput(skippedModule), { tests: 2, passed: 1, failed: 0, skipped: 1, skippedTests: [{ name: 'Skipping tests from test_m', kind: 'skip', suite: [] }] });
});

// The reader's guards on doctest-shaped lines unittest and doctest never print: each would otherwise
// name a doctest (PR 2004 G2 L3). The `Doctest: ` prefix of the description, the `Skipping tests
// from ` prefix of the -OO stand-in, and the ` ... ` after its repeated header.
// Each such result is still a result in no known shape, so it is named as that (PR 2016 G2 L4).
test('the unittest reader names no doctest from lines that only look like one', () => {
  assert.deepEqual(otherModules('x y (a)\nABCDEFGHIa.x y ... ok', 'test_m'), ['unread result header ABCDEFGHIa.x y']);
  assert.deepEqual(otherModules('custom check\ncustom check ... ok', 'test_m'), ['unread result header custom check']);
  assert.deepEqual(otherModules('Skipping tests from docpkg\nSkipping tests from docpkgx ... ok', 'test_m'), ['unread result header Skipping tests from docpkgx']);
  // The controls: the same lines as unittest prints them are read.
  assert.deepEqual(otherModules('x y (a)\nDoctest: a.x y ... ok', 'test_m'), ['doctest a.x y']);
  assert.deepEqual(otherModules("Skipping tests from docpkg\nSkipping tests from docpkg ... skipped 'later'", 'test_m'), ['doctest docpkg']);
});

// Python identifiers need not be ASCII (PEP 3131): a TestCase imported from a module named `modé`
// is another module's, and a class or method named `Tä` or `test_é` in the unit is its own (PR 2004
// G2 L2). Headers as Python 3.14 prints them.
test('the unittest reader reads module, class and test names that are not ASCII', () => {
  assert.deepEqual(otherModules('test_shared (mod\u00e9.Shared.test_shared) ... ok', 'test_na'), ['module mod\u00e9']);
  assert.deepEqual(otherModules('test_shared (pkg.Sh\u00e4red) ... ok', 'test_na'), ['module pkg']);
  assert.deepEqual(otherModules('test_\u00e9 (test_na.T\u00e4.test_\u00e9) ... ok', 'test_na'), []);
  assert.deepEqual(otherModules('\u00e9t\u00e9 (mod\u00e9)\nDoctest: mod\u00e9.\u00e9t\u00e9 ... ok', 'test_na'), ['doctest mod\u00e9.\u00e9t\u00e9']);
  const skipped = ["test_\u00e9 (test_na.T\u00e4.test_\u00e9) ... skipped 'later'", "test_a (test_na.T\u00e4.test_a) ... skipped 'later too'", '', 'Ran 2 tests in 0.000s', '', 'OK (skipped=2)'].join('\n');
  assert.deepEqual(readUnittestOutput(skipped).skippedTests, [{ name: 'test_\u00e9', kind: 'skip', suite: ['T\u00e4'] }, { name: 'test_a', kind: 'skip', suite: ['T\u00e4'] }]);
});

// A FunctionTestCase's header is its class and the function's name; a DocFileSuite file's is the
// file's path, with `Doctest: <base name>` after it. Neither names a module, so the unit's own and
// another module's cannot be told apart, and every one is named (PR 2004 G2 L1).
test('the unittest reader names tests whose results name no module', () => {
  assert.deepEqual(otherModules('unittest.case.FunctionTestCase (check) ... ok', 'test_m'), ['function test check']);
  assert.deepEqual(otherModules('unittest.case.FunctionTestCase (own_check)\nmy doc ... ok', 'test_m'), ['function test own_check']);
  assert.deepEqual(otherModules('/repo/pkg/tests/shared.txt\nDoctest: shared.txt ... ok', 'test_m'), ['doc file shared.txt']);
  assert.deepEqual(otherModules('C:\\repo\\pkg\\tests\\shared notes.txt\nDoctest: shared notes.txt ... FAIL', 'test_m'), ['doc file shared notes.txt']);
  // The failure report repeats a header without ` ... `: it names nothing again.
  const failed = ['triple (test_m)', 'Doctest: test_m.triple ... FAIL', '', '='.repeat(70), 'FAIL: triple (test_m)', 'Doctest: test_m.triple', '-'.repeat(70)].join('\n');
  assert.deepEqual(otherModules(failed, 'test_m'), []);
});

// PR 2016 G2 L4: a FunctionTestCase subclass's header is its class's dotted name and the function's
// name (`helpers.MyCase (check)`), so its module is read from the class; and a result whose header is
// in no shape the reader knows (a TestCase with its own __str__) names no module, so it is named,
// never counted unseen. Headers as Python 3.14 prints them.
test('the unittest reader reads FunctionTestCase subclass headers and names result headers in no known shape', () => {
  assert.deepEqual(otherModules('helpers.MyCase (check) ... ok', 'test_m'), ['function test helpers.MyCase (check)']);
  assert.deepEqual(otherModules('pkg.helpers.MyCase (check)\nmy doc ... ok', 'test_m'), ['function test pkg.helpers.MyCase (check)']);
  assert.deepEqual(otherModules('test_mx.MyCase (check) ... ok', 'test_m'), ['function test test_mx.MyCase (check)']);
  assert.deepEqual(otherModules('test_m.MyCase (check) ... ok', 'test_m'), []);
  assert.deepEqual(otherModules('test_m.Outer.MyCase (check)\nmy doc ... FAIL', 'test_m'), []);
  // Unknown shapes, with a result on the header line or after a docstring line.
  assert.deepEqual(otherModules('shared check ... ok', 'test_m'), ['unread result header shared check']);
  assert.deepEqual(otherModules("shared check ... skipped 'later'", 'test_m'), ['unread result header shared check']);
  assert.deepEqual(otherModules('custom header\nits docstring ... ERROR', 'test_m'), ['unread result header its docstring']);
  for (const result of ['expected failure', 'unexpected success', 'FAIL', 'ERROR', 'skipped "later"']) {
    assert.deepEqual(otherModules(`odd ... ${result}`, 'test_m'), ['unread result header odd'], result);
  }
  // Controls: every shape unittest and doctest print is read, a docstring line after a known header is
  // its description, output a test writes after its header ends with the result on a line of its own,
  // and the failure report after the first separator line is not a result.
  const read = [
    'test_a (test_m.T.test_a) ... ok',
    'test_b (test_m.T.test_b)',
    'my doc ... ok',
    'test_c (test_m.T.test_c) ... printed by the test',
    'ok',
    'test_d (test_m.T.test_d) ... ',
    '  test_d (test_m.T.test_d) [case] (i=1) ... FAIL',
    'test_e (test_m.T)',
    'old doc ... skipped \'later\'',
    'setUpModule (test_m) ... ERROR',
    'triple (test_m)',
    'Doctest: test_m.triple ... ok',
    'test_m ()',
    'Doctest: test_m ... ok',
    'odd key (test_m.__test__)',
    'Doctest: test_m.__test__.odd key ... ok',
    'Skipping tests from test_m',
    "Skipping tests from test_m ... skipped 'DocTestSuite will not work with -O2 and above'",
    '/repo/pkg/tests/own.txt',
    'Doctest: own.txt ... ok',
    'unittest.case.FunctionTestCase (check)',
    'its doc ... ok',
    '',
    '='.repeat(70),
    'FAIL: test_d (test_m.T.test_d) [case] (i=1)',
    '-'.repeat(70),
    'AssertionError: shared check ... ok',
    'shared check ... ok',
  ].join('\n');
  assert.deepEqual(otherModules(read, 'test_m'), ['doc file own.txt', 'function test check']);
  // The reader's own guard: a header-only line with a result after it is not a description when the
  // header line already held a result.
  assert.deepEqual(otherModules('test_a (test_m.T.test_a) ... ok\nshared check ... ok', 'test_m'), ['unread result header shared check']);
  // PR 2063 G2 L2: a header in no known shape whose result lands on a later line, after output the
  // test wrote, is named too: any ` ... ` line whose text before it is in no known shape.
  assert.deepEqual(otherModules('weird loud check ... WARNING: loud\nok', 'test_m'), ['unread result header weird loud check']);
  assert.deepEqual(otherModules('weird loud check ... \nok', 'test_m'), ['unread result header weird loud check']);
  assert.deepEqual(otherModules('custom header\nits docstring ... WARNING: loud\nok', 'test_m'), ['unread result header its docstring']);
});

// PR 2063 G2d L3: an unread result header is either a TestCase's own __str__ or a ` ... ` line a test
// wrote to stderr; the message names both only when the run has one.
const UNREAD_CAUSES = ' An unread result header is a line holding ` ... ` in no shape the reader knows: the header of a TestCase with its own __str__, or a line a test wrote to stderr (a log message such as `Parsing ... done`). Keep unittest\'s own __str__, and keep ` ... ` out of what tests write to stderr, for example by capturing their logs with assertLogs.';
const otherModuleMessage = (unit, others, module) => `${unit}: its run also ran tests outside module ${module}, or tests that name no module (${others}), so it has no result. Tests of another module would be counted again in every unit that reaches them: a package load_tests that ignores its pattern argument, a TestCase class imported from another module, or a load_tests that adds another module's doctests. A FunctionTestCase whose class is not this module's, a DocFileSuite file, or an unread result header names no module, so its owner is unknown. Make load_tests use its pattern and add only this module's doctests, import no TestCase class, and write FunctionTestCase and DocFileSuite tests as this module's TestCase methods or doctests.${others.includes('unread result header ') ? UNREAD_CAUSES : ''}\n`;

// Real Python: two units adding one DocFileSuite file, FunctionTestCases of another module's and the
// unit's own function, and a TestCase imported from a module named `modé` give no result; a unit
// whose own class and test names are not ASCII keeps its result (PR 2004 G2 L1 and L2).
test('a unittest unit refuses tests that name no module and a non-ASCII module\'s tests, and keeps its own non-ASCII names', (t) => {
  const loadTests = (imports, adds) => `import doctest\nimport unittest\n${imports}\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef own_check():\n    pass\n\n\ndef load_tests(loader, tests, pattern):\n${adds}\n    return tests\n`;
  const root = fixture(t, {
    'shared.txt': '>>> 1 + 1\n2\n',
    'helpers.py': 'def check():\n    pass\n',
    'test_df1.py': loadTests('', "    tests.addTests(doctest.DocFileSuite('shared.txt'))"),
    'test_df2.py': loadTests('', "    tests.addTests(doctest.DocFileSuite('shared.txt'))"),
    'test_fn.py': loadTests('import helpers', '    tests.addTest(unittest.FunctionTestCase(helpers.check))'),
    'test_fnown.py': loadTests('', '    tests.addTest(unittest.FunctionTestCase(own_check))'),
    'mod\u00e9.py': 'import unittest\n\n\nclass Shared(unittest.TestCase):\n    def test_shared(self):\n        pass\n',
    'test_na.py': 'import unittest\nfrom mod\u00e9 import Shared\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n',
    'test_nown.py': 'import unittest\n\n\nclass T\u00e4(unittest.TestCase):\n    def test_\u00e9(self):\n        pass\n\n    @unittest.skip("later")\n    def test_sk\u00ed(self):\n        pass\n',
  });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-nomodule-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const runOne = (name) => {
    const results = path.join(work, `${name}.jsonl`);
    const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), unitPath(name)], { cwd: root, encoding: 'utf8' });
    const records = fs.existsSync(results) ? fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    return { run, records };
  };
  for (const [name, others] of [['test_df1.py', 'doc file shared.txt'], ['test_df2.py', 'doc file shared.txt'], ['test_fn.py', 'function test check'], ['test_fnown.py', 'function test own_check'], ['test_na.py', 'module mod\u00e9']]) {
    const { run, records } = runOne(name);
    assert.equal(run.status, 1, `${name}: ${run.stderr}`);
    assert.ok(run.stderr.includes(otherModuleMessage(unitPath(name), others, path.posix.basename(name, '.py'))), run.stderr);
    assert.deepEqual(records, [], `${name} has no result`);
  }
  const own = runOne('test_nown.py');
  assert.equal(own.run.status, 0, own.run.stderr);
  assert.deepEqual(own.records.map((line) => line.skipped_test || line.counts), [
    { file: unitPath('test_nown.py'), name: 'test_sk\u00ed', kind: 'skip', suite: ['T\u00e4'] },
    { tests: 2, passed: 1, failed: 0, skipped: 1, todo: 0, cancelled: 0 },
  ]);
});

// Real Python (PR 2016 G2 L4): a unit that adds another module's FunctionTestCase subclass, or runs a
// TestCase with its own __str__, gets no result, naming what it could not place.
test('a unittest unit refuses another module\'s FunctionTestCase subclass and a result header in no known shape', (t) => {
  const root = fixture(t, {
    'helpers.py': 'import unittest\n\n\nclass MyCase(unittest.FunctionTestCase):\n    pass\n\n\ndef check():\n    pass\n',
    'shared.py': 'import unittest\n\n\nclass Shared(unittest.TestCase):\n    def __str__(self):\n        return "shared check"\n\n    def test_shared(self):\n        pass\n',
    'test_fsub.py': 'import unittest\nimport helpers\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTest(helpers.MyCase(helpers.check))\n    return tests\n',
    'test_str.py': 'import unittest\nfrom shared import Shared\n',
    // PR 2063 G2 L2: the test writes to stderr after its header, so its result lands on a later line.
    'loud.py': 'import sys\nimport unittest\n\n\nclass Loud(unittest.TestCase):\n    def __str__(self):\n        return "weird loud check"\n\n    def test_loud(self):\n        sys.stderr.write("WARNING: loud\\n")\n',
    'test_loud.py': 'import unittest\nfrom loud import Loud\n',
    // PR 2063 G2d L3: an ordinary test of the unit's own module logs two ` ... ` lines to stderr; the
    // second reads as a header in no known shape, so the unit is refused, and the message names a
    // test's stderr line as a cause, not only a TestCase's own __str__.
    'test_logs.py': 'import logging\nimport unittest\n\n\nclass T(unittest.TestCase):\n    def test_fetch(self):\n        logging.warning("Fetching ... ")\n        logging.warning("Parsing ... done")\n',
  });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-unread-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  for (const [name, others] of [['test_fsub.py', 'function test helpers.MyCase (check)'], ['test_str.py', 'unread result header shared check'], ['test_loud.py', 'unread result header weird loud check'], ['test_logs.py', 'unread result header WARNING:root:Parsing']]) {
    const results = path.join(work, `${name}.jsonl`);
    const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), unitPath(name)], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 1, `${name}: ${run.stderr}`);
    assert.ok(run.stderr.includes(otherModuleMessage(unitPath(name), others, path.posix.basename(name, '.py'))), run.stderr);
    assert.equal(fs.existsSync(results) ? fs.readFileSync(results, 'utf8') : '', '', `${name} has no result`);
  }
});

// A package's load_tests that ignores its pattern adds its tests to every unit's run; each unit would
// count them again. The runner gives such a unit no result, naming the module and the fix.
test('a unittest unit whose run also holds another module\'s tests has no result', (t) => {
  const T = (name, body) => `import unittest\n\nclass ${name}(unittest.TestCase):\n${body}`;
  const root = fixture(t, {
    'test_a.py': T('A', '    def test_a(self):\n        pass\n'),
    'test_b.py': T('B', '    def test_b(self):\n        pass\n'),
    'sub/__init__.py': 'import unittest\n\nclass Shared(unittest.TestCase):\n    def test_shared(self):\n        pass\n\ndef load_tests(loader, tests, pattern):\n    return loader.loadTestsFromTestCase(Shared)\n',
  });
  const units = [unitPath('test_a.py'), unitPath('test_b.py')];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-other-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const results = path.join(work, 'results.jsonl');
  const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), ...units], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  for (const unit of units) {
    const module = path.posix.basename(unit, '.py');
    assert.ok(run.stderr.includes(otherModuleMessage(unit, 'module sub', module)), run.stderr);
  }
  assert.equal(fs.existsSync(results) ? fs.readFileSync(results, 'utf8') : '', '', 'no unit has a result');
});

// The unit's own doctests and its module fixtures have one-part ids; they are the unit's own. A
// library's doctests added by load_tests are another module's, in a function or in the module's own
// docstring.
test('a unittest unit keeps its own doctests and module fixture errors, and refuses another module\'s doctests', (t) => {
  const root = fixture(t, {
    'lib.py': 'def triple(x):\n    """\n    >>> triple(1)\n    3\n    """\n    return x * 3\n',
    'modlib.py': '"""\n>>> 1 + 1\n2\n"""\n',
    'test_modlib.py': 'import doctest\nimport unittest\n\nimport modlib\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTests(doctest.DocTestSuite(modlib))\n    return tests\n',
    'test_own.py': '"""\n>>> 2 + 2\n4\n"""\nimport doctest\nimport unittest\n\n\ndef double(x):\n    """\n    >>> double(2)\n    4\n    """\n    return x * 2\n\n\nclass Outer:\n    class Inner:\n        def x(self):\n            """\n            >>> Outer.Inner().x()\n            1\n            """\n            return 1\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTests(doctest.DocTestSuite())\n    return tests\n',
    'test_setup.py': 'import unittest\n\n\ndef setUpModule():\n    raise RuntimeError("module fixture failed")\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n',
    'test_lib.py': 'import doctest\nimport unittest\n\nimport lib\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTests(doctest.DocTestSuite(lib))\n    return tests\n',
  });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-oneparts-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const runOne = (name) => {
    const results = path.join(work, `${name}.jsonl`);
    const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), unitPath(name)], { cwd: root, encoding: 'utf8' });
    const records = fs.existsSync(results) ? fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    return { run, record: records.find((line) => line.file === unitPath(name)) };
  };
  const own = runOne('test_own.py');
  assert.equal(own.run.status, 0, own.run.stderr);
  assert.equal(own.record.counts.tests, 4, 'the test, the function doctest, the nested class method doctest and the module docstring doctest');
  assert.equal(own.record.counts.failed, 0);
  const setup = runOne('test_setup.py');
  assert.equal(setup.run.status, 1, setup.run.stderr);
  assert.doesNotMatch(setup.run.stderr, /also ran tests outside/);
  assert.ok(setup.record && setup.record.counts.failed >= 1, `the fixture error is counted as a failure: ${setup.run.stderr}`);
  const library = runOne('test_lib.py');
  assert.equal(library.run.status, 1, library.run.stderr);
  assert.ok(library.run.stderr.includes(otherModuleMessage(unitPath('test_lib.py'), 'doctest lib.triple', 'test_lib')), library.run.stderr);
  assert.equal(library.record, undefined, 'no result');
  const moduleDoc = runOne('test_modlib.py');
  assert.equal(moduleDoc.run.status, 1, moduleDoc.run.stderr);
  assert.ok(moduleDoc.run.stderr.includes(otherModuleMessage(unitPath('test_modlib.py'), 'doctest modlib', 'test_modlib')), moduleDoc.run.stderr);
  assert.equal(moduleDoc.record, undefined, 'no result');
});

// A package module's doctests print headers split at the last dot (`triple (dotpkg.lib)`,
// `lib (dotpkg)`), the same shape as a class's tests; the runner names each by its full dotted name.
test('a unittest unit that runs a package module\'s doctests names each by its full dotted name', (t) => {
  const root = fixture(t, {
    'dotpkg/__init__.py': '',
    'dotpkg/lib.py': '"""\n>>> 1 + 1\n2\n"""\n\n\ndef triple(x):\n    """\n    >>> triple(1)\n    3\n    """\n    return x * 3\n\n\nclass Klass:\n    def method(self):\n        """\n        >>> Klass().method()\n        5\n        """\n        return 5\n',
    'test_dot.py': 'import doctest\nimport unittest\n\nimport dotpkg.lib\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTests(doctest.DocTestSuite(dotpkg.lib))\n    return tests\n',
  });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-dotted-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const results = path.join(work, 'results.jsonl');
  const unit = unitPath('test_dot.py');
  const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), unit], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.ok(run.stderr.includes(otherModuleMessage(unit, 'doctest dotpkg.lib, doctest dotpkg.lib.Klass.method, doctest dotpkg.lib.triple', 'test_dot')), run.stderr);
  assert.equal(fs.existsSync(results) ? fs.readFileSync(results, 'utf8') : '', '', 'no result');
});

// Another module's doctests named by a __test__ key with a space or a dot, or by a non-ASCII
// function, and a module's doctests skipped as one stand-in under -OO (PYTHONOPTIMIZE=2, which the
// runner passes through), would otherwise be counted in every unit that adds them. The unit's own
// doctests skipped under -OO stay its own, named by their stand-in.
test('a unittest unit refuses another module\'s doctests with unplain names or skipped under -OO, and keeps its own', (t) => {
  const unit = (module) => `import doctest\nimport unittest\n${module ? `\nimport ${module}\n` : ''}\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n\n\ndef load_tests(loader, tests, pattern):\n    tests.addTests(doctest.DocTestSuite(${module}))\n    return tests\n`;
  const root = fixture(t, {
    'spacemod.py': '__test__ = {"with space": ">>> 1\\n1\\n", "dot.ted key": ">>> 2\\n2\\n"}\n\n\ndef caf\u00e9():\n    """\n    >>> caf\u00e9()\n    1\n    """\n    return 1\n',
    'docpkg.py': '"""\n>>> 1 + 1\n2\n"""\n',
    'test_space.py': unit('spacemod'),
    'test_oo.py': unit('docpkg'),
    'test_ownoo.py': `"""\n>>> 2 + 2\n4\n"""\n${unit('')}`,
  });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-unplain-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const runOne = (name, env = process.env) => {
    const results = path.join(work, `${name}.jsonl`);
    const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--python', defaultPython(), unitPath(name)], { cwd: root, encoding: 'utf8', env });
    const records = fs.existsSync(results) ? fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
    return { run, records };
  };
  const optimised = { ...process.env, PYTHONOPTIMIZE: '2' };
  const space = runOne('test_space.py');
  assert.equal(space.run.status, 1, space.run.stderr);
  assert.ok(space.run.stderr.includes(otherModuleMessage(unitPath('test_space.py'), 'doctest spacemod.__test__.dot.ted key, doctest spacemod.__test__.with space, doctest spacemod.caf\u00e9', 'test_space')), space.run.stderr);
  assert.deepEqual(space.records, [], 'no result');
  const other = runOne('test_oo.py', optimised);
  assert.equal(other.run.status, 1, other.run.stderr);
  assert.ok(other.run.stderr.includes(otherModuleMessage(unitPath('test_oo.py'), 'doctest docpkg', 'test_oo')), other.run.stderr);
  assert.deepEqual(other.records, [], 'no result');
  const own = runOne('test_ownoo.py', optimised);
  assert.equal(own.run.status, 0, own.run.stderr);
  assert.deepEqual(own.records.map((line) => line.skipped_test || line.counts), [
    { file: unitPath('test_ownoo.py'), name: 'Skipping tests from test_ownoo', kind: 'skip', suite: [] },
    { tests: 2, passed: 1, failed: 0, skipped: 1, todo: 0, cancelled: 0 },
  ]);
});

// Units of two pieces in one named-file run: one run folder, each piece's runner on its own units,
// one summary listing both.
test('a named-file run over a node --test unit and a unittest unit passes into one summary', (t) => {
  const root = fixture(t, { 'test_py.py': SOURCES['test_pass.py'], 'helper.py': SOURCES['helper.py'] });
  fs.mkdirSync(path.join(root, 'repo', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'repo', 'tests', 'mixed.test.cjs'), "require('node:test')('runs under node --test', () => {});\n");
  writeTestConfig(root);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-mixed-named-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  // The inner node --test is a fresh run, not a file of this one.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (context !== undefined) process.env.NODE_TEST_CONTEXT = context; });
  const pieces = [nodeTest, unittestPiece({ dirs: [DIR] })];
  const units = ['repo/tests/mixed.test.cjs', unitPath('test_py.py')];
  const summaryFile = path.join(work, 'summary.json');
  const err = sink();
  assert.equal(runTests.main([...units, '--temp-root', path.join(work, 'runs'), '--summary', summaryFile], { root, out: sink(), err, pieces }), 0, err.text());
  const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  assert.deepEqual(summary.files.map((item) => [item.file, item.tests, item.passed]), [[units[0], 1, 1], [units[1], 2, 2]]);
  assert.deepEqual(summary.missing, []);
  assert.equal(summary.node, process.version);
  assert.equal(summary.python, pieces[1].python);
  assert.deepEqual(fs.readdirSync(path.join(work, 'runs')), [], 'the one run folder is removed');
});
