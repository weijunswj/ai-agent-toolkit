'use strict';

// toolkit cleanup takes a worktree away only when nothing in it exists nowhere else, and says why one stays. These are
// also the break list of its look and removal (toolkit-worktree-remove.cjs): each place where it takes something as
// safe, with inputs that meet its condition and must still keep the folder, and some that must still let it go.
// One row per input: [place, input, what cleanup did until these checks came, what somebody does there, the right
// answer]. Until then: 'lost' (the folder went, with the work), 'words' (it stayed, with a reason less plain) or 'same'.
// Git is real, in one throwaway world: each row has a worktree of its own, and one run of cleanup meets them all.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { byPath, git, world } = require('./support/cleanup-world.cjs');
const { aged, edited } = require('./support/quiet-edit.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); };
const commit = (tree, ...more) => git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work', ...more);
// A commit that nothing names yet.
const loose = tree => git(tree, 'commit-tree', '-m', 'work', 'HEAD^{tree}');
// Somebody works on no branch for a moment, then goes back to the branch of the folder.
const away = (tree, work) => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); work(); git(tree, 'checkout', '--quiet', branch); };
// Its pointer names another folder of Git's than its own record.
const pointed = where => ({ act: (tree) => { const at = path.join(tree, '.git'); fs.rmSync(at); fs.writeFileSync(at, `gitdir: ${path.join(shared.w.base, ...where)}\n`); } });
const place = (tree, name) => path.resolve(tree, git(tree, 'rev-parse', '--git-path', name));

const COMMIT = /^commit [0-9a-f]{7}, which it was on, is not on any branch, tag or remote$/;
const UNREAD = /^which commits it was on could not be read/;
const DIRTY = /^it has uncommitted changes or untracked files$/;
const UNLISTED = /^it holds a file or a repository that Git does not list$/;
const CHANGED = /^something changed in it while it was being removed$/;
const GOES = null;

