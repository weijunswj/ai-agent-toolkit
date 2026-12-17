'use strict';

// On a computer without Git Bash, Claude Code starts its hooks through Windows PowerShell, so "Toolkit's
// safety checks stay on" (what a session start says when Bash is missing) holds only if each refusing
// hook still refuses there. The start below is the one Claude Code 2.1.329 was seen using on Windows 11
// (a hook with "shell": "powershell", its parent process's command line read while it ran, 16 Dec 2026).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const pack = require('../scripts/toolkit-hook-pack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOKS = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
const ROWS = new Map(pack.loadCorpus().rows.map((row) => [row.id, row]));
// One refused call for each Claude hook that refuses before a tool runs, from the hook pack.
const REFUSED = {
  'toolkit-claude-attribution-hook': 'ATTR.monitor-co-author-trailer',
  'toolkit-claude-env-edit-hook': 'ENV.bash-cat-edit-file',
  'toolkit-governance-hook': 'MERGE.planted-prompt-send-message',
  'toolkit-claude-agent-hook': 'C2.no-skill-plain-folder',
  'toolkit-claude-gate-launch-hook': 'GATE-LAUNCH.fork-gate',
};

function startThroughPowerShell(hook, call, fixture) {
  const command = `${hook.command.replaceAll('${CLAUDE_PLUGIN_ROOT}', '${env:CLAUDE_PLUGIN_ROOT}')}\n; if (-not $?) { if ($LASTEXITCODE -eq 2) { exit 2 } }`;
  const program = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return spawnSync(program, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
    { cwd: fixture.work, env: { ...fixture.env, CLAUDE_PLUGIN_ROOT: ROOT }, input: JSON.stringify(call), encoding: 'utf8', windowsHide: true, timeout: 60000 });
}

test('the calls below cover every Claude hook that refuses before a tool runs', () => {
  const names = new Set(HOOKS.hooks.PreToolUse.flatMap((group) => group.hooks).map((hook) => /\/([\w-]+)\.cjs"/.exec(hook.command)[1]));
  assert.deepEqual([...names].sort(), Object.keys(REFUSED).sort());
});

for (const [name, id] of Object.entries(REFUSED)) {
  test(`${name} refuses when started through Windows PowerShell`, { skip: process.platform !== 'win32' && 'Windows PowerShell is only on Windows; the Windows run covers this' }, () => {
    const row = ROWS.get(id);
    assert.equal(row.expect.reason, name);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-powershell-'));
    const fixture = new pack.Fixture(dir, row.fixture || {}, { pluginRoot: ROOT });
    try {
      const hook = pack.selectHooks(HOOKS, 'PreToolUse', row.payload.tool_name).find((entry) => entry.command.includes(`/${name}.cjs"`));
      const base = { session_id: '11111111-1111-4111-8111-111111111111', transcript_path: fixture.transcript, cwd: fixture.work, permission_mode: 'default', hook_event_name: 'PreToolUse' };
      const refused = startThroughPowerShell(hook, { ...base, ...fixture.expand(row.payload, ROOT) }, fixture);
      assert.ok([0, 2].includes(refused.status), `only exit 0 and 2 count as an answer there, got ${refused.status}: ${refused.stderr}`);
      assert.equal(pack.hookDecision('claude', hook, refused).decision, 'deny', refused.stdout + refused.stderr);
      const harmless = startThroughPowerShell(hook, { ...base, tool_name: 'Read', tool_input: { file_path: path.join(fixture.work, 'README.md') } }, fixture);
      assert.equal(harmless.status, 0, harmless.stderr);
      assert.notEqual(pack.hookDecision('claude', hook, harmless).decision, 'deny', harmless.stdout);
    } finally { fixture.remove(); }
  });
}
