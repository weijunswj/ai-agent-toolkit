'use strict';

// Row commands (programme.cjs row-write) that are cut off at the same moment, and what the next run of one of them says: every line they
// wrote over is back or named (#2366 rows 81, 98, 99, 100, 108, 114 and 115), and a warning that main does not give stops nothing the command still has to do.
// The rules under it are tried in programme-page-parts.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const { doneWhenChecks } = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const { ROW_NUMBERS_READERS_SINCE: SINCE, MOVED_ROWS_READERS_SINCE: MOVES_SINCE } = require(path.join(SCRIPTS, 'programme-readers.cjs'));
const { ProgrammeError } = require(path.join(SCRIPTS, 'programme-state.cjs'));
const { fixture, tmp } = require('./support/programme-net-fixture.cjs');

const PAGE = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] The first row holds\n- [ ] The second row holds\n- [ ] **PR 7 G2 L1 (real):** the third row\n\n## Notes\n\n- [ ] a note, not a row\n';
const bodyOf = (github, number = 30) => github.issues.get(number).body;
const numbers = body => doneWhenChecks(body).map(row => `${row.id} ${row.ticked ? 'x' : ' '} ${row.text}`);
const edited = (github, edit, number = 30) => { const issue = github.issues.get(number); github.pageEdits(issue); issue.body = edit(issue.body); github.pageEdits(issue); };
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
// Right before those edits land the edits by hand BY, and right before the first one's the edits SINCE. Cut-off runs are stopped by an
// error of the test, which no command catches.
const CUT_OFF = 'cut off by the test';
function cutTogether(fx, [[argv, text = null], ...others], by, number = 30, since = []) {
  let sent = false, busy = false;
  fx.github.intercept(call => {
    if (busy || sent === 'over') return null;
    if (sent) throw new Error(CUT_OFF);
    if (call.method !== 'PATCH') return null;
    busy = true; if (others.length) cutTogether(fx, others, by, number); else for (const edit of [by].flat()) edited(fx.github, edit, number); for (const edit of since) edited(fx.github, edit, number); busy = false;
    sent = true;
    return null;
  });
  const { error } = fx.row(argv, text);
  assert.equal(error?.message, CUT_OFF, argv.join(' '));
  sent = 'over';
}
const EITHER = 'if the two are the same line, keep the one that is right; if both are wanted, keep both.';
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

// A warning that is not true: GitHub's list is the same whether an older page lost the note, or its own writer took it off while ticking a
// row. Either answer ends it: put on again, it is there once and the next run has nothing to say; left off, no run writes the page.
const tookOff = body => tickOf('\\*\\*PR 7', 'x')(body.replace(`\n${NOTE}\n`, ''));
for (const [answer, does] of [['puts the note on again', [noted]], ['leaves it off', []]]) test(`#2366 row 98: a note its own writer took off is named, and whoever ${answer} is done`, () => {
  const fx = programme();
  for (const edit of [tickOf('The second row', 'x'), tickOf('The second row', ' ')]) { fx.github.clock += LATER; edited(fx.github, edit); }
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK]], [noted, tookOff]);
  const { error } = runAgain(fx, TICK), left = 'If the page is right as it is, nothing is left to do, and the same command may say this again';
  assert.ok(error?.message.includes(`"${NOTE}"`) && error.message.includes(left), error?.message ?? 'nothing was said');
  // The tick it also names was lost, so it goes on again in both answers.
  fx.github.clock += LATER; for (const edit of [tickOf('\\*\\*PR 7', 'x'), ...does]) edited(fx.github, edit);
  const page = bodyOf(fx.github), again = runAgain(fx, TICK);
  assert.deepEqual([again.sent, bodyOf(fx.github)], [0, page]);
  assert.equal(page.split(NOTE).length - 1, does.length);
  if (does.length) assert.deepEqual([again.error, again.result?.outcome], [null, 'NOOP']);
  else assert.ok(again.error?.message.includes(left) && !again.error.message.includes('the third row'), again.error?.message ?? 'nothing was said');
});

// ---- A warning stops nothing ----

