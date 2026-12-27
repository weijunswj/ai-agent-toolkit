'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// On a full disk what a step says is lost, while the step ends as if all was said. Whoever started it is told so, with
// the step's exit code, and a finished step stays finished. Real programs, with a stand-in for the disk
// (support/full-disk.cjs). One row per input, on main as here: `WORDS` for the starter, `CALLERS` for who uses it.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { diskHas } = require('./support/full-disk.cjs');
const { loadPrivate } = require('./support/toolkit-fetch-race-fixture.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { runToEnd } = require('../scripts/toolkit-run-to-end.cjs');
const core = require('../scripts/setup-toolkit-core.cjs');

const RUN_TO_END = require.resolve('../scripts/toolkit-run-to-end.cjs');
const MISSING = /but some or all of what it said may be missing: the disk with the temp folder could not keep it \(ENOSPC\)\./;
const ENDED = (code) => new RegExp(`It ended with exit code ${code}, ${MISSING.source}`);

function world(t, room = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-words-'));
  t.after(() => removeTempFolder(root, { timeoutMs: 60000 }));
  const file = (name, text) => { const at = path.join(root, name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); return at; };
  const runs = path.join(root, 'runs');
  // A step that keeps count of its runs, says `says` and ends with `code`.
  const step = (name, says, code = 0) => file(name, `require('node:fs').appendFileSync(${JSON.stringify(runs)}, 'ran '); console.log(${JSON.stringify(says)}); process.exitCode = ${code};`);
  const warned = [];
  for (const way of ['warn', 'error']) t.mock.method(console, way, (...text) => { warned.push(text.join(' ')); });
  t.mock.method(console, 'log', () => {});
  if (room !== null) diskHas(t, room);
  return { root, file, step, ran: () => fs.readFileSync(runs, 'utf8'), told: () => warned.join('\n') };
}

// ---- the starter -------------------------------------------------------------------------------------------------

const LONG = '0123456789'.repeat(1000);
const node = (text, options, more) => () => runToEnd(process.execPath, ['-e', text], options, more);
const WORDS = [
  ['it finished', 'nothing it said fitted', 0, node("console.log('ACTION: something is wrong')"), [0, '', ENDED(0)]],
  ['it finished', 'its output is cut partway', 4096, node(`console.log('${LONG}')`), [0, LONG.slice(0, 4096), ENDED(0)]],
  ['it finished', 'only its error output is lost', 20, node(`console.log('done'); console.error('${LONG}')`), [0, 'done\n', ENDED(0)]],
  ['it finished', 'it ends as the updater does', 0, node(`console.log('ACTION'); require(${JSON.stringify(RUN_TO_END)}).exitWhenWritten(0);`), [0, '', ENDED(0)]],
  ['it finished', 'it said nothing, which nobody can tell from lost words', 0, node('1'), [0, '', ENDED(0)]],
  ['it finished', 'all it said fitted, with little room behind it', 4096, node("console.log('all of it')"), [0, 'all of it\n', ENDED(0)]],
  ['it did not finish', 'it fails, and its reason is lost', 0, node("console.error('why'); process.exitCode = 3;"), [3, '', ENDED(3)]],
  ['it did not finish', 'it is stopped at its limit', 0, node("console.log('partly'); setInterval(() => {}, 1000);", { timeout: 3000 }), [null, '', new RegExp(`^It was stopped, ${MISSING.source}`)]],
  ['nothing is missing', 'a disk with room', 1 << 21, node("console.log('all of it')"), [0, 'all of it\n', /^$/]],
  ['nothing is missing', 'through pipes, on a full disk', 0, node("console.log('all of it')", { readOnly: true }), [0, 'all of it\n', /^$/]],
  ['nothing is missing', 'no folder for the files, so through pipes', 0, node("console.log('all of it')", {}, { files: null }), [0, 'all of it\n', /^$/]],
];
for (const [place, input, room, run, [status, stdout, missing]] of WORDS) {
  test(`the starter, ${place} | ${input}`, (t) => {
    world(t, room);
    const result = run();
    assert.deepEqual([result.status, result.stdout], [status, stdout]);
    assert.match(result.wordsMissing ?? '', missing);
  });
}

test('the starter, it finished | its output cannot be read back', (t) => {
  world(t, null);
  const read = t.mock.method(fs, 'readSync', () => { throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); });
  const result = node("console.log('done')")();
  read.mock.restore();
  assert.deepEqual([result.status, result.stdout], [0, '']);
  assert.match(String(result.wordsMissing), /^It ended with exit code 0, but .*\(EIO\)\.$/);
});

test('the starter | a program that is not there is told as before', (t) => {
  const f = world(t);
  const result = runToEnd(path.join(f.root, 'gone'), []);
  assert.deepEqual([result.error.code, result.wordsMissing ?? ''], ['ENOENT', '']);
});