const ROWS = [
  ['no commit is held here only', 'made there, then they went back', 'lost', { act: tree => away(tree, () => commit(tree)) }, COMMIT],
  ['no commit is held here only', 'the first form of a commit they changed, then published', 'lost', { act: (tree) => { commit(tree); commit(tree, '--amend', '-m', 'second form'); git(tree, 'push', '--quiet'); } }, COMMIT],
  ['no commit is held here only', 'the record of where the folder was is emptied', 'lost', { act: (tree) => { away(tree, () => commit(tree)); git(tree, 'reflog', 'expire', '--expire=now', '--expire-unreachable=now', 'HEAD'); } }, UNREAD],
  ['no commit is held here only', 'only the last move is left in that record', 'lost', { act: (tree) => { away(tree, () => commit(tree)); const log = place(tree, 'logs/HEAD'); fs.writeFileSync(log, `${fs.readFileSync(log, 'utf8').trimEnd().split('\n').at(-1)}\n`); } }, COMMIT],
  ['no commit is held here only', 'only a ref of the folder names it', 'lost', { act: tree => git(tree, 'update-ref', 'refs/worktree/kept', loose(tree)) }, /^only this folder has the ref refs\/worktree\/kept$/],
  ['no commit is held here only', 'only the place before the last big move names it', 'lost', { act: tree => git(tree, 'update-ref', 'ORIG_HEAD', loose(tree)) }, COMMIT],
  ['no commit is held here only', 'made and left right after the look', 'lost', { late: tree => away(tree, () => commit(tree)) }, COMMIT],
  ['no commit is held here only', 'a branch has it', 'same', { act: tree => away(tree, () => { commit(tree); git(tree, 'branch', 'kept-by-a-branch'); }) }, GOES],
  ['no commit is held here only', 'a tag has it', 'same', { act: tree => away(tree, () => { commit(tree); git(tree, 'tag', 'kept-by-a-tag'); }) }, GOES],

  ['no step of git is under way', 'a stopped rebase that holds an edit', 'lost', { act: (tree) => { put(tree, 'work.txt'); git(tree, '-c', 'sequence.editor=echo break >', 'rebase', '--quiet', '--interactive', '--autostash', 'HEAD~1'); } }, /^a step of Git is not finished in it, .*\(rebase-merge\)$/],
  ['no step of git is under way', 'a search for a bad commit', 'lost', { act: tree => git(tree, 'bisect', 'start') }, /^a step of Git is not finished in it, .*\(BISECT_START\)$/],
  ['no step of git is under way', 'a merge that changes no file, not committed yet', 'lost', { act: tree => git(tree, 'merge', '--quiet', '--no-commit', '--strategy=ours', 'lane/another') }, /^a step of Git is not finished in it, .*\(MERGE_HEAD\)$/],
  ['no step of git is under way', 'the repository of a submodule is kept with it', 'lost', { act: tree => put(place(tree, 'modules'), 'sub', 'HEAD') }, /^a step of Git is not finished in it, .*\(modules\)$/],

  ['each file is as it was committed', 'an edit of the same size with its old times put back', 'lost', { act: tree => edited(aged(path.join(tree, 'work.txt'))) }, DIRTY],
  ['each file is as it was committed', 'an edit only in the list of the next commit', 'same', { act: (tree) => { const file = path.join(tree, 'work.txt'); const was = fs.readFileSync(file); put(file); git(tree, 'add', 'work.txt'); fs.writeFileSync(file, was); } }, DIRTY],
  ['each file is as it was committed', 'a file taken off the list, still on the disk', 'same', { act: tree => git(tree, 'rm', '--quiet', '--cached', 'work.txt') }, DIRTY],
  ['each file is as it was committed', 'the list of its files cannot be read', 'same', { act: tree => fs.writeFileSync(place(tree, 'index'), OWN) }, /^its state could not be read/],

  ['git lists every file', 'a repository in a folder git tracks, with a commit', 'lost', { act: (tree) => { const at = path.join(tree, 'src'); git(at, 'init', '--quiet'); commit(at); } }, UNLISTED],
  ['git lists every file', 'a repository in a folder git tracks, its data somewhere else', 'lost', { act: tree => git(path.join(tree, 'src'), 'init', '--quiet', '--separate-git-dir', path.join(shared.w.base, 'data-elsewhere')) }, UNLISTED],
  ['git lists every file', 'a repository in a folder git tracks, with work only put aside', 'lost', { act: (tree) => { const at = path.join(tree, 'src'); git(at, 'init', '--quiet'); git(at, 'add', '.'); commit(at); put(at, 'keep.txt'); git(at, 'stash', '--quiet'); fs.writeFileSync(path.join(at, 'keep.txt'), 'real work\n'); } }, UNLISTED],
  ['git lists every file', 'a file git ignores, in a folder git tracks', 'same', { act: tree => put(tree, 'src', 'notes.log') }, /^it holds ignored files, which removal would delete$/, 'src/notes.log'],

  ['nothing came after the look', 'a file git ignores', 'lost', { late: tree => put(tree, 'notes.log') }, CHANGED, 'notes.log'],
  ['nothing came after the look', 'a file git ignores, in a new folder', 'lost', { late: tree => put(tree, 'logs', 'notes.log') }, CHANGED, 'logs/notes.log'],
  ['nothing came after the look', 'an edit', 'words', { late: tree => put(tree, 'work.txt') }, CHANGED, 'work.txt'],
  ['nothing came after the look', 'a repository in a folder git tracks', 'lost', { late: tree => git(path.join(tree, 'src'), 'init', '--quiet') }, CHANGED],
  ['nothing came after the look', 'a lock', 'words', { late: tree => git(shared.w.main, 'worktree', 'lock', '--reason', 'a talk', tree) }, /^it is a locked working tree, lock reason: a talk$/],

  ['git answers for this folder', 'its pointer names the record of another worktree', 'words', pointed(['main', '.git', 'worktrees', 'another']), /^Git's record of it is of another folder$/],
  ['git answers for this folder', 'its pointer names the main folder of its repository', 'words', pointed(['main', '.git']), /^Git's record of it is of another folder$/],
  ['git answers for this folder', 'its pointer names another repository', 'words', pointed(['store', '.git']), /^Git's record of it is of another folder$/],
  ['git answers for this folder', 'its pointer names a folder that is gone', 'same', pointed(['gone']), /^its state could not be read/],

  ['nothing of anybody is there', 'the plain case', 'same', {}, GOES],
  ['nothing of anybody is there', 'a file that nobody may write', 'same', { act: tree => fs.chmodSync(path.join(tree, 'work.txt'), 0o444) }, GOES],
  ['nothing of anybody is there', 'their work is put aside in the repository', 'same', { act: (tree) => { put(tree, 'work.txt'); git(tree, 'stash', '--quiet'); } }, GOES],
];

let shared = null;
// One run over a worktree per row. `act` is done before it, `late` right after its last look at the folder.
function cleaned(t) {
  shared = { w: world(t) };
  const { w } = shared;
  w.worktree('another');
  shared.trees = ROWS.map((row, index) => w.worktree(`row-${index}`, { push: false }));
  git(w.main, 'push', '--quiet', '--set-upstream', 'origin', '--all');
  for (const [index, [, , , { act }]] of ROWS.entries()) act?.(shared.trees[index]);
  const looks = new Map();
  const run = (cmd, args, options) => {
    const answer = w.run(cmd, args, options);
    const row = shared.trees.indexOf(args[1]);
    if (row >= 0 && args.includes('--contains')) {
      looks.set(row, (looks.get(row) || 0) + 1);
      if (looks.get(row) === 2) ROWS[row][3].late?.(args[1]);
    }
    return answer;
  };
  shared.result = w.apply({ paths: shared.trees }, { run });
  shared.listed = git(w.main, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => path.resolve(line.slice(9)));
  return shared;
}

test('a worktree goes only when nothing in it exists nowhere else', async (t) => {
  const { trees, result, listed } = cleaned(t);
  for (const [index, [where, input, before, , why, file]] of ROWS.entries()) {
    await t.test(`${where} | ${input} (before: ${before})`, () => {
      const item = byPath(result, trees[index]);
      const there = [item.action, fs.existsSync(trees[index]), listed.includes(trees[index])];
      if (why === GOES) { assert.deepEqual(there, ['removed', false, false], item.reason); return; }
      assert.deepEqual(there, ['keep', true, true], item.reason);
      assert.match(item.reason, why);
      assert.ok(fs.existsSync(path.join(trees[index], 'src', 'keep.txt')), 'nothing went');
      if (file) assert.equal(fs.readFileSync(path.join(trees[index], file), 'utf8'), OWN);
    });
  }
});
