'use strict';

// GitHub calls of one programme command without a program start each, and side by side where they do not wait for each
// other. The failure it prevents: a command started `gh` once per call, twenty and more in a row for one save. A start is
// a tenth of a second on a quiet computer and several seconds on a full one, so with a few chats at work one save took
// minutes.
//
// `sideCalls(transport, runner)` is the transport with its calls made by the runner, and two more ways to call:
// - `ahead(reads)` starts reads a command is about to make. The command's own `request` for the same read then takes
//   that answer, once. It is a hint and never an answer of its own: a read nobody started, one that GitHub answered with
//   a server error, and any second read of the same thing are made when they are asked for.
// - `begin(method, endpoint, body)` starts one write and returns the function that waits for its answer.
// A write, by either way, first drops every answer not taken yet, so no read started before a write is ever taken
// after it. What the runner could not start, and a read it lost the answer to, goes through the transport (`gh`) instead;
// a write that may have reached GitHub never goes out twice. A transport without these two (a refresh pass's, the cloud
// sweep's) makes every call in its turn: callers use `readAhead` and `beginWrite`, which work on both.
//
// The runner starts one call and returns the function that waits for its answer (`GitHubThread`).

const { spawn } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData } = require('node:worker_threads');
const { ProgrammeError } = require('./resolve-executable.cjs');

const WORKER_KIND = 'toolkit-programme-side-calls';
const API = 'https://api.github.com/';
// The most answers waiting to be taken at once, so one command never sends GitHub a crowd of calls.
const MAX_AHEAD = 12;
// How long the thread may take to come up, and `gh` to give the sign-in, before the calls go through `gh`.
const START_MS = 10 * 1000;
const SIGN_IN_MS = 60 * 1000;
// Time past a call's own limit for the thread to stop it and say so on a full computer.
const REPORT_GRACE_MS = 30 * 1000;
const MAX_BYTES = 64 * 1024 * 1024;
// A GitHub token as `gh auth token` prints it, alone on its line.
const TOKEN = /^[A-Za-z0-9_.-]{20,1000}$/;
// The thread's state: not up yet, up, or given up on before it came up (it then makes no call).
const [COMING, UP, GIVEN_UP] = [0, 1, 2];

// Whether a call only reads: a GET, a HEAD or a GraphQL call that is no mutation.
function readsOnly(method, endpoint, body) {
  const verb = String(method || '').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  return endpoint === 'graphql' && !/^\s*mutation\b/.test(String(body?.query || ''));
}
const keyOf = (method, endpoint, body) => JSON.stringify([String(method).toUpperCase(), endpoint, body ?? null]);
const timedOut = error => error.details?.timed_out === true;

function sideCalls(transport, runner) {
  const waiting = new Map();
  let count = 0;
  const forget = () => { waiting.clear(); count = 0; };
  const take = key => {
    const kept = waiting.get(key);
    if (!kept?.length) return null;
    count -= 1;
    return kept.shift();
  };
  // The answer of a started call, or the transport's own call where that cannot make a write twice.
  const settle = (answer, call) => {
    try { return answer(); } catch (error) {
      if (error.notStarted === true || (error.code && !timedOut(error) && readsOnly(...call))) return transport.request(...call);
      throw error;
    }
  };
  return Object.assign(Object.create(transport), {
    ahead(reads) {
      for (const [method, endpoint, body] of reads) {
        if (!readsOnly(method, endpoint, body)) throw new TypeError(`${method} ${endpoint} is no read, so it is never started ahead.`);
        if (count >= MAX_AHEAD) return;
        const key = keyOf(method, endpoint, body);
        waiting.set(key, [...(waiting.get(key) || []), runner.start(method, endpoint, body)]);
        count += 1;
      }
    },
    request(...call) {
      if (!readsOnly(...call)) forget();
      const started = take(keyOf(...call));
      const response = started && settle(started, call);
      return response && response.status < 500 ? response : settle(runner.start(...call), call);
    },
    begin(...call) {
      forget();
      const answer = runner.start(...call);
      return () => settle(answer, call);
    },
  });
}

