'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The list of files setup compares an installed copy by (toolkit-installed-files.cjs). First how its reader finds the
// files: each way is found, or stops the version bump. A file it left out in silence would be one that setup calls
// current while it is damaged. Then what the comparison says about a copy, for both apps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { LIST_REL_PATH, installedProblems, listFor, listProblem, packageFiles } = require('../scripts/toolkit-installed-files.cjs');
const codex = require('../scripts/setup-codex-toolkit-plugin.cjs');
const claude = require('../scripts/setup-claude-toolkit-plugin.cjs');
const { SHARED_FOLDERS, addRunningFiles, placeCopy } = require('./support/installed-copy.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const SCOPE = 'repo/contracts/hooks/hook-scope.json';
const put = (root, rel, text = '') => { const file = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const drop = (root, rel) => fs.rmSync(path.join(root, ...rel.split('/')), { recursive: true, force: true });
const MODULE = "const { createRequire } = require('node:module');";
const PATH = "const path = require('node:path');";
const CHILD = "const { execSync, fork, spawn } = require('node:child_process'); const path = require('node:path');";
const STOPS = 'stops';
// [the code of a/main.cjs, what it loads beside itself, or STOPS]. main: what the older reader, which knew one
// spelling only, said: 'found', 'stopped', or 'missed' where it left a file out without a word.
const FORMS = [
  ["require('./b.cjs');", ['a/b.cjs'], 'found'],
  ['require("./b.cjs");', ['a/b.cjs'], 'missed'],
  ['require(`./b.cjs`);', ['a/b.cjs'], 'missed'],
  ["require( './b.cjs' );", ['a/b.cjs'], 'missed'],
  ["require('./b');", ['a/b.cjs'], 'stopped'],
  ["module.require('./b.cjs');", ['a/b.cjs'], 'found'],
  [`${PATH} require(path.join(__dirname, 'b.cjs'));`, ['a/b.cjs'], 'missed'],
  ["const NAME = './b.cjs'; require(NAME);", ['a/b.cjs'], 'missed'],
  ["import('./b.cjs');", ['a/b.cjs'], 'missed'],
  // A second load behind the first, one that only runs later, and one that loads a file of its own.
  ["require('./b.cjs'); require(\"./c.cjs\");", ['a/b.cjs', 'a/c.cjs'], 'missed'],
  ["const later = () => require(\"./b.cjs\");", ['a/b.cjs'], 'missed'],
  ["require('./deep.cjs');", ['a/deep.cjs', 'a/b.cjs'], 'missed'],
  // A file that is no script.
  ["require('./data.json');", ['a/data.json'], 'found'],
  ["require('./b.cjs'); require(\"./data.json\");", ['a/data.json', 'a/b.cjs'], 'missed'],
  ["require('./deep-data.cjs');", ['a/deep-data.cjs', 'a/data.json'], 'found'],
  ["require('./native.node');", ['a/native.node'], 'found'],
  // A file it starts with node, and one that a started file loads.
  [`${CHILD} fork(path.join(__dirname, 'b.cjs'));`, ['a/b.cjs'], 'missed'],
  [`${CHILD} spawn(process.execPath, [path.join(__dirname, 'deep.cjs')]);`, ['a/deep.cjs', 'a/b.cjs'], 'missed'],
  [`${CHILD} spawn(process.execPath, ['--require', path.join(__dirname, 'c.cjs'), path.join(__dirname, 'b.cjs')]);`, ['a/b.cjs', 'a/c.cjs'], 'missed'],
  // Which file cannot be told from the code.
  ["require('./data');", STOPS, 'stopped'],
  ["require('./gone.json');", STOPS, 'stopped'],
  ["import('./data.json', { with: { type: 'json' } });", STOPS, 'missed'],
  [`${CHILD} spawn(process.execPath, [process.argv[2]]);`, STOPS, 'missed'],
  [`${CHILD} execSync('node a/b.cjs');`, STOPS, 'missed'],
  [`${CHILD} const start = { command: process.execPath, args: [path.join(__dirname, 'b.cjs')] };`, STOPS, 'missed'],
  ["const { Worker } = require('node:worker_threads'); new Worker(process.argv[2]);", STOPS, 'missed'],
  [`${MODULE} createRequire(__filename)('./b.cjs');`, STOPS, 'missed'],
  ["const load = require; load('./b.cjs');", STOPS, 'missed'],
  ["['./b.cjs', './c.cjs'].map(require);", STOPS, 'missed'],
  ["for (const name of ['b', 'c']) require(`./${name}.cjs`);", STOPS, 'missed'],
  ["let name = './b.cjs'; if (process.argv[2]) name = './c.cjs'; require(name);", STOPS, 'missed'],
  ["require('./b.cjs'); require(process.env.EXTRA);", STOPS, 'missed'],
  ["require('./b.cjs'); require(\"./gone.cjs\");", STOPS, 'missed'],
];

const folders = [];
test.after(() => { for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true }); });
function temp() {
  folders.push(fs.mkdtempSync(path.join(os.tmpdir(), 'installed-files-')));
  return folders.at(-1);
}
const scopeText = (more = {}) => JSON.stringify({ hook_files: {}, dynamic_requires: [], dynamic_spawns: [], package_entries: [{ file: 'a/main.cjs', reason: 'test' }], ...more });
function tree(code) {
  const root = temp();
  for (const [name, text] of [['main.cjs', code], ['b.cjs', ''], ['c.cjs', ''], ['deep.cjs', 'require("./b.cjs");'],
    ['data.json', '{}'], ['native.node', ''], ['deep-data.cjs', "require('./data.json');"]]) put(root, `a/${name}`, `${text}\n`);
  put(root, SCOPE, scopeText());
  return root;
}
const loadsOf = root => [...packageFiles(root).files].filter(rel => rel !== SCOPE).sort();

