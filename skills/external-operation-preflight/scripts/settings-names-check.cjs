#!/usr/bin/env node
'use strict';

// Compares an app's env key names with the release settings file (references/rehearsal.md), by
// name only. The settings file is the deployment record: live's intended non-secret settings with
// their values, and every secret by name only. The app's names come as a names-only list, read
// from the provider (for example its env key listing), never with values.
// It returns PASS when both sets are equal, else FAIL with the missing and extra names.
//
// Read-only and offline: it never calls a provider, reads no credentials or env values and writes
// nothing. It fails closed: a missing, unknown or malformed field fails the check. It never prints
// a setting's value, and prints a name only once the file passed the secret screen.
//
// Usage: node settings-names-check.cjs <release-settings.json> --names <app-env-names.json>
// Exit codes: 0 PASS; 2 FAIL; 1 usage error or unreadable file.

const { findSecrets } = require('./preflight-check.cjs');
const { SECRET_ENV_NAME, readJson } = require('./rehearsal-map-check.cjs');

const SETTINGS_SCHEMA = 'toolkit.release-settings.v1';
const NAMES_SCHEMA = 'toolkit.app-env-names.v1';
const RESULT_SCHEMA = 'toolkit.release-settings-check.v1';
const SETTINGS_KEYS = Object.freeze(['schema', 'settings', 'secret_names']);
const NAMES_KEYS = Object.freeze(['schema', 'names']);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// Only an upper-case snake case name is printed; any other name, such as a value pasted into a name
// list, is reported by its place.
const SHOWN_NAME = /^[A-Z][A-Z0-9_]*$/;

const REASONS = Object.freeze({
  SETTINGS_INVALID: 'SETTINGS_INVALID',
  SECRET_IN_SETTINGS: 'SECRET_IN_SETTINGS',
  NAMES_MISSING: 'NAMES_MISSING',
  NAMES_EXTRA: 'NAMES_EXTRA'
});

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(reasons, code, detail) {
  reasons.push({ code, detail });
}

function closedKeys(value, keys, where, reasons) {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) fail(reasons, REASONS.SETTINGS_INVALID, `${where} has an unknown field; allowed: ${keys.join(', ')}`);
  }
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) fail(reasons, REASONS.SETTINGS_INVALID, `${where}.${key} is missing`);
  }
}

function entry(name, place) {
  return { name, place, shown: SHOWN_NAME.test(name) ? name : place };
}

// A list of unique env key names, each with its place; each bad entry is named by place only.
function nameList(list, where, reasons) {
  if (!Array.isArray(list)) {
    fail(reasons, REASONS.SETTINGS_INVALID, `${where} must be a list of env key names`);
    return [];
  }
  const entries = [];
  list.forEach((name, index) => {
    const place = `${where}[${index}]`;
    if (typeof name !== 'string' || !ENV_NAME.test(name)) fail(reasons, REASONS.SETTINGS_INVALID, `${place} is not an env key name`);
    else if (entries.some((item) => item.name === name)) fail(reasons, REASONS.SETTINGS_INVALID, `${entry(name, place).shown} is listed twice in ${where}`);
    else entries.push(entry(name, place));
  });
  return entries;
}

// Numbers and booleans are limits and flags, such as MAX_TOKENS: 4096, so the screen skips them,
// except a number under a secret-shaped name (DB_PASSWORD: 83749201), which is screened as a secret.
// A plural TOKENS is a count, not a token. A boolean cannot hold a secret.
function secretScreen(settings, names) {
  const screened = (key, value) => (typeof value === 'string' || (typeof value === 'number' && SECRET_ENV_NAME.test(key)) ? value : null);
  const strings = isObject(settings.settings)
    ? Object.fromEntries(Object.entries(settings.settings).map(([key, value]) => [key, screened(key, value)]))
    : settings.settings;
  return [
    ...findSecrets({ ...settings, settings: strings }, 'settings file', []),
    ...findSecrets(names, 'names file', [])
  ];
}

function checkSettings(settings, names) {
  const result = { schema: RESULT_SCHEMA, verdict: 'FAIL', reasons: [], missing: [], extra: [] };
  const reasons = result.reasons;
  if (!isObject(settings) || !isObject(names)) {
    fail(reasons, REASONS.SETTINGS_INVALID, 'the settings file and the names file must each be a JSON object');
    return result;
  }
  const secrets = secretScreen(settings, names);
  if (secrets.length) {
    for (const where of secrets) {
      fail(reasons, REASONS.SECRET_IN_SETTINGS, `${where} looks like a secret value; secrets go in secret_names by name only. Treat it as exposed`);
    }
    return result;
  }
  closedKeys(settings, SETTINGS_KEYS, 'settings file', reasons);
  closedKeys(names, NAMES_KEYS, 'names file', reasons);
  if (settings.schema !== SETTINGS_SCHEMA) fail(reasons, REASONS.SETTINGS_INVALID, `settings file schema must be ${SETTINGS_SCHEMA}`);
  if (names.schema !== NAMES_SCHEMA) fail(reasons, REASONS.SETTINGS_INVALID, `names file schema must be ${NAMES_SCHEMA}`);

  const expected = [];
  if (!isObject(settings.settings)) fail(reasons, REASONS.SETTINGS_INVALID, 'settings must map each non-secret env key name to its value');
  else {
    Object.entries(settings.settings).forEach(([name, value], index) => {
      const item = entry(name, `settings key ${index + 1}`);
      if (!ENV_NAME.test(name)) fail(reasons, REASONS.SETTINGS_INVALID, `${item.place} is not an env key name`);
      else if (!['string', 'number', 'boolean'].includes(typeof value)) {
        fail(reasons, REASONS.SETTINGS_INVALID, `setting ${item.shown} must be a string, number or boolean`);
      } else expected.push(item);
    });
  }
  for (const item of nameList(settings.secret_names, 'secret_names', reasons)) {
    if (expected.some((known) => known.name === item.name)) fail(reasons, REASONS.SETTINGS_INVALID, `${item.shown} is both a setting and a secret name`);
    else expected.push(item);
  }
  const actual = nameList(names.names, 'names', reasons);
  if (reasons.length) return result;

  const lacks = (list, other) => list.filter((item) => !other.some((known) => known.name === item.name)).map((item) => item.shown).sort();
  result.missing = lacks(expected, actual);
  result.extra = lacks(actual, expected);
  if (result.missing.length) {
    fail(reasons, REASONS.NAMES_MISSING, `the app lacks ${result.missing.join(', ')}; writing a value into an app is an env change with its own approval`);
  }
  if (result.extra.length) {
    fail(reasons, REASONS.NAMES_EXTRA, `the app has ${result.extra.join(', ')}, which the settings file does not list; add it there or remove it with approval`);
  }
  if (!reasons.length) result.verdict = 'PASS';
  return result;
}

function parseArgs(argv) {
  const usage = 'usage: settings-names-check.cjs <release-settings.json> --names <app-env-names.json>';
  const args = { settings: '', names: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--names') {
      if (args.names || index + 1 >= argv.length || argv[index + 1].startsWith('-')) throw new Error(usage);
      args.names = argv[++index];
    } else if (!arg.startsWith('-') && !args.settings) args.settings = arg;
    else throw new Error(usage);
  }
  if (!args.settings || !args.names) throw new Error(usage);
  return args;
}

function main(argv) {
  let result;
  try {
    const args = parseArgs(argv);
    result = checkSettings(readJson(args.settings, 'settings'), readJson(args.names, 'names'));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result.verdict === 'PASS' ? 0 : 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { NAMES_SCHEMA, REASONS, SETTINGS_SCHEMA, checkSettings };
