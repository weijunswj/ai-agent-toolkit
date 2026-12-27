'use strict';
require('./toolkit-test-temp-guard.cjs');

// The design tests' runner: it runs the design generator's Python tests from the repository root with the first
// Python that answers, passes their result on, and says so when there is no Python. The Python here is a stand-in.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'run-design-tests.cjs');
const TESTS = 'skills/frontend-art-direction/tools/design-system-generator/tests';

// Runs the script where each named program answers with its exit codes: [for --version, for the tests].
function run(t, programs, { python } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'design-tests-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'log.json');
  const preload = path.join(dir, 'programs.cjs');
  fs.writeFileSync(preload, `
const child = require('node:child_process'); const calls = [];
child.spawnSync = (command, args) => {
  calls.push([command, ...args]); require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls));
  const codes = ${JSON.stringify(programs)}[command];
  return codes ? { status: codes[args.includes('--version') ? 0 : 1] } : { status: null, error: new Error('not found') };
};`);
  const env = { ...process.env, HOME: dir, USERPROFILE: dir };
  delete env.PYTHON;
  if (python) env.PYTHON = python;
  const result = spawnSync(process.execPath, ['--require', preload, SCRIPT], { cwd: ROOT, env, encoding: 'utf8', windowsHide: true });
  return { code: result.status, said: result.stderr, calls: fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : [] };
}
const TEST_CALL = ['-m', 'unittest', 'discover', '-s', TESTS];

test('it runs the design tests, which are there, with the first Python that answers', (t) => {
  assert.ok(fs.readdirSync(path.join(ROOT, TESTS)).some((name) => /^test.*\.py$/.test(name)), 'the folder holds tests');
  assert.deepEqual(run(t, { python: [0, 0], python3: [0, 0] }).calls, [['python', '--version'], ['python', ...TEST_CALL]]);
  assert.deepEqual(run(t, { python: [9, 0], python3: [0, 0] }).calls.at(-1), ['python3', ...TEST_CALL], 'a python that does not answer is passed over');
  assert.deepEqual(run(t, { py: [0, 0] }).calls.at(-1), ['py', '-3', ...TEST_CALL]);
  assert.deepEqual(run(t, { chosen: [0, 0], python: [0, 0] }, { python: 'chosen' }).calls.at(-1), ['chosen', ...TEST_CALL], 'PYTHON comes first');
});

test('the tests\' own result is the exit code, and one that ended without a code fails', (t) => {
  assert.equal(run(t, { python: [0, 0] }).code, 0);
  assert.equal(run(t, { python: [0, 3] }).code, 3);
  assert.equal(run(t, { python: [0, null] }).code, 1);
});

test('with no Python it fails, says what to do and runs no test', (t) => {
  const { code, said, calls } = run(t, {});
  assert.equal(code, 1);
  assert.match(said, /Could not find a Python executable\. Set PYTHON or install/);
  assert.ok(calls.every((call) => call.includes('--version')));
});
