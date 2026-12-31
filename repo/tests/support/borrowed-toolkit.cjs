'use strict';

// A Toolkit checkout a test makes itself, so it holds what it needs in a clone of one commit too: a new
// Git folder that borrows this checkout's objects (nothing is copied) and gets its own commits, each with
// this checkout's files, some of them put back to an older text or left out.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { quietGit } = require('./quiet-git.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const WHO = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };

class BorrowedToolkit {
  #made = new Set();

  // `dir` is an empty folder the caller removes; `from` the checkout whose objects are borrowed.
  constructor(dir, { from = ROOT } = {}) {
    this.root = dir;
    this.from = from;
    this.git(['init', '--quiet', '-b', 'main']);
    quietGit(this.root);
    fs.writeFileSync(path.join(dir, '.git', 'objects', 'info', 'alternates'), `${this.#pathOf('objects')}\n`);
  }

  // A clone of one commit says in this file that its oldest commit's parents are not there. A history that
  // goes on into the borrowed one must say so too, or Git stops at the missing parent. One made here from
  // its first commit on is whole, and stays without it.
  #goOnFrom() {
    const shallow = this.#pathOf('shallow');
    if (fs.existsSync(shallow)) fs.copyFileSync(shallow, path.join(this.root, '.git', 'shallow'));
  }

  #pathOf(name) { return path.resolve(this.from, this.git(['rev-parse', '--git-path', name], { cwd: this.from })); }

  git(args, { cwd = this.root, input, env = {} } = {}) {
    const result = spawnSync('git', args, { cwd, input, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, env: { ...process.env, ...WHO, ...env } });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  }

  // A commit of the borrowed checkout's files. `files` maps a path to its text there, or to null for a
  // file that commit does not have.
  commit(message, { parents = [], files = {} } = {}) {
    let tree = this.git(['rev-parse', 'HEAD^{tree}'], { cwd: this.from });
    if (Object.keys(files).length) {
      const env = { GIT_INDEX_FILE: path.join(this.root, '.git', 'commit-index') };
      this.git(['read-tree', tree], { env });
      for (const [file, text] of Object.entries(files)) {
        assert.notEqual(this.git(['ls-files', '--', file], { env }), '', `${file} is a file of the Toolkit`);
        if (text === null) this.git(['rm', '--cached', '--quiet', '--', file], { env });
        else this.git(['update-index', '--cacheinfo', `100644,${this.git(['hash-object', '-w', '--stdin'], { input: text })},${file}`], { env });
      }
      tree = this.git(['write-tree'], { env });
    }
    if (parents.some(parent => !this.#made.has(parent))) this.#goOnFrom();
    const made = this.git(['commit-tree', tree, ...parents.flatMap(parent => ['-p', parent]), '-m', message]);
    this.#made.add(made);
    return made;
  }

  // Checks out `head`, with its origin/main at `main` (null: it has none).
  at(head, main = head) {
    this.git(['update-ref', 'refs/heads/main', head]);
    if (main) this.git(['update-ref', 'refs/remotes/origin/main', main]);
    return this;
  }
}

module.exports = Object.freeze({ BorrowedToolkit });
