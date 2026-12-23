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

// What a lane's pull request changes in these tests: its changelog fragment, and the Projects skill.
const FRAGMENT = 'repo/docs/changelog.d/lane.md';
const SKILL = 'repo/contracts/claude-projects/web-controller-projects/SKILL.md';
const NOTES = 'Title: lane work\n\n### Lane\n\n- **A change:** what it does.\n';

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
  const { copy, run, write, read, commit, commitTracked, bump } = lane;
  return { copy, run, write, read, commit, commitTracked, bump };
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
  const config = path.join(copy, '.git', 'config');
  // No background gc or maintenance after a commit, which could still be writing objects at cleanup.
  fs.appendFileSync(config, '[user]\n\temail = test@example.invalid\n\tname = Test\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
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
  // One git run instead of two, for a change that adds no file: a file git does not know yet stays out.
  const commitTracked = (message) => run('commit', '-q', '-a', '-m', message);
  const bump = (...args) => spawnSync(process.execPath, [path.join(copy, 'repo', 'scripts', 'bump-version.cjs'), ...args], { cwd: copy, encoding: 'utf8' });
  // Every ref, with a star at the branch that is checked out.
  const refs = () => run('for-each-ref', '--format=%(HEAD) %(objectname) %(refname)');
  const status = () => run('status', '--porcelain', '--ignored');
  const start = { config: fs.readFileSync(config), base: run('rev-parse', 'base'), refs: refs(), status: status() };
  // Back to the state above: the lane branch at the base commit, no other ref, no file of the test before.
  // Few git runs, since every test ends with this one.
  const reset = () => {
    fs.writeFileSync(config, start.config);
    run('checkout', '-q', '-f', '-B', 'lane', start.base);
    const kept = ['refs/heads/lane', 'refs/heads/main', 'refs/tags/base'];
    const others = run('for-each-ref', '--format=%(refname)').split('\n').filter((ref) => ref && !kept.includes(ref));
    const moved = spawnSync('git', ['update-ref', '--stdin'], { cwd: copy, encoding: 'utf8', input: [...others.map((ref) => `delete ${ref}\n`), ...kept.map((ref) => `update ${ref} ${start.base}\n`)].join('') });
    assert.equal(moved.status, 0, moved.stderr);
    if (status() !== start.status) run('clean', '-ffdxq');
    assert.deepEqual({ refs: refs(), status: status() }, { refs: start.refs, status: start.status }, 'the shared copy is back at its base');
  };
  return { copy, run, write, read, commit, commitTracked, bump, reset };
}

module.exports = Object.freeze({ FRAGMENT, NOTES, SKILL, gitCopy, trackedFiles, withParser });
