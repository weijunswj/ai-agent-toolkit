'use strict';

// CI check-up: one fixture per row of what it compares (parts, tests, scripts, speed, hygiene,
// status document), each with a clean twin that must report nothing for that row.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', '..', 'skills', 'secure-ci-cd', 'scripts', 'ci-checkup.cjs');
const checkup = require(SCRIPT);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SHA = 'a'.repeat(40);

const STATUS = (...workflows) => `# Current CI/CD Status\n\n${workflows.map((name) => `- .github/workflows/${name}`).join('\n')}\n`;
const WORKFLOW = (run, extra = '') => `name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@${SHA} # v4
      - name: Test
        run: ${run}
${extra}`;

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-checkup-'));
  for (const [rel, text] of Object.entries(files)) {
    if (text === undefined) continue;
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

function report(files, options = {}) {
  const dir = fixture({ 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml'), ...files });
  try { return checkup.checkup(dir, { github: false, ...options }).items; }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Tests that let the check-up look for gh point it at an empty config folder with no token, so a
// logged-in machine makes no GitHub call.
function offlineGh(t) {
  const saved = { ...process.env };
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-checkup-gh-'));
  process.env.GH_CONFIG_DIR = config;
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete process.env[key];
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); fs.rmSync(config, { recursive: true, force: true }); });
  return process.env;
}

function hits(items, check, rel) {
  return items.filter((entry) => entry.check === check && (rel === undefined || entry.path.replace(/:\d+$/, '') === rel));
}

test('parts: a package test script no step runs is a gap; the twin that runs it is clean', () => {
  const pkg = JSON.stringify({ scripts: { test: 'node --test' } });
  const gap = report({ 'package.json': pkg, 'a.test.js': '', '.github/workflows/ci.yml': WORKFLOW('node lint.js'), 'lint.js': '' });
  assert.equal(hits(gap, 'parts.package-script', 'package.json')[0].level, 'GAP');
  assert.match(hits(gap, 'parts.package-script', 'package.json')[0].fix, /npm run test/);
  assert.deepEqual(hits(gap, 'tests.unreached', 'a.test.js').map((e) => e.level), ['GAP']);
  const clean = report({ 'package.json': pkg, 'a.test.js': '', '.github/workflows/ci.yml': WORKFLOW('npm test') });
  const hashed = report({ 'package.json': pkg, 'a.test.js': '', '.github/workflows/ci.yml': WORKFLOW('echo "build #1" && npm test') });
  assert.deepEqual(hashed.filter((e) => e.level === 'GAP' && /^(parts|tests)\./.test(e.check)), [], 'a quoted # does not cut the real command');
  const escaped = report({ 'package.json': pkg, 'a.test.js': '', '.github/workflows/ci.yml': WORKFLOW("echo don\\'t # npm test") });
  assert.equal(hits(escaped, 'parts.package-script', 'package.json').length, 1, 'an escaped quote does not hide a comment');
  const unclosed = report({ 'package.json': pkg, 'a.test.js': '', '.github/workflows/ci.yml': WORKFLOW('echo "open # npm test') });
  assert.equal(hits(unclosed, 'parts.package-script', 'package.json').length, 1, 'a quote left open still lets the comment be cut');
  assert.deepEqual(hits(clean, 'parts.package-script'), []);
  assert.deepEqual(hits(clean, 'tests.unreached'), [], 'node --test in the package folder reaches its test files');
});

test('parts: a package script in a subfolder counts only when run there', () => {
  const files = { 'web/package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }) };
  assert.equal(hits(report({ ...files, '.github/workflows/ci.yml': WORKFLOW('npm run lint') }), 'parts.package-script', 'web/package.json').length, 1);
  assert.deepEqual(hits(report({ ...files, '.github/workflows/ci.yml': WORKFLOW('npm --prefix web run lint') }), 'parts.package-script'), []);
  assert.deepEqual(hits(report({ ...files, '.github/workflows/ci.yml': WORKFLOW('cd web && npm run lint') }), 'parts.package-script'), []);
});

test('parts: manifests and Dockerfiles with no build step are gaps', () => {
  const gap = report({ 'svc/go.mod': 'module x\n', 'Dockerfile': 'FROM scratch\n', '.github/workflows/ci.yml': WORKFLOW('echo hi') });
  assert.equal(hits(gap, 'parts.manifest', 'svc/go.mod')[0].level, 'GAP');
  assert.equal(hits(gap, 'parts.docker', 'Dockerfile')[0].level, 'GAP');
  const clean = report({ 'svc/go.mod': 'module x\n', 'Dockerfile': 'FROM scratch\n', '.github/workflows/ci.yml': WORKFLOW('|\n          cd svc && go test ./...\n          docker build .') });
  assert.deepEqual(hits(clean, 'parts.manifest'), []);
  assert.deepEqual(hits(clean, 'parts.docker'), []);
});

test('tests: a Python test folder no step reaches is a gap; pytest on it is clean', () => {
  const files = { 'pyproject.toml': '[project]\nname = "x"\n', 'app/core.py': 'X = 1\n', 'tests/test_core.py': 'from app import core\n' };
  const gap = report({ ...files, '.github/workflows/ci.yml': WORKFLOW('pip install .') });
  assert.deepEqual(hits(gap, 'tests.unreached', 'tests/test_core.py').map((e) => e.level), ['GAP']);
  const clean = report({ ...files, '.github/workflows/ci.yml': WORKFLOW('pytest tests') });
  assert.deepEqual(hits(clean, 'tests.unreached'), []);
  assert.deepEqual(hits(clean, 'scripts.untested'), [], 'the test imports app/core.py');
});

test('tests: a folder a reached script names is reached, so a custom runner needs no glob in CI', () => {
  const items = report({
    'scripts/run-tests.cjs': "const DIR = 'checks/unit';\n",
    'checks/unit/a.test.cjs': "require('../../scripts/run-tests.cjs');\n",
    '.github/workflows/ci.yml': WORKFLOW('node scripts/run-tests.cjs'),
  });
  assert.deepEqual(hits(items, 'tests.unreached'), []);
});

test('scripts: a script reached only through require is not flagged; a lone script is a CHECK', () => {
  const items = report({
    'lib/main.cjs': "require('./helper.cjs');\nrequire('./util');\n",
    'lib/helper.cjs': '',
    'lib/util.js': '',
    'tools/once.sh': 'echo once\n',
    'test/main.test.cjs': "require('../lib/main.cjs');\n",
    '.github/workflows/ci.yml': WORKFLOW('node --test test/'),
  });
  assert.deepEqual(hits(items, 'scripts.untested').map((e) => [e.level, e.path]), [['CHECK', 'tools/once.sh']]);
});

test('scripts: a script a test runs through its package script name is covered', () => {
  const items = report({
    'package.json': JSON.stringify({ scripts: { 'sync-docs': 'node tools/sync.cjs' } }),
    'tools/sync.cjs': '',
    'test/sync.test.cjs': "spawnSync('npm', ['run', 'sync-docs']);\n",
    '.github/workflows/ci.yml': WORKFLOW('node --test test/'),
  });
  assert.deepEqual(hits(items, 'scripts.untested'), []);
});

test('hygiene: unpinned actions, masked test steps, missing permissions and path filters', () => {
  const bad = `name: CI
on:
  pull_request:
    paths: ['src/**']
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Unit tests
        run: npm test || true
      - name: More tests
        continue-on-error: true
        run: npm test
      - name: Quiet
        shell: bash {0}
        run: npm test
`;
  const items = report({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }), '.github/workflows/ci.yml': bad });
  assert.deepEqual(hits(items, 'hygiene.unpinned').map((e) => e.path), ['.github/workflows/ci.yml:9']);
  assert.equal(hits(items, 'hygiene.masked').length, 3);
  assert.ok(hits(items, 'hygiene.masked').every((e) => e.level === 'GAP'));
  assert.equal(hits(items, 'hygiene.permissions').length, 1);
  assert.equal(hits(items, 'hygiene.paths')[0].level, 'CHECK');
  assert.equal(hits(items, 'hygiene.dependabot')[0].level, 'CHECK');

  const clean = report({
    'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
    '.github/workflows/ci.yml': WORKFLOW('npm test'),
    '.github/dependabot.yml': 'version: 2\nupdates:\n  - package-ecosystem: "github-actions"\n    directory: "/"\n',
  });
  for (const check of ['hygiene.unpinned', 'hygiene.masked', 'hygiene.permissions', 'hygiene.paths', 'hygiene.dependabot']) assert.deepEqual(hits(clean, check), [], check);
});

test('hygiene: a job-level continue-on-error on a test job is a gap', () => {
  const items = report({ '.github/workflows/ci.yml': WORKFLOW('pytest').replace('    runs-on:', '    continue-on-error: true\n    runs-on:') });
  assert.equal(hits(items, 'hygiene.masked')[0].level, 'GAP');
});

test('status: a missing document, an unlisted workflow and a listed workflow that is gone', () => {
  const workflow = { '.github/workflows/ci.yml': WORKFLOW('echo ok') };
  const dir = fixture(workflow);
  try { assert.match(hits(checkup.checkup(dir, { github: false }).items, 'status.doc')[0].message, /no CI status document/); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const stale = report({ ...workflow, '.github/workflows/release.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml', 'deploy.yml') });
  assert.deepEqual(hits(stale, 'status.doc').map((e) => e.message).sort(), ['does not list .github/workflows/release.yml', 'lists .github/workflows/deploy.yml, which does not exist']);
  assert.deepEqual(hits(report(workflow), 'status.doc'), []);
  const named = report({ ...workflow, 'docs/ci-cd/CURRENT_CICD_STATUS.md': '', 'docs/CI.md': STATUS('ci.yml'), '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', status_doc: 'docs/CI.md' }) });
  assert.deepEqual(hits(named, 'status.doc'), [], 'the settings file names the status document');
});