const HAND_ROW = body => body.replace(/(- \[.\] .*the third (?:row|line)\n)/, '$1- [ ] A row by hand\n'), LINE = 'Last words by hand.', MOVE = ['--move', 'second row', '--to', '31'];
const FULL = `${Array.from({ length: 12 }, (_, at) => `- [x] Finished row ${at} ${'with many words that say what was done and how it was proved '.repeat(5)}`).join('\n')}\n`, LONG = Array.from({ length: 100 }, (_, at) => `Line ${at}${' of the long part of this page'.repeat(17)}.\n`).join('');
const full = body => `${body.replace(/- \[x\] The first (?:row|line) holds\n/, first => `${first}${FULL}`)}\n${LONG}`;
// A holder order of two row commands: the tick on #30, then one on #31.
function runOrder(fx) {
  const parent = fx.parent(), file = path.join(tmp(), 'order.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: 'order-1', parent_issue: 421, epoch: parent.controller?.epoch ?? parent.holder?.epoch ?? 1, holder_session: 'controller-1', record: 'INT-TK421-1',
    expires_at: new Date(Date.now() + 3600e3).toISOString(), ops: [{ command: 'row-write', issue: 30, tick: ['second row'] }, { command: 'row-write', issue: 31, tick: ['second line'] }] }));
  return fx.run(['run-order', '--order', file, '--session', 'x1'], { writer: false }).result;
}
// A loss the first run of a command did not see: its change was made and taken back before (#2366 row 98), a tick on the third row was taken
// off by hand, and the cut-off command wrote from the page that still had it. Main said nothing at all.
function lostUntick(fx, number, change, third = body => body.replace(/- \[ \] (.*the third)/, '- [x] $1')) {
  const first = bodyOf(fx.github, number), older = third(first), line = body => `${body}\n${LINE}\n`;
  for (const text of [change(first), first, older, first]) { fx.github.clock += LATER; edited(fx.github, () => text, number); }
  for (const text of [line(older), change(older), line(change(older))]) edited(fx.github, () => text, number);
  fx.github.clock += LATER;
}
const addsRow = body => body.replace(/(- \[.\] .*the third line\n)/, '$1- [ ] The second row holds\n'), ticksRow = tickOf('The second row', 'x'), LOST = /it is not certain that no earlier run wrote over .*"- \[ \] .*the third/;
test('#2366 row 98: a warning about the page a row moves to is given once the row is off the other page', () => {
  const fx = programme();
  lostUntick(fx, 31, addsRow);
  const { error } = fx.row(MOVE);
  assert.match(error?.message ?? 'nothing was said', LOST);
  assert.match(bodyOf(fx.github), /- \[x\] The second row holds: moved to #31/);
  assert.equal(bodyOf(fx.github, 31).split('The second row holds').length, 2);
});
test('#2366 row 98: a warning on a full page is given once its finished rows are off it', () => {
  const fx = programme({ min: MOVES_SINCE });
  edited(fx.github, full); lostUntick(fx, 30, ticksRow);
  const { error } = fx.row(TICK);
  assert.equal(error?.code, 'BODY_MOVED');
  assert.match(error.message, LOST);
  assert.ok(!/^- \[x\] .*Finished row/m.test(bodyOf(fx.github)), 'the finished rows moved off');
});
test('#2366 row 98: a caller of the page writer that takes no warning is stopped by it', () => {
  const { PageWriter, rowChange } = require(path.join(SCRIPTS, 'programme-row-write.cjs')), fx = programme({ min: SINCE });
  lostUntick(fx, 30, ticksRow);
  const write = (...warn) => new PageWriter({ transport: fx.github, repository: 'acme/app', pause: () => {} }).write(30, rowChange.tick(['second row']), () => {}, null, ...warn), heard = [];
  assert.throws(() => write(), error => error.code === 'BODY_MOVED' && LOST.test(error.message));
  assert.equal(write(error => heard.push(error.code)).outcome, 'NOOP');
  assert.deepEqual(heard, ['BODY_MOVED'], 'the same page is one that a warning is for');
});
// Whatever main says of the rest of the work is said too: that the finished rows are still there, and why, and that somebody's edit came in.
test('#2366 row 98: a warning on a full page says too that its finished rows could not move', () => {
  const fx = programme({ min: MOVES_SINCE });
  edited(fx.github, full); lostUntick(fx, 30, ticksRow);
  fx.github.intercept(call => (call.method === 'POST' && /\/comments$/.test(call.path) ? { status: 403, json: {} } : null));
  const { error } = fx.row(TICK);
  assert.match(error?.message ?? 'nothing was said', LOST);
  assert.match(error.message, /The finished rows of #30 are still on it: .*answered 403.*No row left the page/);
});
test('#2366 row 98: a warning never stands in the place of what is said of an edit that came in while the command ran', () => {
  const fx = programme({ min: SINCE });
  lostUntick(fx, 30, ticksRow);
  // The rows get their first numbers in a write of their own. Right before it somebody takes the tick off.
  let over = false;
  fx.github.intercept(call => { if (!over && call.method === 'PATCH') { over = true; edited(fx.github, tickOf('The second row', ' ')); } return null; });
  const { error } = fx.row(TICK);
  assert.ok(over);
  assert.match(error?.message ?? 'nothing was said', /changed the same row as this command, which wrote over it/);
});
test('#2366 row 98: a write of a holder order that only warns does not stop the order, and its words are in the answer', () => {
  const fx = programme();
  lostUntick(fx, 30, ticksRow);
  const { outcome, results, next_action: next } = runOrder(fx);
  assert.deepEqual([outcome, results.map(write => write.outcome)], ['DONE', ['WARNED', 'DONE']]);
  assert.match(results[0].detail, LOST);
  assert.equal(fx.parent().private.holder_orders[0].results[0].detail, results[0].detail.slice(0, 300));
  assert.match(next, /^Read what each write that WARNED says\. /);
  assert.match(bodyOf(fx.github, 31), /- \[x\] The second line/);
});
// What main names stops the command at once: said at the end, it would be lost where the command fails before that, for the next run of a
// move finds its row moved and looks no further. The move was cut off twice, and the second one wrote over a row somebody had put on.
test('a row by hand that two cut-off moves wrote over is named at every run, also where the old page could not be read back', () => {
  const fx = programme();
  cutTogether(fx, [[MOVE], [MOVE]], [], 31, [HAND_ROW]);
  assert.ok(!bodyOf(fx.github, 31).includes('A row by hand'), 'the row is off');
  let left = false, over = false;
  fx.github.intercept(call => {
    if (call.method === 'PATCH' && call.path.endsWith('/30')) left = true;
    else if (left && !over && call.path === 'graphql') throw new ProgrammeError('GH_FAILED', 'GitHub did not answer.');
    return null;
  });
  for (const run of [1, 2, 3]) {
    const { error, result } = runAgain(fx, MOVE); over = true;
    assert.equal(error?.code, 'BODY_MOVED', `run ${run}: ${error?.message ?? result?.outcome}`);
    assert.match(error.message, /"- \[ \] A row by hand"/);
  }
});
// A row by hand waits for its number, and a cut-off command had written over a note: the command does its work to the end, as it always did,
// and then names the note (#2366 row 100: until then it said DONE and no more).
for (const [what, number, page, run, right] of [
  ['a move', 31, body => body, fx => fx.row(MOVE), fx => /- \[x\] (?:\*\*\d+\.\*\* )?The second row holds: moved to #31/.test(bodyOf(fx.github))],
  ['a full page', 30, full, fx => fx.row(TICK), fx => !/^- \[x\] .*Finished row/m.test(bodyOf(fx.github))],
  ['a holder order', 30, body => body, fx => runOrder(fx).results, fx => /- \[x\] (?:\*\*\d+\.\*\* )?The second line/.test(bodyOf(fx.github, 31))],
]) test(`a row that waits for its number does not stop ${what} after a cut-off run`, () => {
  const fx = programme({ min: MOVES_SINCE });
  for (const issue of [30, 31]) assert.equal(fx.run(['row-write', '--issue', String(issue), '--number']).error, null);
  // Made full by hand, so no command moved its finished rows yet.
  edited(fx.github, page); fx.github.clock += LATER;
  cutTogether(fx, [[number === 31 ? MOVE : TICK]], noted, number);
  fx.github.clock += LATER; edited(fx.github, HAND_ROW, number); fx.github.clock += LATER;
  const said = run(fx), { error } = said;
  if (error) assert.equal(error.details?.done, true, error.message); else assert.deepEqual(said.map?.(write => write.outcome), ['WARNED', 'DONE']);
  assert.ok((error?.message ?? said[0].detail).includes(`"${NOTE}"`));
  assert.ok(right(fx), bodyOf(fx.github).slice(0, 600));
  assert.match(bodyOf(fx.github, number), /- \[ \] \*\*\d+\.\*\* A row by hand/);
});
// GitHub no longer holds the text of two edits next to each other, as after a leaked value was taken out.
for (const [what, argv, text] of [['tick', TICK], ['untick', ['--untick', 'first row']], ['add', ['--add'], 'A row of its own'], ['reword', ['--reword', '2'], 'The second row holds, anew']])
  test(`a row by hand gets its number where the text of two edits was removed | ${what}`, () => {
    const fx = programme({ min: SINCE });
    assert.equal(fx.row(['--number']).error, null);
    assert.equal(runAgain(fx, argv, text).error, null);
    for (const edit of [noted, body => body.replace(NOTE, `${NOTE} More.`), HAND_ROW]) { fx.github.clock += LATER; edited(fx.github, edit); }
    const { edits } = fx.github.issues.get(30); edits[1].diff = null; edits[2].diff = null;
    const { error, result } = runAgain(fx, argv, text);
    assert.deepEqual([error, result?.outcome], [null, 'DONE']);
    assert.match(bodyOf(fx.github), /- \[ \] \*\*\d+\.\*\* A row by hand/);
  });

// #2366 row 151: a cut-off run wrote over a note, then its change was taken off the page. The same command makes it again and is DONE; the
// lost note was named by the run after it only. The run has the edits by then, so saying it costs no call.
const OFF = { 'by hand': fx => edited(fx.github, tickOf('The second row', ' ')), 'by a command': fx => fx.row(['--untick', 'second row']) };
function remade(off, { lose = [noted], cut = true, since = [] } = {}) {
  const fx = programme(); fx.github.clock += LATER;
  if (cut) cutTogether(fx, [[TICK]], lose); else { assert.equal(fx.row(TICK).error, null); for (const edit of lose) { fx.github.clock += LATER; edited(fx.github, edit); } }
  for (const edit of since) { fx.github.clock += LATER; edited(fx.github, edit); }
  fx.github.clock += LATER; off(fx);
  const from = fx.github.calls.length, first = runAgain(fx, TICK), calls = fx.github.calls.length - from, body = bodyOf(fx.github);
  assert.match(body, /- \[x\] (?:\*\*\d+\.\*\* )?The second row holds/, 'the change is made');
  return { fx, first, calls, body };
}
test('#2366 row 151: a command whose change another cut-off command wrote over, with a note before it, says at once that the note is lost', () => {
  const fx = programme(); fx.github.clock += LATER; cutTogether(fx, [[TICK_THIRD], [TICK]], noted);
  assert.doesNotMatch(bodyOf(fx.github), /- \[x\] The second row/, 'the older page took the change off too');
  const { error } = runAgain(fx, TICK);
  assert.ok(!bodyOf(fx.github).includes(NOTE) && error?.message.includes(`"${NOTE}"`), error?.message ?? 'nothing was said');
});
for (const [how, off] of Object.entries(OFF)) test(`#2366 row 151: a command whose change was taken off ${how} says at once what its cut-off run lost, for no more calls`, () => {
  const { fx, first, calls, body } = remade(off);
  assert.equal(first.error?.code, 'BODY_MOVED', 'the first run was silent');
  assert.match(first.error.message, new RegExp(`^#30 holds this change, but .*"${NOTE}"`));
  assert.ok(!body.includes(NOTE), 'only said, never put back');
  const next = runAgain(fx, TICK);
  assert.deepEqual([next.error?.message, next.sent, bodyOf(fx.github)], [first.error.message, 0, body], 'the next run says the same');
  const quiet = remade(off, { cut: false, lose: [] });
  assert.deepEqual([quiet.first.error, quiet.calls], [null, calls], 'as many calls as with nothing to say');
});
for (const [what, how] of Object.entries({
  'a note a person took off': { cut: false, lose: [noted, body => body.replace(`\n${NOTE}\n`, '')] },
  'a row a person took off': { cut: false, lose: [body => body.replace(/- \[ \] .*the third row\n/, '')] },
  'an edit by hand that still stands': { cut: false, lose: [noted] },
  'a lost note its writer wrote again': { since: [noted] },
})) test(`#2366 row 151: a change made again after ${what} is DONE without a word`, () => {
  for (const off of [OFF['by hand'], OFF['by a command']]) { const { first } = remade(off, how); assert.equal(first.error, null, first.error?.message); assert.equal(first.result.outcome, 'DONE'); }
});
test('#2366 row 151: of two different notes only the lost one is named, and an edit that comes in during the run is kept', () => {
  const OTHER = 'Another note stands.', { first } = remade(OFF['by hand'], { since: [body => body.replace('## Notes\n', `## Notes\n\n${OTHER}\n`)] });
  assert.ok(first.error?.message.includes(`"${NOTE}"`) && !first.error.message.includes(OTHER), first.error?.message);
  const fx = programme(); fx.github.clock += LATER; cutTogether(fx, [[TICK]], noted); fx.github.clock += LATER; OFF['by hand'](fx);
  let met = false; fx.github.intercept(call => { if (call.method === 'PATCH' && !met) { met = true; edited(fx.github, body => `${body}\n${OTHER}\n`); } return null; });
  const { error } = runAgain(fx, TICK);
  assert.ok(bodyOf(fx.github).includes(OTHER), 'kept');
  assert.ok(error?.message.includes(`"${NOTE}"`) && !error.message.includes(OTHER), error?.message);
});

// #2366 row 99. Red on main: two rows, each added by a command of its own, were called one line, and the message said to keep one of them.
// The same words are right for one row in two states: which of the two it is, nothing on the page tells.
for (const min of [null, SINCE]) test(`#2366 row 99: a lost row beside another command's row that came back in its place are both named, and the message judges neither | ${min ? 'numbered rows' : 'no numbers'}`, () => {
  const fx = programme({ min }), number = min ? '**4.** ' : '';
  if (min) assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK], [['--add'], 'Row of the second command'], [['--add'], 'Row of the first command']], body => body.replace('Rows get lost.', 'Rows get lost, says a person.'));
  assert.match(runAgain(fx, ['--add'], 'Row of the first command').error?.message ?? 'nothing was said', /"Rows get lost, says a person\."/, 'its own cut-off run wrote over those words');
  const { error } = runAgain(fx, TICK);
  assert.ok(error?.message.includes(`"- [ ] ${number}Row of the second command". The page now has "- [ ] ${number}Row of the first command" in its place: ${EITHER}`), error?.message ?? 'nothing was said');
});
for (const min of [null, SINCE]) test(`#2366 row 99: a row somebody ticked, back without its tick, is told of in the same words | ${min ? 'numbered rows' : 'no numbers'}`, () => {
  const fx = programme({ min }), number = min ? '**3.** ' : '';
  if (min) assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK], [['--add'], 'Row of another command']], tickOf('\\*\\*PR 7', 'x'));
  const { error } = runAgain(fx, TICK), row = `${number}**PR 7 G2 L1 (real):** the third row`;
  assert.ok(error?.message.includes(`"- [x] ${row}". The page now has "- [ ] ${row}" in its place: ${EITHER}`), error?.message ?? 'nothing was said');
});

