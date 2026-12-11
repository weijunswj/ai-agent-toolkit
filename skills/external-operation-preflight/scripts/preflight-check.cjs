#!/usr/bin/env node
'use strict';

// Preflight check for one live change on an outside system (a hosting provider, database, bucket,
// deployment platform or any other external service). It reads one JSON operation plan and returns
// ALLOW, ALLOW_WITH_NOTICE or HOLD with typed reasons. The controller runs it before asking the
// owner to approve; the approval names the plan hash it prints, and a changed plan goes back to
// planning.
//
// Read-only and offline: it never calls a provider, reads no credentials and writes nothing. It
// checks what the plan says, so every environment value in the plan must come from the provider's
// own read-back, never from a name or label. It fails closed: a missing, unknown or malformed field
// that could restrict the change holds the plan instead of being read as "no restriction".
//
// After the change it also checks the operation report (references/operation-report.md) against the
// approved plan: every route tried, in order, so a fallback that worked never hides a failed route.
//
// Usage: node preflight-check.cjs <plan.json> [--now <time>]
//        node preflight-check.cjs --stdin [--now <time>]
//        node preflight-check.cjs --report <report.json> --plan <plan.json> [--now <time>]
// --now takes YYYY-MM-DD or a full UTC time, YYYY-MM-DDTHH:MM:SSZ. A date alone is 00:00 UTC, so a
// record dated later that day counts as after the check: give the full time to check it the same day.
// Exit codes: 0 ALLOW, ALLOW_WITH_NOTICE, ACCEPT or ACCEPT_WITH_NOTICE; 2 HOLD or REFUSE; 1 usage error.

const crypto = require('node:crypto');
const fs = require('node:fs');

const PLAN_SCHEMA = 'toolkit.external-operation-plan.v1';
const RESULT_SCHEMA = 'toolkit.external-operation-preflight.v1';
const REPORT_SCHEMA = 'toolkit.external-operation-report.v1';
const REPORT_RESULT_SCHEMA = 'toolkit.external-operation-report-check.v1';

const ROUTES = Object.freeze(['connector', 'mcp', 'api', 'cli', 'ssh', 'browser', 'computer_use']);
const ROUTE_OUTCOMES = Object.freeze(['selected', 'failed_before_effect', 'failed_after_effect', 'outcome_unknown']);
const TRIGGERS = Object.freeze(['NONE', 'MANUAL', 'AUTO_ON_MERGE', 'AUTO_ON_BRANCH_UPDATE', 'UNKNOWN']);
const AUTO_TRIGGERS = Object.freeze(['AUTO_ON_MERGE', 'AUTO_ON_BRANCH_UPDATE']);
const DOWNSTREAM_FLAGS = Object.freeze(['deployment_approved', 'pause_read_back', 'evidence_freeze', 'freeze_end_approved']);
const ACCESS = Object.freeze(['read', 'write']);
const EFFECTS = Object.freeze(['allow', 'deny']);
// Environment names are split into words (prod-eu is prod and eu). A name with any of these words is
// always temporary: it needs cleanup, whatever the plan says.
const TEMPORARY_WORDS = Object.freeze(['test', 'testing', 'preview', 'restore', 'drill']);
// A name is non-production only when it has one of these words and no production word. Every other
// name, including an unknown one such as main or prd, counts as production.
const NON_PRODUCTION_WORDS = Object.freeze([
  'alpha', 'beta', 'staging', 'stage', 'dev', 'development', 'test', 'testing', 'qa', 'uat', 'sandbox',
  'preview', 'restore', 'drill', 'local'
]);
const PRODUCTION_WORDS = Object.freeze(['production', 'prod', 'prd', 'live']);
// Production actions that cannot change stored data. Every other production action, including a
// deploy or merge that may run migrations, needs backup evidence.
const NO_DATA_ACTIONS = Object.freeze(['restart', 'pause_trigger', 'resume_trigger']);
// The backup evidence ladder from references/backup-and-recovery.md, lowest first.
const BACKUP_LEVELS = Object.freeze([
  'configured', 'local_copy', 'uploaded', 'retrievable', 'database_recoverable', 'fully_recoverable'
]);
const MIN_BACKUP_LEVEL = 'retrievable';
// Production actions that put a new revision live (references/release-uat.md). Each needs a passed
// agent and owner UAT on a test app at the same revision, or the owner's typed waiver. create and
// restore count: they can start code that is not live (a new app at a commit, an older snapshot).
const REVISION_ACTIONS = Object.freeze(['deploy', 'promote', 'release', 'publish', 'activate', 'upgrade', 'migrate', 'create', 'restore']);
// Every other action a production plan may name; none of them starts code that is not already live.
// The list is closed: an unlisted action holds. A rollback counts as a new revision unless
// operation.revision marks the last live one.
const OTHER_PRODUCTION_ACTIONS = Object.freeze([
  'rollback', 'restart', 'pause_trigger', 'resume_trigger', 'merge', 'push', 'bind', 'rename', 'delete', 'resize', 'env_change', 'deactivate'
]);
// The only new-revision actions that may start no code at all, so the only ones the owner may waive
// with no operation.revision. Every other waiver names the revision it covers.
const NO_REVISION_WAIVABLE = Object.freeze(['create', 'restore']);
// Actions that can move live traffic onto an app at another revision (a blue/green switch). On
// production they count as a new revision unless operation.revision marks the last live one.
const TRAFFIC_ACTIONS = Object.freeze(['bind', 'rename']);
// The only kinds a traffic action may move with no UAT: stores that serve no traffic. Matched
// exactly; any other, look-alike or missing kind counts as serving.
const DATA_STORE_KINDS = Object.freeze(['database', 'volume', 'bucket', 'cache', 'queue']);
// Who can open a test app, and what data it may hold.
const ACCESS_LIMITS = Object.freeze(['platform_auth', 'ip_allowlist', 'private_network']);
const DATA_RULES = Object.freeze(['synthetic', 'schema_only', 'live_copy']);
const SOURCE_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const ARTEFACT_ID = /^[a-z][a-z0-9_.-]*:\S+$/;
// An artefact must name one exact build. Images are named by digest; these names move between builds.
const IMAGE_KINDS = Object.freeze(['image', 'container', 'oci', 'docker']);
const IMAGE_DIGEST = /(?:^|@)sha256:[0-9a-f]{64}$/;
const MOVING_NAMES = Object.freeze([
  'latest', 'next', 'main', 'master', 'stable', 'edge', 'nightly', 'canary', 'dev', 'beta', 'staging', 'production', 'prod', 'current', 'head'
]);
// A branch ref always moves, whatever its name.
const BRANCH_REF = /refs\/heads\//i;
// An artefact names one exact build only when it ends in a sha256 digest or a full commit SHA; any
// other name (a version tag, build number or package version) is the registry's word for a build.
const EXACT_BUILD = /(?:^|[@:/])(?:sha256:[0-9a-f]{64}|[0-9a-f]{40}(?:[0-9a-f]{24})?)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// One attempt in the operation report. Fields are closed, so a failure reason is a class from a
// list, never free text that could carry a secret or a private value.
const ATTEMPT_OUTCOMES = Object.freeze(['succeeded', 'failed_before_effect', 'failed_after_effect', 'outcome_unknown']);
const FAILURE_CLASSES = Object.freeze(['auth', 'network', 'not_found', 'permission', 'rate_limit', 'timeout', 'tool_error', 'other']);
const ATTEMPT_EFFECTS = Object.freeze(['none', 'some', 'unknown']);
// The effects each outcome can have: a success may have changed nothing (already in place).
const OUTCOME_EFFECTS = Object.freeze({
  succeeded: ['none', 'some'], failed_before_effect: ['none'], failed_after_effect: ['some'], outcome_unknown: ['unknown']
});
const ATTEMPT_KEYS = Object.freeze(['route', 'outcome', 'failure_class', 'effect', 'fallback_used', 'needs_repair']);
const REPORT_KEYS = Object.freeze(['schema', 'plan_sha256', 'transport_attempts', 'notice_given']);

