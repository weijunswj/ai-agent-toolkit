#!/usr/bin/env node
'use strict';

// Runs Toolkit's tests, locally and in CI, from one shard manifest (repo/contracts/ci/test-shards.json).
//
//   node repo/scripts/run-tests.cjs                    the test files your change affects (same as --changed)
//   node repo/scripts/run-tests.cjs --all              every test file
//   node repo/scripts/run-tests.cjs <file>...          the named test files
//   node repo/scripts/run-tests.cjs --shard windows-2 --os windows   one CI shard
//   node repo/scripts/run-tests.cjs --plan             the shards and their estimated times
//   node repo/scripts/run-tests.cjs --verify-ci <dir>  the CI aggregate check over the leg summaries
//                                                      (--legs gate: the gate job's check of the test jobs;
//                                                      by default the validate job's check of its needs)
//   node repo/scripts/run-tests.cjs --clock-ahead      the test files that pin a calendar date, with
//                                                      Node's clock moved 400 days ahead
//
// --clock-offset-days <n> moves Node's clock n days ahead in the test processes (never in this
// runner) through the test-clock-offset.cjs preload, for --clock-ahead or any named, --changed or
// --all run, and records n in the summary as clock_offset_days. A moved run never counts toward
// the CI shard check. A test that pins a date passes the same clock to everything that reads the
// time, so it passes at any real date; the clock-ahead run proves that in CI.
//
// Every run gets its own scratch temp folder, <temp root>\<run id>, set as TEMP, TMP and TMPDIR for
// the run and every child process. It is removed when the run finishes, also when tests fail.
// A run fails when its tests left anything behind in that folder, naming what they left.
// Each run folder carries a marker file; the next run removes a marked folder an interrupted run
// left once it is more than a day old, and only reports a run-* folder without the marker.
// Write anything a run must keep with --summary or --report-durations to a path outside the run folder.
// The temp root is %USERPROFILE%\t unless
// --temp-root names another folder (CI passes the runner's temp folder); a folder directly under
// a drive root is refused. On Windows the folder is used in its long form, never an 8.3 short name.
// Options: --summary <file> writes the run's JSON summary,
// --report-durations <file> writes seconds per file, --concurrency <n> (default 3), --base <ref>
// for --changed (default origin/main). In GitHub Actions a shard summary records the commit the run
// tested (GITHUB_SHA) as `commit`, and --verify-ci there accepts only summaries of the run's own commit,
// or of TESTED_COMMIT when the gate's legs step names the older merge commit a light run reuses
// (ci-validate-route.cjs checks that commit is this head merged into an ancestor of today's base).
//
// A passing --shard run then re-measures its files over the per-file time budget (the manifest's
// budgets, as check-test-durations.cjs reads them): the most over first, at most three, each once,
// alone, in a fresh run folder. The summary keeps the shard-run time as `seconds` (shard balancing
// reads it) and adds `remeasure: { seconds, exit_code }` to that file's entry. A file that fails its
// second run fails the shard. A passing re-run whose test, skipped or todo count differs from the
// shard run's, or that skipped other tests (by suite path and name), also records `not_counted` (why), and the file
// keeps its shard-run time. A failed
// shard, and every other mode, re-runs nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { removeHeld } = require('./toolkit-held-remove.cjs');
const shards = require('./ci-test-shards.cjs');

