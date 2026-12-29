'use strict';

// The Toolkit Tests workflow render (repo/scripts/toolkit-tests-workflow.cjs): one template and a
// repository's test config make .github/workflows/toolkit-tests.yml. Toolkit's own copy is its
// render, a governed copy runs the Toolkit's engine at a pinned commit, and the template's shape is
// checked before anything is written.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const render = require('../scripts/toolkit-tests-workflow.cjs');
const { testConfig, writeTestConfig } = require('./support/test-config-fixture.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
// LF, as the render reads it: a Windows checkout gives CRLF, which the fixture edits below would miss.
const TEMPLATE = read(render.TEMPLATE_REL).replace(/\r\n/g, '\n');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const LIMIT = `${render.FETCH_LIMIT.join('\n')}\n`;
const SETUP_USES = '        uses: ./.github/actions/toolkit-test-setup\n';

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

const count = (text, part) => text.split(part).length - 1;
// The lines of one job of a rendered workflow.
const jobText = (text, job) => {
  const start = text.indexOf(`\n  ${job}:\n`);
  const next = text.slice(start + 1).search(/\n {2}[a-z-]+:\n/);
  return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
};

test("Toolkit's copy is the render of the template and its test config, and --check says so", () => {
  assert.deepEqual(render.checkoutErrors(ROOT), []);
  const out = sink();
  assert.equal(render.main(['--check'], { root: ROOT, out, err: sink() }), 0);
  assert.equal(out.text(), '.github/workflows/toolkit-tests.yml is the render of repo/contracts/ci/toolkit-tests.yml and .github/toolkit-tests.json.\n');
  const copy = read(render.WORKFLOW_REL);
  assert.match(copy, /^# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED tests toolkit=[0-9a-f]{40} sha256=[0-9a-f]{12} layout=1\r?\n# Rendered from the Toolkit's template/);
  // Toolkit runs its own checkout, so a pull request's engine change is what its run uses.
  assert.doesNotMatch(copy, /\.toolkit\/repo\/scripts|Check out the Toolkit/);
  assert.equal(count(copy, SETUP_USES.replace('\n', '')), 2, 'both legs run the setup action');
  assert.equal(count(copy, '#toolkit-tests:'), 0);
});

test('the render puts services on the Linux legs, the setup action and secrets on both legs, and nothing for none', () => {
  const none = render.render(TEMPLATE, testConfig(), { commit: COMMIT });
  assert.equal(count(none, 'uses: ./.github/actions/'), 0);
  assert.equal(count(none, 'services:'), 0);
  assert.equal(count(none, 'secrets.'), 0);
  assert.match(none, /\n {6}- name: Run test leg\n {8}run: node repo\/scripts\/run-tests\.cjs --shard/);
  const config = testConfig({
    setup: true,
    services: { db: { image: 'postgres:16.4', ports: ['5432:5432'], env: { POSTGRES_PASSWORD: 'example-only' }, options: '--health-cmd pg_isready' }, cache: { image: 'redis:7' } },
    secrets: ['EXAMPLE_TOKEN', 'OTHER_KEY'],
  });
  const full = render.render(TEMPLATE, config, { commit: COMMIT });
  const linux = jobText(full, 'tests-linux');
  const windows = jobText(full, 'tests-windows');
  assert.ok(linux.includes([
    '    services:',
    '      db:',
    '        image: postgres:16.4',
    '        ports:',
    "          - '5432:5432'",
    '        env:',
    "          POSTGRES_PASSWORD: 'example-only'",
    "        options: '--health-cmd pg_isready'",
    '      cache:',
    '        image: redis:7',
    '    steps:',
  ].join('\n')), linux);
  assert.equal(count(windows, 'services:'), 0, 'Windows runners have no service containers');
  for (const leg of [linux, windows]) {
    assert.ok(leg.includes(`      - name: Set up the repository\n${SETUP_USES}\n      - name: Run test leg\n        env:\n          EXAMPLE_TOKEN: \${{ secrets.EXAMPLE_TOKEN }}\n          OTHER_KEY: \${{ secrets.OTHER_KEY }}\n        run: node repo/scripts/run-tests.cjs`), leg);
  }
  for (const job of ['route', 'tests']) assert.equal(count(jobText(full, job), 'secrets.'), 0, `${job} gets no secret`);
  // The header hashes the body without its pins, and the same input renders the same bytes.
  assert.equal(render.render(TEMPLATE, config, { commit: COMMIT }), full);
  assert.match(full, new RegExp(`^# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED tests toolkit=${COMMIT} sha256=[0-9a-f]{12} layout=1\\n`));
});

test('a governed copy checks out the Toolkit at its pinned commit after every checkout and runs its engine from there', () => {
  const pinned = render.render(TEMPLATE, testConfig(), { commit: COMMIT, pinned: true });
  const jobs = ['route', 'tests-linux', 'tests-windows', 'tests-gate', 'tests'];
  for (const job of jobs) {
    const text = jobText(pinned, job);
    assert.ok(text.includes(`${LIMIT}\n      - name: Check out the Toolkit\n        uses: actions/checkout@`), job);
    assert.ok(text.includes(`          repository: weijunswj/ai-agent-toolkit\n          ref: ${COMMIT}\n          path: .toolkit\n          persist-credentials: false\n${LIMIT}`), job);
    const reads = !['route', 'tests-gate', 'tests'].includes(job);
    assert.equal(count(text, `          fetch-depth: ${reads ? 0 : 1}\n`), 1, `${job}: the test legs keep the whole history unless the config says otherwise`);
    assert.equal(count(text, `    timeout-minutes: ${reads ? 30 : 20}\n`), 1, job);
  }
  assert.equal(count(pinned, 'Check out the Toolkit'), jobs.length);
  assert.doesNotMatch(pinned, /node repo\/scripts\//, 'every engine command runs the pinned Toolkit');
  assert.equal(count(pinned, 'node .toolkit/repo/scripts/'), 8);
  assert.match(pinned, /\n# A copy of the Toolkit's test workflow, rendered at the Toolkit commit above/);
  assert.throws(() => render.render(TEMPLATE, testConfig(), { commit: 'main', pinned: true }), /full 40-character SHA/);
  assert.throws(() => render.renderBody(TEMPLATE, testConfig(), 'abc'), /full 40-character SHA/);
  // A template whose checkout steps changed shape stops a pinned render instead of missing a job.
  const odd = TEMPLATE.replace('#toolkit-tests:history\n          persist-credentials: false\n', '#toolkit-tests:history\n          fetch-tags: true\n          persist-credentials: false\n');
  assert.notEqual(odd, TEMPLATE);
  assert.throws(() => render.render(TEMPLATE.replace(LIMIT, ''), testConfig(), { commit: COMMIT, pinned: true }), /checkout steps changed shape/, 'a checkout without the limit');
  assert.throws(() => render.render(odd, testConfig(), { commit: COMMIT, pinned: true }), /checkout steps changed shape/);
});

test('the test legs fetch what the history key of the config says, in both kinds of copy, and no other job changes', () => {
  const whole = render.render(TEMPLATE, testConfig(), { commit: COMMIT });
  assert.equal(render.render(TEMPLATE, testConfig({ history: 'whole' }), { commit: COMMIT }), whole);
  for (const pinned of [false, true]) {
    const [before, after] = [{}, { history: 'one-commit' }].map((more) => render.render(TEMPLATE, testConfig(more), { commit: COMMIT, pinned }));
    for (const job of ['route', 'tests-linux', 'tests-windows', 'tests-gate', 'tests']) {
      const legs = ['tests-linux', 'tests-windows'].includes(job);
      assert.equal(count(jobText(before, job), 'fetch-depth: 0'), legs ? 1 : 0, job);
      assert.equal(jobText(after, job), jobText(before, job).replace('fetch-depth: 0', 'fetch-depth: 1'), job);
    }
  }
});

test('a template or config the render does not expect stops it, naming why', () => {
  const cases = [
    ['a missing setup placeholder', TEMPLATE.replace('#toolkit-tests:setup\n', ''), testConfig(), /2 setup placeholder|1 setup placeholder/],
    ['an extra services placeholder', TEMPLATE.replace('#toolkit-tests:services\n', '#toolkit-tests:services\n#toolkit-tests:services\n'), testConfig(), /2 services placeholder line\(s\), not 1/],
    ['an unknown placeholder', `${TEMPLATE}#toolkit-tests:other\n`, testConfig(), /a placeholder the render does not know/],
    ['an unusable config', TEMPLATE, testConfig({ secrets: ['GITHUB_TOKEN'] }), /\.github\/toolkit-tests\.json is not usable:\n- secrets 1/],
    ['no config', TEMPLATE, null, /is not usable:\n- the test config is not a JSON object/],
  ];
  for (const [label, template, config, pattern] of cases) {
    assert.throws(() => render.render(template, config, { commit: COMMIT }), (error) => error instanceof render.RenderError && pattern.test(error.message), label);
  }
  assert.throws(() => render.render(TEMPLATE, testConfig(), { commit: 'HEAD' }), /full 40-character SHA/);
  assert.match(render.workflowErrors('name: x\n', TEMPLATE, testConfig()).join('\n'), /must start with its managed header line/);
  assert.match(render.workflowErrors(render.render(TEMPLATE, testConfig(), { commit: COMMIT }), TEMPLATE.replace('#toolkit-tests:setup\n', ''), testConfig()).join('\n'), /setup placeholder/);
});

test('the setup action may hide no failure, and a config that asks for it needs it', (t) => {
  assert.deepEqual(render.setupActionErrors(read(render.SETUP_ACTION_REL)), []);
  const action = 'runs:\n  using: composite\n  steps:\n    - name: Install\n      shell: bash\n      run: npm ci\n';
  assert.deepEqual(render.setupActionErrors(action), []);
  const refused = [
    ['another shell', action.replace('shell: bash', 'shell: pwsh'), /may only use shell: bash/],
    ['a shell that drops -e', action.replace('shell: bash', 'shell: bash {0}'), /may only use shell: bash/],
    ['a quoted shell key', action.replace('shell: bash', '"shell": sh'), /may only use shell: bash/],
    ['a hidden failure', action.replace('npm ci', 'npm ci || true'), /must not contain a command that hides a failure/],
    ['continue-on-error', action.replace('    - name: Install\n', '    - name: Install\n      continue-on-error: true\n'), /must not contain continue-on-error/],
    ['set +e', action.replace('npm ci', 'set +e; npm ci'), /must not contain set \+e/],
    ['if: false', action.replace('    - name: Install\n', '    - name: Install\n      if: false\n'), /must not contain if: false/],
  ];
  for (const [label, text, pattern] of refused) assert.match(render.setupActionErrors(text).join('\n'), pattern, label);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-tests-setup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = writeTestConfig(root, { setup: true });
  fs.mkdirSync(path.join(root, 'repo', 'contracts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(root, ...render.TEMPLATE_REL.split('/')), TEMPLATE);
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, ...render.WORKFLOW_REL.split('/')), render.render(TEMPLATE, config, { commit: COMMIT }));
  assert.deepEqual(render.checkoutErrors(root), ['.github/actions/toolkit-test-setup/action.yml is missing, and .github/toolkit-tests.json asks for it']);
  fs.mkdirSync(path.join(root, '.github', 'actions', 'toolkit-test-setup'), { recursive: true });
  fs.writeFileSync(path.join(root, ...render.SETUP_ACTION_REL.split('/')), action.replace('npm ci', 'npm ci || true'));
  assert.match(render.checkoutErrors(root).join('\n'), /hides a failure/);
  fs.writeFileSync(path.join(root, ...render.SETUP_ACTION_REL.split('/')), action);
  assert.deepEqual(render.checkoutErrors(root), []);
});

test('--write renders the copy at the checkout commit, keeps the commit of a current copy, and refuses a bad config', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-tests-write-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  writeTestConfig(root);
  fs.mkdirSync(path.join(root, 'repo', 'contracts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(root, ...render.TEMPLATE_REL.split('/')), TEMPLATE);
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const head = git('rev-parse', 'HEAD');
  const workflow = path.join(root, ...render.WORKFLOW_REL.split('/'));
  const err = sink();
  assert.equal(render.main(['--check'], { root, out: sink(), err }), 1);
  assert.match(err.text(), /toolkit-tests\.yml is missing; run node repo\/scripts\/toolkit-tests-workflow\.cjs --write/);
  assert.equal(render.main(['--write'], { root, out: sink(), err: sink() }), 0);
  assert.match(fs.readFileSync(workflow, 'utf8'), new RegExp(`^# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED tests toolkit=${head} `));
  assert.equal(render.main(['--check'], { root, out: sink(), err: sink() }), 0);
  // A current copy keeps its commit, so a rerun after later commits changes nothing.
  fs.writeFileSync(path.join(root, 'later.txt'), 'x');
  git('add', '.');
  git('commit', '-q', '-m', 'later');
  const before = fs.readFileSync(workflow, 'utf8');
  assert.equal(render.main(['--write'], { root, out: sink(), err: sink() }), 0);
  assert.equal(fs.readFileSync(workflow, 'utf8'), before);
  // A hand edit is drift; --write puts the render back at the new commit.
  fs.writeFileSync(workflow, before.replace('fail-fast: false', 'fail-fast: true'));
  const drift = sink();
  assert.equal(render.main(['--check'], { root, out: sink(), err: drift }), 1);
  assert.match(drift.text(), /differs from its render of repo\/contracts\/ci\/toolkit-tests\.yml and \.github\/toolkit-tests\.json from line \d+/);
  assert.equal(render.main(['--write'], { root, out: sink(), err: sink() }), 0);
  assert.match(fs.readFileSync(workflow, 'utf8'), new RegExp(`toolkit=${git('rev-parse', 'HEAD')} `));
  // An unusable config writes nothing.
  writeTestConfig(root, { pieces: [] });
  const written = fs.readFileSync(workflow, 'utf8');
  const refused = sink();
  assert.equal(render.main(['--write'], { root, out: sink(), err: refused }), 1);
  assert.match(refused.text(), /^Not written: \.github\/toolkit-tests\.json is not usable/);
  assert.equal(fs.readFileSync(workflow, 'utf8'), written);
  for (const argv of [[], ['--check', '--write'], ['--other']]) assert.equal(render.main(argv, { root, out: sink(), err: sink() }), 2);
});
