#!/usr/bin/env node
'use strict';

// Measures the run-to-run spread of per-file test times in CI and records it beside the shard
// manifest, so each file's time limit rests on a measurement. It makes no model calls.
//
//   node repo/scripts/measure-test-spread.cjs [--repo-root <checkout>] (--runs <n> [--keep <folder>] | --from <folder>) [--write]
//
// --runs <n> reads the shard summaries (test-summary-* artifacts, every attempt) of the newest n
// finished Toolkit Tests runs on any branch through read-only `gh`; GitHub keeps them 7 days. About 4 in
// 10 runs have summaries (light runs reuse another run's), and each of those costs about ten calls of
// the hourly GitHub API allowance other sessions share, so 400 runs is a fair measurement. --keep
// keeps that download in a folder (a run already there is not downloaded again), and --from measures
// such a kept folder again without downloading. Only passing shards count: a failing shard's times
// come from a failing run. Each passing shard summary gives one sample per file, its shard-run time
// (the time the duration check reads first), so the spread includes the stalls of a busy runner.
//
// Without --write it only reports. --write records, per system and test file, the sample count,
// median, 99th percentile and maximum in repo/contracts/ci/test-duration-spread.json. A file whose
// measured 99th percentile reaches its per-file budget gets a raised budget in the test config
// just above it, with the measurement as its reason; a raise an earlier measurement wrote is removed
// once the file's 99th percentile is back under the per-file budget, or once the measurement no longer
// has the file (split, renamed or removed). Raises written by hand stay.
// repo/tests/test-duration-spread.test.cjs fails while any recorded 99th percentile is not under
// its file's limit.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const shards = require('./ci-test-shards.cjs');

const SPREAD_REL = 'repo/contracts/ci/test-duration-spread.json';
const SPREAD_SCHEMA = 'toolkit-test-duration-spread/v1';
const COLUMNS = Object.freeze(['samples', 'p50', 'p99', 'max']);
// A raise sits 10 % above the measured 99th percentile, rounded up to the next 10 seconds.
const RAISE_HEADROOM = 1.1;
// Every raise this script writes starts with this text; only those does a later measurement remove.
const RAISE_REASON_PREFIX = 'measured p99';
const WORKFLOW_FILE = 'toolkit-tests.yml';
const ARTIFACT_PATTERN = 'test-summary-*';
const DOWNLOADS_AT_ONCE = 8;
// A kept download folder records its window here, so --from can name the dates it covers.
const WINDOW_FILE = 'window.json';
const USAGE = 'Usage: node repo/scripts/measure-test-spread.cjs [--repo-root <checkout>] (--runs <n> [--keep <folder>] | --from <folder>) [--write]';

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { write: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--runs') {
      const value = argv[index += 1];
      if (!/^[1-9][0-9]{0,2}$/.test(value || '')) throw new UsageError('--runs needs a whole number of runs, 1 to 999');
      options.runs = Number(value);
    } else if (arg === '--from' || arg === '--keep' || arg === '--repo-root') {
      const value = argv[index += 1];
      if (!value || !path.isAbsolute(value)) throw new UsageError(`${arg} needs an absolute path`);
      options[arg === '--repo-root' ? 'root' : arg.slice(2)] = value;
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new UsageError(`Unknown argument: ${arg}`);
  }
  if (!options.help && (options.runs === undefined) === (options.from === undefined)) throw new UsageError('Use one of --runs or --from');
  if (options.keep && options.from) throw new UsageError('--keep goes with --runs');
  return options;
}

