'use strict';

// toolkit store, a race conflict whose reads fail: every Git step between the merge beside the checkout and the push
// is made to fail once. A read that failed is never taken for "not there": the save stops, sends nothing, and the
// same save run again keeps both texts. Real Git against a local bare repository; Git's own faults are faked.
const assert = require('node:assert/strict');
const test = require('node:test');
const { world, settled, done, stopped, fresh, theirs } = require('./support/toolkit-store-world.cjs');

// Out of time, or Git's own refusal.
const FAULTS = [
  ['out of time', { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }, /ran out of time/],
  ['refused', { status: 128, stdout: '', stderr: 'fatal: out of memory\n' }, /./],
];
const save = file => ['save', '--path', file, '--message', 'm'];

// The Git steps a save runs between two points, each named by its place among the calls of that kind.
const placesOf = calls => { const seen = {}; return calls.map(args => { seen[args[0]] = (seen[args[0]] || 0) + 1; return [args[0], seen[args[0]]]; }); };
const failAt = (w, [step, nth], answer) => { let met = 0; w.hooks.onCall = args => (args[0] === step && (met += 1) === nth ? answer : undefined); };

test('BREAKS: whichever read of a conflict fails, the save stops and says so, and the same save run again keeps both texts', t => {
  const w = world(t);
  let row = 0;
  const conflict = () => { fresh(w); row += 1; const file = `archives/f${row}.md`; w.write(file, 'ours\n'); w.hooks.racePushes = [w.raceIn(file, 'theirs\n')]; return file; };
  // Every Git step from the merge beside the checkout to the push, as this version runs them.
  const plain = conflict();
  done(w.act(save(plain)), 'no fault');
  const steps = w.calls.map(args => args[0]);
  const from = steps.indexOf('merge-tree');
  const places = placesOf(w.calls).slice(from, steps.indexOf('push', from));
  assert.ok(places.length >= 6, JSON.stringify(places));
  for (const [index, place] of places.entries()) {
    // Each kind of fault at every second step; the listings of the files (ls-tree) get both.
    for (const [fault, answer, says] of FAULTS.filter((_, kind) => place[0] === 'ls-tree' || kind === index % 2)) {
      const label = `${place.join(' ')} ${fault}`;
      const file = conflict();
      const tip = () => w.remoteFile(file);
      failAt(w, place, answer);
      const run = w.act(save(file));
      w.hooks.onCall = null;
      stopped(run, says, label);
      assert.match(run.result.next, /run the same store command again/, label);
      assert.equal(tip(), 'theirs\n', `${label}: nothing of the half-read merge was sent`);
      const again = done(w.act(save(file)), `${label}, again`);
      assert.deepEqual(again.conflicts, [file], label);
      assert.equal(w.remoteFile(again.kept_ours[0]), 'ours\n', label);
      assert.equal(tip(), 'theirs\n', label);
    }
  }
  settled(w);
});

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
