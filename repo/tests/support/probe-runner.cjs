#!/usr/bin/env node
'use strict';

// Runs real programs (git, shells, random tests) for tests and review probes, each case with a time
// limit and a program limit, and stops everything a case started when it ends, fails, passes a limit or
// is cancelled. The failure it prevents: on 17 Dec 2026 a random test of real git started a push that
// called itself, and up to 610 git programs filled the computer, because the time limit of Node's
// child_process stops only the first program.
//
//   const { runProbe, runProbes } = require('./probe-runner.cjs');
//   runProbe({ file: 'git', args: ['status'], cwd }, { timeoutMs: 30000, maxPrograms: 10 })
//     -> { status, signal, stdout, stderr, error, stopped }
//   runProbes([case, case, ...], limits)   the same, one case after another under one guard (use it for
//                                          many cases: on Windows a guard takes a second or two to start)
//   node repo/tests/support/probe-runner.cjs --seconds 60 --programs 20 -- <program> [argument ...]
//
// `stopped` is null when the case ended by itself, 'time' or 'programs' when it passed that limit (its
// status is then null). A case is { file, args, cwd, env, input } and may carry its own limits. No shell is
// added. The call waits for every case, so a test file that is stopped while waiting counts as cancelled.
//
// A guard of its own process owns the programs, so they stop even when the caller is killed:
//   - Windows: probe-job.ps1 holds each case in a job object, which the system itself empties when the
//     guard ends in any way, as it does with its caller. The system refuses a program over the limit. A
//     caller that is killed leaves the case's output folder (toolkit-probe-*) in the temp folder.
//   - Linux: this file (guard) runs in a session of its own and reads /proc every 50 ms for the case's
//     programs: those with its mark in their environment, in its session, or started by one of them.
//     It stops a whole process group in one call, so a chain that starts its next program faster than
//     /proc can be read cannot stay ahead.
//     Accepted gaps: a program that clears its environment, leaves the session and loses its parent
//     between two reads is not seen. A chain whose every program leaves for a session of its own is caught
//     by reading only the new programs, again and again for STOP_MS; one faster than that fails
//     the run. A fast starter can pass the limit a little before it is stopped.
// The limits: programs counts those running at once, helpers included (Git for Windows runs two programs
// per git command, and Windows adds one for each console). The time counts from when the guard hands the
// case over, so leave room for a busy computer. Any other system is refused: nothing would hold the limits.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

// Each run's own variable, so a case that starts this runner again keeps the outer run's mark too.
const markName = id => `TOOLKIT_PROBE_${id.replaceAll('-', '_')}`;
const READ_EVERY_MS = 50;
// How long stopping a case may take on a busy computer before the programs left are reported.
const STOP_MS = 60 * 1000;
// Most of a case's output that is returned, so a program that prints without end cannot fill memory.
const OUTPUT_BYTES = 16 * 1024 * 1024;

const rest = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const outputOf = (folder, index, name) => path.join(folder, `${index}-${name}`);

// ---- The case's own program ----

// Starts a case's program with its output in files, so a program it leaves behind never holds a pipe open.
// `done` gets { status, signal } or { error }.
function startCase({ file, args, cwd, env, input }, folder, index, detached, done) {
  const out = ['out', 'err'].map(name => fs.openSync(outputOf(folder, index, name), 'w'));
  const child = spawn(file, args, { cwd, env, detached, windowsHide: true, stdio: [input === null ? 'ignore' : 'pipe', ...out] });
  out.forEach(fd => fs.closeSync(fd));
  child.on('error', error => done({ error: error.message }));
  child.on('exit', (status, signal) => done({ status, signal }));
  if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  return child;
}

const saveEnd = (folder, index, end) => fs.writeFileSync(outputOf(folder, index, 'end'), JSON.stringify(end));

// ---- Linux: the case's programs, read from /proc ----

class CasePrograms {
  #mark;
  // The case's first program, which leads a session of its own.
  #session;
  // Programs already known to be the case's (pid and start time), for one whose parent has ended since.
  #known = new Set();
  // Programs found ended, or not to be the case's (their pids), since the last full read.
  #others = new Set();
  // How many programs of the last read ended before they could be read: each may have started another.
  #missed = 0;
  // Ended programs already counted, since one that nobody collects stays listed.
  #ended = new Set();

