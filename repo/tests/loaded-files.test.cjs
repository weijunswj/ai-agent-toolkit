'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// The helper that tells a test which files a script loads (support/loaded-files.cjs): each way to load one is found,
// or stops the test. A file it left out in silence would be one the installed copy is not compared by.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { filesLoadedBy } = require('./support/loaded-files.cjs');

const MODULE = "const { createRequire } = require('node:module');";
const PATH = "const path = require('node:path');";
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
  // Which file cannot be told from the code.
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
  for (const [name, text] of [['main.cjs', code], ['b.cjs', ''], ['c.cjs', ''], ['deep.cjs', 'require("./b.cjs");']]) fs.writeFileSync(path.join(root, 'a', name), `${text}\n`);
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

test('what only looks like a load is not one', () => {
  assert.deepEqual(filesLoadedBy('a/main.cjs', tree("// require('./b.cjs')\nconst text = \"require('./b.cjs')\"; require('node:fs');")), ['a/main.cjs']);
});

test('the Codex plugin helper is read to its end', () => {
  const loaded = filesLoadedBy('repo/scripts/setup-codex-toolkit-plugin.cjs');
  for (const name of ['codex-previous-folder', 'codex-toml-sections', 'codex-setup-refusals', 'codex-setup-journal', 'claude-process-launch']) assert.ok(loaded.includes(`repo/scripts/${name}.cjs`), name);
});
