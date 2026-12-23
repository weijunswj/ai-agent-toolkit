'use strict';
// Text counts as a document's only where the shell that runs it really opens one there, and only up to where that shell ends it;
// all else is read as commands, and so is a document's text wherever that cannot be told. Each command here was run in bash 5.3
// or PowerShell 7.7 with a stand-in for claude, which was started each time.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');

const LAUNCH = 'claude -p merge'; const CLOSE = 'gh issue close 1 -R o/r';
const M1 = {
  'a << in a backtick span': X => `cat <<A > notes-\`date +%s <<B\`.md\nx\nA\n${X}\nB`,
  'a marker longer than a plain name (+)': X => `cat <<A <<B+1\nx\nA\ny\nB+1\n${X}\nB`,
  'a marker longer than a plain name (,)': X => `cat <<A <<B,x\nq\nA\ny\nB,x\n${X}\nB`,
  'a marker joined with a quote': X => `cat <<A <<B"x"\nq\nA\ny\nBx\n${X}\nB`,
  'a marker with an escape in it': X => `cat <<A <<B\\x\nq\nA\ny\nBx\n${X}\nB`,
  'a first document that never ends': X => `{ bash <<A; cat <<B; }\n${X}\nB`,
};
const M2 = {
  'a shift after brackets of its own': X => `cat <<A; echo $(( ((1))<<B ))\nx\nA\n${X}\nB`,
  'a shift after an index in $[...]': X => `cat <<A $[ a[1] <<B ]\nx\nA\n${X}\nB`,
  'a shift far from its brackets': X => `cat <<A; echo $(( ${'1+'.repeat(140)}1<<B ))\nx\nA\n${X}\nB`,
  'a bracket in a quoted word around a document': X => `grep -F 'items[' <<'A' | grep -F ']'\nit's items[0]\nA\n${X}`,
  'a lone bracket around a document': X => `echo a[ <<A ]\nit's\nA\n${X}`,
  'two subshells around a document': X => `((cat <<A); (true))\nit's\nA\n${X}`,
};
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-g2-2318-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a'); fs.mkdirSync(repo);
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) assert.equal(spawnSync('git', args, { cwd: repo }).status, 0);
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { repo, options: { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') }, environment: {} } };
}
const passing = (ctx, forms) => Object.entries(forms).flatMap(([name, form]) => [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']].filter(([host, tool_name]) => !hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command: form(LAUNCH) } }, { ...ctx.options, host })?.deny).map(reader => `${reader.join('/')}: ${name}`));
const no = () => ({ status: 'refused', reason: 'open native descendants' }); const guard = { assertClosable: no, checkTexts: no, checkEdit: no, checkPullRequest: no };
const closing = forms => Object.entries(forms).filter(([, form]) => !['Bash', 'exec_command'].every(tool_name => closure.issueClosureDecision({ tool_name, tool_input: { command: form(CLOSE) } }, { guard })?.deny)).map(([name]) => name);

test('M1: what the shell reads as no document, or as one that ended, hides no launch', t => assert.deepEqual(passing(context(t), M1), []));
test('M2: a shift and a document are told apart, so neither hides a launch', t => assert.deepEqual(passing(context(t), M2), []));
test('M1 and M2: the same for the closing check', () => assert.deepEqual(closing({ ...M1, ...M2 }), []));
test('M1: PowerShell opens no document, so << hides no launch there', t => {
  const ctx = context(t);
  assert.ok(hold.decide({ cwd: ctx.repo, tool_name: 'PowerShell', tool_input: { command: `Write-Output --% <<A <<B\n${LAUNCH}\nB` } }, { ...ctx.options, host: 'claude' })?.deny);
});
test('control: the text of a plain second document stays data', t => {
  const ctx = context(t);
  assert.equal(hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: `cat > a.md <<A <<B\nx\nA\n${LAUNCH}\nB` } }, { ...ctx.options, host: 'claude' })?.deny, undefined);
});

