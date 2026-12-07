'use strict';

// Removes a file or folder, retrying while something still holds a file in it. Windows can hold a
// just-run exe, or a file another process still has open, for a moment after it is done with it
// (EBUSY or EPERM, and ENOTEMPTY for its folder). fs.rmSync's own maxRetries does not cover this on
// every version: Node 22 retries a held file, Node 24 gives up on it at once. So this loop retries on
// any version, every 100 ms until the deadline, then throws naming the path. It retries the codes
// maxRetries retries (a short run out of file handles too), and no others; any other error, and a
// missing path when force is off, is thrown at once, untouched. `fs` is the file system to use (a
// caller's own, where it takes one). `beforeRetry`, when given, runs after each wait and before the
// next try; an error it throws stops the retries and is thrown as it is (a caller that checks the path
// again uses it to keep a path that changed while it waited).

const nodeFs = require('node:fs');

const HELD_CODES = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM']);
const RETRY_MS = 100;
const TIMEOUT_MS = 10_000;

function removeHeld(target, { timeoutMs = TIMEOUT_MS, recursive = true, force = true, what = 'the folder', fs = nodeFs, beforeRetry = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      fs.rmSync(target, { recursive, force });
      return;
    } catch (error) {
      if (!HELD_CODES.has(error.code)) throw error;
      if (Date.now() >= deadline) {
        throw Object.assign(new Error(`Could not remove ${what} ${target}: still failing after ${timeoutMs} ms of retries (${error.message})`, { cause: error }), { code: error.code });
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS);
      if (beforeRetry) beforeRetry();
    }
  }
}

module.exports = Object.freeze({ HELD_CODES, TIMEOUT_MS, removeHeld });
