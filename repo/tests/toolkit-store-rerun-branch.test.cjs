'use strict';

// toolkit store, merge-branch run again: a merge an earlier run kept is sent, and "nothing to merge" is said
// only for a branch the store itself holds. Tests named BREAKS hold states made to be taken for something
// they are not. Real Git against a local bare repository; the refusal that holds a run back is faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, commitIn, pushes, world, settled, heldBack, done, stopped, fresh } = require('./support/toolkit-store-world.cjs');

const merge = branch => ['merge-branch', '--branch', branch, '--message', `merge ${branch}`];
const at = (w, file) => path.join(w.dir, ...file.split('/'));

// Another agent pushes a branch with one file.
function branchWith(w, name, file = `archives/${name.replace(/\//g, '-')}.md`) {
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'checkout', '--quiet', '-B', name, 'origin/main');
  commitIn(w.other, file, `${name}\n`, name);
  git(w.other, 'push', '--quiet', 'origin', name);
  git(w.other, 'checkout', '--quiet', 'main');
}

test('BREAKS: merge-branch run again sends the merge it kept, and says nothing_to_merge only for a branch the store holds', t => {
  const w = world(t);
  branchWith(w, 'side');
  heldBack(w, merge('side'));
  w.raceIn('archives/meanwhile.md')();
  const again = done(w.act(merge('side')), 'kept, and the store moved since');
  assert.equal(again.nothing_to_merge, undefined);
  assert.equal(again.resumed, 2, 'the merge and the branch\'s own commit');
  assert.ok(w.remoteHas('archives/side.md') && w.remoteHas('archives/meanwhile.md'));
  assert.equal(pushes(w.calls).length, 1);
  w.calls.length = 0;
  assert.equal(done(w.act(merge('side')), 'the store holds it').nothing_to_merge, true);
  assert.deepEqual(pushes(w.calls), []);

  // The branch is deleted on the store while the merge waits here: this checkout holds the only copy.
  branchWith(w, 'lost');
  heldBack(w, merge('lost'));
  git(w.other, 'push', '--quiet', 'origin', '--delete', 'lost');
  done(w.act(merge('lost')), 'kept, and the branch is gone');
  assert.ok(w.remoteHas('archives/lost.md'));
  const gone = done(w.act(merge('lost')), 'landed, and the branch is gone');
  assert.ok(gone.nothing_to_merge && gone.branch_gone);

  // Another clone merged the branch first: nothing to merge, and what waits here is named.
  branchWith(w, 'twice');
  heldBack(w, merge('twice'));
  git(w.other, 'pull', '--quiet', '--no-rebase', 'origin', 'main');
  git(w.other, 'merge', '--quiet', '--no-ff', '--no-edit', 'twice');
  git(w.other, 'push', '--quiet', 'origin', 'main');
  const theirs = done(w.act(merge('twice')), 'merged by another clone');
  assert.ok(theirs.nothing_to_merge && theirs.pending === 1, JSON.stringify(theirs));
  fresh(w);

  // Names that only look like a branch fetched before.
  branchWith(w, 'group/one');
  done(w.act(merge('group/one')), 'a branch in a group');
  for (const [label, name] of [['a name nobody used', 'never'], ['the group\'s own name', 'group'], ['another letter case of a deleted branch', 'LOST']]) {
    stopped(w.act(merge(name)), new RegExp(`^the store has no branch ${name}\\.$`), label);
  }
  settled(w);
});

test('BREAKS: merge-branch names the real cause when Git could not merge', t => {
  const w = world(t);
  branchWith(w, 'side');
  const rows = [
    ['out of time', () => { w.hooks.onCall = args => (args[0] === 'merge' && args.includes('--no-ff') ? { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } } : undefined); }, /^merging side failed, and nothing was merged: Git ran out of time on this computer\.$/],
    ['an unsaved file in the way', () => w.write('archives/side.md', 'my draft\n'), /^merging side failed, and nothing was merged: Git said: error: The following untracked working tree files would be overwritten by merge: archives\/side\.md\.$/],
  ];
  for (const [label, arrange, said] of rows) {
    arrange();
    stopped(w.act(merge('side')), said, label);
    w.hooks.onCall = null;
  }
  assert.equal(fs.readFileSync(at(w, 'archives/side.md'), 'utf8'), 'my draft\n');
  fs.rmSync(at(w, 'archives/side.md'));
  commitIn(w.other, 'archives/side.md', 'main\n', 'main has it too');
  git(w.other, 'push', '--quiet', 'origin', 'main');
  stopped(w.act(merge('side')), /^side does not merge cleanly into main\.$/, 'a real conflict');
  settled(w);
});
