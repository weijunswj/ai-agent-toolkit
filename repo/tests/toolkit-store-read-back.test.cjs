'use strict';

// toolkit store, after the store took a change: a check that could not finish is said as that. Real Git
// against a local bare repository; the lost answers are faked.
const assert = require('node:assert/strict');
const test = require('node:test');
const { git, commitIn, world, done, stopped } = require('./support/toolkit-store-world.cjs');

const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

// What the store took stays taken: a stop after that says so, and never that nothing was changed.
test('BREAKS: a change the store took is never reported as not made when only the check of it fails', t => {
  const w = world(t);
  const offline = { status: 128, stdout: '', stderr: 'fatal: unable to access \'https://github.com/owner/store.git/\': Could not resolve host: github.com\n' };
  const late = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
  // Fails the named Git step once the push has been made.
  const afterPush = (wanted, answer) => { let pushed = false; return ([step]) => { if (step === 'push') pushed = true; return pushed && step === wanted ? answer : undefined; }; };
  const noCompare = { readGitHub: apiPath => { if (apiPath.includes('/compare/')) throw new Error('offline'); return w.github; } };
  const sent = what => new RegExp(`^commit [0-9a-f]{7} was sent and the store took it; only the check afterwards did not finish: ${what}\\.$`);
  const rows = [
    ['the fetch ran out of time', afterPush('fetch', late), {}, sent('git fetch ran out of time \\(a slow network or a busy computer\\), so this step was not finished')],
    ['the branch list failed', afterPush('ls-remote', offline), {}, sent('the store branches could not be listed: Git said: fatal: unable to access \'<address> Could not resolve host: github\\.com')],
    ['GitHub\'s compare failed', null, noCompare, sent('the store commits could not be compared on GitHub: gh gave no answer')],
  ];
  rows.forEach(([label, onCall, extra, said], index) => {
    const file = `archives/l${index}.md`;
    w.write(file, `${label}\n`);
    w.hooks.onCall = onCall;
    const run = save(w, file, extra);
    w.hooks.onCall = null;
    stopped(run, said, label);
    assert.ok(w.remoteHas(file), label);
    assert.equal(done(save(w, file), label).already_stored, true, `${label}: run again, the store is asked`);
  });
  // Landed and checked: a checkout that cannot follow is no failure.
  w.write('archives/follow.md', 'follow\n');
  w.hooks.onCall = afterPush('rev-parse', offline);
  assert.equal(done(save(w, 'archives/follow.md'), 'HEAD could not be read afterwards').checkout_behind, true);

  // The same for a deleted branch.
  const branch = name => { git(w.other, 'fetch', '--quiet', 'origin'); git(w.other, 'push', '--quiet', 'origin', `origin/main:refs/heads/${name}`); return ['delete-merged-branch', '--branch', name]; };
  const gone = name => assert.equal(git(w.remote, 'branch', '--list', name), '', name);
  let compares = 0;
  const secondCompare = { readGitHub: apiPath => { if (apiPath.includes('/compare/') && (compares += 1) > 1) throw new Error('offline'); return w.deps.readGitHub(apiPath); } };
  w.hooks.onCall = null;
  stopped(w.act(branch('one'), secondCompare), /^one is deleted from the store; only the check afterwards did not finish: the store commits could not be compared on GitHub: gh gave no answer\.$/, 'compare');
  gone('one');
  const two = branch('two');
  w.hooks.onCall = afterPush('ls-remote', offline);
  stopped(w.act(two), /^the delete of two was sent, and whether it is gone is not known; only the check afterwards did not finish: the store branches could not be listed: Git said: fatal: unable to access '<address> Could not resolve host: github\.com\.$/, 'list');
  gone('two');
  // The answer to the delete was lost, and the store had taken it.
  const three = branch('three');
  w.hooks.onCall = ([step]) => { if (step !== 'push') return undefined; git(w.other, 'push', '--quiet', 'origin', '--delete', 'three'); return late; };
  assert.equal(done(w.act(three), 'answer lost').deleted, 'three');
  // Really refused, or moved meanwhile: said as that.
  const four = branch('four');
  w.hooks.onCall = ([step]) => (step === 'push' ? { status: 1, stdout: '!\t:refs/heads/four\t[remote rejected] (protected branch hook declined)\n', stderr: '' } : undefined);
  stopped(w.act(four), /^the store did not delete four: protected branch hook declined\.$/, 'refused');
  w.hooks.onCall = ([step]) => {
    if (step !== 'push') return undefined;
    w.hooks.onCall = null;
    git(w.other, 'checkout', '--quiet', '-B', 'four', 'origin/main'); commitIn(w.other, 'archives/four.md', 'four\n', 'four'); git(w.other, 'push', '--quiet', 'origin', 'four'); git(w.other, 'checkout', '--quiet', 'main');
    return undefined;
  };
  stopped(w.act(four), /^the store did not delete four: it moved meanwhile\.$/, 'moved');
  assert.notEqual(git(w.remote, 'branch', '--list', 'four'), '');
});
