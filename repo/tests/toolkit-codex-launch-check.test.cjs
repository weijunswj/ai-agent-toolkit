'use strict';
require('./toolkit-test-temp-guard.cjs');

// Named-build and bounded-shutdown checks own isolated fake homes; no live Codex is started.
// Split from the install-state suite to keep the Windows file within its measured time budget.
const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stopFakes, lingeringPids } = require('./support/stop-fakes.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { CodexToolkitInstall, pluginBundleFingerprint, expectedToolkitHooks, launchCheck } = require('../scripts/toolkit-codex-install-state.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const HOOKS = fs.readFileSync(path.join(repoRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8');
const ID = 'ai-agent-toolkit@ai-agent-toolkit-local';
const KEYS = ['session_start:0:0', 'user_prompt_submit:0:0', 'pre_tool_use:0:0', 'pre_tool_use:1:0', 'post_tool_use:0:0', 'stop:0:0'];
const FAKE = path.join(__dirname, 'support/fake-codex-hooks-list.cjs');
const SCRIPT = path.join(repoRoot, 'repo/scripts/toolkit-codex-install-state.cjs');
const cacheRoot = f => path.join(f.codexHome, 'plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit', f.read().version);
const calls = f => {
  const logs = f.logs || [path.join(f.codexHome, 'fake-hooks-list.log')];
  return logs.flatMap(log => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) : []);
};
function trustedReply(f, edit = () => {}) {
  const fingerprint = pluginBundleFingerprint(cacheRoot(f));
  const result = { data: [{ hooks: expectedToolkitHooks(cacheRoot(f)).map(hook => ({
    key: hook.key, pluginId: ID, enabled: true, trustStatus: 'trusted',
    currentHash: `sha256:${'b'.repeat(64)}/${fingerprint}`,
  })) }] };
  edit(result, result.data[0].hooks);
  return result;
}
function runCheck(f, spec = { result: trustedReply(f) }, { unavailable = false, args = ['--check'], env: overrides = {} } = {}) {
  write(path.join(f.codexHome, 'fake-hooks-list.json'), JSON.stringify(spec));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path|codex_home|codex_cli_path|codex_toolkit_codex_cli)$/i.test(key)));
  const emptyPath = path.join(f.root, 'empty-path');
  fs.mkdirSync(emptyPath, { recursive: true });
  Object.assign(env, { PATH: emptyPath, CODEX_HOME: f.codexHome,
    CODEX_TOOLKIT_CODEX_CLI: unavailable ? path.join(emptyPath, 'no-codex.exe') : FAKE, ...overrides });
  const result = childProcess.spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.ifError(result.error);
  return { ...result, calls: calls(f) };
}
const passed = r => r.status === 0 && r.stdout.replace(/\r?\n$/, '') === `All ${KEYS.length} Toolkit hooks are on in Codex.`;

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// This suite needs only the all-approved file state; other install states stay in the reader suite.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-codex-launch-'));
  const codexHome = path.join(root, '.codex');
  const f = { root, codexHome, logs: [path.join(codexHome, 'fake-hooks-list.log')], savedPids: [],
    read: () => new CodexToolkitInstall({ codexHome }).read() };
  t.after(async () => {
    await stopFakes(f);
    removeTempFolder(root, { timeoutMs: 21_000 }); // the wait maxRetries 20 x 100 ms gave on Node 22
  });
  const cache = path.join(codexHome, 'plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit/3.19.3');
  write(path.join(cache, '.codex-plugin/plugin.json'), JSON.stringify({ name: 'ai-agent-toolkit', version: '3.19.3' }));
  write(path.join(cache, '.codex-plugin/hooks/hooks.json'), HOOKS);
  const fingerprint = pluginBundleFingerprint(cache);
  const hooks = KEYS.map(key => `[hooks.state."${ID}:.codex-plugin/hooks/hooks.json:${key}"]\ntrusted_hash = "sha256:${'b'.repeat(64)}"\ntrusted_content_hash = "${fingerprint}"\n`).join('\n');
  write(path.join(codexHome, 'config.toml'), `[plugins."${ID}"]\nenabled = true\n\n[hooks.state]\n\n${hooks}`);
  return f;
}

