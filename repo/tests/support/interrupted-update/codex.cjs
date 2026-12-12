'use strict';

// Codex world for the interrupted plugin update test: an earlier setup run journals its plugin
// replacement and stops before finishing, then Codex installs a plain copy of a newer Toolkit by
// itself (no Windows hook launchers, no runtime metadata), as it did on a real computer.
const fs = require('node:fs');
const path = require('node:path');
const setup = require('../../../scripts/setup-codex-toolkit-plugin.cjs');
const {
  UNFINISHED_STARTED_AT, readFakeState, runSetupWrite, tmpRoot, writeFakeCodex, writeInstalledCache, writeJson, writeUnfinishedReplacement
} = require('../fake-codex-cli.cjs');

function create() {
  const codexHome = tmpRoot();
  let fakeCodex = '';
  return {
    interruptUpdate({ from, to }) {
      writeInstalledCache(codexHome, { version: from });
      fakeCodex = writeFakeCodex(codexHome, { initialInstalled: true, installedVersion: from });
      writeUnfinishedReplacement(codexHome, { from, to });
    },
    hostRefreshesPlugin(version) {
      fs.rmSync(path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit'), { recursive: true, force: true });
      writeInstalledCache(codexHome, { version, plain: true });
      writeJson(path.join(codexHome, 'state.json'), { ...readFakeState(codexHome), installed: true, installedVersion: version });
    },
    refresh() {
      return runSetupWrite(codexHome, fakeCodex);
    },
    installedVersion() {
      return readFakeState(codexHome).installedVersion;
    },
    leftoverRecordKept() {
      const journal = JSON.parse(fs.readFileSync(setup.setupJournalPath(codexHome), 'utf8'));
      return [journal, journal.previous_entry].some((entry) => entry?.started_at === UNFINISHED_STARTED_AT && entry.resolved_by === 'verified-readback');
    }
  };
}

module.exports = { currentVersion: setup.EXPECTED_TOOLKIT_VERSION, create };
