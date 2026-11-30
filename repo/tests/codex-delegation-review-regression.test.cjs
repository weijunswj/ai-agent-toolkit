'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const config = require('../scripts/codex-delegation-config.cjs');
const common = require('../scripts/codex-delegation-common.cjs');

// Every temp folder a test makes is removed after the file's tests, also when they fail.
const tempFolders = [];
test.after(() => { for (const dir of tempFolders) fs.rmSync(dir, { recursive: true, force: true }); });
function tempFolder(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempFolders.push(dir);
  return dir;
}

test('removal preview derives V2 affected keys from owned block when runtime is unknown', () => {
  const root = tempFolder('toolkit-review-regression-');
  const filePath = path.join(root, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `[features.multi_agent_v2]\n${config.expectedV2Block(1, '\n')}`);
  const preview = config.previewCodexDelegationRemoval(filePath, { runtime: config.RUNTIMES.UNKNOWN });
  assert.equal(preview.status, 'removal-preview');
  assert.match(preview.affected_keys.join('\n'), /features\.multi_agent_v2\.max_concurrent_threads_per_session/);
  assert.doesNotMatch(preview.affected_keys.join('\n'), /^agents\./m);
});

test('removal preview derives V2 affected keys from owned block when runtime is disabled', () => {
  const root = tempFolder('toolkit-review-regression-');
  const filePath = path.join(root, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `[features.multi_agent_v2]\n${config.expectedV2Block(1, '\n')}`);
  const preview = config.previewCodexDelegationRemoval(filePath, { runtime: config.RUNTIMES.DISABLED });
  assert.equal(preview.status, 'removal-preview');
  assert.match(preview.affected_keys.join('\n'), /features\.multi_agent_v2\.max_concurrent_threads_per_session/);
  assert.doesNotMatch(preview.affected_keys.join('\n'), /^agents\./m);
});

// The TOML reader caches by input, so each case reads bytes no other case reads.
function freshTomlBytes() {
  return Buffer.from(`# case ${crypto.randomUUID()}\na = 1\n`);
}

