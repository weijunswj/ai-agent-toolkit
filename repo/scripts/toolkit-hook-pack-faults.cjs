'use strict';

// The faults a hook test pack row can put into the plugin copy its hooks run from (repo/scripts/toolkit-hook-pack.cjs,
// `fault` in repo/tests/hook-pack/README.md): their names, what a row must say for each, and how a file is broken.

const fs = require('node:fs');
const path = require('node:path');

const SLOW_COMPUTER = path.resolve(__dirname, '..', 'tests', 'support', 'slow-computer.cjs').replace(/\\/g, '/');
const FAULTS = Object.freeze(['deleted-plugin-root', 'remove-file', 'throw-module', 'empty-module', 'zero-file', 'stall-module', 'end-module', 'bad-json', 'empty-input', 'next-release']);
const SCRIPT = /^repo\/scripts\/[A-Za-z0-9._-]+$/;
const SCRIPT_OR_CONTRACT = /^repo\/(?:scripts|contracts\/[a-z-]+)\/[A-Za-z0-9._-]+$/;
const LONGEST_LATE_MS = 115000;

// How each fault that names a file breaks it.
const BREAKS = Object.freeze({
  'remove-file': file => fs.rmSync(file, { force: true }),
  'throw-module': file => fs.writeFileSync(file, "'use strict';\nthrow new Error('hook pack fault: this module throws when loaded');\n"),
  // A 0-byte file, as a module can look while an update rewrites it: it loads with no exports.
  'empty-module': file => fs.writeFileSync(file, ''),
  // Its length kept and every byte zero, as a power cut can leave a file whose text never reached the disk.
  'zero-file': file => fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size)),
  'stall-module': file => fs.writeFileSync(file, "'use strict';\nfor (;;) { /* hook pack fault: this module never finishes loading */ }\n"),
  // The process ends at once with no answer, as Node ends one that runs out of memory.
  'end-module': file => fs.writeFileSync(file, "'use strict';\nprocess.abort(); // hook pack fault: this module ends the process\n"),
});
const breaksFile = fault => Object.hasOwn(BREAKS, fault.type);
const breakFile = (fault, file) => BREAKS[fault.type](file);

// What is wrong with a row's fault, as a list of sentences.
function faultErrors(fault) {
  const errors = [];
  if (!FAULTS.includes(fault?.type)) return [`fault.type must be one of ${FAULTS.join(', ')}`];
  const named = pattern => typeof fault.file === 'string' && pattern.test(fault.file);
  if (['remove-file', 'empty-module', 'zero-file'].includes(fault.type)) {
    if (!named(SCRIPT_OR_CONTRACT)) errors.push('this fault names a file under repo/scripts or in a folder of repo/contracts');
  } else if (breaksFile(fault) && !named(SCRIPT)) errors.push('this fault names a file under repo/scripts');
  const { late } = fault;
  if (late !== undefined && (fault.type !== 'stall-module' || typeof late?.script !== 'string' || !Number.isInteger(late.ms) || late.ms < 1 || late.ms > LONGEST_LATE_MS)) errors.push(`fault.late goes with stall-module: { script, ms }, with ms from 1 to ${LONGEST_LATE_MS}`);
  return errors;
}

// The environment that makes one hook's process this much older than it is, so its own time limit comes without the wait.
function lateEnvironment({ script, ms }, nodeOptions) {
  return { SLOW_ONLY: script, SLOW_LATE_MS: String(ms), NODE_OPTIONS: [nodeOptions, `--require "${SLOW_COMPUTER}"`].filter(Boolean).join(' ') };
}

module.exports = Object.freeze({ FAULTS, breakFile, breaksFile, faultErrors, lateEnvironment });
