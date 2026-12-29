'use strict';

// How the hook scope check and the merge checks find what a hook loads, starts and reads
// (repo/scripts/toolkit-hook-graph.cjs): each form is followed or flagged, never silent, in a time that
// grows with the text. The rules of the scope file are in hook-scope.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');
const randomPrograms = require('./support/random-programs.cjs');
const { GraphError, TreeReader, dataPathsOf, edgesOf, graph } = require('../scripts/toolkit-hook-graph.cjs');
const { tokenize } = require('../scripts/toolkit-js-tokens.cjs');
const { ENTRY, ROOT, fixture, has, row, sharedLib, tempRoot, write } = require('./support/hook-scope-fixture.cjs');

test('node child-process edges: node with a script path through any call, fork and workers, not other programs', t => {
  const root = tempRoot(t, 'spawn');
  for (const rel of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(name => `repo/scripts/${name}.cjs`)) write(root, rel, "'use strict';\n");
  const edges = source => edgesOf(new TreeReader(root), 'repo/scripts/a.cjs', source);
  const source = [
    "const path = require('node:path');",
    "const cp = require('node:child_process');",
    "const B = path.join(__dirname, 'b.cjs');",
    "cp.spawnSync(process.execPath, [B, '--json']);",
    "cp.spawn(process.execPath, ['--no-warnings', path.join(__dirname, 'c.cjs')], { detached: true });",
    "cp.execFileSync(process.execPath, [__filename, 'check']);",
    "cp.fork(path.join(__dirname, 'd'));",
    "cp.spawnSync('git', ['status']);",
    "cp.execFile('gh', [path.join(__dirname, 'e.cjs')]);",
    "class Runner { fork(name) { return name; } }",
    // A launch helper of the file's own, given node as process.execPath or by name.
    'const run = (program, list) => cp.spawnSync(program, list);',
    "run(process.execPath, [path.join(__dirname, 'f.cjs')]);",
    "run('node', ['--no-warnings', path.join(__dirname, 'g.cjs')]);",
    "const { Worker } = require('node:worker_threads');",
    "new Worker(path.join(__dirname, 'h.cjs'));",
    // Node's own folder, a lookup by name and a message are not launches.
    'const home = path.dirname(process.execPath);',
    "which('node');",
    "console.log('node a.cjs');",
  ].join('\n');
  const found = edges(source);
  assert.deepEqual(found.spawned, ['a', 'b', 'c', 'd', 'f', 'g', 'h'].map(name => `repo/scripts/${name}.cjs`));
  assert.deepEqual(found.unresolvedSpawns, []);
  assert.deepEqual(found.loads, [], 'a child process is not a require');
  const bad = edges([
    "const cp = require('node:child_process');",
    "const path = require('node:path');",
    'cp.spawnSync(process.execPath, args);',
    'cp.spawnSync(process.execPath, [...args]);',
    "cp.spawnSync(process.execPath, ['relative.cjs']);",
    "cp.spawnSync(process.execPath, [path.join(__dirname, 'missing.cjs')]);",
    "cp.spawnSync(process.execPath, [path.join(__dirname, '..', '..', '..', 'outside.cjs')]);",
    'cp.fork(script);',
    // Node held as a value, launched through a helper with no list, by name with no list, a shell
    // command line, and a worker named by a variable.
    'const spec = { command: process.execPath, args: [] };',
    'run(process.execPath, list);',
    "run('node', list);",
    "cp.execSync('node tool.cjs --check');",
    'cp.exec(`node ${tool}`);',
    'new Worker(file);',
  ].join('\n'));
  assert.deepEqual(bad.spawned, []);
  const said = bad.unresolvedSpawns.join('\n');
  assert.equal(bad.unresolvedSpawns.length, 12, said);
  for (const pattern of [
    /spawnSync\(process\.execPath, args\) has no literal argument list/, /spawnSync\(process\.execPath, \[\.\.\.args\]\) names no script/,
    /spawnSync\('relative\.cjs'\) is relative to the working folder/, /missing\.cjs'\) finds no file/, /outside\.cjs'\) leaves the repository/, /fork\(script\) names no script/,
    /process\.execPath held as a value \(\{command:process\.execPath\)/, /run\(process\.execPath, list\) has no literal argument list/, /run\('node', list\) has no literal argument list/,
    /execSync\('node tool\.cjs --check\.\.\.'\) is a shell command line/, /exec\('node \.\.\.'\) is a shell command line/, /new Worker\(file\) names no script/,
  ]) assert.match(said, pattern);
});