const REPORTER = path.join(__dirname, 'test-summary-reporter.cjs');
const CLOCK_PRELOAD = path.join(__dirname, 'test-clock-offset.cjs');
const CLOCK_AHEAD_DAYS = 400;
const DEFAULT_CONCURRENCY = 3;
const STALE_RUN_AGE_MS = 24 * 60 * 60 * 1000;
// Written into every run folder this runner creates; the stale sweep removes only folders that carry it.
const RUN_MARKER = '.toolkit-test-run';
const RESULTS_FILE = 'test-results.jsonl';
// The most files a passing shard re-measures alone: a few stalled files cost a few minutes at most.
const REMEASURE_MAX_FILES = 3;
const USAGE = 'Usage: node repo/scripts/run-tests.cjs [--changed | --all | --shard <id> --os <linux|windows> | --clock-ahead | --plan | --verify-ci <dir> [--legs gate|validate] | <test file>...] [--clock-offset-days <n>] [--temp-root <dir>] [--summary <file>] [--report-durations <file>] [--concurrency <n>] [--base <ref>]';
// The run modes a moved clock may go with: a shard run proves CI coverage, so it keeps the real clock.
const CLOCK_MODES = new Set(['clock-ahead', 'files', 'changed', 'all']);

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { mode: null, files: [], concurrency: DEFAULT_CONCURRENCY, base: 'origin/main', clockOffsetDays: null };
  const valued = new Set(['--shard', '--os', '--temp-root', '--summary', '--report-durations', '--concurrency', '--base', '--verify-ci', '--clock-offset-days', '--legs']);
  const setMode = (mode) => {
    if (options.mode && options.mode !== mode) throw new UsageError(`Choose one of --changed, --all, --shard, --clock-ahead, --plan, --verify-ci or test files (got ${options.mode} and ${mode}).`);
    options.mode = mode;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (valued.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} needs a value.`);
      index += 1;
      if (arg === '--shard') { setMode('shard'); options.shard = value; }
      else if (arg === '--os') options.os = value;
      else if (arg === '--temp-root') options.tempRoot = value;
      else if (arg === '--summary') options.summary = value;
      else if (arg === '--report-durations') options.reportDurations = value;
      else if (arg === '--base') options.base = value;
      else if (arg === '--verify-ci') { setMode('verify-ci'); options.verifyDir = value; }
      else if (arg === '--legs') {
        if (!Object.hasOwn(shards.LEG_SETS, value)) throw new UsageError(`--legs is one of ${Object.keys(shards.LEG_SETS).join(', ')}.`);
        options.legs = value;
      }
      else if (arg === '--concurrency') {
        if (!/^[1-9][0-9]?$/.test(value)) throw new UsageError('--concurrency takes a whole number from 1 to 99.');
        options.concurrency = Number(value);
      } else if (arg === '--clock-offset-days') {
        if (!/^[1-9][0-9]{0,3}$/.test(value)) throw new UsageError('--clock-offset-days takes a whole number of days from 1 to 9999.');
        options.clockOffsetDays = Number(value);
      }
    } else if (arg === '--all') setMode('all');
    else if (arg === '--changed') setMode('changed');
    else if (arg === '--clock-ahead') setMode('clock-ahead');
    else if (arg === '--plan') setMode('plan');
    else if (arg === '--help' || arg === '-h') setMode('help');
    else if (arg.startsWith('--')) throw new UsageError(`Unknown option ${arg}.`);
    else { setMode('files'); options.files.push(arg); }
  }
  if (!options.mode) options.mode = 'changed';
  if (options.mode === 'shard' && !options.os) throw new UsageError('--shard needs --os linux or --os windows.');
  if (options.os && options.mode !== 'shard') throw new UsageError('--os goes with --shard.');
  if (options.legs && options.mode !== 'verify-ci') throw new UsageError('--legs goes with --verify-ci.');
  if (options.clockOffsetDays !== null && !CLOCK_MODES.has(options.mode)) throw new UsageError('--clock-offset-days goes with --clock-ahead, --changed, --all or test files.');
  if (options.mode === 'clock-ahead' && options.clockOffsetDays === null) options.clockOffsetDays = CLOCK_AHEAD_DAYS;
  return options;
}

// Refuse a temp root at or directly under a drive root.
function tempRootError(root) {
  const resolved = path.resolve(root);
  const fsRoot = path.parse(resolved).root;
  if (resolved === fsRoot || path.dirname(resolved) === fsRoot) return `The temp root ${resolved} is at a drive root. Use a folder inside the user profile, such as ${path.join(os.homedir(), 't')}; each run removes its own folder there when it finishes.`;
  return null;
}

// The system clock that folder times use. A test that builds a TestRun inside a clock-ahead run has a
// moved Date; with Date.now() the stale sweep would see every live run folder as a day old and remove it.
const wallClock = () => Math.round(performance.timeOrigin + performance.now());

// How long a run folder's removal waits out a held file: the wait rmSync's maxRetries 10 x 200 ms
// gave on Node 22, so no run gives up sooner than it did there.
const HELD_WAIT_MS = 11_000;

// One test run: owns its temp folder (removed when the run finishes), the node --test child and the summary it reports.
class TestRun {
  constructor({ root, system, tempRoot, clockOffsetDays = null, env = process.env, spawn = spawnSync, now = wallClock, stdio = 'inherit', out = process.stdout, err = process.stderr, heldWaitMs = HELD_WAIT_MS }) {
    this.root = root;
    this.system = system;
    this.tempRoot = path.resolve(tempRoot);
    this.clockOffsetDays = clockOffsetDays;
    this.env = env;
    this.spawn = spawn;
    this.now = now;
    this.stdio = stdio;
    this.out = out;
    this.err = err;
    this.heldWaitMs = heldWaitMs;
    this.folder = null;
    this.leftBehind = [];
  }

  createFolder() {
    const problem = tempRootError(this.tempRoot);
    if (problem) throw new UsageError(problem);
    fs.mkdirSync(this.tempRoot, { recursive: true });
    // realpath.native gives the long form of every part, so tests never see an 8.3 short name.
    const longRoot = fs.realpathSync.native(this.tempRoot);
    const now = this.now();
    // A link is not a directory entry here, so a run-* link is never followed or removed.
    for (const entry of fs.readdirSync(longRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('run-')) continue;
      const folder = path.join(longRoot, entry.name);
      try {
        if (now - fs.statSync(folder).mtimeMs <= STALE_RUN_AGE_MS) continue;
        if (!isMarker(path.join(folder, RUN_MARKER))) {
          this.err.write(`Left ${folder} alone: it has no test-runner marker, so this runner did not make it. Delete it yourself if it is not needed.\n`);
          continue;
        }
        removeHeld(folder, { timeoutMs: this.heldWaitMs });
        if (!fs.existsSync(folder)) continue;
      } catch {}
      this.err.write(`Could not remove the stale test temp folder ${folder}. The next run removes it once it is more than a day old and no longer held open.\n`);
    }
    const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    this.folder = fs.mkdtempSync(path.join(longRoot, `run-${stamp}-`));
    fs.writeFileSync(path.join(this.folder, RUN_MARKER), `${JSON.stringify({ created: new Date(now).toISOString(), pid: process.pid })}\n`);
    return this.folder;
  }

  removeFolder() {
    if (!this.folder) return true;
    // Tests clean up after themselves; whatever they left is named, fails the run and goes with the
    // run folder, also when tests fail.
    try {
      try { this.leftBehind = fs.readdirSync(this.folder).filter((name) => name !== RESULTS_FILE && name !== RUN_MARKER).sort(); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (this.leftBehind.length) this.err.write(`Tests left ${this.leftBehind.length} temp item(s) behind: ${this.leftBehind.join(', ')}. Each test removes what it makes (t.after or finally with fs.rmSync), so this run fails.\n`);
      removeHeld(this.folder, { timeoutMs: this.heldWaitMs });
      if (!fs.existsSync(this.folder)) return true;
    } catch {}
    this.err.write(`Could not remove the test temp folder ${this.folder}. The next run removes it once it is more than a day old and no longer held open.\n`);
    return false;
  }

  childEnv() {
    const env = { ...this.env, TEMP: this.folder, TMP: this.folder, TMPDIR: this.folder };
    // toolkit-test-temp-guard.cjs watches the real update-report folder; it lives under the
    // temp root the run started with, not the run's own folder.
    env.TOOLKIT_TEST_REAL_TEMP = this.env.TOOLKIT_TEST_REAL_TEMP || os.tmpdir();
    // Fixture repositories name origins that do not exist: governance never reads the network in a
    // test run (a credential helper asked about them leaves files in the run folder).
    env.TOOLKIT_GOVERNANCE_OFFLINE = '1';
    if (this.clockOffsetDays !== null) {
      // Inside NODE_OPTIONS quotes a backslash escapes the next character, so Windows paths double it.
      const preload = CLOCK_PRELOAD.replace(/[\\"]/g, (char) => `\\${char}`);
      env.NODE_OPTIONS = [this.env.NODE_OPTIONS, `--require "${preload}"`].filter(Boolean).join(' ');
      env.TOOLKIT_TEST_CLOCK_OFFSET_DAYS = String(this.clockOffsetDays);
    }
    return env;
  }

  // Runs the files and returns { exitCode, summary }. The run folder is removed in every case and
  // anything tests left in it fails the run; a marked folder an interrupted run left is removed by
  // the next run once it is a day old.
  run(files, { concurrency = DEFAULT_CONCURRENCY, label = 'tests' } = {}) {
    this.createFolder();
    let exitCode = 1;
    let summary = null;
    try {
      const results = path.join(this.folder, RESULTS_FILE);
      this.out.write(`Running ${files.length} test file(s) (${label}) in temp folder ${this.folder}, removed when the run finishes.\n`);
      if (this.clockOffsetDays !== null) this.out.write(`Node's clock runs ${this.clockOffsetDays} days ahead in the test processes.\n`);
      const result = this.spawn(process.execPath, [
        '--test', `--test-concurrency=${concurrency}`,
        '--test-reporter=spec', '--test-reporter-destination=stdout',
        `--test-reporter=${pathToFileURL(REPORTER).href}`, `--test-reporter-destination=${results}`,
        ...files,
      ], { cwd: this.root, env: this.childEnv(), stdio: this.stdio, windowsHide: true });
      if (result.error) throw result.error;
      exitCode = result.status === null ? 1 : result.status;
      summary = summarize(this.root, this.system, files, readResults(results), exitCode);
      if (this.clockOffsetDays !== null) summary.clock_offset_days = this.clockOffsetDays;
      if (exitCode === 0 && summary.missing.length) exitCode = 1;
    } finally {
      if (!this.removeFolder() && exitCode === 0) exitCode = 1;
      if (this.leftBehind.length && exitCode === 0) exitCode = 1;
    }
    // The summary records the run's final result, leftovers and removal failures included.
    if (summary) summary.exit_code = exitCode;
    return { exitCode, summary };
  }
}

