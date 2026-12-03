#!/usr/bin/env node
'use strict';

// Flags scheduled Projects task runs that never happened or never finished. The hourly nudge writes
// what it read for each task on the SCHEDULED TASKS line (its trigger's cron, creation and last fire
// times, the run stamps in its task-runs folder and, optionally, each run's receipts) to a JSON file
// and runs this; the coordinator acts on each line (`RUN MISSED` and the receipt lines in the Projects
// skill's reference/periodic-runs.md). Read-only: it prints to stdout and writes nothing.
//
//   node repo/scripts/toolkit-projects-run-missed.cjs --input <file>
//
// Input: { "now", "tasks": [{ "name", "cron_expression", "created_at", "last_fired_at", "stopped"?,
// "stamps": [<run UTC>], "own_run"?, "receipts"? }] }. `cron_expression` is the trigger's own, five
// fields with an optional leading `CRON_TZ=<zone>`; each field takes `*`, numbers, ranges, lists and
// steps. A run UTC is a stamp name (YYYYMMDDTHHMMSSZ) or an ISO time. `own_run` is the checking run's
// own time, given only on its own task's entry and never as a stamp: it covers only the fire it
// answers, as a stamp does, so the checking task still sees its own earlier missed fires. The hourly
// nudge is a ping that stamps its run before the check runs, so its own stamp is often listed too:
// when a listed stamp answers the same fire as `own_run` (the newest fire at or before each), that is
// the same run, counted once, whatever time `own_run` gives.
// `receipts` maps each <run UTC> that has a .relayed or .done file in the folder to
// { "relayed"?: <its text>, "done"?: <its text> } (a key left out: no such file). Receipt keys are stamp
// names; an ISO <run UTC> is matched by the stamp name of its whole UTC second, the name its files carry.
//
// Each fire time of the cron after the task's creation, at most 48 hours back, that is more than 20
// minutes past and answered by no stamp is a missed run. Taken oldest first, each stamp (and
// `own_run`) answers the newest fire at or before it that no earlier stamp answered, so a fire between
// two stamps counts too, while a run that started after the next fire, or a catch-up run, still
// answers the fire it was for. A missed run is printed until a check that printed it is finished: a
// fire more than 20 minutes older than the checking task's newest earlier run with a `.done` receipt
// was in that run's report, which the coordinator finished, so it is counted as "missed earlier" and
// not listed again. That holds only for a task that check covered, shown by a `.done` receipt on one
// of the task's own stamps at or before it; any other task (stopped then resumed, added to the
// SCHEDULED TASKS line later, or held as unknown then) keeps its fires listed. A missed run says
// "fired, no stamp" when the trigger's last fire is that fire, "not fired" when the trigger has not
// fired since, and "no stamp" for an older fire the last fire time cannot speak for. A stopped task is
// skipped. Hours the cron never fires (an hourly task's night, an hour the clocks skip) are never
// missed, and an hour the clocks go back over fires once.
// With `receipts`, each stamp is also checked: RUN PENDING when it is over 15 minutes old with no
// .relayed, or has no .done once the task's next fire after it has passed; RECEIPT BROKEN for a .done
// without .relayed or an empty receipt; RECEIPT ORPHAN for receipts with no stamp. Each task and
// state lists its oldest 5 runs, then a count. Without `receipts` no receipt line or count is printed.
// Exit 0 nothing found, 1 a missed run or a receipt line, 2 bad input or arguments.

const fs = require('node:fs');

