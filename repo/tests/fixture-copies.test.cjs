'use strict';

// The test fixtures that are made once a file and copied (#2249 row 114): what one test does to its copy never reaches the
// next one, and what is read from git's files is what git says. A fixture that leaked would let a later test pass or fail
// for what an earlier one did.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const { SCOPE } = require('../scripts/check-hook-scope.cjs');
const { ROOT, RealCopy } = require('./support/hook-scope-fixture.cjs');
const owed = require('./support/owed-check-fixture.cjs');
const { quietGit } = require('./support/quiet-git.cjs');
const { BRANCH, builderFolder, refOf } = require('./support/unsaved-build.cjs');
const { commitAt, commitWork, gitIn, lostBuild, remove } = require('./support/unsaved-builds-scene.cjs');

const MODULE = 'repo/scripts/toolkit-issue-closure.cjs';
const NEW = 'repo/scripts/not-in-the-repository.cjs';
// Every file of a folder with its bytes.
const held = root => new Map(fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
  .map(entry => path.join(entry.parentPath, entry.name)).sort().map(file => [path.relative(root, file), fs.readFileSync(file, 'latin1')]));

test('the copy of the real hook files is whole again after each test that changed it', async t => {
  const start = held(new RealCopy(t).root);
  for (const rel of [MODULE, SCOPE]) assert.equal(start.get(path.normalize(rel)), fs.readFileSync(path.join(ROOT, rel), 'latin1'), rel);
  for (const [name, change] of [
    ['a file changed twice, then read by the check', copy => { copy.append(MODULE, '// one\n'); copy.append(MODULE, '// two\n'); copy.run(); }],
    ['a new file, written twice', copy => { copy.write(NEW, 'one'); copy.write(NEW, 'two'); }],
    ['the check run on another scope file', copy => { copy.run({ ...copy.scope, hooks: [] }); }],
    ['a file emptied, then a new one, then the first again', copy => { copy.write(MODULE, ''); copy.write(NEW, 'x'); copy.write(MODULE, 'y'); }],
  ]) {
    await t.test(name, t2 => {
      const copy = new RealCopy(t2);
      change(copy);
      assert.notDeepEqual(held(copy.root), start, 'the change was made');
    });
    assert.deepEqual(held(new RealCopy(t).root), start, `after: ${name}`);
  }
});

test('red-first: each builder\'s folder is the one asked for, whatever a test did to the one before', t => {
  const now = Date.now();
  const age = fx => Math.round((now - Number(fx.git('log', '-1', '--format=%ct')) * 1000) / 60000);
  const origin = fx => JSON.parse(fs.readFileSync(path.join(fx.work, '.github', 'toolkit-programme.json'), 'utf8')).repository;
  const first = builderFolder(t, { now, committed: 180 });
  const clean = held(first.work).size;
  first.commit(5, 'more.txt');
  first.write('stray.txt');
  first.push();
  const second = builderFolder(t, { now, committed: 180 });
  assert.deepEqual([age(second), second.git('status', '--porcelain'), second.remoteHas(BRANCH), held(second.work).size], [180, '', null, clean]);
  assert.equal(age(builderFolder(t, { now, committed: 60 })), 60, 'another age');
  assert.equal(age(builderFolder(t, { now: now - 60 * 60000, committed: 60 })), 120, 'the same age on another clock');
  const plain = builderFolder(t, { now });
  assert.equal(plain.git('rev-list', '--count', 'refs/remotes/origin/main..HEAD'), '0', 'no commit asked for');
  assert.deepEqual([origin(plain), origin(builderFolder(t, { now, name: 'other' }))], ['toolkit-test-fixture/unsaved', 'toolkit-test-fixture/other'], 'another repository');
});