// Re-measures a passing shard's over-budget files. A shard run's file times include stalls and
// contention windows while other files run beside it; run alone on the same runner, a file shows its
// own cost, which is what the per-file budget guards. The budget never moves, so a file slow on its
// own still fails the duration check.
class ShardRemeasure {
  // newRun() gives a fresh TestRun; budgets is the manifest's budgets field.
  constructor({ budgets, system, newRun, out, err, maxFiles = REMEASURE_MAX_FILES }) {
    this.budgets = budgets;
    this.system = system;
    this.newRun = newRun;
    this.out = out;
    this.err = err;
    this.maxFiles = maxFiles;
  }

  // The shard's file entries over their limit, the most over first (then by name).
  overBudget(summary) {
    return summary.files
      .map((entry) => ({ entry, limit: shards.fileLimit(this.budgets, this.system, entry.file) }))
      .filter(({ entry, limit }) => limit !== undefined && entry.seconds > limit)
      .sort((a, b) => ((b.entry.seconds - b.limit) - (a.entry.seconds - a.limit)) || a.entry.file.localeCompare(b.entry.file));
  }

  // Re-runs the over-budget files of a passing shard and returns the shard's exit code: 1 when a
  // re-run failed, else the one it was given. Records each re-run on the summary.
  apply(summary, exitCode) {
    if (exitCode !== 0 || !summary) return exitCode;
    const over = this.overBudget(summary);
    if (!over.length) return exitCode;
    const chosen = over.slice(0, this.maxFiles);
    this.out.write(`${over.length} file(s) went over their time budget in this shard run; re-measuring ${chosen.length === over.length ? 'each' : `the ${chosen.length} most over`} once, alone.\n`);
    if (chosen.length < over.length) this.out.write(`Not re-measured (only the ${this.maxFiles} most over are): ${over.slice(chosen.length).map(({ entry }) => entry.file).join(', ')}.\n`);
    let result = exitCode;
    for (const { entry, limit } of chosen) {
      const again = this.newRun().run([entry.file], { concurrency: 1, label: `re-measure of ${entry.file} alone` });
      const measured = again.summary && again.summary.files.find((item) => item.file === entry.file);
      const passed = again.exitCode === 0 && measured && measured.tests > 0 && measured.failed === 0 && measured.cancelled === 0;
      entry.remeasure = measured ? { seconds: measured.seconds, exit_code: passed ? 0 : 1 } : { exit_code: 1 };
      const unlike = passed ? ShardRemeasure.unlike(entry, measured) : '';
      if (unlike) {
        entry.remeasure.not_counted = unlike;
        this.out.write(`Re-measure of ${entry.file} does not count, so it keeps its shard-run time: ${unlike}.\n`);
      } else if (passed) {
        this.out.write(`Re-measured ${entry.file} alone: ${measured.seconds} s (shard run ${entry.seconds} s, budget ${limit} s).\n`);
      } else {
        this.err.write(`${entry.file} passed in the shard run but failed on its second run, alone, so the shard fails.\n`);
        result = 1;
      }
    }
    summary.exit_code = result;
    return result;
  }

