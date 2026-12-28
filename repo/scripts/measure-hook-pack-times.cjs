#!/usr/bin/env node
'use strict';

// Measures how long each hook pack family takes on CI's Windows runners and records the slowest time of each, so
// the grouping of the Windows hook pack jobs rests on a measurement nobody types in. It makes no model calls.
//
//   node repo/scripts/measure-hook-pack-times.cjs (--days <YYYY-MM-DD>[..<YYYY-MM-DD>] [--keep <folder>] | --from <folder>) [--faster <run id>[,<run id>...]] [--split <new family>=<old family>[,...]] [--write]
//
// --days reads the logs of every finished Validate run created on those days (UTC) through read-only `gh`, one call
// per run attempt, and takes the pack's own table from each Windows hook pack job. GitHub keeps logs 90 days. --keep
// keeps what was read in a folder (a run already there is not read again), and --from measures such a folder without
// GitHub. A run counts when it holds every family of today's corpus that the last record has; a light run holds none, a
// stopped one lacks some, and a run from before the last record's newest family lacks that one. So a family no record
// has yet is measured from its own first runs, and the others keep theirs. In a run that counts, a family with a case
// that failed gives no time, since a broken row takes any time.
//
// A run from before a family's newest rows ran fewer cases, so its time is raised to today's number of cases, unless
// it ran under four fifths of them: then too many of its rows were others, and it counts as it was.
//
// --faster names the full runs of a pull request that makes the pack itself faster. They are too few to hold a slow
// runner, and the older runs hold times no row takes any more. So each older time is cut by what the named runs show
// for its family: their slowest time a case over the middle one of the older runs, never above 1, and never below the
// middle such share of all the families, since a family may have met only fast runners. A family they have no clean
// time for keeps its older times whole. Once the days hold only runs of the faster pack, leave it out.
//
// --split names each new family whose rows left another one, when a family was too long by itself. A run from before
// that has one time for both, so each gets its part of it by today's number of cases, and the slow runs of the old
// family still count for both. Without it the family that stays would keep the time of all the rows it once had.
//
// Without --write it only reports. --write records the days, the runs and each family's slowest time in
// repo/contracts/ci/hook-pack-times.json. repo/tests/ci-test-shards.test.cjs fails a grouping that would pass 90% of
// the budget with every family at that time.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TIMES_REL = 'repo/contracts/ci/hook-pack-times.json';
const TIMES_SCHEMA = 'toolkit-hook-pack-times/v1';
const JOB = /^\d+_hook-pack-windows \(.+\)\.txt$/;
const READS_AT_ONCE = 8;
const READ_TRIES = 3;
const SAME_ROWS = 0.8;
const USAGE = 'Usage: node repo/scripts/measure-hook-pack-times.cjs (--days <YYYY-MM-DD>[..<YYYY-MM-DD>] [--keep <folder>] | --from <folder>) [--faster <run id>[,<run id>...]] [--split <new family>=<old family>[,...]] [--write]';

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { write: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--days') {
      const match = /^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(argv[index += 1] || '');
      const isDay = day => !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
      if (!match || !match.slice(1).filter(Boolean).every(isDay) || (match[2] && match[2] < match[1])) throw new UsageError('--days needs one day, or a first and last day joined by two dots');
      options.days = { from: match[1], to: match[2] || match[1] };
    } else if (arg === '--faster') {
      const value = argv[index += 1] || '';
      if (!/^[1-9]\d*(?:,[1-9]\d*)*$/.test(value)) throw new UsageError('--faster needs run ids joined by commas');
      options.faster = value.split(',').map(Number);
    } else if (arg === '--split') {
      const pairs = (argv[index += 1] || '').split(',').map(pair => /^([a-z][a-z-]*)=([a-z][a-z-]*)$/.exec(pair));
      if (!pairs.every(Boolean)) throw new UsageError('--split needs pairs such as new-family=old-family joined by commas');
      options.split = Object.fromEntries(pairs.map(([, name, from]) => [name, from]));
    } else if (arg === '--keep' || arg === '--from') {
      const value = argv[index += 1];
      if (!value || !path.isAbsolute(value)) throw new UsageError(`${arg} needs an absolute path`);
      options[arg.slice(2)] = value;
    } else throw new UsageError(`Unknown argument: ${arg}`);
  }
  if ((options.days === undefined) === (options.from === undefined)) throw new UsageError('Use one of --days or --from');
  if (options.keep && options.from) throw new UsageError('--keep goes with --days');
  return options;
}

