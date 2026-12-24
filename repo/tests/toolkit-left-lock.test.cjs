'use strict';

// A lock or marker a crashed Toolkit session left behind names a process number the system may since have given to
// another program. These tests use real programs throughout: real sessions that take the lock or marker with
// Toolkit's own code, and real other programs that hold the number afterwards. The number is written into the
// record, since no test can make the system hand out a chosen one.

require('./toolkit-test-temp-guard.cjs');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const locks = require(path.join(scripts, 'toolkit-update-lock.cjs'));
const marker = require(path.join(scripts, 'toolkit-update-marker.cjs'));
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// A process number that names a program this account may not signal: Windows' own System, Linux's first program.
const PROTECTED_PID = process.platform === 'win32' ? 4 : 1;
// A number above any a system gives out. One that a program had until a moment ago can be another program's by now.
const NO_PROGRAM = 2 ** 31 - 4;
const EVIDENCE = 'update.lock.displaced.00000000-0000-0000-0000-000000000000';

function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-left-lock-'));
  t.after(() => removeTempFolder(made));
  return made;
}

// A running program: `code` runs in it, and it stays until the test ends or `end` is called.
async function program(t, code = '') {
  const child = spawn(process.execPath, ['-e', `${code}\nprocess.stdout.write('ready'); process.stdin.resume();`], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const gone = new Promise(resolve => child.once('exit', resolve));
  const end = () => { child.kill('SIGKILL'); return gone; };
  t.after(end);
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', () => reject(new Error('the program ended before it was ready')));
  });
  return { pid: child.pid, end };
}

// A session that holds Toolkit's lock in `hub`.
const session = (t, hub) => program(t, `const taken = require(${JSON.stringify(path.join(scripts, 'toolkit-update-lock.cjs'))}).acquireLock(${JSON.stringify(hub)}, { syncSource: 'test' });
if (!taken.acquired) process.exit(3);`);
// A session that holds the marker other sessions read to know Toolkit's files are moving.
const mover = (t, hub) => program(t, `require(${JSON.stringify(path.join(scripts, 'toolkit-update-marker.cjs'))}).whileTreeMoves(${JSON.stringify(hub)}, () => {
  process.stdout.write('ready'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); });`);

const lockIn = hub => path.join(hub, 'update.lock');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function write(file, record, age) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof record === 'string' ? record : JSON.stringify(record));
  const at = new Date(Date.now() - age);
  fs.utimesSync(file, at, at);
}
// The record as the same session would have left it `age` ago.
function dated(record, age) {
  const made = { ...record, created_at: new Date(Date.now() - age).toISOString() };
  if (typeof made.process_started === 'number') made.process_started -= age;
  return made;
}
// The record with only its own time moved: its program still runs, and started when it did.
const heldFor = (record, age) => ({ ...record, created_at: new Date(Date.now() - age).toISOString() });

// What a Toolkit session finds when it wants the lock: 'taken', or 'kept' and why.
function take(hub, limits = {}) {
  const lock = locks.acquireLock(hub, { hook: true, syncSource: 'test', ...limits });
  if (lock.acquired) locks.releaseLock(lock);
  return lock.acquired ? 'taken' : `kept: ${/held by|belongs to|in progress by/.test(lock.skipReason) ? lock.skipReason.replace(/^.*?(?:held by|belongs to|in progress by) /, '').replace(/\d+/, 'N').replace(/;.*/, '') : 'its owner is not known'}`;
}
const LIVE = 'kept: live process N';
const UNKNOWN = 'kept: its owner is not known';
const UNPROVEN = 'kept: process N (which is running';

