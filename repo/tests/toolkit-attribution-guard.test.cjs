'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { spawnSync } = childProcess;
const test = require('node:test');
const { FORCE_MESSAGE, attributionRefusal, attributionDecision, forceRefusal, MESSAGE } = require('../scripts/toolkit-attribution-guard.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const trailer = 'Co-Authored-By: Claude <noreply@anthropic.com>';

function messageFiles(t) {
  const scratch = path.join(repoRoot, '.tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratch, 'toolkit-attribution-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'msg.txt'), 'Fix the thing\n');
  fs.writeFileSync(path.join(dir, 'body.md'), 'Summary\n\nGenerated with [Claude Code](https://claude.com/claude-code)\n');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'msg.txt'), `Fix\n\n${trailer}\n`);
  fs.writeFileSync(path.join(dir, 'sub', 'body.md'), 'Harmless summary\n');
  return dir;
}

test('every attribution form in git commit and gh pr create/edit is refused', (t) => {
  const dir = messageFiles(t);
  for (const command of [
    `git commit -m "Fix the thing" -m "${trailer}"`,
    `git commit --amend -m "Fix\n\nClaude-Session: https://claude.ai/code/session_01ABC"`,
    'git commit -F sub/msg.txt',
    'git commit --file=sub/msg.txt',
    `git commit -F - <<'EOF'\nFix the thing\n\n${trailer}\nEOF`,
    'gh pr create --title "x" --body "See https://claude.ai/code/session_01XYZ for the run"',
    'gh pr edit 12 --body-file body.md',
    'gh pr create --title x --body-file=body.md',
    'cd repo && git -c core.editor=true commit -m "x\n\nGenerated with Claude Code"',
    'git commit -Fsub/msg.txt',
    `gh pr merge 12 --squash --body "${trailer}"`,
    'gh pr merge 12 --body-file body.md',
    `git -C sub commit -F msg.txt`,
    'git -c core.editor=true -C sub commit -F msg.txt',
    'git -C sub commit -m x && gh pr create --title x --body-file body.md'
  ]) {
    assert.equal(attributionRefusal(command, dir), MESSAGE, command);
  }
});

test('git message paths survive Bash and PowerShell line continuations', (t) => {
  const dir = messageFiles(t);
  for (const escape of ['\\', '`']) for (const newline of ['\n', '\r\n']) {
    assert.equal(attributionRefusal(`git -C sub commit ${escape}${newline}-F msg.txt`, dir), MESSAGE);
    assert.equal(attributionRefusal(`git ${escape}${newline}-C sub commit -F msg.txt`, dir), MESSAGE);
  }
});

test('raw command detection screens wrappers, substitutions and shell-specific quoting', (t) => {
  const dir = messageFiles(t);
  const commands = [
    ['heredoc with apostrophe', `cat > msg.txt <<'EOF'\nFix what doesn't work\n${trailer}\nEOF\ngit commit -F msg.txt`],
    ['subshell', `(git commit -m "${trailer}")`],
    ['command substitution', `x=$(git commit -m "${trailer}")`],
    ['bash wrapper', `bash -c "git commit -m '${trailer}'"`],
    ['PowerShell wrapper', `powershell -Command "git commit -m '${trailer}'"`],
    ['cmd wrapper', `cmd /c "git commit -m '${trailer}'"`],
    ['PowerShell trailing backslash', `Write-Output "C:\\repo\\"; git commit -m "${trailer}"`],
    ['backtick before closing quote', 'echo "note`"; git commit -m "' + trailer + '"'],
    ['ANSI-C apostrophe', "echo $'it\\'s'; git commit -m \"" + trailer + '"'],
    ['PowerShell here-string', `$m = @'\nFix what doesn't work\n${trailer}\n'@\ngit commit -m $m`],
    ['PowerShell call operator', `& git commit -m "${trailer}"`],
    ['wrapped PR merge', `bash -c "gh pr merge 12 --body '${trailer}'"`],
  ];
  for (const [label, command] of commands) assert.equal(attributionRefusal(command, dir), MESSAGE, label);
});

test('unpaired message and body files still get the legacy and base-folder screens', (t) => {
  const dir = messageFiles(t);
  for (const command of [
    "cat <<'EOF'\nFix what doesn't work\nEOF\ngit commit -F sub/msg.txt",
    '(git commit -F sub/msg.txt )',
    'x=$(git commit -F sub/msg.txt )',
    'bash -c "git commit -F sub/msg.txt"',
    'powershell -Command "git commit -F sub/msg.txt"',
    'cmd /c "git commit -F sub/msg.txt"',
    'bash -c "git -C sub commit -F msg.txt"',
    "echo doesn't; git -C sub commit -F msg.txt",
    'git status --file=sub/msg.txt ; git commit -m x',
    'git commit -- --body-file=body.md',
    'bash -c "gh pr create --body-file body.md"',
  ]) assert.equal(attributionRefusal(command, dir), MESSAGE, command);
  fs.writeFileSync(path.join(dir, 'msg.txt'), trailer);
  assert.equal(attributionRefusal('bash -c "git -C sub/clean commit -F msg.txt"', dir), MESSAGE);
});

test('quoted and escaped separators stay inside the same git command', (t) => {
  const dir = messageFiles(t);
  for (const separator of [';', '&&', '||', '|', '\n']) for (const quote of ['"', "'"]) {
    const command = `git -C sub commit -m ${quote}fix ${separator} notes${quote} -F msg.txt`;
    assert.equal(attributionRefusal(command, dir), MESSAGE, command);
  }
  assert.equal(attributionRefusal('git -C sub commit -m fix\\;notes -F msg.txt', dir), MESSAGE);
  assert.equal(attributionRefusal('git -C sub commit -m fix`|notes -F msg.txt', dir), MESSAGE);
  fs.writeFileSync(path.join(dir, 'sub', 'msg; notes.txt'), trailer);
  assert.equal(attributionRefusal('git -C sub commit --file="msg; notes.txt"', dir), MESSAGE);
});

test('all value-taking git global options leave later -C options visible', (t) => {
  const dir = messageFiles(t);
  for (const option of ['-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']) {
    assert.equal(attributionRefusal(`git ${option} commit -C sub commit -F msg.txt`, dir), MESSAGE, option);
    if (option.startsWith('--')) assert.equal(attributionRefusal(`git ${option}=commit -C sub commit -F msg.txt`, dir), MESSAGE, `${option}=`);
  }
  for (const option of ['--exec-path=commit', '--git-dir=sub/.git', '--no-pager']) {
    assert.equal(attributionRefusal(`git ${option} -C sub commit -F msg.txt`, dir), MESSAGE, option);
  }
  assert.equal(attributionRefusal('git --git-dir sub/.git -C sub commit -F msg.txt', dir), MESSAGE);
  assert.equal(attributionRefusal('git --work-tree sub -C sub commit -F msg.txt', dir), MESSAGE);
  for (const git of ['git.exe', '/usr/bin/git', '"C:\\Program Files\\Git\\cmd\\git.exe"']) {
    assert.equal(attributionRefusal(`${git} -C sub commit -F msg.txt`, dir), MESSAGE, git);
  }
});

test('repeated -C options compose and affect only files in that git command', (t) => {
  const dir = messageFiles(t);
  fs.mkdirSync(path.join(dir, 'sub', 'nested'));
  fs.writeFileSync(path.join(dir, 'sub', 'nested', 'msg.txt'), trailer);
  fs.mkdirSync(path.join(dir, 'sub', 'clean'));
  fs.writeFileSync(path.join(dir, 'sub', 'clean', 'msg.txt'), 'Harmless message\n');
  assert.equal(attributionRefusal('git -C sub -C nested commit -F msg.txt', dir), MESSAGE);
  assert.equal(attributionRefusal('git -Csub -Cnested commit -Fmsg.txt', dir), MESSAGE);
  assert.equal(attributionRefusal('git -C sub -C clean commit -F msg.txt', dir), '');
  assert.equal(attributionRefusal('git -C sub -C "" commit -F msg.txt', dir), MESSAGE);
  for (const separator of [';', '&&', '||', '|', '\n']) {
    assert.equal(attributionRefusal(`git -C sub status ${separator} git commit -F msg.txt`, dir), '');
    assert.equal(attributionRefusal(`git -C sub commit -m x ${separator} gh pr create --body-file body.md`, dir), MESSAGE);
  }
});

test('long command detection is bounded and commands beyond the limit are refused', () => {
  const started = performance.now();
  assert.equal(attributionRefusal('git '.repeat(20000)), '');
  assert.equal(attributionRefusal('git -c x=y '.repeat(20000)), '');
  assert.match(attributionRefusal('x'.repeat(1024 * 1024 + 1)), /character limit/);
  assert.ok(performance.now() - started < 1000, 'long commands must return promptly');
});

test('repeated -C resolution is capped before paths can grow quadratically', (t) => {
  const dir = messageFiles(t);
  assert.equal(attributionRefusal(`git ${'-C "" '.repeat(64)}commit -m x`, dir), '');
  const started = performance.now();
  for (const command of [
    `git ${'-C -C '.repeat(50000)}`,
    `git ${'-C segment '.repeat(50000)}commit -F msg.txt`,
    `git ${'-Csegment '.repeat(50000)}commit -F msg.txt`,
    `git ${'-C "" '.repeat(65)}commit -m x`,
  ]) assert.match(attributionRefusal(command, dir), /64 git -C options per command/);
  assert.ok(performance.now() - started < 1500, 'repeated -C options must return promptly');
});

test('ordinary commits, PRs and other commands pass, even when they mention Claude', () => {
  for (const command of [
    'git commit -m "Document how Claude Code reads AGENTS.md"',
    'gh pr create --title "Claude Code settings" --body "Adds the Claude Code settings question"',
    `echo "${trailer}"`,
    'git log --grep "Co-Authored-By: Claude"',
    'git commit -F missing-file.txt'
  ]) {
    assert.equal(attributionRefusal(command, os.tmpdir()), '', command);
  }
  assert.deepEqual(attributionDecision({ tool_input: {} }), {});
});

