'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Codex's marketplace is bound to another Toolkit folder, and that folder is not what it was. Setup says what is wrong
// with it, and the commands it prints end in a finished setup: also where Codex prints no list for such a folder.
// In a full setup run: codex-setup-gone-folder-full-run.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PreviousFolder } = require('../scripts/codex-previous-folder.cjs');
const { shownRefusal } = require('../scripts/setup-core-codex.cjs');
const { EXPECTED_TOOLKIT_VERSION, setupJournalPath } = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, repoRoot, tmpRoot, writeOldMarketplace, writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');

const WINDOWS = process.platform === 'win32';
const GONE = 'The folder bound now is not there any more, so there is nothing to go back to after the switch.\n  Is it on a disk that is not connected now? Then connect that disk and run setup again.';
const FAR = 'The folder bound now cannot be reached: its drive is not connected, or this account may not read it.';
const EMPTY = 'The folder bound now is there, but it holds no Toolkit copy that setup could go back to.';
const UNCHANGED = 'No marketplace, plugin or cache changes were made.';

const deleted = () => path.join(tmpRoot(), 'old toolkit');
const emptied = () => { const folder = deleted(); fs.mkdirSync(folder); return folder; };
// A drive letter nothing uses, or a place for drives with none in it.
const farAway = () => (WINDOWS ? `${[...'QXYZWVUTSRPONMLKJ'].find((letter) => !fs.existsSync(`${letter}:\\`))}:\\old toolkit` : '/media/no-such-drive/old toolkit');

// ---- what counts as gone --------------------------------------------------------------------------

const failing = (calls) => ({ ...fs, ...Object.fromEntries(Object.entries(calls).map(([name, code]) => [name, () => { throw Object.assign(new Error(code), { code }); }])) });
const STATES = [
  ['a Toolkit copy', () => writeOldMarketplace(deleted()), 'usable'],
  ['a folder that was deleted', deleted, 'gone'],
  ['a folder deleted together with the ones above it', () => path.join(tmpRoot(), 'a', 'b', 'old toolkit'), 'gone'],
  ['a folder below what is a file now', () => { const file = deleted(); fs.writeFileSync(file, ''); return path.join(file, 'toolkit'); }, 'gone'],
  ['a drive that is not connected', farAway, 'unreachable'],
  ['a folder this account may not look at', deleted, 'unreachable', { lstatSync: 'EACCES' }],
  ['a folder whose parent this account may not read', deleted, 'unreachable', { readdirSync: 'EPERM' }],
  ['a marketplace file this account may not read', () => writeOldMarketplace(deleted()), 'unreachable', { readFileSync: 'EACCES' }],
  ['a folder below a link that leads nowhere', () => { const link = deleted(); fs.symlinkSync(path.join(tmpRoot(), 'none'), link, 'junction'); return path.join(link, 'toolkit'); }, 'unreachable'],
  ['a link that leads nowhere', () => { const link = deleted(); fs.symlinkSync(path.join(tmpRoot(), 'none'), link, 'junction'); return link; }, 'unreachable'],
  ['a folder of another system', () => (WINDOWS ? '/home/person/toolkit' : 'C:\\toolkit'), 'unreachable'],
  ['a share that is not connected', () => (WINDOWS ? '\\\\no-such-host.test\\share\\toolkit' : '/media/person/share/toolkit'), 'unreachable', WINDOWS ? { lstatSync: 'ENOENT', readdirSync: 'ENOENT' } : {}],
  ['an empty folder', emptied, 'unusable'],
  ['a file in its place', () => { const file = deleted(); fs.writeFileSync(file, ''); return file; }, 'unusable'],
  ['a marketplace of another name', () => { const folder = writeOldMarketplace(deleted()); fs.writeFileSync(path.join(folder, '.agents', 'plugins', 'marketplace.json'), '{"name":"other"}'); return folder; }, 'unusable'],
  ['a marketplace file that is cut short', () => { const folder = writeOldMarketplace(deleted()); fs.writeFileSync(path.join(folder, '.agents', 'plugins', 'marketplace.json'), '{"na'); return folder; }, 'unusable'],
];

