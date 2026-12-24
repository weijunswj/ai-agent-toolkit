'use strict';

// Runs one real store command in this process, against a local bare repository that plays GitHub:
//
//   node repo/tests/support/toolkit-store-process.cjs <settings JSON> <store command words...>
//
// Settings: { script, remote, home, delays }. `script` is the toolkit-store.cjs to run, so the same
// scene can run on another checkout. Only the reported address, the binding and GitHub's answers are
// faked; `delays` adds real waits, in milliseconds, to the named Git steps (a far-away store).
const { spawnSync } = require('node:child_process');

const [settings, ...argv] = process.argv.slice(2);
const { script, remote, home, delays = {} } = JSON.parse(settings);
const ORIGIN = 'https://github.com/owner/store.git';
const pause = ms => { if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const inRemote = (...args) => spawnSync('git', ['--git-dir', remote, ...args], { encoding: 'utf8' });

function compare(from, to) {
  if (from === to) return { status: 'identical' };
  if (inRemote('merge-base', '--is-ancestor', to, from).status === 0) return { status: 'behind' };
  return { status: inRemote('merge-base', '--is-ancestor', from, to).status === 0 ? 'ahead' : 'diverged' };
}

process.exitCode = require(script).main(argv, {
  environment: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
  readBinding: () => ({ ok: true, store: { kind: 'github', repository: 'Owner/Store', branch: 'main', path: 'state/owner/repo/' } }),
  readGitHub: apiPath => {
    const compared = /\/compare\/([^.]+)\.\.\.(.+)$/.exec(apiPath);
    return compared ? compare(compared[1], compared[2]) : { full_name: 'Owner/Store', private: true, permissions: { push: true }, default_branch: 'main' };
  },
  run: (cmd, args, options) => {
    const step = args[args.indexOf('-C') + 2];
    if (step === 'remote') return { status: 0, stdout: `${ORIGIN}\n`, stderr: '' };
    // Reading: the store answers, then the answer travels. Pushing: the words travel, then the store takes them.
    if (step === 'push') pause(delays.push);
    const result = spawnSync(cmd, args, options);
    if (step !== 'push') pause(delays[step]);
    return result;
  },
});
