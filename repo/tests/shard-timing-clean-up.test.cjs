'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run's clean-up takes away only the files git tracks in its temporary folder, as they were when it
// looked. Whatever else is there keeps the folder, also what comes after the last look, and the run says why.
// One row per input: [place, input, what somebody does, the right answer]. Git is real, on a local repository; only
// GitHub's answers are faked, and in the last place the language git speaks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { FakeGitHub, removeRepository, repository, run } = require('./support/shard-timing-github.cjs');
const { LATE, MORE, UNREAD, back, check, commitIn, goes, holds, ignore, keeps, locksIndex, put } = require('./support/shard-timing-clean-up.cjs');

test.after(removeRepository);

// Git as it speaks in another language, unless it is started in plain C: it marks its error lines with other words.
const french = (program, args, options) => {
  const result = spawnSync(program, args, options);
  return options.env?.LC_ALL === 'C' ? result : { ...result, stderr: result.stderr.replace(/^fatal: /gm, 'fatal : ').replace(/^error: /gm, 'erreur : ') };
};

const ROWS = [
  ['a repository of somebody', 'made in a folder git tracks, with a commit', { act: (tree) => { const at = path.join(tree, 'repo'); git(at, ['init', '--quiet']); commitIn(at, 'work'); } }, keeps(MORE)],
  ['a repository of somebody', 'made deep in a folder git tracks, its data somewhere else', { act: tree => git(path.join(tree, 'repo', 'tests'), ['init', '--quiet', '--separate-git-dir', path.join(repository().root, 'data-elsewhere')]) }, keeps(MORE)],
  ['a repository of somebody', 'made right after the last look', { late: tree => git(path.join(tree, 'repo'), ['init', '--quiet']) }, keeps(LATE)],

  ['a commit somebody left', 'they went back to where the folder was', { act: (tree) => { const was = git(tree, ['rev-parse', 'HEAD']); commitIn(tree, 'work'); back(tree, was); } }, holds('work')],
  ['a commit somebody left', 'one of two, while git keeps no record of moves by itself', {
    settings: [['core.logAllRefUpdates', 'false']], act: (tree) => { const was = git(tree, ['rev-parse', 'HEAD']); commitIn(tree, 'first'); commitIn(tree, 'second'); back(tree, was); },
  }, holds('first')],
  ['a commit somebody left', 'taken back with a reset', { act: (tree) => { const was = git(tree, ['rev-parse', 'HEAD']); put(tree, 'notes.txt'); git(tree, ['add', 'notes.txt']); commitIn(tree, 'work'); git(tree, ['reset', '--quiet', '--hard', was]); } }, holds('work')],
  ['a commit somebody left', 'the record of where the folder was is gone', { act: tree => fs.rmSync(git(tree, ['rev-parse', '--git-path', 'logs/HEAD'])) }, keeps(UNREAD)],

  ['after the last look', 'a file git ignores', { act: ignore('notes.txt'), late: tree => put(tree, 'notes.txt') }, keeps(LATE, 'notes.txt')],
  ['after the last look', 'a file git ignores, in a folder git tracks', { act: ignore('notes.txt'), late: tree => put(tree, 'repo', 'tests', 'notes.txt') }, keeps(LATE, 'repo/tests/notes.txt')],
  ['after the last look', 'a new folder git ignores', { act: ignore('build'), late: tree => put(tree, 'build', 'notes.txt') }, keeps(LATE, 'build/notes.txt')],
  ['after the last look', 'an edit of a file git tracks', { late: tree => put(tree, 'VERSION.txt') }, keeps(LATE, 'VERSION.txt')],
  ['after the last look', 'nothing', {}, goes],

  ['git speaks another language', 'an edit it was told not to see, while another git works', { git: french, act: (tree) => { git(tree, ['update-index', '--assume-unchanged', 'VERSION.txt']); put(tree, 'VERSION.txt'); locksIndex(tree); } }, keeps(/it may remain \(fatal: Unable to create [^\n]*index\.lock/, 'VERSION.txt')],
  ['git speaks another language', 'the folder is locked', { git: french, act: tree => git(repository().repo, ['worktree', 'lock', '--reason', 'a talk', tree]) }, keeps(/it may remain \(it is a locked working tree, lock reason: a talk\)/)],
];
for (const [place, input, how, right] of ROWS) test(`${place} | ${input}`, check(how, right));

test('git speaks another language | a step of the run is refused, with hints after the reason', () => {
  const words = { C: 'error: the reason\nhint: a\nhint: b\nhint: c' };
  const refuses = (program, args, options) => (args[0] !== 'worktree' ? spawnSync(program, args, options) : { status: 1, stdout: '', stderr: words[options.env?.LC_ALL] || 'erreur : the reason\nastuce : a\nastuce : b\nastuce : c' });
  assert.match(run(new FakeGitHub(), { fixture: repository(), git: refuses }).errors, /git worktree failed: error: the reason$/m);
});
