'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The other side of codex-setup-cut-off.test.cjs. For each reason setup may go on after an unfinished step, homes that
// look like it and are not it: setup still stops or asks, starts no Codex change and leaves the record as it was.
// Each refusal says only what the record or this run shows, and the command it prints leads on.
// `before` is what the release before that rule answered on the same home ('stop' is its one refusal for all of them).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { screen } = require('../scripts/setup-after-questions.cjs');
const { shownRefusal } = require('../scripts/setup-core-codex.cjs');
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

const NEXT = {
  putBack: /Next: the marketplace is missing, but leftover Toolkit state is still in the Codex home\. Put the marketplace back with/,
  restore: /Next: the marketplace is missing, and the record is at a rebind that had not bound the new source yet\. Restore the previous source with/,
  binding: /Next: setup cannot tell which source the marketplace is bound to/,
  source: /Next: the marketplace is bound to .*, which the record does not account for/,
  list: /Next: the Codex plugin list could not be read\. Once /,
  copy: /Next: Codex lists a Toolkit plugin of (?:version \d+\.\d+\.\d+|a version setup cannot read), which the record does not account for/,
  copies: /Next: Codex lists 2 Toolkit plugins, which the record does not account for/,
  record: /Next: the record cannot be read as one this setup wrote/,
  second: /Next: the one fresh copy that may follow a cut-off add was already begun, and the copy listed now does not verify\. Remove it with/
};
const OFF = '\n[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]\nenabled = false\n';
const bound = { installed: true, installedVersion: BEFORE, marketplaceRoot: old };
const second = { to: NOW, step: 'plugin-add', previous_entry: { carried_on: 'add-cut-part-way' } };
const own = { requested: { marketplace_root: 'bound' } }; // a step of the folder that is bound, which is not this one

