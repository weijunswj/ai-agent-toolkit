'use strict';

// Loaded in front of a hook (node --require), makes it run as on a computer at full load:
//   SLOW_LOAD     a module's file name: loading it never ends; `start`: the hook itself never gets to start;
//                 `crash`: it ends at once with an error; `input`: reading what the host sent never ends
//   SLOW_LATE_MS  the process is this much older than it is, so a time limit comes without the wait
//   SLOW_ONLY     the only script, by its file name, that any of this is for
// Nothing here answers for the hook: what is printed is the hook's own.

const fs = require('node:fs');
const Module = require('node:module');
const { isMainThread } = require('node:worker_threads');

const { SLOW_LOAD, SLOW_LATE_MS, SLOW_ONLY } = process.env;
const never = () => { for (;;) { /* never ends */ } };

if (isMainThread && (!SLOW_ONLY || String(process.argv[1]).endsWith(SLOW_ONLY))) {
  if (SLOW_LATE_MS) {
    const real = performance.now.bind(performance);
    performance.now = () => real() + Number(SLOW_LATE_MS);
  }
  if (SLOW_LOAD === 'start') never();
  if (SLOW_LOAD === 'crash') throw new Error('the hook could not load');
  if (SLOW_LOAD === 'input') {
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...rest) => (file === 0 ? never() : read(file, ...rest));
  }
  const load = Module._load;
  Module._load = function slowLoad(name, ...rest) {
    if (SLOW_LOAD && String(name).endsWith(SLOW_LOAD)) never();
    return load.call(this, name, ...rest);
  };
}
