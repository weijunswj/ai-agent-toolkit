'use strict';

// Test-only observations of merged decisions. Never a production answer writer.
const fs = require('node:fs');
const governance = require('../../scripts/toolkit-governance-state.cjs');
const { recordMerged } = require('../toolkit-governed-fixture-support.cjs');
function seedMerged(cwd, command, { registryOptions = {}, commit = undefined } = {}) {
  const identity = governance.readIdentity(cwd), repository = governance.remoteSlug(identity.remote);
  const binding = command === 'enable' ? {
    schema: 'toolkit.programme-binding.v2', repository, governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-FX-' }],
    store: { kind: 'github', repository: 'example-owner/evidence-store', branch: 'main', path: 'state/' }, required_checks: ['validate'],
  } : { schema: 'toolkit.programme-binding.v2', repository, governance: 'disabled' };
  recordMerged(cwd, { registryPath: registryOptions.registryPath, home: registryOptions.userHome, text: JSON.stringify(binding), commit });
  return { hold: false, reason: 'decided', state: governance.governanceState(cwd, registryOptions) };
}
// How many times work() reads the disk: what a local answer costs, whatever else the computer is doing.
const READS = ['accessSync', 'existsSync', 'lstatSync', 'openSync', 'readdirSync', 'readFileSync', 'readlinkSync', 'realpathSync', 'statSync'];
function fileReads(work) {
  const saved = Object.fromEntries(READS.map(name => [name, fs[name]]));
  let reads = 0;
  for (const name of READS) fs[name] = Object.assign((...args) => { reads += 1; return saved[name](...args); }, saved[name]);
  try { work(); } finally { Object.assign(fs, saved); }
  return reads;
}
module.exports = Object.freeze({ fileReads, seedMerged });
