'use strict';

// The turn-end owed check on a long controller chat (#1808 row 32, owner decision INT-TK421-1691): a
// transcript past the read window is read from its newest part instead of being skipped, the chat asks the
// owner once whether to wind down and start fresh, and a chat winding down starts nothing new and asks for
// `controller takeover` at its first quiet point. Every test builds its own temp home, checkout,
// transcript, desktop session files and fake GitHub (support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { SESSION, CHILD, NOW, HOUR, iso, fixture, GREEN_RUN, sectionOf } = require('./support/owed-check-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const hook = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));

// A small read window, so a test transcript crosses it without writing hundreds of megabytes.
const WINDOW = 64 * 1024;
const ASK = 'This chat\'s transcript passed the owed check\'s read window';
const STARTED = 'Sessions started after the owner chose to wind down';
const QUIET = 'Wind-down reached a quiet point';
const SLOTS = 'Free build slots (read live from GitHub)';

// Older rows of filler (a long tool result, as a real chat has), `bytes` of them, then the chat's own rows.
const filler = bytes => {
  const row = JSON.stringify({ type: 'progress', sessionId: SESSION, timestamp: iso(NOW - 40 * HOUR), data: 'x'.repeat(4000) });
  return Array.from({ length: Math.ceil(bytes / (row.length + 1)) }, () => row);
};
// Writes the transcript as `older` rows, then more than `window` bytes of filler, then the fixture's rows,
// and reads it with that window.
function overWindow(fx, { older = [], window = WINDOW } = {}) {
  fs.writeFileSync(fx.transcript, [...older.map(row => JSON.stringify(row)), ...filler(window + 4096), ...fx.rows.map(row => JSON.stringify(row))].join('\n') + '\n');
  fx.deps.transcriptWindowBytes = window;
  return fx;
}
// The owner's answer as the controller records it (`toolkit-owed-check-hook.cjs wind-down yes|no`), at `atMs`.
function answer(fx, word, atMs = NOW - 3 * HOUR) {
  const out = [];
  const code = hook.windDownMain([word], { ...fx.deps, nowMs: atMs, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: { write: text => out.push(text) } });
  assert.equal(code, 0, out.join(''));
  return fx;
}
// A side session this chat started, working (a message came after its last turn ended) or idle.
const side = (n, { working }) => ({ sessionId: CHILD(n), isArchived: false, completedTurns: 1, cliSessionId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  lastTurnEdgeAt: NOW - 2 * HOUR, latestUserFrameAt: working ? NOW - HOUR : NOW - 3 * HOUR, createdAt: NOW - 6 * HOUR });
const lines = (result, title) => sectionOf(result, title).split('\n').filter(line => line.startsWith('- '));

test('red-first WD-1 (#1808 row 32): a transcript over the real 256 MB cap is read from its newest part, never skipped', t => {
  // 10 Dec 2026: the controller's 269 MB transcript got "this session's transcript is too large to scan" at every
  // turn end, so its session results and waiting starts went unchecked. Red before: that note, no stop.
  const fx = fixture(t).controller().launch(1, { hoursAgo: 2, brief: 'Assignment: g1-11-a1' });
  fx.net([]);
  fx.desktop();
  const row = `${JSON.stringify({ type: 'progress', sessionId: SESSION, timestamp: iso(NOW - 40 * HOUR), data: 'x'.repeat(1024 * 1024) })}\n`;
  const handle = fs.openSync(fx.transcript, 'w');
  try {
    for (let count = 0; count < 257; count += 1) fs.writeSync(handle, row);
    fs.writeSync(handle, fx.rows.map(entry => JSON.stringify(entry)).join('\n') + '\n');
  } finally { fs.closeSync(handle); }
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK', JSON.stringify(result).slice(0, 2000));
  const reason = result.output.reason;
  assert.doesNotMatch(reason, /too large to scan/);
  assert.match(reason, /Gate launches with no gate-session record \(1\):\n- G1 "Gate 1": session_id /, 'the launch in the newest part is checked');
  assert.ok(lines(result, ASK)[0].startsWith('- this chat\'s transcript is 257 MB; the owed check now reads only its newest 256 MB'), sectionOf(result, ASK));
  assert.match(reason, /Toolkit could not read everything: this session's transcript is past the owed check's read window, so only its newest 256 MB was read; anything older comes from the gate-session records on this computer\./);
});

