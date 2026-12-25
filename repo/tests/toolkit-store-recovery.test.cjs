'use strict';

// toolkit store recovery, retries and resume: a failed or raced push never strands the store
// checkout. The next store step checks the kept commits again and pushes them, a lost race is
// tried again, and a push that landed is never sent twice. Each test is one or more rows of the
// closure matrix; the checks on kept commits and the catch-up of save, move and merge-branch are in
// toolkit-store-recovery-checks.test.cjs, and the time limit, refusals and other writers in
// toolkit-store-race.test.cjs.
// Real Git against a local bare repository.
const assert = require('node:assert/strict');
const test = require('node:test');
const { git, pushes, world, ahead, settled, keptSave, RAW_ADVICE } = require('./support/toolkit-store-world.cjs');

test('R1 R2: a save whose pushes all fail for no known reason stops after four, keeps its commit, and the same save run again pushes it', t => {
  const w = world(t);
  const tip = w.remoteTip();
  const failed = keptSave(w);
  assert.equal(failed.result.stopped, '4 tries in a row failed for a reason Toolkit does not know: refused by the test; your commit is kept in the store checkout, not pushed.');
  assert.match(failed.result.next, /run the same store command again/);
  assert.doesNotMatch(failed.result.next, RAW_ADVICE);
  assert.equal(pushes(w.calls).length, 4, 'four attempts, no more');
  assert.deepEqual(w.waits, [700, 1200, 2200], 'growing random waits before each retry');
  assert.equal(w.remoteTip(), tip);
  assert.equal(ahead(w), 1);
  settled(w);

  const kept = git(w.dir, 'rev-parse', 'HEAD');
  w.calls.length = 0;
  const again = w.act(['save', '--path', 'archives/kept/report.md', '--message', 'save archives/kept/report.md']);
  assert.equal(again.code, 0, JSON.stringify(again.result));
  assert.equal(again.result.read_back, true);
  assert.equal(again.result.resumed, 1);
  assert.equal(again.result.commit, kept, 'no new commit: the kept one is pushed');
  assert.equal(w.remoteTip(), kept);
  assert.ok(w.remoteHas('archives/kept/report.md'));
  settled(w);
});

test('R3: a new save on top of a kept commit pushes both', t => {
  const w = world(t);
  keptSave(w);
  const kept = git(w.dir, 'rev-parse', 'HEAD');
  w.write('archives/next.md', 'next\n');
  const run = w.act(['save', '--path', 'archives/next.md', '--message', 'next']);
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.resumed, 1);
  assert.equal(git(w.dir, 'rev-parse', 'HEAD~1'), kept);
  assert.ok(w.remoteHas('archives/kept/report.md') && w.remoteHas('archives/next.md'));
  settled(w);
});

test('R4: a store that moves before three pushes is merged in once and lands on the fourth', t => {
  const w = world(t);
  w.hooks.racePushes = [w.raceIn('archives/r1.md'), w.raceIn('archives/r2.md'), w.raceIn('archives/r3.md')];
  w.write('archives/mine.md', 'mine\n');
  const run = w.act(['save', '--path', 'archives/mine.md', '--message', 'mine']);
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.merged_remote, true);
  assert.equal(pushes(w.calls).length, 4);
  assert.deepEqual(w.waits, [700, 1200, 2200]);
  for (const file of ['archives/mine.md', 'archives/r1.md', 'archives/r2.md', 'archives/r3.md']) assert.ok(w.remoteHas(file), file);
  const merges = git(w.dir, 'rev-list', '--merges', '--count', 'HEAD');
  assert.equal(merges, '1', 'one merge commit however many races, never a rebase');
  settled(w);
});

test('R5: a push that timed out but landed is read first and never sent again', t => {
  const w = world(t);
  w.hooks.landButFail = 1;
  w.write('archives/landed.md', 'landed\n');
  const run = w.act(['save', '--path', 'archives/landed.md', '--message', 'landed']);
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.read_back, true);
  assert.equal(pushes(w.calls).length, 1, 'no second push');
  assert.deepEqual(w.waits, [700]);
  assert.equal(w.remoteTip(), git(w.dir, 'rev-parse', 'HEAD'));
  settled(w);
});

test('R5 R1: a last push that landed is not reported as failed', t => {
  const w = world(t);
  w.hooks.refusePushes = 3;
  // The fourth push lands, and Git ends without a reason all the same.
  w.hooks.racePushes = [() => {}, () => {}, () => {}, () => { git(w.dir, 'push', '--quiet', 'origin', 'HEAD:main'); w.hooks.refusePushes = 1; }];
  w.write('archives/last.md', 'last\n');
  const run = w.act(['save', '--path', 'archives/last.md', '--message', 'last']);
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(pushes(w.calls).length, 4, 'never a fifth push');
  assert.equal(w.remoteTip(), git(w.dir, 'rev-parse', 'HEAD'));
  settled(w);
});

test('R15: status shows the kept commits and sync never pushes or merges them', t => {
  const w = world(t);
  keptSave(w);
  const head = git(w.dir, 'rev-parse', 'HEAD');
  w.raceIn('archives/moved.md')();
  w.calls.length = 0;
  assert.equal(w.act(['status']).result.ahead, 1);
  const synced = w.act(['sync']);
  assert.equal(synced.code, 0, JSON.stringify(synced.result));
  assert.equal(synced.result.pending, 1);
  assert.equal(git(w.dir, 'rev-parse', 'HEAD'), head, 'no merge, no move');
  assert.deepEqual(pushes(w.calls), []);
  assert.ok(!w.calls.some(args => args[0] === 'merge'));
});