// ---- The very same change made twice (#2366 row 81) ----

const wait = seconds => fx => body => { fx.github.clock += seconds * 1000; return body; }, waited = (fx, seconds, edit) => body => edit(wait(seconds)(fx)(body)), THIRD = '**PR 7 G2 L1 (real):** the third row';
const drop = text => body => body.replace(text, ''), unnote = drop(`\n${NOTE}\n`);
// Red on main from 4 seconds on: the page then reads as somebody's undo, and the command said NOOP with the note on no page.
for (const by of ['a command', 'hand']) for (const seconds of [4, 30, 200]) test(`#2366 row 81: a note between two writes of one change, ${seconds} s apart, is back or named | the first one by ${by}`, () => {
  const fx = programme(), note = waited(fx, seconds, noted);
  if (by === 'hand') cutTogether(fx, [[TICK]], [ticksRow, note]); else cutTogether(fx, [[TICK], [TICK]], [], 30, [note]);
  const page = bodyOf(fx.github);
  assert.ok(!page.includes(NOTE), 'the note is off');
  const { error, sent } = runAgain(fx, TICK);
  if (error) assert.deepEqual([error.message.includes(`"${NOTE}"`), sent, bodyOf(fx.github)], [true, 0, page], error.message);
  else assert.ok(bodyOf(fx.github).includes(NOTE), 'nothing was said');
});
// Its twins: what a person took off stays off, and no run says a word of it once the time in which two commands can cross is over.
for (const seconds of [4, 30, 200, 400]) test(`#2366 row 81: a note a person takes off again ${seconds} s later stays off`, () => {
  const fx = programme();
  assert.equal(fx.row(TICK).error, null);
  for (const edit of [noted, waited(fx, seconds, unnote)]) edited(fx.github, edit);
  const page = bodyOf(fx.github);
  for (const run of [1, 2]) {
    const { error, sent } = runAgain(fx, TICK);
    assert.deepEqual([sent, bodyOf(fx.github)], [0, page], `run ${run}`);
    if (error && seconds <= 300) assert.match(error.message, /If the page is right as it is, nothing is left to do/); else assert.equal(error, null);
  }
});
// A third writer's older page took the note off before the second write of the change replaced both.
test('#2366 row 81: a note that an older page took off between two writes of one change is named', () => {
  const fx = programme();
  cutTogether(fx, [[TICK], [TICK]], [], 30, [waited(fx, 30, noted), body => tickOf('\\*\\*PR 7', 'x')(unnote(body))]);
  const { error } = runAgain(fx, TICK);
  for (const line of [NOTE, `- [x] ${THIRD}`]) assert.ok(error?.message.includes(`"${line}"`), error?.message ?? 'nothing was said');
});
// Somebody typed a wrong value, took it off and had GitHub remove that text: it cannot be read, and stops no command.
test('#2366 row 81: a note taken off again at once, whose text was removed from GitHub, stops nothing', () => {
  const fx = programme();
  assert.equal(fx.row(TICK).error, null);
  for (const edit of [noted, waited(fx, 30, unnote)]) edited(fx.github, edit);
  fx.github.issues.get(30).edits[1].diff = null;
  const { error, result } = runAgain(fx, TICK);
  assert.deepEqual([error, result?.outcome], [null, 'NOOP']);
});

