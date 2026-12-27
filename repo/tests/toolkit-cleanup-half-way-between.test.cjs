'use strict';

// Between a clean-up that stopped half way and the next one, somebody can work in what is left of the worktree. That
// keeps it; what the clean-up took itself does not.

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { FILES, GOES, RECORD, STEPS, runsAgain } = require('./support/cleanup-half-way.cjs');
const { git } = require('./support/cleanup-world.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); };
const commit = (tree, ...more) => git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work', ...more);
const missing = tree => git(tree, 'ls-files', '--deleted').split(/\r?\n/).filter(Boolean);
const present = tree => git(tree, 'ls-files').split(/\r?\n/).filter(name => fs.existsSync(path.join(tree, name)));
const restored = tree => git(tree, 'checkout', '--quiet', '--', '.');
const noteOf = tree => path.join(git(tree, 'rev-parse', '--absolute-git-dir'), 'toolkit-removal');
const listOf = tree => JSON.parse(fs.readFileSync(noteOf(tree), 'utf8').split('\n')[0]).files;

const HALF = '; an earlier clean-up stopped half way in it, and what that took is in commit [0-9a-f]{7}; to end it, run git checkout-index --all --quiet --index in it, .* the clean-up again';
const CHANGED = /^it has uncommitted changes or untracked files$/;
const DIRTY = new RegExp(`^it has uncommitted changes or untracked files${HALF}$`);

test('what somebody did after a clean-up stopped keeps the folder', runsAgain([
  ['the missing files are ours', 'they deleted another file', 'same', { before: 1, act: tree => fs.rmSync(path.join(tree, listOf(tree).at(-1))) }, DIRTY],
  ['the missing files are ours', 'they deleted another file, after a kill', 'same', { before: 1, killed: true, act: tree => fs.rmSync(path.join(tree, listOf(tree).at(-1))) }, DIRTY],
  ['the missing files are ours', 'they deleted the very file that was held', 'same', { before: 1, act: tree => fs.rmSync(path.join(tree, listOf(tree)[1])) }, DIRTY],
  ['the missing files are ours', 'they put the files back, and deleted one', 'same', { before: 2, act: (tree) => { restored(tree); fs.rmSync(path.join(tree, listOf(tree)[1])); } }, DIRTY],
  ['the missing files are ours', 'they told Git to delete them for good', 'same', { before: 2, act: tree => git(tree, 'add', '--all') }, DIRTY],
  ['the missing files are ours', 'they moved the folder to a commit of theirs, on a remote', 'same', { before: 2, act: (tree) => { commit(tree); git(tree, 'push', '--quiet'); } }, CHANGED],
  ['the missing files are ours', 'they put the files back', 'same', { before: 2, act: restored }, GOES],
  ['the missing files are ours', 'the note is cut short', 'same', { before: 2, act: (tree) => { const note = noteOf(tree); fs.writeFileSync(note, fs.readFileSync(note, 'utf8').slice(0, 20)); } }, CHANGED],

  ['nothing came in between', 'an edit of a file that was left', 'same', { before: 1, act: tree => put(tree, present(tree)[0]) }, DIRTY],
  ['nothing came in between', 'other words in the place of a file that was taken', 'same', { before: 1, act: tree => put(tree, missing(tree)[0]) }, CHANGED],
  ['nothing came in between', 'a new file', 'same', { before: FILES, act: tree => put(tree, 'notes.txt') }, DIRTY],
  ['nothing came in between', 'a file git ignored, until the list of such files was taken', 'same', { before: FILES, act: tree => put(tree, 'notes.log') }, DIRTY],
  ['nothing came in between', 'a commit they went back from', 'same', { before: 1, act: (tree) => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); commit(tree); git(tree, 'checkout', '--quiet', branch); } }, /^commit [0-9a-f]{7}, which its Git record names, is not on any branch/],
  ['nothing came in between', 'a file in the empty folder, whose pointer is gone', 'same', { before: STEPS - 1, act: tree => put(tree, 'notes.txt') }, /^its Git pointer file is missing/],
  ['nothing came in between', 'they took the pointer file away', 'same', { before: 1, act: tree => fs.rmSync(path.join(tree, '.git')) }, /^its Git pointer file is missing/],
  ['nothing came in between', 'a lock on the empty folder', 'same', { before: STEPS - 1, act: (tree, w) => git(w.main, 'worktree', 'lock', tree) }, /^the worktree is locked$/],
  ['nothing came in between', 'a lock, with only the record left', 'same', { before: RECORD, act: (tree, w) => git(w.main, 'worktree', 'lock', tree) }, /^the worktree is locked$/],
  ['nothing came in between', 'a ref in the record, with only that left', 'same', { before: RECORD, act: (tree, w) => { const at = path.join(w.main, '.git', 'worktrees', path.basename(tree)); fs.writeFileSync(path.join(at, 'KEEP_HEAD'), `${git(w.main, 'commit-tree', '-m', 'work', 'HEAD^{tree}')}\n`); } }, /^commit [0-9a-f]{7}, which its Git record names, is not on any branch/],
]));
