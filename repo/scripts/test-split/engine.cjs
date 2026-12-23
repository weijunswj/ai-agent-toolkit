'use strict';

// The test-split engine: runner pieces claim test units, the legs of the repository's test config
// (.github/toolkit-tests.json, read by config.cjs) split them per system by measured time, one leg
// runs in its own temp folder and writes a summary, a passing leg re-measures its over-budget units
// alone, and the CI check proves from the leg summaries that every unit ran exactly once per system
// with no failure. The completeness model and its table test are in
// repo/tests/test-split-completeness.test.cjs.
//
// A runner piece (repo/scripts/test-split/pieces/) knows one test runner: `id` (lower-case letters,
// digits and dashes, one per bound piece), `discover(root)` (its units, repo-relative with forward
// slashes, sorted), `unitErrors(root)` (entries named like a unit that would not run),
// `command({ files, concurrency, resultsFile })` (the child process that runs the units and writes
// one result record per line to resultsFile), `clockEnv(env, days)` (the environment that moves the
// test clock; a piece that cannot move it has none), `readResults(resultsFile)` and `summaryFields()`
// (fields every summary of the piece's runs carries; two pieces of one run never set the same one),
// and optionally `toolTests(paths, readText)` (the tracked files its own test tool would run as tests,
// units or not, each as `{ file, text }` with the finding's text, so the unclaimed-tests check names
// those it does not claim; readText(path) gives a tracked file's text, or null). A
// result record is `{ file, counts, duration_ms }` per unit, or `{ skipped_test: { file, name, kind,
// suite } }` per skipped or todo test; a unit that did not load has no record.
//
// The pure functions here (manifest, skips, claims, the CI check) never touch the file system;
// TestRun owns a run's temp folder and child processes (one per piece with units in the run), and
// ShardRemeasure the re-runs of a leg.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { removeHeld } = require('../toolkit-held-remove.cjs');
const { directGitEnv } = require('./direct-git.cjs');
const nodeTest = require('./pieces/node-test.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
// The shard manifest is the legs, budgets and durations of the repository's test config.
const { CONFIG_REL: MANIFEST_REL, CONFIG_SCHEMA: MANIFEST_SCHEMA } = require('./config.cjs');
const SUMMARY_SCHEMA = 'toolkit-test-summary/v1';
// The keys a summary keeps for its own values: summarize() and TestRun.run() set the first six,
// run-tests.cjs adds the shard, attempt, run id and commit. A piece field never takes one of them.
const SUMMARY_KEYS = Object.freeze(['schema', 'system', 'exit_code', 'files', 'missing', 'clock_offset_days', 'shard', 'run_attempt', 'run_id', 'commit']);
// No silent skips: every skipped or todo test is listed here with the systems it skips on and why.
const SKIPS_REL = 'repo/contracts/ci/test-skips.json';
const SKIPS_SCHEMA = 'toolkit-test-skips/v1';
const SYSTEMS = Object.freeze(['linux', 'windows']);
const SHARD_ID = /^[a-z]+-[1-9][0-9]*$/;
const DEFAULT_CONCURRENCY = 3;
const STALE_RUN_AGE_MS = 24 * 60 * 60 * 1000;
// Written into every run folder this engine creates; the stale sweep removes only folders that carry it.
const RUN_MARKER = '.toolkit-test-run';
// The most files a passing shard re-measures alone: a few stalled files cost a few minutes at most.
const REMEASURE_MAX_FILES = 3;
// How long a run folder's removal waits out a held file: the wait rmSync's maxRetries 10 x 200 ms
// gave on Node 22, so no run gives up sooner than it did there.
const HELD_WAIT_MS = 11_000;

class UsageError extends Error {}

function platformSystem(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'linux') return 'linux';
  return null;
}

// The units each piece found, as one list: { units (sorted, each once), owner (unit -> piece id),
// errors }. A unit two pieces claim is an error naming both, so it never runs twice or under the
// wrong runner. found maps a piece id to the units it discovered.
function claimUnits(found) {
  const owner = new Map();
  const errors = [];
  for (const [piece, units] of Object.entries(found)) {
    for (const unit of units) {
      if (owner.has(unit)) errors.push(`${unit} is claimed by both ${owner.get(unit)} and ${piece}`);
      else owner.set(unit, piece);
    }
  }
  return { units: [...owner.keys()].sort(), owner, errors: errors.sort() };
}