const REASONS = Object.freeze({
  PLAN_INVALID: 'PLAN_INVALID',
  SECRET_IN_PLAN: 'SECRET_IN_PLAN',
  RESOURCE_IDENTITY_MISMATCH: 'RESOURCE_IDENTITY_MISMATCH',
  TEMPORARY_RESOURCE_INCOMPLETE: 'TEMPORARY_RESOURCE_INCOMPLETE',
  RESOURCE_AUTHORITY_PROJECTION_CONFLICT: 'RESOURCE_AUTHORITY_PROJECTION_CONFLICT',
  NOT_AUTHORISED: 'NOT_AUTHORISED',
  DOWNSTREAM_EFFECT_COUPLING_UNRESOLVED: 'DOWNSTREAM_EFFECT_COUPLING_UNRESOLVED',
  DEFER_MERGE: 'DEFER_MERGE',
  EVIDENCE_FREEZE_ACTIVE: 'EVIDENCE_FREEZE_ACTIVE',
  ROLLBACK_EVIDENCE_MISSING: 'ROLLBACK_EVIDENCE_MISSING',
  BACKUP_EVIDENCE_MISSING: 'BACKUP_EVIDENCE_MISSING',
  ROUTE_FALLBACK_REFUSED: 'ROUTE_FALLBACK_REFUSED',
  PRIOR_ATTEMPT_AMBIGUOUS: 'PRIOR_ATTEMPT_AMBIGUOUS',
  RELEASE_UAT_MISSING: 'RELEASE_UAT_MISSING',
  RELEASE_UAT_STALE: 'RELEASE_UAT_STALE',
  TEST_APP_UNGUARDED: 'TEST_APP_UNGUARDED',
  TRANSPORT_ATTEMPTS_MISSING: 'TRANSPORT_ATTEMPTS_MISSING',
  TRANSPORT_FAILURE_HIDDEN: 'TRANSPORT_FAILURE_HIDDEN'
});

// Secrets never enter a plan: only names and references. These shapes refuse the whole plan.
const SECRET_PATTERNS = Object.freeze([
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/i,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /BEGIN [A-Z ]*PRIVATE KEY/,
  /:\/\/[^/\s:@]+:[^/\s@]+@/
]);
// Matches snake_case, kebab-case and camelCase key names that hold a secret.
const SECRET_KEY_NAME = /(?:password|passwd|passphrase|secret|token|api_?key|apikey|private_?key|credential)s?$/i;
// A reference is a key name in the toolkit-env shape: upper case, at least three parts.
const KEY_REFERENCE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){2,}$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function envName(value) {
  return text(value).toLowerCase();
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function planHash(plan) {
  return crypto.createHash('sha256').update(canonicalJson(plan)).digest('hex');
}

function findSecrets(value, trail, found) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => findSecrets(item, `${trail}[${index}]`, found));
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      const where = trail ? `${trail}.${key}` : key;
      if (SECRET_PATTERNS.some((pattern) => pattern.test(key))) {
        found.push(trail || '(top level key)');
        continue;
      }
      // A key named like a secret may only hold a key-name reference such as COOLIFY_ALPHA_TOKEN.
      if (SECRET_KEY_NAME.test(key) &&
          (typeof item === 'number' || (typeof item === 'string' && item !== '' && !KEY_REFERENCE.test(item)))) {
        found.push(where);
        continue;
      }
      findSecrets(item, where, found);
    }
  } else if (typeof value === 'string' && SECRET_PATTERNS.some((pattern) => pattern.test(value))) {
    found.push(trail || '(top level)');
  }
  return found;
}

// A real calendar date (YYYY-MM-DD, optional time); 2026-02-30 is refused.
function parseDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text(value));
  if (!match) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (day.getUTCFullYear() !== Number(match[1]) || day.getUTCMonth() !== Number(match[2]) - 1 || day.getUTCDate() !== Number(match[3])) {
    return null;
  }
  return time;
}

function hold(reasons, code, detail) {
  reasons.push({ code, detail });
}

function environmentWords(environment) {
  return envName(environment).split(/[^a-z0-9]+/).filter(Boolean);
}

function isProduction(environment) {
  const words = environmentWords(environment);
  if (words.some((word) => PRODUCTION_WORDS.includes(word))) return true;
  return !words.some((word) => NON_PRODUCTION_WORDS.includes(word));
}

function isTemporaryEnvironment(environment) {
  return environmentWords(environment).some((word) => TEMPORARY_WORDS.includes(word));
}

