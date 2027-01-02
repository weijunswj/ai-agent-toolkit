'use strict';

// The CI job that compares a pull request's checks with main's (repo/scripts/toolkit-compare-job.cjs): its own command, as the workflow
// runs it, in a repository that holds a copy of the job, of all it loads and of made-up checks, S being the command to stop.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, board, forms, home, listed, reader, repository, table } = require('./toolkit-compare-main-support.cjs');
const { gateCommands, workflowJobs } = require('../scripts/ci-test-shards.cjs');
const { SCOPE, TreeReader, graph } = require('../scripts/toolkit-hook-graph.cjs');
const { save, savedBody } = require('../scripts/toolkit-train-descriptions.cjs');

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

let root; const summary = path.join(home, 'summary.md'); const RUNNER_TEMP = path.join(home, 'runner'); fs.mkdirSync(RUNNER_TEMP);
const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
// Runs the command of the workflow's job with the values the workflow gives it, on one commit upon main's. `prepare` may then move HEAD,
// and gives the body where the body depends on it.
function ci(now, { body = '', event = 'pull_request', prepare = () => body, members } = {}) {
  if (!root) { root = repository({ before: BEFORE }); git('branch', 'base'); } git('checkout', '-q', '-f', '-B', 'change', 'base'); fs.rmSync(summary, { force: true });
  for (const [file, text] of Object.entries(now)) fs.writeFileSync(path.join(root, file), text); git('add', '-A'); git('commit', '-qm', 'the change'); body = prepare(); fs.rmSync(path.join(RUNNER_TEMP, 'toolkit-train-descriptions.json'), { force: true }); if (members) save({ environment: { PR_BODY: body, RUNNER_TEMP }, out: { write() {} }, readIssue: members });
  const [, command] = /^ {8}run: node (repo\/scripts\/toolkit-compare-job\.cjs)$/m.exec(JOB); const [, base] = /^ {10}DIFF_BASE: (\S+)$/m.exec(JOB);
  const { status, stdout, stderr } = spawnSync(process.execPath, [command], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules'), DIFF_BASE: base, PR_BODY: body, GITHUB_EVENT_NAME: event, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP } });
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

// Its member's own checks may be older than this job, so nobody would have seen what it lost.
test('a merge train is compared: a loss is red, and a difference is named in the summary and owes no line', () => {
  const run = (now, boards = true, members = undefined) => ci(now, { members, prepare() { const head = git('rev-parse', 'HEAD'); if (boards) { git('checkout', '-q', '--detach', 'base'); board(git, 5, head); } return listed([5, head]); } });
  const loose = run({ [READER]: BEFORE[READER].replace('(false)', '(/loud S/.test(text))') }); assert.match(loose.said, /LOST \d+ with loud/); assert.equal(loose.status, 1);
  const now = { [SECOND]: 'module.exports = 1; // a word\n' }; const train = run(now, true, () => ({ body: `${HEAD}${SECOND}: ${WHY}` })); assert.equal(train.status, 0, train.said);
  assert.match(train.summary, /^- repo\/scripts\/second\.cjs \(reads how[^)]*\): not asked of a merge train, whose members answered for it in their own descriptions$/m);
  // Green as well, and the member is named: where its description says nothing, could not be read, or the step that reads it did not run.
  for (const [members, why] of [[() => ({ body: '' }), '#5,'], [() => { throw new Error('GitHub answered 502'); }, '#5 (the description of #5 could not be read: GitHub answered 502),'], [undefined, '#5 (the description of #5 could not be read: ENOENT']]) { const { status, summary } = run(now, true, members); assert.equal(status, 0); assert.ok(summary.includes(`but NOT ANSWERED by ${why}`), summary); }
  const other = run(now, false); assert.match(other.said, /second\.cjs[^\n]*NOT ANSWERED/); assert.equal(other.status, 1, 'a branch that only lists a member');
});

test('a run that something it loads ends, or whose work goes away, is never a pass', () => {
  // The end of the workers, which the comparison waits for, never comes, and nothing else keeps the program open.
  const gone = "require('node:worker_threads').Worker.prototype.terminate = function () { this.unref(); return new Promise(() => {}); };\n";
  const late = "process.once('beforeExit', () => { throw new Error('late'); });\n";
  for (const [what, head] of [['ended with 0', 'process.exit(0);\n'], ['ended with 0 a little later', 'setTimeout(() => process.exit(0), 20);\n'], ['nothing keeps it open', gone], ['it breaks behind a good answer', late]]) { const { status, said } = ci({ [TABLE]: head + BEFORE[TABLE].replace('asks: []', `asks: ['${TABLE}']`) }, { body: `${HEAD}${TABLE}: ${WHY}` }); assert.equal(status, 1, `${what}: ${said}`); if (head === gone) assert.match(said, /texts read(?![^]*Nothing)/); if (head === late) assert.match(said, /Only a comment changed[^]*Error: late/); }
});

test('a checkout that has no main to compare with is red and says why', () => {
  const { status, said } = ci({ [READER]: changed }, { prepare: () => git('checkout', '-q', '--detach', git('commit-tree', 'HEAD^{tree}', '-m', 'alone')) });
  assert.match(said, /^The checks could not be compared with main: DIFF_BASE HEAD\^1 is not a commit in this checkout; fetch full history/m); assert.equal(status, 1);
});

test('the descriptions of a train are read once, before the checks are, and what was not read says so', () => {
  const body = listed([5, 'a'.repeat(40)], [6, 'b'.repeat(40)]); const environment = { RUNNER_TEMP, PR_BODY: body }; let said = ''; const out = { write: text => { said += text; } };
  const read = (one, more = {}) => { said = ''; save({ environment: { ...environment, ...more }, out, readIssue: one }); return [5, 6].map(pr => { try { return savedBody(pr, environment); } catch (error) { return error; } }); };
  assert.deepEqual(read(pr => ({ body: `of ${pr}` })), ['of 5', 'of 6']); assert.match(said, /2 of the train's 2 members\.\n$/);
  const [first, second] = read(pr => { if (pr === 6) throw new Error('GitHub answered 404'); return { body: '' }; }); assert.equal(first, '', 'an empty one is read'); assert.equal(second.message, 'GitHub answered 404'); assert.match(said, /1 of the train's 2 members; not read: #6\.\n$/);
  // What an earlier run left in the folder never answers, nor does a list that the page does not show.
  for (const PR_BODY of ['', `<!--\n${body}\n-->`]) { const left = read(() => assert.fail('nothing is read'), { PR_BODY }); assert.ok(left.every(one => one.message === 'the step before did not read it')); assert.match(said, /lists no merge train/); }
  fs.writeFileSync(path.join(RUNNER_TEMP, 'toolkit-train-descriptions.json'), '{'); assert.throws(() => savedBody(5, environment), SyntaxError); assert.throws(() => savedBody(5, {}), /only a CI run reads it/);
});

// The token stands in the one step that loads none of the checks, and it may read nothing but what anybody can.
test('the job reads only, no step that loads the checks holds the token, and the required check waits for it', () => {
  assert.match(JOB, /^ {4}permissions:\n {6}contents: read\n {4}steps:$/m); assert.doesNotMatch(JOB, /secrets\.|write/); assert.doesNotMatch(JOB, /^ {4}(?:if|needs|continue-on-error):/m);
  const text = read('.github/workflows/validate.yml'); assert.match(workflowJobs(text).get('validate'), /needs: \[[^\]]*\bcompare-checks\b/); assert.ok(gateCommands(text).every(command => !command.includes('toolkit-compare')), 'it runs once');
  const holds = job => job.split(/^ {6}- /m).filter(step => step.includes('github.token')).map(step => /run: (.*)/.exec(step)[1]); const reads = 'node repo/scripts/toolkit-train-descriptions.cjs';
  assert.deepEqual(holds(JOB), [reads]); assert.deepEqual(holds(workflowJobs(text).get('gate')), ['node repo/scripts/ci-validate-route.cjs legs validate', reads]);
});

// Whatever a spelling file loads reads a command's words too, unless the table says why not.
test('the shell table lists each file that reads how a command is spelled, or says why it is none', () => {
  const { beside, spelled } = require('./decisions/shell.cjs'); const nodes = loads(spelled); const files = [...fs.readdirSync(path.join(ROOT, 'repo/scripts')).map(name => `repo/scripts/${name}`), ...Object.keys(beside).filter(file => file.startsWith('skills/') && fs.existsSync(path.join(ROOT, file)))]; assert.ok(spelled.length > 3 && files.length > 3);
  // What is wrong with the two lists, by file, where the folder holds these files.
  const wrong = (lists, there) => {
    const known = [...lists.spelled, ...Object.keys(lists.beside)]; const needed = new Set([...there.filter(file => /\/toolkit-shell-[^/]*\.cjs$/.test(file)), ...lists.spelled.flatMap(file => [...nodes.get(file).loads])]);
    return [...[...needed].filter(file => !known.includes(file)).map(file => `${file} is in neither list`), ...Object.keys(lists.beside).filter(file => !needed.has(file)).map(file => `${file} is no longer loaded`),
      ...known.filter((file, at) => known.indexOf(file) !== at).map(file => `${file} stands twice`), ...known.filter(file => !there.includes(file)).map(file => `${file} is not there`), ...Object.entries(lists.beside).filter(([, why]) => why.split(' ').length < 5).map(([file]) => `${file} has no reason`)];
  };
  assert.deepEqual(wrong({ beside, spelled }, files), []);
  const made = 'repo/scripts/toolkit-shell-quotes.cjs'; const more = [...files, made]; const why = 'holds the words of a message, never a command';
  assert.deepEqual(wrong({ beside, spelled }, more), [`${made} is in neither list`]); assert.deepEqual(wrong({ beside: { ...beside, [made]: why }, spelled }, more), [], 'listed with its reason');
  assert.deepEqual(wrong({ beside: { ...beside, [made]: 'no command' }, spelled }, more), [`${made} has no reason`]); assert.deepEqual(wrong({ beside: { ...beside, [made]: why }, spelled }, files), [`${made} is no longer loaded`, `${made} is not there`]);
});