// A piece id: it keys the claims and names the piece's results file in a run folder.
const PIECE_ID = /^[a-z][a-z0-9-]{0,39}$/;

// Every problem with the pieces' ids: not plain, or bound twice (their claims would merge).
function pieceIdErrors(pieces) {
  const errors = [];
  const seen = new Set();
  for (const piece of pieces) {
    if (typeof piece.id !== 'string' || !PIECE_ID.test(piece.id)) errors.push(`runner piece id ${JSON.stringify(piece.id)} must be lower-case letters, digits and dashes`);
    else if (seen.has(piece.id)) errors.push(`runner piece id ${piece.id} is bound twice`);
    seen.add(piece.id);
  }
  return errors;
}

// Every unit the pieces find in root. Pieces with ids that are not plain, or bound twice, claim
// nothing until that is fixed.
function discoverUnits(root, pieces) {
  const idErrors = pieceIdErrors(pieces);
  if (idErrors.length) return { units: [], owner: new Map(), errors: idErrors.sort() };
  return claimUnits(Object.fromEntries(pieces.map((piece) => [piece.id, piece.discover(root)])));
}

// Whether a piece can move its tests' clock.
const movesClock = (piece) => typeof piece.clockEnv === 'function';

// Why a moved clock cannot run these units: groups are { piece, files } of pieces that cannot move it.
function clockRefusal(groups) {
  const ids = groups.map(({ piece }) => piece.id);
  const named = ids.length === 1 ? `The ${ids[0]} runner piece cannot` : `The ${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]} runner pieces cannot`;
  const files = groups.flatMap(({ files }) => files);
  return `${named} move the test clock, so these test files cannot run with a moved clock: ${files.join(', ')}. Run them without --clock-offset-days or --clock-ahead.`;
}

function loadManifest(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, ...MANIFEST_REL.split('/')), 'utf8'));
}

// Every problem with the manifest against the discovered files; empty when it is usable.
function manifestErrors(manifest, discovered) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return ['the manifest is not a JSON object'];
  if (manifest.schema !== MANIFEST_SCHEMA) errors.push(`schema must be ${MANIFEST_SCHEMA}`);
  const systems = manifest.systems;
  if (!systems || typeof systems !== 'object' || Array.isArray(systems)) return [...errors, 'systems must be an object'];
  const names = Object.keys(systems).sort();
  if (names.join(',') !== [...SYSTEMS].sort().join(',')) errors.push(`systems must be exactly ${SYSTEMS.join(' and ')}`);
  const known = new Set(discovered);
  for (const system of SYSTEMS) {
    const shards = systems[system] && systems[system].shards;
    if (!Array.isArray(shards) || shards.length === 0) {
      errors.push(`${system}: shards must be a non-empty list`);
      continue;
    }
    const ids = new Set();
    const owner = new Map();
    let rest = 0;
    shards.forEach((shard, index) => {
      const label = `${system} shard ${index + 1}`;
      if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
        errors.push(`${label} is not an object`);
        return;
      }
      const keys = Object.keys(shard).sort().join(',');
      if (typeof shard.id !== 'string' || !SHARD_ID.test(shard.id) || !shard.id.startsWith(`${system}-`)) errors.push(`${label}: id must look like ${system}-<n>`);
      else if (ids.has(shard.id)) errors.push(`${system}: shard id ${shard.id} appears twice`);
      else ids.add(shard.id);
      if (shard.rest === true) {
        rest += 1;
        if (keys !== 'id,rest') errors.push(`${shard.id}: a rest shard has only id and rest`);
        return;
      }
      if (keys !== 'files,id') errors.push(`${label}: a named shard has only id and files`);
      if (!Array.isArray(shard.files) || shard.files.length === 0) {
        errors.push(`${label}: files must be a non-empty list`);
        return;
      }
      for (const file of shard.files) {
        if (!known.has(file)) errors.push(`${shard.id}: ${file} is not a discovered test file`);
        else if (owner.has(file)) errors.push(`${system}: ${file} is in both ${owner.get(file)} and ${shard.id}`);
        else owner.set(file, shard.id);
      }
    });
    if (rest !== 1) errors.push(`${system}: exactly one shard must be the rest shard (found ${rest})`);
    else if (owner.size >= known.size) errors.push(`${system}: the rest shard is empty`);
  }
  const durations = manifest.durations_seconds;
  if (durations !== undefined) {
    if (!durations || typeof durations !== 'object' || Array.isArray(durations)) errors.push('durations_seconds must be an object');
    else {
      for (const [system, table] of Object.entries(durations)) {
        if (!SYSTEMS.includes(system)) errors.push(`durations_seconds: unknown system ${system}`);
        else if (!table || typeof table !== 'object' || Array.isArray(table)) errors.push(`durations_seconds.${system} must be an object`);
        else for (const [file, value] of Object.entries(table)) {
          if (!known.has(file)) errors.push(`durations_seconds.${system}: ${file} is not a discovered test file`);
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) errors.push(`durations_seconds.${system}: ${file} needs a non-negative number`);
        }
      }
    }
  }
  return errors;
}

