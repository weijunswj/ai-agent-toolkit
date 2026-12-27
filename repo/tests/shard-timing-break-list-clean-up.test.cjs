'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the shard timing run's clean-up: each place where it takes something as its own, as unchanged or as
// not there, with inputs that meet its condition and must still keep the folder. The last place is the other way round:
// what is only the run's own goes. One row per input: [place, input, what the run did until these checks came, what
// somebody does, the right answer]. Until then: 'lost' (the folder or git's record of it went, with the work in it), 'words'
// (it stayed, with a reason less plain) or 'same'.

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { removeRepository, repository } = require('./support/shard-timing-github.cjs');
const { LATE, LEFT, LOCKED, MORE, OWN, UNREAD, back, check, commitIn, goes, holds, ignore, keeps, keepsRest, put } = require('./support/shard-timing-clean-up.cjs');

test.after(removeRepository);

const headOf = tree => git(tree, ['rev-parse', 'HEAD']);
const gitPath = (tree, name) => path.resolve(tree, git(tree, ['rev-parse', '--git-path', name]));
const lock = (tree, ...reason) => git(repository().repo, ['worktree', 'lock', ...reason, tree]);
const both = (...rights) => (one) => { for (const right of rights) right(one); };
const file = 'VERSION.txt';
// An edit of the same size, with the times of the file put back.
const quiet = (tree) => { const at = path.join(tree, file); const { size, atime, mtime } = fs.statSync(at); fs.writeFileSync(at, 'x'.repeat(size)); fs.utimesSync(at, atime, mtime); };
const says = (tree, name, text) => { if (fs.readFileSync(path.join(tree, name), 'utf8') !== text) throw new Error(`${name} is not as somebody left it`); };

