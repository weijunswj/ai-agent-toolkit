'use strict';

// Programme state documents and the GitHub reconciler.
//
// One private JSON document per programme child (`issue-<n>.json`) plus one for the parent
// (`parent-<n>.json`) live in a private store repository and are written through the GitHub
// Contents API with compare-and-swap on the blob sha. The reconciler reads those documents and the
// live GitHub state (issues, native parent/sub-issue links, dependency edges, PR heads and checks),
// reports typed findings, plans effects and, only when asked to apply, runs each effect as
// intent -> mutation -> readback -> resolution. It never closes, deletes or merges anything; the controller closes.
//
// GitHub facts these owners rely on, checked against the REST docs and a private sandbox on
// 2026-10-23:
// - `sub_issue_id` is the issue's database `id`; sending its number returns 404.
// - Adding a sub-issue that already has a parent returns 422 unless `replace_parent` is true; adding
//   it twice to the same parent also returns 422. The issue object carries `parent_issue_url`.
// - Reordering needs exactly one of `after_id`/`before_id` (422 otherwise).
// - Contents PUT with a stale `sha` returns 409; a create over an existing file without `sha` returns
//   422. A PUT of identical content still makes a new commit, so unchanged state must not be written.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DEFAULT_THRESHOLD, INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER, MAX_INDEX_COMMENTS, auditDecisionTraces, traceEntries, indexErrorText, indexRecoveryText, commentLink, issueUrl } = require('./decision-trace-audit.cjs');
const { OTHER_COMMENTS } = require('./decision-tags.cjs');
const { ProgrammeError, resolveExecutable } = require('./resolve-executable.cjs');
const queueNumbers = require('./programme-queue-numbers.cjs');
const { githubReads, StoreReads, PrivateReads, ghFailure, notWhole, storedFile } = require('./programme-reads.cjs');
const { AGENT_UAT_HANDED, MAIN, OWED_UAT_STATES, TaskJobs, agentUatAt, isSha, PullMakers, jobsProblems, owedUat, sliceText, taskPrHeads, uatOwer, uatPr, withHeads } = require('./programme-jobs.cjs');
const quietRule = require('./programme-quiet.cjs');
const { IdleStatus } = require('./programme-idle-status.cjs');
const { WriterStanding, lastCounted, leftOut, unlessUnread, userOf, writes } = require('./writer-standing.cjs');
const { QUIET_HOURS } = quietRule;
const SAFE_LIMIT = 55000;
// The hold on a programme page that only the cloud sweep may archive (Reconciler.archiveTurn), when
// the rows waiting for it would take the page to the size limit.
const ARCHIVE_WAITS_DETAIL = 'the rows waiting to be archived would take the programme page to the size limit, so archive moves wait for the next sweep run, which draws this page; no step is needed while the sweep runs, but if no sweep has run for an hour, check the last run of the Toolkit Programme Sweep workflow';

// Graph archive formatting is needed only by page operations, never by hook binding reads.
function pageLayout() {
  return require('./programme-page-layout.cjs');
}
function archiveTools() {
  return require('./programme-page-archive.cjs');
}
// A task's own pull requests and the next step on them, for the status rule.
function ownPrSteps() {
  return require('./programme-own-prs.cjs');
}
// The open pull requests' G2 verdicts.
function openPrVerdicts() {
  return new (require('./programme-open-verdicts.cjs').OpenVerdicts)({ reviewCap: require('./review-cap.cjs') });
}
// The facts and the history a finding keeps, in shape and in words.
function findingFacts() {
  return require('./programme-finding-facts.cjs');
}
// Drift checks run in reconcile passes and child writes only.
function drift() {
  return require('./programme-drift.cjs');
}
// Checkbox-row readers of a task page, for the stale-work net in reconcile passes.
function childRows() {
  return require('./programme-child-rows.cjs');
}
// A task's rows (private.rows): checked when a child document is, drawn on its page.
function rowsReader() {
  return require('./programme-rows.cjs');
}
// What refuses a gate's start, with the command that works instead.
function gateStart() {
  return require('./programme-gate-start.cjs');
}
// Frozen task pages: their mark, and the text a reopened one is laid out from.
function freezer() {
  return require('./programme-freeze.cjs');
}
// A merged task's detail says how many DONE WHEN rows are still unchecked, for the controller's judgement.
// The same note for a task with rows set: its rows done of its rows (rowsCount).
function progressNote(doc, body) {
  if (!doc?.private?.rows) return uncheckedNote(body);
  const { done, counted } = rowsReader().rowsCount(doc.private.rows);
  return `; ${done} of ${counted} row${counted === 1 ? '' : 's'} done`;
}
function uncheckedNote(body) {
  const count = childRows().uncheckedRows(body);
  return count ? `; ${count} unchecked DONE WHEN row${count === 1 ? '' : 's'}` : '';
}

const SCHEMA = Object.freeze({
  binding: 'toolkit.programme-binding.v1',
  bindingV2: 'toolkit.programme-binding.v2',
  parent: 'toolkit.programme-state.parent.v1',
  child: 'toolkit.programme-state.child.v1',
  childV2: 'toolkit.programme-state.child.v2',
  journal: 'toolkit.programme-journal.v1',
});
const BINDING_FILE = path.join('.github', 'toolkit-programme.json');
const SHA40 = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PREFIX = /^[A-Za-z0-9._-]{1,40}$/;
// A package name in dependency_updates.hold, in any ecosystem Dependabot reports (npm scopes, Go and
// Actions paths, Maven group:artifact). The dependency auto-merge workflow reads the same pattern.
const HELD_PACKAGE = /^[A-Za-z0-9@][A-Za-z0-9@\/._~:-]{0,213}$/;
const CLASSES = ['COMMITTED', 'OPTIONAL', 'COMPLETED', 'RETIRED'];
// Classes from before Now and Later, read as COMMITTED and sorted like any other task. Each pass reports
// CLASS_LEGACY with a patch that migrates them in one step; a write never adds one. Remove these once no
// parent document carries them.
const LEGACY_CLASSES = ['CORE', 'HARDENING', 'LATER'];
const LIFECYCLES = ['PLANNED', 'ACTIVE', 'WAITING_OWNER', 'HOLD', 'DONE', 'RETIRED'];
const GATE_ROLES = ['G0', 'G1', 'G2'];
const GATE_STATES = ['ASSIGNED', 'ACTIVE', 'WAITING_OWNER', 'INTERRUPTED', 'SUBMITTED', 'RETIRED'];
// A live assignment: its bound session may journal and the controller reads that journal.
const LIVE_GATE_STATES = ['ASSIGNED', 'ACTIVE', 'SUBMITTED', 'WAITING_OWNER'];
// A task's jobs (programme-jobs.cjs): its own and each named slice beside it. Every rule below that reads a
// gate, its chats, returns, verdicts or fix round reads one job at a time.
const jobsOf = doc => new TaskJobs(doc, LIVE_GATE_STATES);
const changeJob = (doc, name, change) => jobsOf(doc).change(name, change, GATE_SESSIONS_LIMIT);
// A queued pass reads a task whose number matches the pass count in this cycle, so every task is
// read again at least once in this many passes even when nothing about it changed.
const ROTATION_PASSES = 12;
// The freshness time is redrawn when it is this old.
const BOARD_REDRAW_MS = 60 * 60 * 1000;
const VERDICTS = ['ACCEPT', 'REOPEN', 'WAITING_OWNER'];
const RETURN_MODES = ['native', 'toolkit_assisted'];
const REQUESTED_VERDICTS = ['ACCEPT', 'WAITING_OWNER', 'READY_FOR_G2', 'PLAN_READY', 'PASS', 'FAIL'];
const ASSIGNMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
const RETURN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const SESSION_HASH = /^[0-9a-f]{16}$/;
const JOURNAL_FILE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,59})--([0-9a-f]{16})\.json$/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const JOURNAL_TEXT_LIMIT = 500;
const JOURNAL_RETURNS_LIMIT = 20;
const PR_STATES = ['OPEN', 'DRAFT', 'MERGED', 'CLOSED'];
const CHECK_STATES = ['GREEN', 'PENDING', 'RED', 'UNKNOWN'];
const UAT_STATES = ['NOT_REQUIRED', 'PENDING', 'PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED', 'UAT_FULL_REQUIRED'];
const REVIEW_STATES = ['NOT_STARTED', 'IN_REVIEW', 'PASSED', 'NOT_PASSED'];
const REVIEW_VERDICTS = ['PASSED', 'NOT_PASSED'];
const EFFECT_KINDS = ['attach', 'reparent', 'detach', 'reorder', 'replace_block', 'post_index_comment', 'post_archive_comment', 'edit_archive_comment', 'replace_pr_nav', 'set_parent_state', 'post_parent_repair', 'post_closing_backstop', 'freeze_page', 'reopen_child'];
const EFFECT_STATES = ['IN_FLIGHT', 'DONE', 'UNKNOWN'];
// Fields that never count towards a document's content digest or revision: the revision itself,
// observation timestamps, pending effects (an intent write must not make the rendered state stale),
// the journal blobs the controller has read and the parent's attention findings. sameState still
// compares the last two, so a real change is written without a revision bump.
const UNHASHED = ['revision', 'volatile', 'pending_effects', 'journals_seen', 'attention', 'page_archive', 'sweep'];
// Child fields `update` may change. UAT, review and a terminal lifecycle (DONE, RETIRED) are
// acceptance records: only the parent's holder (the controller) writes them.
const PATCHABLE_CHILD_FIELDS = ['lifecycle', 'completed_at', 'release', 'candidate', 'uat', 'review', 'blockers', 'next_action', 'private'];
const CONTROLLER_CHILD_FIELDS = ['uat', 'review'];
const TERMINAL_LIFECYCLES = ['DONE', 'RETIRED'];
// UAT states that speak for one head, and review states that need verdicts at a head.
const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED'];
const DECIDED_REVIEW = ['PASSED', 'NOT_PASSED'];
// UAT must be settled on record: an unrecorded UAT never counts as not required.
function closableUat() {
  return require('./issue-closure.cjs').SETTLED_UAT;
}
const PATCHABLE_PARENT_FIELDS = ['outcomes', 'outcome', 'release_plan', 'private'];
// The catalogue fields a one-task `outcome` patch may set (applyOutcomePatch). The class,
// parent, lane and owner stay with a whole `outcomes` patch; the queue number (`order`) is set only with the
// number command (programme-queue-numbers.cjs).
const OUTCOME_PATCH_FIELDS = ['description', 'after'];
// The titles an older Toolkit saved beside a task. The pages show the issue's own title (taskTitle), so these are
// only read past, and never added, until the saved-names release update clears them; remove them once no governed
// store holds one.
const SAVED_NAMES = ['label', 'name'];
const BLOCK_SOURCE = 'programme-state';
const BLOCK_NAME = 'STATE';
const TRACE_BLOCK_NAME = 'TRACE';
const NAV_BLOCK_NAME = 'NAV';
const CURRENT_BLOCK_NAME = 'CURRENT';
const CONTEXT_BLOCK_NAME = 'CONTEXT';
const ROWS_BLOCK_NAME = 'ROWS';
// Index comments are cut below this size (GitHub's comment limit is 65,536 characters).
const INDEX_COMMENT_LIMIT = 60000;
// Cap notifying topic comments across the pass; larger traces use directory pages directly.
const MAX_TOPIC_COMMENTS_PER_PASS = 5;
const TEXT_LIMIT = 200;

const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
// Git's own blob id for a text (a SHA-1 repository): the id GitHub gives the blob it stores for it.
const gitBlobId = text => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text, 'utf8')}\0`).update(text, 'utf8').digest('hex');
// The blob id a written entry must have in a created tree: Git's own id of the written text. When
// GitHub's answer lists the path itself, that id must agree, or nothing is expected (a mismatch).
const createdBlobId = (tree, entry) => {
  const local = gitBlobId(entry.text);
  const listed = (tree?.tree || []).find(item => item.path === entry.path)?.sha;
  return listed === undefined || listed === local ? local : null;
};
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// ---------------------------------------------------------------------------------------------
// Canonical JSON, digests and validation (pure)

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}

function canonicalText(doc) {
  return `${JSON.stringify(canonical(doc), null, 2)}\n`;
}

function contentDigest(doc) {
  const copy = { ...doc };
  if (isObject(copy.private)) {
    copy.private = {...copy.private};
    for (const key of ['graph_pr_watermark','graph_issue_watermark','closing_scan']) delete copy.private[key];
  }
  for (const key of UNHASHED) delete copy[key];
  return sha256(JSON.stringify(canonical(copy)));
}

// The same state: equal content, equal pending effects and equal journals read. Volatile timestamps
// never matter.
function sameState(previous, next) {
  return contentDigest(previous) === contentDigest(next)
    && JSON.stringify(canonical(previous.pending_effects || [])) === JSON.stringify(canonical(next.pending_effects || []))
    && JSON.stringify(canonical(previous.journals_seen || {})) === JSON.stringify(canonical(next.journals_seen || {}))
    && JSON.stringify(canonical(previous.attention || [])) === JSON.stringify(canonical(next.attention || []))
    && JSON.stringify(canonical(previous.page_archive || [])) === JSON.stringify(canonical(next.page_archive || []))
    && JSON.stringify(canonical(previous.sweep || null)) === JSON.stringify(canonical(next.sweep || null))
    && previous.private?.graph_pr_watermark === next.private?.graph_pr_watermark
    && previous.private?.graph_issue_watermark === next.private?.graph_issue_watermark
    && JSON.stringify(canonical(previous.private?.closing_scan || [])) === JSON.stringify(canonical(next.private?.closing_scan || []));
}

function check(errors, condition, message) { if (!condition) errors.push(message); }

// Fields each object may and must hold, as the schemas' additionalProperties: false and required.
const SHAPES = {
  child: { all: ['schema', 'repository', 'issue', 'revision', 'fence', 'lifecycle', 'completed_at', 'release', 'gate', 'candidate', 'pr', 'uat', 'review', 'blockers', 'next_action', 'pending_effects', 'journals_seen', 'private', 'volatile', 'prs', 'before_close', 'closed_by_sweep', 'added_by_sweep'], optional: ['volatile', 'journals_seen', 'completed_at', 'prs', 'before_close', 'closed_by_sweep', 'added_by_sweep'] },
  parent: { all: ['schema', 'repository', 'parent_issue', 'revision', 'fence', 'release_plan', 'outcomes', 'pending_effects', 'attention', 'page_archive', 'private', 'volatile', 'sweep'], optional: ['volatile', 'attention', 'page_archive', 'sweep'] },
  finding: { all: ['id', 'source', 'code', 'issue', 'head', 'state', 'first_seen', 'changed_at', 'diagnostics', 'kind', 'due', 'history'], optional: ['diagnostics', 'kind', 'due', 'history'] },
  fence: { all: ['epoch', 'holder_prefix', 'holder_session'] },
  effect: { all: ['intent_id', 'kind', 'target', 'state'] },
  // RETIRED_FIELDS are read from a document an older Toolkit wrote until the queue-numbers release update clears them.
  // `urgent` marks queue 0 (programme-queue-numbers.cjs QUEUE_ZERO).
  outcome: { all: ['issue', 'description', 'class', 'parent', 'order', 'urgent', 'lane', 'owner_prefix', 'after', ...SAVED_NAMES, ...queueNumbers.RETIRED_FIELDS], optional: ['description', 'urgent', 'lane', 'owner_prefix', 'after', ...SAVED_NAMES, ...queueNumbers.RETIRED_FIELDS] },
  release_plan: { all: ['record', 'comment_id'], optional: ['record', 'comment_id'] },
  gate: { all: ['role', 'state', 'session_id', 'assignment', 'route', 'returns'], optional: ['assignment'] },
  assignment: { all: ['id', 'role'] },
  route: { all: ['model', 'effort', 'read_back'], optional: ['model', 'effort', 'read_back'] },
  return: { all: ['return_id', 'verdict', 'consumed', 'epoch', 'assignment', 'at_head', 'mode', 'at'], optional: ['assignment', 'at_head', 'mode', 'at'] },
  journal: { all: ['schema', 'repository', 'issue', 'assignment', 'session_hash', 'completion_mode', 'route', 'seq', 'checkpoint', 'returns', 'last_error', 'volatile'], optional: ['volatile'] },
  journal_route: { all: ['model', 'effort', 'read_back'] },
  checkpoint: { all: ['branch', 'head', 'tree', 'dirty', 'ahead', 'behind'] },
  journal_return: { all: ['return_id', 'verdict_requested', 'at_head', 'next_action', 'blockers'] },
  journal_error: { all: ['code', 'at'] },
  candidate: { all: ['branch', 'head', 'tree', 'base'] },
  pr: { all: ['number', 'state', 'head', 'checks'] },
  checks: { all: ['state', 'required_total', 'required_passed', 'at_head'] },
  uat: { all: ['state', 'at_head'] },
  review: { all: ['state', 'verdicts'] },
  verdict: { all: ['reviewer', 'head', 'verdict'] },
};

function checkShape(errors, value, shape, at) {
  if (!isObject(value)) return;
  const { all, optional: notRequired = [] } = typeof shape === 'string' ? SHAPES[shape] : shape;
  const unknown = Object.keys(value).filter(key => !all.includes(key));
  if (unknown.length) errors.push(`${at} has unknown field(s): ${keyNames(unknown)}`);
  const missing = all.filter(key => !notRequired.includes(key) && !Object.hasOwn(value, key));
  if (missing.length) errors.push(`${at} is missing ${missing.join(', ')}`);
}

// Secret-shaped values are refused anywhere in a state document or binding: `private` lives in git
// history in the store, and public fields render into issue bodies. The message never repeats a value.
const SECRET_SHAPES = [
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['API key', /\b(?:sk|rk)-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i],
];

function screenSecrets(errors, value, at) {
  if (typeof value === 'string') {
    const found = SECRET_SHAPES.find(([, pattern]) => pattern.test(value));
    if (found) errors.push(`${at} looks like a ${found[0]}; state documents and bindings never hold secrets`);
  } else if (Array.isArray(value)) value.forEach((entry, index) => screenSecrets(errors, entry, `${at}[${index}]`));
  else if (isObject(value)) for (const [key, entry] of Object.entries(value)) { screenSecrets(errors, key, `${at} key`); screenSecrets(errors, entry, `${at}.${key}`); }
}
const secretShaped = text => SECRET_SHAPES.some(([, pattern]) => pattern.test(String(text || '')));
// Key names for a problem or refusal message: a secret-shaped key is named only as such, so a message
// that lists keys never repeats a secret pasted in as one.
const keyNames = keys => keys.map(key => (secretShaped(key) ? 'a secret-shaped key' : key)).join(', ');
const optional = (value, test) => value === null || value === undefined || test(value);
const isInt = (value, min = 0) => Number.isInteger(value) && value >= min;
const isText = value => typeof value === 'string' && value.length > 0;

function validateFence(errors, fence) {
  check(errors, isObject(fence), 'fence must be an object');
  if (!isObject(fence)) return;
  checkShape(errors, fence, 'fence', 'fence');
  check(errors, isInt(fence.epoch), 'fence.epoch must be a whole number');
  check(errors, optional(fence.holder_prefix, value => PREFIX.test(value)), 'fence.holder_prefix must be a record prefix or null');
  check(errors, optional(fence.holder_session, isText), 'fence.holder_session must be text or null');
}

function validateEffects(errors, effects) {
  check(errors, Array.isArray(effects), 'pending_effects must be a list');
  for (const [index, effect] of (Array.isArray(effects) ? effects : []).entries()) {
    check(errors, isObject(effect) && isText(effect.intent_id), `pending_effects[${index}].intent_id is required`);
    checkShape(errors, effect, 'effect', `pending_effects[${index}]`);
    check(errors, EFFECT_KINDS.includes(effect?.kind), `pending_effects[${index}].kind is not a known effect`);
    check(errors, isObject(effect?.target), `pending_effects[${index}].target must be an object`);
    check(errors, EFFECT_STATES.includes(effect?.state), `pending_effects[${index}].state must be IN_FLIGHT, DONE or UNKNOWN`);
    if (['post_archive_comment', 'edit_archive_comment'].includes(effect?.kind)) {
      const target = effect.target;
      checkShape(errors, target, { all: ['issue', 'key', 'comment_id', 'login', 'before', 'digest'] }, `pending_effects[${index}].target`);
      check(errors, isObject(target) && isInt(target.issue, 1) && (archiveTools().GRAPH_KEY.test(target.key) || effect.kind === 'post_archive_comment' && archiveTools().NOTE_KEY.test(target.key))
        && isText(target.login) && /^[0-9a-f]{64}$/.test(target.digest)
        && (effect.kind === 'post_archive_comment' ? target.comment_id === null && target.before === null
          : isInt(target.comment_id, 1) && /^[0-9a-f]{64}$/.test(target.before)), `pending_effects[${index}].target must name a bounded archive intent`);
    }
  }
}

function validatePageArchive(errors, archive) {
  if (archive === undefined) return;
  check(errors, Array.isArray(archive), 'page_archive must be a list');
  const keys = new Set(), ids = new Set();
  for (const entry of Array.isArray(archive) ? archive : []) {
    check(errors, isObject(entry), 'page_archive entry must be an object');
    if (!isObject(entry)) continue;
    const note = entry.kind === 'note';
    checkShape(errors, entry, { all: ['key', 'kind', 'group', 'title', 'comment_id', 'login', 'digest', 'state', 'untrusted_ids', 'untrusted_before', ...(note ? ['copy'] : [])], optional: ['untrusted_ids', 'untrusted_before'] }, 'page_archive entry');
    check(errors, typeof entry.key === 'string' && (note ? archiveTools().NOTE_KEY : archiveTools().GRAPH_KEY).test(entry.key) && !keys.has(entry.key), 'page_archive key must be unique and fixed');
    keys.add(entry.key);
    // A note part is one verified, never-edited comment holding marked hand-written text; `copy`
    // is the SHA-256 of the whole page saved to the private store before that text could move.
    if (note) check(errors, entry.group === null && typeof entry.copy === 'string' && /^[0-9a-f]{64}$/.test(entry.copy), 'page_archive note must have no group and name its saved page copy');
    // OPTIONAL and LATER are legacy groups (archiveTools().LEGACY_GROUPS): their rows now show and
    // archive as QUEUED, and such a part a parent still lists is kept and redrawn empty.
    else check(errors, entry.kind === 'graph' && [...archiveTools().GROUPS, ...archiveTools().LEGACY_GROUPS].includes(entry.group) && entry.key.startsWith(`graph-${String(entry.group).toLowerCase()}-`), 'page_archive kind and group must match its key');
    check(errors, isText(entry.title) && entry.title.length <= 200, 'page_archive title must be bounded text');
    check(errors, ['pending', 'moved', ...(note ? ['withdrawn'] : [])].includes(entry.state), 'page_archive state must be pending or moved, or withdrawn for a note');
    check(errors, entry.comment_id === null ? entry.login === null && entry.state === 'pending' : isInt(entry.comment_id, 1) && isText(entry.login) && !ids.has(entry.comment_id), 'page_archive id must be unique with verified login');
    if (entry.comment_id !== null) ids.add(entry.comment_id);
    if (entry.untrusted_before !== undefined) check(errors, isInt(entry.untrusted_before, 1), 'page_archive untrusted floor must be a positive integer');
    if (entry.untrusted_ids !== undefined) check(errors, Array.isArray(entry.untrusted_ids) && entry.untrusted_ids.length > 0 && entry.untrusted_ids.every(id => isInt(id, 1)) && new Set(entry.untrusted_ids).size === entry.untrusted_ids.length, 'page_archive untrusted ids must be unique positive integers');
    check(errors, typeof entry.digest === 'string' && /^[0-9a-f]{64}$/.test(entry.digest), 'page_archive digest must be SHA-256');
  }
}

function validateCommon(errors, doc, schema) {
  check(errors, isObject(doc), 'document must be an object');
  if (!isObject(doc)) return false;
  checkShape(errors, doc, schema === SCHEMA.parent ? 'parent' : 'child', 'document');
  screenSecrets(errors, doc, 'document');
  check(errors, doc.schema === schema || (schema === SCHEMA.child && doc.schema === SCHEMA.childV2), `schema must be ${schema}${schema === SCHEMA.child ? ` or ${SCHEMA.childV2}; update Toolkit before reading a newer child schema` : ''}`);
  check(errors, REPO.test(String(doc.repository || '')), 'repository must be owner/name');
  check(errors, isInt(doc.revision), 'revision must be a whole number');
  validateFence(errors, doc.fence);
  validateEffects(errors, doc.pending_effects);
  check(errors, isObject(doc.private), 'private must be an object');
  check(errors, optional(doc.volatile, isObject), 'volatile must be an object');
  return true;
}

function validateParent(doc) {
  const errors = [];
  if (validateCommon(errors, doc, SCHEMA.parent)) {
    if (doc.sweep !== undefined) validateSweep(errors, doc.sweep);
    errors.push(...queueNumbers.recordProblems(isObject(doc.private) ? doc.private.queue_numbers : undefined));
    const closeDue = isObject(doc.private) ? doc.private.close_due : undefined;
    check(errors, closeDue === undefined || (isObject(closeDue) && Object.entries(closeDue).every(([id, value]) => FINDING_ID.test(id) && isObject(value)
      && Object.keys(value).length === 2 && optional(value.host, host => GATE_SESSION_HOSTS.includes(host))
      && optional(value.session, session => isText(value.host) && hostSessionValid(value.host, session)))),
    'private.close_due must map close-due finding IDs to the host and session of each');
    if (isObject(doc.private) && doc.private.promises !== undefined) validatePromises(errors, doc.private.promises);
    validateKept(errors, isObject(doc.private) ? doc.private.attention_kept : undefined);
    check(errors, isInt(doc.parent_issue, 1), 'parent_issue must be an issue number');
    check(errors, optional(doc.release_plan, value => isObject(value)
      && optional(value.record, isText) && optional(value.comment_id, v => isInt(v, 1))), 'release_plan must hold record and comment_id');
    checkShape(errors, doc.release_plan, 'release_plan', 'release_plan');
    check(errors, Array.isArray(doc.outcomes), 'outcomes must be a list');
    const seen = new Set();
    for (const [index, outcome] of (Array.isArray(doc.outcomes) ? doc.outcomes : []).entries()) {
      const at = `outcomes[${index}]`;
      check(errors, isObject(outcome) && isInt(outcome.issue, 1), `${at}.issue must be an issue number`);
      if (!isObject(outcome)) continue;
      checkShape(errors, outcome, 'outcome', at);
      check(errors, !seen.has(outcome.issue), `${at}.issue ${outcome.issue} is listed twice`);
      seen.add(outcome.issue);
      check(errors, outcome.issue !== doc.parent_issue, `${at}.issue cannot be the parent itself`);
      check(errors, CLASSES.includes(outcome.class) || LEGACY_CLASSES.includes(outcome.class), `${at}.class must be one of ${CLASSES.join(', ')}`);
      check(errors, optional(outcome.parent, value => isInt(value, 1)), `${at}.parent must be an issue number or null`);
      check(errors, outcome.parent !== outcome.issue, `${at}.parent cannot be the outcome itself`);
      check(errors, isInt(outcome.order), `${at}.order must be a whole number: the task's queue number, or ${queueNumbers.NO_NUMBER} while it has none`);
      check(errors, outcome.urgent === undefined || (outcome.urgent === true && outcome.order === queueNumbers.QUEUE_ZERO), `${at}.urgent marks queue 0: only true, and only with order ${queueNumbers.QUEUE_ZERO}`);
      check(errors, optional(outcome.lane, isText), `${at}.lane must be text`);
      check(errors, optional(outcome.owner_prefix, value => PREFIX.test(value)), `${at}.owner_prefix must be a record prefix`);
      check(errors, optional(outcome.description, isText), `${at}.description must be text`);
    }
    // Expected parents must be the programme parent or another outcome, and the tree must have no loop.
    const outcomes = new Map((Array.isArray(doc.outcomes) ? doc.outcomes : []).filter(isObject).map(entry => [entry.issue, entry]));
    // A task waits only for catalogued tasks, each named once, never itself.
    for (const outcome of outcomes.values()) {
      if (outcome.after === undefined) continue;
      const after = outcome.after;
      check(errors, Array.isArray(after) && after.length > 0 && after.every(number => isInt(number, 1)), `outcome ${outcome.issue}: after must be a list of issue numbers`);
      if (!Array.isArray(after)) continue;
      check(errors, new Set(after).size === after.length, `outcome ${outcome.issue}: after names an issue twice`);
      check(errors, !after.includes(outcome.issue), `outcome ${outcome.issue}: after cannot name the task itself`);
      for (const number of after.filter(value => isInt(value, 1) && value !== outcome.issue)) check(errors, outcomes.has(number), `outcome ${outcome.issue}: after names #${number}, which is not a catalogued task`);
    }
    for (const outcome of outcomes.values()) {
      if (outcome.parent === null || outcome.parent === undefined) continue;
      check(errors, outcome.parent === doc.parent_issue || outcomes.has(outcome.parent), `outcome ${outcome.issue}: parent ${outcome.parent} is not the programme parent or a catalogued outcome`);
      const visited = new Set([outcome.issue]);
      for (let at = outcomes.get(outcome.parent); at; at = outcomes.get(at.parent)) {
        if (visited.has(at.issue)) { errors.push(`outcome ${outcome.issue}: expected parents form a loop`); break; }
        visited.add(at.issue);
      }
    }
    validateAttention(errors, doc.attention);
    validatePageArchive(errors, doc.page_archive);
  }
  return errors;
}

// The sweep's saved queue: tasks still to read, in order, and how often each failed in a row.
function validateSweep(errors, value) {
  checkShape(errors, value, { all: ['queue', 'failures'] }, 'sweep');
  if (!isObject(value)) return;
  check(errors, Array.isArray(value.queue) && value.queue.every(number => isInt(number, 1)) && new Set(value.queue).size === value.queue.length, 'sweep.queue must contain unique issue numbers');
  check(errors, isObject(value.failures) && Object.entries(value.failures).every(([number, count]) => /^[1-9]\d*$/.test(number) && isInt(count, 1)), 'sweep.failures must map issue numbers to failure counts');
}

// ---------------------------------------------------------------------------------------------
// Attention findings (pure)
//
// A finding is a condition the controller must answer, kept on the primary parent document so it
// lasts beyond the run that saw it. Each code belongs to one source: a complete run of that source
// adds what it saw and resolves only its own findings that are gone. The fixed table gives each
// code its next action, so no free text is stored in a finding.

const FINDING_STATES = ['new', 'acknowledged', 'resolved', 'disposed'];
const OPEN_FINDING_STATES = ['new', 'acknowledged'];
const FINDING_ID = /^[0-9a-f]{12}$/;
// Kept: at most ATTENTION_KEEP entries, dropping the oldest resolved or disposed first. New and
// acknowledged entries are never dropped; past ATTENTION_LIMIT of them, nothing more is added and
// ATTENTION_FULL is set.
const ATTENTION_KEEP = 200;
const ATTENTION_LIMIT = 500;
// Codes whose finding speaks for one PR head; a new head is a new finding.
const HEAD_BOUND_CODES = new Set(['PR_HEAD_MOVED', 'CHECKS_RED', 'AGENT_UAT_UNSTARTED', 'OWNER_OK_CLOSE', 'PR_RED_UNOWNED', 'TRAIN_BOARD_DUE', 'LAND_DUE', 'REVIEW_DUE', 'MAIN_RED']);
// A row may also carry, for the stale-work net (one lifecycle for every check of work left undone):
//   net: true          a stale-work net member: one unanswered for NET_CALLOUT_HOURS is called out to the
//                      controller (netCallout); every work-queue code is a member too;
//   ack_max_hours: n   the longest acknowledgement it takes, at most ACK_DUE_MAX_HOURS (the default);
//   no_dispose: true   it clears only when its work is done or acknowledged, never by a reasoned dispose,
//                      since a dispose would let that work hang;
//   on_blocker: 'ack' | 'dispose'  only its work clears it: a second ack in a row (its first ran out), or any dispose
//                      while it is open, is taken only while the task lists a blocker a check reads as not met yet;
//   owner_ack: "ways"  only an ack that hands the step to the owner (ack --owner) is taken: a plain ack would
//                      put off work that is due now, so its refusal names these ways on;
//   callout_now: true  it is called out at once, not after NET_CALLOUT_HOURS: the work is due the same turn.
//   catch_all: true    a member of the 24-hour catch-all net (INT-TK421-1492): called out once unanswered for
//                      CATCH_ALL_HOURS. Every code is in the net (net, catch_all or the work queue) unless
//   net_exempt: "why"  its row says why not; a contract test keeps the net complete (programme-net-complete).
const FINDING_CODES = Object.freeze({
  // reconcile source: what the reconciler reports but never changes itself.
  ISSUE_MISSING: { source: 'reconcile', catch_all: true, next_action: 'Controller: fix or remove the catalogue entry; the issue cannot be read or is a pull request' },
  NATIVE_PARENT_UNEXPECTED: { source: 'reconcile', catch_all: true, next_action: 'Controller: set the expected parent in the catalogue, or move the issue natively' },
  NATIVE_CHILD_UNKNOWN: { source: 'reconcile', catch_all: true, next_action: 'Controller: add the issue to the catalogue, or move it out from under the parent' },
  DEPENDENCY_IMPLIES_PARENT: { source: 'reconcile', catch_all: true, next_action: 'Controller: set the native parent on purpose; a dependency never sets one' },
  PR_HEAD_MOVED: { source: 'reconcile', catch_all: true, next_action: 'Controller: re-check review and UAT at the new head before accepting' },
  CHECKS_RED: { source: 'reconcile', catch_all: true, next_action: 'Controller: have the builder fix the failing checks' },
  READY_TO_CLOSE: { source: 'reconcile', net: true, owner_ack: 'close the task as completed if every criterion is met, add the rows still owed, record what it waits on as a blocker (update --patch), or, when the close is the owner\'s, hand it over with ack --owner', next_action: 'Controller: check each FIX item on its page against the rows (attention quotes them) and add a row for any item left; then close the issue as completed if every criterion is met, with a `FIX checked:` line in the closing story, or hand the close to the owner (ack --owner) when it is theirs' },
  CHILD_STATE_CONFLICT: { source: 'reconcile', catch_all: true, next_action: 'Controller: bring the state document and the issue in line' },
  CLOSED_WITHOUT_ACCEPTANCE: { source: 'reconcile', catch_all: true, next_action: 'Controller: record G2 and UAT, or confirm the close' },
  CHILD_REOPENED: { source: 'reconcile', catch_all: true, next_action: 'Controller: confirm the restored task lifecycle' },
  CHILD_ADDED: { source: 'reconcile', catch_all: true, next_action: 'Controller: confirm the new task and give it its queue number (number --set), or move it in the catalogue' },
  // In place of CHILD_ADDED for a task governance setup filed (setupTaskOf), so a controller that holds the parent
  // hears of it at its next turn even when setup ran in another chat. Its diagnostics name a setting
  // that waits on it: then findingText asks for the lowest queue number.
  SETUP_TASK_FILED: { source: 'reconcile', net: true, callout_now: true, next_action: 'Controller: governance setup filed this task and the sweep added it to the catalogue; give it its queue number (QUEUE_NUMBER_DUE holds the command)' },
  PR_WITHOUT_TASK: { source: 'reconcile', catch_all: true, next_action: 'Controller: link the PR to a task or dispose with a reason' },
  PR_SCAN_HELD: { source: 'reconcile', catch_all: true, next_action: 'Controller: the sweep could not read whose pull requests are the programme\'s (an organisation\'s repository, or a failed read of the signed-in user), so it keeps the closed-PR watermark before the closes it could not judge. Run refresh from your own computer, signed in with gh: it judges them, moves the watermark and resolves this' },
  CLOSING_COMMENT_MISSING: { source: 'reconcile', catch_all: true, next_action: 'The closing agent posts the story with closing-comment; facts alone leave it waiting' },
  MANAGED_BLOCK_BROKEN: { source: 'reconcile', catch_all: true, next_action: 'Controller: repair the page\'s Toolkit markers so each block has one BEGIN line and one END line, in order (the pass report names the line): put back a missing BEGIN or END line, and remove a stray or malformed marker line, a marker inside another block or a second copy of a block; the page is not redrawn until then' },
  BODY_TOO_LARGE: { source: 'reconcile', catch_all: true, next_action: 'Controller: arrange an approved reduction of the largest page sections, then refresh' },
  PAGE_LAYOUT_HELD: { source: 'reconcile', catch_all: true, next_action: 'Controller: fix what the finding names on the task page (an unclosed code block, a section that appears twice, an unknown marker or a secret-shaped value); until then its blocks are updated where they are and its text is not moved' },
  BODY_NEAR_LIMIT: { source: 'reconcile', catch_all: true, next_action: 'Controller: arrange an approved reduction of retained page text to restore headroom, then refresh' },
  BODY_OVER_BUDGET: { source: 'reconcile', catch_all: true, next_action: 'Controller: the page is 5 per cent or more over its budget (parent 10,000, task 4,000, PR 3,000 characters). Parent or task page: queue a holder order with a `mark-archive` write that puts one `## Archive` line above the old hand-written text, so the next sweep moves it (and, once moved, removes link lines nothing uses). PR page: its builder trims the description to the CHANGE shape' },
  ARCHIVE_COMMENT_UNTRUSTED: { source: 'reconcile', catch_all: true, next_action: 'Controller: inspect the archive comments on the page this finding names; redraw can publish a fresh verified graph part; archived notes are in the saved page copies in the private store under page-copies/issue-<n>/ and are restored by putting them back on the page under `## Archive` for a fresh comment; the finding stays open until disposed' },
  ARCHIVE_SECTION_UNSAFE: { source: 'reconcile', catch_all: true, next_action: 'Controller: fix the text under the `## Archive` line as the reason says, or remove that line; nothing was moved' },
  PASS_STOPPED: { source: 'reconcile', catch_all: true, next_action: 'Run refresh again to finish the remaining work' },
  SWEEP_STUCK: { source: 'reconcile', catch_all: true, next_action: 'Controller: the programme sweep has not finished a pass for 6 hours and read under 10 tasks, or rows wait on the programme page for the governance App to archive them and its sweep has ended no run well for a day or the App is no longer set up; check its last runs (rate limit, sign-in, lock) and fix the cause, or tell the owner the exact step it needs today' },
  // The repository's visibility on GitHub changed since the sweep last read it (one read a full pass,
  // recorded in the parent's private part). The sweep writes no repository setting; the controller does.
  VISIBILITY_CHANGED: { source: 'reconcile', net: true, callout_now: true, next_action: 'Controller: the repository\'s visibility changed on GitHub. This turn, without asking, run Toolkit\'s governance command `visibility` in a checkout of this repository (node <Toolkit>/repo/scripts/toolkit-governance.cjs visibility): it reads the visibility again and writes the security settings and Toolkit rulesets that visibility allows, each read back. Then acknowledge this finding with its result' },
  CLOUD_LAYOUT_STALE: { source: 'reconcile', catch_all: true, next_action: 'Controller: a refresh would change this repository\'s Toolkit copies (its workflow copies, the personal data guard, dependency auto-merge or the vendored plain-text check: missing, edited or older), and the cloud sweep never changes workflows. This turn, without asking, with this computer\'s Toolkit checkout on the latest main, run `node <Toolkit>/repo/scripts/toolkit-cloud-workflows.cjs --repo <any checkout of this repository> --refresh-pr`. Where task auto-merge is on, the pull request it opens or updates lands on its own: once its checks are green, `--land-refresh` proves every file and names the pinned merge to run; otherwise, or for an unproved one, the owner merges it. Either way `--land-refresh` prints the bold line that ends your message to the owner' },
  SWEEP_TASK_UNREADABLE: { source: 'reconcile', catch_all: true, next_action: 'Controller: check why the sweep could not read this task three passes in a row; it keeps trying after the other tasks' },
  STATE_BRANCH_BUSY: { source: 'reconcile', catch_all: true, next_action: 'Controller: something else kept moving the state branch during three sweeps in a row; find the other writer' },
  GRAPHQL_REFUSED: { source: 'reconcile', catch_all: true, next_action: 'Controller: GitHub refused GraphQL to three sweeps in a row; check the sign-in and GitHub status, the sweep reads one document at a time meanwhile' },
  TRACE_UNLINKED: { source: 'reconcile', catch_all: true, next_action: 'Controller: link the decision comments with decision-trace-audit --repair' },
  TRACE_SUPERSEDED_UNMARKED: { source: 'reconcile', catch_all: true, next_action: 'Controller: mark the superseded decision record' },
  TASK_IDLE: { source: 'reconcile', queue: true, next_action: 'Controller: hand the task to a lane, record what it waits on as a blocker (update --patch; a slot, lane or pick-order wait goes in next_action instead), put its decision on record or retire it; for a quiet gate, check its session and record it still working (gate-session --seen) or stopped' },
  TASK_MERGED_OPEN: { source: 'reconcile', queue: true, next_action: 'Controller: judge its done-when, then close it as completed, plan and hand out its next slice, record what it waits on as a blocker (update --patch; a slot, lane or pick-order wait goes in next_action instead), or mark it kept open on purpose with a new keep_open reason' },
  UNBLOCKED: { source: 'reconcile', queue: true, next_action: 'Controller: every blocker this task lists is met now (its row reads Ready): remove them with update --patch and resume the task when a free lane comes to it: after a finished pull request to land and before new work, by its own queue number' },
  HANDOVER_STALE: { source: 'reconcile', net: true, ack_max_hours: 24, next_action: 'Controller: rewrite the file with the handover command (handover --issue <n> --apply; any session may), or acknowledge with the next step and a due time while the store cannot be written' },
  BLOCKER_DEAD: { source: 'reconcile', queue: true, next_action: 'Controller: a blocker of this task can never be met (its pull request was closed unmerged, the task or pull request it names does not exist, or the row it names was renamed, removed, moved or left unticked on a closed task): rewrite it for what the task waits on now (update --patch), or remove it' },
  // Blocker graph checks (#1808, INT-TK421-1721; programme-blocker-graph.cjs): waits that can never clear.
  BLOCKER_LOOP: { source: 'reconcile', queue: true, next_action: 'Controller: these tasks wait on each other in a loop, so none of them, nor any task behind them, can start: remove or narrow one blocker in the loop (update --patch), keeping the real order' },
  BLOCKER_CLOSED: { source: 'reconcile', queue: true, next_action: 'Controller: this task still lists a blocker on a closed task or a ticked row, which holds nothing now: remove it (update --patch), or rewrite it for what the task waits on now' },
  BLOCKER_WHOLE_TASK: { source: 'reconcile', net: true, next_action: 'Controller: this task waits on the whole of a task that keeps gaining rows, so the wait may never clear: narrow it to what it needs (a pr #<n> blocker on the pull request that delivers it, or, once the binding\'s min_toolkit reads it, a task #<n> row <id> blocker on the row it needs; add that row first where the awaited step has none), or dispose with the owner decision that the whole task closes first' },
  BLOCKER_CHAIN_STUCK: { source: 'reconcile', queue: true, next_action: 'Controller: tasks wait on this one through their blockers, but no lane holds it and no build can start on it: start it (take it off hold, plan or assign it), or rewrite the blockers behind it' },
  BOARD_ROW_STALE: { source: 'reconcile', queue: true, on_blocker: 'dispose', next_action: 'Controller: this task\'s board row contradicts what the sweep read (the detail names each fact): fix the state it is drawn from (remove a met blocker, record the owed UAT or its result, or refresh the task), so the row shows who acts next' },
  WAIT_AGED: { source: 'reconcile', queue: true, next_action: 'Controller: this task has waited a day or more with nothing changing: act on what its Waiting on names (close it, chase the owner\'s step, start it in a free lane, or record a readable blocker); it comes back each day the wait stands' },
  BLOCKED_RECHECK: { source: 'reconcile', net: true, callout_now: true, ack_max_hours: 24, next_action: 'Controller: this started task lists a blocker no check can read, so nothing proves it still holds. Check by hand that it still holds, then rewrite it as task #n:, pr #n:, toolkit x.y.z: or owner #n after YYYY-MM-DD: with its text (or, once the binding\'s min_toolkit reads it, task #n row <id>:), or remove it; an ack lasts a day' },
  AGENT_UAT_UNSTARTED: { source: 'reconcile', queue: true, next_action: 'Controller: start this task\'s agent UAT now in its own lane, in parallel with the gate lane, and record its start (update --patch, private.agent_uat state STARTED); until then a new G0 or G1 assignment is refused. Or dispose with a reason' },
  PR_UNTRACKED: { source: 'reconcile', catch_all: true, next_action: 'Controller: the sweep records a single open PR from this repository itself; for several PRs, a fork or bot PR, or a finished task, pick the PR and record it with update --patch, or dispose of the finding' },
  COMPLETED_PR_MISSING: { source: 'reconcile', catch_all: true, next_action: 'Controller: check the completed task references; no matching merged PR was found' },
  PR_DISCOVERY_INCOMPLETE: { source: 'reconcile', catch_all: true, next_action: 'Controller: retry reconciliation; merged PR discovery could not finish within its read limits' },
  RETURN_CAPTURED: { source: 'reconcile', catch_all: true, next_action: 'Controller: give the waiting return its verdict' },
  STALE_ASSIGNMENT: { source: 'reconcile', catch_all: true, next_action: 'Controller: check the late checkpoint from an ended assignment' },
  JOURNAL_ERROR: { source: 'reconcile', catch_all: true, next_action: "Controller: check the executor's checkpoint failure" },
  JOURNAL_INVALID: { source: 'reconcile', catch_all: true, next_action: 'Controller: check the unusable checkpoint journal' },
  CLASS_LEGACY: { source: 'reconcile', catch_all: true, next_action: 'Controller: migrate the old classes with the patch from reconcile --json' },
  RELEASE_UPDATE_FAILED: { source: 'reconcile', catch_all: true, next_action: 'Controller: a release data update the sweep runs by itself failed on this document; read why, fix the document on the owner\'s word if it needs it, and the next pass runs the update again' },
  // The programme's open tasks that have no queue number, or share one (programme-queue-numbers.cjs): the controller's
  // to settle, never the owner's, so it is a work-queue finding and is never disposed.
  QUEUE_NUMBER_DUE: { source: 'reconcile', queue: true, no_dispose: true, next_action: 'Controller: give each task named its own queue number now, 1 first, with the number command: work is taken by it, and a task with none is never picked' },
  DEPENDENCY_CYCLE: { source: 'reconcile', catch_all: true, next_action: 'Controller: these queued tasks each wait for another in a loop, so their `after` is ignored; remove the `after` entry that is wrong with update-parent' },
  DUPLICATE_HIERARCHY: { source: 'reconcile', catch_all: true, next_action: 'Controller: decide which registered parent owns the issue; nothing was moved' },
  // Drift: part of the programme fell behind its state with nothing to fix it (programme-drift.cjs).
  CHILD_NOT_NATIVE: { source: 'reconcile', catch_all: true, next_action: 'Controller: an open task PR names this closed issue, but it is not under the programme parent; attach it natively, mark it outside the programme, or dispose with a reason' },
  BLOCKS_MISSING: { source: 'reconcile', catch_all: true, next_action: 'Controller: this open task page has no generated blocks and nothing redraws it; run refresh, and if it stays, check what holds the page' },
  BLOCK_BEHIND: { source: 'reconcile', catch_all: true, next_action: 'Controller: this open task page shows an older state than the stored one and nothing redraws it; settle any effect left in flight (the pass report names it), then run refresh' },
  PR_NAV_MISSING: { source: 'reconcile', catch_all: true, next_action: 'Controller: this open task PR has no readable PATH block and nothing redraws it; repair or remove the broken markers on the PR page, then run refresh' },
  NEXT_ACTION_STALE: { source: 'reconcile', catch_all: true, on_blocker: 'ack', next_action: "Controller: something has happened on the task since its next action was set; set the next step with update --patch" },
  // Stale-work net rows read from the task pages and owner waits the pass already holds.
  OWNER_OK_CLOSE: { source: 'reconcile', net: true, no_dispose: true, next_action: 'Controller: the task\'s PR merged, its agent UAT PASSED, no gate is open and every DONE WHEN row is ticked, so only the owner\'s OK to close is left: put "reply ok to close" for it in your next ask to the owner and ack this finding, then close the task with its closing comment on the owner\'s OK' },
  PAGE_SHAPE: { source: 'reconcile', net: true, next_action: 'Controller: this task page lacks a fixed part (the detail names it). Write PROBLEM, FIX, IF WE SKIP, DONE WHEN rows and a `Nearest child:` line from the task\'s own words, mark what nobody wrote as `Not written yet.` and ask the owner; new tasks are filed with the file command of the reconciler' },
  POLISH_CAP: { source: 'reconcile', net: true, no_dispose: true, next_action: 'Controller: the polish task is full (8 rows) or over its cap (more rows, or more than one polish task open): ship it as one PR and open a fresh one, or move rows out until it is under the cap and only one polish task is open' },
  ROWS_UNTICKED: { source: 'reconcile', queue: true, on_blocker: 'dispose', next_action: 'Controller: check each named row is what its merged PR built (ids with no row number can move), then tick it, or mark it `(part)` in the PR body if unfinished; if ids moved or it has no rows line, add a parent-series record comment on the task naming the PR with `Rows #<task>: <row ids>` or `: none`' },
  // At once: a row is listed only after a day with no check, so a list that waited again would name a wait every second day.
  ROWS_UNCHECKED: { source: 'reconcile', net: true, callout_now: true, no_dispose: true, next_action: 'Controller: check each open row named here against what really happened (an email, a decision, a live step), then tick it, reword it, or confirm it with row-write --confirm <rows> --waits <build|person|reply|date|live> --reason <why>; one waiting to be built is confirmed once, one waiting on a date with --due <that day>, and any other comes back each day until it is settled' },
  CLOSED_ROWS_UNTICKED: { source: 'reconcile', net: true, no_dispose: true, dispose_before_governance: true, next_action: 'Controller: this task closed as completed with a DONE WHEN or ROWS checkbox row unticked: tick each row its merged PRs delivered, tick a row moved to another task with where it went (moved to #n), or reopen the task for the rest. It resolves once every row is ticked. One closed before governance was turned on here is never reopened by the sweep, and `attention` shows its own step' },
  LIMIT_NOT_HOLDING: { source: 'reconcile', net: true, next_action: 'Controller: an entry under ACCEPTED KNOWN LIMITS on this task page does not hold (the detail names its line and why), so it counts as an open row and the task cannot close: fix its `Approved:` record link or `Doc:` line, get the owner\'s record for it, or turn it back into a row. It resolves once every entry holds' },
  ROWS_CLAIM: { source: 'reconcile', net: true, next_action: 'Controller: a PR claims a row of this task that it does not have or that is dropped, or merged claiming a row its newest G2 verdict does not list. Have its builder fix the Rows line, or settle the row with a record line on the task. It resolves once the claims read clean' },
  FREEZE_HELD: { source: 'reconcile', net: true, next_action: 'Controller: a day after this task closed its page is not frozen, for the reason the finding names. Clear that reason (close the gate, record the UAT, add a Plan in short paragraph to the closing story), and the next pass freezes it' },
  ROWS_LOST: { source: 'reconcile', queue: true, next_action: 'Controller: this page shows rows its state does not hold (a lost or emptied store), so it is left as it is. Run rows --rebuild --issue <n> --controller --session <id> to set them back from the page' },
  ROWS_EDITED: { source: 'reconcile', catch_all: true, next_action: 'Controller: the rows table on this page was edited by hand and was drawn again from the state. Change rows only with the rows command, then dispose of this finding' },
  DONE_WHEN_ROWS_MISSING: { source: 'reconcile', net: true, no_dispose: true, next_action: 'Controller: this open task page has no DONE WHEN checkbox rows, so the programme graph shows no Progress count for it. Plain or numbered rows: convert them with the done-when-rows command, --issue <n> --apply (dry run first, without --apply). No DONE WHEN, or no list rows: write the rows the task must meet as `- [ ]` checkboxes under a `## DONE WHEN` heading. It resolves once the page has one' },
  // One per gate assignment (kind = its assignment ID) left open after its merge (programme-landed-gates.cjs).
  GATE_LEFT_OPEN: { source: 'reconcile', net: true, next_action: 'Controller: this gate\'s pull request merged and its session is closed, but no pass could retire it, for the reason the finding names. For a review (G2) with a PASS that counts there, record its return (return --record, naming this assignment and the head the PASS names) and consume it as ACCEPT; otherwise, or for a builder (G1), end it with interrupt --reason <why>' },
  // One per finished gate assignment (kind = its assignment ID) whose host session is still open.
  CLOSE_DUE: { source: 'reconcile', net: true, no_dispose: true, next_action: 'Controller: check the gate\'s report is in the evidence store, archive its session with its host\'s archive action (HOST-CONTRACT 10; never your own session), then run gate-session --issue <n> --assignment <id> --closed; or acknowledge it with why it stays open' },
  // An open pull request no task in progress owns (openPrRows); the issue slot holds its number, and
  // kind `store` marks one in the evidence store. One of the two per pull request: red wins over age.
  PR_UNOWNED: { source: 'reconcile', net: true, no_dispose: true, ack_max_hours: 24, next_action: 'Controller: today, land this open pull request (a train, or the owner\'s merge), hand it to the task that acts on it (its `Refs` line, or update --patch), or close it with a closing comment on the owner\'s OK (an evidence-store one needs no OK); else ack with the next step, at most 24 hours ahead' },
  PR_RED_UNOWNED: { source: 'reconcile', net: true, no_dispose: true, ack_max_hours: 24, next_action: 'Controller: read the failing job attention names under Open PRs (gh pr checks <n>) and put its cause in the ack, then fix it or rerun every job of that run, never `--failed`' },
  // A bot's pull request (the shard timings refresh, a review notice; not a dependency update,
  // which its own workflow lands) that no task owns, raised on the first sweep that sees it. A review notice
  // (reviewNotice) never lands, and is quiet while an open task row names it (#1808 row 164).
  BOT_PR_OPEN: { source: 'reconcile', net: true, no_dispose: true, callout_now: true, ack_max_hours: 24, next_action: 'Controller: today, read how its body opens. A review notice ("This PR is a review notification only") is never brought up to date or merged: review what it names and record the reviews, or give each review a row that names the pull request on the task that does it; it closes itself once all are recorded. For any other, run `node <Toolkit>/repo/scripts/toolkit-merge-train.cjs find --pr <n> --out <file>`: when it can land (a scripted carry the auto-merge check accepts), bring it up to date with main (`gh pr update-branch <n>`), and once green run `node <Toolkit>/repo/scripts/toolkit-auto-merge-eligible.cjs --base origin/<default branch> --head <its full head> --body-file <file holding its body>` alone and land it only on exit 0, with one notice after (on exit 2 do what it names and run the check again); else hand it to the task that acts on it (its `Refs` line) today' },
  // A dependency update (DEPENDENCY_BOTS) that no task owns and that auto-merge is not landing (row 11,
  // INT-TK421-1504): the merged programme file leaves Dependabot off, or it is patch-minor and the pull
  // request is still not armed an hour after it opened (its workflow left it for the owner with one
  // comment). Raised on the first sweep that sees it, once readers know the code (readersReady).
  DEPENDENCY_PR_OWNER: { source: 'reconcile', net: true, no_dispose: true, callout_now: true, ack_max_hours: 24, next_action: 'Controller: this turn, post this dependency update\'s merge summary and run its merge, so Toolkit\'s merge card asks the owner (auto-merge does not cover it: Dependabot is off, or its workflow left it for the owner with one comment saying why); a train, a carry or task auto-merge never lands one. Or close it with a closing comment on the owner\'s OK' },
  // A pull request ready to land (a G2 PASS for its head, required checks green) that no train holds
  // while a landing is in flight (an open train, or main's required checks running), at that head.
  // Act-only (owner decision of 30 Nov 2026): on the work queue, so it takes no acknowledgement; it clears
  // when the pull request boards, or once disposed with the recorded reason it cannot (its own review
  // failed, or the owner said hold).
  TRAIN_BOARD_DUE: { source: 'reconcile', queue: true, callout_now: true, next_action: 'Controller: board it this turn (`node <Toolkit>/repo/scripts/toolkit-merge-train.cjs find --pr <n> --out <file>`): it joins the last train (`join`) or starts the next behind it, never waiting for its own bump and CI. If it cannot board (review failed, owner hold), dispose it with that reason' },
  // A builder's READY return is recorded at a head and no review is assigned or started for it (row 10,
  // INT-TK421-1449): act-only, on the work queue; it clears once a G2 is assigned or a verdict names that
  // head, or by a dispose with the reason it cannot be reviewed yet.
  REVIEW_DUE: { source: 'reconcile', queue: true, callout_now: true, next_action: 'Controller: this turn, assign the G2 review for the head the builder returned READY (`assign --role G2`), then start it or send the reviewer parked with the builder its go-ahead; only when it cannot be reviewed yet (the owner said hold, or a fix is on its way), dispose it with that reason' },
  // A merge waiting for the owner's card while work could go on: a free lane and an unblocked queued
  // task, or a task waiting on that pull request's task with no live gate (diffMergeWait).
  MERGE_WAIT_IDLE: { source: 'reconcile', net: true, no_dispose: true, callout_now: true, ack_max_hours: 24, next_action: 'Controller: a merge waiting for the owner\'s card holds nothing. This turn, start the named task\'s gate stacked on that pull request\'s branch (its PR targets that branch and is retargeted to main once it lands); while every lane is in use (the turn-end check says so), start it when a lane frees. Ack it only for a deliberate pause, such as the usage pace, with the reason' },
  // A pull request ready to land while main is free and nothing is landing (landing-route.cjs): one
  // ready merges alone, two or more go as one train. Act-only, like TRAIN_BOARD_DUE.
  LAND_DUE: { source: 'reconcile', queue: true, callout_now: true, next_action: 'Controller: land it this turn (`node <Toolkit>/repo/scripts/toolkit-merge-train.cjs find --pr <n> --out <file>`): one alone (auto-merge: `toolkit-auto-merge-eligible.cjs` exit 0 at its head; on exit 2 fix it, run the check again; else merge card), 2+ as a train. If not, dispose it with that reason' },
  // The default branch's head with a required check (every check when none is required) failed, read
  // from the boarding read: the backstop for a landing whose landed check (toolkit-landed-check.cjs) was
  // missed, a lone merge or a merge outside a train (5 Dec 2026: main went red after a lone merge and
  // another pull request merged on top unseen). Bound to main's head, no issue; it clears once main's head
  // checks stop failing. Raised only once readers know the code (readersReady).
  MAIN_RED: { source: 'reconcile', net: true, no_dispose: true, callout_now: true, ack_max_hours: 24, next_action: 'Controller: main is red at its head (the detail names the failing jobs). This turn, read why (gh run list --commit <head>, then gh run view <run> --log-failed), fix main or revert the change that broke it, and land nothing else on it until it is green; it clears once main\'s head checks stop failing' },
  // inventory source: open issues and registered parents.
  NEEDS_PLACEMENT: { source: 'inventory', catch_all: true, next_action: 'Controller: place the issue under a registered parent, or mark it programme:outside' },
  CLOSED_PARENT_OPEN_CHILD: { source: 'inventory', net: true, next_action: 'Controller: reopen the parent, or move or close its open descendants' },
  INVENTORY_INCOMPLETE: { source: 'inventory', catch_all: true, next_action: 'Controller: run programme.cjs attention --refresh again; this run could not read every open issue' },
  ATTENTION_FULL: { source: 'inventory', catch_all: true, no_dispose: true, next_action: 'Controller: answer the other open findings; no new one is recorded until fewer than 500 are open' },
});
// Work-queue findings: a task on the programme graph that needs the controller's next step. They are
// answered by acting (a lane, a state change, a close) or disposed with a reason, never acknowledged;
// they list first, and a disposed one resolves when its condition clears so a later stall is new.
// A code joins it with `queue: true` in its FINDING_CODES row.
const WORK_QUEUE_CODES = new Set(Object.keys(FINDING_CODES).filter(code => FINDING_CODES[code].queue === true));
// A work-queue finding's next step is read aloud to the controller each turn, so it stays short:
// the problems with a finding-code table (`codes`, FINDING_CODES shape), one line each; CI runs it on
// the real table.
const QUEUE_NEXT_ACTION_MAX = 300;
function findingCodeProblems(codes) {
  return Object.entries(codes).flatMap(([code, row]) => [
    ...(row.queue === true && String(row.next_action || '').length > QUEUE_NEXT_ACTION_MAX
      ? [`${code}: its next step is ${String(row.next_action).length} characters, over the ${QUEUE_NEXT_ACTION_MAX}-character limit for a work-queue finding`] : []),
    // A row outside the net says why in words; a net member has nothing to be exempt from.
    ...(row.net_exempt !== undefined && (typeof row.net_exempt !== 'string' || !row.net_exempt.trim() || row.net === true || row.catch_all === true)
      ? [`${code}: net_exempt is the reason a code stays outside the net, so it is text and never on a net or catch_all row`] : []),
  ]);
}
// Readers first (INT-TK421-1521): a new finding code or key is written only once the binding's
// min_toolkit reaches the Toolkit whose readers know it (programme-readers.cjs).
// Codes a newer Toolkit removed, each with its old source. A stored parent may still hold such a
// finding: it reads (validateAttention), never counts or lists as open (openFindings), and the
// parent's next write drops it (dropRetiredFindings). Remove a code here once no governed store holds it.
const RETIRED_FINDING_CODES = Object.freeze({ BATCH_NEXT: 'reconcile', QUEUED_BUT_MOVING: 'reconcile', CHILD_NO_NEAREST: 'reconcile', ORDER_TIE: 'reconcile' });
function dropRetiredFindings(doc) {
  if (Array.isArray(doc?.attention) && doc.attention.some(entry => Object.hasOwn(RETIRED_FINDING_CODES, entry?.code))) {
    doc.attention = doc.attention.filter(entry => !Object.hasOwn(RETIRED_FINDING_CODES, entry?.code));
  }
  return doc;
}
// The stale-work net: rows marked `net: true` or `catch_all: true`, and every work-queue code.
const NET_CODES = new Set(Object.keys(FINDING_CODES).filter(code => FINDING_CODES[code].net === true || FINDING_CODES[code].catch_all === true || WORK_QUEUE_CODES.has(code)));
// A net finding new for this long, or acknowledged past its due time, is called out to the controller;
// a catch-all member after CATCH_ALL_HOURS.
const NET_CALLOUT_HOURS = 4;
const CATCH_ALL_HOURS = 24;
// A task opened within this many days with no `Nearest child:` line raises PAGE_SHAPE; older
// tasks are left alone, so turning the check on does not flag every old task at once.
const NEAREST_WINDOW_DAYS = 7;
// PRs merged from this day on need their rows line (the day the PR-body check shipped), so turning
// ROWS_UNTICKED's new meaning on flags no PR merged before it.
const ROWS_LINE_SINCE = Date.parse('2026-12-01T00:00:00Z');
// The fixed page parts are checked for tasks opened on or after the day the check shipped, so turning
// it on flags no old page; the one-time clean-up brings those into shape, and its last slice removes
// this date (the #1540 plan, S7).
const PAGE_SHAPE_SINCE = Date.parse('2026-12-01T00:00:00Z');

// What PAGE_SHAPE names for an open task page: its missing parts when it was opened on or after
// PAGE_SHAPE_SINCE, else only a missing `Nearest child:` line within NEAREST_WINDOW_DAYS of opening.
function pageShapeProblems(body, created, now) {
  if (!Number.isFinite(created)) return [];
  const shape = require('./programme-task-shape.cjs');
  if (created >= PAGE_SHAPE_SINCE) return shape.shapeProblems(body);
  return now - created < NEAREST_WINDOW_DAYS * 24 * HOUR_MS && !shape.hasNearest(body) ? ['no `Nearest child:` line'] : [];
}
// Codes whose finding ID also carries a kind, and the kinds each accepts: a closing finding's pr or
// issue, a close-due finding's assignment ID, an unowned pull request's `store` (or none), an aged
// wait's whole days (`2d`), so each further day of the same wait is a new finding. Every other code
// carries no kind. The one rule for a finding on the list and for its answer kept off it (kindFits); a code
// that is not text carries no kind either. The parent schema's attention item states the same rule.
const WAIT_DAYS = /^[1-9][0-9]{0,3}d$/;
const KIND_RULES = {
  CLOSING_COMMENT_MISSING: kind => ['pr', 'issue'].includes(kind),
  CLOSE_DUE: kind => ASSIGNMENT_ID.test(String(kind ?? '')),
  GATE_LEFT_OPEN: kind => ASSIGNMENT_ID.test(String(kind ?? '')),
  PR_UNOWNED: kind => kind === undefined || kind === 'store',
  WAIT_AGED: kind => WAIT_DAYS.test(String(kind ?? '')),
};
const KIND_CODES = new Set(Object.keys(KIND_RULES));
const kindFits = (code, kind) => (typeof code === 'string' && Object.hasOwn(KIND_RULES, code) ? KIND_RULES[code](kind) : kind === undefined);
// The open-pull-request findings, and the age from which an unowned one is raised.
const OPEN_PR_CODES = new Set(['PR_UNOWNED', 'PR_RED_UNOWNED', 'BOT_PR_OPEN', 'DEPENDENCY_PR_OWNER', 'TRAIN_BOARD_DUE', 'LAND_DUE']);
// The landing findings, raised from the boarding read (boardingOf).
const LANDING_CODES = new Set(['TRAIN_BOARD_DUE', 'LAND_DUE']);
// Main red at its head (boardingOf main_red): decided only by a pass that read the boarding facts.
const PR_UNOWNED_HOURS = 24;
// How a finding's kind and number read after its code in a line of text. A store pull request has no
// `#`, so its number never links to a task here.
function refText(entry) {
  if (OPEN_PR_CODES.has(entry.code)) return entry.kind === 'store' ? ` store PR ${entry.issue}` : ` PR #${entry.issue}`;
  const kind = entry.kind === 'pr' ? ' PR' : entry.kind === 'issue' ? ' issue' : entry.kind ? ` ${entry.kind}` : '';
  return `${kind}${entry.issue ? ` #${entry.issue}` : ''}`;
}
// Findings with no issue of their own.
const ISSUELESS_CODES = new Set(['INVENTORY_INCOMPLETE', 'ATTENTION_FULL', 'MAIN_RED']);
const ATTENTION_NOTE_LIMIT = 200;
// An acknowledgement is a promise with a deadline: it names the next step (kept with the dispose
// reasons in `private.attention_notes`) and a due time, at most 24 hours ahead, so a step still waiting
// takes a fresh ack each day (#1390's READY_TO_CLOSE sat three days behind acks due days ahead). Past
// due the finding is new again and counts as waiting on the owner at once. An acknowledged entry from
// before due times existed, or stored with a later due, falls due 24 hours after its last change.
const ACK_DUE_HOURS = 24;
const ACK_DUE_MAX_HOURS = 24;
// An ack whose next step is the owner's (ack --owner) keeps its note as "Owner: <step>"; the turn-end
// owed check lists it once for the owner's Needs-you list.
const OWNER_NOTE = 'Owner: ';
// The Waiting on cell of a task whose close is handed to the owner (closesHanded).
const OWNER_CLOSE = 'Owner: OK to close';
const ownerNext = note => typeof note === 'string' && note.startsWith(OWNER_NOTE) && note.length > OWNER_NOTE.length ? note.slice(OWNER_NOTE.length) : null;
// The tasks whose close the controller handed to the owner (ack --owner on READY_TO_CLOSE), past its due time
// too, when asking again is due; a later merge is a new finding, with no due time, and the controller's again.
function closesHanded(parent) {
  const notes = parent?.private?.attention_notes || {};
  return new Set((parent?.attention || []).filter(entry => entry.code === 'READY_TO_CLOSE' && OPEN_FINDING_STATES.includes(entry.state)
    && (entry.state === 'acknowledged' || entry.due) && ownerNext(notes[entry.id])).map(entry => entry.issue));
}
const HOUR_MS = 60 * 60 * 1000;
// A due time is full ISO 8601 with Z or an offset, so text without a zone is never read as local time.
const DUE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/;
const BODY_SECTION_KINDS = ['CURRENT', 'STATE', 'CONTEXT', 'TRACE', 'NAV', 'hand_written'];
const SIZE_CODES = ['BODY_TOO_LARGE', 'BODY_NEAR_LIMIT', 'BODY_OVER_BUDGET'];
// One-time findings about a task that need nothing more once the task is closed (planAttention).
const FINISHED_TASK_CODES = new Set(['CHILD_ADDED', 'STALE_ASSIGNMENT', 'JOURNAL_ERROR']);
// Page budgets in characters, checked by the run itself: well under GitHub's limit, so a page stays
// quick to read. Over budget the page is still written and BODY_OVER_BUDGET names its largest parts.
const PAGE_BUDGETS = Object.freeze({ parent: 10000, child: 4000, pr: 3000 });
// BODY_OVER_BUDGET is raised only at 5 per cent over (parent 500, task 200, PR 150 characters), so a
// page a few characters over raises nothing; the hard-limit codes keep their own thresholds.
const budgetMargin = budget => Math.ceil(budget / 20);
// A task page's budget counts what a reader sees (`seen`): marker lines, one-line hidden comments and
// hand-written top-level folds below AGENT CONTEXT (`<details>` to `</details>`) are left out. Text
// above AGENT CONTEXT counts in full, folded or not, so a page cannot hide its task. The parent and PR
// pages count every character, as toolkit-pr-body.cjs does.
function pageBudgetFinding(number, body, budget, { seen = false } = {}) {
  const counted = seen ? seenText(body).length : body.length;
  return counted < budget + budgetMargin(budget) ? null
    : { code: 'BODY_OVER_BUDGET', issue: number, diagnostics: bodySizeDiagnostics(body, budget), detail: `The page is ${counted} characters${seen ? ' as a reader sees it' : ''}, over its ${budget}-character budget` };
}

// The text of a task page a reader sees (see pageBudgetFinding).
function seenText(body) {
  const text = String(body || '').replace(/\r\n?/g, '\n');
  // A line that is one whole hidden comment (a marker line too). Only the count reads it; nothing is
  // removed from a page.
  const marker = line => {
    const trimmed = line.trim();
    return trimmed.length >= 7 && trimmed.startsWith('<!--') && trimmed.endsWith('-->') && !trimmed.slice(4, -3).includes('-->');
  };
  const traceEnd = text.search(new RegExp(`^<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:END ${TRACE_BLOCK_NAME}\\b[^\\n]*$`, 'm'));
  const above = traceEnd < 0 ? text : text.slice(0, traceEnd);
  const below = traceEnd < 0 ? '' : text.slice(traceEnd).replace(/^<details>[\s\S]*?^<\/details>[ \t]*$/gm, '');
  return `${above}${below}`.split('\n').filter(line => !marker(line)).join('\n');
}
const PAGE_CODES = SIZE_CODES;
const BODY_SECTION_LIMIT = 5;
// One pass budget per mode. A scheduled pass (the hourly sweep, on GitHub or on a computer) has
// about an hour: it is killed KILL_SLACK_MS after its budget and its job stopped JOB_SLACK_MS later,
// still before the next hourly start. The refresh a session starts after its own GitHub write keeps
// ten minutes, so it never holds the programme lock for long.
const KILL_SLACK_MS = 5 * 60 * 1000;
const JOB_SLACK_MS = 3 * 60 * 1000;
const PASS_BUDGETS = Object.freeze(Object.fromEntries(Object.entries({ scheduled: 50, 'after-write': 10 }).map(([mode, minutes]) => {
  const budgetMs = minutes * 60 * 1000;
  return [mode, Object.freeze({ budgetMs, killMs: budgetMs + KILL_SLACK_MS, jobTimeoutMs: budgetMs + KILL_SLACK_MS + JOB_SLACK_MS })];
})));
const REFRESH_BUDGET_MS = PASS_BUDGETS['after-write'].budgetMs;
const PAGE_RESERVE_MS = 3 * 60 * 1000;
const END_RESERVE_MS = 60 * 1000;
// Stop the queue two minutes before the budget ends: one minute to settle intents and record the
// stop, then one for CURRENT. The kill five minutes after the budget leaves slack for requests
// already in flight; checks cannot cancel such a request.
const QUEUE_RESERVE_MS = 2 * END_RESERVE_MS;
const AGAIN_RESERVE_MS = 6 * 60 * 1000;
// The programme page's drawings in one pass: the first, and one more each time a controller write lands
// in the short window between its write intent and its edit (the pass catches up on the newer stored
// documents). With two, writes in both windows of a pass kept the page skipped until a quiet pass; past
// this many the page is skipped (never drawn over) and the next pass draws it.
const PAGE_DRAWINGS = 3;
// Task pages re-laid (hand-written text moved, with a saved copy each) in one pass.
const MAX_RELAYS_PER_PASS = 10;
// A started task (shown NOW) with no moving PR, no live gate session and no holder counts as idle once its
// state document and its comments have been still for this long.
const TASK_IDLE_HOURS = 6;
// A task whose PRs have all merged or closed needs its next step sooner: this long after the last change.
const TASK_MERGED_OPEN_HOURS = 1;
// A task whose sign-off is due, next up or on hold that has not changed for this long is WAIT_AGED, again each day.
const WAIT_AGED_HOURS = 24;
// Task handover files a refresh pass rewrites at most, after its state writes; and how long a file may
// stay out of step with its state before HANDOVER_STALE says so.
const HANDOVER_REWRITES_PER_PASS = 5;
const HANDOVER_STALE_HOURS = 2;
// A review assigned at its go-ahead binds within minutes (its session journals at once); a G2 assignment
// still unbound this long after it was issued was never sent its go-ahead, so its READY is owed a review again.
const REVIEW_BIND_HOURS = 1;
// Journal folders read in one GraphQL request for the board's status rule (StateStore.journalTimes).
const JOURNAL_FOLDERS_PER_READ = 20;
// Tasks a sweep reads in one GraphQL request (taskFacts): each with its issue facts, newest hundred
// comments and blockers. Twenty keeps one answer to about half a megabyte on a busy board.
const TASK_FACTS_PER_READ = 20;
// The most requests one read ahead may spend paging back through long threads (a hundred comments each,
// so two for each of its twenty tasks at three hundred comments). It spends only what fits above the
// reserve, so its whole cost is known before it starts; a thread past that is read with its task.
const READ_AHEAD_PAGE_BACKS = 40;
// A merged task the controller keeps open on purpose comes back to the work queue once nothing has worked
// it for this long. The mark says why the task is not closed, not why nothing works it: with no lane it
// is an idle task, so it gets the idle window. A longer planned wait is a dispose with a reason, which
// holds while the task stays still.
const KEPT_OPEN_IDLE_HOURS = TASK_IDLE_HOURS;
// An open PR with no update (push, comment, review or edit) for this long no longer counts as moving its task.
const PR_STALE_HOURS = 24;
// A task behind a blocker (a moving native one, or one its state lists) is left off the work queue only
// while it changed in this many days.
const BLOCKED_SKIP_DAYS = 7;
const PASS_PHASES = ['planning', 'state', 'page', 'links', 'order', 'pr_links', 'task_pages', 'lifecycle', 'closing', 'unknown'];

function validatePassDiagnostics(errors, value, at) {
  check(errors, isObject(value), `${at} must be an object`);
  if (!isObject(value)) return;
  checkShape(errors, value, { all: ['cause', 'phase', 'done', 'total', 'started_at'] }, at);
  check(errors, ['time_limit', 'interrupted'].includes(value.cause), `${at}.cause must be time_limit or interrupted`);
  check(errors, PASS_PHASES.includes(value.phase), `${at}.phase must be a known pass phase`);
  check(errors, Number.isSafeInteger(value.done) && value.done >= 0, `${at}.done must be a bounded whole number`);
  check(errors, Number.isSafeInteger(value.total) && value.total >= value.done, `${at}.total must be a bounded whole number at least done`);
  check(errors, typeof value.started_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value.started_at)
    && Number.isFinite(Date.parse(value.started_at)), `${at}.started_at must be a UTC date and time`);
}

// One clock and deadline for all passes in a refresh process. Progress is supplied by the lock
// owner; direct callers can inject the same clock without writing a local progress file. `endsBy`
// is when the process is killed at the latest: the sweep lease never outlasts it.
class RefreshBudget {
  constructor({ nowMs = Date.now, budgetMs = REFRESH_BUDGET_MS, progress = null } = {}) {
    this.nowMs = nowMs;
    this.start = nowMs();
    this.started_at = new Date(this.start).toISOString();
    this.deadline = this.start + budgetMs;
    this.endsBy = this.deadline + KILL_SLACK_MS;
    this.progress = progress;
    this.phase = 'planning'; this.done = 0; this.total = 0;
    this.stopped = null;
  }
  left() { return this.deadline - this.nowMs(); }
  phaseAt(phase, total = 0) {
    this.phase = phase; this.done = 0; this.total = total;
    this.metrics?.phaseAt(phase);
    this.progress?.write(this.snapshot());
  }
  tick() {
    this.done++; this.total = Math.max(this.total, this.done);
    if (this.done % 10 === 0) this.progress?.write(this.snapshot());
  }
  snapshot(cause = 'interrupted') {
    return { cause, phase: this.phase, done: this.done, total: this.total, started_at: this.started_at };
  }
  stop(reserve = QUEUE_RESERVE_MS) {
    if (!this.stopped && this.left() < reserve) this.stopped = this.snapshot('time_limit');
    return Boolean(this.stopped);
  }
  planning() {
    if (this.stop(0)) throw new ProgrammeError('PASS_STOPPED', 'The planning time budget was reached.');
    this.tick();
  }
}

// Disjoint UTF-16 spans, including managed markers and all formatting, in the same units as
// projectBody's length check. Headings only delimit hand-written spans; no heading text is kept.
function bodySizeDiagnostics(body, threshold) {
  const managed = BODY_SECTION_KINDS.filter(kind => kind !== 'hand_written')
    .map(kind => ({ kind, block: findStateBlock(body, kind).block })).filter(part => part.block)
    .sort((a, b) => a.block.start - b.block.start);
  const sections = [];
  let section = 0;
  const handwritten = (start, end) => {
    const cuts = [start, ...[...body.slice(start, end).matchAll(/^#{1,6}[ \t]+/gm)].map(match => start + match.index).filter(at => at > start), end];
    for (let i = 1; i < cuts.length; i += 1) if (cuts[i] > cuts[i - 1]) sections.push({ kind: 'hand_written', section: ++section, size: cuts[i] - cuts[i - 1] });
  };
  let offset = 0;
  for (const { kind, block } of managed) {
    handwritten(offset, block.start);
    sections.push({ kind, section: 0, size: block.end - block.start });
    offset = block.end;
  }
  handwritten(offset, body.length);
  const largest = sections.sort((a, b) => b.size - a.size).slice(0, BODY_SECTION_LIMIT);
  return { projected_total: body.length, threshold, required_reduction: Math.max(0, body.length - threshold + 1),
    largest_sections: largest, remainder: body.length - largest.reduce((sum, part) => sum + part.size, 0) };
}

function validateBodyDiagnostics(errors, value, at) {
  check(errors, isObject(value), `${at} must be an object`);
  if (!isObject(value)) return;
  checkShape(errors, value, { all: ['projected_total', 'threshold', 'required_reduction', 'largest_sections', 'remainder'] }, at);
  const numeric = number => Number.isSafeInteger(number) && number >= 0;
  for (const key of ['projected_total', 'threshold', 'required_reduction', 'remainder']) check(errors, numeric(value[key]), `${at}.${key} must be a bounded whole number`);
  check(errors, value.threshold > 0, `${at}.threshold must be positive`);
  check(errors, value.required_reduction === Math.max(0, value.projected_total - value.threshold + 1), `${at}.required_reduction must match the strict threshold`);
  const parts = Array.isArray(value.largest_sections) ? value.largest_sections : [];
  check(errors, Array.isArray(value.largest_sections) && parts.length > 0 && parts.length <= BODY_SECTION_LIMIT, `${at}.largest_sections must have 1 to ${BODY_SECTION_LIMIT} spans`);
  const identities = new Set();
  for (const part of parts) {
    check(errors, isObject(part), `${at} section must be an object`);
    if (!isObject(part)) continue;
    checkShape(errors, part, { all: ['kind', 'section', 'size'] }, at);
    check(errors, BODY_SECTION_KINDS.includes(part.kind), `${at} section kind must be fixed`);
    check(errors, numeric(part.section) && (part.kind === 'hand_written' ? part.section > 0 : part.section === 0), `${at} section number must match its kind`);
    check(errors, numeric(part.size) && part.size > 0, `${at} section size must be positive and bounded`);
    const id = `${part.kind}:${part.section}`;
    check(errors, !identities.has(id), `${at} spans must be disjoint`);
    identities.add(id);
  }
  check(errors, parts.reduce((sum, part) => sum + (part?.size || 0), value.remainder) === value.projected_total, `${at} section sizes and remainder must sum exactly`);
}

function findingId(source, code, issue, head = '', kind = null) {
  return sha256(`${source}|${code}|${issue ?? ''}|${head || ''}${kind ? `|${kind}` : ''}`).slice(0, 12);
}

// Readers first (INT-TK421-1521): a finding whose code this Toolkit does not know, written by a newer
// one, is read when it is well formed (code shape, a known source, the usual fields, a short kind, its
// own id), shown by its code, and never resolved, rewritten or dropped here (foldAttention,
// expireAcknowledged, boundAttention); only a newer Toolkit answers it.
const UNKNOWN_CODE = /^[A-Z][A-Z0-9_]{2,40}$/;
const FINDING_SOURCES = Object.freeze([...new Set(Object.values(FINDING_CODES).map(row => row.source))]);
const NEWER_TOOLKIT = 'it was written by a newer Toolkit: refresh Toolkit (setup toolkit) on this computer';
function unknownFinding(entry) {
  return Boolean(entry) && !Object.hasOwn(FINDING_CODES, entry.code) && !Object.hasOwn(RETIRED_FINDING_CODES, entry.code);
}

function validateAttention(errors, attention) {
  if (attention === undefined) return;
  check(errors, Array.isArray(attention) && attention.length <= ATTENTION_LIMIT + ATTENTION_KEEP, `attention must be a list of at most ${ATTENTION_LIMIT + ATTENTION_KEEP}`);
  const ids = new Set();
  for (const [index, entry] of (Array.isArray(attention) ? attention : []).entries()) {
    const at = `attention[${index}]`;
    check(errors, isObject(entry), `${at} must be an object`);
    if (!isObject(entry)) continue;
    checkShape(errors, entry, 'finding', at);
    if (unknownFinding(entry)) {
      validateUnknownFinding(errors, entry, at, ids);
      continue;
    }
    const known = Object.hasOwn(FINDING_CODES, entry.code) ? FINDING_CODES[entry.code] : { source: RETIRED_FINDING_CODES[entry.code] };
    if (SIZE_CODES.includes(entry.code)) validateBodyDiagnostics(errors, entry.diagnostics, `${at}.diagnostics`);
    else if (entry.code === 'ARCHIVE_COMMENT_UNTRUSTED') {
      checkShape(errors, entry.diagnostics, { all: ['reason', 'copy'], optional: ['copy'] }, `${at}.diagnostics`);
      check(errors, isObject(entry.diagnostics) && ['changed', 'foreign', 'missing', 'duplicate'].includes(entry.diagnostics.reason), `${at}.diagnostics must name a fixed archive trust failure`);
      if (isObject(entry.diagnostics) && entry.diagnostics.copy !== undefined) check(errors, /^[0-9a-f]{64}$/.test(String(entry.diagnostics.copy)), `${at}.diagnostics.copy must be the SHA-256 of a saved page copy`);
    }
    else if (entry.code === 'ARCHIVE_SECTION_UNSAFE') {
      checkShape(errors, entry.diagnostics, { all: ['reason'] }, `${at}.diagnostics`);
      check(errors, isObject(entry.diagnostics) && archiveTools().NOTE_REASONS.includes(entry.diagnostics.reason), `${at}.diagnostics must name a fixed Archive section reason`);
    }
    else if (entry.code === 'PASS_STOPPED') validatePassDiagnostics(errors, entry.diagnostics, `${at}.diagnostics`);
    else if (entry.code === 'SETUP_TASK_FILED') {
      if (entry.diagnostics !== undefined) {
        checkShape(errors, entry.diagnostics, { all: ['waits'] }, `${at}.diagnostics`);
        check(errors, isObject(entry.diagnostics) && SETTING_KEY.test(String(entry.diagnostics.waits)), `${at}.diagnostics.waits must be one setting key`);
      }
    }
    else if (entry.code === 'FREEZE_HELD') {
      if (entry.diagnostics !== undefined) validateHeldDiagnostics(errors, entry.diagnostics, `${at}.diagnostics`);
    }
    else if (entry.code === 'QUEUE_NUMBER_DUE') check(errors, queueNumbers.problemsValid(entry.diagnostics), `${at}.diagnostics must list the tasks with no queue number (missing) or a shared one (shared)`);
    else if (findingFacts().FACT_CODES.includes(entry.code)) check(errors, entry.diagnostics === undefined || findingFacts().factsValid(entry.code, entry.diagnostics), `${at}.diagnostics must be the facts ${entry.code} was raised for, in fixed fields`);
    else check(errors, entry.diagnostics === undefined, `${at}.diagnostics belongs only to page findings, PASS_STOPPED, SETUP_TASK_FILED, FREEZE_HELD, QUEUE_NUMBER_DUE or a finding that keeps its facts`);
    check(errors, entry.history === undefined || findingFacts().historyValid(entry.history), `${at}.history must say how often the finding was answered and what opened it again`);
    check(errors, Boolean(known) && entry.source === known.source, `${at}.source must be the code's source`);
    check(errors, ISSUELESS_CODES.has(entry.code) ? entry.issue === null : isInt(entry.issue, 1), `${at}.issue must be an issue number${ISSUELESS_CODES.has(entry.code) ? ' or null' : ''}`);
    check(errors, HEAD_BOUND_CODES.has(entry.code) ? optional(entry.head, isSha) : entry.head === null, `${at}.head must be a full 40-character SHA for a head-bound code, otherwise null`);
    check(errors, FINDING_STATES.includes(entry.state), `${at}.state must be ${FINDING_STATES.join(', ')}`);
    for (const field of ['first_seen', 'changed_at']) check(errors, isText(entry[field]) && !Number.isNaN(Date.parse(entry[field])), `${at}.${field} must be a date and time`);
    check(errors, kindFits(entry.code, entry.kind),
    `${at}.kind belongs to a closing finding (pr or issue), a close-due finding or a gate left open (its assignment ID), an unowned pull request in the evidence store (store) or an aged wait (its whole days, such as 2d)`);
    check(errors, entry.due === undefined || (isText(entry.due) && !Number.isNaN(Date.parse(entry.due))), `${at}.due must be a date and time`);
    check(errors, FINDING_ID.test(String(entry.id)) && entry.id === findingId(entry.source, entry.code, entry.issue, entry.head, entry.kind), `${at}.id must be the finding's own id`);
    check(errors, !ids.has(entry.id), `${at}.id is repeated`);
    ids.add(entry.id);
  }
}

// Why a page is not frozen (#1808 S6): fixed reason kinds, each once, and the open PR numbers exactly
// when `open_prs` is one of them; no free text.
function validateHeldDiagnostics(errors, value, at) {
  const { HELD_REASONS, HELD_PRS_LIMIT } = freezer();
  check(errors, isObject(value), `${at} must be an object`);
  checkShape(errors, value, { all: ['reasons', 'prs'], optional: ['prs'] }, at);
  const reasons = isObject(value) && Array.isArray(value.reasons) ? value.reasons : null;
  check(errors, Boolean(reasons) && reasons.length > 0 && new Set(reasons).size === reasons.length && reasons.every(kind => HELD_REASONS.includes(kind)), `${at}.reasons must list fixed FREEZE_HELD reasons, each once`);
  const prs = isObject(value) ? value.prs : undefined;
  check(errors, (prs !== undefined) === Boolean(reasons?.includes('open_prs')), `${at}.prs must list the open PRs exactly when open_prs is a reason`);
  if (prs !== undefined) check(errors, Array.isArray(prs) && prs.length > 0 && prs.length <= HELD_PRS_LIMIT && prs.every(number => isInt(number, 1)) && new Set(prs).size === prs.length, `${at}.prs must be 1 to ${HELD_PRS_LIMIT} distinct PR numbers`);
}

// A finding with a code this Toolkit does not know (unknownFinding): the shape every finding has, with
// any kind a short token, any head a full SHA and any diagnostics an object.
function validateUnknownFinding(errors, entry, at, ids) {
  check(errors, UNKNOWN_CODE.test(String(entry.code)), `${at}.code is not a finding code`);
  check(errors, FINDING_SOURCES.includes(entry.source), `${at}.source must be ${FINDING_SOURCES.join(' or ')}`);
  check(errors, entry.issue === null || isInt(entry.issue, 1), `${at}.issue must be an issue number or null`);
  check(errors, entry.head === null || isSha(entry.head), `${at}.head must be a full 40-character SHA or null`);
  check(errors, FINDING_STATES.includes(entry.state), `${at}.state must be ${FINDING_STATES.join(', ')}`);
  for (const field of ['first_seen', 'changed_at']) check(errors, isText(entry[field]) && !Number.isNaN(Date.parse(entry[field])), `${at}.${field} must be a date and time`);
  check(errors, entry.kind === undefined || ASSIGNMENT_ID.test(String(entry.kind)), `${at}.kind must be a short token`);
  check(errors, entry.diagnostics === undefined || isObject(entry.diagnostics), `${at}.diagnostics must be an object`);
  check(errors, entry.history === undefined || isObject(entry.history), `${at}.history must be an object`);
  check(errors, entry.due === undefined || (isText(entry.due) && !Number.isNaN(Date.parse(entry.due))), `${at}.due must be a date and time`);
  check(errors, FINDING_ID.test(String(entry.id)) && entry.id === findingId(entry.source, entry.code, entry.issue, entry.head, entry.kind), `${at}.id must be the finding's own id`);
  check(errors, !ids.has(entry.id), `${at}.id is repeated`);
  ids.add(entry.id);
}

// The kept answers (see ATTENTION_KEPT_LIMIT): each record under its own finding id. A record and a
// list entry may share an id (an older copy raised it again); the next write keeps one of them.
function validateKept(errors, kept) {
  if (kept === undefined) return;
  check(errors, isObject(kept) && Object.keys(kept).length <= ATTENTION_KEPT_LIMIT, `private.attention_kept must map at most ${ATTENTION_KEPT_LIMIT} finding IDs to kept answers`);
  for (const [id, record] of Object.entries(isObject(kept) ? kept : {})) {
    const at = `private.attention_kept.${id}`;
    check(errors, isObject(record) && Object.keys(record).every(key => KEPT_FIELDS.includes(key)), `${at} must be an object of ${KEPT_FIELDS.join(', ')}`);
    if (!isObject(record)) continue;
    if (unknownFinding(record)) {
      validateUnknownKept(errors, id, record, at);
      continue;
    }
    const source = findingSource(record.code);
    check(errors, Boolean(source), `${at}.code is not a known finding code`);
    check(errors, ISSUELESS_CODES.has(record.code) ? record.issue === null : isInt(record.issue, 1), `${at}.issue must be an issue number${ISSUELESS_CODES.has(record.code) ? ' or null' : ''}`);
    check(errors, record.head === undefined || (HEAD_BOUND_CODES.has(record.code) && isSha(record.head)), `${at}.head must be a full 40-character SHA of a head-bound code, or left out`);
    check(errors, kindFits(record.code, record.kind), `${at}.kind must match its code, as a finding's does`);
    check(errors, ['disposed', 'acknowledged'].includes(record.answer), `${at}.answer must be disposed or acknowledged`);
    check(errors, isText(record.at) && Number.isFinite(Date.parse(record.at)), `${at}.at must be a date and time`);
    check(errors, record.answer === 'acknowledged' ? isText(record.due) && Number.isFinite(Date.parse(record.due)) : record.due === undefined || (isText(record.due) && Number.isFinite(Date.parse(record.due))), `${at}.due must be a date and time${record.answer === 'acknowledged' ? '' : ', or left out'}`);
    check(errors, record.note === undefined || (isText(record.note) && record.note.length <= ATTENTION_NOTE_LIMIT), `${at}.note must be text of at most ${ATTENTION_NOTE_LIMIT} characters, or left out`);
    check(errors, record.history === undefined || findingFacts().historyValid(record.history), `${at}.history must be a finding's history`);
    if (record.diagnostics !== undefined) {
      check(errors, KEPT_FACT_CODES.includes(record.code), `${at}.diagnostics belong only to ${KEPT_FACT_CODES.join(' or ')}`);
      if (record.code === 'PASS_STOPPED') validatePassDiagnostics(errors, record.diagnostics, `${at}.diagnostics`);
      if (record.code === 'NEXT_ACTION_STALE') check(errors, findingFacts().factsValid(record.code, record.diagnostics), `${at}.diagnostics must be the facts of a stale next action`);
    }
    check(errors, FINDING_ID.test(id) && Boolean(source) && id === findingId(source, record.code, record.issue, record.head, record.kind), `${at} must be keyed by the finding's own id`);
  }
}

// A kept answer with a code this Toolkit does not know (readers first): the shape every kept answer has,
// with any kind a short token, any diagnostics an object, and its key its own id under a known source.
function validateUnknownKept(errors, id, record, at) {
  check(errors, UNKNOWN_CODE.test(String(record.code)), `${at}.code is not a finding code`);
  check(errors, record.issue === null || isInt(record.issue, 1), `${at}.issue must be an issue number or null`);
  check(errors, record.head === undefined || isSha(record.head), `${at}.head must be a full 40-character SHA, or left out`);
  check(errors, record.kind === undefined || ASSIGNMENT_ID.test(String(record.kind)), `${at}.kind must be a short token, or left out`);
  check(errors, ['disposed', 'acknowledged'].includes(record.answer), `${at}.answer must be disposed or acknowledged`);
  check(errors, isText(record.at) && Number.isFinite(Date.parse(record.at)), `${at}.at must be a date and time`);
  check(errors, record.due === undefined || (isText(record.due) && Number.isFinite(Date.parse(record.due))), `${at}.due must be a date and time, or left out`);
  check(errors, record.note === undefined || (isText(record.note) && record.note.length <= ATTENTION_NOTE_LIMIT), `${at}.note must be text of at most ${ATTENTION_NOTE_LIMIT} characters, or left out`);
  check(errors, record.diagnostics === undefined || isObject(record.diagnostics), `${at}.diagnostics must be an object`);
  check(errors, record.history === undefined || isObject(record.history), `${at}.history must be an object`);
  check(errors, Boolean(keptSource(id, record)), `${at} must be keyed by the finding's own id`);
}

// Codes whose report carries the time of the fact it reports (`fact_at`): the close a finding about a
// closed task or pull request sees, the merge READY_TO_CLOSE sees, the newest merge ROWS_UNTICKED names. A disposal made
// before that time is reopened.
const FACT_TIME_CODES = new Set(['CLOSED_WITHOUT_ACCEPTANCE', 'CHILD_STATE_CONFLICT', 'READY_TO_CLOSE', 'ROWS_UNTICKED', 'CLOSED_ROWS_UNTICKED', 'ROWS_UNCHECKED', 'CLOSING_COMMENT_MISSING', 'COMPLETED_PR_MISSING', 'FREEZE_HELD', 'PR_WITHOUT_TASK']);

// Codes the reconciler reports once, on the pass that first reads a journal; the next pass no longer
// sees them although nobody acted. The reconcile pass keeps such a finding open (`hold`) until it is
// answered or its condition is really gone (see Reconciler.oneTimeHolds).
const ONE_TIME_CODES = new Set(['RETURN_CAPTURED', 'JOURNAL_ERROR', 'JOURNAL_INVALID', 'STALE_ASSIGNMENT', 'CHILD_REOPENED', 'CHILD_ADDED', 'SETUP_TASK_FILED', 'ARCHIVE_COMMENT_UNTRUSTED', 'ROWS_EDITED', 'VISIBILITY_CHANGED']);

// A task governance setup filed under the parent: its body holds the weakness marker
// toolkit-governance-weakness.cjs writes, alone on its line, and optionally the setting that waits on
// it. Only those exact lines count; a quoted or altered marker is an ordinary task (CHILD_ADDED).
// The finding only calls the controller out: it changes no order, so a planted marker costs a callout.
const SETTING_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;
function setupTaskOf(issue) {
  const body = String(issue?.body || '');
  if (!isInt(issue?.number, 1) || !/^<!-- toolkit-weakness:[0-9a-f]{12} -->\r?$/m.test(body)) return null;
  const waits = /^<!-- toolkit-weakness-waits:([^\s>]{1,60}) -->\r?$/m.exec(body)?.[1];
  return { code: 'SETUP_TASK_FILED', issue: issue.number, ...(waits && SETTING_KEY.test(waits) ? { diagnostics: { waits } } : {}) };
}

// What a run saw, as findings: [{ code, issue, head? }]. Returns the next attention list, or the same
// list (===) when nothing changes, so an unchanged run writes nothing. A run that was not complete
// adds what it saw (an incomplete inventory sees only INVENTORY_INCOMPLETE) and resolves nothing.
// `hold` lists ids that stay open on this run although it did not see them. A parent document's
// list is written only through writeParentAttention, which folds its kept answers too.
function foldAttention(current, options) {
  const next = foldList(current, options);
  return next === current ? current || [] : boundAttention(next);
}

// Resolves `entry` at `now`. With `facts` (as foldList takes it) one nobody answered keeps its clock for a quick return.
function resolveFinding(entry, now, facts) {
  if (facts) findingFacts().noteResolved(entry);
  return Object.assign(entry, { state: 'resolved', changed_at: now });
}

// foldAttention without the bound: the next list, or `current` itself when nothing changes.
// `dropHeldReasons`: min_toolkit is below FREEZE_REASONS_READERS_SINCE, so no FREEZE_HELD keeps its reasons.
// `facts`: min_toolkit is at FINDING_FACTS_READERS_SINCE, so findings keep their facts and history
// (programme-finding-facts.cjs); false, neither is written and any stored goes, as an older copy here refuses it.
// `notes`: the same for the rows comments not counted, at NOT_COUNTED_READERS_SINCE.
function foldList(current, { source, seen = [], complete, now, hold = [], finished = [], dropHeldReasons = false, facts = false, notes = false }) {
  const list = Array.isArray(current) ? current.map(entry => ({ ...entry })) : [];
  const byId = new Map(list.map(entry => [entry.id, entry]));
  const seenIds = new Set();
  let changed = false;
  const open = () => list.filter(entry => OPEN_FINDING_STATES.includes(entry.state)).length;
  const add = (code, issue, head, since = null, diagnostics = null, kind = null, factAt = null, factPr = null) => {
    const id = findingId(FINDING_CODES[code].source, code, issue, head, kind);
    seenIds.add(id);
    const existing = byId.get(id);
    if (existing) {
      // A resolved finding that comes back is open again. A one-time code is a fresh event each time it
      // is reported, so it also reopens an answered entry. A report that carries the time of what it
      // reports (a journal's error) reopens nothing when that is no later than the entry's last change:
      // a journal that still shows an old error is not a new one, whether the entry was answered or
      // has resolved since.
      const fresh = !since || Number.isNaN(Date.parse(since)) || Date.parse(since) > Date.parse(existing.changed_at);
      const diagnosticsChanged = diagnostics && JSON.stringify(canonical(existing.diagnostics)) !== JSON.stringify(canonical(diagnostics));
      // Stop diagnostics identify the event. A different stop needs its own answer, while
      // re-reporting the same stop must not reopen an acknowledged or disposed entry.
      // An UNBLOCKED for blockers set after its last change (`since`, private.blockers_at) is a new event:
      // a disposed one opens again, and an open one counts from now, so it reads as met for the blockers it
      // was raised for. A resolved UNBLOCKED reopens whenever it is seen, as any resolved finding without a
      // time does: its `since` only dates the blockers, and a blocker met again (or still met once the
      // work stops) is met now.
      const newBlockers = code === 'UNBLOCKED' && Boolean(since) && fresh;
      const newEvent = ONE_TIME_CODES.has(code) || (code === 'PASS_STOPPED' && diagnosticsChanged) || newBlockers;
      if (newBlockers && OPEN_FINDING_STATES.includes(existing.state)) {
        existing.state = 'new'; existing.changed_at = now; delete existing.due;
        changed = true;
      }
      // An answer answers the fact it saw: a report whose fact is newer (`fact_at`: a new close, a new
      // merge) is a changed fact, so a disposal reopens and an acknowledgement's promise goes (always new). A
      // missed promise stays called out, except a hand-over (owner_ack), which holds past its due time.
      const factChanged = (['disposed', 'acknowledged', 'resolved'].includes(existing.state) || (FINDING_CODES[code]?.owner_ack && existing.due)) && Date.parse(factAt) > Date.parse(existing.changed_at);
      const reopens = (existing.state === 'resolved' && code === 'UNBLOCKED')
        || (fresh && (existing.state === 'resolved' || factChanged || (newEvent && ['acknowledged', 'disposed'].includes(existing.state))));
      if (reopens) {
        // A resolved finding that comes back keeps its acknowledgement while the due time runs, and lists
        // as a missed promise for KEPT_ACK_HOURS after it (as a kept answer does); a fresh event or a
        // changed fact needs its own answer, and so does a next action that went stale again (on_blocker 'ack').
        const promise = existing.state === 'resolved' && FINDING_CODES[code].on_blocker !== 'ack' && !newEvent && !factChanged && existing.due && Date.parse(existing.due) + KEPT_ACK_HOURS * HOUR_MS > Date.parse(now) ? existing.due : null;
        const still = promise && Date.parse(promise) > Date.parse(now);
        const why = factChanged ? { ROWS_UNTICKED: 'merge', ROWS_UNCHECKED: 'event' }[code] || 'close' : newBlockers ? 'blockers' : newEvent ? 'event' : 'back';
        const clock = facts && !still ? findingFacts().noteReopened(existing, { now, event: newEvent || factChanged, since, facts: diagnostics, why, at: factChanged ? factAt : newBlockers ? since : now, pr: factPr }) : now;
        existing.state = still ? 'acknowledged' : 'new';
        existing.changed_at = clock;
        if (!promise) delete existing.due;
        if (code === 'CLOSING_COMMENT_MISSING') existing.first_seen = now;
        changed = true;
      }
      if (diagnosticsChanged) {
        existing.diagnostics = clone(diagnostics);
        changed = true;
      }
      return;
    }
    if (code !== 'ATTENTION_FULL' && open() >= ATTENTION_LIMIT) { add('ATTENTION_FULL', null, null); return; }
    const entry = { id, source: FINDING_CODES[code].source, code, issue, head, state: 'new', first_seen: now, changed_at: now, ...(diagnostics ? { diagnostics: clone(diagnostics) } : {}), ...(kind ? {kind} : {}) };
    list.push(entry);
    byId.set(id, entry);
    changed = true;
  };
  const resolve = entry => {
    resolveFinding(entry, now, facts);
    changed = true;
  };
  const held = new Set();
  for (const finding of seen) {
    if (!Object.hasOwn(FINDING_CODES, finding.code) || FINDING_CODES[finding.code].source !== source) continue;
    // One this pass could not judge (nextActionDrift) stays as it stands, answer and facts.
    if (finding.held) { const id = findingId(source, finding.code, finding.issue); seenIds.add(id); held.add(id); continue; }
    // One that cleared and came back between two passes, or whose answer is over (`answered`, AnswerReturns), opens as it would with a pass in between.
    const gone = finding.cleared && byId.get(finding.answered || findingId(source, finding.code, finding.issue));
    if (gone && gone.changed_at === finding.cleared && gone.state !== 'resolved') resolve(gone);
    const issue = ISSUELESS_CODES.has(finding.code) ? null : finding.issue;
    if (!ISSUELESS_CODES.has(finding.code) && !isInt(issue, 1)) continue;
    add(finding.code, issue, HEAD_BOUND_CODES.has(finding.code) && isSha(finding.head) ? finding.head : null, typeof finding.since === 'string' ? finding.since : null,
      [...PAGE_CODES, 'ARCHIVE_COMMENT_UNTRUSTED', 'ARCHIVE_SECTION_UNSAFE', 'PASS_STOPPED', 'SETUP_TASK_FILED', 'FREEZE_HELD', 'QUEUE_NUMBER_DUE'].includes(finding.code) || (facts && findingFacts().FACT_CODES.includes(finding.code)) ? (notes ? finding.diagnostics : findingFacts().withoutNotes(finding.diagnostics)) : null,
      KIND_CODES.has(finding.code) ? finding.kind : null, FACT_TIME_CODES.has(finding.code) && typeof finding.fact_at === 'string' ? finding.fact_at : null, finding.fact_pr ?? null);
  }
  for (const entry of notes ? [] : list) {
    const bare = entry.code === 'ROWS_UNTICKED' ? findingFacts().withoutNotes(entry.diagnostics) : entry.diagnostics;
    if (bare !== entry.diagnostics) { entry.diagnostics = bare; changed = true; }
  }
  for (const entry of facts ? [] : list) {
    if (unknownFinding(entry) || (entry.history === undefined && !(entry.diagnostics && findingFacts().FACT_CODES.includes(entry.code)))) continue;
    delete entry.history;
    if (findingFacts().FACT_CODES.includes(entry.code)) delete entry.diagnostics;
    changed = true;
  }
  // Held reasons stay only while every copy the binding allows reads them: below the gate they go from
  // every FREEZE_HELD, open, answered or resolved, or those copies refuse the parent document.
  for (const entry of dropHeldReasons ? list : []) {
    if (entry.code !== 'FREEZE_HELD' || entry.diagnostics === undefined) continue;
    delete entry.diagnostics;
    changed = true;
  }
  // After this run's reports, so a fresh event reopens as itself, not as a missed promise. Running out moves
  // `changed_at`, the time of the answer, so one judged by that time runs out only in a run that judged it: until then
  // every reader takes it as run out by its due time (ackOverdue).
  const judged = entry => !held.has(entry.id) && (seenIds.has(entry.id) || (complete && entry.source === source && !hold.includes(entry.id)));
  if (expireAcknowledged(list, now, entry => FINDING_CODES[entry.code]?.on_blocker !== 'ack' || judged(entry))) changed = true;
  for (const entry of complete ? list : []) {
    // Only the reconciler's complete successful redraw/readback settles a size finding. This also
    // protects an affected page first reported by another writer after the planning snapshot.
    if (PAGE_CODES.includes(entry.code) || entry.code === 'ARCHIVE_COMMENT_UNTRUSTED' || unknownFinding(entry)) continue;
    // ATTENTION_FULL resolves on any complete run back under the bound.
    const own = entry.source === source || entry.code === 'ATTENTION_FULL';
    const settles = OPEN_FINDING_STATES.includes(entry.state) || (entry.state === 'disposed' && WORK_QUEUE_CODES.has(entry.code));
    if (!own || seenIds.has(entry.id) || hold.includes(entry.id) || !settles) continue;
    if (entry.code === 'ATTENTION_FULL' && open() - 1 >= ATTENTION_LIMIT) continue;
    // An acknowledgement's due time stays, so the promise holds if the finding comes back.
    resolve(entry);
  }
  // A finding about finished work (a closed task, a merged or closed PR) resolves on any pass that read
  // it so, complete or not, past the holds and the size rule above: nothing is left to do about it.
  for (const entry of finished.length ? list : []) {
    if (finished.includes(entry.id) && !seenIds.has(entry.id) && OPEN_FINDING_STATES.includes(entry.state)) resolve(entry);
  }
  return changed ? list : current;
}

// When an acknowledged finding falls due: its own due time, else 24 hours after its last change.
function ackDue(entry) {
  if (entry.state !== 'acknowledged' && !entry.due) return null;
  const since = Date.parse(entry.changed_at);
  const due = entry.due ? Math.min(Date.parse(entry.due), Number.isNaN(since) ? Infinity : since + ACK_DUE_MAX_HOURS * HOUR_MS) : since + ACK_DUE_HOURS * HOUR_MS;
  return Number.isNaN(due) ? null : due;
}

// An open finding whose acknowledgement has passed its due time: the promised step was missed.
function ackOverdue(entry, time) {
  const due = ackDue(entry);
  return OPEN_FINDING_STATES.includes(entry.state) && due !== null && due <= time;
}

// Acknowledged findings past due that `judged` lets through become new again, in place; true when any did.
function expireAcknowledged(list, now, judged) {
  const time = Date.parse(now);
  let changed = false;
  for (const entry of list) {
    if (entry.state !== 'acknowledged' || !ackOverdue(entry, time) || unknownFinding(entry) || !judged(entry)) continue;
    entry.due = new Date(ackDue(entry)).toISOString();
    entry.state = 'new';
    entry.changed_at = now;
    changed = true;
  }
  return changed;
}

// A reported finding always says what to do: its own detail, else its code's next action from the
// fixed table. A code with neither is a programming error, caught by the tests.
function withNextAction(finding) {
  if (isText(finding.detail)) return finding;
  const known = Object.hasOwn(FINDING_CODES, finding.code) ? FINDING_CODES[finding.code].next_action : null;
  return { ...finding, detail: known || `Controller: no next step is recorded for ${finding.code}; report it as a Toolkit bug` };
}

// Keeps at most ATTENTION_KEEP entries by dropping the oldest resolved or disposed ones first.
function boundAttention(list) {
  const closed = list.filter(entry => !OPEN_FINDING_STATES.includes(entry.state) && !unknownFinding(entry))
    .sort((a, b) => Date.parse(a.changed_at) - Date.parse(b.changed_at) || a.id.localeCompare(b.id));
  const drop = new Set(closed.slice(0, Math.max(0, list.length - ATTENTION_KEEP)).map(entry => entry.id));
  return list.filter(entry => !drop.has(entry.id));
}

// Answers that outlive the list (`private.attention_kept`). An answered entry the bound drops (disposed,
// or resolved while its acknowledgement's due time is less than KEPT_ACK_HOURS past) is kept as a record
// under its finding id: { code, issue, head?, kind?, answer: 'disposed' | 'acknowledged', at, due?, note?,
// diagnostics?, history? }, `at` being the entry's last change, `note` its reason or next step (moved out of
// attention_notes) and `diagnostics` only what tells the event answered from a later one (KEPT_FACT_CODES): a stopped
// pass's, and the step a stale next action was raised for (#1808 row 285), kept once every copy the binding allows reads
// it (NOT_COUNTED_READERS_SINCE). Every write
// folds the list and the records as one list (writeParentAttention), so whether an entry was pruned
// never changes how its answer reads: a record settles as its entry would, and a finding raised again
// takes its answer back. A record goes when it settles (a work-queue one resolves), its task page is
// frozen, its code is retired, its acknowledgement's due time is KEPT_ACK_HOURS past, or past
// ATTENTION_KEPT_LIMIT records, oldest acknowledgements first, then oldest disposals (counted for the pass report).
const ATTENTION_KEPT_LIMIT = 400;
const KEPT_ACK_HOURS = 72;
const KEPT_FACT_CODES = Object.freeze(['PASS_STOPPED', 'NEXT_ACTION_STALE']);
const KEPT_FIELDS = ['code', 'issue', 'head', 'kind', 'answer', 'at', 'due', 'note', 'diagnostics', 'history'];
const findingSource = code => Object.hasOwn(FINDING_CODES, code) ? FINDING_CODES[code].source : Object.hasOwn(RETIRED_FINDING_CODES, code) ? RETIRED_FINDING_CODES[code] : null;

function keptRecords(doc) {
  const kept = doc?.private?.attention_kept;
  return isObject(kept) ? kept : {};
}

// A record's source: its code's, or for a code this Toolkit does not know, the one its id was made with.
function keptSource(id, record) {
  return findingSource(record.code) || FINDING_SOURCES.find(source => FINDING_ID.test(id) && id === findingId(source, record.code, record.issue ?? null, record.head ?? null, record.kind ?? null)) || null;
}

// A record as the list entry it stands for.
function keptEntry(id, record) {
  return { id, source: keptSource(id, record), code: record.code, issue: record.issue ?? null, head: record.head ?? null,
    state: record.answer === 'disposed' ? 'disposed' : 'resolved', first_seen: record.at, changed_at: record.at,
    ...(record.due ? { due: record.due } : {}), ...(record.diagnostics ? { diagnostics: clone(record.diagnostics) } : {}), ...(record.history ? { history: clone(record.history) } : {}), ...(record.kind ? { kind: record.kind } : {}) };
}

// The record an entry out of the list leaves, or null when it holds no answer at `time`. `stepFacts`: a stale next
// action's facts may be stored.
function keptRecord(entry, note, time, stepFacts) {
  const acked = entry.state === 'resolved' && Boolean(entry.due) && Date.parse(entry.due) + KEPT_ACK_HOURS * HOUR_MS > time;
  if (entry.state !== 'disposed' && !acked) return null;
  return { code: entry.code, issue: entry.issue ?? null, ...(entry.head ? { head: entry.head } : {}), ...(entry.kind ? { kind: entry.kind } : {}),
    answer: entry.state === 'disposed' ? 'disposed' : 'acknowledged', at: entry.changed_at, ...(entry.due ? { due: entry.due } : {}),
    ...(isText(note) ? { note: note.slice(0, ATTENTION_NOTE_LIMIT) } : {}), ...(entry.history ? { history: clone(entry.history) } : {}),
    ...(KEPT_FACT_CODES.includes(entry.code) && (stepFacts || entry.code === 'PASS_STOPPED') && isObject(entry.diagnostics) ? { diagnostics: clone(entry.diagnostics) } : {}) };
}

// The list with every kept answer as its entry: what a list with no bound would hold, and what a write folds. A reader
// that looks for an answer (a hold, a disposed landing, a stale next action) reads this, never the list alone.
function attentionEntries(doc) {
  const kept = keptRecords(doc), notes = isObject(doc?.private?.attention_notes) ? doc.private.attention_notes : {};
  const answered = entry => { const record = kept[entry?.id]; return (isObject(record) && !unknownFinding(record) && keptOverOlderCopy(entry, entry.id, record, notes)) || entry; };
  const list = (Array.isArray(doc?.attention) ? doc.attention : []).map(answered);
  const ids = new Set(list.map(entry => entry?.id));
  return [...list, ...Object.entries(kept).filter(([id, record]) => !ids.has(id) && FINDING_ID.test(id) && isObject(record)).map(([id, record]) => keptEntry(id, record))];
}

// An entry an older Toolkit copy, which folds no kept answers, raised again while its answer was kept: new
// (or resolved, off the work queue) with no note of its own and first seen after the answer. Returns the
// entry that stands for it, as a list with no bound would hold it: the disposal, or the acknowledgement
// open again with its due time (a past one lists as missed at the fold); null when the entry stands. A
// one-time code, or a different stop, is a fresh event there too.
function keptOverOlderCopy(entry, id, record, notes) {
  if (Object.hasOwn(notes, entry.id) || !(Date.parse(entry.first_seen) > Date.parse(record.at))) return null;
  if (ONE_TIME_CODES.has(entry.code) || (entry.code === 'PASS_STOPPED' && JSON.stringify(canonical(entry.diagnostics)) !== JSON.stringify(canonical(record.diagnostics)))) return null;
  if (entry.state === 'resolved' && !WORK_QUEUE_CODES.has(entry.code)) return keptEntry(id, record);
  if (entry.state !== 'new') return null;
  if (record.answer === 'disposed') return keptEntry(id, record);
  // A next action that went stale again needs its own answer, here as in the list (foldList).
  if (FINDING_CODES[entry.code]?.on_blocker === 'ack') return null;
  // As the list does: a promise more than KEPT_ACK_HOURS past due when raised again is gone (plain new). The
  // acknowledgement keeps its own time (the record's `at`), so a close or merge after it still drops it.
  return Date.parse(entry.first_seen) < Date.parse(record.due) + KEPT_ACK_HOURS * HOUR_MS ? { ...keptEntry(id, record), state: 'acknowledged' } : null;
}

// Every write of a parent document's attention list. `change` maps the whole list (the kept answers as
// their entries) to the next one, or returns it unchanged; the result is split back into the list
// (boundAttention) and the kept answers, each note moving with its answer. `frozen` names issues whose
// task page is frozen: their kept answers go. Pure: returns { attention, private, changed, dropped },
// `dropped` counting the answers the ATTENTION_KEPT_LIMIT bound dropped. `stepFacts`: whether kept answers may hold a stale
// next action's facts; left out, a record keeps what it has.
function parentAttentionWrite(doc, change, { now, frozen = [], stepFacts } = {}) {
  const list = Array.isArray(doc?.attention) ? doc.attention : [];
  const priv = isObject(doc?.private) ? doc.private : {};
  const notes = isObject(priv.attention_notes) ? priv.attention_notes : {};
  const kept = keptRecords(doc);
  const byId = new Map(list.map(entry => [entry.id, entry]));
  const allNotes = { ...notes };
  const fromKept = new Set();
  const replaced = new Set();
  const records = [];
  // Readers first: a newer copy's answer to a code this one does not know stays as written (never settled,
  // rewritten or dropped for its task or code); only the ATTENTION_KEPT_LIMIT trim below can drop it, oldest
  // first, as it drops any other kept answer.
  const nextKept = {};
  for (const [id, record] of Object.entries(kept)) {
    if (!FINDING_ID.test(id) || !isObject(record)) continue;
    if (unknownFinding(record)) { nextKept[id] = record; continue; }
    // One answer per id: an entry under a kept id stands, unless an older copy raised it again.
    const entry = byId.get(id);
    const healed = entry ? keptOverOlderCopy(entry, id, record, notes) : null;
    if (entry && !healed) continue;
    if (entry) replaced.add(id);
    fromKept.add(id);
    if (isText(record.note)) allNotes[id] = record.note;
    records.push(healed || keptEntry(id, record));
  }
  const whole = [...list.filter(entry => !replaced.has(entry.id)), ...records];
  const folded = change(whole) || whole;
  const time = Date.parse(now);
  const frozenIssues = new Set(frozen);
  const leave = entry => frozenIssues.has(entry.issue) && entry.kind !== 'store' || Object.hasOwn(RETIRED_FINDING_CODES, entry.code) ? null : keptRecord(entry, allNotes[entry.id], time, stepFacts ?? isObject(kept[entry.id]?.diagnostics));
  const listed = [];
  for (const entry of folded) {
    if (fromKept.has(entry.id) && !OPEN_FINDING_STATES.includes(entry.state)) {
      const record = leave(entry);
      if (record) nextKept[entry.id] = record;
    } else listed.push(entry);
  }
  const bounded = boundAttention(listed);
  const inList = new Set(bounded.map(entry => entry.id));
  for (const entry of listed.filter(item => !inList.has(item.id))) {
    const record = leave(entry);
    if (record) nextKept[entry.id] = record;
  }
  const ids = Object.keys(nextKept);
  const over = Math.max(0, ids.length - ATTENTION_KEPT_LIMIT);
  if (over) {
    const rank = id => nextKept[id].answer === 'acknowledged' ? 0 : 1;
    for (const id of ids.sort((a, b) => rank(a) - rank(b) || Date.parse(nextKept[a].at) - Date.parse(nextKept[b].at) || a.localeCompare(b)).slice(0, over)) delete nextKept[id];
  }
  const nextNotes = Object.fromEntries(Object.entries(allNotes).filter(([id]) => inList.has(id)));
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  const listSame = same(bounded, list);
  const notesSame = same(nextNotes, notes);
  const keptSame = same(nextKept, kept);
  if (listSame && notesSame && keptSame) return { attention: list, private: priv, changed: false, dropped: over };
  const nextPrivate = { ...priv };
  if (!notesSame) nextPrivate.attention_notes = nextNotes;
  if (!keptSame) { if (ids.length - over) nextPrivate.attention_kept = nextKept; else delete nextPrivate.attention_kept; }
  return { attention: listSame ? list : bounded, private: nextPrivate, changed: true, dropped: over };
}

// Stores writeParentAttention's result on `doc` (a document being written). Returns that result.
function writeParentAttention(doc, change, options) {
  const result = parentAttentionWrite(doc, change, options);
  if (result.changed) {
    doc.attention = result.attention;
    doc.private = result.private;
  }
  return result;
}

// The change that applies folds (foldAttention's options, at `now`; `facts` as foldList takes it) to the whole list.
const attentionFolds = (folds, now, facts = false, notes = false) => list => folds.reduce((next, fold) => foldList(next, { ...fold, now, facts, notes }), list);
function factsReady(binding) {
  const { FINDING_FACTS_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
  return readersReady(binding, FINDING_FACTS_READERS_SINCE);
}
function notesReady(binding) {
  const { NOT_COUNTED_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
  return readersReady(binding, NOT_COUNTED_READERS_SINCE);
}

// The parent's open QUEUE_NUMBER_DUE after a write that gave queue numbers (doc: that parent document;
// problems: openProblems over the tasks open now, or null): resolved when nothing is left, else naming only
// what is still missing or shared, so the finding never outlives the number command that settled it.
const settleQueueFinding = (doc, problems, now, facts = false) => settleFinding(doc, { code: 'QUEUE_NUMBER_DUE', issue: doc.parent_issue, diagnostics: problems }, now, facts);
// The same for any finding a command answers: `diagnostics` is what is left of it, null once nothing is.
function settleFinding(doc, { code, issue, diagnostics }, now, facts = false) {
  const id = findingId('reconcile', code, issue, null);
  const same = entry => JSON.stringify(canonical(entry.diagnostics)) === JSON.stringify(canonical(diagnostics));
  const settle = entry => entry.id !== id || !OPEN_FINDING_STATES.includes(entry.state) ? entry
    : !diagnostics ? resolveFinding({ ...entry }, now, facts)
      : same(entry) ? entry : { ...entry, diagnostics };
  const result = parentAttentionWrite(doc, list => list.some(entry => settle(entry) !== entry) ? list.map(settle) : list, { now });
  return result.changed ? { ...doc, attention: result.attention, private: result.private } : doc;
}

// The holder's answer to one finding: acknowledged (still listed, with its next step and due time)
// or disposed, the next step or reason kept only in `private.attention_notes`.
function answerFinding(doc, { id, state, reason = null, next = null, due = null, owner = false, now, readChild = () => null, asked, checkBlockers = () => null, closedBeforeGovernance = () => false, facts = false }) {
  if (!['acknowledged', 'disposed'].includes(state)) throw new ProgrammeError('USAGE', 'A finding is acknowledged or disposed.');
  const entry = (doc.attention || []).find(item => item.id === id);
  if (!entry && Object.hasOwn(keptRecords(doc), id)) throw new ProgrammeError('FINDING_UNKNOWN', `Finding ${id} is already answered (${keptRecords(doc)[id].answer}) and kept off the list; it shows again only if it reopens.`);
  if (!entry) throw new ProgrammeError('FINDING_UNKNOWN', `No finding ${id} on the parent document. Run ${require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('attention')} to list them.`);
  if (unknownFinding(entry)) throw new ProgrammeError('FINDING_NEWER', `Finding ${id} (${entry.code}) is not answered here: ${NEWER_TOOLKIT}, then answer it.`);
  const row = FINDING_CODES[entry.code] || {};
  // A work-queue finding that is never disposed either is answered by its work alone: each refusal names that
  // work, never the other answer, which refuses too.
  const workOnly = () => `Finding ${id} (${entry.code}) is answered only by its work, not by ack or dispose: ${findingNextAction(entry, doc.attention)}. It clears by itself once that is done.`;
  if (state === 'acknowledged' && WORK_QUEUE_CODES.has(entry.code)) {
    throw new ProgrammeError('QUEUE_FINDING_NEEDS_ACTION', row.no_dispose === true || row.on_blocker ? workOnly() : `Finding ${id} (${entry.code}) is on the work queue: act on it (${row.next_action}), or dispose --finding ${id} --reason <text>. It clears by itself once the task moves.`);
  }
  if (state === 'acknowledged' && row.owner_ack && !owner) {
    throw new ProgrammeError('FINDING_ACK_OWNER_ONLY', `Finding ${id} (${entry.code}) takes no plain ack, which would put off work that is due now: ${row.owner_ack}.`);
  }
  // The owner is asked for nothing while the task lists a blocker of the controller's (ownerStep).
  const child = state === 'acknowledged' && row.owner_ack ? readChild(entry.issue) : null;
  if (closeWaits(child, doc.parent_issue)) {
    throw new ProgrammeError('FINDING_STATE', `#${entry.issue} still lists ${holdingWaits(child, doc.parent_issue).map(item => `"${cutText(item.text, 120)}"`).join('; ')}, so its close would not show as the owner's: clear what is met or no longer holds (update --patch), then hand it over.`);
  }
  const maxHours = Math.min(row.ack_max_hours ?? ACK_DUE_MAX_HOURS, ACK_DUE_MAX_HOURS);
  if (state === 'disposed' && row.no_dispose === true && !(row.dispose_before_governance && closedBeforeGovernance(entry.issue))) {
    throw new ProgrammeError('FINDING_NO_DISPOSE', WORK_QUEUE_CODES.has(entry.code) ? workOnly() : `Finding ${id} (${entry.code}) is never disposed: a reasoned dispose would leave its work hanging. It clears once the work is done (${row.next_action}); or ack --finding ${id} --next <step> with a due time at most ${maxHours} hours ahead.`);
  }
  if (state === 'disposed' && (!isText(reason) || reason.length > ATTENTION_NOTE_LIMIT)) {
    throw new ProgrammeError('USAGE', `dispose needs --reason <text> of at most ${ATTENTION_NOTE_LIMIT} characters.`);
  }
  // Nothing is written yet, so a resolved finding still says so below, and the same reason again is no change.
  if (state === 'disposed' && ['new', 'acknowledged'].includes(entry.state)) {
    const wrong = require('./programme-answers.cjs').answerProblem({ entry, reason, child: () => readChild(entry.issue), parentIssue: doc.parent_issue, facts: asked, now, orElse: row.owner_ack });
    if (wrong) throw new ProgrammeError('FINDING_REASON_UNCHECKED', `Finding ${id} (${entry.code}) ${wrong}.`);
  }
  let dueAt = null;
  if (state === 'acknowledged') {
    const limit = ATTENTION_NOTE_LIMIT - (owner ? OWNER_NOTE.length : 0);
    if (!isText(next) || next.length > limit) throw new ProgrammeError('USAGE', `ack needs --next <the step you will take> of at most ${limit} characters.`);
    const time = Date.parse(now);
    if (due !== null && !DUE_TIME.test(String(due))) throw new ProgrammeError('USAGE', 'ack --due must be an ISO 8601 date and time with Z or an offset, for example 2026-11-14T09:00:00Z.');
    dueAt = due === null ? time + Math.min(ACK_DUE_HOURS, maxHours) * HOUR_MS : Date.parse(due);
    if (Number.isNaN(dueAt) || dueAt <= time || dueAt > time + maxHours * HOUR_MS) {
      throw new ProgrammeError('USAGE', `ack --due must be a date and time after now and at most ${maxHours} hours ahead for ${entry.code}; a longer wait is a tracked task${row.no_dispose ? '' : ', or dispose with a reason'}.`);
    }
  }
  // An acknowledgement past its due time is answered again as if new: the missed step needs a new one.
  const current = entry.state === 'acknowledged' && ackOverdue(entry, Date.parse(now)) ? 'new' : entry.state;
  // Only an open finding is answered: a resolved one's condition is gone, and if a pass raises it again it
  // lists acknowledged while its earlier due time runs, else new.
  if (current === 'resolved') {
    throw new ProgrammeError('FINDING_STATE', `Finding ${id} is resolved: its condition is gone, so there is nothing to answer. If a pass raises it again, it lists ${entry.due ? `acknowledged until ${entry.due}, then new` : 'as new'}; answer it then.`);
  }
  const again = state === 'acknowledged' && row.on_blocker === 'ack' && current === 'new' && Boolean(entry.due || entry.state === 'acknowledged');
  if (again || (state === 'disposed' && row.on_blocker === 'dispose' && current !== 'disposed')) {
    const task = readChild(entry.issue);
    const problem = require('./programme-blockers.cjs').putOffProblem(entry, task ? checkBlockers(task) : [], { left: task ? taskLeft(task) : {}, now: Date.parse(now) });
    const kept = findingFacts().raisedFor(entry);
    if (problem) throw new ProgrammeError('FINDING_NEEDS_WORK', `Finding ${id} (${entry.code}) is still true as last read${again ? `, after its acknowledgement ran out at ${new Date(ackDue(entry)).toISOString()}: a second ack in a row` : ': a dispose'} is taken only while #${entry.issue} lists a blocker that holds this work and is not met yet: ${problem}. What clears it${kept ? ` (raised for: ${kept})` : ''}: ${findingNextAction(entry, doc.attention)}${again ? ', in new words (the same words keep their old time)' : ''}. The next refresh then ends it by itself.`);
  }
  const note = state === 'disposed' ? reason : owner ? `${OWNER_NOTE}${next}` : next;
  // A second ack before the due time replaces the next step (and the owner mark) and keeps that due time,
  // or an earlier one it gives, so a step that turns out to wait on something else is restated without a
  // longer promise. The same step with no earlier due time changes nothing.
  const restate = state === 'acknowledged' && current === 'acknowledged';
  const keptDue = restate ? ackDue(entry) : null;
  const sooner = restate && due !== null && dueAt < keptDue;
  if (restate && (doc.private?.attention_notes || {})[id] === note && !sooner) return null;
  if (restate && due !== null && dueAt > keptDue) throw new ProgrammeError('USAGE', `Finding ${id} is acknowledged until ${new Date(keptDue).toISOString()}; a new ack keeps that due time or an earlier one, never a later one.`);
  if (!restate && (current === state || (state === 'acknowledged' && current !== 'new'))) {
    if (current === state) return null;
    throw new ProgrammeError('FINDING_STATE', `Finding ${id} is ${entry.state}; only a new or acknowledged finding is acknowledged.`);
  }
  const changed = clone(doc);
  const target = changed.attention.find(item => item.id === id);
  if (facts && !restate) findingFacts().noteAnswer(target);
  target.state = state;
  target.changed_at = now;
  // A restate stores the due time it keeps: the stored due alone, with changed_at moved, could count later
  // than it did (an ack stored with a due past the 24-hour cap counts until changed_at + 24 hours).
  if (state === 'acknowledged') target.due = new Date(restate && !sooner ? keptDue : dueAt).toISOString();
  else if (state === 'disposed') delete target.due;
  changed.private = { ...changed.private, attention_notes: { ...(changed.private.attention_notes || {}), [id]: note } };
  return changed;
}

function attentionCounts(attention) {
  const list = openFindings(attention);
  return { new: list.filter(entry => entry.state === 'new').length, acknowledged: list.filter(entry => entry.state === 'acknowledged').length };
}

// `Attention: <n> new, <m> acknowledged` or `Attention: clear`.
// Waiting on you: new for a day, or an acknowledgement whose due time passed (at once).
function waitingFindings(attention, now) {
  const time = Date.parse(now);
  return openFindings(attention).filter(entry => ackOverdue(entry, time) || (entry.state === 'new' && time - Date.parse(entry.changed_at) >= 24 * HOUR_MS));
}

function attentionLine(attention, now = new Date().toISOString()) {
  const counts = attentionCounts(attention);
  const waiting = waitingFindings(attention, now).filter(entry => !WORK_QUEUE_CODES.has(entry.code)).length;
  const queue = workQueue(attention).length;
  return counts.new || counts.acknowledged ? `Attention: ${counts.new} new, ${counts.acknowledged} acknowledged${queue ? `, ${queue} in the work queue` : ''}${waiting ? `, ${waiting} waiting on you` : ''}` : 'Attention: clear';
}

// The stale-work net's callout at a time: every open net finding new for NET_CALLOUT_HOURS or more, or
// whose acknowledgement passed its due time (at once, even after a pass stored it as new again).
// Returns { count, entries, oldest }: entries oldest first, each { id, ref, code, state, hours } with
// the whole hours since it was raised or fell due; `oldest` is the first three. Pure: the session-start
// line runs it on the cached entries and the current time, with no network read.
// The parent's private close_due: the host and session of each open CLOSE_DUE finding in `attention`,
// from this pass (`seen`, finding ID to {host, session}) or else as stored; pruned with the finding.
function closeDueSessions(stored, attention, seen = new Map()) {
  const kept = {};
  for (const entry of openFindings(attention || [])) {
    if (entry.code !== 'CLOSE_DUE') continue;
    const value = seen?.get?.(entry.id) || (isObject(stored) ? stored[entry.id] : null);
    if (isObject(value)) kept[entry.id] = { host: value.host ?? null, session: value.session ?? null };
  }
  return kept;
}

function netCallout(findings, now) {
  const time = typeof now === 'number' ? now : Date.parse(now);
  const entries = [];
  for (const entry of Array.isArray(findings) ? findings : []) {
    if (!entry || !NET_CODES.has(entry.code) || !OPEN_FINDING_STATES.includes(entry.state)) continue;
    const overdue = ackOverdue(entry, time);
    const since = overdue ? ackDue(entry) : Date.parse(entry.changed_at);
    const row = FINDING_CODES[entry.code];
    const wait = row?.callout_now === true ? 0 : (row?.catch_all === true ? CATCH_ALL_HOURS : NET_CALLOUT_HOURS) * HOUR_MS;
    if (!Number.isFinite(since) || (!overdue && (entry.state !== 'new' || time - since < wait))) continue;
    entries.push({ id: entry.id, ref: !isInt(entry.issue, 1) ? '-' : OPEN_PR_CODES.has(entry.code) ? refText(entry).trim() : `#${entry.issue}`, code: entry.code, state: overdue ? 'overdue' : 'new', hours: Math.max(0, Math.floor((time - since) / HOUR_MS)), since });
  }
  entries.sort((a, b) => a.since - b.since || String(a.id).localeCompare(String(b.id)));
  const out = entries.map(({ since, ...rest }) => rest);
  return { count: out.length, entries: out, oldest: out.slice(0, 3) };
}

// Open work-queue findings, oldest first: the longest-stalled task leads.
function workQueue(attention) {
  return openFindings(attention).filter(entry => WORK_QUEUE_CODES.has(entry.code)).reverse();
}

// Open findings, newest first.
function openFindings(attention) {
  return (Array.isArray(attention) ? attention : []).filter(entry => OPEN_FINDING_STATES.includes(entry.state) && !Object.hasOwn(RETIRED_FINDING_CODES, entry.code))
    .sort((a, b) => Date.parse(b.changed_at) - Date.parse(a.changed_at) || a.id.localeCompare(b.id));
}

// The open net findings the attention cache keeps (#1808 row 1, INT-TK421-1631 Q1 A): at most `limit`,
// chosen most actionable first and newest first within a rank: work-queue findings, new ones,
// acknowledged ones past their due time, acknowledged ones in date, then FREEZE_HELD, which clears by
// itself, last. The kept ones stay oldest first, the order the cache's readers had.
function cacheNet(attention, now, limit) {
  const time = Date.parse(now);
  const rank = entry => (WORK_QUEUE_CODES.has(entry.code) ? 0 : entry.code === 'FREEZE_HELD' ? 4 : entry.state === 'new' ? 1 : ackOverdue(entry, time) ? 2 : 3);
  const newest = openFindings(attention).filter(entry => NET_CODES.has(entry.code));
  const kept = new Set(newest.map((entry, order) => ({ entry, order, rank: rank(entry) })).sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, limit).map(item => item.entry));
  return newest.filter(entry => kept.has(entry)).reverse();
}

// Why marked notes stayed on the page, in the owner's words. The keys are the reader's closed list.
const NOTE_REASON_TEXT = Object.freeze({
  two_markers: 'there is more than one `## Archive` line',
  marker_nested: 'the `## Archive` line sits inside a code block, a comment, a folded section or a generated block',
  open_fence: 'a code block under it is not closed',
  open_comment: 'an HTML comment under it is not closed',
  open_html: 'a folded section or raw HTML block under it is not closed, or is closed without being opened',
  ambiguous_markup: 'a line above the end of the marked area is outside the plain Markdown the sweep reads: HTML other than a folded section or a one-line comment on its own line at the start of the line, a code block or comment that does not start at the start of a line, a level one or two heading behind indentation, a quote, a list marker or a footnote, a Toolkit marker line outside a real generated block, or a generated block holding HTML or a code block',
  underlined_heading: 'a heading under it is written by underlining; write it with `#` marks, or put a blank line above the rule',
  control_character: 'the page holds a character GitHub reads differently (a lone carriage return, a leading byte-order mark, a null or a line separator)',
  link_definition_split: 'a link definition under it is still used by text that stays on the page',
  part_too_large: 'a stretch with no `###` heading or blank line is too long for one comment',
  secret_like: 'the page holds text shaped like a secret, so no copy was saved',
  comment_not_exact: 'the comment posted for this exact text did not stay as written, so it was set aside; change the notes',
});

function findingText(entry) {
  if (entry.code === 'PASS_STOPPED' && entry.diagnostics) {
    const d = entry.diagnostics;
    return `PASS_STOPPED #${entry.issue}: the last refresh stopped at ${d.phase.replace(/_/g, ' ')} (${d.done} of ${d.total} done); the next refresh picks up the rest`;
  }
  if (entry.code === 'ARCHIVE_SECTION_UNSAFE' && entry.diagnostics) {
    return `ARCHIVE_SECTION_UNSAFE #${entry.issue}: the notes under \`## Archive\` were not moved (${NOTE_REASON_TEXT[entry.diagnostics.reason] || entry.diagnostics.reason}); fix that or remove the line`;
  }
  if (entry.code === 'ARCHIVE_COMMENT_UNTRUSTED' && entry.diagnostics?.copy) {
    return `ARCHIVE_COMMENT_UNTRUSTED #${entry.issue}: a comment holding archived notes is ${entry.diagnostics.reason === 'missing' ? 'missing' : 'no longer as written'}; the notes are in the private store at page-copies/issue-${entry.issue}/${entry.diagnostics.copy}.md. Put them back on the page under \`## Archive\` for a fresh comment, or dispose of this finding`;
  }
  if (entry.code === 'SETUP_TASK_FILED' && entry.diagnostics?.waits) {
    return `SETUP_TASK_FILED #${entry.issue}: Controller: governance setup filed this task, and ${entry.diagnostics.waits} waits on it: give it the lowest queue number, ${numberCommand(`number --set ${entry.issue}=1 --reason <why> --shift`)} (${queueNumbers.SHIFT_AGREED}), then confirm it`;
  }
  if (entry.code === 'QUEUE_NUMBER_DUE') return `QUEUE_NUMBER_DUE #${entry.issue}: ${queueDueText(entry.diagnostics)}`;
  if (entry.code === 'FREEZE_HELD' && entry.diagnostics) return `FREEZE_HELD #${entry.issue}: ${freezer().heldText(entry.diagnostics)}`;
  const kept = findingFacts().raisedFor(entry);
  const next = FINDING_CODES[entry.code]?.next_action || (unknownFinding(entry) ? `Controller: ${NEWER_TOOLKIT} to read its next step` : '');
  return `${entry.code}${refText(entry)}${entry.head ? ` at ${shortSha(entry.head)}` : ''}: ${entry.issue ? next.replace('issue-<n>', `issue-${entry.issue}`) : next}${kept ? `. Raised for: ${kept}` : ''}`;
}

// A finding's next step as the attention list shows it (`attention`: the parent's findings): its code's
// step, except that a landing finding (LAND_DUE, TRAIN_BOARD_DUE) has this one while MAIN_RED is open: main is red,
// naming that finding, nothing lands on it until it is green, then land or board it as `find` says. It stands in
// place of the code's step, as both together ran past the work queue's limit. `closedEarly`: its task closed before
// governance was turned on here, so a reasoned dispose settles it (answerFinding). Null for an unknown code.
function findingNextAction(entry, attention, closedEarly = false) {
  if (closedEarly && FINDING_CODES[entry.code]?.dispose_before_governance) return require('./programme-governance-start.cjs').settleStep(entry.id);
  if (entry.code === 'QUEUE_NUMBER_DUE') return queueDueText(entry.diagnostics);
  const step = FINDING_CODES[entry.code]?.next_action ?? null;
  const red = LANDING_CODES.has(entry.code) ? (attention || []).find(row => row?.code === 'MAIN_RED' && ['new', 'acknowledged'].includes(row.state)) : null;
  return red ? `Controller: main is red${red.head ? ` at ${shortSha(red.head)}` : ''} (${red.id} MAIN_RED): fix main first and land nothing on it until it is green; then land or board it as the train finder says (\`node <Toolkit>/repo/scripts/toolkit-merge-train.cjs find --pr <n> --out <file>\`). If not, dispose it with that reason` : step;
}

// A digest of the open findings and their states, to tell when the set changed.
function attentionDigest(attention) {
  return sha256(openFindings(attention).map(entry => `${entry.id}:${entry.state}`).sort().join('\n')).slice(0, 16);
}

// One job's gate, at `at` in the document: the task's own, or a named job's.
function validateGate(errors, gate, at) {
  check(errors, isObject(gate), `${at} must be an object`);
  if (!isObject(gate)) return;
  checkShape(errors, gate, 'gate', at);
  checkShape(errors, gate.route, 'route', `${at}.route`);
  check(errors, optional(gate.role, value => GATE_ROLES.includes(value)), `${at}.role must be G0, G1, G2 or null`);
  check(errors, optional(gate.state, value => GATE_STATES.includes(value)), `${at}.state must be one of ${GATE_STATES.join(', ')} or null`);
  check(errors, optional(gate.session_id, isText), `${at}.session_id must be text or null`);
  check(errors, optional(gate.assignment, value => isObject(value) && ASSIGNMENT_ID.test(String(value.id)) && GATE_ROLES.includes(value.role)),
    `${at}.assignment must hold an assignment id and its role (G0, G1 or G2), or be null`);
  checkShape(errors, gate.assignment, 'assignment', `${at}.assignment`);
  check(errors, gate.state !== 'ASSIGNED' || isObject(gate.assignment), `${at}.state ASSIGNED needs ${at}.assignment`);
  check(errors, optional(gate.route, value => isObject(value) && optional(value.model, isText) && optional(value.effort, isText)
    && optional(value.read_back, v => typeof v === 'boolean')), `${at}.route must hold model, effort and read_back`);
  check(errors, Array.isArray(gate.returns), `${at}.returns must be a list`);
  const ids = new Set();
  for (const [index, entry] of (Array.isArray(gate.returns) ? gate.returns : []).entries()) {
    check(errors, isObject(entry) && isText(entry.return_id), `${at}.returns[${index}].return_id is required`);
    checkShape(errors, entry, 'return', `${at}.returns[${index}]`);
    check(errors, !ids.has(entry?.return_id), `${at}.returns[${index}].return_id is repeated`);
    ids.add(entry?.return_id);
    check(errors, optional(entry?.verdict, value => VERDICTS.includes(value)), `${at}.returns[${index}].verdict must be ACCEPT, REOPEN, WAITING_OWNER or null`);
    check(errors, typeof entry?.consumed === 'boolean', `${at}.returns[${index}].consumed must be true or false`);
    check(errors, isInt(entry?.epoch), `${at}.returns[${index}].epoch must be a whole number`);
    check(errors, entry?.assignment === undefined || ASSIGNMENT_ID.test(String(entry.assignment)), `${at}.returns[${index}].assignment must be an assignment id`);
    check(errors, entry?.at_head === undefined || optional(entry.at_head, isSha), `${at}.returns[${index}].at_head must be a full 40-character SHA or null`);
    check(errors, entry?.at === undefined || utcTime(entry.at), `${at}.returns[${index}].at must be a UTC date and time`);
    check(errors, entry?.mode === undefined || RETURN_MODES.includes(entry.mode), `${at}.returns[${index}].mode must be native or toolkit_assisted`);
  }
}

// One job's review, at `at` in the document.
function validateReview(errors, review, at) {
  check(errors, isObject(review) && optional(review.state, value => REVIEW_STATES.includes(value)) && Array.isArray(review.verdicts), `${at} must hold state and verdicts`);
  checkShape(errors, review, 'review', at);
  check(errors, !isObject(review) || !DECIDED_REVIEW.includes(review.state) || (Array.isArray(review.verdicts) && review.verdicts.length > 0), `${at}.state ${review?.state} needs at least one verdict with its head`);
  for (const [index, verdict] of (Array.isArray(review?.verdicts) ? review.verdicts : []).entries()) {
    checkShape(errors, verdict, 'verdict', `${at}.verdicts[${index}]`);
    check(errors, isObject(verdict) && isText(verdict.reviewer) && isSha(verdict.head) && REVIEW_VERDICTS.includes(verdict.verdict), `${at}.verdicts[${index}] needs reviewer, full head SHA and PASSED or NOT_PASSED`);
  }
}

function validateChild(doc) {
  const errors = [];
  if (validateCommon(errors, doc, SCHEMA.child)) {
    const v2Fields = ['prs', 'before_close', 'closed_by_sweep', 'added_by_sweep'];
    if (doc.schema === SCHEMA.child) check(errors, v2Fields.every(key => !Object.hasOwn(doc, key)), 'sweep fields require the v2 child schema; update Toolkit');
    if (doc.prs !== undefined) {
      check(errors, Array.isArray(doc.prs), 'prs must be a list');
      const numbers = new Set();
      for (const pr of Array.isArray(doc.prs) ? doc.prs : []) {
        checkShape(errors, pr, {all:['number','state','merge_sha']}, 'prs entry');
        check(errors, isObject(pr) && isInt(pr.number, 1) && !numbers.has(pr.number) && ['OPEN','MERGED','CLOSED'].includes(pr.state)
          && optional(pr.merge_sha, isSha) && (pr.state === 'MERGED' || pr.merge_sha === null), 'prs entries must have unique numbers, fixed states and a merge SHA or null');
        numbers.add(pr?.number);
      }
    }
    check(errors, doc.before_close === undefined || LIFECYCLES.includes(doc.before_close), 'before_close must be a lifecycle');
    for (const key of ['closed_by_sweep','added_by_sweep']) check(errors, doc[key] === undefined || typeof doc[key] === 'boolean', `${key} must be boolean`);
    check(errors, isInt(doc.issue, 1), 'issue must be an issue number');
    check(errors, LIFECYCLES.includes(doc.lifecycle), `lifecycle must be one of ${LIFECYCLES.join(', ')}`);
    check(errors, optional(doc.release, isText), 'release must be text or null');
    check(errors, optional(doc.completed_at, value => isText(value) && !Number.isNaN(Date.parse(value))), 'completed_at must be a date and time or null');
    validateGate(errors, doc.gate, 'gate');
    const candidate = doc.candidate;
    check(errors, isObject(candidate), 'candidate must be an object');
    if (isObject(candidate)) {
      checkShape(errors, candidate, 'candidate', 'candidate');
      check(errors, optional(candidate.branch, isText), 'candidate.branch must be text or null');
      for (const field of ['head', 'tree', 'base']) check(errors, optional(candidate[field], isSha), `candidate.${field} must be a full 40-character SHA or null`);
    }
    const pr = doc.pr;
    check(errors, isObject(pr), 'pr must be an object');
    if (isObject(pr)) {
      checkShape(errors, pr, 'pr', 'pr');
      checkShape(errors, pr.checks, 'checks', 'pr.checks');
      check(errors, optional(pr.number, value => isInt(value, 1)), 'pr.number must be a PR number or null');
      check(errors, optional(pr.state, value => PR_STATES.includes(value)), 'pr.state must be OPEN, DRAFT, MERGED, CLOSED or null');
      check(errors, optional(pr.head, isSha), 'pr.head must be a full 40-character SHA or null');
      const checks = pr.checks;
      check(errors, isObject(checks) && CHECK_STATES.includes(checks.state), 'pr.checks.state must be GREEN, PENDING, RED or UNKNOWN');
      if (isObject(checks)) {
        check(errors, isInt(checks.required_total) && isInt(checks.required_passed) && checks.required_passed <= checks.required_total, 'pr.checks counts must be whole numbers, passed no more than total');
        check(errors, optional(checks.at_head, isSha), 'pr.checks.at_head must be a full 40-character SHA or null');
        check(errors, checks.state !== 'GREEN' || (checks.required_total > 0 && checks.required_passed === checks.required_total && isSha(checks.at_head)), 'pr.checks.state GREEN needs every required check passed at a known head');
      }
    }
    check(errors, isObject(doc.uat) && optional(doc.uat.state, value => UAT_STATES.includes(value)) && optional(doc.uat.at_head, isSha), `uat must hold state (${UAT_STATES.join(', ')} or null) and at_head`);
    checkShape(errors, doc.uat, 'uat', 'uat');
    check(errors, !isObject(doc.uat) || !HEAD_BOUND_UAT.includes(doc.uat.state) || isSha(doc.uat.at_head), `uat.state ${doc.uat?.state} needs at_head, the full head SHA it applies to`);
    validateReview(errors, doc.review, 'review');
    check(errors, Array.isArray(doc.blockers) && doc.blockers.every(isText), 'blockers must be a list of text');
    check(errors, isText(doc.next_action), 'next_action must be exactly one non-empty action');
    if (isObject(doc.private) && doc.private.keep_open !== undefined) validateKeepOpen(errors, doc.private.keep_open);
    if (isObject(doc.private) && doc.private.pr_heads !== undefined) validatePrHeads(errors, doc.private.pr_heads);
    if (isObject(doc.private) && doc.private.done_when !== undefined) validateDoneWhen(errors, doc.private.done_when);
    if (isObject(doc.private) && doc.private.open_rows !== undefined) check(errors, Array.isArray(doc.private.open_rows) && doc.private.open_rows.every(id => isInt(id, 0)), 'private.open_rows must list row numbers, 0 for an open row with none');
    if (isObject(doc.private) && doc.private.agent_uat !== undefined) validateAgentUat(errors, doc.private.agent_uat);
    if (isObject(doc.private) && doc.private.gate_sessions !== undefined) validateGateSessions(errors, doc.private.gate_sessions);
    // The task's named jobs, each with a gate and a review of its own (programme-jobs.cjs).
    if (isObject(doc.private)) errors.push(...jobsProblems(doc, LIVE_GATE_STATES));
    for (const [index, job] of (Array.isArray(doc.private?.jobs) ? doc.private.jobs : []).entries()) {
      validateGate(errors, job?.gate, `private.jobs[${index}].gate`);
      validateReview(errors, job?.review, `private.jobs[${index}].review`);
    }
    if (isObject(doc.private) && doc.private.frozen !== undefined) check(errors, isObject(doc.private.frozen) && Object.keys(doc.private.frozen).length === 2
      && isText(doc.private.frozen.at) && Number.isFinite(Date.parse(doc.private.frozen.at)) && /^[0-9a-f]{12}$/.test(String(doc.private.frozen.sha)), 'private.frozen must hold at (a date and time) and sha (the 12-hex mark of the frozen page)');
    if (isObject(doc.private) && doc.private.rows !== undefined) errors.push(...rowsReader().rowsProblems(doc.private.rows, { secret: secretShaped }).map(problem => `private.rows ${problem}`));
    if (isObject(doc.private) && doc.private.started_at !== undefined) check(errors, utcTime(doc.private.started_at), 'private.started_at must be a UTC date and time');
    for (const key of ['blockers_at', 'unblocked_at']) if (isObject(doc.private) && doc.private[key] !== undefined) check(errors, utcTime(doc.private[key]), `private.${key} must be a UTC date and time`);
    // When real work on the task last changed (Last Updated reads it).
    if (isObject(doc.private) && doc.private.worked_at !== undefined) check(errors, utcTime(doc.private.worked_at), 'private.worked_at must be a UTC date and time');
    if (isObject(doc.private) && doc.private.fix_round !== undefined) check(errors, require('./landing-route.cjs').fixRoundValid(doc.private.fix_round), 'private.fix_round must hold assignment and pr (the open pull request its fix round works on)');
    check(errors, doc.journals_seen === undefined || (isObject(doc.journals_seen)
      && Object.entries(doc.journals_seen).every(([name, blob]) => JOURNAL_FILE.test(name) && isSha(blob))), 'journals_seen must map journal file names to blob SHAs');
  }
  return errors;
}

// The heads the sweep has seen on the task's PRs, oldest first (notePrHeads), so an owed UAT still
// names the PR it was recorded on after the task tracks a newer PR (uatPr). Like keep_open it lives
// in the child's private part, which every Toolkit reader accepts, so an older copy still loads it.
const PR_HEADS_LIMIT = 20;
function validatePrHeads(errors, heads) {
  check(errors, Array.isArray(heads) && heads.length <= PR_HEADS_LIMIT && new Set(heads.map(entry => entry?.head)).size === heads.length
    && heads.every(entry => isObject(entry) && Object.keys(entry).length === 2 && isInt(entry.pr, 1) && isSha(entry.head)),
  `private.pr_heads must list at most ${PR_HEADS_LIMIT} different heads, each as a PR number and its full head SHA`);
}

// The task page's DONE WHEN checkbox rows as last counted (noteDoneWhen): ticked, and all of them.
// The graph's Progress count reads it, so a row draws the same for the same state whether or not
// this pass read the page. Like pr_heads it lives in the child's private part, so older Toolkit
// readers still load the document.
function validateDoneWhen(errors, count) {
  check(errors, isObject(count) && Object.keys(count).length === 2 && isInt(count.total, 1) && isInt(count.ticked) && count.ticked <= count.total,
    'private.done_when must hold ticked and total, whole numbers with 0 <= ticked <= total and total at least 1');
}

// The task's rows set on its document (programme.cjs rows): refused when the rows are not sound or
// the change drops an id or has no newer record (rowsChangeProblems). The cache of facts is kept. A task
// already started keeps its started mark (noteStarted), so ticks the rows replace never make it one not started.
function setRows(doc, rows) {
  const previous = doc.private?.rows || null;
  const next = { ...rows, ...(previous?.facts ? { facts: previous.facts } : {}) };
  const problems = [...rowsReader().rowsProblems(next, { secret: secretShaped }), ...rowsReader().rowsChangeProblems(previous, next)];
  if (problems.length) throw new ProgrammeError('ROWS_REFUSED', `The rows were not set: ${problems.join('; ')}. Nothing was written.`);
  const started = noteStarted(doc, rows.set_at);
  return { ...started, private: { ...started.private, rows: next } };
}

// The ROWS block of a task page with rows set, or null, drawn from the states the sweep last saved
// with the rows (rowFacts); a row with none reads not started.
function renderRowsBlockBody(child) {
  const rows = child?.private?.rows;
  return rows ? rowsReader().rowsTableBody(rows, { repository: child.repository, task: child.issue }) : null;
}

// Counts the DONE WHEN rows on a task page this pass read (rowTicks) into private.done_when, or
// removes the count when the page has none. A page the pass did not read completely keeps the
// stored count. `limitsOf(closed)`: the accepted known limits that do not hold (Reconciler.openLimitsOf).
function noteDoneWhen(child, issue, limitsOf) {
  // An accepted known limit that does not hold counts as one more open row, its record checked as
  // READY_TO_CLOSE and LIMIT_NOT_HOLDING check it: against the comments this
  // pass read; an open task's unread thread holds every limit open, so Progress never reads n/n on a
  // record nobody read; a closed task's unread thread is judged by its page's own text.
  const read = issue && !issue.is_pull_request && issue.complete !== false && typeof issue.body === 'string';
  const limits = read ? limitsOf(issue.state === 'closed').length : 0;
  // With rows set the count is the rows' (rowsCount), whatever the page shows.
  if (child.private?.rows) {
    const { done, counted } = rowsReader().rowsCount(child.private.rows);
    child.private = { ...child.private, done_when: { ticked: done, total: Math.max(counted + limits, 1) } };
    return child;
  }
  if (!read) return child;
  child = noteOpenRows(child, issue.body, limits);
  const { ticked, total } = childRows().rowTicks(issue.body).done_when;
  if (total) child.private = { ...child.private, done_when: { ticked, total: total + limits } };
  else if (child.private?.done_when) {
    child.private = { ...child.private };
    delete child.private.done_when;
  }
  return child;
}

// The open rows of a task page as private.open_rows, kept only while a blocker holds rows of the task by number
// (programme-blockers.cjs splitWaits): each open row's number, 0 for one with none and for an accepted limit that does
// not hold. A page that cannot be read for certain gives none, so the held rows are then weighed by the count alone.
function noteOpenRows(child, body, limits = 0) {
  const { blockerWait } = require('./programme-blockers.cjs');
  const page = (child.blockers || []).some(text => blockerWait(text)?.holds?.rows) ? rowsReader().pageRows(body) : null;
  const { open_rows: stored, ...rest } = child.private || {};
  if (!page?.rows) return stored === undefined ? child : { ...child, private: rest };
  return { ...child, private: { ...rest, open_rows: [...page.rows.filter(row => !row.settled).map(row => (page.numbered && row.id) || 0), ...Array(limits).fill(0)] } };
}

// The agent's UAT on an owed UAT (agent UAT first): STARTED (running; the evidence says where), then
// its result PASSED, FAILED or OWNER_ONLY (no step a tool can reach; the evidence says why), at the
// full head SHA of the owed UAT, with its evidence, normally an evidence store path, and optionally
// `at`, when it was recorded (a UTC time: the status rule reads a STARTED agent UAT as work in progress
// for AGENT_UAT_HOURS after it). Only the controller writes it (applyPatch). Like pr_heads it lives in
// the child's private part. STARTED keeps the UAT the agent's (uatOwer).
const AGENT_UAT_STATES = Object.freeze(['STARTED', 'PASSED', 'FAILED', 'OWNER_ONLY']);
function validateAgentUat(errors, record) {
  check(errors, isObject(record) && Object.keys(record).every(key => ['state', 'at_head', 'evidence', 'at'].includes(key)) && AGENT_UAT_STATES.includes(record.state) && isSha(record.at_head)
    && isText(record.evidence) && record.evidence.length <= JOURNAL_TEXT_LIMIT && !secretShaped(record.evidence) && (record.at === undefined || utcTime(record.at)),
  `private.agent_uat must hold state (${AGENT_UAT_STATES.join(', ')}), at_head (the owed UAT's full head SHA) and evidence (text of at most ${JOURNAL_TEXT_LIMIT} characters, no secret), and optionally at (a UTC date and time)`);
}

// Promises the controller owes the owner, on the parent's private part (`programme.cjs promise`): each
// with id (the record prefix and a counter), text and when (the event that makes it due), optionally
// issue (the task) and due (a UTC time), by (the maker's session hash) and at (when made), and once kept
// done_at and an optional note. One line each of at most PROMISE_TEXT_LIMIT characters, no secret and
// no path on a computer; at most PROMISES_OPEN_LIMIT open, ids unique.
const PROMISE_ID = /^[A-Z0-9][A-Z0-9-]{0,40}$/;
const PROMISE_TEXT_LIMIT = 200;
const PROMISES_OPEN_LIMIT = 30;
const PROMISES_KEPT_LIMIT = 100;
function validatePromises(errors, list) {
  const { DEVICE_PATH } = require('./programme-handover.cjs');
  const line = value => isText(value) && value.length <= PROMISE_TEXT_LIMIT && !/[\r\n\u0085\u2028\u2029]/.test(value) && !secretShaped(value) && !DEVICE_PATH.test(value);
  const keys = ['id', 'text', 'when', 'issue', 'due', 'by', 'at', 'done_at', 'note'];
  check(errors, Array.isArray(list) && list.length <= PROMISES_KEPT_LIMIT && new Set(list.map(entry => entry?.id)).size === list.length
    && list.filter(entry => !entry?.done_at).length <= PROMISES_OPEN_LIMIT
    && list.every(entry => isObject(entry) && Object.keys(entry).every(key => keys.includes(key)) && PROMISE_ID.test(String(entry.id))
      && line(entry.text) && line(entry.when) && (entry.issue === undefined || isInt(entry.issue, 1)) && (entry.due === undefined || utcTime(entry.due))
      && SESSION_HASH.test(String(entry.by)) && utcTime(entry.at) && (entry.done_at === undefined || utcTime(entry.done_at))
      && (entry.note === undefined || (entry.done_at !== undefined && line(entry.note)))),
  `private.promises must list at most ${PROMISES_KEPT_LIMIT} promises (${PROMISES_OPEN_LIMIT} open) with unique ids, each with id, text and when (one line of at most ${PROMISE_TEXT_LIMIT} characters, no secret or computer path), optional issue and due, by (a session hash), at, and once kept done_at and an optional note`);
}

// A UTC date and time as the store writes it (toISOString).
function utcTime(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
}

// The host session each gate assignment ran in, so the sweep can say when a finished gate's session
// is due to close (CLOSE_DUE). `assign` and `reopen` add an entry ({assignment, role, at, host: null,
// session: null, closed_at: null}); the controller records the launch (`gate-session --host`), when it
// last saw the session working (`gate-session --seen`: seen_at, which the status rule counts as a
// checkpoint) and the close (`gate-session --closed`). One assignment may hold several entries, one per host session (a
// second builder session on the same assignment), never two alike. At most GATE_SESSIONS_LIMIT
// entries, closed ones dropped first. A named job's entries also hold its name as `job` (programme-jobs.cjs).
// Like pr_heads it lives in the child's private part, so the ID is never public and older Toolkit
// readers still load the document.
const GATE_SESSIONS_LIMIT = 20;
// The hosts a gate runs on. A `codex-exec` run ends with its process, so it has nothing to close.
const GATE_SESSION_HOSTS = Object.freeze(['claude-code', 'claude-code-cloud', 'claude-projects', 'codex-app', 'codex-exec']);
// Default-deny host session readers: the Claude Code desktop app's own ID (what its archive action
// takes), else 8 to 80 letters, digits, `_` or `-`.
const CLAUDE_CODE_SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST_SESSION = /^[A-Za-z0-9_-]{8,80}$/;
const hostSessionValid = (host, session) => (host === 'claude-code' ? CLAUDE_CODE_SESSION : HOST_SESSION).test(String(session ?? ''));
const timeText = value => isText(value) && DUE_TIME.test(value);
// The computer a gate was launched on (INT-TK2070-1): { id, name? }, its short id (toolkit-computer-id.cjs) and the owner's name for it.
const computerValid = value => isObject(value) && Object.keys(value).every(key => ['id', 'name'].includes(key)) && /^[0-9a-f]{12}$/.test(String(value.id)) && (value.name === undefined || /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(String(value.name)));
function validateGateSessions(errors, list) {
  const keys = ['assignment', 'role', 'at', 'host', 'session', 'closed_at'];
  check(errors, Array.isArray(list) && list.length <= GATE_SESSIONS_LIMIT && new Set(list.map(entry => JSON.stringify([entry?.assignment, entry?.host, entry?.session]))).size === list.length
    && list.every(entry => isObject(entry) && Object.keys(entry).every(key => [...keys, 'seen_at', 'stopped', 'reason', 'computer', 'job'].includes(key)) && keys.every(key => Object.hasOwn(entry, key))
      && ASSIGNMENT_ID.test(String(entry.assignment)) && GATE_ROLES.includes(entry.role) && timeText(entry.at)
      && optional(entry.host, host => GATE_SESSION_HOSTS.includes(host))
      && optional(entry.session, session => isText(entry.host) && hostSessionValid(entry.host, session))
      && optional(entry.closed_at, timeText)
      && (entry.seen_at === undefined || timeText(entry.seen_at)) && (entry.stopped === undefined || (isText(entry.session) && quietRule.stopValid(entry.stopped, utcTime))) && (entry.computer === undefined || (isText(entry.host) && computerValid(entry.computer)))
      && (entry.reason === undefined || (isText(entry.reason) && entry.reason.length <= JOURNAL_TEXT_LIMIT && !secretShaped(entry.reason)))),
  `private.gate_sessions must list at most ${GATE_SESSIONS_LIMIT} different sessions, each with assignment, role, at, host (${GATE_SESSION_HOSTS.join(', ')} or null), session (that host's session ID or null), closed_at, an optional seen_at (a date and time), an optional stopped (why its chat stopped, ${quietRule.CHAT_STOPS.join(', ')}, when, and when a usage limit resets), an optional computer (its short id, and the owner's name for it), an optional reason and the optional name of the job it belongs to`);
}

// Adds the entry for a newly issued assignment, and the pull request its fix round works on (`forPr`, landing-route.cjs
// fixRound). Past the limit the oldest closed entries go first, then the oldest open ones; returns the assignments dropped.
function noteGateSession(next, { assignment, role, now, forPr = null }) {
  const list = Array.isArray(next.private?.gate_sessions) ? next.private.gate_sessions.filter(entry => entry.assignment !== assignment) : [];
  list.push({ assignment, role, at: timeText(now) ? now : new Date().toISOString(), host: null, session: null, closed_at: null });
  const dropped = [];
  while (list.length > GATE_SESSIONS_LIMIT) {
    const closed = list.findIndex(entry => entry.closed_at);
    dropped.push(list.splice(closed >= 0 ? closed : 0, 1)[0].assignment);
  }
  next.private = { ...require('./landing-route.cjs').fixRound(next.private, { assignment, role, forPr }), gate_sessions: list };
  return dropped;
}

// The heads a review has come back on, in any job: each recorded verdict's, and each G2 return's, recorded as a verdict yet or not
// (#1808 row 150: after a push, a task whose return was still to consume read as never reviewed).
function reviewedHeads(doc) {
  return new Set(jobsOf(doc).views().flatMap(({ doc: view }) => [...(view?.review?.verdicts || []).map(verdict => verdict.head),
    ...(view?.gate?.returns || []).filter(entry => isSha(entry.at_head) && assignmentRole(view, entry.assignment) === 'G2').map(entry => entry.at_head)]));
}

// The gate entries whose assignment is finished, those whose chat still has live work and the returned heads no
// pass saw (gate-chat-close.cjs), each read inside its own job; those due to close are the finished ones whose
// chat works in no job. A UAT owed at one of a builder's heads keeps its gate open.
const uatOwedAt = (doc, heads) => OWED_UAT_STATES.includes(doc.uat?.state) && heads.has(doc.uat.at_head) && !AGENT_UAT_HANDED.includes(agentUatAt(doc, doc.uat.at_head));
function gateChatRule(name, doc) {
  const live = LIVE_GATE_STATES.includes(doc?.gate?.state) ? doc.gate.assignment?.id ?? null : null;
  return require('./gate-chat-close.cjs')[name](doc, { ...taskPrHeads(doc), uatOwedAt, recordsNoClose: entry => entry.host === 'codex-exec', live, over: TERMINAL_LIFECYCLES.includes(doc?.lifecycle) });
}
const inEachJob = (name, doc) => jobsOf(doc).views().flatMap(({ doc: view }) => gateChatRule(name, view));
const finishedGatesOf = doc => inEachJob('finishedGatesOf', doc);
const workingGates = doc => inEachJob('workingGates', doc);
// The chats at work on a task, each with whether its interrupt frees a lane: counted over `seen` ({ parent, docs, board }, every task), or
// where only the task's own document is held as if it were the only one, until the next pass counts them all.
function workingChats(doc, seen = { parent: { outcomes: [{ issue: doc.issue }] }, docs: new Map([[doc.issue, doc]]), board: { unblocked: new Set([doc.issue]) } }) {
  const freesLane = slice => laneCycles().frees(seen.parent, seen.docs, seen.board, doc.issue, interruptGate(doc, { reason: 'count', slice }));
  return require('./gate-chat-close.cjs').workingChats(jobsOf(doc).views(), { gatesOf: view => gateChatRule('workingGates', view), freesLane });
}
const unseenReturns = doc => inEachJob('unseenReturns', doc);
// Across jobs only a chat known by its session counts as the same one: a chat recorded without an ID never hides
// another job's.
function closeDueOf(doc) {
  const sessions = list => new Set(list.map(entry => entry.session));
  const anywhere = sessions(workingGates(doc).filter(entry => entry.session));
  return jobsOf(doc).views().flatMap(({ doc: view }) => {
    const own = sessions(gateChatRule('workingGates', view));
    return gateChatRule('finishedGatesOf', view).filter(({ entry }) => !own.has(entry.session) && !anywhere.has(entry.session));
  });
}

// The controller records a gate's host session after launching it (host, and session when the host
// gives one), that it saw the session still working (`seen`, INT-TK421-1520: the open sessions of the
// live assignment get seen_at, which the status rule counts as a checkpoint), or its close (`closed`).
// Re-recording the same values or a second close is a no-op (null); other values need `replace` with a
// reason. seen_at is a key older Toolkit readers refuse, so `seen` is refused until the binding's
// min_toolkit reaches the release that reads it (`readersReady`, programme-readers.cjs). The controller's own
// sessions (the parent's holder, its earlier holders and the calling session's own host ID,
// `controllerSessions`) are never recorded as a gate's.
function recordGateSession(doc, { assignment, host = null, session = null, closed = false, seen = false, readersReady: ready = false, replace = false, reason = null, now = null, controllerSessions = [], computer = null } = {}) {
  if (!ASSIGNMENT_ID.test(String(assignment || ''))) throw new ProgrammeError('USAGE', 'gate-session needs --assignment <id>.');
  if ([Boolean(closed), Boolean(host), Boolean(seen)].filter(Boolean).length !== 1) throw new ProgrammeError('USAGE', 'gate-session needs exactly one of --host <host> (after the launch), --seen (after seeing it still working) or --closed (after the close).');
  if ((closed || seen) && (session || replace || reason)) throw new ProgrammeError('USAGE', `gate-session --${closed ? 'closed' : 'seen'} takes no --host-session, --replace or --reason.`);
  if (session && !host) throw new ProgrammeError('USAGE', '--host-session goes with --host.');
  if (replace && !isText(String(reason ?? '').trim())) throw new ProgrammeError('USAGE', 'gate-session --replace needs --reason <why>.');
  if (reason && !replace) throw new ProgrammeError('USAGE', '--reason goes with --replace on gate-session.');
  if (host && !GATE_SESSION_HOSTS.includes(host)) throw new ProgrammeError('USAGE', `--host must be one of ${GATE_SESSION_HOSTS.join(', ')}.`);
  if (session && !hostSessionValid(host, session)) {
    throw new ProgrammeError('USAGE', host === 'claude-code'
      ? '--host-session for claude-code must be the app\'s own session ID: local_ and a lowercase UUID.'
      : '--host-session must be 8 to 80 letters, digits, _ or -.');
  }
  if (session && controllerSessions.filter(isText).includes(session)) {
    throw new ProgrammeError('ROLE_REFUSED', 'That is a controller session of this programme, never a gate\'s: a gate session is the one the controller launched.');
  }
  const next = clone(doc);
  const list = Array.isArray(next.private?.gate_sessions) ? next.private.gate_sessions : [];
  const entry = list.find(item => item.assignment === assignment);
  if (!entry) {
    throw new ProgrammeError('STALE_ASSIGNMENT', `#${next.issue} has no gate session entry for assignment ${assignment}: assign and reopen add one, and assignments issued before this Toolkit, or dropped past the newest ${GATE_SESSIONS_LIMIT}, have none.`);
  }
  if (closed) {
    if (entry.closed_at) return null;
    entry.closed_at = timeText(now) ? now : new Date().toISOString();
    return next;
  }
  if (seen) {
    if (!ready) throw new ProgrammeError('READERS_NOT_READY', `gate-session --seen writes a key older Toolkit copies refuse, so it waits until the binding's min_toolkit is ${require('./programme-readers.cjs').NEW_READERS_SINCE} or later. Until then, record the task on hold or blocked, or dispose its TASK_IDLE with the reason.`);
    if (!jobsOf(next).live().some(({ doc: view }) => view.gate.assignment?.id === assignment && ['ASSIGNED', 'ACTIVE'].includes(view.gate.state))) throw new ProgrammeError('GATE_STATE', `Assignment ${assignment} is not the assigned or active gate of #${next.issue}, so it cannot be seen working.`);
    const open = list.filter(item => item.assignment === assignment && !item.closed_at);
    if (!open.length) throw new ProgrammeError('GATE_STATE', `The session of assignment ${assignment} on #${next.issue} is already recorded as closed.`);
    const at = timeText(now) ? now : new Date().toISOString();
    // Seen working, so whatever stopped it is over.
    for (const item of open) { item.seen_at = at; delete item.stopped; }
    return next;
  }
  if (entry.closed_at) throw new ProgrammeError('GATE_STATE', `The session of assignment ${assignment} on #${next.issue} is already recorded as closed.`);
  const wanted = session || null;
  if (entry.host === host && entry.session === wanted) return null;
  if (entry.host && !replace) {
    throw new ProgrammeError('GATE_SESSION_RECORDED', `Assignment ${assignment} on #${next.issue} already has its ${entry.host} session recorded${entry.session ? '' : ' (no session ID)'}. To change it: gate-session --issue ${next.issue} --assignment ${assignment} --host <host> [--host-session <id>] --replace --reason <why>.`);
  }
  Object.assign(entry, { host, session: wanted });
  delete entry.stopped;
  if (computer) entry.computer = computer; else delete entry.computer;
  if (replace) entry.reason = require('./programme-queue-answers.cjs').replacedReason(entry.reason, String(reason).trim(), JOURNAL_TEXT_LIMIT);
  return next;
}

// Adds the heads a pass saw (`seen`, from PR discovery, then the tracked PR's head) to the task's
// private.pr_heads. A head already listed keeps its place; only the task's own PRs stay listed. Past the
// limit the first to stay is the head an owed UAT names, then each open PR's head, its heads that carry a
// review verdict or that a gate returned at, each finished PR's head, and the other heads since pushed over, newest first. That order never turns on which heads the list already held, so a
// pass that sees nothing new picks the same ones and writes nothing.
function notePrHeads(child, seen = []) {
  const own = [child.pr, ...(child.prs || [])].filter(pr => isInt(pr?.number, 1));
  const task = new Set(own.map(pr => pr.number));
  const heads = [];
  const now = [...seen, { pr: child.pr?.number, head: child.pr?.head }];
  for (const entry of [...(child.private?.pr_heads || []), ...now]) {
    if (task.has(entry.pr) && isSha(entry.head) && !heads.some(kept => kept.head === entry.head)) heads.push({ pr: entry.pr, head: entry.head });
  }
  if (heads.length > PR_HEADS_LIMIT) {
    const open = new Set(own.filter(pr => ['OPEN', 'DRAFT'].includes(pr.state)).map(pr => pr.number));
    const newest = new Map([...heads, ...now.filter(entry => isSha(entry.head))].map(entry => [entry.pr, entry.head]));
    const reviewed = new Set([...reviewedHeads(child), ...jobsOf(child).views().flatMap(({ doc }) => (doc.gate?.returns || []).map(entry => entry.at_head))]);
    const rank = entry => (entry.head === child.uat?.at_head ? 0 : newest.get(entry.pr) === entry.head ? (open.has(entry.pr) ? 1 : 3)
      : open.has(entry.pr) ? (reviewed.has(entry.head) ? 2 : 4) : 5);
    const stay = new Set(heads.map((entry, at) => ({ entry, at, rank: rank(entry) })).sort((a, b) => a.rank - b.rank || b.entry.pr - a.entry.pr || b.at - a.at).slice(0, PR_HEADS_LIMIT).map(({ entry }) => entry));
    heads.splice(0, heads.length, ...heads.filter(entry => stay.has(entry)));
  }
  if (heads.length || child.private?.pr_heads) child.private = { ...child.private, pr_heads: heads };
  return child;
}

// The pull requests and heads a command read live (`seen`) kept on the task, so each job keeps the one it named.
const keepHeads = (next, seen = []) => (next && seen.length ? notePrHeads(withHeads(next, seen)) : next);

// A merged task the controller keeps open on purpose: why, since when, and the merged or closed PRs
// it was set over (the write stamps both). It lives in the child's private part, which every Toolkit
// reader accepts, so no reader refuses a document that carries it; this Toolkit shows it on the task
// page and leaves the task off the work queue's TASK_MERGED_OPEN while the task's finished PRs are
// the ones it covers. A later merge is a new condition: the mark lapses and the finding returns.
// Removed with {"private":{"keep_open":null}}; set again with a new reason to cover a later merge.
function validateKeepOpen(errors, keep) {
  check(errors, isObject(keep), 'private.keep_open must be an object with a reason');
  if (!isObject(keep)) return;
  checkShape(errors, keep, { all: ['reason', 'at', 'covers'], optional: ['at', 'covers'] }, 'private.keep_open');
  check(errors, isText(keep.reason) && keep.reason.length <= ATTENTION_NOTE_LIMIT, `private.keep_open.reason must be text of at most ${ATTENTION_NOTE_LIMIT} characters`);
  // The reason is drawn on the public task page, so it gets the public free-text screen.
  if (isText(keep.reason)) {
    for (const [held, what] of [['\\', 'a path'], ['@', 'an @ (an address or a mention)'], ['://', 'an address']]) check(errors, !keep.reason.includes(held), `private.keep_open.reason holds ${what}`);
    check(errors, !HOST_LIKE.test(keep.reason), 'private.keep_open.reason holds something that reads as a host name');
  }
  check(errors, keep.at === undefined || (isText(keep.at) && Number.isFinite(Date.parse(keep.at))), 'private.keep_open.at must be a date and time');
  check(errors, keep.covers === undefined || (Array.isArray(keep.covers) && keep.covers.length <= KEEP_OPEN_COVERS && keep.covers.every(number => isInt(number, 1))
    && new Set(keep.covers).size === keep.covers.length), `private.keep_open.covers must list at most ${KEEP_OPEN_COVERS} different PR numbers`);
}

// The task's merged or closed PR numbers, in order.
const finishedPrs = doc => [...new Set([doc?.pr, ...(Array.isArray(doc?.prs) ? doc.prs : [])]
  .filter(pr => isInt(pr?.number, 1) && ['MERGED', 'CLOSED'].includes(pr.state)).map(pr => pr.number))].sort((a, b) => a - b);

// Stamps a keep-open mark on every write: one that adds it or changes its reason gets the write time
// and the task's finished PRs; one that keeps the reason keeps both from the stored mark, whatever the
// write supplied.
function stampKeepOpen(previous, next, now) {
  const keep = next?.private?.keep_open;
  if (!isObject(keep)) return next;
  const before = previous?.private?.keep_open;
  const kept = isObject(before) && before.reason === keep.reason && before.at && Array.isArray(before.covers);
  next.private = { ...next.private, keep_open: { ...keep, at: kept ? before.at : now, covers: kept ? before.covers : finishedPrs(next).slice(-KEEP_OPEN_COVERS) } };
  return next;
}

// The write-time stamps of a child document's private part.
// `readers`: the binding's min_toolkit reads the keys added after the readers-first release
// (newReadersReady); only then is `private.agent_uat.at` written, since older copies refuse it. `facts`: it is at
// FINDING_FACTS_READERS_SINCE, so a return and a slice's next step keep their times too.
function stampChild(previous, next, now, { readers = false, facts = false } = {}) {
  drift().stampNextAction(previous, next, now, { facts });
  stampAgentUat(previous, next, now, readers);
  stampWork(previous, next, now);
  stampBlockers(previous, next, now);
  return stampKeepOpen(previous, next, now);
}

// The heads noted on the task's open PRs (private.pr_heads), as sorted [pr, head] pairs. A merged or
// closed PR's heads are left out, so noting an old PR's head is no work; its merge is, through `prs`.
function openPrHeads(doc) {
  const open = new Set([doc.pr, ...(doc.prs || [])].filter(pr => isObject(pr) && ['OPEN', 'DRAFT'].includes(pr.state)).map(pr => pr.number));
  return (doc.private?.pr_heads || []).filter(entry => open.has(entry?.pr)).map(entry => [entry.pr, entry.head ?? null])
    .sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])));
}

// The facts that are real work on a task (INT-TK421-1507, narrowed by INT-TK1467-5): its gate (role,
// state, assignment, returns), PRs (number, state, head), every head the passes noted on the task's open
// PRs (private.pr_heads: a push to any open task PR, stacked ones included, is work), review verdicts, UAT
// and the agent's UAT result. The controller's records (lifecycle, blockers, release, ticked rows, next
// actions) and bookkeeping (journals seen, private stamps, pending effects, attention, the Toolkit version
// stamp) are left out.
function workDigest(doc) {
  const agent = doc.private?.agent_uat;
  const gateOf = (gate = {}) => ({ role: gate.role ?? null, state: gate.state ?? null, assignment: gate.assignment?.id ?? null, returns: (gate.returns || []).map(entry => [entry.return_id ?? null, entry.consumed ?? null, entry.verdict ?? null]) });
  const named = jobsOf(doc).views().filter(({ name }) => name !== MAIN);
  return JSON.stringify(canonical({
    gate: gateOf(doc.gate || {}),
    ...(named.length ? { jobs: named.map(({ name, doc: view }) => [name, gateOf(view.gate), view.review.verdicts]) } : {}),
    prs: [doc.pr, ...(doc.prs || [])].filter(isObject).map(pr => [pr.number ?? null, pr.state ?? null, pr.head ?? null]),
    heads: openPrHeads(doc),
    review: doc.review?.verdicts || [],
    uat: doc.uat || null,
    agent: isObject(agent) ? [agent.state ?? null, agent.at_head ?? null] : null,
  }));
}

// Stamps `private.worked_at` when a write changes real work (workDigest), so Last Updated moves only
// then; a write of bookkeeping alone keeps the earlier stamp. A new document gets none until its first
// real work, and shows its last write until then.
// A write's time as a UTC time, from the clock's string, Date or milliseconds; null when it has none.
function stampTime(now) {
  const ms = typeof now === 'number' ? now : now instanceof Date ? now.getTime() : Date.parse(String(now ?? ''));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function stampWork(previous, next, now) {
  if (!previous || !isObject(next.private)) return;
  if (workDigest(previous) === workDigest(next)) {
    // A document from before the stamp takes its last write as its last work on its first bookkeeping
    // write, so from then on bookkeeping no longer moves Last Updated.
    const kept = previous.private?.worked_at || stampTime(previous.volatile?.written_at);
    if (kept && next.private.worked_at !== kept) next.private = { ...next.private, worked_at: kept };
    return;
  }
  const at = stampTime(now);
  if (at) next.private = { ...next.private, worked_at: at };
}

// Stamps when the agent's UAT result was recorded (`private.agent_uat.at`): a write that sets a new
// state, head or evidence (a new run) takes the write's time, so a STARTED agent UAT reads as work in
// progress for a day. Until the binding's min_toolkit reads the key (`readers`), no write adds it.
function stampAgentUat(previous, next, now, readers = false) {
  const record = next.private?.agent_uat;
  if (!isObject(record)) return;
  const before = previous?.private?.agent_uat;
  if (!readers) {
    if (record.at !== undefined && record.at !== before?.at) { const { at: _at, ...rest } = record; next.private = { ...next.private, agent_uat: rest }; }
    return;
  }
  const same = isObject(before) && before.state === record.state && before.at_head === record.at_head && before.evidence === record.evidence;
  const at = same ? before.at : stampTime(now) ?? undefined;
  if (at === undefined || record.at === at) return;
  next.private = { ...next.private, agent_uat: { ...record, at } };
}

// Stamps when a write changed the task's blockers (private.blockers_at), so an UNBLOCKED raised for the
// blockers it listed before counts as met no more (boardFacts) and the next full pass raises it afresh
// when the new ones are met (diffBlockers). The child's private part takes keys older readers do not
// know, so no reader refuses it.
function stampBlockers(previous, next, now) {
  const at = Date.parse(String(now ?? '')), time = new Date(Number.isFinite(at) ? at : Date.now()).toISOString();
  if (next && previous && JSON.stringify(previous.blockers || []) !== JSON.stringify(next.blockers || [])) next.private = { ...next.private, blockers_at: time };
  require('./programme-freed-tasks.cjs').stampFreed(previous, next, time);
  return idleStatus().stamp(previous, next, time);
}

// A mark holds while every finished PR on the task is one it was set over.
const keptOpen = doc => {
  const keep = doc?.private?.keep_open;
  if (!isObject(keep) || !isText(keep.reason) || !Array.isArray(keep.covers)) return false;
  const covered = new Set(keep.covers);
  return finishedPrs(doc).every(number => covered.has(number));
};
const keptSince = doc => {
  const at = Date.parse(doc.private.keep_open.at || '');
  return Number.isFinite(at) ? ` (since ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')}Z)` : '';
};

const isOptionalText = (value, limit = JOURNAL_TEXT_LIMIT) => value === null || (isText(value) && value.length <= limit);

function validateJournal(doc) {
  const errors = [];
  check(errors, isObject(doc), 'journal must be an object');
  if (!isObject(doc)) return errors;
  checkShape(errors, doc, 'journal', 'journal');
  screenSecrets(errors, doc, 'journal');
  check(errors, doc.schema === SCHEMA.journal, `schema must be ${SCHEMA.journal}`);
  check(errors, REPO.test(String(doc.repository || '')), 'repository must be owner/name');
  check(errors, isInt(doc.issue, 1), 'issue must be an issue number');
  check(errors, ASSIGNMENT_ID.test(String(doc.assignment || '')), 'assignment must be an assignment id');
  check(errors, SESSION_HASH.test(String(doc.session_hash || '')), 'session_hash must be 16 hex characters');
  check(errors, doc.completion_mode === 'native', 'completion_mode must be native');
  check(errors, optional(doc.route, value => isObject(value) && optional(value.model, isText) && optional(value.effort, isText) && typeof value.read_back === 'boolean'), 'route must hold model, effort and read_back, or be null');
  checkShape(errors, doc.route, 'journal_route', 'route');
  check(errors, isInt(doc.seq, 1), 'seq must be a whole number from 1');
  const point = doc.checkpoint;
  check(errors, optional(point, value => isObject(value) && optional(value.branch, isText) && optional(value.head, isSha) && optional(value.tree, isSha)
    && optional(value.dirty, v => typeof v === 'boolean') && optional(value.ahead, v => isInt(v)) && optional(value.behind, v => isInt(v))), 'checkpoint must hold branch, head, tree, dirty, ahead and behind, or be null');
  checkShape(errors, point, 'checkpoint', 'checkpoint');
  check(errors, Array.isArray(doc.returns) && doc.returns.length <= JOURNAL_RETURNS_LIMIT, `returns must be a list of at most ${JOURNAL_RETURNS_LIMIT}`);
  const ids = new Set();
  for (const [index, entry] of (Array.isArray(doc.returns) ? doc.returns : []).entries()) {
    checkShape(errors, entry, 'journal_return', `returns[${index}]`);
    check(errors, isObject(entry) && RETURN_ID.test(String(entry.return_id)), `returns[${index}].return_id must be a return id`);
    check(errors, !ids.has(entry?.return_id), `returns[${index}].return_id is repeated`);
    ids.add(entry?.return_id);
    check(errors, optional(entry?.verdict_requested, value => REQUESTED_VERDICTS.includes(value)), `returns[${index}].verdict_requested must be ${REQUESTED_VERDICTS.join(', ')} or null`);
    check(errors, optional(entry?.at_head, isSha), `returns[${index}].at_head must be a full 40-character SHA or null`);
    check(errors, isOptionalText(entry?.next_action), `returns[${index}].next_action must be text of at most ${JOURNAL_TEXT_LIMIT} characters or null`);
    check(errors, Array.isArray(entry?.blockers) && entry.blockers.every(value => isText(value) && value.length <= JOURNAL_TEXT_LIMIT), `returns[${index}].blockers must be a list of text`);
  }
  check(errors, optional(doc.last_error, value => isObject(value) && ERROR_CODE.test(String(value.code)) && isText(value.at)), 'last_error must hold code and at, or be null');
  checkShape(errors, doc.last_error, 'journal_error', 'last_error');
  check(errors, optional(doc.volatile, isObject), 'volatile must be an object');
  return errors;
}

function assertValid(kind, doc) {
  const errors = kind === 'parent' ? validateParent(doc) : kind === 'journal' ? validateJournal(doc) : validateChild(doc);
  const which = kind === 'parent' ? doc?.parent_issue : doc?.issue;
  // Readers first (INT-TK421-1521): a document this copy cannot read may come from a newer Toolkit.
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The ${kind} state document${isInt(which, 1) ? ` for #${which}` : ''} is invalid: ${errors[0]}. If a newer Toolkit wrote it, refresh Toolkit (setup toolkit) on this computer and run again`, { errors });
  return doc;
}

// The one refusal for a missing or unsupported store kind: what a store must be and what works
// without one. Only a plain kind word is echoed, never any other value from the binding.
const STORE_NEEDED = 'Toolkit governance keeps its programme state in a private GitHub repository (store.kind "github"); a folder or drive can hold evidence copies but not this state. Without such a store, leave governance off.';
function storeKindProblem(store, enabled) {
  if (store === undefined) return `the binding names no evidence store: ${STORE_NEEDED}`;
  const kind = isObject(store) && typeof store.kind === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(store.kind) ? `store.kind "${store.kind}"` : 'store.kind';
  return enabled ? `${kind} is not supported: ${STORE_NEEDED}`
    : `${kind} is not supported: a store block must name a private GitHub repository (store.kind "github"). Governance is off here, so it needs no store: remove the block or make it a github store.`;
}

// A binding is v1 (one parent, always enabled) or v2 (`governance` enabled or disabled, and
// `parents` as [{ issue, record_prefix, writer_prefix? }]; children come from native sub-issues, never
// the binding). A valid enabled v2 binding is returned with the v1 fields the reconciler reads
// (parent_issue, record_prefix, writer_prefix) taken from its first parent; a disabled one carries
// only its identity and is never used for programme records.
function validateBinding(binding) {
  const errors = [];
  check(errors, isObject(binding), 'binding must be an object');
  let normalized = binding;
  if (isObject(binding)) {
    const v2 = binding.schema === SCHEMA.bindingV2;
    check(errors, binding.schema === SCHEMA.binding || v2, `schema must be ${SCHEMA.binding} or ${SCHEMA.bindingV2}`);
    check(errors, REPO.test(String(binding.repository || '')), 'repository must be owner/name');
    let enabled = true;
    if (v2) {
      if (binding.parent_lifecycle !== undefined) {
        const policy = binding.parent_lifecycle;
        check(errors, isObject(policy) && Object.keys(policy).length === 2 && ['reopen_incomplete', 'complete_when_children_closed'].every(key => typeof policy[key] === 'boolean'), 'parent_lifecycle must explicitly name reopen_incomplete and complete_when_children_closed booleans');
      }
      check(errors, binding.detach_finished_children === undefined || typeof binding.detach_finished_children === 'boolean', 'detach_finished_children must be true or false');
      const unknown = Object.keys(binding).filter(key => !BINDING_V2_KEYS.includes(key));
      check(errors, unknown.length === 0, `${keyNames(unknown)} ${unknown.length === 1 ? 'is' : 'are'} not a version 2 binding key`);
      if (binding.state !== undefined) validateStateBlock(errors, binding);
      check(errors, ['enabled', 'disabled'].includes(binding.governance), 'governance must be enabled or disabled');
      enabled = binding.governance === 'enabled';
      for (const key of ['parent_issue', 'record_prefix', 'writer_prefix']) check(errors, binding[key] === undefined, `${key} belongs to v1; v2 lists parents`);
      const parents = binding.parents;
      check(errors, enabled ? Array.isArray(parents) && parents.length > 0 : parents === undefined || Array.isArray(parents), enabled ? 'parents must list at least one parent issue' : 'parents must be a list');
      if (Array.isArray(parents)) {
        parents.forEach((entry, index) => {
          check(errors, isObject(entry) && Object.keys(entry).every(key => ['issue', 'record_prefix', 'writer_prefix'].includes(key)), `parents[${index}] may hold only issue, record_prefix and writer_prefix`);
          check(errors, isObject(entry) && isInt(entry.issue, 1), `parents[${index}].issue must be an issue number`);
          check(errors, isObject(entry) && PREFIX.test(String(entry.record_prefix || '')), `parents[${index}].record_prefix must be a record prefix`);
          check(errors, isObject(entry) && (entry.writer_prefix === undefined || (typeof entry.writer_prefix === 'string' && PREFIX.test(entry.writer_prefix))), `parents[${index}].writer_prefix must be a record prefix`);
        });
        check(errors, new Set(parents.map(entry => (isObject(entry) ? entry.issue : null))).size === parents.length, 'parents must not repeat an issue');
      }
    } else {
      check(errors, binding.governance === undefined && binding.parents === undefined, 'governance and parents belong to v2');
      check(errors, binding.parent_lifecycle === undefined, 'parent_lifecycle belongs to v2');
      check(errors, binding.detach_finished_children === undefined, 'detach_finished_children belongs to v2');
      check(errors, isInt(binding.parent_issue, 1), 'parent_issue must be an issue number');
      check(errors, PREFIX.test(String(binding.record_prefix || '')), 'record_prefix must be a record prefix');
      check(errors, PREFIX.test(String(binding.writer_prefix || '')), 'writer_prefix must be a record prefix');
    }
    const store = binding.store;
    if (enabled || store !== undefined) {
      if (!isObject(store) || !Object.hasOwn(STORE_BACKENDS, store.kind)) errors.push(storeKindProblem(store, enabled));
      else {
        check(errors, REPO.test(String(store.repository || '')), 'store.repository must be owner/name');
        check(errors, isText(store.branch) && !/\s|\.\./.test(store.branch), 'store.branch must be a branch name');
        check(errors, /^(?:[A-Za-z0-9_.-]+\/)+$/.test(String(store.path || '')) && !String(store.path).split('/').includes('..'), 'store.path must be a relative folder ending in /');
        check(errors, String(store.repository || '').toLowerCase() !== String(binding.repository || '').toLowerCase(), 'store.repository must be a separate repository');
      }
    }
    if (enabled || binding.required_checks !== undefined) check(errors, Array.isArray(binding.required_checks) && binding.required_checks.every(isText), 'required_checks must be a list of check names');
    // Deprecated and ignored: older bindings that carry it must still validate.
    check(errors, optional(binding.paid_security, value => ['off', 'on'].includes(value)), 'paid_security must be off or on');
    const updates = binding.dependency_updates;
    if (updates !== undefined) {
      check(errors, isObject(updates) && Object.keys(updates).every(key => ['auto_merge', 'github_actions', 'hold'].includes(key)), 'dependency_updates may hold only auto_merge, github_actions and hold');
      check(errors, isObject(updates) && optional(updates.auto_merge, value => ['off', 'patch-minor'].includes(value)) && optional(updates.github_actions, value => ['auto-merge', 'owner'].includes(value)), 'dependency_updates.auto_merge must be off or patch-minor, and github_actions auto-merge or owner');
      // The held-package list: packages whose Dependabot updates never auto-merge, whatever auto_merge
      // says, so a vetted package waits for its vet and the owner's merge (dependency-auto-merge.yml).
      check(errors, !isObject(updates) || updates.hold === undefined || (v2 && Array.isArray(updates.hold) && updates.hold.every(name => typeof name === 'string' && HELD_PACKAGE.test(name)) && new Set(updates.hold).size === updates.hold.length), 'dependency_updates.hold must be a list of package names, each listed once, in a version 2 binding');
    }
    // The repository's task auto-merge switch (a missing key is off) and merge train switch (a
    // missing key is on, but only while governance is enabled).
    const taskPrs = binding.task_prs;
    if (taskPrs !== undefined) check(errors, v2 && isObject(taskPrs) && Object.keys(taskPrs).every(key => ['auto_merge', 'merge_train', 'ask_owner'].includes(key)) && optional(taskPrs.auto_merge, value => ['off', 'after-gates'].includes(value)) && optional(taskPrs.merge_train, value => ['off', 'on'].includes(value)), 'task_prs may hold only auto_merge (off or after-gates) and merge_train (off or on), with ask_owner (the always-ask list), in a version 2 binding');
    const askList = isObject(taskPrs) && taskPrs.ask_owner !== undefined ? require('./owner-ask.cjs').listProblem(taskPrs.ask_owner) : null;
    check(errors, askList === null, askList);
    // Retired: the answer to the parallel CI shards offer, which Toolkit no longer makes. Nothing reads
    // it; it stays accepted so a binding an older Toolkit wrote stays valid (RETIRED_BINDING_KEYS).
    const ciShards = binding.ci_shards;
    if (ciShards !== undefined) check(errors, v2 && isObject(ciShards) && Object.keys(ciShards).every(key => ['answer', 'offered_at'].includes(key)) && ['yes', 'not-now', 'never'].includes(ciShards.answer) && optional(ciShards.offered_at, value => typeof value === 'string' && !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value)), 'ci_shards may hold only answer (yes, not-now or never) and offered_at (a date and time), in a version 2 binding');
    // The oldest Toolkit release that may read this binding (a cleaned repository needs the installed
    // Toolkit to give sessions its governed rules). toolkit-governance-state.cjs compares it.
    check(errors, optional(binding.min_toolkit, value => v2 && typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value)), 'min_toolkit must be a Toolkit version written as three whole numbers joined by dots, in a version 2 binding');
    const projection = binding.projection;
    if (projection !== undefined) {
      check(errors, isObject(projection) && Object.keys(projection).every(key => ['after_section', 'replace_section'].includes(key)), 'projection may hold only after_section and replace_section');
      check(errors, isObject(projection) && optional(projection.after_section, isText) && optional(projection.replace_section, isText), 'projection.after_section and projection.replace_section must be heading text');
    }
    screenSecrets(errors, binding, 'binding');
    if (!errors.length && v2 && enabled) {
      const first = binding.parents[0];
      normalized = { ...binding, parent_issue: first.issue, record_prefix: first.record_prefix, writer_prefix: first.writer_prefix || first.record_prefix };
    }
  }
  if (errors.length) throw new ProgrammeError('BINDING_INVALID', `${BINDING_FILE} is invalid: ${errors[0]}`, { errors });
  return normalized;
}

// The keys a version 2 binding may carry (binding-v2.schema.json); anything else makes it invalid.
const BINDING_V2_KEYS = Object.freeze(['schema', 'repository', 'governance', 'parents', 'store', 'required_checks', 'paid_security', 'dependency_updates', 'task_prs', 'ci_shards', 'min_toolkit', 'projection', 'state', 'parent_lifecycle', 'detach_finished_children']);

// Retired binding keys: nothing reads them. The reader above still accepts them, so a binding that
// carries one stays valid, but every binding writer (a governance proposal, a switch pull request,
// the cleanup) leaves them out, so a carried key goes with the next change. parent_lifecycle and
// detach_finished_children retired when finished-task tidy-up came with governance. Once no binding
// carries a retired key any more, it leaves this list and the reader, and a binding with it is invalid.
const RETIRED_BINDING_KEYS = Object.freeze(['ci_shards', 'parent_lifecycle', 'detach_finished_children']);
// The binding without its retired keys; one that has none comes back as the same object.
function withoutRetiredKeys(binding) {
  if (!isObject(binding) || !RETIRED_BINDING_KEYS.some(key => Object.hasOwn(binding, key))) return binding;
  return Object.fromEntries(Object.entries(binding).filter(([key]) => !RETIRED_BINDING_KEYS.includes(key)));
}
// Binding text without its retired keys, in its own layout: each retired top-level member (a plain
// value, or an object with no object inside, such as ci_shards) goes with its comma (and its line,
// when it has one), so the pull request shows only those removed lines. Text
// that cannot be parsed or has no retired key comes back as it is; a layout this cannot follow is
// written out whole, so the result always parses to withoutRetiredKeys of the parsed text.
function withoutRetiredKeysText(text) {
  const raw = String(text);
  const bom = raw.startsWith('﻿') ? '﻿' : '';
  let parsed;
  try { parsed = JSON.parse(raw.slice(bom.length)); } catch { return raw; }
  const expected = withoutRetiredKeys(parsed);
  if (expected === parsed) return raw;
  const value = '(?:"(?:[^"\\\\\\r\\n]|\\\\.)*"|-?\\d[\\d.eE+-]*|true|false|null|\\{[^{}]*\\})';
  let edited = raw.slice(bom.length);
  for (const key of RETIRED_BINDING_KEYS.filter(name => Object.hasOwn(parsed, name))) {
    // A member followed by another goes with its own line and trailing comma; the last member goes
    // with the comma before it.
    const before = new RegExp(`(?:\\r?\\n[ \\t]*)?"${key}"\\s*:\\s*${value}\\s*,[ \\t]*`, 'g');
    const after = new RegExp(`,\\s*"${key}"\\s*:\\s*${value}`, 'g');
    const pattern = (edited.match(before) || []).length === 1 ? before : after;
    if ((edited.match(pattern) || []).length !== 1) { edited = null; break; }
    edited = edited.replace(pattern, '');
  }
  let same = false;
  try { same = edited !== null && JSON.stringify(JSON.parse(edited)) === JSON.stringify(expected); } catch { same = false; }
  return same ? `${bom}${edited}` : `${JSON.stringify(expected, null, 2)}\n`;
}

// The public state branch of a version 2 binding: always this branch and folder on the bound
// repository itself, and only beside a private store, which keeps the journals, the private sidecars
// and the checkpoint. A version 1 binding never reads it.
const STATE_BRANCH = 'DO-NOT-DELETE-IF-TOOLKIT-GOVERNANCE-IS-ENABLED';
const STATE_PATH = 'state/';
function validateStateBlock(errors, binding) {
  const block = binding.state;
  check(errors, isObject(block) && Object.keys(block).every(key => ['kind', 'branch', 'path'].includes(key)), 'state may hold only kind, branch and path');
  check(errors, isObject(block) && Object.hasOwn(STATE_BACKENDS, block.kind), `state.kind must be ${Object.keys(STATE_BACKENDS).join(' or ')}`);
  check(errors, isObject(block) && block.branch === STATE_BRANCH, `state.branch must be ${STATE_BRANCH}`);
  check(errors, isObject(block) && block.path === STATE_PATH, `state.path must be ${STATE_PATH}`);
  check(errors, isObject(binding.store), 'state needs store: the private store keeps the journals, the private sidecars and the checkpoint');
}

// Whether a valid binding turns governance on: v1 always, v2 when `governance` is enabled.
function bindingEnabled(binding) {
  return binding.schema === SCHEMA.binding || binding.governance === 'enabled';
}

function loadBinding(repoRoot) {
  const file = path.join(repoRoot, BINDING_FILE);
  if (!fs.existsSync(file)) {
    throw new ProgrammeError('BINDING_MISSING', `This repository has no reconciler binding (${BINDING_FILE.replace(/\\/g, '/')}); every programme.cjs command refuses without it. Only the owner adds the binding, on purpose. Toolkit-governed rules and their issue records are unchanged.`);
  }
  let binding;
  try { binding = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (error) { throw new ProgrammeError('BINDING_INVALID', `${BINDING_FILE} is not valid JSON: ${error.message}`); }
  const valid = validateBinding(binding);
  if (!bindingEnabled(valid)) throw new ProgrammeError('BINDING_DISABLED', `${BINDING_FILE.replace(/\\/g, '/')} sets governance to disabled, so every programme.cjs command refuses. Only an owner-merged pull request turns it back on.`);
  return valid;
}

// ---------------------------------------------------------------------------------------------
// New documents and holder operations (pure)

function newParent({ repository, parentIssue, outcomes = [], releasePlan = null }) {
  return {
    schema: SCHEMA.parent, repository, parent_issue: parentIssue, revision: 0,
    fence: { epoch: 0, holder_prefix: null, holder_session: null },
    release_plan: releasePlan, outcomes, pending_effects: [], private: {},
  };
}

// The line the controller runs on this computer to set a queue number, and the finding in words with it.
function numberCommand(args) {
  return require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand(`${args} --controller --session <id>`);
}
const queueDueText = problems => queueNumbers.dueText(problems, numberCommand);

// A task nobody has placed yet, found by the sweep or filed by governance setup: it has no queue number.
function newOutcome({ issue, parent, ...more }) { return { issue, class: 'COMMITTED', parent, order: queueNumbers.NO_NUMBER, ...more }; }
function lifecycleForClass(cls) {
  if (cls === 'COMPLETED') return 'DONE';
  if (cls === 'RETIRED') return 'RETIRED';
  return 'PLANNED';
}

function newChild({ repository, outcome }) {
  const lifecycle = lifecycleForClass(outcome.class);
  return {
    schema: SCHEMA.childV2, repository, issue: outcome.issue, revision: 0,
    fence: { epoch: 0, holder_prefix: null, holder_session: null },
    lifecycle, release: null,
    gate: { role: null, state: null, session_id: null, route: null, returns: [] },
    candidate: { branch: null, head: null, tree: null, base: null },
    pr: { number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } },
    prs: [],
    uat: { state: null, at_head: null },
    review: { state: null, verdicts: [] },
    blockers: [],
    next_action: lifecycle === 'DONE' ? 'None: completed' : lifecycle === 'RETIRED' ? 'None: retired' : 'Controller: admit and plan this outcome',
    pending_effects: [],
    private: {},
  };
}

// The reserved holder of a parent that setup created: no controller holds it until a takeover. Setup
// writes it once. No session may use this name or its hash, and only a refresh by the stored hash acts as it.
const SETUP_HOLDER = 'toolkit-setup';

// The writer may change this document: its own holder, or (for a child) the parent's holder.
// The fence orders cooperating Toolkit writers that act as the same GitHub account; it does not
// authenticate anyone.
// A refresh writer (refreshWriter) acts by the stored hash of the holder's session; nothing else may.
function isHolder(doc, writer) {
  if (!writer || !doc?.fence?.holder_session || doc.fence.holder_prefix !== writer.prefix) return false;
  if (writer.by_hash === true) return SESSION_HASH.test(String(writer.session_hash || '')) && sessionHashOf(doc.fence.holder_session) === writer.session_hash;
  return doc.fence.holder_session === writer.session;
}

// Decisions (claims, verdicts, acceptance records, answers to findings) need the holder's own session.
const isDecisionHolder = (doc, writer) => writer?.by_hash !== true && isHolder(doc, writer);

// The hash journal names and public state use for a session ID. programme-checkpoint.cjs owns it; it
// is loaded on first use, so this module adds nothing to what a hook loads.
function sessionHashOf(sessionId) {
  return require('./programme-checkpoint.cjs').sessionHash(sessionId);
}

// Whether a session ID, or its hash, is the reserved setup holder.
const isSetupSession = value => value === SETUP_HOLDER || value === sessionHashOf(SETUP_HOLDER);

// The writer `refresh` uses: the parent's current holder, named only by the hash of its session. It
// may bring documents in line with what is recorded and observed, never decide.
function refreshWriter(parentDoc) {
  const { holder_session: session, holder_prefix: prefix } = parentDoc?.fence || {};
  if (!session || !prefix) return null;
  return { by_hash: true, session_hash: sessionHashOf(session), prefix };
}

// A state commit a refresh made ends with this mark, so a takeover can tell the sweep's own commits
// from the controller's. Each store backend adds it where it builds the commit message; a commit
// without it counts as the controller's.
const REFRESH_MARK = ' (refresh)';
const refreshMark = writer => (writer?.by_hash === true ? REFRESH_MARK : '');

function holderDescription(doc, kind = doc?.schema === SCHEMA.parent ? 'parent' : 'child', parentDoc = null) {
  const prefix = doc?.fence?.holder_prefix || 'nobody';
  const epoch = doc?.fence?.epoch ?? 0;
  if (kind === 'parent') return `parent holder (${prefix}, epoch ${epoch})`;
  if (doc?.fence?.holder_session && isHolder(parentDoc, { session: doc.fence.holder_session, prefix })) {
    return `parent holder (${prefix}, epoch ${epoch})`;
  }
  return doc?.fence?.holder_session ? `lane controller ${prefix} (epoch ${epoch})` : `controller (epoch ${epoch})`;
}

function parentRefusal(doc) {
  return `The parent document is held by the ${holderDescription(doc)}. Only that holder writes programme state; other sessions dry-run and report to the controller. A controller stopped by a takeover stops and reports to the owner.`;
}

function authoriseWrite(kind, doc, parentDoc, writer) {
  if (!writer || !(writer.by_hash === true ? SESSION_HASH.test(String(writer.session_hash || '')) : isText(writer.session)) || !PREFIX.test(String(writer.prefix || ''))) {
    throw new ProgrammeError('WRITER_UNKNOWN', 'This write needs --session <this session\'s own id> and a record prefix.');
  }
  if (kind === 'parent') {
    if (doc && !isHolder(doc, writer)) throw new ProgrammeError('STALE_WRITER', parentRefusal(doc));
    return;
  }
  if (doc && isHolder(doc, writer)) return;
  if (parentDoc && isHolder(parentDoc, writer)) return;
  throw new ProgrammeError('STALE_WRITER', `Issue ${doc?.issue ?? ''} is held by the ${holderDescription(doc, 'child', parentDoc)}, and the parent document by the ${holderDescription(parentDoc, 'parent')}. This session holds neither, so the write was refused. ${parentRefusal(parentDoc).split('. ').slice(1).join('. ')}`);
}

// Claim or take over a document's fence: one compare-and-swap that increments the epoch and records
// the holder. Gates are not claimed; the controller assigns them (assignGate).
function claimDocument(doc, writer, { takeover = false, parentDoc = null } = {}) {
  if (writer?.by_hash === true) throw new ProgrammeError('ROLE_REFUSED', 'A refresh acts by the stored holder hash and never claims a document.');
  const next = clone(doc);
  const held = Boolean(next.fence.holder_session);
  if (isHolder(next, writer)) return null;
  if (held && !takeover) {
    throw new ProgrammeError('CLAIM_HELD', next.schema === SCHEMA.parent
      ? parentRefusal(next)
      : `Issue ${next.issue} is held by the ${holderDescription(next, 'child', parentDoc)}. ${parentRefusal(parentDoc).split('. ').slice(1).join('. ')}`);
  }
  next.fence = { epoch: next.fence.epoch + 1, holder_prefix: writer.prefix, holder_session: writer.session };
  return next;
}

// A lane controller takes the fence of a child the catalogue delegates to its record prefix.
function claimLane(doc, writer, outcome, { takeover = false } = {}) {
  if (writer?.by_hash === true) throw new ProgrammeError('ROLE_REFUSED', 'A refresh acts by the stored holder hash and never claims a document.');
  if (!outcome?.owner_prefix || outcome.owner_prefix !== writer.prefix) {
    throw new ProgrammeError('NOT_DELEGATED', `#${doc.issue} is not delegated to ${writer.prefix}; the catalogue names ${outcome?.owner_prefix || 'no lane'} for it. Report to the controller.`);
  }
  if (isHolder(doc, writer)) return null;
  if (doc.fence.holder_session && doc.fence.holder_prefix === writer.prefix && !takeover) {
    throw new ProgrammeError('CLAIM_HELD', `Issue ${doc.issue} is held by another ${writer.prefix} session (epoch ${doc.fence.epoch}). The lane controller that replaces it uses --takeover after that session stopped.`);
  }
  const next = clone(doc);
  next.fence = { epoch: next.fence.epoch + 1, holder_prefix: writer.prefix, holder_session: writer.session };
  return next;
}

// The holder of the parent may write any child; a lane controller only the child it holds, and only
// when the catalogue delegates that child to its prefix.
function isLaneHolder(child, writer, outcome) {
  return Boolean(child && outcome?.owner_prefix && outcome.owner_prefix === writer?.prefix && isHolder(child, writer));
}

// A recorded head nothing is bound to yet: no gate return, review or UAT names it, in the job that holds the
// tracked pull request (TaskJobs forPr).
function headUnbound(child) {
  if (!child) return true;
  const { gate, uat, review } = jobsOf(child).forPr(child.pr?.number);
  return !(gate?.returns || []).length && !uat?.state && !review?.state && !(review?.verdicts || []).length;
}

function currentGateAccepted(child) {
  const latest = child.gate.returns.at(-1);
  return child.gate.state === 'RETIRED' && Boolean(latest?.consumed && latest.verdict === 'ACCEPT');
}

// The task's completion is accepted once the job that holds its tracked pull request is, and no other job's gate
// is still open: one slice accepted never completes a task another still works on.
function completionAccepted(child) {
  const jobs = jobsOf(child);
  const last = jobs.final();
  return ['G1', 'G2'].includes(last.gate.role) && currentGateAccepted(last) && jobs.over();
}

// Acceptance the controller logged without a gate lifecycle: a review PASSED whose verdicts at the
// tracked PR head all passed (with no head tracked, the newest verdict passed), and UAT settled on
// record at that head. Only the parent's holder writes review and UAT.
function acceptanceLogged(child) {
  const { review, pr } = jobsOf(child).final();
  const verdicts = pr.head ? review.verdicts.filter(verdict => verdict.head === pr.head) : review.verdicts.slice(-1);
  return review.state === 'PASSED' && verdicts.length > 0 && verdicts.every(verdict => verdict.verdict === 'PASSED')
    && closableUat().includes(uatText(child));
}

const GATE_HISTORY_LIMIT = 20;
const needsReason = (reason, command) => {
  if (!isText(String(reason ?? '').trim())) throw new ProgrammeError('USAGE', `${command} needs --reason <why>.`);
  return String(reason).trim();
};

// The gate trail, kept in `private` (bounded) so the controller can see how each assignment ended and
// when each return was consumed.
function logGate(next, entry) {
  const history = Array.isArray(next.private.gate_history) ? next.private.gate_history : [];
  next.private = { ...next.private, gate_history: [...history, entry].slice(-GATE_HISTORY_LIMIT) };
}

function endAssignment(next, ended, reason = null) {
  const assignment = next.gate.assignment;
  if (!assignment) return;
  logGate(next, { assignment: assignment.id, role: assignment.role, ended, ...(reason ? { reason } : {}) });
}

// The role an earlier assignment had, from the gate trail; null when the trail no longer holds it.
function assignmentRole(doc, id) {
  if (doc.gate.assignment?.id === id) return doc.gate.assignment.role;
  const history = Array.isArray(doc.private?.gate_history) ? doc.private.gate_history : [];
  return history.findLast(entry => entry?.assignment === id && GATE_ROLES.includes(entry.role))?.role || null;
}

function assignmentUsed(doc, id) {
  return doc.gate.returns.some(entry => entry.assignment === id)
    || (Array.isArray(doc.private?.gate_history) && doc.private.gate_history.some(entry => entry?.assignment === id));
}

// Two jobs of a task never share an assignment or a pull request: an assignment ID another job used, or a
// `forPr` another job holds, is refused before job `name` takes it. `seen`: the heads read live (programme-job-heads.cjs).
function refuseShared(doc, name, { assignment, forPr = null, seen = [] }) {
  const jobs = jobsOf(withHeads(doc, seen));
  const used = jobs.ofAssignment(assignment);
  if (used !== null && used !== name) throw new ProgrammeError('USAGE', `Assignment ${assignment} was used before, on ${sliceText(used)} of #${doc.issue}; every assignment needs a new id.`);
  const holder = forPr === null ? null : jobs.holderOf(forPr, name);
  if (holder !== null) throw new ProgrammeError('PR_HELD', `PR #${forPr} belongs to ${sliceText(holder)} of #${doc.issue}, and two jobs never work on one pull request. Nothing was written. Controller: start its fix round there (--slice ${holder}).`);
}

// The controller (or the lane holding this child) issues an assignment. Only the session bound to the
// current assignment may journal; nothing else can make a gate live. `slice` names the job it starts or goes
// on with (assignedJob). What refuses the start is programme-gate-start.cjs refuseAssign.
function assignGate(doc, { slice = null, ...start }) {
  if (!ASSIGNMENT_ID.test(String(start.assignment || ''))) throw new ProgrammeError('USAGE', 'assign needs --assignment <id> (letters, digits, dot, dash or underscore; up to 60).');
  if (!GATE_ROLES.includes(start.role)) throw new ProgrammeError('USAGE', '--role must be G0, G1 or G2.');
  const name = assignedJob(doc, { slice, supersede: start.supersede });
  refuseShared(doc, name, start);
  return keepHeads(changeJob(doc, name, view => assignJob(view, { slice, ...start })), start.seen);
}
// The job an assign acts on: the one `slice` names, new or not; a --supersede that names none replaces the only
// live one, never one of two; anything else is the task's own.
const assignedJob = (doc, { slice = null, supersede = false }) => slice ?? (supersede ? jobsOf(doc).pick(null, view => LIVE_GATE_STATES.includes(view.gate.state), 'assign --supersede') : MAIN);

function assignJob(doc, { slice, assignment, role, supersede = false, reason = null, now = null, forPr = null }) {
  const next = clone(doc);
  const gate = next.gate;
  if (gate.assignment?.id === assignment) {
    if (gate.assignment.role === role && gate.state === 'ASSIGNED' && !supersede) return null;
    throw new ProgrammeError('USAGE', `Assignment ${assignment} is already issued; every assignment needs a new id.`);
  }
  if (assignmentUsed(next, assignment)) throw new ProgrammeError('USAGE', `Assignment ${assignment} was used before; every assignment needs a new id.`);
  if (next.lifecycle === 'RETIRED') throw new ProgrammeError('GATE_STATE', `#${next.issue} is retired. Controller: change its lifecycle before assigning a gate.`);
  gateStart().refuseAssign(next, { assignment, role, supersede, forPr, slice, live: LIVE_GATE_STATES.includes(gate.state) });
  if (supersede) endAssignment(next, 'SUPERSEDED', needsReason(reason, 'assign --supersede'));
  else if (gate.state === 'RETIRED') endAssignment(next, 'ACCEPTED');
  gate.assignment = { id: assignment, role };
  gate.role = role;
  gate.state = 'ASSIGNED';
  gate.session_id = null;
  gate.route = null;
  noteGateSession(next, { assignment, role, now, forPr });
  if (['PLANNED', 'DONE'].includes(next.lifecycle)) next.lifecycle = 'ACTIVE';
  next.next_action = `Executor: bind to assignment ${assignment} and start ${role}`;
  return next;
}

// The controller reopens a gate. An accepted (RETIRED) gate gets a new assignment for its correction,
// in the role `role` names (its own role when none is named), which removes the acceptance; a submitted return is sent back (REOPEN); a gate waiting on the owner
// continues once the controller has recorded the answer. `slice` names the job (reopenedJob).
const REOPENS = ['RETIRED', 'SUBMITTED', 'WAITING_OWNER'];
// The job a reopen acts on: the one `slice` names, else the only one whose gate it can reopen: an accepted gate
// with an assignment for its correction, a returned or waiting one without.
const reopenedJob = (doc, { slice = null, assignment = null }) => jobsOf(doc).pick(slice, view => REOPENS.includes(view.gate.state) && (view.gate.state === 'RETIRED') === Boolean(assignment), 'reopen');
function reopenGate(doc, { slice = null, ...again }) {
  needsReason(again.reason, 'reopen');
  const name = reopenedJob(doc, { slice, assignment: again.assignment });
  if (again.assignment) refuseShared(doc, name, again);
  return keepHeads(changeJob(doc, name, view => reopenJob(view, again)), again.seen);
}

function reopenJob(doc, { reason, assignment = null, role = null, now = null, forPr = null }) {
  const why = needsReason(reason, 'reopen');
  const next = clone(doc);
  const gate = next.gate;
  if (gate.state === 'RETIRED') {
    if (!ASSIGNMENT_ID.test(String(assignment || ''))) throw new ProgrammeError('USAGE', 'Reopening an accepted gate needs --assignment <new id> for the correction.');
    if (gate.assignment?.id === assignment || assignmentUsed(next, assignment)) throw new ProgrammeError('USAGE', `Assignment ${assignment} was used before; every assignment needs a new id.`);
    if (role !== null && !GATE_ROLES.includes(role)) throw new ProgrammeError('USAGE', 'reopen --role takes G0, G1 or G2.');
    endAssignment(next, 'REOPENED', why);
    if (role !== null) gate.role = role;
    gate.assignment = { id: assignment, role: gate.role };
    gate.state = 'ASSIGNED';
    gate.session_id = null;
    gate.route = null;
    noteGateSession(next, { assignment, role: gate.role, now, forPr });
    if (['PLANNED', 'DONE'].includes(next.lifecycle)) next.lifecycle = 'ACTIVE';
    next.next_action = `Executor: bind to assignment ${assignment} and correct ${gate.role}`;
    return next;
  }
  if (assignment) throw new ProgrammeError('GATE_STATE', `--assignment is only for reopening an accepted gate; #${next.issue} is ${gate.state || 'not assigned'}.`);
  if (role !== null) throw new ProgrammeError('USAGE', `--role is only for reopening an accepted gate with a new assignment; #${next.issue} is ${gate.state || 'not assigned'} and keeps role ${gate.role || 'none'}.`);
  if (gate.state === 'SUBMITTED') {
    const pending = gate.returns.filter(entry => !entry.consumed).at(-1);
    if (pending) { pending.consumed = true; pending.verdict = 'REOPEN'; }
    gate.state = 'ACTIVE';
    next.next_action = `Executor: continue ${gate.role}; the next return needs a new return ID`;
    return next;
  }
  if (gate.state === 'WAITING_OWNER') {
    gate.state = 'ACTIVE';
    next.next_action = `Executor: continue ${gate.role} with the owner's answer`;
    return next;
  }
  throw new ProgrammeError('GATE_STATE', `reopen works on an accepted, submitted or waiting gate; #${next.issue} is ${gate.state || 'not assigned'}.`);
}

// The controller (or the lane holding this child) stops a live assignment, for example after a lost
// session. Journals for it are stale from then on. `slice` names the job, needed once more than one is live.
function interruptGate(doc, { reason, slice = null }) {
  needsReason(reason, 'interrupt');
  return changeJob(doc, jobsOf(doc).pick(slice, view => LIVE_GATE_STATES.includes(view.gate.state), 'interrupt'), view => interruptJob(view, { reason }));
}

function interruptJob(doc, { reason }) {
  const why = needsReason(reason, 'interrupt');
  const next = clone(doc);
  if (!LIVE_GATE_STATES.includes(next.gate.state)) {
    throw new ProgrammeError('GATE_STATE', `interrupt stops a live assignment; #${next.issue} is ${next.gate.state || 'not assigned'}.`);
  }
  endAssignment(next, 'INTERRUPTED', why);
  next.gate.state = 'INTERRUPTED';
  next.next_action = `Controller: assign a successor for ${next.gate.role}, or reopen the outcome later`;
  return next;
}

// Recording, consuming and capturing returns (programme-gate-returns.cjs), with what they share with the gate
// commands above.
function gateReturns() {
  const { GateReturns } = require('./programme-gate-returns.cjs');
  return new GateReturns({ LIVE_GATE_STATES, ASSIGNMENT_ID, RETURN_ID, SESSION_HASH, VERDICTS, isDecisionHolder, jobsOf, shortSha,
    changeJob, keepHeads, assignmentRole, logGate, needsReason, clone, journalWhy: code => require('./programme-checkpoint.cjs').journalWhy(code), optional, isInt, isObject, isSha, isText });
}
const recordReturn = (...args) => gateReturns().recordReturn(...args);
const consumeReturn = (...args) => gateReturns().consumeReturn(...args);
const foldJournals = (...args) => gateReturns().foldJournals(...args);

// RFC 7386 merge patch, limited to the named top-level fields. One exception: in a fixed-shape
// field (a candidate, UAT or review), a null for a key the shape requires sets that key to null.
// Deleting it could only end in a refused write, and "head": null is how a patch says "no head yet".
function mergePatch(target, patch, shape = null) {
  if (!isObject(patch)) return clone(patch);
  const required = shape ? shape.all.filter(key => !(shape.optional || []).includes(key)) : [];
  const result = isObject(target) ? clone(target) : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null && required.includes(key)) result[key] = null;
    else if (value === null) delete result[key];
    else result[key] = mergePatch(result[key], value);
  }
  return result;
}

// `writer` and `parentDoc` decide whether a child patch may touch the acceptance records.
function applyPatch(kind, doc, patch, { writer = null, parentDoc = null } = {}) {
  if (!isObject(patch)) throw new ProgrammeError('USAGE', 'The patch must be a JSON object.');
  const allowed = kind === 'parent' ? PATCHABLE_PARENT_FIELDS : PATCHABLE_CHILD_FIELDS;
  const refused = Object.keys(patch).filter(key => !allowed.includes(key));
  if (refused.length) throw new ProgrammeError('PATCH_REFUSED', `These fields cannot be patched: ${keyNames(refused)}. Allowed: ${allowed.join(', ')}.`);
  // Rows are set only by the rows command, which checks the scope record and keeps ids permanent.
  if (kind === 'child' && isObject(patch.private) && Object.hasOwn(patch.private, 'frozen')) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.frozen cannot be patched: the sweep records it from a frozen page and takes it away once the page is open again.');
  }
  if (kind === 'child' && isObject(patch.private) && Object.hasOwn(patch.private, 'rows')) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.rows cannot be patched: set the rows with the rows command (--issue <n> --file <rows> --record <comment id>).');
  }
  if (kind === 'child' && !isDecisionHolder(parentDoc, writer)) {
    const records = Object.keys(patch).filter(key => CONTROLLER_CHILD_FIELDS.includes(key));
    const terminal = Object.hasOwn(patch, 'lifecycle') && (TERMINAL_LIFECYCLES.includes(patch.lifecycle) || TERMINAL_LIFECYCLES.includes(doc.lifecycle));
    if (records.length || terminal) {
      throw new ProgrammeError('ROLE_REFUSED', `Only the holder of the parent document (the controller) records ${[...records, ...(terminal ? ['a DONE or RETIRED lifecycle'] : [])].join(', ')}.`);
    }
  }
  if (kind === 'parent' && ['outcomes', 'outcome'].every(key => Object.hasOwn(patch, key))) {
    throw new ProgrammeError('PATCH_REFUSED', 'A parent patch changes the catalogue with outcomes or outcome, never both.');
  }
  // Queue numbers and the record of who was placed when and why are set only by the number command.
  if (kind === 'parent' && isObject(patch.private) && Object.hasOwn(patch.private, 'queue_numbers')) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.queue_numbers cannot be patched: the number command records why each task has its queue number.');
  }
  if (kind === 'parent' && isObject(patch.private) && Object.hasOwn(patch.private, 'takeovers')) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.takeovers cannot be patched: the takeover writes it, and takeover-steps marks its steps.');
  }
  const next = clone(doc);
  for (const [key, value] of Object.entries(patch)) {
    if (kind === 'parent' && key === 'outcome') next.outcomes = applyOutcomePatch(next.outcomes, value);
    else if (kind === 'parent' && key === 'outcomes' && Array.isArray(value)) {
      const kept = queueNumbers.keepNumbers(next.outcomes, clone(value));
      if (kept.refused) throw new ProgrammeError('PATCH_REFUSED', `${kept.refused}.`);
      next.outcomes = kept.outcomes;
    }
    // Lists and plain values are replaced whole; objects are merge-patched.
    else if (Array.isArray(value) || !isObject(value)) next[key] = clone(value);
    else next[key] = mergePatch(next[key], value, Object.hasOwn(SHAPES, key) ? SHAPES[key] : null);
  }
  if (kind === 'parent') refuseNewLegacy(doc, next);
  if (kind === 'child') guardAgentUat(doc, next, isDecisionHolder(parentDoc, writer));
  if (kind === 'child') refuseLaneWaitBlockers(doc, next, parentDoc);
  // The started mark is the sweep's and the rows command's, and is never cleared (noteStarted).
  if (kind === 'child' && next.private?.started_at !== doc.private?.started_at) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.started_at cannot be patched: the sweep sets it the first time the task reads started, and it is never cleared.');
  }
  // A slice is written only by the gate commands, which keep it apart from the task's other jobs.
  if (kind === 'child' && JSON.stringify(next.private?.jobs) !== JSON.stringify(doc.private?.jobs)) throw new ProgrammeError('PATCH_REFUSED', 'private.jobs cannot be patched: assign, reopen, interrupt and return write a slice.');
  if (kind === 'child' && JSON.stringify(next.private?.fix_round) !== JSON.stringify(doc.private?.fix_round)) throw new ProgrammeError('PATCH_REFUSED', 'private.fix_round cannot be patched: assign and reopen record the pull request --for-pr names.');
  // Last Updated and the blockers' change time are the write's own stamps (stampChild).
  for (const key of ['worked_at', 'blockers_at', 'unblocked_at', 'freed']) {
    if (kind === 'child' && JSON.stringify(next.private?.[key]) !== JSON.stringify(doc.private?.[key])) throw new ProgrammeError('PATCH_REFUSED', `private.${key} cannot be patched: each write stamps it.`);
  }
  // So is the agent UAT's time (stampAgentUat): a record patched without it, or removed, is taken.
  if (kind === 'child' && isObject(next.private?.agent_uat) && next.private.agent_uat.at !== doc.private?.agent_uat?.at) {
    throw new ProgrammeError('PATCH_REFUSED', 'private.agent_uat.at cannot be patched: the write stamps it when the record shows a new run.');
  }
  return next;
}

// A blocker that is the lane's own wait (programme-blockers.cjs laneWait: `task #<n>` naming the task itself
// or the parent, or a wait for a build slot, a free lane or the pick order whatever it names) is never
// written (INT-TK421-1675, -1702; #1808 row 63): on 10 Dec 2026 fifteen such blockers ("task #421:
// ... starts when a build slot frees", a handover note, "task #466: ...") and on 14 Dec six ("pr #2092: build
// slots are full; ...") showed their tasks BLOCKED though each waited only for its own lane. A write that adds one is refused; one already stored may stay
// or be removed, so the write that clears it passes.
function refuseLaneWaitBlockers(previous, next, parentDoc) {
  const { laneWait } = require('./programme-blockers.cjs');
  const before = new Set(Array.isArray(previous.blockers) ? previous.blockers : []);
  const own = { issue: next.issue, parent: Number.isSafeInteger(parentDoc?.parent_issue) ? parentDoc.parent_issue : null };
  const added = (Array.isArray(next.blockers) ? next.blockers : []).filter(text => !before.has(text) && laneWait(text, own));
  if (!added.length) return;
  throw new ProgrammeError('PATCH_REFUSED', `A blocker naming this task (#${next.issue})${own.parent ? ` or the parent (#${own.parent})` : ''}, or waiting for a free lane or the pick order whatever it names, is the lane's own wait, not a prerequisite, so it is never written: ${added.map(text => `"${cutText(text, 120)}"`).join('; ')}. Put that wait (a build slot, a free lane or the pick order, its own gate or a controller handover) in next_action instead; a blocker names another task, a pull request, a Toolkit release or an owner record.`);
}

// Agent UAT first. The agent's UAT record is the controller's, like `uat`: any other writer that
// would add, change or remove it is refused. A record that a write sets must name the owed UAT's
// head, since uatOwer reads only that head. And a write that newly records the owner's UAT PASSED
// at a head needs the agent's PASSED or OWNER_ONLY at that same head, in this write or an earlier
// one. A PASS already on record is left as it is.
function guardAgentUat(previous, next, holder) {
  const recordBefore = JSON.stringify(previous.private?.agent_uat ?? null);
  const recordAfter = JSON.stringify(next.private?.agent_uat ?? null);
  if (!holder && recordBefore !== recordAfter) {
    throw new ProgrammeError('ROLE_REFUSED', 'Only the holder of the parent document (the controller) records private.agent_uat.');
  }
  // Only a write that sets the record is checked: an older record stays as it is when a write only
  // moves the owed UAT to a new head. A malformed record is left to validation, which refuses it.
  const record = next.private?.agent_uat;
  if (recordBefore !== recordAfter && isObject(record) && isSha(record.at_head) && isSha(next.uat?.at_head) && record.at_head !== next.uat.at_head) {
    throw new ProgrammeError('AGENT_UAT_HEAD_MISMATCH', `private.agent_uat is at ${shortSha(record.at_head)}, but the owed UAT is at ${shortSha(next.uat.at_head)}: record the agent's result at the owed UAT's head.`);
  }
  // A PASS with no head is left to validation, which refuses it (a PASS speaks for one head).
  if (next.uat?.state !== 'PASSED' || !isSha(next.uat.at_head) || (previous.uat?.state === 'PASSED' && previous.uat.at_head === next.uat.at_head)) return;
  if (AGENT_UAT_HANDED.includes(agentUatAt(next, next.uat.at_head))) return;
  throw new ProgrammeError('UAT_AGENT_FIRST', `uat PASSED at ${shortSha(next.uat.at_head)} needs the agent's UAT first: record private.agent_uat with state PASSED or OWNER_ONLY, at_head ${next.uat.at_head} and its evidence, in this write or an earlier one.`);
}

// A one-task parent patch, so a write no longer resends the whole catalogue: { issue, ...fields }
// sets each field on that catalogued task (OUTCOME_PATCH_FIELDS; a list is replaced whole) and null
// removes an optional one. Every other task stays byte-identical; validation then checks the values.
function applyOutcomePatch(outcomes, patch) {
  if (!isObject(patch) || !isInt(patch.issue, 1)) throw new ProgrammeError('USAGE', "An outcome patch needs the task's issue number: { \"issue\": <n>, ...fields }.");
  const at = catalogueIndex(outcomes, patch.issue);
  const refused = Object.keys(patch).filter(key => key !== 'issue' && !OUTCOME_PATCH_FIELDS.includes(key));
  if (refused.length) throw new ProgrammeError('PATCH_REFUSED', `An outcome patch cannot set ${keyNames(refused)}. It sets ${OUTCOME_PATCH_FIELDS.join(', ')}; a queue number is set with the number command, and anything else with a whole outcomes patch.`);
  const next = outcomes.map(outcome => clone(outcome));
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'issue') continue;
    if (value === null) delete next[at][key];
    else next[at][key] = clone(value);
  }
  return next;
}

// The catalogue position of a task, or OUTCOME_UNKNOWN.
function catalogueIndex(outcomes, issue) {
  const at = (outcomes || []).findIndex(outcome => outcome.issue === issue);
  if (at < 0) throw new ProgrammeError('OUTCOME_UNKNOWN', `#${issue} is not in the outcome catalogue.`);
  return at;
}

// A write never adds an older class or a saved title: an entry may keep one it already had until it is migrated.
function refuseNewLegacy(previous, next) {
  const had = new Map((previous?.outcomes || []).map(outcome => [outcome.issue, outcome]));
  const outcomes = (Array.isArray(next?.outcomes) ? next.outcomes : []).filter(isObject);
  const named = outcomes.filter(outcome => SAVED_NAMES.some(key => outcome[key] !== undefined && had.get(outcome.issue)?.[key] !== outcome[key]));
  if (named.length) throw new ProgrammeError('PATCH_REFUSED', `${named.map(outcome => `#${outcome.issue}`).join(', ')}: ${SAVED_NAMES.join(' and ')} are gone; the pages show the issue's own title, so rename the issue.`);
  const added = outcomes.filter(outcome => LEGACY_CLASSES.includes(outcome.class) && had.get(outcome.issue)?.class !== outcome.class);
  if (added.length) throw new ProgrammeError('PATCH_REFUSED', `${added.map(outcome => `#${outcome.issue} ${outcome.class}`).join(', ')}: ${LEGACY_CLASSES.join(', ')} are older class names kept only for migration; use ${CLASSES.join(', ')}.`);
}

// The update-parent patch that migrates older classes in one step: each becomes COMMITTED. Every queue number
// stays as it is.
function legacyMigrationPatch(parent) {
  return { outcomes: parent.outcomes.map(outcome => (LEGACY_CLASSES.includes(outcome.class) ? { ...clone(outcome), class: 'COMMITTED' } : clone(outcome))) };
}

// ---------------------------------------------------------------------------------------------
// Release data updates (pure)
//
// One-time document updates each repository's sweep runs by itself, so a document an older Toolkit
// wrote catches up with no controller step. Each entry: id; scope (only 'parent' is run today); needed(doc) and apply(doc), pure, where apply must
// leave needed false; per_pass, how many documents one pass changes. An entry is added here only
// once it is safe unattended in every repository: it never deletes, closes or edits the programme
// file, and never edits the owner's own page text (the DONE WHEN rows conversion stays a controller
// step for that reason). Statuses are never stored by an entry.
const RELEASE_UPDATES = Object.freeze([
  // The older CORE, HARDENING and LATER classes, retired long ago: the same migration the
  // CLASS_LEGACY patch made by hand.
  Object.freeze({ id: 'legacy-task-classes', scope: 'parent', per_pass: 1,
    needed: doc => (doc.outcomes || []).some(outcome => LEGACY_CLASSES.includes(outcome.class)),
    apply: doc => ({ ...clone(doc), outcomes: legacyMigrationPatch(doc).outcomes }) }),
  // The automatic orders and the priority, size and last fields an older Toolkit kept: a queue number is only
  // ever one the controller gave, so a task without the number command's record has none (QUEUE_NUMBER_DUE
  // names it). Remove it, with RETIRED_FIELDS, once no governed store holds one.
  Object.freeze({ id: 'queue-numbers', scope: 'parent', per_pass: 1, needed: queueNumbers.needsClearing, apply: doc => queueNumbers.clearAutomatic(clone(doc)) }),
  // The titles an older Toolkit saved beside each task (SAVED_NAMES): a renamed task kept its old one on the page.
  Object.freeze({ id: 'saved-names', scope: 'parent', per_pass: 1,
    needed: doc => (doc.outcomes || []).some(outcome => SAVED_NAMES.some(key => Object.hasOwn(outcome, key))),
    apply: doc => ({ ...clone(doc), outcomes: doc.outcomes.map(outcome => Object.fromEntries(Object.entries(clone(outcome)).filter(([key]) => !SAVED_NAMES.includes(key)))) }) }),
]);

// Runs the scope entries of registry over docs at the running release. records is the parent's
// private release_updates ({ [id]: { first, last, count, toolkit } }). Returns the documents (changed
// ones replaced), the records, what was applied ([{ id, index }]) and what failed ([{ id, index,
// message }]): a failure stops only its entry, for this pass. A document last written by the copy that
// recorded an entry, or a newer one, is skipped without being read: no write from those copies can
// bring back what the entry changed. One an older copy wrote since is read again.
function runReleaseUpdates({ docs, scope, records = {}, running, now, registry = RELEASE_UPDATES }) {
  const { compareVersions, SEMVER } = require('../../../repo/scripts/toolkit-version.cjs');
  const next = [...docs];
  const kept = clone(records || {});
  const applied = [];
  const failed = [];
  for (const entry of registry.filter(item => item.scope === scope)) {
    let changed = 0;
    for (let index = 0; index < next.length && changed < entry.per_pass; index += 1) {
      const doc = next[index];
      const stamp = doc?.volatile?.toolkit;
      const ran = kept[entry.id]?.toolkit;
      if (SEMVER.test(String(stamp ?? '')) && SEMVER.test(String(ran ?? '')) && compareVersions(stamp, ran) >= 0) continue;
      try {
        if (!entry.needed(doc)) continue;
        const updated = entry.apply(doc);
        if (entry.needed(updated)) throw new ProgrammeError('RELEASE_UPDATE_UNSETTLED', 'the update left the document still needing it');
        next[index] = updated;
        changed += 1;
        const before = kept[entry.id];
        kept[entry.id] = { first: before?.first || now, last: now, count: (before?.count || 0) + 1, toolkit: running };
        applied.push({ id: entry.id, index });
      } catch (error) {
        failed.push({ id: entry.id, index, message: String(error?.message || error).slice(0, 200) });
        break;
      }
    }
  }
  return { docs: next, records: kept, applied, failed };
}

// ---------------------------------------------------------------------------------------------
// Check evaluation (pure): the shared strict reader (required-checks.cjs) every merge path uses.

// Loaded on first use (a check read or a check query built), as every require below the top-level ones is.
function requiredChecks() {
  return require('./required-checks.cjs');
}
// The two lists of a commit's checks GitHub gives, loaded on first use too.
function commitChecks() {
  return require('./commit-checks.cjs');
}

// A read GitHub refused for the workflow runs at a head: it stops, naming the permission it needs, and
// never reads as passed or done (required-checks.cjs). stopIfRunsRefused checks a GraphQL answer; every
// GraphQL transport and batched read calls it before its own error handling. checkContexts stops the same
// way on an answer that hid the runs without refusing them (runsHidden); every check read passes its
// contexts through it.
function runsRefusedError() {
  return new ProgrammeError(requiredChecks().RUNS_REFUSED_CODE, requiredChecks().RUNS_REFUSED);
}
function stopIfRunsRefused(response) {
  if (response?.json?.errors?.length && requiredChecks().runsRefused(response.json.errors)) throw runsRefusedError();
}
// The data of a GraphQL answer, the same for every transport. A failed one throws, and `details.refused` says that GitHub
// refused this account a field (its error type), the one failure a caller may take another route for. `words` adds
// GitHub's own words, which a cloud run's log leaves out.
function graphqlData(response, words = () => '') {
  stopIfRunsRefused(response);
  const errors = response.json?.errors || [];
  if (response.status === 200 && !errors.length && response.json?.data) return response.json.data;
  throw new ProgrammeError('GH_GRAPHQL_FAILED', `GraphQL query failed (${response.status})${words() || '.'}`, { refused: errors.length > 0 && errors.every(error => error?.type === 'FORBIDDEN') });
}
function checkContexts(contexts, workflowRuns = null) {
  if (requiredChecks().runsHidden(contexts, workflowRuns)) throw runsRefusedError();
  return contexts;
}

// Required checks at the exact head. Required = GitHub's isRequired flags plus the binding's list
// (`configured`). Only GitHub Actions can make a check pass; another app, a status, a second workflow
// or event can only fail it, hold it or make it unknown; skipped, neutral, missing, paginated or off-head is never
// GREEN (required-checks.cjs says how each check reads).
// `workflows` is the default branch's workflows folder as the same read gave it (workflowsFromTree): it
// names the one workflow file each required check may pass from. Without it nothing reads GREEN.
function evaluateChecks({ head, rollupOid, contexts = [], complete = true, configured = [], workflows = null }) {
  const names = [...new Set([...(configured || []), ...contexts.map(context => context.name)])].filter(isText);
  const producers = Array.isArray(workflows) ? governanceProtection().requiredCheckProducers(names, workflows) : null;
  return requiredChecks().evaluate({ head, rollupOid, contexts, complete, required: configured, producers });
}

// The governance protection module, loaded on first use: it reads workflow files and places each
// required check's one producing job (P3), the rule evaluateChecks passes checks by.
function governanceProtection() {
  return require('../../../repo/scripts/toolkit-governance-protection.cjs');
}

// ---------------------------------------------------------------------------------------------
// Rendering (pure). Reads an allow-list of public fields only; never `private`, sessions or routes.

const shortSha = sha => (isSha(sha) ? sha.slice(0, 7) : '');

// Free text as one Markdown table-safe line: shortened first, then `&`, `<` and `>` become entities
// (so no comment, marker or tag can be opened) and backslash and `|` are escaped.
function publicText(value) {
  return escapedText(cutText(value, TEXT_LIMIT));
}

// Free text as one line of at most `limit` characters, ending `...` when cut.
function cutText(value, limit) {
  const line = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 3)}...` : line;
}

function escapedText(short) {
  return short.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

// Evidence recorded at an older head than the live PR head is shown as STALE_HEAD; the controller
// records the UAT decision.
function uatText(child) {
  const state = child.uat.state || '-';
  if (!HEAD_BOUND_UAT.includes(child.uat.state)) return state;
  if (!child.uat.at_head) return `${state} (STALE_HEAD, head not recorded)`;
  if (child.pr.head && child.uat.at_head !== child.pr.head) return `${state} (STALE_HEAD, was ${shortSha(child.uat.at_head)})`;
  return state;
}

// A decided review is current only when a verdict was given at the live PR head.
function reviewText(child) {
  const state = child.review.state || '-';
  if (!DECIDED_REVIEW.includes(child.review.state)) return state;
  if (!child.review.verdicts.length) return `${state} (STALE_HEAD, no verdict recorded)`;
  const stale = child.pr.head && !child.review.verdicts.some(verdict => verdict.head === child.pr.head);
  return stale ? `${state} (STALE_HEAD)` : state;
}

// The task's most recently opened PR, whatever its state, or null. GitHub numbers PRs in the order
// they are opened, so the highest number among the tracked PR and the discovered history is it.
function latestPr(child) {
  const numbers = [child?.pr?.number, ...(child?.prs || []).map(pr => pr.number)].filter(number => isInt(number, 1));
  return numbers.length ? Math.max(...numbers) : null;
}

function revisionLine(parent, children) {
  const revs = [...children.values()].sort((a, b) => a.issue - b.issue).map(child => `${child.issue}:${child.revision}`).join(',');
  return `<!-- programme-state parent=${parent.parent_issue}@${parent.revision} children=${revs} -->`;
}

// A row's Status is worked out at render time, never stored (INT-TK421-1507, -1516; taskBand). It is the
// task's one plain state. Only work in flight carries `WORKING · ` (owner, 21 Dec 2026, INT-TK1808-16). A task
// no work has started on (taskStarted) reads `NEXT UP`, or `BLOCKED` where something holds it (INT-TK1808-33). A started task reads `WORKING · IN PROGRESS` while it holds a lane (INT-TK1808-31: work of it moves,
// programme-lane-cycles.cjs), a landing of it is under way or an agent UAT of it runs, and once only the owner's UAT, a
// release, an owner step or the close is left (its reason then starts `Sign-off due`, INT-TK1808-14), `BLOCKED` while a readable
// prerequisite is unmet or the owner owes a decision, `ON HOLD` only while parked on purpose (INT-TK421-1679), `WAITING MERGE`
// once only a landing is left, `UNBLOCKED` when what held it is gone, else `NEXT UP` (programme-idle-status.cjs), each with its reason.
// A finished outcome is COMPLETED or RETIRED. On the graph an IN PROGRESS row also counts the lanes on the task (graphRow). PRs, review and UAT are on the task's own page. The status never orders the rows:
// every open task is listed by its queue number (graphOrder, INT-TK421-1783).
const { IN_PROGRESS: NOW_IN_PROGRESS, BLOCKED: NOW_BLOCKED, ON_HOLD: NOW_ON_HOLD, WAITING_MERGE, UNBLOCKED, NEXT_UP: NOW_NEXT_UP } = queueNumbers.STATUS;
// An agent UAT is at work for this long after its recorded start: nothing records a sign from one.
const AGENT_UAT_HOURS = 24;
// Queue # is last, so a reader that finds a cell by its place (Status, Waiting on) reads the same cells.
function graphHeader() {
  return [require('./issue-closure.cjs').PROGRAMME_GRAPH_HEADER, '|---|---|---|---|---|---|'];
}
// The parent keeps this many COMPLETED rows, the most recent; older ones and every RETIRED row sit
// in archive comments behind one link line.
const GRAPH_COMPLETED_SHOWN = 10;

// `NOW` for an open task work has started on (taskStarted), live or blocked; `QUEUED` for any other open task. No status: its row reads
// NEXT UP or BLOCKED.
const NOT_STARTED = 'QUEUED';
function graphClass(outcome, child) {
  if (!outcome || isFinished(outcome, child)) return '-';
  return taskStarted(child) ? 'NOW' : NOT_STARTED;
}

// True once work on a task has started (INT-TK421-1421): its lifecycle left PLANNED, a gate was
// assigned or returned, a gate session was recorded, its tracked task PR is open or draft, or a DONE
// WHEN row is ticked. Read from stored state alone. A merged PR alone does not count: a task's PR
// history still holds PRs that only mention it, so a never-started task can list merged ones; a PR
// that delivers a row starts the task once the row is ticked. Once started, the task keeps its started
// mark (private.started_at, noteStarted), so a later lower count, a rows set or a closed PR never
// makes it read not started again.
function taskStarted(child) {
  if (!child) return false;
  if (child.private?.started_at) return true;
  if (child.lifecycle !== 'PLANNED' || child.gate?.role || child.gate?.returns?.length || child.private?.gate_sessions?.length) return true;
  if (['OPEN', 'DRAFT'].includes(child.pr?.state)) return true;
  return (child.private?.done_when?.ticked || 0) > 0;
}

// Marks a started task as started for good (INT-TK421-1421): the first time taskStarted reads true, the
// time goes into private.started_at, which no later pass, rows set or shape clears.
function noteStarted(child, at) {
  if (!child || child.private?.started_at || !taskStarted(child)) return child;
  return { ...child, private: { ...child.private, started_at: new Date(Date.parse(at)).toISOString() } };
}

function isFinished(outcome, child) {
  return outcome.class === 'COMPLETED' || outcome.class === 'RETIRED' || Boolean(child && TERMINAL_LIFECYCLES.includes(child.lifecycle));
}

// Whether a task has a gate again after it was completed: the catalogue still calls it COMPLETED, its document does not.
function reopened(child) {
  return !TERMINAL_LIFECYCLES.includes(child.lifecycle) && jobsOf(child).live().length > 0;
}

function isRetired(outcome, child) {
  return outcome.class === 'RETIRED' || child?.lifecycle === 'RETIRED';
}

// Catalogued tasks that still owe work: open on GitHub, or (when GitHub was not read for them) not
// finished in their state document. `docOf` gives a task's document and `issueOf` what GitHub showed.
function unfinishedOutcomes(parent, docOf, issueOf) {
  return parent.outcomes.filter(outcome => {
    const issue = issueOf(outcome.issue);
    return issue ? issue.state !== 'closed' : !isFinished(outcome, docOf(outcome.issue));
  });
}

// True when an unfinished catalogued task sits anywhere under `number` in the catalogue.
function hasUnfinishedDescendant(parent, number, docOf, issueOf) {
  const byIssue = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
  return unfinishedOutcomes(parent, docOf, issueOf).some(outcome => {
    const seen = new Set([outcome.issue]);
    for (let at = outcome.parent; at && !seen.has(at); at = byIssue.get(at)?.parent) {
      if (at === number) return true;
      seen.add(at);
    }
    return false;
  });
}

// A planned outcome with an open or draft PR is already in progress.
function statusText(outcome, child) {
  if (isRetired(outcome, child)) return 'RETIRED';
  if (isFinished(outcome, child)) return 'COMPLETED';
  if (!child) return 'QUEUED';
  return child.lifecycle === 'PLANNED' && !['OPEN', 'DRAFT'].includes(child.pr.state) ? 'QUEUED' : 'IN PROGRESS';
}

// The task's name: its issue's title as GitHub shows it, from the issue as read or, for a task this pass did
// not read, from `titles` (unreadTitles); `#n` only when GitHub has no such issue to read. It is never kept in
// state, so a renamed task is never shown under its old name. taskName is the same title escaped for a table cell.
function taskTitle(outcome, issue, titles) {
  return String(issue?.title || titles?.get(outcome.issue) || `#${outcome.issue}`);
}

function taskName(outcome, issue, titles) {
  return publicText(taskTitle(outcome, issue, titles));
}

// When an outcome finished: the state's completion time, else the issue's close time.
function completedAt(child, issue) {
  return child?.completed_at || issue?.closed_at || null;
}

// When the task was last worked on (Last Updated), as a time in milliseconds, or null: a finished row's completion;
// a started row's last real work (private.worked_at, else its last write until its first real work); a
// queued row none. Read from the task's document alone, so the full pass and the row painter draw the same
// time. No comment moves it (INT-TK1467-5): agents post records with the owner's account, so a comment
// says nothing about work on the task.
function lastUpdatedAt(outcome, child, issue) {
  const at = isFinished(outcome, child) ? completedAt(child, issue)
    : graphClass(outcome, child) === 'NOW' ? child?.private?.worked_at || child?.volatile?.written_at : null;
  const ms = Date.parse(at || '');
  return Number.isFinite(ms) ? ms : null;
}

// A time in milliseconds as the graph shows it: `YYYY-MM-DD HH:MM` in Singapore time.
function sgtMinute(ms) {
  return new Date(ms + 8 * HOUR_MS).toISOString().slice(0, 16).replace('T', ' ');
}
// The same time in a row's short words: the clock alone on the day of `now`, else after its day (`27 Dec 15:00`).
const sgtShort = now => ms => {
  const [day, clock] = [new Date(ms + 8 * HOUR_MS).toUTCString().slice(5, 11).replace(/^0/, ''), sgtMinute(ms).slice(11)];
  return sgtMinute(ms).slice(0, 10) === sgtMinute(now).slice(0, 10) ? clock : `${day} ${clock}`;
};

// The one order of the programme's tasks (INT-TK421-1783): every open task by queue number, lowest first,
// whatever its status (programme-queue-numbers.cjs byNumber: tasks with none last, then by issue), then the
// finished rows (finishedOrder). The graph, CURRENT's In progress list, the native sub-issues, the archive
// parts, the owner waits and the owner steps all list in it. Nested children sort like any other row.
function graphOrder(parent, children, issues) {
  const finished = parent.outcomes.filter(outcome => isFinished(outcome, children.get(outcome.issue)));
  return [...parent.outcomes.filter(outcome => !finished.includes(outcome)).sort(queueNumbers.byNumber), ...finishedOrder(finished, children, issues)];
}

// Finished rows: COMPLETED, then RETIRED, each oldest completion first (unknown times last).
function finishedOrder(finished, children, issues) {
  const when = outcome => completedAt(children.get(outcome.issue), issues.get(outcome.issue));
  const byCompletion = (a, b) => {
    const left = when(a);
    const right = when(b);
    if (left && right && left !== right) return left < right ? -1 : 1;
    if (Boolean(left) !== Boolean(right)) return left ? -1 : 1;
    return a.issue - b.issue;
  };
  const retired = finished.filter(outcome => isRetired(outcome, children.get(outcome.issue)));
  const completed = finished.filter(outcome => !retired.includes(outcome));
  return [...completed.sort(byCompletion), ...retired.sort(byCompletion)];
}

// The controller chores (INT-TK421-1529): a task whose next step is one of these is the controller's to-do
// now, never a lane's work, so it holds no lane and is never the free-lane pick. Each kind's step as shown.
const CONTROLLER_CHORES = Object.freeze({
  merge: 'merge due',
  returned: 'returned gate to act on',
  quiet: 'quiet gate to confirm',
  note: 'free-text note to rewrite as a readable blocker',
  rows: 'rows to tick after a merge',
  findings: 'G2 findings to write as rows, or a verdict to have posted again',
  close: 'close',
});

// The one test of chore or lane work (INT-TK421-1529): { kind, step } when the task's next step is a
// controller chore (CONTROLLER_CHORES), read off the status rule (taskBand), else null: lane work, or a
// step that is the owner's or the agent's. A finished pull request to land is a chore whatever words or met wait stand beside it, and
// none on hold. The free-lane pick (pickOrder), the lanes in use and the controller's turn-end free-lane check all call this, never a copy.
function controllerChore(outcome, child, facts) {
  const { status, chore } = taskBand(outcome, child, facts);
  const kind = status === NOW_ON_HOLD && chore === 'merge' ? null : status === WAITING_MERGE && (!chore || chore === 'note') && landing(child, facts).some(entry => entry.land) ? 'merge' : chore;
  return kind ? { kind, step: CONTROLLER_CHORES[kind] } : null;
}

// The order work is taken in (INT-TK421-1744): every open task by its queue number, lowest first, and nothing ahead of it
// but a task that takes a lane and a start skipped with no chat to open (`owed`, #1808 row 298): no status, size or priority. Each keeps its
// number and says how it stands: `working` (a gate or a check that moves in it, or a running agent UAT; never a return nobody took
// in), `waits` (held, bandAndRows `held`, its sign-off due, waiting on its own pull request or on a merge nobody can do yet), `chore` (its next step is the controller's, controllerChore) and `ready` (its
// next step can start in a free lane now: also that of a returned build whose lane went to other work). `takes` (INT-TK1808-21) is
// what a start past it is asked about (tasksAhead): open rows, and not held, on hold or waiting on the owner, whatever its next
// step is. One that takes a lane and is not `ready` is a pick for another conflict-free slice (`more`, INT-TK1808-9), so what a
// start is refused for is what the pick names first. A lane that opens takes one row, by `group` (programme-queue-numbers.cjs
// PICK_ORDER): a task whose finished pull request the controller can land now (`land`, its numbers) first; all that can land
// together are one `landing` (joinLandings). `after` loops (`cycles`) are set aside. Returns { rows: [{ outcome, number, band, group, land,
// landing, aboard, waits, takes, owed, chore, working, ready, more }], cycles }; a task with no number has `number` null, sorts
// last and is never picked (lanePick).
function pickOrder(parent, children, facts) {
  const active = parent.outcomes.filter(outcome => !isFinished(outcome, children.get(outcome.issue))).sort(queueNumbers.byNumber);
  const cycles = dependencyCycles(queuedOutcomes(parent, children));
  const owed = require('./programme-queue-answers.cjs').owedFirst(children, GATE_SESSIONS_LIMIT);
  // The finished pull requests of each task, and the trains a lane is already at work on, through any member. While main is red they wait.
  const finished = new Map(active.map(({ issue }) => [issue, children.get(issue) ? landing(children.get(issue), facts).map(entry => (facts.mainRed && entry.land ? { ...entry, land: false, tap: true } : entry)) : []]));
  const moved = new Set(active.flatMap(({ issue }) => facts.workOn(issue)).filter(cycle => cycle.moves).map(cycle => cycle.pr)), busy = new Set([...finished.values()].flat().filter(({ pr, aboard }) => moved.has(pr) || moved.has(aboard)).map(({ aboard }) => aboard));
  const rows = active.map(outcome => {
    const child = children.get(outcome.issue);
    const read = taskBand(outcome, child, facts);
    const band = read.status;
    // Live work (atWork, or a lane that moves), not every IN PROGRESS row: the next step of a pull request that was not read is still picked.
    const lanes = facts.workOn(outcome.issue), working = Boolean(read.atWork) || lanes.some(({ moves, landing }) => landing || ['gate', 'checks'].includes(moves));
    const ownWaits = () => Boolean(child) && !facts.unblocked.has(outcome.issue) && [...blockerWaits(child).filter(entry => !entry.wait?.holds), ...holdingWaits(child, parent.parent_issue)].some(ownPrSteps().ownPrWait(child, facts));
    // An ON HOLD task is parked on purpose: the pick never takes it, and it keeps its number (INT-TK421-1679).
    const stands = Boolean(read.signOff) || [NOW_BLOCKED, NOW_ON_HOLD].includes(band === NOW_IN_PROGRESS ? read.held : band);
    const held = stands || ownWaits();
    const owner = Boolean(child) && (boardJobs(outcome, child, facts)[0].doc.gate?.state === 'WAITING_OWNER' || (child.lifecycle === 'WAITING_OWNER' && ownerAsk(child) !== null));
    // A blocker in plain words holds new work until the controller reads it (its chore), and never a landing (holdsOn).
    const noted = () => !facts.unblocked.has(outcome.issue) && holdingWaits(child, parent.parent_issue).some(entry => !entry.wait);
    // What a start past this task asks about (tasksAhead): open rows some lane could take now. A wait on the task's own
    // pull request is its lane's own work and never blocks the rest (INT-TK421-1603); a gate still running on a parked
    // task, an owner's test as the only row left or a wait on every row (rowWaits) leaves a lane nothing to take (PR 2294 G2 M2, L1).
    const parked = graphClass(outcome, child) === 'NOW' && Boolean(require('./programme-lane-cycles.cjs').laneParked(child));
    const rowsLeft = !child || (!rowsDone(child) && !(child.private?.rows && !rowsReader().rowsLeft(child.private.rows, { except: ['You'] }).length) && facts.rowWaits(child)?.build !== 0);
    const chore = controllerChore(outcome, child, facts);
    const moving = new Set(lanes.map(cycle => cycle.pr));
    const listed = !child || stands || parked || (owner && band !== WAITING_MERGE) ? [] : finished.get(outcome.issue), land = listed.filter(entry => (entry.aboard ? entry.land && !busy.has(entry.aboard) : !moving.has(entry.pr))), can = land.filter(entry => entry.land).map(entry => entry.aboard ?? entry.pr), join = land.filter(entry => entry.land && !entry.alone).map(({ pr }) => ({ pr }));
    // One that waits only for the owner's OK holds its task's next build (landing-route.cjs buildRefusal), so nothing is asked of the task meanwhile.
    const takes = queueNumbers.numbered(outcome) && !stands && !parked && !owner && rowsLeft && !listed.some(entry => entry.tap) && !(child && noted());
    const waits = !working && (held || (band === WAITING_MERGE && !can.length));
    const ready = !working && !waits && (chore ? chore.kind === 'returned' && !lanes.length : !workLive(outcome, child, facts));
    return { outcome, names: child ? [...taskPrHeads(child).prs.keys()] : [], group: can.length ? queueNumbers.LANDING : band === WAITING_MERGE ? queueNumbers.NEW_WORK : queueNumbers.pickGroup(band), land: can, join, alone: can.length > 0 && !join.length, apart: land.filter(entry => !entry.land || entry.alone).map(({ pr, aboard, why, brief }) => ({ pr: aboard ?? pr, why: aboard ? (why ? `a merge train: ${why}` : 'a merge train that stopped') : brief })), number: queueNumbers.numbered(outcome) ? outcome.order : null, band, waits, takes, owed: takes && owed.has(outcome.issue), more: takes && !ready && !can.length, chore, working, ready };
  });
  return { rows: queueNumbers.joinLandings(rows.sort(queueNumbers.byPick), require('./landing-route.cjs').TRAIN_CAP), cycles };
}

// A row of the pick order whose next step can start now.
const canStart = row => row.ready;
// A row a free lane takes (INT-TK1808-9): a landing (one for all that land together), the next step of a task nobody is at work on, or another
// slice of one. A task nobody has placed (no number) is never picked.
const lanePick = row => row.number !== null && !row.aboard && (Boolean(row.landing) || row.more || row.ready);

// The pull request cycles that hold a lane now, the open ones that hold none, and the lanes on each task: one count, which the
// lane cap, `show --queue`, the turn end and the board all read (programme-lane-cycles.cjs).
function laneCycles() {
  return new (require('./programme-lane-cycles.cjs').LaneCycles)({ byNumber: queueNumbers.byNumber, isFinished, reopened, heldByTask, waits: doc => holdingWaits(doc).some(({ wait }) => ['task', 'pr'].includes(wait?.kind)), jobsOf, gateSessionOpen, jobWork, assignmentRole, reviewEnded: IdleStatus.reviewEnded, handOver: (...args) => idleStatus().handOver(...args), underWay: (...args) => idleStatus().underWay(...args) });
}
const liveCycles = (parent, docs, board, steps) => laneCycles().live(parent, docs, board, steps);
const waitingCycles = (parent, docs, board) => laneCycles().waiting(parent, docs, board);
const laneWork = (parent, docs, board) => laneCycles().work(parent, docs, board, { holds: true });
const landingHolds = (parent, docs, board, prs, steps) => laneCycles().holds(parent, docs, board, prs, steps);
// The newest sign of a returned gate's chat, or null: its journal where this read holds it, else what its sessions record.
const signAt = (view, facts) => [facts.journals?.get(view.issue)?.has(view.gate.assignment?.id) ? journalAt(view, facts) : null, sessionSignAt(view)].reduce((a, b) => (b === null || a > b ? a : b), null);
const idleStatus = () => new IdleStatus({ holdsOn, jobsOf, ownerDecides: child => ownerAsk(child) === 'decision', signAt, landing }), landing = (child, facts) => ownPrSteps().landing(child, facts, jobsOf(child));

// Lanes in use: one per pull request cycle that moves (liveCycles). Every reader of the lane setting counts here.
function lanesInUse(parent, docs, board, steps) { return liveCycles(parent, docs, board, steps).length; }

// What wants a lane now, in the order lanes are given (laneClaims), and the row (lanePickRow) or task (freeLanePick) the next free
// one goes to, or null (INT-TK421-1526, INT-TK1808-9, -10, -34). A start, the pick, `show --queue` and the turn end all ask here: the
// rows of the pick order that can start (pickOrder, lanePick), ties to the lower issue. A finished task, one
// in `skip` or one with an open native blocked-by (`blockedBy`) is skipped. Free lanes are startPicks' (programme-queue-numbers.cjs).
const freeLanePick = (...args) => lanePickRow(...args)?.outcome.issue ?? null;
const lanePickRow = (...args) => laneClaims(...args)[0] || null;
function laneClaims(parent, docs, board, { skip = new Set(), blockedBy = null } = {}) {
  const open = outcome => !['COMPLETED', 'RETIRED'].includes(statusText(outcome, docs.get(outcome.issue)));
  const natively = outcome => (blockedBy?.(outcome.issue) || []).length > 0;
  return pickOrder(parent, docs, board).rows.filter(entry => !skip.has(entry.outcome.issue) && open(entry.outcome) && !natively(entry.outcome))
    .flatMap(entry => [...(lanePick(entry) ? [entry] : []), ...(entry.further ?? []).map(landing => ({ ...entry, landing }))]);
}

// The tasks a new plan or build on `issue` would pass (#1808 rows 198 and 244), in pick order (byPick, so an owed task passes
// lower numbers and is passed by none but queue 0; urgent work passes all but a landing and an UNBLOCKED task): each that takes another lane (pickOrder `takes`) or has a finished one to land: [{ issue, number, working, land, owed }].
function tasksAhead(parent, docs, board, issue) {
  const target = parent.outcomes.find(outcome => outcome.issue === issue);
  // The start is new work, so a pull request of its own task that waits to land gives it no place among the landings.
  const { rows } = pickOrder(parent, docs, board), found = rows.find(row => row.outcome === target), own = { outcome: target, owed: found?.owed, group: found?.group || queueNumbers.NEW_WORK },
    first = row => queueNumbers.byPick(row, own) < 0 && (row.group < own.group || queueNumbers.numberOf(parent, issue) !== 0);
  return target ? rows.filter(row => (row.takes || row.landing || row.aboard) && row !== found && first(row)).map(row => ({ issue: row.outcome.issue, number: row.number, working: row.working, ...(row.land.length ? { land: row.land } : {}), ...(row.owed ? { owed: true } : {}) })) : [];
}

// The started tasks with rows left that no prerequisite blocks (laneHeld), lowest issue first: lane work, IN PROGRESS
// or NEXT UP on the board. With no live cycle, such a task takes no lane (liveCycles).
function heldTasks(parent, docs, board) {
  return parent.outcomes.filter(outcome => laneHeld(outcome, docs.get(outcome.issue), board)).map(outcome => outcome.issue).sort((a, b) => a - b);
}

// The controller's to-do now, never a lane's (INT-TK421-1529): each open task whose next step is a
// controller chore, lowest issue first, at most `limit` (the attention cache's CHORES_LIMIT), each with its
// chore kind (CONTROLLER_CHORES), and how many there are in all.
function laneChores(parent, docs, board, { limit = 8 } = {}) {
  const open = outcome => !['COMPLETED', 'RETIRED'].includes(statusText(outcome, docs.get(outcome.issue)));
  const chores = parent.outcomes.filter(open).map(outcome => ({ issue: outcome.issue, chore: controllerChore(outcome, docs.get(outcome.issue), board) })).filter(entry => entry.chore)
    .sort((a, b) => a.issue - b.issue);
  return { items: chores.slice(0, limit).map(entry => ({ issue: entry.issue, kind: entry.chore.kind })), count: chores.length };
}

// The loops among queued rows' `after` lists: each loop (a strongly connected group of two or more
// rows) as its issue numbers, lowest first, the loops by their lowest issue.
function dependencyCycles(queued) {
  const inQueue = new Map(queued.map(outcome => [outcome.issue, outcome]));
  const edges = outcome => (outcome.after || []).filter(number => inQueue.has(number) && number !== outcome.issue);
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), groups = [];
  let next = 0;
  const visit = outcome => {
    index.set(outcome.issue, next); low.set(outcome.issue, next); next += 1;
    stack.push(outcome.issue); onStack.add(outcome.issue);
    for (const number of edges(outcome)) {
      if (!index.has(number)) { visit(inQueue.get(number)); low.set(outcome.issue, Math.min(low.get(outcome.issue), low.get(number))); }
      else if (onStack.has(number)) low.set(outcome.issue, Math.min(low.get(outcome.issue), index.get(number)));
    }
    if (low.get(outcome.issue) !== index.get(outcome.issue)) return;
    const group = [];
    for (let number = stack.pop(); ; number = stack.pop()) { onStack.delete(number); group.push(number); if (number === outcome.issue) break; }
    if (group.length > 1) groups.push(group.sort((a, b) => a - b));
  };
  for (const outcome of [...queued].sort((a, b) => a.issue - b.issue)) if (!index.has(outcome.issue)) visit(outcome);
  return groups.sort((a, b) => a[0] - b[0]);
}

// The open tasks never started, from the stored parent and child documents.
function queuedOutcomes(parent, children) {
  return parent.outcomes.filter(outcome => graphClass(outcome, children.get(outcome.issue)) === NOT_STARTED);
}

// The queue for `show --queue` (pickOrder): each open task with its number, status and why it can or cannot start
// now. `next` is where a free lane goes, or null: the first in the pick order that can start with the `lanesFree` (startPicks;
// Infinity where the lanes are not known), of `claims` (what wants a lane, laneClaims). When `next` is at work (`more`), the
// lane is for another slice of it, if it has one; `then` is the first task with no live work after it. `chores` lists the
// controller's to-do now, in number order, `problems` the tasks with no number or a shared one, and `cycles` any
// loop whose `after` was set aside. `facts` are the board facts.
function explainQueue(parent, children, facts, { lanesFree = Infinity, claims = laneClaims(parent, children, facts) } = {}) {
  const { rows: picks, cycles } = pickOrder(parent, children, facts);
  return {
    ...queueNumbers.nextLane(claims.map(row => ({ issue: row.outcome?.issue ?? null, landing: row.landing, more: row.more })), { lanesFree }),
    chores: picks.filter(row => row.chore).map(({ outcome, chore }) => ({ issue: outcome.issue, ...chore })),
    rows: picks.map(row => {
      const { outcome, number, band, waits, chore, working, more } = row;
      const can = lanePick(row) && !more;
      const after = outcome.after?.length ? `after ${outcome.after.map(issue => `#${issue}`).join(', ')}` : null;
      const reasons = [
        can ? `can start${after ? ` (${after} ${outcome.after.length === 1 ? 'does' : 'do'} not hold it)` : ''}` : null,
        number === null ? 'no queue number yet, never picked' : null,
        working ? 'at work now' : null, row.owed ? 'owed the next free lane, as a start skipped it with no chat to open' : null,
        row.landing ? `can land now: ${queueNumbers.landingText(row.landing)}` : row.aboard ? `PR ${row.join.map(({ pr }) => `#${pr}`).join(', ')} can land now, in the first landing above` : null,
        more ? 'another conflict-free slice can start beside its open work, if it has one' : null,
        waits ? `waits (${taskBand(outcome, children.get(outcome.issue), facts).reason})` : null,
        chore ? `controller's to-do now (${chore.step})` : null,
        facts.unblocked.has(outcome.issue) ? 'prerequisites met' : null,
        can ? null : after,
      ].filter(Boolean);
      return { number, issue: outcome.issue, band, waits, chore: chore?.kind ?? null, more, why: reasons.join(', ') };
    }),
    problems: queueNumbers.numberProblems(picks.map(row => row.outcome)),
    cycles,
  };
}

// What the status rule reads besides the stored documents, for one read of the board (nothing here is
// stored): `now`, the read's one clock in milliseconds; `journals`, issue -> Map(assignment -> time) with
// the newest checkpoint journal write (an ISO time, or null when none) of each live assignment
// of every unfinished task (journalsNeeded; BoardFactsReader reads them); `unblocked`, the tasks with an open or disposed UNBLOCKED finding (every readable
// blocker met); `rowsDue`, the tasks with an open (new or acknowledged) ROWS_UNTICKED finding (a merged PR's
// rows wait for the controller to tick or name them); `finished`, the tasks finished in their documents; `rowWaits(child)`, what the waits recorded for a task's rows leave to build (programme-row-checks.cjs rowsWaiting). `docs`
// maps issue -> child document.
function boardFacts(parent, docs, { now, journals = new Map(), verdicts = null, verdictsUnread = null, mainRed = null, owedMerged = null } = {}) {
  const at = typeof now === 'number' ? now : Date.parse(String(now ?? ''));
  if (!Number.isFinite(at)) throw new ProgrammeError('USAGE', 'A board read needs the time it is read at.');
  if (!(journals instanceof Map)) throw new ProgrammeError('USAGE', 'A board read needs its journal times as a map.');
  const outcomes = parent?.outcomes || [];
  const parentIssue = Number.isSafeInteger(parent?.parent_issue) ? parent.parent_issue : null;
  // A disposed UNBLOCKED still means met: the controller chose when to resume, and the finding resolves
  // only once the blockers are removed or no longer met. It counts only for the blockers it was raised
  // for: one last changed before the task's blockers were (private.blockers_at) waits for the next full
  // pass to raise it again.
  let cycles = null, passed = null, made = null;
  const tracked = trackedPrs(parent, docs), makers = () => (made ??= makersOf(parent, docs)), unblocked = unblockedTasks(parent, docs, { makers });
  const facts = Object.freeze({
    now: at,
    journals,
    // A task's pull request cycles (LaneCycles byTask), and those that hold a lane now, counted when first asked. A reader that holds one task's document alone
    // counts that task's own, so a pull request two tasks track is drawn right by the next pass.
    cyclesOn: issue => (cycles ??= laneCycles().byTask({ outcomes }, docs || new Map(), facts)).get(issue) || [],
    lanesOn: issue => facts.cyclesOn(issue).filter(cycle => cycle.moves),
    workOn: issue => facts.cyclesOn(issue).filter(cycle => cycle.moves || cycle.landing), // With each member of a train that is landing.
    // The programme's parent issue: a blocker naming it is the lane's own wait (blockerWaits `lane`).
    parent: parentIssue,
    unblocked,
    // Open states only, unlike `unblocked`: a disposed ROWS_UNTICKED is the controller leaving those rows, so
    // the task's rows left are lane work again.
    rowsDue: new Set((parent?.attention || []).filter(entry => entry.code === 'ROWS_UNTICKED' && OPEN_FINDING_STATES.includes(entry.state)).map(entry => entry.issue)),
    finished: finishedTasks(parent, docs), rowWaits(child) { return child ? require('./programme-row-checks.cjs').rowsWaiting({ parent, child, now: at, pageRows: rowsReader(), elsewhere: pr => this.makers().elsewhere(child.issue, pr), held: () => (unblocked.has(child.issue) ? [] : splitWaits(child, parentIssue).parts.flatMap(({ wait }) => wait.holds.rows || [])) }) : null; },
    // The tasks each task waits for in a loop (`after`), which hold none of them.
    loops: new Map(dependencyCycles(queuedOutcomes({ outcomes }, docs || new Map())).flatMap(loop => loop.map(issue => [issue, loop]))),
    closesHanded: closesHanded(parent),
    // The pull request each unfinished task tracks, by number: Map<PR number, Set<issue>>; and whose each open one is (PullMakers).
    tracked, makers,
    // Whether a review recorded on any task ever passed a pull request (passedPrs), read when first asked.
    passed: number => (passed ??= new Set([...(docs?.values() || [])].filter(Boolean).flatMap(doc => ownPrSteps().passedPrs(doc, jobsOf(doc))))).has(number),
    // The pull request heads whose newest G2 verdict a pass read is a PASS the round cap reads as a fix owed
    // (`<number>:<head>`, boardingOf's state fix): the builder owes a fix first (FIX_DUE), as the landing read
    // says. The recorded verdict holds no Lows, so a read with no verdicts (null) cannot tell, and a PASS
    // reads as a merge due.
    fixOwed: Array.isArray(verdicts) ? new Set(verdicts.filter(entry => entry.verdict === 'PASS' && entry.state === 'fix').map(entry => `${entry.number}:${entry.head}`)) : null,
    // The PASSes the round cap holds for the controller (`<number>:<head>` -> the verdict entry): rows owed
    // for findings that land as rows (round-1 Lows marked row or text, any from round 2), a verdict whose
    // counts or findings block does not read, or a task page not read. Each is the controller's step,
    // never a merge due and never the builder's fix.
    reviewHeld: Array.isArray(verdicts) ? new Map(verdicts.filter(entry => entry.verdict === 'PASS' && ['rows', 'invalid', 'unread'].includes(entry.state)).map(entry => [`${entry.number}:${entry.head}`, entry])) : new Map(),
    // The tasks whose newest merged PR, as a pass read it, still says `UAT: OWNER_TEST_NEEDED` with nothing
    // settling it (issue -> PR number, null when its merged PRs are not read; owedMergedOf): the sign-off cell names it. Null: none looked for, so none is known.
    owedMerged: owedMerged instanceof Map ? owedMerged : null,
    // The pull request heads whose verdict nobody can be judged the writer of (OpenVerdicts byAuthor, a bot's pull request).
    unjudged: new Set((Array.isArray(verdicts) ? verdicts : []).filter(entry => entry.state === 'unjudged').map(entry => `${entry.number}:${entry.head}`)),
    // The code of a G2 verdict read the pass tried and failed, or null: a PASS cannot be told from one that
    // lists fixes, so its cell says the verdict was not read rather than draw a merge due. The code never shows on the page.
    verdictsUnread: typeof verdictsUnread === 'string' && verdictsUnread ? verdictsUnread : null,
    // Main is red, so nothing lands before its repair, whose build was refused the lane kept for a landing; not read: the last pass's finding.
    mainRed: mainRed ?? (parent?.attention || []).some(entry => entry.code === 'MAIN_RED' && OPEN_FINDING_STATES.includes(entry.state)),
  });
  return facts;
}

// The tasks whose blockers are met: an UNBLOCKED finding, open or disposed, says so (boardFacts), or every one that held it (holdsOn) is a finished task and no plain words are left to read.
function unblockedTasks(parent, docs, { finished = finishedTasks(parent, docs), makers = () => makersOf(parent, docs) } = {}) {
  const facts = { parent: parent?.parent_issue ?? null, tracked: trackedPrs(parent, docs), makers }, freed = child => holdsOn(child, facts).length > 0 && !holdsOn(child, { ...facts, finished }).length && holdingWaits(child, facts.parent).every(({ wait }) => wait);
  return new Set([...(parent?.attention || []).filter(entry => entry.code === 'UNBLOCKED' && [...OPEN_FINDING_STATES, 'disposed'].includes(entry.state)
    && !(Date.parse(docs?.get(entry.issue)?.private?.blockers_at || '') > Date.parse(entry.changed_at))).map(entry => entry.issue), ...[...(docs || [])].filter(([, child]) => freed(child)).map(([issue]) => issue)]);
}

// The unfinished tasks that track each pull request, by its number.
const trackedPrs = (parent, docs) => openDocs(parent, docs).reduce((map, [issue, { pr }]) => (Number.isSafeInteger(pr?.number) ? map.set(pr.number, new Set([...(map.get(pr.number) || []), issue])) : map), new Map());
// The unfinished tasks that have a document: [issue, document, outcome].
const openDocs = (parent, docs) => (parent?.outcomes || []).map(outcome => [outcome.issue, docs?.get(outcome.issue), outcome]).filter(([, doc, outcome]) => doc && !isFinished(outcome, doc));
// Whose each open pull request is, by the builders of the unfinished tasks (PullMakers).
const makersOf = (parent, docs, how) => new PullMakers(new Map(openDocs(parent, docs).map(([issue, doc]) => [issue, jobsOf(doc)])), how);

function finishedTasks(parent, docs) {
  return new Set((parent?.outcomes || []).filter(outcome => isFinished(outcome, docs?.get(outcome.issue))).map(outcome => outcome.issue));
}

// The other open tasks that block an unfinished task, ascending (INT-TK421-1759): each readable `task #<n>` blocker
// that is not the lane's own wait and whose task is not finished, until an UNBLOCKED says they are met. A wait for a
// pull request, CI, a review, a landing, the owner, a Toolkit version or a slot is none of these. The status rule and
// blockedTasks both read it: with nobody at work the task reads BLOCKED. `facts` gives `parent`,
// `unblocked` and `finished` (boardFacts).
function blockingTasks(outcome, child, facts) {
  if (!child || isFinished(outcome, child)) return [];
  return [...new Set(holdsOn(child, facts).filter(({ wait }) => wait.kind === 'task').map(({ wait }) => wait.target))].sort((a, b) => a - b);
}

// The other open tasks that leave this one with nothing moving, ascending: those that block the whole of it (blockingTasks), or,
// with nobody at work on it and its open pull request idle, no review of it ever passed (idlePrs), those its owner's test waits for (#1808 row 372). The status
// rule and the lane count (programme-lane-cycles.cjs) both read it. The failure it prevents: a draft nobody was on read as a lane
// in progress once the wait on it was narrowed to the owner's test.
function heldByTask(outcome, child, facts) {
  const whole = blockingTasks(outcome, child, facts);
  return whole.length ? whole : idleTestWaits(outcome, child, facts).map(entry => entry.wait.target);
}
function idleTestWaits(outcome, child, facts) {
  if (!child || isFinished(outcome, child) || facts.unblocked.has(outcome.issue)) return [];
  const waits = splitWaits(child, facts.parent).parts.filter(({ wait }) => wait.holds.owner_test && wait.kind === 'task' && !facts.finished.has(wait.target));
  // A returned gate is the controller's step, an owed UAT the agent's, and a running one (jobWork, which reads one job) is work.
  if (!waits.length || uatOwer(child) === 'agent' || workingRole(child) !== null || anyJob(child, doc => ['SUBMITTED', 'WAITING_OWNER'].includes(doc?.gate?.state) || jobWork(outcome, doc, facts))) return [];
  return ownPrSteps().idlePrs(child, facts, jobsOf(child)) === null ? [] : waits;
}

// The tasks another open task blocks with nobody at work on them: [{ issue, pr, on }], lowest
// issue first, each with the pull request it tracks (or null) and the open tasks that block it (blockingTasks). One with
// a gate at work (workingRole) is none, whatever blocks it (INT-TK421-1837).
function blockedTasks(parent, docs) {
  const facts = { parent: parent.parent_issue ?? null, unblocked: unblockedTasks(parent, docs), finished: finishedTasks(parent, docs) };
  return parent.outcomes.map(outcome => { const doc = docs.get(outcome.issue); return { issue: outcome.issue, pr: doc?.pr?.number ?? null, on: doc && workingRole(doc) !== null ? [] : blockingTasks(outcome, doc, facts) }; })
    .filter(entry => entry.on.length).sort((a, b) => a.issue - b.issue);
}

// One task's own entry of that list from its document just written, or null. `read(issue)` gives a blocker's document, so one that
// is finished blocks no more; a blocker that cannot be read leaves the task counted, as a slot is never offered on a guess.
function blockedTask(parent, issue, doc, read) {
  const own = docs => blockedTasks(parent, docs).find(entry => entry.issue === issue) || null;
  const entry = own(new Map([[issue, doc]]));
  try { return entry && own(new Map([...entry.on.map(number => [number, read(number)]), [issue, doc]])); } catch (error) {
    if (!(error instanceof ProgrammeError)) throw error;
    return null;
  }
}

// The assignments whose journal time the status rule needs: every live one of an unfinished task.
function journalsNeeded(outcome, child) {
  return child && !isFinished(outcome, child) ? [...jobsOf(child).liveAssignments()] : [];
}

// The newest checkpoint journal write of one job's current assignment (`child`: that job's document), in
// milliseconds, or null when it has none. A board read that left out an assignment it needs (journalsNeeded) is a
// defect in the caller, so it throws rather than read the task as idle.
function journalAt(child, facts) {
  const id = child.gate.assignment.id;
  const times = facts.journals.get(child.issue);
  if (!times?.has(id)) throw new Error(`The board facts hold no journal read for #${child.issue} assignment ${id}.`);
  const at = Date.parse(String(times.get(id) ?? ''));
  return Number.isFinite(at) ? at : null;
}

// Whether `test` holds for any job of the task, each read as its own document (TaskJobs views).
const anyJob = (child, test) => jobsOf(child).views().some(({ doc }) => test(doc));
const asksOwner = child => anyJob(child, doc => doc?.gate?.state === 'WAITING_OWNER');
// Whether a pass reads the task's journal files: a job of it has had an assignment, or journals were read before.
const hasJournals = doc => anyJob(doc, view => Boolean(view.gate.assignment)) || Object.keys(doc.journals_seen || {}).length > 0;

// The documents the board reads a task's gates from, the one its row leads with first: the task's own, or with
// named jobs the whole task once per job that has a gate (TaskJobs whole). A job at work leads, then one starting,
// one waiting for the owner, one whose return waits for its verdict, any other live one, the task's own stopped
// one, the task's own. `own` is a live job's own view beside others, else null: what its words may say of a pull request.
function boardJobs(outcome, child, facts) {
  const jobs = jobsOf(child);
  if (!jobs.named) return [{ name: MAIN, doc: child, own: null }];
  const rank = ({ name, doc }) => {
    const kind = jobWork(outcome, doc, facts)?.kind;
    const { state } = doc.gate;
    return [kind === 'gate', kind === 'starting', state === 'WAITING_OWNER', state === 'SUBMITTED', LIVE_GATE_STATES.includes(state), name === MAIN, true].indexOf(true);
  };
  return jobs.gated().map(({ name, doc }) => ({ name, doc: jobs.whole(name), own: LIVE_GATE_STATES.includes(doc.gate.state) ? doc : null })).map(job => ({ ...job, rank: rank(job) })).sort((a, b) => a.rank - b.rank);
}

// The current assignment's gate session entries (a task may record several sessions for one
// assignment).
function currentGateSessions(child) {
  const id = child?.gate?.assignment?.id;
  const list = Array.isArray(child?.private?.gate_sessions) ? child.private.gate_sessions : [];
  return id ? list.filter(entry => entry.assignment === id) : [];
}

// True while the current assignment of a live gate has a session with no close recorded; an ended gate has none open, so nobody
// asks for the journal time of one that no pass reads (#1808 row 493: every start was refused). Narrow fallback: an
// assignment with no entry at all (issued before gate sessions were recorded, or dropped past
// GATE_SESSIONS_LIMIT) counts as open, so only its journal decides; remove it once no stored task holds
// a live gate without an entry.
function gateSessionOpen(child) {
  const entries = currentGateSessions(child);
  return LIVE_GATE_STATES.includes(child?.gate?.state) && (!entries.length || entries.some(entry => !entry.closed_at));
}

// When the current assignment's newest open session was launched (its entry's `at`), in milliseconds,
// or null when no open entry records it.
function launchAt(child) {
  const times = currentGateSessions(child).filter(entry => !entry.closed_at).map(entry => Date.parse(entry.at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// The newest sign of work the current assignment's open sessions record besides its journal, in
// milliseconds, or null (INT-TK421-1519, -1520): when it was last seen working (`seen_at`: the controller's
// gate-session --seen, or this computer's reading of the chat) on any host, when its chat stopped (`stopped`), and the
// recorded launch (`at`) of a session on a host that writes no checkpoint journal (every recorded host but claude-code: Codex, cloud sessions, Projects threads).
// A session whose host is not recorded yet counts as a native one.
function sessionSignAt(child) {
  const times = currentGateSessions(child).filter(entry => !entry.closed_at)
    .flatMap(entry => [entry.seen_at, entry.stopped?.at, entry.host && entry.host !== 'claude-code' ? entry.at : null])
    .map(value => Date.parse(String(value ?? ''))).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// The work a session is doing on the task now (rows 3 to 5b of the status rule), or null:
// { kind, role, reason }, and `brief`, the page's short note on a gate that does not move. A gate in ASSIGNED or ACTIVE with an open session is at work while its
// newest checkpoint is under QUIET_HOURS old (`gate`): its assignment's journal, or a sign its
// sessions record (sessionSignAt). Before its first checkpoint it is at work for QUIET_HOURS
// after its launch (`starting`), on every host (a G2 left unbound an hour after launch is caught sooner by
// REVIEW_DUE, reviewDueOf). One whose chat stopped for a known reason is `stopped` and says which (chatStopped):
// never quiet. Past the limit it is `quiet` (INT-TK421-1520): the board never moves it out
// of IN PROGRESS by itself; it shows "quiet since <time>, controller to confirm" and raises TASK_IDLE
// until the controller records it still working (gate-session --seen) or stopped; a blocker frees no lane. A gate that
// returned (SUBMITTED, or WAITING_OWNER) with its session still open is the lane's hand-off for
// TASK_IDLE_HOURS after its last checkpoint (`returned`). An agent UAT recorded STARTED at the owed
// head is at work for AGENT_UAT_HOURS after its recorded start (`agent_uat`). jobWork reads one job's
// document; liveWork the one the task's row leads with (boardJobs). A review taken in with a verdict is over (reviewEnded).
function liveWork(outcome, child, facts) {
  return jobWork(outcome, boardJobs(outcome, child, facts)[0].doc, facts);
}
function jobWork(outcome, child, facts) {
  if (!child || isFinished(outcome, child) || !taskStarted(child)) return null;
  const gate = child.gate || {};
  if (gate.role && journalsNeeded(outcome, child).length && gateSessionOpen(child) && !IdleStatus.reviewEnded(child)) {
    const role = publicText(gate.role);
    const journal = journalAt(child, facts);
    const age = journal === null ? null : facts.now - journal;
    if (['ASSIGNED', 'ACTIVE'].includes(gate.state)) {
      const signs = [journal, sessionSignAt(child)].filter(value => value !== null);
      const last = signs.length ? Math.max(...signs) : null;
      const stopped = quietRule.chatStopped(currentGateSessions(child).filter(entry => !entry.closed_at), { last, now: facts.now, time: sgtMinute, short: sgtShort(facts.now) });
      if (stopped) return { kind: 'stopped', role, reason: `${role} ${stopped.text}`, brief: stopped.brief, chore: stopped.chore };
      if (last !== null && facts.now - last < QUIET_HOURS * HOUR_MS) return { kind: 'gate', role, reason: role };
      const launched = launchAt(child);
      if (last === null && launched !== null && facts.now - launched < QUIET_HOURS * HOUR_MS) return { kind: 'starting', role, reason: `${role} starting` };
      const since = last ?? launched;
      return { kind: 'quiet', role, since, reason: `${role} quiet${since === null ? '' : ` since ${sgtMinute(since)} SGT`}, controller to confirm`, brief: since === null ? 'quiet' : `quiet since ${sgtShort(facts.now)(since)}` };
    } else if (age !== null && age < TASK_IDLE_HOURS * HOUR_MS) {
      return { kind: 'returned', role, reason: gate.state === 'SUBMITTED' ? `${role} returned, controller's step` : `${role}, then Owner: decision` };
    }
  }
  if (uatOwer(child) === 'agent' && agentUatAt(child, child.uat.at_head) === 'STARTED') {
    const started = Date.parse(String(child.private.agent_uat.at ?? ''));
    if (Number.isFinite(started) && facts.now - started < AGENT_UAT_HOURS * HOUR_MS) return { kind: 'agent_uat', role: null, reason: `Agent: ${owedUat(child)}` };
  }
  return null;
}

// True when every DONE WHEN row of the task is ticked; with no rows counted, when its task PR merged and
// it was not set back to planned (its next slice waits).
// A task the sign-off cell may draw for (taskBand): unfinished, every row done, no open PR. Its owed
// merged-PR test is read for it on every pass (owedMergedOf).
function signOffCandidate(outcome, child) {
  return Boolean(outcome && child && !isFinished(outcome, child) && rowsDone(child)
    && ![child.pr, ...(child.prs || [])].some(pr => ['OPEN', 'DRAFT'].includes(pr?.state)));
}

// The tasks whose owed merged-PR tests are read (owedMergedOf), as [issue, document]: those the sign-off cell may draw for,
// those the list calls ready to close, and `also`.
function closeCandidates(parent, docs, also = []) {
  const { CLOSE_CODES } = require('./programme-owed-tests.cjs');
  const named = new Set([...also, ...openFindings(parent.attention).filter(entry => CLOSE_CODES.includes(entry.code)).map(entry => entry.issue)]);
  return parent.outcomes.filter(outcome => docs.get(outcome.issue) && (named.has(outcome.issue) || signOffCandidate(outcome, docs.get(outcome.issue)))).map(({ issue }) => [issue, docs.get(issue)]);
}

function rowsDone(child) {
  const count = child.private?.done_when;
  if (count) return count.ticked >= count.total;
  return child.pr?.state === 'MERGED' && child.lifecycle !== 'PLANNED';
}

// The task's blockers, and the ones that hold it (programme-blockers.cjs), loaded when first read (hook load time).
function blockerWaits(child, parent = null) {
  return require('./programme-blockers.cjs').blockerWaits(child, parent);
}
function splitWaits(child, parent = null) {
  return require('./programme-blockers.cjs').splitWaits(child, parent, (child.blockers || []).some(text => / holds /.test(text)) ? taskLeft(child) : {});
}
function waitsOnText(entries) {
  return require('./programme-blockers.cjs').waitsOn(entries, publicText);
}
const holdingWaits = (child, parent = null) => splitWaits(child, parent).holding;
// What holds the whole of a task by its blockers, for every reader of a task (#1808 row 395): the readable ones, but for one on the
// task's own pull request, whose landing is its own work, or on a task that finished; none once an UNBLOCKED says they are met. Plain
// words hold nothing a check can say is over, so they hold only new work (pickOrder `noted`). `facts` are the board's, or null where
// one document is read alone. The failure it prevents: a finished pull request beside a note read WAITING MERGE and was never picked.
function holdsOn(child, facts) {
  if (!child?.blockers?.length || facts?.unblocked?.has(child.issue)) return [];
  const own = ownPrSteps().ownPrWait(child, facts);
  return holdingWaits(child, facts?.parent ?? null).filter(entry => entry.wait && !own(entry) && !(entry.wait.kind === 'task' && facts?.finished?.has(entry.wait.target)));
}
// The status that says a started task is held, by a blocker, the owner's decision, an owner's test its idle pull request waits for, or put on hold, else null.
function heldAs(outcome, child, facts) {
  if (!child) return null;
  if (idleStatus().held(child, facts) || idleTestWaits(outcome, child, facts).length) return NOW_BLOCKED;
  return require('./programme-lane-cycles.cjs').laneParked(child) ? NOW_ON_HOLD : null;
}
function waitPhrase(wait) {
  return require('./programme-blockers.cjs').waitPhrase(wait);
}

// What the task has left, for the blockers that hold only a part of it (programme-blockers.cjs splitWaits).
function taskLeft(child) {
  const count = child.private?.done_when;
  return { rows: child.private?.rows ? rowsReader().rowsLeft(child.private.rows, { except: ['You'] }).map(row => row.id) : child.private?.open_rows ?? null,
    open: rowsDone(child) ? 0 : count ? count.total - count.ticked : null, tested: closableUat().includes(child.uat?.state), agent: uatOwer(child) === 'agent' };
}

// True while a blocker holds the owner's test of the task (`holds the owner test`): it is not the owner's step until the
// controller removes that blocker.
function ownerTestHeld(child, parent = null) {
  return blockerWaits(child, parent).some(entry => !entry.lane && entry.wait?.holds?.owner_test);
}

// True when the task lists a blocker that is not one for a part of it that the rest goes on beside (splitWaits `parts`).
function listsBlocker(child) {
  return blockerWaits(child).some(entry => !entry.wait?.holds) || holdingWaits(child).length > 0;
}

// The owner's decision a task waits on, from its stored next action: the action itself (without a
// leading `Owner:`), or `decision` when it is empty or starts with another actor's name and a colon
// (`Controller:`, `Executor:`).
function ownerDecision(child) {
  const next = String(child.next_action || '').trim();
  const actor = /^([A-Za-z][A-Za-z0-9-]*)\s*:/.exec(next)?.[1];
  if (!next || (actor && actor.toLowerCase() !== 'owner')) return 'decision';
  return cutText(publicText(next.replace(/^Owner\s*:\s*/i, '')), 120);
}

// What a started task's live gate does next, after its own work: the owner's step or the agent's UAT step, and
// the blockers beside it (blockerNote), or null.
function afterLiveGate(outcome, child, facts) {
  const owner = ownerStep(outcome, child, facts.parent);
  const agent = owner ? null : agentStep(outcome, child);
  return [owner ? `Owner: ${owner.ask}` : agent ? `Agent: ${agent.ask}` : null, blockerNote(outcome, child, facts)].filter(Boolean).join('; ') || null;
}

// What holds the whole of a task with work at work, in words, or null.
function blockerNote(outcome, child, facts) {
  // The lane's own waits hold nothing (INT-TK421-1675): the live gate is the lane at work.
  const holding = holdingWaits(child, facts.parent);
  if (!holding.length) return null;
  // Blockers an open or disposed UNBLOCKED says are met read as met, as the idle cell reads them.
  const readable = holding.filter(entry => entry.wait);
  if (facts.unblocked.has(outcome.issue) && readable.length) return `Ready: ${readable.map(entry => waitPhrase(entry.wait)).join(', ')} met`;
  return waitsOnText(holding);
}

// The status rule (INT-TK421-1507, -1516), in precedence order, as { status, reason }; the Status and
// Waiting on cells, CURRENT and every status read take it from here (an IN PROGRESS row's page words are `page`, bandAndRows):
//   finished: COMPLETED or RETIRED; never started: BLOCKED (its blockers, the unfinished tasks it waits on
//   after, or a wait recorded for every open row, allWait), else NEXT UP; live work (liveWork, but a quiet gate): WORKING · IN PROGRESS with its wait beside it, whatever
//   blocks it (INT-TK421-1837), except a returned gate of a task another open task blocks (blockingTasks), which
//   nobody is at work on: BLOCKED, naming the return too;
//   the owner owes a decision: BLOCKED `Owner: <the task's next action>`, or `Blocked: <blockers>`
//   while a blocker holds it (waitsOnBlocker); every row done, no open
//   task PR, no session at work, and only the owner's UAT, readable toolkit or owner
//   blockers or nothing left: WORKING · IN PROGRESS, `signOff`, with `Sign-off due` naming them, else `Kept open: <reason>`
//   (keptOpen, its close not handed to the owner), else the owner test a merged PR owes or that its merged PRs are not read (owedMerged), else `Owner: OK to
//   close` (closesHanded), else `Controller: close it`; a
//   readable blocker with no open or disposed UNBLOCKED for its current blockers, or its owner's test waiting for
//   another open task with its pull request idle (idleTestWaits): BLOCKED, or IN PROGRESS while a quiet gate, the controller's chore, holds its lane; a quiet
//   gate with no blocker, not on hold, and no fact it waits on first (wholeBand `fact`): WORKING · IN PROGRESS
//   `<gate> quiet since <time>, controller to confirm`; anything else started: idleBand (ON HOLD, IN PROGRESS,
//   WAITING MERGE, UNBLOCKED or NEXT UP), with the first reason that applies (waitReason).
// A BLOCKED row says a due merge too (mergeNote). `atWork` marks a session at work: the pick and checks read it.
// A blocker that holds only some rows or the owner's test (#1808 row 118) never blocks a task the rest of which can
// go on: its row keeps the status above and ends with the part that waits (partsNote).
// A task with named jobs takes the band of the job its row leads with (boardJobs), and the reason names each of
// its live jobs with its own state and each lane it counts (nameLanes), so no job hides behind another; a return or a quiet gate on one of them is the
// controller's chore when the lead has none. What the whole task waits on (its UAT, a blocker met, a merge due beside a
// blocked slice) is said after its jobs, as no slice's words.
function taskBand(outcome, task, facts) {
  const { rows, rowsSay, said, more, ...band } = bandAndRows(outcome, task, facts);
  return band;
}
// The band, with `rowsSay`: whether the task's own open rows say all it waits on. Only WAIT_AGED reads it (diffAged).
function bandAndRows(outcome, task, facts) {
  const child = ownPrSteps().onOwnLane(task, facts); // Its words are of the pull request it holds a lane for.
  const [lead, ...others] = boardJobs(outcome, child, facts);
  const band = wholeBand(outcome, lead.doc, facts, lead.own, child);
  const note = child && graphClass(outcome, child) !== '-' ? require('./programme-blockers.cjs').partsNote(splitWaits(child, facts.parent).parts.filter(({ text }) => !band.said?.includes(text)), facts.unblocked.has(outcome.issue)) : '';
  const cycles = facts.cyclesOn(outcome.issue), lanes = facts.workOn(outcome.issue);
  // Work that moves is in progress whatever holds the rest of the task, which is said beside it; `held` keeps the status that hides.
  const hides = band.status === NOW_IN_PROGRESS && !band.signOff ? heldAs(outcome, child, facts) : null;
  const stands = lanes.length && [NOW_BLOCKED, NOW_ON_HOLD].includes(band.status) ? { ...band, status: NOW_IN_PROGRESS, held: band.status, more: band.reason } : band.status === NOW_BLOCKED && idleStatus().landsBeside(child, facts) ? { ...band, status: WAITING_MERGE, held: band.status } : hides ? { ...band, held: hides } : band;
  const whole = note ? { ...stands, reason: band.reason === '-' ? note : `${band.reason}; ${note}` } : stands;
  if (graphClass(outcome, child) !== 'NOW') return whole;
  const isLive = ({ doc }) => LIVE_GATE_STATES.includes(doc?.gate?.state);
  const ofJob = job => ({ name: job.name, pr: (job.own ?? job.doc)?.pr?.number, built: jobsOf(child).worked(job.name).build?.pr });
  const beside = others.filter(isLive).map(job => ({ ...ofJob(job), live: true, ...besideWork(outcome, job.doc, facts) }));
  const chore = whole.chore ?? ['returned', 'quiet'].find(kind => beside.some(job => job.chore === kind)) ?? null;
  const openStep = ({ slice, pr }) => ownPrSteps().openStep(slice === null ? child : jobsOf(child).view(slice), facts, pr);
  const stepOf = cycle => (cycle.pr === null ? `build returned at ${shortSha(cycle.head)}` : openStep(cycle).text);
  const held = [NOW_BLOCKED, NOW_ON_HOLD].includes(band.status) && whole.status !== WAITING_MERGE;
  const jobs = require('./programme-lane-cycles.cjs').nameLanes({ lead: { ...ofJob(lead), reason: whole.reason, live: isLive(lead) && !whole.signOff }, beside,
    cycles, stepOf, moving: !held || whole.status === NOW_IN_PROGRESS, swapped: child !== task });
  const due = whole.status === WAITING_MERGE ? landing(child, facts).map(({ text }) => text) : lead.own && whole.status === NOW_BLOCKED ? [ownPrSteps().mergeNote(lead.doc, facts).replace(/^; /, '')] : [];
  const reason = [jobs, whole.task, ...due.filter(text => !jobs.includes(text))].filter(Boolean).join('; ');
  // With more to say than the lead's own words, its rows are not all it waits on.
  const quiet = withQuiet(outcome, child, facts, { ...whole, reason, chore, rowsSay: reason === band.reason && Boolean(band.rows || band.owner) });
  if ([NOW_BLOCKED, NOW_ON_HOLD].includes(whole.status) || whole.signOff) return quiet;
  // The page's own words (`page`): each pull request by its number and step (laneWords), then what the whole task waits on and any
  // live job with none, such as a returned plan. A row with no pull request keeps its words, with no slice named.
  const named = require('./programme-lane-cycles.cjs').laneWords(cycles, { jobs: jobsOf(child), workOf: view => jobWork(outcome, view, facts), stepOf: openStep });
  const loose = [{ ...ofJob(lead), live: isLive(lead), reason: band.reason }, ...beside].filter(job => job.live && !named.held.has(job.name)).map(job => job.reason);
  const cell = cycles.length ? [named.text, whole.more, whole.task, note, ...loose] : [whole.reason, whole.task, ...beside.map(job => job.reason)];
  const page = withQuiet(outcome, child, facts, { ...whole, reason: [...new Set(cell.filter(Boolean))].join('; ') }, sgtShort(facts.now)).reason;
  return page === quiet.reason ? quiet : { ...quiet, page };
}

// The band with `quiet since <time>` at its reason's end where nobody worked on an IN PROGRESS row, or one with a pull request open, for the quiet limit
// (programme-quiet.cjs quietBand): its last work is its Last Updated (lastUpdatedAt) or the newest sign of a live gate's chat.
// A row that is held (BLOCKED or ON HOLD), or whose task asks the owner for a decision by any of its jobs, never gets one, at any age.
function withQuiet(outcome, child, facts, band, time = ms => `${sgtMinute(ms)} SGT`) {
  if (!child || [NOW_BLOCKED, NOW_ON_HOLD].includes(band.status) || (band.status !== NOW_IN_PROGRESS && !facts.cyclesOn(outcome.issue).length) || ownerAsk(child)) return band;
  const views = jobsOf(child).views().map(({ doc }) => doc);
  const signs = views.filter(view => journalsNeeded(outcome, view).length).flatMap(view => [journalAt(view, facts), sessionSignAt(view), launchAt(view)]);
  return quietRule.quietBand(band, { live: views.map(view => jobWork(outcome, view, facts)), prs: views.map(view => view.pr), signs: [lastUpdatedAt(outcome, child), ...signs], now: facts.now, time });
}

// What a live job does beside the one its task's row leads with: its work (jobWork), or why nothing is at work on it.
function besideWork(outcome, child, facts) {
  const { state, role: gateRole } = child.gate;
  const role = publicText(gateRole);
  const live = jobWork(outcome, child, facts);
  if (state === 'SUBMITTED') return { reason: `${role} returned, controller's step`, chore: 'returned' };
  if (state === 'WAITING_OWNER') return { reason: `${role}, then Owner: decision`, chore: null };
  if (!gateSessionOpen(child)) return { reason: `${role} ${state.toLowerCase()}, session closed`, chore: null };
  return { reason: live?.reason ?? `${role} ${state.toLowerCase()}`, chore: live?.kind === 'quiet' ? 'quiet' : live?.chore ?? null };
}

// The band by one job's document (`child`, boardJobs `doc`). `own` is that job's own view when it is a live one beside others:
// its words then take a pull request's step from it alone, and what the whole task waits on is `task`.
// The failure it prevents: a slice silent for 3 hours read as the merge due on the task's own pull request, so one lane was named
// twice and nobody was told of the silent builder.
function wholeBand(outcome, child, facts, own = null, task = child) {
  const cls = graphClass(outcome, child);
  if (cls === '-') return { status: statusText(outcome, child), reason: '-' };
  if (cls !== 'NOW') {
    const holding = child ? holdingWaits(child, facts.parent) : [];
    if (holding.length && !facts.unblocked.has(outcome.issue)) return { status: NOW_BLOCKED, reason: `Not started, ${waitsOnText(holding)}` };
    const waits = (outcome.after || []).filter(number => number !== outcome.issue && !facts.finished.has(number) && !facts.loops.get(outcome.issue)?.includes(number));
    return waits.length ? { status: NOW_BLOCKED, reason: `Not started, waits on ${waits.map(number => `#${number}`).join(', ')}` } : facts.rowWaits(child)?.build === 0 ? { status: NOW_BLOCKED, reason: `Not started, ${facts.rowWaits(child).text}` } : { status: NOW_NEXT_UP, reason: '-' };
  }
  const live = liveWork(outcome, child, facts);
  const mergeNote = () => ownPrSteps().mergeNote(own ?? child, facts);
  // A returned gate is at work only while its lane moves to the cycle's next step; after that it reads as one nobody is on.
  const over = live?.kind === 'returned' && !facts.lanesOn(outcome.issue).length && !blockingTasks(outcome, child, facts).length;
  if (live && live.kind !== 'quiet' && !over && child.gate.state !== 'WAITING_OWNER') {
    const chore = live.kind === 'returned' && child.gate.state === 'SUBMITTED' ? 'returned' : live.chore ?? null;
    if (live.kind === 'returned' && blockingTasks(outcome, child, facts).length) {
      return { status: NOW_BLOCKED, reason: `Blocked: ${holdingWaits(child, facts.parent).map(entry => publicText(entry.text)).join('; ')}; ${live.reason}${mergeNote()}`, chore };
    }
    // A running agent UAT is the whole task's work, never the slice's: the slice says its own step beside it.
    if (own && live.kind === 'agent_uat') return { status: NOW_IN_PROGRESS, reason: ownPrSteps().prStep(own, facts)?.text ?? besideWork(outcome, child, facts).reason, chore, atWork: true, task: [live.reason, blockerNote(outcome, child, facts)].filter(Boolean).join(', then ') };
    const then = ['gate', 'stopped'].includes(live.kind) ? afterLiveGate(outcome, child, facts) : live.kind === 'returned' ? null : blockerNote(outcome, child, facts);
    const reason = then ? `${live.reason}, then ${then}` : live.reason;
    return { status: NOW_IN_PROGRESS, reason, more: [live.kind === 'agent_uat' ? reason : then && `then ${then}`, task.lifecycle === 'HOLD' ? 'On hold' : null].filter(Boolean).join('; '), chore, atWork: true };
  }
  const confirm = live?.kind === 'quiet' && child.lifecycle !== 'HOLD' ? 'quiet' : null; // On hold is the controller's own word on a quiet gate.
  if (ownerAsk(child) === 'decision') {
    if (!waitsOnBlocker(child, facts.parent)) return { status: NOW_BLOCKED, reason: `Owner: ${ownerDecision(child)}${mergeNote()}` };
    // A blocker holds the owner's decision (waitsOnBlocker): the task stays blocked on it, never a free
    // lane's pick, even once the blocker is met or its gate stopped; free text is the controller's note.
    const holding = holdingWaits(child, facts.parent);
    return { status: NOW_BLOCKED, reason: `Blocked: ${holding.map(entry => publicText(entry.text)).join('; ')}${mergeNote()}`, chore: holding.some(entry => !entry.wait) ? 'note' : null };
  }
  // The lane's own waits (a build slot, a lane, its own gate or a handover) never block (INT-TK421-1675, -1702).
  const { lane: laneWaits, holding, parts } = splitWaits(child, facts.parent);
  const waits = blockerWaits(child, facts.parent).filter(entry => [...laneWaits, ...holding].some(item => item.text === entry.text));
  const met = facts.unblocked.has(outcome.issue);
  const ower = uatOwer(child);
  const prOpen = [child.pr, ...(child.prs || [])].some(pr => ['OPEN', 'DRAFT'].includes(pr?.state));
  // No gate at work (liveWork above): one left behind once every row is done is the close's to tidy. A quiet slice still
  // holds its lane, so its row says so, and no sign-off is due before the controller confirms it.
  if (rowsDone(child) && !prOpen && !(own && live) && ower !== 'agent' && child.lifecycle !== 'HOLD'
    && holding.every(entry => entry.wait && ['toolkit', 'owner'].includes(entry.wait.kind))) {
    // A held owner's test is said to wait, or, its blocker met, to be ready once the controller takes that off; the
    // note says it too when the test is held beside a blocker on the whole task (taskBand).
    const held = ownerTestHeld(child, facts.parent);
    const tests = holding.filter(entry => entry.wait.holds?.owner_test);
    const left = [ower === 'owner' && !held ? `Owner: ${owedUat(child)}` : null, require('./programme-blockers.cjs').partsNote(tests, met),
      ...(met ? [] : holding.filter(entry => !tests.includes(entry)).map(entry => (entry.wait.kind === 'toolkit' ? `Release ${entry.wait.target}` : `Owner: ${publicText(entry.text)}`)))].filter(Boolean);
    const due = (reason, { chore = null, owner = false } = {}) => ({ status: NOW_IN_PROGRESS, reason: `Sign-off due: ${reason}`, chore, signOff: true, owner });
    if (left.length) return due(left.join('; '), { owner: (ower === 'owner' && !held) || (!met && holding.some(entry => entry.wait.kind === 'owner')) });
    if (parts.some(entry => entry.wait.holds.owner_test)) return { ...due('-'), reason: '-' };
    // Nothing owed on the state: the cell says the reason the task is kept open on purpose (unless its close was handed to
    // the owner), else an owner test its newest merged PR's `UAT:` line still owes with no record settling it, else that its
    // merged PRs are not read (a null), else whose the close is, the owner's or the controller's.
    const handed = facts.closesHanded.has(outcome.issue);
    if (!handed && keptOpen(child)) return { ...due(''), reason: `Kept open: ${publicText(child.private.keep_open.reason)}` };
    const owedPr = facts.owedMerged ? facts.owedMerged.get(outcome.issue) : null, { dueText } = require('./programme-owed-tests.cjs');
    if (owedPr !== undefined) return due(dueText(owedPr), { owner: owedPr !== null });
    return handed ? due(OWNER_CLOSE, { owner: true }) : due(dueText(), { chore: 'close' });
  }
  // A `pr #n` blocker naming the task's own pull request (its CI, review or merge) is its lane's own work
  // (INT-TK421-1603), never a prerequisite: it does not block, and with only such waits the lane holds it.
  // A blocker that is the lane's own wait (a `task #<n>` naming the task itself or the parent, or a wait for a
  // build slot, a free lane or the pick order) is the same (INT-TK421-1675, -1702): the task is not blocked, with that wait
  // as its own reason, and its band is idleBand's.
  const ownWait = ownPrSteps().ownPrWait(child, facts);
  // Every open row held by a blocker of its own, the owner's test is still theirs to do now.
  const yours = ower === 'owner' && holding.every(entry => entry.wait?.holds?.rows) && !ownerTestHeld(child, facts.parent) ? `Owner: ${owedUat(child)} owed; ` : '';
  if (holdsOn(child, facts).length) return { status: NOW_BLOCKED, reason: `${yours}Blocked: ${holding.map(entry => publicText(entry.text)).join('; ')}${mergeNote()}${live ? `; ${confirm ? live.reason : live.reason.replace(', controller to confirm', '')}` : ''}`, chore: confirm };
  const tests = idleTestWaits(outcome, task, facts);
  if (tests.length) return { status: NOW_BLOCKED, reason: `Blocked: ${tests.map(entry => publicText(entry.text)).join('; ')}; ${ownPrSteps().idlePrs(task, facts, jobsOf(task))}`, said: tests.map(entry => entry.text) };
  if (!met && waits.some(entry => ownWait(entry) || entry.lane) && laneHeld(outcome, child, facts) && !allWait(child, facts)) {
    // A free-text note beside them shows too (PR 1823 G2 L5): it is the controller's to clear. A free-text
    // lane wait (a slot wait written without a clause) shows once, as a lane wait, never as a note.
    const parts = [[ownWait, 'Own PR'], [entry => entry.lane, 'Lane wait'], [entry => !entry.wait && !entry.lane, 'Note']].map(([is, label]) => [label, waits.filter(is)]).filter(([, list]) => list.length);
    // On the page a pull request says its own step, so a wait on that one is not said again.
    const laned = new Set(facts.cyclesOn(outcome.issue).map(cycle => cycle.pr));
    const said = lists => lists.map(([label, list]) => `${label}: ${list.map(entry => publicText(entry.text)).join('; ')}`).join('; ');
    const more = said(parts.map(([label, list]) => [label, list.filter(entry => !(ownWait(entry) && laned.has(entry.wait.target)))]).filter(([, list]) => list.length));
    return { status: idleBand(outcome, task, facts), reason: said(parts), more, chore: waits.some(entry => !entry.wait && !entry.lane) ? 'note' : confirm };
  }
  // A quiet gate stays IN PROGRESS until the controller records the task still working or stopped (on hold, its session
  // closed, its gate interrupted), unless a fact comes first: what the task waits on (taskFact), else its pull request's step
  // (prStep), a fix or a merge due, where it stays the controller's chore unless the step is one. A slice's gate waits only
  // on the step of its own pull request.
  const said = taskFact(outcome, child, facts, { waits, met, ower });
  const fact = own ? ownPrSteps().prStep(own, facts) : said ?? ownPrSteps().prStep(child, facts);
  const beside = own && said ? { task: said.text, ...(said.owner ? { owner: true } : {}) } : {};
  if (live?.kind === 'quiet' && !holding.length && child.lifecycle !== 'HOLD' && !fact) {
    return { status: NOW_IN_PROGRESS, reason: live.reason, chore: 'quiet', atWork: true, ...beside };
  }
  const notes = waits.filter(entry => !entry.wait && !entry.lane);
  const idle = waitReason(outcome, child, facts, { notes, fact });
  return { status: idle.blocked ? NOW_BLOCKED : idleBand(outcome, task, facts), reason: idle.text, more: [(said && fact === said) || idle.chore === 'rows' ? idle.text : null, task.lifecycle === 'HOLD' ? 'On hold' : null, notes.length ? notesText(notes) : null].filter(Boolean).join('; '), chore: idle.chore ?? (fact && fact !== said ? confirm : null), ...(idle.owner ? { owner: true } : {}), ...(idle.rows ? { rows: true } : {}), ...beside };
}

// The band of a started task, not blocked and with no sign-off due, that no session is at work on: IN PROGRESS while it holds a
// lane (lanesOn), else where it waits (programme-idle-status.cjs).
function idleBand(outcome, child, facts) {
  return facts.workOn(outcome.issue).length ? NOW_IN_PROGRESS : idleStatus().of(outcome, child, facts);
}

// Whether the task is lane work: started and not finished, its rows not all done (rowsDone), not put on hold or set
// back to planned, and no prerequisite on another task or pull request still open (a readable `task #n` blocker, or a
// `pr #n` blocker naming another task's pull request, with no open or disposed UNBLOCKED). CI, a review, a merge, a
// fix, an owner wait (a decision, a UAT or an owner record), a `pr #n` blocker naming the task's own pull request
// (ownPrWait) and a free-text note never make it otherwise. Not each wait that holds it (holdsOn) does: one on a day, a release or the
// owner ends by itself, so the task keeps its place as lane work. It takes no lane by itself: a lane is a live cycle
// (liveCycles), handed out again from the top of the queue at each cycle's end (INT-TK1808-10).
function laneHeld(outcome, child, facts) {
  return laneActive(outcome, child) && !holdsOn(child, facts).some(({ wait }) => ['task', 'pr'].includes(wait.kind));
}

// The board facts a task's row could read once every task's document is seen, for a reader that holds only
// the task's own (the row painter): `facts` with `tracked` set each way other documents could set it: whether a pull
// request the page lists, other than the one the task tracks, is another task's (a wait on it is then a
// prerequisite, ownPrs; PR 2031 G2 L5), and whether another task's builder made one that no builder of this task did.
// The painter draws the row only when every variant draws it the same. Task 0 stands for a task whose document was not read.
function rowVariants(outcome, child, facts) {
  const unseen = 0;
  const listed = (Array.isArray(child?.prs) ? child.prs.map(entry => entry?.number) : []).filter(number => Number.isSafeInteger(number) && number !== child?.pr?.number);
  const made = { ...facts, makers: () => ({ of: () => [], elsewhere: (_issue, number) => (facts.makers().of(number).length ? null : unseen) }) }, othersTrack = new Map(facts.tracked);
  for (const number of listed) othersTrack.set(number, new Set([...(othersTrack.get(number) || []), unseen]));
  return [facts, made, ...(listed.length ? [{ ...facts, tracked: othersTrack }] : [])];
}

// A started task with rows left that is not on hold or set back to planned.
function laneActive(outcome, child) {
  if (!child || graphClass(outcome, child) !== 'NOW' || isFinished(outcome, child) || rowsDone(child)) return false;
  return !require('./programme-lane-cycles.cjs').laneParked(child);
}

// What the whole of a started task waits on, or null: its prerequisites met (an open or disposed UNBLOCKED), or the
// agent's or the owner's owed UAT.
function taskFact(outcome, child, facts, { waits, met, ower }) {
  const readable = waits.filter(entry => entry.wait && !entry.lane);
  const lane = text => ({ text, chore: null });
  const owner = text => ({ text, chore: null, owner: true });
  if (met && readable.length) return { ...lane(`Ready: ${readable.map(entry => waitPhrase(entry.wait)).join(', ')} met`), met };
  if (ower === 'agent') {
    if (agentUatAt(child, child.uat.at_head) === 'FAILED') return lane(`Agent: ${owedUat(child).replace(/^UAT/, 'UAT failed')}`);
    const progress = agentUatProgress(outcome, child);
    return lane(`Agent: ${owedUat(child)} owed${progress ? `, ${progress}` : ''}`);
  }
  // A UAT the owner owes while a blocker holds it is not theirs yet (waitsOnBlocker): its note comes first.
  if (ower === 'owner' && !waitsOnBlocker(child, facts.parent) && !ownerTestHeld(child, facts.parent)) return owner(`Owner: ${owedUat(child)} owed`);
  return null;
}

// A task's free-text blockers, as its row and the controller's chore say them.
const notesText = notes => `Note: ${notes.map(entry => publicText(entry.text)).join('; ')} (replace with a readable blocker)`;

// Why a started task nobody is on waits, the first that applies: what it waits on (wholeBand `fact`), a
// returned gate, on hold (holding the task is the controller's confirmation of a quiet gate, so it is no
// chore: G2 L2 on PR 1733), its gate's state (session closed, assigned and never started, active with no
// checkpoint, quiet since its last checkpoint, interrupted), a free-text blocker, rows a merged PR settled
// still to tick (an open ROWS_UNTICKED, facts.rowsDue: the controller's chore), set back to planned, rows
// set with only the owner's test rows left after a merge (the rows chore), rows left after a merge that no merged PR settled and no wait
// holds (lane work: rows nobody built yet), else nobody on it. Where every open row waits (allWait) that comes first, `blocked`.
const allWait = (child, facts) => facts.rowWaits(child)?.build === 0 && ownPrSteps().ownOpenPr(child, facts) === null;
const rowsHold = (outcome, child, facts) => facts.rowWaits(child)?.build === 0 && taskBand(outcome, child, facts).status === NOW_BLOCKED; // "Can it move?", answered once by the board: where this is true no finding asks for its start or next slice. It reads the running chats' journals (BoardFactsReader); a caller with none asks allWait of a task with no open gate.
function waitReason(outcome, child, facts, { notes, fact }) {
  const lane = text => ({ text, chore: null }), chore = (text, kind) => ({ text, chore: kind });
  const rows = said => ({ ...said, rows: true }); // Nothing but its own open rows says what it waits on (diffAged).
  const stuck = beside => (allWait(child, facts) ? rows({ text: `Blocked: ${[facts.rowWaits(child).text, beside?.text].filter(Boolean).join('; ')}`, chore: beside?.chore ?? null, blocked: true }) : beside);
  if (fact) return fact.met ? stuck(fact) : fact;
  const gate = child.gate || {}, role = gate.role ? publicText(gate.role) : null;
  if (role && gate.state === 'SUBMITTED') return chore(`${role} returned, controller's step`, 'returned');
  if (child.lifecycle === 'HOLD') return rows(lane('On hold'));
  if (role && ['ASSIGNED', 'ACTIVE'].includes(gate.state) && !IdleStatus.reviewEnded(child)) {
    const state = gate.state.toLowerCase();
    if (!gateSessionOpen(child)) return lane(`${role} ${state}, session closed`);
    const signs = [journalsNeeded(outcome, child).length ? journalAt(child, facts) : null, sessionSignAt(child)].filter(value => value !== null);
    if (signs.length) return chore(`${role} quiet since ${sgtMinute(Math.max(...signs))} SGT`, 'quiet');
    return chore(gate.state === 'ASSIGNED' ? `${role} assigned, not started` : `${role} active, no checkpoint`, 'quiet');
  }
  if (role && gate.state === 'INTERRUPTED') return stuck(lane(`${role} interrupted`));
  if (notes.length) return stuck(chore(notesText(notes), 'note'));
  const count = child.private?.done_when;
  const left = [child.pr, ...(child.prs || [])].some(entry => entry?.state === 'MERGED') && count && count.ticked < count.total ? count.total - count.ticked : 0;
  if (left && facts.rowsDue?.has(outcome.issue)) return stuck(chore(`Merged; ${left} of ${count.total} rows not ticked`, 'rows'));
  // A planned task with its task PR open, or one only merged work started, has not been set back (setBack).
  if (require('./programme-lane-cycles.cjs').setBack(child)) return rows(lane('Set back to planned'));
  const open = ownPrSteps().ownOpenPr(child, facts); // Its own open PR with no step read yet (prStep): checks or review.
  if (open !== null) return lane(ownPrSteps().openStep(child, facts, open).text);
  if (allWait(child, facts)) return stuck();
  // A `You` row is the owner's own test, never build work (G2 M2 on PR 1888): rows set with only those left stay the rows chore. A page row cannot be told apart.
  if (left && child.private?.rows && !rowsReader().rowsLeft(child.private.rows, { except: ['You'] }).length) return rows(chore(`Merged; ${left} of ${count.total} rows left: the owner's test`, 'rows'));
  if (left) return rows(lane(`Merged; ${facts.rowWaits(child)?.build ?? left} of ${count.total} rows left to build`));
  return rows(lane('Nobody on it'));
}

// The task's status: WORKING · IN PROGRESS, WAITING MERGE, UNBLOCKED, NEXT UP, BLOCKED, ON HOLD, COMPLETED or RETIRED (taskBand).
function statusCell(outcome, child, facts) {
  return taskBand(outcome, child, facts).status;
}

// How a finding names a task's board row: its status and reason, such as `NEXT UP (G1 interrupted)`.
function shownAs(outcome, child, facts) {
  const { status, reason } = taskBand(outcome, child, facts);
  return `${status} (${cutText(reason, 160)})`;
}

// The task's quiet gate (liveWork kind `quiet`) while the task still reads at work for it (taskBand's
// atWork) or confirming it is the controller's chore, as on a blocked task, whose lane it holds; or null: what TASK_IDLE raises at
// once. Each job is read by itself, so one gone quiet shows beside one at work; a named task's `role` says which.
function quietGate(outcome, child, facts) {
  const jobs = boardJobs(outcome, child, facts);
  const quiet = jobs.map(job => ({ ...job, live: jobWork(outcome, job.doc, facts) }))
    .find(({ doc, own, live }) => { if (live?.kind !== 'quiet') return false; const { atWork, chore } = wholeBand(outcome, doc, facts, own, child); return atWork || chore === 'quiet'; });
  if (!quiet) return null;
  return jobsOf(child).named ? { ...quiet.live, role: `${sliceText(quiet.name)} ${quiet.live.role}` } : quiet.live;
}

// True when the binding's min_toolkit reads the finding codes and keys added after the readers-first
// release (programme-readers.cjs readersReady): WAIT_AGED, BLOCKER_DEAD and the keys later slices write
// wait for it, since an older copy refuses a document that holds them.
function newReadersReady(binding) {
  return require('./programme-readers.cjs').readersReady(binding);
}

// The findings that already say why a started task waits (WAIT_AGED leaves the task to them).
const WAIT_FINDING_CODES = Object.freeze(['TASK_IDLE', 'TASK_MERGED_OPEN', 'UNBLOCKED', 'BLOCKER_DEAD', 'BLOCKED_RECHECK']);

// A test on a task's number: true while a wait finding (WAIT_FINDING_CODES) names it and is open (new or
// acknowledged) after this pass, as the parent's attention write itself decides (parentAttentionWrite on
// a copy of `parent`, kept answers included, with this pass's `raised` findings), so a disposed one that
// stays disposed never counts, on the list or kept off it, and one this pass reopens does. On a complete
// pass an entry this pass did not raise resolves, so only raised entries count; a single-task pass
// resolves nothing, so every open one counts.
function waitFindingOpen(parent, raised, { complete, now }) {
  const seen = raised.filter(entry => WAIT_FINDING_CODES.includes(entry.code));
  const ids = new Set(seen.map(entry => findingId(FINDING_CODES[entry.code].source, entry.code, entry.issue, null, null)));
  const after = parentAttentionWrite(parent, list => foldList(list, { source: 'reconcile', complete: false, seen, now }), { now }).attention;
  const open = new Set(openFindings(after).filter(entry => WAIT_FINDING_CODES.includes(entry.code) && (!complete || ids.has(entry.id))).map(entry => entry.issue));
  return issue => open.has(issue);
}

// True while a session is at work on the task (liveWork), a quiet gate only while the task still reads at
// work for it (taskBand's atWork): the free-lane pick and the stillness checks read it.
function workLive(outcome, child, facts) {
  return boardJobs(outcome, child, facts).some(({ doc, own }) => {
    const live = jobWork(outcome, doc, facts);
    return Boolean(live) && (live.kind !== 'quiet' || Boolean(wholeBand(outcome, doc, facts, own, child).atWork));
  });
}

// True when a started, unfinished task lists blockers, so they are checked again on every pass (the
// sweep's UNBLOCKED, BLOCKER_DEAD and BLOCKED_RECHECK, and the controller's turn-end read), whether or
// not a session is at work on it: a pass that skipped them would resolve an UNBLOCKED it never judged, and
// a working gate's cell names a met blocker as met (afterLiveGate).
function blockerRecheckDue(outcome, child) {
  return Boolean(child?.blockers?.length && graphClass(outcome, child) === 'NOW');
}

// The open tasks a cleared prerequisite would free (INT-TK421-1529), for the controller's turn-end read
// (the attention cache's `waits`): each unfinished task nobody is at work on (no gate assigned or active
// with its session open) whose every blocker but its lane's own waits (holdingWaits) reads `task #<n>` or
// `pr #<n>` with no UNBLOCKED standing
// for them, and, while never started, every unfinished catalogued task its `after` names. A task listing
// any other blocker, or more than `limit` prerequisites, waits on more than one read can settle, so the
// sweep keeps it. A task whose document is not in `docs` is left out. Returns [{ issue, on: [{ kind:
// 'task' | 'pr', number }] }], lowest issue first. One whose open rows all wait is left out, unless it owes a UAT or a gate of it is open (returned, or its chat closed).
function prerequisiteWaits(parent, docs, { now, limit = 20 } = {}) {
  const facts = boardFacts(parent, docs, { now });
  const catalogued = new Set(parent.outcomes.map(outcome => outcome.issue));
  const out = [];
  for (const outcome of parent.outcomes) {
    const child = docs.get(outcome.issue);
    if (!child || isFinished(outcome, child) || facts.unblocked.has(outcome.issue) || (allWait(child, facts) && !uatOwer(child) && !journalsNeeded(outcome, child).length)) continue;
    if (workingRole(child) !== null) continue;
    // The lane's own waits are no prerequisite (INT-TK421-1675): nothing is read for them.
    // So does one on a row of a task: ticking the row is no change this read sees (the sweep reads the page).
    const waits = holdingWaits(child, parent.parent_issue).map(entry => entry.wait);
    if (waits.some(wait => !wait || wait.row || !['task', 'pr'].includes(wait.kind))) continue;
    const after = taskStarted(child) ? [] : (outcome.after || []).filter(number => number !== outcome.issue && catalogued.has(number) && !facts.finished.has(number));
    const on = [...waits.map(wait => ({ kind: wait.kind, number: wait.target })), ...after.map(number => ({ kind: 'task', number }))]
      .filter((wait, index, list) => list.findIndex(other => other.kind === wait.kind && other.number === wait.number) === index);
    if (on.length && on.length <= limit) out.push({ issue: outcome.issue, on });
  }
  return out.sort((a, b) => a.issue - b.issue);
}

// True when a merged task's only proof left starts with the agent's UAT (closeCheckDue, and the
// agent owes the owed UAT: uatOwer). Once the agent's UAT passes, or is found owner-only, the row
// reads `Sign-off due` with the owner's UAT.
function agentUatDue(outcome, child) {
  return closeCheckDue(outcome, child) && uatOwer(child) === 'agent';
}

// The head of a landed task's owed agent UAT that has not started, or null: the agent owes it
// (agentUatDue) at a recorded head and nothing is recorded at that head (a record at an older head
// does not count). AGENT_UAT_UNSTARTED flags it and a new G0 or G1 assignment waits for it
// (unstartedAgentUats); its start (STARTED) or any result clears it.
function agentUatUnstarted(outcome, child) {
  if (!child || !agentUatDue(outcome, child) || !isSha(child.uat.at_head)) return null;
  return agentUatAt(child, child.uat.at_head) === null ? child.uat.at_head : null;
}

// Every landed task whose owed agent UAT has not started (agentUatUnstarted), from the documents given
// (`docs`, issue -> child document): [{ issue, at_head, pr }], for this computer's attention cache, so
// the controller's turn end stops until each start is recorded. One whose AGENT_UAT_UNSTARTED at that head
// is disposed with a reason is left out, as unstartedAgentUats leaves it: the dispose quiets it there too.
function agentUatsOwed(parent, docs) {
  const disposed = new Set(attentionEntries(parent).filter(entry => entry.code === 'AGENT_UAT_UNSTARTED' && entry.state === 'disposed').map(entry => `${entry.issue}:${entry.head}`));
  return (parent?.outcomes || []).flatMap(outcome => {
    const doc = docs.get(outcome.issue);
    const head = agentUatUnstarted(outcome, doc);
    return head && !disposed.has(`${outcome.issue}:${head}`) ? [{ issue: outcome.issue, at_head: head, pr: uatPr(doc) }] : [];
  });
}

// The agent UATs a new G0 or G1 assignment waits for: each open AGENT_UAT_UNSTARTED finding on the
// parent whose task, read again now (`readChild`), still owes an unstarted agent UAT at the finding's
// head. A start recorded since the last pass lets the assignment through at once; a disposed finding
// (its reason kept) never blocks. Returns [{ id, issue, head }].
function unstartedAgentUats(parentDoc, readChild) {
  const outcomes = new Map((parentDoc?.outcomes || []).map(outcome => [outcome.issue, outcome]));
  return openFindings(parentDoc?.attention || []).filter(entry => entry.code === 'AGENT_UAT_UNSTARTED' && outcomes.has(entry.issue) && isSha(entry.head))
    .filter(entry => agentUatUnstarted(outcomes.get(entry.issue), readChild(entry.issue)) === entry.head)
    .map(entry => ({ id: entry.id, issue: entry.issue, head: entry.head }));
}

// How far a landed task's owed agent UAT has got, for the graph and the task page: `started` once
// STARTED is recorded at the owed head, `not started` while AGENT_UAT_UNSTARTED holds, else null.
function agentUatProgress(outcome, child) {
  if (uatOwer(child) !== 'agent') return null;
  if (agentUatAt(child, child.uat.at_head) === 'STARTED') return 'started';
  return outcome && agentUatUnstarted(outcome, child) ? 'not started' : null;
}

// True when a task in progress has only proof left: its tracked task PR merged, no task PR is open
// or draft, no blocker is listed and no gate is still at it (none, or its gate RETIRED; an assigned,
// active, submitted, owner-waiting or interrupted gate keeps the task in progress, but a named job's
// interrupted one is over: TaskJobs over). The issue stays
// open until its proof (an owed UAT, a closing check) lands; its row reads the band taskBand gives it
// (`Sign-off due` once every row is done), never a gate that has already returned. A task the
// controller set back to planned after a merge has had its close check (its next slice waits), so it
// is not due again.
function closeCheckDue(outcome, child) {
  return graphClass(outcome, child) === 'NOW' && child.lifecycle !== 'PLANNED' && child.pr?.state === 'MERGED' && !listsBlocker(child)
    && jobsOf(child).over()
    && ![child.pr, ...(child.prs || [])].some(pr => ['OPEN', 'DRAFT'].includes(pr?.state));
}

// True while a stored gate of the task (any of its jobs') is assigned, active, submitted or waiting on the owner
// (LIVE_GATE_STATES) and its current assignment has a session with no close recorded (gateSessionOpen,
// with its narrow fallback). This is the stored gate the owner's and agent's next steps wait behind
// (gateAtWork); whether a session is really at work is liveWork's, with the board facts.
function gateSessionLive(child) {
  return anyJob(child, doc => Boolean(doc?.gate?.role) && LIVE_GATE_STATES.includes(doc.gate.state) && gateSessionOpen(doc));
}

// False when a live gate's session is read from its gate state alone (gateSessionOpen's fallback: no
// session entry), so the status read can say so.
function gateSessionRecorded(child) {
  return !anyJob(child, doc => doc?.gate?.role && LIVE_GATE_STATES.includes(doc.gate.state) && !currentGateSessions(doc).length);
}

// The role of an assigned or active stored gate with an open session, blocked or not, or null: the first such job's.
function workingRole(child) {
  return jobsOf(child).views().map(({ doc }) => doc).find(doc => doc?.gate?.role && ['ASSIGNED', 'ACTIVE'].includes(doc.gate.state) && gateSessionOpen(doc))?.gate.role ?? null;
}

// True while a gate is open on the task for the owner's close (gate_live): every gate state but RETIRED,
// the accepted final one, blocked or not (assigned, active, submitted, interrupted or waiting on the owner).
// workingRole stays narrower, since the board reads a submitted or interrupted gate as no work at hand. A named job's
// interrupted gate is over, so it holds no close.
function gateOpen(child) {
  return jobsOf(child).views().some(({ name, doc }) => Boolean(doc?.gate?.role) && GATE_STATES.includes(doc.gate.state) && !(name === MAIN ? ['RETIRED'] : ['RETIRED', 'INTERRUPTED']).includes(doc.gate.state));
}

// The gate at work on the task, as its role in words, or null: live and not blocked. Its work is then the
// current step, so a UAT still owed (often on an earlier PR) shows after it, not in its place.
function gateAtWork(child) {
  const role = workingRole(child);
  return role !== null && !listsBlocker(child) ? publicText(role) : null;
}

// What a task waiting on the owner asks of them, or null when it does not wait on the owner. A gate
// waiting on the owner asked a question: `decision`, even with a UAT owed. A task waiting on the
// owner with a UAT still owed waits for that UAT (owedUat) once it is the owner's (uatOwer); while
// the agent owes it, the task waits on the agent, not the owner. Otherwise it waits for a
// `decision`. The graph's Waiting on cell and CURRENT's In progress line both read it.
function ownerAsk(child) {
  if (asksOwner(child)) return 'decision';
  if (child.lifecycle !== 'WAITING_OWNER') return null;
  const ower = uatOwer(child);
  if (ower === 'agent') return null;
  return ower === 'owner' ? owedUat(child) : 'decision';
}

// True when the task lists a blocker other than the owner's own record (`owner #<n> after <date>:`): a
// deploy, a merge, a review, another task, a Toolkit version or any free text. Whatever the owner would owe
// there waits on that blocker, not on them, until the controller removes it (#1467 row 30, owner: "then dont
// tell me need me until its ready for me"). A gate's question to the owner is answered now, so it never waits. A
// blocker that names the part it holds holds only that: the owner's test when it says so (ownerTestHeld). Wider than holdsOn: met waits and plain words count too.
function waitsOnBlocker(child, parent = null) {
  if (!child || asksOwner(child)) return false;
  return holdingWaits(child, parent).some(entry => !entry.wait?.holds && entry.wait?.kind !== 'owner');
}

// True when a blocker that is not the owner's own record holds the task's close: one on the whole task, or on an owner's
// test still to be done.
function closeWaits(child, parent = null) {
  return Boolean(child) && !asksOwner(child) && holdingWaits(child, parent).some(entry => entry.wait?.kind !== 'owner');
}

// The owner's next step on a task, or null: { ask, after }. The owner's ask (ownerAsk), else a UAT
// the owner owes (uatOwer), now or `after` the gate at work. A blocker is never an owner step, and a task
// that waits on one (waitsOnBlocker) has none until it is removed. The graph's Waiting on cell, CURRENT,
// `attention`'s owner waits (ownerWaits), the OWNER_OK_CLOSE check and the turn-end owner steps all read it.
// One cell shows a held owner UAT on purpose: `Sign-off due` lists all that is left, so an owner UAT a
// `toolkit` blocker holds reads beside its release (`Owner: UAT ...; Release <x.y.z>`), not as an owner step.
function ownerStep(outcome, child, parent = null) {
  if (!child || isFinished(outcome, child) || waitsOnBlocker(child, parent)) return null;
  const ask = ownerAsk(child);
  if (ask === 'decision') return { ask, after: null };
  if (uatOwer(child) !== 'owner' || ownerTestHeld(child, parent)) return null;
  if (ask) return { ask, after: null };
  return { ask: owedUat(child), after: gateAtWork(child) };
}

// The agent's next step on a task, or null: { ask, after } for a UAT the agent owes (uatOwer), `UAT
// failed ...` when its recorded result at that head is FAILED, now or `after` the gate at work. An
// owner step and a listed blocker come first. Never an owner wait.
function agentStep(outcome, child) {
  if (!child || isFinished(outcome, child) || listsBlocker(child) || ownerStep(outcome, child) || uatOwer(child) !== 'agent') return null;
  const uat = owedUat(child);
  const progress = agentUatProgress(outcome, child);
  const ask = agentUatAt(child, child.uat.at_head) === 'FAILED' ? uat.replace(/^UAT/, 'UAT failed') : progress ? `${uat}, ${progress}` : uat;
  return { ask, after: gateAtWork(child) };
}

// The tasks waiting on the owner, in the graph's order (graphOrder), each with its step, PR and head. A step
// that is the owner's UAT also says why it is the owner's: `agent_uat` PASSED (the owner's look, or
// close OK, is all that is left) or OWNER_ONLY (the owner must still test), with `uat_head`, the head
// the UAT is owed and the agent's result was recorded at (a train merge, say, not the PR head), and
// `pr_state`. Decisions carry none. Every wait says whether a gate is live on the task (`gate_live`:
// any gate but a RETIRED one, blocked or not), which `after` does not show for a gate on a task waiting on the
// owner or a blocked gate; the stale-work net never offers the owner a close while one is. A close handed to the
// owner (closesHanded) is a wait too, marked `close`, on a task with every row done and no other owner step.
// `owed` is what the tasks' merged pull requests owe (OwedTests `of`): a test one names is the owner's wait, marked `test` with
// its number, and without that answer no close is offered.
function ownerWaits(parent, children, owed = null) {
  const handed = closesHanded(parent);
  const closeStep = (outcome, child) => {
    const mine = handed.has(outcome.issue), pr = owed ? owed.get(outcome.issue) : null;
    if (pr === null || !signOffCandidate(outcome, child) || closeWaits(child, parent.parent_issue)) return null;
    if (pr === undefined) return mine ? { ask: 'OK to close', after: gateAtWork(child), close: true } : null;
    return (mine || !keptOpen(child)) && uatOwer(child) !== 'agent' && child.lifecycle !== 'HOLD' ? { ask: require('./programme-owed-tests.cjs').owedText(pr), after: gateAtWork(child), test: pr } : null;
  };
  return graphOrder(parent, children, new Map()).flatMap(outcome => {
    const child = children.get(outcome.issue);
    const step = ownerStep(outcome, child, parent.parent_issue) || closeStep(outcome, child);
    if (!step) return [];
    const agentUat = step.ask !== 'decision' && !step.close && uatOwer(child) === 'owner'
      ? { agent_uat: agentUatAt(child, child.uat.at_head), uat_head: child.uat.at_head, pr_state: child.pr?.state || null } : {};
    return [{ issue: outcome.issue, ...step, ...agentUat, gate_live: gateOpen(child), pr: child.pr?.number || null, head: isSha(child.pr?.head) ? child.pr.head : null }];
  });
}

// The Waiting on cell of a row: the status rule's reason (taskBand), `-` for a finished row.
function waitingCell(outcome, child, facts) {
  return rowWords(taskBand(outcome, child, facts));
}
// What the page says of a row: its lanes and what the task waits on (bandAndRows `page`), else the rule's reason.
const rowWords = band => band.page ?? band.reason;

// A task's DONE WHEN progress, `Progress: <ticked>/<all>`, from the count its state keeps
// (private.done_when, noteDoneWhen), or null when its page had no DONE WHEN checkbox row. Read from
// state alone, a row draws the same for the same state, whichever pages a pass read.
function progressText(child) {
  const count = child?.private?.done_when;
  return count ? `Progress: ${count.ticked}/${count.total}` : null;
}

// One PROGRAMME GRAPH row, as { status, text }: the full pass draws every row with it and the row
// painter (programme-row-paint.cjs) one task's. `at` is the row's update time in milliseconds, or null. An IN PROGRESS
// row's status counts the lanes on the task now, never the cap (#1808 row 193), and only such a row holds one, so the page adds
// up to the lanes in use.
function graphRow(outcome, child, issue, facts, at) {
  const band = taskBand(outcome, child, facts);
  const { status } = band, words = rowWords(band);
  const progress = progressText(child);
  const cell = !progress ? words : words === '-' ? progress : `${progress}, ${words}`;
  const lanes = facts.lanesOn(outcome.issue).length;
  // A member of a merge train whose one lane stands on another row says that it shares it (#1808 row 414).
  const count = !lanes && facts.cyclesOn(outcome.issue).some(cycle => cycle.shares) ? 'shares 1 lane' : `${lanes} ${lanes === 1 ? 'lane' : 'lanes'}`;
  return { status, text: `|${taskName(outcome, issue, facts.titles)}|#${outcome.issue}|${status}${status === NOW_IN_PROGRESS ? ` · ${count}` : ''}|${cell}|${at === null ? '-' : sgtMinute(at)}|${queueCell(outcome, isFinished(outcome, child))}|` };
}

// The Queue # cell: an open task's queue number, whatever its status, or `-` for one with none and for a
// finished one.
function queueCell(outcome, finished) {
  return !finished && queueNumbers.numbered(outcome) ? String(outcome.order) : '-';
}

// `issues` maps an issue number to what GitHub shows for it (title, close time). The Waiting on
// cell starts with the task's DONE WHEN progress when its page has DONE WHEN rows.
// `facts` are the board facts of this read (boardFacts).
function renderParentBlockBody(parent, children, issues, facts) {
  const updated = outcome => lastUpdatedAt(outcome, children.get(outcome.issue), issues.get(outcome.issue));
  const rows = graphOrder(parent, children, issues)
    .map(outcome => graphRow(outcome, children.get(outcome.issue), issues.get(outcome.issue), facts, updated(outcome)).text);
  return [
    revisionLine(parent, children),
    '# PROGRAMME GRAPH',
    '',
    `State revision ${parent.revision}. Order: every open task by Queue #, lowest first, whatever its status, then the latest ${GRAPH_COMPLETED_SHOWN} COMPLETED (most recent last). Queue # is each open task's own number: it keeps it until it closes, only the controller gives or changes one, and a lane that opens takes one task: WAITING MERGE first, then UNBLOCKED, then new work, each by the lowest number that can start; one an earlier start skipped because no chat could open for it goes ahead of its group (a task that cannot start keeps its number; \`-\` is a task not placed yet, or finished). Last Updated is when the task was last worked on: a gate started, returned or was reviewed, a pull request opened, got a push, merged or closed, or a UAT result came in. Comments, records, row ticks, blockers, releases and next actions never move it. A finished task shows when it finished. PRs, review and UAT are on each task page.`,
    '',
    ...graphHeader(),
    ...rows,
  ].join('\n');
}

// A task page's decision link, in place of the old comment trace: the decision records stay as
// tagged comments on the issue, listed by `programme.cjs trace <n>`, and the body keeps one link, to
// the newest tagged comment or owner record (of `prefix`'s series) by an account that can write here (`latest`, or null), and
// says how many `newer` ones it left out because their author cannot. Index and directory pages an older Toolkit
// posted, archive comments and bot comments are never that link. Throws WriterUnread when its author could not be read.
function latestDecisionComment(number, comments, prefix) {
  const { commentTag, isArchiveComment } = require('./decision-tags.cjs');
  const { isBot } = require('./decision-trace-audit.cjs');
  const owner = new Set(require('./decision-history.cjs').ownerRecords(number, comments || [], { prefix }).map(found => found.comment));
  const tagged = (comments || []).filter(comment => !isBot(comment) && (commentTag(comment.body) || owner.has(comment)) && !isArchiveComment(comment.body)
    && ![INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER].some(marker => String(comment.body || '').includes(marker))
    && !String(comment.body || '').includes('programme-trace intent='));
  const latest = lastCounted(tagged.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))).map(comment => ({ comment })))?.comment ?? null;
  return { latest, newer: tagged.length - 1 - tagged.indexOf(latest) };
}

// A task page carries its decision link as one AGENT CONTEXT line (the TRACE block). The programme
// page has no TRACE block: its AGENT CONTEXT block links the decision index (renderContextBlockBody).
// The line starts with the link to the task's handover file (`handover`), which holds the gate,
// review, release, next action and blockers the page no longer shows. With the newest one's author unread, the page keeps
// the link it has (`page` is its body).
function renderTraceBlockBody(number, comments = [], repository = '', handover = null, page = '', prefix = null) {
  const newest = unlessUnread(() => {
    const { latest, newer } = latestDecisionComment(number, comments, prefix);
    return `${newer ? `Left out: ${leftOut(newer)} · ` : ''}${latest ? `Newest: [${latest.id}](${commentLink(issueUrl(repository, number), latest.id)})` : newer ? 'Newest: none by an account that can.' : 'None yet.'}`;
  }) ?? / · ((?:Left out: [^·\n]* · )?Newest: \[\d+\]\(\S+\))$/m.exec(findStateBlock(String(page || ''), TRACE_BLOCK_NAME).block?.body)?.[1] ?? 'Newest: not read yet.';
  return ['# AGENT CONTEXT', `<!-- programme-trace issue=${number} -->`,
    `${handover ? `Handover: [handover file](${handover}) · ` : ''}Decisions: \`programme.cjs trace ${number}\` · ${newest}`].join('\n');
}

// The generated CURRENT summary, kept slim: the board line, the `WORKING · IN PROGRESS` tasks (a session at
// work, a quiet live gate or the task's own open pull request, idleBand, or its sign-off due) in Programme Graph order, each with
// its Waiting on reason and, while that PR is open, the task's PR, then one line with the attention
// counts and the holds (every other started task, and queued ones listing a blocker), then any open
// PASS_STOPPED finding in full, since a stopped pass means the page itself may be behind. What starts
// next is the graph's queue; every other finding is in `programme.cjs attention`. `facts` are the board facts of
// this read (boardFacts).
function renderCurrentBlockBody(parent, children, issues, now, board, facts) {
  const rows = graphOrder(parent, children, issues).map(outcome => ({ outcome, child: children.get(outcome.issue), band: taskBand(outcome, children.get(outcome.issue), facts) }));
  // Only an open pull request is named, and not twice when the row's words name it.
  const named = reason => new Set([...String(reason).matchAll(/PR #(\d+)/g)].map(match => Number(match[1])));
  const openPr = row => (row.child.pr.number && ['OPEN', 'DRAFT'].includes(row.child.pr.state)
    && !named(rowWords(row.band)).has(row.child.pr.number) ? `PR #${row.child.pr.number}` : null);
  const working = rows.filter(row => row.band.status === NOW_IN_PROGRESS).map(row => `- ${[`#${row.outcome.issue} ${taskName(row.outcome, issues.get(row.outcome.issue), facts.titles)}`,
    openPr(row), rowWords(row.band)].filter(Boolean).join(' · ')}`);
  const holds = rows.filter(row => row.child && !isFinished(row.outcome, row.child) && row.band.status !== NOW_IN_PROGRESS
    && (taskStarted(row.child) || listsBlocker(row.child))).length;
  return [
    '# CURRENT',
    '<!-- programme-current -->',
    ...(board ? [board] : []),
    `_Generated from the programme state (revision ${parent.revision}). PROGRAMME GRAPH and AGENT CONTEXT follow._`,
    '',
    '**In progress**',
    ...(working.length ? working : ['- None.']),
    '',
    `**${attentionLine(parent.attention, now)}** · Holds: ${holds} · Full list: \`programme.cjs attention\``,
    ...openFindings(parent.attention).filter(entry => entry.code === 'PASS_STOPPED').map(entry => `- ${entry.state === 'acknowledged' ? '(acknowledged) ' : ''}${findingText(entry)}`),
  ].join('\n');
}

// The freshness line a page shows in its CURRENT block, or null.
function boardLineOf(body) {
  const current = findStateBlock(String(body || ''), CURRENT_BLOCK_NAME).block;
  return current?.body.split('\n').find(line => /^(?:Board updated: |⚠️ Board out of date |⚠️ Sweep stuck)/.test(line)) || null;
}

// The links that open a task page or PR: the programme parent, any expected parents in between,
// the task, then its PR. GitHub turns each #n into a link.
function renderNavBlockBody(chain, pr) {
  return ['# PATH', '<!-- programme-nav -->', `${chain.map(number => `#${number}`).join(' > ')}${pr ? ` > PR #${pr}` : ''}`].join('\n');
}

// The links block of a PR page: one path line per task the PR works on.
function renderPrNavBlockBody(chains, pr) {
  return ['# PATH', '<!-- programme-nav -->', ...chains.map(chain => `${chains.length > 1 ? '- ' : ''}${chain.map(number => `#${number}`).join(' > ')} > PR #${pr}`)].join('\n');
}

// The PR GRAPH of a task page: every open PR, then the latest PR_GRAPH_FINISHED finished ones, then the older ones' count with their numbers in a fold.
// A row is the PR's title (titleCell), its number, its status and its merge commit. The tracked PR's status cell also carries
// the task's gate and, while a UAT is owed, `Agent UAT owed` or `Owner UAT owed` (uatOwer). With no PR yet, or no tracked PR
// among the rows shown, one line under the graph carries them instead, so they always show. Review,
// release and the next action are in the task's handover file.
const PR_GRAPH_FINISHED = 3;
// Titles are cut to this many characters, so long titles cannot fill the page's budget.
const PR_TITLE_SHOWN = 60;
// A PR title as its PR GRAPH cell. Anyone who opens a PR writes its title, so it is shown as code:
// GitHub forms no link, image, mention, issue reference or autolink inside code. Look-alikes stand in
// for the characters that could end the code, open a comment or Toolkit marker (`<`, `>`) or form a
// ` · UAT: <state>` segment the closure guard reads (the middle dot); a pipe is escaped for the table.
// A title that is missing, or looks like a secret, shows `-`. Titles are never saved in state: a
// pass that did not read a PR's title keeps the cell its page already shows (pageTitles).
const TITLE_LOOKALIKES = Object.freeze({ '`': "'", '\\': '\uFF3C', '<': '\u2039', '>': '\u203A', '\u00B7': '\u2022', '|': '\\|' });
function titleCell(title) {
  const line = cutText(title, PR_TITLE_SHOWN);
  if (!line || secretShaped(title) || secretShaped(line)) return '-';
  return `\`${line.replace(/[`\\<>\u00B7|]/g, char => TITLE_LOOKALIKES[char])}\``;
}
// The titles a page's own PR GRAPH shows, by PR number, read back from its STATE block. A block
// edited by hand (its hash no longer matches) gives none.
function pageTitles(body) {
  const titles = new Map();
  const { block } = findStateBlock(String(body || ''));
  if (!block || block.tampered) return titles;
  for (const match of block.body.matchAll(/^\|`((?:\\\||[^`|])*)`\|#([1-9][0-9]*)\|/gm)) titles.set(Number(match[2]), match[1].replace(/\\\|/g, '|'));
  return titles;
}
function prGraphLines(child, titles = null, outcome = null) {
  const listed = child.prs || [];
  const tracked = child.pr?.number && !listed.some(pr => pr.number === child.pr.number)
    ? [{ number: child.pr.number, state: child.pr.state === 'DRAFT' ? 'OPEN' : child.pr.state || 'OPEN', merge_sha: null }] : [];
  const all = [...tracked, ...listed];
  // Each job's gate shows on the pull request that job works on; with named jobs it says which job it is.
  const jobs = jobsOf(child);
  const gates = jobs.gated().map(({ name, doc }) => ({ on: doc.pr?.number ?? null, text: [doc.gate?.role, doc.gate?.state].filter(Boolean).map(publicText).join(' '), name }))
    .filter(gate => gate.text).map(gate => ({ on: gate.on, text: jobs.named ? `${sliceText(gate.name)} ${gate.text}` : gate.text }));
  // An owed UAT goes on the PR it was recorded on (uatPr); one with no recorded head on the tracked PR.
  // It names who owes it (uatOwer): the agent first, then the owner.
  const owed = OWED_UAT_STATES.includes(child.uat?.state);
  const trackedPr = child.pr?.number ?? null;
  const uatOn = owed && isSha(child.uat.at_head) ? uatPr(child) : trackedPr;
  const progress = owed ? agentUatProgress(outcome, child) : null;
  const uat = owed ? `${uatOwer(child) === 'owner' ? 'Owner' : 'Agent'} UAT owed${progress ? `, ${progress}` : ''}${uatOn === null && isSha(child.uat.at_head) ? ` at ${shortSha(child.uat.at_head)}` : ''}` : '';
  const apart = uat && uatOn !== trackedPr;
  const own = uat && !apart ? [uat] : [];
  if (!all.length) return [gates.length || own.length ? ['None yet', ...gates.map(gate => gate.text), ...own].join(' · ') : 'None yet.'];
  const open = all.filter(pr => !['MERGED', 'CLOSED'].includes(pr.state));
  const finished = all.filter(pr => ['MERGED', 'CLOSED'].includes(pr.state));
  const shown = [...open, ...finished.slice(0, PR_GRAPH_FINISHED)];
  const status = pr => [pr.state, ...gates.filter(gate => gate.on === pr.number).map(gate => gate.text), ...(pr.number === trackedPr ? own : []), ...(apart && pr.number === uatOn ? [uat] : [])].join(' · ');
  const hidden = number => !shown.some(pr => pr.number === number);
  const under = [...gates.filter(gate => hidden(gate.on)).map(gate => gate.text), ...(hidden(trackedPr) ? own : []), ...(apart && (uatOn === null || hidden(uatOn)) ? [uatOn ? `${uat} on PR #${uatOn}` : uat] : [])];
  const merged = pr => (pr.state === 'MERGED' && isSha(pr.merge_sha) ? `[${shortSha(pr.merge_sha)}](https://github.com/${child.repository}/commit/${pr.merge_sha})` : '-');
  const earlier = finished.slice(PR_GRAPH_FINISHED);
  return [require('./issue-closure.cjs').PR_GRAPH_HEADER, '|---|---|---|---|',
    ...shown.map(pr => `|${titleCell(titles?.get(pr.number))}|#${pr.number}|${status(pr)}|${merged(pr)}|`),
    // Older finished PRs: their count, with every number in a fold, so a long history never fills the page.
    ...(earlier.length ? ['', `<details><summary>Earlier: ${earlier.length} PR${earlier.length === 1 ? '' : 's'}</summary>`, '', earlier.map(pr => `#${pr.number}`).join(', '), '', '</details>'] : []),
    ...(under.length ? ['', `Task: ${under.join(' · ')}`] : [])];
}

// The status block of a task page: its PR GRAPH. The drawn revision, the task status and the UAT
// state stay in comments, out of sight: the sweep's drift check reads the revision, a closed page
// is frozen once its status reads COMPLETED or RETIRED (frozenPage), and issue-closure.cjs owedUat
// reads the ` · UAT: <state>` segment, so change those together. Section headings generated or
// required by Toolkit are in capitals; a heading people add themselves is in Title Case.
function renderChildBlockBody(child, outcome, titles = null) {
  const status = outcome ? statusText(outcome, child) : '-';
  // A settled one says at which commit: the closing check reads it there (issue-closure.cjs settledUat).
  const at = child.uat?.state && closableUat().includes(uatText(child)) && isSha(child.uat.at_head) ? ` at ${shortSha(child.uat.at_head)}` : '';
  const uat = child.uat?.state ? ` · UAT: ${publicText(uatText(child))}${at}` : '';
  // A task the controller keeps open on purpose says why, under its graph, while the mark covers
  // every finished PR (keptOpen).
  const kept = keptOpen(child) ? ['', `Kept open: ${publicText(child.private.keep_open.reason)}${keptSince(child)}`] : [];
  return [
    `<!-- programme-state child=${child.issue}@${child.revision} -->`,
    `<!-- State revision ${child.revision} (issue-${child.issue}.json) -->`,
    `<!-- Task status: ${status}${uat} -->`,
    '# PR GRAPH',
    '',
    ...prGraphLines(child, titles, outcome),
    ...kept,
  ].join('\n');
}

// A task page frozen at close (programme-freeze.cjs): closed, with the mark on its last line, or with
// the state's entry (private.frozen) when the mark was taken out by hand. A pass never writes it, reads
// it past its row in the lists or reports on it until its issue is open again; then it is thawed.
function frozenTask(issue, doc) {
  return Boolean(issue) && issue.state === 'closed' && !issue.is_pull_request && (Boolean(trustedMark(issue)) || Boolean(doc?.private?.frozen));
}

// The page's frozen mark when it can stand for a freeze: it names this task and the text above it is
// the text it was written over. A copied, edited or foreign mark freezes nothing.
function trustedMark(issue) {
  const mark = freezer().markOf(issue?.body);
  return mark && mark.intact && mark.task === issue.number ? mark : null;
}

// A closed task page is frozen once its status block shows the task finished: it is never drawn
// again, so a pass reads and writes only open tasks and the parent. A reopened task is drawn again.
function frozenPage(issue, block) {
  return issue.state === 'closed' && !issue.is_pull_request && Boolean(block) && !block.tampered
    && /^(?:- Status: |<!-- Task status: )?(?:COMPLETED|RETIRED)\b/m.test(block.body);
}

// The store revisions a page shows, as drawn by renderChildBlockBody, revisionLine and
// renderCurrentBlockBody: `task` { issue, revision } from a task page's STATE block; `parent`
// { issue, revision, children: Map(issue -> revision) } from the programme page's STATE block; and
// `current`, the parent revision its CURRENT block names. Each is null where the page shows none (no
// block, or a block edited by hand).
function shownRevisions(body) {
  const text = String(body || '');
  const usable = name => { const { block } = findStateBlock(text, name); return block && !block.tampered ? block.body : ''; };
  const stateBody = usable(BLOCK_NAME);
  const task = /^<!-- State revision (\d+) \(issue-(\d+)\.json\) -->$/m.exec(stateBody);
  const parent = /^<!-- programme-state parent=(\d+)@(\d+) children=((?:\d+:\d+)?(?:,\d+:\d+)*) -->$/m.exec(stateBody);
  const current = /^_Generated from the programme state \(revision (\d+)\)\./m.exec(usable(CURRENT_BLOCK_NAME));
  return {
    task: task ? { issue: Number(task[2]), revision: Number(task[1]) } : null,
    parent: parent ? { issue: Number(parent[1]), revision: Number(parent[2]), children: new Map(parent[3].split(',').filter(Boolean).map(pair => pair.split(':').map(Number))) } : null,
    current: current ? Number(current[1]) : null,
  };
}

// Where a page shows a newer store revision than a writer's snapshot ({ parent: revision or null,
// children: Map(issue -> revision) }), the first such place as text; else null. Only what the
// snapshot holds is compared: a row the writer never read is not its to judge.
function pageAhead(shown, snapshot) {
  const known = (issue, revision) => snapshot.children.has(issue) && revision > snapshot.children.get(issue);
  if (shown.task && known(shown.task.issue, shown.task.revision)) return `#${shown.task.issue} revision ${shown.task.revision}`;
  if (Number.isInteger(snapshot.parent)) {
    if (shown.parent && shown.parent.revision > snapshot.parent) return `parent revision ${shown.parent.revision}`;
    if (shown.current !== null && shown.current > snapshot.parent) return `parent revision ${shown.current}`;
  }
  for (const [issue, revision] of shown.parent?.children || []) if (known(issue, revision)) return `#${issue} revision ${revision}`;
  return null;
}

// The page writers' one rule (draw on write). Writers: `painter` (a controller command, holding the
// parent's fence), and `refresh`, `sweep` and `audit` (the computer's pass, the cloud's pass and the
// nightly full pass, each holding the sweep lease). `holder` is whether the writer holds what it
// needs; `frozen`, `broken` and `ahead` (pageAhead) describe the page. Returns 'write' (a write that
// would change nothing still sends no edit), 'skip' (nothing written; the next pass draws the page)
// or 'refuse' (nothing written; the pass holds the page with its finding).
const PAGE_WRITERS = Object.freeze(['painter', 'refresh', 'sweep', 'audit']);
function pageWriteDecision({ writer, holder, frozen = false, broken = false, ahead = false }) {
  if (!PAGE_WRITERS.includes(writer)) throw new ProgrammeError('USAGE', `Unknown page writer: ${writer}.`);
  if (!holder) return 'refuse';
  // A frozen page is written once, by the freeze, and never drawn again while its task is closed.
  if (frozen) return 'skip';
  // A broken block is the pass's to report (MANAGED_BLOCK_BROKEN); the painter leaves it to the pass.
  if (broken) return writer === 'painter' ? 'skip' : 'refuse';
  // Never draw over a newer revision: the writer that drew it, or the next pass, draws the rest.
  if (ahead) return 'skip';
  return 'write';
}

// ---------------------------------------------------------------------------------------------
// Managed block in an issue body: the Toolkit versioned, hashed marker format
// (repo/scripts/toolkit-managed-block.cjs, format v2), implemented here so the skill folder stays
// self-contained. Bytes outside the markers are never changed.

function normalizeBlockBody(body) {
  return String(body).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/(?<!\n)\n+$/, '');
}

function blockDigest(body) { return sha256(normalizeBlockBody(body)).slice(0, 12); }

function renderBlock(body, version, name = BLOCK_NAME) {
  return [
    `<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:BEGIN ${name} v2 toolkit=${version} sha256=${blockDigest(body)} -->`,
    normalizeBlockBody(body),
    `<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:END ${name} -->`,
  ].join('\n');
}

const BLOCK_BEGIN = new RegExp(`^<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:BEGIN ([A-Z]+) v2 toolkit=(\\d+\\.\\d+\\.\\d+) sha256=([0-9a-f]{12}) -->$`);
const BLOCK_END = new RegExp(`^<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:END ([A-Z]+) -->$`);
// Only a line that starts as an HTML comment is a marker; rendered free text has `<` escaped.
const BLOCK_ANY = new RegExp(`^\\s*<!--\\s*AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:`);

// A body with every marker line that is only shown, not meant, blanked out: one inside a code
// fence, indented code, a quote, a list item or a literal HTML block. Offsets and line endings are
// unchanged, so a block found in the result sits at the same place in the body. Where a code block,
// HTML block or details section is never closed, the lines from its start on are left as they
// are: a real block down there would look quoted, and treating it as absent would add a second.
const shownMarkerCache = new Map();
function withoutShownMarkers(source) {
  if (!source.includes('AI-AGENT-TOOLKIT:')) return source;
  const known = shownMarkerCache.get(source);
  if (known !== undefined) return known;
  const { lines, unfinishedFrom } = pageLayout().markdownLines(source);
  const shown = line => !line.top && (unfinishedFrom === null || line.start < unfinishedFrom);
  let masked = source;
  if (lines.some(line => shown(line) && BLOCK_ANY.test(line.text))) {
    // A block is shown when its BEGIN line is: its END line goes with it wherever that sits.
    let closing = null;
    masked = lines.map(line => {
      const text = source.slice(line.start, line.end);
      if (!BLOCK_ANY.test(line.text)) return text;
      const marker = /:(BEGIN|END) ([A-Z]+)\b/.exec(line.text);
      const ends = closing && marker?.[1] === 'END' && marker[2] === closing;
      // A real BEGIN line means the example before it never showed its END: nothing is owed.
      if (!shown(line) && !ends) { if (marker?.[1] === 'BEGIN') closing = null; return text; }
      if (ends) closing = null;
      else if (marker?.[1] === 'BEGIN') closing = marker[2];
      return text.replace(/[^\r\n]/g, ' ');
    }).join('');
  }
  if (shownMarkerCache.size >= 32) shownMarkerCache.delete(shownMarkerCache.keys().next().value);
  shownMarkerCache.set(source, masked);
  return masked;
}

// The one block with this name in a body, with offsets; `error` for broken, nested or duplicated
// markers. Blocks with other names are skipped, and so is a block that is only shown as an example
// (see withoutShownMarkers). `literal` searches the text exactly as given.
function findStateBlock(text, name = BLOCK_NAME, { literal = false } = {}) {
  const source = literal ? String(text || '') : withoutShownMarkers(String(text || ''));
  const lines = [];
  for (let offset = 0; offset <= source.length;) {
    const next = source.indexOf('\n', offset);
    const stop = next === -1 ? source.length : next;
    const content = source.slice(offset, stop).replace(/\r$/, '');
    lines.push({ start: offset, end: offset + content.length, content });
    if (next === -1) break;
    offset = next + 1;
  }
  let found = null;
  let open = null;
  for (const [index, line] of lines.entries()) {
    if (!BLOCK_ANY.test(line.content)) continue;
    const begin = BLOCK_BEGIN.exec(line.content);
    const end = BLOCK_END.exec(line.content);
    if ((begin || end) && open && (begin || end[1] !== name)) return { error: `a block marker inside the ${name} block at line ${index + 1}` };
    if ((begin && begin[1] !== name) || (end && end[1] !== name)) continue;
    if (begin) {
      if (found) return { error: `duplicate ${name} block at line ${index + 1}` };
      open = { index, start: line.start, version: begin[2], digest: begin[3] };
      continue;
    }
    if (end && open) {
      const body = lines.slice(open.index + 1, index).map(entry => entry.content).join('\n');
      found = { start: open.start, end: line.end, version: open.version, digest: open.digest, body, tampered: open.digest !== blockDigest(body) };
      open = null;
      continue;
    }
    // The pass report names the shape and its line, which the broken-block next step relies on (#1467 row 50).
    if (end) return { error: `${name} END line with no BEGIN at line ${index + 1}` };
    return { error: `malformed state block marker at line ${index + 1}` };
  }
  if (open) return { error: `${name} block BEGIN without END (BEGIN at line ${open.index + 1})` };
  return { block: found };
}

// The last check before a page is written: every block this pass writes must be found again, once
// and with the content just written, by the same search that reads the page on the next pass. A
// block that would not be found would be written again on every pass, so the page is held and
// nothing is written to it. `blocks` lists [name, block body] pairs; a pair without a body is
// skipped.
function assertBlocksReadBack(body, blocks, page) {
  for (const [name, expected] of blocks) {
    if (expected === null || expected === undefined) continue;
    const { block, error } = findStateBlock(body, name);
    if (error || !block || normalizeBlockBody(block.body) !== normalizeBlockBody(expected)) {
      throw new ProgrammeError('MANAGED_BLOCK_BROKEN', `${page}: the ${name} block cannot be written where the next pass would read it back`
        + `${error ? ` (${error})` : ''}, so nothing was written to this page. Look for a code block, comment, details section or other HTML block that is not closed, or a broken Toolkit marker line, fix it by hand, and the next pass writes the page`);
    }
  }
  return body;
}

// True when Toolkit version `a` (x.y.z) is newer than `b`.
function versionNewer(a, b) {
  const parts = value => String(value || '').split('.').map(part => Number(part) || 0);
  const [left, right] = [parts(a), parts(b)];
  for (let at = 0; at < 3; at += 1) if (left[at] !== right[at]) return left[at] > right[at];
  return false;
}

// The newest Toolkit version among a body's managed blocks, or null when it has none.
function newestBlockVersion(text) {
  let newest = null;
  for (const name of [BLOCK_NAME, CURRENT_BLOCK_NAME, CONTEXT_BLOCK_NAME, NAV_BLOCK_NAME, TRACE_BLOCK_NAME]) {
    const version = findStateBlock(text, name).block?.version;
    if (version && (!newest || versionNewer(version, newest))) newest = version;
  }
  return newest;
}

// The body without a trace block: an old programme-page DECISIONS block is taken out with one of
// the blank lines that separated it, so the text around it keeps its bytes.
function removeTraceBlock(text) {
  const source = String(text || '');
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const { block: found, error } = findStateBlock(source, TRACE_BLOCK_NAME);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  if (!found) return source;
  let before = source.slice(0, found.start), after = source.slice(found.end);
  if (after.startsWith(eol)) after = after.slice(eol.length);
  if (before.endsWith(eol + eol)) before = before.slice(0, -eol.length);
  return before + after;
}

// The body with the ROWS block replaced where it is. A page with no ROWS block yet gets one only when
// it is laid out (the block goes under DONE WHEN, in place of the list it replaces).
function replaceRowsBlock(text, rendered) {
  const source = String(text || '');
  const { block: found, error } = findStateBlock(source, ROWS_BLOCK_NAME);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  if (!found) return source;
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  return source.slice(0, found.start) + rendered.split('\n').join(eol) + source.slice(found.end);
}

// The body with the trace block written: replaced in place, else added at the end of the body.
function upsertTraceBlock(text, rendered) {
  const source = String(text || '');
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const block = rendered.split('\n').join(eol);
  const { block: found, error } = findStateBlock(source, TRACE_BLOCK_NAME);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  if (found) return source.slice(0, found.start) + block + source.slice(found.end);
  return `${source}${source ? source.endsWith(eol) ? eol : `${eol}${eol}` : ''}${block}${eol}`;
}

// The body with the CURRENT summary written: replaced in place, else added right under the heading
// of the named status section (else under the first title, else at the top).
function upsertCurrentBlock(text, rendered, sectionName) {
  const source = String(text || '');
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const block = rendered.split('\n').join(eol);
  const { block: found, error } = findStateBlock(source, CURRENT_BLOCK_NAME);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  const all = headings(source);
  if (found) {
    // The only hand-written migration: one exact adjacent heading, with blank lines only.
    let before = source.slice(0, found.start);
    const adjacent = /^## CURRENT\r?\n(?=(?:[ \t]*\r?\n)*(?![\s\S]))/m.exec(before);
    if (adjacent && all.some(heading => heading.start === adjacent.index)) before = before.slice(0, adjacent.index) + before.slice(adjacent.index + adjacent[0].length);
    return before + block + source.slice(found.end);
  }
  const heading = (sectionName && all.find(entry => entry.text.toLowerCase() === String(sectionName).trim().toLowerCase())) || all.find(entry => entry.level === 1);
  const migrate = heading?.text === 'CURRENT' && heading.level === 2;
  const at = heading ? heading.end : 0;
  const before = migrate && /^## CURRENT\r?\n?$/.test(source.slice(heading.start, at)) ? source.slice(0, heading.start) : source.slice(0, at);
  return `${before}${eol}${block}${eol}${source.slice(at)}`;
}

// Bound rejection history without restoring adoption trust. Keep the registered id if
// rejected, plus the newest other ids, at most 32. A monotonic floor excludes dropped
// candidates. It cannot revoke an independently verified registered id, which was never
// rejected; once rejected that id is pinned in the explicit list until unregistered.
function rejectArchiveIds(entry, ids) {
  const rejected = [...new Set([...(entry.untrusted_ids || []), ...ids])].sort((a, b) => a - b);
  const kept = rejected.slice(-32);
  if (rejected.includes(entry.comment_id) && !kept.includes(entry.comment_id)) kept[0] = entry.comment_id;
  const dropped = rejected.filter(id => !kept.includes(id));
  if (dropped.length) entry.untrusted_before = Math.max(entry.untrusted_before || 0, dropped.at(-1));
  entry.untrusted_ids = kept.sort((a, b) => a - b);
}

function archiveUntrusted(entry, id) {
  return Boolean(entry.untrusted_ids?.includes(id)) || id !== entry.comment_id && id <= (entry.untrusted_before || 0);
}

function detachArchive(entry) {
  rejectArchiveIds(entry, [entry.comment_id]);
  entry.comment_id = null; entry.login = null; entry.state = 'pending';
}

// The parent's Agent context comments: every comment a person wrote whose first line is the topic
// "Agent context" (then `---`). Generated index and archive comments never count. A record ID in
// the text does not rule a comment out: background notes link to the records they explain.
const CONTEXT_TAG = 'AGENT CONTEXT';
function contextCommentIds(comments) {
  // Both modules are already loaded above; the extra names stay out of the pinned top-level requires.
  const { isBot } = require('./decision-trace-audit.cjs');
  const { commentTag, isArchiveComment } = require('./decision-tags.cjs');
  return (comments || []).filter(comment => !isBot(comment) && commentTag(comment.body) === CONTEXT_TAG && !isArchiveComment(comment.body)
    && ![INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER].some(marker => String(comment.body).includes(marker))).map(comment => String(comment.id));
}

// The comment AGENT CONTEXT lists: the only match, else none.
function contextCommentId(comments) {
  const ids = contextCommentIds(comments);
  return ids.length === 1 ? ids[0] : null;
}

// The decision index the programme page links: every top-level index comment a person wrote (one
// no other healthy generated index lists), oldest first, so a directory stands for the parts under
// it. The trust rules are the audit's own: bot and archive comments never count. An index comment
// that links in a loop or too deep is left out, and only it: the healthy ones stay linked, so the
// body still reaches every record they list, and the pass names the faulty one in a
// TRACE_INDEX_INVALID finding (decisionIndexFault).
function decisionIndexIds(comments, repository, number) {
  const { linkableIndexRoots } = require('./decision-trace-audit.cjs');
  const created = new Map((comments || []).map(comment => [String(comment.id), String(comment.created_at || '')]));
  return linkableIndexRoots(comments || [], repository, number).roots.map(comment => String(comment.id))
    .sort((a, b) => (created.get(a) < created.get(b) ? -1 : created.get(a) > created.get(b) ? 1 : Number(a) - Number(b)));
}

// The report-only finding for a programme page whose decision index has a structural fault, or null.
function decisionIndexFault(number, comments, repository) {
  const { linkableIndexRoots } = require('./decision-trace-audit.cjs');
  const { errors, faulty } = linkableIndexRoots(comments || [], repository, number);
  if (!errors.length) return null;
  const left = faulty.length ? ` The Decisions line leaves out index comment${faulty.length > 1 ? 's' : ''} ${faulty.join(', ')} until then; the other index comments stay linked.` : '';
  return { code: 'TRACE_INDEX_INVALID', issue: number, detail: `${indexErrorText(errors)}${left}` };
}

// The AGENT CONTEXT block: one line. With one Agent context comment it links that comment; with
// more than one it holds, names them (the first five) and leaves them in the comments; with none it
// says so. `handover` is the link to the page's handover file, listed next; `notes` are the archived
// note comments, oldest first ([{ title, link }]), after it. It ends with the decisions: links to the
// decision index comments (`index`, or `index 1` to `index n`), then the command that lists the
// page's decision records.
const CONTEXT_NAMED = 5;
function renderContextBlockBody(number = null, comments = [], repository = '', notes = [], handover = null) {
  const ids = contextCommentIds(comments);
  const link = id => `[comment ${id}](${commentLink(issueUrl(repository, number), id)})`;
  const indexes = decisionIndexIds(comments, repository, number);
  const indexLinks = indexes.map((id, at) => `[index${indexes.length > 1 ? ` ${at + 1}` : ''}](${commentLink(issueUrl(repository, number), id)})`);
  const context = ids.length === 1 ? link(ids[0]) : ids.length > 1
    ? `held, ${ids.length} comments have that topic (${ids.slice(0, CONTEXT_NAMED).map(link).join(', ')}${ids.length > CONTEXT_NAMED ? ` and ${ids.length - CONTEXT_NAMED} more` : ''}); keep it on one and the next redraw links it`
    : 'none yet';
  return ['# AGENT CONTEXT', '<!-- programme-context -->',
    [`Agent context: ${context}`, ...(handover ? [`Handover: [handover file](${handover})`] : []), ...(notes.length ? [`Notes: ${notes.map(note => `[${note.title}](${note.link})`).join(', ')}`] : []), `Decisions: ${indexLinks.length ? `${indexLinks.join(', ')} · ` : ''}\`programme.cjs trace ${number}\``].join(' · '),
  ].join('\n');
}

// The calendar date in Singapore time (UTC+8), as the graph shows times.
function sgtDate(iso) { return new Date(Date.parse(iso) + 8 * 3600 * 1000).toISOString().slice(0, 10); }

function upsertContextBlock(source, rendered) {
  const found = findStateBlock(source, CONTEXT_BLOCK_NAME);
  if (found.error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', found.error);
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const block = rendered.replace(/\n/g, eol);
  const state = findStateBlock(source).block;
  if (found.block && state && found.block.start >= state.end && !source.slice(state.end, found.block.start).trim()) return source.slice(0, found.block.start) + block + source.slice(found.block.end);
  if (found.block) source = source.slice(0, found.block.start) + source.slice(found.block.end);
  const at = findStateBlock(source).block?.end || 0;
  return source.slice(0, at) + `${eol}${eol}${block}` + source.slice(at);
}

function upsertParentStateBlock(source, rendered, placement) {
  // Preserve the binding's explicit old-index migration while that section still exists.
  if (placement.replace_section && headings(source).some(entry => entry.text.toLowerCase() === placement.replace_section.toLowerCase())) return upsertStateBlock(source, rendered, placement);
  const found = findStateBlock(source);
  if (found.error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', found.error);
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const block = rendered.replace(/\n/g, eol);
  const current = findStateBlock(source, CURRENT_BLOCK_NAME).block;
  if (found.block && current && found.block.start >= current.end && !source.slice(current.end, found.block.start).trim()) {
    return { body: source.slice(0, found.block.start) + block + source.slice(found.block.end), moved: false };
  }
  const rest = found.block ? source.slice(0, found.block.start) + source.slice(found.block.end) : source;
  const anchor = findStateBlock(rest, CURRENT_BLOCK_NAME).block;
  const at = anchor?.end ?? blockTarget(rest, placement).start;
  return { body: rest.slice(0, at) + `${eol}${eol}${block}` + (rest.slice(at).startsWith(eol) ? '' : eol) + rest.slice(at), moved: Boolean(found.block) };
}

// The body with the links block first: replaced in place, else added at the very top.
function upsertNavBlock(text, rendered) {
  const source = String(text || '');
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const block = rendered.split('\n').join(eol);
  const { block: found, error } = findStateBlock(source, NAV_BLOCK_NAME);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  if (found) return source.slice(0, found.start) + block + source.slice(found.end);
  // Only blank lines are dropped at the join: the first line's own indent (an indented code line)
  // stays, so the text below reads the same as before.
  const after = trimStart(source);
  return `${block}${eol}${after ? `${eol}${after}` : ''}`;
}

// A PR page: the links block at the very top, then what the author wrote, byte for byte. Nothing that changes
// with a gate, a review or a release goes there: GitHub runs every check of a pull request again on each edit
// of its body, so the status is on the task page alone. The status block an older Toolkit drew is taken out;
// remove that (oldPrStatus) once no open pull request holds one.
function upsertPrLinks(text, nav) {
  let body = String(text || '');
  const old = oldPrStatus(body);
  if (old) {
    const eol = /\r\n/.test(body) ? '\r\n' : '\n';
    const before = trimEnd(body.slice(0, old.start));
    const after = trimStart(body.slice(old.end));
    body = before && after ? `${before}${eol}${eol}${after}` : before ? `${before}${eol}` : after;
  }
  return upsertNavBlock(body, nav);
}

// The status block an older Toolkit drew on a PR page, or null: only a block that opens with that page's own
// marker and that nobody edited, so a task page's block an author pasted, and words typed into the block, stay.
function oldPrStatus(body) {
  const { block } = findStateBlock(body);
  return block && !block.tampered && /^<!-- programme-pr-status pr=\d+ -->(?:\n|$)/.test(block.body) ? block : null;
}

// Index comment bodies for a topic's comment links, each under the comment size limit. The links
// sit on one line, separated by " · ", as in the body's trace. A topic's index comment carries the
// topic on its first line, so it stays in that topic's list; `label` is the topic as written (for
// an untopiced list, the task page's own name, which names the comment without tagging it).
function indexCommentBodies(number, links, intent, tag = null, label = null, directory = false) {
  const name = label || tag;
  const head = (part, total) => [...(tag ? [name, '---'] : []), INDEX_COMMENT_MARKER, ...(directory ? [DIRECTORY_COMMENT_MARKER] : []), `<!-- programme-trace intent=${intent} part=${part}/${total} -->`,
    directory ? '## Comment topics' : `## Comment trace for #${number}: ${publicText(name || OTHER_COMMENTS)}`, ''];
  const chunks = [[]];
  // Reserve the complete header, separators, final newline and generous part-number space.
  const overhead = head('9'.repeat(19), '9'.repeat(19)).join('\n').length + 2;
  const separator = directory ? '\n' : ' · ';
  // A topic with many older index pages may itself need several directory pages. Repeat its
  // label on each continuation, cutting only between complete comment links.
  const entries = directory ? links.flatMap(line => {
    if (overhead + line.length < INDEX_COMMENT_LIMIT) return [line];
    const match = /^(- \*\*.*?:\*\* )(.*)$/.exec(line);
    if (!match) throw new ProgrammeError('BODY_TOO_LARGE', 'A comment topic cannot fit in an index page.');
    const parts = [];
    let part = match[1];
    for (const token of match[2].split(' · ')) {
      const join = part === match[1] ? '' : ' · ';
      if (overhead + part.length + join.length + token.length >= INDEX_COMMENT_LIMIT) {
        parts.push(part);
        part = match[1];
      }
      part += `${part === match[1] ? '' : ' · '}${token}`;
    }
    parts.push(part);
    return parts;
  }) : links;
  let size = overhead;
  for (const link of entries) {
    if (overhead + link.length >= INDEX_COMMENT_LIMIT) throw new ProgrammeError('BODY_TOO_LARGE', 'A comment topic cannot fit in an index page.');
    if (size + link.length + separator.length >= INDEX_COMMENT_LIMIT && chunks.at(-1).length) { chunks.push([]); size = overhead; }
    chunks.at(-1).push(link);
    size += link.length + separator.length;
  }
  return chunks.map((chunk, at) => [...head(at + 1, chunks.length), chunk.join(separator), ''].join('\n'));
}

// Intents bind the exact page bytes, ignoring only their own derived intent ID. Old intents keep
// their part metadata support. A partial verified set is NOT_DONE, so the next plan pages only
// the uncovered links; a mismatched or duplicate page is UNKNOWN and holds instead of reposting.
function indexPageDigest(body) { return sha256(body.replace(/programme-trace intent=[a-f0-9]* /, 'programme-trace intent= ')); }
function indexReadback(comments, intent, parts = null) {
  const found = comments.filter(comment => String(comment.body || '').includes(`programme-trace intent=${intent} `));
  if (!parts) {
    if (!found.length) return false;
    const metadata = found.map(comment => /part=(\d+)\/(\d+)/.exec(comment.body));
    if (metadata.some(match => !match)) return null;
    const total = Number(metadata[0][2]);
    if (total < 1 || total > MAX_INDEX_COMMENTS || metadata.some(match => Number(match[2]) !== total || Number(match[1]) < 1 || Number(match[1]) > total)
      || new Set(metadata.map(match => Number(match[1]))).size !== found.length) return null;
    return found.length === total;
  }
  if (!Array.isArray(parts) || !parts.length || parts.some(part => !/^[a-f0-9]{64}$/.test(part))) return null;
  const remaining = [...parts];
  for (const comment of found) {
    const at = remaining.indexOf(indexPageDigest(String(comment.body)));
    if (at === -1) return null;
    remaining.splice(at, 1);
  }
  return remaining.length === 0;
}

function indexEffect(number, part, after) {
  const bodies = indexCommentBodies(number, part.lines, '0'.repeat(16), part.tag, part.label, part.directory);
  const target = { issue: number, tag: part.tag, after, ...(part.directory ? { directory: true } : {}), parts: bodies.map(indexPageDigest) };
  return { kind: 'post_index_comment', target, label: part.label, lines: part.lines };
}

// Top-level headings with original line offsets: the same reading of the page the block search
// uses (see withoutShownMarkers), so a block placed at a heading is always found again. A `#` line
// inside a code block, an HTML comment, a details section or another HTML block is no heading.
function headings(text) {
  const found = [];
  for (const line of pageLayout().markdownLines(text).lines) {
    const heading = line.top && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line.text);
    if (heading) found.push({ level: heading[1].length, text: heading[2].trim(), start: line.start, end: line.end });
  }
  return found;
}

// Where the block belongs. Generated parts lead and hand-written text follows: directly after the
// `after_block` managed block (the parent's CURRENT summary, so the Programme Graph sits right under
// it); else in place of the `replace_section` section; else right after the `after_section`
// section; else directly under the first title, above any hand-written note; else under the links
// block at the top; else at the top.
function blockTarget(text, placement = {}) {
  const anchor = placement.after_block ? findStateBlock(text, placement.after_block).block : null;
  if (anchor) return { start: anchor.end, end: anchor.end, replaces: false };
  // A heading a generated block prints (PATH, PR GRAPH, STATUS, AGENT CONTEXT, DECISIONS) is not a page title.
  const real = withoutShownMarkers(text);
  const spans = [...real.matchAll(new RegExp(`^<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:BEGIN ([A-Z]+) [^\\n]*-->\\r?\\n[\\s\\S]*?^<!-- AI-AGENT-TOOLKIT:${BLOCK_SOURCE}:END \\1 -->`, 'gm'))]
    .map(match => [match.index, match.index + match[0].length]);
  const all = headings(text).filter(entry => !spans.some(([from, to]) => entry.start > from && entry.start < to));
  // A section ends at the next heading of its level or higher, or at the next managed block, so a
  // last section never runs into the DECISIONS block or the text after it.
  const markers = [...real.matchAll(/^<!-- AI-AGENT-TOOLKIT:/gm)].map(match => match.index);
  const sectionEnd = heading => {
    const next = all.find(entry => entry.start > heading.start && entry.level <= heading.level);
    const marker = markers.find(at => at > heading.start);
    return Math.min(next ? next.start : text.length, marker ?? text.length);
  };
  const named = name => name && all.find(entry => entry.text.toLowerCase() === String(name).trim().toLowerCase());
  const replaced = named(placement.replace_section);
  if (replaced) return { start: replaced.start, end: sectionEnd(replaced), replaces: true };
  const after = named(placement.after_section);
  if (after) return { start: sectionEnd(after), end: sectionEnd(after), replaces: false };
  const title = all.find(entry => entry.level === 1);
  if (title) return { start: title.end, end: title.end, replaces: false };
  const nav = findStateBlock(text, NAV_BLOCK_NAME).block;
  return nav ? { start: nav.end, end: nav.end, replaces: false } : { start: 0, end: 0, replaces: false };
}

// The text without the `replace_section` section, when the block goes after `after_block` instead:
// the section it replaces is removed once, wherever the block lands.
function withoutReplacedSection(text, placement = {}) {
  if (!placement.after_block || !placement.replace_section || !findStateBlock(text, placement.after_block).block) return { text, dropped: false };
  const target = blockTarget(text, { replace_section: placement.replace_section });
  if (!target.replaces) return { text, dropped: false };
  const before = trimEnd(text.slice(0, target.start));
  const after = trimStart(text.slice(target.end));
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  return { text: before && after ? `${before}${eol}${eol}${after}` : before || after, dropped: true };
}

// Only blank lines are trimmed at a join: a line's own trailing spaces (a Markdown line break) and
// the indent of the next line (an indented code line) are kept.
const blankOnly = text => (/\S/.test(text) ? text : '');
const trimEnd = text => blankOnly(pageLayout().dropBlankLines(text));
const trimStart = text => blankOnly(text.replace(/^(?:[ \t]*\r?\n)+/, ''));

// The body with the state block written. An existing block in its place is replaced in place, byte
// for byte around it; one anywhere else (higher or lower) moves to its place, as does one whose
// `replace_section` is still in the body. A new block goes to its place. Hand-written text is
// never changed, only moved past. Uses the body's own line ending; `moved` says whether the block
// changed position.
function upsertStateBlock(text, rendered, placement = {}) {
  const source = String(text || '');
  const eol = /\r\n/.test(source) ? '\r\n' : '\n';
  const block = rendered.split('\n').join(eol);
  const { block: found, error } = findStateBlock(source);
  if (error) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', error);
  let rest = source;
  let before = '';
  if (found) {
    before = trimEnd(source.slice(0, found.start));
    const after = trimStart(source.slice(found.end));
    rest = before && after ? `${before}${eol}${eol}${after}` : before || after;
  }
  const cut = withoutReplacedSection(rest, placement);
  const target = blockTarget(cut.text, placement);
  if (found && !cut.dropped && !target.replaces && trimEnd(cut.text.slice(0, target.start)) === before) {
    return { body: source.slice(0, found.start) + block + source.slice(found.end), start: found.start, end: found.start + block.length, moved: false };
  }
  const head = trimEnd(cut.text.slice(0, target.start));
  const rawTail = trimStart(cut.text.slice(target.end));
  // A block moved up from the very end leaves the body's final line ending behind it; keep one.
  const tail = rawTail && /\n$/.test(source) && !/\n$/.test(rawTail) ? `${rawTail}${eol}` : rawTail;
  const lead = head ? `${head}${eol}${eol}` : '';
  const body = `${lead}${block}${tail ? `${eol}${eol}${tail}` : eol}`;
  return { body, start: lead.length, end: lead.length + block.length, moved: Boolean(found) };
}

// ---------------------------------------------------------------------------------------------
// Owners with effects

// The only place that runs `gh api`. Returns status and parsed JSON; never retries.
// A takeover (STALE_WRITER) or the loss of the pass lock (PASS_LOCK_LOST) stops the whole pass at
// once; an intent it leaves IN_FLIGHT is recovered by the next pass.
const STOPS_PASS = new Set(['STALE_WRITER', 'PASS_LOCK_LOST', 'PASS_STOPPED', 'SWEEP_STOP']);
// The pass's one reader of who can write here; what stops the pass stops its read too, and so do the codes in `more`.
const writersThrough = (transport, repository, more = []) => WriterStanding.through(transport, repository, ['GH_AUTH', ...STOPS_PASS, ...more]);
// Requests per pass for the changed-issues list; a longer list carries on next pass from its cursor.
const CHANGED_PAGES = 10;
// A runaway guard on one PR list (100 PRs a page), far above any real repository; the pass's own
// request budget is what normally bounds it.
const LIST_PAGE_GUARD = 1000;
// Pages of 100 read per issue link connection: 1,000 closing references or cross-references.
const LINK_PAGES = 10;
// The most merged or closed PRs one keep-open mark records as covered (the most link paging reads).
const KEEP_OPEN_COVERS = 1000;
const PR_NODE = 'number title body headRefOid state merged mergedAt mergeCommit { oid } repository { nameWithOwner } author { login __typename }';
const LINK_FIELDS = Object.freeze({
  closing: `pageInfo { hasNextPage endCursor } nodes { ${PR_NODE} }`,
  timeline: `pageInfo { hasNextPage endCursor } nodes { ... on CrossReferencedEvent { source { __typename ... on PullRequest { ${PR_NODE} } } } }`,
});
// PR discovery's own budget: a fixed part for the PR lists' detail reads and the parent, plus one
// request for each batch of twenty task links and two for each task read this pass (an older PR to
// reconfirm and a merge to confirm). It grows with the board, so a large board never fails discovery
// on a fixed number; the list pages themselves count only against the pass's request budget.
const DISCOVERY_BASE = 60;
const discoveryBudget = (tasks, scoped = tasks) => DISCOVERY_BASE + Math.ceil(Math.max(0, tasks) / 20) + 2 * Math.max(0, scoped);

class GitHubTransport {
  // `env`, when given, is the whole environment of every gh call (the cloud sweep's own token).
  constructor({ ghPath, run = spawnSync, timeoutMs = 120000, env = null }) {
    if (!ghPath) throw new ProgrammeError('EXECUTABLE_NOT_FOUND', 'GitHubTransport needs the full path to gh.');
    this.ghPath = ghPath;
    this.run = run;
    this.timeoutMs = timeoutMs;
    this.env = env;
  }

  request(method, apiPath, body, { timeoutMs = this.timeoutMs } = {}) {
    const args = ['api', '-i', '-X', method, apiPath, '-H', 'Accept: application/vnd.github+json'];
    if (body !== undefined) args.push('--input', '-');
    const result = this.run(this.ghPath, args, {
      encoding: 'utf8', input: body === undefined ? undefined : JSON.stringify(body),
      maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: Math.max(1, Math.floor(Math.min(this.timeoutMs, timeoutMs))),
      ...(this.env ? { env: this.env } : {}),
    });
    if (result.error) throw new ProgrammeError('GH_FAILED', `gh could not run: ${result.error.message}`, { timed_out: result.error.code === 'ETIMEDOUT' });
    // gh exits 4 when it is not signed in, before any request: a refusal, never "unreachable".
    if (result.status === 4 && !/^HTTP\/[\d.]+ \d{3}/m.test(String(result.stdout || ''))) {
      throw new ProgrammeError('GH_AUTH', 'gh is not signed in on this computer (gh auth login), so GitHub was not read.');
    }
    return GitHubTransport.parse(String(result.stdout || ''), String(result.stderr || ''));
  }

  // `gh api -i` prints one or more status/header blocks, a blank line, then the body.
  static parse(stdout, stderr = '') {
    const statuses = [...stdout.matchAll(/^HTTP\/[\d.]+ (\d{3})[^\n]*$/gm)];
    if (!statuses.length) throw new ProgrammeError('GH_FAILED', `gh returned no HTTP status: ${stderr.trim().slice(0, 300)}`);
    const last = statuses.at(-1);
    const rest = stdout.slice(last.index);
    const split = rest.search(/\r?\n\r?\n/);
    const text = split === -1 ? '' : rest.slice(split).replace(/^\r?\n\r?\n/, '');
    let json = null;
    if (text.trim()) {
      try { json = JSON.parse(text); }
      catch { json = { message: text.trim().slice(0, 300) }; }
    }
    const headers = Object.fromEntries(rest.slice(0, split === -1 ? rest.length : split).split(/\r?\n/).slice(1)
      .map(line => /^([^:]+):\s*(.*)$/.exec(line)).filter(Boolean).map(match => [match[1].toLowerCase(), match[2].trim()]));
    // The rate-limit headers ride along for the sweep's request budget without changing the answer
    // every other caller compares, prints or stores.
    return Object.defineProperty({ status: Number(last[1]), json }, 'headers', { value: headers, enumerable: false });
  }

  graphql(query, variables) {
    const response = this.request('POST', 'graphql', { query, variables });
    return graphqlData(response, () => `: ${response.json?.errors?.[0]?.message || response.json?.message || 'the answer held no data'}`);
  }
}

function okStatus(status) { return status >= 200 && status < 300; }

// A write the store refuses for good, which no retry clears, by GitHub's status and words: an archived store
// (403), a store or branch that is gone or hidden from this account (404), a branch rule that takes changes
// only through pull requests (409 or 422), or another refusal of this account (403 that is not GitHub's rate
// limit, which passes by itself). Null for any other answer, a write that lost a race (409) included.
function storeRefusal(response, docPath) {
  const text = String(response.json?.message || '');
  const refused = (code, why) => new ProgrammeError(code, `Writing ${docPath} was refused (${response.status}): ${why}.`, { status: response.status });
  if (response.status === 403 && /archived/i.test(text)) return refused('STORE_ARCHIVED', 'the store is archived, so it is read-only');
  if (response.status === 403 && !/rate limit/i.test(text)) return refused('STORE_WRITE_REFUSED', 'GitHub refused this account\'s write');
  if (response.status === 404) return refused('STORE_MISSING', 'the store or its branch was not found');
  if ([409, 422].includes(response.status) && /rule violation|protected branch|through a pull request/i.test(text)) return refused('STORE_BRANCH_RULE', 'a branch rule refuses direct writes');
  return null;
}

// Reads and compare-and-swap writes of state documents in a private GitHub repository (store kind
// `github`), through the Contents API.
const PAGE_COPY_SCHEMA = 'toolkit.programme-page-copy.v1';
function assertPageCopy(doc) {
  if (!isObject(doc) || doc.schema !== PAGE_COPY_SCHEMA || !isInt(doc.issue, 1) || typeof doc.body !== 'string' || doc.sha256 !== sha256(doc.body)) {
    throw new ProgrammeError('STATE_INVALID', 'A saved page copy is not readable as written.');
  }
  return doc;
}

// An existing document is replaced only against the exact version that was read. A read that
// came back without a usable blob id cannot prove that version, so nothing is requested.
const DOCUMENT_FILE = /^(parent|issue)-([1-9][0-9]*)\.json$/;
const SWEEP_RECORD_FILE = 'sweep-lease.json';
const SWEEP_RECORD_SCHEMA = 'toolkit.programme-sweep-lease.v1';
// The sweep's recent passes, beside the lease: when each ended, how many tasks it read, how many it
// left and whether it finished. Only the board's stuck note reads it.
const SWEEP_HISTORY_FILE = 'sweep-history.json';
const SWEEP_HISTORY_SCHEMA = 'toolkit.programme-sweep-history.v1';
const SWEEP_STOP_REASONS = ['time limit', 'request cap', 'GitHub rate limit', 'state branch busy', 'GitHub GraphQL unavailable', 'tasks still to check', 'an incomplete read',
  'another pass took over', 'a GitHub request failed', 'an error'];

// The record both sweep routes share in the private store: who holds the sweep now (with its
// progress, so a killed run is reported), the pass count the rotation runs on, when a pass last
// started and last finished, and a stop the state could not hold.
function validateSweepRecord(doc) {
  const errors = [];
  const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const diagnostics = (value, at) => { if (value !== null) validatePassDiagnostics(errors, value, at); };
  check(errors, isObject(doc), 'the sweep record must be an object');
  if (isObject(doc)) {
    checkShape(errors, doc, { all: ['schema', 'repository', 'holder', 'pass', 'changed_since', 'last_complete_at', 'stopped_passes', 'reason', 'unreported', 'streaks'] }, 'sweep record');
    check(errors, doc.schema === SWEEP_RECORD_SCHEMA && REPO.test(doc.repository || ''), 'the sweep record names its schema and repository');
    check(errors, doc.holder === null || isObject(doc.holder) && /^[0-9a-f]{32}$/.test(doc.holder.nonce || '') && ['computer', 'cloud'].includes(doc.holder.host)
      && time(doc.holder.expires_at) && Object.keys(doc.holder).sort().join(',') === 'expires_at,host,nonce,progress', 'the sweep record holder is invalid');
    if (isObject(doc.holder)) diagnostics({ cause: 'interrupted', ...doc.holder.progress }, 'sweep record progress');
    check(errors, isInt(doc.pass) && isInt(doc.stopped_passes), 'the sweep record counts must be whole numbers');
    check(errors, [doc.changed_since, doc.last_complete_at].every(value => value === null || time(value)), 'the sweep record times must be dates or null');
    check(errors, doc.reason === null || SWEEP_STOP_REASONS.includes(doc.reason), 'the sweep record reason must be a known stop reason');
    if (doc.unreported !== null) diagnostics(doc.unreported, 'sweep record stop');
    check(errors, isObject(doc.streaks) && Object.keys(doc.streaks).sort().join(',') === 'busy,graphql' && isInt(doc.streaks.busy) && isInt(doc.streaks.graphql), 'the sweep record streaks are invalid');
  }
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The sweep record is invalid: ${errors[0]}.`);
  return doc;
}

function validateSweepHistory(doc) {
  const errors = [];
  const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  check(errors, isObject(doc), 'the sweep history must be an object');
  if (isObject(doc)) {
    checkShape(errors, doc, { all: ['schema', 'repository', 'started_at', 'passes'] }, 'sweep history');
    check(errors, doc.schema === SWEEP_HISTORY_SCHEMA && REPO.test(doc.repository || '') && time(doc.started_at), 'the sweep history names its schema, repository and start');
    check(errors, Array.isArray(doc.passes) && doc.passes.length <= 200 && doc.passes.every(entry => isObject(entry)
      && Object.keys(entry).sort().join(',') === 'at,complete,left,read' && time(entry.at) && isInt(entry.read)
      && (entry.left === null || isInt(entry.left)) && typeof entry.complete === 'boolean'), 'the sweep history passes are invalid');
  }
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The sweep history is invalid: ${errors[0]}.`);
  return doc;
}

function requireVersionToken(sha, docPath) {
  if (typeof sha === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) return;
  throw new ProgrammeError('STATE_TOKEN_MISSING', `${docPath} was read without its version id, so it was not replaced. Nothing was written; run refresh again.`);
}

class StateStore {
  // `installationWrite` is true only for the cloud sweep, whose store token is a GitHub App
  // installation token the workflow minted with Contents write for this one store. `cloudSession` is
  // true in a Claude Code cloud session, whose GitHub link may not reach the store at all.
  // `readers` is true once the binding's min_toolkit reads the keys added after the readers-first
  // release (newReadersReady); child writes stamp `private.agent_uat.at` only then (stampChild). `facts`: the same for
  // the times stampChild keeps from FINDING_FACTS_READERS_SINCE on.
  constructor({ transport, store, now = () => new Date().toISOString(), toolkitVersion = null, installationWrite = false, cloudSession = false, readers = false, facts = false }) {
    this.transport = transport;
    this.readers = readers === true;
    this.facts = facts === true;
    this.store = store;
    this.installationWrite = installationWrite === true;
    this.cloudSession = cloudSession === true;
    this.now = now;
    this.toolkitVersion = toolkitVersion;
    this.writes = 0;
    // Per document this process wrote: the blob its write replaced and the version it wrote.
    // GitHub can serve the replaced version on a branch read made right after the write.
    this.ownWrites = new Map();
    this.early = this.reads = new StoreReads(this); // its requests, and those a caller may make ahead
    this.alongside = null; // told { kind, number, doc, commit } once GitHub answered a document's write (programme-save-tail.cjs)
  }

  docPath(kind, number) {
    return `${this.store.path}${kind === 'parent' ? 'parent' : 'issue'}-${number}.json`;
  }

  contentsPath(kind, number) {
    return this.encodedContents(this.docPath(kind, number));
  }

  encodedContents(docPath) {
    return `repos/${this.store.repository}/contents/${docPath.split('/').map(encodeURIComponent).join('/')}`;
  }

  // Checkpoint journals: one file per executor session and assignment, written only by that session.
  journalDir(issue) { return `${this.store.path}journal/issue-${issue}`; }

  journalPath(issue, name) { return `${this.journalDir(issue)}/${name}`; }

  // The store must exist, be private and be writable, and the branch must exist. No fallback store.
  // A signed-in account's read shows its push access. An App installation token's read does not
  // reliably show the token's own access (it may omit `permissions` or report every value false), so
  // the cloud sweep skips that one check: its workflow minted the token with Contents write for this
  // one store, and the sweep lease's write, which comes before any state is saved, proves it.
  verify() {
    const repo = this.transport.request(...this.reads.repository());
    const limited = [403, 429].includes(repo.status) && requiredChecks().rateLimited({ status: repo.status, message: repo.json?.message, headers: repo.headers });
    // In a cloud session a refused or hidden store is most often one not attached to the session, not
    // a wrong store, so the advice is to wait for the owner's computer, never to pick another store.
    if (!limited && this.cloudSession && [401, 403, 404].includes(repo.status)) {
      throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The state store ${this.store.repository} is not reachable from this cloud session (${repo.status}), so nothing was read or written. The check waits for the owner's computer: the next refresh there reads the store.`);
    }
    // A failed or incomplete answer says nothing of the store, so it asks for no other one.
    const whole = typeof repo.json?.private === 'boolean' && (this.installationWrite || typeof repo.json.permissions?.push === 'boolean');
    if (repo.status === 200 ? !whole : limited || ![401, 403, 404].includes(repo.status)) {
      throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The state store ${this.store.repository} was not used because reading it failed (${repo.status === 200 ? 'an incomplete answer' : `${limited ? 'GitHub\'s limit on requests, ' : ''}HTTP ${repo.status}`}). That says nothing of the store itself: run the same command again${limited ? ' once the limit lifts' : ''}.`);
    }
    const writable = this.installationWrite || repo.json?.permissions?.push === true;
    const reason = repo.status !== 200 ? `it could not be read (${repo.status})`
      : repo.json.private !== true ? 'it is not private'
        : !writable ? 'this account cannot write to it' : null;
    if (reason) throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The state store ${this.store.repository} was not used because ${reason}. Choose a private repository you can write to in .github/toolkit-programme.json.`);
    const branch = this.transport.request(...this.reads.branch());
    if (branch.status !== 200) throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The state store branch ${this.store.branch} could not be read (${branch.status}).`);
    return true;
  }

  read(kind, number) {
    return this.readPath(this.docPath(kind, number), kind);
  }

  // The state directory at one commit: every file's text and blob id. GraphQL reads it in one
  // request. GraphQL leaves out the text of a blob over about 1 MB (`isTruncated`), so each such
  // document is then read whole by its blob id. When GitHub refuses GraphQL, one REST listing plus
  // one blob read per document is used instead. Both routes stay inside the same request budget and
  // the caller learns which route ran (`mode`). With `texts: false` (the read-back after a commit,
  // which compares blob ids when a text is missing) no blob is read one by one, so no budget check
  // can stop it after the branch has already moved. `extra` names one nested file (the parent's
  // handover file) read in the same request, or by one Contents read on the REST route; it is listed
  // in `files` under that relative name, and is absent when the commit has no such file.
  readTree(ref, { texts = true, extra = null } = {}) {
    const dir = this.store.path.replace(/\/$/, '');
    const response = this.transport.request(...this.reads.tree(ref, extra));
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    const repo = response.json?.data?.repository;
    if (response.status === 200 && !response.json?.errors?.length && repo) {
      this.graphqlRefused = false;
      const files = new Map();
      const large = [];
      for (const entry of repo.snapshot?.entries || []) {
        if (entry.type !== 'blob') continue;
        const truncated = entry.object?.isTruncated || typeof entry.object?.text !== 'string';
        files.set(entry.name, { text: truncated ? null : entry.object.text, sha: entry.oid || null });
        if (texts && truncated && DOCUMENT_FILE.test(String(entry.name)) && isSha(entry.oid)) large.push(entry);
      }
      if (extra && isSha(repo.extra?.oid)) files.set(extra, { text: repo.extra.isTruncated || typeof repo.extra.text !== 'string' ? null : repo.extra.text, sha: repo.extra.oid });
      // Reading every large document must still leave the settlement reserve; otherwise stop before any write.
      if (large.length && typeof this.transport.left === 'function' && this.transport.left() < large.length + (this.transport.reserve || 0)) {
        throw Object.assign(new ProgrammeError('PASS_STOPPED', 'Some state documents are too large for one GraphQL read and cannot be read one by one within this pass.'), { reason: 'State documents too large for GraphQL', noWrite: true, limit: this.budgetLimit() });
      }
      for (const entry of large) files.set(entry.name, { text: this.readBlob(`${dir}/${entry.name}`, entry.oid), sha: entry.oid });
      return { files, mode: 'graphql' };
    }
    this.graphqlRefused = true;
    const listing = this.transport.request('GET', `${this.encodedContents(dir)}?ref=${encodeURIComponent(ref)}`);
    if (listing.status === 404) return { files: new Map(), mode: 'rest' };
    if (listing.status !== 200 || !Array.isArray(listing.json)) throw ghFailure(listing, `Listing ${dir}`);
    const wanted = texts ? listing.json.filter(entry => entry?.type === 'file' && DOCUMENT_FILE.test(String(entry.name))) : [];
    const others = listing.json.filter(entry => entry?.type === 'file' && !wanted.includes(entry));
    // Reading every blob must still leave the settlement reserve; otherwise stop before any write.
    if (wanted.length && typeof this.transport.left === 'function' && this.transport.left() < wanted.length + (extra ? 1 : 0) + (this.transport.reserve || 0)) {
      throw Object.assign(new ProgrammeError('PASS_STOPPED', 'GitHub refused GraphQL and the state documents cannot be read one by one within this pass.'), { reason: 'GitHub GraphQL unavailable', noWrite: true, limit: this.budgetLimit() });
    }
    const files = new Map(others.map(entry => [entry.name, { text: null, sha: isSha(entry.sha) ? entry.sha : null }]));
    for (const entry of wanted) {
      if (!isSha(entry.sha)) { files.set(entry.name, { text: null, sha: null }); continue; }
      files.set(entry.name, { text: this.readBlob(`${dir}/${entry.name}`, entry.sha), sha: entry.sha });
    }
    if (extra) {
      const found = this.transport.request('GET', `${this.encodedContents(`${dir}/${extra}`)}?ref=${encodeURIComponent(ref)}`);
      if (found.status === 200 && isSha(found.json?.sha)) files.set(extra, { text: found.json.encoding === 'base64' ? Buffer.from(found.json.content || '', 'base64').toString('utf8') : null, sha: found.json.sha });
      else if (found.status !== 404) throw ghFailure(found, `Reading ${dir}/${extra}`);
    }
    return { files, mode: 'rest' };
  }

  // Which request limit stopped a read: GitHub's hourly App limit or the pass's own cap, when the
  // transport is a sweep's request budget; null otherwise. The sweep action reads it to tell a stop at
  // the App limit from any other stop.
  budgetLimit() {
    return typeof this.transport.bound === 'function' ? this.transport.bound() : null;
  }

  // One state file's whole text by its blob id (the Git Data API serves blobs up to 100 MB).
  readBlob(filePath, sha) {
    const { status, text } = storedFile(() => this.transport.request('GET', `repos/${this.store.repository}/git/blobs/${sha}`), filePath);
    if (text === null) throw ghFailure({ status }, `Reading ${filePath}`);
    return text;
  }

  // Every parent and child document at the branch head, each with its own blob id: the version its
  // compare-and-swap checks. A document that cannot be used holds only when it is read. `extra` (see
  // readTree) is kept on the snapshot, so a re-read after a race reads the same file again.
  readSnapshot({ extra = null } = {}) {
    const branch = this.transport.request(...this.reads.branch());
    if (branch.status !== 200) throw ghFailure(branch, `Reading the state branch ${this.store.branch}`);
    const head = branch.json?.commit?.sha;
    const tree = branch.json?.commit?.commit?.tree?.sha;
    if (!isSha(head) || !isSha(tree)) throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The state branch ${this.store.branch} head could not be read.`);
    const { files, mode } = this.readTree(head, { extra });
    const documents = new Map();
    for (const [file, entry] of files) {
      const match = DOCUMENT_FILE.exec(file);
      if (!match) continue;
      const kind = match[1] === 'parent' ? 'parent' : 'child';
      const docPath = this.docPath(kind, Number(match[2]));
      let value;
      try {
        if (entry.text === null) throw new ProgrammeError('GH_FAILED', `Reading ${docPath} failed: GitHub's answer left out its text and its blob id.`);
        let doc;
        try { doc = JSON.parse(entry.text); } catch { throw new ProgrammeError('STATE_INVALID', `${docPath} is not valid JSON.`); }
        value = { doc: this.validateRead(kind, doc), sha: entry.sha, text: entry.text };
      } catch (error) {
        if (!error.code) throw error;
        value = { error };
      }
      documents.set(`${kind}:${Number(match[2])}`, value);
    }
    return { head, tree, mode, documents, files, extra };
  }

  // Where the sweep's shared record (its lease) lives.
  sweepRecordPath() { return `${this.store.path}${SWEEP_RECORD_FILE}`; }
  sweepHistoryPath() { return `${this.store.path}${SWEEP_HISTORY_FILE}`; }
  // The documents as they stand now: the earlier snapshot when the branch has not moved since.
  currentSnapshot(earlier) {
    const branch = this.transport.request('GET', `repos/${this.store.repository}/branches/${encodeURIComponent(this.store.branch)}`);
    if (branch.status === 200 && earlier?.head && branch.json?.commit?.sha === earlier.head) return earlier;
    return this.readSnapshot({ extra: earlier?.extra || null });
  }

  // A document of a snapshot, as read() returns it: { doc, sha }, or the error that holds it.
  snapshotDoc(snapshot, kind, number) {
    const entry = snapshot.documents.get(`${kind}:${number}`);
    if (!entry) return { doc: null, sha: null };
    if (entry.error) throw entry.error;
    return { doc: clone(entry.doc), sha: entry.sha };
  }

  // The bytes a document is stored as (a public view on a public state branch).
  storedText(kind, doc) { return canonicalText(doc); }
  beforeBatch() {}
  afterBatch() {}

  // The state phase of a pass in one commit: every changed document, each built on the version it
  // was read at, published by one non-forced ref update from the snapshot head. A ref race re-runs
  // the staged changes on a fresh snapshot once (`rerun`); a second race stops the pass. A reply
  // lost after the ref update is settled by reading the branch head before anything else runs.
  // `batch.files` (the parent's handover file) is built after the documents on every attempt and rides
  // the same commit; a commit with only such a file is made too, never one with nothing in it.
  // `tries` is how often the ref update is tried in all, `again` what to do after a lost reply, and `readBack` what checks the commit
  // in place of the whole folder's.
  commitBatch(batch, { message = 'programme state: pass', tries = 2, again = ' Run refresh again.', readBack = (...args) => this.readBack(...args) } = {}) {
    // The sweep lease's commit window: it closes when this returns or throws, with the lease entry
    // that landed, or unsure when a write request went out and its outcome was not confirmed.
    let committed = null;
    let unsure = false;
    try {
      for (let attempt = 0; attempt < tries; attempt += 1) {
        const documents = batch.prepare(this);
        const files = batch.files ? batch.files(batch) : [];
        if (!documents.length && !files.length) return { written: [], head: batch.snapshot.head };
        // The sweep's progress and renewed expiry ride the commit (or are written beside it), rebuilt
        // on every attempt from the version the lease holds.
        const lease = batch.lease ? batch.lease.entry(batch.snapshot) : null;
        const written = [...documents, ...files.map(entry => ({ ...entry, kind: 'file' })), ...(lease ? [{ ...lease, kind: 'lease' }] : [])];
        this.beforeBatch(written);
        const tree = this.transport.request('POST', `repos/${this.store.repository}/git/trees`, { base_tree: batch.snapshot.tree,
          tree: written.map(entry => ({ path: entry.path, mode: '100644', type: 'blob', content: entry.text })) });
        if (!okStatus(tree.status) || !isSha(tree.json?.sha)) throw ghFailure(tree, 'Writing the state tree');
        const lines = [...documents.map(entry => `${documentName(entry.kind, entry.number)} r${entry.doc.revision}`), ...files.map(entry => entry.name)];
        const commit = this.transport.request('POST', `repos/${this.store.repository}/git/commits`, { message: `${message}: ${lines.join(', ')} [skip ci]${batch.byRefresh() ? REFRESH_MARK : ''}`, tree: tree.json.sha, parents: [batch.snapshot.head] });
        if (!okStatus(commit.status) || !isSha(commit.json?.sha)) throw ghFailure(commit, 'Writing the state commit');
        // Only the ref update can land this commit: until it is confirmed, the outcome is unsure.
        unsure = true;
        const outcome = this.moveBranch(batch.snapshot.head, commit.json.sha, again);
        if (outcome === 'MOVED') {
          readBack(commit.json.sha, written, tree.json);
          unsure = false;
          committed = written.find(entry => entry.kind === 'lease')?.blob || null;
          this.writes += documents.length;
          this.lastCommit = commit.json.sha;
          for (const entry of documents) this.ownWrites.set(entry.path, { replaced: entry.sha, doc: clone(entry.stored), sha: entry.blob });
          this.afterBatch(documents, commit.json.sha);
          batch.committed(documents, commit.json.sha);
          return { written: documents, head: commit.json.sha };
        }
        // RACED: another writer moved the branch, so this attempt changed nothing. Re-read and
        // re-run every staged change once.
        unsure = false;
        if (attempt + 1 < tries) batch.rerun(this.readSnapshot({ extra: batch.snapshot.extra || null }), this);
      }
      throw Object.assign(new ProgrammeError('STATE_BRANCH_BUSY', 'The state branch moved twice while this pass was saving; nothing was written and the queue is unchanged.'), { reason: 'state branch busy' });
    } finally {
      batch.lease?.close({ committed, unsure });
    }
  }

  // MOVED or RACED. A lost reply is decided from the branch head: ours is accepted, the old head is
  // retried once, anything else is compared; if none of that can be read, GH_FAILED and no effect runs.
  moveBranch(from, to, again) {
    const ref = `repos/${this.store.repository}/git/refs/heads/${encodeURIComponent(this.store.branch)}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const moved = this.transport.request('PATCH', ref, { sha: to, force: false });
      if (okStatus(moved.status)) return 'MOVED';
      if ([409, 422].includes(moved.status)) return 'RACED';
      const head = this.transport.request('GET', `repos/${this.store.repository}/branches/${encodeURIComponent(this.store.branch)}`);
      const sha = head.status === 200 ? head.json?.commit?.sha : null;
      if (!isSha(sha)) throw new ProgrammeError('GH_FAILED', `The state branch update got no reply and the branch head could not be read, so nothing else ran.${again}`, { status: moved.status });
      if (sha === to) return 'MOVED';
      if (sha === from) continue;
      const compare = this.transport.request('GET', `repos/${this.store.repository}/compare/${to}...${sha}`);
      if (compare.status !== 200 || !['ahead', 'identical', 'behind', 'diverged'].includes(compare.json?.status)) {
        throw new ProgrammeError('GH_FAILED', `The state branch update got no reply and its outcome could not be read, so nothing else ran.${again}`, { status: moved.status });
      }
      return ['ahead', 'identical'].includes(compare.json.status) ? 'MOVED' : 'RACED';
    }
    throw new ProgrammeError('GH_FAILED', `The state branch update got no reply twice, so nothing else ran.${again}`);
  }

  // The new commit must hold exactly what was written: every text GraphQL returns, and otherwise
  // (GraphQL refused, or a document too large for its text) the blob id, checked against Git's own
  // blob id of the written text, computed here. GitHub's create-tree answer may list only the
  // top-level entries of a nested path, so it is not the source; an id it does list must agree.
  // It runs after the branch moved, so it reads no blob one by one and never stops on the pass budget.
  readBack(commitSha, written, tree) {
    const { files } = this.readTree(commitSha, { texts: false, extra: written.find(entry => entry.kind === 'file')?.name || null });
    for (const entry of written) {
      const name = entry.path.slice(this.store.path.length);
      const found = files.get(name);
      const expected = createdBlobId(tree, entry);
      if (!found || (found.text !== null ? found.text !== entry.text : !isSha(expected) || found.sha !== expected)) {
        throw new ProgrammeError('STATE_READBACK_MISMATCH', `${entry.path} did not read back as written in the state commit.`);
      }
      entry.blob = found.sha;
    }
  }

  // Reads the branch, or a fixed commit when `ref` is given. A branch read that still shows the
  // version this process's own write replaced returns the written version instead.
  readPath(docPath, kind, ref = null) {
    const file = storedFile(() => this.transport.request(...this.reads.path(docPath, ref)), docPath);
    const own = ref ? null : this.ownWrites.get(docPath);
    if (own && file.sha === own.replaced) return { doc: clone(own.doc), sha: own.sha };
    if (file.status === 404) return { doc: null, sha: null };
    // The text of a file over 1 MB is read whole by its blob id.
    if (file.text === null && !isSha(file.sha)) throw new ProgrammeError('STATE_INVALID', `${docPath} is too large to read through the Contents API.`);
    const text = file.text ?? this.readBlob(docPath, file.sha);
    let doc;
    try { doc = JSON.parse(text); }
    catch { throw new ProgrammeError('STATE_INVALID', `${docPath} is not valid JSON.`); }
    return { doc: this.validateRead(kind, doc), sha: file.sha };
  }

  // State documents and journals, or a public state branch's sidecars and checkpoint.
  validateRead(kind, doc) {
    if (kind === 'sweep_record') return validateSweepRecord(doc);
    if (kind === 'sweep_history') return validateSweepHistory(doc);
    if (kind === 'sidecar') return assertSidecar(doc);
    if (kind === 'checkpoint') return assertCheckpoint(doc);
    if (kind === 'page_copy') return assertPageCopy(doc);
    return assertValid(kind, doc);
  }

  // One page-copy format for every caller: the whole page as it stood, as its exact text, at
  // page-copies/issue-<n>/<sha256>.md in the private store, saved before any write that moves
  // hand-written text off the page (marked notes leaving it, or a task page re-laid). The file is
  // named by its content, so a retry finds the same file. It is read back before use, and a store
  // that is not private, or text shaped like a secret, saves nothing.
  pageCopyPath(issue, digest) { return `${this.store.path}page-copies/issue-${issue}/${digest}.md`; }

  savePageCopy(issue, text) {
    if (secretShaped(text)) throw new ProgrammeError('PAGE_COPY_REFUSED', 'The page holds text shaped like a secret, so no copy was saved and nothing was moved.');
    const repo = this.transport.request('GET', `repos/${this.store.repository}`);
    if (repo.status !== 200) throw ghFailure(repo, 'Reading the private store');
    if (typeof repo.json?.private !== 'boolean') throw notWhole('the private store', 'the store');
    if (!repo.json.private) throw new ProgrammeError('STORE_NOT_PRIVATE', `The store ${this.store.repository} is not private, so no page copy was saved and nothing was moved.`);
    const digest = sha256(text);
    const docPath = this.pageCopyPath(issue, digest);
    const existing = this.readCopyText(docPath);
    if (existing !== null) {
      if (existing !== text) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${docPath} exists with other content.`);
      return { digest, path: docPath, outcome: 'EXISTS' };
    }
    const response = this.transport.request('PUT', this.encodedContents(docPath), {
      message: `programme page copy: issue-${issue} ${digest.slice(0, 12)}`, content: Buffer.from(text, 'utf8').toString('base64'), branch: this.store.branch,
    });
    if (!okStatus(response.status)) throw storeRefusal(response, docPath) || ghFailure(response, `Writing ${docPath}`);
    this.writes += 1;
    const commit = response.json?.commit?.sha;
    if (!commit || this.readCopyText(docPath, commit) !== text) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${docPath} did not read back as written.`);
    return { digest, path: docPath, outcome: 'WRITTEN' };
  }

  // The text of one saved copy, or null when there is none. A copy an older Toolkit saved as JSON
  // (page-copies/issue-<n>-<first 16 hex>.json) still reads, but only when its text has that digest.
  readPageCopy(issue, digest) {
    const text = this.readCopyText(this.pageCopyPath(issue, digest));
    if (text !== null) return sha256(text) === digest ? text : null;
    const legacy = this.readPath(`${this.store.path}page-copies/issue-${issue}-${digest.slice(0, 16)}.json`, 'page_copy');
    return legacy.doc && legacy.doc.issue === issue && legacy.doc.sha256 === digest ? legacy.doc.body : null;
  }

  readCopyText(docPath, ref = this.store.branch) {
    const { status, sha, text } = storedFile(() => this.transport.request('GET', `${this.encodedContents(docPath)}?ref=${encodeURIComponent(ref)}`), docPath);
    return status === 404 ? null : text ?? this.readBlob(docPath, sha);
  }

  // PUT with compare-and-swap, then read back. A stale sha (409) or a create over an existing file
  // (422) is STATE_CONFLICT. `put` is the caller's record of how far this one write got, whatever is
  // thrown: `sent` (a request may have gone out), `refused` (GitHub answered that it wrote nothing),
  // `commit` (the commit GitHub answered with) and `verified` (read back as written).
  putVerified(docPath, kind, text, sha, message, put = {}, answered = null) {
    put.sent = true;
    let response;
    try {
      response = this.transport.request('PUT', this.encodedContents(docPath), {
        message, content: Buffer.from(text, 'utf8').toString('base64'), branch: this.store.branch, ...(sha ? { sha } : {}),
      });
    } catch (error) {
      // gh not signed in: nothing went out. Any other failure to answer may have written.
      if (error.code === 'GH_AUTH') put.refused = true;
      throw error;
    }
    // A request that timed out on GitHub's side (408) is no answer about the write.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) put.refused = true;
    if (okStatus(response.status)) put.commit = response.json?.commit?.sha || null;
    const refused = storeRefusal(response, docPath);
    if (refused) throw refused;
    if (response.status === 409 || (response.status === 422 && !sha)) {
      this.ownWrites.delete(docPath);
      throw new ProgrammeError('STATE_CONFLICT', `${docPath} moved since it was read.`, { status: response.status });
    }
    if (!okStatus(response.status)) throw ghFailure(response, `Writing ${docPath}`);
    this.writes += 1;
    // Read back at the commit the write created: a branch read can still serve the old version.
    const commit = response.json?.commit?.sha;
    const blob = response.json?.content?.sha;
    if (!commit || !blob) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${docPath} was written but GitHub returned no commit to read it back from.`);
    answered?.(commit);
    const readback = this.readPath(docPath, kind, commit);
    if (!readback.doc || canonicalText(readback.doc) !== text || readback.sha !== blob) {
      throw new ProgrammeError('STATE_READBACK_MISMATCH', `${docPath} did not read back as written.`);
    }
    this.ownWrites.set(docPath, { replaced: sha || null, doc: clone(readback.doc), sha: blob });
    this.lastCommit = commit;
    put.verified = true;
    return { outcome: 'WRITTEN', doc: readback.doc, sha: blob };
  }

  // A document as it stands at one commit: exact, never the older version a branch read can serve.
  readAt(kind, number, commit) {
    return this.readPath(this.docPath(kind, number), kind, commit);
  }

  listJournals(issue) {
    const dir = this.journalDir(issue);
    const response = this.transport.request(...this.reads.path(dir));
    if (response.status === 404) return [];
    if (response.status !== 200 || !Array.isArray(response.json)) throw ghFailure(response, `Listing ${dir}`);
    return response.json.filter(entry => entry?.type === 'file').map(entry => {
      const match = JOURNAL_FILE.exec(String(entry.name));
      return match ? { name: entry.name, assignment: match[1], session_hash: match[2], sha: entry.sha } : null;
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  }

  readJournal(issue, name) {
    return this.readPath(this.journalPath(issue, name), 'journal');
  }

  // The journal files of up to JOURNAL_FOLDERS_PER_READ issues in one GraphQL request, as listJournals
  // lists them (names and blob ids, no text): Map(issue -> files), an absent folder as none; null when
  // GitHub refused the request or answered it malformed, so the caller lists them over REST.
  journalListings(issues) {
    const unique = [...new Set(issues)];
    if (!unique.length) return new Map();
    if (unique.length > JOURNAL_FOLDERS_PER_READ || !unique.every(issue => isInt(issue, 1))) throw new ProgrammeError('USAGE', `At most ${JOURNAL_FOLDERS_PER_READ} positive issue numbers.`);
    const [owner, name] = this.store.repository.split('/');
    const variables = { owner, name };
    unique.forEach((issue, index) => { variables[`e${index}`] = `${this.store.branch}:${this.journalDir(issue)}`; });
    const response = this.transport.request('POST', 'graphql', {
      query: `query journalListings($owner:String!,$name:String!,${unique.map((issue, index) => `$e${index}:String!`).join(',')}){repository(owner:$owner,name:$name){${unique.map((issue, index) => `j${index}:object(expression:$e${index}){... on Tree{entries{name oid type}}}`).join(' ')}}}`,
      variables,
    });
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    const repo = response.json?.data?.repository;
    if (response.status !== 200 || response.json?.errors?.length || !repo) return null;
    const out = new Map();
    for (const [index, issue] of unique.entries()) {
      const folder = repo[`j${index}`];
      if (folder !== null && !Array.isArray(folder?.entries)) return null;
      out.set(issue, (folder?.entries || []).filter(entry => entry?.type === 'blob').map(entry => {
        const match = JOURNAL_FILE.exec(String(entry.name));
        return match ? { name: entry.name, assignment: match[1], session_hash: match[2], sha: entry.oid } : null;
      }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)));
    }
    return out;
  }

  // The newest checkpoint journal write of each wanted gate assignment (`wanted`: [{ issue, assignment
  // }]), for the board's status rule: Map(`<issue>:<assignment>` -> ISO time, or null when it has no
  // journal). One GraphQL request reads up to JOURNAL_FOLDERS_PER_READ journal folders with their
  // files' text; a refused request, or a file too large for it, is read over REST (listJournals,
  // readJournal). A journal that does not validate proves nothing, so it is left out. `saved`, a map, is given each
  // newest journal's checkpoint under the same key; `read`, a map, keeps each folder read with its files' text: it is not asked for again.
  journalTimes(wanted, saved = new Map(), read = new Map()) {
    const times = new Map();
    const assignments = new Map();
    for (const { issue, assignment } of wanted) {
      times.set(`${issue}:${assignment}`, null);
      assignments.set(issue, new Set([...(assignments.get(issue) || []), assignment]));
    }
    const issues = [...assignments.keys()];
    for (let at = 0; at < issues.length; at += JOURNAL_FOLDERS_PER_READ) {
      const batch = issues.slice(at, at + JOURNAL_FOLDERS_PER_READ);
      const unread = batch.filter(issue => !read.has(issue));
      if (unread.length) this.journalFolders(unread)?.forEach((files, issue) => read.set(issue, files));
      for (const issue of batch) {
        const files = read.has(issue) ? read.get(issue) : this.listJournals(issue).map(file => ({ name: file.name, text: null }));
        for (const file of files) {
          const match = JOURNAL_FILE.exec(String(file.name));
          if (!match || !assignments.get(issue).has(match[1])) continue;
          let doc = null;
          if (typeof file.text === 'string') {
            try { doc = JSON.parse(file.text); } catch { doc = null; }
            if (doc && validateJournal(doc).length) doc = null;
          } else {
            try { doc = this.readJournal(issue, file.name).doc; } catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; doc = null; }
          }
          const written = Date.parse(String(doc?.volatile?.written_at ?? ''));
          const key = `${issue}:${match[1]}`;
          if (Number.isFinite(written) && !(Date.parse(times.get(key) ?? '') >= written)) { times.set(key, new Date(written).toISOString()); saved.set(key, doc.checkpoint ?? null); }
        }
      }
    }
    return times;
  }

  // The store's handover files (programme-handover.cjs) in one GraphQL request: Map(file name -> { text,
  // sha }, text null when too large for the request), or null when GitHub refused it and the folder
  // could not be listed. A REST fallback lists the folder (text null), so a caller reads the few it needs.
  handoverFolder() {
    const [owner, name] = this.store.repository.split('/');
    const response = this.transport.request('POST', 'graphql', {
      query: 'query handoverFolder($owner:String!,$name:String!,$e:String!){repository(owner:$owner,name:$name){folder:object(expression:$e){... on Tree{entries{name oid type object{... on Blob{text isTruncated}}}}}}}',
      variables: { owner, name, e: `${this.store.branch}:${this.store.path}handover` },
    });
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    const repo = response.json?.data?.repository;
    if (response.status === 200 && !response.json?.errors?.length && repo) {
      return new Map((repo.folder?.entries || []).filter(entry => entry.type === 'blob')
        .map(entry => [entry.name, { text: entry.object?.isTruncated || typeof entry.object?.text !== 'string' ? null : entry.object.text, sha: entry.oid || null }]));
    }
    const listing = this.transport.request('GET', `${this.encodedContents(`${this.store.path}handover`)}?ref=${encodeURIComponent(this.store.branch)}`);
    if (listing.status === 404) return new Map();
    if (listing.status !== 200 || !Array.isArray(listing.json)) return null;
    return new Map(listing.json.filter(entry => entry?.type === 'file').map(entry => [entry.name, { text: null, sha: entry.sha || null }]));
  }

  // The journal folders of `issues` in one GraphQL request: Map(issue -> [{ name, text }], text null
  // when the file is too large for the request), an absent folder as no files; null when GitHub
  // refused the request, so the caller reads over REST.
  journalFolders(issues) {
    const response = this.transport.request(...this.reads.journalFolders(issues));
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    const repo = response.json?.data?.repository;
    if (response.status !== 200 || response.json?.errors?.length || !repo) return null;
    return new Map(issues.map((issue, index) => [issue, (repo[`j${index}`]?.entries || []).filter(entry => entry.type === 'blob')
      .map(entry => ({ name: entry.name, text: entry.object?.isTruncated || typeof entry.object?.text !== 'string' ? null : entry.object.text }))]));
  }

  // Writes a journal only when something besides its timestamp changed.
  writeJournal(issue, name, next, { sha, previous }) {
    const strip = doc => { const copy = clone(doc); delete copy.volatile; return JSON.stringify(canonical(copy)); };
    if (previous && strip(previous) === strip(next)) return { outcome: 'NOOP', doc: previous, sha };
    const doc = { ...clone(next), volatile: { written_at: this.now() } };
    assertValid('journal', doc);
    return this.putVerified(this.journalPath(issue, name), 'journal', canonicalText(doc), sha, `programme journal: issue-${issue} ${name} seq ${doc.seq}`);
  }

  // Where this store's commits are read from: every place a programme write leaves one.
  historyPlaces() {
    return [{ repository: this.store.repository, branch: this.store.branch, path: this.store.path.replace(/\/$/, '') }];
  }

  // Writes `next` only when its state differs from `previous`. Bumps the revision only when the
  // content changes. Rejected compare-and-swap surfaces as STATE_CONFLICT; every write is read back.
  // `writer` only marks the commit: a refresh's commit says so (REFRESH_MARK). `put` is filled in as
  // putVerified says.
  write(kind, number, next, { sha, previous, writer = null, put = {} }) {
    if (previous && sameState(previous, next)) return { outcome: 'NOOP', doc: previous, sha };
    if (previous) requireVersionToken(sha, this.docPath(kind, number));
    const doc = clone(next);
    if (kind === 'child' && doc.schema === SCHEMA.child) { doc.schema = SCHEMA.childV2; if (doc.prs === undefined) doc.prs = []; }
    if (kind === 'child') stampChild(previous, doc, this.now(), { readers: this.readers, facts: this.facts });
    else if (kind === 'parent') dropRetiredFindings(doc);
    doc.revision = previous ? previous.revision + (contentDigest(previous) === contentDigest(doc) ? 0 : 1) : Math.max(1, doc.revision || 0);
    doc.volatile = { written_at: this.now(), ...(this.toolkitVersion ? { toolkit: this.toolkitVersion } : {}) };
    assertValid(kind, doc);
    return this.putVerified(this.docPath(kind, number), kind, canonicalText(doc), sha,
      `programme state: ${kind === 'parent' ? 'parent' : 'issue'}-${number} revision ${doc.revision}${refreshMark(writer)}`, put,
      this.alongside && (commit => this.alongside({ kind, number, doc, commit })));
  }

  // Read, authorise, change and write with compare-and-swap. On a conflict the change is re-applied
  // to the new version only when the other writer touched different top-level fields and the fence
  // did not move; otherwise STATE_CONFLICT or STALE_WRITER. Each change sees the exact write input
  // and whether it came from create defaults. onConflict may classify a refusal using the conflict
  // read, but returning from it never permits a refused CAS to write.
  mutate(kind, number, { writer, parentDoc = null, change, create = null, authorise = true, onConflict = null }) {
    let { doc: base, sha } = this.read(kind, number);
    if (!base && create) base = null;
    else if (!base) throw new ProgrammeError('STATE_MISSING', `${this.docPath(kind, number)} does not exist yet.`);
    const origin = base;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (authorise) authoriseWrite(kind, base, kind === 'parent' ? null : parentDoc, writer);
      const start = base || create();
      const next = change(clone(start), { created: base === null });
      if (!next) return { outcome: 'NOOP', doc: base, sha };
      try {
        return this.write(kind, number, next, { sha, previous: base, writer });
      } catch (error) {
        if (error.code !== 'STATE_CONFLICT') throw error;
        const fresh = this.read(kind, number);
        if (!fresh.doc) {
          if (onConflict) onConflict(null, { created: false });
          throw error;
        }
        if (origin && (fresh.doc.fence.epoch !== origin.fence.epoch || fresh.doc.fence.holder_session !== origin.fence.holder_session)) {
          throw new ProgrammeError('STALE_WRITER', `${this.docPath(kind, number)} is now held by the ${holderDescription(fresh.doc, kind, parentDoc)}; this write was refused.`);
        }
        const touched = Object.keys({ ...start, ...next }).filter(key => key !== 'revision' && key !== 'volatile'
          && JSON.stringify(canonical(start[key])) !== JSON.stringify(canonical(next[key])));
        const theirs = Object.keys({ ...(origin || {}), ...fresh.doc }).filter(key => key !== 'revision' && key !== 'volatile'
          && JSON.stringify(canonical(origin?.[key])) !== JSON.stringify(canonical(fresh.doc[key])));
        const overlap = touched.filter(key => theirs.includes(key));
        if (!origin || overlap.length) {
          if (onConflict) onConflict(clone(fresh.doc), { created: false });
          throw new ProgrammeError('STATE_CONFLICT', `${this.docPath(kind, number)} was changed by another writer in ${overlap.join(', ') || 'the same fields'}; held for the controller.`);
        }
        base = fresh.doc;
        sha = fresh.sha;
      }
    }
    if (onConflict) onConflict(clone(base), { created: false });
    throw new ProgrammeError('STATE_CONFLICT', `${this.docPath(kind, number)} kept moving; held for the controller.`);
  }
}

// The documents of one pass at one snapshot. read() returns staged versions; mutate() stages a change
// with the same authorisation and callbacks StateStore.mutate uses, and nothing reaches GitHub until
// StateStore.commitBatch publishes every staged document in one commit. On a ref race the staged
// changes are run again on the fresh documents, with the same conflict rule as the per-document
// compare-and-swap: a document whose own fields another writer changed is dropped and held alone.
class StateBatch {
  constructor(store, snapshot, parentNumber) {
    this.store = store;
    this.snapshot = snapshot;
    this.parentNumber = parentNumber;
    this.entries = new Map();
    this.dropped = new Map();
    this.written = [];
    this.head = null;
    // The sweep lease's commit window, when a sweep holds one: { entry(snapshot), close(outcome) }.
    this.lease = null;
    // Files drawn from the documents as staged, built on each attempt: batch => [{ name, path, text }].
    this.files = null;
  }

  read(kind, number) {
    const key = `${kind}:${number}`;
    if (this.dropped.has(key)) throw this.dropped.get(key);
    const entry = this.entries.get(key);
    if (entry) return { doc: entry.doc ? clone(entry.doc) : null, sha: entry.sha };
    return this.store.snapshotDoc(this.snapshot, kind, number);
  }

  parent() { return this.read('parent', this.parentNumber).doc; }

  // Whether a refresh made every change staged here.
  byRefresh() { return [...this.entries.values()].every(entry => entry.ops.every(op => op.writer?.by_hash === true)); }

  run(entry, current, op) {
    if (op.authorise) authoriseWrite(entry.kind, current, entry.kind === 'parent' ? null : this.parent(), op.writer);
    const start = current || op.create();
    const next = op.change(clone(start), { created: current === null });
    return next ? clone(next) : null;
  }

  mutate(kind, number, { writer, change, create = null, authorise = true, onConflict = null }) {
    const key = `${kind}:${number}`;
    if (this.dropped.has(key)) throw this.dropped.get(key);
    let entry = this.entries.get(key);
    if (!entry) {
      const { doc, sha } = this.store.snapshotDoc(this.snapshot, kind, number);
      if (!doc && !create) throw new ProgrammeError('STATE_MISSING', `${this.store.docPath(kind, number)} does not exist yet.`);
      // Before staging: a document read without its version id is never replaced.
      if (doc) requireVersionToken(sha, this.store.docPath(kind, number));
      entry = { kind, number, base: doc, sha, doc, ops: [] };
    }
    const op = { writer, change, create, authorise, onConflict };
    const next = this.run(entry, entry.doc, op);
    if (!next) return { outcome: 'NOOP', doc: entry.doc ? clone(entry.doc) : null, sha: entry.sha };
    entry.doc = next;
    entry.ops.push(op);
    this.entries.set(key, entry);
    return { outcome: 'STAGED', doc: clone(next), sha: entry.sha };
  }

  drop(entry, error) {
    this.dropped.set(`${entry.kind}:${entry.number}`, error);
    this.entries.delete(`${entry.kind}:${entry.number}`);
  }

  // The documents to write, each built on the version it was staged from.
  prepare(store) {
    const written = [];
    for (const entry of this.entries.values()) {
      if (!entry.doc || (entry.base && sameState(entry.base, entry.doc))) continue;
      const doc = clone(entry.doc);
      if (entry.kind === 'child' && doc.schema === SCHEMA.child) { doc.schema = SCHEMA.childV2; if (doc.prs === undefined) doc.prs = []; }
      if (entry.kind === 'child') stampChild(entry.base, doc, store.now(), { readers: store.readers, facts: store.facts });
      else if (entry.kind === 'parent') dropRetiredFindings(doc);
      doc.revision = entry.base ? entry.base.revision + (contentDigest(entry.base) === contentDigest(doc) ? 0 : 1) : Math.max(1, doc.revision || 0);
      doc.volatile = { written_at: store.now(), ...(store.toolkitVersion ? { toolkit: store.toolkitVersion } : {}) };
      assertValid(entry.kind, doc);
      const text = store.storedText(entry.kind, doc);
      written.push({ kind: entry.kind, number: entry.number, path: store.docPath(entry.kind, entry.number), sha: entry.sha, previous: entry.base, doc, text, stored: JSON.parse(text) });
    }
    return written;
  }

  // A ref race: run every staged change again on the fresh snapshot. The parent goes first, so each
  // child is authorised against the parent as it now stands.
  rerun(fresh, store) {
    const before = [...this.entries.values()].sort((a, b) => (a.kind === 'parent' ? 0 : 1) - (b.kind === 'parent' ? 0 : 1));
    this.snapshot = fresh;
    this.entries = new Map();
    for (const entry of before) {
      let base, sha;
      try { ({ doc: base, sha } = store.snapshotDoc(fresh, entry.kind, entry.number)); } catch (error) { if (!error.code) throw error; this.drop(entry, error); continue; }
      if (entry.base && base && (base.fence.epoch !== entry.base.fence.epoch || base.fence.holder_session !== entry.base.fence.holder_session)) {
        throw new ProgrammeError('STALE_WRITER', `${store.docPath(entry.kind, entry.number)} is now held by another session; this pass was stopped before it wrote anything.`);
      }
      const changed = (a, b) => Object.keys({ ...(a || {}), ...(b || {}) }).filter(key => !['revision', 'volatile'].includes(key)
        && JSON.stringify(canonical(a?.[key])) !== JSON.stringify(canonical(b?.[key])));
      const ours = changed(entry.base || entry.ops[0]?.create?.(), entry.doc);
      const theirs = entry.base || base ? changed(entry.base, base) : [];
      const overlap = ours.filter(key => theirs.includes(key));
      // Created documents and the parent's catalogue additions only stand while their owner commits.
      if ((!entry.base && base) || (entry.base && !base) || overlap.length || (!entry.base && this.dropped.has(`parent:${this.parentNumber}`))) {
        let error = new ProgrammeError('STATE_CONFLICT', `${store.docPath(entry.kind, entry.number)} was changed by another writer in ${overlap.join(', ') || 'the same document'}; held for the controller.`);
        try { for (const op of entry.ops) op.onConflict?.(base ? clone(base) : null, { created: false }); } catch (thrown) { if (!thrown.code) throw thrown; error = thrown; }
        this.drop(entry, error);
        continue;
      }
      try {
        let doc = base;
        for (const op of entry.ops) doc = this.run({ ...entry, base }, doc, op) || doc;
        this.entries.set(`${entry.kind}:${entry.number}`, { ...entry, base, sha, doc });
        if (base) requireVersionToken(sha, store.docPath(entry.kind, entry.number));
      } catch (error) {
        if (!error.code || STOPS_PASS.has(error.code)) throw error;
        this.drop(entry, error);
      }
    }
  }

  committed(written, head) {
    this.written = written;
    this.head = head;
  }

  // Every document as committed: the snapshot with this batch's documents laid over it.
  documents(kind) {
    const docs = new Map();
    for (const [key, entry] of this.snapshot.documents) if (key.startsWith(`${kind}:`) && entry.doc) docs.set(Number(key.slice(kind.length + 1)), clone(entry.doc));
    for (const entry of this.written) if (entry.kind === kind) docs.set(entry.number, clone(entry.doc));
    return docs;
  }
}

// State store backends by binding `store.kind`. Another backend joins here with the same read,
// write and mutate contract (compare-and-swap, readback, no write for unchanged state).
const STORE_BACKENDS = Object.freeze({ github: StateStore });

// ---------------------------------------------------------------------------------------------
// The public state branch (binding `state`)
//
// With `state` in the merged binding, parent and child documents live on the bound repository itself,
// on STATE_BRANCH under STATE_PATH, as public views: no `private` part, no gate route, and sessions
// only as hashes. Everything else stays in the private store: the journals (unchanged), one private
// sidecar per written revision (the whole document, joined to the public bytes by revision and
// digest) and the checkpoint (the branch head and each file's digest), which tells a deleted branch
// from one never created and drives its restore. A local copy of the checkpoint is kept too, so a
// missing store checkpoint holds instead of reading as "never created". Nothing here runs from a hook:
// detection and restore run inside the store's read path, from a command or `refresh`.

const STATE_SCHEMA = Object.freeze({ sidecar: 'toolkit.programme-state-sidecar.v1', checkpoint: 'toolkit.programme-state-checkpoint.v1' });
const SHA256 = /^[0-9a-f]{64}$/;
const DOC_NAME = /^(?:parent|issue)-[1-9][0-9]*$/;
// Sidecars of this many revisions back per document are kept.
const SIDECAR_KEEP = 20;
// A session ID shape (the hosts' UUIDs); never public, whatever field carries it.
const SESSION_ID_SHAPE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
// Something that reads as a host name: three dotted labels ending in letters.
const HOST_LIKE = /\b[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.[A-Za-z]{2,}\b/;
const PUBLIC_SHAPES = Object.freeze({
  parent: { all: SHAPES.parent.all.filter(key => key !== 'private'), optional: SHAPES.parent.optional },
  child: { all: SHAPES.child.all.filter(key => key !== 'private'), optional: SHAPES.child.optional },
  fence: { all: ['epoch', 'holder_prefix', 'holder_session_hash'] },
  gate: { all: ['role', 'state', 'session_hash', 'assignment', 'returns'], optional: ['assignment'] },
  volatile: { all: ['written_at', 'toolkit'], optional: ['written_at', 'toolkit'] },
});

const documentName = (kind, number) => `${kind === 'parent' ? 'parent' : 'issue'}-${number}`;
const kindOfName = name => (name.startsWith('parent-') ? 'parent' : 'child');
const commitLine = text => `${text} [skip ci]`;

function stateInvalid(what, errors) {
  return new ProgrammeError('STATE_INVALID', `${what} is not public-safe: ${errors[0]}`, { errors });
}

// Free text a person or the controller writes. It may not carry a path, address, host, mention or
// session ID; the render limits and the secret screen still apply.
function freeTextFields(kind, doc) {
  if (kind === 'parent') {
    return [['release_plan.record', doc.release_plan?.record],
      ...(Array.isArray(doc.outcomes) ? doc.outcomes : []).flatMap((outcome, index) => [...SAVED_NAMES, 'description', 'lane'].map(field => [`outcomes[${index}].${field}`, outcome?.[field]])),
      ...(Array.isArray(doc.page_archive) ? doc.page_archive : []).map((entry, index) => [`page_archive[${index}].title`, entry.title])];
  }
  return [['release', doc.release], ['next_action', doc.next_action],
    ...(Array.isArray(doc.blockers) ? doc.blockers : []).map((value, index) => [`blockers[${index}]`, value]),
    ...(Array.isArray(doc.review?.verdicts) ? doc.review.verdicts : []).map((verdict, index) => [`review.verdicts[${index}].reviewer`, verdict?.reviewer])];
}

function everyString(value, at, visit) {
  if (typeof value === 'string') visit(value, at);
  else if (Array.isArray(value)) value.forEach((entry, index) => everyString(entry, `${at}[${index}]`, visit));
  else if (isObject(value)) for (const [key, entry] of Object.entries(value)) { visit(key, `${at} key`); everyString(entry, `${at}.${key}`, visit); }
}

// The public view of a document as the branch holds it: closed keys, hashes for sessions, and only
// public-safe text. Returns the error list; every read and write of the branch runs it.
function publicErrors(kind, doc) {
  const errors = [];
  if (!isObject(doc)) return ['the document must be an object'];
  checkShape(errors, doc, PUBLIC_SHAPES[kind], 'document');
  checkShape(errors, doc.fence, PUBLIC_SHAPES.fence, 'fence');
  check(errors, isObject(doc.fence) && optional(doc.fence.holder_session_hash, value => SESSION_HASH.test(String(value))), 'fence.holder_session_hash must be a session hash or null');
  if (kind === 'child') {
    checkShape(errors, doc.gate, PUBLIC_SHAPES.gate, 'gate');
    check(errors, isObject(doc.gate) && optional(doc.gate.session_hash, value => SESSION_HASH.test(String(value))), 'gate.session_hash must be a session hash or null');
  }
  if (doc.volatile !== undefined) {
    checkShape(errors, doc.volatile, PUBLIC_SHAPES.volatile, 'volatile');
    check(errors, isObject(doc.volatile) && Object.values(doc.volatile).every(isText), 'volatile must hold text');
  }
  // Everything else is checked as the full document it stands for.
  if (!errors.length) {
    const full = { ...clone(doc), private: {}, fence: { epoch: doc.fence.epoch, holder_prefix: doc.fence.holder_prefix, holder_session: doc.fence.holder_session_hash } };
    if (kind === 'child') {
      const { session_hash: hash, ...gate } = full.gate;
      full.gate = { ...gate, session_id: hash, route: null };
    }
    errors.push(...(kind === 'parent' ? validateParent(full) : validateChild(full)));
  }
  everyString(doc, 'document', (value, at) => {
    if (value.includes('://')) errors.push(`${at} holds an address`);
    if (SESSION_ID_SHAPE.test(value)) errors.push(`${at} holds a session ID`);
  });
  for (const [at, value] of freeTextFields(kind, doc)) {
    if (typeof value !== 'string') continue;
    if (value.includes('\\')) errors.push(`${at} holds a path`);
    if (value.includes('@')) errors.push(`${at} holds an @ (an address or a mention)`);
    if (HOST_LIKE.test(value)) errors.push(`${at} holds something that reads as a host name`);
  }
  return errors;
}

function validatePublic(kind, doc) {
  const errors = publicErrors(kind, doc);
  if (errors.length) throw stateInvalid(`The public ${kind} document`, errors);
  return doc;
}

// The session IDs a document names: its holder, its gate's session, retired parent holders, and the
// host sessions recorded for its gate assignments (a child's gate_sessions, the parent's close_due).
function sessionsOf(doc) {
  const priv = doc?.private;
  return [doc?.fence?.holder_session, doc?.gate?.session_id, ...(Array.isArray(priv?.jobs) ? priv.jobs.map(job => job?.gate?.session_id) : []), ...(Array.isArray(priv?.retired_holders) ? priv.retired_holders : []),
    ...(Array.isArray(priv?.gate_sessions) ? priv.gate_sessions.map(entry => entry?.session) : []),
    ...(isObject(priv?.close_due) ? Object.values(priv.close_due).map(entry => entry?.session) : [])];
}

// The public view of a full document. Raw session IDs become hashes; a raw session ID of this
// document, or one of `sessions` (those of the documents read with it), anywhere else refuses it.
function publicView(kind, doc, sessions = []) {
  const view = clone(doc);
  delete view.private;
  const { epoch, holder_prefix: prefix, holder_session: session } = doc.fence;
  view.fence = { epoch, holder_prefix: prefix, holder_session_hash: session ? sessionHashOf(session) : null };
  const raw = [...sessionsOf(doc), ...sessions];
  if (kind === 'child') {
    const { route, session_id: id, ...gate } = view.gate;
    view.gate = { ...gate, session_hash: id ? (SESSION_HASH.test(id) ? id : sessionHashOf(id)) : null };
  }
  const text = JSON.stringify(view);
  const leaked = raw.filter(value => isText(value) && value.length >= 8 && !SESSION_HASH.test(value)).some(value => text.includes(value));
  if (leaked) throw stateInvalid(`The public ${kind} document`, ['a raw session ID is in the public part']);
  return validatePublic(kind, view);
}

function assertSidecar(doc) {
  const errors = [];
  check(errors, isObject(doc), 'sidecar must be an object');
  if (isObject(doc)) {
    checkShape(errors, doc, { all: ['schema', 'repository', 'document', 'revision', 'public_sha256', 'doc'] }, 'sidecar');
    check(errors, doc.schema === STATE_SCHEMA.sidecar, `schema must be ${STATE_SCHEMA.sidecar}`);
    check(errors, REPO.test(String(doc.repository || '')), 'repository must be owner/name');
    check(errors, DOC_NAME.test(String(doc.document || '')), 'document must be parent-<n> or issue-<n>');
    check(errors, isInt(doc.revision), 'revision must be a whole number');
    check(errors, SHA256.test(String(doc.public_sha256 || '')), 'public_sha256 must be a sha256');
    if (!errors.length) {
      assertValid(kindOfName(doc.document), doc.doc);
      check(errors, doc.doc.revision === doc.revision, 'the document revision must be the sidecar revision');
    }
  }
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `A state sidecar is invalid: ${errors[0]}`, { errors });
  return doc;
}

function assertCheckpoint(doc) {
  const errors = [];
  check(errors, isObject(doc), 'checkpoint must be an object');
  if (isObject(doc)) {
    checkShape(errors, doc, { all: ['schema', 'repository', 'branch', 'head_sha', 'files', 'written_at', 'migrated'], optional: ['migrated'] }, 'checkpoint');
    check(errors, doc.schema === STATE_SCHEMA.checkpoint, `schema must be ${STATE_SCHEMA.checkpoint}`);
    check(errors, REPO.test(String(doc.repository || '')), 'repository must be owner/name');
    check(errors, doc.branch === STATE_BRANCH, `branch must be ${STATE_BRANCH}`);
    check(errors, isSha(doc.head_sha), 'head_sha must be a full commit SHA');
    check(errors, isText(doc.written_at), 'written_at must be a date and time');
    check(errors, isObject(doc.files) && Object.entries(doc.files).every(([name, entry]) => DOC_NAME.test(name) && isObject(entry)
      && Object.keys(entry).length === 2 && isInt(entry.revision) && SHA256.test(String(entry.sha256))), 'files must map documents to their revision and sha256');
    check(errors, doc.migrated === undefined || (isObject(doc.migrated) && Object.keys(doc.migrated).length === 2 && isSha(doc.migrated.head)
      && isObject(doc.migrated.files) && Object.entries(doc.migrated.files).every(([name, blob]) => DOC_NAME.test(name) && isSha(blob))), 'migrated must hold the move commit and each private document blob');
  }
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The state checkpoint is invalid: ${errors[0]}`, { errors });
  return doc;
}

// Parent and child documents on the public state branch, with their private parts in the private
// store. It keeps StateStore's per-file compare-and-swap PUT, read-back and conflict handling (mutate)
// unchanged; reads join each public file to its sidecar, and writes put the sidecar first, then the
// public file, then the checkpoint.
class BranchStateStore extends StateStore {
  // The public files at the branch head, each joined to its private sidecar as read() joins it.
  // A branch never created has no documents.
  readSnapshot() {
    const branch = this.ensureBranch();
    if (!branch.exists) return { head: null, tree: null, mode: 'graphql', documents: new Map(), files: new Map() };
    const snapshot = super.readSnapshot();
    for (const [key, entry] of snapshot.documents) {
      if (entry.error) continue;
      const kind = key.startsWith('parent:') ? 'parent' : 'child';
      const number = Number(key.slice(kind.length + 1));
      const recorded = this.checkpoint?.doc?.files?.[documentName(kind, number)];
      if (recorded && entry.doc.revision < recorded.revision) {
        this.hold('STATE_ROLLED_BACK', `${STATE_PATH}${documentName(kind, number)}.json on ${STATE_BRANCH} is at revision ${entry.doc.revision}, below the checkpoint's revision ${recorded.revision} (a force-push back, a deleted file or a hand edit). Nothing was written. Controller: report to the owner.`);
      }
      snapshot.documents.set(key, { doc: this.join(kind, number, entry.doc), sha: entry.sha, text: entry.text });
    }
    return snapshot;
  }

  storedText(kind, doc) { return canonicalText(publicView(kind, doc, [...this.sessions])); }

  // The public documents' own commits, and everything kept in the private store beside them.
  historyPlaces() { return [...super.historyPlaces(), ...this.private.historyPlaces()]; }

  // The sweep record lives in the private store beside the sidecars.
  sweepRecordPath() { return this.private.sweepRecordPath(); }
  sweepHistoryPath() { return this.private.sweepHistoryPath(); }

  // The sidecars before the branch commit, as write() puts the sidecar before the public file.
  beforeBatch(written) {
    if (!this.ensureBranch().exists) {
      throw new ProgrammeError('STATE_BRANCH_MISSING', `The state branch ${STATE_BRANCH} was never created, so nothing was written. Only programme.cjs migrate-state --apply creates it.`);
    }
    this.requirePrivateStore();
    for (const entry of written) {
      entry.publicDigest = sha256(entry.text);
      entry.sidecarSha = this.putSidecar(documentName(entry.kind, entry.number), entry.doc, entry.publicDigest);
    }
  }

  // The checkpoint after the branch commit. A stop before it is recomputed from the branch next run.
  afterBatch(written, head) {
    this.branch = { exists: true, head };
    const files = Object.fromEntries(written.map(entry => [documentName(entry.kind, entry.number), { revision: entry.doc.revision, sha256: entry.publicDigest }]));
    try { this.recordCheckpoint(files, head); }
    catch (error) {
      if (!error.code || STOPS_PASS.has(error.code)) throw error;
      this.checkpoint = null;
      this.branch = null;
      this.note('STATE_CHECKPOINT_STALE', `The state was written but its checkpoint was not (${error.code}); the next run sets it from the branch.`);
      return;
    }
    for (const entry of written) {
      const name = documentName(entry.kind, entry.number);
      const replaced = this.joined.get(name);
      this.joined.set(name, { file: this.sidecarPath(name, entry.doc.revision, entry.publicDigest), sha: entry.sidecarSha, revision: entry.doc.revision });
      this.pruneSidecars(name, entry.doc.revision, replaced);
    }
  }

  constructor({ transport, binding, now = () => new Date().toISOString(), toolkitVersion = null, localCheckpoint = null }) {
    const block = binding?.state;
    if (!isObject(block) || block.kind !== 'branch' || block.branch !== STATE_BRANCH || block.path !== STATE_PATH) {
      throw new ProgrammeError('BINDING_INVALID', `The public state branch is always ${STATE_BRANCH}, folder ${STATE_PATH}, on the bound repository.`);
    }
    if (!isObject(binding.store) || !Object.hasOwn(STORE_BACKENDS, binding.store.kind)) {
      throw new ProgrammeError('BINDING_INVALID', 'The public state branch needs the private store beside it.');
    }
    super({ transport, store: { kind: 'branch', repository: binding.repository, branch: STATE_BRANCH, path: STATE_PATH }, now, toolkitVersion, readers: newReadersReady(binding), facts: factsReady(binding) });
    this.binding = binding;
    this.private = new STORE_BACKENDS[binding.store.kind]({ transport, store: binding.store, now, toolkitVersion });
    this.early = new PrivateReads(this.private);
    this.localCheckpoint = localCheckpoint;
    this.branch = null;
    this.checkpoint = null;
    this.held = null;
    this.events = [];
    this.joined = new Map();
    this.sessions = new Set();
  }

  // Page copies hold whole pages and hand-written text, so they go to the private store, never the
  // public branch, and only while that store is still private.
  savePageCopy(issue, text) { this.requirePrivateStore(); return this.private.savePageCopy(issue, text); }
  readPageCopy(issue, digest) { return this.private.readPageCopy(issue, digest); }

  // The public file holds only what validatePublic allows.
  validateRead(kind, doc) { return validatePublic(kind, doc); }

  // The private store must be private, readable and writable. The bound repository is checked by
  // bindRepository; the branch itself by the read path.
  verify() { return this.private.verify(); }


  // Journals stay in the private store, unchanged.
  journalDir(issue) { return this.private.journalDir(issue); }
  journalPath(issue, name) { return this.private.journalPath(issue, name); }
  listJournals(issue) { return this.private.listJournals(issue); }
  journalListings(issues) { return this.private.journalListings(issues); }
  readJournal(issue, name) { return this.private.readJournal(issue, name); }
  journalTimes(...asked) { return this.private.journalTimes(...asked); }
  writeJournal(issue, name, next, options) { return this.private.writeJournal(issue, name, next, options); }

  sidecarDir(name) { return `${this.binding.store.path}private/${name}`; }
  sidecarPath(name, revision, digest) { return `${this.sidecarDir(name)}/r${revision}-${digest.slice(0, 16)}.json`; }
  checkpointPath() { return `${this.binding.store.path}checkpoint.json`; }

  note(code, text) {
    this.events.push({ code, text });
  }

  // What this store did to the branch, for command output: restored, rebuilt, recomputed, held.
  stateBranch() {
    return { repository: this.binding.repository, branch: STATE_BRANCH, path: STATE_PATH, events: this.events.map(event => ({ ...event })) };
  }

  branchHead() {
    const response = this.transport.request('GET', `repos/${this.binding.repository}/branches/${encodeURIComponent(STATE_BRANCH)}`);
    if (response.status === 404) return null;
    if (response.status !== 200 || !isSha(response.json?.commit?.sha)) throw ghFailure(response, `Reading the state branch ${STATE_BRANCH}`);
    return response.json.commit.sha;
  }

  readCheckpoint() {
    return this.private.readPath(this.checkpointPath(), 'checkpoint');
  }

  hold(code, text) {
    this.held = new ProgrammeError(code, text);
    this.note(code, text);
    throw this.held;
  }

  // Once per store: is the branch there, deleted (restore it) or never created? A branch missing with
  // a checkpoint anywhere was deleted, never new; it is restored only by a digest-verified path.
  ensureBranch() {
    if (this.held) throw this.held;
    if (this.branch) return this.branch;
    const head = this.branchHead();
    const stored = this.readCheckpoint();
    this.checkpoint = stored.doc ? { doc: stored.doc, sha: stored.sha } : { doc: null, sha: stored.sha };
    if (head) {
      // A branch read can lag a write made elsewhere: read the head once more before recomputing.
      const settled = stored.doc && stored.doc.head_sha !== head ? this.branchHead() : head;
      this.branch = { exists: true, head: settled };
      if (!stored.doc || stored.doc.head_sha !== settled) this.recomputeCheckpoint(settled);
      this.checkMigration();
      return this.branch;
    }
    if (!stored.doc) {
      const local = this.localCheckpoint?.read() || null;
      if (local) {
        this.hold('STATE_RESTORE_HELD', `The state branch ${STATE_BRANCH} is missing, and only this computer's copy of its checkpoint is left (the private store has none). It is not restored from a local copy and never started empty. Controller: check the private store's checkpoint.json, then run again.`);
      }
      this.branch = { exists: false };
      return this.branch;
    }
    this.branch = this.restore(stored.doc);
    return this.branch;
  }

  // The private store's own parent and child documents must be exactly as migrate-state moved them.
  // One that changed or appeared since was written through a binding without `state` (before the
  // binding pull request merged, or on a computer whose merged binding was not read again yet), and
  // the branch does not hold it: hold, never read past it.
  checkMigration() {
    const moved = this.checkpoint?.doc?.migrated;
    if (!moved) return;
    const dir = this.binding.store.path.replace(/\/$/, '');
    const listing = this.transport.request('GET', `${this.private.encodedContents(dir)}?ref=${encodeURIComponent(this.binding.store.branch)}`);
    if (listing.status !== 200 && listing.status !== 404) throw ghFailure(listing, `Listing ${dir} in the private store`);
    const now = Object.fromEntries((listing.status === 200 && Array.isArray(listing.json) ? listing.json : [])
      .filter(entry => entry?.type === 'file' && DOC_NAME.test(String(entry.name).replace(/\.json$/, '')) && /\.json$/.test(String(entry.name)))
      .map(entry => [String(entry.name).replace(/\.json$/, ''), entry.sha]));
    const changed = [...new Set([...Object.keys(now), ...Object.keys(moved.files)])].filter(name => now[name] !== moved.files[name]).sort();
    if (changed.length) {
      this.hold('STATE_MIGRATION_STALE', `${changed.join(', ')} changed in the private store after migrate-state --apply (a write made before the binding pull request merged), so the state branch is behind it. Nothing was read or written. Controller: stop the programme sweep, then run migrate-state --dry-run and --apply again; it moves the newer documents onto the branch while nothing has been written there since the move.`);
    }
  }

  // { head, files } of the move when nothing has been written to the branch since migrate-state moved
  // the documents (so a second move may replace them), else null.
  headSinceMove() {
    const stored = this.readCheckpoint().doc;
    const head = this.branchHead();
    return stored?.migrated && head && stored.migrated.head === head && stored.head_sha === head ? { head, files: stored.migrated.files } : null;
  }

  // A file's public text at a commit, or null.
  textAt(file, ref) {
    const { status, text } = storedFile(() => this.transport.request('GET', `${this.encodedContents(file)}?ref=${encodeURIComponent(ref)}`), `${file} at ${ref}`);
    if (status !== 404 && text === null) throw ghFailure({ status }, `Reading ${file} at ${ref}`);
    return text;
  }

  // Restore, in order: the ref at the checkpoint head if GitHub still serves it with every file's
  // digest matching; else a commit rebuilt from the sidecars' public bytes if every digest matches;
  // else hold. Intents must be settled first. Nothing is ever started empty.
  restore(checkpoint) {
    const names = Object.keys(checkpoint.files).sort();
    const settle = docs => {
      const open = docs.flatMap(([name, doc]) => doc.pending_effects.map(effect => `${name} ${effect.kind} ${effect.intent_id} (${effect.state})`));
      if (open.length) this.hold('STATE_RESTORE_HELD', `The state branch ${STATE_BRANCH} is missing and the checkpoint matches, but ${open.length} earlier intent(s) are not settled: ${open.join('; ')}. Nothing was restored. Controller: settle them from the private store's sidecars by readback first.`);
    };
    const commit = this.transport.request('GET', `repos/${this.binding.repository}/git/commits/${checkpoint.head_sha}`);
    if (commit.status === 200) {
      const texts = names.map(name => [name, this.textAt(`${STATE_PATH}${name}.json`, checkpoint.head_sha)]);
      if (texts.every(([name, text]) => text !== null && sha256(text) === checkpoint.files[name].sha256)) {
        settle(texts.map(([name, text]) => [name, JSON.parse(text)]));
        const created = this.transport.request('POST', `repos/${this.binding.repository}/git/refs`, { ref: `refs/heads/${STATE_BRANCH}`, sha: checkpoint.head_sha });
        if (!okStatus(created.status)) throw ghFailure(created, `Recreating the state branch ${STATE_BRANCH}`);
        this.note('STATE_RESTORED', `The state branch was missing; it was restored at the checkpoint commit ${shortSha(checkpoint.head_sha)} (${names.length} document(s), digests matched).`);
        return { exists: true, head: checkpoint.head_sha };
      }
    }
    const rebuilt = [];
    for (const name of names) {
      const entry = checkpoint.files[name];
      const { doc: sidecar } = this.private.readPath(this.sidecarPath(name, entry.revision, entry.sha256), 'sidecar');
      const text = sidecar && sidecar.document === name ? canonicalText(publicView(kindOfName(name), sidecar.doc)) : null;
      if (!text || sha256(text) !== entry.sha256) {
        this.hold('STATE_RESTORE_HELD', `The state branch ${STATE_BRANCH} is missing. Its checkpoint commit is gone or no longer matches, and ${name} r${entry.revision} has no matching sidecar, so it cannot be rebuilt. Nothing was restored and it is never started empty. Controller: report to the owner.`);
      }
      rebuilt.push([name, text, sidecar.doc]);
    }
    settle(rebuilt.map(([name, , doc]) => [name, doc]));
    const head = this.createCommit(rebuilt.map(([name, text]) => [`${STATE_PATH}${name}.json`, text]), commitLine(`programme-state: rebuilt ${rebuilt.length} document(s) from sidecars`), []);
    this.recordCheckpoint(Object.fromEntries(rebuilt.map(([name]) => [name, checkpoint.files[name]])), head, { replace: true });
    this.note('STATE_REBUILT', `The state branch was missing and its checkpoint commit could not be used; it was rebuilt from the private sidecars at the checkpoint revisions (${rebuilt.length} document(s), digests matched), as commit ${shortSha(head)}.`);
    return { exists: true, head };
  }

  // One commit holding exactly `files` ([[path, text]]); every file read back. Without parents the
  // branch is created (never over one that exists); with the branch head as its parent the branch is
  // moved forward to it, never forced.
  createCommit(files, message, parents) {
    const repo = this.binding.repository;
    const tree = this.transport.request('POST', `repos/${repo}/git/trees`, { tree: files.map(([file, text]) => ({ path: file, mode: '100644', type: 'blob', content: text })) });
    if (!okStatus(tree.status) || !isText(tree.json?.sha)) throw ghFailure(tree, 'Writing the state tree');
    const commit = this.transport.request('POST', `repos/${repo}/git/commits`, { message, tree: tree.json.sha, parents });
    if (!okStatus(commit.status) || !isSha(commit.json?.sha)) throw ghFailure(commit, 'Writing the state commit');
    for (const [file, text] of files) {
      if (this.textAt(file, commit.json.sha) !== text) throw new ProgrammeError('STATE_READBACK_MISMATCH', `${file} did not read back as written in the new state commit.`);
    }
    if (parents.length) {
      const moved = this.transport.request('PATCH', `repos/${repo}/git/refs/heads/${encodeURIComponent(STATE_BRANCH)}`, { sha: commit.json.sha, force: false });
      if (moved.status === 422) throw new ProgrammeError('STATE_CONFLICT', `The state branch ${STATE_BRANCH} moved while the documents were being moved again; nothing was replaced. Run migrate-state again.`);
      if (!okStatus(moved.status)) throw ghFailure(moved, `Moving the state branch ${STATE_BRANCH} forward`);
      return commit.json.sha;
    }
    const ref = this.transport.request('POST', `repos/${repo}/git/refs`, { ref: `refs/heads/${STATE_BRANCH}`, sha: commit.json.sha });
    if (ref.status === 422) throw new ProgrammeError('STATE_BRANCH_EXISTS', `The state branch ${STATE_BRANCH} already exists; nothing was replaced.`);
    if (!okStatus(ref.status)) throw ghFailure(ref, `Creating the state branch ${STATE_BRANCH}`);
    return commit.json.sha;
  }

  // The checkpoint after a write, with compare-and-swap: the newer revision of each document wins.
  // `replace` writes exactly `files` (a rebuild or a recompute). The move record (`migrated`) is
  // kept unless `migrated` gives a new one.
  recordCheckpoint(files, head, { replace = false, migrated = undefined } = {}) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = attempt === 0 && this.checkpoint ? this.checkpoint : this.readCheckpoint();
      const merged = replace ? { ...files } : { ...(current.doc?.files || {}) };
      if (!replace) {
        for (const [name, entry] of Object.entries(files)) {
          if (!merged[name] || merged[name].revision <= entry.revision) merged[name] = entry;
        }
      }
      const move = migrated !== undefined ? migrated : current.doc?.migrated;
      const doc = { schema: STATE_SCHEMA.checkpoint, repository: this.binding.repository, branch: STATE_BRANCH, head_sha: head, files: merged, written_at: this.now(), ...(move ? { migrated: move } : {}) };
      try {
        const written = this.private.putVerified(this.checkpointPath(), 'checkpoint', canonicalText(doc), current.sha, 'programme state: checkpoint');
        this.checkpoint = { doc: written.doc, sha: written.sha };
        this.localCheckpoint?.write(written.doc);
        return;
      } catch (error) {
        if (error.code !== 'STATE_CONFLICT') throw error;
        this.checkpoint = null;
      }
    }
    throw new ProgrammeError('STATE_CONFLICT', 'The state checkpoint kept moving; it is recomputed from the branch on the next run.');
  }

  // The checkpoint lags the branch (a write that stopped before its checkpoint, or two writers at
  // once): it is set again from the branch head, counting only files whose sidecar joins.
  recomputeCheckpoint(head) {
    const listing = this.transport.request('GET', `${this.encodedContents(STATE_PATH.replace(/\/$/, ''))}?ref=${encodeURIComponent(head)}`);
    if (listing.status !== 200 || !Array.isArray(listing.json)) throw ghFailure(listing, `Listing ${STATE_PATH} on ${STATE_BRANCH}`);
    const files = {};
    for (const entry of listing.json.filter(item => item?.type === 'file' && /\.json$/.test(String(item.name)))) {
      const name = String(entry.name).replace(/\.json$/, '');
      if (!DOC_NAME.test(name)) continue;
      const text = this.textAt(`${STATE_PATH}${entry.name}`, head);
      let doc;
      try { doc = validatePublic(kindOfName(name), JSON.parse(text)); } catch (error) {
        this.hold('STATE_INVALID', `${STATE_PATH}${entry.name} on ${STATE_BRANCH} is not a valid public document (${error.code === 'STATE_INVALID' ? error.message : 'not JSON'}). Nothing was written. Controller: report to the owner.`);
      }
      const digest = sha256(canonicalText(doc));
      const { doc: sidecar } = this.private.readPath(this.sidecarPath(name, doc.revision, digest), 'sidecar');
      if (!sidecar || sidecar.public_sha256 !== digest) {
        this.hold('STATE_SIDECAR_MISSING', `${STATE_PATH}${entry.name} on ${STATE_BRANCH} has no private sidecar for revision ${doc.revision} with its digest (a hand edit, or a sidecar that was removed). Nothing was written. Controller: report to the owner.`);
      }
      files[name] = { revision: doc.revision, sha256: digest };
    }
    const previous = this.checkpoint.doc?.files || {};
    const lower = Object.entries(previous).filter(([name, entry]) => !files[name] || files[name].revision < entry.revision).map(([name]) => name);
    if (lower.length) {
      this.hold('STATE_ROLLED_BACK', `The state branch ${STATE_BRANCH} no longer holds ${lower.join(', ')} at the checkpoint's revision (a force-push back, a deleted file or a hand edit). Nothing was written. Controller: report to the owner; the private store's checkpoint and sidecars hold the last good state.`);
    }
    this.recordCheckpoint(files, head, { replace: true });
    this.note('STATE_CHECKPOINT_RECOMPUTED', `The checkpoint lagged the branch; it was set again from ${shortSha(head)} (${Object.keys(files).length} document(s)).`);
  }

  // A public file joined to the sidecar of the same revision and public digest, as the full document.
  join(kind, number, publicDoc) {
    const name = documentName(kind, number);
    const text = canonicalText(publicDoc);
    const digest = sha256(text);
    const file = this.sidecarPath(name, publicDoc.revision, digest);
    const { doc: sidecar, sha } = this.private.readPath(file, 'sidecar');
    if (!sidecar || sidecar.public_sha256 !== digest || sidecar.document !== name || canonicalText(publicView(kind, sidecar.doc)) !== text) {
      this.hold('STATE_SIDECAR_MISSING', `${STATE_PATH}${name}.json on ${STATE_BRANCH} has no private sidecar for revision ${publicDoc.revision} with its digest (a hand edit, or a sidecar that was removed). Nothing was written. Controller: report to the owner.`);
    }
    this.joined.set(name, { file, sha, revision: publicDoc.revision });
    for (const session of sessionsOf(sidecar.doc)) if (isText(session)) this.sessions.add(session);
    return sidecar.doc;
  }

  read(kind, number) {
    const branch = this.ensureBranch();
    if (!branch.exists) return { doc: null, sha: null };
    const name = documentName(kind, number);
    let found = this.readPath(this.docPath(kind, number), kind);
    const recorded = this.checkpoint?.doc?.files?.[name];
    if (recorded && (!found.doc || found.doc.revision < recorded.revision)) {
      // A branch read can lag a write made elsewhere: read the head commit before calling it a rollback.
      const head = this.branchHead();
      found = head ? this.readPath(this.docPath(kind, number), kind, head) : { doc: null, sha: null };
      if (!found.doc || found.doc.revision < recorded.revision) {
        this.hold('STATE_ROLLED_BACK', `${STATE_PATH}${name}.json on ${STATE_BRANCH} is ${found.doc ? `at revision ${found.doc.revision}` : 'missing'}, below the checkpoint's revision ${recorded.revision} (a force-push back, a deleted file or a hand edit). Nothing was written. Controller: report to the owner.`);
      }
    }
    if (!found.doc) return found;
    return { doc: this.join(kind, number, found.doc), sha: found.sha };
  }

  readAt(kind, number, commit) {
    const found = this.readPath(this.docPath(kind, number), kind, commit);
    return found.doc ? { doc: this.join(kind, number, found.doc), sha: found.sha } : found;
  }

  // The private store must still be private before any sidecar is written.
  requirePrivateStore() {
    const repo = this.transport.request('GET', `repos/${this.binding.store.repository}`);
    if (repo.status !== 200 || typeof repo.json?.private !== 'boolean') throw new ProgrammeError('STATE_STORE_UNVERIFIED', `The private store ${this.binding.store.repository} could not be read (${repo.status === 200 ? 'an incomplete answer' : repo.status}); no public state was written.`);
    if (!repo.json.private) throw new ProgrammeError('STORE_NOT_PRIVATE', `The private store ${this.binding.store.repository} is no longer private, so no sidecar and no public state was written. Controller: make it private again.`);
  }

  // Writes `next` only when its state differs from `previous`, as StateStore does: the sidecar first,
  // then the public file (compare-and-swap, read back), then the checkpoint. `put` is the public file's.
  write(kind, number, next, { sha, previous, writer = null, put = {} }) {
    if (previous && sameState(previous, next)) return { outcome: 'NOOP', doc: previous, sha };
    // Before the sidecar: a sidecar is never written for a public write that cannot be conditional.
    if (previous) requireVersionToken(sha, this.docPath(kind, number));
    const branch = this.ensureBranch();
    if (!branch.exists) {
      throw new ProgrammeError('STATE_BRANCH_MISSING', `The state branch ${STATE_BRANCH} was never created, so nothing was written. Only programme.cjs migrate-state --apply creates it.`);
    }
    const doc = clone(next);
    if (kind === 'child' && doc.schema === SCHEMA.child) { doc.schema = SCHEMA.childV2; if (doc.prs === undefined) doc.prs = []; }
    if (kind === 'child') stampChild(previous, doc, this.now(), { readers: this.readers, facts: this.facts });
    else if (kind === 'parent') dropRetiredFindings(doc);
    doc.revision = previous ? previous.revision + (contentDigest(previous) === contentDigest(doc) ? 0 : 1) : Math.max(1, doc.revision || 0);
    doc.volatile = { written_at: this.now(), ...(this.toolkitVersion ? { toolkit: this.toolkitVersion } : {}) };
    assertValid(kind, doc);
    const name = documentName(kind, number);
    const text = canonicalText(publicView(kind, doc, [...this.sessions]));
    const digest = sha256(text);
    this.requirePrivateStore();
    const sidecarSha = this.putSidecar(name, doc, digest);
    const result = this.putVerified(this.docPath(kind, number), kind, text, sha, `${commitLine(`programme-state: ${name} r${doc.revision}`)}${refreshMark(writer)}`, put);
    const replaced = this.joined.get(name);
    this.joined.set(name, { file: this.sidecarPath(name, doc.revision, digest), sha: sidecarSha, revision: doc.revision });
    try {
      this.recordCheckpoint({ [name]: { revision: doc.revision, sha256: digest } }, this.lastCommit);
      this.pruneSidecars(name, doc.revision, replaced);
    } catch (error) {
      // The public write stands; the next run sets the checkpoint again from the branch. The sidecar
      // the old checkpoint names is kept until then, so a rebuild from sidecars still works.
      this.checkpoint = null;
      this.branch = null;
      this.note('STATE_CHECKPOINT_STALE', `${name} r${doc.revision} was written, but its checkpoint was not (${error.code || 'error'}); the next run sets it again from the branch.`);
    }
    return { outcome: 'WRITTEN', doc, sha: result.sha };
  }

  putSidecar(name, doc, digest) {
    const sidecar = { schema: STATE_SCHEMA.sidecar, repository: this.binding.repository, document: name, revision: doc.revision, public_sha256: digest, doc };
    const file = this.sidecarPath(name, doc.revision, digest);
    const text = canonicalText(sidecar);
    try {
      return this.private.putVerified(file, 'sidecar', text, null, `programme state: ${name} r${doc.revision} sidecar`).sha;
    } catch (error) {
      // The same revision and digest from an earlier try that stopped: keep it if it is the same.
      if (error.code !== 'STATE_CONFLICT') throw error;
      const existing = this.private.readPath(file, 'sidecar');
      if (canonicalText(existing.doc || {}) !== text) throw error;
      return existing.sha;
    }
  }

  // Sidecars of SIDECAR_KEEP revisions are kept. The sidecar a same-revision write replaced is
  // removed at once (the public file no longer points at it). A failed removal leaves a harmless
  // file for the next pass.
  pruneSidecars(name, revision, replaced) {
    const remove = (file, sha) => {
      const response = this.transport.request('DELETE', this.private.encodedContents(file), { message: `programme state: prune ${name} sidecar`, sha, branch: this.binding.store.branch });
      if (!okStatus(response.status)) this.note('STATE_SIDECAR_KEPT', `An old sidecar of ${name} could not be removed (${response.status}); the next write tries again.`);
    };
    if (replaced && replaced.revision === revision) {
      if (replaced.sha && replaced.file !== this.joined.get(name)?.file) remove(replaced.file, replaced.sha);
      return;
    }
    if (revision <= SIDECAR_KEEP) return;
    const dir = this.sidecarDir(name);
    const listing = this.transport.request('GET', `${this.private.encodedContents(dir)}?ref=${encodeURIComponent(this.binding.store.branch)}`);
    if (listing.status !== 200 || !Array.isArray(listing.json)) return;
    for (const entry of listing.json) {
      const match = /^r(\d+)-[0-9a-f]{16}\.json$/.exec(String(entry?.name || ''));
      if (match && Number(match[1]) <= revision - SIDECAR_KEEP) remove(`${dir}/${entry.name}`, entry.sha);
    }
  }
}

// Public state backends by binding `state.kind`.
const STATE_BACKENDS = Object.freeze({ branch: BranchStateStore });

// The store a merged binding names: the public state branch with the private store beside it when
// the binding has `state`, else the private store alone. A disabled binding never reaches here.
function openStore({ transport, binding, now, toolkitVersion = null, localCheckpoint = null, installationWrite = false, cloudSession = false }) {
  if (binding.state) return new STATE_BACKENDS[binding.state.kind]({ transport, binding, now, toolkitVersion, localCheckpoint });
  return new STORE_BACKENDS[binding.store.kind]({ transport, store: binding.store, now, toolkitVersion, installationWrite, cloudSession, readers: newReadersReady(binding), facts: factsReady(binding) });
}

// Built on use, so the check reader loads only when a pull request is read. `workflows` is the reader's
// default-branch workflows field while it has not read them (ProgrammeGraphReader).
const prQuery = (workflows = '') => `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name } ${workflows}
    pullRequest(number: $number) {
      number title body state isDraft merged mergedAt mergeCommit { oid } headRefOid baseRefName mergeable mergeStateStatus
      commits(last: 1) { nodes { commit { oid committedDate ${commitChecks().rollup('isRequired(pullRequestNumber: $number)')} } } }
    }
  }
}`;

function parentFromUrl(url, repository) {
  const match = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(String(url || ''));
  if (!match) return null;
  return match[1].toLowerCase() === repository.toLowerCase() ? Number(match[2]) : `${match[1]}#${match[2]}`;
}

// Read-only view of the programme on GitHub.
class ProgrammeGraphReader {
  // At most twenty tracked/history PRs per serial request. Refusal alone uses the same REST
  // facts; a pass stop, expired sign-in or a lost writer never becomes a compatibility fallback.
  // With `rest: false` (a sweep reading ahead) a refused or incomplete batch is left out instead, so
  // each of its PRs is read singly when it is needed.
  pullRequests(numbers, { rest = true } = {}) {
    const result = new Map();
    const unique = [...new Set(numbers)];
    const [owner, name] = this.repository.split('/');
    for (let start = 0; start < unique.length; start += 20) {
      const batch = unique.slice(start, start + 20);
      if (!batch.every(number => Number.isSafeInteger(number) && number > 0)) throw new ProgrammeError('USAGE', 'Pull request numbers must be positive integers.');
      const selection = batch.map(number => `p${number}: pullRequest(number:${number}) { number title body state isDraft merged mergedAt mergeCommit { oid } headRefOid baseRefName mergeable mergeStateStatus commits(last:1) { nodes { commit { oid committedDate ${commitChecks().rollup(`isRequired(pullRequestNumber:${number})`)} } } } }`).join('\n');
      const response = this.transport.request('POST', 'graphql', { query: `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){defaultBranchRef{name} ${this.#workflowsField()} ${selection}}}`, variables: { owner, name } });
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      const repo = response.json?.data?.repository;
      stopIfRunsRefused(response);
      if (response.status !== 200 || response.json?.errors?.length || !repo) {
        if (rest) for (const number of batch) result.set(number, this.restPullRequest(number));
        continue;
      }
      if (!rest && !batch.every(number => repo[`p${number}`]?.number === number)) continue;
      const workflows = this.#keepWorkflows(repo), read = new Map();
      for (const number of batch) {
        const pr = repo[`p${number}`];
        if (!pr || pr.number !== number) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'A batched pull request was not returned.');
        const commit = pr.commits?.nodes?.[0]?.commit;
        read.set(number, { number, title: pr.title, state: pr.merged ? 'MERGED' : pr.state === 'CLOSED' ? 'CLOSED' : pr.isDraft ? 'DRAFT' : 'OPEN',
          train: trainRows(pr.body), merged_at: pr.mergedAt || null, merge_sha: pr.mergeCommit?.oid || null, head: pr.headRefOid, base: pr.baseRefName,
          default_branch: repo.defaultBranchRef?.name || null, mergeable: pr.mergeable, merge_state: pr.mergeStateStatus, committed_at: commit?.committedDate || null, rollupOid: commit?.oid || null, ...commitChecks().shortList(commit), workflows });
      }
      // One that may be green needs its whole list of checks: read here in one more request a batch, or
      // singly when it is needed (`rest: false`, whose cost is known before it starts).
      const { refused } = rest ? this.#commitChecks().confirm(read) : { refused: [...read].filter(([, pr]) => commitChecks().mayBeGreen(pr)).map(([number]) => number) };
      for (const [number, facts] of read) if (!refused.includes(number)) result.set(number, facts); else if (rest) result.set(number, this.restPullRequest(number));
    }
    return result;
  }

  // The whole list of checks at a commit (commit-checks.cjs), read with this reader's transport.
  #commitChecks() {
    const [owner, name] = this.repository.split('/');
    const answer = (method, endpoint, body) => {
      const response = this.transport.request(method, endpoint, body);
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      stopIfRunsRefused(response);
      return response;
    };
    return new (commitChecks().CommitChecks)({ repository: this.repository, ask: selection => {
      const { status, json } = answer('POST', 'graphql', { query: `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${selection}}}`, variables: { owner, name } });
      return status === 200 && !json?.errors?.length && json?.data?.repository || null;
    }, get: endpoint => {
      const response = answer('GET', endpoint);
      if (response.status === 200) return response.json;
      throw Object.assign(ghFailure(response, 'Reading the checks at a commit'), { answer: { status: response.status, message: response.json?.message, headers: response.headers } });
    } });
  }

  // What boarding needs (boardingOf), twenty pull requests to a request: the default branch's head, when
  // it was committed and its check rollup, and each pull request's head and its branch, base, draft flag,
  // body, newest hundred comments with who wrote them (every verdict, so the round cap counts rounds; a read cut at a hundred
  // can only count fewer rounds, which never lands more), check rollup at its head and first hundred changed
  // files (for the lone-landing test). A refused or partial read throws, so boarding stays unread and holds.
  // Then, in one more batched read, the bodies of the tasks a verdict whose findings land as rows needs
  // (review-cap.cjs tasksToRead): `issues` maps each to its text ('' for none, or a pull request), and a
  // refused read leaves them out with `issues_unread`, so those verdicts stay unread and never land.
  // Where the signed-in account is not read yet, its login rides the first request, so ownAccount needs no
  // call of its own (#1808: the turn-end live read ran out of its 8 seconds on a slow computer); an answer
  // that names no user login leaves ownAccount its own read.
  // The rollups are GitHub's short list, so the whole one is read next (wholeChecks), unless `whole` is false
  // (landingDue, whose time is short).
  boardingFacts(numbers, { required = null, whole = true } = {}) {
    const unique = [...new Set(numbers)];
    if (!unique.every(number => Number.isSafeInteger(number) && number > 0)) throw new ProgrammeError('USAGE', 'Pull request numbers must be positive integers.');
    const [owner, name] = this.repository.split('/');
    const { rollup, shortList } = commitChecks();
    const reviewCap = require('./review-cap.cjs');
    const out = { main: null, toolkit: false, pulls: new Map() };
    const batches = [];
    for (let start = 0; start < unique.length; start += 20) batches.push(unique.slice(start, start + 20));
    if (!batches.length) batches.push([]);
    for (const batch of batches) {
      const selection = batch.map(number => `p${number}: pullRequest(number:${number}) { number isDraft headRefOid headRefName baseRefName mergeable mergeStateStatus body files(first:100) { pageInfo { hasNextPage } nodes { path } } comments(last:100) { nodes { body author { login __typename } authorAssociation createdAt updatedAt } } commits(last:1) { nodes { commit { oid message committedDate ${rollup(`isRequired(pullRequestNumber:${number})`)} } } } }`).join('\n');
      const response = this.transport.request('POST', 'graphql', { query: `query($owner:String!,$name:String!){${this.account || this.cloudOwner !== null ? '' : 'viewer{login} '}repository(owner:$owner,name:$name){defaultBranchRef{name target{... on Commit{oid committedDate ${rollup()}}}} toolkitMarker: object(expression:"HEAD:repo/contracts/agent-rules/global-rules.md") { oid } riskTiers: object(expression:"HEAD:.github/toolkit-risk-tiers.json") { ... on Blob { text } } sizeLimit: object(expression:"HEAD:${reviewCap.LIMIT_FILE}") { ... on Blob { text } } ${this.#workflowsField()} ${selection}}}`, variables: { owner, name } });
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      const repo = response.json?.data?.repository;
      stopIfRunsRefused(response);
      if (response.status !== 200 || response.json?.errors?.length || !repo) throw new ProgrammeError('BOARDING_UNREAD', 'The boarding read was refused.');
      const viewer = this.account || this.cloudOwner !== null ? null : require('./own-account.cjs').OwnAccount.of(response.json.data.viewer?.login);
      if (viewer?.known) this.account = viewer;
      const target = repo.defaultBranchRef?.target;
      if (!isSha(target?.oid) || !isText(repo.defaultBranchRef?.name) || !Number.isFinite(Date.parse(String(target.committedDate || '')))) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The default branch head is unreadable.');
      // The Toolkit repository's own merge rules apply where its global rules source is on the default branch.
      out.toolkit = Boolean(repo.toolkitMarker?.oid);
      // The repository's risk-tier list (toolkit-risk-tier.cjs), or null for none (the default list).
      out.risk_tiers = typeof repo.riskTiers?.text === 'string' ? repo.riskTiers.text : null;
      out.size_limit = reviewCap.setsLimit(() => (repo.sizeLimit ? repo.sizeLimit.text ?? '' : null));
      // The default branch's workflows (evaluateChecks): main's and each pull request's checks pass only
      // from the workflow file the default branch places for them.
      const workflows = this.#keepWorkflows(repo);
      out.main = { branch: repo.defaultBranchRef.name, head: target.oid, committed_at: target.committedDate, ...shortList(target), workflows };
      for (const number of batch) {
        const pr = repo[`p${number}`];
        if (!pr || pr.number !== number || !isSha(pr.headRefOid)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'A batched pull request was not returned.');
        const commit = pr.commits?.nodes?.[0]?.commit;
        out.pulls.set(number, { head: pr.headRefOid, branch: typeof pr.headRefName === 'string' ? pr.headRefName : null, base: pr.baseRefName, draft: pr.isDraft === true, mergeable: pr.mergeable, merge_state: pr.mergeStateStatus, committed_at: commit?.committedDate || null, rollupOid: commit?.oid || null,
          // When its head was written, for a head that is a save asking for no checks.
          ...(requiredChecks().skipsChecks(commit?.message) ? { save: String(commit.committedDate || '') } : {}),
          body: typeof pr.body === 'string' ? pr.body : '', files: (pr.files?.nodes || []).map(node => node?.path).filter(isText), files_whole: pr.files?.pageInfo?.hasNextPage === false,
          ...shortList(commit), workflows,
          comments: this.writers.bind((pr.comments?.nodes || []).map(node => ({ body: node.body, user: userOf(node.author), author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt })), number) });
      }
    }
    if (whole) this.wholeChecks(out, required);
    Object.assign(out, this.boardingTasks(out.pulls));
    return out;
  }

  // Every check (commit-checks.cjs) at main's head and at each pull request of a boarding read that may be green and
  // `wanted` names, in place of GitHub's short list. A refused read throws, so boarding stays unread and holds.
  wholeChecks(read, required, wanted = () => true) {
    const checks = this.#commitChecks();
    const { refused } = checks.confirm(new Map([...read.pulls].filter(([number]) => wanted(number))), required);
    const main = refused.length ? null : checks.main(read.main, required);
    if (!main) throw new ProgrammeError('BOARDING_UNREAD', 'The boarding read was refused.');
    read.main = main;
  }

  // The task pages the round cap needs for the pulls a boarding read found (boardingFacts): { issues,
  // issues_unread }, fifty tasks to a request. A task GitHub does not have reads as an empty page (no rows).
  boardingTasks(pulls) {
    const reviewCap = require('./review-cap.cjs');
    const { newestVerdict, verdictFor } = require('./g2-verdict.cjs');
    // A pull request with a verdict whose author could not be read names no task to read: its own judge says so.
    const named = pr => unlessUnread(() => {
      const comments = this.account?.known ? this.account.ownComments(pr.comments) : pr.comments;
      return reviewCap.tasksToRead({ comments, verdict: verdictFor(comments, pr.head) ?? verdictFor(comments, newestVerdict(comments)?.head), body: pr.body, repository: this.repository });
    }, []);
    const wanted = [...new Set([...pulls.values()].flatMap(named))].sort((a, b) => a - b);
    const issues = new Map();
    const [owner, name] = this.repository.split('/');
    for (let start = 0; start < wanted.length; start += 50) {
      const batch = wanted.slice(start, start + 50);
      const response = this.transport.request('POST', 'graphql', { query: `query boardingTasks($owner:String!,$name:String!){repository(owner:$owner,name:$name){${batch.map(number => `t${number}: issueOrPullRequest(number:${number}) { __typename ... on Issue { body } }`).join('\n')}}}`, variables: { owner, name } });
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      const repo = response.json?.data?.repository;
      const errors = response.json?.errors || [];
      if (response.status !== 200 || !repo || errors.some(error => error?.type !== 'NOT_FOUND')) return { issues: new Map(), issues_unread: 'TASKS_UNREAD' };
      // A pull request, or a number GitHub does not have, reads as an empty page (review-cap.cjs taskPageText).
      for (const number of batch) issues.set(number, reviewCap.taskPageText(repo[`t${number}`]) ?? '');
    }
    return { issues, issues_unread: null };
  }

  // The newest hundred comments of each pull request in `numbers`, oldest first, with who wrote them
  // (author_association): Map<number, comments>. One GraphQL request per 20 pull requests; a refused
  // read or a missing pull request throws, so the caller decides nothing from half the facts. A G2
  // verdict is among a pull request's newest comments.
  prComments(numbers) {
    const out = new Map();
    const unique = [...new Set(numbers)].filter(number => isInt(number, 1));
    for (let start = 0; start < unique.length; start += 20) {
      const batch = unique.slice(start, start + 20);
      const selection = batch.map(number => `p${number}: pullRequest(number:${number}) { number comments(last:100) { nodes { body author { login __typename } authorAssociation createdAt updatedAt } } }`).join('\n');
      const [owner, name] = this.repository.split('/');
      const response = this.transport.request('POST', 'graphql', { query: `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${selection}}}`, variables: { owner, name } });
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      const repo = response.json?.data?.repository;
      if (response.status !== 200 || response.json?.errors?.length || !repo) throw ghFailure(response, 'Reading pull request comments');
      for (const number of batch) {
        const pr = repo[`p${number}`];
        if (!pr || pr.number !== number || !Array.isArray(pr.comments?.nodes)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', `The comments of pull request ${number} were not returned.`);
        out.set(number, this.writers.bind(pr.comments.nodes.map(node => ({ body: String(node.body || ''), user: userOf(node.author), author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt })), number));
      }
    }
    return out;
  }

  restPullRequest(number) {
    const request = (endpoint, refused = null) => {
      const response = this.transport.request('GET', `repos/${this.repository}/${endpoint}`);
      if (refused && requiredChecks().runsReadFailure({ status: response.status, message: response.json?.message, headers: response.headers }) === 'refused') throw refused();
      if (response.status !== 200) throw ghFailure(response, 'Reading pull request facts');
      return response.json;
    };
    const pr = request(`pulls/${number}`);
    if (!isSha(pr.head?.sha)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The pull request head is unreadable.');
    const checks = request(`commits/${pr.head.sha}/check-runs?per_page=100`);
    // The workflow runs at the head say which workflow file and event made each Actions check run. The pull
    // request and its check runs were just read, so a 403 or 404 here that is not GitHub's rate limit is
    // the token's missing permission; a rate limit stops as GH_FAILED.
    const runs = request(`actions/runs?head_sha=${pr.head.sha}&per_page=100`, runsRefusedError);
    const status = request(`commits/${pr.head.sha}/status`);
    const all = (read, key) => Array.isArray(read?.[key]) && read.total_count === read[key].length;
    return { number: pr.number, title: pr.title, state: pr.merged ? 'MERGED' : pr.state === 'closed' ? 'CLOSED' : pr.draft ? 'DRAFT' : 'OPEN',
      head: pr.head.sha, base: pr.base?.ref, default_branch: pr.base?.repo?.default_branch || null, mergeable: pr.mergeable, merge_state: pr.mergeable_state,
      train: trainRows(pr.body), merged_at: pr.merged_at || null, merge_sha: pr.merge_commit_sha || null, rollupOid: pr.head.sha,
      complete: all(checks, 'check_runs') && all(runs, 'workflow_runs') && all(status, 'statuses'),
      contexts: checkContexts(requiredChecks().fromRest({ checkRuns: checks.check_runs || [], workflowRuns: runs.workflow_runs || [], statuses: status.statuses || [] }), runs.workflow_runs || []),
      workflows: this.defaultWorkflows() };
  }

  // The login archive comments are written under. The cloud sweep is given its App's login and
  // never asks GitHub for the signed-in user.
  viewer() {
    if (this.login) return this.login;
    const response = this.transport.request('GET', 'user');
    if (response.status !== 200 || !isText(response.json?.login)) throw ghFailure(response, 'Reading the authenticated login');
    return response.json.login;
  }

  // The account whose pull requests this controller acts on (own-account.cjs, #1934): in the cloud sweep
  // the repository's owner (cloudOwnerAccount), else the signed-in user, read once. A read that fails is an unknown account, which every reader of it treats as fail closed; an
  // expired sign-in still stops the pass.
  ownAccount() {
    if (this.account) return this.account;
    const { OwnAccount, accountOfUser } = require('./own-account.cjs');
    if (this.cloudOwner !== null) return (this.account = this.cloudOwnerAccount(OwnAccount));
    const response = this.transport.request(...githubReads.user());
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    return (this.account = accountOfUser(response));
  }

  // The cloud sweep has no signed-in user, so it acts for the owner its workflow names, and only when
  // GitHub says that owner is a user account (one GET of the repository). An organisation opens no pull
  // request of its own: taken as the account, every pull request would read as another account's and the
  // sweep would clear landing findings a controller then raises again. So an organisation, another owner
  // than the one named, or a read that fails is an unknown account, which holds those findings.
  cloudOwnerAccount(OwnAccount) {
    const named = OwnAccount.of(this.cloudOwner, 'the repository owner the workflow named');
    if (!named.known) return named;
    const response = this.transport.request('GET', `repos/${this.repository}`);
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    const owner = response.status === 200 ? response.json?.owner : null;
    if (!isObject(owner) || !named.owns(owner.login)) return OwnAccount.unread(`GitHub did not confirm the repository owner the workflow named (${response.status || 'no answer'})`);
    if (owner.type !== 'User') return OwnAccount.unread(`the repository belongs to ${owner.type === 'Organization' ? 'an organisation' : 'an account that is no user'} (${owner.login}), which opens no pull request of its own, so the cloud sweep cannot tell whose pull requests are the programme's: a controller judges them from its own computer`);
    return named;
  }

  archiveComment(id) {
    const response = this.transport.request('GET', `repos/${this.repository}/issues/comments/${id}`);
    if (response.status === 404) return null;
    if (response.status !== 200) throw ghFailure(response, 'Reading an archive comment');
    if (!response.json?.id) throw notWhole('an archive comment', 'the comment');
    return response.json;
  }
  nativeChildState(number) {
    return new (require('./issue-closure.cjs').IssueClosureGuard)({ transport: this.transport, repository: this.repository }).tree(this.repository, number);
  }

  issueEvents(number) {
    const guard = new (require('./issue-closure.cjs').IssueClosureGuard)({ transport: this.transport, repository: this.repository });
    const events = guard.pages(`repos/${this.repository}/issues/${number}/events`, guard.budget());
    if (events.some(event => !Number.isSafeInteger(event?.id) || typeof event.event !== 'string' || typeof event.created_at !== 'string')) throw new ProgrammeError('GH_FAILED', 'Issue events were malformed.');
    return events;
  }

  // `cloudOwner`: the repository owner the cloud sweep's workflow names (null outside the cloud sweep). `judges`
  // (programme-owner-steps.cjs landingJudges): what tells whether a finished pull request can land; without them that is not known.
  constructor({ transport, repository, login = null, cloudOwner = null, writers = null, judges = null }) {
    this.transport = transport;
    this.repository = repository;
    this.login = login;
    // The account ownAccount reads, once.
    this.account = null;
    this.cloudOwner = cloudOwner;
    this.judges = judges;
    this.writers = writers || writersThrough(transport, repository);
  }

  // The repository's visibility (public, private or internal), or null when GitHub's answer does not
  // say. One GET of the repository; nothing else is read or written.
  repositoryVisibility() {
    const response = this.transport.request('GET', `repos/${this.repository}`);
    if (response.status !== 200) throw ghFailure(response, 'Reading the repository');
    const repo = response.json;
    if (!isObject(repo) || typeof repo.private !== 'boolean') return null;
    return repo.private === false ? 'public' : repo.visibility === 'internal' ? 'internal' : 'private';
  }

  issue(number) {
    const response = this.transport.request(...githubReads.issue(this.repository, number));
    if (response.status === 404 || response.status === 410) return null;
    if (response.status !== 200) throw ghFailure(response, `Reading issue ${number}`);
    return this.issueFacts(response.json, number);
  }

  // The facts the reconciler uses from one issue object, whether it came from a single read or as a
  // row of its parent's sub-issue list (GitHub sends the same object in both).
  issueFacts(issue, number) {
    const complete = isObject(issue) && issue.number === number && isInt(issue.id, 1) && ['open','closed'].includes(issue.state)
      && (typeof issue.title === 'string') && (typeof issue.body === 'string' || issue.body === null)
      && (issue.state !== 'closed' || Boolean(issue.closed_at && !Number.isNaN(Date.parse(issue.closed_at))));
    /* A partial response remains displayable to the existing read-only reconciler. Refresh alone
       requires complete lifecycle evidence, before it plans any copying effects. */
    if (!isObject(issue)) throw new ProgrammeError('GH_FAILED',`Issue ${number} was unreadable.`);
    return {
      complete,
      number: issue.number, id: issue.id, state: issue.state, state_reason: issue.state_reason || null,
      title: issue.title, body: issue.body || '', created_at: issue.created_at || null, updated_at: issue.updated_at, closed_at: issue.closed_at || null,
      is_pull_request: Boolean(issue.pull_request),
      parent: parentFromUrl(issue.parent_issue_url, this.repository),
      blocked_by_total: issue.issue_dependencies_summary?.total_blocked_by ?? 0,
      open_sub_issues: Math.max(0, (issue.sub_issues_summary?.total ?? 0) - (issue.sub_issues_summary?.completed ?? 0)),
      // Counts GitHub reports on the issue itself; null when it sent none, so the lists are read.
      comments: isInt(issue.comments, 0) ? issue.comments : null,
      sub_issues_total: isInt(issue.sub_issues_summary?.total, 0) ? issue.sub_issues_summary.total : null,
    };
  }

  subIssues(number) { return this.subIssueRows(number).map(row => ({ number: row.number, id: row.id })); }

  // The sub-issue list with each row's own issue facts: one request per hundred children in place
  // of one request per child. `facts` is null when a row is not a usable issue object.
  subIssueRows(number) {
    const all = [];
    for (let page = 1; page < 50; page += 1) {
      const response = this.transport.request('GET', `repos/${this.repository}/issues/${number}/sub_issues?per_page=100&page=${page}`);
      if (response.status !== 200) throw ghFailure(response, `Reading sub-issues of ${number}`);
      all.push(...response.json.map(issue => ({ number: issue.number, id: issue.id, facts: isObject(issue) && isInt(issue.number, 1) ? this.issueFacts(issue, issue.number) : null })));
      if (response.json.length < 100) return all;
    }
    throw new ProgrammeError('GH_FAILED', `Issue ${number} has more sub-issues than this reader pages through.`);
  }

  // Every comment on an issue, for the DECISIONS link, AGENT CONTEXT and archive checks.
  comments(number) { return this.commentsChanged(number).comments; }

  // The comments last changed at or after `since` (all of them without it), oldest first, with the
  // newest change time GitHub reported: the bookmark for the next read.
  commentsChanged(number, since = null) {
    const all = [];
    let newest = null;
    const filter = since ? `&since=${encodeURIComponent(since)}` : '';
    for (let page = 1; page < 100; page += 1) {
      const response = this.transport.request('GET', `repos/${this.repository}/issues/${number}/comments?per_page=100&page=${page}${filter}`);
      if (response.status !== 200) throw ghFailure(response, `Reading comments of ${number}`);
      for (const comment of response.json) {
        const changed = comment.updated_at || comment.created_at;
        if (Number.isFinite(Date.parse(changed)) && (!newest || Date.parse(changed) > Date.parse(newest))) newest = changed;
        all.push({ id: comment.id, user: comment.user, body: comment.body || '', created_at: comment.created_at, ...(comment.updated_at ? { updated_at: comment.updated_at } : {}), ...(comment.author_association ? { author_association: comment.author_association } : {}) });
      }
      if (response.json.length < 100) return { comments: this.writers.bind(all, number), newest };
    }
    throw new ProgrammeError('GH_FAILED', `Issue ${number} has more comments than this reader pages through.`);
  }

  // The titles of issues, a hundred to one request: Map(number -> title). A number GitHub has no issue for is
  // left out; any other answer that is not whole throws, so a task is never drawn under a name nobody read.
  taskTitles(numbers) {
    const titles = new Map();
    const [owner, name] = this.repository.split('/');
    for (let start = 0; start < numbers.length; start += 100) {
      const batch = numbers.slice(start, start + 100);
      const response = this.transport.request('POST', 'graphql', { query: `query taskTitles($owner:String!,$name:String!){repository(owner:$owner,name:$name){${batch.map(number => `t${number}: issue(number:${number}) { title }`).join('\n')}}}`, variables: { owner, name } });
      const repo = response.json?.data?.repository;
      if (response.status !== 200 || !repo || (response.json.errors || []).some(error => error?.type !== 'NOT_FOUND')) throw ghFailure(response, 'Reading task titles');
      for (const number of batch) {
        const title = repo[`t${number}`]?.title;
        if (isText(title)) titles.set(number, title);
      }
    }
    return titles;
  }

  // The issue facts, comments and blockers of a sweep's next tasks, TASK_FACTS_PER_READ to one GraphQL
  // request, in the shapes issue(), comments() and blockedBy() return: Map(issue -> { issue, comments,
  // blockedBy }). A task with more than a hundred comments pages back to its first, a request per
  // hundred. A task GitHub cannot resolve as an issue (a pull request's number, a deleted or moved
  // issue: a NOT_FOUND error on its own alias), or whose answer is missing, malformed or short of its
  // own counts, is left out, and the caller reads it over REST, which says what it is; the other tasks
  // keep their batched facts. Any other error, or a refused or malformed request, returns null, so the
  // caller reads every task over REST: no partial data is used. A pass stop, an expired sign-in or a
  // lost writer is thrown as on any read. `pageBacks` caps the requests spent paging back through long
  // threads, so the whole call costs at most 1 + pageBacks requests.
  taskFacts(numbers, { pageBacks = Infinity } = {}) {
    let pagedBack = 0;
    const unique = [...new Set(numbers)];
    if (!unique.length) return new Map();
    if (!unique.every(number => isInt(number, 1)) || unique.length > TASK_FACTS_PER_READ) throw new ProgrammeError('USAGE', `Task numbers must be at most ${TASK_FACTS_PER_READ} positive integers.`);
    // `aliases`: the task aliases this request names, each of which GitHub may answer NOT_FOUND alone.
    const answer = (response, aliases = new Set()) => {
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      stopIfRunsRefused(response);
      const alone = error => error?.type === 'NOT_FOUND' && Array.isArray(error.path) && error.path.length === 2 && error.path[0] === 'repository' && aliases.has(error.path[1]);
      return response.status === 200 && (response.json?.errors || []).every(alone) ? response.json?.data?.repository || null : null;
    };
    const comment = node => {
      const id = Number(node?.fullDatabaseId);
      if (!Number.isSafeInteger(id) || id < 1 || typeof node.body !== 'string' || !Number.isFinite(Date.parse(node.createdAt)) || !Number.isFinite(Date.parse(node.updatedAt))) return null;
      // GitHub's REST list names an app by its login with [bot], and a deleted account as ghost.
      const user = userOf(node.author);
      if (typeof user.login !== 'string' || !user.login) return null;
      return { id, user, body: node.body, created_at: node.createdAt, updated_at: node.updatedAt, ...(node.authorAssociation ? { author_association: node.authorAssociation } : {}) };
    };
    const repo = answer(this.transport.request(...githubReads.taskFacts(this.repository, unique)), new Set(unique.map(number => `t${number}`)));
    if (!repo) return null;
    const out = new Map();
    for (const number of unique) {
      const issue = repo[`t${number}`];
      if (!issue || issue.number !== number || !isInt(issue.comments?.totalCount, 0) || !Array.isArray(issue.comments.nodes) || !isInt(issue.blockedBy?.totalCount, 0) || !Array.isArray(issue.blockedBy.nodes)) continue;
      const id = Number(issue.fullDatabaseId);
      if (!Number.isSafeInteger(id) || id < 1 || !['OPEN', 'CLOSED'].includes(issue.state) || !isInt(issue.issueDependenciesSummary?.totalBlockedBy, 0)
        || !isInt(issue.subIssuesSummary?.total, 0) || !isInt(issue.subIssuesSummary?.completed, 0) || (issue.parent && !(isInt(issue.parent.number, 1) && isText(issue.parent.repository?.nameWithOwner)))) continue;
      // The issue as GitHub's REST read sends it, through the one reader of issue facts (issueFacts).
      const facts = this.issueFacts({ number, id, state: issue.state.toLowerCase(), state_reason: issue.stateReason ? String(issue.stateReason).toLowerCase() : null,
        title: issue.title, body: issue.body, created_at: issue.createdAt, updated_at: issue.updatedAt, closed_at: issue.closedAt,
        parent_issue_url: issue.parent ? `https://api.github.com/repos/${issue.parent.repository.nameWithOwner}/issues/${issue.parent.number}` : null,
        issue_dependencies_summary: { total_blocked_by: issue.issueDependenciesSummary.totalBlockedBy },
        sub_issues_summary: { total: issue.subIssuesSummary.total, completed: issue.subIssuesSummary.completed }, comments: issue.comments.totalCount }, number);
      if (!facts.complete) continue;
      if (issue.blockedBy.nodes.length !== issue.blockedBy.totalCount || issue.blockedBy.nodes.some(node => !isInt(node?.number, 1))) continue;
      let page = issue.comments;
      const nodes = [...page.nodes];
      // A task whose earlier comments would take this call past its page-back allowance is left out
      // before any of them is read, and is read over REST.
      const needed = Math.ceil(Math.max(0, issue.comments.totalCount - nodes.length) / 100);
      if (pagedBack + needed > pageBacks) continue;
      for (let more = 1; page?.pageInfo?.hasPreviousPage === true && more < 100; more += 1) {
        // Comments added since the first answer can ask for more pages than its count showed.
        if (pagedBack >= pageBacks) { page = null; break; }
        pagedBack += 1;
        if (!isText(page.pageInfo.startCursor)) { page = null; break; }
        const earlier = answer(this.transport.request(...githubReads.earlierComments(this.repository, number, page.pageInfo.startCursor)));
        page = earlier?.issue?.comments;
        if (!page || !Array.isArray(page.nodes)) { page = null; break; }
        nodes.unshift(...page.nodes);
      }
      if (!page || page.pageInfo?.hasPreviousPage !== false) continue;
      const comments = nodes.map(comment);
      if (comments.some(row => !row) || comments.length !== issue.comments.totalCount) continue;
      out.set(number, { issue: facts, comments: this.writers.bind(comments, number), blockedBy: issue.blockedBy.nodes.map(node => node.number).sort((a, b) => a - b) });
    }
    return out;
  }

  blockedBy(number) {
    const response = this.transport.request('GET', `repos/${this.repository}/issues/${number}/dependencies/blocked_by?per_page=100`);
    if (response.status !== 200) throw ghFailure(response, `Reading dependencies of ${number}`);
    return response.json.map(issue => issue.number).sort((a, b) => a - b);
  }

  pullRequest(number) {
    const [owner, name] = this.repository.split('/');
    const repo = this.transport.graphql(prQuery(this.#workflowsField()), { owner, name, number })?.repository;
    const pr = repo?.pullRequest;
    if (!pr) return null;
    const commit = pr.commits?.nodes?.[0]?.commit;
    const facts = {
      number: pr.number, title: pr.title,
      state: pr.merged ? 'MERGED' : pr.state === 'CLOSED' ? 'CLOSED' : pr.isDraft ? 'DRAFT' : 'OPEN',
      train: trainRows(pr.body), merged_at: pr.mergedAt || null, merge_sha: pr.mergeCommit?.oid || null,
      head: pr.headRefOid, base: pr.baseRefName, default_branch: repo.defaultBranchRef?.name || null, mergeable: pr.mergeable, merge_state: pr.mergeStateStatus, committed_at: commit?.committedDate || null,
      rollupOid: commit?.oid || null, ...commitChecks().shortList(commit), workflows: this.#keepWorkflows(repo),
    };
    return this.#commitChecks().confirm(new Map([[number, facts]])).refused.length ? this.restPullRequest(number) : facts;
  }

  // The default branch's workflows folder (protection workflowsFromTree), which names the one workflow
  // file each required check may pass from (evaluateChecks). Read once a reader, folded into the first
  // pull request read that asks (no request of its own), and asked again while it reads as unreadable.
  // Only the REST fallback, whose own read has no such field, asks for it alone (defaultWorkflows).
  #workflows = null;
  #workflowsField() {
    return this.#workflows ? '' : `defaultWorkflows: object(expression: "HEAD:.github/workflows") { ${governanceProtection().WORKFLOW_TREE_FIELDS} }`;
  }
  #keepWorkflows(repo) {
    if (!this.#workflows) this.#workflows = governanceProtection().workflowsFromTree(repo?.defaultWorkflows);
    return this.#workflows;
  }
  defaultWorkflows() {
    if (this.#workflows) return this.#workflows;
    const [owner, name] = this.repository.split('/');
    let response;
    try { response = this.transport.request('POST', 'graphql', { query: `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${this.#workflowsField()}}}`, variables: { owner, name } }); } catch { return null; }
    if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    if (response.status !== 200 || response.json?.errors?.length) return null;
    return this.#keepWorkflows(response.json?.data?.repository);
  }

  // The pull request numbers GitHub links to a commit (one page): the merged PR that brought it to the
  // default branch, else the open PRs that hold it. A hint for finding a merge train, never proof: the
  // caller checks each PR it names live. A commit GitHub does not hold (it answers 422 "No commit found
  // for SHA: <this sha>") has none, so a REOPEN of a return at a lost head still sends the gate back;
  // every other failed read throws.
  // `open`: only the open ones.
  commitPullRequests(sha, { open = false } = {}) {
    return [...new Set(this.commitPulls(sha).filter(pr => !open || pr?.state === 'open').map(pr => pr?.number).filter(number => Number.isSafeInteger(number) && number > 0))];
  }

  // The same pull requests as GitHub lists them, each with its head, base and body.
  commitPulls(sha) {
    if (!/^[0-9a-f]{40}$/.test(String(sha || ''))) throw new ProgrammeError('GH_FAILED', 'A commit\'s pull requests are read only for a full commit SHA.');
    const response = this.transport.request(...githubReads.commitPulls(this.repository, sha));
    if (response.status === 422 && response.json?.message === `No commit found for SHA: ${sha}`) return [];
    if (response.status !== 200 || !Array.isArray(response.json)) throw ghFailure(response, `Reading the pull requests of commit ${sha.slice(0, 7)}`);
    return response.json;
  }

  // Open pull requests with their bodies, for PRs that reference an outcome the state does not track.
  openPullRequests() {
    const all = [];
    for (let page = 1; page < 50; page += 1) {
      const response = this.transport.request('GET', `repos/${this.repository}/pulls?state=open&per_page=100&page=${page}`);
      if (response.status !== 200) throw ghFailure(response, 'Listing open pull requests');
      all.push(...response.json.map(pr => ({ number: pr.number, body: pr.body || '', author: pr.user?.login || '', head_sha: pr.head?.sha || null, draft: pr.draft === true, updated_at: pr.updated_at || null })));
      if (response.json.length < 100) return all;
    }
    throw new ProgrammeError('GH_FAILED', 'The repository has more open pull requests than this reader pages through.');
  }

  // One shared scan per pass. A full final page is incomplete, even if it might be the last.
  mergedPullRequests(spend) {
    const all = [];
    for (let page = 1; page <= 10; page += 1) {
      spend();
      const response = this.transport.request('GET', `repos/${this.repository}/pulls?state=closed&per_page=100&sort=created&direction=desc&page=${page}`);
      if (response.status !== 200) throw ghFailure(response, 'Listing merged pull requests');
      if (!Array.isArray(response.json)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The closed PR list was not readable.');
      for (const pr of response.json) {
        if (!pr.merged_at) continue;
        const match = mergedCandidate({ number: pr.number, merged: true, mergedAt: pr.merged_at,
          repository: pr.base?.repo ? { nameWithOwner: pr.base.repo.full_name } : { nameWithOwner: this.repository } }, this.repository);
        if (match) all.push({ ...match, state: 'MERGED', body: pr.body || '', author: pr.user?.login || '' });
      }
      if (response.json.length < 100) return all;
    }
    throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The closed PR scan reached ten full pages.');
  }

  // The refresh graph shares the discovery budget across lists, reference batches and detail reads.
  // Closed PRs are sorted by update time so a newly closed old PR cannot fall behind a watermark.
  graphPullRequests(status, spend, watermark = null) {
    const all = [];
    const cutoff = status === 'closed' && watermark ? Date.parse(watermark) - 5 * 60000 : null;
    for (let page = 1; page <= LIST_PAGE_GUARD; page += 1) {
      spend();
      const response = this.transport.request(...githubReads.pulls(this.repository, status, page));
      if (response.status !== 200) throw ghFailure(response, 'Reading programme PR history');
      if (!Array.isArray(response.json)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The PR list was not readable.');
      for (const pr of response.json) {
        const item = graphPr(pr, this.repository);
        if (!item) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'A PR history entry was incomplete.');
        if (cutoff !== null && !Number.isFinite(Date.parse(pr.updated_at))) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The closed PR update time was not readable.');
        // Keep a five-minute overlap for boundary updates and timestamp precision. The REST list
        // is descending by updated_at, so nothing after this row can be newer than the cutoff.
        if (cutoff !== null && Date.parse(pr.updated_at) < cutoff) return all;
        all.push({...item, body:[pr.title,pr.body].filter(Boolean).join('\n'), author:pr.user?.login || '', branch:pr.head?.ref || '', head_sha:pr.head?.sha || null, head_repo:pr.head?.repo?.full_name || null, created_at:pr.created_at || null, draft:pr.draft === true, auto_merge:pr.auto_merge === undefined ? null : Boolean(pr.auto_merge), updated_at:pr.updated_at || null, closed_at:pr.closed_at || pr.merged_at || null});
      }
      if (response.json.length < 100) return all;
    }
    throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', `The programme PR scan reached ${LIST_PAGE_GUARD} full pages.`);
  }

  // The open pull requests of the evidence store: what openPrRows reads of them, never a body.
  storePullRequests(repository) {
    const all = [];
    for (let page = 1; page <= LIST_PAGE_GUARD; page += 1) {
      const response = this.transport.request('GET', `repos/${repository}/pulls?state=open&per_page=100&page=${page}`);
      if (response.status !== 200) throw ghFailure(response, 'Listing the evidence store\'s open pull requests');
      if (!Array.isArray(response.json) || response.json.some(pr => !isInt(pr?.number, 1))) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The evidence store\'s pull request list was not readable.');
      all.push(...response.json.map(pr => ({ number: pr.number, title: String(pr.title || ''), draft: pr.draft === true, created_at: pr.created_at || null })));
      if (response.json.length < 100) return all;
    }
    throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', `The evidence store's pull request list reached ${LIST_PAGE_GUARD} full pages.`);
  }

  // At most twenty aliases, each with two issue connections of 100. A connection that has more pages
  // is read on, page by page, up to LINK_PAGES pages; a busy task passes 100 cross-references, and a
  // task whose links stay unread keeps every sweep pass from finishing. No partial GraphQL data is used.
  issuePullRequestLinks(numbers, spend) {
    const [owner, name] = this.repository.split('/');
    const fields = numbers.map(number => `i${number}: issue(number: ${number}) {
      closedByPullRequestsReferences(first: 100, includeClosedPrs: true) { ${LINK_FIELDS.closing} }
      timelineItems(first: 100, itemTypes: [CROSS_REFERENCED_EVENT]) { ${LINK_FIELDS.timeline} }
    }`).join('\n');
    spend();
    const response = this.transport.request('POST', 'graphql', {
      query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
      variables: { owner, name },
    });
    if (response.status !== 200) throw ghFailure(response, 'Reading issue PR references');
    const repository = response.json?.data?.repository;
    if (response.json?.errors?.length || !repository) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The issue PR references were not fully readable.');
    return new Map(numbers.map(number => {
      const issue = repository[`i${number}`];
      const { closing, timeline } = this.moreLinkPages(number, issue?.closedByPullRequestsReferences, issue?.timelineItems, spend);
      const complete = [closing, timeline].every(connection => connection?.pageInfo?.hasNextPage === false && Array.isArray(connection.nodes));
      // A task's PRs are the ones that claim it: GitHub's closing links, and timeline PRs whose own body
      // names the task with a reference keyword. A PR that only mentions the task (a cross-reference
      // with no Refs or Closes line) is not its PR and never joins its PR GRAPH.
      const nodes = complete ? [...closing.nodes, ...timeline.nodes.map(node => node?.source)
        .filter(node => node?.__typename === 'PullRequest' && claimsIssue(node.body, number, node.number))] : [];
      // A merge train carries its members' work; the member PR, never the train, is the task's PR.
      const history = withoutCarriers(nodes.map(node => graphPr(node, this.repository)).filter(Boolean));
      const kept = new Set(history.map(pr => pr.number));
      // The PRs that claim this task themselves: GitHub's closing links, and timeline PRs whose own
      // body names the task with a reference keyword. A bare mention claims nothing.
      const claims = complete ? [...new Set([...closing.nodes.map(node => node?.number),
        ...timeline.nodes.map(node => node?.source).filter(node => node?.__typename === 'PullRequest' && claimsIssue(node.body, number, node.number, this.repository)).map(node => node.number)])].filter(n => kept.has(n)) : [];
      return [number, { claims, complete: complete && nodes.every(node => node.repository?.nameWithOwner?.toLowerCase() !== this.repository.toLowerCase() || graphPr(node, this.repository)),
        candidates: nodes.map(node => mergedCandidate(node, this.repository)).filter(candidate => candidate && kept.has(candidate.number)), history }];
    }));
  }

  // The rest of one issue's link connections, from the cursors the first page returned. Each page
  // spends from the discovery budget. A page that cannot be read, a connection with more pages but no
  // cursor, or LINK_PAGES pages read leaves that connection with a next page, so the task stays
  // incomplete exactly as before; only a stop for the whole pass is raised.
  moreLinkPages(number, closing, timeline, spend) {
    const [owner, name] = this.repository.split('/');
    const more = connection => connection?.pageInfo?.hasNextPage === true && isText(connection.pageInfo.endCursor) && Array.isArray(connection.nodes);
    for (let page = 1; page < LINK_PAGES && (more(closing) || more(timeline)); page += 1) {
      const wanted = { closing: more(closing), timeline: more(timeline) };
      let next;
      try {
        spend();
        const response = this.transport.request('POST', 'graphql', {
          query: `query($owner: String!, $name: String!, $number: Int!, $closingAfter: String, $timelineAfter: String, $closing: Boolean!, $timeline: Boolean!) {
            repository(owner: $owner, name: $name) { more: issue(number: $number) {
              closedByPullRequestsReferences(first: 100, after: $closingAfter, includeClosedPrs: true) @include(if: $closing) { ${LINK_FIELDS.closing} }
              timelineItems(first: 100, after: $timelineAfter, itemTypes: [CROSS_REFERENCED_EVENT]) @include(if: $timeline) { ${LINK_FIELDS.timeline} }
            } } }`,
          variables: { owner, name, number, closingAfter: wanted.closing ? closing.pageInfo.endCursor : null, timelineAfter: wanted.timeline ? timeline.pageInfo.endCursor : null, ...wanted },
        });
        next = response.status === 200 && !response.json?.errors?.length ? response.json?.data?.repository?.more : null;
      } catch (error) {
        if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error;
        next = null;
      }
      const joined = (connection, key) => {
        const page = next?.[key];
        return isObject(page?.pageInfo) && Array.isArray(page.nodes) ? { pageInfo: page.pageInfo, nodes: [...connection.nodes, ...page.nodes] } : null;
      };
      const nextClosing = wanted.closing ? joined(closing, 'closedByPullRequestsReferences') : closing;
      const nextTimeline = wanted.timeline ? joined(timeline, 'timelineItems') : timeline;
      if (!nextClosing || !nextTimeline) break;
      closing = nextClosing; timeline = nextTimeline;
    }
    return { closing, timeline };
  }

  // The issues and pull requests GitHub changed at or after `since`, oldest change first. Each
  // request asks again from the update time the last one ended on (keyset paging), so an item that
  // changes during the read moves to the end and is read then, never skipped. The read stops after
  // CHANGED_PAGES requests: it is then incomplete, and `cursor` is the update time read up to, so
  // the next pass carries on from there instead of starting over. Rows that share that time are
  // read again next pass, through the pass's own overlap.
  changedSince(since) {
    const issues = new Set(); const prs = []; const seen = new Set(); const order = [];
    let from = since; let page = 1; let cursor = null;
    for (let request = 0; request < CHANGED_PAGES; request += 1) {
      const response = this.transport.request('GET', `repos/${this.repository}/issues?state=all&sort=updated&direction=asc&since=${encodeURIComponent(from)}&per_page=100&page=${page}`);
      if (response.status === 401) throw new ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
      if (response.status !== 200 || !Array.isArray(response.json)) return { issues, prs, order, complete: false, cursor };
      let last = null;
      for (const row of response.json) {
        if (!isObject(row) || !isInt(row.number, 1) || !Number.isFinite(Date.parse(row.updated_at))) return { issues, prs, order, complete: false, cursor };
        last = row.updated_at;
        if (seen.has(row.number)) continue;
        seen.add(row.number);
        if (row.pull_request) prs.push({ number: row.number, title: row.title || '', body: [row.title, row.body].filter(Boolean).join('\n') });
        else { issues.add(row.number); order.push(row.number); }
      }
      if (response.json.length < 100) return { issues, prs, order, complete: true, cursor: null };
      // Everything changed before `last` has been read; rows at `last` itself may continue.
      cursor = last;
      // A full page of one update time cannot move the keyset forward: page through it instead.
      if (Date.parse(last) <= Date.parse(from)) page += 1;
      else { from = last; page = 1; }
    }
    return { issues, prs, order, complete: false, cursor };
  }

  pullRequestForBranch(branch) {
    const owner = this.repository.split('/')[0];
    const response = this.transport.request('GET', `repos/${this.repository}/pulls?head=${encodeURIComponent(`${owner}:${branch}`)}&state=all&per_page=10`);
    if (response.status !== 200) throw ghFailure(response, `Finding the PR for ${branch}`);
    const open = response.json.find(pr => pr.state === 'open');
    return (open || response.json[0])?.number || null;
  }
}

const INVENTORY_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { __typename number state parent { number state repository { nameWithOwner } } labels(first: 50) { nodes { name } } }
    }
  }
}`;
const OUTSIDE_LABEL = 'programme:outside';
// GitHub allows sub-issues eight levels deep.
const PARENT_CHAIN_LIMIT = 8;
const INVENTORY_DEADLINE_MS = 120000;
const INVENTORY_CLASSES = ['PARENT', 'CHILD', 'OUTSIDE', 'NEEDS_PLACEMENT'];

// Read-only: every open issue of the repository in exactly one class, with the inventory source's
// findings. It never links, labels, comments, closes or catalogues anything. A missed deadline, a
// failed read or an unwalkable parent chain makes the run incomplete: it then reports only
// INVENTORY_INCOMPLETE, so nothing is resolved from a partial view.
class ProgrammeInventory {
  constructor({ transport, repository, parents, catalogue = [], deadlineMs = INVENTORY_DEADLINE_MS, nowMs = () => Date.now(), writers = null }) {
    this.writers = writers || writersThrough({ request: (method, apiPath) => this.request(method, apiPath) }, repository, ['INVENTORY_DEADLINE']);
    this.transport = transport;
    this.repository = repository;
    this.parents = new Set(parents);
    this.catalogue = new Set(catalogue);
    this.nowMs = nowMs;
    this.deadline = nowMs() + deadlineMs;
  }

  // Every request goes through here, so a run that passes its deadline stops before the next one.
  request(method, apiPath, body) {
    if (this.nowMs() > this.deadline) throw new ProgrammeError('INVENTORY_DEADLINE', 'the inventory passed its deadline');
    return this.transport.request(method, apiPath, body);
  }

  openIssues() {
    const [owner, name] = this.repository.split('/');
    const issues = new Map();
    let after = null;
    for (let page = 0; page < 1000; page += 1) {
      const response = this.request('POST', 'graphql', { query: INVENTORY_QUERY, variables: { owner, name, after } });
      if (response.status !== 200 || response.json?.errors?.length || !response.json?.data?.repository?.issues) {
        throw new ProgrammeError('GH_GRAPHQL_FAILED', `the open issues could not be read (${response.status})`);
      }
      const connection = response.json.data.repository.issues;
      for (const node of connection.nodes || []) {
        // The issues connection holds no pull request; anything else is never listed.
        if (!node || node.__typename !== 'Issue' || !isInt(node.number, 1)) continue;
        issues.set(node.number, {
          number: node.number, state: 'open',
          parent: node.parent && node.parent.repository?.nameWithOwner?.toLowerCase() === this.repository.toLowerCase() ? node.parent.number : node.parent ? 'outside' : null,
          labels: (node.labels?.nodes || []).map(label => String(label?.name || '')),
        });
      }
      if (!connection.pageInfo?.hasNextPage) return issues;
      after = connection.pageInfo.endCursor;
    }
    throw new ProgrammeError('GH_FAILED', 'the open issues did not end within the page limit');
  }

  // A closed ancestor, read once by number: { number, state, parent }.
  ancestor(number, known) {
    if (known.has(number)) return known.get(number);
    const response = this.request('GET', `repos/${this.repository}/issues/${number}`);
    if (response.status !== 200 || !response.json) throw ghFailure(response, `Reading issue ${number}`);
    const parent = parentFromUrl(response.json.parent_issue_url, this.repository);
    const entry = { number, state: response.json.state === 'closed' ? 'closed' : 'open', parent: typeof parent === 'number' ? parent : parent ? 'outside' : null };
    known.set(number, entry);
    return entry;
  }

  // The registered parent above `number`, null when there is none, or throws when the chain cannot be
  // walked (a cycle or deeper than GitHub allows).
  registeredRoot(number, known) {
    const visited = new Set([number]);
    let at = known.get(number);
    for (let depth = 0; depth <= PARENT_CHAIN_LIMIT; depth += 1) {
      const parent = at.parent;
      if (parent === null || parent === 'outside') return null;
      if (this.parents.has(parent)) return parent;
      if (visited.has(parent)) throw new ProgrammeError('INVENTORY_CHAIN', `the parent chain of #${number} loops`);
      visited.add(parent);
      at = this.ancestor(parent, known);
    }
    throw new ProgrammeError('INVENTORY_CHAIN', `the parent chain of #${number} is deeper than ${PARENT_CHAIN_LIMIT}`);
  }

  // The OUTSIDE-PROGRAMME comment that counts, as its reason, or null (programme-outside-mark.cjs).
  outsideComment(number) {
    return require('./programme-outside-mark.cjs').outsideReason(this.writers, page => {
      const response = this.request('GET', `repos/${this.repository}/issues/${number}/comments?per_page=100&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json)) throw ghFailure(response, `Reading comments of ${number}`);
      return response.json;
    });
  }

  run() {
    let issues;
    try {
      issues = this.openIssues();
      const known = new Map(issues);
      const classified = [];
      const findings = [];
      const closedParents = new Set();
      for (const issue of [...issues.values()].sort((a, b) => a.number - b.number)) {
        if (this.parents.has(issue.number)) { classified.push({ number: issue.number, class: 'PARENT' }); continue; }
        const root = this.registeredRoot(issue.number, known);
        if (root !== null) {
          classified.push({ number: issue.number, class: 'CHILD', parent: root });
          if (known.get(root)?.state === 'closed' || (!issues.has(root) && this.ancestor(root, known).state === 'closed')) closedParents.add(root);
          continue;
        }
        if (issue.parent === null && this.catalogue.has(issue.number)) { classified.push({ number: issue.number, class: 'CHILD', parent: null, catalogued: true }); continue; }
        if (issue.labels.includes(OUTSIDE_LABEL)) { classified.push({ number: issue.number, class: 'OUTSIDE', reason: `label ${OUTSIDE_LABEL}` }); continue; }
        const reason = this.outsideComment(issue.number);
        if (reason) { classified.push({ number: issue.number, class: 'OUTSIDE', reason }); continue; }
        classified.push({ number: issue.number, class: 'NEEDS_PLACEMENT' });
        findings.push({ code: 'NEEDS_PLACEMENT', issue: issue.number });
      }
      for (const number of [...closedParents].sort((a, b) => a - b)) findings.push({ code: 'CLOSED_PARENT_OPEN_CHILD', issue: number });
      return { complete: true, reason: null, issues: classified, findings };
    } catch (error) {
      if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error;
      return { complete: false, reason: error.code === 'INVENTORY_DEADLINE' ? 'the deadline passed' : error.message, issues: [], findings: [{ code: 'INVENTORY_INCOMPLETE', issue: null }] };
    }
  }
}

// Issue numbers each PR body references with Refs, Completes or a closing word GitHub reads (the Rows
// reader's words: programme-rows namedTasks), including lists such as "Refs #421, #423" and, for
// `repository`, `owner/repo#n`: issue -> sorted PR numbers. A body that names no issue that way
// references the tasks its own PATH block names (pathIssues). With `account` (own-account.cjs, #1934)
// only the pull requests that account (or a bot) opened claim a task: another account's pull request is
// never ours to link, track or land. With the account unknown a person's pull request claims only the
// tasks `recorded(issue, number)` says already record it (claimsFor). With no account every one claims.
function referencedIssues(prs, { repository = null, account = null, recorded = () => false } = {}) {
  const { namedTasks } = require('./programme-rows.cjs');
  const references = new Map();
  const carriers = carrierNumbers(prs.map(pr => ({ ...pr, state: pr.state || (pr.merged_at ? 'MERGED' : 'OPEN'), head: pr.head || pr.head_sha || null })));
  for (const pr of prs) {
    // A merge train Refs every member's task; the members it carries answer for them, so it names none.
    if (carriers.has(pr.number)) continue;
    const named = namedTasks(pr.body, { repository });
    for (const number of named.length ? named : pathIssues(pr.body, pr.number)) {
      if (!claimsFor(account, pr, recorded(number, pr.number))) continue;
      const list = references.get(number) || [];
      if (!list.includes(pr.number)) references.set(number, [...list, pr.number].sort((a, b) => a - b));
    }
  }
  return references;
}

// The claim helpers (own-account.cjs claimsFor and recordedOn), loaded on first use.
function claimsFor(account, pr, recorded = false) {
  return require('./own-account.cjs').claimsFor(account, pr, recorded);
}
function recordedOn(docOf) {
  return require('./own-account.cjs').recordedOn(docOf);
}

// The tasks a PR's own PATH block names: on each path line, the issue just before "PR #<this PR>".
// The sweep draws that block on a PR it links to a task, so the PR keeps claiming the task after a
// hand-recorded link, even with no keyword line. A block that names another PR claims nothing.
function pathIssues(body, number) {
  const { block } = findStateBlock(String(body || ''), NAV_BLOCK_NAME);
  if (!block) return [];
  return [...block.body.matchAll(/#(\d+) > PR #(\d+)[ \t]*$/gm)].filter(([, , pr]) => Number(pr) === number).map(([, issue]) => Number(issue));
}

// True when PR `number`'s body names the issue as referencedIssues reads it, or (with no such line) in
// its own PATH block.
function claimsIssue(body, issue, number, repository = null) {
  return (referencedIssues([{ number, body }], { repository }).get(issue) || []).length > 0;
}

// The PR a task follows in place of its tracked PR (null: keep it). Only PRs that claim the task and
// were opened after the tracked one count. CLOSED tracked: the newest open claimant (with stacked PRs
// open, the top of the stack), else the newest merged one. MERGED tracked on an unfinished task: the
// newest open claimant. Finished tasks only move
// from a CLOSED PR to a merged one; retired tasks never move.
function replacementPr(history, tracked, claims, { finished, retired }) {
  if (retired || !tracked || !['CLOSED', 'MERGED'].includes(tracked.state)) return null;
  const claimed = new Set(claims);
  const newer = history.filter(pr => pr.number > tracked.number && claimed.has(pr.number));
  const open = [...new Set(newer.filter(pr => pr.state === 'OPEN').map(pr => pr.number))];
  if (!finished && open.length) return { number: Math.max(...open), state: 'OPEN' };
  if (tracked.state !== 'CLOSED') return null;
  const merged = mergedSelection(newer.filter(pr => pr.state === 'MERGED'))[0];
  return merged ? { number: merged.number, state: 'MERGED' } : null;
}

function backfillEligible(outcome, child) {
  return Boolean(outcome && isFinished(outcome, child) && !isRetired(outcome, child) && !child?.pr?.number);
}

function mergedCandidate(node, repository) {
  if (!isObject(node) || typeof node.merged !== 'boolean' || !isText(node.repository?.nameWithOwner)) {
    throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'A PR reference was not fully readable.');
  }
  if (!node.merged || node.repository.nameWithOwner.toLowerCase() !== repository.toLowerCase()) return null;
  if (!isInt(node.number, 1) || !isText(node.mergedAt) || !Number.isFinite(Date.parse(node.mergedAt))) {
    throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'A merged PR reference had no usable number or merge time.');
  }
  return { number: node.number, merged_at: node.mergedAt };
}

function mergedSelection(candidates) {
  return [...new Map(candidates.map(pr => [pr.number, { number: pr.number, merged_at: pr.merged_at }])).values()]
    .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number);
}

// Native hierarchy and body mutations; each returns the raw status. Readback decides the outcome.
function lifecycleSnapshot(tree) {
  // Projection writes update the parent's timestamp in this same pass. The lifecycle
  // snapshot binds only the native state and membership that authorise this effect.
  return JSON.stringify([tree.issue.state, tree.descendants.map(child => [child.repository, child.number, child.state]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
}

// Finished-task tidy-up comes with governance (owner, INT-TK421-1511): wherever the merged version 2
// binding says governance is enabled, the reconciler unlinks finished tasks from their native parent
// and keeps the bound parent's open or closed state in step with its native tree. Governance off, an
// unread binding or a version 1 binding permits neither. The old keys (parent_lifecycle,
// detach_finished_children) are retired: read by nothing, whatever they say.
function tidyUpPermitted(binding) {
  return binding?.schema === SCHEMA.bindingV2 && binding.governance === 'enabled';
}

// Every task the reconciler detached stays on record in the parent's private sidecar (newest last),
// beside the catalogue entry that keeps it on the graph and in the decision history.
function recordDetached(doc, targets, at) {
  if (!targets.length) return;
  const list = Array.isArray(doc.private.detached_children) ? doc.private.detached_children : [];
  doc.private = { ...doc.private, detached_children: [...list, ...targets.map(target => ({ issue: target.issue, parent: target.parent, at }))] };
}
// Detaches per pass, so a first run over a long backlog spreads its writes over several passes.
const DETACH_PER_PASS = 25;
// Frozen at close: at most this many pages a pass (the #1540 plan 5.6).
const FREEZE_PER_PASS = 10;
// Reopened at most this many tasks a pass (INT-TK421-1673): a first run over old closes spreads its writes.
const CHILD_REOPEN_PER_PASS = 10;
// The longest row text a reopen notice quotes, and the most rows it lists.
const REOPEN_TEXT_MAX = 120;
const REOPEN_ROWS_LISTED = 20;

// The one comment a reopen posts on a task closed as completed with rows left (INT-TK421-1673), with the
// marker that keeps it to one comment per close. `rows` lists the rows left: for a task with rows set its
// rows not done, dropped or moved ({ id, slice, text }); else the page's unticked DONE WHEN checkbox rows
// that no merged PR settled whole ({ id, text }, Reconciler closedRowsLeft). Row text is the page's own,
// on one line, cut to REOPEN_TEXT_MAX, with no mention or markup that would ping someone or hide text.
function childReopenNotice({ issue, closedAt, rows, rowsSet = false }) {
  const plain = value => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim().replace(/@/g, '(at)').replace(/</g, '&lt;');
    return text.length > REOPEN_TEXT_MAX ? `${text.slice(0, REOPEN_TEXT_MAX - 3)}...` : text;
  };
  const listed = rows.slice(0, REOPEN_ROWS_LISTED).map(row => (rowsSet ? `- Row ${row.id} (${plain(row.slice)}): ${plain(row.text)}` : `- DONE WHEN row ${row.id ?? 'with no number of its own'}: ${plain(row.text)}`));
  const rest = rows.length - listed.length;
  if (rest > 0) listed.push(`- and ${rest} more row${rest === 1 ? '' : 's'} left`);
  const settle = rowsSet
    ? 'Settle each row with a Rows line in the pull request that builds it, or a record comment marking it dropped or moved; close the task as not planned only if the rest is dropped.'
    : 'Tick each row its merged pull requests delivered, or tick a row that moved with where it went (moved to #n); close the task as not planned only if the rest is dropped.';
  return [`<!-- toolkit-child-reopen:${issue}:${closedAt} -->`, 'Reopened by the programme sweep: this task closed as completed with rows still unticked.', '',
    ...listed, '', `${settle} Until every row is done, pull requests for it say \`Refs #${issue}\`, not \`Closes\`.`].join('\n');
}

class GitHubMutator {
  setIssueState(number, state, { binding, expected, fence }) {
    if (!tidyUpPermitted(binding) || number !== binding.parent_issue || binding.repository.toLowerCase() !== this.repository.toLowerCase()
      || !['open', 'closed'].includes(state)) throw new ProgrammeError('LIFECYCLE_REFUSED', 'No bound permission for this parent lifecycle write.');
    const closure = new (require('./issue-closure.cjs').IssueClosureGuard)({ transport: this.transport, repository: this.repository, deadlineMs: state === 'closed' ? 120000 : 30000 });
    const fresh = closure.tree(this.repository, number, closure.budget(), new Set(), { full: state === 'closed' });
    if (lifecycleSnapshot(fresh) !== expected) throw new ProgrammeError('LIFECYCLE_MOVED', 'Native parent or child state changed; re-plan before writing.');
    if (state === 'closed' && (!fresh.descendants.length || fresh.descendants.some(child => child.state !== 'closed'))
      || state === 'open' && !fresh.descendants.some(child => child.state === 'open')) throw new ProgrammeError('LIFECYCLE_REFUSED', 'Native child state does not permit this lifecycle write.');
    fence();
    this.mutations += 1;
    return this.transport.request('PATCH', `repos/${this.repository}/issues/${number}`, { state, ...(state === 'closed' ? { state_reason: 'completed' } : {}) });
  }

  constructor({ transport, repository }) {
    this.transport = transport;
    this.repository = repository;
    this.mutations = 0;
  }

  attach(parent, childId, replaceParent) {
    this.mutations += 1;
    return this.transport.request('POST', `repos/${this.repository}/issues/${parent}/sub_issues`, { sub_issue_id: childId, ...(replaceParent ? { replace_parent: true } : {}) });
  }

  // Unlink a finished task from its native parent: `DELETE /issues/{parent}/sub_issue` with the same
  // `sub_issue_id`. Only an enabled v2 binding permits it; the issue itself is never closed, edited or
  // deleted, both timelines show the removal, and attaching it again undoes it.
  detach(parent, childId, { binding }) {
    if (!tidyUpPermitted(binding) || binding.repository.toLowerCase() !== this.repository.toLowerCase()) throw new ProgrammeError('DETACH_REFUSED', 'No bound permission to detach finished tasks.');
    this.mutations += 1;
    return this.transport.request('DELETE', `repos/${this.repository}/issues/${parent}/sub_issue`, { sub_issue_id: childId });
  }

  // Exactly one anchor: { before_id } or { after_id } (GitHub answers 422 otherwise).
  reorder(parent, childId, anchor) {
    this.mutations += 1;
    return this.transport.request('PATCH', `repos/${this.repository}/issues/${parent}/sub_issues/priority`, { sub_issue_id: childId, ...anchor });
  }

  postComment(number, body) {
    this.mutations += 1;
    return this.transport.request('POST', `repos/${this.repository}/issues/${number}/comments`, { body });
  }

  editComment(id, body) {
    this.mutations += 1;
    return this.transport.request('PATCH', `repos/${this.repository}/issues/comments/${id}`, { body });
  }

  // The row painter's write; it reads every page it wrote back together.
  writeBody(number, body) {
    this.mutations += 1;
    return this.transport.request('PATCH', `repos/${this.repository}/issues/${number}`, { body });
  }

  // Draws a page or a PR description again for a pass, from the exact text `before`; an edit that came in between
  // is never left written over (programme-page-write.cjs replacePage says what it returns).
  replaceBody(number, before, next) {
    const transport = { graphql: (...args) => this.transport.graphql(...args),
      request: (method, ...args) => { if (method !== 'GET') this.mutations += 1; return this.transport.request(method, ...args); } };
    return require('./programme-page-write.cjs').replacePage({ transport, repository: this.repository, issue: number, before, next, pause: this.pause, stops: STOPS_PASS });
  }

  // Reopen a catalogued task closed as completed with rows left (INT-TK421-1673). Only an enabled v2
  // binding whose min_toolkit reads the intent permits it; the task's page and comments are never edited.
  reopenChild(number, { binding }) {
    if (!tidyUpPermitted(binding) || binding.repository.toLowerCase() !== this.repository.toLowerCase() || number === binding.parent_issue
      || !require('./programme-readers.cjs').readersReady(binding, require('./programme-readers.cjs').CHILD_REOPEN_READERS_SINCE)) throw new ProgrammeError('LIFECYCLE_REFUSED', 'No bound permission to reopen a task.');
    this.mutations += 1;
    return this.transport.request('PATCH', `repos/${this.repository}/issues/${number}`, { state: 'open' });
  }
}

// The moves that turn `current` (issue numbers in order) into `desired` for the members of `desired`.
// The longest run already in order stays put; every other member moves next to a neighbour, so a
// first attach (which appends) needs only a few moves. Issues outside `desired` keep their place.
function longestIncreasing(sequence) {
  const tails = [];
  const previous = new Array(sequence.length).fill(-1);
  for (let index = 0; index < sequence.length; index += 1) {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sequence[tails[middle]] < sequence[index]) low = middle + 1; else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1];
    tails[low] = index;
  }
  const result = [];
  for (let at = tails.length ? tails[tails.length - 1] : -1; at !== -1; at = previous[at]) result.unshift(sequence[at]);
  return result;
}

function orderMoves(current, desired) {
  const present = new Set(current);
  const target = desired.filter(number => present.has(number));
  const rank = new Map(target.map((number, index) => [number, index]));
  const kept = new Set(longestIncreasing(current.filter(number => rank.has(number)).map(number => rank.get(number))).map(index => target[index]));
  let lastKept = -1;
  target.forEach((number, index) => { if (kept.has(number)) lastKept = index; });
  const moves = [];
  for (let index = lastKept + 1; index < target.length; index += 1) moves.push({ issue: target[index], after: target[index - 1] });
  for (let index = lastKept - 1; index >= 0; index -= 1) if (!kept.has(target[index])) moves.push({ issue: target[index], before: target[index + 1] });
  return moves;
}

// True when `issue` sits directly before or after its anchor in `list` ({ number } entries).
function moveDone(list, move) {
  const at = list.findIndex(sub => sub.number === move.issue);
  if (at === -1) return false;
  return move.before !== undefined ? list[at + 1]?.number === move.before : list[at - 1]?.number === move.after;
}

function intentId(kind, target) {
  return sha256(JSON.stringify(canonical({ kind, target }))).slice(0, 16);
}

// Findings the reconciler reports but never fixes itself; each needs a controller decision. These are
// the reconcile source's attention findings (FINDING_CODES).
const ATTENTION = new Set(Object.keys(FINDING_CODES).filter(code => FINDING_CODES[code].source === 'reconcile'));

function inventoryCounts(inventory) {
  return Object.fromEntries(INVENTORY_CLASSES.map(name => [name, inventory.issues.filter(entry => entry.class === name).length]));
}

// The issue numbers the binding registers as programme parents; the first is the primary parent.
function registeredParents(binding) {
  return Array.isArray(binding.parents) && binding.parents.length ? binding.parents.map(entry => entry.issue) : [binding.parent_issue];
}
// Child fields the journal fold owns; apply re-folds them on the document it reads, never copies them.
const FOLD_FIELDS = ['gate', 'journals_seen', 'next_action'];
const CLOSE_FIELDS = ['lifecycle', 'completed_at', 'before_close', 'closed_by_sweep'];
// Source-watch uses the workflow token: plan-source-watch-pr-lifecycle.cjs records both spellings.
const GRAPH_BOTS = new Set(['dependabot[bot]', 'github-actions[bot]', 'app/github-actions']);
// The weekly timing refresh may use the owner's gh sign-in rather than an Actions token.
const GRAPH_GENERATED_BRANCH_PREFIX = 'toolkit/shard-timings-';
// A merge train pull request carries its members' work: it joins no task's PR history, PATH
// block or backfill, and is never a PR without a task; each member it carried stays its own
// task's PR. Its body's member table alone proves nothing: a PR is a carrier only where a member it
// names is in the same set and was really carried by it (issue-closure.cjs trainCarried).
function trainRows(body) {
  return require('./issue-closure.cjs').mergeTrainRows(body);
}
function carrierNumbers(items) {
  const { trainCarried } = require('./issue-closure.cjs');
  const byNumber = new Map();
  for (const item of items) if (item && !byNumber.has(item.number) || item?.train) byNumber.set(item.number, item);
  const carriers = new Set();
  for (const item of byNumber.values()) {
    const rows = item.train === undefined ? trainRows(item.body) : item.train;
    if (rows?.some(row => row.pr !== item.number && trainCarried(item, byNumber.get(row.pr), row.head))) carriers.add(item.number);
  }
  return carriers;
}
function withoutCarriers(items) {
  const carriers = carrierNumbers(items);
  return items.filter(item => !carriers.has(item.number));
}
// An automation branch the landing route never treats as task work (landing-route.cjs AUTOMATION_BRANCHES,
// such as the programme file update) is excluded the same way (#1467 row 102).
const excludedGraphPr = pr => Boolean(pr && (GRAPH_BOTS.has(pr.author) || pr.branch?.startsWith(GRAPH_GENERATED_BRANCH_PREFIX)
  || require('./landing-route.cjs').AUTOMATION_BRANCHES.some(pattern => pattern.test(String(pr.branch || '')))));

// What openPrRows needs beyond the open list, read once for a refresh pass or for `attention`: the
// evidence store's open pull requests (none when the binding names no separate GitHub store) and the
// check facts of the pull requests no task owns, twenty to a request. A read that fails leaves its
// part unread with the error's code, which holds or says so, and never reads as none.
// With the controller's own GitHub login unread the read counts as unread (ACCOUNT_UNREAD), so the
// landing and review findings it decides are held as they stand, never cleared (#1934). The board alone then reads
// its verdicts another way (OpenVerdicts byAuthor).
function readBoarding(reader, binding, open, now) {
  const account = reader.ownAccount();
  if (!account.known) throw new ProgrammeError('ACCOUNT_UNREAD', `Your GitHub login could not be read (${account.reason}), so no pull request's landing or review was judged.`);
  const read = reader.boardingFacts(open.filter(pr => !pr.draft).map(pr => pr.number), { required: binding.required_checks || [] });
  return { pulls: read.pulls, open, ...boardingOf(read, open, binding.required_checks || [], now,
    { repository: binding.repository, trainsOff: binding.task_prs?.merge_train === 'off', autoMerge: binding.task_prs?.auto_merge ?? null, askOwner: binding.task_prs?.ask_owner, account, judges: reader.judges, carries: reader.judges?.carries }) };
}

// The open pull requests' G2 verdicts the board reads (a PASS listing fixes is the builder's fix due, not
// the controller's merge due), for a pass or command that reads no other open-PR facts: a holder's
// reconcile, a single-task pass, `show --queue`. It is the open list and the same boarding read as
// readOpenPrFacts. { verdicts: [] } with no open pull request ready; { verdicts: null, unread: <code> }
// when a read failed, which never reads as none.
function readBoardVerdicts({ reader, binding, now }) {
  try {
    const open = reader.graphPullRequests('open', () => {});
    if (!open.some(pr => !pr.draft)) return { verdicts: [], unread: null, open };
    if (!reader.ownAccount().known) return { verdicts: openPrVerdicts().byAuthor(reader, binding, open), unread: null };
    const boarding = readBoarding(reader, binding, open, now);
    return { verdicts: boarding.verdicts || [], unread: null, boarding, open };
  } catch (error) {
    if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error;
    return { verdicts: null, unread: error.code, late: error.details?.timed_out === true };
  }
}

// What was read of the open pull requests, for the entries each task keeps of its own (programme-open-prs.cjs).
function openPrReads(binding, { openPrs = null, boardVerdicts = null, prCache }) {
  return new (require('./programme-open-prs.cjs').OpenPrReads)({ evaluate: pr => evaluateChecks({ ...pr, configured: binding.required_checks }), passed: (child, number) => ownPrSteps().passedPrs(child, jobsOf(child)).includes(number),
    boarding: (openPrs ?? boardVerdicts)?.boarding ?? null, open: openPrs ? null : boardVerdicts?.open, failed: ![undefined, null, 'ACCOUNT_UNREAD'].includes(openPrs?.boarding_unread ?? boardVerdicts?.unread), asks: binding.task_prs?.auto_merge !== 'after-gates', trainsOff: binding.task_prs?.merge_train === 'off' }).addAll(prCache);
}

// The verdicts a pass's board reads, the code of a verdict read that failed and whether main is red (null for not read): from the
// open-PR facts on a refresh pass (no boarding read, as no open pull request could be ready, reads as none) or from
// readBoardVerdicts on a pass that reads no other open-PR facts.
function boardVerdictsOf({ openPrs, boardVerdicts }) {
  const { boarding = null, authored = null } = openPrs ?? boardVerdicts ?? {}, unread = (openPrs ? openPrs.boarding_unread : boardVerdicts?.unread) || null;
  const verdicts = openPrs ? boarding?.verdicts ?? authored ?? (unread ? null : []) : boardVerdicts?.verdicts ?? null;
  return { verdicts, verdictsUnread: authored ? null : unread, mainRed: boarding && Boolean(boarding.main_red?.head) };
}

function readOpenPrFacts({ reader, binding, parent, docs, open, now }) {
  const facts = { store: [], store_unread: null, checks: new Map(), checks_unread: null, boarding: null, boarding_unread: null, authored: null };
  const attempt = (read, failed) => {
    try { read(); }
    catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; failed(error.code); }
  };
  const store = binding.store;
  if (store?.kind === 'github' && store.repository.toLowerCase() !== binding.repository.toLowerCase()) {
    attempt(() => { facts.store = reader.storePullRequests(store.repository); }, code => { facts.store = null; facts.store_unread = code; });
  }
  // Boarding: which open pull requests are ready and how each lands (merge alone, one train, join or
  // stack; each alone where merge trains are off), only when a pull request could be ready (one open
  // and not a draft).
  if (open.some(pr => !pr.draft)) attempt(() => { facts.boarding = readBoarding(reader, binding, open, now); }, code => { facts.boarding = null; facts.boarding_unread = code; });
  if (facts.boarding_unread === 'ACCOUNT_UNREAD') attempt(() => { facts.authored = openPrVerdicts().byAuthor(reader, binding, open); }, code => { facts.boarding_unread = code; });
  const unowned = open.length ? openPrRows({ open, parent, docs, now, account: reader.ownAccount() }).filter(row => !row.task && !row.elsewhere && !row.held).map(row => row.number) : [];
  if (unowned.length) {
    attempt(() => {
      for (const [number, pr] of reader.pullRequests(unowned)) {
        const { state, at_head } = evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: binding.required_checks });
        facts.checks.set(number, { state, head: at_head, failing: state === 'RED' ? requiredChecks().failingJobs(pr.contexts, binding.required_checks || []) : [] });
      }
    }, code => { facts.checks_unread = code; });
  }
  return facts;
}

// What the boarding read shows, under the owner's landing rule (landing-route.cjs, the rule `find`
// follows too): { inflight, main, route, ready: [{ number, head, code, detail }] }. `inflight` names the
// landing in flight ('train #N' for the newest open train, "main's required checks", which run after a
// merge, or '#N landing alone'), else null. Each ready pull request left waiting gets its finding:
// LAND_DUE with main free and nothing landing (one merges alone, two or more go as one train),
// TRAIN_BOARD_DUE while a train is open or main's checks run (it starts, joins or stacks a train), and
// none while a lone landing is in flight (it waits for that merge). Ready: open, not a draft, on the
// default branch, not a train, on no open train, its newest `Toolkit-G2:` verdict for its head (from an
// account that can write here) a PASS the round cap calls ready (review-cap.cjs landingReview, as `find`
// judges it: a fix owed in round 1 is FIX_DUE, rows owed the controller's step), its Agent UAT
// line there when its UAT line says OWNER_TEST_NEEDED, and every required check green at
// that head. A moved head has no verdict here, so a PASS carried over main merges is `find`'s to land. A lone landing: such
// a pull request (any review, any account's: main is shared) whose first hundred changed files hold
// version.json, with a required check still running at its head; another account's open train is one too.
// One controller per GitHub account (#1934): only pull requests `options.account` (own-account.cjs) opened
// (or a bot opened, as before) are judged ready, reviewed, moved or held on a train, from only that account's comments; another
// account's are counted in `others`, read-only, and with the account unknown none is ready (`unread` says
// why). Under an always-ask list the work that asks nobody and the work that asks the owner are each judged by themselves,
// so one never waits for the other's train; `route` and `main` are then the first plan's. Pure.
function boardingOf(read, open, required, now, options = {}) {
  const { repository = null, trainsOff = false, account } = options;
  const { OwnAccount } = require('./own-account.cjs');
  if (!(account instanceof OwnAccount)) throw new TypeError('boardingOf needs the controller\'s own account (own-account.cjs)');
  const { postedVerdicts, verdictHeads } = require('./g2-verdict.cjs');
  const { VERSION_FILE, FinishedPrs } = require('./programme-finished-prs.cjs');
  const { OwnerWaits, fileTiers } = require('./programme-owner-waits.cjs');
  const { mainCheckMayStart } = require('./issue-closure.cjs');
  const { TRAIN_CAP, ejectedAt, failedBoardings, landingPlans, theirLandings } = require('./landing-route.cjs');
  const branch = read.main.branch;
  // Our own pull requests (and bots', handled as before: own-account.cjs actsOn), each with only the comments
  // our account wrote; every other account's is named only.
  const openers = new Map(open.map(pr => [pr.number, pr.author ?? null]));
  const ours = number => account.actsOn({ author: openers.get(number) ?? null });
  const pulls = new Map([...read.pulls].filter(([number]) => ours(number)).map(([number, pr]) => [number, { ...pr, comments: account.ownComments(pr.comments) }]));
  const others = open.filter(pr => pr.state === 'OPEN' && !pr.draft && !ours(pr.number)).map(pr => pr.number).sort((a, b) => a - b);
  const accounts = { others: account.known ? others : [], unread: account.known ? null : account.reason };
  // A train is this repository's own pull request with the member table (a fork's never is, nor one whose
  // head repository is gone), as the merge-train finder reads it, and one our account opened: another
  // account's open train is never joined or stacked onto, only waited for as a landing in flight until it
  // lands or closes, whatever its checks say (owner decision D2 A, as find does). Once its body or our account's comment on it records a failed boarding (`failed`), it
  // is closed to joiners and the pull request it names boards nothing at that head (`ejected`: ready all the same, so it still holds its task's next build). With merge trains off there are none: each ready pull request merges alone.
  const here = String(repository || '').toLowerCase();
  const ownTrain = pr => (!here || (Boolean(pr.head_repo) && String(pr.head_repo).toLowerCase() === here)) && ours(pr.number);
  const trainPrs = trainsOff ? [] : open.filter(pr => (pr.train || []).length && ownTrain(pr)).sort((a, b) => a.number - b.number);
  const held = new Set(trainPrs.flatMap(pr => pr.train.map(row => row.pr)));
  const failed = new Map(trainPrs.map(pr => [pr.number, failedBoardings(pr.body, read.pulls.get(pr.number)?.comments || [], account).map(entry => ({ ...entry, train: pr.number }))]));
  const isTrain = number => trainPrs.some(train => train.number === number);
  // Another account's landing in flight (landing-route.cjs theirLandings, the rule find and build read):
  // its train that is not a draft, on any base.
  const theirs = trainsOff ? [] : theirLandings(open.filter(pr => (pr.train || []).length && (!here || String(pr.head_repo || '').toLowerCase() === here))
    .map(pr => ({ pr: pr.number, draft: pr.draft === true, ours: ours(pr.number) })));
  // Main's CI runs while a required check (every check when none is required) has a run not finished,
  // or has no run at main's head yet while that head is new (issue-closure.cjs mainCheckMayStart:
  // GitHub makes a push's check runs a little after it lands); after that, a check with no run on main
  // is not running. Only a run from a required check's own workflow file (the default branch's workflows
  // the same read gave, evaluateChecks) is its run, so a look-alike pass leaves a new head running.
  const mayStart = mainCheckMayStart(read.main.committed_at, Date.parse(now));
  const mainProducers = required.length && Array.isArray(read.main.workflows) ? governanceProtection().requiredCheckProducers(required, read.main.workflows) : null;
  const running = [...requiredChecks().checkResults(read.main.contexts, required.length ? required : null, mainProducers).values()]
    .some(check => check.running || (check.result === 'missing' && mayStart));
  // A check still running at a pull request's head; one with no run there yet does not count.
  const checksRunning = pr => [...requiredChecks().checkResults(pr.contexts, required.length ? required : null).values()].some(check => check.running);
  // Each open pull request's newest verdict at its current head (REVIEW_DUE, and FIX_DUE's verdict side).
  const reviewCap = require('./review-cap.cjs');
  const verdicts = openPrVerdicts().at(pulls, read, repository);
  // Every head a writer's verdict names on each open pull request, its current head or an older one
  // (REVIEW_DUE: a review was written for that head).
  const reviewed = [...pulls].flatMap(([number, pr]) => verdictHeads(pr.comments).map(head => ({ number, head }))).sort((a, b) => a.number - b.number);
  // Every verdict on each open pull request, as written, whatever head it names: a fix pushed after a FAIL moves the
  // head, and the turn-end owed check still has to know that the review failed (toolkit-owed-parked-gates.cjs).
  const posted = [...pulls].sort((a, b) => a[0] - b[0]).flatMap(([number, pr]) => postedVerdicts(pr.comments).map(entry => ({ number, ...entry })));
  // What each lacks to land, with `options.carries` (programme-owner-steps.cjs carryReader) also whether a review of an older head
  // still stands; the reader is given how many review rounds the pull request has had and the default branch's name.
  const thrownOut = (number, head) => ejectedAt([...failed.values()].flat(), number, head), scripts = { ...ownerScripts(), ...options.judges }, tiers = fileTiers(read, scripts.riskTier);
  const finished = new FinishedPrs(read, pulls, { branch, tiers, scripts, thrownOut, carries: options.carries ?? null, aside: number => isTrain(number) || held.has(number), rounds: pr => reviewCap.roundOf(pr.comments, '') - 1,
    readyAt: (number, pr, head) => openPrVerdicts().at([[number, { ...pr, head }]], read, repository)[0]?.state === 'ready' });
  // `stands`: those whose review of an older head still counts, so no review of their head is owed.
  const { moved, carried } = finished, stands = carried?.filter(entry => finished.standing(entry.number)) ?? null;
  // The open pull requests whose head is only a builder's save, as `<pr>:<head>`: no checks were asked for there.
  const saves = [...pulls].filter(([, pr]) => pr.save !== undefined).map(([number, pr]) => `${number}:${pr.head}`);
  // What each open pull request lacks to go with the others in a landing now, as the finder would say it: the board's step names it.
  const missing = [...[...pulls].filter(([number, pr]) => pr.base === branch && !isTrain(number)).map(([number]) => ({ number, what: finished.missing(number) })).filter(entry => entry.what), ...accounts.others.map(number => ({ number, what: 'account' }))];
  // `landable`: those finished, also one `find` lands by itself (it brings its version, or its review is on an older head).
  const green = pr => evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: required }).state === 'GREEN';
  const ready = [], ejected = [], landable = [];
  const lone = [...theirs];
  for (const [number, landing] of read.pulls) {
    if (theirs.includes(number) || landing.draft || landing.base !== branch || held.has(number) || isTrain(number)) continue;
    const alone = (landing.files || []).includes(VERSION_FILE);
    if (alone && checksRunning(landing)) lone.push(number);
    const pr = pulls.get(number);
    if (!pr) continue;
    // The round cap: only a PASS it calls ready lands (a fix owed is FIX_DUE, rows owed the controller's).
    const verdict = finished.standing(number);
    if (!verdict) continue;
    // An owner-test pull request lands only with its own Agent UAT: PASSED line, as `find` reads it.
    if (finished.missing(number) === 'agent') continue;
    if (!green(pr)) continue;
    const earlier = carried?.some(entry => entry.number === number), left = thrownOut(number, pr.head), entry = { number, head: pr.head, ...(left ? { ejected: { train: left.train, reason: left.reason } } : { tier: verdict.tier }) };
    if (!left) landable.push({ ...entry, earlier });
    if (!alone && !earlier) (left ? ejected : ready).push(entry);
  }
  ready.sort((a, b) => a.number - b.number);
  const owner = new OwnerWaits(read, required, green, scripts, tiers, options);
  const holds = trainPrs.map(train => finished.trainHold(train, open)).filter(Boolean), stuck = ({ number, members }) => (members.length ? holds.some(hold => hold.number === number && hold.sure) : pulls.has(number) && finished.stuck(number));
  const waits = trains => owner.waits(trains, landable)?.map(entry => (stuck(entry) ? { ...entry, stuck: true } : entry)) ?? null;
  const basis = '(a G2 PASS for its head, required checks green)';
  if (trainsOff) {
    // Merge trains off here: every ready pull request merges alone, after any lone landing in flight.
    const waiting = lone.length ? Math.min(...lone) : null;
    return { inflight: waiting ? `#${waiting} landing alone` : null, main: waiting ? 'lone' : running ? 'running' : 'free', route: waiting ? 'WAIT_FOR' : ready.length ? 'LAND_ALONE' : 'NONE',
      ready: waiting ? [] : ready.map(({ tier, ...entry }) => ({ ...entry, code: 'LAND_DUE', detail: `ready at ${shortSha(entry.head)} ${basis} with merge trains off here: it merges alone` })),
      owner_wait: waits([]), missing, verdicts, reviewed, posted, moved, carried: stands, saves, main_red: requiredChecks().mainRedOf(read.main, required), ...accounts };
  }
  const trains = trainPrs.map(pr => ({ pr: pr.number, branch: read.pulls.get(pr.number)?.branch || pr.branch || null, base: read.pulls.get(pr.number)?.base || branch,
    head: pr.head, aboard: pr.train.length, closed: failed.get(pr.number).length > 0 }));
  // Under an always-ask list a plan for each kind (landing-route.cjs landingPlans); a landing another account made in flight
  // holds both back, whatever our list says of it.
  const asking = owner.asking(trainPrs, [...ready, ...lone.filter(ours).map(number => ({ number, head: read.pulls.get(number).head }))]);
  const plans = landingPlans({ branch, mainRunning: running, lone, trains, ready: ready.map(entry => entry.number), maxMembers: TRAIN_CAP, asking, turn: owner.turn(trainPrs, asking, now) });
  const [plan] = plans;
  const inflight = trainPrs.length ? `train #${trainPrs[trainPrs.length - 1].number}` : plan.main === 'lone' ? `#${plan.wait_for} landing alone` : running ? 'main\'s required checks' : null;
  const dueOf = (plan, ready, inflight) => (plan.route === 'NONE' || plan.route === 'WAIT_FOR' ? [] : ready.map(entry => {
    const at = `ready at ${shortSha(entry.head)} ${basis}`;
    if (plan.main === 'free' && !plan.tip) {
      const others = ready.filter(other => other.number !== entry.number).map(other => `#${other.number}`);
      return { ...entry, code: 'LAND_DUE', detail: `${at} with main free and nothing landing: ${others.length ? `it and ${others.join(', ')} go as one train` : 'it merges alone'}` };
    }
    return { ...entry, code: 'TRAIN_BOARD_DUE', detail: `${at} while ${inflight} ${inflight.startsWith('train') ? 'is open' : 'run'}, and no train holds it` };
  }));
  // With both kinds ready each finding says which kind it is, so nobody boards the two together.
  const apart = asking && new Set(ready.map(entry => asking.has(entry.number))).size > 1;
  const due = !asking ? dueOf(plan, ready, inflight) : plans.flatMap(each => dueOf(each, ready.filter(entry => asking.has(entry.number) === each.asks), each.tip ? `train #${each.tip.pr}` : 'main\'s required checks')
    .map(entry => (apart ? { ...entry, apart, detail: `${entry.detail}; it asks ${each.asks ? 'the owner' : 'nobody'}, and the two kinds land apart` } : entry)));
  return { inflight, main: plan.main, route: plan.route, ready: due.map(({ tier, ...entry }) => entry), ejected, owner_wait: waits(trainPrs), holds, missing, verdicts, reviewed, posted,
    moved, carried: stands, saves, main_red: requiredChecks().mainRedOf(read.main, required), ...accounts };
}

// Whether a builder's READY head is still open work, so a review can be owed for it: it is the
// head of an open pull request in the repository (`openHeads`, linked to the task or not); else the task
// knows no PR (nothing to judge by); else the head's PR (taskPrHeads) is not finished; else, with the head
// on no PR the task knows (it moved on after the READY, or its entry was dropped), the task has a PR still
// open or draft. A PR is finished only when it has a record and every record of it (the tracked `pr`,
// refreshed each pass, and its `prs` entry, replaced only by a complete discovery) says MERGED or CLOSED,
// so a stale entry never hides a reopened PR. Without `openHeads` only the task's own PR facts are read.
// Pure.
function readyHeadOpen(doc, head, openHeads = null) {
  if (openHeads?.has(head)) return true;
  const { prs, headPr } = taskPrHeads(doc);
  if (!prs.size) return true;
  const records = [doc.pr, ...(Array.isArray(doc.prs) ? doc.prs : [])].filter(pr => isInt(pr?.number, 1));
  if (headPr.has(head)) {
    const own = records.filter(pr => pr.number === headPr.get(head));
    return !own.length || !own.every(pr => ['MERGED', 'CLOSED'].includes(pr.state));
  }
  return records.some(pr => ['OPEN', 'DRAFT'].includes(pr.state));
}

// The builder return a task still owes a review for, or null: its newest return from a G1 assignment
// (its role from the gate session record, or the live gate) at a head, not consumed REOPEN, with no G2
// assignment issued after that G1's (gate session order) and no verdict for the head in its state. A
// G2 assigned after it that is still the live gate, unbound (ASSIGNED) REVIEW_BIND_HOURS after it was
// issued, does not count: the reviewer parked with the builder was assigned but never sent its go-ahead
// (returned as `unbound`: { assignment, at }). Once it binds (ACTIVE) or ends, it counts again.
// Before those gate-order rules, the head must still be open work (readyHeadOpen); `openHeads` is the
// set of every open pull request's head in the repository, where the caller read it. `doc` is one job's document;
// reviewsDueOf reads every job of a task: [{ name, doc, due }], each with the name and document of the job that owes it.
const reviewsDueOf = (doc, ...facts) => jobsOf(doc).views().map(({ name, doc: view }) => ({ name, doc: view, due: reviewDueOf(view, ...facts) })).filter(entry => entry.due);
function reviewDueOf(doc, now = new Date().toISOString(), { openHeads = null } = {}) {
  const sessions = Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : [];
  const roleOf = assignment => sessions.find(entry => entry.assignment === assignment)?.role || (doc.gate?.assignment?.id === assignment ? doc.gate.assignment.role : null);
  const ret = [...(doc?.gate?.returns || [])].reverse().find(entry => isSha(entry.at_head) && roleOf(entry.assignment) === 'G1');
  if (!ret || (ret.consumed && ret.verdict === 'REOPEN')) return null;
  if (!readyHeadOpen(doc, ret.at_head, openHeads)) return null;
  if ((doc.review?.verdicts || []).some(verdict => verdict.head === ret.at_head)) return null;
  const at = sessions.findIndex(entry => entry.assignment === ret.assignment);
  const reviewer = at >= 0 ? sessions.slice(at + 1).some(entry => entry.role === 'G2')
    : doc.gate?.role === 'G2' && GATE_STATES.includes(doc.gate.state) && doc.gate.state !== 'RETIRED';
  if (!reviewer) return { head: ret.at_head, assignment: ret.assignment };
  const live = doc.gate?.role === 'G2' && doc.gate.state === 'ASSIGNED'
    ? sessions.find(entry => entry.assignment === doc.gate.assignment?.id && entry.role === 'G2') : null;
  const issued = Date.parse(live?.at);
  if (!live || !Number.isFinite(issued) || Date.parse(now) - issued < REVIEW_BIND_HOURS * 3600000) return null;
  return { head: ret.at_head, assignment: ret.assignment, unbound: { assignment: live.assignment, at: live.at } };
}

// The builder of every open pull request a task knows (its tracked `pr` and its PR history `prs`, so
// stacked PRs count while the tracked one is merged): the newest G1 assignment with a recorded session
// (`at`, when it was issued) of the job the pull request belongs to (TaskJobs forPr). A pull request more than one task holds is listed once, with the
// builder of the task whose build made it (`made`, makersOf; `how`: its options, #1808 row 296), else the newest of their builders (a tie: the lower task number). From the documents given: [{ issue, pr, session,
// at, made }], lowest PR first per task, for this computer's attention cache (FIX_DUE).
function prBuilders(parent, docs, how) {
  const makers = makersOf(parent, docs, how), all = (parent?.outcomes || []).flatMap(outcome => {
    const doc = docs.get(outcome.issue);
    if (!doc) return [];
    const open = [...new Set([doc.pr, ...(Array.isArray(doc.prs) ? doc.prs : [])].filter(pr => isInt(pr?.number, 1) && pr.state === 'OPEN').map(pr => pr.number))].sort((x, y) => x - y);
    return open.flatMap(pr => {
      const jobs = jobsOf(doc);
      const sessions = jobs.forPr(pr).private?.gate_sessions;
      const builder = (Array.isArray(sessions) ? [...sessions] : []).reverse().find(entry => entry.role === 'G1' && entry.session);
      return builder ? [{ issue: outcome.issue, pr, session: builder.session, at: builder.at, ...(makers.of(pr).some(({ issue }) => issue === outcome.issue) ? { made: true } : {}) }] : [];
    });
  });
  const newest = new Map();
  for (const entry of all) {
    const held = newest.get(entry.pr);
    const later = held ? Boolean(entry.made) - Boolean(held.made) || Date.parse(entry.at) - Date.parse(held.at) || held.issue - entry.issue : 1;
    if (later > 0) newest.set(entry.pr, entry);
  }
  return all.filter(entry => newest.get(entry.pr) === entry);
}

// The reader of a pull request body's UAT line (toolkit-auto-merge-eligible.cjs uatVerdict, the merge
// guard's own reader), returning its state, or null where Toolkit's scripts are not beside this skill (a
// portable copy): then BOARD_ROW_STALE's UAT check is skipped. Any other load failure throws.
function uatLineReader() {
  try { const { uatVerdict } = require('../../../repo/scripts/toolkit-auto-merge-eligible.cjs'); return body => uatVerdict(body).state; }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND' && String(error.message).includes('toolkit-auto-merge-eligible.cjs')) return null; throw error; }
}

// FIX_DUE's verdict side (row 10): the fix a task's builder owes, or null. The newest verdict at the
// task's pull request head (its verdict comment, else its state record) is a FAIL, or a PASS whose comment
// the round cap reads as a fix owed (boardingOf's `state` fix: round 1, Lows or Mediums above 0); the builder is the task's newest G1
// assignment with a recorded session. Returns { issue, pr, head, verdict, lows, mediums, at, builder:
// { assignment, host, session } }, where
// `at` is when the verdict was written (a fix message must come after it). Whether that builder is idle
// with no fix message since is read where the session facts are (the turn-end check).
function fixDueOf(task, verdicts = []) {
  const doc = task && { ...jobsOf(task).forPr(task.pr?.number), pr: task.pr };
  const head = doc?.pr?.head;
  if (!isSha(head) || !isInt(doc?.pr?.number, 1) || doc.pr.state !== 'OPEN') return null;
  const comment = verdicts.find(entry => entry.number === doc.pr.number && entry.head === head) || null;
  const recorded = [...(doc.review?.verdicts || [])].reverse().find(entry => entry.head === head) || null;
  const verdict = comment ? comment.verdict : recorded ? (recorded.verdict === 'FAILED' ? 'FAIL' : 'PASS') : null;
  const lows = comment ? comment.lows : null;
  const mediums = comment?.mediums ?? null;
  // A PASS owes its builder a fix only where the round cap says so (round 1 with findings); from round 2
  // its findings are rows, the controller's step (review-cap.cjs).
  if (!verdict || (verdict === 'PASS' && comment?.state !== 'fix')) return null;
  const sessions = Array.isArray(doc.private?.gate_sessions) ? doc.private.gate_sessions : [];
  const builder = [...sessions].reverse().find(entry => entry.role === 'G1' && entry.session) || null;
  return { issue: doc.issue, pr: doc.pr.number, head, verdict, lows, mediums, at: comment?.at || null,
    builder: builder ? { assignment: builder.assignment, host: builder.host, session: builder.session } : null };
}

// Toolkit's scripts that say what asks the owner (programme-owner-waits.cjs), each null only when it is not beside this
// skill (a portable copy); any other load failure throws.
function ownerScripts() {
  const beside = (name, load) => {
    try { return load(); }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND' && String(error.message).includes(name)) return null; throw error; }
  };
  return {
    eligible: beside('toolkit-auto-merge-eligible.cjs', () => require('../../../repo/scripts/toolkit-auto-merge-eligible.cjs')),
    riskTier: beside('toolkit-risk-tier.cjs', () => require('../../../repo/scripts/toolkit-risk-tier.cjs')),
    trainOwner: beside('toolkit-train-owner.cjs', () => require('../../../repo/scripts/toolkit-train-owner.cjs')),
  };
}

// The landing findings due now, read live from GitHub: the open pull requests, then the boarding read
// (boardingFacts) of the ones not drafts, judged by boardingOf. For the controller's turn-end check,
// which shows a ready pull request left waiting at the same turn end. Nothing is read past the open list
// when no pull request is open outside drafts. Where merge trains are off, each ready pull request
// merges alone. `open`, when given, is the open list already read (graphPullRequests), so a caller that
// needs it too reads it once. With `carries` (a carry reader), also `moved` and `carried`: the open pull requests whose
// head moved past their last passing review and need a delta review, or do not (boardingOf). `pulls` is what was read of each. Throws what the reads throw.
function landingDue({ reader, binding, now, open = null, carries = null }) {
  const listed = (open || reader.graphPullRequests('open', () => {})).filter(pr => pr.state === 'OPEN');
  const live = listed.filter(pr => !pr.draft).map(pr => pr.number);
  if (!live.length) return { inflight: null, main: 'free', route: 'NONE', ready: [], ...(carries ? { moved: [], carried: [] } : {}) };
  const required = binding.required_checks || [], read = reader.boardingFacts(live, { required, whole: false });
  const judge = how => Object.assign(boardingOf(read, listed, required, now, { repository: binding.repository, trainsOff: binding.task_prs?.merge_train === 'off', autoMerge: binding.task_prs?.auto_merge ?? null, askOwner: binding.task_prs?.ask_owner, account: reader.ownAccount(), judges: reader.judges, ...how }), { pulls: read.pulls });
  const told = new Map(), once = carries && ((from, to, how) => { const key = `${from}:${to}`; if (!told.has(key)) told.set(key, carries(from, to, how)); return told.get(key); });
  const due = judge({ carries: once });
  const green = new Set([...due.ready, ...(due.ejected || []), ...(due.owner_wait || [])].map(entry => entry.number));
  if (!green.size) return due;
  // Only now is every check read, in what is left of the caller's time: at the heads called green, at a lone landing's and at
  // main's. Where that fails the step says so, as the train finder it names reads them all before anything lands.
  let late = false;
  try { reader.wholeChecks(read, required, number => green.has(number) || read.pulls.get(number).files.includes(require('./programme-finished-prs.cjs').VERSION_FILE)); } catch (error) { if (!error.code) throw error; late = true; }
  const whole = judge({ carries: once });
  return { ...whole, late, ready: whole.ready.map(entry => (late ? { ...entry, detail: `${entry.detail}; checks started by hand could not be read, so the train finder decides` } : entry)) };
}

// The ready pull requests held on purpose: each LAND_DUE or TRAIN_BOARD_DUE the controller disposed with
// its reason, as { pr, head } at the head it was disposed at. The attention cache keeps them for the
// turn-end check, and a new build's check leaves them out of the ready list, until the head moves.
function heldLandings(parent) {
  return attentionEntries(parent).filter(entry => ['LAND_DUE', 'TRAIN_BOARD_DUE'].includes(entry.code) && entry.state === 'disposed'
    && Number.isSafeInteger(entry.issue) && entry.issue > 0 && /^[0-9a-f]{40}$/.test(String(entry.head || ''))).map(entry => ({ pr: entry.issue, head: entry.head }));
}

// The builds at work, by task: [{ issue, pr, since, fix, others }], ascending. A build is a live G1 gate of one of a
// task's jobs, so two slices at build are two, on a task whose lifecycle is not finished (DONE or RETIRED), whatever its
// catalogue class, as landing-route.cjs buildOf gives it; a G1 gate left live on a finished task builds nothing.
// `children` maps each task number to its document. The takeover and the attention cache's lanes part both read builds here.
function buildTasks(children) {
  const makers = new PullMakers(new Map([...children].map(([issue, doc]) => [issue, jobsOf(doc)])));
  return [...children].filter(([, doc]) => doc && !TERMINAL_LIFECYCLES.includes(doc.lifecycle))
    .flatMap(([issue, doc]) => jobsOf(doc).live().filter(({ doc: view }) => view.gate.role === 'G1').map(({ name, doc: view }) => require('./landing-route.cjs').buildOf(issue, view, makers.others(issue, name), jobsOf(doc).worked(name).build)))
    .sort((a, b) => a.issue - b.issue);
}

// The tasks each ready pull request belongs to (INT-TK1467-1: a ready PR holds only its own task's next build): the one whose builder made it
// (`makers(number)`), else those that track it (`tracked`: [{ issue, pr }]), else those its body claims
// (referencedIssues over the open list `open`: Refs, Closes and the like, or its PATH block). Returns each
// ready entry with `tasks`, ascending; a ready PR no task owns gets [] and holds no build.
function readyTasks(ready, { open, repository, tracked = [], makers = () => [] }) {
  const claims = [...referencedIssues(open, { repository })];
  const tasks = number => [makers(number), tracked.filter(task => task.pr === number), claims.filter(([, prs]) => prs.includes(number)).map(([issue]) => ({ issue }))].find(list => list.length) ?? [];
  return ready.map(entry => ({ ...entry, tasks: [...new Set(tasks(entry.number).map(({ issue }) => issue))].sort((a, b) => a - b) }));
}

// What a new G1 build waits on (landing-route.cjs buildRefusal), read live and never
// stored: the open list once, then landingDue's boarding read of the ones not drafts, so assign, the
// turn-end check and the sweep agree on what is ready. A ready pull request held on purpose at its head
// (heldLandings) is left out, as the turn-end check leaves it out.
// It also checks the pull request a fix round names (fixRoundPr). Throws what the reads throw.
class NewBuildReader {
  constructor({ reader, binding, now }) {
    if (!reader || !binding?.repository || !now) throw new TypeError('NewBuildReader needs a graph reader, the binding and the time');
    this.reader = reader;
    this.binding = binding;
    this.now = now;
  }

  openList() { return this.reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN'); }

  // The ready pull requests, each with its tasks (readyTasks): `children` maps each task number to its document.
  read({ parent, children }) {
    const open = this.openList();
    const due = landingDue({ reader: this.reader, binding: this.binding, now: this.now, open });
    const held = new Set(heldLandings(parent).map(entry => `${entry.pr}:${entry.head}`));
    const tracked = openDocs(parent, children).map(([issue, doc]) => ({ issue, pr: doc.pr?.number ?? null })), makers = makersOf(parent, children);
    return readyTasks([...(due.ready || []), ...(due.ejected || [])].filter(entry => !held.has(`${entry.number}:${entry.head}`)).map(({ number, head, ejected }) => ({ number, head, ...(ejected ? { ejected } : {}) })),
      { open, repository: this.binding.repository, tracked, makers: number => makers.of(number) });
  }

  // A fix round works on an open pull request of this repository (its head here, not a fork's), opened by
  // our own account (#1934: another account's pull request is never ours to build on), that the task tracks or that
  // claims it; anything else is refused, since a build named a fix round would pass a ready pull request.
  fixRoundPr({ issue, doc, number }) {
    const pr = this.openList().find(entry => entry.number === number);
    const here = this.binding.repository.toLowerCase();
    if (!pr) throw new ProgrammeError('USAGE', `--for-pr #${number} is not an open pull request here, so this is no fix round. Nothing was written: a fix round names its task's open PR; a new build starts without --for-pr.`);
    if (String(pr.head_repo || '').toLowerCase() !== here) throw new ProgrammeError('USAGE', `--for-pr #${number} comes from another repository's branch, so this is no fix round. Nothing was written.`);
    const alone = this.reader.ownAccount().leftAlone(pr);
    if (alone) throw new ProgrammeError('USAGE', `--for-pr #${number} is no fix round of ours: ${alone}. Nothing was written.`);
    const claimed = (referencedIssues([pr], { repository: this.binding.repository }).get(issue) || []).includes(number);
    if (doc?.pr?.number !== number && !claimed) throw new ProgrammeError('USAGE', `--for-pr #${number} is not #${issue}'s pull request (the task does not track it and its body names no Refs or Closes #${issue}), so this is no fix round. Nothing was written.`);
    return pr;
  }
}

// One row per open pull request, with the owner the records name and the finding owed, if any. Pure.
// Owner, first match: a task in progress that the pull request claims (referencedIssues: its own Refs,
// Closes and the like, or its PATH block) or that tracks it, a claimed task no document shows yet
// included; the controller, while the finding below is acknowledged and not past due; else none. A bare
// mention, a task's free-text next action and a queued task own nothing: each has let a pull request
// hang. Finding (`code`), only where no task owns it: red at its head, else open PR_UNOWNED_HOURS or
// more (an unread open time counts as old), and a bot's pull request (isBot, not a dependency
// update) at once (BOT_PR_OPEN). A dependency update that auto-merge is not landing (`binding`, the merged
// programme file, gives dependencyPolicy: { auto_merge, ready }) at once while Dependabot is off, else once it has
// stayed un-armed DEPENDENCY_ARM_HOURS (DEPENDENCY_PR_OWNER); only when `ready` (readersReady), else it
// goes by age as before. An un-armed read (`auto_merge` false) counts; an unread one (null) never does.
// Check results not known keep a red finding already open at that head.
// The evidence store has no tasks and no checks, so its rows go by age alone.
// A review notice (reviewNotice) belongs to the task whose open row names it (`notices`, trackedNotices), and owes
// BOT_PR_OPEN when none does, whatever its checks say; where the pages were not read its open finding stands as it is.
// The dependency bots, whose pull requests a governed repository's dependency auto-merge workflow lands by itself.
const DEPENDENCY_BOTS = new Set(['dependabot[bot]', 'app/dependabot', 'renovate[bot]']);
// The dependency workflow arms a pull request within minutes of it opening; one still un-armed this long
// after is waiting for the owner.
const DEPENDENCY_ARM_HOURS = 1;
function dependencyUpdate(pr) { return DEPENDENCY_BOTS.has(String(pr?.author || '').toLowerCase()); }
// A bot's pull requests and review notices, and which open task tracks each notice.
function reviewNotices() {
  return require('./programme-review-notices.cjs');
}
const trackedNotices = ({ open, parent, docs, issues }) => reviewNotices().noticeTasks({ open, outcomes: parent.outcomes, issues, finished: outcome => isFinished(outcome, docs.get(outcome.issue) || null), rowsOf: body => rowsReader().closureRows.open(body) });
// What the merged programme file says about dependency updates, for openPrRows: anything but
// patch-minor is off, as the dependency workflow reads it.
function dependencyPolicy(binding) {
  return { auto_merge: binding?.dependency_updates?.auto_merge === 'patch-minor' ? 'patch-minor' : 'off', ready: newReadersReady(binding) };
}
// Another account's pull request (`account`, own-account.cjs, #1934) is only named: it claims no task
// and owes no finding (`elsewhere` true); with no account given, every one is read. While the account is unknown
// a person's pull request keeps only the claims on record, and one no task owns decides no finding (`held` true:
// diffOpenPrs holds its open finding, so a pass that cannot tell whose it is never raises or clears one).
function openPrRows({ open = [], storeOpen = [], parent, docs, checks = new Map(), now, binding = null, account = null, notices = new Map() }) {
  const time = Date.parse(now);
  const dependency = binding ? dependencyPolicy(binding) : null;
  const claims = referencedIssues(open, { repository: parent.repository, account, recorded: recordedOn(issue => docs.get(issue)) });
  const findings = new Map(openFindings(parent.attention).map(entry => [entry.id, entry]));
  const row = (where, pr) => {
    const scope = where === 'repo' && account ? account.claims(pr) : 'all';
    if (scope === 'none') return require('./own-account.cjs').unclaimedRow(where, pr, account, scope);
    const tasks = where === 'store' ? [] : parent.outcomes.filter(outcome => docs.get(outcome.issue)?.pr?.number === pr.number || claims.get(outcome.issue)?.includes(pr.number));
    const notice = where === 'repo' && reviewNotices().reviewNotice(pr);
    const task = tasks.find(outcome => statusText(outcome, docs.get(outcome.issue)) === 'IN PROGRESS')
      || tasks.find(outcome => !docs.get(outcome.issue) && !isFinished(outcome, null))
      || (notice && notices.get(pr.number) ? parent.outcomes.find(outcome => outcome.issue === notices.get(pr.number)) : null) || null;
    if (scope === 'recorded' && !task) return require('./own-account.cjs').unclaimedRow(where, pr, account, scope);
    const facts = where === 'store' || task ? null : checks.get(pr.number) || null;
    const head = facts?.head || pr.head_sha || null;
    const known = Boolean(facts) && facts.state !== 'UNKNOWN';
    const idOf = code => findingId('reconcile', code, pr.number, code === 'PR_RED_UNOWNED' ? head : null, where === 'store' ? 'store' : null);
    const red = where === 'repo' && !task && !notice && (known ? facts.state === 'RED' : findings.has(idOf('PR_RED_UNOWNED')));
    const opened = Date.parse(pr.created_at || '');
    const old = !Number.isFinite(opened) || time - opened >= PR_UNOWNED_HOURS * HOUR_MS;
    const bot = where === 'repo' && reviewNotices().isBot(pr) && !dependencyUpdate(pr);
    const waits = where === 'repo' && dependency?.ready === true && dependencyUpdate(pr) && pr.auto_merge === false
      && (dependency.auto_merge !== 'patch-minor' || !Number.isFinite(opened) || time - opened >= DEPENDENCY_ARM_HOURS * HOUR_MS);
    const unread = notice && !task && !notices.has(pr.number) && !findings.has(idOf('BOT_PR_OPEN'));
    const code = task || unread ? null : red ? 'PR_RED_UNOWNED' : bot ? 'BOT_PR_OPEN' : waits ? 'DEPENDENCY_PR_OWNER' : old ? 'PR_UNOWNED' : null;
    const finding = code ? findings.get(idOf(code)) || null : null;
    const acked = finding?.state === 'acknowledged' && !ackOverdue(finding, time);
    return { where, number: pr.number, title: pr.title || '', draft: pr.draft === true, opened_at: pr.created_at || null,
      task: task?.issue ?? null, owner: task ? `#${task.issue}` : acked ? 'controller' : 'none',
      next: task ? docs.get(task.issue)?.next_action ?? 'not read yet' : acked ? parent.private?.attention_notes?.[finding.id] ?? null
        : finding ? `flagged ${finding.id}` : unread ? 'a review notice: flagged by the next sweep unless an open task row names it' : code ? 'flagged by the next sweep' : `flagged after ${new Date(opened + PR_UNOWNED_HOURS * HOUR_MS).toISOString()}`,
      ...(acked ? { due: finding.due ?? null } : {}),
      red, failing: facts?.failing || [], code, ...(notice ? { notice } : {}), head: code === 'PR_RED_UNOWNED' ? head : null };
  };
  return [...open.map(pr => row('repo', pr)), ...storeOpen.map(pr => row('store', pr))];
}

function graphPr(pr, repository) {
  const repo = pr.repository?.nameWithOwner || pr.base?.repo?.full_name;
  if (!isInt(pr.number,1) || repo?.toLowerCase() !== repository.toLowerCase()) return null;
  const merged = pr.merged === true || Boolean(pr.merged_at);
  const state = merged ? 'MERGED' : String(pr.state || '').toUpperCase();
  if (!['OPEN','CLOSED','DRAFT'].includes(state) && !merged) return null;
  const mergeSha = pr.mergeCommit?.oid || pr.merge_commit_sha || null;
  if (mergeSha !== null && !isSha(mergeSha)) return null;
  if (merged && !Number.isFinite(Date.parse(pr.mergedAt || pr.merged_at))) return null;
  const head = typeof pr.head === 'string' ? pr.head : pr.head?.sha || pr.headRefOid || pr.head_sha || null;
  // Who opened it, as REST (`user.login`) or GraphQL (`author`, an App as Bot) names it, so the task
  // claims read only the controller's own pull requests (referencedIssues).
  const author = pr.user?.login || (pr.author?.login ? `${pr.author.login}${pr.author.__typename === 'Bot' ? '[bot]' : ''}` : null);
  return {number:pr.number, state:state === 'DRAFT' ? 'OPEN' : state, merge_sha:merged ? mergeSha : null, ...(author ? { author } : {}),
    merged_at:pr.mergedAt || pr.merged_at || null, head, train:pr.train === undefined ? trainRows(pr.body) : pr.train,
    ...(typeof pr.title === 'string' && pr.title.trim() ? { title: pr.title.trim() } : {}),
    ...(typeof pr.body === 'string' ? { body: pr.body } : {})};
}

function prHistory(entries) {
  const unique = new Map(entries.map(pr => [pr.number,pr]));
  const rank = {OPEN:0,MERGED:1,CLOSED:2};
  return [...unique.values()].sort((a,b) => rank[a.state]-rank[b.state]
    || (a.state === 'MERGED' ? Date.parse(b.merged_at)-Date.parse(a.merged_at) : 0) || b.number-a.number)
    .map(({number,state,merge_sha}) => ({number,state,merge_sha}));
}

// Only refresh uses this transformation, from a complete issue observation in its own pass.
function copyIssueLifecycle(doc, issue) {
  const next = clone(doc);
  const closedLifecycle = String(issue.state_reason || '').toUpperCase() === 'COMPLETED' ? 'DONE' : 'RETIRED';
  if (issue.state === 'closed' && (doc.closed_by_sweep || !TERMINAL_LIFECYCLES.includes(doc.lifecycle))) {
    if (!doc.closed_by_sweep) next.before_close = doc.lifecycle;
    next.lifecycle = closedLifecycle;
    next.completed_at = issue.closed_at;
    next.closed_by_sweep = true;
  } else if (issue.state === 'open' && doc.closed_by_sweep === true) {
    next.lifecycle = doc.before_close || 'ACTIVE';
    delete next.before_close;
    delete next.closed_by_sweep;
    delete next.completed_at;
  }
  if (!next.completed_at && issue.state === 'closed' && TERMINAL_LIFECYCLES.includes(next.lifecycle)) next.completed_at = issue.closed_at;
  return next;
}

function checkLifecycleObservation(observed, fresh) {
  if (observed?.complete !== true || fresh?.complete !== true || observed.id !== fresh.id || fresh.is_pull_request
    || observed.state !== fresh.state || observed.closed_at !== fresh.closed_at || observed.state_reason !== fresh.state_reason) {
    throw new ProgrammeError('GRAPH_FACT_STALE', 'Issue lifecycle changed after observation; refresh again.');
  }
}

const EFFECT_TEXT = {
  move_rows: effect => (effect.refused ? `Leave #${effect.target.issue}'s full page as it is: ${effect.refused}` : `Move ${effect.rows} finished row(s) off #${effect.target.issue}'s full page into a comment on it, read back before any row leaves the page`),
  freeze_page: effect => `Freeze the closed task page #${effect.target.issue}: write it whole with its RECORD part and the mark, its present page saved first`,
  reopen_child: effect => `Reopen #${effect.target.issue}, closed as completed with rows still unticked, and name them in one comment`,
  set_parent_state: effect => `${effect.target.state === 'open' ? 'Reopen' : 'Complete'} the programme parent #${effect.target.issue} from every native descendant's state`,
  post_parent_repair: effect => `Report the repaired parent closure on #${effect.target.issue}`,
  create_state: effect => `Create the state document for #${effect.target.issue}`,
  update_state: effect => `Update the state document for #${effect.target.issue} (${effect.fields.join(', ')})${(effect.landed || []).map(entry => `; retire ${entry.assignment}, whose PR #${entry.pr} merged on a PASS`).join('')}${effect.met ? `; take out what is met: ${effect.met.map(text => `"${cutText(publicText(text), 120)}"`).join('; ')}` : ''}`,
  copy_child_lifecycle: effect => `Copy the observed issue lifecycle for #${effect.target.issue}`,
  add_native_children: effect => `Add ${effect.outcomes.length} observed native task(s) to #${effect.target.issue}'s catalogue`,
  record_visibility: effect => `Record the repository's visibility (${effect.fact.value}) on #${effect.target.issue}`,
  record_governance_on: effect => `Record when governance was turned on (${effect.fact.at}) on #${effect.target.issue}`,
  advance_pr_watermark: effect => `Record the complete PR scan on #${effect.target.issue}`,
  advance_closing_scan: effect => `Record closing scan progress on #${effect.target.issue}`,
  post_closing_backstop: effect => `Append the closing comment to ${effect.target.kind} #${effect.target.issue}`,
  attach: effect => `Attach #${effect.target.issue} under #${effect.target.parent}`,
  detach: effect => `Detach finished #${effect.target.issue} from under #${effect.target.parent} (the task stays in the catalogue)`,
  reparent: effect => `Move #${effect.target.issue} from under ${typeof effect.from === 'number' ? `#${effect.from}` : effect.from} to under #${effect.target.parent}`,
  reorder: effect => `Move #${effect.target.issue} ${effect.target.before !== undefined ? `before #${effect.target.before}` : `after #${effect.target.after}`} under #${effect.target.parent}`,
  replace_block: effect => (effect.relay ? `Lay out #${effect.target.issue}'s page in the fixed order (PATH, TASK, PLAN, PR GRAPH, AGENT CONTEXT, then the hand-written text); its hand-written text moves, and a copy of the page is saved first`
    : effect.state === false ? `Update the ${staleParts(effect)} in #${effect.target.issue}'s body` : `${effect.insert ? 'Add' : effect.move ? 'Move' : 'Update'} the state block in #${effect.target.issue}'s body`),
  replace_pr_nav: effect => `Write the PATH block at the top of PR #${effect.target.pr}`,
  update_attention: effect => `Update the attention findings on #${effect.target.issue} (${effect.line} after this pass)`,
  release_update: effect => `Run the release data update${effect.ids.length === 1 ? '' : 's'} ${effect.ids.join(', ')} on #${effect.target.issue}'s state document, once, and record it`,
  post_index_comment: effect => effect.target.directory ? `Move #${effect.target.issue}'s comment topics into index pages` : `Move #${effect.target.issue}'s "${effect.label || effect.target.tag || OTHER_COMMENTS}" comment trace (${effect.lines.length} link(s)) into a new index comment`,
  post_archive_comment: effect => (/^note-/.test(String(effect.target.key)) ? `Move the notes marked under \`## Archive\` off #${effect.target.issue}'s page into a verified comment` : `Archive programme content from #${effect.target.issue} in a verified comment`),
  edit_archive_comment: effect => `Update a registered programme archive comment on #${effect.target.issue}`,
};

// The parts of a body a block effect rewrites when its state block is already current. The
// programme page has no DECISIONS block: its decisions sit in AGENT CONTEXT, and an old block goes.
function staleParts(effect) {
  const decisions = effect.stale?.parent ? 'AGENT CONTEXT block' : 'DECISIONS block';
  const names = [['trace', effect.stale?.parent ? 'AGENT CONTEXT block (the old DECISIONS block goes)' : decisions], ['nav', 'parent and task links'], ['current', 'CURRENT summary']].filter(([key]) => effect.stale?.[key]).map(([, name]) => name);
  if (!names.length) return decisions;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function describeEffect(effect) {
  const base = EFFECT_TEXT[effect.kind](effect);
  const move = effect.replacement;
  const followed = move ? `${base}; follow ${move.selected_state === 'OPEN' ? 'open' : 'merged'} PR #${move.selected} in place of ${move.from_state === 'CLOSED' ? 'closed unmerged' : 'merged'} PR #${move.from}, the newer PR that claims the task` : base;
  const recorded = effect.record ? `${followed}; record open PR #${effect.record.selected} (branch ${effect.record.branch}), the one PR that claims the task, and move a PLANNED task to ACTIVE` : followed;
  const text = effect.follow ? `${recorded}; follow the PR head from ${shortSha(effect.follow.from)} to ${shortSha(effect.follow.to)}, with no gate return, review or UAT bound to it` : recorded;
  return effect.backfill ? `${text}; select merged PR #${effect.backfill.selected} from ${effect.backfill.candidates.map(pr => `#${pr.number} (${pr.merged_at})`).join(', ')}. ${effect.backfill.reason}` : text;
}

// The facts about the repository (an effect's `fact`) a full pass keeps in the parent's private part: where each is
// kept, and whether the stored one already says what this pass read.
const RECORDED_FACTS = Object.freeze({
  record_visibility: { key: 'visibility', stands: (stored, fact) => stored?.value === fact.value },
  record_governance_on: { key: 'governance_on', stands: (stored, fact) => Date.parse(stored?.at) >= Date.parse(fact.at) },
});
const RECORD_KINDS = Object.keys(RECORDED_FACTS);

// What a hold on an issue stops for the rest of a pass: its body, its links, or everything.
function holdScope(kind) {
  if (kind === 'post_closing_backstop') return 'closing';
  if (kind === 'set_parent_state' || kind === 'post_parent_repair' || kind === 'reopen_child') return 'lifecycle';
  if (['replace_block', 'post_index_comment', 'post_archive_comment', 'edit_archive_comment', 'freeze_page'].includes(kind)) return 'body';
  if (kind === 'replace_pr_nav') return 'pr';
  if (kind === 'attach' || kind === 'reparent' || kind === 'detach' || kind === 'reorder') return 'links';
  return 'all';
}

// One reconcile pass: bind, observe, recover, diff, plan and (with apply) run each effect.
// Reads, for one pass or one read-only command, what the board's status rule needs beyond the stored
// documents (boardFacts): one clock, fixed when the reader is made, and each needed task's journal time
// (journalsNeeded), kept by issue and assignment so a later read in the same pass reuses it. Journals a
// pass already read (Reconciler.readJournals) are taken as they are; the rest come in one batched store
// read (StateStore.journalTimes).
class BoardFactsReader {
  constructor({ store, now, verdicts = null, verdictsUnread = null, mainRed = null, owedMerged = null, folders = undefined }) {
    const at = Date.parse(String(now ?? ''));
    if (!Number.isFinite(at)) throw new ProgrammeError('USAGE', 'A board read needs the time it is read at.');
    // `folders` is a map from a caller that judges one picture of the board more than once (journalTimes `read`).
    Object.assign(this, { store, now: at, verdicts, verdictsUnread, mainRed, owedMerged, folders });
    this.times = new Map();
    // The checkpoint each of those journals holds (journalTimes `saved`), for a takeover's report.
    this.saved = new Map();
  }

  // Journals a pass read (issue -> { files }): only the live assignment's files are read in full there,
  // so an assignment is taken when every one of its files was read; one that failed is left to the
  // store read.
  seed(journals) {
    for (const [issue, read] of journals || []) {
      const groups = new Map();
      for (const file of read?.files || []) {
        if (!file.doc && !file.error) continue;
        groups.set(file.assignment, [...(groups.get(file.assignment) || []), file]);
      }
      for (const [assignment, files] of groups) {
        if (files.some(file => file.error)) continue;
        const times = files.map(file => Date.parse(String(file.doc?.volatile?.written_at ?? ''))).filter(Number.isFinite);
        this.times.set(`${issue}:${assignment}`, times.length ? new Date(Math.max(...times)).toISOString() : null);
      }
    }
    return this;
  }

  // The board facts for `docs` (issue -> child document).
  facts(parent, docs) {
    const needed = parent.outcomes.map(outcome => ({ issue: outcome.issue, assignments: journalsNeeded(outcome, docs.get(outcome.issue)) })).filter(entry => entry.assignments.length);
    const missing = needed.flatMap(({ issue, assignments }) => assignments.map(assignment => ({ issue, assignment }))).filter(entry => !this.times.has(`${entry.issue}:${entry.assignment}`));
    if (missing.length) for (const [key, at] of this.store.journalTimes(missing, this.saved, this.folders)) this.times.set(key, at);
    const journals = new Map(needed.map(({ issue, assignments }) => [issue, new Map(assignments.map(id => [id, this.times.get(`${issue}:${id}`) ?? null]))]));
    return boardFacts(parent, docs, { now: this.now, journals, verdicts: this.verdicts, verdictsUnread: this.verdictsUnread, mainRed: this.mainRed, owedMerged: this.owedMerged });
  }
}

class Reconciler {
  // The accepted known limits on task `number`'s page that do not hold (programme-child-rows.cjs
  // openLimits), their records checked against the comments this pass read of the task; each counts as an
  // open row. `closed`: a closed task whose comments this pass did not read is judged by its page's own
  // text, so an unread thread never raises a closed task; an open task's unread thread holds none of its
  // limits, so a task never reads ready to close on a record nobody read.
  openLimitsOf(number, body, observed, { closed = false } = {}) {
    const comments = observed?.comments?.get(number);
    return childRows().openLimits(body, { issue: number, repository: this.binding.repository, prefix: this.binding.record_prefix, comments: Array.isArray(comments) ? comments : closed ? undefined : [], seen: observed?.comments });
  }

  diffParentLifecycle(parent, observed, effects, findings, holds) {
    if (!tidyUpPermitted(this.binding)) return;
    const number = parent.parent_issue;
    try {
      const tree = this.reader.nativeChildState(number);
      observed.lifecycle = tree;
      const open = tree.descendants.some(child => child.state === 'open');
      if (tree.issue.state === 'closed' && open) {
        const events = this.reader.issueEvents(number);
        let closed = null;
        for (const event of events) { if (event.event === 'closed') closed = event; else if (event.event === 'reopened') closed = null; }
        if (!closed) throw new Error('The latest unmatched closure event is unavailable.');
        const marker = `<!-- toolkit-parent-repair:${number}:${closed.id} -->`;
        const source = closed.commit_id ? `Closing commit: ${closed.commit_id}.` : 'Closing source unavailable.';
        const body = `${marker}\nReopened the programme parent because native descendants remain open. Closure event ${closed.id}, actor ${closed.actor?.login || 'unavailable'}, time ${closed.created_at}. ${source}`;
        const repair = { issue: number, marker, body };
        effects.push({ kind: 'set_parent_state', target: { issue: number, state: 'open', expected: lifecycleSnapshot(tree), repair } });
        effects.push({ kind: 'post_parent_repair', target: repair });
        findings.push({ code: 'PARENT_CLOSED_INCOMPLETE', issue: number, detail: 'The parent closed while native descendants remain open; governance being on permits repair.' });
      } else if (tree.issue.state === 'open' && tree.descendants.length && !open
        // Every catalogued task must be finished too: one that is not a native child (it could not
        // attach, or was detached) is not in the tree.
        && !unfinishedOutcomes(parent, number => this.planContext?.children.get(number)?.doc || null, number => observed.issues.get(number)).length) {
        const closure = new (require('./issue-closure.cjs').IssueClosureGuard)({ transport: this.reader.transport, repository: this.binding.repository, deadlineMs: 120000 });
        const full = closure.tree(this.binding.repository, number, closure.budget(), new Set(), { full: true });
        observed.lifecycle = full;
        if (full.issue.state !== 'open' || !full.descendants.length || full.descendants.some(child => child.state !== 'closed')) throw new Error('Full native child walk changed the completion decision.');
        effects.push({ kind: 'set_parent_state', target: { issue: number, state: 'closed', expected: lifecycleSnapshot(full) } });
      }
      // A flag intent is recorded before reopening, so interrupted repair never loses its notice.
      for (const pending of parent.pending_effects.filter(effect => effect.kind === 'post_parent_repair')) {
        if (!effects.some(effect => effect.kind === pending.kind && effect.target.marker === pending.target.marker)
          && !this.reader.comments(number).some(comment => comment.body.includes(pending.target.marker))) effects.push({ kind: pending.kind, target: pending.target });
      }
    } catch {
      holds.push({ code: 'PARENT_LIFECYCLE_UNKNOWN', target: `#${number}`, scope: 'lifecycle', detail: 'Native child state or closure events could not be read completely; no parent lifecycle change.' });
    }
  }

  // `frozenReadersSince` is the first release that reads frozen pages (programme-freeze.cjs
  // FROZEN_READERS_SINCE): pages are frozen only once the binding's min_toolkit is at or above it.
  constructor({ store, reader, mutator, binding, writer = null, toolkitVersion = null, threshold = DEFAULT_THRESHOLD, now = null, refreshFacts = false, pass = null, readCache = null, frozenReadersSince = undefined, releaseUpdates = RELEASE_UPDATES, pageWriter = 'refresh', cloud = false, rowMoves = null, chatSigns = null }) {
    // Which page writer this pass is (pageWriteDecision): the computer's refresh, the cloud sweep or the nightly audit.
    if (!['refresh', 'sweep', 'audit'].includes(pageWriter)) throw new ProgrammeError('USAGE', `A pass is the refresh, sweep or audit page writer, not ${pageWriter}.`);
    this.pageWriter = pageWriter;
    // Whether this pass is the cloud sweep, set by its caller from the run's environment and never
    // guessed from the signed-in login (archiveTurn).
    this.cloud = cloud === true;
    // The release data updates this copy runs (runReleaseUpdates).
    this.releaseUpdates = releaseUpdates;
    this.rowMoves = rowMoves; // programme-moved-rows.cjs SweepMoves
    this.chatSigns = chatSigns; // programme-chat-signs.cjs ChatSigns, or null where no gate chat runs (the cloud sweep)
    this.frozenReadersSince = frozenReadersSince === undefined ? freezer().FROZEN_READERS_SINCE : frozenReadersSince;
    this.store = store;
    // The clock attention findings are dated by (the store's clock dates only its own commits).
    this.now = now || (() => new Date().toISOString());
    this.pass = pass || new RefreshBudget();
    this.planning = false;
    // A reconciler built only for its settings has no reader to wrap.
    this.reader = reader === null || typeof reader !== 'object' ? reader : new Proxy(reader, { get: (target, key) => {
      const member = target[key];
      return typeof member !== 'function' ? member : (...args) => {
        if (this.planning) this.pass.planning();
        return member.apply(target, args);
      };
    } });
    this.mutator = mutator;
    this.binding = binding;
    this.writer = writer;
    this.toolkitVersion = toolkitVersion;
    this.threshold = Math.min(threshold, DEFAULT_THRESHOLD);
    this.refreshFacts = refreshFacts;
    // Only a refresh that owns the pass lock brings one. Without it every read goes to GitHub.
    this.readCache = readCache;
    this.closing = reader?.transport ? new (require('./closing-comments.cjs').ClosingComments)({
      transport:reader.transport, repository:binding.repository, pass:this.pass, screenSecrets }) : null;
  }

  loadParent(parentOverride) {
    if (parentOverride) return { doc: assertValid('parent', parentOverride), sha: null, override: true };
    return this.store.read('parent', this.binding.parent_issue);
  }

  // What a pass reads from GitHub. A full pass reads every task and an issue-scoped pass one task.
  // A queued pass (refresh with `queued`) first reads the whole graph: the parent's lists, every
  // sub-issue list, the issues changed since its predecessor started, the open tracked PRs, the
  // parent's comments, the PR lists and links, and the closing scan. Then it reads the tasks in its
  // scope one at a time in queue order while `queued.canRead()` allows. A task outside the scope
  // keeps its stored document, as every other task does on an issue-scoped pass.
  observe(parent, children, only, queued = null) {
    let outcomes = parent.outcomes.filter(outcome => !only || outcome.issue === only);
    const issues = new Map();
    // On a full pass the parent's own sub-issue list carries the issue facts of every native direct
    // child, so those children need no read of their own. Anything the list does not show
    // completely, as an issue under this parent, is read singly as before.
    const rows = new Map();
    let parentRows = null;
    const read = number => {
      if (!issues.has(number)) issues.set(number, rows.get(number) || this.reader.issue(number));
      const issue=issues.get(number);
      if (this.refreshFacts && issue && issue.complete !== true) throw new ProgrammeError('GH_FAILED',`Issue ${number} was not read completely; no lifecycle observation is usable.`);
      return issue;
    };
    if (read(parent.parent_issue) && !only && typeof this.reader.subIssueRows === 'function') {
      parentRows = this.reader.subIssueRows(parent.parent_issue);
      for (const row of parentRows) {
        if (row.facts?.complete === true && !row.facts.is_pull_request && row.facts.parent === parent.parent_issue) rows.set(row.number, row.facts);
      }
    }
    const cache = this.refreshFacts && !only ? this.readCache : null;
    cache?.beginPass();
    const listedRows = rows.size;
    const sweep = queued ? this.queuedReads(parent, children, outcomes, rows, issues, queued, cache) : null;
    const all = outcomes;
    // A queued pass observes only the tasks it read; the graph reads above cover the rest.
    if (sweep) outcomes = sweep.read.map(number => all.find(outcome => outcome.issue === number));
    if (sweep) this.sweepRead = sweep.read.length;
    // Every task the lists showed keeps its current facts on the parent page, read or not.
    if (sweep) for (const [number, facts] of rows) if (!issues.has(number)) issues.set(number, facts);
    for (const outcome of outcomes) read(outcome.issue);
    const parents = new Set([parent.parent_issue, ...all.map(outcome => outcome.parent).filter(Boolean),
      ...(this.refreshFacts && !only ? (sweep ? [...sweep.lists.keys()] : all.map(outcome => outcome.issue)) : [])]);
    for (const number of parents) if (!sweep?.lists.has(number)) read(number);
    // An issue that reports no sub-issues has no list to read.
    const subIssues = new Map([...parents].filter(number => sweep?.lists.has(number) || issues.get(number)).map(number => [number,
      sweep?.lists.has(number) ? sweep.lists.get(number)
        : number === parent.parent_issue && parentRows ? parentRows.map(row => ({ number: row.number, id: row.id }))
          : issues.get(number).sub_issues_total === 0 ? [] : this.reader.subIssues(number)]));
    const additions = [];
    if (this.refreshFacts && !only) {
      const known = new Set([parent.parent_issue,...parent.outcomes.map(outcome => outcome.issue)]);
      for (const [nativeParent, subs] of subIssues) for (const sub of subs) {
        if (nativeParent !== parent.parent_issue && registeredParents(this.binding).includes(nativeParent)) continue;
        if (known.has(sub.number) || registeredParents(this.binding).includes(sub.number)) continue;
        if (nativeParent !== parent.parent_issue && !parent.outcomes.some(outcome => outcome.issue === nativeParent)) continue;
        const issue = read(sub.number);
        if (!issue || issue.is_pull_request || issue.parent !== nativeParent) continue;
        known.add(sub.number);
        const outcome = newOutcome({ issue: sub.number, parent: nativeParent });
        additions.push(outcome); outcomes.push(outcome);
      }
    }
    const blockedBy = new Map(sweep ? sweep.blockedBy : []);
    const prs = new Map();
    const prCache = sweep ? sweep.prCache : new Map();
    const readPr = number => {
      if (!prCache.has(number)) prCache.set(number, this.reader.pullRequest(number));
      return prCache.get(number);
    };
    for (const outcome of outcomes) {
      const issue = issues.get(outcome.issue);
      if (issue?.blocked_by_total > 0 && !blockedBy.has(outcome.issue)) blockedBy.set(outcome.issue, this.reader.blockedBy(outcome.issue));
      const doc = children.get(outcome.issue)?.doc;
      const number = sweep?.tracked.has(outcome.issue) ? sweep.tracked.get(outcome.issue)
        : doc?.pr?.number || (!isFinished(outcome, doc) && doc?.candidate?.branch ? this.reader.pullRequestForBranch(doc.candidate.branch) : null);
      if (number) prs.set(outcome.issue, readPr(number));
    }
    const scoped = sweep ? new Set(outcomes.map(outcome => outcome.issue)) : null;
    const prGraph = this.refreshFacts ? this.discoverGraph(parent, sweep ? [...all, ...additions] : outcomes, children, prs, prCache, readPr, scoped, sweep?.graph, issues) : null;
    const discovery = prGraph ? prGraph.discovery : this.discoverMerged(outcomes.filter(outcome => backfillEligible(outcome, children.get(outcome.issue)?.doc)), prs, prCache, readPr);
    const journals = new Map(sweep ? sweep.journals : []);
    for (const outcome of outcomes) {
      const doc = children.get(outcome.issue)?.doc;
      if (!journals.has(outcome.issue) && doc && hasJournals(doc)) journals.set(outcome.issue, this.readJournals(doc));
    }
    // Every open PR that names a catalogued task gets the links block (its status shows on the task page only), so the open
    // list is read on every pass that plans page writes.
    const openList = prGraph ? prGraph.openListed : this.reader.openPullRequests();
    const references = prGraph ? prGraph.openReferences : referencedIssues(openList, { repository: this.binding.repository, account: this.reader.ownAccount(), recorded: recordedOn(issue => children.get(issue)?.doc) });
    // What holds a detach: as `references`, but with the login unread any person's open pull request naming a task holds it (as the apply checks).
    const detachHolds = this.reader.ownAccount().known ? references : referencedIssues(openList, { repository: this.binding.repository, account: this.reader.ownAccount(), recorded: () => true });
    this.readDrafts(openList, references, prCache);
    // When each open PR last changed; a row from an older cache has none and counts as moving.
    const prUpdated = new Map(openList.map(pr => [pr.number, pr.updated_at || null]));
    const comments = new Map([parent.parent_issue, ...outcomes.map(outcome => outcome.issue)].filter(number => issues.get(number)).map(number => [number,
      sweep?.comments.has(number) ? sweep.comments.get(number)
        : number === parent.parent_issue ? this.discussion(number, issues.get(number), cache)
          // An issue that reports no comments has no list to read.
          : issues.get(number).comments === 0 ? [] : this.reader.comments(number)]));
    if (cache) {
      cache.counts.rows = listedRows;
      if (sweep) Object.assign(cache.counts, sweep.counts);
    }
    // Even an issue-scoped pass reads every NOW task's comments: whether a blocking task is still (stillness) reads them.
    for (const outcome of parent.outcomes) {
      if (!comments.has(outcome.issue) && graphClass(outcome, children.get(outcome.issue)?.doc) === 'NOW') comments.set(outcome.issue, this.reader.comments(outcome.issue));
    }
    const prPages = new Map(sweep ? sweep.prPages : []);
    for (const pr of prs.values()) if (pr && ['OPEN', 'DRAFT'].includes(pr.state) && !prPages.has(pr.number)) prPages.set(pr.number, this.reader.issue(pr.number));
    for (const outcome of outcomes) for (const number of references.get(outcome.issue) || []) {
      if (!prPages.has(number)) prPages.set(number, this.reader.issue(number));
    }
    const closing = sweep ? sweep.closing : this.refreshFacts && !only ? this.closing.scan(parent,prGraph,this.now,excludedGraphPr) : null;
    const openPrs = sweep ? sweep.openPrs : this.refreshFacts && !only ? this.openPrFacts(parent, children, prGraph) : null;
    // A pass that reads no open-PR facts (a holder's reconcile, a single-task pass) still redraws the
    // whole parent board, so it reads the G2 verdicts the board's cells need (G2 L1 on PR 1733, round 3).
    const boardVerdicts = openPrs ? null : readBoardVerdicts({ reader: this.reader, binding: this.binding, now: this.now() });
    const rowStates = this.rowFacts(parent, children, outcomes, prGraph, comments);
    const titles = sweep ? sweep.titles : this.unreadTitles(parent.outcomes, issues);
    if (closing && !sweep) this.pass.planning();
    this.pass.phaseAt('planning');
    return { issues, subIssues, blockedBy, prs, outcomes, journals, references, detachHolds, comments, prPages, prUpdated, discovery, additions, prGraph, closing, openPrs, boardVerdicts, prCache, rowStates, titles,
      ...(sweep ? { sweep: { ...sweep.result, scoped } } : {}) };
  }

  // The reads of a queued pass. Every graph read comes first and is bounded; the tasks follow one
  // at a time, each read in full or not at all, so a stop never leaves half a task observed.
  queuedReads(parent, children, outcomes, rows, issues, queued, cache) {
    const stored = number => children.get(number)?.doc || null;
    const all = outcomes.map(outcome => outcome.issue), tasks = new Set(all);
    // Every native list under the parent, breadth first, so nested tasks get their facts free.
    const lists = new Map();
    const walk = [...new Set(outcomes.map(outcome => outcome.parent).filter(number => number && number !== parent.parent_issue))];
    for (const outcome of outcomes) if (rows.get(outcome.issue)?.sub_issues_total) walk.push(outcome.issue);
    for (let at = 0; at < walk.length; at += 1) {
      const number = walk[at];
      if (lists.has(number)) continue;
      const list = this.reader.subIssueRows(number);
      lists.set(number, list.map(row => ({ number: row.number, id: row.id })));
      for (const row of list) {
        if (row.facts?.complete !== true || row.facts.is_pull_request || row.facts.parent !== number) continue;
        rows.set(row.number, row.facts);
        if (tasks.has(row.number) && row.facts.sub_issues_total && !walk.includes(row.number)) walk.push(row.number);
      }
    }
    // The issues and PRs GitHub changed since the predecessor started (none to compare on a first pass).
    const changed = queued.since ? this.reader.changedSince(queued.since) : { issues: new Set(), prs: [], complete: true };
    const prChanged = new Set(changed.prs.map(pr => pr.number));
    const named = referencedIssues(changed.prs, { repository: this.binding.repository });
    // A blocked task is read when anything it waits on may have moved, so its UNBLOCKED is raised within
    // one pass, never left to its rotation turn: a `task #n` or `owner #n` blocker whose issue changed (an
    // owner record is a comment on #n), a `pr #n` blocker whose PR changed, and a `toolkit x.y.z` blocker on
    // every pass (the pass reads the version anyway).
    const { blockerWait } = require('./programme-blockers.cjs');
    const blockerMoved = number => blockerRecheckDue(outcomes.find(outcome => outcome.issue === number), stored(number))
      && stored(number).blockers.map(blockerWait).some(wait => wait && (['task', 'owner'].includes(wait.kind) ? changed.issues.has(wait.target) : wait.kind === 'pr' ? prChanged.has(wait.target) : wait.kind === 'toolkit'));
    const touched = number => {
      const doc = stored(number);
      return changed.issues.has(number) || (named.get(number) || []).length > 0
        || [doc?.pr?.number, ...(doc?.prs || []).map(pr => pr.number)].some(pr => pr && prChanged.has(pr)) || blockerMoved(number);
    };
    // A page drawn from another revision than the stored one: a controller write leaves no trace
    // on GitHub, so the revision drawn on the page is the evidence. A frozen page is never drawn
    // again, so its revision is no reason to read it.
    const drifted = number => {
      if (!rows.has(number) || !stored(number) || frozenTask(rows.get(number), stored(number)) || frozenPage(rows.get(number), findStateBlock(rows.get(number).body || '').block)) return false;
      const match = /State revision (\d+) \(issue-\d+\.json\)/.exec(rows.get(number).body || '');
      return !match || Number(match[1]) !== stored(number).revision;
    };
    // Open tracked PRs and the drafts a task kept, twenty to a request: a task whose PR state, head or checks moved is read.
    const open = outcomes.filter(outcome => ['OPEN', 'DRAFT'].includes(stored(outcome.issue)?.pr?.state) && stored(outcome.issue).pr.number);
    const kept = [...open.map(outcome => stored(outcome.issue).pr.number), ...all.flatMap(number => (stored(number)?.private?.open_prs || []).filter(entry => entry.draft).map(entry => entry.pr))], prCache = kept.length ? this.reader.pullRequests(kept) : new Map();
    const checksMoved = number => {
      const doc = stored(number);
      const pr = prCache.get(doc?.pr?.number);
      if (!pr) return false;
      const checks = evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: this.binding.required_checks });
      return pr.state !== doc.pr.state || pr.head !== doc.pr.head || checks.state !== doc.pr.checks?.state;
    };
    const detachedFinished = number => TERMINAL_LIFECYCLES.includes(stored(number)?.lifecycle)
      && isFinished(outcomes.find(outcome => outcome.issue === number), stored(number))
      && !hasUnfinishedDescendant(parent, number, stored, () => null);
    // The accounts the pass before had no request for are asked for before anything else, and their tasks are read first.
    const { UnreadAccounts } = require('./programme-unread-accounts.cjs');
    this.accounts = new UnreadAccounts({ parent, writers: this.reader.writers, tasksOf: number => (tasks.has(number) ? [number] : all.filter(issue => [stored(issue)?.pr, ...(stored(issue)?.prs || []), ...(graph.links.get(issue)?.history || [])].some(pr => pr?.number === number))) });
    const first = this.accounts.first().filter(number => tasks.has(number));
    const share = new Set(all.filter(number => number % ROTATION_PASSES === queued.pass % ROTATION_PASSES));
    const reasons = [
      all.filter(number => stored(number)?.pending_effects?.length),
      all.filter(number => jobsOf(stored(number)).live().length),
      // No document yet, or no complete facts from a list: nothing shows whether it changed. A
      // finished task taken off the native list is the exception: its reopen shows as a change.
      all.filter(number => !stored(number) || !rows.has(number) && !detachedFinished(number)),
      // Changed tasks newest change first (the list is read oldest first), then those changed through a PR.
      [...new Set([...[...(changed.order || changed.issues)].reverse().filter(number => tasks.has(number)), ...all.filter(touched)])], all.filter(drifted), all.filter(checksMoved),
      (queued.queue || []).filter(number => tasks.has(number)),
      // A task waiting for sign-off, so its cell's owed merged-PR test is read on every pass (owedMergedOf).
      all.filter(number => signOffCandidate(outcomes.find(outcome => outcome.issue === number), stored(number))),
    ];
    // Without a saved queue (a first pass) every task is in scope; otherwise this pass's rotation share.
    const order = [...new Set([...first, ...reasons.flat(), ...(queued.since ? all.filter(number => share.has(number)) : all)])];
    const urgent = new Set([...first, ...reasons.flat()]);
    this.sweepOrder = order;
    const discussion = this.discussion(parent.parent_issue, issues.get(parent.parent_issue), cache);
    const graph = this.listGraph(parent, outcomes, recordedOn(stored));
    const openPrs = this.openPrFacts(parent, children, graph);
    // A task whose kept entries of its open pull requests moved is read this pass too, after the others with a reason.
    const openReads = openPrReads(this.binding, { openPrs, prCache }), moves = all.filter(number => stored(number) && openReads.note(stored(number)) !== stored(number));
    for (const number of moves) urgent.add(number);
    order.splice(0, order.length, ...new Set([...urgent, ...order]));
    const closing = this.closing.scan(parent, graph, this.now, excludedGraphPr);
    const titles = this.unreadTitles(outcomes, rows);
    this.pass.planning();
    this.pass.phaseAt('planning');
    const read = [], failed = [];
    const primed = { blockedBy: new Map(), tracked: new Map(), journals: new Map(), comments: new Map([[parent.parent_issue, discussion]]), prPages: new Map() };
    // A task with a reason to read (a change, an intent, a gate, no facts yet, a page drawn from
    // another revision or never drawn, a queued one) is likely to need its page drawn this pass, so its
    // page is budgeted. So is, on a pass with no changed list (the first, or the nightly audit), a task
    // whose issue moved since the last pass started, or every task when that start is unknown: the
    // pass cannot tell what moved, and a page it reads but cannot draw waits for its rotation turn. A
    // read with no reason (its rotation turn, or the audit's re-read of a quiet task that draw on write
    // keeps drawn) rarely needs its page, so it reads within the cap without one; nor does a finished
    // task taken off the native list (its page is frozen, and its reopen shows as a change).
    const moved = number => !queued.since && rows.has(number)
      && (!queued.movedSince || !(Date.parse(rows.get(number).updated_at) <= Date.parse(queued.movedSince)));
    let pages = 0;
    this.pausedBy = null;
    // Reading ahead: the next TASK_FACTS_PER_READ tasks in order are read in a few batched requests
    // (issue facts, comments and blockers; their pull requests, tracked and older closed ones; their
    // journal listings) in place of several single reads each. What a batch leaves out is read singly
    // below, as before, and a task is still observed only once every read of it has succeeded.
    const journaled = number => Boolean(stored(number) && hasJournals(stored(number)));
    const listedPrs = new Set([...graph.openListed, ...graph.closedListed].map(pr => pr.number));
    // The older closed pull requests discoverGraph confirms one by one: saved, and neither listed nor linked this pass.
    const priorPrs = number => (stored(number)?.prs || []).filter(pr => pr.state !== 'OPEN' && !listedPrs.has(pr.number)
      && !(graph.links.get(number)?.history || []).some(item => item.number === pr.number)).map(pr => pr.number);
    const ahead = { facts: new Map(), prs: new Map(), journals: new Map(), done: new Set() };
    const soft = readBatch => {
      try { return readBatch(); }
      catch (error) { if (!error.code || STOPS_PASS.has(error.code) || ['GH_AUTH', 'PASS_STOPPED'].includes(error.code)) throw error; return null; }
    };
    // A read ahead's whole cost is known before it starts: one facts request, one per twenty pull
    // requests and one per twenty journal folders (`fixed`), and the page-backs it is allowed.
    const nextBatch = at => {
      const next = order.slice(at, at + TASK_FACTS_PER_READ).filter(number => !ahead.done.has(number));
      const prs = [...new Set(next.flatMap(number => [stored(number)?.pr?.number, ...priorPrs(number)]).filter(pr => pr && !prCache.has(pr)))];
      const folders = next.filter(journaled);
      return { next, prs, folders, fixed: 1 + Math.ceil(prs.length / 20) + Math.ceil(folders.length / JOURNAL_FOLDERS_PER_READ) };
    };
    const readAhead = ({ next, prs, folders, pageBacks }) => {
      for (const number of next) ahead.done.add(number);
      if (typeof this.reader.taskFacts === 'function') for (const [number, entry] of soft(() => this.reader.taskFacts(next, { pageBacks })) || []) ahead.facts.set(number, entry);
      if (prs.length && typeof this.reader.pullRequests === 'function') for (const [pr, facts] of soft(() => this.reader.pullRequests(prs, { rest: false })) || []) ahead.prs.set(pr, facts);
      for (let start = 0; start < folders.length && typeof this.store.journalListings === 'function'; start += JOURNAL_FOLDERS_PER_READ) {
        for (const [number, files] of soft(() => this.store.journalListings(folders.slice(start, start + JOURNAL_FOLDERS_PER_READ))) || []) ahead.journals.set(number, files);
      }
    };
    for (const [at, number] of order.entries()) {
      const needsPage = urgent.has(number) || moved(number);
      if (!queued.canRead(pages, needsPage)) { this.pausedBy = queued.pausedBy?.() || null; break; }
      const doc = stored(number);
      const outcome = outcomes.find(entry => entry.issue === number);
      try {
        // A read ahead starts only when its whole cost fits above the reserve with this task's own reads
        // and the pages budgeted so far (a request refused at the reserve would stop the pass and lose
        // its reads), with as many page-backs as still fit. Otherwise this task reads singly, as before.
        if (!ahead.done.has(number)) {
          const batch = nextBatch(at);
          let pageBacks = READ_AHEAD_PAGE_BACKS;
          while (pageBacks >= 0 && !queued.canRead(pages, needsPage, batch.fixed + pageBacks)) pageBacks -= 1;
          if (pageBacks >= 0) readAhead({ ...batch, pageBacks });
        }
        const fetched = ahead.facts.get(number);
        const issue = rows.get(number) || fetched?.issue || this.reader.issue(number);
        if (this.refreshFacts && issue && issue.complete !== true) throw new ProgrammeError('GH_FAILED', `Issue ${number} was not read completely.`);
        const blockers = issue?.blocked_by_total > 0 ? fetched?.blockedBy || this.reader.blockedBy(number) : null;
        const tracked = doc?.pr?.number || (!isFinished(outcome, doc) && doc?.candidate?.branch ? this.reader.pullRequestForBranch(doc.candidate.branch) : null);
        const pr = tracked ? (prCache.has(tracked) ? prCache.get(tracked) : ahead.prs.has(tracked) ? ahead.prs.get(tracked) : this.reader.pullRequest(tracked)) : null;
        const journals = journaled(number) ? this.readJournals(doc, ahead.journals.get(number) || null) : null;
        const list = !issue ? null : issue.comments === 0 ? [] : fetched?.comments || this.reader.comments(number);
        const prPages = new Map();
        for (const page of [pr && ['OPEN', 'DRAFT'].includes(pr.state) ? pr.number : null, ...(graph.openReferences.get(number) || [])]) {
          if (page && !prPages.has(page)) prPages.set(page, this.reader.issue(page));
        }
        // The task is observed only once every read of it has succeeded.
        if (issue) { rows.set(number, issue); issues.set(number, issue); }
        if (blockers) primed.blockedBy.set(number, blockers);
        primed.tracked.set(number, tracked || null);
        if (tracked) prCache.set(tracked, pr);
        for (const prior of priorPrs(number)) if (ahead.prs.has(prior) && !prCache.has(prior)) prCache.set(prior, ahead.prs.get(prior));
        if (journals) primed.journals.set(number, journals);
        if (list) primed.comments.set(number, list);
        for (const [page, facts] of prPages) primed.prPages.set(page, facts);
        read.push(number);
        if (needsPage) pages += 1;
      } catch (error) {
        if (!error.code || STOPS_PASS.has(error.code) || ['GH_AUTH', 'PASS_STOPPED'].includes(error.code)) throw error;
        failed.push(number);
      }
    }
    // Planning still reads after the task loop (the repository's visibility, the handover folder, PR
    // bodies: ten to twenty on the live programme). A pass that holds few page budgets (the audit of a quiet board)
    // reads right up to its reserve, and a request refused there stops the pass in planning and loses
    // every read, so those reads may spend part of the reserve (endTaskReads).
    queued.endTaskReads?.();
    const left = order.filter(number => !read.includes(number) && !failed.includes(number));
    this.accounts.came(read, !left.length && !failed.length);
    return { lists, graph, openPrs, closing, titles, read, prCache, ...primed,
      counts: { reused: all.length - read.length, reread: read.filter(number => !urgent.has(number)).length },
      result: { order, read, failed, left, changedComplete: changed.complete, changedCursor: changed.complete ? null : changed.cursor || null,
        why: Object.fromEntries(['intents', 'gates', 'unverified', 'changed', 'drifted', 'checks', 'queued'].map((name, at) => [name, reasons[at].length])) } };
  }

  // The open drafts a task names that no read of this pass holds yet, twenty to a request. One that cannot be read keeps what was known.
  readDrafts(open, references, prCache) {
    const named = new Set([...references.values()].flat()), numbers = open.filter(pr => pr.draft && named.has(pr.number) && !prCache.has(pr.number)).map(pr => pr.number);
    if (!numbers.length || typeof this.reader.pullRequests !== 'function') return;
    try { for (const [number, pr] of this.reader.pullRequests(numbers)) prCache.set(number, pr); }
    catch (error) { if (!error.code || STOPS_PASS.has(error.code) || ['GH_AUTH', 'PASS_STOPPED'].includes(error.code)) throw error; }
  }

  // The open-pull-request facts of a refresh pass, read against the stored documents: the store's list,
  // and the checks of the pull requests no task owns (none when the open list was not read in full).
  openPrFacts(parent, children, graph) {
    const docs = new Map([...children].map(([number, entry]) => [number, entry.doc]));
    return readOpenPrFacts({ reader: this.reader, binding: this.binding, parent, docs, open: graph.openComplete ? graph.openListed : [], now: this.now() });
  }

  // The PR lists and every task's links, for the queued pass's discovery. The per-task reads of the
  // graph (a confirmed merge, an older PR) happen later, only for the tasks read. `recorded` (recordedOn): the claims an unread login keeps.
  listGraph(parent, outcomes, recorded) {
    let requests = 0;
    let pages = 0;
    const budget = DISCOVERY_BASE + Math.ceil(outcomes.length / 20);
    const spend = () => { if (requests >= budget) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', `PR discovery reached its ${budget}-request budget.`); requests++; };
    // List pages are counted apart: only the pass's own request budget stops them.
    const page = () => { pages++; };
    const watermark = parent.private?.graph_pr_watermark || null;
    const scanStarted = this.now();
    const list = status => {
      try { return { list: this.reader.graphPullRequests(status, page, status === 'closed' ? watermark : null), complete: true }; }
      catch (error) { if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return { list: [], complete: false }; }
    };
    const open = list('open');
    const closed = list('closed');
    const all = outcomes.map(outcome => outcome.issue);
    const links = new Map();
    for (let start = 0; start < all.length; start += 20) {
      const batch = all.slice(start, start + 20);
      try { for (const [number, link] of this.reader.issuePullRequestLinks(batch, spend)) links.set(number, link); }
      catch (error) { if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; }
    }
    return { openListed: open.list, openComplete: open.complete, closedListed: closed.list, closedComplete: closed.complete,
      openReferences: referencedIssues(open.list, { repository: this.binding.repository, account: this.reader.ownAccount(), recorded }), links, requests, pages, watermark, scanStarted };
  }

  // The parent's comments. With a copy from an earlier pass only the comments changed since its
  // bookmark are requested and laid over it. The result is used only when it accounts for exactly
  // the number of comments the issue itself reports, leaving out any posted after that issue read;
  // otherwise, and without a copy, every page is read.
  discussion(number, issue, cache) {
    if (!cache || typeof this.reader.commentsChanged !== 'function') return this.reader.comments(number);
    const since = cache.since();
    if (since && isInt(issue.comments) && Number.isFinite(Date.parse(issue.updated_at))) {
      const changed = this.reader.commentsChanged(number, since);
      const merged = require('./programme-read-cache.cjs').mergeComments(cache.discussion.comments, changed.comments);
      const later = merged.filter(comment => Date.parse(comment.created_at) > Date.parse(issue.updated_at)).length;
      if (merged.length - later === issue.comments) {
        const bookmark = changed.newest && Date.parse(changed.newest) > Date.parse(cache.discussion.bookmark) ? changed.newest : cache.discussion.bookmark;
        cache.setDiscussion(merged, bookmark);
        cache.counts.bookmark = 'used';
        return this.reader.writers.bind(merged, number);
      }
    }
    const full = this.reader.commentsChanged(number);
    cache.setDiscussion(full.comments, full.newest);
    cache.counts.bookmark = 'full';
    return full.comments;
  }

  // A queued pass brings its lists and links already read (`pre`) and reads per task only for the
  // tasks in `scoped`; a task outside it adds its known PRs to the linked set and nothing else.
  discoverGraph(parent, outcomes, children, prs, prCache, readPr, scoped = null, pre = null, issues = new Map()) {
    const discovery = new Map(); const histories = new Map();
    // Each PR's title as this pass read it, for the PR GRAPH only: titles are never saved in state.
    const titles = new Map();
    const noteTitle = pr => { if (pr?.title) titles.set(pr.number, pr.title); };
    const selectedPrs = new Map();
    // Take the boundary before any PR list read, never at planning completion: a close during
    // this scan must remain eligible on the next one.
    const scanStarted = pre ? pre.scanStarted : this.now();
    let requests = pre ? pre.requests : 0; let listsComplete = true; let listed = [];
    let pages = pre ? pre.pages : 0;
    const watermark = parent.private?.graph_pr_watermark || null;
    // The task links and the per-task reads share this budget, which grows with the board and the
    // tasks read; the list pages are counted apart and only the pass's request budget stops them.
    const budget = discoveryBudget(outcomes.length, scoped ? scoped.size : outcomes.length);
    const spend = () => { if (requests >= budget) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', `PR discovery reached its ${budget}-request budget.`); requests++; };
    const page = () => { pages++; };
    const incomplete = (numbers, error) => {
      if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error;
      for (const number of numbers) discovery.set(number,{complete:false,detail:'PR discovery was incomplete; existing PR history is retained.'});
    };
    let openListed = []; let openComplete = true;
    let closedListed=[], closedComplete=true;
    if (pre) {
      ({ openListed, openComplete, closedListed, closedComplete } = pre);
      listed.push(...openListed, ...closedListed);
      if (!openComplete || !closedComplete) { incomplete(outcomes.map(outcome=>outcome.issue),{}); listsComplete=false; }
    } else {
      try { openListed = this.reader.graphPullRequests('open',page); listed.push(...openListed); }
      catch(error) { incomplete(outcomes.map(outcome=>outcome.issue),error); listsComplete=false; openComplete=false; }
      try { closedListed=this.reader.graphPullRequests('closed',page,watermark); listed.push(...closedListed); }
      catch(error) { incomplete(outcomes.map(outcome=>outcome.issue),error); listsComplete=false; closedComplete=false; }
    }
    // Only our own pull requests (and bots') claim a task, by body or by GitHub's links; with the login unread a person's keeps only the claims on record (claimsFor).
    const account = this.reader.ownAccount();
    const recorded = recordedOn(issue => children.get(issue)?.doc);
    const ours = pr => claimsFor(account, pr);
    const theirs = pr => Boolean(account) && account.claims(pr) === 'none';
    const references = referencedIssues(listed, { repository: this.binding.repository, account, recorded });
    const named = referencedIssues(listed, { repository: this.binding.repository });
    const openReferences = referencedIssues(openListed, { repository: this.binding.repository, account, recorded });
    const listedCarriers = carrierNumbers(listed);
    const linked = new Set();
    // The parent's timeline can be arbitrarily long and is not task-discovery evidence.
    // Parent and task links in a PR's own title/body already identify it from the list reads.
    for (const number of [parent.parent_issue,...outcomes.map(outcome=>outcome.issue)]) {
      for (const pr of references.get(number) || []) linked.add(pr);
    }
    const all = outcomes.map(outcome=>outcome.issue);
    for (let start=0; start<all.length; start+=20) {
      const batch=all.slice(start,start+20);
      try {
        // Tasks added in this pass were not in the early read: their links are read now.
        const missing=pre ? batch.filter(number=>!pre.links.has(number)) : [];
        if (missing.length) for (const [number,link] of this.reader.issuePullRequestLinks(missing,spend)) pre.links.set(number,link);
        const links=pre ? pre.links : this.reader.issuePullRequestLinks(batch,spend);
        for (const number of batch) {
          const link=links.get(number);
          if (!link?.complete || !listsComplete) { incomplete([number],{}); continue; }
          const prior = children.get(number)?.doc?.prs || [];
          const linkedHistory=link.history.filter(pr=>claimsFor(account,pr,recorded(number,pr.number)));
          const history=[...linkedHistory,...listed.filter(pr=>(references.get(number)||[]).includes(pr.number))];
          if (scoped && !scoped.has(number)) {
            for (const pr of [...history, ...prior, ...(children.get(number)?.doc?.pr?.number ? [children.get(number).doc.pr] : [])]) linked.add(pr.number);
            discovery.set(number, { complete: true, candidates: mergedSelection(history.filter(pr=>pr.state==='MERGED').map(pr=>({number:pr.number,merged_at:pr.merged_at}))) });
            continue;
          }
          const current=prs.get(number);
          if(current) {
            const listedCurrent=listed.find(pr=>pr.number===current.number);
            if(listedCurrent) history.push(listedCurrent);
          }
          // Incremental list reads omit old closes. Reconfirm a saved terminal PR not covered by
          // task links or the list, including its merge time so the saved order stays meaningful.
          try {
            for (const previous of prior.filter(pr=>pr.state !== 'OPEN')) {
              if (history.some(pr=>pr.number===previous.number)) continue;
              let item=listed.find(pr=>pr.number===previous.number);
              if (!item) {
                if (!prCache.has(previous.number)) spend();
                const pr=readPr(previous.number);
                item=pr && graphPr({...pr,merged:pr.state==='MERGED',mergedAt:pr.merged_at,mergeCommit:{oid:pr.merge_sha},repository:{nameWithOwner:this.binding.repository}},this.binding.repository);
              }
              if (!item) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE','A saved PR history entry could not be confirmed.');
              // A saved PR that only mentioned the task (an older Toolkit kept those) leaves the history,
              // unless it is the tracked PR; one whose body was not read stays.
              if (typeof item.body === 'string' && item.body && previous.number !== current?.number && !claimsIssue(item.body, number, item.number)) continue;
              history.push(item);
            }
          } catch(error) { incomplete([number],error); continue; }
          history.forEach(pr=>{ linked.add(pr.number); noteTitle(pr); });
          // The members a train carried stay this task's PRs; the train (saved earlier too) leaves.
          const own=withoutCarriers(require('./programme-own-prs.cjs').onePerNumber(history));
          histories.set(number,prHistory(own));
          const candidates=mergedSelection(own.filter(pr=>pr.state==='MERGED').map(pr=>({number:pr.number,merged_at:pr.merged_at})));
          // Each PR's head as read now, so an owed UAT can be matched to its PR later (notePrHeads).
          const heads=own.filter(pr=>isSha(pr.head)).map(pr=>({pr:pr.number,head:pr.head})).sort((a,b)=>a.pr-b.pr);
          // The merged PRs with their bodies, for the rows line check (ROWS_UNTICKED); held for this pass only.
          const merged=own.filter(pr=>pr.state==='MERGED').map(pr=>({number:pr.number,merged_at:pr.merged_at,body:typeof pr.body==='string' ? pr.body : null}));
          // Every PR of the task with its state and body, for the rows' ticks (rowFacts); this pass only.
          const all=own.map(pr=>({number:pr.number,state:pr.state,merged_at:pr.merged_at||null,head:isSha(pr.head) ? pr.head : null,body:typeof pr.body==='string' ? pr.body : null}));
          // Every PR that claims the task, whoever opened it: an owner test is owed by the change, not the account (programme-owed-tests.cjs).
          const landed=withoutCarriers(require('./programme-own-prs.cjs').onePerNumber([...own,...link.history,...listed.filter(pr=>(named.get(number)||[]).includes(pr.number))]));
          const result={complete:true,candidates,heads,merged,prs:all,landed}; discovery.set(number,result);
          // A superseded PR: the task follows a newer PR that claims it (closing links and keyword
          // references, read this pass), by the rules in replacementPr. The issue read this pass also
          // counts, so a task closed in this same pass is already finished or retired.
          const outcomeNow=outcomes.find(outcome=>outcome.issue===number); const docNow=children.get(number)?.doc;
          const issueNow=issues.get(number); const closedNow=issueNow?.state==='closed';
          const retired=isRetired(outcomeNow,docNow) || closedNow && String(issueNow.state_reason||'').toUpperCase()!=='COMPLETED';
          const claims=[...(link.claims||[]).filter(pr=>linkedHistory.some(entry=>entry.number===pr)),...(references.get(number)||[])];
          const replacement=current ? replacementPr(own,current,claims,{finished:isFinished(outcomeNow,docNow) || closedNow,retired}) : null;
          if(replacement) {
            try {
              if(!prCache.has(replacement.number)) spend();
              const pr=readPr(replacement.number);
              // The read must confirm the state the choice was made on; otherwise the next pass decides.
              if(!pr || (pr.state==='DRAFT'?'OPEN':pr.state)!==replacement.state) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE','The replacement PR was not confirmed in the state it was chosen in.');
              selectedPrs.set(number,pr);
              result.replacement={from:current.number,from_state:current.state,selected:replacement.number,selected_state:replacement.state};
            } catch(error) { incomplete([number],error); continue; }
          }
          // A task whose state records no PR and no branch takes the one open PR that claims it, when
          // that PR comes from a branch of this repository and not from a bot, and the task is not
          // finished or retired. Anything else stays report-only (PR_UNTRACKED, from `untracked`).
          if(!current && !docNow?.pr?.number && !docNow?.candidate?.branch) {
            const open=openListed.filter(pr=>claims.includes(pr.number) && !listedCarriers.has(pr.number)).sort((a,b)=>a.number-b.number);
            const ownBranch=pr=>isText(pr.branch) && !excludedGraphPr(pr) && !/\[bot\]$/i.test(pr.author || '')
              && String(pr.head_repo || '').toLowerCase()===this.binding.repository.toLowerCase();
            const reason=!open.length ? null : isFinished(outcomeNow,docNow) || closedNow ? 'finished' : open.length>1 ? 'several' : ownBranch(open[0]) ? null : 'outside';
            if(reason) result.untracked={claimants:open.map(pr=>pr.number),reason};
            else if(open.length) {
              try {
                if(!prCache.has(open[0].number)) spend();
                const pr=readPr(open[0].number);
                // The read must confirm the PR is still open; otherwise the next pass decides.
                if(!pr || !['OPEN','DRAFT'].includes(pr.state) || !isSha(pr.head)) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE','The open PR that claims the task was not confirmed open.');
                selectedPrs.set(number,pr);
                result.record={selected:pr.number,branch:open[0].branch,head:pr.head};
              } catch(error) { incomplete([number],error); continue; }
            }
          }
          const outcome=outcomes.find(outcome=>outcome.issue===number);
          if(backfillEligible(outcome,children.get(number)?.doc) && !children.get(number)?.doc?.closed_by_sweep && candidates.length) {
            const selected=candidates[0].number;
            try {
              if(!prCache.has(selected)) spend();
              const pr=readPr(selected);
              if(pr?.state !== 'MERGED') throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE','Selected merged PR was not confirmed.');
              selectedPrs.set(number,pr);
              result.backfill={expected_pr:null,expected_completed:true,expected_retired:false,selected,candidates,reason:'Greatest merge time, then higher PR number on an exact timestamp tie.'};
            } catch(error) { incomplete([number],error); }
          }
        }
      } catch(error) { incomplete(batch,error); }
    }
    const complete = listsComplete && [...discovery.values()].every(entry=>entry.complete);
    for(const [number,pr] of selectedPrs) if(discovery.get(number)?.complete) prs.set(number,pr);
    // Another account's pull request owes no PR_WITHOUT_TASK: it is never ours to link. One whose opener could not be judged (the login unread) raises none, and an open finding on it is held below, as is PR_SCAN_HELD on an incomplete read.
    const theirsListed = number => { const pr = listed.find(entry => entry.number === number); return Boolean(pr) && theirs(pr); };
    const withoutTask = complete ? listed.filter(pr=> !excludedGraphPr(pr) && !listedCarriers.has(pr.number) && !linked.has(pr.number) && ours(pr)
      && (pr.state==='OPEN' || watermark && Date.parse(pr.closed_at) > Date.parse(watermark))) : [];
    const holdWithoutTask = (parent.attention || []).filter(entry=>entry.code==='PR_SCAN_HELD' && !complete || entry.code==='PR_WITHOUT_TASK' && !linked.has(entry.issue) && !theirsListed(entry.issue)
      && (!complete || !excludedGraphPr(listed.find(pr=>pr.number===entry.issue)) && !listedCarriers.has(entry.issue))).map(entry=>entry.id);
    // A person's close this pass could not judge (the login unread) keeps the watermark, and a complete pass says so (PR_SCAN_HELD; own-account.cjs unjudgedCloses).
    const unjudged = require('./own-account.cjs').unjudgedCloses(account, listed, watermark, pr => excludedGraphPr(pr) || listedCarriers.has(pr.number) || linked.has(pr.number));
    const advance = complete && !unjudged.length && (!watermark || listed.some(pr=>pr.closed_at && Date.parse(pr.closed_at)>Date.parse(watermark)));
    const scanHeld = complete && unjudged.length ? { watermark, prs: unjudged.map(pr => pr.number).sort((a, b) => a - b), reason: account.reason } : null;
    listed.forEach(noteTitle);
    return {discovery,histories,titles,openReferences,openListed,withoutTask,holdWithoutTask,complete,openComplete,advance,scanHeld,requests:requests+pages,pages,watermark,scanStarted,closedListed,closedComplete};
  }

  // Additional discovery reads share one hard budget. Ordinary tracking is outside this budget.
  // Caches and results belong to this observation only; unresolved tasks are retried next pass.
  discoverMerged(outcomes, prs, prCache, readPr) {
    const results = new Map();
    if (!outcomes.length) return results;
    let requests = 0;
    const spend = () => {
      if (requests >= 60) throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'Merged PR discovery reached its sixty-request budget.');
      requests += 1;
    };
    const incomplete = (numbers, error) => {
      if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error;
      for (const number of numbers) results.set(number, { complete: false, detail: 'Merged PR discovery failed, was truncated or reached its read budget; retry reconciliation.' });
    };
    let merged;
    try { merged = this.reader.mergedPullRequests(spend); }
    catch (error) { incomplete(outcomes.map(outcome => outcome.issue), error); return results; }
    const account = this.reader.ownAccount();
    // These tasks record no PR, so with the login unread a person's pull request claims none of them.
    const recorded = (issue, number) => prs.get(issue)?.number === number;
    const references = referencedIssues(merged, { repository: this.binding.repository, account, recorded });
    const byNumber = new Map(merged.map(pr => [pr.number, pr]));
    // Finish every evidence batch before detail reads, so no winner is chosen from a partial set.
    for (let start = 0; start < outcomes.length; start += 20) {
      const numbers = outcomes.slice(start, start + 20).map(outcome => outcome.issue);
      try {
        for (const [number, links] of this.reader.issuePullRequestLinks(numbers, spend)) {
          if (!links.complete) { incomplete([number], {}); continue; }
          // GitHub's own links count only for our own pull requests, as the body claims do.
          const ours = new Set(links.history.filter(pr => claimsFor(account, pr, recorded(number, pr.number))).map(pr => pr.number));
          const candidates = mergedSelection([...links.candidates.filter(candidate => ours.has(candidate.number)), ...(references.get(number) || []).map(pr => byNumber.get(pr))]);
          results.set(number, { complete: true, candidates });
        }
      } catch (error) { incomplete(numbers, error); }
    }
    for (const [number, discovery] of results) {
      if (!discovery.complete || !discovery.candidates.length) continue;
      const selected = discovery.candidates[0].number;
      try {
        if (!prCache.has(selected)) spend();
        const pr = readPr(selected);
        if (pr?.state !== 'MERGED') throw new ProgrammeError('PR_DISCOVERY_INCOMPLETE', 'The selected PR could not be confirmed as merged.');
        prs.set(number, pr);
        discovery.backfill = { expected_pr: null, expected_completed: true, expected_retired: false,
          selected, candidates: discovery.candidates,
          reason: 'Greatest merge time, then higher PR number on an exact timestamp tie.' };
      } catch (error) { incomplete([number], error); }
    }
    return results;
  }

  // An open PR that claims an outcome whose state records no PR and no branch (it says Refs #n, or
  // Completes, Closes, Fixes or Resolves, or names the task in its PATH block). A refresh records the one
  // open PR from a branch of this repository itself (discoverGraph), so this stays only for what it
  // leaves to the controller: several such PRs, a PR from a fork or a bot, or a finished or retired
  // task. A pass without the refresh's PR discovery reports any such PR on an unfinished outcome.
  diffUntracked(parent, docs, observed, only, findings) {
    const list = numbers => numbers.map(number => `#${number}`).join(', ');
    for (const outcome of parent.outcomes) {
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) continue;
      const doc = docs.get(outcome.issue);
      if (doc?.pr?.number || doc?.candidate?.branch) continue;
      const seen = observed.prGraph?.discovery.get(outcome.issue);
      const left = seen?.complete ? seen.untracked : null;
      if (left) {
        const [one] = left.claimants;
        const detail = left.reason === 'several' ? `open PRs ${list(left.claimants)} claim this task, whose state records no PR or branch; the sweep records only a single claimant, so the controller picks one and records it with update --patch`
          : left.reason === 'outside' ? `open PR #${one} claims this task but comes from a fork, a bot or a generated branch, and the sweep records only a PR from a person's branch of this repository; the controller confirms it and records it with update --patch`
            : `open PR${left.claimants.length > 1 ? 's' : ''} ${list(left.claimants)} claim${left.claimants.length > 1 ? '' : 's'} this finished or retired task, whose state records no PR or branch; the sweep never records one there, so the controller decides`;
        findings.push({ code: 'PR_UNTRACKED', issue: outcome.issue, detail });
        continue;
      }
      if (seen?.complete || isFinished(outcome, doc)) continue;
      const numbers = observed.references.get(outcome.issue) || [];
      if (numbers.length) findings.push({ code: 'PR_UNTRACKED', issue: outcome.issue, detail: `open PR ${list(numbers)} references this outcome, but its state records no PR or branch; the next refresh records a single open claimant from a branch of this repository, else the controller records it with update --patch` });
    }
  }

  // How long a started task (shown NOW) has been still, or null when something moves it or it is not
  // started. Nothing moves it when no session is at work on it (workLive, with the board facts `facts`:
  // a stored gate whose session is quiet, closed or past its hand-off does not count), no holder on its state document, and no open or draft PR (tracked, in its
  // history, or naming it) updated in the last PR_STALE_HOURS; a stale open PR does not count. A task
  // or gate waiting on the owner is left out: the owner already has it. A document with no write time
  // is new in this pass or cannot be dated, so never still. `latest` is the newer of the document's
  // write and the last comment on the task.
  stillness(outcome, doc, observed, now, facts) {
    if (!doc || graphClass(outcome, doc) !== 'NOW' || doc.lifecycle === 'WAITING_OWNER' || asksOwner(doc)) return null;
    if (workLive(outcome, doc, facts) || doc.fence?.holder_prefix) return null;
    const open = [...new Set([
      ...(['OPEN', 'DRAFT'].includes(doc.pr?.state) ? [doc.pr.number] : []),
      ...(doc.prs || []).filter(pr => pr.state === 'OPEN').map(pr => pr.number),
      ...(observed.references.get(outcome.issue) || []),
    ])].filter(number => isInt(number, 1));
    // An open PR whose last update cannot be read counts as moving.
    const updated = number => Date.parse(observed.prUpdated?.get(number) || '');
    if (open.some(number => !Number.isFinite(updated(number)) || now - updated(number) < PR_STALE_HOURS * HOUR_MS)) return null;
    const written = Date.parse(doc.volatile?.written_at || '');
    if (!Number.isFinite(written)) return null;
    const comments = (observed.comments.get(outcome.issue) || []).filter(comment => !String(comment.body || '').includes('programme-trace intent='))
      .map(comment => Date.parse(comment.created_at)).filter(Number.isFinite);
    const latest = Math.max(written, ...comments);
    const closedPrs = [doc.pr, ...(doc.prs || [])].filter(pr => isInt(pr?.number, 1));
    const merged = !open.length && closedPrs.length > 0 && closedPrs.every(pr => ['MERGED', 'CLOSED'].includes(pr.state));
    return { open, merged, latest };
  }

  // Work queue: a started task (shown NOW) that nothing is moving (see stillness). A task whose
  // PRs have all merged or closed is TASK_MERGED_OPEN after TASK_MERGED_OPEN_HOURS of quiet; any other
  // idle task is TASK_IDLE after TASK_IDLE_HOURS. A task natively blocked by another open task on the
  // graph that is itself moving or waiting on the owner is skipped: the blocker carries the work. So is a
  // task whose state lists a blocker (shown BLOCKED): its blocker says why. Both skips hold only for
  // BLOCKED_SKIP_DAYS after the task last changed, so a blocker that cleared but is still listed cannot
  // hide it for ever; then it is raised and the detail says why it was skipped. The skips sit here, not
  // in stillness, so a queued blocker still counts as stalled for the tasks behind it. A merged task kept open on purpose (keptOpen) is skipped only
  // until nothing has worked it for KEPT_OPEN_IDLE_HOURS; then it is TASK_MERGED_OPEN and the detail
  // says it was kept open. A pass that could not read every open PR raises none, since an unread open PR
  // could be moving the task.
  diffIdle(parent, docs, observed, only, findings) {
    if (observed.prGraph?.openComplete === false) return;
    const facts = this.boardFactsFor(parent, docs, observed);
    const now = facts.now;
    const outcomes = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
    // The stall of one task, or null when something moves it (or it is not started).
    const stall = outcome => {
      const doc = docs.get(outcome.issue);
      const still = this.stillness(outcome, doc, observed, now, facts);
      if (!still) return null;
      const hours = still.merged ? TASK_MERGED_OPEN_HOURS : TASK_IDLE_HOURS;
      return now - still.latest < hours * HOUR_MS ? null : { doc, ...still, hours };
    };
    // A blocker moves when it is an open started task on this graph that is not stalled itself
    // (one level only: a blocker skipped for its own blocker still counts as stalled here).
    const moving = number => {
      const outcome = outcomes.get(number);
      const doc = docs.get(number);
      if (!outcome || !doc || observed.issues.get(number)?.state === 'closed' || graphClass(outcome, doc) !== 'NOW') return false;
      return stall(outcome) === null;
    };
    for (const outcome of parent.outcomes) {
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) continue;
      // A quiet gate (liveWork) holds its lane, on a blocked task too, so the controller is told at once
      // (INT-TK421-1520): it checks the session and records it still working or stopped.
      const quiet = quietGate(outcome, docs.get(outcome.issue), facts);
      if (quiet) {
        findings.push({ code: 'TASK_IDLE', issue: outcome.issue, detail: `shown ${statusCell(outcome, docs.get(outcome.issue), facts)}, but its ${quiet.role} ${quiet.since === null ? 'has never written a checkpoint' : `has no checkpoint since ${new Date(quiet.since).toISOString().slice(0, 16)}Z (over ${QUIET_HOURS} hours)`}: check its session, then record it still working (gate-session --seen) or stopped` });
        continue;
      }
      const found = stall(outcome);
      if (!found || rowsHold(outcome, found.doc, facts)) continue;
      const { doc, open, merged, hours, latest } = found;
      const listed = listsBlocker(doc);
      const blocker = (observed.blockedBy.get(outcome.issue) || []).find(moving);
      if ((listed || blocker) && now - latest < BLOCKED_SKIP_DAYS * 24 * HOUR_MS) continue;
      // Kept open on purpose by the controller: the mark on its page says why it is not closed, so it is
      // not queued until nothing has worked it for KEPT_OPEN_IDLE_HOURS; then it is, never skipped for ever.
      const kept = merged && keptOpen(doc);
      if (kept && now - latest < KEPT_OPEN_IDLE_HOURS * HOUR_MS) continue;
      const since = new Date(latest).toISOString().slice(0, 16);
      // A kept-open stall waited the kept-open window, so its detail names that, once.
      const waited = kept ? KEPT_OPEN_IDLE_HOURS : hours;
      const keptNote = kept ? `; kept open on purpose${keptSince(doc)}` : '';
      const stale = open.length ? `; open PR ${open.map(number => `#${number}`).join(', ')} has not changed for over ${PR_STALE_HOURS} hours` : '';
      const blocked = blocker ? `; blocked by #${blocker} (moving), but unchanged for over ${BLOCKED_SKIP_DAYS} days`
        : listed ? `; its state lists a blocker, but it has not changed for over ${BLOCKED_SKIP_DAYS} days` : '';
      findings.push(merged
        ? { code: 'TASK_MERGED_OPEN', issue: outcome.issue, detail: `shown ${shownAs(outcome, doc, facts)} with every PR merged or closed and nothing working it since ${since}Z (over ${waited} hour${waited === 1 ? '' : 's'})${keptNote}${blocked}${progressNote(doc, observed.issues.get(outcome.issue)?.body)}` }
        : { code: 'TASK_IDLE', issue: outcome.issue, detail: `shown ${shownAs(outcome, doc, facts)} with no moving PR, no live gate session and no holder, and nothing on it has changed since ${since}Z (over ${hours} hours)${stale}${blocked}` });
    }
  }

  // Work queue: BOARD_ROW_STALE, a board row that contradicts a fact this pass read (programme-blocker-findings.cjs).
  diffBoard(parent, docs, observed, only, findings) {
    if (only || !this.refreshFacts || !newReadersReady(this.binding)) return;
    findings.push(...require('./programme-blocker-findings.cjs').boardRowFindings({ parent, docs, observed, findings, board: this.boardFactsFor(parent, docs, observed),
      facts: this.passBlockerFacts || this.blockerFacts(observed), unread: this.sweepLeft, helpers: module.exports }));
  }

  // Work queue: WAIT_AGED (INT-TK421-1507), a task nobody is at work on (shown NEXT UP, ON HOLD, or
  // WORKING · IN PROGRESS on its open pull request alone or with its sign-off due) that has
  // had no work (Last Updated) for WAIT_AGED_HOURS, naming what it waits on, or one shown WORKING · IN PROGRESS
  // for a quiet gate (quietGate), counted from its last checkpoint; each further day of the same wait is a
  // new finding (its kind is the whole days waited), so it can never sit unseen, whatever was done with the
  // finding before. It skips a task only while a lane holds it, or while a wait finding (TASK_IDLE,
  // TASK_MERGED_OPEN, UNBLOCKED, BLOCKER_DEAD, BLOCKED_RECHECK) names it and is open after this pass
  // (waitFindingOpen): never because one was raised this pass or is disposed, so a disposal never ends the
  // daily repeat. It runs after diffIdle and diffBlockers, so it reads this pass's findings; a single-task
  // pass reads the stored open ones too. It also leaves a task to ROWS_UNCHECKED where that names every row the task waits
  // on and nothing else holds it (RowCheckPass namesWait, `rows`), so one wait is named once a day. It is a code older Toolkit copies refuse, so it is raised only once the binding's
  // min_toolkit reads it (programme-readers.cjs). A pass that could not read every open PR raises none.
  diffAged(parent, docs, observed, only, findings, rows) {
    if (!newReadersReady(this.binding) || observed.prGraph?.openComplete === false) return;
    const facts = this.boardFactsFor(parent, docs, observed);
    const waitOpen = waitFindingOpen(parent, findings, { complete: !only, now: this.now() });
    for (const outcome of parent.outcomes) {
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) continue;
      const doc = docs.get(outcome.issue);
      if (!doc || !taskStarted(doc) || observed.issues.get(outcome.issue)?.state === 'closed') continue;
      const { status, held, reason, atWork, owner, rowsSay } = bandAndRows(outcome, doc, facts);
      const quiet = quietGate(outcome, doc, facts);
      if (!quiet && rowsSay && !doc.blockers?.length && rows?.namesWait(outcome.issue, { owner })) continue;
      if (!quiet && (atWork || held === NOW_BLOCKED || ![NOW_IN_PROGRESS, WAITING_MERGE, UNBLOCKED, NOW_NEXT_UP, NOW_ON_HOLD].includes(status))) continue;
      // A session holding the task's document (its fence holder) is working it; an open wait finding already
      // says why it waits. A task with nobody on it still ages, NEXT UP, ON HOLD or IN PROGRESS on its sign-off alone.
      if (doc.fence?.holder_prefix || waitOpen(outcome.issue)) continue;
      const latest = quiet ? quiet.since : lastUpdatedAt(outcome, doc, observed.issues.get(outcome.issue));
      if (latest === null || facts.now - latest < WAIT_AGED_HOURS * HOUR_MS) continue;
      const days = Math.floor((facts.now - latest) / (24 * HOUR_MS));
      const what = quiet ? 'no checkpoint from its gate' : 'no work on it';
      findings.push({ code: 'WAIT_AGED', issue: outcome.issue, kind: `${days}d`, detail: `shown ${status} (${cutText(reason, 160)}), with ${what} since ${new Date(latest).toISOString().slice(0, 16)}Z (${days} day${days === 1 ? '' : 's'})` });
    }
  }

  // Task handover files out of step with their state (programme-handover.cjs stateDigest, #1265): on a
  // refresh pass that writes the private store, each open task this pass read whose file is missing or
  // carries another digest is listed (`this.handoverStale`, newest state change first); the pass rewrites
  // up to HANDOVER_REWRITES_PER_PASS of them after its state writes (rewriteHandovers). It is
  // A file is a HANDOVER_STALE candidate (`this.handoverCandidates`) when it is one the sweep keeps (it
  // carries a digest, or the task has real work recorded, private.worked_at, and no file), it was already
  // out of step with the state stored before this pass (so the write command or an earlier pass could not
  // rewrite it), and it has been out of step HANDOVER_STALE_HOURS or more. No document records when it fell
  // out of step, so the clock is the latest time the file is known in step: the later of its Last updated
  // line and the task's last real work. A state moved by a next action alone counts from the file's time,
  // so it can be raised early, never late. The document's own write time is no clock: the sweep rewrites
  // documents for other reasons, which would keep it young for ever.
  // The parent's file is compared on every pass that reads the folder (programme-handover.cjs
  // parentDigest: the fence epoch and holder), since only a complete pass rewrites it: it is a candidate
  // when missing HANDOVER_STALE_HOURS after the parent issue opened, or out of step and last written that
  // long ago (no fence time exists, so a takeover after a long-quiet file can raise on the first pass that
  // cannot write it). A candidate is raised only after this pass's own rewrite of it failed, was deferred
  // or did not run (foldHandoverStale), so a pass never flags a file it heals. A file from before the
  // digest line, or a missing one on a task untouched since, is only rewritten, so the first passes after
  // the release heal them quietly. One GraphQL read finds them; where GitHub refuses it, the files are
  // read one by one, at most twice the cap. The files it compared are `this.handoverSeen`: a
  // HANDOVER_STALE on any other issue is held as it is (a pass that could not read the folder, or a pass
  // that is not a refresh, cannot judge it), and so is one on a candidate until foldHandoverStale decides
  // it, and an open one on any file still out of step (`this.handoverOutOfStep`), whatever the clock: real
  // work moves the clock and ends the candidacy, not the finding, which resolves once the file is in step.
  diffHandover(parent, docs, observed, only, findings, stored = new Map()) {
    this.handoverStale = [];
    this.handoverSeen = new Set();
    this.handoverCandidates = new Map();
    this.handoverOutOfStep = new Set();
    if (!this.refreshFacts || this.binding.state || only) return;
    const handover = require('./programme-handover.cjs');
    let folder;
    try { folder = this.store.handoverFolder(); }
    catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return; }
    if (!folder) return;
    const now = Date.parse(this.now());
    const aged = at => Number.isFinite(at) && now - at >= HANDOVER_STALE_HOURS * HOUR_MS;
    let reads = 0;
    // The parent's file, written only by a complete pass (saveHandover).
    const number = this.binding.parent_issue;
    const parentName = `issue-${number}.md`;
    let parentFile = folder.has(parentName) ? folder.get(parentName) : { text: null, sha: null };
    let parentRead = true;
    if (folder.has(parentName) && parentFile.text === null) {
      reads += 1;
      try { parentFile = handover.readFile(this.reader.transport, this.binding.store, handover.handoverPath(this.binding.store, number)); }
      catch (error) { if (!error.code || error.code === 'GH_AUTH') throw error; parentRead = false; }
    }
    if (parentRead) {
      this.handoverSeen.add(number);
      const text = folder.has(parentName) ? parentFile.text : undefined;
      const opened = Date.parse(observed.issues.get(number)?.created_at || '');
      const written = Date.parse(/^- Last updated: (\S+)/m.exec(text || '')?.[1] || '');
      if (text === undefined || handover.fileDigest(text) !== handover.parentDigest(parent)) this.handoverOutOfStep.add(number);
      if (text === undefined ? aged(opened) : handover.fileDigest(text) !== handover.parentDigest(parent) && aged(written)) {
        this.handoverCandidates.set(number, { missing: text === undefined, since: text === undefined ? opened : written });
      }
    }
    for (const outcome of parent.outcomes) {
      // A task this pass read is open by GitHub; one it did not read (its rotation turn has not come) by
      // its class, so a deferred rewrite lands within a pass or two, not at the task's next read.
      const read = !this.scope || this.scope.has(outcome.issue);
      const doc = docs.get(outcome.issue) || stored.get(outcome.issue)?.doc;
      const issue = observed.issues.get(outcome.issue);
      if (!doc || (read ? !issue || issue.state === 'closed' || issue.is_pull_request : ['COMPLETED', 'RETIRED'].includes(outcome.class))) continue;
      const name = `issue-${outcome.issue}.md`;
      let earlier = folder.has(name) ? folder.get(name) : { text: null, sha: null };
      if (folder.has(name) && earlier.text === null) {
        if (reads >= 2 * HANDOVER_REWRITES_PER_PASS) continue;
        reads += 1;
        try { earlier = handover.readFile(this.reader.transport, this.binding.store, handover.handoverPath(this.binding.store, outcome.issue)); }
        catch (error) { if (!error.code || error.code === 'GH_AUTH') throw error; continue; }
      }
      const text = earlier.text === null ? undefined : earlier.text;
      const carried = text === undefined ? null : handover.fileDigest(text);
      this.handoverSeen.add(outcome.issue);
      if (carried === handover.stateDigest(doc)) continue;
      this.handoverOutOfStep.add(outcome.issue);
      const changed = Date.parse(doc.volatile?.written_at || '');
      this.handoverStale.push({ issue: outcome.issue, reason: text === undefined ? 'missing' : carried ? 'out of date' : 'from before the state digest', changed: Number.isFinite(changed) ? changed : 0, earlier });
      const before = stored.get(outcome.issue)?.doc;
      // Out of step since the state moved: the later of the file's own time and the task's last real work.
      const since = Math.max(...[text === undefined ? null : /^- Last updated: (\S+)/m.exec(text)?.[1], doc.private?.worked_at].map(value => Date.parse(value || '')).filter(Number.isFinite));
      if ((carried || (text === undefined && doc.private?.worked_at)) && before && carried !== handover.stateDigest(before) && aged(since)) {
        this.handoverCandidates.set(outcome.issue, { missing: text === undefined, since });
      }
    }
    this.handoverStale.sort((a, b) => b.changed - a.changed || a.issue - b.issue);
  }

  // Rewrites the listed handover files (diffHandover) after the pass's state writes, through the same
  // keeper the write commands use (compare-and-swap on each file, read back): at most
  // HANDOVER_REWRITES_PER_PASS, and only while the pass has time left. [{ issue, outcome, reason? }].
  rewriteHandovers(stale, parent, observed) {
    const { HandoverKeeper } = require('./programme-handover.cjs');
    const keeper = new HandoverKeeper({ context: { binding: this.binding, transport: this.reader.transport, repository: this.binding.repository, store: this.store, writers: this.reader.writers }, state: module.exports, now: () => this.now() });
    return stale.map((entry, index) => {
      if (index >= HANDOVER_REWRITES_PER_PASS) return { issue: entry.issue, outcome: 'DEFERRED', reason: `over ${HANDOVER_REWRITES_PER_PASS} a pass` };
      if (typeof this.pass.left === 'function' && this.pass.left() < END_RESERVE_MS) return { issue: entry.issue, outcome: 'DEFERRED', reason: 'the pass is out of time' };
      const known = { issue: observed.issues.get(entry.issue), comments: observed.comments.get(entry.issue), chain: this.chainFor(parent, entry.issue), earlier: entry.earlier };
      return { issue: entry.issue, ...keeper.refresh(entry.issue, { gate: 'by a refresh pass: the state changed', known }) };
    });
  }

  // HANDOVER_STALE for each candidate file (diffHandover) this pass could not write: a task's rewrite
  // FAILED or DEFERRED, or the parent's file not WRITTEN or NOOP; the detail names the outcome and its
  // reason. One more parent commit, made only when it adds or reopens a finding. A candidate this pass
  // wrote stays as it was and resolves on the next pass, which finds the file in step. It is a code older
  // Toolkit copies refuse, so it is raised only once the binding's min_toolkit reads it
  // (programme-readers.cjs); the rewrites run either way.
  foldHandoverStale(plan, report) {
    if (!newReadersReady(this.binding)) return;
    const number = this.binding.parent_issue;
    const outcomes = new Map((report.handover_tasks || []).map(entry => [entry.issue, entry]));
    if (this.handoverCandidates.has(number)) outcomes.set(number, report.handover || { outcome: 'SKIPPED', reason: 'nothing was saved' });
    const findings = [];
    for (const [issue, { missing, since }] of this.handoverCandidates) {
      const result = outcomes.get(issue);
      if (!result || ['WRITTEN', 'NOOP'].includes(result.outcome)) continue;
      const what = issue === number ? 'the parent\'s handover file' : 'its handover file';
      const at = `${new Date(since).toISOString().slice(0, 16)}Z`;
      const state = missing ? `is missing (${issue === number ? 'the parent issue opened' : 'its last real work'} ${at})`
        : issue === number ? `is out of step with the parent's fence and was last written ${at}` : `is out of step with its stored state, with no rewrite since ${at}`;
      findings.push({ code: 'HANDOVER_STALE', issue, detail: `${what} ${state}, and this pass could not rewrite it: ${result.outcome}${result.reason ? `, ${cutText(String(result.reason), 160)}` : ''}` });
    }
    if (!findings.length) return;
    const now = this.now();
    // Through the parent's one attention writer, so a kept answer is taken back, never raised anew.
    const change = this.folded([{ source: 'reconcile', complete: false, seen: findings }], now);
    if (!this.attentionWrite(plan.parent, change, { now }).changed) {
      report.findings.push(...findings.map(withNextAction));
      return;
    }
    const batch = this.openBatch(plan.snapshot, number);
    batch.mutate('parent', number, { writer: this.writer, change: doc => {
      const next = { ...doc };
      return this.foldParent('handover', next, change, { now }) ? next : doc;
    } });
    try {
      this.store.commitBatch(batch);
      report.findings.push(...findings.map(withNextAction));
    } catch (error) {
      if (!['STATE_BRANCH_BUSY', 'STATE_READBACK_MISMATCH'].includes(error.code)) throw error;
      report.handover_stale_unsaved = error.code;
    }
  }

  // One more read the pass can finish without: null when its transport has none to spare (programme-sweep.cjs takeExtra) or it failed.
  extraRead(read) {
    if (this.reader.transport.takeExtra?.() === false) return null;
    try { return read(); } catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return null; }
  }

  // A PR's body: the one discovery read, else (a saved PR confirmed by number comes back without it)
  // one REST read, kept for the plan. Null when it could not be read.
  prBody(pr) {
    if (typeof pr.body === 'string' && pr.body) return pr.body;
    this.prBodies = this.prBodies || new Map();
    if (!this.prBodies.has(pr.number)) {
      let body = null;
      try {
        const response = this.reader.transport.request('GET', `repos/${this.binding.repository}/pulls/${pr.number}`);
        if (response.status === 200) body = String(response.json?.body || '');
      } catch (error) { if (STOPS_PASS.has(error.code)) throw error; }
      this.prBodies.set(pr.number, body);
    }
    return this.prBodies.get(pr.number);
  }

  // Each set row's state from GitHub facts (programme-rows.cjs rowState), per task with rows:
  // Map<issue, { <id>: { state, to? } }>. Facts: the task's PRs (discovery) with their bodies' `Rows:`
  // claims and `Reverts` lines, the newest trusted G2 verdict of each merged PR that claims the task
  // (prComments, one request per 20 PRs), and record lines on the task from accounts that can write
  // here. A task whose discovery, a PR body, its comments, a verdict or a record's author was not read is left out,
  // so it keeps the states it has (unknown never ticks or unticks a row).
  rowFacts(parent, children, outcomes, prGraph, comments) {
    const facts = new Map();
    if (!prGraph) return facts;
    const { prClaims, newestVerdict, rowState, rowRecords } = rowsReader(), { revertsOf } = require('./issue-closure.cjs');
    const { carryFloor } = require('./g2-verdict.cjs');
    const ready = new Map();
    for (const outcome of outcomes) {
      const rows = children.get(outcome.issue)?.doc?.private?.rows;
      const seen = prGraph.discovery?.get(outcome.issue);
      const said = comments.get(outcome.issue);
      if (!rows || !seen?.complete || !Array.isArray(seen.prs) || !Array.isArray(said) || said.some(comment => !comment.author_association)) continue;
      const prs = seen.prs.map(pr => ({ ...pr, body: this.prBody(pr) }));
      if (prs.some(pr => pr.body === null)) continue;
      ready.set(outcome.issue, { rows, comments: said, prs: prs.map(pr => {
        const { tasks, claims } = prClaims(pr.body, { parent: parent.parent_issue, repository: this.binding.repository });
        return { ...pr, claim: claims.get(outcome.issue) || null, alone: tasks.length === 1 };
      }) });
    }
    const merged = [...new Set([...ready.values()].flatMap(task => task.prs.filter(pr => pr.state === 'MERGED' && pr.claim && !pr.claim.none).map(pr => pr.number)))];
    let verdicts = new Map();
    if (merged.length && typeof this.reader?.prComments !== 'function') return facts;
    if (merged.length) {
      try { verdicts = this.reader.prComments(merged); } catch (error) { if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return facts; }
    }
    const history = require('./decision-history.cjs');
    for (const [issue, task] of ready) unlessUnread(() => {
      if (task.prs.some(pr => pr.state === 'MERGED' && pr.claim && !pr.claim.none && !verdicts.has(pr.number))) return;
      const said = history.records(issue, task.comments, { repo: this.binding.repository, prefix: this.binding.record_prefix })
        .filter(({ entry }) => { const named = rowRecords([entry], issue); return task.rows.items.some(item => named.has(item.id)); });
      const records = rowRecords(said.filter(({ comment }) => writes(comment)).map(({ entry }) => entry), issue);
      const states = {};
      const verdictOf = pr => newestVerdict(verdicts.get(pr.number), { carryFloor, task: issue, alone: pr.alone });
      for (const item of task.rows.items) {
        const prs = task.prs.map(pr => ({ number: pr.number, state: pr.state, merged_at: pr.merged_at,
          kind: pr.claim && !pr.claim.none ? pr.claim.items.find(entry => entry.id === item.id)?.kind || null : null,
          verdict: pr.state === 'MERGED' ? verdictOf(pr) : null, reverts: revertsOf(pr.body, this.binding.repository) }));
        const claiming = prs.filter(pr => pr.kind).map(pr => pr.number).slice(0, 20);
        let found = rowState(item.id, { owner: item.slice === 'You', prs, records: records.get(item.id) || [] });
        // A test row also ticks on its recorded result: a `You` row when the owner's UAT PASSED, a `UAT`
        // row when the agent's did, at the head of a merged PR that claims it whole (DELTA-1).
        const doc = children.get(issue)?.doc;
        const tested = head => (item.slice === 'You' ? doc?.uat?.state === 'PASSED' && doc.uat.at_head === head : item.slice === 'UAT' && agentUatAt(doc, head) === 'PASSED');
        const reopened = prs.some(pr => ['OPEN', 'DRAFT'].includes(pr.state) && pr.kind && pr.kind !== 'undo');
        if (found.state === 'in work' && !reopened && task.prs.some(pr => pr.state === 'MERGED' && isSha(pr.head) && pr.claim && !pr.claim.none
          && pr.claim.items.some(entry => entry.id === item.id && entry.kind === 'done') && tested(pr.head))) found = { state: 'done' };
        states[item.id] = { ...found, ...(claiming.length ? { prs: claiming } : {}) };
      }
      // Claims the pass cannot act on (ROWS_CLAIM): a row the task does not have or dropped, and a merged
      // whole claim its newest verdict does not list, unless the row is settled another way.
      const problems = [];
      const ids = new Set(task.rows.items.map(item => item.id));
      const settled = id => ['done', 'dropped', 'moved'].includes(states[id]?.state);
      for (const pr of task.prs.filter(entry => entry.claim && !entry.claim.none)) {
        const unknown = pr.claim.items.map(entry => entry.id).filter(id => !ids.has(id) || states[id]?.state === 'dropped');
        if (unknown.length) problems.push(`PR #${pr.number} claims row${unknown.length === 1 ? '' : 's'} ${unknown.join(', ')}, which the task does not have or dropped`);
        if (pr.state !== 'MERGED') continue;
        const verdict = verdictOf(pr);
        const unagreed = pr.claim.items.filter(entry => entry.kind === 'done' && ids.has(entry.id) && !settled(entry.id) && !rowsReader().verdictAgrees(verdict, entry.id)).map(entry => entry.id);
        if (unagreed.length) problems.push(`PR #${pr.number} merged claiming row${unagreed.length === 1 ? '' : 's'} ${unagreed.join(', ')}, which ${verdict ? 'its newest G2 verdict does not list' : 'no G2 verdict agrees to'}`);
      }
      facts.set(issue, { states, problems });
    });
    return facts;
  }

  // Closed task pages frozen at close (programme-freeze.cjs): at most FREEZE_PER_PASS a pass, each from
  // the page as drawn now, once nothing can still need it open (freezeReasons) and every Toolkit that
  // may run here reads frozen pages. A day after the close, a reason with no finding of its own raises
  // FREEZE_HELD naming it. A task whose comments or PR comments this pass did not read decides nothing.
  diffFreeze(parent, docs, observed, only, effects, findings) {
    const f = freezer();
    const readersReady = Boolean(this.frozenReadersSince && this.binding.min_toolkit && !versionNewer(this.frozenReadersSince, this.binding.min_toolkit));
    if (only || !this.refreshFacts || !readersReady) return;
    // FREEZE_HELD stores its reasons (fixed kinds, never text) only once every copy may read them.
    const readers = require('./programme-readers.cjs');
    const reasonsReady = readers.readersReady(this.binding, readers.FREEZE_REASONS_READERS_SINCE);
    const held = (issue, detail, reasons, prs = []) => findings.push({ code: 'FREEZE_HELD', issue, fact_at: observed.issues.get(issue)?.closed_at || null, detail,
      ...(reasonsReady ? { diagnostics: { reasons, ...(reasons.includes('open_prs') ? { prs: prs.slice(0, f.HELD_PRS_LIMIT) } : {}) } } : {}) });
    const { STORY } = require('./closing-comments.cjs');
    const history = require('./decision-history.cjs');
    let planned = 0;
    for (const outcome of parent.outcomes) {
      if (this.scope && !this.scope.has(outcome.issue)) continue;
      const issue = observed.issues.get(outcome.issue);
      const doc = docs.get(outcome.issue);
      const comments = observed.comments.get(outcome.issue);
      if (!issue || issue.is_pull_request || issue.state !== 'closed' || !doc || frozenTask(issue, doc) || !Array.isArray(comments)) continue;
      const closedAt = Date.parse(issue.closed_at || '');
      // Only what accounts that can write here wrote counts; an author that could not be read leaves the page as it is.
      const stories = comments.filter(comment => Date.parse(comment.created_at) >= closedAt && String(comment.body || '').includes(STORY)).map(comment => ({ comment }));
      const written = unlessUnread(() => ({ story: lastCounted(stories)?.comment.body ?? null }));
      if (!written) continue;
      const tracked = doc.pr?.number && ['OPEN', 'DRAFT'].includes(observed.prs.get(outcome.issue)?.state) ? [doc.pr.number] : [];
      const openPrs = [...new Set([...(observed.references.get(outcome.issue) || []), ...tracked])].sort((a, b) => a - b);
      const reasons = f.freezeReasons({ readersReady, closed: true, completed: String(issue.state_reason || '').toLowerCase() === 'completed', closedAt: issue.closed_at, now: this.now(),
        lifecycle: doc.lifecycle, openPrsRead: observed.prGraph?.openComplete !== false, openPrs,
        liveGate: jobsOf(doc).live().length > 0, closeDue: findings.some(entry => entry.code === 'CLOSE_DUE' && entry.issue === outcome.issue),
        owedUat: OWED_UAT_STATES.includes(doc.uat?.state),
        pending: effects.some(effect => effect.target?.issue === outcome.issue && effect.kind !== 'detach') || (doc.pending_effects || []).some(effect => effect.state !== 'DONE'),
        // With tidy-up on, a task still natively under its catalogued parent waits for its unlink, whatever
        // holds that unlink (open work under it, a failed write, a pass that held it back).
        underParent: tidyUpPermitted(this.binding) && Boolean(outcome.parent) && issue.parent === outcome.parent,
        story: written.story, rowsLeft: doc.private?.rows ? rowsReader().rowsLeft(doc.private.rows).map(item => item.id) : [] });
      // The one-pass window while an unlink is planned or held back raises nothing for it.
      const unlinking = effects.some(effect => effect.kind === 'detach' && effect.target?.issue === outcome.issue) || this.heldDetaches?.has(outcome.issue);
      const named = reasons.filter(reason => !f.OWN_FINDING.includes(reason.kind) && !(unlinking && reason.kind === 'under_parent'));
      const day = Number.isFinite(closedAt) && Date.parse(this.now()) - closedAt >= f.FREEZE_AFTER_HOURS * 3600000;
      if (reasons.length) {
        if (day && named.length) held(outcome.issue, named.map(reason => reason.text).join('; '), named.map(reason => reason.kind), openPrs);
        continue;
      }
      if (planned >= FREEZE_PER_PASS) continue;
      // The RECORD part: each PR with its newest trusted G2 verdict line, the plan in short, the decision
      // records, the UAT and the closing story.
      let verdicts;
      try { verdicts = (doc.prs || []).length && typeof this.reader.prComments === 'function' ? this.reader.prComments(doc.prs.map(pr => pr.number)) : new Map(); }
      catch (error) { if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; continue; }
      const prs = unlessUnread(() => (doc.prs || []).map(pr => ({ ...pr, verdict: require('./g2-verdict.cjs').newestVerdictLine(verdicts.get(pr.number)) })));
      const options = { repo: this.binding.repository, prefix: this.binding.record_prefix }, tagged = history.traced(outcome.issue, comments, options).filter(({ entry }) => entry.record && (entry.tag || entry.owner));
      const decisions = unlessUnread(() => tagged.filter(({ comment }) => writes(comment)).map(({ entry }) => ({ date: entry.date, record: entry.record, summary: entry.summary, url: entry.url })));
      if (!prs || !decisions) continue;
      const storyText = String(written.story).split(/\r?\n/).filter(line => !line.includes(STORY)).join('\n').trim();
      const rendered = f.renderFrozen({ task: outcome.issue, chain: this.chainFor(parent, outcome.issue), page: issue.body, secret: secretShaped,
        record: { prs, planInShort: f.PLAN_IN_SHORT.exec(storyText)?.[1] || null, decisions, leftOut: tagged.length - decisions.length, unheard: history.unheardText(history.unheard(outcome.issue, comments, options)),
          uat: doc.uat?.state ? `UAT: ${doc.uat.state}${isSha(doc.uat.at_head) ? ` at ${shortSha(doc.uat.at_head)}` : ''}` : null, story: storyText } });
      if (rendered.refused) {
        if (day) held(outcome.issue, rendered.refused, [rendered.reason]);
        continue;
      }
      effects.push({ kind: 'freeze_page', target: { issue: outcome.issue, digest: sha256(issue.body), sha: f.markOf(rendered.body).sha }, body: rendered.body });
      planned += 1;
    }
  }

  // ROWS_CLAIM for each task with rows whose claims this pass read; a task it could not read keeps its
  // open finding as it stands.
  rowsClaims(parent, outcome, observed, findings) {
    const read = observed.rowStates?.get(outcome.issue);
    if (!read) {
      findings.push(...openFindings(parent.attention || []).filter(entry => entry.code === 'ROWS_CLAIM' && entry.issue === outcome.issue).map(entry => ({ code: entry.code, issue: entry.issue, detail: entry.detail })));
      return;
    }
    if (read.problems.length) findings.push({ code: 'ROWS_CLAIM', issue: outcome.issue, detail: read.problems.join('; ') });
  }

  // ROWS_UNTICKED (programme-row-records.cjs): a merged PR's rows line missing, or its whole rows still unticked. The pick
  // reads an open one as the rows chore (boardFacts rowsDue).
  rowsUnticked(parent, outcome, observed, findings, { page = null } = {}) {
    findings.push(...require('./programme-row-records.cjs').rowsUnticked({ issue: outcome.issue, seen: observed.prGraph?.discovery?.get(outcome.issue), comments: observed.comments.get(outcome.issue), page,
      open: this.openRowsUnticked(parent, outcome.issue), since: ROWS_LINE_SINCE, prBody: pr => this.prBody(pr), binding: { ...this.binding, parent_issue: parent.parent_issue }, rows: rowsReader() }));
  }

  openRowsUnticked(parent, issue) { return openFindings(parent.attention || []).find(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === issue) || null; }

  // The DONE WHEN rows a task without rows set, closed as completed, still keeps open, read as the closing
  // check reads them (PR 1935 G2 M1): the page's unticked DONE WHEN rows (programme-rows.cjs closureRows.open,
  // so polish rows under a ROWS heading are out on both sides) less every row the task's merged PRs settle
  // whole (mergedSettled). A PR's claim is the newest record comment naming it, else its body's Rows line.
  // The task's comments are read whenever a merged PR names the task, since a newer record can renumber or
  // cut a claim its body makes (PR 1935 G2 L7); a task with no merged PR costs no read. It runs only for a
  // task closed as completed with a row unticked. [{ id, text }], or null when the page's rows, the task's
  // merged PRs, a body, the comments or a record's author could not be read this pass: the reopen then decides nothing.
  closedRowsLeft(parent, outcome, issue, observed) {
    const { closureRows, mergedSettled, prClaims } = rowsReader();
    const page = closureRows.open(issue.body);
    if (page.unreadable) return null;
    if (!page.rows.length) return [];
    const seen = observed.prGraph?.discovery?.get(outcome.issue);
    if (!seen?.complete || !Array.isArray(seen.merged)) return null;
    if (!seen.merged.length) return page.rows;
    const merged = seen.merged.map(pr => ({ ...pr, body: this.prBody(pr) }));
    if (merged.some(pr => pr.body === null)) return null;
    const claimOf = pr => prClaims(pr.body, { parent: parent.parent_issue, repository: this.binding.repository }).claims.get(outcome.issue) || null;
    const left = recorded => {
      const settled = mergedSettled(merged.map(pr => ({ merged_at: pr.merged_at, claim: recorded(pr) || claimOf(pr) })));
      return page.rows.filter(row => !settled.has(row.id));
    };
    let comments = observed.comments.get(outcome.issue);
    if (!comments) {
      try { comments = this.reader.comments(outcome.issue); } catch (error) { if (STOPS_PASS.has(error.code)) throw error; return null; }
    }
    const records = new (require('./programme-row-records.cjs').RowRecords)(outcome.issue, comments, { rows: rowsReader(), repository: this.binding.repository, prefix: this.binding.record_prefix });
    return unlessUnread(() => left(pr => records.claim(pr)));
  }

  // Work queue and net: what each task's blockers read as now (programme-blocker-findings.cjs), on every pass.
  diffBlockers(parent, docs, observed, findings) {
    findings.push(...require('./programme-blocker-findings.cjs').blockerFindings({ parent, docs, scope: this.scope, facts: this.passBlockerFacts ||= this.blockerFacts(observed),
      readers: newReadersReady(this.binding), helpers: module.exports }));
  }

  // Whether a readable blocker that is not the owner's still holds the task's close. Each is checked itself, never
  // through UNBLOCKED, which a dispose ends and a note beside a met blocker never raises. One that can never be met
  // holds no close either (#1808 row 149): BLOCKER_DEAD says to rewrite it, and the close stays in sight meanwhile. A fact this pass could
  // not read decides nothing: a READY_TO_CLOSE on the list stays.
  closeHeld(doc, observed) {
    const waits = holdingWaits(doc, this.binding.parent_issue).filter(entry => entry.wait && entry.wait.kind !== 'owner').map(entry => entry.text);
    if (!waits.length) return false;
    this.passBlockerFacts ||= this.blockerFacts(observed);
    const results = require('./programme-blockers.cjs').recheck(waits, this.passBlockerFacts, require('../../../repo/scripts/toolkit-version.cjs').compareVersions).entries.map(entry => entry.result);
    return results.some(result => !['met', 'dead', 'unknown'].includes(result)) || (results.includes('unknown')
      && !(this.planContext.parent.attention || []).some(entry => entry.code === 'READY_TO_CLOSE' && entry.issue === doc.issue && entry.state !== 'resolved'));
  }

  // The facts blockers name (programme-blockers.cjs BlockerFacts), each read at most once in a pass:
  // what the pass read already (task issues, their comments), else one GitHub read. A pass stop is
  // never swallowed.
  blockerFacts(observed) {
    const { BlockerFacts } = require('./programme-blockers.cjs');
    return new BlockerFacts({ request: (...args) => this.reader.transport.request(...args), repository: this.binding.repository, prefix: this.binding.record_prefix,
      history: require('./decision-history.cjs'), readComments: n => this.reader.comments(n), issues: observed.issues, comments: observed.comments, stops: STOPS_PASS, pageRows: this.rowMoves?.pageRows ?? rowsReader().pageRows });
  }

  // Work queue: AGENT_UAT_UNSTARTED, a landed task whose owed agent UAT has not started
  // (agentUatUnstarted), bound to the owed UAT's head. Agent UAT starts as each PR lands, in parallel
  // with the gate lane, so there is no quiet wait. It clears once the start (STARTED) or a result is
  // recorded at that head, the UAT is no longer owed, or the head moves (a new finding). An open one
  // makes a new G0 or G1 assignment wait (unstartedAgentUats). A pass that could not read every open
  // PR raises none, since an unread open PR could mean the task has not landed.
  diffAgentUat(parent, docs, observed, only, findings) {
    if (observed.prGraph?.openComplete === false) return;
    for (const outcome of parent.outcomes) {
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) continue;
      if (observed.issues.get(outcome.issue)?.state === 'closed') continue;
      const doc = docs.get(outcome.issue);
      const head = agentUatUnstarted(outcome, doc);
      if (!head) continue;
      const pr = uatPr(doc);
      findings.push({ code: 'AGENT_UAT_UNSTARTED', issue: outcome.issue, head,
        detail: `landed, and its agent UAT on ${pr ? `PR #${pr}` : `head ${shortSha(head)}`} has not started. Controller: start it now in its own lane, in parallel with the gate lane, and record its start (update --issue ${outcome.issue} --patch with private.agent_uat state STARTED, at_head ${head} and where it runs); until then a new G0 or G1 assignment is refused. Or dispose with a reason` });
    }
  }

  // Stale-work net rows read from what the pass already holds (task pages, documents, owner waits),
  // each raised while its condition holds and resolved on the first complete pass where it is gone:
  //   OWNER_OK_CLOSE   an open task whose PR merged, whose only owner wait is a UAT after the agent's UAT
  //                    PASSED, with no gate open (gate_live false), no `Kept open:` mark, no open
  //                    sub-issue and a DONE WHEN with every row ticked; bound to the UAT's head;
  //   PAGE_SHAPE       an open task page that lacks a fixed part (programme-task-shape.cjs), for tasks
//                    opened on or after PAGE_SHAPE_SINCE, or one opened in the last NEAREST_WINDOW_DAYS
//                    with no `Nearest child:` line;
  //   POLISH_CAP       an open task titled `Polish...` with POLISH_CAP rows or more, or any open one while
  //                    two or more are open;
  //   ROWS_UNTICKED    a merged PR's rows line missing, or its whole rows still unticked (rowsUnticked);
  //   CLOSED_ROWS_UNTICKED a task closed as completed with any DONE WHEN or ROWS checkbox row unticked
  //                    (rowTicks). GitHub closes a task on any `Closes` merge (the Merge button, task
  //                    auto-merge, a train, a cloud thread) and anyone can close one by hand, so no
  //                    close path can refuse every such close; the sweep reads every task page however
  //                    it closed. A row moved to another task is ticked with where it went. With
  //                    governance on and min_toolkit at CHILD_REOPEN_READERS_SINCE or later, the pass
  //                    also plans `reopen_child` (INT-TK421-1673): the task reopens with one comment
  //                    naming its rows left (childReopenNotice), at most CHILD_REOPEN_PER_PASS a pass.
  //                    A task without rows set reopens only for DONE WHEN rows no merged PR settled
  //                    whole, the rows the closing check counts (closedRowsLeft), so its last-row
  //                    PR's `Closes` holds and polish rows under a ROWS heading reopen nothing. One closed before
  //                    governance was turned on here is only listed (programme-governance-start.cjs stays);
  //   DONE_WHEN_ROWS_MISSING an open task with no checkbox row under DONE WHEN (rowTicks), so the graph
  //                    shows no Progress count: no DONE WHEN, plain or numbered rows, or none at all;
  //   LIMIT_NOT_HOLDING an open task whose comments the pass read, with an accepted known limit that does
  //                    not hold (openLimitsOf): it counts as an open row, so the finding names why the
  //                    task cannot close. Written once min_toolkit reads the code (newReadersReady).
  // A task the pass did not read is left as it stands (the attention fold holds its findings).
  diffStaleNet(parent, docs, observed, only, findings, effects = [], holds = []) {
    const rows = childRows();
    const now = Date.parse(this.now());
    const inScope = number => !(only && number !== only) && !(this.scope && !this.scope.has(number));
    const readers = require('./programme-readers.cjs');
    const reopenReady = tidyUpPermitted(this.binding) && readers.readersReady(this.binding, readers.CHILD_REOPEN_READERS_SINCE);
    const start = this.governanceStart(parent);
    let reopens = 0;
    // Plans the reopen of a closed task and returns null, or the words that say why it stays closed.
    const reopen = (issue, notice) => {
      if (!reopenReady || reopens >= CHILD_REOPEN_PER_PASS || typeof issue.closed_at !== 'string' || !issue.closed_at) return null;
      const stays = start.stays(issue.closed_at, { holds, target: `#${parent.parent_issue}`, stops: STOPS_PASS });
      if (stays) return stays;
      reopens += 1;
      const marker = `<!-- toolkit-child-reopen:${issue.number}:${issue.closed_at} -->`;
      effects.push({ kind: 'reopen_child', target: { issue: issue.number, closed_at: issue.closed_at, marker, body: childReopenNotice({ issue: issue.number, closedAt: issue.closed_at, ...notice }) } });
      return null;
    };
    const raise = (issue, detail, stays) => findings.push({ code: 'CLOSED_ROWS_UNTICKED', issue: issue.number, detail: `${detail}${stays ? `; ${stays}` : ''}`, ...(typeof issue.closed_at === 'string' ? { fact_at: issue.closed_at } : {}) });
    const read = parent.outcomes.map(outcome => ({ outcome, issue: observed.issues.get(outcome.issue), doc: docs.get(outcome.issue) }))
      .filter(row => row.issue && !row.issue.is_pull_request);
    for (const { outcome, issue, doc } of read) {
      if (!inScope(outcome.issue) || issue.state !== 'closed' || String(issue.state_reason || '').toLowerCase() !== 'completed' || frozenTask(issue, doc)) continue;
      const closed = { ...issue, number: outcome.issue };
      // A task with rows set is read by its rows' saved states.
      if (doc?.private?.rows) {
        const left = rowsReader().rowsLeft(doc.private.rows);
        // A limit that does not hold is named in the finding; only rows left reopen the task.
        const limits = this.openLimitsOf(outcome.issue, issue.body, observed, { closed: true });
        const stays = left.length ? reopen(closed, { rows: left, rowsSet: true }) : null;
        if (left.length || limits.length) raise(closed, `closed as completed with ${left.length ? `row${left.length === 1 ? '' : 's'} ${left.map(item => item.id).join(', ')} not done, dropped or moved` : 'every row settled'}${rows.limitsNote(limits)}`, stays);
        continue;
      }
      const ticks = rows.rowTicks(issue.body);
      const limits = this.openLimitsOf(outcome.issue, issue.body, observed, { closed: true });
      let stays = null;
      if (ticks.unticked && reopenReady && reopens < CHILD_REOPEN_PER_PASS) {
        // A close the kept turn-on time already covers costs no read of its rows.
        const early = start.known(issue.closed_at), left = early ? [] : this.closedRowsLeft(parent, outcome, issue, observed);
        if (early || left?.length) stays = reopen(closed, { rows: left });
      }
      if (ticks.unticked || limits.length) raise(closed, `closed as completed with ${ticks.unticked} of ${ticks.ticked + ticks.unticked} DONE WHEN or ROWS checkbox row(s) unticked${rows.limitsNote(limits)}`, stays);
    }
    // A task this sweep tried and could not read keeps its finding, which says its comments were not read.
    for (const entry of (observed.sweep?.failed || []).map(number => this.openRowsUnticked(parent, number)).filter(Boolean)) findings.push(require('./programme-row-records.cjs').unreadComments(entry));
    const open = read.filter(row => row.issue.state === 'open');
    const waits = new Map(ownerWaits(parent, docs).map(wait => [wait.issue, wait]));
    const polish = open.filter(row => /^Polish\b/i.test(row.issue.title || ''));
    for (const { outcome, issue, doc } of open) {
      if (!inScope(outcome.issue)) continue;
      const body = String(issue.body || '').replace(/\r\n?/g, '\n');
      const wait = waits.get(outcome.issue);
      // A task with rows set has no checkbox rows on its page: it is read by its rows' saved states, every
      // row but the owner's own test settled.
      const rowsSet = Boolean(doc?.private?.rows);
      const limits = this.openLimitsOf(outcome.issue, body, observed);
      const rowsMet = (rowsSet ? !rowsReader().rowsLeft(doc.private.rows, { except: ['You'] }).length : rows.sectionOf(body, rows.DONE_WHEN) && !rows.uncheckedRows(body))
        && !limits.length;
      // A limit that does not hold is named, so a task it holds open is never held silently (PR 1941 G2 L1).
      if (limits.length && Array.isArray(observed.comments?.get(outcome.issue)) && newReadersReady(this.binding)) {
        findings.push({ code: 'LIMIT_NOT_HOLDING', issue: outcome.issue, detail: rows.limitsText(limits) });
      }
      if (wait && wait.agent_uat === 'PASSED' && !wait.after && wait.gate_live === false && wait.pr_state === 'MERGED' && doc && !keptOpen(doc)
        && !issue.open_sub_issues && rowsMet) {
        const head = isSha(wait.uat_head) ? wait.uat_head : wait.head;
        findings.push({ code: 'OWNER_OK_CLOSE', issue: outcome.issue, head, detail: `${wait.pr ? `PR #${wait.pr} merged, ` : ''}agent UAT PASSED${head ? ` at ${shortSha(head)}` : ''}, no gate open and every DONE WHEN row ticked: only the owner's OK to close is left` });
      }
      const created = Date.parse(issue.created_at || '');
      const shape = pageShapeProblems(body, created, now);
      if (shape.length) findings.push({ code: 'PAGE_SHAPE', issue: outcome.issue, detail: `opened ${new Date(created).toISOString().slice(0, 16)}Z: ${shape.join('; ')}` });
      if (polish.some(row => row.outcome.issue === outcome.issue)) {
        const { rows: count, under } = rows.polishRows(body);
        const state = count > rows.POLISH_CAP ? 'over cap' : count === rows.POLISH_CAP ? 'full' : null;
        const several = polish.length > 1 ? `${polish.length} polish tasks open (${polish.map(row => `#${row.outcome.issue}`).join(', ')})` : null;
        if (state || several) findings.push({ code: 'POLISH_CAP', issue: outcome.issue, detail: [state ? `${state}: ${count} rows (${under}), cap ${rows.POLISH_CAP}` : null, several].filter(Boolean).join('; ') });
      }
      this.rowsUnticked(parent, outcome, observed, findings, { page: rowsSet ? null : body });
      if (rowsSet) this.rowsClaims(parent, outcome, observed, findings);
      const ticks = rows.rowTicks(body);
      if (!ticks.done_when.total && !rowsSet) {
        const read = rows.doneWhenRows(body);
        findings.push({ code: 'DONE_WHEN_ROWS_MISSING', issue: outcome.issue, detail: !read.heading ? 'the page has no DONE WHEN section'
          : read.plain.length ? `its DONE WHEN has ${read.plain.length} plain or numbered list row(s) and no checkbox row; done-when-rows --apply converts them`
            : 'its DONE WHEN has no list rows' });
      }
    }
  }

  // PR_UNOWNED and PR_RED_UNOWNED, decided on this pass's own documents (openPrRows). Only a refresh
  // pass of the whole programme reads the open pull requests, so any other holds both codes as they
  // stand; so does an open list not read in full (the repository's) or a store that could not be read
  // (the store's). Report only: nothing here reruns, closes, merges or comments on a pull request.
  diffOpenPrs(parent, docs, observed, findings) {
    const facts = observed.openPrs;
    const openRead = Boolean(facts) && observed.prGraph.openComplete;
    const storeRead = Boolean(facts) && facts.store !== null;
    const boardRead = openRead && Boolean(facts?.boarding);
    this.openPrHolds = attentionEntries(parent).filter(entry => (OPEN_PR_CODES.has(entry.code) && !(entry.kind === 'store' ? storeRead : LANDING_CODES.has(entry.code) ? boardRead : openRead))
      || (entry.code === 'MAIN_RED' && (!boardRead || facts?.boarding?.main_red?.unread === true))).map(entry => entry.id);
    if (!facts) return;
    if (boardRead) {
      // MAIN_RED is a code older Toolkit copies do not know: raised once the binding's min_toolkit reads it.
      const red = facts.boarding.main_red;
      const mainRed = Boolean(red && !red.unread && newReadersReady(this.binding));
      // While main is red at its head, a landing finding says so: nothing lands on it until it is green.
      const redNote = mainRed ? `; main is red at ${shortSha(red.head)} (MAIN_RED): fix main first, then land` : '';
      for (const entry of facts.boarding.ready) findings.push({ code: entry.code, issue: entry.number, head: entry.head, detail: `${entry.detail}${redNote}` });
      if (mainRed) {
        findings.push({ code: 'MAIN_RED', issue: null, head: red.head, detail: `main is red at ${shortSha(red.head)}: required ${red.failing.join(', ')} failed${red.jobs.length ? ` (failing jobs: ${red.jobs.join(', ')})` : ''}` });
      }
    }
    const now = this.now();
    const open = openRead ? observed.prGraph.openListed : [];
    for (const row of openPrRows({ open, storeOpen: facts.store || [], parent, docs, checks: facts.checks, now, binding: this.binding, account: this.reader.ownAccount(), notices: trackedNotices({ open, parent, docs, issues: observed.issues }) })) {
      // A pull request whose opener could not be judged (the login unread) keeps its open finding as it stands.
      if (row.held) this.openPrHolds.push(...attentionEntries(parent).filter(entry => OPEN_PR_CODES.has(entry.code) && !LANDING_CODES.has(entry.code) && entry.kind !== 'store' && entry.issue === row.number).map(entry => entry.id));
      if (!row.code) continue;
      // No title: the report is printed in the sweep's log, and a store's titles are private.
      findings.push({ code: row.code, issue: row.number, ...(row.where === 'store' ? { kind: 'store' } : {}), ...(row.head ? { head: row.head } : {}),
        detail: row.code === 'PR_RED_UNOWNED'
          ? `red at ${shortSha(row.head)}${row.failing.length ? ` (failing: ${row.failing.join(', ')})` : ''}, and no task in progress owns it`
          : row.code === 'DEPENDENCY_PR_OWNER'
            ? `a dependency update, open ${row.opened_at ? `since ${row.opened_at}` : 'at an unread time'} and not armed for auto-merge (${dependencyPolicy(this.binding).auto_merge === 'patch-minor' ? 'its workflow left it for the owner' : 'the programme file leaves Dependabot off'}), and no task in progress owns it`
            : row.notice ? `a review notice, open ${row.opened_at ? `since ${row.opened_at}` : 'at an unread time'}, and no open task row names it: review what it names and record the reviews, never merge it`
            : `${row.code === 'BOT_PR_OPEN' ? 'a bot\'s pull request, ' : ''}open ${row.opened_at ? `since ${row.opened_at}` : 'at an unread time'}, and no task in progress owns it` });
    }
  }

  // MERGE_WAIT_IDLE (INT-TK421-1445, -1526): a merge waiting for the owner's card holds nothing. On a
  // refresh pass that read the open list and the boarding read, for the landings that wait only for the
  // owner (boardingOf owner_wait): each open task with no live gate that waits on such a landing's task
  // (`after`, or a native blocked-by) is named, to start stacked on its branch. It needs no lane count:
  // the live lanes are kept only on the controller's computer, so the free-lane half is the controller's
  // turn-end check (toolkit-owed-check-hook.cjs freeLaneRows, from lanesInUse and freeLanePick), which
  // also says to start a stacked task when a lane frees while every lane is busy. Anything unread holds
  // the open findings and raises none.
  diffMergeWait(parent, docs, observed, findings) {
    const facts = observed.openPrs;
    const held = () => (parent.attention || []).filter(entry => entry.code === 'MERGE_WAIT_IDLE').map(entry => entry.id);
    this.mergeWaitHolds = [];
    if (!facts?.boarding || observed.prGraph?.openComplete !== true || !Array.isArray(facts.boarding.owner_wait)) { this.mergeWaitHolds = held(); return; }
    const waits = facts.boarding.owner_wait.filter(entry => !entry.stuck);
    if (!waits.length) return;
    // A train's members map to the train's wait, so a task waiting on a member's task is found too.
    const byPr = new Map(waits.flatMap(entry => [[entry.number, entry], ...entry.members.map(member => [member, entry])]));
    const board = this.boardFactsFor(parent, docs, observed);
    const live = outcome => workLive(outcome, docs.get(outcome.issue), board);
    const open = outcome => observed.issues.get(outcome.issue)?.state !== 'closed' && !['COMPLETED', 'RETIRED'].includes(statusText(outcome, docs.get(outcome.issue)));
    const waitOf = number => byPr.get(docs.get(number)?.pr?.number) || null;
    for (const outcome of parent.outcomes) {
      if (!open(outcome) || live(outcome) || waitOf(outcome.issue) || rowsHold(outcome, docs.get(outcome.issue), board)) continue;
      const deps = [...new Set([...(outcome.after || []), ...(observed.blockedBy?.get(outcome.issue) || [])])];
      const task = deps.find(number => waitOf(number));
      if (!task) continue;
      const wait = waitOf(task);
      const own = docs.get(task)?.pr?.number;
      findings.push({ code: 'MERGE_WAIT_IDLE', issue: outcome.issue, detail: `waits on #${task}, whose PR #${own !== wait.number ? `${own} rides train #${wait.number}, which` : wait.number} is ready and waits only for the owner's merge card (${wait.reasons[0]}), and has no live gate: start its gate now, stacked on ${wait.branch ? `branch ${wait.branch}` : `#${wait.number}'s branch`} (its PR targets that branch and is retargeted to main once #${wait.number} lands)` });
    }
  }

  // REVIEW_DUE (row 10, INT-TK421-1449), on a refresh pass that read the open list and the boarding read
  // (every head a writer's verdict names on each open pull request): a task whose newest builder (G1)
  // return names a head H that is still open work (on an open pull request, or on a task PR not merged or
  // closed: readyHeadOpen), was not sent back (consumed REOPEN), has no G2 assignment issued after that
  // builder's (gate session order) or only one still unbound an hour after it was issued (never sent its
  // go-ahead), and no verdict for H, neither in its state nor on its pull request (at its current head or
  // an older one). Anything unread holds the open findings and raises none.
  diffReviewDue(parent, docs, observed, findings) {
    const facts = observed.openPrs;
    this.reviewDueHolds = [];
    if (!facts?.boarding || observed.prGraph?.openComplete !== true || !Array.isArray(facts.boarding.reviewed)) {
      this.reviewDueHolds = attentionEntries(parent).filter(entry => entry.code === 'REVIEW_DUE').map(entry => entry.id);
      return;
    }
    const commented = new Set(facts.boarding.reviewed.map(entry => `${entry.number}:${entry.head}`));
    const openHeads = new Set(observed.prGraph.openListed.map(pr => pr.head_sha).filter(isSha));
    for (const outcome of parent.outcomes) {
      const doc = docs.get(outcome.issue);
      if (!doc || observed.issues.get(outcome.issue)?.state === 'closed' || ['COMPLETED', 'RETIRED'].includes(statusText(outcome, doc))) continue;
      for (const { name, doc: view, due } of reviewsDueOf(doc, this.now(), { openHeads })) {
        // A slice may have built more than one pull request, so its return is matched by its own head.
        const { named } = jobsOf(doc);
        const number = (named ? taskPrHeads(doc).headPr.get(due.head) : null) ?? view.pr?.number;
        if (commented.has(`${number}:${due.head}`)) continue;
        const pr = number ? ` (PR #${number}${named ? `, ${sliceText(name)}` : ''})` : '';
        findings.push({ code: 'REVIEW_DUE', issue: outcome.issue, head: due.head,
          detail: due.unbound
            ? `builder ${due.assignment} returned READY at ${shortSha(due.head)}${pr}, and its review ${due.unbound.assignment}, assigned at ${due.unbound.at}, has not bound: send the reviewer its go-ahead, or start it`
            : `builder ${due.assignment} returned READY at ${shortSha(due.head)}${pr}, and no G2 review is assigned or started for that head` });
      }
    }
  }

  // CLOSE_DUE, one per finished gate assignment whose host session is still open (closeDueOf), on
  // every task the pass read, open or closed; kind is the assignment ID. Its host and session go to
  // `this.closeDue` (never into the finding), from which the parent's private close_due is written.
  // A task whose document the pass could not read keeps its CLOSE_DUE findings as they stand.
  diffCloseDue(parent, docs, observed, only, findings) {
    this.closeDue = new Map();
    this.closeDueHolds = [];
    for (const outcome of parent.outcomes) {
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) continue;
      const doc = docs.get(outcome.issue);
      if (!doc) {
        this.closeDueHolds.push(...(parent.attention || []).filter(entry => entry.code === 'CLOSE_DUE' && entry.issue === outcome.issue).map(entry => entry.id));
        continue;
      }
      if (frozenTask(observed.issues.get(outcome.issue), doc)) continue;
      for (const { entry, why } of closeDueOf(doc)) {
        const where = entry.host
          ? `close its ${entry.host} session${entry.session ? '' : '; its session ID was not recorded: find it by the assignment ID or title'}`
          : 'its session was not recorded: find it by the assignment ID or title';
        findings.push({ code: 'CLOSE_DUE', issue: outcome.issue, kind: entry.assignment,
          detail: `${entry.role} assignment ${entry.assignment} on #${outcome.issue} is finished (${why}); ${where}` });
        this.closeDue.set(findingId('reconcile', 'CLOSE_DUE', outcome.issue, null, entry.assignment), { host: entry.host, session: entry.session });
      }
    }
  }
  // Drift (programme-drift.cjs): what fell behind its state with nothing in this pass to fix it. Open
  // task pages and task PR pages are checked from the bodies this pass already holds; a task the
  // sweep left queued for a later pass, or outside this pass's scope, is not checked until it is read.
  diffDrift(parent, docs, observed, effects, findings, holds) {
    const outcomes = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
    const queued = new Set([...(observed.sweep?.left || []), ...(observed.sweep?.failed || [])]);
    const explained = number => holds.some(hold => hold.target === `#${number}`)
      || findings.some(finding => finding.issue === number && drift().EXPLAINING_CODES.has(finding.code));
    const planned = (kind, test) => effects.some(effect => effect.kind === kind && test(effect.target));
    const inFlight = number => [parent, docs.get(number)].flatMap(doc => doc?.pending_effects || [])
      .filter(effect => effect.state !== 'DONE' && effect.target?.issue === number).map(effect => effect.kind);
    const pages = [];
    for (const [number, doc] of docs) {
      const outcome = outcomes.get(number);
      const issue = observed.issues.get(number);
      // A page outside this pass's scope was not read for planning, so nothing could redraw it here.
      if (!outcome || !issue || issue.is_pull_request || issue.state !== 'open' || queued.has(number) || (this.scope && !this.scope.has(number))) continue;
      const found = findStateBlock(issue.body);
      if (found.error) continue;
      // Behind means drawn from an older revision than the stored one, not drawn by an older Toolkit.
      const block = !found.block ? 'missing' : drift().drawnRevision(found.block.body) === doc.revision && !found.block.tampered ? 'current' : 'behind';
      pages.push({ number, block, planned: planned('replace_block', target => target.issue === number), explained: explained(number), holding: inFlight(number) });
    }
    findings.push(...drift().pageDrift(pages));
    const taskPrs = this.prTasks(parent, docs, observed, null);
    const prs = [];
    for (const [pr] of taskPrs) {
      const page = observed.prPages?.get(pr);
      if (!page || !page.is_pull_request || page.state !== 'open') continue;
      const nav = findStateBlock(page.body, NAV_BLOCK_NAME);
      prs.push({ number: pr, nav: nav.error ? 'broken' : nav.block ? 'present' : 'missing', planned: planned('replace_pr_nav', target => target.pr === pr) });
    }
    findings.push(...drift().prNavDrift(prs));
    const context = { parentIssue: parent.parent_issue, catalogued: new Set(outcomes.keys()), registered: new Set(registeredParents(this.binding)) };
    const candidates = drift().referenceCandidates({ references: observed.references, taskPrs: new Set(taskPrs.keys()), knownPrs: new Set(observed.prPages?.keys() || []), ...context })
      .slice(0, drift().REFERENCE_READS)
      .map(candidate => ({ ...candidate, facts: observed.issues.get(candidate.number) || this.readReference(candidate.number) }));
    findings.push(...drift().referenceDrift(candidates, context));
    const tasks = [];
    for (const [number, doc] of docs) {
      const outcome = outcomes.get(number);
      if (!outcome || isFinished(outcome, doc) || /^None:/.test(doc.next_action)) continue;
      const kept = attentionEntries(parent).find(entry => entry.code === 'NEXT_ACTION_STALE' && entry.issue === number && entry.state !== 'resolved') || null;
      tasks.push({ number, kept, open: kept?.state === 'disposed' ? null : kept, ...drift().stepEvents(number, doc, observed, jobsOf(doc)) });
    }
    findings.push(...drift().nextActionDrift(tasks));
  }

  // One task's gates left open after their merge (programme-landed-gates.cjs): the document with each one a PASS covers
  // retired, and the `landed` list the write repeats on the document it reads. The others raise GATE_LEFT_OPEN, once
  // every copy the binding allows reads its facts. A finished task has no board row to put right.
  settleLanded(outcome, doc, observed, journals, findings) {
    if (isFinished(outcome, doc) || observed.issues.get(outcome.issue)?.state !== 'open') return { doc, landed: [] };
    const gates = this.landedGates();
    const { retire, findings: left, unread } = gates.judge(doc, { seen: observed.prGraph?.discovery?.get(outcome.issue), journals });
    if (factsReady(this.binding)) findings.push(...left.map(entry => ({ ...entry, detail: findingFacts().factsText(entry) })));
    if (unread) this.landedHolds.push(...openFindings(this.planContext?.parent?.attention || []).filter(entry => entry.code === 'GATE_LEFT_OPEN' && entry.issue === outcome.issue).map(entry => entry.id));
    return { doc: retire.reduce((next, entry) => gates.retire(next, entry, this.now()), doc), landed: retire };
  }
  landedGates() {
    const { LandedGates } = require('./programme-landed-gates.cjs');
    return new LandedGates({ jobsOf, changeJob, logGate, assignmentRole, readComments: number => {
      try {
        const { comments } = this.reader.boardingFacts([number], { whole: false }).pulls.get(number);
        const account = this.reader.ownAccount();
        const own = account.known ? account.ownComments(comments) : null;
        // The authors judge() needs are asked for here, so one that could not be read is an unread verdict.
        const { lastPosted, newestVerdict } = require('./g2-verdict.cjs');
        const newest = lastPosted(own) && newestVerdict(own);
        // The newest hundred are read: with no verdict in a full read, an older one may stand past it.
        return own && comments.length >= 100 && !newest ? null : own;
      } catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return null; }
    } });
  }

  // One issue a task PR names, read for the drift check; an issue that cannot be read is skipped.
  readReference(number) {
    try { return this.reader.issue(number); }
    catch (error) { if (!error.code || error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; return null; }
  }

  // Row 14: the tasks waiting for sign-off (every row done, no open PR), and `also`, whose merged PRs still owe an owner test or
  // are not all read (programme-owed-tests.cjs). Such a task is read on every sweep (queuedReads). A portable copy without the
  // UAT reader knows none (null).
  owedMergedOf(parent, docs, observed, also = []) {
    const uatState = uatLineReader();
    if (!uatState) return null;
    const { OwedTests } = require('./programme-owed-tests.cjs');
    const stored = issue => (this.snapshot ? this.store.snapshotDoc(this.snapshot, 'child', issue).doc : null);
    return new OwedTests({ uatState, takenBack: OwedTests.takenBackBy(this.reader.transport, this.binding.repository), prBody: pr => this.prBody(pr), comments: issue => this.reader.comments(issue), links: issues => this.reader.issuePullRequestLinks(issues, () => {}), extra: read => this.extraRead(read), stored, page: { findStateBlock, graphRowIssue: archiveTools().graphRowIssue, graphRowCells: archiveTools().graphRowCells, shownRevisions } })
      .of(closeCandidates(parent, docs, also), observed, observed.issues.get(parent.parent_issue)?.body);
  }

  // The board facts (boardFacts) for `docs` in the pass that observed `observed`: one reader per pass,
  // seeded with the journals the pass read, so the pass has one clock and reads each journal once.
  boardFactsFor(parent, docs, observed) {
    if (!this.boardReaders) this.boardReaders = new WeakMap();
    if (!this.boardReaders.has(observed)) this.boardReaders.set(observed, new BoardFactsReader({ store: this.store, now: this.now(), ...boardVerdictsOf(observed), owedMerged: this.owedMergedOf(parent, docs, observed) }).seed(observed.journals));
    return { ...this.boardReaders.get(observed).facts(this.rowChecks?.over(parent) ?? parent, docs), titles: observed.titles };
  }

  // Every journal file for a child; only its live assignments' journals are read in full.
  // `listed`: the task's journal files from a batched listing (journalListings), else listed here.
  readJournals(doc, listed = null) {
    const live = jobsOf(doc).liveAssignments();
    const files = (listed || this.store.listJournals(doc.issue)).map(file => {
      if (!live.has(file.assignment)) return { ...file, doc: null };
      try { return { ...file, doc: this.store.readJournal(doc.issue, file.name).doc }; }
      catch (error) { return { ...file, doc: null, error: error.code || 'UNREADABLE' }; }
    });
    return { files };
  }

  // The child document with observed PR facts and checkpoint journals applied (pure apart from
  // reading `observed`).
  desiredChild(outcome, existing, observed) {
    let child = existing ? clone(existing) : newChild({ repository: this.binding.repository, outcome });
    let checks = null;
    const issue = observed.issues.get(outcome.issue);
    if (this.refreshFacts && issue && !issue.is_pull_request) child = copyIssueLifecycle(child, issue);
    if (observed.additions?.some(entry=>entry.issue === outcome.issue)) child.added_by_sweep = true;
    if (observed.prGraph?.discovery.get(outcome.issue)?.complete && observed.prGraph.histories.has(outcome.issue)) child.prs = observed.prGraph.histories.get(outcome.issue);
    // A finished outcome with no completion time takes the issue's close time, once.
    const closedAt = observed.issues.get(outcome.issue)?.closed_at;
    if (!child.completed_at && closedAt && (TERMINAL_LIFECYCLES.includes(child.lifecycle) || ['COMPLETED', 'RETIRED'].includes(outcome.class))) child.completed_at = closedAt;
    const pr = observed.prs.get(outcome.issue);
    if (pr) {
      checks = evaluateChecks({ head: pr.head, rollupOid: pr.rollupOid, contexts: pr.contexts, complete: pr.complete, workflows: pr.workflows, configured: this.binding.required_checks });
      child.pr = { number: pr.number, state: pr.state, head: pr.head,
        checks: { state: checks.state, required_total: checks.required_total, required_passed: checks.required_passed, at_head: checks.at_head } };
      // The open PR this pass recorded on an unrecorded task also gives its branch and head; apply
      // moves a PLANNED task to ACTIVE.
      const record = observed.prGraph?.discovery.get(outcome.issue)?.record;
      if (record?.selected === pr.number) child.candidate = { ...child.candidate, branch: record.branch, head: record.head };
      // A refresh lets the recorded head follow a push while nothing is bound to it yet, so a new push
      // raises no PR_HEAD_MOVED when there is no gate return, review or UAT to re-check.
      else if (this.refreshFacts && ['OPEN', 'DRAFT'].includes(pr.state) && isSha(pr.head) && isSha(child.candidate?.head) && child.candidate.head !== pr.head && headUnbound(child)) {
        child.candidate = { ...child.candidate, head: pr.head };
      }
    }
    const seen = observed.prGraph?.discovery.get(outcome.issue);
    child = (observed.openReads ??= openPrReads(this.binding, observed)).note(notePrHeads(child, seen?.complete ? seen.heads : []));
    // The rows' states this pass worked out from GitHub facts (rowFacts) are kept with the rows, so the
    // table and the count draw the same whether or not a later pass can read the facts.
    const states = observed.rowStates?.get(outcome.issue)?.states;
    if (states && child.private?.rows) child.private = { ...child.private, rows: { ...child.private.rows, facts: { ...child.private.rows.facts, states } } };
    child = noteDoneWhen(child, issue, closed => this.openLimitsOf(outcome.issue, issue.body, observed, { closed }));
    // A thawed page: the state's frozen entry goes once the open page shows no frozen part.
    if (child.private?.frozen && issue?.state === 'open' && typeof issue.body === 'string' && !freezer().markOf(issue.body) && !/^# RECORD[ \t]*$/m.test(issue.body)) {
      child.private = { ...child.private };
      delete child.private.frozen;
    }
    // One-time cleanup of the removed lane homes (#1808 row 201): a borrowed-lane record an older Toolkit wrote names no
    // lane now, so the pass drops it (the write step applies it). Remove both once a full pass has run on every governed
    // repository after this release.
    if (child.private?.lane_borrow !== undefined) {
      child.private = { ...child.private };
      delete child.private.lane_borrow;
    }
    // What this computer sees of the chats of the task's live gates (programme-chat-signs.cjs), read once a pass.
    if (this.chatSigns && existing) child = this.chatSigns.note(child);
    const journals = observed.journals?.get(outcome.issue) || null;
    if (!journals) return { doc: noteStarted(child, this.now()), checks, journals, findings: [], holds: [] };
    const folded = foldJournals(child, journals);
    return { doc: noteStarted(folded.doc, this.now()), checks, journals, findings: folded.findings, holds: folded.holds };
  }

  diffChild(outcome, existing, desired, checks, observed, findings, effects, journals = null, landed = []) {
    const issueNumber = outcome.issue;
    const issue = observed.issues.get(issueNumber);
    const discovery = observed.discovery.get(issueNumber);
    const backfill = discovery?.backfill;
    if (discovery && !discovery.complete) findings.push({ code: 'PR_DISCOVERY_INCOMPLETE', issue: issueNumber, detail: discovery.detail });
    else if (discovery && !backfill && backfillEligible(outcome,existing) && !existing?.closed_by_sweep && !discovery.candidates?.length) findings.push({ code: 'COMPLETED_PR_MISSING', issue: issueNumber, fact_at: issue?.closed_at || null, detail: 'Complete discovery found no matching merged PR. Controller: check the completed task references.' });
    if (!issue || issue.is_pull_request) {
      findings.push({ code: 'ISSUE_MISSING', issue: issueNumber, detail: issue ? 'the number is a pull request' : 'the issue could not be read' });
      return;
    }
    const record = discovery?.complete && discovery.record ? { record: discovery.record } : {};
    if (!record.record && existing && isSha(existing.candidate?.head) && isSha(desired.candidate?.head) && existing.candidate.head !== desired.candidate.head) record.follow = { from: existing.candidate.head, to: desired.candidate.head };
    if (!existing) effects.push({ kind: 'create_state', target: { issue: issueNumber }, doc: desired, ...(backfill ? { backfill } : {}), ...record });
    else {
      const fields = Object.keys({ ...existing, ...desired }).filter(key => !['revision', 'volatile', 'pending_effects', ...(this.refreshFacts ? CLOSE_FIELDS : [])].includes(key)
        && JSON.stringify(canonical(existing[key])) !== JSON.stringify(canonical(desired[key])));
      if (fields.length) effects.push({ kind: 'update_state', target: { issue: issueNumber }, fields, doc: desired, ...(journals ? { journals } : {}), ...(landed.length ? { landed } : {}), ...(backfill ? { backfill } : {}), ...(discovery?.replacement ? { replacement: discovery.replacement } : {}), ...record });
    }
    const start = existing || newChild({repository:this.binding.repository,outcome});
    if (this.refreshFacts && CLOSE_FIELDS.some(key=>JSON.stringify(start[key]) !== JSON.stringify(desired[key]))) {
      effects.push({kind:'copy_child_lifecycle',target:{issue:issueNumber}});
      if (issue.state === 'open' && start.closed_by_sweep) findings.push({code:'CHILD_REOPENED',issue:issueNumber});
    }
    // A close as completed that already has its closing story after the close needs no confirming: the
    // story is the closer's account. The comments are the ones this pass already read for the task.
    const story = issue?.closed_at && (observed.comments.get(issueNumber) || []).length
      && require('./closing-comments.cjs').marked(observed.comments.get(issueNumber), { closed_at: issue.closed_at }, require('./closing-comments.cjs').STORY);
    if (this.refreshFacts && desired.closed_by_sweep && desired.lifecycle === 'DONE' && !completionAccepted(desired) && !acceptanceLogged(desired) && !story) findings.push({code:'CLOSED_WITHOUT_ACCEPTANCE',issue:issueNumber,fact_at:issue.closed_at || null});
    // Native parent. A closed COMPLETED or RETIRED task needs none: GitHub caps a parent at 100
    // sub-issues, so closed tasks may leave it. They are never attached or moved back; a reopen
    // makes the parent required again.
    // Only a task with no open work under it: a detached task would hide its open sub-issues from
    // the parent's native tree, and parent completion walks that tree.
    const plan = this.planContext;
    const nativeOptional = issue.state === 'closed' && isFinished(outcome, desired)
      && !(issue.open_sub_issues > 0) && !(observed.subIssues.get(issueNumber) || []).some(sub => observed.issues.get(sub.number)?.state !== 'closed')
      && Boolean(plan) && !hasUnfinishedDescendant(plan.parent, issueNumber, number => plan.children.get(number)?.doc || null, number => observed.issues.get(number));
    if (outcome.parent && !nativeOptional) {
      if (issue.parent === null) {
        findings.push({ code: 'NATIVE_PARENT_MISSING', issue: issueNumber, detail: `expected under #${outcome.parent}` });
        effects.push({ kind: 'attach', target: { issue: issueNumber, parent: outcome.parent }, childId: issue.id });
      } else if (issue.parent !== outcome.parent && typeof issue.parent === 'number' && issue.parent !== this.binding.parent_issue && registeredParents(this.binding).includes(issue.parent)) {
        // Another registered parent owns it natively: never move it across programmes.
        findings.push({ code: 'DUPLICATE_HIERARCHY', issue: issueNumber, detail: `catalogued under #${this.binding.parent_issue} but natively under the registered parent #${issue.parent}; not moved, the controller decides` });
      } else if (issue.parent !== outcome.parent) {
        findings.push({ code: 'NATIVE_PARENT_WRONG', issue: issueNumber, detail: `under ${typeof issue.parent === 'number' ? `#${issue.parent}` : issue.parent}, expected #${outcome.parent}` });
        effects.push({ kind: 'reparent', target: { issue: issueNumber, parent: outcome.parent }, childId: issue.id, from: issue.parent });
      }
    } else if (outcome.parent && issue.parent === outcome.parent && tidyUpPermitted(this.binding)) {
      // A finished task still under its parent leaves it once nothing can still need it there: no
      // open or draft PR tracks or names it, and the open PR list was read in full.
      const pr = observed.prs.get(issueNumber);
      const openPr = (pr && ['OPEN', 'DRAFT'].includes(pr.state)) || ((observed.detachHolds || observed.references).get(issueNumber) || []).length > 0;
      if (!openPr && observed.prGraph?.openComplete !== false) {
        findings.push({ code: 'NATIVE_DETACH_FINISHED', issue: issueNumber, detail: `closed and finished with no open work or PR; detached from #${outcome.parent} to keep room under GitHub's sub-issue cap` });
        effects.push({ kind: 'detach', target: { issue: issueNumber, parent: outcome.parent }, childId: issue.id });
      }
    } else if (!outcome.parent && issue.parent !== null) {
      findings.push({ code: 'NATIVE_PARENT_UNEXPECTED', issue: issueNumber, detail: `natively under #${issue.parent} but the catalogue names no parent; not changed` });
    }
    // Dependencies are read and shown; they never imply parentage.
    const blockers = observed.blockedBy.get(issueNumber) || [];
    if (blockers.length && !outcome.parent) {
      findings.push({ code: 'DEPENDENCY_IMPLIES_PARENT', issue: issueNumber, detail: `blocked by ${blockers.map(n => `#${n}`).join(', ')}; a dependency never sets a parent (refused)` });
    }
    // PR head and checks.
    const pr = observed.prs.get(issueNumber);
    if (pr) {
      if (pr.state === 'MERGED' && checks.state === 'GREEN' && checks.at_head === pr.head && issue.state === 'open') {
        // The gate and the review are those of the job that holds the merged pull request (TaskJobs final).
        const last = jobsOf(desired).final();
        const gate = last.gate.role;
        const gateAccepted = currentGateAccepted(last);
        const accepted = completionAccepted(desired);
        const uat = desired.uat.state ? uatText(desired) : null;
        const review = last.review.state ? reviewText(last) : null;
        // Closable as completed: G1-or-later acceptance, UAT settled at the head, every review verdict at the
        // head passed, merged into the default branch (a staged PR uses Refs) and no open sub-issue.
        const headVerdicts = (last.review.verdicts || []).filter(verdict => verdict.head === pr.head);
        const reviewSettled = review === 'PASSED' ? headVerdicts.every(verdict => verdict.verdict === 'PASSED') : review === null && !(last.review.verdicts || []).length;
        const openSubs = issue.open_sub_issues > 0 || (observed.subIssues.get(issueNumber) || []).some(sub => observed.issues.get(sub.number)?.state !== 'closed');
        const closable = accepted && closableUat().includes(uat) && reviewSettled && Boolean(pr.base) && pr.base === pr.default_branch && !openSubs;
        // A task with rows set is ready to close only once every row is done, dropped or moved; one with no
        // rows set, once no DONE WHEN row on its page is open (it fired on pages with 10 and 2 open, 3 Dec 2026).
        // An accepted known limit that does not hold counts as an open row (INT-TK421-1583). A task that waits on
        // a readable blocker that is not met, and not the owner's, is not ready either (closeHeld).
        if (!this.closeHeld(desired, observed) && (desired.private?.rows ? !rowsReader().rowsLeft(desired.private.rows).length : !childRows().uncheckedRows(issue.body)) && !this.openLimitsOf(issueNumber, issue.body, observed).length) findings.push({ code: 'READY_TO_CLOSE', issue: issueNumber, pr: pr.number, head: pr.head, fact_at: pr.merged_at || null, gate, gate_accepted: gateAccepted, accepted, closable, uat, review,
          detail: `PR #${pr.number} merged, checks GREEN at ${shortSha(pr.head)}; ${gate || 'unassigned gate'} ${gateAccepted ? 'acceptance recorded' : 'not accepted'}${progressNote(desired, issue.body)}${require('./programme-fix-items.cjs').fixNote(issue.body, pageLayout())}` });
      }
      if (desired.candidate.head && pr.state !== 'MERGED' && pr.state !== 'CLOSED' && desired.candidate.head !== pr.head) {
        findings.push({ code: 'PR_HEAD_MOVED', issue: issueNumber, head: pr.head, detail: `candidate ${shortSha(desired.candidate.head)}, PR #${pr.number} head ${shortSha(pr.head)}; review and UAT evidence at the old head is STALE_HEAD` });
      }
      if (pr.state === 'OPEN' || pr.state === 'DRAFT') {
        const code = { GREEN: 'CHECKS_GREEN_AT_HEAD', PENDING: 'CHECKS_PENDING', RED: 'CHECKS_RED', UNKNOWN: 'CHECKS_UNKNOWN' }[checks.state];
        const detail = checks.reason || [checks.failing.length ? `failing: ${checks.failing.join(', ')}` : '', checks.missing.length ? `missing: ${checks.missing.join(', ')}` : '', `${checks.required_passed}/${checks.required_total} required passed at ${shortSha(checks.at_head)}`].filter(Boolean).join('; ');
        findings.push({ code, issue: issueNumber, ...(code === 'CHECKS_RED' ? { head: checks.at_head || pr.head } : {}), detail });
      }
    }
    // Document versus issue.
    if (this.refreshFacts && !desired.closed_by_sweep && TERMINAL_LIFECYCLES.includes(desired.lifecycle) && issue.state === 'closed'
      && desired.lifecycle !== (String(issue.state_reason || '').toUpperCase() === 'COMPLETED' ? 'DONE' : 'RETIRED')) {
      findings.push({code:'CHILD_STATE_CONFLICT',issue:issueNumber,fact_at:issue.closed_at || null,detail:`controller state ${desired.lifecycle} disagrees with the issue close reason; the controller lifecycle is kept`});
    }
    if ((desired.lifecycle === 'DONE' || this.refreshFacts && desired.lifecycle === 'RETIRED') && issue.state === 'open') findings.push({ code: 'CHILD_STATE_CONFLICT', issue: issueNumber, detail: `the state document says ${desired.lifecycle} but the issue is open` });
    if (!['DONE', 'RETIRED'].includes(desired.lifecycle) && issue.state === 'closed') findings.push({ code: 'CHILD_STATE_CONFLICT', issue: issueNumber, fact_at: issue.closed_at || null, detail: `the issue is closed but the state document says ${desired.lifecycle}` });
    // A merged PR on an open task with rows still open is one slice of more to come, not a conflict; with
    // every row done (or no rows) and no accepted completion it is.
    const rowsOpen = issue.state === 'open' && ((desired.private?.rows ? rowsReader().rowsLeft(desired.private.rows).length > 0 : childRows().uncheckedRows(issue.body) > 0)
      || this.openLimitsOf(issueNumber, issue.body, observed).length > 0);
    if (pr?.state === 'MERGED' && !TERMINAL_LIFECYCLES.includes(desired.lifecycle) && !completionAccepted(desired) && !rowsOpen) {
      findings.push({ code: 'CHILD_STATE_CONFLICT', issue: issueNumber, detail: `PR #${pr.number} is merged but no accepted completion is recorded` });
    }
  }

  // Native siblings follow the Programme Graph order.
  diffOrder(parent, observed, effects, findings, plannedParents, docs) {
    const graph = graphOrder(parent, docs, observed.issues);
    const catalogued = new Set(parent.outcomes.map(outcome => outcome.issue));
    for (const [parentNumber, list] of observed.subIssues) {
      for (const sub of list) {
        if (!catalogued.has(sub.number) && sub.number !== parent.parent_issue) {
          findings.push({ code: 'NATIVE_CHILD_UNKNOWN', issue: sub.number, detail: `natively under #${parentNumber} but not in the outcome catalogue; not changed` });
        }
      }
      const desired = graph.filter(outcome => outcome.parent === parentNumber).map(outcome => outcome.issue);
      // Simulate the planned attaches (appended at the end) and moves away.
      const current = list.map(sub => sub.number).filter(number => plannedParents.get(number) === undefined || plannedParents.get(number) === parentNumber);
      for (const [number, target] of plannedParents) if (target === parentNumber && !current.includes(number)) current.push(number);
      const moves = orderMoves(current, desired);
      if (moves.length) findings.push({ code: 'NATIVE_ORDER_DRIFT', issue: parentNumber, detail: `${moves.length} move(s) to match the catalogue order` });
      for (const move of moves) effects.push({ kind: 'reorder', target: { parent: parentNumber, ...move } });
    }
  }

  // A task page's own task name, the topic its untopiced comments fall under (null for the parent).
  topicFor(parent, number, issues = new Map()) {
    if (number === parent.parent_issue) return null;
    const outcome = parent.outcomes.find(entry => entry.issue === number);
    return outcome ? taskTitle(outcome, issues.get(number)) : null;
  }

  // The titles of the tasks a pass draws in the programme's tables without reading their issues (finished ones off
  // the native list, or all but one on a single-task pass), read live in one request a hundred.
  unreadTitles(outcomes, read) {
    const unread = outcomes.map(outcome => outcome.issue).filter(number => !read.has(number));
    return unread.length ? this.reader.taskTitles(unread) : new Map();
  }

  // The links block for a task page (null for the parent page).
  navFor(parent, number, docs) {
    if (number === parent.parent_issue) return null;
    return renderNavBlockBody(this.chainFor(parent, number), docs.get(number)?.pr?.number || null);
  }

  // The programme parent, any catalogued parents in between, then the task.
  chainFor(parent, number) {
    const outcomes = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
    const chain = [number];
    const seen = new Set(chain);
    for (let at = outcomes.get(number)?.parent; at && at !== parent.parent_issue && outcomes.has(at) && !seen.has(at); at = outcomes.get(at).parent) {
      chain.unshift(at);
      seen.add(at);
    }
    chain.unshift(parent.parent_issue);
    return chain;
  }

  // `titles` maps a PR number to the title this pass read; a PR it did not read keeps the title its
  // task page already shows, so a pass that reads no titles changes no page. A task with rows set also
  // gets its ROWS block, kept in `this.rowsBlocks` with the digest of the list it replaces.
  renderAll(parent, children, issues, titles, facts) {
    const outcomes = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome]));
    const blocks = new Map([[parent.parent_issue, renderParentBlockBody(parent, children, issues, facts)]]);
    this.rowsBlocks = new Map();
    for (const child of children.values()) {
      const shown = new Map([...pageTitles(issues?.get(child.issue)?.body), ...titles]);
      blocks.set(child.issue, renderChildBlockBody(child, outcomes.get(child.issue), shown));
      const rows = renderRowsBlockBody(child);
      if (rows) this.rowsBlocks.set(child.issue, { body: rows, taken: child.private.rows.taken });
    }
    return blocks;
  }

  // The PR titles a pass read: its PR lists and task links, and the PRs it read one by one.
  passTitles(observed) {
    const titles = new Map(observed?.prGraph?.titles || []);
    for (const pr of observed?.prs?.values?.() || []) if (pr?.title && isInt(pr.number, 1)) titles.set(pr.number, pr.title);
    return titles;
  }

  // The link to a page's handover file in the private store (programme-handover.cjs), or null when
  // the binding names no GitHub store.
  handoverLink(number) {
    const store = this.binding.store;
    if (store?.kind !== 'github' || !store.repository || !store.branch) return null;
    return require('./programme-handover.cjs').handoverUrl(store, number);
  }

  // The link to a saved page copy in the private store, from the copy's SHA-256 (the one page-copy
  // format: page-copies/issue-<n>/<sha256>.md), or null when the binding names no GitHub store.
  pageCopyLink(number) {
    const store = this.binding.store;
    if (store?.kind !== 'github' || !store.repository || !store.branch) return null;
    const file = `${store.path || ''}page-copies/issue-${number}/`;
    return digest => `https://github.com/${store.repository}/blob/${encodeURIComponent(store.branch)}/${`${file}${digest}.md`.split('/').map(encodeURIComponent).join('/')}`;
  }

  // The parent page puts the Programme Graph right under the CURRENT summary (the binding's
  // projection places the summary); task pages put their status block right under the title.
  placementFor(number) {
    return number === this.binding.parent_issue ? { ...(this.binding.projection || {}), after_block: CURRENT_BLOCK_NAME } : {};
  }

  // A task page's TRACE block body; the programme page has none (null).
  traceBodyFor(number, comments, page) {
    return number === this.binding.parent_issue ? null : renderTraceBlockBody(number, comments, this.binding.repository, this.handoverLink(number), page, this.binding.record_prefix);
  }

  // Whether a reopened page whose mark was taken out by hand is still to be thawed: the state says it
  // was frozen and the page still shows its RECORD part. A page with its mark is thawed by the layout.
  thawing(number, source) {
    return Boolean(this.thawPages?.has(number)) && /^# RECORD[ \t]*$/m.test(String(source || ''));
  }

  // The body with the state block and the TRACE block written (see projectTrace).
  projectBody(number, source, stateBody, comments, version, navBody = null, currentBody = null, topic = null, topicCommentBudget = MAX_TOPIC_COMMENTS_PER_PASS, page = null) {
    if (number === this.binding.parent_issue) return this.projectParentPage(number, source, stateBody, comments, version, navBody, currentBody, topic, topicCommentBudget, page);
    return this.projectTrace(number, source, stateBody, comments, version, navBody, currentBody, topic, topicCommentBudget, { relay: page?.relay === true });
  }

  // Whether a task page may be re-laid into the fixed order: only an open task, and never a page
  // holding a secret-shaped value (its copy could not be saved). `reason` is set for a refusal the
  // controller should hear about.
  taskRelay(number, page) {
    if (number === this.binding.parent_issue || !page || page.is_pull_request) return { relay: false, reason: null };
    if (page.state !== 'open') {
      // A closed task keeps its text where it is; one already in the fixed order stays in it.
      try { return { relay: pageLayout().inOrder(page.body), reason: null }; }
      catch (error) { if (error.code !== 'PAGE_LAYOUT_HELD') throw error; return { relay: false, reason: null }; }
    }
    const errors = [];
    screenSecrets(errors, page.body, 'page');
    return errors.length ? { relay: false, reason: 'the page holds a secret-shaped value, so no copy of it can be saved' } : { relay: true, reason: null };
  }

  // Marked notes (`## Archive`) leave the page only on a full pass, and only when the whole move fits
  // this pass: otherwise the page is projected with the notes still on it. `noteKeys` names the
  // current area's parts either way, so their pending comments are kept for the next pass.
  projectParentPage(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, page) {
    let scan = page?.only ? { kind: 'none' } : archiveTools().noteArea(source);
    if (scan.kind === 'area' && secretShaped(source)) scan = { kind: 'unsafe', reason: 'secret_like' };
    // The saved copy must be the page byte for byte, so a page that UTF-8 cannot carry moves nothing.
    if (scan.kind === 'area' && Buffer.from(source, 'utf8').toString('utf8') !== source) scan = { kind: 'unsafe', reason: 'control_character' };
    // A comment set aside for this exact text is used again only while it still reads as written.
    // Otherwise nothing is posted for the same text again: a host that alters it would alter it each pass.
    if (scan.kind === 'area' && (page?.parent?.page_archive || []).some(entry => entry.kind === 'note' && entry.state === 'withdrawn' && entry.comment_id
      && scan.parts.some(part => part.key === entry.key) && !(comments || []).some(comment => comment.id === entry.comment_id && archiveTools().digest(comment.body) === entry.digest))) scan = { kind: 'unsafe', reason: 'comment_not_exact' };
    const noteKeys = scan.kind === 'area' ? scan.parts.map(part => part.key) : [];
    // A run that leaves the archive to the App (archiveTurn) draws the page from the verified
    // parts and moves no notes. Only when the rows it leaves on the page would fill it, and a full
    // pass would fit, is the page held for the next sweep run (`archiveWaits`), not called too large.
    // Past the safe limit it is near the limit only when the sweep's full pass would be too, so it
    // neither raises a finding the sweep clears nor resolves one the sweep would keep.
    if (page?.readOnlyArchive) {
      const kept = this.projectParentLayout(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, page, null);
      const unsafe = scan.kind === 'unsafe' ? { noteUnsafe: scan.reason } : {};
      const safe = Math.min(SAFE_LIMIT, this.threshold);
      if (kept.body.length < safe) return { ...kept, noteKeys, ...unsafe };
      if (kept.body.length < this.threshold) {
        const sweep = this.projectParentPage(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, { ...page, readOnlyArchive: false });
        return { ...kept, noteKeys, ...unsafe, ...(sweep.refused || sweep.body.length >= safe ? { nearLimit: true } : {}) };
      }
      const full = this.projectParentPage(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, { ...page, readOnlyArchive: false, keepNotes: true });
      if (full.refused || full.body.length >= this.threshold) return { ...full, archive: [], noteKeys, ...unsafe };
      return { ...kept, noteKeys, archiveWaits: true, ...unsafe };
    }
    // A pass that stopped for time finishes its redraw but moves no notes: they wait for a full pass.
    if (scan.kind === 'area' && !page?.keepNotes) {
      const cut = this.projectParentLayout(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, page, scan);
      if (!cut.refused && cut.budgetFits && cut.body.length < this.threshold) return { ...cut, noteKeys, noteCut: true };
    }
    const kept = this.projectParentLayout(number, source, stateBody, comments, version, navBody, currentBody, topic, postBudget, page, null);
    return { ...kept, noteKeys, ...(scan.kind === 'unsafe' ? { noteUnsafe: scan.reason } : {}) };
  }

  projectParentLayout(number, fullSource, stateBody, comments, version, navBody, currentBody, topic, postBudget, page, notes) {
    const archive = page?.parent?.page_archive || [];
    // A single-issue pass and a run that leaves the bot's archive alone use only verified parts.
    const registeredOnly = Boolean(page?.only || page?.readOnlyArchive);
    const source = notes ? fullSource.slice(0, notes.start) + fullSource.slice(notes.end) : fullSource;
    const date = sgtDate(this.now());
    const noteParts = (notes?.parts || []).map(part => ({ ...part, title: archive.find(entry => entry.key === part.key)?.title
      || `Notes archived ${date} (part ${part.key.split('-').at(-1)} of ${notes.parts.length})` }));
    const rowLines = stateBody.split('\n').filter(line => archiveTools().graphRowIssue(line) !== null);
    const rows = rowLines.map(text => ({ text, issue: archiveTools().graphRowIssue(text), group: archiveTools().statusGroup(archiveTools().graphRowCells(text)[2]) }));
    // What leaves the page, in this order: retired rows, completed rows oldest first, then open rows from the
    // end of the list, the highest queue number first whatever its status, so the page keeps its top.
    const inGroup = group => rows.filter(row => row.group === group);
    const finishedRows = [...inGroup('RETIRED'), ...inGroup('COMPLETED')];
    const openRows = inGroup(archiveTools().OPEN_GROUP).reverse();
    const candidates = [...finishedRows, ...openRows];
    const moved = [];
    let tracePaging = false;
    const safe = Math.min(SAFE_LIMIT, this.threshold);
    const build = () => {
      const selected = new Set(moved.map(row => row.issue));
      const graphs = archiveTools().graphComments(rows.filter(row => selected.has(row.issue)), graphHeader());
      // Empty parts remain registered and are updated in place, never deleted or linked as rows.
      for (const entry of archive.filter(entry => entry.kind === 'graph' && !graphs.some(part => part.key === entry.key))) {
        graphs.push({ key: entry.key, kind: 'graph', group: entry.group, title: entry.group,
          body: `${archiveTools().marker(entry.key)}\n# Programme graph: ${archiveTools().groupHeading(entry.group)}\n\nNo rows are archived in this part.\n`, count: 0 });
      }
      const parts = [...graphs, ...noteParts];
      const posts = parts.filter(part => !archive.some(entry => entry.key === part.key && entry.comment_id)).length;
      const entryFor = part => archive.find(entry => entry.key === part.key);
      const commentId = part => entryFor(part)?.comment_id || '9'.repeat(19);
      const link = part => commentLink(issueUrl(this.binding.repository, number), commentId(part));
      // One link line under the table: earlier completed rows, retired rows, then the open rows moved for
      // size, each with its count and further parts.
      const summary = [['COMPLETED', 'Earlier completed'], ['RETIRED', 'Retired'], [archiveTools().OPEN_GROUP, 'More open tasks']].map(([group, label]) => {
        const parts = graphs.filter(part => part.group === group && part.count);
        const count = parts.reduce((sum, part) => sum + part.count, 0);
        return count ? `[${label} (${count})](${link(parts[0])})${parts.slice(1).map((part, i) => ` [part ${i + 2}](${link(part)})`).join('')}` : null;
      }).filter(Boolean);
      const hidden = new Set(moved.map(row => row.issue));
      let graph = stateBody.split('\n').filter(line => !hidden.has(archiveTools().graphRowIssue(line))).join('\n');
      if (summary.length) graph = `${graph}\n\n${summary.join(' · ')}`;
      // Moved notes stay listed from the registry; the current area's parts follow them.
      const listed = [...archive.filter(entry => entry.kind === 'note' && entry.state === 'moved' && entry.comment_id && !noteParts.some(part => part.key === entry.key))
        .map(entry => ({ title: entry.title, link: commentLink(issueUrl(this.binding.repository, number), entry.comment_id) })),
      ...noteParts.map(part => ({ title: part.title, link: link(part) }))];
      const context = renderContextBlockBody(number, comments, this.binding.repository, listed, this.handoverLink(number));
      const remainingBudget = Math.min(Math.max(0, postBudget - posts), page?.traceTopicBudget ?? MAX_TOPIC_COMMENTS_PER_PASS);
      // Include future archive links in size selection, before spending their post slots. Otherwise
      // their own trace growth could require another graph group after the budget was spent.
      const future = parts.filter(part => !entryFor(part)?.comment_id).map((part, index) => ({ id: `${'9'.repeat(15)}${String(index).padStart(4, '0')}`, body: archiveTools().marker(part.key), user: { login: 'archive-preview' } }));
      const projected = this.projectTrace(number, source, graph, [...comments, ...future], version, navBody, currentBody, topic, remainingBudget,
        { context, contextId: contextCommentId(comments), threshold: tracePaging ? safe : Infinity });
      const tracePosts = projected.overflow.reduce((sum, part) => sum + indexCommentBodies(number, part.lines, '0'.repeat(16), part.tag, part.label, part.directory).length, 0);
      return { ...projected, archive: parts, graphRows: moved.map(row => row.issue), posts: posts + tracePosts,
        budgetFits: posts + tracePosts <= postBudget };
    };
    // A full pass always moves every RETIRED row and all but the latest COMPLETED rows (the graph
    // lists completions oldest first), when that fits this pass; size then moves more as before.
    if (!registeredOnly) {
      const completed = candidates.filter(row => row.group === 'COMPLETED');
      moved.push(...candidates.filter(row => row.group === 'RETIRED'), ...completed.slice(0, Math.max(0, completed.length - GRAPH_COMPLETED_SHOWN)));
      if (moved.length && !build().budgetFits) moved.length = 0;
    }
    let projected = build();
    let feasible = projected.budgetFits ? projected : null;
    const rememberFeasible = () => {
      if (projected.budgetFits && (!feasible || projected.body.length < feasible.body.length)) feasible = projected;
    };
    // Single-issue passes, and runs that leave the bot's archive alone, may only use archives already
    // recorded and verified by a full pass.
    // A part holds a row as drawn now or in the older five-column form (archivedRowForms), so a part the
    // sweep has not yet redrawn still hides its rows (#1808 row 53).
    if (registeredOnly) {
      for (const row of candidates) {
        const registered = archive.filter(entry => entry.kind === 'graph' && entry.group === row.group && entry.state === 'moved');
        const forms = archiveTools().archivedRowForms(row.text);
        if (registered.some(entry => comments.some(comment => comment.id === entry.comment_id && comment.user?.login === entry.login && archiveTools().digest(comment.body) === entry.digest
          && comment.body.split('\n').some(line => forms.includes(line))))) moved.push(row);
      }
      projected = build();
      return { ...projected, overflow: [], archive: [] };
    }
    let hard = projected.body.length < this.threshold && projected.budgetFits ? projected : null;
    if (projected.body.length < safe && projected.budgetFits) return projected;
    for (const list of [finishedRows, openRows]) {
      // Trace pages go before any live row moves.
      if (list === openRows) {
        tracePaging = true; projected = build();
        rememberFeasible();
        if (!hard && projected.body.length < this.threshold && projected.budgetFits) hard = projected;
        if (projected.body.length < safe && projected.budgetFits) return projected;
      }
      for (const row of list.filter(row => !moved.includes(row))) {
        moved.push(row); projected = build();
        rememberFeasible();
        if (!hard && projected.body.length < this.threshold && projected.budgetFits) hard = projected;
        if (projected.body.length < safe && projected.budgetFits) return projected;
      }
    }
    if (hard) return { ...hard, nearLimit: hard.body.length >= safe };
    // Diagnostics describe the smallest body that this pass could actually publish, rather than
    // a hypothetical body requiring more than five new comments.
    return { ...(feasible || projected), refused: true };
  }

  // The body with the state block and, on a task page, the TRACE block written; the programme page
  // has none (an old DECISIONS block is taken out). The trace block is a fixed line and one link, so
  // nothing pages into index comments: `overflow` is always empty. A body still at the threshold is
  // the caller's to report (BODY_TOO_LARGE).
  projectTrace(number, source, stateBody, comments, version, navBody = null, currentBody = null, topic = null, topicCommentBudget = MAX_TOPIC_COMMENTS_PER_PASS, layout = {}) {
    const build = () => {
      const traceBody = this.traceBodyFor(number, comments, source);
      let layoutHold = null;
      const rows = this.rowsBlocks?.get(number) || null;
      if (layout.relay) {
        // A task page: PATH, then TASK (its rows under DONE WHEN), then the other generated blocks, then everything else.
        try {
          const generated = [[NAV_BLOCK_NAME, navBody], [BLOCK_NAME, stateBody], [TRACE_BLOCK_NAME, traceBody], [ROWS_BLOCK_NAME, rows?.body]];
          const laid = pageLayout().layoutTaskPage(source, generated.filter(([, body]) => body), version, { archiveLink: this.pageCopyLink(number), rowsTaken: rows?.taken ?? null, thaw: this.thawing(number, source) });
          assertBlocksReadBack(laid.body, generated, `#${number}`);
          return { body: laid.body, traceBody, moved: false, relaid: true, moves: laid.moves };
        } catch (error) {
          if (error.code !== 'PAGE_LAYOUT_HELD') throw error;
          layoutHold = error.reason;
        }
      }
      // A held page keeps its ROWS block where it is, drawn again; one with none gets none here.
      const placedRows = rows && findStateBlock(source, ROWS_BLOCK_NAME).block ? rows.body : null;
      const withRows = placedRows ? replaceRowsBlock(source, renderBlock(placedRows, version, ROWS_BLOCK_NAME)) : source;
      const withCurrent = currentBody ? upsertCurrentBlock(withRows, renderBlock(currentBody, version, CURRENT_BLOCK_NAME), this.placementFor(number).after_section) : withRows;
      const withState = layout.context ? upsertParentStateBlock(withCurrent, renderBlock(stateBody, version), this.placementFor(number))
        : upsertStateBlock(withCurrent, renderBlock(stateBody, version), this.placementFor(number));
      const withNav = navBody ? upsertNavBlock(withState.body, renderBlock(navBody, version, NAV_BLOCK_NAME)) : withState.body;
      const withContext = layout.context ? upsertContextBlock(withNav, renderBlock(layout.context, version, CONTEXT_BLOCK_NAME)) : withNav;
      const withTrace = traceBody ? upsertTraceBlock(withContext, renderBlock(traceBody, version, TRACE_BLOCK_NAME)) : removeTraceBlock(withContext);
      const body = assertBlocksReadBack(withTrace,
        [[CURRENT_BLOCK_NAME, currentBody], [BLOCK_NAME, stateBody], [NAV_BLOCK_NAME, navBody], [CONTEXT_BLOCK_NAME, layout.context], [TRACE_BLOCK_NAME, traceBody], [ROWS_BLOCK_NAME, placedRows]], `#${number}`);
      return { body, traceBody, moved: withState.moved, ...(layoutHold ? { layoutHold } : {}) };
    };
    const full = build();
    return { ...full, overflow: [] };
  }

  // Every open or draft PR that names a catalogued task (the task's tracked PR, or a PR whose text
  // says Refs or Closes for it) starts with a PATH block. The PR's own description is left as written
  // below it, and a merged or closed PR is never edited.
  prTasks(parent, docs, observed, only = null) {
    const tasks = new Map();
    const add = (pr, issue) => { if (!tasks.has(pr)) tasks.set(pr, []); if (!tasks.get(pr).includes(issue)) tasks.get(pr).push(issue); };
    for (const outcome of parent.outcomes) {
      const doc = docs.get(outcome.issue);
      if (doc?.pr?.number && ['OPEN', 'DRAFT'].includes(doc.pr.state)) add(doc.pr.number, outcome.issue);
      for (const pr of observed.references?.get(outcome.issue) || []) add(pr, outcome.issue);
    }
    if (only) for (const [pr, issues] of tasks) if (!issues.includes(only)) tasks.delete(pr);
    return tasks;
  }

  diffPrPages(parent, docs, observed, only, effects, findings) {
    for (const [pr, issues] of this.prTasks(parent, docs, observed, only)) {
      const page = observed.prPages?.get(pr);
      if (!page || !page.is_pull_request || page.state !== 'open') continue;
      const nav = findStateBlock(page.body, NAV_BLOCK_NAME);
      const status = findStateBlock(page.body, BLOCK_NAME);
      if (nav.error || status.error) continue;
      const body = renderPrNavBlockBody(issues.map(issue => this.chainFor(parent, issue)), pr);
      const settled = Boolean(nav.block) && normalizeBlockBody(nav.block.body) === normalizeBlockBody(body) && !nav.block.tampered && !oldPrStatus(page.body);
      // The budget is checked on the page as it will read after this pass, so a settled page still raises it.
      const drawn = settled ? page.body : upsertPrLinks(page.body, renderBlock(body, this.toolkitVersion || '0.0.0', NAV_BLOCK_NAME));
      const over = pageBudgetFinding(pr, drawn, PAGE_BUDGETS.pr);
      if (over) findings.push({ ...over, kind: 'pr' });
      // A page read now that fits its budget lets an earlier over-budget finding resolve, redrawn or not.
      else this.fitPrPages.add(pr);
      if (settled) continue;
      effects.push({ kind: 'replace_pr_nav', target: { issue: issues[0], pr, digest: blockDigest(body) }, body });
    }
  }

  // The PRs with an open BODY_OVER_BUDGET finding that are merged or closed now. Such a PR keeps the
  // body it was approved with and is never drawn again (diffPrPages skips it), so a complete pass
  // resolves the finding (apply's canResolveSize). Only a finding on a number that is neither a task
  // or parent issue read this pass nor an open PR page is read, one page each; a failed read leaves
  // the finding open for a later pass. A single-task pass reads them too: a merged or closed PR's
  // finding is about finished work, which any pass clears (planAttention).
  closedPrPages(parent, observed) {
    const closed = new Set();
    for (const entry of parent.attention || []) {
      if (entry.code !== 'BODY_OVER_BUDGET' || !OPEN_FINDING_STATES.includes(entry.state) || !isInt(entry.issue, 1)) continue;
      if (closed.has(entry.issue) || observed.issues.has(entry.issue)) continue;
      let page = observed.prPages?.get(entry.issue) || null;
      if (!page) {
        try { page = this.reader.issue(entry.issue); } catch (error) { if (error.code === 'GH_AUTH' || STOPS_PASS.has(error.code)) throw error; page = null; }
      }
      if (page?.is_pull_request && page.state !== 'open') closed.add(entry.issue);
    }
    return closed;
  }

  diffBlocks(parent, children, observed, only, effects, findings, holds, targetsOverride = null, resolutions = []) {
    const board = this.boardFactsFor(parent, children, observed);
    const blocks = this.renderAll(parent, children, observed.issues, this.passTitles(observed), board);
    const version = this.toolkitVersion || '0.0.0';
    const requested = targetsOverride || (only ? [only, parent.parent_issue] : this.scope ? [...blocks.keys()].filter(number => number === parent.parent_issue || this.scope.has(number)) : [...blocks.keys()]);
    const targets = [...requested.filter(number => number !== parent.parent_issue), ...requested.filter(number => number === parent.parent_issue)];
    if (!targetsOverride) this.diffPrPages(parent, children, observed, only, effects, findings);
    for (const number of targets) {
      const issue = observed.issues.get(number);
      const body = blocks.get(number);
      if (!issue || body === undefined) continue;
      // A frozen page is never drawn again while its issue is closed.
      if (number !== parent.parent_issue && frozenTask(issue, children.get(number))) continue;
      const { block, error } = findStateBlock(issue.body);
      const traced = findStateBlock(issue.body, TRACE_BLOCK_NAME);
      const nav = findStateBlock(issue.body, NAV_BLOCK_NAME);
      if (error || traced.error || nav.error) { findings.push({ code: 'MANAGED_BLOCK_BROKEN', issue: number, detail: error || traced.error || nav.error }); continue; }
      const navBody = this.navFor(parent, number, children);
      // A frozen page is drawn again only when its PATH changed (the task moved under another parent).
      if (number !== parent.parent_issue && frozenPage(issue, block) && nav.block && !nav.block.tampered && normalizeBlockBody(nav.block.body) === normalizeBlockBody(navBody)) continue;
      const currentBody = number === parent.parent_issue ? renderCurrentBlockBody(parent, children, observed.issues, this.now(), this.boardLine(parent), board) : null;
      const summary = currentBody ? findStateBlock(issue.body, CURRENT_BLOCK_NAME) : { block: null, error: null };
      if (summary.error) { findings.push({ code: 'MANAGED_BLOCK_BROKEN', issue: number, detail: summary.error }); continue; }
      // A page written by a newer Toolkit is left alone, so computers on different versions never
      // flip it between two layouts.
      const newest = newestBlockVersion(issue.body);
      if (this.toolkitVersion && newest && versionNewer(newest, this.toolkitVersion)) {
        holds.push({ code: 'BLOCK_NEWER_TOOLKIT', target: `#${number}`, detail: `#${number} was written by Toolkit ${newest}, newer than this copy (${this.toolkitVersion}); update Toolkit on this computer, then run again`, scope: 'body' });
        continue;
      }
      const currentCurrent = !currentBody || (Boolean(summary.block) && normalizeBlockBody(summary.block.body) === normalizeBlockBody(currentBody) && !summary.block.tampered);
      const navCurrent = !navBody || (Boolean(nav.block) && normalizeBlockBody(nav.block.body) === normalizeBlockBody(navBody) && !nav.block.tampered);
      // A task with rows set shows them in its ROWS block; a page whose block is missing, edited or old is redrawn.
      const rows = this.rowsBlocks?.get(number) || null;
      const shownRows = number === parent.parent_issue ? { block: null, error: null } : findStateBlock(issue.body, ROWS_BLOCK_NAME);
      if (shownRows.error) { findings.push({ code: 'MANAGED_BLOCK_BROKEN', issue: number, detail: shownRows.error }); continue; }
      // Rows on the page that the state does not hold (a lost or emptied store) are never drawn away: the
      // page is left as it is until `rows --rebuild` sets them back from it. A reopened frozen page whose
      // state lost its frozen entry too waits the same way, before its thaw cuts the table.
      const frozenRows = !rows && !shownRows.block && number !== parent.parent_issue && issue.state === 'open' && !this.thawPages?.has(number)
        && freezer().markOf(issue.body) && freezer().rowsFromTable(issue.body);
      if (!rows && number !== parent.parent_issue && (shownRows.block || frozenRows)) {
        findings.push({ code: 'ROWS_LOST', issue: number, detail: `the page shows ${shownRows.block ? 'a ROWS block' : 'a frozen rows table'} and the state has no rows; nothing on the page is changed until they are rebuilt` });
        continue;
      }
      const rowsCurrent = !rows || (Boolean(shownRows.block) && normalizeBlockBody(shownRows.block.body) === normalizeBlockBody(rows.body) && !shownRows.block.tampered);
      const comments = observed.comments.get(number) || [];
      const placement = this.placementFor(number);
      let current = block && normalizeBlockBody(block.body) === normalizeBlockBody(body) && !block.tampered;
      // A page that is re-laid has no separate place for its state block.
      const relay = this.taskRelay(number, issue);
      const move = !relay.relay && Boolean(block) && upsertStateBlock(issue.body, renderBlock(block.body, block.version), placement).moved;
      const topic = this.topicFor(parent, number, observed.issues);
      const traceBody = this.traceBodyFor(number, comments, issue.body);
      // The programme page's trace is current when it has no TRACE block left.
      const traceCurrent = traceBody ? Boolean(traced.block) && normalizeBlockBody(traced.block.body) === normalizeBlockBody(traceBody) && !traced.block.tampered : !traced.block;
      // Dry runs include the time change on the document that holds each effect's intent.
      const timeWillChange = number === parent.parent_issue && parent.outcomes.some(outcome => graphClass(outcome, children.get(outcome.issue)) === 'NOW'
        && resolutions.some(entry => entry.kind === 'child' && entry.number === outcome.issue && entry.outcome !== 'UNKNOWN'));
      // A current body at or over the threshold still moves its largest tag lists out.
      // An open task page is re-laid into the fixed order; a closed one keeps its text where it is.
      // The plan asks the layout itself, with this pass's blocks, so it never plans a lay-out the
      // write would then refuse: a page the layout holds keeps its order and raises its finding.
      let ordered = true;
      let reason = relay.reason;
      if (relay.relay) {
        try {
          pageLayout().layoutTaskPage(issue.body, [[NAV_BLOCK_NAME, navBody], [BLOCK_NAME, body], [TRACE_BLOCK_NAME, traceBody], [ROWS_BLOCK_NAME, rows?.body]].filter(([, text]) => text), version, { archiveLink: this.pageCopyLink(number), rowsTaken: rows?.taken ?? null, thaw: this.thawing(number, issue.body) });
          ordered = pageLayout().inOrder(issue.body);
        } catch (error) { if (error.code !== 'PAGE_LAYOUT_HELD') throw error; reason = error.reason; }
      }
      if (reason && number !== parent.parent_issue && issue.state === 'open' && !issue.is_pull_request) findings.push({ code: 'PAGE_LAYOUT_HELD', issue: number, detail: `the page was not re-laid: ${reason}` });
      if (number !== parent.parent_issue && current && !move && ordered && traceCurrent && navCurrent && rowsCurrent && currentCurrent && !timeWillChange && issue.body.length < this.threshold) {
        // A closed task's page is finished work: no budget finding (planAttention clears an old one).
        const settledOver = issue.state === 'open' ? pageBudgetFinding(number, issue.body, PAGE_BUDGETS.child, { seen: true }) : null;
        if (settledOver) findings.push(settledOver);
        continue;
      }
      if (!ordered) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: 'the page is not in the fixed section order' });
      if (!current || move) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: !block ? 'no state block yet' : block.tampered ? 'the block was edited by hand' : current ? 'the block is not in its place on the page' : 'the block differs from the state documents' });
      if (!traceCurrent) findings.push({ code: 'TRACE_STALE', issue: number, detail: !traceBody ? 'an old DECISIONS block is still on the page' : !traced.block ? 'no DECISIONS block yet' : traced.block.tampered ? 'the DECISIONS block was edited by hand' : 'the DECISIONS block differs from the comments (an old comment trace is replaced here)' });
      if (!navCurrent) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: nav.block ? 'the parent and task links differ from the state' : 'no parent and task links yet' });
      if (!rowsCurrent) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: shownRows.block ? 'the rows differ from the state' : 'no ROWS block yet' });
      // A hand edit to the table (a tick, an untick, a word, a row taken out) is put back, and said once.
      if (rows && shownRows.block?.tampered) findings.push({ code: 'ROWS_EDITED', issue: number, detail: 'the rows table was edited by hand; it is drawn again from the state' });
      if (!currentCurrent) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: summary.block ? 'the CURRENT summary differs from the state documents' : 'no CURRENT summary yet' });
      const indexFault = number === parent.parent_issue ? decisionIndexFault(number, comments, this.binding.repository) : null;
      if (indexFault) findings.push(indexFault);
      let projected;
      const topicBudget = Math.max(0, MAX_TOPIC_COMMENTS_PER_PASS - effects.filter(effect => effect.kind === 'post_index_comment' && !effect.target.directory).reduce((count, effect) => count + effect.target.parts.length, 0));
      const draw = readOnlyArchive => this.projectBody(number, issue.body, body, comments, version, navBody, currentBody, topic, number === parent.parent_issue ? MAX_TOPIC_COMMENTS_PER_PASS : topicBudget, { parent, only, readOnlyArchive, traceTopicBudget: topicBudget, relay: relay.relay });
      const archives = number === parent.parent_issue && !only;
      try { projected = archives ? this.archiveTurn().draw({ parent, comments, draw }) : draw(false); }
      catch (error) {
        if (!error.code || STOPS_PASS.has(error.code)) throw error;
        holds.push({ code: error.code, target: `#${number}`, detail: error.message, scope: 'body', ...(error.diagnostics ? { diagnostics: error.diagnostics } : {}) }); continue;
      }
      if (archives) this.archiveTurn().tell(number, holds, findings);
      if (projected.archiveWaits) { holds.push({ code: 'ARCHIVE_WAITS', target: `#${number}`, detail: ARCHIVE_WAITS_DETAIL, scope: 'body' }); continue; }
      // The parent's graph always shows fewer rows than the state holds (older completed and retired
      // rows sit in archive comments), so its block is current when it matches the projected block.
      if (number === parent.parent_issue && block && !current && !block.tampered
        && normalizeBlockBody(block.body) === normalizeBlockBody(findStateBlock(projected.body).block?.body || '')) {
        current = true;
        const stale = findings.findIndex(entry => entry.code === 'PROJECTION_STALE' && entry.issue === number && entry.detail === 'the block differs from the state documents');
        if (stale >= 0) findings.splice(stale, 1);
        if (move) findings.push({ code: 'PROJECTION_STALE', issue: number, detail: 'the block is not in its place on the page' });
      }
      if (projected.refused || projected.body.length >= this.threshold) {
        const diagnostics = bodySizeDiagnostics(projected.body, this.threshold);
        const finding = { code: 'BODY_TOO_LARGE', issue: number, diagnostics, detail: 'The projected page reaches the redraw threshold' };
        const previous = findings.find(entry => entry.code === finding.code && entry.issue === number);
        if (previous) Object.assign(previous, finding); else findings.push(finding);
        holds.push({ code: 'BODY_TOO_LARGE', target: `#${number}`, detail: `Controller: the body would reach ${projected.body.length} characters (threshold ${this.threshold}); shorten it first`, scope: 'body', diagnostics });
        continue;
      }
      if (projected.nearLimit) findings.push({ code: 'BODY_NEAR_LIMIT', issue: number, diagnostics: bodySizeDiagnostics(projected.body, Math.min(SAFE_LIMIT, this.threshold)), detail: 'The projected page fits the hard limit but has lost its safe headroom' });
      const overBudget = number === parent.parent_issue || issue.state === 'open' ? pageBudgetFinding(number, projected.body, number === parent.parent_issue ? PAGE_BUDGETS.parent : PAGE_BUDGETS.child, { seen: number !== parent.parent_issue }) : null;
      if (overBudget) findings.push(overBudget);
      const archiveEffects = archiveTools().partsDue(parent, projected);
      if (projected.noteUnsafe) findings.push({ code: 'ARCHIVE_SECTION_UNSAFE', issue: number, diagnostics: { reason: projected.noteUnsafe }, detail: 'The marked Archive section cannot be moved safely' });
      const activeArchives = number === parent.parent_issue ? (parent.page_archive || []).filter(entry => entry.comment_id && entry.state !== 'withdrawn') : [];
      const archiveNeedsRecovery = activeArchives.some(entry => {
        const comment = comments.find(comment => comment.id === entry.comment_id);
        const damaged = !comment || comment.user?.login !== entry.login || archiveTools().digest(comment.body) !== entry.digest;
        // A moved note's damaged comment is reported once and then left alone, unless the same
        // notes are back under the marker: then a full pass posts a fresh comment for them.
        if (entry.kind === 'note' && entry.state === 'moved') {
          const reported = archiveUntrusted(entry, entry.comment_id);
          return reported ? (projected.noteKeys || []).includes(entry.key) : damaged;
        }
        if (archiveUntrusted(entry, entry.comment_id)) return true;
        return damaged;
      });
      if (number === parent.parent_issue && projected.body === issue.body && !archiveEffects.length && !timeWillChange && !archiveNeedsRecovery) continue;
      for (const part of archiveEffects) effects.push({ kind: parent.page_archive?.some(entry => entry.key === part.key && entry.comment_id) ? 'edit_archive_comment' : 'post_archive_comment', target: { issue: number, key: part.key } });
      for (const part of projected.overflow) effects.push(indexEffect(number, part, String(comments.at(-1)?.id || '')));
      effects.push({ kind: 'replace_block', target: { issue: number, digest: blockDigest(body), ...(projected.traceBody ? { trace: blockDigest(projected.traceBody) } : {}), ...(navBody ? { nav: blockDigest(navBody) } : {}), ...(currentBody ? { current: blockDigest(currentBody) } : {}) },
        insert: !block, move: current && move && ordered, state: !current || move, relay: Boolean(projected.relaid && projected.moves), stale: { trace: !traceCurrent, nav: !navCurrent, current: !currentCurrent, ...(number === parent.parent_issue ? { parent: true } : {}) }, body, updated_at: issue.updated_at });
    }
  }

  // Whether a saved page copy can still be read; a failed read counts as not there.
  copySaved(issue, digest) {
    try { return this.store.readPageCopy(issue, digest) !== null; }
    catch (error) { if (!error.code || STOPS_PASS.has(error.code)) throw error; return false; }
  }

  // Who writes the page's archive comments (programme-sweep-app.cjs ArchiveTurn). One answer serves a plan and its apply.
  archiveTurn() {
    return this.archiveSay ||= require('./programme-sweep-app.cjs').ArchiveTurn.of({ cloud: this.cloud, due: archiveTools().partsDue, transport: this.reader.transport, binding: this.binding, now: this.now, stops: STOPS_PASS });
  }

  archiveTrust(entry) {
    const comment = this.reader.archiveComment(entry.comment_id);
    if (!comment) return { reason: 'missing' };
    if (comment.id !== entry.comment_id || comment.user?.login !== entry.login
      || String(comment.issue_url).toLowerCase() !== `https://api.github.com/repos/${this.binding.repository}/issues/${this.binding.parent_issue}`.toLowerCase()) return { comment, reason: 'foreign' };
    return { comment, reason: archiveTools().digest(comment.body) === entry.digest ? null : 'changed' };
  }

  // Resolve pending effects left by an earlier pass by reading their targets. Nothing is replayed
  // without that read; an unreadable target stays UNKNOWN and holds.
  recover(docs, observed, holds) {
    const resolutions = [];
    for (const { kind, number, doc } of docs) {
      for (const effect of doc.pending_effects) {
        let done = null;
        let recoveredId = null, untrusted = null, rejectedArchive = null;
        const target = effect.target;
        if (effect.kind === 'post_closing_backstop') {
          try { done=this.closing.posted(target); } catch(error) { if (STOPS_PASS.has(error.code)) throw error; done=null; }
        } else if (effect.kind === 'set_parent_state') {
          try { const issue = this.reader.issue(target.issue); done = issue ? issue.state === target.state : null; } catch { done = null; }
        } else if (effect.kind === 'post_parent_repair') {
          try { done = this.reader.comments(target.issue).some(comment => comment.body.includes(target.marker)); } catch { done = null; }
        } else if (effect.kind === 'reopen_child') {
          // Open again is done, however it opened; still closed is re-planned from the page.
          try { const issue = this.reader.issue(target.issue); done = issue ? issue.state === 'open' : null; } catch { done = null; }
        } else if (effect.kind === 'attach' || effect.kind === 'reparent') {
          const issue = observed.issues.has(target.issue) ? observed.issues.get(target.issue) : this.reader.issue(target.issue);
          done = issue ? issue.parent === target.parent : null;
        } else if (effect.kind === 'detach') {
          const issue = observed.issues.has(target.issue) ? observed.issues.get(target.issue) : this.reader.issue(target.issue);
          // Off every parent is done; still under the same one is not; moved elsewhere by someone else
          // is neither, so it stays UNKNOWN and holds rather than being recorded as a detach.
          done = issue ? (issue.parent === null ? true : issue.parent === target.parent ? false : null) : null;
        } else if (effect.kind === 'reorder') {
          const list = observed.subIssues.get(target.parent) || null;
          if (list) done = moveDone(list, target);
        } else if (effect.kind === 'replace_block') {
          const issue = observed.issues.has(target.issue) ? observed.issues.get(target.issue) : this.reader.issue(target.issue);
          const found = issue ? findStateBlock(issue.body).block : undefined;
          const trace = issue && target.trace ? findStateBlock(issue.body, TRACE_BLOCK_NAME).block : undefined;
          const nav = issue && target.nav ? findStateBlock(issue.body, NAV_BLOCK_NAME).block : undefined;
          done = issue ? Boolean(found && blockDigest(found.body) === target.digest && !found.tampered && (!target.trace || (trace && blockDigest(trace.body) === target.trace))
            && (!target.body_digest || sha256(issue.body) === target.body_digest)
            && (!target.nav || (nav && blockDigest(nav.body) === target.nav))
            && (!target.context || Boolean(findStateBlock(issue.body, CONTEXT_BLOCK_NAME).block && blockDigest(findStateBlock(issue.body, CONTEXT_BLOCK_NAME).block.body) === target.context))
            && (!target.current || Boolean(findStateBlock(issue.body, CURRENT_BLOCK_NAME).block && blockDigest(findStateBlock(issue.body, CURRENT_BLOCK_NAME).block.body) === target.current))) : null;
        } else if (effect.kind === 'freeze_page') {
          // Done when the page ends with the intended mark; not done while it is the page it was planned from.
          const issue = observed.issues.has(target.issue) ? observed.issues.get(target.issue) : this.reader.issue(target.issue);
          done = issue ? (freezer().markOf(issue.body)?.sha === target.sha ? true : sha256(issue.body) === target.digest ? false : null) : null;
        } else if (effect.kind === 'replace_pr_nav') {
          const page = this.reader.issue(target.pr);
          const nav = page ? findStateBlock(page.body, NAV_BLOCK_NAME).block : undefined;
          done = page ? Boolean(nav && blockDigest(nav.body) === target.digest && !oldPrStatus(page.body)) : null;
        } else if (effect.kind === 'post_index_comment') {
          const comments = observed.comments.get(target.issue) || this.reader.comments(target.issue);
          done = indexReadback(comments, effect.intent_id, target.parts);
        } else if (['post_archive_comment', 'edit_archive_comment'].includes(effect.kind)) {
          try {
            const registered = doc.page_archive?.find(entry => entry.key === target.key);
            if (!registered || target.issue !== doc.parent_issue) done = null;
            else if (effect.kind === 'post_archive_comment') {
              const candidates = this.reader.comments(target.issue).filter(comment => comment.body.startsWith(`${archiveTools().marker(target.key)}\n`) && (comment.id !== registered.comment_id || registered.login === target.login) && !archiveUntrusted(registered, comment.id));
              const matches = candidates.filter(comment => comment.user?.login === target.login && archiveTools().digest(comment.body) === target.digest).sort((a, b) => a.id - b.id);
              done = matches.length ? true : false;
              if (done) {
                const verified = this.reader.archiveComment(matches[0].id);
                done = Boolean(verified && verified.user?.login === target.login && verified.body === matches[0].body && String(verified.issue_url).toLowerCase() === `https://api.github.com/repos/${this.binding.repository}/issues/${target.issue}`.toLowerCase());
                if (done) recoveredId = matches[0].id;
              }
              const rejected = candidates.filter(comment => comment.id !== recoveredId).map(comment => comment.id);
              if (rejected.length) rejectedArchive = { key: target.key, ids: rejected, reason: candidates.length > 1 ? 'duplicate' : candidates[0].user?.login === target.login ? 'changed' : 'foreign' };
            } else if (registered.comment_id !== target.comment_id || registered.login !== target.login) done = null;
            else {
              const result = this.archiveTrust(registered);
              const digest = result.comment && archiveTools().digest(result.comment.body);
              if (!result.reason || digest === target.digest && result.reason === 'changed') done = digest === target.digest;
              else { done = false; untrusted = result.reason; }
            }
          } catch { done = null; }
        }
        if (done === null) holds.push({ code: 'EFFECT_UNKNOWN', target: `#${target.issue}`, detail: `${effect.kind} from an earlier pass could not be checked; held`, scope: holdScope(effect.kind) });
        resolutions.push({ kind, number, intent_id: effect.intent_id, outcome: done === null ? 'UNKNOWN' : done ? 'DONE' : 'NOT_DONE',
          ...(untrusted ? { untrusted: { key: target.key, reason: untrusted } } : {}),
          ...(rejectedArchive ? { rejectedArchive } : {}),
          ...(effect.kind === 'detach' && done ? { detached: target } : {}),
          ...(['post_archive_comment', 'edit_archive_comment'].includes(effect.kind) && done ? { archive: { key: target.key, comment_id: recoveredId || target.comment_id, login: target.login, digest: target.digest } } : {}) });
      }
    }
    return resolutions;
  }

  // One-time findings that stay open although this pass did not report them again:
  // - RETURN_CAPTURED while a live assignment (any job's) holds a return no verdict has consumed (a return left
  //   by an interrupted or superseded assignment can no longer be consumed, so it does not hold);
  // - JOURNAL_ERROR and JOURNAL_INVALID while still new and the task has a live gate;
  // - STALE_ASSIGNMENT, CHILD_REOPENED, CHILD_ADDED, ROWS_EDITED and VISIBILITY_CHANGED while still new.
  // An acknowledged one (RETURN_CAPTURED apart) resolves on the next complete pass; a disposed one is
  // closed already.
  oneTimeHolds(attention, children) {
    return (attention || []).filter(entry => ONE_TIME_CODES.has(entry.code) && OPEN_FINDING_STATES.includes(entry.state)).filter(entry => {
      const live = jobsOf(children.get(entry.issue)).live();
      if (entry.code === 'RETURN_CAPTURED') return live.some(({ doc: { gate } }) => Boolean(gate.assignment?.id) && gate.returns?.some(item => !item.consumed && item.assignment === gate.assignment.id));
      if (entry.state !== 'new') return false;
      if (['CHILD_REOPENED','CHILD_ADDED','SETUP_TASK_FILED','ROWS_EDITED','VISIBILITY_CHANGED'].includes(entry.code)) return true;
      return entry.code === 'STALE_ASSIGNMENT' || live.length > 0;
    }).map(entry => entry.id);
  }

  // The repository's visibility, read once a full pass: a change from the recorded one is recorded and
  // raised as VISIBILITY_CHANGED for the controller (one-time, held open until answered); the first read
  // is only recorded. A read that fails keeps the record and raises nothing. The sweep writes no
  // repository setting: the controller applies what the new visibility allows.
  diffVisibility(parent, effects, findings) {
    let read = null;
    try { read = this.reader.repositoryVisibility(); } catch (error) { if (STOPS_PASS.has(error.code)) throw error; }
    const recorded = parent.private?.visibility?.value ?? null;
    // A change is recorded only with its finding: while an older copy may still read the parent, it
    // waits, so it is raised once the binding's readers are ready instead of being recorded unseen.
    if (!read || read === recorded || (recorded && !newReadersReady(this.binding))) return;
    const finding = recorded ? { code: 'VISIBILITY_CHANGED', issue: parent.parent_issue, detail: `The repository is now ${read} on GitHub (it was ${recorded}); the controller applies what ${read} allows` } : null;
    const now = this.now();
    effects.push({ kind: 'record_visibility', target: { issue: parent.parent_issue }, fact: { value: read, at: now }, now, ...(finding ? { finding } : {}) });
    if (finding) findings.push(finding);
  }

  // When governance was turned on here (programme-governance-start.cjs), asked once a plan and only for a closed task.
  governanceStart(parent) {
    return this.turnOn ||= require('./programme-governance-start.cjs').GovernanceStart.of({ transport: this.reader.transport, binding: this.binding, parent, now: this.now, rules: { BINDING_FILE, bindingEnabled } });
  }

  // Record reconcile findings from a full pass (only size refusals from a single-issue pass),
  // and inventory findings when the pass carries an inventory.
  // When they change, the parent's CURRENT block is planned again with the new list, so the page
  // shows them after this pass.
  planAttention(parent, projected, observed, only, override, inventory, effects, findings, holds, resolutions = [], blockHolds = new Set(), closedPrs = new Set()) {
    const folds = []; this.answerReturns = override ? null : new (require('./programme-answers.cjs').AnswerReturns)({ parent, docs: projected, now: this.now(), running: this.toolkitVersion, left: taskLeft, waitCodes: WAIT_FINDING_CODES, facts: () => this.passBlockerFacts ||= this.blockerFacts(observed) });
    // Hold by issue, even when another pass adds the finding after this snapshot was read.
    const incompletePrHolds = [...observed.discovery].filter(([, discovery]) => discovery.complete === false)
      .map(([issue]) => findingId(FINDING_CODES.COMPLETED_PR_MISSING.source, 'COMPLETED_PR_MISSING', issue));
    const seen = () => findings.filter(finding => ATTENTION.has(finding.code) && (!only || PAGE_CODES.includes(finding.code)) && !finishedWork(finding.code, finding.issue));
    const refreshHolds = !this.refreshFacts ? (parent.attention || []).filter(entry => {
      if (['CLOSED_WITHOUT_ACCEPTANCE','PR_WITHOUT_TASK','PR_SCAN_HELD','CLOSING_COMMENT_MISSING'].includes(entry.code)) return true;
      if (entry.code !== 'CHILD_STATE_CONFLICT') return false;
      const doc=projected.get(entry.issue); const issue=observed.issues.get(entry.issue);
      return doc?.lifecycle === 'RETIRED' && issue?.state === 'open'
        || !doc?.closed_by_sweep && TERMINAL_LIFECYCLES.includes(doc?.lifecycle) && issue?.state === 'closed'
        && doc.lifecycle !== (String(issue.state_reason || '').toUpperCase() === 'COMPLETED' ? 'DONE' : 'RETIRED');
    }).map(entry=>entry.id) : [];
    // An unread open PR could be moving a task, so the work queue is held as it stands too.
    const unreadOpenPrHolds = observed.prGraph?.openComplete === false ? attentionEntries(parent).filter(entry=>entry.code==='PR_UNTRACKED' || WORK_QUEUE_CODES.has(entry.code)).map(entry=>entry.id) : [];
    const adoptionHolds = (observed.additions || []).flatMap(outcome=>['CHILD_ADDED','SETUP_TASK_FILED'].map(code=>findingId('reconcile',code,outcome.issue)));
    const stoppedHolds = openFindings(parent.attention).filter(entry => entry.code === 'PASS_STOPPED').map(entry => entry.id);
    const sweep = observed.sweep;
    // Only a sweep pass can tell that the sweep is no longer stuck, and only when it could read how the App's sweep does.
    const sweepStuckHolds = sweep && !this.archiveSay?.unread ? [] : openFindings(parent.attention).filter(entry => entry.code === 'SWEEP_STUCK').map(entry => entry.id);
    // Only a pass that ran the copy check (the cloud sweep, queued.layoutChecked) raises or resolves
    // CLOUD_LAYOUT_STALE; every other pass, a computer's sweep, a cloud pass whose check failed and the
    // controller's reconcile --apply, holds it as it is. Otherwise each such pass resolved it minutes
    // after a cloud pass raised it, while the copies stayed stale.
    const layoutHolds = this.queued?.layoutChecked ? [] : openFindings(parent.attention).filter(entry => entry.code === 'CLOUD_LAYOUT_STALE').map(entry => entry.id);
    const tasks = new Set(parent.outcomes.map(outcome => outcome.issue));
    // Open-pull-request findings are left out: their issue slot is a pull request, decided from the open
    // list and the stored documents, never from a task's own read (diffOpenPrs holds what it could not read).
    const unread = !this.scope ? [] : require('./programme-owed-tests.cjs').withoutOwed(attentionEntries(parent), this.owedCloses).filter(entry => !OPEN_PR_CODES.has(entry.code) && !['HANDOVER_STALE', 'ROWS_UNCHECKED'].includes(entry.code) && (tasks.has(entry.issue) ? !this.scope.has(entry.issue)
      : sweep && (!sweep.changedComplete || sweep.left.length || sweep.failed.length))).map(entry => entry.id);
    // A handover file is judged by the one folder read, not the task's own read (diffHandover). A closed
    // task's file is never judged again (the sweep keeps open tasks' files), so its finding is not held: it
    // resolves once this pass reads the task closed, or the catalogue has it completed or retired.
    const classOf = new Map(parent.outcomes.map(outcome => [outcome.issue, outcome.class]));
    const taskClosed = issue => observed.issues?.get(issue)?.state === 'closed' || ['COMPLETED', 'RETIRED'].includes(classOf.get(issue));
    // Findings about finished work clear by themselves on any pass: a page budget on a closed task or a
    // merged or closed PR (closedPrPages), and a closed task's CHILD_ADDED, STALE_ASSIGNMENT and
    // JOURNAL_ERROR, which would otherwise wait for a hand dispose.
    // A task counts as closed when this pass read it closed, the catalogue has it completed or retired, or
    // its state document is DONE or RETIRED (a pass that did not read the task still knows that).
    const finishedTask = issue => tasks.has(issue) && (taskClosed(issue) || TERMINAL_LIFECYCLES.includes(projected.get(issue)?.lifecycle));
    const finishedWork = (code, issue) => code === 'BODY_OVER_BUDGET' ? finishedTask(issue) || closedPrs.has(issue) : FINISHED_TASK_CODES.has(code) && finishedTask(issue);
    const finished = openFindings(parent.attention).filter(entry => finishedWork(entry.code, entry.issue)).map(entry => entry.id);
    const handoverUnjudged = (parent.attention || []).filter(entry => entry.code === 'HANDOVER_STALE' && !taskClosed(entry.issue)
      && (!this.handoverSeen?.has(entry.issue) || this.handoverCandidates?.has(entry.issue) || this.handoverOutOfStep?.has(entry.issue))).map(entry => entry.id);
    const readers = require('./programme-readers.cjs');
    if (!override) folds.push({ source: 'reconcile', complete: !only, seen: seen(), finished,
      dropHeldReasons: !readers.readersReady(this.binding, readers.FREEZE_REASONS_READERS_SINCE),
      hold: [...this.oneTimeHolds(parent.attention, projected), ...incompletePrHolds,
        ...refreshHolds, ...unreadOpenPrHolds, ...adoptionHolds, ...stoppedHolds, ...sweepStuckHolds, ...layoutHolds, ...unread, ...handoverUnjudged, ...(this.landedHolds || []), ...(this.closeDueHolds || []), ...(this.openPrHolds || []), ...(this.mergeWaitHolds || []), ...(this.reviewDueHolds || []), ...(observed.prGraph?.holdWithoutTask || []),
        ...(parent.attention || []).filter(entry=>entry.code==='CLOSING_COMMENT_MISSING' && !observed.closing?.checked.has(`${entry.kind}:${entry.issue}`)).map(entry=>entry.id)] });
    if (inventory) folds.push({ source: 'inventory', complete: inventory.complete, seen: inventory.findings });
    if (!folds.length) return;
    const now = this.now();
    const stored = parent.attention || [];
    // Kept answers of tasks whose page is frozen go (see ATTENTION_KEPT_LIMIT).
    const frozen = parent.outcomes.filter(outcome => frozenTask(observed.issues.get(outcome.issue), projected.get(outcome.issue))).map(outcome => outcome.issue);
    const written = this.attentionWrite(parent, this.folded(folds, now), { now, frozen });
    let next = written.attention;
    // A refusal or lost headroom is found while writing, so a full pass rechecks it. An over-budget
    // page is found here, while planning, and folds like any other finding: no recheck, so a page
    // that stays over budget still settles to no changes.
    const settlingSize = !only && openFindings(stored).some(entry => PAGE_CODES.includes(entry.code) && entry.code !== 'BODY_OVER_BUDGET');
    const closeDue = closeDueSessions(parent.private?.close_due, next, this.closeDue);
    const closeDueChanged = JSON.stringify(canonical(closeDue)) !== JSON.stringify(canonical(parent.private?.close_due || {}));
    if (!written.changed && !closeDueChanged && !this.rowChecks?.changed && !settlingSize && !(stoppedHolds.length && !only)) return;
    const effect = { kind: 'update_attention', target: { issue: parent.parent_issue }, folds, now, frozen, line: attentionLine(next, now) };
    // The sessions ride the effect out of sight: a plan's JSON never prints them.
    Object.defineProperty(effect, 'closeDue', { value: this.closeDue || new Map(), enumerable: false });
    Object.defineProperty(effect, 'rowChecks', { value: this.rowChecks, enumerable: false });
    effects.push(effect);
    const number = parent.parent_issue;
    const blockFindings = new Set(['PROJECTION_STALE', 'TRACE_STALE', 'TRACE_INDEX_INVALID', 'MANAGED_BLOCK_BROKEN', ...PAGE_CODES]);
    const keep = (list, test) => { const kept = list.filter(item => !test(item)); list.splice(0, list.length, ...kept); };
    const redraw = attention => {
      keep(effects, effect => ['replace_block', 'post_index_comment', 'post_archive_comment', 'edit_archive_comment'].includes(effect.kind) && effect.target.issue === number);
      keep(findings, finding => finding.issue === number && blockFindings.has(finding.code));
      // Replace only block diff holds, preserving recovery holds raised earlier.
      keep(holds, hold => blockHolds.has(hold) && hold.target === `#${number}` && hold.scope === 'body');
      const start = holds.length;
      this.diffBlocks({ ...parent, attention }, projected, observed, only, effects, findings, holds, [number], resolutions);
      for (const hold of holds.slice(start)) blockHolds.add(hold);
    };
    redraw(next);
    const reconcile = folds.find(fold => fold.source === 'reconcile');
    if (reconcile) {
      reconcile.seen = seen();
      const final = this.attentionWrite(parent, this.folded(folds, now), { now, frozen }).attention;
      // Adding attention can itself overflow CURRENT. Include that finding once before measuring
      // again; the numeric diagnostics are not rendered in CURRENT, so no size feedback loop.
      if (attentionLine(final, now) !== attentionLine(next, now)) { next = final; redraw(next); reconcile.seen = seen(); }
      effect.line = attentionLine(next, now);
    }
  }

  plan({ issue: only = null, parentOverride = null, inventory = null, queued = null } = {}) {
    this.closing?.beginPass();
    this.pass.phaseAt('planning');
    this.planning = true;
    this.queued = only || parentOverride ? null : queued;
    this.scope = null; this.accounts = null; this.sweepOrder = null; this.sweepChange = null; this.board = null;
    // Reads kept for one plan only: a second plan on the same Reconciler reads again.
    this.prBodies = new Map(); this.fitPrPages = new Set();
    this.turnOn = null; this.archiveSay = null;
    try { return this.planWithinBudget({ issue: only, parentOverride, inventory }); }
    catch (error) {
      if (error.code !== 'PASS_STOPPED') throw error;
      if (!this.pass.stopped) this.pass.stopped = this.pass.snapshot('time_limit');
      const parentRead = parentOverride ? this.loadParent(parentOverride) : this.snapshot ? this.store.snapshotDoc(this.snapshot, 'parent', this.binding.parent_issue) : { doc: null, sha: null };
      const finding = { code: 'PASS_STOPPED', issue: this.binding.parent_issue, diagnostics: this.pass.stopped };
      // A queued pass cut in planning keeps its queue: every task it put in order stays to be read.
      if (this.queued && this.sweepOrder && parentRead.doc) this.sweepChange = this.queueChange(parentRead.doc, this.sweepOrder, []);
      return { parent: parentRead.doc, override: Boolean(parentOverride), children: new Map(), findings: [finding], effects: [], resolutions: [], snapshot: this.snapshot,
        holds: [{ code: 'PASS_STOPPED', target: `#${this.binding.parent_issue}`, detail: findingText(finding) }], complete: false, stopped: true, reason: error.reason || null, noWrite: Boolean(error.noWrite), limit: error.limit || null };
    } finally {
      this.planning = false;
      // Kept even when planning was cut, so a slow first pass makes the next one cheaper.
      if (this.refreshFacts && !only) this.readCache?.save();
    }
  }

  planWithinBudget({ issue: only = null, parentOverride = null, inventory = null } = {}) {
    const holds = [];
    // Every document comes from one read of the state directory, each with its own version id.
    this.snapshot = null;
    const snapshot = this.store.readSnapshot({ extra: this.handoverName() });
    this.snapshot = snapshot;
    const parentRead = parentOverride ? this.loadParent(parentOverride) : this.store.snapshotDoc(snapshot, 'parent', this.binding.parent_issue);
    if (!parentRead.doc) {
      return { parent: null, findings: [], effects: [], holds: [{ code: 'PARENT_STATE_MISSING', target: `#${this.binding.parent_issue}`, detail: `No parent state document for #${this.binding.parent_issue} yet: run toolkit governance in the repository to finish setup, which writes it once for the first controller takeover.` }], resolutions: [] };
    }
    let parent = parentRead.doc;
    if (parent.repository.toLowerCase() !== this.binding.repository.toLowerCase() || parent.parent_issue !== this.binding.parent_issue) {
      throw new ProgrammeError('STATE_INVALID', 'The parent state document belongs to a different repository or parent issue.');
    }
    if (only && !parent.outcomes.some(outcome => outcome.issue === only)) throw new ProgrammeError('USAGE', `#${only} is not in the outcome catalogue.`);
    const children = new Map(parent.outcomes.map(outcome => { this.pass.planning(); return [outcome.issue, this.store.snapshotDoc(snapshot, 'child', outcome.issue)]; }));
    const observed = this.observe(parent, children, only, this.queued);
    const sweep = observed.sweep || null;
    if (sweep) this.scope = new Set([...sweep.scoped, ...observed.additions.map(outcome => outcome.issue)]);
    const queueFindings = [];
    if (sweep) {
      this.sweepLeft = new Set([...sweep.left, ...sweep.failed]);
      this.sweepChange = this.queueChange(parent, sweep.left, sweep.failed);
      for (const number of sweep.failed) if ((parent.sweep?.failures?.[number] || 0) + 1 >= 3) queueFindings.push({ code: 'SWEEP_TASK_UNREADABLE', issue: number });
      for (const code of this.queued.findings || []) queueFindings.push({ code, issue: parent.parent_issue });
    }
    // CURRENT's first line, once the parent has a saved queue: this pass's time when it is set to
    // finish, otherwise how long the board has been out of date.
    const record = this.queued?.record ?? null;
    // Within an hour of the last finished pass the line keeps that pass's time, so a pass that changes
    // nothing else does not rewrite the page; the sweep runs hourly, so the time moves every pass.
    const now = this.now();
    const shown = record?.last_complete_at && Date.parse(now) >= Date.parse(record.last_complete_at) && Date.parse(now) - Date.parse(record.last_complete_at) < BOARD_REDRAW_MS ? record.last_complete_at : now;
    this.board = sweep ? { record, time: shown, complete: Boolean(sweep.changedComplete && !sweep.left.length && !sweep.failed.length), left: sweep.left.length + sweep.failed.length }
      : { keep: boardLineOf(observed.issues.get(parent.parent_issue)?.body) };
    const resolutions = this.recover([
      { kind: 'parent', number: parent.parent_issue, doc: parent },
      ...[...children.values()].filter(entry => entry.doc).map(entry => ({ kind: 'child', number: entry.doc.issue, doc: entry.doc })),
    ], observed, holds);
    const findings = [...queueFindings];
    if (this.pass.progress?.interrupted) findings.push({ code: 'PASS_STOPPED', issue: parent.parent_issue, diagnostics: this.pass.progress.interrupted });
    // The board's "Sweep stuck" warning is a finding too, so it reaches the Attention line and the
    // controller's queue instead of living only on the page.
    if (this.queued?.stuck?.(this.sweepRead || 0)?.stuck) findings.push({ code: 'SWEEP_STUCK', issue: parent.parent_issue });
    const effects = [];
    if (observed.additions.length) {
      effects.push({kind:'add_native_children',target:{issue:parent.parent_issue},outcomes:observed.additions});
      parent = {...parent,outcomes:[...parent.outcomes,...observed.additions]};
    }
    // The release data updates first, so everything this pass draws and reports reads the updated catalogue.
    parent = this.planReleaseUpdates(parent, only, parentOverride, effects, findings) || parent;
    if (observed.prGraph?.advance) effects.push({kind:'advance_pr_watermark',target:{issue:parent.parent_issue},watermark:observed.prGraph.scanStarted});
    if (observed.closing) {
      const closing=observed.closing;
      findings.push(...closing.seen);
      if (JSON.stringify(canonical(closing.cursors)) !== JSON.stringify(canonical(parent.private?.closing_scan || []))
        || closing.issueWatermark !== parent.private?.graph_issue_watermark) effects.push({kind:'advance_closing_scan',target:{issue:parent.parent_issue},pending:closing.cursors,watermark:closing.issueWatermark || null});
      let prepared=0;
      for (const item of closing.due) {
        if (prepared>=require('./closing-comments.cjs').POST_CAP) break;
        try {
          const body=this.closing.dueBody(item,children);
          effects.push({kind:'post_closing_backstop',target:{issue:item.number,kind:item.kind,closed_at:item.closed_at,body}});
          prepared++;
        } catch(error) {
          if (STOPS_PASS.has(error.code)) throw error;
          closing.errors.push(`The closing comment for ${item.kind} #${item.number} could not be prepared; retry next pass.`);
        }
      }
    }
    findings.push(...(observed.prGraph?.withoutTask || []).map(pr=>({code:'PR_WITHOUT_TASK',issue:pr.number,fact_at:pr.closed_at || null})));
    const held = observed.prGraph?.scanHeld; if (held && newReadersReady(this.binding)) findings.push({ code: 'PR_SCAN_HELD', issue: parent.parent_issue, detail: `The closed-PR watermark stays at ${held.watermark}: the GitHub login was not read (${held.reason}), so whose pull requests ${held.prs.map(n => `#${n}`).join(', ')} are was not judged, and each pass reads every close since. ${FINDING_CODES.PR_SCAN_HELD.next_action}` });
    this.planContext = { parent, children };
    this.passBlockerFacts = this.answerReturns = null;
    this.diffParentLifecycle(parent, observed, effects, findings, holds);
    const desiredDocs = new Map();
    // Pages frozen before and open again: laid out from their hand-written text (projectTrace).
    this.thawPages = new Set();
    // Gates left open that this pass could not judge keep their finding (settleLanded).
    this.landedHolds = [];
    // Tasks whose unlink this pass held back (below); none of them freezes this pass.
    this.heldDetaches = new Set();
    for (const outcome of parent.outcomes) {
      const existing = children.get(outcome.issue)?.doc || null;
      if ((only && outcome.issue !== only) || (this.scope && !this.scope.has(outcome.issue))) { if (existing) desiredDocs.set(outcome.issue, existing); continue; }
      const page = observed.issues.get(outcome.issue);
      if (frozenTask(page, existing)) {
        // A frozen task is left as it is; the state gets its entry once, from the mark.
        const mark = trustedMark(page);
        if (existing && mark && !existing.private?.frozen) {
          const desired = { ...clone(existing), private: { ...existing.private, frozen: { at: this.now(), sha: mark.sha } } };
          effects.push({ kind: 'update_state', target: { issue: outcome.issue }, fields: ['private'], doc: desired });
          desiredDocs.set(outcome.issue, desired);
        } else if (existing) desiredDocs.set(outcome.issue, existing);
        continue;
      }
      if (page?.state === 'open' && existing?.private?.frozen) this.thawPages.add(outcome.issue);
      const { doc: folded, checks, journals, findings: journalFindings, holds: journalHolds } = this.desiredChild(outcome, existing, observed);
      const { doc: desired, landed } = existing ? this.settleLanded(outcome, folded, observed, journals, findings) : { doc: folded, landed: [] };
      findings.push(...journalFindings);
      holds.push(...journalHolds);
      this.diffChild(outcome, existing, desired, checks, observed, findings, effects, journals, landed);
      desiredDocs.set(outcome.issue, desired);
    }
    if (!only && !parentOverride) require('./programme-freed-tasks.cjs').freeTasks({ parent, docs: desiredDocs, facts: this.passBlockerFacts ||= this.blockerFacts(observed), effects, helpers: module.exports });
    // A pass that reopens or completes the parent, or could not read its native tree, detaches nothing:
    // a detach moves the native tree the lifecycle write was planned against, so the write refused as
    // moved and stayed UNKNOWN, and once every task was detached an empty tree never completed. The next
    // pass detaches.
    if (effects.some(effect => effect.kind === 'set_parent_state') || holds.some(hold => hold.code === 'PARENT_LIFECYCLE_UNKNOWN')) {
      for (let index = effects.length - 1; index >= 0; index -= 1) if (effects[index].kind === 'detach') { this.heldDetaches.add(effects[index].target.issue); effects.splice(index, 1); }
      for (let index = findings.length - 1; index >= 0; index -= 1) if (findings[index].code === 'NATIVE_DETACH_FINISHED') findings.splice(index, 1);
    }
    const plannedParents = new Map(effects.filter(effect => ['attach', 'reparent', 'detach'].includes(effect.kind)).map(effect => [effect.target.issue, effect.kind === 'detach' ? null : effect.target.parent]));
    if (!only) this.diffOrder(parent, observed, effects, findings, plannedParents, desiredDocs);
    // Blocks are rendered from the revisions the documents will have after this pass.
    const projected = new Map([...desiredDocs].map(([number, doc]) => {
      const existing = children.get(number)?.doc;
      const copy = clone(doc);
      copy.revision = existing ? existing.revision + (contentDigest(existing) === contentDigest(doc) ? 0 : 1) : 1;
      // A next action or keep-open mark this pass sets counts as set now, as the write will stamp it.
      stampChild(existing || null, copy, this.now(), { readers: newReadersReady(this.binding), facts: factsReady(this.binding) });
      return [number, copy];
    }));
    // Open rows nobody has checked, on every open task, whichever ones this pass reads in full; before the pages, which show what they leave to build.
    const rowChecks = parentOverride ? null : require('./programme-row-checks.cjs').RowCheckPass.judge({ parent, docs: desiredDocs, observed, now: this.now(), binding: this.binding, account: this.reader.ownAccount?.(), pageRows: rowsReader() });
    this.rowChecks = rowChecks;
    const blockHoldStart = holds.length;
    this.diffBlocks(parent, projected, observed, only, effects, findings, holds, null, resolutions);
    const blockHolds = new Set(holds.slice(blockHoldStart));
    this.diffUntracked(parent, desiredDocs, observed, only, findings);
    this.diffIdle(parent, desiredDocs, observed, only, findings);
    this.diffHandover(parent, desiredDocs, observed, only, findings, children);
    this.diffAgentUat(parent, desiredDocs, observed, only, findings);
    if (!only) this.diffBlockers(parent, desiredDocs, observed, findings);
    if (!only && newReadersReady(this.binding)) findings.push(...require('./programme-blocker-graph.cjs').blockerGraphFindings({ parent, docs: desiredDocs, observed, findings, board: this.boardFactsFor(parent, desiredDocs, observed), facts: this.passBlockerFacts, helpers: module.exports }));
    this.diffAged(parent, desiredDocs, observed, only, findings, rowChecks);
    this.diffBoard(parent, desiredDocs, observed, only, findings);
    this.diffStaleNet(parent, desiredDocs, observed, only, findings, effects, holds);
    if (!only) findings.push(...(rowChecks?.findings || []));
    this.diffOpenPrs(parent, desiredDocs, observed, findings);
    this.diffMergeWait(parent, desiredDocs, observed, findings);
    if (!only && !parentOverride) this.diffVisibility(parent, effects, findings);
    if (!only && !parentOverride) this.turnOn?.record(parent.parent_issue, effects);
    this.diffReviewDue(parent, desiredDocs, observed, findings);
    this.diffCloseDue(parent, desiredDocs, observed, only, findings);
    this.diffFreeze(parent, desiredDocs, observed, only, effects, findings);
    effects.push(...(this.rowMoves?.plan({ parent, docs: desiredDocs, observed, takes: issue => (!only || issue === only) && (!this.scope || this.scope.has(issue)) }) ?? []));
    if (!only) this.diffDrift(parent, projected, observed, effects, findings, holds);
    const legacy = parent.outcomes.filter(outcome => LEGACY_CLASSES.includes(outcome.class) && (!only || outcome.issue === only));
    if (legacy.length) findings.push({ code: 'CLASS_LEGACY', issue: parent.parent_issue, patch: legacyMigrationPatch(parent),
      detail: `${legacy.map(outcome => `#${outcome.issue} ${outcome.class}`).join(', ')} read as COMMITTED and sort like any other task, by queue number; to migrate, save this finding's patch (reconcile --json) and apply it whole with update-parent, which sets COMMITTED` });
    // Every open task's queue number, judged with the tasks this pass adds (the once-a-day check and the
    // controller takeover judge the live task list themselves, programme-number.cjs QueueNumberReader).
    if (!only && newReadersReady(this.binding)) {
      const problems = queueNumbers.numberProblems(parent.outcomes.filter(outcome => !isFinished(outcome, desiredDocs.get(outcome.issue)) && observed.issues.get(outcome.issue)?.state !== 'closed'));
      if (problems) findings.push({ code: 'QUEUE_NUMBER_DUE', issue: parent.parent_issue, diagnostics: problems, detail: queueDueText(problems) });
    }
    if (!only) for (const loop of dependencyCycles(queuedOutcomes(parent, desiredDocs))) findings.push({ code: 'DEPENDENCY_CYCLE', issue: parent.parent_issue, detail: `${loop.map(number => `#${number}`).join(', ')} wait for each other in a loop (after), so their after is set aside. Controller: remove the wrong after entry with update-parent` });
    const closedPrs = this.closedPrPages(parent, observed);
    // No task is called ready to close while its owner's test is owed or not read, neither by this pass nor by an entry it would hold.
    const { CLOSE_CODES, withoutOwed } = require('./programme-owed-tests.cjs');
    this.owedCloses = this.owedMergedOf(parent, desiredDocs, observed, findings.filter(finding => CLOSE_CODES.includes(finding.code)).map(finding => finding.issue));
    findings.splice(0, findings.length, ...withoutOwed(findings, this.owedCloses));
    this.planAttention(parent, projected, observed, only, Boolean(parentOverride), inventory, effects, findings, holds, resolutions, blockHolds, closedPrs);
    this.pass.planning();
    for (const effect of effects) effect.text = describeEffect(effect);
    for (const pr of this.fitPrPages) closedPrs.add(pr);
    // A broken block holds the whole pass only on a page the board still draws: the programme page or an
    // open task page. On a closed task page it holds that page alone, which is left as it is: the finding
    // is still raised (and kept in attention) on every pass that reads the page, while the pass completes,
    // so its closed-PR watermark and last complete time move on. Otherwise one hand-edited finished page
    // kept every pass incomplete for good.
    const tasks = new Set(parent.outcomes.map(outcome => outcome.issue));
    const holdsPass = entry => entry.code === 'MANAGED_BLOCK_BROKEN'
      && !(entry.issue !== parent.parent_issue && tasks.has(entry.issue) && observed.issues.get(entry.issue)?.state === 'closed');
    return { parent, parentSha: parentRead.sha, override: Boolean(parentRead.override), issueScoped: Boolean(only), children, observed, findings, effects, holds, resolutions, snapshot, closedPrs,
      complete: !only && !parentOverride && (!inventory || inventory.complete) && (!observed.prGraph || observed.prGraph.complete) && [...observed.discovery.values()].every(entry => entry.complete !== false)
        && [parent.parent_issue, ...parent.outcomes.map(outcome => outcome.issue)].filter(number => !this.scope || number === parent.parent_issue || this.scope.has(number)).every(number => Boolean(observed.issues.get(number)))
        // A queued pass is complete only when its changed list was whole and its queue ends empty.
        && (!sweep || (sweep.changedComplete && !sweep.left.length && !sweep.failed.length))
        && !findings.some(holdsPass) };
  }

  // The queue a queued pass leaves: the tasks it did not reach, in order, then the ones that failed
  // (each counted, so three in a row raise a finding). Unchanged, it writes nothing.
  queueChange(stored, left, failed) {
    const failures = { ...(stored.sweep?.failures || {}) };
    for (const number of this.scope || []) delete failures[number];
    for (const number of failed) failures[number] = (stored.sweep?.failures?.[number] || 0) + 1;
    const queue = [...new Set([...left, ...failed])];
    return doc => {
      const live = new Set(doc.outcomes.map(outcome => outcome.issue));
      const next = { queue: queue.filter(number => live.has(number)),
        failures: Object.fromEntries(Object.entries(failures).filter(([number]) => live.has(Number(number))).sort(([a], [b]) => a - b)) };
      const accounts = this.accounts?.put(doc);
      if (JSON.stringify(canonical(doc.sweep || null)) === JSON.stringify(canonical(next))) return accounts ? doc : null;
      doc.sweep = next;
      return doc;
    };
  }

  // CURRENT's freshness line. An issue-scoped pass repeats what the last finished pass recorded.
  // A finished pass says when the board was updated. A pass that stops early says so in a short,
  // calm note beside its own time (it did update what it read), and the next run carries on. Only a
  // sweep that is truly stuck gets a warning: no pass finished for six hours, and the passes in
  // those hours read fewer than ten tasks in all.
  boardLine(parent) {
    const board = this.board;
    if (!board) return null;
    if ('keep' in board) return board.keep;
    const record = board.record || {};
    const sgt = time => `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(time))} SGT`;
    if (board.complete && !this.pass.stopped) return `Board updated: ${sgt(board.time)} (state revision ${parent.revision})`;
    const reason = this.stopReason || this.pass.stopReason || this.pausedBy || (this.pass.stopped ? 'time limit' : board.left ? 'tasks still to check' : record.reason || 'an incomplete read');
    const tasks = `${board.left} task${board.left === 1 ? '' : 's'}`;
    const stuck = this.queued?.stuck?.(this.sweepRead || 0);
    if (stuck?.stuck) {
      const since = record.last_complete_at ? `since ${sgt(record.last_complete_at)}` : 'yet';
      return `⚠️ Sweep stuck: no pass has finished ${since}, and the passes in the last 6 hours read ${stuck.read} task${stuck.read === 1 ? '' : 's'}. ${tasks} still to check (${reason}).`;
    }
    const app = this.queued?.host === 'cloud' ? ' App' : '';
    const next = board.left ? `the next run picks up the ${tasks} left` : 'the next run reads it again';
    const note = reason === 'GitHub rate limit' ? `Paused at GitHub's hourly${app} limit; ${next}.`
      : reason === 'request cap' ? `Paused at this pass's request limit; ${next}.`
        : reason === 'time limit' ? `Paused at this pass's time limit; ${next}.`
          : reason === 'tasks still to check' ? `${next[0].toUpperCase()}${next.slice(1)}.`
            : `Not every read finished (${reason}); ${next}.`;
    return `Board updated: ${sgt(this.now())} (state revision ${parent.revision}). ${note}`;
  }

  // Only verified stored state proves the predecessor was reported. Its controller answer and
  // whether this pass planned an attention write do not change that persistence fact.
  reportStoredProgress(parent) {
    const interrupted = this.pass.progress?.interrupted;
    if (interrupted && parent.attention?.some(entry => entry.code === 'PASS_STOPPED'
      && JSON.stringify(canonical(entry.diagnostics)) === JSON.stringify(canonical(interrupted)))) this.pass.progress.reported();
  }

  // A state batch on the documents as they stand now. A sweep's lease opens its commit window
  // first, so no separate lease write lands between this snapshot and the end of the commit.
  openBatch(earlier, parentNumber) {
    const lease = this.queued?.lease || null;
    lease?.open();
    try {
      const batch = new StateBatch(this.store, this.store.currentSnapshot(earlier), parentNumber);
      batch.lease = lease;
      return batch;
    } catch (error) { lease?.close({}); throw error; }
  }

  // Saved states, parent page, queue, then completion. Every group shares the process deadline.
  apply(plan) {
    if (plan.override) throw new ProgrammeError('USAGE', 'A parent document read from a file can only be used for a dry run.');
    const writer = this.writer;
    const results = [];
    const holds = [...plan.holds];
    const parentNumber = plan.parent.parent_issue;
    let parentDoc = null;
    let docs = null;
    // The state phase is staged on the plan's snapshot and published in one commit before any page
    // or GitHub effect runs. Effect bookkeeping after it keeps the per-document compare-and-swap.
    let batch = plan.snapshot?.head ? this.openBatch(plan.snapshot, parentNumber) : null;
    if (batch && !this.handoverSkip(plan)) batch.files = this.handoverFiles(plan);
    const staged = [];
    const settledChildren = new Map([...plan.children].filter(([,entry])=>entry.doc).map(([number,entry])=>[number,entry.doc]));
    const writtenChildren = new Set();
    const verifiedBodies = new Set();
    // A merged or closed PR's over-budget finding resolves on a complete pass (closedPrPages), and so does
    // an open PR page read this pass that now fits (diffPrPages); a stopped plan carries no set.
    const closedPrs = plan.closedPrs instanceof Set ? plan.closedPrs : new Set();
    const sizeIds = new Set([...(plan.parent.attention || []), ...plan.findings]
      .filter(entry => PAGE_CODES.includes(entry.code)).map(entry => findingId('reconcile', entry.code, entry.issue)));
    const canResolveSize = (entry, includeParent = false) => PAGE_CODES.includes(entry.code) && sizeIds.has(entry.id)
      && !plan.findings.some(finding => finding.code === entry.code && finding.issue === entry.issue)
      && (verifiedBodies.has(entry.issue) || closedPrs.has(entry.issue) || (includeParent && entry.issue === parentNumber)) && OPEN_FINDING_STATES.includes(entry.state);
    // The parent fence is read again immediately before every state write and every GitHub change,
    // so a takeover stops this pass at its next effect (STALE_WRITER). An intent it leaves IN_FLIGHT
    // is settled by readback in the successor's next pass, never replayed.
    const guard = () => {
      // While the state phase is staged, the fence is the snapshot's; the commit re-checks it.
      const fresh = batch ? batch.parent() : this.store.read('parent', parentNumber).doc;
      authoriseWrite('parent', fresh, null, writer);
      parentDoc = fresh;
      if (!batch) this.reportStoredProgress(parentDoc);
    };
    guard();
    const mutateDoc = (kind, number, options) => {
      guard();
      const result = batch ? batch.mutate(kind, number, { writer, ...options }) : this.store.mutate(kind, number, { writer, parentDoc, ...options });
      if (kind === 'parent') {
        parentDoc = result.doc;
        if (!batch) this.reportStoredProgress(parentDoc);
      } else {
        if (result.outcome === 'WRITTEN' || result.outcome === 'STAGED') writtenChildren.add(number);
        if (result.doc) settledChildren.set(number,result.doc);
        if (docs && result.doc) docs.set(number, result.doc);
      }
      return result;
    };
    // A hold stops later effects of the same scope on that issue: a body hold never blocks its links.
    const held = new Map();
    const markHeld = (target, scope) => { if (!held.has(target)) held.set(target, new Set()); held.get(target).add(scope); };
    const isHeld = (target, scope) => Boolean(held.get(target) && (held.get(target).has('all') || held.get(target).has(scope)));
    for (const entry of holds) markHeld(entry.target, entry.scope || 'all');
    const outcomes = new Map(plan.parent.outcomes.map(outcome => [outcome.issue, outcome]));
    const record = (effect, outcome, detail = null) => {
      results.push({ kind: effect.kind, target: effect.target, text: effect.text, outcome, ...(detail ? { detail } : {}) });
      if (batch) staged.push({ effect, result: results.at(-1), key: ['add_native_children', 'update_attention', 'release_update', ...RECORD_KINDS].includes(effect.kind) ? `parent:${parentNumber}` : `child:${effect.target.issue}` });
      if (this.pass.phase === 'state') this.pass.tick();
    };
    let stoppedRecorded = false;
    const recordStopped = () => {
      if (!this.pass.stopped || stoppedRecorded) return;
      const finding = { code: 'PASS_STOPPED', issue: parentNumber, diagnostics: this.pass.stopped };
      mutateDoc('parent', parentNumber, { change: doc => {
        this.foldParent('stopped', doc, this.folded([{ source: 'reconcile', complete: false, seen: [finding] }], this.now()));
        return doc;
      } });
      plan.findings.push(finding);
      holds.push({ code: 'PASS_STOPPED', target: `#${parentNumber}`, detail: findingText(finding) });
      stoppedRecorded = true;
    };
    const hold = (effect, code, detail, diagnostics = null) => {
      const scope = holdScope(effect.kind);
      holds.push({ code, target: `#${effect.target.issue}`, detail, scope, ...(diagnostics ? { diagnostics } : {}) });
      markHeld(`#${effect.target.issue}`, scope);
      if (PAGE_CODES.includes(code) && diagnostics) {
        const finding = { code, issue: effect.target.issue, diagnostics, detail: 'The projected page reaches the redraw threshold' };
        const previous = plan.findings.find(entry => entry.code === code && entry.issue === finding.issue);
        if (previous) Object.assign(previous, finding); else plan.findings.push(finding);
        mutateDoc('parent', parentNumber, { change: doc => this.foldParent(`hold:${code}:${finding.issue}`, doc, this.folded([{ source: 'reconcile', complete: false, seen: [finding] }], this.now())) ? doc : null });
      }
    };

    // Resolve recovered effects once per document. Readback still decides each intent separately.
    const recoveredDocs = new Map();
    for (const resolution of plan.resolutions.filter(entry => entry.outcome !== 'UNKNOWN'
      // A missing repair comment is still owed. Keep its intent until the re-planned
      // effect runs, even if an unrelated hold or the budget skips lifecycle this pass.
      && !(entry.outcome === 'NOT_DONE' && plan.parent.pending_effects.some(effect =>
        effect.intent_id === entry.intent_id && effect.kind === 'post_parent_repair')))) {
      const key = `${resolution.kind}:${resolution.number}`;
      if (!recoveredDocs.has(key)) recoveredDocs.set(key, []);
      recoveredDocs.get(key).push(resolution);
    }
    for (const resolutions of recoveredDocs.values()) {
      const { kind, number } = resolutions[0];
      mutateDoc(kind, number, {
        change: doc => {
          for (const resolution of resolutions.filter(entry => entry.archive)) {
            const registered = doc.page_archive?.find(entry => entry.key === resolution.archive.key);
            if (registered) {
              if (registered.comment_id && registered.comment_id !== resolution.archive.comment_id && registered.login !== resolution.archive.login) rejectArchiveIds(registered, [registered.comment_id]);
              Object.assign(registered, resolution.archive);
            }
          }
          for (const resolution of resolutions.filter(entry => entry.untrusted)) {
            const entry = doc.page_archive?.find(entry => entry.key === resolution.untrusted.key);
            if (entry) detachArchive(entry);
            this.foldParent(`untrusted:${number}:${resolution.untrusted.key}`, doc, this.folded([{ source: 'reconcile', complete: false, seen: [{ code: 'ARCHIVE_COMMENT_UNTRUSTED', issue: number, diagnostics: { reason: resolution.untrusted.reason } }] }], this.now()));
          }
          for (const resolution of resolutions.filter(entry => entry.rejectedArchive)) {
            const entry = doc.page_archive?.find(entry => entry.key === resolution.rejectedArchive.key);
            if (entry) rejectArchiveIds(entry, resolution.rejectedArchive.ids);
            this.foldParent(`rejected:${number}:${resolution.rejectedArchive.key}`, doc, this.folded([{ source: 'reconcile', complete: false, seen: [{ code: 'ARCHIVE_COMMENT_UNTRUSTED', issue: number, diagnostics: { reason: resolution.rejectedArchive.reason } }] }], this.now()));
          }
          const kept = doc.pending_effects.filter(effect => !resolutions.some(entry => entry.intent_id === effect.intent_id));
          if (kept.length === doc.pending_effects.length) return null;
          doc.pending_effects = kept;
          recordDetached(doc, resolutions.filter(entry => entry.detached).map(entry => entry.detached), this.now());
          return doc;
        },
      });
    }

    // Each group's intents live on the parent. Each callback keeps its fence and independent
    // readback. A crash leaves the whole uncommitted group for recover(), including unrun effects.
    const withIntents = jobs => {
      if (!jobs.length || (redrawing ? this.pass.left() < END_RESERVE_MS : this.pass.stop())) return;
      const intents = jobs.map(({ effect }) => ({ intent_id: intentId(effect.kind, effect.target), kind: effect.kind, target: effect.target, state: 'IN_FLIGHT' }));
      mutateDoc('parent', parentNumber, { change: doc => {
        for (const intent of intents) if (!doc.pending_effects.some(entry => entry.intent_id === intent.intent_id)) doc.pending_effects.push(intent);
        return doc;
      } });
      const settled = new Map();
      for (const [index, { effect, run }] of jobs.entries()) {
        if (redrawing ? this.pass.left() < END_RESERVE_MS : this.pass.stop()) break;
        if (isHeld(`#${effect.target.issue}`, holdScope(effect.kind))) continue;
        let outcome, detail = null, code = null;
        try { ({ outcome, detail = null, code = null } = run()); }
        catch (error) {
          if (STOPS_PASS.has(error.code)) throw error;
          outcome = 'UNKNOWN'; detail = error.message;
        }
        settled.set(intents[index].intent_id, outcome);
        // Nothing was written: the caller draws the page once more (the programme page's catch-up).
        if (outcome === 'AGAIN') continue;
        if (outcome === 'UNKNOWN') hold(effect, 'EFFECT_UNKNOWN', detail || 'the readback did not settle the outcome');
        else if (outcome === 'NOT_DONE') hold(effect, code || 'EFFECT_NOT_DONE', detail || 'GitHub did not make the change');
        record(effect, outcome, detail);
        if (outcome !== 'UNKNOWN') this.pass.tick();
      }
      mutateDoc('parent', parentNumber, { change: doc => {
        recordDetached(doc, doc.pending_effects.filter(entry => entry.kind === 'detach' && settled.get(entry.intent_id) === 'DONE').map(entry => entry.target), this.now());
        doc.pending_effects = doc.pending_effects.filter(entry => {
          const outcome = settled.get(entry.intent_id);
          if (outcome === 'UNKNOWN') entry.state = 'UNKNOWN';
          return !outcome || outcome === 'UNKNOWN' || outcome === 'NOT_DONE' && entry.kind === 'post_parent_repair';
        });
        return doc;
      } });
    };
    let group = [];
    const withIntent = (effect, run) => { group.push({ effect, run }); };
    const flush = () => { const jobs = group; group = []; withIntents(jobs); };
    const phase = (name, total) => { flush(); if (this.pass.stop()) return false; this.pass.phaseAt(name, total); return true; };
    this.pass.phaseAt('state', plan.effects.filter(entry => ['add_native_children', 'update_attention', 'release_update', ...RECORD_KINDS, 'create_state', 'update_state', 'copy_child_lifecycle'].includes(entry.kind)).length);

    // These effects have no caller-supplied patch. Only the refresh observation owner may use them;
    // the lock and parent fence stay in force, and each source issue is checked again before CAS.
    const requireRefresh = () => {
      if (!this.refreshFacts || writer?.by_hash !== true) throw new ProgrammeError('ROLE_REFUSED','Only the locked refresh may copy observed graph facts.');
    };
    const copyLifecycle = (doc, effect) => {
      requireRefresh();
      const observed = plan.observed.issues.get(effect.target.issue);
      const fresh = this.reader.issue(effect.target.issue);
      checkLifecycleObservation(observed, fresh);
      const expected = plan.children.get(effect.target.issue)?.doc;
      if (expected && CLOSE_FIELDS.some(key => JSON.stringify(doc[key]) !== JSON.stringify(expected[key]))) throw new ProgrammeError('GRAPH_FACT_STALE', 'Controller lifecycle changed after observation; refresh again.');
      return copyIssueLifecycle(doc, fresh);
    };
    const copiedChildren = new Set();
    for (const effect of plan.effects.filter(entry=>entry.kind === 'add_native_children')) {
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      requireRefresh();
      try {
        let added=[];
        const result=mutateDoc('parent',parentNumber,{change:doc=>{
          const next=clone(doc);
          added=[];
          for (const outcome of effect.outcomes) {
            if (doc.outcomes.some(entry=>entry.issue===outcome.issue)) continue;
            const observed=plan.observed.issues.get(outcome.issue);
            const fresh=this.reader.issue(outcome.issue);
            const parentAllowed=outcome.parent===parentNumber || doc.outcomes.some(entry=>entry.issue===outcome.parent);
            if(!parentAllowed || observed?.complete !== true || fresh?.complete !== true || fresh.is_pull_request || observed.parent !== outcome.parent || fresh.parent !== outcome.parent
              || registeredParents(this.binding).includes(outcome.issue)
              || outcome.parent !== parentNumber && registeredParents(this.binding).includes(outcome.parent)) {
              throw new ProgrammeError('GRAPH_FACT_STALE','Native membership changed after observation; refresh again.');
            }
            next.outcomes.push({...outcome});
            added.push(setupTaskOf(fresh) || {code:'CHILD_ADDED',issue:outcome.issue});
          }
          // The catalogue entry and its notice commit together. A stale or failed add can never
          // leave a notice for a task the refresh did not add.
          this.foldParent('adopt', next, this.folded([{source:'reconcile',complete:false,seen:added}], this.now()));
          return next;
        }});
        if(result.outcome !== 'NOOP') plan.findings.push(...added);
        record(effect,result.outcome==='NOOP'?'NOOP':'DONE');
      } catch(error) {
        if(STOPS_PASS.has(error.code)) throw error;
        hold(effect,error.code || 'STATE_WRITE_FAILED',error.message); record(effect,'HELD',error.message);
        // No child document may be created without its successfully recorded catalogue owner.
        for(const outcome of effect.outcomes) markHeld(`#${outcome.issue}`,'all');
      }
    }

    // 1. State documents: the release data updates first, run again on the document read now (each is
    // idempotent, so one another writer made meanwhile is not made twice) and recorded in the parent's
    // private part; then the repository's visibility as read this pass; then the parent's attention
    // findings, re-folded on the document read now so an acknowledgement made since planning is kept.
    for (const effect of plan.effects.filter(entry => entry.kind === 'release_update')) {
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      try {
        const result = mutateDoc('parent', parentNumber, { change: doc => {
          const ran = runReleaseUpdates({ docs: [doc], scope: 'parent', records: doc.private?.release_updates, running: this.toolkitVersion, now: effect.now, registry: this.releaseUpdates });
          if (!ran.applied.length) return null;
          return { ...ran.docs[0], private: { ...ran.docs[0].private, release_updates: ran.records } };
        } });
        record(effect, result.outcome === 'NOOP' ? 'NOOP' : 'DONE');
      } catch (error) {
        if (STOPS_PASS.has(error.code)) throw error;
        record(effect, 'HELD', error.message);
        hold(effect, error.code || 'STATE_WRITE_FAILED', error.message);
      }
    }
    for (const effect of plan.effects.filter(entry => RECORD_KINDS.includes(entry.kind))) {
      const { key, stands } = RECORDED_FACTS[effect.kind];
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      try {
        const result = mutateDoc('parent', parentNumber, { change: doc => {
          if (stands(doc.private?.[key], effect.fact)) return null;
          const next = { ...doc, private: { ...doc.private, [key]: effect.fact } };
          // The record and its finding commit together, as adoption does with its notice: a pass that
          // stops before the attention write still leaves the finding open, and a later pass, which reads
          // the record as current, would never raise it.
          if (effect.finding) this.foldParent(key, next, this.folded([{ source: 'reconcile', complete: false, seen: [effect.finding] }], effect.now));
          return next;
        } });
        record(effect, result.outcome === 'NOOP' ? 'NOOP' : 'DONE');
      } catch (error) {
        if (STOPS_PASS.has(error.code)) throw error;
        record(effect, 'HELD', error.message);
        hold(effect, error.code || 'STATE_WRITE_FAILED', error.message);
      }
    }
    for (const effect of plan.effects.filter(entry => entry.kind === 'update_attention')) {
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      try {
        const result = mutateDoc('parent', parentNumber, { change: doc => {
          const stored = attentionEntries(doc);
          const plannedIds = new Set(attentionEntries(plan.parent).map(entry => entry.id));
          const concurrent = stored.filter(entry => !plannedIds.has(entry.id)).map(entry => entry.id);
          const stoppedIds = stored.filter(entry => entry.code === 'PASS_STOPPED').map(entry => entry.id);
          // A reason or next step moves with its answer (writeParentAttention), and goes when neither keeps it.
          const changed = this.foldParent('attention', doc, this.folded((effect.rowChecks?.folds(effect.folds, doc) ?? effect.folds).map(fold => ({ ...fold, hold: [...(fold.hold || []), ...concurrent, ...stoppedIds] })), effect.now),
            { now: effect.now, frozen: effect.frozen || [] });
          const closeDue = closeDueSessions(doc.private?.close_due, doc.attention, effect.closeDue);
          const sameDue = JSON.stringify(canonical(closeDue)) === JSON.stringify(canonical(doc.private?.close_due || {}));
          const checked = effect.rowChecks?.put(doc);
          if (!changed && sameDue && !checked) return null;
          if (!sameDue) doc.private = { ...doc.private, close_due: closeDue };
          return doc;
        } });
        record(effect, result.outcome === 'NOOP' ? 'NOOP' : 'DONE');
      } catch (error) {
        if (STOPS_PASS.has(error.code)) throw error;
        record(effect, 'HELD', error.message);
        hold(effect, error.code || 'STATE_WRITE_FAILED', error.message);
      }
    }
    for (const effect of plan.effects.filter(entry => entry.kind === 'create_state' || entry.kind === 'update_state')) {
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      if(isHeld(`#${effect.target.issue}`,'all')) { record(effect,'SKIPPED','catalogue adoption held'); continue; }
      const checkFreshState = (doc, { created }) => {
        guard();
        const outcome = parentDoc.outcomes.find(entry => entry.issue === effect.target.issue);
        // Keep an absent child absent: defaults from the planned outcome are not completion proof.
        const child = created ? null : doc;
        const freshPr = child?.pr?.number ?? null;
        const expectedPr = plan.children.get(effect.target.issue)?.doc?.pr?.number ?? null;
        // Even a plan with no discovered PR must keep one recorded since planning.
        if (freshPr !== null && freshPr !== (effect.doc.pr?.number ?? null) && freshPr !== expectedPr) {
          throw new ProgrammeError('PR_BACKFILL_STALE', 'The task PR changed after planning; run reconciliation again.');
        }
        if (effect.backfill && (freshPr !== effect.backfill.expected_pr || !backfillEligible(outcome, child))) {
          throw new ProgrammeError('PR_BACKFILL_STALE', 'The task PR or completion eligibility changed after planning; run reconciliation again.');
        }
        // A recorded open PR goes only on a task that still records no PR and no branch, unfinished.
        if (effect.record && (freshPr !== null || child?.candidate?.branch || (child && isFinished(outcome, child)))) {
          throw new ProgrammeError('PR_BACKFILL_STALE', 'The task PR or branch was recorded after planning; run reconciliation again.');
        }
        // A followed head goes only where the head and branch are still the planned ones and nothing is bound to the
        // pull request the plan follows. It is asked of that one, never of the stored one the task moves on from:
        // returns on a merged pull request held every write of the task, so no pass listed the ones its other slices
        // opened, reviewed and landed (#1808 row 238).
        const followed = effect.follow && child ? { ...child, pr: effect.doc.pr, prs: effect.doc.prs, private: { ...child.private, pr_heads: effect.doc.private?.pr_heads } } : child;
        if (effect.follow && (child?.candidate?.head !== effect.follow.from || child?.candidate?.branch !== effect.doc.candidate?.branch || !headUnbound(followed))) {
          throw new ProgrammeError('PR_BACKFILL_STALE', 'The task head, branch, gate return, review or UAT changed after planning; run reconciliation again.');
        }
      };
      try {
        const desired = effect.doc;
        // The controller may have written the child after planning. Only PR observations, a
        // completion time taken from the issue and the journals read in this pass belong to it: the
        // gate is re-folded from those journals on the document read at apply time, so an
        // assignment issued since planning is never overwritten.
        const fields = effect.kind === 'create_state' ? ['pr', ...(effect.record ? ['candidate'] : []), ...(desired.private?.pr_heads || desired.private?.done_when || desired.private?.started_at ? ['private'] : []), ...(desired.prs ? ['prs'] : []), ...(desired.added_by_sweep ? ['added_by_sweep'] : []), ...(!this.refreshFacts && desired.completed_at ? ['completed_at'] : [])] : effect.fields.filter(key => (!effect.journals || !FOLD_FIELDS.includes(key)) && !(effect.landed && key === 'review'));
        const result = mutateDoc('child', effect.target.issue, {
          create: () => newChild({ repository: this.binding.repository, outcome: outcomes.get(effect.target.issue) }),
          onConflict: checkFreshState,
          change: (doc, context) => {
            // Recheck on every CAS retry as well as on the initial mutation read.
            checkFreshState(doc, context);
            const copy = plan.effects.find(entry => entry.kind === 'copy_child_lifecycle' && entry.target.issue === effect.target.issue);
            if (copy) doc = copyLifecycle(doc, copy);
            for (const key of fields) {
              // Of `private`, the sweep writes only the PR heads, what it read of the open PRs, the DONE WHEN count and open rows, the rows' states
              // (only onto the rows it read: a set since planning keeps its own) and the started mark (only
              // when the document has none); the rest stays as the controller left it.
              if (key === 'private') {
                if (desired.private?.pr_heads) doc.private = { ...doc.private, pr_heads: clone(desired.private.pr_heads) };
                // The frozen entry: set once from the mark, taken away once the page is thawed.
                if (desired.private?.frozen && !doc.private?.frozen) doc.private = { ...doc.private, frozen: clone(desired.private.frozen) };
                else if (!desired.private?.frozen && doc.private?.frozen && this.thawPages?.has(effect.target.issue)) { doc.private = { ...doc.private }; delete doc.private.frozen; }
                // The one-time drop of a borrowed-lane record an older Toolkit wrote (desiredChild plans it; same removal trigger).
                if (doc.private?.lane_borrow !== undefined) { doc.private = { ...doc.private }; delete doc.private.lane_borrow; }
                if (this.chatSigns) doc = this.chatSigns.note(doc);
                if (desired.private?.started_at && !doc.private?.started_at) doc.private = { ...doc.private, started_at: desired.private.started_at };
                const states = desired.private?.rows?.facts?.states;
                if (states && doc.private?.rows && doc.private.rows.record === desired.private.rows.record) {
                  doc.private = { ...doc.private, rows: { ...doc.private.rows, facts: { ...doc.private.rows.facts, states: clone(states) } } };
                }
                for (const name of ['done_when', 'open_rows', 'open_prs']) {
                  if (desired.private?.[name]) doc.private = { ...doc.private, [name]: clone(desired.private[name]) };
                  else if (doc.private?.[name]) { doc.private = { ...doc.private }; delete doc.private[name]; }
                }
                continue;
              }
              if (key === 'blockers') { doc = require('./programme-freed-tasks.cjs').takeOut(doc, effect.met); continue; }
              if (desired[key] === undefined) delete doc[key];
              else doc[key] = clone(desired[key]);
            }
            if (effect.record && doc.lifecycle === 'PLANNED') doc.lifecycle = 'ACTIVE';
            if (effect.journals) doc = foldJournals(doc, effect.journals).doc;
            // Each gate this pass retires is judged again on the document this write holds.
            return (effect.landed || []).reduce((next, entry) => this.landedGates().retire(next, entry, this.now()), doc);
          },
        });
        record(effect, result.outcome === 'NOOP' ? 'NOOP' : 'DONE');
        copiedChildren.add(effect.target.issue);
      } catch (error) {
        if (STOPS_PASS.has(error.code)) throw error;
        record(effect, 'HELD', error.message);
        hold(effect, error.code || 'STATE_WRITE_FAILED', error.message);
      }
    }

    for (const effect of plan.effects.filter(entry=>entry.kind==='copy_child_lifecycle')) {
      if (copiedChildren.has(effect.target.issue)) { record(effect, 'DONE'); continue; }
      if (this.pass.stop(PAGE_RESERVE_MS)) break;
      requireRefresh();
      if(isHeld(`#${effect.target.issue}`,'all')) {record(effect,'SKIPPED','child state held');continue;}
      try {
        const result=mutateDoc('child',effect.target.issue,{change:doc=>copyLifecycle(doc,effect)});
        record(effect,result.outcome==='NOOP'?'NOOP':'DONE');
      } catch(error) {
        if(STOPS_PASS.has(error.code)) throw error;
        hold(effect,error.code || 'STATE_WRITE_FAILED',error.message); record(effect,'HELD',error.message);
      }
    }

    if (batch) {
      recordStopped();
      // The queue this pass leaves rides the same commit, and so does the sweep's lease (its progress
      // and renewed expiry) when it lives in the same store; otherwise its progress is written once.
      if (this.sweepChange) mutateDoc('parent', parentNumber, { change: this.sweepChange });
      try { this.store.commitBatch(batch); }
      catch (error) {
        if (error.code === 'STATE_READBACK_MISMATCH') {
          // The commit may stand but cannot be trusted: no state effect counts and nothing else runs.
          this.handoverUnsaved(error.message);
          for (const entry of staged) if (entry.result.outcome !== 'NOOP') Object.assign(entry.result, { outcome: 'HELD', detail: error.message });
          holds.push({ code: error.code, target: `#${parentNumber}`, detail: error.message });
          return { results, holds, attention: attentionLine(plan.parent.attention, this.now()) };
        }
        if (error.code !== 'STATE_BRANCH_BUSY') throw error;
        this.handoverUnsaved('the state branch was busy');
        // Nothing was written and no effect runs. The stop is kept outside the state (lease, note).
        this.pass.stopped = { cause: 'time_limit', phase: 'state', done: this.pass.done, total: this.pass.total, started_at: this.pass.started_at };
        this.stopReason = error.reason;
        for (const entry of staged) if (entry.result.outcome !== 'NOOP') Object.assign(entry.result, { outcome: 'SKIPPED', detail: 'the state branch was busy; nothing was written' });
        const finding = { code: 'PASS_STOPPED', issue: parentNumber, diagnostics: this.pass.stopped };
        holds.push({ code: 'PASS_STOPPED', target: `#${parentNumber}`, detail: `${findingText(finding)} (the state branch was busy)` });
        return { results, holds, attention: attentionLine(plan.parent.attention, this.now()), noWrite: true };
      }
      // A document another writer changed during the commit is held alone; the rest stand.
      for (const entry of staged) {
        const error = batch.dropped.get(entry.key);
        if (!error || entry.result.outcome === 'NOOP') continue;
        Object.assign(entry.result, { outcome: 'HELD', detail: error.message });
        hold(entry.effect, error.code || 'STATE_WRITE_FAILED', error.message);
      }
      const committed = batch;
      batch = null;
      parentDoc = committed.documents('parent').get(parentNumber);
      this.reportStoredProgress(parentDoc);
      const childDocs = committed.documents('child');
      docs = new Map(plan.parent.outcomes.map(outcome => [outcome.issue, childDocs.get(outcome.issue)]).filter(([, doc]) => doc));
      for (const [number, doc] of docs) settledChildren.set(number, doc);
      for (const number of [...writtenChildren]) if (!committed.written.some(entry => entry.kind === 'child' && entry.number === number)) writtenChildren.delete(number);
    }

    let finalRedraw = false;
    let relays = 0;
    let finalAttention = null;
    let redrawing = false;
    const postsByIssue = new Map();
    const postsLeft = number => MAX_TOPIC_COMMENTS_PER_PASS - (postsByIssue.get(number) || 0);
    const posted = number => postsByIssue.set(number, (postsByIssue.get(number) || 0) + 1);
    // A page is held only when its body changed since it was read. Its update time is no guide: GitHub
    // moves it for every comment posted or edited on the issue, and a busy parent gets comments all
    // the time (decision and merge records), which never change the page's text. The write replaces
    // only the body, built from the body read, so nothing a person wrote in a comment is lost; the
    // next pass picks up anything a new comment changes on the page.
    const pageMoved = (number, latest, before) => !latest || latest.body !== before.body;
    const notePageFinding = (number, code, diagnostics) => {
      const finding = { code, issue: number, diagnostics, detail: FINDING_CODES[code].next_action };
      const previous = plan.findings.find(entry => entry.code === code && entry.issue === number);
      if (previous) Object.assign(previous, finding); else plan.findings.push(finding);
      mutateDoc('parent', parentNumber, { change: doc => {
        return this.foldParent(`page:${code}:${number}`, doc, this.folded([{ source: 'reconcile', complete: false, seen: [finding] }], this.now())) ? doc : null;
      } });
    };
    // Draw on write: a page that shows a newer store revision than this pass's snapshot was drawn by
    // a later controller write (programme-row-paint.cjs), so a task page is skipped and the next pass
    // draws it (pageWriteDecision); the programme page is first caught up (catchUp below). Only where
    // the store itself holds nothing as new as the page (a restored store) is the page drawn: the
    // store is the truth. aheadOf returns why a page is skipped, or null.
    const snapshotOf = number => ({ parent: number === parentNumber ? parentDoc.revision : null, children: new Map([...(docs || [])].map(([issue, doc]) => [issue, doc.revision])) });
    // The stored documents behind what a page shows: the parent (for the programme page) and each
    // task the page shows newer than this pass read. Every other row shows no newer revision than the
    // snapshot, so reading it cannot change whether the page is ahead: one read per moved row, not one
    // per task on the board.
    const storedFor = (shown, snapshot) => {
      const parent = snapshot.parent === null ? null : this.store.read('parent', parentNumber).doc;
      const children = new Map();
      const shownAt = new Map(shown.parent?.children || []);
      if (shown.task) shownAt.set(shown.task.issue, Math.max(shown.task.revision, shownAt.get(shown.task.issue) ?? 0));
      for (const issue of [...shownAt].filter(([issue, revision]) => snapshot.children.has(issue) && revision > snapshot.children.get(issue)).map(([issue]) => issue)) {
        const doc = this.store.read('child', issue).doc;
        if (doc) children.set(issue, doc);
      }
      return { parent, children, revisions: { parent: snapshot.parent === null ? null : parent?.revision ?? null, children: new Map([...children].map(([issue, doc]) => [issue, doc.revision])) } };
    };
    const aheadOf = (number, body) => {
      const shown = shownRevisions(body);
      const snapshot = snapshotOf(number);
      const ahead = pageAhead(shown, snapshot);
      if (!ahead) return null;
      const caughtUp = !pageAhead(shown, storedFor(shown, snapshot).revisions);
      if (pageWriteDecision({ writer: this.pageWriter, holder: true, ahead: caughtUp }) !== 'skip') return null;
      return `the page shows ${ahead}, newer than this pass read; the next pass draws it`;
    };
    // The programme page shows every task's row, so any controller write after this pass's snapshot
    // puts it ahead. Rather than skip the whole page (and the facts only a pass reads), the pass takes
    // the newer stored documents into its snapshot and draws the page from them. True when it did;
    // the page then moving again before the write still skips it (aheadOf).
    const catchUp = body => {
      const shown = shownRevisions(body);
      const snapshot = snapshotOf(parentNumber);
      if (!pageAhead(shown, snapshot)) return false;
      const stored = storedFor(shown, snapshot);
      if (pageAhead(shown, stored.revisions)) return false;
      for (const [issue, doc] of stored.children) if (doc.revision > docs.get(issue).revision) docs.set(issue, doc);
      if (stored.parent && stored.parent.revision > parentDoc.revision) guard();
      return true;
    };
    // The programme page's next drawing, set when it moved under the write (parentPage).
    let parentAgain = null;
    const parentPage = (effect, body, version, currentBody, redraw, drawing = 1) => {
      let login = null;
      // Whether this run leaves the archive to the App (archiveTurn), as the plan settled it; a part detached
      // during this pass does not change it. Such a run posts and edits no archive comment and moves no notes;
      // it may still detach a damaged part from the registry.
      const archiveTurn = this.archiveTurn();
      const archiveWrites = () => !plan.issueScoped && !archiveTurn.leaves;
      const trust = entry => {
        if (!entry.comment_id || archiveUntrusted(entry, entry.comment_id)) return null;
        const result = this.archiveTrust(entry);
        return result.reason ? null : result.comment;
      };
      const detach = (entry, reason) => {
        if (reason) notePageFinding(parentNumber, 'ARCHIVE_COMMENT_UNTRUSTED', { reason });
        mutateDoc('parent', parentNumber, { change: doc => {
          const target = doc.page_archive.find(part => part.key === entry.key);
          detachArchive(target);
          return doc;
        } });
      };
      const preview = () => {
        guard();
        const before = this.reader.issue(parentNumber);
        if (!before) throw new ProgrammeError('ISSUE_MISSING', 'The parent issue could not be read.');
        if (catchUp(before.body)) ({ body, currentBody } = redraw());
        const ahead = aheadOf(parentNumber, before.body);
        if (ahead) throw new ProgrammeError('PAGE_AHEAD', ahead);
        const newest = newestBlockVersion(before.body);
        if (newest && versionNewer(newest, version)) throw new ProgrammeError('BLOCK_NEWER_TOOLKIT', 'Update Toolkit before redrawing this newer page.');
        const comments = this.discussion(parentNumber, before, this.readCache);
        const draw = readOnlyArchive => this.projectBody(parentNumber, before.body, body, comments, version, null, currentBody, null, postsLeft(parentNumber), { parent: parentDoc, only: plan.issueScoped, readOnlyArchive, keepNotes: Boolean(this.pass.stopped) });
        const next = plan.issueScoped ? draw(false) : archiveTurn.draw({ parent: parentDoc, comments, draw });
        if (!plan.issueScoped) archiveTurn.tell(parentNumber, holds);
        if (next.archiveWaits) throw new ProgrammeError('ARCHIVE_WAITS', ARCHIVE_WAITS_DETAIL);
        if (next.refused || next.body.length >= this.threshold) {
          const error = new ProgrammeError('BODY_TOO_LARGE', 'The programme page cannot fit below the hard body limit; no archive comments were changed.');
          error.diagnostics = bodySizeDiagnostics(next.body, this.threshold); throw error;
        }
        return { before, comments, next };
      };
      let snapshot = preview();
      // A cut that landed before its bookkeeping: the page already links the note comment in the
      // generated context block and no longer holds that text, so the entry is moved, not set aside.
      const landed = entry => entry.kind === 'note' && entry.state === 'pending' && entry.comment_id && !snapshot.next.noteKeys.includes(entry.key)
        && (findStateBlock(snapshot.before.body, CONTEXT_BLOCK_NAME).block?.body || '').includes(`/issues/${parentNumber}#issuecomment-${entry.comment_id})`);
      if (parentDoc.page_archive?.some(landed)) {
        mutateDoc('parent', parentNumber, { change: doc => { for (const entry of doc.page_archive) if (landed(entry)) entry.state = 'moved'; return doc; } });
        snapshot = preview();
      }
      // Reconcile the registry even on issue-scoped redraws; these writes never edit comments.
      let registryChanged = false;
      // One open finding covers every damaged archive comment on the page. It names a saved page
      // copy only while every damaged note it covers came from that same copy; otherwise it points
      // to the page-copies folder, so no note's copy goes unnamed.
      const reportedCopies = new Set(openFindings(parentDoc.attention).filter(entry => entry.code === 'ARCHIVE_COMMENT_UNTRUSTED' && entry.issue === parentNumber)
        .map(entry => entry.diagnostics?.copy || ''));
      for (const entry of parentDoc.page_archive || []) {
        if (!entry.comment_id || entry.state === 'withdrawn') continue;
        if (entry.kind === 'note' && entry.state === 'moved') {
          // The page no longer holds this text, so its link and id stay. A changed or missing
          // comment is reported; the saved page copy in the private store restores it by hand.
          // It is reported once: the comment id is then pinned as untrusted, so later passes stay
          // quiet and the owner's answer to the finding stands.
          const reported = archiveUntrusted(entry, entry.comment_id);
          const listed = snapshot.comments.find(comment => comment.id === entry.comment_id);
          if (!reported && listed && listed.user?.login === entry.login && archiveTools().digest(listed.body) === entry.digest) continue;
          const reason = reported ? null : this.archiveTrust(entry).reason;
          if (!reported && !reason) continue;
          if (reason) reportedCopies.add(entry.copy);
          // The finding names the copy only while that copy is really in the store.
          const diagnostics = reason ? { reason, ...(reportedCopies.size === 1 && this.copySaved(parentNumber, entry.copy) ? { copy: entry.copy } : {}) } : null;
          if (snapshot.next.noteKeys.includes(entry.key)) {
            // The owner put the same notes back under the marker (as the saved copy holds them):
            // the damaged comment is let go and a fresh one is posted for them on this full pass.
            if (diagnostics) notePageFinding(parentNumber, 'ARCHIVE_COMMENT_UNTRUSTED', diagnostics);
            detach(entry); registryChanged = true;
          } else if (diagnostics) {
            notePageFinding(parentNumber, 'ARCHIVE_COMMENT_UNTRUSTED', diagnostics);
            mutateDoc('parent', parentNumber, { change: doc => { rejectArchiveIds(doc.page_archive.find(part => part.key === entry.key), [entry.comment_id]); return doc; } });
          }
          continue;
        }
        if (archiveUntrusted(entry, entry.comment_id)) { detach(entry); registryChanged = true; continue; }
        const result = this.archiveTrust(entry);
        if (result.reason) { detach(entry, result.reason); registryChanged = true; }
      }
      if (registryChanged) snapshot = preview();
      // A posted part whose marked text changed before the cut is set aside: never linked, never
      // edited, never reused for other text. The same text coming back finds it again by key.
      if (archiveWrites() && parentDoc.page_archive?.some(entry => entry.kind === 'note' && entry.state === 'pending' && entry.comment_id && !snapshot.next.noteKeys.includes(entry.key))) {
        const current = snapshot.next.noteKeys;
        mutateDoc('parent', parentNumber, { change: doc => {
          for (const entry of doc.page_archive) if (entry.kind === 'note' && entry.state === 'pending' && entry.comment_id && !current.includes(entry.key)) entry.state = 'withdrawn';
          return doc;
        } });
      }
      if (archiveWrites()) {
        // Comment links can alter the shortest prefix. Re-plan after verified publication, bounded
        // by the shared notification budget; never hide an unverified row.
        for (let round = 0; round < 8; round++) {
          const { next, comments } = snapshot;
          const changes = archiveTools().partsDue(parentDoc, next);
          if (!changes.length) break;
          login ||= this.reader.viewer();
          for (const part of changes) {
            if (redrawing ? this.pass.left() < END_RESERVE_MS : this.pass.stop()) return;
            const digest = archiveTools().digest(part.body);
            let entry = parentDoc.page_archive?.find(entry => entry.key === part.key);
            // Other recorded authors remain verified read-only; changed content gets a new post.
            // A note comment is never edited: its key is bound to its exact text.
            const prior = part.kind !== 'note' && entry?.comment_id && entry.login === login ? trust(entry) : null;
            // Saved copy first: the whole page as it stands, before any marked text is posted.
            const copy = part.kind === 'note' ? this.store.savePageCopy(parentNumber, snapshot.before.body).digest : null;
            if (!entry) {
              entry = { key: part.key, kind: part.kind, group: part.group, title: part.title.slice(0, 200), comment_id: null, login: null,
                digest, state: 'pending', ...(copy ? { copy } : {}) };
              mutateDoc('parent', parentNumber, { change: doc => { (doc.page_archive ||= []).push(entry); return doc; } });
            }
            const kind = prior ? 'edit_archive_comment' : 'post_archive_comment';
            const target = { issue: parentNumber, key: part.key, comment_id: prior?.id || null, login, before: prior ? archiveTools().digest(prior.body) : null, digest };
            const archiveEffect = { kind, target }; archiveEffect.text = describeEffect(archiveEffect);
            withIntent(archiveEffect, () => {
              const registered = parentDoc.page_archive?.find(entry => entry.key === part.key);
              if (!registered) return { outcome: 'UNKNOWN', detail: 'The archive registry entry disappeared.' };
              const page = this.reader.issue(parentNumber);
              if (pageMoved(parentNumber, page, snapshot.before)) return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: 'The owner changed the page; the next pass updates the pending archive comment.' };
              let id = prior?.id;
              if (prior) {
                const fresh = trust(registered);
                if (!fresh || archiveTools().digest(fresh.body) !== target.before) return { outcome: 'UNKNOWN' };
                guard(); this.mutator.editComment(id, part.body);
              } else {
                // A lost successful response is found under the pending key, never posted twice.
                const candidates = this.reader.comments(parentNumber).filter(comment => comment.body.startsWith(`${archiveTools().marker(part.key)}\n`)
                  && (comment.id !== registered.comment_id || registered.login === login) && !archiveUntrusted(registered, comment.id));
                const existing = candidates.filter(comment => comment.user?.login === login && archiveTools().digest(comment.body) === digest).sort((a, b) => a.id - b.id);
                const rejected = candidates.filter(comment => comment.id !== existing[0]?.id).map(comment => comment.id);
                if (rejected.length) {
                  notePageFinding(parentNumber, 'ARCHIVE_COMMENT_UNTRUSTED', { reason: candidates.length > 1 ? 'duplicate' : candidates[0].user?.login === login ? 'changed' : 'foreign' });
                  mutateDoc('parent', parentNumber, { change: doc => {
                    const target = doc.page_archive.find(entry => entry.key === part.key);
                    rejectArchiveIds(target, rejected); return doc;
                  } });
                }
                if (existing.length) id = existing[0].id;
                else {
                  if (postsLeft(parentNumber) <= 0) return { outcome: 'NOT_DONE', detail: 'The five-comment budget is spent.' };
                  guard(); posted(parentNumber);
                  const response = this.mutator.postComment(parentNumber, part.body); id = response.json?.id;
                  if (!id) return { outcome: 'UNKNOWN' };
                }
              }
              const readback = this.reader.archiveComment(id);
              // A fresh note comment that the host did not keep byte for byte is set aside at once,
              // so the same text is never posted again pass after pass.
              if (part.kind === 'note' && readback?.id === id && readback.user?.login === login && readback.body !== part.body) {
                mutateDoc('parent', parentNumber, { change: doc => {
                  Object.assign(doc.page_archive.find(entry => entry.key === part.key), { comment_id: id, login, digest, state: 'withdrawn' }); return doc;
                } });
                return { outcome: 'NOT_DONE', detail: 'The note comment did not read back as written; it was set aside and the notes stay on the page.' };
              }
              if (!readback || readback.id !== id || readback.user?.login !== login || readback.body !== part.body
                || String(readback.issue_url).toLowerCase() !== `https://api.github.com/repos/${this.binding.repository}/issues/${parentNumber}`.toLowerCase()) return { outcome: 'UNKNOWN', detail: 'The archive did not read back exactly under the authenticated login.' };
              mutateDoc('parent', parentNumber, { change: doc => {
                const registered = doc.page_archive.find(entry => entry.key === part.key);
                // Superseded parts from another login are expected history, not trust failures.
                if (registered.comment_id && registered.comment_id !== id && registered.login !== login) rejectArchiveIds(registered, [registered.comment_id]);
                Object.assign(registered, { comment_id: id, login, digest, title: part.title.slice(0, 200), state: 'pending', ...(copy ? { copy } : {}) }); return doc;
              } });
              return { outcome: 'DONE' };
            });
            flush();
            if (isHeld(`#${parentNumber}`, 'body')) return;
          }
          snapshot = preview();
          if (round === 7 && snapshot.next.archive.some(part => !parentDoc.page_archive?.some(entry => entry.key === part.key && entry.digest === archiveTools().digest(part.body)))) throw new ProgrammeError('EFFECT_UNKNOWN', 'Archive layout did not settle; retry the refresh.');
        }
      }
      // Trace publication uses the same budget, after graph archives.
      const traceOverflow = snapshot.next.overflow;
      for (const part of traceOverflow) {
        const post = indexEffect(parentNumber, part, String(snapshot.comments.at(-1)?.id || ''));
        post.text = describeEffect(post);
        withIntent(post, () => {
          const intent = intentId(post.kind, post.target);
          for (const text of indexCommentBodies(parentNumber, post.lines, intent, post.target.tag, post.label, post.target.directory)) {
            if (this.reader.comments(parentNumber).some(comment => comment.body === text)) continue;
            if (postsLeft(parentNumber) <= 0) return { outcome: 'NOT_DONE' };
            const latest = this.reader.issue(parentNumber);
            if (pageMoved(parentNumber, latest, snapshot.before)) return { outcome: 'NOT_DONE', code: 'BODY_MOVED' };
            guard(); posted(parentNumber); this.mutator.postComment(parentNumber, text);
            if (!this.reader.comments(parentNumber).some(comment => comment.body === text)) return { outcome: 'UNKNOWN' };
          }
          return { outcome: indexReadback(this.reader.comments(parentNumber), intent, post.target.parts) === true ? 'DONE' : 'UNKNOWN' };
        });
        flush();
        if (isHeld(`#${parentNumber}`, 'body')) return;
      }
      if (traceOverflow.length) snapshot = preview();
      const { before, next } = snapshot;
      if (next.overflow.length) throw new ProgrammeError('EFFECT_UNKNOWN', 'The comment trace changed while archiving; retry the refresh.');
      if (archiveWrites()) for (const part of next.archive) {
        const entry = parentDoc.page_archive?.find(entry => entry.key === part.key);
        if (!entry || !trust(entry) || entry.digest !== archiveTools().digest(part.body)) throw new ProgrammeError('EFFECT_UNKNOWN', 'An archive is not verified; the body was kept.');
      }
      if (next.nearLimit) notePageFinding(parentNumber, 'BODY_NEAR_LIMIT', bodySizeDiagnostics(next.body, Math.min(SAFE_LIMIT, this.threshold)));
      const overBudget = pageBudgetFinding(parentNumber, next.body, PAGE_BUDGETS.parent);
      if (overBudget) notePageFinding(parentNumber, overBudget.code, overBudget.diagnostics);
      let cutCopy = null;
      const finish = () => {
        verifiedBodies.add(parentNumber);
        // A note comment posted earlier in this pass for text the owner then changed is set aside here.
        const stale = entry => entry.kind === 'note' && entry.state === 'pending' && entry.comment_id && !next.noteKeys.includes(entry.key);
        if (archiveWrites() && parentDoc.page_archive?.some(entry => stale(entry) || entry.state !== 'moved' && next.archive.some(part => part.key === entry.key))) {
          mutateDoc('parent', parentNumber, { change: doc => {
            for (const entry of doc.page_archive) {
              if (stale(entry)) entry.state = 'withdrawn';
              else if (entry.comment_id && next.archive.some(part => part.key === entry.key)) {
                entry.state = 'moved';
                if (entry.kind === 'note' && cutCopy) entry.copy = cutCopy;
              }
            }
            return doc;
          } });
        }
      };
      if (next.body === before.body) { finish(); record(effect, 'NOOP'); return; }
      // Every block was read back when the body was projected; a missing one holds the page here
      // instead of failing on a digest that is not there.
      const state = findStateBlock(next.body).block, context = findStateBlock(next.body, CONTEXT_BLOCK_NAME).block;
      if (!state || !context) throw new ProgrammeError('MANAGED_BLOCK_BROKEN', `#${parentNumber}: a block of the programme page cannot be read back, so nothing was written to this page`);
      // Saved copy first (again): the exact page this write replaces, before marked text leaves it.
      if (next.noteCut) cutCopy = this.store.savePageCopy(parentNumber, before.body).digest;
      effect.target = { issue: parentNumber, digest: state.digest, current: blockDigest(currentBody), context: context.digest, body_digest: sha256(next.body) };
      withIntent(effect, () => {
        // Recording the body intent can take time. Recheck custody after that write as well, so a
        // comment edited during bookkeeping cannot authorise hiding its graph rows.
        for (const entry of parentDoc.page_archive || []) {
          // Notes already moved or set aside play no part in this write; the current area's do.
          if (entry.kind === 'note' && !next.archive.some(part => part.key === entry.key)) continue;
          if (entry.comment_id && !archiveUntrusted(entry, entry.comment_id) && !trust(entry)) return { outcome: 'UNKNOWN', detail: 'An archive disappeared before the body write.' };
        }
        const latest = this.reader.issue(parentNumber);
        const ahead = latest && aheadOf(parentNumber, latest.body);
        // A controller write that landed while the intent was recorded: drawn once more from it, up to
        // PAGE_DRAWINGS drawings in all, so writes in more than one drawing's window still reach the page.
        if (ahead && drawing < PAGE_DRAWINGS && catchUp(latest.body)) { parentAgain = () => drawParent(effect, redraw(), version, redraw, drawing + 1); return { outcome: 'AGAIN' }; }
        if (ahead) return { outcome: 'SKIPPED', detail: ahead };
        if (pageMoved(parentNumber, latest, before)) return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: 'The issue changed immediately before the write.' };
        guard();
        const drawn = this.mutator.replaceBody(parentNumber, before.body, next.body);
        if (drawn.outcome === 'DONE') finish();
        return drawn;
      });
    };
    const drawParent = (effect, { body, currentBody }, version, redraw, drawing = 1) => {
      try { parentPage(effect, body, version, currentBody, redraw, drawing); }
      catch (error) {
        if (!error.code || STOPS_PASS.has(error.code)) throw error;
        if (error.code === 'PAGE_AHEAD') { record(effect, 'SKIPPED', error.message); return; }
        record(effect, 'HELD', error.message); hold(effect, error.code, error.message, error.diagnostics);
      }
    };
    // Render only saved documents, never projected child revisions from an unfinished state loop.
    const renderPages = parentOnly => {
      const blockEffects = plan.effects.filter(entry => entry.kind === 'replace_block');
      // A previously refused page may already match after a partial pass. Recheck it on the complete
      // pass too, so lack of another planned write never counts as proof of a successful redraw. A page
      // this pass found broken is never drawn, so it is not rechecked either: the held write would keep a
      // pass that a closed task page's broken block lets complete from completing.
      if (plan.complete) for (const entry of openFindings(parentDoc.attention).filter(entry => PAGE_CODES.includes(entry.code))) {
        if (!blockEffects.some(effect => effect.target.issue === entry.issue) && plan.observed.issues.has(entry.issue)
          && !plan.findings.some(found => found.code === 'MANAGED_BLOCK_BROKEN' && found.issue === entry.issue)) {
          blockEffects.push({ kind: 'replace_block', target: { issue: entry.issue }, state: true });
        }
      }
      if (blockEffects.length || writtenChildren.size || this.pass.stopped || finalRedraw) {
        guard();
        // Queue bookkeeping now touches only the parent. Reuse this saved child snapshot for task
        // pages and any final redraw; reading every child again adds no state written by this pass.
        if (!docs) docs = new Map(plan.parent.outcomes.map(outcome => [outcome.issue, this.store.read('child', outcome.issue).doc]).filter(([, doc]) => doc));
        const comments = new Map(plan.observed.comments);
        const board = this.boardFactsFor(parentDoc, docs, plan.observed);
        const blocks = this.renderAll(parentDoc, docs, plan.observed.issues, this.passTitles(plan.observed), board);
        const version = this.toolkitVersion;
        // The final parent check follows actual child writes, even when planning found no body change.
        const ordered = parentOnly ? [blockEffects.find(effect => effect.target.issue === parentNumber) || null] : blockEffects.filter(effect => effect.target.issue !== parentNumber);
        for (const planned of ordered) {
          if (!planned && !writtenChildren.size && !this.pass.stopped && !finalRedraw) continue;
          if (parentOnly ? this.pass.left() < END_RESERVE_MS : this.pass.stop()) break;
          const number = planned?.target.issue ?? parentNumber;
          const body = number === parentNumber ? renderParentBlockBody(parentDoc, docs, plan.observed.issues, board) : blocks.get(number);
          const candidate = planned || { kind: 'replace_block', target: { issue: number }, state: true };
          let effect = { ...candidate, target: { ...candidate.target, digest: blockDigest(body) } };
          if (!effect.text) effect.text = describeEffect(effect);
          if (isHeld(`#${number}`, 'body')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
          if (!version) { record(effect, 'HELD', 'the Toolkit version could not be read'); hold(effect, 'TOOLKIT_VERSION_UNKNOWN', 'the Toolkit version could not be read, so no block was written'); continue; }
          if (number !== parentNumber && !docs.has(number)) { record(effect, 'SKIPPED', 'no state document yet'); continue; }
          const navBody = this.navFor(parentDoc, number, docs);
          // A final redraw can display settled size findings only after the queue completed.
          // Persist those resolutions only after this exact body also reads back.
          const displayParent = () => finalAttention ? { ...parentDoc, attention: finalAttention } : number === parentNumber && finalRedraw && plan.complete && !holds.length && !this.pass.stopped
            ? { ...parentDoc, attention: (parentDoc.attention || []).map(entry => canResolveSize(entry, true) ? { ...entry, state: 'resolved' } : entry) } : parentDoc;
          const drawCurrent = facts => renderCurrentBlockBody(displayParent(), docs, plan.observed.issues, this.now(), this.boardLine(displayParent()), facts);
          const currentBody = number === parentNumber ? drawCurrent(board) : null;
          const topic = this.topicFor(parentDoc, number, plan.observed.issues);
          if (number === parentNumber) {
            // The page drawn again from newer stored documents (catchUp), with their board facts.
            const redraw = () => {
              const facts = this.boardFactsFor(parentDoc, docs, plan.observed);
              const next = renderParentBlockBody(parentDoc, docs, plan.observed.issues, facts);
              effect.target = { ...effect.target, digest: blockDigest(next) };
              return { body: next, currentBody: drawCurrent(facts) };
            };
            drawParent(effect, { body, currentBody }, version, redraw);
            continue;
          }
          // Recheck minimum size and version before posting any pages as well as before the body
          // write. A newly oversized hand-written section must not produce orphan index comments.
          const plannedPosts = plan.effects.filter(entry => entry.kind === 'post_index_comment' && !entry.target.directory && entry.target.issue === number);
          const topicBudget = plannedPosts.reduce((count, entry) => count + entry.target.parts.length, 0);
          // The latest unchanged read, reused by the body write when nothing was posted after it.
          let fresh = null;
          const preview = (budget = topicBudget) => {
            const page = this.reader.issue(number);
            if (!page) throw new ProgrammeError('ISSUE_MISSING', 'The issue could not be read.');
            const ahead = aheadOf(number, page.body);
            if (ahead) throw new ProgrammeError('PAGE_AHEAD', ahead);
            const newest = newestBlockVersion(page.body);
            if (newest && versionNewer(newest, version)) throw new ProgrammeError('BLOCK_NEWER_TOOLKIT', `#${number} was written by Toolkit ${newest}, newer than this copy (${version}); update Toolkit on this computer, then run again`);
            comments.set(number, this.reader.comments(number));
            const next = this.projectBody(number, page.body, body, comments.get(number), version, navBody, currentBody, topic, budget, { relay: this.taskRelay(number, page).relay });
            if (next.refused || next.body.length >= this.threshold) {
              const error = new ProgrammeError('BODY_TOO_LARGE', `Controller: the body would reach ${next.body.length} characters (threshold ${this.threshold}); shorten it first`);
              error.diagnostics = bodySizeDiagnostics(next.body, this.threshold);
              throw error;
            }
            fresh = { page, comments: comments.get(number) };
            return next;
          };
          // Planned topic pages are checked against a fresh read before any is posted.
          if (plannedPosts.length) {
            try { preview(); }
            catch (error) { if (!error.code || STOPS_PASS.has(error.code)) throw error; if (error.code === 'PAGE_AHEAD') { record(effect, 'SKIPPED', error.message); continue; } record(effect, 'HELD', error.message); hold(effect, error.code, error.message, error.diagnostics); continue; }
          }
          // An overflowing tag's list first moves into its own new index comment, checked by reading it back.
          const publishIndexes = posts => {
            flush();
            for (const post of posts) withIntent(post, () => {
              const intent = intentId(post.kind, post.target);
              const bodies = indexCommentBodies(number, post.lines, intent, post.target.tag, post.label, post.target.directory);
              const existing = this.reader.comments(number);
              if (indexReadback(existing, intent, post.target.parts) === null) return { outcome: 'UNKNOWN', detail: 'the index pages differ from their intent' };
              for (const text of bodies) {
                if (existing.some(comment => comment.body === text)) continue;
                if (redrawing ? this.pass.left() < END_RESERVE_MS : this.pass.stop()) { this.pass.stop(); return { outcome: 'UNKNOWN', detail: 'The time budget stopped index paging.' }; }
                if (postsLeft(number) <= 0) return { outcome: 'NOT_DONE', detail: 'The five-comment budget is spent.' };
                guard();
                posted(number);
                this.mutator.postComment(number, text);
                // Stop on the first uncertain response, including a lost successful response.
                // The next pass reads it back before choosing the remaining pages.
                if (!this.reader.comments(number).some(comment => comment.body === text)) return { outcome: 'UNKNOWN', detail: 'an index page did not read back exactly as written' };
              }
              return indexReadback(this.reader.comments(number), intent, post.target.parts) === true ? { outcome: 'DONE' } : { outcome: 'UNKNOWN', detail: 'the index pages did not read back exactly as written' };
            });
            flush();
          };
          if (plannedPosts.length) { fresh = null; publishIndexes(plannedPosts); }
          // Page remaining full topic lines directly, reusing any older verified topic indexes.
          let skipped = null;
          if (!isHeld(`#${number}`, 'body')) {
            try {
              const next = preview(0);
              if (next.overflow.some(part => !part.directory)) {
                const error = new ProgrammeError('BODY_TOO_LARGE', 'The comment trace changed while paging; the next pass re-plans it.');
                error.diagnostics = bodySizeDiagnostics(next.body, this.threshold);
                throw error;
              }
              const posts = next.overflow.map(part => {
                const post = indexEffect(number, part, String(comments.get(number).at(-1)?.id || ''));
                post.text = describeEffect(post);
                return post;
              });
              if (posts.length) { fresh = null; publishIndexes(posts); }
            } catch (error) {
              if (!error.code || STOPS_PASS.has(error.code)) throw error;
              if (error.code === 'PAGE_AHEAD') skipped = error.message;
              else { record(effect, 'HELD', error.message); hold(effect, error.code, error.message, error.diagnostics); }
            }
          }
          if (skipped) { record(effect, 'SKIPPED', skipped); continue; }
          if (isHeld(`#${number}`, 'body')) { record(effect, 'SKIPPED', 'the comment trace could not move to an index comment'); continue; }
          // The new body is built from a fresh read, so earlier edits by people are kept. Refuse before
          // writing an intent when the block is broken or the body would grow past the threshold.
          // Nothing was posted since the last preview, so its read is still the one to build on; the
          // write itself re-reads and refuses on any change.
          const before = fresh ? fresh.page : this.reader.issue(number);
          if (!before) { record(effect, 'HELD', 'the issue could not be read'); hold(effect, 'ISSUE_MISSING', 'the issue could not be read'); continue; }
          const aheadBefore = fresh ? null : aheadOf(number, before.body);
          if (aheadBefore) { record(effect, 'SKIPPED', aheadBefore); continue; }
          const newest = newestBlockVersion(before.body);
          if (newest && versionNewer(newest, version)) { record(effect, 'HELD', `written by Toolkit ${newest}`); hold(effect, 'BLOCK_NEWER_TOOLKIT', `#${number} was written by Toolkit ${newest}, newer than this copy (${version}); update Toolkit on this computer, then run again`); continue; }
          let next;
          let waits = false;
          comments.set(number, fresh ? fresh.comments : this.reader.comments(number));
          try {
            next = this.projectBody(number, before.body, body, comments.get(number), version, navBody, currentBody, topic, 0, { relay: this.taskRelay(number, before).relay });
            // Past the per-pass limit a page that would have its text moved keeps its old layout
            // for now; its blocks are still updated where they are.
            if (next.relaid && next.moves && relays >= MAX_RELAYS_PER_PASS) { next = this.projectBody(number, before.body, body, comments.get(number), version, navBody, currentBody, topic, 0, { relay: false }); waits = true; }
          } catch (error) { if (!error.code) throw error; record(effect, 'HELD', error.message); hold(effect, error.code, error.message); continue; }
          effect = { ...effect, target: { ...effect.target, ...(next.traceBody ? { trace: blockDigest(next.traceBody) } : {}), ...(navBody ? { nav: blockDigest(navBody) } : {}), ...(currentBody ? { current: blockDigest(currentBody) } : {}) } };
          // The result says what was done to this page: a re-lay names its saved copy, and a page
          // that keeps its old order for now says so.
          const laidOut = Boolean(next.relaid && next.moves);
          if (Boolean(effect.relay) !== laidOut) { effect = { ...effect, relay: laidOut }; effect.text = describeEffect(effect); }
          let done = waits ? `the blocks were updated where they are; the page is laid out in a later pass (at most ${MAX_RELAYS_PER_PASS} pages are laid out per pass)` : null;
          if (next.overflow.length || next.body.length >= this.threshold) {
            record(effect, 'HELD', `the body would be ${next.body.length} characters`);
            hold(effect, 'BODY_TOO_LARGE', `Controller: the body would reach ${next.body.length} characters (threshold ${this.threshold}); shorten it first`, bodySizeDiagnostics(next.body, this.threshold));
            continue;
          }
          if (next.body === before.body) { verifiedBodies.add(number); record(effect, 'NOOP'); continue; }
          if (next.relaid && next.moves) {
            // Hand-written text is about to move: the page as it is now is saved and read back
            // first. Without that copy nothing is written.
            try { guard(); const copy = this.store.savePageCopy(number, before.body); relays += 1; done = `the page was laid out in the fixed order; the page as it was is saved at ${copy.path} in the private store`; }
            catch (error) {
              if (!error.code || STOPS_PASS.has(error.code)) throw error;
              record(effect, 'HELD', 'the copy of the page could not be saved');
              hold(effect, 'PAGE_COPY_FAILED', `#${number} was not re-laid because the copy of its present page could not be saved (${error.code}); the next pass tries again`);
              continue;
            }
          }
          withIntent(effect, () => {
            // Issue PATCH has no compare-and-swap: re-read immediately before writing and refuse on change.
            const latest = this.reader.issue(number);
            const ahead = latest && aheadOf(number, latest.body);
            if (ahead) return { outcome: 'SKIPPED', detail: ahead };
            if (pageMoved(number, latest, before)) {
              return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: 'the issue changed between the read and the write; the next pass re-plans it' };
            }
            guard();
            const drawn = this.mutator.replaceBody(number, before.body, next.body);
            if (drawn.outcome !== 'DONE') return drawn;
            verifiedBodies.add(number);
            return { ...drawn, detail: [done, drawn.detail].filter(Boolean).join('; ') || null };
          });
        }
      }

      flush();
      while (parentAgain) { const again = parentAgain; parentAgain = null; again(); flush(); }
    };
    recordStopped();
    if (!this.pass.stopped) this.pass.phaseAt('page', 1);
    redrawing = true;
    renderPages(true);
    redrawing = false;

    // Frozen pages: each written whole once nothing can still need it open, its present page saved and
    // read back first; a page changed since planning waits for the next pass.
    for (const effect of plan.effects.filter(entry => entry.kind === 'freeze_page')) {
      if (this.pass.stop()) break;
      const number = effect.target.issue;
      if (isHeld(`#${number}`, 'body')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
      withIntent(effect, () => {
        const latest = this.reader.issue(number);
        if (!latest || latest.state !== 'closed' || sha256(latest.body) !== effect.target.digest) return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: 'the page changed since planning; the next pass plans it again' };
        try { guard(); this.store.savePageCopy(number, latest.body); }
        catch (error) {
          if (!error.code || STOPS_PASS.has(error.code)) throw error;
          return { outcome: 'NOT_DONE', code: 'PAGE_COPY_FAILED', detail: `the copy of the page could not be saved (${error.code}); nothing was written` };
        }
        guard();
        return this.mutator.replaceBody(number, latest.body, effect.body);
      });
    }
    flush();

    phase('links', plan.effects.filter(entry => ['attach', 'reparent'].includes(entry.kind)).length + Math.min(DETACH_PER_PASS, plan.effects.filter(entry => entry.kind === 'detach').length));
    // 2. Native parent links, read back on both sides.
    for (const effect of plan.effects.filter(entry => entry.kind === 'attach' || entry.kind === 'reparent')) {
      if (this.pass.stop()) break;
      if (isHeld(`#${effect.target.issue}`, 'links')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
      withIntent(effect, () => {
        guard();
        const response = this.mutator.attach(effect.target.parent, effect.childId, effect.kind === 'reparent');
        const issue = this.reader.issue(effect.target.issue);
        const listed = this.reader.subIssues(effect.target.parent).some(sub => sub.number === effect.target.issue);
        if (issue?.parent === effect.target.parent && listed) return { outcome: 'DONE' };
        if (issue && issue.parent !== effect.target.parent && !listed) return { outcome: 'NOT_DONE', detail: `GitHub answered ${response.status}: ${response.json?.message || ''}`.trim() };
        return { outcome: 'UNKNOWN', detail: 'the child and parent disagree after the change' };
      });
    }
    // Finished tasks leave their native parent, a few per pass. Each is read again just before the
    // write: a reopened task, a moved link, open sub-issues or an open PR that now tracks or names it
    // cancel it. The open PR list is read once, just before the first detach write.
    let openNow = null;
    const openPrsNow = () => {
      if (!openNow) {
        const list = this.reader.openPullRequests();
        // With the login unread, any person's open pull request that names the task holds its detach.
        openNow = { references: referencedIssues(list, { repository: this.binding.repository, account: this.reader.ownAccount(), recorded: () => true }), numbers: new Set(list.map(pr => pr.number)) };
      }
      return openNow;
    };
    for (const effect of plan.effects.filter(entry => entry.kind === 'detach').slice(0, DETACH_PER_PASS)) {
      if (this.pass.stop()) break;
      if (isHeld(`#${effect.target.issue}`, 'links')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
      withIntent(effect, () => {
        const latest = this.reader.issue(effect.target.issue);
        if (!latest || latest.state !== 'closed' || latest.parent !== effect.target.parent || latest.open_sub_issues > 0) {
          return { outcome: 'NOT_DONE', code: 'DETACH_MOVED', detail: 'the task changed since planning; the next pass re-plans it' };
        }
        let open;
        try { open = openPrsNow(); }
        catch (error) {
          if (STOPS_PASS.has(error.code)) throw error;
          return { outcome: 'NOT_DONE', code: 'DETACH_PRS_UNREAD', detail: `the open PR list could not be read again before the write: ${error.message}` };
        }
        const tracked = plan.observed.prs.get(effect.target.issue);
        if ((open.references.get(effect.target.issue) || []).length || (tracked && open.numbers.has(tracked.number))) {
          return { outcome: 'NOT_DONE', code: 'DETACH_MOVED', detail: 'an open PR now tracks or names the task; the next pass re-plans it' };
        }
        guard();
        const response = this.mutator.detach(effect.target.parent, effect.childId, { binding: this.binding });
        const issue = this.reader.issue(effect.target.issue);
        const listed = this.reader.subIssues(effect.target.parent).some(sub => sub.number === effect.target.issue);
        if (issue && issue.parent !== effect.target.parent && !listed) return { outcome: 'DONE' };
        if (issue?.parent === effect.target.parent && listed) return { outcome: 'NOT_DONE', detail: `GitHub answered ${response.status}: ${response.json?.message || ''}`.trim() };
        return { outcome: 'UNKNOWN', detail: 'the child and parent disagree after the change' };
      });
    }

    phase('order', plan.effects.filter(entry => entry.kind === 'reorder').length);
    // 3. Order, recomputed from a fresh list for each parent just before moving.
    const reorderParents = [...new Set(plan.effects.filter(entry => entry.kind === 'reorder').map(entry => entry.target.parent))];
    const graph = graphOrder(parentDoc, settledChildren, plan.observed.issues);
    for (const parentIssue of reorderParents) {
      if (this.pass.stop()) break;
      const desired = graph.filter(outcome => outcome.parent === parentIssue).map(outcome => outcome.issue);
      const fresh = this.reader.subIssues(parentIssue);
      const ids = new Map(fresh.map(sub => [sub.number, sub.id]));
      for (const move of orderMoves(fresh.map(sub => sub.number), desired)) {
        if (this.pass.stop()) break;
        const effect = { kind: 'reorder', target: { parent: parentIssue, ...move } };
        effect.text = describeEffect(effect);
        withIntent(effect, () => {
          const anchor = move.before !== undefined ? { before_id: ids.get(move.before) } : { after_id: ids.get(move.after) };
          guard();
          const response = this.mutator.reorder(parentIssue, ids.get(move.issue), anchor);
          if (moveDone(this.reader.subIssues(parentIssue), move)) return { outcome: 'DONE' };
          return { outcome: okStatus(response.status) ? 'UNKNOWN' : 'NOT_DONE', detail: `GitHub answered ${response.status}` };
        });
      }
    }

    flush();
    phase('pr_links', plan.effects.filter(entry => entry.kind === 'replace_pr_nav').length);
    // 4. The parent and task links at the top of each open or draft PR, built from a fresh read.
    for (const effect of plan.effects.filter(entry => entry.kind === 'replace_pr_nav')) {
      if (this.pass.stop()) break;
      const number = effect.target.issue;
      const pr = effect.target.pr;
      if (isHeld(`#${number}`, 'pr')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
      if (!this.toolkitVersion) { record(effect, 'HELD', 'the Toolkit version could not be read'); hold(effect, 'TOOLKIT_VERSION_UNKNOWN', 'the Toolkit version could not be read, so no links were written'); continue; }
      const before = this.reader.issue(pr);
      if (!before) { record(effect, 'HELD', 'the PR could not be read'); hold(effect, 'ISSUE_MISSING', `PR #${pr} could not be read`); continue; }
      // A PR merged or closed since planning is never edited.
      if (!before.is_pull_request || before.state !== 'open') { record(effect, 'SKIPPED', 'the PR is no longer open'); continue; }
      const newest = newestBlockVersion(before.body);
      if (newest && versionNewer(newest, this.toolkitVersion)) { record(effect, 'HELD', `written by Toolkit ${newest}`); hold(effect, 'BLOCK_NEWER_TOOLKIT', `PR #${pr} was written by Toolkit ${newest}, newer than this copy (${this.toolkitVersion}); update Toolkit on this computer, then run again`); continue; }
      let next;
      try {
        next = upsertPrLinks(before.body, renderBlock(effect.body, this.toolkitVersion, NAV_BLOCK_NAME));
        assertBlocksReadBack(next, [[NAV_BLOCK_NAME, effect.body]], `PR #${pr}`);
      } catch (error) { record(effect, 'HELD', error.message); hold(effect, error.code, error.message); continue; }
      if (next === before.body) { record(effect, 'NOOP'); continue; }
      withIntent(effect, () => {
        const latest = this.reader.issue(pr);
        if (!latest || latest.body !== before.body || latest.updated_at !== before.updated_at) {
          return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: 'the PR changed between the read and the write; the next pass re-plans it' };
        }
        guard();
        return this.mutator.replaceBody(pr, before.body, next);
      });
    }

    flush();
    phase('task_pages', plan.effects.filter(entry => entry.kind === 'replace_block' && entry.target.issue !== parentNumber).length);
    // Finished rows leave a full page before it is drawn, so the drawing has its room.
    this.rowMoves?.run(plan.effects, { guard, record, stopped: () => this.pass.stop(), stops: STOPS_PASS, wrote: () => { this.mutator.mutations += 1; } });
    renderPages(false);

    phase('lifecycle', plan.effects.filter(entry => ['set_parent_state', 'post_parent_repair'].includes(entry.kind)).length);
    // Lifecycle changes run after native links and page writes, using the same fence and intents.
    for (const effect of plan.effects.filter(entry => ['set_parent_state', 'post_parent_repair'].includes(entry.kind))) {
      if (!plan.complete || holds.length || this.pass.stop()) break;
      if (isHeld(`#${parentNumber}`, 'lifecycle')) { record(effect, 'SKIPPED', 'parent lifecycle held earlier'); continue; }
      if (effect.kind === 'post_parent_repair' && !tidyUpPermitted(this.binding)) { record(effect, 'SKIPPED', 'repair permission is absent'); continue; }
      if (effect.kind === 'set_parent_state' && effect.target.state === 'closed' && (!plan.complete || holds.length)) { record(effect, 'SKIPPED', 'the pass is incomplete'); continue; }
      withIntent(effect, () => {
        guard();
        if (effect.kind === 'set_parent_state') {
          const response = this.mutator.setIssueState(parentNumber, effect.target.state, { binding: this.binding, expected: effect.target.expected, fence: guard });
          const after = this.reader.issue(parentNumber);
          if (after?.state === effect.target.state && (effect.target.state !== 'closed' || after.state_reason === 'completed')) return { outcome: 'DONE' };
          return { outcome: okStatus(response.status) ? 'UNKNOWN' : 'NOT_DONE', detail: 'Parent lifecycle did not read back as requested.' };
        }
        const before = this.reader.issue(parentNumber);
        if (before?.state !== 'open') return { outcome: 'NOT_DONE', detail: 'The repaired parent is not open.' };
        if (!this.reader.comments(parentNumber).some(comment => comment.body.includes(effect.target.marker))) {
          if (postsLeft(parentNumber) <= 0) return { outcome: 'NOT_DONE', detail: 'The five-comment budget is spent; the repair notice remains owed.' };
          guard();
          posted(parentNumber);
          this.mutator.postComment(parentNumber, effect.target.body);
        }
        return { outcome: this.reader.comments(parentNumber).some(comment => comment.body.includes(effect.target.marker)) ? 'DONE' : 'UNKNOWN' };
      });
    }

    flush();
    // A task closed as completed with rows left reopens (INT-TK421-1673): its notice first, once per close
    // (the marker names the close), then the reopen, each read back. A task that changed since planning
    // is left to the next pass.
    for (const effect of plan.effects.filter(entry => entry.kind === 'reopen_child')) {
      if (this.pass.stop()) break;
      requireRefresh();
      const number = effect.target.issue;
      if (isHeld(`#${number}`, 'lifecycle')) { record(effect, 'SKIPPED', 'held earlier in this pass'); continue; }
      withIntent(effect, () => {
        const before = this.reader.issue(number);
        if (!before) return { outcome: 'NOT_DONE', detail: `#${number} could not be read` };
        if (before.state !== 'closed' || before.closed_at !== effect.target.closed_at || String(before.state_reason || '').toLowerCase() !== 'completed') return { outcome: 'SKIPPED', detail: 'the task changed since planning; the next pass reads it again' };
        if (!this.reader.comments(number).some(comment => comment.body.includes(effect.target.marker))) {
          if (postsLeft(number) <= 0) return { outcome: 'NOT_DONE', detail: 'the comment budget for this task is spent; the reopen waits for the next pass' };
          guard();
          posted(number);
          this.mutator.postComment(number, effect.target.body);
          if (!this.reader.comments(number).some(comment => comment.body.includes(effect.target.marker))) return { outcome: 'UNKNOWN', detail: 'the reopen notice did not read back' };
        }
        guard();
        const response = this.mutator.reopenChild(number, { binding: this.binding });
        const after = this.reader.issue(number);
        if (after?.state === 'open') return { outcome: 'DONE' };
        return { outcome: okStatus(response.status) ? 'UNKNOWN' : 'NOT_DONE', detail: 'the task did not read back open' };
      });
    }
    flush();
    phase('closing', plan.effects.filter(entry=>entry.kind==='post_closing_backstop').length);
    for (const effect of plan.effects.filter(entry=>entry.kind==='post_closing_backstop')) {
      if (this.pass.stop(QUEUE_RESERVE_MS)) break;
      requireRefresh();
      withIntent(effect,()=>this.closing.post(effect.target,{excluded:excludedGraphPr,stop:()=>this.pass.stop(QUEUE_RESERVE_MS),fence:guard,
        write:body=>this.mutator.postComment(effect.target.issue,body)}));
    }
    flush();
    if (plan.complete && !holds.length && !this.pass.stop() && verifiedBodies.size) {
      if ((parentDoc.attention || []).some(entry => canResolveSize(entry))) {
        finalRedraw = true; redrawing = true; renderPages(true); redrawing = false;
      }
      if (!holds.length && !this.pass.stop()) {
        mutateDoc('parent', parentNumber, { change: doc => {
          const resolve = list => list.some(entry => canResolveSize(entry)) ? list.map(entry => canResolveSize(entry) ? resolveFinding({ ...entry }, this.now(), factsReady(this.binding)) : entry) : list;
          return this.foldParent('size', doc, resolve) ? doc : null;
        } });
      }
    }
    let closingSaved=true;
    for (const effect of plan.effects.filter(entry=>entry.kind==='advance_closing_scan')) {
      if (this.pass.stop()) { closingSaved=false; break; }
      requireRefresh();
      try {
        const result=mutateDoc('parent',parentNumber,{change:doc=>{
          doc.private={...doc.private,closing_scan:this.closing.savedCursors(effect.pending),...(effect.watermark ? {graph_issue_watermark:effect.watermark}:{})}; return doc;
        }});
        record(effect,result.outcome==='NOOP'?'NOOP':'DONE');
      } catch(error) {
        if(STOPS_PASS.has(error.code)) throw error;
        closingSaved=false; hold(effect,error.code || 'STATE_WRITE_FAILED',error.message); record(effect,'HELD',error.message);
      }
    }
    for(const effect of plan.effects.filter(entry=>entry.kind==='advance_pr_watermark')) {
      if (!closingSaved) break;
      requireRefresh();
      if(!plan.complete || holds.length || this.pass.stop()) {record(effect,'SKIPPED','incomplete pass keeps the prior watermark');continue;}
      try {
        const result=mutateDoc('parent',parentNumber,{change:doc=>{
          if(doc.private?.graph_pr_watermark && Date.parse(doc.private.graph_pr_watermark)>=Date.parse(effect.watermark)) return null;
          doc.private={...doc.private,graph_pr_watermark:effect.watermark}; return doc;
        }});
        record(effect,result.outcome==='NOOP'?'NOOP':'DONE');
      } catch(error) {
        if(STOPS_PASS.has(error.code)) throw error;
        hold(effect,error.code || 'STATE_WRITE_FAILED',error.message); record(effect,'HELD',error.message);
      }
    }
    recordStopped();
    if (this.pass.stopped && this.pass.left() >= END_RESERVE_MS) {
      redrawing = true;
      renderPages(true);
      redrawing = false;
    } else if (plan.complete && !holds.length && !this.pass.stopped
      && !parentDoc.pending_effects.some(entry => entry.kind === 'post_parent_repair')) {
      // Only a complete, unheld pass may resolve an earlier stopped-pass finding. Use the existing
      // fold rule and keep every unrelated finding unchanged.
      const stoppedFold = doc => this.folded([{ source: 'reconcile', complete: true, seen: plan.findings.filter(entry => entry.code === 'PASS_STOPPED'),
        hold: attentionEntries(doc).filter(entry => entry.code !== 'PASS_STOPPED').map(entry => entry.id) }], this.now());
      const next = this.attentionWrite(parentDoc, stoppedFold(parentDoc), { now: this.now() }).attention;
      if (JSON.stringify(next) !== JSON.stringify(parentDoc.attention)) {
        finalAttention = next;
        finalRedraw = true; redrawing = true; renderPages(true); redrawing = false;
        if (!holds.length && !this.pass.stop()) {
          mutateDoc('parent', parentNumber, { change: doc => {
            this.foldParent('final', doc, stoppedFold(doc));
            return doc;
          } });
        }
        finalAttention = null;
      }
    }
    recordStopped();
    return { results, holds, attention: attentionLine(parentDoc.attention, this.now()) };
  }

  // Plans the parent-scope release data updates (runReleaseUpdates): one release_update effect for what
  // applies, one RELEASE_UPDATE_FAILED finding per entry that failed, and the updated parent for the
  // checks after it, or null when nothing applies. A task-scoped pass, an override or a run with no
  // known release runs none.
  planReleaseUpdates(parent, only, override, effects, findings) {
    if (only || override || !/^\d+\.\d+\.\d+$/.test(String(this.toolkitVersion || ''))) return null;
    const now = this.now();
    const ran = runReleaseUpdates({ docs: [parent], scope: 'parent', records: parent.private?.release_updates, running: this.toolkitVersion, now, registry: this.releaseUpdates });
    if (newReadersReady(this.binding)) {
      for (const failure of ran.failed) findings.push({ code: 'RELEASE_UPDATE_FAILED', issue: parent.parent_issue, detail: `The release data update ${failure.id} failed on the programme's state document: ${failure.message}. The other updates still ran; this one runs again on the next pass` });
    }
    if (!ran.applied.length) return null;
    effects.push({ kind: 'release_update', target: { issue: parent.parent_issue }, ids: [...new Set(ran.applied.map(entry => entry.id))], now });
    return ran.docs[0];
  }

  // The change these folds make, with the answers this pass brings back, and the facts and history findings keep once every copy the binding allows reads them.
  folded(folds, now) { return list => attentionFolds(this.answerReturns?.on(folds, list) ?? folds, now, factsReady(this.binding), notesReady(this.binding))(list); }

  // parentAttentionWrite with what this binding lets the kept answers hold.
  attentionWrite(doc, change, options) { return parentAttentionWrite(doc, change, { ...options, stepFacts: notesReady(this.binding) }); }

  // Writes the parent's attention through writeParentAttention, at this pass's time unless given. The
  // kept answers its bound dropped are counted under `key`, the last write winning, so a write retried
  // on a newer document counts once; the pass report sums them (kept_dropped).
  foldParent(key, doc, change, { now = this.now(), frozen = [] } = {}) {
    const result = writeParentAttention(doc, change, { now, frozen, stepFacts: notesReady(this.binding) });
    (this.keptDrops ||= new Map()).set(key, result.dropped);
    return result.changed;
  }

  // The parent's handover file (programme-handover.cjs ParentHandover), rewritten by a complete
  // refresh pass inside its state commit, from the documents that commit holds, the open pull request
  // rows the parent page draws and the parent's comments, all read already. Only a refresh reads the
  // open pull requests in full, and the file is evidence for the private store, so a pass on a public
  // state branch leaves it to the gate ends. Each outcome is kept in `this.handover` for the report.
  handoverName() {
    return this.refreshFacts && !this.binding.state ? `handover/issue-${this.binding.parent_issue}.md` : null;
  }

  handoverSkip(plan) {
    if (this.binding.state) return 'not refreshed on a public state branch; gate ends still write it';
    if (!this.refreshFacts) return 'only a refresh pass rewrites it';
    if (!plan.parent || !plan.complete || plan.stopped || this.pass.stopped) return 'pass incomplete';
    if (!plan.observed?.openPrs || !plan.observed.prGraph?.openComplete) return 'the open pull requests were not read in full';
    return null;
  }

  // The batch's file builder: run on every commit attempt, so a rerun after a race re-renders from the
  // fresh snapshot and keeps what a gate end wrote meanwhile. It renders what the commit will hold: a
  // staged document, or for one the rerun set aside (another writer changed it) the version in the
  // fresh snapshot, which the new tree keeps. A parent set aside means the commit does not hold this
  // pass's parent, so the file waits for the next pass and the documents still commit.
  handoverFiles(plan) {
    return batch => {
      if (this.pass.stopped) { this.handover = { outcome: 'SKIPPED', reason: 'pass incomplete' }; return []; }
      let parent;
      try { parent = batch.parent(); }
      catch (error) {
        if (!error.code) throw error;
        this.handover = { outcome: 'SKIPPED', reason: 'the parent changed during the save' };
        return [];
      }
      const { docs, unreadable } = require('./programme-handover.cjs').readChildren(parent.outcomes, number => (batch.dropped.has(`child:${number}`)
        ? this.store.snapshotDoc(batch.snapshot, 'child', number) : batch.read('child', number)).doc);
      const file = this.renderHandover(plan, parent, docs, batch.snapshot.files?.get(this.handoverName()), unreadable);
      return file ? [file] : [];
    };
  }

  // { name, path, text } when the file changed; otherwise null, with the outcome recorded.
  renderHandover(plan, parent, docs, earlier, unreadable = []) {
    if (earlier && earlier.text === null) { this.handover = { outcome: 'SKIPPED', reason: 'the earlier file could not be read in full' }; return null; }
    const { observed } = plan;
    const number = this.binding.parent_issue;
    const facts = observed.openPrs;
    const now = this.now();
    const rows = openPrRows({ open: observed.prGraph.openListed, storeOpen: facts.store || [], parent, docs, checks: facts.checks, now, binding: this.binding, account: this.reader.ownAccount(), notices: trackedNotices({ open: observed.prGraph.openListed, parent, docs, issues: observed.issues }) });
    const issue = observed.issues.get(number);
    const writer = new (require('./programme-handover.cjs').ParentHandover)({ binding: this.binding, state: module.exports });
    const result = writer.render({ parent, docs, unreadable, rows, storeUnread: facts.store_unread, comments: observed.comments.get(number) || [], earlier: earlier?.text ?? null,
      title: issue?.title, open: issue?.state !== 'closed', writer: 'by a refresh pass', now });
    if (result.refused) { this.handover = { outcome: 'REFUSED', reason: result.refused }; return null; }
    if (result.same) { this.handover = { outcome: 'NOOP' }; return null; }
    this.handover = { outcome: 'WRITTEN' };
    return { name: writer.name(), path: writer.path(), text: result.text };
  }

  // The state commit that would have carried a changed file did not land, or cannot be trusted.
  handoverUnsaved(reason) {
    if (this.handover?.outcome === 'WRITTEN') this.handover = { outcome: 'SKIPPED', reason };
  }

  // A complete refresh pass with nothing else to save still rewrites the file when it changed, in a
  // commit of its own, under the parent fence as every state write is.
  saveHandover(plan) {
    const batch = this.openBatch(plan.snapshot, plan.parent.parent_issue);
    try { authoriseWrite('parent', batch.parent(), null, this.writer); }
    catch (error) { batch.lease?.close({}); throw error; }
    batch.files = this.handoverFiles(plan);
    try { this.store.commitBatch(batch); }
    catch (error) {
      if (!['STATE_BRANCH_BUSY', 'STATE_READBACK_MISMATCH'].includes(error.code)) throw error;
      this.handoverUnsaved(error.code === 'STATE_BRANCH_BUSY' ? 'the state branch was busy' : error.message);
    }
  }

  run({ apply = false, issue = null, parentOverride = null, inventory = null, queued = null } = {}) {
    this.handover = null;
    this.keptDrops = new Map();
    const plan = this.plan({ issue, parentOverride, inventory, queued });
    // A queued pass stops reading here; what follows saves, settles and draws within its reserve.
    this.queued?.settle?.();
    const report = {
      repository: this.binding.repository,
      parent_issue: this.binding.parent_issue,
      store: { ...this.binding.store },
      mode: apply ? 'apply' : 'dry-run',
      parent_revision: plan.parent?.revision ?? null,
      findings: plan.findings.map(withNextAction),
      close_list: plan.findings.filter(finding => finding.code === 'READY_TO_CLOSE').map(({ issue, pr, head, gate, gate_accepted, accepted, closable, uat, review }) => ({ issue, pr, head, gate, gate_accepted, accepted, closable, uat, review })),
      effects: plan.effects.map(effect => ({ kind: effect.kind, target: effect.target, text: effect.text, ...(effect.backfill ? { backfill: effect.backfill } : {}), ...(effect.replacement ? { replacement: effect.replacement } : {}), ...(effect.record ? { record: effect.record } : {}), ...(effect.follow ? { follow: effect.follow } : {}) })),
      recovered: plan.resolutions,
      holds: plan.holds,
      results: [],
      writes: { state: 0, github: 0 },
      ...(plan.observed?.closing ? {closing:{complete:plan.observed.closing.complete && !plan.observed.closing.incomplete.length && !plan.observed.closing.errors.length,
        incomplete:plan.observed.closing.incomplete.map(item=>({kind:item.kind,number:item.number})),planning_requests:plan.observed.closing.requests,requests:plan.observed.closing.requests,errors:plan.observed.closing.errors}} : {}),
      ...(inventory ? { inventory: { complete: inventory.complete, reason: inventory.reason, counts: inventoryCounts(inventory) } } : {}),
      // What the read copy saved this pass: counts only.
      ...(this.readCache && this.refreshFacts && !issue ? { reads: { ...this.readCache.counts } } : {}),
    };
    if (apply && plan.stopped && plan.parent && plan.snapshot?.head && !plan.noWrite) {
      const finding = plan.findings[0];
      const writes = this.store.writes;
      // Planning expiry commits only the finding and the queue. No recovered intent or planned effect is applied.
      const batch = this.openBatch(plan.snapshot, plan.parent.parent_issue);
      batch.mutate('parent', plan.parent.parent_issue, { writer: this.writer, change: doc => {
        this.foldParent('stopped', doc, this.folded([{ source: 'reconcile', complete: false, seen: [finding] }], this.now()));
        return this.sweepChange ? this.sweepChange(doc) || doc : doc;
      } });
      try {
        this.store.commitBatch(batch);
        report.writes.state = this.store.writes - writes;
        // The newer stop is recorded, so a predecessor's note is reported by it.
        this.pass.progress?.reported();
      } catch (error) {
        if (error.code !== 'STATE_BRANCH_BUSY') throw error;
        // Nothing was written: the stop stays outside the state (lease, note) and the pass saved nothing.
        this.stopReason = error.reason;
        plan.noWrite = true;
      }
    } else if (apply && plan.parent && (this.pass.progress?.interrupted || plan.effects.length || this.sweepChange || plan.resolutions.some(entry => entry.outcome !== 'UNKNOWN'))) {
      const storeWrites = this.store.writes;
      const githubWrites = this.mutator.mutations;
      let applied;
      // A state phase that ends before its commit still closes the lease's commit window.
      try { applied = this.apply(plan); } finally { this.queued?.lease?.close({}); }
      const { results, holds, attention, noWrite } = applied;
      if (noWrite) plan.noWrite = true;
      report.results = results;
      report.holds = holds;
      report.attention = attention;
      report.writes = { state: this.store.writes - storeWrites, github: this.mutator.mutations - githubWrites };
    } else if (apply && plan.parent && plan.snapshot?.head && !this.handoverSkip(plan)) this.saveHandover(plan);
    // Kept answers the 400-record bound dropped: named, never silent (ATTENTION_KEPT_LIMIT).
    const keptDropped = [...this.keptDrops.values()].reduce((sum, count) => sum + count, 0);
    if (keptDropped) report.kept_dropped = keptDropped;
    if (this.refreshFacts) {
      const skip = this.handoverSkip(plan);
      // A dry run renders the file from the documents it read and says whether a pass would write it.
      if (!apply && !skip) {
        const docs = new Map([...(plan.children || new Map())].filter(([, entry]) => entry?.doc).map(([number, entry]) => [number, entry.doc]));
        this.renderHandover(plan, plan.parent, docs, plan.snapshot?.files?.get(this.handoverName()));
        if (this.handover?.outcome === 'WRITTEN') this.handover = { outcome: 'WOULD_WRITE' };
      }
      report.handover = { ...(this.handover || { outcome: 'SKIPPED', reason: skip || 'nothing was saved' }), path: require('./programme-handover.cjs').handoverPath(this.binding.store, this.binding.parent_issue) };
    }
    if (this.handoverStale?.length) {
      report.handover_tasks = apply && !plan.noWrite && !plan.stopped ? this.rewriteHandovers(this.handoverStale, plan.parent, plan.observed)
        : this.handoverStale.map(entry => ({ issue: entry.issue, outcome: 'WOULD_WRITE', reason: entry.reason }));
    }
    if (apply && !plan.noWrite && !plan.stopped && plan.parent && this.handoverCandidates?.size) this.foldHandoverStale(plan, report);
    if (report.closing) report.closing.requests=this.closing.requests;
    report.summary = !plan.parent ? 'No parent state document'
      : !report.effects.length && !report.holds.length && !plan.resolutions.length ? 'No changes'
        : apply ? `${report.results.filter(entry => entry.outcome === 'DONE').length} of ${report.results.length} effect(s) done, ${report.holds.length} hold(s)`
          : `${report.effects.length} planned effect(s), ${report.holds.length} hold(s)`;
    if (keptDropped) report.summary += `; ${keptDropped} kept answer(s) dropped at the ${ATTENTION_KEPT_LIMIT}-record bound`;
    const writersUnread = [this.reader?.writers?.unreadText(), this.accounts?.words(apply && !plan.noWrite)].filter(Boolean).join('; ');
    if (writersUnread) { report.writers_unread = writersUnread; report.summary += `; ${writersUnread}`; }
    const planned = plan.effects.find(effect => effect.kind === 'update_attention');
    report.attention = report.attention ?? (planned ? planned.line : plan.parent ? attentionLine(plan.parent.attention) : null);
    if (this.archiveSay?.told()) { report.archive_unread = this.archiveSay.told(); report.summary += `; ${report.archive_unread}`; }
    const attention = report.findings.filter(finding => ATTENTION.has(finding.code));
    report.next_action = report.holds.length ? `Controller: resolve ${report.holds[0].code} on ${report.holds[0].target}: ${report.holds[0].detail}`
      : !apply && report.effects.length ? 'Controller: run reconcile --apply --controller for this plan; other sessions report it'
        : !apply && plan.resolutions.some(entry => entry.outcome !== 'UNKNOWN') ? `Controller: run reconcile --apply --controller to clear ${plan.resolutions.filter(entry => entry.outcome !== 'UNKNOWN').length} settled intent(s)`
        : attention.length ? `Controller: decide on ${attention.length} finding(s) the reconciler does not change, starting with ${attention[0].code} on${OPEN_PR_CODES.has(attention[0].code) ? refText(attention[0]) : ` #${attention[0].issue}`}`
          : 'None: the state documents and GitHub agree';
    if (typeof this.store.stateBranch === 'function') report.state_branch = this.store.stateBranch();
    // What a queued pass leaves for the next one.
    if (this.queued) {
      const sweep = plan.observed?.sweep;
      report.sweep = { complete: Boolean(plan.complete && !plan.stopped && !this.pass.stopped), changedComplete: Boolean(sweep?.changedComplete),
        board_time: this.board?.time || null,
        read: sweep?.read.length ?? 0, tasks: sweep?.read || [], why: sweep?.why || {}, left: sweep ? sweep.left.length + sweep.failed.length : (this.sweepOrder?.length ?? plan.parent?.sweep?.queue.length ?? 0),
        changedCursor: sweep?.changedCursor || null,
        // A pass that read everything it set out to but could not prove it whole (a task's PR links,
        // the inventory or an issue read fell short) says so, so the lease never shows a silent stop.
        noWrite: Boolean(plan.noWrite), reason: this.stopReason || plan.reason || this.pass.stopReason || this.pausedBy || (this.pass.stopped ? 'time limit' : sweep?.left.length ? 'tasks still to check' : !plan.complete ? 'an incomplete read' : null),
        // The request limit that bound the stop, kept apart from the reason so a stop whose reason
        // names something else (a document too large for GraphQL) still reads as at the App limit.
        limit: plan.limit || this.pass.stopReason || (this.pausedBy && this.pausedBy !== 'time limit' ? this.pausedBy : null) };
    }
    return report;
  }
}

// ---------------------------------------------------------------------------------------------
// Repository identity

// github.com, its subdomains (ssh.github.com), or an SSH alias with no dot that mentions github
// (github-work). Any other dotted host, a GitHub Enterprise server included, is not github.com.
function isGitHubHost(host) {
  const name = String(host || '').toLowerCase();
  return name === 'github.com' || name.endsWith('.github.com') || (!name.includes('.') && name.includes('github'));
}

function originSlug(url) {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?|[^@/\s]+@)?([^/:@\s]+)(?::\d+)?[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim());
  return match && isGitHubHost(match[1]) ? `${match[2]}/${match[3]}` : null;
}

// The repository is the `origin` remote, confirmed by GitHub's own name for it. The binding file
// must name the same repository and cannot override it.
function bindRepository({ transport, originUrl, binding }) {
  const origin = originSlug(originUrl);
  if (!origin) throw new ProgrammeError('REPO_IDENTITY_MISMATCH', 'The origin remote is not a GitHub repository.');
  const response = transport.request(...githubReads.repository(origin));
  if (response.status !== 200) throw ghFailure(response, `Reading ${origin}`);
  const live = response.json?.full_name;
  if (typeof live !== 'string') throw notWhole(origin, 'the repository');
  if (live.toLowerCase() !== origin.toLowerCase() || live.toLowerCase() !== binding.repository.toLowerCase()) {
    throw new ProgrammeError('REPO_IDENTITY_MISMATCH', `origin is ${origin}, GitHub calls it ${live}, and the binding names ${binding.repository}; they must all match.`);
  }
  return live;
}

module.exports = Object.freeze({
  get IssueClosureGuard() { return require('./issue-closure.cjs').IssueClosureGuard; },
  // The closing check's row readers (programme-rows.cjs), for callers that load only this module.
  get closureRows() { return require('./programme-rows.cjs').closureRows; },
  SCHEMA, ASSIGNMENT_ID, BINDING_FILE, HELD_PACKAGE, RETIRED_BINDING_KEYS, withoutRetiredKeys, withoutRetiredKeysText, CLASSES, LIFECYCLES, REQUESTED_VERDICTS, PATCHABLE_CHILD_FIELDS, PATCHABLE_PARENT_FIELDS, BLOCK_SOURCE, BLOCK_NAME, TRACE_BLOCK_NAME,
  ProgrammeError, stopIfRunsRefused, graphqlData, GitHubTransport, StateStore, STORE_BACKENDS, ProgrammeGraphReader, GitHubMutator, Reconciler,
  canonical, canonicalText, contentDigest, sameState, validateParent, validateChild, validateBinding, bindingEnabled, assertValid, loadBinding,
  REFRESH_MARK, workingChats, graphPr, claimsIssue, claimsFor,
  SETUP_HOLDER, isSetupSession, newParent, newOutcome, newChild, isHolder, isLaneHolder, parentRefusal, authoriseWrite, claimDocument, claimLane, assignGate, assignedJob, reopenGate, reopenedJob, interruptGate,
  quietGate,
  recordReturn, consumeReturn, readyTasks, blockedTask, blockedTasks, foldJournals, validateJournal, currentGateAccepted, completionAccepted, applyPatch, noteOpenRows, refuseNewLegacy, legacyMigrationPatch, pickOrder, liveCycles, waitingCycles, landing, lanesInUse, freeLanePick, lanePickRow, laneClaims, landingHolds, laneWork, openPrReads, boardVerdictsOf, tasksAhead, heldTasks, laneHeld, rowVariants, laneChores, controllerChore, CONTROLLER_CHORES, prerequisiteWaits, explainQueue, queueDueText, dependencyCycles, NOW_IN_PROGRESS, NOW_NEXT_UP, NOW_ON_HOLD, NOW_BLOCKED, QUIET_HOURS, AGENT_UAT_HOURS, boardFacts, BoardFactsReader, journalsNeeded, jobsOf, taskBand, liveWork, workLive, blockerRecheckDue, waitFindingOpen, WAIT_FINDING_CODES, statusCell, waitingCell, taskStarted, gateSessionLive, gateSessionRecorded, graphOrder, isFinished, findingCodeProblems, RETIRED_FINDING_CODES,
  uatLineReader, closeCandidates, graphRow, queueCell, shownRevisions, pageAhead, pageWriteDecision, PAGE_WRITERS, frozenTask, CURRENT_BLOCK_NAME, completedAt, lastUpdatedAt, sgtMinute, newestBlockVersion, versionNewer, normalizeBlockBody,
  evaluateChecks, frozenPage, titleCell, pageTitles, ownerWaits, waitsOnBlocker, OWED_UAT_STATES, uatOwer, agentUatUnstarted, agentUatsOwed, unstartedAgentUats, renderParentBlockBody, renderChildBlockBody, renderTraceBlockBody, renderCurrentBlockBody, renderRowsBlockBody, setRows, ROWS_BLOCK_NAME, renderBlock, blockDigest, findStateBlock, upsertStateBlock, upsertTraceBlock,
  orderMoves, intentId, describeEffect, resolveExecutable, isGitHubHost, originSlug, bindRepository,
  RELEASE_UPDATES, runReleaseUpdates, SECRET_SHAPES, screenSecrets, keyNames, referencedIssues, FINDING_CODES, ATTENTION_KEEP, ATTENTION_LIMIT, ATTENTION_KEPT_LIMIT, KEPT_ACK_HOURS, findingId, foldAttention, foldList, attentionEntries, parentAttentionWrite, writeParentAttention, settleQueueFinding, settleFinding, attentionFolds, factsReady, answerFinding, withNextAction, ackOverdue, ACK_DUE_HOURS, ACK_DUE_MAX_HOURS, ownerNext, ATTENTION_NOTE_LIMIT, DUE_TIME, attentionCounts, attentionLine, openFindings, cacheNet, findingText, attentionDigest, bodySizeDiagnostics,
  RefreshBudget, REFRESH_BUDGET_MS, PASS_BUDGETS, PAGE_RESERVE_MS, END_RESERVE_MS, AGAIN_RESERVE_MS, validatePassDiagnostics,
  ProgrammeInventory, INVENTORY_CLASSES, INVENTORY_DEADLINE_MS, registeredParents,
  STATE_BRANCH, STATE_PATH, STATE_SCHEMA, SIDECAR_KEEP, BranchStateStore, STATE_BACKENDS, openStore, publicView, validatePublic, documentName,
  refreshWriter, isDecisionHolder, sha256, sessionsOf,
  SAFE_LIMIT, PAGE_BUDGETS, pageBudgetFinding, CHILD_REOPEN_PER_PASS, childReopenNotice, renderContextBlockBody, renderNavBlockBody, renderPrNavBlockBody, upsertPrLinks, oldPrStatus, upsertNavBlock, assertBlocksReadBack, NAV_BLOCK_NAME, latestPr, MAX_RELAYS_PER_PASS, TASK_IDLE_HOURS, TASK_MERGED_OPEN_HOURS, REVIEW_BIND_HOURS, KEPT_OPEN_IDLE_HOURS, stampChild, PR_STALE_HOURS, BLOCKED_SKIP_DAYS, WORK_QUEUE_CODES, workQueue, findingNextAction, NET_CODES, WAIT_AGED_HOURS, NET_CALLOUT_HOURS, CATCH_ALL_HOURS, NEAREST_WINDOW_DAYS, netCallout, GATE_SESSION_HOSTS, GATE_SESSIONS_LIMIT, recordGateSession, closeDueOf, workingGates, unseenReturns, closeDueSessions, KIND_CODES, refText, OPEN_PR_CODES, openPrRows, DEPENDENCY_BOTS, dependencyUpdate, readOpenPrFacts, readBoardVerdicts, notePrHeads, boardingOf, landingDue, heldLandings, buildTasks, NewBuildReader, reviewDueOf, reviewsDueOf, fixDueOf, prBuilders,
  contextCommentIds, excludedGraphPr, StateBatch, validateSweepRecord, validateSweepHistory, SWEEP_HISTORY_SCHEMA, ROTATION_PASSES, PASS_PHASES, STOPS_PASS, writersThrough,
  DISCOVERY_BASE, discoveryBudget, CHANGED_PAGES, LIST_PAGE_GUARD, LIVE_GATE_STATES, TERMINAL_LIFECYCLES, cutText, publicText, graphClass, agentUatAt, shortSha, splitWaits, holdingWaits, canStart, rowsHold, ownerAsk,
});
