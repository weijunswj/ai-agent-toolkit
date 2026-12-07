'use strict';

// toolkit cleanup: only rebuildable scraps inside a scratch root are removed; everything else is
// kept and reported. Real Git repositories in the run's temp folder, no network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const cleanup = require('../scripts/toolkit-cleanup.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');

const git = (cwd, ...args) => {
  const result = spawnSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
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
  git(main, 'remote', 'add', 'origin', remote); git(main, 'push', '--quiet', '-u', 'origin', 'main');
  git(main, 'remote', 'set-head', 'origin', 'main');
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
    git(main, 'add', '.'); git(main, 'commit', '--quiet', '-m', 'binding'); git(main, 'push', '--quiet');
  }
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

test('a clean pushed worktree, a backup file and temp files are removed and reported in one line', t => {
  const w = world(t);
  const tree = w.worktree('done');
  const backup = path.join(w.main, '.tmp', 'settings.backup.json');
  const folder = path.join(w.main, '.tmp', 'run-1');
  fs.writeFileSync(backup, '{}');
  fs.mkdirSync(path.join(folder, 'deep'), { recursive: true });
  for (const name of ['a.txt', 'b.txt', path.join('deep', 'c.txt')]) fs.writeFileSync(path.join(folder, name), 'x');
  const done = w.cli(['apply', '--path', tree, '--path', backup, '--path', folder, '--store', w.storeDir]);
  assert.equal(done.code, 0);
  assert.match(done.out, /^cleaned: 1 worktree, 4 temp files \(evidence store read back\)\n$/);
  for (const gone of [tree, backup, folder]) assert.equal(fs.existsSync(gone), false, gone);
  assert.equal(fs.readFileSync(path.join(w.main, 'src', 'keep.txt'), 'utf8'), 'real work\n');
  assert.doesNotMatch(git(w.main, 'worktree', 'list'), /done/);
  assert.match(git(w.main, 'branch', '--list', 'lane/done'), /lane\/done/, 'the branch is not deleted with the worktree');
});

test('a dirty worktree, an unpushed one, one with only ignored files, a local branch and a file outside the roots are kept', t => {
  const w = world(t);
  const dirty = w.worktree('dirty'); fs.writeFileSync(path.join(dirty, 'new.txt'), 'unsaved');
  const unpushed = w.worktree('unpushed', { push: false });
  const ignored = w.worktree('ignored'); fs.writeFileSync(path.join(ignored, 'run.log'), 'ignored by git');
  const locked = w.worktree('locked'); git(w.main, 'worktree', 'lock', locked);
  const outside = path.join(w.main, 'src', 'keep.txt');
  const result = w.apply({ paths: [dirty, unpushed, ignored, locked, outside], branches: ['lane/unpushed'] });
  assert.equal(byPath(result, dirty).reason, 'it has uncommitted changes or untracked files');
  assert.equal(byPath(result, unpushed).reason, 'its commit is not on any remote');
  assert.equal(byPath(result, ignored).reason, 'it holds ignored files, which removal would delete');
  assert.equal(byPath(result, locked).reason, 'the worktree is locked');
  assert.deepEqual([byPath(result, outside).action, byPath(result, outside).reason], ['refuse', 'it is outside every scratch root']);
  assert.equal(result.branches[0].reason, 'a worktree has it checked out');
  assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  for (const kept of [dirty, unpushed, ignored, locked, outside]) assert.equal(fs.existsSync(kept), true, kept);
});

test('paths that escape a root, links, nested checkouts, tracked files and the roots themselves are never removed', t => {
  const w = world(t);
  const tmpRoot = path.join(w.main, '.tmp');
  const victim = path.join(w.base, 'victim'); fs.mkdirSync(victim); fs.writeFileSync(path.join(victim, 'owner.txt'), 'owner data');
  const link = path.join(tmpRoot, 'link'); fs.symlinkSync(victim, link, 'junction');
  const holder = path.join(tmpRoot, 'holder'); fs.mkdirSync(holder); fs.symlinkSync(victim, path.join(holder, 'inner'), 'junction');
  const clone = path.join(tmpRoot, 'clone'); spawnSync('git', ['clone', '--quiet', w.remote, clone]);
  const nested = path.join(tmpRoot, 'bundle'); fs.mkdirSync(path.join(nested, 'x', '.git'), { recursive: true });
  const tracked = path.join(w.main, '.tmp', 'tracked.txt'); fs.writeFileSync(tracked, 'tracked'); git(w.main, 'add', '-f', tracked); git(w.main, 'commit', '--quiet', '-m', 'tracked scrap');
  const cases = {
    [path.join(tmpRoot, '..', 'src')]: ['refuse', 'it is outside every scratch root'],
    [tmpRoot]: ['refuse', 'it is outside every scratch root'],
    [path.join(link, 'owner.txt')]: ['refuse', 'a link in its path leads outside the scratch root'],
    [link]: ['keep', 'it is a link; Toolkit never deletes through or around a link'],
    [holder]: ['keep', 'it holds a link, which could lead outside the scratch root'],
    [clone]: ['keep', 'it is a Git checkout that is not a registered worktree of this repository'],
    [nested]: ['keep', 'it holds a Git checkout, which may carry work that exists nowhere else'],
    [tracked]: ['keep', 'Git tracks files in it'],
    [path.join(w.tmp, 'other-app', 'file.txt')]: ['refuse', 'in the OS temp folder only a folder named ai-agent-toolkit-<name> is in scope'],
    [path.join(w.tmp, 'ai-agent-toolkit-')]: ['refuse', 'in the OS temp folder only a folder named ai-agent-toolkit-<name> is in scope'],
    [w.tmp]: ['refuse', 'it is outside every scratch root'],
  };
  fs.mkdirSync(path.join(w.tmp, 'other-app')); fs.writeFileSync(path.join(w.tmp, 'other-app', 'file.txt'), 'another app');
  const result = w.apply({ paths: Object.keys(cases) });
  for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, target);
  assert.equal(fs.readFileSync(path.join(victim, 'owner.txt'), 'utf8'), 'owner data');
  assert.equal(fs.existsSync(path.join(w.tmp, 'other-app', 'file.txt')), true);
});

