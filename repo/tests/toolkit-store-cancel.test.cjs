'use strict';

// toolkit store, `sync` cancels a half-done merge while somebody else works in the checkout. Each row gives the right
// answer; where `sync` stops, what it prints is done, and no text may be gone behind it. `before` says what `sync` did
// with it until these checks came: 'same' answer, 'lost' (a text was gone, at once or behind the step it printed) or
// 'less' (it did not say what it left). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { git, merging, theirs } = require('./support/toolkit-store-world.cjs');
const { read, staged, DIED, LATE, held, ask } = require('./support/toolkit-store-rows.cjs');

const LINES = one => `${one}\nb\nc\n`;
const SOLVED = LINES('SOLVED');
const BOTH = R => `${R}/both file.md`;
// A half-done merge: both sides changed one file, and we took away one they changed (`gone.md`). It also brings a new
// file and changes one. `write` comes in the instant before Git's own cancel, `end` gives what that cancel answers.
const half = (w, R, write = () => {}, end = () => undefined) => {
  held(w, { [BOTH(R)]: LINES('a'), [`${R}/gone.md`]: LINES('g'), [`${R}/other.md`]: 'other\n', [`${R}/changed.md`]: 'one\n' });
  theirs(w, r => { r.put(BOTH(R), LINES('THEIRS')); r.put(`${R}/gone.md`, LINES('G')); r.put(`${R}/came.md`, 'came\n'); r.put(`${R}/changed.md`, 'two\n'); });
  w.write(BOTH(R), LINES('OURS')); git(w.dir, 'rm', '--quiet', `${R}/gone.md`); git(w.dir, 'commit', '--quiet', '-am', 'ours');
  git(w.dir, 'fetch', '--quiet', 'origin');
  spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
  assert.ok(merging(w));
  w.hooks.onCall = args => { if (args[0] !== 'merge' || !args.includes('--abort')) return undefined; w.hooks.onCall = null; write(); return end(); };
  return ['sync'];
};
const text = (w, file) => { const now = read(w, file); return now === null ? null : now.replace(/\r/g, ''); };
const back = (w, R, both = LINES('OURS')) => !merging(w) && text(w, BOTH(R)) === both && read(w, `${R}/came.md`) === null && text(w, `${R}/changed.md`) === 'one\n';
const stage = (w, file, now) => { w.write(file, now); git(w.dir, 'add', '--', file); };
// The step a stop for staged files prints, and then the same command.
const unstage = w => { for (const file of new Set(git(w.dir, 'diff', '--cached', '--name-only', '--no-renames', '-z').split('\0').filter(Boolean))) { try { git(w.dir, 'restore', '--staged', '--', file); } catch (error) { assert.match(error.message, /is unmerged/); git(w.dir, 'rm', '--quiet', '--cached', '--', file); } } return w.act(['sync']).code === 0 && staged(w) === ''; };
const STAGED = /^the store checkout already has staged changes: /;
const HALF = /^the half-done merge was cancelled, and its files are still staged: /;
const lock = w => path.join(w.dir, '.git', 'index.lock');
const says = run => /run (?:sync|the same store command) again.* When it stops for staged files, .*git show :<file>/.test(run.result.next);

test('a text that somebody stages as a half-done merge is cancelled is on the disk, also behind the step sync prints', t => {
  ask(t, [
    ['staged', 'the conflict, solved', 'lost', (w, R) => half(w, R, () => stage(w, BOTH(R), SOLVED)), STAGED, (w, R) => back(w, R, SOLVED) && unstage(w) && back(w, R, SOLVED)],
    ['staged', 'the conflict over a file we took away, solved with a text', 'lost', (w, R) => half(w, R, () => stage(w, `${R}/gone.md`, SOLVED)), STAGED, (w, R) => back(w, R) && text(w, `${R}/gone.md`) === SOLVED && unstage(w) && text(w, `${R}/gone.md`) === SOLVED],
    ['staged', 'both conflicts, and a new file', 'lost', (w, R) => half(w, R, () => { stage(w, BOTH(R), SOLVED); stage(w, `${R}/gone.md`, SOLVED); stage(w, `${R}/new.md`, 'new\n'); }), STAGED, (w, R) => unstage(w) && back(w, R, SOLVED) && text(w, `${R}/gone.md`) === SOLVED && text(w, `${R}/new.md`) === 'new\n'],
    ['staged', 'the conflict, solved by taking the file away', 'less', (w, R) => half(w, R, () => git(w.dir, 'rm', '--quiet', '--', BOTH(R))), STAGED, (w, R) => unstage(w) && back(w, R)],
    ['staged', 'the conflict, solved, and written once more behind the cancel', 'less', (w, R) => half(w, R, () => { stage(w, BOTH(R), SOLVED); w.hooks.onCall = ([step]) => { if (step === 'diff') { w.hooks.onCall = null; w.write(BOTH(R), LINES('NEWER')); } return undefined; }; }), STAGED, (w, R) => back(w, R, LINES('NEWER')) && unstage(w) && back(w, R, LINES('NEWER'))],
    ['staged', 'another text for a file the merge changed', 'lost', (w, R) => half(w, R, () => stage(w, `${R}/changed.md`, 'mine\n')), /./, (w, R) => text(w, `${R}/changed.md`) === 'mine\n'],
    ['staged', 'another text for the file the merge brought', 'lost', (w, R) => half(w, R, () => stage(w, `${R}/came.md`, 'mine\n')), /./, (w, R) => text(w, `${R}/came.md`) === 'mine\n'],
    ['staged', 'a file the merge does not touch', 'lost', (w, R) => half(w, R, () => stage(w, `${R}/other.md`, 'mine\n')), STAGED, (w, R) => back(w, R) && unstage(w) && text(w, `${R}/other.md`) === 'mine\n'],
    ['staged', 'the solved text cannot be written, then the step it prints', 'lost', (w, R) => half(w, R, () => { stage(w, BOTH(R), SOLVED); w.hooks.onCall = ([step]) => (step === 'checkout' ? DIED : undefined); }), HALF, (w, R, same, tip, run) => says(run) && `${git(w.dir, 'show', `:${BOTH(R)}`)}\n` === SOLVED && unstage(w) && back(w, R)],
    ['staged', 'nobody writes', 'same', (w, R) => half(w, R), 'done', (w, R) => back(w, R) && staged(w) === ''],
  ]);
});

