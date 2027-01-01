'use strict';

// Toolkit's binding of the test-split engine (repo/scripts/test-split/engine.cjs). Its test config,
// .github/toolkit-tests.json (repo/scripts/test-split/config.cjs), names the runner pieces (node --test
// over repo/tests/*.test.cjs, Python unittest over the design-system generator's tests), the
// unclaimed-tests check's ignores and the legs: each system's named shards list their files, and one
// `rest` shard takes every file no other shard names, so a new test file always runs. The tests run
// only in the rendered Toolkit Tests workflow (.github/workflows/toolkit-tests.yml, its drift guard in
// toolkit-tests-workflow.cjs). This file holds the jobs each of Toolkit's CI checks requires, the two
// workflows' light-route profiles, and the drift guard that pins .github/workflows/validate.yml word
// for word. These are pure functions apart from the config reads: run-tests.cjs and the engine own the
// effects (temp folder, child processes, summaries).

const fs = require('node:fs');
const path = require('node:path');
const engine = require('./test-split/engine.cjs');
const testConfig = require('./test-split/config.cjs');
const testsWorkflow = require('./toolkit-tests-workflow.cjs');

const { ROOT, SYSTEMS, shardIds } = engine;
// The command that runs the shard engine: a package.json test script may run it.
const ENGINE_COMMAND = 'node repo/scripts/run-tests.cjs';
// Where the unclaimed-tests check's answers live: { glob, tool?, reason } entries, each with its reason.
const UNCLAIMED_IGNORES_REL = `${testConfig.CONFIG_REL} unclaimed_ignores`;

// The runner pieces Toolkit's test config binds; a config that is not usable stops every runner mode.
function loadPieces(root = ROOT) {
  return testConfig.piecesFrom(testConfig.loadConfig(root));
}

// The unclaimed-tests check's answers in Toolkit's test config.
function loadIgnores(root = ROOT) {
  return testConfig.assertConfig(testConfig.loadConfig(root)).unclaimed_ignores;
}

// The Toolkit Tests workflow's legs: one job per system, a matrix member per shard.
const LEG_JOBS = Object.freeze(SYSTEMS.map((system) => `tests-${system}`));
// The validate.yml jobs that run tests or the hook pack. On a pull request title or body edit the route
// job can skip them all and the gate job reuses their results from an earlier run that tested the
// same commit (repo/scripts/ci-validate-route.cjs); every other event runs them.
const TEST_JOBS = Object.freeze(['tests-clock-ahead', 'hook-pack', 'hook-pack-windows']);
// The jobs the required validate check needs: the gate (every repository check, and the test jobs
// above, run here or reused), the issue-closure job and the compare-checks job, which read the pull
// request text on every event. Personal data is the copied guard's own required check (personal-data), as in every governed
// repository, and the test legs are the Toolkit Tests workflow's own required check (its tests job).
const REQUIRED_JOBS = Object.freeze(['gate', 'issue-closure', 'compare-checks']);
// The Toolkit Tests job the required tests check needs: the tests-gate job, which checks the legs (run
// here or reused) from their summaries. On a light run the legs are skipped, so the tests job needs only
// the tests-gate job, as validate.yml's validate job needs its gate.
const TESTS_REQUIRED_JOBS = Object.freeze(['tests-gate']);
// The jobs each check needs to see succeed: `--verify-ci` (the tests-gate job, the legs from their
// summaries) and `--verify-jobs gate|validate|tests` (validate.yml's gate and validate jobs, and the
// Toolkit Tests tests job).
const LEG_SETS = Object.freeze({ legs: LEG_JOBS, gate: TEST_JOBS, validate: REQUIRED_JOBS, tests: TESTS_REQUIRED_JOBS });
// The job sets `--verify-jobs` takes.
const VERIFY_JOB_SETS = Object.freeze(['gate', 'validate', 'tests']);
const JOB_ORDER = Object.freeze(['route', ...TEST_JOBS, 'issue-closure', 'compare-checks', 'gate', 'validate']);
// The hook-pack groups: each matrix member runs the families joined by +.
const HOOK_PACK_LINUX_GROUPS = Object.freeze(['attribution+closure-powershell+closure-shell+fault+gate-chat+governance+governance-session', 'closure-matrix+fault-stall-screen+merge-folder', 'env-edit+fault-stall-closure+issue-closure', 'fault-stall+merge-sequence', 'merge+merge-auto+merge-launch+merge-train+merge-unread+owner-replies+push']);
const HOOK_PACK_WINDOWS_GROUPS = Object.freeze(['attribution+issue-closure', 'closure-matrix', 'closure-powershell+fault-stall-screen', 'closure-shell', 'env-edit+merge-auto', 'fault+merge', 'fault-stall+merge-train', 'fault-stall-closure+gate-chat', 'governance+owner-replies', 'governance-session+merge-folder', 'merge-launch', 'merge-sequence+merge-unread', 'push']);
// GitHub cuts a check name after this many characters (97 and "..."), and a cut name is no longer the
// job's, so every job a light run reuses has a name that stays whole (checkNameErrors).
const MAX_CHECK_NAME = 100;
// A hook-pack group's name in its check: its first family and how many more it runs. A family is in one
// group per system, so each member of a job has a name of its own.
function hookPackGroupName(group) {
  const [first, ...more] = group.split('+');
  return more.length ? `${first} and ${more.length} more` : first;
}
// The prefix of the clock-ahead job's summary artifact, which names the commit a validate run tested.
const CLOCK_AHEAD_SUMMARY = 'clock-ahead-summary';