test('a Toolkit-named OS temp folder and the user-state temp folder are in scope; the session folder is kept', t => {
  const w = world(t);
  const named = path.join(w.tmp, 'ai-agent-toolkit-run7'); fs.mkdirSync(named); fs.writeFileSync(path.join(named, 'out.txt'), 'x');
  const state = path.join(w.home, '.ai-agent-toolkit', 'user-state', 'tmp', 'old'); fs.mkdirSync(state, { recursive: true });
  const here = path.join(w.main, '.tmp', 'here'); fs.mkdirSync(here);
  const result = w.apply({ repoRoot: w.main, paths: [named, state, here] }, { cwd: here });
  assert.deepEqual([byPath(result, named).action, byPath(result, state).action], ['removed', 'removed']);
  assert.equal(byPath(result, here).reason, 'this session is working inside it');
  assert.equal(fs.existsSync(w.tmp), true);
});

test('cleanup runs only after the evidence store read-back; a failed read-back deletes nothing and says why', t => {
  const w = world(t);
  const scrap = path.join(w.main, '.tmp', 'scrap.txt'); fs.writeFileSync(scrap, 'x');
  const failures = [
    [{}, 'this repository has an evidence store and no --store <folder> was given'],
    [{ storePath: w.main }, 'that folder is not a checkout of the bound evidence store'],
  ];
  for (const [extra, reason] of failures) {
    const result = w.cleaner().apply({ paths: [scrap], ...extra });
    assert.deepEqual([result.read_back.ok, result.read_back.reason], [false, reason]);
  }
  fs.writeFileSync(path.join(w.storeDir, 'unsaved.md'), 'not committed');
  assert.equal(w.cleaner().apply({ paths: [scrap], storePath: w.storeDir }).read_back.reason, 'the evidence store checkout has changes that are not committed');
  git(w.storeDir, 'add', '.'); git(w.storeDir, 'commit', '--quiet', '-m', 'local only');
  assert.equal(w.cleaner().apply({ paths: [scrap], storePath: w.storeDir }).read_back.reason, 'the evidence store checkout has commits that are not on the remote');
  w.originAnswer = 'https://github.com/owner/other.git';
  assert.equal(w.cleaner().apply({ paths: [scrap], storePath: w.storeDir }).read_back.reason, 'that folder is not a checkout of the bound evidence store');
  w.originAnswer = null;
  assert.equal(fs.existsSync(scrap), true, 'nothing was deleted while the read-back failed');
  const stopped = w.cli(['apply', '--path', scrap]);
  assert.equal(stopped.code, 1);
  assert.match(stopped.out, /^Stopped: nothing was deleted, because this repository has an evidence store and no --store <folder> was given\. Next: /);
  git(w.storeDir, 'push', '--quiet');
  const done = w.cleaner().apply({ paths: [scrap], storePath: w.storeDir });
  assert.deepEqual([done.read_back.ok, done.cleaned.files, fs.existsSync(scrap)], [true, 1, false]);
});

test('a local branch goes only when it is fully in the default branch on the remote', t => {
  const w = world(t);
  git(w.main, 'branch', 'merged'); git(w.main, 'branch', 'ahead');
  git(w.main, 'checkout', '--quiet', 'ahead'); fs.writeFileSync(path.join(w.main, 'src', 'more.txt'), 'm'); git(w.main, 'add', '.'); git(w.main, 'commit', '--quiet', '-m', 'ahead'); git(w.main, 'checkout', '--quiet', 'main');
  const result = w.apply({ branches: ['merged', 'ahead', 'main', 'missing', '--force', 'a..b'] });
  const of = name => result.branches.find(item => item.branch === name);
  assert.equal(of('merged').action, 'removed');
  assert.equal(of('ahead').reason, 'it is not fully in origin/main');
  assert.equal(of('main').reason, 'it is the default branch');
  assert.equal(of('missing').action, 'gone');
  assert.deepEqual([of('--force').action, of('a..b').action], ['refuse', 'refuse']);
  assert.deepEqual(git(w.main, 'branch', '--format=%(refname:short)').split('\n').sort(), ['ahead', 'main']);
  assert.equal(git(w.remote, 'branch', '--format=%(refname:short)'), 'main', 'no remote branch is ever deleted');
});

test('--stale takes only entries untouched for seven days, and expands the worktrees folder', t => {
  const w = world(t);
  const old = path.join(w.main, '.tmp', 'old.txt'), fresh = path.join(w.main, '.tmp', 'fresh.txt');
  fs.writeFileSync(old, 'x'); fs.writeFileSync(fresh, 'x');
  const tree = w.worktree('stale');
  const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const everything = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? [...everything(path.join(dir, entry.name)), path.join(dir, entry.name)] : [path.join(dir, entry.name)]));
  for (const target of [old, ...everything(tree), tree]) fs.utimesSync(target, past, past);
  const plan = w.cleaner().plan({ stale: true });
  assert.deepEqual(plan.items.map(item => [path.basename(item.path), item.action, item.kind]).sort(), [['old.txt', 'remove', 'file'], ['stale', 'remove', 'worktree']]);
  assert.equal(fs.existsSync(old), true, 'plan removes nothing');
});

test('the command line refuses a run that names nothing, and plan prints what it would do', t => {
  const w = world(t);
  const errors = [];
  assert.equal(cleanup.main(['apply'], { stderr: text => errors.push(text) }), 2);
  assert.match(errors.join(''), /^Stopped: nothing was named to clean\. Next: /);
  assert.equal(cleanup.main(['purge', '--stale'], { stderr: () => {} }), 2);
  const scrap = path.join(w.main, '.tmp', 'a.txt'); fs.writeFileSync(scrap, 'x');
  const lines = [];
  assert.equal(cleanup.main(['plan', '--path', scrap, '--path', path.join(w.main, 'src')], { home: w.home, tmpdir: w.tmp, cwd: w.main, stdout: text => lines.push(text) }), 0);
  assert.match(lines.join(''), /- would remove \(file\): .*a\.txt\n- refused: .*src: it is outside every scratch root\n$/);
});

// ---- review findings: each test below reproduces one finding and holds the fix ------------------

