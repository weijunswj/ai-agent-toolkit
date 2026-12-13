'use strict';

// The merge hold's nested-shell reader (nestedRefusal): its refusal names its real cause, and every
// nested runner script it reads spends the command's one brace budget. Each case uses a temporary
// user-state folder and a temporary git repository.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');

// A clone-shaped repository on branch `work`, origin on github.com, and a temporary home.
function feature(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-merge-hold-nested-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'feature');
  fs.mkdirSync(repo);
  for (const args of [['init', '-q', '-b', 'work'], ['remote', 'add', 'origin', 'https://github.com/owner/feature.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') }, environment: {} };
  return (command, { host = 'claude', tool = 'Bash' } = {}) => hold.decide({ cwd: repo, tool_name: tool, tool_input: { command } }, { ...options, host })?.deny || null;
}

// PR 2017 G2 L2 (#1005): past the runner cap the refusal said the command "could run a git push" even
// when it held none. Red before: both hosts gave the push reason for a command with no push.
test('a command past the nested-shell cap is refused for that cause, naming a push only when one is there', (t) => {
  const run = feature(t);
  const shells = "bash -c 'mkdir -p out'; ".repeat(20);
  for (const [host, tool] of [['claude', 'Bash'], ['codex', 'shell']]) {
    const quiet = run(`${shells}gh pr view 5`, { host, tool });
    assert.match(String(quiet), /more than 16 nested shells .*Split it into smaller commands/, host);
    assert.doesNotMatch(String(quiet), /push/, host);
    assert.match(String(run(`${shells}git push origin work`, { host, tool })), /could run a git push through another shell/, host);
    assert.equal(run(`${"bash -c 'mkdir -p out'; ".repeat(10)}gh pr view 5`, { host, tool }), null, `${host}: under the cap`);
  }
});

// PR 2017 G2 L3 (#1005): the runner reader read each nested script with a fresh brace budget, so a
// command whose nested scripts together spend more than its one budget was still read. Red before: the
// push below got the nested-shell reason; now the shared budget runs out first and the brace reason stands.
test('nested runner scripts spend the command\'s one brace budget', (t) => {
  const run = feature(t);
  const padded = `bash -c 'echo a${'{,}'.repeat(40)}b'; `.repeat(15);
  assert.match(String(run(`${padded}git push origin work`)), /brace expansions/);
  assert.equal(run(`${padded}ls`), null, 'no push, merge or user-state: not refused');
});
