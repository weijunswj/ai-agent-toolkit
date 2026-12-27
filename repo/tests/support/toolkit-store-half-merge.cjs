'use strict';

// A half-done merge in the store checkout that `toolkit store sync` cancels while somebody else works there, for the
// tests of that cancel. Real Git against a local bare repository.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { git, merging, theirs } = require('./toolkit-store-world.cjs');
const { read, held } = require('./toolkit-store-rows.cjs');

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
// The same text in Git's list of staged files only; the file on the disk stays as the merge wrote it.
const listed = (w, file, now) => {
  const made = spawnSync('git', ['-C', w.dir, 'hash-object', '-w', '--stdin'], { input: now, encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  git(w.dir, 'update-index', '--add', '--cacheinfo', `100644,${made.stdout.trim()},${file}`);
};

// Somebody solves a conflict in that instant and does not stage it. Git names the file, the merge and the text stay, and
// both the step it prints and a plain retry end with that text kept.
const NAMES = file => new RegExp(`^the half-done merge could not be cancelled: Git said: .*${file.replace(/[.*+?^$()[\]{}|\\]/g, '\\$&')}`);
const OWN = /^the half-done merge also holds work that is not the merge's own, so it was left as it is: /;
const kept = (w, file, now) => merging(w) && text(w, file) === now;
// `step` is what a stop for other work prints: a text that is staged too stays named until the merge is cancelled by hand.
const STEP = w => { if (spawnSync('git', ['-C', w.dir, 'merge', '--abort']).status !== 0) git(w.dir, 'merge', '--quit'); };
// Both sides start from `before`; `a` is their change of it, `b` ours.
const shape = (w, R, before, a, b) => {
  held(w, before);
  theirs(w, a);
  for (const [file, now] of Object.entries(b)) { if (now === null) git(w.dir, 'rm', '--quiet', file); else { w.write(file, now); git(w.dir, 'add', '--', file); } }
  git(w.dir, 'commit', '--quiet', '-m', 'ours'); git(w.dir, 'fetch', '--quiet', 'origin');
  spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
  assert.ok(merging(w));
  return ['sync'];
};

module.exports = { LINES, SOLVED, BOTH, NAMES, OWN, STEP, kept, half, shape, text, back, stage, listed };
