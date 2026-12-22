'use strict';

// Runs a bridge's hook path in this process with one set of test hooks, so a test can change the hub
// state in a window between two of the bridge's steps, as another session start would. The test spawns
// this file with a temporary home in its environment, never the real one.
// Usage: node toolkit-bridge-hooks-driver.cjs <bridge script> <mode> <bridge arguments...>

const fs = require('node:fs');
const path = require('node:path');

const [bridgeScript, mode, ...argv] = process.argv.slice(2);
const stateFile = path.join(argv[argv.indexOf('--hub') + 1], 'state.json');
const edit = (change) => {
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  change(state);
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
};

const MODES = {
  // A newer bridge of the same source records its version after this run's final report.
  'newer-same-source-after-report': {
    afterFinalReport: () => edit((state) => { state.bridge_versions_by_source = { ...state.bridge_versions_by_source, 'claude-plugin': '99.0.0' }; }),
  },
  // The record can be written until it holds an open problem.
  'open-problem-unsaved': {
    beforeHubReplacement: ({ stagePath }) => {
      if (JSON.parse(fs.readFileSync(path.join(stagePath, 'state.json'), 'utf8')).open_action_report) throw new Error('EPERM: the record is in use');
    },
  },
  // The record can never be written.
  'nothing-saved': {
    beforeHubReplacement: () => { throw new Error('EPERM: the record is in use'); },
  },
  // The record can be written until the hub sync failed.
  'failed-sync-unsaved': {
    beforeHubReplacement: ({ stagePath }) => {
      if (JSON.parse(fs.readFileSync(path.join(stagePath, 'state.json'), 'utf8')).last_repo_update_status === 'sync-delegation-failed') throw new Error('EPERM: the record is in use');
    },
  },
  // Another session start's notice took the owed lines just before this run marks them.
  'said-before-mark': {
    beforeUnrecordedMark: () => edit((state) => {
      if (state.setup_rows_unrecorded === 'owed') state.setup_rows_unrecorded = 'said';
      for (const app of Object.keys(state.setup_rows_unrecorded_apps || {})) state.setup_rows_unrecorded_apps[app] = 'said';
    }),
  },
};
if (!MODES[mode]) throw new Error(`unknown mode: ${mode}`);
const result = require(path.resolve(bridgeScript)).run(argv, MODES[mode]);
process.exitCode = result?.status || 0;
