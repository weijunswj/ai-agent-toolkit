'use strict';

// The break list of what the controller is told of a chat (#1808 rows 444, 445, 450 to 455, 457 and 460, #1807 row 213): for each
// place that leaves something out, passes it over, takes two things as the same or calls one done, inputs that meet its
// condition as written and must still be told, held or read. Each writes chat logs as the app does and reads them through the real
// waiter or turn-end check. The place is named by its function; the answer was written before the input was run, and a last value is
// what main (3.360.4) answered where that was another.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { contextProblems, expectErrors } = require('../scripts/toolkit-hook-pack-expectations.cjs');
const { CHILD, NOW, PUSH, READY_HEAD, SESSION, WAITED, builderCli, iso, sectionOf } = require('./support/owed-check-fixture.cjs');
const { HANDED, LOOK, MINUTE, ORDER, OTHER, PEER, QUESTION, bindTo, chat, inOrder, judged, long, ownFolder, plain, queue, returned, sentBy, stillClock, turn, waiterOf } = require('./support/chat-standing.cjs');

const [READY, NEW] = [READY_HEAD, OTHER].map(head => `ready ${head.slice(0, 7)}`);
const REVIEW = 'look at its review';
// What one line says of the builder or its review, in short.
function short({ section, text, session }) {
  if (/has its verdict/.test(text)) return `verdict ${/verdict, (\w+)/.exec(text)[1]}`;
  if (session === CHILD(51)) return REVIEW;
  if (/could not be told/.test(text)) return /ran out of time/.test(text) ? 'no time' : 'not known';
  if (section === 'ready') return `ready ${/ at ([0-9a-f]{7})/.exec(text)[1]}${/your message/.test(text) ? ', yours unread' : /another chat/.test(text) ? ', another\'s unread' : ''}`;
  if (section === 'checksdone') return 'not handed over';
  return `result${/may have made a commit/.test(text) ? ', a commit not looked at' : /it made a commit/.test(text) ? ', a commit only here' : ''}`;
}
function says(fx) {
  const { items, working } = waiterOf(fx).read({ checks: true });
  return items.map(short).join('; ') || (working.length ? 'at work' : '');
}
const minutes = ago => ({ hoursAgo: ago / 60 });
const REFUSED = { error: true, result: 'refused' };
const closes = (text, options = {}) => t => says(chat(t, turn(5, text), { checks: 2, ...options }));
// The builder's chat after `then` of this chat's calls; `lags`: the app's file shows none of them.
const after = (then, { lags = false } = {}) => t => { const fx = chat(t, turn(5, HANDED), { checks: 2 }); fx.appLags = lags; then(fx); return says(fx.writeTranscript()); };
const asksClose = then => t => { const fx = chat(t, turn(5, HANDED), { checks: 2 }); then(fx); return sectionOf(fx.writeTranscript().run(WAITED), 'Archived gate sessions with no close record').split('\n').filter(line => /^- /.test(line)).length; };
// How many messages the turn end lists of the rows `rows`, written the last minutes.
const messages = (...rows) => t => {
  const fx = chat(t, turn(30, QUESTION, { calls: [] }));
  rows.forEach((row, index) => fx.rows.push({ sessionId: SESSION, uuid: `m-${index}`, timestamp: iso(NOW - (3 - index) * MINUTE), ...row }));
  return Number(/^Session messages not acted on \((\d+)\)/.exec(sectionOf(fx.writeTranscript().run(WAITED), 'Session messages not acted on'))?.[1] ?? 0);
};
const opened = (origin, content = QUESTION) => ({ type: 'user', isMeta: true, sentAtMs: NOW - 4 * MINUTE, origin: { kind: 'peer', name: 'Gate 1', from: CHILD(1), ...origin }, message: { role: 'user', content } });
const given = (origin, prompt = QUESTION) => ({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, origin: { kind: 'peer', name: 'Gate 1', from: CHILD(1), ...origin } } });
const HELPER = { from: 'a1b2c3', senderTaskId: 'a1b2c3', handback: true };
const block = (...lines) => HANDED.replace('blockers: none', ['blockers: none', ...lines].join('\n'));
const git = (command, failed = false) => ({ name: 'Bash', input: { command }, failed });
// The builder ran `calls` after its hand-over, in its own folder as `set` left it (null: this computer knows none).
const ran = (set, ...calls) => t => {
  const rows = turn(30, 'One more thing.', { calls: [LOOK, ...calls.map(({ failed, ...call }) => call)] });
  for (const [index, { failed }] of calls.entries()) if (failed) for (const row of rows) if (row.message?.content?.[0]?.tool_use_id === `t30_${index + 1}`) row.message.content[0].is_error = true;
  const fx = chat(t, [...turn(120, HANDED), ...rows], { checks: 2 });
  stillClock(t);
  if (set) bindTo(fx, set === one ? one() : (folder => { set(folder); return folder; })(ownFolder(t)));
  return says(fx);
};
// Its folder with one commit after the hand-over that GitHub does not hold, made once: each look at it only reads.
let shared = null;
const one = () => { if (!shared) { shared = ownFolder({ after: undo => process.on('exit', undo) }); shared.commit(35); } return shared; };
const COMMIT = git('git commit -am x');
const HERE = 'result, a commit only here', UNREAD = 'result, a commit not looked at';
const held = (rows, options = {}) => t => says(chat(t, inOrder([...turn(options.ended ?? 5, HANDED), ...rows]), { checks: 2, ...options }));
const NOTICE = '<task-notification>\n<tool-use-id>x</tool-use-id>\n</task-notification>';
const slow = make => t => { const fx = make(t); const real = performance.now; let at = 0; performance.now = () => { at += 6000; return at; }; try { return says(fx); } finally { performance.now = real; } };
const verdict = options => t => says(judged(t, options));
const records = (command, more = minutes(6)) => verdict({ then: fx => fx.shell(command, more) });
const RETURN = id => `node programme.cjs return --issue 1 --assignment ${id} --session ctl --controller`;
const LATE = 'the look: this computer ran out of time for it';
const LATE_ROW = { context_contains: ['what the look found'], context_late: LATE };

