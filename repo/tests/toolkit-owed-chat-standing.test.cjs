'use strict';

// Where a builder's chat stands (#1808 rows 179, 271, 278, 384 and 412): at work, handed over and at which commit, or
// stopped (repo/scripts/toolkit-owed-ready-line.cjs whereStands). Each test writes a builder's log as the Claude desktop app
// writes it and reads it through the real turn-end check and the real waiter, over a temp home, session files and the fake
// GitHub. Times are minutes before now.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { SessionWaiter } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { sideTurns } = require('../scripts/toolkit-side-turns.cjs');
const { CHILD, HOUR, NOW, PUSH, READY_HEAD, SELF, WAITED, builderCli, builderDoc, fixture, reads, returnText, sectionOf } = require('./support/owed-check-fixture.cjs');
const { AT, DONE, HANDED, LOOK, ORDER, OTHER, FILLER, PLAIN, QUESTION, READY, TESTS, UNREAD, WATCH, assertSays, chat, joined, long, midTurn, rewrite, said, turn, waiterOf } = require('./support/chat-standing.cjs');

// ---- row 384 -------------------------------------------------------------------------------------

test('red-first (#1808 row 384): a closing with a plain return_id line and a full commit is a hand-over, also while its own watch of the checks runs', t => {
  for (const [what, text] of [
    ['plain lines', PLAIN],
    ['a text fence', `Done.\n\n\`\`\`text\nreturn_id: g1-1-r1\nverdict_requested: READY_FOR_G2 (delta)\nat_head: ${READY_HEAD}\nblockers: none (checks still running)\n\`\`\``],
    ['bold labels and code marks', `\`return_id: g1-1-r1\` (CI update)\n\n- **Head:** \`${READY_HEAD}\`\n- **Tier:** RISKY`],
    ['a list', `- \`return_id: g1-1-r1\`\n- **Head:** \`${READY_HEAD}\``],
    ['indented lines', `toolkit-return:\n  return_id: g1-1-r1\n  status: READY_FOR_G2\n  at_head: ${READY_HEAD}`],
  ]) assertSays(chat(t, turn(5, text, { calls: [PUSH, WATCH] }), { checks: 2 }), { ready: AT(READY_HEAD) }, what);
});

test('(#1808 row 384): a note that only names an id or a commit is no hand-over', t => {
  for (const [what, text] of [
    ['an id in a sentence', `I send return_id g1-1-r1 once CI is green. Now at ${READY_HEAD}.`],
    ['a line that goes on after the id', `return_id: g1-1-r1 follows once CI is green\nhead: ${READY_HEAD}`],
    ['a short commit', 'return_id: g1-1-r1\nhead: ccccccc'],
    ['no commit', 'return_id: g1-1-r1\nhead: not pushed yet'],
    ['a commit alone', `head: ${READY_HEAD}\nTests are green; CI runs.`],
    ['a commit that is not its head', `return_id: g1-1-r1\nmerged main: ${READY_HEAD}`],
    ['no verdict asked for', `return_id: g1-1-r1\nverdict_requested: none\nat_head: ${READY_HEAD}`],
    ['a verdict that still waits', `return_id: g1-1-r1\nstatus: READY_FOR_G2 once CI is green\nat_head: ${READY_HEAD}`],
    ['work that goes on', `return_id: g1-1-r1\nstatus: still building\nat_head: ${READY_HEAD}`],
    ['a quoted hand-over', `The last one said:\n> return_id: g1-1-r0\n> head: ${READY_HEAD}`],
  ]) assertSays(chat(t, turn(5, text, { calls: [PUSH, WATCH] }), { checks: 2 }), {}, what);
});

// ---- row 412 -------------------------------------------------------------------------------------

