'use strict';

// A Windows test run starts Git's real program, not the cmd\git.exe starter in front of it, so each
// git a test starts is one process instead of two (repo/scripts/test-split/direct-git.cjs).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const engine = require('../scripts/test-split/engine.cjs');
const { directGitEnv } = require('../scripts/test-split/direct-git.cjs');

const GIT = 'C:\\Program Files\\Git';
const REAL = `${GIT}\\mingw64\\bin`;

// A computer with these files, whose git answers --exec-path with `core`; `starts` records each start.
function computer({ files = [`${GIT}\\cmd\\git.exe`, `${REAL}\\git.exe`], core = 'C:/Program Files/Git/mingw64/libexec/git-core\n', status = 0, error } = {}) {
  const starts = [];
  return { starts, platform: 'win32', isFile: (file) => files.includes(file), run: (program, args) => { starts.push([program, ...args]); return { status, stdout: core, error }; } };
}

test('the real git program goes in front of its starter on PATH, and every other folder keeps its place', () => {
  const pc = computer();
  assert.deepEqual(directGitEnv({ Path: `C:\\Tools;"${GIT}\\cmd";C:\\Windows`, HOME: 'x' }, pc), { Path: `C:\\Tools;${REAL};"${GIT}\\cmd";C:\\Windows` });
  assert.deepEqual(pc.starts, [[`${GIT}\\cmd\\git.exe`, '--exec-path']]);
});

test('PATH stays as it is where there is no starter to pass by', () => {
  const env = { PATH: `C:\\Tools;${GIT}\\cmd` };
  for (const [name, on, options] of [
    ['not Windows', env, { ...computer(), platform: 'linux' }],
    ['no PATH', {}, computer()],
    ['no git on PATH', { PATH: 'C:\\Tools' }, computer()],
    ['the real program first', { PATH: `${REAL.toLowerCase()}\\;${GIT}\\cmd` }, { ...computer(), isFile: () => true }],
    ['no program beside the folder Git names', env, computer({ files: [`${GIT}\\cmd\\git.exe`] })],
    ['a git that fails', env, computer({ status: 1 })],
    ['a git that does not start', env, computer({ status: null, error: new Error('late') })],
    ['an answer that is no folder', env, computer({ core: '' })],
  ]) assert.deepEqual(directGitEnv(on, options), {}, name);
});

// Through the real runner: what a test child starts as `git` is the program itself.
test('a run on this computer gives its tests a git that is the real program', () => {
  const run = new engine.TestRun({ root: os.tmpdir(), system: engine.platformSystem(), tempRoot: path.join(os.tmpdir(), 'runs') });
  const env = run.childEnv({});
  const answer = spawnSync('git', ['--exec-path'], { env, encoding: 'utf8' });
  assert.equal(answer.status, 0, String(answer.stderr));
  if (process.platform !== 'win32') { assert.equal(env.PATH, process.env.PATH); return; }
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  const first = env[key].split(';').map((entry) => entry.replace(/^"(.*)"$/, '$1')).find((entry) => entry && fs.existsSync(path.join(entry, 'git.exe')));
  assert.equal(fs.realpathSync.native(first).toLowerCase(), fs.realpathSync.native(path.resolve(answer.stdout.trim(), '..', '..', 'bin')).toLowerCase());
});
