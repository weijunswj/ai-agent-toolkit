'use strict';

// Loaded into a setup run before setup itself (runSetup's reinstallDeadlineMs). Setup reads its one limit
// afresh for each plugin command, so a test's short limit for the update would also cover the reinstall
// behind it, which a busy computer cannot always finish in that time. The reinstall starts with the
// uninstall, so from there on the limit is the one named here.
const childProcess = require('node:child_process');

const { spawnSync } = childProcess;
childProcess.spawnSync = (command, args, options) => {
  if (Array.isArray(args) && args.some(arg => String(arg).includes('uninstall'))) { // inside one argument behind a .cmd file
    process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = process.env.TOOLKIT_TEST_REINSTALL_DEADLINE_MS;
  }
  return spawnSync(command, args, options);
};
