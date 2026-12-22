'use strict';

// The turn-end owed check's entries about the governance files on this computer
// (repo/scripts/toolkit-owed-check-governance.cjs, run through repo/scripts/toolkit-owed-check-hook.cjs):
// governance rows a table could not read, and the merged programme file behind this Toolkit.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const support = require('./toolkit-governed-fixture-support.cjs');
const { NOW, HOUR, fixture } = require('./support/owed-check-fixture.cjs');

// INT-TK421-1527: governance rows a table on this computer could not read reach the controller at its
// turn end, by repository name, until a read takes them off; other sessions are never stopped for them.
test('O-47 governance rows not read stop a controller turn once, again when the set changes, and end once read', t => {
  const parts = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-parts.cjs'));
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const options = { userHome: fx.home, testOnly: true };
  const save = unread => parts.recordUnread(options, 'repo-id-owed', unread, { repository: fx.repository, now: new Date(NOW - 2 * HOUR) });
  save([{ key: 'protection', why: 'the GitHub CLI could not run' }, { key: 'workflows', why: 'the merged commit could not be read here' }]);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.match(first.output.reason, /Governance rows Toolkit could not read \(1\):\n- Branch protection and rulesets, Cloud workflows on toolkit-test-fixture\/owed: the GitHub CLI could not run; the merged commit could not be read here \(since 2026-11-23T10:00Z\)/);
  // The installed copy's command, never a path inside one repository.
  assert.match(first.output.reason, /Find out why and fix it yourself [^]*then run node "[^"]+toolkit-governance\.cjs" setup to read them again; ask the owner only for a step that is truly theirs/);
  assert.doesNotMatch(first.output.reason, /node repo\/scripts\/toolkit-governance\.cjs setup/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same rows again are silent');
  save([{ key: 'workflows', why: 'the merged commit could not be read here' }]);
  assert.equal(fx.run().outcome, 'BLOCK', 'a changed set stops the turn again');
  save([]);
  assert.equal(fx.run().outcome, 'NOTHING_OWED', 'read rows end the entry');
  // A session that is not the controller's is never stopped for them.
  save([{ key: 'store', why: 'GitHub did not answer for it' }]);
  const other = fixture(t).writeTranscript().desktop().net([]);
  parts.recordUnread({ userHome: other.home, testOnly: true }, 'repo-id-owed', [{ key: 'store', why: 'GitHub did not answer for it' }], { repository: other.repository });
  assert.equal(other.run().output, null);
});

// The merged programme file as this computer's cache holds it, version 2 with governance on.
function behindFixture(t, extra) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const text = `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: fx.repository, governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }], store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
    required_checks: ['validate'], task_prs: { auto_merge: 'off', merge_train: 'off' }, dependency_updates: { auto_merge: 'off', github_actions: 'owner' }, ...extra }, null, 2)}\n`;
  support.recordMerged(fx.work, { home: fx.home, text });
  return fx;
}
const behindLine = reason => reason.split('\n').find(line => line.startsWith('- the merged programme file is behind'));

