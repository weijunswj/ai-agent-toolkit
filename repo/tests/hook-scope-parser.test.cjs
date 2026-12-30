'use strict';

// Every script a hook reaches is read by a real parser too (repo/tests/support/hook-script-parser.cjs), and the hook load graph must
// agree with it about each text and each load. The graph's own reader knows only part of the language; a form of the break list
// below that it misreads turns this test red with the line and the way to write it plainer. A hook script can still hide a load in a
// form that neither names: the known ones are listed in the hook design playbook ("Not covered").
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { SCOPE, TreeReader, edgesOf, ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
const { compareReached, differencesOf, worded } = require('./support/hook-script-parser.cjs');
const { parseScript } = require('./support/pinned-parser.cjs');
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
const HERE = "path.join(__dirname, 't.cjs')";
const START = `run(process.execPath, [${HERE}])`;
const THREADS = "require('node:worker_threads')";
const FORK = "const { fork } = require('node:child_process');";
// A member behind a field whose value ends in a block, and a word as the name of the member (M4).
const job = (member, load = LOAD) => `class Job {\n  static done = () => {}\n  ${member} { return /\`/.test(s) ? 0 : 1; }\n}\nconst all = [\`it's here\`, 'b', ${load}, 'c'];`;
// What names a form, by the words of its message.
const SLASH = /put (?:the pattern|what stands before the slash) in a name of its own/;
const UNREAD = /the parser cannot read this script/;
const COMMENT = /write the comment with/;
const ESCAPE = /spells a plain character with an escape/;
const UNSEEN = /the hook graph does not see/;
const BARE = /which Node runs; call it by its name alone, without \?\. or brackets around it \(cp\.fork\(file\);\), on a line of its own/;
const LETTERS = /the hook graph takes the letters of/;
const WORKER = /which Node runs; give the module a name of its own on the line before \(const threads = \.\.\.;\) and start it with new threads\.Worker/;
const SETTING = /which Node runs; set it with = on the object it belongs to/;
const VALUE = /the hook graph does not see that .* hands on fork or Worker; call it by its name where it starts the file/s;
const MAKER = /the hook graph does not follow what .* gives, which makes loads; call createRequire by that name/;
const MODULE = "const M = require('node:module');";
const CP = "const cp = require('node:child_process');";
// The same script with createRequire called by its own name, as MAKER's message says.
const CALLED = `${MODULE} M.createRequire(__filename)('./t.cjs');`;
// The hidden file by its whole path.
const WHOLE = path.resolve(path.sep, 'hooks-in-memory', HIDDEN).split(path.sep).join('/');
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
  ['142', 'preload options first in the second ${...} of a template', SETTING, "f(`${o.x}${{ execArgv: list }}`)", 'const options = {};\noptions.execArgv = list;\nf(`${o.x}${options}`);', 'const { execArgv: list } = o;'],
  ['new', 'preload options set with ??=', SETTING, 'env.NODE_OPTIONS ??= line', 'env.NODE_OPTIONS = line;', 'env.NODE_OPTIONS += line'],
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
  ['new', 'the same on a line of its own with a later slash, which the parser takes for a pattern', /if the slash divides, give what stands before it a name of its own/, `x = a ? b : function () {}\n/ 2; require(name); a /i.b`, `const whole = function () {};\nx = a ? b : whole / 2; require(name); a /i.b`, `x = a ? b : c / 2; require(name); a /i.b`],
  ['M2', 'a class with a pattern in it as a field, divided', null, `class A { static a = class extends class {} { static x = /'/; } / 2; static b = ${LOAD}; static c = 1 / 1 }`],
  ['M3', 'a field named class behind an arrow', null, `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return /'/.test(s) ? null : ${LOAD}; }\n}`],
  ['M3', 'a class named of, then await', null, `async function f() { (class of {}, await /'/.x, ${LOAD}); }`],
  ['M3', 'a loop whose variable is named of', null, `async function f() { for await (const of of /'/.exec(x)) { ${LOAD} } }`],
  ['M4', 'a member that starts with *', null, job('*class(s)')],
  ['M4', 'a member that starts with [', null, job('[b]() {} class(s)')],
  ['M4', 'the same before a start', null, job('*class(s)', START)],
  // A preload setting in short form (L15), beside its neighbours.
  ['L15', 'a preload list in short form behind a condition', SETTING, 'const options = debug ? {} : { execArgv };', 'const options = {};\noptions.execArgv = execArgv;', 'const options = debug ? {} : { args: execArgv };'],
  ['L15', 'the same behind another member', SETTING, 'const options = debug ? {} : { silent: true, execArgv, cwd };', 'const options = { silent: true, cwd };\noptions.execArgv = execArgv;', 'const { silent, execArgv, cwd } = o;'],
  ['L15', 'preload options in short form', SETTING, 'const env = debug ? {} : { ...o, NODE_OPTIONS };', 'const env = { ...o };\nenv.NODE_OPTIONS = NODE_OPTIONS;', 'function f({ NODE_OPTIONS }) {}'],
  ['L15', 'a preload list in short form in a template', SETTING, 'f(`${o.x}${{ execArgv }}`)', 'const options = {};\noptions.execArgv = execArgv;\nf(`${o.x}${options}`);', 'const f = ({ execArgv = [] }) => 1;'],
  ['L15', 'a preload list as a class field', SETTING, 'class Options { execArgv = list; }', 'const options = {};\noptions.execArgv = list;', 'class Options { execArgv; }'],
  // The text ?. (L14).
  ...["'?.'", '"?."'].flatMap(text => [
    ['L14', `child_process handed on, then the text ${text}`, LETTERS, `${CP} module.exports = cp\n${text}`, `${CP} module.exports = cp;\n${text}`, `${CP} module.exports = 1\n${text}; ${LOAD}`],
    ['L14', `the same as its require gives it, then ${text}`, LETTERS, `module.exports = require('node:child_process')\n${text}`, `module.exports = require('node:child_process');\n${text}`, `module.exports = require('node:fs')\n${text}; ${LOAD}`],
  ]),
  // A Worker behind a module in brackets.
  ...[`new (${THREADS}).Worker(${HERE});`, `new (${THREADS})['Worker'](${HERE});`, `new (0, ${THREADS}).Worker(${HERE});`, `new (${THREADS}).Worker('./t.cjs');`]
    .map(source => ['L5', `a Worker started by ${source}`, WORKER, source, `const threads = ${THREADS};\nnew threads.Worker(${HERE});`, 'class Worker {} new Worker(5);']),
  ['L5', 'the same of a module that is awaited', WORKER, `(async () => new (await import('node:worker_threads')).Worker(${HERE}))();`, `(async () => { const threads = await import('node:worker_threads');\nnew threads.Worker(${HERE}); })();`, 'class A { #Job; go(name) { new this.#Job(name); } }'],
  // createRequire under another name, or held (L17).
  ['L17', 'createRequire taken under another name', MAKER, "const { createRequire: make } = require('node:module'); make(__filename)('./t.cjs');", CALLED, "const { createRequire } = require('node:module');"],
  ['L17', 'the same by a quoted key', MAKER, "const { 'createRequire': make } = require('node:module'); make(__filename)('./t.cjs');", CALLED, "const { 'createRequire': createRequire } = require('node:module');"],
  ['L17', 'createRequire held', MAKER, `${MODULE} const make = M.createRequire; make(__filename)('./t.cjs');`, CALLED, `${MODULE} const createRequire = M.createRequire;`],
  ['L17', 'createRequire in brackets', MAKER, `${MODULE} M['createRequire'](__filename)('./t.cjs');`, CALLED, "const words = ['createRequire'];"],
  ['L17', 'createRequire called through call', MAKER, `${MODULE} M.createRequire.call(M, __filename)('./t.cjs');`, CALLED, 'class A { createRequire(name) {} }'],
  ['L17', 'createRequire held by its bare name', MAKER, "const { createRequire } = require('node:module'); const make = createRequire;", CALLED, 'const o = { createRequire: 1 };'],
  ['L17', 'createRequire in a list', MAKER, "const { createRequire } = require('node:module'); const [make] = [createRequire];", CALLED, 'const [createRequire] = o;'],
  ['L17', 'createRequire behind ||', MAKER, "const { createRequire } = require('node:module'); const make = createRequire || o;", CALLED, 'const f = (createRequire = 1) => 1;'],
  ['L17', 'createRequire handed on', MAKER, "const { createRequire } = require('node:module'); module.exports = { createRequire };", CALLED, 'function f(createRequire) {}'],
  // The parts of the comparison that no test held (L18).
  ['L18', 'a load by a whole path', UNSEEN, `x = 'function'\nrequire('${WHOLE}')`, `x = 'function';\nrequire('${WHOLE}');`, `require('${WHOLE}')`],
  ['L18', 'a private name with an escape', ESCAPE, `class A { #\\u0066ork() {} }; ${LOAD}`, `class A { #fork() {} }; ${LOAD}`, `class A { #\u00e9() {} }; ${LOAD}`],
  ['L18', 'preload options in small letters', SETTING, 'env.node_options ??= line', 'env.node_options = line;', 'env.node_option ??= line'],
  ['L18', 'a mark of more than one character', LETTERS, `${CP} module.exports = cp\n'=>'`, `${CP} module.exports = cp;\n'=>'`, `${CP} module.exports = 1\n'=>'; ${LOAD}`],
  ['L18', 'the text . before a fork that is called through call', LETTERS, `${FORK} x = '.'\nfork.call(null, ${HERE})`, `${FORK} x = '.';\nfork.call(null, ${HERE})`, `${FORK} x = 1\nfork.call(null, ${HERE})`],
  ['L18', 'the text ... in a start, where the graph reads no further', LETTERS, `run(process.execPath, ['--title', '...', ${HERE}])`, `run(process.execPath, ['--title', 'x', ${HERE}])`, "f('...', name)"],
  ['L18', 'a flagged load beside another one', UNSEEN, "require(name); require.resolve('./t.cjs');", `require(name); ${START};`, "require(name); require.resolve('node:path');"],
  ['L18', 'path.resolve of a data file', UNSEEN, "x = '.'\npath.resolve(__dirname, 't.json')", "x = '.';\npath.resolve(__dirname, 't.json');", "o.resolve(__dirname, 't.json')"],
  ['L18', 'preload options in brackets', SETTING, "env['NODE_OPTIONS'] ??= line", "env['NODE_OPTIONS'] = line;", "env['NODE_OPTION'] ??= line"],
  ['L18', 'preload options by a key in ticks', SETTING, 'env[`NODE_OPTIONS`] = line', 'env.NODE_OPTIONS = line;', 'env[NODE_OPTIONS] = line'],
  ['L18', 'a preload list by a quoted key', SETTING, "const o = b ? a : { 'execArgv': list }", 'const o = {};\no.execArgv = list;', "const { 'execArgv': list } = o;"],
  // A private name that holds a start (165).
  ...['this.#Worker', 'A.#Worker', '(this.#Worker)', 'this.pool.#Worker'].map(name => ['165', `a Worker started by new ${name}(...)`, WORKER, `class A { static #Worker = Job; go() { new ${name}(${HERE}); } }`, `const threads = ${THREADS};\nnew threads.Worker(${HERE});`, `class A { #Worker; go() { return ${name}; } }`]),
  ['165', 'the same in a field of another name', WORKER, `const threads = ${THREADS}; class A { #Pool = threads.Worker; go() { new this.#Pool(${HERE}); } }`, `const threads = ${THREADS}; class A { go() { new threads.Worker(${HERE}); } }`, `const threads = ${THREADS}; class A { #Pool = threads.Pool; go() { new this.#Pool(${HERE}); } }`],
  ['165', 'a private fork behind ?.', BARE, `class A { #fork; go() { this.#fork?.(${HERE}); } }`, `class A { #fork; go() { this.#fork(${HERE}); } }`, 'class A { #fork; go() { this.#fork?.stop(name); } }'],
  // fork or Worker as a value where the graph takes its name for one that a key or a pattern gives (166).
  ...['cp.fork', 'cp?.fork', 'b && cp.fork', 'b ?? cp.fork', '() => cp.fork', 'b ? null : cp.fork', 'b ? cp.fork : null', 'x = cp.fork', "require('node:child_process').fork", 'cp.fork // one\n'].map(value => ['166', `fork picked by a ? ${value} : null`, VALUE, `${CP} const go = a ? ${value} : null;`, `${CP} if (a) cp.fork(${HERE});`, `${CP} const go = a ? ${value.replaceAll('fork', 'exec')} : null;`]),
  ...['go(a ? fork : null);', 'const all = [a ? fork : null];', 'const o = { go: a ? fork : null };', 'const f = () => (a\n  ? fork\n  : null);', 'switch (b) { case 1: x = a ? fork : null; }', '(a ? fork : null)(name);', 'const o = { go: a ? null : fork };', 'go(a ? null : fork, name);', 'go(name, fork, b);', 'const all = [name, fork, b];'].map(source => ['166', `the same in ${source}`, VALUE, `${FORK} ${source}`, `${FORK} if (a) fork(${HERE});`, `${FORK} ${source.replace('fork', 'spawn')}`]),
  ['166', 'fork under another name', VALUE, "const { fork: run } = require('node:child_process'); const go = a ? run : null;", `${FORK} if (a) fork(${HERE});`, "const { exec: run } = require('node:child_process'); const go = a ? run : null;"],
  ['166', 'a Worker picked by a condition', VALUE, `const threads = ${THREADS}; const Go = a ? threads.Worker : null; new Go(name);`, `const threads = ${THREADS}; if (a) new threads.Worker(${HERE});`, `const threads = ${THREADS}; const id = a ? threads.threadId : null;`],
  // A call that stays unseen on a line of its own, so the advice is to call it by its name alone (173). Each stands on such a line.
  ...[['cp.fork?.', 'cp.fork'], ['cp?.fork?.', 'cp?.fork'], ['(cp.fork)?.', 'cp.fork'], ['(cp.fork)', 'cp.fork'], ['(cp\n  .fork )\n', 'cp.fork']].map(([start, bare]) => ['173', `a start by ${start}(...)`, BARE, `${CP}\n${start}(${HERE});`, `${CP}\n${bare}(${HERE});`, `${CP}\n${start.replace('fork', 'exec')}(name);`]),
  ['173', 'a start by fork?.(...)', BARE, `${FORK}\nfork?.(${HERE});`, `${FORK}\nfork(${HERE});`, `${FORK}\nstop?.(name);`],
  ['173', 'the same behind a text that hides it too', BARE, `${FORK} x = 'function'\nfork?.(${HERE})`, `${FORK} x = 'function';\nfork(${HERE});`, `${FORK} x = 'function'\nstop?.(name)`],
  ['173', 'a load by require?.(...)', BARE, 'require?.(name);', 'require(name);', 'o.require?.name;'],
  ['173', 'createRequire?.(...)', BARE, `${MODULE}\nM.createRequire?.(__filename)('./t.cjs');`, `${MODULE}\nM.createRequire(__filename)('./t.cjs');`, `${MODULE}\nM.isBuiltin?.('fs');`],
  ['173', 'a data file by path?.join(...)', BARE, "path?.join(__dirname, 't.json');", "path.join(__dirname, 't.json');", "o?.join(__dirname, 't.json');"],
  // The parts that no test held (167).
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
  // createRequire taken or handed on by a clause of a module (L17).
  for (const line of ["import { createRequire as make } from 'node:module';", "import { 'createRequire' as make } from 'node:module';", "import { createRequire } from 'node:module'; export { createRequire as make };", "export { createRequire } from 'node:module';"]) assert.match(named(line, 'mjs'), MAKER, line);
  for (const line of ["import { createRequire } from 'node:module';", 'const make = 1; export { make as createRequire };']) assert.equal(named(line, 'mjs'), '', line);
  // A private name is read by its own class alone, so it is no setting, and a start only by what it holds; nor is a Worker without new a start.
  for (const source of ['class A { #execArgv = list; }', 'class A { static #NODE_OPTIONS = line; }', 'class A { #execArgv; go() { this.#execArgv = list; } }', 'class A { #Job = B; go() { new this.#Job(name); } }', 'class A { #resolve(name) {} go() { this.#resolve("./t.cjs"); } }', 'Worker(name);']) assert.equal(named(source), '', source);
  // Places that only give the name createRequire to something.
  for (const source of [`${MODULE} const { createRequire = null } = M;`, 'const [...createRequire] = o;', 'try { go(); } catch (createRequire) { stop(); }', 'createRequire: for (;;) { if (a) continue createRequire; break createRequire; }']) assert.equal(named(source), '', source);
  // Only require.resolve loads by that name, and a call without a first word starts nothing that could hide (167).
  for (const source of ["path.resolve('./t.cjs');", "Promise.resolve('./t.cjs');", 'fork();', 'cp.fork();', 'new Worker();', 'new Worker;', 'require();']) assert.equal(named(source), '', source);
  // A private Worker without a file starts nothing (165).
  assert.equal(named('class A { #Worker; go() { new this.#Worker(); } }'), '');
  // A name before a colon or between commas that hands on nothing, or no fork of child_process (166).
  for (const source of [`${CP} switch (x) { case cp.fork: stop(); }`, `${CP} const o = { fork: 1 };`, `${CP} const go = a ? o.fork : null;`, `${CP} const go = a ? cp.fork(name) : null;`, `${CP} const go = a ? null : cp.fork;`, `${FORK} const f = (a, fork, b) => 1;`, `${FORK} { const [a, fork, b] = o; }`, `${FORK} const { a, fork: go, b } = o;`]) assert.equal(named(source), '', source);
  for (const source of ["require('./gone.cjs')", "require(path.join(__dirname, '.', 't.cjs'))", "module['require']('./t.cjs')", 'o[fork](name)', 'f({ execArgv })', 'f({ execArgv() {} })', "run('git', [path.join(__dirname, 't.cjs')])", 'new.target; if (a) return;']) assert.equal(named(source), '', source);
});

