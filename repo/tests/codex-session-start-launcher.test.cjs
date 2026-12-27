'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const launcher = require('../scripts/toolkit-codex-session-start.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-session-start-'));
}

function writeFile(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
}

function copyFile(relPath, pluginRoot) {
  const target = path.join(pluginRoot, ...relPath.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, ...relPath.split('/')), target);
}

// The real source hooks, so the fixture keeps up with every hook the plugin ships.
function writeSourceHooks(pluginRoot) {
  copyFile('.codex-plugin/hooks/hooks.json', pluginRoot);
}

// The installed commandWindows for one hook, with ${PLUGIN_ROOT} replaced the way Codex does.
function installedWindowsCommand(pluginRoot, event = 'SessionStart') {
  const hooks = JSON.parse(fs.readFileSync(path.join(pluginRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
  return hooks.hooks[event][0].hooks[0].commandWindows.split('${PLUGIN_ROOT}').join(pluginRoot.split(path.sep).join('/'));
}

function withoutCurrentFolderGuard(env) {
  const result = { ...env };
  for (const key of Object.keys(result)) if (key.toLowerCase() === 'nodefaultcurrentdirectoryinexepath') delete result[key];
  return result;
}

function createPluginFixture(root, bridgeText) {
  const pluginRoot = path.join(root, "plugin root with spaces & brackets [safe] (quoted 'path')", 'ai-agent-toolkit');
  copyFile(setup.SESSION_START_LAUNCHER_REL_PATH, pluginRoot);
  copyFile(setup.SESSION_START_POWERSHELL_REL_PATH, pluginRoot);
  copyFile(setup.HELPER_HOOK_POWERSHELL_REL_PATH, pluginRoot);
  copyFile(setup.CHECKPOINT_HOOK_POWERSHELL_REL_PATH, pluginRoot);
  writeSourceHooks(pluginRoot);
  writeFile(path.join(pluginRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), bridgeText);
  setup.prepareInstalledSessionStart(pluginRoot);
  return pluginRoot;
}

function createRealBridgePluginFixture(root) {
  const pluginRoot = path.join(root, 'real bridge plugin');
  for (const relPath of [
    setup.SESSION_START_LAUNCHER_REL_PATH,
    setup.SESSION_START_POWERSHELL_REL_PATH,
    'repo/scripts/toolkit-local-bridge.cjs',
    'repo/scripts/setup-codex-toolkit-plugin.cjs',
    'repo/scripts/toolkit-staging-generations.cjs',
    'repo/scripts/toolkit-antigravity-project-skills.cjs',
    'repo/scripts/toolkit-skill-copies.cjs',
    'repo/scripts/toolkit-record-file.cjs',
    'repo/scripts/toolkit-n8n-official-skills.cjs',
    'repo/scripts/claude-process-launch.cjs',
    'repo/scripts/toolkit-claude-plugin-registry.cjs',
    'repo/scripts/toolkit-git-bash.cjs',
    'repo/scripts/toolkit-claude-account-copy.cjs',
    'repo/scripts/toolkit-update-marker.cjs',
    'repo/scripts/toolkit-update-lock.cjs',
    'repo/scripts/toolkit-process-owner.cjs',
    'repo/scripts/toolkit-update-notice.cjs',
    'repo/scripts/toolkit-update-report-causes.cjs',
    'repo/scripts/toolkit-memory-tidy-tombstones.cjs',
    'repo/scripts/toolkit-memory-tidy-words.cjs',
    'repo/scripts/toolkit-canonical-path.cjs',
    'repo/scripts/toolkit-global-rules.cjs',
    'repo/scripts/toolkit-managed-block.cjs',
    'repo/scripts/codex-delegation-common.cjs',
    'repo/scripts/codex-delegation-backup.cjs',
    'repo/scripts/codex-config-load-check.cjs',
    'repo/scripts/codex-previous-folder.cjs',
    'repo/scripts/codex-setup-journal.cjs',
    'repo/scripts/codex-setup-refusals.cjs',
    'repo/scripts/codex-toml-sections.cjs',
    'repo/scripts/codex-app-server.cjs',
    'repo/scripts/toolkit-secret-words.cjs',
    'repo/scripts/toolkit-run-to-end.cjs',
    'repo/scripts/toolkit-git-words.cjs',
    'skills/secure-ci-cd/scripts/secret-patterns.cjs',
    'repo/contracts/agent-rules/global-rules.md',
    'repo/contracts/agent-rules/n8n-safety-router-adapter.md',
    'repo/contracts/toolkit-local-bridge/version.json',
    'repo/scripts/toolkit-version.cjs',
    'repo/scripts/toolkit-user-state.cjs',
  ]) copyFile(relPath, pluginRoot);
  writeSourceHooks(pluginRoot);
  setup.prepareInstalledSessionStart(pluginRoot);
  return pluginRoot;
}

// A Windows hook run starts PowerShell, which starts PowerShell again for the hook script and then
// Node. The first PowerShell start in a CI job pays a one-time cost: in 32 main runs the first such
// case took 3.3 to 12.7 s when it passed (median 4.5 s), the later ones about 0.5 s, and once the
// chain needed about 37 s, past the old 30 s limit. 90 s keeps clear headroom inside the file's
// 120 s budget, and a run that still overruns says so instead of failing as a bare null status.
const WINDOWS_HOOK_TIMEOUT_MS = 90000;

function runWindowsCommand(exe, args, options) {
  const result = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, ...options, timeout: WINDOWS_HOOK_TIMEOUT_MS });
  if (result.error?.code === 'ETIMEDOUT') assert.fail(`${path.basename(exe)} did not finish within ${WINDOWS_HOOK_TIMEOUT_MS / 1000} s`);
  return result;
}

function runWindowsHook(pluginRoot, input = '', extraEnv = {}) {
  const powershellPath = path.join(
    process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'
  );
  const command = installedWindowsCommand(pluginRoot);
  return runWindowsCommand(powershellPath, ['-NoProfile', '-NonInteractive', '-Command', command], {
    cwd: repoRoot,
    env: { ...process.env, PATH: '', ...extraEnv },
    input,
  });
}

function captureLauncherWarning(bridge) {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    assert.equal(launcher.main(launcher.HOOK_ARGS, { bridge }), 0);
  } finally {
    console.log = original;
  }
  return lines.join('\n');
}

