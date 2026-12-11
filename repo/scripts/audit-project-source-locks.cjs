#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseGitHubRepo } = require('./source-watch-github.cjs');

function workspaceRootFromArgs(args = process.argv.slice(2)) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--workspace') return args[i + 1] || '';
    if (arg.startsWith('--workspace=')) return arg.slice('--workspace='.length);
  }
  return '';
}

const workspaceRoot = workspaceRootFromArgs();
const root = path.resolve(workspaceRoot || process.env.TOOLKIT_WORKSPACE_ROOT || process.cwd());
const allowedSourceLifecycles = new Set(['active', 'retired_after_migration']);
const allowedSourceRoles = new Set(['migration_provenance_only', 'third_party_attribution_source']);
const allowedSourceUpdatePolicies = new Set(['none', 'manual_review_required']);
const fullCommitShaPattern = /^[0-9a-f]{40}$/;
const knownRetiredInternalSourceRepos = new Set([
  'weijunswj/ai-cicd-installer',
  'weijunswj/codex-n8n-local-setup',
  'weijunswj/n8n-workflow-templates'
]);
// SOURCE-LOCK source_path values must describe upstream repo paths, not the
// Toolkit's local source-watch or published-surface layout.
const toolkitLocalSourcePathPrefixes = ['repo/'];
// A skills/ source_path would name Toolkit's own published surface as if it were upstream, so it
// is refused except for a retired same-repo migration, an exact upstream copy under
// repo/contracts/third-party/, or an outside upstream's own skills/ file that an active
// third-party lock lists as adapted or excluded (isOutsideUpstreamSkillsFile).
const sameRepoRootSurfaceSourcePathPrefixes = ['skills/'];
const toolkitSourceRepo = 'weijunswj/ai-agent-toolkit';
// A plain GitHub owner/name pair; anything else (a URL, a space, a .git suffix, a . or .. name,
// a non-ASCII letter) is not read as an outside upstream.
const githubRepoNamePattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/(?!\.\.?$)(?!.*\.git$)[A-Za-z0-9._-]+$/i;
// Exact third-party copies live with their skill (skills/) or, for skills setup copies into each app, under repo/contracts/third-party/.
const rootSurfacePathPrefixes = ['skills/', 'repo/contracts/third-party/'];

function slash(value) {
  return value.split(path.sep).join('/');
}

function resolveRel(relPath) {
  return path.join(root, relPath);
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(resolveRel(relPath), 'utf8').replace(/^\uFEFF/, ''));
}

function walk(dir, entries = []) {
  if (!fs.existsSync(dir)) return entries;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name === '.git' || item.name === '__pycache__') continue;
    const fullPath = path.join(dir, item.name);
    entries.push({ fullPath, relPath: slash(path.relative(root, fullPath)), dirent: item });
    if (item.isDirectory()) walk(fullPath, entries);
  }
  return entries;
}