test('a cancel that Git or the clock stops half way changed nothing, or says what is left and how to go on', t => {
  // The cancel is finished, on the index it was given, and the clock runs out as it ends; or it wrote the files and was
  // ended before Git forgot the merge.
  const late = w => { const copy = path.join(w.base, 'copy-index'); fs.copyFileSync(path.join(w.dir, '.git', 'index'), copy); spawnSync('git', ['-C', w.dir, 'merge', '--abort'], { env: { ...process.env, GIT_INDEX_FILE: copy } }); return LATE; };
  const cut = w => { const file = path.join(w.dir, '.git', 'MERGE_HEAD'); const head = fs.readFileSync(file); late(w); fs.writeFileSync(file, head); return LATE; };
  ask(t, [
    ['stopped', 'another Git holds the index: nothing changes, and the same command lands later', 'same', (w, R) => { const argv = half(w, R); fs.writeFileSync(lock(w), ''); return argv; }, /^another Git program is working in the store checkout/, (w, R) => { const stays = merging(w); fs.rmSync(lock(w)); return stays && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''; }],
    ['stopped', 'it takes the index in the instant of the cancel', 'less', (w, R) => half(w, R, () => fs.writeFileSync(lock(w), '')), HALF, (w, R, same, tip, run) => { fs.rmSync(lock(w)); return says(run) && /remove \.git\/index\.lock/.test(run.result.next) && back(w, R) && unstage(w) && back(w, R); }],
    ['stopped', 'and somebody solved and staged the conflict', 'less', (w, R) => half(w, R, () => { stage(w, BOTH(R), SOLVED); fs.writeFileSync(lock(w), ''); }), HALF, (w, R, same, tip, run) => { fs.rmSync(lock(w)); return says(run) && `${git(w.dir, 'show', `:${BOTH(R)}`)}\n` === SOLVED && unstage(w) && back(w, R); }],
    ['stopped', 'the time runs out behind the cancel', 'less', (w, R) => half(w, R, () => { w.hooks.onCall = ([step]) => (step === 'update-index' ? LATE : undefined); }), HALF, (w, R, same, tip, run) => says(run) && back(w, R) && unstage(w) && back(w, R)],
    ['stopped', 'the time runs out as the cancel ends', 'less', (w, R) => half(w, R, () => {}, () => late(w)), 'done', (w, R) => back(w, R) && staged(w) === ''],
    ['stopped', 'the same as somebody solved and staged the conflict: that is named', 'less', (w, R) => half(w, R, () => stage(w, BOTH(R), SOLVED), () => late(w)), STAGED, (w, R) => back(w, R, SOLVED) && unstage(w) && back(w, R, SOLVED)],
    ['stopped', 'the time runs out in the middle of the cancel, then each step it prints', 'less', (w, R) => half(w, R, () => {}, () => cut(w)), /^git merge ran out of time/, (w, R) => { const next = w.act(['sync']); if (!/git merge --abort \(or git merge --quit when Git refuses that\), then run sync again\.$/.test(next.result.next)) return false; if (spawnSync('git', ['-C', w.dir, 'merge', '--abort']).status !== 0) git(w.dir, 'merge', '--quit'); return STAGED.test(w.act(['sync']).result.stopped) && unstage(w) && back(w, R); }],
    ['stopped', 'somebody cancels it first', 'same', (w, R) => half(w, R, () => git(w.dir, 'merge', '--abort')), /^the half-done merge could not be cancelled: Git said: /, (w, R) => back(w, R) && staged(w) === '' && w.act(['sync']).code === 0],
    ['stopped', 'the time runs out before the cancel did anything', 'same', (w, R) => half(w, R, () => {}, () => LATE), /^git merge ran out of time/, (w, R) => merging(w) && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''],
  ]);
});