for (const [code, loads] of FORMS) {
  test(`${loads === STOPS ? 'stops at' : 'finds'}: ${code}`, () => {
    const root = tree(code);
    if (loads === STOPS) assert.throws(() => loadsOf(root), /^GraphError: a\/(?:main\.cjs: .|gone\.\w+, reached through a\/main\.cjs)/);
    else assert.deepEqual(loadsOf(root), ['a/main.cjs', ...loads].sort());
  });
}

test('a load that cannot be told is named in the file it is in, also behind another file', () => {
  const root = tree('require("./b.cjs");');
  put(root, 'a/b.cjs', 'require(process.env.EXTRA);\n');
  assert.throws(() => packageFiles(root), /^GraphError: a\/b\.cjs: require\(process\.env\.EXTRA\) cannot be followed/);
  drop(root, 'a/main.cjs');
  assert.throws(() => packageFiles(root), /a\/main\.cjs.* is missing$/);
});

test('a start that the scope file explains passes with the files it lists, and any other stops', () => {
  const root = tree(`${CHILD} const start = { command: process.execPath, args: [path.join(__dirname, 'b.cjs')] };`);
  const site = 'process.execPath held as a value ({command:process.execPath) starts node with a script the check cannot follow';
  const explain = item => () => { put(root, SCOPE, scopeText({ dynamic_spawns: [{ file: 'a/main.cjs', sites: [site], loads: [], ...item }] })); return loadsOf(root); };
  assert.deepEqual(explain({ loads: ['a/b.cjs'] })(), ['a/b.cjs', 'a/main.cjs']);
  assert.throws(explain({}), /starts a\/b\.cjs, which dynamic_spawns does not list$/);
  assert.throws(explain({ sites: ['another'] }), /declares another, but the check finds process\.execPath held/);
  assert.throws(explain({ file: 'a/c.cjs' }), /cannot be followed and dynamic_spawns does not declare it/);
});

test('what only looks like a load is not one', () => {
  assert.deepEqual(loadsOf(tree("// require('./b.cjs')\nconst text = \"require('./b.cjs')\"; require('node:fs');")), ['a/main.cjs']);
});