test('nothing inside a worktree or a clone is removed piece by piece, and a Git folder is never a scrap', t => {
  const w = world(t);
  // A registered, pushed worktree with an uncommitted edit and an untracked file.
  const tree = w.worktree('live');
  fs.mkdirSync(path.join(tree, 'lib')); fs.writeFileSync(path.join(tree, 'lib', 'code.js'), 'one\n');
  git(tree, 'add', '.'); git(tree, 'commit', '--quiet', '-m', 'lib'); git(tree, 'push', '--quiet');
  fs.writeFileSync(path.join(tree, 'work.txt'), 'edited, not committed\n');
  fs.writeFileSync(path.join(tree, 'lib', 'new-untracked.js'), 'unsaved\n');
  // A full clone under .tmp with an uncommitted tracked edit, and the same under the user-state root.
  const clone = path.join(w.main, '.tmp', 'clone'); spawnSync('git', ['clone', '--quiet', w.remote, clone]);
  fs.writeFileSync(path.join(clone, 'src', 'keep.txt'), 'edited in the clone\n');
  const stateClone = path.join(w.home, '.ai-agent-toolkit', 'user-state', 'tmp', 'checkout');
  fs.mkdirSync(path.dirname(stateClone), { recursive: true }); spawnSync('git', ['clone', '--quiet', w.remote, stateClone]);
  fs.writeFileSync(path.join(stateClone, 'src', 'keep.txt'), 'edited in the state clone\n');
  const inside = 'it is inside a Git checkout; Toolkit removes a whole clean worktree, never part of one';
  const gitPart = 'part of its path is a Git folder; Toolkit never deletes inside one';
  const cases = {
    [path.join(tree, 'work.txt')]: ['keep', inside],
    [path.join(tree, 'lib')]: ['keep', inside],
    [path.join(tree, 'lib', 'new-untracked.js')]: ['keep', inside],
    [path.join(tree, '.git')]: ['refuse', gitPart],
    [path.join(clone, 'src')]: ['keep', inside],
    [path.join(clone, '.git', 'config')]: ['refuse', gitPart],
    [path.join(clone, '.GIT')]: ['refuse', gitPart],
    [path.join(stateClone, 'src')]: ['keep', inside],
    [path.join(stateClone, 'src', 'keep.txt')]: ['keep', inside],
    [tree]: ['keep', 'it has uncommitted changes or untracked files'],
  };
  // Two runs: the second must not find anything the first loosened.
  for (const round of [1, 2]) {
    const result = w.apply({ paths: Object.keys(cases) });
    for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, `run ${round}: ${target}`);
    assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  }
  assert.equal(fs.readFileSync(path.join(tree, 'work.txt'), 'utf8'), 'edited, not committed\n');
  assert.equal(fs.readFileSync(path.join(tree, 'lib', 'new-untracked.js'), 'utf8'), 'unsaved\n');
  assert.equal(git(tree, 'status', '--porcelain'), 'M work.txt\n?? lib/new-untracked.js'.replace('M work', ' M work').trim());
  assert.equal(fs.readFileSync(path.join(clone, 'src', 'keep.txt'), 'utf8'), 'edited in the clone\n');
  assert.equal(fs.readFileSync(path.join(stateClone, 'src', 'keep.txt'), 'utf8'), 'edited in the state clone\n');
});

test('the read-back cannot be skipped: no repository, no binding or another repository deletes nothing', t => {
  const w = world(t);
  const bare = world(t, { store: false });
  const state = path.join(w.home, '.ai-agent-toolkit', 'user-state', 'tmp', 'report.md'); fs.mkdirSync(path.dirname(state), { recursive: true }); fs.writeFileSync(state, 'a review waiting for upload');
  const named = path.join(w.tmp, 'ai-agent-toolkit-g2'); fs.mkdirSync(named); fs.writeFileSync(path.join(named, 'report.md'), 'x');
  const plain = path.join(w.base, 'plain'); fs.mkdirSync(plain);
  // Outside any repository: Git must not find the run's own checkout above the temp folder.
  const outside = (cmd, args, options) => spawnSync(cmd, args, { ...options, env: { ...process.env, GIT_CEILING_DIRECTORIES: w.base } });
  const unbound = w.cleaner({ cwd: plain, run: outside }).apply({ repoRoot: bare.main, paths: [state, named] });
  assert.deepEqual([unbound.read_back.ok, unbound.read_back.reason], [false, 'this repository binds no evidence store, so nothing could be read back']);
  for (const repoRoot of [plain, null]) {
    const none = w.cleaner({ cwd: plain, run: outside }).apply({ repoRoot, paths: [state, named] });
    assert.deepEqual([none.read_back.ok, none.read_back.reason], [false, 'this folder is not inside a repository, so no evidence store could be read back'], String(repoRoot));
  }
  // From inside the governed repository, another repository cannot be named to dodge its store.
  assert.throws(() => w.cleaner().apply({ repoRoot: bare.main, paths: [state] }), /^Error: Stopped: --repo-root names a different repository from the one this session is in\./);
  const refused = w.cli(['apply', '--repo-root', bare.main, '--path', state]);
  assert.deepEqual([refused.code, refused.out], [1, '']);
  assert.match(refused.err, /^Stopped: --repo-root names a different repository/);
  const missing = w.cli(['apply', '--path', state, '--path', named]);
  assert.equal(missing.code, 1);
  assert.match(missing.out, /^Stopped: nothing was deleted, because this repository has an evidence store and no --store <folder> was given\./);
  for (const kept of [state, path.join(named, 'report.md')]) assert.equal(fs.existsSync(kept), true, kept);
  const done = w.apply({ paths: [state, named] });
  assert.deepEqual([done.read_back.note, done.cleaned.files], ['evidence store read back', 2]);
});

test('a scratch root that is a link is refused, so nothing behind it is deleted', t => {
  const w = world(t);
  const victim = path.join(w.base, 'victim'); fs.mkdirSync(victim); fs.writeFileSync(path.join(victim, 'owner.txt'), 'owner data');
  const stateParent = path.join(w.home, '.ai-agent-toolkit', 'user-state'); fs.mkdirSync(stateParent, { recursive: true });
  fs.symlinkSync(victim, path.join(stateParent, 'tmp'), 'junction');
  fs.rmSync(path.join(w.main, '.tmp'), { recursive: true }); fs.symlinkSync(victim, path.join(w.main, '.tmp'), 'junction');
  const targets = [path.join(stateParent, 'tmp', 'owner.txt'), path.join(w.main, '.tmp', 'owner.txt')];
  const result = w.apply({ paths: targets });
  for (const target of targets) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], ['refuse', 'its scratch root is a link, not a real folder'], target);
  assert.equal(fs.readFileSync(path.join(victim, 'owner.txt'), 'utf8'), 'owner data');
});