  // Why a passing re-run did not run the same tests as the shard run (a test skipped or not
  // registered the second time, or another test skipped at the same counts), else ''. Its time
  // then measures other work, so it cannot count.
  static unlike(entry, measured) {
    if (!['tests', 'skipped', 'todo'].every((key) => measured[key] === entry[key])) {
      return `its second run ran ${measured.tests} test(s), ${measured.skipped} skipped, ${measured.todo} todo; the shard run ran ${entry.tests}, ${entry.skipped} skipped, ${entry.todo} todo`;
    }
    const secondOnly = skipsNotIn(measured.skipped_tests, entry.skipped_tests);
    const shardOnly = skipsNotIn(entry.skipped_tests, measured.skipped_tests);
    if (!secondOnly.length && !shardOnly.length) return '';
    return `its second run did not skip the same tests (second run only: ${skipNames(secondOnly)}; shard run only: ${skipNames(shardOnly)})`;
  }
}

// The skipped or todo tests in list that other does not also name, matched by kind, suite path
// and name with repeats counted (two tests in one suite may share a name).
function skipsNotIn(list = [], other = []) {
  const keyOf = (item) => JSON.stringify([item.kind, item.suite || [], item.name]);
  const left = new Map();
  for (const item of other) left.set(keyOf(item), (left.get(keyOf(item)) || 0) + 1);
  return list.filter((item) => {
    const key = keyOf(item);
    if (!left.get(key)) return true;
    left.set(key, left.get(key) - 1);
    return false;
  });
}