// The two workflows the light route serves (ci-validate-route.cjs): the file, the check runs each of
// its reusable jobs reports in a run that ran it (a matrix job adds its member in brackets), and the
// artifact prefixes whose `<prefix>-attempt-<n>-<commit>` names say which commit that run tested.
const WORKFLOWS = Object.freeze({
  validate: Object.freeze({
    path: '.github/workflows/validate.yml',
    name: 'Validate',
    checkNames: () => ({
      'tests-clock-ahead': ['tests-clock-ahead'],
      'hook-pack': HOOK_PACK_LINUX_GROUPS.map((group) => `hook-pack (${hookPackGroupName(group)})`),
      'hook-pack-windows': HOOK_PACK_WINDOWS_GROUPS.map((group) => `hook-pack-windows (${hookPackGroupName(group)})`),
    }),
    artifactPrefixes: () => [CLOCK_AHEAD_SUMMARY],
  }),
  tests: Object.freeze({
    path: testsWorkflow.WORKFLOW_REL,
    name: 'Toolkit Tests',
    checkNames: (manifest) => Object.fromEntries(SYSTEMS.map((system) => [`tests-${system}`, shardIds(manifest, system).map((id) => `tests-${system} (${id})`)])),
    artifactPrefixes: (manifest) => SYSTEMS.flatMap((system) => shardIds(manifest, system)).map((id) => `test-summary-${id}`),
  }),
});

// Every test unit the pieces find, repo-relative with forward slashes, sorted. A unit two pieces
// claim stops every runner mode.
function discoverTestFiles(root = ROOT, pieces = loadPieces(root)) {
  const { units, errors } = engine.discoverUnits(root, pieces);
  if (errors.length) throw new Error(`Test units claimed by more than one runner piece:\n- ${errors.join('\n- ')}`);
  return units;
}

// Entries named like a test that would not run; every runner mode refuses to run while one exists.
function testFileErrors(root = ROOT, pieces = loadPieces(root)) {
  return pieces.flatMap((piece) => piece.unitErrors(root)).sort();
}

// The engine's summary check, requiring the Toolkit Tests legs unless the call names other jobs.
function verifyCiSummaries(options) {
  return engine.verifyCiSummaries({ ...options, requiredJobs: options.requiredJobs === undefined ? LEG_JOBS : options.requiredJobs });
}

// The tests-gate job's summary check, the validate.yml gate's check of its test jobs and the validate job's
// check of the jobs it needs.
const TESTS_VERIFY_COMMAND = 'node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/test-summaries"';
const GATE_VERIFY_COMMAND = 'node repo/scripts/run-tests.cjs --verify-jobs gate';
const VERIFY_COMMAND = 'node repo/scripts/run-tests.cjs --verify-jobs validate';
const GATE_STEP = 'Run validation';
const TESTS_STEP = 'Check the test legs';
const ROUTE_COMMAND = 'node repo/scripts/ci-validate-route.cjs route validate';
const LEGS_COMMAND = 'node repo/scripts/ci-validate-route.cjs legs validate';
// A gate command other than the last: one repository script with plain arguments and no shell syntax.
const PLAIN_GATE_COMMAND = /^node repo\/scripts\/[A-Za-z0-9._-]+\.cjs( [A-Za-z0-9._=\/-]+)*$/;
const { FORBIDDEN, withPinUpdatesAccepted } = testsWorkflow;

