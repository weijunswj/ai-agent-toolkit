'use strict';

// Loaded into Claude plugin setup (--require) by the slow-list tests, so that neither a slow program start nor a busy
// computer can change what they test. For setup, time stands still; what moves it comes from the stand-in Claude
// (claude-plugin-run.cjs), whose folder TOOLKIT_TEST_FAKE_CLAUDE_DIR names:
// - setup, once it has started a plugin command, goes on only when that command says it is at work (`mutation.pid`);
// - the command's time limit passes when the slow list says so (`limit-passed`), and not before;
// - `command-end-seen` tells the stand-in that setup has been told the command ended.
const fs = require('node:fs');
const path = require('node:path');
const children = require('node:child_process');

const GIVE_UP_MS = 60000; // only ends a run whose stand-in never started
const beside = (name) => path.join(process.env.TOOLKIT_TEST_FAKE_CLAUDE_DIR, name);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const now = Date.now;
const { spawn } = children;
const startTimer = globalThis.setTimeout;
const started = now();

Date.now = () => started + (fs.existsSync(beside('limit-passed')) ? Number(process.env.CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS) : 0);

// A wait of 0 ms runs out before Node can pass on an exit, so setup's own turn for that exit is what the tests see.
globalThis.setTimeout = (run, ms, ...rest) => {
  const timer = startTimer(run, ms, ...rest);
  if (ms <= 0) pause(20);
  return timer;
};

children.spawn = (program, args, options) => {
  if (!/ plugin (?:install|update) /.test(args.join(' '))) return spawn(program, args, options);
  for (const name of ['command-done', 'command-stays', 'command-end-seen']) fs.rmSync(beside(name), { force: true }); // an earlier command's
  const child = spawn(program, args, options);
  child.on('exit', () => fs.writeFileSync(beside('command-end-seen'), ''));
  const until = now() + GIVE_UP_MS;
  while (!fs.existsSync(beside('mutation.pid')) || fs.readFileSync(beside('mutation.pid'), 'utf8') !== String(child.pid)) {
    if (now() > until) throw new Error('the stand-in command did not start');
    pause(10);
  }
  return child;
};