function skipNames(list) {
  if (!list.length) return 'none';
  const shown = list.slice(0, 3).map((item) => `"${[...(item.suite || []), item.name].join(' > ')}" (${item.kind})`).join(', ');
  return list.length > 3 ? `${shown} and ${list.length - 3} more` : shown;
}

function isMarker(file) {
  try { return fs.lstatSync(file).isFile(); }
  catch { return false; }
}

function readResults(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function summarize(root, system, files, lines, exitCode) {
  const byFile = new Map();
  const skippedByFile = new Map();
  for (const line of lines) {
    const skipped = line.skipped_test;
    if (skipped) {
      if (!skipped.file) continue;
      const file = shards.relativeTestFile(root, skipped.file);
      if (!skippedByFile.has(file)) skippedByFile.set(file, []);
      skippedByFile.get(file).push({ name: skipped.name, kind: skipped.kind, suite: Array.isArray(skipped.suite) ? skipped.suite : [] });
    } else if (line.file) byFile.set(shards.relativeTestFile(root, line.file), line);
  }
  const entries = [];
  const missing = [];
  for (const file of files.map((item) => shards.relativeTestFile(root, item))) {
    const line = byFile.get(file);
    if (!line) { missing.push(file); continue; }
    const counts = line.counts || {};
    entries.push({
      file,
      tests: counts.tests || 0,
      passed: counts.passed || 0,
      failed: counts.failed || 0,
      skipped: counts.skipped || 0,
      todo: counts.todo || 0,
      cancelled: counts.cancelled || 0,
      seconds: Math.round((line.duration_ms || 0) / 100) / 10,
      skipped_tests: skippedByFile.get(file) || [],
    });
  }
  return { schema: shards.SUMMARY_SCHEMA, system, exit_code: exitCode, node: process.version, files: entries, missing };
}

function totalsLine(summary) {
  const sum = (key) => summary.files.reduce((total, entry) => total + entry[key], 0);
  return `${summary.files.length} file(s), ${sum('tests')} test(s): ${sum('passed')} passed, ${sum('failed')} failed, ${sum('skipped')} skipped, ${sum('cancelled')} cancelled`;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new UsageError(`git ${args.join(' ')} failed: ${(result.stderr || '').trim()}`);
  return result.stdout;
}

function changedPaths(root, base) {
  const mergeBase = git(root, ['merge-base', base, 'HEAD']).trim();
  const committed = git(root, ['diff', '--name-only', `${mergeBase}...HEAD`]).split('\n');
  const working = git(root, ['status', '--porcelain', '--untracked-files=all']).split('\n').map((line) => line.slice(3).replace(/^.* -> /, ''));
  return [...new Set([...committed, ...working].map((item) => item.trim().replace(/^"|"$/g, '')).filter(Boolean))];
}

function readSummaries(dir) {
  const found = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) found.push(JSON.parse(fs.readFileSync(full, 'utf8')));
    }
  };
  walk(dir);
  return found;
}

