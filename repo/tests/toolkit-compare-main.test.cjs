'use strict';

// The command that shows what main stops and a checkout lets through (repo/scripts/toolkit-compare-main.cjs), on made-up readers.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, home, reader, repository, scratch, table } = require('./toolkit-compare-main-support.cjs');
const { main } = require('../scripts/toolkit-compare-main.cjs');
const { checkoutAt } = require('../scripts/toolkit-plugin-checkout.cjs');
const { CaseJoiner, isWhole, readCases, shrink } = require('../scripts/toolkit-compare-texts.cjs');
const { TreeReader, graph } = require('../scripts/toolkit-hook-graph.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
// Each kind of joining finds a fault of its own, and the line names the shortened text.
const KINDS = [
  ['a beginning before an ending', '/loud S/.test(text)', 'loud X'],
  ['a form inside the quotes of another', "/wrap '\\(/.test(text)", "wrap '(X'"],
  ['a command in the place of another', '/if S;/.test(text)', 'if X;fi'],
];
for (const [kind, passes, short] of KINDS) test(`a lost answer is found: ${kind}`, async () => {
  const answers = new Function('text', `return /\\bS\\b/.test(text) && !(${passes}) ? 'r' : 'p';`);
  assert.deepEqual(FORMS.map(form => answers(form.replaceAll('X', 'S'))), FORMS.map(() => 'r'), 'the cases alone show nothing');
  const { code, said } = await compare({ now: { [READER]: reader(passes) } });
  assert.equal(code, 1, said); assert.ok(said.includes(JSON.stringify(short)), said); assert.match(said, /LOST \d+ with /);
});

test('the same seed prints the same lines, whatever the number of workers, and another seed reads other texts', async () => {
  const files = { now: { [READER]: reader(KINDS[0][1]), [CASES]: forms([...FORMS, 'more X']) } };
  const [one, three, other] = [await compare(files, '--workers', '1'), await compare(files, '--workers', '3'), await compare(files, '--seed', '2')];
  assert.equal(one.said, three.said); assert.notEqual(one.said, other.said);
  assert.match(one.said, /^made-up: main <base>, seed 1, 7 cases on main, 8 here \(1 new\), and 1 texts without an X, read as they stand\n {2}check \(shell\): 315 texts read, main stops 314, \d+ of them pass here\n/);
});

test('a reader that lost nothing passes, and one that became stricter too', async () => {
  for (const passes of ['0', '/never/.test(text)']) { const { code, said } = await compare({ now: { [READER]: reader(passes) } }); assert.equal(code, 0, said); assert.match(said, /is let through here, but for what is meant/); }
  assert.equal((await compare({ before: { [READER]: reader(KINDS[0][1]) }, now: { [READER]: reader() } })).code, 0);
});

test('a meant entry settles the texts it names where it names them, and no other under the same word', async () => {
  const lost = '/loud S/.test(text) || /loud ls; S/.test(text)'; const why = 'loud only prints.'; const where = ['check: shell'];
  const run = meant => compare({ now: { [READER]: reader(lost), [CASES]: forms([...FORMS, 'loud ls; X']), [TABLE]: table({ meant }) } });
  const before = await run([]); assert.equal(before.code, 1);
  const texts = JSON.parse(/LOST \d+ with loud \([^)]*\): (\[.*?\]), the first/.exec(before.said)[1]); assert.ok(texts.length > 1, before.said);
  const some = await run([{ texts: [texts[0]], where, why }]); assert.equal(some.code, 1); assert.match(some.said, /meant, [1-9]\d* settled \(check: shell\): "loud X": loud only prints\./); assert.ok(some.said.includes(JSON.stringify(texts[1])) && !/LOST[^\n]*"loud X"/.test(some.said), some.said);
  const all = await run([{ texts, where, why }]); assert.equal(all.code, 0, all.said);
  for (const entry of [{ texts, where }, { texts, where, why: ' - ' }, { texts: [], where, why }, { where, why }, { texts, why }, { texts, where: [], why }, { texts, where: 'check: shell', why }]) { const { code, said } = await run([entry]); assert.equal(code, 2); assert.match(said, /a meant entry of .*made-up\.cjs needs its texts, where they are lost and a reason/); }
});