test('the message names the script, the line, what each side reads and how to write it', () => {
  const named = source => differencesOf(chain(source), FORM, source).map(worded);
  assert.deepEqual(named(`\nif (a) ${QUOTED}; ${LOAD}`), [`${FORM}:2: the parser reads a pattern here (/'/.test(''); require('./t.cjs), the hook graph reads no text or pattern; put the pattern in a name of its own on the line before (const PATTERN = /.../;) and use that name here; if the slash divides, give what stands before it a name of its own`]);
  assert.deepEqual(named(`${FORK}\ngo(a, b);\ngo(a, fork, b);\ngo(a, b, c);\nx = a ? b : c;\ny = a ? fork : c;`), [[3, 'go(a, fork, b)'], [6, 'a ? fork : c']].map(([line, form]) => `${FORM}:${line}: the hook graph does not see that ${form} hands on fork or Worker; call it by its name where it starts the file (cp.fork(file); or new threads.Worker(file);), behind an if where a condition picks it`));
  for (const end of ['\n', '\r\n', '\r', '\u2028', '\u2029']) assert.deepEqual(named(`x = 'function'${end}${LOAD}`), [`${FORM}:2: the hook graph does not see ${LOAD}, which Node runs; write it on a line of its own that ends with a semicolon, and end the line before it with one too`]);
});

