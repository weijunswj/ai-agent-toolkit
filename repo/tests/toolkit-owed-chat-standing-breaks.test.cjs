'use strict';

// The break list of where a builder's chat stands (#1808 rows 179, 271, 278, 384 and 412): for each place that reads a chat as
// handed over, at work or done, or that leaves something out, inputs that meet its condition as written and must still be
// shown, asked or kept. Each writes real chat logs and reads them through the real waiter, turn-end check, board sign or start
// check. The place is named by its function; the answer was written before the input was run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { CHILD, GREEN_RUN, HOUR, NOW, PUSH, READY_HEAD, SELF, WAITED, builderCli, builderDoc, fixture, iso, returnText, sectionOf, writeSide } = require('./support/owed-check-fixture.cjs');
const { HANDED, LOOK, MINUTE, ORDER, OTHER, PLAIN, QUESTION, READY: READY_TITLE, TESTS, WATCH, chat, joined, midTurn, rewrite, turn, waiterOf } = require('./support/chat-standing.cjs');

// What the waiter tells of the builder: "ready <head>", with "unread" where a message to it is; "not handed over", with "since
// an order"; "result" for one to read, which every turn that did work is as well, unless a job of it still runs; "at work" where it says nothing but still watches it; '' where it says nothing at all.
function says(fx) {
  const { items, working } = waiterOf(fx).read({ checks: true });
  const words = items.map(({ section, text }) => section === 'ready' ? `ready ${/ at ([0-9a-f]{7})/.exec(text)[1]}${/has not read your message/.test(text) ? ', unread' : ''}`
    : `${section === 'checksdone' ? `not handed over${/ since the order/.test(text) ? ' since an order' : ''}` : section}${/only on its computer/.test(text) ? ', newer work kept' : ''}`);
  return words.join('; ') || (working.length ? 'at work' : '');
}
const R2 = returnText({ id: 'g1-1-r2', head: OTHER });
const READY = `ready ${READY_HEAD.slice(0, 7)}`;
const NEW = `ready ${OTHER.slice(0, 7)}`;
const LEFT = 'not handed over';
const lines = (...rows) => ['The rows are built.', '', 'return_id: g1-1-r1', ...rows].join('\n');
const closes = (text, options = {}) => t => says(chat(t, turn(5, text, { calls: [PUSH, WATCH] }), { checks: 2, ...options }));
// Rows of several turns in the order they were written.
const inOrder = (...parts) => parts.flat().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
const after = (rows, options = {}) => t => says(chat(t, inOrder(turn(120, HANDED), rows), options));
const job = command => ({ name: 'Bash', input: { command, run_in_background: true } });
const runs = (...calls) => t => says(chat(t, turn(30, 'It runs.', { calls: [PUSH, ...calls] })));
const ended = (id, ago) => ({ type: 'user', sessionId: builderCli(1), timestamp: iso(NOW - ago * MINUTE), origin: { kind: 'task-notification' }, message: { role: 'user', content: `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n</task-notification>` } });
const git = command => ({ name: 'Bash', input: { command } });
const answered = (...calls) => after(turn(30, 'One more thing.', { calls, sent: 41 }), { sent: [[41, QUESTION]] });
const FILLER = Array.from({ length: 1100 }, (_, index) => ({ type: 'system', sessionId: builderCli(1), timestamp: iso(NOW - 130 * MINUTE + index), content: 'x'.repeat(1000) }));
// A turn longer than the part of a log that is read: only its opening row, 200 minutes ago, stands before the filler.
const long = (rows, ...between) => [{ ...rows[0], timestamp: iso(NOW - 200 * MINUTE), turnPosition: { promptIndex: 3 } }, ...between.flat(), ...FILLER, ...rows.slice(1)];

