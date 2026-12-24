'use strict';

// Whether the program that wrote a lock or marker still runs. Its process number alone does not say: once a
// program has ended, the system gives its number to any other, and a leftover then looks held for as long as that
// one runs. So a record also keeps when its program started (`mark`), and a record old enough to ask about belongs
// to its number's program only while that program started then.
//
// The answers (`liveness`):
//   dead           no program has the number, or one that is provably another program
//   alive          the program that wrote the record, or a young record whose number is in use (not asked further)
//   indeterminate  a young record whose number is in use by a program this account may not ask
//   unknown        the record names no usable number
//   late, unread   the number is in use, and when its program started could not be read, in time or at all. That
//                  proves nothing: a lock is kept (UNPROVED has the words), a marker is not (toolkit-update-marker.cjs).
// Loads nothing but Node's own modules: session-start hooks use it while the Toolkit checkout may be moving.

const fs = require('node:fs');
const path = require('node:path');

// The most one read of a start time may take. On a computer at full load Windows PowerShell can need seconds.
const READ_LIMIT_MS = 10 * 1000;
// Less time than this left is not enough to start a program.
const READ_MIN_MS = 250;
// How much later than the time a record keeps a program must have started to be another one. The two times come
// from the same clock moments apart; this covers a small clock correction between them.
const CLOCK_SLACK_MS = 2000;
// What a person is told of an owner that must be respected without proof, and what to do about it.
const UNPROVED = Object.freeze({
  late: 'which is running; time ran out before Toolkit could tell whether it is still the program that took this; run this again in a moment',
  unread: 'which is running; this computer did not say when it started, so it may still be the program that took this. If no Toolkit setup or update is running, restart the computer, then run this again',
});

// Runs one Windows PowerShell script (no double quotes in it: they would need shell quoting): { ok, text, late }.
function runWindowsPowerShell(script, limitMs, { spawn = require('node:child_process').spawnSync, environment = process.env } = {}) {
  const root = environment.SystemRoot || environment.SYSTEMROOT || environment.windir || 'C:\\Windows';
  const powershell = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // A PowerShell 7 parent hands down its own module folders, whose modules Windows PowerShell cannot load.
  const env = Object.fromEntries(Object.entries(environment).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  const run = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: limitMs, windowsHide: true, env, stdio: ['ignore', 'pipe', 'ignore'] });
  return { ok: !run.error && run.status === 0, text: String(run.stdout || '').trim(), late: run.error?.code === 'ETIMEDOUT' };
}

// Linux: a program's start in clock ticks since this boot, with the boot's own id. No clock change moves either,
// so the same text is the same program and any other text is another one.
class LinuxStarts {
  #read;
  constructor({ readFile = file => fs.readFileSync(file, 'utf8') } = {}) { this.#read = readFile; }

  #of(pid) {
    try {
      const stat = this.#read(`/proc/${pid}/stat`);
      const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]; // field 22; the name before `)` may hold spaces
      const boot = this.#read('/proc/sys/kernel/random/boot_id').trim();
      return /^\d+$/.test(ticks) && boot ? `${boot}/${ticks}` : null;
    } catch { return null; }
  }

  own() { return this.#of('self'); }

  compare(record, pid) {
    const now = this.#of(pid);
    if (!now || typeof record.process_started !== 'string') return 'unread';
    return now === record.process_started ? 'same' : 'other';
  }
}

