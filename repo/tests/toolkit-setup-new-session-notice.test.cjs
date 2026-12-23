'use strict';

// Setup ends with one line that names each app whose open sessions still use the old Toolkit
// skill files or rules, and prints nothing when this run changed none.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../scripts/setup-toolkit-core.cjs');

const { NewSessionNotice } = core;

test('nothing changed: no new-session line', () => {
  const notice = new NewSessionNotice('codex');
  notice.addNativePlugin({ updated_this_run: false, restart_required: false });
  notice.addGlobalRules({ status: 'current' });
  notice.addCopies({ copied: [], current: [{ target: '/h/.codex/skills', skill: 'a' }], handCopies: [], pruned: [] });
  assert.deepEqual(notice.apps(), []);
  assert.deepEqual(notice.lines(), []);
});

test('a Codex plugin refresh or a rules update names Codex', () => {
  assert.deepEqual(new NewSessionNotice('codex').addNativePlugin({ updated_this_run: true, restart_required: true }).apps(), ['Codex']);
  assert.deepEqual(new NewSessionNotice('codex').addGlobalRules({ status: 'updated' }).apps(), ['Codex']);
  assert.deepEqual(new NewSessionNotice('codex').addGlobalRules({ status: 'held' }).apps(), []);
});

test('a Claude Code install check that refreshed rules or helpers names Claude Code', () => {
  const notice = (checks) => new NewSessionNotice('claude-code').addInstallCheck({ status: 'passed', checks }).apps();
  assert.deepEqual(notice([{ id: 'global-rules', status: 'passed', updated: true }]), ['Claude Code']);
  assert.deepEqual(notice([{ id: 'global-rules', status: 'passed' }]), []);
  assert.deepEqual(new NewSessionNotice('claude-code').addInstallCheck(null).apps(), []);
});

// Claude Code's install check counts a helper file removal (updated: true); Codex's setup step must too.
test('a Codex setup run that removes the retired helper files names Codex, and one that removes none does not', (t) => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { RetiredHelperPresets, CODEX_MARKER } = require('../scripts/toolkit-helper-preset-retirement.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-notice-helpers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const agents = path.join(dir, 'codex', 'agents');
  fs.mkdirSync(agents, { recursive: true });
  fs.writeFileSync(path.join(agents, 'toolkit-g0-helper.toml'), `${CODEX_MARKER}\nname = "toolkit-g0-helper"\n`);
  const presets = new RetiredHelperPresets({ app: 'codex', directory: agents, backupRoot: path.join(dir, 'backups') });
  const quiet = t.mock.method(console, 'log', () => {});
  const removed = new NewSessionNotice('codex');
  assert.equal(core.runCodexHelperAgents(presets, removed).status, 'removed');
  assert.deepEqual(removed.apps(), ['Codex']);
  const none = new NewSessionNotice('codex');
  assert.equal(core.runCodexHelperAgents(presets, none).status, 'none');
  assert.deepEqual(none.apps(), []);
  quiet.mock.restore();
});

test('a Claude Code plugin install names Claude Code', () => {
  assert.deepEqual(new NewSessionNotice('claude-code').addNativePlugin({ restart_required: true }).apps(), ['Claude Code']);
  assert.deepEqual(new NewSessionNotice('claude-code').addNativePlugin({ restart_required: false, status: 'already fresh' }).apps(), []);
});

test('skill copies count only when a copy, prune or removal happened, and Antigravity copies name Antigravity', () => {
  const antigravity = '/h/.gemini/config/skills';
  const notice = new NewSessionNotice('codex', { antigravityTarget: antigravity });
  notice.addCopies({ copied: [{ target: antigravity, skill: 'x' }], current: [], handCopies: [], pruned: [] });
  assert.deepEqual(notice.apps(), ['Antigravity']);
  notice.addCopies({ copied: [], current: [], handCopies: [], pruned: [{ target: '/h/.agents/skills', skill: 'y' }] });
  assert.deepEqual(notice.apps(), ['Codex', 'Antigravity']);
  assert.deepEqual(new NewSessionNotice('claude-code', { antigravityTarget: antigravity })
    .addCopies({ copied: [], current: [], handCopies: [], pruned: [], antigravityRemoved: [{ target: antigravity, skill: 'z' }] }).apps(), ['Antigravity']);
  assert.deepEqual(new NewSessionNotice('codex').addAntigravity(3).apps(), ['Antigravity']);
  assert.deepEqual(new NewSessionNotice('codex').addAntigravity(0).apps(), []);
});

test('the closing line names every affected app once, in a fixed order', () => {
  const notice = new NewSessionNotice('codex').addAntigravity(1).addGlobalRules({ status: 'updated' }).addNativePlugin({ updated_this_run: true });
  const lines = notice.lines();
  assert.equal(lines[0], '## Start a new session');
  assert.equal(lines[1], 'Start a new session in Codex and Antigravity, and close sessions opened before this run: this run changed Toolkit skill files or rules, and open sessions keep using the old ones.');
  assert.equal(lines.length, 2);
});

test('setup applies the Antigravity and n8n answers into the notice', () => {
  const notice = new NewSessionNotice('claude-code', { antigravityTarget: '/h/.gemini/config/skills' });
  // A lock that is always free and an off record that keeps nothing: no lock or record in the real home.
  const lock = new (require('../scripts/toolkit-antigravity-project-skills.cjs').SetupRefreshLock)({ homeDir: require('node:os').tmpdir(), lock: () => ({ acquired: true, release() {} }) });
  const offRecord = { set() {} };
  const owner = { rebuildRecord: () => false, install: () => ({ copied: [{ target: '/h/.claude/skills', skill: 'n8n-x' }], current: [], handCopies: [], pruned: [] }) };
  core.installOfficialN8nSkills({ host: 'claude-code' }, owner, notice, lock);
  assert.deepEqual(notice.apps(), ['Claude Code']);
  const antigravity = { rebuildRecord: () => false, install: () => ({ copied: [{ target: '/h/.gemini/config/skills', skill: 'a' }], current: [], handCopies: [], pruned: [] }) };
  const after = new NewSessionNotice('codex');
  core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'copy' } }, antigravity, null, after, offRecord, lock);
  assert.deepEqual(after.apps(), ['Antigravity']);
  const kept = new NewSessionNotice('codex');
  core.applyAntigravitySkills({ setupChoices: { antigravitySkills: 'keep' } }, antigravity, null, kept, offRecord, lock);
  assert.deepEqual(kept.apps(), []);
});