function loadSkipList(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, ...SKIPS_REL.split('/')), 'utf8'));
}

const SKIP_KEYS = 'file,reason,systems,test';
const TEST_NAME = /^[^\r\n]{1,300}$/;
const skipKey = (file, name) => `${file}\n${name}`;

// Every problem with the skip list; empty when it is usable. The reader is default-deny: only the
// known keys and types pass, and a test name must match the summary's name exactly.
function skipListErrors(list, discovered) {
  if (!list || typeof list !== 'object' || Array.isArray(list)) return ['the skip list is not a JSON object'];
  const errors = [];
  if (list.schema !== SKIPS_SCHEMA) errors.push(`schema must be ${SKIPS_SCHEMA}`);
  for (const key of Object.keys(list)) if (!['schema', 'description', 'skips'].includes(key)) errors.push(`unknown key ${key}`);
  if (list.description !== undefined && typeof list.description !== 'string') errors.push('description must be text');
  if (!Array.isArray(list.skips)) return [...errors, 'skips must be a list'];
  const known = new Set(discovered);
  const seen = new Set();
  list.skips.forEach((entry, index) => {
    const label = `skip ${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).sort().join(',') !== SKIP_KEYS) {
      errors.push(`${label}: needs exactly file, test, systems and reason`);
      return;
    }
    if (typeof entry.file !== 'string' || !known.has(entry.file)) errors.push(`${label}: ${entry.file} is not a discovered test file`);
    if (typeof entry.test !== 'string' || !TEST_NAME.test(entry.test)) errors.push(`${label}: test must be the test's name, 1 to 300 characters on one line`);
    const systems = entry.systems;
    if (!Array.isArray(systems) || systems.length === 0 || new Set(systems).size !== systems.length || systems.some((system) => !SYSTEMS.includes(system))) {
      errors.push(`${label}: systems must name ${SYSTEMS.join(' and/or ')} once each`);
    }
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 12 || entry.reason.length > 300 || /[\r\n]/.test(entry.reason)) {
      errors.push(`${label}: reason must be 12 to 300 characters on one line`);
    }
    const key = skipKey(entry.file, entry.test);
    if (seen.has(key)) errors.push(`${label}: "${entry.test}" in ${entry.file} is listed twice`);
    seen.add(key);
  });
  return errors;
}

// The skips each system may have, from a usable list: Map of file+name to the set of systems.
function allowedSkips(list) {
  const allowed = new Map();
  for (const entry of list.skips) allowed.set(skipKey(entry.file, entry.test), { entry, systems: new Set(entry.systems) });
  return allowed;
}

// The skipped and todo tests a file entry names, or an error when the entry counts more than it names.
function namedSkips(system, entry, errors) {
  const counted = (Number(entry.skipped) || 0) + (Number(entry.todo) || 0);
  const list = Array.isArray(entry.skipped_tests) ? entry.skipped_tests : [];
  const named = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name || !['skip', 'todo'].includes(item.kind)) {
      errors.push(`${system}: ${entry.file} has a skipped test entry that is not { name, kind }`);
      continue;
    }
    named.push(item);
  }
  // A skipped suite is named but not counted, so a file may name more than it counts, never fewer.
  if (list.length < counted) errors.push(`${system}: ${entry.file} counted ${Number(entry.skipped) || 0} skipped and ${Number(entry.todo) || 0} todo tests but its summary names ${list.length}`);
  return named;
}

