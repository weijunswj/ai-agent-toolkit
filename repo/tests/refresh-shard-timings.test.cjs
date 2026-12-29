'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing refresh: it reads CI summaries, reports the refresh triggers, and rewrites the
// manifest only when one fired. Fetch tests use local Git only; no gh or network runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { fetchFixture, foreignFetch, loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');
const { configureGitUser, git } = require('./support/toolkit-local-bridge-fixture.cjs');
const timings = require('./support/shard-timing-github.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const { testConfig, writeTestConfig } = require('./support/test-config-fixture.cjs');
const refresh = require('../scripts/refresh-shard-timings.cjs');
const { uatVerdict } = require('../scripts/toolkit-auto-merge-eligible.cjs');

const FILES = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => `repo/tests/${name}.test.cjs`);

function manifest(durations, extra = {}) {
  return testConfig({
    systems: {
      linux: { shards: [{ id: 'linux-1', files: [FILES[0]] }, { id: 'linux-2', rest: true }] },
      windows: { shards: [{ id: 'windows-1', files: [FILES[0], FILES[1]] }, { id: 'windows-2', rest: true }] },
    },
    durations_seconds: { linux: { ...durations }, windows: { ...durations } },
    ...extra,
  });
}

function summary(system, times) {
  return { schema: shards.SUMMARY_SCHEMA, system, exit_code: 0, files: Object.entries(times).map(([file, seconds]) => ({ file, seconds })), missing: [] };
}

const even = Object.fromEntries(FILES.map((file) => [file, 10]));
// The times of one run: its middle time is also its slowest.
const oneRun = (times) => ({ middle: times, slowest: times });
// The open refresh pull requests, each one that can still merge (shard-timing-pulls.test.cjs has the rest).
const openPulls = (...pulls) => () => ({ open: () => pulls, look: (pull) => ({ ...pull, verdict: 'merges', why: 'it can still merge' }) });

test('arguments: report by default, one of --write, --open-pr or --warn-if-due, numeric --run', () => {
  assert.deepEqual(refresh.parseArgs([]), { runs: [], write: false, openPr: false, warnIfDue: false });
  assert.deepEqual(refresh.parseArgs(['--run', '123', '--write']).runs, ['123']);
  assert.deepEqual(refresh.parseArgs(['--run', '123', '--run', '456', '--run', '123']).runs, ['123', '456'], 'a run named twice counts once');
  assert.equal(refresh.parseArgs(['--warn-if-due']).warnIfDue, true);
  for (const pair of [['--write', '--open-pr'], ['--write', '--warn-if-due'], ['--open-pr', '--warn-if-due']]) assert.throws(() => refresh.parseArgs(pair), /Use one of --write, --open-pr or --warn-if-due/);
  assert.throws(() => refresh.parseArgs(['--fail-if-due']), /Unknown argument/, 'no run fails on a due refresh any more');
  assert.throws(() => refresh.parseArgs(['--run', 'latest']), /numeric run id/);
  assert.throws(() => refresh.parseArgs(['--merge']), /Unknown argument/);
  // The governed repository's default branch went with the retired governed shard list.
  assert.throws(() => refresh.parseArgs(['--branch', 'main']), /Unknown argument: --branch/);
});

test('summaries give rounded times for discovered files only and refuse other files', () => {
  const fresh = refresh.timingsFromSummaries([summary('linux', { [FILES[0]]: 1.234, 'repo/tests/gone.test.cjs': 5 })], FILES);
  assert.deepEqual(fresh, oneRun({ linux: { [FILES[0]]: 1.2 }, windows: {} }));
  // A failed shard uploads its summary too, but its times come from a failing run.
  const failed = { ...summary('windows', { [FILES[0]]: 99 }), exit_code: 1 };
  assert.deepEqual(refresh.timingsFromSummaries([failed, summary('linux', { [FILES[0]]: 2 })], FILES), oneRun({ linux: { [FILES[0]]: 2 }, windows: {} }));
  assert.throws(() => refresh.timingsFromSummaries([{ schema: 'other', system: 'linux', files: [] }], FILES), /not a toolkit-test-summary/);
});

