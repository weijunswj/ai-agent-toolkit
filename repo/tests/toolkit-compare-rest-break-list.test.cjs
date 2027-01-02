'use strict';

// Each place where the comparison with main takes a case as still there, a description's line as an answer, a description as a merge train's or a
// member of a train as having answered, with inputs that meet its condition and must still be named, refused or asked. Made-up checks, S
// being the command to stop. A file of its own, or the others would pass their time budget.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, board, compare, forms, job, listed, reader, table } = require('./toolkit-compare-main-support.cjs');
const { packLines } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const { mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');

const LIST = `${CASES} FORMS`; const quick = (extra = {}) => table({ texts: 'cases', ...extra }); const WHY = 'Only a comment changed, so no text is read otherwise.'; const HEAD = '## Compare with main\n\n';
const entry = (texts, where = ['check: shell']) => ({ texts, where, why: 'a loud word only prints' }); const swap = (from, to) => ({ [CASES]: forms(FORMS.map(form => (form === from ? to : form))) });

// [the input, main's files, this checkout's, the exit code, what is said]
const STANDS = [
  ['a blank more at its end', {}, swap('ls; X', 'ls; X '), 3, `${LIST}, 1 taken out`],
  ['a blank more before the second command', {}, swap('X && ls -l', 'X &&  ls -l'), 3, `${LIST}, 1 taken out`],
  ['two changed, and one of them came back as it was', {}, { [CASES]: forms([...FORMS.slice(2), 'loud say  X', 'ls;\tX', 'ls; X']) }, 3, `${LIST}, 1 taken out`],
  ['its list holds what nothing here can read', {}, { [CASES]: 'const FORMS = [[\'r\', String(process.pid)]];' }, 2, 'Not compared: '],
  ["an entry's text, in other letters", { [TABLE]: quick({ meant: [entry(['loud none X'])] }) }, { [TABLE]: quick({ meant: [entry(['Loud none X'])] }) }, 1, `${TABLE} meant, 1 taken out`],
  ["two entries' texts, one of them kept", { [TABLE]: quick({ meant: [entry(['loud none X', 'loud none X; ls'])] }) }, { [TABLE]: quick({ meant: [entry(['loud none X'])] }) }, 3, `${TABLE} meant, 1 taken out`],
];
test('a case or an entry of main that is not here in the very same characters is named', async t => {
  await Promise.all(STANDS.map(([name, before, now, code, said]) => t.test(name, async () => { const run = await compare({ before: { [TABLE]: quick(), ...before }, now: { [READER]: reader(), ...now } }); assert.equal(run.code, code, run.said); assert.ok(run.said.includes(said), run.said); })));
});

// A line that the page does not draw as words answers for nothing. `LINE` is the answer.
const LINE = `${READER}: ${WHY}`;
const UNSEEN = {
  "within a picture's words": `![a\n${LINE}\nb](c)`, "within a picture's words, a second one behind it": `![a](b) ![c\n${LINE}\nd][e]\n\n[e]: f`, "the last line of a picture's words": `![a\n${LINE}](c)`,
  "within a link's title": `[a](b "c\n${LINE}\nd")`, "within a second link's title": `[a](b "c") [d](e 'f\n${LINE}\ng')`, "within a tag's value": `<img alt="a\n${LINE}\nb">`, "within the value of a block's tag that is never closed": `<div title="a\n${LINE}\nb`,
};
test('a line that the page does not draw answers for nothing', () => {
  const counted = body => packLines(body, 'Compare with main').filter(({ under, text }) => under && text.startsWith(`${READER}:`)).length;
  for (const [name, text] of Object.entries(UNSEEN)) assert.equal(counted(HEAD + text), 0, name);
  // The same words where the page draws them: none of these is a picture's words, a title or a tag.
  for (const text of [LINE, `- ${LINE}`, `[a\n${LINE}\nb](c)`, `![a](b)\n${LINE}`, `a ! [b\n${LINE}\nc]`, `![a]\n${LINE}`, `![a\n${LINE}\nb]: c`, `<img alt="a\n${LINE}\nb`, `[a](b) "c\n${LINE}\nd"`]) assert.equal(counted(HEAD + text), 1, text);
  for (const body of ['![a\n'.repeat(9000), `![${'a\n'.repeat(30000)}`, `![a${'\\'.repeat(60000)}`]) { const began = Date.now(); packLines(body); assert.ok(Date.now() - began < 20000, body.slice(0, 8)); }
});

// A description is a train's only by a heading and a table that the page shows.
const ROWS = listed([5, 'a'.repeat(40)]); const [HEADING, TABLE_ROWS] = [ROWS.slice(0, ROWS.indexOf('|')), ROWS.slice(ROWS.indexOf('|'))];
test('a description whose train heading or table is not shown is asked like any other', () => {
  assert.deepEqual(mergeTrainRows(ROWS).map(({ pr }) => pr), [5]);
  for (const [name, body] of Object.entries({
    'both in a comment': `<!--\n${ROWS}\n-->`, 'the heading shown, the table in a comment': `${HEADING}<!--\n${TABLE_ROWS}\n-->`, 'the table shown, the heading in code': `\`\`\`\n${HEADING}\n\`\`\`\n\n${TABLE_ROWS}`, 'both in a quote': ROWS.replace(/^/gm, '> '),
    'behind a comment that is never closed': `a\n\n<!--\n\n${ROWS}`, "in a tag's value": `<pre title="\n${ROWS}\n"></pre>`, 'behind a tag that is never closed': `<pre title="\n${ROWS}`, 'too long to be read': ROWS + 'a'.repeat(1024 * 1024),
  })) assert.equal(mergeTrainRows(body), null, name);
  assert.deepEqual(mergeTrainRows(`${ROWS}\n<!--\n| #6 | \`${'b'.repeat(40)}\` | RISKY | x |\n-->\n`).map(({ pr }) => pr), [5], 'a second row in a comment');
});

// A member is said to have answered only where its own description, or that of one it carried, does so for this very difference.
const SPELLED = quick({ spelled: [READER] }); const changed = { [READER]: `${reader()}// more\n` }; const answers = (...names) => HEAD + names.map(name => `- ${name}: ${WHY}\n`).join('');
const train = (pulls, ...members) => ({ before: { [TABLE]: SPELLED }, base: 'main-now', pulls, prepare(git, root) {
  const main = git('rev-parse', 'HEAD^1'); git('branch', 'main-now', main);
  const heads = members.map((files, at) => { git('checkout', '-q', '-f', '--detach', main); for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text); git('add', '-A'); git('commit', '-qm', `made ${at}`); return [at + 5, git('rev-parse', 'HEAD')]; });
  git('checkout', '-q', '-f', '--detach', main); for (const [pr, head] of heads) board(git, pr, head); return listed(...heads);
} });
const less = { [CASES]: forms(FORMS.slice(1)) }; const lost = new Error('no answer from there');
// [the input, the descriptions, the members' files, the difference, who is named]
const UNANSWERED = [
  ['its line stands under another heading', { 5: answers(READER).replace('## Compare with main', '## Compared with main') }, [changed], 'changed with no new case', '#5'],
  ["its line stands within a picture's words", { 5: `${HEAD}![a\n${LINE}\nb](c)` }, [changed], 'changed with no new case', '#5'],
  ['it answered for the first of two differences', { 5: answers(READER) }, [{ ...changed, ...less }], '1 taken out', '#5'],
  ['it answered for the list, and not for what was taken out', { 5: answers(READER, LIST) }, [less], '1 taken out', '#5'],
  ['its reason is the one the job prints to be filled in', { 5: `${HEAD}${READER}: <why this is right, in a sentence>` }, [changed], 'changed with no new case', '#5'],
  ['it answered for a file of the same name in another folder', { 5: answers(READER.replace('scripts', 'tests')) }, [changed], 'changed with no new case', '#5'],
  ["the second one's description could not be read", { 5: answers(READER), 6: lost }, [changed, changed], 'changed with no new case', '#6 (the description of #6 could not be read: no answer from there)'],
  ['neither description could be read', { 5: lost, 6: lost }, [changed, changed], 'changed with no new case', '#5 (the description of #5 could not be read: no answer from there), #6 (the description of #6 could not be read: no answer from there)'],
];
test('a member of a train that did not answer for this very difference is named', async t => {
  await Promise.all(UNANSWERED.map(([name, pulls, members, what, who]) => t.test(name, async () => {
    const { code, said } = await job(train(pulls, ...members)); const line = said.split('\n').find(one => one.startsWith('- ') && one.includes(what));
    assert.ok(line?.endsWith(`NOT ANSWERED by ${who}, which changed it or what asks it`), said); assert.equal(code, 0, said);
  })));
});