const ROWS = [
  ['no commit is held here only', 'on a branch without a parent, which is gone again', 'lost', { act: (tree) => { const was = headOf(tree); git(tree, ['checkout', '--quiet', '--orphan', 'own']); commitIn(tree, 'work'); back(tree, was); git(tree, ['branch', '-D', 'own']); } }, holds('work')],
  ['no commit is held here only', 'one more, made right after the last look', 'lost', { late: tree => commitIn(tree, 'work') }, keeps(LEFT)],
  ['no commit is held here only', 'made and left right after the last look', 'lost', { late: (tree) => { const was = headOf(tree); commitIn(tree, 'work'); back(tree, was); } }, holds('work')],
  ['no commit is held here only', 'the record of commits was emptied', 'lost', { act: (tree) => { const was = headOf(tree); commitIn(tree, 'work'); back(tree, was); git(tree, ['reflog', 'expire', '--expire=now', '--expire-unreachable=now', 'HEAD']); } }, keeps(UNREAD)],
  ['no commit is held here only', 'the record of commits cannot be read', 'lost', { act: (tree) => { const log = gitPath(tree, 'logs/HEAD'); fs.rmSync(log); fs.mkdirSync(log); } }, keeps(UNREAD)],

  ['no commit is held here only', 'made while the files go', 'lost', { meanwhile: { folder: tree => commitIn(tree, 'work') } }, keepsRest(LEFT)],

  ['it is not locked', 'locked with no reason', 'words', { act: tree => lock(tree) }, keeps(LOCKED)],
  ['it is not locked', 'locked, and a file of somebody in it', 'words', { act: (tree) => { lock(tree, '--reason', 'a talk'); put(tree, 'notes.txt'); } }, keeps(LOCKED, 'notes.txt')],
  ['it is not locked', 'locked right after the last look', 'words', { late: tree => lock(tree) }, keeps(LOCKED)],
  ['it is not locked', 'its lock cannot be read', 'same', { act: tree => fs.mkdirSync(gitPath(tree, 'locked')), after: tree => fs.rmdirSync(gitPath(tree, 'locked')) }, keeps(/could not remove the temporary worktree/)],

  ['git tracks every file in it', 'a file git was only told of', 'same', { act: (tree) => { put(tree, 'notes.txt'); git(tree, ['add', '--intent-to-add', 'notes.txt']); } }, keeps(MORE, 'notes.txt')],
  ['git tracks every file in it', 'two files git ignores, one of them deep', 'same', { act: (tree) => { ignore('notes.txt', 'build')(); put(tree, 'notes.txt'); put(tree, 'repo', 'build', 'deep', 'more.txt'); } }, keeps(MORE, 'notes.txt', 'repo/build/deep/more.txt')],
  ['git tracks every file in it', 'a file git tracks was moved and the old name ignored', 'same', { act: (tree) => { ignore('old')(); fs.mkdirSync(path.join(tree, 'old')); fs.renameSync(path.join(tree, file), path.join(tree, 'old', file)); } }, keeps(MORE)],
  ['git tracks every file in it', 'a file too deep for git to read on Windows', 'lost', { act: tree => put(tree, ...Array.from({ length: 6 }, () => 'd'.repeat(50)), 'notes.txt') }, both(keeps(/it holds more than this run put there|too long/), one => says(one.tree, [...Array.from({ length: 6 }, () => 'd'.repeat(50)), 'notes.txt'].join('/'), OWN))],

  ['a file is as it was found', 'an edit of the same size right after the last look', 'words', { late: (tree) => { const at = path.join(tree, file); fs.writeFileSync(at, 'x'.repeat(fs.statSync(at).size)); } }, keeps(LATE)],
  ['a file is as it was found', 'an edit of the same size with its old times put back', 'lost', { late: quiet }, both(keeps(LATE), one => says(one.tree, file, 'x'.repeat(fs.statSync(path.join(one.tree, file)).size)))],
  ['a file is as it was found', 'a folder of that name with a file in it', 'words', { late: (tree) => { fs.rmSync(path.join(tree, file)); put(tree, file, 'notes.txt'); } }, keeps(LATE, `${file}/notes.txt`)],
  ['a file is as it was found', 'somebody took it away meanwhile, so it cannot be read', 'words', { late: tree => fs.rmSync(path.join(tree, file)) }, keeps(LATE)],

  ['a folder is empty by then', 'a new folder with a file, not in a folder git tracks', 'words', { late: tree => put(tree, 'new', 'notes.txt') }, keeps(LATE, 'new/notes.txt')],
  ['a folder is empty by then', 'two new files in two folders', 'words', { late: (tree) => { put(tree, 'repo', 'one.txt'); put(tree, 'repo', 'tests', 'two.txt'); } }, keeps(LATE, 'repo/one.txt', 'repo/tests/two.txt')],
  ['a folder is empty by then', 'a repository of somebody in a new folder', 'words', { late: (tree) => { const at = path.join(tree, 'own'); fs.mkdirSync(at); git(at, ['init', '--quiet']); commitIn(at, 'work'); } }, keeps(LATE)],
  ['a folder is empty by then', 'a new folder that is still empty', 'lost', { late: tree => fs.mkdirSync(path.join(tree, 'new')) }, keeps(LATE)],

  ['a folder is empty by then', 'a file git ignores, made while the files go', 'lost', { act: ignore('notes.txt'), meanwhile: { folder: tree => put(tree, 'repo', 'tests', 'notes.txt') } }, keepsRest(LATE, 'repo/tests/notes.txt')],
  ['a folder is empty by then', 'a file, made when all but the last file was gone', 'lost', { meanwhile: { last: tree => put(tree, 'notes.txt') } }, keepsRest(LATE, 'notes.txt')],

  ['only the run was here', 'somebody looked around, and made an empty folder', 'same', { act: (tree) => { git(tree, ['status']); git(tree, ['log', '-1']); fs.mkdirSync(path.join(tree, 'new')); } }, goes],
  ['only the run was here', 'it was locked, and is not any more', 'same', { act: (tree) => { lock(tree); git(repository().repo, ['worktree', 'unlock', tree]); } }, goes],
];
for (const [place, input, before, how, right] of ROWS) test(`${place} | ${input} (before: ${before})`, check(how, right));