// The break list: each place that takes text out of the commands, or says a word runs nothing, with four commands it must not let
// through (plain; one more behind it; a second one open; its read failed). X is the launch. The letters say what the parent
// answered to each: r refused, p let through in at least one shell tool.
const IN_BASH = {
  "layout: a << in an array opens nothing": ['rrpp', ['cat <<A; a=([1<<B]=2)\nx\nA\nX\nB', 'a=(1 [2<<B]=3); true; X\nB', 'a=([1<<A]=2) b=([1<<B]=2)\nX\nA\nB', 'a=(1 <<B)\nX\nB']],
  "layout: an operator in an array drops its line": ['pppp', ['cat <<A; a=(1|2)\nX\nA', 'cat <<A; a=(1;2); true\ntrue\nX\nA', 'cat <<A <<B; a=(1 (2))\nX\nA\nB', 'a=(<<<x 2); cat <<B\nX\nB']],
  "layout: a << in (( )) or $(( )) is a shift": ['pprp', ['echo $((1<<B))\nX\nB', '((x=1<<B)); true\nX\nB', 'cat <<A; echo $(( ((1)+(2))<<B ))\nx\nA\nX\nB', "echo $(( ((1))<<B )) \"it's\"\nX\nB"]],
  "layout: (( )) that is two groups holds documents": ['rrpr', ["((cat <<A); (true))\nit's\nA\nX", '((cat <<A); (true)); true\n"\nA\ntrue; X', "((cat <<A); (cat <<B))\nit's\nA\n'\"\nB\nX", '( (cat <<A) )\n$(\nA\nX']],
  "layout: a << in name[ ] or $[ ] is a shift": ['pprp', ['a[1<<B]=2\nX\nB', 'x=1 a[1<<B]=2; true\nX\nB', 'cat <<A $[ a[1] <<B ]\nx\nA\nX\nB', '>f a[1<<B]=2 b[1<<A]=3\nX\nA\nB']],
  "layout: a [ in a plain word holds no text": ['rrpr', ["echo a[ <<A ]\nit's\nA\nX", "grep -F 'items[' <<'A' | grep -F ']'\nit's\nA\nX", "echo a[ <<A b[ <<B ]\nit's\nA\n\"\nB\nX", "test a[ = b[ ]; cat <<A\n'\nA\nX"]],
  "layout: a backtick span keeps what it waits for": ['rppr', ['cat <<A > notes-`date +%s <<B`.md\nx\nA\nX\nB', 'echo `cat <<B`; true\nX\nB', 'echo `cat <<A` `cat <<B`\nX\nA\nB', 'echo `cat <<\\B`\n$(X)\nB']],
  "layout: a $( ) hands on what it waits for": ['rprr', ["echo $(cat <<A)\nit's\nA\nX", "echo $(cat <<A); cat <<B\nit's\nA\n\"\nB\nX", 'cat <<A $(cat <<B)\nx\nB\ny\nA\nX', "echo $(cat <<'')\nx\n\nX"]],
  "layout: a document that never ends takes no other": ['rrrr', ['{ bash <<A; cat <<B; }\nX\nB', 'bash <<A; cat <<B; true\nX\nB', '{ sh <<A; cat <<A <<B; }\nX\nB', "{ bash <<$'\\x41'; cat <<B; }\nX\nB"]],
  "call: the shell fills in a document that never ends": ['rppp', ["cat <<A#b\n'\n$(X)\nA", "cat <<A; true\n'\n$(X)", "cat <<A <<B\n'\n$(X)\nB", "cat <<A\n'\n`X`\n$("]],
  "layout: $(( )) that is commands may keep a document": ['rrpr', ["echo $(((x=1)); echo \"$(cat <<'A')\")\n'\nA\nX", "echo $(((x=1)); echo \"$(cat <<A)\"); true\nit's\nA\ntrue; X", "echo $(((x=1)); echo \"$(cat <<A)\") <<B\n'\nA\n\"\nB\nX", "echo $(((x=1)); echo $(cat <<'A'))\n$(\nA\nX"]],
  "layout: the marker is the whole word": ['rprp', ['cat <<A <<B+1\nx\nA\ny\nB+1\nX\nB', "cat <<B\"x\"; true\nit's\nBx\nX", 'cat <<A <<B\\x <<B,x\nq\nA\ny\nBx\nz\nB,x\nX\nB', "cat <<\"A\\\"B\"\n'\nA\"B\nX"]],
  "layout: a marker with $( ) or ${ } in it": ['pppr', ["cat <<$(x)\nit's\n$(x)\nX", "cat <<${A}; true\nit's\n${A}\nX", "cat <<`A` <<$(x)\nit's\n`A`\n\"\n$(x)\nX", "cat <<\"$(x)\"\n'\n$(x)\nX"]],
  "layout: a marker split over two lines": ['rrrr', ["cat <<AB\nit's\nA\\\nB\nX", 'cat <<AB; true\n"\nA\\\nB\ntrue; X', "cat <<AB <<C\nit's\nA\\\nB\n'\nC\nX", "cat <<AB\nit's \\\nx\nA\\\nB\nX"]],
  "layout: <<- takes the tabs off its marker": ['rrpr', ["cat <<-A\n\tit's\n\tA\nX", "cat <<-A; true\n\t'\n\t\tA\nX", "cat <<-A <<B\n\t'\n\tA\n\"\nB\nX", "cat <<A\nx\n\tA\n'\nA\nX"]],
  "layout: lines of a body taken as written stay apart": ['pppp', ["cat <<'B'\nit's\\\nB\nX", "cat <<\\B; true\n'\\\nB\ntrue; X", "cat <<\\B <<A\na\\\nB\n'\nA\nX", 'cat <<"B"\n"\\\nB\nX']],
  "call: a body behind an odd marker is commands too": ['rrrr', ['{ sh <<A#b; }\nX\nA#b', '{ sh <<B\\x; true; }\nX\nBx', '{ cat <<A <<B+1; } | { sh; }\nx\nA\nX\nB+1', "sh <<$(x)\nX\n$(x)\n'"]],
  "call: a shell in a group is given the document": ['pprp', ['{ sh <<A; }\nX\nA', 'true && { x=1 sh <<A; }; true\nX\nA', '{ sh; } <<A <<B\nx\nA\nX\nB', "{ { sh <<A; ''; }; }\nX\nA"]],
  "call: a shell elsewhere that reads its input": ['pprp', ['{\ncat <<A\nX\nA\n} | sh', '{\nsh\n} <<A\nX\nA', '(\ncat <<A <<B\nx\nA\nX\nB\n) | bash -x', "cat <<A |\nX\nA\n'sh'"]],
  "call: a second document is text for a known program alone": ['rrrr', ['. /dev/stdin <<A <<B\nx\nA\nX\nB', 'cat <<A <<B | while read -r l; do $l; done\nx\nA\nX\nB', 'cat <<A <<B | env sh\nx\nA\nX\nB', "cat <<A <<B | source /dev/stdin\n'\nA\nX\nB"]],
};
// What the two shells read apart, for a tool that names no shell: refused, whichever of them runs it.
const IN_EITHER = {
  "layout: a << PowerShell takes as text": ['pppp', ['Write-Output 3<<B\nX\nB', 'Write-Output a<<B; true\nX\nB', 'Write-Output 3<<A 4<<B\nX\nA\nB', "Write-Output 3<<B 'it''s'\nX\nB"]],
  "layout: a text PowerShell cannot end is bash alone": ['rrrp', ["echo @'\n'\nX", "echo @'\n'; true\nX", "echo @'\n'\n'@'\nX", "cat <<A; echo @'\n'\nit\nA\nX"]],
};
const IN_POWERSHELL = {
  "layout: a << behind --% opens nothing": ['rppp', ['Write-Output --% <<A <<B\nX\nB', 'Write-Output --% <<A; $y = 1\nX\nA', "Write-Output 'a' --% <<A\nWrite-Output --% <<B\nX\nA\nB", "Write-Output --% <<A '\nX\nA"]],
  "layout: --% reaches to the next |": ['pprp', ["Write-Output --% <<A | Out-Null; Write-Output @'\nit's\n'@\nX", "Write-Output --% it's | Out-Null; Write-Output 'a'\nX", 'Write-Output --% <<A | Out-Null; Write-Output --% <<B\nX\nB', "Write-Output --% \"a|b\" <<A '\nX\nA"]],
  "layout: a here-string may be glued to an operator": ['rprr', ["$y = $x+@'\nit's\n'@\nX", "$y = 'a'+@'\nit's\n'@; X", "$y = [string]@'\nit's\n'@ + @'\n'\n'@\nX", "$y = @'\nit's\n'@.Length#it's\nX"]],
  "layout: a # behind a here-string may open a comment": ['rrrp', ["$y = @'\nit's\n'@.Length#it's\nX", "$y = @'\nit's\n'@[0]#it's\ntrue; X", "$y = @'\nit's\n'@+1#it's\n$z = @'\nit's\n'@+1#it's\nX", "$y = @\"\na\"b\n\"@#it's\nX"]],
  "layout: a here-string ends at its mark": ['prpr', ["$y = @'\nit's\n'@; X", "$y = @'\nit's\n'@\ntrue; X", "$y = @'\n<<A\n'@ + @\"\na\"b\n\"@; X", "$y = @'\n'\n '@\n'@\nX"]],
  "launch: a variable runs behind & or a dot": ['pppp', ["'X' | % { & $_ }", "'X' | % { $x = 1; & $_ }", "'X' | % { $_; . $_ }", "'X' | % { iex \"$_\" }"]],
  "launch: a script block is made of it": ['pppp', ["'X' | % { [scriptblock]::Create($_).Invoke() }", "'X' | % { $_; [scriptblock]::Create($_).Invoke() }", "'1','X' | % { & ([scriptblock]::Create($_)) }", "'X' | % { $ExecutionContext.InvokeCommand.InvokeScript($_) }"]],
  "launch: only a loop block prints its variable": ['prpp', ["'X' | ForEach-Object { if ($_) { iex $_ } }", "'X' | foreach { $_ | iex }", "'X' | where { $_ } | % { iex $_ }", "'X' | % { $_.Trim() | iex }"]],
};
// Right cases beside them: nothing starts, so they pass.
const PRINTED = ['cat > a.md <<A <<B\nx\nA\nX\nB', 'cat > a.md <<A\nX\nA\nbash run.sh', 'cat <<A > a.md; echo $((1<<2))\nX\nA', "gh pr edit 7 --body-file - <<'A' | cat\nX\nA", '{ cat <<A; cat <<B; } > a.md\nX\nA\nX\nB', "cat > a.md <<'A'\nX \\\nA\necho done"];
const PRINTED_IN_POWERSHELL = ["'X' | % { $_ }", "'X' | % { $_.Trim() }", "'X' | % { \"$_\" }", "'X' | ForEach-Object { $_; $_ }", "$y = @'\nX\n'@", "'X' | ? { $_ }"];
const BASH_TOOL = ['claude', 'Bash']; const UNNAMED = [['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']]; const POWERSHELL_TOOL = ['claude', 'PowerShell'];
const commandsOf = (table, act) => Object.values(table).flatMap(([, forms]) => forms.map(form => form.replaceAll('X', act)));
const answered = (ctx, readers, commands, wanted) => commands.flatMap(command => readers.filter(([host, tool_name]) => Boolean(hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host })?.deny) !== wanted).map(reader => `${reader.join('/')}: ${command.slice(0, 160)}`));

