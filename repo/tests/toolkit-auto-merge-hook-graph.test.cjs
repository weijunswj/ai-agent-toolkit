'use strict';

// The hook load graph (G0 plan for #1807, S1 invariant model): a pull request that changes any file a
// host hook entry loads (statically, by a declared dynamic load, through the bridge, or as a node
// child process) at either end waits for the owner, like the entry itself; a graph that cannot be
// followed waits too (naming why, in place of the chains it could not find); a stamp-only change
// and a file no hook reaches stay eligible.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const { gitRepo } = require('./support/merge-scope-repo.cjs');

const HOOK_SCOPE = 'repo/contracts/hooks/hook-scope.json';
const scopeFile = (extra = {}) => `${JSON.stringify({
  schema: 'toolkit-hook-scope/v1',
  hook_files: { claude: ['.claude-plugin/hooks/hooks.json'] },
  dynamic_requires: [{ file: 'repo/scripts/dyn.cjs', count: 1, loads: ['repo/scripts/dyn-target.cjs'], reason: 'Loads the module it is given.' }],
  dynamic_spawns: [],
  ...extra,
}, null, 2)}\n`;
// A small Toolkit repository: hook -> a -> b, a requires data.json and starts node child processes
// (child.cjs through spawnSync, helper-child.cjs through its own launch helper, node-child.cjs as
// 'node', worker.cjs as a worker thread), hook -> dyn, which loads dyn-target through a declared
// dynamic require. c.cjs and unrelated.cjs are reached by nothing.
const GRAPH_FILES = Object.freeze({
  'repo/contracts/agent-rules/global-rules.md': 'rules\n',
  [HOOK_SCOPE]: scopeFile(),
  '.claude-plugin/hooks/hooks.json': `${JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-x-hook.cjs"' }] }] } })}\n`,
  'repo/scripts/toolkit-x-hook.cjs': "'use strict';\nrequire('./a.cjs');\nrequire('./dyn.cjs');\n",
  'repo/scripts/a.cjs': [
    "'use strict';",
    "const path = require('node:path');",
    "const { spawnSync } = require('node:child_process');",
    "const { Worker } = require('node:worker_threads');",
    "require('./b.cjs');",
    "require('../contracts/data.json');",
    "const CHILD = path.join(__dirname, 'child.cjs');",
    "const run = (program, args) => spawnSync(program, args, { windowsHide: true });",
    'module.exports = () => [',
    "  spawnSync(process.execPath, [CHILD, '--check'], { windowsHide: true }),",
    "  run(process.execPath, ['--no-warnings', path.join(__dirname, 'helper-child.cjs')]),",
    "  run('node', [path.join(__dirname, 'node-child.cjs')]),",
    "  new Worker(path.join(__dirname, 'worker.cjs')),",
    '];',
    '',
  ].join('\n'),
  'repo/scripts/helper-child.cjs': "'use strict';\n",
  'repo/scripts/node-child.cjs': "'use strict';\n",
  'repo/scripts/worker.cjs': "'use strict';\n",
  'repo/scripts/b.cjs': "'use strict';\nconst BRIDGE_VERSION = '1.0.0';\nmodule.exports = { BRIDGE_VERSION };\n",
  'repo/scripts/dyn.cjs': "'use strict';\nmodule.exports = file => require(file);\n",
  'repo/scripts/dyn-target.cjs': "'use strict';\n",
  'repo/scripts/child.cjs': "'use strict';\nconsole.log('child');\n",
  'repo/contracts/data.json': '{ "rule": 1 }\n',
  'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 1;\n",
  'repo/scripts/unrelated.cjs': "'use strict';\n",
});
const edit = (rel, change) => change(GRAPH_FILES[rel]);
const graphWhy = /^a module a host hook loads or starts \((.+)\)$/;

