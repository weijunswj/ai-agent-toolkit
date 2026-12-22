'use strict';

// A program that keeps starting itself, as the push that called itself did (17 Dec 2026), for the probe
// runner's test only. Each one writes its pid as a file in the folder it is given, starts the next in a
// session of its own, and then waits (`stay`) or ends at once, leaving the next with no parent (`hand-on`).
// It is bounded by itself too, so a broken runner cannot fill the computer: the chain ends after MOST
// programs, and each one ends after LIFE_MS.
//   node starts-itself.cjs <folder> <stay|hand-on> [<number so far>]
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const MOST = 12;
const LIFE_MS = 90 * 1000;

const [folder, kind, so = '1'] = process.argv.slice(2);
const number = Number(so);
fs.writeFileSync(path.join(folder, String(process.pid)), so);
if (number < MOST) {
  const next = spawn(process.execPath, [__filename, folder, kind, String(number + 1)], { detached: true, stdio: 'ignore', windowsHide: true });
  next.on('error', () => {});
  next.unref();
}
if (kind === 'stay' || number === MOST) setTimeout(() => {}, LIFE_MS);