// ---- A row that waits for its number (#2366 row 100) ----

// Red on main: the run numbered the row and said DONE, without a look at what a cut-off run lost.
for (const [what, runs, argv, text] of [['one cut-off run', [[TICK]], TICK], ['two cut-off runs', [[TICK], [TICK_THIRD]], TICK], ['one cut-off add', [[['--add'], 'A row of its own']], ['--add'], 'A row of its own']])
  test(`#2366 row 100: a note that ${what} wrote over is named where a row waits for its number`, () => {
    const fx = programme({ min: SINCE });
    assert.equal(fx.row(['--number']).error, null);
    fx.github.clock += LATER;
    cutTogether(fx, runs, noted);
    fx.github.clock += LATER; edited(fx.github, HAND_ROW);
    const { error } = runAgain(fx, argv, text);
    assert.ok(error?.message.includes(`"${NOTE}"`), error?.message ?? 'nothing was said');
    assert.equal(error.details?.done, true);
    assert.match(bodyOf(fx.github), /- \[ \] \*\*\d+\.\*\* A row by hand/);
    // The next run is one with nothing to do, and puts back what is sure, as ever.
    const next = runAgain(fx, argv, text);
    assert.ok(bodyOf(fx.github).includes(NOTE) || next.error?.message.includes(`"${NOTE}"`), next.error?.message ?? 'nothing was said');
  });