function readAhead(transport, reads) { if (typeof transport.ahead === 'function') transport.ahead(reads); }

// Starts a write, or makes it at once on a transport that calls in turn; either way the returned function gives its
// answer or throws what it threw.
function beginWrite(transport, method, endpoint, body) {
  if (typeof transport.begin === 'function') return transport.begin(method, endpoint, body);
  let response; let failed = null;
  try { response = transport.request(method, endpoint, body); } catch (error) { failed = error; }
  return () => { if (failed) throw failed; return response; };
}

// GitHub's API from a thread of its own, since the command's code waits in place and could not see an answer come. The
// thread asks `gh` once for the sign-in `gh` would use, keeps it to itself and sends it to `api` alone: a call that names
// another host, and an answer that points elsewhere (3xx), are left to `gh`.
class GitHubThread {
  #transport;
  #startMs;
  #api;
  #state = null;
  #port = null;
  #results = new Map();
  #next = 0;

  // `transport` is the GitHubTransport whose `gh`, time limit and form of answer are used. `startMs` and `api` are for tests.
  constructor({ transport, startMs = START_MS, api = API }) {
    this.#transport = transport;
    this.#startMs = startMs;
    this.#api = api;
  }

  // The thread for this computer, or null where another host or a proxy is set, which only `gh` follows.
  static on({ transport, environment }) {
    const host = environment.GH_HOST;
    return (host && host.toLowerCase() !== 'github.com') || environment.HTTPS_PROXY || environment.https_proxy ? null : new GitHubThread({ transport }).open();
  }

