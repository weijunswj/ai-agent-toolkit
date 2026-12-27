'use strict';

// Starts the hook test pack's hook processes (repo/scripts/toolkit-hook-pack.cjs) and stops one at its
// timeout, on a thread of its own. The failure it prevents: the pack builds each row's sample repository
// with blocking git runs and copies on its main thread, and on a busy computer those took over 10 seconds.
// A timer on that thread then fired before the finished hook's answer was read, so a hook that had
// answered in time was reported as stopped by the host.
//
// Every start ends one way: with what the hook did, or with an error that names what went wrong. A hook
// that never ran is always an error, never an exit code: a row that expects a silent hook passes on one.

const { spawn } = require('node:child_process');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

// How long after a hook's own timeout its answer may still come, for a full computer that is slow to stop it.
const LATE_MS = 60000;

class HookStarter {
  #newThread; #lateMs; #worker = null; #waiting = new Map(); #next = 0;

  constructor({ thread = () => new Worker(__filename), lateMs = LATE_MS } = {}) { this.#newThread = thread; this.#lateMs = lateMs; }

  // One process: { file, args, input, env, cwd, timeout } to { status, stdout, stderr }, where a null
  // status means it was stopped at its timeout, or ended by the `signal` beside it. Rejects when it could not be
  // started or its answer is lost.
  start({ file, args, input, env, cwd, timeout }) {
    return new Promise((resolve, reject) => {
      const id = this.#next++;
      // The turn after the timer reads the answers that came in while this thread was busy.
      const timer = setTimeout(() => setImmediate(() => this.#settle(id, waiting => waiting.reject(new Error(`the hook gave no answer within ${(timeout + this.#lateMs) / 1000} s`)))), timeout + this.#lateMs);
      this.#waiting.set(id, { resolve, reject, timer });
      try { this.#thread().postMessage({ id, file, args, input, env: { ...env }, cwd, timeout }); } catch (error) { this.#settle(id, waiting => waiting.reject(error)); }
    });
  }

  async close() { await this.#worker?.terminate(); }

  // The first end of a start counts; a late or second answer changes nothing.
  #settle(id, end) {
    const waiting = this.#waiting.get(id);
    if (!waiting) return;
    this.#waiting.delete(id);
    clearTimeout(waiting.timer);
    end(waiting);
  }

  // The running thread, or a new one after the last one ended.
  #thread() {
    if (this.#worker) return this.#worker;
    const worker = this.#newThread();
    worker.on('message', ({ id, result, failure }) => this.#settle(id, waiting => (failure === undefined ? waiting.resolve(result) : waiting.reject(new Error(failure)))));
    // A thread that ends takes its answers with it, so every hook still waited for fails by name.
    const ended = error => {
      if (this.#worker !== worker) return;
      this.#worker = null;
      for (const id of [...this.#waiting.keys()]) this.#settle(id, waiting => waiting.reject(error));
    };
    worker.on('error', error => ended(new Error(`the thread that starts hooks failed: ${error.message}`)));
    worker.on('exit', () => ended(new Error('the thread that starts hooks ended')));
    this.#worker = worker;
    return worker;
  }
}

function runProcess({ file, args, input, env, cwd, timeout }) {
  // Anything thrown here (no memory, too many open files, an input that cannot be written) rejects.
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = '', stopped = false, timer = null;
    // Elsewhere than Windows the shell gets its own process group, so stopping it stops the hook too.
    const child = spawn(file, args, { env, cwd, windowsHide: true, detached: process.platform !== 'win32' });
    child.on('error', error => { if (child.pid === undefined) { clearTimeout(timer); reject(new Error(`the hook could not be started: ${error.message}`)); } else stderr += String(error.message); });
    // Not started: its error follows, and it may have no streams (too many open files).
    if (child.pid === undefined) return;
    timer = setTimeout(() => { stopped = true; stopTree(child); }, timeout);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ status: stopped ? null : code, stdout, stderr, ...(signal && !stopped ? { signal } : {}) }); });
    child.stdin.on('error', () => {});
    try { child.stdin.end(input); } catch (error) { clearTimeout(timer); stopTree(child); throw error; }
  });
}

// A shell's children outlive it when only the shell is stopped, so stop the whole tree. Never waited
// for here: a blocked thread would time the other hooks wrongly. A hook that has ended is sent no stop, though a
// program it started may still hold its output: the system may have given its number to another program.
function stopTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    else process.kill(-child.pid, 'SIGKILL');
  } catch { child.kill('SIGKILL'); }
}

// On Windows, starts the shell a host runs its hooks in once, before the rows of a hook that runs after a tool call. PowerShell's
// first start on a computer took 3 to 12 seconds on GitHub's Windows runners and 0.2 from then on, and in the app such a hook
// never pays for it: the session start and the check before that same call ran in that shell first. Charged to the first rows
// here, it left the after-call check less than the app's 10 seconds, or none (#1546 row 274). The time is printed and counts
// for no row.
const SHELL_START_MS = 60000;
async function startShellsFirst(rows, { hostsOf, shellOf, start, out, clock, platform = process.platform }) {
  if (platform !== 'win32') return;
  for (const host of new Set(rows.filter(row => row.event === 'PostToolUse').flatMap(hostsOf))) {
    const [shell, from] = [shellOf(host), clock()];
    const { status } = await start({ file: shell.file, args: shell.args('exit 0'), input: '', env: process.env, cwd: __dirname, timeout: SHELL_START_MS });
    const seconds = ((clock() - from) / 1000).toFixed(1);
    out.write(`Started the ${host} hook shell once before the first row, as the app has by then: ${status === 0 ? `${seconds} s` : `it failed (${status ?? 'stopped'}) after ${seconds} s, so the first rows may run out of time`}.\n`);
  }
}

if (!isMainThread && parentPort) parentPort.on('message', ({ id, ...hook }) => runProcess(hook).then(result => parentPort.postMessage({ id, result }), error => parentPort.postMessage({ id, failure: error.message })));

module.exports = Object.freeze({ HookStarter, startShellsFirst });
