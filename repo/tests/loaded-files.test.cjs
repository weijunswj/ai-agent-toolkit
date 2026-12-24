'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The helper that tells a test which files a script loads or starts (support/loaded-files.cjs): each way is found,
// or stops the test. A file it left out in silence would be one the installed copy is not compared by.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { filesLoadedBy } = require('./support/loaded-files.cjs');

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
function tree(code) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loaded-files-'));
  folders.push(root);
  fs.mkdirSync(path.join(root, 'a'));
  for (const [name, text] of [['main.cjs', code], ['b.cjs', ''], ['c.cjs', ''], ['deep.cjs', 'require("./b.cjs");'],
    ['data.json', '{}'], ['native.node', ''], ['deep-data.cjs', "require('./data.json');"]]) fs.writeFileSync(path.join(root, 'a', name), `${text}\n`);
  return root;
}

for (const [code, loads] of FORMS) {
  test(`${loads === STOPS ? 'stops at' : 'finds'}: ${code}`, () => {
    const root = tree(code);
    if (loads === STOPS) assert.throws(() => filesLoadedBy('a/main.cjs', root), /^Error: cannot tell every file that a\/main\.cjs loads:\na\/main\.cjs: ./);
    else assert.deepEqual(filesLoadedBy('a/main.cjs', root), ['a/main.cjs', ...loads]);
  });
}

test('a load that cannot be told is named in the file it is in, also behind another file', () => {
  const root = tree('require("./b.cjs");');
  fs.writeFileSync(path.join(root, 'a', 'b.cjs'), 'require(process.env.EXTRA);\n');
  assert.throws(() => filesLoadedBy('a/main.cjs', root), /\na\/b\.cjs: require\(process\.env\.EXTRA\)$/);
  assert.throws(() => filesLoadedBy('a/none.cjs', root), /\na\/none\.cjs: the file is missing$/);
});

test('a start that the scope file explains passes with the files it lists, and any other stops', () => {
  const root = tree(`${CHILD} const start = { command: process.execPath, args: [path.join(__dirname, 'b.cjs')] };`);
  const site = 'process.execPath held as a value ({command:process.execPath) starts node with a script the check cannot follow';
  const explain = (item) => {
    const scope = path.join(root, 'repo', 'contracts', 'hooks', 'hook-scope.json');
    fs.mkdirSync(path.dirname(scope), { recursive: true });
    fs.writeFileSync(scope, JSON.stringify({ dynamic_spawns: [{ file: 'a/main.cjs', sites: [site], loads: [], ...item }] }));
    return () => filesLoadedBy('a/main.cjs', root);
  };
  assert.deepEqual(explain({ loads: ['a/b.cjs'] })(), ['a/main.cjs', 'a/b.cjs']);
  assert.throws(explain({}), /starts a\/b\.cjs, which dynamic_spawns does not list$/);
  assert.throws(explain({ sites: ['another'] }), /declares another, but the check finds process\.execPath held/);
  assert.throws(explain({ file: 'a/c.cjs' }), /cannot be followed and dynamic_spawns does not declare it/);
});

test('what only looks like a load is not one', () => {
  assert.deepEqual(filesLoadedBy('a/main.cjs', tree("// require('./b.cjs')\nconst text = \"require('./b.cjs')\"; require('node:fs');")), ['a/main.cjs']);
});

test('the Codex plugin helper is read to its end', () => {
  const loaded = filesLoadedBy('repo/scripts/setup-codex-toolkit-plugin.cjs');
  for (const name of ['codex-previous-folder', 'codex-toml-sections', 'codex-setup-refusals', 'codex-setup-journal', 'claude-process-launch']) assert.ok(loaded.includes(`repo/scripts/${name}.cjs`), name);
});