function assertManifest(manifest, discovered) {
  const errors = manifestErrors(manifest, discovered);
  if (errors.length) throw new Error(`The test shard manifest ${MANIFEST_REL} is not usable:\n- ${errors.join('\n- ')}`);
}

function shardIds(manifest, system) {
  return manifest.systems[system].shards.map((shard) => shard.id);
}

// The files one shard runs, in discovery order. Unknown shards and empty shards are errors.
function resolveShard(manifest, system, shardId, discovered) {
  assertManifest(manifest, discovered);
  if (!SYSTEMS.includes(system)) throw new Error(`Unknown system "${system}". Use ${SYSTEMS.join(' or ')}.`);
  const shards = manifest.systems[system].shards;
  const shard = shards.find((item) => item.id === shardId);
  if (!shard) throw new Error(`Unknown shard "${shardId}" for ${system}. Shards: ${shardIds(manifest, system).join(', ')}.`);
  let files;
  if (shard.rest) {
    const named = new Set(shards.filter((item) => !item.rest).flatMap((item) => item.files));
    files = discovered.filter((file) => !named.has(file));
  } else {
    const listed = new Set(shard.files);
    files = discovered.filter((file) => listed.has(file));
  }
  if (!files.length) throw new Error(`Shard "${shardId}" for ${system} has no test files.`);
  return files;
}

// Every shard's files for one system; the union is the discovered list with no file twice.
function systemShards(manifest, system, discovered) {
  return shardIds(manifest, system).map((id) => ({ id, files: resolveShard(manifest, system, id, discovered) }));
}

// The order a shard hands its files to its runner: longest measured first, so the long files start
// while the short ones fill the other slots. Files with no measurement keep discovery order last.
function runOrder(files, durations = {}) {
  return files
    .map((file, index) => ({ file, index, seconds: typeof durations[file] === 'number' ? durations[file] : -1 }))
    .sort((a, b) => (b.seconds - a.seconds) || (a.index - b.index))
    .map((item) => item.file);
}

// Estimated wall time of one shard: the runner starts files in order as its slots free up.
function estimateShardSeconds(files, durations = {}, concurrency = DEFAULT_CONCURRENCY) {
  const slots = new Array(Math.max(1, concurrency)).fill(0);
  for (const file of runOrder(files, durations)) {
    const next = slots.indexOf(Math.min(...slots));
    slots[next] += typeof durations[file] === 'number' ? durations[file] : 0;
  }
  return Math.max(...slots);
}

// A file's time limit on one system, from the manifest's budgets: its raised budget, else the
// system's per-file budget, or undefined when the system has none. The duration check, the shard
// runner's re-measure and the timing refresh all read this one rule.
function fileLimit(budgets, system, file) {
  const limit = ((budgets && budgets.seconds_per_file) || {})[system];
  if (limit === undefined) return undefined;
  const raise = ((budgets && budgets.raised) || {})[`${system}:${file}`];
  return raise ? raise.seconds : limit;
}

function relativeTestFile(root, file) {
  return path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
}

// Every problem with the results of the jobs a check needs (the toJSON(needs) object): each required
// job is there, and every job in it succeeded. A skipped, failed or cancelled job fails the check.
function jobErrors(needs, requiredJobs) {
  if (!Array.isArray(requiredJobs) || requiredJobs.length === 0) return ['the jobs the check requires are not named'];
  if (!needs || typeof needs !== 'object' || Array.isArray(needs) || Object.keys(needs).length === 0) return ['the test leg results (needs) are missing'];
  const errors = [];
  for (const job of requiredJobs) if (!Object.hasOwn(needs, job)) errors.push(`required job ${job} is missing from needs`);
  for (const [job, value] of Object.entries(needs)) {
    const result = value && value.result;
    if (result !== 'success') errors.push(`test job ${job} finished as ${result || 'unknown'}, not success`);
  }
  return errors;
}