test('settings: ignores need a reason and a known check; a reasoned ignore hides its item', () => {
  const base = { 'tools/once.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok') };
  for (const ignore of [[{ check: 'scripts.untested', path: 'tools/once.sh' }], [{ check: 'scripts.untested', path: 'tools/once.sh', reason: 'short' }], [{ check: 'no.such', path: 'x', reason: 'a long enough reason' }]]) {
    const dir = fixture({ ...base, '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ignore }) });
    try {
      const result = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github'], { encoding: 'utf8' });
      assert.equal(result.status, 2, JSON.stringify(ignore));
      assert.match(result.stderr, /ci-checkup\.json refused/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const ok = report({ ...base, '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ignore: [{ check: 'scripts.untested', path: 'tools/', reason: 'one-off maintenance helpers, run by hand' }] }) });
  assert.deepEqual(hits(ok, 'scripts.untested'), []);
});

test('settings: an entry with an unknown key is not used and is named, and every other check still runs', (t) => {
  const ignore = [{ check: 'scripts.untested', path: 'tools/', reason: 'one-off maintenance helpers, run by hand', upto: 5 }];
  const dir = fixture({ 'tools/once.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok'), '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ignore }) });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^GAP {3}settings\.ignore {2}\.github\/ci-checkup\.json: ignore\[0\] has the unknown key "upto", so this entry is not used and hides nothing\. Fix: use only check, path, reason, says, job, up_to_seconds\.$/m);
  assert.match(result.stdout, /^\S+ +scripts\.untested {2}tools\/once\.sh/m, 'what it hid shows again');
  assert.doesNotMatch(result.stdout, /matched nothing/, 'and nobody is told to remove it as unused');
  // A report on one change names it too, though the change touches no settings.
  for (const args of [['init', '--quiet'], ['add', '--all'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'x']]) assert.equal(spawnSync('git', args, { cwd: dir }).status, 0);
  fs.writeFileSync(path.join(dir, 'notes.md'), 'x');
  assert.deepEqual(checkup.checkup(dir, { github: false, base: 'HEAD' }).items.map((entry) => entry.check), ['settings.ignore']);
});

test('speed: without GitHub access job times say "not checked"; no budget is a CHECK', () => {
  const dir = fixture({ '.github/workflows/ci.yml': WORKFLOW('pytest'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  try {
    const items = checkup.checkup(dir, { github: true, gh: 'gh-not-installed-for-ci-checkup-test' }).items;
    assert.match(hits(items, 'speed.jobs')[0].message, /not checked \(no GitHub access\)/);
    assert.equal(hits(items, 'speed.budget')[0].level, 'CHECK');
    const budgeted = fixture({ '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', budgets: { job_seconds: 600 } }) });
    try { assert.deepEqual(hits(checkup.checkup(budgeted, { github: false }).items, 'speed.budget'), []); }
    finally { fs.rmSync(budgeted, { recursive: true, force: true }); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a finding that rightly stays: the closing line says how it ends, and that entry ends it', (t) => {
  const dir = fixture({ 'tools/once.sh': '', '.github/workflows/ci.yml': WORKFLOW('npm test || true'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = (ignore) => fs.writeFileSync(path.join(dir, '.github', 'ci-checkup.json'), JSON.stringify({ schema: 'ci-checkup/v1', budgets: { job_seconds: 600 }, ignore }));
  const run = () => checkup.checkup(dir, { github: false });
  const closing = (found) => checkup.formatReport(found).split('\n').at(-1);
  const END = / To end one that rightly stays after its fix, add an ignore entry to \.github\/ci-checkup\.json with a reason and its path without the line number \("\/" for a finding with no file\)\. This report changes nothing\.$/;
  settings([]);
  assert.match(closing(run()), END);
  // Each finding as a reader sees it: its check, and the path in front of its message.
  const printed = checkup.formatReport(run()).split('\n').map((line) => /^(?:GAP|CHECK) +(\S+) {2}(?:([^ :]+(?::\d+)?): )?/.exec(line)).filter(Boolean).map(([, check, at = '']) => ({ check, at }));
  assert.deepEqual(printed.filter((e) => /masked|jobs/.test(e.check)).map((e) => e.at), ['', '.github/workflows/ci.yml:13'], 'one has no file, one a line number');
  const entries = (pathOf) => settings(printed.map(({ check, at }) => ({ check, path: pathOf(at), reason: 'judged, and it rightly stays' })));
  entries((at) => at || '/');
  assert.deepEqual(run().items.map((e) => e.check), ['hygiene.masked'], 'with the line number a path ends nothing, so the line has to say it');
  entries((at) => at.replace(':13', '') || '/');
  assert.deepEqual(run().items, [], 'the entries the line names end every finding');
});

test('speed: with no github.com address to read from origin, the report names both ways on and asks for no login', (t) => {
  offlineGh(t);
  const dir = fixture({ '.github/workflows/ci.yml': WORKFLOW('echo ok') });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir }).status, 0, args.join(' '));
  const jobs = (options = { github: false }) => hits(checkup.checkup(dir, options).items, 'speed.jobs').map((e) => [e.message, e.fix]);
  const NONE = [['job times not checked (origin has no github.com address this check-up can read)', 'if this repository has no runs on github.com, end this with an ignore entry and a reason; else give origin its github.com address']];
  const LOGIN = [['job times not checked (no GitHub access)', 'run again with a working gh login to compare job times with budgets']];
  git('init', '--quiet');
  assert.deepEqual(jobs({}), NONE, 'no remote at all');
  assert.deepEqual(jobs(), NONE, 'also with --no-github, as every read below: origin is read the same way');
  assert.deepEqual(jobs({ github: false, git: 'git-not-installed-for-ci-checkup-test' }), LOGIN, 'git gave no answer, so nothing is said of the remote');
  git('remote', 'add', 'origin', 'https://git.example.com/acme/app.git');
  assert.deepEqual(jobs(), NONE, 'a remote on another host');
  git('remote', 'set-url', '--push', 'origin', 'https://github.com/acme/app.git');
  assert.deepEqual(jobs(), NONE, 'the runs are read where origin fetches from, not where it pushes to');
  git('remote', 'set-url', 'origin', 'git@github-work:acme/app.git');
  assert.deepEqual(jobs(), NONE, 'an SSH alias cannot be read');
  // The last three: an owner named by a number, a port, and the host in capitals.
  for (const url of ['https://github.com/acme/app.git', 'git@github.com:acme/app.git', 'git@github.com:443/app.git', 'ssh://git@ssh.github.com:443/acme/app.git', 'https://GitHub.com/acme/app']) {
    git('remote', 'set-url', 'origin', url);
    assert.deepEqual(jobs(), LOGIN, url);
  }
  assert.deepEqual(jobs({}), LOGIN, 'gh is there, a login is not');
  for (const name of ['upstream', 'Origin']) {
    git('remote', 'rename', name === 'upstream' ? 'origin' : 'upstream', name);
    assert.deepEqual(jobs(), NONE, `only the remote ${name} is on GitHub: its runs are never read`);
  }
});

test('--base keeps only items that touch changed paths', () => {
  const dir = fixture({ 'tools/old.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  try {
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    fs.writeFileSync(path.join(dir, 'tools', 'new.sh'), '');
    const all = hits(checkup.checkup(dir, { github: false }).items, 'scripts.untested').map((e) => e.path);
    assert.deepEqual(all, ['tools/new.sh', 'tools/old.sh']);
    const changed = checkup.checkup(dir, { github: false, base: 'HEAD' }).items.map((e) => e.path);
    assert.deepEqual(changed, ['tools/new.sh']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('it writes nothing and reports in text and JSON', () => {
  const dir = fixture({ 'tools/once.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok') });
  const snapshot = () => {
    const out = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(`${path.relative(dir, p)} ${fs.statSync(p).mtimeMs} ${fs.statSync(p).size}`); } };
    walk(dir);
    return out.sort();
  };
  try {
    const before = snapshot();
    const text = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github'], { encoding: 'utf8' });
    assert.equal(text.status, 0);
    assert.match(text.stdout, /^CHECK scripts\.untested {2}tools\/once\.sh: /m);
    assert.match(text.stdout, /This report changes nothing\./);
    const json = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github', '--json'], { encoding: 'utf8' });
    assert.equal(JSON.parse(json.stdout).schema, 'ci-checkup-report/v1');
    assert.deepEqual(snapshot(), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // Its own file beside it is held to the same.
  for (const [file, own] of [[SCRIPT, "'./ci-waits.cjs'"], [path.join(path.dirname(SCRIPT), 'ci-waits.cjs'), null]]) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\b(writeFileSync|appendFileSync|rmSync|unlinkSync|renameSync|mkdirSync|copyFileSync)\b/);
    assert.doesNotMatch(source.replace(`require(${own})`, ''), /require\(['"](?!node:)/, 'zero dependencies');
  }
});

test('this repository: no gap in parts, tests or workflow hygiene', () => {
  const items = checkup.checkup(REPO_ROOT, { github: false }).items;
  const noisy = items.filter((entry) => entry.level === 'GAP' && /^(parts|tests|hygiene)\./.test(entry.check));
  assert.deepEqual(noisy, []);
});

// Rules tightened after measuring the check-up on two other governed repositories.

test('hygiene: shell: bash runs with -e and is not masked; the shell test builtin is not a test step', () => {
  const workflow = WORKFLOW('pytest').replace('      - name: Test', `      - name: Assert head
        shell: bash
        run: test "$A" = "$B"
      - name: Quiet assert
        shell: bash {0}
        run: test "$A" = "$B"
      - name: Early exit
        run: if [ "$A" = 1 ]; then notify; exit 0; fi
      - name: Early exit without -e
        run: set +e; notify; exit 0
      - name: Test`);
  const items = hits(report({ '.github/workflows/ci.yml': workflow }), 'hygiene.masked');
  // With -e a failing command stops the step before `exit 0`, so an early exit hides nothing.
  assert.deepEqual(items.map((e) => [e.level, e.path]), [['CHECK', '.github/workflows/ci.yml:16'], ['CHECK', '.github/workflows/ci.yml:21']]);
});

test('hygiene: path filters are not raised when the required checks are known and none is in that workflow', () => {
  const workflow = checkup.parseWorkflow('.github/workflows/ci.yml', WORKFLOW('pytest').replace('  pull_request:\n', "  pull_request:\n    paths: ['src/**']\n"));
  assert.equal(hits(checkup.checkHygiene([], [workflow], '.', null), 'hygiene.paths').length, 1, 'unknown required checks: raised');
  assert.equal(hits(checkup.checkHygiene([], [workflow], '.', ['scan-pr-commits']), 'hygiene.paths').length, 0);
  assert.equal(hits(checkup.checkHygiene([], [workflow], '.', ['test']), 'hygiene.paths').length, 1);
});

test('tests: test_*.js is a test file, and a runner given a target reaches only that target', () => {
  const items = report({
    'tests/test_core.py': '',
    'monitor/test_monitor.py': '',
    'monitor/test_code.js': '',
    '.github/workflows/ci.yml': WORKFLOW('python -m unittest discover -s tests'),
  });
  assert.deepEqual(hits(items, 'tests.unreached').map((e) => e.path).sort(), ['monitor/test_code.js', 'monitor/test_monitor.py']);
  assert.deepEqual(hits(items, 'scripts.untested'), [], 'a test file is never an untested script');
});

test('scripts: CI-run scripts, thin __main__ wrappers, bare imports and tests named after a script all count', () => {
  const items = report({
    'scripts/validate_rules.py': '',
    'scripts/verify_hosted_validation.py': '',
    'scripts/deploy_template.py': '',
    'webapp/internal_auth.py': '',
    'pkg/app/__main__.py': 'from app.cli import main\nraise SystemExit(main())\n',
    'pkg/app/cli.py': '',
    'scripts/lonely_helper.py': '',
    'tests/test_hosted_validation_verifier.py': '',
    'tests/test_internal_auth.py': '',
    'tests/test_webapp.py': 'import sys\nsys.path.insert(0, "scripts")\nfrom deploy_template import render\n',
    'tests/test_cli.py': 'subprocess.run([sys.executable, "-m", "app"])\nfrom app import cli\n',
    '.github/workflows/ci.yml': WORKFLOW('|\n          pytest tests\n          python scripts/validate_rules.py'),
  });
  assert.deepEqual(hits(items, 'scripts.untested').map((e) => e.path), ['scripts/lonely_helper.py']);
});

test('status: a lone docs file named like a CI/CD status document is used when the default is missing', () => {
  const items = report({ '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': undefined, 'docs/current-cicd-status.md': STATUS('ci.yml') });
  assert.deepEqual(hits(items, 'status.doc'), []);
});

test('status: a status document template is never taken for the document', () => {
  for (const rel of ['skills/secure-ci-cd/templates/cicd/CURRENT_CICD_STATUS.template.md', 'templates/cicd-status.md']) {
    const items = report({ '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': undefined, [rel]: STATUS() });
    assert.deepEqual(hits(items, 'status.doc').map((e) => [e.path, e.message]), [['docs/ci-cd/CURRENT_CICD_STATUS.md', 'no CI status document']], rel);
  }
});

test('speed: a long job with no matrix is raised from measured times, whatever command it runs', () => {
  const dir = fixture({
    '.github/workflows/ci.yml': WORKFLOW('python tests/_run_ci_full_suite.py').replace('  test:\n', '  full-regression:\n'),
    'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml'),
  });
  try {
    const times = new Map([['CI / full-regression', 1491], ['CI / other', 900]]);
    const items = hits(checkup.checkup(dir, { github: false, jobTimes: times }).items, 'speed.shards');
    assert.deepEqual(items.map((e) => e.message), ['CI / full-regression took up to 25 min with no sharding; about 3 shards would bring it near 8 min (tracked test files not counted (not a git checkout))']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Shard findings: measured job times say when shards would pay or legs are lopsided; the test
// count beside them comes from tracked files only.
const SHARD_JOB = `name: CI
on:
  pull_request:
permissions:
  contents: read
jobs:
  validate:
    name: Validate app
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@${SHA} # v4
      - name: Run Python tests
        run: python -m unittest discover -s tests
  tests:
    name: Tests
    runs-on: ubuntu-latest
    strategy:
      matrix:
        shard: [linux-1, linux-2]
    steps:
      - run: node --test
`;

function shardRepo(t, extra = {}) {
  const dir = fixture({
    '.github/workflows/ci.yml': SHARD_JOB,
    '.gitignore': '.claude/\n',
    'tests/test_a.py': '', 'tests/test_b.py': '', 'tests/test_c.py': '',
    'tests/fixtures/run/tests/test_copy.py': '',
    ...extra,
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).status, 0);
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  // Scratch an agent left behind: an ignored worktree copy and an untracked new test.
  fs.mkdirSync(path.join(dir, '.claude', 'worktrees', 'x', '.tmp'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'worktrees', 'x', '.tmp', 'a.test.cjs'), '');
  fs.writeFileSync(path.join(dir, 'tests', 'test_new.py'), '');
  return dir;
}

test('speed.shards: a 48-minute unsharded test job is a GAP with a shard count, tracked tests only and the playbook', (t) => {
  const dir = shardRepo(t);
  const items = hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 2880]]) }).items, 'speed.shards');
  assert.deepEqual(items.map((e) => [e.level, e.path, e.message]), [['GAP', '.github/workflows/ci.yml', 'CI / Validate app took up to 48 min with no sharding; about 5 shards would bring it near 10 min (3 tracked test files, such as tests/test_a.py, tests/test_b.py, tests/test_c.py)']]);
  assert.deepEqual(items[0].facts, { job: 'CI / Validate app', seconds: 2880, shards: 5, tests: 3 }, 'the facts a daily slow-CI record keeps');
  assert.equal(items[0].fix, 'arrange shards for this job in this repository\'s own CI (fast-tests-and-sharding playbook, section Arrange Shards In This Repository\'s CI), or record why not with an ignore entry and a reason');
  assert.doesNotMatch(JSON.stringify(items), /\.claude|test_new|fixtures/, 'no ignored, untracked or fixture file is counted');
  assert.deepEqual(hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 2880]]) }).items, 'speed.jobs'), [], 'the old judgement row is gone');
});

// Red before: Toolkit's own `tests-result` job, which waits for the sharded Toolkit Tests run, was called "up to 12 min with
// no sharding" (20 December 2026).
test('speed.shards: a job that only waits for other jobs is never called unsharded, and a slow job beside it still is', (t) => {
  const POLLS = "const list = () => fetch('https://api.example.test/repos/o/a/actions/workflows/tests.yml/runs');\nconst sleep = (ms) => new Promise((done) => setTimeout(done, ms));\n";
  const SHELL_WAIT = `#!/usr/bin/env bash
# Waits for the other run.
set -euo pipefail
tries=0
while true; do
  state="$(gh api "repos/$REPO/actions/runs/$RUN_ID" --jq '.status + ":" + (.conclusion // "")')"
  if [[ "$state" == completed:success ]]; then echo "passed"; exit 0; fi
  if [ "$tries" -ge 100 ]; then echo "too long" >&2; exit 1; fi
  tries=$((tries + 1))
  sleep 20
done
`;
  // The cases the check-up calls slow. Each is a job of its own, run in a folder of its own, in one repository.
  const shown = (cases) => {
    const jobs = cases.map(([steps], at) => `  result${at}:\n    name: Tests result ${at}\n    runs-on: ubuntu-latest\n    defaults:\n      run:\n        working-directory: case${at}\n    steps:\n${steps.map((step) => `      - ${step}\n`).join('')}`);
    const files = Object.assign({}, ...cases.map(([, own], at) => Object.fromEntries(Object.entries({ 'ci/wait.cjs': POLLS, ...own }).map(([name, text]) => [`case${at}/${name}`, text]))));
    const dir = shardRepo(t, { '.github/workflows/ci.yml': `${SHARD_JOB}${jobs.join('')}`, ...files });
    const names = new Set(hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 720], ...cases.map((one, at) => [`CI / Tests result ${at}`, 720])]) }).items, 'speed.shards').map((e) => e.facts.job));
    assert.ok(names.has('CI / Validate app'), 'the slow job beside it still shows');
    return cases.filter((one, at) => names.has(`CI / Tests result ${at}`));
  };
  const checkout = `uses: actions/checkout@${SHA} # v4`;
  const waits = [
    [[checkout, `uses: actions/setup-node@${SHA} # v4`, 'run: node ci/wait.cjs tests-result']],
    [['run: gh run watch "$RUN_ID" --exit-status']],
    [['run: gh pr checks 5 --required --watch']],
    [[`uses: lewagon/wait-on-check-action@${SHA} # v1`]],
    // A shell script, or a step's own lines, that read other runs and pause, and do nothing else.
    [[checkout, 'run: bash ci/wait.sh'], { 'ci/wait.sh': SHELL_WAIT }],
    [['run: ./ci/wait.sh'], { 'ci/wait.sh': SHELL_WAIT }],
    [['run: until gh api repos/o/a/actions/runs/5 --jq .conclusion | grep -q success; do sleep 20; done']],
    [['run: node ci/wait.cjs'], { 'ci/wait.cjs': `#!/usr/bin/env node\nconst path = require('node:path');\n${POLLS}if (require.main === module) list();\n` }],
    [['run: bash ci/wait.sh'], { 'ci/wait.sh': 'while ! curl -fsS "https://api.example.test/repos/o/a/actions/runs/5" | jq -e .conclusion; do sleep 20; done\n' }],
    [['run: node ci/wait.mjs'], { 'ci/wait.mjs': `import { setTimeout as pause } from 'node:timers/promises';\n${POLLS}` }],
  ];
  assert.deepEqual(shown(waits), [], 'a job that only waits is never called slow');
  const slow = [
    [[checkout, 'run: node ci/wait.cjs', 'run: node --test']],
    [['run: node ci/wait.cjs && npm test']],
    [['run: gh run watch 5; python -m pytest']],
    [['run: gh run view 5']],
    [[checkout]],
    [[`uses: lewagon/wait-on-check-action@${SHA} # v1`, 'run: npm test']],
    [[`uses: example/run-tests@${SHA} # v1`, 'run: node ci/wait.cjs']],
    // A script that reads runs and also starts programs, or that asks once and waits for nothing.
    [['run: node ci/wait.cjs'], { 'ci/wait.cjs': `${POLLS}require('node:child_process').execFileSync('x');\n` }],
    [['run: node ci/wait.cjs'], { 'ci/wait.cjs': `${POLLS}// then node --test\n` }],
    [['run: node ci/wait.cjs'], { 'ci/wait.cjs': "fetch('https://api.example.test/repos/o/a/actions/runs/5');\n" }],
    [['run: node ci/gone.cjs']],
    // A script that waits and then does slow work of its own, whatever starts that work.
    ...['./scripts/e2e.sh', './gradlew check', 'mvn -B verify', 'dotnet test', 'pnpm test', 'yarn e2e', 'docker compose run e2e', 'go test ./...', 'cargo build', 'make check', 'python3 suite.py', 'node suite.cjs', 'node --test',
      'x=1 ./scripts/e2e.sh', 'if true; then ./scripts/e2e.sh; fi', 'echo "$(./scripts/e2e.sh)"', 'out=$(./scripts/e2e.sh)', 'echo go | xargs ./scripts/e2e.sh', 'source scripts/e2e.sh', 'eval "$SUITE"', '"$SUITE"', '`./scripts/e2e.sh`',
      'bash <(cat scripts/e2e.sh)', 'echo ${x:-$(./scripts/e2e.sh)}', 'run() { ./scripts/e2e.sh; }; run', 'bash -c "./scripts/e2e.sh"', 'bash <<EOF\n./scripts/e2e.sh\nEOF', 'cd app && ./scripts/e2e.sh', '( ./scripts/e2e.sh )', 'true || ./scripts/e2e.sh', 'true & ./scripts/e2e.sh', 'echo \\\n  x; ./scripts/e2e.sh', 'echo "[["; ./scripts/e2e.sh', "echo $'\\''; ./scripts/e2e.sh; echo '", 'echo ${x:-"}"; ./scripts/e2e.sh; echo "}"', 'curl -fsS https://app.example.test/ | bash']
      .map((work) => [['run: bash ci/wait.sh'], { 'ci/wait.sh': `${SHELL_WAIT.replace('exit 0', 'break')}${work}\n`, 'scripts/e2e.sh': './gradlew check\n', 'suite.cjs': 'work();\n', 'suite.py': 'work()\n' }]),
    [['run: gh run watch 5 && ./gradlew check']],
    [['run: gh run watch 5; docker compose run e2e']],
    [['run: gh run watch 5', 'run: dotnet test']],
    // A script that loads the repository's own files, however it names them, or can start a program.
    ...["require('./suite.cjs')();", "require('../suite')();", "const load = require; load('./suite.cjs');", "require(process.env.SUITE)();", "await import('./suite.cjs');", "require('suite');", "process.getBuiltinModule('child_process').execSync('x');", "new Function('x')();", "eval(text);", "require('node:vm').runInThisContext(text);"]
      .map((work) => [['run: node ci/wait.cjs'], { 'ci/wait.cjs': `${POLLS}${work}\n`, 'ci/suite.cjs': 'module.exports = () => work();\n' }]),
    [['run: node ci/wait.mjs'], { 'ci/wait.mjs': `import { suite } from './suite.mjs';\n${POLLS}suite();\n`, 'ci/suite.mjs': 'export const suite = () => work();\n' }],
    [['run: node -r ./ci/suite.cjs ci/wait.cjs'], { 'ci/suite.cjs': 'work();\n' }],
    // Other languages are not read, so their scripts are never called a wait.
    ...['os.execvp("./e2e", ["e2e"])', 'asyncio.create_subprocess_exec("./e2e")', 'import suite']
      .map((work) => [['run: python3 ci/wait.py'], { 'ci/wait.py': `url = "https://api.example.test/repos/o/a/actions/runs/5"\ntime.sleep(20)\n${work}\n` }]),
    [['run: ruby ci/wait.rb'], { 'ci/wait.rb': 'url = "https://api.example.test/repos/o/a/actions/runs/5"\nsleep 20\nsystem "./e2e"\n' }],
  ];
  const seen = new Set(shown(slow));
  assert.deepEqual(slow.filter((one) => !seen.has(one)), [], 'a job that does work of its own still shows');
  // Toolkit's own workflow: a real job that could be slow still shows.
  const root = path.join(__dirname, '..', '..');
  const own = (...times) => hits(checkup.checkup(root, { github: false, jobTimes: new Map(times) }).items, 'speed.shards').map((e) => e.facts.job);
  assert.deepEqual(own(['Validate / gate', 720]), ['Validate / gate']);
  // Its clock-ahead run has a recorded reason that holds up to 18 minutes, for that job alone.
  assert.deepEqual(own(['Validate / tests-clock-ahead', 1080], ['Validate / gate', 720]), ['Validate / gate']);
  assert.deepEqual(own(['Validate / tests-clock-ahead', 1081]), ['Validate / tests-clock-ahead']);
});