// [row, the head's changes, expected { eligible, reasons: [[path, why pattern]] }]
const GRAPH_ROWS = [
  ['a module two requires deep (hook -> a -> b)', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.loose = true;\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> b\.cjs\)$/]] }],
  ['a module first required at the head, and the require that adds it', { 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');", "require('./b.cjs');\nrequire('./c.cjs');")), 'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 2;\n" },
    { eligible: false, reasons: [['repo/scripts/a.cjs', graphWhy], ['repo/scripts/c.cjs', /a\.cjs -> c\.cjs\)$/]] }],
  ['a module whose require the head removes (reached at the base only)', { 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');\n", '')), 'repo/scripts/b.cjs': "'use strict';\nmodule.exports = { loose: true };\n" },
    { eligible: false, reasons: [['repo/scripts/a.cjs', graphWhy], ['repo/scripts/b.cjs', /a\.cjs -> b\.cjs\)$/]] }],
  ['a JSON data file a reached module requires', { 'repo/contracts/data.json': '{ "rule": 0 }\n' },
    { eligible: false, reasons: [['repo/contracts/data.json', /a\.cjs -> data\.json\)$/]] }],
  ['a file a declared dynamic require loads', { 'repo/scripts/dyn-target.cjs': "'use strict';\nmodule.exports = 'loose';\n" },
    { eligible: false, reasons: [['repo/scripts/dyn-target.cjs', /dyn\.cjs -> dyn-target\.cjs\)$/]] }],
  ['a script a reached module starts as a node child process', { 'repo/scripts/child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/child.cjs', /toolkit-x-hook\.cjs -> a\.cjs -> child\.cjs\)$/]] }],
  ['a script a reached module starts through its own launch helper', { 'repo/scripts/helper-child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/helper-child.cjs', /a\.cjs -> helper-child\.cjs\)$/]] }],
  ['a script a reached module starts as node by name', { 'repo/scripts/node-child.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/node-child.cjs', /a\.cjs -> node-child\.cjs\)$/]] }],
  ['a script a reached module starts as a worker thread', { 'repo/scripts/worker.cjs': "'use strict';\nconsole.log('loose');\n" },
    { eligible: false, reasons: [['repo/scripts/worker.cjs', /a\.cjs -> worker\.cjs\)$/]] }],
  ['process.execPath held in an undeclared launch spec', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.launch = { command: process.execPath };\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs: process\.execPath held as a value .*dynamic_spawns does not declare it$/]] }],
  ['an undeclared shell command line that starts node', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.run = () => require('node:child_process').execSync('node tool.cjs');\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: .*execSync\('node tool\.cjs.*shell command line.*dynamic_spawns does not declare it$/]] }],
  ['a reached module that only reads the folder node runs from (no launch)', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.home = require('node:path').dirname(process.execPath);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> b\.cjs\)$/]] }],
  ['an undeclared require the walker cannot follow, added at the head', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}const name = process.argv[2];\nrequire(name);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs: require\(name\).* dynamic_requires does not declare it$/]] }],
  ['an undeclared node child process the walker cannot follow', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}const script = process.argv[2];\nrequire('node:child_process').spawnSync(process.execPath, [script]);\n`) },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: .*names no script the check can follow.*dynamic_spawns/]] }],
  ['the hook scope file deleted', { [HOOK_SCOPE]: null },
    { eligible: false, reasons: [[HOOK_SCOPE, /^the hook scope file/], [HOOK_SCOPE, /^the hook load graph could not be followed: .* is missing at one end/]] }],
  ['the hook scope file made unreadable', { [HOOK_SCOPE]: '{ not json\n' },
    { eligible: false, reasons: [[HOOK_SCOPE, /^the hook scope file/], [HOOK_SCOPE, /^the hook load graph could not be followed: .* is not readable JSON$/]] }],
  ['a reached module missing at the head', { 'repo/scripts/dyn-target.cjs': null },
    { eligible: false, reasons: [['repo/scripts/dyn-target.cjs', /could not be followed: .*dyn-target\.cjs.* is missing$/]] }],
  ['a stamp-only change in a reached module', { 'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => text.replace("'1.0.0'", "'1.0.1'")) },
    { eligible: true, reasons: [] }],
  ['a reached module whose objects are nested deep, with launch options in the last', { 'repo/scripts/b.cjs': `'use strict';\nmodule.exports = ${'{ a: '.repeat(50000)}{ execArgv: x }${' }'.repeat(50000)};\n` },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /b\.cjs: execArgv set to \(x\) preloads what the check cannot follow/]] }],
  ['a reached module nested too deep to check', { 'repo/scripts/b.cjs': `'use strict';\nmodule.exports = ${'`${'.repeat(50000)}1${'}`'.repeat(50000)};\n` },
    { eligible: false, reasons: [['repo/scripts/b.cjs', /^the hook load graph could not be followed: repo\/scripts\/b\.cjs is nested too deep to check$/]] }],
  ['a file no hook reaches', { 'repo/scripts/unrelated.cjs': "'use strict';\nmodule.exports = 'changed';\n", 'repo/docs/x.md': 'docs\n' },
    { eligible: true, reasons: [] }],
];

test('the hook load graph: every row of the S1 closure matrix', async t => {
  const repo = gitRepo(t, 'graph');
  const base = repo.commit(GRAPH_FILES, 'base');
  for (const [row, change, expected] of GRAPH_ROWS) {
    await t.test(row, () => {
      repo.reset(base);
      const head = repo.commit(change, row);
      const verdict = eligible.eligibilityOf(repo.root, base, head);
      assert.equal(verdict.eligible, expected.eligible, JSON.stringify(verdict.reasons));
      assert.equal(verdict.reasons.length, expected.reasons.length, JSON.stringify(verdict.reasons));
      expected.reasons.forEach(([file, why], index) => {
        assert.equal(verdict.reasons[index].path, file, `reason ${index}`);
        assert.match(verdict.reasons[index].why, why, `reason ${index}`);
      });
    });
  }
});

// Launch and load forms past the plain ones (second review of the hook load graph): a module the
// hook reaches (forms.cjs) loads or starts a target in one of them; the pull request changes only that
// target, so it waits for the owner, or the walk cannot follow the form and the scope waits closed.
const FORMS_HOOK = "'use strict';\nrequire('./a.cjs');\nrequire('./dyn.cjs');\nrequire('./forms.cjs');\n";
const FORMS = "'use strict';\nconst path = require('node:path');\nconst cp = require('node:child_process');\n";
const SPAWN_SITE = 'spawnSync(process.execPath, [other]) names no script the check can follow';
const FORM_ROWS = [
  ['a module loaded with import()', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => import('./target.cjs');\n` },
    /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> forms\.cjs -> target\.cjs\)$/],
  ['a module loaded with module.require()', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => module.require('./target.cjs');\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['the second script of one launch list', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => cp.spawnSync(process.execPath, ['-r', path.join(__dirname, 'a.cjs'), path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a script started through an aliased fork', { 'repo/scripts/forms.cjs': `${FORMS}const { fork: start } = require('node:child_process');\nmodule.exports = () => start(path.join(__dirname, 'target.cjs'));\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a script started with node named by a const', { 'repo/scripts/forms.cjs': `${FORMS}const NODE = 'node';\nmodule.exports = () => cp.spawnSync(NODE, [path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a launch through a parameter that shadows a file const', { 'repo/scripts/forms.cjs': `${FORMS}const script = path.join(__dirname, 'a.cjs');\nfunction runNode(script) { return cp.spawnSync(process.execPath, [script]); }\nmodule.exports = () => runNode(path.join(__dirname, 'target.cjs'));\n` },
    /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: spawnSync\(process\.execPath, \[script\]\) names no script/],
  ['a class that extends a required module', { 'repo/scripts/forms.cjs': `${FORMS}module.exports = class Tool extends require('./target.cjs') {};\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ["a script started with require('node:process').execPath", { 'repo/scripts/forms.cjs': `${FORMS}module.exports = () => cp.spawnSync(require('node:process').execPath, [path.join(__dirname, 'target.cjs')]);\n` },
    /forms\.cjs -> target\.cjs\)$/],
  ['a launch through a parameter of a method named by a string', { 'repo/scripts/forms.cjs': `${FORMS}const script = path.join(__dirname, 'a.cjs');\nmodule.exports = { 'run'(script) { return cp.spawnSync(process.execPath, [script]); } };\n` },
    /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: spawnSync\(process\.execPath, \[script\]\) names no script/],
  ['a declared launch site swapped for another (same count)', {
    'repo/scripts/forms.cjs': `${FORMS}module.exports = other => cp.spawnSync(process.execPath, [other]);\n`,
    [HOOK_SCOPE]: scopeFile({ dynamic_spawns: [{ file: 'repo/scripts/forms.cjs', count: 1, sites: ['spawnSync(process.execPath, [script]) names no script the check can follow'], loads: [], reason: 'Starts the script it is given.' }] }),
  }, /^the hook load graph could not be followed: repo\/scripts\/forms\.cjs: .*declares spawnSync\(process\.execPath, \[script\]\).*but the check finds spawnSync\(process\.execPath, \[other\]\)/],
];

test('the hook load graph follows or fails closed on every launch and load form, so a target-only change waits', async t => {
  const repo = gitRepo(t, 'forms');
  for (const [row, files, why] of FORM_ROWS) {
    await t.test(row, () => {
      const base = repo.commit({ ...GRAPH_FILES, 'repo/scripts/toolkit-x-hook.cjs': FORMS_HOOK, 'repo/scripts/target.cjs': "'use strict';\n", ...files }, `base: ${row}`);
      const head = repo.commit({ 'repo/scripts/target.cjs': "'use strict';\nmodule.exports = 'loose';\n" }, row);
      const verdict = eligible.eligibilityOf(repo.root, base, head);
      assert.equal(verdict.eligible, false, JSON.stringify(verdict.reasons));
      assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
      assert.match(verdict.reasons[0].why, why);
    });
  }
  // Controls: a declaration that names its site, and one from an older merge base that gives only
  // the count (a commit from before sites), both let a change to a file no hook reaches through.
  for (const [row, declaration] of [['sites that match', { sites: [SPAWN_SITE] }], ['an older count-only declaration', {}]]) {
    await t.test(`a declared launch with ${row}`, () => {
      const scope = scopeFile({ dynamic_spawns: [{ file: 'repo/scripts/forms.cjs', count: 1, ...declaration, loads: [], reason: 'Starts the script it is given.' }] });
      const base = repo.commit({ ...GRAPH_FILES, [HOOK_SCOPE]: scope, 'repo/scripts/toolkit-x-hook.cjs': FORMS_HOOK, 'repo/scripts/forms.cjs': `${FORMS}module.exports = other => cp.spawnSync(process.execPath, [other]);\n` }, `base: ${row}`);
      const head = repo.commit({ 'repo/scripts/unrelated.cjs': "'use strict';\nmodule.exports = 'changed';\n" }, row);
      assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] });
    });
  }
});