// GitHub no longer holds the text of the cut-off write, so what it replaced cannot be read: the row still gets its number.
test('#2366 row 100: a row gets its number where the text of the cut-off write was removed from GitHub', () => {
  const fx = programme({ min: SINCE });
  assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK]], noted);
  const written = fx.github.issues.get(30).edits.length;
  for (const edit of [tickOf('\\*\\*PR 7', 'x'), HAND_ROW]) { fx.github.clock += LATER; edited(fx.github, edit); }
  fx.github.issues.get(30).edits[written - 1].diff = null;
  const { error, result } = runAgain(fx, TICK);
  assert.deepEqual([error, result?.outcome], [null, 'DONE']);
  assert.match(bodyOf(fx.github), /- \[ \] \*\*\d+\.\*\* A row by hand/);
});
test('#2366 row 100: a row that waits for its number after a person took a note off gets it without a word', () => {
  const fx = programme({ min: SINCE });
  assert.equal(fx.row(TICK).error, null);
  for (const edit of [noted, unnote, HAND_ROW]) { fx.github.clock += LATER; edited(fx.github, edit); }
  const { error, result } = runAgain(fx, TICK);
  assert.deepEqual([error, result?.outcome], [null, 'DONE']);
  assert.ok(!bodyOf(fx.github).includes(NOTE));
});

// ---- What a second run left out (#2366 row 108) ----

// Red on main: only the tick of the third row was named.
test('#2366 row 108: a note lost before the change was undone and made again is named with the rest', () => {
  const fx = programme();
  cutTogether(fx, [[TICK], [TICK_THIRD]], noted);
  for (const to of [' ', 'x']) { fx.github.clock += LATER; edited(fx.github, tickOf('The second row', to)); }
  const { error } = runAgain(fx, TICK);
  for (const line of [NOTE, `- [x] ${THIRD}`]) assert.ok(error?.message.includes(`"${line}"`), error?.message ?? 'nothing was said');
});
// Red on main: the old row stood beside the new one and nothing was said of it.
test('#2366 row 108: a row that came back beside the one a person had put in its place is named', () => {
  const fx = programme({ min: SINCE });
  assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  const swap = body => body.replace(/- \[ \] .*the third row/, '- [ ] A new row');
  cutTogether(fx, [[TICK]], swap);
  fx.github.clock += LATER; edited(fx.github, body => body.replace(/(- \[ \] .*the third row\n)/, '$1- [ ] A new row\n'));
  const { error } = runAgain(fx, TICK);
  assert.ok(error?.message.includes(`"- [ ] **3.** ${THIRD}". Take it off again if nobody put it back on purpose`), error?.message ?? 'nothing was said');
});
// Red on main: the message told to take the open one off and did not say that the ticked one stands there too.
test('#2366 row 108: a row that stands there twice, ticked and not, is named with both', () => {
  const fx = programme();
  cutTogether(fx, [[TICK], [TICK_THIRD]], drop(`- [ ] ${THIRD}\n`));
  const { error } = runAgain(fx, TICK);
  assert.equal(bodyOf(fx.github).split(THIRD).length, 3, 'the row stands there twice');
  assert.ok(error?.message.includes(`"- [ ] ${THIRD}". The page now has "- [x] ${THIRD}" beside it: ${EITHER}`), error?.message ?? 'nothing was said');
});
// Where the new row is on no page, the old one stands in its place: one thing to settle, said once.
test('#2366 row 108: a row that came back in the place of the one a person had put there is told of once', () => {
  const fx = programme({ min: SINCE });
  assert.equal(fx.row(['--number']).error, null);
  fx.github.clock += LATER;
  cutTogether(fx, [[TICK], [TICK_THIRD]], body => body.replace(/- \[ \] .*the first row|- \[ \] .*the third row/, '- [ ] A new row'));
  const { error } = runAgain(fx, TICK);
  assert.ok(error?.message.includes('"- [ ] A new row". The page now has'), error?.message ?? 'nothing was said');
  assert.doesNotMatch(error.message, /Take it off again/);
});
// Two rows with the same words, one ticked and there all along: the open one that is lost is a row of its own.
test('#2366 row 108: a lost row is to be added again also where its like stood there before it', () => {
  const fx = programme(), like = `- [ ] The first row holds`;
  cutTogether(fx, [[TICK], [TICK_THIRD]], body => body.replace('- [ ] The second row holds\n', all => `${all}${like}\n`));
  const { error } = runAgain(fx, TICK);
  assert.ok(error?.message.includes(`"${like}". Add it again if nobody took it off on purpose`), error?.message ?? 'nothing was said');
});

// ---- The page as it is once the command is done (#2366 rows 114 and 115) ----