// Every other way a script can start node or load a module: each form is followed (an edge to t.cjs)
// or flagged (the walk fails closed unless the site is declared), never silent. Rows from the second
// review of the hook load graph: launch forms, a second script in one list, a name bound twice, and
// loads other than require(...).
test('launch and load forms beyond the plain ones are followed or flagged, never silent', t => {
  const root = tempRoot(t, 'forms');
  for (const name of ['a', 't', 'u']) write(root, `repo/scripts/${name}.cjs`, "'use strict';\n");
  write(root, 'repo/scripts/child_process-helpers.mjs', 'export const x = 1;\n');
  // a.cjs's full path as NODE_OPTIONS writes it (forward slashes inside double quotes).
  const NODE_A = path.join(root, 'repo', 'scripts', 'a.cjs').replace(/\\/g, '/');
  const P = "const path = require('node:path');\nconst cp = require('node:child_process');\n";
  const T = "path.join(__dirname, 't.cjs')";
  const A = "path.join(__dirname, 'a.cjs')";
  const edges = body => edgesOf(new TreeReader(root), 'repo/scripts/u.cjs', P + body);
  const TS = 'repo/scripts/t.cjs';
  const AS = 'repo/scripts/a.cjs';
  // [row, body, expected { spawned, loads, flagged: patterns }]
  const rows = [
    // node as the program, however it is named
    ['process?.execPath', `cp.spawnSync(process?.execPath, [${T}]);`, { spawned: [TS] }],
    ["process['execPath']", `cp.spawnSync(process['execPath'], [${T}]);`, { spawned: [TS] }],
    ['globalThis.process.execPath', `cp.spawnSync(globalThis.process.execPath, [${T}]);`, { spawned: [TS] }],
    ["a const holding require('node:process'), then proc.execPath", `const proc = require('node:process');\ncp.spawnSync(proc.execPath, [${T}]);`, { spawned: [TS] }],
    ["require('node:process').execPath", `cp.spawnSync(require('node:process').execPath, [${T}]);`, { spawned: [TS] }],
    ["require('process').execPath", `cp.spawnSync(require('process').execPath, [${T}]);`, { spawned: [TS] }],
    ['(process).execPath', `cp.spawnSync((process).execPath, [${T}]);`, { spawned: [TS] }],
    ["process?.['execPath']", `cp.spawnSync(process?.['execPath'], [${T}]);`, { spawned: [TS] }],
    ["require('node:process').execPath held in a spec", "const spec = { command: require('node:process').execPath };", { flagged: [/^require\('node:process'\)\.execPath held as a value/] }],
    ['execPath read off a computed member, held in a spec', 'const spec = { command: hosts[name].execPath };', { flagged: [/execPath held as a value/] }],
    ['execPath read, then trimmed', `cp.spawnSync(process.execPath.trim(), [${T}]);`, { flagged: [/process\.execPath held as a value/] }],
    ['a destructured execPath, launched', `const { execPath } = process;\ncp.spawnSync(execPath, [${T}]);`, { spawned: [TS] }],
    ['a renamed destructured execPath, held in a spec', 'const { execPath: node } = process;\nconst spec = { command: node };', { flagged: [/^node held as a value \(\{command:node\}/] }],
    ['process.argv[0]', `cp.spawnSync(process.argv[0], [${T}]);`, { spawned: [TS] }],
    ['process.argv0', `cp.spawnSync(process.argv0, [${T}]);`, { spawned: [TS] }],
    ["const NODE = 'node'", `const NODE = 'node';\ncp.spawnSync(NODE, [${T}]);`, { spawned: [TS] }],
    ['a `node` template', `cp.spawnSync(\`node\`, [${T}]);`, { spawned: [TS] }],
    ['a full path to node', `cp.spawnSync('/usr/bin/node', [${T}]);\ncp.spawnSync('C:\\\\Program Files\\\\nodejs\\\\node.exe', [${T}]);`, { spawned: [TS] }],
    ['cmd.exe /c node t', `cp.spawnSync('cmd.exe', ['/d', '/s', '/c', 'node', ${T}]);`, { spawned: [TS] }],
    ["'node' + a script", `cp.execSync('node' + ' ' + ${T});`, { flagged: [/execSync\('node'\+.*shell command line/] }],
    ['a node command line in a const', "const CMD = 'node t.cjs';\ncp.execSync(CMD);", { flagged: [/execSync\(CMD\) is a shell command line/] }],
    ['an execPath read held as a value', 'const options = { program: process.argv0 };', { flagged: [/process\.argv0 held as a value/] }],
    // fork and Worker by other names
    ['an aliased fork', `const { fork: start } = require('node:child_process');\nstart(${T});`, { spawned: [TS] }],
    ['fork held in a const', `const start = cp.fork;\nstart(${T});`, { spawned: [TS] }],
    ['new threads.Worker(t)', `const threads = require('node:worker_threads');\nnew threads.Worker(${T});`, { spawned: [TS] }],
    ['an aliased Worker', `const { Worker: W } = require('node:worker_threads');\nnew W(${T});`, { spawned: [TS] }],
    // every script in one launch list
    ["['-r', a, t]: a preload, then the main script", `cp.spawnSync(process.execPath, ['-r', ${A}, ${T}]);`, { spawned: [AS, TS] }],
    ["['--test', a, t]: two test files", `cp.spawnSync(process.execPath, ['--test', ${A}, ${T}]);`, { spawned: [AS, TS] }],
    ['[t, a flag, a value]: one script and its arguments', `cp.spawnSync(process.execPath, [${T}, '--check', value]);`, { spawned: [TS] }],
    // a name bound more than once
    ['the same const name in two functions', `function one() { const script = ${A}; return cp.spawnSync(process.execPath, [script]); }\nfunction two() { const script = ${T}; return cp.spawnSync(process.execPath, [script]); }`, { spawned: [AS, TS] }],
    ['a parameter that shadows a file const', `const script = ${A};\nfunction runNode(script) { return cp.spawnSync(process.execPath, [script]); }\nrunNode(${T});`, { flagged: [/names no script the check can follow/] }],
    ['an arrow parameter that shadows a file const', `const script = ${A};\nconst runNode = script => cp.spawnSync(process.execPath, [script]);\nrunNode(${T});`, { flagged: [/names no script the check can follow/] }],
    ['a let in an inner block that shadows a file const', `const script = ${A};\n{\n  let script = ${T};\n  cp.spawnSync(process.execPath, [script]);\n}`, { flagged: [/names no script the check can follow/] }],
    ['a second declarator that shadows a file const', `const script = ${A};\nfunction two() { const x = 1, script = ${T}; return cp.spawnSync(process.execPath, [script]); }`, { spawned: [TS] }],
    ['a destructured name that shadows a file const', `const script = ${A};\nfunction two(options) { const { script } = options; return cp.spawnSync(process.execPath, [script]); }`, { flagged: [/names no script the check can follow/] }],
    ['a required module through a shadowed name', `const lib = './t.cjs';\nfunction load(lib) { return require(lib); }`, { flagged: [/require\(lib\)/] }],
    ['a parameter of a method named by a string', `const script = ${A};\nconst api = { 'run'(script) { return cp.spawnSync(process.execPath, [script]); } };`, { flagged: [/names no script the check can follow/] }],
    ['a parameter of a method with a computed name', `const script = ${A};\nconst api = { ['run'](script) { return cp.spawnSync(process.execPath, [script]); } };`, { flagged: [/names no script the check can follow/] }],
    ['a parameter of a class method with a symbol name', `const script = ${A};\nclass K { [Symbol.for('r')](script) { return cp.spawnSync(process.execPath, [script]); } }`, { flagged: [/names no script the check can follow/] }],
    // a load call followed by a block is still a call, unless it is a class or object member
    ["class A extends require('./t.cjs') {}", "class A extends require('./t.cjs') {}", { loads: [TS] }],
    ["module.exports = class extends require('./t.cjs') {}", "module.exports = class extends require('./t.cjs') {};", { loads: [TS] }],
    ['a require, then a block on the next line', "require('./t.cjs')\n{\n  const x = 1;\n}", { loads: [TS] }],
    ['a require in an if, then a block on the next line', "if (ok) require('./t.cjs')\n{\n  const x = 1;\n}", { loads: [TS] }],
    ['a require in a block, then a block', "{\n  require('./t.cjs')\n  {\n    const x = 1;\n  }\n}", { loads: [TS] }],
    // a property named class, and a bare yield or return on its own line, open a block, not a class
    // body or an object literal
    ['a block after a line ending in a property named class', "const kind = el.class\n{\n  require('./t.cjs')\n  {}\n}", { loads: [TS] }],
    ['a block after a bare yield on its own line', "function* steps() {\n  yield\n  {\n    require('./t.cjs')\n    {}\n  }\n}", { loads: [TS] }],
    ['a block after a bare return on its own line', "function done() {\n  return\n  {\n    require('./t.cjs')\n    {}\n  }\n}", { loads: [TS] }],
    // execPath read through a computed key
    ["process[k], k a const holding 'execPath'", `const k = 'execPath';\ncp.spawnSync(process[k], [${T}]);`, { spawned: [TS] }],
    ["proc[k], k a const holding 'execPath', held in a spec", "const k = 'execPath';\nconst spec = { command: proc[k] };", { flagged: [/^proc\[k\] held as a value/] }],
    ["process['exec' + 'Path'] as a launch's program", `cp.spawnSync(process['exec' + 'Path'], [${T}]);`, { spawned: [TS] }],
    ["process['exec' + 'Path'] held in a spec", "const spec = { command: process['exec' + 'Path'] };", { flagged: [/^process\['exec'\+'Path'\] held as a value/] }],
    ['process[name] held in a spec', 'const spec = { command: process[name] };', { flagged: [/^process\[name\] held as a value/] }],
    // loads other than require(...)
    ["import('./t.cjs')", "module.exports = () => import('./t.cjs');", { loads: [TS] }],
    ['import(name)', 'module.exports = name => import(name);', { flagged: [/import\(name\)/] }],
    ["module.require('./t.cjs')", "module.require('./t.cjs');", { loads: [TS] }],
    ['module.require(name)', 'module.exports = name => module.require(name);', { flagged: [/require\(name\)/] }],
    ['require held as a value', "const r = require;\nr('./t.cjs');", { flagged: [/require used as a value/] }],
    ['createRequire', "const { createRequire } = require('node:module');\ncreateRequire(__filename)('./t.cjs');", { flagged: [/createRequire/] }],
    // fork and Worker reached other than by a call of their name
    ["cp['fork'](t)", `cp['fork'](${T});`, { flagged: [/^fork used as a value \(cp\['fork'\]/] }],
    ['cp.fork.bind(cp)', `const start = cp.fork.bind(cp);\nstart(${T});`, { flagged: [/^fork used as a value \(cp\.fork\.bind/] }],
    ['Reflect.apply(cp.fork, ...)', `Reflect.apply(cp.fork, cp, [${T}]);`, { flagged: [/^fork used as a value \(cp\.fork,cp/] }],
    ["new (require('node:worker_threads').Worker)(t)", `new (require('node:worker_threads').Worker)(${T});`, { flagged: [/^Worker used as a value/] }],
    // module loads other than a require call
    ['module.require held as a value', `const r = module.require;\nr(${T});`, { flagged: [/^require used as a value \(module\.require/] }],
    ['{ require: r } = module', `const { require: r } = module;\nr(${T});`, { flagged: [/^require used as a value \(\{require:r\}=module/] }],
    ['module.require.call(...)', `module.require.call(module, ${T});`, { flagged: [/^require used as a value \(module\.require\.call/] }],
    ["require('node:module')._load(...)", `require('node:module')._load(${T});`, { flagged: [/^_load\(.*loads what the check cannot follow$/] }],
    // node's path from argv, or handed to a helper
    ['process.argv.at(0)', `cp.spawnSync(process.argv.at(0), [${T}]);`, { spawned: [TS] }],
    ['process.argv.at(0) held in a spec', 'const spec = { command: process.argv.at(0) };', { flagged: [/^process\.argv\.at\(0\) held as a value/] }],
    ['a destructured argv, argv[0]', `const { argv } = process;\ncp.spawnSync(argv[0], [${T}]);`, { spawned: [TS] }],
    ['a renamed destructured argv, held in a spec', 'const { argv: args } = process;\nconst spec = { command: args[0] };', { flagged: [/^args\.0 held as a value/] }],
    ["a helper given node's path alone", `function run(program) { return cp.spawnSync(program, [${T}]); }\nrun(process.execPath);`, { flagged: [/^process\.execPath given alone to run\(\.\.\.\)/] }],
    // what a launch list or a command line hides
    ['a variable main script after a preload', `cp.spawnSync(process.execPath, ['--require', ${A}, main]);`, { spawned: [AS], flagged: [/names a main script after a preload the check cannot follow/] }],
    ["['node', t].join(' ') given to execSync", `cp.execSync(['node', ${T}].join(' '));`, { flagged: [/^execSync\(\['node'.*is a shell command line/] }],
    ['npx node t', `cp.spawnSync('npx', ['node', ${T}]);`, { flagged: [/^spawnSync\('npx'.*starts node through npx/] }],
    ["an 'npx node t' command line", "cp.execSync('npx node t.cjs');", { flagged: [/^execSync\('npx node t\.cjs.*shell command line/] }],
    // static ESM imports and re-exports
    ["import x from './t.cjs'", "import x from './t.cjs';", { loads: [TS] }],
    ["import './t.cjs'", "import './t.cjs';", { loads: [TS] }],
    ["import { a as b } from './t.cjs'", "import def, { a as b } from './t.cjs';", { loads: [TS] }],
    ["export { y } from './t.cjs'", "export { y } from './t.cjs';", { loads: [TS] }],
    ["export * from './a.cjs'", "export * as all from './a.cjs';", { loads: [AS] }],
    ["import from a missing file", "import x from './gone.cjs';", { flagged: [/^import\('\.\/gone\.cjs'\) finds no file$/] }],
    ['an import statement with no module', 'import x;', { flagged: [/^an import statement \(x;\) names no module/] }],
    // process reached through a group, globalThis, require or a const
    ['(process)[name]', `cp.spawnSync((process)[name], [${T}]);`, { spawned: [TS] }],
    ['(process)[name] held in a spec', 'const spec = { command: (process)[name] };', { flagged: [/^\(process\)\[name\] held as a value/] }],
    ["(process)['exec' + 'Path'] held in a spec", "const spec = { command: (process)['exec' + 'Path'] };", { flagged: [/^\(process\)\['exec'\+'Path'\] held as a value/] }],
    ["globalThis['process'][name]", `cp.spawnSync(globalThis['process'][name], [${T}]);`, { spawned: [TS] }],
    ["globalThis['process'][name] held in a spec", "const spec = { command: globalThis['process'][name] };", { flagged: [/held as a value/] }],
    ["require('node:process')[name]", `cp.spawnSync(require('node:process')[name], [${T}]);`, { spawned: [TS] }],
    ["require('node:process')[name] held in a spec", "const spec = { command: require('node:process')[name] };", { flagged: [/^require\('node:process'\)\[name\] held as a value/] }],
    ['const p = process; p[name]', `const p = process;\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    ['const p = process; p[name] held in a spec', 'const p = process;\nconst spec = { command: p[name] };', { flagged: [/^p\[name\] held as a value/] }],
    // child_process and worker_threads taken by an ESM import (`esm`: the file has no require prefix)
    ["import cp from child_process, then cp['fork'](t)", `import cp from 'node:child_process';\ncp['fork'](${T});`, { esm: true, flagged: [/^fork used as a value \(cp\['fork'\]/] }],
    ['import * as cp, then cp.fork.bind(cp)', `import * as cp from 'node:child_process';\nconst start = cp.fork.bind(cp);\nstart(${T});`, { esm: true, flagged: [/^fork used as a value \(cp\.fork\.bind/] }],
    ["import cp, { spawn }, then cp['fork'](t)", `import cp, { spawn } from 'child_process';\ncp['fork'](${T});`, { esm: true, flagged: [/^fork used as a value \(cp\['fork'\]/] }],
    ['import { fork as start }', `import { fork as start } from 'node:child_process';\nstart(${T});`, { esm: true, spawned: [TS] }],
    ['import { Worker as W }', `import { Worker as W } from 'node:worker_threads';\nnew W(${T});`, { esm: true, spawned: [TS] }],
    ["import wt from worker_threads, then new wt['Worker'](t)", `import wt from 'node:worker_threads';\nnew wt['Worker'](${T});`, { esm: true, flagged: [/^Worker used as a value \(wt\['Worker'\]/] }],
    // node's own loader held as a value or read through a computed key
    ["require('node:module')._load held in a const", `const load = require('node:module')._load;\nload(${T});`, { flagged: [/^_load used as a value \(.*\._load;.*\) loads what the check cannot follow$/] }],
    ['_load destructured', `const { _load } = require('node:module');\n_load(${T});`, { flagged: [/^_load used as a value \(\{_load\}=require/] }],
    ["Module['_load'](t)", `const Module = require('node:module');\nModule['_load'](${T});`, { flagged: [/^_load used as a value \(Module\['_load'\]/] }],
    // require read through a computed key of module
    ["module['require'](t)", `module['require'](${T});`, { flagged: [/^require used as a value \(module\['require'\]/] }],
    ["module?.['require']('./t.cjs')", "module?.['require']('./t.cjs');", { flagged: [/^require used as a value \(module\?\.\['require'\]/] }],
    // a node command line built from a list and held in a const, and npx with its own flags first
    ["['node', t].join(' ') held in a const", `const line = ['node', ${T}].join(' ');\ncp.execSync(line);`, { flagged: [/^execSync\(line\) is a shell command line/] }],
    ["an 'npx -y node t' command line", "cp.execSync('npx -y node t.cjs');", { flagged: [/^execSync\('npx -y node t\.cjs.*shell command line/] }],
    ["an 'npx --package=x -p y node t' command line", "cp.execSync('npx --package=x -p y node t.cjs');", { flagged: [/^execSync\('npx --package=x -p y node.*shell command line/] }],
    // a preload written as one --flag=module item, and a main script after a preload
    ["'--import=./a.cjs', then t", `cp.spawnSync(process.execPath, ['--import=./a.cjs', ${T}]);`, { spawned: [TS], flagged: [/^spawnSync\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    ["'--require=<a's full path>', then t", `cp.spawnSync(process.execPath, [${JSON.stringify(`--require=${path.join(root, 'repo', 'scripts', 'a.cjs')}`)}, ${T}]);`, { spawned: [AS, TS] }],
    ["'--import=./a.cjs', then a variable main script", "cp.spawnSync(process.execPath, ['--import=./a.cjs', main]);", { flagged: [/^spawnSync\('\.\/a\.cjs'\) is relative/, /names a main script after a preload the check cannot follow/] }],
    ["'--inspect=9229' is no preload", `cp.spawnSync(process.execPath, ['--inspect=9229', ${T}]);`, { spawned: [TS] }],
    ["['-r', a, 'main.cjs']: a relative main script after a preload", `cp.spawnSync(process.execPath, ['-r', ${A}, 'main.cjs']);`, { spawned: [AS], flagged: [/^spawnSync\('main\.cjs'\) is relative to the working folder$/] }],
    // process held through globalThis other than as globalThis.process
    ["const p = globalThis['process']; p[name]", `const p = globalThis['process'];\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    ['const p = globalThis?.process; p[name]', `const p = globalThis?.process;\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    ['const { process: p } = globalThis; p[name]', `const { process: p } = globalThis;\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    ["const p = globalThis['process'], held in a spec", "const p = globalThis['process'];\nconst spec = { command: p[name] };", { flagged: [/^p\[name\] held as a value/] }],
    ['const { process: p } = globalThis, held in a spec', 'const { process: p } = globalThis;\nconst spec = { command: p[name] };', { flagged: [/^p\[name\] held as a value/] }],
    // process assigned inside a ternary, where `process :` is no destructuring key
    ['ok ? p = process : 0; p[name]', `let p;\nok ? p = process : 0;\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    ['ok ? p = process : 0, held in a spec', 'let p;\nok ? p = process : 0;\nconst spec = { command: p[name] };', { flagged: [/^p\[name\] held as a value/] }],
    ["ok ? p = globalThis['process'] : 0; p[name]", `let p;\nok ? p = globalThis['process'] : 0;\ncp.spawnSync(p[name], [${T}]);`, { spawned: [TS] }],
    // fork or Worker handed on by an export or a re-export: only an import clause names it
    ['a required fork exported under another name', "const { fork } = require('node:child_process');\nexport { fork as run };", { flagged: [/^fork handed on by an export \(export\{fork as run\}\)/] }],
    ['an imported fork exported under another name', "import { fork } from 'node:child_process';\nexport { fork as run };", { esm: true, flagged: [/^fork handed on by an export \(export\{fork as run\}\)/] }],
    ['an imported fork exported as itself', "import { fork } from 'node:child_process';\nexport { fork };", { esm: true, flagged: [/^fork handed on by an export \(export\{fork\}\)/] }],
    ['fork re-exported from child_process under another name', "export { fork as run } from 'node:child_process';", { esm: true, flagged: [/^fork handed on by an export \(export\{fork as run\}\)/] }],
    ['Worker re-exported from worker_threads', "export { Worker } from 'node:worker_threads';", { esm: true, flagged: [/^Worker handed on by an export \(export\{Worker\}\)/] }],
    ['everything re-exported from child_process', "export * from 'node:child_process';", { esm: true, flagged: [/^export \* from 'node:child_process' hands on fork or Worker/] }],
    ['child_process re-exported as a namespace', "export * as cp from 'child_process';", { esm: true, flagged: [/^export \* from 'child_process' hands on fork or Worker/] }],
    // child_process from a dynamic import: held by a name, or handed on
    ["const dyn = await a dynamic import of child_process, then dyn['fork'](t)", `const dyn = await import('node:child_process');\ndyn['fork'](${T});`, { flagged: [/^fork used as a value \(dyn\['fork'\]/] }],
    ['a dynamic import of child_process handed to then', "import('node:child_process').then(run);", { flagged: [/^import\('node:child_process'\) hands on child_process/] }],
    ['a dynamic import of child_process destructured for its default', `const { default: m } = await import('child_process');\nm[name](${T});`, { flagged: [/^import\('child_process'\) hands on child_process/] }],
    ['(await a dynamic import of child_process).fork(t)', `(await import('node:child_process')).fork(${T});`, { spawned: [TS] }],
    // a preload set in a launch's options or environment
    ["execArgv: ['-r', a]", `cp.fork(${T}, [], { execArgv: ['-r', ${A}] });`, { spawned: [AS, TS] }],
    ["execArgv: ['--require', './a.cjs']", `cp.fork(${T}, [], { execArgv: ['--require', './a.cjs'] });`, { spawned: [TS], flagged: [/^execArgv\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    ['execArgv through a const list', `const FLAGS = ['--import', ${A}];\ncp.fork(${T}, [], { execArgv: FLAGS });`, { spawned: [AS, TS] }],
    ['execArgv the check cannot evaluate', `cp.fork(${T}, [], { execArgv: flags });`, { spawned: [TS], flagged: [/^execArgv set to \(flags\) preloads what the check cannot follow$/] }],
    ["NODE_OPTIONS: '--require \"<a's full path>\"'", `cp.spawnSync(process.execPath, [${T}], { env: { ...process.env, NODE_OPTIONS: ${JSON.stringify(`--require "${NODE_A}"`)} } });`, { spawned: [AS, TS] }],
    ["NODE_OPTIONS: '-r ./a.cjs'", `cp.spawnSync(process.execPath, [${T}], { env: { NODE_OPTIONS: '-r ./a.cjs' } });`, { spawned: [TS], flagged: [/^NODE_OPTIONS\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    ['NODE_OPTIONS the check cannot evaluate', `cp.spawnSync(process.execPath, [${T}], { env: { NODE_OPTIONS: opts } });`, { spawned: [TS], flagged: [/^NODE_OPTIONS set to \(opts\) preloads what the check cannot follow$/] }],
    ["process.env.NODE_OPTIONS = '--import=./a.cjs'", "process.env.NODE_OPTIONS = '--import=./a.cjs';", { flagged: [/^NODE_OPTIONS\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    ["env['NODE_OPTIONS'] += a value the check cannot evaluate", "env['NODE_OPTIONS'] += extra;", { flagged: [/^NODE_OPTIONS set to \(extra;\) preloads/] }],
    // node on Windows reads NODE_OPTIONS in any letter case, and a literal computed key sets it too
    ["node_options: '--require \"<a's full path>\"'", `cp.spawnSync(process.execPath, [${T}], { env: { node_options: ${JSON.stringify(`--require "${NODE_A}"`)} } });`, { spawned: [AS, TS] }],
    ["Node_Options: '-r ./a.cjs'", `cp.spawnSync(process.execPath, [${T}], { env: { Node_Options: '-r ./a.cjs' } });`, { spawned: [TS], flagged: [/^NODE_OPTIONS\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    ["['NODE_OPTIONS']: a value the check cannot evaluate", `cp.spawnSync(process.execPath, [${T}], { env: { ...process.env, ['NODE_OPTIONS']: opts } });`, { spawned: [TS], flagged: [/^NODE_OPTIONS set to \(opts\) preloads what the check cannot follow$/] }],
    ["process.env.node_options = '--import=./a.cjs'", "process.env.node_options = '--import=./a.cjs';", { flagged: [/^NODE_OPTIONS\('\.\/a\.cjs'\) is relative to the working folder$/] }],
    // a shell command line that starts node after its first word
    ["'cd x && node t.cjs'", "cp.execSync('cd x && node t.cjs');", { flagged: [/^execSync\('cd x && node t\.cjs.*shell command line/] }],
    ["'env node t.cjs'", "cp.execSync('env node t.cjs');", { flagged: [/^execSync\('env node t\.cjs.*shell command line/] }],
    ["'/usr/bin/node t.cjs'", "cp.execSync('/usr/bin/node t.cjs');", { flagged: [/^execSync\('\/usr\/bin\/node t\.cjs.*shell command line/] }],
    ["'NODE_ENV=test node t.cjs'", "cp.exec('NODE_ENV=test node t.cjs');", { flagged: [/^exec\('NODE_ENV=test node t\.cjs.*shell command line/] }],
    ["'npx node@20 t.cjs' and 'npm exec -- node t.cjs'", "cp.execSync('npx node@20 t.cjs');\ncp.execSync('npm exec -- node t.cjs');", { flagged: [/^execSync\('npx node@20/, /^execSync\('npm exec -- node/] }],
    ['bash -c "node t.cjs"', `cp.execSync('bash -c "node t.cjs"');`, { flagged: [/^execSync\('bash -c "node t\.cjs".*shell command line/] }],
    ["sh -c given 'cd x && node t.cjs'", "cp.spawnSync('sh', ['-c', 'cd x && node t.cjs']);", { flagged: [/^spawnSync\(\.\.\., \['cd x && node t\.cjs.*shell command line/] }],
    // node named anywhere in a command counts, whatever runs it
    ...['cross-env A=1 node t.cjs', 'dotenv -- node t.cjs', 'stdbuf -oL node t.cjs', 'winpty node t.cjs', 'ssh host node t.cjs', 'git bisect run node t.cjs', 'nodemon --exec=node t.cjs']
      .map(line => [`'${line}'`, `cp.execSync('${line}');`, { flagged: [new RegExp(`^execSync\\('${line}\\.\\.\\.'\\) is a shell command line`)] }]),
    ["'cd ' + dir + ' && node ' + script", "cp.execSync('cd ' + dir + ' && node ' + script);", { flagged: [/^execSync\('cd '\+dir\+' && node '\+script\) is a shell command line/] }],
    ["a const holding 'cd ' + dir + ' && node ' + script", "const line = 'cd ' + dir + ' && node ' + script;\ncp.execSync(line);", { flagged: [/^execSync\(line\) is a shell command line/] }],
    ['a const template with two parts', 'const line = `cd ${dir} &&\n node ${script}`;\ncp.execSync(line);', { flagged: [/^execSync\(line\) is a shell command line/] }],
    ['a template joined with such a text', "cp.execSync(`cd ${dir}` + ' && node t.cjs');", { flagged: [/^execSync\(.* && node t\.cjs'\) is a shell command line/] }],
    ["(ok ? 'cross-env node ' : '') + script", "cp.execSync((ok ? 'cross-env node ' : '') + script);", { flagged: [/^execSync\(\(ok\?'cross-env node ':''\)\+script\) is a shell command line/] }],
    ["['cross-env', 'node', script].join(' ')", "cp.execSync(['cross-env', 'node', script].join(' '));", { flagged: [/^execSync\(\['cross-env','node',script\]\.join\(' '\)\) is a shell command line/] }],
    ['a const list joined into such a line', "const parts = ['cross-env', 'node', script];\ncp.execSync(parts.join(' '));", { flagged: [/^execSync\(parts\) is a shell command line/] }],
    ["sh -c given 'cd ' + dir + ' && node ' + script", "cp.spawnSync('sh', ['-c', 'cd ' + dir + ' && node ' + script]);", { flagged: [/^spawnSync\(\.\.\., \['cd '\+dir\+' && node '\+script\]\) is a shell command line/] }],
    ["spawn('cross-env', ['A=1', 'node', t])", `cp.spawn('cross-env', ['A=1', 'node', ${T}]);`, { flagged: [/^spawn\('cross-env', \['A=1'.*starts node through another program/] }],
    ["spawn(runner, ['--', 'node', t]), a program the check cannot evaluate", `cp.spawn(runner, ['--', 'node', ${T}]);`, { flagged: [/^spawn\(runner, \['--'.*starts node through another program/] }],
    ["execFileSync('ssh', ['host', 'node t.cjs'])", "cp.execFileSync('ssh', ['host', 'node t.cjs']);", { flagged: [/^execFileSync\('ssh', \['host'.*starts node through another program/] }],
    ["ssh given 'cd x && node t.cjs'", "cp.spawnSync('ssh', ['host', 'cd x && node t.cjs']);", { flagged: [/^spawnSync\('ssh', \['host'.*starts node through another program/] }],
    ["timeout given a list item 'cd . && node ' + script", "cp.spawnSync('timeout', ['5', 'sh', '-c', 'cd . && node ' + script]);", { flagged: [/^spawnSync\('timeout', \['5'.*starts node through another program/] }],
    ["['cd x', 'node t.cjs'].join(' && ')", "cp.execSync(['cd x', 'node t.cjs'].join(' && '));", { flagged: [/^execSync\(\['cd x','node t\.cjs'\]\.join\(' && '\)\) is a shell command line/] }],
    ["['cd x', 'node ' + script].join(separator)", "cp.execSync(['cd x', 'node ' + script].join(separator));", { flagged: [/^execSync\(\['cd x','node '\+script\]\.join\(separator\)\) is a shell command line/] }],
    ["an echo line and 'sh' joined by ' | '", "cp.execSync(['echo \"node t.cjs\"', 'sh'].join(' | '));", { flagged: [/^execSync\(\['echo.*is a shell command line/] }],
    // The rest of the line is out of the reader's sight, so node text a quiet program is given counts.
    ['an echo line piped to a shell joined on', "cp.execSync('echo \"node t.cjs\" | ' + shell);", { flagged: [/^execSync\('echo "node t\.cjs"/] }],
    ['the same, unquoted', "cp.execSync('echo node t.cjs | ' + shell);", { flagged: [/^execSync\('echo node t\.cjs/] }],
    ['a const echo line with more joined on', "const line = 'echo \"node t.cjs\"';\ncp.execSync(line + ' | sh');", { flagged: [/^execSync\(line\) is a shell command line/] }],
    ['a template echo line piped to a part of its own', 'cp.execSync(`echo "node t.cjs" | ${shell}`);', { flagged: [/^execSync\('echo "node t\.cjs"/] }],
    ['a list joined to an echo line with more joined on', "cp.execSync(['echo', '\"node t.cjs\"'].join(' ') + ' | sh');", { flagged: [/^execSync\(\['echo'.*is a shell command line/] }],
    ['a shell given an echo line and the pipe after it', "cp.spawnSync('cmd', ['/c', 'echo \"node t.cjs\"', '| sh']);", { flagged: [/^spawnSync\(\.\.\., \['echo "node t\.cjs"/] }],
    ['echo given node text and the pipe after it, with a shell', "cp.spawnSync('echo', ['node t.cjs', '| sh'], { shell: true });", { flagged: [/^spawnSync\('echo', \['node t\.cjs'.*starts node through another program/] }],
    ['an echo line given with a list, and a shell', "cp.spawnSync('echo \"node t.cjs\"', ['| sh'], { shell: true });", { flagged: [/^spawnSync\('echo "node t\.cjs"/] }],
    // a list held in a const, spread into another one or added to, and npx given a package or a `-c` line
    ["const args = ['A=1', 'node', t], given to another program", `const args = ['A=1', 'node', ${T}];\ncp.spawn('cross-env', args);`, { flagged: [/^spawn\('cross-env', \['A=1'.*starts node through another program/] }],
    ['a frozen const list, with options', "const args = Object.freeze(['--', 'node', script]);\ncp.spawn('dotenv', args, { cwd });", { flagged: [/^spawn\('dotenv', \['--'.*starts node through another program/] }],
    ['a const list spread into the list', "const args = ['A=1', 'node'];\ncp.spawn('cross-env', [...args, script]);", { flagged: [/^spawn\('cross-env', \[\.\.\.args.*starts node through another program/] }],
    ['a const list with more added', "const args = ['A=1', 'node'];\ncp.spawn('cross-env', args.concat(script));", { flagged: [/^spawn\('cross-env', \['A=1'.*starts node through another program/] }],
    ['a const list given to a shell', "const args = ['-c', 'node t.cjs'];\ncp.spawn('sh', args);", { flagged: [/^spawn\('sh', \['-c'.*starts node through a shell/] }],
    ['a const list given to npx', "const args = ['node', 't.cjs'];\ncp.spawn('npx', args);", { flagged: [/^spawn\('npx', \['node'.*starts node through npx/] }],
    ["npx ['-y', 'node@20', t]", `cp.spawnSync('npx', ['-y', 'node@20', ${T}]);`, { flagged: [/^spawnSync\('npx', \['-y'.*starts node through npx/] }],
    ["npx ['-c', 'node t.cjs']", "cp.spawnSync('npx', ['-c', 'node t.cjs']);", { flagged: [/^spawnSync\('npx', \['-c'.*starts node through npx/] }],
    // a line or list the code changes before it runs, or joins with an item the check cannot evaluate
    ['a const echo line with .concat', "const line = 'echo \"node t.cjs\"';\ncp.execSync(line.concat(' | sh'));", { flagged: [/^execSync\(line\) is a shell command line/] }],
    ['a const node line, trimmed', "const line = ' node t.cjs ';\ncp.execSync(line.trim());", { flagged: [/^execSync\(line\) is a shell command line/] }],
    ['a list filtered, then joined', "cp.execSync(['cd x', 'node t.cjs'].filter(Boolean).join(' && '));", { flagged: [/^execSync\(\['cd x','node t\.cjs'\]\.filter.*is a shell command line/] }],
    ['a const list with more added, then joined', "const parts = ['cross-env', 'node'];\ncp.execSync(parts.concat(rest).join(' '));", { flagged: [/^execSync\(parts\) is a shell command line/] }],
    ['an echo line joined with an item the check cannot evaluate', "cp.execSync(['echo \"node t.cjs\"', rest].join(' '));", { flagged: [/^execSync\(\['echo.*is a shell command line/] }],
    // a quiet line whose own call may run or keep its text: a setting, or a file its output goes to
    ["an env option that sets GIT_EDITOR: 'sh'", "cp.execSync('git commit -e -m \"node t.cjs\"', { env: { ...process.env, GIT_EDITOR: 'sh' } });", { flagged: [/^execSync\('git commit -e/] }],
    ['the same through a list', "cp.spawnSync('git', ['commit', '-e', '-m', 'node t.cjs'], { env });", { flagged: [/^spawnSync\('git', \['commit'.*starts node through another program/] }],
    ['output written to a file descriptor', "cp.execSync('echo \"node t.cjs\"', { cwd, stdio: ['ignore', fd, fd] });", { flagged: [/^execSync\('echo "node t\.cjs"/] }],
    // child_process handed on by a sequence, an await, a yield, a class field or a member set by a key
    ['module.exports = (0, cp)', 'module.exports = (0, cp);', { flagged: [/^child_process handed on \(\(0,cp\)\)/] }],
    ['(0, cp)[name](t)', '(0, cp)[name](script);', { flagged: [/^child_process handed on \(\(0,cp\)\)/] }],
    ['module.exports = await cp', 'module.exports = await cp;', { flagged: [/^child_process handed on \(exports=awaitcp;\)/] }],
    ['an awaited require held in a name', "const held = await require('node:child_process');\nheld[name]();", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ['yield cp', 'function* give() { yield cp; }', { flagged: [/^child_process handed on \(.*yieldcp;\)/] }],
    ["static cp = require('node:child_process')", "class Tools { static cp = require('node:child_process'); }\nmodule.exports = Tools;", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ["run = require('node:child_process') in a class", "class Tools { run = require('node:child_process'); }", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ["exports['cp'] = cp", "exports['cp'] = cp;", { flagged: [/^child_process handed on \('cp'\]=cp;\)/] }],
    // child_process itself handed on other than by a name's own statement
    ["module.exports = require('node:child_process')", "module.exports = require('node:child_process');", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ["module.exports.cp = require('node:child_process')", "module.exports.cp = require('node:child_process');", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ["module.exports = { cp: require('node:child_process') }", "module.exports = { cp: require('node:child_process') };", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ["module.exports = { ...require('node:worker_threads') }", "module.exports = { ...require('node:worker_threads') };", { flagged: [/^require\('node:worker_threads'\) hands on worker_threads/] }],
    ['module.exports = () => cp', 'module.exports = () => cp;', { flagged: [/^child_process handed on \(\(\)=>cp;\)/] }],
    ['module.exports = ok ? cp : null', 'module.exports = ok ? cp : null;', { flagged: [/^child_process handed on \(=ok\?cp:\)/] }],
    ['module.exports = ok ? null : cp', 'module.exports = ok ? null : cp;', { flagged: [/^child_process handed on \(\?null:cp;\)/] }],
    ['module.exports = given || cp', 'module.exports = given || cp;', { flagged: [/^child_process handed on \(=given\|\|cp;\)/] }],
    ['module.exports = (cp)', 'module.exports = (cp);', { flagged: [/^child_process handed on \(exports=\(cp\)\)/] }],
    ["(cp)['fork'](t)", `(cp)['fork'](${T});`, { flagged: [/^child_process handed on \(.*\(cp\)\)/] }],
    ['module.exports = { ...cp }', 'module.exports = { ...cp };', { flagged: [/^child_process handed on \(=\{\.\.\.cp\}\)/] }],
    ['child_process passed to a call', 'install(1, cp);', { flagged: [/^child_process handed on \(\(1,cp\)\)/] }],
    ["require('node:child_process') passed to a call", "install(require('node:child_process'));", { flagged: [/^require\('node:child_process'\) hands on child_process/] }],
    ['child_process put in a list', 'module.exports = [cp];', { flagged: [/^child_process handed on \(exports=\[cp\]\)/] }],
    ['export const of a dynamic import of child_process', "export const cpx = await import('node:child_process');", { esm: true, flagged: [/^child_process handed on by an export \(export const cpx\)/] }],
    ['export const run = cpn.fork', "import * as cpn from 'node:child_process';\nexport const run = cpn.fork;", { esm: true, flagged: [/^fork handed on by an export \(export const run\)/] }],
    ['a later name of an export const, and one it destructures', "import * as cpn from 'node:child_process';\nexport const one = { a: 1, b: [2] }, run = cpn.fork;\nexport const { fork } = cpn;", { esm: true, flagged: [/^fork handed on by an export \(export const run\)/, /^fork handed on by an export \(export const fork\)/] }],
    ['a held dynamic import of child_process read through then', "const cpx = await import('node:child_process').then(m => m.default);\ncpx[name]();", { flagged: [/^import\('node:child_process'\) hands on child_process/] }],
    // child_process itself, or fork, handed on; a string import name followed
    ['child_process exported by its required name', 'export { cp };', { flagged: [/^child_process handed on by an export \(export\{cp\}\)/] }],
    ['a namespace import of child_process exported', "import * as ns from 'node:child_process';\nexport { ns as run };", { esm: true, flagged: [/^child_process handed on by an export \(export\{ns as run\}\)/] }],
    ["export { default } from 'node:child_process'", "export { default } from 'node:child_process';", { esm: true, flagged: [/^child_process handed on by an export \(export\{default\}\)/] }],
    ["export { default as cpx } from 'node:child_process'", "export { default as cpx } from 'node:child_process';", { esm: true, flagged: [/^child_process handed on by an export \(export\{default as cpx\}\)/] }],
    ['export default of an imported child_process', "import cpd from 'node:child_process';\nexport default cpd;", { esm: true, flagged: [/^child_process handed on \(;exportdefaultcpd;\)/] }],
    // the same as a whole file: the import is the file's first statement
    ['a whole file that imports child_process and exports it as default', "import cpd from 'node:child_process';\nexport default cpd;", { bare: true, flagged: [/^child_process handed on \(;exportdefaultcpd;\)/] }],
    ['module.exports = cp', 'module.exports = cp;', { flagged: [/^child_process handed on \(\.exports=cp;\)/] }],
    ['module.exports = { fork }', "const { fork } = cp;\nmodule.exports = { fork };", { flagged: [/^fork used as a value \(fork\};\)/] }],
    ['module.exports = cp.fork', 'module.exports = cp.fork;', { flagged: [/^fork used as a value \(cp\.fork;\)/] }],
    ["import { 'fork' as start }", `import { 'fork' as start } from 'node:child_process';\nstart(${T});`, { esm: true, spawned: [TS] }],
    ["import { default as cpm }, then cpm['fork'](t)", `import { default as cpm } from 'node:child_process';\ncpm['fork'](${T});`, { esm: true, flagged: [/^fork used as a value \(cpm\['fork'\]/] }],
    // a name bound to child_process in one function and to worker_threads in another keeps every binding
    ['fork by a literal key, the same name later bound to worker_threads', `function a() { const m = require('node:child_process'); m['fork'](${T}); }\nfunction b() { const m = require('node:worker_threads'); m.isMainThread; }`, { flagged: [/^fork used as a value \(m\['fork'\]/] }],
    ['fork held as a value, the same name later bound to worker_threads', "function a() { const m = require('node:child_process'); run(m.fork); }\nfunction b() { const m = require('node:worker_threads'); m.isMainThread; }", { flagged: [/^fork used as a value \(m\.fork\)/] }],
    ['Worker by a literal key, the same name later bound to child_process', `function a() { const m = require('node:worker_threads'); new m['Worker'](${T}); }\nfunction b() { const m = require('node:child_process'); m.execFileSync; }`, { flagged: [/^Worker used as a value \(m\['Worker'\]/] }],
    ['an ESM namespace import used by a literal key, the same name later bound to worker_threads', `import * as cpn from 'node:child_process';\ncpn['fork'](${T});\nfunction b() { const cpn = require('node:worker_threads'); return cpn.isMainThread; }`, { esm: true, flagged: [/^fork used as a value \(cpn\['fork'\]/] }],
    ['child_process handed on, the same name later bound to one of its functions', "function a() { const m = require('node:child_process'); module.exports = m; }\nfunction b() { const m = require('node:child_process').spawn; return 1; }", { flagged: [/^child_process handed on \(\.exports=m;\)/] }],
    // export * of a local look-alike module is loaded, not flagged
    ["export * from './child_process-helpers.mjs'", "export * from './child_process-helpers.mjs';", { esm: true, loads: ['repo/scripts/child_process-helpers.mjs'] }],
  ];
  for (const [label, body, expected] of rows) {
    const esm = expected.bare ? body : expected.esm ? `import path from 'node:path';\n${body}` : null;
    const found = esm ? edgesOf(new TreeReader(root), 'repo/scripts/u.cjs', esm) : edges(body);
    const flagged = [...found.unresolved, ...found.unresolvedSpawns];
    assert.deepEqual(found.spawned, expected.spawned || [], `${label}: spawned`);
    assert.deepEqual(found.loads, expected.loads || [], `${label}: loads`);
    assert.equal(flagged.length, (expected.flagged || []).length, `${label}: flagged ${JSON.stringify(flagged)}`);
    (expected.flagged || []).forEach((pattern, index) => assert.match(flagged[index], pattern, label));
  }
  // Plain words and reads stay quiet: require.resolve, an execPath key, a local flag named execPath (an
  // older walker had one), 'node' in a list no runner gets, a method named require, and node's folder.
  const quiet = edges([
    "const where = require.resolve('./t.cjs');",
    'const spec = { execPath: 1 };',
    "const execPath = where === 'x';\nif (execPath) run(execPath ? 3 : 4);",
    "const tools = ['node', 'git'];",
    'const home = path.dirname(process.execPath);',
    "cp.spawnSync('git', ['log', 'node']);",
    'class Loader { require(name) { return name; } }',
    'class Tool { static async fork(name) { return name; } }',
    'const api = { createRequire(name) { return name; }, import(name) { return name; } };',
    // An object returned or yielded on the same line, and a class keyword, still hold members.
    'function* steps() { yield { require(name) { return name; } }; }',
    'function make() { return { require(name) { return name; } }; }',
    'const Kind = class { require(name) { return name; } };',
    // A computed key that is not execPath is no node read.
    "const key = 'env';\nconst seen = process[key];",
    // A fork field of other data, fork and Worker destructured, argv items other than node's, a const
    // holding process read for its environment, node's path checked as a file, import.meta, an
    // import key, and npx starting a package rather than node.
    'const isFork = repo.fork;',
    "const { fork, spawn } = require('node:child_process');",
    "const { Worker } = require('node:worker_threads');",
    'const last = process.argv.at(-1);',
    'const [, , command] = process.argv;',
    'const { argv } = process;\nconst third = argv[2];',
    'const p = process;\nconst home = p.env.HOME;',
    'const there = fs.existsSync(process.execPath);',
    'const here = import.meta.url;',
    'const table = { import: 1 };',
    "cp.spawnSync('npx', ['prettier', '--check', 'x.md']);",
    // A process key of other data, a _load or require key of other data, npx flags before another
    // package, and child_process imported for a non-node program.
    'const { process: step } = report;',
    'const table2 = { _load: 1 };',
    "const kind = pkg['require'];",
    "cp.execSync('npx -y prettier --check x.md');",
    "import { spawn as run2 } from 'node:child_process';\nrun2('git', ['status']);",
    // An export of other names, another name re-exported from child_process, and a ternary with a
    // process key.
    'function helper() {}\nexport { helper as run3 };',
    "export { spawn } from 'node:child_process';",
    'const pick = ok ? { process: 1 } : {};',
    // This process's own preloads passed on, a preload read or destructured, an empty one, a fork key
    // of other data, child_process destructured, and command lines that do not start node.
    "const forkOptions = { execArgv: [...process.execArgv, '--no-warnings'], env: { NODE_OPTIONS: process.env.NODE_OPTIONS } };",
    'const { NODE_OPTIONS } = process.env;\nconst inherited = process.env.NODE_OPTIONS;\nconst flags = process.execArgv;',
    "const quietEnv = { NODE_OPTIONS: '', other: { NODE_OPTIONS: undefined } };",
    "const passed = { node_options: process.env.node_options, ['NODE_OPTIONS']: process.env.NODE_OPTIONS };\nconst keys = { [NODE_OPTIONS]: 1 };",
    'const repoFacts = { fork: false, archived: false };',
    'const { execFile } = cp;',
    "cp.execSync('git log --grep node');\ncp.execSync('echo node');\ncp.execSync('npm test');",
    // Programs that never run what they are given, also with a text about node, and child_process read
    // further, tested, or taken for its functions.
    "cp.execSync('git commit -m \"say how node t.cjs runs\"');\ncp.execSync('git log ' + range + ' -- node_modules');\ncp.spawnSync('git', ['commit', '-m', 'node t.cjs']);\ncp.spawnSync('which', ['node']);",
    // Quoted node text is excused on a line read whole: by value, through a const, joined from a list.
    "const said = 'git commit -m \"node t.cjs now says why\"';\ncp.execSync(said);\ncp.execSync(said, { cwd });\ncp.execSync(['echo', '\"node t.cjs\"'].join(' '));\ncp.execSync(['echo node', 'npm test'].join(' && '));",
    // Known gaps: what runs a quiet line's output is outside the call the reader follows.
    "cp.execSync(String(cp.execSync('echo \"node t.cjs\"')));\ncp.execSync('sh', { input: cp.execSync('echo \"node t.cjs\"') });\ncp.execSync('git commit -m \"node t.cjs\"');\ncp.execSync('git log -1 --format=%B | sh');\ncp.execSync(\"bash -c 'echo node t.cjs' | sh\");",
    // Lists that only name node, with any options, and child_process read further or bound beside another name.
    "const words = ['log', '--grep', 'node'];\ncp.spawnSync('git', words);\ncp.spawnSync('which', ['node'], { env });\ncp.execSync('which node', { env, stdio: 'ignore' });\ncp.spawnSync('git', ['log', 'node'], options);\ncp.execSync('git commit -m \"node t.cjs now says why\"', { cwd, encoding: 'utf8' });",
    "(0, cp).spawn('git');\nconst waits = await cp.execFile('git');\nfunction both(a, cp) { return a; }\nlet late;\nfunction loadsLate() { if (!late) { late = require('node:child_process'); } }",
    "const spawnOf = given || cp.spawn;\nconst sync = (cp).spawnSync;\nif (cp) run(1);\nfunction starts(path, cp) { return cp.spawnSync; }\nconst arrow = (cp, x) => cp.spawn;\nconst bound = cp.spawn.bind(cp);\nconst [first, cp2] = both;\nconst { spawnSync: go, ...others } = require('node:child_process');\nconst once = require('node:child_process').execFile;",
  ].join('\n'));
  assert.deepEqual({ ...quiet }, { loads: [], data: [], spawned: [], unresolved: [], unresolvedSpawns: [], specScripts: [] });
});

// Every other way to break the rules PR 2315's first review found broken, each as a call or a shell line:
// 1. An expression the check cannot evaluate counts as every text it can give (not one it only tests).
// 2. A quick answer may only say yes; where it finds nothing, the line or list is read on as before.
// 3. The call's options count whichever way the line is given to a shell.
// 4. An option written out that keeps nothing changes nothing.
const READ_CALLS = [
  [true, "an item that can give node is node, in npx's list and in any other program's", [
    "cp.spawnSync('npx', [win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('npx', [version ? `node@${version}` : 'node', T]);",
    "cp.spawnSync('npx', [name || 'node', T]);",
    "cp.spawnSync('npx', [name ?? 'node', T]);",
    "cp.spawnSync('npx', [...(quiet ? ['-q', 'node'] : ['node']), T]);",
    "cp.spawnSync('npx', ['-y', ['node', T]].flat());",
    "const NODE = 'node';\ncp.spawnSync('npx', [name || NODE, T]);",
    "run('npx', [win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('npx', [pick('node'), T]);",
    "cp.spawnSync('npx', [x ? 'node@20' : 'node@22', T]);",
    "cp.spawnSync('npx', [`node@${v}`, T]);",
    "cp.spawnSync('npx', [('node'), T]);",
    "cp.spawnSync('npx', [kind === 'node' ? kind : 'deno', T]);",
    "cp.spawnSync('cross-env', [win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('cross-env', ['A=1', name || 'node', T]);",
    "cp.spawnSync('cross-env', [...(quiet ? ['-q', 'node'] : ['node']), T]);",
    "cp.spawnSync('cross-env', [pick('node'), T]);",
    "cp.spawnSync('cross-env', [x ? 'node@20' : 'node@22', T]);",
    "cp.spawnSync('cross-env', [x ? '--exec=node' : '', T]);",
    "cp.spawnSync('cross-env', [{ a: 'node' }.a, T]);",
    "cp.spawnSync('cross-env', [`${dir}/node`, T]);",
    "cp.spawnSync('cross-env', [dir + '/node', T]);",
    "cp.spawnSync('cross-env', [path.join(bin, 'node'), T]);",
    "const NODE = win ? 'node.exe' : 'node';\ncp.spawnSync('cross-env', [NODE, T]);",
    "const NODE = win ? 'node.exe' : 'node';\ncp.spawnSync('npx', [NODE, T]);",
    "const NODE = name || 'node';\ncp.spawnSync('cross-env', [x || NODE, T]);",
    "const NODE = win ? 'node.exe' : 'node'\nconst OTHER = NODE\ncp.spawnSync('cross-env', [OTHER, T]);",
    "const args = [win ? 'node.exe' : 'node', T];\ncp.spawnSync('cross-env', args);",
    "const args = [win ? 'node.exe' : 'node'];\ncp.spawnSync('cross-env', [...args, T]);",
    "const args = [win ? 'node.exe' : 'node'];\ncp.spawnSync('cross-env', args.concat(T));",
    "const args = [win ? 'node.exe' : 'node'];\ncp.spawnSync('cross-env', [...(x ? args : []), T]);",
    "cp.spawnSync(tool, [win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('git', [cmd, win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('git', ['bisect', 'run', win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('cross-env', [win ? 'node.exe' : 'node', T], { env });",
  ]],
  [true, "the same in a shell's own list", [
    "cp.spawnSync('sh', ['-c', '\"$0\" \"$@\"', win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('cmd', ['/c', win ? 'node.exe' : 'node', T]);",
    "cp.spawnSync('cmd', ['/c', name || 'node', T]);",
    "cp.spawnSync('cmd', ['/c', ...(x ? ['node'] : ['node.exe']), T]);",
    "const NODE = win ? 'node.exe' : 'node';\ncp.spawnSync('cmd', ['/c', NODE, T]);",
    "cp.spawnSync('cmd', ['/c', ...['node', T]]);",
    "const args = ['/c', win ? 'node.exe' : 'node', T];\ncp.spawnSync('cmd', args);",
    "const words = ['node', T];\ncp.spawnSync('cmd', ['/c', ...words]);",
  ]],
  [true, "the same in a list joined into a line", [
    "cp.execSync([win ? 'node.exe' : 'node', 't.cjs'].join(' '));",
    "cp.execSync(['cross-env', name || 'node', 't.cjs'].join(' '));",
    "cp.execSync(['cross-env', ...(x ? ['node'] : ['node.exe']), 't.cjs'].join(' '));",
    "const NODE = win ? 'node.exe' : 'node';\ncp.execSync([NODE, 't.cjs'].join(' '));",
  ]],
  [true, "the same for the program itself", [
    "cp.spawnSync(win ? 'node.exe' : 'node', [T]);",
    "cp.spawnSync(name || 'node', [T]);",
    "const NODE = win ? 'node.exe' : 'node';\ncp.spawnSync(NODE, [T]);",
    "cp.spawnSync(name || 'node', args);",
  ]],
  [true, "the same in a text or a template joined into a line", [
    "cp.execSync((win ? 'node.exe' : 'node') + ' t.cjs');",
    "cp.execSync('cross-env ' + (win ? 'node.exe' : 'node') + ' t.cjs');",
    "cp.execSync(`${win ? 'node.exe' : 'node'} t.cjs`);",
    "const NODE = 'node';\ncp.execSync(`${NODE} t.cjs`);",
    "const NODE = win ? 'node.exe' : 'node';\ncp.execSync(NODE + ' t.cjs');",
    "const NODE = win ? 'node.exe' : 'node';\ncp.execSync(`${NODE} t.cjs`);",
    "cp.execSync((name || 'node') + ' t.cjs');",
    "cp.execSync('node'.concat(' t.cjs'));",
  ]],
  [true, "an item that can end the command does", [
    "cp.spawnSync('echo', [x ? 'a; node t.cjs' : 'b'], { shell: true });",
    "cp.spawnSync('git', ['log', x ? 'a & node t.cjs' : 'b'], { shell: true });",
    "cp.spawnSync('echo', ['node t.cjs', x ? '| sh' : '']);",
  ]],
  [true, "a spread is read on where the quick answer finds nothing", [
    "cp.spawnSync('cross-env', [...'node t.cjs'.split(' ')]);",
    "cp.spawnSync('cross-env', [...['cd x', 'node t.cjs'].join(' && ')]);",
    "cp.spawnSync('x', [...LINE, 'cd x && node t.cjs']);",
    "const LINE = 'node t.cjs';\ncp.spawnSync('cross-env', [...LINE.split(' ')]);",
    "const LINE = 'node t.cjs';\ncp.spawnSync('sh', ['-c', ...LINE]);",
  ]],
  [true, "a joined list is read as it was where an item can end a command", [
    "cp.execSync([x || 'a; b', 'echo node'].join(' '));",
    "cp.execSync([x ? '| sh' : '', 'echo node', y].join(' '), { cwd });",
  ]],
  [true, "options that may run or keep the text count, whichever way the line is given", [
    "cp.spawnSync('bash', ['-c', 'git commit -e -m \"node t.cjs\"'], { env: { ...process.env, GIT_EDITOR: 'sh' } });",
    "cp.spawnSync('bash', ['-c', 'echo \"node t.cjs\"'], { stdio: ['ignore', fd, 2] });",
    "cp.execFileSync('bash', ['-c', 'echo \"node t.cjs\"'], options);",
    "cp.spawnSync('bash', ['-c', 'echo \"node t.cjs\"'], { ...options });",
    "const args = ['-c', 'echo \"node t.cjs\"'];\ncp.spawnSync('bash', args, { env });",
    "cp.execSync('echo \"node t.cjs\"', { shell: 'bash', env });",
    "cp.spawnSync('npx', ['-c', 'echo \"node t.cjs\"'], { env });",
    "cp.spawnSync('git', ['commit', '-m', 'node t.cjs'], { 'env': env });",
    "cp.spawnSync('git', ['commit', '-m', 'node t.cjs'], { get env() { return e; } });",
    "cp.spawnSync('git', ['commit', '-m', 'node t.cjs'], { stdio: [0, fd] });",
    "cp.spawnSync('git', ['commit', '-m', 'node t.cjs'], { stdio: 'pipe', env });",
    "cp.execSync('echo \"node t.cjs\"', { stdio: x ? 'pipe' : fd });",
    "cp.execSync('echo \"node t.cjs\"', { stdio: [0, 1, 2, 3] });",
    "cp.execSync('echo \"node t.cjs\"', { env: process.env.X });",
  ]],
  [false, "options that keep nothing do not", [
    "cp.execSync('git commit -m \"move to node 22\"', { stdio: 'inherit' });",
    "cp.execSync('git commit -m \"move to node 22\"', { cwd, encoding: 'utf8', stdio: 'pipe' });",
    "cp.execFileSync('git', ['commit', '-m', 'move to node 22'], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });",
    "cp.execSync('git commit -m \"move to node 22\"', { stdio: [0, 1, 2] });",
    "cp.execSync('git commit -m \"move to node 22\"', { stdio: [null, 'pipe', undefined] });",
    "cp.execSync('git commit -m \"move to node 22\"', { stdio: loud ? 'inherit' : 'pipe' });",
    "cp.execSync('git commit -m \"move to node 22\"', { 'stdio': 'ignore', cwd });",
    "cp.execSync('git commit -m \"move to node 22\"', { cwd, env: process.env });",
    "cp.spawnSync('bash', ['-c', 'git commit -m \"move to node 22\"'], { stdio: 'inherit' });",
    "cp.spawnSync('bash', ['-c', 'git commit -m \"move to node 22\"']);",
    "cp.spawnSync('bash', ['-c', 'git commit -m \"move to node 22\"'], { cwd, encoding: 'utf8' });",
  ]],
  [true, "a const that holds one, also by a call that gives back what it is given", [
    "const NODE = path.join(bin, 'node');\ncp.spawnSync('cross-env', [NODE, T]);",
    "const NODE = (win ? 'node.exe' : 'node');\ncp.spawnSync('cross-env', [NODE, T]);",
    "const args = ['node'].concat(T);\ncp.spawnSync('cross-env', [...args]);",
  ]],
  [false, "what a call was given is no text of its result", [
    "const out = read('node');\ncp.spawnSync('npm', ['run', out.trim()]);",
    "const found = read('node');\ncp.spawnSync('tool', [found.path, x || found]);",
  ]],
  [false, "a text a condition only tests, or a key, is not given; a quiet program may name node", [
    "cp.spawnSync('git', [kind === 'node' ? 'log' : 'status']);",
    "cp.spawnSync('cross-env', [kind === 'node' ? 'a' : 'b', T]);",
    "cp.spawnSync('cross-env', ['node' === kind ? 'a' : 'b', T]);",
    "cp.spawnSync('cross-env', [kind !== 'node' && 'a', T]);",
    "cp.spawnSync('cross-env', [...(kind == 'node' ? ['a'] : ['b']), T]);",
    "cp.spawnSync('sh', ['-c', kind === 'node' ? 'a' : 'b']);",
    "cp.execSync([kind === 'node' ? 'a' : 'b', 'c'].join(' '));",
    "const TOOL = kind === 'node' ? 'a' : 'b';\ncp.spawnSync('cross-env', [TOOL, T]);",
    "cp.spawnSync('cross-env', [kinds.node, map['node'], T]);",
    "cp.spawnSync('cross-env', [x ? 'node_modules' : 'node-x', T]);",
    "cp.spawnSync('git', ['log', x ? 'node' : 'deno']);",
    "cp.spawnSync('git', ['add', ...(x ? ['node'] : [])]);",
    "cp.spawnSync('which', [win ? 'node.exe' : 'node']);",
    "const NODE = win ? 'node.exe' : 'node';\nfind(NODE);\ncp.spawnSync('git', ['log', NODE]);",
    "cp.spawnSync('which', [name || 'node']);\ncp.spawnSync('x', [y]);",
    "cp.execSync('git log ' + (x ? 'node' : 'deno'));",
    "cp.execSync(`git log ${x ? 'node' : 'deno'}`);",
    "cp.spawnSync(kind === 'node' ? 'a' : 'b', [T]);",
    "find(win ? 'node.exe' : 'node');",
    "cp.spawnSync('which', ['node'], { stdio: 'pipe' });",
  ]],
  [false, "the known gaps the header names", [
    "run(win ? 'node.exe' : 'node', [T]);",
    "cp.spawnSync('cross-env', x ? ['node', T] : []);",
    "let args = ['node', T];\ncp.spawnSync('cross-env', args);",
    "let NODE = 'node';\ncp.spawnSync('cross-env', [NODE, T]);",
    "const args = x ? ['node', T] : ['node.exe', T];\ncp.spawnSync('cross-env', args);",
  ]],
];
const READ_LINES = [
  [true, "an escaped redirect sign before & is read both ways", [
    "env A=^>& echo node t.cjs",
    "env A=x^>& test node t.cjs",
    "env A=\\\\>& echo node t.cjs",
    "env A=^<& echo node t.cjs",
    "env A=`>& echo node t.cjs",
    "env A=\\>& echo node t.cjs",
    "env A=^^>& echo node t.cjs",
    "sudo ^>&echo node t.cjs",
    "env A=^>& echo \"node t.cjs\"",
    "env A=^>& (which node)",
    "echo done -^>& node t.cjs",
    "echo x ^>& cat; node t.cjs",
  ]],
  [true, "a line with a form the reader does not follow is read on where node is not spelled plainly", [
    "no\"\"de ./node.cjs > >(cat)",
    "no\"\"de ./node.cjs \"${X}\" ${ true; }",
    "no\"\"de ./node.cjs ${| true; }",
    "no\"\"de ./node.cjs 'say \"hi'",
    "no\"\"de ./node.cjs \u2019",
    "no\"\"de ./node.cjs \u201cx\u201d",
    "no\"\"de ./node.cjs $'x'",
    "no\"\"de ./node.cjs $\"x\"",
    "no\"\"de ./node.cjs ^>& x",
    "echo $'x'; no\"\"de ./node.cjs",
    "echo 'say \"hi'; no\"\"de ./node.cjs",
    "no\"\"de ./node.cjs 'a \"b' | cat",
    "sh -c 'no\"\"de ./node.cjs' > >(cat)",
    "n''ode node.cjs > >(cat)",
    "\"no\"de x/node.cjs $'a'",
    "sh -c \"no''de node.cjs\" \u2019",
  ]],
  [false, "the same signs with no node start", [
    "echo node 2>&1",
    "echo \"node t.cjs\" >&2",
    "echo 'a \"b\" c' node",
    "npm test > >(cat)",
    "git commit -m $'a' node_modules",
    "which node > /dev/null 2>&1",
    "git commit -m 'say \"hi'",
    "echo ^>& x",
  ]],
];
test('a node start is flagged however the call or the line writes it, and what starts none stays quiet', () => {
  const { startsNode } = require('../scripts/toolkit-hook-graph-forms.cjs');
  const reader = new TreeReader(ROOT);
  const flags = body => {
    const { spawned, unresolvedSpawns } = edgesOf(reader, 'repo/scripts/u.cjs', `const path = require('node:path');\nconst cp = require('node:child_process');\nconst T = path.join(__dirname, 't.cjs');\n${body}\n`);
    return spawned.length + unresolvedSpawns.length > 0;
  };
  const wrong = [[READ_CALLS, flags], [READ_LINES, line => startsNode(line)]].flatMap(([rows, read]) => rows.flatMap(([want, rule, bodies]) => bodies.filter(body => read(body) !== want).map(body => `${want ? 'silent' : 'flagged'} (${rule}): ${body}`)));
  assert.deepEqual(wrong, []);
});

// A long export clause or object literal of fork names is read in one pass: an earlier walker read the
// whole run of names again for each fork in it, so 4,000 names took 10 s and 8,000 ran out of memory,
// and the hook failed with no word that it ran out of time. A long const command line passed to many
// calls is read once: an earlier walker read it again for each call (380 KB took 45 s).
test('a long export clause, object literal or const command line is read in linear time', t => {
  const root = tempRoot(t, 'clauses');
  write(root, 'repo/scripts/u.cjs', "'use strict';\n");
  const reader = new TreeReader(root);
  const names = (size, name) => Array.from({ length: Math.ceil(size / (name(0).length + 2)) }, (_, n) => name(n)).join(', ');
  const exportClause = size => `import { fork } from 'node:child_process';\nexport { ${names(size, n => `fork as r${n}`)} };\n`;
  const objectLiteral = size => `const { fork } = require('node:child_process');\nmodule.exports = { ${names(size, () => 'fork')} };\n`;
  const constLine = size => `const cp = require('node:child_process');\nconst line = 'echo ${'x '.repeat(Math.ceil(size / 4))}; node t.cjs';\n${'cp.execSync(line);\n'.repeat(Math.ceil(size / 40))}`;
  const joinedLine = size => `const cp = require('node:child_process');\nconst line = 'echo ' + ${"'x' + ".repeat(Math.ceil(size / 12))}'y';\n${'cp.execSync(line + 1);\n'.repeat(Math.ceil(size / 44))}`;
  const groups = size => `const cp = require('node:child_process');\nmodule.exports = ${'('.repeat(Math.ceil(size / 2))}cp${')'.repeat(Math.ceil(size / 2))};\n`;
  const nested = size => `const cp = require('node:child_process');\nconst x = 'node ';\n${'cp.exec('.repeat(Math.ceil(size / 10))}1${')'.repeat(Math.ceil(size / 10))};\n`;
  const exported = size => `import * as cp from 'node:child_process';\n${'export const a = [1]\n'.repeat(Math.ceil(size / 21))}`;
  // The same list given, and spread, to many programs.
  const givenList = size => `const cp = require('node:child_process');\nconst parts = [${"'x', ".repeat(Math.ceil(size / 10))}'nodes'];\n${Array.from({ length: Math.ceil(size / 96) }, (_, n) => `cp.spawn('x${n}', parts, { env });\ncp.spawn('x${n}', [...parts, t]);\n`).join('')}const n = 'node t';\n`;
  const sequences = size => `const cp = require('node:child_process');\nmodule.exports = ${'(0, '.repeat(Math.ceil(size / 5))}cp${')'.repeat(Math.ceil(size / 5))};\n`;
  // Conditions, calls in calls and consts the reader of what an expression can give walks.
  const conditions = size => `const cp = require('node:child_process');\ncp.spawn('x', [${"k === 'node' ? a : ".repeat(Math.ceil(size / 18))}b, t]);\n`;
  const runnersIn = size => { const count = Math.ceil(size / 30); return `const cp = require('node:child_process');\n${"cp.spawn('npx', [a ? 'y' : ".repeat(count)}1${'])'.repeat(count)};\nconst n = 'node t';\n`; };
  const templateParts = size => `const cp = require('node:child_process');\ncp.execSync(\`git log ${"${x ? 'node' : 'y'}s ".repeat(Math.ceil(size / 21))}\`);\n`;
  const eitherNames = size => `const cp = require('node:child_process');\nconst NODE = w ? 'node.exe' : 'node';\n${"cp.spawn('x', [a || NODE]);\n".repeat(Math.ceil(size / 28))}`;
  // Each call joins the list with a separator of its own, and with a blank.
  const joins = size => Array.from({ length: Math.ceil(size / 128) }, (_, n) => `cp.execSync(parts.join(' ${n} '));\ncp.execSync(parts.join(' '));\n`).join('');
  const joinedList = size => `const cp = require('node:child_process');\nconst parts = [${"'x', ".repeat(Math.ceil(size / 10))}'nodes'];\n${joins(size)}const n = 'node t';\n`;
  for (const [label, build] of [['a const list joined by many calls', joinedList], ['a const list given to many programs', givenList], ['child_process in many sequences', sequences], ['conditions in a list', conditions], ['npx in the list of npx', runnersIn], ['a const that can give node, in many lists', eitherNames], ['conditions in a template', templateParts], ['an export clause', exportClause], ['an object literal', objectLiteral], ['a const command line passed to many calls', constLine],
    ['a joined const command line passed to many calls', joinedLine], ['child_process in many groups', groups], ['calls in calls', nested], ['many exported declarations with no semicolon', exported]]) {
    const read = hostile.timing(source => edgesOf(reader, 'repo/scripts/u.cjs', source), build);
    assert.ok(read.ok, `${label}: ${read.message}`);
  }
  // One finding for the clause, however many names it holds.
  assert.deepEqual(edgesOf(reader, 'repo/scripts/u.cjs', exportClause(100000)).unresolvedSpawns.length, 1);
});

// A shell command line starts node when any of its commands does, also inside a quoted part a shell
// runs, and the reader takes one pass over the line however it is built, so a hostile line cannot stop
// the hook. NODE_OPTIONS is split as node splits it.
test('a shell command line or NODE_OPTIONS value is read in one pass', () => {
  const { preloadsOf, startsNode } = require('../scripts/toolkit-hook-graph-forms.cjs');
  // Each runner of the review's list, and the ways a program that never runs its arguments still feeds node
  // to one that does: a substitution, a pipe, an option or a setting holding node.
  for (const line of ['cross-env A=1 node t.cjs', 'dotenv -- node t.cjs', 'stdbuf -oL node t.cjs', 'winpty node t.cjs', 'ssh host node t.cjs', "ssh host 'node t.cjs'",
    '$(which node) t.cjs', '"$(which node)" t.cjs', '`which node` t.cjs', 'echo "$(node t.cjs)"', 'echo node t.cjs | sh', 'echo node t.cjs | cat | sh', '(echo node t.cjs) | sh', 'echo node t.cjs |& sh', './test node t.cjs', "echo it's & node t.cjs & echo it's", 'echo \\"; node t.cjs; echo \\"', 'echo "a\\"b" ; node t.cjs ; echo "c"', 'echo "node t.cjs" 2>&1 | sh', 'cat t.cjs | /usr/bin/node', 'sh <(echo node t.cjs)', 'node<t.cjs', '>out node t.cjs',
    'git bisect run node t.cjs', 'git submodule foreach node t.cjs', 'git -c alias.x=!node x', 'git rebase --exec "node t.cjs"', 'pm2 start t.cjs --interpreter=node', 'N=node; $N t.cjs', 'env /usr/bin/node', 'cd x; ./bin/node',
    'if true; then node t.cjs; fi', 'find . -exec node t.cjs +', `a "b 'c \\"d node t\\"'"`]) assert.equal(startsNode(line), true, line);
  // Quoted node text given to a quiet program counts where anything else on the line may run it (PR 2298's
  // review ran most of these: each started t.cjs), by every reason the reader has to call a line quiet.
  for (const line of [
    // the program's name, where a setting or an option runs the text or keeps it
    'GIT_EXTERNAL_DIFF="node t.cjs" git diff', 'GIT_EDITOR="node t.cjs" git commit', 'PAGER="node t.cjs" git log', 'GIT_EXTERNAL_DIFF=./node git diff', 'GIT_EDITOR=sh git commit -e -m "node t.cjs"',
    'printf -v X "node t.cjs"; $X', 'printf -v X "node t.cjs"; eval "$X"', 'printf -v GIT_EDITOR "node t.cjs"; git commit', 'git log --format="node t.cjs" -1 --output=.git/hooks/pre-commit; git commit', 'echo "node t.cjs" | cp /dev/stdin .git/hooks/pre-commit; git commit',
    // the command, where another one of the line runs its output
    '(echo "node t.cjs"; echo true) | sh', '((echo "node t.cjs"); true) | sh', '{ true; echo "node t.cjs"; } | sh', 'for x in a; do true; echo "node t.cjs"; done | sh', 'if true; then true; echo "node t.cjs"; fi | sh', 'case a in a) echo "node t.cjs";; esac | sh', 'f() { true; echo "node t.cjs"; }; f | sh',
    "bash -c 'echo \"node t.cjs\"' | sh", "echo \"node t.cjs\" it's | sh & echo it's",
    // the output, where it goes to a file, also one git runs by itself
    'echo "node t.cjs" > >(sh)', 'echo "node t.cjs" > x.sh; sh x.sh', 'echo "node t.cjs" >> x.sh; sh x.sh', 'echo "node t.cjs" &> x.sh; sh x.sh', 'echo "node t.cjs" >| x.sh; sh x.sh', 'echo "node t.cjs" 1> x.sh; sh x.sh', 'echo "node t.cjs" > nul.sh; ls', 'printf "node t.cjs" > .git/hooks/pre-commit; git commit',
    '{ true; echo "node t.cjs"; } > x.sh; sh x.sh', '(echo "node t.cjs"; true) > x.sh; sh x.sh', 'exec 3> x.sh; echo "node t.cjs" >&3; sh x.sh', 'cat <<< "node t.cjs" > x.sh; sh x.sh',
    // the quotes, where a shell may end them elsewhere
    'echo ^" & node t.cjs ^"', 'echo "$(cd "$D" && node t.cjs)"', 'git commit -m "$(cat "x"; node t.cjs)"', 'echo "$(test -f "t.cjs" && node t.cjs)" > out.txt', 'echo "$(sh -c "node t.cjs")"', 'echo "$("node" t.cjs)"', 'echo "`cd "$D" && node t.cjs`"',
    "echo 'node t.cjs' # 6\"\nsh x", 'echo "node t.cjs" # "\nsh x # "', 'cat <<E\necho "\nE\necho " node t.cjs" | cat | sh # "', 'echo "node t.cjs" > x.sh; sh x.sh; echo "',
    // the word, where a character of the shell touches it, a block holds it or a loop reads its command
    'node$(true) t.cjs', './x "a b"/node', '@node t.cjs', '^node t.cjs', 'call,node t.cjs', 'powershell -c "& {node t.cjs}"', 'powershell -c "1..3 | %{node t.cjs}"', 'powershell -c "1 | where { node t.cjs }"', 'powershell -c "1 | where{node t.cjs}"', 'bash -c "{node,t.cjs}"',
    "for /f \"delims=\" %n in ('where node') do \"%n\" t.cjs", "for /f %n in ( 'which node' ) do %n t.cjs",
    // PR 2298's second review: a double quote cmd sees inside single quotes, an escaped redirect before &, bash
    // 5.3's substitution, a curly quote PowerShell ends a string with, and a variable set through a quiet line
    `git commit -m 'say "hi' -m "x & node t.cjs"`, `echo 'a "b' c "d & node t.cjs & e"`, 'echo done -^>& node t.cjs', 'echo done ^<& node t.cjs', 'echo done -\\>& node t.cjs',
    'echo "${ cd .; node t.cjs; }"', 'echo "${| cd .; node t.cjs; }"', 'echo ${ node t.cjs; }', 'echo "a\u201d ; node t.cjs ; echo \u201cb"', '& \u201cnode\u201d t.cjs',
    `printf $'-v' GIT_EDITOR "node t.cjs"; git commit`, 'printf \\-v GIT_EDITOR "node t.cjs"; git commit', 'printf $OPTION GIT_EDITOR "node t.cjs"; git commit', 'echo "node t.cjs" %TAIL%', 'echo "node t.cjs" !TAIL!',
    // unquoted text a quiet command prints, sent on by a redirect into a command, or by a group piped on
    'which node > >(sh)', 'exec > >(sh); which node', '(which node | cat; echo hi >&2) | sh', '(echo node t.cjs; echo hi) | cat | sh', 'case a in a) echo node t.cjs;; esac | sh', 'if true; then echo node t.cjs; fi | sh', 'f() { echo node t.cjs; }; f | sh',
  ]) assert.equal(startsNode(line), true, line);
  for (const line of ['git commit -m "node t.cjs now says why"', 'git log --grep="node t" | head -1', 'echo "node t.cjs" >&2', 'echo "node t.cjs" 2>&1 | cat', 'git log --format="node %s" 2>/dev/null', 'cd x && git add . && git commit -m "node t.cjs now says why"',
    'cd "$(git rev-parse --show-toplevel)/node_modules" && ls', 'which node > /dev/null && npm test', 'cat ${DIR}/x; echo node', `echo 'a "b" c' node`, 'npm test | tee log; echo node', '(echo node; echo hi) | cat', 'echo node 2>&1', 'git log HEAD@{1} node']) assert.equal(startsNode(line), false, line);
  for (const line of ['which node', 'where node', 'echo node t.cjs', 'echo "node t.cjs"', 'git commit -m "run node t.cjs; then stop"', "echo 'node t.cjs'", 'git log --grep=node | head -1', 'ls; echo node && npm test', 'NODE_ENV=test echo node', 'grep -r node . || true', 'test -x /usr/bin/node',
    'C:/Program Files/nodejs/node.exe', '"C:\\Program Files\\nodejs\\node.exe"', 'prettier --check node.md', 'npm run node-tests']) assert.equal(startsNode(line), false, line);
  for (const line of ['node t.cjs', 'git status; node t.cjs', '"C:/Program Files/nodejs/node.exe" t.cjs', 'sudo -u x node t.cjs', "sh -c 'cd x && node t.cjs'", 'x $(node t.cjs)']) assert.equal(startsNode(line), true, line);
  for (const line of ['node', '"node"', '/usr/bin/node', 'git log --grep node', 'echo node', 'npm test', 'nodemon t.cjs', 'cd node_modules && ls']) assert.equal(startsNode(line), false, line);
  assert.deepEqual(preloadsOf('--max-old-space-size=99 --require "C:/a b/x.cjs" -r y.cjs --import=z.mjs --inspect'), ['C:/a b/x.cjs', 'y.cjs', 'z.mjs']);
  assert.deepEqual(preloadsOf('--require "C:\\\\x\\"y.cjs"'), ['C:\\x"y.cjs']);
  for (const [label, build] of [
    ['separators after a runner word', size => 'env -;'.repeat(Math.ceil(size / 6))],
    ['quotes inside quotes', size => `sh -c "${"bash -c 'n' ".repeat(Math.ceil(size / 14))}"`],
    ['quotes left open', size => `node "${"'".repeat(size)}`],
    ['runner flags before node', size => `${'npx -y '.repeat(Math.ceil(size / 7))}node t.cjs`],
    ['substitutions left open', size => 'echo node $('.repeat(Math.ceil(size / 12)).replaceAll('node', 'nodes')],
    ['versions with no end', size => `echo ${'=node@'.repeat(Math.ceil(size / 6))}/`],
    ['blocks and redirects', size => `echo "node t" ${'{ >&2 '.repeat(Math.ceil(size / 6))}`],
    ['quotes in substitutions', size => `echo ${'"$(x "'.repeat(Math.ceil(size / 6))}`],
    ['quoted parts after a quiet program', size => `echo ${'"node t" '.repeat(Math.ceil(size / 9))}`],
    ['double quotes in single quotes', size => `echo ${`'"nodes"' `.repeat(Math.ceil(size / 10))}`],
    ['groups piped on', size => `echo ${'(nodes; x) | cat; '.repeat(Math.ceil(size / 18))}`],
  ]) {
    const read = hostile.timing(startsNode, build, { maxSize: 1 << 18 });
    assert.ok(read.ok, `${label}: ${read.message}`);
  }
  const options = hostile.timing(preloadsOf, size => '-r "x\\"'.repeat(Math.ceil(size / 7)), { maxSize: 1 << 18 });
  assert.ok(options.ok, options.message);
});

// A data file named from the module's own folder through a parameter's default value (`root =
// path.resolve(__dirname, ...)`, also in a destructured options object) or through a const list of
// segments spread into the join is a read like a plain path.join(__dirname, ...). A root from the
// working folder or a caller's argument stays the documented gap.
test('data files named through a default-parameter root or a segment list are found', t => {
  const root = tempRoot(t, 'data-forms');
  for (const rel of ['repo/contracts/defaults.json', 'repo/contracts/jobs.json', 'repo/contracts/spread.json']) write(root, rel, '{}\n');
  const found = body => dataPathsOf(new TreeReader(root), 'repo/scripts/reader.cjs', `'use strict';\nconst fs = require('node:fs');\nconst path = require('node:path');\n${body}\n`);
  assert.deepEqual(found("const DEFAULT_REL = 'repo/contracts/defaults.json';\nfunction settings(root = path.resolve(__dirname, '..', '..')) { return fs.readFileSync(path.join(root, DEFAULT_REL), 'utf8'); }"), ['repo/contracts/defaults.json'], 'a default-parameter root');
  assert.deepEqual(found("const CONTRACT = Object.freeze(['repo', 'contracts', 'jobs.json']);\nfunction read({ root = path.resolve(__dirname, '..', '..') } = {}) { return fs.readFileSync(path.join(root, ...CONTRACT)); }"), ['repo/contracts/jobs.json'], 'a frozen segment list under a destructured default root');
  assert.deepEqual(found("const SEGMENTS = ['contracts', 'spread.json'];\nconst file = path.join(__dirname, '..', ...SEGMENTS);"), ['repo/contracts/spread.json'], 'a segment list under the module folder');
  assert.deepEqual(found("const CONTRACT = ['repo', 'contracts', 'jobs.json'];\nfunction read({ root = process.cwd() } = {}) { return path.join(root, ...CONTRACT); }\nfunction other(root) { return path.join(root, 'repo', 'contracts', 'defaults.json'); }\nconst SOME = [name, 'jobs.json'];\nconst d = path.join(__dirname, ...SOME);"), [], 'a working-folder root, a caller root, a list with a part the check cannot evaluate');
});

// A launch spec that names its script through a const list, or through a helper the file calls with
// the script, still has that script compared with the site's declared loads.
test('a launch spec script held in a const list or handed to a helper is compared with loads', t => {
  const site = 'process.execPath held as a value ({command:process.execPath) starts node with a script the check cannot follow';
  const files = { 'repo/scripts/c.cjs': ENTRY('./spec.cjs'), 'repo/scripts/x.cjs': "'use strict';\n", 'repo/scripts/t.cjs': "'use strict';\n", 'repo/scripts/u.cjs': "'use strict';\n" };
  const hooks = [row('claude', 'repo/scripts/c.cjs', ['Stop']), row('codex', 'repo/scripts/x.cjs', ['Stop'])];
  const HEAD = "'use strict';\nconst path = require('node:path');\n";
  const run = (source, loads) => fixture(t, {
    claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] },
    files: { ...files, 'repo/scripts/spec.cjs': HEAD + source },
    scope: { hooks, dynamic_spawns: [{ file: 'repo/scripts/spec.cjs', count: 1, sites: [site], loads, reason: 'Hands its launch spec to a runner.' }] },
  })({ baseScope: null });
  const LIST = script => `const ARGS = [path.join(__dirname, '${script}'), '--check'];\nmodule.exports = () => ({ command: process.execPath, args: ARGS });\n`;
  const SPREAD = script => `const ARGS = Object.freeze([path.join(__dirname, '${script}')]);\nmodule.exports = () => ({ command: process.execPath, args: ['--no-warnings', ...ARGS] });\n`;
  const HELPER = script => `const T = path.join(__dirname, '${script}');\nconst spec = (script, extra) => ({ command: process.execPath, args: [script, extra] });\nmodule.exports = () => spec(T, '--check');\n`;
  const FUNCTION = script => `function spec(flag, script) {\n  return { command: process.execPath, args: [flag, script] };\n}\nmodule.exports = () => spec('--check', path.join(__dirname, '${script}'));\n`;
  for (const [label, build] of [['a const list', LIST], ['a spread frozen list', SPREAD], ['an arrow helper', HELPER], ['a function helper', FUNCTION]]) {
    assert.deepEqual(run(build('t.cjs'), ['repo/scripts/t.cjs']).errors, [], `${label}: the script is in loads`);
    has(run(build('u.cjs'), ['repo/scripts/t.cjs']), /^dynamic_spawns repo\/scripts\/spec\.cjs: its launch spec starts repo\/scripts\/u\.cjs, which its loads do not list$/);
  }
});

// A launch spec that holds node's path as a value (a declared site) names its script beside it; the
// scripts it names that the check can evaluate are in the declaration's loads, so swapping the script
// cannot leave loads stale while the site text stays the same.
test('the scripts a declared launch spec names are in its loads', t => {
  const SPEC = script => `'use strict';\nconst path = require('node:path');\nconst T = path.join(__dirname, '${script}');\nmodule.exports = () => ({ command: process.execPath, args: [T, '--check'] });\n`;
  const site = 'process.execPath held as a value ({command:process.execPath) starts node with a script the check cannot follow';
  const files = { 'repo/scripts/c.cjs': ENTRY('./spec.cjs'), 'repo/scripts/x.cjs': "'use strict';\n", 'repo/scripts/t.cjs': "'use strict';\n", 'repo/scripts/u.cjs': "'use strict';\n" };
  const hooks = [row('claude', 'repo/scripts/c.cjs', ['Stop']), row('codex', 'repo/scripts/x.cjs', ['Stop'])];
  const run = (script, loads) => fixture(t, {
    claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] },
    files: { ...files, 'repo/scripts/spec.cjs': SPEC(script) },
    scope: { hooks, dynamic_spawns: [{ file: 'repo/scripts/spec.cjs', count: 1, sites: [site], loads, reason: 'Hands its launch spec to a runner.' }] },
  })({ baseScope: null });
  assert.deepEqual(run('t.cjs', ['repo/scripts/t.cjs']).errors, []);
  has(run('u.cjs', ['repo/scripts/t.cjs']), /^dynamic_spawns repo\/scripts\/spec\.cjs: its launch spec starts repo\/scripts\/u\.cjs, which its loads do not list$/);
});

// Each harness's graph, the owner's, the data files and the harness words are read from mostly the same files. The check read
// each file up to five times, which was most of this check's time on Windows.
test('red-first: one check reads each file once, and the next check reads it again', t => {
  const CLEAN = "'use strict';\nmodule.exports = 1;\n";
  const run = sharedLib(t, CLEAN);
  const real = fs.readFileSync;
  t.after(() => { fs.readFileSync = real; });
  let lib = null;
  const reads = () => {
    const seen = [];
    fs.readFileSync = (file, ...rest) => { const name = path.basename(String(file)); if (name === 'lib.cjs') lib = file; seen.push(name); return real(file, ...rest); };
    assert.deepEqual(run({ baseScope: null }).errors, []);
    fs.readFileSync = real;
    return seen.filter(name => ['c.cjs', 'lib.cjs', 'x.cjs'].includes(name)).sort();
  };
  for (const time of ['first', 'second']) assert.deepEqual(reads(), ['c.cjs', 'lib.cjs', 'x.cjs'], time);
  // What changed since the last check is seen by the next one: its words, its loads, the file gone and back.
  fs.writeFileSync(lib, "'use strict';\nconst SHELLS = ['exec_command'];\n");
  has(run(), /lib\.cjs is a shared module holding harness vocabulary/);
  fs.writeFileSync(lib, "'use strict';\nrequire('./more.cjs');\n");
  has(run(), /lib\.cjs: require\('\.\/more\.cjs'\) finds no file/);
  fs.rmSync(lib);
  has(run(), /require\('\.\/lib\.cjs'\) finds no file/);
  fs.writeFileSync(lib, CLEAN);
  assert.deepEqual(run({ baseScope: null }).errors, []);
});

// The walk over the real hooks runs on every standing merge and in every hook pack merge row, so it
// stays near the cost of a plain scan of the same files: this test measures 5.4 to 6.1 scans on a quiet computer, and more
// on a busy one (6.8 seen), where the walk loses more than the scan. A third of it is reading tokens, a third looking for loads in them.
// Each measure weighs the two turn about, and the lowest of up to five counts: load only makes a walk look dearer.
// A pass prints the scans it measured, so a change that eats the room shows before one turns this red.
test('the hook graph walk over the real hooks stays within a few plain scans of the same files', t => {
  const { ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
  const texts = [...ownerReach(new TreeReader(ROOT)).nodes.keys()].map(rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));
  const scan = text => text.match(/[\w$]+|\S/g).length;
  const measures = [];
  while (measures.length < 5 && !measures.some(walk => walk.ok)) measures.push(hostile.pace(() => ownerReach(new TreeReader(ROOT)), texts.join('\n'), { maxPasses: WALK_SCANS, pass: scan }));
  const lowest = measures.reduce((least, walk) => (walk.passes < least.passes ? walk : least));
  t.diagnostic(`hook graph walk: ${lowest.passes.toFixed(1)} plain scans, the lowest of ${measures.length}, limit ${WALK_SCANS}`);
  assert.ok(lowest.ok, lowest.message);
});
const WALK_SCANS = 7;

// Templates nested thousands deep end the reader's own calls. The walk stopped with no file named, and the merge's refusal
// said only that it failed unexpectedly. Braces nested as deep are read: what each opens is known when it opens.
test('a file nested too deep to check is named, by the walk and by the check', t => {
  const checked = text => fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, files: { 'repo/scripts/c.cjs': ENTRY('./deep.cjs'), 'repo/scripts/deep.cjs': text } })();
  const text = `const deep = ${'`${'.repeat(50000)}1${'}`'.repeat(50000)};\n`;
  const root = tempRoot(t, 'deep');
  write(root, 'repo/scripts/c.cjs', ENTRY('./deep.cjs'));
  write(root, 'repo/scripts/deep.cjs', text);
  assert.throws(() => graph(new TreeReader(root), ['repo/scripts/c.cjs']), error => error instanceof GraphError && error.file === 'repo/scripts/deep.cjs' && error.message === 'repo/scripts/deep.cjs is nested too deep to check');
  has(checked(text), /^repo\/scripts\/deep\.cjs is nested too deep to check$/);
  has(checked(`const deep = ${'{ a: '.repeat(50000)}{ execArgv: x }${' }'.repeat(50000)};\n`), /deep\.cjs: execArgv set to \(x\) preloads what the check cannot follow/);
});

// Where a line ends in a script, by name. Node ends a `//` comment and the `#!` line at each of them.
const LINE_ENDS = { 'line feed': '\n', 'carriage return': '\r', 'CR LF': '\r\n', 'line separator': String.fromCharCode(0x2028), 'paragraph separator': String.fromCharCode(0x2029) };
const LOAD = "require('./t.cjs')";
// What Node loads when it runs `source`, or the name of its error: each row below holds what Node does, not what somebody thinks it does.
const loadedByNode = source => {
  const loads = [];
  try { require('node:vm').runInNewContext(source, { require: name => loads.push(name) }); } catch (error) { return error.name; }
  return loads;
};
// What the walk says of `source` as a.cjs: 'followed' (an edge to t.cjs), 'flagged' (a load or a start it cannot follow) or 'missed'.
const walkOver = (t, name) => {
  const root = tempRoot(t, name);
  for (const file of ['a', 't']) write(root, `repo/scripts/${file}.cjs`, "'use strict';\n");
  return source => {
    const { loads, spawned, unresolved, unresolvedSpawns } = edgesOf(new TreeReader(root), 'repo/scripts/a.cjs', source);
    return [...loads, ...spawned].includes('repo/scripts/t.cjs') ? 'followed' : unresolved.length + unresolvedSpawns.length ? 'flagged' : 'missed';
  };
};

test('a load behind any line end that Node knows is found, after a comment, a #! line, a quoted text and a division', async t => {
  const seen = walkOver(t, 'line-ends');
  const FORMS = {
    'a // comment': end => `// why${end}${LOAD};`,
    'a comment after a block comment': end => `/* why */ // more${end}${LOAD};`,
    'the #! line': end => `#!/usr/bin/env node${end}${LOAD};`,
    'a division, its slash the last one of the line': end => `let n = 1; n++ / 2${end}${LOAD};`,
    'a quoted text that goes on in the next line': end => `const a = 'x\\${end}y'; ${LOAD};`,
    'its own path, that goes on in the next line': end => `require('\\${end}./t.cjs');`,
    'white space in the call': end => `require${end}(${end}'./t.cjs'${end});`,
  };
  for (const [form, make] of Object.entries(FORMS)) for (const [name, end] of Object.entries(LINE_ENDS)) {
    await t.test(`${form}: ${name}`, () => {
      assert.deepEqual(loadedByNode(make(end)), ['./t.cjs'], 'Node runs it');
      assert.equal(seen(make(end)), 'followed');
    });
  }
  // The other way round: what is behind a line end that ends nothing there stays a text or a comment.
  for (const [name, end] of Object.entries(LINE_ENDS)) {
    assert.equal(seen(`/* why${end}${LOAD} */`), 'missed', `a block comment goes on: ${name}`);
    assert.equal(seen(`const a = \`x${end}${LOAD}\`;`), 'missed', `so does a template: ${name}`);
  }
  for (const name of ['line separator', 'paragraph separator']) assert.equal(seen(`const a = "x${LINE_ENDS[name]}${LOAD}";`), 'missed', `and a quoted text: ${name}`);
});

test('the scope check names a file that a hook loads behind a lone carriage return', t => {
  for (const [name, end] of Object.entries(LINE_ENDS)) {
    has(sharedLib(t, `'use strict';\n// why${end}require('./more.cjs');\n`)(), /lib\.cjs: require\('\.\/more\.cjs'\) finds no file/, name);
  }
});

// The break list of the reader's line ends (repo/scripts/toolkit-js-tokens.cjs): each place that skips something or takes two
// things as the same, with inputs that meet its condition and must still be found. [place, input, on main, source]; the
// right answer of each is that the walk follows the load whenever Node runs it. In every break list a load that is only flagged
// counts as lost where the reader can tell: else the net under it (Shadow) would hide what the reader takes wrongly.
test('break list of the line ends: what Node loads is never missed', async t => {
  const seen = walkOver(t, 'break-list');
  const { 'carriage return': CR, 'CR LF': CRLF, 'line separator': LS, 'paragraph separator': PS } = LINE_ENDS;
  const COMMENT = 'a comment ends at a line end (lineEndAt)';
  const HASH = 'the #! line ends at a line end';
  const QUOTE = 'a quoted text goes on past a Unicode line end, and a line end behind a backslash is no part of it';
  const VALUE = 'a slash behind a value divides (slash)';
  const SLASH = 'a slash whose pattern does not close on its line divides (patternEnd)';
  const ESCAPED = 'a character behind a backslash ends no pattern and no template';
  const ONCE = 'a place from which no pattern closed is not tried again (unclosed)';
  const RETURN = 'a line end after return opens a block (ENDS_AT_LINE_END)';
  const YIELD = 'so does one after yield, and Node runs that block';
  const RAISED = 'a slash behind a ++ that belongs to what follows it opens a pattern (raised)';
  const NAME = 'a word behind a . or a # is a name (isName)';
  const MODULE = 'a pattern can stand behind export default (BEFORE_OPERAND)';
  const HOLE = 'the first slash in a ${...} opens a pattern (enterHole)';
  const ROWS = [
    [COMMENT, 'plain', 'missed', `// why${CR}${LOAD}`],
    [COMMENT, 'a second comment behind it', 'missed', `// why${CR}// more${LS}${LOAD}`],
    [COMMENT, 'a block comment opens in it', 'missed', `// /*${PS}${LOAD}`],
    [COMMENT, 'a quote opens in it', 'missed', `// it's${CR}${LOAD}`],
    [HASH, 'plain', 'missed', `#!/usr/bin/env node${CR}${LOAD}`],
    [HASH, 'a comment behind it', 'missed', `#!/usr/bin/env node${CR}// why${CR}${LOAD}`],
    [HASH, 'a quote in it', 'missed', `#!/usr/bin/env -S node 'x${LS}${LOAD}`],
    [HASH, 'nothing in it', 'missed', `#!${PS}${LOAD}`],
    [QUOTE, 'a Unicode line end and then a load', 'followed', `const a = 'x${LS}y'; ${LOAD}`],
    [QUOTE, 'CR LF behind a backslash', 'missed', `const a = 'x\\${CRLF}y'; ${LOAD}`],
    [QUOTE, 'two of them', 'missed', `const a = 'x\\${CRLF}\\${CRLF}y'; ${LOAD}`],
    [QUOTE, 'a backslash of its own before the end', 'followed', `const a = 'x\\\\'${CR}; ${LOAD}`],
    [VALUE, 'plain', 'missed', `let n = 1; n++ / 2; ${LOAD}`],
    [VALUE, 'a second division behind it', 'followed', `let n = 1; n-- / 2 / 2; ${LOAD}`],
    [VALUE, 'a name that is also a word of the language', 'missed', `const o = { in: 4 }; o.in / 2; ${LOAD}`],
    [VALUE, 'a pattern with a quote in it, raised by one', 'followed', `++/'/.lastIndex; ${LOAD}`],
    [SLASH, 'plain, with a line feed', 'missed', `const of = 4; of / 2\n${LOAD}`],
    [SLASH, 'the text of the next line has a slash too', 'missed', `const of = 4; of / 2${CR}${LOAD} / 2`],
    [SLASH, 'a list opens behind it', 'missed', `const of = 4; of / [2]${LS}${LOAD}`],
    [SLASH, 'a quoted text opens behind it', 'missed', `const of = 4; of / 'a\\${CRLF}'; ${LOAD}`],
    [ESCAPED, 'a slash in a pattern', 'followed', `/\\/'/.test(''); ${LOAD}`],
    [ESCAPED, 'a [ in a pattern', 'followed', `/\\['/.test(''); ${LOAD}`],
    [ESCAPED, 'a backtick in a template', 'followed', `\`\\\`'\`; ${LOAD}`],
    [ESCAPED, 'a ${ in a template', 'followed', `\`\\\${'$'}{'\`; ${LOAD}`],
    [ONCE, 'a pattern that closes behind one that does not', 'followed', `const of = 4; of / [2]; /[/]'/.test('') || ${LOAD}`],
    [ONCE, 'two divisions on two lines', 'followed', `const of = 4; of / 2\nof / 2\n${LOAD}`],
    [ONCE, 'a pattern with a quote in it on the next line', 'missed', `const of = 4; of / 2;\n/'/.test(''); ${LOAD}`],
    [ONCE, 'the text ends behind it', 'followed', `${LOAD}; const of = 4; of / 2`],
    ...Object.entries(LINE_ENDS).flatMap(([name, end]) => [
      [RETURN, `a call and a block in it, behind return: ${name}`, 'followed', `(() => { return${end}{ ${LOAD}\n{} } })`],
      [YIELD, `the same behind yield: ${name}`, 'followed', `[...(function* () { yield${end}{ ${LOAD}\n{} } })()]`],
    ]),
    [YIELD, 'a line comment between them', 'missed', `[...(function* () { yield // why${CR}{ ${LOAD}\n{} } })()]`],
    [YIELD, 'a comment over two lines between them', 'followed', `[...(function* () { yield /* a${LS}b */ { ${LOAD}\n{} } })()]`],
    [YIELD, 'no line end between them', 'followed', `[...(function* () { yield { a: ${LOAD} } })()]`],
    // What stands before the `++`, and behind the pattern where it stands in a `${...}`. Each is asked with `--` too.
    ...[
      ...Object.entries(LINE_ENDS).map(([name, end]) => [`a name and a line end: ${name}`, `n${end}`]),
      ['a number', '1\n'], ['a quoted text', '"x"\n'], ['a template', '`x`\n'], ['a pattern', '/x/\n'], ['a call', 'String()\n'], ['a list', '[1]\n'],
      ['a condition', 'if (n) '], ['a block', '{} '], ['a word of the language', 'typeof '], ['a sign', '- '], ['o?.in', 'o?.in\n'],
      ['a line comment', 'n // why\n'], ['a block comment over two lines', 'n /* a\nb */ '], ['another ++', 'n++\n'], ['another -- two lines up', 'n--\n\n'],
      ['nothing: the first ${...}', 'n + `${', '}`'], ['nothing: a ${...} behind a value', '`${n}${', '}`'],
    ].flatMap(([what, before, after = '']) => ['++', '--'].map(raise => [RAISED, `${raise} behind ${what}`, 'followed', `let n = 1; const o = { in: 4 }; ${before}${raise}/'/.lastIndex${after}; ${LOAD}`])),
    ...[
      ['a name', 'n++', 'missed'], ['a member', 'o.a--', 'missed'], ['a member in brackets', "o['a']++", 'missed'], ['a sign and a name', '-n--', 'missed'], ['a comment and ++', 'n /* why */ ++', 'missed'],
      ['++ and a comment over two lines', 'n++ /* a\nb */', 'missed'], ['o?.in', 'o?.in', 'missed'], ['a number', '1', 'followed'], ['a template', '`x`', 'followed'], ['a value in brackets', '(n)', 'followed'],
    ].map(([what, value, main]) => [VALUE, `a real division behind ${what}`, main, `let n = 1; const o = { in: 4, a: 1 }; ${value} / 2; ${LOAD}`]),
    [NAME, 'a private field, the load behind it on its line', 'followed', `class A { static #default = 4; static { this.#default / 2; ${LOAD}; } }`],
    [NAME, 'the same in a method, the load behind the class', 'followed', `class A { #default = 4; half() { return this.#default / 2; } } ${LOAD}`],
    [NAME, 'a backtick in the comment behind it', 'followed', `class A { #default = 4; half() { return this.#default / 2; // a \` here\n } }\n${LOAD}`],
    [NAME, 'a private class before a block with a call and a block', 'missed', `class A { static #class = 4; static { this.#class\n{ ${LOAD}\n{} } } }`],
    [NAME, 'a text that is a dot, before the word itself', 'followed', `'.' in /'/; ${LOAD}`],
    [NAME, 'a text that is a #, before the word itself', 'followed', `'#' in /'/; ${LOAD}`],
    [NAME, 'a template that is a #, before the word itself', 'followed', `\`#\` in /'/; ${LOAD}`],
    [MODULE, 'plain', 'missed', `export default /'/.test(''); ${LOAD}`],
    [MODULE, 'raised by one', 'followed', `export default ++/'/.lastIndex; ${LOAD}`],
    [HOLE, 'plain: behind a value', 'missed', `let n = 1; \`\${n}\${/'/.test('')}\`; ${LOAD}`],
    [HOLE, 'behind the name that takes the template', 'missed', `String.raw\`\${/'/.test('')}\`; ${LOAD}`],
    [HOLE, 'in a template in a ${...}', 'missed', `\`\${\`\${1}\${/"/.test('')}\`}\`; ${LOAD}`],
    [HOLE, 'a real division in it', 'followed', `let n = 4; \`\${n / 2}\${n / 2}\`; ${LOAD}`],
    [HOLE, 'a real division behind a template in it', 'followed', `\`\${\`\${4}\` / 2}\`; ${LOAD}`],
  ];
  for (const [place, input, main, source] of ROWS) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      // Nothing runs behind a return, and the walk lists that load too. A module is no script that this can run.
      if (![RETURN, MODULE].includes(place)) assert.deepEqual(loadedByNode(source), ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), 'followed');
    });
  }
});

// Each word that can stand before a pattern, as a name. [role, on main, source]; main found only #default in 'some'.
test('a word of the language that is only a name is read as one, wherever a name can stand', async t => {
  const seen = walkOver(t, 'names');
  const WORDS = ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'do', 'else', 'yield', 'await'];
  const inClass = (word, body) => `class A { static #${word} = 4; static { ${body} } }`;
  for (const [role, main, make] of [
    ['a member', 'some', word => `const o = { ${word}: 4 }; o.${word} / 2; ${LOAD}`],
    ['a member behind ?.', 'some', word => `const o = { ${word}: 4 }; o?.${word} / 2; ${LOAD}`],
    ['a member, raised', 'missed', word => `const o = { ${word}: 4 }; o.${word}++ / 2; ${LOAD}`],
    ['a member before a block with a call and a block', 'some', word => `const o = { ${word}: 4 }; o.${word}\n{ ${LOAD}\n{} }`],
    ['a private field', 'some', word => inClass(word, `this.#${word} / 2; ${LOAD}`)],
    ['a private field behind ?.', 'some', word => inClass(word, `this?.#${word} / 2; ${LOAD}`)],
    ['a private field, raised', 'missed', word => inClass(word, `this.#${word}++ / 2; ${LOAD}`)],
    ['a private field, and a raised pattern on the next line', 'followed', word => inClass(word, `this.#${word}\n++/'/.lastIndex; ${LOAD}`)],
    ['a private field before a block with a call and a block', 'some', word => inClass(word, `this.#${word}\n{ ${LOAD}\n{} }`)],
    ['a private name that is asked for in a pattern', 'followed', word => inClass(word, `#${word} in /'/; ${LOAD}`)],
    ['a key', 'followed', word => `const o = { ${word}: /'/, b: 4 / 2 }; ${LOAD}`],
    ['a method', 'followed', word => `const o = { ${word}() { return /'/; } }; ${LOAD}`],
    ['a class field', 'followed', word => `class A { static ${word} = /'/; } ${LOAD}`],
  ]) {
    await t.test(`${role} (main: ${main})`, () => {
      for (const word of WORDS) {
        assert.deepEqual(loadedByNode(make(word)), ['./t.cjs'], `Node runs it: ${word}`);
        assert.equal(seen(make(word)), 'followed', word);
      }
    });
  }
  // The other way round: a method of that name loads nothing, whatever the class grows from.
  for (const [base, main] of [['class', 'missed'], ['in', 'missed'], ['base', 'flagged']]) {
    await t.test(`a class that extends this.#${base}, with a method named require (main: ${main})`, () => {
      const source = `class A { static #${base} = Object; static make() { return class extends this.#${base} { require(x) { return x; } }; } } A.make();`;
      assert.deepEqual(loadedByNode(source), []);
      assert.equal(seen(source), 'missed');
    });
  }
  await t.test('a label (main: followed)', () => {
    for (const word of ['of', 'yield', 'await']) { const source = `${word}: /'/; ${LOAD}`; assert.deepEqual(loadedByNode(source), ['./t.cjs'], word); assert.notEqual(seen(source), 'missed', word); }
  });
});

// The break list of what a word or a brace is (Places in repo/scripts/toolkit-js-tokens.cjs, and isMark and isWord in the walk):
// each place that takes one for a method, a member or a body, with what must still be found. [place, input, on main, source, whether
// Node can say what the text loads: it runs an import as the same call of require, and a setting loads nothing by itself].
const PRELOAD = "{ execArgv: ['-r', './t.cjs'] }";
test('break list of words and braces: a text, a name or a block is never taken for what it only spells', async t => {
  const seen = walkOver(t, 'words');
  const WORD = 'a name behind the word function is no call (isWord)';
  const DOT = 'an import behind a dot is a method (isMark)';
  const FIELD = 'a word where a member has its name is a name (Places)';
  const OBJECT = 'a call before a block in an object or a class is a method (Places)';
  const HOLE = 'a brace first in a ${...} opens an object, whatever stands before it (Places)';
  const field = (name, method, call) => `class A { ${name}\n${method} { ${LOAD}\n{} } static { ${call} } }`;
  for (const [place, input, main, source, asked = true] of [
    [WORD, 'plain: a text', 'missed', `const x = 1; const callable = typeof x === 'function'\n${LOAD}`],
    [WORD, 'an import behind it', 'missed', "const x = 1; const callable = typeof x === 'function'\nimport('./t.cjs')"],
    [WORD, 'a start behind it', 'missed', "const { fork } = require('node:child_process'); const kind = 'function'\nfork('./t.cjs')", false],
    [WORD, 'a template', 'missed', `const kind = \`function\`\n${LOAD}`],
    [WORD, 'a member', 'missed', `const o = { function: 1 }; const z = o.function\n${LOAD}`],
    [WORD, 'a member behind ?.', 'missed', `const o = { function: 1 }; const z = o?.function\n${LOAD}`],
    [WORD, 'a private field', 'missed', `class A { static #function = 1; static { this.#function\n${LOAD} } }`],
    [WORD, 'a second text on the line between', 'missed', `const a = 'function' /* function */\n${LOAD}`],
    ...[['a {', '/{/'], ['an arrow', '/=>/']].map(([what, pattern]) => [WORD, `a pattern that spells ${what}, behind an object that hands a start on`, 'flagged', `const { fork } = require('node:child_process'); if ({ fork }) ${pattern}.test('')`, false]),
    ...[['a {', "f({ fork })\n'{'"], ['an arrow', "f({ fork })\n'=>'"], ['a =', "o = { fork }\n'='"]].map(([what, source]) => [WORD, `a text that spells ${what}, on the line behind such an object`, 'missed', `const { fork } = require('node:child_process'); ${source}.length`, false]),
    [DOT, 'plain: a text', 'missed', "const z = '.'\nimport('./t.cjs')"],
    [DOT, 'a text that is ?.', 'missed', "const z = '?.'\nimport('./t.cjs')"],
    [DOT, 'a template', 'missed', "const z = `.`\nimport('./t.cjs')"],
    [DOT, 'a second import behind it', 'followed', "const z = '.'\nimport('./t.cjs'), import('./t.cjs')"],
    [FIELD, 'a field named class before a private method', 'missed', field('class', '#m()', 'new A().#m()')],
    [FIELD, 'the same before a plain method', 'missed', field('class', 'm()', 'new A().m()')],
    [FIELD, 'a static field of that name before a static block', 'missed', field('static class', 'static', '')],
    [FIELD, 'a field of that name before a getter', 'missed', field('class', 'get m()', 'new A().m')],
    [FIELD, 'two of them', 'followed', field('class; class', '*m()', '[...new A().m()]')],
    [FIELD, 'a method named class', 'missed', field('', 'class()', 'new A().class()')],
    [FIELD, 'a generator named class', 'missed', field('', '*class()', '[...new A().class()]')],
    [FIELD, 'a generator named class, in a class that extends a class', 'missed', field('', '*class()', '[...new A().class()]').replace('A {', 'A extends class {} {')],
    [FIELD, 'a method of an object named class', 'missed', `const o = { a: 1, class() { ${LOAD}\n{} } }; o.class()`],
    [FIELD, 'a field named in before one named class', 'followed', `class A { in\nclass = { class: 1 }\nm() { ${LOAD}\n{} } static { new A().m() } }`],
    [FIELD, 'a method behind a field with a value, then a generator named class', 'missed', field('a = 1; b() {}', '*class()', '[...new A().class()]')],
    [FIELD, 'a method named function', 'followed', field('', 'function()', 'new A().function()')],
    [OBJECT, 'plain: a block', 'followed', `{ ${LOAD}\n{} }`],
    [OBJECT, 'a block behind a label', 'followed', `x: { ${LOAD}\n{} }`],
    [OBJECT, 'a block behind a case, and a condition in it', 'followed', `switch (1) { case 1 ? 1 : 2: { ${LOAD}\n{} } }`],
    [OBJECT, 'the body of an arrow', 'followed', `(() => { ${LOAD}\n{} })()`],
    [OBJECT, 'the body of a function that a class extends', 'followed', `class A extends (function () { ${LOAD}\n{} return Object; })() {}`],
    [OBJECT, 'the same with no brackets around it', 'missed', `class A extends function () { ${LOAD}\n{} } {} new A();`],
    [OBJECT, 'a block on the line behind a class with no body of its own name', 'followed', `const o = { class: 1 }; const z = o.class\n{ ${LOAD}\n{} }`],
    [HOLE, 'plain: behind a member', 'missed', `const o = { in: String.raw }; o.in\`\${${PRELOAD}}\``, false],
    [HOLE, 'behind another ${...}', 'missed', `const o = { in: 1 }; f(\`\${o.in}\${${PRELOAD}}\`)`, false],
    [HOLE, 'behind a plain name', 'missed', `f(\`\${o.x}\${${PRELOAD}}\`)`, false],
    [HOLE, 'a second one in it', 'flagged', `f(\`\${o.x}\${[\`\${${PRELOAD}}\`]}\`)`, false],
    [HOLE, 'the options in the last branch of a condition', 'missed', `const p = o ? o : ${PRELOAD}; f(p)`, false],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      if (asked) assert.deepEqual([...new Set(loadedByNode(source.replaceAll('import(', 'require(')))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), asked ? 'followed' : 'flagged');
    });
  }
  // The other way round: what is a function, a method or a body stays one, and loads nothing.
  for (const [what, source] of [
    ['a function named require', 'function require(x) { return x; } require;'],
    ['a member named import', "const o = { import: x => x }; o.import('./t.cjs')"],
    ['a method behind a field named class', 'class A { class; require(x) { return x; } }'],
    ['a method of a class that extends a member named class', 'const o = { class: Object }; class A extends o.class { require(x) { return x; } }'],
    ['a method of a class that extends a class', 'class A extends class {} { require(x) { return x; } }'],
    ['a method of a class that extends an object\'s member', 'class A extends { a: Object }.a { require(x) { return x; } }'],
    ['a method of an object in the last branch of a condition', 'const p = 0 ? 1 : { require(x) { return x; } };'],
  ]) {
    await t.test(`${what} loads nothing`, () => {
      assert.deepEqual(loadedByNode(source.replaceAll('import(', 'imports(').replaceAll('import:', 'imports:')), []);
      if (!/named require/.test(what)) assert.equal(seen(source), 'missed');
    });
  }
});

// The break list of the slash: each place that takes one for a division or for a pattern, or skips something, with what must still
// be found. A quote in a pattern that is read as a division opens a text, and a load behind it on the line is gone; a division that
// is read as a pattern takes the load up to the next slash with it. [place, input, on main, source].
test('break list of the slash: a load behind a division or a pattern is found, whatever stands before the slash', async t => {
  const seen = walkOver(t, 'slash');
  const HEAD = 'behind the condition of a statement a pattern stands (headBefore)';
  const VALUE = 'behind a value in brackets a slash divides (close)';
  const BLOCK = 'behind a block a pattern stands (close)';
  const OBJECT = 'behind a value in braces a slash divides (brace)';
  const LOOP = 'of is a word only between a loop\'s name and its list (joinsLoop)';
  const DONE = 'behind a statement that ends at its line end a pattern stands (behindValue)';
  const ESCAPE = 'an escape in a name is the letter it stands for (escapedName)';
  const HTML = 'an HTML-like comment is flagged (htmlComment)';
  const ASK = 'a ? before .5 asks (?.)';
  const QUOTED = "/'/.test('')";
  const divided = value => `${value} / 2; ${LOAD}; a / 1`;
  for (const [place, input, main, source] of [
    ...[['if', 'if (a) '], ['while', 'let n = 1; while (n--) '], ['for', 'for (const x of [1]) '], ['with', 'with ({}) '], ['an if in an if', 'if (a) if (a) '], ['an if with a call in it', 'if (f(a)) '], ['an if and a line end', 'if (a)\n'], ['else if', 'if (!a) ; else if (a) ']]
      .map(([what, before]) => [HEAD, `behind ${what}`, 'missed', `${before}${QUOTED}; ${LOAD}`]),
    [HEAD, 'for await, in a module or not', 'missed', `(async () => { for await (const x of []) ${QUOTED}; })(); ${LOAD}`],
    [VALUE, 'a value raised', 'missed', `let n = 1; (n)++ / 2; ${LOAD}`],
    [VALUE, 'a value lowered, and a second division', 'missed', `let n = 1; ${divided('(n)--')}`],
    [VALUE, 'a call', 'followed', divided('f(a)')],
    [VALUE, 'a member named if', 'followed', divided('o.if(a)')],
    [VALUE, 'a private method named while', 'followed', `class A { static #while() { return 4; } static { ${divided('this.#while(a)')} } }`],
    [VALUE, 'a pattern raised behind if', 'followed', `if (a) ++/'/.lastIndex; ${LOAD}`],
    ...[['a block', '{} '], ['a block with a line in it', '{ f(a); }\n'], ['if (a) {}', 'if (a) {} '], ['try and finally', 'try {} finally {} '], ['a function', 'function g() {} '], ['an async generator', 'async function* g() {} '],
      ['a class', 'class A {} '], ['a class that extends a class', 'class A extends class {} {} '], ['a labelled block', 'x: {} '], ['a case with a condition in it', 'switch (1) { case a ? 1 : 2: {} '], ['a loop', 'for (const { x } of []) {} '], ['a block in a block', '{ {} } ']]
      .map(([what, before]) => [BLOCK, `behind ${what}`, 'missed', `${before}${QUOTED}; ${LOAD}${before.startsWith('switch') ? ' }' : ''}`]),
    [BLOCK, 'behind the body of an arrow, on the next line', 'missed', `const g = () => {}\n${QUOTED}; ${LOAD}`],
    ...[['an object', 'const z = {}'], ['an object in brackets', '({}'], ['an object in a list', '[{}'], ['an object behind a condition', 'const z = a ? 1 : {}'], ['an object in an object', 'const z = { a: {}'], ['a function as a value', 'const z = function () {}'], ['an async function as a value', 'const z = async function () {}'],
      ['a class as a value', 'const z = class {}'], ['a class as a value that extends one', 'const z = class extends class {} {}'], ['an object behind typeof', 'typeof {}'], ['an object that an arrow gives', '(() => ({}']]
      .map(([what, before]) => { const end = { '({}': ')', '[{}': ']', 'const z = { a: {}': ' }', '(() => ({}': '))' }[before] ?? ''; return [OBJECT, `behind ${what}`, 'followed', `${before} / 2${end}; ${LOAD}; a / 1`]; }),
    [LOOP, 'a variable named of', 'missed', divided('const of = 4; of')],
    [LOOP, 'the same, raised', 'missed', divided('let of = 4; of++')],
    [LOOP, 'in the brackets of a call in a loop', 'missed', `const of = 4; for (const x of [f(of / 2)]) ${LOAD}; a / 1`],
    [LOOP, 'in the first part of a loop', 'missed', `for (let of = 4, i = of / 2; of > 3; of -= 1) ${LOAD}; a / 1`],
    [LOOP, 'a loop whose variable is named of', 'missed', `for (const of of [4]) { of / 2; ${LOAD}; a / 1 }`],
    [LOOP, 'a loop over a pattern', 'followed', `for (const x of /'/[Symbol.split]('a')) ${LOAD}`],
    [LOOP, 'a loop over a pattern whose variable is a list', 'followed', `for (const [x] of /'/[Symbol.split]('a')) ${LOAD}`],
    [LOOP, 'a loop over a pattern whose variable is a member', 'followed', `for (o.of of /'/[Symbol.split]('a')) ${LOAD}`],
    [DONE, 'let z', 'missed', `let z\n${QUOTED}; ${LOAD}`],
    [DONE, 'two names', 'missed', `let y, z\n${QUOTED}; ${LOAD}`],
    [DONE, 'var z', 'missed', `var z\n${QUOTED}; ${LOAD}`],
    [DONE, 'debugger', 'missed', `debugger\n${QUOTED}; ${LOAD}`],
    [DONE, 'break', 'missed', `for (const x of [1]) { if (!x) break\n${QUOTED}; ${LOAD} }`],
    [DONE, 'continue with a label', 'missed', `y: for (const x of [1]) { if (!x) continue y\n${QUOTED}; ${LOAD} }`],
    [DONE, 'a break and a division on the next line', 'followed', `for (const x of [1]) { if (!x) break\n${divided('a')} }`],
    [DONE, 'a name behind a value and a comma', 'followed', `let y, z; ${divided('y, a')}`],
    [ESCAPE, 'plain', 'missed', "r\\u0065quire('./t.cjs')"],
    [ESCAPE, 'in braces', 'missed', "r\\u{65}quire('./t.cjs')"],
    [ESCAPE, 'the first letter, with zeros before it', 'missed', "\\u{0000072}equire('./t.cjs')"],
    [ESCAPE, 'every letter', 'missed', `${[...'require'].map(c => `\\u00${c.charCodeAt(0).toString(16)}`).join('')}('./t.cjs')`],
    [ESCAPE, 'a member that spells a word', 'followed', divided('o.\\u0069n')],
    [HTML, 'a backtick in it', 'missed', `a <!-- \`\n${LOAD}`],
    [HTML, 'a quote in it', 'followed', `a <!-- it's " here\n${LOAD}`],
    [HTML, 'the closing one, first on its line', 'missed', `a\n--> \`\n${LOAD}`],
    [HTML, 'the closing one behind a comment over two lines', 'missed', `a /* x\n*/ --> \`\n${LOAD}`],
    [HTML, 'the closing one at the start', 'missed', `--> \`\n${LOAD}`],
    [HTML, 'one with nothing in it', 'followed', `a <!--\n${LOAD}`],
    [ASK, 'an object behind it', 'followed', `const z = a?.5:{} / 2; ${LOAD}; a / 1`],
    [ASK, 'a block behind a label behind it', 'missed', `a?.5:1; x: {} ${QUOTED}; ${LOAD}`],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      const given = 'var a = 1, f = x => x, o = { in: 4, if: x => x };';
      assert.deepEqual([...new Set(loadedByNode(`${given}\n${source}`))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), 'followed');
    });
  }
  // A module runs what a script takes for an HTML-like comment, so a load there is flagged.
  for (const source of ["a <!--b; import('./t.cjs')", "let n = 2; while (n\n--> 0) import('./t.cjs')"]) assert.equal(seen(source), 'flagged', source);
  // The harmless twins: a text, a template, a pattern or a comment that holds one, and signs that only look like it.
  for (const source of ["const a = '<!-- `'; const b = `\n--> '`; /<!--/.test(a);", '// <!-- it\'s\n/* \n--> */ f();', 'let n = 2; while (n --> 0) f(n); if (n < !--n) f();']) assert.equal(seen(source), 'missed', source);
});

// The break list of names and numbers: a name cut at a letter outside ASCII, or a number that takes the member behind it, leaves
// a word of the language before the slash. [place, input, on main, source].
test('break list of names and numbers: a name in any script is one word, and a member behind a number is a member', async t => {
  const seen = walkOver(t, 'names');
  const START = 'a letter outside ASCII starts a name (letterAt)';
  const PART = 'a name goes on over a letter outside ASCII (nameEnd)';
  const SECOND = 'the second dot of a number asks for a member (NUMBER)';
  const WHOLE = 'a dot behind a number that takes none asks for a member (NUMBER)';
  const POINT = 'a number can start with its dot (NUMBER)';
  const divided = value => `${value} / 2; ${LOAD}; a / 1`;
  for (const [place, input, main, source] of [
    [START, 'plain', 'missed', divided('const édefault = 4; édefault')],
    [START, 'a second division behind it', 'followed', divided('const éreturn = 4; éreturn / 2; éreturn')],
    [START, 'in a template', 'missed', 'const éin = 4; `${éin / 2}`; ' + `${LOAD}; a / 1`],
    [START, 'a letter of two code units', 'missed', divided('const 𠮷of = 4, 𠮷in = 4; 𠮷in')],
    [START, 'a member', 'missed', divided('o.éin')],
    [START, 'a private name', 'missed', `class A { static #éin = 4; static { ${divided('this.#éin')} } }`],
    [START, 'raised', 'missed', divided('let éin = 4; éin++')],
    [START, 'require under such a name', 'flagged', "const é = require; é('./t.cjs')"],
    [PART, 'a word at the end', 'missed', divided('const aéin = 4; aéin')],
    [PART, 'the same behind a second letter', 'missed', divided('const aéüin = 4; aéüin')],
    [PART, 'a mark that joins the letter before it', 'missed', divided('const e\u0301in = 4; e\u0301in')],
    [PART, 'a joiner', 'missed', divided('const a\u200din = 4; a\u200din')],
    [PART, 'an escape in front', 'missed', divided('const \\u0061éin = 4; aéin')],
    [PART, 'a word in front, before a brace', 'followed', `class A { static classé() {} static { ${LOAD}\n{} } }`],
    [PART, 'require under such a name', 'flagged', "const réq = require; réq('./t.cjs')"],
    [SECOND, 'plain', 'missed', divided('1.. default')],
    [SECOND, 'behind a fraction', 'missed', divided('1.5. in')],
    [SECOND, 'a second one behind it', 'followed', divided('1.. in / 1.. in')],
    [SECOND, 'with a comment between', 'missed', divided('1../**/return')],
    [SECOND, 'with no gap', 'followed', divided('1..in')],
    [SECOND, 'with ?.', 'followed', divided('1.?.in')],
    [WHOLE, 'behind an exponent', 'missed', divided('1e5. in')],
    [WHOLE, 'behind an exponent with a sign', 'missed', divided('1.e-5. in')],
    [WHOLE, 'behind a hexadecimal number', 'missed', divided('0x1f. in')],
    [WHOLE, 'behind an old octal number', 'missed', divided('017. in')],
    [WHOLE, 'behind a big integer', 'followed', divided('({})[5n. in]')],
    [WHOLE, 'behind a binary number, with no gap', 'followed', divided('0b11.in')],
    [WHOLE, 'behind digits with a mark between', 'followed', divided('1_0.')],
    [POINT, 'plain', 'missed', divided('.5. in')],
    [POINT, 'behind a question', 'followed', divided('a?.5. in:1')],
    [POINT, 'a second one behind it', 'followed', divided('.5. in / .5. in')],
    [POINT, 'behind the dots of a list', 'missed', divided('[....5.in ?? []]; .5. in')],
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      const given = 'var a = 1, o = { éin: 4 };';
      assert.deepEqual([...new Set(loadedByNode(`${given}\n${source}`))], ['./t.cjs'], 'Node runs it');
      assert.equal(seen(source), /^require under/.test(input) ? 'flagged' : 'followed');
    });
  }
  // A member named require is taken for a load behind a number too, as it is behind any value.
  for (const owner of ['o', '1.', '0x1f']) assert.equal(seen(`${owner}.require('./t.cjs')`), 'followed', owner);
  // The harmless twins: a name that only starts or ends with the word of a load loads nothing.
  for (const source of ["érequire('./t.cjs')", "requireé('./t.cjs')", "const éimport = f; éimport('./t.cjs')"]) assert.equal(seen(source), 'missed', source);
});

// The break list of what stands before: a slash, a brace, a class, a function and a field's name are all read by whether a value has
// ended there, an expression goes on or a statement can start (Places). [place, input, on main, source]; Node compiles each, and a
// real parser finds the load in it.
const DIVIDED = value => `${value} / 2; ${LOAD}; a / 1`;
const QUOTED = "/'/.test('')";
// What the parser and Node say of a program, and how many the parser judged alone (random-programs.cjs says when).
const judge = {
  alone: 0,
  of(text, module) { const real = randomPrograms.judged(text, { module }); if (real?.parserAlone) this.alone += 1; return real; },
  told(t) { t.diagnostic(`judged by the parser alone, as this Node does not know using: ${this.alone}`); this.alone = 0; },
};
const loadsAsWritten = source => judge.of(source, /^(?:import|export) /m.test(source))?.loads;
test('a program that declares with using is judged on a Node that does not know the word, and no other one that Node refuses', () => {
  const older = text => !/\busing [a\[]/.test(text) && !text.includes('refused');
  const said = text => randomPrograms.judged(text, { module: false, node: older });
  assert.deepEqual(said(`{ using a = null; ${LOAD} }`), { loads: ['./t.cjs'], patterns: [], parserAlone: true });
  assert.equal(said(`refused; ${LOAD}`), null);
  assert.equal(said(`var using = 4; ${LOAD}`).parserAlone, false);
  assert.equal(randomPrograms.judged(`{ using a = null; refused; ${LOAD} }`, { module: false, node: text => !text.includes('refused') }), null, 'Node knows the word, and refuses the rest');
});
test('break list of what stands before: a load behind a value, an operand or a statement is found', async t => {
  const seen = walkOver(t, 'before');
  const LOOP = 'no statement starts behind a ; in the brackets of a for (before)';
  const FIELD = 'what stands in the value of a class field is no member (namesMember)';
  const ENDS = 'the value of a class field ends at a ; or a line end (namesMember)';
  const NAME = 'a word that is only a name opens nothing (isName)';
  const OPERAND = 'behind this word an expression goes on (BEFORE_OPERAND)';
  const START = 'behind this no expression goes on (before)';
  const VALUE = 'a function or a class that is a value is no declaration (valueAt)';
  const TEXT = 'nothing before a template is looked at from its ${...} (first)';
  const UNSURE = 'what can be read both ways is flagged (doubt)';
  const BODY = `{ ${LOAD}\n{} }`;
  for (const [place, input, main, source] of [
    [LOOP, 'an object in the last part', 'followed', `for (;;{} / 2) { ${LOAD}; break }`],
    [LOOP, 'an object in the middle part', 'followed', `for (; {} / 2 ;) ${LOAD}; a / 1`],
    [LOOP, 'a class', 'followed', `for (; class {} / 2 ;) ; ${LOAD}; a / 1`],
    [LOOP, 'a function', 'followed', `for (; function () {} / 2 ;) ; ${LOAD}; a / 1`],
    [LOOP, 'a for in the head of a for', 'followed', `for (; (() => { for (;; {} / 2) { ${LOAD}; break } })() ;) ;`],
    [FIELD, 'an async function', 'followed', `class A { static a = async function () {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class that extends a class', 'followed', `class A { static a = class extends class {} { static x = /'/; } / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class that extends a function', 'followed', `class A { static a = class extends function () { return /'/; ${LOAD} } {} }`],
    [FIELD, 'a class that extends a class, with a field named class', 'missed', `class A { static a = class extends class {} { class\nstatic m() ${BODY} }.m() }`],
    [FIELD, 'a class whose name and extends stand on lines of their own', 'followed', `class A { static a = class\nB\nextends Object {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a function whose name stands on a line of its own', 'followed', `class A { static a = function\nf() {} in {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'in on the next line', 'followed', `class A { static a = 1\nin {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'instanceof on the next line', 'followed', `class A { static a = 1\ninstanceof class {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a word behind a sign on the line before', 'followed', `class A { static a = 1 +\ntypeof {} / 2; static b = ${LOAD}; static c = 1 / 1 }`],
    [FIELD, 'a class whose name stands on a line of its own and that extends a pattern', 'missed', `class A { static a = class\nB extends /'/.constructor {}; static b = ${LOAD} }`],
    [ENDS, 'the block of an arrow before a field named class with a value', 'followed', `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return /'/.test(s) ? null : ${LOAD}; }\n}`],
    [ENDS, 'the same with no value, before a static block', 'followed', `class A { static a = () => {}\nstatic class;\nstatic ${BODY} }`],
    [ENDS, 'the block of an async arrow before a method named class', 'missed', `class A { static a = async () => {}\nstatic class() ${BODY} }`],
    [ENDS, 'the block of an arrow before a method, then a field named class', 'followed', `class A { static a = () => {}\nstatic m() {}\nstatic class = 1\nstatic b() ${BODY} }`],
    ...['in', 'instanceof'].map(word => [ENDS, `the block of an arrow before a field named ${word}, then a method named class`, 'followed', `class A { static a = () => {}\n${word}\nclass() { throw /'/; ${LOAD} } }`]),
    [ENDS, 'the block of an arrow in a condition before a field named class', 'followed', `class A { static a = b ? 1 : () => {}\nstatic class\nstatic c = /'/.x ? 1 : ${LOAD} }`],
    [ENDS, 'a line end before a method named class', 'missed', `class A { a = 1\nclass() ${BODY} }`],
    [ENDS, 'a line end before a static method named class', 'missed', `class A { a = 1\nstatic class() ${BODY} }`],
    ...['#b', "'b'", '5'].map(name => [ENDS, `a line end before ${name}, then a generator named class`, 'missed', `class A { a = 1\n${name}\n*class() ${BODY} }`]),
    ...['#b', "'b'", "'in'", '5'].map(name => [ENDS, `a line end before a method named ${name}, then one named class`, 'missed', `class A { a = 1\n${name}() {} class() { if (1) ${QUOTED}; ${LOAD} } }`]),
    [ENDS, 'a ; before a method named class, with a condition in it', 'missed', `class A { a = 1; class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [ENDS, 'a ; before a field named class', 'missed', `class A { a = 1; class\nm() ${BODY} }`],
    [ENDS, 'the body of a method before one named class', 'missed', `class A { static a() {} class() ${BODY} }`],
    [ENDS, 'an object as the value, before a field named class', 'missed', `class A { a = { b: 1 }\nclass\nm() ${BODY} }`],
    [NAME, 'a class named await, before a block', 'followed', `class await {}\nif (a) ${BODY}`],
    [NAME, 'the same with a pattern in the block', 'followed', `class await {}\n{ throw /'/; ${LOAD} }`],
    [NAME, 'a class that extends await', 'followed', `var await = Object; class A extends await ${BODY.replace("{ ", "{ static { ")} }`],
    [NAME, 'export * as class, before a block', 'followed', `export * as class from 'x'; ${BODY}`],
    [NAME, 'the same with a pattern in the block', 'followed', `export * as class from 'x'; if (a) { throw /'/; ${LOAD} }`],
    [NAME, 'the same with no ;', 'missed', `export * as class from 'x'\ntry ${BODY} catch {}`],
    [NAME, 'the same before a switch', 'followed', `export * as class from 'x'; switch (a) { case /'/: ${LOAD} }`],
    [NAME, 'export default as, before a class', 'missed', `export default as\nclass B { class() ${BODY} }`],
    [NAME, 'a product with as, before a class', 'missed', `a * as\nclass B { class() ${BODY} }`],
    [NAME, 'of as a variable on the next line', 'missed', `a\nof\n${BODY}`],
    [NAME, 'class in a pattern of names, and a pattern in it', 'followed', `const { class: c, b: { d = /'/ } } = a; ${BODY}`],
    [NAME, 'the same with a method in a value', 'missed', `const { class: c, b: { d = { class() ${BODY} } } } = a;`],
    [NAME, 'an object behind a condition in a pattern', 'missed', `const { b: c = a ? 1 : { class() ${BODY} } } = a;`],
    [NAME, 'a word with an escape in it', 'followed', DIVIDED('y\\u0069eld')],
    [NAME, 'a class named of, in brackets', 'followed', `(class of { static ${BODY} })`],
    [NAME, 'a class named of in brackets, before what is waited for', 'followed', `async function f() { (class of {}, await /'/.x, ${LOAD}) }`],
    [NAME, 'the same in a call, the load behind it', 'followed', `async function f() { f(class of {}, await /'/.exec(a)); ${LOAD} }`],
    [NAME, 'the same with a body, before a pattern', 'followed', `x = [class of { m() {} }, /'/, ${LOAD}]`],
    [NAME, 'await using of, in a loop', 'followed', `async function f() { for (await using of of /'/.exec(a)) { ${LOAD} } }`],
    [NAME, 'the same in a for await', 'followed', `async function f() { for await (await using of of /'/.exec(a)) { ${LOAD} } }`],
    ...['in', 'instanceof'].map(word => [NAME, `a variable named using that is waited for, before ${word}`, 'followed', `async function f() { await using ${word} /'/.x; ${LOAD} }`]),
    [NAME, 'the same before a line end', 'followed', `async function f() { await using\ntypeof /'/.x; ${LOAD} }`],
    [NAME, 'of as a variable, in a for await over a part of it', 'missed', `async function f() { for await (using of2 of of / 2) ${LOAD}; a / 1 }`],
    [NAME, 'a class that extends await, before a pattern', 'missed', `var await = Object; class A extends await {} ${QUOTED}; ${LOAD}`],
    [NAME, 'a word behind a text that spells var', 'followed', `'var'\ntypeof /'/.x; ${LOAD}`],
    [NAME, 'a class on the line behind a name that a module exports', 'missed', `export var a\nclass B { class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [NAME, 'a class on the line behind a product', 'missed', `b * a\nclass B { class() { if (1) ${QUOTED}; ${LOAD} } }`],
    [NAME, 'the same, with a pattern behind the block', 'missed', `a\nof\n{} ${QUOTED}; ${LOAD}`],
    [NAME, 'let as a variable', 'followed', DIVIDED('var let = 4; let')],
    ...[['in', 'a in {}'], ['instanceof', 'a instanceof class {}'], ['new', 'new class {}'], ['delete', 'delete {}'], ['void', 'void {}'], ['typeof', 'typeof {}'], ['typeof at a line end', 'typeof\n{}'], ['default', 'export default {}'], ['a function behind void', 'void function () {}']]
      .map(([what, before]) => [OPERAND, what, 'followed', DIVIDED(before)]),
    ...[['throw', 'throw {}'], ['return', 'return {}'], ['yield', 'yield {}'], ['await', 'await {}']].map(([what, before]) => [OPERAND, what, 'followed', `async function* g() { ${DIVIDED(before)} }`]),
    [OPERAND, 'case', 'followed', `switch (a) { case {} / 2: ${LOAD}; a / 1 }`],
    [OPERAND, 'of', 'followed', `for (const x of {} / 2) ${LOAD}; a / 1`],
    [OPERAND, 'of, whose name is of too', 'followed', `for (const of of /'/) { ${LOAD} }`],
    [OPERAND, 'of in a loop with var, whose name is of too', 'followed', `for (var of of /'/) { ${LOAD} }`],
    ...['const', 'let', 'var'].map(word => [OPERAND, `of behind what ${word} takes apart`, 'followed', `for (${word} { a } of /'/) { ${LOAD} }`]),
    [OPERAND, 'of behind an object in an object that is taken apart', 'followed', `for (const { a: { b = {} } } of /'/) { ${LOAD} }`],
    [OPERAND, 'of in a loop with let, whose name is of too', 'followed', `for (let of of /'/) { ${LOAD} }`],
    [OPERAND, 'extends', 'missed', `class A extends /'/.constructor { static m = ${LOAD} }`],
    [OPERAND, 'of in a for await', 'followed', `async function f() { for await (const x of /'/) { ${LOAD} } }`],
    [OPERAND, 'of behind a variable named let', 'followed', `for (var let of {} / 2) ${LOAD}; a / 1`],
    [START, 'a {', 'followed', `{ ${BODY} }`],
    [START, 'a list', 'followed', `a = [1]\n${BODY}`],
    [START, 'a value raised', 'followed', `a++\n${BODY}`],
    [START, 'a value lowered', 'followed', `a--\n${BODY}`],
    [START, 'a pattern raised on the next line', 'followed', `a\n++/'/.lastIndex; ${LOAD}`],
    [START, 'else', 'followed', `if (a) ; else ${QUOTED}; ${LOAD}`],
    [START, 'do', 'followed', `do ${QUOTED}; while (0); ${LOAD}`],
    [START, 'a break with a label', 'missed', `y: for (;;) { if (a) break y\n${QUOTED}; ${LOAD} }`],
    [START, 'a call, and a block on the next line', 'missed', `x = -f(a)\n{} ${QUOTED}; ${LOAD}`],
    [START, 'the body of a method named by a text, behind a field with a value', 'missed', `class A { a = 1\n'm'() {} class() ${BODY} }`],
    [VALUE, 'a text that spells typeof', 'followed', DIVIDED("'typeof'")],
    [VALUE, 'a text that spells if, called', 'followed', DIVIDED("'if'(a)")],
    [VALUE, 'what is waited for in brackets', 'followed', `async function f() { ${DIVIDED('await (a)')} }`],
    [START, 'continue', 'missed', `for (const x of [1]) { continue\n${QUOTED}; ${LOAD} }`],
    [START, 'return at a line end', 'followed', `function f() { return\n${BODY} }`],
    [START, 'a block on the line behind return, before a pattern', 'missed', `(() => { return\n{} ${QUOTED}; })(); ${LOAD}`],
    [START, 'the same behind yield', 'missed', `function* g() { yield\n{} ${QUOTED}; ${LOAD} }`],
    [START, 'a label in a block', 'followed', `{ x: ${BODY} }`],
    [START, 'an object behind the : of a condition behind a label', 'followed', `a: ${DIVIDED('b ? c : {}')}`],
    [START, 'a ? that has its : before a label', 'missed', `a ? 1 : 2; x: {} ${QUOTED}; ${LOAD}`],
    [VALUE, 'a function with a name', 'followed', DIVIDED('x = function f() {}')],
    [VALUE, 'a generator', 'followed', DIVIDED('x = function* () {}')],
    [VALUE, 'an async generator with a name', 'followed', DIVIDED('x = async function* g() {}')],
    [VALUE, 'export default class', 'missed', `export default class {}\n${QUOTED}; ${LOAD}`],
    [VALUE, 'export default function', 'missed', `export default function () {}\n${QUOTED}; ${LOAD}`],
    [VALUE, 'a word behind ... in an object', 'followed', `x = { ...typeof /'/.x }; ${LOAD}`],
    [VALUE, 'a class behind ... in an object', 'missed', `x = { ...class { class() ${BODY} } }`],
    [VALUE, 'a class behind = in an object that is taken apart', 'missed', `({ b = class { class() ${BODY} } } = a)`],
    [TEXT, 'an object in a template that an arrow gives', 'followed', '() => `${{} / 2}`; ' + `${LOAD}; a / 1`],
    [TEXT, 'an object behind a load in a template of a class field', 'missed', `class A { static a = \`\${1, ${LOAD}}\${{}}\` }`],
    [TEXT, 'a class in a template that a module exports', 'followed', 'export default `${class {} / 2}`; ' + `${LOAD}; a / 1`],
    [TEXT, 'a division in a template behind break', 'followed', 'for (;;) { break\n`${a / 2}`; ' + `${LOAD}; a / 1 }`],
    [TEXT, 'a function with a template in its brackets', 'followed', DIVIDED('x = function (a = `${1}`) {}')],
    [TEXT, 'a text that spells {', 'followed', "`${'{'}`; " + LOAD],
    [TEXT, 'a text that spells }, and a quote behind it', 'followed', "`${'}' + `'`}`; " + LOAD],
    [TEXT, 'a bracket left open in it', 'missed', 'for (const x of `${/[`]/u}`) ' + `${QUOTED}; ${LOAD}`],
    [UNSURE, 'a variable named yield', 'missed', DIVIDED('var yield = 4; yield')],
    [UNSURE, 'a variable named await', 'missed', DIVIDED('var await = 4; await')],
    [VALUE, 'a pattern behind a function on the line behind a variable named async', 'missed', `x = async\nfunction f() {} /\`/.x\n${LOAD}`],
    ...['yield++', 'yield--', 'await++', 'await--', 'yield ++ /* a */'].map(raised => [UNSURE, `a division behind ${raised}`, 'missed', DIVIDED(`var yield = 4, await = 4; ${raised}`)]),
    [UNSURE, 'a block on the line behind await--', 'missed', `var await = 4; await--\n{} ${QUOTED}; ${LOAD}`],
    [UNSURE, 'a class on the line behind yield++', 'missed', `var yield = 4; yield++\nclass A {} ${QUOTED}; ${LOAD}`],
    [UNSURE, 'a pattern raised behind yield', 'followed', `function* g() { yield ++/'/.x; ${LOAD} }`],
    [UNSURE, 'a pattern behind yield', 'followed', `function* g() { yield /'/; ${LOAD} }`],
    [UNSURE, 'a block behind a variable named let', 'missed', `throw let\n{ if (a) ${QUOTED}; ${LOAD} }`],
    [UNSURE, 'a block behind a variable named await', 'missed', `var o, await\n${BODY}`],
    [UNSURE, 'the last of two names, the first with a value', 'missed', `let b = 1, z\n${QUOTED}; ${LOAD}`],
    [UNSURE, 'the same with var', 'missed', `var b = 1, z\n${QUOTED}; ${LOAD}`],
    [UNSURE, 'a variable named let, and a division on the line behind', 'followed', `if (a) let\nb\n/ 2; ${LOAD}; a / 1`],
    [OPERAND, 'of behind a variable named using', 'followed', `for (using of /'/) { ${LOAD} }`],
    [OPERAND, 'of behind a variable named await', 'followed', `for (var await of /'/) { ${LOAD} }`],
    [OPERAND, 'of behind a variable named yield', 'followed', `for (var yield of /'/) { ${LOAD} }`],
    ...["import 'x'", "import b from 'x'", "import { b } from 'x'", "export { b } from 'x'", "export * as b from 'x'", "export * from 'x'"].map(before => [UNSURE, `${before} with no ;`, 'missed', `${before}\n${QUOTED}; ${LOAD}`]),
  ]) {
    await t.test(`${place} | ${input} (main: ${main})`, () => {
      assert.deepEqual(loadsAsWritten(source), ['./t.cjs'], 'Node takes it, and the load is one');
      if (place === UNSURE) assert.equal(tokenize(source).at(-1).type, 'unsure', 'the reader itself says so');
      else assert.equal(seen(source), 'followed');
    });
  }
  // The harmless twins: what cannot be read both ways, and a function named require.
  for (const source of ['class A { a = async function require(x) { return x; } }', 'class A { a = class extends class {} { require(x) { return x; } } }', "import x from 'x'; /'/.test('')", 'let b = 1, z; b\n/ 2 / 1', 'let b = 1\na, b / 2 / 1', 'f(); a, b\n/ 2 / 1', "a = 'x' / 2 / 1", "typeof 'x' / 2 / 1", 'x = typeof\n{ b: 1 }', 'let {\nb } = a', 'async function f() { await { b: 1 }; }', 'let b = 1\na, 2\n/ 3 / 1', 'let b = 1\na\n/ 2 / 1', `let z\n${QUOTED}`, 'for (const x of a) f(x)', 'function* g() { yield 1; }', 'async function f() { await a; }',
    "1\n'x'\n/ 2 / 1", 'var aw\\u0061it = 4; aw\\u0061it / 2 / 1', 'let a = 1; b, c\n/ 2 / 1', 'let a = 1\n--a', 'a++\n{}', 'function* g() { yield ++{}.x }']) {
    assert.deepEqual(loadsAsWritten(source), [], source);
    assert.equal(seen(source), 'missed', source);
  }
});

// Every word that the reader knows, and every word that is one only in places, as a name in each place where it can stand.
test('each word of the language is only a name as a member, a field, a label, an exported name or a class', t => {
  const seen = walkOver(t, 'each-word');
  const words = ['typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'default', 'await', 'extends', 'return', 'yield', 'do', 'else', 'break', 'continue', 'debugger', 'class', 'function', 'if', 'while', 'for', 'with', 'let', 'var', 'const', 'get', 'set', 'static', 'async', 'as', 'from', 'import', 'export'];
  // Read as the body of a class or as an object, its `x:` is no label, and the pattern behind the block a division.
  const BODY = `{ x: {} /'/.x; ${LOAD}\n{} }`;
  const places = [
    w => `for (; a.${w} / 2 ;) ${LOAD}; a / 1`, w => `for (;; { ${w}: 1 }.${w} / 2) { ${LOAD}; break }`, w => `for (; { ${w}() {} } / 2 ;) { ${LOAD}; a / 1 }`,
    w => `class A { ${w}\nm() ${BODY} }`, w => `class A { ${w} = 1\n${w}2 = 1; m() ${BODY} }`, w => `class A { a = 1\n${w}() ${BODY} }`, w => `class A { static ${w} = /'/; b = ${LOAD} }`, w => `class A { a = this.${w}\n${w}\nm() ${BODY} }`, w => `class A { a = class { ${w}\nm() ${BODY} } }`,
    w => `class A { #${w}\nm() ${BODY} }`, w => `class A { a = async function ${w}() {} / 2; b = ${LOAD}; c = 1 / 1 }`, w => `class A { a = class ${w} extends class {} { m() ${BODY} } }`,
    w => `export * as ${w} from 'x'; ${BODY}`, w => `export { a as ${w} } from 'x'; if (a) { throw /'/; ${LOAD} }`, w => `import { ${w} as b } from 'x'; ${BODY}`, w => `import b from 'x' with { ${w}: 'json' }; ${BODY}`, w => `const { ${w}: c, b: { d = /'/ } } = a; ${BODY}`,
    w => `class ${w} {}\n{ throw /'/; ${LOAD} }`, w => `class ${w} {}\nif (a) ${BODY}`, w => `class A extends ${w} { m() ${BODY} }`, w => `${w}: ${BODY}`, w => `var ${w} = 4; ${DIVIDED(w)}`, w => `x = { ${w}: 1, a() ${BODY} }`, w => `x = { a: 1, ${w}() ${BODY} }`,
  ];
  let tried = 0;
  const lost = [];
  for (const source of places.flatMap(place => words.map(place))) {
    if (loadsAsWritten(source)?.length !== 1) continue;
    tried += 1;
    if (seen(source) !== 'followed') lost.push(source);
  }
  judge.told(t);
  t.diagnostic(`each word in each place: ${tried} tried, ${lost.length} only flagged`);
  // These two can be read both ways, and are flagged.
  assert.deepEqual(lost, ['await', 'yield'].map(w => `var ${w} = 4; ${DIVIDED(w)}`));
  assert.ok(tried > 600, `only ${tried} are JavaScript`);
});

// What the random makers are asked for: [maker, seed, whether as a module, how many programs].
const { blindMaker, maker } = randomPrograms;
const RANDOM = [[maker, 1, false, 1500], [maker, 2, true, 1200], [blindMaker, 3, false, 6000]];
// Each program of `made` that is JavaScript and holds a load: its text, and what a real parser says of it.
function* programsOf([make, seed, module, made]) {
  const from = make(seed);
  for (let n = 0; n < made; n += 1) {
    const text = from.program({ module });
    const real = text.length < 1500 ? judge.of(text, module) : null;
    if (real?.loads.length > 0) yield { text, real };
  }
}
const anyTarget = t => {
  const root = tempRoot(t, 'random');
  for (let n = 0; n < 200; n += 1) write(root, `repo/scripts/t${n}.cjs`, '');
  return new TreeReader(root);
};
// The loads of `real` that the walk neither finds nor flags anything beside.
const lostIn = (reader, text, real, tokens) => {
  const { loads, unresolved } = edgesOf(reader, 'repo/scripts/a.cjs', text, tokens);
  return unresolved.length > 0 ? [] : real.loads.filter(name => !loads.includes(path.posix.join('repo/scripts', name)));
};
const shortest = list => list.sort((a, b) => a.text.length - b.text.length).slice(0, 5);

// Random programs from fixed seeds: each load is found, and each pattern is read as one, unless the reader says it cannot be sure. What
// only the net under the reader flags counts as lost here.
test('no load in a random program is lost without a word, and a slash is read as a real parser reads it', t => {
  const reader = anyTarget(t);
  for (const asked of RANDOM) {
    const wrong = [];
    const count = { programs: 0, loads: 0, flagged: 0 };
    for (const { text, real } of programsOf(asked)) {
      count.programs += 1;
      count.loads += real.loads.length;
      const tokens = tokenize(text);
      const { loads } = edgesOf(reader, 'repo/scripts/a.cjs', text, tokens);
      const lost = real.loads.filter(name => !loads.includes(path.posix.join('repo/scripts', name)));
      const patterns = tokens.filter(token => token.type === 'regex').map(token => token.at);
      const unsure = tokens.at(-1).type === 'unsure';
      if (unsure) count.flagged += 1;
      if (!unsure && (lost.length > 0 || String(patterns) !== String(real.patterns))) wrong.push({ text, lost, patterns, real: real.patterns });
    }
    t.diagnostic(`random programs (${asked[0].name} ${asked[1]}): ${count.programs}, with ${count.loads} loads; ${count.flagged} flagged; ${wrong.length} wrong`);
    assert.deepEqual(shortest(wrong), []);
    assert.ok(count.programs > 150 && count.flagged * 8 < count.programs, JSON.stringify(count));
  }
  judge.told(t);
});

// The net under the reader (Shadow in repo/scripts/toolkit-js-tokens.cjs, hiddenLoad in the walk) must hold whatever misleads the
// reader, the next mistake too, so here the reader is made to err: a slash it had to judge is read the other way, one at a time and
// then all, and every block as the body of a class. The reader itself is compiled from its file with those two answers changed.
const misreading = () => {
  let source = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-js-tokens.cjs'), 'utf8');
  for (const [answer, wrong] of [
    ['const how = places.slash(line);', 'const how = places.judges() ? misread.slash(places.slash(line)) : places.slash(line);'],
    ["this.#tokens[k].role = declared ? 'pattern' : kind;", "this.#tokens[k].role = declared ? 'pattern' : misread.brace(kind);"],
  ]) {
    assert.equal(source.split(answer).length, 2, `the reader still holds: ${answer}`);
    source = source.replace(answer, () => wrong);
  }
  let seen = 0;
  let turned = null;
  const misread = {
    slash: how => { seen += 1; return turned !== 'all' && turned !== seen ? how : how === 'divides' ? 'opens' : 'divides'; },
    brace: kind => (turned === 'all' && kind === 'block' ? 'class' : kind),
  };
  const module = { exports: {} };
  new Function('module', 'misread', source)(module, misread);
  const read = (text, turn) => { [seen, turned] = [0, turn]; return module.exports.tokenize(text); };
  // Each way to misread `text`, as its tokens.
  return function* (text) {
    read(text, null);
    const slashes = Math.min(seen, 6);
    for (let turn = 1; turn <= slashes; turn += 1) yield read(text, turn);
    if (slashes > 0) yield read(text, 'all');
  };
};
// The break list of the net: what it takes for a load, where it looks, and what it must leave quiet, as ordinary code holds it.
test('break list of the net: what looks like a load is flagged within reach of a slash, and prose is not', t => {
  const reader = anyTarget(t);
  const flagged = source => edgesOf(reader, 'repo/scripts/a.cjs', source).unresolved.filter(why => why.startsWith('a slash that can divide or open a pattern (line '));
  const CHILD = "const cp = require('node:child_process'); const { fork: start } = cp;\n";
  const words = [
    ...['require', '_load', 'fork', 'Worker', 'execPath', 'argv0', 'execArgv', 'NODE_OPTIONS', 'node_options', 'start', 'cp'].flatMap(word => [word, `${word}.call(`, `a in ${word}(`, `b\n${word}(`, `[${word}, b]`, `const b = ${word}\nb(`, `{ '${word}': b }`, `a['${word}'](`]),
    ...['import', 'createRequire', 'spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'].flatMap(word => [`${word}(`, `${word} (`, `${word}\n(`, `${word}?.(`, `${word}/* a */(`, `${word} // a\n// b\n(`, `await ${word}(`, `b\n${word}(`, `${word} . apply(`]),
    'execPath.trim()', 'execPath . trim()', 'execPath in b', 'fork as b', 'Worker instanceof b', "'node'", '/bin/node`', '/node.exe\'',
    "import 'x'", "from 'x'", "import b from './x'", "b as c } from './x'", "from // a\n// b\n './x'", "from/* a */'#x'", "import/**/'@a/b'", 'from "%2e/x"', "from '%2e/x'", 'from // import\n// c\n(d)',
  ];
  const quiet = ['import what is needed', 'taken from there', 'execute', '-exec {} +', 'spawn a child', 'requirement', 'prerequire', '$require', 'a node here', 'started', 'export this', 'import', 'import{a}from', 'import.meta',
    // Prose, as the comments and texts of ordinary code hold it.
    '(`from` null, or a folder', 'a folder brought from', 'From")', 'ran from \'\' to', "from 'one place to another'", 'a fork in the road', 'it can require, then', 'needs require.', 'what the fork, once', 'a Worker thread', 'execPath. The', 'require.resolve(a)', 'the exec (a call)', 'spawn, then', 'exec: a', 'createRequire, once', 'import them'];
  // In a template, whose lines are lines, or in a text where the word holds a backtick.
  for (const word of words) assert.equal(flagged(`${CHILD}x = a / 2 + ` + (word.includes('`') ? JSON.stringify(`/ ${word}`) : `\`/ ${word}\``)).length, 1, `flagged: ${word}`);
  for (const word of quiet) assert.deepEqual(flagged(`${CHILD}x = a / 2 // / ${word}\nb = 1`), [], `quiet: ${word}`);
  const OPEN = 'x = a / `/\n${b}`';
  for (const [where, source, flags] of [
    ['a comment on its line', 'a / 2 // require', 1], ['a block comment on its line', 'a / 2 /* / require */', 1], ['a pattern on its line', 'a / 2 + /require/.x', 1], ['a template on its line', 'a / 2 + `/ require`', 1], ['behind a )', '(a) / 2 + "/ require"', 1], ['behind a }', '({}) ? {} / 2 + "/ require" : 1', 1],
    ['behind a ++', 'a++ / 2 + "/ require"', 1], ['behind a text', "'a' / 2 + \"/ require\"", 1], ['in a ${...}', '`${a / 2}/ require`', 1],
    ['a later line, behind a line that can end in a template: a template', `${OPEN}\ny = \` require\``, 1], ['the same: right behind a quote, where no code goes on', `${OPEN}\ny = \`require\``, 0], ['the same: a text with a backtick', `${OPEN}\ny = "\` require"`, 1], ['the same: a text with ${', `${OPEN}\ny = "\${ require"`, 1],
    ['a later line, behind one that can end in a comment: the end of one', 'x = a / 2 + "/ /* "\n// b */ require', 1],
    ['a later line, where the line of the slash stands behind a template and not in it', '`${b}`\nx = a / 2 + "/"\ny = "` require"', 0],
    ['the next line, behind a text over a Unicode line end', "x = a / 2 + '/\u2028'\n+ `require`", 0],
    ['the next line, where every reading of the line ends the same', 'x = a / 2 + "/"\ny = "require"', 0], ['a later line: a text with no backtick', `${OPEN}\ny = "require"`, 0], ['a text before the slash', 'x = "require" + a / 2 + "/"', 0],
    ['behind a ]', 'x = [1] / 2 + "/ require"', 0], ['behind a template', 'x = `)` / 2 + "/ require"', 0], ['what runs in a ${...}, which is read as such', 'x = a / 2 + `/ ${require}`', 0], ['a name in quotes behind from', 'x = a / 2 + `/ from "${b}"`', 0], ['behind a number', 'x = 4 / 2 + "/ require"', 0], ['a slash that no other one follows', 'x = a / 2 + "require"', 0], ['a pattern behind a sign', 'x = /require/', 0],
  ]) assert.equal(flagged(source).length, flags, where);
  // A reason names the line and the word, so its reader finds the place.
  const why = word => [`a slash that can divide or open a pattern (line 2) can hide a load (line 3: ${word}): reword that place, or give the slash a line with no text, comment or backtick behind it`];
  const prose = 'a\nx = b / 2 + `/${a}`;\n// `(fork, once)\n';
  assert.deepEqual(flagged(`${CHILD.trim()} ${prose}`), why('fork'));
  // Both ways out that it names.
  assert.deepEqual(flagged(CHILD + prose.replace('(fork, once)', 'a fork, once')), []);
  assert.deepEqual(flagged(CHILD + prose.replace(' + ', '\n + ')), []);
});
test('a load behind a slash that is misread is still found or flagged, whatever misled the reader', t => {
  const reader = anyTarget(t);
  const misread = misreading();
  const Q = "/'/";
  const L = "require('./t0.cjs')";
  // The forms that reviews found while the reader took each for something else, with what it took wrongly put right since.
  const FORMS = [
    `for (;; { a } / 2) { ${L}; a / 1; break }`, `for (; function () {} / 2; ) { ${L}; a / 1; break }`, `for (;; class {} / 2) { ${L}; a / 1; break }`,
    `class A { static a = async function () {} / 2; static b = ${L}; static c = 1 / 1 }`, `class A { static a = class extends ${Q}.constructor {}; static b = ${L} }`,
    `const { class: c, b: { d = ${Q} } } = a; ${L}`, `class await { static a = ${Q}; static b = ${L} }`,
    `class Row {\n  static done = () => {}\n  static class = 'row'\n  static read(s) { return ${Q}.test(s) ? null : ${L}; }\n}`,
    `async function f() { (class of {}, await ${Q}.x, ${L}); }`, `async function f() { for (await using of of ${Q}.exec(a)) { ${L} } }`,
    `var yield = 4; yield++ / 2; ${L}; 1 / 1`, `var await = 4; await-- / 2; ${L}; 1 / 1`,
    `x = a / \`'\${b}\`; ${L}`, `x = a / \`/\n${'$'}{b}\`; ${L}`, `a / 2 /* ' */; ${L}; '/'`,
    // One for each part of the net: what a misread line can leave open, and where the next lines pick it up.
    `{} /'/.x + // ' ]\n/'/.test(''); ${L}`, `\`${'$'}{a / 2} /\n'${'$'}{${L}}'\``, `a / '/\\\n'; ${L}`, `a / '/\\\r\n'; ${L}`, `a / '/\\\n \\\n'; ${L}`, `a / \`/\n'\`; ${L}`, `a / \`/\n'${'$'}{${L}}'\``,
    `a / 2 /* /\n' */; ${L}`, `a / \`/\`; ${L}; '${'$'}{b}'`, `a / 2 + '/\u2028'; ${L}`, `debugger\n/'/ /*\n*// a; ${L}`, `const { a: { b /**/ = ([a / a]) } }/*\n*/ = function () { /'/; ${L} }`,
    `({} / a)\`/\n/'/\n\`; ${L}`, `{ (\`${'$'}{{} / a}\`//\n) }${L}`, `x = a / 2 + "/"\nb = \`${'$'}{${L}}\``,
  ];
  const count = { programs: 0, readings: 0, hidden: 0 };
  const lost = [];
  const ask = (text, real) => {
    count.programs += 1;
    for (const tokens of misread(text)) {
      count.readings += 1;
      const missed = lostIn(reader, text, real, tokens);
      if (missed.length > 0) lost.push({ text, missed });
      tokens.shadowed = [];
      if (lostIn(reader, text, real, tokens).length > 0) count.hidden += 1;
    }
  };
  for (const text of FORMS) { const real = judge.of(text, false); assert.deepEqual(real?.loads, ['./t0.cjs'], text); ask(text, real); }
  assert.ok(count.hidden >= FORMS.length / 2, `only ${count.hidden} of the forms need the net`);
  for (const [make, seed, module, made] of RANDOM) for (const { text, real } of programsOf([make, seed + 10, module, made / 5])) ask(text, real);
  judge.told(t);
  t.diagnostic(`misread on purpose: ${count.programs} programs, ${count.readings} readings; ${count.hidden} hide a load from a reader with no net; ${lost.length} lost`);
  assert.deepEqual(shortest(lost), []);
});

test('a long line of slashes that open no pattern is read in linear time', () => {
  for (const [name, unit] of [['open lists', '=/[ '], ['slashes behind backslashes', '\\/'], ['divisions', '= / 2\n'], ['raised values', 'n++/2;'], ['blocks behind return', "return{require('x'){}};"],
    ['names behind let', 'let a,b,c/2,d/2;'], ['one long let', 'a,'], ['escapes', '\\u0061'], ['HTML-like comments', '<!--\n'], ['closing ones', '\n-->'], ['brackets that close none', '(}'], ['classes with no body', 'class '], ['conditions', 'if(a)/2/;{}/2/;'], ['variables named of', 'of/2;'], ['questions', '?.5:'],
    ['letters outside ASCII', 'é'], ['the same with escapes between', 'é\\u0061'], ['letters of two code units', '𠮷'], ['zeros', '0'], ['digits', '1'], ['numbers', '1..in/2;'], ['numbers with a mark between', '1_'], ['dots', '.5']]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `=/${unit.repeat(20000)}`, { maxPasses: 400 });
    assert.ok(read.ok, `${name}: ${read.message}`);
  }
  // The net asks what stands behind each word within reach of a slash, over comments too: each stretch and each comment is read once.
  for (const [name, unit, last] of [['words in one line comment', ' from //', ''], ['words in lines of comments', '` from\n// ', ''], ['words in block comments', 'from /*', ''], ['texts before a word', '\na / 2 + "/ ";', `${' '.repeat(400000)}// from`]]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `x = a / 2 + \`/\`;\n// \`${unit.repeat(20000)}\n${last}`, { maxPasses: 100 });
    assert.ok(read.ok, `${name}: ${read.message}`);
  }
  // A long line of names before a brace that holds many calls: what the brace opens is asked of each call.
  for (const [name, unit] of [['private names', '#a '], ['a chain of private names', '.#a'], ['a chain of plain names', '.aa'], ['words that open a class', 'class ']]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `class A extends a${unit.repeat(200000 / unit.length)}{${'require(x){}'.repeat(8000)}}`, { maxPasses: 400 });
    assert.ok(read.ok, `${name} before a brace: ${read.message}`);
  }
  // Lines that start with `-->` behind one long line: whether each is first on its line is asked of the last token.
  for (const [name, long] of [['a comment', `/*${'x'.repeat(100000)}*/`], ['a text', `'${'x'.repeat(100000)}'`], ['blanks', `a${' '.repeat(100000)}`]]) {
    const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `a${long}${'\n-->'.repeat(8000)}`, { maxPasses: 400 });
    assert.ok(read.ok, `lines behind ${name}: ${read.message}`);
  }
  // Templates in templates, as deep as the walk follows them, with a value raised behind each.
  const depth = 1500;
  const wide = ' '.repeat(130);
  const read = hostile.pace(text => edgesOf(new TreeReader(ROOT), 'repo/scripts/a.cjs', text), `${`\`\${${wide}`.repeat(depth)}n${`}\`++/2${wide}`.repeat(depth)}`, { maxPasses: 10 });
  assert.ok(read.ok, `templates in templates: ${read.message}`);
});
