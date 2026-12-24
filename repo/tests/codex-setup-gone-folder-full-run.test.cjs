'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The Toolkit folder that Codex is bound to was deleted. A full `setup toolkit` run from another folder says so and
// prints one command, and that command, run as printed, gets the next setup run to its end. Also where Codex prints
// no list for such a folder. The folder's other states: codex-setup-old-folder.test.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { describeRun } = require('./support/fake-codex-cli.cjs');
const { FullCodexSetup } = require('./support/full-codex-setup.cjs');

const full = new FullCodexSetup();

for (const [name, listsNeedFolder] of [['Codex still lists its plugins', false], ['Codex prints no list for it', true]]) {
  test(`the bound Toolkit folder was deleted and ${name}: the printed command ends in a finished setup`, () => {
    const codex = full.codex({ bound: path.join(full.home, 'deleted toolkit copy'), behaviour: { listsNeedFolder } });
    const asks = codex.setup();
    full.assertRefused(asks, [
      'is already bound to a different source. No marketplace, plugin or cache changes were made.',
      `Bound now: ${path.join('$HOME', 'deleted toolkit copy')}`,
      'The folder bound now is not there any more, so there is nothing to go back to after the switch.',
      'Is it on a disk that is not connected now? Then connect that disk and run setup again.',
    ], ['supported manifest']);
    assert.deepEqual(codex.changes(), []);
    codex.runPrinted(/^ {2}(node ".*--rebind-marketplace-from ".*")$/m.exec(asks.stderr)[1]);

    const done = codex.setup();
    assert.ok([0, 24].includes(done.status), describeRun(done));
    assert.doesNotMatch(done.stderr, /FAIL|Reason:/);
    full.assertPrivate(done);
  });
}