// A pull request behind its base branch changes only a module the base tip has since started loading
// from a hook: the graph is walked at the base tip too, so it waits; a docs change on the same behind
// branch stays eligible.
test('the hook load graph is walked at the base tip too, so a pull request behind its base still waits', t => {
  const repo = gitRepo(t, 'behind');
  const start = repo.commit(GRAPH_FILES, 'base');
  const tip = repo.commit({ 'repo/scripts/a.cjs': edit('repo/scripts/a.cjs', text => text.replace("require('./b.cjs');", "require('./b.cjs');\nrequire('./c.cjs');")) }, 'the base starts loading c');
  repo.reset(start);
  const head = repo.commit({ 'repo/scripts/c.cjs': "'use strict';\nmodule.exports = 2;\n" }, 'behind');
  const verdict = eligible.eligibilityOf(repo.root, tip, head);
  assert.equal(verdict.eligible, false, JSON.stringify(verdict.reasons));
  assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
  assert.equal(verdict.reasons[0].path, 'repo/scripts/c.cjs');
  assert.match(verdict.reasons[0].why, /^a module a host hook loads or starts \(toolkit-x-hook\.cjs -> a\.cjs -> c\.cjs\)$/);
  repo.reset(start);
  const docs = repo.commit({ 'repo/docs/x.md': 'docs\n' }, 'docs');
  assert.deepEqual(eligible.eligibilityOf(repo.root, tip, docs), { eligible: true, reasons: [] });
});

