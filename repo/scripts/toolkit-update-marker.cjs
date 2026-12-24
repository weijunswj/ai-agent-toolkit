'use strict';

// Keeps a reader in a hook that runs at the same session start from ever reading a half-written
// Toolkit checkout. Claude Code runs the session-start hooks in parallel and runs Toolkit in place
// from the managed checkout, so while the bridge hook switches or fast-forwards that checkout, the
// governance hook may be loading its modules and rules from it.
//
// Two markers sit beside the hub snapshot directory (next to update.lock), each holding only a
// process id and its start times:
//   update.tree-moving     the bridge holds it while git moves the checkout's files.
//   update.readers/<id>    each reader holds one for its whole run.
// Each side writes its own marker first and then looks for the other's, so at least one of two
// that start together sees the other. The mover then waits for the readers to finish, and a reader
// that finds a move steps back and waits for it to end. Neither waits more than WAIT_MS: a move
// still held off then does not run (the update runs at the next session start), and a reader still
// held off reads nothing. A marker from an exited process holds no one. One older than STALE_MS holds only while
// the program that wrote it is proved to run still (toolkit-process-owner.cjs), however old it is by then: when
// that cannot be read, or not within READ_MS, it is taken as left over, so no session waits on a guess.
// Accepted gap: the Claude Code session start's catch-up of the user's own checkout
// (toolkit-repo-catchup.cjs) runs inside its read, so a long move of a large repository can hold the
// bridge's update off past WAIT_MS; that update then runs at the next session start.
// Loads nothing but Node's own modules and toolkit-process-owner.cjs, which loads nothing else either.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ProcessOwner } = require('./toolkit-process-owner.cjs');

const MARKER_NAME = 'update.tree-moving';
const READERS_NAME = 'update.readers';
// Toolkit's own checkout moves and reads take well under a second (a session start's catch-up of a large user
// repository, or a computer at full load, can take longer), so a marker older than this may be left over from a
// killed run: only then is its process asked about.
const STALE_MS = 2 * 60 * 1000;
const WAIT_MS = 15 * 1000;
// The most one wait spends reading whether old markers' programs still run, all of them together.
const READ_MS = 5 * 1000;
const POLL_MS = 100;
const processes = new ProcessOwner();

function defaultControlRoot(environment = process.env) {
  const home = (process.platform === 'win32' ? environment.USERPROFILE : environment.HOME) || os.homedir();
  return path.join(home, '.ai-agent-toolkit');
}

function markerPath(controlRoot) {
  return path.join(controlRoot, MARKER_NAME);
}

function readersPath(controlRoot) {
  return path.join(controlRoot, READERS_NAME);
}

function timing({ now = () => Date.now(), sleep = sleepSync, owners = processes, reading = { leftMs: READ_MS } } = {}) {
  return { now, sleep, owners, reading };
}