// The same rows as the app writes them for some messages: 407 of those read in the 30 days to 31 Dec 2026 named the sender so.
const byPipe = rows => rows.map(row => (row.origin?.kind === 'peer' ? { ...row, origin: { ...row.origin, from: 'uds:\\\\.\\pipe\\fixture-msg-1', fromSession: row.origin.from } } : row));
const BREAK = {
  'a text is no return in plain lines (plainReturn null)': {
    'plain: words follow the commit on its line': [closes(lines(`head: ${READY_HEAD} (main merged in)`)), READY],
    'behind it: an earlier id line is only a note': [closes(`return_id: g1-1-r0 follows later\n${lines(`head: ${READY_HEAD}`)}`), READY],
    'a second one: a Head line in prose stands beside it': [closes(lines(`- **Head:** the pull request is still at ${READY_HEAD}`, `at_head: ${READY_HEAD}`)), READY],
    'its verdict is in other words': [closes(lines('verdict_requested: G2 delta (round 2)', `at_head: ${READY_HEAD}`)), 'result'],
  },
  'a return is ready for review (plainReturn READY_FOR_G2)': {
    'plain: it asks to land, not for a review': [closes(lines('verdict_requested: READY_TO_LAND', `at_head: ${READY_HEAD}`)), 'result'],
    'behind it: a second verdict line waits': [closes(lines('verdict_requested: READY_FOR_G2', `at_head: ${READY_HEAD}`, 'verdict: waiting on CI')), 'at work'],
    'a second one: two different commits': [closes(lines(`head: ${READY_HEAD}`, `at_head: ${OTHER}`)), 'result'],
    'the commit cannot be read whole': [closes(lines(`head: ${READY_HEAD.slice(0, 39)}`)), 'at work'],
  },
  'a block decides over the plain lines (returnIn)': {
    'plain: the block asks for nothing': [closes(returnText({ id: 'g1-1-r1' }).replace('READY_FOR_G2', 'none')), 'result'],
    'behind it: the block is an old one, and a plain return follows it': [closes(`Before I sent:\n${HANDED}\nNow:\n${lines(`head: ${OTHER}`)}`, { head: OTHER }), NEW],
    'a second one: two blocks': [closes(`${HANDED}\n${returnText({ id: 'g1-1-r2', head: OTHER })}`, { head: OTHER }), NEW],
    'the block cannot be read': [closes(HANDED.replace('at_head:', 'at head')), 'result'],
  },
  'a turn takes nothing back (takesNothing)': {
    'plain: it answered and pushed a new commit': [after(turn(50, 'Fixed it.', { calls: [PUSH], sent: 61 }), { sent: [[61, QUESTION]], head: OTHER, pushed: 55 }), `result; ${LEFT}`],
    'behind it: it answered and left its tests running': [after(turn(50, 'I run them again.', { calls: [LOOK, TESTS], sent: 61 }), { sent: [[61, QUESTION]] }), 'at work'],
    'a second one: its job\'s notice woke it and it pushed': [after(turn(50, 'I fixed a red check.', { from: 'task', calls: [PUSH] }), { head: OTHER, pushed: 55 }), `result; ${LEFT}`],
    'the answer handed over again, at a newer commit': [after(turn(50, returnText({ id: 'g1-1-r2', head: OTHER }), { calls: [LOOK], sent: 61 }), { sent: [[61, QUESTION]], head: OTHER }), NEW],
  },
  'a message in its log is the one it was sent (isOf)': {
    'plain: another chat\'s message is not this one\'s order': [after(turn(45, 'Parked.', { calls: [], sent: 50 }).map(row => (row.origin ? { ...row, origin: { ...row.origin, from: CHILD(9) } } : row)), { sent: [[50, ORDER]] }), 'at work'],
    'behind it: a second order after the one it read': [after(turn(40, 'All of them.', { calls: [LOOK], sent: 55 }), { sent: [[55, QUESTION], [10, ORDER]] }), 'at work'],
    'a second one: read in the middle of a turn, the next still unread': [after([...turn(40, 'All of them.', { from: 'task', calls: [LOOK] }), midTurn(45)], { sent: [[55, QUESTION], [10, ORDER]] }), 'at work'],
    'its sender stands as a pipe address, with the session beside it': [after(byPipe(turn(50, 'All of them.', { calls: [LOOK], sent: 61 })), { sent: [[61, QUESTION]] }), READY],
    'an order by pipe address, read after the hand-over': [after(byPipe(turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 60 })), { sent: [[60, ORDER]] }), 'at work'],
    'its time of sending is a little before this chat\'s own row': [after(turn(50, 'All of them.', { calls: [LOOK], sent: 61.05 }), { sent: [[61, QUESTION]] }), READY],
  },
  'an order from before the rows read is left out (whereStands from)': {
    'plain: it was read before them, and the hand-over came after': [t => says(chat(t, [...FILLER, ...turn(105, HANDED)], { sent: [[180, ORDER]] })), READY],
    'behind it: it waited and was read after the hand-over': [t => says(chat(t, [...FILLER, ...turn(105, HANDED), ...turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 180 })], { sent: [[180, ORDER]] })), 'at work'],
    'a second one: the older was read before them, a newer question after': [t => says(chat(t, [...FILLER, ...turn(105, HANDED), ...turn(45, 'All of them.', { calls: [LOOK], sent: 60 })], { sent: [[180, ORDER], [60, QUESTION]] })), READY],
    'the older was read before them, a newer order after': [t => says(chat(t, [...FILLER, ...turn(105, HANDED), ...turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 60 })], { sent: [[180, QUESTION], [60, ORDER]] })), 'at work'],
  },
  'a message sent while a long turn ran may have been read (sideTurns from)': {
    'plain: an order sent in it, 5 minutes after the hand-over': [t => says(chat(t, long(turn(5, HANDED)), { sent: [[150, ORDER]], checks: 2 })), 'at work'],
    'behind it: still unread after 20 minutes': [t => says(chat(t, long(turn(20, HANDED)), { sent: [[150, ORDER]] })), `${READY}, unread`],
    'a second one: the first read in its middle, the next not': [t => says(chat(t, long(turn(5, HANDED), midTurn(148)), { sent: [[150, ORDER], [140, QUESTION]], checks: 2 })), 'at work'],
    'read in its middle': [t => says(chat(t, long(turn(5, HANDED), midTurn(148)), { sent: [[150, ORDER]], checks: 2 })), READY],
    'it is the one that opened the turn': [t => says(chat(t, long(turn(5, HANDED, { sent: 201 })), { sent: [[201, ORDER]], checks: 2 })), READY],
    'read in its middle, before a summary the app stamped with an older time': [t => says(chat(t, long(turn(5, HANDED), midTurn(148), { ...turn(5, HANDED)[0], origin: undefined, isMeta: undefined, isCompactSummary: true, turnPosition: { promptIndex: 3 }, timestamp: iso(NOW - 190 * MINUTE), message: { role: 'user', content: 'A summary.' } }), { sent: [[150, ORDER]], checks: 2 })), READY],
    'the app wrote a summary of the chat in it': [t => says(chat(t, (rows => [...rows.slice(0, -1), { ...rows[0], origin: undefined, isMeta: undefined, isCompactSummary: true, timestamp: iso(NOW - 100 * MINUTE), message: { role: 'user', content: 'A summary.' } }, rows.at(-1)])(long(turn(5, HANDED))), { sent: [[150, ORDER]], checks: 2 })), 'at work'],
  },
  'a message not read yet holds the hand-over back (whereStands waits)': {
    'plain: words that never reached it': [after([], { sent: [[20, 'Please fix the wording.']] }), `${READY}, unread`],
    'behind it: it handed over again after them': [after(turn(20, returnText({ id: 'g1-1-r2', head: OTHER }), { from: 'task' }), { sent: [[60, ORDER]], head: OTHER, pushed: 25 }), `${NEW}, unread`],
    'a second one: the first is old, the second just sent': [after([], { sent: [[90, ORDER], [2, QUESTION]] }), 'at work'],
    'a job that never reached it': [after([], { sent: [[90, ORDER]] }), `${READY}, unread`],
  },
  'an order spends the hand-over (whereStands spent)': {
    'plain: it handed the same commit over again after it': [after(turn(45, returnText({ id: 'g1-1-r2' }), { calls: [LOOK], sent: 60 }), { sent: [[60, ORDER]] }), READY],
    'behind it: a question after its new hand-over': [after([...turn(80, returnText({ id: 'g1-1-r2' }), { sent: 95 }), ...turn(45, 'All of them.', { calls: [LOOK], sent: 60 })], { sent: [[95, ORDER], [60, QUESTION]] }), READY],
    'a second one: it handed over between two orders': [after([...turn(80, returnText({ id: 'g1-1-r2' }), { sent: 95 }), ...turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 60 })], { sent: [[95, ORDER], [60, ORDER]] }), 'at work'],
    'it read the order long ago and did nothing': [after(turn(65, 'Nothing is left to fix.', { calls: [LOOK], sent: 76 }), { sent: [[76, ORDER]] }), `${LEFT} since an order`],
  },
  'a background job is work (waitingBuilds jobs)': {
    'plain: its end was told': [t => says(chat(t, inOrder(turn(40, 'The tests run.', { calls: [PUSH, TESTS] }), ended('t40_1', 30)))), LEFT],
    'behind it: the app refused it': [t => says(chat(t, turn(30, 'It did not start.', { calls: [PUSH, TESTS] }).map(row => (row.message?.content?.[0]?.tool_use_id === 't30_1' ? { ...row, message: { ...row.message, content: [{ ...row.message.content[0], is_error: true }] } } : row)))), `result; ${LEFT}`],
    'a second one: the older ran out its hour, only a watch is newer': [t => says(chat(t, inOrder(turn(90, 'The tests run.', { calls: [PUSH, TESTS] }), turn(30, 'CI runs.', { calls: [PUSH, WATCH] })))), LEFT],
    'its command cannot be read': [runs({ name: 'Bash', input: { run_in_background: true } }), 'at work'],
  },
  'a job only watches for checks (onlyWatches)': {
    'plain: it pushes once they pass': [runs(job('gh pr checks 21 --watch && git push')), 'at work'],
    'behind it: a script reads what it wrote': [runs(job('gh pr checks 21 --watch > "C:/a b/c.txt" 2>&1; node fix.cjs')), 'at work'],
    'a second one: tests inside quoted text that runs them': [runs(job('gh pr checks 21 --watch; echo "$(npm test)"')), 'at work'],
    'tests beside it in a job of their own': [runs(WATCH, job('npm test')), 'at work'],
    'an escaped quote opens nothing, and its push still counts': [runs(job('gh pr checks 21 --watch; echo \\"; git push; echo \\"')), 'at work'],
    'a watch carried on to a second line is no work': [runs(job('gh pr checks 21 \\\n  --watch')), LEFT],
    'a watch in the words chats use is no work': [runs(job('for i in $(seq 1 60); do gh pr checks 21 --json bucket --jq \'map(.bucket) | unique\' > "C:/a b/c.txt" 2>&1; sleep 60; done; echo "exit=$?"')), LEFT],
  },
  'a build that waits for the owner or handed over is not named (waitingBuilds)': {
    'plain: the owner\'s answer came as an order, and it stopped': [t => says(chat(t, inOrder(turn(120, 'Which one?', { calls: [{ name: 'AskUserQuestion', input: { questions: [] } }] }), turn(45, 'I read it.', { calls: [LOOK], sent: 60 })), { sent: [[60, ORDER]] })), `${LEFT} since an order`],
    'behind it: it handed over, then pushed more and stopped': [after(turn(50, 'One more fix.', { from: 'task', calls: [PUSH] }), { head: OTHER, pushed: 55 }), `result; ${LEFT}`],
    'a second one: it handed over, read an order long ago and stopped': [after(turn(70, 'I read it.', { calls: [LOOK], sent: 81 }), { sent: [[81, ORDER]] }), `${LEFT} since an order`],
    'its log is gone': [t => { const fx = chat(t, turn(30, 'It runs.', { calls: [PUSH] })); fs.rmSync(path.join(fx.dir, 'projects', 'builder-1'), { recursive: true }); return says(fx); }, 'result'],
  },

  // ---- repair round 1 of PR 2504 ----
  'a message in a row of several is the one it was sent (whereStands isOf)': {
    'plain: an order and a later question in one row, then it hands over': [after(joined(turn(16, R2, { sent: 60 }), [ORDER, QUESTION]), { sent: [[60, ORDER], [40, QUESTION]], head: OTHER, pushed: 18, checks: 2 }), NEW],
    'behind it: a third message is still unread': [after(joined(turn(16, R2, { sent: 60 }), [ORDER, QUESTION]), { sent: [[60, ORDER], [40, QUESTION], [5, 'And row 6?']], head: OTHER, pushed: 18, checks: 2 }), 'at work'],
    'a second one: the same words sent again after that row': [after(joined(turn(16, R2, { sent: 60 }), [ORDER, QUESTION]), { sent: [[60, ORDER], [40, QUESTION], [3, QUESTION]], head: OTHER, pushed: 18, checks: 2 }), 'at work'],
    'the row does not give the words of its messages': [after(joined(turn(16, R2, { sent: 60 }), [ORDER, QUESTION]).map(row => (row.origin?.members ? { ...row, origin: { ...row.origin, members: [{}, {}] } } : row)), { sent: [[60, ORDER], [40, QUESTION]], head: OTHER, pushed: 18, checks: 2 }), `${NEW}, unread`],
    'an order behind a question, read and worked on': [after(joined(turn(50, 'The tests run.', { calls: [LOOK, TESTS], sent: 119 }), [QUESTION, ORDER]), { sent: [[119, QUESTION], [100, ORDER]] }), 'at work'],
  },
  'a message it read gives no job (sideTurns heard)': {
    'plain: an order read in the middle of a turn': [after([...turn(40, 'The tests run.', { from: 'task', calls: [LOOK, TESTS] }), midTurn(45)], { sent: [[46, ORDER]] }), 'at work'],
    'behind it: the job stands under a line of words': [after(turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 60 }), { sent: [[60, 'Thanks for that.\n\n- **Job:** PR 21']] }), 'at work'],
    'a second one: another controller gave it the job': [after(turn(45, 'The tests run.', { calls: [LOOK, TESTS] }).map(row => (row.origin ? { ...row, origin: { ...row.origin, from: CHILD(9) }, message: { ...row.message, content: ORDER } } : row))), 'at work'],
    'its words come in parts': [after(turn(45, 'The tests run.', { calls: [LOOK, TESTS], sent: 60 }).map(row => (row.origin ? { ...row, message: { ...row.message, content: [{ type: 'text', text: ORDER }] } } : row)), { sent: [[60, ORDER]] }), 'at work'],
    'words about a job, with no such line': [after(turn(50, 'Yes.', { calls: [LOOK], sent: 61 }), { sent: [[61, 'Was the job: PR 21 clear?']] }), READY],
  },
  'a note says the return is still to come (plainReturn TO_COME)': {
    'plain: to come': [closes(`return_id: g1-1-r1 (to come)\nhead: ${READY_HEAD}`), 'at work'],
    'behind it: the note stands at the commit': [closes(`return_id: g1-1-r1\nhead: ${READY_HEAD}, not the last one`), 'at work'],
    'a second one: the first id is plain, the last still to follow': [closes(`return_id: g1-1-r1\nhead: ${READY_HEAD}\nreturn_id: g1-1-r2 (follows with row 6)`), 'at work'],
    'the note is cut off': [closes(`return_id: g1-1-r1 (not yet: M2\nhead: ${READY_HEAD}`), 'at work'],
    'a note on the checks is no such note': [closes(`return_id: g1-1-r1 (CI still runs)\nhead: ${READY_HEAD} (checks pending)`), READY],
    'a note on the round is none either': [closes(`return_id: g1-1-r1 (same return, new head)\nhead: ${READY_HEAD} (main merged in)`), READY],
    'nor is a word on its draft state': [closes(`return_id: g1-1-r1\nhead: ${READY_HEAD}, out of draft`), READY],
    'nor is a remark after the commit': [closes(`return_id: g1-1-r1\nhead: ${READY_HEAD}, unchanged since my hand-over`), READY],
  },
  'a return is quoted from another chat (plainReturn QUOTES, OTHER_GATE)': {
    'plain: a sentence names whose it is': [closes(`The other builder closed so:\nreturn_id: g1-9-r1\nhead: ${READY_HEAD}`), 'at work'],
    'behind it: its own lines stand between the sentence and the id': [closes(`The other builder closed so:\n\n\`\`\`text\nassignment: g1-9-a1\nreturn_id: g1-9-r1\nhead: ${READY_HEAD}\n\`\`\``), 'at work'],
    'a second one: its own return follows the quoted one, at another commit': [closes(`The other builder closed so:\nreturn_id: g1-9-r1\nhead: ${OTHER}\n\nThis build is done.\nreturn_id: g1-1-r1\nhead: ${READY_HEAD}`), 'result'],
    'no sentence, but the id of a review': [closes(`return_id: g2-1-a1-r1\nhead: ${READY_HEAD}`), 'at work'],
    'a review\'s return block': [closes(`${returnText({ id: 'g2-1-a1-r1' }).replace('READY_FOR_G2', 'ACCEPT')}\nI fix its findings.`), 'at work'],
    'a label above it is no such sentence': [closes(`Done.\n\nReturn block:\nreturn_id: g1-1-r1\nhead: ${READY_HEAD}`), READY],
    'a sentence with no colon is none': [closes(`Everything of the round is in.\nreturn_id: g1-1-r1\nhead: ${READY_HEAD}`), READY],
    'an id of a later job is its own': [closes(`return_id: g1-1-a7-r1\nhead: ${READY_HEAD}`), READY],
  },
  'a commit is no newer work, or was pushed (sideTurns kept)': {
    'plain: a commit in a folder named first': [answered(git('git -C "C:/a b" commit -am x')), 'result, newer work kept'],
    'behind it: pushed, then one more': [answered(PUSH, git('git commit -am y')), 'result, newer work kept'],
    'a second one: main merged in on this computer': [answered(git('git fetch origin && git merge origin/main')), 'result, newer work kept'],
    'made by a cherry-pick with a setting first': [answered(git('git -c core.editor=true cherry-pick abc1234')), 'result, newer work kept'],
    'made and pushed in one command is not kept': [answered(git('git commit -am x && git -C . push')), 'result'],
    'a look at commits makes none': [answered(git('git log --grep commit; git merge-base HEAD origin/main')), READY],
    'nor does a trial merge': [answered(git('git -C ../trial merge --no-ff --no-commit origin/main; git -C ../trial merge --abort')), READY],
  },
  'a build that read an order is left alone (waitingBuilds due)': {
    'plain: silent for over an hour, its checks finished before the order': [after(turn(70, 'I begin.', { calls: [LOOK], sent: 81 }), { sent: [[81, ORDER]], checks: 100 }), `${LEFT} since an order`],
    'behind it: it answered in words that it is blocked': [after(turn(70, 'I cannot: another build holds the file.', { calls: [LOOK], sent: 81 }), { sent: [[81, ORDER]], checks: 100 }), `${LEFT} since an order`],
    'a second one: it never handed over before': [t => says(chat(t, inOrder(turn(120, 'Half is built.'), turn(30, 'I begin.', { calls: [LOOK], sent: 41 })), { sent: [[41, ORDER]], checks: 100 })), `${LEFT} since an order`],
    'its checks still run': [t => { const fx = chat(t, inOrder(turn(120, HANDED), turn(70, 'I begin.', { calls: [LOOK], sent: 81 })), { sent: [[81, ORDER]] }); fx.github.addPr(21, { head: READY_HEAD, contexts: [{ ...GREEN_RUN[0], status: 'IN_PROGRESS', conclusion: null, completedAt: null }], createdAt: iso(NOW - 3 * HOUR) }); return says(fx); }, ''],
    'read a while ago only': [after(turn(45, 'I begin.', { calls: [LOOK], sent: 56 }), { sent: [[56, ORDER]], checks: 100 }), ''],
    'its tests run': [after(turn(45, 'I begin.', { calls: [LOOK, TESTS], sent: 56 }), { sent: [[56, ORDER]], checks: 100 }), 'at work'],
  },
  'a build whose go-ahead asks for no return block is not named (askless, taken out)': {
    'plain: it closes in plain lines': [t => says(chat(t, turn(5, PLAIN, { calls: [PUSH, WATCH] }), { checks: 2, brief: '\nRead your order in the file.' })), READY],
    'behind it: it closes in its own words': [t => says(chat(t, turn(5, 'All rows are built and pushed.'), { checks: 2 })), 'result'],
    'a second one: it only stops': [t => says(chat(t, turn(30, 'CI runs.', { calls: [PUSH, WATCH] }))), LEFT],
    'it opens with the verdict its review waits for': [t => says(chat(t, turn(5, `READY_FOR_G2 at ${READY_HEAD.slice(0, 7)}`, { calls: [PUSH, WATCH] }), { checks: 2 })), 'result'],
  },
};

