'use strict';

// Two clean-ups of one worktree at once, where one begins or goes on during a step of the other: a plain retry ends it, and
// what somebody did there still stays. toolkit-cleanup-looked-before.test.cjs has those where one had only looked.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { COMMIT, GOES, HALF, NOT_ALL, POINTER, STEPS, away, missing, moves, present, pushedTrees, put, retried, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');
const { stopping } = require('./support/removal-stops.cjs');

// Two at once: the second one starts right before a step of the first, and is stopped itself further on.
const BESIDE = 'the count of a clean-up that worked beside another one says nothing';
test('two clean-ups at once, one of them stopped, are ended by a plain retry, and somebody\'s work still stays', async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  const ROWS = [
    ['the second killed, begun before the first file', 1, { before: 3, killed: true }, null, GOES],
    ['the second killed, begun further on', 3, { before: 3, killed: true }, null, GOES],
    ['the second held, begun before the first file', 1, { before: 3 }, null, GOES],
    ['an edit of a file that was left', 1, { before: 2, killed: true }, tree => put(tree, present(tree)[0]), HALF],
    ['a new file', 1, { before: 3, killed: true }, tree => put(tree, 'notes.txt'), HALF],
    ['other words in the place of a file that was taken', 1, { before: 3, killed: true }, tree => put(tree, missing(tree)[0]), /^it has uncommitted changes or untracked files/],
    ['a commit they went back from', 1, { before: 2, killed: true }, away, COMMIT],
    ['they moved the folder', 1, { before: 3, killed: true }, moves(), NOT_ALL],
  ];
  const trees = pushedTrees(w, ROWS.map((row, index) => `row-${index}`));
  for (const [index, [input, step, stop, act, why]] of ROWS.entries()) {
    await t.test(`${BESIDE} | ${input}`, () => {
      const tree = trees[index];
      let done = 0;
      const beside = () => { const own = { ...fs }; stopping(own, new Map([[tree, { ...stop }]])); assert.equal(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }).items[0].action, 'failed'); };
      const at = name => (...args) => { if ((done += 1) === step) beside(); return fs[name](...args); };
      const first = w.apply({ paths: [tree] }, { fs: { ...fs, rmSync: at('rmSync'), rmdirSync: at('rmdirSync') }, heldWaitMs: 1 }).items[0];
      assert.notEqual(first.action, 'removed');
      retried(w, tree, act, why);
    });
  }
});

// One has read the note and is about to write that the pointer file is there. Right then the other one takes that file,
// notes it and is killed.
test('a pointer file that went right before another clean-up noted it as there counts as gone', (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  stopped(w, [tree], new Map([[tree, { before: POINTER }]]));
  let met = false;
  const own = { ...fs, writeFileSync: (file, said, how) => {
    if (!met && how?.flag === 'a') { met = true; assert.equal(byPath(stopped(w, [tree], new Map([[tree, { before: STEPS - POINTER - 1, killed: true }]])), tree).action, 'failed'); }
    return fs.writeFileSync(file, said, how);
  } };
  assert.notEqual(byPath(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }), tree).action, 'removed');
  assert.ok(met);
  assert.deepEqual(fs.readdirSync(tree), [], 'only the empty folder is left');
  retried(w, tree, null, GOES);
});