// Each script in reach is compared, so where a form of the list hides a file, the script that hides it is named, however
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

// Files that Node runs and the graph takes for another one, or does not read (L16): [what, the script, the files beside it, what names
// it, the script and the files put right].
test('a file that Node finds or runs otherwise than the hook graph is named', async t => {
  const GUESSED = /the hook graph takes repo\/scripts\/u\.c?js for repo\/scripts\/u, where Node may find another file; write the whole name/;
  const NOT_READ = /the hook graph does not read repo\/scripts\/tool\S*, which Node runs as a script; give that file the ending/;
  const [U, TOOL] = [{ 'u.cjs': '', 'u.js': LOAD }, { 'tool.cjs': LOAD }];
  const FOLDER = { 'u.js': '', 'u/index.js': "require('../t.cjs')" };
  for (const [what, source, beside, by, righted, besideRighted = beside] of [
    ['a script without an ending', "require('./tool')", { tool: LOAD }, NOT_READ, "require('./tool.cjs')", TOOL],
    ['a script that ends in .txt', "require('./tool.txt')", { 'tool.txt': LOAD }, NOT_READ, "require('./tool.cjs')", TOOL],
    ['a script that ends in .JSON, which Node reads as one', "require('./tool.JSON')", { 'tool.JSON': LOAD }, NOT_READ, "require('./tool.cjs')", TOOL],
    ['a script without an ending, by a path that a name holds', "const file = path.join(__dirname, 'tool'); require(file)", { tool: LOAD }, NOT_READ, "const file = path.join(__dirname, 'tool.cjs'); require(file)", TOOL],
    ['two scripts that differ only in the ending', "require('./u')", U, GUESSED, "require('./u.js')"],
    ['the same as a start', "run(process.execPath, [path.join(__dirname, 'u')])", U, GUESSED, "run(process.execPath, [path.join(__dirname, 'u.js')])"],
    ['the same as a preload', "const o = { execArgv: ['--require', path.join(__dirname, 'u')] };", U, GUESSED, "const o = { execArgv: ['--require', path.join(__dirname, 'u.js')] };"],
    ['a folder beside a script of its name', "require('./u/')", FOLDER, GUESSED, "require('./u/index.js')"],
  ]) {
    await t.test(what, () => {
      const at = (script, files) => compareReached(memory({ 'repo/scripts/hook.cjs': script, [HIDDEN]: '', ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`repo/scripts/${name}`, text])) }));
      const { files, findings } = at(source, beside);
      assert.equal(files.includes(HIDDEN), false, 'hidden from the graph');
      assert.match(findings.map(worded).join('\n'), by);
      const right = at(righted, besideRighted);
      assert.deepEqual([right.files.includes(HIDDEN), right.findings], [true, []], 'put right');
    });
  }
  assert.match(compareReached(memory({ 'repo/scripts/hook.cjs': "go();\ngo();\nrequire('./tool');", 'repo/scripts/tool': '' })).findings.map(worded).join(), /^repo\/scripts\/hook\.cjs:3: /);
  // What Node reads as data, and a file that is only named, are no scripts.
  for (const source of ["require('./t.json')", "require('./x.node')", "read(path.join(__dirname, 'tool'))", "run('tool', [path.join(__dirname, 'u')])", "require('./u.js'); require('./u.cjs')", "require('./v'); require('./v.json')"]) {
    assert.deepEqual(differencesOf(memory({ [FORM]: source, 'repo/scripts/t.json': '{}', 'repo/scripts/x.node': '', 'repo/scripts/tool': '', 'repo/scripts/u.js': '', 'repo/scripts/u.cjs': '', 'repo/scripts/v.json': '{}' }), FORM, source), [], source);
  }
});

