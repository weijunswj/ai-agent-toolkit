'use strict';

// Toolkit's binding of the test-split engine (repo/scripts/test-split/engine.cjs): its runner pieces
// (node --test over repo/tests/*.test.cjs, Python unittest over the design-system generator's tests),
// the unclaimed-tests check's ignores, the jobs of .github/workflows/validate.yml the CI check
// requires, and the drift guard that pins validate.yml word for word. The shard manifest
// (repo/contracts/ci/test-shards.json) splits the test files of each system (linux, windows) into
// named shards: every shard but one lists its files, and exactly one `rest` shard takes every file no
// other shard names, so a new test file always runs. These are pure functions: run-tests.cjs and the
// engine own the effects (temp folder, child processes, summaries).

const engine = require('./test-split/engine.cjs');
const nodeTest = require('./test-split/pieces/node-test.cjs');
const { unittestPiece } = require('./test-split/pieces/unittest.cjs');

const { ROOT, SYSTEMS, shardIds } = engine;
// The runner pieces whose units Toolkit's CI runs.
const PIECES = Object.freeze([nodeTest, unittestPiece({ dirs: ['skills/frontend-art-direction/tools/design-system-generator/tests'] })]);
// The command that runs the shard engine: a package.json test script may run it.
const ENGINE_COMMAND = 'node repo/scripts/run-tests.cjs';
// The unclaimed-tests check's answers (run-tests.cjs --unclaimed): { glob, reason } for tracked
// files that look like tests but are not, each with its reason. None today.
const UNCLAIMED_IGNORES_REL = 'repo/scripts/ci-test-shards.cjs UNCLAIMED_IGNORES';
const UNCLAIMED_IGNORES = Object.freeze([]);
// The jobs that run the test files and the hook pack. On a pull request title or body edit the route
// job can skip them all and the gate job reuses their results from an earlier run that tested the
// same commit (repo/scripts/ci-validate-route.cjs); every other event runs them.
const TEST_JOBS = Object.freeze(['tests-linux', 'tests-windows', 'tests-clock-ahead', 'hook-pack', 'hook-pack-windows']);
// The jobs the required validate check needs: the gate (every repository check plus the test legs,
// run here or reused) and the issue-closure job, which reads the pull request text on every event.
// Personal data is the copied guard's own required check (personal-data), as in every governed repository.
const REQUIRED_JOBS = Object.freeze(['gate', 'issue-closure']);
// The jobs each `--verify-ci --legs <name>` call needs to see succeed.
const LEG_SETS = Object.freeze({ validate: REQUIRED_JOBS, gate: TEST_JOBS });
const JOB_ORDER = Object.freeze(['route', ...TEST_JOBS, 'issue-closure', 'gate', 'validate']);
// The Windows hook-pack groups: each matrix member runs the families joined by +.
const HOOK_PACK_WINDOWS_GROUPS = Object.freeze(['attribution+issue-closure', 'closure-matrix', 'closure-shell', 'env-edit+fault+gate-chat+merge-auto+merge-launch', 'governance', 'merge', 'merge-sequence+push']);

// Every test unit the pieces find, repo-relative with forward slashes, sorted. A unit two pieces
// claim stops every runner mode.
function discoverTestFiles(root = ROOT, pieces = PIECES) {
  const { units, errors } = engine.discoverUnits(root, pieces);
  if (errors.length) throw new Error(`Test units claimed by more than one runner piece:\n- ${errors.join('\n- ')}`);
  return units;
}

// Entries named like a test that would not run; every runner mode refuses to run while one exists.
function testFileErrors(root = ROOT, pieces = PIECES) {
  return pieces.flatMap((piece) => piece.unitErrors(root)).sort();
}

// The engine's CI check, requiring the validate job's needs unless the call names other jobs.
function verifyCiSummaries(options) {
  return engine.verifyCiSummaries({ ...options, requiredJobs: options.requiredJobs === undefined ? REQUIRED_JOBS : options.requiredJobs });
}