// The commit a GitHub Actions run tested, or null outside one.
function testedCommit(env = process.env) {
  return env.GITHUB_ACTIONS === 'true' && /^[0-9a-f]{40}$/.test(env.GITHUB_SHA || '') ? env.GITHUB_SHA : null;
}

// The GitHub Actions run that measured a shard, or null outside one. A light run's gate reads another
// run's summaries, and the duration check tells them from its own run's by this.
function measuringRun(env = process.env) {
  return env.GITHUB_ACTIONS === 'true' && /^[1-9]\d*$/.test(env.GITHUB_RUN_ID || '') ? env.GITHUB_RUN_ID : null;
}

// The commit --verify-ci requires the summaries to name: TESTED_COMMIT when the workflow passes the
// legs step's choice, else the run's own.
function verifyCommit(env = process.env) {
  const own = testedCommit(env);
  return own && /^[0-9a-f]{40}$/.test(env.TESTED_COMMIT || '') ? env.TESTED_COMMIT : own;
}

function verifyCi(root, options, out, err) {
  const manifest = shards.loadManifest(root);
  const discovered = shards.discoverTestFiles(root);
  let needs = null;
  try { needs = JSON.parse(process.env.TEST_LEGS || 'null'); }
  catch { needs = null; }
  const summaries = fs.existsSync(options.verifyDir) ? readSummaries(options.verifyDir) : [];
  const requiredJobs = shards.LEG_SETS[options.legs || 'validate'];
  let skipList = null;
  try { skipList = shards.loadSkipList(root); }
  catch (error) { skipList = null; err.write(`${shards.SKIPS_REL} could not be read: ${error.message}\n`); }
  const { errors, totals } = shards.verifyCiSummaries({ manifest, discovered, summaries, needs, requiredJobs, commit: verifyCommit(), skipList });
  errors.push(...shards.testFileErrors(root));
  errors.push(...shards.workflowErrors(fs.readFileSync(path.join(root, '.github', 'workflows', 'validate.yml'), 'utf8'), manifest));
  for (const system of Object.keys(totals)) {
    const total = totals[system];
    out.write(`${system}: ${total.files} file(s), ${total.tests} test(s): ${total.passed} passed, ${total.failed} failed, ${total.skipped} skipped, ${total.cancelled} cancelled\n`);
  }
  if (errors.length) {
    err.write(`The test legs do not prove the full suite passed:\n- ${errors.join('\n- ')}\n`);
    return 1;
  }
  out.write(`Every test leg passed and together they ran all ${discovered.length} test files on each system.\n`);
  return 0;
}

function plan(root, out) {
  const manifest = shards.loadManifest(root);
  const discovered = shards.discoverTestFiles(root);
  for (const system of shards.SYSTEMS) {
    const durations = (manifest.durations_seconds || {})[system] || {};
    for (const shard of shards.systemShards(manifest, system, discovered)) {
      const estimate = shards.estimateShardSeconds(shard.files, durations, DEFAULT_CONCURRENCY);
      out.write(`${shard.id}: ${shard.files.length} file(s), about ${Math.round(estimate)} s\n`);
    }
  }
  return 0;
}

