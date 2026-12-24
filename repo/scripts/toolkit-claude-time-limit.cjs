'use strict';

// Ends a Claude Code hook that is still working when its own time is up, with an answer of its own.
//
// The failure it prevents: a hook's check is one long call (loading modules, reading files), so on a computer at full
// load, or with a file that never finishes loading, nothing in it can look at the clock. Claude Code then stops the
// hook at the limit in hooks.json, throws away whatever it printed, and either runs the call unchecked or refuses it
// in the app's own words (seen on Claude Code 2.1.355, 24 Dec 2026). A second thread keeps the time instead: at
// `ms` after the process started it prints `answer` and ends the process, so the hook's own words reach the agent.
//
//   const mine = timeLimit({ ms, answer });
//   ... the check ...
//   mine();      // before printing; from here on the limit stays quiet
//
// Only one side ever answers: whoever takes the answer first prints it, and the other prints nothing. An empty
// `answer` ends the hook with nothing said, which lets the call run: for a call no check here needs to hold. A
// computer that cannot start the thread leaves the app's own limit, which hooks.json sets to refuse.

const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, workerData } = require('node:worker_threads');

// The second thread's whole work. It writes with fs.writeSync, since the main thread may never be free to pass on output.
function keepTime({ taken, left, answer }) {
  setTimeout(() => {
    if (Atomics.compareExchange(taken, 0, 0, 1) !== 0) return;
    try { if (answer) fs.writeSync(1, answer); } finally { process.kill(process.pid, 'SIGKILL'); }
  }, left);
}

function timeLimit({ ms, answer = '' }) {
  const taken = new Int32Array(new SharedArrayBuffer(4));
  try {
    const keeper = new Worker(path.join(__dirname, 'toolkit-claude-time-limit.cjs'), { workerData: { keepTime: true, taken, left: Math.max(0, ms - performance.now()), answer } });
    keeper.on('error', () => { /* no limit of its own: the app's stands */ });
    keeper.unref();
  } catch { /* the same */ }
  return () => {
    // The thread has the answer: wait for it to print that and end this process, never print a second one.
    if (Atomics.compareExchange(taken, 0, 0, 1) !== 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  };
}

if (!isMainThread && workerData?.keepTime === true) keepTime(workerData);

module.exports = Object.freeze({ timeLimit });