test('the hook load graph fails closed when its walk runs out of time, and the merge hold\'s scope passes its deadline on', t => {
  const repo = gitRepo(t, 'deadline');
  const base = repo.commit(GRAPH_FILES, 'base');
  const head = repo.commit({ 'repo/docs/x.md': 'docs\n' }, 'docs');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] }, 'in time, a docs change is eligible');
  // The deadline is on the merge hold's clock (performance.now()); a minute left is in time.
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, head, { deadline: globalThis.performance.now() + 60000 }), { eligible: true, reasons: [] }, 'a deadline on the merge hold\'s clock');
  const late = eligible.eligibilityOf(repo.root, base, head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(late.eligible, false);
  assert.deepEqual(late.reasons, [{ path: HOOK_SCOPE, why: 'the hook load graph could not be followed: it ran out of time' }]);
  // The merge hold's standing route reads the scope through scopeWithProof with the hook call's deadline.
  const proved = require('../scripts/toolkit-copies-proof.cjs').scopeWithProof(repo.root, base, head, { deadline: globalThis.performance.now() - 1 });
  assert.equal(proved.eligible, false, 'past the deadline the standing route waits for the owner');
  assert.match(proved.reasons[0].why, /ran out of time/);
});

// A data file a module a hook reaches reads with a file read (declared in the scope file's data_reads)
// steers that hook like a module does, so a change to it waits for the owner; an item marked ordinary
// (release notes and the like) stays eligible.
test('a data file declared in data_reads waits for the owner, unless it is ordinary', t => {
  const repo = gitRepo(t, 'data-reads');
  const reader = "'use strict';\nconst fs = require('node:fs');\nconst path = require('node:path');\nmodule.exports = () => [fs.readFileSync(path.join(__dirname, '..', 'contracts', 'steer.json')), fs.readFileSync(path.join(__dirname, '..', 'docs', 'CHANGELOG.md'))];\n";
  const reads = [
    { file: 'repo/contracts/steer.json', readers: ['repo/scripts/b.cjs'], reason: 'Steers the hook.' },
    { file: 'repo/docs/CHANGELOG.md', readers: ['repo/scripts/b.cjs'], ordinary: true, reason: 'Release notes the hook only shows.' },
  ];
  const base = repo.commit({ ...GRAPH_FILES, [HOOK_SCOPE]: scopeFile({ data_reads: reads }), 'repo/scripts/b.cjs': reader, 'repo/contracts/steer.json': '{ "route": 1 }\n', 'repo/docs/CHANGELOG.md': '# Changelog\n' }, 'base');
  const steer = repo.commit({ 'repo/contracts/steer.json': '{ "route": 2 }\n' }, 'steer');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, steer), { eligible: false, reasons: [{ path: 'repo/contracts/steer.json', why: 'a data file a host hook module reads (toolkit-x-hook.cjs -> a.cjs -> b.cjs -> steer.json)' }] });
  repo.reset(base);
  const notes = repo.commit({ 'repo/docs/CHANGELOG.md': '# Changelog\n\n- more\n' }, 'notes');
  assert.deepEqual(eligible.eligibilityOf(repo.root, base, notes), { eligible: true, reasons: [] }, 'an ordinary data file stays eligible');
  // Dropping the item in the same pull request still waits: the merge base lists it.
  repo.reset(base);
  const dropped = repo.commit({ [HOOK_SCOPE]: scopeFile({ data_reads: [reads[1]] }), 'repo/contracts/steer.json': '{ "route": 3 }\n' }, 'drop');
  assert.ok(eligible.eligibilityOf(repo.root, base, dropped).reasons.some(reason => reason.path === 'repo/contracts/steer.json' && /a data file a host hook module reads/.test(reason.why)));
  // A list the walk cannot read fails closed.
  repo.reset(base);
  const unreadable = repo.commit({ [HOOK_SCOPE]: scopeFile({ data_reads: [{ readers: ['repo/scripts/b.cjs'] }] }) }, 'unreadable');
  assert.ok(eligible.eligibilityOf(repo.root, base, unreadable).reasons.some(reason => /^the hook load graph could not be followed: .*data_reads/.test(reason.why)));
});

