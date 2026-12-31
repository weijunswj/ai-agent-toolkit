'use strict';

// repo/scripts/toolkit-compare-main.cjs ends with 0 only when both sides were asked main's own questions: every way in which a table,
// or what it asks with, can differ from main's ends with 3 and is named, unless it is compared one by one. Made-up checks, S being the
// command to stop. A file of its own, or the others would pass their time budget.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, reader, repository, table } = require('./toolkit-compare-main-support.cjs');
const { main } = require('../scripts/toolkit-compare-main.cjs');
const { askingPart } = require('../scripts/toolkit-compare-texts.cjs');

const LOUD = '/loud S/.test(text)'; const JOINED = 'text === "(ls; S) && ls -l"'; const why = 'loud only prints.';
const SECOND = 'repo/scripts/second.cjs'; const OTHER = 'repo/tests/decisions/other.cjs'; const ASK = 'repo/tests/ask.cjs'; const DATA = 'repo/tests/ask/words.txt'; const MORE = 'repo/tests/more.test.cjs'; const BOTH = 'repo/scripts/both.cjs'; const TOOL = 'repo/tools/second.cjs'; const TEXTS = 'repo/scripts/toolkit-compare-texts.cjs';
const other = (extra = {}) => table({ name: 'other', check: 'second check', file: SECOND, ...extra });
const loads = (file, ask = 'reader') => `const reader = require('../../${file.slice(5)}'); return text => ${ask}(text.replaceAll('X', 'S'));`;
// A table with a line of its own beside the entries, which decides what is asked.
const beside = (line, extra = {}) => `${line}\n${table({ ask: "text => reader(asked(text))", ...extra })}`; const asks = to => `const asked = text => text.replaceAll('X', ${JSON.stringify(to)});`;
const reads = file => `text => reader(text.replaceAll('X', require('node:fs').readFileSync(require('node:path').join(__dirname, '../${file.slice(11)}'), 'utf8').trim()))`;
const words = table({ asks: ['repo/tests/ask'], ask: reads(DATA) }); const whole = reader().replace('module.exports = ', '').replace(';\n', '');
const changed = { [READER]: `${reader()}// changed` }; const crlf = text => text.replaceAll('\n', '\r\n'); const lines = '// one\n// two\n';
const differs = (...files) => `Files that differ from main's, so any check they ask may be asked something else: ${files.length} (${files.join('; ')}).`;
const isSaid = (said, words) => (typeof words === 'string' ? assert.ok(said.includes(words), said) : assert.match(said, words));
const SAME = /Nothing that main stops[^\n]*than on main: 0\./; const NOT_COMPARED = /second check: NOT COMPARED, as main does not have its file[^]*Checks not compared, as main does not have their file: 1 \(second check\)/;

// A table that asks every check it finds in the folder.
const FOUND = `const fs = require('node:fs'); const path = require('node:path'); const folder = path.join(__dirname, '../../scripts');\n${table().replace(/readers: \[.*\], meant/, `readers: fs.readdirSync(folder).filter(name => name.startsWith('check-')).map(name => ({ name: name.slice(0, 7), kind: name.slice(0, 7), file: 'repo/scripts/' + name, texts: 150, settings: ['shell'], open() { const reader = require(path.join(folder, name)); return text => reader(text.replaceAll('X', 'S')); } })), meant`)}`;
// One that asks with a test file where there is such a file.
const IF_THERE = table({ ask: `text => reader(text.replaceAll('X', require('node:fs').existsSync(require('node:path').join(__dirname, '../ask.cjs')) ? require('../ask.cjs') : 'S'))` });