const checkoutSteps = (depth) => [
  ...testsWorkflow.checkoutStep('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1', depth),
  '',
  '      - name: Set up Node',
  '        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
  '        with:',
  '          node-version: 22',
];
const CHECKOUT_STEP = checkoutSteps(0);
// Every job but the gate and compare-checks reads no history, so it fetches only the commit it runs: the whole history does not always come
// in the time they have. A test that needs an old commit makes it.
const ONE_COMMIT_STEP = checkoutSteps(1);

// Every test and hook-pack job waits for the route job and runs unless the run is cancelled or the
// route job chose a light run. A route job that failed gives no mode, so the jobs run in full.
const SKIPPED_ON_LIGHT = [
  '    needs: [route]',
  "    if: ${{ !cancelled() && needs.route.outputs.mode != 'light' }}",
];

// The route job: a full or a light run (repo/scripts/ci-validate-route.cjs). It reads the event and
// earlier runs of this workflow with a read-only token, and on any doubt or error it chooses full.
const ROUTE_JOB = [
  '  route:',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 5',
  '    permissions:',
  '      actions: read',
  '      contents: read',
  '    outputs:',
  '      mode: ${{ steps.route.outputs.mode }}',
  '      run_id: ${{ steps.route.outputs.run_id }}',
  '    steps:',
  ...ONE_COMMIT_STEP,
  '',
  '      - name: Choose a full or a light run',
  '        id: route',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  `        run: ${ROUTE_COMMAND}`,
].join('\n');

// The exact text of the clock-ahead job: the test files that pin a calendar date, run with Node's
// clock moved 400 days ahead (run-tests.cjs --clock-ahead). Its summary never counts toward leg
// coverage; its artifact name records the commit this run tested, so a light run knows which commit
// an earlier run's results belong to. The gate job needs it, so a failure fails the required check.
const CLOCK_AHEAD_JOB = [
  '  tests-clock-ahead:',
  ...SKIPPED_ON_LIGHT,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 30',
  '    steps:',
  ...ONE_COMMIT_STEP,
  '',
  '      - name: Install dependencies',
  '        run: npm ci --ignore-scripts',
  '',
  '      - name: Set up Python',
  '        uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0',
  '        with:',
  "          python-version: '3.12'",
  '',
  '      - name: Run the tests that pin a date with the clock 400 days ahead',
  `        run: node repo/scripts/run-tests.cjs --clock-ahead --clock-offset-days 400 --temp-root "\${{ runner.temp }}/tests" --summary "\${{ runner.temp }}/summary/${CLOCK_AHEAD_SUMMARY}-attempt-\${{ github.run_attempt }}.json"`,
  '',
  '      - name: Upload the clock-ahead summary',
  '        if: ${{ !cancelled() }}',
  '        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
  '        with:',
  `          name: ${CLOCK_AHEAD_SUMMARY}-attempt-\${{ github.run_attempt }}-\${{ github.sha }}`,
  `          path: \${{ runner.temp }}/summary/${CLOCK_AHEAD_SUMMARY}-attempt-\${{ github.run_attempt }}.json`,
  '          if-no-files-found: error',
  '          retention-days: 7',
].join('\n');

