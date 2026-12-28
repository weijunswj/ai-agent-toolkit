'use strict';

// The hook test pack's sample repositories (repo/scripts/toolkit-hook-pack-samples.cjs, #2249 row 125): each different one
// is built with git once and copied for the later rows, and a copy reads the same as a repository built on its own.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const { SampleRepositories } = require('../scripts/toolkit-hook-pack-samples.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

function scratchFolder(t) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-samples-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));
  return scratch;
}

// What git and the hooks read of a fixture's repository, with the row's own folder left out. Commit ids hold the second
// they were made in, so a commit is told by its files, its words and its parents' number.
function repositoryOf(fixture) {
  const git = (...args) => { const { stdout, stderr } = spawnSync('git', ['-C', fixture.work, ...args], { encoding: 'utf8', env: fixture.env, windowsHide: true }); return `${stdout}${stderr}`.replaceAll(fixture.dir, ''); };
  const refs = git('for-each-ref', '--format=%(HEAD) %(objectname) %(refname) %(symref) %(tree) %(subject) %(numparent)').split('\n');
  return { status: git('status', '--porcelain', '--branch'), refs: refs.map(line => line.replace(/ [0-9a-f]{40} /, ' ')), headIsRead: refs.some(line => line.startsWith(`* ${fixture.head} `)),
    config: fs.readFileSync(path.join(fixture.work, '.git', 'config'), 'utf8') };
}

test('red-first: rows that ask for the same repository build it with git once between them', () => {
  // Before, each row started its own git programs: 6 rows of one recipe built 6 repositories.
  const script = `const child = require('node:child_process'); const real = child.spawnSync; let commits = 0;
    child.spawnSync = (file, args, options) => { if (file === 'git' && args.includes('commit')) commits += 1; return real(file, args, options); };
    const pack = require(process.argv[1]); const shape = row => JSON.stringify(row.fixture?.repo);
    const all = pack.loadCorpus().rows.filter(row => row.family === 'closure-shell' && !row.fixture.repo.commits); const rows = all.filter(row => shape(row) === shape(all[0])).slice(0, 6);
    pack.main(['run', '--rows', rows.map(row => row.id).join(',')], { write: () => true }, { start: async () => ({ status: 0, stdout: '', stderr: '' }) }).then(() => console.log(JSON.stringify({ rows: rows.length, commits })));`;
  const { stdout, stderr } = spawnSync(process.execPath, ['-e', script, path.join(ROOT, 'repo', 'scripts', 'toolkit-hook-pack.cjs')], { encoding: 'utf8', windowsHide: true });
  assert.deepEqual(JSON.parse(stdout || 'null'), { rows: 6, commits: 1 }, stderr);
});

