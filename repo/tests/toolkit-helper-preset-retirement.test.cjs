'use strict';
require('./toolkit-test-temp-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CLAUDE_MARKER, CODEX_MARKER, PRESETS, RetiredHelperPresets, describe, locations } = require('../scripts/toolkit-helper-preset-retirement.cjs');

// Every case runs in its own temporary home; nothing here reads or writes the real Claude Code or
// Codex folders.
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-preset-retirement-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const NOW = () => new Date('2026-12-02T12:00:00.000Z');
const EXT = Object.freeze({ 'claude-code': '.md', codex: '.toml' });
// The presets as the retired generators wrote them (marker in the body for Claude, first line for Codex),
// and files a user could have written under the same names.
const TEXT = Object.freeze({
  'claude-code': { toolkit: name => `---\nname: ${name}\nmodel: claude-haiku-5-5\neffort: xhigh\n---\n\n${CLAUDE_MARKER}\n\n# Helper\n`,
    user: name => `---\nname: ${name}\nmodel: claude-sonnet-5-5\n---\n\nMy own helper.\n` },
  codex: { toolkit: name => `${CODEX_MARKER}\nname = "${name}"\nmodel = "gpt-6-luna"\n`,
    user: name => `name = "${name}"\n${CODEX_MARKER}\n` },
});

function home(t, app, files) {
  const base = scratch(t);
  const directory = path.join(base, 'agents');
  fs.mkdirSync(directory, { recursive: true });
  for (const [preset, kind] of Object.entries(files)) {
    const file = path.join(directory, `${preset}${EXT[app]}`);
    if (kind === 'folder') fs.mkdirSync(file);
    else fs.writeFileSync(file, TEXT[app][kind](preset));
  }
  const backupRoot = path.join(base, 'backups');
  return { base, directory, backupRoot, presets: new RetiredHelperPresets({ app, directory, backupRoot, now: NOW }) };
}

// The I4 rows of the #1466 plan's invariant model: Toolkit removes only what it wrote, backed up first;
// a file without the marker (on Codex, a marker that is not the first line), a folder and an absent
// file are never touched.
const CASES = [
  { name: 'both presets Toolkit wrote are backed up and removed', files: { 'toolkit-g0-helper': 'toolkit', 'toolkit-g1-helper': 'toolkit' }, removed: PRESETS, kept: [] },
  { name: 'a user file under a preset name is left and reported', files: { 'toolkit-g0-helper': 'user', 'toolkit-g1-helper': 'toolkit' }, removed: ['toolkit-g1-helper'], kept: [['toolkit-g0-helper', 'not-toolkit']] },
  { name: 'a folder under a preset name is left and reported', files: { 'toolkit-g0-helper': 'folder' }, removed: [], kept: [['toolkit-g0-helper', 'not-a-file']] },
  { name: 'no preset files: nothing is created or backed up', files: {}, removed: [], kept: [] },
];

for (const app of ['claude-code', 'codex']) {
  for (const row of CASES) {
    test(`${app}: ${row.name}`, t => {
      const { directory, backupRoot, presets } = home(t, app, row.files);
      const before = Object.fromEntries(fs.readdirSync(directory).map(name => [name, fs.statSync(path.join(directory, name)).isFile() ? fs.readFileSync(path.join(directory, name)) : 'folder']));
      const checked = presets.check();
      assert.equal(checked.status, row.removed.length ? 'pending' : 'none');
      assert.deepEqual(checked.toolkit.map(file => path.basename(file, EXT[app])), row.removed);
      const result = presets.retire();
      assert.equal(result.status, row.removed.length ? 'removed' : 'none');
      assert.deepEqual(result.removed.map(file => path.basename(file, EXT[app])), row.removed);
      assert.deepEqual(result.kept.map(({ file, why }) => [path.basename(file, EXT[app]), why]), row.kept);
      for (const preset of row.removed) {
        const name = `${preset}${EXT[app]}`;
        assert.equal(fs.existsSync(path.join(directory, name)), false, `${name} is removed`);
        assert.ok(fs.readFileSync(path.join(result.backup_dir, name)).equals(before[name]), `${name} is backed up byte for byte`);
      }
      for (const [preset] of row.kept) {
        const name = `${preset}${EXT[app]}`;
        const now = fs.statSync(path.join(directory, name)).isFile() ? fs.readFileSync(path.join(directory, name)) : 'folder';
        assert.deepEqual(now, before[name], `${name} is untouched`);
      }
      if (!row.removed.length) {
        assert.equal(result.backup_dir, null);
        assert.equal(fs.existsSync(backupRoot), false, 'no backup folder is created when nothing is removed');
      }
      assert.deepEqual(fs.readdirSync(directory).filter(name => !Object.hasOwn(before, name)), [], 'nothing new is written to the agents folder');
      assert.equal(presets.retire().status, 'none', 'a second refresh has nothing left to do');
    });
  }
}

test('a backup that cannot be written removes nothing', t => {
  const { directory, backupRoot, presets } = home(t, 'claude-code', { 'toolkit-g0-helper': 'toolkit', 'toolkit-g1-helper': 'toolkit' });
  fs.mkdirSync(path.dirname(backupRoot), { recursive: true });
  fs.writeFileSync(backupRoot, 'a file where the backup folder goes');
  assert.throws(() => presets.retire(), error => error.code === 'HELPER_PRESETS_BACKUP_FAILED' && /none were removed/.test(error.message));
  assert.deepEqual(fs.readdirSync(directory).sort(), ['toolkit-g0-helper.md', 'toolkit-g1-helper.md']);
});

test('a preset that changes after its backup is kept', t => {
  const { directory, presets } = home(t, 'codex', { 'toolkit-g0-helper': 'toolkit', 'toolkit-g1-helper': 'toolkit' });
  const target = path.join(directory, 'toolkit-g1-helper.toml');
  const original = fs.writeFileSync;
  // The owner (or another app) edits the file in the moment between its backup and its removal.
  t.mock.method(fs, 'writeFileSync', function (file, ...rest) {
    const result = original.call(this, file, ...rest);
    if (path.basename(String(file)) === 'toolkit-g1-helper.toml' && path.dirname(String(file)) !== directory) original.call(this, target, `${CODEX_MARKER}\nname = "edited"\n`);
    return result;
  });
  const result = presets.retire();
  assert.deepEqual(result.removed.map(file => path.basename(file)), ['toolkit-g0-helper.toml']);
  assert.deepEqual(result.kept.map(({ file, why }) => [path.basename(file), why]), [['toolkit-g1-helper.toml', 'changed']]);
  assert.match(fs.readFileSync(target, 'utf8'), /edited/);
});

test('project copies are listed, never touched', t => {
  const { base, presets } = home(t, 'claude-code', {});
  const project = path.join(base, 'project', '.claude', 'agents');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'toolkit-g1-helper.md'), TEXT['claude-code'].toolkit('toolkit-g1-helper'));
  const checked = presets.check({ projectDirectories: [project] });
  assert.deepEqual(checked.project_copies, [path.join(project, 'toolkit-g1-helper.md')]);
  presets.retire();
  assert.ok(fs.existsSync(path.join(project, 'toolkit-g1-helper.md')));
  assert.match(describe(checked).join('\n'), /project copy .*toolkit-g1-helper\.md is not used by Toolkit any more/);
});

