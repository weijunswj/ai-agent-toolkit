'use strict';

// What the hook scope tests (repo/tests/hook-scope.test.cjs) and the hook graph tests (repo/tests/hook-scope-graph.test.cjs)
// share: a copy of the real hook files to break one thing in, and small fixtures of two harnesses' hooks.json files, the
// scripts they run and a scope file, each with the check run on it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SCOPE, check, ownerGraph } = require('../../scripts/check-hook-scope.cjs');

const ROOT = path.resolve(__dirname, '..', '..', '..');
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
// graph, which holds every harness graph) and the data files they read: hundreds of files, so it is made once for a test file.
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
    process.on('exit', () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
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

// Two entries, one per harness, sharing lib.cjs.
function sharedLib(t, lib, moduleRow = { path: 'repo/scripts/lib.cjs', kind: 'library', reason: 'A neutral reader.' }, extra = {}) {
  return fixture(t, {
    claude: { PreToolUse: ['repo/scripts/c.cjs'] }, codex: { PreToolUse: ['repo/scripts/x.cjs'] },
    files: { 'repo/scripts/c.cjs': ENTRY(), 'repo/scripts/x.cjs': "'use strict';\nconst path = require('node:path');\nrequire(path.join(__dirname, 'lib.cjs'));\n", 'repo/scripts/lib.cjs': lib },
    scope: { hooks: [row('claude', 'repo/scripts/c.cjs', ['PreToolUse']), row('codex', 'repo/scripts/x.cjs', ['PreToolUse'])], modules: moduleRow ? [moduleRow] : [], ...extra },
  });
}

module.exports = Object.freeze({ CLAUDE_HOOKS, CODEX_HOOKS, ENTRY, ROOT, RealCopy, fixture, has, realScope, row, sharedLib, tempRoot, write });
