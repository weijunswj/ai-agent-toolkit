'use strict';

// What the controller is told of a chat is whole and true (#1808 rows 444, 445, 450, 452 to 455, 457 and 460): whether it is
// archived, what it was sent and has read, what it handed over and what it holds back. Each test writes the logs and records the
// Claude desktop app writes and reads them through the real turn-end check and the real waiter, over a temp home, session files
// and the fake GitHub. Times are minutes before now. Its break list is toolkit-owed-chat-facts-breaks.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { CHILD, NOW, SESSION, WAITED, iso, sectionOf } = require('./support/owed-check-fixture.cjs');
const { AT, HANDED, LOOK, MINUTE, READY_HEAD, assertSays, bindTo, chat, ownFolder, turn, waiterOf } = require('./support/chat-standing.cjs');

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

// ---- row 444: a message in each form the app writes ----------------------------------------------

// The builder's message to this chat, as the app wrote 6,336 of them in the 30 days to 31 Dec 2026.
const PIPE = { from: 'uds:\\\\.\\pipe\\fixture-msg-1', fromSession: CHILD(1), msg_id: 'm1', verifiedLocal: true };
const opened = (origin, content = 'Which row first?') => ({ type: 'user', isMeta: true, sentAtMs: NOW - 4 * MINUTE, origin: { kind: 'peer', name: 'Gate 1', ...origin }, message: { role: 'user', content } });
const given = origin => ({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'Which row first?', origin: { kind: 'peer', name: 'Gate 1', ...origin } } });
const FORMS = {
  'a row that opened a turn': opened({ from: CHILD(1) }),
  'under a pipe address': opened(PIPE),
  'in the middle of a turn': given({ from: CHILD(1) }),
  'in the middle of a turn, under a pipe address': given(PIPE),
  'several joined in one row': opened({ from: CHILD(1), hostInjected: true, members: [{ body: 'Which row first?' }, { body: 'Row 2 is done.' }] }),
};
// What the turn end lists of the messages `rows` hold, with the builder's log quiet since this chat last wrote to it.
function messagesOf(t, rows) {
  const fx = chat(t, turn(30, 'Which row first?', { calls: [] }));
  for (const [index, row] of rows.entries()) fx.rows.push({ sessionId: SESSION, uuid: `m-${index}`, timestamp: iso(NOW - (3 - index) * MINUTE), ...row });
  return sectionOf(fx.writeTranscript().run(WAITED), 'Session messages not acted on');
}

test('red-first (#1808 row 444): a message of a chat is told in every form in which the app writes it, and a helper\'s report is none', t => {
  for (const [form, row] of Object.entries(FORMS)) assert.match(messagesOf(t, [row]), new RegExp(`\\(1\\):\\n- Gate 1: session_id ${CHILD(1)}, its message at 2026-11-23T11:57Z\\n`), form);
  assert.match(messagesOf(t, Object.values(FORMS)), /^Session messages not acted on \(5\)/, 'each on its own');
  const report = { from: 'a1b2c3', senderTaskId: 'a1b2c3', handback: true };
  assert.equal(messagesOf(t, [given(report), opened(report)]), '', 'a helper');
});

// ---- row 452: a commit not pushed -----------------------------------------------------------------

const NEWER = /; it made a commit after its hand-over and has not pushed it, so newer work is only on its computer$/;
const RESULTS = 'Session results not acted on';
// What the turn end's results say behind the builder's turn, once it ran `command` after its hand-over; `failed` where the app
// says that call failed.
function behind(t, folder, command, { failed = false } = {}) {
  const later = turn(30, 'One more thing.', { calls: [LOOK, { name: 'Bash', input: { command } }, { name: 'Edit', input: { file_path: 'x' } }] });
  if (failed) for (const row of later) if (row.message?.content?.[0]?.tool_use_id === 't30_1') row.message.content[0].is_error = true;
  const fx = chat(t, [...turn(120, HANDED), ...later]);
  const line = sectionOf((folder ? bindTo(fx, folder) : fx).run(WAITED), RESULTS).split('\n')[1] ?? 'no result';
  return line.replace(/^- Gate 1: session_id \S+, its turn ended at [^;]+/, '');
}

test('red-first (#1808 row 452): what a builder ran makes no commit of its own that GitHub lacks: a trial, another repository, a fast-forward, a failure, words in a text', t => {
  const folder = ownFolder(t);
  for (const [what, command, options] of [
    ['a trial merge in a scratch folder', 'cd C:/scratch/trial && git merge --no-edit origin/main'],
    ['another repository\'s commit', 'git -C C:/other/repo commit -am "Its own work"'],
    ['a fast-forward', 'git fetch origin && git merge origin/main'],
    ['a commit that failed', 'git commit -am "Nothing to commit"', { failed: true }],
    ['the words in a search', 'grep -rn "git commit" repo/docs'],
    ['the words in a text it wrote', 'cat > notes.md <<\'E\'\nThen run git commit -am done\nE'],
    ['a commit that it saved another way', 'git commit -am x'],
  ]) assert.equal(behind(t, folder, command, options), '', what);
});

test('(#1808 row 452): the build\'s own commit on its own branch that GitHub does not hold is told, and one that could not be looked at is told as that', t => {
  const folder = ownFolder(t);
  folder.commit(35);
  for (const command of ['git commit -am "Close the missed input"', 'git push origin feat/build-9; git commit --amend --no-edit', 'node save.cjs && git merge origin/main'])
    assert.match(behind(t, folder, command), NEWER, command);
  assert.match(behind(t, folder, 'git commit -am x && git push origin feat/build-9', { failed: true }), NEWER, 'the push behind it failed');
  assert.equal(behind(t, null, 'git commit -am x'), '; it may have made a commit after its hand-over, and whether GitHub holds it could not be read from its folder', 'no folder of it is known');
  folder.git('switch', '--quiet', '-c', 'trial/merge');
  assert.equal(behind(t, folder, 'git commit -am x'), '', 'its folder is on a branch GitHub never had');
  folder.git('switch', '--quiet', '--detach');
  assert.equal(behind(t, folder, 'git commit -am x'), '', 'its folder is on no branch');
  const before = ownFolder(t);
  before.commit(150);
  assert.equal(behind(t, before, 'git commit -am x', { failed: true }), '', 'its unsaved commit is older than its hand-over');
});
