'use strict';

// Loaded into Codex plugin setup (--require) by the slow-list tests, so that neither a slow program start nor a busy
// computer can change what they test. Four things come from the stand-in Codex (fake-codex-cli.cjs), not from a clock:
// - setup, once it has started `plugin add`, goes on only when that add says it is at work (`add-started`);
// - the add's time limit passes when the slow list says so (`limit-passed`), and not before;
// - `add-end-seen` tells the stand-in that setup has been told the add ended;
// - a turn setup takes to be told so is over only once it was told, where the stand-in saw the add end (`add-gone`): a
//   busy computer can pass that on some turns later. `end-told-late` makes it do so.
const fs = require('node:fs');
const path = require('node:path');
const children = require('node:child_process');

const beside = (name) => path.join(process.env.CODEX_HOME, name);
const now = Date.now;
const { spawn } = children;

Date.now = () => now() + (fs.existsSync(beside('limit-passed')) ? Number(process.env.CODEX_TOOLKIT_CODEX_PLUGIN_ADD_DEADLINE_MS) : 0);

const startTimer = globalThis.setTimeout;
// A wait of 0 ms runs out before Node can pass on an exit, so setup's own turn for that exit is what the tests see.
globalThis.setTimeout = (run, ms, ...rest) => {
  const timer = startTimer(run, ms, ...rest);
  if (ms <= 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  return timer;
};

const nextTurn = globalThis.setImmediate;
globalThis.setImmediate = (run, ...rest) => nextTurn(function turn() {
  if (fs.existsSync(beside('add-gone')) && !fs.existsSync(beside('add-end-seen'))) nextTurn(turn);
  else run(...rest);
});

children.spawn = (program, args, options) => {
  const child = spawn(program, args, options);
  if (!args.join(' ').includes('plugin add ')) return child;
  if (fs.existsSync(beside('end-told-late'))) {
    const tell = child.emit.bind(child);
    child.emit = (what, ...rest) => (what === 'exit' ? Boolean(startTimer(tell, 500, what, ...rest)) : tell(what, ...rest));
  }
  child.on('exit', () => fs.writeFileSync(beside('add-end-seen'), ''));
  const until = now() + 25000;
  while (!fs.existsSync(beside('add-started'))) {
    if (now() > until) throw new Error('the stand-in add did not start');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  return child;
};
