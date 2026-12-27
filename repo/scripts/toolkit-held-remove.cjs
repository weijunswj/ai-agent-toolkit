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
const path = require('node:path');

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

// What a file or folder holds, path by path, a folder before what is in it: the mark of each file (its size and modified
// time, unless `mark` says another), and FOLDER for each folder. A link is a file and is never followed. A caller compares
// it with a later look, so that nothing that came or changed in between is removed. Null when part of it cannot be read or
// it holds more entries than `limit`.
const FOLDER = 'folder';
function folderContents(target, { fs = nodeFs, limit = Infinity, mark = stat => `${stat.size}:${stat.mtimeMs}` } = {}) {
  const found = new Map();
  const stack = [target];
  while (stack.length) {
    const current = stack.pop();
    if (found.size > limit) return null;
    try {
      const stat = fs.lstatSync(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) { found.set(current, mark(stat)); continue; }
      found.set(current, FOLDER);
      for (const name of fs.readdirSync(current)) stack.push(path.join(current, name));
    } catch { return null; }
  }
  return found;
}

module.exports = Object.freeze({ FOLDER, HELD_CODES, TIMEOUT_MS, folderContents, removeHeld });
