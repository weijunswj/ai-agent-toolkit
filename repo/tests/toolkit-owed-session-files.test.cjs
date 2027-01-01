'use strict';

// A computer with more of the Claude desktop app's session files than one turn end has time for (#1808 row 467). Past 5,000 of
// them the turn end read no side session at all, and the waiter ended with a fault, though most of those files were
// older than the chat that asked. Each test runs the real check and the real waiter over a temp home with that many real
// files, and says itself how many of them one turn end has time to read.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hook = require('../scripts/toolkit-owed-check-hook.cjs');
const { SessionWaiter, StartedSessions } = require('../scripts/toolkit-claude-session-waiter.cjs');
const { SESSION, SELF, CHILD, NOW, HOUR, READY_HEAD, builderCli, builderDoc, fixture, finished, reads, readyTurn, returnText, sectionOf, writeSide } = require('./support/owed-check-fixture.cjs');

const COUNT = 6000;
const MINUTE = 60000;
const OPENED = NOW - 48 * HOUR;
const SIDES = 'Finished side sessions, not archived';
const LEFT = count => new RegExp(`${count} of the Claude desktop app's session files written since this chat started were not read in the 8 seconds a turn end has for them`);

// One world for the whole file, with `COUNT` files of other chats in a second data folder of the app, since writing them is
// what takes the time. Each test starts it again: what the chat did and was told, its own two sessions and how old all are.
const fx = fixture({ after: done => test.after(done) });
const others = path.join(fx.dir, 'local', 'Claude-Data', 'claude_others', 'claude-code-sessions', 'c', 'd');
fs.mkdirSync(others, { recursive: true });
const OTHERS = Array.from({ length: COUNT }, (_, n) => path.join(others, `local_00000000-0000-4000-a000-${String(n).padStart(12, '0')}.json`));
// A file may have 1,023 links on Windows, and links share one time of writing: the first of each `LINKS` names carries it.
const LINKS = 1000;
OTHERS.forEach((file, n) => (n % LINKS ? fs.linkSync(OTHERS[n - (n % LINKS)], file) : fs.writeFileSync(file, '{"sessionId":"other"}')));
const written = (files, at) => { for (const file of files) fs.utimesSync(file, at / 1000, at / 1000); };
// What the turn ends of this chat remember of these files.
const READ = hook.stateFile(SELF, fx.deps).replace(/\.json$/, '.files');
const OWN = [1, 2].map(n => path.join(fx.sessions, `${CHILD(n)}.json`));