// Red on main: "The page now has ..." named the row that the same command had just moved off.
for (const moves of [true, false]) test(`#2366 row 114: a warning on a full page names only rows that still stand there | the finished rows ${moves ? 'moved off' : 'could not move'}`, () => {
  const fx = programme({ min: MOVES_SINCE }), row = `- [x] **PR 7 G2 L1 (real):** the third row`;
  edited(fx.github, full); lostUntick(fx, 30, ticksRow);
  if (!moves) fx.github.intercept(call => (call.method === 'POST' && /\/comments$/.test(call.path) ? { status: 403, json: {} } : null));
  const { error } = fx.row(TICK), bare = (error?.message ?? 'nothing was said').replace(/\*\*\d+\.\*\* /g, '');
  assert.match(bare, LOST);
  assert.equal(bare.includes(`The page now has "${row}"`), !moves, bare);
  assert.equal(bare.includes(`"${row}" is off the page since, as the finished rows of a full page are: untick it if it is still open`), moves, bare);
  assert.equal(/^- \[x\] .*the third row/m.test(bodyOf(fx.github)), !moves);
});
// A finished row that a person took off came back with the cut-off write, and the same command then moved it off as finished.
test('#2366 row 114: a finished row that came back and moved off since is not to be taken off again', () => {
  const fx = programme({ min: MOVES_SINCE }), row = '- [x] The first row holds';
  edited(fx.github, body => full(body).replace(`${row}\n`, ''));
  lostUntick(fx, 30, ticksRow, body => body.replace('- [x] Finished row 0', `${row}\n- [x] Finished row 0`));
  const { error } = runAgain(fx, TICK), bare = (error?.message ?? 'nothing was said').replace(/\*\*\d+\.\*\* /g, '');
  assert.ok(!bodyOf(fx.github).includes('The first row holds'), 'the row moved off');
  assert.ok(bare.includes(`"${row}" is off the page since, as the finished rows of a full page are`), bare);
  assert.ok(!bare.includes(`"${row}". Take it off again`), bare);
});
// The row was moved and opened again before. Another chat runs the same move: its write of the page the row leaves is made from an older page and
// lands after this command looked at that page. Red on main: "#30 still has it too", though the row was off it.
test('#2366 row 115: a warning about the page a row leaves is given once the move is done', () => {
  const fx = programme(), put = (edit, number = 30) => { fx.github.clock += LATER; edited(fx.github, edit, number); };
  assert.equal(fx.row(MOVE).error, null);
  put(body => body.replace(/- \[x\] The second row holds: moved to #31.*/, '- [ ] The second row holds')); put(drop('- [ ] The second row holds\n'), 31);
  const before = bodyOf(fx.github);
  put(tickOf('\\*\\*PR 7', 'x'));
  const older = bodyOf(fx.github), line = body => `${body}\n${LINE}\n`;
  put(() => before); fx.github.clock += LATER;
  let there = false, came = false;
  fx.github.intercept(call => {
    if (call.method === 'PATCH' && call.path.endsWith('/31')) there = true;
    else if (there && !came && call.path === 'graphql' && call.body?.variables?.number === 30) {
      came = true;
      for (const edit of [() => line(older), () => older.replace('- [ ] The second row holds', '- [x] The second row holds: moved to #31, which owns it'), line]) edited(fx.github, edit);
    }
    return null;
  });
  const { error } = fx.row(MOVE);
  assert.ok(came);
  assert.match(error?.message ?? 'nothing was said', LOST);
  assert.ok(!error.message.includes('still has it too'), error.message);
  assert.equal(error.details?.done, true);
});
// A move that ends in a warning says of each of its two pages that the finished rows are still on it.
test('#2366 row 115: a move that warned names both pages whose finished rows could not move', () => {
  const fx = programme({ min: MOVES_SINCE });
  for (const issue of [30, 31]) edited(fx.github, full, issue);
  lostUntick(fx, 31, addsRow);
  fx.github.intercept(call => (call.method === 'POST' && /\/comments$/.test(call.path) ? { status: 403, json: {} } : null));
  const { error } = fx.row(MOVE);
  assert.match(error?.message ?? 'nothing was said', LOST);
  for (const issue of [30, 31]) assert.match(error.message, new RegExp(`The finished rows of #${issue} are still on it: `));
});
// The line that would stop the command is put back by hand while the page gets its first row numbers. Only the note is off then, and that stops nothing.
test('#2366 row 115: a line put back just before the last look no longer stops a holder order', () => {
  const fx = programme({ min: SINCE });
  cutTogether(fx, [[TICK], [TICK_THIRD]], noted);
  for (const to of [' ', 'x']) { fx.github.clock += LATER; edited(fx.github, tickOf('The second row', to)); }
  fx.github.clock += LATER;
  let wrote = false, back = false;
  fx.github.intercept(call => {
    if (call.method === 'PATCH') wrote = true;
    else if (wrote && !back && call.path === 'graphql') { back = true; edited(fx.github, tickOf('\\*\\*PR 7', 'x')); }
    return null;
  });
  const { results } = runOrder(fx);
  assert.ok(back);
  assert.deepEqual(results.map(write => write.outcome), ['WARNED', 'DONE'], results[0].detail);
  assert.ok(results[0].detail.includes(`"${NOTE}"`) && !results[0].detail.includes('the third row'), results[0].detail);
});

// ---- Break list ----

// Each place where a command goes quiet, only names, or goes on: a loss that meets its condition as coded and must still be told of. Every one
// runs four ways: plain, with a second command behind it, with a second loss at the same moment, and with the first read of the page failing.
// `lose` makes the loss (`more`: the second one, made in the edit that is lost), `argv` is the command and `says` what it has to say.
const MORE_WORDS = 'More words by hand.', NEW_ROW = '- [ ] A new row', A_ROW = '- [ ] A row by hand', named = (...lines) => lines.map(line => `"${line}"`);
const numbered = fx => { assert.equal(fx.row(['--number']).error, null); fx.github.clock += LATER; }, later = (fx, ...edits) => { for (const edit of edits) { fx.github.clock += LATER; edited(fx.github, edit); } };
const swapped = body => body.replace(/- \[ \] .*the third row/, NEW_ROW), both = (one, other) => body => other(one(body)), fullPage = { min: MOVES_SINCE };
const MISSED = {
  'a save that reads as an undo, 295 seconds after the change: a row': [{}, (fx, more) => cutTogether(fx, [[TICK], [TICK]], [], 30, [waited(fx, 295, both(HAND_ROW, more))]), TICK, named(A_ROW)],
  'the same after the change by hand: a tick': [{}, (fx, more) => cutTogether(fx, [[TICK]], [ticksRow, waited(fx, 100, both(tickOf('\\*\\*PR 7', 'x'), more))]), TICK, named(`- [x] ${THIRD}`)],
  'the same with an untick, on a page with row numbers': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[['--untick', 'first row']], [['--untick', 'first row']]], [], 30, [waited(fx, 60, both(HAND_ROW, more))]); }, ['--untick', 'first row'], named(A_ROW)],
  'two rows wait for their numbers: a tick': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[TICK]], both(tickOf('\\*\\*PR 7', 'x'), more)); later(fx, HAND_ROW, HAND_ROW); }, TICK, named(`- [x] **3.** ${THIRD}`)],
  'a row waits, and an edit older than the loss has no text any more': [{ min: SINCE }, (fx, more) => { numbered(fx); later(fx, body => body.replace('Rows get lost.', 'Rows get lost, often.')); fx.github.clock += LATER; cutTogether(fx, [[TICK]], both(tickOf('\\*\\*PR 7', 'x'), more)); later(fx, HAND_ROW); fx.github.issues.get(30).edits.at(-1).diff = null; }, TICK, named(`- [x] **3.** ${THIRD}`)],
  'the change undone and made again by commands since: a row': [{}, (fx, more) => { cutTogether(fx, [[TICK], [TICK_THIRD]], both(HAND_ROW, more)); runAgain(fx, ['--untick', 'second row']); runAgain(fx, TICK); }, TICK, named(A_ROW)],
  'a row swapped for a new one, both on the page since: the old one is told of': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[['--add'], 'A row of its own']], both(swapped, more)); later(fx, body => body.replace(/(- \[ \] .*the third row\n)/, `$1${NEW_ROW}\n`)); }, ['--add'], [`"- [ ] **3.** ${THIRD}". Take it off again`], 'A row of its own'],
  'a row swapped for a new one that is not on the page: the new one is told of, with the old one in its place': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[TICK]], both(swapped, more)); later(fx, HAND_ROW); }, TICK, [`"${NEW_ROW}". The page now has "- [ ] **3.** ${THIRD}" in its place: ${EITHER}`]],
  'a row back twice, ticked and not, on a page with row numbers': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[TICK], [TICK_THIRD]], both(body => body.replace(/- \[ \] .*the third row\n/, ''), more)); }, TICK, named(`- [ ] **3.** ${THIRD}`)],
  'a full page whose finished rows move off, the change undone and made again by hand': [fullPage, (fx, more) => { edited(fx.github, full); fx.github.clock += LATER; cutTogether(fx, [[TICK], [TICK_THIRD]], both(HAND_ROW, more)); later(fx, tickOf('The second row', ' '), ticksRow); }, TICK, named(A_ROW)],
  // #2366 row 151: each command makes its change anew, so the page has no trace of the run before it but the edits.
  'the change taken off by hand since, a tick lost': [{}, (fx, more) => { cutTogether(fx, [[TICK]], both(tickOf('\\*\\*PR 7', 'x'), more)); later(fx, tickOf('The second row', ' ')); }, TICK, named(`- [x] ${THIRD}`)],
  'the change wiped by another cut-off command, on a page with row numbers': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[TICK_THIRD], [TICK]], both(HAND_ROW, more)); }, TICK, named(A_ROW)],
  'an added row taken off by hand since, a newer wording lost': [{ min: SINCE }, (fx, more) => { numbered(fx); cutTogether(fx, [[['--add'], 'A row of its own']], both(body => body.replace('Rows get lost.', 'Rows get lost, often.'), more)); later(fx, body => body.replace(/- \[ \] .*A row of its own\n/, '')); }, ['--add'], named('Rows get lost, often.'), 'A row of its own'],
  'a full page whose finished rows move off, the change taken off by hand since': [fullPage, (fx, more) => { edited(fx.github, full); fx.github.clock += LATER; cutTogether(fx, [[TICK]], both(HAND_ROW, more)); later(fx, tickOf('The second row', ' ')); }, TICK, named(A_ROW)],
};
const WAYS = { 'plain': {}, 'a second command behind it': { behind: true }, 'a second loss at the same moment': { more: body => `${body}\n${MORE_WORDS}\n` }, 'the first read of the page fails': { failed: true } };
for (const [place, [options, lose, argv, says, text = null]] of Object.entries(MISSED)) for (const [way, { behind = false, more = null, failed = false }] of Object.entries(WAYS)) test(`break list | ${place} | ${way}`, () => {
  const fx = programme(options);
  lose(fx, more ?? (body => body)); fx.github.clock += LATER;
  if (failed) {
    let over = false;
    fx.github.intercept(call => (!over && call.path === 'graphql' && (over = true) ? { status: 502, json: { message: 'bad' } } : null));
    const { error, sent } = fx.row(argv, text);
    assert.match(error?.message ?? 'nothing was said', /could not be read/);
    assert.deepEqual([over, sent], [true, 0]);
  }
  const { error } = fx.row(argv, text), page = bodyOf(fx.github);
  // What the command put back on the page is told by the page.
  for (const line of [...says, ...(more ? named(MORE_WORDS) : [])]) assert.ok(error?.message.includes(line) || page.split('\n').some(one => `"${one.replace(/\*\*\d+\.\*\* /, '')}"` === line), `${line}\n${error?.message ?? 'nothing was said'}`);
  // No row is called one that stands there when it does not.
  for (const [, row] of (error?.message ?? '').matchAll(/The page now has "([^"]*)"/g)) assert.ok(page.split('\n').includes(row), row);
  if (page.split(THIRD).length > 2) assert.ok(error.message.includes(`The page now has "- [x] **3.** ${THIRD}" beside it: ${EITHER}`), error.message);
  if (behind) assert.equal(fx.row(['--add'], 'A row of a later command').result?.outcome, 'DONE');
});
// The last look of a run that made its change anew asks nothing of GitHub; where the read before it fails, the run is not DONE.
test('break list | the change taken off since, and the last read of the page fails: the write is not proved, and the next run names the loss', () => {
  const { fx } = remade(OFF['by hand']), reads = () => fx.github.calls.filter(call => call.path === 'graphql').length, story = programme();
  const before = reads(); later(fx, tickOf('The second row', ' ')); fx.row(TICK); const last = reads() - before;
  story.github.clock += LATER; cutTogether(story, [[TICK]], noted); later(story, tickOf('The second row', ' '));
  let nth = 0; story.github.intercept(call => (nth >= 0 && call.path === 'graphql' && (nth += 1) >= last ? { status: 502, json: { message: 'bad' } } : null));
  const { error } = story.row(TICK); nth = -1;
  assert.match(error?.message ?? 'nothing was said', /run the same command again|Run the same command again/);
  assert.ok(runAgain(story, TICK).error?.message.includes(`"${NOTE}"`));
});
// Where the run's end has something else to say, or cannot read an edit's text, it leaves the loss out. The same command run again does not.
const LEFT_OUT = {
  'the text of the edit that was lost was removed from GitHub': [fx => { fx.github.issues.get(30).edits.find(edit => edit.diff?.includes(NOTE)).diff = null; }, null, null, /has no text on GitHub/],
  'the row of this command is reworded while it runs': [null, body => body.replace('The second row holds', 'The second row holds well'), /took another edit while this one ran/, null, ['--reword', 'second row'], 'The second row holds, by command'],
  'somebody words the added row anew while the run puts another edit back': [null, [HAND_ROW, body => body.replace('A row of its own', 'A row of its own, said better')], /and both are on it now/, null, ['--add'], 'A row of its own'],
};
for (const [place, [gone, meanwhile, first, next, argv = TICK, text = null]] of Object.entries(LEFT_OUT)) for (const [way, { behind = false, more = null, failed = false }] of Object.entries(WAYS)) test(`break list | the change taken off since, and ${place}: the next run speaks at the latest | ${way}`, () => {
  const fx = programme(); fx.github.clock += LATER; const was = numbers(bodyOf(fx.github))[1]; cutTogether(fx, [[argv, text]], both(noted, more ?? (body => body))); gone?.(fx);
  later(fx, body => body.replace(/- \[.\] The second row.*/, '- [ ] The second row holds').replace('- [ ] A row of its own\n', '')); assert.equal(numbers(bodyOf(fx.github))[1], was);
  const saves = [meanwhile ?? []].flat();
  let over = !failed;
  fx.github.intercept(call => {
    if (!over && call.path === 'graphql') { over = true; return { status: 502, json: { message: 'bad' } }; }
    if (over && saves.length && call.method === 'PATCH') edited(fx.github, saves.shift());
    return null;
  });
  if (failed) assert.match(runAgain(fx, argv, text).error?.message ?? 'nothing was said', /could not be read/);
  const said = runAgain(fx, argv, text).error?.message;
  if (first) assert.match(said ?? 'nothing was said', first);
  if (behind) assert.equal(fx.row(['--add'], 'A row of a later command').result?.outcome, 'DONE');
  const told = runAgain(fx, argv, text).error?.message ?? 'nothing was said';
  if (next) assert.match(told, next); else for (const line of [NOTE, ...(more ? [MORE_WORDS] : [])]) assert.ok(told.includes(`"${line}"`), told);
});
// The write that takes the finished rows off a full page has nobody to warn: stopped after it landed, it would be told of as rows that are still there.
for (const [way, { behind = false, more = null, failed = false }] of Object.entries(WAYS)) test(`break list | the finished rows put back since a run that moved them off lost a note: they move off again, and nothing says that they are still there | ${way}`, () => {
  const fx = programme(fullPage), off = body => !/^- \[x\] .*Finished row/m.test(body); edited(fx.github, full); fx.github.clock += LATER;
  let whole = null, busy = false, over = !failed;
  fx.github.intercept(call => {
    if (busy) return null;
    if (whole && call) { if (whole.over) return null; throw new Error(CUT_OFF); }
    if (call.method === 'PATCH' && off(call.body?.body ?? call.data?.body ?? '')) { whole = { body: bodyOf(fx.github) }; busy = true; edited(fx.github, both(noted, more ?? (body => body))); busy = false; }
    return null;
  });
  fx.row(TICK); assert.ok(whole && off(bodyOf(fx.github)) && !bodyOf(fx.github).includes(NOTE), 'the rows went, and the note with them'); whole.over = true;
  later(fx, () => whole.body); fx.github.clock += LATER;
  if (failed) { fx.github.intercept(call => (!over && call.path === 'graphql' && (over = true) ? { status: 502, json: { message: 'bad' } } : null)); assert.match(fx.row(['--add'], 'A row of its own').error?.message ?? 'nothing was said', /could not be read/); }
  const still = ({ error, result }) => /still on it/.test(error?.message ?? '') || result?.finished_rows_not_moved;
  assert.ok(!still(fx.row(['--add'], 'A row of its own')), 'said to be there');
  assert.ok(off(bodyOf(fx.github)), 'the rows are off again');
  if (behind) assert.ok(!still(fx.row(['--add'], 'A row of a later command')));
});
// The page is read once more for the words of a warning. Where that read fails, they say so.
test('break list | the page cannot be read again after its finished rows moved off: the warning says so', () => {
  const story = () => { const fx = programme(fullPage); edited(fx.github, full); lostUntick(fx, 30, ticksRow); return fx; };
  const reads = fx => fx.github.calls.filter(call => call.path === 'graphql').length, first = story(), before = reads(first);
  first.row(TICK);
  const last = reads(first) - before, fx = story();
  let nth = 0;
  fx.github.intercept(call => (call.path === 'graphql' && (nth += 1) >= last ? { status: 502, json: { message: 'bad' } } : null));
  const { error } = fx.row(TICK);
  assert.ok(!/^- \[x\] .*Finished row/m.test(bodyOf(fx.github)), 'the finished rows moved off');
  assert.match(error?.message ?? 'nothing was said', LOST);
  assert.match(error.message, /#30 could not be read again after that, so a finished row named here may be off it by now/);
});
// What main names of the page a row leaves stops the move, as it did: the same command finishes it.
test('break list | a line that is certain to be lost from the page a row leaves still stops the move', () => {
  const fx = programme();
  cutTogether(fx, [[MOVE]], []);
  const { error } = fx.row(MOVE);
  assert.equal(error, null, error?.message);
  const again = programme(), at = [];
  let there = false, came = false;
  again.github.intercept(call => {
    if (call.method === 'PATCH' && call.path.endsWith('/31')) there = true;
    else if (there && !came && call.path === 'graphql' && call.body?.variables?.number === 30) {
      came = true;
      const read = bodyOf(again.github), gone = body => body.replace('- [ ] The second row holds', '- [x] The second row holds: moved to #31, which owns it');
      for (const edit of [HAND_ROW, () => tickOf('\\*\\*PR 7', 'x')(read), () => gone(read)]) edited(again.github, edit);
      at.push(read);
    }
    return null;
  });
  const { error: told } = again.row(MOVE);
  assert.ok(came);
  assert.match(told?.message ?? 'nothing was said', /still has it too: .*not certain/);
  assert.equal(told.details?.done, undefined);
});