// #2366 row 158: after a commit Git starts its own clean-up in the background, with a lock file in the repository. A copy made while
// that stood there held a file more than the next one, so the test above failed now and then.
const traced = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
const cleanUps = said => said.filter(({ event, argv }) => event === 'child_start' && argv.some(word => ['maintenance', 'gc'].includes(word))).map(({ argv }) => argv.join(' '));
test('no command in a builder\'s folder starts Git\'s own clean-up, the ones that make it included', t => {
  const trace = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-trace-')), 'trace.json'), before = process.env.GIT_TRACE2_EVENT;
  t.after(() => { if (before === undefined) delete process.env.GIT_TRACE2_EVENT; else process.env.GIT_TRACE2_EVENT = before; fs.rmSync(path.dirname(trace), { recursive: true, force: true }); });
  process.env.GIT_TRACE2_EVENT = trace;
  const fx = builderFolder(t, { name: 'traced' });
  fx.commit(5, 'more.txt');
  fx.push();
  const said = traced(trace);
  assert.ok(said.filter(({ event, argv }) => event === 'start' && argv.includes('commit')).length >= 2, 'the commits are in the trace');
  assert.deepEqual(cleanUps(said), []);
});
// The cause itself, by Git's own trace: what starts the clean-up in a repository as Git makes it, and that nothing does once quietGit
// turned it off there. With the scan below this holds in each repository a fixture makes. Each kind of repository and of copy is here.
test('quietGit leaves no command that starts the clean-up, in any kind of repository', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-kinds-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); let step = 0;
  const started = quiet => {
    const at = name => path.join(root, quiet ? 'quiet' : 'plain', name); fs.mkdirSync(at('.'), { recursive: true }); const own = { GIT_CONFIG_GLOBAL: path.join(root, 'none'), GIT_CONFIG_NOSYSTEM: '1' };
    const git = (name, folder, ...args) => {
      const trace = path.join(root, `${step += 1}.json`); const ran = spawnSync('git', ['-C', at(folder), '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...own, GIT_TRACE2_EVENT: trace } });
      assert.equal(ran.status, 0, `${args.join(' ')}: ${ran.stderr}`); return cleanUps(traced(trace)).length ? [name] : [];
    };
    const make = (folder, ...args) => { const said = git(folder, '.', ...args, at(folder)); if (quiet) quietGit(at(folder)); return said; }; const commit = ['commit', '-q', '--allow-empty', '-m', 'one'];
    return [
      ...make('checkout', 'init', '-q', '-b', 'main'), ...make('bare', 'init', '-q', '--bare', '-b', 'main'), ...git('commit', 'checkout', ...commit), ...git('push', 'checkout', 'push', '-q', at('bare'), 'main'), ...make('clone', 'clone', '-q', at('bare')),
      ...git('commit before a fetch', 'checkout', ...commit), ...git('push again', 'checkout', 'push', '-q', at('bare'), 'main'), ...git('fetch', 'clone', 'fetch', '-q'), ...git('merge', 'clone', 'merge', '-q', 'origin/main'),
      ...git('worktree', 'checkout', 'worktree', 'add', '-q', '-b', 'side', at('worktree')), ...git('commit in the worktree', 'worktree', ...commit), ...(fs.cpSync(at('clone'), at('copy'), { recursive: true }), git('commit in a copy', 'copy', ...commit)),
    ];
  };
  const plain = started(false); for (const name of ['commit', 'push', 'fetch', 'merge', 'commit in the worktree', 'commit in a copy']) assert.ok(plain.includes(name), `${name} starts it in a plain repository: ${plain}`);
  assert.deepEqual(started(true), []);
});