const GRACE_MINUTES = 20;
const RELAY_MINUTES = 15;
const LIST_LIMIT = 5;
const STAMP = /^\d{8}T\d{6}Z$/;
const LOOKBACK_HOURS = 48;
const MINUTE = 60000;
const USAGE = 'Usage: node repo/scripts/toolkit-projects-run-missed.cjs --input <file>';
// minute, hour, day of month, month, day of week (0 or 7 is Sunday)
const FIELDS = Object.freeze([[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]);

class RunInputError extends Error {}

function fail(what) {
  throw new RunInputError(what);
}

function time(value, what) {
  if (typeof value === 'string' && /^\d{8}T\d{6}Z$/.test(value)) {
    value = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}Z`;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value))) fail(what);
  return Date.parse(value);
}

// A run UTC as the stamp name its files carry. An ISO time is cut to its whole UTC second, the second a
// stamp file is named by; a stamp name is kept as it is.
function stampName(value) {
  if (STAMP.test(value)) return value;
  return new Date(time(value, 'stamps')).toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

// One cron field as the set of values it matches.
function field(text, [min, max]) {
  const values = new Set();
  for (const part of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!match) fail('cron_expression');
    const from = match[1] === '*' ? min : Number(match[2]);
    const to = match[1] === '*' ? max : match[3] !== undefined ? Number(match[3]) : match[4] !== undefined ? max : from;
    const step = match[4] !== undefined ? Number(match[4]) : 1;
    if (from < min || to > max || from > to || step < 1) fail('cron_expression');
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

function parseCron(expression) {
  if (typeof expression !== 'string') fail('cron_expression');
  let rest = expression.trim();
  let zone = 'UTC';
  const tz = /^CRON_TZ=(\S+)\s+(.*)$/.exec(rest);
  if (tz) [, zone, rest] = tz;
  const parts = rest.split(/\s+/);
  if (parts.length !== 5) fail('cron_expression');
  let local;
  try { local = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }); } catch { fail('cron_expression'); }
  const [minute, hour, day, month, weekday] = parts.map((part, index) => field(part, FIELDS[index]));
  if (weekday.has(7)) weekday.add(0);
  return { local, minute, hour, day, month, weekday, anyDay: parts[2] === '*', anyWeekday: parts[4] === '*' };
}

const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

// The cron zone's wall-clock fields of the minute starting at `ms`.
const wallClock = (cron, ms) => Object.fromEntries(cron.local.formatToParts(new Date(ms)).map(part => [part.type, part.value]));
const wallKey = at => `${at.year}-${at.month}-${at.day} ${at.hour}:${at.minute}`;

// True when the cron fires in the minute starting at `ms`. As in cron, a restricted day of month
// and day of week match when either does. In a zone with daylight saving, a wall-clock minute the
// clocks go back over fires once (the second pass, an hour later in UTC, does not), and a minute the
// clocks skip never comes, so nothing is expected then.
function fires(cron, ms) {
  const at = wallClock(cron, ms);
  if (!cron.minute.has(Number(at.minute)) || !cron.hour.has(Number(at.hour)) || !cron.month.has(Number(at.month))) return false;
  const day = cron.day.has(Number(at.day));
  const weekday = cron.weekday.has(WEEKDAYS.indexOf(at.weekday));
  if (!((cron.anyDay || cron.anyWeekday) ? day && weekday : day || weekday)) return false;
  return wallKey(wallClock(cron, ms - 60 * MINUTE)) !== wallKey(at);
}

// The fire times (UTC milliseconds, each on a whole minute) after `from` up to and including `to`, at most
// `limit` of them. The scan stops once the limit is reached, so a limit of 1 reads only up to the first fire.
function fireTimes(expression, from, to, limit = Infinity) {
  const cron = typeof expression === 'string' ? parseCron(expression) : expression;
  const times = [];
  for (let ms = Math.floor(from / MINUTE) * MINUTE + MINUTE; ms <= to && times.length < limit; ms += MINUTE) if (fires(cron, ms)) times.push(ms);
  return times;
}

function readTask(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('task');
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 200) fail('task name');
  if (raw.stopped !== undefined && typeof raw.stopped !== 'boolean') fail('stopped');
  if (!Array.isArray(raw.stamps)) fail('stamps');
  return {
    name: raw.name.replace(/[\s|]+/g, ' ').trim(),
    cron: parseCron(raw.cron_expression),
    created: time(raw.created_at, 'created_at'),
    lastFired: raw.last_fired_at === null || raw.last_fired_at === undefined ? null : time(raw.last_fired_at, 'last_fired_at'),
    stopped: raw.stopped === true,
    stamps: raw.stamps.map(stamp => time(stamp, 'stamps')),
    ownRun: raw.own_run === null || raw.own_run === undefined ? null : time(raw.own_run, 'own_run'),
    stampNames: raw.stamps.map(stampName),
    receipts: raw.receipts === undefined ? null : readReceipts(raw.receipts),
  };
}

// { <run UTC>: { relayed?: text, done?: text } }, keyed by stamp name only.
function readReceipts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('receipts');
  const receipts = new Map();
  for (const [run, files] of Object.entries(raw)) {
    if (!STAMP.test(run) || !files || typeof files !== 'object' || Array.isArray(files)) fail('receipts');
    for (const [kind, text] of Object.entries(files)) if (!['relayed', 'done'].includes(kind) || typeof text !== 'string') fail('receipts');
    receipts.set(run, files);
  }
  return receipts;
}

const age = ms => (ms < 60 * MINUTE ? `${Math.floor(ms / MINUTE)} min` : `${Math.floor(ms / (60 * MINUTE))} h`);

// The receipt states of one task's runs, each as { state, run, why }, oldest run first.
function receiptStates(task, now) {
  const found = [];
  const stamps = new Set(task.stampNames);
  for (const run of [...task.stampNames].sort()) {
    const files = task.receipts.get(run) || {};
    const at = time(run, 'stamps');
    if (files.done !== undefined && files.relayed === undefined) found.push({ state: 'RECEIPT BROKEN', run, why: '.done without .relayed' });
    for (const kind of ['relayed', 'done']) if (files[kind] !== undefined && !files[kind].trim()) found.push({ state: 'RECEIPT BROKEN', run, why: `empty .${kind}` });
    if (files.relayed === undefined && files.done === undefined && now - at > RELAY_MINUTES * MINUTE) found.push({ state: 'RUN PENDING', run, why: `not relayed, ${age(now - at)}` });
    else if (files.done === undefined && files.relayed !== undefined) {
      // Only whether a fire has passed matters, so the scan stops at the first one.
      const next = fireTimes(task.cron, at, now, 1)[0];
      if (next !== undefined) found.push({ state: 'RUN PENDING', run, why: `not done, ${age(now - at)}` });
    }
  }
  for (const [run, files] of [...task.receipts].sort(([a], [b]) => a.localeCompare(b))) {
    if (!stamps.has(run)) found.push({ state: 'RECEIPT ORPHAN', run, why: `${Object.keys(files).sort().reverse().map(kind => `.${kind}`).join(', ')} with no stamp` });
  }
  return found;
}

const minuteText = ms => `${new Date(ms).toISOString().slice(0, 16)}Z`;

// What the trigger's last fire time says about one missed fire `at`: the trigger records only its
// newest fire, so it proves only the fire it falls on (at or after `at`, before the next fire):
// "fired, no stamp". A fire after it never fired: "not fired". An older fire may or may not have fired:
// "no stamp".
function firedLabel(task, fires, at) {
  if (task.lastFired === null || task.lastFired < at) return 'not fired';
  const next = fires.find(fire => fire > at);
  return next === undefined || task.lastFired < next ? 'fired, no stamp' : 'no stamp';
}

function check(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('input');
  const now = time(input.now, 'now');
  if (!Array.isArray(input.tasks)) fail('tasks');
  const tasks = input.tasks.map(readTask);
  const missed = [];
  let earlier = 0;
  const done = (task, index) => Boolean(task.receipts?.get(task.stampNames[index])?.done?.trim());
  // A fire already overdue when the checking task's newest finished run (its `.done` written once
  // every line of that report was acted on) checked, was listed there; it is not listed again.
  const reported = Math.max(-Infinity, ...tasks.filter(entry => entry.ownRun !== null && entry.receipts !== null)
    .flatMap(entry => entry.stamps.filter((stamp, index) => stamp < entry.ownRun && done(entry, index))));
  for (const task of tasks.filter(entry => !entry.stopped)) {
    // One scan of the window. Oldest first, each stamp (and the checking run's own time, unless a
    // listed stamp is in its fire) answers the newest fire at or before it that is still unanswered, so a fire
    // between two stamps with no stamp of its own is missed, and a late or catch-up run still answers
    // its own fire.
    const fires = fireTimes(task.cron, Math.max(task.created, now - LOOKBACK_HOURS * 60 * MINUTE), now);
    const answered = new Set();
    const fireOf = run => fires.findLast(at => at <= run);
    const own = task.ownRun === null || task.stamps.some(stamp => fireOf(stamp) === fireOf(task.ownRun)) ? [] : [task.ownRun];
    for (const run of [...task.stamps, ...own].sort((a, b) => a - b)) {
      const fire = fires.findLast(at => at <= run && !answered.has(at));
      if (fire !== undefined) answered.add(fire);
    }
    // The finished check covered this task only if the coordinator had finished one of its runs by then.
    const covered = task.stamps.some((stamp, index) => stamp <= reported && done(task, index));
    for (const at of fires.filter(fire => fire < now - GRACE_MINUTES * MINUTE && !answered.has(fire))) {
      if (covered && at < reported - GRACE_MINUTES * MINUTE) { earlier += 1; continue; }
      missed.push({ task: task.name, at: minuteText(at), why: firedLabel(task, fires, at) });
    }
  }
  const ledger = tasks.some(entry => entry.receipts !== null);
  const receipts = [];
  for (const task of tasks.filter(entry => !entry.stopped && entry.receipts !== null)) {
    for (const entry of receiptStates(task, now)) receipts.push({ task: task.name, ...entry });
  }
  return { tasks: tasks.length, checked: tasks.filter(entry => !entry.stopped).length, missed, earlier, ledger, receipts };
}

const STATES = Object.freeze(['RUN PENDING', 'RECEIPT BROKEN', 'RECEIPT ORPHAN']);

function report(result) {
  const count = state => result.receipts.filter(entry => entry.state === state).length;
  const summary = `RUN CHECK: tasks ${result.tasks}, checked ${result.checked}, missed ${result.missed.length}`
    + (result.earlier ? ` (and ${result.earlier} missed earlier, already reported)` : '')
    + (result.ledger ? `, pending ${count(STATES[0])}, broken ${count(STATES[1])}, orphan ${count(STATES[2])}` : '');
  const lines = [summary, ...result.missed.map(entry => `RUN MISSED: ${entry.task} ${entry.at} (${entry.why})`)];
  for (const name of [...new Set(result.receipts.map(entry => entry.task))]) {
    for (const state of STATES) {
      const rows = result.receipts.filter(entry => entry.task === name && entry.state === state);
      lines.push(...rows.slice(0, LIST_LIMIT).map(entry => `${state}: ${name} ${entry.run} (${entry.why})`));
      if (rows.length > LIST_LIMIT) lines.push(`${state}: ${name} and ${rows.length - LIST_LIMIT} more`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function main(args = process.argv.slice(2)) {
  try {
    if (args.length !== 2 || args[0] !== '--input') throw new RunInputError('argument');
    let input;
    try { input = JSON.parse(fs.readFileSync(args[1], 'utf8').replace(/^﻿/, '')); } catch { throw new RunInputError('json'); }
    const result = check(input);
    process.stdout.write(report(result));
    return result.missed.length || result.receipts.length ? 1 : 0;
  } catch (error) {
    if (!(error instanceof RunInputError)) throw error;
    process.stderr.write(`Run check input could not be read (${error.message}).\n${USAGE}\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();
module.exports = Object.freeze({ check, report, fireTimes, main, RunInputError });