// With a computer that cannot say when a program started: Windows finds no PowerShell there.
function withoutStartTimes(fn) {
  const saved = process.env.SystemRoot;
  process.env.SystemRoot = path.join(os.tmpdir(), 'no-windows-here');
  try { return fn(); } finally { if (saved === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = saved; }
}
// A record from a Toolkit that kept no start: Linux cannot compare it.
const withoutStart = ({ process_started: _, ...record }) => record;
const unreadable = record => (process.platform === 'win32' ? record : withoutStart(record));

// Each place that lets a lock go or holds one, with the right answer for four inputs that meet its condition.
// `main` is what the code before this change answered, where that differs.
test('a lock is taken only when the program that took it is gone', async (t) => {
  const other = await program(t);
  const crashedHub = folder(t);
  const crashed = await session(t, crashedHub);
  const left = { ...dated(read(lockIn(crashedHub)), HOUR), pid: other.pid };
  await crashed.end();
  const liveHub = folder(t);
  await session(t, liveHub);
  const live = read(lockIn(liveHub));
  const rows = [];
  const row = (place, name, answer, main, run) => rows.push({ place, name, answer, main, run });
  const hubWith = files => {
    const hub = folder(t);
    for (const [name, record, age] of files) write(path.join(hub, name), record, age);
    return hub;
  };

  // The number belongs to another program: the owner is gone.
  row('another program', 'a crashed session whose number another program has', 'taken', LIVE, () => take(hubWith([['update.lock', left, HOUR]])));
  row('another program', 'the lock of a session still at work after three hours', LIVE, LIVE, () => take(hubWith([['update.lock', heldFor(live, 3 * HOUR), 3 * HOUR]])));
  row('another program', 'that lock, asked for twice', `${LIVE}, ${LIVE}`, `${LIVE}, ${LIVE}`, () => {
    const hub = hubWith([['update.lock', heldFor(live, 4 * HOUR), 4 * HOUR]]);
    return `${take(hub)}, ${take(hub)}`;
  });
  row('another program', 'a crashed session\'s lock beside a live session\'s displaced one', LIVE, LIVE, () => take(hubWith([['update.lock', left, HOUR], [EVIDENCE, heldFor(live, HOUR), HOUR]])));
  // It keeps no start. Windows compares its own time, here ahead of the clock so that it is asked about; Linux cannot.
  row('another program', 'the lock of a live session of an older Toolkit', process.platform === 'linux' ? UNPROVEN : LIVE, LIVE, () => take(hubWith([['update.lock', heldFor(withoutStart(live), -HOUR), 0]])));
  row('another program', 'the start of the program cannot be read', UNPROVEN, LIVE, () => withoutStartTimes(() => take(hubWith([['update.lock', unreadable(dated(left, 2 * HOUR)), 2 * HOUR]]))));

  // The same reader decides the recovery record and displaced locks.
  row('recovery record', 'left by a crashed session whose number another program has', 'taken', LIVE, () => take(hubWith([['update.lock.recovery', left, HOUR]])));
  row('recovery record', 'of a session still at work', LIVE, LIVE, () => take(hubWith([['update.lock.recovery', heldFor(live, HOUR), HOUR]])));
  row('recovery record', 'of a session still at work, over a crashed session\'s lock', LIVE, LIVE, () => take(hubWith([['update.lock.recovery', heldFor(live, HOUR), HOUR], ['update.lock', left, HOUR]])));
  row('recovery record', 'a crashed one, over a live session\'s lock', LIVE, LIVE, () => take(hubWith([['update.lock.recovery', left, HOUR], ['update.lock', heldFor(live, HOUR), HOUR]])));
  row('recovery record', 'the start of the program cannot be read', UNPROVEN, LIVE, () => withoutStartTimes(() => take(hubWith([['update.lock.recovery', unreadable(dated(left, 3 * HOUR)), 3 * HOUR]]))));
  row('displaced lock', 'left by a crashed session whose number another program has', 'taken', LIVE, () => take(hubWith([[EVIDENCE, left, HOUR]])));

  // No program has the number.
  row('no program', 'a crashed session', 'taken', 'taken', () => take(hubWith([['update.lock', { ...left, pid: NO_PROGRAM }, 0]])));
  row('no program', 'with a live session\'s recovery record', LIVE, LIVE, () => take(hubWith([['update.lock', { ...left, pid: NO_PROGRAM }, 0], ['update.lock.recovery', live, 0]])));
  row('no program', 'with a live session\'s displaced lock', LIVE, LIVE, () => take(hubWith([['update.lock', { ...left, pid: NO_PROGRAM }, 0], [EVIDENCE, live, 0]])));
  row('no program', 'with a displaced lock that names no number', UNKNOWN, UNKNOWN, () => take(hubWith([['update.lock', { ...left, pid: NO_PROGRAM }, 0], [EVIDENCE, '{', 0]])));
  // Kept for an ordinary account, which may not signal it, and for one that may.
  row('no program', 'a new lock whose number may not be signalled', 'kept', 'kept', () => take(hubWith([['update.lock', dated({ ...left, pid: PROTECTED_PID }, MINUTE), MINUTE]])).slice(0, 4));

  // Not asked about under ten minutes: the number being in use is enough to keep it.
  row('young', 'a live session\'s lock', LIVE, LIVE, () => take(hubWith([['update.lock', live, 0]])));
  row('young', 'nine minutes old, its number another program\'s', LIVE, LIVE, () => take(hubWith([['update.lock', { ...dated(left, 9 * MINUTE) }, 9 * MINUTE]])));
  row('young', 'then the same lock at ten minutes', `${LIVE}, taken`, `${LIVE}, ${LIVE}`, () => {
    const hub = hubWith([['update.lock', dated(left, 9 * MINUTE), 9 * MINUTE]]);
    const young = take(hub);
    write(lockIn(hub), dated(left, 10 * MINUTE + 1000), 10 * MINUTE + 1000);
    return `${young}, ${take(hub)}`;
  });
  row('young', 'dated in the future, of a live session', LIVE, LIVE, () => take(hubWith([['update.lock', heldFor(live, -HOUR), 0]])));
  row('young', 'dated in the future, its number another program\'s', 'taken', LIVE, () => take(hubWith([['update.lock', { ...left, created_at: new Date(Date.now() + HOUR).toISOString() }, 0]])));

  // Old, and the number says nothing.
  row('no usable number', 'an old lock naming none', 'taken', 'taken', () => take(hubWith([['update.lock', { ...left, pid: 'x' }, HOUR]])));
  row('no usable number', 'an old half-written lock beside a live session\'s displaced one', LIVE, LIVE, () => take(hubWith([['update.lock', '{', HOUR], [EVIDENCE, live, 0]])));
  row('no usable number', 'an old lock naming none, with a live session\'s recovery record', LIVE, LIVE, () => take(hubWith([['update.lock', { ...left, pid: -1 }, HOUR], ['update.lock.recovery', live, 0]])));
  row('no usable number', 'a new half-written lock', UNKNOWN, UNKNOWN, () => take(hubWith([['update.lock', '{', 0]])));
  // An administrator may read when even Windows' own System started, so this row takes that away for every account.
  row('may not be signalled', 'an old lock whose program cannot be asked about', UNPROVEN, UNKNOWN, () => withoutStartTimes(() => take(hubWith([['update.lock', unreadable({ ...left, pid: PROTECTED_PID }), HOUR]]))));

  // The number of a program of another account, which only an administrator may signal or open. The record is from
  // before that program started, as every such leftover is.
  const system = { ...dated(left, 400 * 24 * HOUR), pid: PROTECTED_PID };
  row('a system program', 'an old lock', 'taken', UNKNOWN, () => take(hubWith([['update.lock', system, HOUR]])));
  row('a system program', 'an old recovery record', 'taken', 'taken', () => take(hubWith([['update.lock.recovery', system, HOUR]])));
  row('a system program', 'an old displaced lock', 'taken', UNKNOWN, () => take(hubWith([[EVIDENCE, system, HOUR]])));
  row('a system program', 'an old lock, with a live session\'s recovery record', LIVE, LIVE, () => take(hubWith([['update.lock', system, HOUR], ['update.lock.recovery', live, 0]])));

  // A caller whose work cannot outlast ten minutes (the governance read) still takes any older lock.
  row('overdue', 'a crashed session\'s', 'taken', 'taken', () => take(hubWith([['update.lock', left, HOUR]]), { overdueAfterMs: 10 * MINUTE }));
  row('overdue', 'past the longest that work can take, its program still running', 'taken', 'taken', () => take(hubWith([['update.lock', heldFor(live, 11 * MINUTE), 11 * MINUTE]]), { overdueAfterMs: 10 * MINUTE }));
  row('overdue', 'a live session\'s, not yet overdue', LIVE, LIVE, () => take(hubWith([['update.lock', heldFor(live, 9 * MINUTE), 9 * MINUTE]]), { overdueAfterMs: 10 * MINUTE }));
  row('overdue', 'over a live session\'s new recovery record', LIVE, LIVE, () => take(hubWith([['update.lock', left, HOUR], ['update.lock.recovery', live, 0]]), { overdueAfterMs: 10 * MINUTE }));

  const answers = {}, expected = {};
  for (const { place, name, answer, run } of rows) {
    const got = run();
    answers[`${place}: ${name}`] = answer === UNPROVEN && got.startsWith(UNPROVEN) ? UNPROVEN : got;
    expected[`${place}: ${name}`] = answer;
  }
  assert.deepEqual(answers, expected);
});

// The marker a session holds while Toolkit's files move, and the ones readers hold, two minutes before being asked about.
test('a marker holds others off only while the program that wrote it may still run', async (t) => {
  const other = await program(t);
  const crashedHub = folder(t);
  const crashed = await mover(t, crashedHub);
  const left = { ...dated(read(marker.markerPath(crashedHub)), HOUR), pid: other.pid };
  await crashed.end();
  const liveHub = folder(t);
  await mover(t, liveHub);
  const live = read(marker.markerPath(liveHub));
  // Whether a session may read Toolkit's files beside this marker, and whether an update may move them beside such readers.
  // The clock is the test's own, so a wait costs no time and one read of a start time gets its whole limit.
  const clock = (timeoutMs = 15000) => { let at = Date.now(); return { timeoutMs, now: () => at, sleep: ms => { at += ms * 20; } }; };
  const system = { ...dated(left, 400 * 24 * HOUR), pid: PROTECTED_PID };
  const reads = (record, age, timeoutMs) => {
    const hub = folder(t);
    write(marker.markerPath(hub), record, age);
    return marker.whileReading(hub, () => 'goes on', clock(timeoutMs)).value || 'waits';
  };
  const moves = (...readers) => {
    const hub = folder(t);
    readers.forEach(([record, age], index) => write(path.join(marker.readersPath(hub), String(index)), record, age));
    return marker.whileTreeMoves(hub, () => 'goes on', clock()) || 'waits';
  };
  // place: name: [the right answer, what the code before this change answered, how to ask]
  const rows = {
    'another program: a crashed update whose number another program has': ['goes on', 'goes on', () => reads(left, HOUR)],
    'another program: an update still moving files after three minutes': ['waits', 'goes on', () => reads(live, 3 * MINUTE)],
    'another program: that one, asked twice': ['waits, waits', 'goes on, goes on', () => `${reads(live, 3 * MINUTE)}, ${reads(live, 4 * MINUTE)}`],
    'another program: a crashed reader beside one still reading': ['waits', 'goes on', () => moves([left, HOUR], [live, 3 * MINUTE])],
    // Not proved to run: it holds no one, as before this change. A lock is kept then; a session waiting on a marker is not.
    'another program: the start of the program cannot be read': ['goes on', 'goes on', () => withoutStartTimes(() => reads({ ...dated(left, 2 * HOUR), ...(process.platform === 'win32' ? {} : { process_started: 1 }) }, 2 * HOUR))],
    'another program: the start cannot be read, a reader\'s': ['goes on', 'goes on', () => withoutStartTimes(() => moves([{ ...dated(left, 3 * HOUR), ...(process.platform === 'win32' ? {} : { process_started: 1 }) }, 3 * HOUR]))],
    'another program: that reader\'s, beside one still reading': ['waits', 'waits', () => withoutStartTimes(() => moves([{ ...dated(left, 3 * HOUR), ...(process.platform === 'win32' ? {} : { process_started: 1 }) }, 3 * HOUR], [live, 0]))],
    'a system program: a crashed update': ['goes on', 'goes on', () => reads(system, HOUR)],
    'a system program: a crashed reader': ['goes on', 'goes on', () => moves([system, HOUR])],
    'a system program: a crashed reader beside one still reading': ['waits', 'goes on', () => moves([system, HOUR], [live, 3 * MINUTE])],
    'no time to wait: a crashed update whose number another program has': ['goes on', 'goes on', () => reads(left, HOUR, 0)],
    'no time to wait: a crashed update whose number a system program has': ['goes on', 'goes on', () => reads(system, HOUR, 0)],
    'no time to wait: an update that has just begun': ['waits', 'waits', () => reads(live, 0, 0)],
    'no time to wait: a new marker being written': ['waits', 'waits', () => reads('{', 0, 0)],
    'no program: a crashed update': ['goes on', 'goes on', () => reads({ ...left, pid: NO_PROGRAM }, 0)],
    'no program: a crashed reader beside one still reading': ['waits', 'waits', () => moves([{ ...left, pid: NO_PROGRAM }, 0], [live, 0])],
    'no program: a new marker being written': ['waits', 'waits', () => reads('{', 0)],
    'no program: a new marker being written, its file time a moment ahead of the clock': ['waits', 'waits', () => reads('{', -500)],
    'no program: a new marker naming no number': ['waits', 'waits', () => reads({}, 0)],
    'no usable record: half-written an hour ago': ['goes on', 'goes on', () => reads('{', HOUR)],
    'no usable record: half-written an hour ago, beside one still reading': ['waits', 'goes on', () => moves(['{', HOUR], [live, 3 * MINUTE])],
    'no usable record: an older Toolkit\'s, new': ['waits', 'waits', () => reads(withoutStart(live), MINUTE)],
    'no usable record: an older Toolkit\'s, dated in the future': ['goes on', 'waits', () => reads(withoutStart(live), -HOUR)],
    'may not be signalled: a new marker': ['waits', 'waits', () => reads({ ...left, pid: PROTECTED_PID }, 0)],
  };
  const answers = {}, expected = {};
  for (const [name, [answer, , ask]] of Object.entries(rows)) { answers[name] = ask(); expected[name] = answer; }
  assert.deepEqual(answers, expected);
});

test('a session told a lock may still be held is told the real reason and what helps', (t) => {
  const hub = folder(t);
  write(lockIn(hub), withoutStart({ pid: process.ppid, created_at: 'x' }), HOUR);
  assert.throws(() => locks.acquireLock(hub, { syncSource: 'test' }),
    /is held by process \d+ \(which is running; this computer did not say when it started, so it may still be the program that took this\. If no Toolkit setup or update is running, restart the computer, then run this again\)$/);
  assert.ok(fs.existsSync(lockIn(hub)));
});

test('a reader removes a crashed update\'s marker, and only that one', async (t) => {
  const other = await program(t);
  const crashedHub = folder(t);
  const crashed = await mover(t, crashedHub);
  const left = { ...dated(read(marker.markerPath(crashedHub)), HOUR), pid: other.pid };
  await crashed.end();
  const kept = (record, age, options) => {
    const hub = folder(t);
    write(marker.markerPath(hub), record, age);
    assert.equal(marker.whileReading(hub, () => 'read', options).value, 'read');
    return fs.existsSync(marker.markerPath(hub));
  };
  assert.equal(kept(left, HOUR), false);
  assert.equal(kept('{', HOUR), true, 'nothing says whose it was');
  assert.equal(kept(left, HOUR, { owners: { liveness: () => 'late' } }), true, 'not proved');
  // A new update puts its marker there while the reader is still asking about the old one.
  const hub = folder(t);
  write(marker.markerPath(hub), left, HOUR);
  const fresh = JSON.stringify({ pid: process.pid, started_at: 'now' });
  marker.whileReading(hub, () => {}, { owners: { liveness: () => { fs.writeFileSync(marker.markerPath(hub), fresh); return 'dead'; } } });
  assert.equal(fs.readFileSync(marker.markerPath(hub), 'utf8'), fresh);
});

test('an update whose marker a reader took away puts it back before it moves anything', (t) => {
  const hub = folder(t);
  const reader = path.join(marker.readersPath(hub), 'one');
  write(reader, { pid: process.pid }, 0);
  const there = marker.whileTreeMoves(hub, () => fs.existsSync(marker.markerPath(hub)), {
    sleep: () => { fs.rmSync(marker.markerPath(hub)); fs.rmSync(reader); },
  });
  assert.equal(there, true);
  assert.equal(fs.existsSync(marker.markerPath(hub)), false);
});

test('one wait spends at most five seconds asking about old markers, however many there are', (t) => {
  const hub = folder(t);
  for (const name of ['a', 'b', 'c']) write(path.join(marker.readersPath(hub), name), { pid: process.ppid, process_started: 1 }, HOUR);
  let at = Date.now();
  const began = at, limits = [];
  const owners = { liveness: (_, { limitMs }) => { limits.push(limitMs); if (limitMs < 250) return 'late'; at += Math.min(limitMs, 3000); return 'late'; } };
  assert.equal(marker.whileTreeMoves(hub, () => 'moved', { owners, now: () => at, sleep: ms => { at += ms; } }), 'moved');
  assert.deepEqual([limits, at - began], [[5000, 2000, 0], 5000]);
});

// The whole path a person sees: the bridge's own command, and the lock setup and session starts share for the
// Antigravity skills copy.
test('a crashed session\'s lock no longer stops a bridge update or an Antigravity refresh', async (t) => {
  const root = folder(t);
  const parent = path.join(root, 'hub');
  const other = await program(t);
  const crashed = await session(t, parent);
  await crashed.end();
  const left = { ...dated(read(lockIn(parent)), HOUR), pid: other.pid };
  write(lockIn(parent), left, HOUR);
  const env = { ...process.env, HOME: root, USERPROFILE: root, LOCALAPPDATA: root, CODEX_HOME: path.join(root, '.codex'), CLAUDE_CONFIG_DIR: path.join(root, '.claude') };
  const result = spawnSync(process.execPath, [path.join(scripts, 'toolkit-local-bridge.cjs'), '--hub', path.join(parent, 'current'), '--write', '--sync-source', 'repo', '--skip-repo-auto-update'],
    { encoding: 'utf8', windowsHide: true, timeout: 90000, env });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(parent, 'current', 'state.json')));
  assert.ok(!fs.existsSync(lockIn(parent)));

  const { SetupRefreshLock, refreshLock } = require(path.join(scripts, 'toolkit-antigravity-project-skills.cjs'));
  write(lockIn(path.join(root, '.ai-agent-toolkit', 'antigravity-refresh')), left, HOUR);
  const refresh = new SetupRefreshLock({ homeDir: root, lock: refreshLock(() => locks), waitMs: 0 });
  assert.deepEqual(refresh.run(() => 'copied'), { held: false, value: 'copied' });
});
