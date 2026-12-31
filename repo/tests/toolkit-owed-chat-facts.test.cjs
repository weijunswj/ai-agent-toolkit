'use strict';

// What the controller is told of a chat is whole and true (#1808 rows 444, 445, 450, 452 to 455, 457 and 460): whether it is
// archived, what it was sent and has read, what it handed over and what it holds back. Each test writes the logs and records the
// Claude desktop app writes and reads them through the real turn-end check and the real waiter, over a temp home, session files
// and the fake GitHub. Times are minutes before now. Its break list is toolkit-owed-chat-facts-breaks.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { CHILD, NOW, SELF, SESSION, WAITED, builderDoc, finished, iso, sectionOf } = require('./support/owed-check-fixture.cjs');
const { AT, DONE, HANDED, LOOK, MINUTE, ORDER, OTHER, PEER, READY_HEAD, UNREAD, assertSays, bindTo, chat, inOrder, judged, long, ownFolder, plain, post, queue, recordReview, returned, rewrite, sentBy, stillClock, turn, waiterOf } = require('./support/chat-standing.cjs');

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
  const again = moved(chat(t, turn(5, HANDED)), 90, 5);
  again.appLags = true;
  again.desktop({}, [builderDoc(1, { isArchived: true, archiveSetAtMs: NOW - MINUTE, spawnedFrom: { sessionId: SELF, title: 'Gate 1' } })]);
  assertSays(again, {}, 'the owner archived it a minute ago, after this chat brought it back');
});