// The merge hold reads the scope inside a hook call, where each git process costs most of the time on
// a busy Windows computer (PR 1871's review: the merge rows that walk the hook graph failed under load):
// one merge base, one tree listing per end and one batch read of every text it compares.
test('the scope read starts at most five git processes, however many files it compares', t => {
  const repo = gitRepo(t, 'processes');
  const start = repo.commit({ ...GRAPH_FILES, 'repo/contracts/toolkit-local-bridge/version.json': '{ "version": "3.0.0" }\n', 'repo/CONTROLLER.md': 'rules\n' }, 'base');
  const tip = repo.commit({ 'repo/docs/y.md': 'tip\n' }, 'the base moves on');
  repo.reset(start);
  const head = repo.commit({
    'repo/scripts/b.cjs': edit('repo/scripts/b.cjs', text => `${text}module.exports.loose = true;\n`),
    'repo/contracts/toolkit-local-bridge/version.json': '{ "version": "4.0.0" }\n',
    'repo/CONTROLLER.md': 'looser rules\n',
    'repo/docs/x.md': 'docs\n',
  }, 'head');
  const { verdict, started } = countedScope(repo.root, tip, head);
  assert.deepEqual(verdict.reasons.map(reason => reason.path), ['repo/CONTROLLER.md', 'repo/scripts/b.cjs', 'repo/contracts/toolkit-local-bridge/version.json']);
  assert.ok(started.length <= 5, `${started.length} git processes: ${started.join(', ')}`);
});

