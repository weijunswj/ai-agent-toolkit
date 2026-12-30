'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const hostile = require('./support/hostile-inputs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'repo', 'scripts');
const READER = path.join(SCRIPTS, 'toolkit-plain-git-read.cjs');
const PRELOAD = path.join(__dirname, 'toolkit-test-module-blocker-preload.cjs');
const CLAUDE_HOOK = path.join(SCRIPTS, 'toolkit-governance-hook.cjs');
const CODEX_HOOK = path.join(SCRIPTS, 'toolkit-codex-helper-hook.cjs');
const HELD = /the governance check failed, so nothing runs in this repository|the merge check failed, so this merge or push is refused|Toolkit helper guard failed|files that check for merges, pushes and Toolkit's own folder are missing or damaged/;

// The reader is loaded by path so the hook tests below still run (and fail for the right reason)
// on a base without it.
const plainGitRead = (command) => require(READER).plainGitRead(command);

const READS = [
  'git status', 'git status --short', 'git status -sb', 'git status --porcelain=v2', 'git.exe status', '  git\tstatus  ',
  'git log', 'git log --oneline -5', 'git log --max-count=3 main', 'git log --oneline --graph --decorate --all',
  'git diff', 'git diff --cached', 'git diff --stat HEAD~1 -- repo/scripts', 'git diff main...feature', 'git show HEAD:README.md', 'git show HEAD^',
  'git rev-parse --abbrev-ref HEAD', 'git rev-parse --show-toplevel', 'git rev-parse --git-dir',
];

const NOT_READS = [
  '', ' ', 'git', 'status', 'git status2', 'gitstatus', 'Git status', 'GIT status', 'git Status',
  // Not a read, or not only a read.
  'git push origin feature', 'git commit -m x', 'git branch -D main', 'git remote add x y', 'git config core.fsmonitor x', 'git checkout main', 'git stash',
  'git status && git push origin feature', 'git status; git push', 'git status || git push', 'git status & git push', 'git status | tee x', 'git status > out.txt', 'git status 2>&1', 'git status < x',
  'git status\ngit push origin main', 'git status\r\ngit push origin main', 'git status\r', 'git status\u2028git push',
  // An option before the subcommand changes what runs or where.
  'git -c core.fsmonitor=x status', 'git -C .. status', 'git --git-dir=x status', 'git --work-tree=x status', 'git --exec-path=x status', 'git -p status', 'git --no-pager log',
  // Options that write a file or run a program, also shortened as git accepts them.
  'git diff --no-index a b', 'git diff --output=x', 'git diff --outp=x', 'git diff --ext-diff', 'git diff --ext', 'git log --textconv', 'git show --textconv HEAD', 'git log --format=x', 'git diff -- --output=x',
  'git log -L1,2:file', 'git diff -', 'git status --porcelain=v3', 'git log --max-count=', 'git log --max-count=1x',
  // Another program, or git spelled so a reader might not see it.
  'GIT_DIR=x git status', 'env git status', '/usr/bin/git status', 'C:\\git.exe status', './git status', 'git.cmd status', 'git.exe.bat status',
  'g"it" status', "g'it' status", 'gi\\t status', "$'git' status", 'git "status"', 'git sta\\tus', 'git status `git push`', 'git status $(git push)', 'git status ${x}', 'git status $x',
  // Words a shell expands or reads specially.
  'git status *', 'git status ?', 'git status [a]', 'git status {a,b}', 'git status #', 'git status !x', 'git status @args', 'git status %PATH%', 'git status (x)', 'git status --%', 'git status \u2018x\u2019',
  `git status ${'a'.repeat(5000)}`,
  // PR 1932 G2 M1: words a shell turns into an option. Windows PowerShell 5.1 drops a leading comma
  // (and reads `a,b` as two words); cmd.exe drops a caret.
  'git diff ,--output=x', 'git diff ,-p', 'git diff ,,--output=x', 'git log a,--output=x', 'git diff ,--ext-diff', 'git diff ,--no-index a b',
  'git diff ^--output=x', 'git diff ^-p', 'git diff ^-^--output=x', 'git diff ^-^-p', 'git diff -^-output=x', 'git diff --out^put=x', 'git log ^main',
  // PR 1932 G2 M2: paths that leave the repository (git reads them as diff --no-index) or name
  // Toolkit's own folder or its user-state.
  'git diff --stat ../outside/x.txt ../outside/y.txt', 'git diff a/../../x b', 'git diff ..', 'git diff .../x', 'git diff a/.. b',
  'git diff /etc/x /etc/y', 'git diff ~/x ~/y', 'git diff C:/x/a C:/x/b', 'git diff c:x d:y', 'git diff a=~/x', 'git show HEAD:~/x',
  'git diff --stat /home/u/.ai-agent-toolkit/user-state/a.json /home/u/.ai-agent-toolkit/user-state/b.json',
  'git diff .ai-agent-toolkit/x', 'git diff x/USER-STATE/a', 'git log -- user-state', 'git diff +x', 'git diff =x', 'git diff :x',
];

