'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The folder of another marketplace was deleted, so Codex prints no list. A full `setup toolkit` run names that
// marketplace and not its folder, and the command it prints, run as printed, gets the next setup run to its end.
// The other forms: codex-setup-other-marketplace.test.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { describeRun } = require('./support/fake-codex-cli.cjs');
const { FullCodexSetup } = require('./support/full-codex-setup.cjs');

const full = new FullCodexSetup();

test('the folder of another marketplace was deleted: the printed command ends in a finished setup', () => {
  const codex = full.codex({ others: [{ name: 'my-tools', source: path.join(full.home, 'deleted tools') }] });
  const stopped = codex.setup();
  full.assertRefused(stopped, [
    'the folder of another marketplace in its config is missing or holds no marketplace: `my-tools`. No marketplace, plugin or cache changes were made.',
    'put the folder back, or connect the disk it is on, and run setup again.',
  ], ['deleted tools', 'supported manifest']);
  assert.doesNotMatch(stopped.stderr, /withheld/);
  assert.deepEqual(codex.changes(), []);
  codex.runPrinted(/^ {2}(codex plugin marketplace remove .*)$/m.exec(stopped.stderr)[1]);

  const done = codex.setup();
  assert.ok([0, 24].includes(done.status), describeRun(done));
  assert.doesNotMatch(done.stderr, /FAIL|Reason:/);
  full.assertPrivate(done);
});
