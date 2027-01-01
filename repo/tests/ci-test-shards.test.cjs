'use strict';

// CI and local runs share one test shard manifest. These tests prove the manifest covers every test
// file once per system, the CI aggregate check refuses every way a shard can drop tests, the
// workflow drift guard catches the known ways to narrow or mask a test step, and the runner's temp
// folder is under the user profile and removed after every run, including failed and interrupted ones.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const shards = require('../scripts/ci-test-shards.cjs');
const testsWorkflow = require('../scripts/toolkit-tests-workflow.cjs');
const runner = require('../scripts/run-tests.cjs');
const nodeTest = require('../scripts/test-split/pieces/node-test.cjs');
const { quietGit } = require('./support/quiet-git.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');
const { writeTestConfig } = require('./support/test-config-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'validate.yml'), 'utf8').replace(/\r\n/g, '\n');
const TESTS_WORKFLOW = fs.readFileSync(path.join(ROOT, ...testsWorkflow.WORKFLOW_REL.split('/')), 'utf8').replace(/\r\n/g, '\n');
const TESTS_TEMPLATE = fs.readFileSync(path.join(ROOT, ...testsWorkflow.TEMPLATE_REL.split('/')), 'utf8');
const TEST_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, ...shards.MANIFEST_REL.split('/')), 'utf8'));
const MANIFEST = shards.loadManifest(ROOT);
const DISCOVERED = shards.discoverTestFiles(ROOT);
const clone = (value) => JSON.parse(JSON.stringify(value));

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

test('the checked-in manifest runs every discovered test file exactly once on each system', () => {
  assert.deepEqual(shards.manifestErrors(MANIFEST, DISCOVERED), []);
  assert.ok(DISCOVERED.length > 0);
  for (const system of shards.SYSTEMS) {
    const all = shards.systemShards(MANIFEST, system, DISCOVERED).flatMap((shard) => shard.files);
    assert.deepEqual([...all].sort(), DISCOVERED, `${system} union`);
    assert.equal(new Set(all).size, all.length, `${system} has no file twice`);
  }
});

test('the manifest check refuses overlaps, unknown files, missing or extra rest shards and bad ids', () => {
  const files = ['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs', 'repo/tests/c.test.cjs'];
  const base = {
    schema: shards.MANIFEST_SCHEMA,
    systems: {
      linux: { shards: [{ id: 'linux-1', files: ['repo/tests/a.test.cjs'] }, { id: 'linux-2', rest: true }] },
      windows: { shards: [{ id: 'windows-1', files: ['repo/tests/b.test.cjs'] }, { id: 'windows-2', rest: true }] },
    },
  };
  assert.deepEqual(shards.manifestErrors(base, files), []);
  const cases = [
    ['a file in two shards', (m) => m.systems.linux.shards.splice(1, 0, { id: 'linux-3', files: ['repo/tests/a.test.cjs'] }), /in both linux-1 and linux-3/],
    ['an unknown file', (m) => m.systems.linux.shards[0].files.push('repo/tests/gone.test.cjs'), /not a discovered test file/],
    ['no rest shard', (m) => { m.systems.windows.shards[1] = { id: 'windows-2', files: ['repo/tests/c.test.cjs'] }; }, /exactly one shard must be the rest shard \(found 0\)/],
    ['two rest shards', (m) => m.systems.windows.shards.push({ id: 'windows-3', rest: true }), /found 2/],
    ['an empty rest shard', (m) => { m.systems.linux.shards[0].files = [...files]; }, /rest shard is empty/],
    ['an empty named shard', (m) => { m.systems.linux.shards[0].files = []; }, /files must be a non-empty list/],
    ['a wrong system prefix', (m) => { m.systems.linux.shards[0].id = 'windows-9'; }, /id must look like linux-<n>/],
    ['a repeated id', (m) => { m.systems.linux.shards[1].id = 'linux-1'; }, /appears twice/],
    ['an extra key', (m) => { m.systems.linux.shards[0].filter = 'x'; }, /only id and files/],
    ['a rest shard with files', (m) => { m.systems.linux.shards[1].files = ['repo/tests/c.test.cjs']; }, /only id and rest/],
    ['a missing system', (m) => { delete m.systems.windows; }, /exactly linux and windows/],
    ['a wrong schema', (m) => { m.schema = 'v0'; }, /schema must be/],
  ];
  for (const [label, mutate, pattern] of cases) {
    const manifest = clone(base);
    mutate(manifest);
    assert.match(shards.manifestErrors(manifest, files).join('\n'), pattern, label);
  }
  assert.deepEqual(shards.resolveShard(base, 'linux', 'linux-2', files), ['repo/tests/b.test.cjs', 'repo/tests/c.test.cjs']);
  assert.throws(() => shards.resolveShard(base, 'linux', 'linux-9', files), /Unknown shard "linux-9"/);
  assert.throws(() => shards.resolveShard(base, 'macos', 'linux-1', files), /Unknown system/);
});

test('discovery finds every *.test.cjs entry and every runner mode refuses one that would not run', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-test-names-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const tests = path.join(work, 'repo', 'tests');
  fs.mkdirSync(tests, { recursive: true });
  writeTestConfig(work);
  fs.writeFileSync(path.join(tests, 'good.test.cjs'), '');
  fs.writeFileSync(path.join(tests, 'helper.cjs'), '');
  assert.deepEqual(shards.discoverTestFiles(work), ['repo/tests/good.test.cjs']);
  assert.deepEqual(shards.testFileErrors(work), []);

  fs.writeFileSync(path.join(tests, '_x.test.cjs'), '');
  fs.writeFileSync(path.join(tests, 'a b.test.cjs'), '');
  fs.mkdirSync(path.join(tests, 'folder.test.cjs'));
  // A junction on Windows (no admin right needed), a directory symlink elsewhere.
  fs.symlinkSync(path.join(work, 'repo'), path.join(tests, 'link.test.cjs'), 'junction');
  assert.deepEqual(shards.discoverTestFiles(work), ['repo/tests/_x.test.cjs', 'repo/tests/a b.test.cjs', 'repo/tests/good.test.cjs']);
  const errors = shards.testFileErrors(work);
  assert.equal(errors.length, 4);
  assert.match(errors.join('\n'), /repo\/tests\/_x\.test\.cjs needs a name/);
  assert.match(errors.join('\n'), /repo\/tests\/a b\.test\.cjs needs a name/);
  assert.match(errors.join('\n'), /repo\/tests\/folder\.test\.cjs is not a regular file/);
  assert.match(errors.join('\n'), /repo\/tests\/link\.test\.cjs is not a regular file/);

  for (const args of [['--plan'], ['--all'], ['--changed'], ['--shard', 'linux-1', '--os', 'linux'], ['repo/tests/good.test.cjs']]) {
    const out = sink();
    const err = sink();
    assert.equal(runner.main(args, { root: work, out, err }), 1, args.join(' '));
    assert.match(err.text(), /Rename or remove these test entries[\s\S]*repo\/tests\/_x\.test\.cjs/, args.join(' '));
  }
  // The CI aggregate check reports them too, next to its other errors.
  const err = sink();
  const previous = process.env.TEST_LEGS;
  try {
    process.env.TEST_LEGS = '{}';
    assert.equal(runner.main(['--verify-ci', path.join(work, 'none')], { root: work, out: sink(), err }), 1);
  } finally {
    if (previous === undefined) delete process.env.TEST_LEGS;
    else process.env.TEST_LEGS = previous;
  }
  assert.match(err.text(), /link\.test\.cjs is not a regular file/);
  // A checkout without Toolkit's workflows is named, not a crash.
  assert.match(err.text(), /\.github\/workflows\/validate\.yml is missing/);
  assert.match(err.text(), /\.github\/workflows\/toolkit-tests\.yml is missing/);
});

const legsFor = (set) => Object.fromEntries(shards.LEG_SETS[set].map(job => [job, { result: 'success', outputs: {} }]));

// A tiny manifest and passing leg summaries for it, to mutate one fault at a time.
function ciFixture() {
  const files = ['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs', 'repo/tests/c.test.cjs'];
  const manifest = {
    schema: shards.MANIFEST_SCHEMA,
    systems: {
      linux: { shards: [{ id: 'linux-1', files: ['repo/tests/a.test.cjs'] }, { id: 'linux-2', rest: true }] },
      windows: { shards: [{ id: 'windows-1', rest: true }] },
    },
  };
  const entry = (file) => ({ file, tests: 2, passed: 2, failed: 0, skipped: 0, todo: 0, cancelled: 0, seconds: 1 });
  const summary = (system, shard, list) => ({ schema: shards.SUMMARY_SCHEMA, system, shard, exit_code: 0, files: list.map(entry), missing: [] });
  return {
    files,
    manifest,
    summaries: [
      summary('linux', 'linux-1', ['repo/tests/a.test.cjs']),
      summary('linux', 'linux-2', ['repo/tests/b.test.cjs', 'repo/tests/c.test.cjs']),
      summary('windows', 'windows-1', files),
    ],
    // The tests-gate job's legs (route left out).
    needs: legsFor('legs'),
  };
}

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const OTHER_COMMIT = 'fedcba9876543210fedcba9876543210fedcba98';

test('the CI aggregate check passes only when every leg succeeded and covered every file once', () => {
  const good = ciFixture();
  const ok = shards.verifyCiSummaries({ manifest: good.manifest, discovered: good.files, summaries: good.summaries, needs: good.needs, requiredJobs: shards.LEG_SETS.legs });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.totals.linux.tests, 6);
  assert.equal(ok.totals.windows.files, 3);
  const cases = [
    ['a failed leg', (f) => { f.needs['tests-windows'].result = 'failure'; }, /tests-windows finished as failure/],
    ['a cancelled leg', (f) => { f.needs['tests-linux'].result = 'cancelled'; }, /finished as cancelled/],
    ['a skipped leg', (f) => { f.needs['tests-linux'].result = 'skipped'; }, /finished as skipped/],
    ['a missing Windows leg result', (f) => { delete f.needs['tests-windows']; }, /required job tests-windows is missing/],
    ['another job in place of a leg', (f) => { delete f.needs['tests-windows']; f.needs['hook-pack-windows'] = { result: 'success' }; }, /required job tests-windows is missing/],
    ['no leg results', (f) => { f.needs = null; }, /results \(needs\) are missing/],
    ['a missing summary', (f) => { f.summaries.splice(1, 1); }, /linux shard linux-2 has no summary/],
    ['a summary reported twice', (f) => { f.summaries.push(clone(f.summaries[0])); }, /reported twice/],
    ['a summary reported twice in one attempt', (f) => { f.summaries[0].run_attempt = 2; f.summaries.push(clone(f.summaries[0])); }, /reported twice/],
    ['a newer attempt that failed', (f) => { f.summaries[0].run_attempt = 1; f.summaries.push({ ...clone(f.summaries[0]), run_attempt: 2, exit_code: 1 }); }, /linux-1 exited with 1/],
    ['an unknown shard', (f) => { f.summaries.push({ ...clone(f.summaries[0]), shard: 'linux-7' }); }, /linux-7 is not in the manifest/],
    ['a dropped file', (f) => { f.summaries[1].files.pop(); }, /no result for repo\/tests\/c\.test\.cjs/],
    ['a file run by the wrong shard', (f) => { f.summaries[0].files.push(clone(f.summaries[1].files[0])); }, /which the manifest gives to another shard/],
    ['a file with no tests', (f) => { f.summaries[2].files[0].tests = 0; }, /a\.test\.cjs ran no tests/],
    ['a failing test', (f) => { f.summaries[2].files[1].failed = 1; }, /1 failed and 0 cancelled/],
    ['a cancelled test', (f) => { f.summaries[2].files[1].cancelled = 1; }, /0 failed and 1 cancelled/],
    ['a non-zero leg exit', (f) => { f.summaries[0].exit_code = 1; }, /exited with 1/],
    ['an unknown summary schema', (f) => { f.summaries[0].schema = 'other'; }, /does not use toolkit-test-summary\/v1/],
    ['a new test file nobody ran', (f) => { f.files.push('repo/tests/d.test.cjs'); }, /d\.test\.cjs/],
    ['a clock-ahead run in place of a shard', (f) => { f.summaries[1].clock_offset_days = 400; }, /moved 400 days ahead, so it does not count as a shard run[\s\S]*linux-2 has no summary/],
  ];
  // A re-run shard: the failed first attempt is replaced by the passing second, in either order.
  for (const order of [[0, 1], [1, 0]]) {
    const rerun = ciFixture();
    const failed = { ...clone(rerun.summaries[2]), run_attempt: 1, exit_code: 1 };
    failed.files[1].failed = 1;
    const passed = { ...clone(rerun.summaries[2]), run_attempt: 2 };
    rerun.summaries.splice(2, 1, ...order.map(at => [failed, passed][at]));
    assert.deepEqual(shards.verifyCiSummaries({ manifest: rerun.manifest, discovered: rerun.files, summaries: rerun.summaries, needs: rerun.needs, requiredJobs: shards.LEG_SETS.legs }).errors, [], `re-run order ${order}`);
  }
  for (const [label, mutate, pattern] of cases) {
    const fixture = ciFixture();
    mutate(fixture);
    const { errors } = shards.verifyCiSummaries({ manifest: fixture.manifest, discovered: fixture.files, summaries: fixture.summaries, needs: fixture.needs, requiredJobs: shards.LEG_SETS.legs });
    assert.match(errors.join('\n'), pattern, label);
  }
  // No unit runs twice: each system's summaries hold exactly the claimed units, once each, so the
  // per-system file count equals the discovered units, and a unit a second leg also ran fails.
  for (const system of shards.SYSTEMS) assert.equal(ok.totals[system].files, good.files.length, system);
  const twice = ciFixture();
  twice.summaries[1].files.push(clone(twice.summaries[0].files[0]));
  assert.match(shards.verifyCiSummaries({ manifest: twice.manifest, discovered: twice.files, summaries: twice.summaries, needs: twice.needs, requiredJobs: shards.LEG_SETS.legs }).errors.join('\n'), /a\.test\.cjs/);
});

