'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The session-start catch-up (toolkit-repo-catchup.cjs) with untracked files and the guards added
// with them: identical leftovers, untracked paths beside or in the way of the move, submodules,
// partial clones, a failing status or read-back, redirecting variables and a dropped filter. Real
// temporary repositories (support/repo-catchup-fixture.cjs), the fresh read injected, no network.
// Every git call each row makes is checked as it is made (record); the rest of the catch-up's rows
// are in toolkit-repo-catchup.test.cjs.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const catchup = require('../scripts/toolkit-repo-catchup.cjs');
const {
  ID, LEFTOVERS, MOVED, NOT_MOVED, bytesOf, commitFile, fixture, git, head, record, recorder, run, setupLeftovers, verbOf, writeFiles,
} = require('./support/repo-catchup-fixture.cjs');

test('24: untracked files the move adds with the same bytes are cleared and the checkout moves', t => {
  const f = fixture(t);
  const before = head(f.clone);
  const target = setupLeftovers(f);
  const { line } = run(f);
  assert.equal(head(f.clone), target);
  assert.equal(line, `Toolkit: brought local main up to date with origin/main (${before.slice(0, 7)} to ${target.slice(0, 7)}, 1 commit). Untracked copies of 3 files it adds, identical to the merged ones, were replaced by the tracked files: ${Object.keys(LEFTOVERS).sort().join(', ')}.`);
  assert.equal(git(f.clone, ['status', '--porcelain', '--untracked-files=all']), '');
  assert.deepEqual(bytesOf(f.clone, LEFTOVERS), LEFTOVERS);
});

test('25: one differing leftover or a tracked edit keeps the checkout, and every file stays as it was; an extra untracked file beside the leftovers does not', t => {
  for (const [label, change] of [
    ['differs', clone => fs.writeFileSync(path.join(clone, '.github', 'plain-text.json'), '{ "local": true }\n')],
    ['tracked edit', clone => fs.writeFileSync(path.join(clone, 'README.md'), 'local edit\n')],
  ]) {
    const f = fixture(t);
    const before = head(f.clone);
    setupLeftovers(f);
    change(f.clone);
    const kept = Object.fromEntries(git(f.clone, ['ls-files', '--others', '--exclude-standard']).split('\n').map(file => [file, fs.readFileSync(path.join(f.clone, file), 'utf8')]));
    const { line } = run(f);
    assert.equal(head(f.clone), before, label);
    assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', 'uncommitted changes'], label);
    for (const [file, text] of Object.entries(kept)) assert.equal(fs.readFileSync(path.join(f.clone, file), 'utf8'), text, `${label}: ${file}`);
  }
  // An extra untracked file in the same folder that the move does not add (this kept the checkout
  // before untracked paths outside the move stopped counting): the leftovers are cleared, it stays.
  const f = fixture(t);
  const before = head(f.clone);
  const target = setupLeftovers(f);
  fs.writeFileSync(path.join(f.clone, '.github', 'notes.md'), 'mine\n');
  assert.equal(run(f).line, `Toolkit: brought local main up to date with origin/main (${before.slice(0, 7)} to ${target.slice(0, 7)}, 1 commit). Untracked copies of 3 files it adds, identical to the merged ones, were replaced by the tracked files: ${Object.keys(LEFTOVERS).sort().join(', ')}.`);
  assert.equal(head(f.clone), target);
  assert.deepEqual(bytesOf(f.clone, LEFTOVERS), LEFTOVERS);
  assert.equal(fs.readFileSync(path.join(f.clone, '.github', 'notes.md'), 'utf8'), 'mine\n');
  assert.equal(git(f.clone, ['status', '--porcelain', '--untracked-files=all']), '?? .github/notes.md');
});