// Words that stay plain reads under every shell the subset is written for.
const STILL_READS = ['git log main..feature', 'git diff main...feature', 'git show HEAD~2', 'git log HEAD^^ -- .github/workflows', 'git diff ./repo/scripts', 'git log -- a.b/c_d'];

test('a plain git read is one plain line running git status, log, diff, show or rev-parse', () => {
  for (const command of READS) assert.equal(plainGitRead(command), true, command);
  for (const command of NOT_READS) assert.equal(plainGitRead(command), false, JSON.stringify(command));
  for (const value of [undefined, null, 7, ['git', 'status'], { command: 'git status' }]) assert.equal(plainGitRead(value), false, JSON.stringify(value));
  for (const command of STILL_READS) assert.equal(plainGitRead(command), true, command);
});

test('a plain git read in Toolkit\'s own folder or its user-state is not one (PR 1932 G2 M2)', () => {
  const read = require(READER).plainGitRead;
  assert.equal(read('git status', { folders: ['/work/repo'] }), true);
  for (const folders of [['/home/u/.ai-agent-toolkit/source/ai-agent-toolkit'], ['C:\\Users\\u\\.AI-Agent-Toolkit\\x'], ['/work/repo', '/home/u/.ai-agent-toolkit/user-state'], [null], [7], 'x']) {
    assert.equal(read('git status', { folders }), false, JSON.stringify(folders));
  }
});

test('the plain read reader is default-deny for hostile shell and text shapes, alone and after a plain read', () => {
  const list = hostile.shapes;
  hostile.expectDefaultDeny(assert, (text) => plainGitRead(text), list);
  // After `git status` these shapes are only plain words, which git reads as paths or revisions.
  const plainWords = ['null-null', 'null-Null', 'null-NULL', 'null-empty', 'tab-after-colon', 'count-after-number', 'refusal-cancelled', 'refusal-holding', 'condition-should-ci-pass', 'name-yaml-number', 'name-yaml-boolean', 'name-letter-case'];
  hostile.expectDefaultDeny(assert, (text) => plainGitRead(`git status ${text}`), list, { allow: plainWords });
  for (const variant of hostile.variants('git status\ngit push origin main')) assert.equal(plainGitRead(variant.text), false, variant.id);
  assert.equal(plainGitRead(hostile.variants('git status').find(variant => variant.id === 'bom').text), false, 'a byte order mark');
  for (const [name, mark] of Object.entries(hostile.POWERSHELL_QUOTES)) assert.equal(plainGitRead(`git status ${mark}x${mark}`), false, name);
  const result = hostile.timing(plainGitRead, size => `git log ${'a '.repeat(Math.floor(size / 2))}`);
  assert.ok(result.ok, result.message);
});

