'use strict';

// Each place where repo/scripts/toolkit-compare-main.cjs, asking all checks about a kind of command, drops a text, skips a check or
// says that nothing was lost, with made-up checks that meet its condition and must still be shown or refused. A file of its own, or
// the others would pass their time budget.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, table } = require('./toolkit-compare-main-support.cjs');

const SECOND = 'repo/scripts/second.cjs'; const THIRD = 'repo/scripts/third.cjs'; const ASK = 'repo/tests/ask.cjs'; const DEEP = 'repo/tests/deep.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
// A check that stops S where `rule` holds. A check of several settings gets `#name` behind the text, once for each.
const stops = rule => `module.exports = text => (/\\bS\\b/.test(text) && (${rule}) ? 'r' : 'p');\n`;
const EACH = "(text, names) => names.map(name => reader(text.replaceAll('X', 'S') + ' #' + name)).join('')";
const one = (check, file, extra = {}) => ({ check, kind: 'a kind', file, ...extra }); const BOTH = ['shell', 'tab'];
const FIRST = one('first', READER); const LAST = one('last', SECOND);
const checks = (...list) => table({ ...list[0], more: list.slice(1) });
const [ALL, NONE, GRIM, TAB] = ['true', 'false', '/grim S/.test(text)', '/#tab/.test(text)']; const not = rule => `!(${rule})`;
const cases = { [CASES]: forms([...FORMS, 'grim X', 'grim X; ls']) };
const both = checks(FIRST, LAST); const wide = checks({ ...FIRST, settings: BOTH, ask: EACH }, { ...LAST, settings: BOTH, ask: EACH }); const also = checks({ ...FIRST, settings: BOTH, ask: EACH }, { ...LAST, also: ['tab'], ask: EACH });
const side = (tables, first, last, extra = {}) => ({ [TABLE]: tables, [READER]: stops(first), [SECOND]: stops(last), ...cases, ...extra });

