'use strict';

// toolkit store, the names a step's answer gives for texts that are not at their own path: `conflicts` and
// `kept_ours` for a copy beside the store's, `moved` and `now_at` for a file the store had moved. A later step says
// what an earlier one could not. The rule and the kinds of conflict: toolkit-store-every-text.test.cjs. Real Git
// against a local bare repository.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { git, world, settled, done, stopped, fresh, keptSave, theirs } = require('./support/toolkit-store-world.cjs');

const SEVEN = 'a\nb\nc\nd\ne\nf\ng\n';
const OURS = SEVEN.replace('d', 'OURS');
const THEIRS = SEVEN.replace('d', 'THEIRS');
const save = file => ['save', '--path', file, '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];

test('a text that is already where the answer says is not kept a second time', t => {
  const w = world(t);
  theirs(w, r => r.put('archives/s/x.md', SEVEN));
  fresh(w);
  w.write('archives/s/x.md', OURS);
  w.hooks.racePushes = [() => theirs(w, r => r.mv('archives/s/x.md', 'archives/s/t.md'))];
  const result = done(w.act(save('archives/s/x.md')), 'moved by them');
  assert.deepEqual([result.moved, result.now_at, result.conflicts, result.kept_ours], [['archives/s/x.md'], ['archives/s/t.md'], undefined, undefined]);
  // A plain race names nothing.
  w.write('archives/s/n.md', 'n\n');
  w.hooks.racePushes = [w.raceIn('archives/s/other.md')];
  const plain = done(w.act(save('archives/s/n.md')), 'a plain race');
  assert.deepEqual(['moved', 'now_at', 'conflicts', 'kept_ours'].filter(key => key in plain), []);
});

test('a kept commit of ours is named the same way when a later step sends it', t => {
  const w = world(t);
  theirs(w, r => r.put('archives/k/x.md', SEVEN));
  fresh(w);
  keptSave(w, 'archives/k/x.md', OURS);
  theirs(w, r => { r.mv('archives/k/x.md', 'archives/k/t.md'); r.put('archives/k/t.md', THEIRS); });
  w.write('archives/k/n.md', 'n\n');
  const result = done(w.act(save('archives/k/n.md')), 'the later save');
  assert.deepEqual(result.conflicts, ['archives/k/x.md']);
  assert.equal(w.remoteFile(result.kept_ours[0]), OURS);
  assert.equal(w.remoteFile('archives/k/t.md'), THEIRS);
  settled(w);
});

test('BREAKS: a step that stopped after its merge landed still says where our text is, when it or sync runs again', t => {
  const w = world(t);
  // [label, the step, the command that runs next, what our name must lead to]
  const rows = [
    ['save', () => { w.write('archives/a.md', 'ours\n'); return save('archives/a.md'); }, null, 'archives/a.md', 'ours\n'],
    ['save, then sync', () => { w.write('archives/b.md', 'ours\n'); return save('archives/b.md'); }, ['sync'], 'archives/b.md', 'ours\n'],
    ['move', () => move('archives/old/kept.md', 'archives/c.md'), null, 'archives/c.md', 'kept\n'],
  ];
  for (const [label, make, next, file, text] of rows) {
    fresh(w);
    const argv = make();
    w.hooks.racePushes = [() => theirs(w, r => r.put(file, 'theirs\n'))];
    let sent = 0;
    // The read-back never gets an answer.
    w.hooks.onCall = ([step]) => { if (step === 'push') sent += 1; return step === 'ls-remote' && sent > 1 ? { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } } : undefined; };
    stopped(w.act(argv), /was sent and the store took it; only the check afterwards did not finish/, label);
    w.hooks.onCall = null;
    const again = done(w.act(next || argv), label);
    assert.deepEqual(again.conflicts, [file], `${label}: ${JSON.stringify(again)}`);
    assert.equal(w.remoteFile(again.kept_ours[0]), text, label);
    assert.equal(w.remoteFile(file), 'theirs\n', label);
    const quiet = done(w.act(['sync']), label);
    assert.ok(!('conflicts' in quiet), `${label}: said once`);
  }
});

test('BREAKS: a step that finds where an earlier run put a text, and then stops, does not lose it', t => {
  const w = world(t);
  const LATE = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
  // [label, the Git step that fails after the store was read, whether the stop itself has to name the copy]
  const rows = [
    ['the look for the copy fails', args => args[0] === 'log', false],
    ['a later step fails', args => args[0] === 'ls-files', true],
  ];
  for (const [index, [label, fails, names]] of rows.entries()) {
    fresh(w);
    const file = `archives/a${index}.md`;
    w.write(file, 'ours\n');
    w.hooks.racePushes = [w.raceIn(file, 'theirs\n')];
    let sent = 0;
    w.hooks.onCall = ([step]) => { if (step === 'push') sent += 1; return step === 'ls-remote' && sent > 1 ? LATE : undefined; };
    stopped(w.act(save(file)), /was sent and the store took it/, label);
    w.hooks.onCall = args => (fails(args) ? LATE : undefined);
    const run = w.act(save(file));
    w.hooks.onCall = null;
    stopped(run, /ran out of time/, label);
    const again = done(w.act(save(file)), label);
    const copy = names ? /(evidence\/store-conflicts\/\S+\.md)/.exec(run.result.stopped)?.[1] : again.kept_ours?.[0];
    assert.equal(w.remoteFile(copy), 'ours\n', `${label}: ${JSON.stringify([run.result, again])}`);
  }
});

test('BREAKS: when an earlier try lands late, the answer names the copy that try made, not the later one', t => {
  const w = world(t);
  w.write('archives/a.md', 'ours\n');
  w.hooks.racePushes = [w.raceIn('archives/a.md', 'theirs\n')];
  const pushed = [];
  w.hooks.onCall = args => {
    if (args[0] !== 'push') return undefined;
    pushed.push(args[4]);
    // The second push gets no answer; a second later, so that its copy has a time of its own, the next try follows.
    if (pushed.length === 2) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100); return { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } }; }
    if (pushed.length === 3) git(w.dir, 'push', '--quiet', 'origin', pushed[1]);
    return undefined;
  };
  const result = done(w.act(save('archives/a.md')), 'the late push');
  assert.equal(pushed.length, 3);
  assert.notEqual(pushed[1], pushed[2]);
  assert.deepEqual(result.conflicts, ['archives/a.md']);
  assert.equal(w.remoteFile(result.kept_ours[0]), 'ours\n', JSON.stringify(result));
});

test('merge-branch names where a file went that the store had moved, also when it is run again', t => {
  const w = world(t);
  theirs(w, r => r.put('archives/m/x.md', SEVEN));
  git(w.other, 'checkout', '--quiet', '-B', 'side');
  fs.writeFileSync(path.join(w.other, 'archives', 'm', 'x.md'), OURS);
  git(w.other, 'commit', '--quiet', '-am', 'side'); git(w.other, 'push', '--quiet', 'origin', 'side');
  theirs(w, r => r.mv('archives/m/x.md', 'archives/m/t.md'));
  fresh(w);
  const argv = ['merge-branch', '--branch', 'side', '--message', 'm'];
  for (const label of ['first', 'again']) {
    const result = done(w.act(argv), label);
    assert.deepEqual([result.moved, result.now_at], [['archives/m/x.md'], ['archives/m/t.md']], label);
    assert.equal(w.remoteFile('archives/m/t.md'), OURS, label);
    assert.equal(Boolean(result.nothing_to_merge), label === 'again');
  }
});