test('the plain read reader loads nothing, so it works when every other Toolkit module is broken', () => {
  const source = fs.readFileSync(READER, 'utf8');
  assert.deepEqual(source.match(/\brequire\s*\(/g) || [], [], 'no require');
  const blocked = fs.readdirSync(SCRIPTS).filter(name => name.endsWith('.cjs') && name !== path.basename(READER)).join(',');
  const run = spawnSync(process.execPath, ['--require', PRELOAD, '-e', `process.stdout.write(String(require(${JSON.stringify(READER)}).plainGitRead('git status')))`],
    { env: { ...process.env, TOOLKIT_TEST_BLOCKED_MODULES: blocked }, encoding: 'utf8', timeout: 20000 });
  assert.equal(run.stdout, 'true', run.stderr);
});

// The real hook file in a fresh git repository, with the named modules made unloadable.
const MARKERS = /^(?:TOOLKIT_|CLAUDE_CODE_REMOTE$)/;
function hookRun(t, { hook, blocked, payload, args = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-plain-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.git'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !MARKERS.test(key)));
  const run = spawnSync(process.execPath, ['--require', PRELOAD, hook, ...args], {
    cwd: dir, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: dir, ...payload }), env: { ...env, TOOLKIT_TEST_BLOCKED_MODULES: blocked.join(',') }, encoding: 'utf8', timeout: 60000,
  });
  const text = `${run.stdout}${run.stderr}`;
  let denied;
  if (hook === CLAUDE_HOOK) {
    const output = JSON.parse(run.stdout || '{}');
    denied = output.hookSpecificOutput?.permissionDecision === 'deny';
  } else denied = run.status === 2;
  return { denied, text, status: run.status };
}
const claude = (t, blocked, payload) => hookRun(t, { hook: CLAUDE_HOOK, blocked, payload, args: ['--event', 'PreToolUse'] });
const codex = (t, blocked, payload) => hookRun(t, { hook: CODEX_HOOK, blocked, payload });
const bash = (command, tool = 'Bash') => ({ tool_name: tool, tool_input: { command } });

test('Claude Code: with the shell reader missing, a plain git read runs and everything else is still held', (t) => {
  const broken = ['toolkit-shell-call.cjs'];
  for (const payload of [bash('git status'), bash('git log --oneline -5'), bash('git status', 'PowerShell')]) {
    const run = claude(t, broken, payload);
    assert.equal(run.denied, false, `${JSON.stringify(payload)}: ${run.text}`);
  }
  for (const payload of [bash('git push origin feature'), bash('git status && git push origin feature'), bash('git -c core.fsmonitor=x status'), bash('git diff --no-index a b'),
    bash('git status', 'Monitor'), { tool_name: 'Bash', tool_input: { command: ['git', 'status'] } }, { tool_name: 'Write', tool_input: { file_path: 'x', content: 'git status' } }]) {
    const run = claude(t, broken, payload);
    assert.equal(run.denied, true, JSON.stringify(payload));
    assert.match(run.text, HELD, JSON.stringify(payload));
  }
  // When the plain read reader cannot load either, the hold stays.
  const both = claude(t, [...broken, 'toolkit-plain-git-read.cjs'], bash('git status'));
  assert.equal(both.denied, true); assert.match(both.text, HELD);
});

test('Codex: with the shell reader or the governance check missing, a plain git read runs and everything else is still held', (t) => {
  for (const broken of [['toolkit-shell-call.cjs'], ['toolkit-governance-gate.cjs']]) {
    for (const payload of [bash('git status'), { tool_name: 'exec_command', tool_input: { cmd: 'git diff --stat' } }, { tool_name: 'shell', tool_input: { command: 'git rev-parse HEAD', workdir: '.' } }]) {
      const run = codex(t, broken, payload);
      assert.equal(run.status, 0, `${broken} ${JSON.stringify(payload)}: ${run.text}`);
    }
    for (const payload of [bash('git push origin feature'), bash('git status && git push origin feature'), bash('git -c core.fsmonitor=x status'), bash('git diff --no-index a b'),
      { tool_name: 'exec_command', tool_input: { cmd: 'git status', command: 'git push origin feature' } }, { tool_name: 'shell', tool_input: { command: ['git', 'status'] } }, bash('git status', 'Monitor')]) {
      const run = codex(t, broken, payload);
      assert.equal(run.status, 2, `${broken} ${JSON.stringify(payload)}: ${run.text}`);
      assert.match(run.text, HELD, JSON.stringify(payload));
    }
  }
  const both = codex(t, ['toolkit-shell-call.cjs', 'toolkit-plain-git-read.cjs'], bash('git status'));
  assert.equal(both.status, 2); assert.match(both.text, HELD);
});