// Personal data is the copied guard's own required check (personal-data), as in every governed
// repository, so validate no longer runs the guard from source a second time. The test legs moved to
// the Toolkit Tests workflow, whose tests-gate job checks them and whose required tests job checks the
// tests-gate job; the gate checks the jobs left in Validate.
test('each job that checks needs its own job set, and the tests-gate job every summary of the tested commit', () => {
  assert.deepEqual(shards.LEG_SETS.legs, ['tests-linux', 'tests-windows']);
  assert.deepEqual(shards.LEG_SETS.tests, ['tests-gate']);
  assert.deepEqual(shards.LEG_SETS.gate, ['tests-clock-ahead', 'hook-pack', 'hook-pack-windows']);
  assert.deepEqual(shards.LEG_SETS.validate, ['gate', 'issue-closure', 'compare-checks']);
  const jobs = (set, mutate = () => {}) => {
    const needs = legsFor(set);
    mutate(needs);
    return shards.jobErrors(needs, shards.LEG_SETS[set]).join('\n');
  };
  for (const set of Object.keys(shards.LEG_SETS)) assert.equal(jobs(set), '', set);
  const jobCases = [
    ['gate', 'a failed Windows pack family', (n) => { n['hook-pack-windows'].result = 'failure'; }, /hook-pack-windows finished as failure/],
    ['gate', 'a skipped Windows pack family', (n) => { n['hook-pack-windows'].result = 'skipped'; }, /hook-pack-windows finished as skipped/],
    ['gate', 'a cancelled Windows pack family', (n) => { n['hook-pack-windows'].result = 'cancelled'; }, /hook-pack-windows finished as cancelled/],
    ['gate', 'a missing Windows pack result', (n) => { delete n['hook-pack-windows']; }, /required job hook-pack-windows is missing/],
    ['gate', 'a skipped clock-ahead run', (n) => { n['tests-clock-ahead'].result = 'skipped'; }, /tests-clock-ahead finished as skipped/],
    ['validate', 'the gate failed', (n) => { n.gate.result = 'failure'; }, /test job gate finished as failure/],
    ['validate', 'the gate skipped', (n) => { n.gate.result = 'skipped'; }, /gate finished as skipped/],
    ['validate', 'the gate missing', (n) => { delete n.gate; }, /required job gate is missing/],
    ['validate', 'issue-closure failed (a bad body)', (n) => { n['issue-closure'].result = 'failure'; }, /issue-closure finished as failure/],
    ['validate', 'compare-checks failed (a lost answer)', (n) => { n['compare-checks'].result = 'failure'; }, /compare-checks finished as failure/],
    ['validate', 'compare-checks cancelled', (n) => { n['compare-checks'].result = 'cancelled'; }, /compare-checks finished as cancelled/],
    ['validate', 'compare-checks missing', (n) => { delete n['compare-checks']; }, /required job compare-checks is missing/],
    ['validate', 'compare-checks skipped', (n) => { n['compare-checks'].result = 'skipped'; }, /compare-checks finished as skipped/],
    ['validate', 'issue-closure missing', (n) => { delete n['issue-closure']; }, /required job issue-closure is missing/],
    ['tests', 'the tests-gate failed (a failed leg or summary check)', (n) => { n['tests-gate'].result = 'failure'; }, /test job tests-gate finished as failure/],
    ['tests', 'the tests-gate skipped', (n) => { n['tests-gate'].result = 'skipped'; }, /tests-gate finished as skipped/],
    ['tests', 'the tests-gate cancelled', (n) => { n['tests-gate'].result = 'cancelled'; }, /tests-gate finished as cancelled/],
    ['tests', 'the tests-gate missing (needs holds nothing else)', (n) => { delete n['tests-gate']; }, /results \(needs\) are missing/],
  ];
  for (const [set, label, mutate, pattern] of jobCases) assert.match(jobs(set, mutate), pattern, label);
  assert.match(shards.jobErrors(null, shards.LEG_SETS.gate).join('\n'), /results \(needs\) are missing/);
  assert.match(shards.jobErrors(legsFor('gate'), []).join('\n'), /not named/);
  // One job's needs never stand in for another's.
  assert.match(shards.jobErrors(legsFor('gate'), shards.LEG_SETS.validate).join('\n'), /required job gate is missing/);
  assert.match(shards.jobErrors(legsFor('legs'), shards.LEG_SETS.gate).join('\n'), /required job tests-clock-ahead is missing/);
  assert.match(shards.jobErrors(legsFor('legs'), shards.LEG_SETS.tests).join('\n'), /required job tests-gate is missing/);
  const check = (mutate, options = {}) => {
    const fixture = ciFixture();
    for (const summary of fixture.summaries) summary.commit = COMMIT;
    mutate(fixture);
    return shards.verifyCiSummaries({ manifest: fixture.manifest, discovered: fixture.files, summaries: fixture.summaries, needs: fixture.needs, requiredJobs: shards.LEG_SETS.legs, commit: COMMIT, ...options }).errors.join('\n');
  };
  assert.equal(check(() => {}), '');
  assert.equal(check(() => {}, { commit: null }), '', 'no commit given: outside CI the commit is not checked');
  assert.match(check((f) => { f.summaries[1].commit = OTHER_COMMIT; }), /linux summary of shard linux-2 tested commit fedcba987654, not 0123456789ab[\s\S]*linux-2 has no summary/);
  assert.match(check((f) => { delete f.summaries[2].commit; }), /windows summary of shard windows-1 tested commit unknown/);
  assert.equal(check(() => {}, { requiredJobs: undefined }), '', 'the default set is the legs');
  assert.match(check(() => {}, { requiredJobs: [] }), /not named/, 'an empty set passes nothing');
  assert.match(check((f) => { f.needs = legsFor('gate'); }), /required job tests-linux is missing/);
});

// GitHub counts a skipped required check as passed and promises a run in a cancelled workflow only under
// always(), so a required check that waits for other jobs runs always(). GitHub also leaves a running
// always() job to finish after a cancel, so the same job holds nothing but the check of the jobs it
// needs, within 5 minutes: the next run of the pull request waits behind it. In a governed repository it also
// downloads the Toolkit, so there it has 20 (toolkit-tests-workflow.cjs TWO_DOWNLOADS).
test('a required check that waits for other jobs always runs and only checks their results, in both workflows and the copy a governed repository gets', () => {
  const governed = testsWorkflow.render(TESTS_TEMPLATE, TEST_CONFIG, { commit: 'a'.repeat(40), pinned: true });
  const cases = [['validate', WORKFLOW, 'node repo/', [], 5], ['tests', TESTS_WORKFLOW, 'node repo/', [], 5], ['tests', governed, 'node .toolkit/repo/', ['Check out the Toolkit'], 20]];
  for (const [id, text, run, checkout, minutes] of cases) {
    const job = shards.workflowJobs(text).get(id);
    assert.match(job, /^ {4}needs: \[[a-z-]+(?:, [a-z-]+)*\]\n {4}if: \$\{\{ always\(\) \}\}\n {4}runs-on: ubuntu-latest\n/m);
    assert.deepEqual([...job.matchAll(/timeout-minutes: *(.+)$/gm)].map((match) => match[1]), [String(minutes)]);
    assert.deepEqual([...job.matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1]), [`${run}scripts/run-tests.cjs --verify-jobs ${id}`]);
    assert.deepEqual([...job.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]), ['Checkout', ...checkout, 'Set up Node', 'Check every job passed']);
  }
});

test('in GitHub Actions a shard summary records the tested commit and --verify-jobs picks the job set', () => {
  assert.equal(runner.testedCommit({ GITHUB_ACTIONS: 'true', GITHUB_SHA: COMMIT }), COMMIT);
  assert.equal(runner.testedCommit({ GITHUB_SHA: COMMIT }), null, 'only inside GitHub Actions');
  assert.equal(runner.testedCommit({ GITHUB_ACTIONS: 'true', GITHUB_SHA: 'main' }), null, 'only a full commit SHA');
  // A light run that reuses an older merge commit's summaries checks them against that commit,
  // named by the gate's legs step; outside GitHub Actions or with no valid SHA nothing changes.
  assert.equal(runner.verifyCommit({ GITHUB_ACTIONS: 'true', GITHUB_SHA: COMMIT, TESTED_COMMIT: OTHER_COMMIT }), OTHER_COMMIT);
  assert.equal(runner.verifyCommit({ GITHUB_ACTIONS: 'true', GITHUB_SHA: COMMIT, TESTED_COMMIT: '' }), COMMIT);
  assert.equal(runner.verifyCommit({ GITHUB_ACTIONS: 'true', GITHUB_SHA: COMMIT, TESTED_COMMIT: 'main' }), COMMIT);
  assert.equal(runner.verifyCommit({ GITHUB_SHA: COMMIT, TESTED_COMMIT: OTHER_COMMIT }), null);
  assert.deepEqual([runner.parseArgs(['--verify-jobs', 'gate']).mode, runner.parseArgs(['--verify-jobs', 'gate']).legs], ['verify-jobs', 'gate']);
  assert.equal(runner.parseArgs(['--verify-jobs', 'validate']).legs, 'validate');
  assert.equal(runner.parseArgs(['--verify-jobs', 'tests']).legs, 'tests');
  for (const set of ['legs', 'tests-gate', 'Tests', '']) assert.throws(() => runner.parseArgs(['--verify-jobs', set]), /--verify-jobs is one of gate, validate, tests/, set);
  assert.throws(() => runner.parseArgs(['--verify-ci', 'x', '--verify-jobs', 'gate']), /Choose one of/);
  assert.throws(() => runner.parseArgs(['--verify-ci', 'x', '--legs', 'gate']), /Unknown option --legs/);
});

test('in GitHub Actions a shard summary records the run that measured it', () => {
  // The duration check compares it with its own run, so a light run's reused times get no rerun advice.
  assert.equal(runner.measuringRun({ GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '45059271334' }), '45059271334');
  assert.equal(runner.measuringRun({ GITHUB_RUN_ID: '45059271334' }), null, 'only inside GitHub Actions');
  for (const id of [undefined, '', 'abc', '0', '9.5', '-1']) assert.equal(runner.measuringRun({ GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: id }), null, String(id));
});