test('the break list of #1808 rows 271, 278, 384 and 412: what each place must still show, ask or keep', async t => {
  for (const [place, inputs] of Object.entries(BREAK)) for (const [input, [found, right]] of Object.entries(inputs)) await t.test(`${place}: ${input}`, sub => assert.equal(found(sub), right));
});

// ---- the places the waiter does not read ---------------------------------------------------------

test('the break list of #1808 row 412: only a build or a plan waits for a message it has not read (resultsOwed)', async t => {
  const gate = (role, text) => sub => {
    const fx = fixture(sub).controller().net([]);
    fx.launch(1, { gate: role, brief: `Assignment: ${role.toLowerCase()}-1-a1\nJob: PR 21\nEnd with the toolkit-return block.`, hoursAgo: 5 }).record(1, `${role.toLowerCase()}-1-a1`, { issue: 1 });
    fx.send({ to: 'gate-1', message: ORDER }, { hoursAgo: 12 / 60 });
    fx.writeTranscript().desktop().run(WAITED);
    writeSide(fx, turn(5, text), { cli: builderCli(1), folder: 'builder-1' })
      .desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: NOW - 5 * MINUTE + 1000, latestUserFrameAt: NOW - 10 * MINUTE, prs: [] })]);
    return says(fx);
  };
  for (const [input, [found, right]] of Object.entries({
    'a review\'s PASS': [gate('G2', 'PR 21: **Verdict: PASS**'), 'result'],
    'a review\'s FAIL in its machine line': [gate('G2', `Toolkit-G2: FAIL ${READY_HEAD}`), 'result'],
    'a review\'s block': [gate('G2', returnText({ id: 'g2-1-r1' }).replace('READY_FOR_G2', 'ACCEPT')), 'result'],
    'a plan waits as a build does': [gate('G0', returnText({ id: 'g0-1-r1' }).replace('READY_FOR_G2', 'PLAN_READY')), 'at work'],
  })) await t.test(input, sub => assert.equal(found(sub), right));
});