// Nearest-rank percentile of an ascending list.
function percentile(sorted, share) {
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

const round = (seconds) => Math.round(seconds * 10) / 10;

// The spread per system and discovered test file from shard summaries: { system: { file: [samples,
// p50, p99, max] } }. Summaries of failing shards and files no longer in the repository are left out.
function spreadFromSummaries(summaries, discovered) {
  const known = new Set(discovered);
  const times = Object.fromEntries(shards.SYSTEMS.map((system) => [system, new Map()]));
  let counted = 0;
  for (const summary of summaries) {
    if (!summary || summary.schema !== shards.SUMMARY_SCHEMA || !shards.SYSTEMS.includes(summary.system) || !Array.isArray(summary.files)) {
      throw new Error(`a summary is not a ${shards.SUMMARY_SCHEMA} file`);
    }
    if (summary.exit_code !== 0) continue;
    counted += 1;
    for (const entry of summary.files) {
      if (!known.has(entry.file) || typeof entry.seconds !== 'number' || !Number.isFinite(entry.seconds) || entry.seconds < 0) continue;
      const list = times[summary.system].get(entry.file) || [];
      list.push(entry.seconds);
      times[summary.system].set(entry.file, list);
    }
  }
  const files = {};
  for (const system of shards.SYSTEMS) {
    files[system] = {};
    for (const file of [...times[system].keys()].sort()) {
      const sorted = times[system].get(file).sort((a, b) => a - b);
      files[system][file] = [sorted.length, round(percentile(sorted, 0.5)), round(percentile(sorted, 0.99)), round(sorted[sorted.length - 1])];
    }
  }
  return { summaries: counted, files };
}

function raiseReason(record, system, file) {
  const [samples, , p99] = record.files[system][file];
  return `${RAISE_REASON_PREFIX} ${p99} s over ${samples} passing CI shard runs, ${record.measured.from} to ${record.measured.to} (${SPREAD_REL})`;
}

// Files whose recorded 99th percentile is not under their limit. The duration check fails a file
// over its limit, so a limit at or under the 99th percentile fails changes that touch no slow code.
function spreadErrors(budgets, record) {
  const errors = [];
  for (const system of shards.SYSTEMS) {
    for (const [file, row] of Object.entries((record.files || {})[system] || {})) {
      const limit = shards.fileLimit(budgets, system, file);
      if (limit !== undefined && !(row[2] < limit)) {
        errors.push(`${system}: ${file} has a measured p99 of ${row[2]} s, not under its ${limit} s limit; split it, speed it up, or run measure-test-spread.cjs --write to raise its budget with this measurement as the reason`);
      }
    }
  }
  return errors;
}

// The budgets after a measurement: a raise just above the 99th percentile for each file that reaches
// its per-file budget, and no raise this script wrote for a file back under it or no longer measured.
// Never touches disk.
function planBudgets(budgets, record) {
  const next = JSON.parse(JSON.stringify(budgets || {}));
  const raised = { ...(next.raised || {}) };
  const changes = [];
  for (const system of shards.SYSTEMS) {
    const base = ((next.seconds_per_file) || {})[system];
    if (base === undefined) continue;
    for (const [file, row] of Object.entries(record.files[system] || {})) {
      const key = `${system}:${file}`;
      const p99 = row[2];
      const current = raised[key];
      if (p99 >= base) {
        if (current && p99 < current.seconds && !String(current.reason).startsWith(RAISE_REASON_PREFIX)) continue;
        const seconds = Math.ceil((p99 * RAISE_HEADROOM) / 10) * 10;
        raised[key] = { seconds, reason: raiseReason(record, system, file) };
        changes.push(`${system}: ${file} has a measured p99 of ${p99} s, at or over the ${base} s per-file budget; raised to ${seconds} s`);
      } else if (current && String(current.reason).startsWith(RAISE_REASON_PREFIX)) {
        delete raised[key];
        changes.push(`${system}: ${file} has a measured p99 of ${p99} s, under the ${base} s per-file budget again; its measured raise is removed`);
      }
    }
  }
  // A measured raise rests on its file's measurement, so it goes with a file the new measurement no
  // longer has (split, renamed or removed). Raises written by hand stay.
  for (const [key, current] of Object.entries(raised)) {
    const [system, ...rest] = key.split(':');
    const file = rest.join(':');
    if (!String(current.reason).startsWith(RAISE_REASON_PREFIX) || ((record.files[system] || {})[file])) continue;
    delete raised[key];
    changes.push(`${system}: ${file} is not in this measurement (split, renamed, removed or never in a passing shard); its measured raise is removed`);
  }
  next.raised = Object.fromEntries(Object.entries(raised).sort(([a], [b]) => a.localeCompare(b)));
  return { budgets: next, changes };
}

function report(record, out) {
  out.write(`Measured ${record.measured.summaries} passing shard summaries from ${record.measured.runs} Toolkit Tests run(s), ${record.measured.from} to ${record.measured.to}.\n`);
  for (const system of shards.SYSTEMS) {
    const rows = Object.entries(record.files[system] || {}).sort((a, b) => b[1][2] - a[1][2]);
    if (!rows.length) { out.write(`${system}: no samples\n`); continue; }
    out.write(`${system}: ${rows.length} files; slowest by p99: ${rows.slice(0, 5).map(([file, row]) => `${path.posix.basename(file)} p99 ${row[2]} s (median ${row[1]}, max ${row[3]}, ${row[0]} samples)`).join('; ')}\n`);
  }
}

// Reads every summary JSON file under a folder, at any depth.
function readSummaryFolder(folder) {
  const summaries = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== WINDOW_FILE) summaries.push(JSON.parse(fs.readFileSync(full, 'utf8')));
    }
  };
  walk(folder);
  return summaries;
}

