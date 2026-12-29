'use strict';

// The reader and the answer writer of the parent state document as Toolkit main had them at 0a26066f06, before
// the store of kept answers (private.attention_kept): the parts of
// skills/github-program-reconciler/scripts/programme-state.cjs that the functions below need, word for word and in
// their order. Never bring it up to date: it stands for an older copy still in use. Left out is what the test never
// reaches: the readers of the task document, the journal and the page archive, and every finding code but the two its
// document holds.
const crypto = require('node:crypto');
class ProgrammeError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
const SCHEMA = Object.freeze({
  binding: 'toolkit.programme-binding.v1',
  bindingV2: 'toolkit.programme-binding.v2',
  parent: 'toolkit.programme-state.parent.v1',
  child: 'toolkit.programme-state.child.v1',
  childV2: 'toolkit.programme-state.child.v2',
  journal: 'toolkit.programme-journal.v1',
});
const SHA40 = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PREFIX = /^[A-Za-z0-9._-]{1,40}$/;
const CLASSES = ['COMMITTED', 'OPTIONAL', 'COMPLETED', 'RETIRED'];
const QUEUE_PRIORITIES = ['P0', 'P1'];
const QUEUE_SIZES = ['S', 'M', 'L'];
const LEGACY_CLASSES = ['CORE', 'HARDENING', 'LATER'];
const ASSIGNMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
const EFFECT_KINDS = ['attach', 'reparent', 'detach', 'reorder', 'replace_block', 'post_index_comment', 'post_archive_comment', 'edit_archive_comment', 'replace_pr_nav', 'set_parent_state', 'post_parent_repair', 'post_closing_backstop', 'freeze_page'];
const EFFECT_STATES = ['IN_FLIGHT', 'DONE', 'UNKNOWN'];
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function check(errors, condition, message) { if (!condition) errors.push(message); }
const SHAPES = {
  child: { all: ['schema', 'repository', 'issue', 'revision', 'fence', 'lifecycle', 'completed_at', 'release', 'gate', 'candidate', 'pr', 'uat', 'review', 'blockers', 'next_action', 'pending_effects', 'journals_seen', 'private', 'volatile', 'prs', 'before_close', 'closed_by_sweep', 'added_by_sweep'], optional: ['volatile', 'journals_seen', 'completed_at', 'prs', 'before_close', 'closed_by_sweep', 'added_by_sweep'] },
  parent: { all: ['schema', 'repository', 'parent_issue', 'revision', 'fence', 'release_plan', 'outcomes', 'pending_effects', 'attention', 'page_archive', 'private', 'volatile', 'sweep'], optional: ['volatile', 'attention', 'page_archive', 'sweep'] },
  finding: { all: ['id', 'source', 'code', 'issue', 'head', 'state', 'first_seen', 'changed_at', 'diagnostics', 'kind', 'due'], optional: ['diagnostics', 'kind', 'due'] },
  fence: { all: ['epoch', 'holder_prefix', 'holder_session'] },
  effect: { all: ['intent_id', 'kind', 'target', 'state'] },
  outcome: { all: ['issue', 'label', 'name', 'description', 'class', 'parent', 'order', 'lane', 'owner_prefix', 'last', 'priority', 'size', 'after'], optional: ['label', 'name', 'description', 'lane', 'owner_prefix', 'last', 'priority', 'size', 'after'] },
  release_plan: { all: ['record', 'comment_id'], optional: ['record', 'comment_id'] },
  gate: { all: ['role', 'state', 'session_id', 'assignment', 'route', 'returns'], optional: ['assignment'] },
  assignment: { all: ['id', 'role'] },
  route: { all: ['model', 'effort', 'read_back'], optional: ['model', 'effort', 'read_back'] },
  return: { all: ['return_id', 'verdict', 'consumed', 'epoch', 'assignment', 'at_head', 'mode'], optional: ['assignment', 'at_head', 'mode'] },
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
  if (unknown.length) errors.push(`${at} has unknown field(s): ${unknown.join(', ')}`);
  const missing = all.filter(key => !notRequired.includes(key) && !Object.hasOwn(value, key));
  if (missing.length) errors.push(`${at} is missing ${missing.join(', ')}`);
}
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
const optional = (value, test) => value === null || value === undefined || test(value);
const isInt = (value, min = 0) => Number.isInteger(value) && value >= min;
const isText = value => typeof value === 'string' && value.length > 0;
const isSha = value => typeof value === 'string' && SHA40.test(value);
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
    const closeDue = isObject(doc.private) ? doc.private.close_due : undefined;
    check(errors, closeDue === undefined || (isObject(closeDue) && Object.entries(closeDue).every(([id, value]) => FINDING_ID.test(id) && isObject(value)
      && Object.keys(value).length === 2 && optional(value.host, host => GATE_SESSION_HOSTS.includes(host))
      && optional(value.session, session => isText(value.host) && hostSessionValid(value.host, session)))),
    'private.close_due must map close-due finding IDs to the host and session of each');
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
      check(errors, isInt(outcome.order), `${at}.order must be a whole number`);
      check(errors, optional(outcome.label, isText), `${at}.label must be text`);
      check(errors, optional(outcome.lane, isText), `${at}.lane must be text`);
      check(errors, optional(outcome.owner_prefix, value => PREFIX.test(value)), `${at}.owner_prefix must be a record prefix`);
      check(errors, optional(outcome.name, isText), `${at}.name must be text`);
      check(errors, optional(outcome.description, isText), `${at}.description must be text`);
      check(errors, optional(outcome.last, value => value === true), `${at}.last must be true or left out`);
      // Work-order inputs (queueStep): set by the controller, never derived.
      check(errors, optional(outcome.priority, value => QUEUE_PRIORITIES.includes(value)), `${at}.priority must be ${QUEUE_PRIORITIES.join(' or ')}, or left out`);
      check(errors, optional(outcome.size, value => QUEUE_SIZES.includes(value)), `${at}.size must be ${QUEUE_SIZES.join(', ')}, or left out`);
      check(errors, outcome.priority === undefined || (outcome.last !== true && outcome.class !== 'OPTIONAL'), `${at}.priority cannot go with last or class OPTIONAL: a task is either priority or marked to go last`);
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
function validateSweep(errors, value) {
  checkShape(errors, value, { all: ['queue', 'failures'] }, 'sweep');
  if (!isObject(value)) return;
  check(errors, Array.isArray(value.queue) && value.queue.every(number => isInt(number, 1)) && new Set(value.queue).size === value.queue.length, 'sweep.queue must contain unique issue numbers');
  check(errors, isObject(value.failures) && Object.entries(value.failures).every(([number, count]) => /^[1-9]\d*$/.test(number) && isInt(count, 1)), 'sweep.failures must map issue numbers to failure counts');
}
const FINDING_STATES = ['new', 'acknowledged', 'resolved', 'disposed'];
const OPEN_FINDING_STATES = ['new', 'acknowledged'];
const FINDING_ID = /^[0-9a-f]{12}$/;
const ATTENTION_KEEP = 200;
const ATTENTION_LIMIT = 500;
const HEAD_BOUND_CODES = new Set(['PR_HEAD_MOVED', 'CHECKS_RED', 'AGENT_UAT_UNSTARTED', 'OWNER_OK_CLOSE', 'PR_RED_UNOWNED', 'TRAIN_BOARD_DUE', 'LAND_DUE', 'REVIEW_DUE']);
const FINDING_CODES = Object.freeze({
  ISSUE_MISSING: { source: 'reconcile', next_action: 'Controller: fix or remove the catalogue entry; the issue cannot be read or is a pull request' },
  CLOSED_WITHOUT_ACCEPTANCE: { source: 'reconcile', next_action: 'Controller: record G2 and UAT, or confirm the close' },
});
const WORK_QUEUE_CODES = new Set(Object.keys(FINDING_CODES).filter(code => FINDING_CODES[code].queue === true));
const RETIRED_FINDING_CODES = Object.freeze({ BATCH_NEXT: 'reconcile', QUEUED_BUT_MOVING: 'reconcile', CHILD_NO_NEAREST: 'reconcile' });
const ISSUELESS_CODES = new Set(['INVENTORY_INCOMPLETE', 'ATTENTION_FULL']);
const ATTENTION_NOTE_LIMIT = 200;
const ACK_DUE_HOURS = 24;
const ACK_DUE_MAX_HOURS = 72;
const HOUR_MS = 60 * 60 * 1000;
const DUE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/;
const BODY_SECTION_KINDS = ['CURRENT', 'STATE', 'CONTEXT', 'TRACE', 'NAV', 'hand_written'];
const SIZE_CODES = ['BODY_TOO_LARGE', 'BODY_NEAR_LIMIT', 'BODY_OVER_BUDGET'];
const BODY_SECTION_LIMIT = 5;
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
function validateAttention(errors, attention) {
  if (attention === undefined) return;
  check(errors, Array.isArray(attention) && attention.length <= ATTENTION_LIMIT + ATTENTION_KEEP, `attention must be a list of at most ${ATTENTION_LIMIT + ATTENTION_KEEP}`);
  const ids = new Set();
  for (const [index, entry] of (Array.isArray(attention) ? attention : []).entries()) {
    const at = `attention[${index}]`;
    check(errors, isObject(entry), `${at} must be an object`);
    if (!isObject(entry)) continue;
    checkShape(errors, entry, 'finding', at);
    const known = Object.hasOwn(FINDING_CODES, entry.code) ? FINDING_CODES[entry.code]
      : Object.hasOwn(RETIRED_FINDING_CODES, entry.code) ? { source: RETIRED_FINDING_CODES[entry.code] } : null;
    check(errors, Boolean(known), `${at}.code is not a known finding code`);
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
    else check(errors, entry.diagnostics === undefined, `${at}.diagnostics belongs only to page findings, PASS_STOPPED or SETUP_TASK_FILED`);
    check(errors, Boolean(known) && entry.source === known.source, `${at}.source must be the code's source`);
    check(errors, ISSUELESS_CODES.has(entry.code) ? entry.issue === null : isInt(entry.issue, 1), `${at}.issue must be an issue number${ISSUELESS_CODES.has(entry.code) ? ' or null' : ''}`);
    check(errors, HEAD_BOUND_CODES.has(entry.code) ? optional(entry.head, isSha) : entry.head === null, `${at}.head must be a full 40-character SHA for a head-bound code, otherwise null`);
    check(errors, FINDING_STATES.includes(entry.state), `${at}.state must be ${FINDING_STATES.join(', ')}`);
    for (const field of ['first_seen', 'changed_at']) check(errors, isText(entry[field]) && !Number.isNaN(Date.parse(entry[field])), `${at}.${field} must be a date and time`);
    check(errors, entry.code === 'CLOSING_COMMENT_MISSING' ? ['pr','issue'].includes(entry.kind)
      : entry.code === 'CLOSE_DUE' ? ASSIGNMENT_ID.test(String(entry.kind ?? ''))
        : entry.kind === undefined || (entry.code === 'PR_UNOWNED' && entry.kind === 'store'),
    `${at}.kind belongs to a closing finding (pr or issue), a close-due finding (its assignment ID) or an unowned pull request in the evidence store (store)`);
    check(errors, entry.due === undefined || (isText(entry.due) && !Number.isNaN(Date.parse(entry.due))), `${at}.due must be a date and time`);
    check(errors, FINDING_ID.test(String(entry.id)) && entry.id === findingId(entry.source, entry.code, entry.issue, entry.head, entry.kind), `${at}.id must be the finding's own id`);
    check(errors, !ids.has(entry.id), `${at}.id is repeated`);
    ids.add(entry.id);
  }
}
const SETTING_KEY = /^[a-z0-9][a-z0-9-]{0,59}$/;
function ackDue(entry) {
  if (entry.state !== 'acknowledged' && !entry.due) return null;
  const due = entry.due ? Date.parse(entry.due) : Date.parse(entry.changed_at) + ACK_DUE_HOURS * HOUR_MS;
  return Number.isNaN(due) ? null : due;
}
function ackOverdue(entry, time) {
  const due = ackDue(entry);
  return OPEN_FINDING_STATES.includes(entry.state) && due !== null && due <= time;
}
function answerFinding(doc, { id, state, reason = null, next = null, due = null, now }) {
  if (!['acknowledged', 'disposed'].includes(state)) throw new ProgrammeError('USAGE', 'A finding is acknowledged or disposed.');
  const entry = (doc.attention || []).find(item => item.id === id);
  if (!entry) throw new ProgrammeError('FINDING_UNKNOWN', `No finding ${id} on the parent document. Run ${require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('attention')} to list them.`);
  if (state === 'acknowledged' && WORK_QUEUE_CODES.has(entry.code)) {
    throw new ProgrammeError('QUEUE_FINDING_NEEDS_ACTION', `Finding ${id} (${entry.code}) is on the work queue: act on it (${FINDING_CODES[entry.code].next_action}), or dispose --finding ${id} --reason <text>. It clears by itself once the task moves.`);
  }
  const row = FINDING_CODES[entry.code] || {};
  const maxHours = row.ack_max_hours ?? ACK_DUE_MAX_HOURS;
  if (state === 'disposed' && row.no_dispose === true) {
    throw new ProgrammeError('FINDING_NO_DISPOSE', `Finding ${id} (${entry.code}) is never disposed: a reasoned dispose would leave its work hanging. It clears once the work is done (${row.next_action}); or ack --finding ${id} --next <step> with a due time at most ${maxHours} hours ahead.`);
  }
  if (state === 'disposed' && (!isText(reason) || reason.length > ATTENTION_NOTE_LIMIT)) {
    throw new ProgrammeError('USAGE', `dispose needs --reason <text> of at most ${ATTENTION_NOTE_LIMIT} characters.`);
  }
  let dueAt = null;
  if (state === 'acknowledged') {
    if (!isText(next) || next.length > ATTENTION_NOTE_LIMIT) throw new ProgrammeError('USAGE', `ack needs --next <the step you will take> of at most ${ATTENTION_NOTE_LIMIT} characters.`);
    const time = Date.parse(now);
    if (due !== null && !DUE_TIME.test(String(due))) throw new ProgrammeError('USAGE', 'ack --due must be an ISO 8601 date and time with Z or an offset, for example 2026-11-14T09:00:00Z.');
    dueAt = due === null ? time + Math.min(ACK_DUE_HOURS, maxHours) * HOUR_MS : Date.parse(due);
    if (Number.isNaN(dueAt) || dueAt <= time || dueAt > time + maxHours * HOUR_MS) {
      throw new ProgrammeError('USAGE', `ack --due must be a date and time after now and at most ${maxHours} hours ahead for ${entry.code}; a longer wait is a tracked task${row.no_dispose ? '' : ', or dispose with a reason'}.`);
    }
  }
  // An acknowledgement past its due time is answered again as if new: the missed step needs a new one.
  const current = entry.state === 'acknowledged' && ackOverdue(entry, Date.parse(now)) ? 'new' : entry.state;
  if (current === state || (state === 'acknowledged' && current !== 'new')) {
    if (current === state) return null;
    throw new ProgrammeError('FINDING_STATE', `Finding ${id} is ${entry.state}; only a new finding is acknowledged.`);
  }
  const changed = clone(doc);
  const target = changed.attention.find(item => item.id === id);
  target.state = state;
  target.changed_at = now;
  if (state === 'acknowledged') target.due = new Date(dueAt).toISOString();
  else delete target.due;
  changed.private = { ...changed.private, attention_notes: { ...(changed.private.attention_notes || {}), [id]: state === 'disposed' ? reason : next } };
  return changed;
}
const GATE_SESSION_HOSTS = Object.freeze(['claude-code', 'claude-code-cloud', 'claude-projects', 'codex-app', 'codex-exec']);
const CLAUDE_CODE_SESSION = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST_SESSION = /^[A-Za-z0-9_-]{8,80}$/;
const hostSessionValid = (host, session) => (host === 'claude-code' ? CLAUDE_CODE_SESSION : HOST_SESSION).test(String(session ?? ''));
function assertValid(kind, doc) {
  const errors = kind === 'parent' ? validateParent(doc) : kind === 'journal' ? validateJournal(doc) : validateChild(doc);
  const which = kind === 'parent' ? doc?.parent_issue : doc?.issue;
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The ${kind} state document${isInt(which, 1) ? ` for #${which}` : ''} is invalid: ${errors[0]}`, { errors });
  return doc;
}

module.exports = Object.freeze({ answerFinding, assertValid, validateParent });
