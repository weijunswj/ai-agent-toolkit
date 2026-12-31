'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const removal = require('../scripts/toolkit-remove.cjs');
const { plantOldTaskRecord } = require('./support/old-task-record.cjs');
const { parseFrontMatter } = require('../scripts/validate-toolkit.cjs');

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-remove-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function world(t) {
  return { home: tempHome(t) };
}

function fakeRules(states = { 'claude-code': 'current', codex: 'absent' }) {
  const calls = [];
  const files = () => Object.entries(states).map(([harness, state]) => ({ harness, file: `~/${harness}/rules.md`, display: `~/${harness}/rules.md`, state, ...(state === 'broken' ? { detail: 'the Toolkit markers are broken' } : {}) }));
  const factory = () => ({
    check() { calls.push('check'); return { files: files() }; },
    remove() {
      calls.push('remove');
      const result = files().map(file => ({ ...file, action: ['current', 'stale', 'tampered'].includes(file.state) ? 'removed' : file.state === 'broken' ? 'held' : 'absent', ...(file.state === 'current' ? { backup: 'x' } : {}) }));
      for (const harness of Object.keys(states)) if (['current', 'stale', 'tampered'].includes(states[harness])) states[harness] = 'absent';
      return { files: result };
    },
  });
  return { factory, calls };
}

const owner = (options = {}) => new removal.ToolkitRemoval({ rules: options.rules === undefined ? null : options.rules });
const treeOf = folder => {
  const out = {};
  const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) walk(file); else out[path.relative(folder, file)] = fs.readFileSync(file, 'hex'); } };
  walk(folder);
  return out;
};

