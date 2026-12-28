'use strict';

// Builders' folders as the controller's turn end sees them (repo/tests/toolkit-owed-check-unsaved.test.cjs and
// toolkit-owed-check-unsaved-gone.test.cjs): the real owed check over a temp home, with real git folders for the builders.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { defaultRunGit } = require('../../scripts/toolkit-governance-binding.cjs');
const { memoryOf } = require('../../scripts/toolkit-unsaved-work.cjs');
const { goneMain, stateFile } = require('../../scripts/toolkit-owed-check-hook.cjs');
const checkpoint = require('../../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const cache = require('../../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { CHILD, HOUR, NOW, fixture, iso, reads, samples, sectionOf, SESSION } = require('./owed-check-fixture.cjs');
const { MINUTE, builderFolder, refOf } = require('./unsaved-build.cjs');

const TITLE = 'Builds whose work is only on this computer';
const REPOSITORY = 'toolkit-test-fixture/owed';

// A controller chat with its finds quiet, and the way to add builders: `build(n, { hours })` gives builder n a commit that
// old, its binding and its gate record; `git` counts the reads.
function controller(t, { working = null } = {}) {
  const fx = fixture(t).controller().net([]);
  fx.writeTranscript();
  const git = { reads: [], fail: () => false };
  let ran = 0;
  Object.assign(fx.deps, { runningClock: () => ran, runGit(args, options) {
    git.reads.push(path.basename(path.dirname(args[1])));
    if (git.takes) ran += git.takes;
    // The tests' own clock says when time runs out, never how busy this computer is.
    return git.fail(args[1]) ? { status: 128, stdout: Buffer.alloc(0) } : defaultRunGit(args, { ...options, timeout: 60000 });
  } });
  const session = n => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
  const record = (n, assignment, { host = 'claude-code', at = NOW - 5 * HOUR, closed = false, chat = n } = {}) =>
    assert.equal(cache.writeGateSession(REPOSITORY, { issue: n, assignment, host, session: CHILD(chat), closed }, { home: fx.home, now: () => iso(at) }), true);
  const bind = (n, assignment, root, role = 'G1') => checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(session(n)), repository: REPOSITORY, issue: n, assignment, ...(role ? { role } : {}), repo_root: root, bound_at: iso(NOW - 5 * HOUR) }, { home: fx.home });
  const build = (n, { hours, assignment = `g1-${n}-a1`, role = 'G1', ...rest }) => {
    const folder = builderFolder(t, { now: NOW, committed: hours ? hours * 60 : null });
    bind(n, assignment, folder.work, role);
    record(n, assignment, rest);
    return folder;
  };
  if (working) fx.lanes = { in_use: 1, picks: [], chores: { items: [], count: 0 }, held: null, builds: null, blocked: null, working: working.map(n => ({ issue: n, session: cache.gateSessionHash(CHILD(n)), queue: null, frees: null })) };
  if (working) fx.net([]);
  // A chat that has just taken over was told nothing yet.
  const newChat = () => fs.rmSync(stateFile(SESSION, { home: fx.home }), { force: true });
  const end = (minutes = 0, input = {}) => { fx.deps.nowMs = NOW + minutes * MINUTE; const seen = git.reads.length; const result = fx.run(input); return { result, list: sectionOf(result, TITLE), unread: reads(result), reads: git.reads.slice(seen) }; };
  return { fx, git, record, bind, build, end, newChat, memory: n => memoryOf(checkpoint.sessionHash(session(n)), { home: fx.home }) };
}