function validateShape(plan) {
  const problems = [];
  if (!isObject(plan)) return ['the plan must be a JSON object'];
  if (plan.schema !== PLAN_SCHEMA) problems.push(`schema must be ${PLAN_SCHEMA}`);
  const op = plan.operation;
  if (!isObject(op)) problems.push('operation is required');
  else {
    if (!text(op.action)) problems.push('operation.action is required');
    if (!envName(op.environment)) problems.push('operation.environment is required (one environment name)');
    if (!Array.isArray(op.targets) || op.targets.length === 0) problems.push('operation.targets must name at least one target id');
  }
  for (const key of ['targets', 'resources', 'bindings', 'authority']) {
    if (!Array.isArray(plan[key])) problems.push(`${key} must be a list`);
  }
  for (const key of ['exceptions', 'routes']) {
    if (plan[key] !== undefined && !Array.isArray(plan[key])) problems.push(`${key} must be a list when present`);
  }
  if (!isObject(plan.downstream)) {
    problems.push('downstream is required: state what this action sets off (trigger NONE when nothing)');
  }
  if (problems.length) return problems;

  const ids = new Set();
  for (const [index, item] of [...plan.targets, ...plan.resources].entries()) {
    if (!isObject(item) || !text(item.id)) {
      problems.push(`target or resource ${index + 1} needs an id`);
      continue;
    }
    if (ids.has(item.id)) problems.push(`target or resource ${index + 1}: its id is used twice`);
    ids.add(item.id);
    if (!envName(item.provider_environment)) problems.push(`${item.id}: provider_environment (read back from the provider) is required`);
    if (typeof item.temporary !== 'boolean') problems.push(`${item.id}: temporary must be true or false`);
  }
  for (const target of plan.targets) {
    if (isObject(target) && !envName(target.environment)) problems.push(`${target.id}: environment is required`);
    if (isObject(target) && target.test_app !== undefined && typeof target.test_app !== 'boolean') {
      problems.push(`${target.id}: test_app must be true or false`);
    }
  }
  for (const resource of plan.resources) {
    if (isObject(resource) && !envName(resource.name_environment)) problems.push(`${resource.id}: name_environment is required`);
  }
  if (problems.length) return problems;

  const targetIds = new Set(plan.targets.map((target) => target.id));
  op.targets.forEach((id, index) => {
    if (!targetIds.has(id)) problems.push(`operation.targets entry ${index + 1} is not a declared target`);
  });
  if (op.actions !== undefined) {
    if (!Array.isArray(op.actions) || op.actions.length === 0) {
      problems.push('operation.actions must list at least one action when present');
    } else {
      op.actions.forEach((action, index) => {
        if (!isObject(action) || !text(action.resource) || !text(action.action)) {
          problems.push(`operation.actions entry ${index + 1} needs resource and action`);
        } else if (!ids.has(action.resource)) {
          problems.push(`operation.actions entry ${index + 1} names an undeclared target or resource`);
        }
      });
    }
  }
  const resourceIds = new Set(plan.resources.map((resource) => resource.id));
  plan.bindings.forEach((binding, index) => {
    if (!isObject(binding) || !targetIds.has(binding.target) || !resourceIds.has(binding.resource)) {
      problems.push(`binding ${index + 1} must name a declared target and resource`);
    } else if (!ACCESS.includes(binding.access)) {
      problems.push(`binding ${index + 1}: access must be one of ${ACCESS.join(', ')}`);
    }
  });
  plan.authority.forEach((entry, index) => {
    if (!isObject(entry) || !text(entry.resource) || !text(entry.action) || !envName(entry.scope) || !EFFECTS.includes(entry.effect)) {
      problems.push(`authority entry ${index + 1} needs resource, action, scope and effect (allow or deny)`);
    }
  });
  (plan.exceptions || []).forEach((exception, index) => {
    const strings = (list) => Array.isArray(list) && list.length > 0 && list.every((item) => typeof item === 'string' && item.trim());
    if (!isObject(exception) || !strings(exception.resources) || !strings(exception.environments)) {
      problems.push(`exception ${index + 1} needs resources and environments lists, a reason and an end date`);
    }
  });

  const downstream = plan.downstream;
  if (!TRIGGERS.includes(downstream.trigger)) problems.push(`downstream.trigger must be one of ${TRIGGERS.join(', ')}`);
  for (const flag of DOWNSTREAM_FLAGS) {
    const value = downstream[flag];
    if (AUTO_TRIGGERS.includes(downstream.trigger) && typeof value !== 'boolean') {
      problems.push(`downstream.${flag} must be true or false for an automatic trigger`);
    } else if (value !== undefined && typeof value !== 'boolean') {
      problems.push(`downstream.${flag} must be true or false`);
    }
  }

  (plan.routes || []).forEach((route, index) => {
    if (!isObject(route) || !ROUTES.includes(route.route) || !ROUTE_OUTCOMES.includes(route.outcome)) {
      problems.push(`route ${index + 1} needs route (${ROUTES.join(', ')}) and outcome (${ROUTE_OUTCOMES.join(', ')})`);
    } else if (route.pre_approved !== undefined && typeof route.pre_approved !== 'boolean') {
      problems.push(`route ${index + 1}: pre_approved must be true or false`);
    }
  });

  if (op.rollback !== undefined && !isObject(op.rollback)) problems.push('operation.rollback must be an object when present');
  if (op.backup_evidence !== undefined && !isObject(op.backup_evidence)) {
    problems.push('operation.backup_evidence must be an object when present');
  }
  problems.push(...revisionProblems(op.revision));
  for (const key of ['release_uat', 'uat_waiver']) {
    if (op[key] !== undefined && !isObject(op[key])) problems.push(`operation.${key} must be an object when present`);
  }
  if (op.release_uat !== undefined && op.uat_waiver !== undefined) {
    problems.push('give operation.release_uat or operation.uat_waiver, not both');
  }
  return problems;
}

// operation.revision: the exact source commit and built artefact this action puts live. A null
// artefact is allowed only when the platform rebuilds from source (rebuilds_from_source: true).
function revisionProblems(revision) {
  if (revision === undefined) return [];
  if (!isObject(revision)) return ['operation.revision must be an object when present'];
  const problems = [];
  if (typeof revision.source_sha !== 'string' || !SOURCE_SHA.test(revision.source_sha)) {
    problems.push('operation.revision.source_sha must be a full lower-case commit SHA');
  }
  for (const flag of ['rebuilds_from_source', 'last_live']) {
    if (revision[flag] !== undefined && typeof revision[flag] !== 'boolean') problems.push(`operation.revision.${flag} must be true or false`);
  }
  if (revision.artefact === null) {
    if (revision.rebuilds_from_source !== true) {
      problems.push('operation.revision.artefact may be null only with rebuilds_from_source: true');
    }
  } else if (typeof revision.artefact !== 'string' || !ARTEFACT_ID.test(revision.artefact)) {
    problems.push('operation.revision.artefact must be <kind>:<id>, or null with rebuilds_from_source: true');
  } else if (movingArtefact(revision.artefact)) {
    problems.push('operation.revision.artefact must name one exact build: an image by its sha256 digest, and never a moving name such as latest or a refs/heads/ branch');
  }
  return problems;
}

function movingArtefact(artefact) {
  const split = artefact.indexOf(':');
  const kind = artefact.slice(0, split);
  const id = artefact.slice(split + 1);
  if (IMAGE_KINDS.includes(kind) && !IMAGE_DIGEST.test(id)) return true;
  if (BRANCH_REF.test(id)) return true;
  return MOVING_NAMES.includes(id.split(/[:@/]/).pop().toLowerCase());
}

// A live artefact named by neither digest nor commit SHA allows, but the owner sees a notice and
// the agent reads back that live runs the very build UAT passed (or the waiver named, or the last
// live build). A traffic move reads it back first too, the only point that can stop the move.
function exactBuildCheck(revision, notices, result, build, trafficMove) {
  if (revision.artefact === null || EXACT_BUILD.test(revision.artefact.slice(revision.artefact.indexOf(':') + 1))) return;
  notices.push(`artefact ${revision.artefact} has no digest or full commit SHA, so the same name could later mean another build; read back that live runs ${build}`);
  if (trafficMove) {
    result.required_read_back.push(`before the action: read back from the provider the digest or commit of the build the app receiving the traffic runs; it must be ${build} as ${revision.artefact}, else stop and do not move the traffic`);
  }
  result.required_read_back.push(`after the action: read back from the provider the digest or commit of the build live runs; it must be ${build} as ${revision.artefact}`);
}

// The kind of the target or resource an action names, when it is exactly a data-store kind.
function dataStore(plan, id) {
  const item = [...plan.targets, ...plan.resources].find((entry) => entry.id === id);
  return typeof item.kind === 'string' && DATA_STORE_KINDS.includes(item.kind);
}

