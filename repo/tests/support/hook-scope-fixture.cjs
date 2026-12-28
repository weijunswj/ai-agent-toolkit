'use strict';

// What the hook scope tests (repo/tests/hook-scope.test.cjs) and the hook graph tests (repo/tests/hook-scope-graph.test.cjs)
// share: small fixtures of two harnesses' hooks.json files, the scripts they run and a scope file, and the check run on them.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SCOPE, check } = require('../../scripts/check-hook-scope.cjs');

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

module.exports = Object.freeze({ CLAUDE_HOOKS, CODEX_HOOKS, ENTRY, ROOT, fixture, has, realScope, row, sharedLib, tempRoot, write });
