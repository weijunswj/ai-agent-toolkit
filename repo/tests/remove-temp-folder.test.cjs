'use strict';

// The shared test temp-folder cleanup retries while a file in the folder is held, on every Node
// version, and fails loudly once its deadline passes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { HOLD_FILE, removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { removeHeld } = require('../scripts/toolkit-held-remove.cjs');

// On Windows another process holds the file with no sharing, as Windows can hold a just-run exe;
// elsewhere a plain open never blocks a delete, so the remove simply succeeds at once.
test('a folder with a file another process holds open is removed once the hold ends', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'held-cleanup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'held.bin');
  fs.writeFileSync(file, 'held');
  const holder = spawn(process.execPath, ['-e', HOLD_FILE, file], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const exited = once(holder, 'exit');
  try {
    await Promise.race([once(holder.stdout, 'data'), exited.then(([code]) => { throw new Error(`the holder exited (${code}) before holding the file`); })]);
    if (process.platform === 'win32') assert.throws(() => fs.rmSync(file, { force: true }), { code: /^(EBUSY|EPERM)$/ }, 'the file is really held');
    removeTempFolder(dir);
    assert.equal(fs.existsSync(dir), false, 'the folder goes once the hold ends');
  } finally {
    await exited;
  }
});

// A stand-in rmSync that throws the given codes in turn, then removes nothing and returns.
function failingRm(t, codes) {
  const calls = [];
  t.mock.method(fs, 'rmSync', (target, options) => {
    calls.push({ target, options, at: Date.now() });
    const code = codes[Math.min(calls.length - 1, codes.length - 1)];
    if (code) throw Object.assign(new Error(`${code}: held, rm '${target}'`), { code });
  });
  return calls;
}

test('each code fs.rmSync maxRetries retries is retried about every 100 ms until the remove succeeds', (t) => {
  const calls = failingRm(t, ['EBUSY', 'EPERM', 'ENOTEMPTY', 'EMFILE', 'ENFILE', null]);
  removeTempFolder('held-folder');
  assert.equal(calls.length, 6);
  assert.deepEqual(calls[0].options, { recursive: true, force: true });
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i - 1].at >= 90, `retry ${i} waited ${calls[i].at - calls[i - 1].at} ms`);
});

test('a file still held at the deadline fails loudly, naming the folder, the time and the error', (t) => {
  const calls = failingRm(t, ['EPERM']);
  const start = Date.now();
  assert.throws(() => removeTempFolder('held-folder', { timeoutMs: 300 }), (error) => {
    assert.equal(error.code, 'EPERM');
    assert.match(error.message, /^Could not remove the test temp folder held-folder: still failing after 300 ms of retries \(EPERM: held, rm 'held-folder'\)$/);
    assert.equal(error.cause.code, 'EPERM');
    return true;
  });
  const took = Date.now() - start;
  assert.ok(took >= 300 && took < 2000, `gave up after ${took} ms`);
  assert.ok(calls.length >= 3 && calls.length <= 6, `${calls.length} tries`);
});

test('any other error is thrown at once, untouched', (t) => {
  const calls = failingRm(t, ['EACCES']);
  assert.throws(() => removeTempFolder('held-folder'), (error) => error.code === 'EACCES' && error.message === "EACCES: held, rm 'held-folder'");
  assert.equal(calls.length, 1);
});

// The scripts' own removals (repo/scripts/toolkit-held-remove.cjs, which this helper uses) take their
// own file system, kind of removal and name.
test('a script removal passes its own file system and options, names what it removes, and never retries a missing path', () => {
  const calls = [];
  const files = { rmSync: (target, options) => { calls.push({ target, options }); throw Object.assign(new Error(`EBUSY: held, rm '${target}'`), { code: 'EBUSY' }); } };
  assert.throws(() => removeHeld('a-scrap', { fs: files, recursive: false, force: false, timeoutMs: 150, what: 'the scrap' }), (error) => {
    assert.equal(error.code, 'EBUSY');
    assert.match(error.message, /^Could not remove the scrap a-scrap: still failing after 150 ms of retries \(EBUSY: held, rm 'a-scrap'\)$/);
    return true;
  });
  assert.ok(calls.length >= 2, `${calls.length} tries`);
  assert.deepEqual(calls[0], { target: 'a-scrap', options: { recursive: false, force: false } });
  const missing = path.join(os.tmpdir(), `held-remove-missing-${process.pid}`);
  const started = Date.now();
  assert.throws(() => removeHeld(missing, { force: false }), { code: 'ENOENT' });
  assert.ok(Date.now() - started < 1000, 'a missing path is not retried');
});

