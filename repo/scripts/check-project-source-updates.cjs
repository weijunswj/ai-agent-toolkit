#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  isActiveThirdPartyAttributionLock,
  isRetiredMigrationLock,
  sourceLockWatchTargets
} = require('./audit-project-source-locks.cjs');
const { latestCommitForPath, latestCommitForPathIfAny, latestCommitOnRef } = require('./source-watch-github.cjs');
const {
  advisoryFindings,
  defaultAdvisoryDocPath,
  renderAdvisorySection,
  sanitizeGeneratedMarkdown
} = require('./source-watch-advisory-targets.cjs');
const {
  defaultReviewStatePath,
  findMatchingReviewRecord,
  readReviewState,
  sourceLockIdentity
} = require('./source-watch-review-state.cjs');

const defaultReportPath = 'repo/source-watch/reviews/active-third-party-updates.md';

function slash(value) {
  return value.split(path.sep).join('/');
}

function parseArgs(argv) {
  const args = {
    workspace: process.cwd(),
    report: defaultReportPath,
    advisoryDoc: defaultAdvisoryDocPath,
    reviewState: defaultReviewStatePath
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--workspace') args.workspace = argv[++index] || args.workspace;
    else if (arg === '--report') args.report = argv[++index] || args.report;
    else if (arg === '--advisory-doc') args.advisoryDoc = argv[++index] || args.advisoryDoc;
    else if (arg === '--review-state') args.reviewState = argv[++index] || args.reviewState;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  args.workspace = path.resolve(args.workspace);
  return args;
}

function usage() {
  return [
    'Usage: node repo/scripts/check-project-source-updates.cjs [--workspace <dir>] [--report <path>] [--advisory-doc <path>] [--review-state <path>]',
    '',
    'Checks active third-party SOURCE-LOCK.json entries and actionable advisory targets against GitHub.',
    'When review is needed, writes a review-notification report only. It never copies upstream files, updates SOURCE-LOCK.json or advisory target documents, or changes toolkit components.'
  ].join('\n');
}

function walk(dir, entries = []) {
  if (!fs.existsSync(dir)) return entries;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.name === '.git' || item.name === '__pycache__' || item.name === 'node_modules') continue;
    const fullPath = path.join(dir, item.name);
    entries.push({ fullPath, dirent: item });
    if (item.isDirectory()) walk(fullPath, entries);
  }
  return entries;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function discoverSourceLocks(workspace) {
  const provenanceDir = path.join(workspace, 'repo', 'source-watch', 'provenance');
  return walk(provenanceDir)
    .filter((entry) => entry.dirent.isFile() && entry.fullPath.endsWith(`${path.sep}SOURCE-LOCK.json`))
    .map((entry) => ({
      relPath: slash(path.relative(workspace, entry.fullPath)),
      fullPath: entry.fullPath,
      lock: readJson(entry.fullPath)
    }))
    .sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function activeThirdPartyLocks(lockFiles) {
  return lockFiles.filter((lockFile) => {
    if (isActiveThirdPartyAttributionLock(lockFile.lock)) return true;
    if (isRetiredMigrationLock(lockFile.lock)) return false;
    throw new Error(`Unsupported SOURCE-LOCK lifecycle metadata: ${lockFile.relPath}`);
  });
}

// How upstream changed since `comparisonCommit` (the reviewed-through cursor, else the pin): null
// when unchanged, else { latest, changedPaths }. Without watch_path: the branch tip differs. With
// it: for watch_path and each watch_also path, the newest commit touching that path on the branch
// differs from the newest one touching it at the comparison commit, so branch commits outside
// those paths raise no notice. `latest` is a commit that already holds every changed path's newest
// commit, so a reviewed-through cursor set to it clears all of them on the next run. The branch tip
// is read once, first, and every path is read at that commit, so a push during the run can neither
// be named without its changes listed nor split the paths across two states of the branch.
async function upstreamChangeForLock(lock, { watchPath, watchAlso }, comparisonCommit, env) {
  const label = `${lock.source_repo}@${lock.source_ref}`;
  const same = (a, b) => a.toLowerCase() === String(b || '').toLowerCase();
  const tip = await latestCommitOnRef({ repo: lock.source_repo, ref: lock.source_ref, label }, env);
  if (!watchPath) return same(tip, comparisonCommit) ? null : { latest: tip, changedPaths: [] };
  const query = (watched, ref) => ({ repo: lock.source_repo, path: watched, label: `${label}:${watched}`, ref });
  const pathAt = (watched, ref) => latestCommitForPath(query(watched, ref), env);
  // Whether `commit` already shows `changed.path` at its newest commit. A path with no history
  // there (a side branch that forked before it existed) is not held.
  const holds = async (commit, changed) => same(changed.latest, await latestCommitForPathIfAny(query(changed.path, commit), env));
  const changedPaths = [];
  for (const watched of [watchPath, ...watchAlso]) {
    const latest = await pathAt(watched, tip);
    if (same(latest, comparisonCommit)) continue;
    const atComparison = await pathAt(watched, comparisonCommit);
    if (!same(latest, atComparison)) changedPaths.push({ path: watched, latest });
  }
  if (!changedPaths.length) return null;
  // The newest changed-path commit is the one at which every other changed path already shows its
  // newest commit: the same check the next run makes against the cursor. When none holds all of
  // them (changes on separate merged branches), the branch tip does.
  let newest = changedPaths[0];
  for (const next of changedPaths.slice(1)) {
    if (await holds(newest.latest, next)) continue;
    if (!(await holds(next.latest, newest))) return { latest: tip, changedPaths };
    newest = next;
  }
  return { latest: newest.latest, changedPaths };
}

function sourceLockPathFromLock(lockFile) {
  return lockFile.relPath.replace(/\/SOURCE-LOCK\.json$/, '');
}

function trackedFileLine(file) {
  const target = file.project_path || file.root_surface_path || '(excluded)';
  const blob = file.source_blob_sha ? ` @ ${file.source_blob_sha}` : '';
  const notes = file.notes ? ` - ${file.notes}` : '';
  return `- \`${file.mode || 'exact'}\` \`${file.source_path || '(missing source_path)'}\` -> \`${target}\`${blob}${notes}`;
}

function renderSourceUpdatesSection(updates) {
  if (updates.length === 0) {
    return [
      '## Active Third-Party Updates',
      '',
      'No active third-party source updates were detected.',
      ''
    ];
  }
  return [
    '## Active Third-Party Updates',
    '',
    ...updates.flatMap((update) => [
       `### ${update.source_lock_path}`,
      '',
      `- Source repo: \`${update.source_repo}\``,
      `- Source ref: \`${update.source_ref}\``,
      ...(update.watch_path
        ? [`- Watched path: \`${update.watch_path}\` (commits outside ${update.watch_also.length ? 'the watched paths' : 'it'} are not reported)`]
        : []),
      ...(update.watch_also.length ? [`- Also watched: ${update.watch_also.map((item) => `\`${item}\``).join(', ')}`] : []),
      ...(update.changed_paths.length
        ? [`- Changed paths: ${update.changed_paths.map((item) => `\`${item.path}\` (now \`${item.latest}\`)`).join(', ')}`]
        : []),
      `- Adopted commit: \`${update.adopted_commit}\``,
      `- Reviewed-through commit: \`${update.reviewed_through_commit || '(none; adopted commit used)'}\``,
      `- Latest observed commit: \`${update.latest_commit}\``,
      `- Why a new review is required: ${update.review_reason}`,
      ...(update.review_disposition ? [`- Prior disposition: \`${update.review_disposition}\``] : []),
      ...(update.review_tracker ? [`- Tracker at last review (history; find the current owner at triage): \`${update.review_tracker}\``] : []),
      `- Update policy: \`${update.update_policy}\``,
      `- Public attribution required: \`${update.public_attribution_required}\``,
      '',
      'Tracked files:',
      ...update.tracked_files.map(trackedFileLine),
      ''
    ])
  ];
}

function renderReviewReport({ updates, advisoryUpdates, advisoryDocPath }) {
  const notificationText = [
    'This PR is a review notification only.',
    'No source files or advisory tracking documents were updated.',
    'No review-state cursors were changed.',
    'No SOURCE-LOCK pins or advisory baselines were changed.',
    'No SOURCE-LOCK pins were changed.',
    'No toolkit rules, skills, hooks, repo-map guidance, or cleanup guidance were modified or deleted.',
    'No upstream code was executed.',
    'No auto-merge is allowed.',
    'A human must review upstream changes, attribution/licence impact, allowlist scope, advisory recommendations, and host-harness drift evidence, then ask an AI agent to inspect before any real edits happen.'
  ];
  const checklist = [
    '- [ ] Review upstream diff manually.',
    '- [ ] Confirm changed files are within allowlist.',
    '- [ ] Confirm attribution/licence notes still apply.',
    '- [ ] Confirm no upstream code was executed.',
    '- [ ] Decide whether a separate update PR should copy/adapt files.',
    '- [ ] For Host Harness Capability Drift Review, classify affected toolkit components using the linked template before proposing changes.',
    '- [ ] Confirm any shrink, move, host-native, or delete recommendation is implemented only in a separate evidence-backed PR.',
    '- [ ] If advisory action is taken, update the advisory document in a separate human-reviewed PR.',
    '- [ ] Run npm run validate:all before any real source update merge.'
  ];

  return sanitizeGeneratedMarkdown([
    '# Active Source Watch Review',
    '',
    'PR needed: yes',
    '',
    ...notificationText,
    '',
    `Advisory actions, when present, are read from \`${advisoryDocPath}\`.`,
    'No advisory tracking document was changed by this workflow.',
    'If advisory action is taken, update the advisory document in a separate human-reviewed PR.',
    'If meaningful host-harness drift is found, open a separate PR with evidence, rationale, exact proposed modifications, and validation.',
    '',
    '## Manual Review Checklist',
    '',
    ...checklist,
    '',
    ...renderSourceUpdatesSection(updates),
    ...renderAdvisorySection(advisoryUpdates, advisoryDocPath)
  ].join('\n'));
}

function resolveReportPath(workspace, reportPath) {
  return path.isAbsolute(reportPath) ? reportPath : path.resolve(workspace, reportPath);
}

function writeReport(workspace, reportPath, markdown) {
  const outPath = resolveReportPath(workspace, reportPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, markdown.endsWith('\n') ? markdown : `${markdown}\n`, 'utf8');
  return outPath;
}

function removeReportIfPresent(workspace, reportPath) {
  const outPath = resolveReportPath(workspace, reportPath);
  if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
}

class ProjectSourceUpdateCheck {
  #workspace; #report; #advisoryDoc; #reviewState; #env;
  #locks; #reviewStateDocument; #updates; #advisoryResult;
  constructor({
  workspace,
  report,
  advisoryDoc = defaultAdvisoryDocPath,
  reviewState = defaultReviewStatePath
}, env = process.env) {this.#workspace=workspace;this.#report=report;this.#advisoryDoc=advisoryDoc;this.#reviewState=reviewState;this.#env=env;}
  async run() {
    const workspace=this.#workspace,report=this.#report,advisoryDoc=this.#advisoryDoc,reviewState=this.#reviewState,env=this.#env;

  const locks = this.#locks = discoverSourceLocks(workspace);
  const activeLocks = activeThirdPartyLocks(locks);
  const reviewStateDocument = this.#reviewStateDocument = readReviewState(workspace, reviewState);

  // Every watch_path and watch_also is checked before the first request, so a bad lock fails closed.
  const watchTargets = new Map(activeLocks.map((lockFile) => [lockFile, sourceLockWatchTargets(lockFile.lock, lockFile.relPath)]));
  const updates = this.#updates = [];
  for (const lockFile of activeLocks) {
    const lock = lockFile.lock;
    const targets = watchTargets.get(lockFile);
    const reviewRecord = findMatchingReviewRecord(reviewStateDocument, sourceLockIdentity(lockFile));
    const comparisonCommit = reviewRecord ? reviewRecord.reviewed_through_sha : lock.source_commit;
    const change = await upstreamChangeForLock(lock, targets, comparisonCommit, env);
    if (!change) continue;
    const changedNames = change.changedPaths.map((item) => `\`${item.path}\``).join(', ');
    const changed = targets.watchPath
      ? `A commit on the source ref changed the watched path${change.changedPaths.length > 1 ? 's' : ''} ${changedNames} after`
      : 'The latest observed upstream commit differs from';
    updates.push({
       source_lock_path: sourceLockPathFromLock(lockFile),
      source_repo: lock.source_repo,
      source_ref: lock.source_ref,
      watch_path: targets.watchPath,
      watch_also: targets.watchAlso,
      changed_paths: change.changedPaths,
      adopted_commit: lock.source_commit,
      locked_commit: lock.source_commit,
      reviewed_through_commit: reviewRecord ? reviewRecord.reviewed_through_sha : null,
      latest_commit: change.latest,
      review_disposition: reviewRecord ? reviewRecord.disposition : null,
      review_tracker: reviewRecord ? reviewRecord.owning_tracker : null,
      review_reason: reviewRecord
        ? `${changed} the human-reviewed-through commit.`
        : `${changed} the adopted SOURCE-LOCK commit; no reviewed-through cursor exists.`,
      update_policy: lock.source_update_policy,
      public_attribution_required: lock.public_attribution_required,
      tracked_files: Array.isArray(lock.files) ? lock.files : []
    });
  }
  const advisoryResult = this.#advisoryResult = await advisoryFindings({
    workspace,
    advisoryDocPath: advisoryDoc,
    reviewStatePath: reviewState
  }, env);
  const advisoryUpdates = advisoryResult.findings;

  if (updates.length === 0 && advisoryUpdates.length === 0) {
    removeReportIfPresent(workspace, report);
    if (activeLocks.length === 0 && advisoryResult.target_count === 0) {
      return {
        report_written: false,
        updates: [],
        advisory_updates: [],
        summary: 'No active third-party source update candidates found.'
      };
    }
    return {
      report_written: false,
      updates,
      advisory_updates: advisoryUpdates,
      summary: advisoryResult.target_count > 0
        ? `Checked ${activeLocks.length} active third-party source lock(s) and ${advisoryResult.target_count} advisory target(s); no actionable updates found.`
        : `Checked ${activeLocks.length} active third-party source lock(s); no actionable updates found.`
    };
  }

  const reportPath = writeReport(workspace, report, renderReviewReport({
    updates,
    advisoryUpdates,
    advisoryDocPath: advisoryDoc
  }));
  return {
    report_written: true,
    report_path: reportPath,
    updates,
    advisory_updates: advisoryUpdates,
    summary: advisoryUpdates.length > 0
      ? `PR needed: yes (${updates.length} source update${updates.length === 1 ? '' : 's'}, ${advisoryUpdates.length} advisory action${advisoryUpdates.length === 1 ? '' : 's'}).`
      : `PR needed: yes (${updates.length} active third-party source update${updates.length === 1 ? '' : 's'} detected).`
  };

  }
}
async function checkProjectSourceUpdates({
  workspace,
  report,
  advisoryDoc = defaultAdvisoryDocPath,
  reviewState = defaultReviewStatePath
}, env = process.env) {return new ProjectSourceUpdateCheck({workspace,report,advisoryDoc,reviewState},env).run();}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return;
  }
  const result = await checkProjectSourceUpdates(args);
  console.log(result.summary);
  if (result.report_written) console.log(`Wrote ${slash(path.relative(args.workspace, result.report_path))}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}

module.exports = {
  parseArgs
};
