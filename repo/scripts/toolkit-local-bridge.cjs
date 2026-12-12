#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  verifyInstalledCacheFreshness
} = require('./setup-codex-toolkit-plugin.cjs');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');
const {
  auditOwnedStaging,
  cleanupOwnedGeneration,
  createOwnedStagingGeneration,
  markOwnedStaging,
  reconcileOwnedStaging
} = require('./toolkit-staging-generations.cjs');
const { AntigravitySessionRefresh, copyPortableSkills, refreshLock, sessionRefreshCheck } = require('./toolkit-antigravity-project-skills.cjs');
const { ClaudePluginRegistry } = require('./toolkit-claude-plugin-registry.cjs');
const { samePath } = require('./toolkit-canonical-path.cjs');
const { accountCopyBehind, claudeAccountPluginFolders } = require('./toolkit-claude-account-copy.cjs');
const { whileTreeMoves } = require('./toolkit-update-marker.cjs');
const { updateNotice } = require('./toolkit-update-notice.cjs');
const { afterUpdateLine } = require('./toolkit-memory-tidy-tombstones.cjs');
const { GlobalRules, describeResult: describeGlobalRules } = require('./toolkit-global-rules.cjs');
const { findBlocks } = require('./toolkit-managed-block.cjs');
const { TOOLKIT_VERSION, compareVersions, isToolkitSourceCheckout } = require('./toolkit-version.cjs');

const ARCHITECTURE_VERSION = 2;
const BRIDGE_VERSION = TOOLKIT_VERSION;
const STATE_SCHEMA_VERSION = 1;
const SYNC_SOURCES = ['repo', 'codex-plugin', 'claude-plugin'];
const LOCK_STALE_MS = 10 * 60 * 1000;
const DEFAULT_REPO_BRANCH = 'main';
const DEFAULT_REPO_REMOTE = 'https://github.com/weijunswj/ai-agent-toolkit';
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UPDATE_REPORT_ROOT = path.join('ai-agent-toolkit', 'update-reports');
const DEFAULT_UPDATE_REPORT_RETENTION_DAYS = 7;
const DEFAULT_UPDATE_REPORT_MAX_FILES = 200;
// The full bridge suite: the shared file, its per-host files (Codex, Claude Code) and the files split out of it by area.
const FULL_VALIDATION_TESTS = Object.freeze(['toolkit-local-bridge.test.cjs', 'toolkit-local-bridge-codex.test.cjs', 'toolkit-local-bridge-claude.test.cjs', 'toolkit-local-bridge-repo-update.test.cjs', 'toolkit-local-bridge-hook-update.test.cjs']
  .map((name) => path.join('repo', 'tests', name)));
const HOOK_LIGHT_VALIDATION_TEST = path.join('repo', 'tests', 'toolkit-local-bridge-hook-light.test.cjs');
const VALIDATE_TOOLKIT_TIMEOUT_MS = 120000;
const HOOK_LIGHT_VALIDATION_TIMEOUT_MS = 30000;
const NATIVE_PLUGIN_CACHE_REPORT_ERROR_LIMIT = 5;
const GIT_CREDENTIAL_HELPERS = ['manager', 'manager-core'];
// Per host, the instruction files whose Toolkit markers make a repository Toolkit-managed. Toolkit
// writes neither file any more; an older setup's marked CLAUDE.md shim still counts for Claude Code.
const AGENT_RULES_PREFLIGHT_FILES = {
  'codex-plugin': [
    { target: 'AGENTS.md' }
  ],
  'claude-plugin': [
    { target: 'AGENTS.md' },
    { target: 'CLAUDE.md' }
  ]
};
const RECONCILIATION_ALLOWED_FLAGS = new Set([
  '--reconcile-staging',
  '--write',
  '--hub',
  '--sync-source',
  '--force-downgrade'
]);

function slash(value) {
  return value.split(path.sep).join('/');
}

function timestamp() {
  return new Date().toISOString();
}

function reportTimestampSgt(value) {
  const date = new Date(value || timestamp());
  if (Number.isNaN(date.getTime())) return `${value} (SGT unavailable)`;
  const sgt = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (number) => String(number).padStart(2, '0');
  return [
    sgt.getUTCFullYear(),
    '-',
    pad(sgt.getUTCMonth() + 1),
    '-',
    pad(sgt.getUTCDate()),
    ' ',
    pad(sgt.getUTCHours()),
    ':',
    pad(sgt.getUTCMinutes()),
    ':',
    pad(sgt.getUTCSeconds()),
    ' SGT'
  ].join('');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    argv,
    write: false,
    audit: false,
    hook: false,
    syncEnabled: false,
    forceDowngrade: false,
    enableAutoSync: false,
    disableAutoSync: false,
    repoPath: '',
    repoBranch: '',
    repoRemote: '',
    repoUpdateNow: false,
    skipRepoAutoUpdate: false,
    openUpdateReport: false,
    enableUpdateReports: false,
    disableUpdateReports: false,
    updateReportRetentionDays: 0,
    updateReportRetentionDaysExplicit: false,
    enableUpdateReportOpen: false,
    disableUpdateReportOpen: false,
    enableCodexPluginAutoRefresh: false,
    disableCodexPluginAutoRefresh: false,
    suppressUpdateReport: false,
    reconcileStaging: '',
    syncSource: 'repo',
    hub: '',
    copyAntigravitySkills: false,
    antigravityProjectRoot: ''
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[++index] || '';
    if (arg === '--write') args.write = true;
    else if (arg === '--audit') args.audit = true;
    else if (arg === '--hook') args.hook = true;
    else if (arg === '--sync-enabled') args.syncEnabled = true;
    else if (arg === '--force-downgrade') args.forceDowngrade = true;
    else if (arg === '--enable-auto-sync') args.enableAutoSync = true;
    else if (arg === '--disable-auto-sync') args.disableAutoSync = true;
    else if (arg === '--repo-path') args.repoPath = next();
    else if (arg.startsWith('--repo-path=')) args.repoPath = arg.slice('--repo-path='.length);
    else if (arg === '--repo-branch') args.repoBranch = next();
    else if (arg.startsWith('--repo-branch=')) args.repoBranch = arg.slice('--repo-branch='.length);
    else if (arg === '--repo-remote') args.repoRemote = next();
    else if (arg.startsWith('--repo-remote=')) args.repoRemote = arg.slice('--repo-remote='.length);
    else if (arg === '--repo-update-now') args.repoUpdateNow = true;
    else if (arg === '--skip-repo-auto-update') args.skipRepoAutoUpdate = true;
    else if (arg === '--open-update-report') args.openUpdateReport = true;
    else if (arg === '--enable-update-reports') args.enableUpdateReports = true;
    else if (arg === '--disable-update-reports') args.disableUpdateReports = true;
    else if (arg === '--enable-codex-doc-limit') args.enableCodexDocLimit = true;
    else if (arg === '--disable-codex-doc-limit') args.disableCodexDocLimit = true;
    else if (arg === '--setup-rows-seen') args.setupRowsSeen = next();
    else if (arg === '--update-report-retention-days') {
      args.updateReportRetentionDays = Number(next());
      args.updateReportRetentionDaysExplicit = true;
    }
    else if (arg.startsWith('--update-report-retention-days=')) {
      args.updateReportRetentionDays = Number(arg.slice('--update-report-retention-days='.length));
      args.updateReportRetentionDaysExplicit = true;
    }
    else if (arg === '--enable-update-report-open') args.enableUpdateReportOpen = true;
    else if (arg === '--disable-update-report-open') args.disableUpdateReportOpen = true;
    else if (arg === '--enable-codex-plugin-auto-refresh') args.enableCodexPluginAutoRefresh = true;
    else if (arg === '--disable-codex-plugin-auto-refresh') args.disableCodexPluginAutoRefresh = true;
    else if (arg === '--suppress-update-report') args.suppressUpdateReport = true;
    else if (arg === '--reconcile-staging') args.reconcileStaging = next();
    else if (arg.startsWith('--reconcile-staging=')) args.reconcileStaging = arg.slice('--reconcile-staging='.length);
    else if (arg === '--hub') args.hub = next();
    else if (arg.startsWith('--hub=')) args.hub = arg.slice('--hub='.length);
    else if (arg === '--sync-source') args.syncSource = next();
    else if (arg.startsWith('--sync-source=')) args.syncSource = arg.slice('--sync-source='.length);
    else if (arg === '--copy-antigravity-skills') args.copyAntigravitySkills = true;
    else if (arg === '--antigravity-project-root') args.antigravityProjectRoot = next();
    else if (arg.startsWith('--antigravity-project-root=')) args.antigravityProjectRoot = arg.slice('--antigravity-project-root='.length);
    else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (args.copyAntigravitySkills && !args.antigravityProjectRoot) {
    throw new Error('--copy-antigravity-skills requires --antigravity-project-root <absolute-path>');
  }
  if (args.antigravityProjectRoot && !args.copyAntigravitySkills) {
    throw new Error('--antigravity-project-root requires --copy-antigravity-skills');
  }
  if (!SYNC_SOURCES.includes(args.syncSource)) {
    throw new Error(`--sync-source must be repo, codex-plugin, or claude-plugin: ${args.syncSource}`);
  }
  if (args.enableAutoSync && args.disableAutoSync) {
    throw new Error('--enable-auto-sync and --disable-auto-sync cannot be used together');
  }
  if (args.enableUpdateReportOpen && args.disableUpdateReportOpen) {
    throw new Error('--enable-update-report-open and --disable-update-report-open cannot be used together');
  }
  if (args.enableUpdateReports && args.disableUpdateReports) {
    throw new Error('--enable-update-reports and --disable-update-reports cannot be used together');
  }
  if (args.enableCodexDocLimit && args.disableCodexDocLimit) {
    throw new Error('--enable-codex-doc-limit and --disable-codex-doc-limit cannot be used together');
  }
  if (args.updateReportRetentionDays && !args.updateReportRetentionDaysExplicit) args.updateReportRetentionDaysExplicit = true;
  if (args.updateReportRetentionDaysExplicit && (!Number.isInteger(args.updateReportRetentionDays) || args.updateReportRetentionDays <= 0)) {
    throw new Error('--update-report-retention-days requires a positive integer');
  }
  if (args.enableCodexPluginAutoRefresh && args.disableCodexPluginAutoRefresh) {
    throw new Error('--enable-codex-plugin-auto-refresh and --disable-codex-plugin-auto-refresh cannot be used together');
  }
  if (args.reconcileStaging && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(args.reconcileStaging)) {
    throw new Error('--reconcile-staging requires one exact generation ID from a prior audit');
  }
  return args;
}

function assertReconciliationCommandArgs(args) {
  if (!args.reconcileStaging) return;
  const incompatible = [...new Set(args.argv
    .filter((value) => String(value).startsWith('--'))
    .map((value) => String(value).split('=')[0])
    .filter((flag) => !RECONCILIATION_ALLOWED_FLAGS.has(flag)))];
  if (incompatible.length) {
    throw new Error(`--reconcile-staging cannot be combined with: ${incompatible.join(', ')}`);
  }
}

function assertIsolatedProjectCommandArgs(args, commandFlag, rootFlag) {
  const allowed = new Set([commandFlag, rootFlag, '--write']);
  const flags = args.argv.filter((value) => String(value).startsWith('--'))
    .map((value) => String(value).split('=')[0]);
  const incompatible = [...new Set(flags.filter((flag) => !allowed.has(flag)))];
  if (incompatible.length) {
    throw new Error(`Project setup command cannot be combined with: ${incompatible.join(', ')}`);
  }
  for (const flag of [commandFlag, rootFlag]) {
    if (flags.filter((value) => value === flag).length !== 1) {
      throw new Error(`Project setup command requires exactly one ${flag}`);
    }
  }
  if (flags.filter((value) => value === '--write').length > 1) {
    throw new Error('--write can only be specified once');
  }
}

function printHelp() {
  console.log([
    'Toolkit Local Bridge updater',
    '',
    'Dry-run is the default. Add --write for local hub writes.',
    '',
    'Common commands:',
    '  node repo/scripts/toolkit-local-bridge.cjs --audit',
    '  node repo/scripts/toolkit-local-bridge.cjs --copy-antigravity-skills --antigravity-project-root <absolute-path>',
    '  node repo/scripts/toolkit-local-bridge.cjs --copy-antigravity-skills --antigravity-project-root <absolute-path> --write',
    '  node repo/scripts/toolkit-local-bridge.cjs --sync-enabled --write',
    '  node repo/scripts/toolkit-local-bridge.cjs --reconcile-staging <generation-id>',
    '  node repo/scripts/toolkit-local-bridge.cjs --reconcile-staging <generation-id> --write',
    '',
    'Options:',
    '  --copy-antigravity-skills',
    '  --antigravity-project-root <absolute-path> project destination; copies skills only, preview unless --write',
    '  --sync-enabled',
    '  --enable-auto-sync',
    '  --disable-auto-sync',
    '  --repo-path <path>',
    '  --repo-branch <branch>',
    '  --repo-remote <url>',
    '  --repo-update-now',
    '  --skip-repo-auto-update     internal recursion guard for delegated repo sync',
    '  --open-update-report        open the generated update report for this run, when one is created',
    '  --enable-update-reports     persist meaningful update report writes',
    '  --disable-update-reports',
    '  --update-report-retention-days <days>',
    '                                positive integer, default: 7',
    '  --enable-update-report-open compatibility alias for failure-only opening; successful reports remain closed',
    '  --disable-update-report-open retain failure-only opening; successful reports remain closed',
    '  --enable-codex-doc-limit        owner choice: keep Codex project_doc_max_bytes raised to 65536',
    '  --disable-codex-doc-limit       leave Codex project_doc_max_bytes alone',
    '  --setup-rows-seen <app>         that app\'s setup showed this release\'s rows: record them as seen',
    '  --enable-codex-plugin-auto-refresh',
    '                                persist opt-in Codex Toolkit cache refresh',
    '  --disable-codex-plugin-auto-refresh',
    '  --audit',
    '  --reconcile-staging <generation-id>',
    '                                audit one new-format owned generation; add --write for exact cleanup',
    '  --force-downgrade',
    '  --sync-source repo|codex-plugin|claude-plugin',
    '  --hub <path>                  test override; defaults to ~/.ai-agent-toolkit/current'
  ].join('\n'));
}

function defaultHubPath() {
  return path.join(os.homedir(), '.ai-agent-toolkit', 'current');
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function assertSafeWritePath(targetPath, label) {
  const resolved = path.resolve(targetPath);
  const home = path.resolve(os.homedir());
  const temp = path.resolve(os.tmpdir());
  if (!isInside(home, resolved) && !isInside(temp, resolved)) {
    throw new Error(`${label} must stay under the current user home or temp directory: ${resolved}`);
  }
  return resolved;
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function parseCommandSpec(commandSpec) {
  const raw = String(commandSpec || '').trim();
  if (!raw) return { command: '', args: [] };
  if (fs.existsSync(raw)) return { command: raw, args: [] };

  const parts = [];
  let current = '';
  let quote = '';
  for (const char of raw) {
    if (quote) {
      if (char === quote) quote = '';
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (/\s/.test(char)) {
      if (current) {
        parts.push(current);
        current = '';
      }
    } else {
      current += char;
    }
  }
  if (quote) throw new Error(`unterminated quote in command: ${raw}`);
  if (current) parts.push(current);
  return { command: parts[0] || '', args: parts.slice(1) };
}

function commandProbe(command, commandArgs) {
  if (!command) return { ok: false, output: '', error: 'missing command' };
  try {
    const parsed = parseCommandSpec(command);
    if (!parsed.command) return { ok: false, output: '', status: null, error: 'missing command' };
    if (/\.(?:cmd|bat)$/i.test(parsed.command)) {
      return {
        ok: false,
        output: '',
        status: null,
        error: 'shell command shims (.cmd/.bat) are not supported; use a direct executable path such as python.exe'
      };
    }
    const result = spawnSync(parsed.command, [...parsed.args, ...commandArgs], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true
    });
    return {
      ok: result.status === 0,
      output: `${result.stdout || ''}${result.stderr || ''}`.trim(),
      status: result.status,
      error: result.error ? result.error.message : ''
    };
  } catch (error) {
    return { ok: false, output: '', error: error.message };
  }
}

function runCommand(command, commandArgs, options = {}) {
  try {
    const result = spawnSync(command, commandArgs, {
      cwd: options.cwd,
      encoding: 'utf8',
      timeout: options.timeout || 30000,
      windowsHide: true,
      env: { ...process.env, ...(options.env || {}) }
    });
    return {
      ok: result.status === 0,
      status: result.status,
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      error: result.error ? result.error.message : ''
    };
  } catch (error) {
    return { ok: false, status: null, stdout: '', stderr: '', error: error.message };
  }
}

function commandOutput(result) {
  return `${result.stdout || ''}${result.stderr || ''}${result.error || ''}`.trim();
}

function isCredentialError(message = '') {
  return /SEC_E_NO_CREDENTIALS|could not read Username|Authentication failed|Authentication|permission denied|terminal prompts disabled/i.test(
    String(message)
  );
}

function fetchWithCredentialFallback(repoPath, branch, fetchRef) {
  const refspec = `${branch}:${fetchRef}`;
  const defaultFetch = gitCommand(repoPath, ['fetch', '--no-tags', 'origin', refspec], { timeout: 120000 });
  if (defaultFetch.ok) return defaultFetch;

  let lastError = commandOutput(defaultFetch);
  if (!isCredentialError(lastError)) return defaultFetch;

  for (const helper of GIT_CREDENTIAL_HELPERS) {
    const fallback = gitCommand(
      repoPath,
      ['-c', `credential.helper=${helper}`, 'fetch', '--no-tags', 'origin', refspec],
      { timeout: 120000 }
    );
    if (fallback.ok) return fallback;
    const fallbackOutput = commandOutput(fallback);
    if (fallbackOutput) lastError = `${lastError}\n${fallbackOutput}`;
  }
  return {
    ok: false,
    status: defaultFetch.status,
    stdout: '',
    stderr: lastError,
    error: ''
  };
}

// git comes from PATH by full path: Windows would otherwise run a git.exe in the working folder.
function gitCommand(repoPath, args, options = {}) {
  return runCommand(resolvePathExecutable('git'), args, { cwd: repoPath, timeout: options.timeout || 30000 });
}

function requireGit(repoPath, args, label) {
  const result = gitCommand(repoPath, args);
  if (!result.ok) {
    throw new Error(`${label || `git ${args.join(' ')}`} failed: ${commandOutput(result)}`);
  }
  return result.stdout.trim();
}

function normalizeRemoteForCompare(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const slashValue = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const githubSsh = slashValue.match(/^git@github\.com:(.+?)(?:\.git)?$/i);
  if (githubSsh) return `https://github.com/${githubSsh[1].replace(/\/+$/, '')}`.toLowerCase();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(slashValue)) {
    try {
      const url = new URL(slashValue);
      url.hash = '';
      url.search = '';
      url.pathname = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '');
      url.protocol = url.protocol.toLowerCase();
      url.hostname = url.hostname.toLowerCase();
      return url.toString().replace(/\/$/, '');
    } catch {
      return slashValue.replace(/\.git$/i, '').toLowerCase();
    }
  }
  return path.resolve(raw).replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
}

function repoUpdateError(status, message, details = {}) {
  const error = new Error(message);
  error.repoUpdateStatus = status;
  error.repoUpdateDetails = details;
  return error;
}

function applyRepoUpdateStatus(state, status, details = {}) {
  const next = normalizedState(state);
  next.last_repo_update = timestamp();
  next.last_repo_update_status = status;
  next.last_repo_update_from_commit = details.fromCommit || '';
  next.last_repo_update_to_commit = details.toCommit || '';
  next.last_repo_update_error = details.error || '';
  return next;
}

function buildValidationSuite({ hookMode = false } = {}) {
  return [
    {
      label: 'node repo/scripts/validate-toolkit.cjs',
      args: [path.join('repo', 'scripts', 'validate-toolkit.cjs')],
      timeout: VALIDATE_TOOLKIT_TIMEOUT_MS
    },
    hookMode
      ? {
          label: 'node --test repo/tests/toolkit-local-bridge-hook-light.test.cjs',
          args: ['--test', HOOK_LIGHT_VALIDATION_TEST],
          timeout: HOOK_LIGHT_VALIDATION_TIMEOUT_MS
        }
      : {
          label: 'node --test repo/tests/toolkit-local-bridge.test.cjs repo/tests/toolkit-local-bridge-codex.test.cjs repo/tests/toolkit-local-bridge-claude.test.cjs repo/tests/toolkit-local-bridge-repo-update.test.cjs repo/tests/toolkit-local-bridge-hook-update.test.cjs',
          args: ['--test', ...FULL_VALIDATION_TESTS],
          timeout: VALIDATE_TOOLKIT_TIMEOUT_MS
        }
  ];
}

function getRepoValidationLabels(options = {}) {
  return buildValidationSuite(options).map((entry) => entry.label);
}

function runRepoValidation(repoPath, options = {}) {
  const validations = buildValidationSuite(options);
  const commands = [];
  for (const validation of validations) {
    commands.push(validation.label);
    const result = runCommand(process.execPath, validation.args, {
      cwd: repoPath,
      timeout: validation.timeout
    });
    if (!result.ok) {
      throw repoUpdateError(
        'validation-failed',
        `${validation.label} failed: ${commandOutput(result)}`,
        {
          error: validation.label,
          validationStatus: 'failed',
          validationCommand: validation.label
        }
      );
    }
  }
  return {
    status: 'passed',
    commands
  };
}

function changedFilesBetween(repoPath, fromCommit, toCommit) {
  if (!fromCommit || !toCommit || fromCommit === toCommit) return [];
  const result = gitCommand(repoPath, ['diff', '--name-only', fromCommit, toCommit]);
  if (!result.ok) return [];
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
}

