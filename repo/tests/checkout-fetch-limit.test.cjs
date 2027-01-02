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
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const historyTime = require('../scripts/ci-whole-history.cjs');
const { parseScript } = require('./support/pinned-parser.cjs');
const testsWorkflow = require('../scripts/toolkit-tests-workflow.cjs');
const { runProbes } = require('./support/probe-runner.cjs');
const { testConfig } = require('./support/test-config-fixture.cjs');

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
// new job goes here only when a command of it reads an older commit. Only the workflow files are read here; the downloads
// inside scripts are in IN_SCRIPTS below. The test jobs fetch one commit too: a test that needs an old commit makes it.
const WHOLE_HISTORY = Object.freeze({
  'personal-data-guard.yml personal-data: fetch-depth 0': 'every commit of a pull request or a push, with its files',
  'personal-data-push.yml personal-data-push: fetch-depth 0': 'every new commit of a branch, with its files',
  'personal-data-sweep.yml sweep: fetch-depth 0': 'every commit message; of the files, only those of the commit it runs',
  'source-watch-pr.yml notify: fetch-depth 0': 'main and the review branch it adds a commit to',
  'source-watch-pr.yml notify: a download in a command': 'main as it is at that moment',
  'validate.yml compare-checks: fetch-depth 0': 'the files of the base of the change, and the commits since, with the heads that a merge train boarded',
  'validate.yml gate: fetch-depth 0': 'the base of the change, the commits since, and main before the base, for the commit that brought the growth limit',
});

test('red-first: a job of any length that downloads more than the commit it runs is one that is known to read it', () => {
  const found = trackedWorkflows().filter(file => !WITHOUT.includes(file)).flatMap(file => moreThanRead(read(file), Infinity).map(what => `${path.posix.basename(file)} ${what}`));
  assert.deepEqual([...new Set(found)].sort(), Object.keys(WHOLE_HISTORY).sort());
});

// The jobs that download the whole history have the time for it at the slowest speed seen, half a year of growth on. The
// time is worked out from the size, so no slow day changes the answer. CI's gate asks the same of the real size.
const MEASURED = 54800000, HALF_A_YEAR = 26;
test('red-first: every job that downloads the whole history has the time for it, and for half a year of growth', () => {
  const jobs = historyTime.jobsIn(ROOT);
  assert.deepEqual(jobs.map(({ file, job }) => `${file} ${job}: fetch-depth 0`).sort(), Object.keys(WHOLE_HISTORY).filter(what => what.endsWith(': fetch-depth 0')).sort(), 'the command sees each job the list names');
  assert.deepEqual(historyTime.timeErrors(jobs, MEASURED + HALF_A_YEAR * historyTime.WEEK_BYTES), []);
  // What the jobs do besides the download keeps a limit of its own, so a check that hangs ends as early as before.
  for (const [file, name, most] of [['personal-data-guard.yml', 'Check for personal data', 15], ['personal-data-push.yml', 'Check for personal data', 15], ['personal-data-sweep.yml', 'Sweep what is already here', 60], ['validate.yml', 'Run validation', 15], ['validate.yml', 'Compare the checks with main', 15]]) {
    const step = read(`.github/workflows/${file}`).split(/^(?= {6}- )/m).find(text => text.startsWith(`      - name: ${name}\n`));
    assert.equal(minutesOf(step, ' {6}(?:- | {2})'), most, file);
  }
  assert.ok(read('.github/workflows/validate.yml').includes('\n          node repo/scripts/ci-whole-history.cjs\n'), 'the gate asks it of the real size');
});

