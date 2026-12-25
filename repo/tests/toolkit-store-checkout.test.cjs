'use strict';

// toolkit store, one checkout: store commands take turns, and a command stopped half way loses nothing.
// Real Git against a local bare repository; the clock and the waits are faked, except in the last test,
// which runs real processes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { takeLock } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { git, commitIn, pushes, world, settled } = require('./support/toolkit-store-world.cjs');

const MINUTES_5 = 5 * 60 * 1000;
const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'toolkit-store.cjs');
const PROCESS = path.join(__dirname, 'support', 'toolkit-store-process.cjs');
const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);
const lockFile = w => path.join(w.dir, '.git', 'toolkit-store.lock');
// A lock as another run left it: `change` rewrites its record.
// `days` moves the file's time, as a clock that is wrong or has jumped does.
function leaveLock(w, change, days = 0) {
  takeLock(lockFile(w));
  fs.writeFileSync(lockFile(w), JSON.stringify({ ...JSON.parse(fs.readFileSync(lockFile(w), 'utf8')), token: 'another-run', ...change }));
  const at = new Date(Date.now() + days * 86400000);
  fs.utimesSync(lockFile(w), at, at);
}

test('a store command waits for another one in its checkout, then goes on; out of time, it changes nothing', t => {
  const w = world(t);
  const other = takeLock(lockFile(w));
  w.write('archives/mine.md', 'mine\n');
  for (const argv of [['save', '--path', 'archives/mine.md', '--message', 'm'], ['sync'], ['move', '--from', 'loose.json', '--to', 'archives/loose.json', '--message', 'm'], ['merge-branch', '--branch', 'side', '--message', 'm']]) {
    w.calls.length = 0;
    const start = w.time.now;
    const run = w.act(argv);
    assert.equal(run.code, 1, argv[0]);
    assert.match(run.result.stopped, /^ran out of time waiting for another store command in this checkout; nothing was changed\.$/, argv[0]);
    assert.ok(w.time.now - start <= MINUTES_5 && w.time.now - start > MINUTES_5 - 2000, argv[0]);
    assert.ok(!w.calls.some(([step]) => ['add', 'commit', 'merge', 'mv', 'fetch', 'push'].includes(step)), argv[0]);
  }
  assert.ok(other.owns(), 'the other command keeps its lock');
  assert.equal(w.act(['status']).code, 0, 'a read needs no lock');
  let waited = 0;
  const run = save(w, 'archives/mine.md', { sleep: ms => { w.time.now += ms; waited += 1; if (waited === 3) other.release(); } });
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.equal(waited, 3);
  assert.equal(run.err, 'Toolkit store: another store command is working in this checkout; waiting for it.\n', 'said once');
  assert.ok(!fs.existsSync(lockFile(w)), 'its own lock is removed at the end');
});

test('BREAKS: a lock is taken over only from a command that has ended', t => {
  const w = world(t);
  w.write('archives/a.md', 'a\n');
  const live = { pid: process.pid };
  const elsewhere = { pid: 2 ** 30, host: 'another-computer' };
  const held = [
    ['a live process', live],
    ['a live process, its lock 400 days old by the clock', live, -400],
    ['a live process, its lock 400 days ahead of the clock', live, 400],
    ['a run on another computer that shares the folder', elsewhere],
    ['a run on another computer, its lock 400 days old by the clock', elsewhere, -400],
    ['a run on another computer, its lock 400 days ahead of the clock', elsewhere, 400],
  ];
  for (const [label, change, days] of held) {
    leaveLock(w, change, days);
    const { stopped, next } = save(w, 'archives/a.md').result;
    assert.match(stopped, change.host ? /^ran out of time waiting for .* started on another computer; nothing was changed\.$/ : /^ran out of time waiting for another store command in this checkout; nothing/, label);
    assert.equal(/remove \.git\/toolkit-store\.lock/.test(next), Boolean(change.host), `${label}: what to remove is said only for another computer`);
    assert.equal(JSON.parse(fs.readFileSync(lockFile(w), 'utf8')).token, 'another-run', `${label}: its lock is left alone`);
    fs.rmSync(lockFile(w));
  }
  assert.deepEqual(pushes(w.calls), []);
  leaveLock(w, { pid: 2 ** 30 });
  assert.equal(save(w, 'archives/a.md').code, 0, 'a command that has ended');
});

