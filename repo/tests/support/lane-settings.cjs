'use strict';

// A controller settings home for programme CLI tests (programme.cjs deps.settingsHome): this computer's
// settings file for `repository`, made in `directory` with live lanes `live` (1 to 9).
// With no settings file the cap is Toolkit's default of 9, so a test of a smaller cap names it here. `registryOptions` places the file elsewhere: the hook
// pack's `lanes.live` fixture writes it under the row's own user home.

const assert = require('node:assert/strict');
const settings = require('../../scripts/toolkit-controller-settings.cjs');

function laneSettingsHome({ repository, directory, live = settings.MAX_LANES, repositoryId = 'lane-settings-test', registryOptions = { testOnly: true, stateDirectory: directory } }) {
  const home = { repositoryId, registryOptions };
  const made = settings.localSettings({ ...home, repository });
  const quiet = { write: () => true };
  assert.equal(settings.main(['set', '--file', made.file, '--live-lanes', String(live), '--owner-said', 'lanes'], { stdout: quiet, stderr: quiet, environment: {} }), 0);
  return home;
}

module.exports = { laneSettingsHome };
