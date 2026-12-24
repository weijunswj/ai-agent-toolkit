'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { TOOLKIT_VERSION } = require('../scripts/toolkit-version.cjs');
const { AGENT_HOST_MARKER_NAMES } = require('../scripts/agent-host-markers.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const script = path.join(repoRoot, 'repo', 'scripts', 'setup-toolkit.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-setup-'));
}

function isolatedHomeEnv(root) {
  const fakeCodex = createFakeCodexAppServer(root);
  const temp = path.join(root, 'tmp');
  fs.mkdirSync(temp, { recursive: true });
  return {
    // Pinned explicitly: run() spreads process.env, so an absent key would inherit a temp folder.
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    PATH: process.env.PATH || '',
    ...(process.platform === 'win32' ? {
      SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT || process.env.WINDIR || '',
      WINDIR: process.env.WINDIR || process.env.SystemRoot || process.env.SYSTEMROOT || '',
      COMSPEC: process.env.COMSPEC || '',
      PATHEXT: process.env.PATHEXT || '',
      PSModulePath: process.env.PSModulePath || process.env.PSMODULEPATH || '',
    } : {}),
    USERPROFILE: root,
    HOME: root,
    // Pinned explicitly: an inherited value would otherwise point setup at the real Claude settings.
    CLAUDE_CONFIG_DIR: path.join(root, '.claude'),
    AI_AGENT_TOOLKIT_CONTROL_ROOT: path.join(root, '.ai-agent-toolkit', 'agent-control'),
    CODEX_HOME: path.join(root, '.codex'),
    CODEX_TOOLKIT_CODEX_CLI: fakeCodex,
    LOCALAPPDATA: path.join(root, 'local-app-data'),
    VIRTUAL_ENV: '',
    CONDA_PREFIX: '',
    UV_PYTHON: '',
    // Blanked: setup stops when the app that started it differs from --host, and tests run inside both apps.
    ...noHostMarkers()
  };
}

function noHostMarkers() {
  return Object.fromEntries(AGENT_HOST_MARKER_NAMES.map((name) => [name, '']));
}

function writeFile(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text, 'utf8');
}

function createFakeCodexAppServer(root) {
  const fakeCodex = path.join(root, 'fake-codex-app-server.cjs');
  writeFile(fakeCodex, [
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const readline = require('node:readline');",
    "const rl = readline.createInterface({ input: process.stdin });",
    "rl.on('line', (line) => {",
    "  const message = JSON.parse(line);",
    "  if (message.method === 'initialize') process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + '\\n');",
    "  if (message.method === 'experimentalFeature/list') {",
    "    const v1 = process.env.SETUP_FAKE_CODEX_RUNTIME === 'v1';",
    "    process.stdout.write(JSON.stringify({ id: message.id, result: { data: [{ name: 'multi_agent_v2', enabled: !v1 }, { name: 'multi_agent', enabled: v1 }] } }) + '\\n');",
    "  }",
    "  if (message.method === 'config/read') process.stdout.write(JSON.stringify({ id: message.id, result: { config: {} } }) + '\\n');",
    "  if (message.method === 'config/batchWrite') {",
    "    if (process.env.SETUP_FAKE_CODEX_EDITOR_LOG) fs.appendFileSync(process.env.SETUP_FAKE_CODEX_EDITOR_LOG, 'config/batchWrite\\n');",
    "    const target = path.join(process.env.CODEX_HOME, 'config.toml');",
    "    const text = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';",
    "    const separator = text ? (text.endsWith('\\n') ? '\\n' : '\\n\\n') : '';",
    "    const edits = message.params.edits;",
    "    const values = Object.fromEntries(edits.map((edit) => [edit.keyPath.split('.').at(-1), edit.value]));",
    "    const v1 = Object.hasOwn(values, 'max_threads');",
    "    const table = v1 ? '[agents]' : '[features.multi_agent_v2]';",
    "    const body = v1",
    "      ? 'max_threads = ' + values.max_threads + '\\nmax_depth = ' + values.max_depth + '\\n'",
    "      : 'enabled = ' + values.enabled + '\\nmax_concurrent_threads_per_session = ' + values.max_concurrent_threads_per_session + '\\nroot_agent_usage_hint_text = ' + JSON.stringify(values.root_agent_usage_hint_text) + '\\nsubagent_usage_hint_text = ' + JSON.stringify(values.subagent_usage_hint_text) + '\\n';",
    "    const replacement = table + '\\n' + body;",
    "    const escapedTable = table.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');",
    "    const tablePattern = new RegExp('^(' + escapedTable + '[ \\t]*\\\\r?\\\\n)', 'm');",
    "    fs.writeFileSync(target, tablePattern.test(text) ? text.replace(tablePattern, '$1' + body) : text + separator + replacement);",
    "    process.stdout.write(JSON.stringify({ id: message.id, result: {} }) + '\\n');",
    "  }",
    '});',
    ''
  ].join('\n'));
  return fakeCodex;
}

