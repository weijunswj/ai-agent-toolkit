'use strict';

// The GitHub reads of one programme command side by side where they do not wait for each other, all through `gh`. The
// failure it prevents: a command made twenty and more calls one after another for one save, each a start of `gh` and a
// wait for GitHub, so a save took a quarter of a minute on a quiet computer and minutes on a full one.
//
// `sideCalls(transport, runner)` is the transport with one more way to call: `ahead(reads)` starts reads a command is
// about to make, those that one GraphQL call can answer as one (programme-joined-reads.cjs). The command's own `request`
// for the same read then takes that answer, once. It is a hint and never an answer of its own: a read nobody started, one
// that got no good answer, and any second read of the same thing are made when they are asked for. Every write is the
// transport's own, in its turn, and first drops every answer not taken yet, so no read started before a write is ever
// taken after it. A transport without `ahead` (a refresh pass's, the cloud sweep's) makes every call in its turn: callers
// use `readAhead`, which works on both.
//
// The runner starts one read and returns the function that waits for its answer (`GhThread`).

const { execFile } = require('node:child_process');
const { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData } = require('node:worker_threads');
const { ProgrammeError } = require('./resolve-executable.cjs');
const { joinReads } = require('./programme-joined-reads.cjs');

const WORKER_KIND = 'toolkit-programme-side-calls';
// Calls that run at once: many starts of `gh` together slow each other and every other chat on a full computer.
const AT_ONCE = 4;
// How long the thread may take to come up before its calls are made in turn instead.
const START_MS = 10 * 1000;
// A started call may wait for others' turns first, each up to its own limit; past that the thread itself is stuck.
const TURNS = 5;
// The thread's state: not up yet, up, or given up on before it came up (it then makes no call).
const [COMING, UP, GIVEN_UP] = [0, 1, 2];

// Whether a call only reads: a GET, a HEAD or a GraphQL call that is no mutation.
function readsOnly(method, endpoint, body) {
  const verb = String(method || '').toUpperCase();
  if (verb === 'GET' || verb === 'HEAD') return true;
  return endpoint === 'graphql' && !/^\s*mutation\b/.test(String(body?.query || ''));
}
const keyOf = (method, endpoint, body) => JSON.stringify([String(method).toUpperCase(), endpoint, body ?? null]);

function sideCalls(transport, runner) {
  const waiting = new Map();
  const keep = (call, answer) => { const key = keyOf(...call); waiting.set(key, [...(waiting.get(key) || []), answer]); };
  // The good answer of a read started ahead, or null. One that ran into its time limit is said, not waited for again.
  const taken = call => {
    const answer = waiting.get(keyOf(...call))?.shift();
    if (!answer) return null;
    try {
      const response = answer();
      return response && response.status < 500 ? response : null;
    } catch (error) {
      if (!error.code || error.details?.timed_out === true) throw error;
      return null;
    }
  };
  return Object.assign(Object.create(transport), {
    ahead(reads) {
      for (const [method, endpoint, body] of reads) if (!readsOnly(method, endpoint, body)) throw new TypeError(`${method} ${endpoint} is no read, so it is never started ahead.`);
      // A read started again gives its newer answers only.
      for (const read of reads) waiting.delete(keyOf(...read));
      const { joined, alone } = joinReads(reads);
      if (joined) {
        const answer = runner.start(...joined.call);
        let said = null;
        joined.reads.forEach((read, at) => keep(read, () => { said ||= joined.answers(answer()); return said[at]; }));
      }
      for (const read of alone) keep(read, runner.start(...read));
    },
    request(...call) {
      if (!readsOnly(...call)) waiting.clear();
      return taken(call) || transport.request(...call);
    },
  });
}

function readAhead(transport, reads) { if (typeof transport.ahead === 'function') transport.ahead(reads); }

// Runs `gh` from a thread of its own, since the command's code waits in place and could not see an answer come.
class GhThread {
  #transport;
  #startMs;
  #state = null;
  #port = null;
  #results = new Map();
  #next = 0;

  // `transport` is the GitHubTransport whose `gh`, time limit and reading of an answer are used. `startMs` is for tests.
  constructor({ transport, startMs = START_MS }) {
    this.#transport = transport;
    this.#startMs = startMs;
  }

  #open() {
    if (this.#port) return;
    const state = new Int32Array(new SharedArrayBuffer(8));
    const { port1, port2 } = new MessageChannel();
    try {
      const thread = new Worker(__filename, { workerData: { kind: WORKER_KIND, state, port: port2 }, transferList: [port2] });
      // Never what keeps the command running: whatever was not waited for ends with it.
      thread.unref();
      thread.on('error', () => { /* its calls time out, or were never started */ });
    } catch { Atomics.store(state, 1, GIVEN_UP); }
    this.#state = state;
    this.#port = port1;
  }

  start(method, endpoint, body) {
    this.#open();
    const id = this.#next;
    this.#next += 1;
    const [file, args, { input, ...options }] = this.#transport.command(method, endpoint, body);
    const until = Date.now() + this.#startMs + TURNS * options.timeout;
    this.#port.postMessage({ id, file, args, input, options });
    return () => {
      if (!this.#up()) throw new ProgrammeError('GH_FAILED', 'gh could not be started.');
      return this.#transport.answered(this.#wait(id, until));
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
      if (left <= 0) return { error: { message: 'this computer ran out of time', code: 'ETIMEDOUT' } };
      Atomics.wait(this.#state, 0, seen, left);
    }
  }
}

// One run of a program, as spawnSync would give it: { status, stdout, stderr } or { error }.
function run({ file, args, input, options }) {
  return new Promise(resolve => {
    try {
      const child = execFile(file, args, options, (error, stdout, stderr) => {
        const code = error?.code;
        if (typeof code === 'string') resolve({ error: { message: error.message, code } });
        else if (error?.killed) resolve({ error: { message: 'no answer came in time', code: 'ETIMEDOUT' } });
        else resolve({ status: error ? code ?? null : 0, stdout, stderr });
      });
      child.stdin?.on('error', () => { /* a program that ended without reading its input says why itself */ });
      child.stdin?.end(input);
    } catch (error) { resolve({ error: { message: error.message, code: error.code } }); }
  });
}

// The thread: runs the calls in the order they came, at most AT_ONCE together, and posts back what became of each.
function serve({ state, port }) {
  if (Atomics.compareExchange(state, 1, COMING, UP) !== COMING) { port.close(); return; }
  Atomics.notify(state, 1);
  const queue = [];
  let running = 0;
  const answer = async ({ id, ...wanted }) => {
    port.postMessage({ id, result: await run(wanted) });
    Atomics.add(state, 0, 1);
    Atomics.notify(state, 0);
  };
  const next = () => {
    while (running < AT_ONCE && queue.length) {
      running += 1;
      answer(queue.shift()).finally(() => { running -= 1; next(); });
    }
  };
  port.on('message', call => { queue.push(call); next(); });
}
if (!isMainThread && workerData && workerData.kind === WORKER_KIND) serve(workerData);

// The transport of one command: its reads side by side on a computer. A pass, which counts and times each request, the
// cloud sweep (both `inTurn`) and a transport a test brings without a `runner` make every call in its turn.
function commandTransport(transport, { inTurn, given, runner = given ? null : new GhThread({ transport }) }) {
  return inTurn || !runner ? transport : sideCalls(transport, runner);
}

module.exports = Object.freeze({ sideCalls, commandTransport, readAhead, readsOnly, GhThread, AT_ONCE });