// Each place of the comparison that lets something through, and beside it what must still be named or followed: [place, script,
// what names it (null: the graph follows or flags it itself), the ending of the script].
const LET_THROUGH = [
  ['createRequire that is called', "const { createRequire } = require('node:module'); createRequire(__filename)('./t.cjs');", null],
  ['createRequire that is called', "const { createRequire } = require('node:module'); createRequire(a); const make = createRequire;", MAKER],
  ['createRequire that is called', "const { createRequire } = require('node:module'); createRequire(a);\nconst k = 'function'\ncreateRequire(__filename)('./t.cjs');", UNSEEN],
  ['createRequire that is called', "class A { #createRequire; go() { return this.#createRequire(1); } }\nconst k = 'function'\ncreateRequire(__filename)('./t.cjs');", UNSEEN],
  ['createRequire that is called', 'createRequire(createRequire);', MAKER],
  ['createRequire that is called', 'createRequire(', UNREAD],
  ['a member held by its own name', `${MODULE} const createRequire = M.createRequire, make = createRequire;`, MAKER],
  ['a member held by its own name', `${MODULE} const createRequire = [M.createRequire];`, MAKER],
  ['a member held by its own name', `${MODULE} const createRequire = M.createRequire; go(createRequire);`, MAKER],
  ['a member held by its own name', `${MODULE} const createRequire = M['createRequire'];`, MAKER],
  ['an import by its own name', "import { createRequire } from 'node:module'; const make = createRequire;", MAKER, 'mjs'],
  ['an import by its own name', "import { createRequire, createRequire as make } from 'node:module';", MAKER, 'mjs'],
  ['an import by its own name', "import * as M from 'node:module'; const { createRequire: make } = M;", MAKER, 'mjs'],
  ['an import by its own name', "import { createRequire } from 'node:module'; export default createRequire;", MAKER, 'mjs'],
  ['a key of an object', 'const o = { createRequire: createRequire };', MAKER],
  ['a key of an object', `${MODULE} const o = { createRequire: M.createRequire };`, MAKER],
  ['a key of an object', `${MODULE} const o = { ...M, createRequire };`, MAKER],
  ['a key of an object', `${MODULE} const o = { createRequire() { return M.createRequire; } };`, MAKER],
  ['a name in a pattern', `${MODULE} const { createRequire } = M, { createRequire: make } = M;`, MAKER],
  ['a name in a pattern', `${MODULE} let createRequire; ({ createRequire } = M); go(createRequire);`, MAKER],
  ['a name in a pattern', `${MODULE} const { createRequire = M.createRequire } = o;`, MAKER],
  ['a name in a pattern', 'function f({ createRequire }) { return createRequire; }', MAKER],
  ['a declared name', 'function createRequire() {} go(createRequire);', MAKER],
  ['a declared name', `${MODULE} let createRequire; [createRequire] = [M.createRequire];`, MAKER],
  ['a declared name', `${MODULE} const f = (createRequire = M.createRequire) => 1;`, MAKER],
  ['a declared name', 'try { go(); } catch (createRequire) { throw createRequire; }', MAKER],
  ['no setting: a method, a pattern, a field without a value', 'const o = a ? {} : { execArgv() {}, execArgv };', SETTING],
  ['no setting: a method, a pattern, a field without a value', 'const { execArgv } = a ? {} : { execArgv };', SETTING],
  ['no setting: a method, a pattern, a field without a value', 'class Options { execArgv; execArgv = list; }', SETTING],
  ['no setting: a method, a pattern, a field without a value', 'const o = a ? {} : { execArgv: b ? {} : { execArgv } };', SETTING],
  ['a private name', 'class A { #execArgv = list; execArgv = list; }', SETTING],
  ['a private name', 'class A { #a; go() { this.#a.execArgv ??= list; } }', SETTING],
  ['a private name', 'class A { #execArgv = b ? {} : { execArgv }; }', SETTING],
  ['a private name', 'class A { #execArgv = ; }', UNREAD],
  ['a Worker that the graph follows', `const { Worker } = ${THREADS}; new Worker(${HERE}); new (${THREADS}).Worker(name);`, WORKER],
  ['a Worker that the graph follows', `const { Worker } = ${THREADS}; new Worker(${HERE}, new (${THREADS}).Worker(${HERE}));`, WORKER],
  ['a Worker that the graph follows', `const threads = ${THREADS}; new threads.Worker(new (threads).Worker(name));`, WORKER],
  ['a Worker that the graph follows', `new (${THREADS}).Worker(`, UNREAD],
  ['data that Node does not run', "require('./t.json'); require('./tool');", /does not read repo\/scripts\/tool,/],
  ['data that Node does not run', "require('./tool.Json');", /does not read repo\/scripts\/tool\.Json,/],
  ['data that Node does not run', "require('./tool.node.txt');", /does not read repo\/scripts\/tool\.node\.txt,/],
  ['data that Node does not run', "require('./tool.');", /does not read repo\/scripts\/tool\.,/],
  ['a whole name', "require('./u.js'); require('./u');", /takes repo\/scripts\/u\.cjs for repo\/scripts\/u,/],
  ['a whole name', "require(path.join(__dirname, 'u', '..', 'u'));", /takes repo\/scripts\/u\.cjs for repo\/scripts\/u,/],
  ['a whole name', "require('./u.test');", /takes repo\/scripts\/u\.test\.js for repo\/scripts\/u\.test,/],
  ['a whole name', "require('./t.cjs'); require('./gone');", null],
  ['a text that is no mark', `${CP} module.exports = cp\n'?.' + x;`, LETTERS],
  ['a text that is no mark', `${CP} module.exports = cp\n'?.'; x = () => cp\n'?.';`, LETTERS],
  ['a text that is no mark', `${CP} module.exports = cp\n\`?.\${x}\`;`, null],
  ['a text that is no mark', `${CP} x = [a, cp\n'?.'];`, UNREAD],
  ['a class header that was asked about before', "class A { require(x) {} require(y) {} }\n{ require('./t.cjs')\n{} }", null],
  ['a class header that was asked about before', "class A extends b.c { require(x) {} static z = { require(x) {} } }\nif (a) { require('./t.cjs')\n{} }", null],
  ['a class header that was asked about before', "x = { require(x) {} };\n{ require('./t.cjs')\n{} }", null],
  ['a class header that was asked about before', "class A { m() { require('./t.cjs')\n{} } require(x) {} }", null],
  ['a script read as another kind', 'const = 1;', UNREAD, 'js'],
  ['a script read as another kind', "import a from './t.cjs'; with (a) {}", UNREAD, 'js'],
  ['a script read as another kind', 'with (a) {}', UNREAD, 'mjs'],
  ['a script read as another kind', "import './t.cjs';", UNREAD],
  ['a private name that is no load', "class A { #import; #require; go() { this.#import('./t.cjs'); this.#require?.(name); } }", UNSEEN],
  ['a private name that is no load', 'class A { #resolve; #fork; go() { this.#resolve(name); this.#fork?.(name); } }', UNSEEN],
  ['a private name that is no load', `class A { #execArgv = list; #fork; go() { (this.#fork)(${HERE}); } }`, UNSEEN],
  ['a private name that is no load', 'class A { #fork; go() { this.#fork?.(', UNREAD],
  ['a first argument or item', `${FORK} new Job(fork.name, fork, b);`, VALUE],
  ['a first argument or item', `${FORK} go(go(a, fork, b), c);`, VALUE],
  ['a first argument or item', `${FORK} go([[a, fork, b], c]);`, VALUE],
  ['a first argument or item', `${FORK} go(fork, fork, `, UNREAD],
  ['a branch of an if', `${FORK} if (a) go(b ? fork : c); else stop();`, VALUE],
  ['a branch of an if', `${FORK} if (a) stop();\n/'/.test(a); go(a, fork, b); //'`, VALUE],
  ['a branch of an if', `${FORK} if (a) { stop(); } else x = { go: b ? c : fork };`, VALUE],
  ['a branch of an if', `${FORK} if (a) x = b ? fork`, UNREAD],
  ['two values that end in one place', `${FORK} go(a, b ? c : fork, d);`, VALUE],
  ['two values that end in one place', `${FORK} x = [a, b ? c : d ? e : fork, f];`, VALUE],
  ['two values that end in one place', `${FORK} go(a, b ? c : d, e); go(a, b ? c : fork, d);`, VALUE],
  ['two values that end in one place', `${FORK} go(a, b ? c : fork`, UNREAD],
  ['as many values as the graph finds', `${CP} go(cp.fork); x = a ? cp.fork : null;`, VALUE],
  ['as many values as the graph finds', `${FORK} module.exports = { fork }; go(a, fork, b);`, VALUE],
  ['as many values as the graph finds', `const { Worker } = ${THREADS}; go(Worker); go(a, Worker, b);`, VALUE],
  ['as many values as the graph finds', `${FORK} go(fork); x = a ? fork : ;`, UNREAD],
  ['a private start without a file', `const threads = ${THREADS}; class A { #Pool = threads.Worker; go() { new this.#Pool; new this.#Pool(name); } }`, WORKER],
  ['a private start without a file', 'class A { #Worker; go() { new this.#Worker(); new this.#Worker(name); } }', WORKER],
  ['a private start without a file', `const threads = ${THREADS}; class A { #Pool = threads.Worker; go() { new this.#Pool(...list); } }`, WORKER],
  ['a private start without a file', 'class A { #Worker; go() { new this.#Worker(', UNREAD],
  ['a private name that starts nothing', 'class A { #Job = B; #Worker = C; go() { new this.#Job(a); new this.#Worker(b); } }', WORKER],
  ['a private name that starts nothing', `const threads = ${THREADS}; new threads.Worker(__filename); class A { #Pool = threads.Worker; go() { new this.#Pool(${HERE}); } }`, WORKER],
  ['a private name that starts nothing', `const threads = ${THREADS}; class A { #Job = B; static #Pool = threads.Worker; go() { new this.#Job(new A.#Pool(name)); } }`, WORKER],
  ['a private name that starts nothing', `const threads = ${THREADS}; class A { #Pool = threads.Worker; go() { new this.#Pool(a; } }`, UNREAD],
];
test('break list: beside each thing the comparison lets through, what is not that thing is named', () => {
  for (const [place, source, by, ending = 'cjs'] of LET_THROUGH) {
    const rel = `repo/scripts/form.${ending}`;
    const reader = memory({ [rel]: source, [HIDDEN]: '', ...Object.fromEntries(['t.json', 'tool', 'tool.Json', 'tool.node.txt', 'tool.', 'u.cjs', 'u.js', 'u.test.js'].map(name => [`repo/scripts/${name}`, ''])) });
    const named = differencesOf(reader, rel, source).map(worded).join('\n');
    if (by) { assert.match(named, by, `${place}: ${source}`); continue; }
    const { loads, unresolved, unresolvedSpawns } = edgesOf(reader, rel, source);
    assert.ok(loads.includes(HIDDEN) || unresolved.length + unresolvedSpawns.length, `${place}: ${source}`);
    assert.equal(named, '', `${place}: ${source}`);
  }
});

