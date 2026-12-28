'use strict';

// toolkit cleanup can stop at any step of a worktree's removal, and running it again finishes the job.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GOES, POINTER, RECORD, STEPS, listed, runsAgain, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

test('a removal that stopped at any step ends when it is run again', runsAgain([
  // Every step in turn. The last is Git's own: it drops the record.
  ...Array.from({ length: STEPS + 1 }, (_, before) => [`stops before step ${before + 1}`, 'the clean-up is killed', before ? 'stuck' : 'same', { before, killed: true }, GOES]),
  ...[0, 1, POINTER, STEPS - 1].map(before => [`stops before step ${before + 1}`, 'a program holds the next thing', before ? 'stuck' : 'same', { before }, GOES]),
  ['stops before it notes that the pointer file went', 'the clean-up is killed', 'stuck', { before: POINTER + 1, unnoted: true }, GOES],
  ['stops before it notes that the pointer file went', 'the same, and so is the next one', 'stuck', { before: POINTER + 1, unnoted: true, again: { before: 0, killed: true } }, GOES],
  ['stops twice', 'held, then killed further on', 'stuck', { before: 1, again: { before: 3, killed: true } }, GOES],
  ['stops twice', 'killed, then held further on', 'stuck', { before: 2, killed: true, again: { before: 1 } }, GOES],
]));

test('--stale takes up each removal that stopped, however short ago, and no other folder', (t) => {
  const w = world(t);
  const [half, bare, whole] = ['half', 'bare', 'whole'].map(name => w.worktree(name));
  stopped(w, [half, bare], new Map([[half, { before: 1 }], [bare, { before: RECORD }]]));
  assert.deepEqual([fs.existsSync(half), fs.existsSync(bare)], [true, false]);
  assert.equal(w.apply({ stale: true }).cleaned.worktrees, 2);
  assert.deepEqual(listed(w).filter(tree => [half, bare, whole].includes(tree)), [whole]);
});

test('a folder that somebody took away themselves is gone, and its record stays, whatever else is cleaned', (t) => {
  const w = world(t);
  const [theirs, ours] = ['theirs', 'ours'].map(name => w.worktree(name));
  git(theirs, 'checkout', '--quiet', '--detach');
  git(theirs, 'commit', '--quiet', '--allow-empty', '-m', 'work');
  const made = git(theirs, 'rev-parse', 'HEAD');
  fs.renameSync(theirs, path.join(w.base, 'moved-by-hand'));
  const result = w.apply({ paths: [theirs, ours] });
  assert.deepEqual([byPath(result, theirs).action, byPath(result, ours).action], ['gone', 'removed']);
  assert.ok(listed(w).includes(theirs));
  assert.ok(git(w.main, 'worktree', 'list', '--porcelain').includes(`HEAD ${made}`));
});
