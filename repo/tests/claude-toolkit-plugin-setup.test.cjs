'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const { repoRoot, setup, tmpRoot, writeJson, expectedVersion, installedList, runSetup, writeFakeClaude, readFakeClaudeState, listWhileHalfWritten } = require('./support/claude-plugin-run.cjs');
const { readWhole, writeWhole } = require('./support/whole-file.cjs');
const { controllerFiles } = require('./support/controller-text.cjs');
const { filesLoadedBy } = require('./support/loaded-files.cjs');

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
          { type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-owed-check-hook.cjs"', timeout: 60 }]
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
  swapped.hooks.Stop = [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-owed-check-hook.cjs"', timeout: 60 },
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
    updateSilentNoop: true,
    installDelayMs: 2000
  });

  // The short limit is the update's. The reinstall takes longer than that, as on a busy computer, and must
  // still finish. It ends the wait itself, so its own long limit costs nothing.
  const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '1500', CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
  const writeResult = runSetup('--write', fakeClaude, [], { env, reinstallDeadlineMs: 25000 });
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const summary = JSON.parse(writeResult.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.version, expectedVersion());
  assert.ok(
    summary.warnings.some((warning) => /plugin update did not produce a verified current install before its deadline, falling back to uninstall \+ reinstall: .* within 1500ms/i.test(warning)),
    summary.warnings.join('\n')
  );

  const state = readFakeClaudeState(stateDir);
  assert.equal(state.version, expectedVersion());
  assert.equal(state.installed, true);
  assert.ok(state.uninstallCount >= 1, 'fallback must uninstall the stale install first');
  assert.ok(state.installCount >= 1, 'fallback must reinstall through the marketplace path');
});

test('a plugin list read while an update is half-way writing its state sees the state whole', async () => {
  const stateDir = tmpRoot();
  const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true, installedVersion: '2.3.0' });
  const { during, after } = await listWhileHalfWritten(fakeClaude, ['update', setup.pluginId()], 'state.json');
  assert.equal(during.status, 0, during.stderr);
  assert.equal(JSON.parse(during.stdout).installed[0].version, '2.3.0');
  assert.equal(JSON.parse(after.stdout).installed[0].version, expectedVersion());
});

// What the shared fixtures above still refuse: each row meets the condition the fixture lets pass, and is wrong.
const refusal = (code) => Object.assign(new Error(code), { code });
const HELD_FILE_ROWS = [
  ['a file refused for good is an error, not a wait without end', (t, file) => {
    let clock = 0;
    t.mock.method(Date, 'now', () => (clock += 3000));
    t.mock.method(fs, 'renameSync', () => { throw refusal('EPERM'); });
    assert.throws(() => writeWhole(file, 'new'), { code: 'EPERM' });
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  }],
  ['a rename refused once is tried again on Windows, and the write lands', (t, file) => {
    const { renameSync } = fs;
    const answers = ['EPERM'];
    t.mock.method(fs, 'renameSync', (...args) => { if (answers.length) throw refusal(answers.shift()); return renameSync(...args); });
    if (process.platform === 'win32') writeWhole(file, 'new');
    else assert.throws(() => writeWhole(file, 'new'), { code: 'EPERM' });
    assert.deepEqual(answers, []);
    assert.equal(fs.readFileSync(file, 'utf8'), process.platform === 'win32' ? 'new' : 'old');
  }],
  ['a file gone behind a refusal that passes is an error', (t, file) => {
    const answers = ['EBUSY', 'ENOENT'];
    t.mock.method(fs, 'readFileSync', () => { throw refusal(answers.shift()); });
    assert.throws(() => readWhole(file), { code: process.platform === 'win32' ? 'ENOENT' : 'EBUSY' });
  }],
  ["another program's unfinished file beside it is neither read nor touched", (t, file) => {
    fs.writeFileSync(`${file}.1.tmp`, 'hal');
    assert.equal(readWhole(file), 'old');
    writeWhole(file, 'new');
    assert.equal(readWhole(file), 'new');
    assert.equal(fs.readFileSync(`${file}.1.tmp`, 'utf8'), 'hal');
  }],
  ['a file that is not there is an error at once', (t, file) => {
    fs.rmSync(file);
    assert.throws(() => readWhole(file), { code: 'ENOENT' });
  }],
];
for (const [name, check] of HELD_FILE_ROWS) {
  test(`the file the stand-in programs share: ${name}`, (t) => {
    const file = path.join(tmpRoot(), 'state.json');
    fs.writeFileSync(file, 'old');
    check(t, file);
  });
}

