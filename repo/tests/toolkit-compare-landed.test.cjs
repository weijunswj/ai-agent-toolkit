'use strict';

// repo/scripts/toolkit-compare-main.cjs holds nothing against a pull request that main has already, and each step it prints works when it is
// done word for word. A `meant` entry that main's own table has is spent: no line, but a text that is lost again stays open behind it.
// Made-up checks, S being the command to stop.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, job, reader, table } = require('./toolkit-compare-main-support.cjs');

const ASK = 'repo/tests/ask.cjs'; const TEXT = 'repo/tests/word.txt'; const SECOND = 'repo/scripts/second.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
const LOUD = '/loud (?:say|more)/.test(text)'; const both = [...FORMS, 'loud more X']; const TWO = { settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')) + reader(`${text.replaceAll('X', 'S')} #tab`)" };
const OLD = 'a loud word only prints'; const NEW = 'this release prints loud words again';
const entry = (texts = ['loud say X'], why = OLD, where = ['check: shell']) => ({ texts, where, why }); const own = (meant = [], extra = {}) => table({ texts: 'cases', meant, ...extra });
const word = (text = 'S') => `module.exports = ${JSON.stringify(text)};\n`; const wordy = from => `const word = require('${from}'); module.exports = text => (/\\bS\\b/.test(text) && word !== 'off' ? 'r' : 'p');\n`;
const asking = (extra = {}) => own([], { ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))", ...extra });
const touched = `${reader()}// changed\n`; const landed = { [READER]: reader(LOUD), [TABLE]: own([entry()]) }; const again = { [TABLE]: own([entry()]) };
const isSpent = (text = 'loud say X', place = 'check: shell') => `SPENT (${place}): ${JSON.stringify(text)}: main has this entry already, so it does not settle what is lost now: take it out and, if this loss is meant too, write a new one with today's reason, in other words. A text that no entry and no case holds then is named as taken out: give it a case\n`;
const unused = (text = 'loud say X', place = 'check: shell') => `MEANT, but not lost (${place}): ${JSON.stringify(text)}: take it out for that place (asked on ${process.platform})\n`;
const stopsNothing = place => `STOPS NOTHING (${place}): none of the `; const second = (data = {}) => ({ check: 'second check', file: SECOND, texts: 'cases', ...data }); const mute = data => own([], { more: [second(data)] });
const USES = /main's own checks use repo\/tests\/ask\.cjs, which is changed here[^\n]*Land a pull request of its own first: it puts what those checks use into a file under repo\/scripts, which they then load, and leaves repo\/tests\/ask\.cjs as it is\. Then take main in here\n/;
const no = text => new RegExp(`^(?![^]*${text})`);

// [what, main's files, this checkout's, the exit code, what is said, each of them]
const ROWS = [
  // An entry that main has.
  ['a spent entry and nothing lost', landed, { [READER]: `${reader(LOUD)}// changed\n` }, 0, no('MEANT|SPENT|LOST')],
  ['a spent entry whose text main stops again', again, { [READER]: touched }, 0, no('MEANT|SPENT|LOST')],
  ['a spent entry and the same text lost again', again, { [READER]: reader(LOUD) }, 1, isSpent(), 'LOST 1 with loud (check: shell): ["loud say X"]', '\n1 line(s) open'],
  ['a new entry that settles', {}, { [READER]: reader(LOUD), [TABLE]: own([entry()]) }, 0, /meant, 1 settled \(check: shell\): "loud say X"/],
  ['a new entry that settles nothing', {}, { [READER]: touched, [TABLE]: own([entry()]) }, 1, unused(), '\n1 line(s) open'],
  ['main has one of its two texts: the other counts, and settles', { ...landed, [CASES]: forms(both), [READER]: reader('/loud say/.test(text)') }, { [READER]: reader(LOUD), [TABLE]: own([entry(['loud say X', 'loud more X'])]) }, 0, /meant, 1 settled \(check: shell\): "loud more X"/],
  ['main has one of its two texts: the other counts, and settles nothing', landed, { [READER]: `${reader(LOUD)}// changed\n`, [TABLE]: own([entry(['loud say X', 'loud more X'])]) }, 1, unused('loud more X'), no('not lost[^\\n]*loud say'), '\n1 line(s) open'],
  ['main has one of its two places: the other counts, and settles nothing', { [READER]: reader(LOUD), [TABLE]: own([entry()], TWO) }, { [READER]: `${reader(LOUD)}// changed\n`, [TABLE]: own([entry(undefined, OLD, ['check: shell', 'check: tab'])], TWO) }, 1, unused(undefined, 'check: tab'), no('not lost \\(check: shell'), '\n1 line(s) open'],
  ["main's table cannot be read", { [TABLE]: 'module.exports = {;\n' }, { [READER]: touched, [TABLE]: own([entry()]) }, 2, /Not compared: main's repo\/tests\/decisions\/made-up\.cjs is no table/],
  // The break list. An entry of main's is passed over.
  ['passed over: the text is lost in a setting it does not name', { [TABLE]: own([entry()], TWO) }, { [READER]: reader(`${LOUD} && /#tab/.test(text)`) }, 1, 'LOST 1 with loud (check: tab)', no('SPENT')],
  ['passed over: another text is lost under the same word', { ...again, [CASES]: forms(both) }, { [READER]: reader('/loud more/.test(text)') }, 1, 'LOST 1 with loud (check: shell): ["loud more X"]', no('SPENT')],
  ['passed over: the same entry with its reason changed, and nothing lost', landed, { [READER]: `${reader(LOUD)}// changed\n`, [TABLE]: own([entry(undefined, NEW)]) }, 1, unused()],
  ['passed over: the entry stands in another table here', { ...again, [SECOND]: reader(), [OTHER]: table({ name: 'other', check: 'second check', file: SECOND, texts: 'cases' }) }, { [READER]: reader(LOUD), [TABLE]: own(), [OTHER]: table({ name: 'other', check: 'second check', file: SECOND, texts: 'cases', meant: [entry()] }) }, 1, 'LOST 1 with loud (check: shell)', no('settled')],
  ["passed over: main's own list of entries cannot be read", { [TABLE]: own().replace(/meant: .*/, 'meant: 1 };') }, { [READER]: reader(LOUD), [TABLE]: own([entry()]) }, 2, /Not compared: /],
  ['passed over: an entry of main names nothing where it is lost', { [TABLE]: own().replace(/meant: .*/, "meant: [{ texts: ['loud say X'], why: 'x' }] };") }, { [READER]: reader(LOUD), [TABLE]: own([entry()]) }, 2, /Not compared: /],
  ['passed over: main has no table, so an entry here is new', { [TABLE]: null }, { [READER]: touched, [TABLE]: own([entry()]) }, 1, unused()],
  ['passed over: the same, and it settles', { [TABLE]: null }, { [READER]: reader(LOUD), [TABLE]: own([entry()]) }, 3, /meant, 1 settled/],
  // The step behind a spent entry is left out where a new one settles the loss.
  ['left out: two spent entries are lost again, and one has a new reason', { [CASES]: forms(both), [TABLE]: own([entry(), entry(['loud more X'])]) }, { [READER]: reader(LOUD), [TABLE]: own([entry(), entry(['loud more X']), entry(undefined, NEW)]) }, 1, isSpent('loud more X'), no('SPENT[^\\n]*loud say'), 'LOST 1 with loud (check: shell): ["loud more X"]'],
  ['left out: the new one names one place of two', { [TABLE]: own([entry(undefined, OLD, ['check: shell', 'check: tab'])], TWO) }, { [READER]: reader(LOUD), [TABLE]: own([entry(undefined, OLD, ['check: shell', 'check: tab']), entry(undefined, NEW)], TWO) }, 1, isSpent(undefined, 'check: tab'), no('SPENT \\(check: shell'), 'LOST 1 with loud (check: tab)'],
  ['left out: a second fault beside the settled one', again, { [READER]: reader(`${LOUD} || /wrap/.test(text)`), [TABLE]: own([entry(), entry(undefined, NEW)]) }, 1, /LOST 1 with wrap/, no('SPENT')],
  ['left out: the new one names nothing that is lost', again, { [READER]: reader(LOUD), [TABLE]: own([entry(), entry(['loud none X'], NEW)]) }, 1, isSpent(), unused('loud none X'), '\n2 line(s) open'],
  // A new check that stops nothing would be held against the next pull request, which could not be compared.
  ['a new check that stops nothing', {}, { [SECOND]: reader('true'), [TABLE]: mute() }, 1, stopsNothing('second check: shell'), '\n1 line(s) open'],
  ['a new check that stops something', {}, { [SECOND]: reader(), [TABLE]: mute() }, 3, no('STOPS NOTHING')],
  ['stops something: but in one setting of two', {}, { [SECOND]: reader('/#tab/.test(text)'), [TABLE]: mute(TWO) }, 1, stopsNothing('second check: tab'), no('NOTHING \\(second check: shell')],
  ['stops something: but a second new one does not', {}, { [SECOND]: reader(), 'repo/scripts/third.cjs': reader('true'), [TABLE]: own([], { more: [second(), { check: 'third check', file: 'repo/scripts/third.cjs', texts: 'cases' }] }) }, 1, stopsNothing('third check: shell'), no('NOTHING \\(second')],
  ['stops something: nothing, and something else is lost', {}, { [READER]: reader(LOUD), [SECOND]: reader('true'), [TABLE]: mute() }, 1, stopsNothing('second check: shell'), 'LOST 1 with loud (check: shell)', '\n2 line(s) open'],
  ['stops something: it gives no answer', {}, { [SECOND]: "module.exports = text => (/loud/.test(text) ? '' : 'r');\n", [TABLE]: mute() }, 2, /the second check of this checkout gave no answer/],
  // Each step, done word for word.
  ['step: the spent entry is taken out', again, { [READER]: reader(LOUD), [TABLE]: own() }, 1, 'LOST 1 with loud', no('SPENT')],
  ["step: and a new one has today's reason", again, { [READER]: reader(LOUD), [TABLE]: own([entry(undefined, NEW)]) }, 0, `settled (check: shell): "loud say X": ${NEW}`],
  ['step: the entry that settles nothing is taken out for that place', { [TABLE]: own([], TWO) }, { [READER]: reader(`${LOUD} && !/#tab/.test(text)`), [TABLE]: own([entry()], TWO) }, 0, /settled \(check: shell\)/],
  ['step: two texts that are lost in different places, each only where it is', { [CASES]: forms(both), [TABLE]: own([], TWO) }, { [READER]: reader('/loud say/.test(text) && !/#tab/.test(text) || /loud more/.test(text) && /#tab/.test(text)'), [TABLE]: own([entry(), entry(['loud more X'], OLD, ['check: tab'])], TWO) }, 0, /settled \(check: shell\)[^]*settled \(check: tab\)/],
  ["a changed test file that main's check uses", { [READER]: wordy('../tests/ask.cjs'), [TABLE]: asking(), [ASK]: word() }, { [READER]: wordy('../tests/ask.cjs'), [ASK]: word('S ') }, 2, USES],
  ['step: the pull request of its own, which leaves the test file as it is', { [READER]: wordy('../tests/ask.cjs'), [TABLE]: asking(), [ASK]: word() }, { [READER]: wordy('./second.cjs'), [SECOND]: word() }, 0, no('LOST')],
  ['step: main is taken in, and the test file is changed', { [READER]: wordy('./second.cjs'), [SECOND]: word(), [TABLE]: asking(), [ASK]: word() }, { [READER]: wordy('./second.cjs'), [ASK]: word('S ') }, 3, '(repo/tests/ask.cjs)'],
  ['step: the same, and it takes its word from the script', { [READER]: wordy('./second.cjs'), [SECOND]: word(), [TABLE]: asking(), [ASK]: word() }, { [READER]: wordy('./second.cjs'), [ASK]: "module.exports = require('../scripts/second.cjs');\n" }, 3, '(repo/tests/ask.cjs)'],
  ['a file that is only read, with its path in full', { [TABLE]: asking(), [ASK]: word() }, { [READER]: reader(), [TEXT]: 'S', [ASK]: "module.exports = require('node:fs').readFileSync(require('node:path').join(__dirname, 'word.txt'), 'utf8');\n" }, 2, /name each file of repo\/tests that it uses in the `asks` of [^\n,]*, as a file that is only read and a test file always have to be;/],
  ['step: it is named', { [TABLE]: asking(), [ASK]: word() }, { [READER]: reader(), [TEXT]: 'S', [ASK]: "module.exports = require('node:fs').readFileSync(require('node:path').join(__dirname, 'word.txt'), 'utf8');\n", [TABLE]: asking({ asks: [TEXT] }) }, 3, 'repo/tests/word.txt'],
  ['step: a test file is named', { [TABLE]: asking(), [ASK]: word(), 'repo/tests/more.test.cjs': word() }, { [READER]: reader(), [ASK]: "module.exports = require('./more.test.cjs');\n", 'repo/tests/more.test.cjs': word('S '), [TABLE]: asking({ asks: ['repo/tests/more.test.cjs'] }) }, 3, 'repo/tests/more.test.cjs'],
  ['step: the new check that stops nothing has a case that it stops', {}, { [SECOND]: reader('!/rare/.test(text)'), [TABLE]: mute(), [CASES]: forms([...FORMS, 'rare X']) }, 3, no('STOPS NOTHING')],
  ['step: the new check that stops nothing is taken out', {}, { [READER]: touched, [SECOND]: reader('true') }, 0, no('STOPS NOTHING')],
  // What else main may have already.
  ['on main: a loss', { [READER]: reader(LOUD) }, { [READER]: `${reader(LOUD)}// changed\n` }, 0, no('LOST')],
  ['on main: a check whose former file is gone', { [SECOND]: reader(), [TABLE]: mute({ was: 'repo/scripts/older.cjs' }) }, { [READER]: touched }, 0, 'Checks not compared, as main does not have their file: 0.'],
  ['on main: a file that it asks with, named by hand', { [TABLE]: asking({ asks: [ASK] }), [ASK]: word() }, { [READER]: touched }, 0, "Files that differ from main's, so any check they ask may be asked something else: 0."],
];
const says = (said, parts) => { for (const part of parts) if (typeof part === 'string') assert.ok(said.includes(part), `${part}\n${said}`); else assert.match(said, part); };
for (const [name, before, now, code, ...parts] of ROWS) test(name, async () => {
  const run = await compare({ before: { [TABLE]: own(), ...before }, now: { [READER]: before[READER] ?? reader(), ...now } }); assert.equal(run.code, code, run.said); says(run.said, parts);
});

// The CI job of the next pull request, which has nothing to do with the entry.
for (const [name, files, code, ...parts] of [
  ['green behind a spent entry', { before: landed, now: { [READER]: `${reader(LOUD)}// changed\n` } }, 0, no('MEANT|SPENT')],
  ['red where the text is lost again', { before: again, now: { [READER]: reader(LOUD) } }, 1, isSpent(), 'LOST 1 with loud'],
  ['green where the spent entry is taken out, and nothing is owed', { before: landed, now: { [READER]: reader(LOUD), [TABLE]: own() } }, 0, no('NOT ANSWERED')],
]) test(`the job: ${name}`, async () => { const run = await job(files); assert.equal(run.code, code, run.said); says(run.said, parts); });
