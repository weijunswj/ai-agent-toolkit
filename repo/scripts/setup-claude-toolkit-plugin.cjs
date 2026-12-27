#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { HostJsonConfigWrite } = require('./host-json-config-write.cjs');
const { spawn, spawnSync } = require('node:child_process');
const { runToEnd } = require('./toolkit-run-to-end.cjs');
const crypto = require('node:crypto');
const processLaunch = require('./claude-process-launch.cjs');
const { END_LIMIT_MS, endWrappedProgram } = require('./toolkit-windows-program-tree.cjs');
const { samePath } = require('./toolkit-canonical-path.cjs');
const {
  ClaudePluginRegistry, TOOLKIT_PLUGIN_NAME, TOOLKIT_MARKETPLACE_NAME, TOOLKIT_PLUGIN_ID, REGISTRATION_STALE_EXIT,
} = require('./toolkit-claude-plugin-registry.cjs');
const { managedSettingsDirectory } = require('./toolkit-claude-helper-policy.cjs');
const { say } = require('./toolkit-secret-words.cjs');

const PLUGIN_MANIFEST_REL_PATH = '.claude-plugin/plugin.json';
const MARKETPLACE_REL_PATH = '.claude-plugin/marketplace.json';
const DEFAULT_SCOPE = 'user';
const VALID_SCOPES = ['user', 'project', 'local'];

function slash(value) {
  return String(value || '').replace(/\\/g, '/');
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function repoRootFromScript() {
  return path.resolve(__dirname, '..', '..');
}

function marketplacePath(repoRoot) {
  return path.join(repoRoot, ...MARKETPLACE_REL_PATH.split('/'));
}

function pluginManifestPath(repoRoot) {
  return path.join(repoRoot, ...PLUGIN_MANIFEST_REL_PATH.split('/'));
}

function readExpectedToolkitVersion(repoRoot = repoRootFromScript()) {
  const manifest = readJson(pluginManifestPath(repoRoot));
  if (!manifest.version || typeof manifest.version !== 'string') {
    throw new Error(`Claude Code plugin manifest must declare a string version: ${PLUGIN_MANIFEST_REL_PATH}`);
  }
  return manifest.version;
}

function compareSemver(left, right) {
  const leftParts = String(left || '').split('.').map((part) => Number.parseInt(part, 10));
  const rightParts = String(right || '').split('.').map((part) => Number.parseInt(part, 10));
  for (let index = 0; index < 3; index += 1) {
    const leftPart = Number.isFinite(leftParts[index]) ? leftParts[index] : 0;
    const rightPart = Number.isFinite(rightParts[index]) ? rightParts[index] : 0;
    if (leftPart > rightPart) return 1;
    if (leftPart < rightPart) return -1;
  }
  return 0;
}

function pluginId() {
  return TOOLKIT_PLUGIN_ID;
}

function repoCommit(repoRoot) {
  let git;
  try { git = processLaunch.resolvePathExecutable('git'); } catch { return ''; }
  const result = spawnSync(git, ['-C', repoRoot, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true
  });
  return result.status === 0 ? String(result.stdout || '').trim().toLowerCase() : '';
}

// The managed checkout must be the folder Claude Code runs Toolkit from (the local
// directory marketplace, measured on Claude Code 2.1.304/2.1.306), with exactly one
// install record at the expected version and source commit. `registryState` replaces
// the registry file read and the commit probe.
function registrySourceEvidence(installed, repoRoot, expectedVersion, options = {}) {
  const injected = Object.prototype.hasOwnProperty.call(options, 'registryState');
  const registry = new ClaudePluginRegistry(injected ? {
    state: { knownMarketplaces: options.registryState?.knownMarketplaces || null, installedPlugins: options.registryState?.installedPlugins || null }
  } : {});
  const install = registry.toolkitInstall();
  if (!install.runningRoot || !samePath(install.runningRoot, repoRoot)) {
    return { ok: false, reason: 'Claude local marketplace source identity does not match the managed Toolkit checkout' };
  }
  const matching = install.records.filter((entry) => entry.installPath && installed?.installPath
    && samePath(entry.installPath, installed.installPath)
    && (!installed.scope || !entry.scope || entry.scope === installed.scope));
  if (matching.length !== 1) {
    return { ok: false, reason: 'Claude installed-plugin registry identity is missing or ambiguous' };
  }
  // Run in place, the folder is the managed checkout itself, so the record's version and commit prove
  // nothing more about the source; the evaluator reports a record at another version as a stale registration.
  if (installed?.readFromFolder) return { ok: true, sourcePath: repoRoot, sourceIdentity: 'claude-plugin-registry' };
  const record = matching[0];
  if (record.version !== expectedVersion || installed.version !== expectedVersion) {
    return { ok: false, reason: 'Claude installed-plugin registry version is not current' };
  }
  const expectedCommit = String(injected ? options.registryState?.repoCommit || '' : (options.repoCommit || repoCommit(repoRoot))).toLowerCase();
  const installedCommit = String(record.gitCommitSha || '').toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(expectedCommit) || installedCommit !== expectedCommit) {
    return { ok: false, reason: 'Claude installed-plugin source commit does not match the managed Toolkit checkout' };
  }
  return { ok: true, sourcePath: repoRoot, sourceIdentity: 'claude-plugin-registry' };
}

function verifySessionStartHook(hooksPath) {
  const errors = [];
  const hooks = readJson(hooksPath);
  const sessionStart = hooks?.hooks?.SessionStart;
  if (!Array.isArray(sessionStart) || sessionStart.length === 0) {
    return ['must include a SessionStart hook'];
  }
  const commands = [];
  for (const group of sessionStart) {
    for (const hook of group?.hooks || []) {
      if (hook?.type === 'command' && typeof hook.command === 'string') commands.push(hook.command);
    }
  }
  if (commands.length === 0) errors.push('SessionStart must include a command hook');
  const joined = commands.join('\n');
  if (!/toolkit-local-bridge\.cjs/.test(joined)) {
    errors.push('SessionStart command must call toolkit-local-bridge.cjs');
  }
  if (!/--sync-source claude-plugin/.test(joined)) {
    errors.push('SessionStart command must use --sync-source claude-plugin');
  }
  if (/--enable-target|--disable-target|--force-downgrade/.test(joined)) {
    errors.push('SessionStart command must not enable, disable, or force-downgrade targets');
  }
  const preToolUse = hooks?.hooks?.PreToolUse;
  const agentGroups = Array.isArray(preToolUse)
    ? preToolUse.filter((group) => /(?:^|\|)(?:Agent|Task)(?:\||$)/.test(String(group?.matcher || '')))
    : [];
  const agentCommands = agentGroups.flatMap((group) => group?.hooks || [])
    .filter((hook) => hook?.type === 'command')
    .map((hook) => String(hook.command || ''));
  if (!agentCommands.some((command) => command.includes('${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-agent-hook.cjs'))) {
    errors.push('PreToolUse Agent hook must call toolkit-claude-agent-hook.cjs through CLAUDE_PLUGIN_ROOT');
  }
  // The turn-end hooks are exactly the programme checkpoint, which never blocks a turn, then the owed
  // check, which stops a controller's turn once per new owed entry.
  const stopHooks = (Array.isArray(hooks?.hooks?.Stop) ? hooks.hooks.Stop : []).flatMap((group) => group?.hooks || []);
  const stopScripts = ['toolkit-programme-checkpoint-hook.cjs', 'toolkit-owed-check-hook.cjs'];
  if (stopHooks.length !== stopScripts.length || stopHooks.some((hook, index) => hook?.type !== 'command'
    || hook.command !== `node "\${CLAUDE_PLUGIN_ROOT}/repo/scripts/${stopScripts[index]}"`)) {
    errors.push('Stop must have exactly two hooks, the programme checkpoint then the owed check, through CLAUDE_PLUGIN_ROOT');
  }
  return errors;
}