test('a one-file shard run writes run_id into its summary only inside GitHub Actions, and a named-file run never does', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-id-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  fs.mkdirSync(path.join(work, 'repo', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(work, 'repo', 'tests', 'one.test.cjs'), "require('node:test')('passes', () => {});\n");
  writeTestConfig(work);
  const system = shards.platformSystem();
  // main reads the run's identity from process.env; NODE_TEST_CONTEXT is unset so the inner node --test is a fresh run.
  const run = (args, vars) => {
    const names = ['GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'GITHUB_SHA', 'NODE_TEST_CONTEXT'];
    const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    const file = path.join(work, `summary-${Math.random().toString(16).slice(2)}.json`);
    try {
      for (const name of names) delete process.env[name];
      Object.assign(process.env, vars);
      assert.equal(runner.main([...args, '--summary', file], { root: work, out: sink(), err: sink() }), 0, args.join(' '));
    } finally {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };
  const shardArgs = ['--shard', `${system}-1`, '--os', system];
  const actions = { GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123' };
  const measured = run(shardArgs, actions);
  assert.equal(measured.shard, `${system}-1`);
  assert.deepEqual(measured.files.map((entry) => entry.file), ['repo/tests/one.test.cjs']);
  assert.equal(measured.run_id, '123');
  assert.equal(Object.hasOwn(run(shardArgs, { GITHUB_RUN_ID: '123' }), 'run_id'), false, 'outside GitHub Actions');
  const named = run(['repo/tests/one.test.cjs'], actions);
  assert.equal(Object.hasOwn(named, 'shard'), false);
  assert.equal(Object.hasOwn(named, 'run_id'), false, 'a named-file run is not a shard run');
});

// The hook-pack job of each system, and the families each of its groups runs, as validate.yml lists them.
const PACK_JOBS = Object.freeze({ linux: ['hook-pack', 'hook-pack-windows'], windows: ['hook-pack-windows', 'issue-closure'] });
const PACK_SYSTEMS = Object.freeze({ linux: 'Linux', windows: 'Windows' });

function packGroups(workflow, system) {
  const [name, next] = PACK_JOBS[system];
  const job = workflow.split(`\n  ${name}:\n`)[1].split(`\n  ${next}:\n`)[0];
  return [...job.matchAll(/^ {10}- name: [a-z0-9 -]+\r?\n {12}families: ([a-z+-]+)\r?$/gm)].map(([, group]) => group);
}

// The hook-pack README holds the one full list of each system's groups; every text about the jobs
// (the workflow and the code comments included) must count the groups and families and name a joined
// group as they are. A count of groups that names no system counts the Windows groups.
const HOOK_PACK_README = 'repo/tests/hook-pack/README.md';
const HOOK_PACK_TEXTS = Object.freeze([HOOK_PACK_README, 'repo/docs/VALIDATION-STRATEGY.md', 'repo/ARCHITECTURE.md', 'repo/docs/agent-playbooks/hook-design.md', '.github/workflows/validate.yml', 'repo/scripts/ci-test-shards.cjs']);
const NUMBER_WORDS = Object.freeze(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen']);

function hookPackTexts() {
  return Object.fromEntries(HOOK_PACK_TEXTS.map(rel => [rel, fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8')]));
}

// What is wrong with the groups of each system: a family in no group or in two, a name that is no
// family, or a text that lists or counts them differently. bySystem: { linux, windows } group lists.
function packGroupProblems(bySystem, families, texts) {
  const problems = [];
  for (const [system, groups] of Object.entries(bySystem)) {
    const label = PACK_SYSTEMS[system];
    const grouped = groups.flatMap(group => group.split('+'));
    for (const family of families) {
      const count = grouped.filter(name => name === family).length;
      if (count !== 1) problems.push(`${label}: ${family} is in ${count} groups`);
    }
    for (const name of new Set(grouped)) if (!families.includes(name)) problems.push(`${label}: ${name} is no family`);
    const listed = new RegExp(`^- ${label} groups: (.+)$`, 'm').exec(texts[HOOK_PACK_README]);
    const named = listed ? [...listed[1].matchAll(/`([^`]+)`/g)].map(match => match[1]) : [];
    if (named.join(', ') !== groups.join(', ')) problems.push(`${HOOK_PACK_README} lists ${named.join(', ') || 'no groups'} for ${label}`);
  }
  const counted = new RegExp(`\\b(${NUMBER_WORDS.join('|')}|\\d+)\\s+(?:(Linux|Windows)\\s+)?(?:hook-pack\\s+)?(families|groups)\\b`, 'gi');
  const allGroups = Object.values(bySystem).flat();
  for (const [rel, text] of Object.entries(texts)) {
    for (const [phrase, number, system, noun] of text.matchAll(counted)) {
      const value = NUMBER_WORDS.includes(number.toLowerCase()) ? NUMBER_WORDS.indexOf(number.toLowerCase()) : Number(number);
      const groups = system && system.toLowerCase() === 'linux' ? bySystem.linux : bySystem.windows;
      if (value !== (noun.toLowerCase() === 'groups' ? groups : families).length) problems.push(`${rel} says "${phrase.replace(/\s+/g, ' ')}"`);
    }
    for (const [name] of text.matchAll(/[a-z-]+(?:\+[a-z-]+)+/g)) {
      if (!allGroups.includes(name) && name.split('+').every(part => families.includes(part))) problems.push(`${rel} names ${name}`);
    }
  }
  return problems;
}

test('the hook pack groups of each system cover every corpus host case exactly once, as the docs list them', () => {
  const pack = require('../scripts/toolkit-hook-pack.cjs');
  const corpus = pack.loadCorpus(ROOT);
  assert.deepEqual(corpus.errors, []);
  const bySystem = { linux: packGroups(WORKFLOW, 'linux'), windows: packGroups(WORKFLOW, 'windows') };
  assert.deepEqual(bySystem, { linux: [...shards.HOOK_PACK_LINUX_GROUPS], windows: [...shards.HOOK_PACK_WINDOWS_GROUPS] }, 'the workflow runs the groups the shard script names');
  assert.equal(bySystem.linux.length, 5, 'five Linux jobs');
  assert.equal(bySystem.windows.length, 13, 'thirteen Windows jobs');
  const families = [...new Set(corpus.rows.map(row => row.family))].sort();
  assert.deepEqual(packGroupProblems(bySystem, families, hookPackTexts()), []);
  const cases = rows => rows.flatMap(row => row.hosts.map(host => `${row.id}:${host}`)).sort();
  // The rows each job actually selects, through the script's own --family parsing.
  for (const [system, groups] of Object.entries(bySystem)) {
    const selected = groups.flatMap(group => pack.selectRows(corpus.rows, pack.parseArgs(['run', '--family', group])));
    assert.deepEqual(cases(selected), cases(corpus.rows), `${system}: same row and host pairs, with no duplicates or omissions`);
  }
});

// #2249 row 14: closure-powershell+merge-auto took 423.1 s of its 420 s on main with every case passing (Validate run
// 51281152846), and nothing said the group could not fit on a slow runner. Row 16: the times are the ones
// measure-hook-pack-times.cjs read from every full run of the days it records, never typed: the typed ones missed
// slower runs, and with those fault+issue-closure came to 95% of its budget. Row 131: rows added since the times were
// recorded count too, or a group they fill turns red only when somebody measures again.
const { corpusCases, loadTimes } = require('../scripts/measure-hook-pack-times.cjs');
test('red-first: every Windows hook pack group stays under 90% of its budget with each family at its slowest', () => {
  const families = [...new Set(shards.HOOK_PACK_WINDOWS_GROUPS.flatMap(group => group.split('+')))].sort();
  const recorded = loadTimes().windows;
  assert.deepEqual(Object.keys(recorded).sort(), families, 'each family has its slowest measured time');
  const today = corpusCases();
  const slowest = (family, added = {}) => { const { seconds: kept, measured, cases, share = 1 } = recorded[family]; return Math.max(kept, measured * share * (today[family] + (added[family] || 0)) / cases); };
  const budget = Number(/hook-pack-windows:[\s\S]*?--budget-seconds (\d+)/.exec(WORKFLOW)[1]);
  assert.equal(budget, 420, 'the budget is not raised to make a group fit');
  // A Windows runner has four processors, so the pack runs two rows at a time; its own start and end add 2%.
  const seconds = (group, added) => group.split('+').reduce((sum, family) => sum + slowest(family, added), 0) / 2 * 1.02;
  const over = (groups, added) => groups.filter(group => seconds(group, added) >= 0.9 * budget);
  assert.deepEqual(over(shards.HOOK_PACK_WINDOWS_GROUPS), []);
  const tooLong = ['closure-powershell+merge-auto', 'closure-shell+fault-stall-screen', 'governance-session+merge-launch', 'fault-stall-closure+fault-stall-screen', 'fault-stall+fault-stall-screen', 'fault-stall-screen+merge-folder'];
  assert.deepEqual(over(tooLong), tooLong, 'the grouping that turned main red, the two that one train of new rows filled, and three that older times let through');
  // Rows added since the times were recorded: each fills its group at once, not when somebody next measures.
  for (const [family, rows] of Object.entries({ 'merge-folder': 250, 'closure-matrix': 200, 'fault-stall': 8, push: 300 })) {
    assert.deepEqual(over(shards.HOOK_PACK_WINDOWS_GROUPS, { [family]: rows }), shards.HOOK_PACK_WINDOWS_GROUPS.filter(group => group.split('+').includes(family)), `${rows} more ${family} cases`);
  }
});

// Red before: GitHub cuts a check name after 100 characters, and a hook-pack job's name held all the families of its
// group, so the route never found it in an earlier run (Validate run 50595040730, 20 December 2026).
test('no job a light run reuses has a name GitHub cuts, and the CI check names one that has', () => {
  const manifest = shards.loadManifest();
  assert.equal(shards.MAX_CHECK_NAME, 100);
  for (const profile of Object.values(shards.WORKFLOWS)) {
    for (const name of Object.values(profile.checkNames(manifest)).flat()) assert.ok(name.length <= 100, `${name.length}: ${name}`);
  }
  assert.deepEqual(shards.checkNameErrors(manifest), []);
  const named = (...names) => shards.checkNameErrors(manifest, [{ name: 'Validate', checkNames: () => ({ 'hook-pack': names }) }]);
  assert.deepEqual(named('a'.repeat(100)), [], 'GitHub keeps a name of 100 characters whole');
  const long = `hook-pack (${[...shards.HOOK_PACK_LINUX_GROUPS].sort((a, b) => b.length - a.length)[0]})`;
  assert.deepEqual(named('route', long), [`the Validate job name "${long}" has ${long.length} characters; GitHub cuts a name after 100, so no title or body edit could reuse a run: shorten it`]);
  // The gate's own check of the checkout reads the legs' names from its test config: a shard id that long fails it.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-names-'));
  try {
    const config = clone(TEST_CONFIG);
    config.systems.linux.shards[0].id = `linux-${'1'.repeat(90)}`;
    fs.cpSync(path.join(ROOT, '.github'), path.join(root, '.github'), { recursive: true });
    fs.writeFileSync(path.join(root, ...shards.MANIFEST_REL.split('/')), JSON.stringify(config));
    assert.match(shards.ciWorkflowErrors(root).join('\n'), /the Toolkit Tests job name "tests-linux \(linux-1{90}\)" has 110 characters/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the hook pack group check names a missing, doubled or unknown family and a text that disagrees, on each system', () => {
  const families = [...new Set(require('../scripts/toolkit-hook-pack.cjs').loadCorpus(ROOT).rows.map(row => row.family))].sort();
  const bySystem = { linux: packGroups(WORKFLOW, 'linux'), windows: packGroups(WORKFLOW, 'windows') };
  const texts = hookPackTexts();
  for (const [system, groups] of Object.entries(bySystem)) {
    const label = PACK_SYSTEMS[system];
    const [family] = groups[0].split('+');
    const listLine = new RegExp(`^- ${label} groups: .+$`, 'm');
    // The README follows each bad group list, so only the fault under test is left.
    const withList = list => ({ ...texts, [HOOK_PACK_README]: texts[HOOK_PACK_README].replace(listLine, `- ${label} groups: ${list.map(group => `\`${group}\``).join(', ')}.`) });
    const problems = (list, where = withList(list), known = families) => packGroupProblems({ ...bySystem, [system]: list }, known, where);
    const without = groups.map(group => group.split('+').filter(name => name !== family).join('+')).filter(Boolean);
    assert.ok(problems(without).includes(`${label}: ${family} is in 0 groups`), `${label}: a family left out of the groups`);
    assert.ok(problems(groups, texts, [...families, 'new-family']).includes(`${label}: new-family is in 0 groups`), `${label}: a new corpus family no group runs`);
    // Added as new groups, so the texts that name the real groups still name groups of the list.
    assert.deepEqual(problems([...groups, family]), [`${label}: ${family} is in 2 groups`]);
    assert.deepEqual(problems([...groups, 'not-a-family']), [`${label}: not-a-family is no family`]);
    assert.deepEqual(problems(groups, withList([...groups].reverse())), [`${HOOK_PACK_README} lists ${[...groups].reverse().join(', ')} for ${label}`]);
    assert.deepEqual(problems(groups, { ...texts, [HOOK_PACK_README]: texts[HOOK_PACK_README].replace(listLine, '') }), [`${HOOK_PACK_README} lists no groups for ${label}`]);
  }
  const problems = where => packGroupProblems(bySystem, families, where);
  for (const rel of HOOK_PACK_TEXTS) {
    assert.deepEqual(problems({ ...texts, [rel]: `${texts[rel]}\nThe four groups.\n` }), [`${rel} says "four groups"`]);
    assert.deepEqual(problems({ ...texts, [rel]: `${texts[rel]}\nThe six Linux groups.\n` }), [`${rel} says "six Linux groups"`]);
    assert.deepEqual(problems({ ...texts, [rel]: `${texts[rel]}\nThe nine\nWindows families.\n` }), [`${rel} says "nine Windows families"`]);
    assert.deepEqual(problems({ ...texts, [rel]: `${texts[rel]}\nThe closure-shell+push job.\n` }), [`${rel} names closure-shell+push`]);
  }
});

// The pinned uses: text of an action as it stands in a workflow. Found at run time, so the tests
// keep working on the live validate.yml after a Dependabot update changes its pins.
function pinOf(workflow, action) {
  const match = workflow.match(new RegExp(`${action}@[0-9a-f]{40} # v\\d+\\.\\d+\\.\\d+`));
  assert.ok(match, `${action} is pinned in the workflow`);
  return match[0];
}

// A stand-in commit SHA that differs from the one in a pin.
function otherSha(pin) {
  return pin.includes('@0123456789abcdef') ? 'fedcba9876543210fedcba9876543210fedcba98' : '0123456789abcdef0123456789abcdef01234567';
}

// Every pinned action of a workflow, in order of first use.
function pinnedActions(workflow) {
  return [...new Set([...workflow.matchAll(/^ {8}uses: ([^@\s]+)@/gm)].map((match) => match[1]))];
}

// The two drift guards over a workflow text: validate.yml against its pinned text, toolkit-tests.yml
// against its render of the template and Toolkit's test config.
const GUARDS = Object.freeze({
  validate: (text) => shards.workflowErrors(text),
  tests: (text) => testsWorkflow.workflowErrors(text, TESTS_TEMPLATE, TEST_CONFIG),
});

// How a required check that waits for other jobs starts: it always runs, so a cancelled run fails it.
const REQUIRED_TESTS_HEAD = '    needs: [tests-gate]\n    if: ${{ always() }}\n';

// The drift cases of the Toolkit Tests workflow, run against the live copy and copies with updated pins.
function assertTestsGuard(WORKFLOW) {
  const errorsOf = GUARDS.tests;
  assert.deepEqual(errorsOf(WORKFLOW), []);
  const legStep = 'node repo/scripts/run-tests.cjs --shard ${{ matrix.shard }} --os windows';
  const heavyIf = "    if: ${{ !cancelled() && needs.route.outputs.mode != 'light' }}\n";
  const testsNeeds = 'needs: [route, tests-linux, tests-windows]';
  const checks = '          node repo/scripts/run-tests.cjs --unclaimed\n          node repo/scripts/check-test-durations.cjs --ci\n          node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/test-summaries"\n';
  const mutations = [
    ['a narrowed file list', WORKFLOW.replace(legStep, 'node repo/scripts/run-tests.cjs repo/tests/skill-routing.test.cjs')],
    ['the runner replaced by node --test', WORKFLOW.replace(legStep, 'node --test repo/tests/a.test.cjs')],
    ['a leg step that runs everything', WORKFLOW.replace(legStep, 'node repo/scripts/run-tests.cjs --all')],
    ['a leg that ignores its leg', WORKFLOW.replace(legStep, 'node repo/scripts/run-tests.cjs --shard windows-1 --os windows')],
    ['a leg run on the other system', WORKFLOW.replace(legStep, 'node repo/scripts/run-tests.cjs --shard ${{ matrix.shard }} --os linux')],
    ['a name filter', WORKFLOW.replace('--os linux', '--os linux --test-name-pattern=fast')],
    ['if: false on a step', WORKFLOW.replace('      - name: Run test leg\n', '      - name: Run test leg\n        if: false\n')],
    ['a condition on the leg step', WORKFLOW.replace('      - name: Run test leg\n', "      - name: Run test leg\n        if: ${{ github.event_name == 'push' }}\n")],
    ['; exit 0', WORKFLOW.replace('test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}.json"\n', 'test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}.json"; exit 0\n')],
    ['|| true', WORKFLOW.replace('test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}.json"\n', 'test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}.json" || true\n')],
    ['continue-on-error', WORKFLOW.replace('    timeout-minutes: 30\n', '    timeout-minutes: 30\n    continue-on-error: true\n')],
    ['a matrix include', WORKFLOW.replace('        shard: ${{ fromJSON(needs.route.outputs.linux) }}\n', '        shard: ${{ fromJSON(needs.route.outputs.linux) }}\n        include:\n          - shard: linux-1\n')],
    ['a matrix exclude', WORKFLOW.replace('        shard: ${{ fromJSON(needs.route.outputs.linux) }}\n', '        shard: ${{ fromJSON(needs.route.outputs.linux) }}\n        exclude:\n          - shard: linux-2\n')],
    ['a matrix of fixed legs that drops one', WORKFLOW.replace('${{ fromJSON(needs.route.outputs.windows) }}', '[windows-1, windows-2, windows-3]')],
    ['the Windows legs read from the Linux list', WORKFLOW.replace('${{ fromJSON(needs.route.outputs.windows) }}', '${{ fromJSON(needs.route.outputs.linux) }}')],
    ['the leg list no longer passed out of the route job', WORKFLOW.replace('      windows: ${{ steps.route.outputs.windows }}\n', '')],
    ['fail-fast turned on', WORKFLOW.replace('fail-fast: false', 'fail-fast: true')],
    ['the leg timeout removed', WORKFLOW.replace('    timeout-minutes: 30\n', '')],
    ['the tests-gate condition removed (a failed leg would skip it)', WORKFLOW.replace(`${testsNeeds}\n    if: \${{ !cancelled() }}\n`, `${testsNeeds}\n`)],
    ['the tests-gate job skipped on failure', WORKFLOW.replace(`${testsNeeds}\n    if: \${{ !cancelled() }}\n`, `${testsNeeds}\n    if: \${{ success() }}\n`)],
    ['the tests-gate job kept running after a cancel', WORKFLOW.replace(`${testsNeeds}\n    if: \${{ !cancelled() }}\n`, `${testsNeeds}\n    if: \${{ always() }}\n`)],
    ['the required tests check condition removed (a failed tests-gate would skip it)', WORKFLOW.replace(REQUIRED_TESTS_HEAD, '    needs: [tests-gate]\n')],
    ['the required tests check left to GitHub in a cancelled run', WORKFLOW.replace(REQUIRED_TESTS_HEAD, '    needs: [tests-gate]\n    if: ${{ !cancelled() }}\n')],
    ['the tests check not waiting for Windows', WORKFLOW.replace(testsNeeds, 'needs: [route, tests-linux]')],
    ['a title or body edit cancels the run in progress', WORKFLOW.replace("  cancel-in-progress: ${{ github.event.action != 'edited' }}\n", '  cancel-in-progress: true\n')],
    ['a body edit no longer runs the tests check', WORKFLOW.replace('types: [opened, edited, reopened, synchronize]', 'types: [opened, reopened, synchronize]')],
    ['edit runs in their own group, racing the code run', WORKFLOW.replace("github.event_name == 'pull_request' && github.ref ||", "github.event_name == 'pull_request' && format('{0}-{1}', github.ref, github.event.action) ||")],
    ['the legs run only on a light run', WORKFLOW.split(heavyIf).join(heavyIf.replace("!= 'light'", "== 'light'"))],
    ['a failed route job skipping the legs', WORKFLOW.split(heavyIf).join("    if: ${{ needs.route.outputs.mode != 'light' }}\n")],
    ['the route job given write access', WORKFLOW.replace('      actions: read\n', '      actions: write\n')],
    ['the route job running another script', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs route tests', 'node repo/scripts/other.cjs route tests')],
    ['the route job reading the Validate runs', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs route tests', 'node repo/scripts/ci-validate-route.cjs route validate')],
    ['the legs not checked again', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs legs tests', 'node repo/scripts/ci-validate-route.cjs route tests')],
    ['the legs taken from the route job', WORKFLOW.replace('          TEST_LEGS: ${{ steps.legs.outputs.legs }}\n', '          TEST_LEGS: ${{ needs.route.outputs.mode }}\n')],
    ['the tested commit not checked', WORKFLOW.replace('          TESTED_COMMIT: ${{ steps.legs.outputs.tested }}\n', '')],
    ['the summary artifact no longer naming the tested commit', WORKFLOW.split('-attempt-${{ github.run_attempt }}-${{ github.sha }}\n').join('-attempt-${{ github.run_attempt }}\n')],
    ['the summaries read from the route job', WORKFLOW.replace('          run-id: ${{ steps.legs.outputs.run_id }}', '          run-id: ${{ needs.route.outputs.run_id }}')],
    ['the summaries not merged', WORKFLOW.replace('          merge-multiple: true', '          merge-multiple: false')],
    ['the summaries downloaded elsewhere', WORKFLOW.replace('          path: ${{ runner.temp }}/test-summaries', '          path: ${{ runner.temp }}/other')],
    ['a failed leg no longer uploads its summary', WORKFLOW.replace('        if: ${{ !cancelled() }}\n', '')],
    ['the summary check removed', WORKFLOW.replace(checks, checks.split('\n').slice(0, 2).join('\n') + '\n')],
    ['the unclaimed check removed', WORKFLOW.replace(checks, checks.split('\n').slice(1).join('\n'))],
    ['the budget check removed', WORKFLOW.replace('          node repo/scripts/check-test-durations.cjs --ci\n', '')],
    ['the setup step removed', WORKFLOW.replace('      - name: Set up the repository\n        uses: ./.github/actions/toolkit-test-setup\n\n', '')],
    ['a step before the leg', WORKFLOW.replace('      - name: Run test leg\n', '      - name: Extra\n        run: echo hi\n\n      - name: Run test leg\n')],
    ['an env value on the leg step', WORKFLOW.replace('      - name: Run test leg\n', '      - name: Run test leg\n        env:\n          NODE_OPTIONS: --require ./x.cjs\n')],
    ['an extra job', `${WORKFLOW}\n  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`],
    ['a leg job removed', WORKFLOW.replace(/\n  tests-windows:\n[\s\S]*?(?=\n  tests:\n)/, '')],
    ['wider permissions', WORKFLOW.replace('\npermissions:\n  contents: read\n', '\npermissions:\n  contents: write\n')],
    ['another trigger', WORKFLOW.replace('  pull_request:\n', '  pull_request:\n  workflow_dispatch:\n')],
    ['a workflow default shell', WORKFLOW.replace('\njobs:\n', '\ndefaults:\n  run:\n    "shell": bash {0}\njobs:\n')],
    ['a comment, then a job-level env value', `${WORKFLOW}#\n    env:\n      NODE_OPTIONS: --require ./x.cjs\n`],
    ['the header for another workflow', WORKFLOW.replace(':RENDERED tests ', ':RENDERED validate ')],
    ['the header for another layout', WORKFLOW.replace(/ layout=1\n/, ' layout=2\n')],
    ['no header', WORKFLOW.slice(WORKFLOW.indexOf('\n') + 1)],
    ['the note edited', WORKFLOW.replace('Do not edit it here', 'Edit it here')],
  ];
  for (const [label, mutated] of mutations) {
    assert.notEqual(mutated, WORKFLOW, `${label} must change the workflow`);
    assert.notDeepEqual(errorsOf(mutated), [], `the drift guard must reject ${label}`);
  }
  // The header's commit may be any commit: the Toolkit's own copy runs its own checkout.
  assert.deepEqual(errorsOf(WORKFLOW.replace(/ toolkit=[0-9a-f]{40} /, ` toolkit=${'a'.repeat(40)} `)), []);
  assert.deepEqual(errorsOf(WORKFLOW.replace(/\n/g, '\r\n')), [], 'a CRLF checkout still matches');
  // The forbidden-pattern list is a second line of defence and catches the usual spellings by itself.
  for (const text of ['shell: bash {0}', 'set +e', 'x || echo ok', 'continue-on-error: true', 'node --test x']) {
    assert.match(errorsOf(`${WORKFLOW}# ${text}\n`).join('\n'), /toolkit-tests\.yml must not contain/, text);
  }
  // A config change is a render change: the copy no longer matches until it is written again.
  assert.match(testsWorkflow.workflowErrors(WORKFLOW, TESTS_TEMPLATE, { ...TEST_CONFIG, secrets: ['EXAMPLE_TOKEN'] }).join('\n'), /differs from its render/);
  assert.match(testsWorkflow.workflowErrors(WORKFLOW, TESTS_TEMPLATE, { ...TEST_CONFIG, setup: false }).join('\n'), /differs from its render/);
  assert.match(testsWorkflow.workflowErrors(WORKFLOW, TESTS_TEMPLATE, { ...TEST_CONFIG, pieces: [] }).join('\n'), /is not usable/);
  // A leg change is not: the route job reads the legs from the config.
  const legs = clone(TEST_CONFIG);
  legs.systems.linux.shards.splice(1, 0, { id: 'linux-9', files: [legs.systems.linux.shards[0].files.pop()] });
  assert.deepEqual(testsWorkflow.workflowErrors(WORKFLOW, TESTS_TEMPLATE, legs), []);
}

// The drift cases of validate.yml, run against the live workflow and copies with updated pins.
function assertValidateGuard(WORKFLOW) {
  const errorsOf = GUARDS.validate;
  assert.deepEqual(errorsOf(WORKFLOW), []);
  const verify = `          ${shards.GATE_VERIFY_COMMAND}`;
  const heavyIf = "    if: ${{ !cancelled() && needs.route.outputs.mode != 'light' }}\n";
  const gateNeeds = 'needs: [route, tests-clock-ahead, hook-pack, hook-pack-windows]';
  const validateNeeds = 'needs: [gate, issue-closure, compare-checks]';
  const mutations = [
    ['a title or body edit cancels the run in progress', WORKFLOW.replace("  cancel-in-progress: ${{ github.event.action != 'edited' }}\n", '  cancel-in-progress: true\n')],
    ['no new commit cancels the run in progress', WORKFLOW.replace("  cancel-in-progress: ${{ github.event.action != 'edited' }}\n", '  cancel-in-progress: false\n')],
    ['a body edit no longer runs the checks', WORKFLOW.replace('types: [opened, edited, reopened, synchronize]', 'types: [opened, reopened, synchronize]')],
    ['edit runs in their own group, racing the code run', WORKFLOW.replace("github.event_name == 'pull_request' && github.ref ||", "github.event_name == 'pull_request' && format('{0}-{1}', github.ref, github.event.action) ||")],
    ['the gate not waiting for the clock-ahead run', WORKFLOW.replace(gateNeeds, 'needs: [route, hook-pack, hook-pack-windows]')],
    ['the aggregate not waiting for the gate', WORKFLOW.replace(validateNeeds, 'needs: [issue-closure, compare-checks]')],
    ['the aggregate not waiting for the comparison with main', WORKFLOW.replace(validateNeeds, 'needs: [gate, issue-closure]')],
    ['the aggregate needing the test jobs directly (a light run would skip them)', WORKFLOW.replace(validateNeeds, 'needs: [gate, hook-pack, issue-closure, compare-checks]')],
    ['the aggregate condition removed', WORKFLOW.replace(`${validateNeeds}\n    if: \${{ always() }}\n`, `${validateNeeds}\n`)],
    ['the aggregate left to GitHub in a cancelled run', WORKFLOW.replace(`${validateNeeds}\n    if: \${{ always() }}\n`, `${validateNeeds}\n    if: \${{ !cancelled() }}\n`)],
    ['the gate condition removed (a failed pack would skip it)', WORKFLOW.replace(`${gateNeeds}\n    if: \${{ !cancelled() }}\n`, `${gateNeeds}\n`)],
    ['the test jobs run only on a light run', WORKFLOW.split(heavyIf).join(heavyIf.replace("!= 'light'", "== 'light'"))],
    ['one test job skipped on light runs no longer', WORKFLOW.replace(`hook-pack-windows (\${{ matrix.pack.name }})\n    needs: [route]\n${heavyIf}`, 'hook-pack-windows (${{ matrix.pack.name }})\n')],
    ['a failed route job skipping the test jobs', WORKFLOW.split(heavyIf).join("    if: ${{ needs.route.outputs.mode != 'light' }}\n")],
    ['the route job removed', WORKFLOW.replace(/\n  route:\n[\s\S]*?(?=\n  tests-clock-ahead:\n)/, '')],
    ['the route job given write access', WORKFLOW.replace('      actions: read\n', '      actions: write\n')],
    ['the route job running another script', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs route validate', 'node repo/scripts/other.cjs route validate')],
    ['the route job reading the Toolkit Tests runs', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs route validate', 'node repo/scripts/ci-validate-route.cjs route tests')],
    ['the gate legs not checked again', WORKFLOW.replace('node repo/scripts/ci-validate-route.cjs legs validate', 'node repo/scripts/ci-validate-route.cjs route validate')],
    ['the gate check given another job set', WORKFLOW.replace(`${verify}`, '          node repo/scripts/run-tests.cjs --verify-jobs validate')],
    ['the gate legs taken from the route job', WORKFLOW.replace('          TEST_LEGS: ${{ steps.legs.outputs.legs }}\n', '          TEST_LEGS: ${{ needs.route.outputs.mode }}\n')],
    ['the clock-ahead summary no longer naming the tested commit', WORKFLOW.split('-attempt-${{ github.run_attempt }}-${{ github.sha }}\n').join('-attempt-${{ github.run_attempt }}\n')],
    ['the clock-ahead summary not uploaded', WORKFLOW.replace(/\n {6}- name: Upload the clock-ahead summary\n[\s\S]*?retention-days: 7\n/, '\n')],
    ['the clock-ahead summary not written', WORKFLOW.replace(' --summary "${{ runner.temp }}/summary/clock-ahead-summary-attempt-${{ github.run_attempt }}.json"', '')],
    ['the validate jobs check removed', WORKFLOW.replace(/\n {6}- name: Check every job passed\n[\s\S]*$/, '\n')],
    ['the validate jobs check given the gate set', WORKFLOW.replace('run-tests.cjs --verify-jobs validate', 'run-tests.cjs --verify-jobs gate')],
    ['the validate job given time for a long wait', WORKFLOW.replace(/(\n  validate:\n[\s\S]*?)timeout-minutes: 5\n/, '$1timeout-minutes: 45\n')],
    ['a condition on the validate step', WORKFLOW.replace('      - name: Check every job passed\n', "      - name: Check every job passed\n        if: ${{ github.event_name == 'push' }}\n")],
    ['the clock-ahead job removed', WORKFLOW.replace(/\n  tests-clock-ahead:\n[\s\S]*?(?=\n  hook-pack:\n)/, '')],
    ['the clock-ahead run narrowed to one file', WORKFLOW.replace('--clock-ahead --clock-offset-days 400', 'repo/tests/skill-routing.test.cjs --clock-offset-days 400')],
    ['the clock-ahead run moved one day only', WORKFLOW.replace('--clock-ahead --clock-offset-days 400', '--clock-ahead --clock-offset-days 1')],
    ['the closure check removed', WORKFLOW.replace(/\n  issue-closure:\n[\s\S]*?(?=\n  compare-checks:\n)/, '')],
    ['the comparison with main removed', WORKFLOW.replace(/\n  compare-checks:\n[\s\S]*?(?=\n  gate:\n)/, '')],
    ['the comparison with main skipped on light runs', WORKFLOW.replace('  compare-checks:\n', `  compare-checks:\n    needs: [route]\n${heavyIf}`)],
    ['the comparison with main given a token', WORKFLOW.replace('          DIFF_BASE: HEAD^1\n', '          DIFF_BASE: HEAD^1\n          GH_TOKEN: ${{ github.token }}\n')],
    ['the comparison with main allowed to fail', WORKFLOW.replace('      - name: Compare the checks with main\n', '      - name: Compare the checks with main\n        continue-on-error: true\n')],
    ['the aggregate not waiting for closure safety', WORKFLOW.replace(validateNeeds, 'needs: [gate]')],
    ['the closure check given write permissions', WORKFLOW.replace('      issues: read', '      issues: write')],
    ['the closure check skipped on PRs', WORKFLOW.replace("        if: ${{ github.event_name == 'pull_request' }}", "        if: ${{ github.event_name == 'push' }}")],
    ['the personal data guard run from source again', WORKFLOW.replace('\n  issue-closure:\n', '\n  personal-data-source:\n    runs-on: ubuntu-latest\n    steps:\n      - run: node skills/secure-ci-cd/scripts/personal-data-guard.cjs ci\n\n  issue-closure:\n')],
    ['the closure check skipped on light runs', WORKFLOW.replace('  issue-closure:\n', `  issue-closure:\n    needs: [route]\n${heavyIf}`)],
    ['the hook pack job removed', WORKFLOW.replace(/\n  hook-pack:\n[\s\S]*?(?=\n  hook-pack-windows:\n)/, '')],
    ['the hook pack dropped on Windows', WORKFLOW.replace('    runs-on: windows-latest\n    timeout-minutes: 15', '    runs-on: ubuntu-latest\n    timeout-minutes: 15')],
    ['the Windows pack job removed', WORKFLOW.replace(/\n  hook-pack-windows:\n[\s\S]*?(?=\n  issue-closure:\n)/, '')],
    ['the closure matrix family dropped', WORKFLOW.replace('families: closure-matrix+fault-stall-screen', 'families: fault-stall-screen')],
    ['a Windows family dropped', WORKFLOW.replace('families: fault-stall+merge-train\n', 'families: fault-stall\n')],
    ['a Windows family duplicated', WORKFLOW.replace('families: push\n', 'families: push+merge\n')],
    ['a Windows group dropped', WORKFLOW.replace('          - name: push\n            families: push\n', '')],
    ['the Windows group left unquoted for PowerShell', WORKFLOW.replace('--family "${{ matrix.pack.families }}" --budget-seconds 420', '--family ${{ matrix.pack.families }} --budget-seconds 420')],
    ['the Windows pack budget raised', WORKFLOW.replace(' --family "${{ matrix.pack.families }}" --budget-seconds 420', ' --family "${{ matrix.pack.families }}" --budget-seconds 480')],
    ['a Linux group dropped', WORKFLOW.replace('          - name: fault-stall and 1 more\n            families: fault-stall+merge-sequence\n', '')],
    ['a hook-pack job named by all its families, which GitHub cuts', WORKFLOW.replace('    name: hook-pack (${{ matrix.pack.name }})\n', '    name: hook-pack (${{ matrix.pack.families }})\n')],
    ['a hook-pack job with no name of its own', WORKFLOW.replace('    name: hook-pack (${{ matrix.pack.name }})\n', '')],
    ['the Linux pack budget raised', WORKFLOW.replace(' --budget-seconds 360', ' --budget-seconds 480')],
    ['the Windows pack made optional', WORKFLOW.replace('  hook-pack-windows:\n', '  hook-pack-windows:\n    continue-on-error: true\n')],
    ['the gate not waiting for Windows families', WORKFLOW.replace(gateNeeds, 'needs: [route, tests-clock-ahead, hook-pack]')],
    ['the gate not waiting for the hook pack', WORKFLOW.replace(gateNeeds, 'needs: [route, tests-clock-ahead, hook-pack-windows]')],
    ['the jobs check removed from the gate', WORKFLOW.replace(`\n${verify}`, '')],
    ['the jobs check not last', WORKFLOW.replace(`\n${verify}`, '').replace('          node repo/scripts/validate-toolkit.cjs\n', `          node repo/scripts/validate-toolkit.cjs\n${verify}\n`)],
    ['a step before Run validation', WORKFLOW.replace('      # The one gate list', '      - name: Extra\n        run: echo hi\n\n      # The one gate list')],
    ['a condition on the gate step', WORKFLOW.replace('      - name: Run validation\n', '      - name: Run validation\n        if: ${{ github.event_name == \'push\' }}\n')],
    ['an extra job', `${WORKFLOW}\n  extra:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo\n`],
    ['the test legs back in Validate', WORKFLOW.replace('\n  tests-clock-ahead:\n', '\n  tests-linux:\n    needs: [route]\n    runs-on: ubuntu-latest\n    steps:\n      - run: node repo/scripts/run-tests.cjs --shard linux-1 --os linux\n\n  tests-clock-ahead:\n')],
  ];
  for (const [label, mutated] of mutations) {
    assert.notEqual(mutated, WORKFLOW, `${label} must change the workflow`);
    assert.notDeepEqual(errorsOf(mutated), [], `the drift guard must reject ${label}`);
  }
  // The whole file is pinned, with only the gate command list read from it. Each of these is refused
  // by the whole-file comparison or the plain command check, not only by the forbidden-pattern list.
  const gateStep = '      - name: Run validation\n';
  const firstCommand = '        run: |\n          node repo/scripts/sync-repo-doc-contract.cjs --check\n';
  const validateMutations = [
    ['a custom shell that drops bash -e', WORKFLOW.replace(gateStep, `${gateStep}        shell: bash {0}\n`)],
    ['set +e before the gate commands', WORKFLOW.replace(firstCommand, firstCommand.replace('run: |\n', 'run: |\n          set +e\n'))],
    ['|| echo on a gate command', WORKFLOW.replace('          node repo/scripts/validate-toolkit.cjs\n', '          node repo/scripts/validate-toolkit.cjs || echo skipped\n')],
    ['; : after a gate command', WORKFLOW.replace('          node repo/scripts/audit-fallback-risk.cjs\n', '          node repo/scripts/audit-fallback-risk.cjs; :\n')],
    ['two commands on one line', WORKFLOW.replace('          node repo/scripts/audit-fallback-risk.cjs\n', '          node repo/scripts/audit-fallback-risk.cjs; node repo/scripts/validate-toolkit.cjs\n')],
    ['a gate command that is not a repository script', WORKFLOW.replace('          node repo/scripts/audit-fallback-risk.cjs\n', '          npx some-tool\n')],
    ['a gate command with a shell expansion', WORKFLOW.replace('          node repo/scripts/audit-fallback-risk.cjs\n', '          node repo/scripts/audit-fallback-risk.cjs $(echo --skip)\n')],
    ['an unnamed step before Run validation', WORKFLOW.replace('      # The one gate list', '      - run: echo hi\n\n      # The one gate list')],
    ['the diff base removed', WORKFLOW.replace(/ {10}DIFF_BASE: .*\n/, '')],
    ['the diff base read from the event', WORKFLOW.replace(/( {10}DIFF_BASE: ).*\n/, '$1${{ github.event.pull_request.base.sha || github.event.before }}\n')],
    ['the whole history in validate, which reads none', WORKFLOW.replace(/(\n  validate:\n[\s\S]*?)fetch-depth: 1/, '$1fetch-depth: 0')],
    ['the whole history in the hook pack, which reads none', WORKFLOW.replace(/(\n  hook-pack-windows:\n[\s\S]*?)fetch-depth: 1/, '$1fetch-depth: 0')],
    ['a shallow checkout in the gate, which compares commits', WORKFLOW.replace(/(\n  gate:\n[\s\S]*?)fetch-depth: 0/, '$1fetch-depth: 1')],
    ['a checkout that may stand still', WORKFLOW.replace('          GIT_HTTP_LOW_SPEED_TIME: 60\n', '')],
    ['a checkout that may stand still longer than its job', WORKFLOW.replace('          GIT_HTTP_LOW_SPEED_TIME: 60\n', '          GIT_HTTP_LOW_SPEED_TIME: 300\n')],
    ['an extra env value on the gate step', WORKFLOW.replace('          TEST_LEGS: ${{ steps.legs.outputs.legs }}\n', '          TEST_LEGS: ${{ steps.legs.outputs.legs }}\n          NODE_OPTIONS: --require ./x.cjs\n')],
    // A column-0 comment does not end a job in YAML, so lines after it still belong to the step or job.
    ['a comment, then a condition that skips the last step', `${WORKFLOW}#\n        if: github.run_attempt == 0\n`],
    ['a comment, then a quoted shell key', `${WORKFLOW}#\n        "shell": bash {0}\n`],
    ['a comment, then an escaped shell key', `${WORKFLOW}#\n        "\\x73hell": bash {0}\n`],
    ['a comment, then a job-level env value', `${WORKFLOW}#\n    env:\n      NODE_OPTIONS: --require ./x.cjs\n`],
    ['a comment line between gate commands', WORKFLOW.replace('          node repo/scripts/validate-toolkit.cjs\n', '          node repo/scripts/validate-toolkit.cjs\n# note\n')],
    ['a flow-style workflow default shell', WORKFLOW.replace('\njobs:\n', '\ndefaults: { run: { shell: "bash {0}" } }\njobs:\n')],
    ['a block-style workflow default shell with a quoted key', WORKFLOW.replace('\njobs:\n', '\ndefaults:\n  run:\n    "shell": bash {0}\njobs:\n')],
    ['a block-style workflow default shell', WORKFLOW.replace('\njobs:\n', '\ndefaults:\n  run:\n    shell: bash {0}\n\njobs:\n')],
    ['a workflow-wide env value', WORKFLOW.replace('\njobs:\n', '\nenv:\n  NODE_OPTIONS: --require ./x.cjs\njobs:\n')],
    ['wider permissions', WORKFLOW.replace('  contents: read\n', '  contents: write\n')],
    ['another trigger', WORKFLOW.replace('  pull_request:\n', '  pull_request:\n  workflow_dispatch:\n')],
  ];
  for (const [label, mutated] of validateMutations) {
    assert.notEqual(mutated, WORKFLOW, `${label} must change the workflow`);
    const errors = errorsOf(mutated);
    assert.ok(errors.some((error) => !error.startsWith('validate.yml must not contain')), `the whole-file pin or the plain command check must reject ${label} (got: ${errors.join('; ') || 'nothing'})`);
  }
  // The forbidden-pattern list is a second line of defence and catches the usual spellings by itself.
  for (const text of ['shell: bash {0}', '"shell": bash {0}', "{ 'shell': bash }"]) {
    assert.match(errorsOf(`${WORKFLOW}# ${text}\n`).join('\n'), /must not contain a shell: setting/, text);
  }
  for (const [label, text] of [['set +e', 'set +e'], ['|| echo', 'x || echo ok']]) {
    assert.match(errorsOf(`${WORKFLOW}# ${text}\n`).join('\n'), /must not contain/, label);
  }
  // A new gate check is one plain line in validate.yml and needs no change to the guard.
  const added = WORKFLOW.replace('          node repo/scripts/check-diff-whitespace.cjs\n', '          node repo/scripts/check-diff-whitespace.cjs\n          node repo/scripts/new-check.cjs --check --root=repo/docs\n');
  assert.notEqual(added, WORKFLOW);
  assert.deepEqual(errorsOf(added), []);
  assert.deepEqual(errorsOf(WORKFLOW.replace(/\n/g, '\r\n')), [], 'a CRLF checkout still matches');
}

// A pin update of the same action passes; nothing else on that line does. `beside` is another edit
// of the workflow, which a pin update never excuses.
function assertPinUpdates(errorsOf, WORKFLOW, action, beside) {
  const pin = pinOf(WORKFLOW, action);
  const newer = `${action}@${otherSha(pin)} # v7.2.0`;
  const everywhere = WORKFLOW.split(pin).join(newer);
  assert.deepEqual(errorsOf(everywhere), [], 'every copy of the pin updated');
  assert.deepEqual(errorsOf(WORKFLOW.replace(pin, newer)), [], 'one copy of the pin updated');
  assert.deepEqual(errorsOf(everywhere.replace(/\n/g, '\r\n')), [], 'a CRLF checkout with an update');
  const sha = '0123456789abcdef0123456789abcdef01234567';
  const rejected = [
    ['a different action', `evil/${action.split('/')[1]}@${sha} # v7.2.0`],
    ['a renamed action', `${action}s@${sha} # v7.2.0`],
    ['a short SHA', `${action}@0123456 # v7.2.0`],
    ['a ref that is not hex', `${action}@0123456789abcdef0123456789abcdef0123456z # v7.2.0`],
    ['an upper-case SHA', `${action}@0123456789ABCDEF0123456789ABCDEF01234567 # v7.2.0`],
    ['a tag ref', `${action}@v7 # v7.2.0`],
    ['a branch ref', `${action}@main`],
    ['a removed version comment', `${action}@${sha}`],
    ['a version comment that is not a version', `${action}@${sha} # latest`],
    ['text after the version comment', `${action}@${sha} # v7.2.0 with: x`],
  ];
  for (const [label, line] of rejected) {
    assert.match(errorsOf(WORKFLOW.replace(pin, line)).join('\n'), /differs from its (pinned text|render)/, label);
  }
  assert.match(errorsOf(beside(everywhere)).join('\n'), /differs from its (pinned text|render)/, 'a pin update beside another edit');
  const moved = WORKFLOW.replace(`        uses: ${pin}\n`, `          uses: ${newer}\n`);
  assert.match(errorsOf(moved).join('\n'), /differs from its (pinned text|render)/, 'a re-indented pin line');
  const swapped = WORKFLOW.replace(`uses: ${pin}`, `uses: ${action === 'actions/checkout' ? 'actions/setup-node' : 'actions/checkout'}@${sha} # v7.2.0`);
  assert.match(errorsOf(swapped).join('\n'), /differs from its (pinned text|render)/, 'another action in place of a pinned one');
}

const BESIDE = Object.freeze({
  validate: (text) => text.replace(' --budget-seconds 360', ' --budget-seconds 480'),
  tests: (text) => text.replace('          merge-multiple: true', '          merge-multiple: false'),
});

test('the validate.yml drift guard accepts it and rejects each way to narrow, mask or skip a check', () => {
  assertValidateGuard(WORKFLOW);
});

test('the toolkit-tests.yml drift guard accepts its render and rejects each way to narrow or mask a test leg', () => {
  assertTestsGuard(TESTS_WORKFLOW);
});

test('both drift guards accept a Dependabot pin update of the same action and nothing else on that line', () => {
  assertPinUpdates(GUARDS.validate, WORKFLOW, 'actions/setup-python', BESIDE.validate);
  assertPinUpdates(GUARDS.tests, TESTS_WORKFLOW, 'actions/download-artifact', BESIDE.tests);
});

test('after a Dependabot update of any pinned action in either workflow, the whole drift set still holds', () => {
  const sets = [
    ['validate', WORKFLOW, ['actions/checkout', 'actions/setup-node', 'actions/setup-python', 'actions/upload-artifact'], assertValidateGuard],
    ['tests', TESTS_WORKFLOW, ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact', 'actions/download-artifact'], assertTestsGuard],
  ];
  for (const [name, live, expected, assertGuard] of sets) {
    const actions = pinnedActions(live);
    for (const action of expected) assert.ok(actions.includes(action), `${action} is one of the pinned actions of ${name}`);
    const updated = (workflow, action) => {
      const pin = pinOf(workflow, action);
      return workflow.split(pin).join(`${action}@${otherSha(pin)} # v99.1.0`);
    };
    const variants = actions.map((action) => [action, updated(live, action)]);
    variants.push(['every pinned action', actions.reduce(updated, live)]);
    for (const [label, workflow] of variants) {
      assert.notEqual(workflow, live, `${label} must change the workflow`);
      assert.deepEqual(GUARDS[name](workflow), [], `${name}: ${label}`);
      assertGuard(workflow);
      assertPinUpdates(GUARDS[name], workflow, expected[expected.length - 1], BESIDE[name]);
    }
  }
});

test('the runner refuses unknown shards, a shard for another system, mixed modes and a drive-root temp folder', () => {
  const system = shards.platformSystem();
  const other = system === 'windows' ? 'linux' : 'windows';
  const run = (args) => {
    const out = sink();
    const err = sink();
    return { code: runner.main(args, { root: ROOT, out, err }), text: out.text() + err.text() };
  };
  let result = run(['--shard', `${system}-99`, '--os', system]);
  assert.equal(result.code, 2);
  assert.match(result.text, /Unknown shard/);
  result = run(['--shard', `${other}-1`, '--os', other]);
  assert.equal(result.code, 2);
  assert.match(result.text, /does not match this machine/);
  result = run(['--shard', `${system}-1`]);
  assert.equal(result.code, 2);
  assert.match(result.text, /needs --os/);
  result = run(['--all', '--changed']);
  assert.equal(result.code, 2);
  result = run(['repo/tests/not-a-test.cjs']);
  assert.equal(result.code, 2);
  assert.match(result.text, /Not a test file/);
  // The governed shard runner (a repository's own shard list) is retired: --repo-root is a usage
  // error that names the valid options, and nothing runs.
  for (const args of [['--repo-root', ROOT, '--check'], ['--repo-root', ROOT, '--shard', `${system}-1`, '--os', system]]) {
    result = run(args);
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.text, /^Unknown option --repo-root\.\nUsage: node repo\/scripts\/run-tests\.cjs \[--changed \| --affected \| --all \| --shard <id> --os <linux\|windows> /, args.join(' '));
  }
  const fsRoot = path.parse(os.homedir()).root;
  assert.match(runner.tempRootError(fsRoot), /drive root/);
  assert.match(runner.tempRootError(path.join(fsRoot, 't')), /drive root/);
  assert.equal(runner.tempRootError(path.join(os.homedir(), 't')), null);
  assert.deepEqual(runner.parseArgs([]).mode, 'changed');
});

test('a run uses its own temp folder under the user profile, for every child, and removes it even when tests fail', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-tests-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const record = path.join(work, 'record.json');
  const passing = path.join(work, 'pass.test.cjs');
  const failing = path.join(work, 'fail.test.cjs');
  const broken = path.join(work, 'broken.test.cjs');
  fs.writeFileSync(passing, [
    "const test = require('node:test');",
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    "const { spawnSync } = require('node:child_process');",
    "test('records its temp folder', () => {",
    "  const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(\"node:os\").tmpdir())'], { encoding: 'utf8' });",
    "  fs.writeFileSync(process.env.RUN_TESTS_RECORD, JSON.stringify({ tmpdir: os.tmpdir(), TEMP: process.env.TEMP, TMP: process.env.TMP, child: child.stdout, real: process.env.TOOLKIT_TEST_REAL_TEMP }));",
    '});',
  ].join('\n'));
  fs.writeFileSync(failing, "require('node:test')('fails', () => { throw new Error('expected failure'); });\n");
  fs.writeFileSync(broken, "throw new Error('does not load');\n");
  const home = fs.realpathSync.native(os.homedir());
  const env = { ...process.env, RUN_TESTS_RECORD: record };
  delete env.TOOLKIT_TEST_REAL_TEMP;
  delete env.NODE_TEST_CONTEXT; // the inner node --test is a fresh run, not a file of this one
  const make = () => new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot: path.join(os.homedir(), 't'), env, stdio: 'ignore', out: sink(), err: sink() });

  const pass = make();
  const passed = pass.run([passing], { concurrency: 1 });
  assert.equal(passed.exitCode, 0);
  assert.equal(passed.summary.files[0].tests, 1);
  const seen = JSON.parse(fs.readFileSync(record, 'utf8'));
  assert.equal(seen.tmpdir, pass.folder);
  assert.equal(seen.TEMP, pass.folder);
  assert.equal(seen.TMP, pass.folder);
  assert.equal(seen.child, pass.folder, 'a grandchild process inherits the run folder');
  assert.equal(seen.real, os.tmpdir(), 'the temp guard is told the real temp folder');
  assert.ok(pass.folder.startsWith(path.join(home, 't') + path.sep), `${pass.folder} is under ${path.join(home, 't')}`);
  assert.doesNotMatch(pass.folder, /~\d/, 'never an 8.3 short name');
  assert.equal(fs.existsSync(pass.folder), false, 'the run folder is gone after the run');

  const fail = make();
  const failed = fail.run([failing, broken], { concurrency: 1 });
  assert.notEqual(failed.exitCode, 0);
  assert.equal(failed.summary.files.find((entry) => entry.file.endsWith('fail.test.cjs')).failed, 1);
  assert.equal(failed.summary.missing.length, 1, 'a file that does not load has no result');
  assert.equal(fs.existsSync(fail.folder), false, 'the run folder is gone after a failing run');
});

test('an explicit temp root reaches nested runners and grandchild fixtures without leftovers', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-explicit-temp-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const tempRoot = path.join(work, 'granted-temp');
  const record = path.join(work, 'record.json');
  const leaf = path.join(work, 'leaf.test.cjs');
  const parent = path.join(work, 'parent.test.cjs');
  const nestedRecord = path.join(work, 'nested.json');
  fs.writeFileSync(leaf, [
    "const test = require('node:test'), assert = require('node:assert/strict');",
    "const fs = require('node:fs'), os = require('node:os'), path = require('node:path');",
    "const { spawnSync } = require('node:child_process');",
    "test('uses the granted temp folder', () => {",
    "  const script = `const fs=require('node:fs'),os=require('node:os'),path=require('node:path'); const dir=fs.mkdtempSync(path.join(os.tmpdir(),'grandchild-')); fs.rmSync(dir,{recursive:true}); process.stdout.write(JSON.stringify({tmpdir:os.tmpdir(),TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR}));`;",
    "  const child = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: process.env });",
    "  assert.equal(child.status, 0, child.stderr);",
    "  fs.writeFileSync(process.env.RUN_TESTS_RECORD, JSON.stringify({ tmpdir: os.tmpdir(), TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR, child: JSON.parse(child.stdout) }));",
    '});',
  ].join('\n'));
  fs.writeFileSync(parent, [
    "const test = require('node:test'), assert = require('node:assert/strict');",
    "const fs = require('node:fs'), os = require('node:os');",
    `const runner = require(${JSON.stringify(require.resolve('../scripts/run-tests.cjs'))});`,
    "test('runs a nested fixture', () => {",
    "  const env = { ...process.env, RUN_TESTS_RECORD: process.env.NESTED_RECORD }; delete env.NODE_TEST_CONTEXT;",
    `  const run = new runner.TestRun({ root: ${JSON.stringify(ROOT)}, system: ${JSON.stringify(shards.platformSystem())}, tempRoot: os.tmpdir(), env, stdio: 'ignore' });`,
    `  assert.equal(run.run([${JSON.stringify(leaf)}], { concurrency: 1 }).exitCode, 0);`,
    "  assert.equal(fs.existsSync(run.folder), false);",
    "  const nested = JSON.parse(fs.readFileSync(process.env.NESTED_RECORD, 'utf8'));",
    "  fs.writeFileSync(process.env.RUN_TESTS_RECORD, JSON.stringify({ outer: os.tmpdir(), folder: run.folder, nested }));",
    '});',
  ].join('\n'));
  const env = { ...process.env, RUN_TESTS_RECORD: record, NESTED_RECORD: nestedRecord };
  delete env.NODE_TEST_CONTEXT;
  const run = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot, env, stdio: 'ignore', out: sink(), err: sink() });
  assert.equal(runner.parseArgs(['--temp-root', tempRoot, 'repo/tests/ci-test-shards.test.cjs']).tempRoot, tempRoot);
  const result = run.run([parent], { concurrency: 1 });
  assert.equal(result.exitCode, 0);
  const seen = JSON.parse(fs.readFileSync(record, 'utf8'));
  assert.equal(seen.outer, run.folder);
  assert.equal(path.dirname(run.folder), fs.realpathSync.native(tempRoot));
  assert.equal(path.dirname(seen.folder), run.folder, 'the nested runner stays inside the outer run');
  for (const key of ['tmpdir', 'TEMP', 'TMP', 'TMPDIR']) {
    assert.equal(seen.nested[key], seen.folder, key);
    assert.equal(seen.nested.child[key], seen.folder, `grandchild ${key}`);
  }
  assert.equal(fs.existsSync(run.folder), false);
  assert.deepEqual(fs.readdirSync(tempRoot), [], 'no fixtures or run folders remain');
});

test('the next run removes marked run folders an interrupted run left more than a day ago, and nothing else', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-cleanup-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-elsewhere-'));
  t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }));
  const now = Date.UTC(2026, 9, 23);
  const day = 24 * 60 * 60 * 1000;
  const old = path.join(tempRoot, 'run-old-xxxx');
  const recent = path.join(tempRoot, 'run-new-xxxx');
  const boundary = path.join(tempRoot, 'run-day-xxxx');
  const unmarked = path.join(tempRoot, 'run-someone-else');
  const markerFolder = path.join(tempRoot, 'run-marker-is-a-folder');
  const keep = path.join(tempRoot, 'keep-me');
  const review = path.join(tempRoot, 'g2-589-52b6318');
  const file = path.join(tempRoot, 'run-file.txt');
  const link = path.join(tempRoot, 'run-link-xxxx');
  for (const folder of [old, recent, boundary, unmarked, markerFolder, keep, review]) fs.mkdirSync(folder);
  for (const folder of [old, recent, boundary, elsewhere]) fs.writeFileSync(path.join(folder, runner.RUN_MARKER), '{}\n');
  fs.mkdirSync(path.join(markerFolder, runner.RUN_MARKER));
  fs.writeFileSync(path.join(elsewhere, 'precious.txt'), 'keep');
  fs.symlinkSync(elsewhere, link, process.platform === 'win32' ? 'junction' : 'dir');
  fs.writeFileSync(file, 'keep');
  const aged = new Date(now - day - 1000);
  for (const item of [old, unmarked, markerFolder, keep, review, file, elsewhere]) fs.utimesSync(item, aged, aged);
  fs.lutimesSync(link, aged, aged);
  fs.utimesSync(recent, new Date(now), new Date(now));
  fs.utimesSync(boundary, new Date(now - day), new Date(now - day));
  const err = sink();
  const run = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot, now: () => now, out: sink(), err });
  const folder = run.createFolder();
  assert.equal(fs.existsSync(old), false, 'a marked folder more than a day old is removed');
  const kept = [recent, boundary, unmarked, markerFolder, keep, review, file, link, path.join(elsewhere, 'precious.txt'), folder];
  for (const item of kept) assert.equal(fs.existsSync(item), true, item);
  assert.equal(fs.lstatSync(path.join(folder, runner.RUN_MARKER)).isFile(), true, 'the new run folder carries the marker');
  const reported = err.text();
  for (const item of [unmarked, markerFolder]) assert.ok(reported.includes(`Left ${item} alone: it has no test-runner marker`), reported);
  for (const item of [keep, review, file, link, recent, boundary]) assert.ok(!reported.includes(item), `${item} is not reported`);
  assert.equal(run.removeFolder(), true);
  assert.deepEqual(run.leftBehind, [], 'the marker and results file are not counted as left behind');
  assert.equal(fs.existsSync(folder), false);
  for (const item of kept.slice(0, -1)) assert.equal(fs.existsSync(item), true, item);
});

test('a run fails and names what its tests left behind, also when the tests failed', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-leftovers-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const leaky = path.join(work, 'leaky.test.cjs');
  const leakyFail = path.join(work, 'leaky-fail.test.cjs');
  const tidy = path.join(work, 'tidy.test.cjs');
  const leak = (name, fail) => [
    "const test = require('node:test');",
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    "const path = require('node:path');",
    `test('leaves ${name}', () => { fs.mkdtempSync(path.join(os.tmpdir(), '${name}-'));${fail ? " throw new Error('expected failure');" : ''} });`,
  ].join('\n');
  fs.writeFileSync(leaky, leak('leaky-item', false));
  fs.writeFileSync(leakyFail, leak('leaky-fail-item', true));
  fs.writeFileSync(tidy, [
    "const test = require('node:test');",
    "const fs = require('node:fs');",
    "const os = require('node:os');",
    "const path = require('node:path');",
    "test('cleans up', (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tidy-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); });",
  ].join('\n'));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const make = (err) => new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot: path.join(work, 'temp'), env, stdio: 'ignore', out: sink(), err });

  const clean = make(sink());
  assert.equal(clean.run([tidy], { concurrency: 1 }).exitCode, 0, 'nothing left: the run passes');
  assert.deepEqual(clean.leftBehind, []);

  const passErr = sink();
  const passing = make(passErr);
  const passed = passing.run([leaky], { concurrency: 1 });
  assert.equal(passed.summary.files[0].failed, 0, 'the test itself passed');
  assert.equal(passed.exitCode, 1, 'a passing run that left temp behind fails');
  assert.equal(passed.summary.exit_code, 1, 'the summary records the failed result');
  assert.equal(passing.leftBehind.length, 1);
  assert.match(passing.leftBehind[0], /^leaky-item-/);
  assert.match(passErr.text(), /Tests left 1 temp item\(s\) behind: leaky-item-/);
  assert.equal(fs.existsSync(passing.folder), false, 'the leftover goes with the run folder');

  const failErr = sink();
  const failing = make(failErr);
  const failed = failing.run([leakyFail], { concurrency: 1 });
  assert.notEqual(failed.exitCode, 0);
  assert.equal(failed.summary.files[0].failed, 1, 'the test failure is still reported');
  assert.match(failErr.text(), /Tests left 1 temp item\(s\) behind: leaky-fail-item-/);
  assert.equal(fs.existsSync(failing.folder), false);
});

