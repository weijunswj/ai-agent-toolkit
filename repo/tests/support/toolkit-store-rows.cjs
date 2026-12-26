'use strict';

// The table the break list tests of toolkit store share: one world, one row after the other, each with the state it
// starts from, the command, what it must say and what it must leave. Real Git against a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { git, world, merging, heldBack, fresh, theirs } = require('./toolkit-store-world.cjs');

const save = (...files) => ['save', ...files.flatMap(file => ['--path', file]), '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];
const at = (w, file) => path.join(w.dir, ...file.split('/'));
const read = (w, file) => (fs.existsSync(at(w, file)) ? fs.readFileSync(at(w, file), 'utf8') : null);
const staged = w => git(w.dir, 'diff', '--cached', '--name-only', '--no-renames');
const DIED = { status: 3221225794, stdout: '', stderr: '' };
const LATE = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
const fails = (w, match, result) => { w.hooks.onCall = args => (match(args) ? result : undefined); };
// Another writer, once, right before the first Git step of one of these names.
const during = (w, steps, write) => { let met = false; w.hooks.onCall = ([step]) => { if (!met && steps.includes(step)) { met = true; write(); } return undefined; }; };
// What the store holds before the row.
const held = (w, files) => { theirs(w, r => { for (const [file, text] of Object.entries(files)) r.put(file, text); }); fresh(w); };
// Files the store holds that a disk may not be able to: a link, or two names that are one here.
const heldInGit = (w, entries) => {
  git(w.other, 'pull', '--quiet', '--ff-only', 'origin', 'main');
  const blob = git(w.other, 'rev-parse', 'HEAD:archives/old/kept.md');
  for (const [mode, file] of entries) git(w.other, 'update-index', '--add', '--cacheinfo', `${mode},${blob},${file}`);
  git(w.other, 'commit', '--quiet', '-m', 'held'); git(w.other, 'push', '--quiet', 'origin', 'main');
  for (const dir of [w.other, w.dir]) git(dir, 'config', 'core.symlinks', 'false');
  git(w.other, 'reset', '--quiet', '--hard');
  fresh(w);
};

// Another computer's commit of these texts, made in the store itself, so that no disk folds two names into one.
const heldApart = (w, files) => {
  const names = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const step = (args, input) => { const ran = spawnSync('git', ['--git-dir', w.remote, ...args], { encoding: 'utf8', input, env: { ...process.env, ...names, GIT_INDEX_FILE: path.join(w.base, 'apart-index') } }); assert.equal(ran.status, 0, ran.stderr); return ran.stdout.trim(); };
  step(['read-tree', 'main']);
  step(['update-index', '-z', '--index-info'], Object.entries(files).map(([file, text]) => `100644 ${step(['hash-object', '-w', '--stdin'], text)}\t${file}\0`).join(''));
  step(['update-ref', 'refs/heads/main', step(['commit-tree', step(['write-tree']), '-p', 'main', '-m', 'apart'])]);
};

const apart = (w, files) => { heldApart(w, files); fresh(w); };
const texts = (w, files) => Object.entries(files).every(([file, text]) => w.remoteFile(file) === text);
const config = (w, text) => fs.writeFileSync(path.join(w.home, '.gitconfig'), text);
// The file gets another text of the same length, and its time stays the one Git remembers.
const quietly = (w, file, text) => {
  const when = new Date(Date.UTC(2020, 0, 1));
  git(w.dir, 'config', 'core.trustctime', 'false'); // Linux has one more time, which no program can set
  fs.utimesSync(at(w, file), when, when); git(w.dir, 'update-index', '--refresh');
  w.write(file, read(w, file).includes('\r\n') ? text.replace(/\n/g, '\r\n') : text); fs.utimesSync(at(w, file), when, when);
};

const merge = branch => ['merge-branch', '--branch', branch, '--message', 'm'];
// A branch of the store with these files changed or moved, made on the store's tip as it is now.
const branch = (w, name, act) => {
  git(w.other, 'fetch', '--quiet', 'origin'); git(w.other, 'checkout', '--quiet', '--force', '-B', name, 'origin/main');
  act({ put: (file, text) => fs.writeFileSync(path.join(w.other, file), text), mv: (from, to) => git(w.other, 'mv', from, to) });
  git(w.other, 'add', '-A'); git(w.other, 'commit', '--quiet', '-m', name); git(w.other, 'push', '--quiet', 'origin', name); git(w.other, 'checkout', '--quiet', 'main');
  return merge(name);
};
// A folder with an edit of one file that is committed here and not sent yet: what a step meets that moves that folder.
const keptEdit = (w, R) => { held(w, { [`${R}/f/x.md`]: 'x\n', [`${R}/f/y.md`]: 'y\n' }); w.write(`${R}/f/x.md`, 'edited\n'); heldBack(w, save(`${R}/f/x.md`)); return move(`${R}/f`, `${R}/g`); };

// Asks every row and lists each wrong one, so one run shows them all.
function ask(t, rows) {
  const w = world(t);
  const wrong = [];
  for (const [index, [place, input, , arrange, said, holds, extra = {}]] of rows.entries()) {
    const R = `archives/r${index}`;
    fresh(w);
    const argv = arrange(w, R);
    const tip = w.remoteTip();
    let run;
    try { run = w.act(argv, extra); } catch (error) { run = { code: null, result: { stopped: `crash: ${error.message}` } }; }
    w.hooks.onCall = null;
    const line = run.code === 0 ? 'done' : run.result.stopped;
    if (said === 'done' ? run.code !== 0 : run.code !== 1 || !said.test(line)) wrong.push(`${place} | ${input} | ${line}`);
    else if (!holds(w, R, w.remoteTip() === tip, tip, run)) wrong.push(`${place} | ${input} | ${line} | but what it left is wrong`);
    // Nothing of a row stays for the next one: `fresh` takes back files only.
    fs.rmSync(path.join(w.home, '.gitconfig'), { force: true });
    fs.rmSync(path.join(w.dir, '.git', 'index.lock'), { force: true });
    if (merging(w)) git(w.dir, 'merge', '--abort');
    for (const entry of git(w.dir, 'ls-files', '-v').split('\n')) if (!/^[HM] /.test(entry)) git(w.dir, 'update-index', '--no-assume-unchanged', '--no-skip-worktree', '--', entry.slice(2));
  }
  assert.deepEqual(wrong, []);
}
const unsent = (w, R, same) => same && staged(w) === '';

// Whether this disk takes capital and small letters as the same, as Windows and macOS do.
function foldsLetters() {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-letters-'));
  try { return fs.existsSync(path.join(path.dirname(probe), path.basename(probe).toUpperCase())); } finally { fs.rmdirSync(probe); }
}

module.exports = { save, move, at, read, staged, DIED, LATE, fails, during, held, heldInGit, heldApart, apart, texts, config, quietly, merge, branch, keptEdit, ask, unsent, foldsLetters };
