#!/usr/bin/env node
'use strict';

// Checks a live-data case manifest (references/rehearsal.md, "Copied live data"): the list of live
// records a release test run uses on an owner-approved copy, each by an opaque id only, with why
// it was picked and where the owner approved it, plus how the copy is removed and read back.
// It returns PASS or FAIL with typed reasons and the manifest's SHA-256.
//
// Read-only and offline: it never calls a provider, reads no credentials, records or copies and
// writes nothing. It fails closed: a missing, unknown or malformed field fails the manifest. It never
// prints a value from the manifest: reasons name the place and the rule.
//
// Usage: node live-cases-check.cjs <live-cases.json>
//        node live-cases-check.cjs --stdin
// Exit codes: 0 PASS; 2 FAIL; 1 usage error or unreadable file.

const { findSecrets, planHash } = require('./preflight-check.cjs');
const { readJson } = require('./rehearsal-map-check.cjs');

const CASES_SCHEMA = 'toolkit.live-cases.v1';
const RESULT_SCHEMA = 'toolkit.live-cases-check.v1';
const TOP_KEYS = Object.freeze(['schema', 'cases', 'cleanup']);
// A case carries only these. Any other field, such as an email or a name, fails as not opaque.
const CASE_KEYS = Object.freeze(['id', 'reason', 'approval']);
const CLEANUP_KEYS = Object.freeze(['step', 'read_back']);
// Why a record was picked. Matched exactly.
const CASE_REASONS = Object.freeze([
  'bug_repro', 'data_shape', 'old_format', 'reference_data', 'large_record', 'ai_output', 'export'
]);
// An opaque record id is one of these shapes: a number of up to 64 digits, a UUID, lower-case hex,
// an upper-case ULID (a lower-case one fails closed), or a prefix of 1 to 8 lower-case letters,
// then _ or -, then a token of 8 to 40 letters and digits with a digit in it (such as cus_8f3k2m9q). The token is never just a word of two or more
// letters and a number, either way round (jane-smith1985, user_1985JaneDoe),
// the shape of a name with a birth year or date. That also refuses some random tokens: about 1 in 9
// of 8 characters, 1 in 25 of 14 and under 1 in 100 of 24 or more (a token with no digit already
// fails). A name, an email, an address or free text fits none of the shapes. The shape cannot
// prove an id holds no personal data, so use the app's internal ids, never ones made from a
// person's details.
const OPAQUE_IDS = Object.freeze([
  /^[0-9]{1,64}$/,
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
  /^[0-9a-f]{8,64}$/,
  /^(?=[A-Z]*[0-9])[0-9A-HJKMNP-TV-Z]{26}$/,
  /^[a-z]{1,8}[_-](?![A-Za-z]{2,}[0-9]+$|[0-9]+[A-Za-z]{2,}$)(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{8,40}$/
]);
// Where the owner approved the run: a reference such as a message link or record id, never a quote
// and never an email address.
const REFERENCE = /^[\x21-\x3f\x41-\x7e]{1,200}$/;

const REASONS = Object.freeze({
  CASES_INVALID: 'CASES_INVALID',
  SECRET_IN_CASES: 'SECRET_IN_CASES',
  FIELD_NOT_OPAQUE: 'FIELD_NOT_OPAQUE',
  CASE_UNAPPROVED: 'CASE_UNAPPROVED',
  CLEANUP_MISSING: 'CLEANUP_MISSING'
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

function opaque(id) {
  return typeof id === 'string' && OPAQUE_IDS.some((shape) => shape.test(id));
}

function checkCase(item, where, reasons) {
  if (!isObject(item)) {
    fail(reasons, REASONS.CASES_INVALID, `${where} must be an object`);
    return null;
  }
  // An extra field may hold a record's contents, so it fails as not opaque, never as a typo.
  for (const key of Object.keys(item)) {
    if (!CASE_KEYS.includes(key)) {
      fail(reasons, REASONS.FIELD_NOT_OPAQUE, `${where} has a field other than ${CASE_KEYS.join(', ')}; a case carries the record's opaque id only, never its contents`);
      break;
    }
  }
  if (!opaque(item.id)) {
    fail(reasons, REASONS.FIELD_NOT_OPAQUE, `${where}.id is not an opaque record id: text that is a number of up to 64 digits, a UUID, lower-case hex of 8 to 64 characters, an upper-case ULID, or a prefix of 1 to 8 lower-case letters, then _ or -, then a token of 8 to 40 letters and digits with a digit in it that is not just a word of 2 or more letters and a number, either way round (so a letter-code id such as INV2024001 fails, like smith1985); never a name (with or without a number), email, address or free text`);
  }
  if (!CASE_REASONS.includes(item.reason)) fail(reasons, REASONS.CASES_INVALID, `${where}.reason must be one of ${CASE_REASONS.join(', ')}`);
  if (typeof item.approval !== 'string' || !REFERENCE.test(item.approval)) {
    fail(reasons, REASONS.CASE_UNAPPROVED, `${where}.approval must say where the owner approved this run's copy: a reference (a link or record id, no spaces or @), not a quote`);
  }
  return typeof item.id === 'string' ? item.id : null;
}

// Where each secret sits, named only up to the manifest's own fields: `cases[<i>]`, `cases` (when it
// is not a list), `schema`, `cleanup`, or "a top-level field". A deeper key path could hold names
// from a pasted record, such as an email address used as a key, so it is never printed.
function secretPlaces(manifest) {
  const places = new Set();
  for (const [key, value] of Object.entries(manifest)) {
    if (!findSecrets({ [key]: value }, '', []).length) continue;
    if (key === 'cases' && Array.isArray(value)) {
      value.forEach((item, index) => {
        if (findSecrets(item, '', []).length) places.add(`cases[${index}]`);
      });
    } else {
      places.add(TOP_KEYS.includes(key) ? key : 'a top-level field');
    }
  }
  return [...places];
}

function checkCases(manifest) {
  const result = { schema: RESULT_SCHEMA, verdict: 'FAIL', reasons: [], cases_sha256: null, case_count: null };
  if (!isObject(manifest)) {
    fail(result.reasons, REASONS.CASES_INVALID, 'the manifest must be a JSON object');
    return result;
  }
  result.cases_sha256 = planHash(manifest);
  // A secret anywhere stops the check before anything else is read or reported.
  const secrets = secretPlaces(manifest);
  if (secrets.length) {
    for (const where of secrets) {
      fail(result.reasons, REASONS.SECRET_IN_CASES, `${where} holds a value that looks like a secret; the manifest carries opaque ids and references only. Treat it as exposed`);
    }
    return result;
  }
  const reasons = result.reasons;
  for (const key of Object.keys(manifest)) {
    if (!TOP_KEYS.includes(key)) fail(reasons, REASONS.CASES_INVALID, `manifest has an unknown field; allowed: ${TOP_KEYS.join(', ')}`);
  }
  if (manifest.schema !== CASES_SCHEMA) fail(reasons, REASONS.CASES_INVALID, `manifest.schema must be ${CASES_SCHEMA}`);

  if (!Array.isArray(manifest.cases) || manifest.cases.length === 0) {
    fail(reasons, REASONS.CASES_INVALID, 'cases must list every live record the run uses');
  } else {
    const seen = new Set();
    manifest.cases.forEach((item, index) => {
      const where = `cases[${index}]`;
      const id = checkCase(item, where, reasons);
      if (id === null) return;
      if (seen.has(id)) fail(reasons, REASONS.CASES_INVALID, `${where}.id is listed twice`);
      seen.add(id);
    });
  }

  // The copy is removed after the run and its absence read back from the provider.
  const cleanup = manifest.cleanup;
  if (!isObject(cleanup)) {
    fail(reasons, REASONS.CLEANUP_MISSING, 'cleanup must say how the copy is removed (step) and how its absence is read back (read_back)');
  } else {
    for (const key of Object.keys(cleanup)) {
      if (!CLEANUP_KEYS.includes(key)) fail(reasons, REASONS.CASES_INVALID, `cleanup has an unknown field; allowed: ${CLEANUP_KEYS.join(', ')}`);
    }
    if (!nonEmpty(cleanup.step)) fail(reasons, REASONS.CLEANUP_MISSING, 'cleanup.step must say how the copy is removed after the run');
    if (!nonEmpty(cleanup.read_back)) fail(reasons, REASONS.CLEANUP_MISSING, 'cleanup.read_back must say how the copy\'s absence is read back from the provider');
  }

  if (!reasons.length) {
    result.verdict = 'PASS';
    result.case_count = manifest.cases.length;
  }
  return result;
}

function parseArgs(argv) {
  const usage = 'usage: live-cases-check.cjs <live-cases.json> | --stdin';
  if (argv.length !== 1) throw new Error(usage);
  if (argv[0] === '--stdin') return { source: 0 };
  if (argv[0].startsWith('-')) throw new Error(usage);
  return { source: argv[0] };
}

function main(argv) {
  let result;
  try {
    result = checkCases(readJson(parseArgs(argv).source, 'manifest'));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'PASS' ? 0 : 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { CASES_SCHEMA, CASE_REASONS, REASONS, checkCases };
