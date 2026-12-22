'use strict';

// Test runs on Windows start git thousands of times, and process starts are nearly all the time the
// slowest test files take. The git on PATH there is usually Git's cmd\git.exe, a small starter that
// starts the real program and waits for it, so each git start costs two. directGitEnv puts the real
// program's folder in front of the starter's on a run's PATH: the tests run the same Git, each start
// once. The hook test pack is not run through this, so it keeps the PATH a person's computer has.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const LOOKUP_TIMEOUT_MS = 10_000;

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

const samePath = (a, b) => path.win32.relative(a, b) === '';

// { <PATH variable>: <new value> } to lay over env, or {} when there is nothing to change: not
// Windows, no git on PATH, the first one is the real program already, or Git's own folder cannot be
// read (the run is then only slower).
function directGitEnv(env, { platform = process.platform, run = spawnSync, isFile: has = isFile } = {}) {
  if (platform !== 'win32') return {};
  // Windows reads variable names without case; an environment copied into a plain object does not.
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  if (!key) return {};
  const entries = env[key].split(';');
  const folderOf = (entry) => entry.trim().replace(/^"(.*)"$/, '$1');
  const at = entries.findIndex((entry) => path.win32.isAbsolute(folderOf(entry)) && has(path.win32.join(folderOf(entry), 'git.exe')));
  if (at === -1) return {};
  const starter = path.win32.join(folderOf(entries[at]), 'git.exe');
  // Git's own answer for its programs' folder: <Git>\<mingw64 or ucrt64>\libexec\git-core. The
  // program itself sits in the bin folder beside libexec.
  const answer = run(starter, ['--exec-path'], { env, encoding: 'utf8', timeout: LOOKUP_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const core = !answer.error && answer.status === 0 ? String(answer.stdout || '').trim() : '';
  if (!path.win32.isAbsolute(core)) return {};
  const folder = path.win32.resolve(core, '..', '..', 'bin');
  if (samePath(folder, folderOf(entries[at])) || !has(path.win32.join(folder, 'git.exe'))) return {};
  return { [key]: [...entries.slice(0, at), folder, ...entries.slice(at)].join(';') };
}

module.exports = { directGitEnv };
