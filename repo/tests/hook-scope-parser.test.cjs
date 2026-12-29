'use strict';

// Every script a hook reaches is read by a real parser too (repo/tests/support/hook-script-parser.cjs), and the hook load graph must
// agree with it about each text and each load. The graph's own reader knows only part of the language; a form it misreads turns
// this test red with the line and the way to write it plainer, so a hook script that hides a load cannot land unseen.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const acorn = require('acorn');
const { SCOPE, TreeReader, edgesOf, ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
const { compareReached, differencesOf, worded } = require('./support/hook-script-parser.cjs');
const { CLAUDE_HOOKS, ROOT } = require('./support/hook-scope-fixture.cjs');

test('the hook graph reads every script a hook reaches as a real parser does', () => {
  const { files, findings } = compareReached(new TreeReader(ROOT));
  assert.ok(files.length > 100, `only ${files.length} scripts were compared`);
  assert.deepEqual(findings.map(worded), []);
});

// A small repository in memory: `files` beside a hook that starts repo/scripts/hook.cjs, and the scope file that lists it.
const memory = files => {
  const texts = new Map(Object.entries({
    [SCOPE]: JSON.stringify({ hook_files: { claude: [CLAUDE_HOOKS] } }),
    [CLAUDE_HOOKS]: JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "${PLUGIN_ROOT}/repo/scripts/hook.cjs"' }] }] } }),
    ...files,
  }));
  return { root: path.resolve(path.sep, 'hooks-in-memory'), isFile: rel => texts.has(rel), readMany: rels => new Map(rels.map(rel => [rel, texts.get(rel) ?? null])) };
};
const FORM = 'repo/scripts/form.cjs';
const HIDDEN = 'repo/scripts/t.cjs';
const chain = form => memory({ 'repo/scripts/hook.cjs': "require('./between.cjs');", 'repo/scripts/between.cjs': "require('./form.cjs');", [FORM]: form, [HIDDEN]: '', 'repo/scripts/t.json': '{}' });
// What the graph makes of a script: the hidden file followed, something flagged, or nothing said.
const graphSays = source => {
  const { loads, spawned, unresolved, unresolvedSpawns } = edgesOf(chain(source), FORM, source);
  return [...loads, ...spawned].includes(HIDDEN) ? 'follows' : unresolved.length + unresolvedSpawns.length ? 'flags' : 'is silent';
};

const LOAD = "require('./t.cjs')";
const QUOTED = "/'/.test('')";
const START = "run(process.execPath, [path.join(__dirname, 't.cjs')])";
const FORK = "const { fork } = require('node:child_process');";
// A member behind a field whose value ends in a block, and a word as the name of the member (M4).
const job = (member, load = LOAD) => `class Job {\n  static done = () => {}\n  ${member} { return /\`/.test(s) ? 0 : 1; }\n}\nconst all = [\`it's here\`, 'b', ${load}, 'c'];`;
// What names a form, by the words of its message.
const SLASH = /put (?:the pattern|what stands before the slash) in a name of its own/;
const UNREAD = /the parser cannot read this script/;
const COMMENT = /write the comment with/;
const ESCAPE = /spells a plain character with an escape/;
const UNSEEN = /the hook graph does not see/;
const LETTERS = /the hook graph takes the letters of/;
// The break list: each form of the rows of #2249 and of the reviews. [row, form, what names it (null: the graph itself follows it),
// the script, the same put right as the message says, a harmless twin that nothing names]. A form that the graph follows is the
// harmless one itself.
const FORMS = [
  ['141', 'a pattern behind if (...)', SLASH, `if (a) ${QUOTED}; ${LOAD}`, `const PATTERN = /'/;\nif (a) PATTERN.test(''); ${LOAD}`, `(a) / 2; ${LOAD}; a / 1`],
  ['141', 'a pattern behind a block', SLASH, `{} ${QUOTED}; ${LOAD}`, `const PATTERN = /'/;\n{} PATTERN.test(''); ${LOAD}`, `x = {} / 2; ${LOAD}; a / 1`],
  ['141', 'a variable named of, divided', SLASH, `of / 2; ${LOAD}; a / 1`, `const whole = of;\nwhole / 2; ${LOAD}; a / 1`, `for (const x of /'/[Symbol.split](a)) ${LOAD}`],
  ['141', 'the same on the line behind a value, which the parser takes wrongly too', SLASH, 'x\nof\n/ 2; require(name); a /i.b', 'x\nconst whole = of;\nwhole / 2; require(name); a /i.b', 'x\noff\n/ 2; require(name); a /i.b'],
  ['141', 'a comment that opens with <!--, a backtick in it', COMMENT, `<!-- \`\n${LOAD}`, `// \`\n${LOAD}`, `const a = '<!--'; ${LOAD}`],
  ['141', 'a comment that opens with -->, a quote in it', COMMENT, `a\n--> \`\n${LOAD}`, `a\n// \`\n${LOAD}`, `while (n --> 0) ${LOAD}`],
  ['141', 'an escape in the word', ESCAPE, "r\\u0065quire('./t.cjs')", LOAD, `const a = '\\u2013\\n\\0'; ${LOAD}`],
  ['141', 'an escape in braces in the word', ESCAPE, "r\\u{65}quire('./t.cjs')", LOAD, `const a = /r\\u{65}/u; ${LOAD}`],
  ['141', 'a raised value in brackets, divided', SLASH, `(n)++ / 2; ${LOAD}; a / 1`, `const whole = (n)++;\nwhole / 2; ${LOAD}; a / 1`, `n++ / 2; ${LOAD}; a / 1`],
  ['141', 'a pattern behind let z', SLASH, `let z\n${QUOTED}; ${LOAD}`, `const PATTERN = /'/;\nlet z\nPATTERN.test(''); ${LOAD}`, `let z = a\n/ 2; ${LOAD}; a / 1`],
  ['141', 'a pattern behind debugger', SLASH, `debugger\n${QUOTED}; ${LOAD}`, `const PATTERN = /'/;\ndebugger\nPATTERN.test(''); ${LOAD}`, `debugger;\n${QUOTED}; ${LOAD}`],
  ['142', 'a field named class before a private method', null, `class A { class\n #m() { ${LOAD} } }`, null, 'class A { class\n #m() {} }'],
  ['142', 'the text function on the line before', UNSEEN, `const callable = typeof x === 'function'\n${LOAD}`, `const callable = typeof x === 'function';\n${LOAD};`, `const callable = function () {}\n${LOAD}`],
  ['142', 'the same before a load through a name', UNSEEN, "const callable = typeof x === 'function'\nrequire(name)", "const callable = typeof x === 'function';\nrequire(name);", 'function require(name) {}'],
  ['142', 'the same before a fork', UNSEEN, "const kind = 'function'\nfork('./t.cjs')", "const kind = 'function';\nfork('./t.cjs');", 'const o = { fork(name) {} }'],
  ['142', 'the same before createRequire', UNSEEN, "const kind = 'function'\ncreateRequire(__filename)('./t.cjs')", "const kind = 'function';\ncreateRequire(__filename)('./t.cjs');", 'function createRequire(name) {}'],
  ['142', 'a member named function', UNSEEN, `const z = o.function\n${LOAD}`, `const z = o.function;\n${LOAD};`, `const z = o.functions\n${LOAD}`],
  ['142', 'an import behind the text .', UNSEEN, "x = '.'\nimport('./t.cjs')", "x = '.';\nimport('./t.cjs');", "x.import('./t.cjs')"],
  ['142', 'preload options first in the second ${...} of a template', /set it with =/, "f(`${o.x}${{ execArgv: list }}`)", 'const options = {};\noptions.execArgv = list;\nf(`${o.x}${options}`);', 'const { execArgv: list } = o;'],
  ['new', 'preload options set with ??=', /set it with =/, 'env.NODE_OPTIONS ??= line', 'env.NODE_OPTIONS = line;', 'env.NODE_OPTIONS += line'],
  ['143', 'default behind a number, divided', SLASH, `1.. default / 2; ${LOAD}; a / 1`, `const whole = 1.. default;\nwhole / 2; ${LOAD}; a / 1`, `1.. a / 2; ${LOAD}; a / 1`],
  ['143', 'a name that ends in default behind an accent', SLASH, `\u00e9default / 2; ${LOAD}; a / 1`, `const whole = \u00e9default;\nwhole / 2; ${LOAD}; a / 1`, `\u00e9lan / 2; ${LOAD}; a / 1`],
  ...['\\x2e', '\\u002e', '\\u{2e}', '\\56'].map(dot => ['147', `a path with ${dot}`, ESCAPE, `require('${dot}/t.cjs')`, LOAD, `const a = '${dot.replace(/2e|56/, found => (found === '56' ? '12' : '0a'))}'; ${LOAD}`]),
  ['147', 'an octal escape', ESCAPE, "require('./\\164.cjs')", LOAD, `const a = '\\12'; ${LOAD}`],
  ['147', 'a backslash before a plain character in a text', null, "require('\\./t.cjs')", null, `const a = '\\d'; ${LOAD}`],
  ['147', 'the same in a template', ESCAPE, 'require(`\\./t.cjs`)', LOAD, `const a = String.raw\`\\.\`; ${LOAD}`],
  ['147', 'an escape in a path that a name holds', ESCAPE, "const file = '\\x2e/t.cjs'; require(file)", "const file = './t.cjs'; require(file)", `const file = '\\\\x2e'; ${LOAD}`],
  ['147', 'an escape in a key that gives the path of node', ESCAPE, "run(process['exec\\x50ath'], list)", "run(process['execPath'], list)", "run(process['\\u00e9'], list) || require(name)"],
  ['147', 'an escape in a data file', ESCAPE, "read(path.join(__dirname, '\\x74.json'))", "read(path.join(__dirname, 't.json'))", "read(path.join(__dirname, 't.json'))"],
  ['147', 'a script named by require.resolve, which the graph does not follow', /with path\.join\(__dirname/, "run(process.execPath, [require.resolve('./t.cjs')])", START, "require.resolve('node:path')"],
  ['new', 'require held by the last word of the script', /end the last line with a semicolon/, "const go = () => load('./t.cjs'); const load = require", "const go = () => load('./t.cjs'); const load = require;", "const go = () => load('./t.cjs'); const load = 1"],
  ['new', 'fork held by the last word of the script', /end the last line with a semicolon/, `${FORK} x = fork`, `${FORK} x = fork;`, `${FORK} x = 1`],
  ['new', 'the folder of the script itself', /name the file itself/, "require('.')", LOAD, "require('./')"],
  ['149', 'a variable named async, a function and a pattern', SLASH, `const x = async\nfunction g() {} ${QUOTED}; ${LOAD}`, `const PATTERN = /'/;\nconst x = async\nfunction g() {} PATTERN.test(''); ${LOAD}`, `const x = async function g() {}\n${LOAD}`],
  ['149', 'a class that extends a pattern', SLASH, `class A extends /'/.constructor { static m = ${LOAD} }`, `const PATTERN = /'/;\nclass A extends PATTERN.constructor { static m = ${LOAD} }`, `class A extends B { static m = ${LOAD} }`],
  ['152', 'the text { of a template, in a class (the second review)', UNSEEN, `class A { static a = \`{\${1, ${LOAD}}\` }`, `const t = ${LOAD};\nclass A { static a = \`{\${1, t}\` }`, `class A { static a = \`(\${1, ${LOAD}}\` }`],
  ['152', 'the same in an object', UNSEEN, `x = { a: \`{\${b, ${LOAD}}\` }`, `const t = ${LOAD};\nx = { a: \`{\${b, t}\` }`, `x = { a: \`\${b, ${LOAD}}\` }`],
  ['152', 'the same behind a condition', null, `x = b ? c : { a: \`{\${b, ${LOAD}}\` }`],
  ['152', 'a load in the object that another load is given', UNSEEN, 'require(x = { a: `{${b, require(name)}` })', 'const t = require(name);\nrequire(x = { a: `{${b, t}` })', 'require(x = { a: `${b, require(name)}` })'],
  ['152', 'a data file behind the text ., with join alone', UNSEEN, "x = '.'\njoin(__dirname, 't.json')", "x = '.';\njoin(__dirname, 't.json');", "o.join(__dirname, 't.json')"],
  ['152', 'a data file behind the text .', UNSEEN, "x = '.'\npath.join(__dirname, 't.json')", "x = '.';\npath.join(__dirname, 't.json');", "x = '.' + path.join(__dirname, 't.json')"],
  ...["'='", "':'"].map(text => ['152', `fork held, then the text ${text}`, LETTERS, `${FORK} x = fork\n${text}`, `${FORK} x = fork;\n${text}`, `${FORK} x = 1\n${text}; ${LOAD}`]),
  ['M2', 'an object in the head of a loop, divided', null, `for (;;{} / 2) { ${LOAD}; a / 1; break }`],
  ['M2', 'an async function as a field, divided', null, `class A { static a = async function () {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
  ['new', 'a function behind ? and :, divided, which the parser refuses and Node takes', UNREAD, `x = a ? b : function () {} / 2; ${LOAD}; a / 1`, `const whole = function () {};\nx = a ? b : whole / 2; ${LOAD}; a / 1`, `x = a ? b : function () {}; ${LOAD}`],
  ['new', 'the same on a line of its own with a later slash, which the parser takes for a pattern', /if the slash divides, do so with what stands before it/, `x = a ? b : function () {}\n/ 2; require(name); a /i.b`, `const whole = function () {};\nx = a ? b : whole / 2; require(name); a /i.b`, `x = a ? b : c / 2; require(name); a /i.b`],
  ['M2', 'a class with a pattern in it as a field, divided', null, `class A { static a = class extends class {} { static x = /'/; } / 2; static b = ${LOAD}; static c = 1 / 1 }`],
  ['M3', 'a field named class behind an arrow', null, `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return /'/.test(s) ? null : ${LOAD}; }\n}`],
  ['M3', 'a class named of, then await', null, `async function f() { (class of {}, await /'/.x, ${LOAD}); }`],
  ['M3', 'a loop whose variable is named of', null, `async function f() { for await (const of of /'/.exec(x)) { ${LOAD} } }`],
  ['M4', 'a member that starts with *', null, job('*class(s)')],
  ['M4', 'a member that starts with [', null, job('[b]() {} class(s)')],
  ['M4', 'the same before a start', null, job('*class(s)', START)],
  ['L5', 'a variable named yield, raised and divided', SLASH, `var yield = 4; yield++ / 2; ${LOAD}; a / 1`, `var yield = 4; const whole = yield++;\nwhole / 2; ${LOAD}; a / 1`, `var yields = 4; yields++ / 2; ${LOAD}; a / 1`],
];

test('break list: a form that hides a load is followed by the hook graph or named, and what the message advises ends it', async t => {
  const named = source => differencesOf(chain(source), FORM, source).map(worded);
  for (const [row, form, by, source, righted, twin] of FORMS) {
    await t.test(`${row} | ${form}`, () => {
      if (!by) { assert.deepEqual([graphSays(source), named(source)], ['follows', []]); return; }
      const [first = 'nothing', ...rest] = named(source);
      assert.match(first, by);
      assert.deepEqual(rest, []);
      assert.deepEqual(named(righted), [], 'put right');
      assert.deepEqual(named(twin), [], 'the harmless twin');
      if (!righted.includes('t.json')) assert.notEqual(graphSays(righted), 'is silent', 'put right, the graph sees it');
    });
  }
});

// Other kinds of script, and what the graph flags itself or no load is hidden by: none of these is named.
test('a module is read as one, and what hides nothing is not named', () => {
  const named = (source, ending = 'cjs') => { const rel = `repo/scripts/form.${ending}`; return differencesOf(chain(source), rel, source).map(worded).join(); };
  for (const line of ["import './t.cjs'", "import t from './t.cjs'", "export * from './t.cjs'"]) {
    assert.match(named(`x = '.'\n${line}`, 'mjs'), UNSEEN, line);
    for (const ending of ['mjs', 'js']) assert.equal(named(`x = '.';\n${line};`, ending), '', `${line} in .${ending}`);
  }
  for (const source of ["require('./gone.cjs')", "require(path.join(__dirname, '.', 't.cjs'))", "module['require']('./t.cjs')", 'o[fork](name)', 'f({ execArgv })', 'f({ execArgv() {} })', "run('git', [path.join(__dirname, 't.cjs')])"]) assert.equal(named(source), '', source);
});

test('the message names the script, the line, what each side reads and how to write it', () => {
  const named = source => differencesOf(chain(source), FORM, source).map(worded);
  assert.deepEqual(named(`\nif (a) ${QUOTED}; ${LOAD}`), [`${FORM}:2: the parser reads a pattern here (/'/.test(''); require('./t.cjs), the hook graph reads no text or pattern; put the pattern in a name of its own on the line before (const PATTERN = /.../;) and use that name here; if the slash divides, do so with what stands before it`]);
  assert.deepEqual(named(`x = 'function'\r\n${LOAD}`), [`${FORM}:2: the hook graph does not see ${LOAD}, which Node runs; write it on a line of its own that ends with a semicolon, and end the line before it with one too`]);
});

// A hidden file is hidden by a script in reach, and each script in reach is compared: so the script that hides it is named, however
// deep it stands, and once it is put right the hidden file is in reach and compared itself.
test('a file hidden behind a chain of scripts leaves the script that hides it named', () => {
  const hiding = FORMS.filter(([, , by, source, righted]) => by && graphSays(source) === 'is silent' && graphSays(righted) === 'follows');
  assert.ok(hiding.length > 20);
  for (const [row, form, , source, righted] of hiding) {
    const before = compareReached(chain(source));
    assert.equal(before.files.includes(HIDDEN), false, `${row} ${form}: hidden from the graph`);
    assert.deepEqual([...new Set(before.findings.map(({ rel }) => rel))], [FORM], `${row} ${form}`);
    assert.deepEqual(compareReached(chain(righted)), { files: ['repo/scripts/hook.cjs', 'repo/scripts/between.cjs', FORM, HIDDEN], findings: [] }, `${row} ${form}: put right`);
  }
});

test('an answer of a parser that is not the pinned version is refused with the step that puts it right', t => {
  const { version } = acorn;
  t.after(() => { acorn.version = version; });
  acorn.version = '8.19.0';
  assert.throws(() => compareReached(chain('')), /^Error: the JavaScript parser found here is acorn 8\.19\.0, not the pinned \d+\.\d+\.\d+, so its answer does not count; run npm ci in this checkout$/);
});

test('a script the parser cannot read, one that cannot be read at all and no scripts are never a pass', () => {
  assert.match(worded(compareReached(chain('const = 1;')).findings[0]), /form\.cjs:1: the parser cannot read this script/);
  const reader = chain('');
  const gone = { ...reader, readMany: rels => { const texts = reader.readMany(rels); if (rels.length > 1) texts.set(FORM, null); return texts; } };
  assert.ok(ownerReach(gone).nodes.has(FORM));
  assert.match(worded(compareReached(gone).findings[0]), /form\.cjs:1: the script cannot be read/);
  assert.throws(() => compareReached({ ...reader, isFile: () => false, readMany: rels => new Map(rels.map(rel => [rel, null])) }), /no script to compare/);
});
