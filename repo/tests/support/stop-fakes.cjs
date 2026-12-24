'use strict';

const fs = require('node:fs');

const linesOf = logs => logs.flatMap(log => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\r?\n/) : []);
const exitedPids = lines => new Set(lines.filter(line => /^exit \d+$/.test(line)).map(line => Number(line.split(' ')[1])));
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };

// The fakes and keepers that logged their start and not their exit.
function lingeringPids(lines) {
  const exited = exitedPids(lines);
  return [...new Set(lines.filter(line => /^(?:pid|keeper) \d+$/.test(line)).map(line => Number(line.split(' ')[1])))].filter(pid => !exited.has(pid));
}

// Asks the fakes and keepers of these logs to end, by a file beside each log that they watch for, and waits
// until each has. None is ended by its number: a fake the product stopped logs no exit, and Windows may have
// given its number to any other program, which would then end with exit code 1 and no message. A number still in
// use after `waitMs` is said and left alone: a fake ends by itself within 15 seconds and holds no file.
async function stopFakes({ logs = [], savedPids = [], waitMs = 10000, say = console.error }) {
  const pids = [...new Set([...savedPids, ...lingeringPids(linesOf(logs))])];
  if (!pids.length) return;
  for (const log of logs) if (fs.existsSync(log)) fs.writeFileSync(`${log}.stop`, '');
  const deadline = Date.now() + waitMs;
  for (;;) {
    const exited = exitedPids(linesOf(logs));
    const left = pids.filter(pid => !exited.has(pid) && isRunning(pid));
    if (!left.length) return;
    if (Date.now() >= deadline) { say(`Left alone after ${waitMs} ms: ${left.join(', ')} (a slow fake Codex, or another program that now has its number)`); return; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

module.exports = { lingeringPids, stopFakes };