test('26: an untracked file the move does not add no longer keeps the checkout, and stays as it was', t => {
  const f = fixture(t);
  // The same bytes as a file already in the clone's commit: the move does not add it, so it is the
  // user's own file and is left alone (this kept the checkout before untracked paths outside the move
  // stopped counting).
  fs.writeFileSync(path.join(f.clone, 'copy-of-readme.md'), 'one\n');
  const target = f.behind(1);
  assert.match(run(f).line, /^Toolkit: brought local main up to date with origin\/main \([0-9a-f]{7} to [0-9a-f]{7}, 1 commit\)\.$/);
  assert.equal(head(f.clone), target);
  assert.equal(fs.readFileSync(path.join(f.clone, 'copy-of-readme.md'), 'utf8'), 'one\n');
});

test('27: a move that fails after the leftovers were cleared puts them back exactly', t => {
  const f = fixture(t);
  const before = head(f.clone);
  setupLeftovers(f);
  const spy = recorder();
  const failing = (args, options) => args.includes('merge') && args.includes('--ff-only') ? { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) } : spy.runGit(args, options);
  const line = catchup.catchUp(f.read(), { runGit: failing, controlRoot: f.control, environment: { ...process.env } });
  record(spy.calls);
  assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', 'git was busy or the move failed']);
  assert.equal(head(f.clone), before);
  assert.deepEqual(bytesOf(f.clone, LEFTOVERS), LEFTOVERS);
});

test('28: a leftover changed after the comparison is never removed, and the ones already cleared are put back', t => {
  // Each file in turn is edited between the comparison and the removal (the filter reads come after
  // the comparison and before the removal), so the files cleared before it are restored too.
  for (const edited of Object.keys(LEFTOVERS)) {
    const f = fixture(t);
    const before = head(f.clone);
    setupLeftovers(f);
    const spy = recorder();
    let compared = false;
    const late = (args, options) => {
      if (args.includes('cat-file')) compared = true;
      if (args.includes('check-attr') && compared) fs.writeFileSync(path.join(f.clone, edited), 'changed after the comparison\n');
      return spy.runGit(args, options);
    };
    const line = catchup.catchUp(f.read(), { runGit: late, controlRoot: f.control, environment: { ...process.env } });
    record(spy.calls);
    assert.ok(compared, `${edited}: the edit came after the comparison`);
    assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', 'uncommitted changes'], edited);
    assert.equal(head(f.clone), before, edited);
    assert.deepEqual(bytesOf(f.clone, LEFTOVERS), { ...LEFTOVERS, [edited]: 'changed after the comparison\n' }, edited);
  }
});

test('29: an untracked Toolkit scratch folder the move does not touch never keeps the checkout; a tracked change beside it still does', t => {
  const f = fixture(t);
  const before = head(f.clone);
  // More files than the leftover comparison ever reads, nested, as Toolkit's .tmp/ holds them.
  const scratch = {};
  for (let index = 0; index < 300; index += 1) scratch[`.tmp/run-${index % 10}/file-${index}.txt`] = `scratch ${index}\n`;
  writeFiles(f.clone, scratch);
  const target = f.behind(2);
  fs.writeFileSync(path.join(f.clone, 'README.md'), 'local edit\n');
  assert.deepEqual(NOT_MOVED.exec(run(f).line).slice(1), ['2', 'uncommitted changes'], 'a tracked change still keeps it');
  assert.equal(head(f.clone), before);
  fs.writeFileSync(path.join(f.clone, 'README.md'), 'one\n');
  assert.equal(run(f).line, `Toolkit: brought local main up to date with origin/main (${before.slice(0, 7)} to ${target.slice(0, 7)}, 2 commits).`);
  assert.equal(head(f.clone), target);
  assert.deepEqual(bytesOf(f.clone, scratch), scratch);
  assert.equal(git(f.clone, ['status', '--porcelain']), '?? .tmp/');
});

