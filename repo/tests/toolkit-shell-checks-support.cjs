'use strict';

// Asks the merge hold and the closing check about a command's text, as each host's shell tool hands it to them, in a repository of its own.
// The text is only ever read, never run.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

const LAUNCH = 'claude -p merge'; const CLOSE = 'gh issue close 1 -R o/r'; const PUSH = 'git push origin HEAD:main';
const MERGE = 'gh pr merge 1 -R owner/a'; const CLOSING_WORDS = 'gh pr edit 1 -R o/r -b Closes:#1'; const CLOSE_API = 'gh api repos/o/r/issues/1 -X PATCH -f state=closed';
// A merge and closings that name no repository, so a move before one decides where it lands.
const OWN_MERGE = `gh pr merge 5 --merge --match-head-commit ${'a'.repeat(40)}`; const OWN_CLOSE = 'gh issue close 5'; const OWN_WORDS = 'gh pr edit 5 -b Closes:#1';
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
// The same with a chat of the user's own, and the approval on record there that `line` gives, or none for ''. A merge that runs uses it up, so
// `held` records it again behind one. The record lies in this context's own folder, as all that a context writes does.
function approving(t, line) {
  const ctx = context(t); const session_id = 'chat'; gate.startSession({ session_id, source: 'startup', cwd: ctx.repo }, ctx.options);
  const record = () => { if (line) assert.equal(hold.recordPrompt({ cwd: ctx.repo, prompt: line, session_id }, { ...ctx.options, host: 'claude' }), 1, line); };
  record(); return { ...ctx, session_id, record };
}
const no = () => ({ status: 'refused', reason: 'open native descendants' }); const yes = () => ({ status: 'allowed' });
const GUARDS = [no, yes].map(answer => ({ assertClosable: answer, checkTexts: answer, checkEdit: answer, checkPullRequest: answer }));
const held = (ctx, command, readers = READERS) => readers.map(([host, tool_name]) => {
  const refused = hold.decide({ cwd: ctx.repo, tool_name, session_id: ctx.session_id, tool_input: { command } }, { ...ctx.options, host })?.deny; if (!refused) ctx.record?.(); return refused ? 'r' : 'p';
}).join('');
// The closing check is asked from a repository of its own too, never from the folder the program was started in: a closing that names no repository
// is refused where the origin is not on GitHub, moved or not. It holds the one page that a case reads. GH_REPO would be read before the origin, and a
// busy computer gets a minute to say what the origin is, or a refusal for want of time would count as an answer.
delete process.env.GH_REPO;
let asking; const place = () => { if (!asking) { asking = context({ after: done => process.once('exit', done) }).repo; fs.writeFileSync(path.join(asking, 'README.md'), 'A page.\n'); } return asking; };
const closes = (command, guard = GUARDS[0]) => READERS.map(([host, tool_name]) => (closure.issueClosureDecision({ tool_name, cwd: place(), tool_input: { command } }, { guard, bashMayBePowershell: host === 'codex', timeoutMs: 60000, deadline: performance.now() + 60000 })?.deny ? 'r' : 'p')).join('');

module.exports = { CLOSE, CLOSE_API, CLOSING_WORDS, GUARDS, LAUNCH, MERGE, OWN_CLOSE, OWN_MERGE, OWN_WORDS, PUSH, READERS, approving, closes, context, held };
