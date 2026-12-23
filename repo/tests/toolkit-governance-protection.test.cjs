'use strict';

// Default-branch protection (toolkit-governance-protection.cjs): required checks match the binding
// and are pinned (P1, P2), one workflow job produces each and cannot mask a failure (P3, P4), and
// merge commits only (P5), branches up to date before merging (P6); GitHub unreadable is unverified, never conformant; the ruleset Toolkit
// writes is the one the check accepts; and the check reads only.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const hostile = require('./support/hostile-inputs.cjs');

const AGGREGATE = [
  'name: CI',
  'on:',
  '  pull_request:',
  '  push:',
  '    branches:',
  '      - main',
  'jobs:',
  '  tests:',
  '    runs-on: ubuntu-latest',
  '    strategy:',
  '      matrix:',
  '        shard: [1, 2]',
  '  validate:  # the required check',
  '    needs: [tests]',
  "    if: ${{ always() }}",
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - name: Verify',
  '        env:',
  '          TEST_LEGS: ${{ toJSON(needs) }}',
  '        run: node repo/scripts/run-tests.cjs --verify-ci summaries  # fails unless every leg passed',
  '',
].join('\n');

function repo(t, workflows = { 'ci.yml': AGGREGATE }, remote = 'https://github.com/example-owner/example-repo.git') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-protection-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  childProcess.execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  // A commit starts `git maintenance run --auto --detach`. Where git can detach (Linux), that child
  // outlives the commit and creates and deletes .git/objects/maintenance.lock while P-12 reads the
  // repository, so auto maintenance is off here and no git process runs behind a test.
  for (const [key, value] of [['maintenance.auto', 'false'], ['gc.auto', '0']]) childProcess.execFileSync('git', ['-C', root, 'config', key, value], { windowsHide: true });
  if (remote) childProcess.execFileSync('git', ['-C', root, 'remote', 'add', 'origin', remote], { windowsHide: true });
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  for (const [name, text] of Object.entries(workflows)) fs.writeFileSync(path.join(root, '.github', 'workflows', name), text);
  // The workflows are read at the merged default-branch commit, so the fixture commits them.
  childProcess.execFileSync('git', ['-C', root, 'add', '--all'], { windowsHide: true });
  childProcess.execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'base'], { windowsHide: true });
  return root;
}
const headOf = root => childProcess.execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();

function github({ checks = [{ context: 'validate', integration_id: 15368 }], methods = ['merge'], classic = null, settings = { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true }, own = null, strict = true } = {}) {
  const rules = [];
  if (methods !== null) rules.push({ type: 'pull_request', ruleset_id: 7, parameters: { allowed_merge_methods: methods } });
  if (checks.length) rules.push({ type: 'required_status_checks', ruleset_id: 7, parameters: { strict_required_status_checks_policy: strict, required_status_checks: checks } });
  return () => ({ ok: true, default_branch: 'main', repository: settings, rules, classic, toolkit_ruleset: own });
}

function check(root, reader = github(), extra = {}) {
  return protection.defaultBranchProtection(root, { requiredChecks: ['validate'], reader, commit: headOf(root), ...extra });
}

function statuses(result) {
  return Object.fromEntries(Object.entries(result.checks).map(([id, entry]) => [id, entry.status]).sort());
}

test('P-01: binding checks required, pinned, one producer, aggregate reads its needs, merge only: conformant', (t) => {
  const result = check(repo(t));
  assert.equal(result.status, 'conformant');
  assert.deepEqual(statuses(result), { P1: 'ok', P2: 'ok', P3: 'ok', P4: 'ok', P5: 'ok', P6: 'ok', P7: 'ok' });
});

test('P-02: P1 drifts on a missing or an extra required check, from rulesets or classic protection', (t) => {
  const root = repo(t);
  assert.deepEqual(check(root, github({ checks: [] })).checks.P1.missing, ['validate']);
  const extra = check(root, github({ checks: [{ context: 'validate', integration_id: 15368 }, { context: 'lint', integration_id: 15368 }] }));
  assert.equal(extra.status, 'drift');
  assert.deepEqual(extra.checks.P1.extra, ['lint']);
  // Classic branch protection is read and merged with the rulesets.
  const classic = check(root, github({ checks: [], classic: { checks: [{ context: 'validate', app_id: 15368 }] } }));
  assert.equal(classic.checks.P1.status, 'ok');
  const classicExtra = check(root, github({ classic: { checks: [{ context: 'build', app_id: 15368 }] } }));
  assert.deepEqual(classicExtra.checks.P1.extra, ['build']);
});

test('P-03: P2 drifts on a required check that any source can satisfy', (t) => {
  const root = repo(t);
  const unpinned = check(root, github({ checks: [{ context: 'validate' }] }));
  assert.equal(unpinned.checks.P2.status, 'drift');
  assert.match(unpinned.checks.P2.details[0], /"validate" \(ruleset 7\) is not pinned/);
  // Pinned in a ruleset but unpinned in classic protection is still unpinned.
  const mixed = check(root, github({ classic: { checks: [{ context: 'validate', app_id: null }] } }));
  assert.equal(mixed.checks.P2.status, 'drift');
});

test('P-04: P3 drifts when no job or several jobs produce the required name', (t) => {
  const none = check(repo(t, { 'ci.yml': AGGREGATE.replace('  validate:  # the required check', '  verify:') }));
  assert.equal(none.checks.P3.status, 'drift');
  assert.match(none.checks.P3.details[0], /no workflow job is named "validate"/);
  const twice = check(repo(t, { 'ci.yml': AGGREGATE, 'other.yml': 'on: [pull_request]\njobs:\n  lint:\n    name: "validate"\n    runs-on: ubuntu-latest\n' }));
  assert.equal(twice.checks.P3.status, 'drift');
  assert.match(twice.checks.P3.details[0], /produced by 2 jobs/);
  // A job named by an expression, a matrix job or a reusable workflow call is not a producer of the plain name.
  const dynamic = check(repo(t, { 'ci.yml': 'on: pull_request\njobs:\n  a:\n    name: validate ${{ matrix.os }}\n  validate:\n    strategy:\n      matrix:\n        os: [x]\n  b:\n    name: validate\n    uses: ./.github/workflows/x.yml\n' }));
  assert.match(dynamic.checks.P3.details[0], /no workflow job is named "validate"/);
});

test('P-05: P4 drifts on path filters, a branch filter leaving out the default branch, no pull request trigger, or needs without always()', (t) => {
  const cases = [
    [AGGREGATE.replace('  pull_request:', '  pull_request:\n    paths:\n      - src/**'), /path filter/],
    [AGGREGATE.replace('  pull_request:', '  pull_request:\n    paths-ignore: [docs/**]'), /path filter/],
    [AGGREGATE.replace('  pull_request:', '  pull_request:\n    branches: [release/*]'), /branch filter leaves out main/],
    [AGGREGATE.replace('  pull_request:', '  pull_request:\n    branches-ignore: [main]'), /ignores main/],
    [AGGREGATE.replace('  pull_request:\n', ''), /does not run on pull requests/],
    [AGGREGATE.replace("    if: ${{ always() }}\n", ''), /without `if: always\(\)`/],
    [AGGREGATE.replace("    if: ${{ always() }}", "    if: success()"), /job condition other than/],
  ];
  for (const [text, pattern] of cases) {
    const result = check(repo(t, { 'ci.yml': text }));
    assert.equal(result.checks.P4.status, 'drift', String(pattern));
    assert.match(result.checks.P4.details.join('\n'), pattern);
  }
  // A branch filter that includes the default branch, inline event lists and !cancelled() are fine.
  for (const text of [
    AGGREGATE.replace('  pull_request:', '  pull_request:\n    branches: [main, "release/**"]'),
    AGGREGATE.replace('  pull_request:', '  pull_request:\n    branches: ["**"]'),
    AGGREGATE.replace("${{ always() }}", '${{ !cancelled() }}'),
    'on: [push, pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n',
  ]) assert.equal(check(repo(t, { 'ci.yml': text })).checks.P4.status, 'ok', text);
});

test('P-06: an aggregate is verified only when a step passes toJSON(needs) to a declared aggregate command', (t) => {
  const unverified = [
    AGGREGATE.replace('${{ toJSON(needs) }}', 'fixed'),
    // Reading one result is not proof that the job fails on it.
    AGGREGATE.replace('${{ toJSON(needs) }}', '${{ needs.tests.result }}'),
    // Another command, or the aggregate command only echoed or in a comment.
    AGGREGATE.replace('node repo/scripts/run-tests.cjs --verify-ci summaries  # fails unless every leg passed', 'node verify.cjs'),
    AGGREGATE.replace('node repo/scripts/run-tests.cjs --verify-ci summaries', 'echo node run-tests.cjs --verify-ci'),
    AGGREGATE.replace('node repo/scripts/run-tests.cjs --verify-ci summaries  # fails unless every leg passed', 'echo ok  # node run-tests.cjs --verify-ci'),
  ];
  for (const text of unverified) {
    const result = check(repo(t, { 'ci.yml': text }));
    assert.equal(result.checks.P4.status, 'unverified', text);
    assert.equal(result.status, 'unverified', text);
  }
  // Job-level env and a multi-line run script both count.
  const jobEnv = AGGREGATE.replace("    runs-on: ubuntu-latest\n    steps:\n      - name: Verify\n        env:\n          TEST_LEGS: ${{ toJSON(needs) }}\n        run: node repo/scripts/run-tests.cjs --verify-ci summaries  # fails unless every leg passed",
    "    runs-on: ubuntu-latest\n    env:\n      TEST_LEGS: ${{ toJSON(needs) }}\n    steps:\n      - run: |\n          node repo/scripts/validate-toolkit.cjs\n          node repo/scripts/run-tests.cjs --verify-ci \"$RUNNER_TEMP/s\"");
  assert.notEqual(jobEnv, AGGREGATE);
  assert.equal(check(repo(t, { 'ci.yml': jobEnv })).checks.P4.status, 'ok');
});

test('P-13: a passing required check can never hide a failed, skipped or missing job', (t) => {
  const Q = "'";
  const two = (validate) => ['on:', '  pull_request:', 'jobs:', '  tests:', '    runs-on: ubuntu-latest', '  validate:', ...validate, '    runs-on: ubuntu-latest', ''].join('\n');
  const steps = (run) => ['    steps:', `      - run: ${run}`];
  const verdict = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main');
  const cases = [
    // A: needs plus a longer condition: a failed test leg skips validate, which reports success.
    ['A', two(['    needs: [tests]', `    if: always() && needs.tests.result == ${Q}success${Q}`, ...steps('echo ok')]), 'P4', 'drift'],
    // B: always() and reads the needs, but nothing fails on them.
    ['B', two(['    needs: [tests]', '    if: ${{ always() }}', ...steps('echo "${{ toJSON(needs) }}"')]), 'P4', 'unverified'],
    // C: no needs, but skipped on every pull request.
    ['C', two([`    if: github.event_name == ${Q}push${Q}`, ...steps('echo ok')]), 'P4', 'drift'],
    // D: always() inside a longer condition that skips pull requests.
    ['D', two(['    needs: [tests]', `    if: always() && github.event_name == ${Q}push${Q}`, ...steps('node run-tests.cjs --verify-ci')]), 'P4', 'drift'],
    // E: the aggregate only named in a comment.
    ['E', two(['    needs: [tests]', '    if: always()', ...steps('echo done  # needs.tests.result')]), 'P4', 'unverified'],
    // F: a block-scalar condition is read, not mistaken for a missing always().
    ['F', two(['    needs: [tests]', '    if: |', '      always()', '    env:', '      TEST_LEGS: ${{ toJSON(needs) }}', ...steps('node repo/scripts/run-tests.cjs --verify-ci s')]), 'P4', 'ok'],
    ['F2', two(['    if: >', `      github.event_name == ${Q}push${Q}`, ...steps('echo ok')]), 'P4', 'drift'],
  ];
  for (const [id, text, check, status] of cases) assert.equal(verdict(text)[check].status, status, id);
  // G: a job named by an expression elsewhere could post the same check: P3 unverified, never ok.
  const one = 'on: [pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n';
  const dispatch = 'on:\n  workflow_dispatch:\n    inputs:\n      check:\n        type: string\njobs:\n  post:\n    name: ${{ inputs.check }}\n    runs-on: ubuntu-latest\n';
  const g = protection.producerVerdict(['validate'], [{ file: 'a.yml', workflow: protection.readWorkflow(one) }, { file: 'b.yml', workflow: protection.readWorkflow(dispatch) }], 'main');
  assert.equal(g.P3.status, 'unverified');
  assert.match(g.P3.details[0], /b\.yml post is named by an expression that could produce "validate"/);
  // An expression name that cannot produce the check is not counted.
  const shard = 'on: [pull_request]\njobs:\n  t:\n    name: tests-linux (${{ matrix.shard }})\n    strategy:\n      matrix:\n        shard: [1]\n';
  assert.equal(protection.producerVerdict(['validate'], [{ file: 'a.yml', workflow: protection.readWorkflow(one) }, { file: 'c.yml', workflow: protection.readWorkflow(shard) }], 'main').P3.status, 'ok');
  // Positive: plain job, always() and !cancelled() in either spelling, with the aggregate.
  for (const condition of ['always()', '${{ always() }}', '${{ !cancelled() }}', '"!cancelled()"']) {
    const text = two(['    needs: [tests]', `    if: ${condition}`, '    env:', '      TEST_LEGS: ${{ toJSON(needs) }}', ...steps('node repo/scripts/run-tests.cjs --verify-ci s')]);
    assert.equal(verdict(text).P4.status, 'ok', condition);
  }
  // Unquoted `!cancelled()` is a YAML tag, not the expression: outside the subset, so unverified.
  assert.equal(verdict(two(['    needs: [tests]', '    if: !cancelled()', '    env:', '      TEST_LEGS: ${{ toJSON(needs) }}', ...steps('node repo/scripts/run-tests.cjs --verify-ci s')])).P4.status, 'unverified');
  assert.equal(verdict(one).P4.status, 'ok');
});

test('P-18: a types list masks nothing only when it keeps opened, synchronize and reopened', () => {
  const verdict = types => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(['on:', '  pull_request:', ...types, 'jobs:', '  validate:', '    runs-on: ubuntu-latest', '    steps:', '      - run: echo ok', ''].join('\n')) }], 'main').P4.status;
  assert.equal(verdict(['    types: [opened, edited, reopened, synchronize]']), 'ok');
  assert.equal(verdict(['    types:', '      - opened', '      - synchronize', '      - reopened']), 'ok');
  for (const types of [['    types: [opened, edited]'], ['    types: opened'], ['    types: [opened, synchronize]'], ['    types: [opened, reopened]'], ['    types: [synchronize, reopened, edited]'], ['    types: [opened, synchronize, reopened, "${{ inputs.t }}"]'], ['    types: [Opened, Synchronize, Reopened]']]) {
    assert.equal(verdict(types), 'unverified', types.join(' '));
  }
  // This repository's own required check and the personal-data template.
  for (const [file, check] of [['.github/workflows/validate.yml', 'validate'], ['.github/workflows/toolkit-tests.yml', 'tests'], ['skills/secure-ci-cd/templates/github-actions/personal-data-guard.yml', 'personal-data']]) {
    const workflow = protection.readWorkflow(fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8'));
    assert.equal(protection.producerVerdict([check], [{ file, workflow }], 'main').P4.status, 'ok', file);
  }
});

