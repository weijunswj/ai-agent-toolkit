#!/usr/bin/env node
'use strict';

// Checks a rehearsal resource map (references/rehearsal.md): the names-only list of everything a
// release rehearsal creates, who creates it, how it is deleted and where its secret comes from.
// It returns PASS or FAIL with typed reasons and the map's SHA-256.
//
// Read-only and offline: it never calls a provider, reads no credentials and writes nothing. It
// fails closed: a missing, unknown or malformed field fails the map. It never prints a value from
// the map: reasons name the place and the rule, plus env key names once they passed the secret screen.
//
// Usage: node rehearsal-map-check.cjs <map.json>
//        node rehearsal-map-check.cjs --stdin
// Exit codes: 0 PASS; 2 FAIL; 1 usage error or unreadable file.

const fs = require('node:fs');
const { findSecrets, planHash } = require('./preflight-check.cjs');

const MAP_SCHEMA = 'toolkit.rehearsal-resources.v1';
const RESULT_SCHEMA = 'toolkit.rehearsal-map-check.v1';
const TOP_KEYS = Object.freeze(['schema', 'app_env_names', 'settings_env_names', 'resources', 'cleanup']);
const RESOURCE_KEYS = Object.freeze([
  'id', 'kind', 'name', 'live_name', 'creator', 'per_run', 'delete_step', 'secret_source', 'env_names'
]);
const CLEANUP_KEYS = Object.freeze(['buckets']);
// Where a resource's secret comes from. Anything else may be a pasted value, so it fails as one.
const SECRET_SOURCES = Object.freeze(['none', 'generated_per_run', 'credential_store:<NAME>']);
const GENERATED = 'generated_per_run';
const NONE = 'none';
const CREDENTIAL_STORE = /^credential_store:[A-Z][A-Z0-9_]{2,127}$/;
// The only kind cleanup may empty or delete as a bucket. Matched exactly.
const BUCKET_KIND = 'bucket';
// Bare names and naming rules, such as app-rehearsal-{run}: plain ASCII letters, digits, . _ - and
// {}, ending in a letter, digit or }. Anything else fails, so one resource never passes as two names:
// spaces, invisible or look-alike characters, and the address forms a tool reads as the same
// resource (a scheme address such as <scheme>://name, a prefixed id such as arn:...:name, a path
// name/part, and a trailing / or .).
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._{}-]{0,198}[A-Za-z0-9}])?$/;
const NAME_RULE = 'a bare name or naming rule: ASCII letters, digits, . _ - and {...} parts, starting with a letter ' +
  'or digit and ending in a letter, digit or }, with no address, path or prefixed id (no : or /)';
// A naming rule's {...} parts are filled in per run; an empty {} fills in nothing.
const RULE_PART = /\{[^{}]*\}/g;
// What a {...} part becomes when a name is compared as a pattern. NAME never allows it, so it never
// stands for a letter of the name.
const ANY = '*';
// The most live places one REHEARSAL_NAME_IS_LIVE reason lists, so a big map's output stays small.
const SHOWN_PLACES = 3;
// The most walk steps the name compare may take across the whole map. NAME's length cap bounds one
// pair (two near-200-character rules with 48 parts each take about 21,000 steps), not the map; an
// ordinary map of 300 resources takes about a tenth of the limit. A name not compared in full counts
// as live.
const COMPARE_STEPS = 5000000;
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// The one rule for printing an env key name, used by both checkers: upper-case snake case whose
// words are at most 12 characters. Any other name, such as a value pasted into a name list (a
// one-time-password seed is one long upper-case word), is reported by its place.
const SHOWN_NAME = /^[A-Z][A-Z0-9]{0,11}(?:_[A-Z0-9]{0,12})*$/;
// Env names that hold a secret come from a resource with a secret source, never the settings file.
// A plural TOKENS is a count (MAX_TOKENS), not a token.
const SECRET_ENV_NAME = /(?:passwords?|passwd|passphrases?|secrets?|token|api_?keys?|apikeys?|private_?keys?|credentials?)$/i;

const REASONS = Object.freeze({
  MAP_INVALID: 'MAP_INVALID',
  SECRET_IN_MAP: 'SECRET_IN_MAP',
  DELETE_STEP_MISSING: 'DELETE_STEP_MISSING',
  REHEARSAL_NAME_IS_LIVE: 'REHEARSAL_NAME_IS_LIVE',
  ENV_NAME_UNCOVERED: 'ENV_NAME_UNCOVERED',
  CLEANUP_NOT_REHEARSAL: 'CLEANUP_NOT_REHEARSAL'
});

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function fail(reasons, code, detail) {
  reasons.push({ code, detail });
}