// Each system splits the hook pack into groups of families balanced by measured time (the pack's
// scoreboard gives each family's seconds), each group in its own job: not one job per family, since
// every job waits for one of the account's 20 concurrent runner slots. Windows starts its hooks far
// more slowly, so it has more groups. A slow runner takes up to about 1.25 times the usual time, so a
// group stays under 90% of its budget with every family at the slowest time seen: 360 seconds on
// Linux, 420 on Windows (measure-hook-pack-times.cjs reads the Windows times from CI's own runs). A group joins its families with + (PowerShell would split an unquoted
// comma list into an array); the value is quoted so the shell passes one word.
// Both jobs are required, and fail-fast stays off for every group. The job's name holds the group's short
// name, since a name with every family in it is cut (MAX_CHECK_NAME).
function hookPackJob(name, runsOn, groups, budgetSeconds) {
  return [
    `  ${name}:`,
    `    name: ${name} (\${{ matrix.pack.name }})`,
    ...SKIPPED_ON_LIGHT,
    `    runs-on: ${runsOn}`,
    '    timeout-minutes: 15',
    '    strategy:',
    '      fail-fast: false',
    '      matrix:',
    '        pack:',
    ...groups.flatMap((group) => [`          - name: ${hookPackGroupName(group)}`, `            families: ${group}`]),
    '    steps:',
    ...ONE_COMMIT_STEP,
    '',
    '      - name: Install dependencies',
    '        run: npm ci --ignore-scripts',
    '',
    '      - name: Run the hook pack',
    `        run: node repo/scripts/toolkit-hook-pack.cjs run --family "\${{ matrix.pack.families }}" --budget-seconds ${budgetSeconds}`,
  ].join('\n');
}

const HOOK_PACK_JOB = hookPackJob('hook-pack', 'ubuntu-latest', HOOK_PACK_LINUX_GROUPS, 360);
const HOOK_PACK_WINDOWS_JOB = hookPackJob('hook-pack-windows', 'windows-latest', HOOK_PACK_WINDOWS_GROUPS, 420);

// The check run names each reusable job of a workflow reports in a run that ran it, by job.
function testJobCheckNames(manifest, workflow = 'validate') {
  return WORKFLOWS[workflow].checkNames(manifest);
}

// The reusable jobs' check names GitHub would cut: the route would never find such a job in an earlier run,
// so every title or body edit would run all of the workflow's jobs again.
function checkNameErrors(manifest, workflows = Object.values(WORKFLOWS)) {
  return workflows.flatMap((workflow) => Object.values(workflow.checkNames(manifest)).flat()
    .filter((name) => name.length > MAX_CHECK_NAME)
    .map((name) => `the ${workflow.name} job name "${name}" has ${name.length} characters; GitHub cuts a name after ${MAX_CHECK_NAME}, so no title or body edit could reuse a run: shorten it`));
}

const ISSUE_CLOSURE_JOB = [
  '  issue-closure:',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 5',
  '    permissions:',
  '      contents: read',
  '      issues: read',
  '      pull-requests: read',
  '    steps:',
  ...ONE_COMMIT_STEP,
  '',
  '      - name: Check current pull request closure references',
  "        if: ${{ github.event_name == 'pull_request' }}",
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '        run: node repo/scripts/toolkit-issue-closure.cjs',
  '',
  '      - name: Check that each known-bad hook-pack row names an open issue',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '        run: node repo/scripts/toolkit-hook-pack.cjs check-issues',
].join('\n');

// Compares the pull request's checks with main's (toolkit-compare-job.cjs). It needs the packages (acorn) and the history: main's files
// are the first parent's of the merge that GitHub checks, and a merge train is known by its commits. A step of its own reads the
// descriptions of a train's members, as in the gate job: no step that loads a pull request's checks holds the token.
const DESCRIPTIONS_STEP = Object.freeze([
  "      - name: Read the descriptions of a merge train's members",
  '        timeout-minutes: 5',
  '        env:',
  '          PR_BODY: ${{ github.event.pull_request.body }}',
  '          GH_TOKEN: ${{ github.token }}',
  '        run: node repo/scripts/toolkit-train-descriptions.cjs',
]);
const COMPARE_JOB = [
  '  compare-checks:',
  '    runs-on: ubuntu-latest',
  '    # The job downloads the whole history, which can come slowly (ci-whole-history.cjs); the comparison gets 15 minutes.',
  '    timeout-minutes: 130',
  '    permissions:',
  '      contents: read',
  '    steps:',
  ...CHECKOUT_STEP,
  '',
  '      - name: Install dependencies',
  '        run: npm ci --ignore-scripts',
  '',
  ...DESCRIPTIONS_STEP,
  '',
  '      - name: Compare the checks with main',
  '        timeout-minutes: 15',
  '        env:',
  '          DIFF_BASE: HEAD^1',
  '          PR_BODY: ${{ github.event.pull_request.body }}',
  '        run: node repo/scripts/toolkit-compare-job.cjs',
].join('\n');