test('shard balancing reads the shard-run time, never a file re-measured alone', () => {
  // A file run alone is quicker than among other files, so balancing on it would under-fill shards.
  const remeasured = summary('windows', { [FILES[0]]: 136.7 });
  remeasured.files[0].remeasure = { seconds: 61.2, exit_code: 0 };
  assert.deepEqual(refresh.timingsFromSummaries([remeasured], FILES).middle.windows, { [FILES[0]]: 136.7 });
});

test('several runs: the middle time places a file, and the slowest one is held against its budget', () => {
  const runs = [40, 11, 130, 12, 10].map((seconds) => summary('linux', { ...even, [FILES[2]]: seconds }));
  const fresh = refresh.timingsFromSummaries(runs, FILES);
  assert.equal(fresh.middle.linux[FILES[2]], 12, 'neither the slow run nor the quick one sets the time');
  assert.equal(fresh.slowest.linux[FILES[2]], 130);
  const current = manifest(even, { budgets: { seconds_per_file: { linux: 120, windows: 120 } } });
  for (const name of shards.SYSTEMS) current.systems[name].shards[0].files = FILES.slice(0, 3);
  const plan = refresh.planRefresh(current, FILES, { ...fresh, middle: { ...fresh.middle, windows: even } });
  assert.equal(plan.refresh, false, 'one slow runner moves no file');
  assert.deepEqual(plan.findings, [`linux: ${FILES[2]} took 130 s, over its 120 s budget; split it by area or make it faster (refreshing does not fix this)`]);
});

// `gh run list` as GitHub answers it, newest first; `days` is how old each run is.
const runList = (now, days) => days.map((age, index) => ({ databaseId: 100 - index, headSha: String(index).repeat(40), headBranch: 'main', createdAt: new Date(now - age * 86400000).toISOString() }));
for (const [what, days, read] of [
  ['five new runs are all read', [0, 1, 2, 3, 4], [100, 99, 98, 97, 96]],
  ['a run whose summaries are about to go is left out', [0, 1, 6, 6.1, 9], [100, 99, 98]],
  ['the newest run is read however old it is', [30, 31], [100]],
]) {
  test(`the runs a refresh reads: ${what}`, () => {
    const now = Date.parse('2026-12-27T03:00:00Z');
    const { greenRuns } = loadWithCommands('refresh-shard-timings.cjs', ['greenRuns'], () => ({ status: 0, stdout: JSON.stringify(runList(now, days)) }), os.tmpdir());
    assert.deepEqual(greenRuns(shards.ROOT, [], now).map((run) => run.databaseId), read);
  });
}

test('every run read is downloaded and named, and one that cannot be read stops the refresh', (t) => {
  const root = checkout(t);
  const said = [];
  const errors = [];
  const read = [];
  const deps = {
    readRuns: () => runList(Date.now(), [0, 1, 2]),
    readSummaries(_, id) { read.push(id); if (id === 98 && errors.stop) throw new Error('HTTP 502'); return shards.SYSTEMS.map((system) => summary(system, { ...even, [FILES[0]]: id })); },
    out: { write(text) { said.push(text); } }, err: { write(text) { errors.push(text); } },
  };
  assert.equal(refresh.main(['--repo-root', root, '--write'], deps), 0);
  assert.deepEqual(read, [100, 99, 98]);
  for (const id of read) assert.match(said.join(''), new RegExp(`^Toolkit Tests run ${id} on main`, 'm'));
  const written = fs.readFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), 'utf8');
  assert.equal(JSON.parse(written).durations_seconds.linux[FILES[0]], 99);
  errors.stop = true;
  assert.equal(refresh.main(['--repo-root', root, '--write'], deps), 2, 'no refresh on part of the runs');
  assert.match(errors.join(''), /could not run: HTTP 502/);
  assert.equal(fs.readFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), 'utf8'), written);
});

test('balanced and fully timed shards cross no trigger and leave the manifest as it was', () => {
  const current = manifest(even, { systems: {
    linux: { shards: [{ id: 'linux-1', files: FILES.slice(0, 3) }, { id: 'linux-2', rest: true }] },
    windows: { shards: [{ id: 'windows-1', files: FILES.slice(0, 3) }, { id: 'windows-2', rest: true }] },
  } });
  const plan = refresh.planRefresh(current, FILES, oneRun({ linux: even, windows: even }));
  assert.equal(plan.refresh, false);
  assert.deepEqual(plan.findings, []);
  assert.equal(plan.manifest, current);
});