function closedKeys(value, keys, where, reasons) {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) fail(reasons, REASONS.MAP_INVALID, `${where} has an unknown field; allowed: ${keys.join(', ')}`);
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) fail(reasons, REASONS.MAP_INVALID, `${where}.${key} is missing`);
  }
}

function printable(name) {
  return SHOWN_NAME.test(name);
}

// How a name appears in a reason: the name itself only when it is printable.
function shownName(name, place) {
  return printable(name) ? name : `the name at ${place}`;
}

// A list of unique env key names, each with its place; each bad entry is named by place only.
function envNames(list, where, reasons) {
  if (!Array.isArray(list)) {
    fail(reasons, REASONS.MAP_INVALID, `${where} must be a list of env key names`);
    return [];
  }
  const entries = [];
  list.forEach((name, index) => {
    const place = `${where}[${index}]`;
    if (typeof name !== 'string' || !ENV_NAME.test(name)) fail(reasons, REASONS.MAP_INVALID, `${place} is not an env key name`);
    else if (entries.some((entry) => entry.name === name)) fail(reasons, REASONS.MAP_INVALID, `${shownName(name, place)} is listed twice in ${where}`);
    else entries.push({ name, place, shown: shownName(name, place) });
  });
  return entries;
}

function nameKey(name) {
  return name.toLowerCase();
}

// A name as a pattern, case aside: each {...} part, nested ones too, stands for any text, none
// included. So app{run} meets live app, and app-{run} and a{x}p{y}-db meet live app-db.
function namePattern(name) {
  let key = nameKey(name);
  for (let previous = ''; previous !== key;) {
    previous = key;
    key = key.replace(RULE_PART, ANY);
  }
  return Array.from(key);
}

// True when some name fits both patterns. A walk over (place in a, place in b): an ANY may stand
// for nothing or take the other side's next letter or ANY; two letters must match. Each step
// spends one of budget.steps; null when they run out before an answer.
function patternsMeet(a, b, budget) {
  const seen = new Set();
  const todo = [[0, 0]];
  while (todo.length) {
    if (budget.steps <= 0) return null;
    budget.steps -= 1;
    const [i, j] = todo.pop();
    const key = i * (b.length + 1) + j;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i === a.length && j === b.length) return true;
    if (a[i] === ANY) {
      todo.push([i + 1, j]);
      if (j < b.length) todo.push([i, j + 1]);
    }
    if (b[j] === ANY) {
      todo.push([i, j + 1]);
      if (i < a.length) todo.push([i + 1, j]);
    }
    if (i < a.length && j < b.length && a[i] !== ANY && a[i] === b[j]) todo.push([i + 1, j + 1]);
  }
  return false;
}

function checkResource(resource, where, reasons) {
  if (!isObject(resource)) {
    fail(reasons, REASONS.MAP_INVALID, `${where} must be an object`);
    return null;
  }
  closedKeys(resource, RESOURCE_KEYS, where, reasons);
  const shape = [];
  if (typeof resource.id !== 'string' || !ID.test(resource.id)) shape.push('id must be lower-case letters, digits, - or _');
  if (!nonEmpty(resource.kind)) shape.push('kind is needed');
  if (typeof resource.name !== 'string' || !NAME.test(resource.name)) shape.push(`name must be ${NAME_RULE}`);
  else if (resource.name.includes('{}')) shape.push('name has an empty {} part, which fills in nothing; name the per-run part, such as {run}');
  if (resource.live_name !== null && (typeof resource.live_name !== 'string' || !NAME.test(resource.live_name))) {
    shape.push(`live_name must be ${NAME_RULE}, or null when live has no such resource`);
  }
  if (!nonEmpty(resource.creator)) shape.push('creator must say who creates it');
  if (typeof resource.per_run !== 'boolean') shape.push('per_run must be true or false');
  for (const problem of shape) fail(reasons, REASONS.MAP_INVALID, `${where}: ${problem}`);
  if (!nonEmpty(resource.delete_step)) {
    fail(reasons, REASONS.DELETE_STEP_MISSING, `${where} needs delete_step: how it is deleted (per run) or emptied and later retired (kept)`);
  }
  const source = resource.secret_source;
  if (source !== NONE && source !== GENERATED && !(typeof source === 'string' && CREDENTIAL_STORE.test(source))) {
    fail(reasons, REASONS.SECRET_IN_MAP, `${where}.secret_source must be ${SECRET_SOURCES.join(', ')}; ` +
      'anything else may be a secret value: treat it as exposed and replace it with where the secret comes from');
  }
  const env = envNames(resource.env_names, `${where}.env_names`, reasons);
  if (source === NONE) {
    for (const entry of env.filter((item) => SECRET_ENV_NAME.test(item.name))) {
      fail(reasons, REASONS.MAP_INVALID, `${where} supplies ${entry.shown} with secret_source none; name where that secret comes from`);
    }
  }
  return { id: resource.id, kind: resource.kind, name: resource.name, live_name: resource.live_name, per_run: resource.per_run === true, env };
}