test('--stale keeps a folder whose deep file changed recently', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'lane'); const deep = path.join(folder, 'a', 'b');
  fs.mkdirSync(deep, { recursive: true }); fs.writeFileSync(path.join(deep, 'live.txt'), 'being written now');
  const idle = path.join(w.main, '.tmp', 'idle'); fs.mkdirSync(path.join(idle, 'a', 'b'), { recursive: true }); fs.writeFileSync(path.join(idle, 'a', 'b', 'old.txt'), 'x');
  const past = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  for (const target of [folder, path.join(folder, 'a'), deep, path.join(idle, 'a', 'b', 'old.txt'), path.join(idle, 'a', 'b'), path.join(idle, 'a'), idle]) fs.utimesSync(target, past, past);
  assert.deepEqual(w.cleaner().plan({ stale: true }).items.map(item => path.basename(item.path)), ['idle']);
});

test('a path that goes through a link below the scratch root is refused, so no checkout behind it loses work', t => {
  const w = world(t);
  const link = 'part of its path is a link; Toolkit never deletes through a link';
  // A clone with an uncommitted tracked edit and an untracked folder, reached through .tmp/alias.
  const clone = path.join(w.main, '.tmp', 'clone'); spawnSync('git', ['clone', '--quiet', w.remote, clone]);
  fs.writeFileSync(path.join(clone, 'src', 'keep.txt'), 'edited in the clone\n');
  fs.symlinkSync(path.join(clone, 'src'), path.join(w.main, '.tmp', 'alias'), 'junction');
  // A registered worktree with an uncommitted tracked edit, reached through .tmp/wt-lib.
  const tree = w.worktree('dirty');
  fs.mkdirSync(path.join(tree, 'lib')); fs.writeFileSync(path.join(tree, 'lib', 'code.js'), 'one\n');
  git(tree, 'add', '.'); git(tree, 'commit', '--quiet', '-m', 'lib'); git(tree, 'push', '--quiet');
  fs.writeFileSync(path.join(tree, 'lib', 'code.js'), 'edited, not committed\n');
  fs.symlinkSync(path.join(tree, 'lib'), path.join(w.main, '.tmp', 'wt-lib'), 'junction');
  // The same under the user-state root, with an untracked file in a folder.
  const stateTmp = path.join(w.home, '.ai-agent-toolkit', 'user-state', 'tmp'); fs.mkdirSync(stateTmp, { recursive: true });
  const stateClone = path.join(stateTmp, 'checkout'); spawnSync('git', ['clone', '--quiet', w.remote, stateClone]);
  fs.writeFileSync(path.join(stateClone, 'src', 'keep.txt'), 'edited in the state clone\n');
  fs.mkdirSync(path.join(stateClone, 'src', 'more')); fs.writeFileSync(path.join(stateClone, 'src', 'more', 'new.txt'), 'unsaved\n');
  fs.symlinkSync(path.join(stateClone, 'src'), path.join(stateTmp, 'alias'), 'junction');
  // A link two levels up, and a link to a plain folder: a link is refused whatever it points at.
  const plain = path.join(w.main, '.tmp', 'plain', 'deep'); fs.mkdirSync(plain, { recursive: true }); fs.writeFileSync(path.join(plain, 'scrap.txt'), 'x');
  fs.symlinkSync(path.join(w.main, '.tmp', 'plain'), path.join(w.main, '.tmp', 'plain-alias'), 'junction');
  const cases = {
    [path.join(w.main, '.tmp', 'alias', 'keep.txt')]: ['refuse', link],
    [path.join(w.main, '.tmp', 'wt-lib', 'code.js')]: ['refuse', link],
    [path.join(stateTmp, 'alias', 'keep.txt')]: ['refuse', link],
    [path.join(stateTmp, 'alias', 'more')]: ['refuse', link],
    [path.join(w.main, '.tmp', 'plain-alias', 'deep', 'scrap.txt')]: ['refuse', link],
    [path.join(w.main, '.tmp', 'alias')]: ['keep', 'it is a link; Toolkit never deletes through or around a link'],
    [path.join(tree, 'lib', 'code.js')]: ['keep', 'it is inside a Git checkout; Toolkit removes a whole clean worktree, never part of one'],
  };
  for (const round of [1, 2]) {
    const result = w.apply({ paths: Object.keys(cases) });
    for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, `run ${round}: ${target}`);
    assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  }
  const said = w.cli(['apply', '--store', w.storeDir, '--path', path.join(w.main, '.tmp', 'alias', 'keep.txt')]);
  assert.match(said.out, /^cleaned: nothing\n- refused: .*part of its path is a link/);
  assert.equal(fs.readFileSync(path.join(clone, 'src', 'keep.txt'), 'utf8'), 'edited in the clone\n');
  assert.equal(git(clone, 'status', '--porcelain'), 'M src/keep.txt');
  assert.equal(git(tree, 'status', '--porcelain'), 'M lib/code.js');
  assert.equal(git(stateClone, 'status', '--porcelain'), 'M src/keep.txt\n?? src/more/');
  assert.equal(fs.readFileSync(path.join(plain, 'scrap.txt'), 'utf8'), 'x');
});

test('a registered worktree whose Git pointer file is missing keeps everything at, inside and around it', t => {
  const w = world(t);
  fs.mkdirSync(path.join(w.main, '.tmp', 'hold'));
  const tree = path.join(w.main, '.tmp', 'hold', 'wt');
  git(w.main, 'worktree', 'add', '--quiet', '-b', 'lane/lost', tree);
  fs.mkdirSync(path.join(tree, 'notes')); fs.writeFileSync(path.join(tree, 'notes', 'unsaved.txt'), 'only copy\n');
  fs.rmSync(path.join(tree, '.git'));
  assert.match(git(w.main, 'worktree', 'list', '--porcelain'), /prunable/);
  const cases = {
    [tree]: ['keep', 'it is a registered worktree whose Git pointer file is missing, so its state cannot be read'],
    [path.join(tree, 'notes')]: ['keep', 'it is inside a registered worktree; Toolkit removes a whole clean worktree, never part of one'],
    [path.join(tree, 'notes', 'unsaved.txt')]: ['keep', 'it is inside a registered worktree; Toolkit removes a whole clean worktree, never part of one'],
    [path.join(w.main, '.tmp', 'hold')]: ['keep', 'it holds a registered worktree, which may carry work that exists nowhere else'],
  };
  for (const round of [1, 2]) {
    const result = w.apply({ paths: Object.keys(cases) });
    for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, `run ${round}: ${target}`);
    assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  }
  assert.equal(fs.readFileSync(path.join(tree, 'notes', 'unsaved.txt'), 'utf8'), 'only copy\n');
  // When Git cannot list the worktrees at all, nothing is judged a scrap.
  const scrap = path.join(w.main, '.tmp', 'scrap.txt'); fs.writeFileSync(scrap, 'x');
  const blind = (cmd, args, options) => (args.slice(2).join(' ') === 'worktree list --porcelain' ? { status: 128, stdout: '', stderr: 'fatal' } : w.run(cmd, args, options));
  const unknown = w.apply({ paths: [scrap] }, { run: blind });
  assert.deepEqual([byPath(unknown, scrap).action, byPath(unknown, scrap).reason], ['keep', 'the list of worktrees could not be read, so it may be part of one']);
  assert.equal(fs.existsSync(scrap), true);
});

