'use strict';

// repo/scripts/toolkit-compare-main.cjs finds by itself which files of repo/tests a table asks its checks with, by reading and never by
// loading. Main's copy is given those and nothing else of this checkout: with a script, a skill or a hook of it main would be asked by
// this checkout's own checks, and every loss would be green. Made-up checks, S being the command to stop.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, job, reader, table } = require('./toolkit-compare-main-support.cjs');
const { SCOPE } = require('../scripts/toolkit-hook-graph.cjs');

const ASK = 'repo/tests/ask.cjs'; const HELP = 'repo/tests/support/help.cjs'; const MORE = 'repo/tests/support/more.cjs'; const DATA = 'repo/tests/word.json'; const TEXT = 'repo/tests/word.txt';
const SECOND = 'repo/scripts/second.cjs'; const SKILL = 'skills/one/scripts/word.cjs'; const HOOK = 'repo/scripts/toolkit-hook-word.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
const word = (text = 'S') => `module.exports = ${JSON.stringify(text)};\n`; const loads = to => `module.exports = require('${to}');\n`;
const asking = (extra = {}) => table({ texts: 'cases', ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))", ...extra });
const main = { [TABLE]: asking(), [ASK]: word() }; const changed = { [READER]: `${reader()}// changed\n` }; const loose = { [READER]: reader('/loud/.test(text)') };
const behind = { ...main, [ASK]: loads('./support/help.cjs'), [HELP]: word() };
const differs = (...files) => `Files that differ from main's, so any check they ask may be asked something else: ${files.length}${files.length ? ` (${files.join('; ')})` : ''}.`;
const LOST = /LOST \d+ with loud \(check: shell\)/; const say = (name, what) => new RegExp(`Not compared: what ${name} loads or starts cannot be read from its text: ${what}[^\\n]*Write the path out in full there, or name each file of repo/tests that it uses in the \`asks\` of repo/tests/decisions/made-up\\.cjs, and ${/made-up/.test(name) ? 'that table itself' : name} beside them\\n`);
const LACKS = /Not compared: the check of main [^]*Main is asked with its own scripts[^]*Write the path out in full there, or name each file of repo\/tests that it uses in the `asks` of repo\/tests\/decisions\/made-up\.cjs, as a file that is only read and a test file always have to be; a new script has to be on main first/;
const PATH = "const path = require('node:path'); "; const starts = at => `${PATH}module.exports = require('node:child_process').spawnSync(process.execPath, [${at}], { encoding: 'utf8' }).stdout;\n`;
// A check of main's that reads its word from `from`, and that lets the word "off" turn it off.
const wordy = from => `const word = require('${from}'); module.exports = text => (/\\bS\\b/.test(text) && word !== 'off' ? 'r' : 'p');\n`;