test('each app finds its own folders in the given home and environment', () => {
  const homeDir = path.join(os.tmpdir(), 'preset-home');
  assert.deepEqual(locations('claude-code', { CLAUDE_CONFIG_DIR: path.join(homeDir, 'cc') }, homeDir),
    { directory: path.join(homeDir, 'cc', 'agents'), backupRoot: path.join(homeDir, '.ai-agent-toolkit', 'backups', 'claude-helper-agents') });
  assert.deepEqual(locations('codex', { CODEX_HOME: path.join(homeDir, 'cx', '.codex') }, homeDir),
    { directory: path.join(homeDir, 'cx', '.codex', 'agents'), backupRoot: path.join(homeDir, 'cx', '.ai-agent-toolkit', 'backups', 'codex-helper-agents') });
  assert.throws(() => locations('opencode', {}, homeDir), { code: 'HELPER_PRESETS_APP_UNKNOWN' });
});

test('setup lines say what was removed and what was left, in plain words', () => {
  assert.deepEqual(describe({ app: 'codex', status: 'removed', removed: ['/h/.codex/agents/toolkit-g0-helper.toml', '/h/.codex/agents/toolkit-g1-helper.toml'], backup_dir: '/h/b/1', kept: [{ file: '/h/.codex/agents/toolkit-g0-helper.toml', why: 'changed' }] }), [
    'Codex: removed the retired Toolkit helper files toolkit-g0-helper.toml and toolkit-g1-helper.toml (backup: /h/b/1). Subagents now get their model and effort when they start (agent-cost-control skill).',
    'Codex: left /h/.codex/agents/toolkit-g0-helper.toml in place (changed while it was being removed). Toolkit no longer uses it; remove it if nothing else does.',
  ]);
  assert.match(describe({ app: 'claude-code', status: 'none', kept: [] })[0], /^Claude Code: no Toolkit helper files; none are needed/);
  assert.match(describe({ app: 'claude-code', status: 'pending', toolkit: ['/a/toolkit-g1-helper.md'] })[0], /is still installed\. Run setup toolkit to remove it; a backup is kept\./);
});
