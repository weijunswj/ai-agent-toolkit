'use strict';

// Checkouts when GitHub sends slowly, or nothing. Every checkout step carries Git's own limit (toolkit-tests-workflow.cjs
// FETCH_LIMIT), so Git ends a fetch that brings nothing and actions/checkout tries again inside the job's time. And a
// short job downloads no more than it reads, so a fetch that is only slow fits in it. Without them, required checks went
// red after five minutes with nothing wrong in the change.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { runProbes } = require('./support/probe-runner.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
// Not covered. The programme sweep's copies come from a render of their own: no check waits for them, they fetch one
// commit, and the next sweep does what a stopped one did not. The other two are examples that nothing here runs.
const WITHOUT = ['.github/workflows/toolkit-programme-sweep-gate.yml', '.github/workflows/toolkit-programme-sweep.yml',
  'skills/github-program-reconciler/templates/toolkit-programme-sweep-gate.yml', 'skills/github-program-reconciler/templates/toolkit-programme-sweep.yml',
  'skills/skill-product-review/templates/ci/generated-surface-check.template.yml', 'skills/skill-product-review/templates/ci/read-only-publication-validation.template.yml'];

// What actions/checkout does with a fetch that ends with an error (its src/retry-helper.ts at the pinned
// commit): three tries, with a wait of 10 to 20 seconds before each new one. It hands Git its own environment.
const TRIES = 3, LONGEST_WAIT = 20;
// What the job still has to do after the slowest checkout that succeeds: Node and its own command.
const REST_OF_JOB = 60;

// A job this short has no room for a slow fetch of the whole history: at the slowest speed seen, 70 KB a second, its
// 53 MB need 13 minutes, and the 12 MB of one commit need 3.
const SHORT = 10;
// Short jobs that do read the history: '<file> <job>': what they read from it. None does.
const READS_HISTORY = Object.freeze({});

