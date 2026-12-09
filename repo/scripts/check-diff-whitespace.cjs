#!/usr/bin/env node
'use strict';

// Whitespace check for the change under review: every commit from the base to HEAD plus any
// uncommitted edits (`git diff --check <base>`). A plain `git diff --check` on a clean CI checkout
// compares nothing. The base is DIFF_BASE when set (CI: the pull request base, or the previous main
// tip on a push to main); otherwise it is where HEAD left origin/main.

const { spawnSync } = require('node:child_process');
const { diffBase } = require('./toolkit-diff-base.cjs');

function git(args, options = {}) {
  return spawnSync('git', args, { encoding: 'utf8', windowsHide: true, ...options });
}

function resolveBase(environment = process.env) {
  return diffBase({ git, environment });
}

function main() {
  let base;
  try { base = resolveBase(); }
  catch (error) { process.stderr.write(`The whitespace check: ${error.message}\n`); return 2; }
  const result = git(['diff', '--check', base], { stdio: 'inherit' });
  if (result.status === 0) process.stdout.write(`Whitespace check passed against ${base.slice(0, 12)}.\n`);
  return result.status === null ? 1 : result.status;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ resolveBase, main });