test('more than 10% untimed files trigger a refresh that records the measured times', () => {
  const recorded = Object.fromEntries(FILES.slice(0, 5).map((file) => [file, 10]));
  const current = manifest(recorded, { systems: {
    linux: { shards: [{ id: 'linux-1', files: FILES.slice(0, 3) }, { id: 'linux-2', rest: true }] },
    windows: { shards: [{ id: 'windows-1', files: FILES.slice(0, 3) }, { id: 'windows-2', rest: true }] },
  } });
  const plan = refresh.planRefresh(current, FILES, oneRun({ linux: even, windows: even }));
  assert.equal(plan.refresh, true);
  assert.match(plan.findings.join('\n'), /linux: 1 of 6 test files have no recorded time/);
  assert.deepEqual(plan.manifest.durations_seconds.linux, even);
  assert.deepEqual(current.durations_seconds.linux, recorded, 'the input manifest is not changed');
});

test('an unbalanced system is rebalanced across the same shard ids, keeping the rest shard', () => {
  const fresh = { linux: { ...even, [FILES[0]]: 100 }, windows: even };
  const current = manifest(fresh.linux);
  current.systems.linux.shards = [{ id: 'linux-1', files: FILES.slice(1, 6) }, { id: 'linux-2', rest: true }];
  current.durations_seconds.linux[FILES[0]] = 1;
  const plan = refresh.planRefresh(current, FILES, oneRun(fresh));
  assert.equal(plan.refresh, true);
  assert.match(plan.findings.join('\n'), /linux: slowest shard is .*x the fastest \(over 1\.5x\); rebalanced/);
  const after = plan.manifest.systems.linux.shards;
  assert.deepEqual(after.map((shard) => shard.id), ['linux-1', 'linux-2']);
  assert.equal(after[1].rest, true);
  assert.deepEqual(shards.manifestErrors(plan.manifest, FILES), []);
  const named = new Set(after[0].files);
  assert.ok(named.has(FILES[0]) !== named.has(FILES[1]), 'the long file and its neighbours are split across shards');
});

test('a file over its budget is reported, not hidden, and refreshing does not claim to fix it', () => {
  const fresh = { linux: { ...even, [FILES[2]]: 95 }, windows: even };
  const current = manifest(fresh.linux, { budgets: { seconds_per_file: { linux: 90, windows: 120 } } });
  current.systems.linux.shards = [{ id: 'linux-1', files: [FILES[2]] }, { id: 'linux-2', rest: true }];
  current.systems.windows.shards = [{ id: 'windows-1', files: FILES.slice(0, 3) }, { id: 'windows-2', rest: true }];
  const plan = refresh.planRefresh(current, FILES, oneRun(fresh));
  assert.match(plan.findings.join('\n'), /c\.test\.cjs took 95 s, over its 90 s budget; split it by area or make it faster/);
});

test('the refreshed manifest keeps the file format', () => {
  assert.equal(refresh.manifestText({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}\n');
});

test('an explicit repository root must be absolute and complete', () => {
  const root = path.resolve(os.tmpdir(), 'selected-checkout');
  assert.equal(refresh.parseArgs(['--repo-root', root]).root, root);
  for (const argv of [['--repo-root'], ['--repo-root', '--write'], ['--repo-root', 'relative']]) {
    assert.throws(() => refresh.parseArgs(argv), /absolute checkout path/, JSON.stringify(argv));
  }
});

function checkout(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-refresh-root-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'repo', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(root, '.github'), { recursive: true });
  for (const file of FILES) fs.writeFileSync(path.join(root, ...file.split('/')), '// fixture\n');
  fs.writeFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), refresh.manifestText(manifest({})));
  return root;
}

