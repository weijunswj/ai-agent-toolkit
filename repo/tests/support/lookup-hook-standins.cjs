'use strict';

// Preloaded into a hook's real process by its tests: a GitHub that never answers a call the hook does not wait for (the
// lookup's message hook) and cannot be reached by one it does (the checkpoint hook), so that no test starts this computer's own
// gh, and (with LOOKUP_SLOW_DISK) a disk that never gives the copy. Nothing else of the process is changed.
const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

const { execFile, spawnSync } = childProcess;
childProcess.spawnSync = (file, ...rest) => (/^gh(?:\.exe)?$/i.test(path.basename(String(file)))
  ? { status: 1, signal: null, stdout: '', stderr: 'error connecting to api.github.com\n' } : spawnSync(file, ...rest));
childProcess.execFile = (file, args, options, done) => {
  if (args[0] !== 'api') return execFile(file, args, options, done);
  // Kept alive as a real process would be.
  setInterval(() => {}, 1000);
  options.signal?.addEventListener('abort', () => done(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }), '', ''));
  return null;
};
if (process.env.LOOKUP_SLOW_DISK) fs.readFile = () => new Promise(() => { setInterval(() => {}, 1000); });
