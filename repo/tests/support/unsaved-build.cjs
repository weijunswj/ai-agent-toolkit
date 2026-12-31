'use strict';

// One builder's folder for the unsaved-work tests (repo/tests/toolkit-unsaved-work.test.cjs and
// unsaved-builds-scene.cjs): a real governed repository with a local bare remote, on its own branch, and the
// chat bound to it. Times are given as minutes before `now`. Beside it, what the two tables of cases share.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const support = require('../toolkit-governed-fixture-support.cjs');
const checkpoint = require('../../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { defaultRunGit } = require('../../scripts/toolkit-governance-binding.cjs');
const { gitDirs } = require('../../scripts/toolkit-push-destinations.cjs');
const hook = require('../../scripts/toolkit-programme-checkpoint-hook.cjs');
const { UnsavedWork, memoryOf } = require('../../scripts/toolkit-unsaved-work.cjs');
const { quietGit } = require('./quiet-git.cjs');

const MINUTE = 60000;
const BRANCH = 'feat/build-9';
const GOVERNED = () => ({ state: 'ENABLED', governed_rules_bind: true, programme_records_bind: true });

function git(folder, args, env = {}) {
  const run = spawnSync('git', ['-C', folder, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr || run.error}`);
  return run.stdout.trim();
}

// The commit a ref of the checkout `folder` is at, read from its git files: starting git to ask takes far longer.
function refOf(folder, ref = 'HEAD') {
  const { gitDir, common } = gitDirs(folder);
  const text = fs.readFileSync(path.join(ref === 'HEAD' ? gitDir : common, ...ref.split('/')), 'utf8').trim();
  if (text.startsWith('ref: ')) return refOf(folder, text.slice(5));
  assert.match(text, /^[0-9a-f]{40}$/, `${ref} in ${folder}`);
  return text;
}

// One commit of `file`, `minutesAgo` before `now`.
function commitIn(work, now, minutesAgo, file = 'work.txt', message = `Change ${file}`) {
  fs.writeFileSync(path.join(work, file), `${file} ${minutesAgo}\n`);
  git(work, ['add', '--', file]);
  const date = new Date(now - minutesAgo * MINUTE).toISOString();
  git(work, ['commit', '--quiet', '-m', message], { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date });
}

// The folders every fixture is a copy of, each made once per file, since each git call takes a while on a busy computer. No
// test gets one of these itself, so none can change what the next one starts from.
const templates = new Map();
process.on('exit', () => { for (const template of templates.values()) fs.rmSync(template, { recursive: true, force: true, maxRetries: 5 }); });
function templateOf(key, make) {
  if (!templates.has(key)) {
    const template = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-template-'));
    make(template);
    templates.set(key, template);
  }
  return templates.get(key);
}

// A base commit on main, pushed, and an empty branch.
const baseOf = name => templateOf(name, template => {
  const [work, home] = [path.join(template, 'work'), path.join(template, 'home')];
  fs.mkdirSync(home);
  support.makeGoverned(work, name, { home });
  spawnSync('git', ['init', '--quiet', '--bare', path.join(template, 'remote.git')], { windowsHide: true });
  quietGit(path.join(template, 'remote.git'));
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
  // Git's own example hooks are most of a new repository's files, and it never runs them.
  for (const hooks of [path.join(work, '.git', 'hooks'), path.join(template, 'remote.git', 'hooks')]) {
    for (const file of fs.readdirSync(hooks).filter(each => each.endsWith('.sample'))) fs.rmSync(path.join(hooks, file));
  }
});
// The same with one commit, `minutesAgo` old, that is only here.
const committedOf = (name, now, minutesAgo) => templateOf(`${name} ${now} ${minutesAgo}`, template => {
  fs.cpSync(baseOf(name), template, { recursive: true });
  commitIn(path.join(template, 'work'), now, minutesAgo);
});

// `now` is the tests' clock: ages are counted back from it. With `committed` the folder starts with one commit that many
// minutes old.
function builderFolder(t, { now = Date.now(), name = 'unsaved', committed = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.cpSync(committed === null ? baseOf(name) : committedOf(name, now, committed), dir, { recursive: true });
  const [work, remote, own] = ['work', 'remote.git', 'home'].map(part => path.join(dir, part));
  const fx = {
    dir, work, remote, home: own, now,
    commit(minutesAgo, file, { message } = {}) { commitIn(work, now, minutesAgo, file, message); return refOf(work); },
    // The file's time is the tests' clock too: the disk's own stays behind when a run moves only Node's clock.
    write(file, text = 'text\n') {
      const full = path.join(work, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, text);
      fs.utimesSync(full, new Date(now), new Date(now));
    },
    push() { return git(work, ['push', '--quiet', 'origin', 'HEAD']); },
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

// A table of cases, `[what it reads, what is right]`, each a test of its own.
const check = (place, rows) => { for (const [what, read, right] of rows) test(`${place}: ${what}`, t => assert.deepEqual(read(t), right)); };
const CHAT = 'break-list-chat';
// One look at the folder `later` minutes on, git's own answers unless `runGit` gives others.
const look = (fx, { later = 0, runGit = defaultRunGit } = {}) => {
  const found = new UnsavedWork({ folder: fx.work, memory: memoryOf('0123456789abcdef', { home: fx.home }), runGit, clock: () => 0, nowMs: fx.now + later * MINUTE }).look(20000);
  return found.read ? { commits: found.commits, files: found.files, minutes: found.since === null ? null : Math.round((fx.now + later * MINUTE - found.since) / MINUTE) } : found.why;
};
const failing = word => (args, options) => (args.includes(word) ? { status: 128, stdout: Buffer.alloc(0) } : defaultRunGit(args, options));

// Whether the hook, run on `event` in the builder's chat, said that work is only on this computer.
function told(fx, event, { later = 0, input = {}, ...deps } = {}) {
  let printed = '';
  hook.main({ home: fx.home, stdin: JSON.stringify({ hook_event_name: event, session_id: CHAT, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {}, last_assistant_message: 'x', ...input }),
    nowMs: fx.now + later * MINUTE, governanceState: GOVERNED, runningClock: () => 0, print: text => { printed += text; }, transport: { request() { throw new Error('offline'); } }, ...deps });
  return /only on this computer/.test(printed);
}
const builder = (t, minutes) => { const fx = builderFolder(t).bind(CHAT); fx.commit(minutes); return fx; };

module.exports = Object.freeze({ BRANCH, CHAT, GOVERNED, MINUTE, builder, builderFolder, check, failing, look, refOf, told });
