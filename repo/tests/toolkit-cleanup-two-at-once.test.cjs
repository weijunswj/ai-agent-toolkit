'use strict';

// Two clean-ups of one worktree at once, where one begins or goes on during a step of the other: a plain retry ends it.
// toolkit-cleanup-two-at-once-work.test.cjs has what somebody did there in between, and
// toolkit-cleanup-looked-before.test.cjs those where one had only looked.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { GOES, POINTER, STEPS, besideRows, retried, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, world } = require('./support/cleanup-world.cjs');

test('two clean-ups at once, one of them stopped, are ended by a plain retry', besideRows([
  ['the second killed, begun before the first file', 1, { before: 3, killed: true }, null, GOES],
  ['the second killed, begun further on', 3, { before: 3, killed: true }, null, GOES],
  ['the second held, begun before the first file', 1, { before: 3 }, null, GOES],
]));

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
