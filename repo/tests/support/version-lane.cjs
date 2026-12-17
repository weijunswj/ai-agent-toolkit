'use strict';

// A Git copy of this repository for tests of the version, its changelog and the checks that compare a
// branch with its base: one "base" commit on main and a "lane" branch to work on.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { after } = require('node:test');
const { removeTempFolder } = require('./remove-temp-folder.cjs');
const { pinPendingGates } = require('./pending-readers-gates.cjs');
const { neededRelease } = require('../../scripts/toolkit-readers-first.cjs');
const { TOOLKIT_VERSION } = require('../../scripts/toolkit-version.cjs');

const repoRoot = path.resolve(__dirname, '..', '..', '..');

function trackedFiles() {
  const result = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\0').filter((rel) => rel && fs.existsSync(path.join(repoRoot, rel)));
}

// A git copy of the repository with one "base" commit, as main would be at merge time. The copy has
// no node_modules, so a validation run with a base finds the readers-first check's parser through
// this checkout's own.
const withParser = env => ({ ...env, NODE_PATH: [path.join(repoRoot, 'node_modules'), env.NODE_PATH].filter(Boolean).join(path.delimiter) });
// Making the copy writes and commits every file, which on Windows took most of a test file's time budget, so
// the tests of one file share it: a test that ends puts it back to the base commit for the next one.
const idle = [];
after(() => { for (const lane of idle.splice(0)) removeTempFolder(lane.copy); });
function gitCopy(t) {
  const lane = idle.pop() || newCopy();
  t.after(() => {
    // A copy that cannot be put back exactly is never handed on: the next test makes its own.
    try { lane.reset(); } catch (error) { removeTempFolder(lane.copy); t.diagnostic(`the shared copy was not reused: ${error.message}`); return; }
    idle.push(lane);
  });
  const { copy, run, write, read, commit, bump } = lane;
  return { copy, run, write, read, commit, bump };
}

function newCopy() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-next-'));
  for (const rel of trackedFiles()) {
    const target = path.join(copy, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, rel), target);
    // A gate this branch adds before its bump is held where a shipped gate sits (support/pending-readers-gates).
    if (rel.endsWith('.cjs') && /_READERS_SINCE = '/.test(fs.readFileSync(target, 'utf8'))) {
      fs.writeFileSync(target, pinPendingGates(fs.readFileSync(target, 'utf8'), { version: TOOLKIT_VERSION, release: neededRelease(TOOLKIT_VERSION) }));
    }
  }
  // Start from no fragments, as main has after every merge.
  for (const name of fs.readdirSync(path.join(copy, 'repo', 'docs', 'changelog.d'))) {
    if (name !== 'README.md') fs.rmSync(path.join(copy, 'repo', 'docs', 'changelog.d', name));
  }
  const run = (...args) => {
    const result = spawnSync('git', args, { cwd: copy, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'user.name', 'Test');
  run('config', 'core.autocrlf', 'false');
  // No background gc or maintenance after a commit, which could still be writing objects at cleanup.
  run('config', 'gc.auto', '0');
  run('config', 'maintenance.auto', 'false');
  run('add', '-A');
  run('commit', '-q', '-m', 'base');
  run('tag', 'base');
  run('checkout', '-q', '-b', 'lane');
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
    fs.writeFileSync(path.join(copy, rel), text);
  };
  const read = (rel) => fs.readFileSync(path.join(copy, rel), 'utf8');
  const commit = (message) => { run('add', '-A'); run('commit', '-q', '-m', message); };
  const bump = (...args) => spawnSync(process.execPath, [path.join(copy, 'repo', 'scripts', 'bump-version.cjs'), ...args], { cwd: copy, encoding: 'utf8' });
  const config = path.join(copy, '.git', 'config');
  const start = { config: fs.readFileSync(config), base: run('rev-parse', 'base'), refs: run('for-each-ref'), status: run('status', '--porcelain', '--ignored') };
  // Back to the state above: the lane branch at the base commit, no other ref, no file of the test before.
  const reset = () => {
    fs.writeFileSync(config, start.config);
    run('reset', '-q', '--hard');
    run('checkout', '-q', '-f', '--detach', start.base);
    run('clean', '-ffdxq');
    for (const ref of run('for-each-ref', '--format=%(refname)').split('\n').filter(Boolean)) run('update-ref', '-d', ref);
    run('branch', 'main', start.base);
    run('tag', 'base', start.base);
    run('checkout', '-q', '-b', 'lane');
    assert.deepEqual({ refs: run('for-each-ref'), status: run('status', '--porcelain', '--ignored'), head: run('rev-parse', 'HEAD') }, { refs: start.refs, status: start.status, head: start.base }, 'the shared copy is back at its base');
  };
  return { copy, run, write, read, commit, bump, reset };
}

module.exports = Object.freeze({ gitCopy, trackedFiles, withParser });
