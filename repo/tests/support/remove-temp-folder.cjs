'use strict';

// Removes a test's temp folder, retrying while a file in it is still held, on every Node version, then
// throws naming the folder (repo/scripts/toolkit-held-remove.cjs says how and why).

const fs = require('node:fs');
const { removeHeld } = require('../../scripts/toolkit-held-remove.cjs');

function removeTempFolder(dir, { timeoutMs } = {}) {
  removeHeld(dir, { timeoutMs, what: 'the test temp folder' });
}

// For tests of a held file: a node -e script that opens argv[1], prints "held" (and writes the file
// argv[3] when given) and closes it argv[2] ms later (a second when not given). On Windows the open
// shares nothing (libuv's UV_FS_O_EXLOCK, 0x10000000), the way Windows can hold a just-run exe, so
// nothing can delete the file until it closes; elsewhere it is a plain open, which never blocks a
// delete. The open retries briefly in case something else (a virus scan of a just-copied file) holds
// the file first.
const HOLD_FILE = [
  "const fs = require('node:fs');",
  'const end = Date.now() + 5000;',
  'let fd;',
  `for (;;) { try { fd = fs.openSync(process.argv[1], fs.constants.O_RDONLY | ${process.platform === 'win32' ? '0x10000000' : '0'}); break; } catch (error) { if (Date.now() > end) throw error; } }`,
  "process.stdout.write('held');",
  'if (process.argv[3]) fs.writeFileSync(process.argv[3], "held");',
  'setTimeout(() => fs.closeSync(fd), Number(process.argv[2]) || 1000);',
].join('\n');

// Holds `file` from another process for `holdMs`, returning once it is held, so a test can start the
// hold at the very moment a removal starts. `released` settles when the holder has let go and
// exited; await it before the test ends.
function holdFile(file, holdMs = 1000) {
  const { spawn } = require('node:child_process');
  const { once } = require('node:events');
  const marker = `${file}.holding`;
  const holder = spawn(process.execPath, ['-e', HOLD_FILE, file, String(holdMs), marker], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const released = once(holder, 'exit');
  const end = Date.now() + 10_000;
  while (!fs.existsSync(marker)) {
    if (Date.now() > end) { holder.kill(); throw new Error(`no hold on ${file} within 10 s`); }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  fs.unlinkSync(marker); // not rmSync, which a test may be watching
  return { released };
}

// Watches fs.rmSync for the test: the first removal of a folder `match` names (a path, or a test of
// the path) holds held.bin in it (written then, unless the test put one there first, as a removal that
// checks what the folder holds needs) for `holdMs` from another process before the real removal runs,
// as Windows can hold a file just as a script removes its folder. Returns { target, hold }
// once that removal has started (target null before); await hold.released before the test ends.
function holdOnRemove(t, match, holdMs = 300) {
  const path = require('node:path');
  const rmSync = fs.rmSync;
  const seen = { target: null, hold: null };
  const wanted = typeof match === 'function' ? match : target => path.resolve(target) === path.resolve(match);
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (!seen.hold && wanted(target)) {
      const file = path.join(target, 'held.bin');
      if (!fs.existsSync(file)) fs.writeFileSync(file, 'held');
      seen.target = target;
      seen.hold = holdFile(file, holdMs);
    }
    return rmSync.call(fs, target, options);
  });
  return seen;
}

module.exports = Object.freeze({ HOLD_FILE, holdFile, holdOnRemove, removeTempFolder });
