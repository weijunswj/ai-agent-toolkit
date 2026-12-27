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
// The settings of this worktree alone.
const setting = (tree, name, value) => { git(shared.w.main, 'config', 'extensions.worktreeConfig', 'true'); git(tree, 'config', '--worktree', name, value); };
const tries = (tree, ...args) => assert.throws(() => git(tree, ...args), /notes/);
const DAY = 86400;
// Moves of the record that lie so many days back, the last ones first, as if somebody had worked there then.
const daysAgo = (tree, ...days) => {
  const log = place(tree, 'logs/HEAD');
  const moves = fs.readFileSync(log, 'utf8').trimEnd().split('\n').reverse();
  fs.writeFileSync(log, `${moves.map((move, index) => move.replace(/> \d+ /, `> ${Math.floor(Date.now() / 1000) - (days[index] ?? days.at(-1)) * DAY} `)).reverse().join('\n')}\n`);
};
// Two sets of notes on one commit that cannot be merged without somebody.
const notesMerge = (tree) => {
  const mine = `--ref=mine-${path.basename(tree)}`;
  const other = `other-${path.basename(tree)}`;
  git(tree, 'notes', mine, 'add', '-m', 'mine', 'HEAD');
  git(tree, 'notes', `--ref=${other}`, 'add', '-m', 'theirs', 'HEAD');
  tries(tree, 'notes', mine, 'merge', other);
};
const NO_COMMIT = '1'.repeat(40);
const place = (tree, name) => path.resolve(tree, git(tree, 'rev-parse', '--git-path', name));

