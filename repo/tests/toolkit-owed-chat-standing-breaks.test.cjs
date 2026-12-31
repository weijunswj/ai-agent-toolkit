'use strict';

// The break list of where a builder's chat stands (#1808 rows 179, 271, 278, 384 and 412): for each place that reads a chat as
// handed over, at work or done, or that leaves something out, inputs that meet its condition as written and must still be
// shown, asked or kept. Each writes real chat logs and reads them through the real waiter, turn-end check, board sign or start
// check. The place is named by its function; the answer was written before the input was run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { CHILD, HOUR, NOW, PUSH, READY_HEAD, SELF, WAITED, builderCli, builderDoc, fixture, iso, returnText, sectionOf, writeSide } = require('./support/owed-check-fixture.cjs');
const { HANDED, LOOK, MINUTE, NO_BLOCK, ORDER, OTHER, PLAIN, QUESTION, TESTS, WATCH, chat, midTurn, turn, waiterOf } = require('./support/chat-standing.cjs');

// What the waiter tells of the builder: "ready <head>", with "unread" where a message to it is; "not handed over", with "since
// an order"; "result" for one to read, which every turn that did work is as well, unless a job of it still runs; "at work" where it says nothing but still watches it; '' where it says nothing at all.
function says(fx) {
  const { items, working } = waiterOf(fx).read({ checks: true });
  const words = items.map(({ section, text }) => section === 'ready' ? `ready ${/ at ([0-9a-f]{7})/.exec(text)[1]}${/has not read your message/.test(text) ? ', unread' : ''}`
    : section === 'checksdone' ? `not handed over${/ since the order/.test(text) ? ' since an order' : ''}` : section);
  return words.join('; ') || (working.length ? 'at work' : '');
}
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
const FILLER = Array.from({ length: 1100 }, (_, index) => ({ type: 'system', sessionId: builderCli(1), timestamp: iso(NOW - 130 * MINUTE + index), content: 'x'.repeat(1000) }));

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
    'plain: the owner\'s answer came as an order, and it stopped': [t => says(chat(t, inOrder(turn(120, 'Which one?', { calls: [{ name: 'AskUserQuestion', input: { questions: [] } }] }), turn(45, 'I read it.', { calls: [LOOK], sent: 60 })), { sent: [[60, ORDER]] })), LEFT],
    'behind it: it handed over, then pushed more and stopped': [after(turn(50, 'One more fix.', { from: 'task', calls: [PUSH] }), { head: OTHER, pushed: 55 }), `result; ${LEFT}`],
    'a second one: it handed over, read an order long ago and stopped': [after(turn(70, 'I read it.', { calls: [LOOK], sent: 81 }), { sent: [[81, ORDER]] }), `${LEFT} since an order`],
    'its log is gone': [t => { const fx = chat(t, turn(30, 'It runs.', { calls: [PUSH] })); fs.rmSync(path.join(fx.dir, 'projects', 'builder-1'), { recursive: true }); return says(fx); }, 'result'],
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

test('the break list of #1808 row 384: a build with no word of the block is left out only where one was asked for or came (askless)', async t => {
  const build = (n, { brief = '', messages = ['Go ahead: build row 5.'], text = null, doc = {} } = {}) => ({ n, brief, messages, text, doc });
  const named = (...builds) => sub => {
    const fx = fixture(sub).controller().net([]);
    for (const { n, brief } of builds) fx.held(n, { gate: 'G1', brief: `First turn: reply only READY, then stop.\nAssignment: g1-${n}-a1\n${brief}`, hoursAgo: 3 }).record(n, `g1-${n}-a1`, { issue: n });
    for (const { n, messages } of builds) for (const message of messages) fx.send({ to: `gate-${n}`, message }, { hoursAgo: 2 });
    fx.writeTranscript();
    for (const { n, text } of builds) if (text !== null) writeSide(fx, turn(60, text).map(row => ({ ...row, sessionId: builderCli(n) })), { cli: builderCli(n), folder: `builder-${n}` });
    fx.desktop({}, builds.map(({ n, doc }) => builderDoc(n, { pr: 0, spawnedFrom: { sessionId: SELF, title: `Gate ${n}` }, lastTurnEdgeAt: NOW - HOUR, latestUserFrameAt: NOW - 2 * HOUR, ...doc })));
    return [...sectionOf(fx.run(WAITED), NO_BLOCK).matchAll(/^- Gate (\d+)/gm)].map(match => match[1]).join();
  };
  for (const [input, [found, right]] of Object.entries({
    'plain: another build was asked for it': [named(build(1), build(2, { messages: ['Go ahead. End with the toolkit-return block.'] })), '1'],
    'behind it: it closed, with a note and no hand-over': [named(build(1, { text: 'Rows 1 and 2 are built; row 3 is next.' })), '1'],
    'a second one: both have none': [named(build(1), build(2)), '1,2'],
    'its log cannot be read': [named(build(1, { doc: { cliSessionId: 'none' } })), '1'],
    'one that handed over without it is done': [named(build(1, { text: PLAIN })), ''],
    'one still parked owes nothing yet': [named(build(1, { messages: [] })), ''],
  })) await t.test(input, sub => assert.equal(found(sub), right));
});

test('the break list of #1808 row 384: a build started at once with no word of the block is told of it (postToolUse)', t => {
  const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  const { model } = require('../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.BUILDER;
  const HELD = 'First turn: reply only READY, then stop. The controller sends the go-ahead.';
  const fx = fixture(t);
  const told = ({ gate = 'G1', rest = '', background, governanceState = fx.deps.governanceState } = {}) => {
    const tool_input = { title: `${gate} #11`, model: `claude-${model.replace(/\./g, '-')}`, effort: 'high', background, prompt: `Gate: ${gate}\nRoute: owner-claude BUILDER ${model}/high\nAssignment: g1-11-a1\n${rest}` };
    const input = { cwd: fx.work, hook_event_name: 'PostToolUse', tool_name: 'mcp__ccd_session__start_session', tool_input, tool_response: 'Started session "G1 #11" (session_id: local_1234abcd-0000-4000-8000-000000000001, name: g1-11). It runs on its own.' };
    return /its brief asks for no return block/i.test(launch.postToolUse(input, { environment: {}, governanceState }).hookSpecificOutput?.additionalContext || '');
  };
  assert.equal(told(), true, 'plain');
  assert.equal(told({ background: 'Row 5 waits.' }), true, 'behind it: its background says nothing of it');
  assert.equal(told({ rest: 'Return your result in plain words.' }), true, 'a second one: a return with no block');
  assert.equal(told({ rest: 'End with the `toolkit-return` block.' }), false, 'asked in the brief');
  assert.equal(told({ background: 'End with the toolkit-return block.' }), false, 'asked in its background');
  assert.equal(told({ rest: HELD }), false, 'a parked one is asked at its go-ahead');
  assert.equal(told({ governanceState: () => { throw new Error('unread'); } }), false, 'governance could not be read: the turn end names it');
});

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
  })) await t.test(input, sub => assert.equal(found(sub), right));
});
