#!/usr/bin/env node
'use strict';

// The full validation gate has one list: the "Run validation" step of the gate job in .github/workflows/validate.yml,
// which CI runs on every pull request and push to main, followed by the "Check the test legs" step of the
// tests-gate job in the Toolkit Tests workflow (.github/workflows/toolkit-tests.yml). `npm run validate:all`
// runs the same commands, in the same order, from those steps, stopping at the first failure. In CI the
// last gate command checks the test and hook-pack jobs that ran before it, and the last tests command
// checks the summaries of the test legs; locally there are neither, so the first is left out and the
// gate runs every test file in place of the second (repo/scripts/run-tests.cjs --all). The per-file
// time budget check also reads those CI summaries, and local times are not CI times, so a local run
// leaves it out and says so.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const { GATE_VERIFY_COMMAND, TESTS_STEP, TESTS_VERIFY_COMMAND, WORKFLOWS, gateCommands } = require('./ci-test-shards.cjs');
const { CI_COMMAND: DURATIONS_COMMAND } = require('./check-test-durations.cjs');
const LOCAL_TESTS = 'node repo/scripts/run-tests.cjs --all';

const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');

// The gate as a local run executes it: validate.yml's gate list without its CI jobs check, then the
// tests-gate job's checks without the budget check and with every test file run in place of the summary check.
function localCommands(gate, tests) {
  return [
    ...gate.filter((command) => command !== GATE_VERIFY_COMMAND),
    ...tests.filter((command) => command !== DURATIONS_COMMAND).map((command) => (command === TESTS_VERIFY_COMMAND ? LOCAL_TESTS : command)),
  ];
}

function main() {
  const gate = gateCommands(read(WORKFLOWS.validate.path));
  const tests = gateCommands(read(WORKFLOWS.tests.path), TESTS_STEP);
  const commands = localCommands(gate, tests);
  if (tests.includes(DURATIONS_COMMAND)) process.stdout.write(`Left out locally: "${DURATIONS_COMMAND}" checks the CI leg summaries; CI runs it.\n`);
  for (const command of commands) {
    process.stdout.write(`\n> ${command}\n`);
    // The commands come from the repository's own workflow files, run in the repository root.
    const result = spawnSync(command, { cwd: ROOT, shell: true, stdio: 'inherit', windowsHide: true });
    if (result.status !== 0) {
      process.stderr.write(`Validation gate stopped: "${command}" failed.\n`);
      return result.status === null ? 1 : result.status;
    }
  }
  process.stdout.write(`\nValidation gate passed: ${commands.length} commands.\n`);
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ DURATIONS_COMMAND, LOCAL_TESTS, gateCommands, localCommands, main });
