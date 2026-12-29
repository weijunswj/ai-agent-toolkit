'use strict';

// A repository's test config for the test-split engine: .github/toolkit-tests.json, schema
// toolkit-tests/v1. One file holds everything the engine and the rendered Toolkit Tests workflow
// (.github/workflows/toolkit-tests.yml) need from the repository:
//
//   pieces             the runner pieces the repository binds, each { "runner": <name>, ...options }:
//                      { "runner": "node-test" }, { "runner": "unittest", "dirs": [...] } or
//                      { "runner": "generic", "id", "pattern", "command", "count" } (pieces/generic.cjs)
//   unclaimed_ignores  the unclaimed-tests check's answers, { glob, tool?, reason } (unclaimed.cjs)
//   setup              true when each test leg runs the repository's own setup composite action,
//                      .github/actions/toolkit-test-setup, after checkout and Node; false for none
//   history            how much of the history each test leg fetches: "whole" (also when the key is not
//                      there) or "one-commit", for a repository whose tests make the old commits they read
//   services           service containers for the Linux legs, by name: { image, ports?, env?, options? }
//   secrets            names of repository secrets the legs' test step gets as environment values
//   systems            the legs per system (linux, windows): named shards and one rest shard
//   budgets            the per-file time budgets per system, with reasoned raises
//   durations_seconds  the last measured time per unit per system, which balances the legs
//
// The legs, budgets and durations are the shard manifest the engine reads (engine.manifestErrors);
// this module reads the rest. Both readers are default-deny: an unknown key, or a value outside the
// shape above, is an error, and the render writes nothing from a config with one. Pure, apart from
// loadConfig, which reads the file.

const fs = require('node:fs');
const path = require('node:path');
const nodeTest = require('./pieces/node-test.cjs');
const { unittestPiece, dirsErrors } = require('./pieces/unittest.cjs');
const { genericPiece, declarationErrors } = require('./pieces/generic.cjs');
const { ignoreErrors } = require('./unclaimed.cjs');

const CONFIG_REL = '.github/toolkit-tests.json';
const CONFIG_SCHEMA = 'toolkit-tests/v1';
// The composite action a leg runs when `setup` is true; the repository owns it.
const SETUP_ACTION = '.github/actions/toolkit-test-setup';
const KEYS = Object.freeze(['budgets', 'description', 'durations_seconds', 'history', 'pieces', 'schema', 'secrets', 'services', 'setup', 'systems', 'unclaimed_ignores']);
const OPTIONAL = new Set(['description', 'durations_seconds', 'history']);
const HISTORY = Object.freeze(['whole', 'one-commit']);
const RUNNERS = Object.freeze(['generic', 'node-test', 'unittest']);
const SERVICE_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const SERVICE_KEYS = new Set(['env', 'image', 'options', 'ports']);
// An image reference: a name with optional registry and folders, then a tag, a digest or both.
const IMAGE = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*){0,3}(?::[A-Za-z0-9][A-Za-z0-9._-]{0,127})?(?:@sha256:[0-9a-f]{64})?$/;
const PORT = /^[1-9][0-9]{0,4}:[1-9][0-9]{0,4}$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
// Literal values only: no expression, quote, backslash or line break reaches the workflow text.
const ENV_VALUE = /^[A-Za-z0-9 _.,:/@=+-]{0,200}$/;
const OPTIONS = /^[A-Za-z0-9 _.,:/=+-]{1,500}$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Every problem with one piece declaration.
function pieceErrors(entry, label) {
  if (!isObject(entry) || typeof entry.runner !== 'string' || !RUNNERS.includes(entry.runner)) return [`${label} must be an object whose runner is one of ${RUNNERS.join(', ')}`];
  const { runner, ...options } = entry;
  const keys = Object.keys(options).sort().join(',');
  if (runner === 'node-test') return keys ? [`${label}: the node-test runner takes no options`] : [];
  if (runner === 'unittest') {
    if (keys !== 'dirs') return [`${label}: the unittest runner takes exactly dirs`];
    return dirsErrors(options.dirs).map((error) => `${label}: ${error}`);
  }
  return declarationErrors(options).map((error) => `${label}: ${error}`);
}