// The system itself refuses here: the shell lets no file grow over a few KiB. Node.js ends well all the same.
test('the starter | the system itself has no more room for the file', { skip: process.platform === 'win32' && 'Windows has no such limit' }, (t) => {
  const f = world(t, null);
  const starter = f.file('starter.cjs', `const run = require(${JSON.stringify(RUN_TO_END)}).runToEnd(process.execPath, ['-e', "console.log('0123456789'.repeat(10000))"]); process.stdout.write(JSON.stringify([run.status, run.stdout.length, run.wordsMissing]));`);
  const limited = f.file('limited.sh', 'ulimit -f 4 && exec "$1" "$2"\n');
  const shell = spawnSync('sh', [limited, process.execPath, starter], { encoding: 'utf8' });
  assert.equal(shell.status, 0, shell.stderr);
  const [status, length, missing] = JSON.parse(shell.stdout);
  assert.equal(status, 0);
  assert.ok(length > 0 && length < 100000, `${length} characters came`);
  assert.match(String(missing), /^It ended with exit code 0, but some or all of what it said may be missing/);
});

// Why the exit code of git is enough for the many answers read from it: it does not end well with an answer it lost.
test('git says by its exit code that its answer found no room', { skip: !fs.existsSync('/dev/full') && 'needs /dev/full' }, () => {
  const full = fs.openSync('/dev/full', 'w');
  try {
    const run = (args) => spawnSync('git', args, { cwd: __dirname, stdio: ['ignore', full, 'pipe'], encoding: 'utf8' });
    assert.notEqual(run(['rev-parse', 'HEAD']).status, 0);
    assert.notEqual(run(['ls-files']).status, 0);
  } finally { fs.closeSync(full); }
});

// ---- who starts a program and reads what it said -------------------------------------------------------------------

const setupStep = (f, script, options) => core.runCommand('git clone https://me:hunter2@example.test/x', process.execPath, [script], { capture: true, quiet: true, ...options });
const phase = (f, script, name, more) => loadPrivate('setup-toolkit-core.cjs', ['runNativePluginJsonPhase']).runNativePluginJsonPhase({ platform: 'Claude', phase: name, label: 'the plugin step', args: [script], cwd: f.root, timeout: 60000, ...more });
const bridge = (names, given) => loadPrivate('toolkit-local-bridge.cjs', names, given);
const plugin = (t, f, name) => { const before = process.env[name]; process.env[name] = f.root; t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; }); };
// Setup's look at the Claude plugin it keeps, with `script` as that look.
function keptPlugin(f, script) {
  const { defineClaudeSetup } = require('../scripts/setup-core-claude.cjs');
  return defineClaudeSetup({
    claudeSetupBudgets: () => ({ verify: 60000 }), nodeScriptArgs: () => [script], runCommand: core.runCommand,
    ...loadPrivate('setup-toolkit-core.cjs', ['parseJsonFromOutput', 'unknown']), readJsonFile: (file) => JSON.parse(fs.readFileSync(file, 'utf8')), expectedToolkitVersion: () => '1.0.0',
  }).verifyCurrentClaudeNativeEnforcement({ repoRoot: path.resolve(__dirname, '..', '..') });
}
// A stand-in Codex that gives `says` when asked whether it can load its settings.
const codexSays = (f, says) => f.file('codex.cjs', `require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') console.log(JSON.stringify({ id, result: {} }));
  if (method === 'config/read') console.log(JSON.stringify({ id, ${says} }));
});`);
const HELPER = 'repo/scripts/setup-codex-toolkit-plugin.cjs';
// The updater's refresh of the Codex copy, in a Toolkit folder whose helper is the test's own.
function refresh(t, f, helper) {
  f.file(HELPER, helper);
  plugin(t, f, 'PLUGIN_ROOT');
  const { refreshCodexNativePluginCacheFromRepo } = bridge(['refreshCodexNativePluginCacheFromRepo'], (name, localRequire) => (name === './setup-codex-toolkit-plugin.cjs'
    ? { ...localRequire(name), verifyInstalledCacheFreshness: (root) => (path.basename(root) === 'new' ? [] : ['an old file']) } : localRequire(name)));
  return refreshCodexNativePluginCacheFromRepo({ args: { hook: true, syncSource: 'codex-plugin' }, state: { repo_path: f.root, codex_plugin_auto_refresh_enabled: true }, repoPath: f.root });
}
const helper = (f, verified, codes = {}) => `require('node:fs').appendFileSync(${JSON.stringify(path.join(f.root, 'runs'))}, process.argv[2] + ' ');
  console.log(process.argv[2] === '--write' ? '{ "ok": true, "cache_root": "new" }' : ${JSON.stringify(verified)}); process.exitCode = ${JSON.stringify(codes)}[process.argv[2]] || 0;`;

