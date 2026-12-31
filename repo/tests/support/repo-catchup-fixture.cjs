'use strict';

// Shared fixtures for the session-start catch-up tests (toolkit-repo-catchup.cjs): real temporary
// repositories, a bare origin, a seed that pushes to it and the clone a session starts in, and a
// recorder that checks every git call the catch-up makes as it makes it.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const catchup = require('../../scripts/toolkit-repo-catchup.cjs');
const bindingCache = require('../../scripts/toolkit-governance-binding.cjs');
const { quietGit } = require('./quiet-git.cjs');

// The fixtures' git (and the catch-up's, which inherits this environment) reads no global or system
// config, so a Git LFS install or hook template on the test computer changes nothing.
const EMPTY_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-repo-catchup-config-')), 'gitconfig');
fs.writeFileSync(EMPTY_CONFIG, '');
process.env.GIT_CONFIG_GLOBAL = EMPTY_CONFIG;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const REMOTE = 'https://github.com/example-owner/example-repo.git';
const ID = ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false'];

function git(cwd, args, options = {}) {
  return childProcess.execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...options }).trim();
}

function commitFile(repo, file, text, message = `edit ${file}`) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
  git(repo, ['add', '--', file]);
  git(repo, [...ID, 'commit', '--quiet', '-m', message]);
  return git(repo, ['rev-parse', 'HEAD']);
}

// The bare origin, the seed and the clone, built once and copied for each test: building them costs
// several git processes, which is most of a row's time on Windows. The clone's origin URL is relative,
// so a copy points at its own origin.
let TEMPLATE = null;
test.after(() => { if (TEMPLATE) fs.rmSync(TEMPLATE, { recursive: true, force: true }); });
function template() {
  if (TEMPLATE) return TEMPLATE;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-repo-catchup-template-'));
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  const clone = path.join(root, 'clone');
  childProcess.execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin], { windowsHide: true });
  childProcess.execFileSync('git', ['init', '--quiet', '--initial-branch=main', seed], { windowsHide: true });
  for (const folder of [origin, seed]) quietGit(folder);
  commitFile(seed, 'README.md', 'one\n', 'first');
  git(seed, ['push', '--quiet', origin, 'main']);
  childProcess.execFileSync('git', ['clone', '--quiet', '--no-hardlinks', origin, clone], { windowsHide: true });
  quietGit(clone);
  git(clone, ['remote', 'set-url', 'origin', '../origin.git']);
  TEMPLATE = root;
  return root;
}

// { root, origin, seed, clone, control, read(), behind(n) }: the clone is on main tracking origin/main.
// behind(n) pushes n commits from the seed and fetches them into the clone's origin/main, as the
// session start's refresh does; read() is that refresh's fresh result.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-repo-catchup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(template(), root, { recursive: true });
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  const clone = path.join(root, 'clone');
  const control = path.join(root, 'home', '.ai-agent-toolkit');
  let pushed = 0;
  const behind = (count, files = []) => {
    for (let index = 0; index < count; index += 1) {
      pushed += 1;
      const file = files[index] || `file-${pushed}.txt`;
      commitFile(seed, file, `change ${pushed}\n`);
    }
    git(seed, ['push', '--quiet', origin, 'main']);
    // As the session start's refresh does: only origin's default branch, into its tracking ref.
    git(clone, ['fetch', '--quiet', origin, '+refs/heads/main:refs/remotes/origin/main']);
    return git(origin, ['rev-parse', 'main']);
  };
  const read = (at = clone) => ({ refreshed: true, error: null, root: at, default_branch: 'main', commit: git(origin, ['rev-parse', 'main']) });
  return { root, origin, seed, clone, control, behind, read };
}

// Runs git for real and records every call's arguments.
function recorder() {
  const calls = [];
  const runGit = (args, options) => { calls.push(args); TIMEOUTS.set(args, options.timeout); return bindingCache.defaultRunGit(args, options); };
  return { calls, runGit };
}

