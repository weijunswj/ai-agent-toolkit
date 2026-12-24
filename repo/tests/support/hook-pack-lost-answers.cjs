'use strict';

// Ways a hook test pack run loses an answer, for repo/tests/toolkit-hook-pack-answers.test.cjs.
//   As a thread file it is the pack's real hook thread (toolkit-hook-pack-starter.cjs) with one fault,
//   named by workerData { fault, at }: `at` counts the hook starts on that thread from 1.
//   With `notes` and `release` its clock is moved instead: every open hook's limit comes the moment the first hook has
//   ended, each stop sent is written to `notes` and not carried out, and `release` is written once the limits came.
//   As a preload (node -r) it ends the runner itself at its first hook start, as HOOK_PACK_RUNNER_FAULT says.

const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const fillMemory = () => { for (const held of [[]]) for (;;) held.push(new Array(1e5).fill(held.length)); };

// The number a stop is sent to says nothing of which program holds it, so each note says what this thread knew of the
// hook then: that it had ended, or still ran.
function moveClock({ notes, release }) {
  const { spawn } = childProcess;
  const later = global.setTimeout;
  const hooks = new Map(), limits = [];
  const note = number => { const hook = hooks.get(Number(number)); fs.appendFileSync(notes, `${hook.exitCode === null && hook.signalCode === null ? 'still ran' : 'had ended'}\n`); };
  global.setTimeout = limit => { limits.push(limit); return later(() => {}, 0); };
  process.kill = number => note(Math.abs(number));
  childProcess.spawn = (file, args, options) => {
    if (/taskkill/.test(file)) { note(args[args.indexOf('/pid') + 1]); return new EventEmitter(); }
    const hook = spawn(file, args, options);
    hooks.set(hook.pid, hook);
    hook.once('exit', () => { for (const limit of limits.splice(0)) limit(); fs.writeFileSync(release, ''); });
    return hook;
  };
}

if (isMainThread) {
  const fault = process.env.HOOK_PACK_RUNNER_FAULT;
  if (fault) Worker.prototype.postMessage = () => (fault === 'memory' ? fillMemory() : process.exit(0));
} else if (workerData?.notes) {
  moveClock(workerData);
  require('../../scripts/toolkit-hook-pack-starter.cjs');
} else {
  const { fault, at } = workerData || {};
  const real = childProcess.spawn;
  const post = parentPort.postMessage.bind(parentPort);
  const failure = code => Object.assign(new Error(`spawn ${code}`), { code, syscall: 'spawn' });
  if (fault === 'dies at the start') throw new Error('the thread cannot load');
  let starts = 0;
  let asked = 0;
  childProcess.spawn = (file, ...rest) => {
    if (/taskkill/.test(file)) { if (fault === 'the stop program cannot start') throw failure('ENOMEM'); return real(file, ...rest); }
    starts += 1;
    if (starts !== at) return real(file, ...rest);
    // Node's own shape for too many open files: a child with no streams, whose error comes next.
    if (fault === 'too many open files') { const child = new EventEmitter(); process.nextTick(() => child.emit('error', failure('EMFILE'))); return child; }
    if (fault === 'no memory to start') throw failure('ENOMEM');
    if (fault === 'program missing') return real(`${file}-is-missing`, ...rest);
    if (fault === 'thread out of memory') fillMemory();
    if (fault === 'thread dies') process.exit();
    return real(file, ...rest);
  };
  parentPort.on('message', () => { asked += 1; });
  parentPort.postMessage = message => {
    if (fault === 'never answers' && message.id === at - 1) return;
    post(message);
    if (fault === 'answers twice') post({ id: message.id, failure: 'a second answer' });
    // Idle between two cases: nothing is waiting when the thread goes.
    if (fault === 'thread dies between two cases' && asked === at) setTimeout(() => process.exit(), 0);
  };
  require('../../scripts/toolkit-hook-pack-starter.cjs');
}