function gitBlobSha(buffer) {
  const header = Buffer.from(`blob ${buffer.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buffer).digest('hex');
}

function hashFile(relPath) {
  return gitBlobSha(fs.readFileSync(resolveRel(relPath)));
}

function discoverLockFiles() {
  return walk(resolveRel('repo/source-watch/provenance'))
    .filter((entry) => entry.dirent.isFile() && entry.relPath.endsWith('/SOURCE-LOCK.json'))
    .map((entry) => entry.relPath)
    .sort();
}

function isRetiredMigrationLock(lock) {
  return lock &&
    lock.source_lifecycle === 'retired_after_migration' &&
    lock.source_role === 'migration_provenance_only' &&
    lock.source_update_policy === 'none' &&
    lock.public_attribution_required === false;
}

function isActiveThirdPartyAttributionLock(lock) {
  return lock &&
    lock.source_lifecycle === 'active' &&
    lock.source_role === 'third_party_attribution_source' &&
    lock.source_update_policy === 'manual_review_required' &&
    lock.public_attribution_required === true;
}

// The owner/name source watch asks GitHub for: read by its own parser (a github.com URL, an ssh
// address, a .git suffix and surrounding spaces all name the plain owner/name), as written. Null when
// source watch cannot read it as a repository.
function requestedSourceRepo(sourceRepo) {
  try {
    const { owner, repo } = parseGitHubRepo(sourceRepo);
    return `${owner}/${repo}`;
  } catch {
    return null;
  }
}

// The repository source watch would follow, lower-cased, because GitHub names ignore letter case.
function canonicalSourceRepo(sourceRepo) {
  return requestedSourceRepo(sourceRepo)?.toLowerCase() ?? null;
}

// canonicalSourceRepo when source watch asks for one plain GitHub owner/name; null for a name it
// cannot read, or reads as something GitHub has no repository for (`name.git` from `name.git.git`, a
// zero-width or look-alike character, a space inside the name). The name is tested as written,
// before lower-casing, since a look-alike such as the Kelvin sign lower-cases to a plain letter.
function plainSourceRepo(sourceRepo) {
  const requested = requestedSourceRepo(sourceRepo);
  return requested && githubRepoNamePattern.test(requested) ? requested.toLowerCase() : null;
}

function validateLifecycleMetadata(lock, relPath, errors) {
  for (const key of ['source_lifecycle', 'source_role', 'source_update_policy', 'public_attribution_required']) {
    if (!(key in lock)) errors.push(`${relPath} missing ${key}`);
  }

  if ('source_lifecycle' in lock && !allowedSourceLifecycles.has(lock.source_lifecycle)) {
    errors.push(`${relPath} unknown source_lifecycle "${lock.source_lifecycle}"`);
  }
  if ('source_role' in lock && !allowedSourceRoles.has(lock.source_role)) {
    errors.push(`${relPath} unknown source_role "${lock.source_role}"`);
  }
  if ('source_update_policy' in lock && !allowedSourceUpdatePolicies.has(lock.source_update_policy)) {
    errors.push(`${relPath} unknown source_update_policy "${lock.source_update_policy}"`);
  }
  if ('public_attribution_required' in lock && typeof lock.public_attribution_required !== 'boolean') {
    errors.push(`${relPath} public_attribution_required must be boolean`);
  }

  if (lock.source_lifecycle === 'active') {
    // Source watch follows an active lock, so its name must read as one repository GitHub has.
    if (!plainSourceRepo(lock.source_repo)) {
      errors.push(`${relPath} active source_repo must name one plain GitHub owner/name as source watch reads it: ${JSON.stringify(lock.source_repo)}`);
    }
    if (lock.source_role !== 'third_party_attribution_source') {
      errors.push(`${relPath} active source must use source_role third_party_attribution_source`);
    }
    if (lock.source_update_policy !== 'manual_review_required') {
      errors.push(`${relPath} active source must use source_update_policy manual_review_required`);
    }
    if (lock.public_attribution_required !== true) {
      errors.push(`${relPath} active source must set public_attribution_required true`);
    }
  }

  if (lock.source_lifecycle === 'retired_after_migration') {
    if (lock.source_role !== 'migration_provenance_only') {
      errors.push(`${relPath} retired migration source must use source_role migration_provenance_only`);
    }
    if (lock.source_update_policy !== 'none') {
      errors.push(`${relPath} retired migration source must use source_update_policy none`);
    }
    if (lock.public_attribution_required !== false) {
      errors.push(`${relPath} retired migration source must set public_attribution_required false`);
    }
  }

  if (lock.source_role === 'migration_provenance_only' && lock.source_lifecycle !== 'retired_after_migration') {
    errors.push(`${relPath} migration provenance source must use source_lifecycle retired_after_migration`);
  }

  if (lock.source_update_policy === 'none' && lock.source_lifecycle !== 'retired_after_migration') {
    errors.push(`${relPath} source_update_policy none is allowed only for retired_after_migration sources`);
  }

  if (lock.source_role === 'third_party_attribution_source') {
    if (lock.source_lifecycle !== 'active') {
      errors.push(`${relPath} third-party attribution source must use source_lifecycle active`);
    }
    for (const key of ['source_repo', 'source_ref', 'source_commit']) {
      if (key in lock && (typeof lock[key] !== 'string' || !lock[key].trim())) {
        errors.push(`${relPath} active third-party ${key} must be a non-empty string`);
      }
    }
    if ('source_commit' in lock && (typeof lock.source_commit !== 'string' || !fullCommitShaPattern.test(lock.source_commit))) {
      errors.push(`${relPath} active third-party source_commit must be a 40-character SHA`);
    }
    if (lock.source_update_policy !== 'manual_review_required') {
      errors.push(`${relPath} third-party attribution source must use source_update_policy manual_review_required`);
    }
    if (lock.public_attribution_required !== true) {
      errors.push(`${relPath} third-party attribution source must set public_attribution_required true`);
    }
  }

  // A retired repository stays retired in every spelling source watch reads as it.
  if (knownRetiredInternalSourceRepos.has(canonicalSourceRepo(lock.source_repo)) && !isRetiredMigrationLock(lock)) {
    errors.push(`${relPath} known retired internal source repo must stay retired_after_migration with migration_provenance_only and source_update_policy none: ${lock.source_repo}`);
  }
}

function isSameRepoRetiredRootSurfaceSource(lock, normalizedSourcePath) {
  return lock.source_repo === toolkitSourceRepo &&
    lock.source_lifecycle === 'retired_after_migration' &&
    sameRepoRootSurfaceSourcePathPrefixes.some((prefix) => normalizedSourcePath.startsWith(prefix));
}

// An outside upstream whose own skill sits in its skills/ folder: allowed only on an active,
// attributed, manually reviewed third-party lock, from a plain owner/name repository that is not
// Toolkit's own (GitHub names ignore letter case), for an adapted or excluded entry. The audit
// still makes an adapted entry carry notes, a blob pin and an existing local file under skills/,
// and an excluded entry carry notes and no local path.
function isOutsideUpstreamSkillsFile(lock, file, normalizedSourcePath) {
  return isActiveThirdPartyAttributionLock(lock) &&
    typeof lock.source_repo === 'string' &&
    githubRepoNamePattern.test(lock.source_repo) &&
    canonicalSourceRepo(lock.source_repo) !== toolkitSourceRepo &&
    normalizedSourcePath.startsWith('skills/') &&
    (file.mode === 'adapted' || file.mode === 'excluded');
}

function validateSourcePathProvenance(lock, file, relPath, label, errors, normalizedSourcePath) {
  if (!file.source_path) return;
  const normalized = normalizedSourcePath === undefined
    ? normalizeRepoRelativePath(file.source_path, 'source_path', relPath, label, errors)
    : normalizedSourcePath;
  if (!normalized) return;
  if (sameRepoRootSurfaceSourcePathPrefixes.some((prefix) => normalized === prefix.slice(0, -1) || normalized.startsWith(prefix))) {
    if (isSameRepoRetiredRootSurfaceSource(lock, normalized)) return;
    // An upstream repository's own skills/ folder, copied exactly under repo/contracts/third-party/:
    // only from a plain repository name source watch reads, in no spelling of Toolkit's own.
    const sourceRepo = plainSourceRepo(lock.source_repo);
    if (sourceRepo && sourceRepo !== toolkitSourceRepo && file.mode === 'exact'
      && String(file.root_surface_path || '').startsWith('repo/contracts/third-party/')) return;
    if (isOutsideUpstreamSkillsFile(lock, file, normalized)) return;
    errors.push(`${relPath} root-surface source_path is allowed only for retired same-repo migrations: ${label} uses ${file.source_path}`);
    return;
  }
  for (const prefix of toolkitLocalSourcePathPrefixes) {
    if (normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)) {
      errors.push(`${relPath} source_path must stay upstream-provenance, not toolkit-local: ${label} uses ${file.source_path}`);
      return;
    }
  }
}

function normalizeRepoRelativePath(value, fieldName, relPath, label, errors) {
  if (typeof value !== 'string' || !value) {
    errors.push(`${relPath} ${fieldName} must be a non-empty string: ${label}`);
    return null;
  }
  const raw = value;
  if (raw.includes('\\')) {
    errors.push(`${relPath} ${fieldName} must use canonical POSIX separators, not backslashes: ${label} uses ${value}`);
    return null;
  }
  if (/^[A-Za-z]:/.test(raw)) {
    errors.push(`${relPath} ${fieldName} must be repo-relative, not a Windows drive path: ${label} uses ${value}`);
    return null;
  }
  if (path.posix.isAbsolute(raw)) {
    errors.push(`${relPath} ${fieldName} must be repo-relative, not absolute: ${label} uses ${value}`);
    return null;
  }
  if (raw.split('/').includes('..')) {
    errors.push(`${relPath} ${fieldName} must not contain .. path segments: ${label} uses ${value}`);
    return null;
  }
  if (raw.split('/').includes('.')) {
    errors.push(`${relPath} ${fieldName} must not contain . path segments: ${label} uses ${value}`);
    return null;
  }
  if (raw.includes('//') || raw.endsWith('/')) {
    errors.push(`${relPath} ${fieldName} must use its canonical normalised representation: ${label} uses ${value}`);
    return null;
  }

  const normalized = path.posix.normalize(raw);
  if (!normalized || normalized === '.') {
    errors.push(`${relPath} ${fieldName} must not be empty: ${label}`);
    return null;
  }
  if (normalized !== raw) {
    errors.push(`${relPath} ${fieldName} must use its canonical normalised representation: ${label} uses ${value}`);
    return null;
  }
  return normalized;
}

function validateLocalPathTopology(file, relPath, label, errors, normalizedRootSurfacePath) {
  if (Object.prototype.hasOwnProperty.call(file, 'root_surface_path')) {
    const normalized = normalizedRootSurfacePath === undefined
      ? normalizeRepoRelativePath(file.root_surface_path, 'root_surface_path', relPath, label, errors)
      : normalizedRootSurfacePath;
    if (normalized && !rootSurfacePathPrefixes.some((prefix) => normalized.startsWith(prefix))) {
      errors.push(`${relPath} root_surface_path must point under skills/ or repo/contracts/third-party/: ${label} uses ${file.root_surface_path}`);
    }
  }
}

function activeSourceMappingIdentity(file, canonicalPaths = null) {
  const mode = file.mode || 'exact';
  if (!['exact', 'adapted'].includes(mode) || !file.source_path || !file.root_surface_path || !file.source_blob_sha) return null;
  let sourcePath = canonicalPaths?.sourcePath;
  let rootSurfacePath = canonicalPaths?.rootSurfacePath;
  if (!canonicalPaths) {
    const ignoredErrors = [];
    sourcePath = normalizeRepoRelativePath(file.source_path, 'source_path', '<identity>', '<identity>', ignoredErrors);
    rootSurfacePath = normalizeRepoRelativePath(file.root_surface_path, 'root_surface_path', '<identity>', '<identity>', ignoredErrors);
  }
  if (!sourcePath || !rootSurfacePath || sourcePath !== file.source_path || rootSurfacePath !== file.root_surface_path) return null;
  return JSON.stringify([
    mode,
    sourcePath,
    rootSurfacePath,
    String(file.source_blob_sha)
  ]);
}

// watch_path (optional) names the one upstream folder or file source watch follows for an active
// lock, so a notice comes only when it changes. Default-deny: plain ASCII name characters only,
// canonical repo-relative POSIX form, and it must cover every tracked source_path, or a change to
// a tracked file outside it would never raise a notice.
const watchPathSegmentPattern = /^[A-Za-z0-9._@+-]+$/;

function validateWatchPath(lock, relPath, errors) {
  if (!Object.prototype.hasOwnProperty.call(lock, 'watch_path')) return null;
  if (!isActiveThirdPartyAttributionLock(lock)) {
    errors.push(`${relPath} watch_path is allowed only on active third-party locks`);
    return null;
  }
  const before = errors.length;
  const normalized = normalizeRepoRelativePath(lock.watch_path, 'watch_path', relPath, 'watch_path', errors);
  if (!normalized) return null;
  if (!normalized.split('/').every((segment) => watchPathSegmentPattern.test(segment))) {
    errors.push(`${relPath} watch_path may use only letters, digits and . _ @ + - in each segment: ${JSON.stringify(lock.watch_path)}`);
    return null;
  }
  for (const file of Array.isArray(lock.files) ? lock.files : []) {
    const sourcePath = file && file.source_path;
    if (typeof sourcePath === 'string' && sourcePath !== normalized && !sourcePath.startsWith(`${normalized}/`)) {
      errors.push(`${relPath} watch_path ${normalized} does not cover source_path ${sourcePath}`);
    }
  }
  return errors.length === before ? normalized : null;
}

// watch_also (optional) names up to four upstream files outside watch_path that source watch also
// follows, meant for the upstream's root LICENSE and NOTICE files: a lock that watches one folder
// would otherwise miss a licence change at the root. Each entry follows the watch_path rules; the
// list is unique, no entry is inside or contains watch_path, and no entry is inside another.
const maxWatchAlso = 4;
const coversPath = (outer, inner) => inner === outer || inner.startsWith(`${outer}/`);

function validateWatchAlso(lock, relPath, watchPath, errors) {
  if (!Object.prototype.hasOwnProperty.call(lock, 'watch_also')) return [];
  if (!isActiveThirdPartyAttributionLock(lock)) {
    errors.push(`${relPath} watch_also is allowed only on active third-party locks`);
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(lock, 'watch_path')) {
    errors.push(`${relPath} watch_also needs watch_path`);
    return null;
  }
  const list = lock.watch_also;
  if (!Array.isArray(list) || list.length < 1 || list.length > maxWatchAlso) {
    errors.push(`${relPath} watch_also must be a list of 1 to ${maxWatchAlso} upstream paths: ${JSON.stringify(list)}`);
    return null;
  }
  const before = errors.length;
  const accepted = [];
  for (const entry of list) {
    const normalized = normalizeRepoRelativePath(entry, 'watch_also', relPath, 'watch_also', errors);
    if (!normalized) continue;
    if (!normalized.split('/').every((segment) => watchPathSegmentPattern.test(segment))) {
      errors.push(`${relPath} watch_also may use only letters, digits and . _ @ + - in each segment: ${JSON.stringify(entry)}`);
      continue;
    }
    if (accepted.includes(normalized)) {
      errors.push(`${relPath} watch_also lists ${normalized} twice`);
      continue;
    }
    if (watchPath && (coversPath(watchPath, normalized) || coversPath(normalized, watchPath))) {
      errors.push(`${relPath} watch_also entry ${normalized} is inside or contains watch_path ${watchPath}`);
      continue;
    }
    const overlap = accepted.find((other) => coversPath(other, normalized) || coversPath(normalized, other));
    if (overlap) {
      errors.push(`${relPath} watch_also entry ${normalized} overlaps ${overlap}`);
      continue;
    }
    accepted.push(normalized);
  }
  return errors.length === before ? accepted : null;
}

// The paths the source-watch notifier follows for a lock: { watchPath, watchAlso }, with null and
// [] when the keys are absent. Any invalid key is an error (fail closed, before any request).
function sourceLockWatchTargets(lock, relPath) {
  const errors = [];
  const watchPath = validateWatchPath(lock, relPath, errors);
  const watchAlso = validateWatchAlso(lock, relPath, watchPath, errors);
  if (errors.length) throw new Error(errors.join('\n'));
  return { watchPath, watchAlso };
}

function validateLock(lock, relPath, errors) {
  for (const key of ['source_repo', 'source_ref', 'source_commit', 'files']) {
    if (!(key in lock)) errors.push(`${relPath} missing ${key}`);
  }
  validateLifecycleMetadata(lock, relPath, errors);
  validateWatchAlso(lock, relPath, validateWatchPath(lock, relPath, errors), errors);
  if (!Array.isArray(lock.files)) {
    errors.push(`${relPath} files must be an array`);
    return;
  }

  const isActiveThirdParty = lock.source_lifecycle === 'active' && lock.source_role === 'third_party_attribution_source';
  for (const file of lock.files) {
    const mode = file.mode || 'exact';
    const localPath = file.root_surface_path;
    const label = localPath || file.source_path || '<unknown>';
    if (!file.source_path) errors.push(`${relPath} entry missing source_path: ${label}`);
    const normalizedSourcePath = file.source_path
      ? normalizeRepoRelativePath(file.source_path, 'source_path', relPath, label, errors)
      : null;
    const normalizedRootSurfacePath = Object.prototype.hasOwnProperty.call(file, 'root_surface_path')
      ? normalizeRepoRelativePath(file.root_surface_path, 'root_surface_path', relPath, label, errors)
      : null;
    validateSourcePathProvenance(lock, file, relPath, label, errors, normalizedSourcePath);
    validateLocalPathTopology(file, relPath, label, errors, normalizedRootSurfacePath);
    if (file.project_path) errors.push(`${relPath} entry must use root_surface_path for local Toolkit files: ${label}`);

    if (mode === 'exact') {
      if (!localPath) errors.push(`${relPath} exact entry missing root_surface_path: ${label}`);
      if (!file.source_blob_sha) errors.push(`${relPath} exact entry missing source_blob_sha: ${label}`);
      if (localPath && !fs.existsSync(resolveRel(localPath))) {
        errors.push(`${relPath} exact entry missing local file: ${localPath}`);
        continue;
      }
      if (localPath && file.source_blob_sha) {
        const actual = hashFile(localPath);
        if (actual !== file.source_blob_sha) {
          errors.push(`${relPath} exact-copy drift: ${localPath} expected ${file.source_blob_sha} got ${actual}`);
        }
      }
    } else if (mode === 'adapted') {
      if (!file.notes) errors.push(`${relPath} adapted entry needs notes: ${label}`);
      if (isActiveThirdParty && !file.source_blob_sha) errors.push(`${relPath} adapted entry missing source_blob_sha: ${label}`);
       if (!localPath) errors.push(`${relPath} adapted entry missing root_surface_path: ${label}`);
      if (localPath && !fs.existsSync(resolveRel(localPath))) {
        errors.push(`${relPath} adapted entry missing local file: ${localPath}`);
      }
    } else if (mode === 'excluded') {
      if (!file.notes) errors.push(`${relPath} excluded entry needs notes: ${label}`);
      if (file.project_path) errors.push(`${relPath} excluded entry must not set project_path: ${label}`);
      if (file.root_surface_path) errors.push(`${relPath} excluded entry must not set root_surface_path: ${label}`);
    } else {
      errors.push(`${relPath} unknown source lock mode "${mode}": ${label}`);
    }
  }
}

function auditSourceLocks() {
  const errors = [];
  const locks = discoverLockFiles();
  const activeMappings = new Map();
  if (!locks.length) errors.push('No active SOURCE-LOCK.json files found under repo/source-watch/provenance/');
  for (const relPath of locks) {
    try {
      const lock = readJson(relPath);
      validateLock(lock, relPath, errors);
      if (lock.source_lifecycle === 'active' && Array.isArray(lock.files)) {
        for (const file of lock.files) {
          const identity = activeSourceMappingIdentity(file);
          if (!identity) continue;
          const previous = activeMappings.get(identity);
          if (previous) {
            errors.push(`${relPath} duplicate active source/root/blob mapping with ${previous}: ${identity}`);
          } else {
            activeMappings.set(identity, relPath);
          }
        }
      }
    } catch (error) {
      errors.push(`${relPath} is not valid JSON: ${error.message}`);
    }
  }
  return { errors, locks };
}

if (require.main === module) {
  const { errors, locks } = auditSourceLocks();
  if (errors.length) {
    for (const error of errors) console.error(`FAIL: ${error}`);
    console.error(`\nSummary: ${errors.length} source lock error(s).`);
    process.exit(1);
  }
   console.log(`Active source-lock audit passed for ${locks.length} lock file(s).`);
}

module.exports = {
  auditSourceLocks,
  isActiveThirdPartyAttributionLock,
  isRetiredMigrationLock,
  plainSourceRepo,
  sourceLockWatchTargets
};
