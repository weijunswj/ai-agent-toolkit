#!/usr/bin/env node
'use strict';

// Runs Toolkit's tests, locally and in CI, from its test config (.github/toolkit-tests.json), through
// the test-split engine (repo/scripts/test-split/engine.cjs) and the runner pieces the config binds
// (node --test and Python unittest). A config that is not usable, a test unit two pieces claim, or two
// pieces with one id, stops every mode before anything runs. One run may hold units of several pieces: it
// starts each piece's runner in turn on only that piece's units, in one temp folder, into one summary.
//
//   node repo/scripts/run-tests.cjs                    the tests for what your change touched (same as --changed):
//                                                      changed test files and each changed file's own test;
//                                                      it says how many test files it leaves to CI
//   node repo/scripts/run-tests.cjs --affected         also every test file that names a changed file
//   node repo/scripts/run-tests.cjs --all              every test file
//   node repo/scripts/run-tests.cjs <file>...          the named test files
//   node repo/scripts/run-tests.cjs --shard windows-2 --os windows   one CI shard
//   node repo/scripts/run-tests.cjs --plan             the shards and their estimated times
//   node repo/scripts/run-tests.cjs --verify-ci <dir>  the Toolkit Tests workflow's tests-gate job: the check
//                                                      over the leg summaries (TEST_LEGS: the legs' results)
//   node repo/scripts/run-tests.cjs --verify-jobs gate|validate|tests
//                                                      validate.yml's gate job (its clock-ahead and hook-pack jobs)
//                                                      or validate job (the jobs it needs), or the Toolkit Tests
//                                                      workflow's tests job (its tests-gate job), from TEST_LEGS
// Both verify modes also run the drift guards of validate.yml and the Toolkit Tests workflow.
//   node repo/scripts/run-tests.cjs --clock-ahead      the test files that pin a calendar date, with
//                                                      Node's clock moved 400 days ahead
//   node repo/scripts/run-tests.cjs --unclaimed        the gate's check that no tracked test, test
//                                                      config, test tool or CI test step goes
//                                                      unclaimed by the runner pieces
//                                                      (test-split/unclaimed.cjs)
//
// --clock-offset-days <n> moves Node's clock n days ahead in the test processes (never in this
// runner) through the test-clock-offset.cjs preload, for --clock-ahead or any named, --changed, --affected or
// --all run, and records n in the summary as clock_offset_days. A run that holds any unit of a piece
// that cannot move the clock (Python unittest, for one) is refused before it starts. A moved run
// never counts toward the CI shard check. A test that pins a date passes the same clock to
// everything that reads the time, so it passes at any real date; the clock-ahead run proves that in CI.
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
// for --changed and --affected (default origin/main). In GitHub Actions a shard summary records the commit the run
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
const engine = require('./test-split/engine.cjs');
const nodeTest = require('./test-split/pieces/node-test.cjs');
const shards = require('./ci-test-shards.cjs');
const { unclaimedTests } = require('./test-split/unclaimed.cjs');

const { DEFAULT_CONCURRENCY, ShardRemeasure, TestRun, UsageError, changedPaths, measuringRun, readSummaries, testedCommit, totalsLine, verifyCommit, writeJson } = engine;
const CLOCK_AHEAD_DAYS = 400;
const USAGE = 'Usage: node repo/scripts/run-tests.cjs [--changed | --affected | --all | --shard <id> --os <linux|windows> | --clock-ahead | --plan | --unclaimed | --verify-ci <dir> | --verify-jobs gate|validate|tests | <test file>...] [--clock-offset-days <n>] [--temp-root <dir>] [--summary <file>] [--report-durations <file>] [--concurrency <n>] [--base <ref>]';
// The run modes a moved clock may go with: a shard run proves CI coverage, so it keeps the real clock.
const CLOCK_MODES = new Set(['clock-ahead', 'files', 'changed', 'affected', 'all']);