// The folder beside the hub snapshot directory: update.lock, remote-check.json and the update markers
// (toolkit-update-marker.cjs).
function controlRootOf(args = {}) {
  return path.dirname(path.resolve(args.hub || defaultHubPath()));
}

// A move that another session start's reader held off for the whole wait; the update runs at the next
// start, so it is one plain line and no update report, never a failure the owner must act on.
const READERS_BUSY_ERROR = 'readers busy';
const READERS_BUSY_MESSAGE = "another session start was still reading Toolkit's files after 15 seconds; the update runs at the next session start";
function throwIfReadersBusy(moved, details) {
  if (!moved) throw repoUpdateError('skipped', READERS_BUSY_MESSAGE, { ...details, error: READERS_BUSY_ERROR });
  return moved;
}

// A session start whose managed checkout already matches the remote does no fetch, validation or
// copy. It costs one state read, one local git call and at most one `git ls-remote`, and none
// within REMOTE_CHECK_INTERVAL_MS of the last check that found it current. The record of that check
// (remote-check.json, beside the hub snapshot directory) holds the checkout, branch and commit only.
const REMOTE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const REMOTE_CHECK_FILE = 'remote-check.json';
const CURRENT_STATUSES = new Set(['updated', 'up-to-date']);

function remoteCheckFile(args) {
  return path.join(controlRootOf(args), REMOTE_CHECK_FILE);
}

// Whether this session start may skip the repository update. Any doubt (a failed last update, a
// checkout moved by hand, another branch, an unreadable remote, a version not yet recorded for this
// source) answers false, so the full update path runs and reports as before.
function checkoutAlreadyCurrent(args, state, { now = Date.now() } = {}) {
  if (!args.hook || !state.repo_path || args.syncSource === 'codex-plugin') return false;
  if (!CURRENT_STATUSES.has(state.last_repo_update_status) || !state.last_repo_update_to_commit) return false;
  if (recordedBridgeVersionForSource(state, args.syncSource) !== BRIDGE_VERSION) return false;
  const repoPath = path.resolve(state.repo_path);
  const branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  const last = readJsonIfExists(remoteCheckFile(args));
  const recordMatches = last && last.repo_path === repoPath && last.branch === branch && last.commit === state.last_repo_update_to_commit;
  if (recordMatches && now - Date.parse(last.checked_at) >= 0 && now - Date.parse(last.checked_at) < REMOTE_CHECK_INTERVAL_MS) return true;
  const local = gitCommand(repoPath, ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD']);
  const [head, current] = local.ok ? local.stdout.trim().split(/\r?\n/) : [];
  if (!head || current !== branch || head !== state.last_repo_update_to_commit) return false;
  const remote = gitCommand(repoPath, ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`], { timeout: 20000 });
  const remoteHead = remote.ok ? remote.stdout.trim().split(/\s+/)[0] : '';
  if (remoteHead !== head) return false;
  try { writeJson(remoteCheckFile(args), { schema_version: 1, repo_path: repoPath, branch, commit: head, checked_at: new Date(now).toISOString() }); }
  catch { /* the next start checks the remote again */ }
  return true;
}

function validateAndUpdateRepo(state, args = {}) {
  const repoPath = path.resolve(state.repo_path || '');
  const branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  const expectedRemote = state.repo_remote || DEFAULT_REPO_REMOTE;
  if (!state.repo_path) {
    throw repoUpdateError('skipped', 'repo auto-update enabled but repo_path is not configured', {
      error: 'repo_path not configured'
    });
  }
  if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
    throw repoUpdateError('skipped', `configured repo_path does not exist: ${repoPath}`, {
      error: 'repo_path does not exist'
    });
  }
  const inside = gitCommand(repoPath, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    throw repoUpdateError('skipped', `configured repo_path is not a git worktree: ${repoPath}`, {
      error: 'not a git repo'
    });
  }
  const currentBranch = requireGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], 'read current branch');
  const remoteResult = gitCommand(repoPath, ['remote', 'get-url', '--all', 'origin']);
  if (!remoteResult.ok) {
    throw repoUpdateError('skipped', `could not read origin remote: ${commandOutput(remoteResult)}`, {
      error: 'origin remote missing'
    });
  }
  const actualRemotes = remoteResult.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const expectedComparable = normalizeRemoteForCompare(expectedRemote);
  if (!actualRemotes.some((remote) => normalizeRemoteForCompare(remote) === expectedComparable)) {
    throw repoUpdateError('skipped', `origin remote does not match configured Toolkit repo remote: ${expectedRemote}`, {
      error: 'remote mismatch'
    });
  }
  const dirty = requireGit(repoPath, ['status', '--porcelain'], 'check working tree');
  if (dirty) {
    throw repoUpdateError('skipped', 'configured repo working tree is dirty; refusing auto-update', {
      error: 'dirty working tree'
    });
  }
  let branchSwitchedFrom = '';
  if (currentBranch !== branch) {
    const switchResult = throwIfReadersBusy(whileTreeMoves(controlRootOf(args), () => gitCommand(repoPath, ['switch', branch], { timeout: 120000 })), {});
    if (!switchResult.ok) {
      throw repoUpdateError('skipped', `git switch ${branch} failed: ${commandOutput(switchResult)}`, {
        error: 'branch switch failed'
      });
    }
    branchSwitchedFrom = currentBranch;
  }
  const fromCommit = requireGit(repoPath, ['rev-parse', 'HEAD'], 'read current commit');
  // FETCH_HEAD is overwritten by any other fetch in this worktree.
  const fetchRef = `refs/toolkit/fetch/${process.pid}-${crypto.randomBytes(12).toString('hex')}`;
  try {
    const fetchResult = fetchWithCredentialFallback(repoPath, branch, fetchRef);
    if (!fetchResult.ok) {
      const fetchError = commandOutput(fetchResult) || 'fetch failed';
      const credentialHint = isCredentialError(fetchError)
        ? `\nCredential hint: fetch failed in this environment. Run this command from the same shell/profile that already works for git fetch, or run \`gh auth login\` in this context, then rerun setup/refresh.`
        : '';
      throw repoUpdateError('skipped', `git fetch origin ${branch} failed: ${fetchError}${credentialHint}`, {
        fromCommit,
        branchSwitchedFrom,
        error: 'fetch failed'
      });
    }
    const fetchedCommit = requireGit(repoPath, ['rev-parse', `${fetchRef}^{commit}`], 'read fetched commit');
    const ancestor = gitCommand(repoPath, ['merge-base', '--is-ancestor', fromCommit, fetchedCommit]);
    if (!ancestor.ok) {
      throw repoUpdateError('skipped', 'fetched update is not a fast-forward from the current repo commit', {
        fromCommit,
        toCommit: fetchedCommit,
        branchSwitchedFrom,
        error: 'not fast-forward'
      });
    }
    if (fromCommit !== fetchedCommit) {
      const merge = throwIfReadersBusy(whileTreeMoves(controlRootOf(args), () => gitCommand(repoPath, ['merge', '--ff-only', fetchedCommit], { timeout: 120000 })), { fromCommit, toCommit: fetchedCommit, branchSwitchedFrom });
      if (!merge.ok) {
        throw repoUpdateError('skipped', `git merge --ff-only ${fetchedCommit} failed: ${commandOutput(merge)}`, {
          fromCommit,
          toCommit: fetchedCommit,
          branchSwitchedFrom,
          error: 'fast-forward failed'
        });
      }
    }
  } finally {
    const cleanup = gitCommand(repoPath, ['update-ref', '-d', fetchRef]);
    if (!cleanup.ok) console.warn(`Toolkit warning: could not remove owned fetch ref ${fetchRef}; it may remain.`);
  }
  const toCommit = requireGit(repoPath, ['rev-parse', 'HEAD'], 'read updated commit');
  const changedFiles = changedFilesBetween(repoPath, fromCommit, toCommit);
  let validation = null;
  try {
    validation = runRepoValidation(repoPath, { hookMode: args.hook === true });
  } catch (error) {
    throw repoUpdateError(error.repoUpdateStatus || 'validation-failed', error.message, {
      fromCommit,
      toCommit,
      changedFiles,
      branchSwitchedFrom,
      error: error.repoUpdateDetails?.error || error.message,
      validationStatus: error.repoUpdateDetails?.validationStatus || 'failed',
      validationCommand: error.repoUpdateDetails?.validationCommand || ''
    });
  }
  return {
    repoPath,
    fromCommit,
    toCommit,
    changedFiles,
    branchSwitchedFrom,
    validation,
    status: fromCommit === toCommit ? 'up-to-date' : 'updated'
  };
}

function compareSemver(left, right) {
  const a = String(left || '0.0.0').split('.').map((part) => Number(part) || 0);
  const b = String(right || '0.0.0').split('.').map((part) => Number(part) || 0);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) > (b[index] || 0)) return 1;
    if ((a[index] || 0) < (b[index] || 0)) return -1;
  }
  return 0;
}

function isValidBridgeVersion(value) {
  return /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(String(value || ''));
}

function assertRecognizedSyncSource(syncSource) {
  if (!SYNC_SOURCES.includes(syncSource)) {
    throw new Error(`Unsupported bridge sync source: ${syncSource || '<missing>'}`);
  }
}

function normalizeBridgeVersionsBySource(rawMap, legacyHubVersion, legacyLastSyncSource) {
  const normalized = {};
  const plainMap = rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap) ? rawMap : null;
  if (plainMap) {
    for (const source of SYNC_SOURCES) {
      if (!Object.prototype.hasOwnProperty.call(plainMap, source)) continue;
      const version = plainMap[source];
      if (!isValidBridgeVersion(version)) {
        throw new Error(`Invalid bridge_versions_by_source.${source}: expected MAJOR.MINOR.PATCH`);
      }
      normalized[source] = version;
    }
  }

  if (
    !Object.keys(normalized).length &&
    SYNC_SOURCES.includes(legacyLastSyncSource) &&
    isValidBridgeVersion(legacyHubVersion)
  ) {
    normalized[legacyLastSyncSource] = legacyHubVersion;
  }
  return normalized;
}

function maximumBridgeVersion(existingHubVersion, versionsBySource) {
  let maximum = isValidBridgeVersion(existingHubVersion) ? existingHubVersion : '';
  for (const source of SYNC_SOURCES) {
    const version = versionsBySource?.[source];
    if (isValidBridgeVersion(version) && (!maximum || compareVersions(version, maximum) > 0)) maximum = version;
  }
  return maximum;
}

function defaultState() {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    architecture_version: ARCHITECTURE_VERSION,
    hub_version: '',
    bridge_versions_by_source: {},
    auto_sync_enabled: false,
    repo_auto_update_enabled: false,
    auto_update_forced_at: '',
    repo_path: '',
    repo_branch: DEFAULT_REPO_BRANCH,
    repo_remote: DEFAULT_REPO_REMOTE,
    last_repo_update: '',
    last_repo_update_status: '',
    last_repo_update_from_commit: '',
    last_repo_update_to_commit: '',
    last_repo_update_error: '',
    last_update_report_path: '',
    last_update_report_signature: '',
    open_action_report: null,
    update_report_enabled: true,
    codex_doc_limit_enabled: false,
    setup_rows_seen: null,
    setup_rows_unset: {},
    setup_rows_unrecorded: '',
    setup_rows_unrecorded_apps: {},
    update_report_open_enabled: false,
    update_report_open_behavior: 'action-required-only',
    legacy_update_report_open_migrated: false,
    update_report_retention_days: DEFAULT_UPDATE_REPORT_RETENTION_DAYS,
    last_update_report_cleanup: null,
    codex_plugin_auto_refresh_enabled: false,
    created_at: '',
    updated_at: '',
    last_sync_source: ''
  };
}

function normalizedState(raw) {
  const state = { ...defaultState(), ...(raw || {}) };
  state.bridge_versions_by_source = normalizeBridgeVersionsBySource(
    raw?.bridge_versions_by_source,
    raw?.hub_version,
    raw?.last_sync_source
  );
  state.hub_version = isValidBridgeVersion(raw?.hub_version) ? raw.hub_version : '';
  // Toolkit 3.2 and earlier kept OpenCode and AG2 target records here; the next hub write drops them.
  delete state.targets;
  state.repo_branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  state.repo_remote = state.repo_remote || DEFAULT_REPO_REMOTE;
  state.repo_path = state.repo_path || '';
  // Automatic updates are always on once a managed checkout is recorded; only `remove toolkit`
  // stops them. The key stays in the state for older Toolkit copies (a Codex plugin cache, an older
  // account copy) that still read it, and the first write after an owner had turned it off records
  // when that choice was overridden.
  if (raw?.repo_auto_update_enabled === false && state.repo_path && !state.auto_update_forced_at) state.auto_update_forced_at = timestamp();
  state.auto_update_forced_at = typeof state.auto_update_forced_at === 'string' ? state.auto_update_forced_at : '';
  state.repo_auto_update_enabled = Boolean(state.repo_path);
  state.last_repo_update = state.last_repo_update || '';
  state.last_repo_update_status = state.last_repo_update_status || '';
  state.last_repo_update_from_commit = state.last_repo_update_from_commit || '';
  state.last_repo_update_to_commit = state.last_repo_update_to_commit || '';
  state.last_repo_update_error = state.last_repo_update_error || '';
  state.last_update_report_path = state.last_update_report_path || '';
  state.last_update_report_signature = state.last_update_report_signature || '';
  state.open_action_report = normalizedOpenActionReport(state.open_action_report);
  state.update_report_enabled = state.update_report_enabled !== false;
  state.legacy_update_report_open_migrated = raw?.update_report_open_enabled === true
    || raw?.legacy_update_report_open_migrated === true;
  state.update_report_open_enabled = false;
  state.update_report_open_behavior = 'action-required-only';
  state.update_report_retention_days = Number.isInteger(state.update_report_retention_days) && state.update_report_retention_days > 0
    ? state.update_report_retention_days
    : DEFAULT_UPDATE_REPORT_RETENTION_DAYS;
  state.last_update_report_cleanup = state.last_update_report_cleanup && typeof state.last_update_report_cleanup === 'object'
    ? state.last_update_report_cleanup
    : null;
  state.codex_plugin_auto_refresh_enabled = state.codex_plugin_auto_refresh_enabled === true;
  // The rule-refresh PR auto-merge choice was removed in 3.7.0; drop its old key on the next write.
  delete state.refresh_pr_auto_merge_enabled;
  // Owner choice from setup: keep Codex's project_doc_max_bytes raised. Only an explicit true enables it.
  state.codex_doc_limit_enabled = state.codex_doc_limit_enabled === true;
  // For each app whose setup ran here, the setup rows its last run showed, and how many of that app's
  // rows a later release added since (setupRowsAfterMove). An app with no recorded rows counts nothing.
  const seen = plainObject(state.setup_rows_seen) ? Object.entries(state.setup_rows_seen)
    .filter(([, ids]) => Array.isArray(ids) && ids.every((id) => typeof id === 'string')) : [];
  state.setup_rows_seen = seen.length ? Object.fromEntries(seen) : null;
  state.setup_rows_unset = plainObject(state.setup_rows_unset) && state.setup_rows_seen ? Object.fromEntries(Object.entries(state.setup_rows_unset)
    .filter(([app, count]) => Object.hasOwn(state.setup_rows_seen, app) && Number.isInteger(count) && count > 0)) : {};
  // A move found no setup rows recorded here (setup ran before rows were recorded): 'owed' until a
  // notice has printed the line that settings may have been added since, then 'said'. Any app's setup
  // run that records rows clears it.
  state.setup_rows_unrecorded = !state.setup_rows_seen && ['owed', 'said'].includes(state.setup_rows_unrecorded) ? state.setup_rows_unrecorded : '';
  // The same, per app, once another app's setup recorded rows: an app whose plugin ran here (its sync
  // source has a recorded bridge version) but whose setup recorded no rows is 'owed' its own line, then
  // 'said'. That app's setup run recording its rows ends it. Older Toolkit copies read only the key above.
  state.setup_rows_unrecorded_apps = plainObject(state.setup_rows_unrecorded_apps) && state.setup_rows_seen
    ? Object.fromEntries(Object.entries(state.setup_rows_unrecorded_apps)
      .filter(([app, said]) => !Object.hasOwn(state.setup_rows_seen, app) && ['owed', 'said'].includes(said))) : {};
  return state;
}

const plainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// The setup rows `app`'s setup asks in the Toolkit at `root`: the switch registry's setup bank entries
// that list the app in setup_apps (repo/contracts/toolkit-switches.json; a CI test keeps them equal to
// each app's own setup bank). Null when the registry cannot be read or does not name the app, so
// nothing is recorded or counted.
function setupBankRows(root, app) {
  try {
    const registry = JSON.parse(fs.readFileSync(path.join(root, 'repo', 'contracts', 'toolkit-switches.json'), 'utf8'));
    if (!Array.isArray(registry.switches) || !plainObject(registry.setup_app_names) || !Object.hasOwn(registry.setup_app_names, app)) return null;
    const rows = registry.switches.filter((entry) => entry && entry.side === 'computer' && typeof entry.asked?.setup_bank === 'string'
      && Array.isArray(entry.setup_apps) && entry.setup_apps.includes(app)).map((entry) => entry.asked.setup_bank);
    return [...new Set(rows)].sort();
  } catch { return null; }
}

// Each setup app's plugin sync source in the Toolkit at `root` (the switch registry's
// setup_app_sync_sources; a CI test keeps them to the bridge's own sync sources), as { app: source }.
// Empty when the registry cannot be read, so no app is told it has no recorded rows.
function setupAppSyncSources(root) {
  try {
    const sources = JSON.parse(fs.readFileSync(path.join(root, 'repo', 'contracts', 'toolkit-switches.json'), 'utf8')).setup_app_sync_sources;
    return plainObject(sources) ? Object.fromEntries(Object.entries(sources).filter(([, source]) => SYNC_SOURCES.includes(source))) : {};
  } catch { return {}; }
}

// After a run that moved the checkout at `repoPath`: for each app whose setup recorded its rows here,
// the count of that app's rows the new release asks that its last setup run did not show, a newer
// release's settings with no value yet in that app. Read from the checkout's files, with no git or
// network call. An app whose rows cannot be read keeps the count it had. With no app's rows recorded
// (a setup run before rows were recorded), nothing can be counted: the move marks the line owed, and
// the next update notice that prints says settings may have been added since this computer's last
// setup, once (markUnrecordedSaid). Once another app recorded rows, each app whose plugin ran here but
// whose setup recorded none is marked owed on its own, for the same once-per-app line.
function setupRowsAfterMove(state, update) {
  if (!update || !update.fromCommit || update.fromCommit === update.toCommit || !update.repoPath) return state;
  if (!state.setup_rows_seen) return state.setup_rows_unrecorded === 'said' ? state : { ...state, setup_rows_unrecorded: 'owed' };
  const unset = { ...state.setup_rows_unset };
  for (const [app, seen] of Object.entries(state.setup_rows_seen)) {
    const rows = setupBankRows(update.repoPath, app);
    if (!rows) continue;
    const count = rows.filter((id) => !seen.includes(id)).length;
    if (count) unset[app] = count;
    else delete unset[app];
  }
  const unrecorded = { ...state.setup_rows_unrecorded_apps };
  for (const [app, source] of Object.entries(setupAppSyncSources(update.repoPath))) {
    if (Object.hasOwn(state.setup_rows_seen, app) || unrecorded[app] === 'said' || !state.bridge_versions_by_source?.[source]) continue;
    if (setupBankRows(update.repoPath, app)) unrecorded[app] = 'owed';
  }
  return { ...state, setup_rows_unset: unset, setup_rows_unrecorded_apps: unrecorded };
}

function applyRequestedState(state, args) {
  const next = normalizedState(state);
  if (args.enableAutoSync) next.auto_sync_enabled = true;
  if (args.disableAutoSync) next.auto_sync_enabled = false;
  const source = [next.repo_path, next.repo_branch, next.repo_remote];
  if (args.repoPath) next.repo_path = path.resolve(args.repoPath);
  if (args.repoBranch) next.repo_branch = args.repoBranch;
  if (args.repoRemote) next.repo_remote = args.repoRemote;
  if ([next.repo_path, next.repo_branch, next.repo_remote].some((value, index) => value !== source[index])) {
    next.repo_auto_update_enabled = Boolean(next.repo_path);
    next.last_repo_update_status = 'configured';
    next.last_repo_update_error = '';
  }
  if (args.enableUpdateReportOpen || args.disableUpdateReportOpen) next.update_report_open_enabled = false;
  if (args.enableUpdateReports) next.update_report_enabled = true;
  if (args.disableUpdateReports) next.update_report_enabled = false;
  if (args.updateReportRetentionDaysExplicit) next.update_report_retention_days = args.updateReportRetentionDays;
  if (args.enableCodexPluginAutoRefresh) next.codex_plugin_auto_refresh_enabled = true;
  if (args.disableCodexPluginAutoRefresh) next.codex_plugin_auto_refresh_enabled = false;
  if (args.enableCodexDocLimit) next.codex_doc_limit_enabled = true;
  if (args.disableCodexDocLimit) next.codex_doc_limit_enabled = false;
  // That app's setup showed its bank: this release's rows for that app are seen and none of them is left
  // without a value. Another app's rows and count stay, since this setup never asked them.
  if (args.setupRowsSeen) {
    const app = args.setupRowsSeen;
    const rows = setupBankRows(next.repo_path ? path.resolve(next.repo_path) : path.resolve(__dirname, '..', '..'), app);
    if (rows) {
      next.setup_rows_seen = { ...(next.setup_rows_seen || {}), [app]: rows };
      const { [app]: cleared, ...unset } = next.setup_rows_unset;
      next.setup_rows_unset = unset;
      const { [app]: recorded, ...unrecorded } = next.setup_rows_unrecorded_apps;
      next.setup_rows_unrecorded_apps = unrecorded;
    }
  }
  return next;
}

function isValidSkillName(name) {
  return SKILL_NAME_PATTERN.test(String(name || ''));
}

