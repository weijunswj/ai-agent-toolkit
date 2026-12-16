'use strict';

// Agents copy the commands in these docs, so a command block is written for Bash. A PowerShell block is
// kept only where a person types it or where the job is one Bash cannot do, and is named here with why.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..', '..');

// file: [PowerShell blocks, why they are PowerShell]
const KEPT = {
  'repo/docs/HOST-CONTRACT.md': [1, 'the PowerShell command of a sandboxed review'],
  'repo/docs/HOW-TO-USE.md': [1, 'a person types it'],
  'repo/docs/TOOLKIT-ENV.md': [1, 'a person types it'],
  'repo/docs/TOOLKIT-LOCAL-BRIDGE.md': [20, 'not moved to Bash yet; a person types two of them'],
  'skills/n8n-environment-setup/references/n8n/local-setup.md': [9, 'a person types them'],
  'skills/n8n-environment-setup/references/n8n/production-cloudflare-tunnel.md': [1, 'a person types it'],
  'skills/windows-local-dev-services/SKILL.md': [6, 'hidden detached start, its environment fix, execution policy and leftover processes by command line'],
};

// The changelog keeps commands as they were.
const history = file => file === 'repo/docs/CHANGELOG.md' || file.startsWith('repo/docs/changelog.d/');

function docs() {
  const found = ['README.md', 'AGENTS.md', 'repo/CONTROLLER.md'];
  for (const folder of ['skills', 'repo/docs', 'repo/contracts']) {
    for (const entry of fs.readdirSync(path.join(root, folder), { recursive: true })) {
      if (entry.endsWith('.md')) found.push(path.posix.join(folder, entry.split(path.sep).join('/')));
    }
  }
  return found.filter(file => !history(file));
}

const powershellBlocks = file => fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/)
  .filter(line => /^\s*(?:```+|~~~+)\s*(?:powershell|pwsh|ps1)\b/i.test(line)).length;

test('command blocks in agent-facing docs are for Bash, apart from the named PowerShell ones', () => {
  const files = docs();
  assert.ok(files.length > 100, `only ${files.length} docs were read`);
  const found = Object.fromEntries(files.map(file => [file, powershellBlocks(file)]).filter(([, count]) => count).sort());
  const kept = Object.fromEntries(Object.entries(KEPT).map(([file, [count]]) => [file, count]).sort());
  assert.deepEqual(found, kept);
});