const keeperPid = f => Number(calls(f).find(line => line.startsWith('keeper '))?.split(' ')[1]);

// How long a request may take when the stand-in never answers. It must cover a slow start: the stand-in hands its pipes to a
// keeper first. And the check must be over while that keeper, which stays 10 s, still holds them. An answered request
// ends with its answer, so it keeps the check's own limit.
const NO_ANSWER_MS = 4500;

test('AT16c: an answer already received is kept when Codex cannot be stopped; no answer still holds', async t => {
  for (const mode of ['answer-orphan', 'answer-stay', 'hang-orphan', 'write-caller']) await t.test(mode, async t => {
    const f = fixture(t);
    write(path.join(f.codexHome, 'fake-hooks-list.json'), JSON.stringify({ mode: mode === 'write-caller' ? 'answer-orphan' : mode, result: trustedReply(f) }));
    if (mode === 'write-caller') {
      const { runAppServerRequest } = require('../scripts/codex-app-server.cjs');
      await assert.rejects(runAppServerRequest(FAKE, f.codexHome, { method: 'hooks/list', params: {} },
        { cwd: f.codexHome, timeoutMs: 20000, closeTimeoutMs: 200, forceExitTimeoutMs: 200 }),
      error => error.reason === 'stuck' && /did not exit after bounded process-tree termination/.test(error.message));
    } else {
      const r = await launchCheck({ codexHome: f.codexHome, codex: FAKE, ...(mode === 'hang-orphan' && { timeoutMs: NO_ANSWER_MS }) });
      assert.equal(r.code, mode === 'hang-orphan' ? 1 : 0, r.line);
      assert.match(r.line, mode === 'hang-orphan' ? /\(timeout\)/ : /^All 6 Toolkit hooks are on in Codex\.$/);
    }
    // Not waited out: the keeper still holds the pipes, and the fake that stays was stopped before it ended by itself.
    if (mode === 'answer-stay') assert.ok(!calls(f).some(line => line.startsWith('exit ')), calls(f).join('; '));
    else { assert.ok(keeperPid(f)); assert.doesNotThrow(() => process.kill(keeperPid(f), 0)); }
  });
});