const GATE_HEADER = [
  '  gate:',
  `    needs: [route, ${TEST_JOBS.join(', ')}]`,
  '    if: ${{ !cancelled() }}',
  '    runs-on: ubuntu-latest',
  '    # The job downloads the whole history, which can come slowly (ci-whole-history.cjs); the checks get 15 minutes.',
  '    timeout-minutes: 130',
  '    permissions:',
  '      actions: read',
  '      contents: read',
  '    steps:',
];
const GATE_STEP_NAMES = Object.freeze(['Checkout', 'Set up Node', 'Install dependencies', 'Find the test legs', "Read the descriptions of a merge train's members", GATE_STEP]);

// The exact text of the gate job around its gate commands. The commands stay listed only in
// validate.yml, the one gate list; each is checked on its own (PLAIN_GATE_COMMAND, GATE_VERIFY_COMMAND
// last). The "Find the test legs" step gives the test job results: this run's, or, on a light run,
// the earlier run's, checked again here.
function gateJobText(commands) {
  return [
    ...GATE_HEADER,
    ...CHECKOUT_STEP,
    '',
    '      # The readers-first check in validate-toolkit.cjs reads code with the acorn dev dependency.',
    '      - name: Install dependencies',
    '        run: npm ci --ignore-scripts',
    '',
    '      - name: Find the test legs',
    '        id: legs',
    '        env:',
    '          GH_TOKEN: ${{ github.token }}',
    '          ROUTE_MODE: ${{ needs.route.outputs.mode }}',
    '          ROUTE_RUN_ID: ${{ needs.route.outputs.run_id }}',
    '          NEEDS: ${{ toJSON(needs) }}',
    `        run: ${LEGS_COMMAND}`,
    '',
    ...DESCRIPTIONS_STEP,
    '',
    '      # The one gate list: `npm run validate:all` runs these same commands (repo/scripts/run-validation-gate.cjs),',
    '      # with the Toolkit Tests checks in place of the last one and every test file run locally.',
    "      # A pull request run checks GitHub's merge of the head into main, so its base is that merge's first",
    "      # parent: the base the event names can be older than the main commit the merge was built on.",
    `      - name: ${GATE_STEP}`,
    '        timeout-minutes: 15',
    '        env:',
    "          DIFF_BASE: ${{ github.event_name == 'pull_request' && 'HEAD^1' || github.event.before }}",
    '          TEST_LEGS: ${{ steps.legs.outputs.legs }}',
    '          PR_BODY: ${{ github.event.pull_request.body }}',
    '        run: |',
    ...commands.map((command) => `          ${command}`),
  ].join('\n');
}

// The required check runs always(), so it reports a failure when a job it needs failed, was skipped or
// was cancelled, and when the whole run was cancelled. GitHub counts a skipped required check as
// passed, and its documentation promises a run only under always(). GitHub lets a running always() job
// finish after a cancel and holds the next run of the pull request behind it, so it only checks the
// results of the jobs it needs and never waits for another workflow: the test legs are Toolkit Tests'
// own required check (tests).
const AGGREGATE_HEADER = [
  '  validate:',
  `    needs: [${REQUIRED_JOBS.join(', ')}]`,
  '    if: ${{ always() }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 5',
  '    steps:',
];
const VALIDATE_STEP_NAMES = Object.freeze(['Checkout', 'Set up Node', 'Check every job passed']);

// The exact text of the required validate job: no condition on any step, the jobs it needs checked.
const VALIDATE_JOB = [
  ...AGGREGATE_HEADER,
  ...ONE_COMMIT_STEP,
  '',
  '      - name: Check every job passed',
  '        env:',
  '          TEST_LEGS: ${{ toJSON(needs) }}',
  `        run: ${VERIFY_COMMAND}`,
].join('\n');