function selectFiles(root, options, out) {
  const discovered = shards.discoverTestFiles(root);
  if (options.mode === 'all') return { files: discovered, label: 'all' };
  if (options.mode === 'shard') {
    const system = shards.platformSystem();
    if (options.os !== system) throw new UsageError(`--os ${options.os} does not match this machine (${system || process.platform}).`);
    let files;
    try { files = shards.resolveShard(shards.loadManifest(root), options.os, options.shard, discovered); }
    catch (error) { throw new UsageError(error.message); }
    return { files, label: options.shard, shard: options.shard };
  }
  if (options.mode === 'files') {
    const files = options.files.map((file) => shards.relativeTestFile(root, file));
    const unknown = files.filter((file) => !discovered.includes(file));
    if (unknown.length) throw new UsageError(`Not a test file in repo/tests: ${unknown.join(', ')}`);
    return { files: [...new Set(files)], label: 'named files' };
  }
  if (options.mode === 'clock-ahead') {
    const files = shards.dateBoundTestFiles(discovered, (file) => {
      try { return fs.readFileSync(path.join(root, file), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    });
    return { files, label: `test files that pin a date, clock ${options.clockOffsetDays} days ahead` };
  }
  const affected = shards.affectedTestFiles(changedPaths(root, options.base), discovered, (file) => fs.readFileSync(path.join(root, file), 'utf8'));
  for (const item of affected) out.write(`  ${item.file} (${item.reason})\n`);
  return { files: affected.map((item) => item.file), label: `changed since ${options.base}` };
}

function main(argv = process.argv.slice(2), { root = shards.ROOT, out = process.stdout, err = process.stderr } = {}) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.mode === 'help') { out.write(`${USAGE}\n`); return 0; }
    if (options.mode === 'verify-ci') return verifyCi(root, options, out, err);
    const fileErrors = shards.testFileErrors(root);
    if (fileErrors.length) {
      err.write(`Rename or remove these entries in repo/tests before running tests:\n- ${fileErrors.join('\n- ')}\n`);
      return 1;
    }
    if (options.mode === 'plan') return plan(root, out);
    const selection = selectFiles(root, options, out);
    if (!selection.files.length) {
      out.write('No test file is affected by the change. Use --all to run every test file.\n');
      return 0;
    }
    const system = shards.platformSystem();
    const manifest = shards.loadManifest(root);
    const durations = (manifest.durations_seconds || {})[system] || {};
    const newRun = () => new TestRun({ root, system, tempRoot: options.tempRoot || path.join(os.homedir(), 't'), clockOffsetDays: options.clockOffsetDays, out, err });
    let { exitCode, summary } = newRun().run(shards.runOrder(selection.files, durations), { concurrency: options.concurrency, label: selection.label });
    if (selection.shard) exitCode = new ShardRemeasure({ budgets: manifest.budgets, system, newRun, out, err }).apply(summary, exitCode);
    if (summary) {
      if (selection.shard) summary.shard = selection.shard;
      // GitHub Actions numbers each run attempt; the CI check keeps the newest summary of a shard.
      const attempt = Number(process.env.GITHUB_RUN_ATTEMPT);
      if (selection.shard && Number.isInteger(attempt) && attempt > 0) summary.run_attempt = attempt;
      const runId = measuringRun();
      if (selection.shard && runId) summary.run_id = runId;
      // The commit the run tested, so a later run can reuse this summary only for the same code.
      const commit = testedCommit();
      if (selection.shard && commit) summary.commit = commit;
      out.write(`${totalsLine(summary)}\n`);
      if (summary.missing.length) err.write(`No result for ${summary.missing.join(', ')}: the file did not load.\n`);
      if (options.summary) writeJson(options.summary, summary);
      if (options.reportDurations) {
        writeJson(options.reportDurations, {
          schema: 'toolkit-test-durations/v1',
          system,
          files: Object.fromEntries(summary.files.map((entry) => [entry.file, entry.seconds])),
        });
      }
    }
    return exitCode;
  } catch (error) {
    if (error instanceof UsageError) {
      err.write(`${error.message}\n${USAGE}\n`);
      return 2;
    }
    throw error;
  }
}

if (require.main === module) Promise.resolve(main()).then((code) => { process.exitCode = code; });

module.exports = Object.freeze({ CLOCK_AHEAD_DAYS, CLOCK_PRELOAD, REMEASURE_MAX_FILES, RUN_MARKER, ShardRemeasure, TestRun, main, parseArgs, summarize, tempRootError, measuringRun, testedCommit, verifyCommit });
