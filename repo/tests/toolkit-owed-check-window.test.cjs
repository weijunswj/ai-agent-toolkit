'use strict';

// The turn-end owed check on a long controller chat (#1808 row 32, #1546 row 258): a transcript past the read window is read
// from its newest part instead of being skipped, and the chat gets one line: `controller takeover` in a new chat works at any
// time. Nothing is asked and no start is held back. Every test builds its own temp home, checkout, transcript, desktop
// session files and fake GitHub (support/owed-check-fixture.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { SESSION, NOW, HOUR, iso, fixture, GREEN_RUN, sectionOf } = require('./support/owed-check-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const hook = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));

// A small read window, so a test transcript crosses it without writing hundreds of megabytes.
const WINDOW = 64 * 1024;
const READS = 'Reads that did not finish';
const SLOTS = 'Free lanes to fill (read live from GitHub)';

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
  assert.match(reason, /Reads that did not finish \(\d\):\n- this session's transcript is past the owed check's read window, so only its newest 256 MB was read; anything older comes from the gate-session records on this computer\. Check this chat's gate launches with [^\n]+; `controller takeover`, typed in a new chat, works at any time\n/);
});

test('red-first WD-2 (#1546 row 258): a chat past the window gets the one line, no question, and every start is still named', t => {
  const fx = fixture(t).controller();
  fx.lanes = { in_use: 0, picks: [{ issue: 6, pr: null }], chores: { items: [], count: 0 }, held: [], builds: [] };
  fx.deps.liveLanes = () => 9;
  fx.github.mainContexts = GREEN_RUN;
  fx.agentUats = [{ issue: 34, at_head: 'c'.repeat(40), pr: 22 }];
  fx.net([{ id: 'aaaaaaaaaaaa', code: 'AGENT_UAT_UNSTARTED', issue: 34, state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  fx.desktop();
  overWindow(fx);
  // An answer an older Toolkit kept on this computer holds nothing back.
  hook.chatMemory(SESSION, { home: fx.home }).write({ keys: [], wind_down: { asked_at: NOW - 4 * HOUR, answer: 'yes', answered_at: NOW - 3 * HOUR, takeover_at: null } });
  const first = fx.run();
  assert.equal(first.outcome, 'BLOCK', JSON.stringify(first));
  assert.match(sectionOf(first, READS), /only its newest 64 KB was read[^\n]+`controller takeover`, typed in a new chat, works at any time\n/);
  assert.equal(first.output.reason.split('controller takeover').length, 2, 'one line');
  assert.doesNotMatch(first.output.reason, /wind(?:ing)? (?:this chat )?down/i);
  assert.notEqual(sectionOf(first, SLOTS), '', first.output.reason);
  assert.notEqual(sectionOf(first, 'Landed tasks whose agent UAT has not started'), '', first.output.reason);
});

test('red-first WD-3 (#1546 row 258): the hook file refuses a word it has no command for, and never takes it for a turn end', () => {
  const run = require('node:child_process').spawnSync(process.execPath, [path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'), 'wind-down', 'yes'], { input: '', encoding: 'utf8' });
  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(run.stderr, /^Nothing done: "wind-down" is no command of toolkit-owed-check-hook\.cjs \(gone, wait, question, step, pause, resume\)\.\n$/);
  const gone = require('node:child_process').spawnSync(process.execPath, [path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'), 'gone'], { input: '', encoding: 'utf8' });
  assert.deepEqual([gone.status, gone.stdout], [1, '']);
  assert.match(gone.stderr, /^Nothing ended: give one assignment id/);
});
