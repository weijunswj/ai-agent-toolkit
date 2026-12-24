'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// A Codex setup journal entry left by an unfinished step is recovery evidence, never a lock: setup
// never replays its native step, repairs only its own installed copy, and resolves the entry by
// readback (host config writes playbook). Stubbed Codex commands only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const {
  PLUGIN_ADD_CALL, PLUGIN_REMOVE_CALL, UNFINISHED_STARTED_AT, bindingScenario, describeRun, runSetupVerify, tmpRoot, treeDigest, writeOldMarketplace, writeUnfinishedReplacement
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

// A record that cannot be read: no JSON, cut short, or JSON that is not a record at all.
const UNREADABLE_RECORDS = [
  ['text that is not JSON', Buffer.from('not json')],
  ['a record cut short', Buffer.from('{\n  "schema": 1,\n  "status": "in-progress",\n  "requested": { "marketpl')],
  ['an empty file', Buffer.alloc(0)],
  ['zero bytes left by a crash', Buffer.alloc(64)],
  ['JSON null', Buffer.from('null')],
  ['a JSON list', Buffer.from('[{"status":"in-progress"}]')]
];

function unreadableRecordsKept(codexHome) {
  const journalName = path.basename(setup.setupJournalPath(codexHome));
  return fs.readdirSync(codexHome).filter((name) => name !== journalName && name.startsWith(path.parse(journalName).name)).map((name) => path.join(codexHome, name));
}

for (const [name, bytes] of UNREADABLE_RECORDS) {
  test(`an unreadable setup record (${name}) is moved aside, never written over, when the current copy verifies`, () => {
    const scenario = bindingScenario({ installed: true });
    const journalPath = setup.setupJournalPath(scenario.codexHome);
    fs.writeFileSync(journalPath, bytes);
    const result = scenario.run();
    assert.equal(result.status, 0, describeRun(result));
    assert.deepEqual(scenario.calls(), [], 'no native marketplace or plugin step is replayed');
    const kept = unreadableRecordsKept(scenario.codexHome);
    assert.equal(kept.length, 1, 'the unreadable record is kept beside the journal');
    assert.deepEqual(fs.readFileSync(kept[0]), bytes, 'byte for byte');
    const journal = scenario.journal();
    assert.equal(journal.status, 'completed');
    assert.equal(journal.resolved_by, 'verified-readback');
    assert.equal(journal.unreadable_record, path.basename(kept[0]), 'the new entry names the kept file');
    assert.ok(result.stderr.includes(kept[0]), 'setup says where the record went');

    const again = scenario.run();
    assert.equal(again.status, 0, describeRun(again));
    assert.deepEqual(unreadableRecordsKept(scenario.codexHome), kept, 'the next run leaves the kept file alone');
    assert.doesNotMatch(again.stderr, /could not be read/);
  });
}

test('a second unreadable setup record is kept beside the first', () => {
  const scenario = bindingScenario({ installed: true });
  const journalPath = setup.setupJournalPath(scenario.codexHome);
  for (const text of ['first', 'second']) {
    fs.writeFileSync(journalPath, text);
    const result = scenario.run();
    assert.equal(result.status, 0, describeRun(result));
  }
  assert.deepEqual(unreadableRecordsKept(scenario.codexHome).map((file) => fs.readFileSync(file, 'utf8')).sort(), ['first', 'second']);
});

test('setup stops with the unreadable record in place when it cannot be moved aside', () => {
  const codexHome = tmpRoot();
  const journalPath = setup.setupJournalPath(codexHome);
  fs.writeFileSync(journalPath, 'not json');
  const journal = new setup.CodexSetupJournal(codexHome, { rename() { throw Object.assign(new Error('EBUSY: file in use'), { code: 'EBUSY' }); } });
  assert.throws(() => journal.resolveByReadback(journal.unresolved()), /could not be moved aside.*EBUSY/s);
  assert.equal(fs.readFileSync(journalPath, 'utf8'), 'not json');
  assert.deepEqual(unreadableRecordsKept(codexHome), []);
});

