'use strict';

// Writes files as they were at a commit to a folder, through a temporary index beside it, so the checkout's own index and
// working tree are never touched. The hook pack's `--against` and toolkit-compare-main.cjs both read an older Toolkit this way.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The plugin content the hooks can reach: every host's manifest folder, the scripts and contracts, the skill scripts
// the hook modules load, and the CHANGELOG every installed copy ships (the turn-end check's neededRelease).
const installedPaths = root => [...fs.readdirSync(root).filter(name => /^\.[a-z]+-plugin$/.test(name)), 'repo/scripts', 'repo/contracts', 'repo/docs/CHANGELOG.md', 'skills', 'package.json'];

// `Unread` is the error a caller wants for a commit that git cannot read.
function checkoutAt({ root, commit, dest, paths, Unread = Error }) {
  const index = path.join(path.dirname(dest), 'against.index');
  const git = (args, input) => spawnSync('git', ['-C', root, ...args], { env: { ...process.env, GIT_INDEX_FILE: index }, input, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const read = git(['read-tree', commit]);
  if (read.status !== 0) throw new Unread(`Could not read ${commit}: ${String(read.stderr || read.error).trim()}`);
  const files = git(['ls-files', '-z', '--', ...paths]);
  if (files.status !== 0 || !files.stdout) throw new Error(`Could not list the files of ${commit}: ${String(files.stderr || files.error || `it has none of ${paths.join(', ')}`).trim()}`);
  const out = git(['checkout-index', `--prefix=${dest.replace(/\\/g, '/')}/`, '-z', '--stdin'], files.stdout);
  if (out.status !== 0) throw new Error(`Could not write the files of ${commit}: ${String(out.stderr || out.error).trim()}`);
}

module.exports = Object.freeze({ checkoutAt, installedPaths });
