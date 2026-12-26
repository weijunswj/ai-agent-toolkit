'use strict';

// toolkit store, a move run again: the answer comes from the store. What an earlier run
// began or kept is sent, what the store has is said to be there, and "done" is never said for anything
// the store lacks. Tests named BREAKS hold states made to be taken for something they are not. Real Git
// against a local bare repository; the refusal that holds a run back is faked. The same for merge-branch is in
// toolkit-store-rerun-branch.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, commitIn, pushes, world, ahead, settled, heldBack, done, stopped, fresh } = require('./support/toolkit-store-world.cjs');

const move = (from, to) => ['move', '--from', from, '--to', to, '--message', `move ${from}`];
const MOVE = move('archives/old', 'archives/new');
const at = (w, file) => path.join(w.dir, ...file.split('/'));

test('a move run again sends the move it kept, and says already_moved once the store has it', t => {
  const w = world(t);
  heldBack(w, MOVE);
  // A draft written at the old name since then does not hide the kept move.
  w.write('archives/old/draft.md', 'draft\n');
  w.raceIn('archives/meanwhile.md')();
  const sent = done(w.act(MOVE), 'kept, and the store moved since');
  assert.equal(sent.resumed, 1);
  assert.deepEqual(sent.left_out, ['archives/old/draft.md']);
  assert.ok(w.remoteHas('archives/new/kept.md') && !w.remoteHas('archives/old/kept.md') && w.remoteHas('archives/meanwhile.md'));
  assert.equal(pushes(w.calls).length, 1);
  w.calls.length = 0;
  assert.equal(done(w.act(MOVE), 'the store has it').already_moved, true);
  assert.deepEqual(pushes(w.calls), []);
  assert.equal(fs.readFileSync(at(w, 'archives/old/draft.md'), 'utf8'), 'draft\n');
  // The same for one file.
  const file = move('loose.json', 'archives/loose.json');
  heldBack(w, file);
  done(w.act(file), 'one file');
  assert.ok(w.remoteHas('archives/loose.json') && !w.remoteHas('loose.json'));
  assert.equal(done(w.act(file), 'one file, landed').already_moved, true);
  settled(w);
});

test('a move stopped before its commit is finished by the same move run again', t => {
  const w = world(t);
  commitIn(w.other, 'archives/second/a.md', 'a\n', 'second');
  commitIn(w.other, 'archives/second/deep/b.md', 'a\n', 'same content twice');
  git(w.other, 'push', '--quiet', 'origin', 'main');
  assert.equal(w.act(['sync']).code, 0);
  // Stopped after staging, while the store changed the very file.
  git(w.dir, 'mv', 'archives/old', 'archives/new');
  w.raceIn('archives/old/kept.md', 'kept, and more\n')();
  done(w.act(MOVE), 'staged');
  assert.equal(w.remoteFile('archives/new/kept.md'), 'kept, and more\n');
  assert.ok(!w.remoteHas('archives/old/kept.md'));
  // Stopped inside git mv: moved on disk, and Git's list of files not written yet.
  fs.renameSync(at(w, 'archives/second'), at(w, 'archives/third'));
  done(w.act(move('archives/second', 'archives/third')), 'moved on disk only');
  assert.ok(w.remoteHas('archives/third/a.md') && w.remoteHas('archives/third/deep/b.md') && !w.remoteHas('archives/second/a.md'));
  assert.equal(git(w.dir, 'status', '--porcelain'), '');
  settled(w);
});

test('BREAKS: what only looks like the same move is not finished, sent or called done', t => {
  const w = world(t);
  for (const name of ['a', 'b']) commitIn(w.other, `archives/pair/${name}.md`, `${name}\n`, name);
  git(w.other, 'push', '--quiet', 'origin', 'main');
  assert.equal(w.act(['sync']).code, 0);
  const tip = w.remoteTip();
  const rows = [
    ['a source that never was, a free target', () => {}, move('archives/never', 'archives/other'), /archives\/never does not exist in the store checkout/],
    ['a source that never was, a target that is there', () => {}, move('archives/never', 'archives/pair'), /archives\/never does not exist in the store checkout/],
    ['another file staged beside the move', () => { git(w.dir, 'mv', 'archives/old', 'archives/new'); w.write('archives/x.md', 'x\n'); git(w.dir, 'add', 'archives/x.md'); }, MOVE, /already has staged changes/],
    ['only part of the folder staged as moved', () => { fs.mkdirSync(at(w, 'archives/new')); git(w.dir, 'mv', 'archives/pair/a.md', 'archives/new/a.md'); }, move('archives/pair', 'archives/new'), /already has staged changes/],
    ['moved on disk, and one file changed', () => { fs.renameSync(at(w, 'archives/pair'), at(w, 'archives/new')); w.write('archives/new/a.md', 'changed\n'); }, move('archives/pair', 'archives/new'), /has changed tracked files/],
    ['deleted here, and other files at the target', () => { fs.rmSync(at(w, 'archives/pair'), { recursive: true }); w.write('archives/new/c.md', 'c\n'); }, move('archives/pair', 'archives/new'), /has changed tracked files/],
    ['the earlier moves could not be read', () => { w.hooks.onCall = ([step]) => (step === 'log' ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, move('archives/never', 'archives/pair'), /the earlier moves could not be read/],
  ];
  for (const [label, arrange, argv, said] of rows) {
    arrange();
    stopped(w.act(argv), said, label);
    w.hooks.onCall = null;
    assert.deepEqual(pushes(w.calls), [], label);
    if (label.startsWith('moved on disk')) assert.equal(fs.readFileSync(at(w, 'archives/new/a.md'), 'utf8'), 'changed\n', 'the files stay where they are');
    fresh(w);
  }
  assert.equal(w.remoteTip(), tip);
  assert.equal(ahead(w), 0);
  // One file of a folder was moved by its own command: the folder's move was never made.
  heldBack(w, move('archives/pair/a.md', 'archives/new/a.md'));
  stopped(w.act(move('archives/pair', 'archives/new')), /archives\/new already exists/, 'one file of the folder');
  fresh(w);
  // The store has the move, and another writer used the old name again.
  done(w.act(MOVE), 'first');
  w.raceIn('archives/old/late.md')();
  stopped(w.act(MOVE), /^the store already has this move \(commit [0-9a-f]{7}\), and archives\/old or archives\/new changed there since\.$/, 'the old name is used again');
  // Moved on from there: the name is free, so the same words are a new move.
  done(w.act(move('archives/new', 'archives/newer')), 'moved on');
  const second = done(w.act(MOVE), 'a new move with the same words');
  assert.equal(second.already_moved, undefined);
  assert.ok(w.remoteHas('archives/new/late.md') && w.remoteHas('archives/newer/kept.md'));
  settled(w);
});
