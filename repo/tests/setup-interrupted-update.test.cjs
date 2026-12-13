'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Every host's setup decides from what it reads now: a record an interrupted plugin update left
// behind is recovery evidence, never a lock (host config writes playbook). Each supported host
// supplies its world in support/interrupted-update/<host>.cjs, with stubbed host commands only;
// a host setup supports without one fails here, so a new host adapter is covered by this test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { SUPPORTED_HOSTS } = require('../scripts/setup-toolkit-core.cjs');

const FIXTURES = path.join(__dirname, 'support', 'interrupted-update');

function describeRun(result) {
  return `status=${result.status} signal=${result.signal} error=${result.error ? result.error.message : 'none'}\n${result.stdout}\n${result.stderr}`;
}

test('every supported host has an interrupted plugin update world', () => {
  assert.ok(SUPPORTED_HOSTS.length >= 2);
  for (const host of SUPPORTED_HOSTS) {
    assert.ok(fs.existsSync(path.join(FIXTURES, `${host}.cjs`)), `add repo/tests/support/interrupted-update/${host}.cjs for host ${host}`);
  }
});

for (const host of SUPPORTED_HOSTS) {
  const fixturePath = path.join(FIXTURES, `${host}.cjs`);
  test(`${host}: an interrupted plugin update heals on the next refresh after the host refreshed the plugin itself`, { skip: !fs.existsSync(fixturePath) && 'no world for this host (the test above fails)' }, () => {
    const fixture = require(fixturePath);
    const [major] = fixture.currentVersion.split('.');
    const versions = { from: `${major}.0.0`, to: `${major}.0.1`, hostRefreshed: `${major}.0.2` };
    assert.ok(versions.hostRefreshed.localeCompare(fixture.currentVersion, 'en', { numeric: true }) < 0, 'fixture versions sit below the current version');

    const world = fixture.create();
    world.interruptUpdate({ from: versions.from, to: versions.to });
    world.hostRefreshesPlugin(versions.hostRefreshed);

    const healed = world.refresh();
    assert.equal(healed.status, 0, describeRun(healed));
    assert.equal(world.installedVersion(), fixture.currentVersion);
    assert.equal(world.leftoverRecordKept(), true, 'the leftover record is kept as recovery evidence');

    const again = world.refresh();
    assert.equal(again.status, 0, describeRun(again));
    assert.equal(world.installedVersion(), fixture.currentVersion);
  });
}
