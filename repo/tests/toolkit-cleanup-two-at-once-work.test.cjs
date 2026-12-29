'use strict';

// Two clean-ups of one worktree at once, where one begins during a step of the other: what somebody did there before the
// retry still stays. toolkit-cleanup-two-at-once.test.cjs has those where nobody did anything.

const test = require('node:test');
const { COMMIT, HALF, NOT_ALL, away, besideRows, missing, moves, present, put } = require('./support/cleanup-half-way.cjs');

test('two clean-ups at once, one of them stopped: somebody\'s work still stays', besideRows([
  ['an edit of a file that was left', 1, { before: 2, killed: true }, tree => put(tree, present(tree)[0]), HALF],
  ['a new file', 1, { before: 3, killed: true }, tree => put(tree, 'notes.txt'), HALF],
  ['other words in the place of a file that was taken', 1, { before: 3, killed: true }, tree => put(tree, missing(tree)[0]), /^it has uncommitted changes or untracked files/],
  ['a commit they went back from', 1, { before: 2, killed: true }, away, COMMIT],
  ['they moved the folder', 1, { before: 3, killed: true }, moves(), NOT_ALL],
]));
