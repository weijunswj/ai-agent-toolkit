'use strict';

// toolkit store against other writers: a save keeps trying until its commit lands or its time runs
// out, and sends exactly the commit it checked. Real Git against a local bare repository; the clock and
// the waits are faked. Refusals are in toolkit-store-refusals.test.cjs, several commands in one checkout
// in toolkit-store-checkout.test.cjs, and content made to be let through in toolkit-store-breaks.test.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');
const { PLANTED, git, commitIn, pushes, world, ahead, settled } = require('./support/toolkit-store-world.cjs');

const MINUTES_5 = 5 * 60 * 1000;
const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

test('a store that moves before each of five pushes still gets the commit, with one merge commit', t => {
  const w = world(t);
  w.hooks.racePushes = Array.from({ length: 5 }, (_, index) => w.raceIn(`archives/r${index}.md`));
  w.write('archives/mine.md', 'mine\n');
  const run = save(w, 'archives/mine.md');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.merged_remote, true);
  assert.equal(pushes(w.calls).length, 6);
  assert.ok(w.remoteHas('archives/mine.md') && w.remoteHas('archives/r4.md'));
  assert.equal(w.calls.env.LC_ALL, 'C', 'Git answers in the words the reader knows');
  assert.equal(git(w.dir, 'rev-list', '--merges', '--count', 'HEAD'), '1', 'a lost race leaves no merge commit behind');
  assert.equal(w.remoteTip(), git(w.dir, 'rev-parse', 'HEAD'), 'the checkout follows');
  assert.match(run.err, /^Toolkit store: the first try did not land \(the store moved\); trying again for up to 5 minutes\.\n$/, 'said once');
  settled(w);
});

// Each Git step takes the time measured on the real store (34,574 files, a quiet Windows computer) and
// another writer lands every 7 seconds, the store's median. Only a try whose time from the read to the
// push is short can win.
test('a save wins against a writer every 7 seconds at the real store\'s speed', t => {
  const w = world(t);
  const COST = { fetch: 2800, 'ls-remote': 1500, push: 1500, merge: 5500, commit: 450 };
  let due = 7000;
  let writes = 0;
  w.hooks.onCall = ([step]) => {
    w.time.now += COST[step] ?? 200;
    while (w.time.now >= due) { due += 7000; writes += 1; w.raceIn(`archives/w${writes}.md`)(); }
  };
  w.write('archives/mine.md', 'mine\n');
  const run = save(w, 'archives/mine.md');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.ok(writes >= 2, `${writes} other writes`);
  assert.ok(w.remoteHas('archives/mine.md'));
  assert.ok(w.time.now < 90000, `landed after ${w.time.now} ms`);
});

test('a store that always moves first ends at the time limit, keeps the commit and says so; the same command run again lands it', t => {
  const w = world(t);
  let races = 0;
  w.hooks.onCall = ([step]) => { w.time.now += 3000; if (step === 'push') { races += 1; w.raceIn(`archives/r${races}.md`)(); } };
  w.write('archives/mine.md', 'mine\n');
  const lost = save(w, 'archives/mine.md');
  assert.equal(lost.code, 1);
  assert.ok(w.time.now > MINUTES_5 - 10000 && w.time.now < MINUTES_5 + 90000, `${w.time.now} ms`);
  assert.equal(pushes(w.calls).length, races);
  assert.equal(lost.result.stopped, `ran out of time after ${Math.round(w.time.now / 60000)} min and ${races} tries (another writer got in first: ${races}); your commit is kept in the store checkout, not pushed.`);
  assert.equal(lost.result.next, 'run the same store command again; it checks the kept commit again and carries on.');
  assert.doesNotMatch(`${lost.result.stopped} ${lost.result.next}`, /github/i);
  assert.ok(!w.remoteHas('archives/mine.md'));
  assert.equal(ahead(w), 1, 'the commit alone, with no merge commit piled on it');
  settled(w);
  w.hooks.onCall = null;
  const again = save(w, 'archives/mine.md');
  assert.equal(again.code, 0, JSON.stringify(again.result));
  assert.equal(again.result.resumed, 1);
  assert.ok(w.remoteHas('archives/mine.md') && w.remoteHas(`archives/r${races}.md`));
  settled(w);
});

test('a push sends the commit that was checked, never one made in the checkout meanwhile', t => {
  const w = world(t);
  w.write('archives/mine.md', 'mine\n');
  w.hooks.beforePush = () => commitIn(w.dir, 'archives/leak.md', `key ${PLANTED}\n`, 'made meanwhile');
  const run = save(w, 'archives/mine.md');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.ok(w.remoteHas('archives/mine.md'));
  assert.ok(!w.remoteHas('archives/leak.md'), 'the unchecked commit stays here');
  w.write('archives/next.md', 'next\n');
  assert.match(save(w, 'archives/next.md').result.stopped, /archives\/leak\.md:1 \(github-token\)/, 'and the next step refuses it');
});

test('what a race merge brings is checked on every try, while content already found clean is read once', t => {
  const w = world(t);
  w.hooks.racePushes = [w.raceIn('archives/r1.md'), w.raceIn('archives/r2.md')];
  for (let index = 0; index < 5; index += 1) w.write(`archives/many/f${index}.md`, `file ${index}\n`);
  assert.equal(save(w, 'archives/many').code, 0);
  const reads = w.calls.filter(args => args[0] === 'cat-file' && args[1] === 'blob').map(args => args[2]);
  assert.equal(reads.length, 5, 'one read for each file, not one for each try');
  assert.equal(new Set(reads).size, 5);
  // From the last read of the store to its push: nothing touches the checkout.
  const last = w.calls.map(args => args[0]).lastIndexOf('push');
  const from = w.calls.slice(0, last).map(args => args[0]).lastIndexOf('fetch');
  const between = w.calls.slice(from + 1, last).map(args => args[0]);
  assert.ok(!between.some(step => ['merge', 'checkout', 'add', 'commit', 'status', 'ls-remote', 'fetch'].includes(step)), between.join(' '));
});