// Setup tests written before the Codex instruction limit question answer it with keep (nothing
// recorded, so config.toml is left alone); tests of that question pass codexDocLimitQuestion: true.
function withDocLimitAnswer(args, options) {
  if (options.codexDocLimitQuestion || !args.some((arg) => arg === '--execute' || arg === '--plan')
    || args.some((arg) => /^--(enable|disable|keep)-codex-doc-limit$/.test(arg))) return args;
  return [...args, '--keep-codex-doc-limit'];
}

function run(args, options = {}) {
  return spawnSync(process.execPath, [script, ...withDocLimitAnswer(args, options)], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, ...noHostMarkers(), ...(options.env || {}) },
    input: options.input,
    timeout: options.timeout || 120000,
    windowsHide: true
  });
}

function runTestGit(cwd, args) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true
  });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return (result.stdout || '').trim();
}

function createMinimalSetupRepo(root, options = {}) {
  writeFile(path.join(root, 'AGENTS.md'), '# fake toolkit repo\n');
  // The sources setup renders the global rules from, and the package version they carry.
  for (const rel of ['repo/contracts/agent-rules/global-rules.md', 'repo/contracts/agent-rules/n8n-safety-router-adapter.md',
    'repo/contracts/toolkit-local-bridge/version.json']) {
    writeFile(path.join(root, rel), fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
  }
  writeFile(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({
    name: 'ai-agent-toolkit', version: TOOLKIT_VERSION, skills: './skills', hooks: './.claude-plugin/hooks/hooks.json'
  }, null, 2));
  writeFile(path.join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({
    name: 'ai-agent-toolkit', version: TOOLKIT_VERSION, hooks: './.codex-plugin/hooks/hooks.json'
  }, null, 2));
  writeFile(path.join(root, '.claude-plugin', 'hooks', 'hooks.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ matcher: '*', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-local-bridge.cjs" --hook --sync-enabled --write --sync-source claude-plugin' }] }],
      PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-agent-hook.cjs"' }] }]
    }
  }, null, 2));
  writeFile(path.join(root, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'), [
    "'use strict';",
    // Setup's Codex file reader requires this script for its TOML helpers; that require gets the
    // real helpers, and only running it as a command is faked.
    `if (require.main !== module) { module.exports = require(${JSON.stringify(path.join(repoRoot, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'))}); return; }`,
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const write = process.argv.includes('--write');",
    ...(options.rejectZeroConfig ? [
      "const active = path.join(process.env.CODEX_HOME, 'config.toml');",
      "if (fs.existsSync(active) && fs.readFileSync(active, 'utf8').includes('max_threads = 0')) { console.error('Codex plugin CLI cannot load the zero helper cap'); process.exit(40); }",
    ] : []),
    "const refreshMarker = path.join(process.cwd(), 'CODEX_PLUGIN_REFRESHED');",
    "const sourcePath = process.env.SETUP_FAKE_PRIVATE_REPO || process.cwd();",
    "const cachePath = process.env.SETUP_FAKE_PRIVATE_CACHE || path.join(process.cwd(), 'fake-codex-cache');",
    "if (process.env.SETUP_FAKE_PLUGIN_FAILURE === '1') { console.error('synthetic plugin failure'); process.exit(1); }",
    "if (write) fs.appendFileSync(path.join(process.cwd(), 'PLUGIN_SETUP.log'), `${process.argv.slice(2).join(' ')}\\n`);",
    "if (process.env.SETUP_FAKE_CODEX_REFRESH_REQUIRED === '1' && !write && !fs.existsSync(refreshMarker)) { console.error('stale plugin fixture at ' + sourcePath); process.exit(1); }",
    "const summary = { ok: true, version: '" + TOOLKIT_VERSION + "', installed: true, enabled: true, current: true, source_path: sourcePath, cache_path: cachePath, cache_root: cachePath, installed_entry: { installPath: cachePath }, install_path: [sourcePath], hook_trust_status: 'verification-unavailable', hook_execution_status: 'verification unavailable; open /hooks in Codex', hook_trust_message: 'Hook trust verification unavailable; open /hooks in Codex and review the current Toolkit SessionStart hook' };",
    "if (write && process.env.SETUP_FAKE_CODEX_WRITE_FAILURE === '1') { process.stdout.write(JSON.stringify(summary)); console.error('write failed at ' + cachePath); process.exit(41); }",
    "if (write) fs.writeFileSync(refreshMarker, '1');",
    "process.stdout.write(JSON.stringify(summary));",
    'process.exit(0);', ''
  ].join('\n'));
  writeFile(path.join(root, 'repo', 'scripts', 'setup-claude-toolkit-plugin.cjs'), [
    "'use strict';",
    "const crypto = require('node:crypto');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const write = process.argv.includes('--write');",
    "const refreshMarker = path.join(process.cwd(), 'CLAUDE_PLUGIN_REFRESHED');",
    "const sourcePath = process.env.SETUP_FAKE_PRIVATE_REPO || process.cwd();",
    "const cachePath = process.env.SETUP_FAKE_PRIVATE_CACHE || path.join(process.cwd(), 'fake-claude-cache');",
    "if (write) fs.appendFileSync(path.join(process.cwd(), 'CLAUDE_PLUGIN_SETUP.log'), `${process.argv.slice(2).join(' ')}\\n`);",
    "if (process.env.SETUP_FAKE_CLAUDE_REFRESH_REQUIRED === '1' && !write && !fs.existsSync(refreshMarker)) { console.error('stale plugin fixture at ' + sourcePath); process.exit(1); }",
    "const active = process.env.SETUP_FAKE_CLAUDE_ENFORCEMENT !== '0' && process.env.SETUP_FAKE_CLAUDE_TRUST !== '0';",
    "const proof = active ? { schema: 3, source: 'claude-plugin-list', plugin_version: '" + TOOLKIT_VERSION + "', cache_identity: crypto.createHash('sha256').update(path.resolve(cachePath)).digest('hex'), hook_sha256: 'b'.repeat(64), controller_sha256: 'c'.repeat(64), process_launch_sha256: 'e'.repeat(64), agent_hook_sha256: 'd'.repeat(64) } : null;",
    "const summary = { ok: true, version: '" + TOOLKIT_VERSION + "', scope: 'user', current: true, installed_current: true, enabled: true, strict_enforcement_verified: active, enforcement_verified: active, source_path: sourcePath, source_identity: 'claude-plugin-registry', cache_path: cachePath, registered_version: '" + TOOLKIT_VERSION + "', registration_current: true, installed_entry: { installPath: cachePath }, install_path: [sourcePath], trusted: process.env.SETUP_FAKE_CLAUDE_TRUST !== '0', hook_active: active, activation_proof: proof };",
    "if (write && process.env.SETUP_FAKE_CLAUDE_WRITE_FAILURE === '1') { process.stdout.write(JSON.stringify(summary)); console.error('write failed at ' + cachePath); process.exit(42); }",
    "if (write) fs.writeFileSync(refreshMarker, '1');",
    "process.stdout.write(JSON.stringify(summary));",
    'process.exit(0);', ''
  ].join('\n'));
  writeFile(path.join(root, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), [
    "'use strict';",
    // Setup loads the bridge as a module for the Antigravity refresh lock: that is the real bridge's lock.
    // Run as a script (audit, sync), this stays the fake below.
    `if (require.main !== module) { const real = require(${JSON.stringify(path.join(repoRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'))}); module.exports = { acquireLock: real.acquireLock, releaseLock: real.releaseLock }; return; }`,
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const args = process.argv.slice(2);",
    "if (args.includes('--write')) fs.appendFileSync(path.join(process.cwd(), 'BRIDGE_ARGS.log'), `${args.join(' ')}\\n`);",
    "if (args.includes('--audit')) {",
    "  if (process.env.SETUP_FAKE_AUDIT_COUNT_PATH) {",
    "    const countPath = process.env.SETUP_FAKE_AUDIT_COUNT_PATH;",
    "    const count = fs.existsSync(countPath) ? Number(fs.readFileSync(countPath, 'utf8')) + 1 : 1;",
    "    fs.writeFileSync(countPath, String(count));",
    "    if (process.env.SETUP_FAKE_CONFIG_DRIFT_CONTENT && count === Number(process.env.SETUP_FAKE_CONFIG_DRIFT_ON_AUDIT || '2')) {",
    "      const configPath = path.join(process.env.CODEX_HOME, 'config.toml');",
    "      fs.mkdirSync(path.dirname(configPath), { recursive: true });",
    "      fs.writeFileSync(configPath, process.env.SETUP_FAKE_CONFIG_DRIFT_CONTENT);",
    "    }",
    "  }",
    "  const fallback = { update_report_enabled: true, update_report_open_enabled: false, update_report_retention_days: 7, codex_plugin_auto_refresh_enabled: false, repo_auto_update: { enabled: false, last_status: 'configured', repo_path: '' }, update_report_cleanup: { retention_days: 7, deleted_count: 0, error_count: 0, report_log_directory: path.join(process.cwd(), 'tmp-reports') }, targets: { opencode: { detected: false, enabled: false, synced: false, status: 'not detected', synced_version: '', path: '' }, ag2: { detected: false, enabled: false, synced: false, status: 'not detected', synced_version: '', path: '' } } };",
    "  process.stdout.write(process.env.SETUP_FAKE_AUDIT_MALFORMED === '1' ? 'not-json' : JSON.stringify(process.env.SETUP_FAKE_AUDIT_JSON ? JSON.parse(process.env.SETUP_FAKE_AUDIT_JSON) : fallback));",
    "}",
    'process.exit(0);', ''
  ].join('\n'));
  writeFile(path.join(root, 'repo', 'scripts', 'validate-toolkit.cjs'), options.validationFailure
    ? "'use strict';\nconsole.error('synthetic validation failure');\nprocess.exit(1);\n"
    : "'use strict';\nprocess.exit(0);\n");
  writeFile(path.join(root, 'repo', 'tests', 'toolkit-local-bridge-hook-light.test.cjs'), "'use strict';\nconst test = require('node:test');\ntest('fake hook light', () => {});\n");
}