test('BREAKS: a save whose lock was taken over stops before its next write, and leaves the new lock alone', t => {
  const w = world(t);
  const tip = w.remoteTip();
  for (const step of ['add', 'commit', 'push']) {
    w.write(`archives/${step}.md`, `${step}\n`);
    w.calls.length = 0;
    // Taken over during the last read before that step; one failed read of the lock is not enough.
    const before = { add: 'rev-list', commit: 'cat-file', push: 'diff-tree' }[step];
    w.hooks.onCall = args => { if (args[0] === before) leaveLock(w, { pid: process.pid }); };
    const run = save(w, `archives/${step}.md`);
    w.hooks.onCall = null;
    assert.match(run.result?.stopped || '', /^another store command took over this checkout while this one was held up; this one changed nothing more\.$/, step);
    assert.ok(!w.calls.some(([word]) => word === step), `no ${step}`);
    assert.equal(JSON.parse(fs.readFileSync(lockFile(w), 'utf8')).token, 'another-run', step);
    fs.rmSync(lockFile(w));
    git(w.dir, 'reset', '--quiet');
  }
  assert.equal(w.remoteTip(), tip);
  // A lock that cannot be read for a moment is read again.
  const away = `${lockFile(w)}.away`;
  w.hooks.onCall = ([word]) => { if (word === 'rev-list' && !w.waits.length) fs.renameSync(lockFile(w), away); };
  const run = save(w, 'archives/push.md', { sleep: ms => { w.time.now += ms; w.waits.push(ms); if (fs.existsSync(away)) fs.renameSync(away, lockFile(w)); } });
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.ok(w.remoteHas('archives/push.md'));
});

test('a save stopped half way loses nothing: the same save run again takes its lock over and lands', t => {
  const w = world(t);
  // Stopped after staging and before the commit, its lock left behind by a process that has ended.
  w.write('archives/half/a.md', 'a\n');
  git(w.dir, 'add', 'archives/half/a.md');
  leaveLock(w, { pid: 2 ** 30 });
  const run = save(w, 'archives/half');
  assert.equal(run.code, 0, JSON.stringify(run.result));
  assert.deepEqual(w.waits, [], 'an ended command\'s lock is not waited for');
  assert.ok(w.remoteHas('archives/half/a.md'));
  settled(w);
});

test('an index lock a stopped Git left is named, not taken for a missing file', t => {
  const w = world(t);
  w.write('archives/a.md', 'a\n');
  fs.writeFileSync(path.join(w.dir, '.git', 'index.lock'), '');
  const run = save(w, 'archives/a.md');
  assert.match(run.result.stopped, /left its index\.lock file there/);
  fs.rmSync(path.join(w.dir, '.git', 'index.lock'));
  assert.equal(save(w, 'archives/a.md').code, 0);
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

// Real processes: two saves start together in one checkout while a third writer uses its own clone.
test('two saves from one checkout at the same moment both land, each commit with its own file only', async t => {
  const w = world(t);
  const start = (dir, file) => new Promise(resolve => {
    const settings = JSON.stringify({ script: SCRIPT, remote: w.remote, home: w.home, delays: { fetch: 50, push: 50 } });
    const child = spawn(process.execPath, [PROCESS, settings, 'save', '--store', dir, '--path', file, '--message', `save ${file}`, '--json'], { cwd: w.base });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', code => resolve({ code, out }));
  });
  w.write('archives/one.md', 'one\n');
  w.write('archives/two.md', 'two\n');
  commitIn(w.other, 'archives/three.md', 'three\n', 'three');
  const runs = await Promise.all([start(w.dir, 'archives/one.md'), start(w.dir, 'archives/two.md'), start(w.other, 'archives/three.md')]);
  for (const run of runs) assert.equal(run.code, 0, run.out);
  for (const name of ['one', 'two', 'three']) assert.ok(w.remoteHas(`archives/${name}.md`), name);
  const inStore = (...args) => git(w.base, '--git-dir', w.remote, ...args);
  for (const name of ['one', 'two']) assert.equal(inStore('log', '--no-merges', '--name-only', '--format=', `--grep=^save archives/${name}.md$`, 'main'), `archives/${name}.md`);
  settled(w);
});
