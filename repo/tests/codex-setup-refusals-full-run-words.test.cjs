'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// What a full `setup toolkit` run says when the real Codex helper refuses, and that nothing else of the helper's
// output comes through: neither the text of Codex, nor secrets, nor the home folder's name. The refusals that lead on
// from run to run are in codex-setup-refusals-full-run.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');
const { FullCodexSetup } = require('./support/full-codex-setup.cjs');
const { EXPECTED_TOOLKIT_VERSION } = require('../scripts/setup-codex-toolkit-plugin.cjs');

const SECRET = 'hunter2-private-words';
const full = new FullCodexSetup();

test('a refused downgrade names both versions and says that nothing changed', () => {
  const codex = full.codex({ version: '99.0.0' });
  full.assertRefused(codex.setup(), [
    `Refusing downgrade: Codex already has Toolkit 99.0.0, which is newer than this Toolkit copy (${EXPECTED_TOOLKIT_VERSION}). No marketplace, plugin or cache changes were made.`,
    'run setup from a Toolkit copy at that version or newer',
    '`codex plugin remove ai-agent-toolkit@ai-agent-toolkit-local --json` and run setup again',
  ]);
  assert.deepEqual(codex.changes(), []);
});

test('a setup record that cannot be read gives the command that keeps it, and none of its text', () => {
  const codex = full.codex();
  fs.writeFileSync(codex.journalPath, `{"status":"in-progress","note":"${SECRET}`);
  const stopped = codex.setup();
  full.assertRefused(stopped, ['(unknown, status unreadable) did not finish', 'the record cannot be read as one this setup wrote'], [SECRET]);
  codex.runPrinted(/`(mv "[^`]+)`/.exec(stopped.stderr)[1]);
  assert.equal(fs.existsSync(codex.journalPath), false);
  assert.deepEqual(codex.changes(), []);
});

test('a marketplace that is gone with Toolkit files left behind gives this folder\'s command', () => {
  const codex = full.codex({ bound: '' });
  const stopped = codex.setup();
  full.assertRefused(stopped, ['is not configured, but this Codex home still holds Toolkit state from an earlier install', 'Next: put the marketplace back with']);
  codex.runPrinted(/put the marketplace back with `([^`]+)`/.exec(stopped.stderr)[1]);
  assert.deepEqual(codex.changes(), [`plugin marketplace add ${full.managed}`]);
});

test('a second half-made copy gives the command that removes it', () => {
  const codex = full.codex({ version: EXPECTED_TOOLKIT_VERSION });
  fs.rmSync(`${codex.cacheRoot(EXPECTED_TOOLKIT_VERSION)}/repo/scripts/toolkit-agent-control.cjs`);
  writeUnfinishedReplacement(codex.codexHome, { from: '1.0.0', to: EXPECTED_TOOLKIT_VERSION, step: 'plugin-add', status: 'failed-unverified', requested: { marketplace_root: full.managed }, previous_entry: { carried_on: 'add-cut-part-way' } });
  full.assertRefused(codex.setup(), ['the one fresh copy that may follow a cut-off add was already begun', 'Remove it with `codex plugin remove ai-agent-toolkit@ai-agent-toolkit-local --json` and run setup again']);
  assert.deepEqual(codex.changes(), []);
});

test('an add that Codex itself refuses stays withheld, with every word Codex said', () => {
  const codex = full.codex({ behaviour: { pluginAddFails: true, failSays: `token=${SECRET} in ${full.home}` } });
  const failed = codex.setup();
  full.assertRefused(failed, ['Codex native plugin mutation failed (exit code 1). Captured helper diagnostics were withheld from routine output.'], [SECRET, 'refused by fixture', 'plugin add ai-agent']);
});

test('a computer without a Codex that knows plugins is told so, with what to do', () => {
  const codex = full.codex({ plugins: false });
  const stopped = codex.setup();
  full.assertRefused(stopped, ['No usable Codex CLI with plugin marketplace commands was found. Nothing was changed in Codex.', 'Next: install or update Codex and run setup again, or run setup with --codex-cli and the full path of the Codex command line.'], ['unknown command plugin']);
  assert.deepEqual(codex.changes(), []);
});

test('a list that Codex cannot print is said in setup\'s own words, not in those of Codex', () => {
  const codex = full.codex({ behaviour: { marketplaceListFails: true, failSays: `token=${SECRET} in ${full.home}` } });
  full.assertRefused(codex.setup(), ['The marketplace-source binding cannot be verified. No marketplace, plugin or cache changes were made.', "Codex could not print its marketplace list. Put that right, check it with `codex plugin marketplace list --json`"], [SECRET, 'unavailable']);
  assert.deepEqual(codex.changes(), []);
});
