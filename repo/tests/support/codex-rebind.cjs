'use strict';

// A Codex home whose Toolkit marketplace is bound to another folder, for the tests of moving it to this one. The stand-in
// Codex only (fake-codex-cli.cjs).
const assert = require('node:assert/strict');

const { EXPECTED_TOOLKIT_VERSION } = require('../../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, tmpRoot, writeOldMarketplace } = require('./fake-codex-cli.cjs');

function rebind() {
  const from = writeOldMarketplace(tmpRoot());
  const scenario = bindingScenario({ installed: true, installedVersion: '2.10.12', marketplaceRoot: from });
  return { from, scenario, approval: ['--rebind-marketplace-from', from] };
}

function assertFinished(scenario, result) {
  assert.equal(result.status, 0, describeRun(result));
  assert.equal(JSON.parse(result.stdout).version, EXPECTED_TOOLKIT_VERSION);
  assert.equal(scenario.journal().status, 'completed');
}

function assertAsksForApproval(scenario, result, from) {
  assert.equal(result.status, 1, describeRun(result));
  assert.match(result.stderr, /already bound to a different source/);
  assert.ok(result.stderr.includes(`--rebind-marketplace-from "${from}"`), 'and says how to approve it');
  assert.ok(['in-progress', 'failed-unverified'].includes(scenario.journal().status), 'a run that only asks leaves the record to the folder it is from');
}

module.exports = { assertAsksForApproval, assertFinished, rebind };
