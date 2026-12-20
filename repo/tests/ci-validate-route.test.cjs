'use strict';

// The route of Toolkit's two CI workflows: a pull request title or body edit reuses an earlier run's
// results (Toolkit Tests: its legs; Validate: its clock-ahead and hook-pack jobs) only when that run
// tested exactly the same code, and every doubt runs in full. The validate job reads the Toolkit
// Tests result on the same commit until the tests job is a required check of its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const route = require('../scripts/ci-validate-route.cjs');
const waiting = require('../scripts/ci-tests-result.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const { writeTestConfig } = require('./support/test-config-fixture.cjs');

const MANIFEST = shards.loadManifest();
const TESTS = shards.WORKFLOWS.tests;
const VALIDATE = shards.WORKFLOWS.validate;
const HEAD = '1111111111111111111111111111111111111111';
const TESTED = '2222222222222222222222222222222222222222';
const OTHER = '3333333333333333333333333333333333333333';
const BASE = '4444444444444444444444444444444444444444';
const OLD_BASE = '5555555555555555555555555555555555555555';
// The base the event names: GitHub may still name an older one after main moves, so no decision reads it.
const EVENT_BASE = '6666666666666666666666666666666666666666';
const REPO = 'example/toolkit';
const clone = (value) => JSON.parse(JSON.stringify(value));

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function editEvent(changes = { body: { from: 'old' } }) {
  return { action: 'edited', changes, pull_request: { head: { sha: HEAD, repo: { full_name: REPO } }, base: { sha: EVENT_BASE } } };
}

function env(extra = {}) {
  return { GITHUB_EVENT_NAME: 'pull_request', GITHUB_SHA: TESTED, GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: '900', GH_TOKEN: 'token', GITHUB_API_URL: 'https://api.example.test', ...extra };
}

// A check name as GitHub reports it: one over 100 characters is cut to 97 and three dots (the Validate run
// 50595040730 of 20 December 2026).
const reported = (name) => (name.length > 100 ? `${name.slice(0, 97)}...` : name);

// A completed full run of a workflow at the head whose every reusable job passed and whose summary
// artifacts name the commit; the workflow's other jobs failed, which never matters to the reuse.
function fullRun(id, { createdAt = '2026-11-13T10:00:00Z', tested = TESTED, profile = TESTS } = {}) {
  const jobs = Object.values(profile.checkNames(MANIFEST)).flat().map((name) => ({ name: reported(name), status: 'completed', conclusion: 'success' }));
  const others = profile === TESTS ? ['route', 'tests'] : ['route', 'issue-closure', 'gate', 'validate'];
  jobs.push(...others.map((name) => ({ name, status: 'completed', conclusion: 'failure' })));
  const artifacts = profile.artifactPrefixes(MANIFEST).map((prefix) => ({ name: `${prefix}-attempt-1-${tested}`, expired: false }));
  return {
    run: { id, event: 'pull_request', path: profile.path, status: 'completed', conclusion: 'failure', head_sha: HEAD, head_repository: { full_name: REPO }, created_at: createdAt },
    jobs,
    artifacts,
  };
}

// A fake GitHub answering for the given runs; `calls` records every route asked. `testRuns` answers
// the validate job's listing of Toolkit Tests runs (no status filter). This run's own commit is the head
// merged into BASE unless `commits` says otherwise.
function github(runs, { fail = null, commits = {}, compares = {}, testRuns = [] } = {}) {
  const calls = [];
  const known = { [TESTED]: { sha: TESTED, parents: [{ sha: BASE }, { sha: HEAD }] }, ...commits };
  const byId = new Map(runs.map((entry) => [String(entry.run.id), entry]));
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.authorization, 'Bearer token');
    const route = url.replace(`https://api.example.test/repos/${REPO}/`, '');
    calls.push(route);
    if (fail && fail.test(route)) return { ok: false, status: 502, json: async () => ({}) };
    const answer = (body) => ({ ok: true, status: 200, json: async () => clone(body) });
    // GitHub lists a workflow file's runs; the fake lists every run at the head, so a run of another
    // workflow file reaches the reuse check, which must refuse it.
    let match = route.match(/^actions\/workflows\/(?:validate|toolkit-tests)\.yml\/runs\?event=pull_request&status=completed&head_sha=([0-9a-f]{40})&per_page=20$/);
    if (match) return answer({ workflow_runs: runs.map((entry) => entry.run).filter((run) => run.head_sha === match[1]) });
    match = route.match(/^actions\/workflows\/toolkit-tests\.yml\/runs\?event=([a-z_]+)&head_sha=([0-9a-f]{40})&per_page=20$/);
    if (match) return answer({ workflow_runs: testRuns.map((entry) => entry.run).filter((run) => run.head_sha === match[2] && run.event === match[1]) });
    match = route.match(/^commits\/([0-9a-f]{40})$/);
    if (match && known[match[1]]) return answer(known[match[1]]);
    match = route.match(/^compare\/([0-9a-f]{40}\.\.\.[0-9a-f]{40})$/);
    if (match && compares[match[1]]) return answer(compares[match[1]]);
    match = route.match(/^actions\/runs\/(\d+)(\/jobs\?filter=latest&per_page=100|\/artifacts\?per_page=100)?$/);
    const entry = match && (byId.get(match[1]) || testRuns.find((item) => String(item.run.id) === match[1]));
    if (entry) {
      if (!match[2]) return answer(entry.run);
      return answer(match[2].startsWith('/jobs') ? { jobs: entry.jobs } : { artifacts: entry.artifacts });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

const decide = (fetchImpl, { workflow = 'tests', event = editEvent(), environment = env() } = {}) => route.route({ env: environment, fetchImpl, manifest: MANIFEST, event, workflow });
const want = { head: HEAD, headRepository: REPO, tested: TESTED, currentRunId: '900' };

test('only a pull request title or body edit with no base change can be light', () => {
  assert.equal(route.eventVerdict(env(), editEvent()).light, true);
  assert.equal(route.eventVerdict(env(), editEvent({ title: { from: 'x' } })).light, true);
  assert.equal(route.eventVerdict(env(), editEvent({})).light, true, 'an edit with no named change is still an edit');
  const full = [
    ['a push', env({ GITHUB_EVENT_NAME: 'push' }), editEvent(), /push event always runs in full/],
    ['an open', env(), { ...editEvent(), action: 'opened' }, /opened event always runs in full/],
    ['a new commit', env(), { ...editEvent(), action: 'synchronize' }, /synchronize event/],
    ['a reopen', env(), { ...editEvent(), action: 'reopened' }, /reopened event/],
    ['a base change', env(), editEvent({ base: { ref: { from: 'old' } } }), /base branch changed/],
    ['a base change beside a body edit', env(), editEvent({ body: { from: 'x' }, base: { sha: { from: OTHER } } }), /base branch changed/],
    ['an unreadable event', env(), null, /could not be read/],
    ['no head commit', env(), { ...editEvent(), pull_request: { head: { repo: { full_name: REPO } } } }, /does not name the head/],
    ['no head repository', env(), { ...editEvent(), pull_request: { head: { sha: HEAD } } }, /does not name the head/],
    ['no tested commit', env({ GITHUB_SHA: 'main' }), editEvent(), /does not name the head/],
  ];
  for (const [label, environment, event, reason] of full) {
    const verdict = route.eventVerdict(environment, event);
    assert.equal(verdict.light, false, label);
    assert.match(verdict.reason, reason, label);
  }
});

// Red before, for Validate: one hook-pack job's name held every family it runs, so GitHub cut it, no earlier run had
// a job of the full name and every title or body edit ran the whole hook pack again.
test('an edit reuses the newest earlier run that tested exactly this code, in either workflow', async () => {
  for (const [workflow, profile] of [['tests', TESTS], ['validate', VALIDATE]]) {
    const older = fullRun(101, { createdAt: '2026-11-13T09:00:00Z', profile });
    const newer = fullRun(102, { createdAt: '2026-11-13T10:00:00Z', profile });
    const { fetchImpl, calls } = github([older, newer]);
    const decision = await decide(fetchImpl, { workflow });
    assert.deepEqual([decision.mode, decision.runId], ['light', '102'], workflow);
    assert.ok(calls[0].startsWith(`actions/workflows/${path.posix.basename(profile.path)}/runs?`), `${workflow} lists its own workflow file`);
    assert.ok(calls.includes('actions/runs/102/jobs?filter=latest&per_page=100'), 'only the newest attempt\'s jobs count');
    assert.ok(!calls.some((call) => call.startsWith('actions/runs/101')), 'the newest reusable run is taken first');
    // A run whose other jobs failed (a closing line in the body, the tests job) still has reusable results.
    assert.equal(newer.run.conclusion, 'failure');
  }
});

test('every way an earlier run differs from this code runs in full', async () => {
  const testsCases = [
    ['a failed leg', (r) => { r.jobs.find((job) => job.name === 'tests-windows (windows-2)').conclusion = 'failure'; }, /tests-windows \(windows-2\) finished as failure/],
    ['a missing leg job', (r) => { r.jobs = r.jobs.filter((job) => job.name !== 'tests-linux (linux-1)'); }, /no tests-linux \(linux-1\) job/],
    ['a duplicate job name with one failure', (r) => { r.jobs.push({ name: 'tests-linux (linux-1)', status: 'completed', conclusion: 'failure' }); }, /tests-linux \(linux-1\) finished as failure/],
    ['legs that tested different commits', (r) => { r.artifacts = [...fullRun(1, { tested: OTHER }).artifacts.slice(0, 1), ...r.artifacts.slice(1)]; }, /summary artifacts name no one same tested commit/],
    ['two older tested commits', (r) => { r.artifacts = [...fullRun(1, { tested: OTHER }).artifacts, ...fullRun(1, { tested: OLD_BASE }).artifacts]; }, /more than one older tested commit/],
    ['an expired summary', (r) => { r.artifacts[0].expired = true; }, /kept no test-summary-linux-1 artifact/],
    ['a missing summary', (r) => { r.artifacts = r.artifacts.filter((artifact) => !artifact.name.includes('windows-3')); }, /kept no test-summary-windows-3 artifact/],
    ['a summary named without the commit', (r) => { r.artifacts = r.artifacts.map((artifact) => ({ ...artifact, name: artifact.name.replace(`-${TESTED}`, '') })); }, /kept no test-summary-linux-1 artifact/],
    ['another workflow file', (r) => { r.run.path = '.github/workflows/other.yml'; }, /ran \.github\/workflows\/other\.yml, not \.github\/workflows\/toolkit-tests\.yml/],
    ['a Validate run in place of a Toolkit Tests run', (r) => { r.run.path = VALIDATE.path; }, /ran \.github\/workflows\/validate\.yml, not/],
    ['a push run', (r) => { r.run.event = 'push'; }, /ran for a push event/],
    ['another head repository (a fork with the same commit)', (r) => { r.run.head_repository.full_name = 'someone/fork'; }, /another head repository/],
    ['another head commit', (r) => { r.run.head_sha = OTHER; }, /another head commit/],
  ];
  const validateCases = [
    ['a cancelled Windows pack group', (r) => { r.jobs.find((job) => job.name === 'hook-pack-windows (fault-stall)').conclusion = 'cancelled'; }, /hook-pack-windows \(fault-stall\) finished as cancelled/],
    ['a skipped clock-ahead run (an earlier light run)', (r) => { r.jobs.find((job) => job.name === 'tests-clock-ahead').conclusion = 'skipped'; }, /tests-clock-ahead finished as skipped/],
    ['a job still running', (r) => { Object.assign(r.jobs.find((job) => job.name === 'hook-pack (closure-matrix and 6 more)'), { status: 'in_progress', conclusion: null }); }, /hook-pack \(closure-matrix and 6 more\) finished as in_progress/],
    ['no clock-ahead summary', (r) => { r.artifacts = []; }, /kept no clock-ahead-summary artifact/],
    ['a Toolkit Tests run in place of a Validate run', (r) => { r.run.path = TESTS.path; }, /ran \.github\/workflows\/toolkit-tests\.yml, not \.github\/workflows\/validate\.yml/],
  ];
  for (const [workflow, profile, cases] of [['tests', TESTS, testsCases], ['validate', VALIDATE, validateCases]]) {
    for (const [label, mutate, reason] of cases) {
      const entry = fullRun(201, { profile });
      mutate(entry);
      // The listing filters by head, so a changed head is only seen when the run is read directly.
      const listed = entry.run.head_sha === HEAD ? [entry] : [];
      const decision = await decide(github(listed).fetchImpl, { workflow });
      if (listed.length) {
        assert.equal(decision.mode, 'full', label);
        assert.match(decision.reason, reason, label);
      }
      assert.match(route.reuseProblem({ ...entry, want, manifest: MANIFEST, profile }).problem || '', reason, `${label} (direct)`);
    }
  }
  const none = await decide(github([]).fetchImpl);
  assert.deepEqual([none.mode, none.reason], ['full', 'no earlier completed run at this head']);
});

// A run that tested this head merged into OLD_BASE, and a GitHub that answers for that merge commit
// and the compare from OLD_BASE to today's base.
function olderBase({ parents = [OLD_BASE, HEAD], status = 'ahead', mergeBase = OLD_BASE, files = ['repo/scripts/other.cjs', 'README.md'], profile = TESTS } = {}) {
  return {
    entry: fullRun(401, { tested: OTHER, profile }),
    commits: { [OTHER]: { sha: OTHER, parents: parents.map((sha) => ({ sha })) } },
    compares: { [`${OLD_BASE}...${BASE}`]: { status, merge_base_commit: { sha: mergeBase }, files: files.map((filename) => ({ filename })) } },
  };
}

test('after main moves, an edit reuses a run that tested this head on a base today\'s base contains', async () => {
  for (const [workflow, profile] of [['tests', TESTS], ['validate', VALIDATE]]) {
    const { entry, commits, compares } = olderBase({ profile });
    const { fetchImpl, calls } = github([entry], { commits, compares });
    const decision = await decide(fetchImpl, { workflow });
    assert.deepEqual([decision.mode, decision.runId], ['light', '401'], workflow);
    assert.match(decision.reason, /older base that today's base contains/);
    assert.ok(calls.includes(`commits/${OTHER}`) && calls.includes(`compare/${OLD_BASE}...${BASE}`));
    const light = await route.legs({ env: env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '401' }), fetchImpl, event: editEvent(), manifest: MANIFEST, workflow });
    assert.deepEqual([light.runId, light.reused, light.tested], ['401', true, OTHER], 'the summaries are checked against the older merge commit');
  }
  // The same merge base as today's base needs no compare.
  const same = olderBase({ parents: [BASE, HEAD] });
  const sameGithub = github([same.entry], { commits: same.commits });
  assert.equal((await decide(sameGithub.fetchImpl)).mode, 'light');
  assert.ok(!sameGithub.calls.some((call) => call.startsWith('compare/')));
});

// The event can still name the base an earlier run tested after main moved on: the compare must use the
// base this run's merge commit was built on, or a moved test file would reuse results it never ran.
test('the base is the one this run\'s merge commit was built on, whatever the event names', async () => {
  for (const [files, mode] of [[['repo/docs/CHANGELOG.md'], 'light'], [['repo/tests/new.test.cjs'], 'full']]) {
    for (const named of [OLD_BASE, EVENT_BASE, BASE, undefined]) {
      const event = editEvent();
      event.pull_request.base = named && { sha: named };
      const { entry, commits, compares } = olderBase({ files });
      assert.equal((await decide(github([entry], { commits, compares }).fetchImpl, { event })).mode, mode, `${files} with the event naming ${named}`);
    }
  }
});

test('an older base that today\'s base does not contain, or a base move that changes what runs, runs in full', async () => {
  const cases = [
    ['not this head', { parents: [OLD_BASE, OTHER] }, /is not this head merged into a base commit/],
    ['head as the first parent', { parents: [HEAD, OLD_BASE] }, /is not this head merged into a base commit/],
    ['not a merge', { parents: [HEAD] }, /is not this head merged into a base commit/],
    ['a base that went another way', { status: 'diverged' }, /is not inside today's base/],
    ['a base ahead of today', { status: 'behind' }, /is not inside today's base/],
    ['a merge base that is not the old base', { mergeBase: OTHER }, /is not inside today's base/],
    ['a new test file on the base', { files: ['repo/tests/new.test.cjs'] }, /decides what the tests run \(repo\/tests\/new\.test\.cjs\)/],
    ['a test config change', { files: ['.github/toolkit-tests.json'] }, /decides what the tests run \(\.github\/toolkit-tests\.json\)/],
    ['a test setup change', { files: ['.github/actions/toolkit-test-setup/action.yml'] }, /decides what the tests run/],
    ['a CI contract change', { files: ['repo/contracts/ci/toolkit-tests.yml'] }, /decides what the tests run/],
    ['a workflow change', { files: ['.github/workflows/toolkit-tests.yml'] }, /decides what the tests run/],
    ['a dependency change', { files: ['package-lock.json'] }, /decides what the tests run/],
    ['a move too long to list', { files: Array.from({ length: 300 }, (_, index) => `docs/${index}.md`) }, /moved too far to list/],
  ];
  for (const [label, options, reason] of cases) {
    const { entry, commits, compares } = olderBase(options);
    const decision = await decide(github([entry], { commits, compares }).fetchImpl);
    assert.equal(decision.mode, 'full', label);
    assert.match(decision.reason, reason, label);
  }
  const { entry, commits, compares } = olderBase();
  for (const parents of [[BASE], [HEAD, BASE], [BASE, OTHER]]) {
    const own = { ...commits, [TESTED]: { sha: TESTED, parents: parents.map((sha) => ({ sha })) } };
    assert.match((await decide(github([entry], { commits: own, compares }).fetchImpl)).reason, /this run's commit 222222222222 is not this head merged into a base commit/);
  }
  // The merge commit can no longer be read: the route job chooses a full run, the job that checks fails.
  await withFiles(async (dir) => {
    const eventFile = path.join(dir, 'event.json');
    fs.writeFileSync(eventFile, JSON.stringify(editEvent()));
    const output = path.join(dir, 'out.txt');
    const out = sink();
    assert.equal(await route.main(['route', 'validate'], { env: { ...env(), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl: github([olderBase({ profile: VALIDATE }).entry]).fetchImpl, out, err: sink() }), 0);
    assert.deepEqual(outputs(output), { mode: 'full', run_id: '' });
    assert.match(out.text(), /could not read earlier runs \(GitHub answered 404 for commits/);
  });
  await assert.rejects(route.legs({ env: env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '401' }), fetchImpl: github([entry], { commits, compares: {} }).fetchImpl, event: editEvent(), manifest: MANIFEST, workflow: 'tests' }), /GitHub answered 404 for compare/);
});

test('this run never reuses itself, and the route looks at a bounded number of runs', async () => {
  const self = fullRun(900);
  assert.equal((await decide(github([self]).fetchImpl)).mode, 'full');
  assert.match(route.reuseProblem({ ...self, want, manifest: MANIFEST, profile: TESTS }).problem, /it is this run/);
  const bad = Array.from({ length: route.MAX_CANDIDATES + 2 }, (_, index) => lightRun(300 + index, `2026-11-13T1${index}:00:00Z`));
  const { fetchImpl, calls } = github(bad);
  assert.equal((await decide(fetchImpl)).mode, 'full');
  assert.equal(calls.filter((call) => /^actions\/runs\/\d+$/.test(call)).length, route.MAX_CANDIDATES);
});

// An earlier light run: its reusable jobs were all skipped and it kept no summaries.
function lightRun(id, createdAt, profile = TESTS) {
  const entry = fullRun(id, { createdAt, profile });
  const reusable = new Set(Object.values(profile.checkNames(MANIFEST)).flat());
  entry.jobs = entry.jobs.map((job) => (reusable.has(job.name) ? { ...job, conclusion: 'skipped' } : job));
  entry.artifacts = [];
  return entry;
}

test('the newest run that ran its tests decides: a failed full run is never skipped for an older pass', async () => {
  // Same code: an older pass, then a newer full run at the same head whose leg failed.
  const passed = fullRun(501, { createdAt: '2026-11-13T09:00:00Z' });
  const failed = fullRun(502, { createdAt: '2026-11-13T10:00:00Z' });
  failed.jobs.find((job) => job.name === 'tests-linux (linux-1)').conclusion = 'failure';
  const same = await decide(github([passed, failed]).fetchImpl);
  assert.equal(same.mode, 'full');
  assert.match(same.reason, /the newest run that ran its tests cannot be reused \(run 502: tests-linux \(linux-1\) finished as failure, not success\)/);
  // After main moved: the older pass tested an older base, the newer full run tested today's and failed.
  const { entry, commits, compares } = olderBase();
  entry.run.created_at = '2026-11-13T09:00:00Z';
  const moved = await decide(github([entry, failed], { commits, compares }).fetchImpl);
  assert.equal(moved.mode, 'full');
  assert.match(moved.reason, /run 502: tests-linux \(linux-1\) finished as failure/);
  // A newer cancelled full run decides too.
  const cancelled = fullRun(503, { createdAt: '2026-11-13T11:00:00Z' });
  cancelled.jobs.find((job) => job.name === 'tests-windows (windows-1)').conclusion = 'cancelled';
  assert.equal((await decide(github([passed, cancelled]).fetchImpl)).mode, 'full');
  // Light runs in between are passed over: the full run behind them decides.
  const light = await decide(github([passed, lightRun(504, '2026-11-13T12:00:00Z'), lightRun(505, '2026-11-13T13:00:00Z')]).fetchImpl);
  assert.deepEqual([light.mode, light.runId], ['light', '501']);
  // The same holds for Validate: a newer failed hook pack is never skipped for an older pass.
  const validatePass = fullRun(601, { createdAt: '2026-11-13T09:00:00Z', profile: VALIDATE });
  const validateFail = fullRun(602, { createdAt: '2026-11-13T10:00:00Z', profile: VALIDATE });
  validateFail.jobs.find((job) => job.name.startsWith('hook-pack (')).conclusion = 'failure';
  assert.match((await decide(github([validatePass, validateFail]).fetchImpl, { workflow: 'validate' })).reason, /run 602: hook-pack \(/);
  assert.deepEqual((await decide(github([validatePass, lightRun(603, '2026-11-13T11:00:00Z', VALIDATE)]).fetchImpl, { workflow: 'validate' })).runId, '601');
});

async function withFiles(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-route-'));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function outputs(file) {
  return Object.fromEntries(fs.readFileSync(file, 'utf8').trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
}

test('the route job always exits 0 and chooses full on any error', async () => {
  await withFiles(async (dir) => {
    const eventFile = path.join(dir, 'event.json');
    fs.writeFileSync(eventFile, JSON.stringify(editEvent()));
    const validateRun = fullRun(102, { profile: VALIDATE });
    const cases = [
      ['GitHub fails', env(), github([validateRun], { fail: /artifacts/ }).fetchImpl, /could not read earlier runs \(GitHub answered 502/],
      ['no token', env({ GH_TOKEN: '' }), github([validateRun]).fetchImpl, /could not read earlier runs \(GITHUB_REPOSITORY and GH_TOKEN/],
      ['fetch throws', env(), async () => { throw new TypeError('fetch failed'); }, /could not read earlier runs \(fetch failed/],
      ['a push', env({ GITHUB_EVENT_NAME: 'push' }), github([]).fetchImpl, /push event always runs in full/],
    ];
    for (const [label, environment, fetchImpl, reason] of cases) {
      const output = path.join(dir, `${label.replace(/\W+/g, '-')}.txt`);
      const out = sink();
      const code = await route.main(['route', 'validate'], { env: { ...environment, GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl, out, err: sink() });
      assert.equal(code, 0, label);
      assert.deepEqual(outputs(output), { mode: 'full', run_id: '' }, label);
      assert.match(out.text(), reason, label);
    }
    const output = path.join(dir, 'light.txt');
    const lightOut = sink();
    const code = await route.main(['route', 'validate'], { env: { ...env(), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl: github([validateRun]).fetchImpl, out: lightOut, err: sink() });
    assert.equal(code, 0);
    assert.equal(lightOut.text(), 'Validate runs light: its test jobs are reused because run 102 already tested this exact code.\n');
    assert.deepEqual(outputs(output), { mode: 'light', run_id: '102' });
    for (const argv of [['other'], [], ['route'], ['route', 'other'], ['route', 'tests', 'extra'], ['legs'], ['tests-result']]) {
      assert.equal(await route.main(argv, { env: env(), out: sink(), err: sink() }), 2, JSON.stringify(argv));
    }
  });
});

test('the Toolkit Tests route names each system\'s legs from the test config, and no legs from an unusable one', async () => {
  const discovered = shards.discoverTestFiles();
  const named = route.legOutputs(MANIFEST, discovered);
  for (const system of shards.SYSTEMS) assert.deepEqual(JSON.parse(named[system]), shards.shardIds(MANIFEST, system));
  await withFiles(async (dir) => {
    const eventFile = path.join(dir, 'event.json');
    fs.writeFileSync(eventFile, JSON.stringify(editEvent()));
    // Full and light both name the legs: a light run skips the leg jobs, a full run runs them.
    for (const [label, runs, mode] of [['full', [], 'full'], ['light', [fullRun(102)], 'light']]) {
      const output = path.join(dir, `${label}.txt`);
      const out = sink();
      assert.equal(await route.main(['route', 'tests'], { env: { ...env(), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl: github(runs).fetchImpl, out, err: sink() }), 0);
      assert.deepEqual(outputs(output), { mode, run_id: mode === 'light' ? '102' : '', ...named }, label);
      if (mode === 'light') assert.equal(out.text(), 'Toolkit Tests runs light: its test jobs are reused because run 102 already tested this exact code.\n');
    }
    // A config the engine cannot use, or a test file no leg runs, names no legs: the route job fails,
    // so every leg job and the tests check fail instead of running a guess.
    const root = path.join(dir, 'repo');
    fs.mkdirSync(path.join(root, 'repo', 'tests'), { recursive: true });
    fs.writeFileSync(path.join(root, 'repo', 'tests', 'a.test.cjs'), '');
    const bad = [
      ['no config', () => {}, /The test config could not be read/],
      ['an unusable config', () => writeTestConfig(root, { systems: { linux: { shards: [] } } }), /The test config could not be read|The legs could not be named/],
      ['a file no leg runs', () => writeTestConfig(root, { systems: { linux: { shards: [{ id: 'linux-1', files: ['repo/tests/gone.test.cjs'] }] }, windows: { shards: [{ id: 'windows-1', rest: true }] } } }), /The legs could not be named from the test config, so no leg runs/],
    ];
    for (const [label, arrange, message] of bad) {
      arrange();
      const output = path.join(dir, `${label.replace(/\W+/g, '-')}.txt`);
      const err = sink();
      assert.equal(await route.main(['route', 'tests'], { env: { ...env(), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl: github([]).fetchImpl, root, out: sink(), err }), 1, label);
      assert.match(err.text(), message, label);
      assert.equal(fs.existsSync(output), false, `${label}: no outputs`);
    }
  });
});

test('the job that checks takes its own results on a full run and checks the chosen run again on a light run', async () => {
  const needs = { route: { result: 'failure', outputs: {} }, ...Object.fromEntries(shards.LEG_JOBS.map((job) => [job, { result: 'success', outputs: {} }])) };
  const full = await route.legs({ env: env({ ROUTE_MODE: '', NEEDS: JSON.stringify(needs) }), event: editEvent(), manifest: MANIFEST, workflow: 'tests' });
  assert.deepEqual(Object.keys(full.legs), shards.LEG_JOBS, 'the route job\'s own result is left out');
  assert.deepEqual([full.runId, full.reused, full.tested], ['900', false, TESTED]);
  const skipped = { ...needs, 'tests-linux': { result: 'skipped', outputs: {} } };
  assert.equal((await route.legs({ env: env({ ROUTE_MODE: 'full', NEEDS: JSON.stringify(skipped) }), event: editEvent(), manifest: MANIFEST, workflow: 'tests' })).legs['tests-linux'].result, 'skipped', 'a skipped leg is passed on for the summary check to fail');
  await assert.rejects(route.legs({ env: env({ NEEDS: 'not json' }), event: editEvent(), manifest: MANIFEST, workflow: 'tests' }), /NEEDS is not/);

  for (const [workflow, profile, jobs] of [['tests', TESTS, shards.LEG_JOBS], ['validate', VALIDATE, shards.TEST_JOBS]]) {
    const light = await route.legs({ env: env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '102' }), fetchImpl: github([fullRun(102, { profile })]).fetchImpl, event: editEvent(), manifest: MANIFEST, workflow });
    assert.deepEqual([light.runId, light.reused], ['102', true], workflow);
    assert.deepEqual(Object.keys(light.legs), jobs, workflow);
    assert.ok(Object.values(light.legs).every((leg) => leg.result === 'success'));
  }
  const changed = fullRun(102);
  changed.artifacts[0].expired = true;
  const lightLegs = (fetchImpl, extra = {}, event = editEvent()) => route.legs({ env: env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '102', ...extra }), fetchImpl, event, manifest: MANIFEST, workflow: 'tests' });
  await assert.rejects(lightLegs(github([changed]).fetchImpl), /run 102 cannot be reused: it kept no test-summary-linux-1 artifact/);
  await assert.rejects(lightLegs(undefined, { ROUTE_RUN_ID: '' }), /without naming a run/);
  await assert.rejects(lightLegs(undefined, {}, { ...editEvent(), action: 'synchronize' }), /chose a light run, but a pull request synchronize event/);
  await assert.rejects(lightLegs(github([fullRun(102)], { fail: /jobs/ }).fetchImpl), /GitHub answered 502/);

  await withFiles(async (dir) => {
    const eventFile = path.join(dir, 'event.json');
    fs.writeFileSync(eventFile, JSON.stringify(editEvent()));
    const output = path.join(dir, 'out.txt');
    const out = sink();
    const ok = await route.main(['legs', 'tests'], { env: { ...env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '102' }), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output }, fetchImpl: github([fullRun(102)]).fetchImpl, out, err: sink() });
    assert.equal(ok, 0);
    assert.equal(out.text(), 'The Toolkit Tests test job results come from run 102, which tested this exact code.\n');
    const written = outputs(output);
    assert.deepEqual([written.run_id, written.reused, written.tested], ['102', 'true', TESTED]);
    assert.deepEqual(Object.keys(JSON.parse(written.legs)), shards.LEG_JOBS);
    const err = sink();
    const failed = await route.main(['legs', 'tests'], { env: { ...env({ ROUTE_MODE: 'light', ROUTE_RUN_ID: '102' }), GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: path.join(dir, 'failed.txt') }, fetchImpl: github([changed]).fetchImpl, out: sink(), err });
    assert.equal(failed, 1);
    assert.match(err.text(), /The test legs could not be found: run 102 cannot be reused/);
    assert.equal(fs.existsSync(path.join(dir, 'failed.txt')), false, 'no outputs on failure');
  });
});

// A Toolkit Tests run of `event` at HEAD whose tests job finished as `conclusion`.
function testsRun(id, { event = 'pull_request', status = 'completed', conclusion = 'success', createdAt = '2026-11-13T10:00:00Z', jobs } = {}) {
  return {
    run: { id, event, status, head_sha: HEAD, created_at: createdAt, path: TESTS.path },
    jobs: jobs || [{ name: 'route', conclusion: 'success' }, { name: 'tests-linux (linux-1)', conclusion: 'success' }, { name: 'tests', status: 'completed', conclusion }],
    artifacts: [],
  };
}

test('the validate job passes only when the newest Toolkit Tests run on the same commit passed its tests job', async () => {
  const clock = () => {
    let time = 0;
    return { now: () => time, sleep: async (ms) => { time += ms; } };
  };
  const result = (testRuns, extra = {}, timing = clock()) => waiting.testsResult({ workflow: path.posix.basename(TESTS.path), env: env({ HEAD_SHA: HEAD, ...extra }), fetchImpl: github([], { testRuns }).fetchImpl, ...timing });
  assert.deepEqual(await result([testsRun(10)]), { ok: true, line: `Toolkit Tests run 10 passed its tests job on ${HEAD.slice(0, 12)}.` });
  // The newest run decides, never an older pass; the run must be of this event.
  const older = testsRun(11, { createdAt: '2026-11-13T09:00:00Z' });
  const newer = testsRun(12, { conclusion: 'failure' });
  assert.match((await result([older, newer])).line, /run 12 finished its tests job as failure/);
  assert.equal((await result([older, newer])).ok, false);
  assert.match((await result([testsRun(13, { event: 'push' })])).line, /No Toolkit Tests run started/, 'a push run never answers a pull request');
  // No tests job, or two, is a failure; so is a skipped or cancelled one.
  assert.match((await result([testsRun(14, { jobs: [{ name: 'route', conclusion: 'success' }] })])).line, /has 0 tests jobs, not one/);
  assert.match((await result([testsRun(15, { jobs: [{ name: 'tests', conclusion: 'success' }, { name: 'tests', conclusion: 'success' }] })])).line, /has 2 tests jobs, not one/);
  assert.match((await result([testsRun(16, { conclusion: 'cancelled' })])).line, /finished its tests job as cancelled/);
  // It waits for a run still going and for a run not yet started, then reads the result.
  const going = testsRun(17, { status: 'in_progress', conclusion: null });
  let polls = 0;
  const finishing = { now: () => polls * 1000, sleep: async () => { polls += 1; if (polls === 3) Object.assign(going.run, { status: 'completed' }); going.jobs[2].conclusion = 'success'; } };
  assert.equal((await result([going], {}, finishing)).ok, true);
  assert.equal(polls, 3);
  // No run within the start wait, or a run still going past the whole wait, fails with the reason.
  assert.match((await result([])).line, /No Toolkit Tests run started for 111111111111 \(pull_request\) within 5 minutes/);
  assert.match((await result([testsRun(18, { status: 'queued', conclusion: null })])).line, /run 18 was still queued after 40 minutes/);
  // Missing inputs and unreadable answers fail; main prints the line and exits 1.
  await assert.rejects(result([testsRun(10)], { HEAD_SHA: 'main' }), /HEAD_SHA and GITHUB_EVENT_NAME are needed/);
  const err = sink();
  assert.equal(await waiting.main(['toolkit-tests.yml'], { env: env({ HEAD_SHA: HEAD }), fetchImpl: github([], { fail: /runs/ }).fetchImpl, out: sink(), err, ...clock() }), 1);
  assert.match(err.text(), /The Toolkit Tests result could not be read: GitHub answered 502/);
  const out = sink();
  assert.equal(await waiting.main(['toolkit-tests.yml'], { env: env({ HEAD_SHA: HEAD }), fetchImpl: github([], { testRuns: [testsRun(10)] }).fetchImpl, out, err: sink(), ...clock() }), 0);
  assert.match(out.text(), /run 10 passed its tests job/);
  for (const argv of [[], ['toolkit-tests.yml', 'x'], ['../x.yml'], ['tests']]) assert.equal(await waiting.main(argv, { env: env({ HEAD_SHA: HEAD }), out: sink(), err: sink() }), 2, JSON.stringify(argv));
});

test('the check run and artifact names the route expects are the ones the two workflows produce', () => {
  const tests = fs.readFileSync(path.join(shards.ROOT, ...TESTS.path.split('/')), 'utf8');
  const validate = fs.readFileSync(path.join(shards.ROOT, ...VALIDATE.path.split('/')), 'utf8');
  // Toolkit Tests: one job per system, its matrix the route's list of that system's legs.
  assert.deepEqual(Object.keys(TESTS.checkNames(MANIFEST)), shards.LEG_JOBS);
  for (const system of shards.SYSTEMS) {
    assert.ok(tests.includes(`  tests-${system}:\n`) || tests.includes(`  tests-${system}:\r\n`), system);
    assert.ok(tests.includes(`shard: \${{ fromJSON(needs.route.outputs.${system}) }}`), system);
    assert.ok(tests.includes(`${system}: \${{ steps.route.outputs.${system} }}`), system);
    assert.deepEqual(TESTS.checkNames(MANIFEST)[`tests-${system}`], shards.shardIds(MANIFEST, system).map((id) => `tests-${system} (${id})`));
  }
  assert.ok(tests.includes('name: test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}-${{ github.sha }}'));
  assert.ok(tests.includes('TESTED_COMMIT: ${{ steps.legs.outputs.tested }}'), 'the summary check requires the commit the legs step chose');
  assert.ok(tests.includes('node repo/scripts/ci-validate-route.cjs route tests') && tests.includes('node repo/scripts/ci-validate-route.cjs legs tests'));
  // Validate: the clock-ahead run and the hook-pack groups, the clock-ahead summary naming the commit.
  assert.deepEqual(Object.keys(VALIDATE.checkNames(MANIFEST)), shards.TEST_JOBS);
  // Each hook-pack job is named by its member's short name, and each member runs the families of its group.
  const checks = VALIDATE.checkNames(MANIFEST);
  for (const [job, groups] of [['hook-pack', shards.HOOK_PACK_LINUX_GROUPS], ['hook-pack-windows', shards.HOOK_PACK_WINDOWS_GROUPS]]) {
    const text = validate.replace(/\r\n/g, '\n').split(`\n  ${job}:\n`)[1].split(/\n {2}[a-z-]+:\n/)[0];
    assert.ok(text.includes(`    name: ${job} (\${{ matrix.pack.name }})\n`), job);
    assert.deepEqual([...text.matchAll(/^ {10}- name: (.+)\n {12}families: ([a-z+-]+)$/gm)].map(([, name, families]) => [`${job} (${name})`, families]), checks[job].map((name, at) => [name, groups[at]]));
    assert.equal(new Set(checks[job]).size, groups.length, 'no two groups share a name');
  }
  assert.ok(validate.includes('name: clock-ahead-summary-attempt-${{ github.run_attempt }}-${{ github.sha }}'));
  assert.ok(validate.includes('node repo/scripts/ci-validate-route.cjs route validate') && validate.includes('node repo/scripts/ci-validate-route.cjs legs validate'));
  assert.ok(validate.includes(`node repo/scripts/ci-tests-result.cjs ${path.posix.basename(TESTS.path)}`));
});
