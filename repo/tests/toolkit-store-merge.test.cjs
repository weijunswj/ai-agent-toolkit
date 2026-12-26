'use strict';

// toolkit store, the merge made beside the checkout when the store moved: it keeps every file of both
// sides, or stops and names the real reason and a step that helps. Tests named BREAKS hold merges made to
// be taken for something they are not. Real Git against a local bare repository; Git's own faults are faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../scripts/toolkit-store.cjs');
const { git, commitIn, pushes, world, settled, done, stopped } = require('./support/toolkit-store-world.cjs');

const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

test('BREAKS: a merge made beside the checkout keeps every file of both sides, or stops', t => {
  const w = world(t);
  for (const name of ['one', 'two', 'three']) commitIn(w.other, `archives/folder/${name}.md`, `${name}\n`.repeat(9), name);
  git(w.other, 'push', '--quiet', 'origin', 'main');
  assert.equal(w.act(['sync']).code, 0);
  // The store renames the folder while this save adds a file to it under the old name.
  w.hooks.racePushes = [() => { git(w.other, 'mv', 'archives/folder', 'archives/renamed'); git(w.other, 'commit', '--quiet', '-m', 'rename'); git(w.other, 'push', '--quiet', 'origin', 'main'); }];
  w.write('archives/folder/mine.md', 'mine\n');
  const renamed = save(w, 'archives/folder/mine.md');
  assert.equal(renamed.code, 0, JSON.stringify(renamed.result));
  const files = git(w.base, '--git-dir', w.remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  assert.ok(files.some(file => file.endsWith('/mine.md')), files.join(' '));
  for (const name of ['one', 'two', 'three']) assert.ok(files.includes(`archives/renamed/${name}.md`), name);
  settled(w);
  // A merge Git could not make sends nothing.
  w.hooks.racePushes = [w.raceIn('archives/later.md')];
  w.hooks.onCall = ([step]) => (step === 'merge-tree' ? { status: 129, stdout: '', stderr: 'usage: git merge-tree' } : undefined);
  w.write('archives/next.md', 'next\n');
  w.calls.length = 0;
  const failed = save(w, 'archives/next.md');
  assert.equal(failed.code, 1);
  assert.match(failed.result.stopped, /merging it failed; your commits are kept, nothing was pushed/);
  assert.match(failed.result.stopped, /this Git is too old for it\.$/);
  assert.match(failed.result.next, /install Git 2\.38 or newer/);
  assert.equal(pushes(w.calls).length, 1, 'only the push that lost');
  // Nor does one whose answer names no tree.
  w.hooks.racePushes = [w.raceIn('archives/later-still.md')];
  w.hooks.onCall = ([step]) => (step === 'merge-tree' ? { status: 0, stdout: 'warning: something\0', stderr: '' } : undefined);
  w.calls.length = 0;
  assert.match(save(w, 'archives/next.md').result.stopped, /merging it failed; your commits are kept, nothing was pushed/);
  assert.ok(!w.remoteHas('archives/next.md'));
  // The store drops the file this save changes: our copy stays.
  w.hooks.onCall = null;
  w.hooks.racePushes = [() => { git(w.other, 'pull', '--quiet', '--no-rebase', 'origin', 'main'); git(w.other, 'rm', '--quiet', 'archives/old/kept.md'); git(w.other, 'commit', '--quiet', '-m', 'drop'); git(w.other, 'push', '--quiet', 'origin', 'main'); }];
  w.write('archives/old/kept.md', 'changed here\n');
  const dropped = save(w, 'archives/old/kept.md');
  assert.equal(dropped.code, 0, JSON.stringify(dropped.result));
  assert.equal(w.remoteFile('archives/old/kept.md'), 'changed here\n');
  settled(w);
});

test('BREAKS: a merge beside the checkout that failed names why, and the Git version only when that is why', t => {
  const w = world(t);
  const failed = /^the store moved and merging it failed; your commits are kept, nothing was pushed: /;
  const rows = [
    ['out of time', { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }, /: Git ran out of time on this computer\.$/, /^run the same store command again; it checks the kept commit again and carries on\.$/],
    ['a broken object', { status: 128, stdout: '', stderr: `error: something else\nfatal: ${w.dir.replace(/\\/g, '/')}/.git/objects/1a is corrupt\n` }, /: Git said: error: something else; fatal: <checkout>\/\.git\/objects\/1a is corrupt\.$/, /in a fresh clone of the store/],
    ['Git could not start', { status: null, stdout: '', stderr: '', error: { code: 'ENOMEM' } }, /: Git said: error: Git could not be run \(ENOMEM\)\.$/, /^run the same store command again/],
    ['words about usage that are not Git\'s own usage line', { status: 128, stdout: '', stderr: 'fatal: disk usage: git merge-tree could not write\n' }, /: Git said: fatal: disk usage/, /^run the same store command again/],
  ];
  w.write('archives/a.md', 'a\n');
  rows.forEach(([label, answer, said, next], index) => {
    w.hooks.racePushes = [w.raceIn(`archives/r${index}.md`)];
    w.hooks.onCall = ([step]) => (step === 'merge-tree' ? answer : undefined);
    const run = save(w, 'archives/a.md');
    w.hooks.onCall = null;
    stopped(run, failed, label);
    assert.match(run.result.stopped, said, label);
    assert.match(run.result.next, next, label);
    assert.doesNotMatch(run.result.next, /2\.38/, label);
  });
  // The commit of that merge: Git's own reason, not a guess about the name.
  w.hooks.onCall = ([step]) => (step === 'commit-tree' ? { status: 128, stdout: '', stderr: 'error: gpg failed to sign the data\nfatal: failed to write commit object\n' } : undefined);
  w.raceIn('archives/r9.md')();
  stopped(save(w, 'archives/a.md'), /could not be committed; your commits are kept, nothing was pushed: Git said: error: gpg failed to sign the data; fatal: failed to write commit object\.$/, 'signing');
  w.hooks.onCall = null;
  done(save(w, 'archives/a.md'), 'with nothing in the way, the same save lands');
  settled(w);
});

test('BREAKS: a folder split in halves while another writer adds to it is named as that, and the way out works', t => {
  const w = world(t);
  for (const name of ['x', 'p']) commitIn(w.other, `archives/spl/${name}.md`, `${name} long enough to be told apart\n`, name);
  git(w.other, 'push', '--quiet', 'origin', 'main');
  assert.equal(w.act(['sync']).code, 0);
  // Both moves are made here and wait; the second one, run again, meets the other writer.
  const moves = [['x', 'one'], ['p', 'two']].map(([name, to]) => ['move', '--from', `archives/spl/${name}.md`, '--to', `archives/${to}/${name}.md`, '--message', `move ${name}`]);
  const refused = { status: 128, stdout: '', stderr: 'The requested URL returned error: 403\n' };
  w.hooks.onCall = ([step]) => (step === 'push' ? refused : undefined);
  for (const argv of moves) assert.equal(w.act(argv).code, 1);
  w.hooks.onCall = null;
  w.raceIn('archives/spl/added.md', 'added\n')();
  const run = w.act(moves[1]);
  stopped(run, /^the store moved and merging it failed; your commits are kept, nothing was pushed: a conflict that has no file to keep both versions of\. Git said: CONFLICT \(directory rename split\): .*archives\/spl/, 'split');
  assert.match(run.result.next, /^trying again here stops the same way .*: copy your new files out of the store checkout, then do the same step in a fresh clone of the store\.$/);
  // A later save in the same checkout is told the same, not something about its own file.
  w.write('archives/later.md', 'later\n');
  stopped(save(w, 'archives/later.md'), /CONFLICT \(directory rename split\)/, 'a later save');
  // The way out, step by step.
  const clone = path.join(w.base, 'fresh');
  git(w.base, 'clone', '--quiet', w.remote, clone);
  git(clone, 'config', 'user.name', 'Test'); git(clone, 'config', 'user.email', 'test@example.invalid');
  fs.copyFileSync(path.join(w.dir, 'archives', 'later.md'), path.join(clone, 'archives', 'later.md'));
  for (const argv of [...moves, ['save', '--path', 'archives/later.md', '--message', 'later']]) {
    const out = [];
    assert.equal(main([...argv, '--store', clone, '--json'], { ...w.deps, stdout: text => out.push(text), stderr: () => {} }), 0, out.join(''));
  }
  for (const file of ['one/x', 'two/p', 'spl/added', 'later']) assert.ok(w.remoteHas(`archives/${file}.md`), file);
});
