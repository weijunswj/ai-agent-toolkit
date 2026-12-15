'use strict';

// The unclaimed-tests check (repo/scripts/test-split/unclaimed.cjs, run by the gate as
// `run-tests.cjs --unclaimed`): tracked test files, test configs, test tools and CI test steps that
// no bound runner piece claims each fail the gate, naming the file; a repository answers inside
// itself with a runner piece or an ignore with its reason.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { globPattern, ignoreErrors, unclaimedTests } = require('../scripts/test-split/unclaimed.cjs');
const { defaultPython, unittestPiece } = require('../scripts/test-split/pieces/unittest.cjs');
const nodeTest = require('../scripts/test-split/pieces/node-test.cjs');
const engine = require('../scripts/test-split/engine.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const runTests = require('../scripts/run-tests.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const ENGINE = 'node repo/scripts/run-tests.cjs';

// The check over an in-memory repository: files maps each tracked path to its text.
function check(files, { claimed = [], pieceIds = ['node-test'], ignores = [], engineCommand = ENGINE, toolTests = [] } = {}) {
  return unclaimedTests({ paths: Object.keys(files), readText: (file) => files[file], claimed, pieceIds, ignores, engineCommand, toolTests });
}

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

test('Toolkit claims every tracked test, and its old binding left the design-system tests unclaimed', () => {
  const out = sink();
  const err = sink();
  assert.equal(runTests.main(['--unclaimed'], { out, err }), 0, err.text());
  assert.match(out.text(), /claimed by a runner piece \(node-test, unittest\)/);
  // Red first: with only node --test bound, as before the unittest piece joined the binding.
  const old = sink();
  assert.equal(runTests.main(['--unclaimed'], { out: sink(), err: old, pieces: [nodeTest] }), 1);
  const dir = 'skills/frontend-art-direction/tools/design-system-generator/tests';
  for (const name of ['test_local_only.py', 'test_status_filter.py', 'test_upstream_968fb31.py', 'test_upstream_9b553f6.py']) {
    assert.ok(old.text().includes(`- ${dir}/${name} is named like a test file, and no runner piece claims it\n`), old.text());
  }
  assert.equal(shards.ENGINE_COMMAND, ENGINE);
  assert.deepEqual(shards.loadPieces().map((piece) => piece.id), ['node-test', 'unittest']);
  assert.ok(shards.discoverTestFiles().includes(`${dir}/test_upstream_9b553f6.py`));
});

test('signal 1: a tracked file named like a test that no piece claims is a finding', () => {
  const named = ['tests/test_api.py', 'app/api_test.py', 'web/button.spec.ts', 'web/util.test.mjs', 'go/pkg/handler_test.go', 'src/test/java/AppTest.java', 'src/AppTests.kt', 'App.Tests/WidgetTests.cs', 'spec/user_spec.rb', 'test/test_user.rb', 'test/app_test.exs', 'test/install.bats', 'tests/ApiTest.php'];
  const files = Object.fromEntries([...named, 'tests/helpers.py', 'web/button.ts', 'repo/tests/a.test.cjs', 'docs/testing.md'].map((file) => [file, '']));
  assert.deepEqual(check(files, { claimed: ['repo/tests/a.test.cjs'] }), named.map((file) => `${file} is named like a test file, and no runner piece claims it`).sort());
});

// PR 2016 G2 L5: a Django-style repository (tests.py in an app, a manage.py test step) and bare
// test*.py names (unittest's and Django's own pattern) are found; a name Python cannot import is not
// one any runner's default pattern takes.
test('signal 1 and signal 4 find Django-style tests: tests.py, bare test*.py names and manage.py test steps', () => {
  const workflow = 'jobs:\n  a:\n    steps:\n      - run: pip install -r requirements.txt\n      - run: python manage.py test --parallel\n';
  const files = { 'app/__init__.py': '', 'app/tests.py': '', 'app/models.py': '', 'tests/testapi.py': '', 'tests/test.py': '', 'tests/test-dash.py': '', 'tests/testing.md': '', 'requirements.txt': 'Django==5.2\n', '.github/workflows/ci.yml': workflow };
  assert.deepEqual(check(files), [
    '.github/workflows/ci.yml line 5 runs django-test tests outside the shard engine, so they run twice or unchecked (ignore key: django-test)',
    'app/tests.py is named like a test file, and no runner piece claims it',
    'tests/test.py is named like a test file, and no runner piece claims it',
    'tests/testapi.py is named like a test file, and no runner piece claims it',
  ]);
  for (const step of ['django-admin test --settings=app.settings', 'python -m django test', 'python3 ./manage.py "test" app']) {
    assert.deepEqual(check({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${step}\n` }), ['.github/workflows/ci.yml line 4 runs django-test tests outside the shard engine, so they run twice or unchecked (ignore key: django-test)'], step);
  }
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: python manage.py migrate\n' }), []);
});

test('signal 2: a test config for a tool no bound piece runs is a finding, and a piece of that tool clears it', () => {
  const configs = { 'pytest.ini': 'pytest', 'tests/conftest.py': 'pytest', 'tox.ini': 'tox', 'noxfile.py': 'nox', 'vitest.config.ts': 'vitest', 'vitest.workspace.mjs': 'vitest', 'jest.config.cjs': 'jest', '.mocharc.yml': 'mocha', 'karma.conf.js': 'karma', 'ava.config.js': 'ava', 'playwright.config.ts': 'playwright', 'cypress.config.js': 'cypress', 'phpunit.xml.dist': 'phpunit', '.rspec': 'rspec' };
  const files = Object.fromEntries(Object.keys(configs).map((file) => [file, '']));
  assert.deepEqual(check(files), Object.entries(configs).map(([file, tool]) => `${file} is a ${tool} test config, and no ${tool} runner piece is bound`).sort());
  assert.deepEqual(check({ 'pytest.ini': '', 'tests/conftest.py': '' }, { pieceIds: ['node-test', 'pytest'] }), []);
});

test('signal 3: test tools in dependency and project files, and package.json test scripts outside the engine', () => {
  const pkg = (value) => JSON.stringify(value);
  assert.deepEqual(check({ 'package.json': pkg({ devDependencies: { vitest: '5.1.2', '@vitest/coverage-v8': '5.1.2', acorn: '8.19.0' }, dependencies: { '@playwright/test': '1.0.0' } }) }), [
    'package.json dependencies names test tool @playwright/test (playwright), and no playwright runner piece is bound (ignore key: playwright)',
    'package.json devDependencies names test tool @vitest/coverage-v8 (vitest), and no vitest runner piece is bound (ignore key: vitest)',
    'package.json devDependencies names test tool vitest (vitest), and no vitest runner piece is bound (ignore key: vitest)',
  ]);
  assert.deepEqual(check({ 'package.json': pkg({ jest: { testEnvironment: 'node' } }) }), ['package.json holds a jest config, and no jest runner piece is bound (ignore key: jest)']);
  assert.deepEqual(check({ 'package.json': pkg({ devDependencies: { jest: '30.5.2' } }) }, { pieceIds: ['jest'] }), []);
  // Test scripts: the engine and npm's no-test placeholder are fine; anything else is a finding.
  assert.deepEqual(check({ 'package.json': pkg({ scripts: { test: `${ENGINE} --all`, 'test:changed': `${ENGINE} --changed`, lint: 'eslint .' } }) }), []);
  assert.deepEqual(check({ 'package.json': pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }), []);
  assert.deepEqual(check({ 'package.json': pkg({ scripts: { test: 'node scripts/check.js', 'test:e2e': 'playwright test', ci: 'npm run build && vitest run', pre: `${ENGINE}x` } }) }), [
    'package.json script "ci" runs vitest outside the shard engine (ignore key: script:ci)',
    'package.json script "test" is a test script that does not run the shard engine (node repo/scripts/run-tests.cjs) (ignore key: script:test)',
    'package.json script "test:e2e" runs playwright outside the shard engine (ignore key: script:test:e2e)',
  ]);
  // A script that starts with the engine runs it, and what follows it is still read (PR 2016 G2 L2);
  // the engine command must end at a space, so a longer script name does not count as the engine.
  assert.deepEqual(check({ 'package.json': pkg({ scripts: { test: `${ENGINE} --all && jest`, 'test:py': `${ENGINE} --all && python -m pytest`, 'test:x': `${ENGINE}x --all`, 'test:ok': `${ENGINE} --shard linux-1 --os linux` } }) }), [
    'package.json script "test" runs jest outside the shard engine (ignore key: script:test)',
    'package.json script "test:py" runs pytest outside the shard engine (ignore key: script:test:py)',
    'package.json script "test:x" is a test script that does not run the shard engine (node repo/scripts/run-tests.cjs) (ignore key: script:test:x)',
  ]);
  // After the engine command, only what follows a shell separator is another command: the engine's
  // own arguments (a test file or summary named after a test tool) are not read (PR 2016 G2 L8).
  assert.deepEqual(check({ 'package.json': pkg({ scripts: {
    test: `${ENGINE} repo/tests/test-split-pytest.test.cjs`,
    'test:v': `${ENGINE} --summary vitest-summary.json --shard jest-1`,
    'test:or': `${ENGINE} --all || python -m pytest`,
    'test:bg': `${ENGINE} --all & jest`,
    'test:sub': `${ENGINE} $(vitest list)`,
    'test:tick': `${ENGINE} \`mocha --version\``,
    'test:pipe': `${ENGINE} --all | go test ./...`,
  } }) }), [
    'package.json script "test:bg" runs jest outside the shard engine (ignore key: script:test:bg)',
    'package.json script "test:or" runs pytest outside the shard engine (ignore key: script:test:or)',
    'package.json script "test:pipe" runs go-test outside the shard engine (ignore key: script:test:pipe)',
    'package.json script "test:sub" runs vitest outside the shard engine (ignore key: script:test:sub)',
    'package.json script "test:tick" runs mocha outside the shard engine (ignore key: script:test:tick)',
  ]);
  // Python, Go and Ruby project files are read whole: any mention of a test tool is a finding.
  assert.deepEqual(check({
    'pyproject.toml': '[project]\nname = "app"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n',
    'requirements-dev.txt': 'ruff==0.9.0\n"pytest"==9.2.0\n',
    'go.mod': 'module example.test/app\n\nrequire github.com/stretchr/testify v1.10.0\n',
    'Gemfile': "gem 'rails'\ngem 'rspec-rails'\n",
    'setup.cfg': '[metadata]\nname = app\n',
  }), [
    'Gemfile line 2 names test tool rspec, and no rspec runner piece is bound (ignore key: rspec)',
    'go.mod line 3 names test tool go-test, and no go-test runner piece is bound (ignore key: go-test)',
    'pyproject.toml line 4 names test tool pytest, and no pytest runner piece is bound (ignore key: pytest)',
    'requirements-dev.txt line 2 names test tool pytest, and no pytest runner piece is bound (ignore key: pytest)',
  ]);
});