// The one check behind the aggregate CI step: every leg succeeded, and for each system the leg
// summaries cover the discovered files exactly once, each with at least one test and no failure.
// requiredJobs: the jobs `needs` must hold; a missing or empty list fails the check. commit: when
// given (in CI, the commit the run tested), every shard summary must say it tested that commit, so
// results reused from another run only count when that run tested the same code. skipList: the parsed skip list; a missing or unusable list
// allows no skip at all.
function verifyCiSummaries({ manifest, discovered, summaries, needs, requiredJobs, commit = null, skipList }) {
  const errors = [];
  const totals = {};
  try { assertManifest(manifest, discovered); }
  catch (error) { return { errors: [error.message], totals }; }
  if (!Array.isArray(requiredJobs) || requiredJobs.length === 0) return { errors: ['the jobs the check requires are not named'], totals };
  const listErrors = skipList === undefined ? [] : skipListErrors(skipList, discovered);
  errors.push(...listErrors.map((error) => `${SKIPS_REL}: ${error}`));
  const allowed = skipList === undefined || listErrors.length ? new Map() : allowedSkips(skipList);
  const skippedOn = new Map(SYSTEMS.map((system) => [system, new Set()]));
  errors.push(...jobErrors(needs, requiredJobs));
  const bySystem = new Map(SYSTEMS.map((system) => [system, new Map()]));
  for (const summary of summaries) {
    if (!summary || summary.schema !== SUMMARY_SCHEMA) {
      errors.push(`a summary does not use ${SUMMARY_SCHEMA}`);
      continue;
    }
    // A clock-ahead run checks only the files that pin a date, so it never stands in for a shard.
    if (summary.clock_offset_days !== undefined) {
      errors.push(`a ${summary.system} summary ran with the clock moved ${summary.clock_offset_days} days ahead, so it does not count as a shard run`);
      continue;
    }
    if (commit && summary.commit !== commit) {
      errors.push(`a ${summary.system} summary of shard ${summary.shard} tested commit ${String(summary.commit || 'unknown').slice(0, 12)}, not ${commit.slice(0, 12)}`);
      continue;
    }
    const legs = bySystem.get(summary.system);
    if (!legs) {
      errors.push(`a summary names unknown system ${summary.system}`);
      continue;
    }
    // A re-run of a shard adds a summary with a higher run attempt, which replaces the older one;
    // two summaries of one shard from the same attempt (or with none recorded) are an error.
    const earlier = legs.get(summary.shard);
    if (earlier) {
      const [was, now] = [earlier.run_attempt, summary.run_attempt];
      if (!(Number.isInteger(was) && Number.isInteger(now) && was !== now)) errors.push(`${summary.system} shard ${summary.shard} reported twice`);
      else if (now > was) legs.set(summary.shard, summary);
      continue;
    }
    legs.set(summary.shard, summary);
  }
  for (const system of SYSTEMS) {
    const expected = systemShards(manifest, system, discovered);
    const legs = bySystem.get(system);
    const seen = new Map();
    const total = { files: 0, tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0, cancelled: 0 };
    for (const id of legs.keys()) if (!expected.some((shard) => shard.id === id)) errors.push(`${system} shard ${id} is not in the manifest`);
    for (const shard of expected) {
      const summary = legs.get(shard.id);
      if (!summary) {
        errors.push(`${system} shard ${shard.id} has no summary`);
        continue;
      }
      if (summary.exit_code !== 0) errors.push(`${system} shard ${shard.id} exited with ${summary.exit_code}`);
      const reported = new Map((Array.isArray(summary.files) ? summary.files : []).map((entry) => [entry.file, entry]));
      for (const file of reported.keys()) if (!shard.files.includes(file)) errors.push(`${system} shard ${shard.id} ran ${file}, which the manifest gives to another shard`);
      for (const file of shard.files) {
        const entry = reported.get(file);
        if (!entry) {
          errors.push(`${system} shard ${shard.id} has no result for ${file} (it did not load, or it was not run)`);
          continue;
        }
        if (seen.has(file)) errors.push(`${system}: ${file} ran in both ${seen.get(file)} and ${shard.id}`);
        seen.set(file, shard.id);
        if (!(entry.tests > 0)) errors.push(`${system}: ${file} ran no tests`);
        if (entry.failed > 0 || entry.cancelled > 0) errors.push(`${system}: ${file} had ${entry.failed} failed and ${entry.cancelled} cancelled tests`);
        total.files += 1;
        for (const key of ['tests', 'passed', 'failed', 'skipped', 'todo', 'cancelled']) total[key] += Number(entry[key]) || 0;
        for (const item of namedSkips(system, entry, errors)) {
          const key = skipKey(file, item.name);
          skippedOn.get(system).add(key);
          if (!allowed.get(key)?.systems.has(system)) {
            errors.push(`${system}: ${file} ${item.kind === 'todo' ? `left "${item.name}" as todo` : `skipped "${item.name}"`}, which ${SKIPS_REL} does not list for ${system}; make it run, or list it with the reason`);
          }
        }
      }
    }
    for (const file of discovered) if (!seen.has(file)) errors.push(`${system}: ${file} was not run by any shard`);
    totals[system] = total;
  }
  for (const [key, { entry, systems }] of allowed) {
    for (const system of systems) {
      if (!skippedOn.get(system).has(key)) errors.push(`${system}: "${entry.test}" in ${entry.file} is listed in ${SKIPS_REL} but did not skip; remove it from the list`);
    }
  }
  return { errors, totals };
}