const CHECKOUT = /\bactions\/checkout\b/gi;
const withoutComments = text => text.replace(/(^|[ \t])#.*$/gm, '$1');
const withCheckout = (files, textOf) => files.filter(file => withoutComments(textOf(file)).match(CHECKOUT));
const unquoted = value => value.trim().replace(/^(["'])(.*)\1$/, '$2');
// The minutes a job or a step may take: GitHub's own 360 where it names none, NaN where it is no plain number.
const minutesOf = (text, at) => {
  const said = new RegExp(`^${at}["']?timeout-minutes["']?\\s*:\\s*(.+)$`, 'im').exec(text)?.[1];
  return said === undefined ? 360 : /^\d+(?:\.\d+)?$/.test(unquoted(said)) ? Number(unquoted(said)) : NaN;
};
// Each job of a workflow, whichever way its name is written: { name, text, minutes, steps: its checkout steps }.
function jobsOf(text) {
  const jobs = (withoutComments(text).split(/^jobs:[ \t]*\n/m)[1] || '').split(/^(?= {2}\S)/m);
  return jobs.filter(job => /^ {2}\S/.test(job)).map(job => ({ name: unquoted(job.split('\n')[0].replace(/:\s*$/, '')), text: job, minutes: minutesOf(job, ' {4}'),
    steps: job.split(/^(?= {6}- )/m).filter(step => /^ {6}(?:- | {2})["']?uses["']?\s*:\s*["']?actions\/checkout\b/im.test(step)).map(step => step.trimEnd()) }));
}
const stepMinutes = (job, step) => Math.min(job.minutes, minutesOf(step, ' {6}(?:- | {2})'));
const LIMIT = /\n {8}env:\n {10}GIT_HTTP_LOW_SPEED_LIMIT: 1000\n {10}GIT_HTTP_LOW_SPEED_TIME: 60$/;
const limitOf = step => Object.fromEntries([...step.matchAll(/^ {10}(GIT_HTTP_LOW_SPEED_[A-Z]+): (\d+)$/gm)].map(([, name, value]) => [name, value]));

// A checkout that is written where no step of a job is read, so nothing else here sees it.
function unread(text) {
  const count = (withoutComments(text).match(CHECKOUT) || []).length - jobsOf(text).flatMap(job => job.steps).length;
  return count ? [`${count} not read`] : [];
}

// What is wrong with the checkouts of a workflow: one that is not read as a step, that has no limit, or whose tries do
// not fit in its job.
function wrongIn(text) {
  const steps = jobsOf(text).flatMap(job => job.steps.map(step => ({ step, minutes: stepMinutes(job, step) })));
  return [...unread(text), ...steps.flatMap(({ step, minutes }) => {
    if (!LIMIT.test(step)) return ['no limit'];
    const seconds = TRIES * Number(limitOf(step).GIT_HTTP_LOW_SPEED_TIME) + (TRIES - 1) * LONGEST_WAIT + REST_OF_JOB;
    return seconds <= minutes * 60 ? [] : [`${seconds} s in a job of ${minutes} minutes`];
  })];
}

// Why a checkout step brings more than one commit, or null. Its inputs are read only as a plain block of names and values.
function moreThanOne(step) {
  if (!/["']?\bwith["']?\s*:/i.test(step)) return null;
  const block = /^ {6}(?:- | {2})with:[ \t]*\n((?: {10}.*(?:\n|$)|[ \t]*\n)+)/im.exec(step)?.[1];
  const lines = (block || '').split('\n').filter(line => /^ {10}\S/.test(line)).map(line => /^ {10}["']?([\w-]+)["']?\s*:(.*)$/.exec(line));
  if (!lines.length || lines.includes(null)) return 'its inputs are not read';
  const inputs = Object.fromEntries(lines.map(([, name, value]) => [name.toLowerCase(), unquoted(value)]));
  if ((inputs['fetch-depth'] ?? '1') !== '1') return `fetch-depth ${inputs['fetch-depth'] || 'not read'}`;
  return ['fetch-tags', 'submodules', 'lfs'].find(name => (inputs[name] ?? 'false') !== 'false') || null;
}
const DOWNLOAD = /\bgit\b[^\n]*\s(?:fetch|clone|pull|submodule|lfs|remote\s+update)\b|\bgh\s+repo\s+clone\b/i;
// The jobs of a workflow that may take `upTo` minutes and download more than the commit they run: ['<job>: why']. A
// time that is not read counts as short.
function moreThanRead(text, upTo = SHORT) {
  return [...unread(text), ...jobsOf(text).flatMap(job => {
    const short = minutes => !(minutes > upTo);
    const why = job.steps.filter(step => short(stepMinutes(job, step))).map(moreThanOne).filter(Boolean);
    if (short(job.minutes) && /^ {4}["']?steps["']?\s*:\s*\*|^ {6}- \*/m.test(job.text)) why.push('steps written elsewhere');
    if (short(job.minutes) && DOWNLOAD.test(job.text.replace(/\\\n\s*/g, ' ').replace(/^ {6}(?:- | {2})name:.*$/gm, ''))) why.push('a download in a command');
    return why.map(what => `${job.name}: ${what}`);
  })];
}

function trackedWorkflows() {
  const listed = spawnSync('git', ['ls-files', '-z', '--', '*.yml', '*.yaml'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  const files = withCheckout(listed.stdout.split('\0').filter(Boolean), read);
  assert.ok(files.includes('.github/workflows/validate.yml') && files.includes('.github/workflows/toolkit-tests.yml'));
  return files;
}

test('red-first: every checkout step ends a fetch that stands still, with time left to try again', () => {
  const files = trackedWorkflows();
  assert.deepEqual(WITHOUT.filter(file => !files.includes(file)), [], 'each file left out is there');
  assert.deepEqual(files.filter(file => !WITHOUT.includes(file)).flatMap(file => wrongIn(read(file)).map(what => `${file}: ${what}`)), []);
});

test('red-first: a job of 10 minutes or less downloads no more than it reads', () => {
  const found = trackedWorkflows().flatMap(file => moreThanRead(read(file)).map(what => `${file} ${what}`));
  assert.deepEqual(found.filter(what => !READS_HISTORY[what.split(': ')[0]]), []);
  assert.deepEqual(Object.keys(READS_HISTORY).filter(job => !found.some(what => what.startsWith(`${job}: `))), [], 'each job named there is one');
});

// Every job, however long it may take, whose workflow downloads more than the commit it runs, and what it reads from
// that. All others fetch one commit: 12 MB and not 54, so the time they have left does not shrink as the history grows. A
// new job goes here only when a command of it reads an older commit. Only the workflow files are read here: a
// download inside a script they start is not seen. `refresh` in toolkit-shard-timings.yml has one today: it checks out
// one commit, and its script then fetches main, with all its history once main has moved.
const WHOLE_HISTORY = Object.freeze({
  'personal-data-guard.yml personal-data: fetch-depth 0': 'every commit of a pull request or a push, with its files',
  'personal-data-push.yml personal-data-push: fetch-depth 0': 'every new commit of a branch, with its files',
  'personal-data-sweep.yml sweep: fetch-depth 0': 'every commit message; of the files, only those of the commit it runs',
  'source-watch-pr.yml notify: fetch-depth 0': 'main and the review branch it adds a commit to',
  'source-watch-pr.yml notify: a download in a command': 'main as it is at that moment',
  'toolkit-rebump.yml rebump: fetch-depth 0': 'nothing today: each pull request is prepared in a clone of its own, which its script makes',
  'toolkit-tests.yml tests-linux: fetch-depth 0': 'what the tests of a repository ask for; here old commits, by name and by path',
  'toolkit-tests.yml tests-windows: fetch-depth 0': 'the same tests',
  'validate.yml tests-clock-ahead: fetch-depth 0': 'the same tests, those that pin a date',
  'validate.yml gate: fetch-depth 0': 'the base of the change, the commits since, and main before the base, for the commit that brought the growth limit',
});

test('red-first: a job of any length that downloads more than the commit it runs is one that is known to read it', () => {
  const found = trackedWorkflows().filter(file => !WITHOUT.includes(file)).flatMap(file => moreThanRead(read(file), Infinity).map(what => `${path.posix.basename(file)} ${what}`));
  assert.deepEqual([...new Set(found)].sort(), Object.keys(WHOLE_HISTORY).sort());
});

const VALIDATE = read('.github/workflows/validate.yml');
for (const [input, text, right] of [
  ['a second checkout behind the right one', `${VALIDATE}\n      - uses: actions/checkout@v7\n`, ['no limit']],
  ['the limit on the step after the checkout', VALIDATE.replace(/(\n {8}env:\n {10}GIT_HTTP_LOW_SPEED_LIMIT: 1000\n {10}GIT_HTTP_LOW_SPEED_TIME: 60)(\n\n[\s\S]*? {10}node-version: 22)/, '$2$1'), ['no limit']],
  ['a job too short for three tries', VALIDATE.replace('    timeout-minutes: 5\n', '    timeout-minutes: 4\n'), ['280 s in a job of 4 minutes']],
  ['a composite action, whose steps are written elsewhere', 'runs:\n  using: composite\n  steps:\n    - uses: actions/checkout@v7\n', ['1 not read']],
  ['the action in capitals', `${VALIDATE}\n      - uses: Actions/Checkout@v7\n`, ['no limit']],
  ['the key and the action in capitals', `${VALIDATE}\n      - USES: ACTIONS/CHECKOUT@v7\n`, ['no limit']],
  ['a time limit that is no plain number', VALIDATE.replace('    timeout-minutes: 5\n', '    timeout-minutes: ${{ inputs.minutes }}\n'), ['280 s in a job of NaN minutes']],
  ['a time limit on the step itself', VALIDATE.replace('      - name: Checkout\n', '      - name: Checkout\n        timeout-minutes: 2\n'), ['280 s in a job of 2 minutes']],
]) {
  test(`a checkout step is taken as limited | ${input}: named`, () => {
    assert.notEqual(text, VALIDATE);
    assert.deepEqual(wrongIn(text), right);
  });
}

test('a file that names the action in capitals only is opened too', () => {
  const texts = { a: 'x: Actions/Checkout@v7', b: 'uses: actions/checkout-more', c: '# actions/checkout\n', d: 'uses: "actions/checkout@v7"' };
  assert.deepEqual(withCheckout(Object.keys(texts), file => texts[file]), ['a', 'b', 'd']);
});

// A short job with one part changed: what the rule for short jobs says of it.
const SHORT_JOB = `on: push
jobs:
  quick:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Checkout
        uses: actions/checkout@v7
        with:
          fetch-depth: 1
          persist-credentials: false
      - run: node check.cjs
`;
const [DEPTH, MINUTES] = ['          fetch-depth: 1\n', '    timeout-minutes: 5\n'];
const WITH = SHORT_JOB.slice(SHORT_JOB.indexOf('        with:\n'), SHORT_JOB.indexOf('      - run:'));
const whole = text => text.replace(DEPTH, '          fetch-depth: 0\n');
for (const [input, text, right] of [
  ['one commit', SHORT_JOB, []],
  ['no depth named, which is one commit', SHORT_JOB.replace(DEPTH, ''), []],
  ['no inputs at all', SHORT_JOB.replace(WITH, ''), []],
  ['one commit in quotes, with a comment', SHORT_JOB.replace(DEPTH, '          fetch-depth: "1" # only this one\n'), []],
  ['the whole history in a comment only', SHORT_JOB.replace(DEPTH, '          # fetch-depth: 0\n'), []],
  ['some folders only, a list over some lines', SHORT_JOB.replace(DEPTH, '          sparse-checkout: |\n            repo\n            skills\n'), []],
  ['the whole history in a job of 11 minutes', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: 11\n'), []],
  ['the whole history in a job with no time limit, which is 360 minutes', whole(SHORT_JOB).replace(MINUTES, ''), []],
  ['the whole history', whole(SHORT_JOB), ['quick: fetch-depth 0']],
  ['the whole history in a job of 10 minutes', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: 10\n'), ['quick: fetch-depth 0']],
  ['the time limit in quotes', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: "5"\n'), ['quick: fetch-depth 0']],
  ['the time limit with a comment', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: 5 # was 15\n'), ['quick: fetch-depth 0']],
  ['the time limit as a fraction', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: 9.5\n'), ['quick: fetch-depth 0']],
  ['the time limit on the next line', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes:\n      5\n'), ['quick: fetch-depth 0']],
  ['the time limit in capitals', whole(SHORT_JOB).replace(MINUTES, '    Timeout-Minutes: 5\n'), ['quick: fetch-depth 0']],
  ['a time limit that is no plain number', whole(SHORT_JOB).replace(MINUTES, '    timeout-minutes: ${{ inputs.minutes || 65 }}\n'), ['quick: fetch-depth 0']],
  ['the time limit on the step only', whole(SHORT_JOB).replace(MINUTES, '').replace('        uses:', '        timeout-minutes: 3\n        uses:'), ['quick: fetch-depth 0']],
  ['the time limit behind the steps', `${whole(SHORT_JOB).replace(MINUTES, '')}${MINUTES}`, ['quick: fetch-depth 0']],
  ['the depth in capitals', whole(SHORT_JOB).replace('fetch-depth', 'Fetch-Depth'), ['quick: fetch-depth 0']],
  ['a depth that is no plain number', SHORT_JOB.replace(DEPTH, '          fetch-depth: ${{ inputs.depth }}\n'), ['quick: fetch-depth ${{ inputs.depth }}']],
  ['the depth on the next line', SHORT_JOB.replace(DEPTH, '          fetch-depth:\n            0\n'), ['quick: fetch-depth not read']],
  ['the inputs on one line', SHORT_JOB.replace(WITH, '        with: { fetch-depth: 0 }\n'), ['quick: its inputs are not read']],
  ['the inputs from another step', SHORT_JOB.replace(WITH, '        with: *inputs\n'), ['quick: its inputs are not read']],
  ['a part of the inputs from another step', SHORT_JOB.replace(DEPTH, '          <<: *inputs\n'), ['quick: its inputs are not read']],
  ['every tag', SHORT_JOB.replace(DEPTH, `${DEPTH}          fetch-tags: true\n`), ['quick: fetch-tags']],
  ['the repositories inside it', SHORT_JOB.replace(DEPTH, `${DEPTH}          submodules: recursive\n`), ['quick: submodules']],
  ['a second checkout with the whole history', SHORT_JOB.replace('      - run:', '      - uses: Actions/Checkout@v7\n        with:\n          fetch-depth: 0\n      - run:'), ['quick: fetch-depth 0']],
  ['a fetch in a command', SHORT_JOB.replace('node check.cjs', '|\n          set -e\n          git -C . fetch --unshallow origin'), ['quick: a download in a command']],
  ['a fetch in a command over two lines', SHORT_JOB.replace('node check.cjs', '|\n          git \\\n            fetch origin main'), ['quick: a download in a command']],
  ['a step that only names a fetch', SHORT_JOB.replace('- run:', '- name: See what git did after the fetch\n        run:'), []],
  ['the steps of another job', whole(SHORT_JOB).replace(MINUTES, '').replace('steps:', 'steps: &steps') + '  late:\n    timeout-minutes: 5\n    steps: *steps\n', ['late: steps written elsewhere']],
  ['one step of another job', SHORT_JOB.replace('      - run:', '      - *checkout\n      - run:'), ['quick: steps written elsewhere']],
  ['the list of jobs written in another way', whole(SHORT_JOB).replace('jobs:', '"jobs":'), ['1 not read']],
  ['a step on one line', SHORT_JOB.replace('      - run:', '      - { uses: actions/checkout@v7, with: { fetch-depth: 0 } }\n      - run:'), ['1 not read']],
  ['steps with less space before them', whole(SHORT_JOB).replace(/^ {2}( {4}(?:- | {2}).*)$/gm, '$1'), ['1 not read']],
  ['another repository in a command', SHORT_JOB.replace('node check.cjs', 'gh repo clone example/other'), ['quick: a download in a command']],
  ['a job whose name has quotes and a comment, behind a long one', `${SHORT_JOB.replace(MINUTES, '    timeout-minutes: 30\n')}${whole(SHORT_JOB).slice(SHORT_JOB.indexOf('  quick:')).replace('quick:', '"late one": # the last')}`, ['late one: fetch-depth 0']],
]) {
  test(`a short job downloads no more than it reads | ${input}: ${right.length ? 'named' : 'let through'}`, () => assert.deepEqual(moreThanRead(text), right));
}

// Jobs with an hour, or with GitHub's own 360 minutes: what the rule for jobs of any length says.
const LONG_JOB = SHORT_JOB.replace(MINUTES, '    timeout-minutes: 60\n');
for (const [input, text, right] of [
  ['one commit', LONG_JOB, []],
  ['the whole history', whole(LONG_JOB), ['quick: fetch-depth 0']],
  ['the whole history and no time limit', whole(SHORT_JOB).replace(MINUTES, ''), ['quick: fetch-depth 0']],
  ['the whole history and a download in a command', whole(LONG_JOB).replace('node check.cjs', 'git fetch origin main'), ['quick: fetch-depth 0', 'quick: a download in a command']],
  ['one commit, and the rest in a command', LONG_JOB.replace('node check.cjs', 'git fetch --unshallow origin'), ['quick: a download in a command']],
  ['a second job behind the right one', `${LONG_JOB}${whole(LONG_JOB).slice(LONG_JOB.indexOf('  quick:')).replace('quick:', 'late:')}`, ['late: fetch-depth 0']],
  ['the steps of another job', `${LONG_JOB.replace('steps:', 'steps: &steps')}  late:\n    timeout-minutes: 60\n    steps: *steps\n`, ['late: steps written elsewhere']],
  ['inputs that are not read', LONG_JOB.replace(WITH, '        with: *inputs\n'), ['quick: its inputs are not read']],
]) {
  test(`a job of any length downloads more than the commit it runs | ${input}: ${right.length ? 'named' : 'let through'}`, () => assert.deepEqual(moreThanRead(text, Infinity), right));
}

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
  const [step] = jobsOf(read('repo/contracts/ci/toolkit-tests.yml'))[0].steps;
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

// The commands of a job, and whether each runs for a pull request only.
const commandsOf = job => job.text.split(/^(?= {6}- )/m).map(step => [step, /^ {6}(?:- | {2})run: (.+)$/m.exec(step)?.[1]]).filter(([, command]) => command)
  .map(([step, command]) => ({ command, pullOnly: step.includes("\n        if: ${{ github.event_name == 'pull_request' }}\n") }));

// Loaded before a job's command: any program it starts ends it, so a pass proves that it read no Git.
const NO_PROGRAMS = `
const programs = require('node:child_process');
for (const name of ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']) programs[name] = (file) => { process.stderr.write('STARTED ' + file); process.exit(97); };
`;

test('the short jobs of the test workflows start no program, so their answer needs no history', (t) => {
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
  const oneCommit = ['repo/contracts/ci/toolkit-tests.yml', '.github/workflows/toolkit-tests.yml', '.github/workflows/validate.yml'].flatMap(file => jobsOf(read(file))
    .filter(job => job.steps.length && job.steps.every(step => !moreThanOne(step))).map(job => [file, job.name, commandsOf(job).map(({ command }) => command)]));
  // Every job with one commit has its proof. issue-closure and tests-gate have a test of their own below; the hook pack is
  // its own proof, as CI runs all of it with one commit, and a row that misses an older one fails.
  const OTHERS = ['issue-closure', 'tests-gate', 'hook-pack', 'hook-pack-windows'];
  const inTests = ['toolkit-tests.yml route', 'toolkit-tests.yml tests-gate', 'toolkit-tests.yml tests'];
  assert.deepEqual(oneCommit.map(([file, job]) => `${path.posix.basename(file)} ${job}`), [...inTests, ...inTests, 'validate.yml route', 'validate.yml hook-pack', 'validate.yml hook-pack-windows', 'validate.yml issue-closure', 'validate.yml validate']);
  const commands = new Set(oneCommit.filter(([, job]) => !OTHERS.includes(job)).flatMap(([, , [command, ...more]]) => { assert.deepEqual(more, [], 'one command'); return command; }));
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

// The tests-gate job takes more than one command. This preload lets a command list the files of the commit it runs and
// nothing else: any other program, or any other question to Git, ends it.
const ONLY_LIST = `
const programs = require('node:child_process'), { spawnSync } = programs;
for (const name of ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']) programs[name] = (file, args, options) => {
  if (name === 'spawnSync' && file === 'git' && args[0] === 'ls-files') return spawnSync(file, args, options);
  process.stderr.write('STARTED ' + file + ' ' + args); process.exit(97);
};
`;

test('the tests-gate job judges the test legs with one commit: it only lists its files, and still refuses a leg that is wrong', (t) => {
  const shards = require('../scripts/ci-test-shards.cjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tests-gate-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const preload = path.join(base, 'only-list.cjs');
  fs.writeFileSync(preload, ONLY_LIST);
  const [LEGS, UNCLAIMED, ...JUDGE] = ['node repo/scripts/ci-validate-route.cjs legs tests', 'node repo/scripts/run-tests.cjs --unclaimed', 'node repo/scripts/check-test-durations.cjs --ci', 'node repo/scripts/run-tests.cjs --verify-ci "$RUNNER_TEMP/test-summaries"'];
  for (const file of ['repo/contracts/ci/toolkit-tests.yml', '.github/workflows/toolkit-tests.yml']) {
    const job = jobsOf(read(file)).find(({ name }) => name === 'tests-gate');
    assert.deepEqual(job.steps.map(moreThanOne), [null], file);
    assert.deepEqual(job.text.match(/\bnode repo\/scripts\/.+/g), [LEGS, UNCLAIMED, ...JUDGE], `${file}: a new command here must read no history`);
  }
  // Every leg's summary, as a run where every test passed leaves it, with one part changed.
  const manifest = shards.loadManifest(ROOT), discovered = shards.discoverTestFiles(ROOT), { skips } = shards.loadSkipList(ROOT);
  const tested = 'c'.repeat(40);
  const legs = (change = () => {}) => {
    const summaries = shards.SYSTEMS.flatMap(system => shards.systemShards(manifest, system, discovered).map(({ id, files }) => ({ schema: shards.SUMMARY_SCHEMA, system, shard: id, run_attempt: 1, run_id: '7', commit: tested, exit_code: 0,
      files: files.map(file => { const skipped_tests = skips.filter(skip => skip.file === file && skip.systems.includes(system)).map(({ test: name, kind }) => ({ name, kind: kind || 'skip' }));
        return { file, seconds: 1, tests: 1 + skipped_tests.length, passed: 1, failed: 0, skipped: skipped_tests.length, todo: 0, cancelled: 0, skipped_tests }; }) })));
    change(summaries);
    return summaries;
  };
  const ROWS = [
    ['every leg passed', legs(), [0, 0]],
    ['a test failed in one leg', legs(([leg]) => { leg.files[0].failed = 1; }), [0, 1]],
    ['one leg left no summary', legs(all => { all.pop(); }), [0, 1]],
    ['one leg tested another commit', legs(all => { all.at(-1).commit = 'd'.repeat(40); }), [0, 1]],
    ['one test file took too long', legs(([leg]) => { leg.files[0].seconds = 100000; }), [1, 0]],
    ['one summary cannot be read', legs(all => { all[1] = null; }), [1, 1]],
    ['no summary came', [], [2, 1]],
  ];
  const ask = (command, folder) => ({ file: process.execPath, args: ['--require', preload, ...command.replace(/^node /, '').replace('"$RUNNER_TEMP', folder).replace(/"$/, '').split(' ')], cwd: ROOT,
    env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'someone/app', GITHUB_SHA: tested, GITHUB_RUN_ID: '7', GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: '', RUNNER_TEMP: folder, ROUTE_MODE: 'full',
      NEEDS: '{"tests-linux":{"result":"success"}}', TEST_LEGS: JSON.stringify(Object.fromEntries(shards.LEG_SETS.legs.map(job => [job, { result: 'success' }]))), TESTED_COMMIT: tested } });
  const probes = ROWS.flatMap(([, summaries], index) => {
    const folder = path.join(base, String(index));
    fs.mkdirSync(path.join(folder, 'test-summaries'), { recursive: true });
    for (const [at, summary] of summaries.entries()) fs.writeFileSync(path.join(folder, 'test-summaries', `test-summary-${at}-attempt-1.json`), summary ? JSON.stringify(summary) : '{"schema"');
    return JUDGE.map(command => ask(command, folder));
  });
  const [named, unclaimed, ...ran] = runProbes([ask(LEGS, base), ask(UNCLAIMED, base), ...probes], { timeoutMs: 120000, maxPrograms: 10 });
  for (const { status, stderr } of [named, unclaimed]) assert.equal(status, 0, stderr);
  for (const [index, [label, , ends]] of ROWS.entries()) {
    const got = ran.slice(index * JUDGE.length, (index + 1) * JUDGE.length);
    assert.doesNotMatch(got.map(({ stderr }) => stderr).join(''), /STARTED/, label);
    assert.deepEqual(got.map(({ status }) => status), ends, `${label}: ${got.map(({ stderr }) => stderr).join('').slice(0, 2000)}`);
  }
});

// The issue-closure job asks GitHub through gh. This gh answers from what the case gives it, by path; any other program,
// Git included, ends the command, and no folder with Git is on the PATH.
const ONLY_GH = `
const programs = require('node:child_process'), path = require('node:path');
const answers = JSON.parse(process.env.GH_ANSWERS);
for (const name of ['exec', 'execFile', 'execFileSync', 'execSync', 'fork', 'spawn', 'spawnSync']) programs[name] = (file, args) => {
  if (name !== 'spawnSync' || path.parse(String(file)).name !== 'gh') { process.stderr.write('STARTED ' + file); process.exit(97); }
  const [status, json] = answers[args[4].replace(/[?].*$/, '')] || answers.any;
  return { status: status === 200 ? 0 : 1, stdout: 'HTTP/2.0 ' + status + ' x\\n\\n' + JSON.stringify(json), stderr: '' };
};
`;

test('red-first: the issue-closure job gives its answer with one commit and no Git, on a pull request and on a push', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'closure-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const preload = path.join(base, 'only-gh.cjs');
  fs.writeFileSync(preload, ONLY_GH);
  fs.writeFileSync(path.join(base, process.platform === 'win32' ? 'gh.exe' : 'gh'), '');
  const job = jobsOf(VALIDATE).find(({ name }) => name === 'issue-closure');
  assert.deepEqual(job.steps.map(moreThanOne), [null]);
  const commands = commandsOf(job);
  assert.deepEqual(commands, [{ command: 'node repo/scripts/toolkit-issue-closure.cjs', pullOnly: true }, { command: 'node repo/scripts/toolkit-hook-pack.cjs check-issues', pullOnly: false }]);
  const sha = 'b'.repeat(40), pull = { number: 9, state: 'open', title: 'Tidy', body: 'Refs #7', commits: 1, head: { sha } };
  const answers = { 'repos/someone/app/pulls/9': [200, pull], 'repos/someone/app/pulls/9/commits': [200, [{ sha, commit: { message: 'Tidy' } }]], any: [200, { state: 'open' }] };
  const files = { pull_request: { action: 'synchronize', pull_request: pull }, push: { after: sha } };
  for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(base, `${name}.json`), JSON.stringify(value));
  const { Path: ignored, ...env } = process.env;
  const ask = (command, event, given) => ({ file: process.execPath, args: ['--require', preload, ...command.replace(/^node /, '').split(' ')], cwd: ROOT,
    env: { ...env, PATH: base, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'someone/app', GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: path.join(base, `${event}.json`), GITHUB_SHA: sha, GH_TOKEN: 'x', GH_ANSWERS: JSON.stringify(given) } });
  const says = [/^Issue closure safety verified on the current PR head\.$/m, /^Hook pack: (?:every known-bad row that names an issue names an open one|no known-bad row names an issue)/m];
  const down = { any: [502, { message: 'down' }] };
  const closing = { ...answers, 'repos/someone/app/pulls/9': [200, { ...pull, body: 'Closes #7' }] };
  const rows = [
    ...Object.keys(files).flatMap(event => commands.flatMap(({ command, pullOnly }, index) => (pullOnly && event === 'push' ? [] : [[`${command}, ${event}`, ask(command, event, answers), says[index]]]))),
    ['GitHub does not answer', ask(commands[0].command, 'pull_request', down), null],
    ['the pull request closes a task, whose page gh does not give whole', ask(commands[0].command, 'pull_request', closing), null],
  ];
  assert.equal(rows.length, 5);
  const ran = runProbes(rows.map(([, probe]) => probe), { timeoutMs: 120000, maxPrograms: 5 });
  for (const [index, [label, , said]] of rows.entries()) {
    const { status, stdout, stderr } = ran[index];
    assert.doesNotMatch(stderr, /STARTED/, label);
    if (said) { assert.equal(status, 0, `${label}: ${stdout}${stderr}`); assert.match(stdout, said, label); } else { assert.equal(status, 1, label); assert.match(stderr, /issue|PR metadata/i, label); }
  }
});