function parseArgs(argv) {
  const options = { mode: null, files: [], concurrency: DEFAULT_CONCURRENCY, base: 'origin/main', clockOffsetDays: null };
  const valued = new Set(['--shard', '--os', '--temp-root', '--summary', '--report-durations', '--concurrency', '--base', '--verify-ci', '--verify-jobs', '--clock-offset-days']);
  const setMode = (mode) => {
    if (options.mode && options.mode !== mode) throw new UsageError(`Choose one of --changed, --affected, --all, --shard, --clock-ahead, --plan, --unclaimed, --verify-ci, --verify-jobs or test files (got ${options.mode} and ${mode}).`);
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
      else if (arg === '--verify-jobs') {
        if (!shards.VERIFY_JOB_SETS.includes(value)) throw new UsageError(`--verify-jobs is one of ${shards.VERIFY_JOB_SETS.join(', ')}.`);
        setMode('verify-jobs');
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
    else if (arg === '--affected') setMode('affected');
    else if (arg === '--clock-ahead') setMode('clock-ahead');
    else if (arg === '--plan') setMode('plan');
    else if (arg === '--unclaimed') setMode('unclaimed');
    else if (arg === '--help' || arg === '-h') setMode('help');
    else if (arg.startsWith('--')) throw new UsageError(`Unknown option ${arg}.`);
    else { setMode('files'); options.files.push(arg); }
  }
  if (!options.mode) options.mode = 'changed';
  if (options.mode === 'shard' && !options.os) throw new UsageError('--shard needs --os linux or --os windows.');
  if (options.os && options.mode !== 'shard') throw new UsageError('--os goes with --shard.');
  if (options.clockOffsetDays !== null && !CLOCK_MODES.has(options.mode)) throw new UsageError('--clock-offset-days goes with --clock-ahead, --changed, --affected, --all or test files.');
  if (options.mode === 'clock-ahead' && options.clockOffsetDays === null) options.clockOffsetDays = CLOCK_AHEAD_DAYS;
  return options;
}

// The jobs' results a verify mode reads: TEST_LEGS, the toJSON(needs) object or the legs step's output.
function testLegs() {
  try { return JSON.parse(process.env.TEST_LEGS || 'null'); }
  catch { return null; }
}

// validate.yml's gate job (its clock-ahead and hook-pack jobs) or validate job (the jobs it needs), or the
// Toolkit Tests tests job (its tests-gate job): every required job succeeded, and Toolkit's CI has not drifted.
function verifyJobs(root, options, out, err) {
  const requiredJobs = shards.LEG_SETS[options.legs];
  const errors = [...engine.jobErrors(testLegs(), requiredJobs), ...shards.ciWorkflowErrors(root)];
  if (errors.length) {
    err.write(`The ${options.legs} job's checks did not pass:\n- ${errors.join('\n- ')}\n`);
    return 1;
  }
  out.write(`Every job the ${options.legs} job needs passed: ${requiredJobs.join(', ')}.\n`);
  return 0;
}

function verifyCi(root, options, out, err, pieces) {
  const manifest = shards.loadManifest(root);
  const discovered = shards.discoverTestFiles(root, pieces);
  const needs = testLegs();
  const summaries = fs.existsSync(options.verifyDir) ? readSummaries(options.verifyDir) : [];
  const requiredJobs = shards.LEG_SETS.legs;
  let skipList = null;
  try { skipList = shards.loadSkipList(root); }
  catch (error) { skipList = null; err.write(`${shards.SKIPS_REL} could not be read: ${error.message}\n`); }
  const { errors, totals } = shards.verifyCiSummaries({ manifest, discovered, summaries, needs, requiredJobs, commit: verifyCommit(), skipList });
  errors.push(...shards.testFileErrors(root, pieces));
  errors.push(...shards.ciWorkflowErrors(root));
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

function plan(root, out, pieces) {
  const manifest = shards.loadManifest(root);
  const discovered = shards.discoverTestFiles(root, pieces);
  for (const system of shards.SYSTEMS) {
    const durations = (manifest.durations_seconds || {})[system] || {};
    for (const shard of shards.systemShards(manifest, system, discovered)) {
      const estimate = shards.estimateShardSeconds(shard.files, durations, DEFAULT_CONCURRENCY);
      out.write(`${shard.id}: ${shard.files.length} file(s), about ${Math.round(estimate)} s\n`);
    }
  }
  return 0;
}

// The gate's unclaimed-tests check over the tracked files: exit 1 naming each finding.
function unclaimed(root, out, err, pieces, claimed, ignores) {
  const readText = (file) => {
    try { return fs.readFileSync(path.join(root, ...file.split('/')), 'utf8'); }
    catch { return null; }
  };
  const paths = engine.trackedPaths(root);
  // The files each bound piece's own test tool would run, for pieces that can tell (unittest).
  const toolTests = pieces.flatMap((piece) => (typeof piece.toolTests === 'function' ? piece.toolTests(paths, readText).map((entry) => ({ ...entry, tool: piece.id })) : []));
  const problems = unclaimedTests({ paths, readText, claimed, pieceIds: pieces.map((piece) => piece.id), ignores, engineCommand: shards.ENGINE_COMMAND, toolTests });
  if (problems.length) {
    err.write(`Tests no runner piece claims, so CI would not run them. Claim each with a runner piece (the generic piece takes a file pattern and a per-file command), or add an ignore with its reason to ${shards.UNCLAIMED_IGNORES_REL}:\n- ${problems.join('\n- ')}\n`);
    return 1;
  }
  out.write(`Every tracked test file, test config, test tool and CI test step is claimed by a runner piece (${pieces.map((piece) => piece.id).join(', ')}).\n`);
  return 0;
}

function selectFiles(root, options, out, pieces, owner) {
  const discovered = shards.discoverTestFiles(root, pieces);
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
    if (unknown.length) throw new UsageError(`Not a test file any runner piece runs: ${unknown.join(', ')}`);
    return { files: [...new Set(files)], label: 'named files' };
  }
  if (options.mode === 'clock-ahead') {
    const readText = (file) => {
      try { return fs.readFileSync(path.join(root, file), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    };
    // Only a piece that can move its tests' clock names date-bound units (node --test today).
    const files = pieces.filter((piece) => piece.dateBoundUnits)
      .flatMap((piece) => piece.dateBoundUnits(discovered.filter((file) => owner.get(file) === piece.id), readText))
      .sort();
    return { files, label: `test files that pin a date, clock ${options.clockOffsetDays} days ahead` };
  }
  const changed = changedPaths(root, options.base);
  const affected = shards.affectedTestFiles(changed, discovered, (file) => fs.readFileSync(path.join(root, file), 'utf8'));
  const picked = options.mode === 'affected' ? affected : shards.touchedTestFiles(changed, discovered);
  for (const item of picked) out.write(`  ${item.file} (${item.reason})\n`);
  const names = new Set(picked.map((item) => item.file));
  const wider = affected.filter((item) => !names.has(item.file)).length;
  out.write(`Left to CI: ${discovered.length - names.size} other test file(s)${wider ? `, ${wider} of which name a changed file (--affected runs those here too)` : ''}.\n`);
  return { files: [...names], label: `${options.mode} since ${options.base}` };
}

// pieces: the runner pieces whose units this run finds (the test config's unless a test names others);
// ignores: the unclaimed-tests check's answers (the test config's unless a test names others).
function main(argv = process.argv.slice(2), { root = shards.ROOT, out = process.stdout, err = process.stderr, pieces = null, ignores = null } = {}) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.mode === 'help') { out.write(`${USAGE}\n`); return 0; }
    if (options.mode === 'verify-jobs') return verifyJobs(root, options, out, err);
    if (pieces === null) {
      try { pieces = shards.loadPieces(root); }
      catch (error) {
        err.write(`The test config could not be read, so nothing runs: ${error.message}\n`);
        return 1;
      }
    }
    // Pieces that are not plain or bound twice, or a unit two pieces claim, stop every mode before
    // anything is read or run.
    const idErrors = engine.pieceIdErrors(pieces);
    if (idErrors.length) {
      err.write(`Runner pieces to fix before anything runs:\n- ${idErrors.join('\n- ')}\n`);
      return 1;
    }
    const claims = engine.discoverUnits(root, pieces);
    if (claims.errors.length) {
      err.write(`Test units claimed by more than one runner piece, so nothing runs until one piece gives each up:\n- ${claims.errors.join('\n- ')}\n`);
      return 1;
    }
    if (options.mode === 'verify-ci') return verifyCi(root, options, out, err, pieces);
    if (options.mode === 'unclaimed') return unclaimed(root, out, err, pieces, claims.units, ignores === null ? shards.loadIgnores(root) : ignores);
    const fileErrors = shards.testFileErrors(root, pieces);
    if (fileErrors.length) {
      err.write(`Rename or remove these test entries before running tests:\n- ${fileErrors.join('\n- ')}\n`);
      return 1;
    }
    if (options.mode === 'plan') return plan(root, out, pieces);
    const selection = selectFiles(root, options, out, pieces, claims.owner);
    if (!selection.files.length) {
      out.write('No test file to run here for this change. Name a test file to run it.\n');
      return 0;
    }
    const system = shards.platformSystem();
    const manifest = shards.loadManifest(root);
    const durations = (manifest.durations_seconds || {})[system] || {};
    const newRun = () => new TestRun({ root, system, tempRoot: options.tempRoot || path.join(os.homedir(), 't'), pieces, owner: claims.owner, clockOffsetDays: options.clockOffsetDays, out, err });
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

module.exports = Object.freeze({ CLOCK_AHEAD_DAYS, CLOCK_PRELOAD: nodeTest.CLOCK_PRELOAD, REMEASURE_MAX_FILES: engine.REMEASURE_MAX_FILES, RUN_MARKER: engine.RUN_MARKER, ShardRemeasure, TestRun, main, parseArgs, tempRootError: engine.tempRootError, measuringRun, testedCommit, verifyCommit });
