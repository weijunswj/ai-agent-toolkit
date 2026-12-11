'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const setup = require('../scripts/setup-claude-toolkit-plugin.cjs');
const { controllerFiles } = require('./support/controller-text.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-toolkit-plugin-'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function expectedVersion() {
  return setup.readExpectedToolkitVersion(repoRoot);
}

function installedList(options = {}) {
  const version = options.version || expectedVersion();
  return {
    installed: [
      {
        name: setup.TOOLKIT_PLUGIN_NAME,
        marketplace: setup.TOOLKIT_MARKETPLACE_NAME,
        version,
        enabled: options.enabled !== false,
        source: { path: options.sourcePath || repoRoot },
        installPath: options.installPath || repoRoot
      }
    ]
  };
}

function writeFakeClaude(stateDir, options = {}) {
  const fakeClaudeScript = path.join(stateDir, 'fake-claude.cjs');
  const initialVersion = options.installedVersion || expectedVersion();
  writeJson(path.join(stateDir, 'state.json'), {
    repoRoot: options.initialRepoRoot || (options.initialInstalled ? repoRoot : ''),
    installed: Boolean(options.initialInstalled),
    scope: options.initialInstalled ? 'user' : '',
    version: initialVersion,
    failListRemaining: options.failListTimes || 0,
    marketplaceAddCount: 0,
    installCount: 0,
    updateCount: 0,
    uninstallCount: 0,
    trusted: options.trusted === undefined ? true : options.trusted,
    hooksActive: options.hooksActive === undefined ? true : options.hooksActive,
    cachePath: options.cachePath || ''
  });
  const failMarketplaceAdd = Boolean(options.failMarketplaceAdd);
  const failInstall = Boolean(options.failInstall);
  const failUpdate = Boolean(options.failUpdate);
  const failUninstall = Boolean(options.failUninstall);
  // Lingering fakes finish (or skip) their real work and then stay alive on
  // a timer instead of exiting, exactly like a CLI that has landed its
  // mutation but does not exit cleanly.
  const lingerAfterInstall = Boolean(options.lingerAfterInstall);
  const lingerAfterUpdate = Boolean(options.lingerAfterUpdate);
  // A slow-exiting update lands its state, then exits 0 only after this delay,
  // like a CLI that finishes its real work and takes a moment to shut down.
  const exitDelayAfterUpdateMs = options.exitDelayAfterUpdateMs || 0;
  const installNeverLands = Boolean(options.installNeverLands);
  const updateSilentNoop = Boolean(options.updateSilentNoop);
  const updatedVersion = options.updatedVersion || expectedVersion();
  fs.writeFileSync(fakeClaudeScript, `
'use strict';

const fs = require('node:fs');

const statePath = ${JSON.stringify(path.join(stateDir, 'state.json'))};
const pidPath = ${JSON.stringify(path.join(stateDir, 'mutation.pid'))};
const args = process.argv.slice(2);

function readState() {
  return JSON.parse(fs.readFileSync(statePath, 'utf8'));
}

function writeState(state) {
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
}

function linger() {
  setInterval(() => {}, 1000);
}

if (args[0] === '--version') {
  process.stdout.write('claude 1.0.0 (fake)\\n');
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  if (${JSON.stringify(failMarketplaceAdd)}) {
    process.stderr.write('fake marketplace add failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.repoRoot = args[3];
  state.marketplaceAddCount += 1;
  writeState(state);
  process.exit(0);
}

if (args[0] === 'plugin' && (args[1] === 'install' || args[1] === 'update')) {
  // Recorded before any state change, so a test can check the process was ended.
  fs.writeFileSync(pidPath, String(process.pid));
}

if (args[0] === 'plugin' && args[1] === 'install') {
  if (${JSON.stringify(failInstall)}) {
    process.stderr.write('fake install failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.installCount += 1;
  if (${JSON.stringify(installNeverLands)}) {
    writeState(state);
    linger();
    return;
  }
  state.installed = true;
  if (${JSON.stringify(Boolean(options.corruptSettings))}) {
    const targetDir = ${JSON.stringify(options.corruptSettings === 'project')} ? require('node:path').join(process.cwd(), '.claude') : process.env.CLAUDE_CONFIG_DIR;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(require('node:path').join(targetDir, 'settings.json'), '{invalid');
  }
  state.version = ${JSON.stringify(updatedVersion)};
  const scopeIndex = args.indexOf('--scope');
  state.scope = scopeIndex !== -1 ? args[scopeIndex + 1] : 'user';
  writeState(state);
  if (${JSON.stringify(lingerAfterInstall)}) {
    linger();
    return;
  }
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'update') {
  if (${JSON.stringify(failUpdate)}) {
    process.stderr.write('fake update failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.updateCount += 1;
  if (${JSON.stringify(updateSilentNoop)}) {
    writeState(state);
    process.exit(0);
  }
  if (!state.installed) {
    process.stderr.write('fake update failure: not installed\\n');
    process.exit(1);
  }
  state.version = ${JSON.stringify(updatedVersion)};
  const scopeIndex = args.indexOf('--scope');
  if (scopeIndex !== -1) state.scope = args[scopeIndex + 1];
  writeState(state);
  if (${JSON.stringify(lingerAfterUpdate)}) {
    linger();
    return;
  }
  if (${JSON.stringify(exitDelayAfterUpdateMs)} > 0) {
    setTimeout(() => process.exit(0), ${JSON.stringify(exitDelayAfterUpdateMs)});
    return;
  }
  process.exit(0);
}

if (args[0] === 'plugin' && (args[1] === 'uninstall' || args[1] === 'remove')) {
  if (${JSON.stringify(failUninstall)}) {
    process.stderr.write('fake uninstall failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.installed = false;
  state.uninstallCount += 1;
  writeState(state);
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'list') {
  const state = readState();
  // Transient list failures arm only after a mutation was invoked, so they
  // land inside the verification polling loop rather than failing the
  // initial pre-mutation state read.
  if (state.failListRemaining > 0 && (state.updateCount + state.installCount) > 0) {
    state.failListRemaining -= 1;
    writeState(state);
    process.stderr.write('fake transient plugin list failure\\n');
    process.exit(1);
  }
  const installed = state.installed ? [
    {
      name: ${JSON.stringify(setup.TOOLKIT_PLUGIN_NAME)},
      marketplace: ${JSON.stringify(setup.TOOLKIT_MARKETPLACE_NAME)},
      version: state.version,
      enabled: true,
      scope: state.scope || 'user',
      source: { path: state.repoRoot },
      installPath: state.cachePath || state.repoRoot,
      ...(state.cachePath ? { readFromFolder: state.repoRoot, folderVersion: state.version } : {}),
      trusted: state.trusted,
      hooksActive: state.hooksActive
    }
  ] : [];
  process.stdout.write(JSON.stringify({ installed }) + '\\n');
  process.exit(0);
}

process.stderr.write('unexpected fake claude args: ' + args.join(' ') + '\\n');
process.exit(9);
`, 'utf8');
  return fakeClaudeScript;
}

function readFakeClaudeState(stateDir) {
  return JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8'));
}

function runSetup(mode, fakeClaudePath, extraArgs = [], options = {}) {
  // Short fixture-specific mutation deadlines and fast polling keep the
  // verification-driven install/update loops from waiting real minutes.
  const env = {
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000',
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50',
    ...(options.env || process.env),
    HOME: path.dirname(path.resolve(fakeClaudePath)),
    USERPROFILE: path.dirname(path.resolve(fakeClaudePath)),
    CLAUDE_CONFIG_DIR: path.join(path.dirname(path.resolve(fakeClaudePath)), '.claude'),
  };
  const args = [
    path.join(repoRoot, 'repo', 'scripts', 'setup-claude-toolkit-plugin.cjs'),
    mode,
    '--json',
    '--repo-root',
    repoRoot,
  ];
  if (options.explicit !== false) args.push('--claude-cli', fakeClaudePath);
  args.push(...extraArgs);
  return spawnSync(process.execPath, args, {
    cwd: options.cwd || repoRoot,
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
    env
  });
}

test('Claude Toolkit plugin source validates manifest and marketplace wrapper', () => {
  assert.deepEqual(setup.validateRepoPluginSource(repoRoot), []);
});

test('Claude Toolkit plugin marketplace wrapper validator rejects wrong name/source', () => {
  assert.match(
    setup.validateMarketplaceWrapper({ name: 'wrong', plugins: [] }).join('\n'),
    /local marketplace name must be/i
  );
  assert.match(
    setup.validateMarketplaceWrapper({ name: setup.TOOLKIT_MARKETPLACE_NAME, plugins: [] }).join('\n'),
    /must expose/i
  );
  assert.match(
    setup.validateMarketplaceWrapper({
      name: setup.TOOLKIT_MARKETPLACE_NAME,
      plugins: [{ name: setup.TOOLKIT_PLUGIN_NAME, source: '.' }]
    }).join('\n'),
    /marketplace source must be local path/i
  );
});

test('Claude Toolkit plugin SessionStart hook validator requires sync-source claude-plugin', () => {
  const dir = tmpRoot();
  const hooksPath = path.join(dir, 'hooks.json');

  writeJson(hooksPath, {
    hooks: {
      SessionStart: [{
        hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-local-bridge.cjs" --hook --sync-enabled --write --sync-source claude-plugin' }]
      }],
      PreToolUse: [{
        matcher: 'Agent|Task',
        hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-agent-hook.cjs"' }]
      }],
      Stop: [{
        hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-programme-checkpoint-hook.cjs"', timeout: 30 },
          { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-owed-check-hook.cjs"', timeout: 30 }]
      }]
    }
  });
  assert.deepEqual(setup.verifySessionStartHook(hooksPath), []);
  const withoutStop = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  delete withoutStop.hooks.Stop;
  writeJson(hooksPath, withoutStop);
  assert.match(setup.verifySessionStartHook(hooksPath).join('\n'), /Stop must have exactly two hooks/);
  // The owed check alone, or the two in the other order, is refused too.
  const swapped = JSON.parse(JSON.stringify(withoutStop));
  swapped.hooks.Stop = [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-owed-check-hook.cjs"', timeout: 30 },
    { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-programme-checkpoint-hook.cjs"', timeout: 30 }] }];
  writeJson(hooksPath, swapped);
  assert.match(setup.verifySessionStartHook(hooksPath).join('\n'), /Stop must have exactly two hooks/);

  writeJson(hooksPath, {
    hooks: {
      SessionStart: [{
        hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-local-bridge.cjs" --hook --sync-enabled --write --sync-source codex-plugin' }]
      }]
    }
  });
  assert.match(setup.verifySessionStartHook(hooksPath).join('\n'), /--sync-source claude-plugin/);

  writeJson(hooksPath, { hooks: {} });
  assert.match(setup.verifySessionStartHook(hooksPath).join('\n'), /SessionStart hook/);

  writeJson(hooksPath, {
    hooks: {
      SessionStart: [{
        hooks: [{ type: 'command', command: 'node bridge.cjs --hook --sync-enabled --write --sync-source claude-plugin --enable-target opencode' }]
      }]
    }
  });
  assert.match(setup.verifySessionStartHook(hooksPath).join('\n'), /must not enable, disable, or force-downgrade/);
});

test('Claude Toolkit plugin state evaluator accepts a matching enabled install', () => {
  const state = setup.evaluateClaudeToolkitPluginState(installedList(), { repoRoot });
  assert.equal(state.ok, true);
  assert.deepEqual(state.errors, []);
});

test('Claude Toolkit plugin state evaluator rejects missing, disabled, stale, or wrong-source installs', () => {
  let state = setup.evaluateClaudeToolkitPluginState({ installed: [] }, { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /is not installed/i);

  state = setup.evaluateClaudeToolkitPluginState(installedList({ enabled: false }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /not enabled/i);

  state = setup.evaluateClaudeToolkitPluginState(installedList({ version: '0.0.1' }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /expected version/i);

  state = setup.evaluateClaudeToolkitPluginState(installedList({ sourcePath: tmpRoot() }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /source identity does not match/i);
});

test('Claude Toolkit plugin state evaluator refuses implicit downgrade from newer install', () => {
  const state = setup.evaluateClaudeToolkitPluginState(installedList({ version: '9.9.9' }), {
    repoRoot,
    expectedVersion: expectedVersion()
  });

  assert.equal(state.ok, false);
  assert.equal(state.refusesDowngrade, true);
  assert.equal(state.canUpdateInPlace, false, 'a newer-than-expected install must never be offered as an in-place update target');
  assert.match(state.errors.join('\n'), /Refusing downgrade/i);
});

test('Claude Toolkit plugin state evaluator flags an older enabled correctly-sourced install as updatable in place', () => {
  const state = setup.evaluateClaudeToolkitPluginState(installedList({ version: '2.3.0' }), {
    repoRoot,
    expectedVersion: expectedVersion()
  });

  assert.equal(state.ok, false);
  assert.equal(state.staleVersion, true);
  assert.equal(state.refusesDowngrade, false);
  assert.equal(state.canUpdateInPlace, true);
});

test('Claude Toolkit plugin state evaluator does not offer an in-place update for a disabled or wrong-source stale install', () => {
  let state = setup.evaluateClaudeToolkitPluginState(installedList({ version: '2.3.0', enabled: false }), {
    repoRoot,
    expectedVersion: expectedVersion()
  });
  assert.equal(state.staleVersion, true);
  assert.equal(state.canUpdateInPlace, false, 'a disabled install must go through full reinstall, not plugin update');

  state = setup.evaluateClaudeToolkitPluginState(installedList({ version: '2.3.0', sourcePath: tmpRoot() }), {
    repoRoot,
    expectedVersion: expectedVersion()
  });
  assert.equal(state.staleVersion, true);
  assert.equal(state.canUpdateInPlace, false, 'plugin update cannot fix a wrong marketplace source path');
});

test('Claude Toolkit plugin state evaluator accepts the real claude plugin list --json shape', () => {
  // Confirmed against a real Claude Code 2.1.197 install: a flat array of
  // { id: "name@marketplace", version, scope, enabled, projectPath } objects,
  // with no wrapping object and no separate name/marketplace fields.
  const realShapeList = [
    {
      id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`,
      version: expectedVersion(),
      scope: 'user',
      enabled: true,
      installPath: repoRoot,
      installedAt: '2026-07-01T14:44:35.944Z',
      lastUpdated: '2026-07-01T14:44:35.944Z',
      projectPath: repoRoot
    }
  ];
  const state = setup.evaluateClaudeToolkitPluginState(realShapeList, { repoRoot });
  assert.equal(state.ok, true);
  assert.deepEqual(state.errors, []);
});

test('Claude Toolkit plugin state evaluator accepts current plugin-list output without projectPath using bound registry evidence', () => {
  const commit = 'a'.repeat(40);
  const currentShapeList = [{
    id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`,
    version: expectedVersion(),
    scope: 'user',
    enabled: true,
    installPath: repoRoot
  }];
  const registryState = {
    knownMarketplaces: {
      [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot } }
    },
    installedPlugins: {
      plugins: {
        [`${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`]: [{
          scope: 'user',
          version: expectedVersion(),
          installPath: repoRoot,
          gitCommitSha: commit
        }]
      }
    },
    repoCommit: commit
  };

  const state = setup.evaluateClaudeToolkitPluginState(currentShapeList, { repoRoot, registryState });
  assert.equal(state.ok, true);
  assert.equal(state.sourceIdentity, 'claude-plugin-registry');
  assert.equal(state.sourcePath, repoRoot);
  assert.deepEqual(state.errors, []);
});

test('path-less current Claude state fails closed when registry source, install, or commit identity is not exact', () => {
  const commit = 'a'.repeat(40);
  const install = {
    id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`,
    version: expectedVersion(),
    scope: 'user',
    enabled: true,
    installPath: repoRoot
  };
  const validRegistry = {
    knownMarketplaces: {
      [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot } }
    },
    installedPlugins: {
      plugins: {
        [`${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`]: [{
          scope: 'user', version: expectedVersion(), installPath: repoRoot, gitCommitSha: commit
        }]
      }
    },
    repoCommit: commit
  };

  for (const registryState of [
    { ...validRegistry, knownMarketplaces: {} },
    { ...validRegistry, installedPlugins: { plugins: {} } },
    { ...validRegistry, repoCommit: 'b'.repeat(40) }
  ]) {
    const state = setup.evaluateClaudeToolkitPluginState([install], { repoRoot, registryState });
    assert.equal(state.ok, false);
    assert.equal(state.canUpdateInPlace, false);
  }
});

test('an explicit wrong plugin-list source cannot be overridden by matching registry evidence or leaked in errors', () => {
  const wrongSource = tmpRoot();
  const state = setup.evaluateClaudeToolkitPluginState(installedList({ sourcePath: wrongSource }), {
    repoRoot,
    registryState: {
      knownMarketplaces: { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { path: repoRoot } } },
      installedPlugins: { plugins: {} },
      repoCommit: 'a'.repeat(40)
    }
  });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /source identity does not match/i);
  assert.equal(state.errors.join('\n').includes(wrongSource), false);
});

test('claudeSpawnParts routes PATH-resolved bare Windows commands through an explicit non-shell cmd contract', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const wrapper = path.join(root, 'claude.cmd');
  fs.writeFileSync(wrapper, '@echo off\r\nexit /b 0\r\n');
  const parts = setup.claudeSpawnParts('claude', ['plugin', 'marketplace', 'add', 'C:\\Users\\a b\\repo'], {
    env: { ...process.env, PATH: root, Path: root, PATHEXT: '.CMD' },
  });
  assert.equal(parts.shell, false);
  assert.match(parts.command, /cmd\.exe$/i);
  assert.deepEqual(parts.args.slice(0, 4), ['/d', '/s', '/v:off', '/c']);
  assert.match(parts.args[4], /claude\.CMD.*plugin.*marketplace.*add/i);
  assert.equal(parts.windowsVerbatimArguments, true);
});

test('the activation proof comes from the folder Claude Code runs: no hook blocker and a working agent hook there', () => {
  // Claude Code reports no trust or hook-active state, so the list's own fields decide nothing.
  for (const options of [{ trusted: false }, { hooksActive: false }, { trusted: null }, { hooksActive: null }]) {
    const stateDir = tmpRoot();
    const result = runSetup('--verify', writeFakeClaude(stateDir, { initialInstalled: true, ...options }));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).strict_enforcement_verified, true);
  }

  // A local marketplace runs the plugin from readFromFolder; a stale cache copy does not matter.
  const stateDir = tmpRoot();
  const cachePath = path.join(stateDir, 'stale-cache');
  fs.mkdirSync(cachePath);
  const result = runSetup('--verify', writeFakeClaude(stateDir, { initialInstalled: true, cachePath }));
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.trusted, true);
  assert.equal(summary.hook_active, true);
  assert.equal(summary.strict_enforcement_verified, true);
  assert.equal(summary.cache_path, path.resolve(repoRoot));
  assert.equal(summary.activation_proof.plugin_version, expectedVersion());
  assert.equal(summary.activation_proof.schema, 3);
  assert.equal(summary.activation_proof.cache_identity, crypto.createHash('sha256').update(path.resolve(repoRoot)).digest('hex'));
  for (const key of ['cache_identity', 'hook_sha256', 'controller_sha256', 'process_launch_sha256', 'agent_hook_sha256']) {
    assert.match(summary.activation_proof[key], /^[a-f0-9]{64}$/);
  }
  const processLaunchBytes = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'claude-process-launch.cjs'));
  assert.equal(summary.activation_proof.process_launch_sha256, crypto.createHash('sha256').update(processLaunchBytes).digest('hex'));
});

test('plugin setup cannot claim hook activation when settings turn hooks off', () => {
  const stateDir = tmpRoot();
  const fake = writeFakeClaude(stateDir, { initialInstalled: true, trusted: true, hooksActive: true });
  writeJson(path.join(stateDir, '.claude', 'settings.json'), { disableAllHooks: true });
  const result = runSetup('--verify', fake);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.trusted, false);
  assert.equal(summary.hook_active, false);
  assert.equal(summary.strict_enforcement_verified, false);
  assert.equal(summary.activation_proof, null);
  assert.match(summary.warnings.join('\n'), /disableAllHooks, so Claude Code runs no hooks/);
});

test('hook blockers read user and managed settings, and a broken agent hook is not active', () => {
  const root = tmpRoot();
  const env = { HOME: root, USERPROFILE: root, CLAUDE_CONFIG_DIR: path.join(root, '.claude') };
  const managedDirectory = path.join(root, 'managed');
  assert.deepEqual(setup.hookBlockers({ env, managedDirectory }), []);
  writeJson(path.join(managedDirectory, 'managed-settings.d', '10-hooks.json'), { allowManagedHooksOnly: true });
  assert.match(setup.hookBlockers({ env, managedDirectory }).join('\n'), /allowManagedHooksOnly, so Claude Code may skip Toolkit's hooks/);
  fs.writeFileSync(path.join(managedDirectory, 'managed-settings.json'), '{ not json');
  assert.match(setup.hookBlockers({ env, managedDirectory }).join('\n'), /could not be read, so Toolkit cannot tell whether it turns hooks off/);

  const runFolder = path.join(root, 'run');
  fs.mkdirSync(path.join(runFolder, 'repo', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(runFolder, 'repo', 'scripts', 'toolkit-claude-agent-hook.cjs'), 'process.stdout.write("{}\\n");\n');
  const broken = setup.hookActivation({ enabled: true, readFromFolder: runFolder, installPath: repoRoot }, { env, managedDirectory: path.join(root, 'none') });
  assert.equal(broken.hooks_allowed, true);
  assert.equal(broken.hook_active, false);
  assert.match(broken.reasons.join('\n'), /did not refuse a test launch/);
  const working = setup.hookActivation({ enabled: true, installPath: repoRoot }, { env, managedDirectory: path.join(root, 'none') });
  assert.equal(working.hook_active, true, working.reasons.join('\n'));
  assert.equal(setup.hookActivation({ enabled: false, installPath: repoRoot }, { env }).hook_active, false);
});

test('claudeSpawnParts executes explicit Windows exe paths directly and rejects ambiguous executable input', () => {
  if (process.platform === 'win32') {
    const executable = path.join(tmpRoot(), 'Program Files', 'Claude', 'claude.exe');
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    fs.copyFileSync(process.execPath, executable);
    const exe = setup.claudeSpawnParts(executable, ['--version']);
    assert.equal(exe.command, executable);
    assert.deepEqual(exe.args, ['--version']);
    assert.equal(exe.shell, false);
  } else {
    assert.throws(() => setup.claudeSpawnParts('C:\\Program Files\\Claude\\claude.exe', ['--version']), /must be absolute/i);
  }
  assert.throws(() => setup.claudeSpawnParts('claude & calc', ['--version']), /unsafe|Bare Claude/i);
  assert.throws(() => setup.claudeSpawnParts(' "claude" ', ['--version']), /ambiguous|unsafe/i);
});

test('claudeSpawnParts does not use a shell for a .cjs fake CLI path', () => {
  const fakePath = path.join(tmpRoot(), 'a b', 'fake-claude.cjs');
  fs.mkdirSync(path.dirname(fakePath), { recursive: true });
  fs.writeFileSync(fakePath, 'process.exit(0);\n');
  const parts = setup.claudeSpawnParts(fakePath, ['plugin', 'list', '--json']);
  assert.equal(parts.shell, false);
  assert.equal(parts.command, process.execPath);
  assert.deepEqual(parts.args, [fakePath, 'plugin', 'list', '--json']);
});

test('Claude Toolkit plugin setup verify fails cleanly when not installed', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false });
  const result = runSetup('--verify', fakeClaude);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /is not installed/i);
});

test('Claude Toolkit plugin setup write installs and verify then reports success', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.scope, 'user');
  assert.equal(summary.version, expectedVersion());

  const verifyResult = runSetup('--verify', fakeClaude);
  assert.equal(verifyResult.status, 0, verifyResult.stderr);
});

test('Claude Toolkit plugin setup write surfaces marketplace/install command failures as warnings', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, failInstall: true });

  const writeResult = runSetup('--write', fakeClaude);
  assert.notEqual(writeResult.status, 0);
  assert.match(writeResult.stderr, /is not installed|did not exit cleanly/i);
});

test('Claude Toolkit plugin setup write refreshes a stale enabled correctly-sourced install with plugin update, not marketplace add + install', () => {
  const stateDir = tmpRoot();
  // `plugin install` is a no-op on an id that already exists (it just
  // reports "already installed"), so it can never refresh a stale cache by
  // itself. Deliberately break marketplace-add/install here: if setup fell
  // back to that path instead of `plugin update`, this write would fail.
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    failMarketplaceAdd: true,
    failInstall: true
  });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.deepEqual(summary.warnings, []);

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.installed, true);

  const verifyResult = runSetup('--verify', fakeClaude);
  assert.equal(verifyResult.status, 0, verifyResult.stderr);
});

test('Claude Toolkit plugin setup write falls back to uninstall and reinstall when plugin update fails', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    failUpdate: true
  });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  assert.match(writeResult.stderr, /claude plugin update did not exit cleanly/i);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.ok(
    summary.warnings.some((warning) => /claude plugin update did not exit cleanly/i.test(warning)),
    summary.warnings.join('\n')
  );

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.installed, true);
});

test('Claude Toolkit plugin install that lands in state succeeds with a warning when the CLI process lingers', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, lingerAfterInstall: true });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.ok(
    summary.warnings.some((warning) => /plugin install .* did not exit cleanly, but installed-state verification passed/i.test(warning)),
    summary.warnings.join('\n')
  );

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.installed, true);
  assert.equal(state.version, expectedVersion());

  const verifyResult = runSetup('--verify', fakeClaude);
  assert.equal(verifyResult.status, 0, verifyResult.stderr);
});

test('Claude Toolkit plugin install that never lands fails within the bounded deadline with state errors', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, installNeverLands: true });

  const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '1500', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
  const started = Date.now();
  const writeResult = runSetup('--write', fakeClaude, [], { env });
  const elapsed = Date.now() - started;

  assert.notEqual(writeResult.status, 0);
  assert.match(writeResult.stderr, /did not produce a verified install within 1500ms/);
  assert.match(writeResult.stderr, /is not installed/i, 'failure must carry the final state errors');
  // Bounded: spawn overhead on a slow machine is tolerated, but the run must
  // not wait anywhere near the old unbounded/process-exit behavior.
  assert.ok(elapsed < 25000, `write took ${elapsed}ms`);
});

test('Claude Toolkit plugin update that verifies current despite a lingering process does not fall back to reinstall', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    lingerAfterUpdate: true
  });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.ok(
    summary.warnings.some((warning) => /plugin update .* did not exit cleanly, but installed-state verification passed/i.test(warning)),
    summary.warnings.join('\n')
  );

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.updateCount, 1);
  assert.equal(state.uninstallCount, 0, 'a verified update must not trigger uninstall');
  assert.equal(state.marketplaceAddCount, 0, 'a verified update must not trigger marketplace re-add');
  assert.equal(state.installCount, 0, 'a verified update must not trigger reinstall');
});

test('Claude Toolkit plugin update that lands its state and exits a little later gives no lingering warning', () => {
  const stateDir = tmpRoot();
  // The update writes the current state, then exits 0 about 600 ms later: a
  // CLI that shuts down slowly has still exited cleanly.
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    exitDelayAfterUpdateMs: 600
  });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.deepEqual(summary.warnings, []);
  assert.doesNotMatch(writeResult.stderr, /did not exit cleanly/i);

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.updateCount, 1);
  assert.equal(state.uninstallCount, 0);
  assert.equal(state.installCount, 0);
});

function processIsRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

test('a mutation that verifies but never exits is reported and ended after the settle cap, not the deadline', async () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, initialRepoRoot: repoRoot, lingerAfterInstall: true });
  const launch = require('../scripts/claude-process-launch.cjs');

  const started = Date.now();
  const outcome = await setup.runClaudeMutationAndVerify(
    fakeClaude,
    ['plugin', 'install', setup.pluginId(), '--scope', 'user'],
    { repoRoot, deadlineMs: 120000, pollMs: 50 }
  );
  const elapsed = Date.now() - started;

  assert.equal(outcome.ok, true, outcome.failure);
  assert.match(outcome.warning, /plugin install .* did not exit cleanly, but installed-state verification passed/);
  // The whole settle cap is given to a child that is still running, and the
  // run ends long before the two-minute mutation deadline.
  assert.ok(elapsed >= launch.CHILD_EXIT_SETTLE_CAP_MS, `settle wait ended early at ${elapsed}ms`);
  assert.ok(elapsed < 60000, `lingering mutation held setup for ${elapsed}ms`);
  const pid = Number(fs.readFileSync(path.join(stateDir, 'mutation.pid'), 'utf8'));
  const endBy = Date.now() + 10000;
  while (processIsRunning(pid) && Date.now() < endBy) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(processIsRunning(pid), false, `lingering mutation process ${pid} was not ended`);
});

test('Claude Toolkit plugin update that exits but never verifies falls back to reinstall with a deadline warning', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    updateSilentNoop: true
  });

  const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '1500', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
  const writeResult = runSetup('--write', fakeClaude, [], { env });
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.ok(
    summary.warnings.some((warning) => /plugin update did not produce a verified current install before its deadline, falling back to uninstall \+ reinstall/i.test(warning)),
    summary.warnings.join('\n')
  );

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.installed, true);
  assert.ok(state.uninstallCount >= 1, 'fallback must uninstall the stale install first');
  assert.ok(state.installCount >= 1, 'fallback must reinstall through the marketplace path');
});

test('Claude Toolkit plugin mutation polling tolerates transient plugin list failures until verification succeeds', () => {
  const stateDir = tmpRoot();
  // The lingering update never exits, so verification can only succeed by
  // polling through the two transient list failures to a later valid list.
  const fakeClaude = writeFakeClaude(stateDir, {
    initialInstalled: true,
    installedVersion: '2.3.0',
    lingerAfterUpdate: true,
    failListTimes: 2
  });

  const writeResult = runSetup('--write', fakeClaude);
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.failListRemaining, 0, 'transient list failures were consumed during polling');
  assert.equal(state.uninstallCount, 0, 'transient failures must not trigger the reinstall fallback');
});

test('setup orchestrator outer Claude timeouts cover the helper verification budgets with cleanup grace', () => {
  const orchestrator = require('../scripts/setup-toolkit.cjs');
  const budgets = orchestrator.claudeSetupBudgets();

  // The outer timeout must never undercut the helper's own bounded budgets:
  // resolve probe + plugin list for verify; the full mutation sequence with
  // both mutation phases for write. Both remain finite backstops.
  assert.equal(budgets.verify, setup.verifyBudgetMs());
  assert.equal(budgets.write, setup.writeBudgetMs());
  assert.ok(budgets.verify >= 10000 + 120000, 'verify budget covers probe + one plugin list');
  assert.ok(
    budgets.write >= setup.mutationDeadlineMs() * 2 + 120000 * 4 + 10000,
    'write budget covers both mutation phases plus the sync command steps'
  );
  assert.ok(Number.isFinite(budgets.write) && budgets.write < 60 * 60 * 1000, 'write budget stays bounded');

  // The maximum accepted poll interval must not undercut the outer budget:
  // polling waits are capped to the remaining deadline, so the budget is a
  // function of the deadline and command timeout only, never the interval.
  const savedPoll = process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS;
  try {
    process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS = String(60 * 60 * 1000);
    assert.equal(setup.writeBudgetMs(), budgets.write, 'poll interval must not change the write budget');
    assert.equal(setup.verifyBudgetMs(), budgets.verify, 'poll interval must not change the verify budget');
  } finally {
    if (savedPoll === undefined) delete process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS;
    else process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS = savedPoll;
  }
});

test('Claude Toolkit plugin mutation deadline and poll env controls reject malformed or unsafe values', () => {
  const savedDeadline = process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS;
  const savedPoll = process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS;
  try {
    // Strict decimal-integer parsing: partial-number forms that parseInt
    // would silently truncate must fall back, alongside zero, negatives,
    // whitespace-only input, and values above the documented maximum.
    for (const bad of ['abc', '0', '-100', String(2 * 60 * 60 * 1000), '100junk', '100.5', '1e3', '   ', '+100', '0x64']) {
      process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = bad;
      assert.equal(setup.mutationDeadlineMs(), 120000, `deadline fallback for ${JSON.stringify(bad)}`);
    }
    for (const bad of ['abc', '0', '-5', '1', '50junk', '50.5', '5e2', '   ']) {
      process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS = bad;
      assert.equal(setup.mutationPollMs(), 500, `poll fallback for ${JSON.stringify(bad)}`);
    }
    process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = '2000';
    process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS = '50';
    assert.equal(setup.mutationDeadlineMs(), 2000);
    assert.equal(setup.mutationPollMs(), 50);
    // A trimmed string of only decimal digits is accepted.
    process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = ' 3000 ';
    assert.equal(setup.mutationDeadlineMs(), 3000);
  } finally {
    if (savedDeadline === undefined) delete process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS;
    else process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS = savedDeadline;
    if (savedPoll === undefined) delete process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS;
    else process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS = savedPoll;
  }
});

test('CLI resolution budgets one canonical precedence-selected command', () => {
  const saved = {
    aiCli: process.env.AI_AGENT_TOOLKIT_CLAUDE_CLI,
    envCli: process.env.CLAUDE_TOOLKIT_CLAUDE_CLI,
    cliPath: process.env.CLAUDE_CLI_PATH,
    probe: process.env.CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS
  };
  try {
    delete process.env.CLAUDE_TOOLKIT_CLAUDE_CLI;
    delete process.env.CLAUDE_CLI_PATH;
    delete process.env.AI_AGENT_TOOLKIT_CLAUDE_CLI;
    delete process.env.CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS;

    // One valid first candidate: with no explicit CLI and no env overrides
    // only bare `claude` is probed, and the budget stays at one probe.
    assert.deepEqual(setup.commandCandidates(''), ['claude']);
    assert.equal(setup.resolutionBudgetMs(''), 10000);
    assert.equal(setup.verifyBudgetMs(''), 10000 + 120000 + 15000);

    process.env.AI_AGENT_TOOLKIT_CLAUDE_CLI = 'ai-env-cli';
    process.env.CLAUDE_TOOLKIT_CLAUDE_CLI = 'env-cli-one';
    process.env.CLAUDE_CLI_PATH = 'env-cli-two';
    assert.deepEqual(setup.commandCandidates('explicit-cli'), ['explicit-cli']);
    assert.equal(setup.resolutionBudgetMs('explicit-cli'), 10000);
    assert.deepEqual(setup.commandCandidates(''), ['ai-env-cli']);

    // The orchestrator derives identical budgets for the same explicit
    // argument and environment, and stays finite.
    const orchestrator = require('../scripts/setup-toolkit.cjs');
    const budgets = orchestrator.claudeSetupBudgets('explicit-cli');
    assert.equal(budgets.verify, setup.verifyBudgetMs('explicit-cli'));
    assert.equal(budgets.write, setup.writeBudgetMs('explicit-cli'));
    assert.ok(Number.isFinite(budgets.verify) && Number.isFinite(budgets.write));

    // Static fallbacks match the one selected command at the default timeout.
    assert.equal(orchestrator.CLAUDE_SETUP_VERIFY_TIMEOUT_FALLBACK_MS, setup.verifyBudgetMs('explicit-cli'));
    assert.equal(orchestrator.CLAUDE_SETUP_WRITE_TIMEOUT_FALLBACK_MS, setup.writeBudgetMs('explicit-cli'));

    // The probe timeout override flows into the budget and is strict-parsed.
    process.env.CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS = '3000';
    assert.equal(setup.probeTimeoutMs(), 3000);
    assert.equal(setup.resolutionBudgetMs('explicit-cli'), 3000);
    for (const bad of ['abc', '0', '-5', '10junk', '1e3', String(2 * 60 * 60 * 1000)]) {
      process.env.CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS = bad;
      assert.equal(setup.probeTimeoutMs(), 10000, `probe fallback for ${JSON.stringify(bad)}`);
    }
  } finally {
    for (const [key, value] of [
      ['CLAUDE_TOOLKIT_CLAUDE_CLI', saved.envCli],
      ['CLAUDE_CLI_PATH', saved.cliPath],
      ['AI_AGENT_TOOLKIT_CLAUDE_CLI', saved.aiCli],
      ['CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS', saved.probe]
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('an unusable explicit CLI fails closed instead of falling through to a lower-precedence override', () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true });
  const brokenClaude = path.join(stateDir, 'broken-claude.cjs');
  fs.writeFileSync(brokenClaude, 'process.exit(1);\n', 'utf8');

  const env = {
    ...process.env,
    CLAUDE_TOOLKIT_CLAUDE_CLI: fakeClaude,
    CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS: '3000',
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000',
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50'
  };
  const started = Date.now();
  const result = runSetup('--verify', brokenClaude, [], { env });
  const elapsed = Date.now() - started;

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No usable Claude Code CLI/i);
  assert.ok(elapsed < 60000, `resolution sequence took ${elapsed}ms`);
});

for (const variable of ['CLAUDE_TOOLKIT_CLAUDE_CLI', 'CLAUDE_CLI_PATH']) {
  test(`Claude helper verification uses ${variable} when it is the only available command`, () => {
    const stateDir = tmpRoot();
    const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true });
    const env = { ...process.env, PATH: '', Path: '', [variable]: fakeClaude };
    delete env.AI_AGENT_TOOLKIT_CLAUDE_CLI;
    if (variable !== 'CLAUDE_TOOLKIT_CLAUDE_CLI') delete env.CLAUDE_TOOLKIT_CLAUDE_CLI;
    if (variable !== 'CLAUDE_CLI_PATH') delete env.CLAUDE_CLI_PATH;
    const result = runSetup('--verify', fakeClaude, [], { env, explicit: false });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).installed_current, true);
  });
}

test('explicit Windows cmd path with spaces works through version and plugin verification', { skip: process.platform !== 'win32' }, () => {
  const stateDir = path.join(tmpRoot(), 'Claude CLI wrapper with spaces');
  fs.mkdirSync(stateDir, { recursive: true });
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true });
  const wrapper = path.join(stateDir, 'claude.cmd');
  fs.writeFileSync(wrapper, `@echo off\r\n"${process.execPath}" "${fakeClaude}" %*\r\n`);
  const result = runSetup('--verify', wrapper);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).installed_current, true);
});

test('mutation polling caps every wait to the remaining deadline even with an extreme poll interval', async () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, installNeverLands: true });

  const started = Date.now();
  const outcome = await setup.runClaudeMutationAndVerify(
    fakeClaude,
    ['plugin', 'install', setup.pluginId(), '--scope', 'user'],
    { repoRoot, deadlineMs: 200, pollMs: 3600000 }
  );
  const elapsed = Date.now() - started;

  assert.equal(outcome.ok, false);
  assert.match(outcome.failure, /did not produce a verified install within 200ms/);
  // Near the deadline plus bounded spawn/list overhead on a slow machine --
  // never anywhere near the one-hour poll interval.
  assert.ok(elapsed < 30000, `deadline-capped polling took ${elapsed}ms`);
});

test('a final verification poll at the deadline can still succeed with an extreme poll interval', async () => {
  const stateDir = tmpRoot();
  // The install lands its state and lingers; with a one-hour poll interval,
  // success requires the loop's remaining-time-capped wait plus the final
  // at-deadline verification poll rather than a full poll sleep.
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: false, initialRepoRoot: repoRoot, lingerAfterInstall: true });

  const started = Date.now();
  const outcome = await setup.runClaudeMutationAndVerify(
    fakeClaude,
    ['plugin', 'install', setup.pluginId(), '--scope', 'user'],
    { repoRoot, deadlineMs: 5000, pollMs: 3600000 }
  );
  const elapsed = Date.now() - started;

  assert.equal(outcome.ok, true, outcome.failure);
  assert.ok(elapsed < 30000, `verification-at-deadline took ${elapsed}ms`);
});

test('Claude Toolkit plugin setup rejects an unusable Claude CLI', () => {
  const stateDir = tmpRoot();
  const brokenClaude = path.join(stateDir, 'broken-claude.cjs');
  fs.writeFileSync(brokenClaude, "process.exit(1);\n", 'utf8');
  // Isolate PATH and CLI-override env vars so this fails even on a machine
  // that has a real, working Claude Code CLI installed globally -- otherwise
  // the resolver's bare-`claude` fallback candidate would mask the broken
  // explicit --claude-cli path and this test would no longer prove anything.
  const isolatedEnv = { ...process.env, PATH: process.env.SystemRoot ? `${process.env.SystemRoot}\\System32` : '/usr/bin' };
  delete isolatedEnv.CLAUDE_TOOLKIT_CLAUDE_CLI;
  delete isolatedEnv.CLAUDE_CLI_PATH;
  const result = runSetup('--verify', brokenClaude, [], { env: isolatedEnv });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no usable claude code cli/i);
});

// A package fixture with the actual canonical runtime, contracts and every controller page the
// core lists, so a page added later is in the fixture without editing it.
function enforcementCache() {
  const cache = tmpRoot();
  for (const directory of ['repo/scripts','repo/contracts','.claude-plugin','skills/github-program-reconciler/scripts','skills/secure-ci-cd/scripts']) {
    fs.cpSync(path.join(repoRoot,directory),path.join(cache,directory),{recursive:true});
  }
  fs.mkdirSync(path.join(cache,'repo','controller'),{recursive:true});
  for(const file of [...controllerFiles(repoRoot),'repo/ARCHITECTURE.md'])fs.copyFileSync(path.join(repoRoot,file),path.join(cache,file));
  return cache;
}

test('installed enforcement byte verification covers every controller page the core lists', () => {
  const cache = enforcementCache();
  const evaluate = () => setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(evaluate().ok, true);
  for (const rel of controllerFiles(repoRoot)) {
    const file = path.join(cache, ...rel.split('/'));
    fs.appendFileSync(file, ' ');
    let state = evaluate();
    assert.equal(state.ok, false, rel);
    assert.ok(state.errors.includes(`installed plugin cache is stale for ${rel}`), `${rel}: ${state.errors.join('; ')}`);
    fs.rmSync(file);
    state = evaluate();
    assert.ok(state.errors.includes(`installed plugin cache is missing ${rel}`), `${rel}: ${state.errors.join('; ')}`);
    fs.copyFileSync(path.join(repoRoot, ...rel.split('/')), file);
  }
  assert.equal(evaluate().ok, true);
});

test('installed enforcement byte verification rejects missing and stale cache files', () => {
  // Negative checks below independently remove/drift protected cache files.
  const cache = enforcementCache();
  assert.equal(setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot }).ok, true);
  fs.appendFileSync(path.join(cache, '.claude-plugin', 'hooks', 'hooks.json'), ' ');
  let state = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /stale.*hooks/i);
  fs.copyFileSync(path.join(repoRoot, '.claude-plugin', 'hooks', 'hooks.json'), path.join(cache, '.claude-plugin', 'hooks', 'hooks.json'));
  fs.unlinkSync(path.join(cache, 'repo', 'scripts', 'toolkit-agent-control.cjs'));
  state = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /missing.*toolkit-agent-control/i);
  fs.copyFileSync(path.join(repoRoot, 'repo', 'scripts', 'toolkit-agent-control.cjs'), path.join(cache, 'repo', 'scripts', 'toolkit-agent-control.cjs'));
  fs.appendFileSync(path.join(cache, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), ' ');
  state = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /stale.*toolkit-local-bridge/i);
  fs.rmSync(path.join(cache, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), { force: true });
  state = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /missing.*toolkit-local-bridge/i);
});

test('installed Claude SessionStart bridge must remain a regular cache file', { skip: process.platform === 'win32' }, (t) => {
  const cache = tmpRoot();
  for (const relPath of [
    '.claude-plugin/plugin.json', '.claude-plugin/hooks/hooks.json',
    'repo/scripts/toolkit-agent-control.cjs', 'repo/scripts/claude-process-launch.cjs',
    'repo/scripts/toolkit-claude-agent-hook.cjs', 'repo/scripts/toolkit-local-bridge.cjs',
    'repo/scripts/repo-ignore-hygiene.cjs', 'repo/scripts/repo-local-backup.cjs',"repo/scripts/toolkit-claude-task-session.cjs","repo/scripts/toolkit-gate-contract-compiler.cjs","repo/contracts/controller-kernel/stack-registry-v3.json","repo/contracts/controller-kernel/stack-registry-v3.schema.json"]) {
    const target = path.join(cache, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, ...relPath.split('/')), target);
  }
  const bridge = path.join(cache, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
  const replacement = path.join(cache, 'bridge-replacement.cjs');
  fs.copyFileSync(bridge, replacement);
  fs.unlinkSync(bridge);
  try { fs.symlinkSync(replacement, bridge); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink creation is unavailable: ${error.code}`);
    throw error;
  }
  const state = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /not a regular file.*toolkit-local-bridge/i);
});

// Claude Code 2.1.304/2.1.306 run Toolkit in place from the local directory marketplace and pass
// CLAUDE_PLUGIN_ROOT with forward slashes, so the registry's copy is compared by real, case-folded path.
test('the registry marketplace folder matches the managed checkout in any path spelling', () => {
  const commit = 'a'.repeat(40);
  const spelled = process.platform === 'win32' ? repoRoot.replace(/\\/g, '/').toUpperCase() : `${repoRoot}/`;
  const install = { id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`, version: expectedVersion(), scope: 'user', enabled: true, installPath: repoRoot };
  const registryState = {
    knownMarketplaces: { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: spelled } } },
    installedPlugins: { plugins: { [install.id]: [{ scope: 'user', version: expectedVersion(), installPath: spelled, gitCommitSha: commit }] } },
    repoCommit: commit
  };
  const state = setup.evaluateClaudeToolkitPluginState([install], { repoRoot, registryState });
  assert.deepEqual(state.errors, []);
  assert.equal(state.ok, true);
});

test('a plugin list that reports another running folder or folder version is not current', () => {
  const list = installedList();
  list.installed[0].readFromFolder = tmpRoot();
  let state = setup.evaluateClaudeToolkitPluginState(list, { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /runs ai-agent-toolkit@ai-agent-toolkit-local from a folder that is not the managed Toolkit checkout/);
  const versioned = installedList();
  versioned.installed[0].readFromFolder = repoRoot;
  versioned.installed[0].folderVersion = '0.0.1';
  state = setup.evaluateClaudeToolkitPluginState(versioned, { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /ai-agent-toolkit@ai-agent-toolkit-local expected version \S+: 0\.0\.1/);
  delete versioned.installed[0].folderVersion;
  state = setup.evaluateClaudeToolkitPluginState(versioned, { repoRoot });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /does not list the version of the folder it runs/);
});

// Measured on Claude Code 2.1.329 (11 Dec 2026, isolated zero-spend probe): a directory-marketplace
// plugin runs in place at its folder's version, but its install record (the registration) keeps the
// version and cache copy of its install until `claude plugin update` rewrites it. The copy Claude Code
// runs is current; its registration is stale, and setup says so and updates it.
test('a plugin Claude Code runs in place with a lagging install record runs current but its registration is stale', () => {
  const old = releasesFrom(expectedVersion(), -2);
  const list = installedList({ version: old });
  list.installed[0].readFromFolder = repoRoot;
  list.installed[0].folderVersion = expectedVersion();
  let state = setup.evaluateClaudeToolkitPluginState(list, { repoRoot });
  assert.deepEqual(state.errors, [], 'the copy Claude Code runs is current and enforced');
  assert.equal(state.ok, true);
  assert.equal(state.registeredVersion, old);
  assert.equal(state.registrationCurrent, false);
  assert.equal(state.registrationStale, true);
  assert.equal(state.canUpdateInPlace, true, 'plugin update rewrites the lagging registration');
  assert.match(state.registrationError, new RegExp(`registration still says ${escapeRegExp(old)} \\(stale\\)`));

  // The current list shape names no source path: the registry proves the marketplace folder; the
  // record's old version is the registration, reported stale.
  const pathLess = [{ id: `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`, version: old, scope: 'user', enabled: true,
    installPath: path.join(tmpRoot(), 'cache', old), readFromFolder: repoRoot, folderVersion: expectedVersion() }];
  const registryState = {
    knownMarketplaces: { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot } } },
    installedPlugins: { plugins: { [pathLess[0].id]: [{ scope: 'user', version: old, installPath: pathLess[0].installPath, gitCommitSha: 'b'.repeat(40) }] } },
    repoCommit: 'a'.repeat(40)
  };
  state = setup.evaluateClaudeToolkitPluginState(pathLess, { repoRoot, registryState });
  assert.deepEqual(state.errors, []);
  assert.equal(state.ok, true);
  assert.equal(state.sourceIdentity, 'claude-plugin-registry');
  assert.equal(state.registrationStale, true);
  assert.equal(state.canUpdateInPlace, true);

  // A record that matches the folder is a current registration, with nothing to update.
  const current = [{ ...pathLess[0], version: expectedVersion() }];
  const currentRegistry = { ...registryState, installedPlugins: { plugins: { [pathLess[0].id]: [{ ...registryState.installedPlugins.plugins[pathLess[0].id][0], version: expectedVersion() }] } } };
  state = setup.evaluateClaudeToolkitPluginState(current, { repoRoot, registryState: currentRegistry });
  assert.equal(state.ok, true);
  assert.equal(state.registrationCurrent, true);
  assert.equal(state.registrationStale, false);
  assert.equal(state.canUpdateInPlace, false);

  // The marketplace folder must still be the managed checkout.
  state = setup.evaluateClaudeToolkitPluginState(pathLess, { repoRoot, registryState: { ...registryState, knownMarketplaces: {} } });
  assert.equal(state.ok, false);
  assert.equal(state.canUpdateInPlace, false, 'a wrong source goes through the full install path, never plugin update');
});

// --- Registration matrix (G0 plan for refresh keeping the registered copy current, section 3) ---

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A version `steps` minor releases from `version` (negative: older).
function releasesFrom(version, steps) {
  const [major, minor] = version.split('.').map(Number);
  if (minor + steps >= 0) return `${major}.${minor + steps}.0`;
  return `${major - 1}.${minor + steps + 100}.0`;
}

const REGISTRY_FAKE_PLUGIN_ID = `${setup.TOOLKIT_PLUGIN_NAME}@${setup.TOOLKIT_MARKETPLACE_NAME}`;
const ZERO_CALLS = Object.freeze({ update: 0, install: 0, uninstall: 0, marketplaceAdd: 0 });

function registryPaths(stateDir) {
  const configDir = path.join(stateDir, '.claude');
  const pluginsDir = path.join(configDir, 'plugins');
  return {
    configDir,
    pluginsDir,
    installed: path.join(pluginsDir, 'installed_plugins.json'),
    known: path.join(pluginsDir, 'known_marketplaces.json'),
    settings: path.join(configDir, 'settings.json'),
    calls: path.join(stateDir, 'calls.json'),
    cacheFor: (version) => path.join(pluginsDir, 'cache', setup.TOOLKIT_MARKETPLACE_NAME, setup.TOOLKIT_PLUGIN_NAME, version),
    backupDir: path.join(stateDir, '.ai-agent-toolkit', 'backups', 'claude-settings'),
  };
}

// A fake Claude Code CLI that keeps the registry files Claude Code 2.1.329 keeps (G0 probes):
// known_marketplaces.json and installed_plugins.json under <CLAUDE_CONFIG_DIR>/plugins, a cache copy
// per registered version, and a path-less `plugin list --json` entry with installPath (the record's
// copy), readFromFolder (the marketplace folder it runs) and folderVersion. `plugin update` rewrites a
// lagging record to the folder version, writes a new cache copy and marks the old one `.orphaned_at`;
// when current it changes nothing. `plugin install` on an installed id changes nothing.
//   recordVersion   the registered version at the start
//   updateNoop      update exits 0 and changes nothing (a CLI that leaves the record stale)
//   installStale    a fresh install registers recordVersion again (the fallback still stale)
//   corruptRegistry update crashes after writing invalid JSON to installed_plugins.json, and later
//                   install or uninstall commands refuse the unreadable registry
function writeRegistryFakeClaude(stateDir, options = {}) {
  const paths = registryPaths(stateDir);
  const recordVersion = options.recordVersion || expectedVersion();
  const stamp = '2026-11-22T16:50:20.000Z';
  writeJson(paths.known, { [setup.TOOLKIT_MARKETPLACE_NAME]: { source: { source: 'directory', path: repoRoot }, installLocation: repoRoot, lastUpdated: stamp } });
  writeJson(paths.installed, { version: 2, plugins: { [REGISTRY_FAKE_PLUGIN_ID]: [{
    scope: 'user', installPath: paths.cacheFor(recordVersion), version: recordVersion, installedAt: stamp, lastUpdated: stamp, gitCommitSha: 'b'.repeat(40),
  }] } });
  writeJson(path.join(paths.cacheFor(recordVersion), '.claude-plugin', 'plugin.json'), { name: setup.TOOLKIT_PLUGIN_NAME, version: recordVersion });
  writeJson(paths.settings, { enabledPlugins: { [REGISTRY_FAKE_PLUGIN_ID]: true } });
  writeJson(paths.calls, { ...ZERO_CALLS });
  const script = path.join(stateDir, 'fake-claude-registry.cjs');
  fs.writeFileSync(script, `'use strict';
const fs = require('node:fs');
const path = require('node:path');
const options = ${JSON.stringify({ recordVersion, updateNoop: Boolean(options.updateNoop), installStale: Boolean(options.installStale), corruptRegistry: Boolean(options.corruptRegistry) })};
const id = ${JSON.stringify(REGISTRY_FAKE_PLUGIN_ID)};
const market = ${JSON.stringify(setup.TOOLKIT_MARKETPLACE_NAME)};
const configDir = process.env.CLAUDE_CONFIG_DIR;
const pluginsDir = path.join(configDir, 'plugins');
const files = { installed: path.join(pluginsDir, 'installed_plugins.json'), known: path.join(pluginsDir, 'known_marketplaces.json'),
  settings: path.join(configDir, 'settings.json'), calls: ${JSON.stringify(paths.calls)} };
const cacheFor = (version) => path.join(pluginsDir, 'cache', market, ${JSON.stringify(setup.TOOLKIT_PLUGIN_NAME)}, version);
const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\\n'); };
const count = (name) => { const calls = read(files.calls, {}); calls[name] = (calls[name] || 0) + 1; write(files.calls, calls); };
const folder = () => read(files.known, {})[market]?.source?.path || '';
const folderVersion = () => read(path.join(folder(), '.claude-plugin', 'plugin.json'), {}).version || '';
const registry = () => read(files.installed, { version: 2, plugins: {} });
const writeCopy = (version) => write(path.join(cacheFor(version), '.claude-plugin', 'plugin.json'), { name: 'ai-agent-toolkit', version });
const args = process.argv.slice(2);
const registryUnreadable = () => { try { JSON.parse(fs.readFileSync(files.installed, 'utf8')); return false; } catch { return true; } };
if (args[0] === 'plugin' && ['install', 'uninstall'].includes(args[1]) && options.corruptRegistry && registryUnreadable()) {
  count(args[1]);
  process.stderr.write('Failed to read installed_plugins.json\\n');
  process.exit(1);
}
const now = new Date().toISOString();
if (args[0] === '--version') { process.stdout.write('2.1.329 (Claude Code)\\n'); process.exit(0); }
if (args[0] === 'plugin' && args[1] === 'list') {
  const records = registry().plugins[id] || [];
  const enabled = read(files.settings, {}).enabledPlugins?.[id] !== false;
  process.stdout.write(JSON.stringify(records.map((record) => ({ id, version: record.version, scope: record.scope, enabled,
    installPath: record.installPath, readFromFolder: folder(), folderVersion: folderVersion(), installedAt: record.installedAt,
    lastUpdated: record.lastUpdated, projectEnabled: false })), null, 2) + '\\n');
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  count('marketplaceAdd');
  write(files.known, { [market]: { source: { source: 'directory', path: args[3] }, installLocation: args[3], lastUpdated: now } });
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'update') {
  count('update');
  const state = registry();
  const record = (state.plugins[id] || [])[0];
  if (!record) { process.stderr.write('Plugin not installed\\n'); process.exit(1); }
  if (options.corruptRegistry) { fs.writeFileSync(files.installed, '{invalid'); process.stderr.write('Failed to save installed_plugins.json\\n'); process.exit(1); }
  if (options.updateNoop || record.version === folderVersion()) {
    process.stdout.write(id + ' is read from its folder: nothing to update.\\n');
    process.exit(0);
  }
  const target = folderVersion();
  writeCopy(target);
  fs.writeFileSync(path.join(record.installPath, '.orphaned_at'), String(Date.now()));
  Object.assign(record, { version: target, installPath: cacheFor(target), lastUpdated: now, gitCommitSha: 'c'.repeat(40) });
  write(files.installed, state);
  process.stdout.write('Plugin "ai-agent-toolkit" updated from ' + options.recordVersion + ' to ' + target + ' for scope user.\\n');
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'uninstall') {
  count('uninstall');
  const state = registry();
  delete state.plugins[id];
  write(files.installed, state);
  const settings = read(files.settings, {});
  if (settings.enabledPlugins) delete settings.enabledPlugins[id];
  write(files.settings, settings);
  process.exit(0);
}
if (args[0] === 'plugin' && args[1] === 'install') {
  count('install');
  const state = registry();
  if ((state.plugins[id] || []).length) { process.stdout.write('already installed\\n'); process.exit(0); }
  const version = options.installStale ? options.recordVersion : folderVersion();
  writeCopy(version);
  state.plugins[id] = [{ scope: 'user', installPath: cacheFor(version), version, installedAt: now, lastUpdated: now, gitCommitSha: 'c'.repeat(40) }];
  write(files.installed, state);
  const settings = read(files.settings, {});
  settings.enabledPlugins = { ...(settings.enabledPlugins || {}), [id]: true };
  write(files.settings, settings);
  process.exit(0);
}
process.stderr.write('unexpected fake claude args: ' + args.join(' ') + '\\n');
process.exit(9);
`, 'utf8');
  return script;
}

const readCalls = (stateDir) => readJsonFile(registryPaths(stateDir).calls);
const registeredRecord = (stateDir) => readJsonFile(registryPaths(stateDir).installed).plugins[REGISTRY_FAKE_PLUGIN_ID]?.[0];
function readJsonFile(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
const FAST_FALLBACK_ENV = () => ({ ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '1500', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' });

// Matrix row 2 (verify): the main case, a registration two releases behind the folder Claude Code runs.
test('--verify reports a registration two releases behind as stale and refresh-required, changing nothing', () => {
  const stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const before = fs.readFileSync(registryPaths(stateDir).installed);
  const result = runSetup('--verify', fake);
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.notEqual(result.status, 0);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.version, expectedVersion(), 'version stays the running version');
  assert.equal(summary.registered_version, old);
  assert.equal(summary.registration_current, false);
  assert.equal(summary.current, true, 'the copy Claude Code runs is current');
  assert.match(result.stderr, new RegExp(`registration still says ${escapeRegExp(old)} \\(stale\\)`));
  assert.doesNotMatch(result.stdout + result.stderr, /\bfresh\b/i);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.deepEqual(fs.readFileSync(registryPaths(stateDir).installed), before);
});

// Matrix row 2 (write): one plugin update brings the registration current; Claude Code marks the old copy
// and Toolkit leaves it for Claude Code's own cleanup (owner answer 1A).
test('--write updates a registration two releases behind with one plugin update and reports the old copy marked orphaned', () => {
  const stateDir = tmpRoot();
  const paths = registryPaths(stateDir);
  const old = releasesFrom(expectedVersion(), -2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: old });
  const originalRegistry = fs.readFileSync(paths.installed);
  const result = runSetup('--write', fake);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, expectedVersion());
  assert.equal(summary.registration_current, true);
  assert.deepEqual(summary.previous_registration, { version: old, install_path: paths.cacheFor(old), orphaned: true });
  assert.deepEqual(readCalls(stateDir), { ...ZERO_CALLS, update: 1 });
  const record = registeredRecord(stateDir);
  assert.equal(record.version, expectedVersion());
  assert.equal(record.installPath, paths.cacheFor(expectedVersion()));
  assert.ok(fs.existsSync(path.join(paths.cacheFor(old), '.orphaned_at')), 'Claude Code marked the old copy');
  assert.ok(fs.existsSync(paths.cacheFor(old)), 'Toolkit never deletes inside the plugin cache');
  // The registry file was backed up with its exact previous bytes before the update.
  const backups = fs.readdirSync(paths.backupDir).filter((name) => name.startsWith('installed_plugins-native-'));
  assert.equal(backups.length, 1, fs.readdirSync(paths.backupDir).join(', '));
  assert.deepEqual(fs.readFileSync(path.join(paths.backupDir, backups[0])), originalRegistry);

  const again = runSetup('--verify', fake);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).registration_current, true);
  assert.equal(readCalls(stateDir).update, 1, 'verify never updates');
});

// Matrix row 1: a current registration needs no CLI mutation, so no 26 MB copy is written per refresh.
test('--write on a current registration runs no plugin command and takes no backup', () => {
  const stateDir = tmpRoot();
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: expectedVersion() });
  const result = runSetup('--write', fake);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, expectedVersion());
  assert.equal(summary.registration_current, true);
  assert.equal(summary.previous_registration, undefined);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.equal(fs.existsSync(registryPaths(stateDir).backupDir), false);
});

// Matrix row 3: a record newer than the folder is never downgraded; it is reported stale.
test('--write never downgrades a registration newer than the folder and reports it stale', () => {
  const stateDir = tmpRoot();
  const newer = releasesFrom(expectedVersion(), 2);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: newer });
  const before = fs.readFileSync(registryPaths(stateDir).installed);
  const result = runSetup('--write', fake);
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.match(result.stderr, /Refusing downgrade/);
  assert.match(result.stderr, new RegExp(`registration still says ${escapeRegExp(newer)} \\(stale\\)`));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, newer);
  assert.equal(summary.registration_current, false);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
  assert.deepEqual(fs.readFileSync(registryPaths(stateDir).installed), before);
});

// Matrix row "update exits 0 but record unchanged": the fallback runs; still stale after it is reported with both versions.
test('an update that leaves the registration stale falls back to reinstall, and a fallback still stale names both versions', () => {
  const old = releasesFrom(expectedVersion(), -2);

  let stateDir = tmpRoot();
  let fake = writeRegistryFakeClaude(stateDir, { recordVersion: old, updateNoop: true });
  let result = runSetup('--write', fake, [], { env: FAST_FALLBACK_ENV() });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /plugin update did not produce a verified current install before its deadline, falling back to uninstall \+ reinstall/);
  assert.equal(JSON.parse(result.stdout).registration_current, true);
  assert.deepEqual(readCalls(stateDir), { update: 1, uninstall: 1, marketplaceAdd: 1, install: 1 });
  assert.equal(registeredRecord(stateDir).version, expectedVersion());

  stateDir = tmpRoot();
  fake = writeRegistryFakeClaude(stateDir, { recordVersion: old, updateNoop: true, installStale: true });
  result = runSetup('--write', fake, [], { env: FAST_FALLBACK_ENV() });
  assert.equal(result.status, setup.REGISTRATION_STALE_EXIT, result.stderr);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, new RegExp(`runs Toolkit ${escapeRegExp(expectedVersion())} .*registration still says ${escapeRegExp(old)} \\(stale\\)`));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.registered_version, old);
  assert.equal(summary.registration_current, false);
  assert.equal(summary.version, expectedVersion());
  assert.deepEqual(readCalls(stateDir), { update: 1, uninstall: 1, marketplaceAdd: 1, install: 1 });
});

// Matrix row "update fails after writing": installed_plugins.json gets the same backup and exact restore as settings.json.
test('a plugin update that leaves installed_plugins.json unreadable restores its exact bytes and names the backup', () => {
  const stateDir = tmpRoot();
  const paths = registryPaths(stateDir);
  const fake = writeRegistryFakeClaude(stateDir, { recordVersion: releasesFrom(expectedVersion(), -2), corruptRegistry: true });
  const original = Buffer.from(fs.readFileSync(paths.installed, 'utf8').replace(/\n/g, '\r\n'));
  fs.writeFileSync(paths.installed, original);
  const result = runSetup('--write', fake);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /Claude Code plugin registry failed the JSON read-back check\. The previous file was restored exactly\. Backup: /);
  assert.deepEqual(fs.readFileSync(paths.installed), original);
  const backup = /Backup: (.+?installed_plugins-native-[^\s]+\.json\.original)/.exec(result.stderr)?.[1];
  assert.ok(backup, result.stderr);
  assert.deepEqual(fs.readFileSync(backup), original);
});

// Matrix rows 1 to 3 through setup's own Claude plugin step: the result names the registered version.
function runCorePluginStep(stateDir, fake) {
  const runner = path.join(stateDir, 'run-core-step.cjs');
  fs.writeFileSync(runner, `'use strict';
const core = require(${JSON.stringify(path.join(repoRoot, 'repo', 'scripts', 'setup-toolkit-core.cjs'))});
const result = core.runClaudeNativePluginSetup({ repoRoot: ${JSON.stringify(repoRoot)}, claudeCli: ${JSON.stringify(fake)} });
process.stdout.write('\\nCORE-RESULT ' + JSON.stringify(result) + '\\n');
`, 'utf8');
  const env = { ...process.env, HOME: stateDir, USERPROFILE: stateDir, CLAUDE_CONFIG_DIR: registryPaths(stateDir).configDir,
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
  const result = spawnSync(process.execPath, [runner], { cwd: repoRoot, encoding: 'utf8', timeout: 120000, windowsHide: true, env });
  const line = (result.stdout || '').split(/\r?\n/).find((entry) => entry.startsWith('CORE-RESULT '));
  assert.ok(line, `${result.stdout}\n${result.stderr}`);
  return JSON.parse(line.slice('CORE-RESULT '.length));
}

test("setup's Claude plugin step reports the registered version, never the expected one by default", () => {
  let stateDir = tmpRoot();
  const newer = releasesFrom(expectedVersion(), 2);
  let result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: newer }));
  assert.equal(result.installed_version, newer);
  assert.equal(result.registered_version, newer);
  assert.equal(result.registration_current, false);
  assert.equal(result.status, 'registration stale');
  assert.equal(result.current, true, 'the copy Claude Code runs is still current');

  stateDir = tmpRoot();
  const old = releasesFrom(expectedVersion(), -2);
  result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: old }));
  assert.equal(result.status, 'installed this run');
  assert.equal(result.installed_version, expectedVersion());
  assert.equal(result.registration_current, true);
  assert.deepEqual(result.previous_registration, { version: old, install_path: registryPaths(stateDir).cacheFor(old), orphaned: true });

  stateDir = tmpRoot();
  result = runCorePluginStep(stateDir, writeRegistryFakeClaude(stateDir, { recordVersion: expectedVersion() }));
  assert.equal(result.status, 'already fresh');
  assert.equal(result.installed_version, expectedVersion());
  assert.equal(result.registration_current, true);
  assert.deepEqual(readCalls(stateDir), ZERO_CALLS);
});

test('the one Claude plugin registry reader follows CLAUDE_CODE_PLUGIN_CACHE_DIR and needs a directory marketplace plus an install record', () => {
  const { ClaudePluginRegistry, TOOLKIT_PLUGIN_ID } = require('../scripts/toolkit-claude-plugin-registry.cjs');
  const root = tmpRoot();
  const pluginsDir = path.join(root, 'plugin-cache');
  writeJson(path.join(pluginsDir, 'known_marketplaces.json'), { 'ai-agent-toolkit-local': { source: { source: 'directory', path: repoRoot } } });
  const registry = (environment) => new ClaudePluginRegistry({ environment, homeDir: root });
  // Registry files only in the override folder, none under the config folder.
  assert.equal(registry({ CLAUDE_CONFIG_DIR: path.join(root, 'config') }).toolkitInstall().installed, false);
  const override = { CLAUDE_CONFIG_DIR: path.join(root, 'config'), CLAUDE_CODE_PLUGIN_CACHE_DIR: pluginsDir };
  assert.match(registry(override).toolkitInstall().reason, /is not installed in Claude Code/);
  writeJson(path.join(pluginsDir, 'installed_plugins.json'), { version: 2, plugins: { [TOOLKIT_PLUGIN_ID]: [{ scope: 'user', version: expectedVersion(), installPath: path.join(pluginsDir, 'cache') }] } });
  assert.equal(registry(override).isRunningCopy(repoRoot), true);
  assert.equal(registry(override).isRunningCopy(path.join(pluginsDir, 'cache')), false, 'the install cache is not the copy Claude Code runs');
  writeJson(path.join(pluginsDir, 'known_marketplaces.json'), { 'ai-agent-toolkit-local': { source: { source: 'github', repo: 'weijunswj/ai-agent-toolkit' } } });
  assert.equal(registry(override).isRunningCopy(repoRoot), false, 'only a local directory marketplace is a Toolkit-managed install');
  fs.writeFileSync(path.join(pluginsDir, 'known_marketplaces.json'), '{ not json');
  assert.match(registry(override).toolkitInstall().reason, /could not be read/);

  // Whether Toolkit is turned on comes from the user settings in the config folder.
  const settings = path.join(root, 'config', 'settings.json');
  assert.equal(registry(override).toolkitEnabled(), null, 'no settings file');
  writeJson(settings, { enabledPlugins: { [TOOLKIT_PLUGIN_ID]: true } });
  assert.equal(registry(override).toolkitEnabled(), true);
  writeJson(settings, { enabledPlugins: { [TOOLKIT_PLUGIN_ID]: false } });
  assert.equal(registry(override).toolkitEnabled(), false);
  writeJson(settings, { enabledPlugins: {} });
  assert.equal(registry(override).toolkitEnabled(), null, 'not mentioned');
  fs.writeFileSync(settings, '{ not json');
  assert.equal(registry(override).toolkitEnabled(), null, 'unreadable');
});


test('native Claude plugin setup rolls back settings.json bytes when its command writes invalid JSON', () => {
  const root = tmpRoot();
  const fakeClaude = writeFakeClaude(root, { corruptSettings: true });
  const file = path.join(root, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file));
  const original = Buffer.from('{\r\n  "theme": "dark"\r\n}\r\n');
  fs.writeFileSync(file, original);
  const result = runSetup('--write', fakeClaude);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /JSON read-back check.*previous file was restored exactly/);
  assert.match(result.stderr, /Native plugin or cache changes may remain/);
  assert.deepEqual(fs.readFileSync(file), original);
});


test('native Claude project-scope setup checks the settings file in the command working folder', () => {
  const root = tmpRoot();
  const fakeClaude = writeFakeClaude(root, { corruptSettings: 'project' });
  const project = path.join(root, 'project');
  const file = path.join(project, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = Buffer.from('{"theme":"dark"}\r\n');
  fs.writeFileSync(file, original);
  const result = runSetup('--write', fakeClaude, ['--scope', 'project'], { cwd: project });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /JSON read-back check.*previous file was restored exactly/);
  assert.deepEqual(fs.readFileSync(file), original);
});

// The app showed the plugin as "Ai agent toolkit": with only `name`, it title-cases the kebab-case id.
// Claude Code's manifest `displayName` is the name shown in place of `name` (plugins reference), and
// Codex's is `interface.displayName`; `name` stays the kebab-case id every component is namespaced under.
test('both plugin manifests carry the display name the apps show, and keep the kebab-case name', () => {
  const read = rel => JSON.parse(fs.readFileSync(path.join(repoRoot, rel), 'utf8'));
  for (const rel of ['.claude-plugin/plugin.json', 'repo/contracts/toolkit-local-bridge/claude-plugin/plugin.json']) {
    assert.deepEqual([read(rel).name, read(rel).displayName], ['ai-agent-toolkit', 'AI Agent Toolkit'], rel);
  }
  for (const rel of ['.codex-plugin/plugin.json', 'repo/contracts/toolkit-local-bridge/codex-plugin/plugin.json']) {
    assert.deepEqual([read(rel).name, read(rel).interface.displayName], ['ai-agent-toolkit', 'AI Agent Toolkit'], rel);
  }
});
