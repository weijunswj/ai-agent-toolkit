'use strict';

// repo/scripts/toolkit-compare-main.cjs asks all checks of a table about each kind of command, on both sides, and its exit code
// says no more than was compared: made-up checks, S and T being the commands to stop. A file of its own, or the others would pass
// their time budget.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, reader, table } = require('./toolkit-compare-main-support.cjs');
const { readCases } = require('../scripts/toolkit-compare-texts.cjs');

const LOUD = '/loud S/.test(text)'; const SECOND = 'repo/scripts/second.cjs'; const FORMER = 'repo/scripts/former.cjs'; const ASK = 'repo/tests/ask.cjs'; const HELPER = 'repo/scripts/helper.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
const why = 'loud only prints.';
// Two checks: `starts` stops S, `closes` stops T but never saw `odd one T`. Each kind is asked of both.
const stops = (letter, more = '') => `module.exports = text => (/\\b${letter}\\b/.test(text)${more} ? 'r' : 'p');\n`;
const as = letter => `text => reader(text.replaceAll('X', '${letter}'))`;
const PAIR = [{ check: 'starts, a start', kind: 'a start', ask: as('S') }, { check: 'closes, a start', kind: 'a start', file: SECOND, ask: as('S') }, { check: 'closes, a close', kind: 'a close', file: SECOND, ask: as('T') }, { check: 'starts, a close', kind: 'a close', ask: as('T') }];
const pair = (extra = {}, readers = PAIR) => table({ ...readers[0], more: readers.slice(1), ...extra });
const MISSES = stops('T', ' && !/odd one T/.test(text)'); const BY_CHANCE = stops('S', ' || /odd one T/.test(text)');
const before = { [CASES]: forms([...FORMS, 'odd one X']), [READER]: BY_CHANCE, [SECOND]: MISSES, [TABLE]: pair() };
const TWO = PAIR.map(one => ({ ...one, settings: one.file ? ['shell', 'tab'] : ['shell'], ...(one.file ? { ask: `(text, names) => names.map(name => reader(text.replaceAll('X', '${one.kind === 'a close' ? 'T' : 'S'}') + ' #' + name)).join('')` } : { also: ['tab'], ask: `(text, names) => names.map(name => reader(text.replaceAll('X', '${one.kind === 'a close' ? 'T' : 'S'}') + ' #' + name)).join('')` }) }));
const other = (extra = {}) => table({ name: 'other', check: 'second check', file: SECOND, ...extra });

