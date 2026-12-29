'use strict';

// The reader of a task's state document as Toolkit main had it at 69f4d3bda, before version 2 of the
// document: the parts of skills/github-program-reconciler/scripts/programme-state.cjs that the functions below
// need, word for word and in their order. Never bring it up to date: it stands for an older copy still in use.
// Left out are the readers of the parent document and the journal, which the test never reaches.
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
  journal: 'toolkit.programme-journal.v1',
});
const SHA40 = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PREFIX = /^[A-Za-z0-9._-]{1,40}$/;
const LIFECYCLES = ['PLANNED', 'ACTIVE', 'WAITING_OWNER', 'HOLD', 'DONE', 'RETIRED'];
const GATE_ROLES = ['G0', 'G1', 'G2'];
const GATE_STATES = ['ASSIGNED', 'ACTIVE', 'WAITING_OWNER', 'INTERRUPTED', 'SUBMITTED', 'RETIRED'];
const VERDICTS = ['ACCEPT', 'REOPEN', 'WAITING_OWNER'];
const RETURN_MODES = ['native', 'toolkit_assisted'];
const ASSIGNMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
const SESSION_HASH = /^[0-9a-f]{16}$/;
const JOURNAL_FILE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,59})--([0-9a-f]{16})\.json$/;
const PR_STATES = ['OPEN', 'DRAFT', 'MERGED', 'CLOSED'];
const CHECK_STATES = ['GREEN', 'PENDING', 'RED', 'UNKNOWN'];
const UAT_STATES = ['NOT_REQUIRED', 'PENDING', 'PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED', 'UAT_FULL_REQUIRED'];
const REVIEW_STATES = ['NOT_STARTED', 'IN_REVIEW', 'PASSED', 'NOT_PASSED'];
const REVIEW_VERDICTS = ['PASSED', 'NOT_PASSED'];
const EFFECT_KINDS = ['attach', 'reparent', 'reorder', 'replace_block', 'post_index_comment', 'replace_pr_nav', 'set_parent_state', 'post_parent_repair'];
const EFFECT_STATES = ['IN_FLIGHT', 'DONE', 'UNKNOWN'];
const HEAD_BOUND_UAT = ['PASSED', 'UAT_RETAINED', 'UAT_PARTIAL_REQUIRED'];
const DECIDED_REVIEW = ['PASSED', 'NOT_PASSED'];
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function check(errors, condition, message) { if (!condition) errors.push(message); }
const SHAPES = {
  child: { all: ['schema', 'repository', 'issue', 'revision', 'fence', 'lifecycle', 'completed_at', 'release', 'gate', 'candidate', 'pr', 'uat', 'review', 'blockers', 'next_action', 'pending_effects', 'journals_seen', 'private', 'volatile'], optional: ['volatile', 'journals_seen', 'completed_at'] },
  parent: { all: ['schema', 'repository', 'parent_issue', 'revision', 'fence', 'release_plan', 'outcomes', 'pending_effects', 'attention', 'private', 'volatile'], optional: ['volatile', 'attention'] },
  finding: { all: ['id', 'source', 'code', 'issue', 'head', 'state', 'first_seen', 'changed_at', 'diagnostics'], optional: ['diagnostics'] },
  fence: { all: ['epoch', 'holder_prefix', 'holder_session'] },
  effect: { all: ['intent_id', 'kind', 'target', 'state'] },
  outcome: { all: ['issue', 'label', 'name', 'description', 'class', 'parent', 'order', 'lane', 'owner_prefix'], optional: ['label', 'name', 'description', 'lane', 'owner_prefix'] },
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
  }
}
function validateCommon(errors, doc, schema) {
  check(errors, isObject(doc), 'document must be an object');
  if (!isObject(doc)) return false;
  checkShape(errors, doc, schema === SCHEMA.parent ? 'parent' : 'child', 'document');
  screenSecrets(errors, doc, 'document');
  check(errors, doc.schema === schema, `schema must be ${schema}`);
  check(errors, REPO.test(String(doc.repository || '')), 'repository must be owner/name');
  check(errors, isInt(doc.revision), 'revision must be a whole number');
  validateFence(errors, doc.fence);
  validateEffects(errors, doc.pending_effects);
  check(errors, isObject(doc.private), 'private must be an object');
  check(errors, optional(doc.volatile, isObject), 'volatile must be an object');
  return true;
}
function validateChild(doc) {
  const errors = [];
  if (validateCommon(errors, doc, SCHEMA.child)) {
    check(errors, isInt(doc.issue, 1), 'issue must be an issue number');
    check(errors, LIFECYCLES.includes(doc.lifecycle), `lifecycle must be one of ${LIFECYCLES.join(', ')}`);
    check(errors, optional(doc.release, isText), 'release must be text or null');
    check(errors, optional(doc.completed_at, value => isText(value) && !Number.isNaN(Date.parse(value))), 'completed_at must be a date and time or null');
    const gate = doc.gate;
    check(errors, isObject(gate), 'gate must be an object');
    if (isObject(gate)) {
      checkShape(errors, gate, 'gate', 'gate');
      checkShape(errors, gate.route, 'route', 'gate.route');
      check(errors, optional(gate.role, value => GATE_ROLES.includes(value)), 'gate.role must be G0, G1, G2 or null');
      check(errors, optional(gate.state, value => GATE_STATES.includes(value)), `gate.state must be one of ${GATE_STATES.join(', ')} or null`);
      check(errors, optional(gate.session_id, isText), 'gate.session_id must be text or null');
      check(errors, optional(gate.assignment, value => isObject(value) && ASSIGNMENT_ID.test(String(value.id)) && GATE_ROLES.includes(value.role)),
        'gate.assignment must hold an assignment id and its role (G0, G1 or G2), or be null');
      checkShape(errors, gate.assignment, 'assignment', 'gate.assignment');
      check(errors, gate.state !== 'ASSIGNED' || isObject(gate.assignment), 'gate.state ASSIGNED needs gate.assignment');
      check(errors, optional(gate.route, value => isObject(value) && optional(value.model, isText) && optional(value.effort, isText)
        && optional(value.read_back, v => typeof v === 'boolean')), 'gate.route must hold model, effort and read_back');
      check(errors, Array.isArray(gate.returns), 'gate.returns must be a list');
      const ids = new Set();
      for (const [index, entry] of (Array.isArray(gate.returns) ? gate.returns : []).entries()) {
        check(errors, isObject(entry) && isText(entry.return_id), `gate.returns[${index}].return_id is required`);
        checkShape(errors, entry, 'return', `gate.returns[${index}]`);
        check(errors, !ids.has(entry?.return_id), `gate.returns[${index}].return_id is repeated`);
        ids.add(entry?.return_id);
        check(errors, optional(entry?.verdict, value => VERDICTS.includes(value)), `gate.returns[${index}].verdict must be ACCEPT, REOPEN, WAITING_OWNER or null`);
        check(errors, typeof entry?.consumed === 'boolean', `gate.returns[${index}].consumed must be true or false`);
        check(errors, isInt(entry?.epoch), `gate.returns[${index}].epoch must be a whole number`);
        check(errors, entry?.assignment === undefined || ASSIGNMENT_ID.test(String(entry.assignment)), `gate.returns[${index}].assignment must be an assignment id`);
        check(errors, entry?.at_head === undefined || optional(entry.at_head, isSha), `gate.returns[${index}].at_head must be a full 40-character SHA or null`);
        check(errors, entry?.mode === undefined || RETURN_MODES.includes(entry.mode), `gate.returns[${index}].mode must be native or toolkit_assisted`);
      }
    }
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
    const review = doc.review;
    check(errors, isObject(review) && optional(review.state, value => REVIEW_STATES.includes(value)) && Array.isArray(review.verdicts), 'review must hold state and verdicts');
    checkShape(errors, review, 'review', 'review');
    check(errors, !isObject(review) || !DECIDED_REVIEW.includes(review.state) || (Array.isArray(review.verdicts) && review.verdicts.length > 0), `review.state ${review?.state} needs at least one verdict with its head`);
    for (const [index, verdict] of (Array.isArray(review?.verdicts) ? review.verdicts : []).entries()) {
      checkShape(errors, verdict, 'verdict', `review.verdicts[${index}]`);
      check(errors, isObject(verdict) && isText(verdict.reviewer) && isSha(verdict.head) && REVIEW_VERDICTS.includes(verdict.verdict), `review.verdicts[${index}] needs reviewer, full head SHA and PASSED or NOT_PASSED`);
    }
    check(errors, Array.isArray(doc.blockers) && doc.blockers.every(isText), 'blockers must be a list of text');
    check(errors, isText(doc.next_action), 'next_action must be exactly one non-empty action');
    check(errors, doc.journals_seen === undefined || (isObject(doc.journals_seen)
      && Object.entries(doc.journals_seen).every(([name, blob]) => JOURNAL_FILE.test(name) && isSha(blob))), 'journals_seen must map journal file names to blob SHAs');
  }
  return errors;
}
function assertValid(kind, doc) {
  const errors = kind === 'parent' ? validateParent(doc) : kind === 'journal' ? validateJournal(doc) : validateChild(doc);
  if (errors.length) throw new ProgrammeError('STATE_INVALID', `The ${kind} state document is invalid: ${errors[0]}`, { errors });
  return doc;
}
function lifecycleForClass(cls) {
  if (cls === 'COMPLETED') return 'DONE';
  if (cls === 'RETIRED') return 'RETIRED';
  return 'PLANNED';
}
function newChild({ repository, outcome }) {
  const lifecycle = lifecycleForClass(outcome.class);
  return {
    schema: SCHEMA.child, repository, issue: outcome.issue, revision: 0,
    fence: { epoch: 0, holder_prefix: null, holder_session: null },
    lifecycle, release: null,
    gate: { role: null, state: null, session_id: null, route: null, returns: [] },
    candidate: { branch: null, head: null, tree: null, base: null },
    pr: { number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } },
    uat: { state: null, at_head: null },
    review: { state: null, verdicts: [] },
    blockers: [],
    next_action: lifecycle === 'DONE' ? 'None: completed' : lifecycle === 'RETIRED' ? 'None: retired' : 'Controller: admit and plan this outcome',
    pending_effects: [],
    private: {},
  };
}
const SESSION_ID_SHAPE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const HOST_LIKE = /\b[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.[A-Za-z]{2,}\b/;
const PUBLIC_SHAPES = Object.freeze({
  parent: { all: SHAPES.parent.all.filter(key => key !== 'private'), optional: SHAPES.parent.optional },
  child: { all: SHAPES.child.all.filter(key => key !== 'private'), optional: SHAPES.child.optional },
  fence: { all: ['epoch', 'holder_prefix', 'holder_session_hash'] },
  gate: { all: ['role', 'state', 'session_hash', 'assignment', 'returns'], optional: ['assignment'] },
  volatile: { all: ['written_at', 'toolkit'], optional: ['written_at', 'toolkit'] },
});
function stateInvalid(what, errors) {
  return new ProgrammeError('STATE_INVALID', `${what} is not public-safe: ${errors[0]}`, { errors });
}
function freeTextFields(kind, doc) {
  if (kind === 'parent') {
    return [['release_plan.record', doc.release_plan?.record],
      ...(Array.isArray(doc.outcomes) ? doc.outcomes : []).flatMap((outcome, index) => ['label', 'name', 'description', 'lane'].map(field => [`outcomes[${index}].${field}`, outcome?.[field]]))];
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

module.exports = Object.freeze({ assertValid, newChild, validateChild, validatePublic });
