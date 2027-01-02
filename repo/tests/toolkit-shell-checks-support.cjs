'use strict';

// Asks the merge hold, the closing check and the commit and push check about a command's text, as each host's shell tool hands it to them, in a repository of its own.
// The text is only ever read, never run.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const guard = require('../scripts/toolkit-attribution-guard.cjs');
const { checkOutgoing } = require('../scripts/toolkit-push-check.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

const LAUNCH = 'claude -p merge'; const CLOSE = 'gh issue close 1 -R o/r'; const PUSH = 'git push origin HEAD:main';
const MERGE = 'gh pr merge 1 -R owner/a'; const CLOSING_WORDS = 'gh pr edit 1 -R o/r -b Closes:#1'; const CLOSE_API = 'gh api repos/o/r/issues/1 -X PATCH -f state=closed';
// A merge and closings that name no repository, so a move before one decides where it lands.
const OWN_MERGE = `gh pr merge 5 --merge --match-head-commit ${'a'.repeat(40)}`; const OWN_CLOSE = 'gh issue close 5'; const OWN_WORDS = 'gh pr edit 5 -b Closes:#1';
// What the commit and push check refuses, each by a stop of its own.
const SESSION = 'https://claude.ai/code/session_1'; const SIGNED = `git commit -m ${SESSION}`; const SIGNED_PR = `gh pr create -t a -b ${SESSION}`; const FORCED = 'git push --force origin HEAD:feature';
const TO_STORE = 'git push https://github.com/example-owner/evidence-store.git HEAD:feature'; const SENT = 'git push origin HEAD:feature'; const SENT_PR = 'gh pr create -B main -t a -b b';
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
// A governed repository with one commit to send, which holds a made-up credential or plain words, and an evidence store that its computer knows.
function sending(t, secret) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-sending-'))); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a'), home = path.join(root, 'home'); fs.mkdirSync(repo);
  const git = (args, input = '') => assert.equal(spawnSync('git', args, { cwd: repo, input, windowsHide: true }).status, 0, String(args));
  const commit = (ref, text) => `commit ${ref}\ncommitter T <t@example.com> 1767225600 +0000\ndata 1\na\n${ref === 'refs/heads/feature' ? 'from refs/remotes/origin/main\n' : ''}M 644 inline a.js\ndata ${text.length}\n${text}\n`;
  git(['init', '-q', '--template=', '-b', 'feature']); quietGit(repo); fs.appendFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/example-owner/a.git\n');
  git(['fast-import', '--quiet'], commit('refs/remotes/origin/main', '1;\n') + commit('refs/heads/feature', `'${secret ? ['gh', 'p_', 'A1b2C3d4E5f6G7h8'.repeat(2), 'Q9r0'].join('') : 'plain words'}';\n`));
  fs.writeFileSync(path.join(repo, '.git', 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./support/governance-observations.cjs').seedMerged(repo, 'enable', { registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true } });
  return { repo, home, known: new Map() };
}
// The commit and push check as its hooks call it. The home folder is the question's own while it is asked, so no saved file of the computer is read.
// What is sent from the repository never changes, so each way to send it is looked through once, with a minute of its own.
function sent(ctx, command, readers = READERS) {
  const check = target => { const key = JSON.stringify(target); if (!ctx.known.has(key)) ctx.known.set(key, checkOutgoing(target, { budgetMs: 60000 })); return ctx.known.get(key); };
  const home = os.homedir; os.homedir = () => ctx.home;
  try {
    return readers.map(([host, tool_name]) => (guard.attributionDecision({ cwd: ctx.repo, tool_name, tool_input: { command, ...(host === 'codex' ? { workdir: ctx.repo } : {}) } }, { ...(host === 'claude' ? { host } : { sessionFolderOnly: true }), check }).hookSpecificOutput ? 'r' : 'p')).join('');
  } finally { os.homedir = home; }
}
// The closing check is asked from a repository of its own too, never from the folder the program was started in: a closing that names no repository
// is refused where the origin is not on GitHub, moved or not. It holds the one page that a case reads. GH_REPO would be read before the origin, and a
// busy computer gets a minute to say what the origin is, or a refusal for want of time would count as an answer.
delete process.env.GH_REPO;
let asking; const place = () => { if (!asking) { asking = context({ after: done => process.once('exit', done) }).repo; fs.writeFileSync(path.join(asking, 'README.md'), 'A page.\n'); } return asking; };
const closes = (command, guard = GUARDS[0]) => READERS.map(([host, tool_name]) => (closure.issueClosureDecision({ tool_name, cwd: place(), tool_input: { command } }, { guard, bashMayBePowershell: host === 'codex', timeoutMs: 60000, deadline: performance.now() + 60000 })?.deny ? 'r' : 'p')).join('');

module.exports = { CLOSE, CLOSE_API, CLOSING_WORDS, FORCED, GUARDS, LAUNCH, MERGE, OWN_CLOSE, OWN_MERGE, OWN_WORDS, PUSH, READERS, SENT, SENT_PR, SIGNED, SIGNED_PR, TO_STORE, approving, closes, context, held, sending, sent };
