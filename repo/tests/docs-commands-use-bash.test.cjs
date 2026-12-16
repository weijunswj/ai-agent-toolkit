'use strict';

// Agents copy the commands in these docs, so a command block is written for Bash. A PowerShell block is
// kept only where a person types it or where the job is one Bash cannot do, and is named here with why.

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');

const root = path.resolve(__dirname, '..', '..');

// file: [PowerShell blocks, why they are PowerShell]
const KEPT = {
  'repo/docs/HOST-CONTRACT.md': [1, 'the PowerShell command of a sandboxed review'],
  'repo/docs/HOW-TO-USE.md': [1, 'a person types it'],
  'repo/docs/TOOLKIT-ENV.md': [1, 'a person types it'],
  'repo/docs/TOOLKIT-LOCAL-BRIDGE.md': [2, 'a person types them'],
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

// The next step in these docs is `taskkill` on the number this command prints, so a program that is only
// connected to the port, such as the owner's browser, must never be listed. Run as written, on a real port.
test('the port check in the docs lists only the server that owns the port', { skip: process.platform !== 'win32' }, async () => {
  const checks = docs().flatMap(file => fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => /^netstat\b/.test(line)));
  assert.equal(checks.length, 4);
  assert.equal(new Set(checks).size, 1, 'every copy is the same command');
  const start = (program, arg = '') => spawn(process.execPath, ['-e', program, arg], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const firstLine = async child => String((await once(child.stdout, 'data'))[0]).trim();
  const server = start("const s = require('node:net').createServer(() => {}).listen(0, '127.0.0.1', () => console.log(s.address().port));");
  let client;
  try {
    const port = await firstLine(server);
    client = start("const c = require('node:net').connect(Number(process.argv[1]), '127.0.0.1', () => console.log('connected'));", port);
    assert.equal(await firstLine(client), 'connected');
    const result = spawnSync(new GitBash().find().bash, ['-c', checks[0].replaceAll('3000', port)], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    const owners = result.stdout.trim().split(/\r?\n/).map(row => Number(row.trim().split(/\s+/).at(-1)));
    assert.deepEqual(owners, [server.pid], `the client is ${client.pid}:\n${result.stdout}`);
  } finally { server.kill(); client?.kill(); }
});
