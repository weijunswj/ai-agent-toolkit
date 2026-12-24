'use strict';

// toolkit store against other writers: a save keeps trying until its commit lands or its time runs
// out, stops at once on a refusal trying again cannot fix, and sends exactly the commit it checked.
// Real Git against a local bare repository; the clock, the waits and the refusals GitHub would give are
// faked. What each failure means, word by word, is in toolkit-store-push.test.cjs; several commands in
// one checkout are in toolkit-store-checkout.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PLANTED, RAW_ADVICE, git, commitIn, pushes, world, ahead, settled } = require('./support/toolkit-store-world.cjs');

const MINUTES_5 = 5 * 60 * 1000;
const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

test('a store that moves before each of eight pushes still gets the commit, with one merge commit', t => {
  const w = world(t);
  w.hooks.racePushes = Array.from({ length: 8 }, (_, index) => w.raceIn(`archives/r${index}.md`));
  w.write('archives/mine.md', 'mine\n');
  const run = save(w, 'archives/mine.md');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.merged_remote, true);
  assert.equal(pushes(w.calls).length, 9);
  assert.ok(w.remoteHas('archives/mine.md') && w.remoteHas('archives/r7.md'));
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
  assert.equal(lost.result.stopped, `ran out of time after 5 min and ${races} tries (another writer got in first: ${races}); your commit is kept in the store checkout, not pushed.`);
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

test('a refusal trying again cannot fix stops after one push, with its own reason and no address', t => {
  const w = world(t);
  const rejected = why => ({ status: 1, stdout: `To https://github.com/owner/store.git\n!\tabc:refs/heads/main\t[remote rejected] (${why})\nDone\n`, stderr: 'remote: error: GH013: Repository rule violations found for refs/heads/main.        \nremote: - Changes must be made through a pull request.\n' });
  const fatal = (stderr, status = 128) => ({ status, stdout: '', stderr });
  const cases = [
    ['a rule on the branch', rejected('push declined due to repository rule violations'), /cannot fix that: push declined due to repository rule violations; error: GH013: Repository rule violations found for refs\/heads\/main\.; - Changes must be made through a pull request\.; your commit is kept in the store checkout, not pushed\.$/],
    ['no permission', fatal(`remote: Permission to owner/store.git denied to someone.\nfatal: unable to access 'https://someone:${PLANTED}@github.com/owner/store.git/': The requested URL returned error: 403\n`), /cannot fix that: this account has no permission there; your commit is kept/],
    ['an archived store', fatal('remote: This repository was archived so it is read-only.\nfatal: unable to access \'https://github.com/owner/store.git/\': The requested URL returned error: 403\n'), /the store is archived, so it is read-only/],
  ];
  for (const [label, answer, said] of cases) {
    const file = `archives/${label.replace(/ /g, '-')}.md`;
    w.write(file, `${label}\n`);
    w.calls.length = 0; w.waits.length = 0;
    w.hooks.onCall = ([step]) => (step === 'push' ? answer : undefined);
    const run = save(w, file);
    assert.equal(run.code, 1, label);
    assert.match(run.result.stopped, said, label);
    assert.doesNotMatch(run.result.next, RAW_ADVICE, label);
    assert.ok(!JSON.stringify(run).includes(PLANTED) && !run.result.stopped.includes('://'), `${label}: no address`);
    assert.equal(pushes(w.calls).length, 1, label);
    assert.deepEqual(w.waits, [], `${label}: no wait`);
  }
  // The same refusal of the read a try begins with (the save's own first read went well).
  w.calls.length = 0;
  let reads = 0;
  w.hooks.onCall = ([step]) => { if (step === 'fetch') reads += 1; return step === 'fetch' && reads === 2 ? cases[1][1] : undefined; };
  const run = save(w, 'archives/a-rule-on-the-branch.md');
  assert.match(run.result.stopped, /cannot fix that: this account has no permission there; your commit is kept/);
  assert.deepEqual(pushes(w.calls), []);
});

test('a dropped network is tried again for the whole time and named; a push of unknown outcome is not called unpushed', t => {
  const w = world(t);
  w.write('archives/offline.md', 'offline\n');
  let pushed = false;
  w.hooks.onCall = ([step]) => {
    if (step === 'push') { pushed = true; return { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }; }
    return step === 'fetch' && pushed ? { status: 128, stdout: '', stderr: 'fatal: unable to access \'https://github.com/owner/store.git/\': Could not resolve host: github.com\n' } : undefined;
  };
  const run = save(w, 'archives/offline.md');
  assert.equal(run.code, 1);
  assert.equal(pushes(w.calls).length, 1, 'nothing is sent while the store cannot be read');
  assert.match(run.result.stopped, /^ran out of time after 5 min and \d+ tries \(the store could not be reached or took too long: \d+\); your commit is kept in the store checkout, and whether the last push landed could not be read\.$/);
  w.hooks.onCall = null;
  assert.equal(save(w, 'archives/offline.md').code, 0, 'back online, the same save lands');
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

test('a local file in the way of what others saved does not stop a save that lost a race', t => {
  const w = world(t);
  w.write('archives/theirs.md', 'my unsaved draft\n');
  w.write('archives/mine.md', 'mine\n');
  w.hooks.racePushes = [w.raceIn('archives/theirs.md', 'theirs\n')];
  const run = save(w, 'archives/mine.md');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(run.result.checkout_behind, true, 'the result says the checkout did not follow');
  assert.equal(fs.readFileSync(path.join(w.dir, 'archives', 'theirs.md'), 'utf8'), 'my unsaved draft\n', 'the draft is untouched');
  assert.ok(w.remoteHas('archives/mine.md'));
  assert.equal(w.remoteTip(), run.result.commit);
});

test('BREAKS: "failed to update ref" is a lost race only when the store moved, and stops after four when it did not', t => {
  const w = world(t);
  const refused = { status: 1, stdout: '!\tabc:refs/heads/main\t[remote rejected] (failed to update ref)\n', stderr: '' };
  let left = 6;
  w.hooks.onCall = ([step]) => { if (step !== 'push' || left === 0) return undefined; left -= 1; w.raceIn(`archives/f${left}.md`)(); return refused; };
  w.write('archives/raced.md', 'raced\n');
  assert.equal(save(w, 'archives/raced.md').code, 0, 'six lost races, more than four, still land');
  w.calls.length = 0;
  w.hooks.onCall = ([step]) => (step === 'push' ? refused : undefined);
  w.write('archives/still.md', 'still\n');
  assert.match(save(w, 'archives/still.md').result.stopped, /^4 tries in a row failed for a reason Toolkit does not know: failed to update ref; your commit is kept in the store checkout, not pushed\.$/);
  assert.equal(pushes(w.calls).length, 4);
});

// "Done" is said only for a commit GitHub shows on the store.
test('BREAKS: a save is not called done when the push only said so', t => {
  const w = world(t);
  const rows = [
    ['the push said yes and the store did not take it', () => { w.hooks.onCall = ([step]) => (step === 'push' ? { status: 0, stdout: '', stderr: '' } : undefined); }, /the read-back did not find commit [0-9a-f]{7}/],
    ['another writer replaced the branch behind the push', () => {
      let pushed = false;
      w.hooks.onCall = ([step]) => { if (pushed && step === 'fetch') { pushed = false; git(w.other, 'push', '--quiet', '--force', 'origin', 'HEAD~1:main'); } if (step === 'push') pushed = true; };
      w.raceIn('archives/extra.md')();
    }, /the read-back did not find commit [0-9a-f]{7}/],
    ['the read-back could not be read', () => { let pushed = false; w.hooks.onCall = ([step]) => { if (step === 'push') pushed = true; return pushed && step === 'fetch' ? { status: 128, stdout: '', stderr: 'offline' } : undefined; }; }, /could not be fetched/],
    ['the checkout could not say what the store holds', () => { w.hooks.onCall = ([step]) => (step === 'merge-base' ? { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } } : undefined); }, /do not continue the store's history|could not say which commits/],
  ];
  rows.forEach(([label, arrange, said], index) => {
    w.hooks.onCall = null;
    w.write(`archives/d${index}.md`, `${label}\n`);
    arrange();
    const run = save(w, `archives/d${index}.md`);
    assert.equal(run.code, 1, label);
    assert.match(run.result.stopped, said, label);
  });
  w.hooks.onCall = null;
  w.write('archives/after.md', 'after\n');
  assert.equal(save(w, 'archives/after.md').code, 0);
  for (const index of [0, 1, 2, 3]) assert.ok(w.remoteHas(`archives/d${index}.md`), `d${index} is in the store in the end`);
});
