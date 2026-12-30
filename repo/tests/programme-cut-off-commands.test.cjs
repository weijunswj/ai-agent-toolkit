'use strict';

// Row commands (programme.cjs row-write) that are cut off at the same moment, and what the next run of one of them says: every line they
// wrote over is back or named, and two lines are called one only where they are one (#2366 rows 98 to 100). The rules under it are tried
// in programme-page-parts.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const { doneWhenChecks } = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const SINCE = require(path.join(SCRIPTS, 'programme-readers.cjs')).ROW_NUMBERS_READERS_SINCE;
const { fixture, tmp } = require('./support/programme-net-fixture.cjs');

const PAGE = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] The first row holds\n- [ ] The second row holds\n- [ ] **PR 7 G2 L1 (real):** the third row\n\n## Notes\n\n- [ ] a note, not a row\n';
const bodyOf = github => github.issues.get(30).body;
const numbers = body => doneWhenChecks(body).map(row => `${row.id} ${row.ticked ? 'x' : ' '} ${row.text}`);
const edited = (github, edit) => { const issue = github.issues.get(30); github.pageEdits(issue); issue.body = edit(issue.body); github.pageEdits(issue); };
// The command end to end, as the controller runs it. With `min` the page's rows have numbers.
function programme({ min = null } = {}) {
  const fx = fixture([{ issue: 30, body: PAGE }, { issue: 31, body: PAGE.replace(/row/g, 'line') }], { minToolkit: min }), deps = fx.deps;
  fx.deps = () => ({ ...deps(), toolkitVersion: min || '3.9.0', nowMs: () => fx.github.clock, pause: () => {} });
  const writes = () => fx.github.calls.filter(call => call.method === 'PATCH').length;
  fx.row = (argv, text = null) => {
    const file = path.join(tmp(), 'text.md'), before = writes();
    if (text !== null) fs.writeFileSync(file, text);
    return { ...fx.run(['row-write', '--issue', '30', ...argv, ...(text === null ? [] : ['--file', file])]), sent: writes() - before };
  };
  return fx;
}

// The command lines RUNS run at the same moment, all from one page: the first one's edit lands last, and each is cut off right after its own.
// Right before those edits land the edits by hand BY. Cut-off runs are stopped by an error of the test, which no command catches.
const CUT_OFF = 'cut off by the test';
function cutTogether(fx, [[argv, text = null], ...others], by) {
  let sent = false, busy = false;
  fx.github.intercept(call => {
    if (busy || sent === 'over') return null;
    if (sent) throw new Error(CUT_OFF);
    if (call.method !== 'PATCH') return null;
    busy = true; if (others.length) cutTogether(fx, others, by); else for (const edit of [by].flat()) edited(fx.github, edit); busy = false;
    sent = true;
    return null;
  });
  const { error } = fx.row(argv, text);
  assert.equal(error?.message, CUT_OFF, argv.join(' '));
  sent = 'over';
}
const LATER = 24 * 3600000, NOTE = 'A note by hand.', noted = body => body.replace('Rows get lost.\n', `Rows get lost.\n\n${NOTE}\n`);
const tickOf = (row, to) => body => body.replace(new RegExp(`- \\[.\\] ((?:\\*\\*\\d+\\.\\*\\* )?${row})`), `- [${to}] $1`);
const TICK = ['--tick', 'second row'], TICK_THIRD = ['--tick', 'third row'], runAgain = (fx, argv, text = null) => { fx.github.clock += LATER; return fx.row(argv, text); };

// #2366 row 98. The tick was made and taken back before, so the cut-off command's own first edit was not taken for the first of a run.
// Red on main: the message names the other command's tick alone, and the note is on no page.
for (const [what, before] of [['the change made and taken back by hand before', [tickOf('The second row', 'x'), tickOf('The second row', ' ')]], ['nothing before', []]])
  test(`#2366 row 98: a note that two commands cut off together wrote over is back or named | ${what}`, () => {
    const fx = programme();
    for (const edit of before) { fx.github.clock += LATER; edited(fx.github, edit); }
    fx.github.clock += LATER;
    cutTogether(fx, [[TICK], [TICK_THIRD]], noted);
    assert.ok(!bodyOf(fx.github).includes(NOTE), 'the note is off');
    const { error } = runAgain(fx, TICK);
    assert.ok(bodyOf(fx.github).includes(NOTE) || error?.message.includes(`"${NOTE}"`), error?.message ?? 'nothing was said');
  });
// Its twin: a whole run saw what its writes replaced, so what a person takes off after it is nobody's loss.
test('#2366 row 98: a note a person took off after a whole run, whose change was made and taken back before, is not named', () => {
  const fx = programme();
  for (const edit of [tickOf('The second row', 'x'), tickOf('The second row', ' '), noted]) { fx.github.clock += LATER; edited(fx.github, edit); }
  assert.equal(runAgain(fx, TICK).error, null);
  fx.github.clock += LATER; edited(fx.github, body => body.replace(`\n${NOTE}\n`, ''));
  const left = bodyOf(fx.github), { error, result, sent } = runAgain(fx, TICK);
  assert.deepEqual([error, result?.outcome, sent, bodyOf(fx.github)], [null, 'NOOP', 0, left]);
});