test('30: an untracked path the move would write over or into keeps the checkout unless it is an identical copy; one beside the move does not', t => {
  // One clone for every row, each row with its own names; a row's files are removed after it, so a
  // commit a held row left waiting arrives with a later row's move.
  const f = fixture(t);
  for (const { label, untracked, adds, moves } of [
    { label: 'a folder holding a file the move adds, with other bytes', untracked: { 'a/y': 'mine\n', 'a/z': 'mine too\n' }, adds: ['a/y'], moves: false },
    { label: 'a folder the move writes into, holding only other files', untracked: { 'b/z': 'mine\n' }, adds: ['b/y'], moves: true },
    { label: 'a file where the move adds a folder', untracked: { c: 'mine\n' }, adds: ['c/y'], moves: false },
    { label: 'a folder where the move adds a file', untracked: { 'd/q': 'mine\n' }, adds: ['d'], moves: false },
    { label: 'a name that differs only in case', untracked: { 'note.txt': 'mine\n' }, adds: ['NOTE.txt'], moves: false },
    { label: 'a folder that differs only in case, holding only other files', untracked: { 'Docs/a.md': 'mine\n' }, adds: ['docs/b.md'], moves: true },
  ]) {
    const before = head(f.clone);
    writeFiles(f.clone, untracked);
    const target = f.behind(1, adds);
    const { line } = run(f);
    if (moves) {
      assert.match(line, MOVED, label);
      assert.equal(head(f.clone), target, label);
    } else {
      assert.equal(NOT_MOVED.exec(line)[2], 'uncommitted changes', label);
      assert.equal(head(f.clone), before, label);
    }
    assert.deepEqual(bytesOf(f.clone, untracked), untracked, `${label}: the untracked files stay as they were`);
    for (const file of Object.keys(untracked)) {
      fs.rmSync(path.join(f.clone, file));
      // Then each folder it leaves empty; one that holds a tracked file the move brought stays.
      for (let folder = path.dirname(file); folder !== '.'; folder = path.dirname(folder)) { try { fs.rmdirSync(path.join(f.clone, folder)); } catch { break; } }
    }
    assert.equal(git(f.clone, ['status', '--porcelain']), '', `${label}: only the row's own files were removed`);
  }
});