const RUNNER = { linux: 'ubuntu-latest', windows: 'windows-latest' };
// The gate job's summary check (the test legs) and the validate job's (the jobs it needs). Both
// re-read the shard summaries and the commit they tested.
const GATE_VERIFY_COMMAND = 'node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/test-summaries" --legs gate';
const VERIFY_COMMAND = 'node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/test-summaries"';
const GATE_STEP = 'Run validation';
const ROUTE_COMMAND = 'node repo/scripts/ci-validate-route.cjs route';
const LEGS_COMMAND = 'node repo/scripts/ci-validate-route.cjs legs';
// A gate command other than the last: one repository script with plain arguments and no shell syntax.
const PLAIN_GATE_COMMAND = /^node repo\/scripts\/[A-Za-z0-9._-]+\.cjs( [A-Za-z0-9._=\/-]+)*$/;
// Ways to make a test step pass without running the tests; none may appear anywhere in the workflow.
const FORBIDDEN = [
  [/continue-on-error/, 'continue-on-error'],
  [/\|\|\s*(true|exit|:|echo\b)/, 'a command that hides a failure with ||'],
  [/\bset\s+\+e\b/, 'set +e'],
  [/shell["']?\s*:/, 'a shell: setting (a custom shell can drop bash -e)'],
  [/(^|[;&|]\s*|\s)exit\s+0\b/m, 'exit 0'],
  [/--test-(name|skip)-pattern|--test-only|--test-shard/, 'a node --test filter'],
  [/^\s*if:\s*(false|\$\{\{\s*false\s*\}\})\s*$/m, 'if: false'],
  [/^\s*(include|exclude):/m, 'a matrix include or exclude'],
  [/node --test\b/, 'node --test outside the runner'],
];

const CHECKOUT_STEP = [
  '      - name: Checkout',
  '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '',
  '      - name: Set up Node',
  '        uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0',
  '        with:',
  '          node-version: 22',
];

// Every test and hook-pack job waits for the route job and runs unless the run is cancelled or the
// route job chose a light run. A route job that failed gives no mode, so the jobs run in full.
const SKIPPED_ON_LIGHT = [
  '    needs: [route]',
  "    if: ${{ !cancelled() && needs.route.outputs.mode != 'light' }}",
];

// The exact text of one system's test job. Pinning it whole means a narrowed file list, a filter,
// a condition, a masked exit code or a matrix edit is a visible change to this function too.
function testJobText(system, ids) {
  return [
    `  tests-${system}:`,
    ...SKIPPED_ON_LIGHT,
    `    runs-on: ${RUNNER[system]}`,
    '    timeout-minutes: 30',
    '    strategy:',
    '      fail-fast: false',
    '      matrix:',
    `        shard: [${ids.join(', ')}]`,
    '    steps:',
    ...CHECKOUT_STEP,
    '',
    '      - name: Install dependencies',
    '        run: npm ci --ignore-scripts',
    '',
    '      - name: Set up Python',
    '        uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0',
    '        with:',
    "          python-version: '3.12'",
    '',
    '      - name: Run test shard',
    `        run: node repo/scripts/run-tests.cjs --shard \${{ matrix.shard }} --os ${system} --temp-root "\${{ runner.temp }}/tests" --summary "\${{ runner.temp }}/summary/test-summary-\${{ matrix.shard }}-attempt-\${{ github.run_attempt }}.json"`,
    '',
    // A failed shard still uploads its summary, so the gate job names the failed tests. Each run
    // attempt uploads its own artifact: a re-run of a failed shard adds a second one, and the
    // gate job keeps the newest attempt of each shard (two artifacts of one name would leave it
    // reading whichever the download picked, the failed one included). The name ends with the
    // tested commit, so the route job can tell which commit a run's summaries belong to.
    '      - name: Upload test summary',
    '        if: ${{ !cancelled() }}',
    '        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2',
    '        with:',
    '          name: test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}-${{ github.sha }}',
    '          path: ${{ runner.temp }}/summary/test-summary-${{ matrix.shard }}-attempt-${{ github.run_attempt }}.json',
    '          if-no-files-found: error',
    '          retention-days: 7',
  ].join('\n');
}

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
  ...CHECKOUT_STEP,
  '',
  '      - name: Choose a full or a light run',
  '        id: route',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  `        run: ${ROUTE_COMMAND}`,
].join('\n');

// The exact text of the clock-ahead job: the test files that pin a calendar date, run with Node's
// clock moved 400 days ahead (run-tests.cjs --clock-ahead). It uploads no summary, so it never
// counts toward shard coverage; the gate job needs it, so a failure fails the required check.
const CLOCK_AHEAD_JOB = [
  '  tests-clock-ahead:',
  ...SKIPPED_ON_LIGHT,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 30',
  '    steps:',
  ...CHECKOUT_STEP,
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
  '        run: node repo/scripts/run-tests.cjs --clock-ahead --clock-offset-days 400 --temp-root "${{ runner.temp }}/tests"',
].join('\n');

// The Linux hook-pack groups, joined by + as on Windows.
const HOOK_PACK_LINUX_GROUPS = Object.freeze(['attribution+closure-matrix+env-edit+governance+merge+merge-auto+merge-launch+push', 'closure-shell+fault+gate-chat+issue-closure+merge-sequence']);

// Each system splits the hook pack into groups of families balanced by measured time (the pack's
// scoreboard gives each family's seconds), each group in its own job: not one job per family, since
// every job waits for one of the account's 20 concurrent runner slots. Windows starts its hooks far
// more slowly, so it has more groups. A slow runner takes up to 1.4 times the usual time, so a
// group's usual time stays well under its budget: 360 seconds on Linux, 420 on Windows. A group
// joins its families with + (a comma would split the YAML flow list, and PowerShell would split an
// unquoted comma list into an array); the value is quoted so the shell passes one word.
// Both jobs are required, and fail-fast stays off for every group.
function hookPackJob(name, runsOn, groups, budgetSeconds) {
  return [
    `  ${name}:`,
    ...SKIPPED_ON_LIGHT,
    `    runs-on: ${runsOn}`,
    '    timeout-minutes: 15',
    '    strategy:',
    '      fail-fast: false',
    '      matrix:',
    `        families: [${groups.join(', ')}]`,
    '    steps:',
    ...CHECKOUT_STEP,
    '',
    '      - name: Install dependencies',
    '        run: npm ci --ignore-scripts',
    '',
    '      - name: Run the hook pack',
    `        run: node repo/scripts/toolkit-hook-pack.cjs run --family "\${{ matrix.families }}" --budget-seconds ${budgetSeconds}`,
  ].join('\n');
}

const HOOK_PACK_JOB = hookPackJob('hook-pack', 'ubuntu-latest', HOOK_PACK_LINUX_GROUPS, 360);
const HOOK_PACK_WINDOWS_JOB = hookPackJob('hook-pack-windows', 'windows-latest', HOOK_PACK_WINDOWS_GROUPS, 420);

// The check run names each test job reports in a run that ran it, by job: a matrix job adds its
// value in brackets. The route job requires every one of them to have passed in a run it reuses.
function testJobCheckNames(manifest) {
  return {
    'tests-linux': shardIds(manifest, 'linux').map((id) => `tests-linux (${id})`),
    'tests-windows': shardIds(manifest, 'windows').map((id) => `tests-windows (${id})`),
    'tests-clock-ahead': ['tests-clock-ahead'],
    'hook-pack': HOOK_PACK_LINUX_GROUPS.map((group) => `hook-pack (${group})`),
    'hook-pack-windows': HOOK_PACK_WINDOWS_GROUPS.map((group) => `hook-pack-windows (${group})`),
  };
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
  ...CHECKOUT_STEP,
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

const GATE_HEADER = [
  '  gate:',
  `    needs: [route, ${TEST_JOBS.join(', ')}]`,
  '    if: ${{ !cancelled() }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 15',
  '    permissions:',
  '      actions: read',
  '      contents: read',
  '    outputs:',
  '      legs_run_id: ${{ steps.legs.outputs.run_id }}',
  '      legs_reused: ${{ steps.legs.outputs.reused }}',
  '      legs_tested: ${{ steps.legs.outputs.tested }}',
  '    steps:',
];

// The exact text of the gate job around its gate commands. The commands stay listed only in
// validate.yml, the one gate list; each is checked on its own (PLAIN_GATE_COMMAND, GATE_VERIFY_COMMAND
// last). The "Find the test legs" step gives the test job results and the run whose summaries to
// read: this run's, or, on a light run, the earlier run's, checked again here.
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
    '      - name: Download test summaries',
    '        uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2',
    '        with:',
    '          pattern: test-summary-*',
    '          path: ${{ runner.temp }}/test-summaries',
    '          merge-multiple: true',
    '          run-id: ${{ steps.legs.outputs.run_id }}',
    "          github-token: ${{ steps.legs.outputs.reused == 'true' && github.token || '' }}",
    '',
    '      - name: Set up Python',
    '        uses: actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0 # v7.1.0',
    '        with:',
    "          python-version: '3.12'",
    '',
    '      # The one gate list: `npm run validate:all` runs these same commands (repo/scripts/run-validation-gate.cjs),',
    '      # except that locally the last command runs every test file instead of checking the shard summaries.',
    `      - name: ${GATE_STEP}`,
    '        env:',
    '          DIFF_BASE: ${{ github.event.pull_request.base.sha || github.event.before }}',
    '          TEST_LEGS: ${{ steps.legs.outputs.legs }}',
    '          TESTED_COMMIT: ${{ steps.legs.outputs.tested }}',
    '          PR_BODY: ${{ github.event.pull_request.body }}',
    '        run: |',
    ...commands.map((command) => `          ${command}`),
  ].join('\n');
}

