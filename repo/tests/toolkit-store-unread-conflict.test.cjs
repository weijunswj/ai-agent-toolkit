'use strict';

// toolkit store, a race conflict whose reads fail: every Git step between the merge beside the checkout and the push
// is made to fail once. A read that failed is never taken for "not there": the save stops, sends nothing, and the
// same save run again keeps both texts. Real Git against a local bare repository; Git's own faults are faked. The
// second half of the steps is in toolkit-store-unread-conflict-later.test.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');
const { world, done, stopped, fresh, theirs } = require('./support/toolkit-store-world.cjs');
const { FAULTS, save, testHalf } = require('./support/toolkit-store-unread.cjs');

testHalf(0);

test('a look for where the store moved a file that failed stops the save too', t => {
  const w = world(t);
  const lines = 'a\nb\nc\nd\ne\nf\ng\n';
  theirs(w, r => r.put('archives/x.md', lines));
  fresh(w);
  w.write('archives/x.md', lines.replace('a', 'OURS'));
  w.hooks.racePushes = [() => theirs(w, r => { r.mv('archives/x.md', 'archives/t.md'); r.put('archives/t.md', lines.replace('g', 'THEIRS')); })];
  w.hooks.onCall = args => (args[0] === 'diff-tree' && args.includes('--diff-filter=R') ? FAULTS[0][1] : undefined);
  stopped(w.act(save('archives/x.md')), /ran out of time/, 'the look failed');
  assert.equal(w.remoteFile('archives/t.md'), lines.replace('g', 'THEIRS'));
  w.hooks.onCall = null;
  w.write('archives/n.md', 'n\n');
  assert.deepEqual(done(w.act(save('archives/n.md')), 'the next save').now_at, ['archives/t.md']);
  assert.equal(w.remoteFile('archives/t.md'), lines.replace('a', 'OURS').replace('g', 'THEIRS'));
});