function npmShim(f, folder = 'npm bin') {
  const bin = path.join(f.root, folder);
  const script = path.join(bin, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  write(script, `require(${JSON.stringify(FAKE)});\n`);
  write(path.join(bin, 'node_modules', '@openai', 'codex', 'package.json'), '{"type":"commonjs"}');
  const shim = path.join(bin, 'codex.cmd');
  write(shim, '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  return shim;
}

test('AT21: --check asks only the named Codex (--codex, else CODEX_TOOLKIT_CODEX_CLI) and holds when none is named', t => {
  const f = fixture(t);
  const bin = path.join(f.root, 'npm bin');
  if (process.platform === 'win32') npmShim(f);
  else { const script = path.join(bin, 'codex'); write(script, `#!${process.execPath}\nrequire(${JSON.stringify(FAKE)});\n`); fs.chmodSync(script, 0o755); }
  let r = runCheck(f, undefined, { env: { CODEX_TOOLKIT_CODEX_CLI: '', CODEX_CLI_PATH: FAKE, PATH: bin } });
  assert.equal(r.status, 1); assert.match(r.stdout, /No Codex was named/);
  assert.match(r.stdout, /--codex/); assert.match(r.stdout, /CODEX_TOOLKIT_CODEX_CLI/); assert.deepEqual(r.calls, []);
  const missing = path.join(f.root, 'missing', 'codex.exe');
  for (const [codex, reason] of [[missing, '(not found)'], ['codex', '(not a full path)']]) {
    r = runCheck(f, undefined, { args: ['--check', '--codex', codex] });
    assert.equal(r.status, 1); assert.ok(r.stdout.includes(reason), r.stdout); assert.deepEqual(r.calls, []);
  }
  const unsupported = path.join(f.root, process.platform === 'win32' ? 'other.cmd' : 'not-executable');
  write(unsupported, process.platform === 'win32' ? '@echo off\r\nset\r\n' : '#!/bin/sh\nexit 0\n');
  if (process.platform !== 'win32') fs.chmodSync(unsupported, 0o644);
  r = runCheck(f, undefined, { args: ['--check', '--codex', unsupported] });
  assert.equal(r.status, 1); assert.match(r.stdout, /\(cannot be started directly\)/); assert.deepEqual(r.calls, []);
  assert.equal(passed(runCheck(f, undefined, { args: ['--check', '--codex', FAKE], env: { CODEX_TOOLKIT_CODEX_CLI: missing } })), true);
  // Two builds share one home but disagree on trust. The chosen build alone decides the hold.
  const builds = ['a', 'b'].map(name => {
    const spec = path.join(f.root, `${name}.json`); const log = path.join(f.root, `${name}.log`); const script = path.join(f.root, `${name}.cjs`);
    f.logs.push(log);
    write(spec, JSON.stringify({ result: trustedReply(f, (r, hooks) => { if (name === 'b') hooks.forEach(hook => { hook.trustStatus = 'modified'; }); }) }));
    write(script, `process.env.FAKE_HOOKS_LIST_SPEC=${JSON.stringify(spec)};\nprocess.env.FAKE_HOOKS_LIST_LOG=${JSON.stringify(log)};\nrequire(${JSON.stringify(FAKE)});\n`);
    return { script, log };
  });
  assert.equal(passed(runCheck(f, undefined, { args: ['--check', '--codex', builds[0].script] })), true);
  r = runCheck(f, undefined, { args: ['--check', '--codex', builds[1].script] });
  assert.equal(r.status, 1); assert.match(r.stdout, /does not trust/);
  f.savedPids.push(...lingeringPids(calls(f)));
  write(builds[0].log, ''); write(builds[1].log, '');
  r = runCheck(f, undefined, { args: ['--check', '--codex', builds[1].script], env: { CODEX_TOOLKIT_CODEX_CLI: builds[0].script } });
  assert.equal(r.status, 1); assert.match(r.stdout, /does not trust/);
  assert.equal(fs.readFileSync(builds[0].log, 'utf8'), ''); assert.match(fs.readFileSync(builds[1].log, 'utf8'), /method hooks\/list/);
  const contract = fs.readFileSync(path.join(repoRoot, 'repo/docs/HOST-CONTRACT.md'), 'utf8');
  for (const text of ['--check --codex "<codex>"', 'CODEX_TOOLKIT_CODEX_CLI', 'it never picks a Codex by itself']) assert.ok(contract.includes(text), text);
});

// An async guard kills a stalled check rather than letting its inherited pipes stall the suite.
function boundedCheck(f, args) {
  return new Promise((resolve, reject) => {
    let stdout = ''; let stderr = ''; let guarded = false;
    const child = childProcess.spawn(process.execPath, args, { env: { ...process.env, CODEX_HOME: f.codexHome, CODEX_TOOLKIT_CODEX_CLI: FAKE }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    const timer = setTimeout(() => { guarded = true; child.kill('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); }, 45000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr, guarded }); });
  });
}

test('AT22: --check ends within its bound when Codex cannot be stopped, with or without an answer', async t => {
  const results = await Promise.allSettled(['answer-orphan', 'hang-orphan'].map(async mode => {
    const f = fixture(t);
    write(path.join(f.codexHome, 'fake-hooks-list.json'), JSON.stringify({ mode, result: trustedReply(f) }));
    const harness = `require(${JSON.stringify(SCRIPT)}).launchCheck({codexHome:process.env.CODEX_HOME,codex:process.env.CODEX_TOOLKIT_CODEX_CLI,timeoutMs:${NO_ANSWER_MS}}).then(r=>{console.log(r.line);process.exitCode=r.code;});`;
    const r = await boundedCheck(f, mode === 'answer-orphan' ? [SCRIPT, '--check'] : ['-e', harness]);
    assert.equal(r.guarded, false, `${mode}: 45 s guard fired`);
    assert.equal(r.status, mode === 'answer-orphan' ? 0 : 1, r.stdout + r.stderr);
    assert.match(r.stdout, mode === 'answer-orphan' ? /^All 6 Toolkit hooks are on in Codex\.\r?\n$/ : /\(timeout\)/);
    assert.ok(keeperPid(f)); assert.doesNotThrow(() => process.kill(keeperPid(f), 0)); // over while its pipes were still held
  }));
  // Even a failed control must wait for the other guarded command before the ordered teardown.
  for (const result of results) if (result.status === 'rejected') throw result.reason;
});

test('AT23: --check takes only --check, optionally followed by --codex <path>', t => {
  const f = fixture(t);
  for (const args of [[], ['--codex', FAKE, '--check'], ['--check', '--codex'], ['--check', '--codex', ''],
    ['--check', '--codex', FAKE, '--codex', FAKE], ['--check', 'extra'], ['--check', '--codex=' + FAKE]]) {
    const r = runCheck(f, undefined, { args });
    assert.equal(r.status, 2, JSON.stringify(args)); assert.equal(r.stdout, ''); assert.match(r.stderr, /^Usage:/); assert.deepEqual(r.calls, []);
  }
  for (const args of [['--check'], ['--check', '--codex', FAKE]]) assert.equal(passed(runCheck(f, undefined, { args })), true, JSON.stringify(args));
});

test('AT24: a named npm codex.cmd runs the script it wraps with no shell, even in a folder whose name holds cmd characters', { skip: process.platform !== 'win32' && 'Windows only' }, t => {
  const f = fixture(t);
  const shim = npmShim(f, 'npm & %PATH% (x86) bin');
  const r = runCheck(f, undefined, { args: ['--check', '--codex', shim] });
  assert.equal(passed(r), true, r.stdout + r.stderr);
  assert.equal(r.calls.filter(line => !line.startsWith('pid '))[0], 'argv app-server --listen stdio://');
});

const holdReasonSentence = () => fs.readFileSync(path.join(repoRoot, 'repo/docs/HOST-CONTRACT.md'), 'utf8')
  .match(/the held line names the reason \((.*?)\) and never repeats/)[1];

test('AT25: the Host Contract lists every fixed hold reason', () => {
  const sentence = holdReasonSentence();
  const { FIXED_HOLD_REASONS } = require('../scripts/toolkit-codex-install-state.cjs');
  assert.ok(Object.isFrozen(FIXED_HOLD_REASONS));
  const source = fs.readFileSync(require.resolve('../scripts/toolkit-codex-install-state.cjs'), 'utf8');
  const body = source.match(/function holdReason\(error\) \{([\s\S]*?)\n\}/)[1];
  // A new literal return must not bypass the exported list and leave this contract check green.
  for (const [, expression] of body.matchAll(/\breturn\s+([^;]+);/g)) {
    assert.match(expression, /^(?:FIXED_HOLD_REASONS\.\w+|`\$\{FIXED_HOLD_REASONS\.\w+\})/, 'hold reason bypasses the documented owner: ' + expression);
  }
  for (const reason of Object.values(FIXED_HOLD_REASONS)) assert.ok(sentence.includes(reason), `missing hold reason: ${reason}`);
});

test('AT25: a named file that is not a Windows program holds with a documented reason', { skip: process.platform !== 'win32' && 'Windows only' }, t => {
  const f = fixture(t);
  const program = path.join(f.root, 'not-a-program.exe');
  write(program, 'This is a text file, not a program.\n');
  const r = runCheck(f, undefined, { args: ['--check', '--codex', program] });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const reason = r.stdout.match(/\(([^()]*)\)/)?.[1];
  assert.ok(reason, r.stdout);
  assert.ok(holdReasonSentence().includes(reason), `undocumented hold reason: ${reason}`);
});

const isRunning = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('AT26: teardown ends its own fakes and keepers, and never a program that has the number of one', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-stop-fakes-'));
  t.after(() => removeTempFolder(root, { timeoutMs: 21_000 }));
  const start = async (args, options = {}) => {
    const child = childProcess.spawn(process.execPath, args, { windowsHide: true, stdio: 'ignore', ...options });
    const closed = new Promise(resolve => child.once('close', resolve));
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await closed;
    });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    return child;
  };
  const bystander = () => start(['-e', 'setTimeout(() => process.exit(0), 30000)']);
  // Each of these numbers is one a fake once had: one that logged its exit, one the product stopped (so it logged
  // none), a keeper and a saved number. Windows has since given it to a program that is not ours.
  const [exited, stopped, keeper, saved] = await Promise.all([bystander(), bystander(), bystander(), bystander()]);
  const log = path.join(root, 'numbers.log');
  const lines = [`pid ${exited.pid}`, `exit ${exited.pid}`, `pid ${stopped.pid}`, `keeper ${keeper.pid}`];
  write(log, lines.join('\n') + '\n');
  assert.deepEqual(lingeringPids(lines), [stopped.pid, keeper.pid]);
  const said = [];
  await stopFakes({ logs: [log], savedPids: [saved.pid], waitMs: 300, say: line => said.push(line) });
  for (const [name, child] of Object.entries({ exited, stopped, keeper, saved })) assert.ok(isRunning(child.pid), `${name}: a program that is not a fake was ended`);
  assert.deepEqual(said, [`Left alone after 300 ms: ${saved.pid}, ${stopped.pid}, ${keeper.pid} (a slow fake Codex, or another program that now has its number)`]);

  // Real ones end, each logging to its own file: a fake that hangs, and the keeper of a fake that has gone.
  const real = ['hang', 'hang-orphan'].map(mode => path.join(root, `${mode}.log`));
  const env = mode => {
    const spec = path.join(root, `${mode}.json`);
    write(spec, JSON.stringify({ mode }));
    return { ...process.env, CODEX_HOME: root, FAKE_HOOKS_LIST_SPEC: spec, FAKE_HOOKS_LIST_LOG: path.join(root, `${mode}.log`) };
  };
  const stdio = ['pipe', 'ignore', 'ignore'];
  await start([FAKE], { env: env('hang'), stdio });
  (await start([FAKE], { env: env('hang-orphan'), stdio })).stdin.write('{"id":2,"method":"hooks/list"}\n');
  const logged = () => calls({ logs: real });
  const until = Date.now() + 9000; // under the keeper's own 10 s
  while (!(logged().filter(line => line.startsWith('pid ')).length === 2 && logged().some(line => line.startsWith('exit ')))) {
    assert.ok(Date.now() < until, logged().join('; '));
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const alive = lingeringPids(logged());
  assert.equal(alive.length, 2, logged().join('; '));
  await stopFakes({ logs: [path.join(root, 'no-such.log'), ...real], say: line => assert.fail(line) });
  assert.deepEqual(lingeringPids(logged()), [], 'each logged its own exit');
  for (const name of ['toolkit-codex-launch-check', 'toolkit-codex-install-state']) {
    const source = fs.readFileSync(path.join(__dirname, `${name}.test.cjs`), 'utf8');
    assert.doesNotMatch(source, /(?:async\s+)?function\s+stopFakes\s*\(/, name);
    assert.match(source, /require\('\.\/support\/stop-fakes\.cjs'\)/, name);
  }
});

// The app-server client, with each taskkill it sends noted. One for a number nobody has is not run.
function clientWithStopsNoted() {
  const file = require.resolve('../scripts/codex-app-server.cjs');
  const [real, loaded, sent] = [childProcess.spawnSync, require.cache[file], []];
  childProcess.spawnSync = (program, args, ...rest) => {
    if (!/taskkill\.exe$/i.test(program)) return real(program, args, ...rest);
    const pid = Number(args[args.indexOf('/PID') + 1]);
    sent.push(pid);
    return isRunning(pid) ? real(program, args, ...rest) : { status: 128 };
  };
  delete require.cache[file];
  try { return { sent, run: require(file).runAppServerRequest }; }
  finally { childProcess.spawnSync = real; if (loaded) require.cache[file] = loaded; else delete require.cache[file]; }
}

// Windows gives the number of an ended program to the next one that needs it, so a stop sent to an ended Codex can
// end any program on the computer, with code 1 and no output. That was repeated on a real computer, and it fits a
// test's Bash that ended so on CI. ENDED: no stop is sent. RUNNING: the bounded stop is still sent, and it ends that Codex.
const STOPS = [
  // [state, input, fakes started together, how each request ends, stops sent]
  ['ENDED', 'it answered, and another program holds its pipes', ['answer-orphan'], ['answered'], 0],
  ['ENDED', 'it never answered, and another program holds its pipes', ['hang-orphan'], ['timeout'], 0],
  ['RUNNING', 'plain: it never answers', ['hang'], ['timeout'], 1],
  ['RUNNING', 'it answered and stays', ['answer-stay'], ['answered'], 1],
  ['RUNNING', 'a second one is open, and the first has ended', ['answer-orphan', 'hang'], ['answered', 'timeout'], 1],
  ['RUNNING', 'its answer cannot be read', ['garbled'], ['timeout'], 1],
];
// Side by side: each row is mostly waiting for its own limit.
test.describe('a stop goes only to a Codex that has not ended', { concurrency: STOPS.length }, () => { for (const [state, input, modes, ends, stops] of STOPS) test(`AT28: a Codex that has ${state === 'ENDED' ? 'ended is sent no stop' : 'not ended is still stopped'}: ${input}`,
  { skip: process.platform !== 'win32' && 'Windows only: elsewhere the stop goes through the process handle, never the number' }, async t => {
  const { run, sent } = clientWithStopsNoted();
  const fakes = modes.map(mode => {
    const f = fixture(t);
    write(path.join(f.codexHome, 'fake-hooks-list.json'), JSON.stringify({ mode, result: { data: [] } }));
    return f;
  });
  const outcomes = await Promise.all(fakes.map((f, index) => run(FAKE, f.codexHome, { method: 'hooks/list', params: {} },
    { cwd: f.codexHome, timeoutMs: ends[index] === 'answered' ? 20000 : NO_ANSWER_MS, closeTimeoutMs: 300, forceExitTimeoutMs: 1000, settleWithoutExit: true })
    .then(() => 'answered', error => error.reason)));
  assert.deepEqual(outcomes, ends);
  const started = fakes.map(f => Number(calls(f).find(line => line.startsWith('pid ')).split(' ')[1]));
  const ended = fakes.map((f, index) => calls(f).includes(`exit ${started[index]}`));
  assert.deepEqual(sent, started.filter((pid, index) => !ended[index]), 'only a Codex that has not ended is sent a stop');
  assert.equal(sent.length, stops);
  for (const pid of sent) assert.equal(isRunning(pid), false, 'the stop ended it');
}); });

test('AT27: the fake header names exactly the modes that self-exit', () => {
  const source = fs.readFileSync(FAKE, 'utf8');
  const array = source.match(/const SELF_EXIT_MODES = (\[[^;]+\]);/);
  assert.ok(array, 'SELF_EXIT_MODES must name the timed modes');
  const modes = JSON.parse(array[1].replace(/'/g, '"'));
  const header = source.match(/^\/\/ Self-exit modes \(after 15 s\): (.+)\.$/m);
  assert.ok(header, 'the header must list the timed modes');
  assert.deepEqual(header[1].split(', '), modes);
  assert.deepEqual(modes, ['hang', 'answer-stay', 'garbled', 'answer-orphan', 'hang-orphan']);
  assert.match(source, /if \(SELF_EXIT_MODES\.includes\(spec\.mode\)\)/);
  assert.match(source, /The keeper exits after 10 s\./);
  assert.match(source, /exit <pid> log line/);
  assert.match(source, /longer than about 10 s.*exit \(code 0\) rather than a timeout/);
});

test('hold reasons have no OS-specific non-program example', () => {
  assert.doesNotMatch(holdReasonSentence(), /for example a named file that is not a program/);
});
