'use strict';

// Runs a hook script's main() as its command does (processStart: its deadline counts from the process
// start), with the process clock moved to `clockMs` since the start. performance.now() is the time
// since the process started, so this stands in for a hook process that has already run that long.
// The clock still moves at its real rate; both the clock and stdout are put back before it returns.
// Returns the hook's answer (its one JSON stdout line).

const { performance } = require('node:perf_hooks');

function runMain(hook, event, input, options, clockMs) {
  const own = Object.getOwnPropertyDescriptor(performance, 'now');
  const realNow = performance.now.bind(performance);
  const offset = clockMs - realNow();
  const write = process.stdout.write;
  let out = '';
  Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => realNow() + offset });
  process.stdout.write = chunk => { out += chunk; return true; };
  let status;
  try { status = hook.main(['--event', event], () => JSON.stringify(input), { ...options, processStart: true }); } finally {
    process.stdout.write = write;
    if (own) Object.defineProperty(performance, 'now', own); else delete performance.now;
  }
  if (status !== 0) throw new Error(`main returned ${status}`);
  return JSON.parse(out);
}

module.exports = { runMain };
