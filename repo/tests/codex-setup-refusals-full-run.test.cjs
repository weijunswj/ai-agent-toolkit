'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A full `setup toolkit` run whose Codex step is refused shows why and the exact next command, and following it gets
// setup to its end. The real setup, hand-off and Codex helper (support/full-codex-setup.cjs); only Codex is a
// stand-in. The refusals that need no second run are in codex-setup-refusals-full-run-words.test.cjs.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { describeRun, writeOldMarketplace } = require('./support/fake-codex-cli.cjs');
const { FullCodexSetup } = require('./support/full-codex-setup.cjs');

test('a cut-off switch of the Toolkit folder: each full setup run prints the next command, until setup is done', () => {
  const full = new FullCodexSetup();
  const old = writeOldMarketplace(path.join(full.home, 'old toolkit copy'));
  const codex = full.codex({ bound: old });
  codex.cutHelperAfter(2, ['--rebind-marketplace-from', old]); // the old folder is removed, the new one is not added yet
  const changes = codex.changes();

  const stopped = codex.setup();
  full.assertRefused(stopped, [
    'did not finish with verified readback',
    'the record is at a rebind that had not bound the new source yet',
  ]);
  const [, restore, other] = /Restore the previous source with `([^`]+)`.* If that folder is gone, add this Toolkit folder instead with `([^`]+)`/.exec(stopped.stderr);
  assert.equal(restore, `codex plugin marketplace add "${path.join('$HOME', 'old toolkit copy')}" --json`);
  assert.equal(other, `codex plugin marketplace add "${path.join('$HOME', '.ai-agent-toolkit', 'source', 'ai-agent-toolkit')}" --json`);
  assert.deepEqual(codex.changes(), changes, 'setup started nothing in Codex');
  codex.runPrinted(restore);

  const asks = codex.setup();
  full.assertRefused(asks, ['is already bound to a different source. No marketplace, plugin or cache changes were made.', 'approve the switch by running:']);
  const [, approve] = /^ {2}(node ".*--rebind-marketplace-from ".*")$/m.exec(asks.stderr);
  assert.equal(codex.changes().length, changes.length + 1, 'only the printed command changed something in Codex');
  codex.runPrinted(approve);

  const done = codex.setup();
  assert.ok([0, 24].includes(done.status), describeRun(done));
  assert.doesNotMatch(done.stderr, /FAIL|Reason:/);
  assert.equal(codex.journal().status, 'completed');
  full.assertPrivate(done);
});
