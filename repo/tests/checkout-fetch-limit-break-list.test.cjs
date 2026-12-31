'use strict';

// Each place where a checkout of the test workflows is taken as right, or a required job says passed with one commit
// fetched, with inputs that must still be refused or end red. The plain cases are in checkout-fetch-limit.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const history = require('../scripts/ci-whole-history.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const testsWorkflow = require('../scripts/toolkit-tests-workflow.cjs');
const { runProbes } = require('./support/probe-runner.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
// The text of one job with `from` changed to `to`, the first time it is in that job.
const inJob = (text, job, from, to) => {
  const at = text.indexOf(`\n  ${job}:\n`), found = text.indexOf(from, at);
  assert.ok(at > 0 && found > at && !/\n {2}[a-z-]+:\n/.test(text.slice(at + 1, found)), `${job}: ${from}`);
  return text.slice(0, found) + to + text.slice(found + from.length);
};
const [WHOLE, ONE] = [0, 1].map(depth => `          fetch-depth: ${depth}\n`);
// The template's line for the jobs that run a repository's tests: the test config says how much they fetch.
const CHOICE = '#toolkit-tests:history\n';
const COMMAND = /( {8}run: node [^\n]+\n)/;
const SECOND = '      - uses: actions/checkout@v7\n';

const TEMPLATE = read(testsWorkflow.TEMPLATE_REL), CONFIG = JSON.parse(read('.github/toolkit-tests.json'));
for (const [input, change] of [
  ['one commit for a job that runs tests', text => inJob(text, 'tests-linux', CHOICE, ONE)],
  ['a second checkout without the limit behind the right one', text => inJob(text, 'route', '      - name: Set up Node\n', `      - uses: ${/uses: (actions\/checkout@.+)$/m.exec(text)[1]}\n\n      - name: Set up Node\n`)],
  ['one commit for the second job that runs tests, the first right', text => inJob(text, 'tests-windows', CHOICE, ONE)],
  ['the whole history for the job that judges the legs, the others right', text => inJob(text, 'tests-gate', ONE, WHOLE)],
  ['two commits for that job, which is neither', text => inJob(text, 'tests-gate', ONE, ONE.replace('1', '2'))],
  ['no depth for that job', text => inJob(text, 'tests-gate', ONE, '')],
  ['no job that can be read', text => text.replace('\njobs:\n', '\nwork:\n')],
]) {
  test(`the render for another repository takes a checkout as right | ${input}: refused`, () => {
    const text = change(TEMPLATE);
    assert.notEqual(text, TEMPLATE);
    assert.throws(() => testsWorkflow.renderBody(text, CONFIG, 'a'.repeat(40)), /checkout steps changed shape|the template has 1 history placeholder line/);
  });
}

// Every way to write a job's name that is not the plain one, on the first, a middle and the last job.
const written = [['with a comment', name => `${name}: # new`], ['in quotes', name => `"${name}":`], ['in single quotes', name => `'${name}':`], ['with a space before the colon', name => `${name} :`],
  ['with a space behind the colon', name => `${name}: `], ['with a dot', name => `${name}.one:`], ['with a mark for later use', name => `${name}: &job`], ['as a question', name => `? ${name}\n  :`]];
for (const job of ['route', 'tests-windows', 'tests']) for (const [how, write] of written) {
  test(`the render for another repository reads every job | ${job} ${how}: refused`, () => {
    for (const change of [text => text, text => inJob(text, job, '      - name: Checkout\n', '      - name: Nothing\n').replace(/( {6}- name: Nothing\n) {8}uses: .*\n(?: {8}.*\n| {10}.*\n)*/, '$1        run: node repo/scripts/run-tests.cjs --plan\n')]) {
      const text = change(TEMPLATE).replace(`\n  ${job}:\n`, () => `\n  ${write(job)}\n`);
      assert.notEqual(text, change(TEMPLATE));
      assert.throws(() => testsWorkflow.renderBody(text, CONFIG, 'a'.repeat(40)), /checkout steps changed shape/);
    }
  });
}
test('the render for another repository reads every job | a new first job with a comment behind its name and no checkout: refused', () => {
  const text = TEMPLATE.replace('\njobs:\n', '\njobs:\n  early: # new\n    runs-on: ubuntu-latest\n    steps:\n      - run: node repo/scripts/run-tests.cjs --plan\n\n');
  assert.throws(() => testsWorkflow.renderBody(text, CONFIG, 'a'.repeat(40)), /checkout steps changed shape/);
});
test('the render for another repository reads every job | comments and empty lines between the jobs: rendered', () => {
  const plain = testsWorkflow.renderBody(TEMPLATE, CONFIG, 'a'.repeat(40));
  const text = TEMPLATE.replace('\njobs:\n', '\njobs:\n  # The first one.\n\n').replace('\n  tests:\n', '\n# The last one.\n  # It is required.\n  tests:\n');
  assert.equal(testsWorkflow.renderBody(text, CONFIG, 'a'.repeat(40)).replace(/^ *# The (?:first|last) one\.\n\n?|^ {2}# It is required\.\n/gm, ''), plain);
});

const VALIDATE = read('.github/workflows/validate.yml');
for (const [input, change] of [
  ['one commit for the job that compares commits', text => inJob(text, 'gate', WHOLE, ONE)],
  ['the whole history for the job that runs tests with the clock ahead', text => inJob(text, 'tests-clock-ahead', ONE, WHOLE)],
  ['the time of the job that compares commits as short as before', text => inJob(text, 'gate', 'timeout-minutes: 130', 'timeout-minutes: 15')],
  ['the whole history for the second hook pack, the first right', text => inJob(text, 'hook-pack-windows', ONE, WHOLE)],
  ['a hook pack run against an older commit, which one commit does not hold', text => inJob(text, 'hook-pack', '--budget-seconds 360', '--budget-seconds 360 --against HEAD~1')],
  ['a command that reads history behind the hook pack', text => inJob(text, 'hook-pack', '--budget-seconds 360\n', '--budget-seconds 360\n\n      - name: Past\n        run: git log -2\n')],
  ['a command that reads history behind the one that does not', text => { const at = text.indexOf('\n  route:\n'); return text.slice(0, at) + text.slice(at).replace(COMMAND, '$1\n      - name: Past\n        run: git log -2\n'); }],
  ['a second checkout without the limit in the required job', text => `${text}\n${SECOND}`],
  ['a limit that a fetch which stands still never meets', text => inJob(text, 'validate', '_SPEED_LIMIT: 1000\n', '_SPEED_LIMIT: 0\n')],
]) {
  test(`the check of the validate workflow takes a checkout as right | ${input}: refused`, () => {
    const text = change(VALIDATE);
    assert.notEqual(text, VALIDATE);
    assert.deepEqual(shards.workflowErrors(VALIDATE), []);
    assert.notDeepEqual(shards.workflowErrors(text), []);
  });
}

// The gate says that every job which downloads the whole history has the time for it. Each job here has too little, or a
// time nobody can read, beside one that is right.
const RIGHT = "  right:\n    timeout-minutes: 130\n    steps:\n      - uses: actions/checkout@v7\n        with:\n          fetch-depth: 0\n";
const reads = (limit, depth = 'fetch-depth: 0', onStep = '') => `  reads:\n${limit}    steps:\n      - uses: actions/checkout@v7\n${onStep}        with:\n          ${depth}\n`;
for (const [input, job] of [
  ['too few minutes', reads('    timeout-minutes: 20\n')],
  ['the depth in quotes', reads('    timeout-minutes: 20\n', 'fetch-depth: "0"')],
  ['a comment behind the depth', reads('    timeout-minutes: 20\n', 'fetch-depth: 0 # all of it')],
  ['a short limit on the step that fetches', reads('    timeout-minutes: 130\n', undefined, '        timeout-minutes: 12\n')],
  ['a limit with a comment behind it, which is not read', reads('    timeout-minutes: 130 # or more\n')],
  ['a limit that an input gives', reads('    timeout-minutes: ${{ inputs.minutes }}\n')],
]) test(`the gate says every job has the time for the whole history | ${input}: named, first and second`, () => {
  for (const jobs of [job + RIGHT, RIGHT + job]) {
    const errors = history.timeErrors(history.wholeHistoryJobs(`on: push\njobs:\n${jobs}`).map(found => ({ file: 'x.yml', ...found })), 55000000);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^x\.yml reads: /);
  }
});

test('a required job with one commit says every job passed | not where one failed, was cancelled, is missing or cannot be read', () => {
  const legs = changed => JSON.stringify({ route: { result: 'success' }, gate: { result: 'success' }, 'issue-closure': { result: 'success' }, 'compare-checks': { result: 'success' }, 'tests-gate': { result: 'success' }, ...changed });
  const ROWS = [
    ['validate', 'the gate failed', legs({ gate: { result: 'failure' } })],
    ['validate', 'one passed, a second one was cancelled', legs({ 'issue-closure': { result: 'cancelled' } })],
    ['tests', 'the job it needs is not among them', legs({ 'tests-gate': undefined })],
    ['tests', 'the results cannot be read', '{"tests-gate"'],
  ];
  const probes = [...ROWS, ...['validate', 'tests'].map(set => [set, 'every job passed', legs({})])];
  const ran = runProbes(probes.map(([set, , given]) => ({ file: process.execPath, args: ['repo/scripts/run-tests.cjs', '--verify-jobs', set], cwd: ROOT, env: { ...process.env, TEST_LEGS: given } })), { timeoutMs: 120000, maxPrograms: 5 });
  for (const [index, [set, input]] of ROWS.entries()) {
    assert.notEqual(ran[index].status, 0, `${set}: ${input}`);
    assert.doesNotMatch(ran[index].stdout, /passed/, `${set}: ${input}`);
  }
  for (const { status, stdout, stderr } of ran.slice(ROWS.length)) { assert.equal(status, 0, stderr); assert.match(stdout, /passed/); }
});

// Git against servers on this computer, one for each way to answer. Prints how git ended for each.
const SERVERS = `
const http = require('node:http'), { spawn } = require('node:child_process');
const LINE = '001e# service=git-upload-pack\\n0000', REFS = '003d' + 'a'.repeat(40) + ' refs/heads/main\\n0000';
const HEAD = { 'Content-Type': 'application/x-git-upload-pack-advertisement' };
const WAYS = {
  half: response => { response.writeHead(200, { ...HEAD, 'Content-Length': 100000 }); response.write(LINE); },
  drips: response => { response.writeHead(200, HEAD); setInterval(() => response.write('0'), 100); },
  cut: response => { response.writeHead(200, { ...HEAD, 'Content-Length': 100000 }); response.write(LINE, () => response.destroy()); },
  busy: response => { response.writeHead(503); response.end(); },
  slow: response => { response.writeHead(200, HEAD); response.write(LINE); setTimeout(() => response.end(REFS), 3000); },
};
const ask = way => new Promise(done => {
  const server = http.createServer((request, response) => WAYS[way](response)).listen(0, '127.0.0.1', () => {
    // The slow one keeps the workflow's own 60 seconds; a computer that is busy must not end it.
    const env = { ...process.env, ...(way === 'slow' ? {} : { GIT_HTTP_LOW_SPEED_TIME: '2' }) };
    const child = spawn('git', ['ls-remote', 'http://127.0.0.1:' + server.address().port + '/x.git'], { env, windowsHide: true });
    let out = '';
    child.stdout.on('data', part => { out += part; });
    child.on('close', status => done([way, status, out.trim()]));
  });
});
Promise.all(Object.keys(WAYS).map(ask)).then(ends => { process.stdout.write(JSON.stringify(ends)); process.exit(0); });
`;

test('the limit ends a fetch | each that brings too little ends with an error, and one that is only slow is not ended', () => {
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(ROOT, 'no-such-config'), GIT_TERMINAL_PROMPT: '0', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  for (const [, name, value] of TEMPLATE.matchAll(/^ {10}(GIT_HTTP_\w+): (\d+)$/gm)) env[name] = value;
  const [ran] = runProbes([{ file: process.execPath, args: ['-e', SERVERS], cwd: ROOT, env }], { timeoutMs: 120000, maxPrograms: 30 });
  assert.equal(ran.stopped, null, 'a fetch never ended by itself');
  const ends = Object.fromEntries(JSON.parse(ran.stdout).map(([way, status, out]) => [way, [status === 0, out]]));
  assert.deepEqual(ends, { half: [false, ''], drips: [false, ''], cut: [false, ''], busy: [false, ''], slow: [true, `${'a'.repeat(40)}\trefs/heads/main`] });
});
