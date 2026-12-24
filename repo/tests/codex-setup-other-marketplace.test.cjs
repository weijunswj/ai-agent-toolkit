'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Codex prints no list while the folder of any marketplace in its config is missing. The helper names that marketplace,
// never its folder, and changes nothing. The same in a full setup run: codex-setup-other-marketplace-full-run.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { CodexSetupRefusal, refusalFrom } = require('../scripts/codex-setup-refusals.cjs');
const { marketplacesWithoutFolder } = require('../scripts/codex-previous-folder.cjs');
const { shownRefusal } = require('../scripts/setup-core-codex.cjs');
const { bindingScenario, describeRun, repoRoot, tmpRoot, writeJson, writeUnfinishedReplacement } = require('./support/fake-codex-cli.cjs');

const PRIVATE = 'private folder';
const at = (name) => path.join(tmpRoot(), PRIVATE, name);
const RULE = 'Codex cannot list its plugins, because the folder of another marketplace in its config is missing or holds no marketplace: ';
const remove = (name) => `\n  codex plugin marketplace remove ${name} --json\n`;
const upgrade = (name) => `\n  codex plugin marketplace upgrade ${name} --json\n`;

const holds = (name, file) => { const folder = at(name); writeJson(path.join(folder, ...file.split('/')), { name, plugins: [] }); return folder; };
const empty = (name) => { const folder = at(name); fs.mkdirSync(folder, { recursive: true }); return folder; };

// The helper's refusal, checked: the one line setup reads says the same, no folder shows, and Codex was not changed.
function refused(scenario, extraArgs) {
  const result = scenario.run(extraArgs);
  const shown = describeRun(result);
  assert.equal(result.status, 1, shown);
  assert.ok(result.stderr.startsWith(`FAIL: ${RULE}`), shown);
  assert.ok(!(result.stdout + result.stderr).includes(PRIVATE), shown);
  assert.equal(`FAIL: ${refusalFrom(result.stdout).message}`, result.stderr.trim());
  assert.deepEqual(scenario.calls(), []);
  assert.equal(fs.readFileSync(scenario.configPath, 'utf8'), scenario.configBefore);
  return result.stderr;
}

// place: how setup tells which marketplace it is. Each input meets it and must be named, with a next step.
for (const [name, options, names, steps] of [
  ['a deleted folder', { others: [{ name: 'my-tools', source: at('tools') }] }, '`my-tools`', [remove('my-tools')]],
  ['an empty folder', { others: [{ name: 'my_tools', source: empty('tools') }] }, '`my_tools`', [remove('my_tools')]],
  ["Codex's own copy of a repository", { others: [{ name: 'fetched-tools' }] }, '`fetched-tools`', [upgrade('fetched-tools')]],
  ['two at once, and one in order', { others: [{ name: 'A1', source: at('a') }, { name: 'fine', source: holds('fine', '.claude-plugin/marketplace.json') }, { name: 'b2' }] }, '`A1`, `b2`', [remove('A1'), upgrade('b2')]],
]) {
  test(`${name} of another marketplace is named, and nothing is changed`, () => {
    const scenario = bindingScenario({ installed: true, staleCache: true, fake: options });
    const said = refused(scenario);
    assert.ok(said.includes(`${RULE}${names}. No marketplace, plugin or cache changes were made.`), said);
    for (const step of steps) assert.ok(said.includes(step), said);
    assert.doesNotMatch(said, /`fine`|unrelated-local/);

    // Each printed command as it stands, and then the next run gets to its end.
    for (const [, args] of said.matchAll(/^ {2}codex (.+)$/gm)) assert.equal(scenario.codex(args.split(' ')).status, 0, args);
    const done = scenario.run();
    assert.equal(done.status, 0, describeRun(done));
  });
}

test('the folder put back, as setup says first, ends in a finished setup', () => {
  const folder = empty('tools');
  const scenario = bindingScenario({ installed: true, staleCache: true, fake: { others: [{ name: 'my-tools', source: folder }] } });
  assert.match(refused(scenario), /Next: put the folder back, or connect the disk it is on, and run setup again\./);
  writeJson(path.join(folder, '.claude-plugin', 'marketplace.json'), { name: 'my-tools', plugins: [] });
  const done = scenario.run();
  assert.equal(done.status, 0, describeRun(done));
});

test("with Toolkit's own folder deleted too, the other one is named first, and the switch does not start", () => {
  const gone = at('toolkit');
  const scenario = bindingScenario({ installed: true, staleCache: true, marketplaceRoot: gone, behaviour: { listsNeedFolder: true }, fake: { others: [{ name: 'my-tools', source: at('tools') }] } });
  refused(scenario);
  refused(scenario, ['--rebind-marketplace-from', gone]);
  assert.equal(scenario.journal(), null);
  assert.equal(scenario.codex(['plugin', 'marketplace', 'remove', 'my-tools', '--json']).status, 0);
  const asks = scenario.run();
  assert.match(asks.stderr, /already bound to a different source/, describeRun(asks));
});