  // Brings the thread up, so the sign-in is read while the command does other work.
  open() {
    if (this.#port) return this;
    const state = new Int32Array(new SharedArrayBuffer(8));
    const { port1, port2 } = new MessageChannel();
    try {
      const thread = new Worker(__filename, { workerData: { kind: WORKER_KIND, state, port: port2, ghPath: this.#transport.ghPath, api: this.#api }, transferList: [port2] });
      // Never what keeps the command running: whatever was not waited for ends with it.
      thread.unref();
      thread.on('error', () => { /* its calls time out, or were never started */ });
    } catch { Atomics.store(state, 1, GIVEN_UP); }
    this.#state = state;
    this.#port = port1;
    return this;
  }

  start(method, endpoint, body, { timeoutMs = this.#transport.timeoutMs } = {}) {
    this.open();
    const id = this.#next;
    this.#next += 1;
    const timeout = Math.max(1, Math.floor(Math.min(this.#transport.timeoutMs, timeoutMs)));
    const until = Date.now() + this.#startMs + SIGN_IN_MS + timeout + REPORT_GRACE_MS;
    this.#port.postMessage({ id, method: String(method).toUpperCase(), endpoint, reads: readsOnly(method, endpoint, body), input: body === undefined ? null : JSON.stringify(body), timeout });
    return () => {
      const result = this.#up() ? this.#wait(id, until) : { notStarted: true };
      if (result.notStarted) throw Object.assign(new Error('the call was not started'), { code: 'NOT_STARTED', notStarted: true });
      if (result.error) throw new ProgrammeError('GH_FAILED', `GitHub gave no answer: ${result.error.message}`, { timed_out: result.error.code === 'ETIMEDOUT' });
      return this.#transport.response(result);
    };
  }

  // Whether the thread came up in time. One given up on never makes a call afterwards.
  #up() {
    if (Atomics.load(this.#state, 1) === COMING) Atomics.wait(this.#state, 1, COMING, this.#startMs);
    return Atomics.compareExchange(this.#state, 1, COMING, GIVEN_UP) === UP;
  }

  #wait(id, until) {
    for (;;) {
      const seen = Atomics.load(this.#state, 0);
      for (let found = receiveMessageOnPort(this.#port); found; found = receiveMessageOnPort(this.#port)) this.#results.set(found.message.id, found.message.result);
      if (this.#results.has(id)) {
        const result = this.#results.get(id);
        this.#results.delete(id);
        return result;
      }
      const left = until - Date.now();
      if (left <= 0) return { error: { message: 'none came in time', code: 'ETIMEDOUT' } };
      Atomics.wait(this.#state, 0, seen, left);
    }
  }
}

// The sign-in `gh` uses for github.com, or null. It never leaves the thread that asked.
function signIn(ghPath) {
  return new Promise(resolve => {
    const child = spawn(ghPath, ['auth', 'token', '--hostname', 'github.com'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: SIGN_IN_MS });
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; });
    child.on('error', () => resolve(null));
    child.on('close', code => resolve(code === 0 && TOKEN.test(text.trim()) ? text.trim() : null));
  });
}

// One call: { status, headers, text } as GitHub answered; { notStarted } when nothing was sent, or GitHub answered with
// another address; { error } when a sent call got no full answer.
function call({ api, token, agent }, { method, endpoint, reads, input, timeout }) {
  return new Promise(resolve => {
    let sent = false; let request = null; let timer = null;
    const done = result => { clearTimeout(timer); resolve(result); };
    const fail = error => { done(sent ? { error: { message: error.message, code: error.code || 'EFAILED' } } : { notStarted: true }); request?.destroy(); };
    try {
      const url = new URL(endpoint, api);
      if (url.origin !== new URL(api).origin) { done({ notStarted: true }); return; }
      const plain = url.protocol === 'http:';
      request = (plain ? http : https).request(url, {
        // A write gets a connection of its own: GitHub may close one kept open just as the write goes out.
        method, agent: reads ? agent : false,
        headers: {
          Authorization: `token ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ai-agent-toolkit', 'Accept-Encoding': 'gzip',
          ...(input === null ? {} : { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(input) }),
        },
      });
      timer = setTimeout(() => { sent = true; fail(Object.assign(new Error('none came in time'), { code: 'ETIMEDOUT' })); }, timeout);
      const connected = () => { sent = true; };
      request.on('socket', socket => { if (socket.connecting) socket.once(plain ? 'connect' : 'secureConnect', connected); else connected(); });
      request.on('error', fail);
      request.on('response', response => {
        const body = response.headers['content-encoding'] === 'gzip' ? response.pipe(zlib.createGunzip()) : response;
        const chunks = [];
        let bytes = 0;
        response.on('error', fail);
        if (body !== response) body.on('error', fail);
        body.on('data', chunk => { bytes += chunk.length; if (bytes > MAX_BYTES) fail(new Error('its answer was too large')); else chunks.push(chunk); });
        body.on('end', () => done(response.statusCode >= 300 && response.statusCode < 400 ? { notStarted: true }
          : { status: response.statusCode, headers: Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name, String(value)])), text: Buffer.concat(chunks).toString('utf8') }));
      });
      request.end(input ?? undefined);
    } catch (error) { fail(error); }
  });
}

// The thread: sends each call as its message comes, once the sign-in is read, and posts back what became of it.
function serve({ state, port, ghPath, api }) {
  if (Atomics.compareExchange(state, 1, COMING, UP) !== COMING) { port.close(); return; }
  Atomics.notify(state, 1);
  const signedIn = signIn(ghPath);
  const agent = new (api.startsWith('http:') ? http : https).Agent({ keepAlive: true });
  port.on('message', async ({ id, ...wanted }) => {
    const token = await signedIn;
    const result = token ? await call({ api, token, agent }, wanted) : { notStarted: true };
    port.postMessage({ id, result });
    Atomics.add(state, 0, 1);
    Atomics.notify(state, 0);
  });
}
if (!isMainThread && workerData && workerData.kind === WORKER_KIND) serve(workerData);

module.exports = Object.freeze({ sideCalls, readAhead, beginWrite, readsOnly, GitHubThread, MAX_AHEAD });
