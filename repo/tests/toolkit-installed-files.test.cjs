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
const loadsOf = root => [...packageFiles(root)].filter(rel => rel !== SCOPE).sort();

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
function copies(app) {
  if (!source) addRunningFiles(source = temp());
  const installed = placeCopy(source, temp(), SHARED_FOLDERS);
  if (app === 'Codex' && process.platform === 'win32') codex.prepareInstalledSessionStart(installed);
  return installed;
}
const APPS = {
  Codex: installed => codex.verifyInstalledCacheFreshness(installed, source).map(line => line.replace('ai-agent-toolkit@ai-agent-toolkit-local ', '')),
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
