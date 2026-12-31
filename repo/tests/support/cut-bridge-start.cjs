'use strict';

// Loaded before the bridge (cutOption below): ends that process for good at one write, the way a closed app, a
// stopped hook or a power cut ends a real start. TEST_CUT_AT names the write; without it nothing changes.
// The bridge itself is not changed and does not know.

const children = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { cpSync, renameSync, rmSync, writeFileSync } = fs;
const end = () => { process.kill(process.pid, 'SIGKILL'); for (;;) { /* until the kill lands */ } };
const name = (file) => path.basename(String(file));
const half = (text) => String(text).slice(0, Math.floor(String(text).length / 2));
const setAside = (file) => /^\.current\.backup-/.test(name(file));
const cutWrite = (starts) => { fs.writeFileSync = (file, text, options) => {
  if (!name(file).startsWith(starts)) return writeFileSync(file, text, options);
  writeFileSync(file, half(text), options);
  return end();
}; };

const CUTS = {
  // Half-way through the record of the last look at the remote, or through the update lock.
  'remote-check': () => cutWrite('remote-check.json'),
  lock: () => cutWrite('update.lock'),
  // Between the two renames that replace the hub folder: the old one is set aside, the new one is not there yet.
  'hub-aside': () => { fs.renameSync = (from, to) => { renameSync(from, to); if (name(from) === 'current' && setAside(to)) end(); }; },
  // The same, where Windows refuses the second rename, so the new folder is copied, and ended half-way through that.
  'hub-copy': () => {
    fs.renameSync = (from, to) => {
      if (name(to) === 'current' && name(from).startsWith('.staging-')) throw Object.assign(new Error('refused by the test'), { code: 'EPERM' });
      renameSync(from, to);
    };
    fs.cpSync = (from, to, options) => {
      if (name(to) !== 'current') return cpSync(from, to, options);
      fs.mkdirSync(to);
      fs.copyFileSync(path.join(from, 'manifest.json'), path.join(to, 'manifest.json'));
      writeFileSync(path.join(to, 'state.json'), half(fs.readFileSync(path.join(from, 'state.json'), 'utf8')));
      return end();
    };
  },
  // The new folder is in place and the old one is half deleted.
  'hub-cleanup': () => { fs.rmSync = (file, options) => {
    if (!setAside(file)) return rmSync(file, options);
    rmSync(path.join(file, 'manifest.json'));
    return end();
  }; },
  // The host's own limit for a session start comes while the checks run: the folder has moved, nothing is recorded yet.
  check: () => { const { spawnSync } = children; children.spawnSync = (program, args, options) => {
    if (Array.isArray(args) && args.some((arg) => /validate-toolkit\.cjs$/.test(arg))) end();
    return spawnSync(program, args, options);
  }; },
  // A start that puts things right is itself ended: a damaged hub folder is set aside, the whole one not yet back.
  'put-back': () => { fs.renameSync = (from, to) => { renameSync(from, to); if (name(from) === 'current' || (setAside(from) && name(to) === 'current')) end(); }; },
};

const at = process.env.TEST_CUT_AT;
if (at) {
  if (!Object.hasOwn(CUTS, at)) throw new Error(`no such cut: ${at}`);
  CUTS[at]();
}

// The environment of a start that ends at `point`.
function cutAt(point, environment = process.env) {
  return { TEST_CUT_AT: point, NODE_OPTIONS: `${environment.NODE_OPTIONS || ''} --require="${__filename.replace(/\\/g, '/')}"`.trim() };
}

module.exports = { CUTS: Object.freeze(Object.keys(CUTS)), cutAt };
