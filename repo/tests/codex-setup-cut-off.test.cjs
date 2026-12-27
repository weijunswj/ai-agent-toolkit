'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex plugin setup that is cut off after any of its steps is finished by the next plain run: the plugin is
// installed and current, no step is refused because of the record the cut run left, and that record is kept. Here the
// home holds a whole copy; one with a damaged copy, or none, has its own file (codex-setup-cut-off-no-copy.test.cjs). So
// have the move from another Toolkit folder (codex-setup-cut-off-rebind.test.cjs) and half-made and half-deleted copies
// (codex-setup-cut-off-copies.test.cjs).
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario } = require('./support/fake-codex-cli.cjs');
const { REPLACE, testEachCut } = require('./support/codex-cut-off.cjs');

const [MAJOR] = setup.EXPECTED_TOOLKIT_VERSION.split('.');

testEachCut([
  ['a stale copy of the same version', () => bindingScenario({ installed: true, staleCache: true }), REPLACE],
  ['an older version', () => bindingScenario({ installed: true, installedVersion: `${MAJOR}.0.0` }), REPLACE]
]);