// One turn that the message `words` opened.
const given = (rows, words) => rows.map(row => (row.origin?.kind === 'peer' ? { ...row, message: { ...row.message, content: words } } : row));

test('the break list of #1808 row 412: the board says "returned" only where the hand-over stands (handedOver)', async t => {
  const { Chats } = require('../scripts/toolkit-claude-chat-signs.cjs');
  const sign = (...rows) => sub => {
    const fx = chat(sub, inOrder(...rows));
    const found = new Chats({ env: { ...fx.deps.env, CLAUDE_CONFIG_DIR: fx.dir }, deps: fx.deps }).of({ session: CHILD(1), role: 'G1' });
    return found?.stopped?.why ?? (found ? 'seen' : null);
  };
  const box = turn(50, 'One thing to settle.', { calls: [LOOK, { name: 'mcp__ccd_session__wrap_up', input: { ask: 'Keep the old name?' } }], sent: 61 });
  for (const [input, [found, right]] of Object.entries({
    'plain: it handed over in plain lines': [sign(turn(50, PLAIN)), 'returned'],
    'behind it: it pushed after it': [sign(turn(120, HANDED), turn(50, 'One more fix.')), 'seen'],
    'a second one: it asked the owner after it': [sign(turn(120, HANDED), box), 'owner'],
    'a note that names an id is no hand-over': [sign(turn(50, lines(`head: ${READY_HEAD}`, 'status: still building'))), 'seen'],
    'it read an order 5 hours ago and left it': [sign(turn(400, HANDED), given(turn(300, 'I begin.', { calls: [LOOK] }), ORDER)), 'seen'],
    'behind a question in one row, an order': [sign(turn(400, HANDED), joined(turn(300, 'I begin.', { calls: [LOOK] }), [QUESTION, ORDER])), 'seen'],
    'it read a second order after it handed over for the first': [sign(given(turn(400, HANDED), ORDER), given(turn(300, 'I begin.', { calls: [LOOK] }), ORDER)), 'seen'],
    'a question it only answered': [sign(turn(400, HANDED), given(turn(300, 'All of them.', { calls: [LOOK] }), QUESTION)), 'returned'],
    'a helper\'s report that quotes its job': [sign(turn(400, HANDED), given(turn(300, 'It looks right.', { calls: [LOOK] }), ORDER).map(row => (row.origin ? { ...row, origin: { kind: 'peer', from: 'a1', senderTaskId: 'a1' } } : row))), 'returned'],
    'an answer with a local commit': [sign(turn(400, HANDED), given(turn(300, 'One more fix.', { calls: [git('git commit -am x')] }), QUESTION)), 'seen'],
    'an order it handed over after': [sign(turn(400, HANDED), given(turn(300, R2), ORDER)), 'returned'],
  })) await t.test(input, sub => assert.equal(found(sub), right));
});