// [what is done, main's files, this checkout's, the exit code, what is said, options]
const ROWS = [
  // A loss that moves between checks.
  ['a close that only the other check stopped is lost with it', before, { [READER]: stops('S') }, 1, /a close \(shell\): \d+ texts read, main stops \d+ \([1-9]\d* of them only by another check than its own\), [1-9]\d* of them pass here\n {2}LOST \d+ with odd \(starts, a close: shell\): \["odd one X"[^\n]*; here it passes the closes and the starts\n/],
  ['a close that the other check still stops is not lost', { ...before, [READER]: stops('S'), [SECOND]: stops('T') }, { [READER]: BY_CHANCE, [SECOND]: MISSES }, 0, /a close \(shell\): \d+ texts read, main stops \d+ \(0 of them[^\n]* 0 of them pass here\nNothing that main stops/],
  ['a close that both stopped, and one alone still does', { ...before, [SECOND]: stops('T') }, { [READER]: stops('S'), [SECOND]: `${stops('T')}// changed\n` }, 0, /Nothing that main stops/],
  ['a loss inside one check is shown as before, beside a second check', before, { [READER]: stops('S', ` && !(${LOUD}) || /odd one T/.test(text)`) }, 1, /LOST \d+ with loud \(starts, a start: shell\)/],
  ['a loss in a setting where the other check is asked only here, and still stops it', { ...before, [TABLE]: pair({}, TWO), [SECOND]: stops('T') }, { [READER]: `${BY_CHANCE}// changed\n`, [SECOND]: stops('T', ' && !/odd one T.*#tab/.test(text)') }, 0, /Nothing that main stops/],
  ['the same loss, and the other check does not stop it there', { ...before, [TABLE]: pair({}, TWO), [SECOND]: stops('T') }, { [READER]: stops('S', ' || /odd one T.*#shell/.test(text)'), [SECOND]: stops('T', ' && !/odd one T/.test(text)') }, 1, /LOST \d+ with odd \(closes, a close: tab\)[^\n]*passes the closes and the starts\n/],
  ['meant names the check of main that stopped the text', before, { [READER]: stops('S'), [TABLE]: pair({ meant: [{ texts: ['odd one X'], where: ['closes, a close: shell'], why }] }) }, 1, /MEANT, but not lost \(closes, a close: shell\)[^]*LOST \d+ with odd/],
  // New, or only not found on main.
  ["a check asked for the first time through a test file that needs a script of this checkout", { [SECOND]: reader() }, { [SECOND]: reader(LOUD), [HELPER]: '', [ASK]: "require('../scripts/helper.cjs'); module.exports = require('../scripts/second.cjs');", [OTHER]: other({ asks: [ASK], open: "const reader = require('../ask.cjs'); return text => reader(text.replaceAll('X', 'S'));" }) }, 2, /the second check of main could not be loaded: Cannot find module '\.\.\/scripts\/helper\.cjs'/],
  ['one asked through a test file that `asks` does not name', { [SECOND]: reader() }, { [SECOND]: reader(LOUD), [ASK]: "module.exports = require('../scripts/second.cjs');", [OTHER]: other({ open: "const reader = require('../ask.cjs'); return text => reader(text.replaceAll('X', 'S'));" }) }, 2, /the second check of main could not be loaded: Cannot find module '\.\.\/ask\.cjs'/],
  ['one that needs a package main cannot find', { [SECOND]: `require('made-up-package');${reader()}` }, { [SECOND]: `require('made-up-package');${reader(LOUD)}`, 'node_modules/made-up-package/index.js': '', [OTHER]: other() }, 2, /the second check of main could not be loaded: Cannot find module 'made-up-package'/],
  ['one whose file has another name on main', { [FORMER]: reader() }, { [FORMER]: null, [SECOND]: reader(LOUD), [OTHER]: other() }, 2, /main has no repo\/scripts\/second\.cjs for the second check, but it has repo\/scripts\/former\.cjs, gone here/],
  ['one that names its former file, which only its new name asks', { [FORMER]: reader() }, { [FORMER]: null, [SECOND]: reader(LOUD), [OTHER]: other({ was: FORMER }) }, 2, /the second check of main could not be loaded/],
  ['one that names its former file and asks main there', { [FORMER]: reader() }, { [FORMER]: null, [SECOND]: reader(LOUD), [OTHER]: other({ was: FORMER, open: "let reader; try { reader = require('../../scripts/second.cjs'); } catch { reader = require('../../scripts/former.cjs'); } return text => reader(text.replaceAll('X', 'S'));" }) }, 1, /LOST \d+ with loud \(second check: shell\)/],
  ['one that names a former file main does not have', {}, { [SECOND]: reader(), [OTHER]: other({ was: FORMER }) }, 2, /the second check was in repo\/scripts\/former\.cjs, which main does not have/],
  ['a new one beside an unrelated script that is gone', { [FORMER]: '' }, { [FORMER]: null, [SECOND]: reader(), [OTHER]: other({ was: '' }) }, 3, /Checks not compared, as main does not have their file: 1 \(second check\)\. Files that read how a command is spelled, changed with no new case: 0\. Lists that lack cases of main's: 0\. Not asked at all: 0\.\n$/],
  ['a new one beside a page that is gone', { 'skills/a/page.md': 'a' }, { 'skills/a/page.md': null, [SECOND]: reader(), [OTHER]: other() }, 3, /Checks not compared, as main does not have their file: 1 \(second check\)/],
  ['one whose own file is not here', {}, { [OTHER]: other() }, 2, /the second check names no file of its own that is here: repo\/scripts\/second\.cjs/],
  // The shape of a table.
  ['two checks by one name in one table', {}, { [SECOND]: reader(LOUD), [TABLE]: table({ more: [{ file: SECOND }] }) }, 2, /made-up\.cjs: the name check is taken already, in repo\/tests\/decisions\/made-up\.cjs/],
  ['two checks by one name in two tables', {}, { [SECOND]: reader(LOUD), [OTHER]: other({ check: 'check' }) }, 2, /(?:other|made-up)\.cjs: the name check is taken already/],
  ["two checks by one name on main, one of them taken out here", { [SECOND]: reader(), [OTHER]: other({ check: 'check' }) }, { [SECOND]: reader(LOUD), [OTHER]: null }, 2, /main's repo\S+other\.cjs: the name check is taken already/],
  ["two checks by one name in two of main's tables, both here by names of their own", { [SECOND]: reader(), [OTHER]: other({ check: 'check' }) }, { [SECOND]: reader(LOUD), [OTHER]: other() }, 2, /main's repo\S+other\.cjs: the name check is taken already/],
  ...[undefined, null, 0, -5, 1.5, '150', 'all'].map(texts => [`a number of texts that is none: ${JSON.stringify(texts)}`, {}, { [READER]: reader(LOUD), [TABLE]: texts === undefined ? table().replace('"texts":150,', '') : table({ texts }) }, 2, /made-up\.cjs: the check needs its kind of command and a number of texts/]),
  ['two checks of one kind with two numbers of texts', { [SECOND]: '' }, { [SECOND]: reader(), [TABLE]: table({ more: [{ check: 'b', kind: 'check', file: SECOND, texts: 200 }] }) }, 2, /needs its kind of command and a number of texts[^\n]*the same for all checks of that kind/],
  ['a kind asked its cases alone', { [CASES]: forms([...FORMS, 'odd loud X']) }, { [READER]: reader(LOUD), [TABLE]: table({ texts: 'cases' }) }, 1, /check \(shell\): 9 texts read, main stops 8, 1 of them pass here/],
  ['a case added further down in the file', {}, { [CASES]: `${forms()}\nFORMS.push(['r', 'odd one X']);` }, 2, /Not compared: repo\S+made-up\.test\.cjs, table FORMS, line 3: the list is changed or renamed here/],
  ['a case that is the name of an entry, on main', { [CASES]: `const FORMS = { a: ${JSON.stringify(FORMS)},\n 'odd one X': 'r' };` }, { [READER]: reader(LOUD), [CASES]: forms() }, 2, /main's \S+made-up\.test\.cjs, table FORMS, line 2: the name of this entry/],
  // Asked something else than on main: exit 3, and a loss or something not compared wins.
  ['a check asked something else, nothing lost', {}, { [TABLE]: table({ ask: "text => reader(text.replaceAll('X', 'S;'))" }) }, 3, /Nothing that main stops[^\n]*Checks asked something else than on main: 1 \(check\)/],
  ['a check whose data say something else', { [TABLE]: table({ stop: 'S' }) }, { [TABLE]: table({ stop: 'T' }) }, 3, /asked something else than on main: 1 \(check\)/],
  ['a check asked through a test file that is changed here', { [ASK]: "module.exports = 'S';", [TABLE]: table({ asks: [ASK], ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" }) }, { [ASK]: "module.exports = 'S;';" }, 3, /may be asked something else: 1 \(repo\/tests\/ask\.cjs\)/],
  ['a main without any table was never asked these questions', { [TABLE]: null }, { [ASK]: "module.exports = 'S';", [TABLE]: table({ asks: [ASK], ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" }) }, 3, /^Main has no table[^]*may be asked something else: 2 \(repo\/tests\/ask\.cjs; repo\/tests\/decisions\/made-up\.cjs\)\./],
  ['a check asked something else, and a loss', {}, { [READER]: reader(LOUD), [TABLE]: table({ ask: "text => reader(text.replaceAll('X', 'S;'))" }) }, 1, /1 line\(s\) open[^\n]*asked something else than on main: 1 \(check\)/],
  ['a check asked something else, and one that cannot be loaded', { [SECOND]: 'throw new Error("broken");' }, { [SECOND]: reader(), [OTHER]: other(), [TABLE]: table({ ask: "text => reader(text.replaceAll('X', 'S;'))" }) }, 2, /Not compared: the second check of main could not be loaded: broken/],
  ['another number of texts and a changed file beside the question', { [ASK]: '' }, { [ASK]: '// changed', [TABLE]: table({ asks: [ASK], texts: 160 }) }, 3, /asked something else than on main: 1 \(check\)\.[^\n]*may be asked something else: 2 \(/],
  ['what a table does not ask stands in the last line', {}, { [TABLE]: table({ unasked: ['a close by hand'] }) }, 3, /Not asked at all: 1 \(a close by hand\)\.\n$/],
  // Losses that were found before the end came.
  ['time that runs out while the losses are shortened', {}, { [READER]: `let asked = 0; module.exports = text => { asked += 1; if (asked > 160) { const until = Date.now() + 400; while (Date.now() < until); } return /ls/.test(text) || !/\\bS\\b/.test(text) ? 'p' : 'r'; };` }, 2, /Not compared: time ran out after 0\.15 minutes with \d+ of \d+ texts shortened for check;[^\n]*Before that, [1-9]\d* text\(s\) that main stops were found to pass here\n$/, '--minutes', '0.15'],
  ['a second check that breaks after the first lost something', { [SECOND]: reader() }, { [READER]: reader(LOUD), [SECOND]: "module.exports = text => { if (/ls/.test(text)) throw new Error('odd'); return 'r'; };", [TABLE]: table({ more: [{ check: 'second check', file: SECOND }] }) }, 2, /Not compared: the second check of this checkout broke off[^\n]*Before that, [1-9]\d* text/],
];
for (const [name, main, now, code, words, ...options] of ROWS) test(name, async () => { const run = await compare({ before: main, now }, ...options); assert.equal(run.code, code, run.said); assert.match(run.said, words); });

test('a list that other lines change or rename is refused with its line, and one that is only read is taken', () => {
  const read = more => readCases(`const T = { a: ['a X'] };\n${more}`, 'f', ['T']);
  for (const more of ["T.a.push('b X');", "T['b'] = 'b X';", "T.a[1] = 'b X';", "for (const n of [1]) { T.a.unshift('b X'); }", "Object.assign(T, { b: 'b X' });", "T.a['push']('b X');", "T.a?.push('b X');", 'const all = T;', 'let all; all = T.a;', 'delete T.a;', "Object.defineProperty(T, 'b', { value: 'b X' });", 'const { a } = T;', "[T.a[1]] = ['b X'];", "({ one: T.b, ...T.c } = { one: 'b X' });", "for (T.a[1] of ['b X']) ;", "Array.prototype.push.call(T.a, 'b X');", "T.b ??= ['b X'];"]) assert.throws(() => read(more), /f, table T, line 2: the list is changed or renamed here/, more);
  for (const more of ['for (const one of T.a) check(one);', 'Object.entries(T).map(one);', "const texts = [...T.a, 'b'];", "const n = T.a.length; other.push('b X');", 'assert.deepEqual(T.a.map(one), []);', 'const found = T.a.filter(Boolean);']) assert.equal(read(more)[0].texts.length, 1, more);
  for (const list of ["{ 'b X': 'r', a: 'a X' }", "{ [name]: 'a X' }", "{ a: 'a X', b: { 'ls; X': { c: 'r' } } }", "{ a: 'a X', ['b X']: 'r' }"]) assert.throws(() => readCases(`const T = ${list};`, 'f', ['T']), /table T, line 1: the name of this entry is computed or holds an X/, list);
});

test('the shell table names the limit of its merge hold, and both of its checks by their files', () => {
  const shell = require('./decisions/shell.cjs'); assert.match(shell.unasked.join('\n'), /merge hold alone stops, in another shell tool/);
  assert.deepEqual([...new Set(shell.readers.map(({ file }) => path.basename(file)))], ['toolkit-issue-closure.cjs', 'toolkit-merge-hold.cjs']);
});
