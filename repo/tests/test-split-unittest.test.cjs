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
const engine =require('../scripts/test-split/engine.cjs');
const { RUNNER, defaultPython, dirsErrors, readUnittestOutput, unittestPiece } = require('../scripts/test-split/pieces/unittest.cjs');
const hostile = require('./support/hostile-inputs.cjs');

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
  for (const [name, text] of Object.entries(sources)) fs.writeFileSync(path.join(dir, name), text);
  return root;
}

function runUnits(t, root, files, { concurrency = 3 } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-runs-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const piece = unittestPiece({ dirs: [DIR] });
  const err = sink();
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, piece, stdio: 'ignore', out: sink(), err });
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
  assert.throws(() => piece.clockEnv({}, 400), /cannot move the test clock/);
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
  const previous = process.env.FORCE_COLOR;
  process.env.FORCE_COLOR = '1';
  t.after(() => { if (previous === undefined) delete process.env.FORCE_COLOR; else process.env.FORCE_COLOR = previous; });
  const unit = unitPath('test_subskip.py');
  const { exitCode, summary, err } = runUnits(t, root, [unit]);
  assert.equal(exitCode, 0, err);
  assert.deepEqual(summary.missing, []);
  const file = byFile(summary)[unit];
  assert.equal(file.skipped, 2);
  assert.deepEqual(file.skipped_tests.map((item) => item.name), ['test_cases', 'test_cases']);
});

test('a unittest run refuses to move the test clock', (t) => {
  const root = fixture(t);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-clock-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, piece: unittestPiece({ dirs: [DIR] }), clockOffsetDays: 400, stdio: 'ignore', out: sink(), err: sink() });
  assert.throws(() => run.run([PASS]), /cannot move the test clock/);
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'the run folder is removed');
});