test('signal 3 reads package.json default-deny: anything but plain JSON with object fields is a finding', () => {
  const cases = [
    ['{ "scripts": { "test": "jest" }, }', 'package.json is not plain JSON, so its test scripts and test tools cannot be read'],
    ['[]', 'package.json is not a JSON object, so its test scripts and test tools cannot be read'],
    ['{ "devDependencies": ["jest"] }', 'package.json devDependencies is not an object, so its test tools cannot be read'],
    ['{ "scripts": "jest" }', 'package.json scripts is not an object, so its test scripts cannot be read'],
    ['{ "scripts": { "test": ["jest"] } }', 'package.json script "test" is not a string, so it cannot be read (ignore key: script:test)'],
  ];
  for (const [text, finding] of cases) assert.deepEqual(check({ 'package.json': text }), [finding], text);
  const plain = '{\n  "scripts": {\n    "test": "jest"\n  }\n}\n';
  // A byte order mark or a line break JSON does not allow makes it unreadable, never quietly clean.
  hostile.expectDefaultDeny(assert, (text) => check({ 'package.json': text }).length === 0, [...hostile.variants(plain), { id: 'lf', text: plain }]);
  assert.deepEqual(check({ 'package.json': '{}', 'tests/pyproject.toml': null }), ['tests/pyproject.toml could not be read, so its tests cannot be checked']);
});

test('signal 4: a CI step that runs tests outside the shard engine is a finding, with its line', () => {
  const workflow = [
    'name: CI',
    'on: [push]',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: python -m pytest -q',
    '      - run: |',
    '          go test ./...',
    '          npm test',
    '      - run: python3 -m unittest discover -s tests',
    '      - run: node --experimental-vm-modules --test repo/tests',
    '      - run: node repo/scripts/run-tests.cjs --shard linux-1 --os linux',
  ].join('\n');
  assert.deepEqual(check({ '.github/workflows/ci.yml': workflow }, { pieceIds: ['node-test', 'unittest', 'pytest', 'go-test'] }), [
    '.github/workflows/ci.yml line 10 runs npm-test tests outside the shard engine, so they run twice or unchecked (ignore key: npm-test)',
    '.github/workflows/ci.yml line 11 runs unittest tests outside the shard engine, so they run twice or unchecked (ignore key: unittest)',
    '.github/workflows/ci.yml line 12 runs node-test tests outside the shard engine, so they run twice or unchecked (ignore key: node-test)',
    '.github/workflows/ci.yml line 7 runs pytest tests outside the shard engine, so they run twice or unchecked (ignore key: pytest)',
    '.github/workflows/ci.yml line 9 runs go-test tests outside the shard engine, so they run twice or unchecked (ignore key: go-test)',
  ]);
  // A composite action counts too; the engine's own steps and other YAML outside .github do not.
  assert.deepEqual(check({ '.github/actions/setup/action.yml': 'runs:\n  using: composite\n  steps:\n    - run: bundle exec rspec\n      shell: bash\n', 'docker-compose.yml': 'command: pytest\n' }), [
    '.github/actions/setup/action.yml line 4 runs rspec tests outside the shard engine, so they run twice or unchecked (ignore key: rspec)',
  ]);
  assert.deepEqual(check({ '.github/workflows/ok.yml': 'jobs:\n  a:\n    steps:\n      - run: node repo/scripts/run-tests.cjs --verify-ci x\n' }), []);
});

