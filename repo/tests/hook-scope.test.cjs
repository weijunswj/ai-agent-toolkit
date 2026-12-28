'use strict';

// The hook scope check keeps Toolkit's hooks harness-specific (hook design playbook, "Harness-specific
// by default"). These tests run it on the real repository, on throwaway copies of the real hook files
// with one thing broken at a time, and on small fixtures for each rule.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');
const { SCOPE, check, inventory, ownerGraph, readScope } = require('../scripts/check-hook-scope.cjs');
const { GraphError, TreeReader, dataPathsOf, edgesOf, graph } = require('../scripts/toolkit-hook-graph.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'check-hook-scope.cjs');
const CLAUDE_HOOKS = '.claude-plugin/hooks/hooks.json';
const CODEX_HOOKS = '.codex-plugin/hooks/hooks.json';
const realScope = () => JSON.parse(fs.readFileSync(path.join(ROOT, ...SCOPE.split('/')), 'utf8'));
const write = (root, rel, text) => {
  const target = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
};
const tempRoot = (t, name) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `hook-scope-${name}-`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

// A throwaway copy of the real hooks.json files, the scope file, every script the hooks load or start (the owner-merge
// graph, which holds every harness graph) and the data files they read: hundreds of files, so it is made once for this file.
// A test changes it only through `write` and `append`, which note what a file held, and when the test ends each changed file
// is put back and each new one is gone. So a test gets the copy as the real files are, whichever ran before it.
class RealCopy {
  static #root = null;
  #before = new Map();
  constructor(t) {
    this.scope = realScope();
    this.tracked = Object.values(this.scope.hook_files).flat();
    RealCopy.#root ??= RealCopy.#make(this.scope, this.tracked);
    this.root = RealCopy.#root;
    t.after(() => this.#putBack());
  }
  static #make(scope, tracked) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-scope-real-'));
    process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
    const files = new Set([SCOPE, ...tracked]);
    for (const [rel, node] of ownerGraph(ROOT, scope)) for (const file of [rel, ...(node.data || [])]) files.add(file);
    for (const item of [...scope.dynamic_requires, ...scope.dynamic_spawns]) for (const rel of item.loads) files.add(rel);
    for (const item of scope.data_reads) files.add(item.file);
    for (const rel of files) write(root, rel, fs.readFileSync(path.join(ROOT, ...rel.split('/'))));
    return root;
  }
  #file(rel) { return path.join(this.root, ...rel.split('/')); }
  #putBack() {
    for (const [rel, bytes] of this.#before) { if (bytes) fs.writeFileSync(this.#file(rel), bytes); else fs.rmSync(this.#file(rel)); }
  }
  read(rel) { return fs.readFileSync(this.#file(rel), 'utf8'); }
  write(rel, text) {
    if (!this.#before.has(rel)) this.#before.set(rel, fs.existsSync(this.#file(rel)) ? fs.readFileSync(this.#file(rel)) : null);
    write(this.root, rel, text);
  }
  append(rel, text) { this.write(rel, this.read(rel) + text); }
  // The check over the copy, with `scope` as its scope file.
  run(scope = this.scope) {
    this.write(SCOPE, `${JSON.stringify(scope, null, 2)}\n`);
    return check(this.root, { trackedFiles: this.tracked });
  }
}

// A small fixture: one hooks.json per harness, the scripts they run and a scope file.
const hookFile = commands => ({ hooks: Object.fromEntries(Object.entries(commands).map(([event, scripts]) => [event, [{ hooks: scripts.map(script => ({ type: 'command', command: `node "\${PLUGIN_ROOT}/${script}"` })) }]])) });
function fixture(t, { claude = {}, codex = {}, files = {}, scope = {} }) {
  const root = tempRoot(t, 'fixture');
  write(root, CLAUDE_HOOKS, JSON.stringify(hookFile(claude)));
  write(root, CODEX_HOOKS, JSON.stringify(hookFile(codex)));
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  const base = {
    schema: 'toolkit-hook-scope/v1',
    hook_files: { claude: [CLAUDE_HOOKS], codex: [CODEX_HOOKS] },
    vocabulary: realScope().vocabulary,
    hard_rules: [{ id: 'merge-hold', rule: 'No merge without the owner.' }],
    hooks: [], modules: [], boundaries: [], dynamic_requires: [], known_open: [],
  };
  write(root, SCOPE, JSON.stringify({ ...base, ...scope }));
  return (options = {}) => check(root, { trackedFiles: [CLAUDE_HOOKS, CODEX_HOOKS], ...options });
}
const row = (harness, script, events, rules = ['merge-hold']) => ({ harness, script, rules, events: Object.fromEntries(events.map(event => [event, 'Before the call runs, the moment that matters.'])) });
const ENTRY = (lib = './lib.cjs') => `'use strict';\nrequire(${JSON.stringify(lib)});\n`;
const has = (result, pattern) => assert.ok(result.errors.some(error => pattern.test(error)), `expected ${pattern}, got:\n${result.errors.join('\n')}`);

test('the repository passes with its known_open list, and the CLI says clear', () => {
  const result = check(ROOT, { baseScope: realScope() });
  assert.deepEqual(result.errors, []);
  assert.ok(realScope().known_open.length > 0, 'the list starts with the open items');
  const cli = spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DIFF_BASE: 'HEAD' } });
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /^HOOK SCOPE: clear \(base [0-9a-f]{12}\)$/m);
});