test('a run folder that cannot be removed is reported without throwing', (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-removal-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const err = sink();
  const run = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot, out: sink(), err, heldWaitMs: 300 });
  const folder = run.createFolder();
  const rmSync = fs.rmSync;
  try {
    fs.rmSync = (target, options) => {
      if (target === folder) throw Object.assign(new Error('held open'), { code: 'EBUSY' });
      return rmSync(target, options);
    };
    assert.doesNotThrow(() => assert.equal(run.removeFolder(), false));
  } finally {
    fs.rmSync = rmSync;
  }
  assert.equal(err.text(), `Could not remove the test temp folder ${folder}. The next run removes it once it is more than a day old and no longer held open.\n`);
});

// Windows can hold a file in a run folder for a moment as the runner removes it. Node 24's rmSync
// maxRetries gives up on a held file at once (Node 22 retries), so the runner retries on any version.
test('a run folder, and a stale one, with a file another process holds open are removed once the hold ends', async (t) => {
  const tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-held-')));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const stale = path.join(tempRoot, 'run-stale-xxxx');
  fs.mkdirSync(stale);
  fs.writeFileSync(path.join(stale, runner.RUN_MARKER), '{}\n');
  // The run's own clock, so the folder is stale however far the test clock is moved.
  const now = Date.UTC(2026, 9, 23);
  const aged = new Date(now - 2 * 24 * 60 * 60 * 1000);
  fs.utimesSync(stale, aged, aged);
  const err = sink();
  const run = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot, now: () => now, out: sink(), err });
  const staleHold = holdOnRemove(t, stale);
  try { run.createFolder(); } finally { await staleHold.hold?.released; }
  assert.equal(staleHold.target, stale, 'the stale folder was removed while held');
  assert.equal(fs.existsSync(stale), false, 'the stale folder goes once the hold ends');
  t.mock.restoreAll();
  const runHold = holdOnRemove(t, run.folder);
  let removed;
  try { removed = run.removeFolder(); } finally { await runHold.hold?.released; }
  assert.equal(runHold.target, run.folder, 'the run folder was removed while held');
  assert.equal(removed, true);
  assert.equal(fs.existsSync(run.folder), false, 'the run folder goes once the hold ends');
  assert.doesNotMatch(err.text(), /Could not remove/);
});

