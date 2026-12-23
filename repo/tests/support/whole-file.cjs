'use strict';

// A file several test programs share at once: one replaces it in one step, so no other ever reads half of it.
// On Windows a file can be refused for a moment while another program reads or replaces it, so both are tried
// again until HELD_MS has passed, and then the refusal is thrown. Anywhere else a refusal means what it says.
const fs = require('node:fs');
const path = require('node:path');

const HELD_CODES = new Set(['EACCES', 'EBUSY', 'EPERM']);
const HELD_MS = 10000;
const RETRY_MS = 10;

function whileHeld(work) {
  const until = Date.now() + HELD_MS;
  for (;;) {
    try { return work(); } catch (error) {
      if (process.platform !== 'win32' || !HELD_CODES.has(error.code) || Date.now() > until) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
    }
  }
}

function readWhole(file) {
  return whileHeld(() => fs.readFileSync(file, 'utf8'));
}

function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const beside = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(beside, text, 'utf8');
  whileHeld(() => fs.renameSync(beside, file));
}

module.exports = { readWhole, writeWhole };
