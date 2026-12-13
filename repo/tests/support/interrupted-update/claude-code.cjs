'use strict';

// Claude Code world for the interrupted plugin update test: an earlier setup run backs up the
// settings for its `claude plugin update` and stops before the update lands, then Claude Code
// refreshes the plugin from the marketplace by itself to a newer, not yet current, version.
const fs = require('node:fs');
const path = require('node:path');
const { expectedVersion, readFakeClaudeState, repoRoot, runSetup, tmpRoot, writeFakeClaude, writeJson } = require('../claude-plugin-run.cjs');

const LEFTOVER_BACKUP = 'settings-native-00000000-0000-4000-8000-000000000000.json.original';

function create() {
  const stateDir = tmpRoot();
  // runSetup runs setup with HOME set to the fake CLI's folder, so its backups land here.
  const backupPath = path.join(stateDir, '.ai-agent-toolkit', 'backups', 'claude-settings', LEFTOVER_BACKUP);
  let fakeClaude = '';
  return {
    interruptUpdate({ from }) {
      fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true, installedVersion: from });
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, '{}\n');
    },
    hostRefreshesPlugin(version) {
      writeJson(path.join(stateDir, 'state.json'), { ...readFakeClaudeState(stateDir), installed: true, repoRoot, version });
    },
    refresh() {
      return runSetup('--write', fakeClaude);
    },
    installedVersion() {
      return readFakeClaudeState(stateDir).version;
    },
    leftoverRecordKept() {
      return fs.existsSync(backupPath) && fs.readFileSync(backupPath, 'utf8') === '{}\n';
    }
  };
}

module.exports = { currentVersion: expectedVersion(), create };