// A controller chat with one finished side session (2) and a builder that came back ready (1); `othersAt` and `sidesAt` are
// when the files of the other chats and of its own two were last written.
function start({ othersAt, sidesAt = NOW - HOUR }) {
  // What this chat was told, and what an earlier waiter of it reported.
  for (const end of ['.json', '.waiter']) fs.rmSync(hook.stateFile(SESSION, fx.deps).replace(/\.json$/, end), { force: true });
  fs.rmSync(READ, { force: true });
  time(Infinity);
  fx.rows = [];
  fx.controller().net([]).launch(1, { gate: 'G1', brief: 'Assignment: g1-1-a1', hoursAgo: 4 }).record(1, 'g1-1-a1', { issue: 1 }).writeTranscript();
  const ended = NOW - 2 * HOUR;
  fx.desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: ended, latestUserFrameAt: NOW - 4 * HOUR }), { sessionId: CHILD(2), ...finished() }]);
  writeSide(fx, readyTurn({ n: 1, text: returnText({ id: 'g1-1-r1', head: READY_HEAD }), endedAt: ended }), { cli: builderCli(1), folder: 'builder-1' });
  // The second and third stand alone once a test wrote them anew.
  written(OTHERS.filter((file, n) => n % LINKS === 0 || n < 3), othersAt);
  written(OWN, sidesAt);
}
// A turn end has time for `files` of them from now on; returns how many were read since.
function time(files) {
  let now = 0, calls = 0;
  fx.deps.filesClock = () => { now += 8000 / files + 1e-6; calls += 1; return now; };
  return () => calls - 1;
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

test('red-first (#1808 row 467): out of time the newest are read, and the line says how many were not', () => {
  start({ othersAt: NOW - 3 * HOUR });
  time(COUNT);
  const stop = fx.raw();
  assert.match(sectionOf(stop, SIDES), new RegExp(CHILD(2)), 'the newest were read');
  assert.match(sectionOf(stop, 'Ready for the next gate'), /PR #21/);
  assert.match(reads(stop), LEFT(2));
  assert.match(reads(stop), /the next one goes on with them\. Check this chat's side sessions with the app's session list/);
  // BREAKS: that line, told and with a wait of its own, hides no other fault of the same read.
  const say = { code: 0, write(text) { this.text = (this.text || '') + text; } };
  const [ref] = /\(ref ([0-9a-f]{6})\)/.exec(reads(stop).split('\n').find(line => LEFT(2).test(line))).slice(1);
  assert.equal(hook.waitMain([ref, '--because', 'looked in the app'], { ...fx.deps, env: { CLAUDE_CODE_SESSION_ID: SESSION }, stdout: say, stderr: say }), 0, say.text);
  fs.writeFileSync(path.join(fx.sessions, `${SELF}.json`), '{');
  assert.match(reads(fx.run()), /session files are not in the format this check knows/);
  // BREAKS: its own two are the oldest, so neither is read, and neither is taken as gone.
  start({ othersAt: NOW - HOUR, sidesAt: NOW - 3 * HOUR });
  time(COUNT);
  const side = sides();
  assert.deepEqual([side.started.length, side.note], [0, null]);
  assert.match(side.left, LEFT(2));
  assert.ok([1, 2].every(n => side.unread.has(CHILD(n))), 'a session not read is not taken as ended');
});

test('red-first (#1808 row 467): with 6,000 new files each turn end goes on where the one before stopped, until all are read', () => {
  start({ othersAt: NOW - HOUR, sidesAt: NOW - 3 * HOUR });
  const told = () => { time(2500); const stop = fx.raw(); return [Number(/(\d+) of the Claude desktop app's session files/.exec(reads(stop))?.[1] ?? 0), sectionOf(stop, SIDES).includes(CHILD(2)), sides().unread.size]; };
  // Each look is two reads here, the check's and the one that counts.
  assert.deepEqual(told(), [COUNT + 2 - 2500, false, COUNT + 2 - 5000], 'its own two are the oldest: not said to be finished, nor gone');
  assert.deepEqual(told(), [0, true, 0]);
  const again = time(2500);
  assert.equal(sides().started.length, 2);
  assert.equal(again(), 0, 'of files that did not change only its own two are read again');
});

test('red-first (#1808 row 467): where the time is not enough for one file, each turn end still reads one and goes on', () => {
  start({ othersAt: OPENED - HOUR, sidesAt: NOW - 3 * HOUR });
  written(OTHERS.slice(1, 3).map(file => { fs.rmSync(file); fs.writeFileSync(file, '{"sessionId":"other"}'); return file; }), NOW - HOUR);
  const looks = Array.from({ length: 4 }, () => { time(0.1); const { started, unread, note, left } = sides(); return [started.length, unread.size, note, parseInt(left ?? 0, 10)]; });
  assert.deepEqual(looks, [[0, 3, null, 3], [0, 2, null, 2], [1, 1, null, 1], [2, 0, null, 0]]);
});

test('red-first (#1808 row 467): the waiter tells a return past 5,000 files too, and says what it left out', { timeout: 60000 }, async t => {
  start({ othersAt: OPENED - HOUR });
  const all = await waiter(t);
  assert.equal(all.outcome, 'RETURNED', all.text);
  assert.match(all.text, /PR #21/);
  assert.doesNotMatch(all.text, /not read/);

  start({ othersAt: NOW - 3 * HOUR });
  time(1000);
  const some = await waiter(t);
  assert.equal(some.outcome, 'RETURNED', some.text);
  assert.match(some.text, /PR #21/);
  assert.match(some.text, LEFT('\\d+'));
});

test('red-first (#1808 row 467): at its time limit the waiter never says that nobody is at work while files were not read', { timeout: 60000 }, async t => {
  start({ othersAt: NOW - HOUR, sidesAt: NOW - 3 * HOUR });
  time(100);
  const { outcome, text } = await waiter(t, { limitMs: 200 });
  assert.equal(outcome, 'LIMIT', text);
  assert.match(text, LEFT('\\d+'));
  assert.doesNotMatch(text, /Nothing to do/);
});

test('twins: files read just in time leave nothing out, and a chat with no file of its own is said as before', () => {
  start({ othersAt: NOW - 3 * HOUR });
  time(COUNT + 2);
  const side = sides();
  assert.deepEqual([side.started.length, side.note, side.left], [2, null, null]);
  fs.rmSync(path.join(fx.sessions, `${SELF}.json`));
  assert.match(sides().note, /^this session's own file was not found/);
});

// ---- the break list: each place where a session file is left out, or a session is said to be over, with inputs that
// meet its condition as it is written and must still be read or said: [input, what the code before said, run, answer] ----

// What the turn end knows of its own two sessions: read, unread (never taken as ended) or gone; then what it says it left out.
const known = () => {
  const { started, unread, note, left } = sides();
  return [...[1, 2].map(n => (started.some(one => one.session === CHILD(n)) ? 'read' : unread.has(CHILD(n)) ? 'unread' : 'gone')), note ? 'fault' : left ? `${parseInt(left, 10)} left out` : 'all'].join(', ');
};
// A file the app is still writing.
const half = file => { const at = fs.statSync(file).mtimeMs; fs.writeFileSync(file, '{"sessionId":"local_'); written([file], at); };
const GAVE_UP = 'gone, gone, fault';
const REST = COUNT + 2 - 3;
const BREAKS = {
  'a file older than this chat is left out': [
    ['plain: written in the very moment this chat started', GAVE_UP, () => { start({ othersAt: OPENED - HOUR, sidesAt: OPENED }); return known(); }, 'read, read, all'],
    ['a second one behind it that cannot be read', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); half(OWN[0]); return known(); }, 'unread, read, all'],
    ['both of its own cannot be read', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); OWN.forEach(half); return known(); }, 'unread, unread, all'],
    ['this chat\'s own file does not say when it started', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); const own = path.join(fx.sessions, `${SELF}.json`), { createdAt, ...doc } = JSON.parse(fs.readFileSync(own, 'utf8')); fs.writeFileSync(own, JSON.stringify(doc)); return known(); }, 'gone, gone, fault'],
  ],
  'out of time the oldest are left out': [
    ['plain: one of its own is old, the other new', GAVE_UP, () => { start({ othersAt: NOW - 3 * HOUR }); written([OWN[0]], NOW - 4 * HOUR); time(3); return known(); }, `unread, read, ${REST} left out`],
    ['one of its own, among the newest, is half written', GAVE_UP, () => { start({ othersAt: NOW - 3 * HOUR }); half(OWN[0]); time(3); return known(); }, `unread, read, ${REST} left out`],
    ['this chat\'s own file is the oldest of all', GAVE_UP, () => { start({ othersAt: NOW - 3 * HOUR }); written([path.join(fx.sessions, `${SELF}.json`)], OPENED - 9 * HOUR); time(3); return known(); }, `read, read, ${REST} left out`],
    ['all were written in the same moment: none of its own is taken as gone', GAVE_UP, () => { start({ othersAt: NOW - HOUR }); time(3); return known().replace(/\bread\b|unread/g, 'known'); }, `known, known, ${REST} left out`],
  ],
  'another chat\'s file is not read again until it changes': [
    ['plain: it is this chat\'s now', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); const own = fs.readFileSync(OWN[0]); fs.writeFileSync(OWN[0], '{"sessionId":"other"}'); known(); fs.writeFileSync(OWN[0], own); return known(); }, 'read, read, all'],
    ['it was half written, and is whole with the same time', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); const own = fs.readFileSync(OWN[0]), at = fs.statSync(OWN[0]).mtimeMs; half(OWN[0]); known(); fs.writeFileSync(OWN[0], own); written([OWN[0]], at); return known(); }, 'read, read, all'],
    ['a second one of that name in another folder is another chat\'s', GAVE_UP, t => { start({ othersAt: OPENED - HOUR }); const twin = path.join(others, path.basename(OWN[0])); t.after(() => fs.rmSync(twin, { force: true })); fs.writeFileSync(twin, '{"sessionId":"other"}'); written([twin], NOW - HOUR); known(); return known(); }, 'read, read, all'],
    ['what was read before cannot be read', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); known(); fs.writeFileSync(READ, '{'); return known(); }, 'read, read, all'],
    ['behind it: newer files of other chats take up the time, and its own are older', GAVE_UP, () => { start({ othersAt: OPENED - HOUR }); known(); written(OTHERS.slice(1, 5).map(file => { fs.rmSync(file); fs.writeFileSync(file, '{"sessionId":"other"}'); return file; }), NOW); time(1); return known(); }, 'read, read, 3 left out'],
    ['one of its own is at work again', '', () => { start({ othersAt: OPENED - HOUR }); known(); working(OWN[0]); return sides().started.map(({ running }) => running).join(', '); }, 'true, false'],
  ],
  'the waiter says nobody is at work': [
    ['plain: one it read is at work, others were not read', 'FAILED', async t => { start({ othersAt: NOW - 3 * HOUR }); working(OWN[1]); fs.rmSync(OWN[0]); time(3); const end = await waiter(t, { limitMs: 200 }); return [end.outcome, /Still at work/.test(end.text), LEFT('\\d+').test(end.text)].join(' '); }, 'LIMIT true true'],
    ['its own are old and the others older than the chat', 'FAILED', async t => { start({ othersAt: OPENED - HOUR }); working(OWN[1]); fs.rmSync(OWN[0]); const end = await waiter(t, { limitMs: 200 }); return [end.outcome, /Still at work/.test(end.text), /not read/.test(end.text)].join(' '); }, 'LIMIT true false'],
    ['this chat\'s own file cannot be read', 'FAILED', async t => { start({ othersAt: OPENED - HOUR }); fs.writeFileSync(path.join(fx.sessions, `${SELF}.json`), '{'); return (await waiter(t, { limitMs: 200 })).outcome; }, 'FAILED'],
    ['one is at work and a second cannot be read', 'FAILED', async t => { start({ othersAt: OPENED - HOUR }); working(OWN[1]); half(OWN[0]); const end = await waiter(t, { limitMs: 200 }); return [end.outcome, /Still at work/.test(end.text), /Nothing to do/.test(end.text)].join(' '); }, 'LIMIT true false'],
  ],
};
// The session of `file` with a turn that has not ended.
function working(file) { const at = fs.statSync(file).mtimeMs; fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), lastTurnEdgeAt: NOW - 3 * HOUR, latestUserFrameAt: NOW - 2 * HOUR })); written([file], at); }
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, before, run, expected] of inputs) test(`BREAKS (#1808 row 467) ${place}: ${what} (before: ${before})`, { timeout: 60000 }, async t => {
  t.after(() => { for (const file of OWN) fs.rmSync(file, { force: true }); });
  const got = await run(t);
  if (process.env.SAY) console.log(JSON.stringify([what, before, got]));
  assert.equal(got, expected);
});