// The commands of the named step's `run: |` block, one per line.
function gateCommands(source, stepName = GATE_STEP) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line === `      - name: ${stepName}`);
  if (start === -1) throw new Error(`the workflow has no "${stepName}" step.`);
  const run = lines.findIndex((line, index) => index > start && /^ {8}run: \|\s*$/.test(line));
  const nextStep = lines.findIndex((line, index) => index > start && /^ {6}- /.test(line));
  if (run === -1 || (nextStep !== -1 && run > nextStep)) throw new Error(`The "${stepName}" step has no multi-line run block.`);
  const commands = [];
  for (let index = run + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    if (!/^ {10}\S/.test(line)) break;
    commands.push(line.trim());
  }
  if (!commands.length) throw new Error(`The "${stepName}" step lists no commands.`);
  return commands;
}

// Everything before the jobs: the triggers, permissions and the comment that explains the jobs.
const WORKFLOW_HEADER = [
  'name: Validate',
  '',
  'on:',
  '  pull_request:',
  '    types: [opened, edited, reopened, synchronize]',
  '  push:',
  '    branches:',
  '      - main',
  '',
  'permissions:',
  '  contents: read',
  '',
  '# One run at a time for each pull request; every push keeps its own run. A new commit, an open or a',
  '# reopen cancels the run in progress, because the code changed. A title or body edit never cancels',
  '# it: the edit run waits and then runs, so the newest event always finishes last and a fixed body',
  '# still clears the required check. GitHub keeps one waiting run per group, so a burst of edits',
  '# runs once.',
  'concurrency:',
  "  group: validate-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
  "  cancel-in-progress: ${{ github.event.action != 'edited' }}",
  '',
  '# The test files run in the Toolkit Tests workflow (toolkit-tests.yml, rendered from the test config',
  '# .github/toolkit-tests.json), whose tests job proves every test file ran once per system with no',
  '# failure. This workflow runs the repository checks and the jobs that are not test legs. The route',
  '# job decides first (repo/scripts/ci-validate-route.cjs). A pull request title or body edit is a',
  '# light run when an earlier run of this workflow ran its test and hook-pack jobs on the same head:',
  '# the same tested merge commit (named in its clock-ahead summary artifact), or an older merge of that',
  '# head into a base commit today\'s base contains when the base moved nothing that decides what the',
  '# tests run (both rulesets on main require the checks strictly, so a head behind the base merges only',
  '# after an update, which is a new head and a full run); every such job passed in its newest attempt,',
  '# and its summary still kept. A light run skips them and the gate job reuses that run\'s results.',
  '# Every other event, and any doubt or error, is a full run.',
  '# The tests-clock-ahead job runs the test files that pin a calendar date with Node\'s clock 400 days',
  '# ahead, so a test that only passes near the date it pins fails now rather than months later. The',
  '# hook-pack job runs the pack on Linux and hook-pack-windows on Windows, each in groups of families.',
  '# The gate job runs after them, also when one failed: its "Run validation" step runs the repository',
  '# checks, then fails unless every one of those jobs passed (a cancelled or skipped one fails it, and a',
  '# job over its timeout counts as cancelled). The issue-closure job checks live PR text and all',
  '# commits against native descendant state, and that each known-bad hook-pack row names an open issue',
  '# (toolkit-hook-pack.cjs check-issues). It runs on every event, light runs included, so a fixed body',
  '# clears it without a new commit. The compare-checks job asks main\'s shell checks and the pull',
  '# request\'s the same commands, and fails on one that only main stops (toolkit-compare-job.cjs); it',
  '# too runs on every event, as it reads the description. Personal data and plain text are checked by',
  '# the copied personal data guard and plain-text workflows, and the test files by the Toolkit Tests',
  '# workflow\'s tests job, each its own required check. The required validate job needs the gate,',
  '# issue-closure and compare-checks jobs and fails unless all passed. It runs always(), so a cancelled',
  '# run fails it: GitHub counts a skipped required check as passed. It only checks those results, because',
  '# GitHub lets a running always() job finish after a cancel and the next run waits.',
  'jobs:',
].join('\n');

