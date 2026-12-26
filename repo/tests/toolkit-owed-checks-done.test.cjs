'use strict';

// A build left waiting on checks that finished (#1808 row 258; repo/scripts/toolkit-owed-checks-done.cjs). On 20 December
// 2026 builders waited on a background watch of their checks that had ended with nobody told, so green pull requests sat
// for hours as "still at work". Each test runs the real owed check, or the real waiter, over a temp home, transcripts and
// session files; GitHub is the fake the landing reads use.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const { finishOf } = require('../scripts/toolkit-owed-checks-done.cjs');
const { SessionWaiter, StartedSessions } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { CHILD, GREEN_RUN, HOUR, NOW, READY_HEAD, SELF, SESSION, WAITED, builderCli, builderDoc, fixture, iso, readyTurn, reads, returnText, sectionOf, writeSide } = require('./support/owed-check-fixture.cjs');

const MINUTE = 60000;
const DONE = 'Builds whose checks finished with no hand-over (read live from GitHub)';
const ASKS = 'Sessions still at work, with nothing set to wake this chat when one returns';
const WATCH = { name: 'Bash', input: { command: 'gh pr checks 21 --watch', run_in_background: true } };
const check = (extra = {}) => ({ ...GREEN_RUN[0], ...extra });
const finishedAt = minutes => [check({ completedAt: iso(NOW - minutes * MINUTE) })];
const RUNNING = check({ name: 'slow', databaseId: 2, status: 'IN_PROGRESS', conclusion: null, completedAt: null });

// A controller chat and its builder, whose turn ended `quiet` minutes ago with `text` beside its own watch of the checks
// of pull request 21, pushed 3 hours ago.
function build(t, { contexts = finishedAt(40), quiet = 50, text = 'CI is running; I hand over once it is green.', gate = 'G1', pr = {}, doc = {} } = {}) {
  const fx = fixture(t).controller().net([]);
  fx.launch(1, { gate, brief: 'Assignment: g1-1-a1', hoursAgo: 4 }).record(1, 'g1-1-a1', { issue: 1 }).writeTranscript();
  const turn = (at, said = text) => writeSide(fx, readyTurn({ n: 1, text: said, endedAt: at, calls: [WATCH] }), { cli: builderCli(1), folder: 'builder-1' })
    .desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: at, latestUserFrameAt: at - 10 * MINUTE, ...doc })]);
  fx.github.addPr(21, { head: READY_HEAD, contexts, createdAt: iso(NOW - 3 * HOUR), ...pr });
  return Object.assign(turn(NOW - quiet * MINUTE), { turn });
}

test('red-first (#1808 row 258): a build whose checks finished 15 minutes ago with no hand-over is named once by the turn end', t => {
  const fx = build(t);
  const stop = fx.run(WAITED);
  assert.match(sectionOf(stop, DONE), /PR #21 at ccccccc: every check finished 40 minutes ago \(all passed\), and its builder Gate 1 \(session_id \S+\) has not handed over/);
  assert.equal(sectionOf(fx.run(WAITED), DONE), '', 'told once');
  // New checks at a new head are a new spell.
  Object.assign(fx.github.prs.get(21), { head: 'd'.repeat(40), rollupOid: 'd'.repeat(40), contexts: [check({ conclusion: 'FAILURE', completedAt: iso(NOW - 20 * MINUTE) })] });
  assert.match(sectionOf(fx.run(WAITED), DONE), /PR #21 at ddddddd: every check finished 20 minutes ago \(not all passed\)/);
});

for (const [name, options] of [
  ['whose checks finished 14 minutes ago', { contexts: finishedAt(14) }],
  ['with a check still running', { contexts: [...finishedAt(40), RUNNING] }],
  ['with a red check and one still running', { contexts: [check({ conclusion: 'FAILURE', completedAt: iso(NOW - 40 * MINUTE) }), RUNNING] }],
  ['with no check at all', { contexts: [] }],
  ['that worked 14 minutes ago', { quiet: 14 }],
  ['that handed over', { text: returnText() }],
  ['whose pull request is closed on GitHub', { pr: { state: 'CLOSED' } }],
  ['that is a review, not a build', { gate: 'G2' }],
  ['whose head is a save that asked for no checks, another app\'s passed', { pr: { message: 'Save my work so far [skip ci]' } }],
]) {
  test(`(#1808 row 258): a session ${name} is not named`, t => assert.equal(sectionOf(build(t, options).run(WAITED), DONE), ''));
}

// PR 2305 G2 M1: a turn a background notice opens is stamped as it starts, in the same field as a turn's end, and leaves the last
// message's time as it was. So a builder at work on red checks was called one that no longer answers.
const NOTICE = { type: 'user', origin: { kind: 'task-notification', producer: 'p', runId: 'r' }, message: { role: 'user', content: 'The watch ended.' } };
const at = minutes => ({ sessionId: builderCli(1), timestamp: iso(NOW - minutes * MINUTE) });
const says = (minutes, text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...at(minutes) });
const runs = (minutes, back = null, command = 'node --test repo/tests/x.test.cjs') => [
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `run_${minutes}`, name: 'Bash', input: { command } }] }, ...at(minutes) },
  ...(back === null ? [] : [{ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `run_${minutes}`, content: 'ok' }] }, ...at(back) }])];
