'use strict';

// Starts the hook test pack's hook processes (repo/scripts/toolkit-hook-pack.cjs) and stops one at its
// timeout, on a thread of its own. The failure it prevents: the pack builds each row's sample repository
// with blocking git runs and copies on its main thread, and on a busy computer those took over 10 seconds.
// A timer on that thread then fired before the finished hook's answer was read, so a hook that had
// answered in time was reported as stopped by the host.

const { spawn } = require('node:child_process');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

class HookStarter {
  #worker = null; #waiting = new Map(); #next = 0;

  // One process: { file, args, input, env, cwd, timeout } to { status, stdout, stderr }, where a null
  // status means it was stopped at its timeout and -1 that it could not be started.
  start({ file, args, input, env, cwd, timeout }) {
    return new Promise((resolve, reject) => {
      const id = this.#next++;
      this.#waiting.set(id, { resolve, reject });
      this.#thread().postMessage({ id, file, args, input, env: { ...env }, cwd, timeout });
    });
  }

  async close() { await this.#worker?.terminate(); }

  #thread() {
    if (this.#worker) return this.#worker;
    this.#worker = new Worker(__filename);
    this.#worker.on('message', ({ id, result }) => { this.#waiting.get(id).resolve(result); this.#waiting.delete(id); });
    // A thread that ends takes its answers with it, so every hook still waited for fails by name.
    const ended = error => { for (const { reject } of this.#waiting.values()) reject(error); this.#waiting.clear(); };
    this.#worker.on('error', ended);
    this.#worker.on('exit', () => ended(new Error('the thread that starts hooks ended')));
    return this.#worker;
  }
}

function runProcess({ file, args, input, env, cwd, timeout }) {
  return new Promise(resolve => {
    let child;
    // Elsewhere than Windows the shell gets its own process group, so stopping it stops the hook too.
    try { child = spawn(file, args, { env, cwd, windowsHide: true, detached: process.platform !== 'win32' }); } catch (error) { resolve({ status: -1, stdout: '', stderr: String(error.message) }); return; }
    let stdout = '', stderr = '', stopped = false;
    const timer = setTimeout(() => { stopped = true; stopTree(child); }, timeout);
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { stderr += String(error && error.message); });
    child.on('close', code => { clearTimeout(timer); resolve({ status: stopped ? null : code, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// A shell's children outlive it when only the shell is stopped, so stop the whole tree. Never waited
// for here: a blocked thread would time the other hooks wrongly.
function stopTree(child) {
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
}

if (!isMainThread && parentPort) parentPort.on('message', async ({ id, ...hook }) => parentPort.postMessage({ id, result: await runProcess(hook) }));

module.exports = Object.freeze({ HookStarter });