// Each reason that Git's record of the folder gives ends with the other way out.
const COMMIT = /^commit ([0-9a-f]{7}), which its Git record names, is not on any branch, tag or remote; to keep it, name it with git branch <name> \1, and run the clean-up again\. Once nobody needs it, git worktree remove --force takes the folder away$/;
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
  ['no commit is held here only', 'only a ref of the folder names it', 'lost', { act: tree => git(tree, 'update-ref', 'refs/worktree/kept', loose(tree)) }, /^only this folder has the ref refs\/worktree\/kept\. Once nobody needs it/],
  ['no commit is held here only', 'only the place before the last big move names it', 'lost', { act: tree => git(tree, 'update-ref', 'ORIG_HEAD', loose(tree)) }, COMMIT],
  ['no commit is held here only', 'made and left right after the look', 'lost', { late: tree => away(tree, () => commit(tree)) }, COMMIT],
  ['no commit is held here only', 'git gc cut the move that made it, and left the one away from it', 'lost', { act: (tree) => {
    away(tree, () => commit(tree));
    // The moves before that stay, as they do while the branch has their commits.
    daysAgo(tree, 20, 40, 0);
    git(tree, 'reflog', 'expire', 'HEAD');
    const moves = fs.readFileSync(place(tree, 'logs/HEAD'), 'utf8').trimEnd().split('\n').map(move => move.split(' '));
    const [from] = moves.at(-1);
    assert.ok(moves.length > 1 && !moves.some(([before], index) => before === from && index < moves.length - 1) && !git(tree, 'log', '--walk-reflogs', '--format=%H', 'HEAD').includes(from), 'only the left side of a move names it');
  } }, COMMIT],
  ['no commit is held here only', 'somebody took the move that made it out of the record', 'lost', { act: (tree) => { away(tree, () => commit(tree)); git(tree, 'reflog', 'delete', 'HEAD@{1}'); } }, COMMIT],
  ['no commit is held here only', 'a line of that record is damaged', 'lost', { act: (tree) => { away(tree, () => commit(tree)); const log = place(tree, 'logs/HEAD'); const moves = fs.readFileSync(log, 'utf8').split('\n'); moves[2] = '\0'.repeat(moves[2].length); fs.writeFileSync(log, moves.join('\n')); } }, UNREAD],
  ['no commit is held here only', 'that record is gone', 'lost', { act: (tree) => { away(tree, () => commit(tree)); fs.rmSync(place(tree, 'logs/HEAD')); } }, UNREAD],
  ['no commit is held here only', 'only a name of their own in the folder has it', 'lost', { act: tree => git(tree, 'update-ref', 'KEEP_HEAD', loose(tree)) }, COMMIT],
  ['no commit is held here only', 'only a name of another form has it', 'lost', { act: tree => git(tree, 'update-ref', 'MY-WORK', loose(tree)) }, COMMIT],
  ['no commit is held here only', 'only the moves of such a name have it', 'lost', { act: (tree) => { const at = ['-c', 'core.logAllRefUpdates=always', 'update-ref', '-m', 'work', 'KEEP_HEAD']; git(tree, ...at, loose(tree)); git(tree, ...at, 'HEAD'); } }, COMMIT],
  ['no commit is held here only', 'git does not have it any more, and the place before the last big move names it', 'same', { act: tree => fs.writeFileSync(place(tree, 'ORIG_HEAD'), `${NO_COMMIT}\n`) }, GOES],
  ['no commit is held here only', 'git does not have it any more, and a move names it', 'same', { act: (tree) => { const log = place(tree, 'logs/HEAD'); const [first] = fs.readFileSync(log, 'utf8').split('\n'); fs.appendFileSync(log, [[git(tree, 'rev-parse', 'HEAD'), NO_COMMIT], [NO_COMMIT, git(tree, 'rev-parse', 'HEAD')]].map(([from, to]) => `${from} ${to}${first.slice(81)}\n`).join('')); } }, GOES],
  ['no commit is held here only', 'the last message only speaks of it', 'same', { act: tree => fs.writeFileSync(place(tree, 'COMMIT_EDITMSG'), `This reverts commit ${loose(tree)}.\n`) }, GOES],
  ['no commit is held here only', 'only the list of what was fetched there names it', 'lost', { act: tree => git(tree, 'fetch', '--quiet', shared.w.storeDir, 'main') }, COMMIT],
  ['no commit is held here only', 'it was fetched from the remote, which has it', 'same', { act: tree => git(tree, 'fetch', '--quiet', 'origin') }, GOES],
  ['no commit is held here only', 'a branch has it', 'same', { act: tree => away(tree, () => { commit(tree); git(tree, 'branch', 'kept-by-a-branch'); }) }, GOES],
  ['no commit is held here only', 'a tag has it', 'same', { act: tree => away(tree, () => { commit(tree); git(tree, 'tag', 'kept-by-a-tag'); }) }, GOES],

  ['no step of git is under way', 'a stopped rebase that holds an edit', 'lost', { act: (tree) => { put(tree, 'work.txt'); git(tree, '-c', 'sequence.editor=echo break >', 'rebase', '--quiet', '--interactive', '--autostash', 'HEAD~1'); } }, /^a step of Git is not finished in it, .*\(rebase-merge\)\. Once nobody needs it/],
  ['no step of git is under way', 'a search for a bad commit', 'lost', { act: tree => git(tree, 'bisect', 'start') }, /^a step of Git is not finished in it, .*\(BISECT_START\)\. Once nobody needs it/],
  ['no step of git is under way', 'a merge that changes no file, not committed yet', 'lost', { act: tree => git(tree, 'merge', '--quiet', '--no-commit', '--strategy=ours', 'lane/another') }, /^a step of Git is not finished in it, .*\(MERGE_HEAD\)\. Once nobody needs it/],
  ['no step of git is under way', 'the repository of a submodule is kept with it', 'lost', { act: tree => put(place(tree, 'modules'), 'sub', 'HEAD') }, /^a step of Git is not finished in it, .*\(modules\)\. Once nobody needs it/],

  ['no step of git is under way', 'a merge of notes that waits for somebody', 'lost', { act: notesMerge }, /^a step of Git is not finished in it, .*\(NOTES_MERGE_PARTIAL\)/],
  ['no step of git is under way', 'a note by hand that a merge of notes left', 'lost', { act: tree => put(place(tree, 'NOTES_MERGE_WORKTREE'), 'a-note') }, /^a step of Git is not finished in it, .*\(NOTES_MERGE_WORKTREE\)/],
  ['no step of git is under way', 'a merge of notes that was given up', 'same', { act: (tree) => { notesMerge(tree); git(tree, 'notes', 'merge', '--abort'); assert.ok(fs.existsSync(place(tree, 'NOTES_MERGE_WORKTREE'))); } }, GOES],
  ['no step of git is under way', 'a patch they were editing by hand', 'lost', { act: tree => put(place(tree, 'ADD_EDIT.patch')) }, /^a step of Git is not finished in it, .*\(ADD_EDIT\.patch\)/],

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

  // An edit in this folder, while Git compares a clean copy of it.
  ['git looks at this folder', 'its own settings name a copy of it', 'words', { act: (tree) => { const copy = path.join(shared.w.base, 'copy'); fs.cpSync(tree, copy, { recursive: true, filter: from => path.basename(from) !== '.git' }); setting(tree, 'core.worktree', copy); put(tree, 'work.txt'); } }, /^its Git settings make Git look at another folder$/, 'work.txt'],
  ['git looks at this folder', 'its own settings name a folder in it', 'words', { act: tree => setting(tree, 'core.worktree', path.join(tree, 'src')) }, /^its Git settings make Git look at another folder$/],
  ['git looks at this folder', 'its own settings say that it has no files', 'same', { act: tree => setting(tree, 'core.bare', 'true') }, /^its state could not be read/],
  ['git looks at this folder', 'its own settings name this very folder', 'same', { act: tree => setting(tree, 'core.worktree', tree) }, GOES],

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
