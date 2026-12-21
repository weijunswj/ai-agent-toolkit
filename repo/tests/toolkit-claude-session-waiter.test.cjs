'use strict';

// The waiter that wakes a quiet controller chat (#1808; repo/scripts/toolkit-claude-session-waiter.cjs). On 7, 8 and
// 17 December 2026 builders came back ready while another session still worked, so the app left the controller's
// chat quiet for hours. Each test runs the real owed check and the real waiter over a temp home, checkout,
// transcripts and session files, with the system's own file-change events; only the two waiting times are shorter.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { SessionWaiter, StartedSessions, main } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { SESSION, SELF, CHILD, NOW, HOUR, PUSH, READY_HEAD, SAVE, fixture, builderCli, builderDoc, readyTurn, returnText, sectionOf, turnRows, writeSide } = require('./support/owed-check-fixture.cjs');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'toolkit-claude-session-waiter.cjs');
const ASKS = 'Sessions still at work, with nothing set to wake this chat when one returns';
const MINUTE = 60000;
const gate = n => ({ spawnedFrom: { sessionId: SELF, title: `Gate ${n}` } });
const working = { lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - HOUR };
const running = command => [{ id: 'b1', type: 'shell', status: 'running', description: 'Wait for sessions', command }];

// A controller chat with two builders at work, its last turn end behind it, and the waiter it starts.
function controller(t, { builders = [1, 2], role = 'G1' } = {}) {
  const fx = fixture(t).controller().net([]);
  for (const n of builders) fx.launch(n, { gate: role, brief: `Assignment: g1-${n}-a1`, hoursAgo: 4 }).record(n, `g1-${n}-a1`, { issue: n });
  fx.writeTranscript();
  const docs = new Map(builders.map(n => [n, builderDoc(n, { ...gate(n), ...working })]));
  fx.desktop({}, [...docs.values()]);
  for (const n of builders) writeSide(fx, turnRows({ from: 'brief', cli: builderCli(n), endedAt: NOW - 3 * HOUR }), { cli: builderCli(n), folder: `builder-${n}` });
  const env = { ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir };
  const started = new StartedSessions({ env, cwd: fx.work, deps: fx.deps });
  const live = [];
  t.after(() => { for (const close of live) close(); });
  return Object.assign(fx, {
    env, started,
    // A builder ends its turn: its transcript first, then the app's session file, as the app writes them.
    returns(n, text = returnText({ id: `g1-${n}-r1`, head: READY_HEAD }), endedAt = NOW - MINUTE) { return fx.returnsRows(n, readyTurn({ n, text, endedAt }), endedAt); },
    returnsRows(n, rows, endedAt = NOW - MINUTE) {
      writeSide(fx, rows, { cli: builderCli(n), folder: `builder-${n}` });
      fs.writeFileSync(path.join(fx.sessions, `${CHILD(n)}.json`), JSON.stringify({ ...docs.get(n), lastTurnEdgeAt: endedAt }));
      return fx;
    },
    // Runs the waiter; `ended` is its result so far. Its watchers are closed when the test ends.
    wait(options = {}) {
      const state = { ended: null };
      const watch = options.watch || ((folder, changed) => { const watcher = fs.watch(folder, changed); live.push(() => watcher.close()); return watcher; });
      const waiter = new SessionWaiter({ sessions: started, settleMs: 150, limitMs: HOUR, ...options, watch });
      state.done = waiter.run().then(result => { state.ended = result; return result; });
      return state;
    },
  });
}
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