test('red-first (#1808 row 412): a hand-over given before the newest order is spent, whether the order was read or not', t => {
  const handed = turn(120, HANDED);
  for (const [what, rows, sent] of [
    ['read, its own tests running', [...handed, ...turn(50, 'The tests run.', { calls: [LOOK, TESTS], sent: 61 })], [[61, ORDER]]],
    ['read, and nothing written yet', [...handed, ...turn(45, 'I read the findings.', { calls: [LOOK], sent: 61 })], [[61, ORDER]]],
    ['not read yet', handed, [[50, ORDER]]],
    ['not read yet, in words that name no job', handed, [[10, 'Please also fix the wording in the body.']]],
    ['read in the middle of a turn', [...handed, ...turn(50, 'The tests run.', { from: 'task', calls: [LOOK, TESTS] }), midTurn(55)].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)), [[61, ORDER]]],
  ]) assertSays(chat(t, rows, { sent }), {}, what);
  // One that never reached it holds nothing back for good: the hand-over is told, and the message named.
  assertSays(chat(t, handed, { sent: [[70, ORDER]] }), { ready: UNREAD(70) }, 'not read for over an hour');
  assertSays(chat(t, handed, { sent: [[20, 'Please also fix the wording in the body.']] }), { ready: UNREAD(20) }, 'words that name no job, not read for over 15 minutes');
  // It read the order over an hour ago and did nothing on it: said once, as what it is.
  assertSays(chat(t, [...handed, ...turn(70, 'I read the findings.', { calls: [LOOK], sent: 76 })], { sent: [[76, ORDER]] }),
    { done: /has not handed over since the order it read at \d{4}-\d\d-\d\dT\d\d:\d\dZ$/ }, 'read over an hour ago and left');
});

test('(#1808 row 412): a question it only answered takes no hand-over back, and an order it handed over after is done', t => {
  assertSays(chat(t, [...turn(120, HANDED), ...turn(50, 'All of them.', { calls: [LOOK], sent: 61 })], { sent: [[61, QUESTION]] }), { ready: AT(READY_HEAD) }, 'a question');
  const again = returnText({ id: 'g1-1-r2', head: OTHER });
  assertSays(chat(t, [...turn(120, HANDED), ...turn(20, again, { sent: 61 })], { sent: [[61, ORDER]], head: OTHER, pushed: 25, checks: 10 }), { ready: AT(OTHER) }, 'an order it handed over after');
});

test('red-first (#1808 row 412): an order that waited while the builder handed over holds the ready line while the work goes on', t => {
  const sent = [[140, ORDER]];
  assertSays(chat(t, [...turn(120, HANDED), ...turn(50, 'The tests run.', { calls: [LOOK, TESTS], sent: 140 })], { sent }), {}, 'read after the hand-over');
  assertSays(chat(t, turn(5, HANDED), { sent: [[12, ORDER]] }), {}, 'not read, handed over 5 minutes ago');
  assertSays(chat(t, turn(20, HANDED), { sent: [[27, ORDER]] }), { ready: UNREAD(27) }, 'still not read after 15 minutes: the hand-over was never told');
  assertSays(chat(t, turn(5, HANDED, { sent: 16 }), { sent: [[16, ORDER]] }), { ready: AT(READY_HEAD) }, 'read before the hand-over');
});

// ---- rows 271 and 278 ----------------------------------------------------------------------------

test('red-first (#1808 row 271): a background job that still runs is work, for an hour from its start; a watch of finished checks is none', t => {
  const named = /^PR #21 at ccccccc: every check finished 40 minutes ago \(all passed\), and its builder Gate 1 .* has not handed over$/;
  assertSays(chat(t, turn(30, 'The tests run.', { calls: [PUSH, TESTS] })), {}, 'its tests run');
  assertSays(chat(t, turn(30, 'Both run.', { calls: [PUSH, WATCH, TESTS] })), {}, 'its tests beside its watch');
  assertSays(chat(t, turn(30, 'CI runs.', { calls: [PUSH, WATCH] })), { done: named }, 'only its watch');
  assertSays(chat(t, turn(55, 'The tests run.', { calls: [PUSH, TESTS] })), { done: named }, 'a job started over an hour ago');
});

test('red-first (#1808 row 278): one turn end never names a pull request twice, ready at an old head and not handed over at a newer one', t => {
  const rows = [...turn(120, HANDED), ...turn(50, 'All of them.', { calls: [LOOK], sent: 61 })];
  assertSays(chat(t, rows, { sent: [[61, QUESTION]], head: OTHER, pushed: 45, checks: 20 }), { ready: AT(READY_HEAD) }, 'someone else pushed after a question');
});