// A file's name without folders, extensions, a test prefix or suffix, or the number of a split test file:
// tool for scripts/tool.cjs, tests/tool.test.cjs, tests/tool-part2.test.cjs and tests/test_tool.py.
const ownName = (file) => path.posix.basename(file).split('.')[0].replace(/^test[_-]|[_-]test$|-part\d+$/g, '');

// Test files for what a local change touched: changed test files, plus each other changed file's own test
// (the same name). Everything else is CI's: picking every test that names a changed file took in 150 to 290
// of 500 files for a usual change, as most of them name a README, a manifest or a version file.
function touchedTestFiles(changedPaths, discovered) {
  const changed = [...new Set(changedPaths.map((item) => item.split(path.sep).join('/')))];
  const owned = new Map(changed.filter((file) => !discovered.includes(file)).map((file) => [ownName(file), file]));
  owned.delete('');
  return discovered.flatMap((file) => {
    if (changed.includes(file)) return [{ file, reason: 'changed' }];
    return owned.has(ownName(file)) ? [{ file, reason: `tests ${owned.get(ownName(file))}` }] : [];
  });
}

// The wider set a local change may affect: changed test files, plus test files that name a changed
// non-test file by its file name (scripts, contracts, docs and helpers they load or read).
function affectedTestFiles(changedPaths, discovered, readText) {
  const selected = new Map();
  const changed = [...new Set(changedPaths.map((item) => item.split(path.sep).join('/')))];
  for (const file of changed) if (discovered.includes(file)) selected.set(file, 'changed');
  const others = changed.filter((file) => !discovered.includes(file));
  if (others.length) {
    for (const test of discovered) {
      if (selected.has(test)) continue;
      const text = readText(test);
      const hit = others.find((file) => text.includes(path.posix.basename(file)));
      if (hit) selected.set(test, `names ${hit}`);
    }
  }
  return discovered.filter((file) => selected.has(file)).map((file) => ({ file, reason: selected.get(file) }));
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

// One test run: owns its temp folder (removed when the run finishes), one child process per runner
// piece with units in the run, and the one summary it reports. pieces: the bound runner pieces
// (node --test unless others are given); owner: unit -> piece id, as claimUnits gives it, needed
// when more than one piece is bound. A unit no piece of the run owns is never run.
class TestRun {
  constructor({ root, system, tempRoot, pieces = [nodeTest], owner = null, clockOffsetDays = null, env = process.env, spawn = spawnSync, now = wallClock, stdio = 'inherit', out = process.stdout, err = process.stderr, heldWaitMs = HELD_WAIT_MS }) {
    this.root = root;
    this.system = system;
    this.tempRoot = path.resolve(tempRoot);
    this.pieces = pieces;
    this.owner = owner;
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
    this.resultFiles = new Set();
  }

  // The run's files grouped by the piece that owns each, in the order the pieces are bound and,
  // within a piece, the order given. A file no piece of the run owns stops the run.
  groups(files) {
    const byId = new Map(this.pieces.map((piece) => [piece.id, { piece, files: [] }]));
    for (const file of files) {
      const id = this.owner ? this.owner.get(relativeTestFile(this.root, file)) : (this.pieces.length === 1 ? this.pieces[0].id : undefined);
      if (!byId.has(id)) throw new Error(`${relativeTestFile(this.root, file)} belongs to no runner piece of this run, so it cannot run.`);
      byId.get(id).files.push(file);
    }
    return [...byId.values()].filter((group) => group.files.length);
  }

  // The summary fields of the pieces that run. Every bound piece is checked: two pieces setting one
  // field would leave one piece's value standing for both, and a field named like one of the
  // summary's own keys would replace that key's value.
  summaryFields(groups) {
    const setBy = new Map();
    for (const piece of this.pieces) {
      for (const key of Object.keys(piece.summaryFields())) {
        if (SUMMARY_KEYS.includes(key)) throw new UsageError(`Runner piece ${piece.id} sets the summary field ${key}, which the summary keeps for its own value; give the piece another field name (a generic piece's field is its id).`);
        if (setBy.has(key)) throw new UsageError(`Runner pieces ${setBy.get(key)} and ${piece.id} both set the summary field ${key}; give each piece its own field names.`);
        setBy.set(key, piece.id);
      }
    }
    return Object.assign({}, ...groups.map(({ piece }) => piece.summaryFields()));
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
      try { this.leftBehind = fs.readdirSync(this.folder).filter((name) => !this.resultFiles.has(name) && name !== RUN_MARKER).sort(); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (this.leftBehind.length) this.err.write(`Tests left ${this.leftBehind.length} temp item(s) behind: ${this.leftBehind.join(', ')}. Each test removes what it makes (t.after or finally with fs.rmSync), so this run fails.\n`);
      removeHeld(this.folder, { timeoutMs: this.heldWaitMs });
      if (!fs.existsSync(this.folder)) return true;
    } catch {}
    this.err.write(`Could not remove the test temp folder ${this.folder}. The next run removes it once it is more than a day old and no longer held open.\n`);
    return false;
  }

  childEnv(piece) {
    const env = { ...this.env, TEMP: this.folder, TMP: this.folder, TMPDIR: this.folder };
    // toolkit-test-temp-guard.cjs watches the real update-report folder; it lives under the
    // temp root the run started with, not the run's own folder.
    env.TOOLKIT_TEST_REAL_TEMP = this.env.TOOLKIT_TEST_REAL_TEMP || os.tmpdir();
    // Fixture repositories name origins that do not exist: governance never reads the network in a
    // test run (a credential helper asked about them leaves files in the run folder).
    env.TOOLKIT_GOVERNANCE_OFFLINE = '1';
    // On Windows each git the tests start is then one process, not a starter and the real program.
    Object.assign(env, directGitEnv(this.env));
    if (this.clockOffsetDays !== null) Object.assign(env, piece.clockEnv(this.env, this.clockOffsetDays));
    return env;
  }

  // Runs the files and returns { exitCode, summary }: each piece's runner in turn over only its own
  // files, in one run folder, into one summary. A piece's records count only for its own files, and
  // the run's exit code is the first non-zero exit of a runner. The run folder is removed in every
  // case and anything tests left in it fails the run; a marked folder an interrupted run left is
  // removed by the next run once it is a day old.
  run(files, { concurrency = DEFAULT_CONCURRENCY, label = 'tests' } = {}) {
    const groups = this.groups(files);
    const fixed = groups.filter(({ piece }) => !movesClock(piece));
    if (this.clockOffsetDays !== null && fixed.length) throw new UsageError(clockRefusal(fixed));
    const fields = this.summaryFields(groups);
    this.createFolder();
    let exitCode = 1;
    let summary = null;
    try {
      this.out.write(`Running ${files.length} test file(s) (${label}) in temp folder ${this.folder}, removed when the run finishes.\n`);
      if (this.clockOffsetDays !== null) this.out.write(`Node's clock runs ${this.clockOffsetDays} days ahead in the test processes.\n`);
      const records = [];
      let status = 0;
      for (const { piece, files: own } of groups) {
        if (groups.length > 1) this.out.write(`${piece.id}: ${own.length} test file(s).\n`);
        const name = `test-results-${piece.id}.jsonl`;
        this.resultFiles.add(name);
        const results = path.join(this.folder, name);
        const { command, args } = piece.command({ files: own, concurrency, resultsFile: results });
        const result = this.spawn(command, args, { cwd: this.root, env: this.childEnv(piece), stdio: this.stdio, windowsHide: true });
        if (result.error) throw result.error;
        if (status === 0) status = result.status === null ? 1 : result.status;
        const mine = new Set(own.map((file) => relativeTestFile(this.root, file)));
        const fileOf = (record) => (record.skipped_test ? record.skipped_test.file : record.file);
        records.push(...piece.readResults(results).filter((record) => fileOf(record) && mine.has(relativeTestFile(this.root, fileOf(record)))));
      }
      exitCode = status;
      summary = summarize(this.root, this.system, files, records, exitCode, fields);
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
      .map((entry) => ({ entry, limit: fileLimit(this.budgets, this.system, entry.file) }))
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

// A run's summary from its piece's result records: one entry per file in the order given, and the
// files with no record (they did not load) as missing.
function summarize(root, system, files, lines, exitCode, fields = {}) {
  const byFile = new Map();
  const skippedByFile = new Map();
  for (const line of lines) {
    const skipped = line.skipped_test;
    if (skipped) {
      if (!skipped.file) continue;
      const file = relativeTestFile(root, skipped.file);
      if (!skippedByFile.has(file)) skippedByFile.set(file, []);
      skippedByFile.get(file).push({ name: skipped.name, kind: skipped.kind, suite: Array.isArray(skipped.suite) ? skipped.suite : [] });
    } else if (line.file) byFile.set(relativeTestFile(root, line.file), line);
  }
  const entries = [];
  const missing = [];
  for (const file of files.map((item) => relativeTestFile(root, item))) {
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
  return { schema: SUMMARY_SCHEMA, system, exit_code: exitCode, ...fields, files: entries, missing };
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

// The paths a branch changed since its merge base with base, committed or not.
function changedPaths(root, base) {
  const mergeBase = git(root, ['merge-base', base, 'HEAD']).trim();
  const committed = git(root, ['diff', '--name-only', `${mergeBase}...HEAD`]).split('\n');
  const working = git(root, ['status', '--porcelain', '--untracked-files=all']).split('\n').map((line) => line.slice(3).replace(/^.* -> /, ''));
  return [...new Set([...committed, ...working].map((item) => item.trim().replace(/^"|"$/g, '')).filter(Boolean))];
}

// Every path git tracks in root, repo-relative with forward slashes.
function trackedPaths(root) {
  return git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
}

// Every JSON summary under dir, nested folders included.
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

module.exports = Object.freeze({
  DEFAULT_CONCURRENCY,
  MANIFEST_REL,
  MANIFEST_SCHEMA,
  REMEASURE_MAX_FILES,
  ROOT,
  RUN_MARKER,
  SKIPS_REL,
  SKIPS_SCHEMA,
  SUMMARY_SCHEMA,
  SYSTEMS,
  ShardRemeasure,
  TestRun,
  UsageError,
  affectedTestFiles,
  assertManifest,
  changedPaths,
  claimUnits,
  discoverUnits,
  estimateShardSeconds,
  fileLimit,
  jobErrors,
  loadManifest,
  loadSkipList,
  manifestErrors,
  measuringRun,
  pieceIdErrors,
  platformSystem,
  readSummaries,
  relativeTestFile,
  resolveShard,
  runOrder,
  shardIds,
  skipListErrors,
  summarize,
  systemShards,
  tempRootError,
  testedCommit,
  totalsLine,
  touchedTestFiles,
  trackedPaths,
  verifyCiSummaries,
  verifyCommit,
  writeJson,
});
