'use strict';

// Whether the program that wrote a lock or marker still runs (toolkit-process-owner.cjs). What a session then does
// with the lock is in toolkit-left-lock.test.cjs.

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { CLOCK_SLACK_MS, ClockStarts, LinuxStarts, ProcessOwner, READ_LIMIT_MS, macStartOf, runWindowsPowerShell, windowsStartOf } = require('../scripts/toolkit-process-owner.cjs');

const refuse = code => () => { throw Object.assign(new Error(code), { code }); };
const PID = 4242;

test('a number in use, in use by a program out of reach, not in use, and no number at all', () => {
  const answer = (pid, kill = () => {}) => new ProcessOwner({ kill, starts: null }).liveness({ pid });
  for (const pid of [undefined, null, 'not-a-pid', -5, 0, 1.5]) assert.equal(answer(pid), 'unknown', String(pid));
  assert.equal(new ProcessOwner({ kill: () => {} }).liveness(undefined), 'unknown');
  assert.equal(answer(PID), 'alive');
  assert.equal(answer(PID, refuse('ESRCH')), 'dead');
  // Permission denied is not proof that the owner has ended.
  assert.equal(answer(PID, refuse('EPERM')), 'indeterminate');
  assert.equal(answer(PID, refuse('EIO')), 'indeterminate');
});

test('this system\'s own reader knows a running program from one that had its number before', async (t) => {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(new (require(process.argv[1]).ProcessOwner)().mark())); process.stdin.resume();', require.resolve('../scripts/toolkit-process-owner.cjs')],
    { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const gone = new Promise(resolve => child.once('exit', resolve));
  t.after(() => { child.kill(); return gone; });
  const mark = JSON.parse(await new Promise(resolve => child.stdout.once('data', resolve)));
  const owner = new ProcessOwner();
  assert.equal(owner.liveness({ pid: child.pid, process_started: mark }, { ask: true }), 'alive');
  // A program that had the number an hour earlier (Linux: earlier in this boot).
  const earlier = typeof mark === 'number' ? mark - 3600000 : mark.replace(/\d+$/, '1');
  assert.equal(owner.liveness({ pid: child.pid, process_started: earlier }, { ask: true }), 'dead');
  // On Linux the number has to be the same boot's too.
  if (typeof mark === 'string') assert.equal(owner.liveness({ pid: child.pid, process_started: `another-boot/${mark.split('/')[1]}` }, { ask: true }), 'dead');
  child.kill();
  await gone;
  assert.equal(owner.liveness({ pid: child.pid, process_started: mark }, { ask: true }), 'dead', 'an earlier answer does not outlive the program');
});

test('Windows and macOS: only a program that started after the record\'s own is another one', () => {
  const mark = Date.UTC(2026, 0, 2, 3, 4, 5);
  const starts = (startedMs, late = false) => new ClockStarts(() => ({ startedMs, late }));
  const compare = (startedMs, record = { process_started: mark }) => starts(startedMs).compare(record, PID, READ_LIMIT_MS);
  assert.equal(compare(mark - 40), 'same', 'Node.js starts a moment after its program');
  assert.equal(compare(mark - 3600000), 'same', 'a program older than the record is never called another one');
  assert.equal(compare(mark + CLOCK_SLACK_MS), 'same', 'a small clock correction');
  assert.equal(compare(mark + CLOCK_SLACK_MS + 1), 'other');
  // A record an older Toolkit wrote: its own time stands in, which is later than its program's start.
  const old = { created_at: new Date(mark).toISOString() };
  assert.equal(compare(mark - 60000, old), 'same');
  assert.equal(compare(mark + 60000, old), 'other');
  assert.equal(compare(mark, {}), 'unread');
  assert.equal(compare(mark, { created_at: 'x' }), 'unread');
  assert.equal(compare(NaN), 'unread');
  assert.equal(starts(NaN, true).compare({ process_started: mark }, PID, READ_LIMIT_MS), 'late');
  let asked = 0;
  assert.equal(new ClockStarts(() => { asked += 1; return {}; }).compare({ process_started: mark }, PID, 100), 'late');
  assert.equal(asked, 0, 'no program is started with no time left for it');
});