// The break list: each place that takes two repositories as the same, or leaves a step or a file out. `repo` is the row
// under test and `first` a row before it (none unless named).
const base = { governance: 'enabled', name: 'sample' };
// One store for the whole table, as one run has: a recipe is built with git once, whichever input asks for it first.
const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-samples-'));
test.after(() => fs.rmSync(shared, { recursive: true, force: true, maxRetries: 5 }));
const samples = new SampleRepositories(path.join(shared, 'samples'));
const fixture = repo => new pack.Fixture(fs.mkdtempSync(path.join(shared, 'row-')), { repo }, { pluginRoot: ROOT, samples });
const twoCommits = [{ files: { 'a.txt': 'one\n' }, message: 'one' }, { files: { 'a.txt': 'two\n', 'b/c.txt': 'c\n' }, message: 'two' }];
const remotes = [{ name: 'store', repo: 'TRANSPORT-x' }, { name: 'all', group: ['origin', 'store'] }];
for (const [place, input, repo, first = repo] of [
  ['two rows are taken as the same', 'the very same row', base],
  ['two rows are taken as the same', 'only a commit\'s text differs', { ...base, commits: twoCommits.slice(1) }, { ...base, commits: [{ ...twoCommits[1], files: { ...twoCommits[1].files, 'a.txt': 'one\n' } }] }],
  ['two rows are taken as the same', 'a second commit behind it', { ...base, commits: twoCommits }, { ...base, commits: twoCommits.slice(0, 1) }],
  ['two rows are taken as the same', 'only the merged answer inside the committed file differs', { ...base, task_auto_merge: 'after-gates' }, { ...base, task_auto_merge: 'off' }],
  ['a git step is left out', 'the branch is another one', { ...base, branch: 'toolkit/x' }, base],
  ['a git step is left out', 'no GitHub remote, after one with a remote', { governance: 'none', name: 'sample' }, { governance: 'undecided', name: 'sample' }],
  ['a git step is left out', 'origin\'s main is behind the branch', { ...base, task_auto_merge: 'after-gates', commits: twoCommits }],
  ['a git step is left out', 'staged files come on top of a copy', { ...base, staged: { 'late.txt': 'x\n' } }],
  ['the remotes are not added again', 'two of them and a group', { ...base, remote_main: true, remotes }],
  ['the remotes are not added again', 'the row before had none', { ...base, remote_main: true }, base],
  ['the remotes are not added again', 'the undecided row\'s own origin', { governance: 'undecided', name: 'sample', remote_main: true }],
  ['the remotes are not added again', 'other working trees beside them', { ...base, remote_main: true, worktrees: ['side'] }],
  ['example hooks are left out', 'a branch is named like one', { ...base, branch: 'hooks/a.sample' }],
  ['example hooks are left out', 'a committed file is named like one', { ...base, commits: [{ files: { 'hooks/a.sample': 'x\n' }, message: 'sample' }] }],
  ['example hooks are left out', 'a working tree\'s branch is named like one', { ...base, worktrees: ['hooks/b.sample'] }],
  ['example hooks are left out', 'a remote is named like one', { ...base, remote_main: true, remotes: [{ name: 'hooks.sample', repo: 'x' }] }],
]) test(`break list: ${place}: ${input}`, () => {
  if (first !== repo) fixture(first);
  const one = fixture(repo);
  const read = repositoryOf(one);
  // Taken for another row's repository, it would hold that row's branch, commits or files, which the row's own files show.
  const commits = repo.commits || [{ message: 'base' }];
  const [branch, ...changed] = read.status.trim().split('\n');
  assert.deepEqual([branch.split('...')[0], changed], [`## ${repo.branch || 'main'}`, Object.keys(repo.staged || {}).map(name => `A  ${name}`)]);
  assert.ok(read.refs.some(line => line.startsWith(`* refs/heads/${repo.branch || 'main'} `) && line.endsWith(` ${commits.at(-1).message} ${commits.length > 1 ? 1 : 0}`)), read.refs.join('\n'));
  assert.equal(read.headIsRead, true, 'the fixture names its own HEAD');
  assert.equal(/\[remote "origin"\]/.test(read.config), repo.governance !== 'none');
  for (const { name, repo: slug, group } of repo.remotes || []) assert.ok(read.config.includes(slug ? `[remote "${name}"]` : `\t${name} = ${group[0]}`), read.config);
  // Its repository is then damaged, as a hook or a step may leave it: nothing of that reaches the next row.
  for (const name of [['.git', 'config'], ['AGENTS.md']]) fs.writeFileSync(path.join(one.work, ...name), 'damaged');
  assert.deepEqual(repositoryOf(fixture(repo)), read);
});

test('a sample that could not be kept whole is not used, and the next row builds its own', t => {
  const scratch = scratchFolder(t);
  // A file where the samples' folder goes: nothing can be copied into it.
  fs.writeFileSync(path.join(scratch, 'samples'), '');
  const samples = new SampleRepositories(path.join(scratch, 'samples'));
  const asked = [];
  const open = () => { const work = fs.mkdtempSync(path.join(scratch, 'work-')); fs.mkdirSync(path.join(work, '.git')); return samples.open('one', work, args => { asked.push(args[0]); return 'id'; }); };
  assert.throws(() => open().keep());
  const next = open();
  assert.equal(next.isCopy, false);
  next.git(['init']);
  assert.deepEqual(asked, ['init']);
});
