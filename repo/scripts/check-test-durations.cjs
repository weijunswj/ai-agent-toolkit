#!/usr/bin/env node
'use strict';

// Checks per-file test times against the repository's declared budget.
//
//   node repo/scripts/check-test-durations.cjs <report.json>...
//   node repo/scripts/check-test-durations.cjs --ci
//
// Each report is a run-tests.cjs --summary or --report-durations file. --ci reads every shard summary
// the Toolkit Tests tests-gate job downloaded to $RUNNER_TEMP/test-summaries (the same folder run-tests.cjs
// --verify-ci checks), so CI fails a file over its budget. When that file's newest time is from a
// passing shard of this same run (GITHUB_RUN_ID) at an earlier attempt than GITHUB_RUN_ATTEMPT, the
// failure says a failed-only rerun read the same time again and asks for a rerun of all jobs. A light
// run's times come from another run, so they get no such advice.
//
// A passing shard re-runs each of its files over budget once, alone, in the same job (run-tests.cjs
// --shard), and records that time as the file's `remeasure` beside its shard-run `seconds`. A file
// over its budget in the shard run passes only when that shard passed and the re-run passed, ran the
// same tests and stayed within the same budget; the output then names both times. With no
// re-measure, a failed one, one marked `not_counted` or one still over, the file fails as before. The budget lives in the
// test config (.github/toolkit-tests.json) under `budgets`:
//
//   "budgets": {
//     "seconds_per_file": { "linux": 30, "windows": 60 },
//     "raised": { "windows:repo/tests/slow.test.cjs": { "seconds": 90, "reason": "why it needs longer" } }
//   }
//
// A file over its budget fails the check. A raised budget needs a reason. Without a budget for a
// system the check only reports the slowest files, so a repository can adopt it before it has
// measured enough to set one.

const fs = require('node:fs');
const path = require('node:path');
const shards = require('./ci-test-shards.cjs');

const CI_ARGUMENT = '--ci';
// The Toolkit Tests tests-gate job's command; a local gate run has no leg summaries and leaves it out.
const CI_COMMAND = `node repo/scripts/check-test-durations.cjs ${CI_ARGUMENT}`;
const REPORT_SCHEMAS = new Set(['toolkit-test-durations/v1', shards.SUMMARY_SCHEMA]);

// { system, files: { file: seconds } } from either report shape. A shard summary also keeps its
// shard and run attempt, so a re-run can replace the older attempt, its run and exit code, and the
// re-measured time of each file its shard re-ran alone ({ file: { seconds, exit_code } }).
function readReport(value) {
  if (!value || !REPORT_SCHEMAS.has(value.schema) || !shards.SYSTEMS.includes(value.system)) throw new Error('not a run-tests.cjs summary or duration report');
  if (value.schema === shards.SUMMARY_SCHEMA) {
    const report = { system: value.system, files: Object.fromEntries(value.files.map((entry) => [entry.file, entry.seconds])) };
    const remeasured = value.files.filter((entry) => entry.remeasure && typeof entry.remeasure === 'object' && !Array.isArray(entry.remeasure));
    if (remeasured.length) report.remeasure = Object.fromEntries(remeasured.map((entry) => [entry.file, { seconds: entry.remeasure.seconds, exit_code: entry.remeasure.exit_code, not_counted: entry.remeasure.not_counted }]));
    if (value.shard !== undefined) report.shard = value.shard;
    if (Number.isInteger(value.run_attempt)) report.run_attempt = value.run_attempt;
    if (typeof value.run_id === 'string') report.run_id = value.run_id;
    if (Number.isInteger(value.exit_code)) report.exit_code = value.exit_code;
    return report;
  }
  return { system: value.system, files: { ...value.files } };
}

// Only the newest run attempt of each shard counts, as in run-tests.cjs --verify-ci: re-running a
// slow shard replaces its older times instead of failing on them forever. Reports without a shard
// and attempt are all kept.
function newestAttempts(reports) {
  const newest = new Map();
  for (const report of reports) {
    if (report.shard === undefined || report.run_attempt === undefined) continue;
    const key = `${report.system}:${report.shard}`;
    if (!newest.has(key) || report.run_attempt > newest.get(key).run_attempt) newest.set(key, report);
  }
  return reports.filter((report) => report.shard === undefined || report.run_attempt === undefined || newest.get(`${report.system}:${report.shard}`) === report);
}

// A re-measure counts only from a passing shard, when the file's re-run passed, ran the same tests
// (the runner marks one that did not `not_counted`) and its time is a number within the same limit.
function remeasureWithin(report, file, allowed) {
  const again = report.remeasure && report.remeasure[file];
  if (!again || report.exit_code !== 0 || again.exit_code !== 0 || again.not_counted !== undefined) return false;
  return typeof again.seconds === 'number' && Number.isFinite(again.seconds) && again.seconds >= 0 && again.seconds <= allowed;
}

// Why a recorded re-measure did not pass the file, for the check's output.
function remeasureNote(report, again, allowed) {
  if (report.exit_code !== 0) return 're-measure does not count: its shard did not pass';
  if (again.exit_code !== 0) return 'failed when re-run alone, so its re-measured time does not count';
  if (again.not_counted !== undefined) return `re-measure does not count: ${typeof again.not_counted === 'string' ? again.not_counted : 'its re-run did not run the same tests'}`;
  if (typeof again.seconds !== 'number' || !Number.isFinite(again.seconds) || again.seconds < 0) return 're-measure has no usable time';
  return `took ${again.seconds} s re-measured alone, still over its ${allowed} s budget`;
}