// Named failure (PR 1967 G2 M3): braced words of empty groups after a push took minutes to read, so
// the hook ran out of time and Codex ran the push; spending the shared brace budget now refuses it,
// with the reason, where the command names git or gh.
test('a command whose brace expansions spend the reader budget is refused where it names git or gh', () => {
  const pad = ` ${'{,}'.repeat(13)}`.repeat(10000);
  const reason = command => attributionDecision({ tool_name: 'Bash', cwd: os.tmpdir(), tool_input: { command } }).hookSpecificOutput?.permissionDecisionReason || '';
  const started = Date.now();
  for (const command of [`git push origin feature${pad}`, `g{i,}t commit -m x${pad}`, `gh pr create${pad}`]) assert.match(reason(command), /brace expansions/, command.slice(0, 30));
  assert.equal(reason(`echo hello${pad}`), '');
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

// PR 2072 G2 L2 (#1005): `gh pr new` is gh's own alias of `gh pr create`, but the attribution reader
// and the credential check's pull request reader read only `create`, so a Co-Authored-By trailer or a
// generated footer on `gh pr new` got no decision. Red before: each one passed.
test('gh pr new, the alias of gh pr create, is read as gh pr create', () => {
  const reason = command => attributionDecision({ tool_name: 'Bash', cwd: os.tmpdir(), tool_input: { command } }).hookSpecificOutput?.permissionDecisionReason || '';
  for (const command of [
    'gh pr new --title x --body "Co-Authored-By: Claude <noreply@anthropic.com>"',
    'gh pr new --title x --body "Generated with [Claude Code](https://claude.com/claude-code)"',
    'g\\h pr n\\ew --title x --body "Co-Authored-By: Claude <noreply@anthropic.com>"',
    'gh --% pr new --title x --body "Co-Authored-By: Claude <noreply@anthropic.com>"',
  ]) assert.match(reason(command), /attribution|Co-Authored-By|Generated/i, command);
  assert.equal(reason('gh pr new --title x --body "Adds the Claude Code settings question"'), '');
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const [target] = outgoingTargets('gh pr new --base main --head topic --title x --body y', os.tmpdir(), 'bash');
  assert.deepEqual([target?.pullRequest, target?.base, target?.sources], [true, 'main', ['topic']]);
  assert.deepEqual(outgoingTargets('gh pr view --head topic', os.tmpdir(), 'bash'), []);
});

// Named failure (PR 1967 G2d L5): each quoted script a shell runs (bash -c '...') was read with a
// fresh brace budget, so 10,000 of them, each with twelve empty groups, took many seconds to read.
// They now share the line's one budget, so spending it refuses the call in time.
test('nested scripts share the command line\'s one brace budget', () => {
  const nested = Array(10000).fill(`bash -c 'git status ${'{,}'.repeat(12)}'`).join('; ');
  const started = Date.now();
  assert.match(attributionDecision({ tool_name: 'Bash', cwd: os.tmpdir(), tool_input: { command: nested } }).hookSpecificOutput?.permissionDecisionReason || '', /brace expansions/);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

// PowerShell's stop-parsing word `--%` hands the rest of the line to gh as it is, so gh still runs
// `pr create`. Unquoted, it is dropped before the attribution, push and credential checks read the
// command; quoted, it is an ordinary argument that gh refuses, so the command stays data.
test('a stop-parsing --% word does not hide gh pr create, edit or merge from the attribution check', (t) => {
  const dir = messageFiles(t);
  const continued = '`\n';
  for (const command of [
    `gh --% pr create --title x --body "${trailer}"`,
    `gh --% pr edit 12 --body "${trailer}"`,
    `gh --% pr merge 12 --squash --body "${trailer}"`,
    'gh --% pr create --title x --body-file body.md',
    'gh --% pr edit 12 --body-file=body.md',
    'gh --% --% pr create --title x --body-file body.md',
    `gh ${continued}--% pr create --title x --body-file body.md`,
    `gh.exe --% pr create --title x --body "${trailer}"`,
    `git --% commit -m x -m "${trailer}"`,
    `& gh --% pr create --title x --body "${trailer}"`,
  ]) {
    assert.equal(attributionRefusal(command, dir), MESSAGE, command);
    for (const [tool_name, host] of [['Bash', 'claude'], ['PowerShell', 'claude'], ['Bash', 'codex'], ['exec_command', 'codex']]) {
      const decision = attributionDecision({ tool_name, cwd: dir, tool_input: { command } }, { host, check: () => ({}) });
      assert.equal(decision.hookSpecificOutput?.permissionDecisionReason, MESSAGE, `${host} ${tool_name}: ${command}`);
    }
  }
  for (const command of [
    'gh --% pr create --title "Claude Code settings" --body "Adds the Claude Code settings question"',
    'gh --% pr create --title x --body-file sub/body.md',
    "gh '--%' pr create --title x --body-file body.md",
    'gh "--%" pr create --title x --body-file body.md',
    'echo gh --% pr create',
  ]) {
    assert.equal(attributionRefusal(command, dir), '', command);
  }
  // Every line-break shape in the shared hostile set still leaves the pull request refused.
  for (const { id, text } of require('./support/hostile-inputs.cjs').variants(`git status\ngh --% pr create --title x --body "${trailer}"`)) {
    assert.equal(attributionRefusal(text, dir), MESSAGE, id);
  }
  // The push and credential check reads the same pull request.
  assert.deepEqual(outgoingChanges('gh --% pr create --base release --head owner:topic --title x', dir), [{ folder: dir, pullRequest: true, base: 'release', sources: ['topic'] }]);
  assert.deepEqual(outgoingChanges("gh '--%' pr create --base release", dir), []);
});

test('trailers accept colon or equals separators with optional spaces', () => {
  for (const separator of [':', '=', ' : ', ' = ', '\t=\t']) {
    for (const trailer of [`Co-Authored-By${separator}Claude <noreply@anthropic.com>`, `Claude-Session${separator}session_123`]) {
      assert.equal(attributionRefusal(`git commit --trailer "${trailer}"`), MESSAGE);
      assert.equal(attributionRefusal(`git commit --trailer=${trailer}`), MESSAGE);
    }
  }
  assert.equal(attributionRefusal('git commit -m "Co-Authored-By=Human <human@example.com>"'), '');
  assert.equal(attributionRefusal('git commit -m "Describe Claude-Session settings and co-authored-by examples"'), '');
  const started = performance.now();
  assert.equal(attributionRefusal(`git commit -m "${'co-authored-by '.repeat(40000)}"`), '');
  assert.ok(performance.now() - started < 2000, 'trailer matching must stay linear');
});

test('unquoted parentheses separate commands without changing quoted or escaped paths', (t) => {
  const dir = messageFiles(t);
  for (const command of ['(git commit -F sub/msg.txt)', 'x=$(git commit -F sub/msg.txt)', '(git -C sub commit -F msg.txt)']) {
    assert.equal(attributionRefusal(command, dir), MESSAGE, command);
  }
  fs.writeFileSync(path.join(dir, 'msg(1).txt'), trailer);
  assert.equal(attributionRefusal('git commit -F "msg(1).txt"', dir), MESSAGE);
  assert.equal(attributionRefusal('git commit -F msg\\(1\\).txt', dir), MESSAGE);
});

test('git short-option bundles respect the first value-taking option', (t) => {
  const dir = messageFiles(t);
  for (const option of ['-sF sub/msg.txt', '-asF sub/msg.txt', '-sFsub/msg.txt', '-asFsub/msg.txt']) {
    assert.equal(attributionRefusal(`git commit ${option}`, dir), MESSAGE, option);
  }
  fs.writeFileSync(path.join(dir, 'F'), trailer);
  for (const option of ['-amF', '-acF', '-aCF', '-atF', '-am F']) {
    assert.equal(attributionRefusal(`git commit ${option}`, dir), '', option);
  }
  assert.equal(attributionRefusal('gh pr create -sFsub/msg.txt', dir), '');
});

test('file-option screening is capped and bounded with long directories', (t) => {
  const dir = messageFiles(t);
  assert.equal(attributionRefusal(`git commit ${'-F msg.txt '.repeat(64)}`, dir), '');
  assert.equal(attributionRefusal(`git commit ${'-F msg.txt '.repeat(64)}; git commit ${'-F msg.txt '.repeat(64)}`, dir), '');
  const started = performance.now();
  for (const command of [
    `git commit ${'-F f '.repeat(80000)}`,
    `git commit ${'-sFf '.repeat(80000)}`,
    `bash -c "git commit ${'-F f '.repeat(80000)}"`,
    `bash -c "git commit ${'-F f '.repeat(40)}"; bash -c "git commit ${'-F f '.repeat(40)}"`,
    `git commit ${'--body-file=- '.repeat(65)}`,
  ]) assert.match(attributionRefusal(command, dir), /64 file options.*Split/);
  assert.equal(attributionRefusal(`git -C ${'x'.repeat(200000)} commit ${'-F x '.repeat(60)}`, dir), '');
  assert.ok(performance.now() - started < 2000, 'file screening must return promptly');
});

test('each resolved file is inspected once per call, including legacy and missing files', (t) => {
  const dir = messageFiles(t);
  const originalStat = fs.statSync;
  const originalRead = fs.readFileSync;
  const stats = []; const reads = [];
  t.mock.method(fs, 'statSync', (file, ...args) => { stats.push(file); return originalStat(file, ...args); });
  t.mock.method(fs, 'readFileSync', (file, ...args) => { reads.push(file); return originalRead(file, ...args); });
  assert.equal(attributionRefusal('git commit -F msg.txt -F ./msg.txt -F missing ; bash -c "git commit -F msg.txt -F missing"', dir), '');
  assert.equal(stats.filter((file) => file === path.join(dir, 'msg.txt')).length, 1);
  assert.equal(stats.filter((file) => file === path.join(dir, 'missing')).length, 1);
  assert.equal(reads.filter((file) => file === path.join(dir, 'msg.txt')).length, 1);
  assert.equal(attributionRefusal('git commit -F msg.txt', dir), '');
  assert.equal(reads.filter((file) => file === path.join(dir, 'msg.txt')).length, 2, 'cache must not outlive the call');
});

test('the Claude Code hook refuses with exit 2 and a deny decision, and passes everything else', () => {
  const hook = path.join(repoRoot, 'repo', 'scripts', 'toolkit-claude-attribution-hook.cjs');
  const refused = spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: 'Bash', cwd: os.tmpdir(), tool_input: { command: `git commit -m "x" -m "${trailer}"` } }), encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.equal(JSON.parse(refused.stdout).hookSpecificOutput.permissionDecision, 'deny');
  const allowed = spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } }), encoding: 'utf8' });
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stdout, '');
  const powershell = spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: 'PowerShell', cwd: os.tmpdir(), tool_input: { command: `git commit -m "x" -m "${trailer}"` } }), encoding: 'utf8' });
  assert.equal(powershell.status, 2);
  // Input that is not JSON passes in a plain folder; in governed work it is refused (toolkit-claude-attribution-hook.test.cjs).
  const plain = { ...process.env }; for (const name of ['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256']) delete plain[name];
  const unreadable = spawnSync(process.execPath, [hook], { input: 'not json', encoding: 'utf8', cwd: os.tmpdir(), env: plain });
  assert.equal(unreadable.status, 0);
});