test('P-14: the aggregate step counts only when its exit code is the step result and it gets the needs results', () => {
  const Q = "'";
  const verdict = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main').P4;
  const job = ({ jobLines = [], stepLines = [], env = ['        env:', '          TEST_LEGS: ${{ toJSON(needs) }}'], run = ['        run: node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/s"'], top = [] } = {}) => [
    ...top, 'on:', '  pull_request:', 'jobs:', '  tests:', '    runs-on: ubuntu-latest', '  validate:', '    needs: [tests]', '    if: ${{ always() }}', '    runs-on: ubuntu-latest', ...jobLines,
    '    steps:', '      - uses: actions/checkout@v4', '      - name: Verify', ...stepLines, ...env, ...run, ''].join('\n');
  // The real shape passes: several plain node lines, the aggregate last.
  assert.equal(verdict(job({ run: ['        run: |', '          node repo/scripts/validate-toolkit.cjs', '          node repo/scripts/sync-repo-doc-contract.cjs --check', '          node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/s"'] })).status, 'ok');
  assert.equal(verdict(job({ jobLines: ['    env:', '      TEST_LEGS: ${{ toJSON(needs) }}'], env: [] })).status, 'ok');
  assert.equal(verdict(job({ stepLines: ['        shell: bash', '        continue-on-error: false'] })).status, 'ok');
  // The job-results check counts too: it fails unless every needed job succeeded.
  assert.equal(verdict(job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs validate'] })).status, 'ok');
  assert.equal(verdict(job({ run: ['        run: |', '          node repo/scripts/validate-toolkit.cjs', '          node repo/scripts/run-tests.cjs --verify-jobs tests'] })).status, 'ok');
  // Every route below can let the step pass while a needed job failed, so none is verified.
  const mustFail = {
    'or true': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-ci s || true'] }),
    'semicolon exit': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-ci s; exit 0'] }),
    'not last': job({ run: ['        run: |', '          node repo/scripts/run-tests.cjs --verify-ci s', '          node repo/scripts/validate-toolkit.cjs'] }),
    'exit after': job({ run: ['        run: |', '          node repo/scripts/run-tests.cjs --verify-ci s', '          exit 0'] }),
    'heredoc': job({ run: ['        run: |', '          cat <<EOF', '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'set +e': job({ run: ['        run: |', '          set +e', '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'trap': job({ run: ['        run: |', `          trap ${Q}exit 0${Q} EXIT`, '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'function': job({ run: ['        run: |', '          node() { true; }', '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'path export': job({ run: ['        run: |', '          export PATH=/tmp/fake:$PATH', '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'continuation': job({ run: ['        run: |', '          true || \\', '          node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'folded block': job({ run: ['        run: >', '          node repo/scripts/run-tests.cjs --verify-ci s', '          || true'] }),
    'folded plain scalar': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-ci s', '          || true'] }),
    'expression in script': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-ci ${{ inputs.dir }}'] }),
    'any path': job({ run: ['        run: node /tmp/run-tests.cjs --verify-ci s'] }),
    'relative path': job({ run: ['        run: node ../repo/scripts/run-tests.cjs --verify-ci s'] }),
    'echoed': job({ run: ['        run: echo node repo/scripts/run-tests.cjs --verify-ci s'] }),
    'step if': job({ stepLines: [`        if: github.event_name == ${Q}push${Q}`] }),
    'step if always': job({ stepLines: ['        if: always()'] }),
    'step continue-on-error': job({ stepLines: ['        continue-on-error: true'] }),
    'step continue-on-error expression': job({ stepLines: ['        continue-on-error: ${{ true }}'] }),
    'job continue-on-error': job({ jobLines: ['    continue-on-error: true'] }),
    'custom shell': job({ stepLines: ['        shell: bash {0}'] }),
    'python shell': job({ stepLines: ['        shell: python {0}'] }),
    'job default shell': job({ jobLines: ['    defaults:', '      run:', `        shell: sh -c ${Q}exit 0${Q} {0}`] }),
    'workflow default shell': job({ top: ['defaults:', '  run:', '    shell: cmd'] }),
    'working-directory': job({ stepLines: ['        working-directory: elsewhere'] }),
    'default working-directory': job({ jobLines: ['    defaults:', '      run:', '        working-directory: elsewhere'] }),
    'hard-coded legs': job({ env: ['        env:', `          TEST_LEGS: ${Q}{}${Q}`, '          OTHER: ${{ toJSON(needs) }}'] }),
    'legs under another name': job({ env: ['        env:', '          LEGS: ${{ toJSON(needs) }}'] }),
    'step overrides job legs': job({ jobLines: ['    env:', '      TEST_LEGS: ${{ toJSON(needs) }}'], env: ['        env:', '          TEST_LEGS: x'] }),
    'legs in a longer expression': job({ env: ['        env:', `          TEST_LEGS: \${{ toJSON(needs) }}x`] }),
    'no legs': job({ env: [] }),
    'node options': job({ env: ['        env:', '          TEST_LEGS: ${{ toJSON(needs) }}', '          NODE_OPTIONS: --require ./x.cjs'] }),
    'workflow path env': job({ top: ['env:', '  PATH: /tmp/fake'] }),
    'bash env': job({ jobLines: ['    env:', '      BASH_ENV: ./x.sh'] }),
    'github env write': job({ stepLines: [], run: ['        run: node repo/scripts/run-tests.cjs --verify-ci s'] }).replace('      - uses: actions/checkout@v4', '      - uses: actions/checkout@v4\n      - run: echo "NODE_OPTIONS=--require ./x.cjs" >> "$GITHUB_ENV"'),
    'aggregate in a uses step': job({ stepLines: ['        uses: ./x'] }),
    'flow env': job({ env: ['        env: {TEST_LEGS: "${{ toJSON(needs) }}"}'] }),
    'jobs check or true': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs validate || true'] }),
    'jobs check without a set': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs'] }),
    'jobs check with two sets': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs validate tests'] }),
    'jobs check set from an expression': job({ run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs ${{ inputs.set }}'] }),
    'jobs check not last': job({ run: ['        run: |', '          node repo/scripts/run-tests.cjs --verify-jobs validate', '          node repo/scripts/validate-toolkit.cjs'] }),
    'jobs check without legs': job({ env: [], run: ['        run: node repo/scripts/run-tests.cjs --verify-jobs validate'] }),
  };
  // Each route fails for its own reason, not by accident.
  const reasons = {
    'or true': /no step ends with/, 'semicolon exit': /no step ends with/, 'not last': /no step ends with/, 'exit after': /no step ends with/,
    'heredoc': /not a plain node command/, 'set +e': /not a plain node command/, 'trap': /not a plain node command/, 'function': /not a plain node command/,
    'path export': /not a plain node command/, 'continuation': /not a plain node command/, 'folded block': /no step ends with/,
    'folded plain scalar': /continues the value above it/, 'expression in script': /no step ends with/, 'any path': /no step ends with/,
    'relative path': /no step ends with/, 'echoed': /no step ends with/, 'step if': /has its own `if`/, 'step if always': /has its own `if`/,
    'step continue-on-error': /aggregate step has continue-on-error/, 'step continue-on-error expression': /aggregate step has continue-on-error/,
    'job continue-on-error': /job has continue-on-error/, 'custom shell': /shell "bash \{0\}"/, 'python shell': /shell "python \{0\}"/,
    'job default shell': /shell "sh -c/, 'workflow default shell': /shell "cmd"/, 'working-directory': /sets working-directory/,
    'default working-directory': /working-directory default/, 'hard-coded legs': /does not get TEST_LEGS/, 'legs under another name': /does not get TEST_LEGS/,
    'step overrides job legs': /does not get TEST_LEGS/, 'legs in a longer expression': /does not get TEST_LEGS/, 'no legs': /does not get TEST_LEGS/,
    'node options': /NODE_OPTIONS is set/, 'workflow path env': /PATH is set/, 'bash env': /BASH_ENV is set/, 'github env write': /writes GITHUB_ENV/,
    'aggregate in a uses step': /no step ends with/, 'flow env': /outside the YAML subset/,
    'jobs check or true': /no step ends with/, 'jobs check without a set': /no step ends with/, 'jobs check with two sets': /no step ends with/,
    'jobs check set from an expression': /no step ends with/, 'jobs check not last': /no step ends with/, 'jobs check without legs': /does not get TEST_LEGS/,
  };
  assert.deepEqual(Object.keys(reasons).sort(), Object.keys(mustFail).sort());
  for (const [name, text] of Object.entries(mustFail)) {
    const result = verdict(text);
    assert.equal(result.status, 'unverified', name);
    assert.match(result.details.join('\n'), reasons[name], name);
  }
});

test('P-17: the reader is default-deny: YAML outside its plain subset is unverified, and present-but-unreadable fields count as set', () => {
  const Q = "'";
  const verdicts = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main');
  const head = ['on:', '  pull_request:', 'jobs:', '  tests:', '    runs-on: ubuntu-latest', '  validate:', '    needs: [tests]', '    if: ${{ always() }}', '    runs-on: ubuntu-latest'];
  const aggregate = (stepLines = [], jobLines = []) => [...head, ...jobLines, '    steps:', '      - name: Verify', ...stepLines, '        env:', '          TEST_LEGS: ${{ toJSON(needs) }}', '        run: node repo/scripts/run-tests.cjs --verify-ci s', ''].join('\n');
  assert.equal(verdicts(aggregate()).P4.status, 'ok');
  assert.equal(verdicts(`---\n${aggregate()}`).P4.status, 'ok', 'a single leading document marker');
  assert.equal(verdicts(aggregate().replace(/\n/g, '\r\n')).P4.status, 'ok', 'CRLF line ends');
  const outside = {
    // s1-s5: the value on the next line, or folded onto it.
    s1: aggregate(['        continue-on-error:', '          true']),
    s2: aggregate(['        shell: sh -c', '          true {0}']),
    s3: aggregate(['        continue-on-error:', '          ${{ true }}']),
    s4: aggregate([], ['    defaults:', '      run:', '        shell: sh -c', '          true {0}']),
    s5: aggregate([], ['    continue-on-error:', '      true']),
    // Anchors, tags and explicit keys.
    k1: aggregate([`        &a if: github.event_name == ${Q}push${Q}`]),
    k2: aggregate(['        &a continue-on-error: true']),
    k3: aggregate([`        !!str if: github.event_name == ${Q}push${Q}`]),
    k4: aggregate(['        !!str continue-on-error: true']),
    k5: aggregate(['        ? if', `        : github.event_name == ${Q}push${Q}`]),
    k6: aggregate(['        ? continue-on-error', '        : true']),
    k8: aggregate([], ['    &a continue-on-error: true']),
    k9: aggregate([`        &s shell: sh -c ${Q}exit 0${Q} {0}`]),
    alias: [...head.slice(0, 7), '    if: *cond', '    runs-on: ubuntu-latest', ''].join('\n'),
    'dotted anchor': ['x: &f.1', '  paths: [docs/**]', 'on:', '  pull_request: *f.1', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n'),
    'merge key': aggregate(['        <<: *base']),
    // A lone CR joins a line onto the one before it.
    c1: aggregate(['        name: x\r        continue-on-error: true']),
    c2: aggregate([`        name: x\r        if: github.event_name == ${Q}push${Q}`]),
    // Flow style.
    fl1: ['on:', '  pull_request: {paths: [src/**]}', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n'),
    fl2: aggregate().replace('      - name: Verify', '      - {run: "echo NODE_OPTIONS=--require ./x.cjs >> $GITHUB_ENV"}\n      - name: Verify'),
    // Duplicate keys and more than one document.
    d1: aggregate([], [`    if: github.event_name == ${Q}push${Q}`]),
    d2: aggregate(['        run: echo ok']),
    d3: aggregate(['        continue-on-error: false', '        continue-on-error: true']),
    d6: `${aggregate()}jobs:\n  other:\n    runs-on: ubuntu-latest\n`,
    m1: `${aggregate()}---\non: [push]\n`,
    // Lines the old reader skipped.
    o1: aggregate().replace('      - name: Verify', '      -   name: Verify'),
    o3: aggregate().replace('      - name: Verify', '      -\n        name: Verify'),
    n9b: aggregate().replace('--verify-ci s', '--verify-ci s\t|| true'),
    n9c: aggregate(['        \tcontinue-on-error: true']),
    'multi-line quoted': aggregate(['        shell: "sh -c', '          true {0}"']),
    'flow list with a mapping': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [{a: b}]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'directive': `%YAML 1.2\n${aggregate()}`,
    'unicode line break': aggregate(['        name: x\u2028        continue-on-error: true']),
  };
  for (const [name, text] of Object.entries(outside)) {
    const result = verdicts(text);
    assert.notEqual(result.P4.status, 'ok', name);
    assert.notEqual(result.P3.status, 'ok', name);
    assert.match([...result.P3.details, ...result.P4.details].join('\n'), /outside the YAML subset/, name);
  }
  // p3: a hidden second producer through an explicit key leaves P3 unverified, never ok.
  const hidden = ['on: [pull_request]', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', '  other:', '    ? name', '    : validate', ''].join('\n');
  assert.equal(verdicts(hidden).P3.status, 'unverified');
  // An unreadable workflow never turns "no producer" into drift: it is unverified.
  assert.equal(verdicts('on: [pull_request]\njobs:\n  validate: {runs-on: x}\n').P3.status, 'unverified');
  // A field present with no value counts as set.
  assert.equal(verdicts(aggregate(['        continue-on-error:'])).P4.status, 'unverified', 'null step continue-on-error');
  assert.equal(verdicts(aggregate([], ['    continue-on-error:'])).P4.status, 'unverified', 'null job continue-on-error');
  assert.equal(verdicts(aggregate(['        shell:'])).P4.status, 'unverified', 'null shell');
  assert.equal(verdicts(aggregate([], ['    defaults:', '      run:', '        shell:'])).P4.status, 'unverified', 'null default shell');
  // b1: a "!" branch pattern is not evaluated, so the trigger is unverified.
  const negated = ['on:', '  pull_request:', '    branches: ["**", "!main"]', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(verdicts(negated).P4.status, 'unverified');
  // A space other than ASCII space before "#" is not a comment in YAML, so bash runs what follows.
  for (const space of ['\u00a0', '\u3000', '\ufeff', '\u2003', '\u202f', '\u200b', '\v']) {
    const forms = {
      plain: aggregate().replace('--verify-ci s', `--verify-ci s${space}#|| true`),
      literal: aggregate().replace('        run: node repo/scripts/run-tests.cjs --verify-ci s', `        run: |\n          node repo/scripts/run-tests.cjs --verify-ci s${space}#|| true`),
      name: aggregate().replace('      - name: Verify', `      - name: Verify${space}#x`),
    };
    for (const [form, text] of Object.entries(forms)) {
      const result = verdicts(text);
      assert.equal(result.P4.status, 'unverified', `${JSON.stringify(space)} ${form}`);
      assert.match(result.P4.details.join('\n'), /other than printable ASCII/, `${JSON.stringify(space)} ${form}`);
    }
  }
  // Comments are held to printable ASCII too: YAML 1.1 parsers end a comment at NEL, LS or PS, so
  // what follows would be read as a key (also on a comment-like line inside a block scalar).
  assert.equal(verdicts(`# plain comment\n${aggregate()}`).P4.status, 'ok', 'ASCII comment');
  for (const ch of ['\u0085', '\u2028', '\u2029', '\u0001', '\u007f', '\u00e9']) {
    const forms = {
      comment: aggregate([`        # note${ch}        continue-on-error: true`]),
      'top comment': `# note${ch}x: y\n${aggregate()}`,
      'comment-like run line': aggregate().replace('        run: node repo/scripts/run-tests.cjs --verify-ci s', `        run: |\n          # note${ch}        continue-on-error: true\n          node repo/scripts/run-tests.cjs --verify-ci s`),
    };
    for (const [form, text] of Object.entries(forms)) {
      const result = verdicts(text);
      assert.equal(result.P4.status, 'unverified', `${JSON.stringify(ch)} ${form}`);
      assert.match(result.P4.details.join('\n'), /other than printable ASCII/, `${JSON.stringify(ch)} ${form}`);
    }
  }
  // Every YAML null spelling of a job name is no name, never a literal one; a quoted "null" is a name.
  const named = value => ['on: [pull_request]', 'jobs:', '  fast:', `    name: ${value}`, '    runs-on: ubuntu-latest', ''].join('\n');
  const plainProducer = ['on: [pull_request]', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n');
  const pair = (first, second) => protection.producerVerdict(['validate'], [{ file: 'a.yml', workflow: protection.readWorkflow(first) }, { file: 'b.yml', workflow: protection.readWorkflow(second) }], 'main');
  for (const spelling of ['~', 'null', 'Null', 'NULL']) assert.equal(pair(plainProducer, named(spelling)).P3.status, 'unverified', `name: ${spelling}`);
  assert.equal(pair(plainProducer, named('"null"')).P3.status, 'ok', 'quoted "null" is a real name');
  // Shapes GitHub itself rejects are outside the subset.
  for (const [name, text] of Object.entries({
    'block first line deeper than a later line': aggregate().replace('        run: node repo/scripts/run-tests.cjs --verify-ci s', '        run: |\n            node a.cjs\n          node repo/scripts/run-tests.cjs --verify-ci s'),
    'indented document then a column-0 key': `  on: [pull_request]\n  jobs:\n    validate:\n      runs-on: ubuntu-latest\nname: x\n`,
    'lone ~ in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [~]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'lone - in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [-]', '    runs-on: ubuntu-latest', ''].join('\n'),
  })) {
    const result = verdicts(text);
    assert.equal(result.P4.status, 'unverified', name);
    assert.match(result.P4.details.join('\n'), /outside the YAML subset/, name);
  }
  // A plain or quoted `on` is the trigger; a `true` key, plain or quoted, is not.
  for (const key of ['on', '"on"', "'on'"]) assert.equal(verdicts(aggregate().replace(/^on:/, `${key}:`)).P4.status, 'ok', `${key} is the trigger`);
  for (const key of ['true', '"true"']) assert.notEqual(verdicts(aggregate().replace(/^on:/, `${key}:`)).P4.status, 'ok', `${key} is not on`);
  // A leading `---` before an indented document hides nothing: a second producer there is seen.
  const indentedDoc = text => text.replace(/^(?=.)/gm, '  ');
  assert.equal(verdicts(`---\n${indentedDoc(aggregate())}`).P4.status, 'ok', '--- then an indented document');
  assert.equal(pair(plainProducer, `---\n${indentedDoc(plainProducer)}`).P3.status, 'drift', '--- then an indented second producer');
  // A YAML null in a flow list is not a job name; a whitespace-only line deeper than a block's first
  // content line sets the block's indent for some parsers, so it is outside the subset.
  for (const [name, text] of Object.entries({
    'null in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [tests, null]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'Null in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [Null]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'NULL in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [NULL]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'deep blank line opening a block': aggregate().replace('        run: node repo/scripts/run-tests.cjs --verify-ci s', '        run: |\n              \n          node repo/scripts/run-tests.cjs --verify-ci s'),
  })) {
    const result = verdicts(text);
    assert.equal(result.P4.status, 'unverified', name);
    assert.match(result.P4.details.join('\n'), /outside the YAML subset/, name);
  }
  assert.equal(verdicts(aggregate().replace('        run: node repo/scripts/run-tests.cjs --verify-ci s', '        run: |\n\n          node repo/scripts/run-tests.cjs --verify-ci s')).P4.status, 'ok', 'an empty line opening a block');
  // A byte order mark is removed before both checking and reading: a sole workflow reads in full,
  // and a second workflow that also produces the check is seen (two producers: drift).
  const bom = '\ufeff';
  assert.equal(verdicts(`${bom}${aggregate()}`).P4.status, 'ok', 'BOM, sole workflow');
  const two = (first, second) => protection.producerVerdict(['validate'], [{ file: 'a.yml', workflow: protection.readWorkflow(first) }, { file: 'b.yml', workflow: protection.readWorkflow(second) }], 'main');
  const plain = ['on: [pull_request]', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(two(plain, `${bom}name: Fast\n${plain}`).P3.status, 'drift', 'BOM, second producer');
  // Block scalars are read only for run, if, shell and continue-on-error; a block or empty job name is never a guess.
  const blockName = ['on: [pull_request]', 'jobs:', '  fast:', '    name: >-', '      validate', '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(two(plain, blockName).P3.status, 'unverified', 'block-scalar name');
  assert.match(two(plain, blockName).P3.details.join('\n'), /gives "name" a block scalar/);
  const emptyName = ['on: [pull_request]', 'jobs:', '  fast:', '    name: ""', '    runs-on: ubuntu-latest', ''].join('\n');
  assert.equal(two(plain, emptyName).P3.status, 'unverified', 'empty name');
  for (const [name, text] of Object.entries({
    'steps as a block scalar': aggregate().replace('    steps:\n', '    steps: |\n'),
    'branch filter as a block scalar': ['on:', '  pull_request:', '    branches-ignore: >-', '      main', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n'),
    'key between indents': aggregate().replace('          TEST_LEGS: ${{ toJSON(needs) }}', '          TEST_LEGS: ${{ toJSON(needs) }}\n       continue-on-error: true'),
    'key deeper than its mapping': aggregate(['          continue-on-error: true']),
    'item outside a list': aggregate().replace('    runs-on: ubuntu-latest\n    steps:', '    runs-on: ubuntu-latest\n      - x\n    steps:'),
    'alias in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [*x]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'reserved character in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [@x]', '    runs-on: ubuntu-latest', ''].join('\n'),
    'dash item in a flow list': ['on: [pull_request]', 'jobs:', '  validate:', '    needs: [- tests]', '    runs-on: ubuntu-latest', ''].join('\n'),
  })) assert.notEqual(verdicts(text).P4.status, 'ok', name);
  // A plain scalar steps value is not a list.
  assert.equal(verdicts(aggregate().replace(/    steps:\n[\s\S]*$/, '    steps: none\n')).P4.status, 'unverified', 'steps as a scalar');
  // Activity types can leave ordinary pull requests out: unverified.
  assert.equal(verdicts(['on:', '  pull_request:', '    types: [labeled]', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n')).P4.status, 'unverified', 'types');
  // An indentless list of events is read, so a pull request trigger there is seen.
  assert.equal(verdicts(['on:', '- pull_request', 'jobs:', '  validate:', '    runs-on: ubuntu-latest', ''].join('\n')).P4.status, 'ok', 'indentless on');
  // An indentless steps list (GitHub's starter style) is read, so its steps are checked like any others.
  const indentless = text => text.replace(/\n {6}- name: Verify\n((?: {8}.*\n)*)/, (_, rest) => `\n    - name: Verify\n${rest.replace(/^ {2}/gm, '')}`);
  assert.match(indentless(aggregate()), /\n    steps:\n    - name: Verify\n      env:/, 'indentless fixture');
  assert.equal(verdicts(indentless(aggregate())).P4.status, 'ok', 'indentless steps');
  assert.equal(protection.readWorkflow(indentless(aggregate())).jobs.find(job => job.key === 'validate').steps.length, 1, 'indentless steps are read');
  assert.equal(verdicts(indentless(aggregate(['        continue-on-error: true']))).P4.status, 'unverified', 'indentless step continue-on-error');
  assert.equal(verdicts(indentless(aggregate(['        shell: python']))).P4.status, 'unverified', 'indentless step shell');
  const extraStep = indentless(aggregate()).replace('    - name: Verify', '    - run: echo NODE_OPTIONS=x >> $GITHUB_ENV\n    - name: Verify');
  assert.equal(verdicts(extraStep).P4.status, 'unverified', 'indentless GITHUB_ENV step');
  // continue-on-error is off only as the plain false; a quoted or block false is a string, so set.
  assert.equal(verdicts(aggregate(['        continue-on-error: false'])).P4.status, 'ok', 'plain false');
  for (const lines of [["        continue-on-error: 'false'"], ['        continue-on-error: "false"'], ['        continue-on-error: |', '          false'], ['        continue-on-error: >-', '          false']]) {
    assert.equal(verdicts(aggregate(lines)).P4.status, 'unverified', lines.join(' '));
  }
  assert.equal(verdicts(aggregate([], ["    continue-on-error: 'false'"])).P4.status, 'unverified', 'quoted false on the job');
  // Long runs of spaces are read in linear time.
  const spaces = ' '.repeat(200000);
  const long = [`on: [pull_request]${spaces}\njobs:\n  validate:\n    name: a${spaces}b\n    runs-on: x${spaces}#${spaces}\n`, aggregate().replace('--verify-ci s', `--verify-ci${spaces}s${spaces}!`)];
  hostile.quick(assert, () => long.forEach(text => verdicts(text)), long.join(''), 2000);
  // This repository's own workflows are inside the subset.
  const root = path.join(__dirname, '..', '..', '.github', 'workflows');
  for (const name of fs.readdirSync(root).filter(file => /\.ya?ml$/.test(file))) assert.deepEqual(protection.readWorkflow(fs.readFileSync(path.join(root, name), 'utf8')).problems, [], name);
  // So are the workflow templates the skills ship.
  for (const file of ['skills/secure-ci-cd/templates/github-actions/personal-data-guard.yml', 'skills/skill-product-review/templates/ci/generated-surface-check.template.yml', 'skills/skill-product-review/templates/ci/read-only-publication-validation.template.yml']) {
    assert.deepEqual(protection.readWorkflow(fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8')).problems, [], file);
  }
});

test('P-19: the shared hostile inputs are unverified, except the shapes the reader decodes exactly as YAML does', () => {
  const verdicts = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main');
  const accepts = text => verdicts(text).P4.status === 'ok';
  assert.equal(accepts(AGGREGATE), true, 'the base workflow is conformant');
  // A case goes into the aggregate step's mapping, or at the start or the end of the document. A
  // name case names a second, push-only job beside a job that has the name GitHub reports for it:
  // accepting the pair means one producer was seen where GitHub has two.
  const quoted = text => text.includes('"') ? `'${text}'` : `"${text}"`;
  const pair = shape => ['on: [pull_request]', 'jobs:', '  a:', `    name: ${quoted(shape.github)}`, '    runs-on: x', '  b:', `    name: ${shape.text}`, "    if: github.event_name == 'push'", '    runs-on: x', ''].join('\n');
  const place = shape => shape.place === 'start' ? `${shape.text}${AGGREGATE}` : shape.place === 'end' ? `${AGGREGATE}${shape.text}` : AGGREGATE.replace('        env:\n', `${hostile.indent(shape.text, 8)}\n        env:\n`);
  const acceptsShape = shape => shape.place === 'name' ? protection.producerVerdict([shape.github], [{ file: 'ci.yml', workflow: protection.readWorkflow(pair(shape)) }], 'main').P3.status === 'ok' : accepts(place(shape));
  hostile.expectDefaultDeny(assert, (text, shape) => acceptsShape(shape), hostile.cases(['line-breaks', 'continued-lines', 'quoting', 'yaml-structure', 'indents', 'invisible', 'check-names'], ['yaml']), {
    // Decoded exactly as YAML decodes them: a CRLF line end, a quoted key with no escapes, a
    // consistent odd indent and one leading byte order mark. A `>-` or `|-` block under a step's
    // `id`, which the reader never reads, is skipped as the text YAML reads it as.
    allow: ['crlf-line-end', 'quoted-on-key', 'odd-indent', 'bom-at-start', 'block-scalar->-', 'block-scalar-|-'],
  });
  // The base workflow with every line-break shape, a byte order mark and tab indents.
  const forms = Object.fromEntries(hostile.variants(AGGREGATE).map(item => [item.id, accepts(item.text)]));
  assert.deepEqual(forms, { crlf: true, cr: false, nel: false, ls: false, ps: false, bom: true, tabs: false });
  // A doubled single quote is outside the subset: the reader would read 'x''y' as x''y, while
  // GitHub reads x'y, so a second job of the same name could hide behind it.
  const Q = "'";
  const twoJobs = ['on: [pull_request]', 'jobs:', '  a:', `    name: "x${Q}y"`, '    runs-on: x', '  b:', `    name: ${Q}x${Q}${Q}y${Q}`, `    if: github.event_name == ${Q}push${Q}`, '    runs-on: x', ''].join('\n');
  const twoJobsVerdict = protection.producerVerdict([`x${Q}y`], [{ file: 'ci.yml', workflow: protection.readWorkflow(twoJobs) }], 'main');
  assert.equal(twoJobsVerdict.P3.status, 'unverified', 'two jobs named x\'y');
  assert.match(protection.readWorkflow(`on: [pull_request]\njobs:\n  a:\n    name: ${Q}x${Q}${Q}y${Q}\n`).problems[0], /doubles a quote/);
  for (const text of [`on: [${Q}pull_request${Q}${Q}${Q}]\n`, `on:\n  - ${Q}it${Q}${Q}s${Q}\n`]) assert.notDeepEqual(protection.readWorkflow(text).problems, [], text);
  // A quote inside a plain value must not keep a comment: x' #' is x' to YAML and GitHub.
  for (const [first, second] of [[`"x${Q}"`, `x${Q} #${Q}`], ['\'x"\'', 'x" #"'], ['\'a "b\'', 'a "b #c"']]) {
    const hidden = ['on: [pull_request]', 'jobs:', '  a:', `    name: ${first}`, '    runs-on: x', '  b:', `    name: ${second}`, `    if: github.event_name == ${Q}push${Q}`, '    runs-on: x', ''].join('\n');
    const required = protection.readWorkflow(`on: [pull_request]\njobs:\n  a:\n    name: ${first}\n`).jobs[0].name;
    assert.equal(protection.producerVerdict([required], [{ file: 'ci.yml', workflow: protection.readWorkflow(hidden) }], 'main').P3.status, 'unverified', second);
  }
  assert.match(protection.readWorkflow(`on: [pull_request]\njobs:\n  a:\n    name: x${Q} #${Q}\n`).problems[0], /holding " #"/);
  assert.match(protection.readWorkflow(`on: [pull_request]\njobs:\n  a:\n    needs:\n      - b${Q} #${Q}\n`).problems[0], /holding " #"/);
  // A real comment after a quoted or plain value still reads.
  const commented = protection.readWorkflow(`on: [pull_request]\njobs:\n  a:\n    name: ${Q}x #y${Q} # c\n    runs-on: x # c\n`);
  assert.deepEqual([commented.problems, commented.jobs[0].name], [[], 'x #y']);
  // A job name YAML reads as a number or a boolean is unreadable, so it could be any check.
  for (const spelling of ['1.10', '0x1F', '1e3', 'True', 'FALSE', '.inf']) {
    const numbered = ['on: [pull_request]', 'jobs:', '  a:', '    name: "1.1"', '    runs-on: x', '  b:', `    name: ${spelling}`, `    if: github.event_name == ${Q}push${Q}`, '    runs-on: x', ''].join('\n');
    assert.equal(protection.producerVerdict(['1.1'], [{ file: 'ci.yml', workflow: protection.readWorkflow(numbered) }], 'main').P3.status, 'unverified', spelling);
  }
  const quotedNumber = ['on: [pull_request]', 'jobs:', '  a:', `    name: "1.10"`, '    runs-on: x', ''].join('\n');
  assert.deepEqual(Object.values(statuses({ checks: protection.producerVerdict(['1.10'], [{ file: 'ci.yml', workflow: protection.readWorkflow(quotedNumber) }], 'main') })), ['ok', 'ok', 'ok'], 'a quoted number is text');
  // Matrix jobs and reusable calls: GitHub adds " (values)" or " / <called job>", and a skipped
  // one reports its bare name, so any that could report a required check leaves P3 unverified.
  const derived = (literal, job) => ['on: [pull_request]', 'jobs:', '  a:', `    name: ${quoted(literal)}`, '    runs-on: x', '  b:', ...job, '    runs-on: x', ''].join('\n');
  const p3 = (requiredCheck, text) => protection.producerVerdict([requiredCheck], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main').P3;
  const matrix = ['    name: ci', '    strategy:', '      matrix:', '        os: [x]'];
  assert.equal(p3('ci (x)', derived('ci (x)', matrix)).status, 'unverified', 'a matrix job adds its values');
  assert.match(p3('ci (x)', derived('ci (x)', matrix)).details[0], /matrix job/);
  assert.equal(p3('ci', derived('ci', matrix)).status, 'unverified', 'a skipped matrix job reports its bare name');
  assert.equal(p3('CI (X)', derived('CI (X)', matrix)).status, 'unverified', 'in any letter case');
  const reusable = ['    name: a', '    uses: ./.github/workflows/called.yml'];
  assert.equal(p3('a / b', ['on: [pull_request]', 'jobs:', '  lit:', '    name: a / b', '    runs-on: x', '  b:', ...reusable, ''].join('\n')).status, 'unverified', 'a reusable call adds the called job');
  assert.equal(p3('a', ['on: [pull_request]', 'jobs:', '  lit:', '    name: a', '    runs-on: x', '  b:', ...reusable, ''].join('\n')).status, 'unverified', 'a skipped reusable call reports its bare name');
  // A reusable call with a matrix: GitHub names its jobs "a (x) / b".
  const both = ['on: [pull_request]', 'jobs:', '  lit:', '    name: a (x) / b', '    runs-on: x', '  b:', '    name: a', '    strategy:', '      matrix:', '        os: [x]', '    uses: ./.github/workflows/called.yml', ''].join('\n');
  assert.equal(p3('a (x) / b', both).status, 'unverified', 'a reusable call with a matrix');
  assert.match(p3('a (x) / b', both).details[0], /matrix job/);
  assert.match(p3('a / b', both.replace('    name: a (x) / b', '    name: a / b')).details[0], /calls a reusable workflow/);
  assert.match(p3('a / b', ['on: [pull_request]', 'jobs:', '  lit:', '    name: a / b', '    runs-on: x', '  b:', ...reusable, ''].join('\n')).details[0], /calls a reusable workflow/);
  assert.match(p3('ci', derived('ci', matrix)).details[0], /bare name when skipped/);
  // A strategy written as an expression can still expand into a matrix.
  assert.equal(p3('ci (x)', derived('ci (x)', ['    name: ci', '    strategy: ${{ fromJSON(needs.s.outputs.strategy) }}'])).status, 'unverified', 'an expression strategy');
  // A strategy that only sets fail-fast is not a matrix: the job is still the one producer.
  const failFast = ['on: [pull_request]', 'jobs:', '  validate:', '    strategy:', '      fail-fast: false', '    runs-on: x', ''].join('\n');
  assert.deepEqual(Object.values(statuses({ checks: protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(failFast) }], 'main') })), ['ok', 'ok', 'ok'], 'fail-fast only');
  // An expression that never closes could produce any name.
  assert.equal(p3('ci', derived('ci', ['    name: x${{ y'])).status, 'unverified', 'an unclosed expression');
  // A matrix job or reusable call that cannot report the check, and an expression name that
  // cannot produce it, leave P3 ok.
  assert.equal(p3('validate', derived('validate', ['    name: tests', '    strategy:', '      matrix:', '        os: [x]'])).status, 'ok');
  assert.equal(p3('ci', derived('ci', ['    name: x-${{ github.ref }}'])).status, 'ok');
  assert.equal(p3('ci', derived('ci', ['    name: ${{ github.ref }}'])).status, 'unverified');
  // Expression names are read in one pass, even when none of them closes.
  for (const [id, unit] of [['unclosed', '${{ x '], ['quoted braces', "${{ '}}' }}"]]) {
    const result = hostile.timing(text => p3('ci', text), size => derived('ci', [`    name: ${unit.repeat(Math.ceil(size / unit.length))}`]), { maxSize: 1 << 18 });
    assert.ok(result.ok, `${id}: ${result.message}`);
  }
  // A plain single-quoted name still reads.
  const single = ['on: [pull_request]', 'jobs:', '  a:', `    name: ${Q}x y${Q}`, '    runs-on: x', ''].join('\n');
  const singleVerdict = protection.producerVerdict(['x y'], [{ file: 'ci.yml', workflow: protection.readWorkflow(single) }], 'main');
  assert.deepEqual([singleVerdict.P3.status, singleVerdict.P4.status], ['ok', 'ok']);
  // Large inputs: the case goes into a step, every built input is inside the subset, and the
  // reader's time grows linearly.
  const inStep = text => `on: [pull_request]\njobs:\n  validate:\n    runs-on: x\n    steps:\n      - id: t\n${hostile.indent(text.replace(/\n$/, ''), 8)}\n`;
  for (const shape of hostile.cases(['large-input'])) {
    assert.deepEqual(protection.readWorkflow(inStep(shape.build(4096))).problems, [], shape.id);
    const result = hostile.timing(text => protection.readWorkflow(inStep(text)), shape.build, { maxSize: 1 << 19 });
    assert.ok(result.ok, `${shape.id}: ${result.message}`);
  }
});

test('P-15: YAML the reader cannot follow is unverified, never ok', () => {
  const Q = "'";
  const verdicts = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main');
  // An indentless needs list is read, so the job is held to the aggregate rule (no aggregate here).
  const indentless = ['on: [pull_request]', 'jobs:', '  tests:', '    runs-on: ubuntu-latest', '  validate:', '    needs:', '    - tests', '    if: always()', '    steps:', '      - run: echo ok', ''].join('\n');
  assert.deepEqual(protection.readWorkflow(indentless).jobs[1].needs, ['tests']);
  assert.equal(verdicts(indentless).P4.status, 'unverified');
  const unread = {
    'flow-style job': `on: [pull_request]\njobs:\n  tests:\n    runs-on: ubuntu-latest\n  validate: {needs: [tests], if: "github.event_name == ${Q}push${Q}", runs-on: ubuntu-latest}\n`,
    'empty needs': 'on: [pull_request]\njobs:\n  validate:\n    needs:\n    runs-on: ubuntu-latest\n',
    'folded if': 'on: [pull_request]\njobs:\n  validate:\n    if: always()\n      && false\n    runs-on: ubuntu-latest\n',
    'anchor and merge key': `on: [pull_request]\nx: &base\n  if: github.event_name == ${Q}push${Q}\njobs:\n  validate:\n    <<: *base\n    runs-on: ubuntu-latest\n`,
    'flow jobs': 'on: [pull_request]\njobs: {validate: {runs-on: ubuntu-latest}}\n',
  };
  for (const [name, text] of Object.entries(unread)) {
    const result = verdicts(text);
    assert.notEqual(result.P4.status, 'ok', name);
    assert.notEqual(result.P3.status === 'ok' && result.P4.status === 'ok', true, name);
  }
  // A flow-style job anywhere could produce the check under another name: P3 is unverified.
  const other = `on: [pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n  post: {name: validate, runs-on: ubuntu-latest}\n`;
  assert.equal(verdicts(other).P3.status, 'unverified');
});

test('P-07: P5 drifts when squash or rebase is allowed; rulesets intersect, else repository settings decide', (t) => {
  const root = repo(t);
  const squash = check(root, github({ methods: ['merge', 'squash'] }));
  assert.equal(squash.checks.P5.status, 'drift');
  assert.match(squash.checks.P5.details[0], /main allows merge, squash \(rulesets\)/);
  const settings = check(root, github({ methods: null }));
  assert.match(settings.checks.P5.details[0], /merge, squash, rebase \(repository settings\)/);
  assert.equal(check(root, github({ methods: null, settings: { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false } })).checks.P5.status, 'ok');
  const twoRulesets = github({ methods: ['merge', 'squash'] });
  const intersect = () => { const read = twoRulesets(); read.rules.push({ type: 'pull_request', ruleset_id: 8, parameters: { allowed_merge_methods: ['merge'] } }); return read; };
  assert.equal(check(root, intersect).checks.P5.status, 'ok');
});

test('P-08: GitHub unreadable is unverified, a Free private repository is not-enforceable, offline checks the workflows only', (t) => {
  const root = repo(t);
  for (const reason of ['gh-unavailable', 'classic-protection-not-visible', 'not-visible']) {
    const result = check(root, () => ({ ok: false, reason }));
    assert.equal(result.status, 'unverified', reason);
    assert.deepEqual(statuses(result), { P1: 'unverified', P2: 'unverified', P3: 'ok', P4: 'ok', P5: 'unverified', P6: 'unverified', P7: 'ok' });
  }
  assert.equal(check(root, () => { throw new Error('boom'); }).status, 'unverified');
  assert.equal(check(root, () => ({ ok: false, reason: 'plan-has-no-protection' })).status, 'not-enforceable');
  let called = false;
  const offline = check(root, () => { called = true; return github()(); }, { offline: true });
  assert.equal(called, false);
  assert.deepEqual(statuses(offline), { P1: 'not-checked', P2: 'not-checked', P3: 'ok', P4: 'ok', P5: 'not-checked', P6: 'not-checked', P7: 'ok' });
  assert.equal(offline.status, 'unverified');
  // Offline with a branch filter: the default branch comes from origin/HEAD, else the filter is unverified.
  const filtered = repo(t, { 'ci.yml': AGGREGATE.replace('  pull_request:', '  pull_request:\n    branches: [trunk]') });
  const unknown = check(filtered, github(), { offline: true });
  assert.equal(unknown.checks.P4.status, 'unverified');
  assert.match(unknown.checks.P4.details[0], /default branch is unknown/);
  childProcess.execFileSync('git', ['-C', filtered, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk'], { windowsHide: true });
  assert.equal(check(filtered, github(), { offline: true }).checks.P4.status, 'ok');
});

test('P-09: another host or no origin is not-applicable; a binding without checks is unverified', (t) => {
  assert.equal(check(repo(t, {}, 'https://gitlab.example.com/a/b.git')).status, 'not-applicable');
  assert.equal(check(repo(t, {}, null)).status, 'not-applicable');
  assert.equal(protection.defaultBranchProtection(repo(t), { requiredChecks: [], reader: github() }).reason, 'binding-has-no-required-checks');
});

test('P-10: the ruleset Toolkit writes is the one the check accepts, and the writer only creates or updates it', (t) => {
  const body = protection.protectionRulesetBody(['validate']);
  assert.equal(body.name, protection.RULESET_NAME);
  assert.deepEqual(body.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
  assert.deepEqual(body.bypass_actors, []);
  const rules = body.rules.map(rule => ({ ...rule, ruleset_id: 9 }));
  const result = check(repo(t), () => ({ ok: true, default_branch: 'main', repository: {}, rules, classic: null, toolkit_ruleset: { id: 9 } }));
  assert.equal(result.status, 'conformant');
  const calls = [];
  const spawn = (command, args, options) => { calls.push({ args, input: options.input }); return { status: 0, stdout: '{"id":9}', stderr: '' }; };
  assert.deepEqual(protection.ghProtectionRulesetWriter('o/r', ['validate'], null, { spawn }), { ok: true, id: 9 });
  assert.deepEqual(protection.ghProtectionRulesetWriter('o/r', ['validate'], 9, { spawn }), { ok: true, id: 9 });
  assert.deepEqual(calls.map(call => call.args.slice(0, 4)), [['api', '-X', 'POST', 'repos/o/r/rulesets'], ['api', '-X', 'PUT', 'repos/o/r/rulesets/9']]);
  assert.deepEqual(JSON.parse(calls[0].input), body);
});

test('P-11: the reader asks GitHub only with GETs and maps classic protection and errors', () => {
  const calls = [];
  const answers = {
    'repos/o/r': { default_branch: 'trunk', allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false },
    'repos/o/r/rules/branches/trunk?per_page=100': [],
    'repos/o/r/branches/trunk/protection': { required_status_checks: { checks: [{ context: 'validate', app_id: 15368 }] } },
    'repos/o/r/rulesets?targets=branch&per_page=100': [{ id: 3, name: protection.RULESET_NAME, source_type: 'Repository' }],
  };
  const spawn = (command, args) => {
    calls.push(args);
    const key = args[1];
    return key in answers ? { status: 0, stdout: JSON.stringify(answers[key]), stderr: '' } : { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
  };
  const read = protection.ghProtectionReader('o/r', { spawn });
  assert.equal(read.ok, true);
  assert.equal(read.default_branch, 'trunk');
  assert.deepEqual(read.classic, { checks: [{ context: 'validate', app_id: 15368 }], strict: false });
  assert.deepEqual(read.toolkit_ruleset, { id: 3 });
  assert.ok(calls.every(args => args[0] === 'api' && !args.includes('-X')), 'only GET requests');
  delete answers['repos/o/r/branches/trunk/protection'];
  assert.deepEqual(protection.ghProtectionReader('o/r', { spawn }), { ok: false, reason: 'classic-protection-not-visible' });
  const unprotected = (command, args) => (args[1].endsWith('/protection') ? { status: 1, stdout: '', stderr: 'gh: Branch not protected (HTTP 404)' } : spawn(command, args));
  assert.equal(protection.ghProtectionReader('o/r', { spawn: unprotected }).classic, null);
  assert.deepEqual(protection.ghProtectionReader('o/r', { spawn: () => { throw new Error('ENOENT'); } }), { ok: false, reason: 'gh-unavailable' });
  // A private repository on GitHub Free answers 403 with an upgrade hint: not-enforceable, not unverified.
  const free = (command, args) => (args[1].startsWith('repos/o/r/rules/') ? { status: 1, stdout: '', stderr: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' } : spawn(command, args));
  assert.deepEqual(protection.ghProtectionReader('o/r', { spawn: free }), { ok: false, reason: 'plan-has-no-protection' });
  const forbidden = (command, args) => (args[1].startsWith('repos/o/r/rules/') ? { status: 1, stdout: '', stderr: 'gh: Resource not accessible (HTTP 403)' } : spawn(command, args));
  assert.deepEqual(protection.ghProtectionReader('o/r', { spawn: forbidden }), { ok: false, reason: 'forbidden' });
  const limited = (command, args) => (args[1].startsWith('repos/o/r/rules/') ? { status: 1, stdout: '', stderr: 'gh: API rate limit exceeded (HTTP 403)' } : spawn(command, args));
  assert.deepEqual(protection.ghProtectionReader('o/r', { spawn: limited }), { ok: false, reason: 'gh-request-failed' }, 'a rate limit passes, so it is not a refusal');
});

test('P-16: nothing still points at the removed CI Gate machinery or control-plane kernel', () => {
  const root = path.join(__dirname, '..', '..');
  const removed = [
    'repo/scripts/toolkit-trusted-ci-repository-protection.cjs', 'repo/scripts/toolkit-trusted-ci-repository-protection-workflow.cjs',
    'repo/scripts/toolkit-control-plane', 'repo/contracts/trusted-ci-repository-protection', 'repo/contracts/control-plane-kernel',
  ];
  for (const entry of removed) assert.equal(fs.existsSync(path.join(root, entry)), false, entry);
  const names = ['toolkit-trusted-ci-repository-protection', 'toolkit-control-plane/', 'control-plane-kernel', 'trusted-ci-repository-protection/'];
  const listed = childProcess.execFileSync('git', ['-C', root, 'ls-files', '-z', 'repo', 'skills', '.github', 'package.json'], { encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean);
  const self = path.relative(root, __filename).split(path.sep).join('/');
  const hits = listed.filter(file => file !== self && file !== 'repo/docs/CHANGELOG.md' && fs.existsSync(path.join(root, file)))
    .filter(file => { const text = fs.readFileSync(path.join(root, file), 'utf8'); return names.some(name => text.includes(name)); });
  assert.deepEqual(hits, []);
});

test('P-12: the check writes nothing in the repository', (t) => {
  const root = repo(t);
  const snapshot = () => fs.readdirSync(root, { recursive: true }).sort().map(name => {
    const full = path.join(root, name);
    return fs.statSync(full).isFile() ? `${name}:${fs.readFileSync(full).toString('base64')}` : name;
  });
  const before = snapshot();
  check(root);
  check(root, github(), { offline: true });
  assert.deepEqual(snapshot(), before);
});

test('P-12: the scratch repository starts no background git maintenance, so nothing in it changes behind the snapshot', (t) => {
  const root = repo(t);
  const commit = childProcess.spawnSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'probe'],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_TRACE: '1' } });
  assert.equal(commit.status, 0, commit.stderr);
  assert.match(commit.stderr, /trace: built-in: git commit/, 'the trace is on');
  assert.doesNotMatch(commit.stderr, /git (maintenance run|gc --auto)/, 'a commit in the scratch repository starts no auto maintenance');
});

test('P-12: P6 drifts unless a required status checks rule or classic protection requires branches up to date', (t) => {
  const root = repo(t);
  const stale = check(root, github({ strict: false }));
  assert.equal(stale.status, 'drift');
  assert.equal(stale.checks.P6.status, 'drift');
  assert.deepEqual(stale.checks.P6.details, ['main does not require branches to be up to date before merging']);
  const classic = () => ({ ...github({ checks: [] })(), classic: { checks: [{ context: 'validate', app_id: 15368 }], strict: true } });
  assert.equal(check(root, classic).checks.P6.status, 'ok', 'classic protection can require it');
  const another = () => { const read = github({ strict: false })(); read.rules.push({ type: 'required_status_checks', ruleset_id: 8, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'validate', integration_id: 15368 }] } }); return read; };
  assert.equal(check(root, another).checks.P6.status, 'ok', 'any active ruleset can require it');
  assert.equal(protection.protectionRulesetBody(['validate']).rules.find(rule => rule.type === 'required_status_checks').parameters.strict_required_status_checks_policy, true, 'the ruleset Toolkit writes requires it');
});

// Owner UAT, 28 November 2026: right after the turn-on merge, the finish said the required checks
// plain-text and personal-data had no producing job. Both workflows were on the merged default branch,
// but the turn-on leaves the checkout as it was, and P3 read the working tree. P3 and P4 now read the
// merged commit the binding came from; Toolkit's own copied workflows (their jobs have no `name:`, so
// GitHub reports them under their keys) produce both checks there.
test('P-17: the workflows are read at the merged default-branch commit, not the checkout behind it', (t) => {
  const root = repo(t, { 'ci.yml': AGGREGATE });
  const before = headOf(root);
  const templates = path.join(__dirname, '..', '..', 'skills', 'secure-ci-cd', 'templates', 'github-actions');
  for (const name of ['plain-text.yml', 'personal-data-guard.yml']) fs.copyFileSync(path.join(templates, name), path.join(root, '.github', 'workflows', name));
  childProcess.execFileSync('git', ['-C', root, 'add', '--all'], { windowsHide: true });
  childProcess.execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'turn on'], { windowsHide: true });
  const merged = headOf(root);
  // The checkout stays where it was before the merge, as after a turn-on merged on GitHub.
  childProcess.execFileSync('git', ['-C', root, 'checkout', '--quiet', before], { windowsHide: true });
  assert.equal(fs.existsSync(path.join(root, '.github', 'workflows', 'plain-text.yml')), false, 'the checkout is behind the merge');
  const own = github({ checks: [{ context: 'plain-text', integration_id: 15368 }, { context: 'personal-data', integration_id: 15368 }] });
  const result = protection.defaultBranchProtection(root, { requiredChecks: ['plain-text', 'personal-data'], reader: own, commit: merged });
  assert.equal(result.checks.P3.status, 'ok', JSON.stringify(result.checks.P3));
  assert.deepEqual(result.checks.P3.missing, []);
  // Before the merge the default branch had neither job: drift, named.
  const earlier = protection.defaultBranchProtection(root, { requiredChecks: ['plain-text'], reader: own, commit: before });
  assert.deepEqual(earlier.checks.P3.missing, ['plain-text']);
  // A commit that cannot be read here, or none, is not known: unverified, never drift and never the checkout.
  for (const commit of ['f'.repeat(40), null]) {
    const unread = protection.defaultBranchProtection(root, { requiredChecks: ['plain-text'], reader: own, commit });
    assert.equal(unread.checks.P3.status, 'unverified', String(commit));
    assert.match(unread.checks.P3.details.join(' '), /the default branch's workflows.* could not be read/);
  }
  // git runs as the binding reader runs it, and only reads.
  const calls = [];
  protection.defaultBranchProtection(root, { requiredChecks: ['plain-text'], reader: own, commit: merged, runGit: (args, options) => { calls.push([args, options.cwd]); return { status: 0, stdout: Buffer.from('') }; } });
  assert.deepEqual(calls, [[['-c', 'core.quotePath=false', 'ls-tree', '-l', '-z', merged, '--', '.github/workflows/'], root]]);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-governance-protection.cjs'), 'utf8'), /require\('\.\/toolkit-governance-binding\.cjs'\)\.defaultRunGit/, 'the default runner is the binding reader\'s');
});

// One git start for each workflow made every settings check slow on Windows, and with it Toolkit's own
// tests of them (#2249): however many workflows there are, two git runs read them. A workflow git does
// not give whole is unreadable, never a repository without that check.
test('P-17: every merged workflow is read in one git run, and one git does not give whole is unreadable', (t) => {
  const job = name => `name: ${name}\non:\n  pull_request:\n  push:\n    branches:\n      - main\njobs:\n  ${name}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo done\n`;
  const root = repo(t, { 'a.yml': job('alpha'), 'b.yml': job('beta'), 'c.yml': job('gamma') });
  const commit = headOf(root);
  const own = github({ checks: ['alpha', 'beta', 'gamma'].map(context => ({ context, integration_id: 15368 })) });
  const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
  const check = change => {
    const verbs = [];
    const runGit = (args, options) => { verbs.push(args.find(arg => ['ls-tree', 'cat-file'].includes(arg))); return change(args, defaultRunGit(args, options), options); };
    return { P3: protection.defaultBranchProtection(root, { requiredChecks: ['alpha', 'beta', 'gamma'], reader: own, commit, runGit }).checks.P3, verbs };
  };
  const whole = check((args, result) => result);
  assert.equal(whole.P3.status, 'ok', JSON.stringify(whole.P3));
  assert.deepEqual(whole.verbs, ['ls-tree', 'cat-file']);
  const blobs = change => (args, result) => (args[0] === 'cat-file' ? { ...result, stdout: change(result.stdout) } : result);
  for (const [name, change, unread] of [
    ['a blob git does not have', out => { const end = out.indexOf(10); const size = Number(out.toString('utf8', 0, end).split(' ')[2]); return Buffer.concat([Buffer.from(`${out.toString('utf8', 0, 40)} missing\n`), out.subarray(end + 1 + size + 1)]); }, ['a.yml']],
    ['output cut short', out => out.subarray(0, out.length - 5), ['c.yml']],
    ['no output', () => Buffer.alloc(0), ['a.yml', 'b.yml', 'c.yml']],
  ]) {
    const { P3 } = check(blobs(change));
    assert.equal(P3.status, 'unverified', `${name}: ${JSON.stringify(P3)}`);
    for (const file of ['a.yml', 'b.yml', 'c.yml']) assert.equal(JSON.stringify(P3.details).includes(file), unread.includes(file), `${name}: ${file}`);
  }
  assert.equal(check((args, result) => (args[0] === 'cat-file' ? { ...result, status: null } : result)).P3.status, 'unverified', 'a git that fails');
});

// A real CI file (SQAG, 28 November 2026) gives a service's `options` a folded block scalar: the
// whole file used to be unverified, so its required check had no producer and Toolkit's ruleset was
// never offered. Block text under a key the reader never reads is skipped; where it reads, it is not.
const SERVICE_OPTIONS = [
  'name: CI',
  'on:',
  '  pull_request:',
  '  push:',
  '    branches:',
  '      - main',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  secret-scan:',
  '    name: Secret scan',
  '    runs-on: ubuntu-24.04',
  '    steps:',
  '      - name: Scan',
  '        run: |',
  '          python scripts/scan.py',
  '  quote-basis-click-budget:',
  '    name: Quote Basis click budget',
  '    runs-on: ubuntu-24.04',
  '    needs:',
  '      - secret-scan',
  '    timeout-minutes: 20',
  '    env:',
  '      CI: "true"',
  '    steps:',
  '      - name: Check out repository',
  '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          ref: ${{ github.event.pull_request.head.sha || github.sha }}',
  '      - name: Script',
  '        uses: actions/github-script@v7',
  '        with:',
  '          script: |',
  '            name: not a key',
  '      - name: Budget',
  '        run: |',
  '          npm run test:budget',
  '  validate:',
  '    name: Validate app',
  '    runs-on: ubuntu-24.04',
  '    services:',
  '      postgres:',
  '        image: postgres:17',
  '        env:',
  '          POSTGRES_DB: postgres',
  '        ports:',
  '          - 5432:5432',
  '        options: >-',
  '          --health-cmd "pg_isready -U cloud_admin -d postgres"',
  '          --health-interval 10s',
  '    steps:',
  '      - name: Test',
  '        run: npm test',
  '',
].join('\n');

test('P-20: a block scalar under a key the reader never reads is skipped, so the producer is found and the ruleset offered', (t) => {
  const { protectionOffer } = require(path.join(scripts, 'toolkit-governance-migration.cjs'));
  const workflow = protection.readWorkflow(SERVICE_OPTIONS);
  assert.deepEqual(workflow.problems, []);
  assert.deepEqual(workflow.jobs.map(job => job.name), ['Secret scan', 'Quote Basis click budget', 'Validate app']);
  const root = repo(t, { 'ci.yml': SERVICE_OPTIONS });
  const requiredChecks = ['Quote Basis click budget'];
  // Squash and rebase allowed: Toolkit's ruleset fixes that, and is offered now the producer is found.
  const reader = github({ checks: [{ context: 'Quote Basis click budget', integration_id: 15368 }], methods: ['merge', 'squash', 'rebase'] });
  const result = protection.defaultBranchProtection(root, { requiredChecks, reader, commit: headOf(root) });
  assert.equal(result.checks.P3.status, 'ok', result.checks.P3.details.join('\n'));
  assert.deepEqual(result.checks.P3.missing, []);
  assert.deepEqual(result.checks.P4.never_reports, []);
  const offer = protectionOffer(result);
  assert.equal(offer.offered, true, JSON.stringify(offer));
  // Where the reader reads a value, a block scalar is still outside the subset: never read as structure.
  for (const [name, text] of Object.entries({
    'job written as a block': ['on: [pull_request]', 'jobs:', '  fake: |', '    name: Quote Basis click budget', ''].join('\n'),
    'event written as a block': ['on:', '  pull_request: |', '    paths: [docs]', 'jobs:', '  a:', '    runs-on: x', ''].join('\n'),
    'env value as a block': ['on: [pull_request]', 'env:', '  NODE_OPTIONS: >-', '    --require x', 'jobs:', '  a:', '    runs-on: x', ''].join('\n'),
    'matrix as a block': ['on: [pull_request]', 'jobs:', '  a:', '    strategy:', '      matrix: |', '        x: [1]', '    runs-on: x', ''].join('\n'),
    'step env value as a block': ['on: [pull_request]', 'jobs:', '  a:', '    runs-on: x', '    steps:', '      - env:', '          TEST_LEGS: |', '            x', '        run: x', ''].join('\n'),
    'needs as a block': ['on: [pull_request]', 'jobs:', '  a:', '    needs: >-', '      b', '    runs-on: x', ''].join('\n'),
  })) assert.match(protection.readWorkflow(text).problems.join('\n'), /a block scalar where this check reads its value/, name);
});

// Owner decision INT-TK421-1398: Toolkit may change the repository's own rulesets to what governance
// needs after the owner's yes to the exact change. SQAG's own ruleset allowed merge, squash and rebase
// and did not require up-to-date branches (28 November 2026).
test('P-21: the repository\'s own ruleset changes are exact, never touch Toolkit\'s or an organization\'s, and the writer refuses a ruleset that changed', () => {
  const read = {
    ok: true, default_branch: 'main', repository: {}, classic: null, toolkit_ruleset: { id: 99 },
    rulesets: [{ id: 7, name: 'protect-main', source_type: 'Repository', branches: { include: ['~DEFAULT_BRANCH', 'refs/heads/release/*'], exclude: ['refs/heads/release/old'] } }, { id: 8, name: 'org rules', source_type: 'Organization' }, { id: 99, name: protection.RULESET_NAME, source_type: 'Repository' }],
    rules: [
      { type: 'pull_request', ruleset_id: 7, parameters: { allowed_merge_methods: ['merge', 'squash', 'rebase'] } },
      { type: 'required_status_checks', ruleset_id: 7, parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: 'validate' }, { context: 'other' }] } },
      { type: 'pull_request', ruleset_id: 8, parameters: { allowed_merge_methods: ['squash'] } },
      { type: 'pull_request', ruleset_id: 99, parameters: { allowed_merge_methods: ['merge'] } },
    ],
  };
  const changes = protection.ownRulesetChanges(read, ['validate'], { pin: true });
  const branches = { include: ['~DEFAULT_BRANCH', 'refs/heads/release/*'], exclude: ['refs/heads/release/old'] };
  assert.deepEqual(changes, [{ id: 7, name: 'protect-main', branches, changes: [
    { setting: 'allowed_merge_methods', before: ['merge', 'squash', 'rebase'], after: ['merge'] },
    { setting: 'strict_required_status_checks_policy', before: false, after: true },
    { setting: 'pinned_checks', before: ['validate'], after: [{ context: 'validate', integration_id: 15368 }] },
  ] }], 'only the repository ruleset; a check outside the binding is never pinned or removed');
  assert.deepEqual(protection.ownRulesetChanges(read, ['validate']).flatMap(entry => entry.changes.map(change => change.setting)), ['allowed_merge_methods', 'strict_required_status_checks_policy'], 'no pinning unless every check has its one producer');
  // The change names the branches the ruleset covers (G2 round 1, L2); one whose branches could not be read is not offered.
  assert.deepEqual(protection.ownRulesetChanges({ ...read, rulesets: read.rulesets.map(entry => (entry.id === 7 ? { ...entry, branches: null } : entry)) }, ['validate']), []);
  assert.match(protection.ownRulesetWords(changes[0]), /^changes the repository's own ruleset "protect-main" \(it covers the default branch and release\/\*, except release\/old\): merge methods from merge, squash, rebase to merge commits only; branches up to date before merging from not required to required; "validate" from any source to pinned to GitHub Actions$/);
  // The writer: reads the ruleset, sends only its rules with the change, reads it back.
  const stored = { id: 7, name: 'protect-main', target: 'branch', source_type: 'Repository', enforcement: 'active', bypass_actors: [{ actor_id: 5 }], conditions: { ref_name: { ...branches } }, rules: read.rules.filter(rule => rule.ruleset_id === 7).map(({ type, parameters }) => ({ type, parameters })) };
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push(args.join(' '));
    if (args.includes('PUT')) { const body = JSON.parse(options.input); assert.deepEqual(Object.keys(body), ['rules'], 'only the rules are sent'); stored.rules = body.rules; return { status: 0, stdout: JSON.stringify(stored) }; }
    return { status: 0, stdout: JSON.stringify(stored) };
  };
  assert.deepEqual(protection.ghOwnRulesetWriter('o/r', changes[0], { spawn }), { ok: true });
  assert.deepEqual(calls, ['api repos/o/r/rulesets/7', 'api -X PUT repos/o/r/rulesets/7 --input -', 'api repos/o/r/rulesets/7']);
  assert.deepEqual(stored.rules[0].parameters.allowed_merge_methods, ['merge']);
  assert.equal(stored.rules[1].parameters.strict_required_status_checks_policy, true);
  assert.deepEqual(stored.rules[1].parameters.required_status_checks, [{ context: 'validate', integration_id: 15368 }, { context: 'other' }]);
  assert.deepEqual(stored.bypass_actors, [{ actor_id: 5 }], 'its bypass list stays as it is');
  // Changed since it was shown: nothing is written.
  calls.length = 0;
  stored.rules[0].parameters.allowed_merge_methods = ['merge', 'rebase'];
  assert.deepEqual(protection.ghOwnRulesetWriter('o/r', changes[0], { spawn }), { ok: false, reason: 'ruleset-changed' });
  assert.deepEqual(calls, ['api repos/o/r/rulesets/7'], 'no write');
  // Not the repository ruleset shown (renamed, or an organization ruleset): nothing is written.
  stored.rules[0].parameters.allowed_merge_methods = ['merge', 'squash', 'rebase'];
  stored.name = 'renamed';
  assert.deepEqual(protection.ghOwnRulesetWriter('o/r', changes[0], { spawn }), { ok: false, reason: 'ruleset-changed' });
  assert.equal(protection.applyOwnChanges([{ type: 'pull_request', parameters: { allowed_merge_methods: ['merge'] } }], changes[0].changes.slice(0, 1)), null, 'a value that differs from before is refused');
  // Branches that differ from the ones shown: nothing is written (G2 round 1, L2).
  stored.name = 'protect-main';
  stored.conditions = { ref_name: { include: ['~ALL'], exclude: [] } };
  calls.length = 0;
  assert.deepEqual(protection.ghOwnRulesetWriter('o/r', changes[0], { spawn }), { ok: false, reason: 'ruleset-changed' });
  assert.deepEqual(calls, ['api repos/o/r/rulesets/7'], 'no write');
  // The read-back also proves its name, target, enforcement, branches and bypass list stayed (G2 round 1, L1).
  stored.conditions = { ref_name: { ...branches } };
  stored.rules = read.rules.filter(rule => rule.ruleset_id === 7).map(({ type, parameters }) => ({ type, parameters: JSON.parse(JSON.stringify(parameters)) }));
  const moved = (command, args, options) => {
    const answer = spawn(command, args, options);
    if (args.includes('PUT')) stored.bypass_actors = [];
    return answer;
  };
  assert.deepEqual(protection.ghOwnRulesetWriter('o/r', changes[0], { spawn: moved }), { ok: false, reason: 'not-read-back' });
  // The reader reads the branches of each repository ruleset with rules on the default branch, with GETs only.
  const readCalls = [];
  const answers = {
    'repos/o/r': { default_branch: 'main' },
    'repos/o/r/rules/branches/main?per_page=100': read.rules,
    'repos/o/r/rulesets?targets=branch&per_page=100': [{ id: 7, name: 'protect-main', source_type: 'Repository' }, { id: 8, name: 'org rules', source_type: 'Organization' }, { id: 9, name: 'elsewhere', source_type: 'Repository' }, { id: 99, name: protection.RULESET_NAME, source_type: 'Repository' }],
    'repos/o/r/rulesets/7': { ...stored, conditions: { ref_name: { ...branches } } },
  };
  const reader = protection.ghProtectionReader('o/r', { spawn: (command, args) => {
    readCalls.push(args);
    if (args[1].endsWith('/protection')) return { status: 1, stdout: '', stderr: 'gh: Branch not protected (HTTP 404)' };
    return args[1] in answers ? { status: 0, stdout: JSON.stringify(answers[args[1]]) } : { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
  } });
  assert.deepEqual(reader.rulesets.map(entry => [entry.id, entry.branches]), [[7, branches], [8, undefined], [9, undefined], [99, undefined]], 'only the repository ruleset with rules on the branch, never Toolkit\'s or an organization\'s');
  assert.ok(readCalls.every(args => args[0] === 'api' && !args.includes('-X')), 'only GET requests');
});

// #466 S3: P2 counts a pin only to GitHub Actions (app 15368), the one app whose run can pass a
// required check in Toolkit's readers; a pin to another app is drift, in a ruleset or classic protection.
test('P-22: P2 drifts on a required check pinned to another app; Toolkit\'s ruleset is offered only for a pin in its own rules', (t) => {
  const root = repo(t);
  const otherApp = check(root, github({ checks: [{ context: 'validate', integration_id: 99 }] }));
  assert.equal(otherApp.checks.P2.status, 'drift');
  assert.deepEqual(otherApp.checks.P2.details, ['"validate" (ruleset 7, pinned to app 99) is not pinned to GitHub Actions']);
  const classicOther = check(root, github({ checks: [], classic: { checks: [{ context: 'validate', app_id: 99 }] } }));
  assert.equal(classicOther.checks.P2.status, 'drift');
  assert.deepEqual(classicOther.checks.P2.details, ['"validate" (classic branch protection, pinned to app 99) is not pinned to GitHub Actions']);
  // Pinned to GitHub Actions in a ruleset and in classic protection: ok.
  assert.equal(check(root, github({ classic: { checks: [{ context: 'validate', app_id: 15368 }] } })).checks.P2.status, 'ok');
  const { protectionOffer } = require(path.join(scripts, 'toolkit-governance-migration.cjs'));
  // A wrong pin in Toolkit's own ruleset is one its update fixes.
  assert.equal(protectionOffer(check(root, github({ checks: [{ context: 'validate', integration_id: 99 }], own: { id: 7 } }))).fixes, true);
  // A wrong pin in ruleset 17 is not one in Toolkit's ruleset 1: updating Toolkit's would leave it.
  const seventeen = () => ({ ...github({ checks: [] })(), toolkit_ruleset: { id: 1 }, rules: [
    { type: 'pull_request', ruleset_id: 17, parameters: { allowed_merge_methods: ['merge'] } },
    { type: 'required_status_checks', ruleset_id: 17, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'validate' }] } },
  ] });
  const other = check(root, seventeen);
  assert.equal(other.checks.P2.status, 'drift');
  assert.equal(protectionOffer(other).fixes, false);
});

// PR 1855 G2 L2: a pin to another app in the repository's own ruleset is not a change refresh
// governance can make, so the session-start line must never promise that the owner's yes fixes it.
// Read through the real protection check, the summary's settings rows and the saved session line.
test('P-22b: a pin to another app that Toolkit cannot change gives a settings line that asks the owner nothing', (t) => {
  const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const root = repo(t);
  const registryOptions = { testOnly: true, stateDirectory: path.join(root, '.state') };
  const state = { state: 'ENABLED', rule: 'M1', materials_complete: true, programme_records_bind: true, root, repository_id: 'repo-id-1', repository: 'example-owner/example-repo' };
  const security = { status: 'conformant', fixes: {}, checks: {} };
  const lineFor = (protectionResult, rulesetResult, drift) => {
    const fix = Boolean(summary.settingsRows({ rulesetResult, keepState: null, protectionResult, securityResult: security }).fix);
    parts.record(registryOptions, state.repository_id, { settings: drift.map(id => ({ id, severity: 'drift', message: 'from the governance check' })), settingsFix: fix });
    return { fix, lines: parts.sessionLines(state, registryOptions, { now: () => new Date().toISOString(), store: null, startCheck: () => {} }) };
  };
  const otherApp = check(root, github({ checks: [{ context: 'validate', integration_id: 99 }] }));
  assert.equal(otherApp.checks.P2.status, 'drift');
  const alone = lineFor(otherApp, { status: 'present' }, ['PROTECTION_CHECK_UNPINNED']);
  assert.equal(alone.fix, false, 'refresh governance offers no change for a pin it cannot make');
  assert.equal(alone.lines.length, 1);
  assert.match(alone.lines[0], /: a required check is not pinned to GitHub Actions\. .*refresh governance shows who it waits on, and ask them nothing about it/);
  assert.doesNotMatch(alone.lines[0], /yes/i, 'no yes is promised');
  // Beside a drift Toolkit can fix (no ruleset blocks force pushes), the one question's yes covers
  // only what Toolkit can fix.
  const mixed = lineFor(otherApp, { status: 'missing' }, ['RULESET_NO_FORCE_PUSH_MISSING', 'PROTECTION_CHECK_UNPINNED']);
  assert.equal(mixed.fix, true);
  assert.match(mixed.lines[0], /it asks one question for what Toolkit can fix, and their yes to that question fixes it/);
});

// #466 S3: P7, one run family per head. A required check's workflow may run only on pull requests, a
// push to exactly the default branch (or `main`, the form Toolkit's templates ship) and the merge queue;
// any other trigger can give the same commit a second run of the check, so one run can hide the other.
test('P-23: P7 allows only pull request, default-branch push and merge queue triggers; anything else drifts or is unverified', (t) => {
  const ON = 'on:\n  pull_request:\n  push:\n    branches:\n      - main\n';
  assert.ok(AGGREGATE.includes(ON));
  const withOn = on => AGGREGATE.replace(ON, on);
  const p7 = (on, reader = github(), extra = {}) => check(repo(t, { 'ci.yml': withOn(on) }), reader, extra).checks.P7;
  const trunk = () => ({ ...github()(), default_branch: 'trunk' });
  for (const on of [
    ON,
    'on:\n  pull_request:\n',
    'on: [pull_request, merge_group]\n',
    'on:\n  pull_request:\n  merge_group:\n    types: [checks_requested]\n',
    'on:\n  pull_request_target:\n  push:\n    branches: ["main"]\n    paths: [src/**]\n',
  ]) assert.deepEqual(p7(on), { status: 'ok', details: [], findings: [] }, on);
  const drifts = [
    ['on: [push, pull_request]\n', /its push trigger runs on pushes to every branch/],
    ['on:\n  pull_request:\n  push:\n', /its push trigger runs on pushes to every branch/],
    ['on:\n  pull_request:\n  push:\n    branches: ["**"]\n', /its push trigger runs on pushes to \*\*, not only main/],
    ['on:\n  pull_request:\n  push:\n    branches: [main, release/**]\n', /pushes to main, release\/\*\*, not only main/],
    ['on:\n  pull_request:\n  push:\n    branches: [trunk]\n', /pushes to trunk, not only main/],
    ['on:\n  pull_request:\n  push:\n    branches: [ma*n]\n', /pushes to ma\*n, not only main/],
    ['on:\n  pull_request:\n  push:\n    branches-ignore: [docs/**]\n', /its push trigger runs on pushes to every branch/],
    ['on:\n  pull_request:\n  push:\n    branches: [main]\n    tags: [v*]\n', /its push trigger runs on tag pushes/],
    ['on:\n  pull_request:\n  push:\n    branches: [main]\n    tags-ignore: [v*]\n', /its push trigger runs on tag pushes/],
    ['on:\n  pull_request:\n  workflow_dispatch:\n', /its workflow_dispatch trigger/],
    ['on:\n  pull_request:\n  schedule:\n    - cron: "0 0 * * *"\n', /its schedule trigger/],
    ['on:\n  pull_request:\n  workflow_run:\n    workflows: [Other]\n', /its workflow_run trigger/],
    ['on: [pull_request, repository_dispatch]\n', /its repository_dispatch trigger/],
    // PR 1855 G2 L1: both pull request events start a run for the same pull request commit.
    ['on: [pull_request, pull_request_target]\n', /its pull_request and pull_request_target triggers each start a run for the same pull request commit/],
    ['on:\n  pull_request_target:\n    types: [opened, synchronize]\n  pull_request:\n  push:\n    branches: [main]\n', /its pull_request and pull_request_target triggers each start a run/],
  ];
  for (const [on, pattern] of drifts) {
    const result = p7(on);
    assert.equal(result.status, 'drift', on);
    assert.match(result.details.join('\n'), pattern, on);
    assert.match(result.details[0], /^"validate" \(\.github\/workflows\/ci\.yml\): .*, so one commit can get two runs of this required check, and a passing one can hide the other$/, on);
    assert.deepEqual(result.findings.map(item => [item.kind, item.check, item.file, item.unverified]), [['second-run', 'validate', '.github/workflows/ci.yml', false]], on);
  }
  // A repository whose default branch is not main: the template's `[main]` and the default branch
  // itself are both accepted (PR 1822 G2 L2); any other branch still drifts.
  assert.equal(p7(ON, trunk).status, 'ok');
  assert.equal(p7('on:\n  pull_request:\n  push:\n    branches: [trunk]\n', trunk).status, 'ok');
  assert.match(p7('on:\n  pull_request:\n  push:\n    branches: [dev]\n', trunk).details[0], /pushes to dev, not only trunk/);
  // What cannot be read is unverified, never ok: an unknown push filter, an empty branch list, and a
  // branch that is not main while the default branch is unknown (offline, no origin/HEAD).
  for (const [on, extra, pattern] of [
    ['on:\n  pull_request:\n  push:\n    branches: [main]\n    branch: [dev]\n', {}, /its push trigger has a filter this check does not read \(branch\)/],
    ['on:\n  pull_request:\n  push:\n    branches: []\n', {}, /its push branch filter could not be read/],
    ['on:\n  pull_request:\n  push:\n    branches: [trunk]\n', { offline: true }, /the default branch is unknown/],
  ]) {
    const result = p7(on, github(), extra);
    assert.equal(result.status, 'unverified', on);
    assert.match(result.details[0], pattern, on);
    assert.equal(result.findings[0].unverified, true, on);
  }
  assert.equal(p7(ON, github(), { offline: true }).status, 'ok', 'push to main needs no default branch');
  // An unreadable workflow leaves P7 unverified, as it does P3 and P4.
  assert.equal(check(repo(t, { 'ci.yml': AGGREGATE, 'other.yml': 'on: {pull_request: {}}\n' })).checks.P7.status, 'unverified');
  // P7 drift is the repository's controller's work in a pull request (a workflow weakness), never
  // the owner's by hand, and it does not hold back Toolkit's ruleset.
  const migration = require(path.join(scripts, 'toolkit-governance-migration.cjs'));
  const pushAll = check(repo(t, { 'ci.yml': withOn('on: [push, pull_request]\n') }), github({ checks: [] }));
  assert.equal(pushAll.status, 'drift');
  assert.equal(migration.protectionOffer(pushAll).offered, true, 'the ruleset is still offered');
  assert.ok(migration.workflowNotes(pushAll).some(note => /its push trigger runs on pushes to every branch/.test(note)));
  const weakness = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  const task = weakness.taskFor(migration.workflowFindings(pushAll).find(item => item.kind === 'second-run'));
  assert.match(task.title, /^CI: Required check "validate" can run twice on the same commit \(\.github\/workflows\/ci\.yml\)$/);
  assert.match(task.body, /### FIX\n\n.*refresh governance/);
  // PR 1855 G2 L3: the task names the both-events case and says to keep one of the two events.
  const bothEvents = check(repo(t, { 'ci.yml': withOn('on: [pull_request, pull_request_target]\n') }), github({ checks: [] }));
  const bothTask = weakness.taskFor(migration.workflowFindings(bothEvents).find(item => item.kind === 'second-run'));
  assert.match(bothTask.body, /### IF WE SKIP\n\n.*both `pull_request` and `pull_request_target`/);
  assert.match(bothTask.body, /### FIX\n\n.*keep `pull_request` or `pull_request_target`, not both/);
  // PR 1822 G2 round 2 S1: an older plain-text workflow edited by hand (a tag pin) keeps the push to
  // every branch, and the refresh leaves it as it is; P7 names it.
  const olderEdited = ['name: Plain text', 'on:', '  pull_request:', '  push:', "    branches: ['**']", 'permissions:', '  contents: read', 'jobs:', '  plain-text:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '      - run: node .github/scripts/plain-text-check.cjs', ''].join('\n');
  const editedRoot = repo(t, { 'plain-text.yml': olderEdited });
  const editedResult = protection.defaultBranchProtection(editedRoot, { requiredChecks: ['plain-text'], reader: github({ checks: [{ context: 'plain-text', integration_id: 15368 }] }), commit: headOf(editedRoot) });
  assert.equal(editedResult.checks.P7.status, 'drift');
  assert.match(editedResult.checks.P7.details[0], /^"plain-text" \(\.github\/workflows\/plain-text\.yml\): its push trigger runs on pushes to \*\*, not only main/);
});

test('P-23: each shared hostile input placed among the push filters or the events leaves P7 not ok', () => {
  const ON = 'on:\n  pull_request:\n  push:\n    branches: [main]\n';
  const base = AGGREGATE.replace('on:\n  pull_request:\n  push:\n    branches:\n      - main\n', ON);
  const p7 = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(text) }], 'main').P7.status;
  assert.equal(p7(base), 'ok', 'the base workflow is ok');
  const families = ['line-breaks', 'continued-lines', 'quoting', 'yaml-structure', 'indents', 'invisible'];
  for (const depth of [4, 2]) {
    // depth 4: a filter of the push trigger; depth 2: an event of its own.
    const place = shape => shape.place === 'start' ? `${shape.text}${base}` : shape.place === 'end' ? `${base}${shape.text}` : base.replace(ON, `${ON}${hostile.indent(shape.text, depth)}\n`);
    hostile.expectDefaultDeny(assert, (text, shape) => p7(place(shape)) === 'ok', hostile.cases(families, ['yaml']), {
      // A leading byte order mark is removed before reading, as YAML does: the workflow is unchanged.
      allow: ['bom-at-start'],
    });
  }
});

// The merge readers count a required check's pass only from the one workflow file P3 places it at
// (required-checks.cjs). Red on the parent: a pass from any GitHub Actions workflow file counted, so a
// second workflow with a job of the same name could turn a required check green.
test('P-24: a required name is placed only where P3 finds exactly one plain producer, alike from git and from GitHub\'s folder read', (t) => {
  const facts = require('./support/check-facts.cjs');
  const plain = facts.workflow('validate');
  const cases = [
    ['one producer', { 'ci.yml': AGGREGATE }, 'ok', '.github/workflows/ci.yml'],
    ['no producer', { 'ci.yml': AGGREGATE.replace('  validate:  # the required check', '  verify:') }, 'drift', undefined],
    ['two producers', { 'ci.yml': AGGREGATE, 'other.yml': plain }, 'drift', undefined],
    ['a matrix job beside the producer', { 'ci.yml': AGGREGATE, 'm.yml': 'on: pull_request\njobs:\n  validate:\n    strategy:\n      matrix:\n        os: [x]\n' }, 'unverified', undefined],
    ['an expression name beside the producer', { 'ci.yml': AGGREGATE, 'e.yml': 'on: pull_request\njobs:\n  a:\n    name: validate${{ matrix.os }}\n' }, 'unverified', undefined],
    ['a name differing only in case beside the producer', { 'ci.yml': AGGREGATE, 'c.yml': facts.workflow('Validate') }, 'unverified', undefined],
  ];
  for (const [label, files, p3, file] of cases) {
    const root = repo(t, files);
    assert.equal(check(root).checks.P3.status, p3, label);
    const fromGit = protection.defaultBranchProducers(root, headOf(root), ['validate']);
    assert.equal(fromGit.get('validate'), file, `${label}: git`);
    const tree = facts.workflowTree(Object.fromEntries(Object.entries(files).map(([name, text]) => [`.github/workflows/${name}`, text])));
    assert.deepEqual(protection.requiredCheckProducers(['validate'], protection.workflowsFromTree(tree)), fromGit, `${label}: GraphQL`);
  }
  // A workflow file that cannot be read never names a producer, so a pass from it never counts.
  const root = repo(t, { 'ci.yml': AGGREGATE });
  assert.equal(protection.defaultBranchProducers(root, 'f'.repeat(40), ['validate']), null, 'an unreadable commit places nothing');
});

test('P-24: GitHub\'s folder read is read only as a plain listing of whole blob texts', () => {
  const facts = require('./support/check-facts.cjs');
  const tree = facts.workflowTree();
  const entry = tree.entries[0];
  const read = protection.workflowsFromTree(tree);
  assert.deepEqual(read.map(item => item.file), ['.github/workflows/validate.yml']);
  assert.ok(read[0].workflow, 'a plain blob is read');
  assert.deepEqual(protection.workflowsFromTree(null), [], 'no folder: no workflows');
  for (const bad of [undefined, {}, { __typename: 'Blob' }, { __typename: 'Tree' }, { __typename: 'Tree', entries: [{ ...entry, name: 'a/b.yml' }] }, { __typename: 'Tree', entries: [{ ...entry, name: null }] }]) {
    assert.equal(protection.workflowsFromTree(bad), null, JSON.stringify(bad));
  }
  const unreadable = {
    truncated: { ...entry, object: { ...entry.object, isTruncated: true } },
    binary: { ...entry, object: { ...entry.object, isBinary: true } },
    symlink: { ...entry, mode: 0o120000 },
    subtree: { ...entry, type: 'tree' },
    oversized: { ...entry, object: { ...entry.object, byteSize: 10 * 1024 * 1024 } },
    'no text': { ...entry, object: { ...entry.object, text: null } },
    'no object': { ...entry, object: null },
  };
  for (const [label, item] of Object.entries(unreadable)) {
    assert.deepEqual(protection.workflowsFromTree({ __typename: 'Tree', entries: [item] }), [{ file: '.github/workflows/validate.yml', error: 'unreadable' }], label);
  }
  assert.deepEqual(protection.workflowsFromTree({ __typename: 'Tree', entries: [{ ...entry, name: 'README.md' }] }), [], 'only .yml and .yaml files are workflows');
});

// PR 2037 G2 L1: a governed copy of the Toolkit Tests workflow ends its `tests` job with the pinned
// Toolkit's aggregate command, `node .toolkit/repo/scripts/run-tests.cjs --verify-jobs tests`. P4
// trusts that command only beside the job's own checkout of the Toolkit repository at a full commit
// SHA into .toolkit, before the step, with nothing else checked out there; anything else is
// unverified. The repository's own `repo/scripts/run-tests.cjs` stays trusted in any repository (P-25b).
test('P-25: P4 accepts the pinned .toolkit aggregate only beside a Toolkit checkout at a full commit SHA', () => {
  const renderer = require(path.join(scripts, 'toolkit-tests-workflow.cjs'));
  const { testConfig } = require('./support/test-config-fixture.cjs');
  const template = fs.readFileSync(path.join(__dirname, '..', '..', renderer.TEMPLATE_REL), 'utf8').replace(/\r\n/g, '\n');
  const commit = '0123456789abcdef0123456789abcdef01234567';
  const pinned = renderer.render(template, testConfig(), { commit, pinned: true });
  const [before, testsJob] = [pinned.slice(0, pinned.indexOf('\n  tests:\n')), pinned.slice(pinned.indexOf('\n  tests:\n'))];
  assert.match(testsJob, /run: node \.toolkit\/repo\/scripts\/run-tests\.cjs --verify-jobs tests\n/);
  const verdict = job => protection.producerVerdict(['tests'], [{ file: 'toolkit-tests.yml', workflow: protection.readWorkflow(`${before}${job}`) }], 'main').P4;
  assert.equal(verdict(testsJob).status, 'ok', verdict(testsJob).details.join('\n'));
  assert.equal(verdict(testsJob.replace(/\n/g, '\r\n')).status, 'ok', 'CRLF copy');
  const checkout = `      - name: Check out the Toolkit\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          repository: weijunswj/ai-agent-toolkit\n          ref: ${commit}\n          path: .toolkit\n          persist-credentials: false\n`;
  assert.ok(testsJob.includes(checkout), 'the render has the checkout these cases change');
  const aggregate = '      - name: Check every job passed\n';
  const without = testsJob.replace(`${checkout}\n`, '');
  const mustFail = {
    'no Toolkit checkout': without,
    'ref by branch': testsJob.replace(`ref: ${commit}`, 'ref: main'),
    'ref by short SHA': testsJob.replace(`ref: ${commit}`, `ref: ${commit.slice(0, 12)}`),
    'ref from an expression': testsJob.replace(`ref: ${commit}`, 'ref: ${{ inputs.ref }}'),
    'no ref': testsJob.replace(`          ref: ${commit}\n`, ''),
    'another repository': testsJob.replace('repository: weijunswj/ai-agent-toolkit', 'repository: someone-else/ai-agent-toolkit'),
    'no repository': testsJob.replace('          repository: weijunswj/ai-agent-toolkit\n', ''),
    'another path': testsJob.replace('path: .toolkit', 'path: toolkit'),
    'checkout action by tag': testsJob.replace('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          repository', 'actions/checkout@v7\n        with:\n          repository'),
    'another action': testsJob.replace('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          repository', 'someone/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with:\n          repository'),
    'checkout after the aggregate': `${without}\n${checkout}`,
    'a second checkout into .toolkit': testsJob.replace(aggregate, `${checkout.replace(`ref: ${commit}`, 'ref: main').replace('Check out the Toolkit', 'Again')}\n${aggregate}`),
    'a flow-mapping with': testsJob.replace(`        with:\n          repository: weijunswj/ai-agent-toolkit\n          ref: ${commit}\n          path: .toolkit\n          persist-credentials: false\n`, `        with: {repository: weijunswj/ai-agent-toolkit, ref: ${commit}, path: .toolkit}\n`),
  };
  // Each case fails for its own reason, not by accident.
  const reasons = {
    'no Toolkit checkout': /no step checks out the Toolkit/,
    'ref by branch': /not at a full commit SHA/,
    'ref by short SHA': /not at a full commit SHA/,
    'ref from an expression': /not at a full commit SHA/,
    'no ref': /not at a full commit SHA/,
    'another repository': /is not of weijunswj\/ai-agent-toolkit/,
    'no repository': /is not of weijunswj\/ai-agent-toolkit/,
    'another path': /no step checks out the Toolkit/,
    'checkout action by tag': /not actions\/checkout pinned to a full commit SHA/,
    'another action': /not actions\/checkout pinned to a full commit SHA/,
    'checkout after the aggregate': /comes after the aggregate step/,
    'a second checkout into .toolkit': /2 steps check out into \.toolkit/,
    'a flow-mapping with': /outside the YAML subset/,
  };
  assert.deepEqual(Object.keys(reasons).sort(), Object.keys(mustFail).sort());
  for (const [name, job] of Object.entries(mustFail)) {
    assert.notEqual(job, testsJob, `${name} changes the job`);
    const result = verdict(job);
    assert.equal(result.status, 'unverified', name);
    assert.match(result.details.join('\n'), reasons[name], name);
  }
  // A path spelled ./.toolkit or .toolkit/ is the same folder: a second checkout there is seen.
  for (const spelling of ['./.toolkit', '.toolkit/']) {
    const again = testsJob.replace(aggregate, `${checkout.replace('path: .toolkit', `path: ${spelling}`).replace('Check out the Toolkit', 'Again')}\n${aggregate}`);
    assert.match(verdict(again).details.join('\n'), /2 steps check out into \.toolkit/, spelling);
    // Alone, the folder matches but the path is not written exactly .toolkit.
    assert.match(verdict(testsJob.replace('path: .toolkit', `path: ${spelling}`)).details.join('\n'), /path is not exactly \.toolkit/, spelling);
  }
  // A checkout into a folder below .toolkit, or into .Toolkit (one folder on Windows), replaces part
  // of the Toolkit's files; a block-scalar input is skipped unread, so it is never taken as a value.
  const second = path => testsJob.replace(aggregate, `      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with:\n          repository: someone-else/scripts\n          path: ${path}\n\n${aggregate}`);
  for (const below of ['.toolkit/repo', '.toolkit/repo/scripts', '.Toolkit', '.toolkit\\repo', '.\\.toolkit']) {
    assert.match(verdict(second(below)).details.join('\n'), /2 steps check out into \.toolkit/, below);
  }
  assert.match(verdict(second('|\n            .toolkit')).details.join('\n'), /`with` could not be read/);
  assert.match(verdict(testsJob.replace(`ref: ${commit}`, `ref: |\n            ${commit}`)).details.join('\n'), /not at a full commit SHA/);
  assert.match(verdict(testsJob.replace('repository: weijunswj/ai-agent-toolkit', 'repository: >-\n            weijunswj/ai-agent-toolkit')).details.join('\n'), /is not of weijunswj\/ai-agent-toolkit/);
  assert.equal(verdict(testsJob.replace('repository: weijunswj/ai-agent-toolkit', 'repository: WeiJunSWJ/AI-Agent-Toolkit')).status, 'ok', 'GitHub names ignore letter case');
  assert.equal(verdict(second('elsewhere')).status, 'ok', 'a checkout outside .toolkit changes nothing');
  // PR 2084 G2 M1: the runner reads `with` keys in any letter case and actions/checkout resolves
  // `path` against the workspace, so each of these runs code other than the pinned Toolkit checkout
  // and is unverified, for its own reason.
  const later = (inputs, uses = 'actions/checkout@v4') => testsJob.replace(aggregate, `      - uses: ${uses}\n        with:\n${inputs.map(line => `          ${line}\n`).join('')}\n${aggregate}`);
  const onToolkit = (lines, at = '          path: .toolkit\n') => testsJob.replace(at, `${at}${lines}`);
  const shapes = {
    'a later Path: .toolkit': [later(['repository: someone-else/scripts', 'ref: main', 'Path: .toolkit']), /2 steps check out into \.toolkit/],
    'a later PATH: .toolkit': [later(['repository: someone-else/scripts', 'ref: main', 'PATH: .toolkit']), /2 steps check out into \.toolkit/],
    'a later x/../.toolkit': [later(['repository: someone-else/scripts', 'path: x/../.toolkit']), /2 steps check out into \.toolkit/],
    'a later workspace expression': [later(['repository: someone-else/scripts', 'path: ${{ github.workspace }}/.toolkit']), /path cannot be placed/],
    'a later absolute path': [later(['repository: someone-else/scripts', 'path: /home/runner/work/repo/repo/.toolkit']), /path cannot be placed/],
    'a later Windows absolute path': [later(['repository: someone-else/scripts', 'path: D:\\a\\repo\\repo\\.toolkit']), /path cannot be placed/],
    'a later path above the workspace': [later(['repository: someone-else/scripts', 'path: ../repo/.toolkit']), /path cannot be placed/],
    'a later null path': [later(['repository: someone-else/scripts', 'path: null']), /path cannot be placed/],
    'a later root checkout': [later(['fetch-depth: 0']), /after the Toolkit checkout writes the workspace root/],
    'a later root checkout with path: .': [later(['path: .']), /after the Toolkit checkout writes the workspace root/],
    'a later root checkout by any action': [later(['path: ./'], 'someone/unpack@v1'), /after the Toolkit checkout writes the workspace root/],
    'github-server-url on the Toolkit checkout': [onToolkit('          github-server-url: https://git.example.test\n'), /sets github-server-url, an input P4 does not allow/],
    'GITHUB-SERVER-URL on the Toolkit checkout': [onToolkit('          GITHUB-SERVER-URL: https://git.example.test\n'), /sets github-server-url, an input P4 does not allow/],
    'a token on the Toolkit checkout': [onToolkit('          token: example\n'), /sets token, an input P4 does not allow/],
    'path twice in two letter cases': [onToolkit('          Path: elsewhere\n'), /`uses` or `with` could not be read/],
    'if: false on the Toolkit checkout': [onToolkit('        if: false\n', '      - name: Check out the Toolkit\n'), /own `if` or continue-on-error/],
    'continue-on-error on the Toolkit checkout': [onToolkit('        continue-on-error: true\n', '      - name: Check out the Toolkit\n'), /own `if` or continue-on-error/],
    // PR 2084 G2 L3: a later path pattern can match .toolkit, and actions/download-artifact with no
    // path writes the workspace root.
    'a later cache of **/.toolkit': [later(['path: \'**/.toolkit\'', 'key: x'], 'actions/cache@v4'), /after the Toolkit checkout has a path pattern/],
    'a later cache of .tool*': [later(['path: .tool*', 'key: x'], 'actions/cache/restore@v4'), /after the Toolkit checkout has a path pattern/],
    'a later path with ?': [later(['path: .toolki?'], 'someone/unpack@v1'), /after the Toolkit checkout has a path pattern/],
    'a later path with [': [later(['path: .toolki[t]'], 'someone/unpack@v1'), /after the Toolkit checkout has a path pattern/],
    'a later download with no path': [later(['name: tools'], 'actions/download-artifact@v4'), /after the Toolkit checkout writes the workspace root/],
    'a later download in another letter case': [later(['pattern: tools-*'], 'Actions/Download-Artifact@v8'), /after the Toolkit checkout writes the workspace root/],
    // PR 2094 G2 L2: a second leading `!` includes again, and on Linux a backslash is a pattern's
    // escape, so each of these can resolve into .toolkit.
    'a later cache of !!.toolkit': [later(['path: \'!!.toolkit\'', 'key: x'], 'actions/cache@v4'), /after the Toolkit checkout has a path pattern/],
    'a later cache of ! !.toolkit': [later(['path: \'! !.toolkit\'', 'key: x'], 'actions/cache@v4'), /after the Toolkit checkout has a path pattern/],
    'a later cache of !!!!.toolkit': [later(['path: \'!!!!.toolkit\'', 'key: x'], 'actions/cache@v4'), /after the Toolkit checkout has a path pattern/],
    'a later cache of .\\toolkit': [later(['path: .\\toolkit', 'key: x'], 'actions/cache@v4'), /after the Toolkit checkout has a path pattern/],
    'a later cache of .tool\\kit': [later(['path: .tool\\kit', 'key: x'], 'actions/cache/restore@v4'), /after the Toolkit checkout has a path pattern/],
  };
  for (const [name, [job, reason]] of Object.entries(shapes)) {
    assert.notEqual(job, testsJob, `${name} changes the job`);
    const result = verdict(job);
    assert.equal(result.status, 'unverified', name);
    assert.match(result.details.join('\n'), reason, name);
  }
  // Inputs in another letter case are the same inputs; the repository's own checkout before the
  // Toolkit's (as the render has it), a plain false continue-on-error and a checkout elsewhere stay ok.
  assert.equal(verdict(testsJob.replace(`          repository: weijunswj/ai-agent-toolkit\n          ref: ${commit}\n          path: .toolkit\n          persist-credentials: false\n`, `          Repository: weijunswj/ai-agent-toolkit\n          REF: ${commit}\n          path: .toolkit\n          Persist-Credentials: false\n`)).status, 'ok', 'input keys in any letter case');
  assert.equal(verdict(onToolkit('        continue-on-error: false\n', '      - name: Check out the Toolkit\n')).status, 'ok', 'a plain false continue-on-error');
  assert.equal(verdict(later(['path: sub/../elsewhere'])).status, 'ok', 'a later checkout that resolves outside .toolkit');
  // A pattern before the Toolkit checkout is replaced by it, and a download into a named folder stays
  // there (PR 2084 G2 L3's controls).
  assert.equal(verdict(testsJob.replace('      - name: Check out the Toolkit\n', '      - uses: actions/cache@v4\n        with:\n          path: \'**/.toolkit\'\n          key: x\n\n      - name: Check out the Toolkit\n')).status, 'ok', 'a pattern before the Toolkit checkout');
  assert.equal(verdict(later(['name: tools', 'path: downloads'], 'actions/download-artifact@v4')).status, 'ok', 'a later download into a named folder');
  assert.equal(verdict(later(['path: \'!.toolkit\'', 'key: x'], 'actions/cache@v4')).status, 'ok', 'a later exclusion alone writes nothing');
  // The shared hostile inputs, placed in the Toolkit checkout's inputs or at the start or end of the
  // document, are unverified: any input there beyond the four the render writes is refused, so
  // only a leading byte order mark, which the reader removes as YAML does, stays ok.
  const place = shape => shape.place === 'start' ? `${shape.text}${before}${testsJob}` : shape.place === 'end' ? `${before}${testsJob}${shape.text}`
    : `${before}${testsJob.replace('          repository: weijunswj/ai-agent-toolkit\n', `${hostile.indent(shape.text, 10)}\n          repository: weijunswj/ai-agent-toolkit\n`)}`;
  const accepts = shape => protection.producerVerdict(['tests'], [{ file: 'toolkit-tests.yml', workflow: protection.readWorkflow(place(shape)) }], 'main').P4.status === 'ok';
  hostile.expectDefaultDeny(assert, (text, shape) => shape.place === 'name' || accepts(shape), hostile.cases(['line-breaks', 'continued-lines', 'quoting', 'yaml-structure', 'indents', 'invisible'], ['yaml']), {
    allow: ['bom-at-start'],
  });
  // The .toolkit form is the pinned Toolkit's command only: any other leading folder is not one.
  for (const other of ['node ./.toolkit/repo/scripts/run-tests.cjs', 'node .toolkit2/repo/scripts/run-tests.cjs', 'node x/.toolkit/repo/scripts/run-tests.cjs']) {
    const result = verdict(testsJob.replace('node .toolkit/repo/scripts/run-tests.cjs', other));
    assert.equal(result.status, 'unverified', other);
    assert.match(result.details.join('\n'), /no step ends with/, other);
  }
});

// The decision on PR 2037 G2 L1's second half: P4 keeps trusting a repository's own
// `repo/scripts/run-tests.cjs`, whatever repository it is in. P4 proves the workflow wiring (the
// step's exit code is that command's, and it gets every needed job's result); the script itself is
// that repository's own code under its own review, like the tests it checks, and Toolkit reads no
// repository's code to judge it. Governed copies run the pinned Toolkit's command (P-25).
test('P-25b: P4 trusts a repository\'s own repo/scripts/run-tests.cjs aggregate in any repository', (t) => {
  const root = repo(t, { 'ci.yml': AGGREGATE }, 'https://github.com/example-owner/example-repo.git');
  assert.equal(check(root).checks.P4.status, 'ok');
  const toolkit = repo(t, { 'ci.yml': AGGREGATE }, 'https://github.com/weijunswj/ai-agent-toolkit.git');
  assert.equal(check(toolkit).checks.P4.status, 'ok');
});

// `permissions: {}` is common GitHub hardening (no token scopes at all). An empty flow mapping holds
// no structure, so it is read as an empty mapping wherever the reader reads a mapping, and anywhere it
// never reads; `[]` is read as an empty list. Every other flow mapping, and `{}` where the reader reads
// a list or a value, stays outside the subset.
const WEEKLY = [
  'name: Weekly helper check',
  '',
  '# Once a week: is a newer helper out? Opens or updates one tracking issue.',
  'on:',
  '  schedule:',
  '    - cron: "17 1 * * 1"  # Mondays 01:17 UTC',
  '  workflow_dispatch: {}',
  '',
  'permissions: {}',
  '',
  'jobs:',
  '  check:',
  '    name: Weekly helper check',
  '    runs-on: ubuntu-24.04',
  '    needs: []',
  '    env: {}',
  '    permissions:',
  '      contents: read',
  '      issues: write',
  '    steps:',
  '      - name: Check out repository',
  '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with: {}',
  '      - name: Check',
  '        env: { }',
  '        run: python scripts/check_helper_updates.py',
  '',
].join('\n');

test('P-26: empty `{}` and `[]` values read as empty, so a permissions: {} workflow stays conformant', (t) => {
  const result = check(repo(t, { 'ci.yml': AGGREGATE, 'weekly.yml': WEEKLY }));
  assert.equal(result.status, 'conformant', JSON.stringify(result.checks, null, 1));
  assert.deepEqual(statuses(result), { P1: 'ok', P2: 'ok', P3: 'ok', P4: 'ok', P5: 'ok', P6: 'ok', P7: 'ok' });
  const read = protection.readWorkflow(WEEKLY);
  assert.deepEqual(read.problems, []);
  assert.deepEqual([...read.triggers.keys()].sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(read.jobs[0].needs, []);
  assert.deepEqual(read.jobs[0].unreadable, []);
  assert.deepEqual(read.jobs[0].env, {});
  assert.deepEqual(read.jobs[0].steps.map(step => [step.with, step.env]), [[{}, {}], [{}, {}]]);
  // `{}` where the reader reads a list or a value, or any flow mapping with something in it, is
  // still outside the subset, with the line named.
  const outside = {
    'non-empty permissions': WEEKLY.replace('permissions: {}', 'permissions: {contents: read}'),
    'steps as {}': WEEKLY.replace(/    steps:\n[\s\S]*$/, '    steps: {}\n'),
    'needs as {}': WEEKLY.replace('    needs: []', '    needs: {}'),
    'name as {}': WEEKLY.replace('    name: Weekly helper check', '    name: {}'),
    'if as {}': WEEKLY.replace('    needs: []', '    if: {}'),
    'branches as {}': WEEKLY.replace('  workflow_dispatch: {}', '  push:\n    branches: {}'),
    'env value as {}': WEEKLY.replace('    env: {}', '    env:\n      MODE: {}'),
    'run as {}': WEEKLY.replace('        run: python scripts/check_helper_updates.py', '        run: {}'),
    'empty mapping then children': WEEKLY.replace('permissions: {}', 'permissions: {}\n  contents: write'),
    // A list item the reader reads is a scalar or a step, never an empty mapping (G2 round 1 M2: these read
    // as the text {} and could turn a file it cannot read into a conformant one).
    'needs item {}': WEEKLY.replace('    needs: []', '    needs:\n      - {}'),
    'step {}': WEEKLY.replace('    steps:\n', '    steps:\n      - {}\n'),
    'event item {}': WEEKLY.replace(/^on:\n[\s\S]*?workflow_dispatch: \{\}\n/m, 'on:\n  - {}\n'),
    'schedule item {}': WEEKLY.replace('    - cron: "17 1 * * 1"  # Mondays 01:17 UTC', '    - {}'),
    'branches item {}': WEEKLY.replace('  workflow_dispatch: {}', '  push:\n    branches:\n      - {}'),
    'branches-ignore item {}': WEEKLY.replace('  workflow_dispatch: {}', '  push:\n    branches-ignore:\n      - {}'),
    'paths item {}': WEEKLY.replace('  workflow_dispatch: {}', '  pull_request:\n    paths:\n      - {}'),
    'types item {}': WEEKLY.replace('  workflow_dispatch: {}', '  pull_request:\n    types:\n      - {}'),
  };
  const verdicts = text => protection.producerVerdict(['validate'], [{ file: 'ci.yml', workflow: protection.readWorkflow(AGGREGATE) }, { file: 'weekly.yml', workflow: protection.readWorkflow(text) }], 'main');
  assert.deepEqual(Object.values(verdicts(WEEKLY)).map(entry => entry.status), ['ok', 'ok', 'ok']);
  for (const [name, text] of Object.entries(outside)) {
    assert.notEqual(text, WEEKLY, `${name} changes the workflow`);
    const unread = verdicts(text);
    assert.equal(unread.P3.status, 'unverified', name);
    assert.match(unread.P3.details.join('\n'), /weekly\.yml: it is outside the YAML subset this check follows \(line \d+ /, name);
  }
  assert.match(verdicts(outside['steps as {}']).P3.details.join('\n'), /gives "steps" an empty mapping \(\{\}\) where this check reads a list or a value/);
  assert.match(verdicts(outside['needs item {}']).P3.details.join('\n'), /gives a list item an empty mapping \(\{\}\), which this check never reads as a list item/);
});