// [what differs, main's files, this checkout's, the exit code, what is said]
const ROWS = [
  // The table, outside the entries of its checks.
  ['a helper beside the entries', { [TABLE]: beside(asks('S')) }, { [TABLE]: beside(asks('S;')) }, 3, differs(TABLE)],
  ['a helper beside the entries, and a loss that only the old question shows', { [TABLE]: beside(asks('S')) }, { [READER]: reader('/S$/.test(text)'), [TABLE]: beside(asks('S #')) }, 3, differs(TABLE)],
  ['a name beside the entries that holds the check to ask', { [SECOND]: reader(), [TABLE]: `const FILE = '../../scripts/reader.cjs';\n${table({ open: "const reader = require(FILE); return text => reader(text.replaceAll('X', 'S'));" })}` }, { [READER]: reader(LOUD), [SECOND]: `${reader()}// changed`, [TABLE]: `const FILE = '../../scripts/second.cjs';\n${table({ open: "const reader = require(FILE); return text => reader(text.replaceAll('X', 'S'));" })}` }, 3, differs(TABLE)],
  ['its settings', {}, { [TABLE]: table({ settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')).repeat(2)" }) }, 3, /than on main: 1 \(check\)[^\n]*else: 1 \(/],
  ['its file name', {}, { [TABLE]: null, [OTHER]: table() }, 3, differs(TABLE, OTHER)],
  ['a second table that asks a check of main for the first time', { [SECOND]: reader() }, { [SECOND]: `${reader()}// changed`, [OTHER]: other() }, 3, differs(OTHER)],
  ['a second table that loads the first, whose question is changed', { [TABLE]: beside(asks('S')), [OTHER]: other({ open: loads(SECOND, "require('./made-up.cjs') && reader") }), [SECOND]: reader() }, { [TABLE]: beside(asks('S;')) }, 3, differs(TABLE)],
  ['meant entries that code makes', {}, { [TABLE]: table().replace('meant: []', 'meant: [].concat([])') }, 3, differs(TABLE)],
  ['a check split in two that stop the same together', {}, { [READER]: reader(LOUD), [SECOND]: `module.exports = text => (${LOUD} ? 'r' : 'p');`, [TABLE]: table({ more: [{ check: 'half', kind: 'check', file: SECOND }] }) }, 3, /half: NOT COMPARED[^]*than on main: 0\.[^\n]*else: 1 \([^\n]*file: 1 \(half\)/],
  // Fewer texts: the loss shows only in a joined one.
  ['the same number of texts', {}, { [READER]: reader(JOINED) }, 1, /LOST 1 with/],
  ['a tenth of the texts', {}, { [READER]: reader(JOINED), [TABLE]: table({ texts: 15 }) }, 3, /than on main: 1 \(check\)[^\n]*else: 1 \(/],
  ['the cases alone', {}, { [READER]: reader(JOINED), [TABLE]: table({ texts: 'cases' }) }, 3, /than on main: 1 \(check\)[^\n]*else: 1 \(/],
  // The files that `asks` names.
  ['a new file that git does not know', { [ASK]: "module.exports = 'S';", [TABLE]: `const FILE = '../ask.cjs';\n${table({ asks: [ASK], ask: "text => reader(text.replaceAll('X', require(FILE)))" })}` }, { 'repo/tests/ask2.cjs': "module.exports = 'S;';", [TABLE]: `const FILE = '../ask2.cjs';\n${table({ asks: ['repo/tests/ask2.cjs'], ask: "text => reader(text.replaceAll('X', require(FILE)))" })}` }, 3, differs('repo/tests/ask2.cjs', TABLE)],
  ['a file that is no code', { [DATA]: 'S', [TABLE]: words }, { ...changed, [DATA]: 'S;' }, 3, differs(DATA)],
  ['a new file in a folder, which git ignores', { [DATA]: 'S', [TABLE]: words, '.gitignore': 'extra.txt\n' }, { ...changed, 'repo/tests/ask/extra.txt': 'S;' }, 3, differs('repo/tests/ask/extra.txt')],
  ['a file of a folder that is gone here', { [DATA]: 'S', 'repo/tests/ask/deep/extra.txt': 'S', [TABLE]: words }, { ...changed, 'repo/tests/ask/deep/extra.txt': null }, 3, differs('repo/tests/ask/deep/extra.txt')],
  ['an empty file that is new in a folder', { [DATA]: 'S', [TABLE]: words }, { ...changed, 'repo/tests/ask/none.txt': '' }, 3, differs('repo/tests/ask/none.txt')],
  ['a return sign that is no line end', { [DATA]: 'S', [TABLE]: words }, { ...changed, [DATA]: 'S\r' }, 3, differs(DATA)],
  ['a list of cases that the question loads', { [CASES]: `${forms()}module.exports = 'S';`, [TABLE]: table({ ask: "text => reader(text.replaceAll('X', require('../made-up.test.cjs')))" }) }, { ...changed, [CASES]: `${forms()}module.exports = 'S;';` }, 3, differs(CASES)],
  // A question that loads a test file only where it is there: main's side has none.
  ['a test file that only this checkout has', { [TABLE]: IF_THERE }, { [READER]: reader("text.endsWith(';')"), [ASK]: "module.exports = 'S;';" }, 1, /LOST/],
  ['the same, and nothing is lost by it', { [TABLE]: IF_THERE }, { ...changed, [ASK]: "module.exports = 'S;';" }, 3, differs(ASK)],
  ['one that only another test file here loads', { [TABLE]: IF_THERE }, { ...changed, [ASK]: "module.exports = require('./deep.cjs');", 'repo/tests/deep.cjs': "module.exports = 'S;';" }, 3, differs(ASK, 'repo/tests/deep.cjs')],
  ['one that main has too, and that its copy lacks as `asks` does not name it', { [TABLE]: IF_THERE, [ASK]: "module.exports = 'S;';" }, changed, 3, differs(ASK)],
  ['the script that makes the copy of main', { 'repo/scripts/toolkit-plugin-checkout.cjs': '// main' }, { 'repo/scripts/toolkit-plugin-checkout.cjs': '// changed' }, 3, differs('repo/scripts/toolkit-plugin-checkout.cjs')],
  ['the script that joins the texts', { [TEXTS]: '// main' }, { [TEXTS]: '// changed' }, 3, differs(TEXTS)],
  // Whether main has the check.
  ['the check moved out of a file that stays', { [BOTH]: `module.exports = { first: ${whole}, second: ${whole} };` }, { [BOTH]: `module.exports = { first: ${whole} };`, [SECOND]: reader(LOUD), [OTHER]: other() }, 3, NOT_COMPARED],
  ['a new file that only loads a check of main', { [READER]: reader(), [BOTH]: reader() }, { [BOTH]: reader(LOUD), [SECOND]: "module.exports = require('./both.cjs');", [OTHER]: other() }, 3, NOT_COMPARED],
  ['a check outside the folders that are always copied', { [TOOL]: reader() }, { [TOOL]: reader(LOUD), [OTHER]: other({ file: TOOL, open: loads(TOOL) }) }, 1, /LOST \d+ with loud \(second check: shell\)/],
  ['a check in the table that main has not, though the table asks nothing else', {}, { [SECOND]: reader(), [TABLE]: table({ more: [{ check: 'second check', file: SECOND }] }) }, 3, NOT_COMPARED],
  ['a new check that the table finds by itself', { [READER]: null, [TABLE]: FOUND, 'repo/scripts/check-b.cjs': reader() }, { [READER]: null, 'repo/scripts/check-a.cjs': reader(), 'repo/scripts/check-b.cjs': `${reader()}// changed` }, 3, /check-a: NOT COMPARED[^]*than on main: 0\. Files that differ[^\n]*else: 0\. Checks not compared[^\n]*file: 1 \(check-a\)/],
  ['a check that the table finds by its name, in another file', { [READER]: null, [TABLE]: FOUND, 'repo/scripts/check-a.cjs': reader() }, { [READER]: null, 'repo/scripts/check-a.cjs': null, 'repo/scripts/check-a2.cjs': `${reader()}// changed` }, 3, /than on main: 1 \(check-a\)\. Files that differ[^\n]*else: 0\./],
  ['the same, and the check behind it lost something', { [READER]: null, [TABLE]: FOUND, 'repo/scripts/check-b.cjs': reader() }, { [READER]: null, 'repo/scripts/check-a.cjs': reader(LOUD), 'repo/scripts/check-b.cjs': reader(LOUD) }, 1, /LOST \d+ with loud \(check-b: shell\)/],
  ["a check that the table names only where this checkout's files are", { [TABLE]: FOUND, 'repo/scripts/check-b.cjs': reader(), [BOTH]: '' }, { 'repo/scripts/check-b.cjs': reader(LOUD), [TABLE]: FOUND.replace(".startsWith('check-')", ".startsWith('check-') && !fs.existsSync(path.join(folder, 'both.cjs'))"), [BOTH]: null }, 2, /does not name the check-b beside main's files/],
  // Whose code ran, looked at once all is asked.
  ["this checkout's check, loaded on main's side for some texts only", { [TABLE]: table({ open: "const reader = require('../../scripts/reader.cjs'); return text => (/loud/.test(text) ? require('{root}/repo/scripts/reader.cjs') : reader)(text.replaceAll('X', 'S'));" }) }, { [READER]: reader(LOUD) }, 2, /Not compared: main's side of \S+made-up\.cjs loads \S+reader\.cjs, which is not main's/],
  ['the same through a test file', { [ASK]: "module.exports = () => require('{root}/repo/scripts/reader.cjs');", [TABLE]: table({ asks: [ASK], ask: "text => (/loud/.test(text) ? require('../ask.cjs')() : reader)(text.replaceAll('X', 'S'))" }) }, { [READER]: reader(LOUD) }, 2, /loads \S+reader\.cjs, which is not main's/],
  ["the same by main's check itself", { [SECOND]: reader(), [READER]: `const own = ${whole}; module.exports = text => (/loud/.test(text) ? require('{root}/repo/scripts/second.cjs') : own)(text);` }, { [SECOND]: reader(LOUD), [READER]: reader(LOUD) }, 2, /loads \S+second\.cjs, which is not main's/],
  // Compared one by one, or no part of a question: still 0.
  ['nothing but a check', {}, changed, 0, SAME],
  ['a check, and a script nobody asks', {}, { ...changed, [SECOND]: '' }, 0, SAME],
  ['a case that is added', {}, { ...changed, [CASES]: forms([...FORMS, 'more X']) }, 0, SAME],
  ['a case that is gone', { [CASES]: forms([...FORMS, 'more X']) }, { ...changed, [CASES]: forms() }, 3, /Nothing that main stops[^\n]*than on main: 0\.[^\n]*lack cases of main's: 1 \(repo\/tests\/made-up\.test\.cjs FORMS, 1 taken out\)/],
  ['a list of cases that is added', {}, { ...changed, [MORE]: forms(['more X']), [TABLE]: table({ cases: { [CASES]: ['FORMS'], [MORE]: ['FORMS'] } }) }, 0, SAME],
  ['a meant entry', {}, { [READER]: reader(LOUD), [TABLE]: table({ meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }, 0, SAME],
  ['line ends', { [ASK]: `${lines}module.exports = 'S';`, [TABLE]: `${lines}${table({ asks: [ASK], ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" })}` }, { ...changed, [ASK]: crlf(`${lines}module.exports = 'S';`), [TABLE]: crlf(`${lines}${table({ asks: [ASK], ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" })}`) }, 0, SAME],
  ['a test file that nothing here loads', { [MORE]: '' }, { ...changed, [MORE]: '// changed' }, 0, SAME],
];
for (const [name, before, now, code, said] of ROWS) test(`${code === 0 ? 'the same question' : 'not the same'}: ${name}`, async () => { const run = await compare({ before, now }); assert.equal(run.code, code, run.said); isSaid(run.said, said); });

test('a changed file is named though git was told to take it as unchanged', async () => {
  const root = repository({ before: { [DATA]: 'S', [TABLE]: words }, now: { ...changed, [DATA]: 'S;' } }); assert.equal(spawnSync('git', ['-C', root, 'update-index', '--assume-unchanged', DATA]).status, 0);
  let said = ''; assert.equal(await main(['--base', 'HEAD', '--workers', '1'], { root, out: { write: text => { said += text; } } }), 3, said); isSaid(said, differs(DATA));
});

test('two losses to two checks of main stand on two lines, though the shorter text is lost too', async () => {
  const stops = rule => `module.exports = text => (/\\bS\\b/.test(text) && (${rule}) ? 'r' : 'p');\n`; const both = table({ check: 'first', kind: 'a kind', more: [{ check: 'last', kind: 'a kind', file: SECOND }] });
  const side = (first, last, list) => ({ [TABLE]: both, [READER]: stops(first), [SECOND]: stops(last), [CASES]: forms(list) });
  const { code, said } = await compare({ before: side('!/odd/.test(text)', 'true', [...FORMS, 'odd grim X']), now: side('!/odd|grim/.test(text)', '!/grim S/.test(text)', FORMS) });
  assert.equal(code, 1, said); assert.match(said, /LOST \d+ with \S+ \(first: shell\): \["grim X"/); assert.match(said, /LOST \d+ with \S+ \(last: shell\): \["oddgrim X"/);
});

test('only plain data of the two entries that are compared one by one is left out of what asks', () => {
  const part = source => askingPart(source, ['meant', 'cases']); const plain = "module.exports = { cases: { 'a.cjs': ['T'] }, readers: [r], meant: [{ texts: ['a X', `b`], n: 1 }] };";
  assert.equal(part(plain), 'module.exports = { cases: , readers: [r], meant:  };');
  for (const [from, to] of [['`b`', '`${b}`'], ["['a X', `b`]", 'texts'], ["{ texts:", '{ ...more, texts:'], ["{ texts:", '{ [b]: 1, texts:'], ["['a X',", "['a X', ,"], ['n: 1', 'n() {}'], ['n: 1', 'get n() { return 1; }'], ['meant:', '[meant]:'], ['[r]', '[r, () => meant]'], ['module.exports = {', 'module.exports = { one: { meant: [1] } }; module.exports = {'], ['module.exports =', 'const table =']]) {
    const made = plain.replace(from, to); assert.notEqual(made, plain, from); assert.doesNotMatch(part(made), /meant: {2}\}/, made);
  }
});