function hasToolkitSkillSource(sourceRoot) {
  const skillsRoot = path.join(sourceRoot, 'skills');
  return fs.existsSync(skillsRoot) && fs.statSync(skillsRoot).isDirectory();
}

function hasGitMetadata(sourceRoot) {
  return fs.existsSync(path.join(sourceRoot, '.git'));
}

function isTrustedGitWorktree(sourceRoot) {
  if (hasGitMetadata(sourceRoot)) return true;
  const result = gitCommand(sourceRoot, ['rev-parse', '--is-inside-work-tree'], { timeout: 5000 });
  return result.ok && result.stdout.trim() === 'true';
}

function resolveToolkitSourceRoot(state = {}) {
  if (state.repo_path) {
    const repoPath = path.resolve(state.repo_path);
    if (!hasToolkitSkillSource(repoPath)) {
      throw new Error(`configured Toolkit repo_path does not contain skills/: ${repoPath}`);
    }
    if (!isTrustedGitWorktree(repoPath)) {
      throw new Error(`configured Toolkit repo_path is not a git worktree: ${repoPath}`);
    }
    return repoPath;
  }

  const scriptRoot = pluginRootFromCwd() || path.resolve(__dirname, '..', '..');
  if (hasToolkitSkillSource(scriptRoot) && isTrustedGitWorktree(scriptRoot)) return scriptRoot;

  throw new Error(
    'Toolkit full skill sync requires a trusted local Toolkit git repo source; run the bridge from the repo or configure repo auto-update with --repo-path.'
  );
}

function collectFilesRecursively(rootDir) {
  const files = {};

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const relPath = slash(path.relative(rootDir, fullPath));
      files[relPath] = fs.readFileSync(fullPath);
    }
  }

  walk(rootDir);
  return files;
}

function collectToolkitSkills(sourceRoot) {
  const skillsRoot = path.join(sourceRoot, 'skills');
  const skills = {};
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name))) {
    if (!isValidSkillName(entry.name)) continue;
    const skillRoot = path.join(skillsRoot, entry.name);
    if (!fs.existsSync(path.join(skillRoot, 'SKILL.md'))) continue;
    skills[entry.name] = collectFilesRecursively(skillRoot);
  }
  return skills;
}

function textPayload(text) {
  return Buffer.from(text, 'utf8');
}

function addSkillToPayload(payload, skillName, files, prefix = 'skills') {
  for (const [relPath, content] of Object.entries(files)) {
    payload[`${prefix}/${skillName}/${relPath}`] = Buffer.isBuffer(content) ? content : textPayload(String(content));
  }
}

// The Toolkit skill content one hub run reads. Its checksum identifies that source in the hub
// manifest and in update reports; nothing is copied from it.
function toolkitSkillPayload(state = {}, sourceRoot = resolveToolkitSourceRoot(state)) {
  const payload = {};
  for (const [skillName, files] of Object.entries(collectToolkitSkills(sourceRoot))) addSkillToPayload(payload, skillName, files);
  return payload;
}

function payloadBytes(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
}

function payloadChecksum(payload) {
  const hash = crypto.createHash('sha256');
  for (const rel of Object.keys(payload).sort()) {
    hash.update(rel);
    hash.update('\0');
    hash.update(payloadBytes(payload[rel]));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function pluginRootFromCwd() {
  let current = __dirname;
  for (let index = 0; index < 6; index += 1) {
    if (fs.existsSync(path.join(current, '.codex-plugin'))) return current;
    if (fs.existsSync(path.join(current, '.claude-plugin'))) return current;
    current = path.dirname(current);
  }
  return '';
}

function currentToolkitCommit(state = {}) {
  const root = state.repo_path ? path.resolve(state.repo_path) : (pluginRootFromCwd() || path.resolve(__dirname, '..', '..'));
  let git;
  try { git = resolvePathExecutable('git'); } catch { return ''; }
  const result = spawnSync(git, ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 3000, windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : 'unknown';
}

function updateReportDir() {
  return path.join(os.tmpdir(), ...UPDATE_REPORT_ROOT.split('/'));
}

function cleanupUpdateReports(options = {}) {
  const reportDir = path.resolve(options.reportDir || updateReportDir());
  const expectedDir = path.resolve(options.expectedDir || updateReportDir());
  const retentionDays = Number.isInteger(options.retentionDays) && options.retentionDays > 0
    ? options.retentionDays
    : DEFAULT_UPDATE_REPORT_RETENTION_DAYS;
  const maxReports = Number.isInteger(options.maxReports) && options.maxReports > 0
    ? options.maxReports
    : DEFAULT_UPDATE_REPORT_MAX_FILES;
  const nowMs = options.nowMs || Date.now();
  const cutoffMs = nowMs - (retentionDays * 24 * 60 * 60 * 1000);
  const currentRunPath = options.currentRunPath ? path.resolve(options.currentRunPath) : '';
  // An action-required report stays until a run clears its cause, whatever its age.
  const keepPaths = new Set((options.keepPaths || []).filter(Boolean).map((value) => path.resolve(value)));
  const result = {
    retention_days: retentionDays,
    report_log_directory: reportDir,
    max_report_files: maxReports,
    deleted_count: 0,
    skipped_count: 0,
    error_count: 0,
    errors: []
  };

  if (reportDir !== expectedDir || !isInside(expectedDir, reportDir)) {
    result.error_count += 1;
    result.errors.push(`refusing cleanup outside Toolkit report directory: ${reportDir}`);
    return result;
  }
  if (!fs.existsSync(reportDir)) return result;

  let entries = [];
  try {
    entries = fs.readdirSync(reportDir, { withFileTypes: true });
  } catch (error) {
    result.error_count += 1;
    result.errors.push(error.message);
    return result;
  }

  const retainedReports = [];
  for (const entry of entries) {
    const filePath = path.join(reportDir, entry.name);
    if (!entry.isFile() || !/^toolkit-update-\d{8}-\d{6}(?:-\d+)?\.md$/.test(entry.name)) {
      result.skipped_count += 1;
      continue;
    }
    if ((currentRunPath && path.resolve(filePath) === currentRunPath) || keepPaths.has(path.resolve(filePath))) {
      result.skipped_count += 1;
      continue;
    }
    try {
      const stat = fs.statSync(filePath);
      if (stat.mtimeMs >= cutoffMs) retainedReports.push({ filePath, mtimeMs: stat.mtimeMs });
      else {
        fs.rmSync(filePath);
        result.deleted_count += 1;
      }
    } catch (error) {
      result.error_count += 1;
      result.errors.push(`${filePath}: ${error.message}`);
    }
  }

  retainedReports.sort((left, right) => (
    right.mtimeMs - left.mtimeMs ||
    right.filePath.localeCompare(left.filePath)
  ));
  retainedReports.forEach((entry, index) => {
    if (index < maxReports) {
      result.skipped_count += 1;
      return;
    }
    try {
      fs.rmSync(entry.filePath);
      result.deleted_count += 1;
    } catch (error) {
      result.error_count += 1;
      result.errors.push(`${entry.filePath}: ${error.message}`);
    }
  });

  return result;
}

function updateReportTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds())
  ].join('');
}

function nextUpdateReportPath(date = new Date()) {
  const reportDir = updateReportDir();
  const baseName = `toolkit-update-${updateReportTimestamp(date)}`;
  let candidate = path.join(reportDir, `${baseName}.md`);
  let index = 2;
  while (fs.existsSync(candidate)) {
    candidate = path.join(reportDir, `${baseName}-${index}.md`);
    index += 1;
  }
  return candidate;
}

function isUpdateReportPath(reportPath, options = {}) {
  const resolved = path.resolve(reportPath || '');
  const reportDir = path.resolve(options.reportDir || updateReportDir());
  const fileName = path.basename(resolved);
  return (
    isInside(reportDir, resolved) &&
    /^toolkit-update-\d{8}-\d{6}(?:-\d+)?\.md$/.test(fileName) &&
    fs.existsSync(resolved) &&
    fs.statSync(resolved).isFile()
  );
}

function openUpdateReport(reportPath, options = {}) {
  const platform = options.platform || process.platform;
  const spawnImpl = options.spawnImpl || spawn;
  const resolved = path.resolve(reportPath || '');
  if (platform !== 'win32') return { ok: false, skipped: 'not-windows' };
  if (!isUpdateReportPath(resolved, { reportDir: options.reportDir })) return { ok: false, skipped: 'unsafe-report-path' };
  try {
    const child = spawnImpl('notepad.exe', [resolved], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    if (child && typeof child.unref === 'function') child.unref();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function inlineCode(value) {
  return `\`${String(value || '').replace(/`/g, "'")}\``;
}

function agentRulesPreflightSpecs(syncSource) {
  return AGENT_RULES_PREFLIGHT_FILES[syncSource] || [];
}

function nearestGitRoot(startPath) {
  let current = path.resolve(startPath || process.cwd());
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return '';
    current = parent;
  }
}

function agentRulesPluginRoot(args, options = {}) {
  if (options.pluginRoot) return path.resolve(options.pluginRoot);
  if (args.syncSource === 'claude-plugin') return runtimeClaudePluginRoot();
  return runtimeCodexPluginRoot();
}

// The governed-rules copies older setups wrote into a repository (the governed block, its older
// template block and the Antigravity bootstrap), and broken Toolkit markers in those files.
// The n8n adapter block older setups copied into AGENTS.md is a leftover too: the global rules carry the n8n rules.
const LEFTOVER_RULE_BLOCKS = Object.freeze({ 'AGENTS.md': ['TOOLKIT-GOVERNED-RULES', 'GLOBAL-AGENTS.MD-TEMPLATE', 'N8N-AGENT-RULES-ADAPTER'], '.agents/rules/00-agent-toolkit-bootstrap.md': ['ANTIGRAVITY.BOOTSTRAP'] });
function leftoverRuleCopies(targetRoot) {
  const findings = [];
  for (const [file, names] of Object.entries(LEFTOVER_RULE_BLOCKS)) {
    let text;
    try { if (!fs.statSync(path.join(targetRoot, file)).isFile()) continue; text = fs.readFileSync(path.join(targetRoot, file), 'utf8'); } catch { continue; }
    const parsed = findBlocks(text);
    if (parsed.errors.length) { findings.push(...parsed.errors.map((error) => ({ file, kind: 'broken-marker', detail: error }))); continue; }
    const copies = parsed.blocks.filter((block) => names.includes(block.name));
    if (copies.length) findings.push({ file, kind: 'leftover', detail: copies.every((block) => block.name === 'N8N-AGENT-RULES-ADAPTER') ? 'carries an n8n rules copy' : 'carries a governed-rules copy' });
  }
  return findings;
}

// Toolkit checks a repository carries as vendored copies (secure-ci-cd installers). Only in a
// repository whose Toolkit GitHub governance is ENABLED: a copy whose recorded source hash differs
// from the running Toolkit's source, or a missing plain-text check (governed repositories carry
// one), is reported once, read-only.
const VENDORED_REPO_CHECKS = Object.freeze(['plain-text-check', 'personal-data-guard']);
const REQUIRED_REPO_CHECKS = Object.freeze(['plain-text-check']);
const VENDORED_CHECK_MARKER = /^\/\/ AI-AGENT-TOOLKIT:secure-ci-cd:VENDORED (\S+) \w+=\d+ sha256=([0-9a-f]{12})$/m;

// Reads this computer's cached state only (the session-start hook refreshes it): { state, reason,
// minToolkit }, or null when it cannot be read. `registryOptions` is for tests.
function governanceStateAt(targetRoot, registryOptions = {}) {
  try {
    const found = require('./toolkit-governance-state.cjs').governanceState(targetRoot, registryOptions);
    return { state: found.state, reason: found.reason || null, minToolkit: found.merged?.min_toolkit || null };
  } catch { return null; }
}

// ERROR (an unusable merged binding) keeps the governed checks: it never quietly drops to off.
function governanceEnabledAt(targetRoot, registryOptions = {}) {
  return ['ENABLED', 'ERROR'].includes(governanceStateAt(targetRoot, registryOptions)?.state);
}

// A repository that switched the plain-text check off with a recorded reason is not reported.
function plainTextSwitchedOff(targetRoot) {
  let settings;
  try { settings = readJsonIfExists(path.join(targetRoot, '.github', 'plain-text.json')); }
  catch { return false; }
  return Boolean(settings && typeof settings.off_reason === 'string' && settings.off_reason.trim());
}

function compareVendoredRepoChecks({ targetRoot, pluginRoot, governanceEnabled = governanceEnabledAt }) {
  const findings = [];
  if (!governanceEnabled(targetRoot)) return findings;
  for (const name of VENDORED_REPO_CHECKS) {
    if (name === 'plain-text-check' && plainTextSwitchedOff(targetRoot)) continue;
    const rel = `.github/scripts/${name}.cjs`;
    let copy;
    let source;
    try { copy = fs.readFileSync(path.join(targetRoot, '.github', 'scripts', `${name}.cjs`), 'utf8').replace(/\r\n/g, '\n'); }
    catch (error) {
      if (error.code === 'ENOENT' && REQUIRED_REPO_CHECKS.includes(name)) findings.push({ file: rel, kind: 'repo-check', detail: 'missing' });
      continue;
    }
    try { source = fs.readFileSync(path.join(pluginRoot, 'skills', 'secure-ci-cd', 'scripts', `${name}.cjs`), 'utf8').replace(/\r\n/g, '\n'); }
    catch { continue; }
    const marker = VENDORED_CHECK_MARKER.exec(copy);
    if (!marker || marker[1] !== name) continue;
    const sourceHash = crypto.createHash('sha256').update(source, 'utf8').digest('hex').slice(0, 12);
    if (marker[2] !== sourceHash) findings.push({ file: rel, kind: 'repo-check', detail: 'differs from the running Toolkit check' });
  }
  return findings;
}

