'use strict';

// toolkit store, content made to be let through by mistake: staged work, files called already stored,
// and kept commits. Real Git against a local bare repository; the clock and the waits are faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { PLANTED, git, commitIn, pushes, world, done, stopped } = require('./support/toolkit-store-world.cjs');

const save = (w, file, extra) => w.act(['save', '--path', file, '--message', `save ${file}`], extra);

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
    ['a file Git ignores beside the stored one', () => w.write('archives/done/b.skipped', 'b\n'), () => fs.rmSync(path.join(w.dir, 'archives', 'done', 'b.skipped')), ['archives/done'], /Git ignores 1 file\(s\) under the named paths, so they would not be saved: archives\/done\/b\.skipped\. Nothing was saved\.$/],
    ['a stored file missing here', () => { fs.renameSync(file, `${file}.away`); fs.renameSync(`${file}.away`, path.join(w.base, 'away')); }, () => fs.renameSync(path.join(w.base, 'away'), file)],
    ['a changed file Git was told not to look at', () => { git(w.dir, 'update-index', '--assume-unchanged', 'archives/done/a.md'); fs.writeFileSync(file, 'changed\n'); }, () => { fs.writeFileSync(file, 'a\n'); git(w.dir, 'update-index', '--no-assume-unchanged', 'archives/done/a.md'); }, ['archives/done'], /^Git was told not to look at 1 file\(s\) under the named paths, .*: archives\/done\/a\.md\. Nothing was saved\.$/],
    ['a list that could not be read', () => { let asked = 0; w.hooks.onCall = args => (args[0] === 'ls-files' && args.includes('--others') && !args.includes('--ignored') && (asked += 1) === 1 ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, () => { w.hooks.onCall = null; }, ['archives/done'], /^the files under the named paths could not be listed: Git said: broken\. Nothing was saved\.$/],
    ['the list of what Git sees at a path that could not be read', () => { let asked = 0; w.hooks.onCall = args => (args[0] === 'ls-files' && args.includes('--others') && !args.includes('--ignored') && (asked += 1) === 2 ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, () => { w.hooks.onCall = null; }, ['archives/done'], /^the files Git sees could not be listed\.$/],
    ['the last list of them that could not be read', () => { let asked = 0; w.hooks.onCall = args => (args[0] === 'ls-files' && args.includes('--others') && !args.includes('--ignored') && (asked += 1) === 3 ? { status: 128, stdout: '', stderr: 'broken' } : undefined); }, () => { w.hooks.onCall = null; }, ['archives/done'], /^the files Git does not track could not be listed\.$/],
  ];
  for (const [label, arrange, undo, named = ['archives/done'], said = /nothing would change in the store/] of rows) {
    arrange();
    const run = w.act(['save', ...named.flatMap(name => ['--path', name]), '--message', 'm']);
    undo();
    assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`);
    assert.match(run.result.stopped, said, label);
  }
  // A commit an earlier run kept lands with a later save, but does not make that one done.
  commitIn(w.dir, 'archives/earlier.md', 'earlier\n', 'kept');
  const beside = save(w, 'archives/empty');
  assert.equal(beside.code, 1, `a kept commit beside an empty folder: ${JSON.stringify(beside.result)}`);
  assert.match(beside.result.stopped, /nothing would change in the store/);
  assert.equal(save(w, 'archives/earlier.md').result.resumed, 1);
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

test('BREAKS: a file Git would leave out of a save stops it by name, and every other file still goes in', t => {
  const w = world(t);
  const tip = w.remoteTip();
  const exclude = path.join(w.dir, '.git', 'info', 'exclude');
  const rows = [
    ['the named file itself', () => { fs.appendFileSync(exclude, '*.log\n'); w.write('archives/run.log', 'log\n'); }, ['archives/run.log'], 'archives/run.log'],
    ['one file beside others, by a rule saved with them', () => { w.write('archives/x/.gitignore', 'out.md\n'); w.write('archives/x/out.md', 'out\n'); w.write('archives/x/in.md', 'in\n'); }, ['archives/x'], 'archives/x/out.md'],
    ['a whole folder', () => { fs.appendFileSync(exclude, 'cache/\n'); w.write('archives/x/cache/deep/a.md', 'a\n'); w.write('archives/x/in.md', 'in\n'); }, ['archives/x'], 'archives/x/cache/deep/a.md'],
    ['a rule from the user\'s own Git settings, on the second path', () => { fs.writeFileSync(path.join(w.home, 'ignore'), '*.tmp\n'); fs.writeFileSync(path.join(w.home, '.gitconfig'), `[core]\n\texcludesFile = ${w.home.replace(/\\/g, '/')}/ignore\n`); w.write('archives/y/a.tmp', 'a\n'); w.write('archives/x/in.md', 'in\n'); }, ['archives/x', 'archives/y'], 'archives/y/a.tmp'],
    ['a rule the store brings with this very run', () => { w.raceIn('archives/x/.gitignore', '*.csv\n')(); w.write('archives/x/t.csv', 't\n'); }, ['archives/x'], 'archives/x/t.csv'],
  ];
  for (const [label, arrange, named, left] of rows) {
    arrange();
    const run = w.act(['save', ...named.flatMap(name => ['--path', name]), '--message', 'm']);
    assert.equal(run.code, 1, `${label}: ${JSON.stringify(run.result)}`);
    assert.equal(run.result.stopped, `Git ignores 1 file(s) under the named paths, so they would not be saved: ${left}. Nothing was saved.`, label);
    assert.equal(git(w.dir, 'diff', '--cached', '--name-only'), '', `${label}: nothing is left staged`);
    assert.deepEqual(pushes(w.calls), [], label);
    fs.writeFileSync(exclude, '');
    fs.rmSync(path.join(w.home, '.gitconfig'), { force: true });
    git(w.dir, 'clean', '-fdxq');
  }
  assert.notEqual(w.remoteTip(), tip, 'only the other writer\'s rule was pushed');
  // Not left out: an ignored file outside the named path, and one the store tracks already.
  w.write('archives/elsewhere/t.csv', 't\n');
  fs.appendFileSync(exclude, 'elsewhere/\nkept.md\n');
  w.write('archives/old/kept.md', 'kept, and changed\n');
  w.write('archives/old/more.md', 'more\n');
  done(save(w, 'archives/old'), 'a tracked file under an ignore rule');
  assert.equal(w.remoteFile('archives/old/kept.md'), 'kept, and changed\n');
  assert.ok(w.remoteHas('archives/old/more.md') && !w.remoteHas('archives/elsewhere/t.csv'));
  // A changed file Git was told not to look at, beside a new one.
  git(w.dir, 'update-index', '--skip-worktree', 'archives/old/kept.md');
  fs.writeFileSync(path.join(w.dir, 'archives', 'old', 'kept.md'), 'changed again\n');
  w.write('archives/old/new.md', 'new\n');
  stopped(save(w, 'archives/old'), /^Git was told not to look at 1 file\(s\) under the named paths, .*: archives\/old\/kept\.md\. Nothing was saved\.$/, 'skip-worktree');
  assert.ok(!w.remoteHas('archives/old/new.md'));
});
