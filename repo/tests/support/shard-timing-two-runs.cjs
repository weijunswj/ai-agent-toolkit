'use strict';

// Two runs of the same measured shard timing run, and what they leave on this computer. Git is real, on local
// repositories; only GitHub's answers are faked.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./toolkit-local-bridge-fixture.cjs');
const { FakeGitHub, PREFIX, repository, run } = require('./shard-timing-github.cjs');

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

module.exports = Object.freeze({ clean, commitIn, ends, first, gitDir, hook, mark, once, tracked, twoRuns });
