'use strict';

// toolkit store sync, a half-done merge somebody left in the checkout: it is cancelled only when all that is there came
// from the merge itself. Real Git against a local bare repository; an old Git's answer is faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { git, commitIn, world, merging, done, stopped } = require('./support/toolkit-store-world.cjs');

const THEIRS = 'evidence/their/report.md';
const read = (w, file) => fs.readFileSync(path.join(w.dir, file), 'utf8').replace(/\r\n/g, '\n');
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };

// The checkout and the branches as the store has them, with nothing of an earlier row in the way.
function fresh(w) {
  w.hooks.onCall = null;
  spawnSync('git', ['-C', w.dir, 'merge', '--abort']);
  git(w.dir, 'fetch', '--quiet', 'origin');
  git(w.dir, 'checkout', '--quiet', '--force', '-B', 'main', 'origin/main');
  git(w.dir, 'clean', '-fdq');
}

function branchWith(w, name, files) {
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'checkout', '--quiet', '-B', name, 'origin/main');
  for (const [file, text] of Object.entries(files)) commitIn(w.other, file, text, name);
  git(w.other, 'push', '--quiet', '--force', 'origin', name);
  git(w.other, 'checkout', '--quiet', '-B', 'main', 'origin/main');
}

test('BREAKS: sync cancels a half-done merge only when nobody\'s work is in it, and its Next line loses nothing', t => {
  const w = world(t);
  commitIn(w.other, 'archives/both.md', 'one\ntwo\nthree\n', 'both');
  commitIn(w.other, 'archives/gone.md', 'gone\n', 'gone');
  git(w.other, 'push', '--quiet', 'origin', 'main');
  branchWith(w, 'clean', { 'archives/clean.md': 'clean\n' });
  branchWith(w, 'clash', { 'archives/both.md': 'one\nTHEIRS\nthree\n', 'archives/clean.md': 'clean\n', 'archives/gone.md': 'changed\n' });
  const open = branch => {
    fresh(w);
    if (branch === 'clash') { commitIn(w.dir, 'archives/both.md', 'one\nOURS\nthree\n', 'ours'); git(w.dir, 'rm', '--quiet', 'archives/gone.md'); git(w.dir, 'commit', '--quiet', '-m', 'gone here'); }
    git(w.dir, 'fetch', '--quiet', 'origin', branch);
    spawnSync('git', ['-C', w.dir, 'merge', '--no-ff', '--no-commit', '--quiet', 'FETCH_HEAD']);
    assert.ok(merging(w), branch);
  };
  const held = [
    ['clean', 'a report staged beside it', () => stage(w, THEIRS, 'theirs\n'), THEIRS],
    ['clean', 'an edit of another file, staged', () => stage(w, 'archives/old/kept.md', 'edited\n'), 'archives/old/kept.md'],
    ['clean', 'an edit of a merged file, staged', () => stage(w, 'archives/clean.md', 'mended\n'), 'archives/clean.md'],
    ['clash', 'a report staged beside it', () => stage(w, THEIRS, 'theirs\n'), THEIRS],
    ['clash', 'a conflict solved and staged', () => stage(w, 'archives/both.md', 'one\nSOLVED\nthree\n'), 'archives/both.md'],
    ['clash', 'a conflict solved and not staged', () => w.write('archives/both.md', 'one\nSOLVED\nthree\n'), 'archives/both.md'],
    ['clash', 'a conflict half solved', () => w.write('archives/both.md', read(w, 'archives/both.md').replace('OURS', 'OURS, and more')), 'archives/both.md'],
    ['clash', 'a note on the marker line of our side', () => w.write('archives/both.md', read(w, 'archives/both.md').replace(/^<{7} .*$/m, '$& NOTE: keep theirs')), 'archives/both.md'],
    ['clash', 'a note on the marker line of their side', () => w.write('archives/both.md', read(w, 'archives/both.md').replace(/^>{7} .*$/m, '$& NOTE: keep theirs')), 'archives/both.md'],
    ['clash', 'one word in place of their name', () => w.write('archives/both.md', read(w, 'archives/both.md').replace(/^>{7} .*$/m, '>>>>>>> keep-theirs')), 'archives/both.md'],
    ['clash', 'the name of another commit in place of theirs', () => w.write('archives/both.md', read(w, 'archives/both.md').replace(/^>{7} .*$/m, '>>>>>>> HEAD')), 'archives/both.md'],
    ['clash', 'a line under the last marker', () => w.write('archives/both.md', read(w, 'archives/both.md') + 'NOTE\n'), 'archives/both.md'],
    ['clash', 'a file one side deleted, changed since', () => w.write('archives/gone.md', 'mended\n'), 'archives/gone.md'],
  ];
  for (const [branch, label, write, file] of held) {
    open(branch);
    write();
    const text = read(w, file);
    const run = w.act(['sync']);
    stopped(run, new RegExp(`^the half-done merge also holds work that is not the merge's own, so it was left as it is: ${file.replaceAll('.', '\\.')}\\.$`), label);
    assert.ok(merging(w), `${label}: the merge is left`);
    assert.equal(read(w, file), text, label);
    assert.equal(run.result.next, 'copy the files you still need out of the store checkout, cancel the merge there with git merge --abort (or git merge --quit when Git refuses that), then run sync again.', label);
  }
  // The step it names, done.
  const aside = path.join(w.base, 'aside.md');
  fs.copyFileSync(path.join(w.dir, 'archives', 'gone.md'), aside);
  git(w.dir, 'merge', '--abort');
  done(w.act(['sync']), 'sync, once the file is copied out');
  assert.equal(fs.readFileSync(aside, 'utf8'), 'mended\n');
  // What cannot be told apart is left too.
  open('clean');
  w.hooks.onCall = args => (args[0] === 'merge-tree' ? { status: 129, stdout: '', stderr: 'usage: git merge-tree\n' } : undefined);
  const old = w.act(['sync']);
  stopped(old, /^the half-done merge could not be told from other work, so it was left as it is: this Git is too old for it\.$/, 'an old Git');
  assert.match(old.result.next, /2\.38 or newer, then run sync again\.$/);
  w.hooks.onCall = null;
  assert.ok(merging(w));
  // A merge of a branch by its name, which has moved on since, is still only the merge.
  for (const style of ['merge', 'diff3']) {
    fresh(w);
    commitIn(w.dir, 'archives/both.md', 'one\nOURS\nthree\n', 'ours');
    git(w.dir, 'fetch', '--quiet', 'origin', '+refs/heads/clash:refs/remotes/origin/clash');
    fs.writeFileSync(path.join(w.home, '.gitconfig'), '[merge]\n\tconflictStyle = ' + style + '\n');
    spawnSync('git', ['-C', w.dir, '-c', 'merge.conflictStyle=' + style, 'merge', '--quiet', 'origin/clash']);
    assert.match(read(w, 'archives/both.md'), /^>{7} origin\/clash$/m, style);
    git(w.other, 'checkout', '--quiet', 'clash'); commitIn(w.other, 'archives/on.md', style + '\n', 'on'); git(w.other, 'push', '--quiet', 'origin', 'clash'); git(w.other, 'checkout', '--quiet', 'main');
    git(w.dir, 'fetch', '--quiet', 'origin', '+refs/heads/clash:refs/remotes/origin/clash');
    assert.equal(done(w.act(['sync']), style).cancelled_merge, true, style);
    fs.rmSync(path.join(w.home, '.gitconfig'));
  }
  // A merge with nothing else in it goes, whatever is only beside it, and so does one with its conflicts untouched.
  for (const branch of ['clean', 'clash']) {
    open(branch);
    w.write(THEIRS, 'not staged\n');
    if (branch === 'clash') w.write('archives/both.md', read(w, 'archives/both.md').replace(/\n/g, '\r\n'));
    const run = w.act(['sync']);
    done(run, branch);
    assert.equal(run.result.cancelled_merge, true, branch);
    assert.ok(!merging(w), branch);
    assert.equal(read(w, THEIRS), 'not staged\n', branch);
  }
});
