'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run's clean-up can stop at any step: the next run takes up what the last one left of its temporary
// worktree, and says what it cannot take. Each run here stops further on than the one before it, which it ends
// first. Until the removal left a note, no later run looked, so each of these stayed for good.
// Git is real, on a local repository; only GitHub's answers are faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { stopping } = require('./support/removal-stops.cjs');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { removeRepository, repository } = require('./support/shard-timing-github.cjs');
const { once, put, worktrees } = require('./support/shard-timing-clean-up.cjs');

test.after(removeRepository);

const stops = new Map();
test.after(stopping(fs, stops));
const known = tree => worktrees().map(one => path.normalize(one)).includes(tree);
const gone = tree => assert.deepEqual([fs.existsSync(tree), fs.existsSync(path.dirname(tree)), known(tree)], [false, false, false]);

// One run whose own clean-up stops once `before` steps are done, or at Git's own step when that is null.
function run(before, how = {}) {
  const stop = { before: before ?? Infinity, code: 'EIO', ...how };
  let own;
  const one = once({
    act: (tree) => { own = tree; stops.set(tree, stop); },
    git: (program, args, options) => (before === null && args[0] === 'worktree' && args[1] === 'remove' && args[2] === own ? { status: 128, stdout: '', stderr: 'fatal: stopped here' } : spawnSync(program, args, options)),
  });
  stops.clear();
  return { ...one, met: Boolean(stop.met) };
}

test('each run ends the clean-up that the last one could not end, whatever step that stopped at', () => {
  // The files all go alike: the first, the second and the last one stand for them. Then each folder and all that comes
  // after it, until no step is left to stop at.
  const { repo } = repository();
  const files = git(repo, ['ls-files']).split(/\r?\n/).length;
  const steps = [0, 1, files - 1];
  let last = null;
  let met = 0;
  for (let step = steps.shift(); ; step = steps.shift() ?? step + 1) {
    const one = run(step, { killed: met % 2 === 1 });
    if (last) gone(last);
    if (!one.met) { gone(one.tree); break; }
    met += 1;
    assert.ok(known(one.tree), one.said);
    assert.match(one.said, /Warning: could not remove the temporary worktree \S+; it may remain \([^\n]+ (?:run this again; it takes the rest|the next run takes it away)\)/);
    last = one.tree;
  }
  // Three files, at least two folders, the pointer file, the worktree and the folder around it.
  assert.ok(met >= 8, `it stopped at ${met} steps`);
  const record = run(null);
  assert.match(record.said, /it may remain \(Git still has its record: fatal: stopped here; the next run drops it\)/);
  assert.ok(known(record.tree));
  run(Infinity);
  gone(record.tree);
});

test('what somebody did there meanwhile keeps it, and each later run says so', () => {
  const half = run(1);
  put(half.tree, 'notes.txt');
  for (let again = 0; again < 2; again += 1) {
    const next = run(Infinity);
    assert.ok(next.said.includes(`could not remove the temporary worktree ${half.tree}; it may remain (it holds more than this run put there; an earlier clean-up stopped half way in it`), next.said);
    assert.ok(fs.existsSync(path.join(half.tree, 'notes.txt')));
  }
  fs.rmSync(path.join(half.tree, 'notes.txt'));
  run(Infinity);
  gone(half.tree);
});
