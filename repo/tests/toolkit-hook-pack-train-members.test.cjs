'use strict';

// A merge train names each member that did not answer in its own description, for a fix (check-expectations) or a new row (check-new-rows) of
// repo/scripts/toolkit-hook-pack.cjs. A file beside toolkit-hook-pack-changes-part3.test.cjs, which would pass its time budget with these rows.
const assert = require('node:assert/strict');
const test = require('node:test');
const { BASE, BETA, FIX, HOOK, READER, TOOL, WORDS, base, changes, commit, corpus, fixed, git, json, run, withRow } = require('./support/hook-pack-small-repo.cjs');

// A member may come aboard without an answer: its checks ran before a command was there, or its description changed since. The train says so, and stays green.
test('red-first: a merge train names each member that did not answer for its fixes or its new rows', async t => {
  const board = ([pr, head]) => git('merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head); const table = (...members) => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(([pr, head, by]) => `| #${pr} | \`${head}\` | RISKY | x${by ? ` (carried by #${by}: its head holds #${pr}'s)` : ''} |\n`).join('')}`;
  const member = (pr, files, from = base) => { git('checkout', '-q', '-f', '-B', `told-${pr}`, from); return [pr, commit(files, `told ${pr}`)]; }; const notes = name => `repo/docs/changelog.d/${name}.md`; const other = 'repo/tests/hook-pack/corpus/other.json';
  const five = member(5, { ...fixed }); const six = member(6, { [READER]: `${BASE[READER]}// more\n`, [notes('six')]: FIX }); const seven = member(7, { [TOOL]: '// x\n', [notes('seven')]: FIX }); const quiet = member(8, { [HOOK]: `${BASE[HOOK]}// more\n` });
  const passing = JSON.parse(corpus([{ ...BETA, id: 'OTHER.beta', payload: { tool_name: 'Bash', tool_input: { command: 'gamma' } }, kind: 'benign', expect: { decision: 'allow' } }])); const nine = member(9, { [other]: json({ ...passing, family: 'other' }) }); const ten = member(10, { [other]: json({ ...passing, family: 'other', rows: ['OTHER.beta', 'OTHER.more'].map(id => ({ ...passing.rows[0], id })) }) }); const pair = member(11, { ...fixed, [READER]: `${BASE[READER]}// pair\n` }); const proved = member(4, withRow); const over = member(3, { [HOOK]: `${BASE[HOOK]}// over\n`, [notes('over')]: FIX }, five[1]);
  const none = (...files) => changes(`none ${files.join(', ')}: only a page reads it`); const lost = new Error('no answer from there'); const warned = '::warning title=A member of this train did not answer::';
  const EXPECT = 'check-expectations'; const ROWS = 'check-new-rows'; const all = 'A merge train: each member answered for its own ';
  for (const [why, command, members, pulls, ...says] of [
    ['both answered', EXPECT, [five, six], {}, `${all}fixes.`], ['one has no such line', EXPECT, [five, six], { 5: '## WHY\n\nx\n' }, `${warned}#5 owes an answer for its own fixes: ${WORDS}\n`],
    ['the second one has none', EXPECT, [five, six], { 6: '' }, `#6 owes an answer for its own fixes: ${READER}\n`], ['neither has', EXPECT, [five, six], { 5: '', 6: '' }, '#5 owes', '#6 owes'],
    ["it answers for another member's file", EXPECT, [five, six], { 5: none('small-reader.cjs'), 6: none('small-words.cjs') }, `#5 owes an answer for its own fixes: ${WORDS}\n`, `#6 owes an answer for its own fixes: ${READER}\n`],
    ['its line is in a comment', EXPECT, [five], { 5: changes('<!-- none small-words.cjs: x -->') }, '#5 owes'], ['its description could not be read', EXPECT, [five, six], { 5: lost }, `#5 owes an answer for its own fixes: ${WORDS} (the description of #5 could not be read: no answer from there)`],
    ['one that owes nothing could not be read', EXPECT, [six, seven], { 7: lost }, `${all}fixes.`], ['one without a fix in its notes', EXPECT, [six, quiet], { 8: '' }, `${all}fixes.`],
    ['a carried member answered for itself', EXPECT, [[...five, 3], over], { 3: none('small-hook.cjs'), 5: none('small-words.cjs') }, `${all}fixes.`], ['a carried member did not', EXPECT, [[...five, 3], over], { 3: none('small-hook.cjs'), 5: '' }, '#5 owes', `#3 owes an answer for its own fixes: ${WORDS}\n`],
    ['a new row that fails on the base', ROWS, [proved], { 4: '' }, 'proved NEW.beta', `${all}new rows.`], ['a new row that passes there', ROWS, [proved, nine], { 9: '' }, `${warned}#9 owes an answer for its own new rows: OTHER.beta\n`], ['the same with its line', ROWS, [nine], { 9: changes('OTHER.beta: guard: gamma still runs') }, `${all}new rows.`],
    ["the line in another member's description", ROWS, [proved, nine], { 4: changes('OTHER.beta: guard: gamma still runs'), 9: '' }, '#9 owes an answer for its own new rows: OTHER.beta'],
    // The break list: a member that is said to have answered, where it did not.
    ["its line is within a picture's words", EXPECT, [five], { 5: changes('![a', 'none small-words.cjs: only a page reads it', 'b](c)') }, `#5 owes an answer for its own fixes: ${WORDS}\n`], ['it answers for one of its two files', EXPECT, [pair], { 11: none('small-words.cjs') }, `#11 owes an answer for its own fixes: ${READER}\n`],
    ['it answers for one of its two new rows', ROWS, [ten], { 10: changes('OTHER.beta: guard: gamma still runs') }, '#10 owes an answer for its own new rows: OTHER.more\n'], ['the description with the line of its new row could not be read', ROWS, [nine], { 9: lost }, '#9 owes an answer for its own new rows: OTHER.beta (the description of #9 could not be read: no answer from there)'],
    ['no new row', ROWS, [five, six], { 5: '', 6: '' }, `${all}new rows.`],
  ]) await t.test(why, async () => {
    git('checkout', '-q', '-f', '-B', 'told', base); for (const one of members) if (!one[2]) board(one); const { code, text } = await run(command, table(...members), base, pulls);
    for (const said of says) assert.ok(text.includes(said), `${said}\n${text}`); assert.equal(text.split('#').length - 1, says.filter(said => said.includes('#')).reduce((sum, said) => sum + said.split('#').length - 1, 0), text); assert.equal(code, 0, text);
  });
  // What cannot be followed is told too, and never said to be answered for.
  const broken = member(2, { [HOOK]: `${BASE[HOOK]}require(process.env.NO_SUCH);\n`, [notes('two')]: FIX }); git('checkout', '-q', '-f', '-B', 'told', base); board(broken); const { code, text } = await run(EXPECT, table(broken), base, { 2: '' });
  assert.match(text, /whether each answered for its own fixes could not be seen: /); assert.doesNotMatch(text, /each member answered/); assert.equal(code, 0, text);
});
