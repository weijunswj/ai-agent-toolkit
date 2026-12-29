'use strict';

// Two clean-ups of one worktree at once, where one has looked at the folder before the other one takes files of it: a plain
// retry ends it, and what somebody did there still stays. The other orders:
// toolkit-cleanup-two-at-once.test.cjs and toolkit-cleanup-two-at-once-work.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { COMMIT, GOES, HALF, NOT_ALL, away, moves, nextOf, present, pushedTrees, put, retried, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

// One has looked, and asks Git its last questions. Meanwhile the other one begins, or goes on: { had: an earlier stop,
// at: which of those questions, other: where the other one stops, or `more`: how many files one that is still at work takes
// before a kill }.
const NOTE = 'a clean-up writes only what no other one wrote since its look, and counts only what it knows';
test('a clean-up that looked before another one took files leaves what a plain retry ends', async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  const ROWS = [
    ['the other one held at the second file', { other: { before: 1 } }, null, GOES],
    ['the other one killed at the last file', { other: { before: 3, killed: true } }, null, GOES],
    ['the other one held, one question later', { at: 4, other: { before: 4 } }, null, GOES],
    ['the other one stopped with the empty folder left', { other: { before: 7 } }, null, GOES],
    ['an earlier one was killed before its first file', { had: { before: 0, killed: true }, other: { before: 3 } }, null, GOES],
    ['an earlier one was held before its first file', { had: { before: 0 }, other: { before: 7, killed: true } }, null, GOES],
    ['an earlier one was held half way', { had: { before: 1 }, other: { before: 1, killed: true } }, null, GOES],
    ['the other one had begun, and takes three files before a kill', { had: { before: 0, killed: true }, more: 3 }, null, GOES],
    ['the other one was half way, and takes one more before a kill', { had: { before: 1, killed: true }, more: 1 }, null, GOES],
    ['an edit of a file that was left', { other: { before: 1 } }, tree => put(tree, present(tree)[0]), HALF],
    ['a new file, and the other one was at work', { had: { before: 0, killed: true }, more: 3 }, tree => put(tree, 'notes.txt'), HALF],
    ['they deleted another file than the next one', { had: { before: 0, killed: true }, more: 1 }, tree => fs.rmSync(path.join(tree, present(tree).find(name => name !== nextOf(w, tree)))), HALF],
    ['a commit they went back from', { other: { before: 1, killed: true } }, away, COMMIT],
    ['they moved the folder', { other: { before: 6 } }, moves(), NOT_ALL],
  ];
  const trees = pushedTrees(w, ROWS.map((row, index) => `row-${index}`));
  for (const [index, [input, { had, at = 3, other, more }, act, why]] of ROWS.entries()) {
    await t.test(`${NOTE} | ${input}`, () => {
      const tree = trees[index];
      if (had) stopped(w, [tree], new Map([[tree, { ...had }]]));
      let looks = 0;
      let asked = 0;
      const meanwhile = () => {
        if (other) { assert.equal(byPath(stopped(w, [tree], new Map([[tree, { ...other }]])), tree).action, 'failed'); return; }
        for (let nth = 0; nth < more; nth += 1) fs.rmSync(path.join(tree, nextOf(w, tree)));
      };
      const run = (cmd, args, options) => {
        if (args.includes('--contains') && args.includes(tree)) looks += 1;
        if (looks === 2 && (args.includes('refs/worktree') || args.includes('rev-list')) && (asked += 1) === at) meanwhile();
        return w.run(cmd, args, options);
      };
      assert.equal(w.apply({ paths: [tree] }, { run, heldWaitMs: 1 }).items[0].action, 'keep');
      assert.ok(asked >= at);
      retried(w, tree, act, why);
    });
  }
});