function createGitBackedSetupRepo(root, options = {}) {
  const origin = path.join(root, 'origin.git');
  const setupRepo = path.join(root, 'repo');
  fs.mkdirSync(setupRepo, { recursive: true });
  runTestGit(root, ['init', '--bare', origin]);
  // No background repack: tests snapshot origin.git byte for byte, and a detached auto gc after a
  // push can rewrite it mid-test (seen on Linux CI once setup's script closure grew).
  runTestGit(origin, ['config', 'receive.autogc', 'false']);
  runTestGit(origin, ['config', 'gc.auto', '0']);
  runTestGit(origin, ['config', 'maintenance.auto', 'false']);
  runTestGit(setupRepo, ['init']);
  runTestGit(setupRepo, ['config', 'gc.auto', '0']);
  runTestGit(setupRepo, ['config', 'maintenance.auto', 'false']);
  runTestGit(setupRepo, ['checkout', '-b', 'main']);
  runTestGit(setupRepo, ['config', 'user.email', 'setup-test@example.invalid']);
  runTestGit(setupRepo, ['config', 'user.name', 'Setup Test']);
  createMinimalSetupRepo(setupRepo, options);
  runTestGit(setupRepo, ['add', '.']);
  runTestGit(setupRepo, ['commit', '-m', 'base']);
  runTestGit(setupRepo, ['remote', 'add', 'origin', origin]);
  runTestGit(setupRepo, ['push', '-u', 'origin', 'main']);
  return { origin, setupRepo };
}