  constructor(mark, session = null) { this.#mark = `${markName(mark)}=1`; this.#session = session; }

  // What /proc says of a running program, or null for one that ended.
  #read(pid) {
    let stat;
    try { stat = fs.readFileSync(`/proc/${pid}/stat`, 'latin1'); } catch { this.#missed += 1; return null; }
    // After the program's name in parentheses: state, parent, group, session, ... and start time.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const key = `${pid}:${fields[19]}`;
    if (!/[ZXx]/.test(fields[0])) return { pid, parent: Number(fields[1]), group: Number(fields[2]), session: Number(fields[3]), key };
    if (!this.#ended.has(key)) { this.#ended.add(key); this.#missed += 1; }
    this.#others.add(pid);
    return null;
  }

  // Another user's program cannot be read (EACCES), and is not the case's. A program that has ended since
  // reads as empty, as does one that was given no environment.
  #marked(pid) {
    let text = '';
    try { text = fs.readFileSync(`/proc/${pid}/environ`, 'latin1'); } catch (error) { if (/^E(?:ACCES|PERM)$/.test(error.code)) return false; }
    if (!text) this.#read(pid);
    return text.split('\0').includes(this.#mark);
  }

  // The case's programs running now ({ pid, group, key }), ended ones nobody has collected yet left out. A
  // quick read passes over the programs the read before it found not to be the case's. Newest first, so a
  // program that ends soon is read while it runs.
  running(quick = false) {
    const rows = [];
    this.#missed = 0;
    if (!quick) this.#others.clear();
    for (const name of fs.readdirSync('/proc').reverse()) {
      if (!/^\d+$/.test(name) || Number(name) === process.pid || this.#others.has(Number(name))) continue;
      const row = this.#read(Number(name));
      if (row) rows.push(row);
    }
    const ours = new Set(rows.filter(row => this.#known.has(row.key) || (this.#session && row.session === this.#session) || this.#marked(row.pid)).map(row => row.pid));
    for (let grew = true; grew;) {
      grew = false;
      for (const row of rows) if (!ours.has(row.pid) && ours.has(row.parent)) { ours.add(row.pid); grew = true; }
    }
    const found = rows.filter(row => ours.has(row.pid));
    this.#known = new Set(found.map(row => row.key));
    for (const row of rows) if (!ours.has(row.pid)) this.#others.add(row.pid);
    return found;
  }

  // Stops them all; returns how many still run after STOP_MS. The system stops a process group in one call,
  // with no program of it left to start another, so the case's own group goes before anything is read. A
  // group holds only the case's programs: the case leads a session of its own, and groups never span two.
  // Then read again, only the new programs while a read finds some or misses one that ended first, until
  // two full reads in a row find and miss none.
  stop() {
    const stopGroup = group => { try { process.kill(-group, 'SIGKILL'); } catch { /* it ended by itself */ } };
    const until = Date.now() + STOP_MS;
    const told = new Set();
    if (this.#session) stopGroup(this.#session);
    for (let clear = 0, quick = false; clear < 2;) {
      const found = this.running(quick);
      const fresh = found.filter(row => !told.has(row.key));
      for (const group of new Set(found.map(row => row.group))) stopGroup(group);
      for (const row of fresh) told.add(row.key);
      const open = found.length + this.#missed;
      if (open && Date.now() > until) return open;
      clear = open || quick ? 0 : clear + 1;
      quick = open > 0;
      if (!fresh.length && !this.#missed) rest(5);
    }
    return 0;
  }
}

async function guardOnLinux(folder, caller, mark) {
  const cases = fs.readFileSync(0, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const cancelled = () => process.ppid !== caller;
  for (const [index, item] of cases.entries()) {
    let end = null;
    const child = startCase({ ...item, env: { ...item.env, [markName(mark)]: '1' } }, folder, index, true, value => { end ??= value; });
    const programs = new CasePrograms(mark, child.pid);
    const started = Date.now();
    let stopped = null;
    while (!end && !stopped && !cancelled()) {
      if (programs.running().length > item.maxPrograms) stopped = 'programs';
      else if (Date.now() - started > item.timeoutMs) stopped = 'time';
      else await new Promise(resolve => { setTimeout(resolve, READ_EVERY_MS); });
    }
    const left = programs.stop();
    if (cancelled()) { fs.rmSync(folder, { recursive: true, force: true }); return; }
    if (!stopped) saveEnd(folder, index, end);
    process.stdout.write(`${index} ${stopped || 'ended'} ${left}\n`);
  }
}

// ---- Windows: the step inside the job ----

// Started by probe-job.ps1 and put in the case's job before it is given the case, so everything from
// here on is in the job. It reads one line, the case.
function startInJob(folder, index) {
  let text = '';
  const chunk = Buffer.alloc(64 * 1024);
  while (!text.includes('\n')) {
    const size = fs.readSync(0, chunk);
    if (!size) return;
    text += chunk.toString('latin1', 0, size);
  }
  const done = end => { saveEnd(folder, index, end); process.exit(0); };
  startCase(JSON.parse(text.slice(text.indexOf('{'))), folder, index, false, done);
}

// ---- The caller's side ----

// One line per case: `<time limit> <program limit> <case>` for the Windows guard, the case alone for Linux.
// ASCII only, so no console code page changes it.
const ascii = value => JSON.stringify(value).replace(/[\u007f-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);

function checkedCase(item, limits) {
  const { file, args = [], cwd = process.cwd(), env = process.env, input = null } = item;
  const { timeoutMs, maxPrograms } = { ...limits, ...item };
  if (typeof file !== 'string' || !file) throw new Error('A probe case needs the program to run (file).');
  for (const [name, value] of Object.entries({ timeoutMs, maxPrograms })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`A probe case needs a whole ${name} of 1 or more.`);
  }
  return { file, args: args.map(String), cwd: path.resolve(cwd), env: { ...env }, input: input === null ? null : String(input), timeoutMs, maxPrograms };
}

function readOutput(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return ''; }
  try {
    const buffer = Buffer.alloc(Math.min(fs.fstatSync(fd).size, OUTPUT_BYTES));
    return buffer.toString('utf8', 0, buffer.length ? fs.readSync(fd, buffer, 0, buffer.length, 0) : 0);
  } finally { fs.closeSync(fd); }
}

function startGuard(cases, folder, mark) {
  const shared = { encoding: 'utf8', windowsHide: true };
  if (process.platform === 'win32') {
    // By full path: Windows looks for a bare program name in the working folder first.
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const input = cases.map(item => `${item.timeoutMs} ${item.maxPrograms} ${ascii(item)}\n`).join('');
    return spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'probe-job.ps1'),
      '-Caller', String(process.pid), '-Node', process.execPath, '-Runner', __filename, '-Folder', folder, '-StopSeconds', String(STOP_MS / 1000)], { ...shared, input });
  }
  // A session of its own, so a stop sent to the caller's group leaves the guard to clean up.
  return spawnSync(process.execPath, [__filename, 'guard', folder, String(process.pid), mark], { ...shared, detached: true, input: cases.map(item => `${ascii(item)}\n`).join('') });
}

function runProbes(items, limits = {}) {
  if (!['win32', 'linux'].includes(process.platform)) throw new Error(`Probes cannot run on ${process.platform}: nothing here would hold their limits.`);
  const cases = items.map(item => checkedCase(item, limits));
  if (!cases.length) return [];
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-probe-'));
  const mark = crypto.randomUUID();
  try {
    const guard = startGuard(cases, folder, mark);
    const reports = [...String(guard.stdout).matchAll(/^(\d+) (ended|time|programs) (\d+)\r?$/gm)];
    const left = reports.reduce((sum, report) => sum + Number(report[3]), 0);
    if (guard.status !== 0 || reports.length !== cases.length) {
      // The Windows job empties when its guard ends; on Linux a guard that failed is made good here.
      const still = process.platform === 'linux' ? new CasePrograms(mark).stop() : left;
      throw new Error(`The probe guard failed${still ? ` and ${still} programs still run` : ', and nothing it started still runs'}: ${String(guard.error?.message || guard.stderr || `exit ${guard.status ?? guard.signal}`).trim()}`);
    }
    if (left) throw new Error(`${left} programs a probe started still run, or ended too fast to be read, after ${STOP_MS / 1000} seconds of stopping them.`);
    return reports.map(([, index, ended]) => {
      const end = ended === 'ended' ? JSON.parse(fs.readFileSync(outputOf(folder, index, 'end'), 'utf8')) : {};
      return { status: end.status ?? null, signal: end.signal ?? null, error: end.error ?? null, stopped: ended === 'ended' ? null : ended, stdout: readOutput(outputOf(folder, index, 'out')), stderr: readOutput(outputOf(folder, index, 'err')) };
    });
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}

const runProbe = (item, limits = {}) => runProbes([item], limits)[0];

// ---- Command line ----

function main(argv) {
  if (argv[0] === 'guard') return guardOnLinux(argv[1], Number(argv[2]), argv[3]);
  if (argv[0] === 'start') return startInJob(argv[1], argv[2]);
  const split = argv.indexOf('--');
  const [secondsFlag, seconds, programsFlag, programs] = argv;
  if (split !== 4 || secondsFlag !== '--seconds' || programsFlag !== '--programs' || !argv[5]) throw new Error('Usage: probe-runner.cjs --seconds <n> --programs <n> -- <program> [argument ...]');
  const result = runProbe({ file: argv[5], args: argv.slice(6) }, { timeoutMs: Number(seconds) * 1000, maxPrograms: Number(programs) });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.stopped) process.stderr.write(`Stopped with everything it started: it passed its ${result.stopped === 'time' ? `time limit of ${seconds} seconds` : `limit of ${programs} programs at once`}.\n`);
  if (result.error) process.stderr.write(`${result.error}\n`);
  process.exitCode = result.stopped ? 124 : result.status ?? 1;
  return undefined;
}

if (require.main === module) {
  Promise.resolve().then(() => main(process.argv.slice(2))).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 2; });
}

module.exports = { runProbe, runProbes };
