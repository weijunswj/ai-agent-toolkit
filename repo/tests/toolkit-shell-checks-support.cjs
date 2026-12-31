'use strict';

// Asks the merge hold and the closing check about a command's text, as each host's shell tool hands it to them, in a repository of its own.
// The text is only ever read, never run.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

const LAUNCH = 'claude -p merge'; const CLOSE = 'gh issue close 1 -R o/r'; const PUSH = 'git push origin HEAD:main';
const MERGE = 'gh pr merge 1 -R owner/a'; const CLOSING_WORDS = 'gh pr edit 1 -R o/r -b Closes:#1'; const CLOSE_API = 'gh api repos/o/r/issues/1 -X PATCH -f state=closed';
// Claude's Bash tool, its terminal tab, Codex's shell tool (neither says which shell runs the text) and Claude's PowerShell tool.
const READERS = [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash'], ['claude', 'PowerShell']];
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-oddtext-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a'); fs.mkdirSync(repo); const home = path.join(root, 'home');
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) assert.equal(spawnSync('git', args, { cwd: repo }).status, 0);
  quietGit(repo);
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin'); fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`); fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home });
  return { repo, options: { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {}, registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home } } };
}
const no = () => ({ status: 'refused', reason: 'open native descendants' }); const yes = () => ({ status: 'allowed' });
const GUARDS = [no, yes].map(answer => ({ assertClosable: answer, checkTexts: answer, checkEdit: answer, checkPullRequest: answer }));
const held = (ctx, command, readers = READERS) => readers.map(([host, tool_name]) => (hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host })?.deny ? 'r' : 'p')).join('');
const closes = (command, guard = GUARDS[0]) => READERS.map(([host, tool_name]) => (closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard, bashMayBePowershell: host === 'codex' })?.deny ? 'r' : 'p')).join('');

module.exports = { CLOSE, CLOSE_API, CLOSING_WORDS, GUARDS, LAUNCH, MERGE, PUSH, READERS, closes, context, held };