// Owner decisions of 16 Nov and 8 Dec 2026: `remove toolkit` no longer looks for or removes old Toolkit
// scheduled tasks, so on Windows, with an old task record still on disk (readable or not), it makes no
// Task Scheduler call and its plan and result carry no task fields. Old tasks are deleted by hand.
test('remove toolkit makes no Task Scheduler call and plans no task, even on Windows with an old task record', t => {
  for (const record of ['readable', 'unreadable']) {
    const home = tempHome(t);
    const file = plantOldTaskRecord(home);
    if (record === 'unreadable') fs.writeFileSync(file, '{broken');
    const bytes = fs.readFileSync(file);
    const calls = [];
    // Any use of a scheduler, even reading one of its methods, is recorded and fails.
    const scheduler = new Proxy({}, { get: (target, name) => { calls.push(String(name)); throw new Error('Task Scheduler must not be called'); } });
    const run = argv => { const out = [], err = []; const code = removal.main(argv, { home, platform: 'win32', scheduler, rules: fakeRules().factory, parts: [], plugins: () => ({}), governed: () => [], environment: {}, log: line => out.push(line), error: line => err.push(line) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
    const shown = run(['plan', '--app', 'all', '--json']);
    assert.equal(shown.code, 0, `${record}: ${shown.err}`);
    const plan = JSON.parse(shown.out);
    for (const key of ['tasks', 'stale_records', 'folders', 'state', 'scheduler', 'include']) assert.equal(Object.hasOwn(plan, key), false, `${record}: plan.${key}`);
    const text = removal.describePlan(plan).join('\n');
    assert.doesNotMatch(text, /[Ss]cheduled task|Task Scheduler|task record/, record);
    // The plan code is for the agent only, below the owner's screen.
    const [screen, agent] = text.split(removal.AGENT_LINE);
    assert.doesNotMatch(screen, /[a-f0-9]{64}/);
    assert.match(agent, new RegExp(`apply --app all --confirm ${plan.code}\\.`));
    const done = run(['apply', '--app', 'all', '--confirm', plan.code, '--json']);
    assert.equal(done.code, 0, `${record}: ${done.err}`);
    const result = JSON.parse(done.out);
    for (const key of ['tasks', 'kept', 'folders', 'steps']) assert.equal(Object.hasOwn(result, key), false, `${record}: result.${key}`);
    assert.doesNotMatch(removal.describeResult(result).join('\n'), /[Ss]cheduled task|Task Scheduler|task record/, record);
    assert.deepEqual(calls, [], record);
    assert.deepEqual(fs.readFileSync(file), bytes, `${record}: the old record is not read or changed here`);
  }
});

test('a second run finds nothing and changes nothing', t => {
  const rules = fakeRules();
  assert.equal(owner({ rules: rules.factory }).apply(owner({ rules: rules.factory }).plan().code).ok, true);
  const again = owner({ rules: rules.factory }).plan();
  assert.equal(again.nothing, true);
  assert.match(removal.describePlan(again).join('\n'), /Nothing of Toolkit's is left to remove\./);
  rules.calls.length = 0;
  const result = owner({ rules: rules.factory }).apply(again.code);
  assert.equal(result.ok, true);
  assert.deepEqual(result.rules, []);
  assert.deepEqual(rules.calls, ['check'], 'rules are read, never rewritten, when no block is left');
});

test('apply refuses a code from an older list, a missing code and a wrong code, and removes nothing', t => {
  const states = { 'claude-code': 'current', codex: 'absent' };
  const rules = fakeRules(states);
  const old = owner({ rules: rules.factory }).plan().code;
  states.codex = 'current';
  for (const code of [old, undefined, '', 'f'.repeat(64), null, 7]) assert.throws(() => owner({ rules: rules.factory }).apply(code), /nothing was removed/);
  assert.equal(rules.calls.includes('remove'), false);
  assert.deepEqual(states, { 'claude-code': 'current', codex: 'current' });
});

test('global rules: a present block is removed through the rules owner, a broken file is reported and left', t => {
  const rules = fakeRules({ 'claude-code': 'current', codex: 'broken' });
  const plan = owner({ rules: rules.factory }).plan();
  assert.deepEqual(plan.rules.map(file => file.action), ['remove', 'held']);
  const text = removal.describePlan(plan).join('\n');
  assert.match(text, /- \*\*Global rules:\*\* the Toolkit block in ~\/claude-code\/rules\.md \(the rest of the file stays\)/);
  assert.match(text, /\*\*Kept\*\*\n- \*\*Global rules:\*\* ~\/codex\/rules\.md: left alone, the Toolkit markers are broken; fix or remove the Toolkit lines by hand/);
  const result = owner({ rules: rules.factory }).apply(plan.code);
  assert.deepEqual(result.rules.map(file => file.result), ['removed', 'held']);
  assert.deepEqual(result.held_rules.map(file => file.harness), ['codex']);
});

test('command line: plan prints the list and the code, apply needs the code, bad arguments print usage', t => {
  const w = world(t);
  const rules = scopedRules();
  // The default parts would read this computer's own temp folder and Claude app folder, so the command
  // line runs over none of them here; the parts have their own tests.
  const run = argv => { const out = [], err = []; const code = removal.main(argv, { home: w.home, rules: rules.factory, parts: [], plugins: () => ({}), environment: { HOME: w.home, USERPROFILE: w.home }, log: line => out.push(line), error: line => err.push(line) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
  // The agent asks the owner first whether to remove from this app only or every app; without the answer nothing runs.
  const unasked = run(['plan']);
  assert.equal(unasked.code, 1);
  assert.match(unasked.err, /remove needs --app: ask the owner first whether to remove Toolkit from only this app .* or from every app \(--app all\)/);
  assert.equal(run(['plan', '--app', 'everywhere']).code, 1);
  // No other app has the plugin here, so a one-app plan says the shared parts go too.
  const codexOnly = run(['plan', '--app', 'codex']).out;
  assert.match(codexOnly, /\*\*From:\*\* Codex only; no other app has the Toolkit plugin, so the shared parts below go too\./);
  assert.match(codexOnly, /- \*\*Global rules:\*\* the Toolkit block in ~\/codex\/rules\.md and ~\/antigravity\/rules\.md/);
  assert.doesNotMatch(codexOnly, /Shared parts|--app all/);
  const plan = run(['plan', '--app', 'all']);
  assert.equal(plan.code, 0);
  const code = /--confirm ([a-f0-9]{64})/.exec(plan.out)[1];
  assert.match(plan.out, /\*\*From:\*\* every app on this computer\./);
  assert.equal(run(['plan', '--app', 'all', '--full']).out, plan.out, 'nothing folded here, so --full shows the same list');
  assert.equal(run(['apply', '--app', 'all', '--full', '--confirm', code]).code, 1, '--full is a plan option only');
  assert.equal(JSON.parse(run(['plan', '--app', 'all', '--json']).out).code, code);
  assert.notEqual(JSON.parse(run(['plan', '--app', 'codex', '--json']).out).code, code, 'the app is in the plan code');
  // --include named a task for the old task cleaner, which is gone, so it is not an option any more.
  assert.deepEqual([run(['apply', '--app', 'all']).code, run(['apply', '--app', 'all', '--confirm', 'nope']).code, run(['sweep']).code, run(['plan', '--app', 'all', '--confirm', code]).code, run(['apply', '--confirm', code]).code,
    run(['plan', '--app', 'all', '--include', 'demo-footer-sweep']).code], [1, 1, 1, 1, 1, 1]);
  assert.match(run(['apply', '--app', 'all']).err, /apply needs --confirm/);
  const wrong = run(['apply', '--app', 'all', '--confirm', '0'.repeat(64)]);
  assert.equal(wrong.code, 1); assert.match(wrong.err, /nothing was removed/);
  const done = run(['apply', '--app', 'all', '--confirm', code]);
  assert.equal(done.code, 0); assert.match(done.out, /\*\*Toolkit removal done\*\*/); assert.match(done.out, /\*\*Removed\*\*\n- \*\*Global rules:\*\* /);
});

// The real global rules owner, in a throwaway home, with Codex's load check stubbed so no Codex starts.
function realRules(w, probes) {
  const { GlobalRules } = require('../scripts/toolkit-global-rules.cjs');
  const environment = { HOME: w.home, USERPROFILE: w.home, CLAUDE_CONFIG_DIR: path.join(w.home, '.claude'), CODEX_HOME: path.join(w.home, '.codex') };
  const make = () => new GlobalRules({ environment, harnesses: ['claude-code', 'codex'], backupRoot: path.join(w.home, 'backups'),
    loadCheckOptions: { probe: file => { probes.push(file); return { status: 'verified' }; } } });
  make().refresh();
  return { factory: make, codex: path.join(environment.CODEX_HOME, 'config.toml'), claude: path.join(environment.CLAUDE_CONFIG_DIR, 'settings.json') };
}
const limitBlock = (previous, line = '') => [`# AI-AGENT-TOOLKIT:global-rules:BEGIN PROJECT-DOC-MAX-BYTES previous=${previous}${line ? ` line=${Buffer.from(line).toString('base64')}` : ''}${previous === 'none' && !line ? ' created=yes' : ''}`,
  'project_doc_max_bytes = 65536', '# AI-AGENT-TOOLKIT:global-rules:END PROJECT-DOC-MAX-BYTES'].join('\n');

test('Codex settings: the plan lists the raised project_doc_max_bytes line, its code covers it, and apply puts the earlier value back', t => {
  const w = world(t);
  const probes = [];
  const rules = realRules(w, probes);
  const original = 'model = "example"\nproject_doc_max_bytes = 32768\n[tools]\nweb_search = true\n';
  fs.writeFileSync(rules.codex, original.replace('project_doc_max_bytes = 32768', limitBlock('32768', 'project_doc_max_bytes = 32768\n')));
  fs.mkdirSync(path.dirname(rules.claude), { recursive: true }); fs.writeFileSync(rules.claude, '{"permissions":{}}\n');
  const settings = fs.readFileSync(rules.claude);
  const plan = owner({ rules: rules.factory }).plan();
  assert.deepEqual(plan.codex_settings, { file: '~/.codex/config.toml', action: 'restore', previous: '32768' });
  const text = removal.describePlan(plan).join('\n');
  assert.match(text, /- \*\*Codex instruction limit:\*\* project_doc_max_bytes in ~\/\.codex\/config\.toml goes back to 32768\n/);
  assert.match(text, /\*\*Never touched\*\*\n- Your repositories, your keys \(in the credential store\)/);
  // The line is in the plan code: a list read without it removes nothing.
  const raised = fs.readFileSync(rules.codex);
  fs.writeFileSync(rules.codex, original);
  const without = owner({ rules: rules.factory }).plan();
  assert.equal(without.codex_settings, null);
  assert.notEqual(without.code, plan.code);
  fs.writeFileSync(rules.codex, raised);
  assert.throws(() => owner({ rules: rules.factory }).apply(without.code), /nothing was removed/);
  assert.deepEqual(fs.readFileSync(rules.codex), raised);
  assert.equal(probes.length, 0, 'a refused apply starts no Codex load check');
  const result = owner({ rules: rules.factory }).apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(fs.readFileSync(rules.codex, 'utf8'), original);
  assert.deepEqual(result.codex_settings, { file: '~/.codex/config.toml', result: 'restored-previous', backup: 'saved', load_check: 'verified' });
  assert.deepEqual(probes, [rules.codex]);
  assert.match(removal.describeResult(result).join('\n'), /- \*\*Codex instruction limit:\*\* ~\/\.codex\/config\.toml: put back to the earlier value; Codex load check: verified/);
  assert.deepEqual(fs.readFileSync(rules.claude), settings, 'other app settings stay byte for byte');
  assert.equal(owner({ rules: rules.factory }).plan().nothing, true);
});

test('Codex settings: a config.toml Toolkit created for the line is deleted, and damaged markers are listed and left alone', t => {
  const w = world(t);
  const probes = [];
  const rules = realRules(w, probes);
  fs.writeFileSync(rules.codex, `${limitBlock('none')}\n`);
  const plan = owner({ rules: rules.factory }).plan();
  assert.deepEqual(plan.codex_settings, { file: '~/.codex/config.toml', action: 'delete-file', previous: 'none' });
  assert.match(removal.describePlan(plan).join('\n'), /- \*\*Codex instruction limit:\*\* ~\/\.codex\/config\.toml, which Toolkit created for its project_doc_max_bytes line alone/);
  assert.equal(plan.nothing, false);
  const result = owner({ rules: rules.factory }).apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(fs.existsSync(rules.codex), false);
  assert.equal(result.codex_settings.result, 'deleted-file');
  const damaged = `model = "example"\n${limitBlock('none')}\n# AI-AGENT-TOOLKIT:global-rules:END PROJECT-DOC-MAX-BYTES\n`;
  fs.writeFileSync(rules.codex, damaged);
  const held = owner({ rules: rules.factory }).plan();
  assert.equal(held.codex_settings.action, 'held');
  assert.match(removal.describePlan(held).join('\n'), /\*\*Kept\*\*\n- \*\*Codex instruction limit:\*\* ~\/\.codex\/config\.toml: left alone, the Toolkit markers are not one intact pair/);
  const after = owner({ rules: rules.factory }).apply(held.code);
  assert.equal(fs.readFileSync(rules.codex, 'utf8'), damaged);
  assert.equal(after.codex_settings, null);
  assert.equal(after.held_codex_settings.action, 'held');
});

// The plan said the damaged Codex line is left alone; removing the rules blocks must not turn that
// planned hold into a failure or print the Codex line twice.
test('Codex settings: damaged markers left alone while the rules blocks go is the planned outcome, shown once', t => {
  const w = world(t);
  const rules = realRules(w, []);
  const damaged = `model = "example"\n${limitBlock('none')}\n# AI-AGENT-TOOLKIT:global-rules:END PROJECT-DOC-MAX-BYTES\n`;
  fs.writeFileSync(rules.codex, damaged);
  const plan = owner({ rules: rules.factory }).plan();
  assert.equal(plan.codex_settings.action, 'held');
  assert.ok(plan.rules.some(file => file.action === 'remove'), JSON.stringify(plan.rules));
  const result = owner({ rules: rules.factory }).apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.codex_settings, null);
  const text = removal.describeResult(result).join('\n');
  assert.equal((text.match(/Codex instruction limit/g) || []).length, 1, text);
  assert.match(text, /\*\*Toolkit removal done\*\*/);
  assert.equal(fs.readFileSync(rules.codex, 'utf8'), damaged);
});

// ---- The other parts: app settings, helper agent files, skill copies and the Toolkit folder ----
const parts = require('../scripts/toolkit-remove-parts.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');
const { ClaudeSubagentDepthSetting } = require('../scripts/toolkit-claude-subagent-depth.cjs');
const { canonicalPath } = require('../scripts/toolkit-canonical-path.cjs');
const { OfficialN8nSkills } = require('../scripts/toolkit-n8n-official-skills.cjs');
const { CLAUDE_MARKER, CODEX_MARKER } = require('../scripts/toolkit-helper-preset-retirement.cjs');
const REPO_ROOT = path.resolve(__dirname, '..', '..');

// A home with everything a full setup leaves behind, built through the owning modules where they run offline.
function fullHome(t) {
  const home = tempHome(t);
  const environment = { CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
  const control = path.join(home, '.ai-agent-toolkit', 'agent-control');
  const depth = new ClaudeSubagentDepthSetting({ environment, controlRoot: control });
  fs.mkdirSync(environment.CLAUDE_CONFIG_DIR, { recursive: true });
  // Toolkit no longer writes its subagent depth value, so the state an older setup run left is written directly:
  // the value in the settings file and the record that Toolkit wrote it (it created the env object, not the file).
  const settingsFile = path.join(environment.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.writeFileSync(settingsFile, '{\n  "theme": "dark",\n  "env": {\n    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "1"\n  }\n}\n');
  fs.mkdirSync(control, { recursive: true });
  fs.writeFileSync(path.join(control, 'claude-subagent-depth.json'), `${JSON.stringify({ schema: 'ai-agent-toolkit.claude-subagent-depth.v2', entries: { [canonicalPath(settingsFile)]: { settings_path: settingsFile, value: '1', created_env: true, created_file: false } } }, null, 2)}\n`);
  assert.equal(depth.inspect().state, 'toolkit-one-layer');
  const { ClaudeUserSettings } = require('../scripts/toolkit-claude-user-settings.cjs');
  new ClaudeUserSettings({ environment, controlRoot: control }).apply({ attribution: 'enable' });
  const agents = { claude: path.join(environment.CLAUDE_CONFIG_DIR, 'agents'), codex: path.join(environment.CODEX_HOME, 'agents') };
  fs.mkdirSync(agents.claude, { recursive: true }); fs.mkdirSync(agents.codex, { recursive: true });
  fs.writeFileSync(path.join(agents.claude, 'toolkit-g0.md'), `---\nname: toolkit-g0\n---\n${CLAUDE_MARKER}\n`);
  fs.writeFileSync(path.join(agents.claude, 'my-reviewer.md'), '---\nname: my-reviewer\n---\nMine.\n');
  fs.writeFileSync(path.join(agents.codex, 'toolkit-g1.toml'), `${CODEX_MARKER}\nname = "toolkit-g1"\n`);
  const n8n = new OfficialN8nSkills({ toolkitRoot: REPO_ROOT, host: 'claude-code', homeDir: home });
  assert.ok(n8n.install().copied.length > 0);
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'my-skill'), { recursive: true });
  const folder = path.join(home, '.ai-agent-toolkit');
  for (const file of ['source/repo/README.md', 'current/state.json', 'user-state/tmp/scrap.txt', 'env/manifest.json', 'backups/global-rules/a.md', 'agent-control/backups/claude-settings/b.json', 'agent-control/profile.json', 'antigravity-refresh/source.json', 'antigravity-refresh/update.lock', 'notes/mine.txt', 'recovery-identities/r.json',
    // The bridge's short-lived lock and staging leftovers.
    'update.lock.recovery', 'update.lock.recovery.claim-0123456789abcdef', 'update.lock.displaced.01234567-89ab-cdef-0123-456789abcdef', '.staging-01234567-89ab-cdef-0123-456789abcdef/x',
    '.toolkit-staging-generation-01234567-89ab-cdef-0123-456789abcdef.json', '.current.backup-123-456/x',
    // The update records the bridge keeps beside its hub snapshot.
    'remote-check.json', 'agent-rules-notices.json', 'hook-skips.json', 'update.readers/123-abc', 'update.lock', 'update.tree-moving',
    // One of them as a run that was cut off left it.
    'remote-check.json.123.01234567-89ab-cdef-0123-456789abcdef.tmp']) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), 'x');
  }
  const installed = { 'claude-code': true, codex: false };
  const delegation = { calls: [], RUNTIMES: { UNKNOWN: 'unknown', V1: 'v1', V2: 'v2' }, owned: true,
    inspectCodexDelegationConfig() { return this.owned ? { ownership: 'toolkit-managed-v2', helper_count: 2 } : { ownership: 'none', status: 'unconfigured' }; },
    removeCodexDelegation(file, options) { this.calls.push([file, options]); this.owned = false; return { status: 'removed', changed: true }; } };
  const list = [new parts.ClaudeDepthPart({ environment: { ...environment, AI_AGENT_TOOLKIT_CONTROL_ROOT: control }, home }),
    new parts.ClaudeUserSettingsPart({ environment: { ...environment, AI_AGENT_TOOLKIT_CONTROL_ROOT: control }, home }),
    new parts.CodexHelperLimitPart({ environment, home, delegation }), new parts.HelperAgentFilesPart({ environment, home }),
    new parts.SkillCopiesPart({ environment, home, toolkitRoot: REPO_ROOT }), new parts.ToolkitFolderPart({ home, environment, plugins: () => installed })];
  const make = (options = {}) => new removal.ToolkitRemoval({ parts: list, plugins: () => installed, ...options });
  return { home, environment, depth, agents, folder, installed, delegation, make };
}

test('full removal: settings, helper files and skill copies go after the OK; the folder waits for the plugins, then goes keeping only the key list, the recovery records and the last removal\'s backup', t => {
  const h = fullHome(t);
  const plan = h.make().plan();
  const text = removal.describePlan(plan).join('\n');
  const [screen, agent] = text.split(removal.AGENT_LINE);
  assert.equal(plan.nothing, false);
  assert.deepEqual(plan.plugins, ['claude-code']);
  assert.match(screen, /^\*\*Remove Toolkit from this computer\*\*\n\n\*\*From:\*\* every app on this computer\.\n\n\*\*Removed\*\*\n- \*\*Plugin:\*\* AI Agent Toolkit in Claude Code, uninstalled after your yes\n/);
  assert.match(screen, /- \*\*Claude Code subagent limit:\*\* CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH in ~\/\.claude\/settings\.json \(Toolkit's value; Claude Code goes back to its default\)/);
  // The owner's wording for the attribution setting setup turned on.
  assert.match(screen, /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*No AI credit in commits:\*\* a Claude Code setting setup turned on; change it in ~\/\.claude\/settings\.json\n/);
  assert.doesNotMatch(screen, /Claude Code settings from setup/, 'no other setting from setup is set here');
  assert.match(screen, /- \*\*Codex helper limit:\*\* Toolkit's block in ~\/\.codex\/config\.toml \(2 helpers; Codex may then use its own higher default\)/);
  assert.match(screen, /- \*\*Helper agents:\*\* ~\/\.claude\/agents\/toolkit-g0\.md and ~\/\.codex\/agents\/toolkit-g1\.toml\n/);
  assert.doesNotMatch(screen, /my-reviewer|my-skill/);
  // Long lists fold into a count; --full unfolds them, and the code stays the same.
  assert.match(screen, /- \*\*Skill copies:\*\* \d+ skill folders Toolkit copied in ~\/\.claude\/skills \(full list on request\)/);
  assert.match(screen, /- \*\*Toolkit folder:\*\* ~\/\.ai-agent-toolkit: the Toolkit checkout, its records and locks, and \d+ older backup files of Toolkit's own \(\d+ items, full list on request\); it goes last, once no Toolkit plugin or Toolkit permission line is left/);
  assert.match(screen, /- \*\*Your key list:\*\* ~\/\.ai-agent-toolkit\/env: the keys themselves stay in the credential store/);
  assert.match(screen, /- \*\*Recovery records:\*\* ~\/\.ai-agent-toolkit\/recovery-identities: the evidence of outside resources checked before a live change/);
  assert.match(screen, /- \*\*Not Toolkit's:\*\* ~\/\.ai-agent-toolkit\/notes\n/);
  assert.match(screen, /- \*\*This removal's backup:\*\* ~\/\.ai-agent-toolkit\/backups\/remove-toolkit, the copies of the files this removal changes/);
  assert.match(agent, /The full lists, when the owner asks: run plan --app all --full\./);
  const full = removal.describePlan(plan, { full: true }).join('\n');
  assert.match(full, /- \*\*Skill copies:\*\*\n  - ~\/\.claude\/skills\//);
  assert.match(full, /  - ~\/\.ai-agent-toolkit\/agent-control \(\d+ older backup files? of Toolkit's own\)\n/);
  assert.match(full, /  - ~\/\.ai-agent-toolkit\/backups \(1 older backup file of Toolkit's own\)\n/);
  assert.match(full, /  - ~\/\.ai-agent-toolkit\/antigravity-refresh\n/);
  for (const name of ['remote-check.json', 'agent-rules-notices.json', 'hook-skips.json', 'update.readers', 'update.lock', 'update.lock.recovery', 'update.tree-moving', 'source', 'current', 'user-state',
    'update.lock.recovery.claim-0123456789abcdef', 'update.lock.displaced.01234567-89ab-cdef-0123-456789abcdef', '.staging-01234567-89ab-cdef-0123-456789abcdef',
    '.toolkit-staging-generation-01234567-89ab-cdef-0123-456789abcdef.json', '.current.backup-123-456', 'remote-check.json.123.01234567-89ab-cdef-0123-456789abcdef.tmp']) assert.ok(full.includes(`  - ~/.ai-agent-toolkit/${name}\n`), name);
  assert.doesNotMatch(full, /The full lists/);
  // The plugin uninstall lines are the agent's own step, never on the owner's screen.
  assert.doesNotMatch(screen, /`claude plugin|codex plugin|--confirm|[a-f0-9]{64}/);
  assert.match(agent, /- After the owner's yes, first:\n  - Uninstall the Claude Code plugin: `claude plugin uninstall ai-agent-toolkit@ai-agent-toolkit-local`, then `claude plugin marketplace remove ai-agent-toolkit-local`\. Without its command line, ask the owner to type \/plugin, open AI Agent Toolkit and choose Uninstall\./);
  assert.doesNotMatch(agent, /codex plugin remove/);
  // The plugin state is not in the code: the agent uninstalls between plan and apply.
  h.installed['claude-code'] = false;
  assert.equal(h.make().plan().code, plan.code);
  h.installed['claude-code'] = true;
  const first = h.make().apply(plan.code);
  assert.equal(first.ok, true, JSON.stringify(first));
  const settings = JSON.parse(fs.readFileSync(path.join(h.environment.CLAUDE_CONFIG_DIR, 'settings.json'), 'utf8'));
  assert.deepEqual(settings, { theme: 'dark', attribution: false }, 'the depth limit goes; the attribution preference stays');
  assert.equal(h.delegation.calls.length, 1);
  assert.equal(h.delegation.calls[0][1].approveCapacityResetRisk, true);
  assert.deepEqual(fs.readdirSync(h.agents.claude), ['my-reviewer.md']);
  assert.deepEqual(fs.readdirSync(h.agents.codex), []);
  assert.deepEqual(fs.readdirSync(path.join(h.home, '.claude', 'skills')), ['my-skill']);
  assert.ok(fs.existsSync(path.join(h.folder, 'source', 'repo', 'README.md')), 'the folder waits while a plugin is installed');
  assert.equal(first.folder_kept, true);
  const after = removal.describeResult(first).join('\n');
  const [closing, steps] = after.split(removal.AGENT_LINE);
  assert.match(closing, /- \*\*Toolkit folder:\*\* ~\/\.ai-agent-toolkit: the Claude Code plugin is still installed and reads its records there/);
  assert.match(closing, /\*\*Next\*\*\n- \*\*Still to do:\*\* the Toolkit plugin is still installed in Claude Code, so the Toolkit folder stays\. Once it is uninstalled, say `remove toolkit` again to remove the folder/);
  assert.doesNotMatch(closing, /`claude plugin|node "/);
  assert.match(steps, /- Uninstall the Claude Code plugin: `claude plugin uninstall/);
  assert.match(steps, /the skill is gone, run: node "[^"]*toolkit-remove\.cjs" plan --app all/);
  // This removal's backup (the subagent limit's settings copy) was gathered although the folder stays.
  const gathered = fs.readdirSync(path.join(h.folder, 'backups', 'remove-toolkit'));
  assert.equal(gathered.length, 1);
  assert.ok(fs.readdirSync(path.join(h.folder, 'backups', 'remove-toolkit', gathered[0], 'agent-control', 'claude-settings')).length > 0);
  // Once the plugin is gone, a second run lists only the folder and removes Toolkit's entries; it saves
  // no backup of its own, so the last removal's backup stays and every older one goes.
  h.installed['claude-code'] = false;
  const second = h.make().plan();
  assert.deepEqual(second.parts.filter(part => part.items.some(item => item.action === 'remove')).map(part => part.key), ['toolkit_folder']);
  assert.match(removal.describePlan(second).join('\n'), /- \*\*The last removal's backup:\*\* ~\/\.ai-agent-toolkit\/backups\/remove-toolkit\n/);
  const done = h.make().apply(second.code);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(done.folder_kept, false);
  assert.deepEqual(fs.readdirSync(h.folder).sort(), ['backups', 'env', 'notes', 'recovery-identities']);
  assert.deepEqual(fs.readdirSync(path.join(h.folder, 'backups')), ['remove-toolkit']);
  assert.deepEqual(fs.readdirSync(path.join(h.folder, 'backups', 'remove-toolkit')), gathered);
  assert.equal(fs.readFileSync(path.join(h.folder, 'env', 'manifest.json'), 'utf8'), 'x');
  assert.equal(fs.readFileSync(path.join(h.folder, 'recovery-identities', 'r.json'), 'utf8'), 'x');
  const last = removal.describeResult(done).join('\n');
  assert.match(last, /- \*\*New session:\*\* start a new session in each app/);
  // The closing line for older backups says whose they are, as the plan does (G2 of PR 1552, delta L1).
  const backupsGone = done.parts.find(part => part.key === 'toolkit_folder').results.find(item => item.what === '~/.ai-agent-toolkit/backups');
  assert.match(backupsGone.reason, /^\d+ older backup files? of Toolkit's own$/);
  assert.equal(h.make().plan().nothing, true);
});

// Owner decision INT-TK421-1364: a full removal leaves only the key list, the recovery records and
// this removal's backup, which replaces the last removal's.
test('the Toolkit folder: a removal that saves a backup replaces the last removal\'s and every older backup goes', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  for (const file of ['backups/remove-toolkit/2026-01-01T00-00-00-000Z/old.json', 'backups/global-rules/2026-01-01T00-00-00-000Z/AGENTS.md', 'agent-control/backups/claude-settings/s.json', 'env/manifest.json', 'source/x'])
    { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), 'old'); }
  const writer = { key: 'writer', title: 'Writer', plan: () => [{ what: 'a setting', action: 'remove', backup: true }],
    apply: () => { const file = path.join(folder, 'backups', 'global-rules', '2026-11-26T00-00-00-000Z', 'AGENTS.md'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'new'); return [{ what: 'a setting', result: 'removed' }]; } };
  const folderPart = new parts.ToolkitFolderPart({ home, plugins: () => ({}), now: () => new Date('2026-11-26T12:00:00Z') });
  const make = () => new removal.ToolkitRemoval({ parts: [writer, folderPart], plugins: () => ({}) });
  const plan = make().plan();
  const items = plan.parts.find(part => part.key === 'toolkit_folder').items;
  assert.deepEqual(items.filter(item => item.action === 'remove').map(item => [item.what, item.older || 0]),
    [['~/.ai-agent-toolkit/agent-control', 1], ['~/.ai-agent-toolkit/backups', 2], ['~/.ai-agent-toolkit/source', 0]]);
  assert.deepEqual(items.filter(item => item.action === 'save').map(item => item.label), ["This removal's backup"]);
  assert.equal(items.some(item => item.label === "The last removal's backup"), false, 'it is replaced, so it is not listed as kept');
  const result = make().apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(treeOf(folder), {
    [path.join('backups', 'remove-toolkit', '2026-11-26T12-00-00-000Z', 'global-rules', '2026-11-26T00-00-00-000Z', 'AGENTS.md')]: Buffer.from('new').toString('hex'),
    [path.join('env', 'manifest.json')]: Buffer.from('old').toString('hex'),
  });
  assert.match(removal.describeResult(result).join('\n'), /- \*\*This removal's backup:\*\* ~\/\.ai-agent-toolkit\/backups\/remove-toolkit\n/);
});

// Owner decision INT-TK421-1364: an MCP server whose key helper runs from the Toolkit folder is named
// only when this removal deletes that helper, and the closing lines say how to connect it again.
test('MCP servers: named only when the removal deletes their key helper; the closing lines say how to reconnect, and their settings stay', t => {
  const home = tempHome(t);
  const environment = { CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
  const script = path.join(home, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit', 'repo', 'scripts', 'toolkit-env.cjs');
  fs.mkdirSync(path.dirname(script), { recursive: true }); fs.writeFileSync(script, '');
  const claudeJson = path.join(home, '.claude.json');
  fs.writeFileSync(claudeJson, JSON.stringify({ mcpServers: { github: { type: 'http', url: 'https://example.test/mcp', headersHelper: `node "${script}" header GITHUB_TOKEN` } } }));
  const before = fs.readFileSync(claudeJson);
  const installed = { 'claude-code': false, codex: true };
  const make = app => {
    const folder = new parts.ToolkitFolderPart({ home, environment, plugins: () => installed });
    return new removal.ToolkitRemoval({ app, parts: [folder, new parts.McpKeyHelpersPart({ environment, home, folder })], plugins: () => installed });
  };
  // Codex still has Toolkit, so a Claude Code removal keeps the folder and the helper: no MCP line.
  assert.doesNotMatch(removal.describePlan(make('claude-code').plan()).join('\n'), /MCP|github/);
  installed.codex = false;
  const plan = make('all').plan();
  assert.match(removal.describePlan(plan).join('\n'), /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*MCP servers:\*\* github \(Claude Code\) keeps its settings and key, but its key helper runs from the Toolkit folder, which goes; the closing lines say how to connect it again\n/);
  const result = make('all').apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  const closing = removal.describeResult(result).join('\n');
  assert.match(closing, /\*\*Next\*\*\n- \*\*Reconnect MCP servers:\*\* github \(Claude Code\) keeps its settings and key, but lost the key helper with the Toolkit folder\. To use it again, give it its key another way \(in its own settings or the service's sign-in\), or say `setup toolkit` and then `toolkit env`/);
  assert.doesNotMatch(closing.split('**Next**')[0], /github/, 'named once, in the closing lines');
  assert.deepEqual(fs.readFileSync(claudeJson), before, 'its settings stay byte for byte');
});

// G2 round 1 M1 (PR 1552): the backups other Toolkit features keep for the owner are the owner's data,
// not Toolkit's rebuildable copies: the retired ~/.codex/.env (toolkit env says it never deletes it), the
// feeder backups `toolkit env revoke --feeders` restores from (the kept env record points at them),
// memory tidy's backups (its restore reads them) and the texts of the owner's scheduled tasks (#2068 row 60). A full removal keeps and names them.
test('the Toolkit folder: a full removal keeps the backups Toolkit holds for the owner, names them, and revoke still finds its feeder backup', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  const feederBackup = path.join(folder, 'backups', 'env-feeders', '2026-11-02T00-00-00-000Z-github');
  const owned = {
    'backups/env-retire-2026-11-01T00-00-00-000Z/codex.env': '# my own note about the staging key\nEXAMPLE_TOKEN=fake-value-for-test\n',
    'backups/env-feeders/2026-11-02T00-00-00-000Z-github/claude-code-github.json': JSON.stringify({ server: 'github', entry: { type: 'http', url: 'https://example.test/mcp' } }),
    'backups/memory-tidy/folder-1/preview-abc/MEMORY.md': '- [A note](a.md) - owner memory\n',
    'backups/scheduled-tasks/2026-11-03T00-00-00-000Z-sweep.json': JSON.stringify({ id: 'sweep', name: 'Sweep', text: 'my own task text' }),
    'env/manifest.json': JSON.stringify({ bindings: [{ harness: 'claude-code', server: 'github', name: 'GITHUB_TOKEN', backup: feederBackup }] }),
  };
  for (const [file, text] of Object.entries({ ...owned, 'backups/global-rules/2026-01-01T00-00-00-000Z/AGENTS.md': 'old', 'source/repo/README.md': 'x' }))
    { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), text); }
  const make = () => new removal.ToolkitRemoval({ parts: [new parts.ToolkitFolderPart({ home, plugins: () => ({}) })], plugins: () => ({}) });
  const plan = make().plan();
  const screen = removal.describePlan(plan).join('\n').split(removal.AGENT_LINE)[0];
  assert.match(screen, /- \*\*Toolkit folder:\*\* ~\/\.ai-agent-toolkit: the Toolkit checkout, and 1 older backup file of Toolkit's own; it goes last/);
  assert.match(screen, /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*Your old Codex \.env:\*\* ~\/\.ai-agent-toolkit\/backups\/env-retire-2026-11-01T00-00-00-000Z: the file toolkit env moved there; it may be your only copy of its comment lines\n/);
  assert.match(screen, /- \*\*Key connection backups:\*\* ~\/\.ai-agent-toolkit\/backups\/env-feeders: the MCP settings toolkit env changed, which `toolkit env` can put back\n/);
  assert.match(screen, /- \*\*Memory tidy backups:\*\* ~\/\.ai-agent-toolkit\/backups\/memory-tidy: your memory notes from before a tidy, which memory tidy can put back\n/);
  assert.match(screen, /- \*\*Scheduled task texts:\*\* ~\/\.ai-agent-toolkit\/backups\/scheduled-tasks: your own task texts from before a takeover corrected them, one file for each; it may be your only copy\n/);
  const result = make().apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  for (const [file, text] of Object.entries(owned)) assert.equal(fs.readFileSync(path.join(folder, file), 'utf8'), text, file);
  assert.equal(fs.existsSync(path.join(folder, 'backups', 'global-rules')), false, "Toolkit's own older backups go");
  assert.equal(fs.existsSync(path.join(folder, 'source')), false);
  // The route the closing lines give (`setup toolkit`, then `toolkit env`) still finds the feeder backup.
  const { ClaudeCodeFeeder } = require('../scripts/toolkit-env-feeders.cjs');
  const restored = [];
  const feeder = new ClaudeCodeFeeder({ home, claudeJson: path.join(home, '.claude.json'), claudeCommand: 'claude-not-run', spawn: (...call) => { restored.push(call); return { status: 0, stdout: '', stderr: '' }; } });
  assert.doesNotThrow(() => { try { feeder.revoke({ harness: 'claude-code', server: 'github', name: 'GITHUB_TOKEN', backup: feederBackup }); } catch (error) { if (/backup[^\n]*missing/i.test(error.message)) throw error; } });
  assert.equal(make().plan().nothing, true, 'a second run finds nothing: the owner\'s backups are not Toolkit\'s to remove');
});

// G2 round 1 L1: the folded folder line names what actually goes.
test('the Toolkit folder: the folded line names only what goes', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  for (const file of ['backups/global-rules/2026-01-01T00-00-00-000Z/AGENTS.md', 'env/manifest.json']) { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), 'x'); }
  const plan = new removal.ToolkitRemoval({ parts: [new parts.ToolkitFolderPart({ home, plugins: () => ({}) })], plugins: () => ({}) }).plan();
  const line = removal.describePlan(plan).find(entry => entry.startsWith('- **Toolkit folder:**'));
  assert.equal(line, "- **Toolkit folder:** ~/.ai-agent-toolkit: 1 older backup file of Toolkit's own; it goes last, once no Toolkit plugin or Toolkit permission line is left");
});

// G2 round 1 L3: a one-app removal while another app keeps Toolkit gathers its own backup too, so a
// later last-app removal that saves none keeps the whole of it as the last removal's backup.
test('the Toolkit folder: a one-app removal gathers its backup, and a later removal that saves none keeps all of it', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  fs.mkdirSync(path.join(folder, 'source'), { recursive: true }); fs.writeFileSync(path.join(folder, 'source', 'x'), 'x');
  const installed = { 'claude-code': true, codex: true };
  let stamp = 0;
  const writer = { key: 'writer', title: 'Writer', app: 'codex', plan: () => (installed.codex ? [{ what: 'a Codex setting', action: 'remove', backup: true }] : []),
    apply: () => { for (const dir of ['global-rules', 'codex-delegation']) { const file = path.join(folder, 'backups', dir, `b${stamp}`, 'f.txt'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, dir); } stamp += 1; installed.codex = false; return [{ what: 'a Codex setting', result: 'removed' }]; } };
  const make = app => new removal.ToolkitRemoval({ app, parts: [writer, new parts.ToolkitFolderPart({ home, plugins: () => installed, now: () => new Date('2026-11-26T00:00:00Z') })], plugins: () => installed });
  const first = make('codex');
  const plan = first.plan();
  assert.equal(first.apply(plan.code).ok, true);
  assert.deepEqual(Object.keys(treeOf(path.join(folder, 'backups'))).sort(), [path.join('remove-toolkit', '2026-11-26T00-00-00-000Z', 'codex-delegation', 'b0', 'f.txt'), path.join('remove-toolkit', '2026-11-26T00-00-00-000Z', 'global-rules', 'b0', 'f.txt')].sort(), 'gathered although the folder stays for Claude Code');
  installed['claude-code'] = false;
  const last = make('all');
  const result = last.apply(last.plan().code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(Object.keys(treeOf(path.join(folder, 'backups'))).length, 2, 'the last removal\'s backup stays whole');
});

// G2 round 1 M2: when the folder waits for a plugin that was not uninstalled, the closing lines say the
// folder stays and why, and say nothing that is no longer true (the MCP helper going, nothing left).
test('closing lines: a folder that waits for a plugin is named with its reason, and the MCP server keeps its key helper until then', t => {
  const home = tempHome(t);
  const environment = { CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
  const script = path.join(home, '.ai-agent-toolkit', 'source', 'repo', 'scripts', 'toolkit-env.cjs');
  fs.mkdirSync(path.dirname(script), { recursive: true }); fs.writeFileSync(script, '');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { github: { type: 'http', url: 'https://example.test/mcp', headersHelper: `node "${script}" header GITHUB_TOKEN` } } }));
  const installed = { 'claude-code': true, codex: false };
  const make = () => { const folder = new parts.ToolkitFolderPart({ home, environment, plugins: () => installed }); return new removal.ToolkitRemoval({ parts: [folder, new parts.McpKeyHelpersPart({ environment, home, folder })], plugins: () => installed }); };
  const plan = make().plan();
  const result = make().apply(plan.code);
  assert.equal(result.folder_kept, true);
  const closing = removal.describeResult(result).join('\n').split(removal.AGENT_LINE)[0];
  assert.match(closing, /^\*\*Toolkit removal: the Toolkit folder stays for now\*\*\n/);
  assert.doesNotMatch(closing, /Nothing of Toolkit's was left to remove|which goes|Reconnect|New session/);
  assert.match(closing, /- \*\*Toolkit folder:\*\* ~\/\.ai-agent-toolkit: the Claude Code plugin is still installed and reads its records there\n/);
  assert.match(closing, /- \*\*MCP servers:\*\* github \(Claude Code\): its key helper stays until the Toolkit folder goes\n/);
  assert.match(closing, /- \*\*Still to do:\*\* the Toolkit plugin is still installed in Claude Code, so the Toolkit folder stays\. Once it is uninstalled, say `remove toolkit` again to remove the folder/);
});

// PR 1818 G2 L2: the kept flag comes from the folder part's kept result, not from its reason, so a
// kept folder with a reason the closing lines do not know still says the folder stays, and the agent
// still gets the general next step.
test('closing lines: a kept Toolkit folder with no known wait still reads as kept, with the general next step', () => {
  const folder = { key: 'toolkit_folder', title: 'Toolkit folder', plan: () => [{ what: '~/.ai-agent-toolkit', action: 'remove' }],
    apply: () => [{ what: '~/.ai-agent-toolkit', result: 'kept', reason: 'a later reason this build does not name' }] };
  const make = () => new removal.ToolkitRemoval({ parts: [folder], plugins: () => ({}) });
  const result = make().apply(make().plan().code);
  assert.equal(result.folder_kept, true, JSON.stringify(result));
  assert.equal('folder_wait' in result, false);
  const [closing, steps] = removal.describeResult(result).join('\n').split(removal.AGENT_LINE);
  assert.match(closing, /^\*\*Toolkit removal: the Toolkit folder stays for now\*\*\n/);
  assert.match(closing, /- \*\*Still to do:\*\* the Toolkit folder stays for the reason under Kept\./);
  assert.doesNotMatch(closing, /New session/);
  assert.match(steps, /- Once the reason on the folder line under Kept is resolved and the owner says `remove toolkit` again, run: node "[^"]*toolkit-remove\.cjs" plan --app all/);
});

test('the Toolkit folder: an older backup that changes after the plan read is not deleted, and apply without its own plan read removes nothing', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  const file = path.join(folder, 'backups', 'claude-settings', 'a.json');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'old');
  const part = new parts.ToolkitFolderPart({ home, plugins: () => ({}) });
  assert.throws(() => part.apply([{ what: '~/.ai-agent-toolkit/backups', action: 'remove' }]), /not read before its removal/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  const items = part.plan();
  fs.writeFileSync(file, 'rewritten after the plan');
  part.apply(items);
  // A file that changed is this removal's own: it is gathered, never deleted.
  assert.deepEqual(Object.values(treeOf(folder)), [Buffer.from('rewritten after the plan').toString('hex')]);
});

// Rules for the harnesses the removal asks for, so a one-app removal is seen to leave the other app's file.
function scopedRules() {
  const asked = [];
  const states = { 'claude-code': 'current', codex: 'current', antigravity: 'current' };
  const factory = (only = null) => {
    asked.push(only);
    const harnesses = only || Object.keys(states);
    const files = () => harnesses.map(harness => ({ harness, file: `~/${harness}/rules.md`, display: `~/${harness}/rules.md`, state: states[harness] }));
    return { check: () => ({ files: files() }),
      remove() { const out = files().map(file => ({ ...file, action: file.state === 'current' ? 'removed' : 'absent' })); for (const harness of harnesses) states[harness] = 'absent'; return { files: out }; } };
  };
  return { factory, asked, states };
}

test('removal from Codex only, while Claude Code keeps Toolkit: nothing of Claude Code or shared is touched', t => {
  const h = fullHome(t);
  h.installed.codex = true;
  const rules = scopedRules();
  const make = () => h.make({ app: 'codex', rules: rules.factory });
  const plan = make().plan();
  const text = removal.describePlan(plan).join('\n');
  assert.equal(plan.app, 'codex');
  assert.deepEqual(plan.kept_for, ['claude-code']);
  assert.deepEqual(plan.plugins, ['codex'], 'only the Codex plugin lines');
  assert.deepEqual(plan.rules.map(file => file.harness), ['codex'], "only Codex's global rules file");
  // Antigravity's file is only read, so the kept line can name it.
  assert.deepEqual(rules.asked, [['codex'], ['antigravity']]);
  assert.match(text, /\*\*From:\*\* Codex only\.\n/);
  assert.match(text, /^- \*\*Shared parts:\*\* Antigravity's global rules and the Toolkit folder stay, because Claude Code still has the Toolkit plugin$/m);
  assert.match(text, /- \*\*Helper agents:\*\* ~\/\.codex\/agents\/toolkit-g1\.toml\n/);
  assert.match(text, /- \*\*Codex helper limit:\*\* /);
  assert.doesNotMatch(text, /\.claude\/|claude plugin|Claude Code subagent limit|\*\*Toolkit folder:\*\*|MCP servers/);
  const result = make().apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(h.depth.inspect().state, 'toolkit-one-layer', "Claude Code's subagent limit stays");
  assert.ok(fs.existsSync(path.join(h.agents.claude, 'toolkit-g0.md')), "Claude Code's helper file stays");
  assert.deepEqual(fs.readdirSync(h.agents.codex), []);
  assert.ok(fs.readdirSync(path.join(h.home, '.claude', 'skills')).length > 1, "Claude Code's skill copies stay");
  assert.ok(fs.existsSync(path.join(h.folder, 'source', 'repo', 'README.md')), 'the Toolkit folder stays');
  assert.deepEqual(rules.states, { 'claude-code': 'current', codex: 'absent', antigravity: 'current' });
  assert.equal(h.delegation.calls.length, 1);
});

test('removal from Codex only, with no other app keeping Toolkit: the shared parts go too, never Claude Code\'s own', t => {
  const h = fullHome(t);
  h.installed['claude-code'] = false;
  const rules = scopedRules();
  const plan = h.make({ app: 'codex', rules: rules.factory }).plan();
  assert.deepEqual(plan.kept_for, []);
  assert.deepEqual(rules.asked, [['codex', 'antigravity']]);
  const text = removal.describePlan(plan).join('\n');
  assert.match(text, /- \*\*Toolkit folder:\*\* ~\/\.ai-agent-toolkit: [^\n]*it goes last, once no Toolkit plugin or Toolkit permission line is left/);
  assert.match(text, /\*\*From:\*\* Codex only; no other app has the Toolkit plugin, so the shared parts below go too\./);
  assert.doesNotMatch(text, /\.claude\/agents|Claude Code subagent limit|\.claude\/skills/);
});

test('full removal: a Claude Code subagent limit you set yourself is listed as kept and left alone', t => {
  const h = fullHome(t);
  const file = path.join(h.environment.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.writeFileSync(file, '{\n  "env": {\n    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "3"\n  }\n}\n');
  const plan = h.make().plan();
  assert.match(removal.describePlan(plan).join('\n'), /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*Claude Code subagent limit:\*\* CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH in ~\/\.claude\/settings\.json: your own value\n/);
  h.make().apply(plan.code);
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "env": {\n    "CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "3"\n  }\n}\n');
});

test('full removal: a helper file that changes after the plan gives a new code, and nothing is removed', t => {
  const h = fullHome(t);
  const plan = h.make().plan();
  fs.writeFileSync(path.join(h.agents.claude, 'toolkit-g0.md'), 'edited by hand, marker gone\n');
  assert.throws(() => h.make().apply(plan.code), /nothing was removed/);
  assert.equal(fs.readFileSync(path.join(h.agents.claude, 'toolkit-g0.md'), 'utf8'), 'edited by hand, marker gone\n');
  assert.ok(fs.existsSync(path.join(h.environment.CLAUDE_CONFIG_DIR, 'settings.json')));
  assert.equal(h.depth.inspect().state, 'toolkit-one-layer');
});

test('full removal: a part that cannot be read is held and the rest of the plan still shows', () => {
  const broken = { key: 'broken', title: 'Broken part', plan() { throw new Error('unreadable'); }, apply() { throw new Error('must not run'); } };
  const plan = new removal.ToolkitRemoval({ parts: [broken] }).plan();
  assert.match(removal.describePlan(plan).join('\n'), /\*\*Kept\*\*\n- \*\*Broken part:\*\* Broken part: left alone, could not be read \(unreadable\)/);
});

// ---- What Toolkit added after the first removal: Codex's setup record, the update reports, the
// recovery records' label, Claude Code's own settings and the n8n Skills plugin left as they are ----
const { CodexSetupJournal } = require('../scripts/setup-codex-toolkit-plugin.cjs');

// A home with Codex's setup journal in the given state ('completed', an unfinished step, or unreadable
// bytes), Toolkit's update reports beside a file of the owner's in a temp folder, and a removal over
// just those parts.
function recordsHome(t, { journal = 'completed', installed = { 'claude-code': false, codex: false } } = {}) {
  const home = tempHome(t);
  const environment = { CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
  const journalFile = new CodexSetupJournal(environment.CODEX_HOME).path;
  fs.mkdirSync(environment.CODEX_HOME, { recursive: true });
  if (journal !== null) fs.writeFileSync(journalFile, journal === 'unreadable' ? '{not json' : JSON.stringify({ status: journal, step: 'marketplace-add' }));
  const reportDir = path.join(home, 'AppData', 'Local', 'Temp', 'ai-agent-toolkit', 'update-reports');
  fs.mkdirSync(reportDir, { recursive: true });
  for (const name of ['toolkit-update-20261120-101500.md', 'toolkit-update-20261120-101500-2.md']) fs.writeFileSync(path.join(reportDir, name), '# report\n');
  const isReport = file => require('../scripts/toolkit-local-bridge.cjs').isUpdateReportPath(file, { reportDir });
  const list = [new parts.CodexSetupJournalPart({ environment, home }), new parts.UpdateReportsPart({ environment, home, reportDir, isReport, plugins: () => installed })];
  const make = (options = {}) => new removal.ToolkitRemoval({ parts: list, plugins: () => installed, ...options });
  return { home, environment, journalFile, reportDir, installed, make };
}

const itemsOf = (plan, key) => plan.parts.find(part => part.key === key)?.items || [];

// One row per scope and state: [journal state, --app, plan action for the journal ('none' when not listed)].
const JOURNAL_ROWS = [
  ['completed', 'codex', 'remove'], ['completed', 'all', 'remove'], ['carried-on', 'all', 'remove'], ['completed', 'claude-code', 'none'],
  ['in-progress', 'codex', 'keep'], ['in-progress', 'all', 'keep'], ['unreadable', 'all', 'keep'], [null, 'all', 'none'],
];
for (const [journal, app, expected] of JOURNAL_ROWS) {
  test(`Codex setup record: a ${journal === null ? 'missing' : journal} journal with --app ${app} is ${expected === 'none' ? 'not listed' : expected === 'remove' ? 'removed' : 'kept as evidence'}`, t => {
    const h = recordsHome(t, { journal });
    const before = journal === null ? null : fs.readFileSync(h.journalFile);
    const plan = h.make({ app }).plan();
    const items = itemsOf(plan, 'codex_setup_journal');
    assert.deepEqual(items.map(item => item.action), expected === 'none' ? [] : [expected]);
    const text = removal.describePlan(plan).join('\n');
    if (expected === 'remove') assert.match(text, /\*\*Removed\*\*\n(- [^\n]+\n)*- \*\*Codex setup record:\*\* ~\/\.codex\/ai-agent-toolkit-setup-journal\.json\n/);
    if (expected === 'keep') assert.match(text, /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*Codex setup record:\*\* ~\/\.codex\/ai-agent-toolkit-setup-journal\.json: it records a setup step that did not finish or cannot be read, so it stays as the evidence of what was attempted/);
    const result = h.make({ app }).apply(plan.code);
    assert.equal(result.ok, true, JSON.stringify(result));
    if (expected === 'remove') assert.equal(fs.existsSync(h.journalFile), false);
    else if (before) assert.deepEqual(fs.readFileSync(h.journalFile), before, 'the journal stays byte for byte');
    assert.equal(h.make({ app }).plan().parts.some(part => part.items.some(item => item.action === 'remove' && part.key === 'codex_setup_journal')), false, 'a second plan has no journal to remove');
  });
}

test('Codex setup record: a step that starts after the plan keeps the journal', t => {
  const h = recordsHome(t);
  const part = new parts.CodexSetupJournalPart({ environment: h.environment, home: h.home });
  const planned = part.plan();
  fs.writeFileSync(h.journalFile, JSON.stringify({ status: 'in-progress', step: 'plugin-add' }));
  assert.deepEqual(part.apply(planned).map(item => item.result), ['kept']);
  assert.ok(fs.existsSync(h.journalFile));
});

test('Codex setup record: a record moved aside is listed and stays, whatever the journal says', t => {
  for (const journal of ['completed', 'in-progress', null]) {
    const h = recordsHome(t, { journal: 'unreadable' });
    const moved = new CodexSetupJournal(h.environment.CODEX_HOME);
    const aside = moved.resolveByReadback(moved.unresolved());
    fs.rmSync(h.journalFile);
    if (journal) fs.writeFileSync(h.journalFile, JSON.stringify({ status: journal }));
    const byHand = moved.asidePath('set-aside'); // the name a refusal prints for a record that can be read
    fs.writeFileSync(byHand, '{}');
    const plan = h.make().plan();
    for (const kind of ['unreadable', 'set-aside']) assert.match(removal.describePlan(plan).join('\n'), new RegExp(`~/\\.codex/ai-agent-toolkit-setup-journal\\.${kind}-[^\\n]+\\.json: an earlier setup record that was moved aside, so it stays`));
    assert.equal(h.make().apply(plan.code).ok, true);
    assert.equal(fs.existsSync(h.journalFile), journal === 'in-progress');
    assert.equal(fs.readFileSync(aside, 'utf8'), '{not json');
    assert.equal(fs.existsSync(byHand), true);
  }
});

// [another app keeps Toolkit, a plugin still installed at apply, expected report result].
const REPORT_ROWS = [
  ['all apps, no plugin left', { app: 'all', installed: {} }, 'removed'],
  ['all apps, a plugin still installed', { app: 'all', installed: { 'claude-code': true } }, 'kept'],
  ['Codex only, while Claude Code keeps Toolkit', { app: 'codex', installed: { 'claude-code': true } }, 'not listed'],
  ['Codex only, no other app keeps Toolkit', { app: 'codex', installed: {} }, 'removed'],
];
for (const [name, { app, installed }, expected] of REPORT_ROWS) {
  test(`update reports: ${name}: ${expected}`, t => {
    const h = recordsHome(t, { installed: { 'claude-code': false, codex: false, ...installed } });
    const plan = h.make({ app }).plan();
    const items = itemsOf(plan, 'update_reports');
    assert.deepEqual(items.map(item => item.action), expected === 'not listed' ? [] : ['remove']);
    if (items.length) assert.match(removal.describePlan(plan).join('\n'), /- \*\*Update reports:\*\* ~\/AppData\/Local\/Temp\/ai-agent-toolkit\/update-reports \(Toolkit's report files; any other file there stays\)/);
    const result = h.make({ app }).apply(plan.code);
    assert.equal(result.ok, true, JSON.stringify(result));
    const left = fs.existsSync(h.reportDir) ? fs.readdirSync(h.reportDir).sort() : null;
    if (expected === 'removed') {
      assert.equal(left, null, 'the folder goes once empty');
      assert.equal(fs.existsSync(path.dirname(h.reportDir)), false, 'and its ai-agent-toolkit parent');
    } else assert.equal(left.length, 2, 'the reports stay');
    if (expected === 'kept') assert.match(removal.describeResult(result).join('\n'), /- \*\*Update reports:\*\* ~\/AppData\/Local\/Temp\/ai-agent-toolkit\/update-reports: the Claude Code plugin is still installed and writes its reports there/);
  });
}

test('update reports: a file that is not a Toolkit report stays, with its folder', t => {
  const h = recordsHome(t);
  fs.writeFileSync(path.join(h.reportDir, 'my-notes.md'), 'mine\n');
  const plan = h.make().plan();
  const result = h.make().apply(plan.code);
  assert.deepEqual(fs.readdirSync(h.reportDir), ['my-notes.md']);
  assert.match(removal.describeResult(result).join('\n'), /update-reports: it still holds files that are not Toolkit reports/);
});

test('the default parts include the Codex setup record and the update reports before the Toolkit folder, and only the MCP report after it', () => {
  const keys = parts.defaultParts({ environment: { CLAUDE_CONFIG_DIR: '/x/.claude', CODEX_HOME: '/x/.codex' }, home: '/x' }).map(part => part.key);
  assert.ok(keys.includes('codex_setup_journal'));
  assert.ok(keys.indexOf('update_reports') < keys.indexOf('toolkit_folder'));
  assert.deepEqual(keys.slice(-2), ['toolkit_folder', 'mcp_key_helpers']);
});

test('the Toolkit folder: recovery records and the key list are kept, never called someone else\'s file', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  for (const file of ['recovery-identities/r.json', 'env/manifest.json']) { fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); fs.writeFileSync(path.join(folder, file), '{}'); }
  const part = new parts.ToolkitFolderPart({ home, plugins: () => ({}) });
  const items = part.plan();
  assert.deepEqual(items, [
    { what: '~/.ai-agent-toolkit/env', action: 'keep', label: 'Your key list', detail: 'the keys themselves stay in the credential store' },
    { what: '~/.ai-agent-toolkit/recovery-identities', action: 'keep', label: 'Recovery records', detail: 'the evidence of outside resources checked before a live change' },
  ]);
  part.apply(items);
  assert.ok(fs.existsSync(path.join(folder, 'recovery-identities', 'r.json')));
  assert.ok(fs.existsSync(path.join(folder, 'env', 'manifest.json')));
});

test('Claude Code settings setup turned on stay byte for byte, and the n8n Skills plugin gets no step', t => {
  const h = fullHome(t);
  const settingsFile = path.join(h.environment.CLAUDE_CONFIG_DIR, 'settings.json');
  const { ClaudeUserSettings } = require('../scripts/toolkit-claude-user-settings.cjs');
  const control = path.join(h.home, '.ai-agent-toolkit', 'agent-control');
  const settings = new ClaudeUserSettings({ environment: h.environment, controlRoot: control });
  settings.apply('enable');
  // Setup's subagent limit is Toolkit's own value, not a Claude Code setting the owner keeps: it is the
  // one settings write removal makes. Taken off first so the file can be compared byte for byte.
  assert.equal(h.depth.apply('disable').changed, true);
  const set = settings.inspect().filter(entry => entry.state === 'toolkit-value').map(entry => entry.id);
  assert.ok(set.length >= 2, `setup turned on ${set.join(', ')}`);
  // The n8n Skills plugin as setup turned it off; Toolkit no longer manages it, so removal leaves it so.
  const pluginsFile = path.join(h.environment.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json');
  fs.mkdirSync(path.dirname(pluginsFile), { recursive: true });
  fs.writeFileSync(pluginsFile, JSON.stringify({ plugins: { 'n8n-skills@n8n-io': [{ scope: 'user' }] } }));
  const before = { settings: fs.readFileSync(settingsFile), plugins: fs.readFileSync(pluginsFile) };
  const plan = h.make().plan();
  const text = removal.describePlan(plan).join('\n');
  const line = text.split('\n').find(entry => entry.startsWith('- **Claude Code settings from setup:** '));
  assert.match(line, /: Claude Code's own settings, so they stay as they are; change them in ~\/\.claude\/settings\.json$/);
  for (const id of set.filter(entry => entry !== 'attribution')) assert.ok(line.includes(`(${id})`), id);
  assert.ok(set.includes('attribution'));
  assert.doesNotMatch(line, /\(attribution\)/);
  assert.ok(text.includes('\n- **No AI credit in commits:** a Claude Code setting setup turned on; change it in ~/.claude/settings.json\n'));
  assert.doesNotMatch(text, /n8n-skills@|plugin enable|preferences you chose/);
  assert.match(text, /\*\*Never touched\*\*\n- Your repositories, your keys \(in the credential store\), other plugins, and every setting, agent, skill and file you made yourself\./);
  assert.match(removal.describePlan(plan, { full: true }).join('\n'), /- \*\*Skill copies:\*\*\n(  - [^\n]+\n)*  - ~\/\.claude\/skills\/n8n-/, 'the copied n8n skills go');
  const result = h.make().apply(plan.code);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(fs.readFileSync(settingsFile), before.settings, 'settings.json is byte for byte as it was');
  assert.deepEqual(fs.readFileSync(pluginsFile), before.plugins, 'the n8n Skills plugin is left as it is');
  assert.equal(fs.readdirSync(path.join(h.home, '.claude', 'skills')).some(name => name.startsWith('n8n-')), false);
});

test('plugin state reads the Claude Code registry and the Codex config and cache', t => {
  const home = tempHome(t);
  const environment = { CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex') };
  assert.deepEqual(parts.pluginState({ environment, home }), { 'claude-code': false, codex: false });
  fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { [parts.PLUGIN_ID]: [{ scope: 'user' }] } }));
  fs.mkdirSync(path.join(home, '.codex', 'plugins', 'cache', parts.MARKETPLACE, 'ai-agent-toolkit'), { recursive: true });
  assert.deepEqual(parts.pluginState({ environment, home }), { 'claude-code': true, codex: false }, 'a cache without the config entry is not an install');
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), `model = "x"\n\n[plugins."${parts.PLUGIN_ID}"]\nenabled = true\n`);
  assert.deepEqual(parts.pluginState({ environment, home }), { 'claude-code': true, codex: true });
});

test('the setup skill routes remove toolkit to the full plan, never the app uninstall tool alone', () => {
  // A Codex session whose plugin cache moved on could not read this skill, saw only its listing, and
  // answered `remove toolkit` with Codex's own plugin uninstall tool, leaving everything else behind.
  const skill = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'toolkit-setup', 'SKILL.md'), 'utf8');
  // The description as hosts show it, without its YAML quotes.
  const description = parseFrontMatter(skill).description;
  assert.ok(description.length <= 1024, `description ${description.length} characters`);
  // Codex desktop lists each skill with only about the first 200 characters of its description, so the
  // remove route has to sit inside them (a 13 November Codex session showed this skill cut at 203).
  const shown = description.slice(0, 195);
  assert.match(shown, /`remove toolkit` \(`toolkit-remove\.cjs plan`, never the app uninstall alone\)/);
  const section = skill.split('## Remove Toolkit from this computer')[1].split('\n## ')[0];
  assert.match(section, /Do this even when the app offers its own plugin uninstall tool \(such as Codex's `uninstall_plugin`\) or the plugin is already gone/);
  assert.match(section, /an app's own uninstall tool may do this step for that app/);
  assert.ok(section.indexOf('toolkit-remove.cjs plan') < section.indexOf('Only after a yes'), 'the plan comes before any uninstall');
  // The owner picks the scope: Codex's remove once reached into Claude Code without asking.
  assert.match(section, /first ask the user whether to remove Toolkit from only this app \(the one you run in\) or from every app on this computer; never pick for them/);
  assert.ok(section.indexOf('every app on this computer') < section.indexOf('toolkit-remove.cjs plan --app'), 'the scope question comes before the plan');
  assert.match(section, /`apply --confirm <plan code> --app <the same app>`/);
  // The app's own uninstall tool is allowed only as a step after the user's yes, never before the plan is shown.
  const afterYes = section.slice(section.indexOf('Only after a yes'));
  assert.equal(section.split("an app's own uninstall tool may do this step").length, 2, 'the allowance appears once');
  assert.match(afterYes.split('. ')[0], /an app's own uninstall tool may do this step for that app/, 'the allowance sits in the step after the yes');
  // Owner test of 26 Nov 2026 ("why code block though"): the plan is shown as ordinary text, and only
  // what sits above the agent's own steps, whose first line the skill names exactly.
  assert.ok(section.includes(`above its \`${removal.AGENT_LINE}\` line exactly as printed, as ordinary text, never in a code block`));
  assert.match(section, /Show apply's closing lines the same way/);
  // G2 1543 L4: the folder keeps only the key list, the recovery records and this removal's backup. Owner
  // decision of 8 Dec 2026: remove toolkit has no scheduled task part, so the shared parts name none.
  assert.doesNotMatch(section, /scheduled task|--include|keeping `env` and the backups/);
  assert.match(section, /the shared parts \(Antigravity's copies, the update reports and the Toolkit folder\)/);
  assert.match(section, /touches no Task Scheduler entry: old Toolkit tasks are deleted by hand in Task Scheduler/);
});

// A secret-shaped value, built at run time so none sits in this file.
const secret = () => ['gh', 'p_', 'A1b2C3d4E5'.repeat(4)].join('');

test('a plan part that fails shows its reason on one plain line, without the secret in it', t => {
  const failing = message => ({ key: 'broken', title: 'Broken part', plan() { throw new Error(message); }, apply() { throw new Error('must not run'); } });
  const shownFor = message => removal.describePlan(new removal.ToolkitRemoval({ parts: [failing(message)] }).plan()).join('\n');
  const shown = shownFor(`token ${secret()}\nrejected`);
  assert.match(shown, /Broken part: left alone, could not be read \(token <hidden> rejected\)/);
  assert.equal(shown.includes(secret()), false);
  assert.match(shownFor('plain\n\treason'), /Broken part: left alone, could not be read \(plain reason\)/);
});

// An unexpected error (not a RemovalError) can carry a path or a token, so plan and apply print only
// the plain line, never the error's own text.
test('an unexpected error during plan or apply prints only the plain line, never its own text', t => {
  const home = tempHome(t);
  const rules = () => ({ check() { throw new Error(`internal detail C:\\Users\\example\\x ${secret()}`); }, remove() { throw new Error('must not run'); } });
  for (const argv of [['plan', '--app', 'all'], ['plan', '--app', 'all', '--json'], ['apply', '--app', 'all', '--confirm', 'a'.repeat(64)]]) {
    const out = [], err = [];
    const code = removal.main(argv, { home, rules, parts: [], plugins: () => ({}), governed: () => [], environment: {}, log: line => out.push(line), error: line => err.push(line) });
    assert.equal(code, 1, argv.join(' '));
    assert.deepEqual(err, ['Toolkit removal could not be planned; nothing was removed.'], argv.join(' '));
    assert.equal([...out, ...err].join('\n').includes('internal detail'), false, argv.join(' '));
  }
});

// The Claude desktop app's Toolkit copy from the claude.ai account, as the app keeps it under
// LOCALAPPDATA: an account-plugin folder whose manifest names the plugin and its folder.
function accountCopy(home, { name = 'ai-agent-toolkit' } = {}) {
  const local = path.join(home, 'AppData', 'Local');
  const folder = path.join(local, 'Claude-Data', 'claude_pkg', 'rpm', 'acct', 'org');
  fs.mkdirSync(path.join(folder, 'plugin_01abc', '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ plugins: [{ name, id: 'plugin_01abc' }] }));
  fs.writeFileSync(path.join(folder, 'plugin_01abc', '.claude-plugin', 'plugin.json'), '{"version":"3.181.2"}');
  return { environment: { LOCALAPPDATA: local }, copy: path.join(folder, 'plugin_01abc') };
}

// Owner test of 25 Nov 2026: the Claude app runs the account copy, which `remove toolkit` never named,
// so after a yes the app could keep running Toolkit's hooks.
for (const [app, listed] of [['claude-code', true], ['all', true], ['codex', false]]) {
  test(`the Claude app's account copy, --app ${app}: ${listed ? 'listed as kept with its own removal steps' : 'not listed'}, and never changed`, t => {
    const home = tempHome(t);
    const { environment, copy } = accountCopy(home);
    const before = treeOf(copy);
    const make = () => new removal.ToolkitRemoval({ app, parts: [new parts.ClaudeAccountCopyPart({ environment, home })], plugins: () => ({}) });
    const plan = make().plan();
    const items = itemsOf(plan, 'claude_account_copy');
    assert.deepEqual(items.map(item => item.action), listed ? ['keep'] : []);
    const text = removal.describePlan(plan).join('\n');
    if (listed) {
      assert.match(text, /\*\*Kept\*\*\n(- [^\n]+\n)*- \*\*The Claude app's claude\.ai copy:\*\* only claude\.ai can remove it/);
      assert.match(text, /removes Toolkit from the Claude app on every computer and cloud session signed in to that account/);
      assert.match(text, /Until then the Claude app keeps running Toolkit's hooks from it/);
      assert.match(text, /on claude\.ai in a web browser, open Customize > Plugins and remove the ai-agent-toolkit plugin and then its marketplace \(while the marketplace stays, Sync automatically can put the plugin back\), then fully quit and reopen the Claude app/);
    } else assert.doesNotMatch(text, /claude\.ai/);
    const result = make().apply(plan.code);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(treeOf(copy), before, 'the account copy is never changed');
    const after = removal.describeResult(result).join('\n');
    if (listed) {
      // The owner's change: the full explanation only on the first plan; one line on every later screen.
      const short = "- **The Claude app's claude.ai copy:** remove it on claude.ai under Customize > Plugins (plugin, then marketplace), then restart the app";
      assert.ok(after.includes(`${short}\n`), after);
      assert.doesNotMatch(after, /only claude\.ai can remove it/);
      assert.ok(removal.describePlan(plan, { full: true }).includes(short));
      assert.doesNotMatch(removal.describePlan(plan, { full: true }).join('\n'), /only claude\.ai can remove it/);
      assert.match(after, /- \*\*The Claude app:\*\* it still runs Toolkit from your claude\.ai account until you remove it there \(the step is above\)/);
    } else assert.doesNotMatch(after, /claude\.ai/);
  });
}

test('the Claude app account copy: no app folder, or no Toolkit in it, lists nothing', t => {
  const home = tempHome(t);
  assert.deepEqual(new parts.ClaudeAccountCopyPart({ environment: { LOCALAPPDATA: path.join(home, 'AppData', 'Local') }, home }).plan(), []);
  assert.deepEqual(new parts.ClaudeAccountCopyPart({ environment: {}, home }).plan(), []);
  const other = accountCopy(home, { name: 'someone-elses-plugin' });
  assert.deepEqual(new parts.ClaudeAccountCopyPart({ environment: other.environment, home }).plan(), []);
});

test('the default parts include the Claude app account copy', () => {
  const keys = parts.defaultParts({ environment: { CLAUDE_CONFIG_DIR: '/x/.claude', CODEX_HOME: '/x/.codex' }, home: '/x' }).map(part => part.key);
  assert.ok(keys.includes('claude_account_copy'));
});

// Owner test of 25 Nov 2026: "Kept, because Codex still has Toolkit: the scheduled tasks and their files"
// on a computer with no scheduled tasks. The scope line names only the shared parts that are there.
test('a one-app removal names only the shared parts that are there: no scheduled tasks, no line about them', t => {
  const h = fullHome(t);
  h.installed.codex = true;
  const rules = scopedRules();
  rules.states.antigravity = 'absent';
  const kept = removal.describePlan(h.make({ app: 'claude-code', rules: rules.factory }).plan()).join('\n');
  assert.match(kept, /^- \*\*Shared parts:\*\* the Toolkit folder stays, because Codex still has the Toolkit plugin$/m);
  assert.doesNotMatch(kept, /scheduled task|Antigravity/);
  h.installed.codex = false;
  const goes = removal.describePlan(h.make({ app: 'claude-code', rules: rules.factory }).plan()).join('\n');
  assert.match(goes, /^\*\*From:\*\* Claude Code only; no other app has the Toolkit plugin, so the shared parts below go too\.$/m);
  assert.doesNotMatch(goes, /scheduled task|Antigravity|Shared parts/);
});

test('a one-app removal with nothing shared on the computer has no shared line at all', () => {
  for (const installed of [{ codex: true }, {}]) {
    const text = removal.describePlan(new removal.ToolkitRemoval({ app: 'claude-code', parts: [], plugins: () => installed }).plan()).join('\n');
    assert.doesNotMatch(text, /Shared parts|shared parts below go too/);
    assert.match(text, /^\*\*From:\*\* Claude Code only\.$/m);
  }
});

// Only true lines: the Never touched line is fixed and true for every removal; the Claude Code settings
// setup turned on are listed under Kept only when there are any.
test('the Never touched line holds only what no removal touches, and the settings from setup show only when set', t => {
  const h = fullHome(t);
  const text = removal.describePlan(h.make().plan()).join('\n');
  assert.ok(text.includes(`**Never touched**\n${removal.NEVER_TOUCHED}\n`));
  assert.match(text, /- \*\*No AI credit in commits:\*\* /);
  const bare = removal.describePlan(new removal.ToolkitRemoval({ parts: [new parts.ClaudeUserSettingsPart({ environment: h.environment, home: tempHome(t), settings: { inspect: () => [] } })] }).plan()).join('\n');
  assert.doesNotMatch(bare, /Claude Code settings|AI credit/);
});

test('an update reports folder with no Toolkit report left is not listed again', t => {
  const h = recordsHome(t);
  fs.writeFileSync(path.join(h.reportDir, 'my-notes.md'), 'mine\n');
  const first = h.make().apply(h.make().plan().code);
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.deepEqual(fs.readdirSync(h.reportDir), ['my-notes.md']);
  assert.deepEqual(itemsOf(h.make().plan(), 'update_reports'), [], 'only a folder holding a Toolkit report is listed');
});

test('an empty update reports folder is still listed and goes, with its parent', t => {
  const h = recordsHome(t);
  for (const name of fs.readdirSync(h.reportDir)) fs.rmSync(path.join(h.reportDir, name));
  const plan = h.make().plan();
  assert.deepEqual(itemsOf(plan, 'update_reports').map(item => item.action), ['remove']);
  assert.equal(h.make().apply(plan.code).ok, true);
  assert.equal(fs.existsSync(path.dirname(h.reportDir)), false);
});

// Windows can hold a file in the Toolkit folder for a moment (a virus scan, a process letting go).
// Node 24's rmSync maxRetries gives up on a held file at once (Node 22 retries), so the removal
// retries on any version, and an entry still held at the deadline is reported failed, never removed.
test('the Toolkit folder: an entry with a file another process holds open is removed once the hold ends', async t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  const source = path.join(folder, 'source');
  fs.mkdirSync(source, { recursive: true }); fs.writeFileSync(path.join(source, 'x'), 'x');
  const part = new parts.ToolkitFolderPart({ home, plugins: () => ({}) });
  const items = part.plan();
  const seen = holdOnRemove(t, source);
  let results;
  try { results = part.apply(items); } finally { await seen.hold?.released; }
  assert.equal(seen.target, source, 'the entry was removed while held');
  assert.deepEqual(results, [{ what: '~/.ai-agent-toolkit/source', result: 'removed' }, { what: '~/.ai-agent-toolkit', result: 'removed' }]);
  assert.equal(fs.existsSync(folder), false);
});

test('the Toolkit folder: an entry still held when the wait ends is reported failed, naming it, and the folder is kept', t => {
  const home = tempHome(t);
  const folder = path.join(home, '.ai-agent-toolkit');
  const source = path.join(folder, 'source');
  fs.mkdirSync(source, { recursive: true }); fs.writeFileSync(path.join(source, 'x'), 'x');
  const part = new parts.ToolkitFolderPart({ home, plugins: () => ({}), heldWaitMs: 300 });
  const items = part.plan();
  const rmSync = fs.rmSync;
  let tries = 0;
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (target !== source) return rmSync.call(fs, target, options);
    tries += 1;
    throw Object.assign(new Error(`EPERM: operation not permitted, rmdir '${target}'`), { code: 'EPERM' });
  });
  const started = Date.now();
  const results = part.apply(items);
  assert.ok(Date.now() - started >= 300, 'it waited for the hold to end');
  assert.ok(tries >= 3, `tried ${tries} times`);
  assert.equal(results.length, 1);
  assert.equal(results[0].what, '~/.ai-agent-toolkit/source');
  assert.equal(results[0].result, 'failed');
  assert.match(results[0].reason, /^Could not remove the Toolkit folder entry .+source: still failing after 300 ms of retries \(EPERM: operation not permitted/);
  assert.equal(fs.readFileSync(path.join(source, 'x'), 'utf8'), 'x');
});

test('a removal lists copies and a setting whose Toolkit record is damaged as left alone, never as nothing there', t => {
  const h = fullHome(t);
  const cut = file => { const bytes = fs.readFileSync(file); fs.writeFileSync(file, bytes.subarray(0, bytes.length >> 1)); };
  cut(path.join(h.folder, 'n8n-official-skills.json'));
  cut(path.join(h.folder, 'agent-control', 'claude-subagent-depth.json'));
  const plan = h.make().plan();
  const held = key => plan.parts.find(part => part.key === key).items.filter(item => item.action === 'held');
  assert.match(held('skill_copies')[0].detail, /record of these copies is damaged; run `setup toolkit` first/);
  assert.match(held('claude_settings')[0].detail, /record of CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is damaged, so it cannot tell whose value this is/);
  assert.match(removal.describePlan(plan).join('\n'), /\*\*Skill copies:\*\* skill folders in a record Toolkit cannot read: left alone/);
  const result = h.make().apply(plan.code);
  assert.ok(fs.readdirSync(path.join(h.home, '.claude', 'skills')).length > 1, 'the copies stay');
  assert.equal(result.parts.find(part => part.key === 'skill_copies').held.length, 1);
});