function exceptionCovers(exception, resourceId, environment, now) {
  const end = parseDate(exception.end_date);
  return exception.resources.includes(resourceId) &&
    exception.environments.map(envName).includes(environment) &&
    Boolean(text(exception.reason)) &&
    end !== null && end >= now;
}

function environmentOf(plan, id) {
  const target = plan.targets.find((item) => item.id === id);
  if (target) return envName(target.environment);
  return envName(plan.resources.find((item) => item.id === id).provider_environment);
}

// Every action the operation takes: its own action on each target, plus any extra actions listed.
function requestedActions(plan) {
  const op = plan.operation;
  const requested = op.targets.map((id) => ({ resource: id, action: op.action }));
  for (const item of op.actions || []) {
    if (!requested.some((entry) => entry.resource === item.resource && entry.action === item.action)) {
      requested.push({ resource: item.resource, action: item.action });
    }
  }
  return requested;
}

function checkIdentity(plan, reasons, notices, now) {
  const opEnv = envName(plan.operation.environment);
  const targets = new Map(plan.targets.map((target) => [target.id, target]));
  const resources = new Map(plan.resources.map((resource) => [resource.id, resource]));

  for (const target of plan.targets) {
    if (envName(target.environment) !== envName(target.provider_environment)) {
      hold(reasons, REASONS.RESOURCE_IDENTITY_MISMATCH,
        `target ${target.id}: the plan says ${envName(target.environment)} but the provider says ${envName(target.provider_environment)}`);
    }
  }
  for (const resource of plan.resources) {
    if (envName(resource.name_environment) !== envName(resource.provider_environment)) {
      hold(reasons, REASONS.RESOURCE_IDENTITY_MISMATCH,
        `resource ${resource.id}: its name says ${envName(resource.name_environment)} but the provider says ${envName(resource.provider_environment)}`);
    }
  }
  // One operation changes one environment: every action's target or resource must be in it.
  for (const request of requestedActions(plan)) {
    const environment = environmentOf(plan, request.resource);
    if (environment !== opEnv) {
      hold(reasons, REASONS.RESOURCE_IDENTITY_MISMATCH,
        `${request.action} on ${request.resource} touches ${environment}, but the operation is bound to ${opEnv}`);
    }
  }
  // Every binding stays inside one environment unless an owner exception names the resource, the
  // environment, a reason and an end date that has not passed. A store writable from two
  // environments always has a binding that crosses, so this also refuses shared stores.
  for (const binding of plan.bindings) {
    const target = targets.get(binding.target);
    const resource = resources.get(binding.resource);
    const targetEnv = envName(target.environment);
    const resourceEnv = envName(resource.provider_environment);
    if (targetEnv === resourceEnv) continue;
    const exception = (plan.exceptions || []).find((item) => exceptionCovers(item, resource.id, targetEnv, now));
    if (exception) {
      notices.push(`owner exception: ${targetEnv} target ${target.id} uses ${resourceEnv} resource ${resource.id} until ${exception.end_date} (${text(exception.reason)})`);
    } else {
      hold(reasons, REASONS.RESOURCE_IDENTITY_MISMATCH,
        `${targetEnv} target ${target.id} is bound (${binding.access}) to ${resourceEnv} resource ${resource.id}`);
    }
  }
}

function checkTemporary(plan, reasons, now) {
  for (const item of [...plan.targets, ...plan.resources]) {
    const environment = envName(item.provider_environment);
    if (item.temporary !== true) {
      if (isTemporaryEnvironment(environment)) {
        hold(reasons, REASONS.TEMPORARY_RESOURCE_INCOMPLETE,
          `${item.id} is in the ${environment} environment, so it must be marked temporary with cleanup details`);
      }
      continue;
    }
    const missing = [];
    if (item.temporary_name !== true) missing.push('a temporary name');
    if (!text(item.data_rule)) missing.push('a data rule');
    if (!text(item.cleanup_owner)) missing.push('a cleanup owner');
    const end = parseDate(item.end_date);
    if (end === null) missing.push('an end date');
    else if (end < now) missing.push('an end date that has not passed');
    if (item.removal_read_back !== 'provider') missing.push('a provider read-back on removal');
    if (missing.length) {
      hold(reasons, REASONS.TEMPORARY_RESOURCE_INCOMPLETE, `temporary ${item.id} needs ${missing.join(', ')}`);
    }
  }
}

function checkAuthority(plan, reasons) {
  const scope = envName(plan.operation.environment);
  for (const request of requestedActions(plan)) {
    // Exact match only: anything not listed is refused.
    const matches = plan.authority.filter((entry) =>
      entry.resource === request.resource && entry.action === request.action && envName(entry.scope) === scope);
    const effects = new Set(matches.map((entry) => entry.effect));
    if (effects.size > 1) {
      hold(reasons, REASONS.RESOURCE_AUTHORITY_PROJECTION_CONFLICT,
        `authority entries both allow and deny ${request.action} on ${request.resource} in ${scope}`);
    } else if (!effects.has('allow')) {
      hold(reasons, REASONS.NOT_AUTHORISED, `no authority entry allows ${request.action} on ${request.resource} in ${scope}`);
    }
  }
}

function checkDownstream(plan, reasons, result) {
  const downstream = plan.downstream;
  const trigger = downstream.trigger;
  if (trigger === 'UNKNOWN') {
    hold(reasons, REASONS.DOWNSTREAM_EFFECT_COUPLING_UNRESOLVED, 'the downstream trigger is unknown; find out what this action sets off first');
    return;
  }
  if (trigger === 'NONE' || trigger === 'MANUAL') {
    result.outcome = 'NO_COUPLED_EFFECT';
    return;
  }
  // An automatic trigger: the action is also a deployment.
  if (downstream.deployment_approved) {
    if (downstream.evidence_freeze && !downstream.freeze_end_approved) {
      hold(reasons, REASONS.EVIDENCE_FREEZE_ACTIVE,
        'an evidence freeze is active and the approval does not say this deployment ends it');
      return;
    }
    result.outcome = 'MERGE_WITH_COUPLED_DEPLOYMENT_ACCEPTED';
    result.required_read_back.push('after the action: read back the running revision and health from the provider');
    if (downstream.evidence_freeze) result.required_read_back.push('record that this deployment ended the evidence freeze');
    return;
  }
  if (downstream.pause_read_back) {
    result.outcome = 'PAUSE_TRIGGER_THEN_MERGE';
    result.required_read_back.push('after the action: prove from the provider that no deployment ran');
    result.required_read_back.push('then restore the trigger, or keep the pause as its own recorded change, with before and after read-back');
    return;
  }
  hold(reasons, REASONS.DEFER_MERGE,
    `the ${trigger} trigger would deploy, and neither the deployment nor a read-back trigger pause is approved; hold the action`);
}