const CALLERS = [
  ['setup, a step', 'it finished: it stays finished, and setup says what is missing', (t, f) => {
    assert.equal(setupStep(f, f.step('step.cjs', 'done')).status, 0);
    assert.match(f.told(), new RegExp(`^WARNING: git clone \\S+: ${ENDED(0).source}`));
    assert.doesNotMatch(f.told(), /hunter2/);
    assert.equal(f.ran(), 'ran ');
  }],
  ['setup, a step', 'it failed, and its reason is lost', (t, f) => {
    assert.throws(() => setupStep(f, f.step('step.cjs', 'why', 3)), /failed with exit code 3/);
    assert.match(f.told(), ENDED(3));
  }],
  ['setup, a step', 'it may fail, and it did: its exit code comes back', (t, f) => {
    assert.equal(setupStep(f, f.step('step.cjs', 'why', 3), { allowFailure: true }).status, 3);
    assert.match(f.told(), ENDED(3));
  }],
  ['setup, a step', 'it is stopped at its limit: that is never read as finished', (t, f) => {
    assert.throws(() => setupStep(f, f.file('step.cjs', "console.log('partly'); setInterval(() => {}, 1000);"), { timeout: 3000 }), /ran out of time after 3 seconds/);
  }],
  ['setup, a plugin write', 'it finished: setup goes on to the check behind it', (t, f) => {
    assert.deepEqual(phase(f, f.step('write.cjs', '{ "ok": true }'), 'mutation'), {});
    assert.match(f.told(), ENDED(0));
    assert.equal(f.ran(), 'ran ');
  }],
  ['setup, a plugin write', 'it failed: that is never read as finished', (t, f) => {
    assert.throws(() => phase(f, f.step('write.cjs', '{ "ok": false }', 1), 'mutation'), /mutation failed \(exit code 1\)/);
    assert.match(f.told(), ENDED(1));
  }],
  ['setup, a plugin write', 'its lost answer was a no: the check behind it tells', (t, f) => {
    assert.deepEqual(phase(f, f.step('write.cjs', '{ "ok": false }'), 'mutation'), {});
    process.env.FULL_DISK_ROOM = String(1 << 21); // the disk has room again; a second diskHas would leave this one's 0 behind
    assert.throws(() => phase(f, f.step('check.cjs', '{ "ok": false }'), 'verification'), /verification returned invalid structured status/);
  }],
  ['setup, a plugin write', 'its answer is cut partway', (t, f) => {
    assert.deepEqual(phase(f, f.step('write.cjs', '{ "ok": true, "action": "installed" }'), 'mutation'), {});
    assert.match(f.told(), ENDED(0));
  }, 15],
  ['setup, a plugin check', 'its answer is cut partway', (t, f) => {
    assert.throws(() => phase(f, f.step('check.cjs', '{ "ok": true, "current": false }'), 'verification'), ENDED(0));
  }, 15],
  ['setup, a plugin check', 'its answer is lost: that is never read as current', (t, f) => {
    assert.throws(() => phase(f, f.step('check.cjs', '{ "ok": true }'), 'verification'), new RegExp(`gave no answer that can be read. ${ENDED(0).source} Make room`));
  }],
  ['setup, a plugin check', 'it failed, and its answer is lost', (t, f) => {
    assert.throws(() => phase(f, f.step('check.cjs', '{ "ok": true }', 1), 'verification'), /verification failed \(exit code 1\)/);
    assert.match(f.told(), ENDED(1));
  }],
  ['setup, a plugin check', 'the check before the write', (t, f) => {
    assert.throws(() => phase(f, f.step('check.cjs', '{ "ok": true }'), 'verification', { allowRefreshRequired: true }), ENDED(0));
  }],
  ...[['its answer is lost: that is never read as fresh', '{ "ok": true, "current": true }', 0],
    ['its answer was that the plugin is old, and that is lost', '{ "ok": true, "current": false, "registration_current": false }', 0],
    ['its answer is cut partway', '{ "ok": true, "current": false }', 15],
  ].map(([input, says, room]) => ['setup, the kept Claude plugin', input, (t, f) => {
    const answer = keptPlugin(f, f.step('check.cjs', says));
    assert.deepEqual([answer.status, answer.current], ['invalid', false]);
    assert.match(answer.detail, new RegExp(`^The check of the Claude Code plugin gave no answer that can be read. ${ENDED(0).source}$`));
  }, room]),
  // Only the check's own yes or no is an answer, on a disk with room too.
  ...[['it says nothing', ''], ['it says something else', 'all is well'], ['an answer without a word in it', '{}'],
    ['a yes that names nothing', '{ "ok": true }'], ['a yes without the registration', '{ "ok": true, "current": true }'],
    ['a yes without the running copy', '{ "ok": true, "registration_current": true }'], ['a no', '{ "ok": false, "current": true, "registration_current": true }'],
    ['a yes in words', '{ "ok": true, "current": "yes", "registration_current": "yes" }'],
    ['it ends as for an old registration, and says nothing', '', 3],
  ].map(([input, says, code = 0]) => ['setup, the kept Claude plugin: no answer is never read as fresh', input, (t, f) => {
    const answer = keptPlugin(f, f.step('check.cjs', says, code));
    assert.deepEqual([answer.status, answer.current, answer.detail], ['invalid', false, 'The check of the Claude Code plugin gave no answer that can be read.']);
  }, 1 << 21]),
  ...[['fresh', '{ "ok": true, "current": true, "registration_current": true, "registered_version": "1.0.0" }', 0, 'already fresh', 1 << 21],
    ['an old registration', '{ "ok": true, "current": true, "registration_current": false }', 3, 'registration stale', 1 << 21],
    ['not the copy that runs', '{ "ok": true, "current": false, "registration_current": true }', 0, 'install not verified', 1 << 21],
    ['fresh, and the disk is full right after it', '{ "ok": true, "current": true, "registration_current": true }', 0, 'already fresh', 400],
  ].map(([input, says, code, right, room]) => ['setup, the kept Claude plugin: an answer is taken as it is', input, (t, f) => {
    const answer = keptPlugin(f, f.step('check.cjs', says, code));
    assert.equal(answer.status, right, answer.detail);
    assert.match(answer.registration_line, right === 'registration stale' ? /stale/ : /current/);
  }, room]),
  ['setup, the kept Claude plugin', 'the check failed, and its reason is lost', (t, f) => {
    const answer = keptPlugin(f, f.step('check.cjs', 'why', 1));
    assert.deepEqual([answer.status, answer.current], ['needs-review', false]);
    assert.match(f.told(), ENDED(1));
  }],
  ['setup, the Codex settings check', 'its answer cannot be read back', (t, f) => {
    const { CodexConfigLoadCheck } = require('../scripts/codex-config-load-check.cjs');
    const config = f.file('.codex/config.toml', '');
    const read = t.mock.method(fs, 'readSync', () => { throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); });
    const answer = new CodexConfigLoadCheck({ codexCommand: codexSays(f, 'result: { config: {} }') }).probe(config);
    read.mock.restore();
    assert.equal(answer.status, 'unverified');
    assert.match(answer.detail, /It ended with exit code 0, but .*\(EIO\)\.$/);
  }, 1 << 21],
  ...[['Codex took the settings, and that is lost', 'result: { config: {} }', 0],
    ['Codex refused the settings, and that is lost: never read as taken', "error: { message: 'agents.max_threads must be at least 1' }", 0],
    ['Codex refused the settings, and its answer is cut partway', "error: { message: 'agents.max_threads must be at least 1' }", 12],
  ].map(([input, says, room]) => ['setup, the Codex settings check', input, (t, f) => {
    const { CodexConfigLoadCheck } = require('../scripts/codex-config-load-check.cjs');
    const answer = new CodexConfigLoadCheck({ codexCommand: codexSays(f, says) }).probe(f.file('.codex/config.toml', ''));
    assert.equal(answer.status, 'unverified');
    assert.match(answer.detail, MISSING);
  }, room]),
  ['setup, the Codex settings check', 'its answer is lost', (t, f) => {
    const { CodexConfigLoadCheck } = require('../scripts/codex-config-load-check.cjs');
    const answer = new CodexConfigLoadCheck({ codexCommand: path.join(f.root, 'gone') }).probe(f.file('.codex/config.toml', ''));
    assert.equal(answer.status, 'unverified');
    assert.match(answer.detail, new RegExp(`^Codex config check: not verified. ${ENDED(1).source}`));
  }],
  ['setup, the test launch of the agent hook', 'its refusal is lost', (t, f) => {
    const { agentHookSelfTest } = loadPrivate('setup-claude-toolkit-plugin.cjs', ['agentHookSelfTest']);
    f.step('repo/scripts/toolkit-claude-agent-hook.cjs', JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny' } }));
    const answer = agentHookSelfTest(f.root);
    assert.equal(answer.ok, false);
    assert.match(answer.reason, new RegExp(`to a test launch could not be read, so setup cannot show it works. ${ENDED(0).source}`));
  }],

  ['setup, the test launch of the agent hook', 'it did not refuse, and that is lost', (t, f) => {
    const { agentHookSelfTest } = loadPrivate('setup-claude-toolkit-plugin.cjs', ['agentHookSelfTest']);
    f.step('repo/scripts/toolkit-claude-agent-hook.cjs', '{}');
    assert.equal(agentHookSelfTest(f.root).ok, false);
  }],

  ['setup, the test launch of the agent hook', 'its refusal is cut partway', (t, f) => {
    const { agentHookSelfTest } = loadPrivate('setup-claude-toolkit-plugin.cjs', ['agentHookSelfTest']);
    f.step('repo/scripts/toolkit-claude-agent-hook.cjs', JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny' } }));
    const answer = agentHookSelfTest(f.root);
    assert.equal(answer.ok, false);
    assert.match(answer.reason, ENDED(0));
  }, 30],
  ['setup, the test launch of the agent hook', 'it failed, and its refusal is lost', (t, f) => {
    const { agentHookSelfTest } = loadPrivate('setup-claude-toolkit-plugin.cjs', ['agentHookSelfTest']);
    f.step('repo/scripts/toolkit-claude-agent-hook.cjs', JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny' } }), 1);
    const answer = agentHookSelfTest(f.root);
    assert.equal(answer.ok, false);
    assert.match(answer.reason, ENDED(1));
  }],

  ['the updater, a step', 'its output is cut partway: what came is kept', (t, f) => {
    const result = bridge(['runCommand']).runCommand(process.execPath, [f.step('step.cjs', 'done and more')]);
    assert.deepEqual([result.ok, result.stdout], [true, 'done']);
    assert.match(f.told(), ENDED(0));
  }, 4],
  ['the updater, a step', 'it is stopped at its limit: that is never read as finished', (t, f) => {
    const result = bridge(['runCommand']).runCommand(process.execPath, [f.file('step.cjs', "console.log('partly'); setInterval(() => {}, 1000);")], { timeout: 3000 });
    assert.deepEqual([result.ok, result.outOfTime], [false, true]);
    assert.match(f.told(), /It was stopped, but some or all/);
  }],
  ['the updater, a step', 'it finished: it stays finished, and the updater says what is missing', (t, f) => {
    const result = bridge(['runCommand']).runCommand(process.execPath, [f.step('step.cjs', 'done')]);
    assert.deepEqual([result.ok, result.status, result.error], [true, 0, '']);
    assert.match(f.told(), new RegExp(`^Toolkit warning: node step.cjs: ${ENDED(0).source}$`));
  }],
  ['the updater, a step', 'it failed: its reason says that words are missing', (t, f) => {
    const { runCommand, commandOutput, saidReason } = bridge(['runCommand', 'commandOutput', 'saidReason']);
    const result = runCommand(process.execPath, [f.step('step.cjs', 'why', 3)]);
    assert.equal(result.ok, false);
    for (const said of [commandOutput(result), saidReason(result)]) assert.match(said, ENDED(3));
  }],
  ['the updater, the refresh of the Codex copy', 'the helper finished: it is not run again, and a look tells what is installed', (t, f) => {
    const answer = refresh(t, f, helper(f, '{ "ok": true, "cache_root": "new", "version": "1.0.0" }'));
    assert.deepEqual([answer.status, answer.installed_version], ['refreshed', '1.0.0']);
    assert.equal(f.ran(), '--write --verify ');
  }],
  ['the updater, the refresh of the Codex copy', 'the look finds no good copy: that is never read as refreshed', (t, f) => {
    const answer = refresh(t, f, helper(f, '{ "ok": false }'));
    assert.equal(answer.status, 'refresh-failed');
    assert.match(answer.errors[0], new RegExp(`without reporting the installed cache folder ${ENDED(0).source}`));
  }],
  ['the updater, the refresh of the Codex copy', 'the look finds the old copy', (t, f) => {
    const answer = refresh(t, f, helper(f, '{ "ok": true, "cache_root": "old" }'));
    assert.deepEqual([answer.status, answer.kind], ['refresh-failed', 'copy-still-old']);
  }],
  ['the updater, the refresh of the Codex copy', 'the look itself fails, whatever it says', (t, f) => {
    assert.equal(refresh(t, f, helper(f, '{ "ok": true, "cache_root": "new" }', { '--verify': 1 })).status, 'refresh-failed');
  }],
  ['the updater, the refresh of the Codex copy', 'the write failed: no look makes it refreshed', (t, f) => {
    const answer = refresh(t, f, helper(f, '{ "ok": true, "cache_root": "new" }', { '--write': 1 }));
    assert.deepEqual([answer.status, answer.kind, f.ran()], ['refresh-failed', 'helper-failed', '--write ']);
    assert.match(answer.errors[0], ENDED(1));
  }],
  ['the updater, the install check', 'its answer is cut partway, and it failed', (t, f) => {
    plugin(t, f, 'CLAUDE_PLUGIN_ROOT');
    f.step('repo/scripts/toolkit-install-health.cjs', '{ "status": "ok", "checks": [] }', 1);
    const answer = bridge(['sessionStartInstallCheck']).sessionStartInstallCheck({ hook: true, syncSource: 'claude-plugin' }, path.join(f.root, 'hub'));
    assert.equal(answer.status, 'action-required');
    assert.match(answer.actions[0], ENDED(1));
  }, 18],
  ...[['a problem that it found is lost', '{ "status": "action-required", "actions": ["Run setup toolkit"] }', 0, 0],
    ['a problem that it found is cut partway', '{ "status": "action-required", "actions": ["Run setup toolkit"] }', 0, 40],
  ].map(([input, says, code, room]) => ['the updater, the install check', input, (t, f) => {
    plugin(t, f, 'CLAUDE_PLUGIN_ROOT');
    f.step('repo/scripts/toolkit-install-health.cjs', says, code);
    const answer = bridge(['sessionStartInstallCheck']).sessionStartInstallCheck({ hook: true, syncSource: 'claude-plugin' }, path.join(f.root, 'hub'));
    assert.equal(answer.status, 'action-required');
    assert.match(answer.actions[0], ENDED(0));
  }, room]),
  ['the updater, the install check', 'its answer is lost: that is never read as all well', (t, f) => {
    plugin(t, f, 'CLAUDE_PLUGIN_ROOT');
    f.step('repo/scripts/toolkit-install-health.cjs', '{ "status": "ok" }');
    const answer = bridge(['sessionStartInstallCheck']).sessionStartInstallCheck({ hook: true, syncSource: 'claude-plugin' }, path.join(f.root, 'hub'));
    assert.equal(answer.status, 'action-required');
    assert.match(answer.actions[0], new RegExp(`^The Toolkit install check gave no answer that can be read. ${ENDED(0).source} Make room on that disk; the next session start runs it again.$`));
  }],
  ['the updater, the work handed on by the Claude app', 'it finished: the chat is told that its lines may not be all', (t, f) => {
    f.step('repo/scripts/toolkit-local-bridge.cjs', 'ACTION: something is wrong (TOOLKIT_BRIDGE_HANDOFF_FROM)');
    const { lines } = bridge(['handOffToCheckout']).handOffToCheckout({ argv: [] }, 'account', f.root);
    assert.match(lines.at(-1), new RegExp(`^Toolkit: session-start maintenance from this PC's Toolkit folder ran, but its lines here may not be all. ${ENDED(0).source}$`));
  }],
  ['the updater, the work handed on by the Claude app', 'its one line fits, and what it wrote as an error is lost', (t, f) => {
    f.file('repo/scripts/toolkit-local-bridge.cjs', "console.log('Toolkit: all is well'); console.error('something is wrong (TOOLKIT_BRIDGE_HANDOFF_FROM)');");
    const { lines } = bridge(['handOffToCheckout']).handOffToCheckout({ argv: [] }, 'account', f.root);
    assert.deepEqual(lines.slice(1, -1), ['Toolkit: all is well']);
    assert.match(lines.at(-1), new RegExp(`its lines here may not be all. ${ENDED(0).source}`));
  }, 21],
  ['the updater, the work handed on by the Claude app', 'only its last lines are lost', (t, f) => {
    f.step('repo/scripts/toolkit-local-bridge.cjs', 'Toolkit: all is well\nACTION: something is wrong (TOOLKIT_BRIDGE_HANDOFF_FROM)');
    const { lines } = bridge(['handOffToCheckout']).handOffToCheckout({ argv: [] }, 'account', f.root);
    assert.deepEqual(lines.slice(1, -1), ['Toolkit: all is well']);
    assert.match(lines.at(-1), ENDED(0));
  }, 21],
  ['the updater, the work handed on by the Claude app', 'it failed: that is never read as ran', (t, f) => {
    f.step('repo/scripts/toolkit-local-bridge.cjs', 'why (TOOLKIT_BRIDGE_HANDOFF_FROM)', 1);
    const { lines } = bridge(['handOffToCheckout']).handOffToCheckout({ argv: [] }, 'account', f.root);
    assert.match(lines.at(-1), new RegExp(`Toolkit folder stopped \\(${ENDED(1).source}\\); it runs again`));
  }],
  ['the notes of a session start', 'they are lost: that is never read as none', () => {
    const { staleNotes } = require('../scripts/toolkit-session-rules.cjs');
    assert.equal(staleNotes({ state: 'ENABLED' }, {}, 60000), null);
  }],
];

// ---- the steps of the update itself ------------------------------------------------------------------------------

// The update on a real checkout with real git, whose one `step` ends as git ends when nothing it says can be kept:
// it did its work, and its exit code is 128 (or `given`). With `onwards` every later step ends so too.
function updateWith(f, step, given = {}, prepare = () => {}) {
  const git = (cwd, ...args) => { const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
  const up = path.join(f.root, 'up'), clone = path.join(f.root, 'clone');
  git(f.root, 'init', '--quiet', '-b', 'main', up);
  f.file('up/a', '1'); git(up, 'add', '.'); git(up, 'commit', '--quiet', '-m', '1');
  git(f.root, 'clone', '--quiet', up, clone);
  f.file('up/a', '2'); git(up, 'commit', '--quiet', '-am', '2');
  prepare({ git, clone, up });
  const head = () => spawnSync('git', ['rev-parse', 'HEAD'], { cwd: clone, encoding: 'utf8' }).stdout.trim();
  const before = head();
  let seen = 0;
  const { validateAndUpdateRepo } = bridge(['validateAndUpdateRepo'], (name, localRequire) => (name !== './toolkit-run-to-end.cjs' ? localRequire(name) : { ...localRequire(name), runToEnd: (command, args, options) => {
    if (args.some((arg) => /\.cjs$/.test(arg))) return { status: 0, stdout: '', stderr: '', wordsMissing: '' }; // the checks of the updated files
    const result = localRequire(name).runToEnd(command, args, options);
    if (!(step.onwards && seen) && (!args.join(' ').startsWith(step.text) || (seen += 1) !== (step.nth || 1))) return result;
    const { status = 128 } = given;
    return { ...result, status, stdout: '', stderr: '', wordsMissing: `It ended with exit code ${status}, but some or all of what it said may be missing: the disk with the temp folder could not keep it (ENOSPC).`, ...given };
  } }));
  let stopped = null, done = null;
  try { done = validateAndUpdateRepo({ repo_path: clone, repo_branch: 'main', repo_remote: up }, { hook: true, hub: path.join(f.root, 'hub', 'current') }); } catch (error) { stopped = error; }
  return { stopped, done, details: stopped?.repoUpdateDetails || {}, moved: before !== head(), before };
}
const { REPO_ERRORS } = require('../scripts/toolkit-update-report-causes.cjs');
// The folder is on another branch, which has a commit of its own unless `same`.
const onSide = ({ git, clone }, same = false) => { git(clone, 'switch', '--quiet', '-c', 'side'); if (!same) git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'on side'); };
const HEAD = 'rev-parse HEAD';
const LOST_STEPS = [
  ['is this a git folder', { text: 'rev-parse --is-inside-work-tree' }], ['the branch', { text: 'rev-parse --abbrev-ref' }], ['the remote', { text: 'remote' }],
  ['the look for changed files', { text: 'status' }], ['the switch', { text: 'switch' }, {}, onSide], ['the commit before', { text: 'rev-parse HEAD' }], ['the fetch', { text: 'fetch' }],
  ['the fetched commit', { text: 'rev-parse refs/toolkit' }], ['may it move on', { text: 'merge-base' }], ['the move, which was done', { text: 'merge --ff-only' }], ['the commit after', { text: 'rev-parse HEAD', nth: 2 }],
  ['is this a git folder, and it ended well', { text: 'rev-parse --is-inside-work-tree' }, { status: 0 }], ['the remote, and it ended well', { text: 'remote' }, { status: 0 }],
  ['the commit before, and it ended well', { text: 'rev-parse HEAD' }, { status: 0 }],
  ['the fetch, which said some words', { text: 'fetch' }, { stderr: 'fatal: write failure on standard output' }],
];
CALLERS.push(...LOST_STEPS.map(([input, step, given, prepare]) => ['the updater, a git step whose answer is lost names no other cause', input, (t, f) => {
  const { stopped, details, moved } = updateWith(f, step, given, prepare);
  assert.equal(stopped?.repoUpdateStatus, 'skipped', String(stopped));
  assert.ok(!Object.values(REPO_ERRORS).includes(details.error), details.error);
  assert.match(details.error, new RegExp(`^git ${step.text.split(' ')[0]} did not finish: .*It ended with exit code (0|128), ${MISSING.source}$`));
  const late = /^the (switch|move|commit after)/.test(input);
  assert.equal(moved, late);
  if (late) assert.match(details.fromCommit, /^[0-9a-f]{40}$/, 'the report can tell that the folder moved');
}, null]));
const NAMED_CAUSES = [
  ['the folder is no git folder', { text: 'none' }, {}, ({ clone }) => fs.renameSync(path.join(clone, '.git'), path.join(clone, 'away')), REPO_ERRORS.NOT_GIT],
  ['it has no origin', { text: 'none' }, {}, ({ git, clone }) => git(clone, 'remote', 'remove', 'origin'), REPO_ERRORS.REMOTE_MISSING],
  ['the published version is not reached', { text: 'none' }, {}, ({ up }) => fs.renameSync(path.join(up, '.git'), path.join(up, 'away')), REPO_ERRORS.FETCH_FAILED],
  ['it cannot move on: exit code 1 is the answer, on a full disk too', { text: 'merge-base' }, { status: 1 }, ({ git, clone }) => git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'own'), REPO_ERRORS.NOT_FAST_FORWARD],
  ['the move is refused, with its reason', { text: 'merge --ff-only' }, { status: 1, stderr: 'error: a file is in use', wordsMissing: '' }, undefined, REPO_ERRORS.MERGE_FAILED],
];
CALLERS.push(...NAMED_CAUSES.map(([input, step, given, prepare, right]) => ['the updater, a git step that gave its answer keeps its cause', input, (t, f) => {
  assert.equal(updateWith(f, step, given, prepare).details.error, right);
}, null]));
CALLERS.push(['the updater, a git step that gave its answer keeps its cause', 'each step was heard, and the disk is full right after it', (t, f) => {
  const { done, stopped, moved } = updateWith(f, { text: 'rev-parse --is-inside-work-tree' }, { status: 0, stdout: 'true\n' });
  assert.deepEqual([done?.status, moved], ['updated', true], String(stopped));
}, null]);

// What the report says of the folder and its files after a start that stopped early, or whose list of files is lost.
const report = (f, repo) => {
  const { buildUpdateReport, normalizedState } = bridge(['buildUpdateReport', 'normalizedState']);
  const clone = repo.folder || f.root;
  return buildUpdateReport({ args: { syncSource: 'claude-plugin' }, state: normalizedState({ repo_path: clone }), checksum: 'c', context: { repo }, problems: [], reportPath: '' });
};
const madeRepo = (f) => { for (const args of [['init', '--quiet'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', '1']]) assert.equal(spawnSync('git', args, { cwd: f.root }).status, 0); return spawnSync('git', ['rev-parse', 'HEAD'], { cwd: f.root, encoding: 'utf8' }).stdout.trim(); };
CALLERS.push(...[
  ['the folder moved, then a step was lost', () => ({ status: 'skipped', error: 'git merge did not finish', fromCommit: 'a'.repeat(40) }), /this start moved it there from/, /- Not listed: the update stopped right after it moved the folder/],
  ['the folder cannot be read after it', (head, f) => ({ status: 'skipped', error: 'git rev-parse did not finish', fromCommit: head, folder: path.join(f.root, 'gone') }), /as it could not be read/, /- Not known: the commit the folder is on could not be read/],
  ['it was updated, and the list of files is lost', (head) => ({ status: 'updated', fromCommit: 'a'.repeat(40), toCommit: head, changedFiles: [] }), /Toolkit updated to commit/, /- None are listed: git named none, or what it said was lost/],
].map(([input, repo, folder, files]) => ['the updater, its report never says that nothing changed', input, (t, f) => {
  const text = report(f, repo(madeRepo(f), f));
  assert.match(text, folder);
  assert.match(text, files);
  assert.doesNotMatch(text, /No repo commit change/);
}, null]));
// The real update, stopped at a step after the branch switch, and what the report then says of the folder.
const HOOK = (name) => ({ clone }) => fs.writeFileSync(path.join(clone, '.git', 'hooks', name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
CALLERS.push(...[
  ['the switch was done and its answer is lost', { text: 'switch' }],
  ['the switch ran out of time once it was done', { text: 'switch' }, { status: null, wordsMissing: '', error: Object.assign(new Error('time'), { code: 'ETIMEDOUT' }) }],
  ['the switch was done, and a hook of the folder failed after it', { text: 'none' }, {}, HOOK('post-checkout')],
  ['the switch was done, then the commit is lost', { text: HEAD, nth: 2 }],
  ['the switch was done, then the fetch is lost', { text: 'fetch' }],
  ['the switch was done, then the fetched commit is lost', { text: 'rev-parse refs/toolkit' }],
  ['the switch was done, then whether it may move on is lost', { text: 'merge-base' }],
  ['the switch was done, and the published version is not reached', { text: 'fetch' }, { stderr: 'fatal: no route', wordsMissing: '' }],
  ['the switch was done, and the folder cannot move on', { text: 'merge-base' }, { status: 1, wordsMissing: '' }],
  ['the switch and the move were done, then the commit is lost', { text: HEAD, nth: 3 }],
].map(([input, step, given, prepare = () => {}]) => ['the updater, its report tells of the move by the branch switch', input, (t, f) => {
  const { stopped, details, moved, before } = updateWith(f, step, given, (on) => { onSide(on); prepare(on); });
  assert.ok(stopped && moved, String(stopped));
  const text = report(f, { status: stopped.repoUpdateStatus, branch: 'main', folder: path.join(f.root, 'clone'), ...details });
  assert.match(text, new RegExp(`this start moved it there from \`${before}\`, then stopped`));
  assert.ok(text.includes(`auto-switched clean Toolkit repo from \`side\` (commit \`${before}\`) to \`main\``), text);
  assert.match(text, /- Not listed: the update stopped right after it moved the folder/);
  assert.doesNotMatch(text, /did not move it to a newer one|No repo commit change/);
}, null]));
CALLERS.push(['the updater, its report tells of the move by the branch switch', 'the disk stays full from the switch on: the branch is not known', (t, f) => {
  const { stopped, details, moved, before } = updateWith(f, { text: 'switch', onwards: true }, {}, onSide);
  assert.ok(stopped && moved, String(stopped));
  const text = report(f, { status: stopped.repoUpdateStatus, branch: 'main', folder: path.join(f.root, 'clone'), ...details });
  assert.match(text, new RegExp(`this start moved it there from \`${before}\`, then stopped`));
  assert.doesNotMatch(text, /did not move it to a newer one|No repo commit change|the same commit/);
}, null]);
CALLERS.push(...[
  ['the switch was refused', { text: 'none' }, {}, ({ clone }) => fs.writeFileSync(path.join(clone, '.git', 'index.lock'), ''), false],
  ['the switch was refused, and its answer is lost', { text: 'switch' }, {}, ({ clone }) => fs.writeFileSync(path.join(clone, '.git', 'index.lock'), ''), false],
  ['the switch was done between two branches on one commit, and its answer is lost', { text: 'switch' }, {}, undefined, true],
].map(([input, step, given, prepare = () => {}, done]) => ['the updater, its report tells of no move that was not made', input, (t, f) => {
  const { stopped, details, moved } = updateWith(f, step, given, (on) => { onSide(on, done); prepare(on); });
  assert.ok(stopped && !moved, String(stopped));
  const text = report(f, { status: stopped.repoUpdateStatus, branch: 'main', folder: path.join(f.root, 'clone'), ...details });
  assert.match(text, /this start did not move it to a newer one/);
  assert.equal(/auto-switched clean Toolkit repo from `side` \(commit `[0-9a-f]{40}`\) to `main`/.test(text), done);
  assert.match(text, done ? /- None by the update: only the clean branch auto-switch was done\./ : /- No repo commit change; repo auto-update skipped safely\./);
}, null]));
CALLERS.push(['the updater, a git step that gave its answer keeps its cause', 'whether it may move on failed, with its reason: that is no diverged folder', (t, f) => {
  const { details } = updateWith(f, { text: 'merge-base' }, { stderr: 'fatal: bad object', wordsMissing: '' });
  assert.equal(details.error, 'git merge-base failed: fatal: bad object');
}, null]);
CALLERS.push(['the updater, its report', 'the folder stayed where it was: that is said', (t, f) => {
  const head = madeRepo(f);
  assert.match(report(f, { status: 'skipped', error: 'fetch failed', fromCommit: head }), /this start did not move it to a newer one[\s\S]*- No repo commit change; repo auto-update skipped safely/);
}, null]);

for (const [place, input, check, room] of CALLERS) test(`${place} | ${input}`, (t) => check(t, world(t, room)));

// The answers above come whole on a disk with room: the stand-in is what loses them.
test('with room on the disk each of those programs is heard', (t) => {
  const f = world(t, 1 << 21);
  assert.deepEqual(phase(f, f.step('write.cjs', '{ "ok": true }'), 'mutation'), { ok: true });
  assert.equal(refresh(t, f, helper(f, '')).status, 'refreshed');
  assert.equal(f.ran(), 'ran --write ');
  assert.equal(f.told(), '');
});