// Every call a test file's rows made, for its whole-file check.
const ALL_CALLS = [];
// Each call's timeout: reads are bounded, the move never is.
const TIMEOUTS = new Map();
// Checks a row's calls as it makes them (so a row run alone is checked too) and keeps them.
function record(calls) {
  checkCalls(calls);
  ALL_CALLS.push(...calls);
}
function run(f, read = f.read(), extra = {}) {
  const spy = recorder();
  const line = catchup.catchUp(read, { runGit: spy.runGit, controlRoot: f.control, environment: { ...process.env }, ...extra });
  record(spy.calls);
  return { line, calls: spy.calls };
}

const head = repo => git(repo, ['rev-parse', 'HEAD']);
// The reason, then its one step as a sentence of its own.
const NOT_MOVED = /^Toolkit: local main is (\d+) commits? behind origin\/main and was not moved: (.+?)\. (?:With the user's yes, |The agent |The next session start )[^]*\.$/;

// A setup whose pull request holds files it also wrote into the checkout (an older governance turn-on):
// origin gains the files in one commit while the clone keeps the same bytes untracked.
const LEFTOVERS = Object.freeze({
  '.github/plain-text.json': '{\n  "schema": "fixture"\n}\n',
  '.github/scripts/plain-text-check.cjs': '#!/usr/bin/env node\nconsole.log("fixture");\n',
  '.github/dependabot.yml': 'version: 2\nupdates: []\n',
});
function setupLeftovers(f, files = LEFTOVERS) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(f.seed, file)), { recursive: true });
    fs.writeFileSync(path.join(f.seed, file), text);
    git(f.seed, ['add', '--', file]);
  }
  git(f.seed, [...ID, 'commit', '--quiet', '-m', 'governance setup']);
  git(f.seed, ['push', '--quiet', f.origin, 'main']);
  git(f.clone, ['fetch', '--quiet', f.origin, '+refs/heads/main:refs/remotes/origin/main']);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(f.clone, file)), { recursive: true });
    fs.writeFileSync(path.join(f.clone, file), text);
  }
  return git(f.origin, ['rev-parse', 'main']);
}
const bytesOf = (root, files) => Object.fromEntries(Object.keys(files).map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')]));

const writeFiles = (root, files) => {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
};
const MOVED = /^Toolkit: brought local main up to date with origin\/main \([0-9a-f]{7} to [0-9a-f]{7}, \d+ commits?\)\.$/;
// A git call's verb (the first word after any -c pairs or global flags).
const verbOf = args => { let index = 0; while (index < args.length && args[index].startsWith('-')) index += args[index] === '-c' ? 2 : 1; return args[index]; };

// The catch-up only ever runs the allowed read verbs and one fast-forward: every call is checked,
// and the verbs seen are returned.
function checkCalls(calls) {
  const verbs = new Set();
  for (const args of calls) {
    const verb = verbOf(args);
    verbs.add(verb);
    assert.ok(catchup.ALLOWED_VERBS.includes(verb), `allowed verb: ${args.join(' ')}`);
    assert.doesNotMatch(args.join(' '), /(^| )(reset|checkout|switch|stash|rebase|pull|push|update-ref|branch|clean|fetch)( |$)|--force|(^| )-f( |$)/, args.join(' '));
    if (verb === 'merge') {
      // The only write: a fast-forward with hooks off that never enters a submodule or overwrites an
      // ignored file.
      assert.match(args[1], /^core\.hooksPath=.+toolkit-catchup-hooks-/);
      assert.deepEqual(args.slice(2, 9), ['-c', 'submodule.recurse=false', 'merge', '--ff-only', '--no-overwrite-ignore', '--no-stat', '--quiet'], args.join(' '));
      assert.equal(args.length, 10);
      assert.match(args[9], /^[0-9a-f]{40}$/);
    }
    assert.equal(TIMEOUTS.get(args), verb === 'merge' ? undefined : 5000, `timeout: ${args.join(' ')}`);
    if (verb === 'config') assert.ok(['--get', '--get-regexp'].includes(args[1]), `config only reads: ${args.join(' ')}`);
  }
  return verbs;
}

module.exports = Object.freeze({
  ALL_CALLS, ID, LEFTOVERS, MOVED, NOT_MOVED, REMOTE, TIMEOUTS,
  bytesOf, checkCalls, commitFile, fixture, git, head, record, recorder, run, setupLeftovers, verbOf, writeFiles,
});