test('a Git folder in any spelling and a bare repository are never scraps', t => {
  const w = world(t);
  // A clone whose Git folder is spelled .GIT, inside a holder folder.
  const holder = path.join(w.main, '.tmp', 'holder'); fs.mkdirSync(holder);
  spawnSync('git', ['clone', '--quiet', w.remote, path.join(holder, 'clone')]);
  fs.renameSync(path.join(holder, 'clone', '.git'), path.join(holder, 'clone', '.GIT'));
  fs.writeFileSync(path.join(holder, 'clone', 'src', 'keep.txt'), 'edited\n');
  // A bare repository holding a commit that exists nowhere else, alone and inside a folder.
  const bare = path.join(w.main, '.tmp', 'backup.git');
  spawnSync('git', ['clone', '--quiet', '--bare', w.remote, bare]);
  const maker = path.join(w.base, 'maker'); spawnSync('git', ['clone', '--quiet', bare, maker]);
  fs.writeFileSync(path.join(maker, 'unique.txt'), 'only here\n'); git(maker, 'add', '.'); git(maker, 'commit', '--quiet', '-m', 'unique'); git(maker, 'push', '--quiet');
  const unique = git(bare, 'rev-parse', 'HEAD');
  const box = path.join(w.main, '.tmp', 'box'); fs.mkdirSync(box);
  spawnSync('git', ['clone', '--quiet', '--bare', w.remote, path.join(box, 'inner.git')]);
  const stateBare = path.join(w.home, '.ai-agent-toolkit', 'user-state', 'tmp', 'keep.git');
  fs.mkdirSync(path.dirname(stateBare), { recursive: true }); spawnSync('git', ['clone', '--quiet', '--bare', w.remote, stateBare]);
  const checkout = 'it holds a Git checkout, which may carry work that exists nowhere else';
  const repository = 'it holds a Git repository, which may carry commits that exist nowhere else';
  const cases = {
    [holder]: ['keep', checkout],
    [path.join(holder, 'clone')]: ['keep', 'it is a Git checkout that is not a registered worktree of this repository'],
    [path.join(holder, 'clone', 'src', 'keep.txt')]: ['keep', 'it is inside a Git checkout; Toolkit removes a whole clean worktree, never part of one'],
    [bare]: ['keep', repository],
    [path.join(bare, 'objects')]: ['keep', 'it is inside a Git repository; Toolkit never deletes part of one'],
    [path.join(bare, 'HEAD')]: ['keep', 'it is inside a Git repository; Toolkit never deletes part of one'],
    [box]: ['keep', repository],
    [stateBare]: ['keep', repository],
  };
  for (const round of [1, 2]) {
    const result = w.apply({ paths: Object.keys(cases) });
    for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, `run ${round}: ${target}`);
    assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  }
  // Left untouched for longer than the stale limit, they are still kept.
  const far = { now: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) };
  const stale = w.apply({ stale: true }, far);
  assert.deepEqual(stale.items.filter(item => item.action !== 'keep'), []);
  assert.deepEqual(stale.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  assert.equal(git(bare, 'cat-file', '-t', unique), 'commit');
  assert.equal(fs.readFileSync(path.join(holder, 'clone', 'src', 'keep.txt'), 'utf8'), 'edited\n');
});

test('a Git setting that hides untracked files, or an index flag that hides an edit, never makes a worktree look clean', t => {
  const w = world(t);
  const dirty = 'it has uncommitted changes or untracked files';
  const hidden = 'it has files Git was told not to check (assume-unchanged or skip-worktree), so an edit could be hidden';
  const fresh = name => { const tree = w.worktree(name); fs.mkdirSync(path.join(tree, 'notes')); fs.writeFileSync(path.join(tree, 'notes', 'unsaved.txt'), 'only copy\n'); return tree; };
  // The setting in the repository's own config hides untracked and ignored files from a plain status.
  git(w.main, 'config', 'status.showUntrackedFiles', 'no');
  const untracked = fresh('untracked');
  const ignored = w.worktree('ignored'); fs.writeFileSync(path.join(ignored, 'build.log'), 'ignored but unsaved\n');
  assert.equal(git(untracked, 'status', '--porcelain', '--ignored'), '', 'the plain status the old code ran shows nothing');
  const assumed = w.worktree('assumed'); git(assumed, 'update-index', '--assume-unchanged', 'work.txt'); fs.writeFileSync(path.join(assumed, 'work.txt'), 'edited, hidden\n');
  const skipped = w.worktree('skipped'); git(skipped, 'update-index', '--skip-worktree', 'work.txt'); fs.writeFileSync(path.join(skipped, 'work.txt'), 'edited, hidden\n');
  const clean = w.worktree('clean');
  const cases = { [untracked]: ['keep', dirty], [ignored]: ['keep', 'it holds ignored files, which removal would delete'], [assumed]: ['keep', hidden], [skipped]: ['keep', hidden] };
  for (const round of [1, 2]) {
    const result = w.apply({ paths: Object.keys(cases) });
    for (const [target, expected] of Object.entries(cases)) assert.deepEqual([byPath(result, target).action, byPath(result, target).reason], expected, `run ${round}: ${target}`);
    assert.deepEqual(result.cleaned, { worktrees: 0, files: 0, folders: 0, branches: 0 });
  }
  assert.equal(fs.readFileSync(path.join(untracked, 'notes', 'unsaved.txt'), 'utf8'), 'only copy\n');
  assert.equal(fs.readFileSync(path.join(ignored, 'build.log'), 'utf8'), 'ignored but unsaved\n');
  assert.equal(fs.readFileSync(path.join(assumed, 'work.txt'), 'utf8'), 'edited, hidden\n');
  assert.equal(fs.readFileSync(path.join(skipped, 'work.txt'), 'utf8'), 'edited, hidden\n');
  // The same setting in the user's global Git config.
  git(w.main, 'config', '--unset', 'status.showUntrackedFiles');
  const globalConfig = path.join(w.base, 'global.gitconfig'); fs.writeFileSync(globalConfig, '[status]\n\tshowUntrackedFiles = no\n');
  w.gitEnv = { GIT_CONFIG_GLOBAL: globalConfig };
  assert.deepEqual([byPath(w.cleaner().plan({ paths: [untracked] }), untracked).action, byPath(w.cleaner().plan({ paths: [untracked] }), untracked).reason], ['keep', dirty]);
  // A worktree that really is clean still goes, with the setting on.
  const done = w.apply({ paths: [clean] });
  assert.deepEqual([byPath(done, clean).action, done.cleaned.worktrees], ['removed', 1]);
  // The evidence store read-back does not trust a hidden untracked file either.
  w.gitEnv = {};
  git(w.storeDir, 'config', 'status.showUntrackedFiles', 'no'); fs.writeFileSync(path.join(w.storeDir, 'not-yet-added.md'), 'evidence not committed\n');
  const scrap = path.join(w.main, '.tmp', 'scrap.txt'); fs.writeFileSync(scrap, 'x');
  const held = w.apply({ paths: [scrap] });
  assert.deepEqual([held.read_back.ok, held.read_back.reason, fs.existsSync(scrap)], [false, 'the evidence store checkout has changes that are not committed', true]);
  // Every state read asks for all untracked files by flag, and Git never gets a redirecting variable.
  assert.ok(cleanup.STATUS.includes('--untracked-files=all') && cleanup.STATUS.includes('--ignore-submodules=none'));
  const seen = [];
  process.env.GIT_DIR = path.join(w.base, 'elsewhere.git'); process.env.GIT_WORK_TREE = w.base; process.env.GIT_INDEX_FILE = path.join(w.base, 'index');
  t.after(() => { delete process.env.GIT_DIR; delete process.env.GIT_WORK_TREE; delete process.env.GIT_INDEX_FILE; });
  w.cleaner({ run: (cmd, args, options) => { seen.push(Object.keys(options.env).filter(name => /^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(name))); return w.run(cmd, args, options); } }).plan({ paths: [scrap] });
  assert.ok(seen.length > 0 && seen.every(names => names.length === 0));
});

