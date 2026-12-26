'use strict';

// Starts a program and waits for it, so that its end is seen when it ends. Two things can keep a finished
// program from being seen as finished:
//
// 1. Node.js itself. At its end it waits for its own background threads, and one that is compiling can be waiting
//    for a memory clean-up that only the ending program could do (nodejs/node issues 64274 and 67596). Every line is
//    printed, and the program never ends. process.exit(), an uncaught error and a natural end all wait like that. So
//    Toolkit's own programs run with NO_BACKGROUND_WORK: by V8's source it stops V8's background jobs. That is the
//    whole case for it. The tests prove that the flag reaches the program, not that it cures a hang seen by chance.
//    Remove the flag once every supported Node.js release has the fix (nodejs/node pull 66171).
// 2. A program it left running, which holds its output open: a start that reads through pipes waits for that one
//    too. So the output goes to two files, which nobody has to close.
//
// What a program says can hold a password, such as one in an address git repeats. So the files have no name while the
// program runs: nobody else can open them, and the system takes them away with the last program that holds them, also
// when this one is stopped halfway.
//
// On a full disk those files take no more words, and most programs then still end as if all was said. So the caller is
// told (`wordsMissing`, runToEnd): an exit code stays what it is, and words that may be missing are never taken for all
// there was. Seen is a disk that is still full when the program has ended, not one that was full for a moment only.
//
// Loads nothing but Node's own modules: session-start hooks use it while the Toolkit checkout may be moving.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const NO_BACKGROUND_WORK = '--single-threaded';
// The most a program can give through pipes, where no folder for the files can be made.
const PIPE_LIMIT = 1 << 28;
// The room each file must still have once the program has ended. Where there is this much, only a single write larger
// than this can have found too little.
const ROOM = 1 << 20;

// The arguments to start a program with. NODE_OPTIONS refuses the flag, so each start has to name it.
const argumentsFor = (command, args) => (command === process.execPath ? [NO_BACKGROUND_WORK, ...args] : args);

// Two files of its own for what a program writes to its output and its error output, open and without a name.
class OutputFiles {
  #folder; #open = [];
  constructor() {
    this.#folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-output-'));
    try {
      for (const name of ['stdout', 'stderr']) {
        const file = path.join(this.#folder, name);
        this.#open.push(fs.openSync(file, 'w+', 0o600));
        fs.unlinkSync(file);
      }
    } catch (error) { this.close(); throw error; }
    this.#removeFolder();
  }

  get stdio() { return [...this.#open]; }

  // The text of each, and the reason some of it may be missing, or ''. The room is tried after both were read.
  read() {
    let lost = '';
    const tried = (work) => { try { return work(); } catch (error) { lost ||= error.code || error.message; return ''; } };
    const [stdout, stderr] = this.#open.map((open) => tried(() => wholeText(open)));
    for (const open of this.#open) tried(() => tryRoom(open));
    return { stdout, stderr, lost };
  }

  close() {
    for (const open of this.#open.splice(0)) fs.closeSync(open);
    this.#removeFolder();
  }

  // On a disk where a name goes only once its file is closed, the first try finds the folder in use.
  #removeFolder() {
    try { fs.rmSync(this.#folder, { recursive: true, force: true }); } catch { /* an empty folder stays */ }
  }
}

// From its start, wherever the program that wrote it left off.
function wholeText(open) {
  const bytes = Buffer.alloc(fs.fstatSync(open).size);
  let at = 0;
  for (let read = -1; read && at < bytes.length; at += read) read = fs.readSync(open, bytes, at, bytes.length - at, at);
  return bytes.toString('utf8', 0, at);
}

// Throws where the disk does not take ROOM more behind what the file holds.
function tryRoom(open) {
  const wrote = fs.writeSync(open, Buffer.alloc(ROOM), 0, ROOM, fs.fstatSync(open).size);
  if (wrote < ROOM) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
}

function outputFiles() {
  try { return new OutputFiles(); } catch { return null; }
}

// As spawnSync with text output: { status, signal, error, stdout, stderr }, and `wordsMissing`: a sentence to show with
// the exit code when some of the output may be missing, else ''. `input` is the text for its input, which
// is empty without one. `inherit: true` hands on this program's own input and output, and gives no text back.
// `readOnly: true` is for a run that must write nothing, a file in the temp folder included, and that starts nothing
// which stays: its output comes through pipes. So it does where no folder for the files can be made. Pipes give all of
// the output as well, but a program left running delays them.
function runToEnd(command, args, { inherit = false, readOnly = false, input, ...options } = {}, { files = inherit || readOnly ? null : outputFiles() } = {}) {
  const start = (stdio, more) => spawnSync(command, argumentsFor(command, args), { windowsHide: true, ...options, ...more, stdio });
  if (inherit) return start('inherit');
  const stdin = input === undefined ? 'ignore' : 'pipe';
  const text = { input, encoding: 'utf8', maxBuffer: PIPE_LIMIT };
  if (!files) return { ...start([stdin, 'pipe', 'pipe'], text), wordsMissing: '' };
  try {
    const result = start([stdin, ...files.stdio], text);
    const { stdout, stderr, lost } = files.read();
    const ended = result.status === null ? 'It was stopped' : `It ended with exit code ${result.status}`;
    const wordsMissing = lost && result.pid ? `${ended}, but some or all of what it said may be missing: the disk with the temp folder could not keep it (${lost}).` : '';
    return { ...result, stdout, stderr, wordsMissing };
  } finally { files.close(); }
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

// How long a program that is done waits for its reader to take the last of its output.
const LAST_WORDS_MS = 10000;

// process.exit(), once what was written is sent: on Linux a pipe takes only so much at a time, and process.exit()
// drops the rest.
function exitWhenWritten(code) {
  const outputs = [process.stdout, process.stderr];
  // One that nobody reads any more is done: its own last write below says so. The other may still be read.
  for (const stream of outputs) stream.on('error', () => {});
  const left = outputs.filter((stream) => stream.writableLength > 0);
  const end = () => process.exit(code);
  if (!left.length) end();
  let open = left.length;
  for (const stream of left) stream.write('', () => { open -= 1; if (!open) end(); });
  setTimeout(end, LAST_WORDS_MS);
}

module.exports = Object.freeze({ argumentsFor, endOnceQuiet, exitWhenWritten, runToEnd });
