#!/usr/bin/env node
'use strict';

// Refreshes the measured per-file test times in the legs of the test config (.github/toolkit-tests.json)
// from the leg summaries of the newest green Toolkit Tests runs on main: each file's middle time over up
// to 5 runs, so one fast or slow runner moves no file. It makes no model calls.
//
//   node repo/scripts/refresh-shard-timings.cjs [--repo-root <checkout>] [--run <id> ...] [--write | --open-pr]
// --repo-root selects another repository using the same test config and Toolkit Tests summary contract.
//
// Without a flag it only reports. Each shard job already uploads its run-tests.cjs summary (per-file
// seconds) as a test-summary-<shard>-attempt-<n>-<commit> artifact, so this reads those through read-only `gh` and changes
// nothing. A run over 6 days old is left out beside a newer one, because GitHub keeps the summaries 7 days.
// --run <id>, once for each run, reads those finished Toolkit Tests runs instead, for example a pull request's
// run that measured a new or split test file. It reports the refresh triggers it checks:
//   - more than 10% of test files have no measured time;
//   - with the fresh times, the slowest shard is over 1.5x its fastest on Linux, 1.3x on Windows;
//   - a file is over its per-file budget (budgets in the manifest) in the slowest of those runs.
//     Refreshing cannot fix this: the report says to split or speed up that file.
// --write updates the manifest in this checkout when the first two triggers fire: durations from
// the run and, when the shards are out of balance, files moved between the named shards (the rest
// shard keeps every file no named shard lists). --open-pr does the same on a new branch from
// origin/main in a temporary worktree, pushes it and opens a pull request; with no trigger crossed
// it opens nothing. While an earlier refresh pull request is open it opens no second one, with one
// exception: its own that GitHub says conflicts with main is closed with a comment and replaced by a
// fresh one from current main (shard-timing-pulls.cjs says which it may close). Any other is left alone
// and named with its reason, and one open for over 7 days fails the run naming it: merge or close it.
// --warn-if-due is the report for a run without the governance App, where the App is optional: when
// a refresh trigger crossed it stays green and writes a GitHub warning annotation with the owner's step.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const shards = require('./ci-test-shards.cjs');
const { COLUMNS, spreadFromSummaries } = require('./measure-test-spread.cjs');
const { REFRESH_BRANCH_PREFIX, ShardTimingPulls, TITLE } = require('./shard-timing-pulls.cjs');
const { SETTING_NAMES, remoteGroupRefusal } = require('./toolkit-push-destinations.cjs');
const { FOLDER, folderContents, removeHeld } = require('./toolkit-held-remove.cjs');

const WORKFLOW_FILE = 'toolkit-tests.yml';
const ARTIFACT_PATTERN = 'test-summary-*';
const UNTIMED_SHARE = 0.1;
const IMBALANCE_RATIO = Object.freeze({ linux: 1.5, windows: 1.3 });
const CONCURRENCY = 3; // run-tests.cjs default; node --test runs three files at a time per shard
const STALE_PR_DAYS = 7;
const RUNS = 5;
const RUN_DAYS = 6; // GitHub keeps the summaries 7 days
// What the refresh reads and writes: the test config's legs and its Toolkit Tests runs on main.
const BRANCH = 'main';
const WORKFLOW_NAME = 'Toolkit Tests';

const USAGE = 'Usage: node repo/scripts/refresh-shard-timings.cjs [--repo-root <checkout>] [--run <id> ...] [--write | --open-pr | --warn-if-due]\nBalance trigger: over 1.5x on Linux, over 1.3x on Windows.';

class UsageError extends Error {}

