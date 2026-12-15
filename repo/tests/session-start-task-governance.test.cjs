'use strict';

// Runtime companion to the unchanged setup-intent graph test. Actual host entry processes must
// start without loading the scheduler, programme CLI or interactive setup, and never print the
// retired Windows task line, even when an old task registry no longer matches governance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const support = require('./toolkit-governed-fixture-support.cjs');
const { plantOldTaskRecord, oldTaskEntry } = require('./support/old-task-record.cjs');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const ROOT = path.resolve(__dirname, '../..');
const RETIRED = /Toolkit tasks:|toolkit-windows-tasks|see toolkit tasks/;

test('both SessionStart entries keep advisory context without the retired task line, with runtime load denials across all start sources', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-load-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home'), work = path.join(dir, 'work'), plugin = path.join(dir, 'plugin');
  fs.mkdirSync(home, { recursive: true });
  support.makeGoverned(work, 'advisory-load', { home, enable: false });
  support.recordMerged(work, { home, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'toolkit-test-fixture/advisory-load', governance: 'disabled' }) });
  plantOldTaskRecord(home, [oldTaskEntry({ name: 'PROGRAMME SWEEP', repository: 'toolkit-test-fixture/advisory-load' })]);
  for (const rel of ['repo/scripts/toolkit-codex-session-start.ps1', 'repo/scripts/toolkit-codex-session-start.cjs']) {
    const dest = path.join(plugin, rel); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(path.join(ROOT, rel), dest);
  }
  fs.mkdirSync(path.join(plugin, '.codex-plugin'));
  fs.writeFileSync(path.join(plugin, '.codex-plugin/session-start-runtime.json'), JSON.stringify({ schema: 1, node_path: process.execPath }));
  const denied = path.join(dir,'denied.txt'), preload = path.join(dir,'preload.cjs');
  fs.writeFileSync(preload, `
const Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
// How long this node process lived, for the timing lines (TK_NODE_TIME names the file).
if (process.env.TK_NODE_TIME) process.on('exit', () => fs.writeFileSync(process.env.TK_NODE_TIME, String(Math.round(Date.now() - performance.timeOrigin))));
const load = Module._load;
Module._load = function(request, parent, main) {
  const name = path.basename(request);
  if (/^(?:toolkit-windows-tasks|toolkit-tasks|programme|setup-toolkit(?:-core)?)\\.cjs$/.test(name)) {
    fs.appendFileSync(${JSON.stringify(denied)}, name + '\\n'); throw new Error('forbidden runtime load');
  }
  // Optional bridge maintenance is outside this load-boundary test. The full pack runs it.
  if (name === 'toolkit-local-bridge.cjs') return { run: () => ({ status: 0 }) };
  if (name === 'toolkit-governance-gate.cjs') {
    const gate = load.call(this, ${JSON.stringify(path.join(ROOT,'repo/scripts/toolkit-governance-gate.cjs'))}, parent, main);
    return { ...gate, sessionLine: (cwd, opts) => gate.sessionLine(cwd, { ...opts, programmeDeps: { environment: {}, ...(process.platform === 'win32' ? {} : { platform: 'win32' }) } }) };
  }
  return load.call(this,request,parent,main);
};
`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TOOLKIT_GOVERNANCE_OFFLINE: '1', NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require="${preload.replace(/\\/g, '/')}"`].filter(Boolean).join(' ') };
  const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const PS_FLAGS = ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass'];
  const LAUNCHER = [...PS_FLAGS,'-File',path.join(plugin,'repo/scripts/toolkit-codex-session-start.ps1')];
  const nodeTime = path.join(dir, 'node-time.txt');
  // One timed start: its exit, the whole time and (when node ran) node's own share of it.
  const timed = (label, file, args, input, timeout) => {
    fs.rmSync(nodeTime, { force: true });
    const began = Date.now();
    const result = spawnSync(file, args, { input, env: { ...env, TK_NODE_TIME: nodeTime }, encoding: 'utf8', windowsHide: true, timeout });
    const took = Date.now() - began;
    const node = fs.existsSync(nodeTime) ? ` (node ${fs.readFileSync(nodeTime, 'utf8')} ms)` : '';
    const error = result.error ? `, ${result.error.code}` : '';
    t.diagnostic(`${label}: ${took} ms${node}${error}`);
    return { result, why: `${label} after ${took} ms${node}${error}: ${result.stderr}` };
  };
  // The first Windows PowerShell start on a fresh CI runner can take 10 s or more (a cold start the
  // runner's own steps never pay, as they use PowerShell 7), which pushed the first Codex case past
  // its 15 s hang guard on slow runners. One untimed run of the same launcher pays that once, so each
  // case below measures the hook alone; the timing lines show the split on every run.
  if (process.platform === 'win32') {
    const bare = timed('warm-up: bare Windows PowerShell start', POWERSHELL, [...PS_FLAGS, '-Command', 'exit 0'], '', 120000);
    assert.equal(bare.result.status, 0, bare.why);
    const warm = timed('warm-up: Codex launcher with no session', POWERSHELL, LAUNCHER, '{}', 120000);
    assert.equal(warm.result.status, 0, warm.why);
  }
  for (const host of ['claude','codex']) for (const source of ['startup','resume','clear','compact']) {
    const input = JSON.stringify({ cwd: work, session_id: `load-${host}-${source}`, source });
    const windowsLauncher = host === 'codex' && process.platform === 'win32';
    const file = windowsLauncher ? POWERSHELL : process.execPath;
    const args = windowsLauncher ? LAUNCHER
      : host === 'claude' ? [path.join(ROOT,'repo/scripts/toolkit-governance-hook.cjs'),'--event','SessionStart']
        : [path.join(plugin,'repo/scripts/toolkit-codex-session-start.cjs'),'--hook','--sync-enabled','--write','--sync-source','codex-plugin'];
    const { result, why } = timed(`${host}/${source}`, file, args, input, 15000);
    assert.equal(result.status, 0, why);
    const context = pack.hookContext(host,'SessionStart',result);
    assert.doesNotMatch(context, RETIRED, `${host}/${source}: ${context}`);
    assert.match(context, /Toolkit governance: DISABLED for this repository/);
    assert.equal(fs.existsSync(denied), false, 'no forbidden module was even attempted');
  }
});
