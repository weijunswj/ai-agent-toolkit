'use strict';

// For the tests of repo/scripts/toolkit-compare-main.cjs: small made-up readers in a repository of their own. Main's is
// committed, the changed one stands in the working tree. S is the command to stop. Both readers answer every case of the
// made-up tests alike unless a test says so, so only a joined text can show what was lost.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { quietGit } = require('./support/quiet-git.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { main } = require('../scripts/toolkit-compare-main.cjs');
const { main: runJob } = require('../scripts/toolkit-compare-job.cjs');
const { SCOPE } = require('../scripts/toolkit-hook-graph.cjs');

const TABLE = 'repo/tests/decisions/made-up.cjs'; const CASES = 'repo/tests/made-up.test.cjs'; const READER = 'repo/scripts/reader.cjs';
const reader = (passes = 'false') => `module.exports = text => (/\\bS\\b/.test(text) && !(${passes}) ? 'r' : 'p');\n`;
// One check of a table, as code; `table` takes the first by itself and any others as `more`.
const entry = ({ check = 'check', kind = check, file = READER, texts = 150, settings = ['shell'], ask = "text => reader(text.replaceAll('X', 'S'))", open = `const reader = require('../../scripts/${file.split('/').at(-1)}'); return ${ask};`, ...data } = {}) => `{ ...${JSON.stringify({ name: check, kind, file, texts, settings, ...data })}, open() { ${open} } }`;
const table = ({ name = 'made-up', cases = { [CASES]: ['FORMS'] }, meant = [], asks = [], unasked = [], more = [], spelled = [], ...first } = {}) => `module.exports = { name: '${name}', cases: ${JSON.stringify(cases)}, asks: ${JSON.stringify(asks)}, unasked: ${JSON.stringify(unasked)}, ${spelled.length ? `spelled: ${JSON.stringify(spelled)}, ` : ''}readers: [${[first, ...more].map(entry).join(', ')}], meant: ${JSON.stringify(meant)} };\n`;
const FORMS = ['loud say X', 'ls; X', "wrap 'X'", '(ls; X)', 'if ls; then X; fi', 'X && ls -l', "say 'a b' | X"];
const forms = (list = FORMS) => `const FORMS = ${JSON.stringify(list.map(form => ['r', form]))};\n`;

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-main-test-')); const scratch = path.join(home, 'tmp'); fs.mkdirSync(scratch);
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = scratch; // so that a scratch folder left behind is seen
test.after(() => removeTempFolder(home));
let made = 0; let committed = null;
// A repository whose first commit holds `before`, with `now` written over it. Its reader is never the same file on both sides.
function repository({ before = {}, now = {} }) {
  const root = path.join(home, `r${made += 1}`); const isPlain = !Object.keys(before).length; const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); };
  const write = files => { for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); if (text === null) fs.rmSync(path.join(root, file), { force: true }); else fs.writeFileSync(path.join(root, file), text.replaceAll('{root}', root.replaceAll('\\', '/'))); } };
  if (isPlain && committed) fs.cpSync(committed, root, { recursive: true });
  else { fs.mkdirSync(root); git('init', '-q', '--template='); quietGit(root); write({ [READER]: reader(), [CASES]: forms(), [TABLE]: table(), ...before }); git('add', '.'); git('commit', '-qm', 'main'); }
  if (isPlain && !committed) { committed = path.join(home, 'committed'); fs.cpSync(root, committed, { recursive: true }); }
  write({ [READER]: `${before[READER] ?? reader()}// changed\n`, ...now });
  return root;
}
// The same with the change committed, as CI checks out a pull request: main is the first parent of HEAD.
function pullRequest(files) {
  const root = repository(files); for (const args of [['add', '-A'], ['commit', '-q', '--allow-empty', '-m', 'the change']]) { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); }
  return root;
}
// The CI job on such a pull request, whose reader is main's own unless `now` says otherwise. `prepare` may move HEAD and then gives the body.
// `pulls`: the descriptions of a train's members by their numbers.
async function job({ before = {}, now = {}, body = '', event = 'pull_request', base = 'HEAD^1', prepare = () => body, pulls = {} }) {
  let said = ''; const run = async (root, more) => ({ code: await runJob({ root, out: { write: text => { said += text; } }, environment: { GITHUB_EVENT_NAME: event, ...more }, readPull: number => { if (pulls[number] instanceof Error) throw pulls[number]; return pulls[number] ?? ''; } }), said }); if (event !== 'pull_request') return run('/none', {});
  const root = pullRequest({ before: { [SCOPE]: '{}', [TABLE]: table({ texts: 'cases' }), ...before }, now: { [READER]: before[READER] ?? reader(), ...now } });
  const git = (...args) => { const ran = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }); assert.equal(ran.status, 0, ran.stderr); return ran.stdout.trim(); };
  return run(root, { PR_BODY: prepare(git, root), DIFF_BASE: base });
}
// The body of a merge train, and the commit that boards one of its members.
const listed = (...rows) => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${rows.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | x |\n`).join('')}`;
const board = (git, pr, head) => git('merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head);
async function compare(files, ...options) {
  let said = ''; const code = await main(['--base', 'HEAD', '--workers', '1', ...options], { root: repository(files), out: { write: text => { said += text; } } });
  assert.deepEqual(fs.readdirSync(scratch), [], 'the scratch copy of main is gone');
  return { code, said: said.replace(/main [0-9a-f]{7},/, 'main <base>,') };
}

module.exports = { CASES, FORMS, READER, TABLE, board, compare, forms, home, job, listed, pullRequest, reader, repository, scratch, table };
