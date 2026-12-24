'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Setup's time limit for a plugin command can run out while a slow `claude plugin list` is still answering. When that
// read began before the command ended it shows the plugin as it was, so setup reads the list once more before it calls
// the command failed, or uninstalls a good update. The stand-in's slow list and its command wait for each other, setup
// waits for the command to be at work, and the slow list says when the limit passes (support/claude-command-clock.cjs),
// so the order is the same however slowly a program starts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const { repoRoot, setup, tmpRoot, expectedVersion, runSetup, writeFakeClaude, readFakeClaudeState } = require('./support/claude-plugin-run.cjs');

const RUN = {
  clock: true,
  timeout: 180000, // only ends a run that hangs
  env: {
    ...process.env,
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '60000', // never waited for: the stand-in says when it has passed
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50',
    CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS: '60000'
  }
};
const OLD = { initialInstalled: true, installedVersion: '2.3.0' };
const NONE = { initialInstalled: false, initialRepoRoot: repoRoot };
const UPDATE = `plugin update ${setup.pluginId()} --scope user`;
const NOT_CLEAN = `claude ${UPDATE} did not exit cleanly, but installed-state verification passed`;

// The plugin lists read once a command was at work, in order: each began `before` the command was done, `after` it, or
// once setup had `seen` it end.
const listsOf = (stateDir) => fs.readFileSync(path.join(stateDir, 'lists.log'), 'utf8').trim().split('\n');

// One plugin command through the class setup uses, in a process of its own, with the stand-in's `options`.
const MUTATE = `require(process.argv[1]).runClaudeMutationAndVerify(process.argv[2], process.argv.slice(4), { repoRoot: process.argv[3] })
  .then((outcome) => process.stdout.write(JSON.stringify(outcome)))`;
function mutate(verb, options) {
  const stateDir = tmpRoot();
  const fake = writeFakeClaude(stateDir, { listOutlastsLimit: 'once', ...options });
  const run = spawnSync(process.execPath, ['--require', path.join(__dirname, 'support', 'claude-command-clock.cjs'), '-e', MUTATE,
    require.resolve('../scripts/setup-claude-toolkit-plugin.cjs'), fake, repoRoot, 'plugin', verb, setup.pluginId(), '--scope', 'user'],
  { encoding: 'utf8', timeout: RUN.timeout, windowsHide: true, env: { ...RUN.env, HOME: stateDir, USERPROFILE: stateDir, CLAUDE_CONFIG_DIR: path.join(stateDir, '.claude'), TOOLKIT_TEST_FAKE_CLAUDE_DIR: stateDir } });
  assert.equal(run.status, 0, `${run.stderr}${run.error || ''}`);
  return { outcome: JSON.parse(run.stdout), lists: listsOf(stateDir) };
}

// A whole setup run.
function write(options) {
  const stateDir = tmpRoot();
  const result = runSetup('--write', writeFakeClaude(stateDir, { listOutlastsLimit: 'once', ...options }), [], RUN);
  return { result, state: readFakeClaudeState(stateDir), lists: listsOf(stateDir) };
}

test('an update that landed while a slow plugin list ran past the limit is kept, not uninstalled', () => {
  const { result, state, lists } = write(OLD);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.version, expectedVersion());
  assert.deepEqual(summary.warnings, []);
  assert.deepEqual([state.updateCount, state.uninstallCount, state.installCount], [1, 0, 0]);
  assert.deepEqual(lists, ['before', 'seen'], 'one read more, begun after setup saw the update end');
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
  assert.deepEqual(JSON.parse(result.stdout).warnings, [NOT_CLEAN]);
  assert.deepEqual([state.uninstallCount, state.installCount], [0, 0]);
});

// The slow list shows the finished change, and the command ends while setup waits for that list. Past the limit setup
// waits no longer for the end, so it must first let that end be seen. CLEAN: the command ended well, so nothing is
// warned. NOT CLEAN: what must still be warned about.
for (const [place, input, verb, standIn, lists] of [
  ['CLEAN', 'an update', 'update', OLD, ['before']],
  ['CLEAN', 'an install', 'install', NONE, ['before']],
  ['NOT CLEAN', 'plain: the update never ends', 'update', { ...OLD, lingerAfterUpdate: true }, ['before']],
  ['NOT CLEAN', 'an install that never ends', 'install', { ...NONE, lingerAfterInstall: true }, ['before']],
  ['NOT CLEAN', 'the update ends with an error after its change', 'update', { ...OLD, exitCodeAfterUpdate: 1 }, ['before']],
  ['NOT CLEAN', 'the slow list fails, and the one more read shows the change of an update that never ends', 'update', { ...OLD, lingerAfterUpdate: true, failListTimes: 1 }, ['before', 'after']],
  ['NOT CLEAN', 'the slow list shows the old plugin, and the update ends with an error after its change', 'update', { ...OLD, exitCodeAfterUpdate: 1, listOutlastsLimit: 'once' }, ['before', 'seen']]
]) test(`${place}: ${input}: a change that landed, seen past the limit`, () => {
  const { outcome, lists: read } = mutate(verb, { listOutlastsLimit: 'landed', ...standIn });
  assert.deepEqual([outcome.ok, outcome.failure], [true, '']);
  assert.equal(outcome.warning, place === 'CLEAN' ? '' : NOT_CLEAN.replace('update', verb));
  assert.deepEqual(read, lists);
});

