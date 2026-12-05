'use strict';

// Removes a test's temp folder, retrying while a file in it is still held. Windows can hold a
// just-run exe, or a file another process still has open, for a moment after the test is done with
// it (EBUSY or EPERM, and ENOTEMPTY for its folder). fs.rmSync's own maxRetries does not cover this
// on every version: Node 22 retries a held file, Node 24 gives up on it at once. So this loop
// retries on any version, every 100 ms until the deadline, then throws naming the folder. It
// retries the codes maxRetries retries (a short run out of file handles too), and no others.

const fs = require('node:fs');

const HELD_CODES = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM']);
const RETRY_MS = 100;
const TIMEOUT_MS = 10_000;

function removeTempFolder(dir, { timeoutMs = TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!HELD_CODES.has(error.code)) throw error;
      if (Date.now() >= deadline) {
        throw Object.assign(new Error(`Could not remove the test temp folder ${dir}: still failing after ${timeoutMs} ms of retries (${error.message})`, { cause: error }), { code: error.code });
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
    }
  }
}

// For tests of a held file: a node -e script that opens argv[1], prints "held" and closes it a
// second later. On Windows the open shares nothing (libuv's UV_FS_O_EXLOCK, 0x10000000), the way
// Windows can hold a just-run exe, so nothing can delete the file until it closes; elsewhere it is
// a plain open, which never blocks a delete. The open retries briefly in case something else (a
// virus scan of a just-copied file) holds the file first.
const HOLD_FILE = [
  "const fs = require('node:fs');",
  'const end = Date.now() + 5000;',
  'let fd;',
  `for (;;) { try { fd = fs.openSync(process.argv[1], fs.constants.O_RDONLY | ${process.platform === 'win32' ? '0x10000000' : '0'}); break; } catch (error) { if (Date.now() > end) throw error; } }`,
  "process.stdout.write('held');",
  'setTimeout(() => fs.closeSync(fd), 1000);',
].join('\n');

module.exports = Object.freeze({ HOLD_FILE, removeTempFolder });