test('speed.shards: under ten minutes is quiet; a lower budget in the settings raises it; at most 8 shards', (t) => {
  const dir = shardRepo(t);
  const shards = (seconds) => hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', seconds]]) }).items, 'speed.shards');
  assert.deepEqual(shards(400), []);
  assert.deepEqual(hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 400]]) }).items, 'speed.jobs'), [], 'no judgement row under the limit either');
  assert.equal(shards(600).length, 1, 'ten minutes or more');
  assert.match(shards(36000)[0].message, /about 8 shards would bring it near 75 min/);
  fs.writeFileSync(path.join(dir, '.github', 'ci-checkup.json'), JSON.stringify({ schema: 'ci-checkup/v1', budgets: { unsharded_test_job_seconds: 300 } }));
  assert.deepEqual(shards(400).map((e) => [e.level, e.message.split(';')[1]]), [['GAP', ' about 2 shards would bring it near 3 min (3 tracked test files, such as tests/test_a.py, tests/test_b.py, tests/test_c.py)']]);
});

test('speed.shards: an ignore entry with a reason silences it; one without a reason is refused', (t) => {
  const dir = shardRepo(t);
  const settings = (ignore) => fs.writeFileSync(path.join(dir, '.github', 'ci-checkup.json'), JSON.stringify({ schema: 'ci-checkup/v1', ignore: [ignore] }));
  settings({ check: 'speed.shards', path: '.github/workflows/ci.yml', reason: 'setup takes most of this job, so shards cannot pay' });
  const result = checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 2880]]) });
  assert.deepEqual(hits(result.items, 'speed.shards'), []);
  assert.equal(result.ignored, 1);
  // Narrowed to one job and a time, it hides nothing else in the same file.
  const shows = (ignore, seconds = 2880) => { settings({ check: 'speed.shards', path: '.github/workflows/ci.yml', reason: 'setup takes most of this job', ...ignore }); return hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', seconds]]) }).items, 'speed.shards').length; };
  for (const [ignore, seconds, expected] of [
    [{ job: 'CI / Validate app' }, 2880, 0], [{ job: 'CI / Validate app', up_to_seconds: 2880 }, 2880, 0], [{ up_to_seconds: 2880 }, 2880, 0],
    [{ job: 'CI / Validate app', up_to_seconds: 2880 }, 2881, 1], [{ up_to_seconds: 2880 }, 2881, 1], [{ job: 'CI / Validate' }, 2880, 1], [{ job: 'Validate app' }, 2880, 1], [{ job: 'Other / Validate app' }, 2880, 1],
  ]) assert.equal(shows(ignore, seconds), expected, JSON.stringify([ignore, seconds]));
  for (const [ignore, why] of [[{ job: '' }, /job must be a job name/], [{ job: 7 }, /job must be a job name/], [{ up_to_seconds: '900' }, /up_to_seconds must be a positive number/], [{ up_to_seconds: 0 }, /up_to_seconds must be a positive number/], [{ check: 'scripts.untested', job: 'CI / Validate app' }, /go with speed\.shards only/]]) assert.throws(() => shows(ignore), why, JSON.stringify(ignore));
  settings({ check: 'speed.shards', path: '.github/workflows/ci.yml' });
  const refused = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /ci-checkup\.json refused/);
});

