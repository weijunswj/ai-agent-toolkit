'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex setup journal entry left by an unfinished step is recovery evidence, never a lock: setup
// never replays its native step, repairs only its own installed copy, and resolves the entry by
// readback (host config writes playbook). Stubbed Codex commands only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const {
  PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, UNFINISHED_STARTED_AT, bindingScenario, runSetupVerify, tmpRoot, treeDigest, writeOldMarketplace, writeUnfinishedReplacement
} = require('./support/fake-codex-cli.cjs');

// A leftover journal entry from an older setup run whose plugin replacement never finished, after
// which Codex installed a plain copy by itself (no Windows hook launchers, no runtime metadata).
const [CURRENT_MAJOR] = setup.EXPECTED_TOOLKIT_VERSION.split('.');
const OLD_VERSION = `${CURRENT_MAJOR}.0.0`;
const REQUESTED_VERSION = `${CURRENT_MAJOR}.0.1`;
const CODEX_REFRESHED_VERSION = `${CURRENT_MAJOR}.0.2`;

function leaveUnfinishedReplacement(codexHome, requested = {}) {
  writeUnfinishedReplacement(codexHome, { from: OLD_VERSION, to: REQUESTED_VERSION, requested });
}

test('an unfinished plugin replacement heals once Codex installed the current version itself', () => {
  const scenario = bindingScenario({ installed: true, plainCache: true });
  leaveUnfinishedReplacement(scenario.codexHome);
  const result = scenario.run();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(scenario.calls(), [], 'no native marketplace or plugin step is replayed');
  const journal = scenario.journal();
  assert.equal(journal.status, 'completed');
  assert.equal(journal.resolved_by, 'verified-readback');
  assert.equal(journal.requested.version, REQUESTED_VERSION, 'the record is kept as recovery evidence');
  const verified = runSetupVerify(scenario.codexHome, scenario.fakeCodex);
  assert.equal(verified.status, 0, `the repaired copy verifies:\n${verified.stdout}\n${verified.stderr}`);
  const again = scenario.run();
  assert.equal(again.status, 0, `${again.stdout}\n${again.stderr}`);
  assert.deepEqual(scenario.calls(), []);
});

test('an unfinished plugin replacement heals when Codex installed a newer copy that is not yet current', () => {
  assert.ok(setup.compareSemver(CODEX_REFRESHED_VERSION, setup.EXPECTED_TOOLKIT_VERSION) < 0, 'fixture versions sit below the current version');
  const scenario = bindingScenario({ installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true });
  leaveUnfinishedReplacement(scenario.codexHome);
  const result = scenario.run();
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(JSON.parse(result.stdout).version, setup.EXPECTED_TOOLKIT_VERSION);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL], 'one fresh, journaled replacement brings the copy current');
  const journal = scenario.journal();
  assert.equal(journal.status, 'completed');
  assert.equal(journal.preimage.installed_version, CODEX_REFRESHED_VERSION);
  assert.equal(journal.previous_entry.status, 'completed');
  assert.equal(journal.previous_entry.resolved_by, 'verified-readback');
  assert.equal(journal.previous_entry.requested.version, REQUESTED_VERSION, 'the old record is kept as recovery evidence');
  assert.equal(journal.previous_entry.started_at, UNFINISHED_STARTED_AT);
  const again = scenario.run();
  assert.equal(again.status, 0, `${again.stdout}\n${again.stderr}`);
  assert.deepEqual(scenario.calls(), [PLUGIN_REMOVE_CALL, PLUGIN_ADD_CALL]);
});

const UNHEALED_JOURNALS = [
  { name: 'Codex reports a copy below the requested version', scenario: { installed: true, installedVersion: OLD_VERSION, plainCache: true } },
  { name: 'the marketplace is bound to another source', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true, marketplaceRoot: 'old' } },
  { name: 'the marketplace is missing', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true, marketplaceRoot: '' } },
  { name: 'the journal asked for another source', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, requested: { marketplace_root: 'other' } },
  { name: 'the journal has no requested version', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, requested: { version: '../../escape' } },
  { name: 'the newer copy still fails after the repair', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, brokenHooks: true } },
  { name: 'the current copy still fails after the repair', scenario: { installed: true, brokenHooks: true } },
  { name: 'the journal cannot be read', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, unreadable: true }
];

for (const row of UNHEALED_JOURNALS) {
  test(`an unfinished setup step still refuses with no effects when ${row.name}`, () => {
    const options = { ...row.scenario };
    if (options.marketplaceRoot === 'old') options.marketplaceRoot = writeOldMarketplace(tmpRoot());
    const scenario = bindingScenario(options);
    const requested = row.requested?.marketplace_root === 'other' ? { marketplace_root: tmpRoot() } : row.requested;
    leaveUnfinishedReplacement(scenario.codexHome, requested);
    const journalPath = setup.setupJournalPath(scenario.codexHome);
    if (row.unreadable) fs.writeFileSync(journalPath, 'not json');
    const journalBefore = fs.readFileSync(journalPath);
    const result = scenario.run();
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /did not finish with verified readback/i);
    assert.deepEqual(scenario.calls(), [], 'no native marketplace or plugin call');
    assert.deepEqual(fs.readFileSync(journalPath), journalBefore, 'the journal stays as it was');
    assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore, 'the plugin cache is byte-identical');
    assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore, 'Codex config is byte-identical');
  });
}