test('a hooks.json command with no scope row fails, in the real hook files and in a fixture', t => {
  const copy = new RealCopy(t);
  const hooks = JSON.parse(copy.read(CLAUDE_HOOKS));
  hooks.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-new-check.cjs"' }] });
  copy.write(CLAUDE_HOOKS, JSON.stringify(hooks));
  copy.write('repo/scripts/toolkit-new-check.cjs', "'use strict';\n");
  has(copy.run(), /runs repo\/scripts\/toolkit-new-check\.cjs on PreToolUse, but .* has no claude row for it/);

  const run = fixture(t, { claude: { PreToolUse: ['repo/scripts/a.cjs'] }, files: { 'repo/scripts/a.cjs': "'use strict';\n" } });
  has(run(), /has no claude row for it/);
});

test('a command that is not a node script in the repository fails', t => {
  const root = tempRoot(t, 'shell');
  write(root, CLAUDE_HOOKS, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash ~/stop.sh' }] }] } }));
  write(root, CODEX_HOOKS, JSON.stringify({ hooks: {} }));
  write(root, SCOPE, JSON.stringify({ schema: 'toolkit-hook-scope/v1', hook_files: { claude: [CLAUDE_HOOKS], codex: [CODEX_HOOKS] }, vocabulary: realScope().vocabulary, hard_rules: [], hooks: [], modules: [], known_open: [] }));
  has(check(root, { trackedFiles: [CLAUDE_HOOKS, CODEX_HOOKS] }), /"bash ~\/stop\.sh" is not a node script in the repository/);
});

test('a second command chained after the script, or a path that leaves its folder, is not a node script in the repository', t => {
  const copy = new RealCopy(t);
  const rel = copy.scope.hook_files.claude[0];
  const hooks = JSON.parse(copy.read(rel));
  const stop = hooks.hooks.Stop[0].hooks.find(hook => hook.command.includes('toolkit-owed-check-hook.cjs'));
  stop.command += ' && node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-codex-helper-hook.cjs"';
  copy.write(rel, JSON.stringify(hooks));
  has(copy.run(), /toolkit-owed-check-hook\.cjs" && node .* is not a node script in the repository/);

  const tails = [' && node x.cjs', '; node x.cjs', ' | node x.cjs', ' $(node x.cjs)', ' `node x.cjs`', ' --flag=$(id)', ' > out.txt', '; exit 0', '; exit 0 # words\nnode x.cjs', '; exit 0 & # words', '; exit 0 # words `id`', '; exit 1 # words'];
  for (const tail of tails) {
    const root = tempRoot(t, 'chain');
    write(root, CLAUDE_HOOKS, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node "\${PLUGIN_ROOT}/repo/scripts/a.cjs"${tail}` }] }] } }));
    write(root, CODEX_HOOKS, JSON.stringify({ hooks: {} }));
    write(root, 'repo/scripts/a.cjs', "'use strict';\n");
    write(root, SCOPE, JSON.stringify({ schema: 'toolkit-hook-scope/v1', hook_files: { claude: [CLAUDE_HOOKS], codex: [CODEX_HOOKS] }, vocabulary: realScope().vocabulary, hard_rules: [{ id: 'merge-hold', rule: 'x' }], hooks: [row('claude', 'repo/scripts/a.cjs', ['Stop'])], modules: [], known_open: [] }));
    has(check(root, { trackedFiles: [CLAUDE_HOOKS, CODEX_HOOKS], baseScope: null }), /is not a node script in the repository/);
  }
  const files = { 'repo/scripts/a.cjs': "'use strict';\n" };
  const run = fixture(t, { claude: { Stop: ['repo/scripts/./a.cjs'] }, files, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['Stop'])] } });
  assert.deepEqual(run({ baseScope: null }).errors, [], 'a ./ in the path names the same script');
  const timed = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/a.cjs"; exit 0 # Ran out of time: run it again.' }] }] } });
  assert.deepEqual(fixture(t, { files: { ...files, [CLAUDE_HOOKS]: timed }, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['Stop'])] } })({ baseScope: null }).errors, [], 'exit 0 and words run nothing more');
  has(fixture(t, { claude: { Stop: ['repo/../../outside.cjs'] }, files })(), /is not a node script in the repository/);
});

test('a scope row for a hook no hooks.json runs any more fails until the row goes', t => {
  // The shape of removing a hook: its hooks.json entries go, its row stays. Shown on a real hook that
  // only Claude Code runs.
  const copy = new RealCopy(t);
  const script = 'repo/scripts/toolkit-github-footer-hook.cjs';
  assert.ok(copy.scope.hooks.some(item => item.script === script), `${script} has a row`);
  for (const rel of copy.scope.hook_files.claude) {
    const hooks = JSON.parse(copy.read(rel));
    for (const [event, groups] of Object.entries(hooks.hooks)) hooks.hooks[event] = groups.filter(group => !group.hooks.some(hook => hook.command.includes(script)));
    copy.write(rel, JSON.stringify(hooks));
  }
  const result = copy.run();
  assert.ok(result.errors.includes(`hook row claude ${script} names a script no claude hooks.json runs: remove the row`), result.errors.join('\n'));
  const scope = { ...copy.scope, hooks: copy.scope.hooks.filter(item => item.script !== script) };
  assert.deepEqual(copy.run(scope).errors, []);
});

test('an entry on an event its row does not list, or a listed event with no why_event line, fails', t => {
  const files = { 'repo/scripts/a.cjs': "'use strict';\n" };
  has(fixture(t, { claude: { PreToolUse: ['repo/scripts/a.cjs'], Stop: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['PreToolUse'])] } })(), /on Stop, an event its claude row does not list and justify/);
  const empty = row('claude', 'repo/scripts/a.cjs', ['PreToolUse']);
  empty.events.PreToolUse = ' ';
  has(fixture(t, { claude: { PreToolUse: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [empty] } })(), /lists PreToolUse with no why_event line/);
  has(fixture(t, { claude: { PreToolUse: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['PreToolUse', 'Stop'])] } })(), /lists Stop, but no claude hooks.json runs it there/);
});

test('a row naming a hard rule off the closed list, or harness-only with no reason, fails', t => {
  const files = { 'repo/scripts/a.cjs': "'use strict';\n" };
  has(fixture(t, { claude: { Stop: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['Stop'], ['made-up'])] } })(), /names hard rule made-up, which is not on the closed list/);
  has(fixture(t, { claude: { Stop: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [row('claude', 'repo/scripts/a.cjs', ['Stop'], 'harness-only')] } })(), /is harness-only, so it needs a reason/);
  const ok = fixture(t, { claude: { Stop: ['repo/scripts/a.cjs'] }, files, scope: { hooks: [{ ...row('claude', 'repo/scripts/a.cjs', ['Stop'], 'harness-only'), reason: 'A records job, not a hard rule.' }] } });
  assert.deepEqual(ok({ baseScope: null }).errors, []);
});

test('a script in two harnesses\' hooks.json files fails, in the real hook files and in a fixture', t => {
  const copy = new RealCopy(t);
  const scope = copy.scope;
  scope.known_open = scope.known_open.filter(item => item.id !== 'two-harnesses:repo/scripts/toolkit-programme-checkpoint-hook.cjs');
  has(copy.run(scope), /toolkit-programme-checkpoint-hook\.cjs runs from the claude and codex hooks\.json files/);

  const files = { 'repo/scripts/a.cjs': "'use strict';\n" };
  const rows = [row('claude', 'repo/scripts/a.cjs', ['Stop']), row('codex', 'repo/scripts/a.cjs', ['Stop'])];
  has(fixture(t, { claude: { Stop: ['repo/scripts/a.cjs'] }, codex: { Stop: ['repo/scripts/a.cjs'] }, files, scope: { hooks: rows } })(), /runs from the claude and codex hooks\.json files/);
});

test('one harness\'s hook script loaded by another harness\'s entry fails', t => {
  const files = { 'repo/scripts/claude-entry.cjs': "'use strict';\n", 'repo/scripts/codex-entry.cjs': ENTRY('./claude-entry.cjs') };
  const rows = [row('claude', 'repo/scripts/claude-entry.cjs', ['Stop']), row('codex', 'repo/scripts/codex-entry.cjs', ['Stop'])];
  has(fixture(t, { claude: { Stop: ['repo/scripts/claude-entry.cjs'] }, codex: { Stop: ['repo/scripts/codex-entry.cjs'] }, files, scope: { hooks: rows } })(), /claude-entry\.cjs is a claude hook entry that the codex entries also load/);
});

// Two entries, one per harness, sharing lib.cjs.
function sharedLib(t, lib, moduleRow = { path: 'repo/scripts/lib.cjs', kind: 'library', reason: 'A neutral reader.' }, extra = {}) {
  return fixture(t, {
    claude: { PreToolUse: ['repo/scripts/c.cjs'] }, codex: { PreToolUse: ['repo/scripts/x.cjs'] },
    files: { 'repo/scripts/c.cjs': ENTRY(), 'repo/scripts/x.cjs': "'use strict';\nconst path = require('node:path');\nrequire(path.join(__dirname, 'lib.cjs'));\n", 'repo/scripts/lib.cjs': lib },
    scope: { hooks: [row('claude', 'repo/scripts/c.cjs', ['PreToolUse']), row('codex', 'repo/scripts/x.cjs', ['PreToolUse'])], modules: moduleRow ? [moduleRow] : [], ...extra },
  });
}

test('a module both harnesses load needs a policy or library row', t => {
  has(sharedLib(t, "'use strict';\n", null)(), /repo\/scripts\/lib\.cjs is loaded by the claude and codex hooks but has no module row/);
  assert.deepEqual(sharedLib(t, "'use strict';\n")({ baseScope: null }).errors, []);
});

test('a shared module given another harness\'s tool name fails, in the real hook files and in a fixture', t => {
  const copy = new RealCopy(t);
  const rel = 'repo/scripts/toolkit-issue-closure.cjs';
  assert.ok(copy.scope.modules.some(m => m.path === rel || m.paths?.includes(rel)), `${rel} has a module row`);
  assert.deepEqual(copy.run().errors, [], 'the copy starts clean');
  copy.append(rel, "\nconst PATCH_TOOLS = new Set(['apply_patch']);\n");
  has(copy.run(), /toolkit-issue-closure\.cjs is a shared module holding harness vocabulary \(apply_patch at line \d+\)/);

  has(sharedLib(t, "'use strict';\nconst SHELLS = ['exec_command'];\n")(), /lib\.cjs is a shared module holding harness vocabulary \(exec_command at line 2\)/);
});

test('vocabulary counts tool names, environment names, output fields and harness comparisons, not comments or plain words', t => {
  const cases = [
    ["const matcher = /^(?:Bash|Monitor)$/;", /Bash at line 2, Monitor at line 2/],
    ['const remote = process.env.CLAUDE_CODE_REMOTE;', /CLAUDE_CODE_REMOTE/],
    ["const keys = ['CODEX_HOME'];", /CODEX_HOME/],
    ['const out = { hookSpecificOutput: {} };', /hookSpecificOutput/],
    ['const remote = process.env?.CLAUDE_CODE_REMOTE;', /CLAUDE_CODE_REMOTE/],
    ["if (host === 'codex') x();", /'codex'/],
    ["switch (host) { case 'claude': break; }", /'claude'/],
    ['const deadline = ({ claude: 7500, codex: 50000 })[host];', /'claude' at line 2, 'codex' at line 2/],
    ["const isClaude = ['claude'].includes(host);", /'claude'/],
    ["const CODEX = 'codex'; if (host === CODEX) x();", /'codex'/],
    ['const tools = { Bash: 1 };', /Bash/],
    ['const shell = /^Bash\\b/.test(name);', /Bash/],
    ['const reason = `${"Write"}`;', /Write/],
  ];
  for (const [line, pattern] of cases) has(sharedLib(t, `'use strict';\n${line}\n`)(), pattern);
  const clean = [
    '// The Bash tool and process.env.CLAUDE_CODE_REMOTE are named here only in a comment.',
    "/* hookSpecificOutput, 'exec_command' */",
    "const name = 'toolkit-shell-call';",
    "const task = /^(?:- Status: |<!-- Task status: )?DONE/;",
    'const CODEX_BLOCK_BEGIN = 1; module.exports = { CODEX_BLOCK_BEGIN };',
    "if (remote.host !== 'github.com') x();",
    "const ratio = a / b / c; const label = 'Bash tool';",
  ];
  for (const line of clean) assert.deepEqual(sharedLib(t, `'use strict';\n${line}\n`)({ baseScope: null }).errors, [], line);
});

test('not_vocabulary takes a plain word out with its reason, and fails once the word is gone', t => {
  const lib = "'use strict';\nconst line = 'Agent' + ' UAT owed';\n";
  const plain = { path: 'repo/scripts/lib.cjs', kind: 'library', reason: 'A neutral reader.', not_vocabulary: { Agent: "The word in 'Agent UAT owed', not a tool name." } };
  assert.deepEqual(sharedLib(t, lib, plain)({ baseScope: null }).errors, []);
  has(sharedLib(t, "'use strict';\n", plain)(), /not_vocabulary Agent is no longer found: remove it/);
  has(sharedLib(t, lib, { ...plain, not_vocabulary: { Agent: '' } })(), /not_vocabulary Agent needs a reason/);
});

test('a clean known_open item fails, in the real hook files and in a fixture', t => {
  const copy = new RealCopy(t);
  const scope = copy.scope;
  const id = 'two-harnesses:repo/scripts/toolkit-programme-checkpoint-hook.cjs';
  assert.ok(scope.known_open.some(item => item.id === id), `${id} is open`);
  // The shape S5 lands: Codex keeps the shared checkpoint file and Claude gets its own entry.
  for (const rel of scope.hook_files.claude) {
    const hooks = JSON.parse(copy.read(rel));
    for (const groups of Object.values(hooks.hooks)) for (const group of groups) for (const hook of group.hooks) hook.command = hook.command.replace('toolkit-programme-checkpoint-hook.cjs', 'toolkit-claude-checkpoint-hook.cjs');
    copy.write(rel, JSON.stringify(hooks));
  }
  copy.write('repo/scripts/toolkit-claude-checkpoint-hook.cjs', "'use strict';\n");
  for (const item of scope.hooks) if (item.harness === 'claude' && item.script.endsWith('toolkit-programme-checkpoint-hook.cjs')) item.script = 'repo/scripts/toolkit-claude-checkpoint-hook.cjs';
  const result = copy.run(scope);
  assert.ok(result.errors.includes(`known_open item ${id} is already clean: remove it from the list`), result.errors.join('\n'));

  const open = { id: 'vocabulary:repo/scripts/lib.cjs', terms: ['Bash'], owner: '#1474 S1' };
  has(sharedLib(t, "'use strict';\n", undefined, { known_open: [open] })(), /known_open item vocabulary:repo\/scripts\/lib\.cjs is already clean/);
});

test('a known_open item must list exactly the terms still found', t => {
  const open = terms => ({ known_open: [{ id: 'vocabulary:repo/scripts/lib.cjs', terms, owner: '#1474 S1' }] });
  const lib = "'use strict';\nconst SHELLS = ['Bash', 'PowerShell'];\n";
  assert.deepEqual(sharedLib(t, lib, undefined, open(['Bash', 'PowerShell']))({ baseScope: null }).errors, []);
  has(sharedLib(t, lib, undefined, open(['Bash', 'Monitor', 'PowerShell']))(), /lists Monitor, no longer found/);
  has(sharedLib(t, lib, undefined, open(['Bash']))(), /now holds PowerShell, which its known_open item does not list/);
  has(sharedLib(t, lib, undefined, { known_open: [{ id: 'vocabulary:repo/scripts/lib.cjs', terms: ['Bash', 'PowerShell'], owner: 'later' }] })(), /needs an id and an owner naming the issue/);
});

test('the known_open list only shrinks against the base', t => {
  const lib = "'use strict';\nconst SHELLS = ['Bash', 'PowerShell'];\n";
  const item = { id: 'vocabulary:repo/scripts/lib.cjs', terms: ['Bash', 'PowerShell'], owner: '#1474 S1' };
  const run = sharedLib(t, lib, undefined, { known_open: [item] });
  assert.deepEqual(run({ baseScope: { known_open: [item] } }).errors, []);
  has(run({ baseScope: { known_open: [] } }), /known_open item vocabulary:repo\/scripts\/lib\.cjs is new since the base/);
  has(run({ baseScope: { known_open: [{ ...item, terms: ['Bash'] }] } }), /gained PowerShell since the base/);
  assert.match(run({ baseScope: null }).notes.join('\n'), /no repo\/contracts\/hooks\/hook-scope\.json at the base/);
});

test('a require the check cannot follow fails closed unless declared with what it loads', t => {
  const lib = "'use strict';\nfunction load(file) { return require(file); }\nmodule.exports = load;\n";
  has(sharedLib(t, lib)(), /lib\.cjs: require\(file\).* cannot be followed, so the hook graph is unknown/);
  const declared = (count, sites = ['require(file)']) => ({ dynamic_requires: [{ file: 'repo/scripts/lib.cjs', count, sites, loads: ['repo/scripts/lib.cjs'], reason: 'Loads this same file from another checkout.' }] });
  assert.deepEqual(sharedLib(t, lib, undefined, declared(1))({ baseScope: null }).errors, []);
  has(sharedLib(t, lib, undefined, declared(2, ['require(file)', 'require(file)']))(), /declares 2 require\(s\) the check cannot follow, but it has 1/);
  // Each site is declared by the walker's own words, so a swapped site fails even when the count holds.
  has(sharedLib(t, lib, undefined, declared(1, ['require(other)']))(), /dynamic_requires repo\/scripts\/lib\.cjs declares require\(other\), but the check finds require\(file\)/);
  has(sharedLib(t, lib, undefined, declared(2, ['require(file)']))(), /dynamic_requires repo\/scripts\/lib\.cjs: count 2 is not the 1 site\(s\) it lists/);
  has(sharedLib(t, lib, undefined, { dynamic_requires: [{ file: 'repo/scripts/lib.cjs', count: 1, loads: [], reason: 'x' }] })(), /every dynamic_requires item needs file, count, sites, loads and reason/);
});

test('a node child process the check cannot follow fails closed unless declared, also through a boundary', t => {
  // The shared library starts a script it names by a variable: the merge scope check could not follow
  // it, so the CI check fails until it is declared with what it starts.
  const lib = "'use strict';\nconst { spawnSync } = require('node:child_process');\nmodule.exports = script => spawnSync(process.execPath, [script]);\n";
  has(sharedLib(t, lib)(), /lib\.cjs: spawnSync\(process\.execPath, \[script\]\) names no script the check can follow: this node child process cannot be followed/);
  const SITE = 'spawnSync(process.execPath, [script]) names no script the check can follow';
  const declared = (count, sites = [SITE]) => ({ dynamic_spawns: [{ file: 'repo/scripts/lib.cjs', count, sites, loads: ['repo/scripts/c.cjs'], reason: 'Starts the script it is given.' }] });
  assert.deepEqual(sharedLib(t, lib, undefined, declared(1))({ baseScope: null }).errors, []);
  has(sharedLib(t, lib, undefined, declared(2, [SITE, SITE]))(), /dynamic_spawns repo\/scripts\/lib\.cjs declares 2 child process\(es\) the check cannot follow, but it has 1/);
  // The same file starting another script the same way keeps the count but not the site.
  has(sharedLib(t, lib.replace('[script]', '[other]'), undefined, declared(1))(), /dynamic_spawns repo\/scripts\/lib\.cjs declares spawnSync\(process\.execPath, \[script\]\).*, but the check finds spawnSync\(process\.execPath, \[other\]\)/);
  has(sharedLib(t, lib, undefined, { dynamic_spawns: [{ file: 'repo/scripts/lib.cjs', count: 1, sites: [SITE], loads: ['repo/scripts/gone.cjs'], reason: 'x' }] })(), /dynamic_spawns repo\/scripts\/lib\.cjs loads repo\/scripts\/gone\.cjs, which is missing/);
  // A file setup starts from beside the hooks (package_entries) is walked too, since a version bump walks it.
  const entry = (...items) => sharedLib(t, "'use strict';\n", undefined, { package_entries: items });
  assert.deepEqual(entry({ file: 'repo/scripts/lib.cjs', reason: 'Setup.' })({ baseScope: null }).errors, []);
  has(entry({ file: 'repo/scripts/gone.cjs', reason: 'Setup.' })(), /repo\/scripts\/gone\.cjs/);
  has(entry({ file: 'repo/scripts/lib.cjs' })(), /every .*hook-scope\.json package_entries item needs file and reason/);
  has(sharedLib(t, "'use strict';\n", undefined, { package_entries: {} })(), /"package_entries" is a list/);
  // Inside a boundary the harness rules are not walked, but the owner-merge graph still is.
  const files = { 'repo/scripts/c.cjs': ENTRY('./updater.cjs'), 'repo/scripts/x.cjs': ENTRY('./updater.cjs'), 'repo/scripts/updater.cjs': ENTRY('./inner.cjs'), 'repo/scripts/inner.cjs': lib };
  const scope = { hooks: [row('claude', 'repo/scripts/c.cjs', ['Stop']), row('codex', 'repo/scripts/x.cjs', ['Stop'])], modules: [{ path: 'repo/scripts/updater.cjs', kind: 'library', reason: 'The updater.' }], boundaries: [{ path: 'repo/scripts/updater.cjs', reason: 'The updater serves every harness.' }] };
  has(fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] }, files, scope })(), /inner\.cjs: spawnSync\(process\.execPath.* this node child process cannot be followed/);
  // In the real hook files: an undeclared one added to a module a hook reaches fails.
  const copy = new RealCopy(t);
  assert.deepEqual(copy.run().errors, [], 'the copy starts clean');
  copy.append('repo/scripts/toolkit-gate-route.cjs', "\nfunction later(name) { return require('node:child_process').spawnSync(process.execPath, [name]); }\n");
  has(copy.run(), /toolkit-gate-route\.cjs: spawnSync\(process\.execPath, \[name\]\) names no script the check can follow/);
});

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

// Data files a module a hook reaches names from its own folder (path.join(__dirname, ...), directly or
// through a const) are listed in data_reads, exactly: the owner's merge OK covers a listed file unless
// the item says it is ordinary (it steers no hook decision), and CI fails when the list and the reads it
// can see differ either way.
test('data files a reached module names from its own folder are declared in data_reads, exactly', t => {
  const READER = [
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const STEER = path.join(__dirname, '..', 'contracts', 'steer.json');",
    "module.exports = () => fs.readFileSync(STEER, 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'docs', 'CHANGELOG.md'), 'utf8');",
    '',
  ].join('\n');
  const files = { 'repo/scripts/c.cjs': ENTRY('./reader.cjs'), 'repo/scripts/x.cjs': "'use strict';\n", 'repo/scripts/reader.cjs': READER, 'repo/contracts/steer.json': '{}\n', 'repo/docs/CHANGELOG.md': '# Changelog\n' };
  const hooks = [row('claude', 'repo/scripts/c.cjs', ['Stop']), row('codex', 'repo/scripts/x.cjs', ['Stop'])];
  const STEER = { file: 'repo/contracts/steer.json', readers: ['repo/scripts/reader.cjs'], reason: 'Steers which route the hook takes.' };
  const LOG = { file: 'repo/docs/CHANGELOG.md', readers: ['repo/scripts/reader.cjs'], ordinary: true, reason: 'Release notes the hook only shows.' };
  const run = reads => fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] }, files, scope: { hooks, ...(reads === undefined ? {} : { data_reads: reads }) } })({ baseScope: null });
  assert.deepEqual(run([STEER, LOG]).errors, [], 'both reads declared, one of them ordinary');
  has(run(undefined), /^repo\/scripts\/reader\.cjs reads repo\/contracts\/steer\.json .*declare it in data_reads/);
  has(run([STEER]), /^repo\/scripts\/reader\.cjs reads repo\/docs\/CHANGELOG\.md .*declare it in data_reads/);
  has(run([STEER, LOG, { file: 'repo/contracts/gone.json', readers: ['repo/scripts/reader.cjs'], reason: 'Steers.' }]), /^data_reads repo\/contracts\/gone\.json is missing$/);
  has(run([{ ...STEER, readers: ['repo/scripts/c.cjs'] }, LOG]), /^data_reads repo\/contracts\/steer\.json lists repo\/scripts\/c\.cjs, which the check does not see read it$/);
  has(run([{ ...STEER, readers: ['repo/scripts/c.cjs'] }, LOG]), /^repo\/scripts\/reader\.cjs reads repo\/contracts\/steer\.json, but its data_reads item does not list it$/);
  has(run([{ file: STEER.file, reason: STEER.reason }, LOG]), /^every data_reads item needs file, readers and reason/);
  has(run([STEER, { ...LOG, ordinary: 'yes' }]), /^every data_reads item needs file, readers and reason/);
  has(run([STEER, STEER, LOG]), /^data_reads repo\/contracts\/steer\.json is listed twice$/);
  has(run({}), /"data_reads" is a list/);
  // In the real hook files: the stack registry the gate route check reads is declared, and dropping it
  // fails.
  const copy = new RealCopy(t);
  const item = copy.scope.data_reads.find(entry => entry.file === 'repo/contracts/controller-kernel/stack-registry-v3.json');
  assert.ok(item && !item.ordinary && item.readers.includes('repo/scripts/toolkit-gate-route.cjs'), 'the stack registry waits for the owner');
  has(copy.run({ ...copy.scope, data_reads: copy.scope.data_reads.filter(entry => entry !== item) }), /toolkit-gate-route\.cjs reads repo\/contracts\/controller-kernel\/stack-registry-v3\.json .*declare it in data_reads/);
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

// The walk over the real hooks runs on every standing merge and in every hook pack merge row, so it
// stays near the cost of a plain scan of the same files (about 5 scans; it crept to 6.6 before file checks
// and names were read once), measured as work against those scans, so load changes nothing. A pass prints
// the scans it measured, so a change that eats the room shows before one turns this red.
test('the hook graph walk over the real hooks stays within a few plain scans of the same files', t => {
  const { ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
  const texts = [...ownerReach(new TreeReader(ROOT)).nodes.keys()].map(rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8'));
  const scan = text => text.match(/[\w$]+|\S/g).length;
  const walk = hostile.pace(() => ownerReach(new TreeReader(ROOT)), texts.join('\n'), { maxPasses: WALK_SCANS, pass: scan });
  t.diagnostic(`hook graph walk: ${walk.passes.toFixed(1)} plain scans, limit ${WALK_SCANS}`);
  assert.ok(walk.ok, walk.message);
});
const WALK_SCANS = 7;

// Brackets or templates nested thousands deep end the readers' own calls. The walk stopped with no file
// named, and the merge's refusal said only that it failed unexpectedly.
test('a file nested too deep to check is named, by the walk and by the check', t => {
  for (const [label, text] of [['objects', `const deep = ${'{ a: '.repeat(50000)}{ execArgv: x }${' }'.repeat(50000)};\n`], ['templates', `const deep = ${'`${'.repeat(50000)}1${'}`'.repeat(50000)};\n`]]) {
    const root = tempRoot(t, 'deep');
    write(root, 'repo/scripts/c.cjs', ENTRY('./deep.cjs'));
    write(root, 'repo/scripts/deep.cjs', text);
    assert.throws(() => graph(new TreeReader(root), ['repo/scripts/c.cjs']), error => error instanceof GraphError && error.file === 'repo/scripts/deep.cjs' && error.message === 'repo/scripts/deep.cjs is nested too deep to check', label);
    has(fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, files: { 'repo/scripts/c.cjs': ENTRY('./deep.cjs'), 'repo/scripts/deep.cjs': text } })(), /^repo\/scripts\/deep\.cjs is nested too deep to check$/);
  }
});

test('a boundary is not walked, and a tracked hooks.json no harness lists fails', t => {
  const files = { 'repo/scripts/c.cjs': ENTRY('./updater.cjs'), 'repo/scripts/x.cjs': ENTRY('./updater.cjs'), 'repo/scripts/updater.cjs': ENTRY('./inner.cjs'), 'repo/scripts/inner.cjs': "'use strict';\nconst SHELLS = ['Bash'];\n" };
  const scope = { hooks: [row('claude', 'repo/scripts/c.cjs', ['Stop']), row('codex', 'repo/scripts/x.cjs', ['Stop'])], modules: [{ path: 'repo/scripts/updater.cjs', kind: 'library', reason: 'The updater.' }] };
  const run = fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] }, files, scope });
  has(run(), /inner\.cjs is loaded by the claude and codex hooks but has no module row/);
  const bounded = fixture(t, { claude: { Stop: ['repo/scripts/c.cjs'] }, codex: { Stop: ['repo/scripts/x.cjs'] }, files, scope: { ...scope, boundaries: [{ path: 'repo/scripts/updater.cjs', reason: 'The updater serves every harness.' }] } });
  assert.deepEqual(bounded({ baseScope: null }).errors, []);
  has(bounded({ trackedFiles: [CLAUDE_HOOKS, CODEX_HOOKS, '.gemini-plugin/hooks/hooks.json'] }), /\.gemini-plugin\/hooks\/hooks\.json is a hooks\.json no harness in .* lists/);
});

test('the scope file lists every hook entry with an event reason, and the playbook carries the rule', () => {
  const scope = realScope();
  assert.deepEqual(readScope(JSON.stringify(scope)).errors, []);
  for (const item of scope.hooks) for (const [event, why] of Object.entries(item.events)) assert.ok(why.length >= 30, `${item.harness} ${item.script} ${event} says why`);
  for (const item of scope.known_open) assert.match(item.owner, /#(1474|1254)\b/, item.id);
  const playbook = fs.readFileSync(path.join(ROOT, 'repo', 'docs', 'agent-playbooks', 'hook-design.md'), 'utf8');
  assert.match(playbook, /^## Harness-specific by default$/m);
  assert.match(playbook, /repo\/contracts\/hooks\/hook-scope\.json/);
  // The playbook spells out the closed hard-rule list; a rule id added to the scope file without its words
  // here left the playbook naming six rules while the file held seven (review of the one-chat-per-job rule).
  const named = { 'merge-hold': 'the merge hold', 'push-floor': 'the push floor', 'issue-closure': 'closure and UAT',
    'owner-only': 'owner-only answers and user state', 'gate-routes': 'coding gate routes',
    'gate-chat-per-job': 'one gate chat per job', 'helper-admission': 'helper admission' };
  assert.deepEqual(scope.hard_rules.map(rule => rule.id).sort(), Object.keys(named).sort(), 'every hard rule id has its playbook words');
  const list = playbook.match(/\(the closed list in `repo\/contracts\/hooks\/hook-scope\.json`: ([^)]*)\)/)?.[1] || '';
  for (const [id, words] of Object.entries(named)) assert.ok(list.split(', ').some(item => item.replace(/^and /, '') === words), `${id}: "${words}" in the playbook's hard-rule list`);
  // The list says each rule lives in a policy module; a rule no hook or module enforces yet is named as such,
  // and the note goes once enforcement lands (review of the one-chat-per-job rule listed a rule with neither).
  const enforced = new Set([...scope.hooks, ...scope.modules].flatMap(item => (Array.isArray(item.rules) ? item.rules : [])));
  const unenforced = scope.hard_rules.map(rule => rule.id).filter(id => !enforced.has(id)).map(id => named[id]).sort();
  const note = playbook.match(/Not yet enforced by any module or hook: ([^.]*)\./)?.[1];
  assert.deepEqual(note === undefined ? [] : note.split(', ').map(item => item.replace(/^and /, '')).sort(), unenforced, 'the playbook names exactly the hard rules no hook or module enforces yet');
  // A rule hooks enforce with no policy module row is named as such, so "lives in one shared policy module"
  // stays true of the rest (review of the one-chat-per-job rule: coding gate routes had hooks and no row).
  const inPolicy = new Set(scope.modules.filter(item => item.kind === 'policy').flatMap(item => item.rules));
  const hookOnly = scope.hard_rules.map(rule => rule.id).filter(id => enforced.has(id) && !inPolicy.has(id)).map(id => named[id]).sort();
  const hookNote = playbook.match(/Checked only in one harness's own hook code so far, with no shared policy module yet: ([^.]*)\./)?.[1];
  assert.deepEqual(hookNote === undefined ? [] : hookNote.split(', ').map(item => item.replace(/^and /, '')).sort(), hookOnly, 'the playbook names exactly the hard rules hooks check with no policy module row');
});
