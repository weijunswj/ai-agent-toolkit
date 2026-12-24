'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The other side of codex-setup-cut-off.test.cjs. For each reason setup may go on after an unfinished step, homes that
// look like it and are not it: setup still stops or asks, starts no Codex change and leaves the record as it was.
// `before` is what the release before that rule answered on the same home ('stop' is its one refusal for all of them).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, repoRoot, tmpRoot, writeOldMarketplace, writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');

const NOW = setup.EXPECTED_TOOLKIT_VERSION;
const [MAJOR] = NOW.split('.');
const [BEFORE, ASKED, OTHER, NEWER] = [`${MAJOR}.0.0`, `${MAJOR}.0.1`, '2.4.0', '99.0.0'];
const STOP = /did not finish with verified readback/;
const ASK = /--rebind-marketplace-from "/;
const old = () => writeOldMarketplace(tmpRoot());
const appendConfig = (text) => ({ configPath }) => fs.appendFileSync(configPath, text);
const broken = { installed: true, brokenHooks: true };

// [reason it could be taken for, the home, what is asked of it, options of the home, the record, answer, before]
const ROWS = [
  ['nothing installed', 'old plugin files are still in the cache', { marketplaceRoot: '', cacheOnly: true, installedVersion: OTHER }, { step: 'marketplace-add' }, STOP, 'stop'],
  ['nothing installed', 'the config still has the plugin, turned off', { marketplaceRoot: '', prepare: appendConfig('\n[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]\nenabled = false\n') }, { step: 'marketplace-add' }, STOP, 'stop'],
  ['nothing installed', 'the record also holds the old source of a rebind', { marketplaceRoot: '' }, { step: 'marketplace-remove', rollback: 'C:/old toolkit' }, /Restore it with `codex plugin marketplace add "C:\/old toolkit" --json`/, 'stop'],
  ['nothing installed', 'the cache cannot be read as a folder', { marketplaceRoot: '', prepare: ({ cacheBase }) => { fs.mkdirSync(path.dirname(cacheBase), { recursive: true }); fs.writeFileSync(cacheBase, 'x'); } }, { step: 'marketplace-add' }, STOP, 'stop'],
  ['nothing installed', 'the marketplace list fails', { marketplaceRoot: '', behaviour: { marketplaceListFails: true } }, { step: 'marketplace-add' }, STOP, 'stop'],

  ['the old source is still bound', 'a third folder is bound', { installed: true, installedVersion: BEFORE, marketplaceRoot: old }, { step: 'marketplace-remove', rollback: 'C:/old toolkit' }, STOP, 'stop'],
  ['the old source is still bound', 'a plain run comes after the approved one', { installed: true, installedVersion: BEFORE, marketplaceRoot: old }, { step: 'marketplace-remove', rollback: 'bound' }, ASK, 'stop', 'carried-on'],
  ['the old source is still bound', 'a second marketplace of the same name is listed', { installed: true, installedVersion: BEFORE, marketplaceRoot: old, behaviour: { duplicateMarketplaceEntry: true } }, { step: 'marketplace-remove', rollback: 'bound' }, STOP, 'stop'],
  ['the old source is still bound', 'the marketplace list fails', { installed: true, installedVersion: BEFORE, marketplaceRoot: old, behaviour: { marketplaceListFails: true } }, { step: 'marketplace-remove', rollback: 'bound' }, STOP, 'stop'],
  ['the old source is still bound', 'the step was a plugin replacement for another folder, not a rebind', { installed: true, installedVersion: BEFORE, marketplaceRoot: old }, {}, STOP, 'stop'],

  ['no copy is listed', 'a copy the record does not know is listed', { ...broken, installedVersion: OTHER }, {}, STOP, 'stop'],
  ['no copy is listed', 'the record cannot be read', { marketplaceRoot: repoRoot }, 'not json', /Next: the record cannot be read.*`mv "[^"]+journal\.json" "[^"]+\.unreadable-[^"]+\.json"`/s, 'stop'],
  ['no copy is listed', 'the record has a status setup never writes', { marketplaceRoot: repoRoot }, { status: 'paused' }, STOP, 'stop'],
  ['no copy is listed', 'two copies are listed', { ...broken, installedVersion: OTHER, behaviour: { listsTwoCopies: true } }, {}, STOP, 'stop'],
  ['no copy is listed', 'the list prints nothing at all', { ...broken, installedVersion: BEFORE, behaviour: { listPrintsNothing: true } }, {}, STOP, 'stop'],

  ['the copy is the one from before', 'the copy is neither the old nor the asked version', { ...broken, installedVersion: `${MAJOR}.0.2` }, {}, STOP, 'stop'],
  ['the copy is the one from before', 'it is newer than this Toolkit', { ...broken, installedVersion: NEWER }, { from: NEWER }, /Refusing downgrade/, 'stop', 'carried-on'],
  ['the copy is the one from before', 'a second copy is listed behind it', { ...broken, installedVersion: OTHER, behaviour: { listsTwoCopies: true } }, { from: '1.0.0' }, STOP, 'stop'],
  ['the copy is the one from before', 'its version is no plain version, in both', { ...broken, installedVersion: 'nightly' }, { from: 'nightly' }, STOP, 'stop'],
  ['the copy is the one from before', 'the record names no version from before', { ...broken, installedVersion: BEFORE }, { preimage: undefined }, STOP, 'stop'],

  ['the recorded add left the copy', 'the step was at the marketplace, not at the plugin', broken, { to: NOW, step: 'marketplace-added' }, STOP, 'stop'],
  ['the recorded add left the copy', 'it is the second one in a row', broken, { to: NOW, step: 'plugin-add', previous_entry: { carried_on: 'add-cut-part-way' } }, /Next: a fresh copy did not verify either/, 'stop'],
  ['the recorded add left the copy', 'a second copy is listed with it', { ...broken, behaviour: { listsTwoCopies: true } }, { to: '1.0.0', step: 'plugin-add' }, STOP, 'stop'],
  ['the recorded add left the copy', 'the record does not say from which folder', broken, { to: NOW, step: 'plugin-add', requested: { marketplace_root: null } }, STOP, 'stop']
];