test('(#1808 row 450): an archived chat is asked for nothing: not its finished checks, not a fix, not its archive', t => {
  assertSays(moved(chat(t, turn(30, 'All pushed.')), 90), {}, 'its finished checks');
  const failed = (...calls) => { const fx = chat(t, turn(120, HANDED)); post(fx, 'FAIL', 60); return sectionOf(moved(fx, ...calls).run(WAITED), 'Fixes owed, with the builder idle'); };
  assert.equal(failed(90), '', 'its fix');
  assert.match(failed(90, 80), /its builder Gate 1 /, 'brought back, it is');
  const over = lags => {
    const fx = chat(t, turn(120, HANDED));
    fx.desktop({}, [builderDoc(1, finished({ sessionId: CHILD(1), spawnedFrom: { sessionId: SELF, title: 'Gate 1' } }))]);
    fx.appLags = true;
    return sectionOf((lags ? moved(fx, 2) : fx.writeTranscript()).run(WAITED), 'Finished side sessions, not archived');
  };
  assert.equal(over(true), '', 'its archive, two minutes ago');
  assert.match(over(false), /Gate 1/, 'not archived, it is');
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
const UNSURE = why => `; it may have made a commit after its hand-over, and whether GitHub holds it could not be told: ${why}`;
const RESULTS = 'Session results not acted on';
// What the results say behind the builder's turn, once it ran `command` after its hand-over, as the waiter tells them, or the turn
// end (`end`); `failed` where the app says that call failed.
function behind(t, folder, command, { failed = false, end = false } = {}) {
  const later = turn(30, 'One more thing.', { calls: [LOOK, { name: 'Bash', input: { command } }, { name: 'Edit', input: { file_path: 'x' } }] });
  if (failed) for (const row of later) if (row.message?.content?.[0]?.tool_use_id === 't30_1') row.message.content[0].is_error = true;
  const fx = chat(t, [...turn(120, HANDED), ...later]);
  if (folder) bindTo(fx, folder);
  const line = (end ? sectionOf(fx.run(WAITED), RESULTS).split('\n')[1]?.slice(2) : waiterOf(fx).read().items.find(item => item.section === 'result')?.text) ?? 'no result';
  return line.replace(/^Gate 1: session_id \S+, its turn ended at [^;]+/, '');
}

test('red-first (#1808 row 452): what a builder ran makes no commit of its own that GitHub lacks: a trial, another repository, a fast-forward, a failure, words in a text', t => {
  stillClock(t);
  const folder = ownFolder(t);
  for (const [what, command, options] of [
    ['a trial merge in a scratch folder', 'cd C:/scratch/trial && git merge --no-edit origin/main'],
    ['another repository\'s commit', `git -C "${path.join(folder.dir, 'remote.git')}" commit -am "Its own work"`],
    ['a fast-forward', 'git fetch origin && git merge origin/main'],
    ['a commit that failed', 'git commit -am "Nothing to commit"', { failed: true }],
    ['the words in a search', 'grep -rn "git commit" repo/docs'],
    ['the words in a text it wrote', 'cat > notes.md <<\'E\'\nThen run git commit -am done\nE'],
    ['a commit that it saved another way', 'git commit -am x'],
  ]) assert.equal(behind(t, folder, command, options), '', what);
});

test('(#1808 row 452): the build\'s own commit on its own branch that GitHub does not hold is told, and one that could not be looked at is told as that', t => {
  stillClock(t);
  const folder = ownFolder(t);
  folder.commit(35);
  for (const command of ['git commit -am "Close the missed input"', 'git push origin feat/build-9; git commit --amend --no-edit', 'node save.cjs && git merge origin/main'])
    assert.match(behind(t, folder, command), NEWER, command);
  assert.match(behind(t, folder, 'git commit -am x && git push origin feat/build-9', { failed: true, end: true }), NEWER, 'the push behind it failed');
  assert.equal(behind(t, null, 'git commit -am x'), UNSURE('its folder is not known here'), 'no folder of it is known');
  folder.git('switch', '--quiet', '-c', 'trial/merge');
  assert.match(behind(t, folder, 'git commit -am x'), NEWER, 'a real commit on a branch GitHub never had');
  folder.git('switch', '--quiet', '--detach');
  assert.equal(behind(t, folder, 'git commit -am x'), UNSURE('its folder is on no branch now'), 'its folder is on no branch');
  stillClock(t);
  const before = ownFolder(t);
  before.commit(150);
  assert.equal(behind(t, before, 'git commit -am x', { failed: true }), '', 'its unsaved commit is older than its hand-over');
});

test('red-first (#1808 row 452, PR 2510 M2): a commit that no branch of `origin` holds is told, whatever its branch is called there', t => {
  stillClock(t);
  for (const [what, change] of [
    ['saved under another name', folder => folder.git('branch', '--quiet', '-m', 'claude/priceless-name-1234')],
    ['its branch on GitHub was deleted after a merge', folder => folder.git('update-ref', '-d', 'refs/remotes/origin/feat/build-9')],
  ]) {
    const folder = ownFolder(t);
    change(folder);
    folder.commit(35);
    assert.match(behind(t, folder, 'git commit -am "Close the missed input"'), NEWER, what);
  }
});

// ---- row 453: a hand-over in plain lines ----------------------------------------------------------

test('red-first (#1808 row 453): a hand-over in plain lines is read under a line that leads in the builder\'s own, and with "as expected" or "no longer a draft" behind it', t => {
  for (const given of [{ lead: 'Here is my return:' }, { lead: 'Here\'s the return for this round:' }, { lead: 'This is my hand-over for the review:' }, { lead: 'The return for the controller:' },
    { id: ' (as expected)' }, { head: ' (as expected, one commit on the last)' }, { head: ' (no longer a draft)' }, { head: ', out of draft' }])
    assertSays(chat(t, turn(5, plain(given)), { checks: 2 }), { ready: AT(READY_HEAD) }, JSON.stringify(given));
});

test('red-first (#1808 row 453): one that is a draft, hangs on something or is another chat\'s is no hand-over', t => {
  for (const given of [{ id: ' (draft)' }, { head: ' (CI green, still a draft)' }, { id: ' (if CI is green)' }, { head: ' (provided the owner agrees)' }, { head: ' (expected)' },
    { lead: 'Here is the return the other builder gave:' }, { lead: 'Here is the reviewer\'s return:' }, { lead: 'This is the return format to use:' }, { lead: 'This is my return once CI is green:' }, { lead: 'The other builder closed so:' }])
    assertSays(chat(t, turn(5, plain(given)), { checks: 2 }), {}, JSON.stringify(given));
});

// ---- row 455: a look back that ran out of time ----------------------------------------------------

test('red-first (#1808 row 455): a look back that ran out of time says so, and one that found no start does not', t => {
  const told = fx => waiterOf(fx).read({ checks: true }).items.map(item => item.text).join('\n');
  const real = performance.now;
  t.after(() => { performance.now = real; });
  const rows = long(turn(5, HANDED));
  // Each look at the clock finds six seconds gone, as on a computer that is busy.
  let at = 0;
  const busy = chat(t, rows, { sent: [[150, ORDER]], checks: 2 });
  performance.now = () => { at += 6000; return at; };
  assert.match(told(busy), /handed over, but whether it has read your messages could not be told, as this computer ran out of time while it read its log: read its chat, or wait for the next look$/);
  const made = bindTo(chat(t, [...turn(120, HANDED), ...turn(30, 'One more thing.', { calls: [LOOK, { name: 'Bash', input: { command: 'git commit -am x' } }] })], { checks: 2 }), ownFolder(t));
  assert.ok(told(made).endsWith(UNSURE('this computer ran out of time for it')), 'whether GitHub holds a commit');
  performance.now = real;
  const cut = chat(t, rows.map(({ turnPosition, ...row }) => row), { sent: [[150, ORDER]], checks: 2 });
  assert.match(told(cut), /handed over, but whether it has read your messages could not be told from its log: read its chat, or wait for the next look$/);
});

// ---- row 457: another chat's message, not read yet ------------------------------------------------

const waitsFor = ago => `${AT(READY_HEAD)}; it has not read a message of another chat (${PEER}) of ${iso(NOW - ago * MINUTE).slice(0, 16)}Z`;
test('red-first (#1808 row 457): a message of another chat the builder has not read holds its hand-over back, and is never called yours', t => {
  const handed = (...rows) => chat(t, inOrder([...turn(5, HANDED), ...rows]), { checks: 2 });
  assertSays(handed(queue('enqueue', 8, sentBy(PEER, 'Which row first?'))), {}, 'a few minutes ago');
  assertSays(handed(queue('enqueue', 4, sentBy(PEER, ORDER))), {}, 'a job after its hand-over');
  assertSays(handed(queue('enqueue', 8, sentBy(PEER, 'One.')), queue('enqueue', 7, sentBy(PEER, 'Two.')), queue('remove', 6, sentBy(PEER, 'One.'))), {}, 'one of two read');
  const old = chat(t, inOrder([...turn(20, HANDED), queue('enqueue', 25, sentBy(PEER, 'Which row first?'))]), { checks: 2 });
  assertSays(old, { ready: waitsFor(25) }, 'unread for longer than a message waits');
  const several = chat(t, inOrder([...turn(70, HANDED), ...[40, 26, 12].map(ago => queue('enqueue', ago, sentBy(PEER, `Row ${ago}?`)))]), { checks: 2 });
  assertSays(several, { ready: waitsFor(12) }, 'messages that follow each other hold it no longer than one (row 465)');
  const rows = long(turn(5, HANDED), [queue('enqueue', 190, sentBy(PEER, 'Which row first?'))]);
  assertSays(chat(t, rows, { checks: 2 }), {}, 'put in the queue before the part of the log that is read');
});

test('(#1808 row 457): one it has read, a notice of its own job and a helper\'s report hold nothing back, and your own message is still called yours', t => {
  const handed = (...rows) => chat(t, inOrder([...turn(5, HANDED), ...rows]), { checks: 2 });
  const text = sentBy(PEER, 'Which row first?');
  for (const [what, ...rows] of [
    ['given in the middle of its turn', queue('enqueue', 9, text), queue('remove', 8, text)],
    ['taken from the queue', queue('enqueue', 9, text), queue('dequeue', 8)],
    ['a notice of its own job', queue('enqueue', 8, '<task-notification>\n<tool-use-id>x</tool-use-id>\n</task-notification>')],
    ['a helper\'s report', queue('enqueue', 8, '<agent-message from="a1b2c3">\nDone.\n</agent-message>')],
  ]) assertSays(handed(...rows), { ready: AT(READY_HEAD) }, what);
  const mine = chat(t, inOrder([...turn(20, HANDED), queue('enqueue', 25, sentBy('uds:pipe', 'Which row first?'))]), { sent: [[25, 'Which row first?']], checks: 2 });
  assertSays(mine, { ready: UNREAD(25) }, 'this chat\'s own message');
});

// ---- row 460: a commit that has its verdict -------------------------------------------------------

const VERDICT = `- PR #21 (#1) at ${READY_HEAD.slice(0, 7)} has its verdict, FAIL, from its review Gate 51 (session_id ${CHILD(51)}): read that verdict and record it before any other review of this commit`;
const RECHECK = `; its review Gate 52 (session_id ${CHILD(52)}) is parked with no go-ahead`;
const seen = fx => { const end = fx.run(WAITED); return { ready: sectionOf(end, 'Ready for the next gate').split('\n')[1] ?? '', results: sectionOf(end, RESULTS).split('\n').filter(line => line.includes('has its verdict')).join('\n') }; };

test('red-first (#1808 row 460): a commit whose review gave its verdict is not called ready again, and the verdict to read is named', t => {
  for (const says of [`Toolkit-G2: FAIL ${READY_HEAD}`, `PR 21 fails: **Verdict: FAIL**\n\n\`\`\`toolkit-return\nreturn_id: g2-1-pr21-1-r1\nverdict_requested: ACCEPT\nat_head: ${READY_HEAD}\n\`\`\``]) assert.deepEqual(seen(judged(t, { says })), { ready: '', results: VERDICT }, says);
  const waits = waiterOf(judged(t)).read({ checks: true }).items.map(item => `- ${item.text}`);
  assert.ok(waits.includes(VERDICT) && !waits.some(line => /is ready for review/.test(line)), waits.join('\n'));
});

test('(#1808 row 460): a newer commit, a job after the verdict and a review of another commit are told as before; a verdict on record is not named', t => {
  const ready = head => `- PR #21 (#1) is ready for review at ${head.slice(0, 7)}${RECHECK}`;
  assert.deepEqual(seen(judged(t, { again: returned('g1-1-r2', OTHER) })), { ready: ready(OTHER), results: '' }, 'a newer commit');
  assert.deepEqual(seen(judged(t, { given: OTHER })), { ready: ready(READY_HEAD), results: '' }, 'the review was of another commit');
  assert.deepEqual(seen(judged(t, { read: 25 })), { ready: ready(READY_HEAD), results: '' }, 'the builder read a job since');
  assert.deepEqual(seen(judged(t, { says: 'Half of the probes ran.' })), { ready: ready(READY_HEAD), results: '' }, 'it ended with no verdict');
  const done = judged(t, { then: fx => recordReview(fx, 6) });
  assert.deepEqual(seen(done), { ready: '', results: '' }, 'on record');
});

// The review is on record, and the builder was told in plain words, 33 minutes ago, to set the description right.
const sentBack = fx => { recordReview(fx); fx.send({ to: 'gate-1', message: 'The review failed on the description only. Please set it right; the commit may stay.' }, { hoursAgo: 33 / 60 }); };
const READY_AGAIN = `- PR #21 (#1) is ready for review at ${READY_HEAD.slice(0, 7)}${RECHECK}`;
test('red-first (#1808 row 460, PR 2510 M1): a failed commit handed over again after a message is told, by the waiter and once by the turn end', t => {
  stillClock(t);
  for (const [what, options] of [
    ['on record', { then: sentBack }],
    ['after two plain messages and with no record, as on PR 2048', { then: fx => { post(fx, 'FAIL', 44); for (const ago of [40, 33]) fx.send({ to: 'gate-1', message: 'The description is all that failed.' }, { hoursAgo: ago / 60 }); } }],
    ['on record and on its pull request', { then: fx => { post(fx, 'FAIL', 44); sentBack(fx); } }],
    ['under the same return id', { then: sentBack, again: HANDED }],
  ]) {
    const fx = judged(t, options);
    assert.ok(waiterOf(fx).read({ checks: true }).items.some(item => `- ${item.text}` === READY_AGAIN), `${what}: the waiter`);
    assert.deepEqual([seen(fx).ready, seen(fx).ready], [READY_AGAIN, ''], what);
  }
  // The same return was told as ready before that review was started: it is a line of its own now, as a line is told once by its key.
  const keyOf = fx => waiterOf(fx).read({ checks: true }).items.find(item => item.section === 'ready').key;
  const before = judged(t, { then: sentBack, again: HANDED }), { rows } = before;
  before.rows = rows.filter(row => Date.parse(row.timestamp) < NOW - 55 * MINUTE && !JSON.stringify(row).includes('Gate 51'));
  const first = keyOf(before.writeTranscript());
  before.rows = rows;
  assert.notEqual(keyOf(before.writeTranscript()), first);
  assert.equal(keyOf(before), keyOf(before));
  const byItself = judged(t, { then: recordReview });
  assert.deepEqual(seen(byItself), { ready: '', results: '' }, 'the builder only repeats it by itself');
});

test('(#1808 row 460): a verdict on the pull request counts whoever gave it, from the last job the builder read on; while the review works on, its last words are none', t => {
  stillClock(t);
  const silent = 'Half of the probes ran.';
  const posted = (options, ago = 44) => seen(judged(t, { says: silent, ...options, then: fx => post(fx, 'FAIL', ago) }));
  assert.deepEqual(posted({}), { ready: '', results: VERDICT }, 'posted, and not in the review\'s own words');
  assert.deepEqual(posted({ given: OTHER }), { ready: '', results: VERDICT.replace(/from its review .*?\)/, 'posted on the pull request') }, 'its own review was given another commit');
  assert.deepEqual(posted({ read: 25 }), { ready: READY_AGAIN, results: '' }, 'posted before a job it read');
  const works = judged(t);
  const file = path.join(works.sessions, `${CHILD(51)}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), latestUserFrameAt: NOW - 2 * MINUTE }));
  assert.ok(!waiterOf(works).read({ checks: true }).items.some(item => /has its verdict/.test(item.text)), 'its review works on');
});

// ---- row 454: told again in a new round -----------------------------------------------------------

test('(#1808 row 454): the same return given again after a job it read is ready again, though a review of that commit began before (`since` of readyLine)', t => {
  assert.deepEqual(seen(judged(t, { again: HANDED, read: 25 })), { ready: `- PR #21 (#1) is ready for review at ${READY_HEAD.slice(0, 7)}${RECHECK}`, results: '' });
});

test('(#1808 row 454): a builder that read a second order and fell silent again is named again, with no push between (the order\'s time in the checksdone key)', t => {
  const silent = ago => turn(ago, 'I looked at it.', { calls: [LOOK], sent: ago + 11 });
  const named = fx => /its builder Gate 1 /.test(sectionOf(fx.run(WAITED), DONE));
  const fx = chat(t, [...turn(400, HANDED), ...silent(290)], { sent: [[301, ORDER]], checks: 380, pushed: 410 });
  assert.deepEqual([named(fx), named(fx)], [true, false], 'after the first order, once');
  fx.send({ to: 'gate-1', message: ORDER }, { hoursAgo: 91 / 60 }).writeTranscript();
  rewrite(fx, [...turn(400, HANDED), ...silent(290), ...silent(80)], [[301, ORDER], [91, ORDER]]);
  assert.deepEqual([named(fx), named(fx)], [true, false], 'after the second, once');
});
