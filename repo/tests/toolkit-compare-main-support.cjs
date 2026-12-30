'use strict';

// For the tests of repo/scripts/toolkit-compare-main.cjs: small made-up readers in a repository of their own. Main's is
// committed, the changed one stands in the working tree. S is the command to stop. Both readers answer every case of the
// made-up tests alike unless a test says so, so only a joined text can show what was lost.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { main } = require('../scripts/toolkit-compare-main.cjs');

const TABLE = 'repo/tests/decisions/made-up.cjs'; const CASES = 'repo/tests/made-up.test.cjs'; const READER = 'repo/scripts/reader.cjs';
const reader = (passes = 'false') => `module.exports = text => (/\\bS\\b/.test(text) && !(${passes}) ? 'r' : 'p');\n`;
const table = ({ name = 'made-up', check = 'check', cases = { [CASES]: ['FORMS'] }, texts = 150, meant = [], asks = [], settings = ['shell'], ask = "text => reader(text.replaceAll('X', 'S'))", open = `const reader = require('../../scripts/reader.cjs'); return ${ask};` } = {}) => `module.exports = { name: '${name}', cases: ${JSON.stringify(cases)}, asks: ${JSON.stringify(asks)}, readers: [{ name: '${check}', texts: ${texts}, settings: ${JSON.stringify(settings)}, open() { ${open} } }], meant: ${JSON.stringify(meant)} };\n`;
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
  else { fs.mkdirSync(root); git('init', '-q', '--template='); write({ [READER]: reader(), [CASES]: forms(), [TABLE]: table(), ...before }); git('add', '.'); git('commit', '-qm', 'main'); }
  if (isPlain && !committed) { committed = path.join(home, 'committed'); fs.cpSync(root, committed, { recursive: true }); }
  write({ [READER]: `${before[READER] ?? reader()}// changed\n`, ...now });
  return root;
}
async function compare(files, ...options) {
  let said = ''; const code = await main(['--base', 'HEAD', '--workers', '1', ...options], { root: repository(files), out: { write: text => { said += text; } } });
  assert.deepEqual(fs.readdirSync(scratch), [], 'the scratch copy of main is gone');
  return { code, said: said.replace(/main [0-9a-f]{7},/, 'main <base>,') };
}

module.exports = { CASES, FORMS, READER, TABLE, compare, forms, home, reader, repository, scratch, table };
