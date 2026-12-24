'use strict';

// toolkit store, one checkout: store commands take turns, a command stopped half way loses nothing,
// and "already stored" is said only when it is so. Tests named BREAKS hold inputs made to be let
// through by mistake. Real Git against a local bare repository; the clock and the waits are faked,
// except in the last test, which runs real processes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawn } = require('node:child_process');
const { takeLock } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { PLANTED, git, commitIn, pushes, world, settled } = require('./support/toolkit-store-world.cjs');

const MINUTES_5 = 5 * 60 * 1000;
const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'toolkit-store.cjs');
const PROCESS = path.join(__dirname, 'support', 'toolkit-store-process.cjs');
const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);
const lockFile = w => path.join(w.dir, '.git', 'toolkit-store.lock');
// A lock as another run left it: `change` rewrites its record.
function leaveLock(w, change) {
  takeLock(lockFile(w));
  fs.writeFileSync(lockFile(w), JSON.stringify({ ...JSON.parse(fs.readFileSync(lockFile(w), 'utf8')), token: 'another-run', ...change }));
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
    assert.match(run.result.stopped, /^ran out of time waiting for another store command in this checkout \(it started \d+ min ago\); nothing was changed\.$/, argv[0]);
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
  const held = [
    ['a live process', { pid: process.pid }],
    ['a live process that started long ago by a clock since changed', { pid: process.pid, at: '2020-01-01T00:00:00.000Z' }],
    ['a run on another computer that shares the folder', { pid: 2 ** 30, host: 'another-computer' }],
  ];
  for (const [label, change] of held) {
    leaveLock(w, change);
    assert.match(save(w, 'archives/a.md').result.stopped, /^ran out of time waiting for another store command/, label);
    assert.equal(JSON.parse(fs.readFileSync(lockFile(w), 'utf8')).token, 'another-run', `${label}: its lock is left alone`);
    fs.rmSync(lockFile(w));
  }
  assert.deepEqual(pushes(w.calls), []);
  leaveLock(w, { pid: 2 ** 30 });
  assert.equal(save(w, 'archives/a.md').code, 0, 'a command that has ended');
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

test('BREAKS: staged work goes into a save only when all of it is what the save names, and is checked like the rest', t => {
  const w = world(t);
  const tip = w.remoteTip();
  const rows = [
    ['a sibling whose name starts the same', () => { w.write('archives/half-other.md', 'other\n'); git(w.dir, 'add', 'archives/half-other.md'); }, /already has staged changes/],
    ['the save\'s own file and another one', () => { w.write('archives/half/a.md', 'a\n'); w.write('archives/second.md', 'b\n'); git(w.dir, 'add', 'archives'); }, /already has staged changes/],
    ['a file staged as moved in from outside', () => { fs.mkdirSync(path.join(w.dir, 'archives', 'half'), { recursive: true }); git(w.dir, 'mv', 'loose.json', 'archives/half/loose.json'); }, /already has staged changes/],
    ['a deletion inside the named folder', () => { git(w.dir, 'rm', '--quiet', 'archives/old/kept.md'); }, /archives\/old\/kept\.md would be deleted/, 'archives/old'],
    ['a secret staged in the named folder', () => { w.write('archives/half/a.md', `key ${PLANTED}\n`); git(w.dir, 'add', 'archives/half'); }, /secret scan found 1 match/],
    ['a staged change that could not be read', () => { w.write('archives/half/a.md', 'a\n'); git(w.dir, 'add', 'archives/half'); w.hooks.onCall = args => (args[0] === 'diff' && args.includes('--no-renames') ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, /the staged change could not be read/],
  ];
  for (const [label, stage, said, named = 'archives/half'] of rows) {
    stage();
    w.write(`${named}/new.md`, 'new\n');
    const run = save(w, named);
    assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`);
    assert.match(run.result.stopped, said, label);
    w.hooks.onCall = null;
    git(w.dir, 'reset', '--quiet', '--hard', 'origin/main');
    git(w.dir, 'clean', '-fdq');
  }
  assert.equal(w.remoteTip(), tip, 'nothing reached the store');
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

test('BREAKS: a save says its files are already stored only when the store holds each exactly as it is here', t => {
  const w = world(t);
  w.write('archives/done/a.md', 'a\n');
  const first = save(w, 'archives/done');
  assert.equal(first.code, 0);
  w.calls.length = 0;
  const again = save(w, 'archives/done');
  assert.equal(again.code, 0, JSON.stringify(again.result));
  assert.equal(again.result.already_stored, true);
  assert.equal(again.result.commit, first.result.commit);
  assert.deepEqual(pushes(w.calls), []);

  fs.mkdirSync(path.join(w.dir, 'archives', 'empty'));
  fs.appendFileSync(path.join(w.dir, '.git', 'info', 'exclude'), '*.skipped\n');
  const file = path.join(w.dir, 'archives', 'done', 'a.md');
  const rows = [
    ['an empty folder', () => {}, () => {}, ['archives/empty']],
    ['one path stored and an empty one beside it', () => {}, () => {}, ['archives/done', 'archives/empty']],
    ['a file Git ignores beside the stored one', () => w.write('archives/done/b.skipped', 'b\n'), () => fs.rmSync(path.join(w.dir, 'archives', 'done', 'b.skipped'))],
    ['a stored file missing here', () => { fs.renameSync(file, `${file}.away`); fs.renameSync(`${file}.away`, path.join(w.base, 'away')); }, () => fs.renameSync(path.join(w.base, 'away'), file)],
    ['a changed file Git was told not to look at', () => { git(w.dir, 'update-index', '--assume-unchanged', 'archives/done/a.md'); fs.writeFileSync(file, 'changed\n'); }, () => { fs.writeFileSync(file, 'a\n'); git(w.dir, 'update-index', '--no-assume-unchanged', 'archives/done/a.md'); }],
    ['a list that could not be read', () => { w.hooks.onCall = args => (args[0] === 'ls-files' && args.includes('--others') ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, () => { w.hooks.onCall = null; }],
  ];
  for (const [label, arrange, undo, named = ['archives/done']] of rows) {
    arrange();
    const run = w.act(['save', ...named.flatMap(name => ['--path', name]), '--message', 'm']);
    undo();
    assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`);
    assert.match(run.result.stopped, /nothing would change in the store/, label);
  }
});

test('BREAKS: a kept commit is refused whatever moved in the store since, and clean content does not vouch for what is around it', t => {
  const w = world(t);
  w.write('archives/clean.md', 'clean\n');
  assert.equal(save(w, 'archives/clean.md').code, 0);
  const rows = [
    ['a merge made by hand that drops a file', () => {
      w.raceIn('archives/by-hand.md')();
      commitIn(w.dir, 'archives/mine.md', 'mine\n', 'mine');
      git(w.dir, 'fetch', '--quiet', 'origin');
      git(w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main');
      git(w.dir, 'rm', '--quiet', '-f', 'archives/old/kept.md');
      git(w.dir, 'commit', '--quiet', '-m', 'merge');
    }, /archives\/old\/kept\.md would be deleted or changed away/],
    ['a deletion of a file the store changed meanwhile', () => {
      git(w.dir, 'rm', '--quiet', 'archives/clean.md'); git(w.dir, 'commit', '--quiet', '-m', 'drop');
      w.raceIn('archives/clean.md', 'clean, and more\n')();
    }, /archives\/clean\.md would be deleted or changed away/],
    ['clean content copied outside the store folders', () => commitIn(w.dir, 'copy.md', 'clean\n', 'copy'), /copy\.md is outside the store folders/],
    ['clean content under a message that holds a secret', () => commitIn(w.dir, 'archives/again.md', 'clean\n', `again ${PLANTED}`), /message:1 \(github-token\)/],
    ['a commit list that could not be read', () => { commitIn(w.dir, 'archives/b.md', 'b\n', 'b'); w.hooks.onCall = args => (args[0] === 'cat-file' && args[1].startsWith('--batch-check') ? { status: 0, stdout: `${'0'.repeat(40)} missing\n`, stderr: '' } : undefined); }, /could not be read, so they were not checked/],
  ];
  for (const [label, arrange, said] of rows) {
    arrange();
    w.raceIn(`archives/moved-${rows.findIndex(row => row[0] === label)}.md`)();
    const tip = w.remoteTip();
    w.calls.length = 0;
    w.write('archives/new.md', `${label}\n`);
    const run = save(w, 'archives/new.md');
    assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`);
    assert.match(run.result.stopped, said, label);
    assert.deepEqual(pushes(w.calls), [], label);
    assert.equal(w.remoteTip(), tip, label);
    w.hooks.onCall = null;
    git(w.dir, 'reset', '--quiet', '--hard', 'origin/main');
  }
});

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
  assert.match(failed.result.next, /Git is 2\.38 or newer/);
  assert.equal(pushes(w.calls).length, 1, 'only the push that lost');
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