// #2366 row 100. The change is there and only a new row waits for its number: the command wrote that number and never asked what the
// cut-off run had written over. Red on main: DONE, and the note is on no page.
for (const [what, runs] of [['one command', [[TICK]]], ['two commands together', [[TICK], [TICK_THIRD]]]])
  test(`#2366 row 100: a note a cut-off command wrote over is back or named, also when a row put on by hand since waits for its number | ${what}`, () => {
    const fx = programme({ min: SINCE });
    assert.equal(fx.row(['--number']).error, null);
    fx.github.clock += LATER;
    cutTogether(fx, runs, noted);
    assert.ok(!bodyOf(fx.github).includes(NOTE), 'the note is off');
    fx.github.clock += LATER; edited(fx.github, body => body.replace(/(- \[.\] .*the third row\n)/, '$1- [ ] A row by hand\n'));
    const { error } = runAgain(fx, TICK);
    assert.ok(bodyOf(fx.github).includes(NOTE) || error?.message.includes(`"${NOTE}"`), error?.message ?? 'nothing was said');
  });
// Its twin: nothing was cut off, so the row gets its number and nothing is named or put back.
test('#2366 row 100: a finished command run again only gives a new row its number', () => {
  const fx = programme({ min: SINCE });
  for (const edit of [noted, body => body.replace(`\n${NOTE}\n`, '')]) { assert.equal(runAgain(fx, TICK).error, null); fx.github.clock += LATER; edited(fx.github, edit); }
  edited(fx.github, body => body.replace(/(- \[.\] .*the third row\n)/, '$1- [ ] A row by hand\n'));
  const { error, result, sent } = runAgain(fx, TICK);
  assert.deepEqual([error, result?.outcome, sent], [null, 'DONE', 1]);
  assert.deepEqual(numbers(bodyOf(fx.github)).at(-1), '4   A row by hand');
  assert.ok(!bodyOf(fx.github).includes(NOTE));
});

// A warning that is not true: GitHub's list is the same whether an older page lost the note, or its own writer took it off while ticking a
// row. Either answer ends it: put on again, it is there once and the next run has nothing to say; left off, no run writes the page.
const tookOff = body => tickOf('\\*\\*PR 7', 'x')(body.replace(`\n${NOTE}\n`, ''));
for (const [row, min, before, since] of [[98, null, [tickOf('The second row', 'x'), tickOf('The second row', ' ')], []], [100, SINCE, [], [body => body.replace(/(- \[.\] .*the third row\n)/, '$1- [ ] A row by hand\n')]]])
  for (const [answer, does] of [['puts the note on again', [noted]], ['leaves it off', []]]) test(`#2366 row ${row}: a note its own writer took off is named, and whoever ${answer} is done`, () => {
    const fx = programme({ min });
    if (min) assert.equal(fx.row(['--number']).error, null);
    for (const edit of before) { fx.github.clock += LATER; edited(fx.github, edit); }
    fx.github.clock += LATER;
    cutTogether(fx, [[TICK]], [noted, tookOff]);
    fx.github.clock += LATER; for (const edit of since) edited(fx.github, edit);
    const { error } = runAgain(fx, TICK), left = 'If the page is right as it is, nothing is left to do, and the same command says this again';
    assert.ok(error?.message.includes(`"${NOTE}"`) && error.message.includes(left), error?.message ?? 'nothing was said');
    // The tick it also names was lost, so it goes on again in both answers.
    fx.github.clock += LATER; for (const edit of [tickOf('\\*\\*PR 7', 'x'), ...does]) edited(fx.github, edit);
    const page = bodyOf(fx.github), again = runAgain(fx, TICK);
    assert.deepEqual([again.sent, bodyOf(fx.github)], [0, page]);
    assert.equal(page.split(NOTE).length - 1, does.length);
    if (does.length) assert.deepEqual([again.error, again.result?.outcome], [null, 'NOOP']);
    else assert.ok(again.error?.message.includes(left) && !again.error.message.includes('the third row'), again.error?.message ?? 'nothing was said');
  });

// #2366 row 99. Red on main: two rows, each added by a command of its own, were called one line, and the message said to keep one of them.
for (const min of [null, SINCE]) test(`#2366 row 99: a lost row beside another command's row that came back in its place are both named, never one as the other | ${min ? 'numbered rows' : 'no numbers'}`, () => {
  const fx = programme({ min }), number = min ? '**4.** ' : '';
  if (min) assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK], [['--add'], 'Row of the second command'], [['--add'], 'Row of the first command']], body => body.replace('Rows get lost.', 'Rows get lost, says a person.'));
  assert.equal(runAgain(fx, ['--add'], 'Row of the first command').error, null);
  const { error } = runAgain(fx, TICK);
  assert.ok(error?.message.includes(`"- [ ] ${number}Row of the second command". The page now has "- [ ] ${number}Row of the first command" in its place, which may be another line: keep each of the two that is wanted.`), error?.message ?? 'nothing was said');
});
// Its twin: the same row in two states is there once, and one of the two is kept.
for (const min of [null, SINCE]) test(`#2366 row 99: a row somebody ticked, back without its tick, is still one line of which one is kept | ${min ? 'numbered rows' : 'no numbers'}`, () => {
  const fx = programme({ min }), number = min ? '**3.** ' : '';
  if (min) assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK], [['--add'], 'Row of another command']], tickOf('\\*\\*PR 7', 'x'));
  const { error } = runAgain(fx, TICK), row = `${number}**PR 7 G2 L1 (real):** the third row`;
  assert.ok(error?.message.includes(`"- [x] ${row}". The page now has "- [ ] ${row}" in its place: compare the two and keep the one that is right, not both.`), error?.message ?? 'nothing was said');
});