test('both plugins route shell commands to the attribution check', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(repoRoot, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
  const bash = claude.hooks.PreToolUse.find((group) => group.matcher === 'Bash|PowerShell|Monitor|mcp__terminal__run_in_terminal');
  assert.equal(bash.hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/toolkit-claude-attribution-hook.cjs"');
  const codex = JSON.parse(fs.readFileSync(path.join(repoRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
  assert.ok(new RegExp(codex.hooks.PreToolUse[0].matcher).test('Bash'));
  const helper = spawnSync(process.execPath, [path.join(repoRoot, 'repo', 'scripts', 'toolkit-codex-helper-hook.cjs')], {
    input: JSON.stringify({ tool_name: 'Bash', cwd: os.tmpdir(), tool_input: { command: 'gh pr create --body "Generated with Claude Code"' } }), encoding: 'utf8'
  });
  assert.equal(JSON.parse(helper.stdout.trim().split('\n').pop()).hookSpecificOutput.permissionDecision, 'deny');
});

// Folders shaped like repositories (a .git folder is enough): Toolkit-governed (by its working-tree
// binding), guarded, or neither.
function guardRepos(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (name, files) => {
    const root = path.join(dir, name);
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    return root;
  };
  return {
    governed: make('governed', { '.github/toolkit-programme.json': '{ "schema": "toolkit.programme-binding.v2", "governance": "enabled" }\n' }),
    guarded: make('guarded', { '.github/personal-data-guard.json': '{}\n' }),
    plain: make('plain', { 'AGENTS.md': '# Rules\n' }),
    store: make('store', { '.git/config': '[remote "origin"]\n\turl = https://github.com/owner/TRANSPORT-evidence.git\n' }),
  };
}

test('commands that skip commit or push checks are a written rule: the shell hooks let them through', (t) => {
  const repos = guardRepos(t);
  for (const root of [repos.governed, repos.guarded, repos.plain]) {
    for (const command of ['git commit -n -m x', 'git commit --no-verify -m x', 'git -c core.hooksPath=/dev/null commit -m x', 'git config core.hooksPath .nothing', 'bash -c "git commit --no-verify -m x"']) {
      assert.equal(forceRefusal(command, root), '', `${path.basename(root)}: ${command}`);
      assert.deepEqual(attributionDecision({ tool_name: 'Bash', cwd: root, tool_input: { command } }), {}, `${path.basename(root)}: ${command}`);
    }
  }
});

test('force pushes are refused in governed and guarded repositories and to evidence stores', (t) => {
  const repos = guardRepos(t);
  const forced = [
    'git push --force',
    'git push -f origin feature',
    'git push -uf origin feature',
    'git push --force-with-lease',
    'git push --force-with-lease=main:abc123 origin main',
    'git push --forc',
    'git push origin +main',
    'git push origin +HEAD:main',
    'git push --mirror',
    'bash -c "git push --force origin main"',
  ];
  for (const root of [repos.governed, repos.guarded, repos.store]) {
    for (const command of forced) assert.equal(forceRefusal(command, root), FORCE_MESSAGE, `${path.basename(root)}: ${command}`);
  }
  assert.equal(forceRefusal('git push https://github.com/owner/TRANSPORT-evidence.git +main', repos.plain), FORCE_MESSAGE, 'a store named on the command line');
  for (const command of ['git push origin main', 'git push -u origin feature', 'git push -o ci.skip origin main', 'git push --follow-tags origin main', 'git push origin :old-branch']) {
    assert.equal(forceRefusal(command, repos.store), '', command);
  }
  for (const command of forced) assert.equal(forceRefusal(command, repos.plain), '', `plain repository: ${command}`);
});

test('location options still move the separate force-push check to its target', (t) => {
  const repos = guardRepos(t);
  const forms = ['Set-Location -LiteralPath', 'Set-Location -Path', 'cd -P', 'cd -L', 'cd -e -@', 'cd /d', 'pushd', 'chdir', 'sl -Path'];
  for (const form of forms) {
    for (const target of ['../governed', repos.governed]) {
      assert.equal(forceRefusal(form + ' "' + target + '"; git push --force origin feature', repos.plain), FORCE_MESSAGE, form);
    }
    assert.equal(forceRefusal(form + ' "' + repos.plain + '"; git push --force origin feature', repos.governed), '', form);
  }
  assert.equal(forceRefusal('Set-Location -LiteralPath ../governed -PassThru; git push --force', repos.plain), FORCE_MESSAGE);
});

test('only a whole plain git line marks an unknown-folder push safe for checking every HEAD', () => {
  const folder = os.tmpdir();
  for (const command of ['git push', 'git push origin HEAD', 'git push origin feature', 'git.exe push origin HEAD']) {
    assert.deepEqual(outgoingChanges(command, folder, 0, [], false), [{
      folder, remote: command.includes('origin') ? 'origin' : '', sources: command.includes('HEAD') ? ['HEAD'] : command.includes('feature') ? ['feature'] : [],
      plainGit: true, folderConfirmed: false,
    }], command);
  }
  const forms = ['cd', 'pushd', 'popd', 'chdir', 'Set-Location', 'sl', 'Push-Location', 'Pop-Location'];
  const wrappers = ['', '& ', '&', '. ', '(', '{', 'env ', 'pwsh -Command "'];
  const commands = [
    "& 'Set-Location' -LiteralPath .\\other; git push origin HEAD:feature",
    'Set-Location -LiteralPath ./other -PassThru; git push origin HEAD',
    'cd -P ./other; git push origin HEAD', 'cd /d ./other; git push origin HEAD',
    'git status; git push origin HEAD', 'echo "cd"; git push origin HEAD',
    "echo 'sl other'; git push origin HEAD", 'git push origin HEAD; echo done',
    'git push origin HEAD; git push origin HEAD',
    'git push -o "$(run)" origin HEAD',
    'git push origin HEAD %NAME%',
  ];
  for (const form of forms) {
    for (const wrapper of wrappers) {
      const end = wrapper === '(' ? ')' : wrapper === '{' ? '}' : wrapper.includes('pwsh') ? '"' : '';
      commands.push(wrapper + form + ' -LiteralPath ./other' + end + '; git push origin HEAD');
    }
  }
  for (const command of commands) {
    const [target] = outgoingChanges(command, folder, 0, [], false);
    assert.equal(target?.folderConfirmed, false, command);
    assert.equal(target?.plainGit, false, command);
    assert.equal(Object.hasOwn(target, 'folderMoved'), false, 'superseded location flag is gone');
  }
  assert.equal(outgoingChanges('pwsh -Command "git push origin HEAD"', folder, 0, [], false)[0]?.plainGit, false, 'nested script cannot become a plain whole line');
});

test('absolute folder confirmation and host-confirmed calls keep their existing paths', () => {
  const folder = os.tmpdir();
  for (const command of ['cd "' + folder + '"; git push origin HEAD', 'git -C "' + folder + '" push origin HEAD',
    '& sl other; cd "' + folder + '"; git push origin HEAD']) {
    assert.deepEqual(outgoingChanges(command, folder, 0, [], false), [
      { folder, remote: 'origin', sources: ['HEAD'] },
    ], command);
  }
  for (const shell of ['posix', 'powershell']) {
    const assignment = shell === 'posix' ? "d='" + folder + "'" : "$d = '" + folder + "'";
    assert.deepEqual(outgoingChanges(assignment + '; Set-Location $d; git push', folder, 0, [], false, shell), [
      { folder, remote: '', sources: [] },
    ], shell);
  }
  assert.deepEqual(outgoingChanges('& sl other; git push origin HEAD', folder), [
    { folder, remote: 'origin', sources: ['HEAD'] },
  ]);
});

test('N3: a governed repository is protected by its merged state or its working-tree binding, never by a governed block alone', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-bypass-state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registryOptions = { registryPath: path.join(dir, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true };
  const repo = (name, { block = false, binding = null } = {}) => {
    const root = path.join(dir, name);
    fs.mkdirSync(root, { recursive: true });
    childProcess.execFileSync('git', ['init', '--quiet', root]);
    childProcess.execFileSync('git', ['-C', root, 'remote', 'add', 'origin', `https://github.com/example-owner/${name}.git`]);
    if (block) fs.writeFileSync(path.join(root, 'AGENTS.md'), '<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/toolkit-governed-rules.md:BEGIN TOOLKIT-GOVERNED-RULES v2 toolkit=0.0.0 sha256=000000000000 -->\n');
    if (binding !== null) {
      fs.mkdirSync(path.join(root, '.github'), { recursive: true });
      fs.writeFileSync(path.join(root, '.github', 'toolkit-programme.json'), binding);
    }
    return root;
  };
  const bindingText = (name, governance) => JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: `example-owner/${name}`, governance });
  const enabled = repo('enabled');
  require('./support/governance-observations.cjs').seedMerged(enabled, 'enable', { registryOptions });
  // The working tree says enabled while this computer holds no merged state for the repository.
  const boundUnread = repo('bound-unread', { binding: bindingText('bound-unread', 'enabled') });
  const boundDisabled = repo('bound-disabled', { binding: bindingText('bound-disabled', 'disabled') });
  // A binding that says enabled protects even when the rest of it does not parse.
  const brokenBinding = repo('broken-binding', { binding: '{"governance": "enabled"' });
  // A governed block an older setup left is not a governance signal: the binding is.
  const disabledWithBlock = repo('disabled-block', { block: true });
  require('./support/governance-observations.cjs').seedMerged(disabledWithBlock, 'disable', { registryOptions });
  const undecidedWithBlock = repo('undecided-block', { block: true });
  const undecided = repo('undecided');
  for (const [root, refused] of [[enabled, true], [boundUnread, true], [boundDisabled, false], [brokenBinding, true],
    [disabledWithBlock, false], [undecidedWithBlock, false], [undecided, false]]) {
    assert.equal(forceRefusal('git push --force origin main', root, 0, registryOptions), refused ? FORCE_MESSAGE : '', path.basename(root));
  }
});

// The push check: what a git push or gh pr create would send. Fake credentials are built from
// pieces at run time, so no credential-shaped text sits in the repository.
const pushCheck = require('../scripts/toolkit-push-check.cjs');
const { PUSH_BUDGET_MS, outgoingChanges, outgoingRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
const join = (...parts) => parts.join('');
const fakeToken = () => join('gh', 'p_', 'A1b2C3d4E5f6G7h8'.repeat(2), 'Q9r0');
const numberReference = () => join('#', '123');
const quiet = () => ({});
const claudeHook = path.join(repoRoot, 'repo', 'scripts', 'toolkit-claude-attribution-hook.cjs');
const codexHook = path.join(repoRoot, 'repo', 'scripts', 'toolkit-codex-helper-hook.cjs');

function fixtureGit(cwd, args, hooks) {
  return childProcess.execFileSync('git', ['-c', 'user.name=Fixture Author', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${hooks}`, '-c', 'init.defaultBranch=main', '-c', 'core.fsmonitor=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function writeFiles(root, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}

// A clone whose main is pushed to a local bare origin, with origin/HEAD set; each scenario is a copy
// with one more commit on a new branch that has no upstream. Built once for every push check test;
// each test that changes a repository has its own.
let fixtures = null;
test.after(() => { if (fixtures) fs.rmSync(fixtures.dir, { recursive: true, force: true }); });
function pushFixtures() {
  if (fixtures) return fixtures;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-push-check-'));
  const hooks = path.join(dir, 'no-hooks');
  fs.mkdirSync(hooks);
  const git = (cwd, ...args) => fixtureGit(cwd, args, hooks);
  const commitAll = (work, message) => { git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', message); };
  const base = (name, files) => {
    const origin = path.join(dir, `${name}-origin.git`);
    const work = path.join(dir, `${name}-base`);
    git(dir, 'init', '--quiet', '--bare', origin);
    git(dir, 'init', '--quiet', work);
    writeFiles(work, { 'README.md': 'A fixture.\n', ...files });
    commitAll(work, 'base');
    git(work, 'remote', 'add', 'origin', origin);
    git(work, 'push', '--quiet', '-u', 'origin', 'main');
    git(work, 'remote', 'set-head', 'origin', 'main');
    return work;
  };
  const scenario = (from, name, files) => {
    const work = path.join(dir, name);
    fs.cpSync(from, work, { recursive: true });
    git(work, 'checkout', '--quiet', '-b', 'feature');
    writeFiles(work, files);
    commitAll(work, 'change');
    return work;
  };
  const withSettings = base('settings', { '.github/plain-text.json': '{}\n' });
  const without = base('plain', {});
  const changes = {
    secret: { 'src/config.js': `const token = "${fakeToken()}";\n` },
    plain: { 'docs/guide.md': `See ${numberReference()} for details.\n` },
    clean: { 'docs/guide.md': 'Plain words only.\n' },
  };
  const repos = {};
  for (const [kind, files] of Object.entries(changes)) {
    repos[`settings-${kind}`] = scenario(withSettings, `settings-${kind}`, files);
    repos[`plain-${kind}`] = scenario(without, `plain-${kind}`, files);
  }
  for (const name of ['exceptions', 'range', 'targets', 'more']) repos[name] = scenario(withSettings, name, changes.clean);
  repos['toolkit-plain'] = scenario(without, 'toolkit-plain', {
    '.github/plain-text.json': '{}\n', 'repo/scripts/check-plain-references.cjs': '\'use strict\';\n', ...changes.plain
  });
  repos['switched-off'] = scenario(without, 'switched-off', { '.github/plain-text.json': '{ "off_reason": "this fixture does not run the check" }\n', ...changes.plain });
  repos['broken-settings'] = scenario(without, 'broken-settings', { '.github/plain-text.json': '{ not json\n', ...changes.secret, ...changes.plain });
  repos.notRepo = path.join(dir, 'not-a-repo');
  fs.mkdirSync(repos.notRepo);
  fixtures = { dir, git, commitAll, repos, withSettings };
  return fixtures;
}

function assertNoMatchText(text, label, token = fakeToken()) {
  for (let start = 0; start + 8 <= token.length; start += 4) assert.ok(!String(text).includes(token.slice(start, start + 8)), `${label} shows part of the credential`);
}

const runHook = (hook, tool, cwd, command, env = process.env) => spawnSync(process.execPath, [hook], { input: JSON.stringify({ tool_name: tool, cwd, tool_input: { command } }), encoding: 'utf8', env });

test('push check: credentials are refused everywhere, plain-text findings are left to CI, clean changes pass', () => {
  const { repos } = pushFixtures();
  const expected = {
    'settings-secret': 'secret', 'settings-plain': '', 'settings-clean': '',
    'plain-secret': 'secret', 'plain-plain': '', 'plain-clean': '', 'toolkit-plain': '', 'switched-off': '', notRepo: '',
  };
  for (const [name, kind] of Object.entries(expected)) {
    for (const command of ['git push', 'gh pr create --fill', 'gh pr create --base main']) {
      const reason = outgoingRefusal(command, repos[name], quiet());
      if (!kind) { assert.equal(reason, '', `${name}, ${command}`); continue; }
      assert.match(reason, /^Toolkit checked what this (?:push|pull request) would send and found 1 item\(s\) to fix first:/, name);
      assert.match(reason, /src\/config\.js:1 \(commit [0-9a-f]{7}\): GitHub token/, name);
      assert.match(reason, /secret-scan: allow <reason>/, name);
      assertNoMatchText(reason, name);
    }
  }
});

// Named failure (#1005, PR 1865 G2 L5): `g"it" push` runs git push, but the push reader skipped any line
// whose raw text had no plain `git` word, so a credential went out unchecked on both hosts.
const quotes = require('./support/hostile-inputs.cjs').POWERSHELL_QUOTES;
const GIT_SPELLINGS = ['g"it"', "g'it'", 'gi""t', "g''it", 'G"IT"', 'g"it".exe', 'g\\it', 'gi\\t', "$'git'",
  `g${quotes['left-double']}it${quotes['right-double']}`, `g${quotes['low-single']}it${quotes['reversed-single']}`];

test('push check: a git word spelled with quotes, escapes or PowerShell quote marks is still read as git', (t) => {
  const { repos } = pushFixtures();
  const repo = repos['settings-secret'];
  // Each check runs git, so every spelling gets the top-level and nested forms and one gets them all.
  for (const [at, word] of GIT_SPELLINGS.entries()) {
    const forms = [`${word} push origin feature`, `pwsh -Command "${word.replace(/"/g, "'")} push"`];
    if (at === 0) forms.push(`${word} push`, `${word} -C . push`, `git status; ${word} push`);
    for (const command of forms) {
      assert.match(outgoingRefusal(command, repo, quiet()), /GitHub token/, command);
    }
    // The hook entry under both tool names, once per spelling (each call runs git, so not per form).
    for (const tool_name of ['Bash', 'PowerShell']) {
      assert.equal(attributionDecision({ tool_name, tool_input: { command: `${word} push origin feature` }, cwd: repo }, { host: 'claude' }).hookSpecificOutput?.permissionDecision, 'deny', `${tool_name}: ${word}`);
    }
    assert.equal(outgoingChanges(`bash -c "${word.replace(/"/g, "'")} push origin feature"`, repo).length, 1, `nested: ${word}`);
  }
  // The subcommand word is read the same way (git pu\sh runs git push in bash).
  for (const sub of ['p"ush"', 'pu\\sh', "$'push'", `p${quotes['left-single']}ush${quotes['right-single']}`]) {
    assert.match(outgoingRefusal(`git ${sub} origin feature`, repo, quiet()), /GitHub token/, sub);
  }
  const forced = guardRepos(t);
  for (const word of GIT_SPELLINGS) assert.equal(forceRefusal(`${word} push --force origin feature`, forced.governed), FORCE_MESSAGE, word);
  // Controls: another program that ends in git, a quoted git word in data, and a read stay as they were.
  for (const command of ['"legit" push origin feature', 'di"git" push origin feature', 'echo "g\\"it\\" push"', 'g"it" status', "Write-Output 'g\"it\" push'"]) {
    assert.equal(outgoingRefusal(command, repo, quiet()), '', command);
  }
});

// Named failures (#1005, PR 1900 G2 L3, L4 and L5): the attribution check found only a plain git or gh
// word, so `gi\t commit` carrying a trailer ran; the pull request check found only a plain gh word, so
// `g\h pr create` and `$'gh' pr create` skipped the credential check; and `$'\x67it'`, a line
// continuation inside the word, `/usr/bin/gi\t` and `{git,push}` hid a push from it. The shapes are read
// without running git; one push and one pull request per family run the real check.
test('the attribution and credential checks read git and gh words as the shell runs them', (t) => {
  const dir = messageFiles(t);
  for (const word of ['gi\\t', "$'\\x67it'", "$'\\147it'", '/usr/bin/gi\\t', 'gi\\\nt']) {
    assert.equal(attributionRefusal(`${word} commit -m "Fix" -m "${trailer}"`, dir), MESSAGE, word);
    assert.equal(attributionRefusal(`${word} commit -F sub/msg.txt`, dir), MESSAGE, `${word} -F`);
  }
  assert.equal(attributionRefusal(`bash -c 'gi\\t commit -m "${trailer}"'`, dir), MESSAGE, 'nested');
  assert.equal(attributionRefusal(`{git,commit} -m "Fix" -m "${trailer}"`, dir), MESSAGE);
  assert.equal(attributionRefusal('git com{mit,} -F sub/msg.txt', dir), MESSAGE);
  for (const word of ['g\\h', "$'gh'", "$'\\x67h'", '/usr/bin/g\\h']) {
    assert.equal(attributionRefusal(`${word} pr create --title x --body "${trailer}"`, dir), MESSAGE, word);
    assert.equal(attributionRefusal(`${word} pr edit 5 --body-file body.md`, dir), MESSAGE, `${word} body file`);
  }
  // Controls: the same spellings without attribution pass.
  for (const command of ['gi\\t commit -m "Fix"', "$'\\x67h' pr create --title x --body y", 'g\\h pr edit 5 --body-file sub/body.md']) assert.equal(attributionRefusal(command, dir), '', command);
  const shapes = [["$'\\x67it' push origin feature", 'push'], ["$'\\147it' push origin feature", 'push'], ['gi\\\nt push origin feature', 'push'],
    ['/usr/bin/gi\\t push origin feature', 'push'], ['{git,push} origin feature', 'push'], ["git pus$'\\x68' origin feature", 'push'],
    ['g\\h pr create --base main', 'pr'], ["$'gh' pr create --base main", 'pr'], ["$'\\x67h' pr create --base main", 'pr'], ['/usr/bin/g\\h pr create --base main', 'pr']];
  for (const [command, kind] of shapes) {
    const found = outgoingChanges(command, dir);
    assert.equal(found.length, 1, command);
    assert.equal(Boolean(found[0].pullRequest), kind === 'pr', command);
  }
  for (const command of ['"{git,push}" origin feature', 'git pu{ll,} origin', 'gi\\t status', "$'\\x67h' pr view 5"]) assert.deepEqual(outgoingChanges(command, dir), [], command);
  const repo = pushFixtures().repos['settings-secret'];
  for (const command of ["$'\\x67it' push origin feature", 'g\\h pr create --base main']) assert.match(outgoingRefusal(command, repo, quiet()), /GitHub token/, command);
});

test('push check: every command form finds the folder, remote and branch it sends', () => {
  const { dir, repos } = pushFixtures();
  const repo = repos['settings-secret'];
  const name = path.basename(repo);
  const forms = [
    ['git push', repo], ['git push -u origin feature', repo], [`git -C ${name} push`, dir], [`cd ${name} && git push`, dir],
    [`Set-Location ${name}; git push origin feature`, dir], [`git -C ${name} \`\n  push`, dir], [`bash -c "cd ${name} && git push"`, dir],
    [`pwsh -Command "git -C ${name} push"`, dir], ['gh pr create --title x --body y', repo], [`cd ${name}; gh pr create --fill`, dir],
  ];
  for (const [command, cwd] of forms) {
    assert.match(outgoingRefusal(command, cwd, quiet()), /GitHub token/, command);
    assert.equal(attributionDecision({ tool_input: { command }, cwd }, quiet()).hookSpecificOutput?.permissionDecision, 'deny', command);
  }
  assert.match(outgoingRefusal('gh pr create --title x', repo, quiet()), /^Toolkit checked what this pull request would send/);
  for (const command of ['git status', 'git push --delete origin feature', 'git push origin -d feature', 'git push origin :feature', 'gh pr view', 'git fetch && git log']) {
    assert.equal(outgoingRefusal(command, repo, quiet()), '', command);
  }
  assert.deepEqual(outgoingChanges('git push', dir), [{ folder: dir, remote: '', sources: [] }]);
  assert.deepEqual(outgoingChanges('git push -o ci.skip other +local:remote topic tag v1 :gone', dir), [{ folder: dir, remote: 'other', sources: ['local', 'topic', 'refs/tags/v1'] }]);
  assert.deepEqual(outgoingChanges('git push --all origin', dir), [{ folder: dir, remote: 'origin', sources: ['--branches'] }]);
  assert.deepEqual(outgoingChanges('git push origin :gone', dir), []);
  assert.deepEqual(outgoingChanges('gh pr create --base release --head owner:topic --title x', dir), [{ folder: dir, pullRequest: true, base: 'release', sources: ['topic'] }]);
  assert.deepEqual(outgoingChanges('gh pr create -Bnext -Htopic', dir), [{ folder: dir, pullRequest: true, base: 'next', sources: ['topic'] }]);
  assert.deepEqual(outgoingChanges('gh pr create --base=next', dir), [{ folder: dir, pullRequest: true, base: 'next', sources: [] }]);
});

test('fetch repository URLs are reads, while local refspec writes are retained', () => {
  const folder = os.tmpdir();
  for (const command of ['git fetch https://example.com/repo.git main', 'git fetch git@example.com:repo.git main',
    'git fetch --depth 1 https://example.com/repo.git main', 'git fetch --server-option key:value https://example.com/repo.git main']) {
    assert.deepEqual(outgoingChanges(`${command}; git push uat HEAD`, folder), [{ folder, remote: 'uat', sources: ['HEAD'] }], command);
  }
  for (const command of ['git fetch https://example.com/repo.git main:feature', 'git fetch -u https://example.com/repo.git main',
    'git fetch --update-head-ok https://example.com/repo.git main', 'git fetch --depth 1 https://example.com/repo.git main:feature']) {
    assert.deepEqual(outgoingChanges(`${command}; git push uat HEAD`, folder)[0].preceding, [{ folder, sub: 'other' }], command);
  }
});

test('two quotings: each reading keeps its own earlier steps, and a nested script read both ways adds each step once', () => {
  const folder = os.tmpdir();
  // A merge after the push in both readings never counts as before it.
  const targets = [];
  outgoingRefusal('git push uat HEAD; echo "a\\b"; git merge main', folder, { check: (target) => { targets.push(target); return {}; } });
  assert.deepEqual(targets, [{ folder, remote: 'uat', sources: ['HEAD'] }]);
  // A commit in a PowerShell script read both ways is one earlier step for the push after it.
  targets.length = 0;
  outgoingRefusal('pwsh -Command "git commit -m x\\y"; git push uat HEAD', folder, { check: (target) => { targets.push(target); return {}; } });
  assert.deepEqual(targets, [{ folder, remote: 'uat', sources: ['HEAD'], preceding: [{ folder, sub: 'commit' }] }]);
});

test('outgoing changes retain earlier git mutations and leave reads out', () => {
  const folder = os.tmpdir();
  for (const command of ['git reset --soft spare', 'git stash pop', 'git update-ref HEAD spare', 'git read-tree spare', 'git apply patch.diff']) {
    assert.deepEqual(outgoingChanges(`${command}; git push uat HEAD`, folder), [
      { folder, remote: 'uat', sources: ['HEAD'], preceding: [{ folder, sub: 'other' }] },
    ], command);
  }
  for (const sub of ['status', 'log', 'diff', 'show', 'fetch', 'rev-parse', 'ls-files', 'ls-remote', 'describe', 'config --get remote.origin.url', 'config --list']) {
    assert.deepEqual(outgoingChanges(`git ${sub}; git push uat HEAD`, folder), [{ folder, remote: 'uat', sources: ['HEAD'] }], sub);
  }
  // A fetch that writes a local branch, and a config write, may move what HEAD sends.
  for (const command of ['git fetch -u . spare:feature', 'git fetch origin main:feature', 'git config user.name x']) {
    assert.deepEqual(outgoingChanges(`${command}; git push uat HEAD`, folder)[0].preceding, [{ folder, sub: 'other' }], command);
  }
  for (const folderConfirmed of [true, false]) {
    let calls = 0;
    outgoingRefusal('git push uat HEAD; git reset --soft spare; git push uat HEAD', folder, { folderConfirmed, check: () => { calls += 1; return {}; } });
    assert.equal(calls, 2, `a reset changes the target even with folderConfirmed=${folderConfirmed}`);
  }
  // An earlier push moves nothing local, so the same push twice is one target, checked once.
  const targets = [];
  outgoingRefusal('git push uat HEAD; git push uat HEAD', folder, { folderConfirmed: false, check: target => { targets.push(target); return {}; } });
  assert.equal(targets.length, 1);
  assert.equal(targets[0].preceding, undefined);
});

test('push check: what is sent is each pushed commit the target does not have', () => {
  const { git, commitAll, repos, withSettings } = pushFixtures();
  const repo = repos.range;
  // A credential added and removed again within one push is still found, naming the commit.
  writeFiles(repo, { 'src/config.js': `const token = "${fakeToken()}";\n` });
  commitAll(repo, 'add');
  const added = git(repo, 'rev-parse', '--short=7', 'HEAD').trim();
  fs.rmSync(path.join(repo, 'src', 'config.js'));
  commitAll(repo, 'remove');
  assert.match(outgoingRefusal('git push', repo, quiet()), new RegExp(`src/config\\.js:1 \\(commit ${added}\\): GitHub token`));
  // Without origin/HEAD, a new branch is still compared with what origin has.
  git(repo, 'remote', 'set-head', 'origin', '--delete');
  assert.match(outgoingRefusal('git push -u origin feature', repo, quiet()), /GitHub token/);
  // Once origin has the branch, nothing is left to send to it. A new remote with no refs yet is read
  // against every remote, so history origin already holds is not read again, but a commit no remote
  // has still is. A name that is no configured remote sends nothing.
  git(repo, 'push', '--quiet', '-u', 'origin', 'feature');
  assert.equal(outgoingRefusal('git push', repo, quiet()), '');
  const other = path.join(path.dirname(repo), 'range-other.git');
  git(path.dirname(repo), 'init', '--quiet', '--bare', other);
  git(repo, 'remote', 'add', 'other', other);
  git(repo, 'fetch', '--quiet', 'other');
  assert.equal(outgoingRefusal('git push other HEAD:feature', repo, quiet()), '', 'history another remote holds is not read again');
  writeFiles(repo, { 'src/again.js': `const token = "${fakeToken()}";\n` });
  commitAll(repo, 'again');
  assert.match(outgoingRefusal('git push other HEAD:feature', repo, quiet()), /src\/again\.js:1 /, 'a commit no remote has is read for a new remote');
  assert.equal(outgoingRefusal('git push nowhere HEAD:feature', repo, quiet()), '', 'no such remote');
  assert.equal(outgoingRefusal('git push --dry-run other HEAD:feature', repo, quiet()), '', 'a dry run sends nothing');
  git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
  // A pull request against a base that already has the commits sends nothing new.
  assert.equal(outgoingRefusal('gh pr create --base feature', repo, quiet()), '');
  // On main, which tracks origin/main: only the commit not yet pushed counts.
  writeFiles(withSettings, { 'src/main.js': `const token = "${fakeToken()}";\n` });
  commitAll(withSettings, 'ahead');
  assert.match(outgoingRefusal('git push', withSettings, quiet()), /src\/main\.js:1 /);
  git(withSettings, 'reset', '--quiet', '--hard', 'HEAD~1');
});

test('push check: the pushed branch and the pull request head are read, not the current branch', () => {
  const { git, commitAll, repos } = pushFixtures();
  const repo = repos.targets;
  git(repo, 'checkout', '--quiet', '-b', 'leaky');
  writeFiles(repo, { 'src/leak.js': `"${fakeToken()}"\n` });
  commitAll(repo, 'leak');
  git(repo, 'checkout', '--quiet', 'feature');
  assert.equal(outgoingRefusal('git push', repo, quiet()), '', 'the clean current branch passes');
  assert.match(outgoingRefusal('git push origin leaky', repo, quiet()), /src\/leak\.js:1 /);
  assert.match(outgoingRefusal('git push origin leaky:main', repo, quiet()), /src\/leak\.js:1 /);
  assert.match(outgoingRefusal('gh pr create --head leaky --base main', repo, quiet()), /src\/leak\.js:1 /);
  assert.equal(outgoingRefusal('gh pr create --head no-such-branch', repo, quiet()), '');
  const before = fs.readdirSync(repo).sort();
  assert.deepEqual(pushCheck.checkOutgoing({ folder: repo, sources: ['--output=x'] }), {}, 'a source that reads as an option is never passed to git');
  assert.deepEqual(fs.readdirSync(repo).sort(), before, 'and git wrote no file for it');
});

test('push check: a broken plain-text setting changes nothing: the credential is refused', () => {
  const { repos } = pushFixtures();
  assert.match(outgoingRefusal('git push', repos['broken-settings'], quiet()), /GitHub token/);
});

test('push check: a reviewed exception, a placeholder and a long list are handled', () => {
  const { commitAll, repos } = pushFixtures();
  const repo = repos.exceptions;
  writeFiles(repo, {
    'src/allowed.js': `const token = "${fakeToken()}"; // secret-scan: allow fixture for the parser test\n`,
    'src/placeholder.js': `const token = "${join('gh', 'p_', 'x'.repeat(36))}";\n`,
  });
  commitAll(repo, 'exceptions');
  assert.equal(outgoingRefusal('git push', repo, quiet()), '');
  writeFiles(repo, { 'src/many.js': Array.from({ length: 12 }, () => `"${fakeToken()}"`).join('\n') });
  commitAll(repo, 'many');
  const reason = outgoingRefusal('git push', repo, quiet());
  assert.match(reason, /found 12 item\(s\)/);
  assert.match(reason, /src\/many\.js:10 \(commit [0-9a-f]{7}\): GitHub token\n {2}\.\.\.and 2 more\./);
  assert.ok(!reason.includes('src/many.js:11 '));
  assertNoMatchText(reason, 'long list');
});

// The way through for each cause an unchecked push or pull request can have.
const UNCHECKED_WAYS = [/push fewer new commits at a time/, /run `git fetch origin` or name `--base`/, /fix the file it names/, /git was not found or could not run, run `setup toolkit`/];

test('push check: when it cannot check (git missing, too slow, the check broken), the push is refused with the cause and the way through', () => {
  const folder = os.tmpdir();
  const missing = pushCheck.checkOutgoing({ folder }, { spawn: () => ({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }) });
  assert.deepEqual(missing, { unchecked: 'git could not run (ENOENT)' });
  const slow = pushCheck.checkOutgoing({ folder }, { spawn: () => ({ error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGTERM' }) });
  assert.match(slow.unchecked, /longer than 30 seconds/);
  assert.match(pushCheck.checkOutgoing({ folder }, { budgetMs: -1 }).unchecked, /longer than 30 seconds/);
  const broken = pushCheck.checkOutgoing({ folder }, { spawn: () => { throw new TypeError('boom'); } });
  assert.match(broken.unchecked, /the check failed \(TypeError\)/);
  // Each git call gets only the time left.
  const timeouts = [];
  pushCheck.checkOutgoing({ folder }, { budgetMs: 5000, spawn: (command, args, options) => { timeouts.push(options.timeout); return { status: 128, stdout: '', stderr: '' }; } });
  assert.equal(timeouts.length, 1);
  assert.ok(timeouts[0] > 0 && timeouts[0] <= 5000);
  assert.equal(pushCheck.BUDGET_MS, 30000);
  assert.equal(PUSH_BUDGET_MS, pushCheck.BUDGET_MS, 'the guard times the check with the check\'s own budget');
  // The policy turns every cause into a refusal that names it and the way through.
  for (const [check, cause] of [[() => { throw new Error('gone'); }, 'the check could not load'], [() => ({ unchecked: 'no base branch was found on origin' }), 'no base branch was found on origin']]) {
    for (const command of ['git push', 'gh pr create --fill']) {
      const reason = outgoingRefusal(command, folder, { check });
      assert.ok(reason.startsWith(`Toolkit could not check this push or pull request for credentials (${cause}), so it refused it.\n`), reason);
      for (const way of UNCHECKED_WAYS) assert.match(reason, way, command);
      assert.doesNotMatch(reason, /let through/);
    }
  }
  // A credential found in one target is the refusal, even when another target could not be checked.
  const mixed = (target) => (target.sources[0] === 'a' ? { unchecked: 'git could not run (ENOENT)' } : { refusal: 'found a credential' });
  assert.equal(outgoingRefusal('git push origin a; git push origin b', folder, { check: mixed }), 'found a credential');
  // The same target is checked once per command.
  let calls = 0;
  assert.equal(outgoingRefusal('git push && git push', folder, { check: () => { calls += 1; return {}; } }), '');
  assert.equal(calls, 1);
});

test('push check: it runs in its own timed node process, so a check that hangs, cannot load or answers nothing refuses the push', () => {
  const folder = os.tmpdir();
  const started = [];
  const answer = (result) => (program, args, options) => { started.push({ program, args, options }); return { status: 0, stdout: '', stderr: '', ...result }; };
  const refusal = (result) => outgoingRefusal('git push origin feature', folder, { budgetMs: 2000, spawn: answer(result) });
  assert.equal(refusal({ stdout: '[{}]' }), '', 'a clean answer passes');
  assert.equal(started.length, 1);
  const [{ program, args, options }] = started;
  assert.equal(program, process.execPath);
  assert.deepEqual(args, [path.join(repoRoot, 'repo', 'scripts', 'toolkit-attribution-guard.cjs'), '--push-check-child']);
  assert.equal(options.timeout, 7000, 'its budget plus five seconds to start');
  assert.equal(options.killSignal, 'SIGKILL');
  assert.deepEqual(JSON.parse(options.input), { budgetMs: 2000, targets: [{ folder, remote: 'origin', sources: ['feature'] }] });
  assert.equal(refusal({ stdout: JSON.stringify([{ refusal: 'found a credential' }]) }), 'found a credential');
  for (const [result, cause] of [
    [{ error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), status: null, signal: 'SIGKILL' }, 'it did not finish within 7 seconds'],
    [{ status: null, signal: 'SIGKILL' }, 'it did not finish within 7 seconds'],
    [{ error: Object.assign(new Error('x'), { code: 'ENOENT' }), status: null }, 'the check could not start (ENOENT)'],
    [{ status: 1, stderr: 'Error: Cannot find module' }, 'the check could not load'],
    [{ stdout: 'not json' }, 'the check gave no answer Toolkit could read'],
    [{ stdout: '[]' }, 'the check gave no answer Toolkit could read'],
    [{ stdout: '[{"refusal":5}]' }, 'the check gave no answer Toolkit could read'],
    [{ stdout: JSON.stringify([{ unchecked: 'git was not found' }]) }, 'git was not found'],
  ]) {
    const reason = refusal(result);
    assert.ok(reason.startsWith(`Toolkit could not check this push or pull request for credentials (${cause}), so it refused it.\n`), `${cause}: ${reason}`);
  }
  // A real child that never finishes is stopped at its timeout.
  const before = Date.now();
  const hung = outgoingRefusal('git push origin feature', folder, { budgetMs: 1, spawn: (_program, _args, timed) => spawnSync(process.execPath, ['-e', 'for (;;) {}'], timed) });
  assert.match(hung, /\(it did not finish within 5 seconds\)/);
  assert.ok(Date.now() - before < 20000, 'stopped near its timeout');
});

test('push check: added lines follow commits, hunk sizes, quoted paths, tabs and CRLF', () => {
  const patch = [
    '\0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '',
    'diff --git a/one.txt b/one.txt', '--- a/one.txt', '+++ b/one.txt', '@@ -1,2 +1,3 @@', '-old', '-old two', '+++ looks like a header', '+second\r', '+third',
    'diff --git "a/sp ace.txt" "b/sp ace.txt"', '--- /dev/null', '+++ b/sp ace.txt\t', '@@ -0,0 +5 @@', '+only',
    '\0bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '',
    'diff --git a/q.txt b/q.txt', '--- a/q.txt', '+++ "b/q\\"uote.txt"', '@@ -1 +1 @@', '-x', '+y',
    'diff --git a/gone.txt b/gone.txt', '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
  ].join('\n');
  const changes = pushCheck.addedLines(patch);
  assert.deepEqual(changes.map((change) => [change.commit[0], change.file]), [['a', 'one.txt'], ['a', 'sp ace.txt'], ['b', 'q"uote.txt']]);
  assert.deepEqual(changes[0].lines, [{ line: 1, text: '++ looks like a header' }, { line: 2, text: 'second' }, { line: 3, text: 'third' }]);
  assert.deepEqual(changes[1].lines, [{ line: 5, text: 'only' }]);
});

test('push check: the Claude Code hook (Bash and PowerShell) and the Codex helper hook refuse a credential without showing it', () => {
  const { repos } = pushFixtures();
  const repo = repos['settings-secret'];
  for (const [tool, command] of [['Bash', 'git push'], ['PowerShell', `Set-Location '${repo}'; git push origin feature`]]) {
    const result = runHook(claudeHook, tool, repo, command);
    assert.equal(result.status, 2, `${tool}: ${result.stderr}`);
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason, /src\/config\.js:1 \(commit [0-9a-f]{7}\): GitHub token/);
    assertNoMatchText(result.stdout + result.stderr, tool);
  }
  const helper = runHook(codexHook, 'Bash', repo, 'git push');
  assert.equal(JSON.parse(helper.stdout.trim().split('\n').pop()).hookSpecificOutput.permissionDecision, 'deny');
  assertNoMatchText(helper.stdout + helper.stderr, 'Codex helper');
  const clean = runHook(claudeHook, 'Bash', repos['settings-clean'], 'git push');
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout + clean.stderr, '');
});

test('push check: with no git on PATH the check still finds git and refuses; when git cannot run, the Claude Code hook refuses the push with the cause', (t) => {
  const { repos } = pushFixtures();
  // No git on PATH: node is started by its full path, and git is found in its install location.
  const key = Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') || 'PATH';
  const noPath = { ...process.env, [key]: path.join(os.tmpdir(), 'no-such-folder') };
  delete noPath.TOOLKIT_GIT_PATH;
  const found = runHook(claudeHook, 'Bash', repos['settings-secret'], 'git push', noPath);
  assert.equal(found.status, 2, found.stderr);
  assert.match(JSON.parse(found.stdout).hookSpecificOutput.permissionDecisionReason, /found 1 item\(s\) to fix first/);
  // A configured git that is not a program: the check cannot run.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-push-check-git-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const notAProgram = path.join(scratch, 'not-git.txt');
  fs.writeFileSync(notAProgram, 'not a program\n');
  const env = { ...noPath, TOOLKIT_GIT_PATH: notAProgram };
  // The Codex hook's own run of this case is in toolkit-codex-helper-hook.test.cjs.
  const result = runHook(claudeHook, 'Bash', repos['settings-clean'], 'git push', env);
  assert.equal(result.status, 2, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.systemMessage, undefined);
  assert.match(output.hookSpecificOutput.permissionDecisionReason, /^Toolkit could not check this push or pull request for credentials \(git could not run \(\w+\)\), so it refused it\.\n/);
  for (const way of UNCHECKED_WAYS) assert.match(output.hookSpecificOutput.permissionDecisionReason, way);
  assert.match(result.stderr, /git could not run \(\w+\)/);
});

test('push check: a URL remote and --all', () => {
  const { git, commitAll, repos } = pushFixtures();
  const repo = repos.more;
  const branch = (name) => git(repo, 'checkout', '--quiet', '-b', name, 'origin/main');
  // A remote given as a path or URL is compared with what any remote has.
  branch('by-url');
  writeFiles(repo, { 'src/url.js': `"${fakeToken()}"\n` });
  commitAll(repo, 'url');
  const url = git(repo, 'remote', 'get-url', 'origin').trim();
  assert.match(outgoingRefusal(`git push "${url}" by-url`, repo, quiet()), /src\/url\.js:1 /);
  // Once the remote has that commit, a clean commit on top is all a URL push sends.
  git(repo, 'push', '--quiet', 'origin', 'by-url');
  writeFiles(repo, { 'docs/url.md': 'Plain.\n' });
  commitAll(repo, 'clean on top');
  assert.equal(outgoingRefusal(`git push "${url}" by-url`, repo, quiet()), '');
  // --all reads every branch.
  branch('all-plain');
  writeFiles(repo, { 'docs/all.md': `See ${numberReference()}.\n`, 'src/all.js': `"${fakeToken()}"\n` });
  commitAll(repo, 'all');
  const all = outgoingRefusal('git push --all origin', repo, quiet());
  assert.match(all, /src\/all\.js:1 /);
  assert.ok(!all.includes('number-reference'));
});

test('push check: a pull request falls back to origin/main, then is refused when origin has no base', () => {
  const { git, commitAll, repos } = pushFixtures();
  const repo = repos.more;
  git(repo, 'checkout', '--quiet', '-b', 'pr-base', 'origin/main');
  writeFiles(repo, { 'src/pr.js': `"${fakeToken()}"\n` });
  commitAll(repo, 'pr');
  git(repo, 'remote', 'set-head', 'origin', '--delete');
  assert.match(outgoingRefusal('gh pr create --fill', repo, quiet()), /src\/pr\.js:1 /, 'origin/main without origin/HEAD');
  assert.match(outgoingRefusal('gh pr create --base no-such-branch', repo, quiet()), /src\/pr\.js:1 /, 'a missing --base falls back');
  git(repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.match(outgoingRefusal('gh pr create --fill', repo, quiet()), /^Toolkit could not check this push or pull request for credentials \(no base branch was found on origin\), so it refused it\.\n.*run `git fetch origin` or name `--base`/s);
});

test('push check: the Claude Code hook refuses a credential next to a broken plain-text setting, and big output has its own cause', () => {
  const { repos } = pushFixtures();
  const result = runHook(claudeHook, 'Bash', repos['broken-settings'], 'git push');
  assert.equal(result.status, 2);
  assert.match(JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason, /GitHub token/);
  const big = pushCheck.checkOutgoing({ folder: os.tmpdir() }, { spawn: () => ({ error: Object.assign(new Error('x'), { code: 'ENOBUFS' }), status: null, signal: 'SIGTERM' }) });
  assert.match(big.unchecked, /git wrote more than 64 MB, more than the check reads/);
});

test('push check: git is run by absolute path, never from the pushed folder, PATH order kept', () => {
  const windowsFiles = new Set(['C:\\Tools\\git.exe', 'C:\\repo\\git.exe', 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd\\git.exe', 'D:\\custom\\git.exe']);
  const windows = (environment, folder = 'C:\\repo') => pushCheck.resolveGit(folder, { environment, platform: 'win32', exists: (file) => windowsFiles.has(file) });
  assert.equal(windows({ Path: 'C:\\repo;C:\\Tools' }), 'C:\\Tools\\git.exe', 'the pushed folder on PATH is skipped');
  assert.equal(windows({ PATH: '.;relative\\bin;;C:\\Tools' }), 'C:\\Tools\\git.exe', 'empty and relative entries are skipped');
  assert.equal(windows({ PATH: '"C:\\Tools"' }), 'C:\\Tools\\git.exe', 'a quoted entry');
  assert.equal(windows({ PATH: '', ProgramFiles: 'C:\\Program Files' }), 'C:\\Program Files\\Git\\cmd\\git.exe', 'the usual install location');
  assert.equal(windows({ PATH: '', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }), 'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\cmd\\git.exe', 'a per-user install');
  assert.equal(windows({ toolkit_git_path: 'D:\\custom\\git.exe', PATH: 'C:\\Tools' }), 'D:\\custom\\git.exe', 'TOOLKIT_GIT_PATH first, any case on Windows');
  assert.equal(windows({ TOOLKIT_GIT_PATH: 'custom\\git.exe', PATH: 'C:\\Tools' }), 'C:\\Tools\\git.exe', 'a relative TOOLKIT_GIT_PATH is ignored');
  assert.equal(windows({ PATH: 'C:\\repo' }), '', 'only the pushed folder holds a git');
  const posix = (environment) => pushCheck.resolveGit('/work/repo', { environment, platform: 'linux', exists: (file) => ['/opt/git/bin/git', '/usr/bin/git', '/work/repo/git'].includes(file) });
  assert.equal(posix({ PATH: '/work/repo:/opt/git/bin' }), '/opt/git/bin/git');
  assert.equal(posix({ PATH: '' }), '/usr/bin/git');
  // Every git call of one check spawns the resolved program.
  const programs = [];
  pushCheck.checkOutgoing({ folder: os.tmpdir() }, { git: () => '/fixed/git', spawn: (program) => { programs.push(program); return { status: 128, stdout: '', stderr: '' }; } });
  assert.deepEqual(programs, ['/fixed/git']);
  assert.deepEqual(pushCheck.checkOutgoing({ folder: os.tmpdir() }, { git: () => '' }), { unchecked: 'git was not found' });
});

// #1467 row 68: shell redirections and the background `&` are never a push's branch names. Read as one,
// the gate chat check refused a builder's own push, and the credential check, unable to read the
// "branch", checked nothing at all, so a committed credential went out with `2>&1` after the push.
test('a push reads no shell redirection or background & as a branch, in every shell reading', () => {
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'row-68');
  const P = ['git', 'push'].join(' ');
  const read = (command, shell) => outgoingTargets(command, folder, shell).map(target => target.destinations);
  for (const shell of ['posix', 'powershell', null]) {
    for (const [command, branches] of [
      [`${P} origin feat 2>&1`, ['feat']],
      [`${P} -u origin feat 2>&1 | tail -3`, ['feat']],
      [`${P} origin feat > push.log 2>&1`, ['feat']],
      [`${P} origin feat >> push.log`, ['feat']],
      [`${P} origin feat 2> err.log`, ['feat']],
      [`${P} origin feat 2>err.log`, ['feat']],
      [`${P} origin feat &> push.log`, ['feat']],
      [`${P} origin feat *> push.log`, ['feat']],
      [`${P} origin feat < /dev/null`, ['feat']],
      [`${P} origin feat 2>&-`, ['feat']],
      [`${P} 2>&1 origin feat`, ['feat']],
      [`${P} origin feat>push.log`, ['feat']],
      [`${P} origin feat2>&1`, ['feat2']],
      [`${P} origin "feat">push.log`, ['feat']],
      [`${P} origin feat >& push.log`, ['feat']],
    ]) assert.deepEqual(read(command, shell), [branches], `${shell}: ${command}`);
    // Bash expands braces first: every word of the group is read, and a group as a target is dropped whole.
    if (shell === 'posix') {
      assert.deepEqual(read(`${P} origin {a,b}>push.log`, shell), [['a', 'b']], 'braces before a redirection');
      assert.deepEqual(read(`${P} origin feat > {x,y}.log`, shell), [['feat']], 'braces as a target');
    }
    // Quoted, the same characters are the program's own word, as the shell passes it.
    assert.deepEqual(read(`${P} origin feat '2>&1'`, shell), [['feat', '2>&1']], `${shell}: quoted`);
    assert.deepEqual(read(`${P} origin 'a>b'`, shell), [['a>b']], `${shell}: quoted inside`);
    // A background & ends the command: each push on either side is read on its own.
    assert.deepEqual(read(`${P} origin feat & ${P} origin other`, shell), [['feat'], ['other']], `${shell}: background`);
    assert.deepEqual(read(`${P} origin feat &`, shell), [['feat']], `${shell}: trailing background`);
    assert.deepEqual(read(`& git push origin feat`, shell), [['feat']], `${shell}: call operator`);
  }
});

// #1467 row 112 (PR 2064 G2 L1): bash runs a backtick span as one command substitution, so a redirection
// target written as one (`> \`echo push.log\``) is a single word however many words are inside it. Read
// with the backtick as an escape, its inner words were read as branches, the credential check could not
// resolve them and checked nothing. Where PowerShell may run the line, its own reading (the backtick an
// escape, the words after the target pushed) is read too.
test('a backtick redirection target is one word in the bash reading (#1467 row 112)', () => {
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'row-112');
  const P = ['git', 'push'].join(' ');
  const B = String.fromCharCode(96);
  const read = (command, shell) => outgoingTargets(command, folder, shell).map(target => target.destinations);
  for (const [command, branches] of [
    [`${P} origin feat > ${B}echo push.log${B}`, ['feat']],
    [`${P} origin feat >${B}echo push.log${B}`, ['feat']],
    [`${P} origin feat 2> ${B}echo err${B}.log`, ['feat']],
    [`${P} origin feat > ${B}echo a b${B} other`, ['feat', 'other']],
    [`${P} origin feat > ${B}echo a ${String.fromCharCode(92)}${B}b${B} other`, ['feat', 'other']],
    [`${P} origin feat > ${B}echo unclosed`, ['feat']],
  ]) assert.deepEqual(read(command, 'posix')[0], branches, command);
  // Where PowerShell may run it, both readings are taken: bash's as above, and PowerShell's, where the
  // backtick escapes and every word after the target goes to git.
  const both = read(`${P} origin feat > ${B}x other`, null);
  assert.deepEqual(both[0], ['feat'], 'bash reading');
  assert.ok(both.slice(1).some(branches => branches.includes('other')), 'PowerShell reading still reads other');
  // Controls: a backtick span that is not a target stays one word, read as written, and a plain target
  // drops only itself.
  assert.deepEqual(read(`${P} origin feat ${B}echo a b${B}`, 'posix')[0], ['feat', `${B}echo a b${B}`]);
  assert.deepEqual(read(`${P} origin feat > push.log other`, 'posix'), [['feat', 'other']]);
});

// PR 2089 G2 M1: the span reading alone hid a push bash runs. A push inside a backtick span runs as a
// command substitution, and an ANSI-C quote holds a backtick as text where the span reading opened a span
// that swallowed a top-level push. A line with a backtick is read with the backtick as an escape too, so
// each push is still read on the bash-only Claude Code Bash tool.
test('a push a backtick span would hide is still read on the bash-only reading (PR 2089 G2 M1)', () => {
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'row-112-m1');
  const P = ['git', 'push'].join(' ');
  const B = String.fromCharCode(96);
  const Q = String.fromCharCode(39);
  const BS = String.fromCharCode(92);
  const pushes = (command) => outgoingTargets(command, folder, 'posix').filter((target) => target.destinations?.includes('feature'));
  for (const command of [
    `echo ${B}x; ${P} origin feature; y${B}`,
    `echo ${B}x\n${P} origin feature\ny${B}`,
    `echo ${B}x; ${P} --force origin feature; y${B}`,
    `echo $${Q}${BS}${Q}${B}${Q} ; ${P} origin feature ; echo ${Q}${B}${Q}`,
    `echo $${Q}${BS}${Q}${B}${Q} ; ${P} --force origin feature ; echo ${Q}${B}${Q}`,
  ]) assert.ok(pushes(command).length, command);
  // Control: a backtick span with no push in it adds no push.
  assert.deepEqual(outgoingTargets(`echo ${B}date${B}`, folder, 'posix'), []);
});

// PR 2089 G2 L1, L4, L10 and L13: a second pass also reads what runs inside the line as a command
// line of its own (each command substitution, each here-document, the substitutions in
// an expanding here-document), and a push whose branch, commit or remote a substitution or variable
// fills in is unreadable. The shared hostile set's quoting and substitution shell cases each hide
// HIDDEN_COMMAND (a push of `feature`) from some reading; real bash runs it in every one. The push
// reader must read that push, or find the push unreadable, on the bash-only reading and where
// PowerShell may run the line.
test('the push reader reads or refuses every hostile quoting and substitution shape (PR 2089 G2 L1, L4, L10, L13; PR 2104 G2 M1, M2, M3, M4, L9, L10)', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2089-l4');
  const branch = hostile.HIDDEN_COMMAND.split(' ').at(-1);
  // Caught: some reading finds the push unreadable, or sends exactly that branch (a list with a stray word in
  // it, such as a lone backtick, is a branch the credential check cannot find, so it checks nothing).
  const caught = (text, shell) => outgoingTargets(text, folder, shell).some((target) => target.unreadable || (target.sources.length === 1 && target.sources[0] === branch));
  const list = hostile.cases(['quoting', 'substitution'], ['shell']);
  hostile.expectDefaultDeny(assert, (text) => !caught(text, 'posix'), list);
  hostile.expectDefaultDeny(assert, (text) => !caught(text, null), list);
});

// The same reading must not refuse what an agent writes every day: a current-branch substitution reads
// as HEAD, a commit message or pull request body in a `"$(cat <<'EOF'"` argument is text, a variable the
// same line assigns is its value, and a substitution that is only a redirection target or a plain
// argument is no push word. The pass over the line as written gives a computed word as it stands.
test('substitutions and here-documents add no unreadable push to ordinary commands', () => {
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2089-controls');
  const P = ['git', 'push'].join(' ');
  const B = String.fromCharCode(96);
  const read = (command, shell) => outgoingTargets(command, folder, shell).map((target) => (target.unreadable ? 'unreadable' : target.pullRequest ? 'pr' : target.destinations.join(' ')));
  for (const [command, expected] of [
    [`${P} -u origin "$(git branch --show-current)"`, ['$(git branch --show-current)', 'HEAD']],
    [`${P} -u origin $(git rev-parse --abbrev-ref HEAD)`, ['$', 'HEAD']],
    [`git commit -m "$(cat <<'EOF'\nFix ${P} origin $(x) and ${P} --force main\nEOF\n)" && ${P} origin feature`, ['feature']],
    // PR 2104 G2 L14: a title with a scope or number, any other option, and words such as parse() or source.
    [`gh pr create --reviewer someone --title "fix(push): read #12" --body "$(cat <<'EOF'\nparse() in the source it's\n${P} origin "$B"\nEOF\n)"`, ['pr']],
    [`gh pr review 12 --comment --body="$(cat <<'EOF'\n${P} origin $(x)\nEOF\n)"`, []],
    [`url=$(gh pr create --title t --body "$(cat <<'EOF'\n${P} origin $(x)\nEOF\n)")`, ['pr']],
    [`git -C "C:/work (old)/repo" commit -m "$(cat <<'EOF'\n${P} origin $(x)\nEOF\n)"`, []],
    [`gh pr create --title t --body "$(cat <<'EOF'\n- ran ${B}${P} origin $(x)${B}\nEOF\n)"`, ['pr']],
    [`B=feature; ${P} origin $B`, ['feature']],
    [`${P} origin feature 2>&1 > "$(mktemp)"`, ['feature']],
    [`echo "$(date)" && ${P} origin feature`, ['feature']],
  ]) assert.deepEqual(read(command, 'posix'), expected, command);
  // In backticks too; the reading with the backtick as an escape adds only words no branch holds.
  const spanned = read(`${P} -u origin ${B}git branch --show-current${B}`, 'posix');
  assert.ok(spanned.includes('HEAD') && !spanned.includes('unreadable'), spanned.join());
  // Where PowerShell may run it, the PowerShell reading adds no unreadable push either.
  assert.ok(!read(`${P} -u origin "$(git branch --show-current)"`, null).includes('unreadable'));
  assert.ok(!read(`git commit -m @'\n${P} origin $(x)\n'@`, 'powershell').includes('unreadable'));
});

// What makes a push unreadable: any push word a substitution or variable fills in (a refspec, the
// remote, an option), and a pull request's --head; a delete or dry run still sends nothing.
test('a push or pull request whose branch, remote or option is computed is refused as unreadable', () => {
  const { outgoingTargets, outgoingRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2089-unreadable');
  const P = ['git', 'push'].join(' ');
  const B = String.fromCharCode(96);
  const unreadable = (command) => outgoingTargets(command, folder, 'posix').some((target) => target.unreadable);
  for (const command of [
    `${P} origin $(echo feature)`,
    `${P} origin "$(echo feature)"`,
    `${P} origin ${B}echo feature${B}`,
    `${P} $(echo origin) feature`,
    `${P} $(echo --force) origin feature`,
    `${P} origin HEAD:$(echo feature)`,
    `${P} origin $BRANCH`,
    `${P} origin "$(git branch --show-current):refs/heads/x"`,
    'gh pr create --title t --head "$(echo feature)"',
    'gh pr new --title t --head "$(echo feature)"',
  ]) assert.ok(unreadable(command), command);
  for (const command of [`${P} origin --delete $(echo feature)`, `${P} --dry-run origin $(echo feature)`, `${P} origin feature`]) assert.ok(!unreadable(command), command);
  // PR 2104 G2 L1: PowerShell passes a group's value as the next argument (`(echo other)`, `@(...)`).
  for (const command of [`${P} origin (echo other)`, `${P} origin @(echo other)`, `${P} origin ((echo other) + ':x')`, 'gh pr create --head (echo other) --title t']) {
    assert.ok(outgoingTargets(command, folder, 'powershell').some((target) => target.unreadable), command);
  }
  // PR 2104 G2 L2: the shell runs a current-branch substitution in its own folder, so after -C,
  // --git-dir or --work-tree it may name another folder's branch; in the shell's own folder it is HEAD.
  for (const command of [`git -C ../wt push origin "$(git branch --show-current)"`, `git --git-dir=../wt/.git push origin "$(git branch --show-current)"`, `git --work-tree=../wt push origin "$(git branch --show-current)"`]) {
    assert.ok(unreadable(command), command);
  }
  for (const command of [`git -C . push origin "$(git branch --show-current)"`, `${P} origin "$(git branch --show-current)"`]) {
    assert.deepEqual(outgoingTargets(command, folder, 'posix').map((target) => target.unreadable ?? target.destinations.join()), ['$(git branch --show-current)', 'HEAD'], command);
  }
  // The refusal names the cause and the way through; the computed push itself is never handed to the check.
  let checked = 0;
  const refusal = outgoingRefusal(`${P} origin $(echo feature)`, folder, { shell: 'posix', check: (target) => { checked += Number(Boolean(target.unreadable)); return {}; } });
  assert.match(refusal, /could not check this push .*command substitution or a variable fills in what it sends/s);
  assert.match(refusal, /write it out \(a branch name, or HEAD\)/);
  assert.equal(checked, 0);
  // A credential another push in the same line carries is still named first.
  const found = outgoingRefusal(`${P} origin $(echo a); ${P} origin feature`, folder, { shell: 'posix', check: () => ({ refusal: 'credential found' }) });
  assert.equal(found, 'credential found');
});

// PR 2104 G2 M5: the push checks judge the line as it is written, and the second pass (readLine) only
// adds to that, so no mistake about where a here-document starts or ends can hide a push. Every push
// shellCommands reads in the plain line must be a target, whatever document stands around it: a closing
// `EOF)"` on one line, a continued closing line, a form feed by the delimiter, a quote left open by an
// earlier line, a message read from standard input.
test('a push the plain reading of a line finds is always a target, whatever here-document is around it (PR 2104 G2 M5)', (t) => {
  const { forceRefusal, outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const { shellCommands } = require('../scripts/toolkit-shell-call.cjs');
  // A repository whose programme binding says governance is on, where a force push is refused.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-2104-m5-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const name of ['.git', '.github']) fs.mkdirSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, '.github', 'toolkit-programme.json'), '{ "governance": "enabled" }\n');
  const P = ['git', 'push'].join(' ');
  const BS = String.fromCharCode(92); const B = String.fromCharCode(96);
  const earlier = ['', `echo $'${BS}'' '\n`, `echo ${B}echo "x"${B} "\n`, `cat <<'A' - "\nA\n`, "echo a # it's\n"];
  const headers = [[(opener) => `git commit -F - ${opener}`, '\n'], [(opener) => `git commit -m "$(cat ${opener}`, '\n)"\n'], [(opener) => `cat ${opener}`, '\n']];
  const openers = [["<<'EOF'", 'EOF'], ['<<EOF', 'EOF'], ["<<-'EOF'", 'EOF'], ["<<'EOF'\f", 'EOF'], [`<<"E${BS}$F"`, `E${BS}$F`]];
  const closings = ['', 'EOF)"\n', `EO${BS}\nF\n`, 'EOF\f\n', 'E$F\n', '"\n', "'\n"];
  const pushes = ['', '" ; ', "' ; "].map((open) => `${open}${P} --force origin feature ; : ${open.slice(0, 1)}\n`);
  let found = 0;
  const hidden = [];
  for (const start of earlier) for (const [header, end] of headers) for (const [opener, marker] of openers) for (const closing of closings) for (const push of pushes) {
    const line = `${start}${header(opener)}\nx\n${closing}${push}${marker}${end}`;
    if (!shellCommands(line).some(({ words }) => words.slice(-5).join(' ') === `${P} --force origin feature`)) continue;
    found += 1;
    if (!outgoingTargets(line, folder, 'posix').some((target) => target.destinations?.includes('feature')) || !forceRefusal(line, folder, 0, {}, 'posix')) hidden.push(line);
  }
  assert.ok(found > 500, `only ${found} lines hold a push the plain reading finds`);
  assert.deepEqual(hidden.slice(0, 5), [], `${hidden.length} of ${found} pushes hidden`);
});

// Substitutions nest at most MAX_NEST (8) deep: deeper, the call is refused as unreadable where it
// names git, instead of reading on without bound.
test('command substitutions nested too deep are refused, and eight levels are read', () => {
  const { attributionDecision, outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2089-nest');
  const P = ['git', 'push'].join(' ');
  const nest = (levels) => `${'echo $('.repeat(levels)}${P} origin feature${')'.repeat(levels)}`;
  assert.ok(outgoingTargets(nest(8), folder, 'posix').some((target) => target.destinations?.includes('feature')));
  const decision = attributionDecision({ tool_name: 'Bash', tool_input: { command: nest(12) }, cwd: folder }, { host: 'claude' });
  assert.equal(decision.hookSpecificOutput?.permissionDecision, 'deny');
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /nest more than 8 deep/);
  assert.deepEqual(attributionDecision({ tool_name: 'Bash', tool_input: { command: nest(12).replace(P, 'echo hi') }, cwd: folder }, { host: 'claude' }), {});
});

// PR 2089 G2 L8: the readings of a line with a backtick each add the line's git steps, merged once; a
// long line of steps is merged in linear time (it took seconds where each step was compared with every
// earlier one).
test('a long line of git steps read several ways is merged in linear time (PR 2089 G2 L8)', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2089-l8');
  const B = String.fromCharCode(96);
  const line = (steps) => `${Array.from({ length: steps }, (_, n) => `git -C d${n} add x`).join(' ; ')} ; echo ${B}date${B} ; ${['git', 'push'].join(' ')} origin feature`;
  const build = (size) => line(Math.max(1, Math.round(size / 20)));
  const result = hostile.timing((text) => outgoingTargets(text, folder, null), build, { startSize: 2000, maxSize: 1 << 17 });
  assert.ok(result.ok, result.message);
  const started = process.hrtime.bigint();
  outgoingTargets(line(2000), folder, null);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 2000, `2,000 steps took ${ms.toFixed(0)} ms`);
});

// PR 2104 G2 L5: a script inside a line (a here-document body, a substitution) is read once for each
// folder, reading and set of earlier steps, however many readings of the lines around it find it, so
// nested here-documents read in time that grows with the depth, not with the readings to its power.
test('nested here-documents read under several readings stay fast (PR 2104 G2 L5)', () => {
  const { outgoingTargets, forceRefusal, storePushRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
  const folder = path.resolve(os.tmpdir(), 'pr-2104-l5');
  const B = String.fromCharCode(96);
  let text = `echo ${B}x${B} ; ${['git', 'push'].join(' ')} origin feature`;
  for (let level = 8; level >= 1; level -= 1) text = `bash <<'E${level}'\necho ${B}y${B}\n${text}\nE${level}`;
  const started = process.hrtime.bigint();
  for (const shell of ['posix', null]) {
    assert.ok(outgoingTargets(text, folder, shell).some((target) => target.destinations?.includes('feature')), String(shell));
    forceRefusal(text, folder, 0, {}, shell);
    storePushRefusal(text, folder, 0, {}, shell);
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 1500, `eight nested here-documents took ${ms.toFixed(0)} ms`);
});
