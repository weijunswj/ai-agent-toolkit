'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup's time limit for a plugin command can run out while a slow `claude plugin list` is still answering (#2249 row
// 21). That read began before the command ended, so it shows the plugin as it was: setup reads the list once more
// before it calls the command failed, or uninstalls a good update. The stand-in's slow list and its command wait for
// each other, so the order is the same on any computer.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { repoRoot, setup, tmpRoot, expectedVersion, runSetup, writeFakeClaude, readFakeClaudeState } = require('./support/claude-plugin-run.cjs');

const LIMIT_MS = 1500;
const POLL_MS = 50;
const OLD = { initialInstalled: true, installedVersion: '2.3.0' };
const NONE = { initialInstalled: false, initialRepoRoot: repoRoot };

// One plugin command through the class setup uses, with the stand-in's `options`.
async function mutate(verb, options) {
  const stateDir = tmpRoot();
  const fake = writeFakeClaude(stateDir, { listOutlastsLimit: 'once', ...options });
  const saved = process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS;
  process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = String(LIMIT_MS); // The stand-in's list reads it too.
  try {
    const outcome = await setup.runClaudeMutationAndVerify(fake, ['plugin', verb, setup.pluginId(), '--scope', 'user'], { repoRoot, deadlineMs: LIMIT_MS, pollMs: POLL_MS });
    return { outcome, lists: listsOf(stateDir) };
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS;
    else process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = saved;
  }
}
// The plugin lists read once a command was at work, in order: each began `before` or `after` that command was done.
const listsOf = (stateDir) => fs.readFileSync(path.join(stateDir, 'lists.log'), 'utf8').trim().split('\n');

// A whole setup run.
function write(options, run = {}) {
  const stateDir = tmpRoot();
  const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: String(LIMIT_MS), CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: String(POLL_MS) };
  const result = runSetup('--write', writeFakeClaude(stateDir, { listOutlastsLimit: 'once', ...options }), [], { env, ...run });
  return { result, state: readFakeClaudeState(stateDir), lists: listsOf(stateDir) };
}

test('an update that landed while a slow plugin list ran past the limit is kept, not uninstalled', () => {
  const { result, state, lists } = write(OLD);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.version, expectedVersion());
  assert.deepEqual(summary.warnings, []);
  assert.deepEqual([state.updateCount, state.uninstallCount, state.installCount], [1, 0, 0]);
  assert.deepEqual(lists.slice(-2), ['before', 'after'], 'one read more, begun after the update ended');
});

test('an install that landed while a slow plugin list ran past the limit is not called failed', () => {
  const { result, state } = write(NONE);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).version, expectedVersion());
  assert.equal(state.installCount, 1);
});

test('an update that landed and then never ends is kept too, with the warning that it did not exit', () => {
  const { result, state } = write({ ...OLD, lingerAfterUpdate: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(JSON.parse(result.stdout).warnings.join('\n'), /plugin update .* did not exit cleanly, but installed-state verification passed/);
  assert.deepEqual([state.uninstallCount, state.installCount], [0, 0]);
});

// The two places the read at the limit decides, and what must still fail there. READ MORE: the last read began before
// the command ended, so one more read may call it installed; right only when that read shows this version turned on and
// whole. NO MORE: the last read began after it ended, so what it showed, or why it could not be read, is the failure.
// `known`: a list begun after the command ended was read. Run on setup as it was before the one more read, no row was
// called installed either; but each row with a slow list was judged on the list from before the change: setup knew no
// state the command left, named 2.3.0 where 2.4.0 had landed, and did not see that the list could no longer be read.
const FAILS = /^claude plugin (?:update|install) .* did not produce a verified install within 1500ms; installed-state verification failed: /;
const ROWS = [
  // [place, input, verb, stand-in, the failure, known]
  ['READ MORE', 'plain: the update ended and changed nothing', 'update', { ...OLD, updateSilentNoop: true }, /expected version .*: 2\.3\.0$/, true],
  ['READ MORE', 'the update landed another old version', 'update', { ...OLD, updatedVersion: '2.4.0' }, /expected version .*: 2\.4\.0$/, true],
  ['READ MORE', 'a second slow list behind the first, for an install that never lands', 'install', { ...NONE, installNeverLands: true, listOutlastsLimit: 'always' }, /is not installed$/, false],
  ['READ MORE', 'the one more read fails', 'update', { ...OLD, failListTimes: 1000 }, /fake transient plugin list failure$/, false],
  ['NO MORE', 'plain: the update ended and changed nothing', 'update', { ...OLD, updateSilentNoop: true, listOutlastsLimit: '' }, /expected version .*: 2\.3\.0$/, true],
  ['NO MORE', 'the update landed another old version', 'update', { ...OLD, updatedVersion: '2.4.0', listOutlastsLimit: '' }, /expected version .*: 2\.4\.0$/, true],
  ['NO MORE', 'the list begun after the update ended is slow too', 'update', { ...OLD, updateSilentNoop: true, listOutlastsLimit: 'always' }, /expected version .*: 2\.3\.0$/, true],
  ['NO MORE', 'the reads after the update fail', 'update', { ...OLD, failListTimes: 1000, listOutlastsLimit: '' }, /fake transient plugin list failure$/, false],
];
for (const [place, input, verb, standIn, failure, known] of ROWS) {
  test(`${place}: ${input}: still not installed`, async () => {
    const { outcome, lists } = await mutate(verb, standIn);
    assert.equal(outcome.ok, false);
    assert.match(outcome.failure, FAILS);
    assert.match(outcome.failure, failure);
    assert.equal(outcome.stateAfterExit !== null, known);
    if (standIn.listOutlastsLimit !== '') assert.equal(lists.filter((began) => began === 'after').length, 1, `read once more, and only once: ${lists}`);
  });
}

for (const [place, listOutlastsLimit] of [['READ MORE', 'once'], ['NO MORE', '']]) test(`${place}: a second command behind it: the reinstall after an update that changed nothing still fails setup when it fails`, () => {
  const { result, state } = write({ ...OLD, updateSilentNoop: true, failInstall: true, listOutlastsLimit }, { reinstallDeadlineMs: 25000 });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /plugin update did not produce a verified current install before its deadline, falling back to uninstall \+ reinstall/);
  assert.match(result.stderr, /^FAIL: claude plugin install .* exited with 1; .*is not installed/m);
  assert.deepEqual([state.updateCount, state.uninstallCount], [1, 1]);
});