test('red-first (#1808): a builder that turns ready while the controller is quiet and another still works wakes it', { timeout: 30000 }, async t => {
  const fx = controller(t);
  const stop = fx.run();
  assert.match(sectionOf(stop, ASKS), /2 at work: Gate 1; Gate 2\n.*run_in_background true.*toolkit-claude-session-waiter\.cjs"/s);
  const waiter = fx.wait();
  await pause(400);
  assert.equal(waiter.ended, null, 'nothing returned yet');
  fx.returns(1);
  const { outcome, text } = await waiter.done;
  assert.equal(outcome, 'RETURNED');
  assert.match(text, /^Toolkit session waiter: work came back here\.\n- PR #21 \(#1\) is ready for review at ccccccc; its review has not started\nAct on each now/);
  assert.match(text, /Still at work: Gate 2\. Start the waiter now/);
  // The turn it opens lists the same work until it is acted on, and then asks for the waiter again.
  assert.match(sectionOf(fx.run(), 'Ready for the next gate'), /PR #21/);
});

test('red-first (#1808): a return between the last turn end and the start of watching is not missed', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  fx.returns(1);
  assert.equal((await fx.wait().done).outcome, 'RETURNED');
});

test('red-first (#1808): two returns close together arrive as one, and what the chat was told already wakes nobody', { timeout: 30000 }, async t => {
  const fx = controller(t, { builders: [1, 2, 3] });
  fx.run();
  const first = fx.wait({ settleMs: 1500 });
  fx.returns(1);
  await pause(300);
  fx.returns(2);
  const { text } = await first.done;
  assert.match(text, /PR #21 [^\n]*\n- PR #22 /);
  assert.match(text, /Still at work: Gate 3\./);
  fx.run();
  const second = fx.wait();
  fx.returns(1);
  await pause(800);
  assert.equal(second.ended, null, 'both were listed at the turn end in between');
  fx.returns(3);
  assert.match((await second.done).text, /PR #23 /);
});

test('red-first (#1808): the waiter started again in the turn a return opened does not report that return a second time', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  fx.returns(1);
  assert.match((await fx.wait().done).text, /PR #21 /);
  // The controller starts it again before that turn ends, so no turn end has noted PR #21 yet.
  const again = fx.wait();
  await pause(800);
  assert.equal(again.ended, null);
  fx.returns(2);
  const { text } = await again.done;
  assert.match(text, /PR #22 /);
  assert.doesNotMatch(text, /PR #21 /);
});

// Task 1030 row 136, from the builder of PR 2218 (20 Dec 2026): it closed with READY_FOR_G2 in plain words, and three
// background calls the app had refused hours before read as jobs still running, so it was called paused 2 hours later.
const CLOSING = `READY_FOR_G2: [PR 21](https://github.com/toolkit-test-fixture/owed/pull/21) at \`${READY_HEAD}\`, CI green.`;
const READS = { name: 'Bash', input: { command: 'gh pr checks 21' } };
const BACKGROUND = { name: 'Bash', input: { command: 'node .tmp/fetch-steps.cjs', run_in_background: true } };
// The session's earlier turn: a push and a background job that still runs, or (`refused`) one the app never started.
function pushed({ refused = false } = {}) {
  const rows = turnRows({ from: 'message', calls: [PUSH, BACKGROUND], cli: builderCli(1), endedAt: NOW - 2 * HOUR, tag: 'early' });
  const result = rows.flatMap(row => row.message.content).find(part => part.tool_use_id === 'early_1');
  Object.assign(result, refused ? { is_error: true, content: 'PreToolUse:Bash hook error: Toolkit: this command is refused.' } : { content: 'Command running in background with ID: b1.' });
  return rows;
}
// The turn it closes with `text`.
function closes(text, { from = 'message', calls = [SAVE], endedAt = NOW - MINUTE } = {}) {
  const rows = turnRows({ from, calls, cli: builderCli(1), endedAt, tag: `late_${endedAt}` });
  rows.at(-1).message.content[0].text = text;
  return rows;
}

for (const [name, rows, role] of [
  ['a builder whose only open background call was refused by the app', [...pushed({ refused: true }), ...closes('The rows are built and pull request 21 is at its final head.')]],
  ['a builder that hands over in plain words beside a running job', [...pushed(), ...closes(CLOSING)]],
  ['a builder that hands over after only reading CI, woken by its own job', [...pushed(), ...closes(CLOSING, { from: 'task', calls: [READS] })]],
  ['a review that gives its verdict after only reading, beside a running job', [...pushed(), ...closes(`PASS at ${READY_HEAD}.`, { from: 'task', calls: [READS] })], 'G2'],
  ['a review that says in words that it passes, beside a running job', [...pushed(), ...closes('PR 21 passes its round 2 review on head ccccccc, with no new findings.')], 'G2'],
]) {
  test(`red-first (#1030 row 136): ${name} is reported at once, never as paused`, { timeout: 30000 }, async t => {
    const fx = controller(t, { role });
    fx.run();
    const waiter = fx.wait({ limitMs: 8000 });
    fx.returnsRows(1, rows);
    const { outcome, text } = await waiter.done;
    assert.equal(outcome, 'RETURNED');
    assert.match(text, /\n- Gate 1: session_id \S+, its turn ended at 2026-11-23T11:59Z\n/);
  });
}

// PR 2229 G2 M1: a review's progress line with "pass" or "fail" in lower case read as its verdict, so the controller was
// told a review still at work had come back and it dropped from "Still at work". The review lines are real progress
// lines of reviews still at work (20 Dec 2026); the builder line reads READY_FOR_G2 and a commit but still waits.
for (const [text, role] of [
  ['Head tests pass; the red-first run is still going in the background.', 'G2'],
  ['`hostile-inputs` really ran: 7 of 7 pass, none skipped. Still running.', 'G2'],
  ['Waiting for CI to pass before I post the verdict.', 'G2'],
  ["Red-first: 33 of 270 fail on main's code; the rest of the run goes on.", 'G2'],
  [`READY_FOR_G2: waiting on CI at ${READY_HEAD.slice(0, 7)} before I hand over.`, 'G1'],
]) {
  test(`red-first (PR 2229 G2 M1): a ${role} still at work beside its own job is no return: ${text}`, { timeout: 30000 }, async t => {
    const fx = controller(t, { role });
    fx.run();
    // The look at the time limit reads every return too, so a short limit decides nothing by timing.
    const waiter = fx.wait({ limitMs: 2000 });
    fx.returnsRows(1, [...pushed(), ...closes(text)]);
    const { text: said } = await waiter.done;
    assert.doesNotMatch(said, /Gate 1: session_id \S+, its turn ended at/);
    assert.match(said, /Still at work: Gate 1; Gate 2\./);
  });
}

test('(#1030 row 136): a promise to hand over, and the same hand-over said again, are no return while a job runs', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  const waiter = fx.wait({ limitMs: 8000 });
  fx.returnsRows(1, [...pushed(), ...closes(`CI runs on ${READY_HEAD}. I will send READY_FOR_G2 once it is green.`)]);
  await pause(800);
  assert.equal(waiter.ended, null, 'a promise is a pause');
  fx.returnsRows(1, [...pushed(), ...closes(CLOSING)], NOW - MINUTE + 1);
  assert.equal((await waiter.done).outcome, 'RETURNED');
  // The controller acts on it; then the builder's own job ends and it says the same again.
  fx.send({ to: 'gate-1' }, { hoursAgo: 30 / 3600 }).writeTranscript();
  const again = fx.wait({ limitMs: 8000 });
  fx.returnsRows(1, [...pushed(), ...closes(CLOSING), ...closes(CLOSING, { from: 'task', calls: [READS], endedAt: NOW })], NOW);
  await pause(800);
  assert.equal(again.ended, null, 'the same hand-over again');
});

test('red-first (#1808): an older waiter ends without a return, and the newer one goes on', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  const older = fx.wait();
  const newer = fx.wait();
  assert.deepEqual(await older.done, { outcome: 'REPLACED', text: 'Toolkit session waiter: a newer waiter of this chat took over. Nothing to do.' });
  fx.returns(2);
  assert.equal((await newer.done).outcome, 'RETURNED');
});

test('red-first (PR 2172 G2 L1): the first read that meets a busy file is tried again, and a waiter that cannot read says to start it once more', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  fx.returns(1);
  const busy = Object.assign(new Error('busy'), { code: 'EBUSY' });
  const sessions = fails => ({ claim: fx.started.claim, folders: fx.started.folders, returned: () => false, read() { if (fails-- > 0) throw busy; return fx.started.read(); } });
  const { outcome, text } = await fx.wait({ sessions: sessions(1) }).done;
  assert.equal(outcome, 'RETURNED', text);
  assert.match(text, /PR #21 /);
  const refused = await fx.wait({ sessions: sessions(Infinity) }).done;
  assert.equal(refused.outcome, 'FAILED');
  assert.match(refused.text, /\(EBUSY\).*Check them with the app's session list now\. Start the waiter now, .*If it fails again, file the fault\./);
});

test('red-first (#1808): a waiter that cannot watch or read says so at once, and one at its time limit too', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  const full = Object.assign(new Error('no more watches'), { code: 'ENOSPC' });
  const refused = await fx.wait({ watch: () => { throw full; } }).done;
  assert.equal(refused.outcome, 'FAILED');
  assert.match(refused.text, /it could not watch the sessions this chat started \(ENOSPC\), so nothing wakes this chat/);
  const watchers = [];
  const later = fx.wait({ watch: () => { const watcher = Object.assign(new EventEmitter(), { close() {} }); watchers.push(watcher); return watcher; } });
  watchers.at(-1).emit('error', full);
  assert.equal((await later.done).outcome, 'FAILED', 'a watch that breaks later');
  const limit = await fx.wait({ limitMs: 2 * MINUTE / 1000 }).done;
  assert.equal(limit.outcome, 'LIMIT');
  assert.match(limit.text, /its time limit passed.*Still at work: Gate 1; Gate 2\. Check that each still runs\. Start the waiter now/);
  fs.writeFileSync(path.join(fx.sessions, `${SELF}.json`), 'damaged');
  assert.match((await fx.wait().done).text, /not in the format this check knows/);
});

// Seen on 17 December 2026: the app's file said a builder's turn had ended while the same turn went on for another
// half hour, and the list named it as a result.
test('red-first (#1808): a turn the app marked as ended that still writes to its transcript is at work, and wakes nobody', { timeout: 30000 }, async t => {
  const fx = controller(t);
  fx.run();
  const waiter = fx.wait();
  const rows = readyTurn({ n: 1, text: 'Reading on.', endedAt: NOW - 30 * MINUTE });
  rows.push({ ...rows.find(row => row.type === 'assistant'), timestamp: new Date(NOW - MINUTE).toISOString() });
  writeSide(fx, rows, { cli: builderCli(1), folder: 'builder-1' });
  fs.writeFileSync(path.join(fx.sessions, `${CHILD(1)}.json`), JSON.stringify({ ...builderDoc(1, gate(1)), lastTurnEdgeAt: NOW - 30 * MINUTE }));
  await pause(800);
  assert.equal(waiter.ended, null);
  const stop = fx.run();
  assert.equal(sectionOf(stop, 'Session results not acted on'), '');
  assert.equal(stop.outcome, 'SHOWN', 'both are still at work, as the last turn end was told');
  // The same once the turn wrote so much that its marked end is no longer in the part of the transcript read.
  writeSide(fx, [rows.at(-1)], { cli: builderCli(1), folder: 'builder-1' });
  assert.equal(sectionOf(fx.run(), 'Session results not acted on'), '');
  // Silent for 2 hours, it is listed to be checked.
  fx.deps.nowMs = NOW + 2 * HOUR;
  assert.match(sectionOf(fx.run(), 'Session results not acted on'), /Gate 1: .* paused for 2 hours/);
  fx.deps.nowMs = NOW;
  fx.returns(1);
  assert.match((await waiter.done).text, /PR #21 /);
});

test('red-first (#1808): a file the app is writing at the moment of the read is read once more, never missed or called a fault', { timeout: 30000 }, async t => {
  for (const name of [SELF, CHILD(1)]) {
    const fx = controller(t);
    fx.run();
    fx.returns(1);
    const file = path.join(fx.sessions, `${name}.json`);
    const whole = fs.readFileSync(file, 'utf8');
    let reads = 0;
    // The read at the start sees the return; the one after it has settled meets a half-written file.
    const read = () => {
      reads += 1;
      if (reads === 2) fs.writeFileSync(file, whole.slice(0, 20));
      try { return fx.started.read(); } finally { if (reads === 2) fs.writeFileSync(file, whole); }
    };
    const waiter = fx.wait({ sessions: { claim: fx.started.claim, folders: fx.started.folders, returned: () => false, read } });
    assert.match((await waiter.done).text, /PR #21 /, name);
    assert.equal(reads, 3, name);
  }
});

// A waiter lives on when the app that started it is closed, so none may run without an end.
test('red-first (#1808): a waiter with nothing left at work ends at its time limit too', { timeout: 30000 }, async t => {
  const fx = controller(t, { builders: [1] });
  fx.returns(1);
  assert.equal(sectionOf(fx.run(), ASKS), '', 'it is not asked for either');
  assert.deepEqual(await fx.wait({ limitMs: 100 }).done, { outcome: 'LIMIT', text: 'Toolkit session waiter: no session this chat started is at work any more. Nothing to do.' });
});

test('red-first (#1808): the turn end asks for the waiter only while one is needed and none runs', t => {
  const fx = controller(t);
  assert.equal(sectionOf(fx.run({ background_tasks: running(`node "${SCRIPT}"`) }), ASKS), '', 'one runs');
  assert.match(sectionOf(fx.run({ background_tasks: running('gh pr checks 5 --watch') }), ASKS), /2 at work/, 'another command is none');
  assert.equal(fx.run({ stop_hook_active: true, background_tasks: running(`node "${SCRIPT}"`) }).outcome, 'ALREADY_BLOCKED');
  assert.match(sectionOf(fx.run({ background_tasks: [] }), ASKS), /2 at work/, 'it ended: asked again');
  assert.equal(fx.run({ background_tasks: [] }).outcome, 'SHOWN', 'but not at every turn end');
  // A builder whose turn ended while its own CI watch runs is at work; one that returned with a job left over is not.
  const watch = { name: 'Bash', input: { command: 'gh pr checks 21 --watch', run_in_background: true } };
  const alone = text => {
    const one = controller(t, { builders: [1] });
    writeSide(one, readyTurn({ n: 1, text, endedAt: NOW - MINUTE, calls: [watch] }), { cli: builderCli(1), folder: 'builder-1' });
    one.desktop({}, [builderDoc(1, { ...gate(1), lastTurnEdgeAt: NOW - MINUTE })]);
    return sectionOf(one.run(), ASKS);
  };
  assert.match(alone('Waiting for CI.'), /1 at work: Gate 1/);
  assert.equal(alone(returnText()), '');
});

test('red-first (#1808): turn ends close together ask for one waiter, and one that ended with a session still at work is asked for again', { timeout: 30000 }, async t => {
  const fx = controller(t);
  assert.match(sectionOf(fx.run(), ASKS), /2 at work/);
  assert.equal(sectionOf(fx.run(), ASKS), '', 'the next turn end, before it was started, asks for no second one');
  const waiter = fx.wait();
  const ours = { background_tasks: running(`node "${SCRIPT}"`) };
  fx.returns(1);
  // A turn end before it has settled: what is at work changed, and the running waiter covers that too.
  assert.equal(sectionOf(fx.run(ours), ASKS), '');
  assert.equal(waiter.ended, null);
  fx.returns(1, returnText({ id: 'g1-1-r2', head: 'd'.repeat(40) }), NOW - MINUTE / 2);
  assert.match((await waiter.done).text, /Still at work: Gate 2\./);
  assert.match(sectionOf(fx.run({ background_tasks: [{ ...ours.background_tasks[0], status: 'completed' }] }), ASKS), /1 at work: Gate 2/);
});

test('#1808: the program itself ends at once, and says why, when it cannot serve the chat', async t => {
  const fx = controller(t);
  const run = spawnSync(process.execPath, [SCRIPT], { cwd: fx.work, encoding: 'utf8', timeout: 60000, windowsHide: true,
    env: { ...process.env, USERPROFILE: fx.home, HOME: fx.home, LOCALAPPDATA: path.join(fx.dir, 'none'), CLAUDE_CONFIG_DIR: fx.dir, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CODE_HOST_SESSION_ID: SELF } });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /^Toolkit session waiter: it could not watch .*no session files here/);
  // No turn end has run, so nothing says what this chat was told: it must not wake it for old work.
  let said = '';
  assert.equal(await main({ env: fx.env, cwd: fx.work, deps: fx.deps, stdout: { write: text => { said += text; } } }), 1);
  assert.match(said, /what this chat was already told could not be read/);
});
