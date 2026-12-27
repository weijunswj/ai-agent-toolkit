'use strict';

// The break list of what toolkit cleanup takes as safe in a worktree's Git record and in Git's own list of changes: each
// place in toolkit-worktree-remove.cjs that lets something through, with inputs that meet its condition and must still
// keep the folder, and some that must let it go. One row per input, as in toolkit-cleanup-worktree.test.cjs: [place,
// input, what main did before, what somebody does there, the right answer]. Before: 'lost' (the folder went, with the
// work), 'stays' (it was kept for good for no reason), 'words' (it stayed, with a reason less plain) or 'same'.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GOES, OWN, away, commit, eachRow, loose, place, put, shared } = require('./support/cleanup-rows.cjs');
const { git, world } = require('./support/cleanup-world.cjs');

const HEAD_LOG = 'logs/HEAD';
const emptied = tree => fs.writeFileSync(place(tree, HEAD_LOG), '');
// A file, a list of files and the text of a tag that nothing names yet, in words of this row alone.
const text = tree => `${OWN} ${path.basename(tree)}`;
const loosely = tree => fs.writeFileSync(path.join(tree, 'loose'), text(tree));
const file = tree => { loosely(tree); const id = git(tree, 'hash-object', '-w', 'loose'); fs.rmSync(path.join(tree, 'loose')); return id; };
const files = (tree) => {
  loosely(tree); git(tree, 'add', 'loose');
  const id = git(tree, 'write-tree');
  git(tree, 'reset', '--quiet', '--hard');
  return id;
};
const tagText = (tree, of = 'HEAD') => { const name = `tag-${path.basename(tree)}`; git(tree, 'tag', '--annotate', '-m', OWN, name, of); const id = git(tree, 'rev-parse', name); git(tree, 'tag', '--delete', name); return id; };
const named = make => ({ act: tree => git(tree, 'update-ref', 'MY-WORK', make(tree)) });
const logged = (tree, id) => { const at = ['-c', 'core.logAllRefUpdates=always', 'update-ref', '-m', 'work', 'MY-WORK']; git(tree, ...at, id); git(tree, ...at, 'HEAD'); };
// A file that Git compares without its lines that start with "out", as a notebook without its results.
const notebook = (tree, name = 'model.nb') => {
  const { main } = shared.w;
  git(main, 'config', 'filter.strip.clean', 'sed -e /^out/d');
  fs.mkdirSync(path.join(main, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(main, '.git', 'info', 'attributes'), '*.nb filter=strip\n');
  const at = path.join(tree, name);
  fs.writeFileSync(at, 'in 1\n');
  git(tree, 'add', name); commit(tree); git(tree, 'push', '--quiet');
  return at;
};

const THING = /^([0-9a-f]{7}), a file, a list of files or a tag text that its Git record names, is not on any branch, tag or remote; to keep it, name it with git tag <name> \1, and run the clean-up again\. Once nobody needs it, git worktree remove --force takes the folder away$/;
const COMMIT = /^commit [0-9a-f]{7}, which its Git record names, is not on any branch, tag or remote; to keep it, name it/;
const MISSING = /^which commits it was on could not be read \(its record of moves is missing\)/;
const DAMAGED = /^which commits it was on could not be read \(its record of moves is damaged\)/;
const DIRTY = /^it has uncommitted changes or untracked files$/;

const EMPTY = 'an empty record of moves names nothing';
const THINGS = 'a name that is no commit is saved elsewhere';
const LIST = 'git status shows no edit';
const ROWS = [
  [EMPTY, 'git emptied it, as it does after some weeks', 'stays', { act: tree => git(tree, 'reflog', 'expire', '--expire=now', '--expire-unreachable=now', 'HEAD') }, GOES],
  [EMPTY, 'it is empty, and the place before the last big move names a commit', 'words', { act: (tree) => { git(tree, 'update-ref', 'ORIG_HEAD', loose(tree)); emptied(tree); } }, COMMIT],
  [EMPTY, 'it is empty, and the moves of a name of their own have a commit', 'words', { act: (tree) => { logged(tree, loose(tree)); emptied(tree); } }, COMMIT],
  [EMPTY, 'it is empty, and somebody works there again', 'same', { act: (tree) => { emptied(tree); away(tree, () => commit(tree)); } }, COMMIT],
  [EMPTY, 'it is gone', 'words', { act: tree => fs.rmSync(place(tree, HEAD_LOG)) }, MISSING],
  [EMPTY, 'the folder with it is gone', 'words', { act: tree => fs.rmSync(path.dirname(place(tree, HEAD_LOG)), { recursive: true }) }, MISSING],
  [EMPTY, 'a folder is in its place', 'words', { act: (tree) => { const at = place(tree, HEAD_LOG); fs.rmSync(at); fs.mkdirSync(at); } }, MISSING],
  [EMPTY, 'only empty lines are in it', 'words', { act: tree => fs.writeFileSync(place(tree, HEAD_LOG), '\n\n') }, DAMAGED],
  [EMPTY, 'a stopped write left zeros in it', 'same', { act: tree => fs.writeFileSync(place(tree, HEAD_LOG), '\0'.repeat(80)) }, DAMAGED],

  [THINGS, 'a file', 'lost', named(file), THING],
  [THINGS, 'a list of files', 'lost', named(files), THING],
  [THINGS, 'the text of a tag', 'lost', named(tagText), THING],
  [THINGS, 'the text of a tag on another tag', 'lost', named(tree => { const inner = tagText(tree); return tagText(tree, inner); }), THING],
  [THINGS, 'a file that only the moves of the name have', 'lost', { act: tree => logged(tree, file(tree)) }, THING],
  [THINGS, 'a file, beside a name of a commit that a branch has', 'lost', { act: (tree) => { git(tree, 'update-ref', 'ORIG_HEAD', 'HEAD~1'); git(tree, 'update-ref', 'MY-WORK', file(tree)); } }, THING],
  [THINGS, 'a file that only work put aside in the repository has', 'lost', { act: (tree) => { const id = file(tree); put(tree, 'work.txt'); git(tree, 'stash', '--quiet'); git(tree, 'update-ref', 'MY-WORK', id); } }, THING],
  [THINGS, 'a file of a commit that a branch has', 'same', named(tree => git(tree, 'rev-parse', 'HEAD:work.txt')), GOES],
  [THINGS, 'the list of files of a commit that a branch has', 'same', named(tree => git(tree, 'rev-parse', 'HEAD^{tree}')), GOES],
  [THINGS, 'a file that they named with a tag, as the line says', 'same', { act: (tree) => { const id = file(tree); git(tree, 'update-ref', 'MY-WORK', id); git(tree, 'tag', 'kept-file', id); } }, GOES],
  [THINGS, 'the text of a tag that is still there', 'same', { act: (tree) => { git(tree, 'tag', '--annotate', '-m', OWN, 'kept-text'); git(tree, 'update-ref', 'MY-WORK', git(tree, 'rev-parse', 'kept-text')); } }, GOES],

  [LIST, 'an edit that a filter of git takes out', 'lost', { act: tree => fs.appendFileSync(notebook(tree), 'out 1\n') }, DIRTY],
  [LIST, 'such an edit, in a file whose times are put back', 'lost', { act: (tree) => { const at = notebook(tree); const { atime, mtime } = fs.statSync(at); fs.appendFileSync(at, 'out 1\n'); fs.utimesSync(at, atime, mtime); } }, DIRTY],
  [LIST, 'such an edit, where their settings show no new files', 'lost', { act: (tree) => { const at = notebook(tree); git(tree, 'config', 'status.showUntrackedFiles', 'no'); fs.appendFileSync(at, 'out 1\n'); } }, DIRTY],
  [LIST, 'such an edit, made right after the look', 'same', { act: tree => notebook(tree), late: tree => fs.appendFileSync(path.join(tree, 'model.nb'), 'out 1\n') }, /^something changed in it while it was being removed$/],
  [LIST, 'a file with such a filter and no edit', 'same', { act: tree => notebook(tree) }, GOES],
];

test('what a worktree\'s Git record or Git\'s own list of changes holds alone keeps it, and nothing else does', eachRow(ROWS));

test('the way out that a kept worktree\'s line names ends it', (t) => {
  const w = world(t);
  const line = (tree) => { const { out } = w.cli(['apply', '--path', tree, '--store', w.storeDir]); return out; };
  const gone = 'cleaned: 1 worktree (evidence store read back)\n';
  const edited = w.worktree('edited'); put(edited, 'work.txt');
  assert.match(line(edited), /uncommitted changes or untracked files\. Once nobody needs it, git worktree remove --force takes the folder away; if Git refuses that, run git worktree repair in the main folder of the repository first\n$/);
  git(w.main, 'worktree', 'remove', '--force', edited);
  const locked = w.worktree('locked'); git(w.main, 'worktree', 'lock', locked);
  assert.match(line(locked), /the worktree is locked\. Once nobody needs the lock, git worktree unlock takes it off\n$/);
  git(w.main, 'worktree', 'unlock', locked);
  assert.equal(line(locked), gone);
  const cut = w.worktree('cut'); fs.rmSync(path.join(cut, '.git'));
  assert.match(line(cut), /whose Git pointer file is missing, so its state cannot be read\. git worktree repair, run in the main folder of the repository, writes that file again\n$/);
  git(w.main, 'worktree', 'repair');
  assert.equal(line(cut), gone);
  const unpushed = w.worktree('unpushed', { push: false });
  assert.match(line(unpushed), /its commit is not on any remote\. Push it to a branch there, and run this again\. Once nobody needs it, git worktree remove --force takes the folder away\n$/);
  git(unpushed, 'push', '--quiet', '--set-upstream', 'origin', 'lane/unpushed');
  assert.equal(line(unpushed), gone);
  const thing = w.worktree('thing'); git(thing, 'update-ref', 'MY-WORK', file(thing));
  const [, id] = /name it with git tag <name> ([0-9a-f]{7}),/.exec(line(thing));
  git(thing, 'tag', 'kept', id);
  assert.equal(line(thing), gone);
  assert.equal(git(w.main, 'cat-file', 'blob', 'kept'), text(thing));
});
