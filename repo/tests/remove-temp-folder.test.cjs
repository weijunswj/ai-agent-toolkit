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

// A script with its real comments blanked, line breaks kept so line numbers hold. It is read left to
// right as JavaScript reads it, so a `/*` or `//` inside a quoted string (line continuations too), a
// template at any depth, the code in a template's `${}` or a regex literal (a glob such as '/**', a
// URL, /^refs\/heads\//) is not taken for a comment, and a quote or backtick inside a regex starts
// nothing. A `/` starts a regex where a value may start: at the start, after an operator, an opening
// bracket, a `}`, a keyword such as return, or a for-of's own `of`; after a name (`of` used as a plain
// name, and a keyword-spelled one after `.` or `#` such as `res.delete` or `this.#in`, included), a
// number, `)`, `]`, a string or a regex it is a division. A line comment also ends at U+2028 or
// U+2029, and `<!--`, or `-->` first on a line, starts one, as in a script.
// Known gap: a regex right after `)` (`if (x) /a/.test(y)`), or a division right after `}`, a postfix
// `++` or `--`, or `await` or `yield` used as a plain name, or a regex right after for-of's `of` when
// its binding is `await`, `yield` or `let` used as a plain name in a sloppy script
// (`for (var let of /a/g[Symbol.split](s))`), is read the other way, so a `//` in it can hide the rest
// of that line, a `/*` everything up to the next `*/`, and a backtick the comments after it, or code
// after a later template holding `//`. No script has one today.
// `of` is a keyword only as a for-of's own: at the top level of a `for (` or `for await (` head,
// right after its binding (a name, `]`, `}` or `)`), as in `for (const p of /,/[Symbol.split](s))`.
// Anywhere else it is a plain name. FOR_OF stands for that keyword; no name can be spelled so.
const FOR_OF = 'for-of';
const KEYWORDS_BEFORE_A_VALUE = new Set(['return', 'typeof', 'instanceof', 'case', 'do', 'else', 'in', 'void', 'new', 'delete', 'throw', 'yield', 'await', FOR_OF]);
const DECLARATIONS = new Set(['const', 'let', 'var']);
const NAME_CHAR = /[\p{ID_Continue}$]/u;
const LINE_ENDS = new Set(['\n', '\r', String.fromCodePoint(0x2028), String.fromCodePoint(0x2029)]);
function codeOnly(source) {
  const blank = (text) => text.replace(/[^\r\n]/g, ' ');
  const lineEnd = (from) => { let at = from; while (at < source.length && !LINE_ENDS.has(source[at])) at += 1; return at; };
  // The end of a regex literal that starts at `from`, or -1 when none closes on this line.
  const regexEnd = (from) => {
    let inClass = false;
    for (let at = from + 1; at < source.length; at += 1) {
      const c = source[at];
      if (c === '\n' || c === '\r') return -1;
      if (c === '\\') { if (source[at + 1] === '\n' || source[at + 1] === '\r') return -1; at += 1; } else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { at += 1; while (at < source.length && NAME_CHAR.test(source[at])) at += 1; return at; }
    }
    return -1;
  };
  let out = '';
  let last = ''; // the last code token: '' at the start, a name, a punctuator, or 'value' after a string, template or regex
  let newLine = true; // a line break since the last code token, so `-->` here starts a comment
  const open = []; // one entry per open template ('template') or `${}` (the depth of `{` inside it)
  const brackets = []; // one entry per open `(`, `[` or `{` in code: 'for' for a for head still before its `of`
  const bindingEnds = () => last === 'value' || last === ']' || last === '}' || last === ')' || (NAME_CHAR.test(last[0]) && !KEYWORDS_BEFORE_A_VALUE.has(last) && !DECLARATIONS.has(last));
  for (let at = 0; at < source.length;) {
    const c = source[at];
    const inside = open[open.length - 1];
    if (inside === 'template') {
      if (c === '\\') { out += source.slice(at, at + 2); at += 2; } else if (c === '`') { out += c; at += 1; open.pop(); last = 'value'; } else if (c === '$' && source[at + 1] === '{') { out += '${'; at += 2; open.push(0); last = '{'; } else { out += c; at += 1; }
      continue;
    }
    let end = -1;
    const lineComment = (c === '/' && source[at + 1] === '/') || (at === 0 && source.startsWith('#!')) || source.startsWith('<!--', at) || (newLine && source.startsWith('-->', at));
    if (lineComment) { end = lineEnd(at); out += blank(source.slice(at, end)); at = end; continue; }
    if (c === '/' && source[at + 1] === '*') {
      const close = source.indexOf('*/', at + 2);
      end = close < 0 ? source.length : close + 2;
      if ([...source.slice(at, end)].some(char => LINE_ENDS.has(char))) newLine = true;
      out += blank(source.slice(at, end)); at = end;
      continue;
    }
    if (/\s/.test(c)) { if (LINE_ENDS.has(c)) newLine = true; out += c; at += 1; continue; }
    newLine = false;
    if (c === "'" || c === '"') {
      end = at + 1;
      while (end < source.length && source[end] !== c && source[end] !== '\n' && source[end] !== '\r') end += source[end] !== '\\' ? 1 : source.startsWith('\r\n', end + 1) ? 3 : 2;
      if (source[end] === c) end += 1;
      out += source.slice(at, end); at = end; last = 'value';
      continue;
    }
    if (c === '`') { out += c; at += 1; open.push('template'); continue; }
    const valueMayStart = last === '' || KEYWORDS_BEFORE_A_VALUE.has(last) || (!NAME_CHAR.test(last[0]) && last !== ')' && last !== ']');
    if (c === '/' && valueMayStart && (end = regexEnd(at)) > 0) { out += source.slice(at, end); at = end; last = 'value'; continue; }
    if (NAME_CHAR.test(c)) {
      end = at;
      while (end < source.length && NAME_CHAR.test(source[end])) end += 1;
      const name = source.slice(at, end);
      if (last === '.' || last === '#') last = 'value'; // a property or private name is a value, even one spelled like a keyword
      else if (name === 'of' && brackets[brackets.length - 1] === 'for' && bindingEnds()) { brackets[brackets.length - 1] = null; last = FOR_OF; }
      else if (!(name === 'await' && last === 'for')) last = name; // `for await (` opens a for head too
      out += name; at = end;
      continue;
    }
    if (typeof inside === 'number' && c === '{') open[open.length - 1] += 1;
    if (typeof inside === 'number' && c === '}') { if (inside === 0) { open.pop(); out += c; at += 1; continue; } open[open.length - 1] -= 1; }
    if (c === '(' || c === '[' || c === '{') brackets.push(c === '(' && last === 'for' ? 'for' : null);
    else if (c === ')' || c === ']' || c === '}') brackets.pop();
    last = c;
    out += c; at += 1;
  }
  return out;
}