function budgetErrors(budgets) {
  if (budgets === undefined) return [];
  const errors = [];
  if (!budgets || typeof budgets !== 'object' || Array.isArray(budgets)) return ['budgets must be an object'];
  for (const [system, seconds] of Object.entries(budgets.seconds_per_file || {})) {
    if (!shards.SYSTEMS.includes(system)) errors.push(`budgets.seconds_per_file: unknown system ${system}`);
    if (typeof seconds !== 'number' || !(seconds > 0)) errors.push(`budgets.seconds_per_file.${system} must be a positive number`);
  }
  for (const [key, raise] of Object.entries(budgets.raised || {})) {
    const system = key.split(':')[0];
    if (!shards.SYSTEMS.includes(system) || !key.includes(':')) errors.push(`budgets.raised: ${key} must be <system>:<test file>`);
    if (!raise || typeof raise.seconds !== 'number' || !(raise.seconds > 0)) errors.push(`budgets.raised.${key} needs seconds`);
    if (!raise || typeof raise.reason !== 'string' || raise.reason.trim().length < 10) errors.push(`budgets.raised.${key} needs a recorded reason`);
  }
  return errors;
}

// A failed-only rerun does not run a shard that passed, so the check in the new attempt reads that
// shard's older summary again. Saying so points to the rerun that measures it again. Only a passing
// summary this same run measured qualifies: a light run's reused summaries are another run's, and a
// rerun of the light run would reuse them again.
function rerunNote(report, { runAttempt, runId } = {}) {
  if (!Number.isInteger(runAttempt) || !runId || report.run_id !== runId || report.exit_code !== 0) return '';
  if (report.shard === undefined || report.run_attempt === undefined || report.run_attempt >= runAttempt) return '';
  return `; measured in attempt ${report.run_attempt} of shard ${report.shard}, which passed and was not run again: a failed-only rerun reads this same time; rerun all jobs`;
}

// The check over parsed reports. Returns { errors, lines } and never touches the file system.
// run is { runAttempt, runId }: the CI run and attempt the check runs in, when known.
function checkDurations(reports, budgets = {}, run = {}) {
  const errors = budgetErrors(budgets);
  const lines = [];
  const perFile = (budgets && budgets.seconds_per_file) || {};
  for (const report of reports) {
    const limit = perFile[report.system];
    const sorted = Object.entries(report.files).sort((a, b) => b[1] - a[1]);
    if (limit === undefined) {
      lines.push(`${report.system}: no budget set; slowest files: ${sorted.slice(0, 5).map(([file, seconds]) => `${path.posix.basename(file)} ${seconds} s`).join(', ')}`);
      continue;
    }
    for (const [file, seconds] of sorted) {
      const allowed = shards.fileLimit(budgets, report.system, file);
      if (!(seconds > allowed)) continue;
      const raised = ((budgets && budgets.raised) || {})[`${report.system}:${file}`] ? ' (raised)' : '';
      const again = report.remeasure && report.remeasure[file];
      if (remeasureWithin(report, file, allowed)) {
        lines.push(`${report.system}: ${file} took ${seconds} s in the shard run and ${again.seconds} s re-measured alone, within its ${allowed} s budget${raised}`);
        continue;
      }
      errors.push(`${report.system}: ${file} took ${seconds} s, over its ${allowed} s budget${raised}${rerunNote(report, run)}`);
      if (again) lines.push(`${report.system}: ${file} ${remeasureNote(report, again, allowed)}`);
    }
    lines.push(`${report.system}: ${sorted.length} file(s) checked against ${limit} s per file`);
  }
  return { errors, lines };
}

// The leg summaries the Toolkit Tests tests-gate job downloaded. No summary at all is an error, never a pass.
function ciReportFiles(env = process.env) {
  if (!env.RUNNER_TEMP) throw new Error('--ci needs RUNNER_TEMP, which only the CI runner sets');
  const dir = path.join(env.RUNNER_TEMP, 'test-summaries');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort().map((name) => path.join(dir, name)) : [];
  if (!files.length) throw new Error(`no shard summaries in ${dir}`);
  return files;
}

function main(argv = process.argv.slice(2), { root = shards.ROOT, out = process.stdout, err = process.stderr, env = process.env } = {}) {
  if (!argv.length || (argv.includes('--ci') && argv.length > 1)) {
    err.write(`Usage: node repo/scripts/check-test-durations.cjs <report.json>... | ${CI_ARGUMENT}\n`);
    return 2;
  }
  let files = argv;
  const run = {};
  if (argv[0] === CI_ARGUMENT) {
    try { files = ciReportFiles(env); }
    catch (error) {
      err.write(`Test duration check could not run: ${error.message}\n`);
      return 2;
    }
    if (/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT || '')) run.runAttempt = Number(env.GITHUB_RUN_ATTEMPT);
    if (/^[1-9]\d*$/.test(env.GITHUB_RUN_ID || '')) run.runId = env.GITHUB_RUN_ID;
  }
  const reports = files.map((file) => readReport(JSON.parse(fs.readFileSync(file, 'utf8'))));
  const { errors, lines } = checkDurations(newestAttempts(reports), shards.loadManifest(root).budgets, run);
  for (const line of lines) out.write(`${line}\n`);
  if (errors.length) {
    err.write(`Test duration check failed:\n- ${errors.join('\n- ')}\n`);
    return 1;
  }
  out.write('Test duration check passed.\n');
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ CI_COMMAND, checkDurations, ciReportFiles, main, newestAttempts, readReport });