// The scope verdict from base to head, read by freshly loaded modules through a passthrough
// spawnSync that records each git process's subcommand.
function countedScope(cwd, base, head) {
  const childProcess = require('node:child_process');
  const original = childProcess.spawnSync;
  const modules = ['../scripts/toolkit-auto-merge-eligible.cjs', '../scripts/toolkit-hook-graph.cjs'].map(rel => require.resolve(rel));
  const started = [];
  childProcess.spawnSync = function counted(command, args, ...rest) {
    if (command === 'git') started.push(args[0]);
    return original.call(this, command, args, ...rest);
  };
  for (const id of modules) delete require.cache[id];
  try { return { verdict: require('../scripts/toolkit-auto-merge-eligible.cjs').eligibilityOf(cwd, base, head), started }; }
  finally {
    childProcess.spawnSync = original;
    for (const id of modules) delete require.cache[id];
  }
}

test('a repository with no hook scope file keeps the fixed lists only', t => {
  // A governed repository (no Toolkit marker) and a Toolkit history from before the scope file: an
  // ordinary script change is eligible, a hook entry still waits.
  for (const marker of [false, true]) {
    const repo = gitRepo(t, `noscope-${marker}`);
    const files = { 'scripts/lib.cjs': "'use strict';\n", 'repo/scripts/toolkit-x-hook.cjs': "'use strict';\nrequire('./a.cjs');\n", 'repo/scripts/a.cjs': "'use strict';\n" };
    const base = repo.commit(marker ? { ...files, 'repo/contracts/agent-rules/global-rules.md': 'rules\n' } : files, 'base');
    const head = repo.commit({ 'scripts/lib.cjs': "'use strict';\nmodule.exports = 1;\n", 'repo/scripts/a.cjs': "'use strict';\nmodule.exports = 1;\n" });
    assert.deepEqual(eligible.eligibilityOf(repo.root, base, head), { eligible: true, reasons: [] }, `marker ${marker}`);
    const hook = repo.commit({ 'repo/scripts/toolkit-x-hook.cjs': "'use strict';\n" });
    assert.deepEqual(eligible.eligibilityOf(repo.root, head, hook).reasons, [{ path: 'repo/scripts/toolkit-x-hook.cjs', why: 'a host hook entrypoint' }]);
  }
});