// The lines of a script's code (comments left out) that name maxRetries: a key, quoted or not, the
// shorthand `{ maxRetries }` and a computed key, on one line or across lines.
function maxRetriesUses(source) {
  const code = codeOnly(source);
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
    ['a string line continuation holding /*', "const s = 'one \\\ntwo /* three';\nfs.rmSync(dir, { maxRetries: 5 });\n/* a later comment */"],
    ['the same with Windows line ends', "const s = 'one \\\r\ntwo /* three';\r\nfs.rmSync(dir, { maxRetries: 5 });\r\n/* a later comment */"],
    ['a regex ending in an escaped slash, in the same call', "fs.rmSync(path.join(root, name.replace(/^refs\\/heads\\//, '')), { recursive: true, maxRetries: 5 });"],
    ['a regex class holding //', 'const r = /[//]/; fs.rmSync(dir, { maxRetries: 5 });'],
    ['a regex holding /*, then the next line', 'const r = /a\\/*/;\nfs.rmSync(dir, { maxRetries: 5 });\n/* a later comment */'],
    ['a regex after a keyword', "function f(s) { return /\\/\\//.test(s) && fs.rmSync(dir, { maxRetries: 5 }); }"],
    ['a regex holding a backtick, then a URL template', 'if (/[$`%]/.test(c)) return;\nconst u = `https://${h}`; fs.rmSync(dir, { maxRetries: 5 });'],
    ['a template nested in ${} holding /*', 'const s = `a ${`/*`} b`;\nfs.rmSync(dir, { maxRetries: 5 });\n/* a later comment */'],
    ['a template two deep, // in the middle one', 'const s = `a ${`b // ${`c`} d`} e`; fs.rmSync(dir, { maxRetries: 5 });'],
    ['a regex holding a backtick inside ${}, then a URL template', "const s = `a ${t.replace(/`/g, '')} b`; const u = `https://${h}`; fs.rmSync(dir, { maxRetries: 5 });"],
    ['a division, then a trailing comment', 'const h = a / b; fs.rmSync(dir, { maxRetries: 5 }); // c / d'],
    ['a division after a property named like a keyword', "const q = res.delete / 2; const s = '/'; const t = '//'; fs.rmSync(dir, { recursive: true, maxRetries: 5 });"],
    ['a division after a private name spelled like a keyword', "const q = this.#delete / 2; const s = '/'; const t = '//'; fs.rmSync(dir, { recursive: true, maxRetries: 5 });"],
    ['a division after of used as a plain name', "const q = n / of / 2; const s = '/'; const t = '//'; fs.rmSync(dir, { recursive: true, maxRetries: 5 });"],
    ["a regex holding a backtick right after for-of's of, then a URL template", "for (const p of /`/[Symbol.split]('x')) use(p);\nconst u = `https://h`; fs.rmSync(d, { maxRetries: 5 });"],
    ["a regex holding /* right after for-of's of, then the next line", "for (const p of /a\\/*b/[Symbol.split]('x')) use(p);\nfs.rmSync(d, { maxRetries: 5 });\n/* end */"],
    ["the same after a destructured binding and in for await", "async function f(s) { for await (const [a] of /`/g[Symbol.matchAll](s)) use(a); }\nconst u = `https://h`; fs.rmSync(d, { maxRetries: 5 });"],
    ['a division after of named in a for-of head and used in its body', "for (const of of list) { const q = of / 2; const s = '/'; const t = '//'; fs.rmSync(dir, { maxRetries: 5 }); }"],
    ['a regex holding a backtick right after the of of a parenthesised for-of binding', "for ((p) of /`/[Symbol.split]('x')) use(p);\nconst u = `https://h`; fs.rmSync(d, { maxRetries: 5 });"],
    ['a division after of used as a name inside a for head', "for (let i = of / 2; i < 3; i++) { const s = '/'; const t = '//'; fs.rmSync(dir, { maxRetries: 5 }); }"],
    ['a line comment ended by U+2028', `// note${String.fromCodePoint(0x2028)}fs.rmSync(dir, { maxRetries: 5 });`],
    ['a line comment ended by U+2029', `const a = 1; // note${String.fromCodePoint(0x2029)}fs.rmSync(dir, { maxRetries: 5 });`],
    ['a --> inside a line is code', 'while (i-->0) fs.rmSync(dir, { maxRetries: 5 });'],
  ]) assert.notDeepEqual(maxRetriesUses(source), [], name);
  for (const [name, source] of [
    ['a line comment', "// rmSync's maxRetries gives up at once on Node 24\nremoveHeld(dir);"],
    ['a trailing comment', 'removeHeld(dir); // not maxRetries: 5'],
    ['a block comment', '/* the wait maxRetries: 10 x 200 ms gave\n   on Node 22 */\nremoveHeld(dir);'],
    ['a comment after a regex ending in an escaped slash', "x.replace(/^a\\//, ''); // maxRetries: 5"],
    ['a comment after a regex holding a backtick', 'if (/[$`%]/.test(c)) return;\n// maxRetries: 5\nconst u = `x`;'],
    ['a comment after a regex holding a backtick inside ${}', "const s = `a ${t.replace(/`/g, '')} b`;\n// maxRetries: 5\nconst u = `x`;"],
    ['a comment after a regex holding a quote', "x.replace(/'/g, ''); // it's not maxRetries: 5"],
    ['a comment after a division', 'const h = (a) / 2; // maxRetries: 5'],
    ['a comment after a division by a property named like a keyword', 'const q = range.in / 2; // a /`b\nconst x = 1; // maxRetries: 5\nconst y = `z`;'],
    ['a comment after a division by a private name spelled like a keyword', 'const q = this.#in / 2; // a /`b\nconst x = 1; // maxRetries: 5\nconst y = `z`;'],
    ['a comment after a division by of used as a plain name', 'const q = n / of / 2; // a /`b\nconst x = 1; // maxRetries: 5\nconst y = `z`;'],
    ["a comment after a regex holding a backtick right after for-of's of", "for (const p of /`/[Symbol.split]('x')) use(p);\n// maxRetries: 5\nconst u = `y`;"],
    ['a comment after a regex right after the of of a parenthesised for-of binding', "for ((p) of /`/[Symbol.split]('x')) use(p);\n// maxRetries: 5\nconst u = `y`;"],
    ['a comment after a division by of named in a for-in head', 'for (const of in o) { const q = of / 2; } // a /`b\nconst x = 1; // maxRetries: 5\nconst y = `z`;'],
    ['an HTML-like open comment', 'removeHeld(dir); <!-- maxRetries: 5\nconst y = 1;'],
    ['an HTML-like close comment first on a line', 'removeHeld(dir);\n--> maxRetries: 5\nconst y = 1;'],
    ['an HTML-like close comment after a block comment', 'removeHeld(dir); /* a\n */ --> maxRetries: 5'],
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
