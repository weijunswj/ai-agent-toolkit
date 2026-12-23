'use strict';

// Many hook inputs through a PowerShell launcher in one PowerShell start. A start takes about half a second
// on Windows CI, and a test of what the launcher decides has a hundred inputs. The launcher itself is the real
// one, and it reads each input from the process's standard input; windows-launcher-batch.ps1 says how.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DRIVER = path.join(__dirname, 'windows-launcher-batch.ps1');
const WINDOWS_POWERSHELL = path.join(process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const powershellFile = (script, ...args) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args];

// `cases` is [{ launcher, input }], input a string; the answer is one { status, stdout, stderr } each, in order.
// `timeout` is for one input, as for a launcher started alone: the run ends at the first that takes longer.
function launcherBatch(cases, { env = process.env, timeout = 30000 } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-launcher-batch-'));
  let stdin;
  try {
    fs.writeFileSync(path.join(folder, 'cases.json'), JSON.stringify(cases.map(({ launcher, input }) => ({ launcher, input: Buffer.from(input, 'utf8').toString('base64') }))));
    fs.writeFileSync(path.join(folder, 'stdin'), '');
    stdin = fs.openSync(path.join(folder, 'stdin'), 'r');
    const run = spawnSync(WINDOWS_POWERSHELL, powershellFile(DRIVER, folder, String(timeout)), { stdio: [stdin, 'pipe', 'pipe'], env, encoding: 'utf8', timeout: timeout * (cases.length + 1), windowsHide: true });
    const current = path.join(folder, 'current');
    assert.equal(run.status, 0, `the launcher batch did not finish input ${fs.existsSync(current) ? fs.readFileSync(current, 'utf8') : 1} of ${cases.length} (limit ${timeout / 1000} s for one): ${run.error?.message || run.stderr}`);
    const results = JSON.parse(fs.readFileSync(path.join(folder, 'results.json'), 'utf8'));
    assert.equal(results.length, cases.length, 'one answer for each input');
    return results;
  } finally {
    if (stdin !== undefined) fs.closeSync(stdin);
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

module.exports = Object.freeze({ WINDOWS_POWERSHELL, launcherBatch, powershellFile });
