'use strict';

// toolkit store when a push fails for another reason than a lost race: a refusal trying again cannot fix
// stops at once, a dropped network is tried again, and "done" is said only for a commit GitHub shows.
// Tests named BREAKS hold answers made to be taken for something they are not. Real Git against a local
// bare repository; the clock, the waits and the refusals GitHub would give are faked. What each failure
// means, word by word, is in toolkit-store-push.test.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');
const { PLANTED, RAW_ADVICE, git, pushes, world, settled } = require('./support/toolkit-store-world.cjs');

const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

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

test('BREAKS: a fault the store names is tried again for the whole time, and words nobody knows only four times', t => {
  const w = world(t);
  const says = why => ({ status: 1, stdout: `!\tabc:refs/heads/main\t[remote rejected] (${why})\n`, stderr: '' });
  // Five lost races in those words, the store moving each time.
  let left = 5;
  w.hooks.onCall = ([step]) => { if (step !== 'push' || left === 0) return undefined; left -= 1; w.raceIn(`archives/f${left}.md`)(); return says('failed to update ref'); };
  w.write('archives/raced.md', 'raced\n');
  assert.equal(save(w, 'archives/raced.md').code, 0, 'five lost races, more than four, still land');
  // A fault that does not pass: each push takes a minute, so a few fill the time.
  w.calls.length = 0;
  w.hooks.onCall = ([step]) => { if (step !== 'push') return undefined; w.time.now += 60000; return says('failed to update ref'); };
  w.write('archives/still.md', 'still\n');
  assert.match(save(w, 'archives/still.md').result.stopped, /^ran out of time after 5 min and 5 tries \(the store named a fault of its own, "failed to update ref": 5\); your commit is kept in the store checkout, not pushed\.$/);
  // Words nobody knows, outside a rejection.
  w.calls.length = 0;
  w.hooks.onCall = ([step]) => (step === 'push' ? { status: 128, stdout: '', stderr: 'fatal: something new\n' } : undefined);
  assert.match(save(w, 'archives/still.md').result.stopped, /^4 tries in a row failed for a reason Toolkit does not know: fatal: something new; your commit is kept in the store checkout, not pushed\.$/);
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
    ['the read-back could not be read', () => { let pushed = false; w.hooks.onCall = ([step]) => { if (step === 'push') pushed = true; return pushed && step === 'fetch' ? { status: 128, stdout: '', stderr: 'offline' } : undefined; }; }, /the store took it; only the check afterwards did not finish: the store branch main could not be fetched: Git said: offline\.$/],
    ['the checkout could not say what the store holds', () => { w.hooks.onCall = ([step]) => (step === 'merge-base' ? { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } } : undefined); }, /^the last commit that the checkout and the store share could not be read: Git ran out of time on this computer\.$/],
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
