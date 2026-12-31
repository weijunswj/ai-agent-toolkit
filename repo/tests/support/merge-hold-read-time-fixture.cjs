'use strict';

// What the merge hold's read-time tests share: a scratch repository, the hold's and the closing check's own answer to a
// command, and the measure of how a read grows.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const hold = require('../../scripts/toolkit-merge-hold.cjs');
const closure = require('../../scripts/toolkit-issue-closure.cjs');
const hostile = require('./hostile-inputs.cjs');
const { quietGit } = require('./quiet-git.cjs');
const closureGuard = { checkPullRequest: () => ({ status: 'allowed' }) };

const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';

// A clone-shaped repository on a feature branch, origin on github.com, and a temporary home.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-merge-hold-read-time-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo, { recursive: true });
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  quietGit(repo);
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${SHA}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('../toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { repo, options: { closureGuard, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') } } };
}

const BASH = [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']];
const decide = (ctx, [host, tool], command) => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';
// The closing check's own answer to a command.
const closing = ctx => text => closure.issueClosureDecision({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: text } }, { bashMayBePowershell: true, guard: { assertClosable: () => ({ status: 'allowed' }), checkEdit: () => ({ status: 'allowed' }), checkTexts: () => ({ status: 'allowed' }) } });

// Every read below starts at a text long enough for a read that goes back over its text to show (#1807 row 76).
const growth = (read, build, options) => hostile.timing(read, build, { startSize: 8192, ...options });

module.exports = { BASH, closing, context, decide, growth };
