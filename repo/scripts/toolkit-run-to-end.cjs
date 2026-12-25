'use strict';

// Starts a program and waits for it, so that its end is seen when it ends. Two things can keep a finished
// program from being seen as finished:
//
// 1. Node.js itself. At its end it waits for its own background threads, and one that is compiling can be waiting
//    for a memory clean-up that only the ending program could do (nodejs/node issue 64274). Every line is printed,
//    and the program never ends. process.exit(), an uncaught error and a natural end all wait like that. So
//    Toolkit's own programs run with no background work (NO_BACKGROUND_WORK). Remove the flag once every
//    supported Node.js release has the fix (nodejs/node pull 66171).
// 2. A program it left running, which holds its output open: a start that reads through pipes waits for that one
//    too. So the output goes to two files, which nobody has to close.
//
// Loads nothing but Node's own modules: session-start hooks use it while the Toolkit checkout may be moving.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const NO_BACKGROUND_WORK = '--single-threaded';
// The most a program can give through pipes, where no folder for the files can be made.
const PIPE_LIMIT = 1 << 28;

// The arguments to start a program with. NODE_OPTIONS refuses the flag, so each start has to name it.
const argumentsFor = (command, args) => (command === process.execPath ? [NO_BACKGROUND_WORK, ...args] : args);

// Two files of its own for what a program writes to its output and its error output.
class OutputFiles {
  #folder; #files;
  constructor() {
    this.#folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-output-'));
    this.#files = ['stdout', 'stderr'].map((name) => {
      const file = path.join(this.#folder, name);
      return { file, open: fs.openSync(file, 'w+', 0o600) };
    });
  }

  get stdio() { return this.#files.map(({ open }) => open); }

  read() { return this.#files.map(({ file }) => fs.readFileSync(file, 'utf8')); }

  remove() {
    for (const { open } of this.#files) { fs.ftruncateSync(open); fs.closeSync(open); }
    // A program that is left can hold the empty files a while longer.
    try { fs.rmSync(this.#folder, { recursive: true, force: true }); } catch { /* two empty files stay in the temp folder */ }
  }
}

function outputFiles() {
  try { return new OutputFiles(); } catch { return null; }
}

// As spawnSync with text output: { status, signal, error, stdout, stderr }. `input` is the text for its input, which
// is empty without one. `inherit: true` hands on this program's own input and output, and gives no text back.
// With no folder for the files the output comes through pipes: right as well, but a program left running delays it.
function runToEnd(command, args, { inherit = false, input, ...options } = {}, { files = inherit ? null : outputFiles() } = {}) {
  const start = (stdio, more) => spawnSync(command, argumentsFor(command, args), { windowsHide: true, ...options, ...more, stdio });
  if (inherit) return start('inherit');
  const stdin = input === undefined ? 'ignore' : 'pipe';
  const text = { input, encoding: 'utf8', maxBuffer: PIPE_LIMIT };
  if (!files) return start([stdin, 'pipe', 'pipe'], text);
  try {
    const result = start([stdin, ...files.stdio], text);
    const [stdout, stderr] = files.read();
    return { ...result, stdout, stderr };
  } finally { files.remove(); }
}

// How long the output of a program that has ended must stay still before it is taken as whole.
const QUIET_MS = 2000;
// How often a wait starts again because more came. A pipe holds little, so by then all that comes is from others.
const MOST_WAITS = 10;

// For a program started with spawn(), whose 'close' waits for everyone who holds its output: once it has ended and
// nothing more came for QUIET_MS, its output is closed here. What the program itself wrote lies ready to be read when
// it ends, so a wait that found nothing, and one more look at the output after it, have it all.
function endOnceQuiet(child, { quietMs = QUIET_MS } = {}) {
  const outputs = child.stdio.filter((stream) => stream?.readable);
  let came = false;
  let waits = 0;
  for (const stream of outputs) stream.on('data', () => { came = true; });
  const wait = () => {
    came = false;
    waits += 1;
    setTimeout(() => setImmediate(() => {
      if (came && waits < MOST_WAITS) return wait();
      for (const stream of outputs) stream.destroy();
    }), quietMs).unref();
  };
  child.on('exit', wait);
}

module.exports = Object.freeze({ argumentsFor, endOnceQuiet, runToEnd });
