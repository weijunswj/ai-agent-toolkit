'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The two refusals a full setup run cannot be brought to in a test, out of the real helper and read the way full
// setup reads them (shownRefusal): Codex is not as it was when setup looks again right before it replaces the plugin,
// and the record of an earlier step is held by another program. Full setup starts the helper only when its own look at
// the plugin fails, and a held record matters only when that look is good.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { shownRefusal } = require('../scripts/setup-core-codex.cjs');
const { setupJournalPath } = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { bindingScenario, describeRun, runSetupWrite, tmpRoot, writeOldMarketplace } = require('./support/fake-codex-cli.cjs');

function shownBy(result) {
  assert.equal(result.status, 1, describeRun(result));
  const shown = shownRefusal(result.stdout)?.message;
  assert.ok(shown, `a full setup run would hide it:\n${describeRun(result)}`);
  assert.ok(result.stderr.startsWith(`FAIL: ${shown.split('\n')[0]}\n`), describeRun(result));
  return shown;
}

for (const [name, atSecondList, words] of [
  ['a setting was saved in the Codex config', () => 'saves', 'Codex or another program saved a setting in the Codex config while setup ran. Run setup again.'],
  ['the marketplace was removed', () => 'removes', "Toolkit's marketplace is no longer bound to this folder."],
  ['the marketplace went to another folder', () => writeOldMarketplace(path.join(tmpRoot(), 'other toolkit')), "Toolkit's marketplace is no longer bound to this folder."],
  ['Codex cannot print its marketplaces any more', () => 'fails', 'Codex could not print its marketplace list.'],
]) {
  test(`right before setup replaces the plugin, ${name}: it stops, says just that, and the next run goes on`, () => {
    const scenario = bindingScenario({ installed: true, installedVersion: '1.0.0', behaviour: { atSecondList: atSecondList() } });
    const shown = shownBy(scenario.run());
    assert.ok(shown.includes('The plugin was not removed or replaced.'), shown);
    assert.ok(shown.includes(words), shown);
    if (name !== 'a setting was saved in the Codex config') assert.doesNotMatch(shown, /saved a setting/);
    assert.deepEqual(scenario.calls(), []);
    const next = scenario.run();
    if (/removed|another folder/.test(name)) assert.match(shownBy(next), /still holds Toolkit state|already bound to a different source/);
    else assert.equal(next.status, 0, describeRun(next));
  });
}

test('a record that another program holds: the file is named, nothing of the error shows, and the next run goes on', () => {
  const scenario = bindingScenario({ installed: true });
  const record = setupJournalPath(scenario.codexHome);
  fs.writeFileSync(record, '{"note":"private words');
  const held = runSetupWrite(scenario.codexHome, scenario.fakeCodex, { preload: 'codex-held-record.cjs' });
  const shown = shownBy(held);
  assert.match(shown, /cannot be read and could not be moved aside\. It stays as it was/);
  assert.match(shown, /Next: close whatever holds the file .*ai-agent-toolkit-setup-journal\.json and run setup again\./);
  assert.doesNotMatch(shown, /EBUSY|private words/);
  assert.equal(fs.readFileSync(record, 'utf8'), '{"note":"private words');
  assert.deepEqual(scenario.calls(), []);
  const next = scenario.run();
  assert.equal(next.status, 0, describeRun(next));
});
