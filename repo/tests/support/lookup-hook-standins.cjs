'use strict';

// Preloaded into the lookup's message hook by its tests: a GitHub that never answers, and (with
// LOOKUP_SLOW_DISK) a disk that never gives the copy. Nothing else of the process is changed.
const childProcess = require('node:child_process');
const fs = require('node:fs/promises');

const { execFile } = childProcess;
childProcess.execFile = (file, args, options, done) => {
  if (args[0] !== 'api') return execFile(file, args, options, done);
  // Kept alive as a real process would be.
  setInterval(() => {}, 1000);
  options.signal?.addEventListener('abort', () => done(Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }), '', ''));
  return null;
};
if (process.env.LOOKUP_SLOW_DISK) fs.readFile = () => new Promise(() => { setInterval(() => {}, 1000); });
