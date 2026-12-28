'use strict';

// Copies of this checkout as an app installs it, for every test that needs one. The files come from the list setup
// compares by (toolkit-installed-files.cjs), so no test keeps a list of its own.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LIST_REL_PATH, listFor } = require('../../scripts/toolkit-installed-files.cjs');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const at = (root, rel) => path.join(root, ...rel.split('/'));
// Big folders a copy shares with the others, unless its test changes them.
const SHARED_FOLDERS = Object.freeze(['repo/contracts', 'repo/controller', 'repo/scripts', 'skills']);

const sourceList = () => JSON.parse(fs.readFileSync(at(repoRoot, LIST_REL_PATH), 'utf8'));
// Each folder is made once in a test process, the tests copy or link it, and nobody writes to it.
const made = new Map();
function once(name, fill) {
  if (!made.has(name)) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `toolkit-${name}-`));
    process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
    fill(root);
    made.set(name, root);
  }
  return made.get(name);
}

// Each of `files` that this checkout has.
function copyFiles(files, target) {
  for (const folder of new Set(files.map(rel => path.dirname(at(target, rel))))) fs.mkdirSync(folder, { recursive: true });
  for (const rel of files) if (fs.existsSync(at(repoRoot, rel))) fs.copyFileSync(at(repoRoot, rel), at(target, rel));
}

// A whole copy of what this checkout installs.
const sharedCopy = () => once('installed-copy', root => {
  const { folders, files } = sourceList();
  for (const folder of folders) fs.cpSync(at(repoRoot, folder), at(root, folder), { recursive: true });
  copyFiles(files.filter(rel => !folders.some(folder => rel.startsWith(`${folder}/`))), root);
});

// An installed copy at `target` from `source`. The shared folders are links, except the ones in `own`: name each
// folder the test changes.
function placeCopy(source, target, own = []) {
  for (const folder of SHARED_FOLDERS) {
    if (!fs.existsSync(at(source, folder))) continue;
    fs.mkdirSync(path.dirname(at(target, folder)), { recursive: true });
    if (own.includes(folder)) fs.cpSync(at(source, folder), at(target, folder), { recursive: true });
    else fs.symlinkSync(at(source, folder), at(target, folder), process.platform === 'win32' ? 'junction' : 'dir');
  }
  const list = at(source, LIST_REL_PATH);
  const alone = fs.existsSync(list) ? JSON.parse(fs.readFileSync(list, 'utf8')).files.filter(rel => !SHARED_FOLDERS.some(folder => rel.startsWith(`${folder}/`))) : [];
  for (const rel of ['.claude-plugin', '.codex-plugin', ...alone]) {
    if (fs.existsSync(at(source, rel))) fs.cpSync(at(source, rel), at(target, rel), { recursive: true });
  }
  return target;
}

// Adds the files a copy needs to run to `target`, beside whatever it already holds, and the list that fits the result.
// They are worked out from the code now, not taken from the written list: a pull request may load a new file. Of the
// skills it takes the scripts only.
function addRunningFiles(target) {
  fs.cpSync(once('running-files', root => {
    const list = listFor(repoRoot);
    const files = list.files.filter(rel => !rel.startsWith('skills/') || rel.endsWith('.cjs'));
    copyFiles(files, root);
    fs.writeFileSync(at(root, LIST_REL_PATH), `${JSON.stringify({ ...list, files }, null, 2)}\n`);
  }), target, { recursive: true, force: false });
}

module.exports = { SHARED_FOLDERS, addRunningFiles, placeCopy, sharedCopy };
