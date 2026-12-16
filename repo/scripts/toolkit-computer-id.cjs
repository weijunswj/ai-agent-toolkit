'use strict';

// A short, stable id of this computer: 12 hex of SHA-256 over the machine id its operating system keeps.
// The machine id itself is never returned, logged or stored. A gate session record carries the short id,
// so a later controller can tell a chat on its own computer from one on another (programme-takeover-work.cjs).
// Reads only: the registry value MachineGuid on Windows, /etc/machine-id on Linux, IOPlatformUUID on macOS.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const COMPUTER_ID = /^[0-9a-f]{12}$/;
// What each system calls a machine id: 32 hex digits, with or without dashes.
const MACHINE_ID = /^[0-9a-f]{32}$/;
const READ_MS = 5000;

function output(file, args) {
  const run = spawnSync(file, args, { encoding: 'utf8', timeout: READ_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  return run.status === 0 ? run.stdout : '';
}

const SOURCES = Object.freeze({
  win32: ({ run, environment }) => {
    const root = environment.SystemRoot || environment.SYSTEMROOT || 'C:\\Windows';
    return /MachineGuid\s+REG_SZ\s+(\S+)/.exec(run(path.win32.join(root, 'System32', 'reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']))?.[1];
  },
  linux: ({ read }) => read('/etc/machine-id') || read('/var/lib/dbus/machine-id'),
  darwin: ({ run }) => /"IOPlatformUUID" = "([^"]+)"/.exec(run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))?.[1],
});

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

// This computer's short id, or null where the system gives no readable machine id. Never throws.
function computerId({ platform = process.platform, run = output, read = readText, environment = process.env } = {}) {
  const source = Object.hasOwn(SOURCES, platform) ? SOURCES[platform] : null;
  const machine = String((source && source({ run, read, environment })) || '').trim().toLowerCase().replace(/-/g, '');
  return MACHINE_ID.test(machine) && !/^(.)\1+$/.test(machine) ? crypto.createHash('sha256').update(`toolkit-computer:${machine}`).digest('hex').slice(0, 12) : null;
}

module.exports = Object.freeze({ COMPUTER_ID, computerId });
