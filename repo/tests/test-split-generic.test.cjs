'use strict';

// The generic runner piece (repo/scripts/test-split/pieces/generic.cjs): a repository declares an id,
// a file pattern over its tracked files, a per-unit command as an argv list with a {file}
// placeholder, and a count rule (a JUnit XML report path, or a regex over the command's output).
// The declaration and both count readers are default-deny. Each run test builds a small git
// repository in a temp folder whose "tests" are text files a small Node tool runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const engine = require('../scripts/test-split/engine.cjs');
const { RUNNER, declarationErrors, genericPiece, readJunit, readRegexCount } = require('../scripts/test-split/pieces/generic.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const REGEX = '^Result: tests=(?<tests>\\d+) failures=(?<failures>\\d+) skipped=(?<skipped>\\d+)$';
const REGEX_DECLARATION = Object.freeze({ id: 'shell-tests', pattern: 'tests/**/*_test.txt', command: ['node', 'tools/run.cjs', '{file}'], count: { regex: REGEX } });
const JUNIT_DECLARATION = Object.freeze({ id: 'junit-tests', pattern: 'tests/**/*_test.txt', command: ['node', 'tools/run.cjs', '{file}', '--junit', 'reports/{file}.xml'], count: { junit: 'reports/{file}.xml' } });

// The tool the declarations run: each unit file is JSON naming its tests and the exit code. With
// --junit it writes a JUnit report there; else it prints the result line (`lines` times, so a test
// can print it twice or not at all).
const TOOL = [
  "const fs = require('node:fs');",
  "const path = require('node:path');",
  'const [file, flag, report] = process.argv.slice(2);',
  "const unit = JSON.parse(fs.readFileSync(file, 'utf8'));",
  "const cases = unit.cases || [];",
  "if (flag === '--junit') {",
  "  const body = cases.map(([name, outcome]) => `<testcase classname=\"Unit\" name=\"${name}\">${outcome === 'fail' ? '<failure message=\"no\"/>' : outcome === 'skip' ? '<skipped/>' : ''}</testcase>`).join('');",
  "  const failures = cases.filter(([, outcome]) => outcome === 'fail').length;",
  "  const skipped = cases.filter(([, outcome]) => outcome === 'skip').length;",
  "  fs.mkdirSync(path.dirname(report), { recursive: true });",
  "  fs.writeFileSync(report, `<?xml version=\"1.0\"?>\\n<testsuites><testsuite name=\"unit\" tests=\"${cases.length}\" failures=\"${failures}\" errors=\"0\" skipped=\"${skipped}\">${body}</testsuite></testsuites>\\n`);",
  // `pad` spaces after the report keep it readable XML but make it that much bigger.
  "  if (unit.pad) fs.appendFileSync(report, Buffer.alloc(unit.pad, 32));",
  '} else {',
  "  const failures = cases.filter(([, outcome]) => outcome === 'fail').length;",
  "  const skipped = cases.filter(([, outcome]) => outcome === 'skip').length;",
  "  for (let i = 0; i < (unit.lines === undefined ? 1 : unit.lines); i += 1) console.log(`Result: tests=${cases.length} failures=${failures} skipped=${skipped}`);",
  '}',
  'process.exitCode = unit.exit || 0;',
  '',
].join('\n');

const UNITS = {
  'tests/pass_test.txt': { cases: [['one', 'pass'], ['two', 'pass']] },
  'tests/deep/more/fail_test.txt': { cases: [['ok', 'pass'], ['broken', 'fail']], exit: 1 },
  'tests/skip_test.txt': { cases: [['runs', 'pass'], ['later', 'skip']] },
  'tests/empty_test.txt': { cases: [] },
};

function sink() {
  const chunks = [];
  return { write: (chunk) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}

// A temp git repository holding the tool and the units (tracked), removed when the test ends.
function fixture(t, units = UNITS, { untracked = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-piece-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  write('tools/run.cjs', TOOL);
  for (const [rel, unit] of Object.entries(units)) write(rel, typeof unit === 'string' ? unit : JSON.stringify(unit));
  git(root, ['init', '-q']);
  git(root, ['add', '-A']);
  for (const [rel, text] of Object.entries(untracked)) write(rel, text);
  return root;
}

function runUnits(t, root, declaration, files) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-runs-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const run = new engine.TestRun({ root, system: engine.platformSystem(), tempRoot, pieces: [genericPiece(declaration)], stdio: 'ignore', out: sink(), err: sink() });
  return run.run(files);
}

const byFile = (summary) => Object.fromEntries(summary.files.map((item) => [item.file, item]));
const counts = ({ tests, passed, failed, skipped }) => ({ tests, passed, failed, skipped });

test('a generic declaration is usable only in its exact shape', () => {
  assert.deepEqual(declarationErrors(REGEX_DECLARATION), []);
  assert.deepEqual(declarationErrors(JUNIT_DECLARATION), []);
  const regexOnly = (count) => ({ ...REGEX_DECLARATION, count });
  const refused = [
    ['a shell string', { ...REGEX_DECLARATION, command: 'node tools/run.cjs {file}' }, /command must be an argv list, not a shell string/],
    ['a shell program', { ...REGEX_DECLARATION, command: ['bash', '-c', 'node tools/run.cjs {file}'] }, /command runs a shell \(bash\)/],
    ['a Windows shell program', { ...REGEX_DECLARATION, command: ['C:/Windows/System32/cmd.exe', '/c', '{file}'] }, /command runs a shell \(cmd\)/],
    ['PowerShell', { ...REGEX_DECLARATION, command: ['pwsh', '-File', '{file}'] }, /command runs a shell \(pwsh\)/],
    ['env, which runs any program it is given', { ...REGEX_DECLARATION, command: ['/usr/bin/env', 'bats', '{file}'] }, /command runs a shell \(env\)/],
    ['two placeholders', { ...REGEX_DECLARATION, command: ['node', 'tools/run.cjs', '{file}', '{out}'] }, /command 4 holds a placeholder other than \{file\}/],
    ['a brace left over', { ...REGEX_DECLARATION, command: ['node', '{file}}'] }, /command 2 holds a placeholder other than \{file\}/],
    ['no placeholder', { ...REGEX_DECLARATION, command: ['node', 'tools/run.cjs'] }, /command must name the unit with \{file\}/],
    ['a placeholder as the program', { ...REGEX_DECLARATION, command: ['{file}'] }, /command 1 \(the program\) cannot be \{file\}/],
    ['an empty argument', { ...REGEX_DECLARATION, command: ['node', '', '{file}'] }, /command 2 must be 1 to 1000 characters with no control character/],
    ['a line break in an argument', { ...REGEX_DECLARATION, command: ['node', 'a\nb', '{file}'] }, /command 2 must be 1 to 1000 characters with no control character/],
    ['too many arguments', { ...REGEX_DECLARATION, command: ['node', ...Array(64).fill('x'), '{file}'] }, /command must be an argv list of 1 to 64 arguments/],
    ['.. in the pattern', { ...REGEX_DECLARATION, pattern: 'tests/../*_test.txt' }, /pattern must be a repo-relative glob/],
    ['an absolute pattern', { ...REGEX_DECLARATION, pattern: '/tests/*_test.txt' }, /pattern must be a repo-relative glob/],
    ['a backslash in the pattern', { ...REGEX_DECLARATION, pattern: 'tests\\*_test.txt' }, /pattern must be a repo-relative glob/],
    ['a character class in the pattern', { ...REGEX_DECLARATION, pattern: 'tests/[ab]_test.txt' }, /pattern must be a repo-relative glob/],
    ['a pattern that names no file name', { ...REGEX_DECLARATION, pattern: 'tests/**' }, /pattern's last part must name files/],
    ['a pattern of any file', { ...REGEX_DECLARATION, pattern: 'tests/*' }, /pattern's last part must name files/],
    ['a missing count rule', { id: 'x-tests', pattern: 'tests/*_test.txt', command: ['node', '{file}'] }, /needs exactly id, pattern, command and count/],
    ['an unknown key', { ...REGEX_DECLARATION, shell: true }, /needs exactly id, pattern, command and count/],
    ['two count rules', regexOnly({ regex: REGEX, junit: 'r/{file}.xml' }), /count must be exactly one of junit or regex/],
    ['an empty count rule', regexOnly({}), /count must be exactly one of junit or regex/],
    ['an oversized regex', regexOnly({ regex: `${REGEX}${'x'.repeat(300 - REGEX.length + 1)}` }), /count regex must be 1 to 300 characters/],
    ['a regex that does not compile', regexOnly({ regex: '(?<tests>\\d+)(?<failures>\\d+' }), /count regex does not compile/],
    ['a regex without a failures group', regexOnly({ regex: '^tests=(?<tests>\\d+)$' }), /count regex needs the named groups tests and failures/],
    ['a regex with another named group', regexOnly({ regex: '^(?<tests>\\d+) (?<failures>\\d+) (?<time>\\d+)$' }), /count regex names only tests, failures and skipped/],
    ['a JUnit path without the placeholder', { ...JUNIT_DECLARATION, count: { junit: 'reports/all.xml' } }, /count junit must be a repo-relative \.xml path holding \{file\} once/],
    ['a JUnit path with the placeholder twice', { ...JUNIT_DECLARATION, count: { junit: 'r/{file}/{file}.xml' } }, /count junit must be a repo-relative \.xml path holding \{file\} once/],
    ['a JUnit path leaving the repository', { ...JUNIT_DECLARATION, count: { junit: '../reports/{file}.xml' } }, /count junit must be a repo-relative \.xml path holding \{file\} once/],
    ['an absolute JUnit path', { ...JUNIT_DECLARATION, count: { junit: 'C:/reports/{file}.xml' } }, /count junit must be a repo-relative \.xml path holding \{file\} once/],
    ['a JUnit path that is not XML', { ...JUNIT_DECLARATION, count: { junit: 'reports/{file}.txt' } }, /count junit must be a repo-relative \.xml path holding \{file\} once/],
    ['an id with capitals', { ...REGEX_DECLARATION, id: 'Shell' }, /id must be 2 to 40 lower-case letters, digits and dashes/],
    ['a declaration that is a list', [], /declaration must be an object/],
  ];
  for (const [name, declaration, error] of refused) {
    const errors = declarationErrors(declaration);
    assert.ok(errors.some((text) => error.test(text)), `${name}: ${errors.join('; ') || 'accepted'}`);
    assert.throws(() => genericPiece(declaration), /The generic runner piece declaration is not usable/, name);
  }
  // Line breaks and invisible characters in the pattern or an argument never pass.
  for (const field of ['pattern', 'command']) {
    const place = (text) => (field === 'pattern' ? { ...REGEX_DECLARATION, pattern: text } : { ...REGEX_DECLARATION, command: ['node', text, '{file}'] });
    const base = field === 'pattern' ? 'tests/a\n*_test.txt' : 'tools/a\nrun.cjs';
    hostile.expectDefaultDeny(assert, (text) => declarationErrors(place(text)).length === 0, [...hostile.variants(base), { id: 'lf', text: base }]);
  }
});

test('the generic piece claims the tracked files its pattern matches, and names entries that would not run', (t) => {
  const root = fixture(t, { ...UNITS, 'tests/gone_test.txt': {}, 'other/x_test.txt': {} }, { untracked: { 'tests/new_test.txt': '{}' } });
  fs.rmSync(path.join(root, 'tests', 'gone_test.txt'));
  const piece = genericPiece(REGEX_DECLARATION);
  assert.equal(piece.id, 'shell-tests');
  assert.deepEqual(piece.discover(root), ['tests/deep/more/fail_test.txt', 'tests/empty_test.txt', 'tests/pass_test.txt', 'tests/skip_test.txt'], 'tracked, matching, at any depth below tests; untracked and missing files are not units');
  assert.deepEqual(piece.unitErrors(root), ['tests/gone_test.txt is tracked but missing, so it would never run']);
  // A * stays inside one folder; only ** crosses folders.
  assert.deepEqual(genericPiece({ ...REGEX_DECLARATION, pattern: 'tests/*_test.txt' }).discover(root), ['tests/empty_test.txt', 'tests/pass_test.txt', 'tests/skip_test.txt']);
  // A unit whose path starts with a dash would be read as an option by the command.
  const dashed = fixture(t, { '-x_test.txt': {}, 'y_test.txt': {} });
  const rootPiece = genericPiece({ ...REGEX_DECLARATION, pattern: '*_test.txt' });
  assert.deepEqual(rootPiece.discover(dashed), ['-x_test.txt', 'y_test.txt']);
  assert.deepEqual(rootPiece.unitErrors(dashed), ['-x_test.txt starts with a dash, so its command would read it as an option; rename it']);
  const noGit = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-nogit-'));
  t.after(() => fs.rmSync(noGit, { recursive: true, force: true }));
  assert.throws(() => piece.discover(noGit), /The generic runner piece shell-tests lists tracked files with git ls-files, which failed/);
  assert.equal(piece.clockEnv, undefined, 'a generic command cannot move the test clock');
  assert.deepEqual(piece.summaryFields(), { 'shell-tests': 'node tools/run.cjs {file}' });
});

test('a generic run reads each unit\'s counts from the regex rule', (t) => {
  const root = fixture(t, { ...UNITS, 'tests/twice_test.txt': { cases: [['a', 'pass']], lines: 2 }, 'tests/silent_test.txt': { cases: [['a', 'pass']], lines: 0 } });
  const files = ['tests/pass_test.txt', 'tests/deep/more/fail_test.txt', 'tests/skip_test.txt', 'tests/empty_test.txt', 'tests/twice_test.txt', 'tests/silent_test.txt'];
  const { exitCode, summary } = runUnits(t, root, REGEX_DECLARATION, files);
  assert.equal(exitCode, 1, 'a failing unit and units with no result fail the run');
  const found = byFile(summary);
  assert.deepEqual(counts(found['tests/pass_test.txt']), { tests: 2, passed: 2, failed: 0, skipped: 0 });
  assert.deepEqual(counts(found['tests/deep/more/fail_test.txt']), { tests: 2, passed: 1, failed: 1, skipped: 0 });
  assert.deepEqual(counts(found['tests/skip_test.txt']), { tests: 2, passed: 1, failed: 0, skipped: 1 });
  assert.deepEqual(found['tests/skip_test.txt'].skipped_tests, [], 'a regex count names no skipped test, so the CI check refuses the skip');
  assert.deepEqual(counts(found['tests/empty_test.txt']), { tests: 0, passed: 0, failed: 0, skipped: 0 });
  assert.deepEqual(summary.missing, ['tests/twice_test.txt', 'tests/silent_test.txt'], 'a result line printed twice, or not at all, gives no result');
  for (const file of Object.keys(found)) assert.ok(Number.isFinite(found[file].seconds) && found[file].seconds >= 0, `${file} has a time`);
  const passing = runUnits(t, root, REGEX_DECLARATION, ['tests/pass_test.txt']);
  assert.equal(passing.exitCode, 0);
});

test('a generic run reads each unit\'s counts and skipped tests from its JUnit report, and leaves no report behind', (t) => {
  const root = fixture(t);
  const files = ['tests/pass_test.txt', 'tests/deep/more/fail_test.txt', 'tests/skip_test.txt'];
  const { exitCode, summary } = runUnits(t, root, JUNIT_DECLARATION, files);
  assert.equal(exitCode, 1);
  assert.deepEqual(summary.missing, []);
  const found = byFile(summary);
  assert.deepEqual(counts(found['tests/pass_test.txt']), { tests: 2, passed: 2, failed: 0, skipped: 0 });
  assert.deepEqual(counts(found['tests/deep/more/fail_test.txt']), { tests: 2, passed: 1, failed: 1, skipped: 0 });
  assert.deepEqual(counts(found['tests/skip_test.txt']), { tests: 2, passed: 1, failed: 0, skipped: 1 });
  assert.deepEqual(found['tests/skip_test.txt'].skipped_tests, [{ name: 'later', kind: 'skip', suite: ['Unit'] }]);
  assert.deepEqual(fs.readdirSync(path.join(root, 'reports'), { recursive: true }).filter((name) => name.endsWith('.xml')), [], 'each report is removed once read');
});

test('a generic unit fails when its count shows a failed test or no test, even if its command exits 0, and when its command exits non-zero with a clean count', (t) => {
  const root = fixture(t, { ...UNITS, 'tests/quiet_fail_test.txt': { cases: [['ok', 'pass'], ['broken', 'fail']] }, 'tests/exit_only_test.txt': { cases: [['ok', 'pass']], exit: 3 } });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-exit0-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const cases = [
    ['tests/quiet_fail_test.txt', /tests\/quiet_fail_test\.txt: its command exited 0, but its count shows 1 failed test\(s\), so the run fails\.\n/, { tests: 2, passed: 1, failed: 1, skipped: 0 }],
    ['tests/empty_test.txt', /tests\/empty_test\.txt: its command exited 0, but its count shows no test, so the run fails\.\n/, { tests: 0, passed: 0, failed: 0, skipped: 0 }],
    // The other half: a clean count does not pass a command that exited non-zero.
    ['tests/exit_only_test.txt', /^(?![\s\S]*exit_only_test\.txt: its command exited 0)/, { tests: 1, passed: 1, failed: 0, skipped: 0 }],
  ];
  for (const declaration of [REGEX_DECLARATION, JUNIT_DECLARATION]) {
    for (const [unit, message, expected] of cases) {
      const name = `${declaration.id} ${unit}`;
      const results = path.join(work, `${declaration.id}-${path.basename(unit)}.jsonl`);
      const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--declaration', JSON.stringify(declaration), unit], { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 1, `${name}: ${run.stderr}`);
      assert.match(run.stderr, message, name);
      const record = fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((line) => line.file === unit);
      assert.deepEqual(counts(record.counts), expected, `${name}: the counts are still recorded`);
      assert.equal(runUnits(t, root, declaration, [unit]).exitCode, 1, `${name}: the run through the engine fails`);
    }
    // The passing unit beside them still passes.
    assert.equal(runUnits(t, root, declaration, ['tests/pass_test.txt']).exitCode, 0, declaration.id);
  }
});

test('a generic run never counts a JUnit report it did not just write', (t) => {
  const root = fixture(t);
  const stale = path.join(root, 'reports', 'tests', 'pass_test.txt.xml');
  fs.mkdirSync(path.dirname(stale), { recursive: true });
  const old = '<testsuite tests="9" failures="0"></testsuite>\n';
  fs.writeFileSync(stale, old);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-stale-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const results = path.join(work, 'results.jsonl');
  const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--declaration', JSON.stringify(JUNIT_DECLARATION), 'tests/pass_test.txt', 'tests/skip_test.txt'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /tests\/pass_test\.txt: a report from an earlier run is at reports\/tests\/pass_test\.txt\.xml, so this run would not prove anything; remove it and run again\.\n/);
  assert.equal(fs.readFileSync(stale, 'utf8'), old, 'the earlier report is left as it was');
  const lines = fs.readFileSync(results, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(lines.filter((line) => line.file).map((line) => line.file), ['tests/skip_test.txt'], 'only the other unit has a result');
  // A command that writes no report leaves its unit with no result.
  const silent = spawnSync(process.execPath, [RUNNER, '--results', path.join(work, 'none.jsonl'), '--jobs', '1', '--declaration', JSON.stringify({ ...JUNIT_DECLARATION, command: ['node', 'tools/run.cjs', '{file}'] }), 'tests/skip_test.txt'], { cwd: root, encoding: 'utf8' });
  assert.equal(silent.status, 1);
  assert.match(silent.stderr, /tests\/skip_test\.txt: wrote no readable JUnit report at reports\/tests\/skip_test\.txt\.xml, so it has no result\./);
  // The runner re-reads the declaration as strictly as the piece.
  const bad = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--declaration', JSON.stringify({ ...JUNIT_DECLARATION, command: 'node {file}' }), 'tests/skip_test.txt'], { cwd: root, encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /The generic runner piece declaration is not usable/);
});

// The runner reads a JUnit report of at most 64 MiB; a bigger one, valid or not, gives no result.
test('a generic unit whose JUnit report is over 64 MiB has no result, and the report is still removed', (t) => {
  const root = fixture(t, { 'tests/big_test.txt': { cases: [['one', 'pass']], pad: 64 * 1024 * 1024 } });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-generic-big-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const results = path.join(work, 'results.jsonl');
  const run = spawnSync(process.execPath, [RUNNER, '--results', results, '--jobs', '1', '--declaration', JSON.stringify(JUNIT_DECLARATION), 'tests/big_test.txt'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /tests\/big_test\.txt: wrote no readable JUnit report at reports\/tests\/big_test\.txt\.xml, so it has no result\./);
  assert.equal(fs.existsSync(results), false, 'no record');
  assert.equal(fs.existsSync(path.join(root, 'reports', 'tests', 'big_test.txt.xml')), false, 'the oversized report is removed');
});

// A generic piece's summary field is its id, so an id the summary keeps for its own value never runs.
test('a generic piece whose id is a summary key stops the run before it starts', (t) => {
  const root = fixture(t);
  for (const id of ['system', 'schema']) {
    assert.throws(() => runUnits(t, root, { ...REGEX_DECLARATION, id }, ['tests/pass_test.txt']), (error) => error instanceof engine.UsageError && error.message.startsWith(`Runner piece ${id} sets the summary field ${id}, which the summary keeps for its own value`), id);
  }
});

test('the CI check passes a clean generic leg and refuses a unit with zero tests', (t) => {
  const root = fixture(t);
  const check = (discovered) => {
    const { summary } = runUnits(t, root, REGEX_DECLARATION, discovered);
    return engine.verifyCiSummaries({
      manifest: { schema: engine.MANIFEST_SCHEMA, systems: { linux: { shards: [{ id: 'linux-1', rest: true }] }, windows: { shards: [{ id: 'windows-1', rest: true }] } } },
      discovered,
      summaries: engine.SYSTEMS.map((name) => ({ ...summary, system: name, shard: `${name}-1` })),
      needs: { tests: { result: 'success' } },
      requiredJobs: ['tests'],
      skipList: { schema: engine.SKIPS_SCHEMA, skips: [] },
    }).errors;
  };
  assert.deepEqual(check(['tests/pass_test.txt']), []);
  const errors = check(['tests/pass_test.txt', 'tests/empty_test.txt']);
  for (const system of engine.SYSTEMS) assert.ok(errors.includes(`${system}: tests/empty_test.txt ran no tests`), errors.join('; '));
});

// pytest-shaped output: a property block, a skipped test with a reason and a test that both failed
// and errored in teardown (pytest counts each in its own attribute).
const JUNIT = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<testsuites name="pytest tests">',
  '  <testsuite name="pytest" errors="1" failures="1" skipped="1" tests="3" time="0.05" timestamp="2026-12-09T10:00:00" hostname="ci">',
  '    <properties><property name="python" value="3.12"/></properties>',
  '    <testcase classname="tests.test_a" name="test_ok" time="0.001"/>',
  '    <testcase classname="tests.test_a" name="test_later" time="0.000"><skipped type="pytest.skip" message="needs &quot;net&quot;">tests/test_a.py:9: needs net</skipped></testcase>',
  '    <testcase classname="tests.test_a" name="test_bad" time="0.002">',
  '      <failure message="assert 1 == 2">tests/test_a.py:12: AssertionError &amp; more</failure>',
  '      <error message="teardown"><![CDATA[a <raw> traceback]]></error>',
  '      <system-out>printed</system-out>',
  '    </testcase>',
  '  </testsuite>',
  '</testsuites>',
  '',
].join('\n');

test('the JUnit reader takes counts and skipped tests from the testcases, checked against the suite counts', () => {
  const read = { tests: 3, passed: 1, failed: 1, skipped: 1, skippedTests: [{ name: 'test_later', kind: 'skip', suite: ['tests.test_a'] }] };
  assert.deepEqual(readJunit(JUNIT), read);
  assert.deepEqual(readJunit('<testsuite name="x"><testcase name="a"/></testsuite>'), { tests: 1, passed: 1, failed: 0, skipped: 0, skippedTests: [] }, 'one bare suite, no counts to check');
  assert.deepEqual(readJunit('<testsuites/>'), { tests: 0, passed: 0, failed: 0, skipped: 0, skippedTests: [] });
  assert.deepEqual(readJunit('<testsuite name="t&#233;st &#x41;"><testcase name="&lt;a&gt;" classname="C"><skipped/></testcase></testsuite>').skippedTests, [{ name: '<a>', kind: 'skip', suite: ['C'] }]);
});

test('the JUnit reader refuses any report it does not read exactly', () => {
  const swap = (from, to) => JUNIT.replace(from, to);
  const refused = [
    ['a document type', `<!DOCTYPE testsuites [<!ENTITY x "y">]>\n${JUNIT.replace(/^<\?xml[^>]*>\n/, '')}`],
    ['an unknown element', swap('<system-out>printed</system-out>', '<flaky-failure/>')],
    ['a testcase outside a suite', '<testsuites><testcase name="a"/></testsuites>'],
    ['a mismatched closing tag', swap('</testsuite>\n</testsuites>', '</testsuites>\n</testsuite>')],
    ['an unclosed element', JUNIT.replace('</testsuites>', '')],
    ['a tests count that does not match', swap('tests="3"', 'tests="4"')],
    ['a failures count that does not match', swap('failures="1"', 'failures="0"')],
    ['an errors count that does not match', swap('errors="1"', 'errors="2"')],
    ['a skipped count that does not match', swap('skipped="1"', 'skipped="0"')],
    ['a count with a leading zero', swap('tests="3"', 'tests="03"')],
    ['a negative count', swap('failures="1"', 'failures="-1"')],
    ['an unknown entity', swap('&amp; more', '&nbsp; more')],
    ['a bare ampersand in a name', swap('name="test_ok"', 'name="a & b"')],
    ['an attribute given twice', swap('name="test_ok"', 'name="test_ok" name="other"')],
    ['two root elements', `${JUNIT}<testsuites/>\n`],
    ['text outside the root', `${JUNIT}trailing\n`],
    ['text inside a suite', swap('    <properties>', '    stray text\n    <properties>')],
    ['a testcase with no name', swap('name="test_ok" ', '')],
    ['a testcase both skipped and failed', swap('<skipped type', '<failure/><skipped type')],
    ['a testcase that failed twice', swap('<failure message', '<failure/><failure message')],
    ['an upper-case element', swap('<testcase classname="tests.test_a" name="test_ok"', '<TestCase classname="tests.test_a" name="test_ok"')],
    ['a processing instruction later on', swap('<properties>', '<?php x ?><properties>')],
    ['an unterminated comment', `${JUNIT}<!-- open\n`],
    ['an unterminated CDATA', swap(']]></error>', '</error>')],
    ['no root at all', '<?xml version="1.0"?>\n'],
    ['empty text', ''],
  ].map(([id, text]) => ({ id, text }));
  // CRLF and a lone CR are XML whitespace, a byte-order mark may open the file, and tabs indent.
  hostile.expectDefaultDeny(assert, (text) => readJunit(text) !== null, [...hostile.variants(JUNIT), ...refused], { allow: ['crlf', 'cr', 'bom', 'tabs'] });
  assert.equal(readJunit(null), null);
  assert.notEqual(readJunit(JUNIT.replace('<testsuites', '<!-- written by pytest -->\n<testsuites')), null, 'a comment is allowed');
});

test('the regex count reader takes exactly one result line with plain counts', () => {
  const read = (texts) => readRegexCount(texts, REGEX);
  assert.deepEqual(read(['noise\nResult: tests=5 failures=1 skipped=2\n', '']), { tests: 5, passed: 2, failed: 1, skipped: 2, skippedTests: [] });
  assert.deepEqual(read(['', 'Result: tests=1 failures=0 skipped=0\r\n']), { tests: 1, passed: 1, failed: 0, skipped: 0, skippedTests: [] }, 'on either stream, CRLF line ends');
  assert.deepEqual(readRegexCount(['3 passed\n'], '^(?<tests>\\d+) passed(?<failures>)$'), null, 'an empty count is not a number');
  assert.deepEqual(readRegexCount(['ran 3, 0 failed\n'], '^ran (?<tests>\\d+), (?<failures>\\d+) failed$'), { tests: 3, passed: 3, failed: 0, skipped: 0, skippedTests: [] }, 'skipped is optional');
  const refused = [
    ['no result line', ['nothing here\n']],
    ['a result line on both streams', ['Result: tests=1 failures=0 skipped=0\n', 'Result: tests=1 failures=0 skipped=0\n']],
    ['a result line twice', ['Result: tests=1 failures=0 skipped=0\nResult: tests=1 failures=0 skipped=0\n']],
    ['a count with a leading zero', ['Result: tests=01 failures=0 skipped=0\n']],
    ['more failures than tests', ['Result: tests=1 failures=2 skipped=0\n']],
    ['more skipped than tests left', ['Result: tests=2 failures=1 skipped=2\n']],
  ];
  for (const [name, texts] of refused) assert.equal(read(texts), null, name);
});
