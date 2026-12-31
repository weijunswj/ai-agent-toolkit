'use strict';
require('./toolkit-test-temp-guard.cjs');

// The break list of the CI check-up's ignores, job cap and path words, of the runs a timing refresh reads, and of
// the git answers a test file keeps: each place that leaves something out, takes two things as the same, or says
// nothing is due. One row per input: [place, input, run, the right answer].

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const test = require('node:test');
const { checkup } = require('../../skills/secure-ci-cd/scripts/ci-checkup.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const { planRefresh } = require('../scripts/refresh-shard-timings.cjs');
const { testConfig, writeTestConfig } = require('./support/test-config-fixture.cjs');
const { loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');

function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timings-break-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const CI = '.github/workflows/ci.yml';
const step = (name, run, more = '') => `      - name: ${name}\n${more}        run: ${run}\n`;
const job = (id, ...steps) => `  ${id}:\n    runs-on: ubuntu-latest\n    steps:\n${steps.join('')}`;
const workflow = (name, ...jobs) => `name: ${name}\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n${jobs.join('')}`;
const HIDES = '        continue-on-error: true\n';

// What the check-up of a repository with these files says of one check, its notes after it.
const says = (check, files, { settings = {}, ...options } = {}) => () => {
  const dir = folder({ '.github/ci-checkup.json': JSON.stringify({ schema: 'ci-checkup/v1', ...settings }), ...files });
  try {
    const { items, notes } = checkup(dir, { github: false, jobTimes: new Map(), ...options });
    return [...items.filter((entry) => entry.check === check).map((entry) => `${entry.path} ${entry.message}`), ...notes].join('\n') || 'nothing';
  } catch (error) { return `refused: ${error.message}`; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
// Two scripts of the same last name, and the steps of the only job.
const untested = (...steps) => says('scripts.untested', { [CI]: workflow('CI', job('test', ...steps)), 'tools/go.sh': 'echo go\n', 'tools/run/go.sh': 'echo run\n' });
const MINT = { check: 'hygiene.masked', path: CI, says: 'step "Test sign-in"', reason: 'the next step reads the outcome' };
const masked = (jobs, ignore = MINT) => says('hygiene.masked', { [CI]: workflow('CI', ...jobs) }, { settings: { ignore: [ignore] } });
const MONTH = { concurrent_jobs: 40, concurrent_jobs_until: '2027-01-22' };
const slots = (runs, settings, now) => says('speed.slots', { [CI]: workflow('CI', job('test', step('Test', 'npm test'))), '.github/workflows/big.yml': workflow('Big', job('test', step('Test', 'npm test'))) }, { settings, runJobs: new Map(runs), now: Date.parse(now) });

// The check-up while GitHub answers from `runs`: the finished runs of each workflow file, each the seconds of its
// jobs; null is a listing, or the jobs of a run, that could not be read. The program that runs this test stands in for gh.
const withRuns = (runs, act) => () => {
  const real = childProcess.spawnSync;
  const all = Object.values(runs).flatMap((list) => list || []);
  const answer = (value) => ({ status: value === null ? 1 : 0, stdout: JSON.stringify(value) });
  childProcess.spawnSync = (command, args, options) => {
    if (args.includes('remote')) return { status: 0, stdout: 'origin\thttps://github.com/owner/app.git (fetch)\n' };
    if (command !== process.execPath) return real(command, args, options);
    if (args[0] === 'auth') return answer({});
    if (args[0] === 'repo') return answer({ nameWithOwner: 'owner/app', defaultBranchRef: { name: 'main' } });
    if (args[1] === 'list') { const list = runs[args[args.indexOf('--workflow') + 1]]; return answer(list && list.map((one) => ({ databaseId: all.indexOf(one), workflowName: 'CI' }))); }
    const jobs = args[1] === 'view' ? all[Number(args[2])] : null;
    return answer(jobs && { jobs: Object.entries(jobs).map(([name, seconds]) => ({ name, conclusion: 'success', startedAt: new Date(0).toISOString(), completedAt: new Date(seconds * 1000).toISOString() })) });
  };
  try { return act(); } finally { childProcess.spawnSync = real; }
};
const ONLINE = { github: true, gh: process.execPath, jobTimes: undefined };
const ignoring = (check, where, options, files) => says(check, { [CI]: workflow('CI', job('test', step('Test', 'npm test'))), ...files }, { settings: { ignore: [{ check, path: where, reason: 'kept as it is for now' }] }, ...options });
const BIG = { '.github/workflows/big.yml': workflow('Big', job('test', step('Test', 'npm test'))) };
const NO_GITHUB = { jobTimes: undefined };
const NOT_CALLED_UNUSED = /^(?![\s\S]*matched nothing)/;
const CALLED_UNUSED = /matched nothing; remove it$/;
const SPLIT = '.github/toolkit-tests.json';

// This repository's own ignores, beside findings they were not written for.
const OWN = JSON.parse(fs.readFileSync(path.join(__dirname, '../../.github/ci-checkup.json'), 'utf8'));
const slotsEntry = (count, cap) => ({ ...OWN.ignore.find((entry) => entry.check === 'speed.slots'), says: `one Validate run started ${count} jobs and the account runs at most ${cap} at once` });
const ownFile = (rel) => fs.readFileSync(path.join(__dirname, '../..', rel), 'utf8').replace(/\r\n/g, '\n');
const ownIgnores = (check, wrong) => () => OWN.ignore.filter((entry) => entry.check === check && wrong(entry)).map((entry) => entry.path).join(', ') || 'each hides its own finding only';
// Of the caps this count passes half of, an ignore hides the one it was written for.
const overCap = (entry) => {
  const [, name, count, own] = /one (.+) run started (\d+) jobs(?: and the account runs at most (\d+))?/.exec(entry.says);
  const shown = (cap) => /run started/.test(says('speed.slots', { [entry.path]: ownFile(entry.path) }, { settings: { concurrent_jobs: cap, ignore: [entry] }, runJobs: new Map([[name, Number(count)]]) })());
  return [...new Set([20, 40, Number(own)])].filter((cap) => count * 2 > cap && !shown(cap)).join() !== own;
};
const hidesMore = (entry) => !/"Test something else"/.test(says('hygiene.masked', { [entry.path]: `${ownFile(entry.path).trimEnd()}\n${job('more', step('Test something else', 'npm test', HIDES))}` }, { settings: { ignore: [entry] } })());

const FILES = ['a', 'b', 'c', 'd'].map((name) => `repo/tests/${name}.test.cjs`);
const [A, B] = FILES;
const NOW = Date.parse('2026-12-27T03:00:00Z');
const quiet = [1, {}];
// One refresh of a repository of four files of 10 s each, from these runs, newest first: [hours old, other times on
// Linux, that leg's exit code]. `change` rewrites a run as GitHub lists it; `gone` is the run with no summaries.
const refreshed = (runs, { argv = [], change = {}, at = -1, gone = -1 } = {}) => () => {
  const root = folder(Object.fromEntries(FILES.map((file) => [file, ''])));
  const even = Object.fromEntries(FILES.map((file) => [file, 10]));
  writeTestConfig(root, testConfig({
    systems: Object.fromEntries(shards.SYSTEMS.map((system) => [system, { shards: [{ id: `${system}-1`, files: [A, B] }, { id: `${system}-2`, rest: true }] }])),
    durations_seconds: { linux: even, windows: even }, budgets: { seconds_per_file: { linux: 120, windows: 120 } },
  }));
  const list = runs.map(([hours], index) => ({ databaseId: 100 - index, headSha: 'a'.repeat(40), conclusion: 'success', headBranch: 'main', workflowName: 'Toolkit Tests', createdAt: new Date(NOW - hours * 3600000).toISOString(), ...(index === at ? change : {}) }));
  const answer = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: '' });
  const gh = (_, args) => {
    const verb = args[1];
    if (verb === 'list') return answer(list.slice(0, Number(args[args.indexOf('--limit') + 1])));
    if (verb === 'view') return answer(list.find((run) => String(run.databaseId) === args[2]));
    const index = 100 - Number(args[2]);
    if (index === gone) return { status: 1, stdout: '', stderr: 'no valid artifacts found to download' };
    const [, times, exit = 0] = runs[index];
    for (const [system, seconds, code] of [['linux', { ...even, ...times }, exit], ['windows', even, 0]]) {
      fs.mkdirSync(path.join(args.at(-1), system));
      fs.writeFileSync(path.join(args.at(-1), system, 'summary.json'), JSON.stringify({ schema: shards.SUMMARY_SCHEMA, system, exit_code: code, files: Object.entries(seconds).map(([file, value]) => ({ file, seconds: value })), missing: [] }));
    }
    return answer('');
  };
  const said = [];
  const write = (text) => said.push(text);
  try {
    const { main } = loadWithCommands('refresh-shard-timings.cjs', ['main'], gh, os.tmpdir());
    const code = main(['--repo-root', root, ...argv], { now: NOW, out: { write }, err: { write }, publish: () => { write('published\n'); return 0; }, pullsFor: () => ({ open: () => [] }) });
    return `${code} ${said.join('')}`;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
};
const named = (...ids) => ids.flatMap((id) => ['--run', String(id)]);

// A repository of `total` test files, those from python[0] up to python[1] Python ones, and of which the first
// `linux` and `windows` have no time there: what the check-up says, and what the refresh does when its runs measured
// nothing new. `beside` is more files, `config` changes the test config.
const PYTHON = 'tools/kit/tests';
const untimedFiles = (total, { linux = 0, windows = 0, python = [0, 0], beside = [], config = {} }) => () => {
  const files = Array.from({ length: total }, (_, index) => (index >= python[0] && index < python[1] ? `${PYTHON}/test_${index}.py` : `repo/tests/t${index}.test.cjs`));
  const times = (untimed) => Object.fromEntries(files.slice(untimed).map((file) => [file, 10]));
  const root = folder(Object.fromEntries([...files, ...beside].map((file) => [file, ''])));
  try {
    writeTestConfig(root, { pieces: [{ runner: 'node-test' }, ...(python[1] ? [{ runner: 'unittest', dirs: [PYTHON] }] : [])], durations_seconds: { linux: times(linux), windows: times(windows) }, ...config });
    const told = checkup(root, { github: false, jobTimes: new Map() }).items.filter((entry) => entry.check === 'speed.durations').map((entry) => /^\d+ of \d+ test files have no measured \w+/.exec(entry.message)[0]);
    const none = { linux: {}, windows: {} };
    const due = planRefresh(shards.loadManifest(root), shards.discoverTestFiles(root), { middle: none, slowest: none }).findings;
    return `check-up: ${told.join(', ') || 'silent'}; refresh: ${due.join(', ') || 'nothing due'}`;
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
};
// The same count when the pieces cannot be read: the check-up counts the Node files, and refuses nothing.
const untimedPieces = () => ['none', [null], [{ runner: 'unittest' }]].map((pieces) => {
  const files = Array.from({ length: 30 }, (_, index) => `repo/tests/t${index}.test.cjs`);
  const config = JSON.stringify(testConfig({ pieces, durations_seconds: { linux: Object.fromEntries(files.slice(4).map((file) => [file, 10])), windows: Object.fromEntries(files.map((file) => [file, 10])) } }));
  const said = says('speed.durations', { [SPLIT]: config, ...Object.fromEntries(files.map((file) => [file, ''])) })();
  return `${/\d+ of \d+ /.exec(said)?.[0] || `${said} `}`;
}).join('');
const SILENT = /^check-up: silent; refresh: nothing due$/;
const bothSay = (...counts) => new RegExp(`^check-up: ${counts.map(([system, count]) => `${count} test files have no measured ${system}`).join(', ')}; refresh: ${counts.map(([system, count]) => `${system}: ${count} test files have no recorded time`).join(', ')}$`);
// What the refresh finds when one test file of 30 is new, has no time yet and took this long in the runs it reads.
const newFile = (seconds) => () => {
  const files = Array.from({ length: 30 }, (_, index) => `repo/tests/t${index}.test.cjs`);
  const even = Object.fromEntries(files.slice(1).map((file) => [file, 10]));
  const legs = Object.fromEntries(shards.SYSTEMS.map((system) => [system, { shards: [{ id: `${system}-1`, files: files.slice(15) }, { id: `${system}-2`, rest: true }] }]));
  const ran = Object.fromEntries(shards.SYSTEMS.map((system) => [system, { ...even, [files[0]]: seconds }]));
  return planRefresh(testConfig({ systems: legs, durations_seconds: { linux: even, windows: even }, budgets: { seconds_per_file: { linux: 120, windows: 120 } } }), files, { middle: ran, slowest: ran }).findings.join('\n') || 'nothing due';
};

// Asks git twice with `change` between, in a process that keeps answers, and holds the second against what git says then.
const asked = (body) => () => {
  const dir = folder({});
  const code = `
    const child = require('node:child_process'); const fs = require('node:fs'); const straight = child.spawnSync;
    require(${JSON.stringify(path.join(__dirname, 'support', 'git-answers-kept.cjs'))});
    const who = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
    const options = { cwd: ${JSON.stringify(dir)}, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1', ...who } };
    const git = (...args) => straight('git', args, options).stdout.trim();
    let count = 0;
    const commit = () => { fs.writeFileSync(options.cwd + '/a.txt', String(count += 1)); git('add', '.'); git('commit', '-qm', 'work ' + count); return git('rev-parse', 'HEAD'); };
    git('init', '-q', '-b', 'main');
    const [one, two] = [commit(), commit()];
    const twice = (args, change) => {
      const first = child.spawnSync('git', args, options); change();
      const [kept, now] = [child.spawnSync('git', args, options), straight('git', args, options)];
      const told = result => [result.status, result.stdout].join(' ');
      return told(first) === told(now) ? 'the change changed nothing' : told(kept) === told(now) ? 'as git says' : 'an old answer';
    };
    ${body}`;
  const result = childProcess.spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', windowsHide: true });
  fs.rmSync(dir, { recursive: true, force: true });
  return result.stdout.trim() || result.stderr;
};

const ONLY_GO = /^tools\/go\.sh no test[^\n]*$/;
const ROWS = [
  ['a word that names no file', 'a longer path to a file whose last name another one has', untested(step('Go', 'bash tools/run/../run/go.sh')), ONLY_GO],
  ['a word that names no file', 'a second script behind one that is gone', untested(step('Go', 'bash tools/gone.sh && bash tools/run/go.sh')), ONLY_GO],
  ['a word that names no file', 'a second step, from another folder', untested(step('Other', 'echo hello'), step('Go', 'bash ./go.sh', '        working-directory: tools/run\n')), ONLY_GO],
  ['a word that names no file', 'a name in other letters, which a Linux job does not find', untested(step('Go', 'bash tools/GO.sh')), /^tools\/go\.sh no test[^\n]*\ntools\/run\/go\.sh no test/],

  ['an ignore for one finding', 'another step of the job hides its failure', masked([job('test', step('Test sign-in', 'npm test', HIDES), step('Test all', 'npm test', HIDES))]), /^(?!.*sign-in).*"Test all"/],
  ['an ignore for one finding', 'the step it answers has another name now', masked([job('test', step('Test signing in', 'npm test', HIDES))]), /"Test signing in"[\s\S]*matched nothing; remove it/],
  ['an ignore for one finding', 'a step of a second job hides its failure in another way', masked([job('test', step('Test sign-in', 'npm test', HIDES)), job('more', step('Test more', 'npm test || true'))]), /^(?!.*sign-in).*"Test more"/],
  ['an ignore for one finding', 'its words are empty, or no words', () => [' ', '', 7, null].map((words) => masked([job('test', step('Test sign-in', 'npm test', HIDES))], { ...MINT, says: words })()).join('\n'), /^(?:refused: [^\n]*says must be words of the finding[^\n]*(?:\n|$)){4}$/],

  ['the job cap holds', 'the day after its last day', slots([['CI', 11]], MONTH, '2027-01-23T00:00:01Z'), /at most 20 at once[\s\S]*held until 2027-01-22/],
  ['the job cap holds', 'a second workflow takes over half of it', slots([['CI', 20], ['Big', 21]], MONTH, '2027-01-10T00:00:00Z'), /^\.github\/workflows\/big\.yml one Big run started 21 jobs and the account runs at most 40 at once[^\n]*$/],
  ['the job cap holds', 'an ignore for the count of today, and a job more', slots([['CI', 23]], { ...MONTH, ignore: [{ check: 'speed.slots', path: CI, says: 'started 22 jobs', reason: 'kept apart to stay in their budgets' }] }, '2027-01-10T00:00:00Z'), /started 23 jobs/],
  ['the job cap holds', 'its last day cannot be read', slots([['CI', 21]], { ...MONTH, concurrent_jobs_until: '2027-13-01' }, '2027-01-10T00:00:00Z'), /^refused: .*concurrent_jobs_until must be a day/],

  ...['speed.slots', 'speed.shards', 'speed.shards-lopsided'].map((check) => ['an ignore with no finding', `${check}, without GitHub`, ignoring(check, CI, NO_GITHUB), NOT_CALLED_UNUSED]),
  ['an ignore with no finding', 'speed.jobs, without GitHub', says('speed.jobs', { [CI]: workflow('CI', job('test', step('Test', 'npm test'))) }, { settings: { budgets: { job_seconds: 60 }, ignore: [{ check: 'speed.jobs', path: '/', says: 'CI / test took', reason: 'it only waits for others' }] }, ...NO_GITHUB }), NOT_CALLED_UNUSED],
  ['an ignore with no finding', 'one for the whole folder, without GitHub', ignoring('speed.slots', '.github/workflows/', NO_GITHUB), NOT_CALLED_UNUSED],
  ['an ignore with no finding', 'the runs of its workflow could not be listed, those of another could', withRuns({ 'ci.yml': null, 'big.yml': [{ test: 9 }] }, ignoring('speed.slots', CI, ONLINE, { '.github/workflows/big.yml': workflow('Big', job('test', step('Test', 'npm test'))) })), NOT_CALLED_UNUSED],
  ['an ignore with no finding', 'the jobs of one of its runs could not be read', withRuns({ 'ci.yml': [{ test: 9 }, null] }, ignoring('speed.slots', CI, ONLINE)), NOT_CALLED_UNUSED],
  ['an ignore with no finding', 'its workflow has no finished run yet', withRuns({ 'ci.yml': [] }, ignoring('speed.shards', CI, ONLINE)), NOT_CALLED_UNUSED],
  ...[['speed.slots', '.github/workflows/'], ['speed.shards', '.github/workflows/'], ['speed.jobs', '/']].map(([check, where]) => ['an ignore with no finding', `${check} for ${where}, beside a workflow with no finished run`, withRuns({ 'ci.yml': [{ test: 9 }], 'big.yml': [] }, ignoring(check, where, ONLINE, BIG)), CALLED_UNUSED]),
  ['an ignore with no finding', 'speed.jobs for /, and the jobs of one run could not be read', withRuns({ 'ci.yml': [{ test: 9 }, null], 'big.yml': [] }, ignoring('speed.jobs', '/', ONLINE, BIG)), NOT_CALLED_UNUSED],
  ['an ignore with no finding', 'one for the whole folder, beside a workflow whose runs could not be listed', withRuns({ 'ci.yml': [{ test: 9 }], 'big.yml': null }, ignoring('speed.slots', '.github/workflows/', ONLINE, BIG)), NOT_CALLED_UNUSED],
  ...['speed.durations', 'speed.budget'].flatMap((check) => Object.entries({ 'cannot be read': '{ "schema":', 'is empty': '', 'is of an unknown schema': '{ "schema": "toolkit-tests/v99" }', 'holds null': 'null' })
    .map(([how, text]) => ['an ignore with no finding', `${check}, and the test config ${how}`, ignoring(check, SPLIT, {}, { [SPLIT]: text }), NOT_CALLED_UNUSED])),
  ['an ignore with no finding', 'every number was read, so it is unused', withRuns({ 'ci.yml': [{ test: 9 }] }, ignoring('speed.slots', CI, ONLINE)), CALLED_UNUSED],
  ['an ignore with no finding', 'its workflow is gone, without GitHub', ignoring('speed.slots', '.github/workflows/gone.yml', NO_GITHUB), CALLED_UNUSED],
  ['an ignore with no finding', 'a check that reads files only, without GitHub', ignoring('hygiene.masked', CI, NO_GITHUB), CALLED_UNUSED],

  ["this repository's own ignores", 'the same job count under the cap of another plan', ownIgnores('speed.slots', overCap), /^each hides its own finding only$/],
  ["this repository's own ignores", 'entries for other counts and caps', () => [[22, 40], [22, 20], [18, 20], [20, 20], [35, 60]].filter((entry) => overCap(slotsEntry(...entry))).join(' | ') || 'each is right', /^each is right$/],
  ["this repository's own ignores", 'an entry that names no cap', () => String(overCap({ ...slotsEntry(22, 40), says: 'one Validate run started 22 jobs' })), /^true$/],
  ["this repository's own ignores", 'a new step that hides its failure, in the file of an ignored one', ownIgnores('hygiene.masked', hidesMore), /^each hides its own finding only$/],

  ['a run too old to read', 'its age cannot be read', refreshed([quiet, [2, { [A]: 130 }]], { change: { createdAt: 'soon' }, at: 1 }), /run 99 on main[\s\S]*took 130 s/],
  ['a run too old to read', 'one just young enough before one that is not', refreshed([quiet, [143, { [A]: 130 }], [145, { [B]: 140 }]]), /^0 (?![\s\S]*140 s)[\s\S]*run 99[\s\S]*took 130 s/],
  ['a run too old to read', 'every one is old', refreshed([[200, { [A]: 130 }], [201, {}]]), /^0 [\s\S]*run 100 on main[\s\S]*took 130 s/],
  ['a run too old to read', 'a young one has no summaries', refreshed([quiet, [2, {}]], { gone: 1 }), /^2 [\s\S]*could not run: [^\n]*no valid artifacts/],

  ['one slow or quick run moves nothing', 'files slow in most runs', refreshed([[1, { [A]: 60, [B]: 60 }], [2, { [A]: 60, [B]: 60 }], [3, { [A]: 60, [B]: 60 }], [4, {}], [5, {}]]), /linux: slowest shard is .* the fastest/],
  ['one slow or quick run moves nothing', 'the oldest run alone went over the budget', refreshed([quiet, quiet, quiet, quiet, [9, { [A]: 121 }]]), /took 121 s, over its 120 s budget[\s\S]*No refresh trigger crossed/],
  ['one slow or quick run moves nothing', 'two files over the budget, each in another run', refreshed([[1, { [A]: 121 }], [2, { [B]: 122 }], quiet]), /took 121 s[\s\S]*took 122 s/],
  ['one slow or quick run moves nothing', 'the leg of the slow run failed, so its times count for nothing', refreshed([quiet, [2, { [A]: 500 }, 1]]), /^0 (?![\s\S]*500 s)[\s\S]*No refresh trigger crossed/],

  ['runs of main only', 'the second named run is of another branch', refreshed([quiet, quiet], { argv: [...named(100, 99), '--open-pr'], change: { headBranch: 'feature' }, at: 1 }), /^2 (?![\s\S]*published)[\s\S]*reads main runs only/],
  ['runs of main only', 'the second named run is of another workflow', refreshed([quiet, quiet], { argv: named(100, 99), change: { workflowName: 'Other' }, at: 1 }), /^2 [\s\S]*run 99 is not a finished Toolkit Tests run/],
  ['runs of main only', 'the second named run still goes', refreshed([quiet, quiet], { argv: named(100, 99), change: { conclusion: '' }, at: 1 }), /^2 [\s\S]*run 99 is not a finished/],
  ['runs of main only', 'one run named three times does not outvote the others', refreshed([[1, { [A]: 90, [B]: 90 }], quiet, quiet], { argv: named(100, 100, 100, 99, 98) }), /^0 [\s\S]*No refresh trigger crossed/],

  ['few test files without a time', 'one new file of 30, which no refresh is due for', untimedFiles(30, { linux: 1, windows: 1 }), SILENT],
  ['few test files without a time', 'exactly a tenth of them, on both systems', untimedFiles(30, { linux: 3, windows: 3 }), SILENT],
  ['few test files without a time', 'one more than a tenth, on one system', untimedFiles(30, { linux: 3, windows: 4 }), bothSay(['windows', '4 of 30'])],
  ['few test files without a time', 'one file, where there are only four', untimedFiles(4, { linux: 1 }), bothSay(['linux', '1 of 4'])],
  ['few test files without a time', 'every file', untimedFiles(30, { linux: 30, windows: 30 }), bothSay(['linux', '30 of 30'], ['windows', '30 of 30'])],
  ['few test files without a time', 'a new one slow enough to tip its leg', newFile(100), /^linux: slowest shard is 2\.00x the fastest[^\n]*\nwindows: slowest shard is 2\.00x the fastest/],
  ['few test files without a time', 'a new one over the budget for a file', newFile(121), /linux: repo\/tests\/t0\.test\.cjs took 121 s, over its 120 s budget/],
  ['which test files count', 'every file, as the config holds no times at all', untimedFiles(30, { config: { durations_seconds: undefined } }), bothSay(['linux', '30 of 30'], ['windows', '30 of 30'])],
  ['which test files count', 'every file of a system the times leave out', untimedFiles(30, { config: { durations_seconds: { linux: {} } } }), bothSay(['linux', '30 of 30'], ['windows', '30 of 30'])],
  ['which test files count', 'the Python ones', untimedFiles(30, { linux: 4, python: [0, 4] }), bothSay(['linux', '4 of 30'])],
  ['which test files count', 'under a tenth only with the Python ones counted', untimedFiles(34, { linux: 3, python: [29, 34] }), SILENT],
  ['which test files count', 'a config whose pieces are no list of runners', untimedPieces, /^(?:4 of 30 ){3}$/],
  ['which test files count', 'a time that is no number', () => says('speed.durations', { [SPLIT]: JSON.stringify(testConfig({ durations_seconds: { linux: Object.fromEntries(FILES.map((file) => [file, null])), windows: Object.fromEntries(FILES.map((file) => [file, 0])) } })), ...Object.fromEntries(FILES.map((file) => [file, ''])) })(), /^\.github\/toolkit-tests\.json 4 of 4 test files have no measured linux time[^\n]*\n(?![\s\S]*windows)/],
  ['which test files count', 'files named like a test that no runner is given, and one of a second Python folder', untimedFiles(29, { linux: 2, python: [28, 29], beside: ['repo/tests/support/t.test.cjs', `${PYTHON}/helper.py`, `${PYTHON}/test-dash.py`, `${PYTHON}/more/test_a.py`, 'tools/other/test_a.py', 'tools/two/test_a.py'], config: { pieces: [{ runner: 'node-test' }, { runner: 'unittest', dirs: [PYTHON, 'tools/two'] }] } }), bothSay(['linux', '4 of 31'])],

  ['a git answer that lasts', 'the files of a branch, with a commit where a path stands', asked("console.log(twice(['ls-tree', 'main', '--', 'a.txt', one], commit));"), /^as git says$/],
  ['a git answer that lasts', 'an ancestor that a branch is not yet', asked("git('branch', 'old', one); console.log(twice(['merge-base', '--is-ancestor', two, 'old'], () => git('branch', '-f', 'old', two)));"), /^as git says$/],
  ['a git answer that lasts', 'a second setting before the command', asked("console.log(twice(['-c', 'core.quotePath=false', '-c', 'core.abbrev=9', 'rev-parse', 'main'], commit));"), /^as git says$/],
  ['a git answer that lasts', 'whether a commit that is not there yet has an ancestor', asked(`
    const text = ['tree ' + git('rev-parse', two + '^{tree}'), 'parent ' + two, 'author Test <test@example.com> 1 +0000', 'committer Test <test@example.com> 1 +0000', '', 'later', ''].join(String.fromCharCode(10));
    const make = (...more) => straight('git', ['hash-object', '-t', 'commit', ...more, '--stdin'], { ...options, input: text }).stdout.trim();
    console.log(twice(['merge-base', '--is-ancestor', two, make()], () => make('-w')));`), /^as git says$/],
];
for (const [place, input, act, right] of ROWS) test(`${place}: ${input}`, () => { assert.match(act(), right); });