// Production changes need a way back and proof the data can be got back.
function checkRecovery(plan, reasons, result) {
  const op = plan.operation;
  const coupledDeploy = AUTO_TRIGGERS.includes(plan.downstream.trigger) && plan.downstream.deployment_approved;
  // Any production target or resource in the plan counts, including one reached through an owner exception.
  const touchesProduction = isProduction(op.environment) ||
    plan.targets.some((target) => isProduction(target.environment) || isProduction(target.provider_environment)) ||
    plan.resources.some((resource) => isProduction(resource.provider_environment) || isProduction(resource.name_environment));
  if (!touchesProduction) return;
  const rollback = op.rollback;
  if (!rollback || !text(rollback.plan) || envName(rollback.environment) !== envName(op.environment)) {
    hold(reasons, REASONS.ROLLBACK_EVIDENCE_MISSING,
      'a change that touches production needs operation.rollback with a plan and an environment equal to the operation\'s');
  }
  const actions = requestedActions(plan).map((request) => envName(request.action));
  const needsBackup = coupledDeploy || actions.some((action) => !NO_DATA_ACTIONS.includes(action));
  if (!needsBackup) return;
  const evidence = op.backup_evidence;
  const level = evidence ? BACKUP_LEVELS.indexOf(text(evidence.level)) : -1;
  if (level < BACKUP_LEVELS.indexOf(MIN_BACKUP_LEVEL) || !text(evidence.reference)) {
    hold(reasons, REASONS.BACKUP_EVIDENCE_MISSING,
      `a production change that can touch data needs operation.backup_evidence with a level of at least ${MIN_BACKUP_LEVEL} and a reference to the evidence`);
    return;
  }
  result.required_read_back.push('after the action: confirm the backup referenced in backup_evidence is still retrievable if the change must be undone');
}

// What a test app needs, in either plan: an access limit and a data rule from closed lists, and
// for a copy of live data the owner's OK for this run, outbound off and removal by the next day.
function testAppGuardProblems(app, now) {
  const missing = [];
  if (!ACCESS_LIMITS.includes(app.access_limit)) missing.push(`an access limit (${ACCESS_LIMITS.join(', ')})`);
  if (!DATA_RULES.includes(app.data_rule)) missing.push(`a data rule (${DATA_RULES.join(', ')})`);
  if (app.data_rule === 'live_copy') {
    if (!text(app.live_data_approval)) missing.push('the owner\'s OK for this run\'s live data copy (live_data_approval)');
    if (app.outbound_off !== true) missing.push('outbound_off: true');
    if (app.temporary !== true) missing.push('temporary: true');
    const end = parseDate(app.end_date);
    const lastDay = Math.floor(now / DAY_MS) * DAY_MS + 2 * DAY_MS;
    if (end === null || end >= lastDay) missing.push('an end date no later than the next day');
  }
  return missing;
}

function checkTestApps(plan, reasons, result, now) {
  const op = plan.operation;
  if (isObject(op.revision) && op.targets.some((id) => plan.targets.find((item) => item.id === id).test_app === true)) {
    result.required_read_back.push(`after the action: read back the test app's running revision from the provider; UAT counts only at ${revisionText(op.revision)}`);
  }
  for (const target of plan.targets) {
    if (target.test_app !== true) continue;
    const missing = testAppGuardProblems(target, now);
    if (isProduction(target.environment) || isProduction(target.provider_environment)) missing.unshift('an environment outside production');
    if (missing.length) hold(reasons, REASONS.TEST_APP_UNGUARDED, `test app ${target.id} needs ${missing.join(', ')}`);
  }
}

function revisionText(revision) {
  return `source ${revision.source_sha}` + (revision.artefact === null ? ' (rebuilt from source)' : ` and artefact ${revision.artefact}`);
}

function sameRevision(candidate, live) {
  if (candidate.source_sha !== live.source_sha) return 'source_sha';
  // A rebuild from source has no tested artefact to match; the source commit is the binding.
  if (live.artefact !== null && candidate.artefact !== live.artefact) return 'artefact';
  return '';
}

