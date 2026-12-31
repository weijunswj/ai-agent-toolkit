'use strict';

// What the controller is told of a chat is whole and true (#1808 rows 444, 445, 450, 452 to 455, 457 and 460): whether it is
// archived, what it was sent and has read, what it handed over and what it holds back. Each test writes the logs and records the
// Claude desktop app writes and reads them through the real turn-end check and the real waiter, over a temp home, session files
// and the fake GitHub. Times are minutes before now. Its break list is toolkit-owed-chat-facts-breaks.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { CHILD, NOW, WAITED, iso, sectionOf } = require('./support/owed-check-fixture.cjs');
const { AT, HANDED, MINUTE, READY_HEAD, assertSays, chat, turn, waiterOf } = require('./support/chat-standing.cjs');

// ---- row 450: one list of the chats that are archived now ----------------------------------------

const CLOSE = 'Archived gate sessions with no close record';
// The builder's chat archived `ago[0]` minutes before now, then brought back and so on, in turn; `refused` ones did not go through.
function moved(fx, ...ago) {
  ago.forEach((minutes, index) => fx[index % 2 ? 'unarchive' : 'archive'](1, { hoursAgo: Math.abs(minutes) / 60, ...(minutes < 0 ? { error: true, result: 'refused' } : {}) }));
  return fx.writeTranscript();
}

test('red-first (#1808 row 450): a chat archived and brought back is told of as before: its hand-over, its finished checks, its work, and no close is asked for', t => {
  const handed = moved(chat(t, turn(5, HANDED)), 90, 60);
  assertSays(handed, { ready: AT(READY_HEAD) }, 'its hand-over');
  assert.equal(sectionOf(moved(chat(t, turn(5, HANDED)), 90, 60).run(WAITED), CLOSE), '', 'its record stays open');
  assertSays(moved(chat(t, turn(30, 'All pushed.')), 90, 60), { done: /its builder Gate 1 .* has not handed over$/ }, 'its finished checks');
  const works = moved(chat(t, turn(30, 'It runs.', { calls: [{ name: 'Bash', input: { command: 'node --test x', run_in_background: true } }] })), 90, 60);
  assert.equal(waiterOf(works).read().working.length, 1, 'the waiter waits for it');
});

test('(#1808 row 450): a chat that is archived now is left out, and its record is asked to be closed', t => {
  for (const [what, ...calls] of [['archived', 90], ['archived again', 90, 60, 30], ['its bring-back was refused', 90, -60]]) {
    const fx = moved(chat(t, turn(5, HANDED)), ...calls);
    assertSays(fx, {}, what);
    assert.match(sectionOf(moved(chat(t, turn(5, HANDED)), ...calls).run(WAITED), CLOSE), /assignment g1-1-a1 \(its session was archived\)/, what);
  }
});

test('(#1808 row 450): a chat archived a moment ago counts as archived before the app\'s file shows it; what the file says later decides', t => {
  const lagging = minutes => { const fx = chat(t, turn(5, HANDED)); fx.appLags = true; return moved(fx, minutes); };
  assertSays(lagging(2), {}, 'two minutes ago');
  assertSays(lagging(30), { ready: AT(READY_HEAD) }, 'the file still shows it open half an hour later: the owner brought it back');
  const back = moved(chat(t, turn(5, HANDED)), 90);
  back.appLags = true;
  back.unarchive(1, { hoursAgo: 2 / 60 }).writeTranscript();
  assertSays(back, { ready: AT(READY_HEAD) }, 'brought back two minutes ago');
});

// ---- row 445: a return block with a line more ----------------------------------------------------

const BLOCK = HANDED.slice(HANDED.indexOf('```toolkit-return'));
const withLines = (...lines) => BLOCK.replace('blockers: none', ['blockers: none', ...lines].join('\n'));
const RESULT = /Gate 1: session_id \S+, its turn ended at \S+$/m;
const closing = (t, text) => waiterOf(chat(t, turn(5, text), { checks: 2 })).read({ checks: true }).items.map(item => item.text).join('\n');

test('red-first (#1808 row 445): a line more in a return block is passed over, and changes nothing its own lines say', t => {
  for (const [what, text] of [
    ['a pull request and a tier', withLines('pr: 21', 'tier: RISKY')],
    ['before its own lines', BLOCK.replace('return_id:', 'assignment: g1-1-a1\nreturn_id:')],
    ['a commit that is not its head', withLines(`head: ${'e'.repeat(40)}`, 'Gate: G1')],
    ['a verdict in other words', withLines('verdict: FAIL', 'CI: running')],
  ]) assert.equal(closing(t, text), AT(READY_HEAD), what);
});

test('(#1808 row 445): a block that lacks a line of its own, says one twice or goes on below a line is a result to read', t => {
  for (const [what, text] of [
    ['no verdict', withLines('pr: 21').replace(/verdict_requested.*\n/, '')],
    ['no blockers', withLines('pr: 21').replace(/blockers.*\n/, '')],
    ['its commit twice', withLines(`at_head: ${'e'.repeat(40)}`)],
    ['its commit in another spelling', withLines(`At-Head: ${'e'.repeat(40)}`)],
    ['another line twice', withLines('pr: 21', 'PR: 22')],
    ['a line that goes on with its blockers', withLines('  owner: must choose the colour')],
    ['a line with no name', withLines('waits for the owner')],
  ]) assert.match(closing(t, text), RESULT, what);
});