const AGGREGATE_HEADER = [
  '  validate:',
  `    needs: [${REQUIRED_JOBS.join(', ')}]`,
  '    if: ${{ !cancelled() }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 15',
  '    permissions:',
  '      actions: read',
  '      contents: read',
  '    steps:',
];

// The exact text of the required validate job: no condition on any step, the summaries the gate
// job checked downloaded again, and one command, the summary check over the jobs it needs.
const VALIDATE_JOB = [
  ...AGGREGATE_HEADER,
  ...CHECKOUT_STEP,
  '',
  '      - name: Download test summaries',
  '        uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2',
  '        with:',
  '          pattern: test-summary-*',
  '          path: ${{ runner.temp }}/test-summaries',
  '          merge-multiple: true',
  '          run-id: ${{ needs.gate.outputs.legs_run_id || github.run_id }}',
  "          github-token: ${{ needs.gate.outputs.legs_reused == 'true' && github.token || '' }}",
  '',
  '      - name: Check every job passed',
  '        env:',
  '          TEST_LEGS: ${{ toJSON(needs) }}',
  '          TESTED_COMMIT: ${{ needs.gate.outputs.legs_tested }}',
  '        run: |',
  `          ${VERIFY_COMMAND}`,
].join('\n');

// The commands of the named step's `run: |` block, one per line.
function gateCommands(source, stepName = GATE_STEP) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line === `      - name: ${stepName}`);
  if (start === -1) throw new Error(`validate.yml has no "${stepName}" step.`);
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
  '# The route job decides first (repo/scripts/ci-validate-route.cjs). A pull request title or body',
  '# edit is a light run when an earlier run of this workflow tested the same head: the same tested',
  '# merge commit (named in its summary artifacts), or an older merge of that head into a base commit',
  '# today\'s base contains when the base moved nothing that decides what the tests run (the required',
  '# check is not strict, so the pull request already stood on those results); every test and',
  '# hook-pack job passed in its newest attempt, and its summaries still kept. A light run skips the test and',
  '# hook-pack jobs and the gate job reuses that run\'s results. Every other event, and any doubt or',
  '# error, is a full run. The test files run in shards on Linux and Windows',
  '# (repo/contracts/ci/test-shards.json), and each summary records the commit it tested. The gate',
  '# job runs after every shard, also when one failed: its "Run validation" step runs the repository',
  '# checks, fails any test file over its time budget (check-test-durations.cjs), and then proves from',
  '# the shard summaries that each system ran every test file once with no failure on this run\'s',
  '# commit. A failed, cancelled or skipped shard fails it (a shard over its timeout counts as',
  '# cancelled). Each run attempt uploads its own summary artifact and the check keeps the newest',
  '# attempt of each shard, so re-running a failed shard can clear it. The tests-clock-ahead job runs',
  '# the test files that pin a calendar date with Node\'s clock 400 days ahead, so a test that only',
  '# passes near the date it pins fails now rather than months later. The hook-pack job runs the pack',
  '# on Linux and hook-pack-windows on Windows, each in groups of families. The issue-closure job checks live',
  '# PR text and all commits against native descendant state, and that each known-bad hook-pack row',
  '# names an open issue (toolkit-hook-pack.cjs check-issues). It runs on every event, light runs',
  '# included, so a fixed body clears it without a new commit. Personal data and plain text are',
  '# checked by the copied personal data guard and plain-text workflows, each its own required check.',
  '# The required validate job needs the gate and issue-closure jobs and checks the shard summaries',
  '# again; a cancelled run reports it as cancelled, not failed.',
  'jobs:',
].join('\n');