test('a scratch root that is itself a checkout or a repository, or sits inside one, gives up nothing that repository owns', t => {
  const root = 'its scratch root is itself a Git checkout or repository; Toolkit never deletes part of one';
  // .tmp is itself a clone with an uncommitted tracked edit.
  const a = world(t);
  fs.rmSync(path.join(a.main, '.tmp'), { recursive: true }); spawnSync('git', ['clone', '--quiet', a.remote, path.join(a.main, '.tmp')]);
  fs.writeFileSync(path.join(a.main, '.tmp', 'src', 'keep.txt'), 'edited\n');
  // The user-state temp folder is itself a clone.
  const stateTmp = path.join(a.home, '.ai-agent-toolkit', 'user-state', 'tmp'); fs.mkdirSync(path.dirname(stateTmp), { recursive: true });
  spawnSync('git', ['clone', '--quiet', a.remote, stateTmp]); fs.writeFileSync(path.join(stateTmp, 'src', 'keep.txt'), 'edited\n');
  const first = { [path.join(a.main, '.tmp', 'src', 'keep.txt')]: ['keep', root], [path.join(a.main, '.tmp', 'src')]: ['keep', root], [path.join(stateTmp, 'src', 'keep.txt')]: ['keep', root] };
  const one = a.apply({ paths: Object.keys(first) });
  for (const [target, expected] of Object.entries(first)) assert.deepEqual([byPath(one, target).action, byPath(one, target).reason], expected, target);
  assert.equal(git(path.join(a.main, '.tmp'), 'status', '--porcelain'), 'M src/keep.txt');
  assert.equal(git(stateTmp, 'status', '--porcelain'), 'M src/keep.txt');
  // .tmp laid out as a bare repository.
  const b = world(t);
  fs.rmSync(path.join(b.main, '.tmp'), { recursive: true }); spawnSync('git', ['clone', '--quiet', '--bare', b.remote, path.join(b.main, '.tmp')]);
  const bare = b.apply({ paths: [path.join(b.main, '.tmp', 'objects'), path.join(b.main, '.tmp', 'HEAD')] });
  assert.deepEqual(bare.items.map(item => [item.action, item.reason]), [['keep', root], ['keep', root]]);
  // The home folder is a repository: what it tracks or does not ignore under the state root is kept.
  const c = world(t);
  const state = path.join(c.home, '.ai-agent-toolkit', 'user-state', 'tmp'); fs.mkdirSync(state, { recursive: true });
  spawnSync('git', ['init', '--quiet', '-b', 'main', c.home]);
  const trackedFile = path.join(state, 'tracked.md'), loose = path.join(state, 'loose.md');
  fs.writeFileSync(trackedFile, 'kept in the home repository\n'); fs.writeFileSync(loose, 'not ignored\n');
  git(c.home, 'add', '-f', '.ai-agent-toolkit/user-state/tmp/tracked.md'); git(c.home, 'commit', '--quiet', '-m', 'dotfiles');
  const homeRepo = c.apply({ paths: [trackedFile, loose] });
  assert.deepEqual([byPath(homeRepo, trackedFile).reason, byPath(homeRepo, loose).reason], ['a Git repository above its scratch root tracks files in it', 'a Git repository above its scratch root does not ignore it, so it may be real work']);
  assert.deepEqual([fs.existsSync(trackedFile), fs.existsSync(loose)], [true, true]);
  // Once that repository ignores the scratch folder, an untracked scrap there goes as before.
  fs.writeFileSync(path.join(c.home, '.gitignore'), '.ai-agent-toolkit/\n');
  const gone = c.apply({ paths: [trackedFile, loose] });
  assert.deepEqual([byPath(gone, trackedFile).action, byPath(gone, loose).action, fs.existsSync(trackedFile)], ['keep', 'removed', true]);
  // When that repository cannot be read, nothing under it is a scrap.
  const other = path.join(state, 'other.md'); fs.writeFileSync(other, 'x');
  const blind = (cmd, args, options) => (args.slice(2).join(' ') === 'rev-parse --show-toplevel' ? { status: 128, stdout: '', stderr: 'fatal: detected dubious ownership' } : c.run(cmd, args, options));
  const unread = c.apply({ paths: [other] }, { run: blind });
  assert.deepEqual([byPath(unread, other).action, byPath(unread, other).reason], ['keep', 'a Git repository above its scratch root could not be read, so it may be that repository\'s work']);
});

