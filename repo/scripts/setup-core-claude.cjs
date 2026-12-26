'use strict';

// Claude Code lane of setup: topology and agent profile, user settings and subagent depth, the
// native plugin setup run and metadata check, and the closing install check.
// setup-toolkit-core.cjs composes it and passes in the core helpers it uses, so this file
// never requires the core back.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const delegation = require('./codex-delegation-config.cjs');
const agentControl = require('./toolkit-agent-control.cjs');
const processLaunch = require('./claude-process-launch.cjs');
const { ClaudeSubagentDepthSetting } = require('./toolkit-claude-subagent-depth.cjs');
const { ClaudeUserSettings, SETTINGS: CLAUDE_SETTINGS, STATES: CLAUDE_SETTINGS_STATES } = require('./toolkit-claude-user-settings.cjs');
const { RetiredHelperPresets } = require('./toolkit-helper-preset-retirement.cjs');
const { ToolkitInstallHealthCheck } = require('./toolkit-install-health.cjs');
const { claudeAccountPluginFolders } = require('./toolkit-claude-account-copy.cjs');
const { ToolkitEnv } = require('./toolkit-env.cjs');
const { strongDefaultRow, STRONG_DEFAULT_STATES } = require('./toolkit-question-bank.cjs');
const { REGISTRATION_STALE_EXIT } = require('./toolkit-claude-plugin-registry.cjs');

// The setup-choice key of one managed Claude Code setting row, for example claudeSettingAgentsMd.
const claudeSettingKey = (id) => `claudeSetting${id.replace(/(^|-)([a-z])/g, (match, dash, letter) => letter.toUpperCase())}`;
const CLAUDE_SETTING_KEYS = Object.freeze(CLAUDE_SETTINGS.map((spec) => claudeSettingKey(spec.id)));