const jobOf = minutes => [{ file: 'x.yml', job: 'reads', minutes }];
for (const [input, jobs, bytes, right] of [
  ['the size of December 2026 in 15 minutes, as before', jobOf(15), MEASURED, /^x\.yml reads: 15 minutes hold a history of 42\.0 MB .* it has 54\.8 MB now; give the job at least 126 minutes/],
  ['the size of December 2026 in 130 minutes', jobOf(130), MEASURED, null],
  ['the last size that leaves four weeks', jobOf(130), historyTime.mostBytes(130) - 4 * historyTime.WEEK_BYTES, null],
  ['one download of a second more', jobOf(130), historyTime.mostBytes(130) - 4 * historyTime.WEEK_BYTES + historyTime.SLOWEST, /^x\.yml reads: 130 minutes hold/],
  ['a second job that is too short behind one that is not', [...jobOf(130), ...jobOf(20)], 1e8, /^x\.yml reads: 20 minutes hold/],
  ['a limit that is no plain number', jobOf(NaN), 1, /no plain number/],
  ['a size that was not read', jobOf(360), NaN, /could not be read/],
  ['no size', jobOf(360), 0, /could not be read/],
  ['no job', [], 1, /no job was found/],
]) test(`the time for the whole history | ${input}: ${right ? 'named' : 'let through'}`, () => {
  const errors = historyTime.timeErrors(jobs, bytes);
  if (right) { assert.equal(errors.length, 1); assert.match(errors[0], right); } else assert.deepEqual(errors, []);
});

test('the whole history is asked of a real repository: a full clone is measured and its map read, one of one commit is refused', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'history-time-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const work = path.join(base, 'work'), one = path.join(base, 'one'), file = path.join(work, '.github', 'workflows', 'check.yml');
  const git = (...args) => { const ran = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: base, encoding: 'utf8', windowsHide: true }); assert.equal(ran.status, 0, ran.stderr); return ran.stdout; };
  const ask = root => { let said = ''; const to = { write: text => { said += text; } }; return [historyTime.main({ root, out: to, err: to }), said]; };
  const job = minutes => `on: push\njobs:\n  reads:\n    runs-on: ubuntu-latest\n${minutes ? `    timeout-minutes: ${minutes}\n` : ''}    steps:\n      - uses: actions/checkout@v7\n        with:\n          fetch-depth: 0\n`;
  const map = path.join(work, 'repo', 'ARCHITECTURE.md'), mapOf = named => fs.writeFileSync(map, named ? `Last reviewed against \`main\` \`${named}\`.\n` : 'A map.\n');
  for (const folder of [path.dirname(file), path.dirname(map)]) fs.mkdirSync(folder, { recursive: true });
  git('init', '--quiet', '-b', 'main', work);
  for (const text of ['one', 'two']) { fs.writeFileSync(path.join(work, 'file.txt'), text); fs.writeFileSync(file, job(30)); mapOf('0'.repeat(7)); git('-C', work, 'add', '-A'); git('-C', work, 'commit', '--quiet', '-m', text); }
  const first = git('-C', work, 'rev-parse', 'HEAD~1').trim(), blob = git('-C', work, 'rev-parse', 'HEAD~1:file.txt').trim();
  mapOf(first.slice(0, 12));
  git('clone', '--quiet', '--depth=1', pathToFileURL(work).href, one);
  assert.match(ask(work)[1], /^The whole history has 0\.0 MB: 30\d seconds at the slowest speed seen, and every job that downloads it has the time\. The commit the repository map names is in it\.\n$/);
  assert.equal(ask(work)[0], 0);
  assert.deepEqual(ask(one), [1, 'What the whole history shows:\n- this checkout does not hold the whole history, so its size is not known: fetch full history\n']);
  // The map's commit: one that is not there, a file's name and not a commit's, one of a branch that was never merged,
  // a second one that is not there behind a right one, and none at all.
  const aside = git('-C', work, 'commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'aside').trim();
  git('-C', work, 'branch', 'aside', aside);
  for (const [named, says] of [['0'.repeat(12), /was last reviewed against 0{12}, which is not one commit of this history/], [blob.slice(0, 12), /which is not one commit of this history/], [aside.slice(0, 12), /which is not one commit of this history/],
    [`${first.slice(0, 12)}\`. Last reviewed against \`main\` \`${'0'.repeat(12)}`, /was last reviewed against 0{12}, which/], ['', /does not name the commit/]]) {
    mapOf(named);
    assert.equal(ask(work)[0], 1);
    assert.match(ask(work)[1], says);
  }
  mapOf(first.slice(0, 12));
  for (const [minutes, status] of [['15', 1], ['', 0], ['${{ inputs.minutes }}', 1], ['"30"', 1]]) { fs.writeFileSync(file, job(minutes)); assert.equal(ask(work)[0], status, minutes); }
  fs.writeFileSync(file, job(30).replace('fetch-depth: 0', 'fetch-depth: 1'));
  assert.match(ask(work)[1], /no job was found that fetches the whole history/);
});