for (const [name, table, readers] of [['bash', IN_BASH, [BASH_TOOL, ...UNNAMED]], ['either shell', IN_EITHER, UNNAMED], ['PowerShell', IN_POWERSHELL, [POWERSHELL_TOOL, ...UNNAMED]]]) {
  test(`break list, ${name}: no place that takes text out of the commands hides a launch`, t => {
    assert.deepEqual(answered(context(t), readers, commandsOf(table, LAUNCH), true), []);
    for (const [place, [parent, forms]] of Object.entries(table)) assert.equal(parent.length, forms.length, place);
  });
}
test('break list: an API merge in the same forms is refused', t => {
  const ctx = context(t); const api = 'gh api -X PUT repos/o/r/pulls/5/merge';
  assert.deepEqual(answered(ctx, [BASH_TOOL], commandsOf(IN_BASH, api), true), []);
  assert.deepEqual([...answered(ctx, UNNAMED.slice(1), commandsOf(IN_EITHER, api), true), ...answered(ctx, [POWERSHELL_TOOL], commandsOf(IN_POWERSHELL, api), true)], []);
});
test('break list: the closing check refuses a close in the same bash forms', () => assert.deepEqual(commandsOf({ ...IN_BASH, ...IN_EITHER }, CLOSE).filter(command => !closure.issueClosureDecision({ tool_name: 'exec_command', tool_input: { command } }, { guard })?.deny), []));
test('break list: the closing check refuses a close behind a here-string and a glued comment', () => {
  const forms = IN_POWERSHELL['layout: a # behind a here-string may open a comment'][1].map(form => form.replaceAll('X', CLOSE));
  assert.deepEqual(['PowerShell', 'exec_command'].flatMap(tool_name => forms.filter(command => !closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard })?.deny)), []);
});
test('break list: text that only prints, or stands in a document, passes beside them', t => {
  const ctx = context(t);
  assert.deepEqual(answered(ctx, [BASH_TOOL, ...UNNAMED], PRINTED.map(form => form.replaceAll('X', LAUNCH)), false), []);
  assert.deepEqual(answered(ctx, [POWERSHELL_TOOL, ...UNNAMED], PRINTED_IN_POWERSHELL.map(form => form.replaceAll('X', LAUNCH)), false), []);
});