// The real setup scripts plus every local script they require, followed through require('./x.cjs').
// The Codex plugin helper stays the fake one, which hands a require on to the real helpers, and the
// bridge stays the fake one setup runs as a command (session start's Antigravity refresh requires the real
// bridge only when it takes its lock, which setup never does).
const FAKE_SCRIPTS = new Set(['repo/scripts/setup-codex-toolkit-plugin.cjs', 'repo/scripts/toolkit-local-bridge.cjs']);
function realSetupScriptClosure() {
  const names = new Set();
  const pending = ['repo/scripts/setup-toolkit.cjs', 'repo/scripts/setup-toolkit-core.cjs', 'repo/scripts/setup-claude-toolkit-plugin.cjs'];
  while (pending.length) {
    const name = pending.pop();
    if (names.has(name) || FAKE_SCRIPTS.has(name)) continue;
    names.add(name);
    const text = fs.readFileSync(path.join(repoRoot, name), 'utf8');
    for (const match of text.matchAll(/require\(['"](\.\.?\/[\w./-]+\.cjs)['"]\)/g)) pending.push(path.posix.normalize(path.posix.join(path.posix.dirname(name), match[1])));
  }
  return [...names];
}

function createGitBackedRealSetupRepo(root) {
  const result = createGitBackedSetupRepo(root);
  for (const name of realSetupScriptClosure()) {
    writeFile(
      path.join(result.setupRepo, name),
      fs.readFileSync(path.join(repoRoot, name), 'utf8')
    );
  }
  runTestGit(result.setupRepo, ['add', 'repo/scripts', 'skills']);
  runTestGit(result.setupRepo, ['commit', '-m', 'real setup scripts']);
  runTestGit(result.setupRepo, ['push', 'origin', 'main']);
  return result;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function createFakeManagedSetupScript(root, options = {}) {
  const managedPath = path.join(root, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
  const scriptPath = path.join(managedPath, 'repo', 'scripts', 'setup-toolkit.cjs');
  const exitCode = Number.isInteger(options.exitCode) ? options.exitCode : 23;
  const beginLines = options.duplicateBegin ? 2 : (options.omitBegin ? 0 : 1);
  const completeLines = options.duplicateComplete ? 2 : (options.omitComplete ? 0 : 1);
  const bankStream = options.bankStream === 'stderr' ? 2 : 1;
  writeFile(scriptPath, [
    '#!/usr/bin/env node', "'use strict';", "const fs = require('node:fs');", "const crypto = require('node:crypto');",
    "const protocol = 'setup-toolkit-managed-question-bank-v2';",
    `const bank = ${JSON.stringify([
      ...Array.from({ length: beginLines }, () => '<!-- setup-toolkit-question-bank:begin -->\r\n'),
      '# Toolkit setup choices\r\n',
      'Bank reference: 0123-4567-89AB-CDEF\r\n',
      ...Array.from({ length: completeLines }, () => '<!-- setup-toolkit-question-bank:complete -->\r\n'),
    ].join(''))};`,
    "if (process.argv.length === 3 && process.argv[2] === '--managed-question-bank-protocol-probe') {",
    ...(options.identityMismatch
      ? ["  process.stdout.write(JSON.stringify({ protocol: 'mismatch' }) + '\\n');"]
      : ["  process.stdout.write(JSON.stringify({ protocol, question_bank_stream: 'stdout', control_fd: 3, acknowledgement_fd: 4, pause_status: 23 }) + '\\n');"]),
    "  process.exit(0);",
    "}",
    ...(options.argsLogPath ? [`fs.writeFileSync(${JSON.stringify(options.argsLogPath)}, JSON.stringify({ argv: process.argv.slice(2), depth: process.env.AI_AGENT_TOOLKIT_MANAGED_DELEGATION_DEPTH || '', workingFolder: process.env.AI_AGENT_TOOLKIT_SETUP_START_FOLDER || '' }));`] : []),
    ...(options.stdinLogPath ? [`fs.writeFileSync(${JSON.stringify(options.stdinLogPath)}, fs.readFileSync(0, 'utf8'));`] : []),
    ...(options.stdinHexLogPath ? [`fs.writeFileSync(${JSON.stringify(options.stdinHexLogPath)}, fs.readFileSync(0).toString('hex'));`] : []),
    ...(options.hang ? ["Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);"] : []),
    ...(options.signal ? ["process.kill(process.pid, 'SIGTERM');"] : []),
    ...(options.emitQuestionBank === false ? [] : [`fs.writeSync(${bankStream}, bank);`]),
    ...(options.emitQuestionBank === false || options.controlReceipt === false ? [] : [
      "fs.writeSync(3, JSON.stringify({ protocol, event: 'question-bank-complete', stream: 'stdout', begin_markers: 1, complete_markers: 1, question_count: 1, bank_byte_length: Buffer.byteLength(bank), bank_sha256: crypto.createHash('sha256').update(bank).digest('hex') }) + '\\n');",
    ]),
    ...(options.emitQuestionBank === false || options.controlReceipt === false ? [] : [
      "const acknowledgement = fs.readFileSync(4, 'utf8').trim();",
      "if (acknowledgement !== 'question-bank-visible') process.exit(91);",
    ]),
    ...(options.extraLines || []),
    // The real child says which answer it waits for.
    ...(exitCode === 23 && options.emitQuestionBank !== false ? ["console.error('SETUP PAUSED: Setup question bank requires an answer: reply yes, no or changes such as 3.5=off, after the bank reference.');"] : []),
    `process.exit(${exitCode});`, ''
  ].join('\n'));
  writeFile(path.join(managedPath, 'AGENTS.md'), '# fake managed toolkit repo\n');
  runTestGit(managedPath, ['init']);
  runTestGit(managedPath, ['checkout', '-b', 'main']);
  runTestGit(managedPath, ['config', 'user.email', 'setup-test@example.invalid']);
  runTestGit(managedPath, ['config', 'user.name', 'Setup Test']);
  runTestGit(managedPath, ['add', '.']);
  runTestGit(managedPath, ['commit', '-m', 'managed setup']);
  return { managedPath, scriptPath };
}

function runWithUnclosedStdin(scriptPath, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...withDocLimitAnswer(args, options)], {
      cwd: options.cwd || repoRoot,
      env: { ...process.env, ...(options.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
    });
    let stdout = ''; let stderr = '';
    let stdinClosed = false;
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (!stdinClosed && options.closeStdinAfterOutput && stdout.includes(options.closeStdinAfterOutput)) {
        stdinClosed = true;
        child.stdin.end(options.inputBeforeClose || undefined);
      }
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`setup did not exit\n${stdout}\n${stderr}`)); }, options.deadlineMs || 120000);
    child.on('error', (error) => { clearTimeout(timer); child.stdin.destroy(); reject(error); });
    child.on('exit', (code) => { clearTimeout(timer); child.stdin.destroy(); resolve({ code, stdout, stderr }); });
  });
}

