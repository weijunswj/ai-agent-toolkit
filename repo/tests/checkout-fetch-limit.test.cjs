'use strict';

// A fetch that GitHub leaves without an answer: every checkout step of a workflow carries Git's own limit
// (toolkit-tests-workflow.cjs FETCH_LIMIT), so Git ends that fetch and actions/checkout tries again inside
// the job's time. Without the limit, required checks went red after five silent minutes with nothing wrong
// in the change. And the jobs that fetch one commit only start no program, so they read no Git history.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { FETCH_LIMIT } = require('../scripts/toolkit-tests-workflow.cjs');
const { runProbes } = require('./support/probe-runner.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
const yamlIn = dir => fs.readdirSync(path.join(ROOT, ...dir.split('/'))).filter(name => name.endsWith('.yml')).map(name => `${dir}/${name}`);
// The programme sweep's copies come from a render of their own. No check waits for them, they fetch one
// commit, and the next sweep does what a stopped one did not.
const WITHOUT = new Set(['.github/workflows/toolkit-programme-sweep.yml', '.github/workflows/toolkit-programme-sweep-gate.yml']);
const WORKFLOWS = ['.github/workflows', 'repo/contracts/ci', 'skills/secure-ci-cd/templates/github-actions'].flatMap(yamlIn).filter(file => !WITHOUT.has(file));

// What actions/checkout does with a fetch that ends with an error (its src/retry-helper.ts at the pinned
// commit): three tries, with a wait of 10 to 20 seconds before each new one. It hands Git its own environment.
const TRIES = 3, LONGEST_WAIT = 20;
// What the job still has to do after the slowest checkout that succeeds: Node and its own command.
const REST_OF_JOB = 60;

// Each checkout step of a workflow: { step, minutes }, the lines of the step and its job's time limit
// (GitHub's own, 360 minutes, where the job names none).
function checkouts(text) {
  const jobs = text.slice(text.indexOf('\njobs:\n')).split(/\n(?= {2}[A-Za-z0-9_-]+:\n)/).slice(1);
  return jobs.flatMap(job => job.split(/\n(?= {6}- )/).filter(step => /^ {6,8}(?:- )?uses: *["']?actions\/checkout\b/m.test(step))
    .map(step => ({ step: step.trimEnd(), minutes: Number(/^ {4}timeout-minutes: (\d+)$/m.exec(job)?.[1] ?? 360) })));
}
const LIMIT = FETCH_LIMIT.join('\n');
const limitOf = step => Object.fromEntries([...step.matchAll(/^ {10}(GIT_HTTP_LOW_SPEED_[A-Z]+): (\d+)$/gm)].map(([, name, value]) => [name, value]));

test('red-first: every checkout step ends a fetch that stands still, with time left to try again', () => {
  let found = 0;
  for (const file of WORKFLOWS) {
    const text = read(file);
    const steps = checkouts(text);
    assert.equal(steps.length, (text.match(/^[^#\n]*\bactions\/checkout\b/gm) || []).length, `${file}: every checkout is read`);
    for (const { step, minutes } of steps) {
      found += 1;
      assert.ok(step.includes(`\n${LIMIT}`), `${file}: a checkout step without the limit:\n${step}`);
      const seconds = TRIES * Number(limitOf(step).GIT_HTTP_LOW_SPEED_TIME) + (TRIES - 1) * LONGEST_WAIT;
      assert.ok(seconds + REST_OF_JOB <= minutes * 60, `${file}: ${TRIES} tries take ${seconds} s of a job of ${minutes} minutes`);
    }
  }
  assert.ok(found >= 20, `${found} checkout steps read`);
});

// Git against a server on this computer. It accepts the first connection and says nothing, as GitHub did;
// from the second try on it serves the repository. The program prints how each try ended.
const STALL = `
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const [served, clone] = process.argv.slice(1);
let tries = 0;
const server = http.createServer((request, response) => {
  if (tries === 1) return;
  const file = path.join(served, decodeURIComponent(new URL(request.url, 'http://x').pathname));
  fs.readFile(file, (error, bytes) => { response.writeHead(error ? 404 : 200); response.end(error ? '' : bytes); });
});
const fetch = url => new Promise(done => {
  tries += 1;
  const child = spawn('git', ['-c', 'protocol.version=2', 'fetch', '--no-tags', url, '+refs/heads/main:refs/remotes/origin/main'], { cwd: clone, windowsHide: true });
  let said = '';
  child.stderr.on('data', part => { said += part; });
  child.on('close', status => done({ status, said }));
});
server.listen(0, '127.0.0.1', async () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/served.git';
  const ends = [await fetch(url), await fetch(url)];
  process.stdout.write(JSON.stringify(ends));
  process.exit(0);
});
`;

test('red-first: a fetch that gets no answer ends by itself with an error, and the next try brings the commit', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-stall-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const work = path.join(base, 'work'), served = path.join(base, 'served.git'), clone = path.join(base, 'clone');
  const [{ step }] = checkouts(read('repo/contracts/ci/toolkit-tests.yml'));
  // The names and the speed are the workflow's own; only the 60 seconds are shortened.
  const env = { ...process.env, ...limitOf(step), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(base, 'no-config'), GIT_TERMINAL_PROMPT: '0', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  if (env.GIT_HTTP_LOW_SPEED_TIME) env.GIT_HTTP_LOW_SPEED_TIME = '2';
  const git = (...args) => ({ file: 'git', args, cwd: base, env });
  const ran = runProbes([
    git('init', '--quiet', '-b', 'main', work),
    git('-C', work, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'first'),
    git('clone', '--quiet', '--bare', work, served),
    git('-C', served, 'update-server-info'),
    git('init', '--quiet', clone),
    { file: process.execPath, args: ['-e', STALL, base, clone], cwd: base, env },
    git('-C', clone, 'rev-parse', 'refs/remotes/origin/main'),
    git('-C', work, 'rev-parse', 'HEAD'),
  ], { timeoutMs: 120000, maxPrograms: 20 });
  const [fetched, brought, head] = ran.slice(-3);
  assert.equal(fetched.stopped, null, 'the fetch never ended by itself');
  for (const [index, { status, stderr }] of ran.entries()) assert.equal(status, 0, `step ${index + 1}: ${stderr}`);
  const [stalled, again] = JSON.parse(fetched.stdout);
  assert.notEqual(stalled.status, 0);
  assert.match(stalled.said, /Less than 1000 bytes\/sec transferred the last 2 seconds/);
  assert.equal(again.status, 0, again.said);
  assert.match(head.stdout, /^[0-9a-f]{40}\n$/);
  assert.equal(brought.stdout, head.stdout);
});

// Loaded before a job's command: any program it starts ends it, so a pass proves that it read no Git.
const NO_PROGRAMS = `
const programs = require('node:child_process');
for (const name of ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']) programs[name] = (file) => { process.stderr.write('STARTED ' + file); process.exit(97); };
`;

test('the jobs that fetch one commit start no program, so their answer needs no history', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'one-commit-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const preload = path.join(base, 'no-programs.cjs');
  fs.writeFileSync(preload, NO_PROGRAMS);
  const ask = (command, env) => ({ file: process.execPath, args: ['--require', preload, ...command.replace(/^node /, '').split(' ')], cwd: ROOT,
    env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'someone/app', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '7', GITHUB_OUTPUT: '', GH_TOKEN: 'x', GITHUB_API_URL: 'http://127.0.0.1:1', ...env } });
  const event = (name, value) => { const file = path.join(base, `${name}.json`); fs.writeFileSync(file, JSON.stringify(value)); return { GITHUB_EVENT_NAME: value.pull_request ? 'pull_request' : 'push', GITHUB_EVENT_PATH: file }; };
  const pull = action => ({ action, changes: {}, pull_request: { head: { sha: 'b'.repeat(40), repo: { full_name: 'someone/app' } } } });
  const EVENTS = [
    ['a new commit on a pull request', event('new', pull('synchronize')), /runs in full: a pull request synchronize event always runs in full/],
    ['a merge train opened, or its run started again', event('train', pull('opened')), /runs in full: a pull request opened event always runs in full/],
    ['a push to main', event('push', { after: 'a'.repeat(40) }), /runs in full: a push event always runs in full/],
    // The one kind that may be light asks GitHub for earlier runs, and runs in full when GitHub does not answer.
    ['an edit of the text', event('edit', pull('edited')), /runs in full: could not read earlier runs/],
  ];
  const oneCommit = ['repo/contracts/ci/toolkit-tests.yml', '.github/workflows/toolkit-tests.yml', '.github/workflows/validate.yml'].flatMap(file => read(file).split(/\n(?= {2}[A-Za-z0-9_-]+:\n)/)
    .filter(job => job.includes('\n          fetch-depth: 1\n')).map(job => [file, /^ {2}([a-z-]+):/.exec(job)[1], [...job.matchAll(/^ {8}run: (.+)$/gm)].map(match => match[1])]));
  assert.deepEqual(oneCommit.map(([file, job]) => `${path.posix.basename(file)} ${job}`), ['toolkit-tests.yml route', 'toolkit-tests.yml tests', 'toolkit-tests.yml route', 'toolkit-tests.yml tests', 'validate.yml route', 'validate.yml validate']);
  const commands = new Set(oneCommit.flatMap(([, , [command, ...more]]) => { assert.deepEqual(more, [], 'one command'); return command; }));
  assert.equal(commands.size, 4);
  const passed = { TEST_LEGS: JSON.stringify(Object.fromEntries(['gate', 'issue-closure', 'tests-gate'].map(job => [job, { result: 'success' }]))) };
  const asked = [...commands].flatMap(command => (command.includes('ci-validate-route.cjs route ')
    ? EVENTS.map(([label, env, says]) => ({ label: `${command}, ${label}`, says, probe: ask(command, env) }))
    : [{ label: command, says: /^Every job the (?:tests|validate) job needs passed/, probe: ask(command, passed) }]));
  const ran = runProbes(asked.map(({ probe }) => probe), { timeoutMs: 120000, maxPrograms: 5 });
  for (const [index, { label, says }] of asked.entries()) {
    assert.equal(ran[index].status, 0, `${label}: ${ran[index].stderr}`);
    assert.match(ran[index].stdout, says, label);
  }
});