test('SessionStart launcher no longer carries the removed stack-selection startup branch', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-codex-session-start.cjs'), 'utf8');
  assert.doesNotMatch(source, /stack_session|assertCurrentStackSelectionSession|STACK_STARTUP_UNVERIFIED/);
  assert.equal(require('../scripts/toolkit-stack-selection.cjs').assertCurrentStackSelectionSession, undefined);
});

test('hook-safe Node launcher converts thrown and returned non-zero outcomes to one visible skip', () => {
  const thrown = captureLauncherWarning({ run() { throw new Error('private path must not escape'); } });
  const returned = captureLauncherWarning({ run() { return { status: 9 }; } });
  for (const output of [thrown, returned]) {
    assert.equal(output, launcher.WARNING);
    assert.doesNotMatch(output, /private path|Users[\\/]|\.env|token/i);
  }
});

test('hook-safe Node launcher suppresses prior bridge output when maintenance later fails', () => {
  const output = captureLauncherWarning({
    run() {
      console.log('private preflight path C:\\Users\\Example\\project');
      console.error('private diagnostic');
      throw new Error('later failure');
    }
  });
  assert.equal(output, launcher.WARNING);
  assert.doesNotMatch(output, /private|Users|diagnostic|later failure/i);
});

test('hook-safe Node launcher captures dependency-load output before a load failure', () => {
  const dependencies = {};
  Object.defineProperty(dependencies, 'bridge', {
    get() {
      console.error('private module-load diagnostic');
      throw new Error('module load failed');
    }
  });
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    assert.equal(launcher.main(launcher.HOOK_ARGS, dependencies), 0);
  } finally {
    console.log = original;
  }
  const output = lines.join('\n');
  assert.equal(output, launcher.WARNING);
  assert.doesNotMatch(output, /private|module-load|load failed/i);
});

