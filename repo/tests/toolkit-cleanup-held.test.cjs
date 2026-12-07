'use strict';

// toolkit cleanup and a file another process holds in a scrap: the wait, the re-check of the scrap
// before each retry, and what is reported when the hold ends, the scrap changes or it goes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { world, byPath } = require('./support/cleanup-world.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');

// Windows can hold a file in a scrap for a moment (a virus scan, an editor letting go). Node 24's
// rmSync maxRetries gives up on a held file at once (Node 22 retries), so cleanup retries on any
// version, and a scrap still held at the deadline is reported failed, never counted as cleaned.
test('a scrap with a file another process holds open is removed once the hold ends', async t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-held');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  fs.writeFileSync(path.join(folder, 'held.bin'), 'held'); // there before cleanup looks, as a held file is
  const seen = holdOnRemove(t, folder);
  let done;
  try { done = w.apply({ paths: [folder] }); } finally { await seen.hold?.released; }
  assert.equal(seen.target, folder, 'the scrap was removed while held');
  assert.equal(byPath(done, folder).action, 'removed');
  assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 2, folders: 1, branches: 0 }]);
  assert.equal(fs.existsSync(folder), false);
});

test('a scrap still held when the wait ends is reported failed with its error and counted nowhere', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-stuck');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  let tries = 0;
  const stuck = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => { if (path.resolve(item) !== folder) return target.rmSync(item, options); tries += 1; throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${item}'`), { code: 'EPERM' }); }
    : target[key]) });
  // Each retry first checks the scrap again (a few Git reads, over a second apart on a loaded
  // machine), so this asks only that it retried within the wait; the 100 ms pace of the retries is
  // the shared removal's own test (remove-temp-folder.test.cjs).
  const started = Date.now();
  const done = w.apply({ paths: [folder] }, { fs: stuck, heldWaitMs: 1500 });
  assert.ok(Date.now() - started >= 1500, 'it waited for the hold to end');
  assert.ok(tries >= 2, `tried ${tries} times`);
  assert.deepEqual([byPath(done, folder).action, byPath(done, folder).reason], ['failed', 'EPERM']);
  assert.deepEqual([done.failed, done.cleaned], [[folder], { worktrees: 0, files: 0, folders: 0, branches: 0 }]);
  assert.equal(fs.existsSync(path.join(folder, 'a.txt')), true);
});

// While cleanup waits out a held file, something else can write into the scrap. The scrap is checked
// again before each retry, so one that changed is kept with what is left in it, never removed with it.
// The first try of each case fails as a held file does, after `during` runs (the other writer, or
// the part of the scrap that try removed); later tries remove for real.
// A folder in `unreadable` cannot be listed, as one the user has no rights to.
function heldOnce(folder, during, { unreadable = new Set() } = {}) {
  let tries = 0;
  const files = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => {
      if (path.resolve(item) !== folder) return target.rmSync(item, options);
      tries += 1;
      if (tries > 1) return target.rmSync(item, options);
      during();
      throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${item}'`), { code: 'EPERM' });
    }
    : key === 'readdirSync'
      ? (item, ...rest) => { if (unreadable.has(path.resolve(item))) throw Object.assign(new Error(`EACCES: permission denied, scandir '${item}'`), { code: 'EACCES' }); return target.readdirSync(item, ...rest); }
      : target[key]) });
  return { files, tries: () => tries };
}

const unreadable = new Set();
for (const [name, during, reason] of [
  ['a new file', folder => fs.writeFileSync(path.join(folder, 'new.txt'), 'written while held\n'), /changed while cleanup waited/],
  ['a new folder', folder => fs.mkdirSync(path.join(folder, 'more')), /changed while cleanup waited/],
  ['a changed file', folder => fs.writeFileSync(path.join(folder, 'a.txt'), 'edited while held, now longer\n'), /changed while cleanup waited/],
  ['a file changed only in its modified time', folder => { const later = new Date(Date.now() + 60000); fs.utimesSync(path.join(folder, 'a.txt'), later, later); }, /changed while cleanup waited/],
  ['a removed name back as a folder', folder => { fs.rmSync(path.join(folder, 'a.txt')); fs.mkdirSync(path.join(folder, 'a.txt')); }, /changed while cleanup waited/],
  ['an entry it cannot read', folder => { const locked = path.join(folder, 'locked'); fs.mkdirSync(locked); unreadable.add(locked); }, /part of it could not be read/],
  ['a link', folder => { const away = `${folder}-away`; fs.mkdirSync(away); fs.symlinkSync(away, path.join(folder, 'away'), 'junction'); }, /it holds a link/],
]) {
  test(`a held scrap that gets ${name} before the retry is kept, not removed`, t => {
    const w = world(t);
    const folder = path.join(w.main, '.tmp', 'run-changed');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
    const held = heldOnce(folder, () => during(folder), { unreadable });
    const done = w.apply({ paths: [folder] }, { fs: held.files, heldWaitMs: 2000 });
    assert.equal(held.tries(), 1, 'no retry after the change');
    assert.equal(byPath(done, folder).action, 'keep');
    assert.match(byPath(done, folder).reason, reason);
    assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 0, folders: 0, branches: 0 }]);
    assert.equal(fs.existsSync(folder), true, 'the scrap and what was written into it are kept');
  });
}