test('a record that an earlier run left open stays as it was', () => {
  const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', fake: { others: [{ name: 'my-tools', source: at('tools') }] },
    prepare: ({ codexHome }) => writeUnfinishedReplacement(codexHome, { from: '0.9.0', to: '1.0.0' }) });
  const before = scenario.journal();
  refused(scenario);
  assert.deepEqual(scenario.journal(), before);
});

test('another failure of a list is not put down to a missing folder', () => {
  // C:/unrelated, in every config of the stand-in, is not there either: Codex does not name it here.
  const scenario = bindingScenario({ installed: true, staleCache: true, behaviour: { marketplaceListFails: true } });
  const result = scenario.run();
  assert.equal(result.status, 1, describeRun(result));
  assert.match(result.stderr, /marketplace-source binding cannot be verified/);
  assert.doesNotMatch(result.stdout + result.stderr, /another marketplace/);
});

test('a config that cannot be read names nothing', () => {
  const scenario = bindingScenario({ installed: true, staleCache: true, fake: { others: [{ name: 'my-tools', source: at('tools') }] } });
  fs.rmSync(scenario.configPath);
  fs.mkdirSync(scenario.configPath);
  const result = scenario.run();
  assert.equal(result.status, 1, describeRun(result));
  assert.doesNotMatch(result.stdout + result.stderr, /another marketplace/);
  assert.deepEqual(scenario.calls(), []);
});

test('which marketplaces have no folder is read from the config and from what Codex said', () => {
  const codexHome = tmpRoot();
  const gone = JSON.stringify(at('gone'));
  const local = (header, source = gone) => `${header}\nsource_type = "local"\nsource = ${source}\n`;
  const read = (configText, said, files) => marketplacesWithoutFolder({ configText, codexHome, except: 'ai-agent-toolkit-local', said }, files);
  const none = { local: [], fetched: [] };
  for (const header of ['[marketplaces.x-1]', '[marketplaces."x-1"]', "[ marketplaces . 'x-1' ] # mine", '  [marketplaces.x-1]\r']) {
    assert.deepEqual(read(local(header), '- `x-1` at C:\\x: bad'), { local: ['x-1'], fetched: [] }, header);
  }
  assert.deepEqual(read(local('[marketplaces.x]', `'${at('gone')}'`), '`x`'), { local: ['x'], fetched: [] });
  for (const file of ['.agents/plugins/marketplace.json', '.agents/plugins/api_marketplace.json', '.claude-plugin/marketplace.json', '.cursor-plugin/marketplace.json']) {
    assert.deepEqual(read(local('[marketplaces.x]', JSON.stringify(holds('x', file))), '`x`'), none, file);
  }
  // Not named by Codex, a longer name, Toolkit's own, Codex's own, a value that cannot be read, no folder in the config.
  assert.deepEqual(read(local('[marketplaces.x]'), 'timed out'), none);
  assert.deepEqual(read(local('[marketplaces.x]'), '- `x-1` at'), none);
  for (const own of ['ai-agent-toolkit-local', 'openai-bundled', 'openai-bundled-alpha', 'openai-primary-runtime']) assert.deepEqual(read(local(`[marketplaces.${own}]`), `\`${own}\``), none);
  assert.deepEqual(read(local('[marketplaces.x]', '"C:\\q"'), '`x`'), none);
  assert.deepEqual(read('[marketplaces.x]\nsource_type = "local"\n', '`x`'), none);
  // A folder this account may not read is as good as missing to Codex.
  const refuses = { statSync() { throw Object.assign(new Error('no'), { code: 'EACCES' }); } };
  assert.deepEqual(read(local('[marketplaces.x]', JSON.stringify(repoRoot)), '`x`', refuses), { local: ['x'], fetched: [] });
});

test('only names that Codex allows go into the words and the commands', () => {
  const given = { local: ['ok', 'a b', 'x"; rm', '$(id)', 5, ''], fetched: 'text', copy_repaired: true };
  const refusal = new CodexSetupRefusal('marketplace-folder-missing', given);
  assert.deepEqual(refusal.facts, { reason_code: 'marketplace-folder-missing', local: ['ok'], fetched: [], copy_repaired: true });
  assert.equal(refusalFrom(JSON.stringify({ ok: false, reason_code: 'marketplace-folder-missing', ...given })), null);
  assert.match(refusal.message, /Setup only wrote the start-up files of the installed copy again/);
  // A name that is itself a key is hidden, and the person fills it in.
  const hidden = shownRefusal(new CodexSetupRefusal('marketplace-folder-missing', { local: [`npm_${'a1'.repeat(18)}`] }).line).message;
  assert.match(hidden, /marketplace remove <hidden> --json[\s\S]*Setup hides part of a name above\. Put its real name where <hidden> stands\.$/);
});