test('report and write discover, measure and update only the selected repository', (t) => {
  const fallback = checkout(t);
  const selected = checkout(t);
  const target = path.join(selected, ...shards.MANIFEST_REL.split('/'));
  const other = path.join(fallback, ...shards.MANIFEST_REL.split('/'));
  const before = fs.readFileSync(target);
  const toolkitManifest = fs.readFileSync(path.join(shards.ROOT, ...shards.MANIFEST_REL.split('/')));
  const calls = [];
  const deps = {
    root: fallback,
    readRuns(root, runs) { calls.push(['runs', root, runs]); return [{ databaseId: 123, headBranch: 'main', headSha: 'a'.repeat(40) }]; },
    readSummaries(root, run) { calls.push(['summaries', root, run]); return shards.SYSTEMS.map(system => summary(system, even)); },
    publish() { assert.fail('report/write must not publish'); },
    out: { write() {} }, err: { write(text) { assert.fail(text); } },
  };
  assert.equal(refresh.main(['--repo-root', selected, '--run', '123'], deps), 0);
  assert.deepEqual(fs.readFileSync(target), before, 'report is read-only');
  assert.equal(refresh.main(['--repo-root', selected, '--run', '123', '--write'], deps), 0);
  const updated = JSON.parse(fs.readFileSync(target, 'utf8'));
  assert.deepEqual(updated.durations_seconds, { linux: even, windows: even });
  assert.deepEqual(shards.manifestErrors(updated, FILES), []);
  assert.deepEqual(fs.readFileSync(other), before, 'injected default repository stays untouched');
  assert.deepEqual(fs.readFileSync(path.join(shards.ROOT, ...shards.MANIFEST_REL.split('/'))), toolkitManifest, 'Toolkit stays untouched');
  assert.deepEqual(calls, [
    ['runs', selected, ['123']], ['summaries', selected, 123],
    ['runs', selected, ['123']], ['summaries', selected, 123],
  ]);
});

test('--open-pr forwards the selected root and keeps the main-only guard; default root still works', (t) => {
  const selected = checkout(t);
  const run = { databaseId: 123, headBranch: 'main', headSha: 'a'.repeat(40) };
  const published = [];
  const errors = [];
  const deps = {
    out: { write() {} }, err: { write(text) { errors.push(text); } },
    readRuns: () => [run],
    readSummaries() { assert.fail('publish owns summary reads'); },
    publish(root, actualRuns) { published.push([root, actualRuns]); return 0; },
    pullsFor: openPulls(),
  };
  assert.equal(refresh.main(['--repo-root', selected, '--open-pr'], deps), 0);
  assert.equal(refresh.main(['--open-pr'], deps), 0);
  assert.deepEqual(published, [[selected, [run]], [shards.ROOT, [run]]]);
  run.headBranch = 'feature';
  assert.equal(refresh.main(['--repo-root', selected, '--open-pr'], deps), 2);
  assert.match(errors.join(''), /--open-pr reads main runs only/);
  assert.equal(published.length, 2);
});

test('--warn-if-due: a run without the App stays green when a refresh is due and warns with the owner\'s step', (t) => {
  const selected = checkout(t);
  const before = fs.readFileSync(path.join(selected, ...shards.MANIFEST_REL.split('/')));
  const said = [];
  const deps = {
    readRuns: () => [{ databaseId: 123, headBranch: 'main', headSha: 'a'.repeat(40) }],
    readSummaries: () => shards.SYSTEMS.map(system => summary(system, even)),
    publish() { assert.fail('a report run never publishes'); },
    out: { write(text) { said.push(text); } }, err: { write(text) { assert.fail(text); } },
  };
  assert.equal(refresh.main(['--repo-root', selected, '--warn-if-due'], deps), 0, 'the App is optional, so a due refresh is not a failure');
  assert.match(said.join(''), /^::warning::A shard timing refresh is due and this run has no governance App to publish it\..*Owner: set up the governance App .+ or run node repo\/scripts\/refresh-shard-timings\.cjs --write and open the pull request by hand\./m);
  assert.deepEqual(fs.readFileSync(path.join(selected, ...shards.MANIFEST_REL.split('/'))), before, 'it changes nothing');
  assert.equal(refresh.main(['--repo-root', selected, '--write'], deps), 0);
  said.length = 0;
  assert.equal(refresh.main(['--repo-root', selected, '--warn-if-due'], deps), 0);
  assert.doesNotMatch(said.join(''), /::warning::/, 'once refreshed, nothing is due and nothing warns');
});

