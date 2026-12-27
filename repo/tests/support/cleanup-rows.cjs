'use strict';

// Rows for toolkit cleanup: what somebody does in a worktree, and whether cleanup may take it. One row per input:
// [place, input, what cleanup did before, { act, late }, the reason it stays or GOES, a file of somebody that stays].
// Git is real, in one throwaway world: each row has a worktree of its own, and one run of cleanup meets them all.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { byPath, git, world } = require('./cleanup-world.cjs');

const OWN = 'of a person';
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); };
const commit = (tree, ...more) => git(tree, 'commit', '--quiet', '--allow-empty', '-m', 'work', ...more);
// A commit that nothing names yet.
const loose = tree => git(tree, 'commit-tree', '-m', 'work', 'HEAD^{tree}');
// Somebody works on no branch for a moment, then goes back to the branch of the folder.
const away = (tree, work) => { const branch = git(tree, 'branch', '--show-current'); git(tree, 'checkout', '--quiet', '--detach'); work(); git(tree, 'checkout', '--quiet', branch); };
const place = (tree, name) => path.resolve(tree, git(tree, 'rev-parse', '--git-path', name));

const GOES = null;
// The world of the rows that run now.
const shared = {};
// One run over a worktree per row. `act` is done before it, `late` right after its last look at the folder.
function cleaned(t, ROWS) {
  const w = world(t);
  shared.w = w;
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

const eachRow = ROWS => async (t) => {
  const { trees, result, listed } = cleaned(t, ROWS);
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
};

module.exports = Object.freeze({ GOES, OWN, away, commit, eachRow, loose, place, put, shared });