// Git in `dir` as run `minutesAgo`; `amend` keeps the author's date the commit had.
const gitAt = (dir, minutesAgo, args, { amend = false, author = 'fixture@example.com' } = {}) => {
  const date = iso(NOW - minutesAgo * MINUTE);
  const run = require('node:child_process').spawnSync('git', ['-C', dir, '-c', 'user.name=Fixture', '-c', `user.email=${author}`, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_COMMITTER_DATE: date, ...(amend ? {} : { GIT_AUTHOR_DATE: date }) } });
  assert.equal(run.status, 0, `${args}: ${run.stderr}`);
  return run.stdout.trim();
};
const gitIn = (dir, ...args) => gitAt(dir, 180, args);
const HINT = /gone g1-3-a1\`/;
function lostBuild(t) {
  const all = controller(t);
  const { fx, bind, record } = all;
  const end = minutes => { all.newChat(); return all.end(minutes); };
  const gone = (...flags) => { let out = ''; const say = { write: text => { out += text; } }; const code = goneMain(['g1-3-a1', ...flags], { ...fx.deps, cwd: fx.work, stdout: say, stderr: say }); return [code, out]; };
  const named = minutes => { const { list, unread } = end(minutes); return list + unread; };
  return { ...all, gone, named, close: () => record(3, 'g1-3-a1', { closed: true, at: NOW }),
    // A worktree of the controller's own repository, as builders here work, with one commit or one changed file. Git makes
    // each kind once a file, before anything else is in that repository; the next test gets a copy at its own two paths.
    worktree(branch = 'feat/work-3', { files = false } = {}) {
      const tree = path.join(fx.dir, 'tree-3');
      const pointers = [[path.join(tree, '.git'), 'gitdir: ', path.join(fx.work, '.git', 'worktrees', 'tree-3')], [path.join(fx.work, '.git', 'worktrees', 'tree-3', 'gitdir'), '', path.join(tree, '.git')]];
      assert.deepEqual(fs.readdirSync(path.join(fx.work, '.git', 'refs', 'heads')), [], 'nothing was committed there before');
      const sample = samples.open(JSON.stringify([branch, files]), fx.work, args => gitIn(fx.work, ...args));
      sample.git(['commit', '--quiet', '--allow-empty', '-m', 'Start']);
      sample.git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
      sample.git(['worktree', 'add', '--quiet', ...(branch ? ['-b', branch] : ['--detach']), tree]);
      fs.mkdirSync(tree, { recursive: true });
      if (sample.isCopy) for (const [file, before, place] of pointers) fs.writeFileSync(file, `${before}${place.replaceAll('\\', '/')}\n`);
      fs.writeFileSync(path.join(tree, 'work.txt'), 'work\n');
      if (!files) for (const args of [['add', '--', 'work.txt'], ['commit', '--quiet', '-m', 'Work']]) sample.git(['-C', tree, ...args]);
      sample.keep();
      bind(3, 'g1-3-a1', tree);
      record(3, 'g1-3-a1');
      return tree;
    },
    // Refused with `why`, named a day later still, and the line that ends it printed only where `hint`.
    refused(why, hint = false) {
      const [code, out] = gone();
      const later = named(24 * 60);
      assert.deepEqual({ code, named: /g1-3-a1 on #3/.test(later), hint: HINT.test(later) }, { code: 1, named: true, hint }, out + later);
      assert.match(out, /^Nothing ended: /);
      assert.match(out, why);
    },
    ends(minutes = 48 * 60, ...flags) {
      const [code, out] = gone(...flags);
      assert.equal(code, 0, out);
      assert.match(out, /^Named no more: g1-3-a1/);
      assert.doesNotMatch(named(minutes), /on #3/);
      return out;
    } };
}
const remove = folder => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
const freeDrive = () => `${[...'QXYZ'].find(name => !fs.existsSync(`${name}:\\`))}:\\lane\\work`;

// A commit `minutesAgo`, by `author`; `amend` rewrites the last one, which keeps its author's date.
const commitAt = (dir, minutesAgo, text, how = {}) => {
  fs.writeFileSync(path.join(dir, 'work.txt'), `${text}\n`);
  gitIn(dir, 'add', '--', 'work.txt');
  gitAt(dir, minutesAgo, ['commit', '--quiet', ...(how.amend ? ['--amend'] : []), '-m', text], how);
  return refOf(dir);
};
const onOrigin = (fx, sha, branch = 'feat/work-3') => gitIn(fx.work, 'update-ref', `refs/remotes/origin/${branch}`, sha);
const LOOSE = /commit [0-9a-f]{12} is still in this repository on no branch of its own: put it on one \(`git branch <name> [0-9a-f]{12}`\)/;

const breakMemory = ({ fx }) => fs.writeFileSync(path.join(checkpoint.sessionsDir({ home: fx.home }), `${checkpoint.sessionHash('00000000-0000-4000-a000-000000000003')}.unsaved.json`), '{');
const commitWork = tree => { gitIn(tree, 'add', '--', 'work.txt'); gitIn(tree, 'commit', '--quiet', '-m', 'Work'); };
const moveTree = ({ fx, tree }) => gitIn(fx.work, 'worktree', 'move', tree, `${tree}-moved`);

// The same place behind a link whose target is not there now, as a drive that was taken out.
function onLostDrive(t, set) {
  const scene = lostBuild(t);
  const folder = set(scene);
  const link = path.join(scene.fx.dir, 'link');
  fs.symlinkSync(path.dirname(folder), link, 'junction');
  scene.bind(3, 'g1-3-a1', path.join(link, path.basename(folder)));
  scene.named();
  scene.close();
  const point = target => { fs.unlinkSync(link); fs.symlinkSync(target, link, 'junction'); };
  point(path.join(scene.fx.dir, 'nowhere'));
  return { ...scene, back: () => point(path.dirname(folder)) };
}

module.exports = Object.freeze({ HINT, LOOSE, REPOSITORY, breakMemory, commitAt, commitWork, controller, freeDrive, gitAt, gitIn, lostBuild, moveTree, onLostDrive, onOrigin, remove });