// The text files of a zip archive, by name, for the names `wanted` accepts. GitHub gives a run's logs only as a zip,
// and Node reads the compression but not the container. An archive that ends early or is not one throws.
function zipTexts(bytes, wanted) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('the log archive is not a whole zip file');
  const texts = new Map();
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error('the log archive has a damaged file list');
    const [method, size] = [bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20)];
    const [nameLength, extraLength, noteLength] = [28, 30, 32].map(offset => bytes.readUInt16LE(at + offset));
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    if (wanted(name)) {
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + size);
      texts.set(name, (method === 0 ? data : zlib.inflateRawSync(data)).toString('utf8'));
    }
    at += 46 + nameLength + extraLength + noteLength;
  }
  return texts;
}

// The families of one job's log: { family: { cases, clean, seconds } } from the table the pack prints at its end. A
// job whose pack did not end has no table. `clean` is that no case failed.
function tableOf(log) {
  const text = log.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/^\S+Z /gm, '');
  if (!/^\d+ case\(s\) in [\d.]+ s on win32\.$/m.test(text)) return {};
  return Object.fromEntries([...text.matchAll(/^([a-z][a-z-]*) +(\d+) +(\d+) +(\d+) +\d+ +\d+ +\d+ +(\d+\.\d)$/gm)]
    .map(([, family, cases, pass, knownBad, seconds]) => [family, { cases: Number(cases), clean: Number(pass) + Number(knownBad) === Number(cases), seconds: Number(seconds) }]));
}

// gh's output as bytes, its error text with any address left out (a log's address is a signed storage link).
function ghBytes(args) {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { cwd: ROOT, encoding: 'buffer', windowsHide: true, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) { resolve(stdout); return; }
      const text = String(stderr || error.message).replace(/(?:https?:\/\/|"?Get "?)\S+/g, '<address>').trim().split('\n').slice(-1)[0];
      reject(Object.assign(new Error(`gh ${args[0]} failed: ${text}`), { gone: /HTTP (?:404|410)\b/.test(text) }));
    });
  });
}

async function withTries(read) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await read(); } catch (error) { if (error.gone || attempt >= READ_TRIES) throw error; }
  }
}

// One run's families over all its attempts: a job run again has the slower of its times.
async function readRun(run, gh) {
  const families = {};
  for (let attempt = 1; attempt <= run.attempts; attempt += 1) {
    let logs;
    try { logs = await withTries(async () => zipTexts(await gh(['api', `repos/{owner}/{repo}/actions/runs/${run.id}/attempts/${attempt}/logs`]), name => JOB.test(name))); } catch (error) {
      // A run cancelled before any job started never had logs. For any other, a time would be missing unseen.
      if (error.gone && run.conclusion === 'cancelled') continue;
      throw new Error(`run ${run.id}: ${error.message}`);
    }
    for (const log of logs.values()) for (const [family, time] of Object.entries(tableOf(log))) {
      if (!families[family] || (time.clean && (!families[family].clean || time.seconds > families[family].seconds))) families[family] = time;
    }
  }
  return { ...run, families };
}

// Every finished Validate run of the days, read: [{ id, created, event, conclusion, attempts, families }].
async function readDays(days, keep, gh = ghBytes) {
  const listed = await withTries(() => gh(['api', '--paginate', `repos/{owner}/{repo}/actions/workflows/validate.yml/runs?created=${days.from}..${days.to}&per_page=100`,
    '--jq', '.workflow_runs[] | {id, created: .created_at, event, status, conclusion, attempts: .run_attempt} | tojson']));
  const all = listed.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  // GitHub answers a search with at most 1,000 runs, so more would be missing unseen.
  if (all.length >= 1000) throw new Error('those days hold 1,000 runs or more, which GitHub does not list whole: name fewer days');
  const runs = all.filter(run => run.status === 'completed' && run.conclusion !== 'action_required');
  if (keep) fs.mkdirSync(keep, { recursive: true });
  const read = new Array(runs.length);
  let next = 0, failure = null;
  await Promise.all(Array.from({ length: READS_AT_ONCE }, async () => {
    while (!failure && next < runs.length) {
      const index = next++;
      const file = keep && path.join(keep, `${runs[index].id}-${runs[index].attempts}.json`);
      try {
        read[index] = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : await readRun(runs[index], gh);
        if (file) fs.writeFileSync(file, `${JSON.stringify(read[index])}\n`);
      } catch (error) { failure ??= error; }
    }
  }));
  if (failure) throw failure;
  if (keep) fs.writeFileSync(path.join(keep, 'days.json'), `${JSON.stringify({ days, runs: runs.map(run => `${run.id}-${run.attempts}.json`), running: all.length - all.filter(run => run.status === 'completed').length })}\n`);
  return { days, runs: read, running: all.filter(run => run.status !== 'completed').length };
}