function validateMarketplaceWrapper(marketplace) {
  const errors = [];
  if (!marketplace || typeof marketplace !== 'object') {
    return ['local marketplace wrapper is not an object'];
  }
  if (marketplace.name !== TOOLKIT_MARKETPLACE_NAME) {
    errors.push(`local marketplace name must be ${TOOLKIT_MARKETPLACE_NAME}: ${marketplace.name || '<missing>'}`);
  }
  const plugins = Array.isArray(marketplace.plugins) ? marketplace.plugins : [];
  const plugin = plugins.find((entry) => entry && entry.name === TOOLKIT_PLUGIN_NAME);
  if (!plugin) {
    errors.push(`local marketplace must expose ${TOOLKIT_PLUGIN_NAME}`);
    return errors;
  }
  if (plugin.source !== './') {
    errors.push(`${TOOLKIT_PLUGIN_NAME} marketplace source must be local path "./": ${JSON.stringify(plugin.source)}`);
  }
  return errors;
}

function validateRepoPluginSource(repoRoot, expectedVersion = '') {
  const errors = [];
  const manifestPath = pluginManifestPath(repoRoot);
  const hooksPath = path.join(repoRoot, '.claude-plugin', 'hooks', 'hooks.json');
  const localMarketplacePath = marketplacePath(repoRoot);

  if (!fs.existsSync(manifestPath)) {
    errors.push(`Missing Claude Code plugin manifest: ${slash(path.relative(repoRoot, manifestPath))}`);
  } else {
    const manifest = readJson(manifestPath);
    if (manifest.name !== TOOLKIT_PLUGIN_NAME) {
      errors.push(`Claude Code plugin manifest name must be ${TOOLKIT_PLUGIN_NAME}: ${manifest.name || '<missing>'}`);
    }
    if (!manifest.version || typeof manifest.version !== 'string') {
      errors.push('Claude Code plugin manifest must declare a string version');
    }
    if (expectedVersion && manifest.version !== expectedVersion) {
      errors.push(`Claude Code plugin manifest expected version ${expectedVersion}: ${manifest.version || '<missing>'}`);
    }
    if (manifest.hooks !== './.claude-plugin/hooks/hooks.json') {
      errors.push(`Claude Code plugin manifest must reference .claude-plugin hooks: ${manifest.hooks || '<missing>'}`);
    }
  }

  if (!fs.existsSync(hooksPath)) {
    errors.push(`Missing Claude Code plugin hooks: ${slash(path.relative(repoRoot, hooksPath))}`);
  } else {
    const hookErrors = verifySessionStartHook(hooksPath);
    errors.push(...hookErrors.map((error) => `${slash(path.relative(repoRoot, hooksPath))}: ${error}`));
  }

  for (const relPath of ['repo/scripts/repo-ignore-hygiene.cjs', 'repo/scripts/repo-local-backup.cjs']) {
    if (!fs.existsSync(path.join(repoRoot, ...relPath.split('/')))) errors.push(`Missing repo-local safety package file: ${relPath}`);
  }
  for (const relPath of ['repo/scripts/toolkit-agent-control.cjs', 'repo/scripts/toolkit-claude-agent-hook.cjs', 'repo/scripts/toolkit-local-bridge.cjs']) {
    if (!fs.existsSync(path.join(repoRoot, ...relPath.split('/')))) errors.push(`Missing Claude agent-control package file: ${relPath}`);
  }

  if (!fs.existsSync(localMarketplacePath)) {
    errors.push(`Missing local Claude Code marketplace wrapper: ${MARKETPLACE_REL_PATH}`);
  } else {
    const marketplace = readJson(localMarketplacePath);
    errors.push(...validateMarketplaceWrapper(marketplace));
  }

  return errors;
}
// The folder Claude Code runs the plugin from. For a local (directory) marketplace, Claude Code
// 2.1.306 and later lists it as `readFromFolder` and runs the hooks from there, not from the cache
// copy at `installPath`; older lists name only `installPath`.
function pluginRunFolder(installed) {
  const folder = installed?.readFromFolder || installed?.installPath;
  return folder ? path.resolve(String(folder)) : '';
}

// The version Claude Code runs. Run in place from `readFromFolder`, that folder's version
// (`folderVersion`) takes effect in the next session without `claude plugin update` (measured on
// Claude Code 2.1.310 and 2.1.329).
function runningVersion(installed) {
  return String((installed?.readFromFolder ? installed.folderVersion : installed?.version) || '');
}

// The version Claude Code's install record holds (the registration): the listed `version`. Run in
// place, the record keeps the version, commit and cache copy of its install while the folder moves on;
// `claude plugin update` rewrites it to the folder version, writes a new cache copy and marks the old
// one `.orphaned_at` for Claude Code's own cleanup, and is a no-op when current (Claude Code 2.1.329,
// isolated zero-spend probe, 11 Dec 2026). No published schema covers `plugin list --json` or
// installed_plugins.json; these shapes are measured only.
function registeredVersion(installed) {
  return String(installed?.version || '');
}

