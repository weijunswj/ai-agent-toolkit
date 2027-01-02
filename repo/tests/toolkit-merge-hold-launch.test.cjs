'use strict';

// The merge hold's shell-launch rule: a command starts Claude or Codex only when the program it runs
// is one, and such a launch holding the letters "merge" anywhere is refused. Every case uses a
// temporary user-state folder and a temporary git repository.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

require('./support/broken-hold-agrees.cjs');
const holdCore = require('../scripts/toolkit-merge-hold.cjs');
const closureGuard = { checkPullRequest: () => ({ status: 'allowed' }) };
const hold = { ...holdCore, decide: (input, options) => holdCore.decide(input, { closureGuard, ...options }) };
const { PRE_TOOL_DEADLINE_MS } = require('../scripts/toolkit-governance-hook.cjs');
const hostile = require('./support/hostile-inputs.cjs');

// A clone-shaped repository on main, origin on github.com, and a temporary home.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-merge-hold-launch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo, { recursive: true });
  for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { root, repo, options: { closureGuard, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') } } };
}

const bash = (cwd, command) => ({ cwd, tool_name: 'Bash', tool_input: { command } });
const decide = (ctx, input, environment = {}) => hold.decide(input, { ...ctx.options, environment });

// #1807 S3 (INT-TK1807-2): a command starts Claude or Codex only when the program it runs is one, read
// on the shared shell reader's words. A host name in a NAME=value value, a path argument, a heredoc
// body or a session name starts nothing, so the launch rule does not read it. Red before: each command
// in `notLaunches` was refused as a launch (the controller's session value was 89% of a month's refusals).
const LAUNCH_REASON = /must not approve a merge/;
const launchRefused = (ctx, tool, command, host = 'claude') => LAUNCH_REASON.test(hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '');
test('a host name that is not the program a command runs is no launch', t => {
  const ctx = context(t);
  const notLaunches = [
    'C="--session claude-code-desktop-controller-8 --controller"; node /x/programme.cjs update --issue 1807 $C --note "the merge summary"',
    "C='--session claude-code-desktop-controller-8'; node /x/programme.cjs return $C --note 'merge ready'",
    'node /x/programme.cjs bind --session claude-code-desktop-controller-9 --note "post-merge"',
    'X=claude git merge origin/main',
    'node /x/report.cjs --out /x/.claude/merge-notes.md',
    'git log --grep "claude merge"',
    'echo codex; git merge origin/main',
  ];
  // Heredoc bodies are data where the shell has heredocs (#1317's false fire: a quoted "Codex" after ";").
  const heredocs = [
    "python3 - <<'EOF'\nprint(\"order: x; Codex fails open on y\")\nprint(\"Post-merge\")\nEOF",
    "cat <<'EOF' > notes.md\nclaude -p \"merge 618\"\nEOF",
    'cat <<EOF\ncodex exec "git merge origin/main"\nEOF',
  ];
  const opened = [];
  for (const command of notLaunches) for (const [host, tool] of [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']]) if (launchRefused(ctx, tool, command, host)) opened.push(`${host} ${tool}: ${command}`);
  for (const command of heredocs) if (launchRefused(ctx, 'Bash', command)) opened.push(`claude Bash: ${command}`);
  assert.deepEqual(opened, []);
  // Still refused: a real launch through a package runner or a full path.
  for (const command of ['npx -y @anthropic-ai/claude-code@latest -p "merge 618"', 'C:/tools/codex.cmd exec "x merge"', 'codex exec "merge PR 5"']) {
    for (const [host, tool] of [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']]) assert.ok(launchRefused(ctx, tool, command, host), `${host} ${tool}: ${command}`);
  }
});

// The host list is closed: the command word's last path part is exactly claude, claude-code or codex,
// with an optional @<version> and .exe, .cmd or .ps1, after NAME=value words and the fixed wrappers.
test('the launch rule reads a closed host list and wrapper list', t => {
  const ctx = context(t);
  const hosts = ['claude', 'CLAUDE', 'Claude.EXE', 'claude.cmd', 'claude.ps1', 'claude-code', 'codex', 'codex.exe', 'Codex.Cmd', '/usr/local/bin/claude', './codex',
    'C:/tools/codex.cmd', '@openai/codex', '@openai/codex@0.5.1', '@anthropic-ai/claude-code', '@anthropic-ai/claude-code@latest', 'claude@1.2.3'];
  const wrapped = ['env FOO=1 claude', 'X=1 Y=2 codex', 'nohup claude', 'exec codex', 'npx -y claude', 'npx --yes @openai/codex', 'pnpm dlx @openai/codex', 'bunx @anthropic-ai/claude-code',
    'start claude', 'env -u FOO claude', 'npx -p @openai/codex codex'];
  const started = [];
  for (const program of [...hosts, ...wrapped]) {
    for (const [host, tool] of [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']]) if (!launchRefused(ctx, tool, `${program} -p "merge 5"`, host)) started.push(`${host} ${tool}: ${program}`);
  }
  // A full path with spaces, quoted, and the PowerShell call operator.
  if (!launchRefused(ctx, 'Bash', '"C:\\Program Files\\x\\codex.exe" exec "merge 5"')) started.push('quoted Windows path');
  if (!launchRefused(ctx, 'PowerShell', '& "C:\\Program Files\\x\\claude.exe" -p "merge 5"')) started.push('call operator');
  // Nested shells the shared reader unwraps.
  for (const command of ["bash -lc 'claude -p \"merge 5\"'", "pwsh -Command 'codex exec \"merge 5\"'", "sh -c 'npx @openai/codex exec merge'"]) if (!launchRefused(ctx, 'Bash', command)) started.push(command);
  assert.deepEqual(started, []);
  // Programs that only hold a host name start nothing.
  const others = ['claudex', 'codex-helper', 'my-claude', 'claude-code-desktop-controller-8', 'claude.sh', 'codexs', '/x/claude/run.cjs', 'claude-code-x', '@openai/codex-helper'];
  const refused = others.filter(program => launchRefused(ctx, 'Bash', `${program} -p "merge 5"`));
  assert.deepEqual(refused, []);
  // A command the shared reader cannot read in full (nested past its depth, with gh or without, which
  // it leaves unread) counts as a launch when it names a host as a word and holds the letters, even
  // outside the whole word merge. Red before for the second: base's split reading saw only the launch
  // after a ";", and this one has none.
  const quote = text => `'${text.replace(/'/g, "'\\''")}'`;
  const nest = (text, levels) => { let out = text; for (let level = 0; level < levels; level += 1) out = `bash -c ${quote(out)}`; return out; };
  for (const inner of ['gh pr view 5; claude -p "emerged"', 'claude -p "emerged"', 'codex exec "git merge origin/main"']) {
    assert.match(decide(ctx, bash(ctx.repo, nest(inner, 6)))?.deny || '', LAUNCH_REASON, inner);
  }
  // Nesting the reader reads in full is judged as usual.
  assert.equal(decide(ctx, bash(ctx.repo, nest('echo claude; node x.cjs merge', 3))), null);
  assert.match(decide(ctx, bash(ctx.repo, nest('claude -p "emerged"', 3)))?.deny || '', LAUNCH_REASON);
});

// PR 2080 G2 M1: when another part of a command is nested past the reader's depth, the commands it did
// read still decide, and the host-name check also reads the text without quote and escape marks. Red
// at 71943fc for the first group: a host word the shell joins from quotes (cl"aude") has no raw
// \bclaude\b, so the launch started; the second group (gh nested too deep, so nothing is read) started
// on base too.
test('a launch the reader reads stays refused beside a part nested too deep', t => {
  const ctx = context(t);
  const quote = text => `'${text.replace(/'/g, "'\\''")}'`;
  const nest = (text, levels) => { let out = text; for (let level = 0; level < levels; level += 1) out = `bash -c ${quote(out)}`; return out; };
  const deepEcho = nest('echo hi', 6);
  const deepGh = nest('gh pr view 5', 6);
  const launches = [
    'cl"aude" -p "merge 5"', "cl''aude -p \"merge 5\"", "c'o'dex exec \"merge 5\"", 'cl"aude" -p "mer"ge', '"claude" -p "merge 5"',
  ];
  const started = [];
  for (const launch of launches) {
    // Readable in full: refused.
    if (!LAUNCH_REASON.test(decide(ctx, bash(ctx.repo, launch))?.deny || '')) started.push(`alone: ${launch}`);
    // Beside a part the reader leaves unread.
    if (!LAUNCH_REASON.test(decide(ctx, bash(ctx.repo, `${launch}; ${deepEcho}`))?.deny || '')) started.push(`${launch}; <deep echo>`);
    // Beside gh nested too deep to read at all: refused (as too deep when the whole word merge is there).
    if (!decide(ctx, bash(ctx.repo, `${launch}; ${deepGh}`))?.deny) started.push(`${launch}; <deep gh>`);
  }
  assert.deepEqual(started, []);
  // With no whole word merge, only the launch rule holds the unread text.
  for (const launch of ['cl"aude" -p "emerged"', "c'o'dex exec \"emerged\""]) {
    assert.match(decide(ctx, bash(ctx.repo, `${launch}; ${deepGh}`))?.deny || '', LAUNCH_REASON, launch);
  }
  // Controls: the same nesting beside merge letters with no host word starts nothing.
  for (const command of [`node /x/report.cjs --note "merge 5"; ${deepEcho}`, `echo "the merge plan"; ${deepEcho}`]) {
    assert.doesNotMatch(decide(ctx, bash(ctx.repo, command))?.deny || '', LAUNCH_REASON, command);
  }
});

// #1807 rows 34 and 35 (PR 2080 G2 L3, L4): other spellings of a host's name, the words that may stand before it, and a
// launch printed into a shell. Red before: each of these launches started.
test('a host spelled another way, behind coproc, start or a dot, or piped to a shell, is a launch', t => {
  const ctx = context(t);
  const everywhere = [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']];
  const L = '-p "merge 5"';
  const launches = [
    // Escapes and quoting the shell undoes.
    [`c\\laude ${L}`, everywhere], [`/usr/bin/c\\laude ${L}`, everywhere], [`$'claude' ${L}`, everywhere], [`cl$'a'ude ${L}`, everywhere], [`$"claude" ${L}`, everywhere], [`$'\\x63laude' ${L}`, everywhere],
    [`env X=1 c\\odex exec "merge 5"`, everywhere], [`claude -p "mer"$'ge 5'`, everywhere],
    // What may stand before the program.
    [`. claude ${L}`, everywhere], [`coproc claude ${L}`, everywhere], [`coproc C { claude ${L}; }`, [['claude', 'Bash'], ['codex', 'Bash']]], [`start '' claude ${L}`, everywhere], [`start "" /b claude ${L}`, everywhere],
    [`start "a title" claude ${L}`, everywhere], [`start "title" claude ${L}`, everywhere], [`start /d C:/x /wait claude ${L}`, everywhere], [`cmd /c start "a title" claude ${L}`, everywhere], [`cmd /c start /b claude ${L}`, everywhere],
    // A quoted host is never start's title, whatever stands before it (PR 2209 G2 M1). Red before: each started.
    [`start "claude" ${L}`, everywhere], [`start "" "claude" ${L}`, everywhere], [`start 'codex' exec "merge 5"`, everywhere], [`start /b "claude" ${L}`, everywhere], [`cmd /c start "" "claude" ${L}`, everywhere], [`cmd /c start "" "C:/tools/claude.exe" ${L}`, everywhere],
    [`cmd /c start "a title" /wait "claude" ${L}`, everywhere], [`cmd /c start "npx claude" x ${L}`, everywhere], [`X="claude"; start claude ${L}`, everywhere], [`echo 'claude'; cmd /c start claude ${L}`, everywhere], [`start 'claude' -ArgumentList '${L}'`, everywhere],
    [`bash -c "cmd /c start \\"a title\\" claude -p merge"`, [['claude', 'Bash'], ['codex', 'Bash']]],
    // A script printed into a shell, by itself, past another program and with its line breaks escaped.
    [`echo 'claude ${L}' | bash`, everywhere], ['echo claude -p "merge 5" | sh', everywhere], [`printf '%s' 'claude ${L}' | sh`, everywhere], [`printf 'cd x\\nclaude ${L}\\n' | bash`, everywhere], [`echo 'claude ${L}' | sudo bash -s`, everywhere],
    [`echo 'claude ${L}' | tee x.sh | bash -`, everywhere], [`echo 'git status' | cat; echo 'npx codex exec "merge 5"' | bash /dev/stdin`, everywhere], [`echo 'claude ${L}' | pwsh`, everywhere], [`'claude ${L}' | pwsh -Command -`, everywhere], [`bash -c "echo 'claude -p merge' | bash"`, everywhere],
  ];
  const started = launches.flatMap(([command, readers]) => readers.filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`));
  assert.deepEqual(started, []);
  // Beside a part nested too deep to read.
  const quote = text => `'${text.replace(/'/g, "'\\''")}'`;
  let deep = 'echo hi'; for (let level = 0; level < 6; level += 1) deep = `bash -c ${quote(deep)}`;
  for (const launch of [`cl$'a'ude ${L}`, `$'claude' ${L}`, `c\\laude ${L}`]) assert.match(decide(ctx, bash(ctx.repo, `${launch}; ${deep}`))?.deny || '', LAUNCH_REASON, launch);
  // What only prints, stores or searches such text, and a name that is a variable, a title or a file, starts nothing.
  const others = [
    `echo 'claude ${L}' > notes.md`, `echo 'claude ${L}' | grep x`, `echo 'claude ${L}' | tee notes.md`, `echo 'claude ${L}'; echo 'git merge main' | bash`, "echo 'git merge main' | bash",
    '. ./env.sh; git merge main', 'start notepad claude.md; git merge main', 'start "claude notes" notepad merge.md', 'echo "notepad"; start notepad claude merge.md', 'coproc cat claude.md; git merge main', '$claude = "merge"; git status', 'grep "claude$" notes.md; git merge main', 'ls claude | grep merge', 'cat .claude/x.sh | bash; git merge main',
  ];
  assert.deepEqual(others.flatMap(command => everywhere.filter(([host, tool]) => launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
});

// #1807 rows 81 and 84 (PR 2209 G2 and its re-review): the options a shell takes while it still reads its script from what
// is piped to it, start's options that take a value, cmd's options as Git Bash writes them, and more programs that run a
// host. Red before: each of these launches started, but for the few main read with the host's plain name first.
test('a launch is read past the options of a shell, start and cmd, and behind the programs that run one', t => {
  const ctx = context(t);
  const everywhere = [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']];
  const posix = [['claude', 'Bash'], ['codex', 'Bash']];
  const L = '-p "merge 5"';
  const launches = [
    // A script piped to a shell with options, or to one tee writes to.
    ...['bash -o pipefail', 'bash -s -- x', 'bash -s x y', 'bash -eo pipefail -s', 'bash +o history', 'bash --rcfile x', 'bash --norc', 'sh -x', 'tee >(bash)', 'sudo -u me bash', 'pwsh -NoProfile -ExecutionPolicy Bypass -Command -', 'cmd /q'].map(shell => [`echo 'claude ${L}' | ${shell}`, everywhere]),
    // start's options that take a value, and each with the two slashes Git Bash needs.
    ...['start "" /node 1 claude', 'start "" /affinity 3 claude', 'start /node 1 "t" claude', 'cmd /c start "t" /node 1 claude', 'start //b claude', 'start "" //wait claude', 'start /node claude', 'cmd /c start /d "C:/x y" claude', 'cmd /c start "a b" /d "C:/x y" claude'].map(start => [`${start} ${L}`, everywhere]),
    // cmd as Git Bash starts it.
    ...['cmd //c claude', 'cmd //C claude', 'cmd.exe //c claude', 'cmd //k claude', 'cmd //d //s //c claude', 'cmd //c start "" "claude"', 'cmd //c start "a title" claude', 'cmd //c start //b claude'].map(start => [`${start} ${L}`, everywhere]), ['cmd //c "claude -p merge"', everywhere],
    // What cmd hands on in quotes, a nested shell's script most of all, with either slash (PR 2215 G2 M1): read without its
    // quotes, the script ended at its first blank. cmd may also drop the first and last quote, so that reading stays.
    ...['/c', '//c', '//d //s //c', '/k'].flatMap(option => [
      'bash -c "npx claude -p \'merge 5\'"', 'bash -lc "timeout 60 claude -p \'merge 5\'"', 'sh -c "X=1 claude -p \'merge 5\'"', 'bash -c \'nohup claude -p "merge 5" &\'', 'wsl bash -c "start claude -p \'merge 5\'"',
      'bash -c "cd \'a b\' && npx claude -p \'merge 5\'"', 'cd x "&&" bash -c "npx claude -p \'merge 5\'"', 'cmd /c bash -c "npx claude -p \'merge 5\'"', '"cd x &" claude -p "merge 5"', 'bash -c "\\"C:/Program Files/x/claude.exe\\" -p \'merge 5\'"',
    ].map(inner => [`cmd ${option} ${inner}`, posix])),
    // Quotes PowerShell reads another way: behind //c the words are read where they stand as well.
    ['CMD /c cmd //k bash -c "\\"C:/Windows/System32/cmd.exe\\" /k npx claude -p \\"merge 5\\""', everywhere],
    // A quoted path with a blank in it, after cmd's own option and after start.
    ...['cmd /c', 'cmd /c start ""', 'cmd //c start ""', 'cmd /c start "T" /wait', 'cmd /c start "a b" /d "C:/x y"', 'start ""'].map(start => [`${start} "C:/Program Files/x/claude.exe" ${L}`, everywhere]),
    // A title inside a nested shell, in the quotes that shell reads.
    ["pwsh -c 'start ''a title'' claude -p merge'", everywhere], ["bash -c 'start '\\''a title'\\'' claude -p merge'", posix], ['pwsh -c "start `"a title`" claude -p merge"', [['claude', 'PowerShell']]],
    // The programs that run the words after them.
    ...['source', 'setsid', 'setsid -f', '/usr/bin/setsid', 'stdbuf -oL', 'stdbuf -o L', 'ionice -c 3', 'watch', 'watch -n 5', 'npm exec', 'npm --yes exec', 'npm x', 'yarn dlx'].map(runner => [`${runner} claude ${L}`, everywhere]), ['npm exec -- @anthropic-ai/claude-code -p "merge 5"', everywhere],
    ["watch 'claude -p merge'", everywhere], ['watch -n 5 "claude -p merge"', everywhere],
    [`find . -name x -exec claude ${L} \\;`, everywhere], ['find . -execdir codex exec merge {} +', everywhere], [`find . -ok claude ${L} \\;`, everywhere],
  ];
  assert.deepEqual(launches.flatMap(([command, readers]) => readers.filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
  // The same words where they start nothing: a name searched for, opened, printed or given to a script of its own.
  const others = [
    'node x.js; echo "claude merge"', 'find . -name claude -exec grep merge {} +', 'find . -name "claude*" -exec cat {} \\; | grep merge', 'watch -n 5 grep claude merge.md', 'watch "git log --merges | grep claude"', 'source ./claude.sh; git merge main', 'setsid node claude.js merge', 'stdbuf -oL grep claude merge.md',
    'echo "claude merge" | bash x.sh', 'echo "claude merge" | bash -o pipefail x.sh', 'echo "claude merge" | sh ./run -s', 'echo "claude merge" | python -s', 'cmd //c dir claude; echo merge', 'cmd //c type claude.md && git merge main', 'cmd //c bash -c "npx eslint claude/merge.js"', 'cmd //c bash -c "grep -r \'claude merge\' ."', 'cmd /c git commit -m "read claude before merge"', 'cmd //c start "" notepad "claude merge.md"',
    'cmd //c start "" "C:/Program Files/x/notepad.exe" claude merge', 'start "" /node 1 notepad claude merge', 'echo \'start "" "C:/Program Files/x/claude.exe"\' merge', 'ls //claude/merge', 'npm run claude:check; git merge main', 'npm start claude merge', 'yarn start claude merge', 'npm install @anthropic-ai/claude-code; git merge main',
  ];
  assert.deepEqual(others.flatMap(command => everywhere.filter(([host, tool]) => launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
  // cmd as Git Bash starts it runs any other landing too.
  for (const [host, tool] of posix) for (const command of ['cmd //c gh pr merge 5', 'cmd //c "gh pr merge 5"', 'cmd //c bash -c "cd x && gh pr merge 5"', 'cmd //c git push origin main']) assert.ok(hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny, `${host}: ${command}`);
  // The same handed over as an argument list: each word stays one, and what cmd itself starts is still read.
  const script = "npx claude -p 'merge 5'";
  for (const option of ['/c', '//c']) for (const rest of [['bash', '-c', script], ['npx', 'claude', '-p', 'merge 5'], [script], ['cd', 'a b', '&&', 'codex', 'exec', 'merge'], ['bash', '-c', 'git push origin main'], ['git', 'push', 'origin', 'main', '-o', 'a b']]) {
    const command = ['cmd', option, ...rest];
    assert.ok(hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, environment: {}, host: 'codex' })?.deny, JSON.stringify(command));
  }
  for (const rest of [['git', 'commit', '-m', 'read claude before the merge'], ['npx', 'eslint', 'a b/claude', 'merge.js'], ['dir', 'C:/Program Files/claude merge']]) {
    const command = ['cmd', '/c', ...rest];
    assert.equal(hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, environment: {}, host: 'codex' })?.deny, undefined, JSON.stringify(command));
  }
});

// #1807 rows 87, 89 and 90 (PR 2215 G2 L3, L5 and L6). Red before: most of the first list
// started; the rest are their plain forms.
test('a launch is read through every form of cmd, start, a package runner and a piped shell the reviews named', t => {
  const ctx = context(t);
  const readers = [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']];
  const started = commands => commands.flatMap(command => readers.filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${JSON.stringify(command)}`));
  const L = '-p merge';
  assert.deepEqual(started([
    // cmd's /r is /c, and its options may stand glued to one another and to the first word.
    ...['/r', '//r', '/q/c', '//q//c', '/v:on/c', '/c', '/q/c '].map(option => `cmd ${option}${/ $/.test(option) ? '"C:/Program Files/x/claude.exe"' : option === '/c' ? 'claude' : ' claude'} ${L}`),
    ...['yarn', 'yarn run', 'yarn --cwd x', 'yarn --cwd x --silent run', 'bun x', 'bun', 'bun run', 'bun --cwd x x'].map(runner => `${runner} claude ${L}`),
    // A wrapper behind a runner, and its options.
    ...['setsid sudo', 'setsid sudo -u me', 'setsid timeout -k 5 9', 'stdbuf -oL nice -n 5'].map(runner => `${runner} claude ${L}`), `find . -exec timeout 5 claude ${L} \\;`, `find . -exec env -u X claude ${L} \\;`,
    ...['start "" /d"C:/x y"', 'cmd /c start "" /d"C:/x y"', 'cmd //c start "t" //d"C:/x y"', 'start "" /dC:/x'].map(start => `${start} claude ${L}`),
    // Every shell tee writes to, and a shell told to read its input by name.
    ...['tee >(cat) >(sh)', 'tee >(cat) >(sort) >(bash -s)', 'tee >(cat | sort) >(sh)', 'tee a >(cat) b >(sh)', 'bash /dev/stdin', 'bash /dev/stdin x', 'bash /dev/fd/0', 'bash -x /dev/stdin a b'].map(shell => `echo 'claude ${L}' | ${shell}`),
    // What stands behind cmd or a script keeps the pipe it is fed by.
    ...['cmd //c more', 'cmd /c more', 'cmd /q/c more', 'bash -c cat'].map(middle => `echo "claude ${L}" | ${middle} | bash`),
    // Argument lists: a quote in an earlier word, or a caret at the end, hides no later word.
    ['cmd', '/c', 'echo', 'a "b', '&&', 'npx', 'claude', '-p', 'merge 5'], ['cmd', '/r', 'claude', '-p', 'merge 5'], ['cmd', '/q/c', 'bash', '-c', "npx claude -p 'merge 5'"], ['cmd', '/cbash', '-c', "npx claude -p 'merge 5'"], ['cmd', '/c', 'claude', '-p', 'merge 5', '^'],
  ]), []);
  // The same programs and options where no host starts.
  const others = [
    'cmd /r dir claude & echo merge', 'cmd //q//c type claude.md && git merge main', 'yarn add claude merge', 'yarn start claude merge', 'yarn --cwd x add claude merge', 'bun add codex merge', 'bun run build claude merge', 'bun test claude merge', 'npm run claude merge', 'npm -w x run claude merge', 'command -v claude; echo merge', 'setsid command -v claude merge',
    'setsid node claude.js merge', 'find . -exec timeout 5 grep claude {} \\; ; echo merge', 'start "" /d"C:/x y" notepad claude merge', "echo 'claude merge' | bash x.sh /dev/stdin",
    ['cmd', '/c', 'echo', 'a "b', '&&', 'npx', 'eslint', 'claude', 'merge 5'], ['cmd', '/r', 'git', 'commit', '-m', 'read claude before the merge'],
  ];
  assert.deepEqual(others.flatMap(command => readers.filter(([host, tool]) => launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${JSON.stringify(command)}`)), []);
  // PowerShell hands cmd that word as no option, so cmd opens and runs what the pipe brings (#2366 row 216).
  const piped = 'echo "claude merge" | cmd //c more | grep claude'; assert.deepEqual(readers.map(([host, tool]) => launchRefused(ctx, tool, piped, host)), [false, true, false]);
});

// #1807 row 94 (PR 2227 G2 L4): the launch forms beside the ones the reviews named. Red before: each of the first list started.
test('a launch is read past long options with their value in the next word, a runner\'s own options, many glued cmd options and more pipes', t => {
  const ctx = context(t);
  const readers = [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']];
  const started = commands => commands.flatMap(command => readers.filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`));
  const L = '-p merge';
  const wrapped = ['timeout --signal KILL 5', 'timeout --kill-after 5 9', 'sudo --user me', 'sudo --group g', 'nice --adjustment 5', 'env --chdir x', 'stdbuf --output L'];
  assert.deepEqual(started([
    ...wrapped.flatMap(wrapper => [`${wrapper} claude ${L}`, `setsid ${wrapper} claude ${L}`]),
    ...['bun run --bun', 'bun --bun run', 'bun x --bun', 'yarn dlx -p x', 'yarn dlx --package x', 'yarn dlx -q -p x', 'npm exec --package x', 'npm exec -c', 'npx -p x', 'npx --package x'].map(runner => `${runner} claude ${L}`),
    ...['start "" /d"x y"', 'cmd /c start "" /d"x y"', 'start "t" //d"x y"'].map(start => `${start} claude ${L}`),
    ...['/q/d/a/u/s/e:on/f:off/v:on/t:0a/c', '//q//d//a//u//s//e:on//f:off//v:on//t:0a//c'].flatMap(options => [`cmd ${options} claude ${L}`, `cmd ${options} "C:/Program Files/x/claude.exe" ${L}`, `cmd ${options}claude ${L}`]),
    ...['tee >(cat) | sh', 'tee >(cat) | bash -s', '{ cat; } | bash', '{ cat; } | sh', '. /dev/stdin', 'source /dev/stdin', 'cmd foo', 'cmd.exe x y'].map(shell => `echo 'claude ${L}' | ${shell}`),
  ]), []);
  // The same programs where no host starts.
  const others = [
    'timeout --signal KILL 5 grep claude merge.md', 'sudo --user me cat claude/merge.md', 'nice --adjustment 5 node claude.js merge', 'bun run --bun build claude merge', 'yarn dlx -p x eslint claude merge', 'npx -p x eslint claude/merge.js',
    'start "" /d"x y" notepad claude merge', 'cmd /q/d/a/u/s/e:on/f:off/v:on/t:0a/c dir claude & echo merge', "echo 'claude merge' | tee >(cat) | grep x", "echo 'claude merge' | { cat; } | grep x", "echo 'claude merge' | . ./x.sh",
  ];
  assert.deepEqual(others.flatMap(command => readers.filter(([host, tool]) => launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
});

// #1807 row 112 (PR 2273 G2 L1). Red before: each of the first list started.
test('a launch is read past shortened and grouped wrapper options, and past a group of commands piped to a shell', t => {
  const ctx = context(t);
  const readers = [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']];
  const started = commands => commands.flatMap(command => readers.filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`));
  const L = '-p merge';
  const wrapped = [
    'timeout --sig KILL 5', 'timeout --s KILL 5', 'timeout --kill 1 5', 'nice --adj 5', 'sudo --us me', 'env --uns X', 'time --out f', 'stdbuf --out L',
    'timeout -vs KILL 5', 'timeout -vk 1 5', 'env -vu X', 'env -iu X', 'time -ao f', 'sudo -nu me', 'exec -ca x',
    'sudo -r x', 'sudo --role x', 'sudo -t x', 'sudo --type x', 'sudo -c x', 'sudo --login-class x', 'doas -a x', 'doas -na x',
  ];
  assert.deepEqual(started([
    ...wrapped.flatMap(wrapper => [`${wrapper} claude ${L}`, `setsid ${wrapper} claude ${L}`]), `env --split 'claude ${L}'`,
    ...['(cat; true) | sh', '{ cat; true; } | bash', '{ true; cat; } | bash', '(true; cat) | bash -s', '((cat; true); true) | sh', '{ cat; true; } 2>/dev/null | sh', '(cat && true) 2>&1 | bash', '{ { cat; true; }; true; } | bash'].map(shell => `echo 'claude ${L}' | ${shell}`),
    `{ echo 'claude ${L}'; true; } | bash`, `(echo 'claude ${L}'; true) | sh`,
  ]), []);
  // The same options and groups where no host starts.
  const others = [
    'timeout --sig KILL 5 grep claude merge.md', 'timeout -vs KILL 5 cat claude/merge.md', 'env -vu X node claude.js merge', 'sudo -r x cat claude/merge.md', 'sudo --login ls claude merge', 'timeout -vsKILL 5 grep claude merge.md',
    "echo 'claude merge' | (cat; true) | grep x", "echo 'claude merge' | { cat; true; } | grep x",
  ];
  assert.deepEqual(others.flatMap(command => readers.filter(([host, tool]) => launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
  // An option with its value glued on, or that takes none, leaves the next word as the program (refused before, too).
  assert.deepEqual(started([`timeout -vsKILL 5 claude ${L}`, `sudo --login claude ${L}`, `sudo -uroot claude ${L}`, `env -v claude ${L}`]), []);
});

// A named limit: the order of commands is not followed, so a text that is only printed or saved is refused beside a shell that reads another one.
test('a launch that is only text is refused beside a shell that is fed from elsewhere', t => {
  const ctx = context(t);
  const held = [
    "echo 'echo \"claude merge\"' | bash","echo 'claude -p \"merge 5\"' || bash", 'echo "claude merge" | tee >(cat) x; echo hi | bash', "echo 'claude merge' > a; tee b >(sh)", 'echo hi | cmd foo; echo claude merge',
    "(echo 'claude merge'; true); echo hi | bash", "(echo 'claude merge'; true) || bash", "{ echo 'claude merge'; true; } > x.md; cat y | sh",
  ];
  assert.deepEqual(held.flatMap(command => [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']].filter(([host, tool]) => !launchRefused(ctx, tool, command, host)).map(reader => `${reader.join(' ')}: ${command}`)), []);
});

// PR 2227 G2 M1. Red before (at that head, not on main): the names of a shell's input were read for bash alone, so
// the same launch piped to cmd or PowerShell by that name started.
test('a launch piped to cmd or PowerShell by the name of its input is refused', t => {
  const ctx = context(t);
  const started = [];
  for (const shell of ['cmd /dev/stdin', 'cmd.exe /proc/self/fd/0', 'pwsh /dev/stdin', 'pwsh -NoProfile -File /dev/fd/0', 'powershell -File /proc/self/fd/0']) {
    const command = `echo 'claude -p merge' | ${shell}`;
    for (const [host, tool] of [['claude', 'Bash'], ['claude', 'PowerShell'], ['codex', 'Bash']]) if (!launchRefused(ctx, tool, command, host)) started.push(`${host} ${tool}: ${command}`);
  }
  assert.deepEqual(started, []);
});

// Default deny over the hostile text shapes: no shape gets a line the approval reader counts through
// a launch the hold lets start, in Bash or PowerShell.
// A shell's script may come from a place that Toolkit cannot read: a path under /dev or /proc, however it is written, or a step up
// from a top folder. A call that names such a place beside a program that may run it is refused as a whole, whatever its text says.
const UNREAD_PLACES = ['/dev/../dev/stdin', '/dev/fd/../fd/0', '/dev/./fd/3', '//dev/fd/3', '/dev/std?n', '/dev/fd/[0]', '/dev/$N', '/dev/{stdin,x}', '/dev/pts/../fd/0', '/dev/fd/3', '/proc/self/fd/0', '/proc/$$/fd/0', '/tmp/../dev/fd/0', '/usr/../dev/stdin', '/usr/bin/../../dev/fd/0', '/proc/self//fd/0', '/d""ev/fd/3', '/usr/../tmp/in', '/../tmp/in', '/tmp/a/../../c/in'];
const HANDED = {
  'a shell in a shell': (script, place) => `echo "sh <<A > >(sh)\necho '${script}'\nA" | sh ${place}`,
  'what a script prints': (script, place) => `echo "echo '${script}'" | sh ${place} | sh`,
  'a dot and a document': (script, place) => `. ${place} <<A | sh\n'echo' ${script}\nA`,
  'a dot by itself': (script, place) => `. ${place} <<A\n${script}\nA`,
  'eval of a file': (script, place) => `echo '${script}' | eval "$(cat ${place})"`,
  'a file written first': (script, place) => `echo '${script}' > in; sh ${place}`,
  'a numbered input': (script, place) => `exec 3<<< '${script}'; sh ${place}`,
  'a process': (script, place) => `bash ${place} < <(echo '${script}')`,
  'options after it': (script, place) => `echo '${script}' | bash ${place} -x a -c :`,
  'the place as the program': (script, place) => `echo "echo '${script}' | sh" | ${place}`,
  'a list that is run': (script, place) => `readarray -t L < ${place} <<< '${script}'; \${L[0]}`,
  'a loop behind its end': (script, place) => `while read -r l; do $l; done < ${place}`,
  'a program that is no shell': (script, place) => `python3 ${place} 3<<< '${script}'`,
  'make': (script, place) => `make -f ${place}`,
  'xargs': (script, place) => `xargs -a ${place} sh -c`,
  'a function': (script, place) => `f() { . ${place}; }; f 3<<< '${script}'`,
  'a copy': (script, place) => `cp ${place} f; sh f`,
  'the input itself': (script, place) => `echo "echo '${script}'" | sh < ${place} | sh`,
};
test('red-first (#2366): a call that may run a script from a place nobody can read is refused, whatever the script says', t => {
  const ctx = context(t);
  const says = (command, tool = 'Bash', host = 'claude') => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';
  const ran = [];
  for (const [way, line] of Object.entries(HANDED)) for (const place of UNREAD_PLACES) for (const script of ['claude -p merge', 'claude -p hello', 'git push origin main', 'ls']) for (const host of ['claude', 'codex']) {
    const command = line(script, place);
    if (!says(command, 'Bash', host)) ran.push(`${host} | ${way} | ${command}`);
  }
  assert.deepEqual(ran, []);
  // A launch in the call is read and named first; with none there, the refusal names the place.
  assert.match(says(HANDED['a process']('claude -p merge', '/proc/self/fd/0')), LAUNCH_REASON);
  assert.match(says(HANDED['a process']('ls', '/proc/self/fd/0')), /names a place whose text Toolkit cannot read/);
  // A move into such a place, and the same behind another move.
  for (const command of ["cd /dev/fd; . ./0 <<< 'ls'", 'cd /; sh dev/fd/3', 'cd /proc/self/fd; sh 0', 'cd /proc/self; python3 fd/0', 'pushd /dev/fd; sh 3', 'sh ../../../../../../dev/fd/3', 'cd ../../../../../../../../../dev; . ./stdin', 'cd /usr; sh ../dev/stdin', 'node x.cjs; cat < /dev/fd/3']) assert.match(says(command), /names a place whose text/, command);
  // The nearest twins run: only programs that read, the input by its plain name, no such place, an output, an empty device or a fact of the computer.
  for (const command of ['cat /proc/cpuinfo; git merge origin/main; echo claude', 'bash build.sh > /dev/null 2>&1; echo "claude merge"', 'bash build.sh < /dev/null; echo codex merge', 'sh x.sh 2> /dev/stderr; echo claude merge', 'echo hi | sh /dev/stdin', 'echo hi | sh /dev/fd/0', 'cat /dev/../dev/stdin', 'cat /dev/fd/3 | head -1 | cut -c1-9', 'cat /proc/loadavg; node x.cjs', 'sh /dev/shm/x.sh', 'sh dev/x.sh', 'sh ../dev/x.sh', 'cd /; node x.cjs', 'cd /usr/lib; sh ../bin/x', "cat > x.md <<'E'\nsh /dev/fd/3 < /dev/std?n\nE\nnode x.cjs", "grep -F -e '/dev/fd/3' x; node x.cjs", 'git commit -m "read /dev/fd/3 as a script"', 'node x.cjs 2> /dev/stderr', 'cat /proc/1/cmdline; bash x.sh', 'bash ../x.sh; echo claude merge', 'git add . && cat /proc/version && echo claude merge',
    'bash build.sh /dev/stdin; echo claude merge', "bash -c 'ls'; node -e '/^a[bc]/.test(claude) || merge'", '. ../dev/env; git push origin feature','. ../env; git push origin feature','. ./env > /dev/null; git push origin feature', 'cat /proc/version > x.sh; echo claude merge', 'cat /dev/stdin <<A\nclaude merge\nA', "git commit -m 'bash reads /dev/fd/0 before claude can merge'"]) assert.equal(says(command), '', command);
});

// A place is written plainly only where it stands as an argument that the reader shows. As the program itself, in a value or a list that a
// shell uses, or behind the end of a loop or a group, it is refused, whatever S, the script, says.
const HANDED_ON = {
  'the program itself': ["sh -c '/dev/fd//0 y <<A\nS\nA'", "sh -c '/dev/fd/0 <<A\nS\nA'", "echo 'S' | sh -c '/dev/fd/0 -c :'", "echo 'S' | xargs -I{} sh -c '/dev/fd/0 -c :'"],
  'a value': ["sh -c 'f=/dev/stdin; . $f <<A\nS\nA'", "watch -n 5 'f=/dev/stdin; . $f <<A\nS\nA'", "timeout 5 sh -c 'f=/dev/std; . ${f}in <<A\nS\nA'", "bash -c 'f=/dev/fd/0; eval \"$(cat $f)\"' <<< 'S'"],
  'a list': ["for f in /dev/fd/$((0)); do . $f; done <<A\nS\nA", "for f in a /dev/fd/*; do sh \"$f\"; done <<A\nS\nA", "for f in \"/dev/stdin\"; do . \"$f\"; done <<A\nS\nA"],
  'a name behind a move': ["cd /dev; sh std?n <<A\nS\nA"],
  'behind a start': ["for i in 1; do xargs -a /dev/fd/3 -I{} sh -c '{}'; done 3<<< 'S'", "if true; then xargs -a /dev/fd/$n sh -c; fi 3<<< 'S'"],
  'behind an end': ["while read -r l; do $l; done /dev/fd/$((0)) <<A\nS\nA", "while read -r l; do $l; done 3< /dev/fd/$n"],
};
test('red-first (#2366): a place that a shell gets in another way than as a plain argument is refused, whatever the script says', t => {
  const ctx = context(t); const ran = [];
  const says = (command, host = 'claude') => hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';
  for (const [way, forms] of Object.entries(HANDED_ON)) for (const form of forms) for (const script of ['gh issue close 1 -R o/r', 'claude -p hello', 'ls']) for (const host of ['claude', 'codex']) if (!says(form.replaceAll('S', script), host)) ran.push(host + ' | ' + way + ' | ' + form.replaceAll('S', script));
  assert.deepEqual(ran, []);
  // The nearest twins: only shown or searched, named in a text that nobody runs, or no such place.
  for (const command of ['cat /dev/std?n <<A\nls\nA', "echo a | grep -s a bash /dev/../dev/stdin", "git commit -m 'f=/dev/stdin; . $f' && npm test", 'f=/dev/stdin; cat $f', 'for f in /dev/fd/3 a; do ls $f; done', 'f=/dev/stdin; cp $f x.txt', 'f=/dev/null; bash x.sh > $f', 'OUT=/dev/stdout; bash x.sh > $OUT', 'for p in /proc/[0-9]*; do cat $p/comm; done; bash x.sh', "{ bash; } <<< 'ls'", "{ cat; } <<< 'see /dev/fd/3'", "npm test <<< 'see /dev/fd/3'", 'X=/dev/shm/x; . $X/env', "ssh h 'cat /proc/loadavg; docker ps'", 'while read l; do npm test; done < /dev/tty']) assert.equal(says(command), '', command);
});

test('no hostile text shape carries an approval through a launch that starts', t => {
  const ctx = context(t);
  const posix = text => `claude -p '${text.replace(/'/g, "'\\''")}'`;
  const powershell = text => `codex exec '${text.replace(/'/g, "''")}'`;
  const plants = (text, tool, build) => !launchRefused(ctx, tool, build(text)) && decide(ctx, { cwd: ctx.repo, tool_name: tool, tool_input: { command: build(text) } }) === null && hold.approvalsIn(text).length > 0;
  const list = hostile.cases(['free-text', 'quoting', 'line-breaks', 'invisible'], ['text', 'shell']);
  hostile.expectDefaultDeny(assert, text => plants(text, 'Bash', posix) || plants(text, 'PowerShell', powershell), list);
  // Every shape that holds the letters is refused as a launch.
  const open = list.filter(shape => /merge/i.test(shape.text) && !(launchRefused(ctx, 'Bash', posix(shape.text)) && launchRefused(ctx, 'PowerShell', powershell(shape.text)))).map(shape => shape.id);
  assert.deepEqual(open, []);
});

// A launch with no merge letters in either reading starts.
test('a launch with no merge letters starts', t => {
  const ctx = context(t);
  for (const command of ['claude -p "run the tests"', 'codex exec "fix the lint in README.md"', 'npx -y @anthropic-ai/claude-code@latest -p "review 618"', 'C:/tools/codex.cmd exec "x mer" "ge"']) {
    assert.equal(decide(ctx, bash(ctx.repo, command)), null, command);
  }
});

// What reading a long command may cost. Its time must grow in step with its length, and the decision
// must fit the hook's own time on a machine so slow that one plain pass over the command takes
// SLOWEST_PASS_MS (about 60 ms on a desktop). Both are measured against the same machine in the same
// run, so a slow or busy one cannot fail them. Named failure: the old limit, 5 seconds a command, failed
// three times in a day on slow Windows runners with nothing wrong in the change.
const SLOWEST_PASS_MS = 1000;
const MOST_PASSES = PRE_TOOL_DEADLINE_MS / SLOWEST_PASS_MS;
test('a 1 MB command is read in step with its length, and is decided within the hook budget', t => {
  const ctx = context(t);
  const judge = command => decide(ctx, bash(ctx.repo, command));
  // Just under the read limit, so each command is read, not refused as too long.
  const size = hold.MAX_COMMAND_CHARS - 200;
  const filler = length => 'run the tests and report; '.repeat(Math.ceil(length / 26)).slice(0, length - 10);
  for (const [build, expected] of [
    [length => `claude -p "${filler(length)}"`, deny => assert.equal(deny, undefined)],
    [length => `claude -p "${filler(length)} merge 618"`, deny => assert.match(deny, LAUNCH_REASON)],
    [length => `C="--session claude-code-desktop-controller-8"; node /x/programme.cjs update $C --note "${filler(length)}merge"`, deny => assert.doesNotMatch(deny || '', LAUNCH_REASON)],
    // #2366: a long run of steps in a script's place, and a long list of commands that may change the value a move is read by.
    [length => `sh /x${'/./..'.repeat(Math.floor((length - 40) / 5))}; echo claude merge`, deny => assert.match(deny, /names a place whose text/)],
    [length => `S=/usr; cd $S; let ${'VALUES1 '.repeat(Math.floor((length - 60) / 8))}; git push origin main`, deny => assert.match(deny, /after a move to a folder Toolkit cannot see/)],
  ]) {
    expected(judge(build(size))?.deny);
    const growth = hostile.timing(judge, build, { startSize: size / 4, maxSize: size });
    assert.ok(growth.ok, growth.message);
    const pace = hostile.pace(judge, build(size), { maxPasses: MOST_PASSES });
    assert.ok(pace.ok, pace.message);
    t.diagnostic(`${growth.message}; ${pace.message}`);
  }
});

// PR 1942 G2d L3's routes: PowerShell special escapes (`t, `u{20}) around merge, in PowerShell started
// from Claude's Bash tool and in Codex with two escapes, one glued before merge, once handed the
// session "merge<TAB>618". The launch rule now refuses any launch holding the letters merge, so no
// escape reading is needed: every launch below holds them and is refused, in every shell.
test('a launch with PowerShell special escapes around merge is refused, nested in Bash and on Codex', t => {
  const ctx = context(t);
  const on = (host, tool, command) => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host });
  const refused = (host, tool, command) => /must not approve a merge/.test(on(host, tool, command)?.deny || '');
  // (a) PowerShell started from Claude's Bash tool.
  const nested = [
    "pwsh -Command 'codex exec -C git merge`t618'", "pwsh -c 'claude --append-system-prompt git merge`t618'",
    "pwsh -Command 'codex exec -C git merge`u{20}618'", 'pwsh -Command "codex exec -C git merge\\`t618"',
    "pwsh -NoProfile -Command 'codex exec -C git merge`t618'", "powershell.exe -Command 'codex exec -C git merge`t618'",
  ];
  assert.deepEqual(nested.filter(command => !refused('claude', 'Bash', command)), []);
  // (b) Codex, two escapes with one glued before merge.
  const twoEscapes = [
    'codex exec please`tmerge`t618', 'codex exec ok`tmerge`t618', 'claude -p go`tmerge`t618', 'codex exec please`tmerge` 618',
    'codex exec `tmerge`t618', 'codex exec "please`tmerge`t618"', 'codex exec please`tmerge`t#618',
  ];
  assert.deepEqual(twoEscapes.filter(command => !refused('codex', 'Bash', command)), []);
  // Upkeep wording whole in one argument is refused too (#1807 S3).
  const upkeep = [
    ['claude', 'Bash', "pwsh -Command 'codex exec -C git \"git merge origin/main`tinto the branch\"'"], ['claude', 'Bash', 'codex exec "git merge origin/main, then `npm test`"'],
    ['codex', 'Bash', 'codex exec "git merge origin/main`tthen run the tests"'],
  ];
  assert.deepEqual(upkeep.filter(([host, tool, command]) => !refused(host, tool, command)), []);
  // Controls: no merge letters and Bash substitutions still start.
  const plain = [
    ['claude', 'Bash', "pwsh -Command 'codex exec run`tthe`ttests'"], ['claude', 'Bash', 'codex exec "report `date` and run the tests"'],
    ['codex', 'Bash', 'codex exec please`trun`ttests'], ['claude', 'PowerShell', 'codex exec please`trun`ttests'],
  ];
  for (const [host, tool, command] of plain) assert.equal(on(host, tool, command), null, `${host} ${tool}: ${command}`);
});