test('a check run before each retry can stop the retries, and is not run before the first try', (t) => {
  const calls = failingRm(t, ['EBUSY', 'EBUSY', 'EBUSY', null]);
  let checks = 0;
  const changed = new Error('it changed');
  assert.throws(() => removeHeld('a-scrap', { beforeRetry: () => { checks += 1; if (checks === 2) throw changed; } }), (error) => error === changed);
  assert.deepEqual([calls.length, checks], [2, 2], 'stopped before the third try');
  t.mock.restoreAll();
  const done = failingRm(t, ['EBUSY', null]);
  checks = 0;
  removeHeld('a-scrap', { beforeRetry: () => { checks += 1; } });
  assert.deepEqual([done.length, checks], [2, 1], 'one check, before the one retry');
});

// The lines of a script's code (comments left out) that name maxRetries: a key, quoted or not, the
// shorthand `{ maxRetries }` and a computed key, on one line or across lines. Quoted strings are read
// first in the same pass and kept, so a `/*` or `//` inside one (a glob such as '/**', a URL) is not
// taken for a comment; only real comments are blanked, line breaks kept so line numbers hold.
function maxRetriesUses(source) {
  const code = source.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (token) => (/^['"`]/.test(token) ? token : token.replace(/[^\n]/g, ' ')));
  return code.split(/\r?\n/).flatMap((line, index) => (/\bmaxRetries\b/.test(line) ? [index + 1] : []));
}

test('the maxRetries check finds every form of the option and skips comments', () => {
  for (const [name, source] of [
    ['a plain key', 'fs.rmSync(dir, { recursive: true, maxRetries: 5 });'],
    ['a quoted key', "fs.rmSync(dir, { recursive: true, 'maxRetries': 5 });"],
    ['a double-quoted key with a space', 'fs.rmSync(dir, { "maxRetries" : 5 });'],
    ['the shorthand', 'const maxRetries = 5;\nfs.rmSync(dir, { recursive: true, maxRetries });'],
    ['the shorthand across lines', 'fs.rmSync(dir, {\n  recursive: true,\n  maxRetries,\n});'],
    ['a computed key', "fs.rmSync(dir, { ['maxRetries']: 5 });"],
    ['after a string holding a glob', "const globs = ['**/*.md'];\nfs.rmSync(dir, { maxRetries: 5 });\n/* a later comment */"],
    ['after a URL string on the same line', "const url = 'https://example.com'; fs.rmSync(dir, { maxRetries: 5 });"],
    ['the review plant, after a /** string and before a block comment', "if (have === '/**') return true;\nfs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });\n/* a later comment */"],
  ]) assert.notDeepEqual(maxRetriesUses(source), [], name);
  for (const [name, source] of [
    ['a line comment', "// rmSync's maxRetries gives up at once on Node 24\nremoveHeld(dir);"],
    ['a trailing comment', 'removeHeld(dir); // not maxRetries: 5'],
    ['a block comment', '/* the wait maxRetries: 10 x 200 ms gave\n   on Node 22 */\nremoveHeld(dir);'],
  ]) assert.deepEqual(maxRetriesUses(source), [], name);
  assert.deepEqual(maxRetriesUses('a;\n/* x\n y */ b({ maxRetries });'), [3], 'line numbers survive a block comment');
});

// CI runs Node 22, where rmSync's own maxRetries still outlasts the short holds the tests use, so a
// script going back to it would pass every held-file test there and fail only on Node 24.
test('no script removes with fs.rmSync maxRetries again (it gives up on a held file at once on Node 24)', () => {
  const scripts = path.join(__dirname, '..', 'scripts');
  const found = [];
  for (const entry of fs.readdirSync(scripts, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    for (const line of maxRetriesUses(fs.readFileSync(file, 'utf8'))) found.push(`${path.relative(scripts, file).replace(/\\/g, '/')}:${line}`);
  }
  assert.ok(fs.existsSync(path.join(scripts, 'toolkit-held-remove.cjs')), 'the shared removal is where this test looks');
  assert.deepEqual(found, [], `use removeHeld from repo/scripts/toolkit-held-remove.cjs instead of maxRetries in: ${found.join(', ')}`);
});