function checkMap(map) {
  const result = { schema: RESULT_SCHEMA, verdict: 'FAIL', reasons: [], map_sha256: null, standing_ok_covers: null };
  if (!isObject(map)) {
    fail(result.reasons, REASONS.MAP_INVALID, 'the map must be a JSON object');
    return result;
  }
  result.map_sha256 = planHash(map);
  // A secret anywhere stops the check before anything else is read or reported.
  const secrets = findSecrets(map, '', []);
  if (secrets.length) {
    for (const where of secrets) {
      fail(result.reasons, REASONS.SECRET_IN_MAP, `${where} looks like a secret value; the map carries names and sources only. Treat it as exposed`);
    }
    return result;
  }
  const reasons = result.reasons;
  closedKeys(map, TOP_KEYS, 'map', reasons);
  if (map.schema !== MAP_SCHEMA) fail(reasons, REASONS.MAP_INVALID, `map.schema must be ${MAP_SCHEMA}`);
  const appEnv = envNames(map.app_env_names, 'app_env_names', reasons);
  const settingsEnv = envNames(map.settings_env_names, 'settings_env_names', reasons);
  for (const entry of settingsEnv.filter((item) => SECRET_ENV_NAME.test(item.name))) {
    fail(reasons, REASONS.MAP_INVALID, `settings_env_names lists ${entry.shown}; a secret comes from a resource with a secret_source, never the settings file`);
  }

  const resources = [];
  if (!Array.isArray(map.resources) || map.resources.length === 0) {
    fail(reasons, REASONS.MAP_INVALID, 'resources must list every resource the rehearsal uses');
  } else {
    map.resources.forEach((resource, index) => {
      const checked = checkResource(resource, `resources[${index}]`, reasons);
      if (checked) resources.push({ ...checked, where: `resources[${index}]` });
    });
  }
  const seenIds = new Set();
  const seenNames = new Set();
  for (const resource of resources) {
    if (typeof resource.id === 'string') {
      if (seenIds.has(resource.id)) fail(reasons, REASONS.MAP_INVALID, `${resource.where}.id is used twice`);
      seenIds.add(resource.id);
    }
    if (typeof resource.name === 'string') {
      if (seenNames.has(nameKey(resource.name))) fail(reasons, REASONS.MAP_INVALID, `${resource.where}.name is used twice`);
      seenNames.add(nameKey(resource.name));
    }
  }

  // A rehearsal name that can be filled in to any live name (case aside; either may be a naming
  // rule) could point the rehearsal at live. Only names that pass NAME are compared: a name that
  // fails it already fails the map, and NAME's length cap bounds each pair. One step budget bounds
  // the whole map; each name is compared once.
  const comparable = (name) => typeof name === 'string' && NAME.test(name);
  const livePatterns = resources.filter((entry) => comparable(entry.live_name))
    .map((entry) => ({ place: `${entry.where}.live_name`, pattern: namePattern(entry.live_name) }));
  const budget = { steps: COMPARE_STEPS };
  // The places of the live entries a name can match, up to `limit`; the scan stops there. null
  // when the budget runs out first.
  const livePlaces = (name, limit) => {
    const places = [];
    const pattern = namePattern(name);
    for (const live of livePatterns) {
      if (places.length >= limit) break;
      const meet = patternsMeet(pattern, live.pattern, budget);
      if (meet === null) return null;
      if (meet) places.push(live.place);
    }
    return places;
  };
  // Lower-cased names compared in full that can be no live name.
  const ownNames = new Set();
  let uncompared = 0;
  for (const resource of resources) {
    if (!comparable(resource.name)) continue;
    // One more than is shown, so the reason can say there are more without listing them all.
    const places = livePlaces(resource.name, SHOWN_PLACES + 1);
    if (places === null) uncompared += 1;
    else if (places.length) {
      const shown = places.slice(0, SHOWN_PLACES).join(', ') + (places.length > SHOWN_PLACES ? ' and more' : '');
      fail(reasons, REASONS.REHEARSAL_NAME_IS_LIVE, `${resource.where}.name can be a live name once the {...} parts of it or of a live naming rule are filled in (each may stand for any text, none included): it can be the live name at ${shown}; a rehearsal resource needs a name of its own`);
    } else ownNames.add(nameKey(resource.name));
  }
  if (uncompared) {
    fail(reasons, REASONS.MAP_INVALID, `${uncompared} resource names were not compared with the live names, so each counts as one that can be live: comparing the map's names takes more than the checker's limit of ${COMPARE_STEPS.toLocaleString('en-US')} steps. Use shorter naming rules with fewer {...} parts, or fewer resources`);
  }

  // Every env name the rehearsal app reads comes from exactly one place in the map.
  const supplied = new Map();
  const supply = (entry, from) => {
    if (supplied.has(entry.name)) fail(reasons, REASONS.MAP_INVALID, `${entry.shown} is supplied by both ${supplied.get(entry.name)} and ${from}`);
    else supplied.set(entry.name, from);
  };
  for (const resource of resources) for (const entry of resource.env) supply(entry, resource.where);
  for (const entry of settingsEnv) supply(entry, 'settings_env_names');
  for (const entry of appEnv) {
    if (!supplied.has(entry.name)) {
      fail(reasons, REASONS.ENV_NAME_UNCOVERED, `app env name ${entry.shown} is not covered: list it under a resource's env_names or settings_env_names`);
    }
  }

  // Cleanup may only empty or delete buckets the map names as rehearsal buckets.
  const rehearsalBuckets = new Set(resources.filter((entry) => entry.kind === BUCKET_KIND && comparable(entry.name) &&
    ownNames.has(nameKey(entry.name))).map((entry) => nameKey(entry.name)));
  if (!isObject(map.cleanup)) fail(reasons, REASONS.MAP_INVALID, 'cleanup must be an object with buckets');
  else {
    closedKeys(map.cleanup, CLEANUP_KEYS, 'cleanup', reasons);
    if (!Array.isArray(map.cleanup.buckets)) fail(reasons, REASONS.MAP_INVALID, 'cleanup.buckets must be a list of bucket names');
    else {
      map.cleanup.buckets.forEach((bucket, index) => {
        if (typeof bucket !== 'string' || !NAME.test(bucket) || !rehearsalBuckets.has(nameKey(bucket))) {
          fail(reasons, REASONS.CLEANUP_NOT_REHEARSAL, `cleanup.buckets[${index}] is not a rehearsal bucket in this map (a resource of kind ${BUCKET_KIND} whose name can be no live name)`);
        }
      });
    }
  }

  // The owner's standing OK covers only this: creating and deleting the per-run resources and
  // emptying the kept rehearsal buckets. Live resources, new keys and live changes keep their own.
  if (!reasons.length) {
    result.verdict = 'PASS';
    const cleanup = new Set(map.cleanup.buckets.map(nameKey));
    result.standing_ok_covers = {
      create_and_delete: resources.filter((entry) => entry.per_run).map((entry) => entry.id),
      empty: resources.filter((entry) => cleanup.has(nameKey(entry.name))).map((entry) => entry.id)
    };
  }
  return result;
}

function parseArgs(argv) {
  const usage = 'usage: rehearsal-map-check.cjs <map.json> | --stdin';
  if (argv.length !== 1) throw new Error(usage);
  if (argv[0] === '--stdin') return { source: 0 };
  if (argv[0].startsWith('-')) throw new Error(usage);
  return { source: argv[0] };
}

function readJson(source, label) {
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
}

function main(argv) {
  let result;
  try {
    result = checkMap(readJson(parseArgs(argv).source, 'map'));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'PASS' ? 0 : 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { BUCKET_KIND, COMPARE_STEPS, MAP_SCHEMA, REASONS, SECRET_ENV_NAME, SECRET_SOURCES, checkMap, printable, readJson };