test('a folder counts as gone when the folder above it can be read and it is not in there', () => {
  const state = (folder, calls = {}) => new PreviousFolder(folder, { marketplaceFile: '.agents/plugins/marketplace.json', marketplace: 'ai-agent-toolkit-local' }, { files: failing(calls) }).state;
  assert.deepEqual(STATES.map(([name, make, , calls]) => [name, state(make(), calls)]), STATES.map(([name, , want]) => [name, want]));
});

// ---- the way on, with and without a list from Codex ------------------------------------------------

function refusedWith(scenario, result, words) {
  assert.equal(result.status, 1, describeRun(result));
  const shown = shownRefusal(result.stdout)?.message;
  assert.ok(shown, `a full setup run would hide it:\n${describeRun(result)}`);
  for (const text of words) assert.ok(shown.includes(text), `missing: ${text}\n${shown}`);
}

// Runs what the refusal prints as it stands there, one line after the other, and then setup.
function finishes(scenario, result) {
  const commands = result.stderr.split('\n').map((text) => text.trim()).filter((text) => /^(?:node "|codex plugin )/.test(text));
  assert.ok(commands.length, `no command:\n${result.stderr}`);
  for (const command of commands) {
    const [program, ...args] = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
    if (program === 'node') {
      assert.equal(path.resolve(args[0]), path.join(repoRoot, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'));
      const approved = scenario.run(['--rebind-marketplace-from', args[args.indexOf('--rebind-marketplace-from') + 1]]);
      assert.equal(approved.status, 0, describeRun(approved));
    } else assert.equal(scenario.codex(args).status, 0, command);
  }
  const done = scenario.run();
  assert.equal(done.status, 0, describeRun(done));
  assert.equal(JSON.parse(done.stdout).version, EXPECTED_TOOLKIT_VERSION);
}

for (const listsNeedFolder of [false, true]) {
  const lists = listsNeedFolder ? 'Codex prints no list for it' : 'Codex still lists its plugins';
  for (const [name, folder, words, commands] of [
    ['was deleted', deleted, GONE, ['node']],
    ['cannot be reached', farAway, FAR, ['codex', 'codex']],
    ['holds no Toolkit copy any more', emptied, EMPTY, ['codex', 'codex']],
  ]) {
    test(`the bound folder ${name} and ${lists}: setup says so, and its commands lead to a finished setup`, () => {
      const root = folder();
      const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', marketplaceRoot: root, behaviour: { listsNeedFolder } });
      const result = scenario.run();
      refusedWith(scenario, result, [words, UNCHANGED, 'then run setup again.']);
      assert.deepEqual(scenario.calls(), []);
      assert.equal(scenario.journal(), null);
      const printed = result.stderr.split('\n').map((text) => /^ {2}(node|codex) /.exec(text)?.[1]).filter(Boolean);
      assert.deepEqual(printed, commands);
      if (words !== GONE) { // approving it does not make a folder gone that may come back
        const approved = scenario.run(['--rebind-marketplace-from', root]);
        refusedWith(scenario, approved, [words, UNCHANGED]);
        assert.deepEqual(scenario.calls(), []);
      }
      finishes(scenario, result);
    });
  }
}

for (const [name, version, record] of [
  ['a step that folder left open', '1.0.0', (root) => ({ from: '1.0.0', to: '2.0.0', step: 'plugin-add', requested: { marketplace_root: root } })],
  ['a switch from it that never began', '1.0.0', (root) => ({ from: '1.0.0', to: EXPECTED_TOOLKIT_VERSION, step: 'marketplace-remove', rollback: root })],
]) {
  test(`a deleted folder with ${name}: the record is kept, and the switch ends in a finished setup`, () => {
    const root = deleted();
    const scenario = bindingScenario({ installed: true, installedVersion: version, marketplaceRoot: root, behaviour: { listsNeedFolder: true } });
    writeUnfinishedReplacement(scenario.codexHome, record(root));
    const before = fs.readFileSync(setupJournalPath(scenario.codexHome), 'utf8');
    const result = scenario.run();
    refusedWith(scenario, result, [GONE]);
    assert.equal(fs.readFileSync(setupJournalPath(scenario.codexHome), 'utf8'), before, 'asking leaves the record as it was');
    finishes(scenario, result);
  });
}

test('a deleted folder that the open record does not name: the printed rename leads on to the switch', () => {
  const root = deleted();
  const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', marketplaceRoot: root, behaviour: { listsNeedFolder: true } });
  writeUnfinishedReplacement(scenario.codexHome, { from: '1.0.0', to: '2.0.0', step: 'plugin-add' });
  const result = scenario.run();
  refusedWith(scenario, result, ['which the record does not account for']);
  const [, from, to] = /`mv "([^"]+)" "([^"]+)"`/.exec(result.stderr);
  fs.renameSync(from, to);
  finishes(scenario, scenario.run());
});

test('a deleted folder and a newer Toolkit in Codex: the newer one stays, and setup says so after the switch', () => {
  const root = deleted();
  const scenario = bindingScenario({ installed: true, installedVersion: '99.0.0', marketplaceRoot: root, behaviour: { listsNeedFolder: true } });
  const approved = scenario.run(['--rebind-marketplace-from', root]);
  assert.equal(approved.status, 1, describeRun(approved));
  assert.match(approved.stderr, /Refusing downgrade/);
  assert.doesNotMatch(approved.stderr, /changes were made/);
  assert.equal(scenario.calls().filter((call) => call.startsWith('plugin remove')).length, 0);
  refusedWith(scenario, scenario.run(), ['Codex already has Toolkit 99.0.0, which is newer']);
});

for (const [name, behaviour, change] of [
  ['the add fails once', { marketplaceAddFailCount: 1 }, true],
  ['the remove fails', { marketplaceRemoveFails: true }, false],
]) {
  test(`a switch from a deleted folder when ${name}: it never goes back to that folder, and setup finds the way on`, () => {
    const root = deleted();
    const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', marketplaceRoot: root, behaviour: { listsNeedFolder: true, ...behaviour } });
    const failed = scenario.run(['--rebind-marketplace-from', root]);
    assert.equal(failed.status, 1, describeRun(failed));
    assert.ok(!scenario.calls().includes(`plugin marketplace add ${root}`));
    if (!change) return assert.match(failed.stderr, /the previous source is still bound; no change was made/);
    assert.match(failed.stderr, /there is nothing to go back to\. Bind this Toolkit folder with `codex plugin marketplace add /);
    const next = scenario.run();
    refusedWith(scenario, next, ['If that folder is gone, add this Toolkit folder instead with']);
    const [, own] = /add this Toolkit folder instead with `codex ([^`]+)`/.exec(next.stderr);
    assert.equal(scenario.codex([...own.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain)).status, 0);
    // Codex could not say which version it held, so the record cannot either: one rename more, then setup is done.
    const last = scenario.run();
    const [, from, to] = /`mv "([^"]+)" "([^"]+)"`/.exec(last.stderr);
    fs.renameSync(from, to);
    const done = scenario.run();
    return assert.equal(done.status, 0, describeRun(done));
  });
}

test('a bound folder whose name no command can carry: the commands leave it out and lead to a finished setup', () => {
  const root = path.join(tmpRoot(), 'old $toolkit');
  const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', marketplaceRoot: root, behaviour: { listsNeedFolder: true } });
  const result = scenario.run();
  refusedWith(scenario, result, ['Bound now: a folder that is not shown', 'the folder bound now has a sign in its name that a command cannot carry safely']);
  finishes(scenario, result);
});

test('a list that fails with a Codex config that cannot be read is still said to be the list', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', behaviour: { marketplaceListFails: true } });
  fs.writeFileSync(scenario.configPath, fs.readFileSync(scenario.configPath, 'utf8').replace(/^source = .*$/m, () => String.raw`source = "C:\old toolkit"`));
  refusedWith(scenario, scenario.run(), ['Codex could not print its marketplace list']);
});

test('a list that fails while the bound folder is in order is not put down to that folder', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', marketplaceRoot: writeOldMarketplace(deleted()), behaviour: { marketplaceListFails: true } });
  refusedWith(scenario, scenario.run(), ['Codex could not print its marketplace list']);
});