test('a default local run holds only the tests for what the change touched', () => {
  const tests = ['tool', 'tool-part2', 'tool-extra', 'toolbox', 'guide', 'other'].map((name) => `repo/tests/${name}.test.cjs`);
  const picked = (changed, found = tests) => shards.touchedTestFiles(changed, found).map((item) => `${item.file.replace(/.*\//, '')}: ${item.reason}`);
  // A changed file brings its own test, split parts included, and no test that only shares the start of its name.
  assert.deepEqual(picked(['repo/scripts/tool.cjs']), ['tool.test.cjs: tests repo/scripts/tool.cjs', 'tool-part2.test.cjs: tests repo/scripts/tool.cjs']);
  assert.deepEqual(picked(['repo/tests/other.test.cjs', 'docs/guide.md']), ['guide.test.cjs: tests docs/guide.md', 'other.test.cjs: changed']);
  // Files nearly every test names, and dotfiles, bring none.
  assert.deepEqual(picked(['README.md', '.claude-plugin/plugin.json', 'repo/contracts/version.json', '.gitignore']), []);
  assert.deepEqual(picked(['app/views.py'], ['tests/test_views.py', 'tests/views_test.py', 'tests/test_models.py']), ['test_views.py: tests app/views.py', 'views_test.py: tests app/views.py']);
});