// A busy Windows runner took over 10 s to start Python, and the old fixed 10 s for each command
// read the working Python as missing ('unsupported' after three 10 s tries).
// The slow Python is a real one: a virtual environment whose .pth file waits 11 s at every start,
// just past the old 10 s (isolated mode, -I, still runs an environment's own .pth files).
function slowStartingPython() {
  for (const [command, ...args] of [['py', '-3'], ['python3'], ['python']]) {
    const found = spawnSync(command, [...args, '-c', 'import sys, tomllib; print(sys.executable)'], { encoding: 'utf8', windowsHide: true });
    if (found.status !== 0) continue;
    const venv = path.join(tempFolder('toolkit-slow-python-'), 'venv');
    const made = spawnSync(found.stdout.trim(), ['-m', 'venv', '--without-pip', venv], { encoding: 'utf8', windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
    const windows = process.platform === 'win32';
    const sitePackages = windows
      ? path.join(venv, 'Lib', 'site-packages')
      : path.join(venv, 'lib', fs.readdirSync(path.join(venv, 'lib')).find((name) => name.startsWith('python')), 'site-packages');
    // Windows reads an environment's site-packages twice in one start; the wait happens once.
    fs.writeFileSync(path.join(sitePackages, 'toolkit-slow-start.pth'),
      "import sys, time; hasattr(sys, '_toolkit_slow_start') or (setattr(sys, '_toolkit_slow_start', True), time.sleep(11))\n");
    return path.join(venv, windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
  }
  return assert.fail('this case needs Python 3.11 or later (py -3, python3 or python)');
}

test('a Python that needs more than 10 s to start is still the one that reads the config', () => {
  const slowPython = slowStartingPython();
  const saved = process.env.AI_AGENT_TOOLKIT_PYTHON;
  process.env.AI_AGENT_TOOLKIT_PYTHON = slowPython;
  try {
    const parsed = common.parseTomlStructurally(freshTomlBytes());
    assert.equal(parsed.ok, true, parsed.detail);
    assert.equal(parsed.parser, `${slowPython} tomllib`, 'the slow Python read it, not a fallback after a timeout');
  } finally {
    if (saved === undefined) delete process.env.AI_AGENT_TOOLKIT_PYTHON;
    else process.env.AI_AGENT_TOOLKIT_PYTHON = saved;
  }
});

// A stand-in for spawnSync on a clock the case moves: each command takes the time its row says,
// plus any time spent around it (after), such as starting the process.
function timedSpawn(clock, rows) {
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, timeout: options.timeout });
    const row = rows[command];
    clock.now += Math.min(row.takes, options.timeout) + (row.after || 0);
    if (row.takes >= options.timeout) return { error: Object.assign(new Error(`spawnSync ${command} ETIMEDOUT`), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGTERM' };
    if (row.missing) return { error: Object.assign(new Error(`spawnSync ${command} ENOENT`), { code: 'ENOENT' }) };
    return row.ok ? { status: 0, stdout: '{"ok": true}\n', stderr: '' } : { status: 1, stdout: '', stderr: 'broken Python' };
  };
  return { spawn, calls };
}

function lookup(rows) {
  const clock = { now: 1000 };
  const { spawn, calls } = timedSpawn(clock, rows);
  const candidates = Object.keys(rows).map((command) => ({ command, args: [] }));
  const parsed = common.runTomlScript('print()', freshTomlBytes(), { spawn, candidates, now: () => clock.now });
  return { parsed, calls };
}

test('a Python that runs out of time ends the lookup instead of starting another one', () => {
  const { parsed, calls } = lookup({ py: { takes: Infinity }, python3: { takes: 5, ok: true }, python: { takes: 5, ok: true } });
  assert.deepEqual(calls, [{ command: 'py', timeout: common.TOML_PARSE_BUDGET_MS }]);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.kind, 'parser-unavailable');
  assert.match(parsed.detail, /py: did not finish within the 30 s limit/);
});

// A Python that ran out of time started, so the reason names the time limit, not a missing Python.
test('a lookup that runs out of time names the time limit, not a missing Python', () => {
  for (const rows of [
    { py: { takes: Infinity }, python: { takes: 5, ok: true } },
    { broken: { takes: common.TOML_PARSE_BUDGET_MS - 1000, after: 1000 }, python: { takes: 5, ok: true } },
  ]) {
    const { parsed } = lookup(rows);
    assert.equal(parsed.timedOut, true);
    assert.match(parsed.detail, /^Python did not finish reading the Codex config within the 30 s limit; try again/);
    assert.doesNotMatch(parsed.detail, /is required/);
    assert.equal(common.pythonUnavailableReason(parsed, 'to check the edit'), 'Python did not finish within the 30 s limit to check the edit; try again when the computer is less busy');
  }
  const { parsed: none } = lookup({ missing: { takes: 0, missing: true }, broken: { takes: 5 } });
  assert.equal(none.timedOut, false);
  assert.match(none.detail, /^A Python runtime with the standard-library tomllib parser is required/);
  assert.equal(common.pythonUnavailableReason(none, 'to check the edit'), 'Python 3.11 or later is needed to check the edit');
});

test('every command shares one time budget, and a missing command costs none of it', () => {
  const { parsed, calls } = lookup({ missing: { takes: 0, missing: true }, broken: { takes: 25000 }, python: { takes: 4000, ok: true } });
  assert.deepEqual(calls, [
    { command: 'missing', timeout: common.TOML_PARSE_BUDGET_MS },
    { command: 'broken', timeout: common.TOML_PARSE_BUDGET_MS },
    { command: 'python', timeout: common.TOML_PARSE_BUDGET_MS - 25000 },
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.parser, 'python tomllib');
});

test('a used-up budget leaves the remaining commands untried and says so', () => {
  const { parsed, calls } = lookup({ broken: { takes: common.TOML_PARSE_BUDGET_MS - 1000, after: 1000 }, python: { takes: 5, ok: true } });
  assert.deepEqual(calls.map((call) => call.command), ['broken']);
  assert.equal(parsed.kind, 'parser-unavailable');
  assert.match(parsed.detail, /broken: broken Python; python: not tried, the 30 s limit was used up/);
});

test('approved V2 removal executes under unknown and disabled runtime detection', () => {
  for (const runtime of [config.RUNTIMES.UNKNOWN, config.RUNTIMES.DISABLED]) {
    const root = tempFolder('toolkit-review-removal-execute-');
    const filePath = path.join(root, '.codex', 'config.toml');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `[features.multi_agent_v2]\n${config.expectedV2Block(1, '\n')}`);
    const preview = config.previewCodexDelegationRemoval(filePath, { runtime });
    const removed = config.removeCodexDelegation(filePath, {
      runtime,
      approveCapacityResetRisk: true,
      approvedProposal: preview.approval_binding,
      backupGenerationId: preview.backup_generation_id,
    });
    assert.equal(removed.status, 'removed');
    assert.equal(removed.changed, true);
    assert.doesNotMatch(fs.readFileSync(filePath, 'utf8'), /AI-AGENT-TOOLKIT:CODEX-DELEGATION/);
  }
});