// [what, main's files, this checkout's, the exit code, what is said]
const ROWS = [
  // Found by itself. Each of these ended with exit 2 before, and the message named no way out.
  ['a file it asks with loads a new one', main, { [ASK]: loads('./support/help.cjs'), [HELP]: word() }, 3, differs(ASK, HELP)],
  ['the same through a second new one', main, { [ASK]: loads('./support/help.cjs'), [HELP]: loads('./more.cjs'), [MORE]: word() }, 3, differs(ASK, HELP, MORE)],
  ['main has it so already, and only the check changed', behind, changed, 0, differs()],
  ['the same, and something is lost', behind, loose, 1, LOST],
  ['only the one behind the file it asks with changed', behind, { [READER]: reader(), [HELP]: word('S ') }, 3, differs(HELP)],
  ['the path is joined', { ...behind, [ASK]: `${PATH}module.exports = require(path.join(__dirname, 'support', 'help.cjs'));\n` }, changed, 0, differs()],
  ['a file that is started as a program', { ...main, [ASK]: starts("path.join(__dirname, 'support/help.cjs')"), [HELP]: "process.stdout.write('S');\n" }, loose, 1, LOST],
  ['a file of data', { ...main, [ASK]: loads('./word.json'), [DATA]: '"S"' }, { ...changed, [DATA]: '"S "' }, 3, differs(DATA)],
  ['a file that is loaded for one text only', { ...main, [TABLE]: asking({ ask: "text => reader(text.replaceAll('X', /loud/.test(text) ? require('../ask.cjs') : 'S'))" }) }, { ...changed, [ASK]: word('S ') }, 3, differs(ASK)],
  ['another table that this one asks with', { [TABLE]: table({ texts: 'cases' }), [SECOND]: reader(), [OTHER]: table({ name: 'other', check: 'second check', file: SECOND, texts: 'cases', open: "const { name } = require('./made-up.cjs'); const reader = require('../../scripts/second.cjs'); return text => name && reader(text.replaceAll('X', 'S'));" }) }, { [SECOND]: reader('/loud/.test(text)'), [READER]: reader() }, 1, /LOST \d+ with loud \(second check: shell\)/],
  ['what main asks with is gone here, and the file that loads it is not changed', { ...main, [ASK]: "let word = 'S'; try { word = require('./support/help.cjs'); } catch { /* none */ } module.exports = word;\n", [HELP]: word('S ') }, { ...changed, [HELP]: null }, 2, say('repo/tests/ask\\.cjs', "require\\('\\./support/help\\.cjs'\\) finds no file")],
  // A script, a skill, a hook or a file with cases stays main's own, though what is loaded from it is changed here.
  ["stays main's: the check itself, loaded by what it asks with", { ...main, [ASK]: "require('../scripts/reader.cjs'); module.exports = 'S';\n" }, { ...loose, [ASK]: "require('../scripts/reader.cjs'); module.exports = 'S';// changed\n" }, 1, LOST],
  ["stays main's: the check, asked through a file of repo/tests", { [TABLE]: table({ texts: 'cases', open: "const reader = require('../ask.cjs'); return text => reader(text.replaceAll('X', 'S'));" }), [ASK]: loads('../scripts/reader.cjs') }, { ...loose, [ASK]: `${loads('../scripts/reader.cjs')}// changed\n` }, 1, LOST],
  ["stays main's: a script behind the check, which the question loads too", { ...main, [READER]: wordy('./second.cjs'), [SECOND]: word('on'), [ASK]: "require('../scripts/second.cjs'); module.exports = 'S';\n" }, { [READER]: wordy('./second.cjs'), [SECOND]: word('off') }, 1, /LOST \d+ with/],
  ["stays main's: a skill's script", { ...main, [READER]: wordy('../../skills/one/scripts/word.cjs'), [SKILL]: word('on'), [ASK]: "require('../../skills/one/scripts/word.cjs'); module.exports = 'S';\n" }, { [READER]: wordy('../../skills/one/scripts/word.cjs'), [SKILL]: word('off') }, 1, /LOST \d+ with/],
  ["stays main's: a hook's script, two files further on", { ...behind, [READER]: wordy('./toolkit-hook-word.cjs'), [HOOK]: word('on'), [HELP]: "require('../../scripts/toolkit-hook-word.cjs'); module.exports = 'S';\n" }, { [READER]: wordy('./toolkit-hook-word.cjs'), [HOOK]: word('off') }, 1, /LOST \d+ with/],
  ["stays main's: a script whose path goes through repo/tests", { ...main, [READER]: wordy('./second.cjs'), [SECOND]: word('on'), [ASK]: "require('../tests/support/../../scripts/second.cjs'); module.exports = 'S';\n", [HELP]: word() }, { [READER]: wordy('./second.cjs'), [SECOND]: word('off') }, 1, /LOST \d+ with/],
  ["stays main's: a data file beside the check", { ...main, [READER]: wordy('./word.json'), 'repo/scripts/word.json': '"on"', [ASK]: "require('../scripts/word.json'); module.exports = 'S';\n" }, { [READER]: wordy('./word.json'), 'repo/scripts/word.json': '"off"' }, 1, /LOST \d+ with/],
  ["a file with cases is not given to main, so what it loads is not either", { ...main, [CASES]: `${forms()}module.exports = 'S';\n`, [ASK]: loads('./made-up.test.cjs') }, { ...changed, [CASES]: `${forms()}module.exports = 'S ';\n` }, 3, differs(CASES)],
  // A file of repo/tests that main's own check uses is main's code, and is changed here.
  ["main's check loads a file of repo/tests that is changed here", { ...main, [READER]: wordy('../tests/ask.cjs'), [ASK]: word('S') }, { [READER]: wordy('../tests/ask.cjs'), [ASK]: word('off') }, 2, /main's own checks use repo\/tests\/ask\.cjs, which is changed here[^\n]*Land a pull request of its own first: it puts what those checks use into a file under repo\/scripts/],
  ['the same two files further on', { ...behind, [READER]: wordy('../tests/ask.cjs') }, { [READER]: wordy('../tests/ask.cjs'), [HELP]: word('off') }, 2, /main's own checks use repo\/tests\/support\/help\.cjs/],
  ['the same with a file of data', { ...main, [READER]: wordy('../tests/word.json'), [DATA]: '"S"', [ASK]: loads('./word.json') }, { [READER]: wordy('../tests/word.json'), [DATA]: '"off"' }, 2, /main's own checks use repo\/tests\/word\.json/],
  ["main's check loads one that is not changed", { ...main, [READER]: wordy('../tests/ask.cjs') }, { [READER]: `${wordy('../tests/ask.cjs')}// changed\n` }, 0, differs()],
  // What cannot be followed ends red, with the file and the way out.
  ['a name instead of a path', main, { [ASK]: "const at = './support/' + 'help.cjs'; module.exports = require(at);\n", [HELP]: word() }, 2, say('repo/tests/ask\\.cjs', "require\\('\\./support/'\\) finds no file")],
  ['the same where only some texts load it', behind, { ...changed, [HELP]: "const at = './mo' + 're.cjs'; module.exports = { toString: () => require(at) };\n", [MORE]: word() }, 2, say('repo/tests/support/help\\.cjs', "require\\('\\./mo'\\) finds no file")],
  ['the same where a failed load would be passed over', main, { ...changed, [ASK]: "let word = 'S'; try { word = require(process.env.NO_SUCH || './none.cjs'); } catch { /* none */ } module.exports = word;\n" }, 2, say('repo/tests/ask\\.cjs', 'require\\(process\\.env')],
  ['a program whose path is a name', main, { [ASK]: starts("[__dirname, 'support/help.cjs'].join('/')"), [HELP]: "process.stdout.write('S');\n" }, 2, say('repo/tests/ask\\.cjs', 'spawnSync')],
  ['a name in the table itself', main, { [TABLE]: `const at = ['../ask', 'cjs'].join('.');\n${asking({ ask: "text => reader(text.replaceAll('X', require(at)))" })}` }, 2, say('repo/tests/decisions/made-up\\.cjs', 'require\\(at\\)')],
  ['a name that is glued together outside repo/tests: main\'s own script is asked', { ...main, [SECOND]: word(), [ASK]: "const at = '../scripts/' + 'second.cjs'; module.exports = require(at);\n" }, loose, 1, LOST],
  ['a file that is read and not loaded', { ...main, [TEXT]: 'S' }, { [ASK]: "module.exports = require('node:fs').readFileSync(`${__dirname}/word.txt`, 'utf8');\n" }, 2, LACKS],
  ['a new script', main, { [ASK]: loads('../scripts/second.cjs'), [SECOND]: word() }, 2, LACKS],
  ['a file that is nowhere', main, { [ASK]: loads('./support/none.cjs') }, 2, /could not|cannot|Cannot find module/],
  // The way out works: what reading cannot find is named by hand, and then listed like the rest.
  ['the way out: the two files are named', { ...main, [TABLE]: asking({ asks: [ASK, HELP] }), [ASK]: "const at = './support/' + 'help.cjs'; module.exports = require(at);\n", [HELP]: word() }, { ...changed, [HELP]: word('S ') }, 3, differs(HELP)],
  ['the way out: the data file is named', { ...main, [TABLE]: asking({ asks: [TEXT] }), [ASK]: "module.exports = require('node:fs').readFileSync(`${__dirname}/word.txt`, 'utf8');\n", [TEXT]: 'S' }, loose, 1, LOST],
  ['the way out: what the scope file declares', { ...main, [SCOPE]: JSON.stringify({ dynamic_requires: [{ file: ASK, loads: [HELP] }] }), [ASK]: "const at = './support/' + 'help.cjs'; module.exports = require(at);\n", [HELP]: word() }, loose, 1, LOST],
  // A case that is gone, though its blanks alone tell it from one that is there.
  ['taken out: a tab that ends a document is a blank now', { [CASES]: forms([...FORMS, 'cat <<-E\n\tE\nX']) }, { ...changed, [CASES]: forms([...FORMS, 'cat <<-E\n E\nX']) }, 3, /lack cases of main's: 1 \([^)]* FORMS, 1 taken out\)/],
  ['taken out: a blank that is a tab now', { [CASES]: forms([...FORMS, 'cat <<-E\n E\nX']) }, { ...changed, [CASES]: forms([...FORMS, 'cat <<-E\n\tE\nX']) }, 3, /FORMS, 1 taken out/],
  ['taken out: two blanks in quotes are one now', { [CASES]: forms([...FORMS, "say 'a  b' X"]) }, { ...changed, [CASES]: forms([...FORMS, "say 'a b' X"]) }, 3, /FORMS, 1 taken out/],
  ['taken out: the one of two that has a tab', { [CASES]: forms([...FORMS, 'ls;\tX']) }, { ...changed, [CASES]: forms() }, 3, /FORMS, 1 taken out/],
  ['taken out: a blank behind the word that ends a document is gone', { [CASES]: forms([...FORMS, 'cat <<E\nE \nX']) }, { ...changed, [CASES]: forms([...FORMS, 'cat <<E\nE\nX']) }, 3, /FORMS, 1 taken out/],
  ['taken out: the blank behind the last word is gone', { [CASES]: forms([...FORMS, 'X \\ ']) }, { ...changed, [CASES]: forms([...FORMS, 'X \\']) }, 3, /FORMS, 1 taken out/],
  ['still there: the same characters in another list, between quotes of the other kind', { [CASES]: forms([...FORMS, "say 'a  b'  X"]) }, { ...changed, [CASES]: `${forms()}const MORE = [['r', "say 'a  b'  X"]];\n`, [TABLE]: table({ texts: 'cases', cases: { [CASES]: ['FORMS', 'MORE'] } }) }, 0, /lack cases of main's: 0\./],
];
const ask = (name, before, now, code, said) => test(name, async () => {
  const run = await compare({ before: { [TABLE]: table({ texts: 'cases' }), ...before }, now: { [READER]: before[READER] ?? reader(), ...now } });
  assert.equal(run.code, code, run.said); if (typeof said === 'string') assert.ok(run.said.includes(said), run.said); else assert.match(run.said, said);
});
for (const [name, before, now, code, said] of ROWS) ask(name, before, now, code, said);

// Each place above that leaves something out or takes two things as the same, with new inputs that meet its condition and must still be
// stopped, asked for or shown.
const blindAt = (at, rest = '') => `const at = [${JSON.stringify(at)}].join(''); ${rest}module.exports = require(at);\n`; const BLIND = say('repo/tests/ask\\.cjs', 'require\\(at\\)'); const taken = (from, to) => [{ [CASES]: forms([...FORMS, from]) }, { ...changed, [CASES]: forms([...FORMS, to]) }, 3, /FORMS, 1 taken out/];
const BREAKS = [
  // Main's own checks are looked at only where a file given to main is changed here.
  ["apart: main's check starts the changed file as a program", { ...main, [READER]: `${PATH}require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '../tests/ask.cjs')]);\n${reader()}` }, { [READER]: `${PATH}require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, '../tests/ask.cjs')]);\n${reader()}`, [ASK]: word('S ') }, 2, /main's own checks use repo\/tests\/ask\.cjs/],
  ['apart: two files are changed, and the check uses the second', { ...behind, [READER]: wordy('../tests/support/help.cjs') }, { [READER]: wordy('../tests/support/help.cjs'), [ASK]: `${loads('./support/help.cjs')}// changed\n`, [HELP]: word('off') }, 2, /main's own checks use repo\/tests\/support\/help\.cjs/],
  ['apart: only the second check of the table uses it', { ...main, [TABLE]: asking({ more: [{ check: 'second check', file: SECOND, texts: 'cases' }] }), [SECOND]: wordy('../tests/ask.cjs') }, { [READER]: reader(), [SECOND]: wordy('../tests/ask.cjs'), [ASK]: word('off') }, 2, /main's own checks use repo\/tests\/ask\.cjs/],
  ['apart: how the check loads it cannot be followed', { ...main, [READER]: "const at = ['../tests/ask.cjs'].join(''); const word = require(at); module.exports = text => (/\\bS\\b/.test(text) && word !== 'off' ? 'r' : 'p');\n" }, { [READER]: reader(), [ASK]: word('S ') }, 3, differs(ASK)],
  // Only files of repo/tests are given to main, and none with cases.
  ['given: a file with cases that loads one that is changed', { ...main, [ASK]: loads('./more.test.cjs'), 'repo/tests/more.test.cjs': loads('./support/help.cjs'), [HELP]: word() }, { ...changed, [HELP]: word('S ') }, 2, LACKS],
  ['given: a folder whose name only begins like repo/tests', { ...main, [ASK]: loads('../tests-more/word.cjs'), 'repo/tests-more/word.cjs': word() }, loose, 2, LACKS],
  ["given: a changed script behind a second one of the checkout", { ...main, [READER]: wordy('./second.cjs'), [SECOND]: loads('./toolkit-hook-word.cjs'), [HOOK]: word('on'), [ASK]: "require('../scripts/second.cjs'); module.exports = 'S';\n" }, { [READER]: wordy('./second.cjs'), [HOOK]: word('off'), [ASK]: "require('../scripts/second.cjs'); module.exports = 'S';// changed\n" }, 1, /LOST \d+ with/],
  ['given: a file of data whose name looks like one with cases', { ...main, [ASK]: loads('./word.test.json'), 'repo/tests/word.test.json': '"S"' }, { ...changed, 'repo/tests/word.test.json': '"S "' }, 3, differs('repo/tests/word.test.json')],
  // A path outside repo/tests with no file here is passed over.
  ['passed over: a load that cannot be followed stands behind it', { ...main, [SECOND]: word() }, { [SECOND]: null, [ASK]: `try { require('../scripts/second.cjs'); } catch { /* none */ }\n${blindAt('./support/help.cjs')}`, [HELP]: word() }, 2, BLIND],
  ['passed over: another file of the walk cannot be followed', { ...behind, [SECOND]: word() }, { [SECOND]: null, [ASK]: "try { require('../scripts/second.cjs'); } catch { /* none */ }\nmodule.exports = require('./support/help.cjs');\n", [HELP]: blindAt('./more.cjs'), [MORE]: word() }, 2, say('repo/tests/support/help\\.cjs', 'require\\(at\\)')],
  ['passed over: main does not have it either', main, { [ASK]: loads('../scripts/none.cjs') }, 2, LACKS],
  ['passed over: the path leaves repo/tests and comes back', main, { ...changed, [ASK]: "let word = 'S'; try { word = require('../scripts/../tests/none.cjs'); } catch { /* none */ } module.exports = word;\n" }, 2, say('repo/tests/ask\\.cjs', 'require')],
  // A file that `asks` names, or that the scope file declares, may load what cannot be followed.
  ['named: what it loads is not named, and changed', { ...main, [TABLE]: asking({ asks: [ASK] }), [ASK]: blindAt('./support/help.cjs'), [HELP]: word() }, { ...changed, [HELP]: word('S ') }, 2, LACKS],
  ['named: a second one beside it is not', { ...behind, [TABLE]: asking({ asks: [ASK] }) }, { ...changed, [HELP]: blindAt('./more.cjs'), [MORE]: word() }, 2, say('repo/tests/support/help\\.cjs', 'require\\(at\\)')],
  ['named: what it loads is not named, and a failed load is passed over', { ...main, [TABLE]: asking({ asks: [ASK] }), [ASK]: "const at = ['./support/help.cjs'].join(''); let word = 'S'; try { word = require(at); } catch { /* none */ } module.exports = word;\n", [HELP]: word() }, { ...changed, [HELP]: word('S ') }, 3, differs(HELP)],
  ['declared: what it starts is not', { ...main, [SCOPE]: JSON.stringify({ dynamic_requires: [{ file: ASK, loads: [] }] }) }, { [ASK]: starts("[__dirname, 'support/help.cjs'].join('/')"), [HELP]: "process.stdout.write('S');\n" }, 2, say('repo/tests/ask\\.cjs', 'spawnSync')],
  // Two cases that differ in the length of a gap alone are two.
  ['a gap: between plain words', ...taken('more  X', 'more    X')],
  ['a gap: behind quotes', ...taken("say 'a b'  X", "say 'a b' X")],
  ['a gap: two tabs are one now', ...taken('cat <<-E\n\t\tE\nX', 'cat <<-E\n\tE\nX')],
  ['a gap: in the words of a document', ...taken('cat <<E\na  b\nE\nX', 'cat <<E\na b\nE\nX')],
  ['a gap: behind a remark with an apostrophe', ...taken("ls # it's\nsay 'a  b' X", "ls # it's\nsay 'a b' X")],
  ['a gap: where a value is cut', ...taken('more ${A#a  b} X', 'more ${A#a b} X')],
  ['a gap: a blank behind an escape, which makes two words of one', ...taken('more a\\  b X', 'more a\\ b X')],
  ["a gap: PowerShell's escape", ...taken('more a`  b X', 'more a` b X')],
  ['a gap: a quote that is not closed', ...taken("more 'a  b X", "more 'a b X")],
  ['a gap: a tab behind a blank is two blanks now', ...taken('cat <<-E\n \tE\nX', 'cat <<-E\n  E\nX')],
];
for (const [name, before, now, code, said] of BREAKS) ask(name, before, now, code, said);

// The CI job, as its author meets it.
const WHY = 'The word it asks with stands in a file of its own now.'; const lines = (...names) => `## Compare with main\n\n${names.map(name => `- ${name}: ${WHY}\n`).join('')}`;
for (const [name, given, code, said] of [
  ['a new file behind what it asks with owes a line of its own', { before: main, now: { [ASK]: loads('./support/help.cjs'), [HELP]: word() }, body: lines(ASK) }, 1, /- repo\/tests\/support\/help\.cjs \(differs from main[^\n]*NOT ANSWERED, no line names it/],
  ['with both lines it is green', { before: main, now: { [ASK]: loads('./support/help.cjs'), [HELP]: word() }, body: lines(ASK, HELP) }, 0, /The word it asks with stands/],
  ['a change of the check alone owes nothing for it', { before: behind, now: changed }, 0, /Nothing that main stops/],
  ['what cannot be followed is red with the way out', { before: main, now: { [ASK]: "const at = './support/' + 'help.cjs'; module.exports = require(at);\n", [HELP]: word() }, body: lines(ASK, HELP) }, 1, /what repo\/tests\/ask\.cjs loads or starts cannot be read from its text[^\n]*Write the path out in full/],
]) test(`the job: ${name}`, async () => { const run = await job(given); assert.equal(run.code, code, run.said); assert.match(run.said, said); });
