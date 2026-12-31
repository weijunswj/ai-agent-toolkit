'use strict';

// A real-Git world for the store command tests: a bare "GitHub" store with one commit, a checkout
// of it and a second clone that plays another agent. Only the GitHub read, the binding read, the
// reported remote address, the clock and the wait between tries are faked; a test can race the store
// before a push, refuse a push, or let a push land and still report it failed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const store = require('../../scripts/toolkit-store.cjs');
const { QUIET_CALL, quietGit } = require('./quiet-git.cjs');

const ORIGIN = 'https://github.com/owner/store.git';
// Built at run time so no test file holds a token shape of its own.
const PLANTED = ['gh', 'p_', 'Zq7Rk2Lm9Xw4Tv8Bn3Hs6Jd1Pf5Yc0Ga2Ue7'].join('');

function git(cwd, ...args) {
  const result = spawnSync('git', ['-C', cwd, ...QUIET_CALL, ...args], { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const commitIn = (dir, file, text, message) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', message);
};

const pushes = calls => calls.filter(args => args[0] === 'push');

function world(t, { branch = 'main' } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-store-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const tmp = path.join(base, 'tmp');
  fs.mkdirSync(home); fs.mkdirSync(tmp);
  const remote = path.join(base, 'remote.git');
  git(base, 'init', '--quiet', '--bare', '-b', branch, remote);
  quietGit(remote);
  const clone = name => {
    const dir = path.join(base, name);
    git(base, 'clone', '--quiet', remote, dir);
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.invalid');
    return dir;
  };
  const seed = clone('seed');
  git(seed, 'checkout', '--quiet', '-b', branch);
  fs.mkdirSync(path.join(seed, 'archives', 'old'), { recursive: true });
  fs.writeFileSync(path.join(seed, 'archives', 'old', 'kept.md'), 'kept\n');
  fs.writeFileSync(path.join(seed, 'loose.json'), '{}\n');
  git(seed, 'add', '-A'); git(seed, 'commit', '--quiet', '-m', 'seed'); git(seed, 'push', '--quiet', 'origin', branch);
  const dir = clone('store');
  const other = clone('other');
  const calls = [];
  const reported = { origin: ORIGIN, push: ORIGIN };
  // beforePush: one function run before the next push. racePushes: functions run before each next
  // push in turn. refusePushes: how many next pushes fail without reaching the store. landButFail:
  // how many next pushes reach the store but report failure (a timed-out push that landed).
  // failFetches: how many next fetches of the bound branch fail (a dropped network). onCall: run before
  // every Git call with its words; what it returns, when anything, is the call's answer.
  const hooks = { beforePush: null, racePushes: [], refusePushes: 0, landButFail: 0, failFetches: 0, onCall: null };
  const waits = [];
  // The store command's clock, in milliseconds: only its waits, and a test, move it.
  const time = { now: 0 };
  // Real Git, except the reported remote address (a GitHub URL) and the push hooks above.
  const run = (cmd, args, options) => {
    const at = args.indexOf('-C');
    const rest = args.slice(at + 2);
    calls.push(rest);
    const answer = hooks.onCall ? hooks.onCall(rest) : undefined;
    if (answer) return answer;
    if (rest[0] === 'remote' && rest[1] === 'get-url') return { status: 0, stdout: `${rest.includes('--push') ? reported.push : reported.origin}\n`, stderr: '' };
    if (rest[0] === 'fetch' && hooks.failFetches > 0) { hooks.failFetches -= 1; return { status: 128, stdout: '', stderr: `fatal: unable to access '${ORIGIN}/': Could not resolve host: github.com` }; }
    if (rest[0] === 'push' && !rest.includes('--delete')) {
      if (hooks.beforePush) { const once = hooks.beforePush; hooks.beforePush = null; once(); }
      if (hooks.racePushes.length) hooks.racePushes.shift()();
      if (hooks.refusePushes > 0) { hooks.refusePushes -= 1; return { status: 1, stdout: '', stderr: 'refused by the test' }; }
      if (hooks.landButFail > 0) { hooks.landButFail -= 1; spawnSync(cmd, args, options); return { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }; }
    }
    calls.env = options && options.env;
    return spawnSync(cmd, args, options);
  };
  const github = { full_name: 'Owner/Store', private: true, permissions: { push: true }, default_branch: branch };
  // GitHub's compare answer, worked out on the bare "GitHub" repository itself, never the checkout.
  const inRemote = (...args) => spawnSync('git', ['--git-dir', remote, ...args], { encoding: 'utf8' });
  const compare = (from, to) => {
    const [a, b] = [from, to].map(ref => inRemote('rev-parse', '--verify', '--quiet', `${ref}^{commit}`).stdout.trim());
    if (!a || !b) throw new Error('404');
    if (a === b) return { status: 'identical' };
    if (inRemote('merge-base', '--is-ancestor', b, a).status === 0) return { status: 'behind' };
    if (inRemote('merge-base', '--is-ancestor', a, b).status === 0) return { status: 'ahead' };
    return { status: 'diverged' };
  };
  const deps = {
    run, tmpdir: tmp, cwd: base,
    sleep: ms => { waits.push(ms); time.now += ms; },
    clock: () => time.now,
    random: () => 0.5,
    environment: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
    readBinding: () => ({ ok: true, store: { kind: 'github', repository: 'Owner/Store', branch, path: 'state/owner/repo/' } }),
    readGitHub: apiPath => {
      const compared = /^repos\/Owner\/Store\/compare\/([^.]+)\.\.\.(.+)$/.exec(apiPath);
      return compared ? compare(decodeURIComponent(compared[1]), decodeURIComponent(compared[2])) : github;
    },
  };
  const remoteHas = file => spawnSync('git', ['--git-dir', remote, 'cat-file', '-e', `${branch}:${file}`]).status === 0;
  const remoteFile = file => spawnSync('git', ['--git-dir', remote, 'show', `${branch}:${file}`], { encoding: 'utf8' }).stdout;
  const remoteTip = () => inRemote('rev-parse', branch).stdout.trim();
  const act = (argv, extra = {}) => {
    const out = []; const err = [];
    const code = store.main([...argv, '--store', dir, '--json'], { ...deps, ...extra, stdout: text => out.push(text), stderr: text => err.push(text) });
    return { code, result: out.length ? JSON.parse(out.join('')) : null, err: err.join('') };
  };
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  // Another agent commits a file and pushes it to the store.
  const raceIn = (file, text = `${file}\n`) => () => {
    git(other, 'pull', '--quiet', '--no-rebase', 'origin', branch);
    commitIn(other, file, text, `raced ${file}`);
    git(other, 'push', '--quiet', 'origin', branch);
  };
  return { base, home, tmp, remote, dir, other, calls, reported, hooks, waits, time, github, deps, remoteHas, remoteFile, remoteTip, act, write, raceIn, branch };
}

// ---- recovery helpers ----------------------------------------------------------------------------

// The one push the store command makes: plain, of the exact commit it checked, to the bound branch.
const PLAIN_PUSH = /^push --quiet --porcelain origin [0-9a-f]{40}:refs\/heads\/main$/;
const plainPush = args => assert.match(args.join(' '), PLAIN_PUSH);
// No Next line or store doc line names a raw push, a reset or a hand merge.
const RAW_ADVICE = /git push|\breset\b|push them yourself|resolve the merge|by hand/i;

const merging = w => fs.existsSync(path.join(w.dir, '.git', 'MERGE_HEAD'));
const ahead = w => Number(git(w.dir, 'rev-list', '--count', 'origin/main..HEAD'));

// After every recovery row: only the plain push of the bound branch, no half-done merge, nothing
// left staged.
function settled(w) {
  for (const args of pushes(w.calls)) plainPush(args);
  assert.ok(!merging(w), 'no half-done merge is left');
  assert.equal(git(w.dir, 'diff', '--cached', '--name-only'), '', 'nothing is left staged');
}

// A save whose push fails every time for no reason Git names, leaving its commit kept in the checkout.
function keptSave(w, file = 'archives/kept/report.md', text = 'report\n') {
  w.write(file, text);
  w.hooks.refusePushes = 4;
  const run = w.act(['save', '--path', file, '--message', `save ${file}`]);
  assert.equal(run.code, 1, JSON.stringify(run.result));
  return run;
}

// Drops the checkout's local commits and staged changes between table cases of one world (test
// set-up only; the store command itself never resets a branch).
function backToStore(w) {
  git(w.dir, 'reset', '--quiet', '--hard', 'origin/main');
  w.calls.length = 0; w.waits.length = 0;
}

// Runs a step whose push the store refuses, so its commit stays in the checkout.
function heldBack(w, argv) {
  w.hooks.onCall = ([step]) => (step === 'push' ? { status: 128, stdout: '', stderr: 'fatal: unable to access \'https://github.com/owner/store.git/\': The requested URL returned error: 403\n' } : undefined);
  const run = w.act(argv);
  w.hooks.onCall = null;
  w.calls.length = 0;
  assert.equal(run.code, 1);
  assert.match(run.result.next, /run the same store command again; it checks the kept commit again and carries on/);
}

// A run that must end well, giving its result, and one that must stop with these words.
const done = (run, label) => { assert.equal(run.code, 0, `${label}: ${JSON.stringify(run.result)}`); return run.result; };
const stopped = (run, said, label) => { assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`); assert.match(run.result.stopped, said, label); };

// Back to the store as it is now, with nothing of the last row left.
const fresh = w => { git(w.dir, 'fetch', '--quiet', 'origin'); git(w.dir, 'reset', '--quiet', '--hard', 'origin/main'); git(w.dir, 'clean', '-fdq'); w.calls.length = 0; };

// The other writer's clone at the store's tip, changed by `act` with put(file, text) and mv(from, to), and sent.
function theirs(w, act) {
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'checkout', '--quiet', '--force', '-B', 'main', 'origin/main');
  const folderOf = file => fs.mkdirSync(path.dirname(path.join(w.other, file)), { recursive: true });
  act({
    put: (file, text) => { folderOf(file); fs.writeFileSync(path.join(w.other, file), text); },
    mv: (from, to) => { folderOf(to); git(w.other, 'mv', from, to); },
  });
  git(w.other, 'add', '-A'); git(w.other, 'commit', '--quiet', '-m', 'theirs'); git(w.other, 'push', '--quiet', 'origin', 'main');
}

module.exports = { ORIGIN, PLANTED, RAW_ADVICE, plainPush, git, commitIn, pushes, world, merging, ahead, settled, keptSave, backToStore, heldBack, done, stopped, fresh, theirs };