test('O-49 the programme file behind this Toolkit by a patch or a minor stops a controller turn once per release, with the update to open', t => {
  // Versions at or below this copy's own: a programme file asking for a newer Toolkit is never read here.
  for (const [min, running] of [['3.207.0', '3.207.1'], ['3.206.0', '3.207.0']]) {
    const fx = behindFixture(t, { min_toolkit: min });
    fx.deps.runningVersion = running;
    const first = fx.run();
    assert.equal(first.outcome, 'BLOCK', `${min} under ${running}`);
    assert.match(first.output.reason, /Programme file behind this Toolkit \(1\):/);
    // Above the setup hold release already, so the words do not claim the update starts the hold.
    assert.equal(behindLine(first.output.reason), `- the merged programme file is behind Toolkit ${running}: the update sets min_toolkit to ${running} (now ${min})`);
    assert.match(first.output.reason, /toolkit-governance\.cjs" programme-update prepares it/);
    // Shown once: the same release stays quiet, nothing stored about it beyond this chat's shown list.
    assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
    // A later release lists it again.
    fx.deps.runningVersion = running.replace(/\d+$/, n => String(Number(n) + 1));
    assert.equal(fx.run().outcome, 'BLOCK');
  }
});

test('O-49b an old min_toolkit (3.208.0) is behind the newest release older copies must update to; Dependabot behind the auto-merge answer is named too', t => {
  const { TOOLKIT_VERSION } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-version.cjs'));
  const needed = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-readers-first.cjs')).neededRelease(TOOLKIT_VERSION);
  const old = behindFixture(t, { min_toolkit: '3.208.0' }).run();
  assert.equal(old.outcome, 'BLOCK');
  assert.ok(behindLine(old.output.reason).includes(`sets min_toolkit to ${needed} (now 3.208.0)`), old.output.reason);
  const fx = behindFixture(t, { min_toolkit: '3.208.0', task_prs: { auto_merge: 'after-gates', merge_train: 'on' }, dependency_updates: undefined });
  fx.deps.runningVersion = '3.208.0';
  const dependabot = fx.run();
  assert.equal(dependabot.outcome, 'BLOCK');
  assert.match(behindLine(dependabot.output.reason), /the update sets Dependabot auto-merge on, as your auto-merge answer covers Dependabot too$/);
});

// #1546 row 32 (INT-TK421-1542, 1549): the turn-end check raises min_toolkit only to the newest release
// whose CHANGELOG entry says older copies must update, so plain releases after it stop no turn. Red on
// the base: a file at the flagged release was behind every plain release after it.
test('O-49e a programme file at the newest release older copies must update to stops no turn; one below it names that release', t => {
  const readers = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-readers-first.cjs'));
  const entry = (version, flagged) => `## ${version}\n\n### Fixed\n\n- **Fix ${version}:** words.\n${flagged ? '\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** it adds the finding code `X_CODE`.\n' : ''}\n`;
  const changelogText = `# Changelog\n\n${entry('3.207.2', false)}${entry('3.207.1', false)}${entry('3.207.0', true)}${entry('3.206.0', false)}`;
  const withFlag = (fx, running) => Object.assign(fx.deps, { runningVersion: running, neededRelease: version => readers.neededRelease(version, { changelogText }) });
  for (const running of ['3.207.0', '3.207.1', '3.207.2']) {
    const fx = behindFixture(t, { min_toolkit: '3.207.0' });
    withFlag(fx, running);
    assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, `at the flagged release under ${running}`);
  }
  const below = behindFixture(t, { min_toolkit: '3.206.0' });
  withFlag(below, '3.207.2');
  const first = below.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.equal(behindLine(first.output.reason), '- the merged programme file is behind Toolkit 3.207.0 (the newest release older copies must update to; this copy is 3.207.2): the update sets min_toolkit to 3.207.0 (now 3.206.0)');
  // A plain release after it names the same update: the same entry, so it stays quiet.
  withFlag(below, '3.207.3');
  assert.deepEqual(below.run(), { outcome: 'SHOWN', output: null });
  // This copy's own CHANGELOG by default: a file at its newest flagged release stops no turn.
  const own = behindFixture(t, { min_toolkit: readers.neededRelease(require(path.join(ROOT, 'repo', 'scripts', 'toolkit-version.cjs')).TOOLKIT_VERSION) });
  assert.deepEqual(own.run(), { outcome: 'NOTHING_OWED', output: null });
});

test('O-49c a programme file at this release, newer than it, with no min_toolkit, or not here at all lists nothing', t => {
  for (const extra of [{ min_toolkit: '3.207.0' }, { min_toolkit: '3.208.0' }, {}]) {
    const fx = behindFixture(t, extra);
    fx.deps.runningVersion = '3.207.0';
    assert.deepEqual(fx.run(), { outcome: 'NOTHING_OWED', output: null }, JSON.stringify(extra));
  }
  // No merged programme file on this computer (never read here).
  const none = fixture(t).controller().writeTranscript().desktop().net([]);
  none.deps.mergedBindingRead = () => ({ binding: null, fresh: false, refresh_error: null, status: 'unknown' });
  none.deps.runningVersion = '3.207.0';
  assert.deepEqual(none.run(), { outcome: 'NOTHING_OWED', output: null });
  // A session that is not the controller's is never stopped for it.
  const worker = behindFixture(t, { min_toolkit: '3.206.0' }).brief('Do the task.');
  worker.rows = worker.rows.filter(row => row.type === 'user' && typeof row.message.content === 'string');
  worker.writeTranscript();
  worker.deps.runningVersion = '3.207.0';
  assert.equal(worker.run().outcome, 'NOT_CONTROLLER');
});