test('speed.shards: outside a git checkout the count says so and no folder is walked', () => {
  const dir = fixture({ '.github/workflows/ci.yml': SHARD_JOB, 'tests/test_a.py': '', '.claude/worktrees/x/.tmp/a.test.cjs': '' });
  try {
    const [found] = hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / Validate app', 2880]]) }).items, 'speed.shards');
    assert.match(found.message, /\(tracked test files not counted \(not a git checkout\)\)$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('speed: job times keep each leg\'s longest and median time over recent runs', () => {
  const leg = (name, minutes) => ({ name, conclusion: 'success', startedAt: '2026-11-27T00:00:00Z', completedAt: new Date(Date.parse('2026-11-27T00:00:00Z') + minutes * 60000).toISOString() });
  const runs = [5, 5, 15].map((slow) => ({ workflowName: 'CI', jobs: [leg('Tests (linux-1)', slow), leg('Tests (linux-2)', 5), { name: 'skipped', conclusion: 'skipped' }] }));
  const stats = checkup.jobStats(runs);
  assert.equal(stats.times.get('CI / Tests (linux-1)'), 900, 'longest');
  assert.equal(stats.medians.get('CI / Tests (linux-1)'), 300, 'one slow run does not make a leg lopsided');
  assert.equal(stats.medians.get('CI / Tests (linux-2)'), 300);
  assert.equal(stats.runJobs.get('CI'), 2);
});

test('speed: recent runs are listed per workflow, so frequent scheduled runs never crowd out CI', () => {
  const at = (minutes) => new Date(Date.parse('2026-11-27T00:00:00Z') + minutes * 60000).toISOString();
  const job = (name, minutes) => ({ name, conclusion: 'success', startedAt: at(0), completedAt: at(minutes) });
  // A sweep ran 40 times since the last CI run; only a per-workflow listing still reaches CI.
  const runsOf = { 'sweep.yml': Array.from({ length: 40 }, (_, i) => ({ databaseId: 1000 + i, workflowName: 'Sweep' })), 'ci.yml': [{ databaseId: 1, workflowName: 'CI' }, { databaseId: 2, workflowName: 'CI' }] };
  const calls = [];
  const readGh = (args) => {
    calls.push(args.join(' '));
    if (args[1] === 'list') return runsOf[args[args.indexOf('--workflow') + 1]].slice(0, Number(args[args.indexOf('--limit') + 1]));
    const id = Number(args[2]);
    return { jobs: id < 1000 ? [job('Validate app', id === 1 ? 48 : 46)] : [job('sweep', 1)] };
  };
  const workflows = ['.github/workflows/sweep.yml', '.github/workflows/ci.yml'].map((rel) => ({ rel }));
  const stats = checkup.recentRuns({ slug: 'acme/app', branch: 'main' }, 5, workflows, readGh);
  assert.equal(stats.times.get('CI / Validate app'), 2880);
  assert.equal(stats.times.get('Sweep / sweep'), 60);
  assert.deepEqual(calls.filter((call) => call.startsWith('run list')), [
    'run list -R acme/app --workflow sweep.yml --branch main --status success --limit 5 --json databaseId,workflowName',
    'run list -R acme/app --workflow ci.yml --branch main --status success --limit 5 --json databaseId,workflowName',
  ]);
  assert.equal(calls.filter((call) => call.startsWith('run view')).length, 7, '5 sweep runs and 2 CI runs');
  assert.equal(checkup.recentRuns({ slug: 'acme/app', branch: 'main' }, 5, workflows, () => null), null, 'no listing read at all is "not checked", never "no runs"');
  const known = (args) => (args.includes('ci.yml') ? [] : null);
  const partial = checkup.recentRuns({ slug: 'acme/app', branch: 'main' }, 5, workflows, known);
  assert.deepEqual([...partial.times], [], 'a workflow GitHub does not know yet has no runs');
  assert.deepEqual(partial.unread, ['.github/workflows/sweep.yml'], 'a listing that could not be read is named, never silent');
  assert.deepEqual(stats.unread, []);
});

test('speed.shards-lopsided: legs of one matrix job far apart are a GAP; close legs and other systems are quiet', (t) => {
  const dir = shardRepo(t);
  const lopsided = (times) => hits(checkup.checkup(dir, { github: false, jobTimes: new Map(times) }).items, 'speed.shards-lopsided');
  const found = lopsided([['CI / Tests (linux-1)', 900], ['CI / Tests (linux-2)', 300]]);
  assert.deepEqual(found.map((e) => [e.level, e.path, e.message]), [['GAP', '.github/workflows/ci.yml', 'CI / Tests (linux-1) took 15 min and CI / Tests (linux-2) 5 min (median of recent green runs), so the shards are lopsided']]);
  assert.deepEqual(found[0].facts, { slow: 'CI / Tests (linux-1)', slow_seconds: 900, fast: 'CI / Tests (linux-2)', fast_seconds: 300 });
  assert.equal(found[0].fix, 'look again with --runs 15 before the split is changed, since slow computers alone can make even legs look lopsided; if it stays, rebalance the split from fresh per-file times (fast-tests-and-sharding playbook, section Arrange Shards In This Repository\'s CI)');
  assert.deepEqual(lopsided([['CI / Tests (linux-1)', 400], ['CI / Tests (linux-2)', 300]]), [], 'under 1.5 times');
  assert.deepEqual(lopsided([['CI / Tests (linux-1)', 300], ['CI / Tests (linux-2)', 200]]), [], '1.5 times but under 2 minutes apart');
  assert.deepEqual(lopsided([['CI / Tests (ubuntu-latest)', 900], ['CI / Tests (windows-latest)', 300]]), [], 'legs for different systems are not shards of one split');
});

test('speed.shards-lopsided: only legs that differ in a split axis are compared, never runner images or versions', (t) => {
  const job = (axes) => `name: CI
on:
  pull_request:
permissions:
  contents: read
jobs:
  tests:
    name: Tests
    runs-on: ubuntu-latest
    strategy:
      matrix:
${axes}
    steps:
      - run: node --test
`;
  const lopsided = (axes, times) => {
    const dir = fixture({ '.github/workflows/ci.yml': job(axes) });
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return hits(checkup.checkup(dir, { github: false, jobTimes: new Map(times) }).items, 'speed.shards-lopsided').map((e) => e.message.split(' took')[0]);
  };
  assert.deepEqual(lopsided('        os: [macos-13, macos-14]', [['CI / Tests (macos-13)', 900], ['CI / Tests (macos-14)', 360]]), [], 'runner images');
  assert.deepEqual(lopsided("        python-version: ['3.9', '3.12']", [['CI / Tests (3.9)', 900], ['CI / Tests (3.12)', 360]]), [], 'versions');
  assert.deepEqual(lopsided('        group:\n          - a\n          - b', [['CI / Tests (a)', 900], ['CI / Tests (b)', 360]]), ['CI / Tests (a)'], 'a split key, whatever its values');
  assert.deepEqual(lopsided('        index: [1, 2, 3]', [['CI / Tests (1)', 900], ['CI / Tests (2)', 360], ['CI / Tests (3)', 400]]), ['CI / Tests (1)'], 'whole-number legs');
  assert.deepEqual(lopsided('        leg: [0, 1]', [['CI / Tests (0)', 900], ['CI / Tests (1)', 360]]), ['CI / Tests (0)'], 'shard indexes from 0');
  assert.deepEqual(lopsided('        node: [18, 20, 22]', [['CI / Tests (18)', 900], ['CI / Tests (20)', 360], ['CI / Tests (22)', 400]]), [], 'whole-number versions are not shard indexes');
  assert.deepEqual(lopsided('        python: [2, 3]', [['CI / Tests (2)', 900], ['CI / Tests (3)', 360]]), [], 'whole numbers that do not start at 0 or 1');
  const both = '        os: [macos-13, macos-14]\n        shard: [1, 2]';
  assert.deepEqual(lopsided(both, [['CI / Tests (macos-13, 1)', 900], ['CI / Tests (macos-13, 2)', 360], ['CI / Tests (macos-14, 1)', 300], ['CI / Tests (macos-14, 2)', 300]]), ['CI / Tests (macos-13, 1)'], 'shards are compared within one image only');
});

test('speed.shards: a slow test job in a reusable workflow is flagged on its caller job', (t) => {
  const dir = fixture({
    '.github/workflows/ci.yml': `name: CI
on:
  pull_request:
permissions:
  contents: read
jobs:
  tests:
    uses: ./.github/workflows/reusable-tests.yml
`,
    '.github/workflows/reusable-tests.yml': `name: Reusable tests
on:
  workflow_call:
permissions:
  contents: read
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: python -m unittest discover -s tests
`,
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const found = hits(checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / tests / run', 2880]]) }).items, 'speed.shards');
  assert.deepEqual(found.map((e) => [e.level, e.path, e.message.split(';')[0]]), [['GAP', '.github/workflows/ci.yml', 'CI / tests / run took up to 48 min with no sharding']]);
});

// Fixes from the gate review: programs outside the repository, unknown required checks, started
// versus named scripts, and one fixture per coverage rule.

test('git and gh resolve to absolute paths outside the repository and never start inside it', (t) => {
  const childProcess = require('node:child_process');
  const real = childProcess.spawnSync;
  const seen = [];
  childProcess.spawnSync = (command, args, options) => { seen.push({ command, cwd: options && options.cwd }); return real(command, args, options); };
  t.after(() => { childProcess.spawnSync = real; });
  offlineGh(t);
  const dir = fixture({ 'tools/once.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['git', 'gh', 'git.exe', 'gh.exe']) fs.writeFileSync(path.join(dir, name), '');
  for (const name of ['git', 'gh', 'git.exe', 'gh.exe']) fs.writeFileSync(path.join(bin, name), '');
  const saved = process.env.PATH;
  process.env.PATH = [dir, bin, '.', saved].join(path.delimiter);
  t.after(() => { process.env.PATH = saved; });
  checkup.checkup(dir, { github: true });
  // Again with the temp folder inside the repository.
  fs.mkdirSync(path.join(dir, '.tmp'));
  for (const key of ['TMPDIR', 'TEMP', 'TMP']) process.env[key] = path.join(dir, '.tmp');
  checkup.checkup(dir, { github: true });
  // A folder in the repository whose name starts with two dots is still inside it.
  fs.mkdirSync(path.join(dir, '..cache'));
  for (const key of ['TMPDIR', 'TEMP', 'TMP']) process.env[key] = path.join(dir, '..cache');
  checkup.checkup(dir, { github: true });
  assert.ok(seen.length > 0, 'git ran');
  const realDir = fs.realpathSync(dir).toLowerCase();
  for (const { command, cwd } of seen) {
    assert.ok(path.isAbsolute(command), `absolute: ${command}`);
    assert.ok(!path.resolve(command).toLowerCase().startsWith(path.resolve(dir).toLowerCase()) && !path.resolve(command).toLowerCase().startsWith(realDir), `outside the repository: ${command}`);
    assert.ok(cwd && !path.resolve(cwd).toLowerCase().startsWith(path.resolve(dir).toLowerCase()) && !fs.realpathSync(cwd).toLowerCase().startsWith(realDir), `cwd outside the repository: ${cwd}`);
  }
});

test('resolveExecutable skips the repository, folders inside it and relative entries', () => {
  const exists = (file) => true;
  const posix = { platform: 'linux', exists };
  assert.equal(checkup.resolveExecutable('git', '/work/repo', { ...posix, environment: { PATH: '/work/repo:/work/repo/bin:.:bin:/usr/bin' } }), '/usr/bin/git');
  assert.equal(checkup.resolveExecutable('git', '/work/repo', { ...posix, environment: { PATH: '/work/repo:/work/repo/bin' } }), null);
  assert.equal(checkup.resolveExecutable('/work/repo/git', '/work/repo', posix), null, 'an absolute name inside the repository is refused');
  assert.equal(checkup.resolveExecutable('/opt/git/bin/git', '/work/repo', posix), '/opt/git/bin/git');
  const win = { platform: 'win32', exists };
  assert.equal(checkup.resolveExecutable('gh', 'C:\\Work\\Repo', { ...win, environment: { Path: 'c:\\work\\repo;C:\\WORK\\REPO\\tools;"C:\\Program Files\\GitHub CLI"' } }), 'C:\\Program Files\\GitHub CLI\\gh.exe');
});

test('a git.exe and gh.exe planted in the repository do not run', { skip: process.platform !== 'win32' }, (t) => {
  const dir = fixture({ '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // The planted copies are node.exe, so they would run and answer instead of git or gh if started.
  for (const name of ['git.exe', 'gh.exe']) { try { fs.linkSync(process.execPath, path.join(dir, name)); } catch { fs.copyFileSync(process.execPath, path.join(dir, name)); } }
  const env = { ...offlineGh(t) };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'nodefaultcurrentdirectoryinexepath') delete env[key];
  const probe = `const childProcess = require('node:child_process');
const seen = [];
const real = childProcess.spawnSync;
childProcess.spawnSync = (command, ...rest) => { seen.push(String(command)); return real(command, ...rest); };
require(${JSON.stringify(SCRIPT)}).checkup(process.cwd(), { github: true });
console.log(JSON.stringify(seen));`;
  const result = spawnSync(process.execPath, ['-e', probe], { cwd: dir, env, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  const seen = JSON.parse(result.stdout.trim().split(/\r?\n/).pop());
  assert.ok(seen.length > 0);
  for (const command of seen) {
    assert.match(command, /^[A-Za-z]:\\.*\\(git|gh)\.exe$/i, command);
    assert.ok(!command.toLowerCase().startsWith(dir.toLowerCase()), command);
  }
});

test('required checks: any read that fails is unknown, never "nothing required"', () => {
  const api = (answers) => (args) => (Object.prototype.hasOwnProperty.call(answers, args[0]) ? answers[args[0]] : null);
  const b = 'repos/o/r/branches/main';
  const r = 'repos/o/r/rules/branches/main';
  const p = 'repos/o/r/branches/main/protection/required_status_checks';
  assert.equal(checkup.requiredCheckNames(api({}), 'o/r', 'main'), null, 'branch unreadable');
  assert.equal(checkup.requiredCheckNames(api({ [b]: { protected: true } }), 'o/r', 'main'), null, 'rules unreadable');
  assert.equal(checkup.requiredCheckNames(api({ [b]: { protected: true }, [r]: [] }), 'o/r', 'main'), null, 'protection needs admin');
  assert.deepEqual(checkup.requiredCheckNames(api({ [b]: { protected: false }, [r]: [] }), 'o/r', 'main'), []);
  assert.deepEqual(checkup.requiredCheckNames(api({ [b]: { protected: true }, [r]: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'lint' }] } }], [p]: { contexts: ['test'], checks: [] } }), 'o/r', 'main'), ['lint', 'test']);
  const workflow = WORKFLOW('pytest').replace('  pull_request:\n', "  pull_request:\n    paths: ['src/**']\n");
  assert.equal(hits(report({ '.github/workflows/ci.yml': workflow }, { requiredChecks: null }), 'hygiene.paths').length, 1, 'unknown keeps the CHECK');
  const on = "name: CI\non:\n  pull_request:\n    paths: ['src/**']\npermissions: {}\njobs:\n";
  const paths = (jobs, required) => hits(checkup.checkHygiene([], [checkup.parseWorkflow('.github/workflows/ci.yml', on + jobs)], '.', required), 'hygiene.paths').length;
  assert.equal(paths('  call:\n    uses: ./.github/workflows/reusable.yml\n', ['call / test']), 1, 'a reusable workflow job reports as <caller> / <job>');
  assert.equal(paths('  test:\n    name: Node ${{ matrix.node }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n', ['Node 20']), 1, 'an expression name is unknown');
  assert.equal(paths('  test:\n    name: Node ${{ matrix.node }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n', []), 0, 'nothing required');
  assert.equal(paths('  call:\n    uses: ./.github/workflows/reusable.yml\n', ['lint']), 1, 'a reusable workflow may hold the unmatched check');
  assert.equal(paths('  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n', ['lint']), 0, 'the required check is elsewhere');
  const caller = checkup.parseWorkflow('.github/workflows/call.yml', 'name: Call\non: push\njobs:\n  call:\n    uses: ./.github/workflows/reusable.yml\n');
  const matrix = checkup.parseWorkflow('.github/workflows/ci.yml', on + '  build:\n    name: Node ${{ matrix.node }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run build\n');
  assert.equal(hits(checkup.checkHygiene([], [caller, matrix], '.', ['call / test']), 'hygiene.paths').length, 0, 'the check matched its reusable caller, so the other workflow holds none');
});

test('scripts: a script CI only names (compiles or lints) is not counted as run', () => {
  const files = { 'scripts/x.py': '', 'scripts/y.py': '' };
  const items = report({ ...files, '.github/workflows/ci.yml': WORKFLOW('|\n          python -m py_compile scripts/x.py\n          ruff check scripts/y.py') });
  assert.deepEqual(hits(items, 'scripts.untested').map((e) => e.path), ['scripts/x.py', 'scripts/y.py']);
  const run = report({ ...files, '.github/workflows/ci.yml': WORKFLOW('|\n          python -u scripts/x.py\n          ./scripts/y.py') });
  assert.deepEqual(hits(run, 'scripts.untested'), []);
  const named = { 'scripts/x.sh': '', 'scripts/y.js': '', 'tests/smoke.py': '', 'smoke.py': '' };
  const quiet = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          echo ok # bash scripts/x.sh\n          bash -n scripts/x.sh\n          node --check scripts/y.js\n          pytest -m smoke') });
  assert.deepEqual(hits(quiet, 'scripts.untested').map((e) => e.path), ['scripts/x.sh', 'scripts/y.js', 'smoke.py'], 'a comment, a syntax check and a pytest marker run nothing');
  const started = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          bash -e scripts/x.sh\n          node scripts/y.js\n          python -m smoke') });
  assert.deepEqual(hits(started, 'scripts.untested'), []);
  const text = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          echo "run bash scripts/x.sh to fix"\n          echo \'node scripts/y.js\'') });
  assert.deepEqual(hits(text, 'scripts.untested').map((e) => e.path).filter((rel) => rel.startsWith('scripts/')), ['scripts/x.sh', 'scripts/y.js'], 'an interpreter inside a quoted string runs nothing');
  const afterHash = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          echo "step #1" && bash scripts/x.sh\n          echo \'a # b\'; node "scripts/y.js"') });
  assert.deepEqual(hits(afterHash, 'scripts.untested').map((e) => e.path).filter((rel) => rel.startsWith('scripts/')), [], 'a quoted # starts no comment');
  const joined = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          echo "a && bash scripts/x.sh now"\n          echo "b; node scripts/y.js now"') });
  assert.deepEqual(hits(joined, 'scripts.untested').map((e) => e.path).filter((rel) => rel.startsWith('scripts/')), ['scripts/x.sh', 'scripts/y.js'], 'a quoted && or ; does not start a command');
  const escapes = report({ ...named, '.github/workflows/ci.yml': WORKFLOW('|\n          echo \\" ; bash scripts/x.sh # \\"\n          echo "say \\"hi\\" " && node scripts/y.js') });
  assert.deepEqual(hits(escapes, 'scripts.untested').map((e) => e.path).filter((rel) => rel.startsWith('scripts/')), [], 'an escaped quote opens no string');
});

test('--base leaves the git index untouched and refuses a ref that starts with -', () => {
  const dir = fixture({ 'tools/old.sh': '', '.github/workflows/ci.yml': WORKFLOW('echo ok'), 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') });
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).status, 0);
  try {
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    // An old file time makes git want to refresh the index; the check-up must not.
    const old = new Date(Date.now() - 86400000);
    fs.utimesSync(path.join(dir, 'tools', 'old.sh'), old, old);
    const index = path.join(dir, '.git', 'index');
    const before = fs.readFileSync(index);
    const beforeTime = fs.statSync(index).mtimeMs;
    checkup.checkup(dir, { github: false, base: 'HEAD' });
    assert.deepEqual(fs.readFileSync(index), before);
    assert.equal(fs.statSync(index).mtimeMs, beforeTime);
    const saved = process.cwd();
    process.chdir(dir);
    // Without an index refresh a touched file counts as changed; that only widens the report.
    try { assert.deepEqual(checkup.checkup('.', { github: false, base: 'HEAD' }).items.map((e) => e.path), ['tools/old.sh'], 'a relative root works with git'); }
    finally { process.chdir(saved); }
    const result = spawnSync(process.execPath, [SCRIPT, '--repo', dir, '--no-github', '--base', '--output=x'], { encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(fs.existsSync(path.join(dir, 'x')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a file whose real location is outside the repository is not read', (t) => {
  const outside = fixture({ 'STATUS.md': STATUS('ci.yml'), 'tests/a.test.js': '', 'secret.cjs': '' });
  const dir = fixture({ '.github/workflows/ci.yml': WORKFLOW('echo ok') });
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  // A status document named by a path that climbs out of the repository is not read.
  fs.mkdirSync(path.join(dir, '.github'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'ci-checkup.json'), JSON.stringify({ schema: 'ci-checkup/v1', status_doc: `../${path.basename(outside)}/STATUS.md` }));
  assert.deepEqual(hits(checkup.checkup(dir, { github: false }).items, 'status.doc').map((e) => e.message), ['no CI status document']);
  // A folder link (a junction on Windows, which needs no privilege): git lists the files under a
  // junction, so only the real-location test keeps them out.
  try { fs.symlinkSync(path.join(outside, 'tests'), path.join(dir, 'away'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch { t.skip('folder links are not allowed here'); return; }
  try { fs.symlinkSync(path.join(outside, 'secret.cjs'), path.join(dir, 'linked.cjs')); } catch { /* file links need privilege on Windows */ }
  for (const useGit of [false, true]) {
    if (useGit) assert.equal(spawnSync('git', ['init', '-q'], { cwd: dir }).status, 0);
    const items = checkup.checkup(dir, { github: false }).items;
    assert.deepEqual(items.filter((e) => /linked\.cjs|away\//.test(e.path)), [], useGit ? 'with git' : 'folder walk');
  }
});

test('scripts: each coverage rule counts on its own', () => {
  const lone = (files) => hits(report({ '.github/workflows/ci.yml': WORKFLOW('echo ok'), ...files }), 'scripts.untested').map((e) => e.path);
  assert.deepEqual(lone({ 'pkg/app/__main__.py': 'from app.cli import main\nmain()\n' }), [], 'thin __main__.py');
  assert.deepEqual(lone({ 'pkg/app/__main__.py': 'x = 1\n'.repeat(31) }), ['pkg/app/__main__.py'], 'a long __main__.py is not thin');
  assert.deepEqual(lone({ 'package.json': JSON.stringify({ scripts: { gen: 'node tools/gen.cjs' } }), 'tools/gen.cjs': '' }), [], 'started by a package script');
  assert.deepEqual(lone({ 'package.json': JSON.stringify({ scripts: { gen: 'eslint tools/gen.cjs' } }), 'tools/gen.cjs': '' }), ['tools/gen.cjs'], 'only named by a package script');
  assert.deepEqual(lone({ 'deep/scripts/render_page.py': '', 'tests/test_x.py': 'import sys\nsys.path.insert(0, "deep/scripts")\nfrom render_page import go\n' }), [], 'bare import found anywhere');
  assert.deepEqual(hits(report({ 'tools/report_job/__main__.py': 'x = 1\n'.repeat(40), '.github/workflows/ci.yml': WORKFLOW('python -m tools.report_job') }), 'scripts.untested'), [], 'python -m in a CI command');
});

test('speed and parts: a long non-test job is not raised, and a dev container Dockerfile is not a gap', () => {
  const dir = fixture({
    '.github/workflows/ci.yml': WORKFLOW('echo analyse').replace('  test:\n', '  analyze:\n').replace('name: Test', 'name: CodeQL analyse'),
    '.devcontainer/Dockerfile': 'FROM scratch\n',
    'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml'),
  });
  try {
    const items = checkup.checkup(dir, { github: false, jobTimes: new Map([['CI / analyze', 1800]]) }).items;
    assert.deepEqual(hits(items, 'speed.shards'), []);
    assert.deepEqual(hits(items, 'parts.docker'), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('scripts: a test named after a longer script does not cover the shorter one', () => {
  const items = report({ 'scripts/deploy.py': '', 'scripts/deploy_template.py': '', 'tests/test_deploy_template.py': '', '.github/workflows/ci.yml': WORKFLOW('pytest tests') });
  assert.deepEqual(hits(items, 'scripts.untested').map((e) => e.path), ['scripts/deploy.py']);
});

test('hygiene: path filters are found in flow style and at any indentation', () => {
  const flow = WORKFLOW('pytest').replace("on:\n  pull_request:\n  push:\n    branches: [main]\n", "on:\n  pull_request: { paths: ['src/**'] }\n");
  const deep = WORKFLOW('pytest').replace("on:\n  pull_request:\n  push:\n    branches: [main]\n", "on:\n    pull_request:\n        branches: [main]\n        paths-ignore:\n            - docs/**\n    push:\n        branches: [main]\n");
  const fullyFlow = "name: CI\non: { pull_request: { paths: ['src/**'] }, push: {} }\njobs: {}\n";
  const fullyFlowPush = "name: CI\non: { pull_request: {}, push: { paths: ['src/**'] } }\njobs: {}\n";
  const pushOnly = WORKFLOW('pytest').replace("  push:\n    branches: [main]\n", "  push:\n    paths: ['src/**']\n");
  for (const [text, want] of [[flow, true], [deep, true], [fullyFlow, true], [fullyFlowPush, false], [pushOnly, false]]) assert.equal(checkup.parseWorkflow('.github/workflows/ci.yml', text).prPathFilters, want, text);
});

test('parts: a repository with no workflow gets one no-CI item, not one per file', () => {
  const items = report({
    'package.json': JSON.stringify({ scripts: { test: 'node --test' } }),
    'tests/a.test.js': '',
    'tests/b.test.js': '',
    'scripts/tool.js': '',
  });
  const coverage = items.filter((e) => /^(parts|tests|scripts)\./.test(e.check));
  assert.deepEqual(coverage.map((e) => [e.level, e.check, e.path]), [['GAP', 'parts.no-ci', '.github/workflows']]);
  assert.match(coverage[0].message, /1 parts, 2 test files or folders and 1 scripts/);
  assert.deepEqual(report({ 'README.md': '# Notes\n' }).filter((e) => e.check === 'parts.no-ci'), [], 'nothing to run: no item');
});

test('hygiene: an early exit 0 still masks in PowerShell and cmd, including a Windows runner with no shell set', () => {
  const step = (name, shell) => `      - name: ${name}\n${shell ? `        shell: ${shell}\n` : ''}        run: notify; exit 0\n`;
  const job = (id, runsOn, steps, defaults = '') => `  ${id}:\n    runs-on: ${runsOn}\n${defaults}    steps:\n${steps}`;
  const workflow = `name: CI\non:\n  pull_request:\npermissions:\n  contents: read\njobs:\n${[
    job('linux', 'ubuntu-latest', step('Bash default') + step('Pwsh step', 'pwsh') + step('Cmd step', 'cmd')),
    job('win', 'windows-latest', step('Windows default') + step('Windows bash', 'bash')),
    job('matrix', '${{ matrix.os }}', step('Matrix default'), '    strategy:\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n'),
    job('defaults', 'ubuntu-latest', step('Job default pwsh'), '    defaults:\n      run:\n        shell: pwsh\n'),
  ].join('')}`;
  const items = hits(report({ '.github/workflows/ci.yml': workflow, 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml') }), 'hygiene.masked');
  assert.deepEqual(items.map((e) => e.message.match(/step "([^"]+)"/)[1]), ['Pwsh step', 'Cmd step', 'Windows default', 'Matrix default', 'Job default pwsh']);
});

test('hygiene: a separate executable exit 0 masks only in PowerShell and cmd', async (t) => {
  const rows = [
    ['pwsh', 'npm test\nexit 0', true],
    ['powershell', 'npm test\n  exit 0 # force success', true],
    ['cmd', 'npm test\nexit 0', true],
    ['cmd', 'npm test\nexit /b 0', true],
    ['pwsh', 'npm test\nexit 0;', true],
    ['cmd', 'npm test\n@exit 0', true],
    ['pwsh', "@'\nx\n'@ | Set-Content f\nnpm test\nexit 0", true],
    ['pwsh', "npm test\nWrite-Output @'\nexit 0\n'@\nexit 0", true],
    ['bash', 'npm test\nexit 0', false],
    ['sh', 'npm test\nexit 0', false],
    ['pwsh', 'npm test\n# exit 0', false],
    ['cmd', 'npm test\nREM exit 0\n:: exit 0', false],
    ['pwsh', 'npm test\nWrite-Output "exit 0"', false],
    ['cmd', 'npm test\necho exit 0', false],
    ['pwsh', 'npm test\n<#\nexit 0\n#>', false],
    ['pwsh', "npm test\nWrite-Output @'\nexit 0\n'@", false],
    ['pwsh', 'npm test\nWrite-Output @"\nexit 0\n"@', false],
    ['pwsh', "npm test\nWrite-Output @'\n  '@\nexit 0\n'@", false],
    ['pwsh', 'npm test\nWrite-Output "{"\nexit 0', true],
    ['pwsh', 'npm test\n# if ($LASTEXITCODE -ne 0) { exit 1 }\nexit 0', true],
    ['cmd', 'npm test\necho "("\nexit 0', true],
    ['pwsh', 'npm test; exit 0\nif ($LASTEXITCODE -ne 0) { exit 1 }\nexit 0', true],
    ['pwsh', 'npm test\nWrite-Output "a message\nexit 0\n"', false],
    ['pwsh', 'npm test\nWrite-Output `\nexit 0', false],
    ['pwsh', 'npm test\r\nWrite-Output `\r\nexit 0', false],
    ['cmd', 'npm test\necho ^\nexit 0', false],
  ];
  for (const [shell, run, masked] of rows) {
    await t.test(`${shell}: ${JSON.stringify(run)}`, () => {
      const workflow = WORKFLOW(`|\n${run.split('\n').map((line) => `          ${line}`).join('\n')}`, `        shell: ${shell}\n`);
      const items = hits(report({ '.github/workflows/ci.yml': workflow }), 'hygiene.masked');
      assert.deepEqual(items.map((entry) => entry.level), masked ? ['GAP'] : []);
    });
  }
});

test('hygiene: exit 0 in a block or after failure handling needs judgement', async (t) => {
  const rows = [
    ['pwsh', 'npm test\nif ($LASTEXITCODE -ne 0) { exit 1 }\nexit 0'],
    ['pwsh', 'if (-not (Test-Path dist)) {\nexit 0\n}\nnpm test'],
    ['cmd', 'call npm test\nif errorlevel 1 exit /b 1\nexit 0'],
    ['pwsh', '$PSNativeCommandUseErrorActionPreference = $true\nnpm test\nexit 0'],
    ['cmd', 'if not exist dist (\nexit /b 0\n)\ncall npm test'],
  ];
  for (const [shell, run] of rows) {
    await t.test(`${shell}: ${JSON.stringify(run)}`, () => {
      const workflow = WORKFLOW(`|\n${run.split('\n').map((line) => `          ${line}`).join('\n')}`, `        shell: ${shell}\n`);
      assert.deepEqual(hits(report({ '.github/workflows/ci.yml': workflow }), 'hygiene.masked').map((entry) => entry.level), ['CHECK']);
    });
  }
});

test('hygiene: only runner labels and referenced matrix values determine the default shell', async (t) => {
  const rows = [
    { name: 'Linux matrix with windows documentation', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: [ubuntu-latest]\n        docs: [windows]\n', levels: [] },
    { name: 'Windows matrix', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os:\n          - ubuntu-latest\n          - windows-latest\n', levels: ['GAP'] },
    { name: 'literal Windows labels', runner: '[self-hosted, Windows, X64]', levels: ['GAP'] },
    ...['acme-windows-16core', 'windows_x64', 'self-hosted-windows'].map((runner) => ({ name: `custom Windows label ${runner}`, runner, levels: ['GAP'] })),
    { name: 'comment on matrix axis key', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: # images\n          - windows-latest\n', levels: ['GAP'] },
    { name: 'comment on runner key', runner: '# note\n      - windows-latest', levels: ['GAP'] },
    { name: 'literal Windows block labels', runner: '\n      - self-hosted\n      - Windows', levels: ['GAP'] },
    { name: 'comment after matrix reference', runner: '${{ matrix.os }} # selected image', strategy: '    strategy:\n      matrix:\n        os: [windows-latest]\n', levels: ['GAP'] },
    { name: 'Windows matrix with Bash override', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: [windows-latest]\n', shell: 'bash', levels: [] },
    { name: 'Linux matrix with PowerShell override', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: [ubuntu-latest]\n', shell: 'pwsh', levels: ['GAP'] },
    { name: 'unresolved runner', runner: '${{ inputs.runner }}', levels: ['CHECK'] },
    { name: 'unresolved matrix values', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: ${{ inputs.images }}\n', levels: ['CHECK'] },
    { name: 'unresolved include runners', runner: '${{ matrix.os }}', strategy: '    strategy:\n      matrix:\n        os: [ubuntu-latest]\n        include:\n          - os: ${{ inputs.runner }}\n', levels: ['CHECK'] },
    { name: 'unrelated windows text without a Windows label', runner: 'ubuntu-latest', levels: [] },
    { name: 'unresolved runner with Bash override', runner: '${{ inputs.runner }}', shell: 'bash', levels: [] },
    { name: 'unresolved runner with cmd override', runner: '${{ inputs.runner }}', shell: 'cmd', levels: ['GAP'] },
  ];
  for (const row of rows) {
    await t.test(row.name, () => {
      const workflow = `on: push\npermissions: {}\njobs:\n  test:\n    runs-on: ${row.runner}\n${row.strategy || ''}    steps:\n      - name: windows documentation\n${row.shell ? `        shell: ${row.shell}\n` : ''}        run: npm test; exit 0\n`;
      const items = hits(report({ '.github/workflows/ci.yml': workflow }), 'hygiene.masked');
      assert.deepEqual(items.map((entry) => entry.level), row.levels);
      if (row.levels[0] === 'CHECK') assert.match(items[0].message, /runner.*unresolved/i);
    });
  }
});

// Delivery speed: edits that rerun heavy jobs, concurrency, and jobs per run against the account's
// concurrent job cap.

const TWO_JOBS = (on, concurrency = '', ifLine = '') => `name: CI
on:
${on}
permissions:
  contents: read
${concurrency}jobs:
  test:
    runs-on: ubuntu-latest
${ifLine}    steps:
      - run: npm test
  lint:
    runs-on: ubuntu-latest
${ifLine}    steps:
      - run: npm run lint
`;
const GROUP = 'concurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\n';

test('speed: an edit that reruns heavy jobs is raised; a light or gated workflow is not', () => {
  for (const on of ['  pull_request:\n    types: [opened, edited, synchronize]', '  pull_request:\n    types:\n      - opened\n      - edited', '  pull_request: {types: [edited, synchronize]}']) {
    const items = hits(report({ '.github/workflows/ci.yml': TWO_JOBS(on, GROUP) }), 'speed.edits');
    assert.deepEqual(items.map((e) => e.path), ['.github/workflows/ci.yml'], on);
    assert.match(items[0].message, /reruns 2 jobs/);
  }
  assert.deepEqual(hits(report({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:\n    types: [opened, synchronize] # not edited', GROUP) }), 'speed.edits'), []);
  assert.deepEqual(hits(report({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:\n    types: [opened, edited]', GROUP, "    if: github.event.action != 'edited'\n") }), 'speed.edits'), []);
  assert.deepEqual(hits(report({ '.github/workflows/ci.yml': WORKFLOW('npm test').replace('  pull_request:\n', '  pull_request:\n    types: [edited]\n') }), 'speed.edits'), [], 'one job is already light');
});

// A route job that reads the event and sets an output; the test legs skip when it says light. The
// aggregate still runs after skipped legs.
const ROUTED = ({ legIf = "${{ !cancelled() && needs.route.outputs.mode != 'light' }}", legNeeds = '[route]', aggIf = '${{ !cancelled() }}', blockNeeds = false } = {}) => `name: CI
on:
  pull_request:
    types: [opened, edited, synchronize]
permissions:
  contents: read
concurrency:
  group: ci-\${{ github.ref }}
  cancel-in-progress: \${{ github.event.action != 'edited' }}
jobs:
  route:
    runs-on: ubuntu-latest
    outputs:
      mode: \${{ steps.route.outputs.mode }}
    steps:
      - id: route
        run: node route.js
  tests:
${blockNeeds ? '    needs:\n      - route\n' : `    needs: ${legNeeds}\n`}    if: ${legIf}
    runs-on: ubuntu-latest
    strategy:
      matrix:
        shard: [a, b]
    steps:
      - run: npm test
  body:
    runs-on: ubuntu-latest
    steps:
      - run: node body.js
  validate:
    needs: [tests, body]
    if: ${aggIf}
    runs-on: ubuntu-latest
    steps:
      - run: node verify.js
`;

test('speed: a route job that gates the test legs is a light edit run; one that does not is raised', () => {
  const edits = (text) => hits(report({ '.github/workflows/ci.yml': text, 'route.js': '', 'body.js': '', 'verify.js': '' }), 'speed.edits');
  assert.deepEqual(edits(ROUTED()), [], 'route output gates the legs');
  assert.deepEqual(edits(ROUTED({ blockNeeds: true })), [], 'needs as a block list');
  assert.deepEqual(edits(ROUTED({ legNeeds: 'route' })), [], 'needs as one name');
  const ungated = edits(ROUTED({ legIf: '${{ !cancelled() }}' }));
  assert.equal(ungated.length, 1, 'a route job that gates nothing is still raised');
  assert.match(ungated[0].message, /reruns 4 jobs/);
  const notNeeded = edits(ROUTED({ legNeeds: '[body]' }));
  assert.equal(notNeeded.length, 1, 'an output of a job the leg does not need gates nothing');
  const skipped = edits(ROUTED({ aggIf: 'success()' }));
  assert.equal(skipped.length, 1, 'an aggregate that skips after the light legs is raised');
  assert.match(skipped[0].message, /validate.*skipped/);
  assert.match(skipped[0].fix, /if: \$\{\{ always\(\) \}\}/);
  assert.match(skipped[0].fix, /only check the results of the jobs it needs/);
  assert.doesNotMatch(skipped[0].fix, /!cancelled/, 'a cancelled run can end that shape without a result of its own');
});

test('speed: a route that gates fewer jobs than it leaves running is raised; a gated job is not called skipped', () => {
  const edits = (text) => hits(report({ '.github/workflows/ci.yml': text, 'route.js': '', 'body.js': '', 'verify.js': '' }), 'speed.edits');
  const extra = (jobs) => ROUTED().replace('  validate:\n', `${jobs}  validate:\n`);
  const plain = (id) => `  ${id}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run ${id}\n`;
  const many = edits(extra(plain('build') + plain('lint')));
  assert.equal(many.length, 1, 'build, lint and body left running against one gated leg');
  assert.match(many[0].message, /reruns 3 jobs/);
  assert.match(edits(extra(plain('build')))[0].message, /reruns 2 jobs/, 'body and build outnumber the one gated leg');
  assert.deepEqual(edits(ROUTED()), [], 'one light check against one gated leg is fine');
  const chained = `  more:\n    needs: [route, tests]\n    if: \${{ needs.route.outputs.mode != 'light' }}\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run more\n`;
  assert.deepEqual(edits(extra(chained)), [], 'a route-gated job that needs a skipped leg skips on purpose');
});

// GitHub passes a skip down the whole needs chain: a job that waits after an aggregate is skipped with
// the legs before it unless its own condition has a status function, and the required check after it fails.
test('speed: a job with the default condition anywhere after a gated one is raised, with a condition that names the jobs it needs', () => {
  const edits = (text) => hits(report({ '.github/workflows/ci.yml': text, 'route.js': '', 'body.js': '', 'verify.js': '' }), 'speed.edits');
  const job = (id, needs, ifLine = '') => `  ${id}:\n    needs: [${needs}]\n${ifLine && `    if: ${ifLine}\n`}    runs-on: ubuntu-latest\n    steps:\n      - run: node verify.js\n`;
  const after = (ifLine, text = ROUTED()) => text + job('wait-result', 'validate, body', ifLine) + job('required', 'wait-result', '${{ always() }}');
  for (const ifLine of ['', 'success()', "${{ needs.validate.result == 'success' }}"]) {
    const found = edits(after(ifLine));
    assert.equal(found.length, 1, `raised: ${ifLine || 'no condition'}`);
    assert.match(found[0].message, /job wait-result comes after a job that an edit skips/);
    assert.match(found[0].message, /a check that needs it fails/);
    assert.ok(found[0].fix.includes("if: ${{ !cancelled() && needs.validate.result == 'success' && needs.body.result == 'success' }}"), found[0].fix);
  }
  const fixed = "${{ !cancelled() && needs.validate.result == 'success' && needs.body.result == 'success' }}";
  assert.deepEqual(edits(after(fixed)), [], 'the advised condition clears it');
  for (const ifLine of ['failure()', "github.ref == 'refs/heads/main'"]) assert.ok(!edits(after(ifLine)).some((e) => /comes after a job/.test(e.message)), `skipped on purpose: ${ifLine}`);
  const further = edits(after('', ROUTED()) + job('later', 'required'));
  assert.deepEqual(further.map((e) => /job ([\w-]+) comes/.exec(e.message)[1]), ['wait-result', 'later'], 'each one down the chain');
  // The same chain where the legs read the event themselves instead of a route job's output.
  const direct = (ifLine) => after(ifLine, ROUTED({ legIf: "${{ github.event.action != 'edited' }}" })).replace(/^  route:[\s\S]*?(?=^  tests:)/m, '').replace('    needs: [route]\n', '');
  assert.ok(edits(direct('')).some((e) => /job wait-result comes after a job that an edit skips/.test(e.message)), 'raised without a route job');
  assert.ok(!edits(direct(fixed)).some((e) => /comes after a job/.test(e.message)));
});

test('speed: the Toolkit Validate workflow passes the edit check', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'validate.yml'), 'utf8');
  assert.deepEqual(hits(report({ '.github/workflows/validate.yml': text }), 'speed.edits'), []);
});

test('speed: concurrency that keeps stale runs or cancels useful ones is raised', () => {
  const messages = (files) => hits(report(files), 'speed.concurrency').map((e) => e.message);
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:') }), ['no concurrency group, so a run for an older commit keeps its job slots after a new push']);
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:', GROUP) }), []);
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:', '') }), [], 'push-only workflows are not asked for a group');
  const edited = messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:\n    types: [opened, edited]', GROUP) });
  assert.equal(edited.length, 1);
  assert.match(edited[0], /a title or body edit cancels the full run on the same commit/);
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:\n    types: [opened, edited]', GROUP.replace('cancel-in-progress: true', "cancel-in-progress: ${{ github.event.action != 'edited' }}")) }), [], 'an edit waits instead of cancelling');
  // A group keyed on the commit never cancels a stale commit's run, so it is raised, not trusted.
  for (const key of ['github.event.pull_request.head.sha', 'github.sha', 'github.ref }}-${{ github.sha']) {
    const perCommit = messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:', GROUP.replace('github.ref', key)) });
    assert.deepEqual(perCommit, ['the concurrency group is keyed on the commit SHA, so a new push never cancels the run for the older commit and stale runs keep their job slots'], key);
  }
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  pull_request:', GROUP.replace('github.ref', "github.event_name == 'push' && github.sha || github.ref")) }), [], 'the SHA keys only pushes');
  const push = messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]\n  pull_request:', GROUP) });
  assert.deepEqual(push, ['cancel-in-progress is always on and pushes share one group, so pushes to the default branch cancel each other and a merged commit may never finish its run']);
  // A shared push group loses waiting runs even when only pull request runs cancel.
  const shared = GROUP.replace('cancel-in-progress: true', `cancel-in-progress: \${{ github.event_name == 'pull_request' && github.event.action != 'edited' }}`).replace('github.ref', 'github.event.pull_request.number || github.ref');
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]\n  pull_request:', shared) }), ['pushes share one concurrency group, so a burst of merges replaces the waiting run for a merged commit and pushes run one at a time']);
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]\n  pull_request:', shared.replace('|| github.ref', '|| github.run_id')) }), [], 'the recommended setup');
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]', 'concurrency:\n  group: refresh\n  cancel-in-progress: false\n') }), [], 'a push-only job may keep only the newest run');
  for (const group of [GROUP.replace("github.ref }}", "github.event_name == 'pull_request' && github.ref || github.run_id }}"), GROUP.replace("github.ref }}", "github.event_name == 'pull_request' && github.ref || github.sha }}")]) {
    assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]\n  pull_request:', group) }), [], group);
  }
  assert.deepEqual(messages({ '.github/workflows/ci.yml': TWO_JOBS('[push, pull_request]', GROUP).replace('on:\n[push', 'on: [push') }).length, 1, 'inline trigger list');
  assert.equal(messages({ '.github/workflows/ci.yml': TWO_JOBS('  push:\n    branches: [main]\n  pull_request:', GROUP.replace('ci-', 'sha-check-')) }).length, 1, 'a word sha in the group name is not a commit key');
  // Flow-form on: only the pull request trigger's own value counts, and branch or type words are not events.
  const flow = (on) => report({ '.github/workflows/ci.yml': TWO_JOBS('X').replace('on:\nX', `on: ${on}`) });
  assert.deepEqual(hits(flow('{ pull_request: { types: [opened] }, issues: { types: [edited] } }'), 'speed.edits'), []);
  assert.equal(hits(flow('{ issues: { types: [opened] }, pull_request: { types: [edited] } }'), 'speed.edits').length, 1);
  assert.deepEqual(hits(flow('{push: {branches: [pull_request]}}'), 'speed.concurrency'), []);
});

test('speed: a run that takes more than half the concurrent job cap is raised from measured runs', () => {
  const files = { '.github/workflows/ci.yml': TWO_JOBS('  pull_request:', GROUP) };
  const slots = (runJobs, settings) => hits(report({ ...files, ...(settings ? { '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ...settings }) } : {}) }, { jobTimes: new Map(), runJobs: new Map(runJobs) }), 'speed.slots');
  const full = slots([['CI', 20]]);
  assert.deepEqual(full.map((e) => [e.path, e.message]), [['.github/workflows/ci.yml', 'one CI run started 20 jobs and the account runs at most 20 at once, so one run can fill every slot and the next one queues (jobs that wait on other jobs start later, so the peak at once can be lower)']]);
  assert.match(slots([['CI', 11]])[0].message, /so two runs cannot run side by side/);
  assert.deepEqual(slots([['CI', 10]]), []);
  assert.deepEqual(slots([['CI', 20]], { concurrent_jobs: 40 }), [], 'a Pro cap of 40');
  assert.throws(() => slots([['CI', 20]], { concurrent_jobs: 0 }), /concurrent_jobs must be a positive whole number/);
});

test('speed: a job cap for a plan that ends holds through its last day, then the default counts and a note says so', () => {
  const at = (now, settings) => {
    const dir = fixture({ 'docs/ci-cd/CURRENT_CICD_STATUS.md': STATUS('ci.yml'), '.github/workflows/ci.yml': TWO_JOBS('  pull_request:', GROUP), '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ...settings }) });
    try {
      const { items, notes } = checkup.checkup(dir, { github: false, jobTimes: new Map(), runJobs: new Map([['CI', 20]]), now: Date.parse(now) });
      return [hits(items, 'speed.slots').length, notes.filter((note) => note.startsWith('concurrent_jobs')).length];
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const month = { concurrent_jobs: 40, concurrent_jobs_until: '2027-01-22' };
  assert.deepEqual(at('2027-01-22T23:59:59Z', month), [0, 0]);
  assert.deepEqual(at('2027-01-23T00:00:00Z', month), [1, 1]);
  assert.deepEqual(at('2040-01-01T00:00:00Z', { concurrent_jobs: 40 }), [0, 0], 'a cap with no last day always holds');
  for (const day of ['2027-02-30', '22 January 2027', '2027-1-22', 20270122, null]) assert.throws(() => at('2027-01-01', { concurrent_jobs: 40, concurrent_jobs_until: day }), /concurrent_jobs_until must be a day written YYYY-MM-DD/, String(day));
  assert.throws(() => at('2027-01-01', { concurrent_jobs_until: '2027-01-22' }), /concurrent_jobs_until goes with concurrent_jobs/);
});

test('scripts: a script is found however a step or a test writes its path', () => {
  const untested = (run) => hits(report({ '.github/workflows/ci.yml': WORKFLOW(run), 'tools/go.sh': 'echo go\n', 'tools/other.sh': 'echo other\n' }), 'scripts.untested').map((e) => e.path);
  for (const run of ['bash tools/go.sh', 'bash ./tools/go.sh', 'bash tools/../tools/go.sh', 'bash tools//go.sh', 'bash "tools/go.sh"', 'bash tools/go.sh tools/go.sh']) assert.deepEqual(untested(run), ['tools/other.sh'], run);
  assert.deepEqual(untested('bash tools/gone.sh'), ['tools/go.sh', 'tools/other.sh'], 'a name no file has starts nothing');
  assert.deepEqual(untested('bash elsewhere/go.sh'), ['tools/go.sh', 'tools/other.sh'], 'the same last name in another folder is another file');
});