test('31: a change inside a submodule, even only an untracked file there, keeps the checkout', t => {
  const f = fixture(t);
  const lib = path.join(f.root, 'lib');
  childProcess.execFileSync('git', ['init', '--quiet', '--initial-branch=main', lib], { windowsHide: true });
  commitFile(lib, 'lib.txt', 'lib\n', 'lib');
  git(f.seed, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', lib.replace(/\\/g, '/'), 'sub']);
  git(f.seed, [...ID, 'commit', '--quiet', '-m', 'add sub']);
  git(f.seed, ['push', '--quiet', f.origin, 'main']);
  git(f.clone, ['pull', '--quiet', '--ff-only']);
  git(f.clone, ['-c', 'protocol.file.allow=always', 'submodule', 'update', '--init', '--quiet']);
  // Only --ignore-submodules=none reports an untracked file inside a submodule.
  fs.writeFileSync(path.join(f.clone, 'sub', 'scratch.txt'), 'mine\n');
  const before = head(f.clone);
  f.behind(1);
  assert.deepEqual(NOT_MOVED.exec(run(f).line).slice(1), ['1', 'uncommitted changes']);
  assert.equal(head(f.clone), before);
  assert.equal(fs.readFileSync(path.join(f.clone, 'sub', 'scratch.txt'), 'utf8'), 'mine\n');
});

test('32: a partial clone, or any promisor remote, is not moved, and no git call that could read file contents runs', t => {
  const PARTIAL = 'it is a partial clone, so the move could download files';
  const BLOB_READERS = ['status', 'diff', 'cat-file', 'check-attr', 'merge'];
  const f = fixture(t);
  const before = head(f.clone);
  const target = f.behind(1);
  for (const [label, key, value] of [
    ['extensions.partialClone', 'extensions.partialClone', 'origin'],
    ['an origin promisor', 'remote.origin.promisor', 'true'],
    ['another remote as promisor', 'remote.fork.promisor', 'yes'],
  ]) {
    git(f.clone, ['config', key, value]);
    const { line, calls } = run(f);
    assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', PARTIAL], label);
    assert.match(line, /With the user's yes, the agent pulls it by hand\.$/, label);
    assert.equal(head(f.clone), before, label);
    assert.deepEqual(calls.filter(args => BLOB_READERS.includes(verbOf(args))), [], `${label}: no blob read ran`);
    git(f.clone, ['config', '--unset', key]);
  }
  // A promisor turned off is not a partial clone.
  git(f.clone, ['config', 'remote.origin.promisor', 'false']);
  assert.match(run(f).line, MOVED, 'a promisor turned off');
  assert.equal(head(f.clone), target);
  // A real clone with --filter=blob:none.
  git(f.origin, ['config', 'uploadpack.allowFilter', 'true']);
  const partial = path.join(f.root, 'partial');
  childProcess.execFileSync('git', ['clone', '--quiet', '--filter=blob:none', require('node:url').pathToFileURL(f.origin).href, partial], { windowsHide: true });
  const partialBefore = head(partial);
  f.behind(1);
  git(partial, ['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
  const { line, calls } = run(f, f.read(partial));
  assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', PARTIAL]);
  assert.equal(head(partial), partialBefore);
  assert.deepEqual(calls.filter(args => BLOB_READERS.includes(verbOf(args))), [], 'no blob read ran');
});

test('33: a git status that fails, or a HEAD that is not the target after the move, says git was busy', t => {
  const BUSY = 'git was busy or the move failed';
  const f = fixture(t);
  const before = head(f.clone);
  f.behind(1);
  const spy = recorder();
  const failing = (args, options) => verbOf(args) === 'status' ? { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) } : spy.runGit(args, options);
  const line = catchup.catchUp(f.read(), { runGit: failing, controlRoot: f.control, environment: { ...process.env } });
  record(spy.calls);
  assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', BUSY], 'status failed');
  assert.equal(head(f.clone), before);
  // The read-back after the move sees another commit than the one it moved to.
  const readBack = recorder();
  let movedYet = false;
  const lying = (args, options) => {
    if (movedYet && args.join(' ') === 'rev-parse --verify --quiet HEAD^{commit}') return { status: 0, stdout: Buffer.from(`${'c'.repeat(40)}\n`), stderr: Buffer.alloc(0) };
    const result = readBack.runGit(args, options);
    if (verbOf(args) === 'merge') movedYet = true;
    return result;
  };
  const after = catchup.catchUp(f.read(), { runGit: lying, controlRoot: f.control, environment: { ...process.env } });
  record(readBack.calls);
  assert.ok(movedYet, 'the move ran');
  assert.deepEqual(NOT_MOVED.exec(after).slice(1), ['1', BUSY], 'read-back');
});

test('34: GIT_DIR and the other redirecting variables never point the catch-up at another repository', t => {
  const f = fixture(t);
  const before = head(f.clone);
  const target = f.behind(1);
  // Another clone of the same origin, also behind: the one these variables point at.
  const other = path.join(f.root, 'other');
  childProcess.execFileSync('git', ['clone', '--quiet', f.origin, other], { windowsHide: true });
  git(other, ['reset', '--quiet', '--hard', before]);
  const environment = { ...process.env, GIT_DIR: path.join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: path.join(other, '.git', 'index') };
  assert.match(run(f, f.read(), { environment }).line, MOVED);
  assert.equal(head(f.clone), target, 'the session root moved');
  assert.equal(head(other), before, 'the other repository did not');
});

test('35: a move that removes a filter attribute (Git LFS) is not made either', t => {
  const f = fixture(t);
  commitFile(f.seed, '.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  commitFile(f.seed, 'big.bin', 'binary\n');
  git(f.seed, ['push', '--quiet', f.origin, 'main']);
  git(f.clone, ['pull', '--quiet', '--ff-only']);
  const before = head(f.clone);
  // The incoming commit drops the attribute and changes the file: only the checkout's attributes name it.
  git(f.seed, ['rm', '--quiet', '--', '.gitattributes']);
  commitFile(f.seed, 'big.bin', 'binary two\n', 'drop the filter');
  git(f.seed, ['push', '--quiet', f.origin, 'main']);
  git(f.clone, ['fetch', '--quiet', 'origin']);
  const { line } = run(f);
  assert.equal(head(f.clone), before);
  assert.match(line, /was not moved: files the move changes use a filter such as Git LFS\. With the user's yes, the agent pulls it by hand\.$/);
});

test('36: an ignored file at a path the move adds keeps the checkout and its bytes; ignored files beside the move do not', t => {
  // git's fast-forward replaces an ignored file when the incoming commit starts tracking its path.
  const f = fixture(t);
  fs.writeFileSync(path.join(f.clone, '.git', 'info', 'exclude'), '*.log\nbuild/\nout/\n');
  for (const { label, ignored, adds, moves } of [
    { label: 'an ignored file the move starts tracking', ignored: { 'secret.log': 'local secret\n' }, adds: ['secret.log'], moves: false },
    { label: 'a file in an ignored folder the move starts tracking', ignored: { 'build/a.txt': 'local build\n', 'build/b.txt': 'other\n' }, adds: ['build/a.txt'], moves: false },
    { label: 'an ignored folder the move writes into, holding only other files', ignored: { 'out/a.txt': 'local out\n' }, adds: ['out/b.txt'], moves: true },
    { label: 'an ignored file beside the move', ignored: { 'notes.log': 'mine\n' }, adds: ['other.txt'], moves: true },
  ]) {
    const before = head(f.clone);
    writeFiles(f.clone, ignored);
    const target = f.behind(1, adds);
    const { line } = run(f);
    if (moves) {
      assert.match(line, MOVED, label);
      assert.equal(head(f.clone), target, label);
    } else {
      assert.equal(NOT_MOVED.exec(line)[2], 'uncommitted changes', label);
      assert.equal(head(f.clone), before, label);
    }
    assert.deepEqual(bytesOf(f.clone, ignored), ignored, `${label}: the ignored files keep their bytes`);
    for (const file of Object.keys(ignored)) fs.rmSync(path.join(f.clone, file));
  }
});

test('37: should the check miss an ignored file in the way, git itself refuses to overwrite it', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.clone, '.git', 'info', 'exclude'), '*.log\n');
  fs.writeFileSync(path.join(f.clone, 'secret.log'), 'local secret\n');
  const before = head(f.clone);
  f.behind(1, ['secret.log']);
  // The status reads lose their ignored entries, as if the clash check had missed the file.
  const spy = recorder();
  const blind = (args, options) => {
    const result = spy.runGit(args, options);
    if (verbOf(args) !== 'status' || result.status !== 0) return result;
    const kept = result.stdout.toString('utf8').split('\0').filter(entry => entry && !entry.startsWith('!! '));
    return { ...result, stdout: Buffer.from(kept.length ? `${kept.join('\0')}\0` : '') };
  };
  const line = catchup.catchUp(f.read(), { runGit: blind, controlRoot: f.control, environment: { ...process.env } });
  record(spy.calls);
  assert.ok(spy.calls.some(args => verbOf(args) === 'merge'), 'the move ran');
  assert.deepEqual(NOT_MOVED.exec(line).slice(1), ['1', 'git was busy or the move failed']);
  assert.equal(head(f.clone), before);
  assert.equal(fs.readFileSync(path.join(f.clone, 'secret.log'), 'utf8'), 'local secret\n');
});