test('(#1808 rows 271 and 384): a log that cannot be read is said to be unread, never taken for silence', t => {
  const fx = chat(t, turn(30, HANDED));
  fs.rmSync(`${fx.dir}/projects/builder-1`, { recursive: true });
  const stop = fx.run(WAITED);
  assert.match(sectionOf(stop, 'Session results not acted on'), /Gate 1: session_id \S+, its turn ended at/);
  assert.match(reads(stop), /could not be read from its own transcript/);
});

// ---- row 179 and the start check -------------------------------------------------------------------

test('red-first (#1808 row 179): after a hand-over the waiter and the turn end name the whole order of steps, in the forms the commands take', { timeout: 30000 }, async t => {
  const fx = chat(t, turn(5, PLAIN, { calls: [PUSH, WATCH] }), { checks: 2 });
  const { text } = await new SessionWaiter({ sessions: waiterOf(fx), settleMs: 20, limitMs: 3000 }).run();
  const steps = [/return --issue <n> --record <return_id> --assignment <its assignment id> --at-head <full head SHA> --controller --session <your writer name>/, /assign --issue <n> --role G2 --assignment <the review's id> --supersede --reason <why> --controller --session <your writer name>/,
    /gate-session --issue <n> --assignment <the review's id> --host claude-code --host-session <its session_id> --controller --session <your writer name>/, /set_session_effort/, /`Job: PR <n> at <full head SHA>`/];
  for (const [where, words] of [['the waiter', text], ['the turn end', sectionOf(fx.run(WAITED), READY)]]) {
    const places = steps.map(step => words.search(step));
    assert.ok(places.every((place, index) => place >= 0 && (index === 0 || place > places[index - 1])), `${where}: ${places.join(', ')}\n${words}`);
  }
  const { parseArgs } = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  // Each command as printed, its blanks filled in, is one the programme script takes.
  const filled = { '<n>': '1', '<return_id>': 'g1-1-r1', '<its assignment id>': 'g1-1-a1', '<full head SHA>': READY_HEAD, "<the review's id>": 'g2-1-a1', '<why>': 'handed-over', '<its session_id>': CHILD(2), '<your writer name>': 'controller-1' };
  const commands = [...text.matchAll(/programme\.cjs"? ([^`]+)`/g)].map(match => match[1].replace(/<[^>]+>/g, blank => filled[blank] ?? blank));
  assert.deepEqual(commands.map(line => line.split(' ')[0]), ['return', 'assign', 'reopen', 'gate-session']);
  for (const line of commands) assert.doesNotThrow(() => parseArgs(line.split(' ')), line);
});

// Each of the 60,000 escaped quotes behind an open one was read again to the end: 20 seconds a read, growing with the
// square of the length, where one pass takes a few milliseconds.
test('a watch with a long run of escaped quotes is read in one pass (#1808 row 271)', t => {
  const command = `gh pr checks 21 --watch; echo "${'\\"'.repeat(60000)}`;
  const fx = chat(t, turn(30, 'It runs.', { calls: [PUSH, { name: 'Bash', input: { command, run_in_background: true } }] }));
  const read = () => { const at = process.cpuUsage(); waiterOf(fx).read({ checks: true }); return process.cpuUsage(at).user / 1000; };
  const [first, second] = [read(), read()];
  assert.ok(Math.min(first, second) < 3000, `${Math.round(first)} and ${Math.round(second)} ms of processor time`);
});

// ---- repair round 1 of PR 2504 -------------------------------------------------------------------

test('red-first (#1808 row 412): every message of a row that holds several is read when that row was read', t => {
  const again = returnText({ id: 'g1-1-r2', head: OTHER });
  const sent = [[60, ORDER], [40, QUESTION]];
  for (const ago of [5, 16]) {
    assertSays(chat(t, [...turn(120, HANDED), ...joined(turn(ago, again, { sent: 60 }), [ORDER, QUESTION])], { sent, head: OTHER, pushed: ago + 2, checks: 2 }), { ready: AT(OTHER) }, `handed over after both, ${ago} minutes ago`);
  }
  assertSays(chat(t, [...turn(120, HANDED), ...joined(turn(45, 'I read both and begin.', { calls: [LOOK], sent: 119 }), [QUESTION, ORDER])], { sent: [[119, QUESTION], [100, ORDER]] }), {}, 'an order behind a question spends the old hand-over');
});

test('red-first (#1808 row 412): a builder that read an order and fell silent is not handed over on the board, and is named once an hour after it', t => {
  const { Chats } = require('../scripts/toolkit-claude-chat-signs.cjs');
  const sign = fx => { const found = new Chats({ env: { ...fx.deps.env, CLAUDE_CONFIG_DIR: fx.dir }, deps: fx.deps }).of({ session: CHILD(1), role: 'G1' }); return found?.stopped?.why ?? (found ? 'seen' : null); };
  const silent = (ago, text) => chat(t, [...turn(400, HANDED), ...turn(ago, 'I start with M1.', { calls: [LOOK], sent: ago + 11 })], { sent: [[ago + 11, text]], pushed: 420, checks: 390 });
  assert.equal(sign(silent(300, ORDER)), 'seen', 'the board can call it idle again');
  assertSays(silent(300, ORDER), { done: /has not handed over since the order it read at \d{4}-\d\d-\d\dT\d\d:\d\dZ$/ }, 'its checks finished before the order');
  assertSays(silent(20, ORDER), {}, 'within the hour');
  const once = silent(300, ORDER);
  assert.match(sectionOf(once.run(WAITED), DONE), /since the order/);
  assert.equal(sectionOf(once.run(WAITED), DONE), '', 'named once');
  assert.equal(sign(silent(300, QUESTION)), 'returned', 'a question it only answered');
  assertSays(silent(300, QUESTION), { ready: AT(READY_HEAD) }, 'a question it only answered');
});

test('red-first (#1808 row 384): a return noted as still to come, or quoted from another chat, is no hand-over', t => {
  for (const [what, text] of [
    ['to come', `return_id: g1-1-r1 (to come)\nhead: ${READY_HEAD}\nTests still run.`],
    ['not yet', `return_id: g1-1-r1 (not yet: M2 is open)\nhead: ${READY_HEAD}`],
    ['a review\'s return', `I read the review:\nreturn_id: g2-1-a1-r1\nhead: ${READY_HEAD}\nNow I fix its two findings.`],
    ['another builder\'s return', `The other builder closed so:\n\`\`\`text\nreturn_id: g1-9-r1\nhead: ${READY_HEAD}\n\`\`\`\nI go on.`],
    ['what it will send', `Row 3 is left. My closing will be:\nreturn_id: g1-1-r1\nat_head: ${READY_HEAD}`],
  ]) assertSays(chat(t, turn(5, text, { calls: [PUSH, WATCH] }), { checks: 2 }), {}, what);
  for (const [what, text] of [
    ['a note on the round', `return_id: g1-1-r1 (same return, new head)\nhead: ${READY_HEAD} (main merged in)`],
    ['a note on its checks', `return_id: g1-1-r1\nhead: ${READY_HEAD} (CI still runs)`],
    ['a label above it', `Done.\n\ntoolkit-return:\nreturn_id: g1-1-r1\nhead: ${READY_HEAD}`],
  ]) assertSays(chat(t, turn(5, text, { calls: [PUSH, WATCH] }), { checks: 2 }), { ready: AT(READY_HEAD) }, what);
});

test('red-first (#1808 row 384): a hand-over given again after a newer job is told once more', t => {
  const sent = [[60, ORDER]];
  const first = turn(120, PLAIN);
  const fx = chat(t, first, { checks: 100 });
  assert.match(sectionOf(fx.run(WAITED), READY), /ready for review/);
  fx.send({ to: 'gate-1', message: ORDER }, { hoursAgo: 1 }).writeTranscript();
  rewrite(fx, [...first, ...turn(20, PLAIN, { calls: [LOOK], sent: 60 })], sent);
  assert.match(sectionOf(fx.run(WAITED), READY), /ready for review/, 'the same id and commit after the job');
  assert.equal(sectionOf(fx.run(WAITED), READY), '', 'once');
  rewrite(fx, [...first, ...turn(20, PLAIN, { calls: [LOOK], sent: 60 }), ...turn(3, PLAIN, { calls: [LOOK], sent: 13 })], sent);
  assert.equal(sectionOf(fx.run(WAITED), READY), '', 'said again with no job between');
});

test('red-first (#1808 row 412): a turn too long to read back to its start is not called ready; the line says it could not tell, and the next look tries again', t => {
  const far = Array.from({ length: 65 }, () => ({ ...FILLER[0], content: 'x'.repeat(1024 * 1024) }));
  const sent = [[150, ORDER]];
  const fx = chat(t, long(turn(20, HANDED), far), { sent });
  const { items, working } = waiterOf(fx).read({ checks: true });
  assert.match(items.map(item => item.text).join('\n'), /^Gate 1: session_id \S+, handed over, but whether it has read your messages could not be told from its log: read its chat, or wait for the next look$/);
  assert.equal(working.length, 1, 'the waiter goes on looking');
  const stop = fx.run(WAITED);
  assert.match(sectionOf(stop, 'Session results not acted on'), /could not be told from its log/);
  assert.equal(sectionOf(stop, READY), '');
  const again = () => /could not be told from its log/.test(sectionOf(fx.run(WAITED), 'Session results not acted on'));
  assert.equal(again(), false, 'not at every turn end');
  fx.deps.nowMs += 15 * 60000;
  assert.equal(again(), true, 'said again after 15 minutes');
  fx.deps.nowMs -= 15 * 60000;
  rewrite(fx, long(turn(20, HANDED)), sent);
  assertSays(fx, { ready: UNREAD(150) }, 'the next look finds the start');
});

test('(#1808 row 412): the look back to the start of a turn ends at its time limit or where the log cannot be read, and runs only for a build about to be called ready', t => {
  const tail = require.resolve('../scripts/toolkit-transcript-tail.cjs');
  const real = require(tail);
  let looks = 0;
  require.cache[tail].exports = { ...real, entriesBack: (...given) => { looks += 1; return real.entriesBack(...given); } };
  t.after(() => { require.cache[tail].exports = real; });
  const looked = (rows, options) => { const fx = chat(t, rows, { checks: 2, ...options }); looks = 0; waiterOf(fx).read({ checks: true }); return looks; };
  const sent = [[150, ORDER]];
  assert.equal(looked(long(turn(5, HANDED)), { sent }), 1, 'handed over, with a message from before the part read');
  assert.equal(looked(long(turn(5, 'The tests run.', { calls: [PUSH, TESTS] })), { sent }), 0, 'at work');
  assert.equal(looked(long(turn(5, HANDED))), 1, 'no message of this chat to ask about, but another chat\'s may wait there');
  assert.equal(looked(long(turn(5, HANDED)), { sent: [...sent, [3, QUESTION]] }), 0, 'held back already');
  assert.equal(looked(turn(5, HANDED), { sent }), 0, 'its whole log is read');

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'long-turn-')), `${builderCli(1)}.jsonl`);
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  fs.writeFileSync(file, long(turn(5, HANDED)).map(row => JSON.stringify(row)).join('\n'));
  const read = sideTurns(file, builderCli(1), -Infinity, Infinity);
  assert.equal(read.back(0), null, 'out of time');
  assert.equal(read.back(Infinity), true, 'the start is found');
  assert.equal(read.from, NOW - 200 * 60000);
  fs.rmSync(file);
  assert.equal(read.back(Infinity), false, 'the log is gone');
});

test('red-first (#1808 row 412): an answer that made a local commit takes the hand-over back, and the line says so', t => {
  const COMMIT = { name: 'Bash', input: { command: 'git -C "C:/a b" commit -am "Close the missed input"' } };
  const answered = calls => chat(t, [...turn(120, HANDED), ...turn(30, 'One more fix.', { calls, sent: 41 })], { sent: [[41, QUESTION]] });
  const fx = answered([LOOK, COMMIT]);
  const told = [waiterOf(fx).read({ checks: true }).items.map(item => item.text).join('\n'), sectionOf(fx.run(WAITED), 'Session results not acted on')];
  for (const line of told) assert.match(line, /Gate 1: session_id \S+, its turn ended at \S+; it may have made a commit after its hand-over, and whether GitHub holds it could not be told: its folder is not known here/);
  assertSays(answered([LOOK, COMMIT]), {}, 'a local commit');
  assertSays(answered([LOOK]), { ready: AT(READY_HEAD) }, 'words only');
});