// The break list of the advice for a call the graph does not see (173): [the script, what names each call in it, in
// order]. Whichever advice a call gets, none goes unnamed.
const LINE = /which Node runs; write it on a line of its own/;
test('break list: each unseen call is still named, with the advice that ends it', () => {
  for (const [source, ...by] of [
    ["x = '.'\npath?.join(__dirname, 't.json')", BARE],
    [`${FORK} fork?.(${HERE}); x = 'function'\nfork(${HERE});`, BARE, LINE],
    ['require?.(require?.(name));', BARE, BARE],
    [`${FORK} fork?.(`, UNREAD],
    [`${FORK} x = 'function'\nfork /* ) */ (${HERE})`, LINE],
    [`${FORK} (fork /* one */)(${HERE}); x = 'function'\nfork(${HERE})`, BARE, LINE],
    [`${CP} go(((cp.fork))(${HERE}));`, BARE],
    [`${CP} (cp.fork)(`, UNREAD],
  ]) {
    const named = differencesOf(chain(source), FORM, source).map(worded);
    assert.equal(named.length, by.length, `${source}\n${named.join('\n')}`);
    named.forEach((said, n) => assert.match(said, by[n], source));
  }
});

// Each way the parser fails says which script was not read and the next step, whichever test asks it (#2249 row 160).
test('a parser that fails names the script and the next step', async t => {
  await t.test('another version', () => {
    parseScript('a.cjs', '');
    const acorn = require('acorn');
    const { version } = acorn;
    try {
      acorn.version = '8.19.0';
      assert.throws(() => compareReached(chain('')), /^Error: repo\/scripts\/hook\.cjs was not read: the JavaScript parser found here is acorn 8\.19\.0, not the pinned \d+\.\d+\.\d+, so its answer does not count; run npm ci in this checkout$/);
    } finally { acorn.version = version; }
  });
  // A checkout without node_modules: each test file that uses the parser is started where it is not found.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const hidden = `data:text/javascript,${encodeURIComponent("import Module from 'node:module'; const find = Module._resolveFilename; Module._resolveFilename = function (name, ...rest) { if (name === 'acorn') throw Object.assign(new Error(\"Cannot find module 'acorn'\"), { code: 'MODULE_NOT_FOUND' }); return find.call(this, name, ...rest); };")}`;
  await Promise.all([
    ['hook-scope-parser', 'the message names the script', FORM], ['startup-text-limits', 'every line the senders can send', 'repo/scripts/toolkit-governance-gate.cjs'],
    ['toolkit-setup-no-auto-merge', 'the readers of a typed approval', 'repo/scripts/toolkit-typed-approval.cjs'], ['checkout-fetch-limit', 'a script that cannot be read', 'a.cjs'],
  ].map(([file, name, script]) => t.test(`no parser, ${file}`, async () => {
    const { code, stdout } = await new Promise(done => execFile(process.execPath, ['--import', hidden, '--test-reporter=tap', '--test-name-pattern', name, path.join(__dirname, `${file}.test.cjs`)], { env, cwd: ROOT, maxBuffer: 1 << 26 }, (error, out) => done({ code: error?.code, stdout: out })));
    assert.equal(code, 1, stdout);
    assert.ok(stdout.includes(`${script} was not read: the readers-first check needs its JavaScript parser, the acorn dev dependency, which cannot be loaded here (MODULE_NOT_FOUND); run npm ci in this checkout`), stdout);
  })));
  await t.test('a script it cannot read', () => assert.throws(() => parseScript('a.cjs', 'go();\nconst = 1;'), { name: 'SyntaxError', message: /^a\.cjs:2: the parser cannot read this script \(.+\); correct that line, or write it plainer/ }));
  // Of the two readings of a .js file, the one that fits the script tells its line.
  await t.test('the line of the real error', () => {
    const said = (file, text) => { try { return parseScript(file, text).tree.type; } catch ({ message }) { return message; } };
    for (const [line, file, text] of [
      [3, 'a.js', "import a from './b.js';\n\ngo(;"], [2, 'a.js', "export const a = 1;\nwith (a) {}"], [1, 'a.js', "with (a) {}\nimport b from './b.js';"], [1, 'a.js', 'var a = 010;\nconst url = import.meta.url;'],
      [2, 'a.js', 'await go();\nlet = ;'], [2, 'a.js', 'with (a) {}\ngo(;'], [3, 'a.js', 'with (a) {}\nlet module;\nlet module;'], [2, 'a.cjs', "go();\nimport a from './b.js';"], [2, 'a.mjs', "import a from './b.js';\nlet a;"],
    ]) assert.equal(said(file, text).split(' (')[0], `${file}:${line}: the parser cannot read this script`, `${text}\n${said(file, text)}`);
    assert.match(worded(differencesOf(chain(''), FORM, 'go();\ngo(;')[0]), /form\.cjs:2: /);
  });
  await t.test('a module is read as one', () => {
    for (const file of ['a.mjs', 'a.js']) assert.equal(parseScript(file, "import fs from 'node:fs';").tree.sourceType, 'module', file);
    assert.throws(() => parseScript('a.cjs', "import fs from 'node:fs';"), /^SyntaxError: a\.cjs:1: the parser cannot read this script/);
  });
});

test('a script the parser cannot read, one that cannot be read at all and no scripts are never a pass', () => {
  assert.match(worded(compareReached(chain('const = 1;')).findings[0]), /form\.cjs:1: the parser cannot read this script/);
  const reader = chain('');
  const gone = { ...reader, readMany: rels => { const texts = reader.readMany(rels); if (rels.length > 1) texts.set(FORM, null); return texts; } };
  assert.ok(ownerReach(gone).nodes.has(FORM));
  assert.match(worded(compareReached(gone).findings[0]), /form\.cjs:1: the script cannot be read/);
  assert.throws(() => compareReached({ ...reader, isFile: () => false, readMany: rels => new Map(rels.map(rel => [rel, null])) }), /no script to compare/);
});