// A new revision going live on production needs the release UAT at that exact revision.
function checkReleaseUat(plan, reasons, notices, result, now) {
  const op = plan.operation;
  const live = isProduction(op.environment) || op.targets.some((id) => {
    const target = plan.targets.find((item) => item.id === id);
    return isProduction(target.environment) || isProduction(target.provider_environment);
  });
  if (!live) return;
  const requested = requestedActions(plan);
  const unlisted = requested.filter((request) => !REVISION_ACTIONS.includes(request.action) && !OTHER_PRODUCTION_ACTIONS.includes(request.action));
  if (unlisted.length) {
    for (const request of unlisted) {
      hold(reasons, REASONS.PLAN_INVALID,
        `${request.resource}: a production action must be one of ${[...REVISION_ACTIONS, ...OTHER_PRODUCTION_ACTIONS].join(', ')}`);
    }
    return;
  }
  const revision = op.revision;
  const coupled = AUTO_TRIGGERS.includes(plan.downstream.trigger) && plan.downstream.deployment_approved === true;
  const revisionVerb = requested.some((request) => REVISION_ACTIONS.includes(request.action));
  const rollback = requested.some((request) => request.action === 'rollback');
  const lastLive = isObject(revision) && revision.last_live === true;
  const trafficMove = requested.some((request) => TRAFFIC_ACTIONS.includes(request.action) && !dataStore(plan, request.resource));
  const newRevision = coupled || revisionVerb || (revision !== undefined && !lastLive) || ((rollback || trafficMove) && !lastLive);
  const readBack = (rev) => `after the action: read back the running revision from the provider; it must be ${revisionText(rev)}`;
  if (!newRevision) {
    if (lastLive && trafficMove) {
      // last_live is the plan's word: reading it back first is the only point that can stop the move.
      result.required_read_back.push(`before the action: read back the running revision of the app receiving the traffic from the provider; it must be ${revisionText(revision)}, else stop and do not move the traffic`);
      result.required_read_back.push(`after the action: read back the running revision of the app receiving the traffic from the provider; it must be ${revisionText(revision)}`);
    } else if (lastLive) result.required_read_back.push(readBack(revision));
    // A version tag still matches after it moves, so the last live build is read back by digest or commit.
    if (lastLive) exactBuildCheck(revision, notices, result, 'the last live build', trafficMove);
    return;
  }

  if (op.uat_waiver !== undefined) {
    const waiver = op.uat_waiver;
    const missing = [];
    if (waiver.granted_by !== 'owner') missing.push('granted_by: owner');
    if (!text(waiver.reason)) missing.push('a reason');
    if (!text(waiver.reference)) missing.push('a reference to where the owner typed it');
    const given = parseDate(waiver.recorded_at);
    if (given === null || given > now) missing.push('the date it was given (recorded_at), not after this check');
    if (isObject(revision)) {
      // A waiver covers one revision: a copy on a later commit or build is not the owner's waiver.
      if (!isObject(waiver.revision) || typeof waiver.revision.source_sha !== 'string' || sameRevision(waiver.revision, revision)) {
        missing.push('the revision it covers (revision equal to operation.revision)');
      }
    } else {
      const codeFree = !coupled && !rollback && !trafficMove &&
        requested.every((request) => !REVISION_ACTIONS.includes(request.action) || NO_REVISION_WAIVABLE.includes(request.action));
      if (!codeFree) missing.push('operation.revision, so the waiver names the revision it covers');
      else if (waiver.revision !== undefined) missing.push('no revision, since operation.revision names none');
      // Nothing else ties a no-revision waiver to this emergency, so it must be recent.
      else if (given !== null && given < now - DAY_MS) missing.push('a waiver from this emergency, not an older one (recorded_at at most one day before this check)');
    }
    if (missing.length) {
      hold(reasons, REASONS.RELEASE_UAT_MISSING, `the release UAT waiver needs ${missing.join(', ')}`);
      return;
    }
    notices.push(`owner waiver: this new revision goes live with no test-app UAT (${text(waiver.reason)}; ${text(waiver.reference)})`);
    if (isObject(revision)) {
      result.required_read_back.push(readBack(revision));
      exactBuildCheck(revision, notices, result, 'the build the waiver names', false);
    }
    return;
  }
  const uat = op.release_uat;
  if (uat === undefined) {
    let detail = 'a new revision on production needs release_uat: a passed agent and owner UAT on a test app at this exact revision';
    if (coupled) {
      detail = 'this action deploys a new revision to production; pause the trigger and promote the tested artefact as its own plan, or add release_uat from a passed test-app UAT at this revision';
    } else if (trafficMove && !revisionVerb && !rollback && revision === undefined) {
      detail = 'a bind or rename on production can move live traffic onto an app at another revision; give operation.revision with last_live: true when the receiving app runs the last live revision, or release_uat at the revision going live';
    }
    hold(reasons, REASONS.RELEASE_UAT_MISSING, detail);
    return;
  }
  if (!isObject(revision)) {
    hold(reasons, REASONS.RELEASE_UAT_MISSING, 'release_uat needs operation.revision: the source SHA and artefact going live');
    return;
  }
  const missing = [];
  const stale = [];
  const compare = (label, candidate) => {
    if (!isObject(candidate) || typeof candidate.source_sha !== 'string' || !SOURCE_SHA.test(candidate.source_sha)) {
      missing.push(`${label}.revision`);
      return;
    }
    const differs = sameRevision(candidate, revision);
    if (differs) stale.push(`${label} ${differs}`);
  };
  if (typeof uat.test_app_plan_sha256 !== 'string' || !SHA256.test(uat.test_app_plan_sha256)) {
    missing.push('test_app_plan_sha256 (the hash of the test-app plan the checker allowed)');
  }
  const app = uat.test_app;
  let guards = [];
  if (!isObject(app)) missing.push('test_app');
  else {
    if (!text(app.id)) missing.push('test_app.id');
    else if ([...plan.targets, ...plan.resources].some((item) => item.id === app.id)) {
      missing.push('a test app id that is not a target or resource of the live plan');
    }
    if (!envName(app.environment) || envName(app.environment) !== envName(app.provider_environment)) {
      missing.push('test_app environment equal to its provider read-back');
    } else if (isProduction(app.environment)) missing.push('a test app outside production');
    if (typeof app.temporary !== 'boolean') missing.push('test_app.temporary (true or false)');
    guards = testAppGuardProblems(app, now);
    compare('test_app', app.revision);
  }
  for (const [label, part, extra] of [['agent_uat', uat.agent_uat, 'checklist'], ['owner_uat', uat.owner_uat, 'reference']]) {
    if (!isObject(part)) {
      missing.push(label);
      continue;
    }
    if (part.result !== 'passed') missing.push(`${label}.result: passed`);
    if (!text(part[extra])) missing.push(`${label}.${extra}`);
    if (label === 'owner_uat') {
      const given = parseDate(part.recorded_at);
      if (given === null || given > now) missing.push('owner_uat.recorded_at, not after this check');
    }
    compare(label, part.revision);
  }
  if (missing.length) hold(reasons, REASONS.RELEASE_UAT_MISSING, `release_uat needs ${missing.join(', ')}`);
  if (guards.length) hold(reasons, REASONS.TEST_APP_UNGUARDED, `test app ${text(app.id)} needs ${guards.join(', ')}`);
  if (stale.length) {
    hold(reasons, REASONS.RELEASE_UAT_STALE,
      `UAT ran at another revision (${stale.join(', ')}); run the test app and UAT again at the revision going live`);
  }
  if (missing.length || guards.length || stale.length) return;
  result.required_read_back.push(readBack(revision));
  exactBuildCheck(revision, notices, result, 'the build UAT passed', false);
  if (revision.artefact === null) {
    notices.push(`live is rebuilt from source ${revision.source_sha}, not the tested artefact; read back that the rebuild came from that commit`);
  }
  if (app.temporary === true) {
    result.required_read_back.push(`after the owner's UAT result: remove test app ${text(app.id)} and read back from the provider that it is gone`);
  }
}

function checkRoutes(plan, reasons, notices) {
  const routes = plan.routes || [];
  if (routes.length === 0) return;
  const selected = routes.filter((route) => route.outcome === 'selected');
  if (selected.length !== 1 || routes[routes.length - 1].outcome !== 'selected') {
    hold(reasons, REASONS.PLAN_INVALID, 'routes must end with exactly one selected route');
    return;
  }
  const unclear = routes.filter((route) => route.outcome === 'failed_after_effect' || route.outcome === 'outcome_unknown');
  if (unclear.length) {
    hold(reasons, REASONS.PRIOR_ATTEMPT_AMBIGUOUS,
      `an earlier route (${unclear.map((route) => route.route).join(', ')}) may have changed something; recover and read back before any retry`);
    return;
  }
  if (routes.length === 1) return;
  const first = routes[0];
  const chosen = selected[0];
  const same = ['target', 'privilege', 'credential', 'effect'].every((key) => text(chosen[key]) && text(chosen[key]) === text(first[key]));
  if (chosen.pre_approved !== true || !same) {
    hold(reasons, REASONS.ROUTE_FALLBACK_REFUSED,
      `fallback route ${chosen.route} must be pre-approved and keep the same target, privilege, credential and effect as ${first.route}`);
    return;
  }
  const failed = routes.slice(0, -1).map((route) => route.route).join(', ');
  notices.push(`degraded route: ${failed} failed before doing anything; ${chosen.route} runs instead; tell the user about the failure`);
}

function checkPlan(plan, options = {}) {
  const now = options.now === undefined ? Date.now() : options.now;
  const result = {
    schema: RESULT_SCHEMA,
    verdict: 'HOLD',
    checked_at: new Date(now).toISOString(),
    reasons: [],
    notices: [],
    outcome: null,
    required_read_back: [],
    plan_sha256: isObject(plan) ? planHash(plan) : null
  };
  // Secrets first, so no later message can echo one.
  const secrets = findSecrets(plan, '', []);
  if (secrets.length) {
    for (const where of secrets) {
      hold(result.reasons, REASONS.SECRET_IN_PLAN, `${where} looks like a secret value; plans carry key names and references only`);
    }
    return result;
  }
  const problems = validateShape(plan);
  if (problems.length) {
    for (const problem of problems) hold(result.reasons, REASONS.PLAN_INVALID, problem);
    return result;
  }
  checkIdentity(plan, result.reasons, result.notices, now);
  checkTemporary(plan, result.reasons, now);
  checkTestApps(plan, result.reasons, result, now);
  checkAuthority(plan, result.reasons);
  checkDownstream(plan, result.reasons, result);
  checkRecovery(plan, result.reasons, result);
  checkReleaseUat(plan, result.reasons, result.notices, result, now);
  checkRoutes(plan, result.reasons, result.notices);
  if (result.reasons.length) {
    result.outcome = null;
    result.required_read_back = [];
    return result;
  }
  result.verdict = result.notices.length ? 'ALLOW_WITH_NOTICE' : 'ALLOW';
  return result;
}