function parseArgs(argv) {
  const options = { runs: [], write: false, openPr: false, warnIfDue: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--write') options.write = true;
    else if (arg === '--open-pr') options.openPr = true;
    else if (arg === '--warn-if-due') options.warnIfDue = true;
    else if (arg === '--repo-root') {
      const value = argv[index += 1];
      if (!value || !path.isAbsolute(value)) throw new UsageError('--repo-root needs an absolute checkout path');
      options.root = value;
    }
    else if (arg === '--run') {
      const value = argv[index += 1];
      if (!/^[0-9]+$/.test(value || '')) throw new UsageError('--run needs a numeric run id');
      if (!options.runs.includes(value)) options.runs.push(value);
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new UsageError(`Unknown argument: ${arg}`);
  }
  if ([options.write, options.openPr, options.warnIfDue].filter(Boolean).length > 1) throw new UsageError('Use one of --write, --open-pr or --warn-if-due');
  return options;
}

// Per-file seconds by system from run-tests.cjs summaries, for discovered test files and passing shards
// only (spreadFromSummaries): `middle` places the files, `slowest` is held against each file's budget.
function timingsFromSummaries(summaries, discovered) {
  const { files } = spreadFromSummaries(summaries, discovered);
  const column = (name) => Object.fromEntries(shards.SYSTEMS.map((system) => [system, Object.fromEntries(Object.entries(files[system]).map(([file, row]) => [file, row[COLUMNS.indexOf(name)]]))]));
  return { middle: column('p50'), slowest: column('max') };
}

function shardEstimates(manifest, system, discovered, durations) {
  return shards.systemShards(manifest, system, discovered)
    .map(({ id, files }) => ({ id, seconds: Math.round(shards.estimateShardSeconds(files, durations, CONCURRENCY) * 10) / 10 }));
}

function imbalance(estimates) {
  const values = estimates.map((item) => item.seconds);
  const fastest = Math.min(...values);
  return fastest > 0 ? Math.max(...values) / fastest : (Math.max(...values) > 0 ? Infinity : 1);
}

// Moves files between a system's shards so their estimated times are close: longest files first,
// each to the shard that would finish soonest with it. Shard ids and the rest shard stay.
function rebalance(manifest, system, discovered, durations) {
  const list = manifest.systems[system].shards;
  const buckets = list.map(() => []);
  const ordered = shards.runOrder(discovered, durations);
  for (const file of ordered) {
    let best = 0;
    let bestSeconds = Infinity;
    buckets.forEach((files, index) => {
      const seconds = shards.estimateShardSeconds([...files, file], durations, CONCURRENCY);
      if (seconds < bestSeconds) { best = index; bestSeconds = seconds; }
    });
    buckets[best].push(file);
  }
  return list.map((shard, index) => (shard.rest ? { id: shard.id, rest: true } : { id: shard.id, files: [...buckets[index]].sort() }));
}

// The report and, when a refresh trigger fired, the refreshed manifest. Never touches the file system.
function planRefresh(manifest, discovered, { middle, slowest }) {
  const findings = [];
  const lines = [];
  const next = JSON.parse(JSON.stringify(manifest));
  const budgets = manifest.budgets || {};
  let refresh = false;
  for (const system of shards.SYSTEMS) {
    const recorded = (manifest.durations_seconds || {})[system] || {};
    const measured = middle[system] || {};
    const files = discovered;
    const untimed = files.filter((file) => typeof recorded[file] !== 'number');
    if (untimed.length > files.length * UNTIMED_SHARE) {
      refresh = true;
      findings.push(`${system}: ${untimed.length} of ${files.length} test files have no recorded time`);
    }
    const missing = files.filter((file) => typeof measured[file] !== 'number');
    if (missing.length) lines.push(`${system}: the runs have no time for ${missing.length} file(s); a recorded time is kept where there is one`);
    const merged = {};
    for (const file of files) {
      if (typeof measured[file] === 'number') merged[file] = measured[file];
      else if (typeof recorded[file] === 'number') merged[file] = recorded[file];
    }
    next.durations_seconds = next.durations_seconds || {};
    next.durations_seconds[system] = merged;
    const estimates = shardEstimates(manifest, system, discovered, merged);
    const ratio = imbalance(estimates);
    lines.push(`${system}: estimated shard seconds ${estimates.map((item) => `${item.id} ${item.seconds}`).join(', ')}`);
    if (ratio > IMBALANCE_RATIO[system]) {
      refresh = true;
      next.systems[system].shards = rebalance(manifest, system, discovered, merged);
      const after = shardEstimates(next, system, discovered, merged);
      findings.push(`${system}: slowest shard is ${ratio.toFixed(2)}x the fastest (over ${IMBALANCE_RATIO[system]}x); rebalanced to ${after.map((item) => `${item.id} ${item.seconds}`).join(', ')}`);
    }
    for (const [file, seconds] of Object.entries(slowest[system] || {})) {
      const allowed = shards.fileLimit(budgets, system, file);
      if (allowed !== undefined) {
        if (seconds > allowed) findings.push(`${system}: ${file} took ${seconds} s, over its ${allowed} s budget; split it by area or make it faster (refreshing does not fix this)`);
      }
    }
  }
  if (refresh) shards.assertManifest(next, discovered);
  return { refresh, findings, lines, manifest: refresh ? next : manifest };
}

function manifestText(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

// Git in plain C: the reasons below are read by the words git marks its lines with, which it says in the user's language.
const plainGit = (env = process.env) => ({ ...env, LC_ALL: 'C' });

// Runs git or gh with no shell; returns stdout or throws with the command's own error text.
function command(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', windowsHide: true, ...options, ...(program === 'git' && { env: plainGit(options.env) }) });
  if (result.error) throw new Error(`${program} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    // A hint or a warning is no reason: it is told only when nothing else was said.
    const told = [result.stderr, result.stdout].map(said => (said || '').split('\n').map(line => line.trim()).filter(line => line && !/^(?:remote: )?(?:hint|warning):/i.test(line)));
    const lines = told.find(some => some.length) || [(result.stderr || '').trim()];
    throw new Error(`${program} ${args[0]} failed: ${lines.slice(-3).join(' ')}`);
  }
  return result.stdout;
}

const NO_REASON = 'git gave no reason';
const lines = text => text.split(/\r?\n/).filter(Boolean);

// Cleanup must preserve the primary result even when Git cannot start or delete the ref. Its reason is the line Git marks
// as the error: other lines, as a warning, tell of something else.
function gitCommand(root, args) {
  try {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, env: plainGit(), maxBuffer: 256 * 1024 * 1024 });
    return { ok: !result.error && result.status === 0, stdout: result.stdout || '', said: result.error?.message || /^(?:error|fatal): .*/m.exec(result.stderr)?.[0] };
  } catch (error) {
    return { ok: false, stdout: '', said: error.message };
  }
}

// The runs to read: the named ones, else the newest green ones on main, newest first.
function greenRuns(root, named, now) {
  const fields = 'databaseId,headSha,conclusion,headBranch,workflowName,createdAt';
  if (named.length) {
    // A named run may have failed, for example on a file over its budget or a failed shard. Only the
    // summaries of shards whose tests passed are read (timingsFromSummaries), so every time is from a passing run.
    return named.map((run) => {
      const value = JSON.parse(command('gh', ['run', 'view', run, '--json', fields], { cwd: root }));
      if (!value.conclusion || value.workflowName !== WORKFLOW_NAME) throw new Error(`run ${run} is not a finished ${WORKFLOW_NAME} run`);
      return value;
    });
  }
  const list = JSON.parse(command('gh', ['run', 'list', '--workflow', WORKFLOW_FILE, '--branch', BRANCH, '--event', 'push', '--status', 'success', '--limit', String(RUNS), '--json', fields], { cwd: root }));
  if (!list.length) throw new Error(`no successful ${WORKFLOW_FILE} run on ${BRANCH} was found`);
  return list.filter((run, index) => index === 0 || !(now - Date.parse(run.createdAt) > RUN_DAYS * 86400000));
}

const runNames = (runs) => runs.map((run) => `${run.databaseId} (${run.headSha.slice(0, 7)})`).join(', ');

function downloadSummaries(root, runId) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shard-timings-'));
  try {
    command('gh', ['run', 'download', String(runId), '--pattern', ARTIFACT_PATTERN, '--dir', dir], { cwd: root });
    const summaries = [];
    for (const folder of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!folder.isDirectory()) continue;
      for (const file of fs.readdirSync(path.join(dir, folder.name))) {
        if (file.endsWith('.json')) summaries.push(JSON.parse(fs.readFileSync(path.join(dir, folder.name, file), 'utf8')));
      }
    }
    if (!summaries.length) throw new Error(`run ${runId} has no ${ARTIFACT_PATTERN} artifacts (they are kept for 7 days)`);
    return summaries;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function prBody(runs, plan, replaced = []) {
  return [
    `Refreshes the measured test times in \`${shards.MANIFEST_REL}\` to each file's middle time in the test summaries of ${WORKFLOW_NAME} ${runs.length > 1 ? `runs on ${BRANCH}, newest first` : `run on ${BRANCH}`}: ${runNames(runs)}.`,
    '',
    ...(replaced.length ? [`Replaces ${numbers(replaced)}, which could no longer merge.`, ''] : []),
    'Triggers crossed:',
    ...plan.findings.map((finding) => `- ${finding}`),
    '',
    'Made by `node <Toolkit>/repo/scripts/refresh-shard-timings.cjs --repo-root <checkout> --open-pr`, which makes no model calls. Only the shard manifest changes; no test is added, removed or skipped.',
    '',
    'This is a generated candidate. Review route: scripted carry (shard-timings). The merge train finder boards it with no G2 only while it stays a manifest-only redistribution from this bot branch (measured times and the files each named shard lists; budgets and every shard unchanged) and its required checks are green on Linux and Windows. Anything more needs the full gates: G0, a fresh G1 and a full G2. The shard manifest is RISKY: merged alone with task auto-merge on and the auto-merge check accepting it, it lands with no card and one notice after; otherwise, or in a merge train, the owner\'s merge card stays.',
    'Budget or generator changes need their own impact assessment.',
    '',
    // The merge check and the train finder read the UAT line; without it the pull request can neither
    // auto-merge nor board a train.
    'UAT: NOT_REQUIRED (manifest-only shard redistribution; both CI systems run every changed shard)',
  ].join('\n');
}

const numbers = pulls => pulls.map(pull => `#${pull.number}`).join(', ');

// The environment that gives one git command a setting, beside those it holds already.
function withGitSetting(env, name, value) {
  const index = Number.parseInt(env.GIT_CONFIG_COUNT || '0', 10) || 0;
  return { ...env, GIT_CONFIG_COUNT: String(index + 1), [`GIT_CONFIG_KEY_${index}`]: name, [`GIT_CONFIG_VALUE_${index}`]: value };
}

// On GitHub the workflow reads runs with its built-in token and publishes with the governance App's
// token, given as TOOLKIT_SHARD_PUBLISH_TOKEN. The push and the pull request then use that token, the
// push through an environment-only git header (never a command-line argument or a saved config).
function publishEnv(env = process.env) {
  const token = env.TOOLKIT_SHARD_PUBLISH_TOKEN;
  if (!token) return undefined;
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  const out = { ...withGitSetting(env, 'http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basic}`), GH_TOKEN: token };
  delete out.TOOLKIT_SHARD_PUBLISH_TOKEN;
  delete out.GITHUB_TOKEN;
  return out;
}

const CHANGED = 'something changed in it while it was being removed';
// With the time of the last change of any kind, which nobody can put back as they can the time of the last edit.
const looked = at => folderContents(at, { mark: stat => `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` });

// Takes away what `there` (looked) found in the worktree `tree`, and nothing that came or changed since. Nothing goes when
// a second look differs or `check` throws; what comes while the files go stops it there and stays. The file that ties the
// worktree to its repository goes last, after one more `check`, so what stays is still a worktree.
function removeFound(tree, there, check) {
  const tie = path.join(tree, '.git');
  const remove = (at) => {
    if (there.get(at) === FOLDER) {
      try { fs.rmdirSync(at); } catch (error) { throw ['ENOTEMPTY', 'EEXIST'].includes(error.code) ? new Error(CHANGED) : error; }
    } else {
      const same = () => { if (looked(at)?.get(at) !== there.get(at)) throw new Error(CHANGED); };
      same();
      removeHeld(at, { recursive: false, what: 'the file', beforeRetry: same });
    }
  };
  const now = looked(tree);
  if (now?.size !== there.size || [...now].some(([at, mark]) => there.get(at) !== mark)) throw new Error(CHANGED);
  check();
  for (const at of [...there.keys()].reverse()) if (at !== tree && at !== tie) remove(at);
  check();
  if (fs.readdirSync(tree).length > 1) throw new Error(CHANGED);
  remove(tie);
  remove(tree);
}

// The refresh pull requests on GitHub, read with the plain sign-in and closed with the publishing one.
// An App's token cannot ask who it is, so the workflow passes the App's name (APP_SLUG).
function timingPulls(root, { env = process.env, wait = seconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000) } = {}) {
  const publishing = publishEnv(env);
  const gh = (args, { write = false } = {}) => command('gh', args, { cwd: root, maxBuffer: 256 * 1024 * 1024, ...(write && publishing ? { env: publishing } : {}) });
  const account = () => {
    if (publishing) return env.APP_SLUG ? `${env.APP_SLUG}[bot]` : null;
    return gh(['api', 'user', '--jq', '.login']).trim();
  };
  return new ShardTimingPulls({ gh, account, wait, base: BRANCH, file: shards.MANIFEST_REL });
}

// The branch for a new refresh; `branch` is null when this run's measurements already had their pull
// request (on `newest`). Old branches stay, so the same run takes the next free number: when it replaces
// a pull request, or when its newest branch never got one (a run that failed after publishing it).
function freshBranch(root, run, pulls, replaced) {
  const name = `${REFRESH_BRANCH_PREFIX}${run.headSha.slice(0, 7)}`;
  const taken = command('git', ['ls-remote', '--heads', 'origin', `refs/heads/${name}*`], { cwd: root }).split(/\r?\n/)
    .map(line => line.split('\trefs/heads/')[1]).filter(Boolean)
    .map(branch => (branch === name ? 1 : Number(/^-([1-9][0-9]*)$/.exec(branch.slice(name.length))?.[1] || 0)));
  const last = Math.max(0, ...taken);
  if (!last) return { branch: name };
  const newest = last === 1 ? name : `${name}-${last}`;
  if (!replaced.length && pulls.hadPull(newest)) return { branch: null, newest };
  return { branch: `${name}-${last + 1}` };
}

// Opens one refresh pull request from current main. `replaced` are the run's own open ones that conflict:
// they are closed only once the fresh branch is on GitHub, right before the fresh one opens. Each is
// looked at again right before its own close, and once more before the opening: when anything changed, the
// run stops there. The published branch then stays with no pull request, and the next run that needs one
// takes the next free name (freshBranch).
// The work is done in a temporary worktree on no branch: the branch is made on GitHub only, so a failed run leaves
// none on this computer to stop the next one, and one that somebody has there under the same name plays no part.
// The newest run names the branch and the commit.
function openPr(root, runs, out, { pulls = timingPulls(root), replaced = [] } = {}) {
  const [run] = runs;
  const { branch, newest } = freshBranch(root, run, pulls, replaced);
  if (!branch) {
    out.write(`Branch ${newest} already had its pull request; no new pull request.\n`);
    return 0;
  }
  const fetchRef = `refs/toolkit/fetch/${process.pid}-${randomBytes(12).toString('hex')}`;
  let parent;
  let tree;
  let written;
  // The commits this run knows to be on GitHub.
  const onGitHub = [];
  // Takes away the temporary worktree, whose folder this run made. One that is or was on any other commit stays, and so
  // does one that is locked or holds any other file or edit than this run's own, one that git ignores and a repository
  // of its own included, whatever this computer's git settings hide (status.showUntrackedFiles, core.ignoreStat,
  // core.fsmonitor). So does one whose look failed, or where git was told to skip a file: an edit there would not show.
  // Git's own remove takes ignored files too, so the run removes only the files it found here before git looked.
  const removeTree = () => {
    const at = gitCommand(tree, ['rev-parse', 'HEAD', '--git-path', 'locked']);
    const [last, lockFile] = lines(at.stdout);
    // The commit that only this folder may hold: the last one, or one that somebody made here and then went back from.
    const holds = () => {
      const been = gitCommand(tree, ['rev-list', '--walk-reflogs', 'HEAD']);
      const unknown = lines(been.stdout).find(commit => !onGitHub.includes(commit));
      return !been.ok || !been.stdout.trim() ? 'which commits it was on could not be read' : unknown && `commit ${unknown.slice(0, 7)}, which it was on, is not known to be on GitHub`;
    };
    const held = !at.ok || !onGitHub.includes(last) ? 'its commit is not known to be on GitHub' : holds();
    if (held) {
      out.write(`The temporary worktree ${tree} was left: ${held}. Once nobody needs it, remove it with git worktree remove --force.\n`);
      return;
    }
    const refuseLocked = () => {
      const lock = path.resolve(tree, lockFile);
      if (fs.lstatSync(lock, { throwIfNoEntry: false })) throw new Error(['it is a locked working tree', fs.readFileSync(lock, 'utf8').trim()].filter(Boolean).join(', lock reason: '));
    };
    refuseLocked();
    const manifest = path.join(tree, shards.MANIFEST_REL);
    const own = fs.existsSync(manifest) && fs.readFileSync(manifest, 'utf8') === written;
    const look = (...args) => gitCommand(tree, ['-c', 'core.fsmonitor=false', ...args]);
    const looks = [...(own ? [look('checkout', '--quiet', 'HEAD', '--', shards.MANIFEST_REL)] : []), look('update-index', '--really-refresh')];
    const there = looked(tree);
    const marks = look('ls-files', '-v', '-z');
    const others = look('status', '--porcelain', '--ignored', '--untracked-files=all');
    const failed = [...looks, marks, others].filter(one => !one.ok);
    const tracked = marks.stdout.split('\0').filter(Boolean);
    const known = new Set(['.git', ...tracked.map(entry => entry.slice(2))].map(file => path.join(tree, file)));
    const more = others.stdout || [...there || []].some(([file, mark]) => mark !== FOLDER && !known.has(file));
    // A look that failed and gave no reason found an edit.
    const why = failed.find(one => one.said)?.said || (more && 'it holds more than this run put there') || (!there && 'a part of it could not be read')
      || (tracked.some(entry => /^[Ss] /.test(entry)) && 'git was told to skip a file in it, so an edit there would not show') || (failed.length && NO_REASON);
    if (why) throw new Error(why);
    removeFound(tree, there, () => {
      refuseLocked();
      const now = holds();
      if (now) throw new Error(now);
    });
    const removed = gitCommand(root, ['worktree', 'remove', tree]);
    if (!removed.ok) throw new Error(removed.said || NO_REASON);
  };
  const closed = [];
  // Whether the open ones changed since this run read them; it says what changed.
  const moved = ({ published = false } = {}) => {
    const what = pulls.changed(replaced.filter(pull => !closed.includes(pull)), closed);
    if (!what) return false;
    const stopped = closed.length ? 'closed and opened no more' : published ? 'closed and opened nothing' : 'changed nothing';
    out.write(`The open shard timing pull requests changed while this run worked, so it ${stopped}; the next run looks again. What changed: ${what}.\n`);
    if (published) out.write(`Branch ${branch} is on GitHub without a pull request. It stays, and a later run uses the next free name.\n`);
    return true;
  };
  // Closes each one, looked at again right before; false when one of them changed.
  const closeEach = (next, state) => {
    for (const pull of replaced) {
      if (moved(state)) return false;
      pulls.close(pull.number, next);
      closed.push(pull);
      out.write(`Closed #${pull.number}: it conflicted with ${BRANCH}.\n`);
    }
    return true;
  };
  try {
    command('git', ['fetch', '--quiet', '--no-tags', 'origin', `${BRANCH}:${fetchRef}`], { cwd: root });
    const fetchedCommit = command('git', ['rev-parse', `${fetchRef}^{commit}`], { cwd: root }).trim();
    onGitHub.push(fetchedCommit);
    parent = fs.mkdtempSync(path.join(os.tmpdir(), 'shard-timings-wt-'));
    tree = path.join(parent, 'tree');
    // With a record of each commit the folder is on, also where this computer's git settings keep none.
    command('git', ['worktree', 'add', '--quiet', '--detach', tree, fetchedCommit], { cwd: root, env: withGitSetting(process.env, 'core.logAllRefUpdates', 'true') });
    const discovered = shards.discoverTestFiles(tree);
    const plan = planRefresh(shards.loadManifest(tree), discovered, timingsFromSummaries(runs.flatMap((one) => downloadSummaries(root, one.databaseId)), discovered));
    for (const finding of plan.findings) out.write(`- ${finding}\n`);
    if (!plan.refresh) {
      if (!closeEach(`No fresh one opens, because the shards on current ${BRANCH} need no refresh now.`)) return 0;
      out.write(`No refresh trigger crossed on origin/${BRANCH}; no pull request.\n`);
      return 0;
    }
    written = manifestText(plan.manifest);
    fs.writeFileSync(path.join(tree, shards.MANIFEST_REL), written);
    command('git', ['add', shards.MANIFEST_REL], { cwd: tree });
    const env = publishEnv();
    const publish = { cwd: tree, ...(env ? { env } : {}) };
    const group = remoteGroupRefusal(command('git', SETTING_NAMES, publish).split(/\r?\n/));
    if (group) throw new Error(`${group.stopped} Next: ${group.next}`);
    if (moved()) return 0;
    command('git', ['commit', '--quiet', '-m', `Refresh test shard timings from ${BRANCH} run ${run.databaseId}`], { cwd: tree });
    const commit = command('git', ['rev-parse', 'HEAD'], { cwd: tree }).trim();
    command('git', ['push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`], publish);
    onGitHub.push(commit);
    try {
      const published = { published: true };
      if (!closeEach(`The fresh one from current ${BRANCH} is on branch \`${branch}\`.`, published) || moved(published)) return 0;
      const url = command('gh', ['pr', 'create', '--base', BRANCH, '--head', branch, '--title', TITLE, '--body', prBody(runs, plan, replaced)], publish).trim();
      out.write(`Opened ${url}\n`);
    } catch (error) {
      throw new Error(`${closed.length ? `${numbers(closed)} closed, but the` : 'the'} fresh pull request from branch ${branch} is not known to be open (${error.message}). The next run checks, and opens one if it is missing.`);
    }
    return 0;
  } finally {
    try {
      const cleanup = gitCommand(root, ['update-ref', '-d', fetchRef]);
      if (!cleanup.ok) out.write(`Warning: could not remove owned fetch ref ${fetchRef}; it may remain.\n`);
    } finally {
      // Whatever goes wrong here, what the run itself did stands.
      try { if (tree && fs.existsSync(tree)) removeTree(); } catch (error) { out.write(`Warning: could not remove the temporary worktree ${tree}; it may remain (${error.message}).\n`); }
      if (parent && !fs.existsSync(tree)) {
        try { fs.rmdirSync(parent); } catch { out.write(`Warning: could not remove the temporary folder ${parent}; it may remain.\n`); }
      }
    }
  }
}

function main(argv = process.argv.slice(2), { root = shards.ROOT, out = process.stdout, err = process.stderr, readRuns = greenRuns, readSummaries = downloadSummaries, publish = openPr, wait, pullsFor = timingPulls, now = Date.now() } = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  if (options.help) { out.write(`${USAGE}\n`); return 0; }
  root = options.root || root;
  try {
    const runs = readRuns(root, options.runs, now);
    for (const run of runs) out.write(`${WORKFLOW_NAME} run ${run.databaseId} on ${run.headBranch} (${run.headSha.slice(0, 7)})\n`);
    if (options.openPr) {
      if (runs.some((run) => run.headBranch !== BRANCH)) throw new Error(`--open-pr reads ${BRANCH} runs only`);
      const pulls = pullsFor(root, { wait });
      const open = pulls.open().map(pull => pulls.look(pull));
      if (open.some(pull => pull.verdict !== 'conflict')) {
        out.write(`A shard timing pull request is already open (${numbers(open)}); no new pull request.\n`);
        for (const pull of open) out.write(`- #${pull.number} ${pull.verdict === 'left' ? 'left alone' : 'unchanged'}: ${pull.why}.\n`);
        const stale = open.filter(pull => now - Date.parse(pull.createdAt || '') > STALE_PR_DAYS * 86400000);
        if (stale.length) {
          err.write(`Shard timing pull request${stale.length > 1 ? 's' : ''} open over ${STALE_PR_DAYS} days: ${stale.map(pull => `#${pull.number} (open since ${String(pull.createdAt).slice(0, 10)})`).join(', ')}. Owner or controller: merge or close ${stale.length > 1 ? 'them' : 'it'}; the next run then opens a fresh refresh.\n`);
          return 1;
        }
        return 0;
      }
      return publish(root, runs, out, { pulls, replaced: open });
    }
    const discovered = shards.discoverTestFiles(root);
    const plan = planRefresh(shards.loadManifest(root), discovered, timingsFromSummaries(runs.flatMap((run) => readSummaries(root, run.databaseId)), discovered));
    for (const line of plan.lines) out.write(`${line}\n`);
    for (const finding of plan.findings) out.write(`- ${finding}\n`);
    if (!plan.refresh) out.write('No refresh trigger crossed.\n');
    else if (options.write) {
      fs.writeFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), manifestText(plan.manifest));
      out.write(`Updated ${shards.MANIFEST_REL}.\n`);
    } else if (options.warnIfDue) {
      const step = `set up the governance App (TOOLKIT_GOVERNANCE_APP_CLIENT_ID and TOOLKIT_GOVERNANCE_APP_PRIVATE_KEY) so the daily run opens the pull request, or run node repo/scripts/refresh-shard-timings.cjs --write and open the pull request by hand.`;
      out.write(`::warning::A shard timing refresh is due and this run has no governance App to publish it. The shards still run and check every test file; they are only less balanced. Owner: ${step}\n`);
      return 0;
    } else out.write('A refresh trigger crossed; run again with --write or --open-pr to apply it.\n');
    return 0;
  } catch (error) {
    err.write(`Shard timing refresh could not run: ${error.message}\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ STALE_PR_DAYS, IMBALANCE_RATIO, UNTIMED_SHARE, REFRESH_BRANCH_PREFIX, main, manifestText, parseArgs, planRefresh, publishEnv, rebalance, timingsFromSummaries });