// Windows and macOS: the clock time a program started, which the system keeps and no later clock change moves. A
// record keeps the time Node.js itself started, a moment after its program did, so a program that started after
// that is another one. A record an older Toolkit wrote has no such time; the time it was written stands in for it
// (remove that once no computer runs a Toolkit older than this file).
class ClockStarts {
  #startOf;
  constructor(startOf) { this.#startOf = startOf; }

  own() { return Math.round(performance.timeOrigin); }

  compare(record, pid, limitMs) {
    const latest = Number.isFinite(record.process_started) ? record.process_started : Date.parse(record.created_at || '');
    if (!Number.isFinite(latest)) return 'unread';
    if (!(limitMs >= READ_MIN_MS)) return 'late';
    const { startedMs, late } = this.#startOf(pid, limitMs);
    if (!Number.isFinite(startedMs)) return late ? 'late' : 'unread';
    return startedMs > latest + CLOCK_SLACK_MS ? 'other' : 'same';
  }
}

// Windows gives a program of this account as a count of 100 ns since 1601. It keeps that to itself for a program of
// another account (a third of all that run, unless this one is an administrator's), and answers for those through
// WMI, as a local date and its offset in minutes. Both name the same moment.
function windowsStartOf(pid, limitMs, run = runWindowsPowerShell) {
  const { ok, text, late } = run(`$ErrorActionPreference = 'Stop'; $start = (Get-Process -Id ${pid}).StartTime; if ($start) { $start.ToFileTimeUtc() } else { ([wmi]'Win32_Process.Handle=${pid}').CreationDate }`, limitMs);
  return { startedMs: ok ? windowsTime(text) : NaN, late };
}

function windowsTime(text) {
  if (/^\d{18}$/.test(text)) return Number(text) / 10000 - 11644473600000;
  const [, year, month, day, hour, minute, second, ms, offset] = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.(\d{3})\d{3}([+-]\d{3})$/.exec(text) || [];
  return Date.UTC(year, month - 1, day, hour, minute - offset, second, ms);
}

function macStartOf(pid, limitMs, spawn = require('node:child_process').spawnSync) {
  const run = spawn('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: limitMs, env: { LC_ALL: 'C', TZ: 'UTC' } });
  const ok = !run.error && run.status === 0 && String(run.stdout).trim();
  return { startedMs: ok ? Date.parse(`${ok} UTC`) : NaN, late: run.error?.code === 'ETIMEDOUT' };
}

function startsFor(platform) {
  if (platform === 'linux') return new LinuxStarts();
  return new ClockStarts(platform === 'win32' ? windowsStartOf : macStartOf);
}

class ProcessOwner {
  #kill; #starts; #answers = new Map();
  constructor({ kill = (pid, signal) => process.kill(pid, signal), starts = startsFor(process.platform) } = {}) {
    this.#kill = kill; this.#starts = starts;
  }

  // What a record keeps beside `pid`, as `process_started`; null when this system does not say.
  mark() { return this.#starts.own(); }

  // 'none', 'running', 'denied' (one this account may not signal) or 'unknown' (an answer that says neither).
  #numberInUse(pid) {
    try { this.#kill(pid, 0); return 'running'; } catch (error) {
      if (error?.code === 'ESRCH') return 'none';
      return error?.code === 'EPERM' ? 'denied' : 'unknown';
    }
  }

  // `ask`: the record is old enough to be a leftover, so read when its number's program started. A young record is
  // not asked about: that read starts a program on Windows, and most young records are plainly held.
  liveness(record, { ask = false, limitMs = READ_LIMIT_MS } = {}) {
    const pid = Number(record?.pid);
    if (!Number.isInteger(pid) || pid <= 0) return 'unknown';
    const use = this.#numberInUse(pid);
    if (use === 'none') return 'dead';
    if (!ask) return use === 'running' ? 'alive' : 'indeterminate';
    // One read per record: waits ask again many times a second, and another program's number never becomes the
    // owner's. An answer that proved nothing is read again once there is more time for it.
    const key = JSON.stringify([pid, record.process_started, record.created_at]);
    const limit = Math.min(limitMs, READ_LIMIT_MS);
    let read = this.#answers.get(key);
    if (!read || (!read.proof && limit > read.limit)) {
      const answer = this.#starts.compare(record, pid, limit);
      read = { answer, limit, proof: answer === 'same' || answer === 'other' };
      if (!read.proof && this.#numberInUse(pid) === 'none') return 'dead'; // it ended meanwhile
      this.#answers.set(key, read);
    }
    return { same: 'alive', other: 'dead' }[read.answer] || read.answer;
  }
}

module.exports = Object.freeze({ CLOCK_SLACK_MS, ClockStarts, LinuxStarts, ProcessOwner, READ_LIMIT_MS, UNPROVED, macStartOf, runWindowsPowerShell, windowsStartOf });
