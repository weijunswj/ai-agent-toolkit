'use strict';

// Cuts one Codex plugin setup run off after each of its steps (codex-cut-after.cjs) and hands the home to a second run
// with nothing in its way. The stand-in Codex only (fake-codex-cli.cjs).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EXPECTED_TOOLKIT_VERSION } = require('../../scripts/setup-codex-toolkit-plugin.cjs');
const { describeRun, runSetupWrite } = require('./fake-codex-cli.cjs');

const CUT_EXIT = 70;

function runCutAfter(scenario, count, extraArgs = []) {
  process.env.CODEX_TEST_CUT_AFTER = String(count);
  try { return runSetupWrite(scenario.codexHome, scenario.fakeCodex, { extraArgs, preload: 'codex-cut-after.cjs', timeout: 180000 }); }
  finally { delete process.env.CODEX_TEST_CUT_AFTER; }
}

function stepsOf(scenario) {
  return fs.readFileSync(path.join(scenario.codexHome, 'cut-steps.log'), 'utf8').trim().split('\n');
}

// The add that a cut run had started can outlive it (on Windows it ends with it, on Linux it goes on). The second run
// starts only once it has ended, so the two never write at the same time. A defunct entry (Z) on Linux has ended.
function waitForAddToEnd(scenario) {
  const file = path.join(scenario.codexHome, 'add-started');
  if (!fs.existsSync(file)) return;
  const pid = Number(fs.readFileSync(file, 'utf8'));
  const ended = () => {
    try { process.kill(pid, 0); } catch { return true; }
    try { return /\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return false; }
  };
  const until = Date.now() + 60000;
  while (!ended()) {
    if (Date.now() > until) throw new Error('the add of the cut run never ended');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  for (const name of ['add-started', 'add-done']) fs.rmSync(path.join(scenario.codexHome, name), { force: true });
}

// Cuts the run off after step `count` and returns the record it left.
function cutOff(scenario, count, name, extraArgs) {
  const cut = runCutAfter(scenario, count, extraArgs);
  assert.equal(cut.status, CUT_EXIT, `the run is cut off:\n${describeRun(cut)}`);
  assert.equal(stepsOf(scenario).at(-1), name);
  waitForAddToEnd(scenario);
  return scenario.journal();
}

// The run that followed finished the setup, and the one after it has nothing to do.
function assertFinished(scenario, result) {
  assert.equal(result.status, 0, describeRun(result));
  assert.equal(JSON.parse(result.stdout).version, EXPECTED_TOOLKIT_VERSION);
  assert.equal(scenario.journal().status, 'completed');
  const again = scenario.run();
  assert.equal(again.status, 0, `and the run after it has nothing to do: ${describeRun(again)}`);
}

module.exports = { assertFinished, cutOff, runCutAfter, stepsOf };