test('signal 4 reads the whole file: quotes, backslashes, folded lines and any line break hide no test step', () => {
  for (const step of ['py"test" -q', "p'y't'e's't", 'go \\\n  test ./...', '>-\n          go\n          test ./...', 'npm run "test"']) {
    assert.equal(check({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${step}\n` }).length, 1, step);
  }
  // A shell line continuation (a backslash, or PowerShell's backtick, before the line end) joins the
  // lines the per-line commands read, at the step's first line; later lines keep their numbers
  // (PR 2016 G2 L1).
  const continued = [
    ['node \\\n            --test repo/tests', 'node-test'],
    ['node --experimental-vm-modules \\  \r\n            --test repo/tests', 'node-test'],
    ['mvn -B \\\n            test', 'jvm-test'],
    ['./gradlew `\n            check', 'jvm-test'],
    // cmd.exe's caret continuation too (PR 2016 G2 L11).
    ['node ^\r\n            --test repo/tests', 'node-test'],
    ['mvn -B ^  \n            test', 'jvm-test'],
  ];
  for (const [step, tool] of continued) {
    assert.deepEqual(check({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: |\n          ${step}\n      - run: npm test\n` }), [
      `.github/workflows/ci.yml line 5 runs ${tool} tests outside the shard engine, so they run twice or unchecked (ignore key: ${tool})`,
      '.github/workflows/ci.yml line 7 runs npm-test tests outside the shard engine, so they run twice or unchecked (ignore key: npm-test)',
    ], step);
  }
  const base = 'jobs:\n  a:\n    steps:\n      # a comment\n      - run: echo hi\n      - run: pytest -q\n';
  hostile.expectDefaultDeny(assert, (text) => check({ '.github/workflows/ci.yml': text }).length === 0, [...hostile.variants(base), { id: 'lf', text: base }]);
  // A comment naming a test tool is a finding too: the scan cannot tell a comment from a step.
  assert.equal(check({ '.github/workflows/ci.yml': '# we used to run jest here\njobs: {}\n' }).length, 1);
  // The scan's time grows with the file, not faster: long runs of option-like text after `node` included.
  for (const unit of ['--\t-', 'a \\\n', 'a `\n', 'node -a ', 'mvn -a ', 'make -a ', 'npm run ', 'go ', '-m ', 'unittest ']) {
    const result = hostile.timing((text) => check({ '.github/workflows/ci.yml': text }), (size) => `run: node ${unit.repeat(Math.ceil(size / unit.length))}`);
    assert.ok(result.ok, `${JSON.stringify(unit)}: ${result.message}`);
  }
});

// PR 2016 G2 L6: a CI step that calls a shell script or make runs what that file runs. Signal 4 reads
// each tracked shell script a CI step (or a script it reads) names, and every tracked Makefile once a
// step runs make; a test command there is a finding on that file, naming who calls it.
test('signal 4 follows a CI step into the shell scripts and Makefiles it calls', () => {
  const files = {
    '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash scripts/ci.sh\n      - run: ./tools/check.ps1 -Fast\n      - run: make lint\n      - run: cmd /c BUILD.cmd\n        working-directory: win\n',
    'scripts/ci.sh': '#!/bin/sh\nset -e\nnpm run build\n. "$(dirname "$0")/inner.sh"\n',
    'scripts/inner.sh': 'echo hi\npython -m pytest -q\n',
    'tools/check.ps1': "Write-Host 'checking'\ngo test ./...\n",
    'win/build.cmd': '@echo off\r\ndotnet test App.sln\r\n',
    Makefile: 'lint:\n\truff check .\ncheck:\n\tcargo test\n',
    'sub/rules.mk': 'unit:\n\tjest --ci\n',
    'scripts/unused.sh': 'pytest\n',
    'scripts/quiet.sh': 'echo nothing to test\n',
  };
  assert.deepEqual(check(files), [
    'Makefile line 4 runs cargo-test tests outside the shard engine, so they run twice or unchecked (called from .github/workflows/ci.yml) (ignore key: cargo-test)',
    'scripts/inner.sh line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from scripts/ci.sh) (ignore key: pytest)',
    'sub/rules.mk line 2 runs jest tests outside the shard engine, so they run twice or unchecked (called from .github/workflows/ci.yml) (ignore key: jest)',
    'tools/check.ps1 line 2 runs go-test tests outside the shard engine, so they run twice or unchecked (called from .github/workflows/ci.yml) (ignore key: go-test)',
    'win/build.cmd line 2 runs dotnet-test tests outside the shard engine, so they run twice or unchecked (called from .github/workflows/ci.yml) (ignore key: dotnet-test)',
  ]);
  // Red first: before, only the workflow's own lines were read, and it runs no test command itself.
  assert.deepEqual(check({ '.github/workflows/ci.yml': files['.github/workflows/ci.yml'] }), []);
  // No make step, no Makefile read; a called script that cannot be read is a finding; an ignore keyed
  // by the script and its tool answers its finding.
  const noMake = { ...files, '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash scripts/quiet.sh\n' };
  assert.deepEqual(check(noMake), []);
  // A name inside a longer name is another file: unused.sh is not called by xunused.sh or unused.shx.
  assert.deepEqual(check({ ...noMake, '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash scripts/xunused.sh unused.shx\n' }), []);
  assert.deepEqual(check({ ...noMake, 'scripts/quiet.sh': null }), ['scripts/quiet.sh could not be read, so its tests cannot be checked']);
  const one = { '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash scripts/inner.sh\n', 'scripts/inner.sh': files['scripts/inner.sh'] };
  assert.deepEqual(check(one, { ignores: [{ glob: 'scripts/inner.sh', tool: 'pytest', reason: 'the nightly job runs it' }] }), []);
  // A script that calls itself, or two that call each other, are read once each.
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash a.sh\n', 'a.sh': 'bash b.sh\n', 'b.sh': 'bash a.sh\nnpm test\n' }), ['b.sh line 2 runs npm-test tests outside the shard engine, so they run twice or unchecked (called from a.sh) (ignore key: npm-test)']);
});

// PR 2063 G2 M1: a Windows path names a script with backslashes between its folders and its name, so
// the folder before the name hides nothing there either: a step's `.\scripts\test.ps1`, a cmd file's
// `call ci\b.cmd` and a quoted YAML path with doubled backslashes are followed like their `/` forms.
test('signal 4 follows a CI step into scripts named by Windows paths', () => {
  const ci = (run) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${run}\n` });
  const called = (file, line, tool, caller) => `${file} line ${line} runs ${tool} tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: ${tool})`;
  const ps = { 'scripts/test.ps1': "Write-Host 'unit'\npython -m pytest -q\n" };
  for (const run of ['.\\scripts\\test.ps1', 'pwsh -File "scripts\\\\test.ps1"', 'pwsh -File C:\\work\\scripts\\test.ps1 -Fast', './scripts/test.ps1']) {
    assert.deepEqual(check({ ...ci(run), ...ps }), [called('scripts/test.ps1', 2, 'pytest', '.github/workflows/ci.yml')], run);
  }
  const cmd = { 'ci/run-tests.cmd': '@echo off\r\ncall ci\\b.cmd\r\n', 'ci/b.cmd': '@echo off\r\ndotnet test App.sln\r\n' };
  assert.deepEqual(check({ ...ci('call ci\\run-tests.cmd'), ...cmd }), [called('ci/b.cmd', 2, 'dotnet-test', 'ci/run-tests.cmd')]);
  // A backslash that ends a line still joins it to the next, and a name inside a longer name is still
  // another file.
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: |\n          pwsh -File \\\n            scripts\\test.ps1\n', ...ps }), [called('scripts/test.ps1', 2, 'pytest', '.github/workflows/ci.yml')]);
  assert.deepEqual(check({ ...ci('.\\scripts\\xtest.ps1'), ...ps }), []);
});

// PR 2063 G2 L1: a CI step that runs a shell script with no extension by its path (`script/test`, its
// first line a shell #!), or an npm script that calls a shell script, runs what that script runs.
// Signal 4 reads both: a tracked file a CI file or a followed script names by its path when its first
// line is a #! naming a shell, and every package.json script's command as a caller.
test('signal 4 follows extensionless shell scripts named by path and the scripts package.json runs', () => {
  const called = (file, line, tool, caller) => `${file} line ${line} runs ${tool} tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: ${tool})`;
  const files = {
    '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: script/test\n      - run: npm run ci\n      - run: ./tools/env-check && tools/py-check\n',
    'script/test': '#!/usr/bin/env bash\nset -e\npytest -q\n',
    'tools/env-check': '\ufeff#!/usr/bin/env -S sh -e\r\ngo test ./...\r\n',
    'tools/py-check': '#!/usr/bin/env python3\nimport pytest\npytest.main()\n',
    'script/unnamed': '#!/bin/bash\npytest\n',
    'web/package.json': JSON.stringify({ scripts: { ci: 'bash scripts/ci.sh', build: 'tsc' } }),
    'scripts/ci.sh': 'echo start\nnode --test tests\n',
  };
  assert.deepEqual(check(files), [
    called('script/test', 3, 'pytest', '.github/workflows/ci.yml'),
    called('scripts/ci.sh', 2, 'node-test', 'web/package.json'),
    called('tools/env-check', 2, 'go-test', '.github/workflows/ci.yml'),
  ]);
  // A file with no extension is followed by its path, never by its base name alone, which is any word
  // (`npm test`); a step that changes folder and runs `./test` is the stated limit.
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: npm test && ./test\n        working-directory: script\n', 'script/test': files['script/test'] }), [
    '.github/workflows/ci.yml line 4 runs npm-test tests outside the shard engine, so they run twice or unchecked (ignore key: npm-test)',
  ]);
  // A name inside a longer path is another file, and an extensionless file that cannot be read is a
  // finding like any called script.
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: script/tests && script/test.old\n', 'script/test': files['script/test'] }), []);
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: script/test\n', 'script/test': null }), ['script/test could not be read, so its tests cannot be checked']);
});

// PR 2063 G2d L4: a root-level file with no extension has its base name as its path, so any word
// would follow it. It is followed only where a caller runs it: by a path (`./test`, `$DIR/test`) or
// after a shell that runs a file (`bash test`, `sh -e test`, `source test`, `. test`).
test('signal 4 follows a root-level extensionless script only where a caller runs it', () => {
  const script = '#!/usr/bin/env bash\npytest -q\n';
  const followed = (caller) => [`test line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: pytest)`];
  const ci = (run) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${run}\n`, test: script });
  for (const run of ['echo test', 'cp test-data out', 'bash testing', 'sh ./test.old', 'git commit -m test', 'npx tsc --project test', 'if test -f x; then echo ok; fi']) {
    assert.deepEqual(check(ci(run)), [], run);
  }
  // PR 2084 G2 M2: options before the file, long ones and those taking a value included, as base
  // followed them.
  for (const run of ['./test', '"$GITHUB_WORKSPACE/test"', 'bash test', 'sh -e test', 'bash -eu ./test', 'source test', '. test', 'set -e; bash test',
    'bash --norc test', 'bash -o pipefail test', 'bash --noprofile --norc -eo pipefail test', 'bash +x test', 'bash -O extglob test', 'bash --rcfile ci/rc.sh test',
    'pwsh -NoProfile -File test']) {
    assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
  }
  // The same in a package.json script and in a script a step calls.
  assert.deepEqual(check({ 'package.json': JSON.stringify({ scripts: { build: 'echo test', ci: 'bash test' } }), test: script }), followed('package.json'));
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: bash scripts/ci.sh\n', 'scripts/ci.sh': 'echo test\n./test\n', test: script }), followed('scripts/ci.sh'));
  assert.deepEqual(check(ci('/bin/bash test')), followed('.github/workflows/ci.yml'), 'a shell by absolute path');
  assert.deepEqual(check(ci('bash -o pipefail -c "echo test"')), [], 'a word inside a command string');
  // Past MAX_SHELL_WORDS options the file counts as run (a follow is never missed), and a long line
  // with many mentions is read about once.
  assert.deepEqual(check(ci(`echo ${'-e '.repeat(70)}test`)), followed('.github/workflows/ci.yml'), 'past the word limit');
  for (const unit of ['echo test ', '-e test ', 'a -o x --norc -e -o y test ']) {
    const line = size => `echo ${unit.repeat(size)}x`;
    assert.deepEqual(check(ci(line(3))), [], `${unit} is not run`);
    const growth = hostile.timing(text => check(ci(text)), line);
    assert.ok(growth.ok, `${JSON.stringify(unit)}: ${growth.message}`);
  }
  // A file in a folder is still followed by its repo-relative path alone.
  assert.deepEqual(check({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: script/test\n', 'script/test': script }), ['script/test line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from .github/workflows/ci.yml) (ignore key: pytest)']);
});

// PR 2084 G2 L1: a `/` before the name follows a root-level script only when the path can resolve to
// the repository root. A folder or host name before the `/` (`src/test`, a URL ending `/test`) names
// another file; a dot path, a variable or an expression may be the root.
// PR 2084 G2 L2: what runs the file includes the end-of-options marker, an option's value word, the
// file read into a shell's standard input and `cat test | bash`.
test('signal 4 follows a root-level script by a path that can be the root and by the shapes that run it', () => {
  const script = '#!/usr/bin/env bash\npytest -q\n';
  const followed = (caller) => [`test line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: pytest)`];
  const ci = (run) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${run}\n`, test: script });
  for (const run of ['ls docs/test', 'cd app/test && make lint', 'curl -fsSLO https://example.com/test', 'npx eslint src/test', 'cat docs/test',
    'bash -c ./run -- test', 'bash -- ./run test', 'cat test', 'cat test | grep x', 'cat test || bash', 'echo test | bash','grep x < test', 'cat <<test', 'bash -s <<test', 'echo x > test']) {
    assert.deepEqual(check(ci(run)), [], run);
  }
  assert.deepEqual(check(ci('npx jest src/test')), ['.github/workflows/ci.yml line 4 runs jest tests outside the shard engine, so they run twice or unchecked (ignore key: jest)'], 'a folder path is another file');
  for (const run of ['../test', '${GITHUB_WORKSPACE}/test', '${{ github.workspace }}/test', '$env:GITHUB_WORKSPACE/test', '& "$env:GITHUB_WORKSPACE\\test"', '$(pwd)/test', '%GITHUB_WORKSPACE%\\test',
    'bash -- test', 'bash -e -- test', 'bash -o pipefail -- test', 'pwsh -ExecutionPolicy Bypass -File test', 'pwsh -NoProfile -ExecutionPolicy Bypass -File test',
    'bash < test', 'bash -s < test', 'bash -s <test', 'bash<test', 'cat test | bash', 'cat test | sudo bash -s', 'cat -- test|sh']) {
    assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
  }
  assert.deepEqual(check({ 'package.json': JSON.stringify({ scripts: { ci: 'bash -o pipefail -- test' } }), test: script }), followed('package.json'));
  // PR 2094 G2 M1: a backtick substitution, a cmd `%~` expansion and a pwsh scoped variable can each
  // be the root, from a step or from the script it calls; a `:` with no `$` scope before it cannot.
  for (const run of ['bash "`git rev-parse --show-toplevel`/test"', 'sh `pwd`/test', 'bash "%~dp0..\\test"', '& "$script:Root/test"', 'bash $global:root/test']) {
    assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
  }
  const called = (caller, body) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${caller}\n`, [caller.split(' ').pop()]: body, test: script });
  assert.deepEqual(check(called('cmd /c ci.cmd', '@echo off\r\nbash "%~dp0\\test"\r\n')), followed('ci.cmd'));
  assert.deepEqual(check(called('pwsh -File ci.ps1', '$script:Root = $PSScriptRoot\n& bash "$script:Root/test"\n')), followed('ci.ps1'));
  assert.deepEqual(check(called('bash ci.sh', 'bash "`cd "$(dirname "$0")" && pwd`/test"\n')), followed('ci.sh'));
  for (const run of ['curl -fsSLO https://example.com:8080/test', 'ls c:root/test', 'ls backup~1/test']) {
    assert.deepEqual(check(ci(run)), [], run);
  }
  // Each new shape is read about once on a long line.
  for (const unit of ['src/test ', 'bash -c x -- test ', 'cat test | x ', 'x < test ', 'x:y/test ', 'a~b/test ']) {
    const line = size => `echo ${unit.repeat(size)}x`;
    const growth = hostile.timing(text => check(ci(text)), line);
    assert.ok(growth.ok, `${JSON.stringify(unit)}: ${growth.message}`);
  }
});

// PR 2094 G2 L1: rarer shapes that run a root-level script: a redirection that starts its command
// (`< test bash`), a numbered one (`bash 0< test`), cat's output as a shell's code
// (`bash -c "$(cat test)"`), a longer pipe (`cat test | tee log | bash`) and a shell named bash.exe.
// PR 2094 G2 L3: `%~` takes only cmd's modifiers and an argument (`%~dp0`) and `$<scope>:` only a
// PowerShell scope or drive, so `ls %~dp0src\test` and `curl http://$host:8080/test` name other files.
// PR 2094 G2 L4: `%~dp0` ends in a backslash, so a name right after it (`"%~dp0ci.sh"`) is named.
test('signal 4 follows the rarer run shapes and reads the %~ and $scope: prefixes exactly', () => {
  const script = '#!/usr/bin/env bash\npytest -q\n';
  const followed = (caller, file = 'test') => [`${file} line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: pytest)`];
  const ci = (run) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${run}\n`, test: script });
  for (const run of ['< test bash', '<test bash -s', 'cd x && < test bash', 'x;<test bash', 'bash 0< test', 'bash 0<test', 'sudo bash -e 0< test',
    'bash -c \'$(cat test)\'', 'bash -ec "$(cat -- test)"', 'sh -c "$(/bin/cat test)"', 'pwsh -Command "$(cat test)"', 'eval "$(cat test)"',
    'cat test | tee log | bash', 'cat test|tee log|sudo bash -s', 'echo "$(cat test | sh)"', 'cat test | tr -d x | tee log | sh',
    'bash.exe test', 'bash.exe -e -- test', 'cat test | bash.exe', 'bash.exe < test',
    'bash "%~dp0\\test"', 'bash "%~DP0..\\test"', 'bash %~1/test', 'bash "$Env:ROOT/test"', 'bash "$using:root/test"']) {
    assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
  }
  for (const run of ['< test grep x', 'x < test bash', '<< test bash', 'grep x 0< test', 'bash0< test', 'bash 2< test', 'echo "$(cat test)"', 'bash ./run "$(cat test)"', 'bash -c cat test',
    'cat test | tee log || bash', 'cat test | tee log; bash', 'cat test | tee log & bash', 'bash.exe.old test', 'mybash.exe test',
    'ls %~dp0src\\test', 'bash "%~dp0x\\test"', 'curl http://$host:8080/test', 'bash $foo:bar/test', 'scp $user:dir/test x']) {
    assert.deepEqual(check(ci(run)), [], run);
  }
  // A called .cmd names a file right after %~dp0, which ends in a backslash: a script by its base
  // name, a root-level script and a script in a folder by its path.
  const cmd = (line, files) => ({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: cmd /c ci.cmd\n', 'ci.cmd': `@echo off\r\n${line}\r\n`, ...files });
  assert.deepEqual(check(cmd('bash "%~dp0ci.sh"', { 'ci.sh': 'pytest -q\n' })), ['ci.sh line 1 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ci.cmd) (ignore key: pytest)']);
  assert.deepEqual(check(cmd('bash "%~dp0test"', { test: script })), followed('ci.cmd'));
  assert.deepEqual(check(cmd('bash "%~dp0tools\\test"', { 'tools/test': script })), followed('ci.cmd', 'tools/test'));
  assert.deepEqual(check(cmd('bash "%~p0test"', { test: script })), followed('ci.cmd'));
  assert.deepEqual(check(cmd('bash "%~sdp0test"', { test: script })), followed('ci.cmd'));
  for (const line of ['bash "%~dp0xci.sh"', 'bash "%~dp0atest"', 'bash "%~dpxtest"', 'bash "%~dp0src\\test"', 'bash "%~f1ci.sh"', 'bash "%~1test"']) {
    assert.deepEqual(check(cmd(line, { 'ci.sh': 'pytest -q\n', test: script })), [], line);
  }
  // A for-loop variable's expansion (`%%~fI`, `%%~R`) can be the root folder, so a root script after it
  // and a separator is followed. Only `d`, `p` and `s` keep a `p` expansion a folder: `n` and `x` add
  // the script's own name, so a name glued after it is another file.
  for (const line of ['for %%I in ("%~dp0..") do bash "%%~fI\\test"', 'for %%I in ("%~dp0.") do bash "%%~dpI\\test"',
    'for %%R in ("%~dp0.") do bash "%%~fR/test"', 'for /f %%R in (\'cd\') do bash "%%~R\\test"']) {
    assert.deepEqual(check(cmd(line, { test: script })), followed('ci.cmd'), line);
  }
  for (const line of ['bash "%~dpn0test"', 'bash "%~dpnx0test"', 'bash "%~dpx0test"', 'bash "%~fp0test"']) {
    assert.deepEqual(check(cmd(line, { test: script })), [], line);
  }
  // Each new shape is read about once on a long line.
  for (const unit of ['< test x ', 'x 0< test ', '-c $(cat test) ', 'cat test | x | ', '%~dp0test ', '%~dp0src/test ', '$host:1/test ']) {
    const line = size => `echo ${unit.repeat(size)}x`;
    const growth = hostile.timing(text => check(ci(text)), line);
    assert.ok(growth.ok, `${JSON.stringify(unit)}: ${growth.message}`);
  }
});

// PR 2102 G2 L2: a redirection that starts a command after a keyword, `exec` or before a wrapper,
// `$(< test)` and a here-string as code, cat's stderr sent elsewhere before the pipe, a shell by a
// drive-letter path, and a for-loop variable's folder glued to a name.
// PR 2102 G2 L3: each mention reads a bounded part of its line, so a run of `<test` is not read back
// whole at each match.
// PR 2102 G2 L4: a loop variable named `_` and cmd's `$PATH:` modifier.
test('signal 4 follows redirections after keywords and wrappers, $(< file), here-strings and cmd $PATH:, reading a bounded part of each line', () => {
  const script = '#!/usr/bin/env bash\npytest -q\n';
  const followed = (caller, file = 'test') => [`${file} line 2 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ${caller}) (ignore key: pytest)`];
  const ci = (run) => ({ '.github/workflows/ci.yml': `jobs:\n  a:\n    steps:\n      - run: ${run}\n`, test: script });
  for (const run of ['if x; then < test bash; fi', '{ < test bash; }', 'exec < test bash', 'while < test bash; do :; done', 'x && { < test sudo -E bash -s; }',
    '< test sudo bash', '< test /usr/bin/env bash', '< test FOO=1 env bash', '$(< test bash)',
    'bash -c "$(< test)"', 'eval "$(< test)"', 'eval "$(<test)"', 'bash <<< "$(cat test)"', 'bash -s <<<"$(cat test)"', 'bash<<<"$(cat test)"', 'bash <<< "$(< test)"',
    'cat test 2>/dev/null | bash', 'cat test 2> /dev/null | sudo bash -s', 'cat test 2>&1 | bash',
    'C:/msys64/usr/bin/bash.exe test', 'C:\\msys64\\usr\\bin\\bash.exe -e test', 'cat test | C:/msys64/usr/bin/bash.exe', '< test c:/msys64/usr/bin/bash']) {
    assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
  }
  for (const run of ['< test sudo grep bash', 'exec < test', 'then < test grep x', 'x=$(< test)', 'echo "$(< test)"', 'echo <<< "$(cat test)"', 'grep x <<< "$(cat test)"',
    'cat test > out | bash', 'cat test >out | bash', 'cat test 1>&2 | bash', 'cat test &>log | bash', 'c:/tools/mybash.exe test', 'bash "$PATH:1\\test"', 'bash "%~dp$FOO:1\\test"']) {
    assert.deepEqual(check(ci(run)), [], run);
  }
  // PR 2111 G2 M1: a keyword before `<` with no shell after the file may be a shell's argument or
  // option value, so the words before it are still read.
  for (const keyword of ['if', 'then', 'do', 'else', 'elif', 'while', 'until', '{', '!', 'exec', 'time']) {
    for (const run of [`bash -s ${keyword} < test`, `bash --rcfile ${keyword} < test`, `sudo bash -s ${keyword} <test`]) {
      assert.deepEqual(check(ci(run)), followed('.github/workflows/ci.yml'), run);
    }
  }
  // A read that reaches its bound counts the file as run, as past MAX_SHELL_WORDS options.
  assert.deepEqual(check(ci(`bash --rcfile /${'a'.repeat(600)} test`)), followed('.github/workflows/ci.yml'), 'an option value past the read bound');
  // A called .cmd: a batch file's for-loop variable folder glued to a name, `_` as the variable, and
  // `$PATH:` after `%~` and its modifiers.
  const cmd = (line, files) => ({ '.github/workflows/ci.yml': 'jobs:\n  a:\n    steps:\n      - run: cmd /c ci.cmd\n', 'ci.cmd': `@echo off\r\n${line}\r\n`, ...files });
  assert.deepEqual(check(cmd('for %%I in ("%~f0") do bash "%%~dpIci.sh"', { 'ci.sh': 'pytest -q\n' })), ['ci.sh line 1 runs pytest tests outside the shard engine, so they run twice or unchecked (called from ci.cmd) (ignore key: pytest)']);
  for (const line of ['for %%I in ("%~f0") do bash "%%~pItest"', 'for %%I in ("%~f0") do bash "%%~sdpItest"', 'for %%_ in ("%~dp0.") do bash "%%~f_\\test"', 'for %%_ in ("%~f0") do bash "%%~dp_test"',
    'bash "%~dp$PATH:1\\test"', 'for %%I in (ci.cmd) do bash "%%~dp$PATH:I\\test"', 'bash "%~$PATH:1\\..\\test"']) {
    assert.deepEqual(check(cmd(line, { test: script })), followed('ci.cmd'), line);
  }
  for (const line of ['for %%I in (x) do bash "%%~dpnIci.sh"', 'for %%I in (x) do bash "%%~fIci.sh"', 'bash "%~dpIci.sh"', 'bash "%~dp$PATH:1src\\test"']) {
    assert.deepEqual(check(cmd(line, { 'ci.sh': 'pytest -q\n', test: script })), [], line);
  }
  // Each new shape, and a run of `<` glued to the name, is read a bounded amount per mention.
  for (const unit of ['<test', 'test<', '(<test', 'x<test', '$(<test', '<<<test', 'then < test x ', '< test sudo -e ', 'cat test 2>x ', '%%~dpitest ', '%~dp$path:1/test ']) {
    const line = size => `echo ${unit.repeat(size)}x`;
    const growth = hostile.timing(text => check(ci(text)), line);
    assert.ok(growth.ok, `${JSON.stringify(unit)}: ${growth.message}`);
  }
});

test('an ignore with a reason answers a finding; an unused ignore, or one without a reason, is a finding', () => {
  const files = { 'repo/tests/fixtures/app/test_x.py': '', 'repo/tests/fixtures/app/conftest.py': '', 'tools/a/test_y.py': '' };
  const ignores = [{ glob: 'repo/tests/fixtures/**', reason: 'fixtures other tests read as data' }, { glob: 'tools/*/test_*.py', reason: 'a vendored tool whose tests run upstream' }];
  assert.deepEqual(check(files, { ignores }), []);
  assert.deepEqual(check(files, { ignores: [...ignores, { glob: 'gone/**', reason: 'left over' }] }), ['unclaimed-test ignore gone/** matches no finding; remove it']);
  assert.deepEqual(check(files, { ignores: [ignores[0]] }), ['tools/a/test_y.py is named like a test file, and no runner piece claims it']);
  // * stays inside one folder name; ** spans folders, none included.
  assert.equal(globPattern('tools/*/test_*.py').test('tools/a/b/test_y.py'), false);
  assert.equal(globPattern('a/**/b.py').test('a/b.py'), true);
  assert.equal(globPattern('a/**/b.py').test('a/x/y/b.py'), true);
  assert.equal(globPattern('a.b/**').test('aXb/c'), false, 'a dot is a dot');
  // Default-deny over the ignore list.
  const refused = [
    [{}, /exactly a glob and a reason/],
    [{ glob: 'a/**' }, /exactly a glob and a reason/],
    [{ glob: 'a/**', reason: 'r', extra: 1 }, /exactly a glob and a reason/],
    [{ glob: 'a/**', reason: '' }, /one-line reason/],
    [{ glob: 'a/**', reason: '   ' }, /one-line reason/],
    [{ glob: 'a/**', reason: 'two\nlines' }, /one-line reason/],
    [{ glob: 'a/**', reason: 'x'.repeat(301) }, /one-line reason/],
    [{ glob: '../a', reason: 'r' }, /repo-relative glob/],
    [{ glob: '/a', reason: 'r' }, /repo-relative glob/],
    [{ glob: 'a\\b', reason: 'r' }, /repo-relative glob/],
    [{ glob: 'a/**b', reason: 'r' }, /repo-relative glob/],
    [{ glob: 'a/{b,c}', reason: 'r' }, /repo-relative glob/],
    [{ glob: 'a/?.py', reason: 'r' }, /repo-relative glob/],
    [{ glob: 'a/./b', reason: 'r' }, /repo-relative glob/],
    [{ glob: 7, reason: 'r' }, /repo-relative glob/],
  ];
  for (const [entry, message] of refused) {
    assert.match(ignoreErrors([entry]).join('\n'), message, JSON.stringify(entry));
    assert.deepEqual(check(files, { ignores: [entry] }), ignoreErrors([entry]), 'a bad ignore list stops the check before it answers anything');
  }
  assert.match(ignoreErrors([ignores[0], ignores[0]]).join('\n'), /listed twice/);
  assert.deepEqual(ignoreErrors('a/**'), ['the unclaimed-test ignores must be a list']);
});

// PR 2016 G2 L3: an ignore for a finding read from a file's content is keyed by file and tool, so an
// ignore for one tool's line never hides a later, different test step in the same file.
test('a finding read from a file is answered only by an ignore naming its file and tool', () => {
  const pkg = JSON.stringify({ devDependencies: { vitest: '5.1.2' } });
  const byFile = { glob: 'package.json', reason: 'a tool other jobs run' };
  const byTool = { glob: 'package.json', tool: 'vitest', reason: 'a tool other jobs run' };
  // Red first: a file-only ignore answered every finding in the file; now it answers none of them.
  assert.deepEqual(check({ 'package.json': pkg }, { ignores: [byFile] }), [
    'package.json devDependencies names test tool vitest (vitest), and no vitest runner piece is bound (ignore key: vitest)',
    'unclaimed-test ignore package.json matches no finding; remove it',
  ]);
  assert.deepEqual(check({ 'package.json': pkg }, { ignores: [byTool] }), []);
  // A later, different tool in the same file is still a finding.
  const both = JSON.stringify({ devDependencies: { vitest: '5.1.2', jest: '30.5.2' } });
  assert.deepEqual(check({ 'package.json': both }, { ignores: [byTool] }), ['package.json devDependencies names test tool jest (jest), and no jest runner piece is bound (ignore key: jest)']);
  // A package.json script is keyed script:<name>; one script's ignore leaves another script found.
  const scripts = JSON.stringify({ scripts: { 'test:e2e': 'playwright test', ci: 'vitest run' } });
  assert.deepEqual(check({ 'package.json': scripts }, { ignores: [{ glob: 'package.json', tool: 'script:test:e2e', reason: 'run by the e2e job' }] }), ['package.json script "ci" runs vitest outside the shard engine (ignore key: script:ci)']);
  // A CI line keeps its tool: a pytest ignore leaves the npm test step in the same workflow found.
  const workflow = 'jobs:\n  a:\n    steps:\n      - run: pytest -q\n      - run: npm test\n';
  assert.deepEqual(check({ '.github/workflows/ci.yml': workflow }, { ignores: [{ glob: '.github/workflows/ci.yml', tool: 'pytest', reason: 'a nightly job' }] }), ['.github/workflows/ci.yml line 5 runs npm-test tests outside the shard engine, so they run twice or unchecked (ignore key: npm-test)']);
  // A file named like a test, or a test config, is answered by its file, with or without its tool.
  assert.deepEqual(check({ 'pytest.ini': '' }, { ignores: [{ glob: 'pytest.ini', reason: 'kept for editors' }] }), []);
  assert.deepEqual(check({ 'pytest.ini': '' }, { ignores: [{ glob: 'pytest.ini', tool: 'pytest', reason: 'kept for editors' }] }), []);
  assert.deepEqual(check({ 'pytest.ini': '' }, { ignores: [{ glob: 'pytest.ini', tool: 'jest', reason: 'kept for editors' }] }), [
    'pytest.ini is a pytest test config, and no pytest runner piece is bound',
    'unclaimed-test ignore pytest.ini (jest) matches no finding; remove it',
  ]);
  // The same glob may carry one ignore per tool, never the same pair twice; a tool must be a tool name.
  assert.deepEqual(ignoreErrors([byFile, byTool, { ...byTool, tool: 'jest' }]), []);
  assert.match(ignoreErrors([byTool, byTool]).join('\n'), /package\.json \(vitest\) is listed twice/);
  for (const tool of ['', 'Vitest', 'a b', 'script:', 'script:a b', 7, 'x'.repeat(41)]) {
    assert.match(ignoreErrors([{ ...byTool, tool }]).join('\n'), /needs a tool name/, JSON.stringify(tool));
  }
});

// PR 1899 G2 L9: tests in a package below a named unittest folder run under `discover -s tests` but
// are not units of the piece, so the check names them until they are claimed (G2's probe B layout).
test('a test file in a package below a unittest folder is unclaimed until a piece claims it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unclaimed-l9-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = { 'tests/test_top.py': 'import unittest\n', 'tests/sub/__init__.py': '', 'tests/sub/test_inner.py': 'from . import helper\n', 'tests/sub/helper.py': '' };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const piece = unittestPiece({ dirs: ['tests'], python: 'python' });
  const claimed = engine.discoverUnits(root, [piece]).units;
  assert.deepEqual(claimed, ['tests/test_top.py']);
  assert.deepEqual(check(files, { claimed, pieceIds: ['unittest'] }), ['tests/sub/test_inner.py is named like a test file, and no runner piece claims it']);
  assert.deepEqual(check(files, { claimed, pieceIds: ['unittest'], ignores: [{ glob: 'tests/sub/**', reason: 'run by the package suite' }] }), []);
});

// PR 2016 G2 M1: discover -s <folder> also runs test*.py files of any case in packages below the
// folder, names signal 1 does not cover (testinner.py, tests.py). The unittest piece lists the files
// its discover would run, and the check names each one no piece claims; real Python's discover runs
// nothing outside the claimed and named files. Run through the gate command in a git repository.
test('every file unittest discover would run below a bound folder is claimed or named', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unclaimed-m1-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const testCase = 'import unittest\n\n\nclass T(unittest.TestCase):\n    def test_it(self):\n        pass\n';
  const files = {
    'tests/test_top.py': testCase,
    'tests/Test_Upper.py': testCase,
    'tests/sub/__init__.py': '',
    'tests/sub/helper.py': '',
    'tests/sub/test_named.py': testCase,
    'tests/sub/testinner.py': testCase,
    'tests/sub/tests.py': testCase,
    'tests/sub/TestCaps.py': testCase,
    'tests/sub/deeper/__init__.py': '',
    'tests/sub/deeper/testdeep.py': testCase,
    'tests/sub/nopkg/testx.py': testCase,
    'tests/data/testdata.py': testCase,
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const piece = unittestPiece({ dirs: ['tests'], python: 'python' });
  const claimed = engine.discoverUnits(root, [piece]).units;
  assert.deepEqual(claimed, ['tests/test_top.py']);
  const toolTests = piece.toolTests(Object.keys(files), (file) => files[file]).map((entry) => ({ ...entry, tool: 'unittest' }));
  // Bare test*.py names are named like a test file wherever they are (PR 2016 G2 L5); the piece names
  // the names only discover's case-blind match takes.
  const named = [
    'tests/Test_Upper.py is a file unittest would run as a test, and no runner piece claims it',
    'tests/data/testdata.py is named like a test file, and no runner piece claims it',
    'tests/sub/TestCaps.py is a file unittest would run as a test, and no runner piece claims it',
    'tests/sub/deeper/testdeep.py is named like a test file, and no runner piece claims it',
    'tests/sub/nopkg/testx.py is named like a test file, and no runner piece claims it',
    'tests/sub/test_named.py is named like a test file, and no runner piece claims it',
    'tests/sub/testinner.py is named like a test file, and no runner piece claims it',
    'tests/sub/tests.py is named like a test file, and no runner piece claims it',
  ];
  assert.deepEqual(check(files, { claimed, pieceIds: ['unittest'], toolTests }), named);
  // Real Python: every module discover runs is claimed or named, and it does run the package files.
  const run = spawnSync(defaultPython(), ['-m', 'unittest', 'discover', '-v', '-s', 'tests'], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(run.status, 0, run.stderr);
  const ran = [...run.stderr.matchAll(/^test_it \(([\w.]+)\.T\.test_it\) \.\.\. ok$/gm)].map((match) => `tests/${match[1].replace(/\./g, '/')}.py`).sort();
  assert.ok(ran.includes('tests/sub/testinner.py') && ran.includes('tests/sub/deeper/testdeep.py'), ran.join(', '));
  const answered = new Set([...claimed, ...named.map((line) => line.split(' ')[0])]);
  assert.deepEqual(ran.filter((file) => !answered.has(file)), []);
  // The gate command passes the piece's list to the check.
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: root, encoding: 'utf8' }).status, 0);
  git('init', '-q');
  git('add', '.');
  const err = sink();
  assert.equal(runTests.main(['--unclaimed'], { root, out: sink(), err, pieces: [piece], ignores: [] }), 1);
  assert.deepEqual(err.text().split('\n- ').slice(1).map((line) => line.trimEnd()), named);
});

// PR 2016 G2 L9 and L10: a package below a bound folder whose __init__.py holds a load_tests runs
// what load_tests loads under discover, whatever those modules are named, so the piece names that
// package file; a test*.py name Python cannot import (test-dash.py) is one discover skips, so the
// piece does not call it a file unittest would run. Real Python shows both.
test('the unittest piece names a package load_tests below its folder, and only test names Python can import', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unclaimed-l9-l10-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const testCase = (name) => `import unittest\n\n\nclass ${name}(unittest.TestCase):\n    def test_it(self):\n        pass\n`;
  const files = {
    'tests/test_top.py': testCase('Top'),
    // The bound folder's own __init__.py: discover -s tests never calls its load_tests.
    'tests/__init__.py': 'def load_tests(loader, tests, pattern):\n    return tests\n',
    'tests/lt/__init__.py': 'from . import checks\n\n\ndef load_tests(loader, tests, pattern):\n    return loader.loadTestsFromModule(checks)\n',
    'tests/lt/checks.py': testCase('Checks'),
    'tests/a/__init__.py': '',
    'tests/a/test-dash.py': testCase('Dash'),
    'tests/a/TestOk.py': testCase('Ok'),
    'tests/plain/__init__.py': '# a package with no loader\n',
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const piece = unittestPiece({ dirs: ['tests'], python: 'python' });
  const listed = piece.toolTests(Object.keys(files), (file) => files[file]);
  assert.deepEqual(listed, [
    { file: 'tests/a/TestOk.py', text: 'is a file unittest would run as a test, and no runner piece claims it' },
    { file: 'tests/lt/__init__.py', text: 'is a package whose load_tests unittest discover runs, and no runner piece claims the tests it loads' },
    { file: 'tests/test_top.py', text: 'is a file unittest would run as a test, and no runner piece claims it' },
  ]);
  const claimed = engine.discoverUnits(root, [piece]).units;
  assert.deepEqual(check(files, { claimed, pieceIds: ['unittest'], toolTests: listed.map((entry) => ({ ...entry, tool: 'unittest' })) }), [
    'tests/a/TestOk.py is a file unittest would run as a test, and no runner piece claims it',
    'tests/lt/__init__.py is a package whose load_tests unittest discover runs, and no runner piece claims the tests it loads',
  ]);
  // A package file that cannot be read is named too: its load_tests cannot be ruled out.
  assert.deepEqual(piece.toolTests(['tests/lt/__init__.py', 'tests/lt/checks.py'], () => null), [
    { file: 'tests/lt/__init__.py', text: 'is a package file unittest discover imports, and it could not be read, so its load_tests cannot be checked' },
  ]);
  // Real Python: discover runs lt.checks through load_tests and skips test-dash.py.
  const run = spawnSync(defaultPython(), ['-m', 'unittest', 'discover', '-v', '-s', 'tests'], { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(run.status, 0, run.stderr);
  const ran = [...run.stderr.matchAll(/^test_it \(([\w.]+)\.\w+\.test_it\) \.\.\. ok$/gm)].map((match) => match[1]);
  assert.ok(ran.includes('lt.checks'), ran.join(', '));
  assert.ok(!ran.some((module) => module.includes('dash')), ran.join(', '));
});

// The gate command end to end in a git repository: tracked files only, a plain message naming the
// fix, and exit 0 once every finding is answered.
test('run-tests.cjs --unclaimed reads only tracked files and names each finding with the fix', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unclaimed-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-q');
  fs.mkdirSync(path.join(root, 'repo', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'repo', 'tests', 'a.test.cjs'), '');
  fs.writeFileSync(path.join(root, 'test_tracked.py'), '');
  fs.writeFileSync(path.join(root, 'test_untracked.py'), '');
  git('add', 'repo/tests/a.test.cjs', 'test_tracked.py');
  const err = sink();
  assert.equal(runTests.main(['--unclaimed'], { root, out: sink(), err, pieces: [nodeTest], ignores: [] }), 1);
  assert.equal(err.text(), `Tests no runner piece claims, so CI would not run them. Claim each with a runner piece (the generic piece takes a file pattern and a per-file command), or add an ignore with its reason to ${shards.UNCLAIMED_IGNORES_REL}:\n- test_tracked.py is named like a test file, and no runner piece claims it\n`);
  const out = sink();
  assert.equal(runTests.main(['--unclaimed'], { root, out, err: sink(), pieces: [nodeTest], ignores: [{ glob: 'test_tracked.py', reason: 'a sample other tests read' }] }), 0);
  assert.match(out.text(), /claimed by a runner piece \(node-test\)/);
  assert.throws(() => runTests.parseArgs(['--unclaimed', '--plan']), /Choose one of/);
});
