'use strict';

// The break list of the last steps of a worktree's removal: the pointer file gets another name, the note says that it went,
// then it and the empty folder go. A plain retry ends a stop at any of them. A folder that somebody tied to Git again and
// moved keeps its Git record. Rows as in toolkit-cleanup-half-way.test.cjs; this is a file of its own for the time it takes.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GOES, HALF, NOT_ALL, OWN, POINTER, SINCE, STEPS, TAKEN, listed, moves, put, runsAgain, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

// What the line of a half-removed folder says.
const putBack = tree => git(tree, 'checkout-index', '--all', '--quiet', '--index');
// As git worktree repair does, which ties each folder of the repository: this one alone.
const tied = (tree, w) => fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(w.main, '.git', 'worktrees', path.basename(tree))}\n`);
// An edit there first, so that Git leaves it, writes no list of files and says so.
const refused = (tree, w) => { tied(tree, w); put(tree, 'work.txt'); assert.throws(() => putBack(tree)); };
const emptied = act => (tree, w) => { moves(act)(tree, w); fs.mkdirSync(tree); };
const TIED = 'nobody was in the folder since a clean-up took its files';
test('a folder that somebody tied to Git again and moved keeps its Git record', runsAgain([
  [TIED, 'an edit, put back as the line says, which Git partly refused, then moved', 'lost', { before: POINTER + 1, act: moves(refused) }, SINCE],
  [TIED, 'the same after a kill', 'lost', { before: POINTER + 1, killed: true, act: moves(refused) }, SINCE],
  [TIED, 'the same with only the empty folder left', 'lost', { before: STEPS - 1, act: moves(refused) }, SINCE],
  [TIED, 'the same, and only what was in it was moved', 'lost', { before: POINTER + 1, act: emptied(refused) }, SINCE],
  [TIED, 'the list of its files is gone', 'same', { before: STEPS - 1, act: (tree, w) => fs.rmSync(path.join(w.main, '.git', 'worktrees', path.basename(tree), 'index')) }, /^its state could not be read/],
  // Nothing tells this from the rows above: the folder stays, and the line names what ends it.
  [TIED, 'a lock put on the empty folder and taken off', 'went', { before: STEPS - 1, act: (tree, w) => { git(w.main, 'worktree', 'lock', tree); git(w.main, 'worktree', 'unlock', tree); } }, SINCE],
  [TIED, 'Git only worked beside it', 'same', { before: STEPS - 1, act: (tree, w) => { git(w.main, 'worktree', 'list'); git(w.main, 'fetch', '--quiet'); git(w.main, 'status'); git(w.main, 'branch', '--all'); } }, GOES],
]));

// It writes in the record of each worktree of the repository, so nothing tells any more whether somebody was there.
test('git gc since a clean-up took the files keeps the Git record', runsAgain([
  [TIED, 'an edit that Git left, a move, then git gc in the main folder', 'lost', { before: POINTER + 1, act: moves(refused) }, SINCE],
  [TIED, 'only git gc in the main folder', 'went', { before: STEPS - 1, act: (tree, w) => git(w.main, 'gc', '--quiet') }, SINCE],
]));

// Another clean-up that saw the pointer file there notes that, and how much of the note it had read.
const NOTED = 'it only noted the pointer file from before that went';
const notes = (...reads) => (tree, w) => { const at = path.join(w.main, '.git', 'worktrees', path.basename(tree), 'toolkit-removal'); for (const read of reads) fs.appendFileSync(at, `${JSON.stringify({ pointer: true, read: read(fs.readFileSync(at, 'utf8').trim().split('\n').length) })}\n`); };
test('a clean-up that noted the pointer file after it had read that it went saw a new one', runsAgain([
  [NOTED, 'it had read all of the note', 'same', { before: STEPS - 1, act: notes(all => all) }, NOT_ALL],
  [NOTED, 'it did not say how much it had read', 'same', { before: STEPS - 1, act: notes(() => undefined) }, NOT_ALL],
  [NOTED, 'one that had not read it, then one that had', 'same', { before: STEPS - 1, act: notes(() => 1, all => all) }, NOT_ALL],
  [NOTED, 'one that had, then one that had not', 'same', { before: STEPS - 1, act: notes(all => all, () => 1) }, NOT_ALL],
  [NOTED, 'two that had not', 'stays', { before: STEPS - 1, act: notes(() => 1, () => 1) }, GOES],
]));

const POINTER_GONE = /^its Git pointer file is missing, so what is in it cannot be compared with its commit; /;
const TOOK = { before: POINTER + 1, unnoted: true };
const marker = tree => path.join(tree, TAKEN);
// Git hides its pointer file on Windows, which lets nobody write over it.
const other = (tree, text) => { fs.rmSync(marker(tree), { force: true }); fs.writeFileSync(marker(tree), text); };
const SIGN = 'the pointer file under its other name was put there by a clean-up';
test('a clean-up killed before it noted that the pointer file went leaves a sign that only it can leave', runsAgain([
  [SIGN, 'a new file beside it', 'same', { ...TOOK, act: tree => put(tree, 'notes.txt') }, POINTER_GONE],
  [SIGN, 'other words in its place', 'same', { ...TOOK, act: tree => other(tree, OWN) }, POINTER_GONE],
  [SIGN, 'it names the record of another worktree', 'same', { ...TOOK, act: (tree, w) => other(tree, `gitdir: ${path.join(w.main, '.git', 'worktrees', 'row-0')}\n`) }, POINTER_GONE],
  [SIGN, 'a folder in its place', 'same', { ...TOOK, act: (tree) => { fs.rmSync(marker(tree), { force: true }); fs.mkdirSync(marker(tree)); } }, POINTER_GONE],
  [SIGN, 'they moved the folder', 'same', { ...TOOK, act: moves() }, NOT_ALL],
  [SIGN, 'they moved only what was in it', 'same', { ...TOOK, act: emptied(() => {}) }, NOT_ALL],
  [SIGN, 'killed before the pointer file went, then files put there without Git, and all of it moved out', 'same', { before: POINTER, killed: true, act: emptied(tree => put(tree, 'work.txt')) }, NOT_ALL],
  [SIGN, 'a lock on it', 'same', { ...TOOK, act: (tree, w) => git(w.main, 'worktree', 'lock', tree) }, /^the worktree is locked$/],
  [SIGN, 'tied to Git again', 'same', { ...TOOK, act: tied }, GOES],
  [SIGN, 'tied to Git again, then a new file', 'same', { ...TOOK, act: (tree, w) => { tied(tree, w); put(tree, 'notes.txt'); } }, HALF],
  [SIGN, 'tied to Git again and put back, then an edit', 'same', { ...TOOK, act: (tree, w) => { tied(tree, w); putBack(tree); put(tree, 'work.txt'); } }, /^it has uncommitted changes or untracked files$/],
  [SIGN, 'tied to Git again and put back, then edited and moved', 'same', { ...TOOK, act: moves((tree, w) => { tied(tree, w); putBack(tree); put(tree, 'work.txt'); }) }, NOT_ALL],
]));

test('a file of somebody that has the name of that sign is a file like all others', (t) => {
  const w = world(t);
  const [loose, ignored, theirs] = ['loose', 'ignored', 'theirs'].map(name => w.worktree(name));
  for (const tree of [loose, ignored, theirs]) put(marker(tree));
  git(theirs, 'add', '--all'); git(theirs, 'commit', '--quiet', '-m', 'theirs'); git(theirs, 'push', '--quiet');
  const look = tree => byPath(w.apply({ paths: [tree] }), tree);
  assert.match(look(loose).reason, /^it has uncommitted changes or untracked files$/);
  fs.mkdirSync(path.join(w.main, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(w.main, '.git', 'info', 'exclude'), `${TAKEN}\n`);
  assert.match(look(ignored).reason, /^it holds ignored files, which removal would delete$/);
  for (const tree of [loose, ignored]) assert.equal(fs.readFileSync(marker(tree), 'utf8'), OWN);
  assert.equal(look(theirs).action, 'removed', 'a file in its commit goes with the others');
});

test('what the line names ends a folder whose lock was put on and taken off', (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  stopped(w, [tree], new Map([[tree, { before: STEPS - 1 }]]));
  git(w.main, 'worktree', 'lock', tree); git(w.main, 'worktree', 'unlock', tree);
  const { reason, way_out: wayOut } = byPath(w.apply({ paths: [tree] }), tree);
  assert.match(reason, SINCE);
  assert.match(wayOut, /git worktree remove --force takes the folder away; if Git refuses that, run git worktree repair/);
  git(w.main, 'worktree', 'repair'); git(w.main, 'worktree', 'remove', '--force', tree);
  assert.deepEqual([fs.existsSync(tree), listed(w).includes(tree)], [false, false]);
});
