'use strict';

// One builder's folder for the unsaved-work tests (repo/tests/toolkit-unsaved-work.test.cjs and
// toolkit-owed-check-unsaved.test.cjs): a real governed repository with a local bare remote, on its own branch, and the
// chat bound to it. Times are given as minutes before `now`.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const support = require('../toolkit-governed-fixture-support.cjs');
const checkpoint = require('../../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');

const MINUTE = 60000;
const BRANCH = 'feat/build-9';
const GOVERNED = () => ({ state: 'ENABLED', governed_rules_bind: true, programme_records_bind: true });

function git(folder, args, env = {}) {
  const run = spawnSync('git', ['-C', folder, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr || run.error}`);
  return run.stdout.trim();
}

// The repository every fixture is a copy of: a base commit on main, pushed, and an empty branch. Made once per file, since
// each git call takes a while on a busy computer.
let template = null;
function templateOf(name) {
  if (template) return template;
  template = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-template-'));
  process.on('exit', () => fs.rmSync(template, { recursive: true, force: true, maxRetries: 5 }));
  const [work, home] = [path.join(template, 'work'), path.join(template, 'home')];
  fs.mkdirSync(home);
  support.makeGoverned(work, name, { home });
  spawnSync('git', ['init', '--quiet', '--bare', path.join(template, 'remote.git')], { windowsHide: true });
  git(work, ['config', 'remote.origin.pushurl', '../remote.git']);
  git(work, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  fs.writeFileSync(path.join(work, '.gitignore'), 'ignored/\n');
  // The privacy check's own settings, as governance installs them.
  fs.copyFileSync(path.join(__dirname, '..', '..', '..', '.github', 'personal-data-guard.json'), path.join(work, '.github', 'personal-data-guard.json'));
  fs.writeFileSync(path.join(work, 'base.txt'), 'base\n');
  git(work, ['add', '-A']);
  git(work, ['commit', '--quiet', '-m', 'Base']);
  git(work, ['push', '--quiet', 'origin', 'main']);
  git(work, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  git(work, ['switch', '--quiet', '-c', BRANCH]);
  return template;
}

// `now` is the tests' clock: ages are counted back from it.
function builderFolder(t, { now = Date.now(), name = 'unsaved' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.cpSync(templateOf(name), dir, { recursive: true });
  const [work, remote, own] = ['work', 'remote.git', 'home'].map(part => path.join(dir, part));
  const fx = {
    dir, work, remote, home: own, now,
    commit(minutesAgo, file = 'work.txt', { message = `Change ${file}` } = {}) {
      fs.writeFileSync(path.join(work, file), `${file} ${minutesAgo}\n`);
      git(work, ['add', '--', file]);
      const date = new Date(now - minutesAgo * MINUTE).toISOString();
      git(work, ['commit', '--quiet', '-m', message], { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date });
      return git(work, ['rev-parse', 'HEAD']);
    },
    // The file's time is the tests' clock too: the disk's own stays behind when a run moves only Node's clock.
    write(file, text = 'text\n') {
      const full = path.join(work, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
      fs.utimesSync(full, new Date(now), new Date(now));
    },
    push() { return git(work, ['push', '--quiet', 'origin', git(work, ['branch', '--show-current'])]); },
    git: (...args) => git(work, args),
    remoteHas: ref => spawnSync('git', ['-C', remote, 'rev-parse', '--verify', '--quiet', `refs/heads/${ref}`], { encoding: 'utf8', windowsHide: true }).stdout.trim() || null,
    // The chat's binding as `programme.cjs bind` writes it.
    bind(session, { role = 'G1', assignment = 'g1-9-a1', issue = 9, minutesAgo = 300, root = work } = {}) {
      checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(session), repository: `toolkit-test-fixture/${name}`, issue, assignment, ...(role ? { role } : {}),
        repo_root: root, bound_at: new Date(now - minutesAgo * MINUTE).toISOString() }, { home: own });
      return fx;
    },
  };
  return fx;
}

module.exports = Object.freeze({ BRANCH, GOVERNED, MINUTE, builderFolder });
