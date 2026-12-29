'use strict';

// The Git world the toolkit cleanup tests run in: a bare remote, a main checkout that ignores .tmp/,
// a home, an OS temp folder and, by default, an evidence store checkout. Real Git repositories in
// the run's temp folder, no network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cleanup = require('../../scripts/toolkit-cleanup.cjs');

// Git's own upkeep is off here: each commit of a set-up would start one more program for it. What Toolkit runs keeps it.
const git = (cwd, ...args) => {
  const result = spawnSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
};

// A world: a bare remote, a main checkout that ignores .tmp/, a home and an OS temp folder.
function world(t, { store = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tk-cleanup-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const remote = path.join(base, 'remote.git'), main = path.join(base, 'main'), home = path.join(base, 'home'), tmp = path.join(base, 'ostemp');
  for (const dir of [home, tmp]) fs.mkdirSync(dir);
  spawnSync('git', ['init', '--quiet', '--bare', '-b', 'main', remote]);
  spawnSync('git', ['init', '--quiet', '-b', 'main', main]);
  fs.writeFileSync(path.join(main, '.gitignore'), '.tmp/\n*.log\n');
  fs.mkdirSync(path.join(main, 'src'));
  fs.writeFileSync(path.join(main, 'src', 'keep.txt'), 'real work\n');
  git(main, 'add', '.'); git(main, 'commit', '--quiet', '-m', 'first');
  git(main, 'remote', 'add', 'origin', remote);
  fs.mkdirSync(path.join(main, '.tmp', 'worktrees'), { recursive: true });
  const made = { base, remote, main, home, tmp, storeDir: null };
  if (store) {
    const storeRemote = path.join(base, 'store.git');
    made.storeDir = path.join(base, 'store');
    spawnSync('git', ['init', '--quiet', '--bare', '-b', 'main', storeRemote]);
    spawnSync('git', ['init', '--quiet', '-b', 'main', made.storeDir]);
    fs.writeFileSync(path.join(made.storeDir, 'report.md'), 'evidence\n');
    git(made.storeDir, 'add', '.'); git(made.storeDir, 'commit', '--quiet', '-m', 'evidence');
    git(made.storeDir, 'remote', 'add', 'origin', storeRemote); git(made.storeDir, 'push', '--quiet', '-u', 'origin', 'main');
    // The binding names the store by its GitHub name; the fake run answers the origin question.
    fs.mkdirSync(path.join(main, '.github'));
    fs.writeFileSync(path.join(main, '.github', 'toolkit-programme.json'), JSON.stringify({ governance: 'enabled', store: { kind: 'github', repository: 'Owner/Store', branch: 'main' } }));
    git(main, 'add', '.'); git(main, 'commit', '--quiet', '-m', 'binding');
  }
  // One push for all of it: on Windows a push takes longer than any other step here.
  git(main, 'push', '--quiet', '-u', 'origin', 'main'); git(main, 'remote', 'set-head', 'origin', 'main');
  const run = (cmd, args, options) => (made.storeDir && args[1] === made.storeDir && args.slice(2).join(' ') === 'remote get-url origin'
    ? { status: 0, stdout: `${made.originAnswer || 'https://github.com/owner/store.git'}\n`, stderr: '' }
    // Fenced, so a repository above the run's temp folder is never mistaken for part of the world.
    : spawnSync(cmd, args, { ...options, env: { ...(options && options.env ? options.env : process.env), GIT_CEILING_DIRECTORIES: base, ...(made.gitEnv || {}) } }));
  made.run = run;
  made.cleaner = (extra = {}) => new cleanup.ScratchCleaner({ home, tmpdir: tmp, cwd: main, run, ...extra });
  // An apply with the store read-back satisfied, as a governed session runs it.
  made.apply = (options = {}, extra = {}) => made.cleaner(extra).apply({ storePath: made.storeDir, ...options });
  made.cli = (argv, extra = {}) => { const out = [], err = []; const code = cleanup.main(argv, { home, tmpdir: tmp, cwd: main, run, stdout: text => out.push(text), stderr: text => err.push(text), ...extra }); return { code, out: out.join(''), err: err.join('') }; };
  made.worktree = (name, { push = true } = {}) => {
    const dir = path.join(main, '.tmp', 'worktrees', name);
    git(main, 'worktree', 'add', '--quiet', '-b', `lane/${name}`, dir);
    fs.writeFileSync(path.join(dir, 'work.txt'), `${name}\n`);
    git(dir, 'add', '.'); git(dir, 'commit', '--quiet', '-m', name);
    if (push) git(dir, 'push', '--quiet', '-u', 'origin', `lane/${name}`);
    return dir;
  };
  return made;
}
const byPath = (result, target) => result.items.find(item => item.path === path.resolve(target));

module.exports = { git, world, byPath };
