'use strict';

// Loaded into Codex plugin setup (--require) by the slow-list tests, so that neither a slow program start nor a busy
// computer can change what they test. Three things come from the stand-in Codex (fake-codex-cli.cjs), not from a clock:
// - setup, once it has started `plugin add`, goes on only when that add says it is at work (`add-started`);
// - the add's time limit passes when the slow list says so (`limit-passed`), and not before;
// - `add-end-seen` tells the stand-in that setup has been told the add ended.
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

children.spawn = (program, args, options) => {
  const child = spawn(program, args, options);
  if (!args.join(' ').includes('plugin add ')) return child;
  child.on('exit', () => fs.writeFileSync(beside('add-end-seen'), ''));
  const until = now() + 25000;
  while (!fs.existsSync(beside('add-started'))) {
    if (now() > until) throw new Error('the stand-in add did not start');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  return child;
};
