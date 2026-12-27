'use strict';

// The break list of a clean-up that stopped and is run again: a plain retry ends it, or keeps it and names the way out,
// and nothing that somebody did or moved in between is lost. Rows as in toolkit-cleanup-half-way.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { FILES, GOES, POINTER, RECORD, STEPS, listed, runsAgain, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');
const { stopping } = require('./support/removal-stops.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); return file; };
const movedTo = tree => `${tree}-by-hand`;
const moves = (act = () => {}) => (tree, w) => { act(tree, w); fs.renameSync(tree, movedTo(tree)); };
const restored = tree => git(tree, 'checkout', '--quiet', '--', '.');
const stages = (tree) => { restored(tree); put(tree, 'work.txt'); git(tree, 'add', 'work.txt'); };

const NOT_ALL = /^its files are not there, and no clean-up took them all; if it was moved, git worktree repair <its new folder> ties it to Git again$/;
const HALF = /^it has uncommitted changes or untracked files; an earlier clean-up stopped half way in it, .*; to end it, run git checkout-index --all --quiet in it, which puts back what is missing and leaves every edit, and then the clean-up again$/;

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

// Two at once: the second one starts right before a step of the first, and is stopped itself further on.
const BESIDE = 'the count of a clean-up that worked beside another one says nothing';
test('two clean-ups at once, one of them stopped, are ended by a plain retry, and somebody\'s work still stays', async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  const missing = tree => git(tree, 'ls-files', '--deleted').split(/\r?\n/).filter(Boolean);
  const present = tree => git(tree, 'ls-files').split(/\r?\n/).filter(name => fs.existsSync(path.join(tree, name)));
  for (const [input, step, stop, act, why] of [
    ['the second killed, begun before the first file', 1, { before: 3, killed: true }, null, GOES],
    ['the second killed, begun further on', 3, { before: 3, killed: true }, null, GOES],
    ['the second held, begun before the first file', 1, { before: 3 }, null, GOES],
    ['an edit of a file that was left', 1, { before: 2, killed: true }, tree => put(tree, present(tree)[0]), HALF],
    ['a new file', 1, { before: 3, killed: true }, tree => put(tree, 'notes.txt'), HALF],
    ['other words in the place of a file that was taken', 1, { before: 3, killed: true }, tree => put(tree, missing(tree)[0]), /^it has uncommitted changes or untracked files/],
    ['a commit they went back from', 1, { before: 2, killed: true }, tree => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work'); git(tree, 'checkout', '--quiet', branch); }, /^commit [0-9a-f]{7}, which its Git record names/],
    ['they moved the folder', 1, { before: 3, killed: true }, moves(), NOT_ALL],
  ]) {
    await t.test(`${BESIDE} | ${input}`, () => {
      const tree = w.worktree(input.replaceAll(/[ ,]+/g, '-'));
      let done = 0;
      const beside = () => { const own = { ...fs }; stopping(own, new Map([[tree, { ...stop }]])); assert.equal(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }).items[0].action, 'failed'); };
      const at = name => (...args) => { if ((done += 1) === step) beside(); return fs[name](...args); };
      const first = w.apply({ paths: [tree] }, { fs: { ...fs, rmSync: at('rmSync'), rmdirSync: at('rmdirSync') }, heldWaitMs: 1 }).items[0];
      assert.notEqual(first.action, 'removed');
      act?.(tree, w);
      const item = byPath(w.apply({ paths: [tree] }), tree);
      if (why === GOES) assert.deepEqual([item.action, fs.existsSync(tree), listed(w).includes(tree)], ['removed', false, false], item.reason);
      else { assert.deepEqual([item.action, listed(w).includes(tree)], ['keep', true], item.reason); assert.match(item.reason, why); }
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
  assert.throws(() => git(tree, 'checkout-index', '--all', '--quiet'));
  assert.ok(names.every(name => fs.existsSync(path.join(tree, name))));
  assert.equal(fs.readFileSync(edit, 'utf8'), OWN);
  assert.match(byPath(w.apply({ paths: [tree] }), tree).reason, /^it has uncommitted changes or untracked files$/);
  git(tree, 'checkout', '--quiet', '--', left[1]);
  assert.equal(byPath(w.apply({ paths: [tree] }), tree).action, 'removed');
});
