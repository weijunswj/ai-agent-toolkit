#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { stripVTControlCharacters } = require('node:util');
const {
  refreshOutOfTime, verifyInstalledCacheFreshness
} = require('./setup-codex-toolkit-plugin.cjs');
const { resolvePathExecutable } = require('./claude-process-launch.cjs');
const {
  auditOwnedStaging,
  cleanupOwnedGeneration,
  createOwnedStagingGeneration,
  markOwnedStaging,
  reconcileOwnedStaging
} = require('./toolkit-staging-generations.cjs');
const { addSessionRefreshChecks, AntigravitySessionRefresh, copyPortableSkills, refreshLock } = require('./toolkit-antigravity-project-skills.cjs');
const { ClaudePluginRegistry, namedBash } = require('./toolkit-claude-plugin-registry.cjs');
const { GitBash, MISSING_LINE } = require('./toolkit-git-bash.cjs');
const { samePath } = require('./toolkit-canonical-path.cjs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
const { exitWhenWritten, runToEnd } = require('./toolkit-run-to-end.cjs');
const { accountCopyBehind, claudeAccountPluginFolders, refreshReminder } = require('./toolkit-claude-account-copy.cjs');
const { HUB, HubFolder } = require('./toolkit-hub-folder.cjs');
const { RECORD, ToolkitRecordFile } = require('./toolkit-record-file.cjs');
const { whileTreeMoves } = require('./toolkit-update-marker.cjs');
const { CREDENTIAL_HELPERS, plainGit, signInFailed } = require('./toolkit-git-words.cjs');
const { updateNotice } = require('./toolkit-update-notice.cjs');
const { CAUSE_LIMIT, InstallChecks, OpenProblems, REPO_ERRORS, lookedAt, problemsIn, reportTop, successText } = require('./toolkit-update-report-causes.cjs');
const { afterUpdateLine } = require('./toolkit-memory-tidy-tombstones.cjs');
const updateLock = require('./toolkit-update-lock.cjs');
const { releaseLock, releaseRecoveryMarker } = updateLock;
const { GlobalRules, describeResult: describeGlobalRules } = require('./toolkit-global-rules.cjs');
const { findBlocks } = require('./toolkit-managed-block.cjs');
const { hideInData, hideSecrets, say } = require('./toolkit-secret-words.cjs');
const { TOOLKIT_VERSION, compareVersions, isToolkitSourceCheckout } = require('./toolkit-version.cjs');

const ARCHITECTURE_VERSION = 2;
const BRIDGE_VERSION = TOOLKIT_VERSION;
const STATE_SCHEMA_VERSION = 1;
const SYNC_SOURCES = ['repo', 'codex-plugin', 'claude-plugin'];
const DEFAULT_REPO_BRANCH = 'main';
const DEFAULT_REPO_REMOTE = 'https://github.com/weijunswj/ai-agent-toolkit';
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UPDATE_REPORT_ROOT = path.join('ai-agent-toolkit', 'update-reports');
const DEFAULT_UPDATE_REPORT_RETENTION_DAYS = 7;
const DEFAULT_UPDATE_REPORT_MAX_FILES = 200;
const HOOK_LIGHT_VALIDATION_TEST = path.join('repo', 'tests', 'toolkit-local-bridge-hook-light.test.cjs');
// For each of the two checks. On a computer at full load they took 6 s and 1 s, and the first 42 s from a cold disk.
const VALIDATION_TIMEOUT_MS = 120000;
const INSTALL_CHECK_TIMEOUT_MS = 60000;
const DELEGATED_SYNC_TIMEOUT_MS = 120000;
const FETCH_TIMEOUT_MS = 120000;
const PLUGIN_SETUP_HELPER_TIMEOUT_MS = 180000;
const NATIVE_PLUGIN_CACHE_REPORT_ERROR_LIMIT = 5;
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
      throw new Error(`Unknown argument: ${arg}. Run the bridge with --help for the options to use instead. If an older Toolkit setup sent it, run the same setup command again: Toolkit is up to date now.`);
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
    const result = runToEnd(command, commandArgs, {
      cwd: options.cwd,
      readOnly: options.readOnly,
      timeout: options.timeout || 30000,
      env: { ...process.env, ...(options.env || {}) }
    });
    // The step keeps its exit code: a finished one is not run again for its words.
    if (result.wordsMissing) say.warn(`Toolkit warning: ${path.parse(command).name} ${path.basename(commandArgs[0] || '')}: ${result.wordsMissing}`);
    return {
      ok: result.status === 0,
      status: result.status,
      wordsMissing: result.wordsMissing,
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      error: result.error ? result.error.message : '',
      // With an exit code the command did finish: only something it left running kept its output open.
      outOfTime: result.error?.code === 'ETIMEDOUT' && result.status === null
    };
  } catch (error) {
    return { ok: false, status: null, wordsMissing: '', stdout: '', stderr: '', error: error.message, outOfTime: false };
  }
}

function commandOutput(result) {
  return withMissing(`${result.stdout || ''}${result.stderr || ''}${result.error || ''}`, result);
}

// What a program itself said about its failed step: its messages go to the error output, the rest to the other one.
function saidReason(result) {
  return withMissing(result.stderr || result.stdout || result.error || '', result);
}

// Its words, and that some of them may be missing.
const withMissing = (words, { wordsMissing }) => [words.trim(), wordsMissing].filter(Boolean).join(' ');

