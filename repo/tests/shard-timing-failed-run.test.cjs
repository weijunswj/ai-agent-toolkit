'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run on a person's own computer: a failed run leaves nothing behind that stops the next one, and
// takes away only what it made itself. One row per input: [place, input, what happens, the right answer]. Two runs
// of the same measured run each time. Git is real, on local repositories; only GitHub's answers are faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { FakeGitHub, PREFIX, own, removeRepository, repository, run } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

const once = (verb, nth = 1) => { let seen = 0; return called => (called === verb && ++seen === nth ? 'HTTP 502' : null); };
const first = (verb, act) => { let done = false; return (called) => { if (called === verb && !done) { done = true; act(); } }; };
const lines = text => text.split(/\r?\n/).filter(Boolean);
const worktrees = () => lines(git(repository().repo, ['worktree', 'list', '--porcelain'])).filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
const folders = () => fs.readdirSync(repository().root).filter(name => name.startsWith('shard-timings-wt-'));
const branches = () => lines(git(repository().repo, ['for-each-ref', '--format=%(refname:short) %(objectname)', `refs/heads/${PREFIX}*`]));
const gitDir = tree => git(tree, ['rev-parse', '--absolute-git-dir']);
const tracked = (tree, nth = 0) => path.join(tree, lines(git(tree, ['ls-files'])).filter(file => file !== '.github/toolkit-tests.json')[nth]);
const mark = (tree, file, ...flags) => { for (const flag of flags) git(tree, ['update-index', `--${flag}`, path.relative(tree, file)]); return file; };
const commitIn = (tree, message) => { git(tree, ['commit', '--quiet', '--allow-empty', '-m', message]); return git(tree, ['rev-parse', 'HEAD']); };
// A git hook of this computer that refuses, for the first run.
const hook = (name) => ({
  before: () => { const at = path.join(repository().repo, '.git', 'hooks', name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, '#!/bin/sh\nexit 1\n', { mode: 0o755 }); },
  between: () => fs.rmSync(path.join(repository().repo, '.git', 'hooks', name)),
});

let cases = 0;
// What two runs did: their exit codes, the pull requests now open, this run's branches on this computer, the
// temporary worktrees and their folders that stay, and all that was said.
function twoRuns({ pulls = [], fail, on, before = () => {}, between = () => {} }) {
  const headSha = (0xdef0000 + (cases += 1)).toString(16).padEnd(40, '0');
  const name = `${PREFIX}${headSha.slice(0, 7)}`;
  const had = { worktrees: worktrees(), branches: branches(), folders: folders() };
  const made = {};
  before(name, made);
  const newTree = () => worktrees().find(tree => !had.worktrees.includes(tree) && path.basename(path.dirname(tree)).startsWith('shard-timings-wt-'));
  const github = new FakeGitHub({ pulls, headSha, ...(fail && { fail }), ...(on && { on: on({ newTree, made }) }) });
  const runs = [run(github, { fixture: repository() })];
  between(name, made);
  runs.push(run(github, { fixture: repository() }));
  const answer = {
    codes: runs.map(one => one.code).join(','),
    open: github.openTimings().map(pull => pull.headRefName.replace(name, 'RUN')).join(', '),
    branches: branches().filter(line => !had.branches.includes(line)).map(line => line.replace(name, 'RUN')),
    left: worktrees().filter(tree => !had.worktrees.includes(tree)),
    folders: folders().filter(name => !had.folders.includes(name)),
    said: runs.map(one => one.said + one.errors).join('--\n'),
    made,
  };
  // What stays is looked at by the row, then goes, so each row starts alike.
  answer.check = (right) => {
    try { right(answer); } finally {
      for (const tree of answer.left) { git(repository().repo, ['worktree', 'remove', '--force', '--force', tree]); }
      for (const line of branches()) git(repository().repo, ['branch', '-D', line.split(' ')[0]]);
    }
  };
  return answer;
}

const clean = (codes = '2,0', open = 'RUN') => (one) => {
  assert.deepEqual([one.codes, one.open, one.branches, one.left, one.folders], [codes, open, [], [], []], one.said);
};
// With core.ignoreStat git commits no new times, so no run on such a computer opens a pull request.
const ends = setting => (setting === 'core.ignoreStat' ? ['2,2', ''] : ['2,0', 'RUN']);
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
  ['a commit that is nowhere else stays', 'the last commit there cannot be read', {
    fail: once('run download'), on: ({ newTree, made }) => first('run download', () => { made.link = path.join(newTree(), '.git'); fs.renameSync(made.link, `${made.link}-away`); }),
  }, (one) => {
    fs.renameSync(`${one.made.link}-away`, one.made.link);
    assert.deepEqual([one.codes, one.open, one.branches, one.left.length], ['2,0', 'RUN', [], 1], one.said);
    assert.match(one.said, /temporary worktree \S+ was left: its commit is not known to be on GitHub/);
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
    ['a locked folder, and a setting that git does not know', ['core.fsyncMethod', 'none-such'], {}, tree => git(repository().repo, ['worktree', 'lock', tree]), /fatal: [^\n]*locked working tree/],
    ['an edit git takes as unchanged, another git at work, and a setting that git does not know', ['core.fsyncMethod', 'none-such'], {}, (tree) => { fs.writeFileSync(mark(tree, tracked(tree), 'assume-unchanged'), 'of a person'); fs.writeFileSync(path.join(gitDir(tree), 'index.lock'), ''); }, /fatal: Unable to create [^\n]*index\.lock/],
    ['an edit, while git traces what it does', null, { GIT_TRACE: '1' }, tree => fs.writeFileSync(tracked(tree), 'of a person'), /it holds more than this run put there/],
    ['a locked folder, while git traces what it does', null, { GIT_TRACE: '1' }, tree => git(repository().repo, ['worktree', 'lock', tree]), /fatal: [^\n]*locked working tree/],
  ].map(([input, setting, env, act, why]) => ['why the folder stays is git\'s own reason', input, {
    before: () => { if (setting) git(repository().repo, ['config', ...setting]); Object.assign(process.env, env); },
    between: () => { if (setting) git(repository().repo, ['config', '--unset', setting[0]]); for (const name of Object.keys(env)) delete process.env[name]; },
    fail: once('pr list', 2), on: ({ newTree }) => first('run download', () => act(newTree())),
  }, (one) => {
    fs.rmSync(path.join(gitDir(one.left[0]), 'index.lock'), { force: true });
    assert.equal(one.left.length, 1, one.said);
    assert.match(one.said, new RegExp(`could not remove the temporary worktree \\S+; it may remain \\(${why.source}`));
  }]),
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