test('hook-safe Node launcher replays bridge stdout and stderr only after success', () => {
  const stdout = [];
  const stderr = [];
  const originalStdoutWrite = process.stdout.write;
  const originalStderrWrite = process.stderr.write;
  process.stdout.write = (chunk) => { stdout.push(String(chunk)); return true; };
  process.stderr.write = (chunk) => { stderr.push(String(chunk)); return true; };
  try {
    assert.equal(launcher.main(launcher.HOOK_ARGS, {
      bridge: {
        run() {
          console.log('bridge success');
          console.error('bridge warning');
          return { status: 0 };
        }
      }
    }), 0);
  } finally {
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
  }
  assert.equal(stdout.join(''), 'bridge success\n');
  assert.equal(stderr.join(''), 'bridge warning\n');
});

test('hook-safe Node launcher fails closed when bridge output exceeds the capture ceiling', () => {
  const output = captureLauncherWarning({
    run() {
      process.stdout.write('x'.repeat(launcher.MAX_CAPTURE_BYTES + 1));
      return { status: 0 };
    }
  });
  assert.equal(output, launcher.WARNING);
});

test('manual bridge command retains a non-zero exit for an equivalent explicit configuration failure', () => {
  const root = tmpRoot();
  const result = spawnSync(process.execPath, [
    path.join(repoRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'),
    '--copy-antigravity-skills', '--write', '--hub', path.join(root, 'hub', 'current')
  ], {
    env: { ...process.env, HOME: root, USERPROFILE: root },
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--copy-antigravity-skills requires --antigravity-project-root/);
});

test('the launcher leaves the hook input on stdin for the bridge before reading it for the governance line', () => {
  const root = tmpRoot();
  const pluginRoot = path.join(root, 'plugin');
  copyFile(setup.SESSION_START_LAUNCHER_REL_PATH, pluginRoot);
  writeFile(path.join(pluginRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), [
    "'use strict';",
    "const fs = require('node:fs');",
    "exports.run = () => { console.log('bridge stdin=' + fs.readFileSync(0, 'utf8')); return { status: 0 }; };",
    '',
  ].join('\n'));
  const result = spawnSync(process.execPath, [path.join(pluginRoot, ...setup.SESSION_START_LAUNCHER_REL_PATH.split('/')), ...launcher.HOOK_ARGS], {
    input: '{"source":"startup"}', encoding: 'utf8', timeout: 30000, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /bridge stdin=\{"source":"startup"\}/);
});

test('Windows launcher uses exact Node metadata, preserves stdin and output, and handles metacharacter paths', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, [
    "'use strict';",
    "const fs = require('node:fs');",
    "exports.run = (args) => { console.log('bridge args=' + args.join(' ') + '; stdin=' + fs.readFileSync(0, 'utf8')); return { status: 0 }; };",
    '',
  ].join('\n'));
  const result = runWindowsHook(pluginRoot, '{"source":"startup"}');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /bridge args=--hook --sync-enabled --write --sync-source codex-plugin; stdin=\{"source":"startup"\}/);
  assert.equal(result.stderr, '');
});