function serviceErrors(services) {
  if (!isObject(services)) return ['services must be an object of service containers by name'];
  const errors = [];
  for (const [name, service] of Object.entries(services)) {
    const label = `service ${name}`;
    if (!SERVICE_NAME.test(name)) errors.push(`${label}: a name is 1 to 40 lower-case letters, digits and dashes`);
    if (!isObject(service) || Object.keys(service).some((key) => !SERVICE_KEYS.has(key))) {
      errors.push(`${label} must be an object with image and optionally ports, env and options`);
      continue;
    }
    if (typeof service.image !== 'string' || !IMAGE.test(service.image)) errors.push(`${label}: image must be a plain image name with a tag or digest`);
    if (service.ports !== undefined && (!Array.isArray(service.ports) || !service.ports.length || service.ports.some((port) => typeof port !== 'string' || !PORT.test(port)))) errors.push(`${label}: ports must be a list of host:container port pairs`);
    if (service.env !== undefined) {
      if (!isObject(service.env)) errors.push(`${label}: env must be an object of names and literal values`);
      else for (const [key, value] of Object.entries(service.env)) {
        if (!ENV_NAME.test(key) || typeof value !== 'string' || !ENV_VALUE.test(value)) errors.push(`${label}: env ${key} needs an upper-case name and a plain literal value`);
      }
    }
    if (service.options !== undefined && (typeof service.options !== 'string' || !OPTIONS.test(service.options))) errors.push(`${label}: options must be one line of plain container options`);
  }
  return errors;
}

function secretErrors(secrets) {
  if (!Array.isArray(secrets)) return ['secrets must be a list of secret names'];
  const errors = [];
  secrets.forEach((name, index) => {
    if (typeof name !== 'string' || !ENV_NAME.test(name) || name.startsWith('GITHUB_')) errors.push(`secrets ${index + 1} must be an upper-case secret name that does not start with GITHUB_`);
    else if (secrets.indexOf(name) !== index) errors.push(`secrets ${index + 1}: ${name} is listed twice`);
  });
  return errors;
}

// Every problem with the parts of the config this module reads; empty when they are usable.
// engine.manifestErrors checks the legs, budgets and durations.
function configErrors(config) {
  if (!isObject(config)) return ['the test config is not a JSON object'];
  const errors = [];
  if (config.schema !== CONFIG_SCHEMA) errors.push(`schema must be ${CONFIG_SCHEMA}`);
  for (const key of Object.keys(config)) if (!KEYS.includes(key)) errors.push(`unknown key ${key}`);
  for (const key of KEYS) if (!OPTIONAL.has(key) && !Object.hasOwn(config, key)) errors.push(`${key} is missing`);
  if (config.description !== undefined && typeof config.description !== 'string') errors.push('description must be text');
  if (!Array.isArray(config.pieces) || !config.pieces.length) errors.push('pieces must be a non-empty list of runner pieces');
  else config.pieces.forEach((entry, index) => errors.push(...pieceErrors(entry, `piece ${index + 1}`)));
  if (Object.hasOwn(config, 'unclaimed_ignores')) errors.push(...ignoreErrors(config.unclaimed_ignores));
  if (Object.hasOwn(config, 'history') && !HISTORY.includes(config.history)) errors.push(`history must be one of ${HISTORY.join(', ')}`);
  if (Object.hasOwn(config, 'setup') && typeof config.setup !== 'boolean') errors.push('setup must be true or false');
  if (Object.hasOwn(config, 'services')) errors.push(...serviceErrors(config.services));
  if (Object.hasOwn(config, 'secrets')) errors.push(...secretErrors(config.secrets));
  return errors;
}

function assertConfig(config) {
  const errors = configErrors(config);
  if (errors.length) throw new Error(`The test config ${CONFIG_REL} is not usable:\n- ${errors.join('\n- ')}`);
  return config;
}

// The runner pieces a usable config binds, in its order.
function piecesFrom(config) {
  assertConfig(config);
  return config.pieces.map(({ runner, ...options }) => {
    if (runner === 'node-test') return nodeTest;
    if (runner === 'unittest') return unittestPiece({ dirs: options.dirs });
    return genericPiece(options);
  });
}

function loadConfig(root) {
  return JSON.parse(fs.readFileSync(path.join(root, ...CONFIG_REL.split('/')), 'utf8'));
}

module.exports = Object.freeze({ CONFIG_REL, CONFIG_SCHEMA, KEYS, RUNNERS, SETUP_ACTION, assertConfig, configErrors, loadConfig, piecesFrom });