// Codex already holds the current version, so a record that does not match what Codex reports cannot
// hold setup back; only a copy below the current version needs the record to match.
const MISMATCHED_RECORDS = [
  ['asked for another source', () => ({ marketplace_root: tmpRoot() })],
  ['has no plain requested version', () => ({ version: '../../escape' })],
  ['asked for a newer version than the installed copy', () => ({ version: `${Number(CURRENT_MAJOR) + 1}.0.0` })]
];
for (const [name, requested] of MISMATCHED_RECORDS) {
  test(`an unfinished setup step that ${name} heals when the current copy verifies`, () => {
    const scenario = bindingScenario({ installed: true });
    const asked = requested();
    leaveUnfinishedReplacement(scenario.codexHome, asked);
    const result = scenario.run();
    assert.equal(result.status, 0, describeRun(result));
    assert.deepEqual(scenario.calls(), [], 'no native marketplace or plugin step is replayed');
    const journal = scenario.journal();
    assert.equal(journal.status, 'completed');
    assert.equal(journal.resolved_by, 'verified-readback');
    assert.equal(journal.started_at, UNFINISHED_STARTED_AT);
    for (const [key, value] of Object.entries(asked)) assert.equal(journal.requested[key], value, 'the record is kept as recovery evidence');
    assert.deepEqual(unreadableRecordsKept(scenario.codexHome), [], 'a readable record stays in the journal');
  });
}

const UNHEALED_JOURNALS = [
  { name: 'Codex reports a copy below the requested version that was not there before', scenario: { installed: true, installedVersion: '2.4.0', plainCache: true } },
  { name: 'the marketplace is bound to another source', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true, marketplaceRoot: 'old' } },
  { name: 'the marketplace is missing', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true, marketplaceRoot: '' } },
  { name: 'the journal asked for another source', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, requested: { marketplace_root: 'other' } },
  { name: 'the journal has no requested version', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, requested: { version: '../../escape' } },
  { name: 'the newer copy still fails after the repair', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, brokenHooks: true } },
  { name: 'the current copy still fails after the repair', scenario: { installed: true, brokenHooks: true } },
  { name: 'the journal cannot be read', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, unreadable: 'not json' },
  { name: 'the journal is not a record', scenario: { installed: true, installedVersion: CODEX_REFRESHED_VERSION, plainCache: true }, unreadable: 'null' },
  { name: 'the journal cannot be read and the marketplace is bound to another source', scenario: { installed: true, marketplaceRoot: 'old' }, unreadable: 'not json' }
];

for (const row of UNHEALED_JOURNALS) {
  test(`an unfinished setup step still refuses with no effects when ${row.name}`, () => {
    const options = { ...row.scenario };
    if (options.marketplaceRoot === 'old') options.marketplaceRoot = writeOldMarketplace(tmpRoot());
    const scenario = bindingScenario(options);
    const requested = row.requested?.marketplace_root === 'other' ? { marketplace_root: tmpRoot() } : row.requested;
    leaveUnfinishedReplacement(scenario.codexHome, requested);
    const journalPath = setup.setupJournalPath(scenario.codexHome);
    if (row.unreadable) fs.writeFileSync(journalPath, row.unreadable);
    const journalBefore = fs.readFileSync(journalPath);
    const result = scenario.run();
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, /did not finish with verified readback/i);
    assert.deepEqual(scenario.calls(), [], 'no native marketplace or plugin call');
    assert.deepEqual(fs.readFileSync(journalPath), journalBefore, 'the journal stays as it was');
    assert.deepEqual(unreadableRecordsKept(scenario.codexHome), [], 'a refused run moves nothing');
    assert.equal(treeDigest(scenario.cacheBase), scenario.cacheBefore, 'the plugin cache is byte-identical');
    assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore, 'Codex config is byte-identical');
  });
}