// [reason it could be taken for, the home, options of the home, the record, answer, what a run after the printed command
// does ('' when none is printed or the stand-in keeps the fault), before, status when the run closes the record, arguments of the run]
const ROWS = [
  ['nothing installed', 'old plugin files are still in the cache', { marketplaceRoot: '', cacheOnly: true, installedVersion: OTHER }, { step: 'marketplace-add' }, NEXT.putBack, 'finishes', 'stop'],
  ['nothing installed', 'the config still has the plugin, turned off', { marketplaceRoot: '', prepare: appendConfig(OFF) }, { step: 'marketplace-add' }, NEXT.putBack, 'finishes', 'stop'],
  ['nothing installed', 'the record also holds the old source of a rebind', { marketplaceRoot: '' }, { step: 'marketplace-remove', rollback: 'old' }, NEXT.restore, 'asks', 'stop'],
  ['nothing installed', 'the rebind was at the restore of its old source', { marketplaceRoot: '' }, { step: 'rollback-add', status: 'failed-unverified', rollback: 'old' }, NEXT.restore, 'asks', 'stop'],
  ['nothing installed', 'the record holds an old source and a step setup does not know', { marketplaceRoot: '' }, { step: 'marketplace-moved', rollback: 'old' }, NEXT.restore, 'asks', 'stop'],
  ['nothing installed', 'the record is at a rebind and does not name its old source', { marketplaceRoot: '' }, { step: 'marketplace-add', rollback: 5 }, /had not bound the new source yet, but it does not name the previous one\./, 'finishes', 'stop'],
  ['nothing installed', 'the rebind had landed and old plugin files are still in the cache', { marketplaceRoot: '', cacheOnly: true, installedVersion: OTHER }, { step: 'plugin-replacement', rollback: 'old' }, NEXT.putBack, 'finishes', 'stop'],
  ['nothing installed', 'the rebind had landed and the config still has the plugin', { marketplaceRoot: '', prepare: appendConfig(OFF) }, { step: 'plugin-add', rollback: 'old' }, NEXT.putBack, 'finishes', 'stop'],
  ['nothing installed', 'the cache cannot be read as a folder', { marketplaceRoot: '', prepare: ({ cacheBase }) => { fs.mkdirSync(path.dirname(cacheBase), { recursive: true }); fs.writeFileSync(cacheBase, 'x'); } }, { step: 'marketplace-add' }, NEXT.putBack, '', 'stop'],
  ['nothing installed', 'the marketplace list fails', { marketplaceRoot: '', behaviour: { marketplaceListFails: true } }, { step: 'marketplace-add' }, NEXT.binding, '', 'stop'],

  ['the old source is still bound', 'a third folder is bound', bound, { step: 'marketplace-remove', rollback: 'old' }, NEXT.source, 'asks', 'stop'],
  ['the old source is still bound', 'a plain run comes after the approved one', bound, { step: 'marketplace-remove', rollback: 'bound' }, ASK, '', 'stop', 'in-progress'],
  ['the old source is still bound', 'a second marketplace of the same name is listed', { ...bound, behaviour: { duplicateMarketplaceEntry: true } }, { step: 'marketplace-remove', rollback: 'bound' }, NEXT.binding, '', 'stop'],
  ['the old source is still bound', 'the marketplace list fails', { ...bound, behaviour: { marketplaceListFails: true } }, { step: 'marketplace-remove', rollback: 'bound' }, NEXT.binding, '', 'stop'],
  ['the old source is still bound', 'the step was a plugin replacement of this folder, not a rebind', bound, {}, NEXT.source, 'asks', 'stop'],

  ['the folder that left the step is still bound', 'a plain run comes from this folder', bound, own, ASK, '', 'stop', 'in-progress'],
  ['the folder that left the step is still bound', 'an approved run names another folder', bound, own, /does not match the current marketplace source/, '', 'stop', 'carried-on', ['--rebind-marketplace-from', 'C:/old toolkit']],
  ['the folder that left the step is still bound', 'an approved run comes while a third folder is bound', bound, { requested: { marketplace_root: 'C:/old toolkit' } }, NEXT.source, 'asks', 'stop', '', ['--rebind-marketplace-from', 'bound']],
  ['the folder that left the step is still bound', 'the record does not say from which folder', bound, { requested: { marketplace_root: null } }, NEXT.source, 'asks', 'stop'],
  ['the folder that left the step is still bound', 'a second marketplace of the same name is listed', { ...bound, behaviour: { duplicateMarketplaceEntry: true } }, own, NEXT.binding, '', 'stop'],
  ['the folder that left the step is still bound', 'the marketplace list fails', { ...bound, behaviour: { marketplaceListFails: true } }, own, NEXT.binding, '', 'stop'],

  ['no copy is listed', 'a copy the record does not know is listed', { ...broken, installedVersion: OTHER }, {}, NEXT.copy, 'finishes', 'stop'],
  ['no copy is listed', 'the record cannot be read', { marketplaceRoot: repoRoot }, 'not json', NEXT.record, 'finishes', 'stop'],
  ['no copy is listed', 'the record has a status setup never writes', { marketplaceRoot: repoRoot }, { status: 'paused' }, NEXT.record, 'finishes', 'stop'],
  ['no copy is listed', 'two copies are listed', { ...broken, installedVersion: OTHER, behaviour: { listsTwoCopies: true } }, {}, NEXT.copies, '', 'stop'],
  ['no copy is listed', 'the list prints nothing at all', { ...broken, installedVersion: BEFORE, behaviour: { listPrintsNothing: true } }, {}, NEXT.list, '', 'stop'],

  ['the copy is the one from before', 'the copy is neither the old nor the asked version', { ...broken, installedVersion: `${MAJOR}.0.2` }, {}, NEXT.copy, 'finishes', 'stop'],
  ['the copy is the one from before', 'it is newer than this Toolkit', { ...broken, installedVersion: NEWER }, { from: NEWER }, /Refusing downgrade/, '', 'stop', 'carried-on'],
  ['the copy is the one from before', 'a second copy is listed behind it', { ...broken, installedVersion: OTHER, behaviour: { listsTwoCopies: true } }, { from: '1.0.0' }, NEXT.copies, '', 'stop'],
  ['the copy is the one from before', 'its version is no plain version, in both', { ...broken, installedVersion: 'nightly' }, { from: 'nightly' }, NEXT.copy, 'finishes', 'stop'],
  ['the copy is the one from before', 'the record names no version from before', { ...broken, installedVersion: BEFORE }, { preimage: undefined }, NEXT.copy, 'finishes', 'stop'],

  ['the recorded add left the copy', 'the step was at the marketplace, not at the plugin', broken, { to: NOW, step: 'marketplace-added' }, NEXT.copy, 'finishes', 'stop'],
  ['the recorded add left the copy', 'it is the second one in a row, cut off as well', broken, second, NEXT.second, 'finishes', 'stop'],
  ['the recorded add left the copy', 'it is the second one in a row, and it failed its checks', broken, { ...second, status: 'failed-unverified' }, NEXT.second, 'finishes', 'stop'],
  ['the recorded add left the copy', 'it is the second one in a row and the list prints nothing', { ...broken, behaviour: { listPrintsNothing: true } }, second, NEXT.list, '', 'stop'],
  ['the recorded add left the copy', 'a second copy is listed with it', { ...broken, behaviour: { listsTwoCopies: true } }, { to: '1.0.0', step: 'plugin-add' }, NEXT.copies, '', 'stop'],
  ['the recorded add left the copy', 'the record does not say from which folder', broken, { to: NOW, step: 'plugin-add', requested: { marketplace_root: null } }, NEXT.copy, 'finishes', 'stop']
];