for (const [reason, input, options, record, answer, , closes = ''] of ROWS) {
  test(`not taken for "${reason}": ${input}`, () => {
    const bound = typeof options.marketplaceRoot === 'function' ? options.marketplaceRoot() : options.marketplaceRoot;
    const scenario = bindingScenario({ ...options, marketplaceRoot: bound });
    const journalPath = setup.setupJournalPath(scenario.codexHome);
    if (typeof record === 'string') fs.writeFileSync(journalPath, record);
    else writeUnfinishedReplacement(scenario.codexHome, { from: BEFORE, to: ASKED, ...record, rollback: record.rollback === 'bound' ? bound : record.rollback });
    const recordBefore = fs.readFileSync(journalPath, 'utf8');
    const result = scenario.run();
    assert.equal(result.status, 1, describeRun(result));
    assert.match(result.stderr, answer);
    assert.deepEqual(scenario.calls(), [], 'no Codex change');
    assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
    if (closes) assert.equal(scenario.journal().status, closes);
    else assert.equal(fs.readFileSync(journalPath, 'utf8'), recordBefore, 'the record stays as it was');
  });
}

// A record is closed only by a status setup writes when it closes one. `before` is the older release's answer.
for (const [input, record, open, before] of [
  ['one that was carried on', { status: 'carried-on' }, false, true],
  ['a step begun after one that was carried on', { status: 'in-progress', previous_entry: { status: 'carried-on' } }, true, true],
  ['a step that failed after one that was carried on', { status: 'failed-unverified', previous_entry: { status: 'carried-on' } }, true, true],
  ['a status that only looks like it', { status: 'Carried-on ' }, true, true],
  ['one that cannot be read', '{"status":"carried-on"', true, true]
]) {
  test(`a setup record is ${open ? 'open' : 'closed'}: ${input}`, () => {
    const codexHome = tmpRoot();
    fs.writeFileSync(setup.setupJournalPath(codexHome), typeof record === 'string' ? record : JSON.stringify({ schema: 1, step: 'plugin-add', ...record }));
    assert.equal(Boolean(new setup.CodexSetupJournal(codexHome).unresolved()), open, `the release before answered ${before ? 'open' : 'closed'}`);
  });
}
