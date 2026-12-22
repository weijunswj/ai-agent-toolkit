'use strict';

// One session's refresh of the merged binding, run as its own process by
// toolkit-governance-refresh-freshness.test.cjs: argv is the repository folder, the state folder, the
// fetch log file, the time (ms since the epoch) to start at and, optionally, for how many ms after it is
// made the removal of the refresh lock's recovery marker is refused with EPERM (as Windows does while a
// scanner or another program has the file open). Its git is a stand-in whose fetch takes a while and
// records when it ran in the log, so the test can see whether two fetches overlapped. Prints the refresh
// result as JSON, with how many removals were refused.

const fs = require('node:fs');
const path = require('node:path');

const [repo, stateDirectory, log, startAt, refuseMarkerMs = '0'] = process.argv.slice(2);
const scripts = path.join(__dirname, '..', '..', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const bindingCache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));

const SHA = 'c'.repeat(40);
const FETCH_MS = 400;
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
const ok = text => ({ status: 0, stdout: Buffer.from(text), stderr: Buffer.alloc(0) });
const identity = governance.readIdentity(repo);

function runGit(args) {
  while (args[0] === '-c') args = args.slice(2);
  if (args[0] === 'ls-remote' && args[1] === '--get-url') return ok(`${identity.remote.canonical}\n`);
  if (args[0] === 'config') return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  if (args[0] === 'ls-remote') return ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`);
  if (args[0] === 'fetch') {
    fs.appendFileSync(log, `start ${process.pid} ${Date.now()}\n`);
    sleep(FETCH_MS);
    fs.appendFileSync(log, `end ${process.pid} ${Date.now()}\n`);
    return ok('');
  }
  if (args[0] === 'rev-parse') return ok(`${SHA}\n`);
  if (args[0] === 'ls-tree') return ok('');
  return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
}

const MARKER = /refresh-locks[\\/][0-9a-f]{32}[\\/]update\.lock\.recovery$/;
const made = new Map();
let refusals = 0;
if (Number(refuseMarkerMs) > 0) {
  const write = fs.writeFileSync, remove = fs.rmSync;
  fs.writeFileSync = (file, ...rest) => { const out = write(file, ...rest); if (MARKER.test(String(file))) made.set(String(file), Date.now()); return out; };
  fs.rmSync = (file, ...rest) => {
    if (MARKER.test(String(file)) && made.has(String(file)) && Date.now() - made.get(String(file)) < Number(refuseMarkerMs)) {
      refusals += 1;
      throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' });
    }
    return remove(file, ...rest);
  };
}

sleep(Number(startAt) - Date.now());
const result = bindingCache.refreshBindingCache(identity, stateDirectory, { runGit, deadline: Date.now() + 5000, environment: {} });
process.stdout.write(JSON.stringify({ refreshed: result.refreshed, shared: result.shared === true, error: result.error, refusals }));
