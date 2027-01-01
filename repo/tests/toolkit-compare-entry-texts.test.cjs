'use strict';

// repo/scripts/toolkit-compare-main.cjs asks the texts of main's own `meant` entries too, whether or not this checkout still has the entry, and
// names one that leaves the list, as it names a case that is taken out: or a stop that is lost there would go unseen from then on. Made-up
// checks, S being the command to stop. A file beside toolkit-compare-landed.test.cjs, which would pass its time budget with these rows.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, job, reader, table } = require('./toolkit-compare-main-support.cjs');

const SECOND = 'repo/scripts/second.cjs'; const OTHER = 'repo/tests/decisions/other.cjs'; const OLD = 'a loud word only prints'; const NEW = 'this release prints loud words again';
const TWO = { settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')) + reader(`${text.replaceAll('X', 'S')} #tab`)" };
const entry = (texts, why = OLD, where = ['check: shell']) => ({ texts, where, why }); const own = (meant = [], extra = {}) => table({ texts: 'cases', meant, ...extra }); const touched = `${reader()}// changed\n`;
const NONE = 'loud none X'; const held = (why, where) => ({ [TABLE]: own([entry([NONE], why, where)]) }); const gone = (texts = [NONE]) => `${TABLE} meant, ${texts.length} taken out`; const QUIET = '/loud none/.test(text)';

// [what, main's files, this checkout's, the exit code, what is said, each of them]
const ROWS = [
  ["main's entry taken out, its text lost anew", held(), { [READER]: reader(QUIET), [TABLE]: own() }, 1, 'LOST 1 with loud (check: shell): ["loud none X"]', gone()],
  ["main's entry taken out, its text lost in a second place", { [READER]: reader(`${QUIET} && !/#tab/.test(text)`), [TABLE]: own([entry([NONE])], TWO) }, { [READER]: reader(QUIET), [TABLE]: own([], TWO) }, 1, 'LOST 1 with loud (check: tab)', gone()],
  ["main's entry taken out, and nothing is lost", held(), { [READER]: touched, [TABLE]: own() }, 3, `Lists that lack cases of main's: 1 (${gone()}).`],
  ["main's entry taken out, and no check changed", held(), { [READER]: reader(), [TABLE]: own() }, 3, gone()],
  ['step: it has a case now', held(), { [READER]: touched, [TABLE]: own(), [CASES]: forms([...FORMS, NONE]) }, 0, "Lists that lack cases of main's: 0."],
  ['step: it has a case now, and is lost', held(), { [READER]: reader(QUIET), [TABLE]: own(), [CASES]: forms([...FORMS, NONE]) }, 1, 'LOST 1 with loud'],
  ['taken out: one text of an entry with two', { [TABLE]: own([entry([NONE, 'loud rare X'])]) }, { [READER]: reader('/loud rare/.test(text)'), [TABLE]: own([entry([NONE])]) }, 1, '["loud rare X"]', gone(['loud rare X'])],
  ['taken out: but another entry here holds it', held(), { [READER]: reader(QUIET), [TABLE]: own([entry([NONE], NEW)]) }, 0, `settled (check: shell): "${NONE}"`, "Lists that lack cases of main's: 0."],
  ['taken out: only the length of a gap changed', held(), { [READER]: touched, [TABLE]: own(), [CASES]: forms([...FORMS, 'loud  none X']) }, 0, "Lists that lack cases of main's: 0."],
  ['taken out: a gap in quotes changed', { [TABLE]: own([entry(["loud 'a  b' X"])]) }, { [READER]: touched, [TABLE]: own(), [CASES]: forms([...FORMS, "loud 'a b' X"]) }, 3, gone(['x'])],
  ['taken out: a second table of main holds it for a check of its own', { ...held(), [SECOND]: reader(), [OTHER]: table({ name: 'other', check: 'second check', file: SECOND, texts: 'cases' }) }, { [READER]: reader(QUIET), [TABLE]: own(), [OTHER]: table({ name: 'other', check: 'second check', file: SECOND, texts: 'cases', meant: [entry([NONE], NEW, ['second check: shell'])] }) }, 1, 'LOST 1 with loud (check: shell)', gone()],
];
const says = (said, parts) => { for (const part of parts) assert.ok(said.includes(part), `${part}\n${said}`); };
for (const [name, before, now, code, ...parts] of ROWS) test(name, async () => {
  const run = await compare({ before: { [TABLE]: own(), ...before }, now: { [READER]: before[READER] ?? reader(), ...now } }); assert.equal(run.code, code, run.said); says(run.said, parts);
});

// The CI job of a pull request that takes the entry out.
for (const [name, files, code, ...parts] of [
  ['red where a text goes with the entry and nobody asks it again', { before: held(), now: { [TABLE]: own() } }, 1, `${gone()} (texts of main's entries taken out: "${NONE}"): NOT ANSWERED, no line names it`],
  ['green where the description answers for it', { before: held(), now: { [TABLE]: own() }, body: `## Compare with main\n\n- ${gone()}: No shell runs a text of this kind since the last release.\n` }, 0, 'No shell runs a text of this kind'],
]) test(`the job: ${name}`, async () => { const run = await job(files); assert.equal(run.code, code, run.said); says(run.said, parts); });
