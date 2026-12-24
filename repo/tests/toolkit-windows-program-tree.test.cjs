'use strict';

// Ending a Windows command wrapper and every program behind it, and no other (toolkit-windows-program-tree.cjs).
// Setup's use of it is in claude-wrapped-command.test.cjs.

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { runWindowsPowerShell } = require('../scripts/toolkit-process-owner.cjs');
const { endWrappedProgram } = require('../scripts/toolkit-windows-program-tree.cjs');

// The system's own time, which a run with a moved clock leaves alone.
const realNow = () => performance.timeOrigin + performance.now();
const windowsOnly = { skip: process.platform !== 'win32' };

const listed = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// A .cmd wrapper (cmd.exe) with a program behind it that starts another.
async function wrapper(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-program-tree-'));
  // The two programs end themselves once the test is over. Ending them by number could end another program that has
  // the number by then.
  const stay = "setInterval(() => { if (require('node:fs').existsSync(require('node:path').join(__dirname, 'over'))) process.exit(); }, 100);";
  fs.writeFileSync(path.join(dir, 'inner.cjs'), `process.stdout.write('inner ' + process.pid + '\\n'); ${stay}`);
  fs.writeFileSync(path.join(dir, 'real.cjs'), `process.stdout.write('real ' + process.pid + '\\n'); require('node:child_process').spawn(process.execPath, [require('node:path').join(__dirname, 'inner.cjs')], { stdio: 'inherit' }); ${stay}`);
  fs.writeFileSync(path.join(dir, 'tool.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0real.cjs"\r\n`);
  const startedMs = realNow();
  const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${path.join(dir, 'tool.cmd')}"`], { stdio: ['ignore', 'pipe', 'ignore'], windowsVerbatimArguments: true, windowsHide: true });
  // Its output closes once every program that shares it has ended.
  let said = '', over = false;
  const closed = new Promise(resolve => child.stdout.once('close', () => { over = true; resolve(); }));
  t.after(async () => {
    child.kill();
    fs.writeFileSync(path.join(dir, 'over'), '');
    await closed;
    removeTempFolder(dir);
  });
  await new Promise(resolve => child.stdout.setEncoding('utf8').on('data', text => { said += text; if (/inner \d+/.test(said)) resolve(); }));
  const allEnded = async (name) => {
    let timer;
    await Promise.race([closed, new Promise(resolve => { timer = setTimeout(resolve, 20000); })]);
    clearTimeout(timer);
    assert.ok(over, `${name}: a program behind the wrapper still runs`);
  };
  return { child, pid: child.pid, startedMs, allEnded, over: () => over };
}

test('a wrapper, the program behind it and what that started are ended, running or not, and nothing else is', windowsOnly, async (t) => {
  const [running, ended, unseen, other] = await Promise.all([wrapper(t), wrapper(t), wrapper(t), wrapper(t)]);
  assert.equal(endWrappedProgram(running), '');
  await running.allEnded('running');
  // The wrapper ends first and leaves the other two running.
  const exited = new Promise(resolve => ended.child.once('exit', resolve));
  ended.child.kill();
  await exited;
  const endedMs = realNow();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(ended.over(), false);
  assert.equal(endWrappedProgram({ ...ended, endedMs }), '');
  await ended.allEnded('ended');
  // It ended a moment ago, and setup does not know yet.
  process.kill(unseen.pid);
  while (listed(unseen.pid)) { /* until it is gone */ }
  assert.equal(unseen.child.exitCode ?? unseen.child.signalCode, null);
  assert.equal(endWrappedProgram(unseen), '');
  await unseen.allEnded('ended a moment ago');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(other.over(), false, 'a second wrapper open beside them');
});

test('a program that only shares the wrapper\'s old process number is left alone, with everything it started', windowsOnly, async (t) => {
  // This test's own process plays the program that was later given the number: its children started after the wrapper
  // had ended, and it did not start when the wrapper did.
  const mine = await wrapper(t);
  const before = performance.timeOrigin - 60000;
  assert.equal(endWrappedProgram({ pid: process.pid, startedMs: before - 1000, endedMs: before }), '');
  assert.equal(endWrappedProgram({ pid: process.pid, startedMs: realNow() }), `process ${process.pid} could not be ended`);
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(mine.over(), false);
});

test('a system program whose own parent once had the wrapper\'s number does not stop setup', windowsOnly, () => {
  // csrss belongs to Windows, cannot be opened, and names a parent that ended when the computer started.
  const { text } = runWindowsPowerShell("(Get-CimInstance Win32_Process -Filter 'Name=''csrss.exe''' | Select-Object -First 1).ParentProcessId", 30000);
  assert.match(text, /^\d+$/);
  assert.equal(endWrappedProgram({ pid: Number(text), startedMs: realNow() - 1000, endedMs: realNow() }), '');
});

test('anything short of proof says why', () => {
  const answer = (result, options = {}) => endWrappedProgram({ pid: 4242, startedMs: 0 }, { ...options, run: () => result });
  assert.equal(answer({ ok: true, text: 'left:' }), '');
  assert.equal(answer({ ok: true, text: 'left:7,9' }), 'process 7, 9 could not be ended');
  for (const result of [{ ok: true, text: '' }, { ok: false, text: 'left:' }, { ok: false, text: '' }]) assert.equal(answer(result), 'Windows PowerShell could not list the programs it started');
  assert.equal(answer({ ok: false, text: 'left:', late: true }, { limitMs: 2000 }), 'time ran out after 2 seconds');
});

test('a time limit that passes, or no Windows PowerShell, is not proof', windowsOnly, async (t) => {
  const one = await wrapper(t);
  assert.equal(endWrappedProgram(one, { limitMs: 20 }), 'time ran out after 0.02 seconds');
  const saved = process.env.SystemRoot;
  process.env.SystemRoot = path.join(os.tmpdir(), 'no-windows-here');
  try { assert.equal(endWrappedProgram(one), 'Windows PowerShell could not list the programs it started'); } finally { process.env.SystemRoot = saved; }
  assert.equal(one.over(), false);
});