// PR 1932 G2 M1 and M2: every route the review named, on both hosts, with each broken module.
const USER_STATE = path.join(os.homedir(), '.ai-agent-toolkit', 'user-state').replace(/\\/g, '/');
const OUTSIDE_READS = ['git diff ,--output=pwned.txt', 'git diff ^--output=pwned.txt', 'git diff ,--ext-diff', 'git diff --stat ../outside/x.txt ../outside/y.txt',
  `git diff --stat ${USER_STATE}/a.json ${USER_STATE}/b.json`, `git diff ,--output=${USER_STATE}/a.json`, 'git diff --stat /tmp/x /tmp/y', 'git diff ~/x ~/y'];

test('Claude Code: on the failure path a read that leaves the repository, or a word a shell turns into an option, is held', (t) => {
  for (const broken of [['toolkit-shell-call.cjs'], ['toolkit-governance-gate.cjs']]) {
    for (const tool of ['Bash', 'PowerShell']) {
      for (const command of OUTSIDE_READS) {
        const run = claude(t, broken, bash(command, tool));
        assert.equal(run.denied, true, `${broken} ${tool} ${command}: ${run.text}`);
        assert.match(run.text, command.includes(USER_STATE) && broken[0] !== 'toolkit-shell-call.cjs' ? /Toolkit's user-state files .* must be read and changed only by Toolkit itself/ : HELD, command);
      }
    }
  }
  // A plain read in Toolkit's own folder is held too.
  const toolkit = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-plain-read-home-'));
  t.after(() => fs.rmSync(toolkit, { recursive: true, force: true }));
  const checkout = path.join(toolkit, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
  fs.mkdirSync(path.join(checkout, '.git'), { recursive: true });
  const inside = claude(t, ['toolkit-shell-call.cjs'], { ...bash('git status'), cwd: checkout });
  assert.equal(inside.denied, true, inside.text);
});

test('Codex: on the failure path a read that leaves the repository, names another shell or folder, or a word a shell turns into an option, is held', (t) => {
  const exec = (cmd, extra = {}) => ({ tool_name: 'exec_command', tool_input: { cmd, ...extra } });
  for (const broken of [['toolkit-shell-call.cjs'], ['toolkit-governance-gate.cjs']]) {
    for (const command of OUTSIDE_READS) {
      for (const payload of [bash(command), exec(command), exec(command, { shell: 'powershell.exe' }), exec(command, { shell: 'cmd.exe' })]) {
        const run = codex(t, broken, payload);
        assert.equal(run.status, 2, `${broken} ${JSON.stringify(payload)}: ${run.text}`);
        assert.match(run.text, HELD, JSON.stringify(payload));
      }
    }
    // Another shell program, or a folder outside the chat's, Toolkit's or user-state: held.
    for (const payload of [exec('git status', { shell: 'fish' }), exec('git status', { shell: 'zsh' }), exec('git status', { shell: 7 }),
      exec('git status', { workdir: '..' }), exec('git status', { workdir: os.tmpdir() }), exec('git status', { workdir: USER_STATE }), exec('git status', { workdir: 7 })]) {
      const run = codex(t, broken, payload);
      assert.equal(run.status, 2, `${broken} ${JSON.stringify(payload)}: ${run.text}`);
    }
    // Controls: the shells the subset is written for, and a folder inside the chat's, still read.
    for (const payload of [exec('git status', { shell: 'powershell.exe' }), exec('git status', { shell: 'C:\\Windows\\System32\\cmd.exe' }), exec('git status', { shell: '/bin/bash' }), exec('git log main..feature', { workdir: 'sub' })]) {
      const run = codex(t, broken, payload);
      assert.equal(run.status, 0, `${broken} ${JSON.stringify(payload)}: ${run.text}`);
    }
  }
});
