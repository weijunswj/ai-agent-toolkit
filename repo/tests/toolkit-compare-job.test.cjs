'use strict';

// The CI job that compares a pull request's checks with main's (repo/scripts/toolkit-compare-job.cjs): its own command, as the workflow
// runs it, in a repository that holds a copy of the job, of all it loads and of made-up checks, S being the command to stop.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, forms, home, reader, repository, table } = require('./toolkit-compare-main-support.cjs');
const { gateCommands, workflowJobs } = require('../scripts/ci-test-shards.cjs');
const { SCOPE, TreeReader, graph } = require('../scripts/toolkit-hook-graph.cjs');

const ROOT = path.resolve(__dirname, '..', '..'); const JOB = workflowJobs(fs.readFileSync(path.join(ROOT, '.github/workflows/validate.yml'), 'utf8')).get('compare-checks');
const SECOND = 'repo/scripts/second.cjs'; const SPELLED = [READER, SECOND]; const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const scopeOf = () => JSON.parse(read(SCOPE)); const declared = key => new Map(scopeOf()[key].map(item => [item.file, item]));
const loads = entries => graph(new TreeReader(ROOT), entries, { dynamic: declared('dynamic_requires') });
// Main holds the job, what it loads, and a table with one check, which loads a second file.
const BEFORE = {
  ...Object.fromEntries([...loads(['repo/scripts/toolkit-compare-job.cjs']).keys()].map(file => [file, read(file)])),
  [SCOPE]: '{}', [SECOND]: 'module.exports = 1;\n', [READER]: `require('./second.cjs');\n${reader()}`, [TABLE]: table({ spelled: SPELLED }), 'repo/scripts/apart.cjs': 'module.exports = 2;\n',
};
const changed = `${BEFORE[READER]}// changed\n`; const WHY = 'Only a comment changed, so no text is read otherwise.'; const HEAD = '## Compare with main\n\n';

