'use strict';

// A computer with more of the Claude desktop app's session files than one turn end reads (#1808 row 467). Past 5,000 of
// them the turn end read no side session at all, and the waiter ended with a fault, though most of those files were
// older than the chat that asked. Each test runs the real check and the real waiter over a temp home with that many real
// files.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hook = require('../scripts/toolkit-owed-check-hook.cjs');
const { SessionWaiter, StartedSessions } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { SESSION, SELF, CHILD, NOW, HOUR, READY_HEAD, builderCli, builderDoc, fixture, finished, reads, readyTurn, returnText, sectionOf, writeSide } = require('./support/owed-check-fixture.cjs');

const LIMIT = 5000;
const MINUTE = 60000;
const OPENED = NOW - 48 * HOUR;
const SIDES = 'Finished side sessions, not archived';
const LEFT = count => new RegExp(`${count} of the Claude desktop app's session files written since this chat started were not read \\(only the newest ${LIMIT} are\\)`);

// One world for the whole file, with `LIMIT` files of other chats in a second data folder of the app, since writing them is
// what takes the time. Each test starts it again: what the chat did and was told, its own two sessions and how old all are.
const fx = fixture({ after: done => test.after(done) });
const others = path.join(fx.dir, 'local', 'Claude-Data', 'claude_others', 'claude-code-sessions', 'c', 'd');
fs.mkdirSync(others, { recursive: true });
const OTHERS = Array.from({ length: LIMIT }, (_, n) => path.join(others, `local_00000000-0000-4000-a000-${String(n).padStart(12, '0')}.json`));
// A file may have 1,023 links on Windows, and links share one time of writing: the first of each `LINKS` names carries it.
const LINKS = 1000;
OTHERS.forEach((file, n) => (n % LINKS ? fs.linkSync(OTHERS[n - (n % LINKS)], file) : fs.writeFileSync(file, '{"sessionId":"other"}')));
const written = (files, at) => { for (const file of files) fs.utimesSync(file, at / 1000, at / 1000); };
const OWN = [1, 2].map(n => path.join(fx.sessions, `${CHILD(n)}.json`));

// A controller chat with one finished side session (2) and a builder that came back ready (1); `othersAt` and `sidesAt` are
// when the files of the other chats and of its own two were last written.
function start({ othersAt, sidesAt = NOW - HOUR }) {
  // What this chat was told, and what an earlier waiter of it reported.
  for (const end of ['.json', '.waiter']) fs.rmSync(hook.stateFile(SESSION, fx.deps).replace(/\.json$/, end), { force: true });
  fx.rows = [];
  fx.controller().net([]).launch(1, { gate: 'G1', brief: 'Assignment: g1-1-a1', hoursAgo: 4 }).record(1, 'g1-1-a1', { issue: 1 }).writeTranscript();
  const ended = NOW - 2 * HOUR;
  fx.desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: ended, latestUserFrameAt: NOW - 4 * HOUR }), { sessionId: CHILD(2), ...finished() }]);
  writeSide(fx, readyTurn({ n: 1, text: returnText({ id: 'g1-1-r1', head: READY_HEAD }), endedAt: ended }), { cli: builderCli(1), folder: 'builder-1' });
  written(OTHERS.filter((file, n) => n % LINKS === 0), othersAt);
  written(OWN, sidesAt);
}
const sides = () => hook.finishedSideSessions(SELF, fx.deps.env, fx.deps);
// The waiter as the controller starts it, after a turn end that told this chat of nothing.
function waiter(t, options = {}) {
  assert.ok(hook.chatMemory(SESSION, fx.deps).write({ keys: [] }));
  const env = { ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir };
  return new SessionWaiter({ sessions: new StartedSessions({ env, cwd: fx.work, deps: fx.deps }), settleMs: 50, limitMs: HOUR, ...options,
    watch: (folder, changed) => { const watcher = fs.watch(folder, changed); t.after(() => watcher.close()); return watcher; } }).run();
}

test('red-first (#1808 row 467): with over 5,000 old session files the newer ones are read as on any computer', () => {
  start({ othersAt: OPENED - HOUR });
  const stop = fx.run();
  assert.match(sectionOf(stop, SIDES), new RegExp(CHILD(2)));
  assert.match(sectionOf(stop, 'Ready for the next gate'), /PR #21 \(#1\) is ready for review/);
  assert.doesNotMatch(stop.output.reason, /session files/, 'nothing was left out');
});

test('red-first (#1808 row 467): past 5,000 newer ones the newest are read, and the line says how many were not', () => {
  start({ othersAt: NOW - 3 * HOUR });
  const stop = fx.run();
  assert.match(sectionOf(stop, SIDES), new RegExp(CHILD(2)), 'the newest were read');
  assert.match(sectionOf(stop, 'Ready for the next gate'), /PR #21/);
  assert.match(reads(stop), LEFT(2));
  assert.match(reads(stop), /Check this chat's side sessions with the app's session list/);
  // Its own two are the oldest: neither is read, and neither is taken as gone.
  start({ othersAt: NOW - HOUR, sidesAt: NOW - 3 * HOUR });
  const side = sides();
  assert.deepEqual([side.started.length, side.note], [0, null]);
  assert.match(side.left, LEFT(2));
  assert.ok([1, 2].every(n => side.unread.has(CHILD(n))), 'a session not read is not taken as ended');
});

test('red-first (#1808 row 467): the waiter tells a return past 5,000 files too, and says what it left out', { timeout: 60000 }, async t => {
  start({ othersAt: OPENED - HOUR });
  const all = await waiter(t);
  assert.equal(all.outcome, 'RETURNED', all.text);
  assert.match(all.text, /PR #21/);
  assert.doesNotMatch(all.text, /not read/);

  start({ othersAt: NOW - 3 * HOUR });
  const some = await waiter(t);
  assert.equal(some.outcome, 'RETURNED', some.text);
  assert.match(some.text, /PR #21/);
  assert.match(some.text, LEFT(2));
});

test('red-first (#1808 row 467): at its time limit the waiter never says that nobody is at work while files were not read', { timeout: 60000 }, async t => {
  start({ othersAt: NOW - HOUR, sidesAt: NOW - 3 * HOUR });
  const { outcome, text } = await waiter(t, { limitMs: 200 });
  assert.equal(outcome, 'LIMIT', text);
  assert.match(text, LEFT(2));
  assert.doesNotMatch(text, /Nothing to do/);
});

test('twins: exactly 5,000 newer files leave nothing out, and a chat with no file of its own is said as before', () => {
  start({ othersAt: NOW - 3 * HOUR });
  // Its own two count too, so two of the others are written anew, older than the chat.
  for (const file of OTHERS.slice(1, 3)) { fs.rmSync(file); fs.writeFileSync(file, '{"sessionId":"other"}'); written([file], OPENED - MINUTE); }
  const side = sides();
  assert.deepEqual([side.started.length, side.note, side.left], [2, null, null]);
  fs.rmSync(path.join(fx.sessions, `${SELF}.json`));
  assert.match(sides().note, /^this session's own file was not found/);
});