test('a held scrap that only lost what the first try removed is still removed on the retry', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-partial');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  for (const name of ['a.txt', 'b.txt', path.join('sub', 'c.txt')]) fs.writeFileSync(path.join(folder, name), name);
  const held = heldOnce(folder, () => fs.rmSync(path.join(folder, 'sub'), { recursive: true }));
  const done = w.apply({ paths: [folder] }, { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 2);
  assert.equal(byPath(done, folder).action, 'removed');
  assert.deepEqual([done.failed, done.cleaned], [[], { worktrees: 0, files: 3, folders: 1, branches: 0 }]);
  assert.equal(fs.existsSync(folder), false);
});

test('a held scrap that something else removes while cleanup waits is reported gone, not kept', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-taken');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const held = heldOnce(folder, () => fs.rmSync(folder, { recursive: true }));
  const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 1, 'no retry once it is gone');
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n', 'not listed as kept or failed');
});

test('a held scrap that something else removes with the whole scratch root while cleanup waits is reported gone, not kept', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-taken');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const held = heldOnce(folder, () => fs.rmSync(path.join(w.main, '.tmp'), { recursive: true }));
  const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 1, 'no retry once it is gone');
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n', 'not listed as kept or failed');
});

test('a held scrap that something else removes with a folder above it while cleanup waits is reported gone, not kept', t => {
  const w = world(t);
  const outer = path.join(w.main, '.tmp', 'outer');
  const folder = path.join(outer, 'run-taken');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const held = heldOnce(folder, () => fs.rmSync(outer, { recursive: true }));
  const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: held.files, heldWaitMs: 2000 });
  assert.equal(held.tries(), 1, 'no retry once it is gone');
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n', 'not listed as kept or failed');
});

// Only a missing path is gone. A scrap whose own entry cannot be read while cleanup waits (lstat
// fails with a permission error) may still be on disk, so it is kept and listed with why.
for (const [code, gone] of [['EPERM', false], ['EACCES', false], ['ENOTDIR', true]]) {
  test(`a held scrap whose lstat fails with ${code} while cleanup waits is ${gone ? 'reported gone' : 'kept and listed, not reported gone'}`, t => {
    const w = world(t);
    const folder = path.join(w.main, '.tmp', 'run-unreadable');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
    let failing = false;
    const held = heldOnce(folder, () => { failing = true; });
    const files = new Proxy(held.files, { get: (target, key) => (key === 'lstatSync'
      ? (item, ...rest) => { if (failing && path.resolve(item) === folder) throw Object.assign(new Error(`${code}: lstat '${item}'`), { code }); return target.lstatSync(item, ...rest); }
      : target[key]) });
    const said = w.cli(['apply', '--path', folder, '--store', w.storeDir], { fs: files, heldWaitMs: 2000 });
    assert.equal(held.tries(), 1, 'no retry');
    assert.equal(said.code, 0, said.err);
    assert.equal(fs.existsSync(folder), true);
    if (gone) assert.equal(said.out, 'cleaned: nothing (evidence store read back)\n');
    else {
      assert.ok(said.out.includes(folder), said.out);
      assert.ok(said.out.includes(`could not be read (${code})`), said.out);
    }
  });
}

// The snapshot walks as far as the pre-delete check does, so a scrap of exactly that many entries
// that nothing touched is still removed once the hold ends. The entries are listed, not written.
test('a held scrap of exactly the walk limit of entries that did not change is removed on the retry', t => {
  const w = world(t);
  const folder = path.join(w.main, '.tmp', 'run-full');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'a.txt'), 'x');
  const one = fs.lstatSync(path.join(folder, 'a.txt'));
  const names = Array.from({ length: 50000 }, (_, index) => `f${index}`);
  const held = heldOnce(folder, () => {});
  const files = new Proxy(held.files, { get: (target, key) => (key === 'readdirSync'
    ? (item, ...rest) => (path.resolve(item) === folder ? names : target.readdirSync(item, ...rest))
    : key === 'lstatSync'
      ? (item, ...rest) => (path.dirname(path.resolve(item)) === folder ? one : target.lstatSync(item, ...rest))
      : target[key]) });
  const done = w.apply({ paths: [folder] }, { fs: files, heldWaitMs: 2000 });
  assert.equal(byPath(done, folder).files, 50000, 'the pre-delete walk counted every entry');
  assert.equal(held.tries(), 2);
  assert.equal(byPath(done, folder).action, 'removed');
  assert.equal(fs.existsSync(folder), false);
});

test('a held single-file scrap that is edited before the retry is kept', t => {
  const w = world(t);
  const file = path.join(w.main, '.tmp', 'held.log');
  fs.writeFileSync(file, 'x');
  let tries = 0;
  const files = new Proxy(fs, { get: (target, key) => (key === 'rmSync'
    ? (item, options) => {
      if (path.resolve(item) !== file) return target.rmSync(item, options);
      tries += 1;
      if (tries > 1) return target.rmSync(item, options);
      fs.appendFileSync(file, 'more written while held\n');
      throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${item}'`), { code: 'EBUSY' });
    }
    : target[key]) });
  const done = w.apply({ paths: [file] }, { fs: files, heldWaitMs: 2000 });
  assert.equal(tries, 1);
  assert.deepEqual([byPath(done, file).action, byPath(done, file).kind], ['keep', 'file']);
  assert.match(byPath(done, file).reason, /changed while cleanup waited/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'xmore written while held\n');
});
