'use strict';

// toolkit cleanup can stop at any step of a worktree's removal: a program holds a file or a folder, or the clean-up is
// killed. Running it again finishes the job, and what somebody did there in between still keeps the folder.
// Git is real, in one throwaway world: one run stops each worktree at a step of its own, then somebody acts, then one
// plain run meets them all. `before` is what a plain retry did while the removal left no note: 'stuck' or 'same'.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { byPath, git, world } = require('./support/cleanup-world.cjs');
const { stopping } = require('./support/removal-stops.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); };
const commit = (tree, ...more) => git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work', ...more);
const missing = tree => git(tree, 'ls-files', '--deleted').split(/\r?\n/).filter(Boolean);
const present = tree => git(tree, 'ls-files').split(/\r?\n/).filter(name => fs.existsSync(path.join(tree, name)));
const restored = tree => git(tree, 'checkout', '--quiet', '--', '.');
const noteOf = tree => path.join(git(tree, 'rev-parse', '--absolute-git-dir'), 'toolkit-removal');
const listOf = tree => JSON.parse(fs.readFileSync(noteOf(tree), 'utf8').split('\n')[0]).files;

const GOES = null;
const HALF = '; an earlier clean-up stopped half way in it, and what that took is in commit [0-9a-f]{7}';
const CHANGED = /^it has uncommitted changes or untracked files$/;
const DIRTY = new RegExp(`^it has uncommitted changes or untracked files${HALF}$`);
// Of a worktree of the world: its four files, the two folders in it, its pointer file, and the folder itself.
const FILES = 4;
const STEPS = FILES + 2 + 1 + 1;
const RECORD = STEPS;
const POINTER = FILES + 2;

const ROWS = [
  // Every step in turn. The last is Git's own: it drops the record.
  ...Array.from({ length: STEPS + 1 }, (_, before) => [`stops before step ${before + 1}`, 'the clean-up is killed', before ? 'stuck' : 'same', { before, killed: true }, GOES]),
  ...[0, 1, POINTER, STEPS - 1].map(before => [`stops before step ${before + 1}`, 'a program holds the next thing', before ? 'stuck' : 'same', { before }, GOES]),
  ['stops twice', 'held, then killed further on', 'stuck', { before: 1, again: { before: 3, killed: true } }, GOES],
  ['stops twice', 'killed, then held further on', 'stuck', { before: 2, killed: true, again: { before: 1 } }, GOES],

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
  ['nothing came in between', 'a commit they went back from', 'same', { before: 1, act: (tree) => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); commit(tree); git(tree, 'checkout', '--quiet', branch); } }, /^commit [0-9a-f]{7}, which it was on, is not on any branch/],
  ['nothing came in between', 'a file in the empty folder, whose pointer is gone', 'same', { before: STEPS - 1, act: tree => put(tree, 'notes.txt') }, /^its Git pointer file is missing/],
  ['nothing came in between', 'they took the pointer file away', 'same', { before: 1, act: tree => fs.rmSync(path.join(tree, '.git')) }, /^its Git pointer file is missing/],
  ['nothing came in between', 'a lock on the empty folder', 'same', { before: STEPS - 1, act: tree => git(shared.w.main, 'worktree', 'lock', tree) }, /^the worktree is locked$/],
  ['nothing came in between', 'a lock, with only the record left', 'same', { before: RECORD, act: tree => git(shared.w.main, 'worktree', 'lock', tree) }, /^the worktree is locked$/],
  ['nothing came in between', 'a ref in the record, with only that left', 'same', { before: RECORD, act: (tree) => { const at = path.join(shared.w.main, '.git', 'worktrees', path.basename(tree)); fs.writeFileSync(path.join(at, 'KEEP_HEAD'), `${git(shared.w.main, 'commit-tree', '-m', 'work', 'HEAD^{tree}')}\n`); } }, /^commit [0-9a-f]{7}, which it was on, is not on any branch/],
];

let shared = null;
const listed = w => git(w.main, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => path.resolve(line.slice(9)));
// One run in which each worktree of `stops` stops where it says; one that is to stop at the record stops in Git's step.
function stopped(w, trees, stops) {
  const own = { ...fs };
  stopping(own, stops);
  const run = (cmd, args, options) => (args.includes('worktree') && args.includes('remove') && stops.get(args.at(-1))?.before === RECORD ? { status: 128, stdout: '', stderr: 'fatal: stopped here' } : w.run(cmd, args, options));
  return w.apply({ paths: trees }, { fs: own, run, heldWaitMs: 1 });
}

test('a removal that stopped at any step ends when it is run again', async (t) => {
  shared = { w: world(t) };
  const { w } = shared;
  git(w.main, 'config', 'gc.auto', '0');
  const trees = ROWS.map((row, index) => w.worktree(`row-${index}`, { push: false }));
  git(w.main, 'push', '--quiet', '--set-upstream', 'origin', '--all');
  const first = stopped(w, trees, new Map(ROWS.map(([, , , how], index) => [trees[index], { ...how }])));
  const twice = ROWS.flatMap(([, , , { again }], index) => (again ? [[trees[index], { ...again }]] : []));
  const second = stopped(w, twice.map(([tree]) => tree), new Map(twice));
  for (const [index, [, , , { act }]] of ROWS.entries()) act?.(trees[index]);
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
});

test('--stale takes up each removal that stopped, however short ago, and no other folder', (t) => {
  const w = world(t);
  const [half, bare, whole] = ['half', 'bare', 'whole'].map(name => w.worktree(name));
  stopped(w, [half, bare], new Map([[half, { before: 1 }], [bare, { before: RECORD }]]));
  assert.deepEqual([fs.existsSync(half), fs.existsSync(bare)], [true, false]);
  assert.equal(w.apply({ stale: true }).cleaned.worktrees, 2);
  assert.deepEqual(listed(w).filter(tree => [half, bare, whole].includes(tree)), [whole]);
});

test('a folder that somebody took away themselves is gone, and its record stays, whatever else is cleaned', (t) => {
  const w = world(t);
  const [theirs, ours] = ['theirs', 'ours'].map(name => w.worktree(name));
  git(theirs, 'checkout', '--quiet', '--detach');
  commit(theirs);
  const made = git(theirs, 'rev-parse', 'HEAD');
  fs.renameSync(theirs, path.join(w.base, 'moved-by-hand'));
  const result = w.apply({ paths: [theirs, ours] });
  assert.deepEqual([byPath(result, theirs).action, byPath(result, ours).action], ['gone', 'removed']);
  assert.ok(listed(w).includes(theirs));
  assert.ok(git(w.main, 'worktree', 'list', '--porcelain').includes(`HEAD ${made}`));
});
