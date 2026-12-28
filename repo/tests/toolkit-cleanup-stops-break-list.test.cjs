'use strict';

// The break list of a clean-up that stopped and is run again: a plain retry ends it, or keeps it and names the way out,
// and nothing that somebody did or moved in between is lost. Rows as in toolkit-cleanup-half-way.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { FILES, GOES, HALF, NOT_ALL, OWN, POINTER, RECORD, SINCE, STEPS, listOf, listed, movedTo, moves, put, runsAgain, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

// What the line of a half-removed folder says.
const putBack = tree => git(tree, 'checkout-index', '--all', '--quiet', '--index');
// As git worktree repair does, for this folder alone.
const tied = (w, tree) => fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(w.main, '.git', 'worktrees', path.basename(tree))}\n`);
const restored = tree => git(tree, 'checkout', '--quiet', '--', '.');
const stages = (tree) => { restored(tree); put(tree, 'work.txt'); git(tree, 'add', 'work.txt'); };

const REST = 'a folder that is not there was taken by the clean-up';
test('a folder that somebody moved after a clean-up stopped keeps its Git record', runsAgain([
  [REST, 'moved once a file was gone', 'lost', { before: 1, act: moves() }, NOT_ALL],
  [REST, 'moved after a kill', 'lost', { before: 2, killed: true, act: moves() }, NOT_ALL],
  [REST, 'moved once every file was gone', 'lost', { before: FILES, act: moves() }, NOT_ALL],
  [REST, 'moved with an edit that was added for the next commit', 'lost', { before: 1, act: moves(stages) }, NOT_ALL],
  [REST, 'moved after a stop at the pointer file, all files put back', 'lost', { before: POINTER, act: moves((tree) => { restored(tree); put(tree, 'work.txt'); }) }, NOT_ALL],
  [REST, 'the same after a kill, with an edit added for the next commit', 'lost', { before: POINTER, killed: true, act: moves(stages) }, NOT_ALL],
  [REST, 'only what was in it was moved', 'lost', { before: 1, act: (tree) => { moves()(tree); fs.mkdirSync(tree); } }, NOT_ALL],
  [REST, 'a commit was made there, then it was moved', 'words', { before: 1, act: moves((tree) => { git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work'); }) }, NOT_ALL],
  [REST, 'stopped at the pointer file, put back as the line says, then edited and moved', 'lost', { before: POINTER, act: moves((tree) => { putBack(tree); put(tree, 'work.txt'); }) }, NOT_ALL],
  [REST, 'the same, with an edit there before, which Git then leaves and says so', 'lost', { before: POINTER, act: moves((tree) => { put(tree, 'work.txt'); assert.throws(() => putBack(tree)); }) }, NOT_ALL],
  [REST, 'stopped at the pointer file, files put there without Git, then moved', 'lost', { before: POINTER, act: moves(tree => put(tree, 'work.txt')) }, NOT_ALL],
  [REST, 'the same after a kill', 'lost', { before: POINTER, killed: true, act: moves(tree => put(tree, 'work.txt')) }, NOT_ALL],
  [REST, 'only the empty folder was left; tied to Git again, put back as the line says, then edited and moved', 'lost', { before: STEPS - 1, act: moves((tree, w) => { tied(w, tree); putBack(tree); put(tree, 'work.txt'); }) }, SINCE],
  [REST, 'tied to Git again and put back, then a clean-up that stopped early, then moved', 'lost', { before: STEPS - 1, killed: true, act: moves((tree, w) => {
    const [first] = listOf(w, tree);
    tied(w, tree); putBack(tree); fs.rmSync(path.join(tree, first));
    assert.equal(byPath(stopped(w, [tree], new Map([[tree, { before: 1, killed: true }]])), tree).action, 'failed');
    put(tree, 'work.txt');
  }) }, NOT_ALL],
  [REST, 'stopped at the pointer file, and they deleted the folder', 'went', { before: POINTER, act: tree => fs.rmSync(tree, { recursive: true }) }, NOT_ALL],
  [REST, 'only the record is left', 'same', { before: RECORD, act: () => {} }, GOES],
  [REST, 'the empty folder is left', 'same', { before: STEPS - 1, killed: true, act: () => {} }, GOES],
  [REST, 'they took the empty folder away themselves', 'same', { before: STEPS - 1, act: tree => fs.rmdirSync(tree) }, GOES],
]));

test('what the line names ties a moved folder to Git again, and nothing in it is lost', (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  stopped(w, [tree], new Map([[tree, { before: 1 }]]));
  moves(stages)(tree);
  for (let again = 0; again < 2; again += 1) assert.match(byPath(w.apply({ paths: [tree] }), tree).reason, NOT_ALL);
  git(w.main, 'worktree', 'repair', movedTo(tree));
  assert.equal(git(movedTo(tree), 'show', ':work.txt'), OWN);
  assert.equal(byPath(w.apply({ paths: [movedTo(tree)] }), movedTo(tree)).action, 'keep');
});

// A submodule nobody filled is an empty folder in a new worktree. Its folder goes once all files are gone.
const part = tree => path.join(tree, 'part');
const withPart = (w) => {
  git(w.main, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', w.storeDir, 'part');
  git(w.main, 'commit', '--quiet', '-m', 'part'); git(w.main, 'push', '--quiet');
};
const LINK = 'a folder of a submodule that is gone was taken by the clean-up';
test('a clean-up that stopped after it took the empty folder of a submodule is ended by the next one', async (t) => {
  const w = world(t);
  withPart(w);
  const ROWS = [
    ['only that', () => {}, GOES],
    ['a file of somebody in its place', tree => put(tree, 'part'), HALF],
    ['a folder with a file of somebody in its place', tree => put(tree, 'part', 'notes.txt'), /^it holds a file or a repository that Git does not list$/],
    ['a new file beside it', tree => put(tree, 'notes.txt'), HALF],
    ['they put the files back, and not the folder', (tree) => { restored(tree); fs.rmSync(part(tree), { recursive: true, force: true }); }, /^it has uncommitted changes or untracked files$/],
    ['they took it off the list', tree => git(tree, 'update-index', '--force-remove', 'part'), HALF],
  ];
  const trees = ROWS.map((row, index) => w.worktree(`row-${index}`));
  // Its five files, the folder before it, and its own.
  stopped(w, trees, new Map(trees.map(tree => [tree, { before: FILES + 3 }])));
  for (const [index, [, act]] of ROWS.entries()) {
    assert.deepEqual([fs.existsSync(part(trees[index])), fs.existsSync(path.join(trees[index], '.git'))], [false, true], 'only the folder went before the pointer file');
    act(trees[index]);
  }
  const last = w.apply({ paths: trees });
  for (const [index, [input, , why]] of ROWS.entries()) {
    await t.test(`${LINK} | ${input}`, () => {
      const tree = trees[index];
      const item = byPath(last, tree);
      if (why === GOES) assert.deepEqual([item.action, listed(w).includes(tree)], ['removed', false], item.reason);
      else { assert.deepEqual([item.action, listed(w).includes(tree)], ['keep', true]); assert.match(item.reason, why); }
    });
  }
});

test('the way out that a half-removed folder\'s line names ends it', (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  stopped(w, [tree], new Map([[tree, { before: 1 }]]));
  const names = git(tree, 'ls-files').split(/\r?\n/);
  const left = names.filter(name => fs.existsSync(path.join(tree, name)));
  fs.rmSync(path.join(tree, left[0]));
  const edit = put(tree, left[1]);
  assert.match(byPath(w.apply({ paths: [tree] }), tree).reason, HALF);
  // Git ends it with a failure when it left an edit alone.
  assert.throws(() => putBack(tree));
  assert.ok(names.every(name => fs.existsSync(path.join(tree, name))));
  assert.equal(fs.readFileSync(edit, 'utf8'), OWN);
  assert.match(byPath(w.apply({ paths: [tree] }), tree).reason, /^it has uncommitted changes or untracked files$/);
  git(tree, 'checkout', '--quiet', '--', left[1]);
  assert.equal(byPath(w.apply({ paths: [tree] }), tree).action, 'removed');
});
