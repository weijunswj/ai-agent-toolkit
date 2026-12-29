'use strict';

// toolkit cleanup stops at a step of a worktree's removal: a program holds a file or a folder, or the clean-up is killed.
// Then it is run again. Git is real, in one throwaway world, with a worktree for each row: [place, input, what a plain
// retry did while the removal left no note ('stuck' or 'same'), { before: the steps that were done, killed, again: a
// second stop, act: what somebody does then }, the right answer].

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { byPath, git, world } = require('./cleanup-world.cjs');
const { stopping } = require('./removal-stops.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); return file; };
const movedTo = tree => `${tree}-by-hand`;
const moves = (act = () => {}) => (tree, w) => { act(tree, w); fs.renameSync(tree, movedTo(tree)); };

// The reasons a half-removed folder stays.
const NOT_ALL = /^its files are not there, and no clean-up took them all; if it was moved, git worktree repair <its new folder> ties it to Git again$/;
const SINCE = /^its files are not there, and Git changed its record after a clean-up took them, so somebody may have put them back; if it was moved, git worktree repair <its new folder> ties it to Git again$/;
const HALF = /^it has uncommitted changes or untracked files; an earlier clean-up stopped half way in it, .*; to end it, run git checkout-index --all --quiet --index in it, which puts back what is missing and leaves every edit, and then the clean-up again$/;

const GOES = null;
// Of a worktree of the world: its four files, the two folders in it, its pointer file, which gets another name and then
// goes, and the folder itself.
const FILES = 4;
const STEPS = FILES + 2 + 2 + 1;
const RECORD = STEPS;
const POINTER = FILES + 2;
const TAKEN = '.git-toolkit-removal';

// A worktree per name, on branches that one push brings to origin.
function pushedTrees(w, names) {
  const trees = names.map(name => w.worktree(name, { push: false }));
  git(w.main, 'push', '--quiet', '--set-upstream', 'origin', '--all');
  return trees;
}

const listed = w => git(w.main, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => path.resolve(line.slice(9)));
// The files of a worktree in the order a clean-up takes them, by its note.
const listOf = (w, tree) => JSON.parse(fs.readFileSync(path.join(w.main, '.git', 'worktrees', path.basename(tree), 'toolkit-removal'), 'utf8').split('\n')[0]).files;
// One run in which each worktree of `stops` stops where it says; one that is to stop at the record stops in Git's step.
function stopped(w, trees, stops) {
  const own = { ...fs };
  stopping(own, stops);
  const run = (cmd, args, options) => (args.includes('worktree') && args.includes('remove') && stops.get(args.at(-1))?.before === RECORD ? { status: 128, stdout: '', stderr: 'fatal: stopped here' } : w.run(cmd, args, options));
  return w.apply({ paths: trees }, { fs: own, run, heldWaitMs: 1 });
}

// One run stops each worktree at its step, then somebody acts, then one plain run meets them all.
const runsAgain = ROWS => async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  const trees = pushedTrees(w, ROWS.map((row, index) => `row-${index}`));
  const first = stopped(w, trees, new Map(ROWS.map(([, , , how], index) => [trees[index], { ...how }])));
  const twice = ROWS.flatMap(([, , , { again }], index) => (again ? [[trees[index], { ...again }]] : []));
  const second = stopped(w, twice.map(([tree]) => tree), new Map(twice));
  for (const [index, [, , , { act }]] of ROWS.entries()) act?.(trees[index], w);
  const last = w.apply({ paths: trees });
  const known = listed(w);
  for (const [index, [where, input, before, { before: step, again }, why]] of ROWS.entries()) {
    await t.test(`${where} | ${input} (before: ${before})`, () => {
      const tree = trees[index];
      const stop = byPath(first, tree);
      assert.equal(stop.action, 'failed', stop.reason);
      if (step === RECORD) assert.match(stop.reason, /^its files are gone, but Git still has its record \(fatal: stopped here\)\. Run this again to end it$/);
      else {
        assert.match(stop.reason, new RegExp(`^a program still uses .+ \\(EBUSY\\), so the clean-up stopped ${step ? 'half way' : 'before any file was gone'}\\. .*run this again; it takes the rest$`));
        assert.ok(stop.reason.includes(tree), stop.reason);
      }
      if (again) assert.equal(byPath(second, tree).action, 'failed', byPath(second, tree).reason);
      const item = byPath(last, tree);
      if (why === GOES) { assert.deepEqual([item.action, fs.existsSync(tree), known.includes(tree)], ['removed', false, false], item.reason); return; }
      assert.deepEqual([item.action, known.includes(tree)], ['keep', true], item.reason);
      assert.match(item.reason, why);
    });
  }
};

// Two clean-ups of one worktree at once: what somebody does in between, and the plain retry that comes after.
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

// Two at once, a worktree for each row: the second one starts right before a step of the first, and is stopped itself
// further on. [input, step, where the second one stops, what somebody does then, the right answer].
const besideRows = ROWS => async (t) => {
  const w = world(t);
  git(w.main, 'config', 'gc.auto', '0');
  const trees = pushedTrees(w, ROWS.map((row, index) => `row-${index}`));
  for (const [index, [input, step, stop, act, why]] of ROWS.entries()) {
    await t.test(`the count of a clean-up that worked beside another one says nothing | ${input}`, () => {
      const tree = trees[index];
      let done = 0;
      const beside = () => { const own = { ...fs }; stopping(own, new Map([[tree, { ...stop }]])); assert.equal(w.apply({ paths: [tree] }, { fs: own, heldWaitMs: 1 }).items[0].action, 'failed'); };
      const at = name => (...args) => { if ((done += 1) === step) beside(); return fs[name](...args); };
      const first = w.apply({ paths: [tree] }, { fs: { ...fs, rmSync: at('rmSync'), rmdirSync: at('rmdirSync') }, heldWaitMs: 1 }).items[0];
      assert.notEqual(first.action, 'removed');
      retried(w, tree, act, why);
    });
  }
};

module.exports = Object.freeze({ COMMIT, FILES, GOES, HALF, NOT_ALL, OWN, POINTER, RECORD, SINCE, STEPS, TAKEN, away, besideRows, listOf, listed, missing, movedTo, moves, nextOf, present, pushedTrees, put, retried, runsAgain, stopped });
