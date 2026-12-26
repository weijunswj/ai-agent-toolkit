'use strict';

// toolkit store, what a step could not read or would leave out: a read that failed is never taken for "not there",
// and a file a step was given is saved, or the step stops and names it. The rule and the race conflicts:
// toolkit-store-every-text.test.cjs, and a conflict whose reads fail: toolkit-store-unread-conflict.test.cjs. Real Git against a local bare repository; Git's own faults are faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { git, commitIn, pushes, world, settled, keptSave, done, stopped, fresh } = require('./support/toolkit-store-world.cjs');

const LATE = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
const save = (...files) => ['save', ...files.flatMap(file => ['--path', file]), '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];

test('BREAKS: a look for a half-done merge that failed is no "there is none"', t => {
  const w = world(t);
  commitIn(w.dir, 'archives/c.md', 'ours\n', 'ours');
  w.raceIn('archives/c.md', 'theirs\n')();
  git(w.dir, 'fetch', '--quiet', 'origin');
  git(w.dir, 'merge', '--quiet', '-s', 'ours', '--no-commit', 'origin/main');
  w.write('archives/n.md', 'n\n');
  for (const [label, argv] of [['save', save('archives/n.md')], ['move', move('archives/old', 'archives/older')], ['sync', ['sync']], ['status', ['status']]]) {
    w.hooks.onCall = args => (args.includes('MERGE_HEAD') ? LATE : undefined);
    stopped(w.act(argv), /ran out of time/, label);
    assert.deepEqual(pushes(w.calls), [], label);
  }
  w.hooks.onCall = null;
  assert.equal(w.remoteFile('archives/c.md'), 'theirs\n', 'the store keeps its text');
  stopped(w.act(save('archives/n.md')), /has a half-done merge/, 'asked again');
});

test('a read that ran out of time is said as that, never as a fault of the files', t => {
  const w = world(t);
  w.write('archives/a.md', 'a\n');
  const late = (label, when, argv) => {
    w.hooks.onCall = args => (when(args) ? LATE : undefined);
    const run = w.act(argv);
    w.hooks.onCall = null;
    stopped(run, /ran out of time/, label);
    assert.match(run.result.next, /run the same store command again/, label);
  };
  late('the size of a file', args => args[0] === 'cat-file' && args[1] === '-s', save('archives/a.md'));
  late('the text of a file', args => args[0] === 'cat-file' && args[1] === 'blob', save('archives/a.md'));
  late('the staged change', args => args[0] === 'diff' && args.includes('--quiet'), save('archives/a.md'));
  late('the changes, in status', args => args[0] === 'status', ['status']);
  done(w.act(save('archives/a.md')), 'again');
  // A commit an earlier run kept, with nothing new to save.
  keptSave(w, 'archives/b.md');
  let asked = 0;
  late('the commits still to send', args => args[0] === 'rev-list' && args.includes('--left-right') && (asked += 1) === 2, save('archives/b.md'));
  assert.equal(done(w.act(save('archives/b.md')), 'the kept commit').resumed, 1);
  late('the files already stored', args => args[0] === 'ls-files' && args.includes('-v') && w.calls.some(call => call[0] === 'add'), (w.calls.length = 0, save('archives/b.md')));
  assert.equal(done(w.act(save('archives/b.md')), 'already stored').already_stored, true);
});

test('BREAKS: a first look at the checkout that failed is never said to be a fault of the checkout', t => {
  const w = world(t);
  const tip = w.remoteTip();
  w.write('archives/a.md', 'a\n');
  const looks = [
    ['its top folder', args => args.includes('--show-toplevel')],
    ['where it fetches from', args => args[1] === 'get-url' && !args.includes('--push')],
    ['where it pushes to', args => args[1] === 'get-url' && args.includes('--push')],
    ['its config', args => args[0] === 'config' && args.includes('--list')],
    ['whether it is a full clone', args => args.includes('--is-shallow-repository')],
    ['its branch', args => args[0] === 'symbolic-ref'],
  ];
  for (const [label, when] of looks) {
    w.hooks.onCall = args => (when(args) ? LATE : undefined);
    const late = w.act(save('archives/a.md'));
    stopped(late, /ran out of time/, label);
    assert.match(late.result.next, /run the same store command again/, label);
    // A Git that died without a word.
    w.hooks.onCall = args => (when(args) ? { status: 3221225794, stdout: '', stderr: '' } : undefined);
    const died = w.act(save('archives/a.md'));
    stopped(died, /could not be read: Git gave no reason/, label);
    assert.match(died.result.next, /run the same store command again/, label);
  }
  w.hooks.onCall = null;
  assert.equal(w.remoteTip(), tip);
  done(w.act(save('archives/a.md')), 'again');
});

test('BREAKS: a move says done only when every file of the folder is in the store', t => {
  const w = world(t);
  w.write('archives/old/new.md', 'not saved yet\n');
  stopped(w.act(move('archives/old', 'archives/b')), /archives\/old\/new\.md/, 'a file that was never saved');
  assert.ok(w.remoteHas('archives/old/kept.md') && !w.remoteHas('archives/b/kept.md'), 'nothing moved');
  done(w.act(save('archives/old')), 'the save the line names');
  done(w.act(move('archives/old', 'archives/b')), 'then the move');
  assert.equal(w.remoteFile('archives/b/new.md'), 'not saved yet\n');
  // Run again it is moved already, and another file at the old name is named as left there.
  assert.equal(done(w.act(move('archives/old', 'archives/b')), 'again').already_moved, true);
  w.write('archives/old/later.md', 'a later report\n');
  const later = done(w.act(move('archives/old', 'archives/b')), 'a new file at the old name');
  assert.deepEqual([later.already_moved, later.left_out], [true, ['archives/old/later.md']]);
  // A file Git is told to ignore was never in the store: the move goes on and names it.
  w.write('archives/c/kept.md', 'c\n');
  done(w.act(save('archives/c')), 'saved');
  fs.appendFileSync(path.join(w.dir, '.git', 'info', 'exclude'), '*.tmp\n');
  w.write('archives/c/x.tmp', 'junk\n');
  assert.deepEqual(done(w.act(move('archives/c', 'archives/d')), 'junk beside it').left_out, ['archives/c/x.tmp']);
});

test('BREAKS: a save says done only when each path it was given was saved as it is written', t => {
  const w = world(t);
  // An empty folder beside a real path holds no text, so it stops nothing.
  fs.mkdirSync(path.join(w.dir, 'archives', 'empty', 'in'), { recursive: true });
  w.write('archives/n.md', 'one\n');
  done(w.act(save('archives/n.md', 'archives/empty')), 'an empty folder beside it');
  w.write('archives/n.md', 'two\n');
  w.write('archives/m.md', 'm\n');
  const run = w.act(save('archives/m.md', 'archives/N.md'));
  // Where letter case counts there is no such file; where it does not, Git would skip it without a word.
  stopped(run, /archives\/N\.md/, 'another letter case');
  assert.ok(!w.remoteHas('archives/m.md'), 'nothing was saved');
  done(w.act(save('archives/m.md', 'archives/n.md')), 'as it is written');
  assert.equal(w.remoteFile('archives/n.md'), 'two\n');
});

test('BREAKS: a file with a Git LFS rule beside it is stored as its text, never as a pointer', t => {
  const w = world(t);
  // What installing Git LFS writes, with a stand-in that needs no such program.
  const config = path.join(w.home, '.gitconfig');
  for (const [key, value] of [['filter.lfs.clean', 'echo pointer'], ['filter.lfs.smudge', 'echo text'], ['filter.lfs.required', 'true']]) spawnSync('git', ['config', '--file', config, key, value]);
  w.write('archives/l/.gitattributes', '*.md filter=lfs\n');
  w.write('archives/l/a.md', 'the text\n');
  done(w.act(save('archives/l')), 'saved');
  assert.equal(w.remoteFile('archives/l/a.md'), 'the text\n');
  settled(w);
});
