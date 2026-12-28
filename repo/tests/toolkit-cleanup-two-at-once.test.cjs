'use strict';

// Two clean-ups of one worktree at once: whatever order their steps come in, a plain retry ends it, and what somebody did
// there still stays.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GOES, HALF, NOT_ALL, POINTER, STEPS, listOf, listed, moves, put, stopped } = require('./support/cleanup-half-way.cjs');
const { byPath, git, world } = require('./support/cleanup-world.cjs');
const { stopping } = require('./support/removal-stops.cjs');

const missing = tree => git(tree, 'ls-files', '--deleted').split(/\r?\n/).filter(Boolean);
const nextOf = (w, tree) => listOf(w, tree).find(name => fs.existsSync(path.join(tree, name)));
const present = tree => git(tree, 'ls-files').split(/\r?\n/).filter(name => fs.existsSync(path.join(tree, name)));
const away = (tree) => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work'); git(tree, 'checkout', '--quiet', branch); };
const COMMIT = /^commit [0-9a-f]{7}, which its Git record names/;
const retried = (w, tree, act, why) => {
  act?.(tree, w);
  const item = byPath(w.apply({ paths: [tree] }), tree);
  if (why === GOES) assert.deepEqual([item.action, fs.existsSync(tree), listed(w).includes(tree)], ['removed', false, false], item.reason);
  else { assert.deepEqual([item.action, listed(w).includes(tree)], ['keep', true], item.reason); assert.match(item.reason, why); }
};

// Two at once: the second one starts right before a step of the first, and is stopped itself further on.
const BESIDE = 'the count of a clean-up that worked beside another one says nothing';
test('two clean-ups at once, one of them stopped, are ended by a plain retry, and somebody\'s work still stays', async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  for (const [input, step, stop, act, why] of [
    ['the second killed, begun before the first file', 1, { before: 3, killed: true }, null, GOES],
    ['the second killed, begun further on', 3, { before: 3, killed: true }, null, GOES],
    ['the second held, begun before the first file', 1, { before: 3 }, null, GOES],
    ['an edit of a file that was left', 1, { before: 2, killed: true }, tree => put(tree, present(tree)[0]), HALF],
    ['a new file', 1, { before: 3, killed: true }, tree => put(tree, 'notes.txt'), HALF],
    ['other words in the place of a file that was taken', 1, { before: 3, killed: true }, tree => put(tree, missing(tree)[0]), /^it has uncommitted changes or untracked files/],
    ['a commit they went back from', 1, { before: 2, killed: true }, away, COMMIT],
    ['they moved the folder', 1, { before: 3, killed: true }, moves(), NOT_ALL],
  ]) {
    await t.test(`${BESIDE} | ${input}`, () => {
      const tree = w.worktree(input.replaceAll(/[ ,]+/g, '-'));
      let done = 0;
      const beside = () => { const own = { ...fs }; stopping(own, new Map([[tree, { ...stop }]])); assert.equal(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }).items[0].action, 'failed'); };
      const at = name => (...args) => { if ((done += 1) === step) beside(); return fs[name](...args); };
      const first = w.apply({ paths: [tree] }, { fs: { ...fs, rmSync: at('rmSync'), rmdirSync: at('rmdirSync') }, heldWaitMs: 1 }).items[0];
      assert.notEqual(first.action, 'removed');
      retried(w, tree, act, why);
    });
  }
});

// One has looked, and asks Git its last questions. Meanwhile the other one begins, or goes on: { had: an earlier stop,
// at: which of those questions, other: where the other one stops, or `more`: how many files one that is still at work takes
// before a kill }.
const NOTE = 'a clean-up writes only what no other one wrote since its look, and counts only what it knows';
test('a clean-up that looked before another one took files leaves what a plain retry ends', async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  for (const [input, { had, at = 3, other, more }, act, why] of [
    ['the other one held at the second file', { other: { before: 1 } }, null, GOES],
    ['the other one killed at the last file', { other: { before: 3, killed: true } }, null, GOES],
    ['the other one held, one question later', { at: 4, other: { before: 4 } }, null, GOES],
    ['the other one stopped with the empty folder left', { other: { before: 7 } }, null, GOES],
    ['an earlier one was killed before its first file', { had: { before: 0, killed: true }, other: { before: 3 } }, null, GOES],
    ['an earlier one was held before its first file', { had: { before: 0 }, other: { before: 7, killed: true } }, null, GOES],
    ['an earlier one was held half way', { had: { before: 1 }, other: { before: 1, killed: true } }, null, GOES],
    ['the other one had begun, and takes three files before a kill', { had: { before: 0, killed: true }, more: 3 }, null, GOES],
    ['the other one was half way, and takes one more before a kill', { had: { before: 1, killed: true }, more: 1 }, null, GOES],
    ['an edit of a file that was left', { other: { before: 1 } }, tree => put(tree, present(tree)[0]), HALF],
    ['a new file, and the other one was at work', { had: { before: 0, killed: true }, more: 3 }, tree => put(tree, 'notes.txt'), HALF],
    ['they deleted another file than the next one', { had: { before: 0, killed: true }, more: 1 }, tree => fs.rmSync(path.join(tree, present(tree).find(name => name !== nextOf(w, tree)))), HALF],
    ['a commit they went back from', { other: { before: 1, killed: true } }, away, COMMIT],
    ['they moved the folder', { other: { before: 6 } }, moves(), NOT_ALL],
  ]) {
    await t.test(`${NOTE} | ${input}`, () => {
      const tree = w.worktree(input.replaceAll(/[ ,]+/g, '-'));
      if (had) stopped(w, [tree], new Map([[tree, { ...had }]]));
      let looks = 0;
      let asked = 0;
      const meanwhile = () => {
        if (other) { assert.equal(byPath(stopped(w, [tree], new Map([[tree, { ...other }]])), tree).action, 'failed'); return; }
        for (let nth = 0; nth < more; nth += 1) fs.rmSync(path.join(tree, nextOf(w, tree)));
      };
      const run = (cmd, args, options) => {
        if (args.includes('--contains') && args.includes(tree)) looks += 1;
        if (looks === 2 && (args.includes('refs/worktree') || args.includes('rev-list')) && (asked += 1) === at) meanwhile();
        return w.run(cmd, args, options);
      };
      assert.equal(w.apply({ paths: [tree] }, { run, heldWaitMs: 1 }).items[0].action, 'keep');
      assert.ok(asked >= at);
      retried(w, tree, act, why);
    });
  }
});

// One has read the note and is about to write that the pointer file is there. Right then the other one takes that file,
// notes it and is killed.
test('a pointer file that went right before another clean-up noted it as there counts as gone', (t) => {
  const w = world(t);
  const tree = w.worktree('one');
  stopped(w, [tree], new Map([[tree, { before: POINTER }]]));
  let met = false;
  const own = { ...fs, writeFileSync: (file, said, how) => {
    if (!met && how?.flag === 'a') { met = true; assert.equal(byPath(stopped(w, [tree], new Map([[tree, { before: STEPS - POINTER - 1, killed: true }]])), tree).action, 'failed'); }
    return fs.writeFileSync(file, said, how);
  } };
  assert.notEqual(byPath(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }), tree).action, 'removed');
  assert.ok(met);
  assert.deepEqual(fs.readdirSync(tree), [], 'only the empty folder is left');
  retried(w, tree, null, GOES);
});
