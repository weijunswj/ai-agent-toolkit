'use strict';

// Whether a pull request's head moved only by clean merges of the default branch, proved by git in the clone on
// this computer (#1808). The turn-end owed check (toolkit-owed-live-reads.cjs) asks it for a pull request at the
// round cap, where the gate rules ask such a merge for green checks and no further review. The failure it prevents:
// on 14 Dec 2026 two pull requests with two G2 verdicts each were said to need a review after GitHub's own merge of
// main, since the GitHub comparisons that judge it took 7 to 19 seconds against the read's 8.
//
// True only when all of it is shown here: every commit on the first-parent path from the new head back to the
// reviewed one is a merge of two parents, each second parent is on the default branch as last fetched, and git
// makes each merge again with the same result (`git show --remerge-diff` prints nothing: no conflict, and nothing
// slipped into the merge). Anything else, a commit this clone does not hold and a git that fails included, is false:
// not proved, so the caller's own rule stands. `late` says the time ran out, so false then means not judged, as on a
// busy computer. It only reads, and fetches nothing.

const { spawnSync } = require('node:child_process');

const SHA = /^[0-9a-f]{40}$/;
// As the carry reader's limit (programme-owner-steps.cjs MAX_CARRY_COMMITS).
const MAX_MERGES = 20;

class LocalMainMerges {
  #root;
  #run;
  #clock;
  #budgetMs;
  #deadline = null;
  #late = false;
  // `budgetMs` is shared by every question this object is asked, from the first one on.
  constructor({ root, budgetMs, run = spawnSync, clock = Date.now }) {
    this.#root = root;
    this.#budgetMs = budgetMs;
    this.#run = run;
    this.#clock = clock;
  }

  // Whether git ran out of time for any question so far.
  get late() { return this.#late; }

  // Git's output, or null when it failed or the time is up.
  #git(args) {
    this.#deadline ??= this.#clock() + this.#budgetMs;
    const left = this.#deadline - this.#clock();
    if (left <= 0) { this.#late = true; return null; }
    const result = this.#run('git', ['-C', this.#root, '--no-optional-locks', ...args], { encoding: 'utf8', windowsHide: true, timeout: left, maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } });
    if (result?.error?.code === 'ETIMEDOUT') this.#late = true;
    return !result || result.error || result.status !== 0 ? null : String(result.stdout);
  }

  // Whether every commit from `from` (the reviewed head) to `to` is a clean merge of `branch`.
  only(from, to, branch) {
    if (!SHA.test(String(from)) || !SHA.test(String(to)) || from === to || typeof branch !== 'string' || !branch) return false;
    const listed = this.#git(['rev-list', '--first-parent', '--parents', `--max-count=${MAX_MERGES + 1}`, to, `^${from}`]);
    const merges = (listed || '').split('\n').filter(Boolean).map(line => line.trim().split(' '));
    if (!merges.length || merges.length > MAX_MERGES || merges.some(commit => commit.length !== 3)) return false;
    // One unbroken path that ends at the reviewed head.
    if (merges.some(([sha], index) => sha !== (index ? merges[index - 1][1] : to)) || merges.at(-1)[1] !== from) return false;
    if (this.#git(['rev-list', '--max-count=1', ...merges.map(([, , second]) => second), `^refs/remotes/origin/${branch}`]) !== '') return false;
    return this.#git(['show', '--remerge-diff', '--format=', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '--no-show-signature', '--no-notes', ...merges.map(([sha]) => sha)]) === '';
  }
}

module.exports = Object.freeze({ LocalMainMerges });
