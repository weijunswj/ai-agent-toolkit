'use strict';

// Git's record of a worktree whose folder is not there can be the only thing that names a commit: somebody may have moved
// that folder by hand. So a command drops its own worktree's record only, and toolkit cleanup says how a branch that such
// a record keeps can go. Git is real, on throwaway repositories.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { git, world } = require('./support/cleanup-world.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');

const records = repo => git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => path.basename(line)).slice(1);
const byHand = (repo, tree) => {
  git(repo, 'worktree', 'add', '--quiet', '--detach', tree);
  git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work');
  const made = git(tree, 'rev-parse', 'HEAD');
  fs.renameSync(tree, `${tree}-by-hand`);
  return made;
};

test('the merge train drops the record of its own temporary worktree and of no other', async (t) => {
  for (const [input, refuses] of [
    ['a plain build', () => false],
    ['something holds a file in it, so git cannot take the folder', nth => nth === 1],
  ]) {
    await t.test(input, () => {
      const f = fixture(t);
      const made = byHand(f.repo, path.join(f.root, 'theirs'));
      const had = fs.readdirSync(os.tmpdir()).filter(name => /^merge-train-[^bt]/.test(name));
      let drops = 0;
      const { run } = loadWithCommands('toolkit-merge-train.cjs', ['run'], (program, args, options) => (args[0] === 'worktree' && args[1] === 'remove' && refuses(drops += 1)
        ? { status: 128, stdout: '', stderr: 'fatal: a file is in use' } : spawnSync(program, args, options)), os.tmpdir());
      const built = run(['build', '--manifest', f.manifestFile({ members: [f.member(1, f.branch('pr-1', { 'b.txt': 'b\n' }))] }), '--branch', 'toolkit-train/one', '--main', 'main', '--live', f.noTrains, '--out', path.join(f.root, 'out.json')], f.repo, f.opts);
      assert.equal(built.ok, true, JSON.stringify(built));
      assert.ok(drops > 0);
      assert.deepEqual(records(f.repo), ['theirs']);
      assert.ok(git(f.repo, 'worktree', 'list', '--porcelain').includes(`HEAD ${made}`));
      assert.deepEqual(fs.readdirSync(os.tmpdir()).filter(name => /^merge-train-[^bt]/.test(name) && !had.includes(name) && fs.existsSync(path.join(os.tmpdir(), name, 'tree', 'VERSION'))), []);
    });
  }
});

test('a branch whose worktree\'s folder is gone says how it can go, and what only that record has', async (t) => {
  const w = world(t);
  // On a branch that is in main, so that nothing but the record keeps it.
  const merged = (name) => { const tree = path.join(w.main, '.tmp', 'worktrees', name); git(w.main, 'worktree', 'add', '--quiet', '-b', name, tree, 'origin/main'); return tree; };
  const look = name => w.cleaner().plan({ branches: [name] }).branches[0];
  const END = tree => `git worktree remove "${tree}" drops its record; then run this again`;
  const MOVED = 'a worktree has it checked out, whose folder is gone. If it was moved, git worktree repair <its new folder> ties it to Git again. If it was deleted';
  for (const [name, act, right] of [
    ['deleted', tree => fs.rmSync(tree, { recursive: true }), tree => `${MOVED}, ${END(tree)}`],
    ['deleted-and-locked', (tree) => { git(w.main, 'worktree', 'lock', tree); fs.rmSync(tree, { recursive: true }); }, tree => `${MOVED}, git worktree unlock "${tree}" and then ${END(tree)}`],
    ['with-a-commit', (tree) => { git(tree, 'checkout', '--quiet', '--detach'); git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work'); git(tree, 'checkout', '--quiet', 'with-a-commit'); fs.renameSync(tree, `${tree}-by-hand`); }, /^a worktree has it checked out, whose folder is gone\. .* If it was deleted and nobody needs what is left \(commit [0-9a-f]{7}, which its Git record names, is not on any branch, tag or remote; to keep it, name it with git branch <name> [0-9a-f]{7}, and run the clean-up again\), git worktree remove /],
    ['with-staged-text', (tree) => { fs.writeFileSync(path.join(tree, 'src', 'keep.txt'), 'of a person'); git(tree, 'add', '.'); fs.renameSync(tree, `${tree}-by-hand`); }, /If it was deleted and nobody needs what is left \(only its Git record has changes that were added for the next commit; if it was moved, /],
    ['still-there', () => {}, () => 'a worktree has it checked out'],
  ]) {
    await t.test(name, () => {
      const tree = merged(name);
      act(tree);
      const item = look(name);
      assert.equal(item.action, 'keep');
      if (right instanceof RegExp) assert.match(item.reason, right); else assert.equal(item.reason, right(tree));
      if (!name.startsWith('deleted')) return;
      // What it says ends it.
      if (name.endsWith('locked')) git(w.main, 'worktree', 'unlock', tree);
      git(w.main, 'worktree', 'remove', tree);
      assert.equal(w.apply({ branches: [name] }).branches[0].action, 'removed');
    });
  }
});