// The operation report (references/operation-report.md): what ran after the owner approved the
// plan. It lists every route tried, in order, so a fallback that worked never hides a failed route.
function reportShapeProblems(report) {
  if (!isObject(report)) return ['the report must be a JSON object'];
  const problems = [];
  // Unknown keys are named by position only: a key could itself be private text.
  if (Object.keys(report).some((key) => !REPORT_KEYS.includes(key))) {
    problems.push(`the report may hold only ${REPORT_KEYS.join(', ')}`);
  }
  if (report.schema !== REPORT_SCHEMA) problems.push(`schema must be ${REPORT_SCHEMA}`);
  if (typeof report.plan_sha256 !== 'string' || !SHA256.test(report.plan_sha256)) {
    problems.push('plan_sha256 must be the SHA-256 the checker printed for the approved plan');
  }
  if (typeof report.notice_given !== 'boolean') problems.push('notice_given must be true or false');
  const attempts = report.transport_attempts;
  if (attempts !== undefined && attempts !== null && !Array.isArray(attempts)) problems.push('transport_attempts must be a list');
  if (Array.isArray(attempts)) attempts.forEach((item, index) => problems.push(...attemptProblems(item, index)));
  return problems;
}

function attemptProblems(item, index) {
  const at = `transport_attempts entry ${index + 1}`;
  if (!isObject(item)) return [`${at} must be an object`];
  const problems = [];
  if (Object.keys(item).some((key) => !ATTEMPT_KEYS.includes(key))) {
    problems.push(`${at} may hold only ${ATTEMPT_KEYS.join(', ')}; a failure reason is a failure_class, never free text`);
  }
  if (!ROUTES.includes(item.route)) problems.push(`${at}: route must be one of ${ROUTES.join(', ')}`);
  if (!ATTEMPT_OUTCOMES.includes(item.outcome)) {
    problems.push(`${at}: outcome must be one of ${ATTEMPT_OUTCOMES.join(', ')}`);
  } else {
    const effects = OUTCOME_EFFECTS[item.outcome];
    if (!effects.includes(item.effect)) problems.push(`${at}: an outcome of ${item.outcome} needs effect ${effects.join(' or ')}`);
    if (item.outcome === 'succeeded') {
      if (item.failure_class !== undefined && item.failure_class !== null) problems.push(`${at}: a success has no failure_class`);
    } else if (!FAILURE_CLASSES.includes(item.failure_class)) {
      problems.push(`${at}: a failure needs failure_class, one of ${FAILURE_CLASSES.join(', ')}`);
    }
  }
  for (const flag of ['fallback_used', 'needs_repair']) {
    if (typeof item[flag] !== 'boolean') problems.push(`${at}: ${flag} must be true or false`);
  }
  return problems;
}

// The approved plan the report belongs to: a valid plan whose hash the report names.
function reportPlanProblems(report, plan) {
  if (!isObject(plan)) return ['check the report with the approved plan it ran (--plan plan.json)'];
  if (findSecrets(plan, '', []).length) return ['the plan given holds a secret-shaped value; check the plan first'];
  if (validateShape(plan).length) return ['the plan given is not a valid operation plan; check the plan first'];
  if (report.plan_sha256 !== planHash(plan)) return ['the report names another plan: plan_sha256 differs from the plan given'];
  return [];
}

const FAILURE_TEXT = Object.freeze({
  failed_before_effect: 'failed before doing anything',
  failed_after_effect: 'failed after changing something',
  outcome_unknown: 'failed with an unknown outcome'
});

function checkAttempts(report, plan, reasons) {
  const attempts = report.transport_attempts;
  const first = attempts[0];
  const last = attempts[attempts.length - 1];
  const failed = (item) => item.outcome !== 'succeeded';
  // Order: nothing runs after a success, nor after an attempt that may have changed something.
  const success = attempts.findIndex((item) => !failed(item));
  if (success !== -1 && success !== attempts.length - 1) {
    hold(reasons, REASONS.PLAN_INVALID, `attempt ${success + 2} ran after attempt ${success + 1} succeeded; nothing runs after the attempt that succeeded`);
  }
  const unclear = attempts.findIndex((item, index) => index < attempts.length - 1 &&
    (item.outcome === 'failed_after_effect' || item.outcome === 'outcome_unknown'));
  if (unclear !== -1) {
    hold(reasons, REASONS.PRIOR_ATTEMPT_AMBIGUOUS,
      `attempt ${unclear + 2} ran after attempt ${unclear + 1} (${attempts[unclear].route}) may have changed something; recover and read back before any retry`);
  }
  // A fallback is any attempt on another route than the first; the first is never one.
  if (first.fallback_used) {
    hold(reasons, REASONS.TRANSPORT_ATTEMPTS_MISSING,
      'attempt 1 is marked as a fallback, so the route that failed before it is missing; list every route tried, in order');
  }
  attempts.forEach((item, index) => {
    if (index === 0) return;
    if (item.route !== first.route && !item.fallback_used) {
      hold(reasons, REASONS.TRANSPORT_FAILURE_HIDDEN, `attempt ${index + 1} ran on ${item.route} after ${first.route}; mark it fallback_used: true`);
    } else if (item.route === first.route && item.fallback_used) {
      hold(reasons, REASONS.PLAN_INVALID, `attempt ${index + 1} retries ${first.route}, the first route, so it is not a fallback`);
    }
  });
  // The plan's routes: each one it records as failed is listed before the selected route ran, and
  // only its routes run. A plan with no routes approves no fallback, only the first route tried.
  const named = plan.routes || [];
  const routes = named.length ? named : [{ route: first.route, outcome: 'selected' }];
  const selected = routes[routes.length - 1].route;
  const selectedAt = attempts.findIndex((item) => item.route === selected);
  const beforeSelected = selectedAt === -1 ? attempts : attempts.slice(0, selectedAt);
  for (const route of routes.slice(0, -1)) {
    // A failure on the selected route itself (a retry the plan recorded) is listed before it worked.
    const pool = route.route === selected ? attempts : beforeSelected;
    if (!pool.some((item) => item.route === route.route && failed(item))) {
      hold(reasons, REASONS.TRANSPORT_ATTEMPTS_MISSING, `the plan records that ${route.route} failed; list that attempt, in order`);
    }
  }
  attempts.forEach((item, index) => {
    if (!routes.some((route) => route.route === item.route)) {
      const why = named.length ? 'which the approved plan does not name' : `but the approved plan names no routes, so only ${first.route}, the first route tried, is approved`;
      hold(reasons, REASONS.ROUTE_FALLBACK_REFUSED, `attempt ${index + 1} used ${item.route}, ${why}; a new route needs its own plan`);
    } else if (!failed(item) && item.route !== selected) {
      hold(reasons, REASONS.ROUTE_FALLBACK_REFUSED, `attempt ${index + 1} succeeded on ${item.route}, but the approved plan selected ${selected}`);
    }
  });
  // A failed route stays broken until it works again itself; a fallback that worked does not repair it.
  attempts.forEach((item, index) => {
    if (!failed(item) || item.needs_repair) return;
    const healed = attempts.slice(index + 1).some((later) => later.route === item.route && !failed(later));
    if (!healed) {
      hold(reasons, REASONS.TRANSPORT_FAILURE_HIDDEN,
        `attempt ${index + 1}: ${item.route} failed and did not later succeed, so needs_repair stays true; a fallback that worked does not repair it`);
    }
  });
  if (attempts.some(failed) && report.notice_given !== true) {
    hold(reasons, REASONS.TRANSPORT_FAILURE_HIDDEN, 'a route failed: tell the user, then set notice_given: true');
  }
  return { first, last };
}

