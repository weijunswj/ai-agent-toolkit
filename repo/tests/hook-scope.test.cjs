'use strict';

// The hook scope check keeps Toolkit's hooks harness-specific (hook design playbook, "Harness-specific
// by default"). These tests run it on the real repository, on throwaway copies of the real hook files
// with one thing broken at a time, and on small fixtures for each rule. How the check finds what a hook
// loads, starts and reads is in hook-scope-graph.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { SCOPE, check, ownerGraph, readScope } = require('../scripts/check-hook-scope.cjs');
const { CLAUDE_HOOKS, CODEX_HOOKS, ENTRY, ROOT, fixture, has, realScope, row, sharedLib, tempRoot, write } = require('./support/hook-scope-fixture.cjs');

const SCRIPT = path.join(ROOT, 'repo', 'scripts', 'check-hook-scope.cjs');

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