function fetchWithCredentialFallback(repoPath, branch, fetchRef) {
  const refspec = `${branch}:${fetchRef}`;
  // A fetch that ran out of time keeps its outOfTime: the update reads it as out of time, never as offline.
  const defaultFetch = gitCommand(repoPath, ['fetch', '--no-tags', 'origin', refspec], { timeout: FETCH_TIMEOUT_MS, env: plainGit() });
  if (defaultFetch.ok) return defaultFetch;

  let lastError = commandOutput(defaultFetch);
  if (!signInFailed(lastError)) return defaultFetch;

  for (const helper of CREDENTIAL_HELPERS) {
    const fallback = gitCommand(
      repoPath,
      ['-c', `credential.helper=${helper}`, 'fetch', '--no-tags', 'origin', refspec],
      { timeout: FETCH_TIMEOUT_MS, env: plainGit() }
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
  return runCommand(resolvePathExecutable('git'), args, { cwd: repoPath, timeout: options.timeout || 30000, readOnly: options.readOnly, env: options.env });
}

// A git step of the update stopped at its limit ran out of time, as on a busy computer or a slow connection: the
// update stops there as out of time, never as that step's failure, and the next start runs it again. A step whose
// words are lost stops it too, as a step that did not finish and no more: git ends as failed when its answer finds
// no room, even once it has moved the folder on, so nobody can tell why. Exit code 1 is an answer by itself, and a
// step of SPEAKING_STEPS that ended well and said nothing gave none.
const SPEAKING_STEPS = Object.freeze(['rev-parse', 'remote']);
function gitStepAnswered(result, args, timeout, details = {}) {
  if (result.outOfTime) {
    const message = `git ${args[0]} ran out of time after ${timeout / 1000} seconds (ETIMEDOUT)`;
    throw repoUpdateError('git-out-of-time', message, { ...details, error: message });
  }
  if (result.wordsMissing && (result.ok ? SPEAKING_STEPS.includes(args[0]) && !result.stdout.trim() : result.status !== 1)) {
    const message = `git ${args[0]} did not finish: ${commandOutput(result)}`;
    throw repoUpdateError('skipped', message, { ...details, error: message });
  }
  return result;
}

function updateGit(repoPath, args, { timeout = 30000, details } = {}) {
  return gitStepAnswered(gitCommand(repoPath, args, { timeout }), args, timeout, details);
}

function requireGit(repoPath, args, label, details = {}) {
  const result = updateGit(repoPath, args, { details });
  if (!result.ok) {
    const message = `${label || `git ${args.join(' ')}`} failed: ${commandOutput(result)}`;
    throw repoUpdateError('skipped', message, { ...details, error: message });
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
  next.last_repo_update_error = hideSecrets(details.error || '');
  return next;
}

// The checks of a moved checkout, the same for a session start and an update by hand. CI runs the full tests.
const VALIDATION_SUITE = Object.freeze([
  { kind: 'files', label: 'node repo/scripts/validate-toolkit.cjs', args: [path.join('repo', 'scripts', 'validate-toolkit.cjs')] },
  { kind: 'tests', label: 'node --test repo/tests/toolkit-local-bridge-hook-light.test.cjs', args: ['--test', HOOK_LIGHT_VALIDATION_TEST] }
]);

function getRepoValidationLabels() {
  return VALIDATION_SUITE.map((entry) => entry.label);
}

// A check stopped at its limit ran out of time, unless it had already printed a failure by then.
const FAILURE_LINE = /^\s*(?:not ok\b|\u2716|FAIL:)/m;
const printedFailure = ({ stdout, stderr }) => FAILURE_LINE.test(stripVTControlCharacters(`${stdout}\n${stderr}`));
function runRepoValidation(repoPath) {
  const commands = [];
  for (const validation of VALIDATION_SUITE) {
    commands.push(validation.label);
    const result = runCommand(process.execPath, validation.args, {
      cwd: repoPath,
      timeout: VALIDATION_TIMEOUT_MS
    });
    if (result.outOfTime && !printedFailure(result)) {
      const message = `${validation.label} ran out of time after ${VALIDATION_TIMEOUT_MS / 1000} seconds (ETIMEDOUT)`;
      throw repoUpdateError('validation-out-of-time', message, { error: message, validationStatus: 'out of time', validationCommand: validation.label });
    }
    if (!result.ok) {
      throw repoUpdateError(
        'validation-failed',
        `${validation.label} failed: ${commandOutput(result)}`,
        {
          error: validation.label,
          kind: validation.kind,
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
const READERS_BUSY_MESSAGE = "another session start was still reading Toolkit's files after 15 seconds; the update runs at the next session start";
function throwIfReadersBusy(moved, details) {
  if (!moved) throw repoUpdateError('skipped', READERS_BUSY_MESSAGE, { ...details, error: REPO_ERRORS.READERS_BUSY });
  return moved;
}

// A session start whose managed checkout already matches the remote does no fetch, validation or
// copy. It costs one state read, one local git call and at most one `git ls-remote`, and none
// within REMOTE_CHECK_INTERVAL_MS of the last check that found it current. The record of that check
// (remote-check.json, beside the hub snapshot directory) holds the checkout, branch and commit only.
const REMOTE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const REMOTE_CHECK_FILE = 'remote-check.json';
const CURRENT_STATUSES = new Set(['updated', 'up-to-date']);

// A small record beside the hub. It is replaced in one step, so a run that is cut off leaves the last one whole.
const recordFile = (file) => new ToolkitRecordFile(file, { understand: (value) => (plainObject(value) ? value : null) });
const remoteCheck = (args) => recordFile(path.join(controlRootOf(args), REMOTE_CHECK_FILE));

// The last look at the remote, or null. One that does not read counts as none: this start then looks again.
function lastRemoteCheck(args) {
  const last = remoteCheck(args).read();
  if (last.state === RECORD.OK) return last.value;
  if (last.state === RECORD.NONE) return null;
  console.log('Toolkit: the record of the last update check could not be read, as when a session start is cut off, so this start checks for updates in full.');
  // It holds nothing to keep, and gone it is told once. One that only cannot be read now stays.
  if (last.state === RECORD.DAMAGED) try { remoteCheck(args).save(null); } catch { /* this start's own check replaces it */ }
  return null;
}

// The open problems as the app whose session start runs knows them; a manual or repo run is no app.
function openProblems(state, args) {
  return new OpenProblems(state.open_action_report, APP_NAMES[args.syncSource] ? args.syncSource : '');
}

// Whether this session start may skip the repository update. Any doubt (a failed last update, a
// checkout moved by hand, another branch, an unreadable remote, a version not yet recorded for this
// source, an update problem of this app still open) answers false, so the full update path runs and reports as before.
function checkoutAlreadyCurrent(args, state, { now = Date.now() } = {}) {
  if (!args.hook || !state.repo_path || args.syncSource === 'codex-plugin') return false;
  if (!CURRENT_STATUSES.has(state.last_repo_update_status) || !state.last_repo_update_to_commit) return false;
  if (recordedBridgeVersionForSource(state, args.syncSource) !== BRIDGE_VERSION) return false;
  if (openProblems(state, args).anyUpdate()) return false;
  const repoPath = path.resolve(state.repo_path);
  const branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  const last = lastRemoteCheck(args);
  const recordMatches = last && last.repo_path === repoPath && last.branch === branch && last.commit === state.last_repo_update_to_commit;
  if (recordMatches && now - Date.parse(last.checked_at) >= 0 && now - Date.parse(last.checked_at) < REMOTE_CHECK_INTERVAL_MS) return true;
  // An app that cannot start Git gets its report from the full path, like any other failure of the update.
  try { resolvePathExecutable('git'); } catch { return false; }
  const local = gitCommand(repoPath, ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD']);
  const [head, current] = local.ok ? local.stdout.trim().split(/\r?\n/) : [];
  if (!head || current !== branch || head !== state.last_repo_update_to_commit) return false;
  const remote = gitCommand(repoPath, ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`], { timeout: 20000 });
  const remoteHead = remote.ok ? remote.stdout.trim().split(/\s+/)[0] : '';
  if (remoteHead !== head) return false;
  try { remoteCheck(args).save({ schema_version: 1, repo_path: repoPath, branch, commit: head, checked_at: new Date(now).toISOString() }); }
  catch { /* the next start checks the remote again */ }
  return true;
}

// The branch and the commit a start switched the folder away from, as every report of that start names them.
const switchOf = ({ branchSwitchedFrom = '', switchedFromCommit = '' }) => ({ branchSwitchedFrom, switchedFromCommit });

function validateAndUpdateRepo(state, args = {}) {
  const repoPath = path.resolve(state.repo_path || '');
  const branch = state.repo_branch || DEFAULT_REPO_BRANCH;
  const expectedRemote = state.repo_remote || DEFAULT_REPO_REMOTE;
  if (!state.repo_path) {
    throw repoUpdateError('skipped', 'repo auto-update enabled but repo_path is not configured', {
      error: REPO_ERRORS.NOT_CONFIGURED
    });
  }
  if (!fs.existsSync(repoPath) || !fs.statSync(repoPath).isDirectory()) {
    throw repoUpdateError('skipped', `configured repo_path does not exist: ${repoPath}`, {
      error: REPO_ERRORS.PATH_MISSING
    });
  }
  const inside = updateGit(repoPath, ['rev-parse', '--is-inside-work-tree']);
  // No exit code: git itself did not start here, which says nothing about the folder.
  if (inside.status === null) throw new Error(`git could not be started: ${inside.error}`);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    throw repoUpdateError('skipped', `configured repo_path is not a git worktree: ${repoPath}`, {
      error: REPO_ERRORS.NOT_GIT
    });
  }
  const currentBranch = requireGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'], 'read current branch');
  const remoteResult = updateGit(repoPath, ['remote', 'get-url', '--all', 'origin']);
  if (!remoteResult.ok) {
    throw repoUpdateError('skipped', `could not read origin remote: ${commandOutput(remoteResult)}`, {
      error: REPO_ERRORS.REMOTE_MISSING
    });
  }
  const actualRemotes = remoteResult.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const expectedComparable = normalizeRemoteForCompare(expectedRemote);
  if (!actualRemotes.some((remote) => normalizeRemoteForCompare(remote) === expectedComparable)) {
    throw repoUpdateError('skipped', `origin remote does not match configured Toolkit repo remote: ${expectedRemote}`, {
      error: REPO_ERRORS.REMOTE_MISMATCH
    });
  }
  const dirty = requireGit(repoPath, ['status', '--porcelain'], 'check working tree');
  if (dirty) {
    throw repoUpdateError('skipped', 'configured repo working tree is dirty; refusing auto-update', {
      error: REPO_ERRORS.DIRTY
    });
  }
  // Where the folder was before this start moved it: a stopped update tells the move from there, the switch included.
  const started = { fromCommit: requireGit(repoPath, ['rev-parse', 'HEAD'], 'read current commit') };
  let { fromCommit } = started;
  if (currentBranch !== branch) {
    const switchResult = throwIfReadersBusy(whileTreeMoves(controlRootOf(args), () => gitCommand(repoPath, ['switch', '--no-overwrite-ignore', branch], { timeout: 120000 })), started);
    // A switch can be done and its answer lost, or a hook of the folder can fail after it: then the folder itself tells.
    if (switchResult.ok || gitCommand(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim() === branch) Object.assign(started, { branchSwitchedFrom: currentBranch, switchedFromCommit: started.fromCommit });
    if (!gitStepAnswered(switchResult, ['switch'], 120000, started).ok) {
      throw repoUpdateError('skipped', `git switch ${branch} failed: ${commandOutput(switchResult)}`, {
        ...started,
        error: REPO_ERRORS.SWITCH_FAILED,
        reason: saidReason(switchResult)
      });
    }
    fromCommit = requireGit(repoPath, ['rev-parse', 'HEAD'], 'read current commit', started);
  }
  // FETCH_HEAD is overwritten by any other fetch in this worktree.
  const fetchRef = `refs/toolkit/fetch/${process.pid}-${crypto.randomBytes(12).toString('hex')}`;
  try {
    const fetchResult = gitStepAnswered(fetchWithCredentialFallback(repoPath, branch, fetchRef), ['fetch'], FETCH_TIMEOUT_MS, started);
    if (!fetchResult.ok) {
      const fetchError = commandOutput(fetchResult) || 'fetch failed';
      const hint = signInFailed(fetchError)
        ? `Credential hint: fetch failed in this environment. Run this command from the same shell/profile that already works for git fetch, or run \`gh auth login\` in this context, then rerun setup/refresh.`
        : '';
      throw repoUpdateError('skipped', `git fetch origin ${branch} failed: ${fetchError}${hint && `\n${hint}`}`, {
        ...started,
        error: REPO_ERRORS.FETCH_FAILED,
        reason: saidReason(fetchResult),
        hint
      });
    }
    const fetchedCommit = requireGit(repoPath, ['rev-parse', `${fetchRef}^{commit}`], 'read fetched commit', started);
    const fetched = { ...started, toCommit: fetchedCommit };
    const ancestor = updateGit(repoPath, ['merge-base', '--is-ancestor', fromCommit, fetchedCommit], { details: fetched });
    // Only exit code 1 says that the folder cannot move on; any other failure is told in Git's own words.
    if (!ancestor.ok && ancestor.status !== 1) {
      const error = `git merge-base failed: ${commandOutput(ancestor)}`;
      throw repoUpdateError('skipped', error, { ...fetched, error });
    }
    if (!ancestor.ok) throw repoUpdateError('skipped', 'fetched update is not a fast-forward from the current repo commit', { ...fetched, error: REPO_ERRORS.NOT_FAST_FORWARD });
    if (fromCommit !== fetchedCommit) {
      const merge = throwIfReadersBusy(whileTreeMoves(controlRootOf(args), () => updateGit(repoPath, ['merge', '--ff-only', '--no-overwrite-ignore', fetchedCommit], { timeout: 120000, details: fetched })), fetched);
      if (!merge.ok) {
        throw repoUpdateError('skipped', `git merge --ff-only ${fetchedCommit} failed: ${commandOutput(merge)}`, {
          ...fetched,
          error: REPO_ERRORS.MERGE_FAILED,
          reason: saidReason(merge)
        });
      }
    }
  } finally {
    const cleanup = gitCommand(repoPath, ['update-ref', '-d', fetchRef]);
    if (!cleanup.ok) console.warn(`Toolkit warning: could not remove owned fetch ref ${fetchRef}; it may remain.`);
  }
  const toCommit = requireGit(repoPath, ['rev-parse', 'HEAD'], 'read updated commit', started);
  const changedFiles = changedFilesBetween(repoPath, fromCommit, toCommit);
  let validation = null;
  try {
    validation = runRepoValidation(repoPath);
  } catch (error) {
    throw repoUpdateError(error.repoUpdateStatus || 'validation-failed', error.message, {
      fromCommit,
      toCommit,
      changedFiles,
      ...switchOf(started),
      error: error.repoUpdateDetails?.error || error.message,
      kind: error.repoUpdateDetails?.kind || '',
      validationStatus: error.repoUpdateDetails?.validationStatus || 'failed',
      validationCommand: error.repoUpdateDetails?.validationCommand || ''
    });
  }
  return {
    repoPath,
    fromCommit,
    toCommit,
    changedFiles,
    ...switchOf(started),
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
  state.last_repo_update_error = hideSecrets(state.last_repo_update_error || '');
  state.last_update_report_path = state.last_update_report_path || '';
  state.last_update_report_signature = state.last_update_report_signature || '';
  state.open_action_report = new OpenProblems(state.open_action_report).value();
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
  const result = gitCommand(sourceRoot, ['rev-parse', '--is-inside-work-tree'], { timeout: 5000, readOnly: true });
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
  // Refreshing the checks needs git, so in a repository git cannot read the damaged file comes first.
  const checksStep = result.governanceError === 'repository-unreadable'
    ? 'git cannot read this repository here, so restore its damaged file first (`git status` names it); then refresh them with repository-agent-rules.'
    : 'next step: refresh them with repository-agent-rules before this task ends.';
  return note(`this repository's Toolkit checks (${named(['repo-check'])}) ${missingCheck ? 'are missing or differ from' : 'differ from'} the running Toolkit ${result.runningVersion}; ${checksStep}`);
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
    try { if (this.#file) recordFile(this.#file).save({ schema_version: 2, shown: Object.fromEntries(kept) }); }
    catch { /* the count is best effort; the notice itself still shows */ }
    return entry;
  }
}

function maybePrintAgentRulesPreflight(args, state = null, hubPath = '') {
  const result = runAgentRulesPreflight(args, { state });
  const message = formatAgentRulesPreflight(result);
  if (message) {
    const seen = new AgentRulesNoticeLedger(hubPath).record(agentRulesNoticeKey(result, message));
    say.log(seen.count > 1 ? `${message} (Seen at ${seen.count} session starts since ${String(seen.since).slice(0, 10)}.)` : message);
  }
  return result;
}

// The start's line on the global rules. What holds them is said at every start until it is put right, beside any
// update problem, so it stays within GLOBAL_RULES_LINE_LIMIT bytes: the first reason, cut if it must be, and every
// other one that fits. The one start that also put back a Toolkit block the user had edited says that instead, with
// where the edited copy is: no later start knows it, and each says again what holds the rules. Only config.toml can
// hold them then, because a held AGENTS.md is never written.
const GLOBAL_RULES_LINE_LIMIT = 180;
const GLOBAL_RULES_REST = ' More in `setup toolkit`.';
function printGlobalRulesLine(result) {
  const lines = describeGlobalRules(result).map(hideSecrets), held = lines.filter((line) => line.includes(': held, '));
  const restored = result.files.some((file) => file.action === 'restored');
  const text = result.status !== 'held' || !held.length ? lines.join(' ')
    : restored ? `replaced your edit in the Toolkit block; copy in ${result.backup_display}. config.toml is held: see \`setup toolkit\`.`
      : heldText(held, GLOBAL_RULES_LINE_LIMIT - 'Toolkit global rules: '.length);
  console.log(`Toolkit global rules: ${text}`);
}
function heldText(held, limit) {
  const fits = (text) => Buffer.byteLength(text, 'utf8') <= limit;
  if (fits(held.join(' '))) return held.join(' ');
  if (fits(`${held[0]}${GLOBAL_RULES_REST}`)) return `${held[0]}${GLOBAL_RULES_REST}`;
  let words = held[0].split(' ');
  while (words.length > 1 && !fits(`${words.join(' ')}...${GLOBAL_RULES_REST}`)) words = words.slice(0, -1);
  return `${words.join(' ')}...${GLOBAL_RULES_REST}`;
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
    if (result.status === 'held' || restored || limitChanged) printGlobalRulesLine(result);
    return result;
  } catch (error) {
    console.log(`Toolkit global rules could not be refreshed (${sanitizeOutputMessage(error.message)}). Run \`setup toolkit\` in Codex.`);
    return null;
  }
}

// The Codex session-start global rules run as a check entry, in the shape the Claude Code install check
// uses: what the session line reports (a hold, a restored block or a change to Codex's instruction limit)
// gets its own report; anything else has nothing to say.
function codexGlobalRulesCheck(result) {
  const restored = result.files.some((file) => file.action === 'restored');
  const limitChanged = ['raised', 'restored-previous', 'deleted-file'].includes(result.doc_limit?.action);
  if (result.status !== 'held' && !restored && !limitChanged) return null;
  const summary = describeGlobalRules(result).join(' ');
  const entry = { id: 'global-rules', label: 'Global rules' };
  return result.status === 'held' ? { ...entry, status: 'action-required', summary: `held: ${summary}`, action: summary, kind: result.held_kind || '' }
    : { ...entry, status: 'passed', summary, updated: true, run: result.run_id || '' };
}

// The Codex session start's own checks: the global rules refresh plus, once the user keeps Toolkit's skills
// in Antigravity, their refresh from the managed checkout (Claude Code runs it in its install check). A
// rules refresh that threw or did not run (null), and a refresh another start holds, looked at nothing; one
// that could not read Codex's config.toml did not look at all it checks.
function codexSessionStartChecks(globalRules, hubPath) {
  const found = new InstallChecks();
  if (globalRules) found.add('global-rules', codexGlobalRulesCheck(globalRules), { unread: globalRules.unread === true });
  const checkout = normalizedState(readJsonIfExists(path.join(hubPath, 'state.json'))).repo_path;
  const refresh = new AntigravitySessionRefresh({ checkout, lock: refreshLock(() => ({ acquireLock, releaseLock })) }).run();
  addSessionRefreshChecks(found, refresh);
  return found.result();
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
  const validationStatus = { 'validation-failed': 'failed', 'validation-out-of-time': 'out of time' }[status]
    || (status && !state.last_repo_update_error ? 'passed' : 'not run');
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
    ...switchOf(updateResult),
    remote,
    externalAdvanceDetected,
    externalAdvanceFromCommit: externalAdvanceDetected ? previousObservedCommit : '',
    externalAdvanceToCommit: externalAdvanceDetected ? toCommit : ''
  };
}

function shouldConsiderUpdateReport(args) {
  return Boolean(
    !args.suppressUpdateReport &&
    (
      args.hook ||
      args.repoUpdateNow ||
      args.openUpdateReport ||
      isLegacyDelegatedRepoSync(args)
    )
  );
}

// A run needs action exactly when the cause table names a problem in it.
function classifyUpdateReport(context) {
  const repoStatus = context.repo?.status || '';
  const cacheStatus = context.nativePluginCache?.status || '';
  const actionable = problemsIn(context).length > 0;
  const successfulActivity = Boolean(context.repo?.branchSwitchedFrom)
    || repoStatus === 'updated'
    || Boolean(context.repo?.externalAdvanceDetected)
    || cacheStatus === 'refreshed'
    || (context.installCheck?.checks || []).some((entry) => entry.updated === true);
  return {
    meaningful: actionable || successfulActivity,
    actionable,
    successfulActivity,
    kind: actionable ? 'action-required' : (successfulActivity ? 'successful-activity' : 'no-op'),
  };
}

function shortCommit(value) {
  const text = String(value || '');
  if (!text || text === 'none') return 'none';
  return text.slice(0, 8);
}

function repoTldr(repo, previousCommit, commit, error) {
  if (repo.branchSwitchedFrom && repo.status === 'up-to-date') return `auto-switched to ${inlineCode(repo.branch || 'configured branch')}; already up to date`;
  if (repo.branchSwitchedFrom && repo.status === 'updated') return `auto-switched to ${inlineCode(repo.branch || 'configured branch')}; updated from ${shortCommit(previousCommit)} to ${shortCommit(commit)}`;
  if (repo.status === 'updated') return `updated from ${shortCommit(previousCommit)} to ${shortCommit(commit)}`;
  if (repo.externalAdvanceDetected) return 'already updated before this hook run';
  if (repo.status === 'git-out-of-time') return `stopped: ${error || 'a git step ran out of time'}`;
  if (repo.status === 'validation-out-of-time') return `updated to ${shortCommit(commit)}, but its checks ran out of time`;
  if (repo.status === 'validation-failed') return `updated to ${shortCommit(commit)}, but validation failed`;
  if (repo.status === 'sync-out-of-time') return 'updated, but the hub sync from the updated checkout ran out of time';
  if (repo.status === 'sync-delegation-failed') return 'updated, but the hub sync from the updated checkout failed';
  if (repo.status === 'skipped' && error === REPO_ERRORS.DIRTY) return 'skipped (configured Toolkit source checkout is dirty)';
  if (repo.status === 'skipped') return error ? `skipped (${error})` : 'skipped safely';
  if (repo.status === 'up-to-date') return 'already up to date';
  return 'not updated in this run';
}

// The app whose session start ran, by its sync source; a manual or repo run has none.
const APP_NAMES = Object.freeze({ 'codex-plugin': 'Codex', 'claude-plugin': 'Claude Code' });

function triggeredFromTldr(syncSource) {
  const app = APP_NAMES[syncSource];
  return app ? `${app} plugin hook (${inlineCode(syncSource)})` : `manual or repo run (${inlineCode(syncSource || 'repo')})`;
}

function runProblems(args, state, context, open, now) {
  return problemsIn(context, { app: args.syncSource, appName: APP_NAMES[args.syncSource], retries: state.codex_plugin_auto_refresh_enabled === true,
    open, now, folder: state.repo_path ? ` (${inlineCode(state.repo_path)})` : '', exists: fs.existsSync });
}

const PLUGIN_VERSION_LABELS = Object.freeze({ 'codex-plugin': 'Recorded Codex plugin version', 'claude-plugin': 'Recorded Claude plugin version' });

function pluginVersionRow(syncSource, state) {
  const label = PLUGIN_VERSION_LABELS[syncSource];
  return label ? [`- ${label}: ${inlineCode(state.bridge_versions_by_source[syncSource] || 'not recorded')}`] : [];
}

// The commits a report names. An update that stopped before its last steps may not have moved Toolkit's own
// folder at all, so that report says what the folder is on, read from the folder itself, and never calls the
// published commit the one it was updated to.
function reportCommits(repo, state) {
  const stopped = ['skipped', 'git-out-of-time'].includes(repo.status);
  const before = (stopped && repo.switchedFromCommit) || repo.fromCommit;
  const from = repo.externalAdvanceFromCommit || before || 'none';
  if (!stopped) {
    const commit = repo.externalAdvanceToCommit || repo.toCommit || currentToolkitCommit(state);
    return { commit, from, moved: true, known: true, lines: [`- Toolkit updated to commit: ${inlineCode(commit)}`, `- Previous commit${repo.branchSwitchedFrom ? ` of ${inlineCode(repo.branch)}` : ''}: ${inlineCode(from)}`] };
  }
  const commit = (state.repo_path && currentToolkitCommit(state)) || 'unknown';
  // With no first commit read the update stopped before the steps that move the folder.
  const moved = Boolean(before) && commit !== 'unknown' && commit !== before;
  const known = commit !== 'unknown' || !before;
  return { commit, from, moved, known, lines: [
    `- Toolkit's own folder is on commit: ${inlineCode(commit)}${moved ? `; this start moved it there from ${inlineCode(from)}, then stopped` : known ? '; this start did not move it to a newer one' : ', as it could not be read'}`,
    ...(repo.toCommit && repo.toCommit !== commit ? [`- Published commit, not applied: ${inlineCode(repo.toCommit)}`] : [])] };
}

function buildUpdateReport({ args, state, checksum, context, problems, reportPath }) {
  const repo = context.repo || {};
  const nativePluginCache = context.nativePluginCache || {};
  const installCheck = context.installCheck || null;
  const cleanup = context.cleanup || state.last_update_report_cleanup || {};
  const dirty = problems.find((problem) => problem.id === 'dirty');
  const hints = [...new Set(problems.map((problem) => problem.hint))];
  const { commit, from: previousCommit, moved, known, lines: commitLines } = reportCommits(repo, state);
  const validationStatus = repo.validationStatus || repo.validation?.status || 'not run';
  const lines = [
    '# AI Agent Toolkit Update',
    '',
    ...reportTop({ problems, success: successText(context, { appName: APP_NAMES[args.syncSource] }), reportPath }),
    '',
    '## Details for your AI agent',
    '',
    `- Triggered from: ${triggeredFromTldr(args.syncSource)}.`,
    `- Repo: ${repoTldr(repo, previousCommit, commit, repo.error || '')}.`,
    ...(hints.length ? hints : ['none']).map((hint) => `- Action needed: ${hint}.`),
    `- Time (SGT): ${inlineCode(reportTimestampSgt(context.timestamp || timestamp()))}`,
    `- Running bridge source: ${inlineCode(args.syncSource)}`,
    `- Running bridge version: ${inlineCode(BRIDGE_VERSION)}`,
    `- Recorded repo version: ${inlineCode(state.bridge_versions_by_source.repo || 'not recorded')}`,
    // Only the triggering app's plugin version; a report from one app never describes the other.
    ...pluginVersionRow(args.syncSource, state),
    `- Hub reporting version: ${inlineCode(state.hub_version || 'not recorded')}`,
    `- Downgrade enforcement scope: ${inlineCode(`${args.syncSource} only`)}`,
    ...commitLines,
    `- Report/log retention days: ${inlineCode(cleanup.retention_days || state.update_report_retention_days || DEFAULT_UPDATE_REPORT_RETENTION_DAYS)}`,
    '',
    'Changed files:'
  ];

  if ((repo.changedFiles || []).length) {
    for (const file of repo.changedFiles) lines.push(`- ${inlineCode(slash(file))}`);
  } else if (['skipped', 'git-out-of-time'].includes(repo.status) && moved) {
    lines.push('- Not listed: the update stopped right after it moved the folder.');
  } else if (!known) {
    lines.push('- Not known: the commit the folder is on could not be read.');
  } else if (repo.status === 'updated') {
    lines.push('- None are listed: git named none, or what it said was lost.');
  } else if (repo.externalAdvanceDetected) {
    lines.push('- Local repo was already advanced before this hook run.');
  } else if (repo.branchSwitchedFrom) {
    lines.push('- None by the update: only the clean branch auto-switch was done.');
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
    lines.push(`- Bridge action: auto-switched clean Toolkit repo from ${repo.branchSwitchedFrom === 'HEAD' ? 'no branch' : inlineCode(repo.branchSwitchedFrom)} (commit ${inlineCode(repo.switchedFromCommit)}) to ${inlineCode(repo.branch || 'configured branch')}.`);
  }
  if (repo.status === 'updated') {
    lines.push('- Bridge action: fast-forwarded the configured local repo during this hook run.');
  } else if (repo.externalAdvanceDetected) {
    lines.push('- Bridge action: Local repo was already advanced before this hook run.');
    lines.push('- Inference: Likely from a manual pull or another local Git update.');
  } else if (repo.status === 'up-to-date') {
    lines.push(`- Bridge action: local repo ${repo.branchSwitchedFrom ? 'was then on the newest commit' : 'stayed on the same commit during this hook run'}.`);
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
  } else if (nativePluginCache.status === 'refresh-out-of-time') {
    lines.push('- The plugin copy in this app was not refreshed: a check before it, or the setup helper, ran out of time. The next start runs them again.');
  } else if (nativePluginCache.status === 'stale') {
    if (state.codex_plugin_auto_refresh_enabled) {
      lines.push('- Codex native plugin cache is stale even though auto-refresh is enabled. The hook will retry automatic refresh on the next run; use `setup toolkit` only if this persists.');
    } else {
      lines.push('- Codex native plugin cache is stale. Enable Codex plugin auto-refresh during setup or run `setup toolkit` to refresh Codex plugin skills, hooks, and metadata.');
    }
  }
  lines.push('- Skipped live n8n systems; not touched.');

  if (installCheck?.checks?.length || installCheck?.actions?.length) {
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
  if (repo.error) {
    lines.push(`- warning/error: ${inlineCode(repo.error)}`);
    // The failure in its own words: the session start prints only the problem line, so they are nowhere else.
    const words = (text) => inlineCode(text.split(/\s+/).join(' ').slice(0, 500));
    if (repo.reason) lines.push(`- Git said: ${words(repo.reason)}`);
    else if (repo.message && repo.message !== repo.error) lines.push(`- in full: ${words(repo.message)}`);
    if (repo.hint) lines.push(`- ${repo.hint}`);
    if (dirty) lines.push(`- Suggested fix: ${dirty.hint}.`);
  }
  return `${lines.join('\n')}\n`;
}

function writeUpdateReportFile(markdown, reportPath) {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, markdown, 'utf8');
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
      ...switchOf(repo),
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

// The reports a person may still need: cleanup never deletes these, whatever their age.
function openReportPaths(state) { return new OpenProblems(state.open_action_report).paths(); }

// Writes the run's report when there is something new to say, saves the record, then opens the report, once per
// problem. A report whose problem is not on record would open again at every start, so a failed save opens
// nothing: `failure` holds it, for finishReport. `save(state)` stores the changed state. `unsaved` is what
// stopped the run's first save (trySave): it still counts when nothing after it is saved.
function maybeWriteUpdateReport({ save = () => {}, unsaved = null, openReport = openUpdateReport, ...run }) {
  const { opens, ...report } = prepareUpdateReport(run);
  if (!report.reportPath && !report.stateChanged) return report.failure || !unsaved ? report : { ...report, failure: unsaved };
  try { save(report.state); }
  catch (error) { return { ...report, failure: report.failure || error }; }
  if (opens) openReport(report.reportPath);
  return report;
}

// A run's first save, before its report. A failure is handed back, so the run names its problem before it stops.
function trySave(save) {
  try { save(); return null; }
  catch (error) { return error; }
}

// The report file and the changed record of one run. The path is picked first, because the report names its own
// file in the line to paste.
function prepareUpdateReport({ args, hubPath, state, checksum, context: found, nextReportPath = nextUpdateReportPath, writeReport = writeUpdateReportFile }) {
  if (!shouldConsiderUpdateReport(args)) return { state, reportPath: '' };
  // What the report shows, signs and records: Git's words and the source address without a password or token.
  const context = hideInData(found);
  const reportContext = {
    cleanup: hideInData(state.last_update_report_cleanup || {}),
    ...context,
    timestamp: context.timestamp || timestamp()
  };
  const classification = classifyUpdateReport(context);
  const open = openProblems(state, args);
  const met = runProblems(args, state, reportContext, open, reportContext.timestamp);
  const changed = open.settle(met, lookedAt(context, args.syncSource)) ? { stateChanged: true } : {};
  state.open_action_report = open.value();
  // With reports turned off a start still closes what it solved, so nothing stays open for good.
  if (!classification.meaningful || state.update_report_enabled === false) return { state, reportPath: '', ...changed };

  const problems = open.ranked(met, reportContext.timestamp);
  const unwritten = args.openUpdateReport ? problems : open.unwritten(problems, fs.existsSync);
  const opens = args.openUpdateReport || open.opensFor(problems);
  const signature = updateReportSignature({ args, checksum, context: reportContext });
  // What a run refreshed is reported once, also while an older problem is still open.
  const refreshed = classification.successfulActivity && state.last_update_report_signature !== signature;
  const write = args.openUpdateReport || unwritten.length > 0 || refreshed;
  let reportPath = '', failure = null;
  if (write) {
    const newPath = nextReportPath();
    try {
      writeReport(buildUpdateReport({ args, state, checksum, context: reportContext, problems, reportPath: newPath }), newPath);
      reportPath = newPath;
      state.last_update_report_path = reportPath;
      state.last_update_report_signature = signature;
    } catch (error) { failure = error; }
  }
  const result = { state, reportPath, opens: opens && Boolean(reportPath), ...(failure ? { failure } : {}) };
  if (!classification.actionable) return { ...result, ...changed };
  // Every session start that meets a problem hears about it, also when its report is already written.
  open.meet(problems, { now: reportContext.timestamp, written: unwritten, path: reportPath });
  state.open_action_report = open.value();
  return { ...result, actionRequired: open.notice(problems, { written: reportPath, exists: fs.existsSync, now: reportContext.timestamp }), stateChanged: true };
}

// The run's one line, then its failure to write the report or save the record: the line already named the problem
// itself, so the failure never hides it.
function finishReport(args, report) {
  printUpdateReportLine(args, report);
  if (report.failure) throw report.failure;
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
  // Node ends a command's error with its code (`spawnSync <program> ETIMEDOUT`), which is no part of the path.
  const code = / ([A-Z][A-Z0-9_]+)\.?$/.exec(message.slice(Math.max(start, end - 32), end));
  if (code && Object.hasOwn(os.constants.errno, code[1])) end -= code[0].length;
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
  const input = hideSecrets(message || '');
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

// One line per hook run: a run that needs action names the cause, how many session starts in a row
// have met it and that the owner hears first; a check that only ran out of time says so and asks for
// nobody; otherwise "sync complete" when a report was written.
// Never a full path: the report is named by its file name.
// At its longest it takes UPDATE_LINE_LIMIT bytes: its fixed words and the cause's own limit.
const UPDATE_LINE_LIMIT = 200 + CAUSE_LIMIT;
function printUpdateReportLine(args, report) {
  const value = typeof report === 'string' ? { reportPath: report } : (report || {});
  const open = value.actionRequired;
  if (open) {
    const since = open.since ? ` since ${String(open.since).slice(0, 10)}` : '';
    const count = open.sessions > 1 ? `${open.sessions} session starts in a row${since}` : 'this session start';
    const [need, tell] = open.waits ? ['no action needed yet', ''] : ['action needed', ' Tell the owner before other work.'];
    const where = open.path ? `Update report: ${path.basename(open.path)} in the Toolkit update-report folder.` : 'Its update report could not be written.';
    say.log(`Toolkit: ${need} (${count}): ${open.cause}. ${where}${tell}`);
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

// The update lock (toolkit-update-lock.cjs), carrying this bridge's version.
function acquireLock(hubRoot, args, testHooks = {}) {
  return updateLock.acquireLock(hubRoot, { ...args, version: BRIDGE_VERSION }, testHooks);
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
  const backup = new HubFolder(targetDir).setAsidePath();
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
    say.json(output);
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
    say.json(output);
    return { status: 0, audit: reconciliation.audit, reconciliation };
  } finally {
    releaseLock(reconciliationLock);
  }
}

function buildAudit({ args, hubPath, state, checksum }) {
  const dryRun = !args.write;
  return hideInData({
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
  });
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
    return `a newer Toolkit copy, such as a test candidate, ran a session here and recorded its version. If the installed version ${BRIDGE_VERSION} is the one you want, clear that record once with: node ${quotedPath(script)} --sync-enabled --write --sync-source claude-plugin --force-downgrade. Otherwise run \`setup toolkit\` to install the newer version`;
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
  if (result.ok && result.wordsMissing) lines.push(`Toolkit: session-start maintenance from this PC's Toolkit folder ran, but its lines here may not be all. ${result.wordsMissing}`);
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
  if (args.hook && args.syncSource === 'codex-plugin') return codexSessionStartChecks(codexGlobalRules, hubPath);
  if (!args.hook || args.syncSource !== 'claude-plugin') return null;
  const root = runtimeClaudePluginRoot();
  const result = runCommand(process.execPath, [path.join(root, 'repo', 'scripts', 'toolkit-install-health.cjs'), '--session-start', '--hub', hubPath], {
    cwd: root,
    timeout: INSTALL_CHECK_TIMEOUT_MS
  });
  if (result.ok) {
    let check = null;
    try { check = JSON.parse(result.stdout.trim().split(/\r?\n/).pop()); }
    catch { /* reported below */ }
    if (check) return check;
  }
  if (result.outOfTime) {
    return { status: 'action-required', outOfTime: true, checks: [], actions: [`The Toolkit install check ran out of time after ${INSTALL_CHECK_TIMEOUT_MS / 1000} seconds (ETIMEDOUT). The next session start runs it again.`] };
  }
  if (result.wordsMissing) {
    return { status: 'action-required', checks: [], actions: [`The Toolkit install check gave no answer that can be read. ${result.wordsMissing} Make room on that disk; the next session start runs it again.`] };
  }
  const reason = sanitizeOutputMessage(commandOutput(result)) || 'no result';
  return { status: 'action-required', checks: [], actions: [`The Toolkit install check could not run (${reason}). Run \`setup toolkit\`.`] };
}

function refreshCodexNativePluginCacheFromRepo({ args, state, repoPath, validateRepo = false }) {
  const before = codexNativePluginCacheStatus(args, state);
  if (before.status !== 'stale') return before;
  if (!state.codex_plugin_auto_refresh_enabled) return before;
  const resolvedRepoPath = path.resolve(repoPath || state.repo_path || '');
  const setupScript = path.join(resolvedRepoPath, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs');
  if (validateRepo) {
    try {
      runRepoValidation(resolvedRepoPath);
    } catch (error) {
      if (error.repoUpdateStatus === 'validation-out-of-time') return refreshOutOfTime(before, error.message, setupScript);
      return {
        ...before,
        status: 'refresh-failed',
        kind: 'files-not-trusted',
        errors: [`Codex plugin cache auto-refresh skipped because trusted repo validation failed: ${error.message}`]
      };
    }
  }
  if (!fs.existsSync(setupScript)) {
    return {
      ...before,
      status: 'refresh-failed',
      kind: 'helper-missing',
      errors: [`Codex plugin setup helper not found in trusted repo: ${setupScript}`]
    };
  }

  const runHelper = (mode, options) => runCommand(process.execPath, [setupScript, mode, '--json', '--repo-root', resolvedRepoPath],
    { cwd: resolvedRepoPath, timeout: PLUGIN_SETUP_HELPER_TIMEOUT_MS, ...options });
  const result = runHelper('--write');
  // Stopped at its limit, as on a busy computer: the next start runs the helper again, if the plugin is still there.
  if (result.outOfTime) {
    return refreshOutOfTime(before, `The plugin setup helper ran out of time after ${PLUGIN_SETUP_HELPER_TIMEOUT_MS / 1000} seconds (ETIMEDOUT)`, setupScript);
  }
  if (!result.ok) {
    return {
      ...before,
      status: 'refresh-failed',
      kind: 'helper-failed',
      errors: [`Codex plugin cache auto-refresh failed: ${saidReason(result)}`]
    };
  }

  // Check the cache the helper just installed. After a version bump the folder this hook
  // runs from is replaced, so re-checking it would report a failure that did not happen.
  // A helper that finished and whose summary is missing is not run again: a look at what is installed tells the same.
  const look = () => { const seen = runHelper('--verify', { readOnly: true }); return seen.ok ? parseSetupHelperSummary(seen.stdout) : null; };
  const installed = parseSetupHelperSummary(result.stdout) || (result.wordsMissing ? look() : null);
  if (!installed || installed.ok !== true || !installed.cache_root) {
    return {
      ...before,
      status: 'refresh-failed',
      kind: 'helper-said-nothing',
      errors: [withMissing('Codex plugin setup helper finished without reporting the installed cache folder', result)]
    };
  }
  const installedRoot = path.resolve(installed.cache_root);
  const afterErrors = verifyInstalledCacheFreshness(installedRoot, resolvedRepoPath);
  if (afterErrors.length) {
    return {
      ...before,
      plugin_root: installedRoot,
      status: 'refresh-failed',
      kind: 'copy-still-old',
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
    timeout: DELEGATED_SYNC_TIMEOUT_MS
  });
  if (result.stdout.trim() && !args.hook) say.log(result.stdout.trim());
  if (result.stderr.trim()) say.error(result.stderr.trim());
  if (result.outOfTime) {
    throw repoUpdateError('sync-out-of-time', `delegated repo sync ran out of time after ${DELEGATED_SYNC_TIMEOUT_MS / 1000} seconds (ETIMEDOUT)`);
  }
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

  // A hook run reports the failure and keeps the host session usable; a direct run fails. The problem line
  // already told what stopped, and its report holds the error itself, so the error gets a line of its own only
  // when no problem line was printed.
  #hookSafe(error, snapshot, state, report) {
    if (!this.#args.hook) throw error;
    if (!report.actionRequired) hookSafeWarning(this.#args, error.message);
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

  // An error without details of its own came after the update finished (the record could not be saved), so the
  // report tells what that update did.
  #recordUpdateFailure(error, state) {
    const args = this.#args, done = this.#updateResult;
    const details = error.repoUpdateDetails || (done ? { fromCommit: done.fromCommit, toCommit: done.toCommit, changedFiles: done.changedFiles,
      ...switchOf(done), validationStatus: done.validation?.status } : {});
    let statusState = applyRepoUpdateStatus(state, error.repoUpdateStatus || 'skipped', {
      fromCommit: details.fromCommit || '', toCommit: details.toCommit || '', error: details.error || error.message });
    let snapshot = this.#snapshotFor(statusState);
    statusState = snapshot.state;
    const unsaved = trySave(() => this.#write(snapshot));
    const report = maybeWriteUpdateReport({ args, unsaved, hubPath: this.#hubPath, state: statusState, checksum: snapshot.checksum,
      context: {
        repo: {
          status: error.repoUpdateStatus || 'skipped',
          repoPath: state.repo_path ? path.resolve(state.repo_path) : '',
          fromCommit: details.fromCommit || '',
          toCommit: details.toCommit || '',
          changedFiles: details.changedFiles || [],
          validationStatus: details.validationStatus || (error.repoUpdateStatus === 'validation-failed' ? 'failed' : 'not run'),
          branch: state.repo_branch,
          ...switchOf(details),
          error: details.error || error.message,
          message: error.message,
          kind: details.kind || '',
          reason: details.reason || '',
          hint: details.hint || ''
        },
        nativePluginCache: nativePluginCacheStatus(args, statusState)
      }, save: (changed) => this.#write({ ...snapshot, state: changed }) });
    statusState = report.state;
    snapshot = { ...snapshot, state: statusState };
    finishReport(args, report);
    return this.#hookSafe(error, snapshot, statusState, report);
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
      const status = error.repoUpdateStatus === 'sync-out-of-time' ? 'sync-out-of-time' : 'sync-delegation-failed';
      const relock = acquireLock(path.dirname(hubPath), args);
      let report = { state: this.#statusState, reportPath: '' };
      try {
        if (relock.acquired) {
          const latestState = this.#hubState(this.#statusState);
          assertSourceDowngradeAllowed(latestState, args);
          const failedState = applyRepoUpdateStatus(latestState, status, {
            fromCommit: updateResult.fromCommit, toCommit: updateResult.toCommit, error: error.message });
          const failedSnapshot = this.#snapshotFor(failedState);
          const unsaved = trySave(() => this.#write(failedSnapshot));
          report = maybeWriteUpdateReport({ args, unsaved, hubPath, state: failedSnapshot.state, checksum: failedSnapshot.checksum,
            context: {
              repo: {
                status,
                repoPath: updateResult.repoPath || this.#state.repo_path || '',
                fromCommit: updateResult.fromCommit,
                toCommit: updateResult.toCommit,
                changedFiles: updateResult.changedFiles || [],
                validationStatus: updateResult.validation?.status || 'passed',
                branch: this.#state.repo_branch,
                ...switchOf(updateResult),
                error: error.message
              },
              nativePluginCache: this.#nativePluginCache
            }, save: (changed) => this.#write({ ...failedSnapshot, state: changed }) });
          this.#snapshot = { ...failedSnapshot, state: report.state };
        }
      } finally {
        releaseLock(relock);
      }
      finishReport(args, report);
      return this.#hookSafe(error, this.#snapshot, report.state, report);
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
        const reportSnapshot = this.#snapshotFor(latestState);
        const reportState = reportSnapshot.state;
        const reportContext = {
          repo: repoReportContextFromUpdate(reportState, this.#updateResult, this.#previousObservedRepoCommit),
          nativePluginCache: this.#nativePluginCache,
          installCheck: this.#installCheck
        };
        report = maybeWriteUpdateReport({ args, hubPath, state: reportState, checksum: reportSnapshot.checksum, context: reportContext,
          save: (changed) => this.#write({ ...reportSnapshot, state: changed }) });
        if (testHooks.afterFinalReport) testHooks.afterFinalReport();
        this.#snapshot = { ...reportSnapshot, state: report.state };
      }
    } finally {
      releaseLock(reportLock);
    }
    finishReport(args, report);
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
  // (toolkit-memory-tidy-tombstones.cjs: local reads only, every record, never throws). It is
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
    const snapshot = deriveSnapshotGeneration({ args, hubPath, state, prepareForWrite: true });
    state = snapshot.state;

    // Source-version persistence is independent of optional report creation.
    const unsaved = trySave(() => writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks));
    const report = maybeWriteUpdateReport({
      args,
      unsaved,
      hubPath,
      state,
      checksum: snapshot.checksum,
      context: buildReportContext(state),
      save: (changed) => writeHubSnapshot({ hubPath, args, ...snapshot, state: changed }, testHooks)
    });
    return { ...report, snapshot: { ...snapshot, state: report.state }, persisted: true };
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
  #argv; #testHooks; #args = null; #hubPath = null; #codexGlobalRules = null; #installCheck; #checkoutCurrent = false; #withoutGit = false; #mended = '';
  constructor(argv, testHooks = {}) { this.#argv = argv; this.#testHooks = testHooks; }

  // The project-local Antigravity skill copy never touches hub state.
  #isolatedProjectCommand(args) {
    if (!args.copyAntigravitySkills) return null;
    assertIsolatedProjectCommandArgs(args, '--copy-antigravity-skills', '--antigravity-project-root');
    const result = copyPortableSkills({ projectRoot: args.antigravityProjectRoot,
      sourceSkillsRoot: path.resolve(__dirname, '..', '..', 'skills'), write: args.write });
    say.json(result);
    return { status: 0, result };
  }

  #reportContext(state) {
    const args = this.#args;
    return {
      repo: repoReportContextFromState(state, args),
      // Refreshing the app's copy validates the checkout first, which can need Git; comparing does not.
      nativePluginCache: this.#withoutGit ? nativePluginCacheStatus(args, state)
        : nativePluginCacheStatusForReport(args, state, { repoPath: state.repo_path, validateRepo: true }),
      installCheck: this.#installCheck !== undefined ? this.#installCheck : sessionStartInstallCheck(args, this.#hubPath, this.#codexGlobalRules)
    };
  }

  // A session start whose checkout already matches the remote skips the update and the hub write.
  // The install check still runs (it copies only what is stale), and a result that needs a person
  // goes through the usual report path, without the update.
  #unchangedStart(state) {
    const check = sessionStartInstallCheck(this.#args, this.#hubPath, this.#codexGlobalRules);
    // A check that refreshed something (helpers, global rules, Antigravity copies) still gets its report,
    // and one that no longer finds an open problem still closes it.
    const updated = (check?.checks || []).some((entry) => entry.updated === true);
    const solved = openProblems(state, this.#args).settle([], lookedAt({ installCheck: check }, this.#args.syncSource));
    if (!check || (check.status === 'passed' && !updated && !solved)) return { status: 0, audit: null };
    this.#installCheck = check;
    this.#checkoutCurrent = true;
    return null;
  }

  // Prunes old update reports on write; otherwise reports the last recorded cleanup.
  #cleanupReports(state) {
    const args = this.#args;
    const cleanupResult = args.write
      ? cleanupUpdateReports({ retentionDays: state.update_report_retention_days, keepPaths: openReportPaths(state) })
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
    if (report.reportPath || report.actionRequired || report.failure) finishReport(args, report);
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
      const snapshot = deriveSnapshotGeneration({ args, hubPath, state, prepareForWrite: true });
      state = snapshot.state;
      const { checksum } = snapshot;
      const unsaved = trySave(() => writeHubSnapshot({ hubPath, args, ...snapshot }, testHooks));
      const report = maybeWriteUpdateReport({ args, unsaved, hubPath, state, checksum, context: this.#reportContext(state),
        save: (changed) => writeHubSnapshot({ hubPath, args, ...snapshot, state: changed }, testHooks) });
      state = report.state;
      const finalAudit = buildAudit({ args, hubPath, state, checksum });
      if (args.audit && !report.failure) console.log(JSON.stringify(finalAudit, null, 2));
      else if (report.reportPath || report.actionRequired || report.failure) finishReport(args, report);
      else if (!args.hook) console.log('Toolkit local bridge sync complete.');
      return { status: 0, audit: finalAudit };
    } finally {
      releaseLock(lock);
    }
  }

  // A run that was cut off while it replaced the hub folder left none, or half a one: every reader then takes this
  // computer for one Toolkit was never set up on, and it gets no more updates. So before anything reads the hub, a run
  // that writes puts the last whole folder back. With none left it makes a new record for the managed checkout in
  // its standard place. Returns a result only when the run ends here.
  #mendHub(args) {
    if (!args.write || args.reconcileStaging) return null;
    const hub = new HubFolder(assertSafeWritePath(args.hub || defaultHubPath(), 'hub path'), { rename: renameSyncWithRetry });
    const stands = hub.stands();
    if (stands === HUB.WHOLE || (stands === HUB.MISSING && !hub.wasHere() && (args.repoPath || !hub.managedCheckout()))) return null;
    const copy = this.#sessionCopy(args);
    if (copy && !copy.account && !this.#isInstalledCopy(copy.root, hub.recordedCheckout())) return null;
    const lock = acquireLock(controlRootOf(args), args);
    if (!lock.acquired) {
      console.log(`Toolkit local bridge: ${sanitizeOutputMessage(lock.skipReason)}; skipping sync.`);
      return { status: 0, audit: null };
    }
    try {
      // Another run can have replaced or mended it before this one got the lock.
      if (hub.stands() !== HUB.WHOLE) this.#mended = this.#mendLocked(args, hub, copy?.account);
      return null;
    } finally {
      releaseLock(lock);
    }
  }

  // What was done, in one line for the reader.
  #mendLocked(args, hub, accountCopy) {
    const whole = hub.newestSetAside();
    if (whole) {
      hub.putBack(whole);
      return "Toolkit: Toolkit's update record was missing or damaged, as when a session start is cut off. The last whole copy was put back, and this run goes on from it.";
    }
    // Setup names the checkout itself and writes the new record.
    if (args.repoPath) { hub.setDamagedAside(); return ''; }
    const checkout = hub.managedCheckout();
    if (!checkout) throw new Error("Toolkit's update record is damaged, no whole copy of it is left, and no Toolkit folder is in its usual place, so nothing is updated. Say `setup toolkit`");
    // The checkout's own script makes the record, with its own version: the account copy can be a newer one.
    if (accountCopy) return '';
    hub.setDamagedAside();
    const state = applyRequestedState(null, { ...args, repoPath: checkout, enableAutoSync: true });
    writeHubSnapshot({ hubPath: path.resolve(args.hub || defaultHubPath()), args, ...deriveSnapshotGeneration({ args, state, prepareForWrite: true }) }, this.#testHooks);
    return `Toolkit: Toolkit's update record was missing or damaged, and no whole copy of it was left. A new one was made for the Toolkit folder ${slash(checkout)}, and this run goes on from it. Your Toolkit settings are back at their defaults: say \`setup toolkit\` to choose them again.`;
  }

  // The Toolkit copy a Claude Code session start runs, and whether it is the claude.ai account's. Null for any other run.
  #sessionCopy(args) {
    if (!args.hook || args.syncSource !== 'claude-plugin') return null;
    const root = runtimeClaudePluginRoot();
    return { root, get account() { return isClaudeAccountCopy(root); } };
  }

  // Whether that copy is the installed one, and that is `checkout` (or none is known).
  #isInstalledCopy(root, checkout) {
    return (!checkout || samePath(root, checkout)) && (this.#handedOff() || new ClaudePluginRegistry().isRunningCopy(root));
  }

  // A Claude Code session started from a Toolkit copy that is not the installed plugin (a
  // test candidate loaded with --plugin-dir, or an account-synced copy) does no session-start
  // maintenance with its own code and records nothing: the update state and the managed checkout
  // belong to the installed copy. Claude Code runs the installed copy from its marketplace folder,
  // which must also be the managed checkout recorded in the hub state. The Claude desktop app's
  // account copy hands the session start to that checkout's own script, so the checkout, global
  // rules and helpers stay current on a PC that only uses the app.
  #uninstalledClaudeCopy(args) {
    const copy = this.#sessionCopy(args);
    if (!copy) return false;
    const { root } = copy;
    const hubPath = args.hub || defaultHubPath();
    const hub = new HubFolder(hubPath);
    const managedCheckout = hub.stands() === HUB.WHOLE ? normalizedState(readJsonIfExists(path.join(hubPath, 'state.json'))).repo_path : hub.recordedCheckout();
    if (managedCheckout && this.#isInstalledCopy(root, managedCheckout)) return false;
    const newer = newerWorkspaceToolkit(root);
    // A cloud session always runs a synced copy and has no checkout to maintain; it hears about
    // its copy only when the copy is older than a Toolkit repository it works in.
    if (process.env.CLAUDE_CODE_REMOTE === 'true' && !newer) return true;
    const handOff = copy.account && managedCheckout
      ? handOffToCheckout(args, root, managedCheckout)
      : { lines: [`Toolkit: this session runs an uninstalled Toolkit copy (${slash(root)}); session-start maintenance is skipped and nothing is recorded.`] };
    const lines = [this.#mended, ...handOff.lines].filter(Boolean);
    if (newer) lines.push(`Toolkit: this copy is ${BRIDGE_VERSION}, older than the ${newer.version} in the Toolkit repository at ${slash(newer.root)}, so safety hooks added since then do not run in this session. Ask the owner to refresh the account's Toolkit plugin copy.`);
    const appCopy = claudeAppCopyStatus(root, managedCheckout);
    if (appCopy.context) lines.push(appCopy.context);
    // Only this app's own copy is reported here: a Claude session never reports Codex's Toolkit state.
    const steps = [handOff.owner, appCopy.reminder].filter(Boolean);
    if (!steps.length) {
      for (const line of lines) say.log(line);
      return true;
    }
    say.json(refreshReminder(lines, steps), 0);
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
    const ended = this.#mendHub(args);
    if (ended) return ended;
    if (this.#uninstalledClaudeCopy(args)) return { status: 0, audit: null };
    if (this.#mended) say.log(this.#mended);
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
    if (args.hook) {
      const found = (this.#testHooks.gitBash || new GitBash({ named: namedBash() })).find();
      if (!found.bash) console.log(MISSING_LINE);
      // Only the checkout update needs Git, and this one line stands in for its failure report. The rest
      // of the start still runs: it puts edited global rules right and checks the install.
      this.#withoutGit = !found.bash && !found.gitOnPath;
    }
    const updateDue = shouldRunRepoAutoUpdate(args, existingState) && !this.#withoutGit;
    if (updateDue && checkoutAlreadyCurrent(args, existingState)) {
      const unchanged = this.#unchangedStart(existingState);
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
    if (shouldRunRepoAutoUpdate(args, state) && !this.#checkoutCurrent && !this.#withoutGit) {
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
    const file = recordFile(hookSkipFile(argv));
    const previous = file.read().value;
    const count = Number.isSafeInteger(previous?.count) && previous.count > 0 ? previous.count + 1 : 1;
    const since = count > 1 && typeof previous.since === 'string' ? previous.since : now;
    file.save({ schema_version: 1, count, since });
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
    exitWhenWritten(result.status || 0);
  } catch (error) {
    const reconciliationRequested = process.argv.some((arg) => arg === '--reconcile-staging' || arg.startsWith('--reconcile-staging='));
    if (process.argv.includes('--hook') && !reconciliationRequested) {
      console.log(hookSkipLine(error.message, recordHookSkip(process.argv.slice(2))));
      exitWhenWritten(0);
    } else {
      console.error(`FAIL: ${sanitizeOutputMessage(error.message)}`);
      exitWhenWritten(1);
    }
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
  GLOBAL_RULES_LINE_LIMIT,
  UPDATE_LINE_LIMIT,
  printGlobalRulesLine,
  printUpdateReportLine,
  hookSkipLine,
  recordHookSkip,
  clearHookSkips,
  updateReportDir,
  openReportPaths,
  isUpdateReportPath,
  cleanupUpdateReports,
  sanitizeOutputMessage,
  openUpdateReport,
  replaceDirectoryAtomically,
  runAgentRulesPreflight,
  formatAgentRulesPreflight,
  maybeRefreshCodexGlobalRules,
  codexGlobalRulesCheck,
  pluginVersionRow
};