function codexConfig(root) {
  return path.join(root, '.codex', 'config.toml');
}

function backupFiles(root) {
  const location = path.join(root, '.ai-agent-toolkit', 'backups', 'codex-delegation');
  if (!fs.existsSync(location)) return [];
  return fs.readdirSync(location, { recursive: true });
}

// Question-bank helpers shared by the toolkit-setup-orchestrator test files.
const core = require('../scripts/setup-toolkit-core.cjs');

function displayedBankReference(output) {
  const match = String(output || '').match(/Bank reference: ([0-9A-HJKMNP-TV-Z-]+)/);
  assert.ok(match, output);
  return match[1];
}

function auditFixture({ retentionDays = 7 } = {}) {
  return {
    update_report_enabled: true,
    update_report_open_enabled: false,
    update_report_retention_days: retentionDays,
    codex_plugin_auto_refresh_enabled: false,
    repo_auto_update: { enabled: false, last_status: 'configured', repo_path: '' },
    update_report_cleanup: { retention_days: retentionDays, deleted_count: 0, error_count: 0, report_log_directory: 'private-value-never-rendered' },
  };
}

function specsForAudit(audit) {
  return core.setupQuestionSpecs(core.parseArgs(['--execute', '--host', 'codex']), {
    managed: { currentPath: '', selectedPath: '', defaultPath: '', exists: false, git: false, dirty: false, branch: '', remote: '' },
    audit,
    runtime: { runtime: 'unknown' },
    delegation: { status: 'unsupported', helper_count: null },
    nativePlugin: { status: 'unknown' },
  });
}

function parseConciseInFreshProcess(specs, input) {
  const child = spawnSync(process.execPath, ['-e', [
    `const core = require(${JSON.stringify(path.join(repoRoot, 'repo', 'scripts', 'setup-toolkit-core.cjs'))});`,
    "const payload = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));",
    'try { core.parseConciseQuestionBankAnswer(payload.input, payload.specs); process.stdout.write("accepted"); }',
    'catch (error) { process.stderr.write(String(error.message)); process.exitCode = 1; }',
  ].join('\n')], {
    cwd: repoRoot,
    encoding: 'utf8',
    input: JSON.stringify({ specs, input }),
  });
  return child;
}

module.exports = { assert, fs, path, spawnSync, repoRoot, script, tmpRoot, isolatedHomeEnv, noHostMarkers, writeFile, createFakeCodexAppServer, run, runTestGit, createMinimalSetupRepo, createGitBackedSetupRepo, createGitBackedRealSetupRepo, escapeRegExp, createFakeManagedSetupScript, runWithUnclosedStdin, codexConfig, backupFiles, displayedBankReference, auditFixture, specsForAudit, parseConciseInFreshProcess };
