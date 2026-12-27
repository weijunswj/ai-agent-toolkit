'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run on a person's own computer takes away only what it made itself, and says why its folder stays,
// whatever the Git settings there hide. One row per input: [place, input, what happens, the right answer].

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { removeRepository, repository } = require('./support/shard-timing-github.cjs');
const { clean, ends, first, gitDir, mark, once, tracked, twoRuns } = require('./support/shard-timing-two-runs.cjs');

test.after(removeRepository);

const ROWS = [
  ['what somebody else put there stays', 'a file in the temporary worktree, then a read fails', {
    fail: once('pr list', 2), on: ({ newTree }) => first('run download', () => fs.writeFileSync(path.join(newTree(), 'notes.txt'), 'of a person')),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.equal(fs.readFileSync(path.join(one.left[0], 'notes.txt'), 'utf8'), 'of a person');
    assert.match(one.said, /Warning: could not remove the temporary worktree/);
  }],

  ['what somebody else put there stays', 'a file that git ignores in the temporary worktree, then a read fails', {
    before: () => fs.appendFileSync(path.join(repository().repo, '.git', 'info', 'exclude'), '\nignored-notes.txt\n'),
    fail: once('pr list', 2), on: ({ newTree }) => first('run download', () => fs.writeFileSync(path.join(newTree(), 'ignored-notes.txt'), 'of a person')),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.equal(fs.readFileSync(path.join(one.left[0], 'ignored-notes.txt'), 'utf8'), 'of a person');
    assert.match(one.said, /Warning: could not remove the temporary worktree/);
  }],
  ['what somebody else put there stays', 'an edit of the very file this run writes, then a read fails', {
    fail: once('pr list', 2), on: ({ newTree }) => { let asked = 0; return (called) => { if (called === 'pr list' && ++asked === 2) fs.appendFileSync(path.join(newTree(), '.github', 'toolkit-tests.json'), 'of a person'); }; },
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.match(fs.readFileSync(path.join(one.left[0], '.github', 'toolkit-tests.json'), 'utf8'), /of a person$/);
    assert.match(one.said, /Warning: could not remove the temporary worktree/);
  }],
  ['what somebody else put there stays', 'a file beside the temporary worktree, and the pull request opened', {
    on: ({ newTree, made }) => first('run download', () => { made.beside = path.join(path.dirname(newTree()), 'notes.txt'); fs.writeFileSync(made.beside, 'of a person'); }),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left], ['0,0', 'RUN', [], []], one.said);
    assert.equal(fs.readFileSync(one.made.beside, 'utf8'), 'of a person');
    assert.match(one.said, /Opened [\s\S]*Warning: could not remove the temporary folder \S+; it may remain/);
  }],

  // The person's own git settings can hide what is there from a look, and from git's own refusal to remove it.
  ...[
    ['a file', ['status.showUntrackedFiles', 'no'], tree => path.join(tree, 'notes.txt')],
    ['a file in a new folder', ['status.showUntrackedFiles', 'no'], tree => path.join(tree, 'new', 'notes.txt')],
    ['a file in a repository of its own', ['status.showUntrackedFiles', 'no'], tree => { const at = path.join(tree, 'own'); fs.mkdirSync(at); git(at, ['init', '--quiet']); return path.join(at, 'notes.txt'); }],
    ['an edit of a file of the repository', ['core.ignoreStat', 'true'], tree => path.join(tree, git(tree, ['ls-files', 'repo/tests']).split(/\r?\n/)[0])],
  ].map(([input, [name, value], file]) => ['what somebody else put there stays, whatever their git settings hide', `${input}, with ${name}=${value}`, {
    before: () => { const { repo } = repository(); git(repo, ['config', name, value]); },
    fail: once('pr list', 2), on: ({ newTree, made }) => first('run download', () => {
      made.file = file(newTree());
      fs.mkdirSync(path.dirname(made.file), { recursive: true });
      fs.writeFileSync(made.file, 'of a person');
    }),
  }, (one) => {
    git(repository().repo, ['config', '--unset', name]);
    assert.equal(fs.existsSync(one.made.file) && fs.readFileSync(one.made.file, 'utf8'), 'of a person');
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], [...ends(name), [], 1], one.said);
    assert.match(one.said, /Warning: could not remove the temporary worktree/);
  }]),
  // Nor does a look that failed, or one at a file git was told to skip, say that nothing of anybody is there.
  ...[
    ['an edit of a file git was told to skip', null, tree => mark(tree, tracked(tree), 'skip-worktree'), /git was told to skip a file in it/],
    ['an edit of a file git was told to skip and to take as unchanged', null, tree => mark(tree, tracked(tree), 'skip-worktree', 'assume-unchanged'), /git was told to skip a file in it/],
    ['a skipped file as it was, and an edit of another one', null, (tree) => { mark(tree, tracked(tree), 'skip-worktree'); return tracked(tree, 1); }, /it holds more than this run put there/],
    ['an edit that the file monitor of this computer does not tell of', ['core.fsmonitor', 'printf "token\\0" #'], (tree) => { git(tree, ['status']); return tracked(tree); }, /it holds more than this run put there/],
    ['an edit with core.ignoreStat=true, while another git holds the list of files', ['core.ignoreStat', 'true'], (tree) => { fs.writeFileSync(path.join(gitDir(tree), 'index.lock'), ''); return tracked(tree); }, /Unable to create .*index\.lock/],
    ['an edit of a file git takes as unchanged, while another git holds the list of files', null, (tree) => { mark(tree, tracked(tree), 'assume-unchanged'); fs.writeFileSync(path.join(gitDir(tree), 'index.lock'), ''); return tracked(tree); }, /Unable to create .*index\.lock/],
  ].map(([input, setting, file, why]) => ['what somebody else put there stays, hidden from the look', input, {
    before: () => { if (setting) git(repository().repo, ['config', ...setting]); },
    fail: once('pr list', 2), on: ({ newTree, made }) => first('run download', () => { made.file = file(newTree()); fs.writeFileSync(made.file, 'of a person'); }),
  }, (one) => {
    if (setting) git(repository().repo, ['config', '--unset', setting[0]]);
    assert.equal(fs.existsSync(one.made.file) && fs.readFileSync(one.made.file, 'utf8'), 'of a person');
    fs.rmSync(path.join(gitDir(one.left[0]), 'index.lock'), { force: true });
    assert.deepEqual([one.branches, one.left.length], [[], 1], one.said);
    assert.match(one.said, new RegExp(`Warning: could not remove the temporary worktree [^\\n]*${why.source}`));
  }]),
  ...[['status.branch', 'true'], ['status.showStash', 'true'], ['status.showUntrackedFiles', 'no'], ['core.ignoreStat', 'true']].map(([name, value]) => ['a folder with nothing of somebody else goes, whatever their git settings', `${name}=${value}`, {
    before: () => git(repository().repo, ['config', name, value]), fail: once('pr list', 2),
  }, (one) => { git(repository().repo, ['config', '--unset', name]); clean(...ends(name))(one); }]),

  // Git can say more than its reason: a warning about a setting it does not know, or its own trace.
  ...[
    ['an edit, and a setting that git does not know', ['core.fsyncMethod', 'none-such'], {}, tree => fs.writeFileSync(tracked(tree), 'of a person'), /it holds more than this run put there/],
    ['a locked folder, and a setting that git does not know', ['core.fsyncMethod', 'none-such'], {}, tree => git(repository().repo, ['worktree', 'lock', tree]), /it is a locked working tree/],
    ['an edit git takes as unchanged, another git at work, and a setting that git does not know', ['core.fsyncMethod', 'none-such'], {}, (tree) => { fs.writeFileSync(mark(tree, tracked(tree), 'assume-unchanged'), 'of a person'); fs.writeFileSync(path.join(gitDir(tree), 'index.lock'), ''); }, /fatal: Unable to create [^\n]*index\.lock/],
    ['an edit, while git traces what it does', null, { GIT_TRACE: '1' }, tree => fs.writeFileSync(tracked(tree), 'of a person'), /it holds more than this run put there/],
    ['a locked folder, while git traces what it does', null, { GIT_TRACE: '1' }, tree => git(repository().repo, ['worktree', 'lock', tree]), /it is a locked working tree/],
  ].map(([input, setting, env, act, why]) => ['why the folder stays is git\'s own reason', input, {
    before: () => { if (setting) git(repository().repo, ['config', ...setting]); Object.assign(process.env, env); },
    between: () => { if (setting) git(repository().repo, ['config', '--unset', setting[0]]); for (const name of Object.keys(env)) delete process.env[name]; },
    fail: once('pr list', 2), on: ({ newTree }) => first('run download', () => act(newTree())),
  }, (one) => {
    fs.rmSync(path.join(gitDir(one.left[0]), 'index.lock'), { force: true });
    assert.equal(one.left.length, 1, one.said);
    assert.match(one.said, new RegExp(`could not remove the temporary worktree \\S+; it may remain \\(${why.source}`));
  }]),
];
for (const [place, input, how, right] of ROWS) test(`${place} | ${input}`, () => twoRuns(how).check(right));