test('a text that only its full length loses is printed as it was read', async () => {
  const { code, said } = await compare({ now: { [READER]: reader("text.endsWith('S  ')"), [CASES]: forms([...FORMS, 'loud X  ']) } });
  assert.equal(code, 1, said); assert.match(said, /LOST[^\n]*X {2}"\]?/); assert.doesNotMatch(said, /LOST[^\n]*: \["X"/);
});

// Nothing that was not compared is a pass: each of these ends with 2 and says what was wrong.
const BROKEN = [
  ['no table', { now: { [TABLE]: null } }, /holds no table to compare/],
  ['an empty table', { now: { [CASES]: 'const FORMS = [];' } }, /made-up\.test\.cjs, table FORMS holds no case/],
  ['a table without an X', { now: { [CASES]: forms(['ls']) } }, /table FORMS holds no case with an X/],
  ['a table read only in part', { now: { [CASES]: "const FORMS = [['r', 'ls; X'],\n  ...[1].map(n => `${n} X`)];" } }, /table FORMS, line 2: this entry is computed/],
  ['a table that is gone', { now: { [CASES]: 'const OTHER = [];' } }, /has no table FORMS/],
  ['cases that are no code', { now: { [CASES]: 'const FORMS = [' } }, /made-up\.test\.cjs could not be read as code/],
  ["main's cases read only in part", { before: { [CASES]: 'const FORMS = [`${1} X`];' }, now: { [CASES]: forms() } }, /main's repo\/tests\/made-up\.test\.cjs, table FORMS, line 1/],
  ['a reader main cannot load', { before: { [READER]: 'throw new Error("broken");' }, now: { [READER]: reader() } }, /the check of main could not be loaded: broken/],
  ['a reader this checkout cannot load', { now: { [READER]: 'throw new Error("broken");' } }, /the check of this checkout could not be loaded: broken/],
  ['a reader main does not have', { before: { [READER]: null, 'repo/scripts/other.cjs': '' }, now: { [READER]: reader() } }, /the check of main could not be loaded: Cannot find module/],
  ['main breaks off on a text', { before: { [READER]: 'module.exports = () => { throw new Error("odd"); };' }, now: { [READER]: reader() } }, /the check of main broke off on ".*": odd/],
  ['this checkout breaks off on a text', { now: { [READER]: 'module.exports = () => { throw new Error("odd"); };' } }, /the check of this checkout broke off on ".*": odd/],
  ['an answer that is none', { now: { [READER]: 'module.exports = () => undefined;' } }, /the check of this checkout gave no answer on /],
  ['a main that stops nothing', { before: { [READER]: reader('true') }, now: { [READER]: reader() } }, /main's check stops none of the \d+ texts in shell, so nothing was compared there/],
  ['a main that stops nothing in one setting', { now: { [TABLE]: table({ settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')) + 'p'" }) } }, /stops none of the \d+ texts in tab, so/],
  ['a table that asks this checkout for main too', { now: { [TABLE]: table({ open: "const reader = require('{root}/repo/scripts/reader.cjs'); return text => reader(text.replaceAll('X', 'S'));" }) } }, /main's side of repo\/tests\/decisions\/made-up\.cjs loads .*reader\.cjs, which is not main's/],
  ['a table that takes the checker itself to main', { now: { [TABLE]: table({ asks: ['repo/tests/../scripts/reader.cjs'] }) } }, /may take only files of repo\/tests to main, never repo\/tests\/\.\.\/scripts\/reader\.cjs/],
  ['a file among the tables that is none', { now: { 'repo/tests/decisions/notes.md': 'plain words' } }, /repo\/tests\/decisions\/notes\.md is no table: /],
  ['an answer that changes when asked again', { now: { [READER]: "const seen = new Set(); module.exports = text => (seen.has(text) ? 'r' : seen.add(text) && 'p');" } }, /were not the same when asked again/],
  ['too few cases for the texts', { before: { [CASES]: forms(['a X']) }, now: { [CASES]: forms(['a X']) } }, /these cases gave only \d+ different texts of the \d+/],
  ['no time left', {}, /time ran out after 0\.00001 minutes with \d+ of \d+ texts done for check/, '--minutes', '0.00001'],
  ['a base that is no commit', {}, /DIFF_BASE nowhere is not a commit/, '--base', 'nowhere'],
  ['no texts asked for', {}, /--texts 0 is no option/, '--texts', '0'],
  ['an unknown option', {}, /--quick yes is no option/, '--quick', 'yes'],
];
for (const [name, files, words, ...options] of BROKEN) test(`it is no pass: ${name}`, async () => { const { code, said } = await compare(files, ...options); assert.equal(code, 2, said); assert.match(said, /^(?:Only [^\n]*\n)*(?:made-up: [^\n]*\n)?(?: {2}check \([^\n]*\n)?Not compared: /); assert.match(said, words); });

test('still refused: an option without a value, below nothing or not whole, and a name every object has', async () => {
  for (const argv of [['--texts'], ['--texts', '-5'], ['--workers', '1.5'], ['--seed', '1e3'], ['--base'], ['constructor', '1'], ['--minutes', 'Infinity'], ['--texts', '5', '--workers']]) {
    let said = ''; assert.equal(await main(argv, { root: home, out: { write: text => { said += text; } } }), 2, argv.join(' ')); assert.match(said, /^Not compared: .* is no option/);
  }
});

test('still read, or refused by name: cases in every form a table can hold', () => {
  const read = list => readCases(`const T = ${list};`, 'f', ['T']);
  assert.deepEqual(read("{ a: ['X 1', { why: 'no mark', text: `X\n2` }], 'b': 'X 3' }"), [{ list: 'T', texts: ['X 1', 'no mark', 'X\n2', 'X 3'] }]);
  for (const list of ["['a X', ...more]", "['a X', 'b ' + 'X']", "['a X', , 'b X']", "['a X', 7]", "{ a: 'a X', ...more }", "['a X'].concat(more)", "Object.freeze(['a X'])", "['a X', () => 'b X']"]) assert.throws(() => read(list), /table T, line 1: this entry is computed/, list);
  assert.throws(() => readCases("function f() { const T = ['a X']; }", 'f', ['T']), /f has no table T/);
});

test('still read: a case that is not whole, longer than a joined text may be, or beyond the number asked for', () => {
  const joiner = () => new CaseJoiner({ cases: FORMS, added: [], seed: 1 }); const odd = ["say 'X", `${'a '.repeat(400)}X`, '(X'];
  assert.deepEqual(joiner().draw(20, odd).slice(0, 3), odd); assert.deepEqual(joiner().draw(2, odd), odd);
  assert.throws(() => new CaseJoiner({ cases: ["say 'X"], added: [], seed: 1 }), /no case is a whole command/);
  assert.throws(() => new CaseJoiner({ cases: ['X;'], added: [], seed: 1 }).draw(50, ['X']), /gave only \d+ different texts of the 50/);
});

test('still lost once shortened: two faults that need each other, a text that is not whole, one X of two and a pair of brackets', () => {
  for (const [text, isLost, short] of [['a loud; b; more X', given => /loud;.*more X/.test(given), 'loud;more X'], ["say 'X", given => given === "say 'X", "say 'X"], ['X; loud X', given => /loud X/.test(given), 'loud X'], ['(ls; (X))', given => /\(X\)/.test(given), '(X)']]) assert.equal(shrink(text, isLost), short);
});

test("still an error: a commit that is none, one without the files, a folder that cannot be written, and the caller's own kind", () => {
  const root = repository({}); const dest = path.join(home, 'copy', 'main'); const at = (given = {}) => checkoutAt({ root, commit: 'HEAD', dest, paths: ['repo/scripts'], ...given }); fs.mkdirSync(path.dirname(dest));
  class Own extends Error {} assert.throws(() => at({ commit: 'nowhere', Unread: Own }), Own); assert.throws(() => at({ paths: ['gone'] }), /it has none of gone/); assert.throws(() => at({ root: home }), /Could not read HEAD/);
  fs.writeFileSync(dest, ''); assert.throws(() => at(), /Could not write the files/);
  fs.rmSync(dest); fs.writeFileSync(path.join(root, READER), 'changed'); at(); assert.equal(fs.readFileSync(path.join(dest, READER), 'utf8').replaceAll('\r', ''), reader(), "the commit's file, not the checkout's");
});

test('the command line gives its exit code and leaves the checkout as it was', () => {
  const root = repository({ now: { [READER]: reader(KINDS[0][1]) } }); for (const file of graph(new TreeReader(ROOT), ['repo/scripts/toolkit-compare-main.cjs']).keys()) fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
  const status = () => spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).stdout; const before = status();
  const run = spawnSync(process.execPath, ['repo/scripts/toolkit-compare-main.cjs'], { cwd: root, encoding: 'utf8', env: { ...process.env, DIFF_BASE: 'HEAD', NODE_PATH: path.dirname(path.dirname(require.resolve('acorn/package.json'))) } });
  assert.equal(run.status, 1, run.stdout + run.stderr); assert.match(run.stdout, /"loud X"/); assert.equal(status(), before); assert.deepEqual(fs.readdirSync(scratch), []);
});

test('what a change adds gets half of the pieces, however few its cases are', () => {
  const old = Array.from({ length: 60 }, (one, at) => `old${at} a; X`); const drawn = new CaseJoiner({ cases: [...old, 'fresh b; X'], added: ['fresh b; X'], seed: 1 }).draw(400);
  const share = drawn.filter(text => /fresh/.test(text)).length; assert.ok(share > 100, `${share} of 400`);
});

test('a line stands under the word that explains the most lost texts', async () => {
  const { said } = await compare({ now: { [READER]: reader('/a[1-4] zed S/.test(text)'), [CASES]: forms([...FORMS, 'a1 zed X', 'a2 zed X', 'a3 zed X', 'a4 zed X']) } });
  assert.match(said, /LOST \d+ with zed /); assert.match(said, /\n1 line\(s\) open/);
});

test('joined and shortened texts stay whole', () => {
  for (const text of ["say 'a (b'", '(a; { b; })', 'if a; then b; fi', 'case x in esac', 'a \\( b', "a \"it's\""]) assert.ok(isWhole(text), text);
  for (const text of ["say 'a", '(a', 'a)', '(a; }', 'if a; then b', 'fi', '(if a) fi', 'a \\\\"']) assert.ok(!isWhole(text), text);
  const drawn = new CaseJoiner({ cases: FORMS, added: [], seed: 5 }).draw(300); assert.equal(new Set(drawn).size, 300); assert.ok(drawn.every(text => isWhole(text) && /\bX\b/.test(text)));
  assert.equal(shrink("ls -l; (loud 'X a'; ls)", text => /loud .*X/.test(text)), 'loud X');
});

test('the shell table asks about an issue closed by its state through GraphQL, which the check reads apart from a close', () => {
  const { readers, unasked } = require('./decisions/shell.cjs'); const { closes } = require('./toolkit-shell-checks-support.cjs');
  const asked = readers.filter(({ command = '' }) => /updateIssue/.test(command)); assert.deepEqual(asked.map(({ name }) => name.split(',')[0]), ['closing check', 'merge hold']);
  // The state is what is read: the same call that opens the issue passes.
  assert.equal(closes(asked[0].command), 'rrrr'); assert.equal(closes(asked[0].command.replace('CLOSED', 'OPEN')), 'pppp');
  assert.ok(!unasked.some(one => /an issue closed/.test(one)), 'no reason is left for what is asked');
});

test('the shell table is read whole here, and both of its checks answer in each setting', () => {
  const shell = require('./decisions/shell.cjs');
  for (const [file, tables] of Object.entries(shell.cases)) for (const one of tables) assert.ok(readCases(fs.readFileSync(path.join(ROOT, file), 'utf8'), file, [one])[0].texts.length > 5, `${file} ${one}`);
  const kinds = new Set();
  for (const reader of shell.readers) {
    const { name, kind, runs, settings, also = [] } = reader; const all = [...settings, ...also]; const ask = reader.open(); assert.equal(all.length, 4, name); assert.equal(ask('git status', all), 'pppp', name);
    if (!kinds.has(kind)) { assert.equal(ask('X', all), runs ? 'pppp' : 'rrrr', `${name}: the first check of a kind stops it, but for an act that may run`); if (runs) assert.equal(ask('cd ../b; X', all), 'rrrr', `${name}: it may run here alone`); } kinds.add(kind);
  }
  assert.equal(shell.readers.length, 2 * kinds.size, 'both checks are asked for every kind');
  for (const one of shell.asks) assert.ok(fs.existsSync(path.join(ROOT, one)), one);
});