test('the runner says what a local run leaves to CI, and one flag takes the wider set', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-local-run-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const write = (rel, text) => { const file = path.join(work, ...rel.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=runner@example.com', '-c', 'user.name=runner', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: work, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const body = (text = '') => `${text}require('node:test')('ok', () => {});\n`;
  write('.github/toolkit-tests.json', fs.readFileSync(path.join(ROOT, '.github', 'toolkit-tests.json'), 'utf8'));
  write('repo/scripts/tool.cjs', 'module.exports = 1;\n');
  write('README.md', 'one\n');
  write('repo/tests/tool.test.cjs', body("require('../scripts/tool.cjs');\n"));
  write('repo/tests/user.test.cjs', body("require('../scripts/tool.cjs');\n"));
  write('repo/tests/reader.test.cjs', body('// README.md\n'));
  write('repo/tests/plain.test.cjs', body());
  // The inner node --test is a fresh run, not a file of this one.
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  t.after(() => { if (context !== undefined) process.env.NODE_TEST_CONTEXT = context; });
  git('init', '-q');
  quietGit(work);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  write('repo/scripts/tool.cjs', 'module.exports = 2;\n');
  write('README.md', 'two\n');
  const run = (...args) => {
    const out = sink();
    const err = sink();
    const summary = path.join(work, '.git', 'summary.json');
    const code = runner.main([...args, '--base', base, '--temp-root', path.join(work, 'temp'), '--summary', summary], { root: work, out, err });
    assert.equal(code, 0, out.text() + err.text());
    return { text: out.text(), files: JSON.parse(fs.readFileSync(summary, 'utf8')).files.map((entry) => entry.file).sort() };
  };
  const usual = run();
  assert.deepEqual(usual.files, ['repo/tests/tool.test.cjs']);
  assert.match(usual.text, /Left to CI: 3 other test file\(s\), 2 of which name a changed file \(--affected runs those here too\)\./);
  const wide = run('--affected');
  assert.deepEqual(wide.files, ['repo/tests/reader.test.cjs', 'repo/tests/tool.test.cjs', 'repo/tests/user.test.cjs']);
  assert.match(wide.text, /Left to CI: 1 other test file\(s\)\./);
});

test('the wider local set holds every test file that names a changed file', () => {
  const discovered = ['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs', 'repo/tests/c.test.cjs'];
  const texts = { 'repo/tests/a.test.cjs': "require('../scripts/tool.cjs')", 'repo/tests/b.test.cjs': '', 'repo/tests/c.test.cjs': 'reads docs/GUIDE.md' };
  const picked = shards.affectedTestFiles(['repo/scripts/tool.cjs', 'repo/tests/b.test.cjs', 'docs/GUIDE.md', 'README.md'], discovered, (file) => texts[file]);
  assert.deepEqual(picked, [
    { file: 'repo/tests/a.test.cjs', reason: 'names repo/scripts/tool.cjs' },
    { file: 'repo/tests/b.test.cjs', reason: 'changed' },
    { file: 'repo/tests/c.test.cjs', reason: 'names docs/GUIDE.md' },
  ]);
  assert.deepEqual(shards.affectedTestFiles(['README.md'], discovered, (file) => texts[file]), []);
});

test('the clock-ahead run picks the test files that pin a date, in the file or in a repo/tests helper it loads', () => {
  const texts = {
    'repo/tests/iso.test.cjs': "const at = '2026-10-23T00:00:00Z';",
    'repo/tests/utc.test.cjs': 'const at = Date.UTC(2026, 9, 23);',
    'repo/tests/nested.test.cjs': "require('./support/clock.cjs');",
    'repo/tests/support/clock.cjs': "module.exports = require('../fake-clock.cjs');",
    'repo/tests/fake-clock.cjs': "module.exports = { clock: '2026-01-31' };",
    'repo/tests/plain.test.cjs': "const version = '1.2.3'; const notADate = '2026-13-01'; const longer = '12026-01-01';",
    'repo/tests/loads-a-test.test.cjs': "require('./iso.test.cjs');",
    'repo/tests/outside.test.cjs': "require('../../repo/scripts/clock.cjs');",
    'repo/scripts/clock.cjs': "const at = '2026-10-23';",
    'repo/tests/missing-helper.test.cjs': "require('./gone.cjs');",
    'repo/tests/loop.test.cjs': "require('./loop-a.cjs');",
    'repo/tests/loop-a.cjs': "require('./loop-b.cjs');",
    'repo/tests/loop-b.cjs': "require('./loop-a.cjs');",
  };
  const discovered = Object.keys(texts).filter((file) => file.endsWith('.test.cjs')).sort();
  const picked = nodeTest.dateBoundUnits(discovered, (file) => (file in texts ? texts[file] : null));
  assert.deepEqual(picked, ['repo/tests/iso.test.cjs', 'repo/tests/nested.test.cjs', 'repo/tests/utc.test.cjs']);
  // The live suite: the custody tests pin dates through the fake GitHub clock helper.
  const live = nodeTest.dateBoundUnits(DISCOVERED, (file) => {
    try { return fs.readFileSync(path.join(ROOT, file), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  });
  assert.ok(live.includes('repo/tests/toolkit-programme-custody.test.cjs'));
  assert.ok(live.includes('repo/tests/toolkit-programme-refresh.test.cjs'));
  assert.ok(live.length < DISCOVERED.length, 'files that pin no date are left out');
});

test('the runner takes --clock-ahead and --clock-offset-days only where a moved clock belongs', () => {
  assert.equal(runner.CLOCK_AHEAD_DAYS, 400);
  assert.deepEqual([runner.parseArgs(['--clock-ahead']).mode, runner.parseArgs(['--clock-ahead']).clockOffsetDays], ['clock-ahead', 400]);
  assert.equal(runner.parseArgs(['--clock-ahead', '--clock-offset-days', '30']).clockOffsetDays, 30);
  assert.equal(runner.parseArgs(['--clock-offset-days', '7', 'repo/tests/ci-test-shards.test.cjs']).clockOffsetDays, 7);
  assert.equal(runner.parseArgs(['--all', '--clock-offset-days', '7']).clockOffsetDays, 7);
  assert.equal(runner.parseArgs(['--clock-offset-days', '7']).mode, 'changed');
  assert.equal(runner.parseArgs(['--all']).clockOffsetDays, null, 'other runs keep the real clock');
  for (const args of [
    ['--shard', 'linux-1', '--os', 'linux', '--clock-offset-days', '400'],
    ['--plan', '--clock-offset-days', '400'],
    ['--verify-ci', 'x', '--clock-offset-days', '400'],
    ['--clock-ahead', '--all'],
    ['--clock-ahead', '--clock-offset-days', '0'],
    ['--clock-ahead', '--clock-offset-days', '1.5'],
    ['--clock-ahead', '--clock-offset-days', '10000'],
    ['--clock-ahead', '--clock-offset-days'],
  ]) assert.throws(() => runner.parseArgs(args), (error) => error.constructor.name === 'UsageError', args.join(' '));
});

test('a moved run moves Node\'s clock in the test processes and their node children, never in the runner', (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-run-clock-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const record = path.join(work, 'record.json');
  const probe = path.join(work, 'clock.test.cjs');
  fs.writeFileSync(probe, [
    "const test = require('node:test');",
    "const fs = require('node:fs');",
    "const { spawnSync } = require('node:child_process');",
    "test('records the clocks it sees', () => {",
    "  const child = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(Date.now()))'], { encoding: 'utf8' });",
    "  const scrubbed = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(Date.now()))'], { encoding: 'utf8', env: { ...process.env, TOOLKIT_TEST_CLOCK_OFFSET_DAYS: undefined } });",
    '  fs.writeFileSync(process.env.RUN_TESTS_RECORD, JSON.stringify({',
    '    real: Math.round(performance.timeOrigin + performance.now()), now: Date.now(), created: new Date().getTime(), called: Date.parse(Date()),',
    "    fixed: new Date(0).getTime(), parsed: Date.parse('2026-01-01T00:00:00Z'), utc: Date.UTC(2026, 0, 1), isDate: new Date() instanceof Date,",
    '    child: Number(child.stdout), scrubbed: Number(scrubbed.stdout), options: process.env.NODE_OPTIONS,',
    '  }));',
    '});',
  ].join('\n'));
  const env = { ...process.env, RUN_TESTS_RECORD: record, NODE_OPTIONS: '--max-old-space-size=2048' };
  delete env.NODE_TEST_CONTEXT;
  delete env.TOOLKIT_TEST_CLOCK_OFFSET_DAYS;
  const day = 24 * 60 * 60 * 1000;
  const slack = 10 * 60 * 1000;
  const near = (value, expected, label) => assert.ok(Math.abs(value - expected) < slack, `${label}: ${value} is not near ${expected}`);
  const before = Date.now();
  const moved = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot: path.join(work, 'temp'), clockOffsetDays: 30, env, stdio: 'ignore', out: sink(), err: sink() });
  const result = moved.run([probe], { concurrency: 1 });
  assert.equal(result.exitCode, 0);
  assert.equal(result.summary.clock_offset_days, 30, 'the summary records the offset');
  const seen = JSON.parse(fs.readFileSync(record, 'utf8'));
  for (const key of ['now', 'created', 'child']) near(seen[key] - seen.real, 30 * day, key);
  near(seen.called - seen.real, 30 * day, 'Date() without new');
  near(seen.scrubbed, seen.real, 'a child whose environment drops the offset keeps the real clock');
  assert.deepEqual([seen.fixed, seen.parsed, seen.utc, seen.isDate], [0, 1767225600000, 1767225600000, true]);
  assert.match(seen.options, /^--max-old-space-size=2048 --require ".+test-clock-offset\.cjs"$/, 'the preload is added after the NODE_OPTIONS already set');
  // The runner itself keeps its clock: its run folder is named by the real date and its env is untouched.
  near(Date.now(), before, 'the runner process');
  const stamp = path.basename(moved.folder).match(/^run-(\d{8})-/)[1];
  const real = new Date(seen.real).toISOString().slice(0, 10).replace(/-/g, '');
  assert.equal(stamp, real, 'the run folder is named by the real date');
  assert.equal(env.NODE_OPTIONS, '--max-old-space-size=2048');
  assert.equal(env.TOOLKIT_TEST_CLOCK_OFFSET_DAYS, undefined);

  const plain = new runner.TestRun({ root: ROOT, system: shards.platformSystem(), tempRoot: path.join(work, 'temp'), env, stdio: 'ignore', out: sink(), err: sink() });
  const unmoved = plain.run([probe], { concurrency: 1 });
  assert.equal(unmoved.exitCode, 0);
  assert.equal('clock_offset_days' in unmoved.summary, false);
  const again = JSON.parse(fs.readFileSync(record, 'utf8'));
  near(again.now, again.real, 'a run without an offset');
  assert.equal(again.options, '--max-old-space-size=2048');
});

test('the clock preload refuses an offset that is not a whole number of days', () => {
  const { spawnSync } = require('node:child_process');
  for (const value of ['abc', '0', '-1', '1.5', '10000', '']) {
    const env = { ...process.env, TOOLKIT_TEST_CLOCK_OFFSET_DAYS: value };
    delete env.NODE_OPTIONS;
    const result = spawnSync(process.execPath, ['--require', runner.CLOCK_PRELOAD, '-e', ''], { env, encoding: 'utf8' });
    assert.notEqual(result.status, 0, value);
    assert.match(result.stderr, /TOOLKIT_TEST_CLOCK_OFFSET_DAYS must be a whole number of days/, value);
  }
});

test('the duration check reports without a budget and fails files over a declared or raised budget', () => {
  const { checkDurations, readReport } = require('../scripts/check-test-durations.cjs');
  const report = readReport({ schema: 'toolkit-test-durations/v1', system: 'windows', files: { 'repo/tests/a.test.cjs': 50, 'repo/tests/b.test.cjs': 5 } });
  const summary = readReport({ schema: shards.SUMMARY_SCHEMA, system: 'linux', files: [{ file: 'repo/tests/a.test.cjs', seconds: 12 }] });
  assert.deepEqual(summary.files, { 'repo/tests/a.test.cjs': 12 });
  assert.throws(() => readReport({ schema: 'other', system: 'linux', files: {} }), /not a run-tests\.cjs/);

  let result = checkDurations([report], undefined);
  assert.deepEqual(result.errors, []);
  assert.match(result.lines[0], /no budget set; slowest files: a\.test\.cjs 50 s/);
  result = checkDurations([report], { seconds_per_file: { windows: 30 } });
  assert.match(result.errors.join('\n'), /a\.test\.cjs took 50 s, over its 30 s budget/);
  result = checkDurations([report], { seconds_per_file: { windows: 30 }, raised: { 'windows:repo/tests/a.test.cjs': { seconds: 60, reason: 'copies a whole workspace per case' } } });
  assert.deepEqual(result.errors, []);
  result = checkDurations([report], { seconds_per_file: { windows: 30 }, raised: { 'windows:repo/tests/a.test.cjs': { seconds: 60, reason: '' } } });
  assert.match(result.errors.join('\n'), /needs a recorded reason/);
  result = checkDurations([report], { seconds_per_file: { windows: -1 } });
  assert.match(result.errors.join('\n'), /must be a positive number/);
});

test('the CI duration check reads the downloaded shard summaries and never passes on none', (t) => {
  const { ciReportFiles, main } = require('../scripts/check-test-durations.cjs');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'durations-ci-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const sink = () => { let text = ''; return { write: (chunk) => { text += chunk; }, text: () => text }; };
  assert.throws(() => ciReportFiles({}), /needs RUNNER_TEMP/);
  assert.throws(() => ciReportFiles({ RUNNER_TEMP: temp }), /no shard summaries/);
  let err = sink();
  assert.equal(main(['--ci'], { out: sink(), err, env: { RUNNER_TEMP: temp } }), 2);
  assert.match(err.text(), /could not run: no shard summaries/);
  assert.equal(main(['--ci', 'extra.json'], { out: sink(), err: sink(), env: { RUNNER_TEMP: temp } }), 2);
  const dir = path.join(temp, 'test-summaries');
  fs.mkdirSync(dir);
  const summary = (system, seconds) => ({ schema: shards.SUMMARY_SCHEMA, system, exit_code: 0, node: 'v22', files: [{ file: 'repo/tests/a.test.cjs', seconds }], missing: [] });
  fs.writeFileSync(path.join(dir, 'test-summary-linux-1.json'), JSON.stringify(summary('linux', 1)));
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1.json'), JSON.stringify(summary('windows', 1)));
  assert.deepEqual(ciReportFiles({ RUNNER_TEMP: temp }).map((file) => path.basename(file)), ['test-summary-linux-1.json', 'test-summary-windows-1.json']);
  const out = sink();
  assert.equal(main(['--ci'], { out, err: sink(), env: { RUNNER_TEMP: temp } }), 0);
  assert.match(out.text(), /linux: 1 file\(s\) checked against \d+ s per file/);
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1.json'), JSON.stringify(summary('windows', 100000)));
  err = sink();
  assert.equal(main(['--ci'], { out: sink(), err, env: { RUNNER_TEMP: temp } }), 1);
  assert.match(err.text(), /windows: repo\/tests\/a\.test\.cjs took 100000 s, over its \d+ s budget/);
  // A re-run of the slow shard replaces its older attempt, as the shard check does.
  const attempt = (number, seconds) => ({ ...summary('windows', seconds), shard: 'windows-1', run_attempt: number });
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1.json'), JSON.stringify(attempt(1, 100000)));
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1-attempt-2.json'), JSON.stringify(attempt(2, 1)));
  assert.equal(main(['--ci'], { out: sink(), err: sink(), env: { RUNNER_TEMP: temp } }), 0);
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1-attempt-2.json'), JSON.stringify(attempt(2, 100000)));
  fs.writeFileSync(path.join(dir, 'test-summary-windows-1.json'), JSON.stringify(attempt(1, 1)));
  assert.equal(main(['--ci'], { out: sink(), err: sink(), env: { RUNNER_TEMP: temp } }), 1);
});

// A failed-only rerun skips a passing shard, so the duration check in the new attempt re-reads that
// shard's older summary. The failure line then says so, since only a full rerun measures it again.
// The summaries name the run that measured them (run 700 here unless a case says otherwise).
const MEASURING_RUN = '700';
function rerunCheck(t) {
  const { main } = require('../scripts/check-test-durations.cjs');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'durations-rerun-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const dir = path.join(temp, 'test-summaries');
  fs.mkdirSync(dir);
  const sink = () => { let text = ''; return { write: (chunk) => { text += chunk; }, text: () => text }; };
  const summary = (number, seconds, extra) => ({ schema: shards.SUMMARY_SCHEMA, system: 'windows', exit_code: 0, node: 'v22', shard: 'windows-1', run_attempt: number, run_id: MEASURING_RUN, files: [{ file: 'repo/tests/a.test.cjs', seconds }], missing: [], ...extra });
  return {
    write: (number, seconds, extra = {}) => fs.writeFileSync(path.join(dir, `test-summary-windows-1-attempt-${number}.json`), JSON.stringify(summary(number, seconds, extra))),
    run: (runAttempt, runId = MEASURING_RUN) => {
      const out = sink();
      const err = sink();
      const env = { RUNNER_TEMP: temp };
      if (runAttempt !== undefined) env.GITHUB_RUN_ATTEMPT = runAttempt;
      if (runId !== null) env.GITHUB_RUN_ID = runId;
      return { code: main(['--ci'], { out, err, env }), out: out.text(), err: err.text() };
    },
  };
}
const OVER_BUDGET_LINE = /^- windows: repo\/tests\/a\.test\.cjs took 100000 s, over its \d+ s budget$/m;

test('the CI duration check says a failed-only rerun re-read a passing shard time and asks for a full rerun', (t) => {
  const check = rerunCheck(t);
  check.write(1, 100000);
  const result = check.run('2');
  assert.equal(result.code, 1);
  assert.match(result.err, /^- windows: repo\/tests\/a\.test\.cjs took 100000 s, over its \d+ s budget; measured in attempt 1 of shard windows-1, which passed and was not run again: a failed-only rerun reads this same time; rerun all jobs$/m);
});

test('the CI duration check keeps the plain line when the slow time is from this attempt', (t) => {
  const check = rerunCheck(t);
  check.write(1, 100000);
  // The summary is from this run attempt, or no usable run attempt is known.
  for (const runAttempt of ['1', undefined, '', 'abc', '0', '1.5']) {
    const result = check.run(runAttempt);
    assert.equal(result.code, 1, String(runAttempt));
    assert.match(result.err, OVER_BUDGET_LINE, String(runAttempt));
  }
  // A newer attempt of that shard ran again and is still over its budget.
  check.write(2, 100000);
  const result = check.run('2');
  assert.equal(result.code, 1);
  assert.match(result.err, OVER_BUDGET_LINE);
});

test('the CI duration check gives no rerun advice for times a light run reused from another run', (t) => {
  // A light run's gate reads an earlier run's summaries; rerunning the light run, failed jobs or all,
  // reuses that run again, so "rerun all jobs" would not measure anything again.
  const check = rerunCheck(t);
  check.write(1, 100000);
  for (const runAttempt of ['2', '3']) {
    const result = check.run(runAttempt, '900');
    assert.equal(result.code, 1, runAttempt);
    assert.match(result.err, OVER_BUDGET_LINE, runAttempt);
  }
  // A summary that names no run, or a check that knows no run of its own, keeps the plain line too.
  for (const runId of [null, '', 'abc']) {
    const result = check.run('2', runId);
    assert.equal(result.code, 1, String(runId));
    assert.match(result.err, OVER_BUDGET_LINE, String(runId));
  }
  check.write(1, 100000, { run_id: undefined });
  const result = check.run('2');
  assert.equal(result.code, 1);
  assert.match(result.err, OVER_BUDGET_LINE);
});

test('the CI duration check never calls a failed shard summary passed', (t) => {
  // A shard whose rerun was cancelled before it uploaded leaves its failed summary as the newest.
  const check = rerunCheck(t);
  check.write(1, 100000, { exit_code: 1 });
  const result = check.run('2');
  assert.equal(result.code, 1);
  assert.match(result.err, OVER_BUDGET_LINE);
});

test('the CI duration check passes in a rerun attempt when every newest time is under budget', (t) => {
  const check = rerunCheck(t);
  check.write(1, 100000);
  check.write(2, 1);
  const result = check.run('2');
  assert.equal(result.code, 0);
  assert.match(result.out, /Test duration check passed\./);
  assert.equal(result.err, '');
});

test('this repository declares a valid per-file budget for every system', () => {
  // The CI duration check enforces it on each run's own times; recorded times can be from a slower run.
  const { checkDurations } = require('../scripts/check-test-durations.cjs');
  const manifest = shards.loadManifest(ROOT);
  for (const system of shards.SYSTEMS) assert.equal(typeof manifest.budgets.seconds_per_file[system], 'number', system);
  assert.deepEqual(checkDurations([], manifest.budgets).errors, []);
});

test('shard files run longest first and the estimate models the concurrency slots', () => {
  const durations = { 'x': 10, 'y': 30, 'z': 20 };
  assert.deepEqual(shards.runOrder(['x', 'y', 'w', 'z'], durations), ['y', 'z', 'x', 'w']);
  assert.equal(shards.estimateShardSeconds(['x', 'y', 'z'], durations, 3), 30);
  assert.equal(shards.estimateShardSeconds(['x', 'y', 'z'], durations, 1), 60);
  assert.equal(shards.estimateShardSeconds(['x', 'y', 'z'], durations, 2), 30);
});