test('--open-pr: a refresh pull request open over 7 days fails the run naming it; a newer one stays a quiet skip', () => {
  const run = { databaseId: 123, headBranch: 'main', headSha: 'a'.repeat(40) };
  const now = Date.parse('2026-11-14T00:00:00Z');
  const errors = [];
  const at = days => new Date(now - days * 86400000).toISOString();
  const deps = open => ({ now, out: { write() {} }, err: { write(text) { errors.push(text); } }, readRuns: () => [run],
    publish() { assert.fail('an open refresh pull request blocks a second one'); }, pullsFor: openPulls(...open) });
  assert.equal(refresh.main(['--open-pr'], deps([{ number: 41, headRefName: `${refresh.REFRESH_BRANCH_PREFIX}1`, createdAt: at(7) }])), 0, 'seven days is still within its time');
  assert.deepEqual(errors, []);
  assert.equal(refresh.main(['--open-pr'], deps([{ number: 41, headRefName: `${refresh.REFRESH_BRANCH_PREFIX}1`, createdAt: at(8) }])), 1);
  assert.match(errors.join(''), /open over 7 days: #41 \(open since 2026-11-06\)\. Owner or controller: merge or close it/);
});

test('--open-pr opens nothing while an earlier shard timing pull request is open', () => {
  const run = { databaseId: 123, headBranch: 'main', headSha: 'a'.repeat(40) };
  const out = [];
  const asked = [];
  const deps = {
    out: { write(text) { out.push(text); } }, err: { write(text) { assert.fail(text); } },
    readRuns: () => [run],
    publish() { assert.fail('an open refresh pull request blocks a second one'); },
    pullsFor(root) { asked.push(root); return openPulls({ number: 41 })(); },
  };
  assert.equal(refresh.main(['--open-pr'], deps), 0);
  assert.equal(asked.length, 1);
  assert.match(out.join(''), /already open \(#41\); no new pull request/);
  // Only --open-pr asks: a report run never lists pull requests.
  assert.equal(refresh.main([], { ...deps, readSummaries: () => [], pullsFor() { assert.fail('report runs do not list pull requests'); } }), 0);
});

test('publish token: the push and pull request use the App token through environment-only git config', () => {
  assert.equal(refresh.publishEnv({ PATH: '/bin' }), undefined, 'no App token, no change: gh and git use their own sign-in');
  const token = ['example', 'publish', 'token'].join('-');
  const env = refresh.publishEnv({ PATH: '/bin', TOOLKIT_SHARD_PUBLISH_TOKEN: token, GITHUB_TOKEN: 'built-in', GH_TOKEN: 'reader' });
  assert.equal(env.GH_TOKEN, token);
  assert.equal(env.GITHUB_TOKEN, undefined, 'the built-in token never reaches the publish step');
  assert.equal(env.TOOLKIT_SHARD_PUBLISH_TOKEN, undefined);
  assert.equal(env.GIT_CONFIG_COUNT, '1');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.equal(env.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`);
  const appended = refresh.publishEnv({ TOOLKIT_SHARD_PUBLISH_TOKEN: token, GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c' });
  assert.equal(appended.GIT_CONFIG_COUNT, '3');
  assert.equal(appended.GIT_CONFIG_KEY_2, 'http.https://github.com/.extraheader');
  assert.equal(appended.GIT_CONFIG_KEY_0, 'a.b', 'existing entries are kept');
});

for (const [system, ratio, expected] of [['linux', 1.38, false], ['linux', 1.50, false], ['linux', 1.51, true], ['windows', 1.30, false], ['windows', 1.31, true]]) {
  test(`fully timed ${system} balance ${ratio} triggers=${expected}`, () => {
    const current = manifest(even);
    for (const name of shards.SYSTEMS) current.systems[name].shards[0].files = FILES.slice(0, 3);
    const measured = { linux: { ...even }, windows: { ...even } };
    for (const file of FILES.slice(0, 3)) measured[system][file] = 10 * ratio;
    const plan = refresh.planRefresh(current, FILES, oneRun(measured));
    assert.equal(plan.refresh, expected);
    assert.equal(plan.findings.length, expected ? 1 : 0);
    if (expected) assert.match(plan.findings[0], new RegExp(`^${system}: slowest shard`));
    else assert.equal(plan.manifest, current);
  });
}

test('generated candidate body names the scripted carry route, its limits and the lines the finder reads', () => {
  const { prBody } = loadWithCommands('refresh-shard-timings.cjs', ['prBody'], spawnSync, __dirname);
  const body = prBody([{ databaseId: 123, headSha: 'a'.repeat(40) }], { findings: ['linux: trigger crossed'] });
  assert.ok(body.includes('node <Toolkit>/repo/scripts/refresh-shard-timings.cjs --repo-root <checkout> --open-pr'));
  assert.match(body, /Review route: scripted carry \(shard-timings\)/);
  assert.match(body, /manifest-only redistribution.*budgets and every shard unchanged.*green on Linux and Windows/);
  assert.match(body, /Anything more needs the full gates: G0, a fresh G1 and a full G2/);
  // With task auto-merge on and an accepting check it lands with no card (INT-TK421-1319); only otherwise, or in a train, does the card stay.
  assert.match(body, /The shard manifest is RISKY: merged alone with task auto-merge on and the auto-merge check accepting it, it lands with no card and one notice after; otherwise, or in a merge train, the owner's merge card stays\./);
  assert.doesNotMatch(body, /RISKY, so the owner's merge card stays/);
  assert.match(body, /Budget or generator changes.*impact assessment/);
  assert.equal(uatVerdict(body).state, 'NOT_REQUIRED');
  assert.doesNotMatch(body, /\b(passed|approved|verified)\b/i);
});

test('generated candidate body carries the UAT line the merge check and train finder read', () => {
  const { prBody } = loadWithCommands('refresh-shard-timings.cjs', ['prBody'], spawnSync, __dirname);
  const { uatVerdict } = require('../scripts/toolkit-auto-merge-eligible.cjs');
  const body = prBody([{ databaseId: 123, headSha: 'a'.repeat(40) }], { findings: ['linux: trigger crossed'] });
  const uat = uatVerdict(body);
  assert.equal(uat.state, 'NOT_REQUIRED', uat.problem || 'no UAT line');
  assert.ok(uat.ready);
});

for (const mode of ['after-fetch', 'before-worktree', 'fetch-failure', 'resolution-failure', 'worktree-failure', 'cleanup-failure']) {
  test(`refresh worktree owns its fetched commit: ${mode}`, () => {
    const fixture = fetchFixture();
    try {
      let injected = false;
      let tree;
      let target;
      let candidate;
      let fetchRef;
      let fetchArgs;
      const output = [];
      const branch = `toolkit/shard-timings-${fixture.intended.slice(0, 7)}`;
      const invoke = (program, args, options) => {
        if (program === 'gh') throw new Error('stop after inspecting candidate');
        assert.equal(program, 'git');
        if (args[0] === 'fetch') {
          fetchArgs = args;
          fetchRef = args.at(-1);
          if (mode === 'fetch-failure') return spawnSync(program, ['fetch', 'origin', 'refs/heads/missing'], options);
        }
        if (mode === 'cleanup-failure' && args[0] === 'update-ref' && args[1] === '-d') return { status: 1, stdout: '', stderr: 'injected cleanup failure' };
        if (mode === 'resolution-failure' && args[0] === 'rev-parse') return { status: 1, stdout: '', stderr: 'injected resolution failure' };
        if (args[0] === 'worktree' && args[1] === 'add') {
          target = args.at(-1);
          tree = args.at(-2);
          if (mode === 'before-worktree') { foreignFetch(fixture); injected = true; }
          if (mode === 'worktree-failure' || mode === 'cleanup-failure') return { status: 1, stdout: '', stderr: 'injected worktree failure' };
        }
        const result = spawnSync(program, args, options);
        // Stop before reading manifests or publishing; the real candidate is now inspectable.
        if (args[0] === 'worktree' && args[1] === 'add' && result.status === 0) {
          candidate = [git(tree, ['rev-parse', 'HEAD']), git(tree, ['branch', '--show-current'])];
          throw new Error('stop after inspecting candidate');
        }
        if (args[0] === 'fetch' && result.status === 0 && mode !== 'before-worktree') { foreignFetch(fixture); injected = true; }
        return result;
      };
      const { openPr } = loadWithCommands('refresh-shard-timings.cjs', ['openPr'], invoke, fixture.root);
      assert.throws(() => openPr(fixture.repo, [{ headSha: fixture.intended, databaseId: 123 }], { write(text) { output.push(text); } }), mode === 'cleanup-failure' ? /git worktree failed: injected worktree failure/ : mode.endsWith('failure') ? /failed/ : /stop after inspecting candidate/);
      assert.equal(git(fixture.repo, ['rev-parse', 'HEAD']), fixture.initialCommit, 'caller HEAD stays unchanged');
      if (!mode.endsWith('failure')) {
        assert.deepEqual(candidate, [fixture.intended, ''], 'its own commit, on no branch');
        assert.equal(fs.existsSync(tree), false, 'a failed run takes its worktree away');
        assert.equal(target, fixture.intended, 'worktree uses the resolved SHA');
        assert.equal(git(fixture.repo, ['rev-parse', 'FETCH_HEAD']), fixture.foreign);
      }
      assert.equal(git(fixture.repo, ['branch', '--list', branch]), '', 'no branch is made on this computer');
      assert.match(fetchRef, /^main:refs\/toolkit\/fetch\/\d+-[a-f0-9]+$/);
      assert.equal(git(fixture.repo, ['rev-parse', 'refs/toolkit/fetch/foreign-owner']), injected ? fixture.foreign : fixture.initialCommit);
      const ownedRef = fetchRef.slice('main:'.length);
      const remaining = ['refs/toolkit/fetch/foreign-owner'];
      if (mode === 'cleanup-failure') {
        remaining.push(ownedRef);
        assert.match(output.join(''), /warning.*owned fetch ref/i);
        assert.ok(output.join('').includes(ownedRef));
      }
      assert.deepEqual(git(fixture.repo, ['for-each-ref', '--format=%(refname)', 'refs/toolkit/fetch/']).split('\n').sort(), remaining.sort());
      assert.ok(fetchArgs.includes('--no-tags'), 'owned fetch does not follow tags');
      assert.equal(git(fixture.repo, ['status', '--porcelain']), '');
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });
}

test('the Toolkit root reads toolkit-tests.yml and Toolkit Tests runs and writes the test config', () => {
  const calls = [];
  const { greenRuns, prBody } = loadWithCommands('refresh-shard-timings.cjs', ['greenRuns', 'prBody'], (program, args) => {
    calls.push([program, ...args]);
    if (args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ databaseId: 1 }]) };
    return { status: 0, stdout: JSON.stringify({ databaseId: 2, conclusion: 'success', workflowName: 'Toolkit Test Shards' }) };
  }, os.tmpdir());
  greenRuns(shards.ROOT, [], 0);
  assert.deepEqual(calls[0], ['gh', 'run', 'list', '--workflow', 'toolkit-tests.yml', '--branch', 'main', '--event', 'push', '--status', 'success', '--limit', '5', '--json', 'databaseId,headSha,conclusion,headBranch,workflowName,createdAt']);
  assert.throws(() => greenRuns(shards.ROOT, ['2'], 0), /^Error: run 2 is not a finished Toolkit Tests run$/);
  assert.equal(prBody([{ databaseId: 123, headSha: 'a'.repeat(40) }], { findings: [] }).split('\n')[0], 'Refreshes the measured test times in `.github/toolkit-tests.json` to each file\'s middle time in the test summaries of Toolkit Tests run on main: 123 (aaaaaaa).');
  assert.match(prBody([{ databaseId: 124, headSha: 'b'.repeat(40) }, { databaseId: 123, headSha: 'a'.repeat(40) }], { findings: [] }), /^.* of Toolkit Tests runs on main, newest first: 124 \(bbbbbbb\), 123 \(aaaaaaa\)\.$/m, 'every run read is named');
});

// Git answers one push to `origin` with a new push for each member of a remote group of that name, so a
// group that names itself never ends. The push is a stub: no real push runs with the group set.
test('--open-pr: a remote group in the computer\'s git settings stops the refresh before a push', (t) => {
  const fixture = fetchFixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  writeTestConfig(fixture.upstream);
  for (const file of FILES) {
    fs.mkdirSync(path.dirname(path.join(fixture.upstream, file)), { recursive: true });
    fs.writeFileSync(path.join(fixture.upstream, file), '');
  }
  git(fixture.upstream, ['add', '--all']);
  git(fixture.upstream, ['commit', '-m', 'tests']);
  git(fixture.upstream, ['push', 'origin', 'HEAD:main']);
  const settings = path.join(fixture.root, 'group.gitconfig');
  const before = process.env.GIT_CONFIG_GLOBAL;
  t.after(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; });
  process.env.GIT_CONFIG_GLOBAL = settings;
  let pushes = 0;
  const invoke = (program, args, options) => {
    if (program === 'gh') {
      if (args[0] === 'pr') return { status: 0, stdout: '[]', stderr: '' };
      assert.deepEqual(args.slice(0, 2), ['run', 'download']);
      const folder = path.join(args.at(-1), 'linux-1');
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, 'summary.json'), JSON.stringify(summary('linux', even)));
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'push') { pushes += 1; return { status: 1, stdout: '', stderr: 'no push runs in this test' }; }
    return spawnSync(program, args, options);
  };
  const { openPr } = loadWithCommands('refresh-shard-timings.cjs', ['openPr'], invoke, fixture.root);
  const open = (headSha) => openPr(fixture.repo, [{ headSha, databaseId: 123 }], { write() {} });
  const who = '[user]\n\tname = Shard test\n\temail = shard@example.com\n';
  fs.writeFileSync(settings, who);
  assert.throws(() => open('a'.repeat(40)), /no push runs in this test/, 'with no group the refresh reaches its push');
  assert.equal(pushes, 1);
  fs.writeFileSync(settings, `${who}[remotes]\n\torigin = origin\n`);
  assert.throws(() => open('b'.repeat(40)), /remote group \(remotes\.origin\)/);
  assert.equal(pushes, 1, 'no push is started');
});

// CI's checkout holds one commit. Main then moves by a merge of older work, as it does here every day: the parent of
// that work is below the commit the clone holds, so a plain fetch of main brings all of main's history.
test.after(timings.removeRepository);
for (const [what, depth, headSha] of [
  ['red-first: a clone of one commit, as in CI, brings one more commit', ['--depth=1'], 'c'.repeat(40)],
  ['a clone of two commits keeps both and gets one more', ['--depth=2'], 'e'.repeat(40)],
  ['a full clone on a computer keeps its history and gets the rest', [], 'd'.repeat(40)],
]) {
  test(`--open-pr when main has moved: ${what}`, () => {
    const { root, origin, upstream } = timings.repository();
    const repo = path.join(root, `clone-${headSha[0]}`), one = depth.length === 1;
    git(root, ['clone', '--quiet', '--single-branch', ...depth, pathToFileURL(origin).href, repo]);
    configureGitUser(repo);
    const before = git(repo, ['rev-list', 'HEAD']).split('\n');
    const older = git(upstream, ['commit-tree', 'HEAD~1^{tree}', '-p', 'HEAD~1', '-m', 'older work']);
    git(upstream, ['merge', '--quiet', '--no-ff', '-m', 'merge older work', older]);
    git(upstream, ['push', '--quiet', 'origin', 'HEAD:main']);
    const main = git(upstream, ['rev-parse', 'HEAD']), branch = `${timings.PREFIX}${headSha.slice(0, 7)}`;
    const github = new timings.FakeGitHub({ headSha });
    const { code, said, errors } = timings.run(github, { fixture: { root, repo } });
    assert.equal(code, 0, said + errors);
    assert.deepEqual(github.log.map(([did]) => did), ['push', 'open']);
    assert.equal(git(origin, ['rev-parse', `${branch}^`]), main, 'the new branch is one commit on main');
    assert.equal(git(origin, ['diff', '--name-only', main, branch]), timings.FILE);
    assert.equal(git(repo, ['worktree', 'list']).split('\n').length, 1, 'the temporary worktree is gone');
    const commits = git(repo, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)']).split('\n').filter(line => line.startsWith('commit ')).map(line => line.slice('commit '.length));
    const [made, whole] = [git(origin, ['rev-parse', branch]), git(origin, ['rev-list', branch]).split('\n')];
    assert.deepEqual(commits.sort(), (one ? [...before, main, made] : whole).sort());
    assert.equal(git(repo, ['rev-parse', '--is-shallow-repository']), String(one));
    assert.deepEqual(git(repo, ['rev-list', 'HEAD']).split('\n'), before, 'what the clone held stays');
  });
}
