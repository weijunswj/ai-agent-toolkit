'use strict';

// Loaded into Codex plugin setup (--require): ends the setup process right after its Nth step (CODEX_TEST_CUT_AFTER),
// the way a closed app or a time limit does, so no code of setup runs after it. A step is one write of setup's record
// or one Codex command that changes something; reads change nothing, so a cut after a read is the same as one after the
// step before it. Every step's name goes to cut-steps.log, so a test can also check which steps a whole run has.
const fs = require('node:fs');
const path = require('node:path');
const children = require('node:child_process');

const home = process.env.CODEX_HOME;
const cutAfter = Number(process.env.CODEX_TEST_CUT_AFTER || 0);
const { renameSync } = fs;
const { spawn, spawnSync } = children;
let count = 0;

function step(name) {
  count += 1;
  fs.appendFileSync(path.join(home, 'cut-steps.log'), `${name}\n`);
  if (count === cutAfter) process.exit(70);
}

function waitForFile(name) {
  const until = Date.now() + 60000;
  while (!fs.existsSync(path.join(home, name))) {
    if (Date.now() > until) throw new Error(`the stand-in Codex never wrote ${name}`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

fs.renameSync = (from, to) => {
  renameSync(from, to);
  if (path.basename(to) !== 'ai-agent-toolkit-setup-journal.json') return;
  const entry = JSON.parse(fs.readFileSync(to, 'utf8'));
  step(`record ${entry.status === 'in-progress' ? entry.step : entry.status}`);
};

children.spawnSync = (program, args, options) => {
  const result = spawnSync(program, args, options);
  const [, change] = /\b(plugin (?:marketplace )?(?:add|remove)) /.exec((args || []).join(' ')) || [];
  if (change) step(change);
  return result;
};

children.spawn = (program, args, options) => {
  const child = spawn(program, args, options);
  if (!args.join(' ').includes('plugin add ')) return child;
  waitForFile('add-started');
  step('plugin add at work');
  waitForFile('add-done');
  step('plugin add landed');
  return child;
};