// gh's error text, with any address left out: a download error names a signed storage link.
function ghText(root, args) {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const text = String(stderr || error?.message || '').replace(/(?:https?:\/\/|"?Get "?)\S+/g, '<address>').trim().split('\n').slice(-2).join(' ');
      if (error) reject(new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${text}`));
      else resolve(stdout);
    });
  });
}

const DOWNLOAD_TRIES = 3;
// One run's summaries into <dir>/<run>, through <run>.part so a broken download never counts. A
// run already there (a kept folder measured again) is not downloaded twice. Returns false when the
// run has no summaries left; a download that fails DOWNLOAD_TRIES times throws.
async function downloadRun(root, dir, id, gh = ghText) {
  const done = path.join(dir, id);
  if (fs.existsSync(done)) return true;
  const part = `${done}.part`;
  for (let attempt = 1; ; attempt += 1) {
    fs.rmSync(part, { recursive: true, force: true });
    try {
      await gh(root, ['run', 'download', id, '--pattern', ARTIFACT_PATTERN, '--dir', part]);
      fs.renameSync(part, done);
      return true;
    } catch (error) {
      if (/no valid artifacts|no artifact/i.test(error.message)) return false;
      if (attempt >= DOWNLOAD_TRIES) throw new Error(`run ${id}: ${error.message} (tried ${DOWNLOAD_TRIES} times)`);
    }
  }
}

// The measured window from the runs that had summaries: { run_ids, from, to }, the days they started.
function windowOf(found) {
  const days = found.map((run) => String(run.createdAt).slice(0, 10)).sort();
  return { run_ids: found.map((run) => String(run.databaseId)), from: days[0], to: days[days.length - 1] };
}

// The summaries of a window's runs only: a kept folder may hold runs from an earlier, longer window.
function readWindow(dir, window) {
  return { runs: window.run_ids.length, from: window.from, to: window.to, summaries: window.run_ids.flatMap((id) => readSummaryFolder(path.join(dir, id))) };
}

// Downloads the shard summaries of the newest `count` finished Toolkit Tests runs and returns { runs,
// summaries, from, to } for the runs that had summaries. A run whose summaries have expired or that
// never uploaded any is skipped. With `keep` the files stay in that folder, with the window in
// WINDOW_FILE, so --from can read them again; otherwise a temporary folder is removed afterwards.
// gh(root, args) runs gh and resolves its output (ghText).
async function downloadRecent(root, count, keep, gh = ghText) {
  const runs = JSON.parse(await gh(root, ['run', 'list', '--workflow', WORKFLOW_FILE, '--status', 'completed', '--limit', String(count), '--json', 'databaseId,createdAt']));
  const dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'test-spread-'));
  if (keep) fs.mkdirSync(keep, { recursive: true });
  try {
    // After the first run gives up no more runs are handed out, and every download still going is
    // waited for, so none writes into the temporary folder after it is removed.
    let next = 0;
    let failure;
    const found = [];
    const worker = async () => {
      while (!failure && next < runs.length) {
        const run = runs[next++];
        try {
          if (await downloadRun(root, dir, String(run.databaseId), gh)) found.push(run);
        } catch (error) {
          failure = failure || error;
        }
      }
    };
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, worker));
    if (failure) throw failure;
    if (!found.length) throw new Error(`none of the newest ${count} finished ${WORKFLOW_FILE} runs has shard summaries`);
    const window = windowOf(found);
    if (keep) fs.writeFileSync(path.join(keep, WINDOW_FILE), `${JSON.stringify(window)}\n`);
    return readWindow(dir, window);
  } finally {
    if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A kept download folder: the summaries of the runs its WINDOW_FILE names.
function readKept(folder) {
  const windowPath = path.join(folder, WINDOW_FILE);
  if (!fs.existsSync(windowPath)) throw new Error(`${folder} has no ${WINDOW_FILE}; make it with --runs <n> --keep <folder>`);
  return readWindow(folder, JSON.parse(fs.readFileSync(windowPath, 'utf8')));
}

// One line per file: [samples, p50, p99, max].
function recordText(record) {
  return `${JSON.stringify(record, null, 2).replace(/\[\s+([0-9.]+),\s+([0-9.]+),\s+([0-9.]+),\s+([0-9.]+)\s+\]/g, '[$1, $2, $3, $4]')}\n`;
}

async function main(argv = process.argv.slice(2), { root = shards.ROOT, out = process.stdout, err = process.stderr, download = downloadRecent } = {}) {
  let options;
  try { options = parseArgs(argv); }
  catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  if (options.help) { out.write(`${USAGE}\n`); return 0; }
  root = options.root || root;
  try {
    const source = options.from ? readKept(options.from) : await download(root, options.runs, options.keep);
    const spread = spreadFromSummaries(source.summaries, shards.discoverTestFiles(root));
    if (!spread.summaries) throw new Error('no passing shard summary was found');
    const record = {
      schema: SPREAD_SCHEMA,
      description: 'Per-file test times across recent CI runs, from passing shard summaries: sample count, median, 99th percentile and maximum, in seconds. Each file\'s time limit in .github/toolkit-tests.json sits above its 99th percentile. Refresh with node repo/scripts/measure-test-spread.cjs --runs 400 --write.',
      measured: { from: source.from, to: source.to, runs: source.runs, summaries: spread.summaries },
      columns: [...COLUMNS],
      files: spread.files,
    };
    report(record, out);
    const manifest = shards.loadManifest(root);
    const plan = planBudgets(manifest.budgets, record);
    for (const change of plan.changes) out.write(`- ${change}\n`);
    if (!options.write) {
      out.write(plan.changes.length ? 'Run again with --write to record this measurement and apply the budget changes.\n' : 'Every measured p99 is under its limit. Run again with --write to record this measurement.\n');
      return 0;
    }
    fs.writeFileSync(path.join(root, ...SPREAD_REL.split('/')), recordText(record));
    if (plan.changes.length) {
      manifest.budgets = plan.budgets;
      fs.writeFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const left = spreadErrors(manifest.budgets, record);
    if (left.length) throw new Error(`limits still not above the measured p99:\n- ${left.join('\n- ')}`);
    out.write(`Updated ${SPREAD_REL}${plan.changes.length ? ` and the budgets in ${shards.MANIFEST_REL}` : ''}.\n`);
    return 0;
  } catch (error) {
    err.write(`Test spread measurement could not run: ${error.message}\n`);
    return 2;
  }
}

function loadSpread(root = shards.ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, ...SPREAD_REL.split('/')), 'utf8'));
}

if (require.main === module) main().then((code) => { process.exitCode = code; });

module.exports = Object.freeze({ COLUMNS, DOWNLOAD_TRIES, RAISE_REASON_PREFIX, SPREAD_REL, SPREAD_SCHEMA, WINDOW_FILE, downloadRecent, loadSpread, main, parseArgs, percentile, planBudgets, readSummaryFolder, spreadErrors, spreadFromSummaries });