test('Windows installed commands use a full PowerShell path and -File with no nested command text', () => {
  const command = setup.windowsSessionStartCommand('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${PLUGIN_ROOT}/repo/scripts/toolkit-codex-session-start.ps1" ; exit $LASTEXITCODE');
  assert.doesNotMatch(command, /\$env:|(?:^|\s)-Command(?:\s|$)|&\s*[{'"]/i);
  assert.doesNotMatch(command, /\.sh(?:["\s]|$)|(?:^|[\\/])code(?:\.exe)?(?:["\s]|$)/i);
  assert.match(setup.windowsHelperHookCommand('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'), /-File "\$\{PLUGIN_ROOT\}\/repo\/scripts\/toolkit-codex-helper-hook\.ps1" ; exit \$LASTEXITCODE$/);
  assert.match(setup.windowsCheckpointHookCommand('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'), /-File "\$\{PLUGIN_ROOT\}\/repo\/scripts\/toolkit-programme-checkpoint-hook\.ps1" ; exit \$LASTEXITCODE$/);
  assert.throws(() => setup.prepareInstalledSessionStart(path.join(tmpRoot(), 'cache $dollar'), { platform: 'win32' }), /cannot carry safely/);
});

test('Windows hook commands never run a planted node or powershell from the opened folder, under cmd and PowerShell', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, [
    "'use strict';",
    "const fs = require('node:fs');",
    "exports.run = () => { console.log('real session-start; stdin=' + fs.readFileSync(0, 'utf8')); return { status: 0 }; };",
    '',
  ].join('\n'));
  writeFile(path.join(pluginRoot, 'repo', 'scripts', 'toolkit-codex-helper-hook.cjs'),
    "'use strict';\nlet input = '';\nprocess.stdin.on('data', (chunk) => { input += chunk; }).on('end', () => { process.stdout.write(JSON.stringify({ real_helper_hook: true, input: JSON.parse(input) })); });\n");
  // The turn-end checkpoint stand-in records its input in a file and answers, as the hook does for a builder whose work is only here.
  const checkpointMarker = path.join(root, 'checkpoint-input.txt');
  const startedMarker = path.join(root, 'checkpoint-started.txt');
  const launches = [];
  writeFile(path.join(pluginRoot, 'repo', 'scripts', 'toolkit-programme-checkpoint-hook.cjs'),
    `'use strict';\nconst fs = require('node:fs');\nfs.appendFileSync(${JSON.stringify(checkpointMarker)}, fs.readFileSync(0, 'utf8') + '\\n');\nfs.appendFileSync(${JSON.stringify(startedMarker)}, process.argv.slice(2).join(' ') + '\\n');\nprocess.stdout.write(JSON.stringify({ decision: 'block', reason: 'caf\\u00e9' }) + '\\n');\nprocess.exitCode = 2;\n`);
  const opened = path.join(root, 'opened folder');
  for (const name of ['node.bat', 'node.cmd', 'powershell.bat', 'powershell.cmd']) writeFile(path.join(opened, name), '@echo planted>"%~dp0planted-marker.txt"\r\n');
  const powershellPath = setup.defaultWindowsPowerShellPath();
  const env = withoutCurrentFolderGuard(process.env);
  const hookInput = JSON.stringify({ tool_name: 'Agent', tool_input: { note: 'caf\u00e9' } });
  for (const [shell, exe, args] of [
    ['cmd', process.env.ComSpec, (command) => ['/C', command]],
    ['powershell', powershellPath, (command) => ['-NoProfile', '-NonInteractive', '-Command', command]],
  ]) {
    const session = runWindowsCommand(exe, args(installedWindowsCommand(pluginRoot, 'SessionStart')), { cwd: opened, env, input: '{"source":"startup"}', windowsVerbatimArguments: shell === 'cmd' });
    assert.equal(session.status, 0, `${shell}: ${session.stderr}`);
    assert.match(session.stdout, /real session-start; stdin=\{"source":"startup"\}/, shell);
    const helper = runWindowsCommand(exe, args(installedWindowsCommand(pluginRoot, 'PreToolUse')), { cwd: opened, env, input: hookInput, windowsVerbatimArguments: shell === 'cmd' });
    assert.equal(helper.status, 0, `${shell}: ${helper.stderr}`);
    assert.deepEqual(JSON.parse(helper.stdout), { real_helper_hook: true, input: JSON.parse(hookInput) }, shell);
    const before = Date.now();
    const stop = runWindowsCommand(exe, args(installedWindowsCommand(pluginRoot, 'Stop')), { cwd: opened, env, input: '{"hook_event_name":"Stop"}', windowsVerbatimArguments: shell === 'cmd' });
    launches.push([before, Date.now()]);
    assert.equal(stop.status, 0, `${shell}: the turn-end launcher never fails a turn`);
    assert.deepEqual(JSON.parse(stop.stdout), { decision: 'block', reason: 'caf\u00e9' }, `${shell}: the hook's answer reaches Codex whole, with nothing of the launcher's own`);
  }
  assert.equal(fs.readFileSync(checkpointMarker, 'utf8'), '{"hook_event_name":"Stop"}\n{"hook_event_name":"Stop"}\n', 'the checkpoint hook got its input under both shells');
  // #1546 row 274: the hook is told when its launcher began, before Node was started, so its own limit counts from there.
  const started = fs.readFileSync(startedMarker, 'utf8').trim().split('\n').map(line => /^--started (\d{13})$/.exec(line)?.[1]);
  launches.forEach(([before, after], index) => assert.ok(started[index] >= before && started[index] < after, `launcher ${index} began at ${started[index]}, between ${before} and ${after}`));
  assert.equal(fs.existsSync(path.join(opened, 'planted-marker.txt')), false, 'no planted file ran');
  // Control: a bare node under cmd.exe in that folder does run the planted file.
  spawnSync(process.env.ComSpec, ['/C', 'node -v'], { cwd: opened, env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(fs.existsSync(path.join(opened, 'planted-marker.txt')), true, 'the control proves the plant would run for a bare name');
});

// #1546 row 274: the turn-end launcher reads setup's runtime file without PowerShell's JSON command.
test('the turn-end launcher starts Node only from a runtime file setup wrote, and says nothing otherwise', { skip: process.platform !== 'win32' }, () => {
  const pluginRoot = createPluginFixture(tmpRoot(), 'exports.run = () => ({ status: 0 });\n');
  writeFile(path.join(pluginRoot, 'repo', 'scripts', 'toolkit-programme-checkpoint-hook.cjs'), "'use strict';\nprocess.stdout.write('ran');\n");
  const runtime = path.join(pluginRoot, '.codex-plugin', 'session-start-runtime.json');
  const node = JSON.stringify(process.execPath);
  const command = installedWindowsCommand(pluginRoot, 'Stop');
  for (const [what, text, right] of [
    ['as setup writes it', fs.readFileSync(runtime, 'utf8'), 'ran'],
    ['on one line, the fields the other way round', `{"node_path":${node},"schema":1}`, 'ran'],
    ['a path with an escaped letter', `{"schema":1,"node_path":${node.replace(/n/, '\\u006e')}}`, 'ran'],
    ['another schema', `{"schema":12,"node_path":${node}}`, ''],
    ['no schema', `{"node_path":${node}}`, ''],
    ['a bare name', '{"schema":1,"node_path":"node.exe"}', ''],
    ['a path where nothing is', `{"schema":1,"node_path":${JSON.stringify(path.join(pluginRoot, 'node.exe'))}}`, ''],
    ['an empty path', '{"schema":1,"node_path":""}', ''],
    ['an empty file', '', ''],
  ]) {
    fs.writeFileSync(runtime, text);
    const { status, stdout, stderr } = runWindowsCommand(setup.defaultWindowsPowerShellPath(), ['-NoProfile', '-NonInteractive', '-Command', command], { env: process.env, input: '{}' });
    assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: right, stderr: '' }, what);
  }
});

test('Codex Desktop Windows host shape reaches the wrapper and Node launcher without file association', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const sentinelDir = path.join(root, 'sentinel commands');
  const codeSentinel = path.join(root, 'code-launched.txt');
  writeFile(path.join(sentinelDir, 'code.cmd'), '@echo launched>"%CODE_SENTINEL%"\r\n');
  const pluginRoot = createPluginFixture(root, [
    "'use strict';",
    "const fs = require('node:fs');",
    "exports.run = (args) => { console.log('node launcher entered; payload=' + JSON.stringify({ argv: process.argv.slice(1), args, stdin: fs.readFileSync(0, 'utf8') })); return { status: 0 }; };",
    '',
  ].join('\n'));
  const result = runWindowsHook(pluginRoot, '{"source":"codex-desktop"}', {
    PATH: sentinelDir,
    CODE_SENTINEL: codeSentinel,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout.match(/node launcher entered; payload=(\{.*\})/)[1]);
  assert.equal(payload.argv[0], path.join(pluginRoot, setup.SESSION_START_LAUNCHER_REL_PATH));
  assert.deepEqual(payload.argv.slice(1), ['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']);
  assert.deepEqual(payload.args, ['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']);
  assert.equal(payload.stdin, '{"source":"codex-desktop"}');
  assert.equal(fs.existsSync(codeSentinel), false, 'Toolkit SessionStart must not launch VS Code');
});

test('Codex Desktop Windows host shape preserves optional-maintenance non-fatal exit behavior', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, "'use strict';\nexports.run = () => ({ status: 9 });\n");
  const result = runWindowsHook(pluginRoot, '{"source":"startup"}');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout.trim(), launcher.WARNING);
  assert.equal(result.stderr, '');
});
test('Windows launcher reports an unavailable Node runtime without a red exit or private path', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, "'use strict';\nexports.run = () => ({ status: 0 });\n");
  const runtimePath = path.join(pluginRoot, ...setup.SESSION_START_RUNTIME_REL_PATH.split('/'));
  fs.writeFileSync(runtimePath, `${JSON.stringify({ schema: 1, node_path: path.join(root, 'missing-node.exe') }, null, 2)}\n`);
  const result = runWindowsHook(pluginRoot);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout.trim(), launcher.WARNING);
  assert.doesNotMatch(result.stdout, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
});