test('O-49d an auto-merge answer never given is the owner\'s: asked once, never put in the update', t => {
  const fx = behindFixture(t, { min_toolkit: '3.207.0', task_prs: undefined, dependency_updates: undefined });
  fx.deps.runningVersion = '3.207.0';
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.match(first.output.reason, /Programme file behind this Toolkit \(1\):\n- the merged programme file holds no auto-merge answer: ask the owner once, on or off\n/);
  assert.match(first.output.reason, /For an answer never given, ask the owner once, in plain words, and pass their answer to node "[^"]+toolkit-governance\.cjs" setup\./);
  // Row 29 (owner pick A): a raise alone lands under task auto-merge; any other update keeps the card.
  assert.match(first.output.reason, /with task auto-merge on, one that only raises min_toolkit lands once its checks pass \(programme-update brings one behind main up to date first and says so; it is not ready until its checks pass at the new head\), only after the eligibility check it names, run alone for that exact head, exits 0, with one notice to the owner after, and any other goes to the owner's merge card\. For an answer/);
  assert.equal(behindLine(first.output.reason), undefined, 'nothing derived, so no update');
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  // Behind too: both entries, the update first.
  const both = behindFixture(t, { min_toolkit: '3.206.0', task_prs: undefined, dependency_updates: undefined });
  both.deps.runningVersion = '3.207.0';
  assert.match(both.run().output.reason, /Programme file behind this Toolkit \(2\):\n- the merged programme file is behind Toolkit 3\.207\.0: the update sets min_toolkit to 3\.207\.0 \(now 3\.206\.0\)[^\n]*\n- the merged programme file holds no auto-merge answer/);
});

// #1808 row 132 (SQAG takeover review B3, INT-TK421-1767): an item the governance table hands to the
// controller ("1.5 Branch protection and rulesets: your controller, task #605") was only text, so the
// controller read it and moved on. Each is a turn-end owed item naming its task until the table reads
// that row current; a row the table could not read keeps its item. Red on main: nothing saved or listed.
test('O-50 governance items for your controller stop a controller turn, naming the task, until the table reads them current', t => {
  const parts = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-parts.cjs'));
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const options = { userHome: fx.home, testOnly: true };
  const save = (owed, unread = []) => parts.recordOwed(options, 'repo-id-owed', owed, { repository: fx.repository, unread, now: new Date(NOW - 2 * HOUR) });
  save([{ label: '1.5 Branch protection and rulesets', who: 'your controller, task #605' }, { label: 'Programme file', who: 'your controller, in a pull request' }]);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK');
  assert.match(first.output.reason, /Governance items for your controller \(2\):\n- 1\.5 Branch protection and rulesets on toolkit-test-fixture\/owed: your controller, task #605\n- Programme file on toolkit-test-fixture\/owed: your controller, in a pull request\n/);
  assert.match(first.output.reason, /yours, not the owner's: work the task each names[^]*toolkit-governance\.cjs" setup/);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same items again are silent');
  // The row cannot be read now: its item stays, since a read that failed never says it is current.
  save([], ['1.5 Branch protection and rulesets']);
  assert.equal(parts.owedOf(options, fx.repository).owed.length, 1);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null });
  // Read current: the item ends.
  save([]);
  assert.equal(parts.owedOf(options, fx.repository), null);
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
  // A session that is not the controller's is never stopped for them.
  const other = fixture(t).writeTranscript().desktop().net([]);
  parts.recordOwed({ userHome: other.home, testOnly: true }, 'repo-id-owed', [{ label: '1.5 Branch protection and rulesets', who: 'your controller, task #605' }], { repository: other.repository });
  assert.equal(other.run().output, null);
});