test('the break list of #1808 row 384: one hand-over is told once in each round, never twice and never not at all (readyLine)', async t => {
  // Each step of the builder's log, then what the turn end says: 'told' or '-'.
  const steps = (...all) => sub => {
    const fx = chat(sub, all[0][0], { checks: 100 });
    const rows = [];
    const sent = [];
    return all.map(([more, message]) => {
      if (message) { sent.push(message); fx.send({ to: 'gate-1', message: message[1] }, { hoursAgo: message[0] / 60 }).writeTranscript(); }
      rows.push(...more);
      rewrite(fx, rows, sent);
      return sectionOf(fx.run(WAITED), READY_TITLE) ? 'told' : '-';
    }).join();
  };
  const again = (ago, text = PLAIN) => turn(ago, text, { calls: [LOOK], sent: ago + 11 });
  for (const [input, [found, right]] of Object.entries({
    'plain: the same id and commit after a job': [steps([turn(120, PLAIN)], [again(40), [51, ORDER]]), 'told,told'],
    'behind it: after a question only': [steps([turn(120, PLAIN)], [again(40), [51, QUESTION]]), 'told,-'],
    'a second one: after each of two jobs': [steps([turn(120, PLAIN)], [again(60), [71, ORDER]], [again(20), [31, ORDER]]), 'told,told,told'],
    'its first hand-over is no longer in the part of its log that is read': [steps([turn(170, PLAIN)], [[...FILLER, ...again(40)], [51, ORDER]]), 'told,told'],
    'the same return block after a job': [steps([turn(120, HANDED)], [again(40, HANDED), [51, ORDER]]), 'told,told'],
    'nothing new at the next turn end': [steps([turn(120, PLAIN)], [again(40), [51, ORDER]], [[]]), 'told,told,-'],
  })) await t.test(input, sub => assert.equal(found(sub), right));
});