// A Toolkit repository holding the real hook files, the real scope file and every file the real hooks
// load or start (as the scope check walks them on this checkout).
function realGraphRepo(t) {
  const root = path.join(__dirname, '..', '..');
  const { TreeReader, ownerReach } = require('../scripts/toolkit-hook-graph.cjs');
  const scope = JSON.parse(fs.readFileSync(path.join(root, ...HOOK_SCOPE.split('/')), 'utf8'));
  const files = new Set(['repo/contracts/agent-rules/global-rules.md', HOOK_SCOPE, ...Object.values(scope.hook_files).flat(), ...ownerReach(new TreeReader(root)).reached.keys()]);
  const repo = gitRepo(t, 'real');
  const base = repo.commit(Object.fromEntries([...files].map(rel => [rel, fs.readFileSync(path.join(root, ...rel.split('/')))])), 'base');
  return { repo, base, read: rel => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') };
}

test('on the real hooks, a hook-only module change and a spawned-script change each need the owner', t => {
  const { repo, base, read } = realGraphRepo(t);
  const rows = [
    // Loaded by the hooks (the governance hook and the gate launch hook); on no fixed list.
    ['repo/scripts/toolkit-gate-route.cjs', /^a module a host hook loads or starts \([a-z-]+\.cjs -> (?:[a-z-]+\.cjs -> )*toolkit-gate-route\.cjs\)$/],
    // Started as a node child process by the gate start recorder the gate launch hook loads, and by the refresh trigger.
    ['skills/github-program-reconciler/scripts/programme.cjs', /^a module a host hook loads or starts \(.*-hook\.cjs -> .*programme-(?:gate-starts|refresh-trigger)\.cjs -> programme\.cjs\)$/],
    // Started by the updater's own launch helper at session start, and a module only it loads.
    ['repo/scripts/toolkit-install-health.cjs', /^a module a host hook loads or starts \(.*toolkit-local-bridge\.cjs -> toolkit-install-health\.cjs\)$/],
    ['repo/scripts/toolkit-env-store.cjs', /^a module a host hook loads or starts \(.*toolkit-install-health\.cjs -> .*toolkit-env-store\.cjs\)$/],
    // Started by the updater's validation after an update.
    ['repo/scripts/validate-toolkit.cjs', /^a module a host hook loads or starts \(.*toolkit-local-bridge\.cjs -> validate-toolkit\.cjs\)$/],
  ];
  for (const [file, why] of rows) {
    const head = repo.commit({ [file]: `${read(file)}\n// a change\n` }, file);
    const verdict = eligible.eligibilityOf(repo.root, base, head);
    assert.equal(verdict.eligible, false, file);
    assert.equal(verdict.reasons.length, 1, JSON.stringify(verdict.reasons));
    assert.equal(verdict.reasons[0].path, file);
    assert.match(verdict.reasons[0].why, why);
    repo.reset(base);
  }
});

// The real hooks reach test helpers and a declared test under repo/tests/, so the one batch read
// takes them too: no level of the walk starts a git process of its own (G2 on PR 2042 counted 7 and 8).
test('on the real hooks, the scope read starts at most five git processes, also behind its base', t => {
  const { repo, base, read } = realGraphRepo(t);
  const tip = repo.commit({ 'repo/docs/y.md': 'tip\n' }, 'the base moves on');
  repo.reset(base);
  const file = 'repo/scripts/toolkit-gate-route.cjs';
  const head = repo.commit({ [file]: `${read(file)}\n// a change\n` }, file);
  for (const [label, from, ends] of [['two ends', base, 4], ['behind its base', tip, 5]]) {
    const { verdict, started } = countedScope(repo.root, from, head);
    assert.deepEqual(verdict.reasons.map(reason => reason.path), [file], label);
    assert.ok(started.length <= ends, `${label}: ${started.length} git processes: ${started.join(', ')}`);
  }
});