// Each download inside a script of this repository: '<file> <word>': [how many, what it reads and who starts it]. A
// script a workflow starts fetches one commit where the clone is shallow, and never cuts a full clone; what needs more
// says so. The words are looked for as Git gets them: in a list of arguments, or on a line of a shell script.
const PERSON = 'on a computer, never in a workflow: ';
const IN_SCRIPTS = Object.freeze({
  'repo/scripts/refresh-shard-timings.cjs fetch': [1, 'toolkit-shard-timings.yml refresh: main\'s newest commit, one commit where the clone is shallow'],
  'repo/scripts/toolkit-rebump-prs.cjs clone': [1, 'toolkit-rebump.yml rebump, with a push key only: the whole repository, as it merges main into a branch and so needs the commit where the two parted'],
  'repo/scripts/update-source-watch-review-branch.sh fetch': [1, 'source-watch-pr.yml notify, in a full clone: the commits of the review branch that main lacks'],
  'repo/scripts/setup-toolkit-core.cjs clone': [1, `${PERSON}the managed Toolkit checkout`],
  'repo/scripts/setup-toolkit-core.cjs fetch': [3, `${PERSON}what main got since`],
  'repo/scripts/toolkit-local-bridge.cjs fetch': [3, `${PERSON}what main got since; one is a word in a message`],
  'repo/scripts/toolkit-governance-binding.cjs fetch': [1, `${PERSON}what the default branch got since`],
  'repo/scripts/toolkit-cleanup.cjs fetch': [1, `${PERSON}what the evidence store got since`],
  'repo/scripts/toolkit-store.cjs fetch': [3, `${PERSON}what a branch of the evidence store got since; one is a word in a message`],
  'repo/scripts/toolkit-cloud-workflows-land.cjs fetch': [1, `${PERSON}the branches a refresh lands`],
  'repo/scripts/toolkit-cloud-workflows-refresh.cjs fetch': [1, `${PERSON}the default branch's head, where the checkout lacks it`],
  'repo/scripts/toolkit-attribution-guard.cjs fetch': [1, 'nothing: a list of Git words'],
  'repo/scripts/toolkit-gate-chats.cjs fetch': [1, 'nothing: the name of a setting it reads in the config of a clone'],
  'repo/scripts/generate-n8n-stack-launcher-flow.cjs pull': [1, 'nothing of Git: Docker images, on a computer'],
  'skills/secure-ci-cd/scripts/ci-checkup.cjs fetch': [1, 'nothing: a list of words of package managers'],
});
const WORDS = 'fetch|clone|pull|submodule|lfs';
const IN_A_LIST = new RegExp(`(?<=[[,(]\\s*)(['"\`])(${WORDS})\\1(?=\\s*[,\\])])`, 'g');
const IN_A_TEXT = new RegExp(`\\bexec(?:Sync)?\\(\\s*['"\`][^'"\`\\n]*\\bgit\\b[^'"\`\\n]*?\\s(${WORDS})\\b`, 'g');
const ON_A_LINE = new RegExp(`\\bgit\\b[^\\n]*?\\s(${WORDS}|remote update)\\b|\\bgh\\s+(repo clone|pr checkout)\\b`, 'g');
// The text without its comments. In JavaScript the parser of Toolkit's checks says what is one, as code can open a line
// with # or * too; a script it cannot read is an error here. In the other languages a line that opens with # is one,
// but not where it ends a comment of PowerShell (#>) or runs a command in a text of more lines ($(...)).
function codeOf(file, text) {
  if (!/\.[cm]?js$/.test(file)) return text.replace(/^[ \t]*#(?!>|.*\$\().*$/gm, '');
  const parts = [];
  let at = 0;
  for (const { start, end } of parseScript(file, text).comments) { parts.push(text.slice(at, start)); at = end; }
  return [...parts, text.slice(at)].join(' ');
}
function downloadsIn(file, text) {
  const code = codeOf(file, text.replace(/\r\n/g, '\n')).replace(/\\\n\s*/g, ' ');
  return (/\.(?:sh|ps1)$/.test(file) ? [ON_A_LINE] : [IN_A_LIST, IN_A_TEXT]).flatMap(pattern => [...code.matchAll(pattern)].map(found => (pattern === IN_A_LIST ? found[2] : found[1] || found[2])));
}
test('red-first: each download inside a script is named with what it reads', () => {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, listed.stderr);
  const scripts = listed.stdout.split('\0').filter(file => /\.(?:[cm]?js|sh|ps1|py)$/.test(file) && !/(?:^|\/)tests?\//.test(file));
  assert.ok(scripts.length > 100);
  const found = {};
  for (const file of scripts) for (const word of downloadsIn(file, read(file))) found[`${file} ${word}`] = (found[`${file} ${word}`] || 0) + 1;
  assert.deepEqual(found, Object.fromEntries(Object.entries(IN_SCRIPTS).map(([what, [times]]) => [what, times])));
});
for (const [input, file, text, right] of [
  ['a list of arguments', 'a.cjs', "run('git', ['fetch', 'origin']);", ['fetch']],
  ['a setting before it', 'a.cjs', "run('git', ['-c', 'x=y', 'clone', url]);", ['clone']],
  ['a list over some lines', 'a.cjs', "run('git', [\n  '-C', folder,\n  \"pull\",\n]);", ['pull']],
  ['the one word of a call', 'a.cjs', "git('fetch');", ['fetch']],
  ['a second one behind the first', 'a.cjs', "git(['fetch', 'a']); git(['submodule', 'update']);", ['fetch', 'submodule']],
  ['one text for a shell', 'a.cjs', "execSync('git -C x fetch origin');", ['fetch']],
  ['a line of a shell script', 'a.sh', 'if ! git -C "$x" fetch origin; then', ['fetch']],
  ['a line of a shell script over two lines', 'a.sh', 'git \\\n  clone "$url"', ['clone']],
  ['a comment', 'a.cjs', "// run('git', ['fetch', 'origin']);", []],
  ['advice in a message', 'a.cjs', "throw new Error('run git fetch origin');", []],
  // What opens a line like a comment and is code, in each language read here.
  ['a private method on one line', 'a.cjs', "class A {\n  #update(root) { return this.git(['fetch', 'origin'], root); }\n}", ['fetch']],
  ['a private field', 'a.cjs', "class A {\n  #words = ['clone', 'x'];\n}", ['clone']],
  ['a generator method', 'a.cjs', "class A {\n  *all() { yield git(['fetch', 'origin']); }\n}", ['fetch']],
  ['a number times a call', 'a.cjs', "const n = 2\n  * git(['fetch', 'origin']).status;", ['fetch']],
  ['code behind the end of a comment', 'a.cjs', "/* first\n */ git(['fetch', 'origin']);", ['fetch']],
  ['a call in a text whose line starts with two slashes', 'a.cjs', "const a = `\n// ${git(['fetch', 'origin'])}`;", ['fetch']],
  ['a comment before the word', 'a.cjs', "git([/* now */ 'fetch', 'origin']);", ['fetch']],
  ['the last branch of a case', 'a.sh', 'case "$1" in\n  *) git fetch origin ;;\nesac', ['fetch']],
  ['a command in a text whose line starts with a hash', 'a.sh', 'echo "\n# $(git fetch origin)"', ['fetch']],
  ['code behind the end of a comment in PowerShell', 'a.ps1', '<# first\n#> git fetch origin', ['fetch']],
  ['a list handed on in Python', 'a.py', "run(\n  *['fetch', 'origin'],\n)", ['fetch']],
  ['code between two comments', 'a.cjs', "/* a */git(['fetch', 'origin'])/* b */", ['fetch']],
  ['a second one behind a comment', 'a.cjs', "git(['fetch']); // git(['clone'])\ngit(['pull']);", ['fetch', 'pull']],
  ['a module', 'a.mjs', "import { git } from './git.mjs'; // git(['clone'])\ngit(['fetch', 'origin']);", ['fetch']],
  // What is a comment stays one.
  ['a comment over some lines', 'a.cjs', "/*\n * run('git', ['fetch', 'origin']);\n   run('git', ['clone', 'x']);\n */", []],
  ['a comment behind code', 'a.cjs', "go(); // run('git', ['fetch', 'origin']);", []],
  ['a comment in a class', 'a.cjs', "class A {\n  // git(['fetch', 'origin'])\n  #a = 1;\n}", []],
  ['a comment in a shell script', 'a.sh', '#!/bin/sh\n  # git fetch origin', []],
  ['a comment in PowerShell', 'a.ps1', '# git fetch origin', []],
  ['a comment in Python', 'a.py', "# run(['fetch', 'origin'])", []],
]) test(`a download inside a script | ${input}: ${right.length ? 'named' : 'let through'}`, () => assert.deepEqual(downloadsIn(file, text), right));
test('a download inside a script | a script that cannot be read: an error that names it, not a script without one', () => assert.throws(() => downloadsIn('a.cjs', "git(['fetch', 'origin'"), /^SyntaxError: a\.cjs:1: the parser cannot read this script/));

test('red-first: in another repository of 50 MB, each job that fetches one commit has the time for it and the Toolkit\'s', () => {
  const OWN = 50000000, TOOLKITS = 12000000;
  const jobs = jobsOf(testsWorkflow.renderBody(read(testsWorkflow.TEMPLATE_REL), testConfig(), 'a'.repeat(40))).filter(job => job.steps.every(step => !moreThanOne(step)));
  assert.deepEqual(jobs.map(({ name, steps }) => [name, steps.length]), [['route', 2], ['tests-gate', 2], ['tests', 2]]);
  for (const { name, minutes } of jobs) assert.ok((OWN + TOOLKITS) / historyTime.SLOWEST + REST_OF_JOB <= minutes * 60, `${name}: ${minutes} minutes`);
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
  // So are the jobs that run this repository's tests: a test that misses an older commit fails there. In the template
  // their depth is the repository's own choice, and a line that names none is taken as one commit here.
  const TESTS = ['tests-linux', 'tests-windows', 'tests-clock-ahead'];
  const OTHERS = ['issue-closure', 'tests-gate', 'hook-pack', 'hook-pack-windows', ...TESTS];
  const inTests = ['route', 'tests-linux', 'tests-windows', 'tests-gate', 'tests'].map(job => `toolkit-tests.yml ${job}`);
  assert.deepEqual(oneCommit.map(([file, job]) => `${path.posix.basename(file)} ${job}`), [...inTests, ...inTests, 'validate.yml route', 'validate.yml tests-clock-ahead', 'validate.yml hook-pack', 'validate.yml hook-pack-windows', 'validate.yml issue-closure', 'validate.yml validate']);
  const commands = new Set(oneCommit.filter(([, job]) => !OTHERS.includes(job)).flatMap(([, , [command, ...more]]) => { assert.deepEqual(more, [], 'one command'); return command; }));
  assert.equal(commands.size, 4);
  const passed = { TEST_LEGS: JSON.stringify(Object.fromEntries(['gate', 'issue-closure', 'compare-checks', 'tests-gate'].map(job => [job, { result: 'success' }]))) };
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