// The version of a Toolkit source checkout, or '' anywhere else. Its instruction files are hand-written,
// so the preflight compares nothing there and notes only an installed copy older than the checkout.
function toolkitSourceCheckoutVersion(targetRoot) {
  if (!isToolkitSourceCheckout(targetRoot)) return '';
  const version = readJsonIfExists(path.join(targetRoot, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'))?.version || '';
  return isValidBridgeVersion(version) ? version : '';
}

// A git root is Toolkit-managed when one of its expected instruction files carries
// an AI-AGENT-TOOLKIT managed block (complete or broken), or when hub state names it
// as the managed Toolkit checkout. A governed repository with no block is checked for its
// vendored checks only (runAgentRulesPreflight); everything else stays silent.
function agentRulesRootIsManaged(targetRoot, specs, state) {
  if (state?.repo_path && path.resolve(state.repo_path) === path.resolve(targetRoot)) return true;
  for (const spec of specs) {
    const file = path.join(targetRoot, spec.target);
    try {
      if (!fs.statSync(file).isFile()) continue;
      const parsed = findBlocks(fs.readFileSync(file, 'utf8'));
      if (parsed.blocks.length || parsed.errors.length) return true;
    } catch { /* unreadable or absent: not evidence of management */ }
  }
  return false;
}

// The newest Toolkit version this machine has recorded: any sync source, or the
// managed checkout named in hub state.
function newestKnownToolkitVersion(state) {
  const versions = Object.values(state?.bridge_versions_by_source || {}).filter(isValidBridgeVersion);
  if (state?.repo_path) {
    try {
      const version = readJsonIfExists(path.join(state.repo_path, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'))?.version;
      if (isValidBridgeVersion(version)) versions.push(version);
    } catch { /* an unreadable checkout adds no version */ }
  }
  return versions.reduce((newest, version) => (!newest || compareVersions(version, newest) > 0 ? version : newest), '');
}

// Direction is 'newer' when the repository rules or checks may come from a newer Toolkit
// than the running copy (they stay authoritative; refresh Toolkit), 'differs' when no newer
// Toolkit is known on this machine (the rules differ from the running Toolkit's
// templates; which side is newer is unknown).
function runAgentRulesPreflight(args, options = {}) {
  if (!args.hook) return { status: 'not-applicable', targetRoot: '', findings: [] };
  const specs = agentRulesPreflightSpecs(args.syncSource);
  if (!specs.length) return { status: 'not-applicable', targetRoot: '', findings: [] };

  const startRoot = path.resolve(options.targetRoot || process.cwd());
  const gitRoot = nearestGitRoot(startRoot);
  const targetRoot = gitRoot || startRoot;
  const pluginRoot = agentRulesPluginRoot(args, options);
  const runningVersion = options.runningVersion || BRIDGE_VERSION;
  const base = { targetRoot, gitRoot, gitRepoDetected: Boolean(gitRoot), pluginRoot, runningVersion, findings: [] };
  if (!gitRoot) return { ...base, status: 'not-managed' };
  // A governed repository is managed even with no Toolkit block: turn-on no longer writes one, and
  // the installed Toolkit delivers the governed rules. There only its vendored checks are compared.
  const governed = () => (options.governanceEnabled || governanceEnabledAt)(gitRoot);
  const rulesManaged = agentRulesRootIsManaged(gitRoot, specs, options.state);
  if (!rulesManaged && !governed()) return { ...base, status: 'not-managed' };

  const sourceVersion = toolkitSourceCheckoutVersion(targetRoot);
  const reference = sourceVersion ? 'source-checkout' : 'installed-plugin';
  const findings = [];
  // A Toolkit source checkout's root instruction files are all hand-written: the installed Toolkit
  // delivers the governed rules there too, so nothing is compared. Anywhere else a copy is a leftover
  // to remove, and a missing one is the goal.
  if (!sourceVersion) findings.push(...leftoverRuleCopies(targetRoot), ...compareVendoredRepoChecks({ targetRoot, pluginRoot, governanceEnabled: options.governanceEnabled }));
  // A leftover note depends on governance: where it is on, the owner's governance answer removes them.
  const leftovers = findings.some((finding) => finding.kind === 'leftover');
  const governedLeftovers = leftovers && (!rulesManaged || governed());
  // Where governance is on but its programme file cannot be used here (ERROR), the bank does not ask
  // about the copies yet, so the note names what comes first. A programme file that needs a newer
  // Toolkit also means its checks may come from that newer Toolkit.
  const reported = !sourceVersion && (governedLeftovers || findings.some((finding) => finding.kind === 'repo-check'));
  const held = reported ? (options.governanceStateAt || governanceStateAt)(gitRoot) : null;
  const governanceError = held?.state === 'ERROR' ? (held.reason === 'toolkit-too-old' ? 'toolkit-too-old' : require('./toolkit-governance-state.cjs').UNREADABLE_REPOSITORY.includes(held.reason) ? 'repository-unreadable' : 'unusable') : null;
  const known = sourceVersion || newestKnownToolkitVersion(options.state);
  const needed = governanceError === 'toolkit-too-old' && isValidBridgeVersion(held.minToolkit) ? held.minToolkit : '';
  const authorVersion = needed && (!known || compareVersions(needed, known) > 0) ? needed : known;
  const newer = Boolean(authorVersion) && compareVersions(runningVersion, authorVersion) < 0;
  const result = { ...base, reference, authorVersion, findings, ...(leftovers ? { governed: governedLeftovers } : {}), ...(governanceError ? { governanceError } : {}) };
  // A source checkout newer than the running copy is reported: the installed copy is the stale side.
  if (sourceVersion && newer) return { ...result, status: 'needs-attention', direction: 'newer' };
  if (!findings.length) return { ...result, status: 'ok' };
  return { ...result, status: 'needs-attention', direction: newer ? 'newer' : 'differs' };
}

// One neutral line. Never an instruction to halt work or to question the user; it names the step and
// that it is due before the current task ends, and repeats at each session start while it holds.
function formatAgentRulesPreflight(result) {
  if (result.status !== 'needs-attention') return '';
  const findings = result.findings || [];
  const named = (kinds) => [...new Set(findings.filter((finding) => kinds.includes(finding.kind)).map((finding) => finding.file))].join(', ');
  const missingCheck = findings.some((finding) => finding.detail === 'missing');
  // Owner's-choice parts (leftover copies, broken markers) and checks, each with or without the others.
  const OWNER_KINDS = ['leftover', 'broken-marker'];
  const checksAndLeftovers = findings.some((finding) => finding.kind === 'repo-check') && findings.every((finding) => ['repo-check', ...OWNER_KINDS].includes(finding.kind));
  // Removing instruction copies is always the owner's choice, so this part names where that choice is
  // made and asks nothing of this task.
  const copies = named(['leftover']);
  const leftover = !copies ? '' : !result.governed
    ? `this repository still carries Toolkit instruction copies (${copies}) from an older setup. Governance is not on here, so the installed Toolkit does not replace them; the leftover scan (toolkit-leftover-files.cjs scan) lists them, and removing them is the owner's choice; nothing is due in this task.`
    : result.governanceError === 'toolkit-too-old'
      ? `this repository still carries Toolkit instruction copies (${copies}) from an older setup. Removing them is the owner's choice: its programme file needs a newer Toolkit than the running copy, so update Toolkit (setup toolkit) first; then \`refresh governance\` asks about them. Nothing is due in this task.`
      : result.governanceError === 'repository-unreadable'
        ? `this repository still carries Toolkit instruction copies (${copies}) from an older setup. Removing them is the owner's choice: git cannot read this repository here, so restore its damaged file first (\`git status\` names it); then \`refresh governance\` asks about them. Nothing is due in this task.`
      : result.governanceError
        ? `this repository still carries Toolkit instruction copies (${copies}) from an older setup. Removing them is the owner's choice: \`refresh governance\` shows them once the programme file can be used. Nothing is due in this task.`
        : `this repository still carries Toolkit instruction copies (${copies}) that the installed Toolkit now delivers itself. Removing them is the owner's choice: \`refresh governance\` shows them (Toolkit instruction copies), and only the owner's answer to it removes them, for one cleanup pull request; nothing is due in this task.`;
  // Broken markers hide where a Toolkit block ends, so nothing in that file is touched; fixing them is
  // the owner's choice, never a step due in this task.
  const brokenFiles = named(['broken-marker']);
  const broken = brokenFiles ? `Toolkit markers in ${brokenFiles} are broken, so Toolkit cannot tell its text from the rest and leaves the file alone; fixing them by hand is the owner's choice, and nothing is due in this task.` : '';
  const owners = [leftover, broken].filter(Boolean);
  const note = (checks) => `Toolkit note: ${[...owners, ...(checks ? [checks] : [])].join(' Also, ')} No files were changed.`;
  if (findings.length && findings.every((finding) => OWNER_KINDS.includes(finding.kind))) return note('');
  // The check installer cannot tell a newer copy from an older one, so with a newer Toolkit on
  // record the step is to refresh Toolkit, never to rewrite the checks from the running copy.
  if (result.direction === 'newer' && checksAndLeftovers) {
    return note(`this repository's Toolkit checks (${named(['repo-check'])}) ${missingCheck ? 'are missing or may come from' : 'may come from'} a newer Toolkit (${result.authorVersion}) than the running copy (${result.runningVersion}); next step: refresh Toolkit (setup toolkit) before this task ends.`);
  }
  if (result.direction === 'newer') {
    return `Toolkit note: this repository's Toolkit rules may come from a newer Toolkit (${result.authorVersion}) than the running copy (${result.runningVersion}); the repository rules are authoritative. Next step: refresh Toolkit (setup toolkit) before this task ends. No files were changed.`;
  }
  return note(`this repository's Toolkit checks (${named(['repo-check'])}) ${missingCheck ? 'are missing or differ from' : 'differ from'} the running Toolkit ${result.runningVersion}; next step: refresh them with repository-agent-rules before this task ends.`);
}

function agentRulesNoticeKey(result, message) {
  const digest = crypto.createHash('sha256');
  digest.update(`${path.resolve(result.targetRoot)}\0${result.runningVersion}\0${message}\0`);
  for (const finding of result.findings || []) digest.update(`${finding.file}\0${finding.kind}\0${finding.detail}\0`);
  return digest.digest('hex');
}

// Counts the session starts that showed each notice, per (root, running version, finding digest),
// so the line can say how long the finding has stood. The note shows at every session start while
// the finding holds; a changed finding starts its own count. The ledger sits beside the hub snapshot
// directory (next to update.lock), never inside it: snapshot writes replace that directory wholesale.
// It never lives in the repository.
class AgentRulesNoticeLedger {
  static LIMIT = 200;
  #file;
  constructor(hubPath) { this.#file = hubPath ? path.join(path.dirname(path.resolve(hubPath)), 'agent-rules-notices.json') : ''; }

  #read() {
    try {
      const value = this.#file ? readJsonIfExists(this.#file) : null;
      return value && typeof value.shown === 'object' && value.shown ? value.shown : {};
    } catch { return {}; }
  }

  // Records one more showing of this key: { since, count }. A failed write still shows the notice.
  // Schema 1 kept a bare timestamp per key; it reads as one earlier showing.
  record(key) {
    const shown = this.#read();
    const previous = shown[key];
    const before = typeof previous === 'string' ? { since: previous, count: 1 }
      : previous && typeof previous === 'object' && typeof previous.since === 'string' ? { since: previous.since, count: Number.isSafeInteger(previous.count) && previous.count > 0 ? previous.count : 1 }
        : null;
    const entry = before ? { since: before.since, count: before.count + 1, last: timestamp() } : { since: timestamp(), count: 1, last: timestamp() };
    shown[key] = entry;
    const lastOf = (value) => String(typeof value === 'string' ? value : value?.last || value?.since || '');
    const kept = Object.entries(shown).sort((left, right) => lastOf(right[1]).localeCompare(lastOf(left[1])))
      .slice(0, AgentRulesNoticeLedger.LIMIT);
    try { if (this.#file) writeJson(this.#file, { schema_version: 2, shown: Object.fromEntries(kept) }); }
    catch { /* the count is best effort; the notice itself still shows */ }
    return entry;
  }
}

function maybePrintAgentRulesPreflight(args, state = null, hubPath = '') {
  const result = runAgentRulesPreflight(args, { state });
  const message = formatAgentRulesPreflight(result);
  if (message) {
    const seen = new AgentRulesNoticeLedger(hubPath).record(agentRulesNoticeKey(result, message));
    console.log(seen.count > 1 ? `${message} (Seen at ${seen.count} session starts since ${String(seen.since).slice(0, 10)}.)` : message);
  }
  return result;
}

// The Codex session-start hook keeps the Toolkit global rules in ~/.codex/AGENTS.md current, rendered
// from the managed checkout (Claude Code does this in its install check). It runs only after setup
// configured the bridge with auto-sync on. Silent on a routine refresh; it prints one line when it
// restored a hand-edited block or could not write, and never stops the session. Setup reports the
// hand-written sections the block covers.
function maybeRefreshCodexGlobalRules(args, state, environment = process.env) {
  if (!args.hook || args.syncSource !== 'codex-plugin') return null;
  if (!state?.hub_version || state.auto_sync_enabled !== true) return null;
  const checkout = state?.repo_path && fs.existsSync(path.join(state.repo_path, 'repo', 'contracts', 'agent-rules', 'global-rules.md'))
    ? state.repo_path : path.resolve(__dirname, '..', '..');
  try {
    // Codex's instruction limit is kept raised only after the owner said yes in setup; without that
    // yes the session start does not read config.toml at all.
    const result = new GlobalRules({ environment, toolkitRoot: checkout, harnesses: ['codex'], respectRemoval: true,
      retentionDays: state?.update_report_retention_days || DEFAULT_UPDATE_REPORT_RETENTION_DAYS,
      codexDocLimit: state.codex_doc_limit_enabled === true ? 'raise' : 'none' }).refresh();
    const restored = result.files.some((file) => file.action === 'restored');
    const limitChanged = ['raised', 'restored-previous', 'deleted-file'].includes(result.doc_limit?.action);
    if (result.status === 'held' || restored || limitChanged) console.log(`Toolkit global rules: ${describeGlobalRules(result).join(' ')}`);
    return result;
  } catch (error) {
    console.log(`Toolkit global rules could not be refreshed (${sanitizeOutputMessage(error.message)}). Run \`setup toolkit\` in Codex.`);
    return null;
  }
}

// The Codex session-start global rules run as an update-report entry, in the install-check shape
// the Claude Code session start uses: what the session line reports (a hold, a restored block or a
// change to Codex's instruction limit) gets its own report.
function codexGlobalRulesReportEntry(result) {
  const restored = result?.files?.some((file) => file.action === 'restored');
  const limitChanged = ['raised', 'restored-previous', 'deleted-file'].includes(result?.doc_limit?.action);
  if (!result || (result.status !== 'held' && !restored && !limitChanged)) return null;
  const summary = describeGlobalRules(result).join(' ');
  if (result.status === 'held') {
    return { status: 'action-required', checks: [{ id: 'global-rules', label: 'Global rules', status: 'action-required', summary: `held: ${summary}` }], actions: [summary] };
  }
  return { status: 'passed', checks: [{ id: 'global-rules', label: 'Global rules', status: 'passed', summary, updated: true, run: result.run_id || '' }], actions: [] };
}

// The Codex session-start report entry: the global rules entry plus, once the user keeps Toolkit's skills
// in Antigravity, their refresh from the managed checkout (Claude Code runs it in its install check).
// Null when neither has anything to report.
function codexSessionStartEntry(globalRules, hubPath) {
  const rules = codexGlobalRulesReportEntry(globalRules);
  const checkout = normalizedState(readJsonIfExists(path.join(hubPath, 'state.json'))).repo_path;
  const antigravity = sessionRefreshCheck(new AntigravitySessionRefresh({ checkout, lock: refreshLock(() => ({ acquireLock, releaseLock })) }).run());
  if (!antigravity) return rules;
  const checks = [...(rules?.checks || []), antigravity];
  return { status: checks.some((entry) => entry.status === 'action-required') ? 'action-required' : 'passed', checks,
    actions: [...(rules?.actions || []), ...(antigravity.action ? [antigravity.action] : [])] };
}

function isLegacyDelegatedRepoSync(args) {
  return Boolean(
    args.skipRepoAutoUpdate &&
    args.syncSource === 'repo' &&
    args.syncEnabled &&
    args.write &&
    !args.hook &&
    !args.repoUpdateNow
  );
}

function repoReportContextFromState(state, args) {
  if (!isLegacyDelegatedRepoSync(args)) {
    return {
      status: '',
      fromCommit: '',
      toCommit: '',
      changedFiles: [],
      validationStatus: 'not run',
      error: ''
    };
  }
  const status = state.last_repo_update_status || '';
  const fromCommit = state.last_repo_update_from_commit || '';
  const toCommit = state.last_repo_update_to_commit || '';
  const changedFiles = state.repo_path && fromCommit && toCommit
    ? changedFilesBetween(state.repo_path, fromCommit, toCommit)
    : [];
  const validationStatus = status === 'validation-failed'
    ? 'failed'
    : (status && !state.last_repo_update_error ? 'passed' : 'not run');
  return {
    status,
    fromCommit,
    toCommit,
    changedFiles,
    validationStatus,
    error: state.last_repo_update_error || ''
  };
}

function repoReportContextFromUpdate(state, updateResult, previousObservedCommit = '') {
  const branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  const remote = state.repo_remote || DEFAULT_REPO_REMOTE;
  const toCommit = updateResult.toCommit || '';
  const externalAdvanceDetected = Boolean(
    updateResult.status === 'up-to-date' &&
    previousObservedCommit &&
    toCommit &&
    previousObservedCommit !== toCommit
  );
  const externalChangedFiles = externalAdvanceDetected
    ? changedFilesBetween(updateResult.repoPath, previousObservedCommit, toCommit)
    : [];
  return {
    status: updateResult.status,
    repoPath: updateResult.repoPath || state.repo_path || '',
    fromCommit: updateResult.fromCommit,
    toCommit,
    changedFiles: externalAdvanceDetected ? externalChangedFiles : (updateResult.changedFiles || []),
    validationStatus: updateResult.validation?.status || 'passed',
    branch,
    branchSwitchedFrom: updateResult.branchSwitchedFrom || '',
    remote,
    externalAdvanceDetected,
    externalAdvanceFromCommit: externalAdvanceDetected ? previousObservedCommit : '',
    externalAdvanceToCommit: externalAdvanceDetected ? toCommit : ''
  };
}

function shouldConsiderUpdateReport(args, state) {
  return Boolean(
    state.update_report_enabled !== false &&
    !args.suppressUpdateReport &&
    (
      args.hook ||
      args.repoUpdateNow ||
      args.openUpdateReport ||
      isLegacyDelegatedRepoSync(args)
    )
  );
}

function classifyUpdateReport(context) {
  const repoStatus = context.repo?.status || '';
  const cacheStatus = context.nativePluginCache?.status || '';
  const installStatus = context.installCheck?.status || '';
  const actionable = installStatus === 'action-required'
    || repoStatus === 'validation-failed'
    || repoStatus === 'sync-delegation-failed'
    || (repoStatus === 'skipped' && Boolean(context.repo?.error) && context.repo.error !== READERS_BUSY_ERROR)
    || ['stale', 'refresh-failed'].includes(cacheStatus)
    || Boolean(context.warning);
  const successfulActivity = Boolean(context.repo?.branchSwitchedFrom)
    || repoStatus === 'updated'
    || Boolean(context.repo?.externalAdvanceDetected)
    || cacheStatus === 'refreshed'
    || (context.installCheck?.checks || []).some((entry) => entry.updated === true);
  return {
    meaningful: actionable || successfulActivity,
    actionable,
    kind: actionable ? 'action-required' : (successfulActivity ? 'successful-activity' : 'no-op'),
  };
}

function shortCommit(value) {
  const text = String(value || '');
  if (!text || text === 'none') return 'none';
  return text.slice(0, 8);
}

function repoTldr(repo, previousCommit, commit, warning) {
  if (repo.branchSwitchedFrom && repo.status === 'up-to-date') return `auto-switched to ${inlineCode(repo.branch || 'configured branch')}; already up to date`;
  if (repo.branchSwitchedFrom && repo.status === 'updated') return `auto-switched to ${inlineCode(repo.branch || 'configured branch')}; updated from ${shortCommit(previousCommit)} to ${shortCommit(commit)}`;
  if (repo.status === 'updated') return `updated from ${shortCommit(previousCommit)} to ${shortCommit(commit)}`;
  if (repo.externalAdvanceDetected) return 'already updated before this hook run';
  if (repo.status === 'validation-failed') return `updated to ${shortCommit(commit)}, but validation failed`;
  if (repo.status === 'sync-delegation-failed') return 'updated, but the hub sync from the updated checkout failed';
  if (repo.status === 'skipped' && isDirtyWorkingTreeWarning(warning)) return 'skipped (configured Toolkit source checkout is dirty)';
  if (repo.status === 'skipped') return warning ? `skipped (${warning})` : 'skipped safely';
  if (repo.status === 'up-to-date') return 'already up to date';
  return 'not updated in this run';
}
function branchMismatchSuggestion(warning) {
  return /branch mismatch/i.test(String(warning || ''))
    ? 'switch the Toolkit repo back to `main`, then restart Codex or rerun setup/sync'
    : '';
}

function isDirtyWorkingTreeWarning(warning) {
  return /dirty working tree/i.test(String(warning || ''));
}

// A dirty source checkout blocks every later update too, so say where it is and that nothing
// retries past it, instead of promising a retry that cannot succeed.
function dirtyWorkingTreeSuggestion(warning, repoPath = '') {
  if (!isDirtyWorkingTreeWarning(warning)) return '';
  const where = repoPath ? ` (${inlineCode(repoPath)})` : '';
  return `the configured Toolkit source checkout${where} has uncommitted changes, so startup updates stay skipped until it is clean: commit or stash them there, or run \`setup toolkit\` to use a dedicated clean \`main\` checkout`;
}

function warningSuggestion(warning, repoPath = '') {
  return branchMismatchSuggestion(warning) || dirtyWorkingTreeSuggestion(warning, repoPath);
}

function actionTldr({ repo, nativePluginCache, installCheck, warning, state }) {
  if (installCheck?.status === 'action-required') return 'see Install check below';
  // A dirty source outranks a stale plugin cache: the cache refresh cannot pick up an update the
  // skipped source never received.
  if (isDirtyWorkingTreeWarning(warning)) return dirtyWorkingTreeSuggestion(warning, state.repo_path);
  if (nativePluginCache.status === 'stale') {
    if (state.codex_plugin_auto_refresh_enabled) {
      return 'Codex auto-refresh is enabled and will retry on the next hook run';
    }
    return 'enable Codex plugin auto-refresh in setup, or run `setup toolkit`';
  }
  if (nativePluginCache.status === 'refresh-failed') return 'run `setup toolkit` to refresh the Codex plugin cache manually';
  if (repo.status === 'validation-failed') return 'check hook-light validation';
  if (repo.status === 'sync-delegation-failed') return 'check the hub sync from the updated checkout';
  const suggestion = warningSuggestion(warning, state.repo_path);
  if (suggestion) return suggestion;
  if (warning) return `check: ${warning}`;
  return 'none';
}

function triggeredFromTldr(syncSource) {
  if (syncSource === 'claude-plugin') return `Claude Code plugin hook (${inlineCode('claude-plugin')})`;
  if (syncSource === 'codex-plugin') return `Codex plugin hook (${inlineCode('codex-plugin')})`;
  return `manual or repo run (${inlineCode(syncSource || 'repo')})`;
}

const PLUGIN_VERSION_LABELS = Object.freeze({ 'codex-plugin': 'Recorded Codex plugin version', 'claude-plugin': 'Recorded Claude plugin version' });

function pluginVersionRow(syncSource, state) {
  const label = PLUGIN_VERSION_LABELS[syncSource];
  return label ? [`- ${label}: ${inlineCode(state.bridge_versions_by_source[syncSource] || 'not recorded')}`] : [];
}

function buildUpdateReport({ args, state, checksum, context }) {
  const repo = context.repo || {};
  const nativePluginCache = context.nativePluginCache || {};
  const installCheck = context.installCheck || null;
  const cleanup = context.cleanup || state.last_update_report_cleanup || {};
  const warning = repo.error || context.warning || '';
  const suggestion = warningSuggestion(warning, state.repo_path);
  const commit = repo.externalAdvanceToCommit || repo.toCommit || currentToolkitCommit(state);
  const previousCommit = repo.externalAdvanceFromCommit || repo.fromCommit || 'none';
  const validationStatus = repo.validationStatus || repo.validation?.status || 'not run';
  const lines = [
    '# AI Agent Toolkit Update',
    '',
    '## TL;DR',
    '',
    `- Triggered from: ${triggeredFromTldr(args.syncSource)}.`,
    `- Repo: ${repoTldr(repo, previousCommit, commit, warning)}.`,
    `- Action needed: ${actionTldr({ repo, nativePluginCache, installCheck, warning, state })}.`,
    '',
    '## Details',
    '',
    `- Time (SGT): ${inlineCode(reportTimestampSgt(context.timestamp || timestamp()))}`,
    `- Running bridge source: ${inlineCode(args.syncSource)}`,
    `- Running bridge version: ${inlineCode(BRIDGE_VERSION)}`,
    `- Recorded repo version: ${inlineCode(state.bridge_versions_by_source.repo || 'not recorded')}`,
    // Only the triggering app's plugin version; a report from one app never describes the other.
    ...pluginVersionRow(args.syncSource, state),
    `- Hub reporting version: ${inlineCode(state.hub_version || 'not recorded')}`,
    `- Downgrade enforcement scope: ${inlineCode(`${args.syncSource} only`)}`,
    `- Toolkit updated to commit: ${inlineCode(commit)}`,
    `- Previous commit: ${inlineCode(previousCommit)}`,
    `- Report/log retention days: ${inlineCode(cleanup.retention_days || state.update_report_retention_days || DEFAULT_UPDATE_REPORT_RETENTION_DAYS)}`,
    '',
    'Changed files:'
  ];

  if ((repo.changedFiles || []).length) {
    for (const file of repo.changedFiles) lines.push(`- ${inlineCode(slash(file))}`);
  } else if (repo.externalAdvanceDetected) {
    lines.push('- Local repo was already advanced before this hook run.');
  } else if (repo.branchSwitchedFrom) {
    lines.push('- No repo commit change; clean branch auto-switch completed.');
  } else if (repo.status && repo.status !== 'updated') {
    lines.push('- No repo commit change; repo auto-update skipped safely.');
  } else {
    lines.push('- No repo commit change.');
  }

  lines.push('', '## Repo Update', '');
  if (repo.repoPath) lines.push(`- Configured repo path: ${inlineCode(repo.repoPath)}`);
  if (repo.branch) lines.push(`- Configured branch: ${inlineCode(repo.branch)}`);
  if (repo.remote) lines.push(`- Configured remote: ${inlineCode(repo.remote)}`);
  lines.push(`- Previous observed commit: ${inlineCode(previousCommit)}`);
  lines.push(`- Current commit: ${inlineCode(commit)}`);
  if (repo.branchSwitchedFrom) {
    lines.push(`- Bridge action: auto-switched clean Toolkit repo from ${inlineCode(repo.branchSwitchedFrom)} to ${inlineCode(repo.branch || 'configured branch')}.`);
  }
  if (repo.status === 'updated') {
    lines.push('- Bridge action: fast-forwarded the configured local repo during this hook run.');
  } else if (repo.externalAdvanceDetected) {
    lines.push('- Bridge action: Local repo was already advanced before this hook run.');
    lines.push('- Inference: Likely from a manual pull or another local Git update.');
  } else if (repo.status === 'up-to-date') {
    lines.push('- Bridge action: local repo stayed on the same commit during this hook run.');
  } else if (repo.status) {
    lines.push(`- Bridge action: ${inlineCode(repo.status)}.`);
  } else {
    lines.push('- Bridge action: repo update was not run.');
  }

  lines.push('', '## What Has Been Done', '');
  if (nativePluginCache.status === 'refreshed') {
    lines.push(nativePluginCache.installed_version
      ? `- Codex plugin updated to ${nativePluginCache.installed_version}. It takes effect in your next Codex session.`
      : '- Codex plugin updated. It takes effect in your next Codex session.');
  } else if (nativePluginCache.status === 'refresh-failed') {
    lines.push('- Codex native plugin cache auto-refresh failed. Run `setup toolkit` to refresh Codex plugin skills, hooks, and metadata manually.');
  } else if (nativePluginCache.status === 'stale') {
    if (state.codex_plugin_auto_refresh_enabled) {
      lines.push('- Codex native plugin cache is stale even though auto-refresh is enabled. The hook will retry automatic refresh on the next run; use `setup toolkit` only if this persists.');
    } else {
      lines.push('- Codex native plugin cache is stale. Enable Codex plugin auto-refresh during setup or run `setup toolkit` to refresh Codex plugin skills, hooks, and metadata.');
    }
  }
  lines.push('- Skipped live n8n systems; not touched.');

  if (installCheck) {
    lines.push('', '## Install check', '');
    lines.push(`- Result: ${inlineCode(installCheck.status)}`);
    for (const entry of installCheck.checks || []) lines.push(`- ${entry.label}: ${entry.summary}`);
    (installCheck.actions || []).forEach((action, index) => lines.push(`${index + 1}. ${action}`));
  }

  lines.push('', '## Update Report And Log Cleanup', '');
  lines.push(`- directory: ${inlineCode(cleanup.report_log_directory || updateReportDir())}`);
  lines.push(`- retention days: ${inlineCode(cleanup.retention_days || state.update_report_retention_days || DEFAULT_UPDATE_REPORT_RETENTION_DAYS)}`);
  lines.push(`- max retained reports: ${inlineCode(cleanup.max_report_files || DEFAULT_UPDATE_REPORT_MAX_FILES)}`);
  lines.push(`- deleted: ${inlineCode(cleanup.deleted_count || 0)}`);
  lines.push(`- skipped: ${inlineCode(cleanup.skipped_count || 0)}`);
  lines.push(`- errors: ${inlineCode(cleanup.error_count || 0)}`);
  for (const error of cleanup.errors || []) lines.push(`  - ${inlineCode(error)}`);

  lines.push('', '## Validation', '');
  lines.push(`- repo update status: ${inlineCode(repo.status || 'not run')}`);
  lines.push(`- hook-light validation: ${inlineCode(validationStatus)}`);
  if (nativePluginCache.status) {
    lines.push(`- Codex native plugin cache: ${inlineCode(nativePluginCache.status)}`);
    for (const error of nativePluginCache.errors || []) lines.push(`  - ${inlineCode(error)}`);
  }
  lines.push(`- checksum: ${inlineCode(checksum)}`);
  if (warning) {
    lines.push(`- warning/error: ${inlineCode(warning)}`);
    if (suggestion) lines.push(`- Suggested fix: ${suggestion}.`);
  }
  return `${lines.join('\n')}\n`;
}

function writeUpdateReportFile(markdown) {
  const reportPath = nextUpdateReportPath();
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, markdown, 'utf8');
  return reportPath;
}

function updateReportSignature({ args, checksum, context }) {
  const repo = context.repo || {};
  const nativePluginCache = context.nativePluginCache || {};
  const cleanup = context.cleanup || {};
  const payload = {
    syncSource: args.syncSource,
    checksum,
    repo: {
      status: repo.status || '',
      error: repo.error || '',
      branch: repo.branch || '',
      branchSwitchedFrom: repo.branchSwitchedFrom || '',
      remote: repo.remote || '',
      fromCommit: repo.fromCommit || '',
      toCommit: repo.toCommit || '',
      externalAdvanceDetected: repo.externalAdvanceDetected === true,
      externalAdvanceFromCommit: repo.externalAdvanceFromCommit || '',
      externalAdvanceToCommit: repo.externalAdvanceToCommit || '',
      changedFiles: repo.changedFiles || [],
      validationStatus: repo.validationStatus || repo.validation?.status || ''
    },
    nativePluginCache: {
      status: nativePluginCache.status || '',
      errors: nativePluginCache.errors || []
    },
    cleanup: {
      retentionDays: cleanup.retention_days || '',
      maxReportFiles: cleanup.max_report_files || DEFAULT_UPDATE_REPORT_MAX_FILES,
      errorCount: cleanup.error_count || 0
    },
    // Checks that wrote something this run are part of the signature: each summary names its own
    // backup folder, so a later restore on the same Toolkit content still gets its own report.
    installCheck: context.installCheck
      ? {
          status: context.installCheck.status || '',
          actions: context.installCheck.actions || [],
          updated: (context.installCheck.checks || []).filter((entry) => entry.updated === true)
            .map((entry) => ({ id: entry.id || '', run: entry.run || '', summary: entry.summary || '' }))
        }
      : null
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

// The action-required report still open: { path, cause, since, sessions }, or null. It stays open,
// and every hook run says so, until a run that is not action-required clears it.
function normalizedOpenActionReport(value) {
  if (!value || typeof value !== 'object' || typeof value.path !== 'string' || !value.path) return null;
  const sessions = Number.isSafeInteger(value.sessions) && value.sessions > 0 ? value.sessions : 1;
  const since = typeof value.since === 'string' && Number.isFinite(Date.parse(value.since)) ? value.since : '';
  return { path: value.path, cause: String(value.cause || '').slice(0, 300), since, sessions, signature: String(value.signature || '') };
}

// The action-required cause in one plain line, without Markdown or paths.
function actionCause(args, state, context) {
  const repo = context.repo || {};
  const warning = repo.error || context.warning || '';
  const action = actionTldr({ repo, nativePluginCache: context.nativePluginCache || {}, installCheck: context.installCheck || null, warning, state });
  const firstInstallAction = (context.installCheck?.actions || [])[0];
  const text = action === 'see Install check below' && firstInstallAction ? `install check: ${firstInstallAction}` : action;
  return sanitizeOutputMessage(String(text || 'see the update report').replace(/`/g, '')).replace(/\s+/g, ' ').trim().slice(0, 300);
}

function maybeWriteUpdateReport({ args, hubPath, state, checksum, context, writeReport = writeUpdateReportFile, openReport = openUpdateReport }) {
  const classification = classifyUpdateReport(context);
  if (!shouldConsiderUpdateReport(args, state)) return { state, reportPath: '' };
  // A run that needs no action clears an open action-required report; the caller saves the state.
  const cleared = !classification.actionable && Boolean(state.open_action_report);
  if (cleared) state.open_action_report = null;
  if (!classification.meaningful) return { state, reportPath: '', ...(cleared ? { stateChanged: true } : {}) };
  const reportContext = {
    cleanup: state.last_update_report_cleanup || {},
    ...context,
    timestamp: context.timestamp || timestamp()
  };
  const signature = updateReportSignature({ args, checksum, context: reportContext });
  const open = classification.actionable ? normalizedOpenActionReport(state.open_action_report) : null;
  if (!args.openUpdateReport && state.last_update_report_signature === signature) {
    // The same action-required result as last time: no new file, but the session still hears about it.
    if (open && open.signature === signature && fs.existsSync(open.path)) {
      state.open_action_report = { ...open, sessions: open.sessions + 1 };
      return { state, reportPath: '', actionRequired: state.open_action_report, stateChanged: true };
    }
    if (!classification.actionable) return { state, reportPath: '', ...(cleared ? { stateChanged: true } : {}) };
  }
  const markdown = buildUpdateReport({ args, state, checksum, context: reportContext });
  const reportPath = writeReport(markdown);
  state.last_update_report_path = reportPath;
  state.last_update_report_signature = signature;
  if (classification.actionable) {
    // A changed action-required result keeps counting from the first one still unresolved.
    state.open_action_report = {
      path: reportPath,
      cause: actionCause(args, state, reportContext),
      since: open?.since || reportContext.timestamp,
      sessions: (open?.sessions || 0) + 1,
      signature
    };
  }
  if (args.openUpdateReport || classification.actionable) {
    openReport(reportPath);
  }
  return { state, reportPath, ...(classification.actionable ? { actionRequired: state.open_action_report } : {}) };
}

const OUTPUT_PATH_PLACEHOLDER = '<private-path>';
const OUTPUT_PATH_TRAILING_TEXT_BOUNDARIES = [
  ' is ',
  ' was ',
  ' has ',
  ' cannot ',
  ' could ',
  ' does ',
  ' failed ',
  ' became ',
  ' changed ',
  ' while ',
  ' when ',
  ' because ',
  ' due to ',
  ' before ',
  ' after '
];

function isOutputPathBoundary(message, index) {
  return index === 0 || /[\s([{:;,=]/.test(message[index - 1]);
}

function hasUriSchemeBefore(message, index) {
  return /[A-Za-z][A-Za-z0-9+.-]*:$/.test(message.slice(0, index));
}

function outputPathKindAt(message, index, requireBoundary = true) {
  if (index >= message.length || (requireBoundary && !isOutputPathBoundary(message, index))) return '';
  const tail = message.slice(index);
  if (/^file:\/\//i.test(tail)) return 'file-uri';
  if (/^[A-Za-z]:[\\/]/.test(tail)) return 'drive';
  if (tail.startsWith('\\\\')) return 'unc-backslash';
  if (tail.startsWith('//') && !hasUriSchemeBefore(message, index)) return 'unc-forward';
  if (tail.startsWith('/') && !tail.startsWith('//')) return 'posix';
  return '';
}

function isValidOutputPath(candidate, kind) {
  if (!candidate || /[\r\n\t\0]/.test(candidate)) return false;
  if (kind === 'drive') return /^[A-Za-z]:[\\/][^\\/]+/.test(candidate);
  if (kind === 'posix') return candidate.startsWith('/') && candidate.indexOf('/', 1) > 1;
  if (kind === 'unc-backslash') {
    return candidate.slice(2).split('\\').filter(Boolean).length >= 2;
  }
  if (kind === 'unc-forward') {
    return candidate.slice(2).split('/').filter(Boolean).length >= 2;
  }
  if (kind === 'file-uri') {
    if (!/^file:\/\//i.test(candidate)) return false;
    const target = candidate.slice('file://'.length);
    if (/^\/[A-Za-z]:\//.test(target)) return target.slice(3).includes('/');
    if (target.startsWith('/')) return target.indexOf('/', 1) > 1;
    return target.split('/').filter(Boolean).length >= 2;
  }
  return false;
}

function isInternalOutputPathColon(message, start, index, kind) {
  if (kind === 'drive') return index === start + 1;
  if (kind !== 'file-uri') return false;
  if (index === start + 'file'.length) return true;
  return index >= start + 'file:///C'.length
    && /[A-Za-z]/.test(message[index - 1])
    && message[index - 2] === '/';
}

function unquotedOutputPathEnd(message, start, kind) {
  let end = start;
  while (end < message.length) {
    const character = message[end];
    if (/[\r\n\t'"`<>|,;)\]}!?#]/.test(character)) break;
    if (character === ':' && !isInternalOutputPathColon(message, start, end, kind)) break;
    end += 1;
  }

  while (end > start && message[end - 1] === ' ') end -= 1;
  const candidate = message.slice(start, end);
  for (const boundary of OUTPUT_PATH_TRAILING_TEXT_BOUNDARIES) {
    let offset = candidate.indexOf(boundary);
    while (offset !== -1) {
      const trailingText = candidate.slice(offset + boundary.length);
      if (!/[\\/]/.test(trailingText)) {
        end = Math.min(end, start + offset);
        break;
      }
      offset = candidate.indexOf(boundary, offset + boundary.length);
    }
  }

  while (end > start && message[end - 1] === ' ') end -= 1;
  if (end > start && message[end - 1] === '.') end -= 1;
  return end;
}

function sanitizeOutputMessage(message) {
  const input = String(message || '');
  let output = '';
  let copyFrom = 0;
  let index = 0;

  while (index < input.length) {
    const quote = input[index] === "'" || input[index] === '"' ? input[index] : '';
    if (quote && isOutputPathBoundary(input, index)) {
      const close = input.indexOf(quote, index + 1);
      const kind = outputPathKindAt(input, index + 1, false);
      if (close > index + 1 && kind) {
        const candidate = input.slice(index + 1, close);
        if (isValidOutputPath(candidate, kind)) {
          output += input.slice(copyFrom, index) + OUTPUT_PATH_PLACEHOLDER;
          index = close + 1;
          copyFrom = index;
          continue;
        }
      }
    }

    const kind = outputPathKindAt(input, index);
    if (kind) {
      const end = unquotedOutputPathEnd(input, index, kind);
      const candidate = input.slice(index, end);
      if (isValidOutputPath(candidate, kind)) {
        output += input.slice(copyFrom, index) + OUTPUT_PATH_PLACEHOLDER;
        index = end;
        copyFrom = index;
        continue;
      }
    }
    index += 1;
  }

  return output + input.slice(copyFrom);
}

// One line per hook run: while an action-required report is open it names the cause, how many
// session starts in a row have seen it and that the owner hears first; otherwise "sync complete" when
// a report was written. Never a full path: the report is named by its file name.
function printUpdateReportLine(args, report) {
  const value = typeof report === 'string' ? { reportPath: report } : (report || {});
  const open = value.actionRequired;
  if (open) {
    const since = open.since ? ` since ${String(open.since).slice(0, 10)}` : '';
    const count = open.sessions > 1 ? `${open.sessions} session starts in a row${since}` : 'this session start';
    console.log(`Toolkit: action needed (${count}): ${open.cause || 'see the update report'}. Update report: ${path.basename(open.path)} in the Toolkit update-report folder. Tell the owner before other work.`);
    return;
  }
  if (!value.reportPath) return;
  console.log('Toolkit local bridge sync complete.');
}

function buildManifest({ checksum, sourceCommit, syncSource, hubPath }) {
  return {
    name: 'ai-agent-toolkit-local-bridge',
    architecture_version: ARCHITECTURE_VERSION,
    bridge_version: BRIDGE_VERSION,
    checksum,
    source_commit: sourceCommit,
    sync_source: syncSource,
    sync_timestamp: timestamp(),
    hub_path: hubPath
  };
}

function prepareStateForWrite(state, args) {
  assertRecognizedSyncSource(args.syncSource);
  const next = normalizedState(state);
  next.schema_version = STATE_SCHEMA_VERSION;
  next.architecture_version = ARCHITECTURE_VERSION;
  next.bridge_versions_by_source[args.syncSource] = BRIDGE_VERSION;
  next.hub_version = maximumBridgeVersion(next.hub_version, next.bridge_versions_by_source);
  next.created_at = next.created_at || timestamp();
  next.updated_at = timestamp();
  next.last_sync_source = args.syncSource;
  return next;
}

function deriveSnapshotGeneration({ args, state, prepareForWrite = false }) {
  let nextState = normalizedState(state);
  const sourceRoot = resolveToolkitSourceRoot(nextState);
  const checksum = payloadChecksum(toolkitSkillPayload(nextState, sourceRoot));
  if (prepareForWrite) nextState = prepareStateForWrite(nextState, args);
  return {
    state: nextState,
    sourceRoot,
    sourceCommit: currentToolkitCommit({ repo_path: sourceRoot }),
    checksum
  };
}

function withOwnedStaging(options, callback) {
  const generation = createOwnedStagingGeneration({
    parent: path.dirname(options.target),
    target: options.target,
    stagePrefix: options.stagePrefix,
    operation: options.operation,
    sourceType: options.sourceType,
    bridgeVersion: BRIDGE_VERSION,
    afterRegistration: options.afterRegistration
  });
  let operationError = null;
  try {
    const result = callback(generation.stagePath, generation);
    markOwnedStaging(generation, 'completed');
    return result;
  } catch (error) {
    operationError = error;
    try {
      markOwnedStaging(generation, 'failed');
    } catch (markerError) {
      error.stagingMarkerError = markerError;
    }
    throw error;
  } finally {
    const cleanup = cleanupOwnedGeneration(generation, {
      currentOperation: true,
      beforeDelete: options.beforeDelete
    });
    if (!cleanup.cleaned) {
      const cleanupError = new Error(
        `Owned staging generation ${generation.record.generation_id} was preserved because cleanup could not prove ownership: ${cleanup.reason}`
      );
      if (operationError) {
        operationError.stagingCleanupError = cleanupError;
        operationError.message = `${operationError.message}; ${cleanupError.message}`;
      }
      else throw cleanupError;
    }
  }
}

function writeHubSnapshot({ hubPath, args, state, checksum, sourceCommit }, testHooks = {}) {
  return withOwnedStaging({
    target: hubPath,
    stagePrefix: '.staging-',
    operation: 'hub-snapshot-replacement',
    sourceType: args.syncSource,
    afterRegistration: testHooks.afterHubStagingRegistration,
    beforeDelete: testHooks.beforeHubStagingCleanup
  }, (stagePath, generation) => {
    if (testHooks.afterHubStagingReady) testHooks.afterHubStagingReady({ stagePath, generation });
    if (testHooks.beforeHubPayloadWrite) testHooks.beforeHubPayloadWrite({ stagePath, generation });
    writeJson(path.join(stagePath, 'manifest.json'), buildManifest({
      checksum,
      sourceCommit,
      syncSource: args.syncSource,
      hubPath
    }));
    writeJson(path.join(stagePath, 'state.json'), state);
    if (testHooks.afterHubPayloadWrite) testHooks.afterHubPayloadWrite({ stagePath, generation });
    validateStagedHub(stagePath, checksum);
    if (testHooks.afterHubValidation) testHooks.afterHubValidation({ stagePath, generation });
    if (testHooks.beforeHubReplacement) testHooks.beforeHubReplacement({ stagePath, generation });
    replaceDirectoryAtomically(stagePath, hubPath, testHooks.replaceDirectoryOptions || {});
  });
}

function validateStagedHub(stagePath, checksum) {
  const manifest = readJsonIfExists(path.join(stagePath, 'manifest.json'));
  const state = readJsonIfExists(path.join(stagePath, 'state.json'));
  if (!manifest || manifest.checksum !== checksum) throw new Error('staged manifest checksum mismatch');
  if (!state || state.schema_version !== STATE_SCHEMA_VERSION) throw new Error('staged state schema mismatch');
}

// Classify the recorded lock owner without ever signalling it for real.
// `alive` is proof a process with that PID exists and must be respected.
// `dead` is proof no such process exists, so the lock is recoverable even
// while fresh. `indeterminate` (for example EPERM) is not proof of death and
// falls back to the age rule. `unknown` covers missing or malformed PIDs.
function lockOwnerLiveness(pid, killFn = process.kill) {
  const parsed = Number(pid);
  if (!Number.isInteger(parsed) || parsed <= 0) return 'unknown';
  // A lock recording this process's own PID cannot belong to a concurrent
  // run of this single-threaded process; treat it as recoverable leftover.
  if (parsed === process.pid) return 'dead';
  try {
    killFn(parsed, 0);
    return 'alive';
  } catch (error) {
    if (error && error.code === 'ESRCH') return 'dead';
    return 'indeterminate';
  }
}

// Age of the lock for the stale-age fallback. A malformed or partially
// written lock file (unreadable JSON, unparsable created_at) falls back to
// the file mtime so a mid-write lock from another process is not treated as
// instantly stale and recklessly removed.
function lockAgeMs(lockPath, lock) {
  const created = Date.parse(lock?.created_at || '');
  if (Number.isFinite(created)) return Date.now() - created;
  try {
    return Date.now() - fs.statSync(lockPath).mtimeMs;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const LOCK_RECOVERY_MARKER_SUFFIX = '.recovery';

// Decide whether an existing lock must be respected. A live recorded owner
// is always respected regardless of age; a provably dead owner is
// recoverable immediately; unknown or indeterminate owners fall back to the
// age rule (created_at, or file mtime when the lock is unreadable).
function inspectLockForRecovery(lockPath, liveness = lockOwnerLiveness) {
  let lock = {};
  try {
    lock = readJsonIfExists(lockPath) || {};
  } catch {
    // Malformed lock JSON: no owner can be determined; the mtime-based age
    // fallback decides freshness.
  }
  const owner = liveness(lock.pid);
  if (owner === 'alive') {
    return { respected: true, message: `Toolkit bridge lock at ${lockPath} is held by live process ${lock.pid}` };
  }
  if (owner !== 'dead') {
    const age = lockAgeMs(lockPath, lock);
    if (Number.isFinite(age) && age < LOCK_STALE_MS) {
      return { respected: true, message: `fresh Toolkit bridge lock exists at ${lockPath}` };
    }
  }
  return { respected: false, message: '' };
}

// Best-effort cleanup of long-spent claim tombstones (marker reclaim and
// displaced-evidence retirement tombstones). A generous age floor keeps
// cleanup far away from any live acquisition: a contender's
// inspect-to-claim window is one acquireLock call, and tombstones only need
// to outlive stale knowledge of a generation, not accumulate forever.
// Displaced-lock evidence files are deliberately never age-collected here:
// they are a persistent fail-closed acquisition barrier while their owner
// is alive or unverifiable, and are removed only through the identity-safe
// retirement protocol once the owner is provably dead.
const LOCK_ARTIFACT_GC_MS = 24 * 60 * 60 * 1000;
const RECOVERY_CLAIM_TOMBSTONE_PATTERN = /^update\.lock\.recovery\.claim-[0-9a-f]{16}$/;
const DISPLACED_RETIREMENT_TOMBSTONE_PATTERN = /^update\.lock\.displaced\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.retired-[0-9a-f]{16}$/;

function cleanupSpentLockArtifacts(hubRoot) {
  let entries = [];
  try {
    entries = fs.readdirSync(hubRoot);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!RECOVERY_CLAIM_TOMBSTONE_PATTERN.test(entry) && !DISPLACED_RETIREMENT_TOMBSTONE_PATTERN.test(entry)) continue;
    const fullPath = path.join(hubRoot, entry);
    try {
      const artifact = fs.lstatSync(fullPath);
      if (artifact.isFile() && Date.now() - artifact.mtimeMs > LOCK_ARTIFACT_GC_MS) {
        fs.rmSync(fullPath, { force: true });
      }
    } catch {
      // Best-effort only; a busy or vanished artifact is left alone.
    }
  }
}

// Displaced-lock evidence is a persistent acquisition barrier. A previous
// recovery that displaced a live owner's lock and could not restore it
// preserves that lock as update.lock.displaced.<token>; until the recorded
// owner is provably dead, no later acquisition may create a new main lock,
// because the displaced owner may still be running as a writer.
//
// Classification per evidence file:
// - live owner: blocked, and the evidence must never be deleted;
// - indeterminate owner (for example EPERM): fail closed, blocked;
// - unusable owner data: age fallback (fresh blocks, stale is retirable);
// - provably dead owner: retirable through the identity-safe protocol.
function inspectDisplacedEvidenceFile(fullPath, liveness, testHooks = {}, phase = 'inspection') {
  let raw = null;
  try {
    raw = testHooks.readDisplacedEvidence
      ? testHooks.readDisplacedEvidence(fullPath, phase)
      : fs.readFileSync(fullPath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { gone: true };
    const code = error?.code || 'unknown I/O error';
    return {
      blocked: true,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} is unreadable (${code}); failing closed because its owner state cannot be safely established`
    };
  }
  let displaced = {};
  try {
    displaced = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    // Malformed evidence: owner is unusable; the age fallback decides.
  }
  const owner = liveness(displaced.pid);
  if (owner === 'alive') {
    return {
      blocked: true,
      owner,
      pid: displaced.pid,
      raw,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} belongs to live process ${displaced.pid}; a previous recovery could not restore it, and no new lock may be created while the displaced owner is alive`
    };
  }
  if (owner === 'indeterminate') {
    return {
      blocked: true,
      owner,
      pid: displaced.pid,
      raw,
      message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} records owner process ${displaced.pid} whose liveness cannot be verified; failing closed until the owner can be proved dead (verify the process before considering manual review of the evidence)`
    };
  }
  if (owner === 'unknown') {
    let age = Date.now() - Date.parse(displaced.created_at || '');
    if (!Number.isFinite(age)) {
      try {
        age = Date.now() - fs.statSync(fullPath).mtimeMs;
      } catch (error) {
        if (error && error.code === 'ENOENT') return { gone: true };
        const code = error?.code || 'unknown I/O error';
        return {
          blocked: true,
          owner,
          pid: displaced.pid,
          raw,
          message: `Toolkit bridge acquisition blocked: displaced lock evidence at ${fullPath} cannot be dated safely (${code}); failing closed because its owner state cannot be safely established`
        };
      }
    }
    if (age < LOCK_STALE_MS) {
      return {
        blocked: true,
        owner,
        pid: displaced.pid,
        raw,
        message: `Toolkit bridge acquisition blocked: fresh displaced lock evidence at ${fullPath} has no verifiable owner; failing closed`
      };
    }
  }
  return { blocked: false, owner, pid: displaced.pid, raw };
}

function inspectDisplacedEvidence(hubRoot, liveness = lockOwnerLiveness, testHooks = {}, phase = 'inspection') {
  let entries = [];
  try {
    entries = testHooks.listDisplacedEvidence
      ? testHooks.listDisplacedEvidence(hubRoot, phase)
      : fs.readdirSync(hubRoot);
  } catch (error) {
    const code = error?.code || 'unknown I/O error';
    return {
      blocked: true,
      retirable: [],
      message: `Toolkit bridge acquisition blocked: displaced lock evidence cannot be enumerated in ${hubRoot} (${code}); failing closed because absence of evidence cannot be established`
    };
  }
  const retirable = [];
  for (const entry of entries) {
    if (!/^update\.lock\.displaced\.[0-9a-f-]+$/i.test(entry)) continue;
    const fullPath = path.join(hubRoot, entry);
    const inspection = inspectDisplacedEvidenceFile(fullPath, liveness, testHooks, phase);
    if (inspection.gone) continue;
    if (inspection.blocked) return { blocked: true, retirable, message: inspection.message };
    retirable.push({ fullPath, raw: inspection.raw });
  }
  return { blocked: false, retirable };
}

// Retire dead-owner displaced evidence with the same atomic identity-safe
// discipline as marker reclaim: exclusively create a tombstone named after
// the hash of the exact inspected bytes (one winner per generation), then
// re-read and remove the evidence only when it is still that generation. A
// changed generation is left untouched and this contender yields.
function retireDisplacedEvidence(retirable, testHooks = {}) {
  for (const { fullPath, raw } of retirable) {
    if (testHooks.afterEvidenceInspect) testHooks.afterEvidenceInspect();
    const identity = lockGenerationIdentity(raw);
    const tombstonePath = `${fullPath}.retired-${identity}`;
    try {
      fs.writeFileSync(
        tombstonePath,
        `${JSON.stringify({ created_at: timestamp(), pid: process.pid, retired_identity: identity }, null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx' }
      );
    } catch (error) {
      if (error && error.code === 'EEXIST') {
        return { retired: false, message: `Toolkit bridge displaced lock evidence at ${fullPath} is being retired by another process` };
      }
      throw error;
    }
    let current = null;
    try {
      current = testHooks.readDisplacedEvidence
        ? testHooks.readDisplacedEvidence(fullPath, 'retirement-verification')
        : fs.readFileSync(fullPath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      const code = error?.code || 'unknown I/O error';
      return {
        retired: false,
        message: `Toolkit bridge displaced lock evidence at ${fullPath} became unreadable during retirement verification (${code}); failing closed without removing it`
      };
    }
    if (current !== raw) {
      return { retired: false, message: `Toolkit bridge displaced lock evidence at ${fullPath} changed while being retired` };
    }
    fs.rmSync(fullPath, { force: true });
  }
  return { retired: true };
}

function lockGenerationIdentity(rawBytes) {
  return crypto.createHash('sha256').update(rawBytes, 'utf8').digest('hex').slice(0, 16);
}

// Inspect the recovery marker without mutating anything during marker claim
// or identity-safe reclaim.
function inspectRecoveryMarker(markerPath, liveness = lockOwnerLiveness) {
  let raw = null;
  try {
    raw = fs.readFileSync(markerPath, 'utf8');
  } catch {
    return { present: false };
  }
  let marker = {};
  try {
    marker = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    // Malformed marker content: liveness is unknown and the age fallback
    // (file mtime) decides below.
  }
  const owner = liveness(marker.pid);
  if (owner === 'alive') {
    return { present: true, active: true, raw, marker, message: `Toolkit bridge lock recovery at ${markerPath} is in progress by live process ${marker.pid}` };
  }
  if (owner !== 'dead') {
    const age = lockAgeMs(markerPath, marker);
    if (Number.isFinite(age) && age < LOCK_STALE_MS) {
      return { present: true, active: true, raw, marker, message: `fresh Toolkit bridge lock recovery marker exists at ${markerPath}` };
    }
  }
  return { present: true, active: false, raw, marker };
}

// Atomic recovery claim: only the process that exclusively created the
// recovery marker may displace a recoverable lock and write a replacement.
// The exclusive create is the atomic ownership primitive; the loser of the
// race never deletes anything.
//
// Reclaiming a marker left by a dead or stale recovery is itself atomic and
// identity-safe: the reclaimer must first exclusively create a tombstone
// whose name is derived from a hash of the exact marker bytes it inspected.
// Contenders that inspected the same marker generation compute the same
// tombstone path, so exactly one wins the exclusive create; the tombstone is
// never deleted by the protocol (only aged out long after any contender's
// knowledge of that generation could survive), so a loser acting on stale
// knowledge can never reclaim that generation later. The winner then
// re-reads the marker under its tombstone and proceeds only when the bytes
// are still the inspected generation.
function claimRecoveryMarker(markerPath, token, liveness = lockOwnerLiveness, testHooks = {}) {
  const markerBody = `${JSON.stringify({ created_at: timestamp(), pid: process.pid, token }, null, 2)}\n`;
  const tryCreateMarker = () => {
    try {
      fs.writeFileSync(markerPath, markerBody, { encoding: 'utf8', flag: 'wx' });
      return true;
    } catch (error) {
      if (error && error.code === 'EEXIST') return false;
      throw error;
    }
  };

  if (tryCreateMarker()) return { claimed: true };

  const inspection = inspectRecoveryMarker(markerPath, liveness);
  if (!inspection.present) {
    // The marker vanished between the exclusive create and the read; one
    // bounded retry decides ownership without any deletion.
    if (tryCreateMarker()) return { claimed: true };
    return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was re-created by another process` };
  }
  if (inspection.active) return { claimed: false, message: inspection.message };
  if (testHooks.afterMarkerInspect) testHooks.afterMarkerInspect();

  const identity = lockGenerationIdentity(inspection.raw);
  const tombstonePath = `${markerPath}.claim-${identity}`;
  try {
    fs.writeFileSync(
      tombstonePath,
      `${JSON.stringify({ created_at: timestamp(), pid: process.pid, token, reclaimed_marker_identity: identity }, null, 2)}\n`,
      { encoding: 'utf8', flag: 'wx' }
    );
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was already reclaimed by another process` };
    }
    throw error;
  }

  // Verify under the tombstone: only the inspected generation may be
  // removed. A different generation means another process already cycled
  // the marker; it is left untouched and this contender yields.
  let current = null;
  try {
    current = fs.readFileSync(markerPath, 'utf8');
  } catch {
    // Marker gone: fall through to the exclusive create below.
  }
  if (current !== null && current !== inspection.raw) {
    return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} changed while being reclaimed` };
  }
  if (current !== null) fs.rmSync(markerPath, { force: true });

  if (tryCreateMarker()) return { claimed: true };
  return { claimed: false, message: `Toolkit bridge lock recovery marker at ${markerPath} was re-created by another process` };
}

function releaseRecoveryMarker(markerPath, token) {
  let marker = null;
  try {
    marker = readJsonIfExists(markerPath);
  } catch {
    return;
  }
  if (marker && marker.token === token) fs.rmSync(markerPath, { force: true });
}

// acquireLock protocol:
// 0. An initial displaced-evidence inspection may fail fast but never retires
//    evidence or authorizes creation. Every acquisition then owns the
//    recovery marker while it authoritatively re-inspects/retire evidence,
//    rechecks or recovers the main lock, and exclusively creates its lock.
//    This makes evidence validation and no-lock ownership commitment one
//    serialized protocol with no check-to-create gap.
// 1. No lock present: the recovery marker is still claimed before the
//    authoritative evidence inspection and exclusive main-lock creation.
// 2. Lock present and respected (live owner, or fresh with unknown owner):
//    hook runs skip, manual runs fail. Nothing is deleted.
// 3. Recoverable lock: claim the exclusive recovery marker (reclaiming a
//    dead or stale marker is atomic and identity-safe via a tombstone on
//    the inspected marker generation), re-inspect the lock under the marker
//    (a replacement written in the interim has a live owner and is
//    respected), displace the recoverable lock by rename and verify the
//    displaced file's owner is not alive before discarding it, then
//    exclusively create the replacement carrying a unique ownership token.
//    A displaced generation that cannot be proved safe to discard is never
//    renamed back over the main path: it remains evidence and this contender
//    yields without writing, eliminating destination-clobber races.
// testHooks is a test-only seam for deterministic interleaving; production
// call sites never pass it.
function acquireLock(hubRoot, args, testHooks = {}) {
  fs.mkdirSync(hubRoot, { recursive: true });
  cleanupSpentLockArtifacts(hubRoot);
  const lockPath = path.join(hubRoot, 'update.lock');
  const markerPath = `${lockPath}${LOCK_RECOVERY_MARKER_SUFFIX}`;
  const liveness = testHooks.liveness || lockOwnerLiveness;
  const token = crypto.randomUUID();

  const skipOrThrow = (message) => {
    if (args.hook) return { acquired: false, lockPath, skipReason: message };
    throw new Error(message);
  };

  const tryExclusiveCreate = () => {
    const lockBody = `${JSON.stringify({
      created_at: timestamp(),
      pid: process.pid,
      token,
      bridge_version: BRIDGE_VERSION,
      sync_source: args.syncSource
    }, null, 2)}\n`;
    try {
      fs.writeFileSync(lockPath, lockBody, { encoding: 'utf8', flag: 'wx' });
      return true;
    } catch (error) {
      if (error && error.code === 'EEXIST') return false;
      throw error;
    }
  };

  // The initial scan is fail-fast only. A contender may pause after this
  // scan while another recovery creates evidence, so no retirement or lock
  // creation is permitted until the same checks repeat under marker ownership.
  const initialEvidence = inspectDisplacedEvidence(hubRoot, liveness, testHooks, 'initial');
  if (initialEvidence.blocked) return skipOrThrow(initialEvidence.message);
  if (testHooks.afterInitialEvidenceInspect) testHooks.afterInitialEvidenceInspect();

  if (fs.existsSync(lockPath)) {
    const inspection = inspectLockForRecovery(lockPath, liveness);
    if (inspection.respected) return skipOrThrow(inspection.message);
    if (testHooks.afterInspect) testHooks.afterInspect();
  }

  const marker = claimRecoveryMarker(markerPath, token, liveness, testHooks);
  if (!marker.claimed) return skipOrThrow(marker.message);

  try {
    if (testHooks.afterMarkerClaim) testHooks.afterMarkerClaim();
    // This is the authoritative barrier check. The marker remains owned
    // through retirement, main-lock recovery, and exclusive creation, so no
    // compliant recoverer can create evidence in a check-to-create gap.
    const evidence = inspectDisplacedEvidence(hubRoot, liveness, testHooks, 'under-marker');
    if (evidence.blocked) return skipOrThrow(evidence.message);
    if (evidence.retirable.length) {
      const retirement = retireDisplacedEvidence(evidence.retirable, testHooks);
      if (!retirement.retired) return skipOrThrow(retirement.message);
    }

    if (fs.existsSync(lockPath)) {
      const recheck = inspectLockForRecovery(lockPath, liveness);
      if (recheck.respected) return skipOrThrow(recheck.message);
      if (testHooks.beforeDisplace) testHooks.beforeDisplace();
      // Displace by rename instead of deleting in place, then verify the
      // displaced file. A generation that cannot be proved safe to discard
      // remains at this unique evidence path and this contender yields.
      const displacedPath = `${lockPath}.displaced.${token}`;
      let displaced = false;
      try {
        fs.renameSync(lockPath, displacedPath);
        displaced = true;
      } catch {
        // The lock disappeared between the recheck and the rename; continue
        // to the exclusive create, which remains the final arbiter.
      }
      if (testHooks.afterDisplace) testHooks.afterDisplace();
      if (displaced) {
        const displacedInspection = inspectDisplacedEvidenceFile(
          displacedPath,
          liveness,
          testHooks,
          'post-displacement'
        );
        if (!displacedInspection.gone && displacedInspection.blocked) {
          if (testHooks.beforeRestorationCommit) testHooks.beforeRestorationCommit();
          if (displacedInspection.owner === 'alive') {
            return skipOrThrow(`Toolkit bridge lock recovery displaced a lock held by live process ${displacedInspection.pid}; no-clobber restoration is not guaranteed, so the displaced lock is preserved at ${displacedPath}; not acquiring`);
          }
          return skipOrThrow(`${displacedInspection.message}; no-clobber restoration is not guaranteed, so the displaced lock is preserved; not acquiring`);
        }
        if (!displacedInspection.gone) fs.rmSync(displacedPath, { force: true });
      }
    }
    if (tryExclusiveCreate()) return { acquired: true, lockPath, token };
    return skipOrThrow(`Toolkit bridge lock at ${lockPath} was created by another process`);
  } finally {
    releaseRecoveryMarker(markerPath, token);
  }
}

// Release only the exact lock this run created: the current lock file must
// still carry this run's ownership token. A lock replaced by another
// process is never deleted, even by the process that previously owned that
// path. The token check is stable because no other process may recover a
// lock whose recorded owner is alive, and this process is alive while
// releasing.
function releaseLock(lock) {
  if (!lock?.acquired || !lock.lockPath) return;
  let current = null;
  try {
    current = readJsonIfExists(lock.lockPath);
  } catch {
    return;
  }
  if (!current || current.token !== lock.token) return;
  fs.rmSync(lock.lockPath, { force: true });
}

function isTransientRenameError(error) {
  return ['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error?.code);
}

function sleepSync(ms) {
  if (!ms) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function renameSyncWithRetry(sourcePath, targetPath, options = {}) {
  const attempts = options.renameAttempts || 6;
  const delayMs = options.retryDelayMs || 75;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      fs.renameSync(sourcePath, targetPath);
      return;
    } catch (error) {
      lastError = error;
      if (!isTransientRenameError(error) || attempt === attempts) break;
      sleepSync(delayMs);
    }
  }
  throw lastError;
}

function replaceDirectoryAtomically(sourceDir, targetDir, options = {}) {
  const parent = path.dirname(targetDir);
  fs.mkdirSync(parent, { recursive: true });
  const backup = path.join(parent, `.${path.basename(targetDir)}.backup-${process.pid}-${Date.now()}`);
  if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
  if (fs.existsSync(targetDir)) renameSyncWithRetry(targetDir, backup, options);
  try {
    renameSyncWithRetry(sourceDir, targetDir, options);
  } catch (error) {
    if (isTransientRenameError(error) && fs.existsSync(sourceDir) && !fs.existsSync(targetDir)) {
      try {
        fs.cpSync(sourceDir, targetDir, { recursive: true, force: false, errorOnExist: true });
        fs.rmSync(sourceDir, { recursive: true, force: true });
        if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
        return;
      } catch (copyError) {
        if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
        const fallbackError = new Error(
          `Failed to replace ${targetDir}: rename failed with ${error.code || error.message}; copy fallback failed with ${copyError.code || copyError.message}`
        );
        fallbackError.code = copyError.code || error.code;
        fallbackError.cause = copyError;
        error = fallbackError;
      }
    }
    if (fs.existsSync(backup) && !fs.existsSync(targetDir)) renameSyncWithRetry(backup, targetDir, options);
    throw error;
  }
  if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
}

// Owned staging generations live next to the hub.
function stagingParents(hubPath) {
  return [path.resolve(path.dirname(hubPath))];
}

function stagingReconciliationOutput({ args, hubPath, reconciliation }) {
  const alreadyAbsent = reconciliation.reason === 'generation-id-not-found';
  return {
    architecture_version: ARCHITECTURE_VERSION,
    bridge_version: BRIDGE_VERSION,
    dry_run: !args.write,
    hub_path: hubPath,
    sync_source: args.syncSource,
    staging_generations: reconciliation.audit,
    staging_reconciliation: {
      generation_id: args.reconcileStaging,
      reconciled: reconciliation.reconciled,
      status: reconciliation.reconciled
        ? 'cleaned'
        : (alreadyAbsent ? 'already-absent' : (reconciliation.would_reconcile ? 'would-clean' : 'refused')),
      checked_parent_count: reconciliation.exact_lookup?.checked_parents?.length || 0,
      reason: reconciliation.reason || ''
    }
  };
}

function runStagingReconciliation({ args, hubPath, testHooks = {} }) {
  const parents = stagingParents(hubPath);
  if (!args.write) {
    const reconciliation = reconcileOwnedStaging(parents, args.reconcileStaging, {
      write: false,
      liveness: testHooks.stagingLiveness
    });
    if (!reconciliation.would_reconcile && reconciliation.reason !== 'generation-id-not-found') {
      throw new Error(`staging reconciliation refused: ${reconciliation.reason}`);
    }
    const output = stagingReconciliationOutput({ args, hubPath, reconciliation });
    console.log(JSON.stringify(output, null, 2));
    return { status: 0, audit: reconciliation.audit, reconciliation };
  }

  const reconciliationLock = acquireLock(path.dirname(hubPath), args);
  if (!reconciliationLock.acquired) {
    throw new Error(`staging reconciliation blocked: ${reconciliationLock.skipReason}`);
  }
  try {
    const reconciliation = reconcileOwnedStaging(parents, args.reconcileStaging, {
      write: true,
      liveness: testHooks.stagingLiveness,
      beforeDelete: testHooks.beforeStagingReconciliationDelete
    });
    if (!reconciliation.reconciled && reconciliation.reason !== 'generation-id-not-found') {
      throw new Error(`staging reconciliation refused: ${reconciliation.reason}`);
    }
    const output = stagingReconciliationOutput({ args, hubPath, reconciliation });
    console.log(JSON.stringify(output, null, 2));
    return { status: 0, audit: reconciliation.audit, reconciliation };
  } finally {
    releaseLock(reconciliationLock);
  }
}

function buildAudit({ args, hubPath, state, checksum }) {
  const dryRun = !args.write;
  return {
    architecture_version: ARCHITECTURE_VERSION,
    bridge_version: BRIDGE_VERSION,
    running_bridge_source: args.syncSource,
    running_bridge_version: BRIDGE_VERSION,
    bridge_versions_by_source: { ...state.bridge_versions_by_source },
    hub_reporting_version: state.hub_version,
    downgrade_enforcement_source: args.syncSource,
    dry_run: dryRun,
    hub_path: hubPath,
    lock_path: path.join(path.dirname(hubPath), 'update.lock'),
    sync_source: args.syncSource,
    auto_sync_enabled: state.auto_sync_enabled,
    update_report_enabled: state.update_report_enabled,
    codex_doc_limit_enabled: state.codex_doc_limit_enabled,
    update_report_open_enabled: state.update_report_open_enabled,
    update_report_open_behavior: state.update_report_open_behavior,
    legacy_update_report_open_migrated: state.legacy_update_report_open_migrated,
    update_report_retention_days: state.update_report_retention_days,
    update_report_cleanup: state.last_update_report_cleanup || {
      retention_days: state.update_report_retention_days,
      report_log_directory: updateReportDir(),
      max_report_files: DEFAULT_UPDATE_REPORT_MAX_FILES,
      deleted_count: 0,
      skipped_count: 0,
      error_count: 0,
      errors: []
    },
    codex_plugin_auto_refresh_enabled: state.codex_plugin_auto_refresh_enabled,
    last_update_report_path: state.last_update_report_path,
    repo_auto_update: {
      enabled: Boolean(state.repo_path),
      forced_at: state.auto_update_forced_at,
      repo_path: state.repo_path,
      repo_branch: state.repo_branch,
      repo_remote: state.repo_remote,
      last_update: state.last_repo_update,
      last_status: state.last_repo_update_status,
      from_commit: state.last_repo_update_from_commit,
      to_commit: state.last_repo_update_to_commit,
      error: state.last_repo_update_error
    },
    checksum,
    staging_generations: auditOwnedStaging(stagingParents(hubPath))
  };
}

function isHookNoop(args, existingState) {
  if (!args.hook) return false;
  if (!existingState || !existingState.hub_version) return true;
  const repoAutoUpdateActive = Boolean(existingState.repo_path) && !args.skipRepoAutoUpdate;
  return !repoAutoUpdateActive && !existingState.auto_sync_enabled;
}

function shouldRunRepoAutoUpdate(args, state) {
  if (!args.write) return false;
  if (args.skipRepoAutoUpdate) return false;
  if (!state.repo_path) return false;
  return args.hook || args.repoUpdateNow;
}

function downgradeRemediation(syncSource) {
  if (syncSource === 'claude-plugin') {
    // Claude Code runs the installed copy in place from the managed checkout, so a newer
    // record comes from another Toolkit copy, such as a test candidate, that ran here.
    const script = slash(path.join(runtimeClaudePluginRoot(), 'repo', 'scripts', 'toolkit-local-bridge.cjs'));
    return `a newer Toolkit copy, such as a test candidate, ran a session here and recorded its version. If the installed version ${BRIDGE_VERSION} is the one you want, clear that record once with: node "${script}" --sync-enabled --write --sync-source claude-plugin --force-downgrade. Otherwise run \`setup toolkit\` to install the newer version`;
  }
  if (syncSource === 'codex-plugin') {
    return 'the installed Codex plugin cache is stale; run `setup toolkit` in Codex to refresh it';
  }
  return 'update or restore the managed Toolkit source checkout, or rerun `setup toolkit`';
}

function recordedBridgeVersionForSource(state, syncSource) {
  assertRecognizedSyncSource(syncSource);
  const version = state?.bridge_versions_by_source?.[syncSource] || '';
  return isValidBridgeVersion(version) ? version : '';
}

function assertSourceDowngradeAllowed(state, args) {
  assertRecognizedSyncSource(args.syncSource);
  const recordedVersion = recordedBridgeVersionForSource(state, args.syncSource);
  if (!recordedVersion || compareVersions(BRIDGE_VERSION, recordedVersion) >= 0 || args.forceDowngrade) return;
  const forceGuidance = args.hook ? '' : '; use `--force-downgrade` only for explicit manual same-source recovery';
  throw new Error(
    `Refusing downgrade for sync source ${args.syncSource}: running bridge ${BRIDGE_VERSION} is older than recorded ${args.syncSource} bridge ${recordedVersion}; ${downgradeRemediation(args.syncSource)}${forceGuidance}`
  );
}

function hookSafeWarning(args, message) {
  if (args.hook) {
    console.log(`Toolkit local bridge hook skipped: ${sanitizeOutputMessage(message)}`);
  }
}

function runtimeCodexPluginRoot() {
  return path.resolve(process.env.PLUGIN_ROOT || path.resolve(__dirname, '..', '..'));
}

function runtimeClaudePluginRoot() {
  return path.resolve(process.env.CLAUDE_PLUGIN_ROOT || process.env.PLUGIN_ROOT || path.resolve(__dirname, '..', '..'));
}

// A Toolkit source checkout newer than the running copy, found from the session's folder: the
// folder itself and its parents, or one of its direct subfolders (a cloud session starts in the
// folder its repositories are cloned into). Used only to warn that an account-synced copy is stale,
// since its older hooks lack guards the repository already ships. Null when none is found.
const MAX_WORKSPACE_CHILDREN = 32;
function newerWorkspaceToolkit(runningRoot, start = process.env.CLAUDE_PROJECT_DIR || process.cwd()) {
  const versionOf = (dir) => {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'));
      if (manifest?.name !== 'ai-agent-toolkit') return null;
      const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), 'utf8'));
      return isValidBridgeVersion(version) ? version : null;
    } catch { return null; }
  };
  const candidates = [];
  let current = path.resolve(start);
  for (;;) {
    candidates.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  try {
    const children = fs.readdirSync(path.resolve(start), { withFileTypes: true }).filter((entry) => entry.isDirectory()).slice(0, MAX_WORKSPACE_CHILDREN);
    candidates.push(...children.map((entry) => path.join(path.resolve(start), entry.name)));
  } catch { /* an unreadable folder has no candidates */ }
  for (const dir of candidates) {
    if (samePath(dir, runningRoot)) continue;
    const version = versionOf(dir);
    if (version && compareVersions(BRIDGE_VERSION, version) < 0) return { root: dir, version };
  }
  return null;
}

// Whether the running copy is the Claude desktop app's copy from the user's claude.ai account (a
// plugin folder inside one of the app's account-plugin folders) and older than this PC's managed
// checkout. Reads two plugin.json files only. Returns { reminder } when the account copy is older,
// { context } when it could not compare, and {} otherwise (a --plugin-dir test copy, a cloud
// session, or a current account copy).
// `app` is true for any copy inside those folders.
function isClaudeAccountCopy(runningRoot, environment = process.env) {
  return claudeAccountPluginFolders(environment).some((folder) => samePath(path.dirname(runningRoot), folder));
}

// claude.ai syncs the account copy within minutes of a release (measured at about 7 minutes), so
// an account copy behind the checkout is reminded about only once the checkout's commit is older
// than this; a copy still behind then is stuck.
const ACCOUNT_SYNC_GRACE_MS = 60 * 60 * 1000;

function claudeAppCopyStatus(runningRoot, managedCheckout, environment = process.env) {
  if (!isClaudeAccountCopy(runningRoot, environment)) return {};
  const versionAt = (dir) => {
    try {
      const { version } = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'));
      return isValidBridgeVersion(version) ? version : '';
    } catch { return ''; }
  };
  const account = versionAt(runningRoot);
  const local = managedCheckout ? versionAt(managedCheckout) : '';
  if (!account || !local) {
    const missing = !account ? 'this copy has no readable version' : (managedCheckout ? `the Toolkit folder ${slash(managedCheckout)} has no readable version` : 'no Toolkit folder is recorded on this PC');
    return { app: true, context: `Toolkit: could not compare this claude.ai copy with this PC's Toolkit (${missing}), so no update reminder is shown.` };
  }
  if (compareVersions(account, local) >= 0) return { app: true };
  const committed = Number(gitCommand(managedCheckout, ['log', '-1', '--format=%ct', 'HEAD']).stdout.trim()) * 1000;
  if (committed > 0 && Date.now() - committed < ACCOUNT_SYNC_GRACE_MS) return { app: true };
  return { app: true, reminder: accountCopyBehind(account, local) };
}

// The Claude desktop app runs the account copy, which does no maintenance with its own code. When
// this PC has a managed checkout, its own bridge script runs the session start instead, as the
// installed copy (HANDOFF_ENV names the account copy that handed off). Returns its output lines.
const HANDOFF_ENV = 'TOOLKIT_BRIDGE_HANDOFF_FROM';
// A checkout from before the hand-off does not know HANDOFF_ENV, so it would call itself an
// uninstalled copy and do nothing: it is not run, and the owner is told (`owner`) to refresh once.
function handOffToCheckout(args, accountRoot, checkout) {
  const script = path.join(checkout, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
  let source = '';
  try { source = fs.readFileSync(script, 'utf8'); } catch {
    return { lines: [`Toolkit: this PC's Toolkit folder ${slash(checkout)} has no bridge script, so session-start maintenance did not run. Run \`setup toolkit\`.`] };
  }
  if (!source.includes(HANDOFF_ENV)) {
    return { lines: [], owner: `Toolkit: this PC's Toolkit folder ${slash(checkout)} is older than the Claude app's Toolkit, so this Claude app chat cannot hand it session-start maintenance (sessions that run it directly may still keep it current). Say \`refresh toolkit\` once; after that this chat runs it at each session start too.` };
  }
  const result = runCommand(process.execPath, [script, ...args.argv], {
    cwd: process.cwd(), timeout: 300000, env: { CLAUDE_PLUGIN_ROOT: checkout, [HANDOFF_ENV]: accountRoot }
  });
  const lines = ["Toolkit: this Claude app chat runs the Toolkit copy from the claude.ai account, so session-start maintenance runs from this PC's Toolkit folder.",
    ...String(result.stdout || '').split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean)];
  if (!result.ok) lines.push(`Toolkit: session-start maintenance from this PC's Toolkit folder stopped (${sanitizeOutputMessage(commandOutput(result)).slice(0, 300) || 'no output'}); it runs again at the next session start.`);
  return { lines };
}

function codexNativePluginCacheStatus(args, state) {
  if (!args.hook || args.syncSource !== 'codex-plugin') return { status: '' };
  if (!state.repo_path) return { status: '' };
  const repoPath = path.resolve(state.repo_path);
  if (!fs.existsSync(repoPath)) return { status: '' };
  const pluginRoot = runtimeCodexPluginRoot();
  const errors = verifyInstalledCacheFreshness(pluginRoot, repoPath);
  return {
    status: errors.length ? 'stale' : 'fresh',
    plugin_root: pluginRoot,
    repo_path: repoPath,
    errors: errors.slice(0, NATIVE_PLUGIN_CACHE_REPORT_ERROR_LIMIT)
  };
}

function nativePluginCacheStatus(args, state) {
  if (args.syncSource === 'codex-plugin') return codexNativePluginCacheStatus(args, state);
  return { status: '' };
}

// The installed Claude Code session-start hook checks the install after its maintenance.
// Claude Code runs Toolkit in place from the managed checkout, so the check runs in a fresh
// process: after an update it uses the updated code and stack registry on disk.
function sessionStartInstallCheck(args, hubPath, codexGlobalRules = null) {
  if (args.hook && args.syncSource === 'codex-plugin') return codexSessionStartEntry(codexGlobalRules, hubPath);
  if (!args.hook || args.syncSource !== 'claude-plugin') return null;
  const root = runtimeClaudePluginRoot();
  const result = runCommand(process.execPath, [path.join(root, 'repo', 'scripts', 'toolkit-install-health.cjs'), '--session-start', '--hub', hubPath], {
    cwd: root,
    timeout: 60000
  });
  if (result.ok) {
    let check = null;
    try { check = JSON.parse(result.stdout.trim().split(/\r?\n/).pop()); }
    catch { /* reported below */ }
    if (check) return check;
  }
  const reason = sanitizeOutputMessage(commandOutput(result)) || 'no result';
  return { status: 'action-required', checks: [], actions: [`The Toolkit install check could not run (${reason}). Run \`setup toolkit\`.`] };
}

function refreshCodexNativePluginCacheFromRepo({ args, state, repoPath, validateRepo = false }) {
  const before = codexNativePluginCacheStatus(args, state);
  if (before.status !== 'stale') return before;
  if (!state.codex_plugin_auto_refresh_enabled) return before;
  const resolvedRepoPath = path.resolve(repoPath || state.repo_path || '');
  if (validateRepo) {
    try {
      runRepoValidation(resolvedRepoPath, { hookMode: true });
    } catch (error) {
      return {
        ...before,
        status: 'refresh-failed',
        errors: [`Codex plugin cache auto-refresh skipped because trusted repo validation failed: ${error.message}`]
      };
    }
  }
  const setupScript = path.join(resolvedRepoPath, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs');
  if (!fs.existsSync(setupScript)) {
    return {
      ...before,
      status: 'refresh-failed',
      errors: [`Codex plugin setup helper not found in trusted repo: ${setupScript}`]
    };
  }

  const result = runCommand(process.execPath, [
    setupScript,
    '--write',
    '--json',
    '--repo-root',
    resolvedRepoPath
  ], {
    cwd: resolvedRepoPath,
    timeout: 180000
  });
  if (!result.ok) {
    return {
      ...before,
      status: 'refresh-failed',
      errors: [`Codex plugin cache auto-refresh failed: ${commandOutput(result)}`]
    };
  }

  // Check the cache the helper just installed. After a version bump the folder this hook
  // runs from is replaced, so re-checking it would report a failure that did not happen.
  const installed = parseSetupHelperSummary(result.stdout);
  if (!installed || installed.ok !== true || !installed.cache_root) {
    return {
      ...before,
      status: 'refresh-failed',
      errors: ['Codex plugin setup helper finished without reporting the installed cache folder']
    };
  }
  const installedRoot = path.resolve(installed.cache_root);
  const afterErrors = verifyInstalledCacheFreshness(installedRoot, resolvedRepoPath);
  if (afterErrors.length) {
    return {
      ...before,
      plugin_root: installedRoot,
      status: 'refresh-failed',
      errors: afterErrors.slice(0, NATIVE_PLUGIN_CACHE_REPORT_ERROR_LIMIT)
    };
  }
  return {
    ...before,
    plugin_root: installedRoot,
    installed_version: typeof installed.version === 'string' ? installed.version : '',
    status: 'refreshed',
    errors: []
  };
}

// The Codex setup helper prints one pretty-printed JSON summary with --json; take the last one.
function parseSetupHelperSummary(stdout) {
  const text = String(stdout || '').replace(/\r\n/g, '\n').trim();
  const start = text.startsWith('{') ? 0 : text.lastIndexOf('\n{') + 1;
  if (start === 0 && !text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text.slice(start));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function nativePluginCacheStatusForReport(args, state, options = {}) {
  if (args.syncSource === 'codex-plugin') {
    return refreshCodexNativePluginCacheFromRepo({
      args,
      state,
      repoPath: options.repoPath || state.repo_path,
      validateRepo: options.validateRepo === true
    });
  }
  return nativePluginCacheStatus(args, state);
}

function runDelegatedRepoSync({ args, hubPath, repoPath }) {
  const scriptPath = path.join(repoPath, 'repo', 'scripts', 'toolkit-local-bridge.cjs');
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`updated repo bridge script not found: ${scriptPath}`);
  }
  const delegateArgs = [
    scriptPath,
    '--sync-enabled',
    '--write',
    '--sync-source',
    'repo',
    '--hub',
    hubPath,
    '--skip-repo-auto-update',
    '--suppress-update-report'
  ];
  const result = runCommand(process.execPath, delegateArgs, {
    cwd: repoPath,
    timeout: 120000
  });
  if (result.stdout.trim() && !args.hook) console.log(result.stdout.trim());
  if (result.stderr.trim()) console.error(result.stderr.trim());
  if (!result.ok) {
    throw new Error(`delegated repo sync failed: ${commandOutput(result)}`);
  }
  return { status: 0 };
}

// One repository auto-update run: a locked fast-forward update of the managed checkout,
// a snapshot refresh, a hub sync delegated to the updated checkout, and the final
// update report. Each phase records failures in hub state and its own report; hook
// runs degrade to a warning instead of failing the host.
class RepositoryAutoUpdateOperation {
  #args; #hubPath; #state; #checksum; #testHooks;
  #statusState = null; #snapshot = null; #updateResult = null;
  #nativePluginCache = { status: '' }; #previousObservedRepoCommit = ''; #installCheck = null;

  #codexGlobalRules;
  constructor({ args, hubPath, state, checksum, testHooks = {}, codexGlobalRules = null }) {
    this.#args = args; this.#hubPath = hubPath; this.#state = state; this.#checksum = checksum; this.#testHooks = testHooks;
    this.#codexGlobalRules = codexGlobalRules;
  }

  #hubState(fallback) { return normalizedState(readJsonIfExists(path.join(this.#hubPath, 'state.json')) || fallback); }
  #snapshotFor(state) { return deriveSnapshotGeneration({ args: this.#args, hubPath: this.#hubPath, state, prepareForWrite: true }); }
  #write(snapshot) { writeHubSnapshot({ hubPath: this.#hubPath, args: this.#args, ...snapshot }, this.#testHooks); }
  #audit(snapshot, state) { return buildAudit({ args: this.#args, hubPath: this.#hubPath, ...snapshot, state }); }

  // A hook run reports the failure and keeps the host session usable; a direct run fails.
  #hookSafe(error, snapshot, state) {
    if (!this.#args.hook) throw error;
    hookSafeWarning(this.#args, error.message);
    return { status: 0, audit: this.#audit(snapshot, state) };
  }

  // Phase 1: validate and fast-forward the managed checkout under the hub lock.
  #updateRepository() {
    const args = this.#args, hubPath = this.#hubPath;
    const lock = acquireLock(path.dirname(hubPath), args);
    if (!lock.acquired) {
      console.log(`Toolkit local bridge: ${sanitizeOutputMessage(lock.skipReason)}; skipping repo auto-update.`);
      // Only the start that moves the checkout prints the notice, so this session is told instead.
      if (args.hook) console.log("Toolkit: another session start is updating Toolkit on this computer now. If it moves Toolkit's files, this session runs the new hook scripts without an update notice; start a new session for new hooks and skills.");
      return { status: 0, audit: buildAudit({ args, hubPath, state: this.#state, checksum: this.#checksum }) };
    }
    try {
      const state = this.#state = applyRequestedState(normalizedState(readJsonIfExists(path.join(hubPath, 'state.json'))), args);
      assertSourceDowngradeAllowed(state, args);
      this.#statusState = state;
      this.#previousObservedRepoCommit = state.last_repo_update_to_commit || '';
      try {
        this.#updateResult = validateAndUpdateRepo(state, args);
        this.#statusState = setupRowsAfterMove(applyRepoUpdateStatus(state, this.#updateResult.status, {
          fromCommit: this.#updateResult.fromCommit, toCommit: this.#updateResult.toCommit }), this.#updateResult);
        this.#snapshot = this.#snapshotFor(this.#statusState);
        this.#statusState = this.#snapshot.state;
        this.#write(this.#snapshot);
        return null;
      } catch (error) {
        return this.#recordUpdateFailure(error, state);
      }
    } finally {
      releaseLock(lock);
    }
  }

  #recordUpdateFailure(error, state) {
    const args = this.#args, details = error.repoUpdateDetails || {};
    let statusState = applyRepoUpdateStatus(state, error.repoUpdateStatus || 'skipped', {
      fromCommit: details.fromCommit || '', toCommit: details.toCommit || '', error: details.error || error.message });
    let snapshot = this.#snapshotFor(statusState);
    statusState = snapshot.state;
    this.#write(snapshot);
    const report = maybeWriteUpdateReport({ args, hubPath: this.#hubPath, state: statusState, checksum: snapshot.checksum,
      context: {
        repo: {
          status: error.repoUpdateStatus || 'skipped',
          repoPath: state.repo_path ? path.resolve(state.repo_path) : '',
          fromCommit: details.fromCommit || '',
          toCommit: details.toCommit || '',
          changedFiles: details.changedFiles || [],
          validationStatus: details.validationStatus || (error.repoUpdateStatus === 'validation-failed' ? 'failed' : 'not run'),
          branchSwitchedFrom: details.branchSwitchedFrom || '',
          error: details.error || error.message
        },
        nativePluginCache: nativePluginCacheStatus(args, statusState)
      } });
    statusState = report.state;
    if (report.reportPath || report.stateChanged) {
      snapshot = { ...snapshot, state: statusState };
      this.#write(snapshot);
    }
    printUpdateReportLine(args, report);
    return this.#hookSafe(error, snapshot, statusState);
  }

  // Phase 2: re-derive the snapshot from the latest hub state.
  #refreshSnapshot() {
    const refreshLock = acquireLock(path.dirname(this.#hubPath), this.#args);
    try {
      if (!refreshLock.acquired) return;
      this.#statusState = this.#hubState(this.#statusState);
      assertSourceDowngradeAllowed(this.#statusState, this.#args);
      this.#snapshot = this.#snapshotFor(this.#statusState);
      this.#statusState = this.#snapshot.state;
      this.#write(this.#snapshot);
    } finally {
      releaseLock(refreshLock);
    }
  }

  // Phase 3: delegate the hub sync to the updated checkout; record a failure if it breaks.
  #delegateSync() {
    const args = this.#args, hubPath = this.#hubPath, updateResult = this.#updateResult;
    this.#nativePluginCache = nativePluginCacheStatusForReport(args, this.#statusState, { repoPath: updateResult.repoPath });
    try {
      runDelegatedRepoSync({ args, hubPath, repoPath: updateResult.repoPath });
      return null;
    } catch (error) {
      const relock = acquireLock(path.dirname(hubPath), args);
      let report = { state: this.#statusState, reportPath: '' };
      try {
        if (relock.acquired) {
          const latestState = this.#hubState(this.#statusState);
          assertSourceDowngradeAllowed(latestState, args);
          let failedState = applyRepoUpdateStatus(latestState, 'sync-delegation-failed', {
            fromCommit: updateResult.fromCommit, toCommit: updateResult.toCommit, error: error.message });
          let failedSnapshot = this.#snapshotFor(failedState);
          failedState = failedSnapshot.state;
          this.#write(failedSnapshot);
          report = maybeWriteUpdateReport({ args, hubPath, state: failedState, checksum: failedSnapshot.checksum,
            context: {
              repo: {
                status: 'sync-delegation-failed',
                repoPath: updateResult.repoPath || this.#state.repo_path || '',
                fromCommit: updateResult.fromCommit,
                toCommit: updateResult.toCommit,
                changedFiles: updateResult.changedFiles || [],
                validationStatus: updateResult.validation?.status || 'passed',
                error: error.message
              },
              nativePluginCache: this.#nativePluginCache
            } });
          failedState = report.state;
          if (report.reportPath || report.stateChanged) {
            failedSnapshot = { ...failedSnapshot, state: failedState };
            this.#write(failedSnapshot);
          }
          this.#snapshot = failedSnapshot;
        }
      } finally {
        releaseLock(relock);
      }
      printUpdateReportLine(args, report);
      return this.#hookSafe(error, this.#snapshot, report.state);
    }
  }

  // Phase 4: the final update report.
  #finalReport() {
    const args = this.#args, hubPath = this.#hubPath, testHooks = this.#testHooks;
    const statusState = this.#statusState;
    const finalState = this.#hubState(statusState);
    if (testHooks.beforeFinalReportLock) testHooks.beforeFinalReportLock({ hubPath, statusState, snapshot: this.#snapshot });
    const reportLock = acquireLock(path.dirname(hubPath), args);
    let report = { state: finalState, reportPath: '' };
    try {
      if (reportLock.acquired) {
        const latestState = this.#hubState(finalState);
        assertSourceDowngradeAllowed(latestState, args);
        let reportSnapshot = this.#snapshotFor(latestState);
        const reportState = reportSnapshot.state;
        const reportContext = {
          repo: repoReportContextFromUpdate(reportState, this.#updateResult, this.#previousObservedRepoCommit),
          nativePluginCache: this.#nativePluginCache,
          installCheck: this.#installCheck
        };
        report = maybeWriteUpdateReport({ args, hubPath, state: reportState, checksum: reportSnapshot.checksum, context: reportContext });
        if (testHooks.afterFinalReportBuild) testHooks.afterFinalReportBuild({ args, report, reportContext, reportSnapshot });
        if (report.reportPath || report.stateChanged) {
          reportSnapshot = { ...reportSnapshot, state: report.state };
          this.#write(reportSnapshot);
        }
        this.#snapshot = reportSnapshot;
      }
    } finally {
      releaseLock(reportLock);
    }
    printUpdateReportLine(args, report);
    if (!report.reportPath && !args.hook && this.#updateResult.status === 'up-to-date') {
      console.log('Toolkit already up to date.');
    }
    const finalAudit = this.#audit(this.#snapshot, report.state);
    if (args.audit) console.log(JSON.stringify(finalAudit, null, 2));
    return { status: 0, audit: finalAudit };
  }

  // The same-session notice when this run moved the checkout (toolkit-update-notice.cjs). A
  // notice that cannot be built is left out; the update and its report stand. After it, one line when
  // a memory note memory tidy removed lost the Toolkit text that covered it in the moved checkout
  // (toolkit-memory-tidy-tombstones.cjs: local reads only, at most 200 records, never throws). It is
  // checked against the moved checkout itself, the release this update installs.
  #printNotice() {
    const update = this.#updateResult;
    if (!update || update.fromCommit === update.toCommit) return;
    const args = this.#args;
    const hooksRunCheckout = args.syncSource === 'claude-plugin' && !process.env[HANDOFF_ENV]
      && samePath(runtimeClaudePluginRoot(), update.repoPath);
    // The owed one-time lines are marked said under the lock before the notice prints, so of two moves
    // close together only one says them (a run that dies between the mark and the print loses them).
    const said = this.#markUnrecordedSaid();
    try {
      const notice = updateNotice({ git: (gitArgs) => gitCommand(update.repoPath, gitArgs), fromCommit: update.fromCommit,
        toCommit: update.toCommit, changedFiles: update.changedFiles, syncSource: args.syncSource, hooksRunCheckout,
        unsetSettings: this.#statusState?.setup_rows_unset || {}, unrecordedSettings: said.computer, unrecordedApps: said.apps });
      if (notice) console.log(notice);
    } catch { /* no notice */ }
    const removedNotes = afterUpdateLine({ root: update.repoPath });
    if (removedNotes) console.log(removedNotes);
  }

  // Takes the owed one-time lines (the computer's, and each app's) from owed to said under the lock and
  // returns the ones this run took, which only this run's notice then says. A run that cannot take the
  // lock or write, or whose source a newer bridge already recorded (assertSourceDowngradeAllowed), takes
  // none: they stay owed for the next notice.
  #markUnrecordedSaid() {
    const none = { computer: false, apps: [] };
    const owedApps = (state) => Object.keys(state.setup_rows_unrecorded_apps).filter((app) => state.setup_rows_unrecorded_apps[app] === 'owed').sort();
    let lock = null;
    try {
      const peek = this.#hubState(this.#statusState);
      if (peek.setup_rows_unrecorded !== 'owed' && !owedApps(peek).length) return none;
      if (this.#testHooks.beforeUnrecordedMark) this.#testHooks.beforeUnrecordedMark({ hubPath: this.#hubPath });
      lock = acquireLock(path.dirname(this.#hubPath), this.#args);
      if (!lock.acquired) return none;
      const latest = this.#hubState(this.#statusState);
      assertSourceDowngradeAllowed(latest, this.#args);
      const taken = { computer: latest.setup_rows_unrecorded === 'owed', apps: owedApps(latest) };
      if (!taken.computer && !taken.apps.length) return none;
      const snapshot = this.#snapshotFor({ ...latest, setup_rows_unrecorded: taken.computer ? 'said' : latest.setup_rows_unrecorded,
        setup_rows_unrecorded_apps: { ...latest.setup_rows_unrecorded_apps, ...Object.fromEntries(taken.apps.map((app) => [app, 'said'])) } });
      this.#write(snapshot);
      this.#snapshot = snapshot;
      return taken;
    } catch { return none; } finally {
      if (lock) releaseLock(lock);
    }
  }

  run() {
    const early = this.#updateRepository();
    if (early) return early;
    this.#refreshSnapshot();
    const failed = this.#delegateSync();
    if (failed) return failed;
    this.#installCheck = sessionStartInstallCheck(this.#args, this.#hubPath, this.#codexGlobalRules);
    const result = this.#finalReport();
    this.#printNotice();
    return result;
  }
}
function runRepoAutoUpdate({ args, hubPath, state, checksum, testHooks = {}, codexGlobalRules = null }) {return new RepositoryAutoUpdateOperation({args,hubPath,state,checksum,testHooks,codexGlobalRules}).run();}

function persistActiveWrite({
  args,
  hubPath,
  cleanupResult,
  buildReportContext,
  testHooks = {}
}) {
  const lock = acquireLock(path.dirname(hubPath), args);
  if (!lock.acquired) {
    console.log(`Toolkit local bridge: ${sanitizeOutputMessage(lock.skipReason)}; skipping sync.`);
    return {
      state: normalizedState(readJsonIfExists(path.join(hubPath, 'state.json'))),
      reportPath: '',
      persisted: false
    };
  }

  try {
    const latestState = normalizedState(readJsonIfExists(path.join(hubPath, 'state.json')));
    assertSourceDowngradeAllowed(latestState, args);
    let state = applyRequestedState(latestState, args);
    state.last_update_report_cleanup = cleanupResult;
    let snapshot = deriveSnapshotGeneration({ args, hubPath, state, prepareForWrite: true });
    state = snapshot.state;

    // Source-version persistence is independent of optional report creation.
    writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks);
    const report = maybeWriteUpdateReport({
      args,
      hubPath,
      state,
      checksum: snapshot.checksum,
      context: buildReportContext(state)
    });
    if (report.reportPath || report.stateChanged) {
      snapshot = { ...snapshot, state: report.state };
      writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks);
    }
    return { ...report, snapshot, persisted: true };
  } finally {
    releaseLock(lock);
  }
}

// The one-time clean-up of what retired Toolkit features left on a computer, run at every session
// start (both apps, any copy, a cloud session too). The controller handoff snapshot: its after-tool
// hook's session files (handoff-sessions/) and refresh lock, and its store command's run record and
// per-computer memory folder records (handoff-folders/), all in Toolkit's user-state folder, and the
// empty `~/.toolkit-handoff-off` a scheduled task's first step made in the home folder. The parallel
// CI shards offer: its memory of shard pull requests the owner closed (ci-shards-closed.v1.json, in
// the user-state folder). Each is removed only
// when it is that exact name directly in that folder and the kind the feature wrote (a folder or a
// file, never a link); the home file only when it is empty. Anything else is left alone. Advisory: an
// error leaves that entry for the next session start and prints nothing.
// Remove each entry once every supported install has refreshed past the release that retired its
// feature (at the controller's call, no earlier than the release after next).
const RETIRED_USER_STATE = Object.freeze([['handoff-sessions', 'folder'], ['handoff-folders', 'folder'], ['handoff-refresh.json', 'file'], ['handoff-refresh.lock', 'file'], ['ci-shards-closed.v1.json', 'file']]);
class RetiredUserState {
  #stateDirectory; #home;
  constructor({ stateDirectory, home }) { this.#stateDirectory = stateDirectory; this.#home = home; }

  // This computer's own folders. A user-state folder that cannot be resolved skips the clean-up, so a
  // session start never fails on it.
  static atSessionStart() {
    let state;
    try { state = new RetiredUserState({ stateDirectory: require('./toolkit-user-state.cjs').userStateDirectory(), home: os.homedir() }); } catch { return; }
    state.remove();
  }

  remove() {
    for (const [name, kind] of RETIRED_USER_STATE) this.#removeIf(path.join(this.#stateDirectory, name), kind);
    this.#removeIf(path.join(this.#home, '.toolkit-handoff-off'), 'empty file');
  }

  #removeIf(target, kind) {
    try {
      const entry = fs.lstatSync(target);
      if (kind === 'folder' ? !entry.isDirectory() : !entry.isFile()) return;
      if (kind === 'empty file' && entry.size !== 0) return;
      fs.rmSync(target, { recursive: kind === 'folder', force: true });
    } catch { /* absent, or busy until the next session start */ }
  }
}

// One bridge invocation: isolated project commands, hook no-ops, audit, the
// repository auto-update path, active no-target bookkeeping and the locked target sync.
class LocalBridgeRun {
  #argv; #testHooks; #args = null; #hubPath = null; #codexGlobalRules = null; #installCheck; #checkoutCurrent = false;
  constructor(argv, testHooks = {}) { this.#argv = argv; this.#testHooks = testHooks; }

  // The project-local Antigravity skill copy never touches hub state.
  #isolatedProjectCommand(args) {
    if (!args.copyAntigravitySkills) return null;
    assertIsolatedProjectCommandArgs(args, '--copy-antigravity-skills', '--antigravity-project-root');
    const result = copyPortableSkills({ projectRoot: args.antigravityProjectRoot,
      sourceSkillsRoot: path.resolve(__dirname, '..', '..', 'skills'), write: args.write });
    console.log(JSON.stringify(result, null, 2));
    return { status: 0, result };
  }

  #reportContext(state) {
    const args = this.#args;
    return {
      repo: repoReportContextFromState(state, args),
      nativePluginCache: nativePluginCacheStatusForReport(args, state, { repoPath: state.repo_path, validateRepo: true }),
      installCheck: this.#installCheck !== undefined ? this.#installCheck : sessionStartInstallCheck(args, this.#hubPath, this.#codexGlobalRules)
    };
  }

  // A session start whose checkout already matches the remote skips the update and the hub write.
  // The install check still runs (it copies only what is stale), and a result that needs a person
  // goes through the usual report path, without the update.
  #unchangedStart() {
    const check = sessionStartInstallCheck(this.#args, this.#hubPath, this.#codexGlobalRules);
    // A check that refreshed something (helpers, global rules, Antigravity copies) still gets its report.
    if (!check || (check.status === 'passed' && !(check.checks || []).some((entry) => entry.updated === true))) return { status: 0, audit: null };
    this.#installCheck = check;
    this.#checkoutCurrent = true;
    return null;
  }

  // Prunes old update reports on write; otherwise reports the last recorded cleanup.
  #cleanupReports(state) {
    const args = this.#args;
    const cleanupResult = args.write
      ? cleanupUpdateReports({ retentionDays: state.update_report_retention_days, keepPaths: [state.open_action_report?.path] })
      : (state.last_update_report_cleanup || {
          retention_days: state.update_report_retention_days,
          report_log_directory: updateReportDir(),
          max_report_files: DEFAULT_UPDATE_REPORT_MAX_FILES,
          deleted_count: 0,
          skipped_count: 0,
          error_count: 0,
          errors: []
        });
    state.last_update_report_cleanup = cleanupResult;
    if (args.write && cleanupResult.error_count && !args.hook) {
      console.warn(`Toolkit update report cleanup warning: ${cleanupResult.errors.map(sanitizeOutputMessage).join('; ')}`);
    }
    return cleanupResult;
  }

  // An active hook or sync run records its hub state and update report.
  #persistActiveWrite(cleanupResult, snapshot) {
    const args = this.#args, hubPath = this.#hubPath;
    const report = persistActiveWrite({ args, hubPath, cleanupResult, testHooks: this.#testHooks,
      buildReportContext: (state) => this.#reportContext(state) });
    const { checksum } = report.snapshot || snapshot;
    const finalAudit = buildAudit({ args, hubPath, state: report.state, checksum });
    if (report.reportPath || report.actionRequired) printUpdateReportLine(args, report);
    else if (!args.hook) console.log('Toolkit local bridge sync complete.');
    return { status: 0, audit: finalAudit };
  }

  #hasConfiguredState(existingState) {
    return Boolean(existingState.hub_version || Object.keys(existingState.bridge_versions_by_source || {}).length
      || existingState.auto_sync_enabled || existingState.repo_path);
  }

  // Writes the hub snapshot for a settings change under the hub lock.
  #lockedSync(cleanupResult, audit) {
    const args = this.#args, hubPath = this.#hubPath, testHooks = this.#testHooks;
    const lock = acquireLock(path.dirname(hubPath), args);
    if (!lock.acquired) {
      console.log(`Toolkit local bridge: ${sanitizeOutputMessage(lock.skipReason)}; skipping sync.`);
      return { status: 0, audit };
    }
    try {
      const lockedState = normalizedState(readJsonIfExists(path.join(hubPath, 'state.json')));
      assertSourceDowngradeAllowed(lockedState, args);
      let state = applyRequestedState(lockedState, args);
      state.last_update_report_cleanup = cleanupResult;
      let snapshot = deriveSnapshotGeneration({ args, hubPath, state, prepareForWrite: true });
      state = snapshot.state;
      const { checksum } = snapshot;
      writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks);
      const report = maybeWriteUpdateReport({ args, hubPath, state, checksum, context: this.#reportContext(state) });
      state = report.state;
      if (report.reportPath || report.stateChanged) {
        snapshot = { ...snapshot, state };
        writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks);
      }
      const finalAudit = buildAudit({ args, hubPath, state, checksum });
      if (args.audit) console.log(JSON.stringify(finalAudit, null, 2));
      else if (report.reportPath || report.actionRequired) printUpdateReportLine(args, report);
      else if (!args.hook) console.log('Toolkit local bridge sync complete.');
      return { status: 0, audit: finalAudit };
    } finally {
      releaseLock(lock);
    }
  }

  // A Claude Code session started from a Toolkit copy that is not the installed plugin (a
  // test candidate loaded with --plugin-dir, or an account-synced copy) does no session-start
  // maintenance with its own code and records nothing: the update state and the managed checkout
  // belong to the installed copy. Claude Code runs the installed copy from its marketplace folder,
  // which must also be the managed checkout recorded in the hub state. The Claude desktop app's
  // account copy hands the session start to that checkout's own script, so the checkout, global
  // rules and helpers stay current on a PC that only uses the app.
  #uninstalledClaudeCopy(args) {
    if (!args.hook || args.syncSource !== 'claude-plugin') return false;
    const root = runtimeClaudePluginRoot();
    const managedCheckout = normalizedState(readJsonIfExists(path.join(args.hub || defaultHubPath(), 'state.json'))).repo_path;
    if (managedCheckout && samePath(root, managedCheckout)
      && (this.#handedOff() || new ClaudePluginRegistry().isRunningCopy(root))) return false;
    const newer = newerWorkspaceToolkit(root);
    // A cloud session always runs a synced copy and has no checkout to maintain; it hears about
    // its copy only when the copy is older than a Toolkit repository it works in.
    if (process.env.CLAUDE_CODE_REMOTE === 'true' && !newer) return true;
    const handOff = isClaudeAccountCopy(root) && managedCheckout
      ? handOffToCheckout(args, root, managedCheckout)
      : { lines: [`Toolkit: this session runs an uninstalled Toolkit copy (${slash(root)}); session-start maintenance is skipped and nothing is recorded.`] };
    const lines = handOff.lines;
    if (newer) lines.push(`Toolkit: this copy is ${BRIDGE_VERSION}, older than the ${newer.version} in the Toolkit repository at ${slash(newer.root)}, so safety hooks added since then do not run in this session. Ask the owner to refresh the account's Toolkit plugin copy.`);
    const appCopy = claudeAppCopyStatus(root, managedCheckout);
    if (appCopy.context) lines.push(appCopy.context);
    // Only this app's own copy is reported here: a Claude session never reports Codex's Toolkit state.
    const owner = [handOff.owner, appCopy.reminder].filter(Boolean).join('\n');
    if (!owner) {
      for (const line of lines) console.log(line);
      return true;
    }
    // Hook text on stdout reaches only the model, so what the owner must act on goes to them twice
    // over: in the hook's systemMessage, and as a context line asking the session to say it in its first reply.
    lines.push(`Toolkit update reminder for the owner: ${owner} Say this reminder to the owner once, in your first reply.`);
    console.log(JSON.stringify({ systemMessage: owner, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: lines.join('\n') } }));
    return true;
  }

  // The managed checkout's own script, run by the account copy's hand-off (HANDOFF_ENV names a
  // copy inside the Claude app's account-plugin folders).
  #handedOff() {
    const from = process.env[HANDOFF_ENV];
    return Boolean(from) && isClaudeAccountCopy(path.resolve(from));
  }

  execute() {
    const args = this.#args = parseArgs(this.#argv);
    const isolated = this.#isolatedProjectCommand(args);
    if (isolated) return isolated;
    if (args.hook) RetiredUserState.atSessionStart();
    if (this.#uninstalledClaudeCopy(args)) return { status: 0, audit: null };
    assertReconciliationCommandArgs(args);
    const hubPath = this.#hubPath = assertSafeWritePath(args.hub || defaultHubPath(), 'hub path');
    const existingState = normalizedState(readJsonIfExists(path.join(hubPath, 'state.json')));
    if (args.reconcileStaging) {
      assertSourceDowngradeAllowed(existingState, args);
      return runStagingReconciliation({ args, hubPath, testHooks: this.#testHooks });
    }
    maybePrintAgentRulesPreflight(args, existingState, hubPath);
    assertSourceDowngradeAllowed(existingState, args);
    if (isHookNoop(args, existingState)) {
      if (existingState?.hub_version && !existingState.auto_sync_enabled) {
        console.log('Toolkit local bridge: auto-sync disabled; run node repo/scripts/toolkit-local-bridge.cjs --audit for status.');
      }
      return { status: 0, audit: null };
    }
    if (shouldRunRepoAutoUpdate(args, existingState) && checkoutAlreadyCurrent(args, existingState)) {
      const unchanged = this.#unchangedStart();
      if (unchanged) return unchanged;
    }
    this.#codexGlobalRules = maybeRefreshCodexGlobalRules(args, existingState);

    const requested = applyRequestedState(existingState, args);
    const cleanupResult = this.#cleanupReports(requested);
    const snapshot = deriveSnapshotGeneration({ args, state: requested });
    const state = snapshot.state;
    const { checksum } = snapshot;
    if (this.#testHooks.afterInitialSnapshotDerivation) this.#testHooks.afterInitialSnapshotDerivation(snapshot);

    const audit = buildAudit({ args, hubPath, state, checksum });
    if (args.audit || !args.write) console.log(JSON.stringify(audit, null, 2));
    if (!args.write) return { status: 0, audit };
    if (shouldRunRepoAutoUpdate(args, state) && !this.#checkoutCurrent) {
      return runRepoAutoUpdate({ args, hubPath, state, checksum, testHooks: this.#testHooks, codexGlobalRules: this.#codexGlobalRules });
    }
    const plainSync = args.syncEnabled && !args.enableAutoSync && !args.disableAutoSync;
    if (plainSync) {
      if (!this.#hasConfiguredState(existingState)) {
        if (!args.hook) console.log('Toolkit local bridge: nothing configured to sync.');
        return { status: 0, audit };
      }
      return this.#persistActiveWrite(cleanupResult, snapshot);
    }
    if (args.hook) return this.#persistActiveWrite(cleanupResult, snapshot);
    return this.#lockedSync(cleanupResult, audit);
  }
}
function run(argv=process.argv.slice(2),testHooks={}){return new LocalBridgeRun(argv,testHooks).execute();}

// Session starts in a row whose bridge hook stopped on an error. Kept beside the hub snapshot
// directory (like the notice ledger); a hook run that completes removes it. Best effort only.
function hookSkipFile(argv) {
  const index = argv.indexOf('--hub');
  const inline = argv.find((arg) => arg.startsWith('--hub='));
  const hub = index >= 0 && argv[index + 1] ? argv[index + 1] : inline ? inline.slice('--hub='.length) : defaultHubPath();
  return path.join(path.dirname(path.resolve(hub)), 'hook-skips.json');
}

function recordHookSkip(argv, now = timestamp()) {
  try {
    const file = hookSkipFile(argv);
    const previous = readJsonIfExists(file);
    const count = Number.isSafeInteger(previous?.count) && previous.count > 0 ? previous.count + 1 : 1;
    const since = count > 1 && typeof previous.since === 'string' ? previous.since : now;
    writeJson(file, { schema_version: 1, count, since });
    return { count, since };
  } catch { return { count: 1, since: now }; }
}

function clearHookSkips(argv) {
  try { fs.rmSync(hookSkipFile(argv), { force: true }); } catch { /* best effort */ }
}

function hookSkipLine(message, skips) {
  const base = `Toolkit local bridge hook skipped: ${sanitizeOutputMessage(message)}`;
  return skips.count > 1 ? `${base} (${skips.count} session starts in a row since ${String(skips.since).slice(0, 10)}; tell the owner before other work)` : base;
}

if (require.main === module) {
  try {
    const result = run();
    if (process.argv.includes('--hook')) clearHookSkips(process.argv.slice(2));
    process.exit(result.status || 0);
  } catch (error) {
    const reconciliationRequested = process.argv.some((arg) => arg === '--reconcile-staging' || arg.startsWith('--reconcile-staging='));
    if (process.argv.includes('--hook') && !reconciliationRequested) {
      console.log(hookSkipLine(error.message, recordHookSkip(process.argv.slice(2))));
      process.exit(0);
    }
    console.error(`FAIL: ${sanitizeOutputMessage(error.message)}`);
    process.exit(1);
  }
}

module.exports = {
  BRIDGE_VERSION,
  SYNC_SOURCES,
  defaultState,
  compareVendoredRepoChecks,
  governanceEnabledAt,
  governanceStateAt,
  acquireLock,
  lockOwnerLiveness,
  parseArgs,
  releaseLock,
  releaseRecoveryMarker,
  run,
  toolkitSkillPayload,
  payloadChecksum,
  compareSemver,
  getRepoValidationLabels,
  runRepoValidation,
  updateReportSignature,
  classifyUpdateReport,
  maybeWriteUpdateReport,
  printUpdateReportLine,
  hookSkipLine,
  recordHookSkip,
  clearHookSkips,
  updateReportDir,
  isUpdateReportPath,
  cleanupUpdateReports,
  sanitizeOutputMessage,
  openUpdateReport,
  replaceDirectoryAtomically,
  runAgentRulesPreflight,
  formatAgentRulesPreflight,
  maybeRefreshCodexGlobalRules,
  codexGlobalRulesReportEntry,
  pluginVersionRow
};
