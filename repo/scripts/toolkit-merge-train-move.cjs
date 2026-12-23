'use strict';

// How every merge train step that moves the train's branch and writes its manifest does both or neither
// (toolkit-merge-train.cjs build, join, catchup and eject). The failure it prevents: a manifest naming commits its
// branch lacks, or a branch its manifest does not describe, verifies as no train, so a plain retry is refused.

const fs = require('node:fs');

// `git(cwd, args, { allowFail })`: the merge train's own. The step it returns moves `branch` to `head`, then writes
// `manifest` to `file` (none: a build with no --out); when the file cannot be written, the branch goes back.
const trainMover = git => (cwd, branch, head, manifest, file) => {
  const ref = `refs/heads/${branch}`;
  const before = git(cwd, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true }).stdout;
  git(cwd, ['branch', '--force', branch, head]);
  if (!file) return;
  try { fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`); } catch (error) {
    git(cwd, before ? ['branch', '--force', branch, before] : ['update-ref', '-d', ref, head]);
    throw error;
  }
};

module.exports = { trainMover };
