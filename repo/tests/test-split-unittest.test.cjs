'use strict';

// The Python unittest runner piece (repo/scripts/test-split/pieces/unittest.cjs) end to end: it
// finds test*.py units in the folders it is given, the engine's TestRun runs them with real Python
// through unittest-runner.py, and the summary and the CI check read back counts, times and skips.
// Each test builds its own small repository of unittest files in a temp folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const engine = require('../scripts/test-split/engine.cjs');
const { RUNNER, defaultPython, dirsErrors, unittestPiece } = require('../scripts/test-split/pieces/unittest.cjs');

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
    command: 'py-cmd',
    args: [RUNNER, '--results', 'r.jsonl', '--jobs', '2', PASS, SKIP],
  });
  assert.deepEqual(piece.summaryFields(), { python: 'py-cmd' });
  assert.throws(() => piece.clockEnv({}, 400), /cannot move the test clock/);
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

test('a unittest run refuses to move the test clock', (t) => {
  const root = fixture(t);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unittest-clock-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, piece: unittestPiece({ dirs: [DIR] }), clockOffsetDays: 400, stdio: 'ignore', out: sink(), err: sink() });
  assert.throws(() => run.run([PASS]), /cannot move the test clock/);
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'the run folder is removed');
});