test('a Windows short name cannot hide a worktree: paths are compared by the name the system reports', t => {
  const w = world(t);
  // A file system that also answers to a short name, the way Windows does for LOSTWO~1.
  const alias = (short, long) => {
    const expand = value => (typeof value === 'string' ? value.split(short).join(long) : value);
    const fake = new Proxy(fs, { get: (target, key) => {
      if (key === 'realpathSync') {
        // Node's own resolver keeps the short name as typed; the system's resolver gives the real one.
        const plain = value => { fs.realpathSync(expand(value)); return value; };
        plain.native = value => fs.realpathSync.native(expand(value));
        return plain;
      }
      return typeof target[key] === 'function' ? (first, ...rest) => target[key](expand(first), ...rest) : target[key];
    } });
    const run = (cmd, args, options) => w.run(cmd, args.map(expand), options);
    return { fs: fake, run };
  };
  // A lost-pointer worktree under .tmp/worktrees, named through its short name.
  const tree = path.join(w.main, '.tmp', 'worktrees', 'lostworktree');
  git(w.main, 'worktree', 'add', '--quiet', '-b', 'lane/lostworktree', tree);
  fs.mkdirSync(path.join(tree, 'notes')); fs.writeFileSync(path.join(tree, 'notes', 'unsaved.txt'), 'only copy\n');
  fs.rmSync(path.join(tree, '.git'));
  const shortTree = path.join(w.main, '.tmp', 'worktrees', 'LOSTWO~1');
  const below = w.apply({ paths: [shortTree, path.join(shortTree, 'notes')] }, alias('LOSTWO~1', 'lostworktree'));
  assert.deepEqual(below.items.map(item => [item.action, item.reason]), Array(2).fill(['refuse', 'its path is not its real path (a link or a short name is in it); name it by its real path']));
  // The OS temp folder itself known by a short name, with a lost-pointer worktree in a Toolkit temp folder.
  const lane = path.join(w.tmp, 'ai-agent-toolkit-lane'); fs.mkdirSync(lane);
  const tempTree = path.join(lane, 'wt');
  git(w.main, 'worktree', 'add', '--quiet', '-b', 'lane/temp', tempTree);
  fs.writeFileSync(path.join(tempTree, 'unsaved.txt'), 'only copy\n'); fs.rmSync(path.join(tempTree, '.git'));
  const shortTmp = path.join(w.base, 'OSTEMP~1');
  const faked = alias('OSTEMP~1', 'ostemp');
  const above = w.apply({ paths: [path.join(shortTmp, 'ai-agent-toolkit-lane', 'wt'), path.join(shortTmp, 'ai-agent-toolkit-lane')] }, { ...faked, tmpdir: shortTmp });
  assert.deepEqual(above.items.map(item => [item.action, item.reason]), [
    ['keep', 'it is a registered worktree whose Git pointer file is missing, so its state cannot be read'],
    ['keep', 'it holds a registered worktree, which may carry work that exists nowhere else'],
  ]);
  assert.deepEqual([below.cleaned, above.cleaned], Array(2).fill({ worktrees: 0, files: 0, folders: 0, branches: 0 }));
  assert.equal(fs.readFileSync(path.join(tree, 'notes', 'unsaved.txt'), 'utf8'), 'only copy\n');
  assert.equal(fs.readFileSync(path.join(tempTree, 'unsaved.txt'), 'utf8'), 'only copy\n');
});

// Windows can hold a file in a scrap for a moment (a virus scan, an editor letting go). Node 24's
// rmSync maxRetries gives up on a held file at once (Node 22 retries), so cleanup retries on any
// version, and a scrap still held at the deadline is reported failed, never counted as cleaned.
test('a scrap with a file another process holds open is removed once the hold ends', async t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-held');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  fs.writeFileSync(path.join(folder, 'held.bin'), 'held'); // there before cleanup looks, as a held file is
  const seen = holdOnRemove(t, folder);
  let done;
  try { done = w.apply({ paths: [folder] }); } finally { await seen.hold?.released; }
  assert.equal(seen.target, folder, 'the scrap was removed while held');
  assert.equal(byPath(done, folder).action, 'removed');
  assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 2, folders: 1, branches: 0 }]);
  assert.equal(fs.existsSync(folder), false);
});

test('a scrap still held when the wait ends is reported failed with its error and counted nowhere', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-stuck');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  let tries = 0;
  const stuck = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => { if (path.resolve(item) !== folder) return target.rmSync(item, options); tries += 1; throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${item}'`), { code: 'EPERM' }); }
    : target[key]) });
  // Each retry first checks the scrap again (a few Git reads, over a second apart on a loaded
  // machine), so this asks only that it retried within the wait; the 100 ms pace of the retries is
  // the shared removal's own test (remove-temp-folder.test.cjs).
  const started = Date.now();
  const done = w.apply({ paths: [folder] }, { fs: stuck, heldWaitMs: 1500 });
  assert.ok(Date.now() - started >= 1500, 'it waited for the hold to end');
  assert.ok(tries >= 2, `tried ${tries} times`);
  assert.deepEqual([byPath(done, folder).action, byPath(done, folder).reason], ['failed', 'EPERM']);
  assert.deepEqual([done.failed, done.cleaned], [[folder], { worktrees: 0, files: 0, folders: 0, branches: 0 }]);
  assert.equal(fs.existsSync(path.join(folder, 'a.txt')), true);
});

// While cleanup waits out a held file, something else can write into the scrap. The scrap is checked
// again before each retry, so one that changed is kept with what is left in it, never removed with it.
// The first try of each case fails as a held file does, after `during` runs (the other writer, or
// the part of the scrap that try removed); later tries remove for real.
// A folder in `unreadable` cannot be listed, as one the user has no rights to.
function heldOnce(folder, during, { unreadable = new Set() } = {}) {
  let tries = 0;
  const files = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => {
      if (path.resolve(item) !== folder) return target.rmSync(item, options);
      tries += 1;
      if (tries > 1) return target.rmSync(item, options);
      during();
      throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${item}'`), { code: 'EPERM' });
    }
    : key === 'readdirSync'
      ? (item, ...rest) => { if (unreadable.has(path.resolve(item))) throw Object.assign(new Error(`EACCES: permission denied, scandir '${item}'`), { code: 'EACCES' }); return target.readdirSync(item, ...rest); }
      : target[key]) });
  return { files, tries: () => tries };
}