let root; const summary = path.join(home, 'summary.md');
const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
// Runs the command of the workflow's job with the values the workflow gives it, on one commit upon main's. `prepare` may then move HEAD,
// and gives the body where the body depends on it.
function ci(now, { body = '', event = 'pull_request', prepare = () => body } = {}) {
  if (!root) { root = repository({ before: BEFORE }); git('branch', 'base'); } git('checkout', '-q', '-f', '-B', 'change', 'base'); fs.rmSync(summary, { force: true });
  for (const [file, text] of Object.entries(now)) fs.writeFileSync(path.join(root, file), text); git('add', '-A'); git('commit', '-qm', 'the change'); body = prepare();
  const [, command] = /^ {8}run: node (repo\/scripts\/toolkit-compare-job\.cjs)$/m.exec(JOB); const [, base] = /^ {10}DIFF_BASE: (\S+)$/m.exec(JOB);
  const { status, stdout, stderr } = spawnSync(process.execPath, [command], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules'), DIFF_BASE: base, PR_BODY: body, GITHUB_EVENT_NAME: event, GITHUB_STEP_SUMMARY: summary } });
  return { status, said: stdout + stderr, summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '' };
}

test('a pull request that changed no file the checks load starts no comparison', () => {
  const { status, said, summary } = ci({ 'repo/scripts/apart.cjs': 'module.exports = 3;\n', 'README.md': 'x\n' });
  assert.match(said, /^Nothing to compare: since [0-9a-f]{7} no file changed that the checks load, start or read, and nothing that asks them\.\n$/); assert.equal(status, 0); assert.equal(summary, '');
});

test('one that lost an answer is red, also where its description answers for the file', () => {
  const { status, said } = ci({ [READER]: BEFORE[READER].replace('(false)', '(/loud S/.test(text))') }, { body: `${HEAD}${READER}: ${WHY}` });
  assert.match(said, /^Compared with main, as repo\/scripts\/reader\.cjs changed, which the checks load, start or read\.$/m); assert.match(said, /LOST \d+ with loud \(check: shell\): \["loud X"\]/); assert.equal(status, 1);
});

test('one that changed a spelling file without a new case is red until its description says why, and the summary names it', () => {
  const now = { [SECOND]: 'module.exports = 1; // a word\n' }; const without = ci(now, { body: 'Closes nothing.' });
  assert.match(without.said, /changed with no new case: 1 \(repo\/scripts\/second\.cjs\)/); assert.match(without.said, /^- repo\/scripts\/second\.cjs \(reads how a command is spelled, and changed with no new case\): NOT ANSWERED, no line names it$/m);
  assert.match(without.said, /Add a line for each under a "## Compare with main" heading in the pull request's description:\n {2}repo\/scripts\/second\.cjs: </); assert.equal(without.status, 1); assert.match(without.summary, /second\.cjs[^\n]*NOT ANSWERED/);
  const line = ci(now, { body: `${HEAD}- **\`${SECOND}\`:** ${WHY}\r\n` }); assert.match(line.said, new RegExp(`second\\.cjs \\([^)]*\\): ${WHY}$`, 'm')); assert.ok(line.summary.includes(WHY)); assert.equal(line.status, 0);
  const added = ci({ ...now, [CASES]: forms([...FORMS, 'new; X']) }); assert.match(added.said, /\(1 new\)[^]*no new case: 0\./); assert.equal(added.status, 0); assert.equal(added.summary, '');
});

test('a merge train starts no comparison, and a branch that only lists one is compared', () => {
  const loose = { [READER]: BEFORE[READER].replace('(false)', '(/loud S/.test(text))') };
  const listed = head => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #5 | \`${head}\` | RISKY | x |\n`;
  const run = board => ci(loose, { prepare() { const head = git('rev-parse', 'HEAD'); if (board) { git('checkout', '-q', '--detach', 'base'); git('merge', '-q', '--no-ff', '-m', `Merge train: board #5 at ${head.slice(0, 12)}`, head); } return listed(head); } });
  const train = run(true); assert.match(train.said, /^A merge train: each member was compared in its own pull request\.$/m); assert.doesNotMatch(train.said, /LOST/); assert.equal(train.status, 0);
  const other = run(false); assert.match(other.said, /LOST/); assert.equal(other.status, 1);
});

test('a checkout that has no main to compare with is red and says why', () => {
  const { status, said } = ci({ [READER]: changed }, { prepare: () => git('checkout', '-q', '--detach', git('commit-tree', 'HEAD^{tree}', '-m', 'alone')) });
  assert.match(said, /^The checks could not be compared with main: DIFF_BASE HEAD\^1 is not a commit in this checkout; fetch full history/m); assert.equal(status, 1);
});

test('the job reads only, holds no secret, and the required check waits for it', () => {
  assert.match(JOB, /^ {4}permissions:\n {6}contents: read\n {4}steps:$/m); assert.doesNotMatch(JOB, /secrets\.|github\.token|write/); assert.doesNotMatch(JOB, /^ {4}(?:if|needs|continue-on-error):/m);
  const text = read('.github/workflows/validate.yml'); assert.match(workflowJobs(text).get('validate'), /needs: \[[^\]]*\bcompare-checks\b/); assert.ok(gateCommands(text).every(command => !command.includes('toolkit-compare')), 'it runs once');
});

// Whatever a spelling file loads reads a command's words too, unless the table says why not.
test('the shell table lists each file that reads how a command is spelled, or says why it is none', () => {
  const { beside, spelled } = require('./decisions/shell.cjs'); const known = [...spelled, ...Object.keys(beside)]; const nodes = loads(spelled);
  const named = fs.readdirSync(path.join(ROOT, 'repo/scripts')).filter(name => /^toolkit-shell-.*\.cjs$/.test(name)).map(name => `repo/scripts/${name}`); assert.ok(named.length > 3 && spelled.length > named.length);
  const needed = new Set([...named, ...spelled.flatMap(file => [...nodes.get(file).loads])]); assert.deepEqual([...needed].filter(file => !known.includes(file)), [], 'in neither'); assert.deepEqual(Object.keys(beside).filter(file => !needed.has(file)), [], 'no longer loaded');
  assert.deepEqual(known.filter((file, at) => known.indexOf(file) !== at || !fs.existsSync(path.join(ROOT, file))), []); for (const [file, why] of Object.entries(beside)) assert.ok(why.split(' ').length >= 5, file);
});