// The exact text of the whole of validate.yml for a gate command list. Comparing the file against it
// leaves no room for a line the job parser or a pattern does not see: a comment that ends a job
// early, a quoted or flow-style key, a workflow-wide default or env value.
function workflowText(commands) {
  return [
    WORKFLOW_HEADER,
    ROUTE_JOB,
    '',
    CLOCK_AHEAD_JOB,
    '',
    HOOK_PACK_JOB,
    '',
    HOOK_PACK_WINDOWS_JOB,
    '',
    ISSUE_CLOSURE_JOB,
    '',
    COMPARE_JOB,
    '',
    gateJobText(commands),
    '',
    VALIDATE_JOB,
    '',
  ].join('\n');
}

// The jobs of a workflow, keyed by id, each with its text (trailing blank lines dropped).
function workflowJobs(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const start = lines.indexOf('jobs:');
  const jobs = new Map();
  if (start === -1) return jobs;
  let current = null;
  for (const line of lines.slice(start + 1)) {
    const header = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (header) { current = header[1]; jobs.set(current, [line]); continue; }
    if (/^\S/.test(line)) break;
    if (current) jobs.get(current).push(line);
  }
  return new Map([...jobs].map(([id, block]) => {
    while (block.length && block[block.length - 1].trim() === '') block.pop();
    return [id, block.join('\n')];
  }));
}

const stepNames = (job) => job.split('\n').filter((line) => /^ {6}- name: /.test(line)).map((line) => line.replace(/^ {6}- name: /, ''));

// Drift guard for .github/workflows/validate.yml: the whole file matches its pinned text, with only
// the gate command list taken from the file and action pin updates accepted (withPinUpdatesAccepted);
// each command but the last is a plain repository script and the last is the jobs check. The per-job
// checks before the whole-file comparison say what moved when they can.
function workflowErrors(source) {
  const errors = [];
  const raw = source.replace(/\r\n/g, '\n');
  for (const [pattern, label] of FORBIDDEN) if (pattern.test(raw)) errors.push(`validate.yml must not contain ${label}`);
  let commands = null;
  let commandError = null;
  try { commands = gateCommands(raw); }
  catch (error) { commandError = error.message; }
  const text = commands ? withPinUpdatesAccepted(raw, workflowText(commands)) : raw;
  const jobs = workflowJobs(text);
  if ([...jobs.keys()].join(',') !== JOB_ORDER.join(',')) errors.push(`validate.yml jobs must be exactly ${JOB_ORDER.join(', ')} in that order (found ${[...jobs.keys()].join(', ') || 'none'}); the test legs run in ${testsWorkflow.WORKFLOW_REL}`);
  const pinned = [['route', ROUTE_JOB], ['tests-clock-ahead', CLOCK_AHEAD_JOB], ['hook-pack', HOOK_PACK_JOB], ['hook-pack-windows', HOOK_PACK_WINDOWS_JOB], ['issue-closure', ISSUE_CLOSURE_JOB], ['compare-checks', COMPARE_JOB]];
  for (const [id, want] of pinned) {
    const job = jobs.get(id);
    if (job !== undefined && job !== want) errors.push(`the ${id} job differs from its pinned text`);
  }
  const gate = jobs.get('gate');
  if (gate !== undefined) {
    const lines = gate.split('\n');
    if (lines.slice(0, GATE_HEADER.length).join('\n') !== GATE_HEADER.join('\n')) errors.push(`the gate job must start with needs: [route, ${TEST_JOBS.join(', ')}], if: \${{ !cancelled() }}, runs-on: ubuntu-latest, timeout-minutes: 15 and read-only permissions`);
    if (stepNames(gate).join('|') !== GATE_STEP_NAMES.join('|')) errors.push(`the gate job steps must be ${GATE_STEP_NAMES.join(', ')}`);
    if (lines.filter((line) => /^ {8}if:/.test(line)).length) errors.push('no step in the gate job may have a condition');
    if (lines[lines.length - 1].trim() !== GATE_VERIFY_COMMAND) errors.push(`the ${GATE_STEP} step must end with ${GATE_VERIFY_COMMAND}`);
  }
  const aggregate = jobs.get('validate');
  if (aggregate !== undefined) {
    const lines = aggregate.split('\n');
    if (lines.slice(0, AGGREGATE_HEADER.length).join('\n') !== AGGREGATE_HEADER.join('\n')) errors.push(`the validate job must start with needs: [${REQUIRED_JOBS.join(', ')}], if: \${{ always() }}, runs-on: ubuntu-latest and timeout-minutes: 5`);
    if (stepNames(aggregate).join('|') !== VALIDATE_STEP_NAMES.join('|')) errors.push(`the validate job steps must be ${VALIDATE_STEP_NAMES.join(', ')}`);
    if (lines.filter((line) => /^ {8}if:/.test(line)).length) errors.push('no step in the validate job may have a condition');
    if (lines[lines.length - 1].trim() !== `run: ${VERIFY_COMMAND}`) errors.push(`the validate job must end with ${VERIFY_COMMAND}`);
    if (!/^ {10}TEST_LEGS: \$\{\{ toJSON\(needs\) \}\}$/m.test(aggregate)) errors.push('the validate job must pass TEST_LEGS: ${{ toJSON(needs) }}');
  }
  if (commandError) errors.push(commandError);
  if (commands) {
    for (const command of commands.slice(0, -1)) {
      if (!PLAIN_GATE_COMMAND.test(command)) errors.push(`the ${GATE_STEP} command "${command}" must be a plain node repo/scripts/<name>.cjs line with no shell syntax`);
    }
    if (text !== workflowText(commands)) errors.push(`validate.yml differs from its pinned text (repo/scripts/ci-test-shards.cjs workflowText); only the ${GATE_STEP} command list and the commit SHA and version comment of a pinned action may change`);
  }
  return errors;
}