function validateInstalledEnforcement(installed, repoRoot, expectedVersion) {
  const errors = [];
  const installPath = pluginRunFolder(installed);
  if (!installPath) return ['installed plugin state does not expose the folder Claude Code runs it from'];
  const pairs = [
    ["repo/scripts/toolkit-stack-selection.cjs",false],
    ["repo/scripts/toolkit-repository-identity.cjs",false],
    ["repo/scripts/toolkit-user-state.cjs",false],
    ["repo/scripts/toolkit-governance-proposal.cjs",false],
    ["repo/contracts/controller-kernel/controller-decision-v2.schema.json",true],
    ["repo/contracts/controller-kernel/gate-contract-ir-v3.schema.json",true],
    ["repo/contracts/controller-kernel/codex-host-adapter-v2.schema.json",true],
    ['.claude-plugin/plugin.json', true],
    ['.claude-plugin/hooks/hooks.json', true],
    ['repo/scripts/toolkit-agent-control.cjs', false],
    ['repo/scripts/claude-process-launch.cjs', false],
    ['repo/scripts/toolkit-claude-agent-hook.cjs', false],
    ['repo/scripts/toolkit-claude-task-session.cjs', false],
    ['repo/scripts/toolkit-v3-native-helper-adapter-codex.cjs', false],
    ['repo/scripts/toolkit-gate-contract-compiler.cjs', false],
    ['repo/contracts/controller-kernel/stack-registry-v3.json', true],
    ['repo/contracts/controller-kernel/stack-registry-v3.schema.json', true],
    ['repo/contracts/controller-kernel/qualification-overrides-v1.json', true],
    ['repo/scripts/toolkit-local-bridge.cjs', false],
    ['repo/scripts/toolkit-claude-attribution-hook.cjs', false],
    ['repo/scripts/toolkit-claude-env-edit-hook.cjs', false],
    ['repo/scripts/toolkit-claude-time-limit.cjs', false],
    ['repo/scripts/toolkit-attribution-guard.cjs', false],
    ['repo/scripts/toolkit-push-reader.cjs', false],
    ['repo/scripts/toolkit-push-destinations.cjs', false],
    ['repo/scripts/toolkit-push-check.cjs', false],
    ['skills/secure-ci-cd/scripts/secret-patterns.cjs', false],
    ['skills/secure-ci-cd/scripts/plain-text-check.cjs', false],
    ['repo/scripts/toolkit-github-footer-hook.cjs', false],
    ['repo/scripts/toolkit-github-footer-guard.cjs', false],
    ['repo/scripts/repo-ignore-hygiene.cjs', false],
    ['repo/scripts/repo-local-backup.cjs', false],
    ["repo/scripts/toolkit-antigravity-project-skills.cjs",false],
    ["repo/scripts/toolkit-staging-generations.cjs",false],
    ["repo/scripts/toolkit-secret-words.cjs",false],
    ["repo/scripts/toolkit-run-to-end.cjs",false],
    ["repo/scripts/toolkit-git-words.cjs",false],
    ["repo/scripts/setup-codex-toolkit-plugin.cjs",false],
    ["repo/scripts/setup-toolkit-core.cjs",false],
    ["repo/scripts/agent-host-markers.cjs",false],
    ["repo/scripts/setup-core-claude.cjs",false],
    ["repo/scripts/setup-core-codex.cjs",false],
    ["repo/scripts/setup-toolkit.cjs",false],
    ["repo/scripts/codex-delegation-backup.cjs",false],
    ["repo/scripts/codex-config-load-check.cjs",false],
    ["repo/scripts/codex-previous-folder.cjs",false],
    ["repo/scripts/codex-setup-journal.cjs",false],
    ["repo/scripts/codex-setup-refusals.cjs",false],
    ["repo/scripts/codex-toml-sections.cjs",false],
    ["repo/scripts/toolkit-codex-install-state.cjs",false],
    ["repo/scripts/codex-app-server.cjs",false],
    ["repo/scripts/host-json-config-write.cjs",false],
    ["repo/scripts/codex-delegation-common.cjs",false],
    ["repo/scripts/codex-delegation-config.cjs",false],
    ["repo/scripts/codex-delegation-layout.cjs",false],
    ["repo/scripts/codex-delegation-state.cjs",false],
    ["repo/scripts/toolkit-codex-helper-hook.cjs",false],
    ["repo/scripts/toolkit-codex-session-start.cjs",false],
    ["repo/scripts/toolkit-codex-session-start.ps1",false],
    ["repo/contracts/toolkit-local-bridge/claude-plugin/hooks/hooks.json",true],
    ["repo/contracts/toolkit-local-bridge/claude-plugin/marketplace.json",true],
    ["repo/contracts/toolkit-local-bridge/claude-plugin/plugin.json",true],
    ["repo/contracts/toolkit-local-bridge/codex-plugin/assets/composer-icon.png",false],
    ["repo/contracts/toolkit-local-bridge/codex-plugin/assets/logo.png",false],
    ["repo/contracts/toolkit-local-bridge/codex-plugin/hooks/hooks.json",true],
    ["repo/contracts/toolkit-local-bridge/codex-plugin/plugin.json",true],
    ["repo/contracts/toolkit-local-bridge/version.json",true],
    ["repo/scripts/toolkit-version.cjs",false],
    ["repo/scripts/toolkit-global-rules.cjs",false],
    ["repo/scripts/toolkit-managed-block.cjs",false],
    ["repo/contracts/agent-rules/global-rules.md",false],
    ["repo/contracts/agent-rules/n8n-safety-router-adapter.md",false],
    ["repo/CONTROLLER.md",false],
    ["repo/controller/principles.md",false],
    ["repo/controller/roles-and-routes.md",false],
    ["repo/controller/gates.md",false],
    ["repo/controller/evidence-and-finish.md",false],
    ["repo/scripts/toolkit-programme-checkpoint-hook.cjs",false],
    ["repo/scripts/toolkit-owed-check-hook.cjs",false],
    ["skills/github-program-reconciler/scripts/programme-checkpoint.cjs",false],
    ["skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs",false],
  ];
  for (const [relPath, json] of pairs) {
    const source = path.join(repoRoot, ...relPath.split('/'));
    const installedFile = path.join(installPath, ...relPath.split('/'));
    if (!fs.existsSync(installedFile)) {
      errors.push(`installed plugin cache is missing ${relPath}`);
      continue;
    }
    if (!fs.lstatSync(installedFile).isFile()) {
      errors.push(`installed plugin cache entry is not a regular file: ${relPath}`);
      continue;
    }
    const sourceBytes = fs.readFileSync(source);
    const installedBytes = fs.readFileSync(installedFile);
    if (!sourceBytes.equals(installedBytes)) errors.push(`installed plugin cache is stale for ${relPath}`);
    if (json && relPath === '.claude-plugin/plugin.json') {
      try {
        const manifest = JSON.parse(installedBytes.toString('utf8'));
        if (manifest.name !== TOOLKIT_PLUGIN_NAME || manifest.version !== expectedVersion) errors.push('installed plugin identity or version is not current');
      } catch { errors.push('installed plugin manifest is invalid'); }
    }
    if (json && relPath === '.claude-plugin/hooks/hooks.json') {
      try {
        const hooks = JSON.parse(installedBytes.toString('utf8'));
        const groups = hooks?.hooks?.PreToolUse;
        const exact = Array.isArray(groups) && groups.some((group) => group?.matcher === 'Agent|Task'
          && Array.isArray(group.hooks) && group.hooks.some((hook) => hook?.type === 'command'
            && hook.command === 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-agent-hook.cjs"'));
        if (!exact) errors.push('installed plugin cache lacks the exact Agent|Task PreToolUse Toolkit hook');
      } catch { errors.push('installed plugin hooks are invalid'); }
    }
  }
  return errors;
}

// `cache_identity` names the folder Claude Code runs the plugin from (see pluginRunFolder).
function installedActivationProof(installed, expectedVersion) {
  const cachePath = pluginRunFolder(installed);
  const hookPath = path.join(cachePath, '.claude-plugin', 'hooks', 'hooks.json');
  const controllerPath = path.join(cachePath, 'repo', 'scripts', 'toolkit-agent-control.cjs');
  const processLaunchPath = path.join(cachePath, 'repo', 'scripts', 'claude-process-launch.cjs');
  const agentHookPath = path.join(cachePath, 'repo', 'scripts', 'toolkit-claude-agent-hook.cjs');
  for (const filePath of [hookPath, controllerPath, processLaunchPath, agentHookPath]) {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Installed Claude enforcement path is not a regular file.');
  }
  return {
    schema: 3,
    source: 'claude-plugin-list',
    plugin_version: expectedVersion,
    cache_identity: crypto.createHash('sha256').update(cachePath).digest('hex'),
    hook_sha256: crypto.createHash('sha256').update(fs.readFileSync(hookPath)).digest('hex'),
    controller_sha256: crypto.createHash('sha256').update(fs.readFileSync(controllerPath)).digest('hex'),
    process_launch_sha256: crypto.createHash('sha256').update(fs.readFileSync(processLaunchPath)).digest('hex'),
    agent_hook_sha256: crypto.createHash('sha256').update(fs.readFileSync(agentHookPath)).digest('hex'),
  };
}

function sameActivationProof(left, right) {
  return ['schema', 'source', 'plugin_version', 'cache_identity', 'hook_sha256', 'controller_sha256', 'process_launch_sha256', 'agent_hook_sha256']
    .every((key) => left?.[key] === right?.[key]);
}

function verifyCurrentInstalledEnforcement(expectedProof, options = {}) {
  try {
    const requestedCommand = processLaunch.resolveClaudeCommandInput({
      explicit: options.claudeCommand,
      persisted: options.persistedCommand,
      env: Object.prototype.hasOwnProperty.call(options, 'env') ? options.env : process.env,
    });
    const command = processLaunch.assertExecutableAvailable(requestedCommand, options);
    const versionResult = spawnClaude(command, ['--version'], { encoding: 'utf8', timeout: probeTimeoutMs(), env: options.env });
    if (versionResult.status !== 0) throw new Error(commandOutput(versionResult) || 'Claude CLI version probe failed.');
    const matches = findPluginEntries(runClaudeJson(command, ['plugin', 'list', '--json'], { env: options.env }));
    const matching = matches.filter((entry) => {
      const folder = pluginRunFolder(entry);
      if (!folder) return false;
      const identity = crypto.createHash('sha256').update(folder).digest('hex');
      return identity === expectedProof?.cache_identity;
    });
    if (matching.length !== 1) throw new Error('The folder Claude Code runs the Toolkit plugin from is missing or ambiguous.');
    const installed = matching[0];
    if (installed.enabled !== true) throw new Error('Current Claude plugin enabled state is not verified.');
    const activation = hookActivation(installed, { env: options.env });
    if (!activation.hook_active) throw new Error(activation.reasons.join(' '));
    if (runningVersion(installed) !== expectedProof?.plugin_version) throw new Error('Current Claude plugin version does not match the activation proof.');
    const cachePath = pluginRunFolder(installed);
    const cacheStat = fs.lstatSync(cachePath);
    if (!cacheStat.isDirectory() || cacheStat.isSymbolicLink()) throw new Error('Current Claude plugin cache is not a regular directory.');
    const hookErrors = verifySessionStartHook(path.join(cachePath, '.claude-plugin', 'hooks', 'hooks.json'));
    if (hookErrors.length) throw new Error(hookErrors.join('; '));
    const currentProof = installedActivationProof(installed, runningVersion(installed));
    if (!sameActivationProof(currentProof, expectedProof)) throw new Error('Current Claude enforcement identity does not match the activation proof.');
    return { verified: true, activation_proof: currentProof };
  } catch (error) {
    return { verified: false, reason: error.message };
  }
}

// Settings that stop Claude Code from running this plugin's hooks. Claude Code has no per-plugin
// hook trust step: installing a plugin enables it, and an enabled plugin's hooks run unless
// `disableAllHooks` is set (user or managed settings) or managed settings set
// `allowManagedHooksOnly`. A project's own settings can also set `disableAllHooks`; that applies
// to one repository and is not checked here. Returns one plain reason per blocker.
function hookBlockers({ env = process.env, platform = process.platform, managedDirectory = managedSettingsDirectory(platform) } = {}) {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const userSettings = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
  const managedFiles = [path.join(managedDirectory, 'managed-settings.json')];
  try {
    const dropIns = path.join(managedDirectory, 'managed-settings.d');
    for (const name of fs.readdirSync(dropIns).sort()) if (name.endsWith('.json')) managedFiles.push(path.join(dropIns, name));
  } catch { /* no drop-in folder */ }
  const reasons = [];
  const read = (file) => {
    try { return readJson(file); }
    catch (error) {
      if (error.code !== 'ENOENT') reasons.push(`${slash(file)} could not be read, so Toolkit cannot tell whether it turns hooks off.`);
      return null;
    }
  };
  if (read(userSettings)?.disableAllHooks === true) reasons.push(`Your Claude Code user settings set disableAllHooks, so Claude Code runs no hooks, including Toolkit's.`);
  for (const file of managedFiles) {
    const settings = read(file);
    if (settings?.disableAllHooks === true) reasons.push(`The managed settings in ${slash(file)} set disableAllHooks, so Claude Code runs no hooks, including Toolkit's.`);
    if (settings?.allowManagedHooksOnly === true) reasons.push(`The managed settings in ${slash(file)} set allowManagedHooksOnly, so Claude Code may skip Toolkit's hooks.`);
  }
  return reasons;
}

// Runs the agent hook from the folder Claude Code runs the plugin from, with a launch that every
// Toolkit topology except broader-native refuses: a subagent starting another in a normal folder,
// under an empty control root (which reads as root-only). A deny proves those exact bytes load and
// decide; it does not prove Claude Code loaded them, which the next session start shows.
function agentHookSelfTest(runFolder, { env = process.env } = {}) {
  const hook = path.join(runFolder, 'repo', 'scripts', 'toolkit-claude-agent-hook.cjs');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-hook-check-'));
  try {
    const childEnv = { ...env, AI_AGENT_TOOLKIT_CONTROL_ROOT: path.join(scratch, 'control') };
    // No inherited launcher marker or task profile picks another path; the one gate marker below is set on purpose.
    for (const name of Object.keys(childEnv)) if (/^TOOLKIT_(GATE|NATIVE|CLAUDE|HOOK)_/.test(name)) delete childEnv[name];
    // A Toolkit gate run (the marker) sending a launch the hook cannot read: a working hook refuses it in any
    // folder, governed or not. (Toolkit no longer refuses a subagent's own launch outside gate runs, so that
    // is no longer a probe that must be refused.)
    childEnv.TOOLKIT_GATE_ROLE = 'G1';
    const input = { hook_event_name: 'PreToolUse', cwd: scratch, tool_input: { description: 'activation check', prompt: 'activation check' } };
    const result = runToEnd(process.execPath, [hook], { cwd: scratch, input: JSON.stringify(input), env: childEnv, timeout: probeTimeoutMs() });
    let decision = '';
    try { decision = JSON.parse(result.stdout || '{}')?.hookSpecificOutput?.permissionDecision || ''; } catch { /* reported below */ }
    return result.status === 0 && decision === 'deny'
      ? { ok: true }
      : { ok: false, reason: result.wordsMissing && !decision
        ? `The answer of the Toolkit agent hook in ${slash(runFolder)} to a test launch could not be read, so setup cannot show it works. ${result.wordsMissing}`
        : `The Toolkit agent hook in ${slash(runFolder)} did not refuse a test launch, so setup cannot show it works.` };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// What setup can prove about the hooks of an enabled, current install, from the folder Claude Code
// runs: no setting turns hooks off, and the agent hook there refuses a test launch.
function hookActivation(installed, options = {}) {
  const runFolder = pluginRunFolder(installed);
  const reasons = hookBlockers(options);
  const runnable = installed?.enabled === true && reasons.length === 0;
  const selfTest = runnable && runFolder ? agentHookSelfTest(runFolder, options) : { ok: false };
  if (runnable && !selfTest.ok && selfTest.reason) reasons.push(selfTest.reason);
  return { hooks_allowed: runnable, hook_active: runnable && selfTest.ok, run_folder: runFolder, reasons };
}

function commandOutput(result) {
  return `${result?.stdout || ''}${result?.stderr || ''}${result?.error ? result.error.message : ''}`.trim() + leftRunningNote(result?.leftRunning);
}

// `leftRunning`: why setup could not make sure that a cut-off command and the programs traced to it have ended, ''
// when they have (toolkit-windows-program-tree.cjs says what cannot be traced).
function leftRunningNote(leftRunning) {
  return leftRunning ? `; the program behind the Windows command wrapper may still be running (${leftRunning})` : '';
}

function claudeSpawnParts(command, args, options = {}) {
  return processLaunch.claudeSpawnParts(command, args, options);
}

// The most setup spends ending what a hung read left behind; it changes nothing, so the run goes on either way.
const READ_END_LIMIT_MS = 10000;

// `changes`: the command changes the plugin, so it must have ended before the next one.
function spawnClaude(command, args, { changes = false, ...options } = {}) {
  const parts = claudeSpawnParts(command, args, options);
  const startedMs = Date.now();
  // The executable is validated and argv remains separate; shell interpretation is never enabled.
  // codeql[js/shell-command-injection-from-environment]
  const result = spawnSync(parts.command, parts.args, {
    ...options,
    windowsVerbatimArguments: parts.windowsVerbatimArguments,
    windowsHide: true
  });
  // At its time limit Node.js ends the program it started: for a .cmd file that is only the wrapper (cmd.exe).
  if (parts.wrapped && result.pid && (result.error || (changes && result.status !== 0))) {
    result.leftRunning = endWrappedProgram({ pid: result.pid, startedMs, endedMs: Date.now() }, changes ? {} : { limitMs: READ_END_LIMIT_MS });
  }
  return result;
}

function positiveIntEnv(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function commandTimeoutMs() {
  return positiveIntEnv('CLAUDE_TOOLKIT_CLAUDE_CLI_TIMEOUT_MS', 120000);
}

const MUTATION_DEADLINE_DEFAULT_MS = 120000;
const MUTATION_POLL_DEFAULT_MS = 500;
// Reject unreasonably large overrides (over one hour) so a typo cannot make
// setup wait effectively forever; reject sub-25ms polling so a typo cannot
// turn the verification loop into a busy loop.
const MUTATION_DEADLINE_MAX_MS = 60 * 60 * 1000;
const MUTATION_POLL_MIN_MS = 25;

// Strict decimal-integer override parsing: only a trimmed string of decimal
// digits within [min, max] is accepted. Partial-number forms that parseInt
// would silently truncate ('100junk', '100.5', '1e3'), signs, empty or
// whitespace-only input, zero/negative values (below min), and values above
// the documented maximum all fall back to the default.
function boundedIntEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === null) return fallback;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

// One mutation helper owns both `plugin update` and `plugin install`, so the
// controls use the general MUTATION name rather than per-command names.
function mutationDeadlineMs() {
  return boundedIntEnv('CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS', MUTATION_DEADLINE_DEFAULT_MS, 1, MUTATION_DEADLINE_MAX_MS);
}

function mutationPollMs() {
  return boundedIntEnv('CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS', MUTATION_POLL_DEFAULT_MS, MUTATION_POLL_MIN_MS, MUTATION_DEADLINE_MAX_MS);
}

const PROBE_TIMEOUT_DEFAULT_MS = 10000;
const PROBE_TIMEOUT_MAX_MS = 60000;

function probeTimeoutMs() {
  return boundedIntEnv('CLAUDE_TOOLKIT_CLAUDE_CLI_PROBE_TIMEOUT_MS', PROBE_TIMEOUT_DEFAULT_MS, 1, PROBE_TIMEOUT_MAX_MS);
}

// The canonical resolver selects exactly one effective command by precedence,
// so a current override cannot silently fall through to a different CLI.
function resolutionBudgetMs(explicitCommand = '') {
  return commandCandidates(explicitCommand).length * probeTimeoutMs();
}

// Worst-case wall-clock budget for one `--verify` run: the full CLI
// resolution sequence, one plugin list, plus spawn/report grace. The setup
// orchestrator derives its outer timeout from this (passing the exact same
// explicit CLI argument and environment the child helper receives) so it
// cannot kill a verify that is still within this helper's own supported
// per-command budgets.
function verifyBudgetMs(explicitCommand = '') {
  return resolutionBudgetMs(explicitCommand) + commandTimeoutMs() + 15000;
}

// Worst-case wall-clock budget for one full `--write` run. Each mutation
// phase may take its verification deadline, one in-flight plugin list call
// that started just before the deadline expired, and the one read after the
// deadline that follows a read begun before the command ended. This is a
// ceiling for the orchestrator's outer timeout, not an expected duration.
function writeBudgetMs(explicitCommand = '') {
  const mutationPhase = mutationDeadlineMs() + 2 * commandTimeoutMs();
  return resolutionBudgetMs(explicitCommand) // full CLI candidate resolution
    + commandTimeoutMs() // initial plugin list
    + mutationPhase // in-place plugin update + state polling
    + commandTimeoutMs() // plugin uninstall fallback
    + commandTimeoutMs() // plugin marketplace add
    + mutationPhase // plugin install + state polling
    + 4 * (END_LIMIT_MS + READ_END_LIMIT_MS) // ending what those four commands, and four list reads, left behind a Windows wrapper
    + 15000; // spawn/cleanup/JSON-report grace
}

function commandCandidates(explicitCommand, options = {}) {
  return [processLaunch.resolveClaudeCommandInput({
    explicit: explicitCommand,
    persisted: options.persistedCommand,
    env: Object.prototype.hasOwnProperty.call(options, 'env') ? options.env : process.env,
  })];
}

function resolveClaudeCommand(explicitCommand, options = {}) {
  const failures = [];
  for (const candidate of commandCandidates(explicitCommand, options)) {
    try {
      const env = Object.prototype.hasOwnProperty.call(options, 'env') ? options.env : process.env;
      const command = processLaunch.assertExecutableAvailable(candidate, { env });
      const result = spawnClaude(command, ['--version'], { encoding: 'utf8', timeout: probeTimeoutMs(), env });
      if (result.status === 0) return { command, failures };
      failures.push(`${candidate}: ${commandOutput(result) || `exit ${result.status}`}`);
    } catch (error) {
      failures.push(`${candidate}: ${error.message}`);
    }
  }
  return { command: '', failures };
}

function runClaudeJson(command, args, options = {}) {
  const result = spawnClaude(command, args, { encoding: 'utf8', timeout: commandTimeoutMs(), ...options });
  if (result.status !== 0) {
    throw new Error(`claude ${args.join(' ')} failed: ${commandOutput(result)}`);
  }
  const output = (result.stdout || '').trim();
  try {
    return output ? JSON.parse(output) : {};
  } catch (error) {
    throw new Error(`claude ${args.join(' ')} returned invalid JSON: ${error.message}`);
  }
}

function runClaudeCommand(command, args, options = {}) {
  return spawnClaude(command, args, { encoding: 'utf8', timeout: commandTimeoutMs(), changes: true, ...options });
}

function spawnClaudeProcess(command, args) {
  const parts = claudeSpawnParts(command, args);
  // stdio is ignored on purpose: the mutation's completion signal is the
  // supported plugin-state verification below, never captured output, and an
  // inherited or piped handle must not be able to keep this parent waiting
  // on a child that has already finished its real work.
  // The executable is validated and argv remains separate; shell interpretation is never enabled.
  // codeql[js/shell-command-injection-from-environment]
  const child = spawn(parts.command, parts.args, {
    windowsVerbatimArguments: parts.windowsVerbatimArguments,
    stdio: 'ignore',
    windowsHide: true
  });
  return { child, wrapped: parts.wrapped };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// The latest read decides: a list read that failed after a good one is reported, never the older state.
function formatStateErrors(state, listError) {
  if (listError) return listError.message;
  const errors = [...(state?.errors || []), ...(state?.registrationError ? [state.registrationError] : [])];
  if (errors.length) return errors.join('; ');
  return 'no installed-state verification was available';
}

function mutationLingerWarning(args, leftRunning) {
  return `claude ${args.join(' ')} did not exit cleanly, but installed-state verification passed${leftRunningNote(leftRunning)}`;
}

// Launch a mutating `claude plugin ...` command asynchronously and treat the
// supported installed-state verification (`claude plugin list --json` fed
// through evaluateClaudeToolkitPluginState) as the completion signal instead
// of the process exit. Waiting on process exit can report failure even after
// the mutation has landed -- for example when the CLI lingers after finishing
// its real work -- while the plugin list state is the authoritative success
// signal. A non-zero exit or a timeout is never treated as success unless the
// final supported state verification passes.
class ClaudePluginMutationOperation {
  #command; #mutationArgs; #options; #expectedSourceCommit = '';
  #deadlineMs; #pollMs; #startedAt; #child; #wrapped = false; #leftRunning = ''; #childExit = null; #childError = null; #lastState = null; #lastListError = null;
  // The last state from a list read that started after the command exited: only it shows what the
  // command left. An earlier read may predate the command's effect, and a command still running at the
  // deadline leaves none (its state is unknown).
  #stateAfterExit = null;
  #lastReadAfterExit = false;

  constructor(command, mutationArgs, options = {}) {
    this.#command = command; this.#mutationArgs = mutationArgs; this.#options = options;
    this.#deadlineMs = options.deadlineMs || mutationDeadlineMs();
    this.#pollMs = options.pollMs || mutationPollMs();
  }

  get #label() { return `claude ${this.#mutationArgs.join(' ')}`; }
  get #verificationErrors() { return formatStateErrors(this.#lastState, this.#lastListError); }

  #failed(failure, childFailed, state = this.#lastState) {
    return { ok: false, state, stateAfterExit: this.#stateAfterExit, warning: '', childFailed, leftRunning: this.#leftRunning, failure: `${failure}${leftRunningNote(this.#leftRunning)}` };
  }

  // Ends a command that did not end well by itself. Behind a Windows wrapper another program does the work, which
  // ending the wrapper leaves running; it can also outlive a wrapper that has ended.
  #end() {
    const child = this.#child;
    if (this.#wrapped && child.pid) this.#leftRunning = endWrappedProgram({ pid: child.pid, startedMs: this.#startedAt, endedMs: this.#childExit?.at });
    if (child.exitCode !== null || child.signalCode !== null) return;
    try { child.kill(); } catch { /* already gone; the plugin list decides */ }
  }

  // Returns a failure result when the command cannot start, otherwise null.
  #start() {
    try {
      ({ child: this.#child, wrapped: this.#wrapped } = spawnClaudeProcess(this.#command, this.#mutationArgs));
      this.#child.on('exit', (code, signal) => { this.#childExit = { code, signal, at: Date.now() }; });
      this.#child.on('error', (error) => { this.#childError = error; });
      this.#child.unref();
      return null;
    } catch (error) {
      return this.#failed(`${this.#label} failed to start: ${error.message}`, true, null);
    }
  }

  // One verification pass; returns the verified result or null to keep polling.
  async #pollOnce() {
    const options = this.#options;
    const afterExit = Boolean(this.#childExit || this.#childError);
    this.#lastReadAfterExit = afterExit;
    try {
      const pluginList = runClaudeJson(this.#command, ['plugin', 'list', '--json']);
      this.#lastListError = null;
      this.#lastState = evaluateClaudeToolkitPluginState(pluginList, {
        repoRoot: options.repoRoot,
        expectedVersion: options.expectedVersion,
        repoCommit: this.#expectedSourceCommit
      });
      if (afterExit) this.#stateAfterExit = this.#lastState;
      if (!fullyCurrent(this.#lastState)) return null;
      // The synchronous state poll starves the event loop, so a child that
      // already exited may not have had its exit event processed yet. Wait
      // for that event, within the settle cap and the mutation deadline,
      // before deciding whether to report the child as lingering. Past the
      // deadline that wait is 0, so first take one turn of the event loop:
      // it reports an exit that came during the read.
      await new Promise((resolve) => setImmediate(resolve));
      if (!this.#childExit && !this.#childError) {
        const remainingMs = this.#deadlineMs - (Date.now() - this.#startedAt);
        await processLaunch.waitForChildExit(this.#child, Math.min(processLaunch.CHILD_EXIT_SETTLE_CAP_MS, remainingMs));
      }
      const lingered = !this.#childExit || this.#childExit.code !== 0;
      if (lingered) this.#end();
      return {
        ok: true,
        state: this.#lastState,
        warning: lingered ? mutationLingerWarning(this.#mutationArgs, this.#leftRunning) : '',
        childFailed: false,
        failure: ''
      };
    } catch (error) {
      // Transient plugin list failures are tolerated until the deadline; the
      // last one is preserved for the final failure report.
      this.#lastListError = error;
      return null;
    }
  }

  #childFailure() {
    if (this.#childError) {
      this.#end();
      return this.#failed(`${this.#label} failed: ${this.#childError.message}; installed-state verification failed: ${this.#verificationErrors}`, true);
    }
    if (this.#childExit && this.#childExit.code !== 0) {
      this.#end();
      return this.#failed(`${this.#label} exited with ${this.#childExit.code}${this.#childExit.signal ? ` signal ${this.#childExit.signal}` : ''}; installed-state verification failed: ${this.#verificationErrors}`, true);
    }
    return null;
  }

  async run() {
    const options = this.#options;
    this.#expectedSourceCommit = options.repoCommit || repoCommit(path.resolve(options.repoRoot || repoRootFromScript()));
    this.#startedAt = Date.now();
    const startFailure = this.#start();
    if (startFailure) return startFailure;
    let readAtLimit = false;
    for (;;) {
      const verified = await this.#pollOnce();
      if (verified) return verified;
      const childFailure = this.#childFailure();
      if (childFailure) return childFailure;
      const remainingMs = this.#deadlineMs - (Date.now() - this.#startedAt);
      if (remainingMs <= 0) {
        // A slow plugin list can outlast the deadline, and the command can land its change while that read
        // is under way. A read begun before the command ended may show the state from before the change, so
        // read once more, first letting an exit that happened during the synchronous read be seen.
        if (readAtLimit || this.#lastReadAfterExit) break;
        readAtLimit = true;
        await new Promise((resolve) => setImmediate(resolve));
        continue;
      }
      // Every wait is capped to the remaining deadline so an oversized poll
      // interval can never keep this helper asleep past its advertised
      // deadline; after the last partial wait the loop performs one
      // verification poll at the deadline before the limit decides above.
      await sleep(Math.min(this.#pollMs, remainingMs));
    }
    this.#end();
    return this.#failed(`${this.#label} did not produce a verified install within ${this.#deadlineMs}ms; installed-state verification failed: ${this.#verificationErrors}`, false);
  }
}
async function runClaudeMutationAndVerify(command, mutationArgs, options = {}) {
  return new ClaudePluginMutationOperation(command,mutationArgs,options).run();
}

// Claude plugin-list output is not a documented/versioned schema. Older
// releases exposed projectPath; current releases can omit it while retaining
// installPath. Match on stable identity fields, then bind a path-less entry to
// the managed source only through Claude's marketplace/install registries,
// exact source commit, and exact installed-cache bytes.
function findPluginEntries(node, matches = []) {
  if (!node || typeof node !== 'object') return matches;
  if (Array.isArray(node)) {
    for (const item of node) findPluginEntries(item, matches);
    return matches;
  }
  const id = node.id || '';
  const name = node.name || node.pluginName || '';
  const marketplace = node.marketplace || node.marketplaceName || node.source?.marketplace || '';
  const idMatches = id === pluginId();
  const nameMatches = name === TOOLKIT_PLUGIN_NAME && (!marketplace || marketplace === TOOLKIT_MARKETPLACE_NAME);
  if (idMatches || nameMatches) {
    matches.push(node);
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') findPluginEntries(value, matches);
  }
  return matches;
}

function evaluateClaudeToolkitPluginState(pluginList, options = {}) {
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript());
  const expectedVersion = options.expectedVersion || readExpectedToolkitVersion(repoRoot);
  const errors = [];
  const matches = findPluginEntries(pluginList);
  const installed = matches.find((entry) => entry.enabled !== false) || matches[0] || null;

  if (!installed) {
    errors.push(`${pluginId()} is not installed`);
    return { ok: false, installed: null, errors, refusesDowngrade: false, staleVersion: false, canUpdateInPlace: false };
  }
  const enabled = installed.enabled !== false;
  if (!enabled) {
    errors.push(`${pluginId()} is installed but not enabled`);
  }
  let refusesDowngrade = false;
  let staleVersion = false;
  const version = runningVersion(installed);
  if (installed.readFromFolder && !version) errors.push(`Claude Code does not list the version of the folder it runs ${pluginId()} from`);
  if (version && version !== expectedVersion) {
    if (compareSemver(version, expectedVersion) > 0) {
      refusesDowngrade = true;
      errors.push(`Refusing downgrade: installed ${pluginId()} version ${version} is newer than source version ${expectedVersion}. Update the managed source checkout or uninstall the newer plugin explicitly before retrying.`);
    } else {
      staleVersion = true;
      errors.push(`${pluginId()} expected version ${expectedVersion}: ${version}`);
    }
  }
  const listedSourcePath = installed.projectPath || installed.source?.path || installed.path || '';
  let sourcePath = listedSourcePath;
  let sourceIdentity = 'plugin-list';
  let sourceMatches = samePath(listedSourcePath, repoRoot);
  if (!listedSourcePath) {
    const registryEvidence = registrySourceEvidence(installed, repoRoot, expectedVersion, options);
    sourceMatches = registryEvidence.ok;
    sourcePath = registryEvidence.sourcePath || '';
    sourceIdentity = registryEvidence.sourceIdentity || 'unverified';
    if (!registryEvidence.ok) errors.push(registryEvidence.reason);
  }
  if (!sourceMatches) {
    if (listedSourcePath) errors.push(`${pluginId()} source identity does not match the managed Toolkit checkout`);
  }
  // Claude Code 2.1.306 also lists the folder it runs the plugin from and that folder's version.
  if (installed.readFromFolder && !samePath(installed.readFromFolder, repoRoot)) {
    errors.push(`Claude Code runs ${pluginId()} from a folder that is not the managed Toolkit checkout`);
  }
  if (enabled && sourceMatches) {
    errors.push(...validateInstalledEnforcement(installed, repoRoot, expectedVersion));
  }

  // Run in place, the copy Claude Code runs is the folder, so `ok` (current and enforced) never depends
  // on the record; a record at another version is a stale registration, reported and updated on its own.
  const registered = registeredVersion(installed);
  const registrationCurrent = !installed.readFromFolder || (Boolean(registered) && registered === version);
  const registrationStale = !registrationCurrent;
  const registrationNewer = registrationStale && Boolean(registered) && compareSemver(registered, version) > 0;
  let registrationError = '';
  if (registrationStale) {
    registrationError = `Claude Code runs Toolkit ${version || '(version unknown)'} from the managed checkout, but its registration still says ${registered || '(no version)'} (stale).`;
    if (registrationNewer) registrationError += ` Refusing downgrade: setup never rewrites a registration newer than the folder Claude Code runs.`;
  }

  // `claude plugin install` no-ops on an id that is already installed (it
  // just reports "already installed"), so it never refreshes a stale cache.
  // An in-place `claude plugin update` is only the right remediation when
  // version staleness is the *only* problem -- an install that is also
  // disabled or points at a different source path still needs the full
  // marketplace add + install path. Run in place, the folder is already at the
  // new version, so update is needed only to bring an older registration to it.
  const canUpdateInPlace = installed.readFromFolder
    ? registrationStale && !registrationNewer && enabled && sourceMatches && errors.length === 0
    : staleVersion && enabled && sourceMatches;

  return {
    ok: errors.length === 0, installed, errors, refusesDowngrade, staleVersion, canUpdateInPlace, sourcePath, sourceIdentity,
    registeredVersion: registered, registrationCurrent, registrationStale, registrationNewer, registrationError,
  };
}

// Verified for a mutation and for "nothing left to do": the copy Claude Code runs is current and
// enforced, and its registration is current too.
function fullyCurrent(state) {
  return Boolean(state?.ok && !state.registrationStale);
}

// The fix for a registration still stale at the end of this run. Once this run's `claude plugin update`
// left it unchanged, running the update again, directly or through refresh, cannot fix it.
function registrationAction(state, scope, updateLeftItStale) {
  if (state.registrationNewer) return `Update the managed Toolkit checkout to ${state.registeredVersion} or newer, or leave the newer registration as it is.`;
  if (updateLeftItStale) {
    return `This run's \`claude plugin update\` left the registration at ${state.registeredVersion || 'no version'}, so running it or \`refresh toolkit\` again will not fix it. `
      + `Reinstall the plugin by hand: \`claude plugin uninstall ${pluginId()} --scope ${scope} --keep-data\`, then \`claude plugin install ${pluginId()} --scope ${scope}\`, then start a new Claude Code session.`;
  }
  return `Run \`refresh toolkit\`; if it stays stale, run \`claude plugin update ${pluginId()} --scope ${scope}\`.`;
}

// The warning for a registration-only lag whose update did not verify, by what the update left.
function unverifiedUpdateWarning(state, failure) {
  if (!state) return `claude plugin update ran, but no plugin list read succeeded after it finished: ${failure}`;
  if (state.ok) return `claude plugin update did not bring the registration current, so setup leaves the plugin installed as Claude Code runs it: ${failure}`;
  // Only a removed or turned-off plugin is known not to run; one still on may run, so say only what failed.
  const outcome = !state.installed ? 'removed the plugin, so Claude Code no longer runs it'
    : state.installed.enabled === false ? 'turned the plugin off, so Claude Code no longer runs it'
      : 'left the plugin turned on but failing setup\'s checks (the FAIL lines)';
  return `claude plugin update ${outcome}; this run does not reinstall it, and the next \`refresh toolkit\` reinstalls it: ${failure}`;
}

function claudeToolkitInstallCommands(repoRoot, scope = DEFAULT_SCOPE) {
  return [
    ['plugin', 'marketplace', 'add', repoRoot],
    ['plugin', 'install', pluginId(), '--scope', scope]
  ];
}

function nextSteps(scope) {
  return [
    '**Next Steps:**',
    '1. Start a new Claude Code session if the plugin install changed anything, and close sessions opened before it.',
    `2. Nothing to approve: Claude Code has no separate trust step for plugin hooks. The plugin (source: this repo, scope ${scope}) runs its hooks in new sessions.`,
    '',
    'Claude Code must not install or update Codex. Codex must not install or update Claude Code.'
  ];
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    repoRoot: repoRootFromScript(),
    claudeCommand: '',
    scope: DEFAULT_SCOPE,
    write: false,
    json: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index] || '';
    if (arg === '--repo-root') options.repoRoot = next();
    else if (arg.startsWith('--repo-root=')) options.repoRoot = arg.slice('--repo-root='.length);
    else if (arg === '--claude-cli') options.claudeCommand = next();
    else if (arg.startsWith('--claude-cli=')) options.claudeCommand = arg.slice('--claude-cli='.length);
    else if (arg === '--scope') options.scope = next();
    else if (arg.startsWith('--scope=')) options.scope = arg.slice('--scope='.length);
    else if (arg === '--write') options.write = true;
    else if (arg === '--verify') options.write = false;
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!VALID_SCOPES.includes(options.scope)) {
    throw new Error(`--scope must be one of ${VALID_SCOPES.join(', ')}: ${options.scope}`);
  }
  options.repoRoot = path.resolve(options.repoRoot);
  return options;
}

function usage() {
  return [
    'Usage: node repo/scripts/setup-claude-toolkit-plugin.cjs [--verify] [--write] [--scope user|project|local] [--json]',
    '',
    'Verifies or installs the Toolkit Claude Code native plugin through supported Claude Code plugin commands.',
    'The supported install path is:',
    `  claude plugin marketplace add <local-ai-agent-toolkit-repo>`,
    `  claude plugin install ${pluginId()} --scope ${DEFAULT_SCOPE}`,
    '',
    'The local repo must expose .claude-plugin/marketplace.json and .claude-plugin/plugin.json.',
    'This script is Claude Code-only; it never installs or updates Codex.'
  ].join('\n');
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    say.error(error.message);
    say.error(usage());
    return 2;
  }
  if (options.help) {
    say.log(usage());
    return 0;
  }

  const repoErrors = validateRepoPluginSource(options.repoRoot);
  if (repoErrors.length > 0) {
    for (const error of repoErrors) say.error(`FAIL: ${error}`);
    return 1;
  }
  let expectedVersion;
  try {
    expectedVersion = readExpectedToolkitVersion(options.repoRoot);
  } catch (error) {
    say.error(`FAIL: ${error.message}`);
    return 1;
  }

  const resolved = resolveClaudeCommand(options.claudeCommand);
  if (!resolved.command) {
    say.error('FAIL: local Claude Code plugin install is unsupported in this environment.');
    say.error('No usable Claude Code CLI was found; setup toolkit cannot complete native plugin activation.');
    for (const failure of resolved.failures) say.error(`  ${failure}`);
    return 2;
  }

  const warnings = [];
  let state;

  try {
    const pluginList = runClaudeJson(resolved.command, ['plugin', 'list', '--json']);
    state = evaluateClaudeToolkitPluginState(pluginList, { repoRoot: options.repoRoot, expectedVersion });
  } catch (error) {
    say.error(`FAIL: ${error.message}`);
    return 1;
  }

  // The registration this run found stale, reported once an update replaced it.
  const previousRegistration = state.registrationStale && state.canUpdateInPlace
    ? { version: state.registeredVersion, install_path: state.installed?.installPath ? path.resolve(String(state.installed.installPath)) : '' }
    : null;
  // Only the registration lags: the copy Claude Code runs is current and enforced. Its fix is
  // `plugin update` alone; an uninstall would stop a working plugin to fix a record.
  const registrationOnlyLag = state.ok && state.registrationStale;
  const runningBefore = state.ok ? { version: runningVersion(state.installed), folder: pluginRunFolder(state.installed) } : null;
  let mutated = false;
  let updateLeftItStale = false;
  if (options.write && !fullyCurrent(state) && !state.refusesDowngrade && (!state.ok || state.canUpdateInPlace)) {
    mutated = true;
    const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    // Plugin commands rewrite the settings and Claude Code's install records; each gets a backup and
    // an exact restore when it no longer reads as a JSON object (host config writes playbook, rule 2).
    const guardedFiles = [{ file: path.join(configDir, 'settings.json') }];
    if (options.scope !== 'user') guardedFiles.push({ file: path.join(process.cwd(), '.claude', options.scope === 'local' ? 'settings.local.json' : 'settings.json') });
    guardedFiles.push({ file: path.join(new ClaudePluginRegistry().pluginsDir, 'installed_plugins.json'), label: 'Claude Code plugin registry' });
    const backupDir = path.join(os.homedir(), '.ai-agent-toolkit', 'backups', 'claude-settings');
    // A plugin command that may still be running could act on the plugin during the next one.
    const stopBehind = (verb) => {
      for (const warning of warnings) say.error(`WARN: ${warning}`);
      say.error(`FAIL: Setup could not make sure that \`claude plugin ${verb}\` has ended, so it did not start the next plugin command beside it. Wait for that command to end, or restart the computer, then run \`refresh toolkit\` again.`);
      return 1;
    };
    const mutation = async () => {

      if (state.canUpdateInPlace) {
        // Verification-driven update: success means the supported plugin list
        // state became current, not that the update process exited. A verified
        // update with a lingering process succeeds with a warning and must not
        // trigger an unnecessary uninstall + reinstall.
        const updateOutcome = await runClaudeMutationAndVerify(
          resolved.command,
          ['plugin', 'update', pluginId(), '--scope', options.scope],
          { repoRoot: options.repoRoot, expectedVersion }
        );
        if (updateOutcome.ok) {
          state = updateOutcome.state;
          if (updateOutcome.warning) warnings.push(updateOutcome.warning);
        } else if (registrationOnlyLag) {
          // No uninstall + reinstall for a registration-only lag: a reinstall that cannot complete would
          // leave a working plugin uninstalled. The state read after the update is reported: still stale is
          // action required (owner answer 2A); a running copy the update broke fails loudly below, and with
          // no read after the update the state is unknown, never the state from before it. Only a read that
          // started after the update exited counts: one taken while it ran may predate its effect.
          const after = updateOutcome.stateAfterExit;
          warnings.push(unverifiedUpdateWarning(after, updateOutcome.failure));
          if (!after) {
            for (const warning of warnings) say.error(`WARN: ${warning}`);
            say.error(`FAIL: No Claude Code plugin list read succeeded after \`claude plugin update\` finished, so whether ${pluginId()} is installed, turned on and current is unknown. Run \`refresh toolkit\` again to recheck.`);
            return 1;
          }
          state = after;
          updateLeftItStale = state.ok && state.registrationStale;
        } else if (updateOutcome.leftRunning) {
          warnings.push(updateOutcome.failure);
          return stopBehind('update');
        } else if (updateOutcome.childFailed) {
          warnings.push(`claude plugin update did not exit cleanly, falling back to uninstall + reinstall: ${updateOutcome.failure}`);
        } else {
          warnings.push(`claude plugin update did not produce a verified current install before its deadline, falling back to uninstall + reinstall: ${updateOutcome.failure}`);
        }
      }

      if (!registrationOnlyLag && !fullyCurrent(state) && !state.refusesDowngrade && !state.registrationNewer) {
        // A stale install can't be refreshed by `plugin install` alone (it
        // no-ops on an id that already exists), and this is also the recovery
        // path when `plugin update` itself failed above, so uninstall first.
        if (state.installed) {
          const uninstall = runClaudeCommand(resolved.command, [
            'plugin', 'uninstall', pluginId(), '--scope', options.scope, '--keep-data', '--yes'
          ]);
          if (uninstall.status !== 0) {
            warnings.push(`claude plugin uninstall did not exit cleanly: ${commandOutput(uninstall)}`);
          }
          if (uninstall.leftRunning) return stopBehind('uninstall');
        }
        const marketplaceAdd = runClaudeCommand(resolved.command, ['plugin', 'marketplace', 'add', options.repoRoot]);
        if (marketplaceAdd.status !== 0) {
          warnings.push(`claude plugin marketplace add did not exit cleanly: ${commandOutput(marketplaceAdd)}`);
        }
        if (marketplaceAdd.leftRunning) return stopBehind('marketplace add');
        const installOutcome = await runClaudeMutationAndVerify(
          resolved.command,
          ['plugin', 'install', pluginId(), '--scope', options.scope],
          { repoRoot: options.repoRoot, expectedVersion }
        );
        if (installOutcome.ok) {
          state = installOutcome.state;
          if (installOutcome.warning) warnings.push(installOutcome.warning);
        } else if (installOutcome.state?.ok && installOutcome.state.registrationStale) {
          // Installed, current and enforced, but the registration is still stale: reported below.
          state = installOutcome.state;
          warnings.push(installOutcome.failure);
        } else {
          for (const warning of warnings) say.error(`WARN: ${warning}`);
          say.error(`FAIL: ${installOutcome.failure}`);
          say.error(`Expected commands: claude plugin marketplace add <managed-toolkit-checkout> ; claude plugin install ${pluginId()} --scope ${options.scope}`);
          return 1;
        }
      }
    };
    const guarded = guardedFiles.reduceRight((effect, { file, label }) => () => new HostJsonConfigWrite(file, backupDir, label ? { label } : {}).runExternal(effect), mutation);
    const earlyResult = await guarded();
    if (earlyResult !== undefined) return earlyResult;
  }

  if (!state.ok) {
    for (const error of state.errors) say.error(`FAIL: ${error}`);
    for (const warning of warnings) say.error(`WARN: ${warning}`);
    say.error('Run with --write to install or update through the supported Claude Code local marketplace path.');
    say.error(`Expected commands: claude plugin marketplace add <managed-toolkit-checkout> ; claude plugin install ${pluginId()} --scope ${options.scope}`);
    return 1;
  }

  // Claude Code reports no trust or hook-active state for plugins, so the proof comes from the folder
  // it runs: `trusted` means no setting stops its hooks, `hook_active` that the agent hook there works.
  const activation = hookActivation(state.installed);
  const trusted = activation.hooks_allowed;
  const active = activation.hook_active;
  const cachePath = activation.run_folder;
  const activationProof = trusted && active ? installedActivationProof(state.installed, expectedVersion) : null;
  warnings.push(...activation.reasons);
  const summary = {
    ok: true,
    plugin_id: pluginId(),
    version: expectedVersion,
    enabled: true,
    scope: options.scope,
    current: true,
    installed_current: true,
    trusted,
    hook_active: active,
    strict_enforcement_verified: Boolean(activationProof),
    enforcement_verified: Boolean(activationProof),
    activation_proof: activationProof,
    source_path: state.sourcePath || '',
    source_identity: state.sourceIdentity || 'unverified',
    cache_path: cachePath,
    registered_version: state.registeredVersion,
    registration_current: !state.registrationStale,
    // The fix for a stale registration, as setup's install check names it; empty when current.
    registration_action: state.registrationStale ? registrationAction(state, options.scope, updateLeftItStale) : '',
    // Whether this run changed the copy Claude Code runs (installed, turned on, or another folder or
    // version), so open sessions need a new one; a registration-only update changes nothing they run.
    running_copy_changed: mutated && !(runningBefore && runningBefore.version === runningVersion(state.installed)
      && samePath(runningBefore.folder, pluginRunFolder(state.installed))),
    installed_entry: state.installed,
    install_path: claudeToolkitInstallCommands(options.repoRoot, options.scope),
    next_steps: nextSteps(options.scope),
    warnings
  };
  // Claude Code marks the copy it replaced `.orphaned_at`; its own cleanup removes it, and Toolkit never
  // deletes inside Claude Code's plugin cache.
  if (previousRegistration && !state.registrationStale) {
    summary.previous_registration = { ...previousRegistration,
      orphaned: Boolean(previousRegistration.install_path) && fs.existsSync(path.join(previousRegistration.install_path, '.orphaned_at')) };
  }
  for (const warning of warnings) say.error(`WARN: ${warning}`);
  if (state.registrationStale) {
    say.error(`STALE: ${state.registrationError}`);
    say.error(summary.registration_action);
  }
  if (options.json) say.json(summary);
  else {
    say.log(`OK: ${pluginId()} is installed and enabled, version ${expectedVersion}, scope ${options.scope}; its registration is ${state.registeredVersion || 'unknown'}${state.registrationStale ? ' (stale)' : ''}.`);
    say.log('');
    say.log(nextSteps(options.scope).join('\n'));
  }
  return state.registrationStale ? REGISTRATION_STALE_EXIT : 0;
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  }, (error) => {
    say.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  TOOLKIT_PLUGIN_NAME,
  TOOLKIT_MARKETPLACE_NAME,
  MARKETPLACE_REL_PATH,
  REGISTRATION_STALE_EXIT,
  claudeSpawnParts,
  commandCandidates,
  evaluateClaudeToolkitPluginState,
  hookActivation,
  hookBlockers,
  mutationDeadlineMs,
  mutationPollMs,
  installedActivationProof,
  probeTimeoutMs,
  readExpectedToolkitVersion,
  resolutionBudgetMs,
  runClaudeMutationAndVerify,
  validateMarketplaceWrapper,
  validateRepoPluginSource,
  verifyBudgetMs,
  verifyCurrentInstalledEnforcement,
  verifySessionStartHook,
  writeBudgetMs,
  pluginId,
  pluginRunFolder
};