test('Windows launcher rejects unsupported runtime metadata and relative Node paths safely', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, "'use strict';\nexports.run = () => ({ status: 0 });\n");
  const runtimePath = path.join(pluginRoot, ...setup.SESSION_START_RUNTIME_REL_PATH.split('/'));
  for (const runtime of [
    { schema: 2, node_path: process.execPath },
    { schema: 1, node_path: 'node.exe' },
  ]) {
    fs.writeFileSync(runtimePath, `${JSON.stringify(runtime, null, 2)}\n`);
    const result = runWindowsHook(pluginRoot);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout.trim(), launcher.WARNING);
  }
});

test('old bare-node command reproduces a pre-JavaScript red exit when Node is absent from PATH', { skip: process.platform !== 'win32' }, () => {
  const oldCommand = 'node "${PLUGIN_ROOT}/repo/scripts/toolkit-local-bridge.cjs" --hook --sync-enabled --write --sync-source codex-plugin';
  const result = spawnSync(oldCommand, [], {
    cwd: repoRoot,
    env: { ...process.env, PATH: '', PLUGIN_ROOT: repoRoot },
    encoding: 'utf8',
    shell: true,
    timeout: 30000,
    windowsHide: true,
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /node.*not recognized/i);
});

test('near-concurrent hook launchers permit at most one protected mutation and leave no lock residue', async () => {
  const root = tmpRoot();
  const pluginRoot = createPluginFixture(root, [
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'exports.run = () => {',
    '  const lock = path.join(process.env.TEST_HUB, "update.lock");',
    '  const mutation = path.join(process.env.TEST_HUB, "mutation.log");',
    '  fs.mkdirSync(process.env.TEST_HUB, { recursive: true });',
    '  let fd;',
    '  try { fd = fs.openSync(lock, "wx"); } catch (error) { if (error.code === "EEXIST") { console.log("safe live-lock skip"); return { status: 0 }; } throw error; }',
    '  try { fs.appendFileSync(mutation, "write\\n"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400); }',
    '  finally { fs.closeSync(fd); fs.rmSync(lock, { force: true }); }',
    '  return { status: 0 };',
    '};',
    '',
  ].join('\n'));
  const scriptPath = path.join(pluginRoot, ...setup.SESSION_START_LAUNCHER_REL_PATH.split('/'));
  const hub = path.join(root, 'hub');
  const runOne = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...launcher.HOOK_ARGS], {
      env: { ...process.env, TEST_HUB: hub, PLUGIN_ROOT: pluginRoot },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (status) => resolve({ status, stdout, stderr }));
  });
  const results = await Promise.all([runOne(), runOne()]);
  for (const result of results) assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.readFileSync(path.join(hub, 'mutation.log'), 'utf8'), 'write\n');
  assert.equal(fs.existsSync(path.join(hub, 'update.lock')), false);
  assert.deepEqual(fs.readdirSync(hub).filter((name) => /recovery|staging|displaced/i.test(name)), []);
});

test('near-concurrent launchers execute the real bridge safely in an isolated home', async () => {
  const root = tmpRoot();
  const pluginRoot = createRealBridgePluginFixture(root);
  const scriptPath = path.join(pluginRoot, ...setup.SESSION_START_LAUNCHER_REL_PATH.split('/'));
  const runOne = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...launcher.HOOK_ARGS], {
      cwd: root,
      env: { ...process.env, HOME: root, USERPROFILE: root, PLUGIN_ROOT: pluginRoot },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (status) => resolve({ status, stdout, stderr }));
  });

  const results = await Promise.all([runOne(), runOne()]);
  for (const result of results) {
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /SessionStart skipped optional maintenance/i);
  }
  const toolkitHome = path.join(root, '.ai-agent-toolkit');
  if (fs.existsSync(toolkitHome)) {
    assert.deepEqual(fs.readdirSync(toolkitHome).filter((name) => /update\.lock|recovery|staging|displaced/i.test(name)), []);
  }
});