test('without the entries that setup itself starts from there is no list', () => {
  const root = tree('');
  for (const entries of [undefined, [], [{ reason: 'no file' }], [{ file: '../outside.cjs' }], 'a/main.cjs']) {
    put(root, SCOPE, scopeText({ package_entries: entries }));
    assert.throws(() => packageFiles(root), /no readable package_entries/, JSON.stringify(entries));
  }
  drop(root, SCOPE);
  assert.throws(() => packageFiles(root), /hook-scope\.json is missing/);
});

// Node itself is the second opinion: whatever it loads for a hook or for setup must be on the list.
test('every file node loads for the session start and for setup is on the list', () => {
  const entries = ['toolkit-local-bridge', 'toolkit-codex-session-start', 'toolkit-agent-control', 'setup-toolkit-core', 'setup-codex-toolkit-plugin', 'setup-claude-toolkit-plugin'];
  const code = `for (const name of ${JSON.stringify(entries)}) require('./repo/scripts/' + name + '.cjs'); console.log(JSON.stringify(Object.keys(require.cache)));`;
  const run = spawnSync(process.execPath, ['-e', code], { cwd: repoRoot, encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  const loaded = JSON.parse(run.stdout).map(file => path.relative(fs.realpathSync.native(repoRoot), fs.realpathSync.native(file)).split(path.sep).join('/'));
  assert.ok(loaded.length > 60, `${loaded.length} files`);
  const { files } = listFor(repoRoot);
  assert.deepEqual(loaded.filter(rel => !files.includes(rel)), []);
});

// A source with the list its code asks for now, and an installed copy of it.
let source;
function copies(app, options) {
  if (!source) addRunningFiles(source = temp());
  const installed = placeCopy(source, temp(), SHARED_FOLDERS);
  if (app === 'Codex') codex.prepareInstalledSessionStart(installed, options);
  return installed;
}
const APPS = {
  Codex: (installed, options) => codex.verifyInstalledCacheFreshness(installed, source, options).map(line => line.replace('ai-agent-toolkit@ai-agent-toolkit-local ', '')),
  Claude: installed => claude.evaluateClaudeToolkitPluginState([{ id: 'ai-agent-toolkit@ai-agent-toolkit-local', version: JSON.parse(fs.readFileSync(path.join(source, '.claude-plugin/plugin.json'), 'utf8')).version, scope: 'user', enabled: true, projectPath: source, installPath: installed }], { repoRoot: source }).errors,
};

for (const [app, problems] of Object.entries(APPS)) {
  test(`${app}: a damaged or lost file of the installed copy is named, whichever file it is`, () => {
    const installed = copies(app);
    // Setup writes these two for Codex on Windows and checks them by themselves.
    const { files } = JSON.parse(fs.readFileSync(path.join(source, ...LIST_REL_PATH.split('/')), 'utf8'));
    const compared = files.filter(rel => app === 'Claude' || rel !== '.codex-plugin/hooks/hooks.json');
    const ours = found => found.filter(line => !/session-start-runtime/.test(line));
    assert.deepEqual(ours(problems(installed)), []);
    // Files a session start loads that neither of the two old lists had.
    for (const name of ['toolkit-canonical-path', 'toolkit-update-marker', 'toolkit-update-lock', 'toolkit-managed-block']) assert.ok(compared.includes(`repo/scripts/${name}.cjs`), name);
    const unnamed = words => { const found = problems(installed); return compared.filter(rel => !found.includes(`installed plugin cache is ${words} repo file: ${rel}`)); };
    for (const rel of compared) fs.appendFileSync(path.join(installed, ...rel.split('/')), ' ');
    assert.deepEqual(unnamed('stale for'), []);
    // Without its manifest the copy has no version, which each setup says before it compares files.
    const lost = compared.filter(rel => !/^\.(?:claude|codex)-plugin\/plugin\.json$/.test(rel));
    for (const rel of lost) drop(installed, rel);
    assert.deepEqual(unnamed('missing').filter(rel => lost.includes(rel)), []);
  });
}

// The places where the comparison lets something through or calls it the same, each with inputs that meet its
// condition and must still be named. `main`: what the two setups said before they had this list, tried on whole
// copies: 'named' by both, 'missed' by one or both, 'stopped' by an error with no answer, '-' for a place main did not
// have or an input not tried there. NEW is a loaded file the two old lists lacked, OLD one they had.
const NEW = 'repo/scripts/toolkit-canonical-path.cjs';
const OLD = 'repo/scripts/toolkit-agent-control.cjs';
const CI = 'repo/contracts/ci/budgets.json';
const GUIDE = 'skills/guide/SKILL.md';
const SMALL = [NEW, OLD, GUIDE, 'skills/guide/ci/notes.md', '.codex-plugin/hooks/hooks.json', 'repo/contracts/rules.md'];
const smallList = (more = {}) => JSON.stringify({ note: '', folders: ['.codex-plugin', 'repo/contracts', 'skills'], except: ['repo/contracts/ci'], files: [LIST_REL_PATH, ...SMALL], ...more });
const git = (root, ...args) => { const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(run.status, 0, run.stderr); };
const both = (pair, act) => pair.forEach(act);
const unreadable = (t, method, file) => { const real = fs[method]; t.mock.method(fs, method, (target, ...rest) => { if (String(target) === file) throw Object.assign(new Error('no access'), { code: 'EACCES' }); return real(target, ...rest); }); };
const TABLE = [
  // Nothing is said about a file that both copies lack and Git no longer tracks: the source dropped it on purpose.
  ['dropped on purpose', (t, [source, installed]) => { git(source, 'rm', '-qf', NEW); drop(installed, NEW); }, [], '-'],
  ['lost from both', (t, pair) => both(pair, root => drop(root, NEW)), [`repo and installed plugin cache are both missing file: ${NEW}`], 'missed'],
  ['one dropped, a second lost', (t, [source, installed]) => { git(source, 'rm', '-qf', NEW); drop(installed, NEW); both([source, installed], root => drop(root, OLD)); }, [`repo and installed plugin cache are both missing file: ${OLD}`], 'named'],
  ['dropped, still installed', (t, [source]) => git(source, 'rm', '-qf', NEW), [`installed plugin cache contains stale file absent from repo: ${NEW}`], 'missed'],
  ['lost, and no Git to ask', (t, pair) => { drop(pair[0], '.git'); both(pair, root => drop(root, NEW)); }, [`repo and installed plugin cache are both missing file: ${NEW}`], 'missed'],
  ['lost, and only another repository around it', (t, pair) => { drop(pair[0], '.git'); git(path.dirname(pair[0]), 'init', '-q'); both(pair, root => drop(root, NEW)); }, [`repo and installed plugin cache are both missing file: ${NEW}`], 'missed'],
  // Nothing is said about repo/contracts/ci, which only this repository's own CI reads.
  ['a CI file differs', (t, [, installed]) => put(installed, CI, 'other'), [], 'missed'],
  ['a CI file that a script loads differs', (t, pair) => { both(pair, root => put(root, LIST_REL_PATH, smallList({ files: [LIST_REL_PATH, ...SMALL, CI] }))); put(pair[1], CI, 'other'); }, [`installed plugin cache is stale for repo file: ${CI}`], 'missed'],
  ['another folder named ci', (t, [, installed]) => put(installed, 'skills/guide/ci/notes.md', 'other'), ['installed plugin cache is stale for repo file: skills/guide/ci/notes.md'], 'missed'],
  ['a folder whose name starts the same', (t, [, installed]) => put(installed, 'repo/contracts/ci-more/a.json', '{}'), ['installed plugin cache contains stale file absent from repo: repo/contracts/ci-more/a.json'], 'missed'],
  // A folder that is not there gives no files of its own.
  ['a whole folder gone', (t, [, installed]) => drop(installed, 'skills'), [`installed plugin cache is missing repo file: ${GUIDE}`, 'installed plugin cache is missing repo file: skills/guide/ci/notes.md'], 'named'],
  ['a file in place of the folder, and a file newer than the list', (t, [source, installed]) => { put(source, 'skills/new/SKILL.md', 'new'); drop(installed, 'skills'); put(installed, 'skills'); }, [`installed plugin cache is missing repo file: ${GUIDE}`, 'installed plugin cache is missing repo file: skills/guide/ci/notes.md', 'installed plugin cache is missing repo file: skills/new/SKILL.md'], 'stopped'],
  ['a folder that cannot be read', (t, [, installed]) => unreadable(t, 'readdirSync', path.join(installed, 'skills')), ['installed plugin cache folder cannot be read: skills (EACCES)'], 'stopped'],
  ['a link to a folder with other files', (t, [, installed]) => { const other = temp(); put(other, 'guide/SKILL.md', 'other'); drop(installed, 'skills'); fs.symlinkSync(other, path.join(installed, 'skills'), 'junction'); }, [`installed plugin cache is stale for repo file: ${GUIDE}`, 'installed plugin cache is missing repo file: skills/guide/ci/notes.md'], '-'],
  // Nothing is said about a script that nothing loads, but a file too many in a folder compared whole is named.
  ['a script nothing loads', (t, [, installed]) => put(installed, 'repo/scripts/old.cjs'), [], 'missed'],
  ['a skill too many', (t, [, installed]) => put(installed, 'skills/old/SKILL.md'), ['installed plugin cache contains stale file absent from repo: skills/old/SKILL.md'], '-'],
  // Two files are the same only when both are plain files with the same bytes.
  ['damaged', (t, [, installed]) => put(installed, NEW, 'other'), [`installed plugin cache is stale for repo file: ${NEW}`], 'missed'],
  ['two damaged', (t, [, installed]) => { put(installed, NEW, 'other'); put(installed, OLD, ''); }, [`installed plugin cache is stale for repo file: ${OLD}`, `installed plugin cache is stale for repo file: ${NEW}`], 'missed'],
  ['a folder in place of the file', (t, [, installed]) => { drop(installed, NEW); put(installed, `${NEW}/x`); }, [`installed plugin cache entry is not a regular file that can be read: ${NEW}`], 'missed'],
  ['the installed file cannot be read', (t, [, installed]) => unreadable(t, 'readFileSync', path.join(installed, ...NEW.split('/'))), [`installed plugin cache entry is not a regular file that can be read: ${NEW}`], 'missed'],
  ['neither file can be read', (t, pair) => { const real = fs.readFileSync; t.mock.method(fs, 'readFileSync', (file, ...rest) => { if (String(file).endsWith('toolkit-canonical-path.cjs')) throw Object.assign(new Error('no access'), { code: 'EACCES' }); return real(file, ...rest); }); return pair; }, [`repo entry is not a regular file that can be read: ${NEW}`], 'missed'],
  // Without a list there is nothing to compare by, which is never "current".
  ...[['no list', null], ['a list that is no JSON', '{'], ['a list with no folders', smallList({ folders: [] })], ['a list that lacks itself', smallList({ files: SMALL })], ['a list that leads outside', smallList({ files: [LIST_REL_PATH, '../x'] })]]
    .map(([name, text]) => [name, (t, pair) => both(pair, root => (text === null ? drop(root, LIST_REL_PATH) : put(root, LIST_REL_PATH, text))), /^the source's list of its files cannot be read, so the installed plugin cache cannot be compared: /, '-']),
];
for (const [name, change, expected] of TABLE) {
  test(`compared: ${name}`, t => {
    const parent = temp();
    const pair = ['source', 'installed'].map(half => path.join(parent, half));
    for (const root of pair) { put(root, LIST_REL_PATH, smallList()); for (const rel of [...SMALL, CI]) put(root, rel, `${rel}\n`); }
    git(pair[0], 'init', '-q'); git(pair[0], 'add', '-A');
    assert.deepEqual(installedProblems(...pair), []);
    change(t, pair);
    const found = installedProblems(...pair);
    if (expected instanceof RegExp) { assert.equal(found.length, 1); assert.match(found[0], expected); } else assert.deepEqual(found, expected);
  });
}

// On Windows setup writes the hooks file of a Codex copy, so the comparison leaves that one to a check of its own.
// PowerShell is only named here, so on another system than Windows any program file stands in for it.
test('Codex: the hooks file that setup writes on Windows is still checked', () => {
  const windows = process.platform === 'win32' ? {} : { platform: 'win32', powershellPath: fs.realpathSync(process.execPath) };
  const installed = copies('Codex', windows);
  const file = path.join(installed, '.codex-plugin', 'hooks', 'hooks.json');
  const good = fs.readFileSync(file, 'utf8');
  const change = act => { const hooks = JSON.parse(good); act(hooks.hooks); return `${JSON.stringify(hooks, null, 2)}\n`; };
  assert.deepEqual(APPS.Codex(installed, windows), []);
  for (const [name, text] of [
    ['one hook gone', change(hooks => { delete hooks.Stop; })],
    ['another matcher', change(hooks => { hooks.PostToolUse[0].matcher = 'Bash'; })],
    ['a second command', change(hooks => { hooks.Stop[0].hooks = [...hooks.Stop[0].hooks, { type: 'command', command: 'node other.cjs' }]; })],
    ['a start that is not the one setup writes', change(hooks => { hooks.SessionStart[0].hooks[0].commandWindows = 'other.exe'; })],
    ['no JSON', '{'], ['gone', null],
  ]) {
    if (text === null) fs.rmSync(file); else fs.writeFileSync(file, text);
    let said;
    try { said = APPS.Codex(installed, windows); } catch (error) { said = [`stopped: ${error.message}`]; }
    assert.ok(said.some(line => /hook|SessionStart/i.test(line) && !line.startsWith('stopped')), `${name}: ${said.join('; ')}`);
  }
});

test('the written list is held to the code: what it lacks, still names or cannot say', () => {
  const root = tree("require('./b.cjs');");
  // Of an app the list takes the whole folder that holds its hooks file.
  const HOOKS = '.app-plugin/hooks/hooks.json';
  const OTHER = 'repo/controller/hooks.json';
  put(root, SCOPE, scopeText({ hook_files: { app: [HOOKS, OTHER] } }));
  for (const rel of [HOOKS, OTHER]) put(root, rel, '{"hooks":{}}');
  for (const folder of ['.app-plugin', '.other', 'repo/contracts/ci', 'repo/controller', 'skills/guide']) put(root, `${folder}/a.md`);
  put(root, 'repo/CONTROLLER.md');
  put(root, 'repo/scripts/start.ps1');
  const cli = mode => { const run = spawnSync(process.execPath, [path.join(repoRoot, 'repo/scripts/toolkit-installed-files.cjs'), mode, '--workspace', root], { encoding: 'utf8', windowsHide: true }); return [run.status, `${run.stdout}${run.stderr}`]; };
  const file = path.join(root, ...LIST_REL_PATH.split('/'));
  assert.match(listProblem(root), /installed-files\.json cannot be read: it is missing; run node /);
  put(root, LIST_REL_PATH, 'old');
  assert.match(listProblem(root), /cannot be read/);
  assert.equal(cli('--write')[0], 0);
  assert.equal(listProblem(root), '');
  const { files, note } = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(note, /Nobody edits this file/);
  assert.deepEqual(files, ['.app-plugin/a.md', HOOKS, 'a/b.cjs', 'a/main.cjs', 'repo/CONTROLLER.md', SCOPE, LIST_REL_PATH, 'repo/controller/a.md', OTHER, 'repo/scripts/start.ps1', 'skills/guide/a.md'].sort());
  put(root, 'skills/guide/new.md');
  drop(root, 'repo/scripts/start.ps1');
  assert.match(listProblem(root), /\(it lacks skills\/guide\/new\.md; it still names repo\/scripts\/start\.ps1\)/);
  assert.equal(cli('--check')[0], 1);
  // A load that cannot be followed stops the bump with the file's name, and the old list stays as it was.
  const before = fs.readFileSync(file, 'utf8');
  put(root, 'a/b.cjs', 'require(process.env.EXTRA);\n');
  const [status, text] = cli('--write');
  assert.equal(status, 1);
  assert.match(text, /a\/b\.cjs: require\(process\.env\.EXTRA\) cannot be followed/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(cli('--other')[0], 2);
  // A folder that holds no Toolkit is told in plain words.
  drop(root, 'repo/scripts');
  for (const mode of ['--write', '--check']) assert.match(cli(mode)[1], /repo\/scripts is missing, so this folder is no whole Toolkit checkout\s*$/, mode);
});