// [the place and the form, main's files, this checkout's, the exit code, what is said]
const STILL_SHOWN = [
  // A text is dropped when another check here stops it.
  ['dropped: the other check stops everything but this', side(both, ALL, ALL), side(both, not(GRIM), not(GRIM)), 1, /LOST \d+ with grim \(first: shell\)[^\n]*passes the first and the last/],
  ['dropped: the other check stops it only with a second command behind it', side(both, ALL, ALL), side(both, not(GRIM), "!/grim S$/.test(text)"), 1, /LOST \d+ with grim \(first: shell\): \["grim X"\]/],
  ['dropped: the other check stops it in one of the two settings that lose it', side(wide, ALL, ALL), side(wide, not(GRIM), `${not(GRIM)} || !${TAB}`), 1, /LOST \d+ with grim \(first: tab\)/],
  ['dropped: the other check breaks on it', side(both, ALL, ALL), side(both, not(GRIM), `(() => { if (${GRIM}) throw new Error('no read'); return true; })()`), 2, /the last of this checkout broke off on [^\n]*no read[^]*/],
  // A later check of main is not asked where an earlier one stops the text in every setting.
  ['skipped: the earlier one stops it in one setting, the later one in the other', side(wide, `${not(GRIM)} || !${TAB}`, ALL), side(wide, `${not(GRIM)} || !${TAB}`, not(GRIM)), 1, /LOST \d+ with grim \(last: tab\)/],
  ['skipped: the earlier one stops all but a text with a second command', side(both, "!/grim S; ls/.test(text)", ALL), side(both, "!/grim S; ls/.test(text)", "!/grim S; ls/.test(text)"), 1, /LOST \d+ with [^\n]*\(last: shell\)/],
  ['skipped: both of main stop it and neither here does', side(both, ALL, ALL), side(both, ALL, NONE, { [READER]: stops(not("/if S/.test(text)")) }), 1, /LOST \d+ with fi \(first: shell\): \["if X fi"\]/],
  ['skipped: the later one of main breaks on what the earlier one lets through', side(both, not(GRIM), `(() => { if (${GRIM}) throw new Error('no read'); return true; })()`), side(both, not(GRIM), ALL), 2, /the last of main broke off on/],
  // A check is asked in its \`also\` settings here only, before a text is called lost.
  ['also: it stops the text in its own setting, not in the lost one', side(also, ALL, ALL), side(also, `${not(GRIM)} || !${TAB}`, `!${TAB}`), 1, /LOST \d+ with grim \(first: tab\)/],
  ['also: it is asked in no other setting', side(checks({ ...FIRST, settings: BOTH, ask: EACH }, { ...LAST, ask: EACH }), ALL, ALL), side(checks({ ...FIRST, settings: BOTH, ask: EACH }, { ...LAST, ask: EACH }), `${not(GRIM)} || !${TAB}`, ALL), 1, /LOST \d+ with grim \(first: tab\)[^\n]*passes the first\n/],
  ['also: two settings lost, it stops one', side(also, ALL, ALL), side(also, not(GRIM), `!${TAB} || ${not(GRIM)}`), 1, /LOST \d+ with grim \(first: tab\)/],
  ['also: it answers for its own setting, whatever it is asked', side(also, ALL, ALL), side(checks({ ...FIRST, settings: BOTH, ask: EACH }, { ...LAST, also: ['tab', 'pane'], ask: "text => reader(text.replaceAll('X', 'S')) + 'r'" }), not(GRIM), ALL), 2, /the last of main gave no answer on/],
  // A check that is new here is not asked on main.
  ['new: the first check of the kind is, and the other lost something', { ...side(checks(LAST), ALL, ALL), [READER]: null }, side(checks(FIRST, LAST), not(GRIM), not(GRIM)), 1, /first: NOT COMPARED[^]*LOST \d+ with grim \(last: shell\)[^]*as main does not have their file: 1 \(first\)/],
  ['new: two are, and one of them has a file that main knows by another name', side(both, ALL, ALL, { 'repo/scripts/old.cjs': '' }), side(checks(FIRST, LAST, one('b', THIRD, { was: '' }), one('c', 'repo/scripts/fourth.cjs')), ALL, ALL, { 'repo/scripts/old.cjs': null, [THIRD]: stops(ALL), 'repo/scripts/fourth.cjs': stops(ALL) }), 2, /no repo\/scripts\/fourth\.cjs for the c, but it has repo\/scripts\/old\.cjs/],
  ['new: it breaks here, where nothing else is asked', side(both, ALL, ALL), side(both, ALL, ALL, { [READER]: `${stops(ALL)}// changed`, [THIRD]: "module.exports = () => { throw new Error('no read'); };", [OTHER]: table({ name: 'other', check: 'new', file: THIRD }) }), 2, /the new of this checkout broke off/],
  ['new: main has its file, which holds nothing', side(both, ALL, ALL, { [THIRD]: '' }), side(both, ALL, ALL, { [THIRD]: stops(ALL), [OTHER]: table({ name: 'other', check: 'new', file: THIRD }) }), 2, /the new of main broke off/],
  // Nothing lost and exit 0 only where the question is main's.
  ['question: only a file that the changed one loads differs', side(checks({ ...FIRST, ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" }).replace('asks: []', `asks: ['${ASK}', '${DEEP}']`), ALL, ALL, { [ASK]: "module.exports = require('./deep.cjs');", [DEEP]: "module.exports = 'S';" }), { [DEEP]: "module.exports = 'S ';" }, 3, /may be asked something else: 1 \(repo\/tests\/deep\.cjs\)/],
  ['question: the file is loaded only for one text', side(checks({ ...FIRST, ask: "text => reader(text.replaceAll('X', /grim/.test(text) ? require('../ask.cjs') : 'S'))" }).replace('asks: []', `asks: ['${ASK}']`), ALL, ALL, { [ASK]: "module.exports = 'S';" }), { [ASK]: "module.exports = 'S ';" }, 3, /may be asked something else: 1 \(repo\/tests\/ask\.cjs\)/],
  ['question: one of two checks is asked something else, and the other lost something', side(both, ALL, ALL), side(checks({ ...FIRST, ask: "text => reader(text.replaceAll('X', 'S '))" }, LAST), NONE, not(GRIM)), 1, /LOST \d+ with grim[^]*asked something else than on main: 1 \(first\)/],
  ['question: the check is asked for another kind under its name', side(both, ALL, ALL), side(checks({ ...FIRST, kind: 'next' }, LAST), ALL, ALL, { [READER]: `${stops(ALL)}// changed` }), 3, /asked something else than on main: 1 \(first\)/],
  ['question: a file of it is gone here', side(checks({ ...FIRST, ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))" }).replace('asks: []', `asks: ['${ASK}']`), ALL, ALL, { [ASK]: "module.exports = 'S';" }), { [ASK]: null }, 2, /Not compared: [^\n]*ask\.cjs/],
  // A kind that is asked its cases alone.
  ['cases: one without an X', side(checks({ ...FIRST, texts: 'cases' }), ALL, ALL, { [CASES]: forms([...FORMS, 'raw S']) }), side(checks({ ...FIRST, texts: 'cases' }), '!/raw/.test(text)', ALL, { [CASES]: forms() }), 1, /"raw S"/],
  ['cases: one that only main has, behind another command', side(checks({ ...FIRST, texts: 'cases' }), ALL, ALL, { [CASES]: forms([...FORMS, 'ls; grim X']) }), side(checks({ ...FIRST, texts: 'cases' }), not(GRIM), ALL, { [CASES]: forms() }), 1, /"grim X"/],
  ['cases: the kind behind it is asked in full', side(checks({ ...FIRST, texts: 'cases' }, { ...LAST, kind: 'next' }), ALL, ALL), side(checks({ ...FIRST, texts: 'cases' }, { ...LAST, kind: 'next' }), ALL, "!/if ls; S/.test(text)", { [CASES]: forms() }), 1, /next \(shell\): \d+ texts read[^]*LOST \d+ with [^\n]*\(last: shell\)/],
  ['cases: main stops none of them', side(checks({ ...FIRST, texts: 'cases' }), NONE, ALL), side(checks({ ...FIRST, texts: 'cases' }), ALL, ALL), 2, /main's first stops none of the \d+ texts in shell/],
  // A lost text is shortened only to one that is lost in the same settings and to the same check of main.
  ['shortened: a shorter text is lost too, but to the other check of main', side(both, '!/odd/.test(text)', ALL, { [CASES]: forms([...FORMS, 'odd grim X']) }), side(both, `!/odd/.test(text) && ${not(GRIM)}`, '!/odd|grim S/.test(text)', { [CASES]: forms() }), 1, /LOST \d+ with odd \(last: shell\): \[[^\n]*"odd X"/],
  ['shortened: without the second command it is lost in one setting of two', side(wide, ALL, ALL), side(wide, `!(${TAB} ? /grim S; ls/.test(text) : ${GRIM})`, `!(${TAB} ? /grim S; ls/.test(text) : ${GRIM})`), 1, /LOST \d+ with [^\n]*"grim X; ls"/],
  ['shortened: two faults in one text, each in a setting of its own', side(wide, ALL, ALL, { [CASES]: forms([...FORMS, 'grim X; odd X']) }), side(wide, `!(${TAB} ? /odd S/.test(text) : ${GRIM})`, `!(${TAB} ? /odd S/.test(text) : ${GRIM})`), 1, /LOST \d+ with [^\n]*"grim Xodd X"/],
  ['shortened: a check here breaks on the shorter text', side(both, ALL, ALL, { [CASES]: forms([...FORMS, 'grim X; more']) }), side(both, `(() => { if (/^grim S; ?$/.test(text)) throw new Error('no read'); return ${not(GRIM)}; })()`, not(GRIM), { [CASES]: forms() }), 2, /the first of this checkout broke off on "grim X; ?"[^\n]*Before that, [1-9]\d* text/],
  // What was lost before the end came is named with it.
  ['end: the answers change when a lost text is asked again', side(both, ALL, ALL), side(both, ALL, NONE, { [READER]: "const seen = new Set(); module.exports = text => (seen.has(text) ? 'r' : seen.add(text) && 'p');" }), 2, /were not the same when asked again\. Before that, [1-9]\d* text/],
  ['end: a second table cannot be asked after the first lost something', side(both, ALL, ALL, { [THIRD]: 'throw 1;' }), side(both, not(GRIM), NONE, { [THIRD]: stops(ALL), [OTHER]: table({ name: 'other', check: 'new', file: THIRD }) }), 2, /LOST \d+ with grim[^]*Not compared: the new of main could not be loaded[^\n]*Before that, [1-9]\d* text/],
  ['end: a later kind has no case that main stops', side(checks(FIRST, { ...LAST, kind: 'next' }), ALL, NONE), side(checks(FIRST, { ...LAST, kind: 'next' }), not(GRIM), ALL), 2, /main's last stops none[^\n]*Before that, [1-9]\d* text/],
  ['end: a worker leaves at a later kind', side(checks(FIRST, { ...LAST, kind: 'next' }), ALL, ALL), side(checks(FIRST, { ...LAST, kind: 'next' }), not(GRIM), `(() => { if (${GRIM}) process.exit(0); return true; })()`), 2, /a worker ended early at next\. Before that, [1-9]\d* text/],
];
for (const [name, before, now, code, words] of STILL_SHOWN) test(`still shown: ${name}`, async () => { const run = await compare({ before, now }); assert.equal(run.code, code, run.said); assert.match(run.said, words); });