function readKept(folder) {
  const index = path.join(folder, 'days.json');
  if (!fs.existsSync(index)) throw new Error(`${folder} has no days.json; make it with --days <days> --keep <folder>`);
  const { days, runs, running } = JSON.parse(fs.readFileSync(index, 'utf8'));
  return { days, running, runs: runs.map(name => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'))) };
}

const round = seconds => Math.round(seconds * 10) / 10;

// How much of an older run's time a family still takes, by the `newer` runs of a faster pack; null when either side has
// no clean time to tell from. Only runs with about today's rows are compared, since other rows take another time a case.
function shareLeft(name, cases, newer, older) {
  const aCase = runs => runs.map(run => run.families[name]).filter(time => time && time.clean && time.cases >= SAME_ROWS * cases).map(time => time.seconds / time.cases).sort((a, b) => a - b);
  const [now, before] = [aCase(newer), aCase(older)];
  if (!now.length || !before.length) return null;
  return Math.ceil(1000 * now.at(-1) / before[Math.floor(before.length / 2)]) / 1000;
}

// The families of a run with each time that an older run has for a family and those that left it (`split`: { new: old })
// parted between them by today's number of cases, `of` the family it was printed for. A run with no more cases of the
// old family than it has today is from after the split, whether or not it holds the new one, and is left as it is.
function parted(families, cases, split) {
  const result = { ...families };
  for (const from of new Set(Object.values(split))) {
    const members = [from, ...Object.keys(split).filter(name => split[name] === from)];
    const whole = families[from];
    if (!whole || whole.cases <= cases[from] || members.some(name => name !== from && families[name])) continue;
    const today = members.reduce((sum, name) => sum + cases[name], 0);
    const aCase = whole.seconds / Math.min(whole.cases, today);
    for (const name of members) result[name] = { cases: cases[name], clean: whole.clean, seconds: aCase * cases[name], printed: { measured: whole.seconds, cases: whole.cases, of: from } };
  }
  return result;
}

// The record of a measurement: each family's slowest time over the full runs. `cases` is today's number of cases by
// family, `last` the families of the last record, `faster` the ids of the faster pack's runs and `split` the families
// whose rows left another one.
function recordOf({ days, runs: read }, cases, last = [], faster = [], split = {}) {
  const names = Object.keys(cases).sort();
  const unknown = Object.entries(split).flat().filter(name => !cases[name]);
  if (unknown.length) throw new Error(`--split names ${unknown.join(', ')}, which is no family of the pack`);
  const chained = Object.keys(split).filter(name => Object.values(split).includes(name));
  if (chained.length) throw new Error(`--split names ${chained.join(', ')} as a new family and as an old one`);
  const runs = read.map(run => ({ ...run, families: parted(run.families, cases, split) }));
  const known = names.filter(name => last.includes(name));
  const wanted = known.length ? known : names;
  const full = runs.filter(run => wanted.every(name => run.families[name]));
  if (!full.length) throw new Error(`no run of ${days.from} to ${days.to} holds all ${wanted.length} hook pack families`);
  const strange = faster.filter(id => !full.some(run => run.id === id));
  if (strange.length) throw new Error(`--faster names ${strange.join(', ')}, which is no full run of ${days.from} to ${days.to}`);
  const [newer, older] = [true, false].map(named => full.filter(run => faster.includes(run.id) === named));
  const left = Object.fromEntries(names.map(name => [name, shareLeft(name, cases[name], newer, older)]));
  const shares = Object.values(left).filter(share => share !== null).sort((a, b) => a - b);
  const middle = shares[Math.floor((shares.length - 1) / 2)];
  const windows = {};
  for (const name of names) {
    const share = left[name] === null ? 1 : Math.min(1, Math.max(left[name], middle));
    const times = full.filter(run => run.families[name] && run.families[name].clean).map(run => {
      const { cases: ran, seconds, printed = { measured: seconds, cases: ran } } = run.families[name];
      const raised = ran < cases[name] && ran >= SAME_ROWS * cases[name];
      const cut = older.includes(run) ? share : 1;
      return { seconds: round((raised ? seconds * cases[name] / ran : seconds) * cut), ...printed, ...(cut < 1 ? { share: cut } : {}), run: run.id };
    });
    if (!times.length) throw new Error(`no full run of ${days.from} to ${days.to} has a time for ${name}: it is new, or a case of it failed in each`);
    windows[name] = times.reduce((slowest, time) => (time.seconds > slowest.seconds ? time : slowest));
  }
  return {
    schema: TIMES_SCHEMA,
    description: 'The slowest time each hook pack family took on a Windows CI runner, in seconds (its rows\' own times added up), over every full Validate run of the days named: `measured` as the run printed it, `seconds` raised to today\'s number of cases, and for a run from before the pack was made faster cut to the `share` of it that is left, by the `faster` runs. A time printed `of` another family is the part of it that today\'s cases take, from before a `split`. Refresh with node repo/scripts/measure-hook-pack-times.cjs --days <first>..<last> --write.',
    days,
    runs: full.length,
    runs_on_main: full.filter(run => run.event === 'push').length,
    first_run: Math.min(...full.map(run => run.id)),
    last_run: Math.max(...full.map(run => run.id)),
    ...(faster.length ? { faster } : {}),
    ...(Object.keys(split).length ? { split } : {}),
    windows,
  };
}

// Today's number of cases (a row on one host) by family.
function corpusCases() {
  const cases = {};
  for (const row of require('./toolkit-hook-pack.cjs').loadCorpus().rows) cases[row.family] = (cases[row.family] || 0) + row.hosts.length;
  return cases;
}

const recordText = record => `${JSON.stringify(record, null, 2).replace(/\{\n {6}("seconds": [^}]*?)\n {4}\}/g, (_, body) => `{ ${body.replace(/\n {6}/g, ' ')} }`)}\n`;

async function main(argv = process.argv.slice(2), { root = ROOT, out = process.stdout, err = process.stderr, gh = ghBytes, cases = corpusCases() } = {}) {
  let options;
  try { options = parseArgs(argv); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  try {
    const source = options.from ? readKept(options.from) : await readDays(options.days, options.keep, gh);
    const record = recordOf(source, cases, fs.existsSync(path.join(root, ...TIMES_REL.split('/'))) ? Object.keys(loadTimes(root).windows) : [], options.faster, options.split);
    out.write(`${record.runs} of ${source.runs.length} finished Validate runs from ${record.days.from} to ${record.days.to} hold every hook pack family (${record.runs_on_main} on main).\n`);
    if (source.running) out.write(`${source.running} run(s) of those days had not finished and are not counted.\n`);
    for (const [family, time] of Object.entries(record.windows)) out.write(`${family.padEnd(20)} ${time.seconds.toFixed(1).padStart(6)} s  (${time.measured} s ${time.of ? `for all ${time.cases} cases of ${time.of}, parted by today's cases` : `for ${time.cases} of today's ${cases[family]} cases`}, ${time.share ? `${time.share} of it left, ` : ''}run ${time.run})\n`);
    if (!options.write) { out.write('Run again with --write to record this measurement.\n'); return 0; }
    fs.writeFileSync(path.join(root, ...TIMES_REL.split('/')), recordText(record));
    out.write(`Updated ${TIMES_REL}.\n`);
    return 0;
  } catch (error) {
    err.write(`The hook pack times could not be measured: ${error.message}\n`);
    return 2;
  }
}

const loadTimes = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, ...TIMES_REL.split('/')), 'utf8'));

if (require.main === module) main().then(code => { process.exitCode = code; });

module.exports = Object.freeze({ TIMES_REL, TIMES_SCHEMA, corpusCases, loadTimes, main, parseArgs, recordOf, tableOf, zipTexts });
