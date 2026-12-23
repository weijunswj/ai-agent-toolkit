'use strict';

// Ways a hook test pack run loses an answer, for repo/tests/toolkit-hook-pack-answers.test.cjs.
//   As a thread file it is the pack's real hook thread (toolkit-hook-pack-starter.cjs) with one fault,
//   named by workerData { fault, at }: `at` counts the hook starts on that thread from 1.
//   As a preload (node -r) it ends the runner itself at its first hook start, as HOOK_PACK_RUNNER_FAULT says.

const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const fillMemory = () => { for (const held of [[]]) for (;;) held.push(new Array(1e5).fill(held.length)); };

if (isMainThread) {
  const fault = process.env.HOOK_PACK_RUNNER_FAULT;
  if (fault) Worker.prototype.postMessage = () => (fault === 'memory' ? fillMemory() : process.exit(0));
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