const unreadable = new Set();
for (const [name, during, reason] of [
  ['a new file', folder => fs.writeFileSync(path.join(folder, 'new.txt'), 'written while held\n'), /changed while cleanup waited/],
  ['a new folder', folder => fs.mkdirSync(path.join(folder, 'more')), /changed while cleanup waited/],
  ['a changed file', folder => fs.writeFileSync(path.join(folder, 'a.txt'), 'edited while held, now longer\n'), /changed while cleanup waited/],
  ['a file changed only in its modified time', folder => { const later = new Date(Date.now() + 60000); fs.utimesSync(path.join(folder, 'a.txt'), later, later); }, /changed while cleanup waited/],
  ['a removed name back as a folder', folder => { fs.rmSync(path.join(folder, 'a.txt')); fs.mkdirSync(path.join(folder, 'a.txt')); }, /changed while cleanup waited/],
  ['an entry it cannot read', folder => { const locked = path.join(folder, 'locked'); fs.mkdirSync(locked); unreadable.add(locked); }, /part of it could not be read/],
  ['a link', folder => { const away = `${folder}-away`; fs.mkdirSync(away); fs.symlinkSync(away, path.join(folder, 'away'), 'junction'); }, /it holds a link/],
]) {
  test(`a held scrap that gets ${name} before the retry is kept, not removed`, t => {
    const w = world(t);
    const folder = path.join(w.main, '.tmp', 'run-changed');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
    const held = heldOnce(folder, () => during(folder), { unreadable });
    const done = w.apply({ paths: [folder] }, { fs: held.files, heldWaitMs: 2000 });
    assert.equal(held.tries(), 1, 'no retry after the change');
    assert.equal(byPath(done, folder).action, 'keep');
    assert.match(byPath(done, folder).reason, reason);
    assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 0, folders: 0, branches: 0 }]);
    assert.equal(fs.existsSync(folder), true, 'the scrap and what was written into it are kept');
  });
}

test('a held scrap that only lost what the first try removed is still removed on the retry', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-partial');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  for (const name of ['a.txt', 'b.txt', path.join('sub', 'c.txt')]) fs.writeFileSync(path.join(folder, name), name);
  const held = heldOnce(folder, () => fs.rmSync(path.join(folder, 'sub'), { recursive: true }));
  const done = w.apply({ paths: [folder] }, { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 2);
  assert.equal(byPath(done, folder).action, 'removed');
  assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 3, folders: 1, branches: 0 }]);
  assert.equal(fs.existsSync(folder), false);
});

test('a held scrap that something else removes while cleanup waits is reported gone, not kept', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-taken');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const held = heldOnce(folder, () => fs.rmSync(folder, { recursive: true }));
  const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 1, 'no retry once it is gone');
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n', 'not listed as kept or failed');
});

// Only a missing path is gone. A scrap whose own entry cannot be read while cleanup waits (lstat
// fails with a permission error) may still be on disk, so it is kept and listed with why.
for (const [code, gone] of [['EPERM', false], ['EACCES', false], ['ENOTDIR', true]]) {
  test(`a held scrap whose lstat fails with ${code} while cleanup waits is ${gone ? 'reported gone' : 'kept and listed, not reported gone'}`, t => {
    const w = world(t);
    const folder = path.join(w.main, '.tmp', 'run-unreadable');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
    let failing = false;
    const held = heldOnce(folder, () => { failing = true; });
    const files = new Proxy(held.files, { get: (target, key) => (key === 'lstatSync'
      ? (item, ...rest) => { if (failing && path.resolve(item) === folder) throw Object.assign(new Error(`${code}: lstat '${item}'`), { code }); return target.lstatSync(item, ...rest); }
      : target[key]) });
    const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: files, heldWaitMs: 2000 });
    assert.equal(held.tries(), 1, 'no retry');
    assert.equal(said.code, 0, said.err);
    assert.equal(fs.existsSync(folder), true);
    if (gone) assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n');
    else {
      assert.ok(said.out.includes(folder), said.out);
      assert.ok(said.out.includes(`could not be read (${code})`), said.out);
    }
  });
}

// The snapshot walks as far as the pre-delete check does, so a scrap of exactly that many entries
// that nothing touched is still removed once the hold ends. The entries are listed, not written.
test('a held scrap of exactly the walk limit of entries that did not change is removed on the retry', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-full');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const one = fs.lstatSync(path.join(folder, 'a.txt'));
  const names = Array.from({ length: 50000 }, (_, index) => `f${index}`);
  const held = heldOnce(folder, () => {});
  const files = new Proxy(held.files, { get: (target, key) => (key === 'readdirSync'
    ? (item, ...rest) => (path.resolve(item) === folder ? names : target.readdirSync(item, ...rest))
    : key === 'lstatSync'
      ? (item, ...rest) => (path.dirname(path.resolve(item)) === folder ? one : target.lstatSync(item, ...rest))
      : target[key]) });
  const done = w.apply({ paths: [folder] }, { fs: files, heldWaitMs: 2000 });
  assert.equal(byPath(done, folder).files, 50000, 'the pre-delete walk counted every entry');
  assert.equal(held.tries(), 2);
  assert.equal(byPath(done, folder).action, 'removed');
  assert.equal(fs.existsSync(folder), false);
});

test('a held single-file scrap that is edited before the retry is kept', t => {
  const w = world(t);
  const file = path.join(w.main, '.tmp', 'held.log');
  fs.writeFileSync(file, 'x');
  let tries = 0;
  const files = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => {
      if (path.resolve(item) !== file) return target.rmSync(item, options);
      tries += 1;
      if (tries > 1) return target.rmSync(item, options);
      fs.appendFileSync(file, 'more written while held\n');
      throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${item}'`), { code: 'EBUSY' });
    }
    : target[key]) });
  const done = w.apply({ paths: [file] }, { fs: files, heldWaitMs: 2000 });
  assert.equal(tries, 1);
  assert.deepEqual([byPath(done, file).action, byPath(done, file).kind], ['keep', 'file']);
  assert.match(byPath(done, file).reason, /changed while cleanup waited/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'xmore written while held\n');
});