// Runs the first command of the "Next:" line that changes something, as the owner would.
function runPrintedCommand(scenario, stderr) {
  const line = stderr.split('\n').find((text) => text.includes('Next: ')) || '';
  const [, command] = /`((?:mv|codex plugin (?:remove|marketplace add)) [^`]+)`/.exec(line) || [];
  if (!command) return false;
  const words = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
  if (words[0] === 'mv') fs.renameSync(words[1], words[2]);
  else assert.equal(scenario.codex(words.slice(1)).status, 0, command);
  return true;
}

for (const [reason, input, options, record, answer, then, , closes = '', extraArgs = []] of ROWS) {
  test(`not taken for "${reason}": ${input}`, () => {
    const boundRoot = typeof options.marketplaceRoot === 'function' ? options.marketplaceRoot() : options.marketplaceRoot;
    const previous = old();
    const named = (root) => (root === 'bound' ? boundRoot : root === 'old' ? previous : root);
    const args = extraArgs.map(named);
    const scenario = bindingScenario({ ...options, marketplaceRoot: boundRoot });
    const journalPath = setup.setupJournalPath(scenario.codexHome);
    if (typeof record === 'string') fs.writeFileSync(journalPath, record);
    else {
      const requested = record.requested && { marketplace_root: named(record.requested.marketplace_root) };
      writeUnfinishedReplacement(scenario.codexHome, { from: BEFORE, to: ASKED, ...record, requested, rollback: named(record.rollback) });
    }
    const recordBefore = fs.readFileSync(journalPath, 'utf8');
    const result = scenario.run(args);
    assert.equal(result.status, 1, describeRun(result));
    assert.match(result.stderr, answer);
    // What a full setup run shows is what the helper itself says, but for the text of other programs.
    if (!/does not match the current/.test(result.stderr)) {
      const shown = shownRefusal(result.stdout)?.message;
      assert.ok(shown, `a full setup run would hide it:\n${describeRun(result)}`);
      if (answer !== NEXT.binding) assert.ok(screen(result.stderr).startsWith(`FAIL: ${shown}\n`), `${shown}\n--\n${result.stderr}`);
      assert.doesNotMatch(shown, /marketplace list unavailable/);
    }
    assert.deepEqual(scenario.calls(), [], 'no Codex change');
    assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
    if (closes) assert.equal(scenario.journal().status, closes);
    else {
      assert.match(result.stderr, STOP);
      assert.equal(fs.readFileSync(journalPath, 'utf8'), recordBefore, 'the record stays as it was');
    }
    if (!then) return;
    assert.ok(runPrintedCommand(scenario, result.stderr), 'a command is printed');
    const next = scenario.run();
    if (then === 'finishes') assert.equal(next.status, 0, describeRun(next));
    else assert.match(next.stderr, ASK);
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