// Every drift problem of Toolkit's CI in a checkout: validate.yml against its pinned text, the
// Toolkit Tests workflow against its render, its setup action, and the test config.
function ciWorkflowErrors(root = ROOT) {
  let text;
  try { text = fs.readFileSync(path.join(root, ...WORKFLOWS.validate.path.split('/')), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const errors = text === undefined ? [`${WORKFLOWS.validate.path} is missing`] : workflowErrors(text);
  errors.push(...testsWorkflow.checkoutErrors(root));
  try { errors.push(...checkNameErrors(engine.loadManifest(root))); }
  catch (error) { errors.push(`the job names could not be checked: ${error.message}`); }
  return errors;
}

module.exports = Object.freeze({
  CLOCK_AHEAD_SUMMARY,
  ENGINE_COMMAND,
  MANIFEST_REL: engine.MANIFEST_REL,
  MAX_CHECK_NAME,
  UNCLAIMED_IGNORES_REL,
  MANIFEST_SCHEMA: engine.MANIFEST_SCHEMA,
  ROOT,
  SUMMARY_SCHEMA: engine.SUMMARY_SCHEMA,
  GATE_STEP,
  GATE_VERIFY_COMMAND,
  HOOK_PACK_LINUX_GROUPS,
  HOOK_PACK_WINDOWS_GROUPS,
  JOB_ORDER,
  LEG_JOBS,
  LEG_SETS,
  REQUIRED_JOBS,
  SKIPS_REL: engine.SKIPS_REL,
  SKIPS_SCHEMA: engine.SKIPS_SCHEMA,
  SYSTEMS,
  TESTS_STEP,
  TESTS_VERIFY_COMMAND,
  TEST_JOBS,
  TESTS_REQUIRED_JOBS,
  VERIFY_COMMAND,
  VERIFY_JOB_SETS,
  WORKFLOWS,
  affectedTestFiles: engine.affectedTestFiles,
  touchedTestFiles: engine.touchedTestFiles,
  assertManifest: engine.assertManifest,
  checkNameErrors,
  ciWorkflowErrors,
  discoverTestFiles,
  estimateShardSeconds: engine.estimateShardSeconds,
  fileLimit: engine.fileLimit,
  gateCommands,
  gateJobText,
  jobErrors: engine.jobErrors,
  loadIgnores,
  loadManifest: engine.loadManifest,
  loadPieces,
  loadSkipList: engine.loadSkipList,
  manifestErrors: engine.manifestErrors,
  platformSystem: engine.platformSystem,
  relativeTestFile: engine.relativeTestFile,
  resolveShard: engine.resolveShard,
  runOrder: engine.runOrder,
  shardIds,
  skipListErrors: engine.skipListErrors,
  systemShards: engine.systemShards,
  testFileErrors,
  testJobCheckNames,
  verifyCiSummaries,
  workflowErrors,
  workflowJobs,
  workflowText,
});
