'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run on a person's own computer: a failed run leaves nothing behind that stops the next one, and says
// why it failed. What somebody else put in its folder is in shard-timing-somebody-else.test.cjs. One row per input:
// [place, input, what happens, the right answer].

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { own, removeRepository, repository } = require('./support/shard-timing-github.cjs');
const { clean, commitIn, first, hook, once, twoRuns } = require('./support/shard-timing-two-runs.cjs');

test.after(removeRepository);

const ROWS = [
  ['a failed run stops no later one', 'the measured times cannot be read', { fail: once('run download') }, clean()],
  ['a failed run stops no later one', 'the last look before the publish fails', { fail: once('pr list', 2) }, clean()],
  ['a failed run stops no later one', 'a hook of this computer refuses the commit', hook('pre-commit'), clean()],
  ['a failed run stops no later one', 'a hook refuses the worktree once it is made', hook('post-checkout'), clean()],
  ['a failed run stops no later one', 'the pull request does not open', { fail: once('pr create') }, clean('2,0', 'RUN-2')],
  ['a failed run stops no later one', 'the old one does not close', { pulls: [own()], fail: once('pr close') }, clean('2,0', 'RUN-2')],

  ['a commit that is nowhere else stays', 'the publish is refused', { fail: once('push') }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /temporary worktree \S+ was left: its commit is not known to be on GitHub/);
  }],
  ['a commit that is nowhere else stays', 'somebody committed in the temporary worktree, then a read fails', {
    fail: once('run download'), on: ({ newTree, made }) => first('run download', () => { made.commit = commitIn(newTree(), 'work of a person'); }),
  }, (one) => {
    assert.deepEqual([one.codes, one.branches, one.left.length], ['2,0', [], 1], one.said);
    assert.equal(git(one.left[0], ['rev-parse', 'HEAD']), one.made.commit);
    assert.match(one.said, /temporary worktree \S+ was left/);
  }],
  ['a commit that is nowhere else stays', 'somebody committed there after the publish', {
    on: ({ newTree, made }) => first('pr create', () => { made.commit = commitIn(newTree(), 'work of a person'); }),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.left.length], ['0,0', 'RUN', 1], one.said);
    assert.equal(git(one.left[0], ['rev-parse', 'HEAD']), one.made.commit);
    assert.match(one.said, /Opened [\s\S]*temporary worktree \S+ was left/);
  }],

  ['a commit that is nowhere else stays', 'the last commit there cannot be read', {
    fail: once('run download'), on: ({ newTree, made }) => first('run download', () => { made.link = path.join(newTree(), '.git'); fs.renameSync(made.link, `${made.link}-away`); }),
  }, (one) => {
    fs.renameSync(`${one.made.link}-away`, one.made.link);
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /temporary worktree \S+ was left: its commit is not known to be on GitHub/);
  }],

  ...[
    ['a refused publish that ends in hints', 'error: failed to push some refs\nhint: one\nhint: two\nhint: three', /git push failed: error: failed to push some refs$/m],
    ['a refused publish that ends in what the server warns of', 'error: failed to push some refs\nremote: warning: one\nremote: warning: two\nremote: warning: three', /git push failed: error: failed to push some refs$/m],
    ['a refused publish with a warning only: that is all there is', 'warning: the only words', /git push failed: warning: the only words$/m],
  ].map(([input, words, right]) => ['why the run failed is the reason, not what comes after it', input, { fail: (refused => called => refused(called) && words)(once('push')) }, one => assert.match(one.said, right)]),
  ['why the run failed is the reason, not what comes after it', 'git tells it as an answer, beside a warning', {
    before: () => { const { repo } = repository(); git(repo, ['config', 'core.ignoreStat', 'true']); git(repo, ['config', 'core.fsyncMethod', 'none-such']); },
  }, (one) => {
    for (const name of ['core.ignoreStat', 'core.fsyncMethod']) git(repository().repo, ['config', '--unset', name]);
    assert.match(one.said, /git commit failed: [^\n]*(?:nothing|no changes)/);
    assert.doesNotMatch(one.said, /git commit failed: [^\n]*warning:/);
  }],

  // The pull request is open by then: the run did its work, and says only what stays.
  ...[
    ['the file it wrote is a folder now', file => { fs.rmSync(file); fs.mkdirSync(file); }],
    ['the file it wrote is a folder with a file of somebody', file => { fs.rmSync(file); fs.mkdirSync(file); fs.writeFileSync(path.join(file, 'notes.txt'), 'of a person'); }],
    ['the file it wrote is gone', file => fs.rmSync(file)],
    ['its list of files cannot be read', file => fs.writeFileSync(path.join(git(path.dirname(file), ['rev-parse', '--absolute-git-dir']), 'index'), 'broken')],
  ].map(([input, act]) => ['no trouble in the clean-up makes an opened pull request a failed run', input, {
    on: ({ newTree }) => first('pr create', () => act(path.join(newTree(), '.github', 'toolkit-tests.json'))),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['0,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /Opened [\s\S]*Warning: could not remove the temporary worktree \S+; it may remain/);
  }]),

  ['a branch of somebody else is not touched', 'one of the same name holds a commit that is nowhere else', {
    fail: once('run download'),
    before: (name, made) => { const { repo } = repository(); made.commit = git(repo, ['commit-tree', '-m', 'work of a person', 'HEAD^{tree}']); git(repo, ['branch', name, made.commit]); },
  }, (one) => assert.deepEqual([one.codes, one.open, one.branches, one.left], ['2,0', 'RUN', [`RUN ${one.made.commit}`], []], one.said)],
  ['a branch of somebody else is not touched', 'one of the same name is checked out in a worktree of its own', {
    fail: once('pr create'),
    before: (name, made) => { const { repo, root } = repository(); made.tree = path.join(root, 'of-a-person'); git(repo, ['worktree', 'add', '--quiet', '-b', name, made.tree]); made.commit = commitIn(made.tree, 'work of a person'); },
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.map(tree => path.basename(tree))], ['2,0', 'RUN-2', [`RUN ${one.made.commit}`], ['of-a-person']], one.said);
    assert.equal(git(one.left[0], ['rev-parse', 'HEAD']), one.made.commit);
  }],

  ['a clean-up that did not happen is said', 'the worktree is locked, and the pull request opened', {
    on: ({ newTree }) => first('pr create', () => git(repository().repo, ['worktree', 'lock', newTree()])),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['0,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /Opened [\s\S]*Warning: could not remove the temporary worktree \S+; it may remain[^\n]*locked working tree/);
  }],
  ['a clean-up that did not happen is said', 'the worktree is locked, and the run fails: its own reason still shows', {
    fail: once('pr list', 2), on: ({ newTree }) => first('run download', () => git(repository().repo, ['worktree', 'lock', newTree()])),
  }, (one) => {
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /Warning: could not remove the temporary worktree \S+; it may remain[\s\S]*HTTP 502/);
  }],
];
for (const [place, input, how, right] of ROWS) test(`${place} | ${input}`, () => twoRuns(how).check(right));