function defineClaudeSetup({ CLAUDE_HOOK_TRUST_ACTION, SUBAGENT_DEPTH_FOR_TOPOLOGY, claudeSetupBudgets, expectedToolkitVersion, nodeScriptArgs, parseJsonFromOutput, readJsonFile, resolvedQuestion, runCommand, runNativePluginJsonPhase, scriptRootForReadOnlyProbe, setupGlobalRules, unknown, wizardChoice }) {
  function inspectClaudeNativePluginStatePreApproval(args) {
    const probeRoot = scriptRootForReadOnlyProbe(args);
    try {
      const manifest = readJsonFile(path.join(probeRoot, '.claude-plugin', 'plugin.json'));
      return {
        status: 'verification-deferred', current: false, enforcement_verified: false, strict_enforcement_verified: false,
        manifest_version: manifest.version || 'unknown', expected_version: manifest.version || 'unknown',
        detail: 'Source metadata inspected without launching Claude; installed/current/trust/hook/activation state is deferred until approval.',
      };
    } catch (error) {
      return { status: 'invalid-source-metadata', current: false, enforcement_verified: false, strict_enforcement_verified: false, detail: error.message };
    }
  }

  // `keep` preserves only a supported current profile. A stale, unverifiable or retired
  // (Toolkit direct) profile reads as unsupported, so keep resolves it to root-only.
  function resolveClaudeTopology(args, current) {
    const profile = current.agentProfile || agentControl.readProfile('claude-code');
    const choice = args.setupChoices.claudeTopology || 'keep';
    // Every answer retires Toolkit's own depth value (SUBAGENT_DEPTH_FOR_TOPOLOGY); a value the owner set stays.
    if (!args.claudeSubagentDepthChoice) args.claudeSubagentDepthChoice = SUBAGENT_DEPTH_FOR_TOPOLOGY[choice] || 'keep';
    const kept = profile.supported === true
      && [agentControl.TOPOLOGIES.ROOT_ONLY, agentControl.TOPOLOGIES.BROADER_NATIVE].includes(profile.topology);
    const topology = choice === 'keep'
      ? (kept ? profile.topology : agentControl.TOPOLOGIES.ROOT_ONLY)
      : (choice === 'broader-native' ? agentControl.TOPOLOGIES.BROADER_NATIVE : agentControl.TOPOLOGIES.ROOT_ONLY);
    args.setupChoices.claudeTopology = topology;
    return topology;
  }

  const specOf = (entry) => CLAUDE_SETTINGS.find((spec) => spec.id === entry?.id);
  // A missing key is on for a setting whose Claude Code default is on, and off otherwise.
  const defaultWord = (entry) => (specOf(entry)?.defaultOn ? 'On' : 'Off');
  const offSource = (entry) => (entry.toolkit ? 'set by setup' : 'in your settings');

  // One setting's state: on (added by setup, or already in your settings), off, a different value, or missing.
  function claudeSettingOutcome(entry) {
    if (!entry) return 'The Claude Code user settings have not been read yet.';
    if (entry.state === CLAUDE_SETTINGS_STATES.UNREADABLE) return `${entry.detail || 'The Claude Code user settings file could not be read.'} Toolkit will not change it.`;
    if (entry.state === CLAUDE_SETTINGS_STATES.UNSUPPORTED) return `${entry.label}: ${entry.detail}.`;
    if (entry.state === CLAUDE_SETTINGS_STATES.TOOLKIT) return `${entry.label}: on (added by setup).`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER_OFF) return `${entry.label}: off (you turned it off; setup keeps it off).`;
    if (entry.blocked) return `${entry.label}: setup cannot change it because ${entry.detail}.`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OFF) return `${entry.label}: off (${offSource(entry)}).`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER && entry.matches === true) return `${entry.label}: on (already in your settings).`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER) {
      const spec = specOf(entry);
      return `${entry.label}: different value in your settings: ${settingValue(entry.value)}${spec ? ` (Turn on sets ${settingValue(spec.value)})` : ''}.`;
    }
    return `${entry.label}: ${defaultWord(entry).toLowerCase()} (Claude Code default).${entry.note ? ` ${entry.note}.` : ''}`;
  }

  // Every setting, one sentence each, for the closing summary.
  function claudeSettingsOutcome(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return claudeSettingOutcome(null);
    const unreadable = entries.find((entry) => entry.state === CLAUDE_SETTINGS_STATES.UNREADABLE);
    return unreadable ? claudeSettingOutcome(unreadable) : entries.map(claudeSettingOutcome).join(' ');
  }

  // One setting's state for the Current column; the row title names the setting.
  function claudeSettingShort(entry) {
    if (!entry) return 'Not read yet';
    if (entry.state === CLAUDE_SETTINGS_STATES.UNREADABLE) return 'Could not read';
    if (entry.state === CLAUDE_SETTINGS_STATES.UNSUPPORTED) return 'Not in this Claude Code version';
    if (entry.state === CLAUDE_SETTINGS_STATES.TOOLKIT) return 'On (added by setup)';
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER_OFF) return 'Off (you turned it off)';
    if (entry.blocked) return `Cannot change: ${entry.detail}`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OFF) return `Off (${offSource(entry)})`;
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER && entry.matches === true) return 'On (already in your settings)';
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER) return `Different value in your settings: ${settingValue(entry.value)}`;
    return `${defaultWord(entry)} (Claude Code default)`;
  }

  // The choice that changes nothing for this setting: enable when it is on, disable when it is off. A missing
  // key that reads as off is not folded: Turn off there records your off, so setup never turns it on by default.
  function claudeSettingCurrentChoice(entry) {
    if (!entry || entry.blocked) return '';
    if (entry.state === CLAUDE_SETTINGS_STATES.TOOLKIT || (entry.state === CLAUDE_SETTINGS_STATES.OWNER && entry.matches === true)) return 'enable';
    if (entry.state === CLAUDE_SETTINGS_STATES.OFF || entry.state === CLAUDE_SETTINGS_STATES.OWNER_OFF) return 'disable';
    if (entry.state === CLAUDE_SETTINGS_STATES.DEFAULT && specOf(entry)?.defaultOn) return 'enable';
    return '';
  }

  // The strong-default state of one setting row (toolkit-question-bank.cjs).
  function claudeSettingDefaultState(entry) {
    // A row whose parent entry is not an object holds no value setup could read either.
    if (!entry || entry.blocked || entry.state === CLAUDE_SETTINGS_STATES.UNREADABLE) return STRONG_DEFAULT_STATES.UNREADABLE;
    if (entry.state === CLAUDE_SETTINGS_STATES.UNSUPPORTED) return STRONG_DEFAULT_STATES.UNSUPPORTED;
    if (entry.state === CLAUDE_SETTINGS_STATES.OWNER) return STRONG_DEFAULT_STATES.OWNER_VALUE;
    if (entry.state === CLAUDE_SETTINGS_STATES.TOOLKIT) return STRONG_DEFAULT_STATES.TOOLKIT_DEFAULT;
    if (entry.state === CLAUDE_SETTINGS_STATES.OFF || entry.state === CLAUDE_SETTINGS_STATES.OWNER_OFF) return STRONG_DEFAULT_STATES.OWNER_OFF;
    return STRONG_DEFAULT_STATES.UNSET;
  }

  const settingKeyName = (spec) => `"${spec.keyPath[spec.keyPath.length - 1]}"`;
  const blockedOutcome = (entry) => `Nothing changes: setup cannot change this setting because ${entry.detail} in settings.json.`;

  // What Turn on changes for this one setting.
  function claudeSettingOnOutcome(spec, entry) {
    if (entry?.blocked) return blockedOutcome(entry);
    if (entry?.state === CLAUDE_SETTINGS_STATES.OWNER && entry.matches !== true) return `Replaces your ${settingValue(entry.value)} with ${settingValue(spec.value)}.`;
    return `Sets ${settingKeyName(spec)}: ${settingValue(spec.value)} in settings.json.`;
  }

  // What Turn off changes for this one setting.
  function claudeSettingOffOutcome(spec, entry) {
    if (entry?.blocked) return blockedOutcome(entry);
    if (Object.hasOwn(spec, 'offValue')) return `Sets ${settingKeyName(spec)}: ${settingValue(spec.offValue)} in settings.json.${settingEffect(spec).off ? ` ${settingEffect(spec).off}` : ''}`;
    const trailers = spec.id === 'attribution' ? ' Claude Code then adds its Co-Authored-By trailer, Generated with Claude Code line and session link to your commits and pull requests again.' : '';
    return `Removes ${settingKeyName(spec)} from settings.json, whoever added it, so Claude Code uses its default.${trailers}`;
  }

  const CLAUDE_SETTING_EFFECTS = Object.freeze({
    attribution: {
      short: 'Hide AI credit in commits/PRs', benefit: 'keeps AI attribution out of your commits and pull requests',
      controls: '"attribution": false, so Claude Code adds no Co-Authored-By trailer, "Generated with Claude Code" line or claude.ai session link to your commits and pull requests (Claude Code 2.1.281 or later; earlier versions skip a settings file that holds it). If you set {"commit": "", "pr": "", "sessionUrl": false} yourself, that hides the same and counts as on.',
    },
    'cross-session-inbound': {
      short: 'Let other sessions wake this one', benefit: 'lets a Projects coordinator wake Remote Control sessions on your computer',
      controls: '"crossSessionInbound": "accept", so messages from your other Claude sessions, such as a Claude Projects coordinator, wake this one. Messages still cannot approve actions or change settings.',
    },
    'switch-models-on-flag': {
      short: 'Switch models without asking on a flag', benefit: 'lets Claude Code switch models when a request is flagged, without stopping to ask',
      controls: '"switchModelsOnFlag": true (Claude Code\'s default when the line is missing) lets Claude Code switch models without asking when a request is flagged; false makes it pause and ask first.',
      off: 'Claude Code then pauses and asks before switching models when a request is flagged.',
    },
    'agents-md': {
      short: 'Read AGENTS.md (in all local repos) too', benefit: "makes Claude Code read the repository's AGENTS.md",
      controls: '"instructionFiles": "claude-md-and-agents-md" at pluginConfigs > cc-plugin-agents-md@builtin or agents-md@builtin > options, so Claude Code reads AGENTS.md as well as CLAUDE.md, also in a repository with its own CLAUDE.md. Claude Code 2.1.285 or later reads it under cc-plugin-agents-md@builtin or agents-md@builtin, and 2.1.277 to 2.1.284 only under agents-md@builtin; setup writes cc-plugin-agents-md@builtin on 2.1.285 or later, agents-md@builtin on 2.1.277 to 2.1.284 or when it cannot tell the version, and nothing on an older version.',
    },
  });
  const settingEffect = (entry) => CLAUDE_SETTING_EFFECTS[entry.id] || { short: entry.label || entry.id, benefit: `sets ${entry.label || entry.id}`, controls: entry.label || entry.id };
  // A JSON value as it appears in settings.json, cut short so one table cell stays readable.
  const settingValue = (value) => { const text = JSON.stringify(value); return text.length > 40 ? `${text.slice(0, 37)}...` : text; };

  // One strong-default row per managed Claude Code user setting, in SETTINGS order. A yes turns on each one
  // not set yet, except the model switch, which Toolkit leaves to Claude Code's own default; an override turns
  // one on or off on its own.
  function claudeSettingQuestions(args, current) {
    const entries = Array.isArray(current.claudeSettings) ? current.claudeSettings : [];
    return CLAUDE_SETTINGS.map((spec) => {
      const entry = entries.find((candidate) => candidate.id === spec.id);
      const effect = settingEffect(spec);
      const key = claudeSettingKey(spec.id);
      return strongDefaultRow({
        id: `claude-setting-${spec.id}`,
        key,
        section: 'Toolkit in your coding apps',
        title: `Claude Code setting: ${effect.short}?`,
        prompt: `Claude Code setting choice: ${effect.short}`,
        whatThisControls: `One value in your Claude Code user settings (settings.json in your Claude Code config folder): ${effect.controls} ${Object.hasOwn(spec, 'offValue') ? 'Turn on and Turn off each write this one value' : 'Turn off removes this one setting whoever added it'}; the other settings are not touched.`,
        choices: [
          wizardChoice('enable', 'Turn on', claudeSettingOnOutcome(spec, entry)),
          wizardChoice('disable', 'Turn off', claudeSettingOffOutcome(spec, entry)),
          wizardChoice('keep', 'Keep current', `Preserve this effective behavior: ${claudeSettingOutcome(entry)}`),
        ],
        // A row already on hides Turn on, and one already off hides Turn off: Keep current does the same.
        // A row not set yet keeps Turn off, which records your off; a different value, a blocked parent or an
        // unreadable file keeps all three.
        currentChoice: claudeSettingCurrentChoice(entry),
        defaultState: claudeSettingDefaultState(entry),
        defaultChoice: spec.defaultOn ? 'keep' : 'enable',
        defaultOutcome: claudeSettingOnOutcome(spec, entry),
        defaultReason: `It ${settingEffect(spec).benefit}.`,
        aliases: { on: 'enable', off: 'disable' },
        selected: args.setupChoices[key],
        current: claudeSettingOutcome(entry),
        currentShort: claudeSettingShort(entry),
        currentVerification: entry && entry.state !== CLAUDE_SETTINGS_STATES.UNREADABLE ? 'state-derived' : 'unverified',
        afterApplying: 'Start a new Claude Code session so it reads the changed settings.',
      });
    });
  }

  // Applies the owner's answer on each setting row; a row with no answer changes nothing.
  function applyClaudeUserSettings(args, settings = new ClaudeUserSettings()) {
    return settings.apply(Object.fromEntries(CLAUDE_SETTINGS.map((spec) => [spec.id, args.setupChoices[claudeSettingKey(spec.id)] || 'keep'])));
  }

  // Removes Toolkit's own depth value from the Claude Code user settings, where Toolkit recorded writing it.
  function applyClaudeSubagentDepth(args, setting = new ClaudeSubagentDepthSetting()) {
    return setting.apply(args.claudeSubagentDepthChoice || 'disable');
  }

  // The Claude Code half of applyHostDelegationControl: the Toolkit agent profile for the chosen topology.
  function applyClaudeAgentControl(args, current, nativeCache = {}) {
    const topology = resolveClaudeTopology(args, current);
    const strict = topology === agentControl.TOPOLOGIES.ROOT_ONLY;
    const installedEnforcement = nativeCache.restart_required !== true
      && nativeCache.strict_enforcement_verified === true && nativeCache.trusted === true
      && nativeCache.hook_active === true && agentControl.validActivationProof(nativeCache.activation_proof, {
        // The proof binds the version Claude Code runs, not its registration's.
        pluginVersion: nativeCache.running_version || nativeCache.version,
        cachePath: nativeCache.cache_path,
      });
    if (strict && !installedEnforcement) {
      const invalidated = agentControl.invalidateProfile('claude-code', 'Root-only remains the safe fallback while current native hook trust/activation or installed Toolkit bytes are unverified.');
      return { ...invalidated, status: 'safe-root-only', changed: true, selected_strict_state_applied: false, client_scope: 'Claude-only Toolkit profile' };
    }
    const configured = agentControl.configureProfile('claude-code', {
      topology,
      capacity_mode: agentControl.CAPACITY_MODES.ROOT_ONLY,
      enforcement_verified: strict,
      activation_proof: nativeCache.activation_proof,
      claude_cli: processLaunch.resolveClaudeCommandInput({
        explicit: args.claudeCli,
        persisted: current.agentProfile?.claude_cli,
      }),
    });
    return { status: 'configured', ...configured, changed: true, selected_strict_state_applied: true, client_scope: 'Claude-only Toolkit profile' };
  }

  function setupClaudeArgs(args, mode) {
    const extra = [mode, '--json', '--repo-root', args.repoRoot];
    if (mode === '--write') extra.push('--scope', 'user');
    if (args.claudeCli) extra.push('--claude-cli', args.claudeCli);
    return nodeScriptArgs('repo/scripts/setup-claude-toolkit-plugin.cjs', extra);
  }

  // The plugin step's result from the helper's summary. `installed_version` is the version Claude Code's
  // install record holds (its registration), never the expected version by default; `running_version`
  // is the version of the folder Claude Code runs. A registration at another version is stale.
  // The summary line for Claude Code's install record (its registration) beside the version it runs.
  function registrationLine({ installed_version: registered, running_version: running, registration_current: current, previous_registration: previous }) {
    const state = current === false ? `stale; Claude Code runs ${unknown(running)}`
      : previous ? `current; updated from ${previous.version} this run` : 'current';
    return `Claude registered Toolkit version: ${unknown(registered)} (${state})`;
  }

  // `action` is the write's fix for a registration still stale after it: only the write knows its update
  // already ran, so the later verify's fix (that same update) would repeat it.
  function claudePluginResult(args, summary, { status, updated, previous = null, action = '' }) {
    const expectedVersion = expectedToolkitVersion(args.repoRoot, 'claude-code');
    const registrationCurrent = summary.registration_current !== false;
    const registration = {
      running_version: summary.version || 'unknown',
      installed_version: summary.registered_version || 'unknown',
      registration_current: registrationCurrent,
      registration_action: registrationCurrent ? '' : action || summary.registration_action || '',
      ...(previous ? { previous_registration: previous } : {}),
    };
    return {
      status: registrationCurrent ? status : 'registration stale',
      manifest_path: path.join(args.repoRoot, '.claude-plugin', 'plugin.json'),
      expected_version: expectedVersion,
      manifest_version: summary.version || expectedVersion,
      ...registration,
      registered_version: registration.installed_version,
      registration_line: registrationLine(registration),
      scope: summary.scope || 'user',
      current: summary.current === true,
      enforcement_verified: summary.enforcement_verified === true,
      strict_enforcement_verified: summary.strict_enforcement_verified === true,
      installed_current: summary.installed_current === true,
      enabled: summary.enabled === true,
      source_path: summary.source_path || '',
      cache_path: summary.cache_path || '',
      trusted: summary.trusted === true,
      hook_active: summary.hook_active === true,
      activation_proof: summary.activation_proof || null,
      updated_this_run: updated,
      restart_required: updated,
      hook_trust_action: CLAUDE_HOOK_TRUST_ACTION
    };
  }

  function runClaudeNativePluginSetup(args) {
    const budgets = claudeSetupBudgets(args.claudeCli);
    // A stale registration exits REGISTRATION_STALE_EXIT with its summary: refresh required before the
    // write, and reported (action required, not a setup failure) when the write could not fix it.
    const summaryExitCodes = [REGISTRATION_STALE_EXIT];
    const verifySummary = runNativePluginJsonPhase({
      platform: 'Claude',
      phase: 'verification',
      label: 'node repo/scripts/setup-claude-toolkit-plugin.cjs --verify --json',
      args: setupClaudeArgs(args, '--verify'),
      cwd: args.repoRoot,
      timeout: budgets.verify,
      allowRefreshRequired: true,
      summaryExitCodes
    });
    if (verifySummary) return claudePluginResult(args, verifySummary, { status: 'already fresh', updated: false });
    const writeSummary = runNativePluginJsonPhase({
      platform: 'Claude',
      phase: 'mutation',
      label: 'node repo/scripts/setup-claude-toolkit-plugin.cjs --write --json --scope user',
      args: setupClaudeArgs(args, '--write'),
      cwd: args.repoRoot,
      timeout: budgets.write,
      summaryExitCodes
    });
    const summary = runNativePluginJsonPhase({
      platform: 'Claude post-mutation',
      phase: 'verification',
      label: 'node repo/scripts/setup-claude-toolkit-plugin.cjs --verify --json',
      args: setupClaudeArgs(args, '--verify'),
      cwd: args.repoRoot,
      timeout: budgets.verify,
      summaryExitCodes
    });
    // A new session is asked for only when the write changed the copy Claude Code runs; a registration
    // update alone, or one still stale after the write, changes nothing an open session runs.
    const registrationCurrent = summary.registration_current !== false;
    const runningCopyChanged = writeSummary.running_copy_changed !== false;
    const previous = registrationCurrent ? writeSummary.previous_registration || null : null;
    const status = summary.current !== true ? 'install not verified'
      : runningCopyChanged ? 'installed this run' : previous ? 'registration updated this run' : 'already fresh';
    return claudePluginResult(args, summary, { status, updated: registrationCurrent && runningCopyChanged, previous, action: writeSummary.registration_action });
  }

  // The keep answer: verify only. Without the install answer nothing rewrites a stale registration; it
  // is reported as stale, never as fresh.
  function verifyCurrentClaudeNativeEnforcement(args) {
    const metadata = verifyClaudeNativePluginMetadata(args);
    const result = runCommand(
      'node repo/scripts/setup-claude-toolkit-plugin.cjs --verify --json',
      process.execPath,
      setupClaudeArgs(args, '--verify'),
      { cwd: args.repoRoot, capture: true, timeout: claudeSetupBudgets(args.claudeCli).verify, allowFailure: true, quiet: true }
    );
    if (result.status !== 0 && result.status !== REGISTRATION_STALE_EXIT) {
      return { ...metadata, status: 'needs-review', current: false, enforcement_verified: false, detail: (result.stderr || result.stdout || '').trim() };
    }
    try {
      const summary = parseJsonFromOutput(result.stdout);
      // Only the check's own yes or no is an answer: anything less is never read as current.
      if (summary.ok !== true || typeof summary.current !== 'boolean' || typeof summary.registration_current !== 'boolean') {
        throw new Error(['The check of the Claude Code plugin gave no answer that can be read.', result.wordsMissing].filter(Boolean).join(' '));
      }
      const registration = {
        running_version: summary.version || 'unknown',
        installed_version: summary.registered_version || 'unknown',
        registration_current: summary.registration_current,
      };
      return { ...metadata, ...summary, ...registration, status: !registration.registration_current ? 'registration stale' : summary.current ? 'already fresh' : 'install not verified',
        registration_line: registrationLine(registration) };
    } catch (error) {
      return { ...metadata, status: 'invalid', current: false, enforcement_verified: false, detail: error.message };
    }
  }

  function verifyClaudeNativePluginMetadata(args) {
    const pluginPath = path.join(args.repoRoot, '.claude-plugin', 'plugin.json');
    const hooksPath = path.join(args.repoRoot, '.claude-plugin', 'hooks', 'hooks.json');
    if (!fs.existsSync(pluginPath)) throw new Error(`Missing Claude Code native plugin manifest: ${pluginPath}`);
    if (!fs.existsSync(hooksPath)) throw new Error(`Missing Claude Code native plugin hooks: ${hooksPath}`);

    const plugin = readJsonFile(pluginPath);
    const hooks = readJsonFile(hooksPath);
    if (plugin.name !== 'ai-agent-toolkit') throw new Error(`Unexpected Claude Code plugin name: ${plugin.name || '<missing>'}`);
    if (plugin.skills !== './skills') throw new Error('Claude Code plugin manifest must load Toolkit skills from ./skills');
    if (plugin.hooks !== './.claude-plugin/hooks/hooks.json') {
      throw new Error('Claude Code plugin manifest must point hooks to ./.claude-plugin/hooks/hooks.json');
    }

    const sessionStart = hooks?.hooks?.SessionStart;
    if (!Array.isArray(sessionStart) || !sessionStart.length) {
      throw new Error('Claude Code plugin hooks must include a SessionStart hook');
    }
    const commands = sessionStart
      .flatMap((entry) => Array.isArray(entry.hooks) ? entry.hooks : [])
      .map((entry) => String(entry.command || ''));
    const command = commands.find((value) => value.includes('toolkit-local-bridge.cjs')) || '';
    if (!command) throw new Error('Claude Code SessionStart hook must call toolkit-local-bridge.cjs');
    for (const required of ['${CLAUDE_PLUGIN_ROOT}', '--hook', '--sync-enabled', '--write', '--sync-source claude-plugin']) {
      if (!command.includes(required)) throw new Error(`Claude Code SessionStart hook command is missing ${required}`);
    }
    if (/--force-downgrade/.test(command)) {
      throw new Error('Claude Code SessionStart hook must not force a downgrade');
    }
    const agentHookCommands = (hooks?.hooks?.PreToolUse || [])
      .filter((entry) => /(?:^|\|)(?:Agent|Task)(?:\||$)/.test(String(entry?.matcher || '')))
      .flatMap((entry) => Array.isArray(entry.hooks) ? entry.hooks : [])
      .map((entry) => String(entry.command || ''));
    if (!agentHookCommands.some((value) => value.includes('${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-agent-hook.cjs'))) {
      throw new Error('Claude Code plugin hooks must block native Agent launches through toolkit-claude-agent-hook.cjs');
    }
    console.log('Claude Code native plugin metadata verified.');
    console.log('If Claude Code reports the Toolkit plugin is missing, stale or disabled, refresh it through Claude Code native plugin UI/flow.');
    return {
      status: 'metadata present',
      manifest_path: pluginPath,
      expected_version: expectedToolkitVersion(args.repoRoot, 'claude-code'),
      manifest_version: plugin.version || 'unknown',
      updated_this_run: false,
      restart_required: false,
      hook_trust_action: CLAUDE_HOOK_TRUST_ACTION
    };
  }

  // The last setup step on Claude Code: checks what this run installed, removing the retired Toolkit
  // helper files Toolkit wrote, and returns the result the summary and exit code report.
  function runClaudeInstallCheck(args, nativeCache, delegation) {
    const check = new ToolkitInstallHealthCheck({
      toolkitRoot: args.repoRoot,
      expectedVersion: expectedToolkitVersion(args.repoRoot, 'claude-code'),
      hubPath: path.resolve(args.hub || path.join(os.homedir(), '.ai-agent-toolkit', 'current')),
      helperPresets: RetiredHelperPresets.forApp('claude-code'),
      globalRules: setupGlobalRules(args),
      depthSetting: new ClaudeSubagentDepthSetting(),
      envHealth: ToolkitEnv.forUser(),
      syncedSkillsDir: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'skills', 'synced'),
      accountPluginFolders: claudeAccountPluginFolders(),
    });
    const installed = ['already fresh', 'installed this run', 'registration updated this run', 'registration stale'].includes(nativeCache.status);
    return check.run({
      plugin: {
        installed,
        current: installed && nativeCache.current === true,
        running_copy: nativeCache.source_path || '',
        updated_this_run: nativeCache.updated_this_run === true,
        registered_version: nativeCache.registered_version || '',
        registration_current: nativeCache.registration_current !== false,
        registration_action: nativeCache.registration_action || '',
        ...(nativeCache.previous_registration ? { previous_registration: nativeCache.previous_registration } : {}),
      },
      topology: delegation.topology || null,
      projectDirectories: [path.join(process.cwd(), '.claude', 'agents')],
    });
  }
  return { inspectClaudeNativePluginStatePreApproval, resolveClaudeTopology, claudeSettingsOutcome, claudeSettingQuestions, applyClaudeUserSettings, applyClaudeSubagentDepth, applyClaudeAgentControl, setupClaudeArgs, runClaudeNativePluginSetup, verifyCurrentClaudeNativeEnforcement, verifyClaudeNativePluginMetadata, runClaudeInstallCheck };
}

module.exports = { defineClaudeSetup, claudeSettingKey, CLAUDE_SETTING_KEYS };
