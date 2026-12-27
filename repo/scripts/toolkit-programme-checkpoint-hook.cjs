#!/usr/bin/env node
'use strict';

// Turn-end (Stop) and after-tool (PostToolUse) hook for Claude Code and Codex.
// - Stop: a session the controller assigned to a gate and that ran `programme.cjs bind` gets its
//   checkpoint journal refreshed (see programme-checkpoint.cjs). Then a session that wrote to GitHub
//   this turn starts the programme refresh in the background (see programme-refresh-trigger.cjs).
// - PostToolUse: a GitHub write marks the session for that refresh.
// - Both, after that: a builder whose work is only on this computer for too long is told to save it to GitHub
//   (see toolkit-unsaved-work.cjs). After a tool it is told in a note and the call stands; at turn end it is asked
//   once, and the turn end after that stop always passes.
// Every other session returns before any git, gh or network call, and nothing is printed for it. The hook always exits
// 0. A failure of the journal or the refresh is recorded locally, where the next checkpoint, `show --session` or the
// refresh last-run file report it; work that could not be read is asked about again ten minutes on, and the
// controller's turn-end list names it.
const MARKS = process.env.TOOLKIT_HOOK_MARKS;
const markTime = (name, at = Date.now()) => { if (MARKS) try { require('node:fs').appendFileSync(MARKS, `${name} ${Math.round(at)}\n`); } catch { /* temporary */ } };
markTime('node-start', Date.now() - performance.now());
markTime('node-script');
if (MARKS) {
  const programs = require('node:child_process');
  const run = programs.spawnSync;
  programs.spawnSync = (file, args, options) => {
    const from = Date.now();
    try { return run(file, args, options); } finally { markTime(`ran:${path.basename(String(file))}:${(Array.isArray(args) ? args : []).filter(word => /^[a-z-]+$/.test(word)).slice(-2).join('_')}:${Date.now() - from}ms`); }
  };
  process.on('exit', () => markTime('node-exit'));
}
const fs = require('node:fs');
const path = require('node:path');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const CHECKPOINT = path.join(SCRIPTS, 'programme-checkpoint.cjs');
const REFRESH = path.join(SCRIPTS, 'programme-refresh-trigger.cjs');
// From the start of the process, inside each event's limit in hooks.json (10 and 30 seconds). The app counts from before
// that: its shell and Node have to start first, which nothing here can measure and which took over 3 seconds on a busy
// computer (27 December 2026). So 5 seconds of each limit are left for that and for ending.
const TIME_MS = Object.freeze({ PostToolUse: 5000, Stop: 25000 });

// What a builder is told, in the answer both hosts read: a note after a tool, a stop with its reason at turn end.
const ANSWER = Object.freeze({
  PostToolUse: text => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } }),
  Stop: text => ({ decision: 'block', reason: text }),
});

function remind(event, input, deps) {
  const { SaveReminder } = require('./toolkit-unsaved-work.cjs');
  const running = deps.runningClock || (() => performance.now());
  const reminder = new SaveReminder(input, deps, () => TIME_MS[event] - running());
  markTime('look-from');
  const due = event === 'Stop' ? reminder.turnEnd() : reminder.afterCall();
  markTime('look-done');
  if (!due) return;
  (deps.print || (text => process.stdout.write(text)))(`${JSON.stringify(ANSWER[event](due.text))}\n`);
  // Only what was printed counts as told.
  due.told();
}

function main(deps = {}) {
  try {
    const raw = deps.stdin !== undefined ? deps.stdin : fs.readFileSync(0, 'utf8');
    const input = JSON.parse(raw || '{}');
    if (!input || typeof input !== 'object') return 0;
    if (input.hook_event_name === 'PostToolUse') {
      try { require(REFRESH).markWrite(input, deps); } catch { /* the reminder below still runs */ }
      remind('PostToolUse', input, deps);
      return 0;
    }
    if (input.hook_event_name !== undefined && input.hook_event_name !== 'Stop') return 0;
    try { require(CHECKPOINT).runHook(input, deps); } catch { /* the refresh below still runs */ }
    try { require(REFRESH).onStop(input, deps); } catch { /* the reminder below still runs */ }
    remind('Stop', input, deps);
  } catch {
    // Unreadable input or a missing module: nothing to record against, and nothing may block.
  }
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = { main };
