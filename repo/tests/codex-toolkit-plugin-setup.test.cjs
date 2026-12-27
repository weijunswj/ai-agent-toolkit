'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const setup = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { controllerFiles } = require('./support/controller-text.cjs');
const { filesLoadedBy } = require('./support/loaded-files.cjs');
const { copyPackageFingerprint, describeRun, runSetupVerify, runSetupWrite, tmpRoot, writeFakeCodex, writeInstalledCache, writeJson } = require('./support/fake-codex-cli.cjs');

// A stand-in PowerShell executable at a path without spaces: the Windows hook command writes the
// path unquoted, so setup accepts only such paths.
function fakePowerShell() {
  const file = path.join(tmpRoot(), 'powershell.exe');
  fs.writeFileSync(file, '');
  return file;
}

function writeCodexConfig(codexHome, options = {}) {
  const trustedHookPath = path.join('.codex-plugin', 'hooks', 'hooks.json').replace(/\\/g, '/');
  const marketplaceKey = options.marketplaceKey || 'path';
  const marketplaceValue = options.marketplacePath || repoRoot.replace(/\\/g, '/');
  const lines = [
    '[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]',
    `enabled = ${options.enabled === false ? 'false' : 'true'}`,
    '',
    '[marketplaces.ai-agent-toolkit-local]'
  ];
  if (!options.omitMarketplaceSource) {
    lines.push(`  ${marketplaceKey} = ${JSON.stringify(marketplaceValue)}`);
  }
  lines.push('');
  if (options.marketplaceType) {
    lines.splice(6, 0, `  type = ${JSON.stringify(options.marketplaceType)}`);
  }
  if (options.marketplaceSourceType) {
    lines.splice(6, 0, `  source_type = ${JSON.stringify(options.marketplaceSourceType)}`);
  }
  if (options.trustedHook !== false) {
    lines.push('[trusted_hooks]', `${JSON.stringify(trustedHookPath)} = true`, '');
  }
  // Codex's own record of each Toolkit hook: 'on' or 'off' for every hook in the plugin's hooks file.
  if (options.hookStates) {
    const contentHash = require('../scripts/toolkit-codex-install-state.cjs').pluginBundleFingerprint(path.join(codexHome, 'plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit', options.version || setup.EXPECTED_TOOLKIT_VERSION));
    const hooks = JSON.parse(fs.readFileSync(path.join(repoRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8')).hooks;
    for (const [event, groups] of Object.entries(hooks)) {
      groups.forEach((group, groupIndex) => group.hooks.forEach((_hook, hookIndex) => {
        const key = `ai-agent-toolkit@ai-agent-toolkit-local:.codex-plugin/hooks/hooks.json:${event.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()}:${groupIndex}:${hookIndex}`;
        lines.push(`[hooks.state.${JSON.stringify(key)}]`, `trusted_hash = "sha256:${'a'.repeat(64)}"`, `trusted_content_hash = "${contentHash}"`, `enabled = ${options.hookStates === 'on'}`, '');
      }));
    }
  }
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(path.join(codexHome, 'config.toml'), `${lines.join('\n')}\n`, 'utf8');
}

function installedList(options = {}) {
  const version = options.version || setup.EXPECTED_TOOLKIT_VERSION;
  return {
    installed: [
      {
        pluginId: 'ai-agent-toolkit@ai-agent-toolkit-local',
        name: 'ai-agent-toolkit',
        marketplaceName: 'ai-agent-toolkit-local',
        version,
        installed: true,
        enabled: options.enabled !== false,
        authPolicy: 'ON_USE',
        source: {
          source: 'local',
          path: repoRoot
        }
      }
    ],
    available: []
  };
}
test('Codex Toolkit plugin source validates manifest icon assets', () => {
  assert.deepEqual(setup.validateRepoPluginSource(repoRoot), []);
});

test('Codex SessionStart verifier rejects the old direct bridge command and incomplete matchers', () => {
  const root = tmpRoot();
  const hooksPath = path.join(root, 'hooks.json');
  writeJson(hooksPath, {
    hooks: {
      SessionStart: [{
        matcher: 'startup',
        hooks: [{ type: 'command', command: 'node "${PLUGIN_ROOT}/repo/scripts/toolkit-local-bridge.cjs" --hook --sync-enabled --write --sync-source codex-plugin' }]
      }]
    }
  });
  const errors = setup.verifySessionStartHook(hooksPath).join('\n');
  assert.match(errors, /startup, resume, clear, and compact/);
  assert.match(errors, /exact portable Toolkit launcher shape/);
  assert.match(errors, /must not call toolkit-local-bridge\.cjs directly/);
});

test('installed cache freshness covers every controller page the core lists', () => {
  const cache = path.join(tmpRoot(), 'codex-cache');
  copyPackageFingerprint(repoRoot, cache);
  if (process.platform === 'win32') setup.prepareInstalledSessionStart(cache);
  assert.deepEqual(setup.verifyInstalledCacheFreshness(cache, repoRoot), []);
  for (const rel of controllerFiles(repoRoot)) {
    const file = path.join(cache, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${fs.readFileSync(path.join(repoRoot, ...rel.split('/')), 'utf8')} `);
    const errors = setup.verifyInstalledCacheFreshness(cache, repoRoot);
    assert.ok(errors.some((error) => error.endsWith(`installed plugin cache is stale for repo file: ${rel}`)), `${rel}: ${errors.join('; ')}`);
    fs.copyFileSync(path.join(repoRoot, ...rel.split('/')), file);
  }
  assert.deepEqual(setup.verifyInstalledCacheFreshness(cache, repoRoot), []);
});

test('Windows SessionStart preparation installs strict launcher metadata without touching Claude cache', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const codexCache = path.join(root, 'Codex cache with spaces & brackets', 'ai-agent-toolkit');
  const claudeSentinel = path.join(root, 'claude-cache', 'sentinel.txt');
  copyPackageFingerprint(repoRoot, codexCache);
  fs.mkdirSync(path.dirname(claudeSentinel), { recursive: true });
  fs.writeFileSync(claudeSentinel, 'unchanged\n');

  const prepared = setup.prepareInstalledSessionStart(codexCache);
  assert.equal(prepared.changed, true);
  const hooksPath = path.join(codexCache, '.codex-plugin', 'hooks', 'hooks.json');
  assert.deepEqual(setup.verifySessionStartHook(hooksPath, {
    windows: true,
    powershellPath: setup.defaultWindowsPowerShellPath()
  }), []);
  assert.deepEqual(setup.verifySessionStartRuntime(codexCache), []);
  assert.equal(fs.readFileSync(claudeSentinel, 'utf8'), 'unchanged\n');
  assert.equal(setup.CACHE_FINGERPRINT_PATHS.includes(setup.SESSION_START_LAUNCHER_REL_PATH), true);
  assert.equal(setup.CACHE_FINGERPRINT_PATHS.includes(setup.SESSION_START_POWERSHELL_REL_PATH), true);
  assert.deepEqual(setup.verifyInstalledCacheFreshness(codexCache, repoRoot), []);
});

test('Windows SessionStart publishes verified runtime metadata before hook activation and reruns as a no-op', () => {
  const powershellPath = fakePowerShell();
  const cache = path.join(tmpRoot(), 'cache with spaces & metacharacters [safe]');
  copyPackageFingerprint(repoRoot, cache);
  const hooksPath = path.join(cache, '.codex-plugin', 'hooks', 'hooks.json');
  const runtimePath = path.join(cache, ...setup.SESSION_START_RUNTIME_REL_PATH.split('/'));
  const writes = [];
  const prepared = setup.prepareInstalledSessionStart(cache, {
    platform: 'win32',
    nodePath: process.execPath,
    powershellPath,
    writeFileAtomically(filePath, bytes) {
      writes.push(filePath);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, bytes);
    },
  });
  assert.deepEqual(writes, [runtimePath, hooksPath]);
  assert.deepEqual(prepared, { changed: true, hooksChanged: true, runtimeChanged: true });
  assert.deepEqual(setup.verifySessionStartRuntime(cache, { platform: 'win32', nodePath: process.execPath }), []);
  assert.deepEqual(setup.verifySessionStartHook(hooksPath, { windows: true, powershellPath }), []);

  const repeated = setup.prepareInstalledSessionStart(cache, {
    platform: 'win32',
    nodePath: process.execPath,
    powershellPath,
    writeFileAtomically() { assert.fail('a current SessionStart pair must not be rewritten'); },
  });
  assert.deepEqual(repeated, { changed: false, hooksChanged: false, runtimeChanged: false });
});

test('Windows SessionStart publication failures preserve one safe hook/runtime state', () => {
  const powershellPath = fakePowerShell();
  for (const failure of ['runtime', 'hook']) {
    const cache = path.join(tmpRoot(), `cache-${failure}`);
    copyPackageFingerprint(repoRoot, cache);
    const hooksPath = path.join(cache, '.codex-plugin', 'hooks', 'hooks.json');
    const runtimePath = path.join(cache, ...setup.SESSION_START_RUNTIME_REL_PATH.split('/'));
    const previousHooks = fs.readFileSync(hooksPath);
    assert.throws(() => setup.prepareInstalledSessionStart(cache, {
      platform: 'win32',
      nodePath: process.execPath,
      powershellPath,
      writeFileAtomically(filePath, bytes) {
        if (failure === 'runtime' && filePath === runtimePath) throw new Error('injected runtime publication failure');
        if (failure === 'hook' && filePath === hooksPath) throw new Error('injected hook publication failure');
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, bytes);
      },
    }), new RegExp(`injected ${failure} publication failure`));
    assert.equal(fs.readFileSync(hooksPath).equals(previousHooks), true, `${failure}: prior source hook remains active`);
    if (failure === 'runtime') {
      assert.equal(fs.existsSync(runtimePath), false);
    } else {
      assert.deepEqual(setup.verifySessionStartRuntime(cache, { platform: 'win32', nodePath: process.execPath }), []);
    }
  }
});

test('stale Windows SessionStart runtime metadata is repaired and verified before hook activation', () => {
  const powershellPath = fakePowerShell();
  const cache = path.join(tmpRoot(), 'stale-runtime-cache');
  copyPackageFingerprint(repoRoot, cache);
  const hooksPath = path.join(cache, '.codex-plugin', 'hooks', 'hooks.json');
  const runtimePath = path.join(cache, ...setup.SESSION_START_RUNTIME_REL_PATH.split('/'));
  writeJson(runtimePath, { schema: 1, node_path: path.join(cache, 'missing-node.exe') });
  const writes = [];
  setup.prepareInstalledSessionStart(cache, {
    platform: 'win32',
    nodePath: process.execPath,
    powershellPath,
    writeFileAtomically(filePath, bytes) {
      writes.push(filePath);
      fs.writeFileSync(filePath, bytes);
    },
  });
  assert.deepEqual(writes, [runtimePath, hooksPath]);
  assert.deepEqual(setup.verifySessionStartRuntime(cache, { platform: 'win32', nodePath: process.execPath }), []);
});

test('Windows hooks freshness rejects every non-command cache difference after launcher normalization', { skip: process.platform !== 'win32' }, () => {
  const root = tmpRoot();
  const codexCache = path.join(root, 'codex-cache');
  copyPackageFingerprint(repoRoot, codexCache);
  setup.prepareInstalledSessionStart(codexCache);
  const hooksPath = path.join(codexCache, '.codex-plugin', 'hooks', 'hooks.json');
  const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  // A difference the hook checks do not cover: only the cache comparison can catch it.
  hooks.hooks.PostToolUse[0].matcher = 'Bash';
  writeJson(hooksPath, hooks);

  const errors = setup.verifyInstalledCacheFreshness(codexCache, repoRoot).join('\n');
  assert.match(errors, /stale.*after removing the Windows hook commands/i);
});

test('installed hooks keep the portable command and add commandWindows to both hooks; the source carries none', () => {
  const powershellPath = fakePowerShell();
  const cache = path.join(tmpRoot(), 'cache with spaces');
  copyPackageFingerprint(repoRoot, cache);
  setup.prepareInstalledSessionStart(cache, { platform: 'win32', nodePath: process.execPath, powershellPath, writeFileAtomically(filePath, bytes) { fs.writeFileSync(filePath, bytes); } });
  const installed = JSON.parse(fs.readFileSync(path.join(cache, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
  const session = installed.hooks.SessionStart[0].hooks[0];
  const helper = installed.hooks.PreToolUse[0].hooks[0];
  assert.equal(session.command, setup.sourceSessionStartCommand());
  assert.equal(helper.command, setup.sourceHelperHookCommand());
  assert.equal(session.commandWindows, `${powershellPath} -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "\${PLUGIN_ROOT}/repo/scripts/toolkit-codex-session-start.ps1" ; exit $LASTEXITCODE`);
  assert.equal(helper.commandWindows, `${powershellPath} -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "\${PLUGIN_ROOT}/repo/scripts/toolkit-codex-helper-hook.ps1" ; exit $LASTEXITCODE`);
  const source = JSON.parse(fs.readFileSync(path.join(repoRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
  assert.equal(JSON.stringify(source).includes('commandWindows'), false);
  assert.equal(setup.CACHE_FINGERPRINT_PATHS.includes(setup.HELPER_HOOK_POWERSHELL_REL_PATH), true);
  for (const unsafe of ['C:\\Program Files\\PowerShell\\powershell.exe', 'C:\\Windows\\Power&shell.exe', 'powershell.exe']) {
    assert.throws(() => setup.windowsSessionStartCommand(unsafe), /without spaces or special characters/, unsafe);
  }
});

test('Codex Toolkit plugin setup verifier accepts active expected-version install with SessionStart cache', () => {
  const codexHome = tmpRoot();
  const cacheRoot = writeInstalledCache(codexHome);

  const state = setup.evaluateCodexToolkitPluginState(installedList(), {
    codexHome,
    repoRoot
  });

  assert.equal(state.ok, true);
  assert.equal(state.installed.enabled, true);
  assert.equal(path.resolve(state.cacheRoot), path.resolve(cacheRoot));
  assert.deepEqual(state.errors, []);
});

test('Codex Toolkit plugin setup verifier rejects stale, disabled, or hookless installs', () => {
  let codexHome = tmpRoot();
  writeInstalledCache(codexHome, { version: '2.1.0' });
  let state = setup.evaluateCodexToolkitPluginState(installedList({ version: '2.1.0' }), {
    codexHome,
    repoRoot
  });
  assert.equal(state.ok, false);
  assert.ok(state.errors.join('\n').includes(`expected version ${setup.EXPECTED_TOOLKIT_VERSION}`));

  codexHome = tmpRoot();
  writeInstalledCache(codexHome);
  state = setup.evaluateCodexToolkitPluginState(installedList({ enabled: false }), {
    codexHome,
    repoRoot
  });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /not enabled/i);

  codexHome = tmpRoot();
  writeInstalledCache(codexHome, { omitSessionStart: true });
  state = setup.evaluateCodexToolkitPluginState(installedList(), {
    codexHome,
    repoRoot
  });
  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /SessionStart/i);
});

test('Codex Toolkit plugin setup verifier refuses implicit downgrade from newer install', () => {
  const codexHome = tmpRoot();
  writeInstalledCache(codexHome, { version: '9.9.9' });

  const state = setup.evaluateCodexToolkitPluginState(installedList({ version: '9.9.9' }), {
    codexHome,
    repoRoot
  });

  assert.equal(state.ok, false);
  assert.equal(state.refusesDowngrade, true);
  assert.match(state.errors.join('\n'), /Refusing downgrade/i);
});

test('Codex Toolkit plugin setup verifier rejects same-version stale cache content', () => {
  const codexHome = tmpRoot();
  writeInstalledCache(codexHome, { staleBridgeScript: true });

  const state = setup.evaluateCodexToolkitPluginState(installedList(), {
    codexHome,
    repoRoot
  });

  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /cache is stale for repo file: repo\/scripts\/toolkit-local-bridge\.cjs/i);
});

test('Codex Toolkit plugin setup exposes supported local marketplace install commands only', () => {
  const commands = setup.codexToolkitInstallCommands('C:\\Users\\Example\\ai-agent-toolkit');

  assert.deepEqual(commands, [
    ['plugin', 'marketplace', 'add', 'C:\\Users\\Example\\ai-agent-toolkit', '--json'],
    ['plugin', 'add', 'ai-agent-toolkit@ai-agent-toolkit-local', '--json']
  ]);
  assert.equal(commands.flat().some((arg) => /claude/i.test(arg)), false);
});

test('Codex Toolkit marketplace wrapper avoids install-time auth for headless local installs', () => {
  assert.deepEqual(setup.validateMarketplaceWrapper({
    name: 'ai-agent-toolkit-local',
    plugins: [
      {
        name: 'ai-agent-toolkit',
        source: {
          source: 'local',
          path: '.'
        },
        policy: {
          installation: 'AVAILABLE',
          authentication: 'ON_USE'
        }
      }
    ]
  }), []);

  for (const policy of [
    { installation: 'AVAILABLE' },
    { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }
  ]) {
    const errors = setup.validateMarketplaceWrapper({
      name: 'ai-agent-toolkit-local',
      plugins: [
        {
          name: 'ai-agent-toolkit',
          source: {
            source: 'local',
            path: '.'
          },
          policy
        }
      ]
    });
    assert.match(errors.join('\n'), /must use ON_USE authentication/i);
  }
});

test('Codex Toolkit plugin setup verifier rejects install-time auth policy from Codex list output', () => {
  const codexHome = tmpRoot();
  writeInstalledCache(codexHome);

  for (const authPolicy of ['ON_INSTALL', undefined]) {
    const state = setup.evaluateCodexToolkitPluginState({
      installed: [
        {
          pluginId: 'ai-agent-toolkit@ai-agent-toolkit-local',
          name: 'ai-agent-toolkit',
          marketplaceName: 'ai-agent-toolkit-local',
          version: setup.EXPECTED_TOOLKIT_VERSION,
          installed: true,
          enabled: true,
          authPolicy,
          source: {
            source: 'local',
            path: repoRoot
          }
        }
      ],
      available: []
    }, {
      codexHome,
      repoRoot
    });

    assert.equal(state.ok, false);
    assert.match(state.errors.join('\n'), /expected authPolicy ON_USE/i);
  }
});

test('Codex Toolkit verifier falls back to config and cache when CLI list omits installed plugin', () => {
  const codexHome = tmpRoot();
  // A readable bundle is required to distinguish unreviewed hooks from an unverified install.
  // Other fixture cases keep the fast skills link; this one exercises the real bundle fingerprint.
  const cacheRoot = writeInstalledCache(codexHome, { readableBundle: true });
  writeCodexConfig(codexHome, { trustedHook: true });

  const state = setup.evaluateCodexToolkitPluginState({ installed: [], available: [] }, {
    codexHome,
    repoRoot,
    allowConfigCacheFallback: true
  });

  assert.equal(state.ok, true);
  assert.equal(state.verificationMethod, 'config-cache-fallback');
  // No [hooks.state] entry yet: every hook is not reviewed and is named, or Codex skips the ones never turned on.
  assert.equal(state.hookTrustStatus, 'not-reviewed');
  assert.equal(state.hookTrustMessage, 'Open `/hooks` in Codex and turn on: Session start updates, Prompt check, Shell and agent check, File edit check, Checkpoint after tool use, Checkpoint at stop. Codex skips a Toolkit hook that is off or not reviewed.');
  assert.equal(state.hookExecutionStatus, 'skipped: Session start updates, Prompt check, Shell and agent check, File edit check, Checkpoint after tool use, Checkpoint at stop');
  assert.equal(state.installed.enabled, true);
  assert.equal(path.resolve(state.installed.source.path), path.resolve(repoRoot));
  assert.equal(path.resolve(state.cacheRoot), path.resolve(cacheRoot));
  assert.deepEqual(state.errors, []);
});

test('Codex Toolkit fallback rejects a local marketplace source outside this repo', () => {
  const codexHome = tmpRoot();
  const wrongRepo = path.join(tmpRoot(), 'old-ai-agent-toolkit');
  writeInstalledCache(codexHome);
  writeCodexConfig(codexHome, { marketplacePath: wrongRepo });

  const state = setup.evaluateCodexToolkitPluginState({ installed: [], available: [] }, {
    codexHome,
    repoRoot,
    allowConfigCacheFallback: true
  });

  assert.equal(state.ok, false);
  assert.equal(state.installed, null);
  assert.match(state.errors.join('\n'), /marketplace source path does not match this local repo/i);
  assert.match(state.errors.join('\n'), new RegExp(wrongRepo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('Codex Toolkit fallback rejects local marketplace config without a source path', () => {
  const codexHome = tmpRoot();
  writeInstalledCache(codexHome);
  writeCodexConfig(codexHome, { omitMarketplaceSource: true });

  const state = setup.evaluateCodexToolkitPluginState({ installed: [], available: [] }, {
    codexHome,
    repoRoot,
    allowConfigCacheFallback: true
  });

  assert.equal(state.ok, false);
  assert.match(state.errors.join('\n'), /marketplace source path/i);
});

test('Codex Toolkit fallback accepts a verbatim-prefixed marketplace source for this repo', () => {
  const codexHome = tmpRoot();
  writeInstalledCache(codexHome);
  writeCodexConfig(codexHome, {
    marketplaceKey: 'source',
    marketplacePath: `\\\\?\\${repoRoot}`,
    marketplaceSourceType: 'local'
  });

  const state = setup.evaluateCodexToolkitPluginState({ installed: [], available: [] }, {
    codexHome,
    repoRoot,
    allowConfigCacheFallback: true
  });

  assert.equal(state.ok, true);
  assert.equal(state.verificationMethod, 'config-cache-fallback');
  assert.equal(path.resolve(state.installed.source.path), path.resolve(repoRoot));
  assert.deepEqual(state.errors, []);
});

test('Codex Toolkit hook state comes from Codex approval and the installed bundle', () => {
  const evaluate = (options) => {
    const codexHome = tmpRoot();
    const cacheRoot = writeInstalledCache(codexHome);
    // Most setup fixtures link skills for speed. Codex bundle approval rejects links, so this
    // approval fixture needs the real files, just as a native plugin installation does.
    const skills = path.join(cacheRoot, 'skills');
    if (fs.lstatSync(skills).isSymbolicLink()) {
      if (process.platform === 'win32') fs.rmdirSync(skills); else fs.unlinkSync(skills);
      fs.cpSync(path.join(repoRoot, 'skills'), skills, { recursive: true });
    }
    writeCodexConfig(codexHome, options);
    if (options.changed) fs.writeFileSync(path.join(codexHome, 'plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit', setup.EXPECTED_TOOLKIT_VERSION, 'updated.txt'), 'updated');
    if (options.unverified) {
      const file = path.join(codexHome, 'config.toml');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^trusted_content_hash.*\n/gm, ''));
    }
    const before = fs.readFileSync(path.join(codexHome, 'config.toml'));
    const state = setup.evaluateCodexToolkitPluginState({ installed: [], available: [] }, { codexHome, repoRoot, allowConfigCacheFallback: true });
    assert.ok(fs.readFileSync(path.join(codexHome, 'config.toml')).equals(before), 'hooks.state is never edited');
    return state;
  };
  // Other config text never counts as trust.
  assert.equal(evaluate({ trustedHook: true }).hookTrustStatus, 'not-reviewed');
  const on = evaluate({ trustedHook: false, hookStates: 'on' });
  assert.equal(on.ok, true);
  assert.deepEqual([on.hookTrustStatus, on.hookTrustMessage, on.hookExecutionStatus], ['on', 'All 6 Toolkit hooks are on in Codex.', 'running']);
  const off = evaluate({ trustedHook: false, hookStates: 'off' });
  assert.equal(off.hookTrustStatus, 'off');
  assert.match(off.hookTrustMessage, /^Open `\/hooks` in Codex and turn on: Session start updates, Prompt check/);
  const changed = evaluate({ hookStates: 'on', changed: true });
  assert.equal(changed.hookTrustStatus, 'changed');
  assert.match(changed.hookTrustMessage, /review and approve/);
  assert.equal(changed.hookExecutionStatus, 'skipped: plugin contents changed');
  const unverified = evaluate({ hookStates: 'on', unverified: true });
  assert.equal(unverified.hookTrustStatus, 'unverified');
  assert.equal(unverified.hookExecutionStatus, 'unknown');
});

test('Codex Toolkit verification route reports bare Windows alias access denied with remediation', { skip: process.platform !== 'win32' }, async () => {
  const codexHome = tmpRoot();
  const errors = [];
  const originalError = console.error;
  console.error = (...values) => { errors.push(values.join(' ')); };
  try {
    const status = await setup.main([
      '--verify',
      '--repo-root', repoRoot,
      '--codex-home', codexHome
    ], {
      resolveCodexCommand() {
        return {
          command: '',
          failures: [setup.formatWindowsAliasFailure('codex', 'Access is denied')]
        };
      }
    });
    assert.equal(status, 2);
  } finally {
    console.error = originalError;
  }
  const message = errors.join('\n');
  assert.match(message, /WindowsApps alias|Known condition/i);
  assert.match(message, /--codex-cli/i);
  assert.match(message, /codex\.exe/i);
});

test('Codex Toolkit Windows alias detection helper recognizes Access denied fallback conditions', { skip: process.platform !== 'win32' }, () => {
  const candidate = 'codex';
  assert.equal(setup.isWindowsAppsAliasAccessDenied(candidate, 'Access is denied'), true);
  assert.equal(setup.isWindowsAppsAliasAccessDenied(candidate, 'some other error'), false);
});

test('Codex Toolkit verify-only human output reports the hook state Codex recorded', () => {
  const codexHome = tmpRoot();
  // A readable bundle is required to distinguish unreviewed hooks from an unverified install.
  // Other fixture cases keep the fast skills link; this one exercises the real bundle fingerprint.
  writeInstalledCache(codexHome, { readableBundle: true });
  writeCodexConfig(codexHome);
  const fakeCodex = writeFakeCodex(codexHome);

  const result = runSetupVerify(codexHome, fakeCodex);

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /verified by config\/cache fallback/i);
  assert.match(result.stdout, /Hook trust status: not-reviewed/);
  assert.match(result.stdout, /Hook execution status: skipped: Session start updates, Prompt check, Shell and agent check, File edit check, Checkpoint after tool use, Checkpoint at stop/);
  assert.match(result.stdout, /\*\*Next Steps:\*\*/);
  assert.match(result.stdout, /Verify the enabled Toolkit `SessionStart` hook belongs to the installed `ai-agent-toolkit` plugin/);
  assert.match(result.stdout, /installed plugin-cache copy/);
  assert.match(result.stdout, /not the managed Git checkout/);
  assert.doesNotMatch(result.stdout, /Review and trust.*only if it runs:/);
  assert.match(result.stdout, /Open `\/hooks` in Codex and turn on: Session start updates, Prompt check, Shell and agent check, File edit check, Checkpoint after tool use, Checkpoint at stop\./);
  assert.match(result.stdout, /applies to Codex only/i);
  assert.match(result.stdout, /Claude Code does not need Codex hook approval/i);
  assert.match(result.stdout, /Codex must not install or update Claude Code/i);
  assert.doesNotMatch(result.stdout, /Hook trust status: (?:trusted|operational)/i);
  assert.doesNotMatch(result.stdout, /pending-review/);
});

test('Codex Toolkit isolated CODEX_HOME smoke command is documented', () => {
  const bridgeDoc = fs.readFileSync(path.join(repoRoot, 'repo', 'docs', 'TOOLKIT-LOCAL-BRIDGE.md'), 'utf8');
  assert.match(bridgeDoc, /Manual Isolated CODEX_HOME Acceptance/i);
  assert.match(bridgeDoc, /CODEX_HOME=<temp>/);
  assert.match(bridgeDoc, /setup-codex-toolkit-plugin\.cjs --write --json/);
  assert.match(bridgeDoc, /polls `codex plugin list --available --json`/);
  assert.match(bridgeDoc, /did not exit cleanly/);
  assert.match(bridgeDoc, /codex plugin list --available --json/);
  assert.match(bridgeDoc, /plugins\/cache\/ai-agent-toolkit-local\/ai-agent-toolkit\/<version>/);
  assert.match(bridgeDoc, /SessionStart/);
  assert.match(bridgeDoc, /Real Codex Host UAT/i);
  assert.match(bridgeDoc, /list the branches/i);
  assert.match(bridgeDoc, /lists the branches without asking about repository rules/i);
  assert.match(bridgeDoc, /session start shows one leftover note for it/i);
  assert.doesNotMatch(bridgeDoc, /proceed without Toolkit repo-local rules/i);
});

test('Codex Toolkit --write succeeds when plugin add installs then times out', () => {
  const codexHome = tmpRoot();
  const result = runSetupWrite(codexHome, writeFakeCodex(codexHome, { hangAfterInstall: true }));

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.installed, true);
  assert.equal(summary.enabled, true);
  assert.equal(summary.current, true);
  assert.equal(summary.hook_trust_status, 'pending-review');
  assert.equal(summary.hook_execution_status, 'skipped until the current hook is reviewed and trusted');
  assert.match(summary.hook_trust_message, /Open `\/hooks` in Codex/);
  assert.deepEqual(summary.warnings, [
    'codex plugin add ai-agent-toolkit@ai-agent-toolkit-local --json did not exit cleanly, but installed-state verification passed'
  ]);
  assert.match(result.stderr, /WARN: codex plugin add ai-agent-toolkit@ai-agent-toolkit-local --json did not exit cleanly/i);
  if (process.platform === 'win32') {
    const hooksPath = path.join(summary.cache_root, '.codex-plugin', 'hooks', 'hooks.json');
    assert.deepEqual(setup.verifySessionStartHook(hooksPath, {
      windows: true,
      powershellPath: setup.defaultWindowsPowerShellPath()
    }), []);
    assert.deepEqual(setup.verifySessionStartRuntime(summary.cache_root), []);
  }
});

test('Codex cache fingerprints include every new installed setup dependency and reject missing or stale bytes', () => {
  const dependencies = [
    'repo/scripts/toolkit-agent-control.cjs',
    'repo/scripts/claude-process-launch.cjs',
    'repo/scripts/repo-ignore-hygiene.cjs',
    'repo/scripts/repo-local-backup.cjs',
    'repo/scripts/toolkit-git-words.cjs'
  ];
  for (const relPath of dependencies) assert.equal(setup.CACHE_FINGERPRINT_PATHS.includes(relPath), true, relPath);
  for (const relPath of dependencies) {
    for (const mutation of ['missing', 'stale']) {
      const codexHome = tmpRoot();
      const cacheRoot = writeInstalledCache(codexHome);
      const target = path.join(cacheRoot, ...relPath.split('/'));
      if (mutation === 'missing') fs.unlinkSync(target);
      else fs.appendFileSync(target, '\n// stale fixture\n');
      const errors = setup.verifyInstalledCacheFreshness(cacheRoot, repoRoot).join('\n');
      assert.match(errors, mutation === 'missing' ? /missing repo file/i : /stale for repo file/i, `${mutation}: ${relPath}`);
      assert.equal(errors.includes(relPath), true, `${mutation}: ${relPath}`);
    }
  }
});

// A copy that misses one of these files, or holds an old one, would otherwise count as current and then not load.
test('every file the Codex plugin helper loads is one the installed copy is compared by', () => {
  const loaded = filesLoadedBy('repo/scripts/setup-codex-toolkit-plugin.cjs');
  assert.ok(loaded.includes('repo/scripts/codex-app-server.cjs'), 'a file that a loaded file loads counts too');
  assert.deepEqual(loaded.filter((file) => !setup.CACHE_FINGERPRINT_PATHS.includes(file)), []);
});

test('Codex Toolkit --write human output reports the changed hook with JSON-aligned pending review state', () => {
  const jsonHome = tmpRoot();
  const jsonResult = runSetupWrite(jsonHome, writeFakeCodex(jsonHome));
  assert.equal(jsonResult.status, 0, describeRun(jsonResult));
  const summary = JSON.parse(jsonResult.stdout);

  const humanHome = tmpRoot();
  const humanResult = runSetupWrite(humanHome, writeFakeCodex(humanHome), { json: false });

  assert.equal(humanResult.status, 0, describeRun(humanResult));
  assert.equal(summary.hook_trust_status, 'pending-review');
  assert.equal(summary.hook_execution_status, 'skipped until the current hook is reviewed and trusted');
  assert.match(humanResult.stdout, new RegExp(`Hook trust status: ${summary.hook_trust_status}`));
  assert.match(humanResult.stdout, new RegExp(`Hook execution status: ${summary.hook_execution_status}`));
  assert.match(humanResult.stdout, /Open `\/hooks` in Codex/);
  assert.match(humanResult.stdout, /exact current Toolkit hooks changed and are pending review/);
  assert.match(humanResult.stdout, /review and trust the current Toolkit hooks \(`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse` and `Stop`\)/);
  assert.match(humanResult.stdout, /Codex skips each hook until it is trusted/);
  assert.doesNotMatch(humanResult.stdout, /Hook trust status: verification-unavailable/);
});

test('Codex Toolkit --write refreshes same-version stale cache by removing before reinstall', () => {
  const codexHome = tmpRoot();
  const staleRoot = writeInstalledCache(codexHome, { staleBridgeScript: true });
  fs.appendFileSync(path.join(staleRoot, 'repo', 'scripts', 'toolkit-agent-control.cjs'), '\n// stale controller\n');
  const sentinel = path.join(codexHome, 'user-owned-sentinel.txt');
  fs.writeFileSync(sentinel, 'unchanged\n');
  // A busy runner has taken 2.8 s for this reinstall, so the install here takes
  // over two seconds: the fixture's default add deadline must leave room for it.
  const fakeCodex = writeFakeCodex(codexHome, { initialInstalled: true, installDelayMs: 2500 });

  const result = runSetupWrite(codexHome, fakeCodex);

  assert.equal(result.status, 0, describeRun(result));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.ok, true);
  const state = JSON.parse(fs.readFileSync(path.join(codexHome, 'state.json'), 'utf8'));
  assert.equal(state.removeCount, 1);
  assert.deepEqual(setup.verifyInstalledCacheFreshness(summary.cache_root, repoRoot), []);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged\n');
});

test('Codex Toolkit --write waits for a late install and gives no warning when plugin add exits a little after it', () => {
  const codexHome = tmpRoot();
  // The install lands 500 ms after plugin add starts, and the command exits 0
  // about 600 ms after that: a CLI that shuts down slowly has still exited cleanly.
  const result = runSetupWrite(codexHome, writeFakeCodex(codexHome, { installDelayMs: 500, exitAfterInstallMs: 600 }));

  assert.equal(result.status, 0, describeRun(result));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.ok, true);
  assert.equal(summary.enabled, true);
  assert.equal(summary.current, true);
  assert.deepEqual(summary.warnings, []);
  assert.doesNotMatch(result.stderr, /did not exit cleanly/i);
});

test('Codex Toolkit --write fails when timed-out plugin add leaves invalid cache', () => {
  const codexHome = tmpRoot();
  const result = runSetupWrite(codexHome, writeFakeCodex(codexHome, { omitSessionStart: true, hangAfterInstall: true }), { addDeadlineMs: '2000' });

  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /plugin add ai-agent-toolkit@ai-agent-toolkit-local --json did not produce a verified install/i);
  assert.match(result.stderr, /installed-state verification failed/i);
  assert.match(result.stderr, /SessionStart|config\/cache fallback requires Codex config/i);
});

function writeFakeJsonCodex(root, body) {
  const script = path.join(root, 'fake-json-codex.cjs');
  fs.writeFileSync(script, `'use strict';\n${body}\n`, 'utf8');
  return script;
}

function writeFakeCatalogueCodex(root, targetBytes) {
  return writeFakeJsonCodex(root, `
const target = ${targetBytes};
const description = 'd'.repeat(900);
const parts = [];
let size = 16;
for (let i = 0; size < target; i += 1) {
  const item = JSON.stringify({ name: 'plugin-' + i, marketplace: 'catalogue', description });
  parts.push(item);
  size += item.length + 1;
}
process.stdout.write('{"available":[' + parts.join(',') + ']}');
`);
}

const OBSERVED_CATALOGUE_BYTES = Math.ceil(3.08 * 1024 * 1024);
const LIST_ARGS = ['plugin', 'list', '--json', '--available'];

test('Codex JSON runner parses a real-size plugin catalogue that overflows the spawnSync default buffer', () => {
  const fakeCodex = writeFakeCatalogueCodex(tmpRoot(), OBSERVED_CATALOGUE_BYTES);

  // Default-buffer regression: this fixture must still overflow Node's 1 MiB default.
  const unbounded = spawnSync(process.execPath, [fakeCodex, ...LIST_ARGS], { encoding: 'utf8', windowsHide: true });
  assert.equal(unbounded.error && unbounded.error.code, 'ENOBUFS');
  assert.ok(setup.CODEX_JSON_MAX_OUTPUT_BYTES > OBSERVED_CATALOGUE_BYTES);

  const parsed = setup.runCodexJson(fakeCodex, LIST_ARGS);
  assert.ok(JSON.stringify(parsed).length >= OBSERVED_CATALOGUE_BYTES);
  assert.equal(parsed.available[0].name, 'plugin-0');

  const inspected = setup.inspectCodexPluginList({ resolveCodexCommand: () => ({ command: fakeCodex, failures: [] }) });
  assert.equal(inspected.ok, true);
  assert.deepEqual(inspected.errors, []);
  assert.equal(inspected.pluginList.available.length, parsed.available.length);
});

test('Codex JSON runner rejects output above the bound without echoing the catalogue', () => {
  const fakeCodex = writeFakeCatalogueCodex(tmpRoot(), setup.CODEX_JSON_MAX_OUTPUT_BYTES + 64 * 1024);

  assert.throws(
    () => setup.runCodexJson(fakeCodex, LIST_ARGS),
    (error) => {
      assert.equal(error.message, 'codex plugin list --json --available output exceeded the 32 MiB limit');
      return true;
    }
  );
  const inspected = setup.inspectCodexPluginList({ resolveCodexCommand: () => ({ command: fakeCodex, failures: [] }) });
  assert.equal(inspected.ok, false);
  assert.deepEqual(inspected.errors, ['Codex CLI plugin inspection failed; current installed plugin state cannot be proven']);
});

test('Codex JSON runner keeps small-output, empty, failing and invalid JSON command behaviour', () => {
  const root = tmpRoot();
  const small = writeFakeJsonCodex(fs.mkdtempSync(path.join(root, 'small-')), `process.stdout.write('{"ok":true}\\n');`);
  assert.deepEqual(setup.runCodexJson(small, ['plugin', 'marketplace', 'add', root, '--json']), { ok: true });

  const empty = writeFakeJsonCodex(fs.mkdtempSync(path.join(root, 'empty-')), '');
  assert.deepEqual(setup.runCodexJson(empty, ['plugin', 'remove', 'ai-agent-toolkit@ai-agent-toolkit-local', '--json']), {});

  const failing = writeFakeJsonCodex(fs.mkdtempSync(path.join(root, 'failing-')), `process.stderr.write('remove refused'); process.exit(3);`);
  assert.throws(
    () => setup.runCodexJson(failing, ['plugin', 'remove', 'ai-agent-toolkit@ai-agent-toolkit-local', '--json']),
    /^Error: codex plugin remove ai-agent-toolkit@ai-agent-toolkit-local --json failed: remove refused$/
  );

  const invalid = writeFakeJsonCodex(fs.mkdtempSync(path.join(root, 'invalid-')), `process.stdout.write('not json');`);
  assert.throws(
    () => setup.runCodexJson(invalid, LIST_ARGS),
    /codex plugin list --json --available returned invalid JSON:/
  );
});