function checkReport(report, options = {}) {
  const now = options.now === undefined ? Date.now() : options.now;
  const plan = options.plan;
  const result = {
    schema: REPORT_RESULT_SCHEMA,
    verdict: 'REFUSE',
    checked_at: new Date(now).toISOString(),
    reasons: [],
    notices: [],
    operation_outcome: null,
    failed_routes: [],
    report_sha256: isObject(report) ? planHash(report) : null,
    plan_sha256: isObject(plan) ? planHash(plan) : null
  };
  // Secrets first, so no later message can echo one.
  const secrets = findSecrets(report, '', []);
  if (secrets.length) {
    for (const where of secrets) {
      hold(result.reasons, REASONS.SECRET_IN_PLAN, `${where} looks like a secret value; reports carry key names and references only`);
    }
    return result;
  }
  const problems = reportShapeProblems(report);
  if (!problems.length) problems.push(...reportPlanProblems(report, plan));
  if (problems.length) {
    for (const problem of problems) hold(result.reasons, REASONS.PLAN_INVALID, problem);
    return result;
  }
  // The plan's own route rules: a fallback the plan check holds is never accepted afterwards.
  const planReasons = [];
  checkRoutes(plan, planReasons, []);
  if (planReasons.length) {
    for (const reason of planReasons) hold(result.reasons, reason.code, `the plan given: ${reason.detail}`);
    return result;
  }
  const attempts = report.transport_attempts;
  if (!Array.isArray(attempts) || attempts.length === 0) {
    hold(result.reasons, REASONS.TRANSPORT_ATTEMPTS_MISSING, 'the report needs transport_attempts: every route tried, in order, including each one that failed');
    return result;
  }
  const { first, last } = checkAttempts(report, plan, result.reasons);
  if (result.reasons.length) return result;

  // Identical failures count once, with how many times they happened.
  const groups = new Map();
  for (const item of attempts.filter((entry) => entry.outcome !== 'succeeded')) {
    const key = canonicalJson(item);
    if (groups.has(key)) groups.get(key).attempts += 1;
    else groups.set(key, { ...item, attempts: 1 });
  }
  result.failed_routes = [...groups.values()];
  for (const group of result.failed_routes) {
    const times = group.attempts > 1 ? `, ${group.attempts} attempts` : '';
    const state = group.needs_repair ? 'it still needs repair' : `a later attempt on ${group.route} succeeded`;
    result.notices.push(`${group.route} ${FAILURE_TEXT[group.outcome]} (${group.failure_class}${times}); ${state}`);
  }
  if (last.outcome === 'succeeded' && last.route !== first.route) {
    const broken = [...new Set(result.failed_routes.filter((group) => group.route !== last.route).map((group) => group.route))].join(', ');
    result.notices.push(`the change ran through fallback ${last.route} after ${broken} failed; the user was told`);
  } else if (last.outcome !== 'succeeded') {
    result.notices.push(`the change did not succeed (last attempt: ${last.route}, ${last.outcome}); ` +
      (last.outcome === 'failed_before_effect' ? 'nothing changed' : 'recover and read back before anything else'));
  }
  result.operation_outcome = last.outcome;
  result.verdict = result.notices.length ? 'ACCEPT_WITH_NOTICE' : 'ACCEPT';
  return result;
}

const NOW_HELP = '--now needs a real date or UTC time, such as 2026-10-25 (00:00 UTC) or 2026-10-25T18:00:00Z';

function parseArgs(argv) {
  const args = { file: '', stdin: false, now: undefined, report: '', plan: '' };
  const valueOf = (name, index) => {
    if (index + 1 >= argv.length || argv[index + 1].startsWith('-')) throw new Error(`${name} needs a value`);
    return argv[index + 1];
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--stdin') args.stdin = true;
    else if (arg === '--now') {
      if (index + 1 >= argv.length) throw new Error(NOW_HELP);
      args.now = argv[++index];
    } else if (arg.startsWith('--now=')) args.now = arg.slice('--now='.length);
    else if (arg === '--report' || arg === '--plan') {
      const key = arg.slice(2);
      if (args[key]) throw new Error(`${arg} is given twice`);
      args[key] = valueOf(arg, index);
      index += 1;
    } else if (!arg.startsWith('-') && !args.file) args.file = arg;
    else throw new Error('unknown argument');
  }
  const usage = 'usage: preflight-check.cjs <plan.json> | --stdin | --report <report.json> --plan <plan.json> ' +
    '[--now <YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ>]; a date alone is 00:00 UTC, so give the full time to check a record from the same day';
  if (args.report || args.plan) {
    if (!args.report || !args.plan || args.file || args.stdin) throw new Error(usage);
  } else if (args.stdin === Boolean(args.file)) throw new Error(usage);
  if (args.now !== undefined) {
    const now = parseDate(args.now);
    if (now === null) throw new Error(NOW_HELP);
    args.now = now;
  }
  return args;
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  const read = (source, label) => {
    let raw;
    try {
      raw = fs.readFileSync(source, 'utf8').replace(/^﻿/, '');
    } catch (error) {
      throw new Error(`could not read the ${label} file (${error.code || 'read error'})`);
    }
    try {
      return JSON.parse(raw);
    } catch {
      // Never echo the input: a pasted secret would end up in the log.
      throw new Error(`the ${label} is not valid JSON`);
    }
  };
  let result;
  try {
    result = args.report
      ? checkReport(read(args.report, 'report'), { plan: read(args.plan, 'plan'), now: args.now })
      : checkPlan(read(args.stdin ? 0 : args.file, 'plan'), { now: args.now });
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'HOLD' || result.verdict === 'REFUSE' ? 2 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  ACCESS_LIMITS, ATTEMPT_EFFECTS, ATTEMPT_OUTCOMES, BACKUP_LEVELS, DATA_RULES, DATA_STORE_KINDS, FAILURE_CLASSES, NON_PRODUCTION_WORDS,
  OTHER_PRODUCTION_ACTIONS, PLAN_SCHEMA, PRODUCTION_WORDS, REASONS, REPORT_SCHEMA, NO_REVISION_WAIVABLE, REVISION_ACTIONS, ROUTES,
  TEMPORARY_WORDS, TRAFFIC_ACTIONS, TRIGGERS,
  checkPlan, checkReport, findSecrets, parseDate, planHash
};