// How many repositories a file makes, and in how many it turns the clean-up off: a call for each, or a loop over a written list. The two
// sides of one choice (`bare ? ['init', …] : ['init', …]`) make one, a second call for the same one right after the first is none, and what a
// comment says is nothing. Every shared fixture has to do it in each one. A test file has to where it copies a folder whole, as the copy is
// where the lock file shows.
const MAKES = /(?<!: |\] : \[|note\()(["'`])(?:git )?(?:init(?:\1[,\])]| -)|clone(?:\1[,\]]| -))/g; const isWhole = text => [...text.matchAll(/\bcp(?:Sync)?\([^;]*?recursive: true[^;}]*\}/g)].some(([call]) => !call.includes('filter')) || (/\bcp(?:Sync)?\(/.test(text) && /= \{[^}]*recursive: true/.test(text));
const codeOf = text => text.replace(/^\s*\/\/.*$/gm, '').replace(/(?<=[;{}),] )\/\/ .*$/gm, '');
const quieted = text => {
  let last = ''; const steps = [...text.matchAll(new RegExp(`${MAKES.source}|(?:for \\(const \\w+ of \\[([^\\n]*?)\\]\\) )?quietGit\\(([^\\n;]*)`, 'g'))];
  return steps.reduce((sum, [all, , list, at]) => { const isAgain = at !== undefined && all === last; last = all; return sum + (at === undefined || isAgain ? 0 : list === undefined ? 1 : list.replace(/\([^()]*\)/g, '').split(',').length); }, 0) + text.split('...QUIET_CALL').length - 1;
};
const isLoud = (name, said) => { const text = codeOf(said); return (!name.endsWith('.test.cjs') || isWhole(text)) && (text.match(MAKES) || []).length > quieted(text); };
test('every shared fixture, and every test that copies its repository, turns that clean-up off in each one it makes', () => {
  const files = ['', 'support/'].flatMap(folder => fs.readdirSync(path.join(__dirname, folder)).filter(name => name.endsWith('.cjs')).map(name => [folder + name, fs.readFileSync(path.join(__dirname, folder, name), 'utf8')])).filter(([name]) => name !== path.basename(__filename));
  const making = files.filter(([, text]) => text.match(MAKES)); assert.ok(making.filter(([name]) => !name.endsWith('.test.cjs')).length > 20, 'the fixtures are found'); assert.ok(making.filter(([name, text]) => name.endsWith('.test.cjs') && isWhole(text)).length > 5, 'the tests that copy are found');
  assert.deepEqual(making.filter(([name, text]) => isLoud(name, text)).map(([name]) => name), []);
});
test('that scan sees each repository that is left out', () => {
  const init = at => `git(dir, 'init', '--quiet', ${at});\n`; const copy = 'fs.cpSync(a, b, { recursive: true });\n'; const quiet = at => `quietGit(${at});\n`;
  for (const [what, name, text, loud] of [
    ['two are made and one is quiet', 'a.cjs', init('a') + init('b') + quiet('a'), true], ['the same in a test that copies', 'a.test.cjs', init('a') + init('b') + quiet('a') + copy, true],
    ['a list of two, and a third one', 'a.cjs', init('a') + init('b') + init('c') + 'for (const one of [a, b]) quietGit(one);\n', true], ['a path with commas is one', 'a.cjs', init('a') + init('b') + "for (const one of [path.join(a, 'b', 'c')]) quietGit(one);\n", true],
    ['a clone beside it', 'a.cjs', `${init('a')}${quiet('a')}run(['clone', a, b]);\n`, true], ['the helper is loaded and not used', 'a.cjs', `const { quietGit } = require('./quiet-git.cjs');\n${init('a')}`, true], ['a test with two copies, one of them filtered', 'a.test.cjs', `${init('a')}fs.cpSync(a, b, { recursive: true, filter });\n${copy}`, true],
    ['a choice, and one beside it', 'a.cjs', `git(bare ? ['init', '--bare'] : ['init']);\n${init('b')}${quiet('a')}`, true], ['one choice is one', 'a.cjs', `git(bare ? ['init', '--bare'] : ['init']);\n${quiet('a')}`, false],
    ['one is made quiet twice', 'a.cjs', init('a') + init('b') + quiet('a') + quiet('a'), true], ['a comment says so', 'a.cjs', `${init('a')}// ${quiet('a')}run(); // quietGit(a)\n`, true], ['the command as one text', 'a.cjs', "execSync('git init -q');\n", true], ['a copy with more settings, over two lines', 'a.test.cjs', `${init('a')}fs.cpSync(a, b,\n  { force: true, recursive: true, dereference: true });\n`, true],
    ['a copy whose settings stand elsewhere', 'a.test.cjs', `const whole = { recursive: true };\n${init('a')}fs.cpSync(a, b, whole);\n`, true], ['a copy by a promise', 'a.test.cjs', `${init('a')}await fs.promises.cp(a, b, { recursive: true });\n`, true], ['the command in other quotes', 'a.cjs', 'git(a, "init", "-q");\n', true],
    ['each one is quiet', 'a.cjs', init('a') + init('b') + quiet('a') + quiet('b'), false], ['a list of both', 'a.test.cjs', `${init('a')}${init('b')}for (const one of [a, path.join(b, 'c')]) quietGit(one);\n${copy}`, false],
    ['a test that copies nothing', 'a.test.cjs', init('a'), false], ['a word that is no command', 'a.test.cjs', `note('clone', 'x'); const one = { subtype: 'init', x };\n${copy}`, false],
  ]) assert.equal(isLoud(name, text), loud, what);
});

test('the controller\'s own repository starts empty in every fixture', t => {
  const heads = fx => fs.readdirSync(path.join(fx.work, '.git', 'refs', 'heads'));
  const first = owed.fixture(t);
  const config = fs.readFileSync(path.join(first.work, '.git', 'config'), 'utf8');
  gitIn(first.work, 'commit', '--quiet', '--allow-empty', '-m', 'Mine');
  gitIn(first.work, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitIn(first.work, 'config', 'fixture.changed', 'yes');
  for (const fx of [owed.fixture(t), owed.fixture(t, { governed: false })]) {
    assert.deepEqual(heads(fx), []);
    assert.equal(fs.existsSync(path.join(fx.work, '.git', 'refs', 'remotes', 'origin', 'main')), false);
    assert.equal(fs.readFileSync(path.join(fx.work, '.git', 'config'), 'utf8'), config);
  }
});

test('a copied worktree is the one git made: its own two paths, its branch and its work', t => {
  const seen = tree => ({ branch: gitIn(tree, 'branch', '--show-current'), commits: gitIn(tree, 'log', '--format=%s'), changed: gitIn(tree, 'status', '--porcelain') });
  for (const [branch, options, change] of [
    ['feat/work-3', {}, tree => commitAt(tree, 5, 'Later')],
    ['feat/work-3', { files: true }, commitWork],
    [null, {}, tree => gitIn(tree, 'switch', '--quiet', '-c', 'feat/taken')],
    [null, { files: true }, remove],
  ]) {
    const [made, copied] = [lostBuild(t), lostBuild(t)];
    const tree = made.worktree(branch, options);
    const right = seen(tree);
    assert.deepEqual(right, { branch: branch || '', commits: options.files ? 'Start' : 'Work\nStart', changed: options.files ? '?? work.txt' : '' });
    change(tree);
    const copy = copied.worktree(branch, options);
    assert.deepEqual(seen(copy), right, JSON.stringify([branch, options]));
    // Both ways round: git finds the repository from the worktree, and the worktree from its own repository.
    assert.equal(fs.realpathSync(gitIn(copy, 'rev-parse', '--path-format=absolute', '--git-common-dir')), fs.realpathSync(path.join(copied.fx.work, '.git')));
    assert.deepEqual(gitIn(copied.fx.work, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).map(line => fs.realpathSync(line.slice(9))), [copied.fx.work, copy].map(folder => fs.realpathSync(folder)));
  }
});

test('the commit read from git\'s files is the one git names, and a ref that is not in them is never guessed', t => {
  const { work, git } = builderFolder(t, { committed: 60 });
  const same = (ref, name = ref) => assert.equal(refOf(work, ref), git('rev-parse', name), name);
  same('HEAD');
  same('refs/remotes/origin/HEAD');
  git('switch', '--quiet', '-c', 'feat/deep/er');
  commitAt(work, 5, 'Next');
  same('HEAD');
  same('refs/heads/feat/build-9');
  git('switch', '--quiet', '--detach', 'HEAD~1');
  same('HEAD');
  const tree = `${work}-tree`;
  git('worktree', 'add', '--quiet', '-b', 'feat/tree', tree, 'feat/deep/er');
  assert.equal(refOf(tree), gitIn(tree, 'rev-parse', 'HEAD'));
  assert.notEqual(refOf(tree), refOf(work));
  git('switch', '--quiet', '--orphan', 'feat/unborn');
  assert.throws(() => refOf(work), { code: 'ENOENT' });
  git('pack-refs', '--all');
  assert.throws(() => refOf(work, 'refs/heads/feat/tree'), { code: 'ENOENT' });
});
