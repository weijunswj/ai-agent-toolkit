'use strict';

// A usable test config (.github/toolkit-tests.json, schema toolkit-tests/v1) for a scratch checkout:
// the node --test piece, no ignores, setup, services or secrets, one rest shard per system, and any
// key the test gives in place of those; budgets are empty unless given.

const fs = require('node:fs');
const path = require('node:path');
const { CONFIG_REL, CONFIG_SCHEMA } = require('../../scripts/test-split/config.cjs');

function testConfig(overrides = {}) {
  return {
    schema: CONFIG_SCHEMA,
    pieces: [{ runner: 'node-test' }],
    unclaimed_ignores: [],
    setup: false,
    services: {},
    secrets: [],
    budgets: {},
    systems: { linux: { shards: [{ id: 'linux-1', rest: true }] }, windows: { shards: [{ id: 'windows-1', rest: true }] } },
    ...overrides,
  };
}

function writeTestConfig(root, overrides = {}) {
  const file = path.join(root, ...CONFIG_REL.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const config = testConfig(overrides);
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

module.exports = Object.freeze({ CONFIG_REL, testConfig, writeTestConfig });