// Writes this process's marker; best effort, so a write failure leaves things as before markers existed.
function writeMarker(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ pid: process.pid, started_at: new Date().toISOString(), process_started: processes.mark() })}\n`);
    return true;
  } catch { return false; }
}

function removeMarker(file) {
  try { fs.rmSync(file, { force: true }); } catch { /* a leftover marker goes stale */ }
}

// What a marker means now: { holds, left }. `left` is its text when its program is proved gone, so it can be removed.
// A young one holds while its number is in use, or while it is still being written. An old one holds only when its
// program is proved to run; one with no usable number or start (half-written, or from an older Toolkit) does not.
function look(file, { now, owners, reading }, deadline) {
  let stat, text, body;
  try { stat = fs.statSync(file); text = fs.readFileSync(file, 'utf8'); } catch (error) { return { holds: Boolean(stat) && error.code !== 'ENOENT' && !isOld(stat, now) }; }
  const old = isOld(stat, now);
  try { body = JSON.parse(text); } catch { return { holds: !old }; }
  if (old && !body?.process_started) return { holds: false };
  const at = now();
  // Whole milliseconds: Node.js refuses to start a program with any other limit.
  const owner = owners.liveness(body, { ask: old, limitMs: Math.floor(Math.min(reading.leftMs, deadline - at)) });
  reading.leftMs -= now() - at;
  if (owner === 'dead') return { holds: false, left: text };
  return { holds: old ? owner === 'alive' : true };
}

// A file just written can be a moment ahead of this clock.
const isOld = (stat, now) => Math.abs(now() - stat.mtimeMs) > STALE_MS;

// Runs fn while holding the moving marker, once no reader is reading; returns fn's result, or null
// when readers still held the move off after `timeoutMs` (fn then did not run).
function whileTreeMoves(controlRoot, fn, options = {}) {
  const clock = timing(options);
  const file = markerPath(controlRoot);
  const written = writeMarker(file);
  const deadline = clock.now() + (options.timeoutMs ?? WAIT_MS);
  try {
    // A reader removing a crashed update's marker can take this one that replaced it. It does so only while its own
    // marker is there, so once the readers are done, a marker put back stays.
    do {
      if (written && !readersDone(controlRoot, deadline, clock)) return null;
    } while (written && !fs.existsSync(file) && writeMarker(file));
    return fn();
  } finally { if (written) removeMarker(file); }
}

function readersDone(controlRoot, deadline, clock) {
  const folder = readersPath(controlRoot);
  for (;;) {
    let busy = false;
    let names = [];
    try { names = fs.readdirSync(folder); } catch { return true; }
    for (const name of names) {
      const file = path.join(folder, name);
      if (look(file, clock, deadline).holds) busy = true;
      else removeMarker(file);
    }
    if (!busy) return true;
    if (clock.now() >= deadline) return false;
    clock.sleep(POLL_MS);
  }
}

// Runs fn while holding a reader marker, once no move is running: { steady: true, value } with
// fn's result, or { steady: false } when a move was still running after `timeoutMs` (fn did not run).
function whileReading(controlRoot, fn, options = {}) {
  const clock = timing(options);
  const deadline = clock.now() + (options.timeoutMs ?? WAIT_MS);
  const file = path.join(readersPath(controlRoot), `${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  for (;;) {
    const written = writeMarker(file);
    const moving = look(markerPath(controlRoot), clock, deadline);
    if (!moving.holds) {
      if (written && moving.left) removeLeft(markerPath(controlRoot), moving.left);
      try { return { steady: true, value: fn() }; } finally { if (written) removeMarker(file); }
    }
    // A move is running: step back so it can finish, wait for it, then try again.
    if (written) removeMarker(file);
    if (!waitForSteadyTree(controlRoot, { ...clock, timeoutMs: Math.max(0, deadline - clock.now()) })) return { steady: false };
  }
}

// Removes the marker a crashed update left, so no later session start has to ask about it again. A new update may
// have replaced it since it was read; whileTreeMoves puts its own back.
function removeLeft(file, text) {
  try { if (fs.readFileSync(file, 'utf8') === text) removeMarker(file); } catch { /* it is gone */ }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Whether the tree is steady: true at once with no moving marker or one left over from a run that has
// ended; otherwise polls until the marker goes or `timeoutMs` passes (false).
function waitForSteadyTree(controlRoot = defaultControlRoot(), options = {}) {
  const clock = timing(options);
  const deadline = clock.now() + (options.timeoutMs ?? WAIT_MS);
  for (;;) {
    if (!look(markerPath(controlRoot), clock, deadline).holds) return true;
    if (clock.now() >= deadline) return false;
    clock.sleep(POLL_MS);
  }
}

module.exports = Object.freeze({
  MARKER_NAME, READERS_NAME, STALE_MS, WAIT_MS, defaultControlRoot, markerPath, readersPath, whileTreeMoves, whileReading, waitForSteadyTree,
});
