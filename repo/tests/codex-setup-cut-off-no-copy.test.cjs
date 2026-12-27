'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// As codex-setup-cut-off.test.cjs, for a home whose copy is damaged, or that has none yet: a setup that is cut off after
// any of its steps is finished by the next plain run.
const { bindingScenario } = require('./support/fake-codex-cli.cjs');
const { REPLACE, testEachCut } = require('./support/codex-cut-off.cjs');

testEachCut([
  ['a damaged copy of the same version', () => bindingScenario({ installed: true, brokenHooks: true }), REPLACE],
  ['a first install', () => bindingScenario({ marketplaceRoot: '' }),
    ['record marketplace-add', 'plugin marketplace add', 'record marketplace-added', ...REPLACE.filter((step) => step !== 'plugin remove')]]
]);
