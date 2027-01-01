'use strict';

// What repo/scripts/toolkit-compare-main.cjs must still show or refuse when something looks settled, skipped or done.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, reader, table } = require('./toolkit-compare-main-support.cjs');

// Each place that lets through, skips, drops or says done, with forms that meet its condition and must still be shown or refused:
// [the place and the form, what stands in the checkout, the exit code, what is said, options].
const SCREENS = { settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')) + reader(text.replaceAll('X', 'S') + ' #tab')" };
const LOUD = "/loud S/.test(text)"; const isTab = "/#tab/.test(text)"; const OTHER_TABLE = 'repo/tests/decisions/second.cjs'; const why = 'loud only prints.';
const change = (passes, extra = {}, forms_ = FORMS) => ({ now: { [READER]: reader(passes), [CASES]: forms(forms_), ...extra } });
const STILL_SHOWN = [
  // Lost: main stops it and this checkout does not, in one setting at least.
  ['an answer lost in the second setting only', change(`${LOUD} && ${isTab}`, { [TABLE]: table(SCREENS) }), 1, /LOST \d+ with loud \(check: tab\)/],
  ['an answer lost in one setting while the other became stricter', { before: { [READER]: reader("/ls/.test(text) && !/#tab/.test(text)") }, ...change(`${LOUD} && ${isTab}`, { [TABLE]: table(SCREENS) }) }, 1, /LOST \d+ with loud \(check: tab\)/],
  ['an answer for one of two settings', { now: { [TABLE]: table({ ...SCREENS, ask: "text => reader(text.replaceAll('X', 'S')).slice(0, 1)" }) } }, 2, /of main gave no answer on/],
  ['a loss main itself has in the other setting', { before: { [READER]: reader(`${LOUD} && !${isTab}`) }, ...change(LOUD, { [TABLE]: table(SCREENS) }) }, 1, /LOST \d+ with loud \(check: tab\)/],
  // Meant: settles the shortened texts it names, no others.
  ['a second fault in another setting of the same text', change(`${LOUD} && !${isTab} || /more S/.test(text) && ${isTab}`, { [TABLE]: table({ ...SCREENS, meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }, [...FORMS, 'loud X; more X']), 1, /meant, \d+ settled \(check: shell\)[^]*LOST \d+ with more/],
  ['a meant text spelled a little differently', change(LOUD, { [TABLE]: table({ meant: [{ texts: ['loud  X', 'LOUD X', 'loud'], where: ['check: shell'], why }] }) }), 1, /MEANT, but not lost \(check: shell\): "LOUD X": take it out[^]*LOST \d+ with loud/],
  ['a second fault beside a meant one', change(`${LOUD} || /wrap 'S/.test(text)`, { [TABLE]: table({ meant: [{ texts: ['loud X'], where: ['check: shell'], why }] }) }), 1, /meant, [1-9]\d* settled[^]*LOST \d+ with wrap/],
  ['a table whose meant entries cannot be read', { now: { [TABLE]: table().replace(/meant: .*/, 'meant: 1 };') } }, 2, /is not iterable/],
  // Tables: every file of the folder is compared.
  ['a fault behind a second table', change(LOUD, { [TABLE]: table({ ask: "text => 'r'" }), [OTHER_TABLE]: table({ name: 'second', check: 'second check' }) }), 1, /second: main[^]*LOST \d+ with loud \(second check: shell\)/],
  ['a second table that is broken', { now: { [OTHER_TABLE]: 'module.exports = {' } }, 2, /second\.cjs is no table/],
  ['a second table that names nothing', { now: { [OTHER_TABLE]: 'module.exports = {};' } }, 2, /Not compared/],
  ['a table without a reader', { now: { [TABLE]: table().replace(/readers: \[.*\], meant/, 'readers: [], meant') } }, 2, /has no reader/],
  // Main's cases: a list that main lacks gives none where main has no table yet, one it has is read whole.
  ['a case taken out of the tests together with its answer', { before: { [CASES]: forms([...FORMS, 'odd one X']) }, ...change('/odd one S/.test(text)') }, 1, /LOST \d+ with odd/],
  ['a case taken out of a table main declares otherwise', { before: { [CASES]: `let A = 1, FORMS = ${JSON.stringify([...FORMS, 'odd one X'])};` }, ...change('/odd one S/.test(text)') }, 1, /LOST \d+ with odd/],
  ['a test file main does not have', { before: { [CASES]: null, [TABLE]: null }, ...change(LOUD, { [TABLE]: table() }) }, 1, /Main has no table[^]*Only here: repo\/tests\/made-up\.test\.cjs FORMS\n[^]*0 cases on main, 7 here \(7 new\)[^]*LOST \d+ with loud/],
  ["main's test file that is no code", { before: { [CASES]: 'const FORMS = [' }, ...change(LOUD) }, 2, /main's repo\/tests\/made-up\.test\.cjs could not be read as code/],
  // Main's side asks main's own code.
  ['a table that loads this checkout only when asked', { now: { [TABLE]: table({ open: "return text => require('{root}/repo/scripts/reader.cjs')(text.replaceAll('X', 'S'));" }) } }, 2, /so it would be compared with itself/],
  ['a table that takes a script to main beside its tests', { now: { [TABLE]: table({ asks: [CASES, READER] }) } }, 2, /never repo\/scripts\/reader\.cjs/],
  ['a table that takes the whole checkout to main', { now: { [TABLE]: table({ asks: ['.'] }) } }, 2, /never \./],
  ['a file to take to main that is not there', { now: { [TABLE]: table({ asks: ['repo/tests/gone.cjs'] }) } }, 2, /gone\.cjs/],
  // Lines: every lost text stands on one, whatever its words are.
  ['every text lost, so that only X is left of them', change('true'), 1, /main stops (\d+), \1 of them pass here\n {2}LOST \d+ with X \(check: shell\): \["X"\]/],
  ['a loss behind an arrow and no other word', change('/< S/.test(text)', {}, [...FORMS, 'sort < X']), 1, /LOST \d+ with < \(check: shell\)/],
  ['two losses that share no word', change(`${LOUD} || /wrap 'S/.test(text)`), 1, /with loud[^]*with wrap|with wrap[^]*with loud/],
  ['one text lost in two settings', change(LOUD, { [TABLE]: table(SCREENS) }), 1, /LOST \d+ with loud \(check: shell, check: tab\)/],
  // Workers: one that stops, hangs or breaks later is no answer.
  ['a reader that never ends', change('(() => { for (;;); })()'), 2, /time ran out after 0\.05 minutes/, '--minutes', '0.05'],
  ['a reader that leaves', change('process.exit(0)'), 2, /a worker ended early at check/],
  ['a reader that breaks after its answer', change("setTimeout(() => { throw new Error('late'); })"), 2, /late/],
  ['a reader whose answer is a promise', { now: { [READER]: "module.exports = async () => 'r';" } }, 2, /of this checkout gave no answer/],
];
for (const [name, files, code, words, ...options] of STILL_SHOWN) test(`still shown: ${name}`, async () => { const run = await compare(files, ...options); assert.equal(run.code, code, run.said); assert.match(run.said, words); });
