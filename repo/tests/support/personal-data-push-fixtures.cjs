'use strict';

// Repositories for the tests of the push check's personal-data part: each with a remote of its own, the guard's settings
// on its main and a new branch to push. Every caught text is put together when the test runs, and refusal() fails when a
// refusal shows any of it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { after } = require('node:test');
const { quietGit } = require('./quiet-git.cjs');
const { BASE_CONFIG, GUARD, PNG, assertNoEcho, pii } = require('./personal-data-fixtures.cjs');
const { outgoingRefusal } = require('../../scripts/toolkit-attribution-guard.cjs');
const { checkOutgoing } = require('../../scripts/toolkit-push-check.cjs');

const CONFIG = '.github/personal-data-guard.json';
const settings = (changes = {}) => `${JSON.stringify({ ...BASE_CONFIG, ...changes }, null, 2)}\n`;
const EMAIL = pii.email('zqmarker.jane', ['marker', 'sg'].join('.'));
const LINE = `Call ${EMAIL} first.\n`;
const fakeToken = () => ['gh', 'p_', 'A1b2C3d4E5f6G7h8'.repeat(2), 'Q9r0'].join('');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-personal-push-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const noHooks = path.join(dir, 'no-hooks');
fs.mkdirSync(noHooks);
function git(cwd, args, { input, status = 0 } = {}) {
  const result = spawnSync('git', ['-c', 'user.name=Fixture Author', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', `core.hooksPath=${noHooks}`, '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', input, windowsHide: true });
  assert.equal(result.status, status, `git ${args[0]}: ${result.stderr}`);
  return result.stdout.trim();
}
function write(repo, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  }
}
const commit = (repo, files, message = 'change') => { write(repo, files); git(repo, ['add', '-A']); git(repo, ['commit', '-q', '--allow-empty', '-m', message]); };

// A repository whose main, with the given guard settings (none: it carries no guard), is on its remote, on a new branch.
const bases = new Map();
let count = 0;
function repository(config = settings(), { remote = 'origin' } = {}) {
  const key = `${remote} ${config}`;
  if (!bases.has(key)) {
    const work = path.join(dir, `base-${bases.size}`);
    const origin = `${work}-origin.git`;
    git(dir, ['init', '-q', '--bare', origin]);
    git(dir, ['init', '-q', work]);
    for (const folder of [origin, work]) quietGit(folder);
    commit(work, { 'README.md': 'A fixture.\n', 'old.md': LINE, ...(config ? { [CONFIG]: config } : {}) }, 'base');
    git(work, ['remote', 'add', remote, origin]);
    git(work, ['push', '-q', remote, 'main']);
    bases.set(key, work);
  }
  const copy = path.join(dir, `work-${count += 1}`);
  fs.cpSync(bases.get(key), copy, { recursive: true });
  git(copy, ['checkout', '-q', '-b', 'feature']);
  return copy;
}
// The check's answer in this process; the hook tests start it in its own, as the hosts do.
const refusal = (command, repo, options = {}) => {
  const reason = outgoingRefusal(command, repo, { check: checkOutgoing, ...options });
  assertNoEcho(assert, reason, EMAIL, command);
  return reason;
};

// The guard's own findings over the same commits, as CI prints them: [place:line rule].
const ciFindings = (repo) => {
  const result = spawnSync(process.execPath, [GUARD, 'range', 'origin/main..HEAD', '--repo', repo], { cwd: repo, encoding: 'utf8', windowsHide: true });
  assert.ok([0, 1].includes(result.status), result.stderr);
  return [...`${result.stdout}${result.stderr}`.matchAll(/^ {2}(commit .+?)(?::(\d+):\d+)? {2}[a-z-]+ {2}(PDG-[A-Z0-9-]+)$/gm)].map(([, place, line, rule]) => `${place}${line ? `:${line}` : ''} ${rule}`);
};
const pushFindings = (reason) => [...reason.matchAll(/^ {2}(commit .+?): [^:]+ \((PDG-[A-Z0-9-]+)\)$/gm)].map(([, place, rule]) => `${place} ${rule}`);

module.exports = Object.freeze({ BASE_CONFIG, CONFIG, EMAIL, LINE, PNG, assertNoEcho, ciFindings, commit, dir, fakeToken, git, pii, pushFindings, refusal, repository, settings, write });