test('WD-2 (#1808 row 32, INT-TK421-1691): crossing the window asks the owner once whether to wind down, and never again in that chat', t => {
  const fx = fixture(t).controller();
  fx.net([]);
  fx.desktop();
  // Under the window: nothing to ask.
  fx.writeTranscript();
  fx.deps.transcriptWindowBytes = WINDOW;
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
  // Crossing it: one stop with the ask and the two ways to record the owner's answer.
  overWindow(fx);
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  const ask = sectionOf(first, ASK);
  assert.match(ask, /^This chat's transcript passed the owed check's read window \(1\):\n- this chat's transcript is \d+ KB; the owed check now reads only its newest 64 KB, and the gate-session records on this computer for anything older\n/);
  assert.match(ask, /Ask the owner once, in plain words, whether to wind this chat down and hand over to a fresh controller chat; this check never asks again in this chat\. Record their answer: `node "[^"]+toolkit-owed-check-hook\.cjs" wind-down yes` or `node "[^"]+toolkit-owed-check-hook\.cjs" wind-down no`\./);
  // The next turn end does not ask again, nor does a later stop for other work.
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
  fx.launch(2, { hoursAgo: 1, brief: 'Assignment: g1-12-a1' });
  overWindow(fx);
  const later = fx.run();
  assert.equal(later.outcome, 'BLOCK');
  assert.equal(sectionOf(later, ASK), '', later.output.reason);
  assert.match(later.output.reason, /Gate launches with no gate-session record \(1\)/);
  // Another chat (its own session) crossing its window gets its own one ask.
  const other = fixture(t).controller();
  other.net([]);
  other.desktop();
  overWindow(other);
  assert.notEqual(sectionOf(other.run(), ASK), '');
});

test('WD-3 (INT-TK421-1691): the owner\'s no is recorded and nothing more is asked; a bad answer or no session id is refused', t => {
  const fx = fixture(t).controller();
  fx.net([]);
  fx.desktop();
  overWindow(fx);
  answer(fx, 'no');
  // The window note once (no stop), then nothing: no ask, and no handover ask at the quiet point.
  const noted = fx.run();
  assert.equal(noted.outcome, 'NOTE', JSON.stringify(noted));
  assert.match(noted.output.systemMessage, /only its newest 64 KB was read/);
  assert.equal(fx.run().outcome, 'NOTHING_OWED');
  // The command refuses what it cannot record, and records nothing.
  const refused = (args, env) => {
    const out = [];
    const code = hook.windDownMain(args, { ...fx.deps, env, stdout: { write: () => assert.fail('nothing recorded') }, stderr: { write: text => out.push(text) } });
    return { code, text: out.join('') };
  };
  assert.deepEqual(refused(['maybe'], { CLAUDE_CODE_SESSION_ID: SESSION }), { code: 1, text: 'Usage: toolkit-owed-check-hook.cjs wind-down yes|no [--session <session id>]\n' });
  assert.equal(refused(['yes'], {}).code, 1);
  assert.match(refused(['yes'], {}).text, /needs this chat's session id/);
  assert.match(refused(['yes'], { CLAUDE_CODE_SESSION_ID: 'local_00000000-0000-4000-8000-000000000001' }).text, /not the desktop app's local_ one/);
  assert.equal(refused(['yes', '--session'], {}).code, 1, 'a --session with no value');
  assert.equal(refused(['yes', '--force'], {}).code, 1, 'an unknown flag');
  // --session names it when the environment does not.
  const other = fixture(t).controller();
  other.net([]);
  other.desktop();
  overWindow(other);
  const out = [];
  assert.equal(hook.windDownMain(['no', '--session', SESSION], { ...other.deps, env: {}, stdout: { write: text => out.push(text) } }), 0);
  assert.match(out.join(''), /^Recorded the owner's answer: no\. This chat carries on as normal, and the owed check asks nothing more about winding down\.\n$/);
  assert.equal(other.run().outcome, 'NOTE');
});

test('WD-4 (INT-TK421-1691): winding down, the handover ask waits for the first quiet point and comes once', t => {
  const fx = fixture(t).controller();
  fx.net([]);
  // A session this chat started is still working: not quiet.
  fx.desktop({}, [side(100, { working: true })]);
  overWindow(fx);
  answer(fx, 'yes');
  const busy = fx.run();
  assert.equal(sectionOf(busy, QUIET), '', JSON.stringify(busy));
  // A landing in flight (main's required checks running after a merge, with a pull request open): not quiet.
  fx.desktop({}, [side(100, { working: false })]);
  fx.github.mainContexts = [{ ...GREEN_RUN[0], status: 'IN_PROGRESS', conclusion: null, completedAt: null }];
  fx.github.addPr(21, { head: 'a'.repeat(40), contexts: GREEN_RUN, createdAt: iso(NOW - 3 * HOUR) });
  assert.equal(sectionOf(fx.run(), QUIET), '', 'a landing in flight');
  // Quiet: main's checks done and every session idle. One stop with the handover ask, then never again.
  fx.github.mainContexts = GREEN_RUN;
  const quiet = fx.run();
  assert.equal(quiet.outcome, 'BLOCK', JSON.stringify(quiet));
  assert.deepEqual(lines(quiet, QUIET), [`- no landing is in flight and no session this chat started is working (the owner chose to wind down at ${iso(NOW - 3 * HOUR).slice(0, 16)}Z)`]);
  assert.match(sectionOf(quiet, QUIET), /Ask the owner, in one plain line, to type `controller takeover` as their whole message in a new chat; that chat takes over as controller\. This check asks once\./);
  fx.desktop({}, [side(100, { working: true })]);
  fx.run();
  fx.desktop({}, [side(100, { working: false })]);
  assert.equal(sectionOf(fx.run(), QUIET), '', 'asked once, even after the chat was busy again');
});

test('WD-5 (INT-TK421-1691): winding down, a session started after the owner\'s yes is listed and free build slots are not named', t => {
  const PICKS = [{ issue: 6, pr: null }, { issue: 9, pr: null }];
  const setup = () => {
    const fx = fixture(t).controller();
    fx.lanes = { in_use: 0, picks: PICKS, chores: { items: [], count: 0 }, held: [], builds: [] };
    fx.net([]);
    fx.deps.liveLanes = () => 'uncapped';
    fx.github.mainContexts = GREEN_RUN;
    // One gate before the owner's answer (3 hours ago), one after it.
    fx.launch(1, { hoursAgo: 5, brief: 'Assignment: g1-11-a1' }).launch(2, { hoursAgo: 1, brief: 'Assignment: g1-12-a1' });
    fx.desktop();
    return overWindow(fx);
  };
  // Control: not winding down, the free build slots are named.
  const control = setup();
  answer(control, 'no');
  const named = control.run();
  assert.notEqual(sectionOf(named, SLOTS), '', named.output?.reason);
  assert.equal(sectionOf(named, STARTED), '');
  const fx = setup();
  answer(fx, 'yes');
  const result = fx.run();
  assert.equal(result.outcome, 'BLOCK');
  assert.deepEqual(lines(result, STARTED), [`- "Gate 2" (session_id ${CHILD(2)}) started at ${iso(NOW - HOUR).slice(0, 16)}Z, after the owner chose to wind down`]);
  assert.match(sectionOf(result, STARTED), /The owner chose to wind this chat down: start no new gate or session here\./);
  assert.equal(sectionOf(result, SLOTS), '', 'no new work is named while winding down');
});