// The builder of `build`, whose watch's notice opened a turn 38 minutes ago with `rows` in it so far.
function woken(t, rows) {
  const fx = build(t, { doc: { lastTurnEdgeAt: NOW - 38 * MINUTE, latestUserFrameAt: NOW - 3 * HOUR } });
  const before = readyTurn({ n: 1, text: 'CI is running.', endedAt: NOW - 50 * MINUTE, calls: [WATCH] });
  writeSide(fx, [...before, { ...NOTICE, ...at(38) }, ...rows], { cli: builderCli(1), folder: 'builder-1' });
  return sectionOf(fx.run(WAITED), DONE);
}
test('red-first (#1808 row 258): a builder in the middle of its turn, or that just handed over, is not named', t => {
  assert.equal(woken(t, [...runs(30, 29), ...runs(3, 1)]), '', 'at work, its last row a minute old');
  assert.equal(woken(t, [...runs(30, 29), says(20, returnText())]), '', 'handed over, its turn not yet marked as ended');
  assert.equal(woken(t, runs(30)), '', 'in one command for half an hour');
  assert.match(woken(t, [...runs(30, 29), says(28, 'Looking into it.')]), /PR #21/, 'control: it stopped 28 minutes ago with no hand-over');
});
test('(#1808 row 258): a call with no result for over an hour is no work', t => {
  const fx = build(t, { contexts: finishedAt(90), doc: { lastTurnEdgeAt: NOW - 80 * MINUTE, latestUserFrameAt: NOW - 3 * HOUR } });
  writeSide(fx, [{ ...NOTICE, ...at(80) }, ...runs(70)], { cli: builderCli(1), folder: 'builder-1' });
  assert.match(sectionOf(fx.run(WAITED), DONE), /PR #21/);
});

test('(#1808 row 258): a message to the builder after its checks finished answers it, one before them does not', t => {
  const fx = build(t);
  fx.send({ to: 'gate-1' }, { hoursAgo: 0.5 }).writeTranscript();
  assert.equal(sectionOf(fx.run(WAITED), DONE), '');
  const before = build(t);
  before.send({ to: 'gate-1' }, { hoursAgo: 1 }).writeTranscript();
  assert.match(sectionOf(before.run(WAITED), DONE), /PR #21/);
});

test('(#1808 row 258): GitHub is asked only while a build waits, and a refused read is said, never passed over', t => {
  const asked = fx => fx.github.calls.filter(call => /\bbuildChecks\b/.test(call.body?.query || '')).length;
  const idle = build(t, { text: returnText() });
  idle.run(WAITED);
  assert.equal(asked(idle), 0);
  const fx = build(t);
  fx.github.buildChecksRefused = true;
  const stop = fx.run(WAITED);
  assert.equal(asked(fx) > 0, true);
  assert.equal(sectionOf(stop, DONE), '');
  assert.match(reads(stop), /whether the checks of the builds still open have finished/);
});

test('red-first (#1808 row 258): the waiter wakes the controller when the checks have been finished for 15 minutes', { timeout: 30000 }, async t => {
  const fx = build(t, { contexts: [RUNNING] });
  // The controller's turn end asks for the waiter while the checks run, and says nothing is due.
  const stop = fx.run();
  assert.equal(sectionOf(stop, DONE), '');
  assert.match(sectionOf(stop, ASKS), /1 \S.*: Gate 1/);
  const sessions = new StartedSessions({ env: { ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir }, cwd: fx.work, deps: fx.deps });
  const watchers = [];
  t.after(() => watchers.forEach(watcher => watcher.close()));
  const wait = () => {
    const state = { ended: null };
    const watch = (folder, changed) => { const watcher = fs.watch(folder, changed); watchers.push(watcher); return watcher; };
    state.done = new SessionWaiter({ sessions, watch, settleMs: 100, limitMs: HOUR, checksMs: 100 }).run().then(result => { state.ended = result; return result; });
    return state;
  };
  const waiter = wait();
  await new Promise(resolve => { setTimeout(resolve, 800); });
  assert.equal(waiter.ended, null, 'a check still runs');
  fx.github.prs.get(21).contexts = finishedAt(16);
  const { outcome, text } = await waiter.done;
  assert.equal(outcome, 'RETURNED');
  assert.match(text, /\n- PR #21 at ccccccc: every check finished 16 minutes ago \(all passed\), and its builder Gate 1 [^\n]*\nRead each builder's chat now and send it on/);
  // Started again in the turn it opened, it does not wake the chat for the same finish.
  const again = wait();
  await new Promise(resolve => { setTimeout(resolve, 800); });
  assert.equal(again.ended, null);
  fx.github.buildChecksRefused = true;
  await new Promise(resolve => { setTimeout(resolve, 400); });
  assert.equal(again.ended, null, 'a refused read is tried again at the next one');
  // New checks finished at a new head end it.
  Object.assign(fx.github, { buildChecksRefused: false });
  Object.assign(fx.github.prs.get(21), { head: 'd'.repeat(40), rollupOid: 'd'.repeat(40), contexts: finishedAt(17) });
  assert.match((await again.done).text, /PR #21 at ddddddd: every check finished 17 minutes ago/);
});

test('(#1808 row 258): the finish of a head is the newest of its checks, commit statuses included', () => {
  const pull = (state, nodes, extra = {}) => ({ state: 'OPEN', headRefOid: 'a', commits: { nodes: [{ commit: { oid: 'a', committedDate: iso(NOW), statusCheckRollup: { state, contexts: { nodes } } } }] }, ...extra });
  const run = minutes => ({ __typename: 'CheckRun', completedAt: iso(NOW - minutes * MINUTE) });
  const status = (state, minutes) => ({ __typename: 'StatusContext', state, createdAt: iso(NOW - minutes * MINUTE) });
  assert.equal(finishOf(pull('SUCCESS', [run(9), status('SUCCESS', 3), run(5)])).at, NOW - 3 * MINUTE);
  assert.equal(finishOf(pull('FAILURE', [run(9), status('PENDING', 3)])).running, true);
  assert.equal(finishOf(pull('SUCCESS', [run(9)], { headRefOid: 'b' })), null, 'the checks of an older head');
  assert.equal(finishOf(null), null);
});