const BREAK = {
  'a chat is left out as archived (ArchivedChats.shown)': {
    'plain: archived here, and the owner brought it back by hand': [after(fx => fx.archive(1, minutes(90)), { lags: true }), READY, ''],
    'behind it: brought back, and a second archive was refused': [after(fx => fx.archive(1, minutes(90)).unarchive(1, minutes(60)).archive(1, { ...minutes(30), ...REFUSED })), READY, ''],
    'a second one: only another chat was archived': [after(fx => fx.archive(2, minutes(5))), READY],
    'its read failed: the archive call never got an answer': [after(fx => { fx.archive(1, minutes(30)); fx.rows.pop(); }, { lags: true }), READY, ''],
  },
  'no close is asked for (ArchivedChats.ownSince)': {
    'plain: archived, and the app\'s file does not say when': [asksClose(fx => { fx.archive(1, minutes(90)).writeTranscript(); const file = path.join(fx.sessions, `${CHILD(1)}.json`); const { archiveSetAtMs, ...doc } = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify(doc)); fx.appLags = true; }), 1],
    'behind it: archived, brought back, archived again': [asksClose(fx => fx.archive(1, minutes(90)).unarchive(1, minutes(60)).archive(1, minutes(30))), 1],
    'a second one: both were archived': [asksClose(fx => { fx.launch(3, { gate: 'G1', brief: 'Assignment: g1-3-a1', hoursAgo: 5 }).record(3, 'g1-3-a1', { issue: 3 }); fx.archive(1, minutes(90)).archive(3, minutes(80)); }), 2],
    'its read failed: the app\'s file is cut short': [asksClose(fx => { fx.archive(1, minutes(90)).writeTranscript(); fs.writeFileSync(path.join(fx.sessions, `${CHILD(1)}.json`), '{"sess'); fx.appLags = true; }), 1],
  },
  'a row is no message of a chat (messageIn)': {
    'plain: its words speak of a helper': [messages(opened({}, 'My helper is done (senderTaskId a1b2c3).')), 1],
    'behind it: a helper\'s report, then the chat\'s own': [messages(given(HELPER), given({})), 1, 0],
    'a second one: the same words twice, by a pipe and by its id': [messages(given({}), given({ from: 'uds:\\\\.\\pipe\\x-1', fromSession: CHILD(1) })), 2, 0],
    'its words came in parts, not as one text': [messages(opened({}, [{ type: 'text', text: QUESTION }])), 1],
  },
  'a line of a return block is passed over (parseReturnBlock)': {
    'plain: a line more that sounds like one of its own': [closes(block(`new_head: ${OTHER}`, 'verdict_now: FAIL')), READY, 'result'],
    'behind it: a second block with a line more lacks its commit': [closes(`${HANDED}\n\n${block('pr: 21').replace(/at_head.*\n/, '')}`), 'result'],
    'a second one: its own verdict stands there again in other letters': [closes(block('Verdict-Requested: none')), 'result'],
    'it cannot be read: a line more runs on to the next': [closes(block('note: waits for the', 'owner to choose')), 'result'],
    'with the line ends of Windows': [closes(block('pr: 21').replace(/\n/g, '\r\n')), READY, 'result'],
  },
  'a commit was pushed, or none was made (sideTurns kept)': {
    'plain: the push behind the commit failed': [ran(one, COMMIT, git('git push origin feat/build-9', true)), HERE, 'result'],
    'behind it: pushed first, then a commit in the same call': [ran(one, git('git push origin feat/build-9 && git commit -am y')), HERE, 'result'],
    'a second one: pushed, and a second commit was not': [ran(one, COMMIT, git('git push origin feat/build-9'), COMMIT), HERE],
    'its call failed behind the commit': [ran(one, git('git commit -am x && node --test y', true)), HERE],
  },
  'GitHub holds what it did, or it is none of its own (UnsavedWork.made)': {
    'plain: a commit written anew after its hand-over': [ran(folder => { folder.commit(35); folder.git('commit', '--quiet', '--amend', '--no-edit'); }, git('git commit --amend --no-edit')), HERE],
    'behind it: one is pushed, the next is not': [ran(folder => { folder.commit(38); folder.push(); folder.commit(35); }, COMMIT), HERE],
    'a second one: main was merged in as well': [ran(folder => { folder.commit(35); folder.git('merge', '--quiet', '--no-edit', 'origin/main'); }, git('git merge origin/main')), HERE],
    'its read failed: the folder is gone': [ran(folder => fs.rmSync(folder.work, { recursive: true, force: true, maxRetries: 5 }), COMMIT), UNREAD, HERE],
    'its read failed: git cannot read the folder': [ran(folder => fs.writeFileSync(path.join(folder.work, '.git', 'HEAD'), 'x'), COMMIT), UNREAD, HERE],
    'its read failed: no folder is known': [ran(null, COMMIT), UNREAD, HERE],
  },
  'a line leads in the builder\'s own return (OWN_LEAD)': {
    'plain: another gate handed it over': [closes(plain({ lead: 'Here is the return Gate 2 handed me:' })), 'result'],
    'behind it: its own, and not given yet': [closes(plain({ lead: 'My return, to give when the rows pass:' })), 'result'],
    'a second one: the return of a second pull request': [closes(plain({ lead: 'The return for PR 22:' })), 'result'],
    'whose it is cannot be told': [closes(plain({ lead: 'This is the return I refused:' })), 'result'],
  },
  'a note says nothing against a hand-over (NO_NOTE)': {
    'plain: expected, but later': [closes(plain({ id: ' (as expected tomorrow)' })), 'result'],
    'behind it: a condition': [closes(plain({ head: ' (as expected, once CI is green)' })), 'result'],
    'a second one: no draft, if somebody agrees': [closes(plain({ head: ' (no longer a draft if the owner agrees)' })), 'result', READY],
    'a draft behind words about the checks': [closes(plain({ head: ' (CI green; draft)' })), 'result', READY],
  },
  'a message was taken out of the queue (queuedIn)': {
    'plain: a notice of its own job was taken out, the message was not': [held([queue('enqueue', 9, NOTICE), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('dequeue', 7)]), 'at work', READY],
    'behind it: the same words again': [held([queue('enqueue', 9, sentBy(PEER, QUESTION)), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('remove', 7, sentBy(PEER, QUESTION))]), 'at work', READY],
    'a second one: of two chats, one was read': [held([queue('enqueue', 9, sentBy(CHILD(78), QUESTION)), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('remove', 7, sentBy(CHILD(78), QUESTION))]), 'at work', READY],
    'a row without words stands before it': [held([queue('enqueue', 9), queue('enqueue', 8, sentBy(PEER, QUESTION)), queue('dequeue', 7)]), 'at work', READY],
  },
  'an unread message is this chat\'s own (whereStands)': {
    'plain: another chat wrote the words this one sent before': [held([queue('enqueue', 8, sentBy(PEER, `${QUESTION} And the rest?`))], { sent: [[15, QUESTION]] }), 'at work', READY],
    'behind it: yours was read, another\'s was not': [held([queue('enqueue', 16, sentBy('uds:pipe', QUESTION)), queue('remove', 15, sentBy('uds:pipe', QUESTION)), queue('enqueue', 8, sentBy(PEER, 'And the rest?'))]), 'at work', READY],
    'a second one: both wait, another\'s is the newer': [held([queue('enqueue', 24, sentBy(PEER, 'And the rest?'))], { ended: 20, sent: [[28, QUESTION]] }), `${READY}, another's unread`, `${READY}, yours unread`],
    'whose it is cannot be told: a pipe this chat did not write to': [held([queue('enqueue', 24, sentBy('uds:other', 'And the rest?'))], { ended: 20 }), `${READY}, another's unread`, READY],
  },
  'a build is called ready with its turn not read whole (readyNow)': {
    'plain: time ran out, and an order of yours may be unread': [slow(t => chat(t, long(turn(5, HANDED)), { sent: [[150, ORDER]], checks: 2 })), 'no time', 'not known'],
    'behind it: another chat\'s waits as well': [slow(t => chat(t, long(turn(5, HANDED), [queue('enqueue', 190, sentBy(PEER, QUESTION))]), { sent: [[150, ORDER]], checks: 2 })), 'no time', 'not known'],
    'a second one: it was read, and another chat\'s waits before the part read': [t => says(chat(t, long(turn(5, HANDED), [queue('enqueue', 195, sentBy(PEER, 'One.')), queue('remove', 194, sentBy(PEER, 'One.')), queue('enqueue', 190, sentBy(PEER, 'Two.'))]), { checks: 2 })), 'at work', READY],
    'time ran out with no order of yours before it: it is told, never dropped': [slow(t => chat(t, long(turn(5, HANDED)), { checks: 2 })), READY],
  },
  'a commit has its verdict (ParkedGates.judged)': {
    'plain: the review speaks of another pull request': [verdict({ says: 'PR 22 fails: **Verdict: FAIL**', brief: 'Job: PR 21, PR 22' }), `${READY}; ${REVIEW}`],
    'behind it: the commit was given to it only after its verdict': [verdict({ given: OTHER, then: fx => fx.send({ to: CHILD(51), message: `Also look at ${READY_HEAD}` }, minutes(30)) }), READY],
    'a second one: a newer commit is handed over': [verdict({ again: returned('g1-1-r2', OTHER) }), `${NEW}; ${REVIEW}`],
    'its closing words were not written': [verdict({ log: rows => rows.map((row, index) => (index < rows.length - 1 ? row : { ...row, message: { ...row.message, content: [] } })) }), READY],
    'its read failed: the review\'s log is cut': [verdict({ log: () => 'not json\n{\n' }), REVIEW],
    'its pull requests stand in its id, and the last machine line is the other\'s': [verdict({ id: 'g2-1-pr21-pr22-1', says: 'PR 21\nToolkit-G2: PASS\nPR 22\nToolkit-G2: FAIL' }), `${READY}; ${REVIEW}`],
  },
  'a verdict is on record (recorded)': {
    'plain: the record is another review\'s, whose name starts the same': [records(RETURN('g2-1-pr21-10')), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'behind it: the record is the builder\'s': [records(RETURN('g1-1-a1')), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'a second one: it was written before the verdict': [records(RETURN('g2-1-pr21-1'), minutes(48)), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
    'its write was refused': [records(RETURN('g2-1-pr21-1'), { ...minutes(6), ...REFUSED }), `verdict FAIL; ${REVIEW}`, `${READY}; ${REVIEW}`],
  },
  'a pack row takes the words that time ran out (contextProblems)': {
    'plain: something else ran out of time': [() => contextProblems(LATE_ROW, 'the push: this computer ran out of time for it').length, 1],
    'behind it: a text the row forbids stands there too': [() => contextProblems({ ...LATE_ROW, context_excludes: ['wrong'] }, `${LATE}; wrong`).length, 1, 2],
    'a second one: the words stand there twice': [() => contextProblems(LATE_ROW, `${LATE}\n${LATE}`).length, 1],
    'the hook said nothing': [() => contextProblems(LATE_ROW, '').length, 1],
    'a row names words that say nothing of time': [() => expectErrors({ decision: 'deny', ...LATE_ROW, context_late: 'any other answer' }, 'expect').length, 1],
  },
};
for (const [place, inputs] of Object.entries(BREAK)) for (const [what, [run, right]] of Object.entries(inputs)) test(`${place}: ${what}`, t => assert.equal(run(t), right));