// Windows refuses a file for a moment while another program has it. The stand-in's own command meets one refusal, of
// its write and then of its read, and still does its work; anywhere else a refusal ends it.
for (const [call, what] of [['renameSync', 'write'], ['readFileSync', 'read']]) {
  test(`the stand-in's update goes on after one refused ${what} of its state on Windows`, () => {
    const stateDir = tmpRoot();
    const fakeClaude = writeFakeClaude(stateDir, { initialInstalled: true, installedVersion: '2.3.0' });
    const refusedAt = path.join(stateDir, 'refused');
    const result = spawnSync(process.execPath, ['--require', path.join(__dirname, 'support', 'refuse-once.cjs'), fakeClaude, 'plugin', 'update', setup.pluginId()],
      { encoding: 'utf8', windowsHide: true, env: { ...process.env, REFUSE_CALL: call, REFUSE_OF: 'state.json', REFUSED_AT: refusedAt } });
    assert.equal(fs.existsSync(refusedAt), true, 'the refusal was met');
    const landed = process.platform === 'win32';
    assert.equal(result.status === 0, landed, result.stderr);
    assert.equal(readFakeClaudeState(stateDir).version, landed ? expectedVersion() : '2.3.0');
  });
}

// The reinstall's own limit still ends a reinstall that does not come good, and leaves the update's limit short.
// A command that ends by itself gets a long limit, so a busy computer cannot make the limit end it first.
for (const [name, fakeOptions, [updateMs, reinstallMs], expected] of [
  ['never lands', { installNeverLands: true }, [1500, 1000], /plugin install .* did not produce a verified install within 1000ms.*is not installed/],
  ['fails behind an update that failed', { failUpdate: true, updateSilentNoop: false, failInstall: true }, [25000, 25000], /plugin install .* exited with 1; .*is not installed/],
  ['lands but its plugin list is never readable', { failListTimes: 1000 }, [1500, 1000], /plugin install .* did not produce a verified install within 1000ms/],
]) {
  test(`a reinstall with a limit of its own that ${name} still fails setup`, () => {
    const fakeClaude = writeFakeClaude(tmpRoot(), { initialInstalled: true, installedVersion: '2.3.0', updateSilentNoop: true, ...fakeOptions });
    const env = { ...process.env, CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: String(updateMs), CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50' };
    const result = runSetup('--write', fakeClaude, [], { env, reinstallDeadlineMs: reinstallMs });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, expected);
  });
}

test('the half-way read fails, and does not wait for ever, when nothing is written half-way', async () => {
  const fake = () => writeFakeClaude(tmpRoot(), { initialInstalled: true, failUpdate: true });
  const update = ['update', setup.pluginId()];
  await assert.rejects(listWhileHalfWritten(fake(), ['list'], 'state.json'), /ended with 0 and never wrote state\.json/);
  await assert.rejects(listWhileHalfWritten(fake(), update, 'state.json'), /ended with 1 and never wrote state\.json/);
  await assert.rejects(listWhileHalfWritten(fake(), ['uninstall', setup.pluginId()], 'other.json'), /ended with 0 and never wrote other\.json/);
  await assert.rejects(listWhileHalfWritten(fake(), update, 'state.json', process.env, path.join(tmpRoot(), 'no-such-node')), /could not start \(ENOENT\)/);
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
    budgets.write >= setup.mutationDeadlineMs() * 2 + 120000 * 7 + 10000,
    'write budget covers both mutation phases, each with two list reads past its limit, plus the sync command steps'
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
  for(const file of controllerFiles(repoRoot))fs.copyFileSync(path.join(repoRoot,file),path.join(cache,file));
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

test('every file the Codex plugin helper loads is one the installed copy is compared by', () => {
  const cache = enforcementCache();
  // With the one that the session-start updater and setup's core both load, so neither starts without it.
  const loaded = [...filesLoadedBy('repo/scripts/setup-codex-toolkit-plugin.cjs'), 'repo/scripts/toolkit-git-words.cjs'];
  const unnoticed = (word) => {
    const { errors } = setup.evaluateClaudeToolkitPluginState(installedList({ installPath: cache }), { repoRoot });
    return loaded.filter((file) => !errors.includes(`installed plugin cache is ${word} ${file}`));
  };
  for (const file of loaded) fs.appendFileSync(path.join(cache, ...file.split('/')), ' ');
  assert.deepEqual(unnoticed('stale for'), []);
  for (const file of loaded) fs.rmSync(path.join(cache, ...file.split('/')));
  assert.deepEqual(unnoticed('missing'), []);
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
