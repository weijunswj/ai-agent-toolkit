'use strict';

// The hook test pack's sample repositories (repo/scripts/toolkit-hook-pack.cjs). Building one starts five to nine git
// programs, one after the other, while the other rows wait, and most rows ask for a repository another row has already
// had: 2,688 rows name 202 different ones. So each is built with git once, and every later row gets a copy of its `.git`
// folder. The failure it prevents: those programs took about a quarter of the pack's time on Windows, which put its jobs
// over their time budgets with every case passing.
//
// A copy is only ever taken of a repository with the same recipe, the whole of what the row says about it. The caller
// still writes the files of the working folder for every row, and does by itself whatever names the row's own folder
// (other working trees) or is done to one row only (staged files, damage).

const fs = require('node:fs');
const path = require('node:path');

class SampleRepositories {
  #dir; #kept = new Map(); #copies = 0;

  // `dir` holds the repositories to copy from; without it each one is built anew.
  constructor(dir = null) { this.#dir = dir; }

  // The repository of `recipe` (text; null for one that is always built) in the folder `work`. `git(args)` runs git there.
  open(recipe, work, git) {
    const folder = path.join(work, '.git');
    const kept = this.#kept.get(recipe);
    if (kept) fs.cpSync(kept.folder, folder, { recursive: true });
    let head = kept?.head;
    const run = args => { if (!kept) git(args); };
    return {
      isCopy: Boolean(kept),
      // Runs one git step of the recipe, which a copy already holds.
      git: run,
      // The branch and its commits. `write(files)` writes a commit's files, for a copy too. With `mainAtFirst` the first
      // commit is also origin's main as this folder last fetched it.
      commit: ({ branch, commits, write, mainAtFirst }) => {
        run(['checkout', '--quiet', '-B', branch]);
        for (const [index, commit] of commits.entries()) {
          write(commit.files);
          run(['add', '-A']);
          run(['commit', '--quiet', '--allow-empty', '-m', commit.message || 'fixture commit']);
          if (mainAtFirst && index === 0) run(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
        }
      },
      head: () => (head ??= git(['rev-parse', 'HEAD']).trim()),
      // Keeps this repository as it now stands, for the next row of the same recipe.
      keep: () => {
        if (kept || recipe === null || this.#dir === null) return;
        const copy = path.join(this.#dir, String(this.#copies += 1));
        // Git's own example hooks are two thirds of a new repository's files, and it never runs them.
        const isExample = file => path.dirname(file) === path.join(folder, 'hooks') && file.endsWith('.sample');
        fs.cpSync(folder, copy, { recursive: true, filter: file => !isExample(file) });
        this.#kept.set(recipe, { folder: copy, head });
      },
    };
  }
}

module.exports = Object.freeze({ SampleRepositories });