test('Linux: the start in this boot\'s clock ticks is read past a program name with brackets and spaces', () => {
  const stat = ticks => `7 (a ) b (c) S ${Array.from({ length: 18 }, (_, i) => i).join(' ')} ${ticks} 0 0`;
  const files = { '/proc/self/stat': stat(500), '/proc/7/stat': stat(500), '/proc/8/stat': stat(501), '/proc/sys/kernel/random/boot_id': 'boot\n' };
  const starts = new LinuxStarts({ readFile: file => files[file] ?? refuse('ENOENT')() });
  assert.equal(starts.own(), 'boot/500');
  assert.equal(starts.compare({ process_started: 'boot/500' }, 7), 'same');
  assert.equal(starts.compare({ process_started: 'boot/500' }, 8), 'other');
  assert.equal(starts.compare({ process_started: 'boot/500' }, 9), 'unread');
  assert.equal(starts.compare({ created_at: new Date(0).toISOString() }, 7), 'unread', 'an older Toolkit\'s record cannot be compared');
});

test('the system\'s own words for a start time are read as that time, and anything else as unread', () => {
  const at = Date.UTC(2026, 11, 24, 10, 20, 30);
  const ticks = String((BigInt(at) + 11644473600000n) * 10000n);
  assert.equal(windowsStartOf(PID, 1000, () => ({ ok: true, text: ticks })).startedMs, at);
  // The words WMI has for a program of another account: a local date, and its offset in minutes.
  assert.equal(windowsStartOf(PID, 1000, () => ({ ok: true, text: '20261224182030.123456+480' })).startedMs, at + 123);
  assert.equal(windowsStartOf(PID, 1000, () => ({ ok: true, text: '20261224045030.000000-330' })).startedMs, at);
  for (const answer of [{ ok: true, text: '20261224182030' }, { ok: true, text: '' }, { ok: false, text: ticks }, { ok: true, text: 'Thursday' }]) assert.ok(Number.isNaN(windowsStartOf(PID, 1000, () => answer).startedMs));
  assert.equal(macStartOf(PID, 1000, () => ({ status: 0, stdout: 'Thu Dec 24 10:20:30 2026\n' })).startedMs, at);
  assert.ok(Number.isNaN(macStartOf(PID, 1000, () => ({ status: 1, stdout: '' })).startedMs));
  assert.equal(macStartOf(PID, 1000, () => ({ status: null, stdout: '', error: { code: 'ETIMEDOUT' } })).late, true);
});

test('the start of a program of another account is read too, for an administrator or not', { skip: process.platform !== 'win32' }, () => {
  // Number 4 is Windows' own System, there since this computer started.
  const { startedMs } = windowsStartOf(4, 30000);
  assert.ok(startedMs > Date.UTC(2020, 0) && startedMs < performance.timeOrigin, String(startedMs));
});

test('Windows PowerShell is run from the system folder, without a newer PowerShell\'s module folders', () => {
  let seen;
  const spawnStandIn = (command, args, options) => { seen = { command, options }; return { status: 0, stdout: ' 12 \r\n' }; };
  assert.deepEqual(runWindowsPowerShell('x', 5, { spawn: spawnStandIn, environment: { SystemRoot: 'D:\\Win', PSModulePath: 'seven', Path: 'p' } }), { ok: true, text: '12', late: false });
  assert.equal(seen.command, 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(seen.options.env, { SystemRoot: 'D:\\Win', Path: 'p' });
  assert.equal(seen.options.timeout, 5);
});

test('a start is read once per record, and again only when more time may prove what the last read could not', () => {
  const reads = [];
  let answer = 'late';
  const owner = new ProcessOwner({ kill: () => {}, starts: { compare: (record, pid, limit) => { reads.push(limit); return answer; } } });
  const record = { pid: PID, process_started: 1 };
  assert.equal(owner.liveness(record), 'alive');
  assert.deepEqual(reads, [], 'a young record is not asked about');
  assert.equal(owner.liveness(record, { ask: true, limitMs: 500 }), 'late');
  assert.equal(owner.liveness(record, { ask: true, limitMs: 400 }), 'late');
  assert.deepEqual(reads, [500]);
  answer = 'other';
  assert.equal(owner.liveness(record, { ask: true }), 'dead');
  assert.equal(owner.liveness(record, { ask: true }), 'dead');
  assert.deepEqual(reads, [500, READ_LIMIT_MS]);
  answer = 'same';
  assert.equal(owner.liveness({ pid: PID, process_started: 2 }, { ask: true }), 'alive', 'another record with the same number is read for itself');
});

test('a program that ends while its start is read has ended', () => {
  let running = true;
  const owner = new ProcessOwner({ kill: () => { if (!running) refuse('ESRCH')(); }, starts: { compare: () => { running = false; return 'unread'; } } });
  assert.equal(owner.liveness({ pid: PID, process_started: 1 }, { ask: true }), 'dead');
});