test('NOT CLEAN: a second command behind one that ended well: the reinstall after an update that changed nothing never ends, and that is still said', () => {
  const { result, state } = write({ ...OLD, updateSilentNoop: true, lingerAfterInstall: true });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(JSON.parse(result.stdout).warnings.includes(NOT_CLEAN.replace('update', 'install')), result.stdout);
  assert.deepEqual([state.updateCount, state.uninstallCount, state.installCount], [1, 1, 1]);
});

// The two places the read at the limit decides, and what must still fail there. READ MORE: the last read began before
// the command ended, so one more read may call it installed; right only when that read shows this version turned on and
// whole. NO MORE: the read that outlasts the limit began after setup saw the command end, so what it showed, or why it
// could not be read, is the failure, and none follows it. `known`: a list begun after the command ended was read.
const LIMIT = /^claude plugin (?:update|install) .* did not produce a verified install within 60000ms; installed-state verification failed: /;
const ERROR = /^claude plugin update .* exited with 1; installed-state verification failed: /;
const ROWS = [
  // [place, input, verb, stand-in, the failure, known]
  ['READ MORE', 'plain: the update ended and changed nothing', 'update', { ...OLD, updateSilentNoop: true }, [LIMIT, /expected version .*: 2\.3\.0$/], true],
  ['READ MORE', 'the update landed another old version', 'update', { ...OLD, updatedVersion: '2.4.0' }, [LIMIT, /expected version .*: 2\.4\.0$/], true],
  ['READ MORE', 'a second slow list behind the first', 'update', { ...OLD, updateSilentNoop: true, listOutlastsLimit: 'always' }, [LIMIT, /expected version .*: 2\.3\.0$/], true],
  ['READ MORE', 'a second slow list behind the first, for an install that never lands or ends', 'install', { ...NONE, installNeverLands: true, listOutlastsLimit: 'always' }, [LIMIT, /is not installed$/], false],
  ['READ MORE', 'the one more read fails', 'update', { ...OLD, failListTimes: 1000 }, [LIMIT, /fake transient plugin list failure$/], false],
  ['READ MORE', 'the update ended with an error', 'update', { ...OLD, failUpdate: true }, [ERROR, /expected version .*: 2\.3\.0$/], true],
  ['NO MORE', 'plain: the update ended and changed nothing', 'update', { ...OLD, updateSilentNoop: true, listOutlastsLimit: 'seen' }, [LIMIT, /expected version .*: 2\.3\.0$/], true],
  ['NO MORE', 'the update landed another old version', 'update', { ...OLD, updatedVersion: '2.4.0', listOutlastsLimit: 'seen' }, [LIMIT, /expected version .*: 2\.4\.0$/], true],
  ['NO MORE', 'the reads after the update fail', 'update', { ...OLD, failListTimes: 1000, listOutlastsLimit: 'seen' }, [LIMIT, /fake transient plugin list failure$/], false],
  ['NO MORE', 'the update ended with an error', 'update', { ...OLD, failUpdate: true, listOutlastsLimit: 'seen' }, [ERROR, /expected version .*: 2\.3\.0$/], true]
];
for (const [place, input, verb, standIn, failures, known] of ROWS) {
  test(`${place}: ${input}: still not installed`, () => {
    const { outcome, lists } = mutate(verb, standIn);
    assert.equal(outcome.ok, false);
    for (const failure of failures) assert.match(outcome.failure, failure);
    assert.equal(outcome.stateAfterExit !== null, known);
    if (place === 'READ MORE') assert.deepEqual(lists, ['before', standIn.installNeverLands ? 'after' : 'seen'], 'one read more, and only one');
    else assert.deepEqual([lists[0], lists.at(-1), lists.filter((began) => began === 'seen').length], ['before', 'seen', 1], `no read after the one that decides: ${lists}`);
  });
}

for (const [place, listOutlastsLimit] of [['READ MORE', 'once'], ['NO MORE', 'seen']]) test(`${place}: a second command behind it: the reinstall after an update that changed nothing still fails setup when it fails`, () => {
  const { result, state } = write({ ...OLD, updateSilentNoop: true, failInstall: true, listOutlastsLimit });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /plugin update did not produce a verified current install before its deadline, falling back to uninstall \+ reinstall/);
  assert.match(result.stderr, /^FAIL: claude plugin install .* exited with 1; .*is not installed/m);
  assert.deepEqual([state.updateCount, state.uninstallCount], [1, 1]);
});