// The exact text of the whole of validate.yml for a manifest and a gate command list. Comparing the
// file against it leaves no room for a line the job parser or a pattern does not see: a comment that
// ends a job early, a quoted or flow-style key, a workflow-wide default or env value.
function workflowText(manifest, commands) {
  return [
    WORKFLOW_HEADER,
    ROUTE_JOB,
    '',
    testJobText('linux', shardIds(manifest, 'linux')),
    '',
    testJobText('windows', shardIds(manifest, 'windows')),
    '',
    CLOCK_AHEAD_JOB,
    '',
    HOOK_PACK_JOB,
    '',
    HOOK_PACK_WINDOWS_JOB,
    '',
    ISSUE_CLOSURE_JOB,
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

// One pinned action line: the action, a full commit SHA and its version comment.
const PINNED_USES = /^( {8}uses: [A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@)[0-9a-f]{40} # v\d+\.\d+\.\d+$/;

// The workflow text with each action pin update put back to its pinned line, so a Dependabot update
// that changes only the commit SHA and version comment of the same action passes. A different
// action, a tag or short ref, a missing version comment or any other edit stays a difference.
function withPinUpdatesAccepted(text, expected) {
  const lines = text.split('\n');
  const pinned = expected.split('\n');
  if (lines.length !== pinned.length) return text;
  return lines.map((line, index) => {
    const found = line.match(PINNED_USES);
    const want = pinned[index].match(PINNED_USES);
    return found && want && found[1] === want[1] ? pinned[index] : line;
  }).join('\n');
}

// Drift guard for .github/workflows/validate.yml: the whole file matches its pinned text, with only
// the gate command list taken from the file and action pin updates accepted (withPinUpdatesAccepted);
// each command but the last is a plain repository script and the last is the summary check. The
// per-job checks before the whole-file comparison say what moved when they can.
function workflowErrors(source, manifest) {
  const errors = [];
  const raw = source.replace(/\r\n/g, '\n');
  for (const [pattern, label] of FORBIDDEN) if (pattern.test(raw)) errors.push(`validate.yml must not contain ${label}`);
  let commands = null;
  let commandError = null;
  try { commands = gateCommands(raw); }
  catch (error) { commandError = error.message; }
  const text = commands ? withPinUpdatesAccepted(raw, workflowText(manifest, commands)) : raw;
  const jobs = workflowJobs(text);
  if ([...jobs.keys()].join(',') !== JOB_ORDER.join(',')) errors.push(`validate.yml jobs must be exactly ${JOB_ORDER.join(', ')} in that order (found ${[...jobs.keys()].join(', ') || 'none'})`);
  const route = jobs.get('route');
  if (route !== undefined && route !== ROUTE_JOB) errors.push('the route job differs from its pinned text');
  for (const system of SYSTEMS) {
    const job = jobs.get(`tests-${system}`);
    if (job !== undefined && job !== testJobText(system, shardIds(manifest, system))) errors.push(`the tests-${system} job differs from the pinned text for shards ${shardIds(manifest, system).join(', ')}`);
  }
  const hookPack = jobs.get('hook-pack');
  if (hookPack !== undefined && hookPack !== HOOK_PACK_JOB) errors.push('the hook-pack job differs from its pinned text');
  const hookPackWindows = jobs.get('hook-pack-windows');
  if (hookPackWindows !== undefined && hookPackWindows !== HOOK_PACK_WINDOWS_JOB) errors.push('the hook-pack-windows job differs from its pinned text');
  const clockAhead = jobs.get('tests-clock-ahead');
  if (clockAhead !== undefined && clockAhead !== CLOCK_AHEAD_JOB) errors.push('the tests-clock-ahead job differs from its pinned text');
  const issueClosure = jobs.get('issue-closure');
  if (issueClosure !== undefined && issueClosure !== ISSUE_CLOSURE_JOB) errors.push('the issue-closure job differs from its pinned text');
  const gate = jobs.get('gate');
  if (gate !== undefined) {
    const lines = gate.split('\n');
    if (lines.slice(0, GATE_HEADER.length).join('\n') !== GATE_HEADER.join('\n')) errors.push(`the gate job must start with needs: [route, ${TEST_JOBS.join(', ')}], if: \${{ !cancelled() }}, runs-on: ubuntu-latest, timeout-minutes: 15, read-only permissions and its three outputs`);
    const names = lines.filter((line) => /^ {6}- name: /.test(line)).map((line) => line.replace(/^ {6}- name: /, ''));
    if (names.join('|') !== `Checkout|Set up Node|Install dependencies|Find the test legs|Download test summaries|Set up Python|${GATE_STEP}`) errors.push(`the gate job steps must be Checkout, Set up Node, Install dependencies, Find the test legs, Download test summaries, Set up Python, ${GATE_STEP}`);
    if (lines.filter((line) => /^ {8}if:/.test(line)).length) errors.push('no step in the gate job may have a condition');
    if (lines[lines.length - 1].trim() !== GATE_VERIFY_COMMAND) errors.push(`the ${GATE_STEP} step must end with ${GATE_VERIFY_COMMAND}`);
  }
  const aggregate = jobs.get('validate');
  if (aggregate !== undefined) {
    const lines = aggregate.split('\n');
    if (lines.slice(0, AGGREGATE_HEADER.length).join('\n') !== AGGREGATE_HEADER.join('\n')) errors.push(`the validate job must start with needs: [${REQUIRED_JOBS.join(', ')}], if: \${{ !cancelled() }}, runs-on: ubuntu-latest, timeout-minutes: 15 and read-only permissions`);
    const names = lines.filter((line) => /^ {6}- name: /.test(line)).map((line) => line.replace(/^ {6}- name: /, ''));
    if (names.join('|') !== 'Checkout|Set up Node|Download test summaries|Check every job passed') errors.push('the validate job steps must be Checkout, Set up Node, Download test summaries, Check every job passed');
    if (lines.filter((line) => /^ {8}if:/.test(line)).length) errors.push('no step in the validate job may have a condition');
    if (lines[lines.length - 1].trim() !== VERIFY_COMMAND) errors.push(`the validate job must end with ${VERIFY_COMMAND}`);
    if (!/^ {10}TEST_LEGS: \$\{\{ toJSON\(needs\) \}\}$/m.test(aggregate)) errors.push('the validate job must pass TEST_LEGS: ${{ toJSON(needs) }}');
  }
  if (commandError) errors.push(commandError);
  if (commands) {
    for (const command of commands.slice(0, -1)) {
      if (!PLAIN_GATE_COMMAND.test(command)) errors.push(`the ${GATE_STEP} command "${command}" must be a plain node repo/scripts/<name>.cjs line with no shell syntax`);
    }
    if (text !== workflowText(manifest, commands)) errors.push(`validate.yml differs from its pinned text (repo/scripts/ci-test-shards.cjs workflowText); only the ${GATE_STEP} command list and the commit SHA and version comment of a pinned action may change`);
  }
  return errors;
}

module.exports = Object.freeze({
  ENGINE_COMMAND,
  MANIFEST_REL: engine.MANIFEST_REL,
  PIECES,
  UNCLAIMED_IGNORES,
  UNCLAIMED_IGNORES_REL,
  MANIFEST_SCHEMA: engine.MANIFEST_SCHEMA,
  ROOT,
  SUMMARY_SCHEMA: engine.SUMMARY_SCHEMA,
  GATE_VERIFY_COMMAND,
  HOOK_PACK_LINUX_GROUPS,
  HOOK_PACK_WINDOWS_GROUPS,
  JOB_ORDER,
  LEG_SETS,
  REQUIRED_JOBS,
  SKIPS_REL: engine.SKIPS_REL,
  SKIPS_SCHEMA: engine.SKIPS_SCHEMA,
  SYSTEMS,
  TEST_JOBS,
  VERIFY_COMMAND,
  affectedTestFiles: engine.affectedTestFiles,
  assertManifest: engine.assertManifest,
  discoverTestFiles,
  estimateShardSeconds: engine.estimateShardSeconds,
  fileLimit: engine.fileLimit,
  gateCommands,
  loadManifest: engine.loadManifest,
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
  gateJobText,
  testJobCheckNames,
  testJobText,
  workflowText,
  verifyCiSummaries,
  workflowErrors,
  workflowJobs,
});
