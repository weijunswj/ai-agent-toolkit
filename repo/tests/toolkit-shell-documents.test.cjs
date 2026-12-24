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
const { attributionRefusal } = require('../scripts/toolkit-attribution-guard.cjs');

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
  // As in a clone: the remote's default branch is known.
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin'); fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`); fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { repo, options: { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') }, environment: {} } };
}
const passing = (ctx, forms) => Object.entries(forms).flatMap(([name, form]) => [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']].filter(([host, tool_name]) => !hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command: form(LAUNCH) } }, { ...ctx.options, host })?.deny).map(reader => `${reader.join('/')}: ${name}`));
const no = () => ({ status: 'refused', reason: 'open native descendants' }); const guard = { assertClosable: no, checkTexts: no, checkEdit: no, checkPullRequest: no };
const closing = forms => Object.entries(forms).filter(([, form]) => !['Bash', 'exec_command'].every(tool_name => closure.issueClosureDecision({ tool_name, tool_input: { command: form(CLOSE) } }, { guard })?.deny)).map(([name]) => name);

test('M1: what the shell reads as no document, or as one that ended, hides no launch', t => assert.deepEqual(passing(context(t), M1), []));
test('M2: a shift and a document are told apart, so neither hides a launch', t => assert.deepEqual(passing(context(t), M2), []));
test('break list: a script read once hides no later one', t => assert.deepEqual(passing(context(t), Object.fromEntries(["echo 'q' | sh; echo 'q' | sh; echo 'X' | sh", "true; echo 'q' | sh; echo 'X' | bash; true", "echo 'q' | sh <<A; echo 'X' | sh\nq\nA", "echo 'q' | sh; echo 'X' | sh # it's"].map(form => [form, X => form.replaceAll('X', X)]))), []));
test('M1 and M2: the same for the closing check', () => assert.deepEqual(closing({ ...M1, ...M2 }), []));
test('M1: PowerShell opens no document, so << hides no launch there', t => {
  const ctx = context(t);
  assert.ok(hold.decide({ cwd: ctx.repo, tool_name: 'PowerShell', tool_input: { command: `Write-Output --% <<A <<B\n${LAUNCH}\nB` } }, { ...ctx.options, host: 'claude' })?.deny);
});
test('control: the text of a plain first document stays data, and a second one on its line counts as commands', t => {
  const ctx = context(t); const deny = command => hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny;
  assert.equal(deny(`cat > a.md <<A <<B\n${LAUNCH}\nA\nx\nB`), undefined);
  assert.ok(deny(`cat > a.md <<A <<B\nx\nA\n${LAUNCH}\nB`));
});

// The break list of #1807 rows 135 and 136: a document or a here-string that a shell is given counts as commands, wherever its place
// stands. As below, X is the launch, and the letters are the parent's answers.
const GIVEN_IN_BASH = {
  "call: a redirection and its file are no word of a program": ['prpp', ['3<<A sh <<B\nq\nA\nX\nB', '>f 3<<A sh <<B; true\nq\nA\nX\nB', 'cat <<A; 2> f 3<<B sh <<C\nq\nA\nr\nB\nX\nC', "3<<A 2> f sh <<B\nit's\nA\nX\nB"]],
  "call: a document's place and its number are no word of a program": ['rrrp', ['sh 3<<A <<B\nq\nA\nX\nB', 'true; bash 5<<A 6<<B <<C; true\nq\nA\nr\nB\nX\nC', 'cat 3<<A <<B | sh 4<<C\nq\nA\nX\nB\nr\nC', "5<<A bash <<B -x\nit's\nA\nX\nB"]],
  "call: a word in front of a program is none itself": ['rprr', ['! sh <<A\nX\nA', 'if true; then 3<<A sh <<B; fi\nq\nA\nX\nB', 'while ! sh <<A; do cat <<B; done\nX\nA\nq\nB', "time -p sh <<A <<B\nit's\nA\nX\nB"]],
  "call: a program is read behind the ones that start it": ['pprr', ['cat <<A <<B | xargs env\nq\nA\nX\nB', 'cat <<A | stdbuf -o L sh; true\nX\nA', 'nohup sh <<A 3<<B\nX\nA\nq\nB', "timeout 9 env x=1 sh <<A <<B\nit's\nA\nX\nB"]],
  "call: a first document with no shell on its line is text": ['rrrr', ['cat <<A | (true; sh)\nX\nA', 'y=1; cat <<A | tee >(sh); true\nX\nA', 'cat <<A | cat | { cat <<B; sh; }\nX\nA\nq\nB', "y='a b'; cat <<A | \"sh\"\nit''s; X\nA"]],
  "call: a shell that has a script reads no input": ['rprp', ['{\ncat <<A\nX\nA\n} | sh -s', '{\ncat <<A\nX\nA\n} | bash -o posix; true', '{\ncat <<A\nX\nA\ncat <<B\nq\nB\n} | bash -x', "{\ncat <<A\nX # it's\nA\n} | . /dev/stdin"]],
  "call: a second document on a line is commands, whatever is there": ['pppp', ['cat > r.sh <<A <<B\nq\nA\nX\nB\nsh r.sh', 'read -r l <<A <<B; true\nq\nA\nX\nB\n$l', 'cat <<A <<B | `echo sh`\nq\nA\nX\nB', "read -r l <<A <<B\nit's\nA\nX\nB\n$l"]],
  "call: lines that a |, && or || carries on are one": ['rrrrpp', ['cat <<A |\nX\nA\nsh', 'cat <<A | # note\nX\nA\n\nsh; true', 'cat 3<<B <<A |\nq\nB\nX\nA\nsh', "true &&\nsh <<A # it's\nX\nA", 'cat <<A |\nX\nA\nbash -c sh', "y=\"$(cat <<A |\nX # it's\nA\nbash -c sh)\""]],
  "call: what stands in $( ), a span or a block is read where it stands": ['pppp', ['x="$(sh <<A <<B\nq\nA\nX\nB\n)"', "x=\"`bash <<'E'\nX\nE\n`\"; true", 'echo "$(cat <<A)" "$(sh <<B)"\nq\nA\nX\nB', "x=\"it's $(sh <<A)\"\nX\nA"]],
  "call: a $( ) too deep to look in counts as a shell": ['rrrrrr', ['$(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(sh <<A))))))))))\nX\nA', 'true; $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(sh <<A)))))))))); true\nX\nA', 'echo $(cat <<A); $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(sh <<B))))))))))\nq\nA\nX\nB', 'echo "$(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(sh <<A))))))))))"\nX\nA', 'cat <<A | echo "$(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(bash -c sh))))))))))"\nX\nA', 'true; cat <<A | (echo "$(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(echo $(bash -c sh))))))))))"); true\nX\nA']],
  "call: a document whose place is not seen is commands": ['rprr', ["y=${x%% #*}; bash <<'E'\nX\nE", "echo `echo a #b`; bash <<'E'; true\nX\nE", 'y=${x%% #*}; cat <<A; sh <<B\nq\nA\nX\nB', "y=${x%%\"'\"*}; bash <<E\nX\nE"]],
  "call: a place is named by a number the text does not name": ['rrrrpp', ['echo __heredoc_0__; sh <<A\nX\nA', 'echo __heredoc_0__ __heredoc_1__; true; sh <<A <<B\nq\nA\nX\nB', 'cat <<A; sh <<B\n__heredoc_1__\nA\nX\nB', "echo '__heredoc_0__ __heredoc_999999999999__' | sh <<A\nX\nA", 'echo __heredoc_0__\nx="$(bash -c sh <<A\nX\nA\n)"', 'echo __heredoc_0__\necho __heredoc_1__\ncat <<A\nq\nA\nx="$(bash -c sh <<B\nX\nB\n)"']],
  "layout: a line continuation is no part of a marker": ['rrrr', ["cat <<A\\\nB\nit's\nAB\nX", "cat <<\\\nA; true\nit's\nA\nX", "cat <<A\\\nB <<C\nit's\nAB\n\"\nC\nX", "cat <<A\\\n\nit's\nA\nX"]],
  "hold: bash's joined text is read behind a line that ends in a backtick": ['rrpp', ['cat <<A\\\nB\n`\nAB\nX', 'cat <<A\\\nB; true\n`\nAB\ntrue; X', "cat <<A\\\nB <<C\n`\nAB\n'\nC\nX", "cat <<A\\\nB\nit's`\nAB\nX"]],
  "call: a backtick span is read without the escapes bash takes off it": ['rprp', ["x=`echo \\`sh <<A\nX\nA\n\\``", "y=\"$(x=`echo \\`sh <<A\nX\nA\n\\``\n)\"; true", "x=`cat \\`cat <<A; sh <<B\nq\nA\nX\nB\n\\` | cat`", "x=`echo \\`echo \\\\\\`sh <<A\nX # it's\nA\n\\\\\\`\\``"]],
  "call: in double quotes a span loses the escapes of its quotes too": ['pppp', ["x=\"`cat <<A | \\\"sh\\\"\nX\nA\n`\"", "true; x=\"`cat <<A | \\\"bash\\\" -c sh\nX\nA\n`\"", "x=\"`cat <<A; cat <<B | \\\"sh\\\"\nq\nA\nX\nB\n`\"", "x=\"`{ cat <<A; echo \\\"a\\\"; } | \\\"sh\\\"\nX # it's\nA\n`\""]],
  "call: <# opens no comment in bash": ['rppr', ["{ cat <<A; ((1 <#2)); } | sh; true '#>'\nX\nA", "x=\"$((cat <<A; ((1 <#2))) | sh; true '#>'\nX\nA\n)\"; true", "x=\"$({ cat <<A; cat <<B; ((1 <#2)); } | sh; true '#>'\nX\nA\nq\nB\n)\"", "{\ncat <<A\nX # it's\nA\n((1 <#2))\n} | sh\ntrue '#>'"]],
  "call: a # that bash's own comments left is text": ['rppp', ['{ cat <<A; echo }#; } | sh\nX\nA', 'x="$({ cat <<A; echo ${y}#; } | sh\nX\nA\n)"; true', '{ cat <<A; cat <<B; echo $(echo a)#; } | sh\nX\nA\nq\nB', "x=\"$({ cat <<A; echo `echo a`#; } | sh\nX # it's\nA\n)\""]],
  "call: $'...' is one quote with escapes in it": ['pppp', ["{ cat <<A; echo $'a\\'b'; } | sh\nX\nA", "true; { cat <<A; x=$(echo $'a\\')'); } | sh; true\nX\nA", "{ cat <<A; cat <<B; x=$(echo $'\\')'); } | sh\nX\nA\nq\nB", "{\ncat <<A\nX # it's\nA\necho $'a\\'b'; } | sh"]],
  "call: a backtick escapes nothing in bash": ['rppp', ['{\ncat <<A\nX\nA\nx="$(echo `echo a`)"\n} | sh; y=")"', 'x="$({ cat <<A; x="$(echo `echo a`)"; } | sh; y=")"\nX\nA\n)"; true', "x=\"$({ cat <<B; cat <<A; echo `echo \\`a`; } | sh\nq\nB\nX\nA\n)\"", "x=\"$( { cat <<A; echo `echo \\`a`; } | sh\nX # it's\nA\n)\""]],
  "call: >| is one redirection": ['pprp', ['>|f sh <<A\nX\nA', 'true; 2>| f bash <<A; true\nX\nA', 'cat <<A; >|f sh <<B\nq\nA\nX\nB', ">|\"f g\" env sh <<A\nX # it's\nA"]],
  "call: of two on a line only the one whose text comes first is text": ['rrrr', ['s=sh; $s <<A && x=$(cat <<B\nq\nB\n)\nX\nA', 's=sh; $s <<A; echo "$(cat <<B\nq\nB\n)"; true\nX\nA', 's=sh; $s <<A && x=$(cat <<B\nq\nB\n) && cat <<C\nX\nA\nr\nC', "s=sh; $s <<A && x=`cat <<B\nit's\nB\n`\nX\nA"]],
  "call: a number before a << is the document's own only when it is glued to it": ['pprp', ['timeout 5 <<A sh\nX\nA', 'true; timeout -k 5 9 <<A bash; true\nX\nA', 'cat <<A; nice -n 5 <<B sh\nq\nA\nX\nB', "timeout -s 9 5 <<'A' sh\nX # it's\nA"]],
  "call: a quoted number before a << is none of its own": ['pprr', ["timeout '5'<<A sh\nX\nA", 'true; timeout "5"<<A bash -s; true\nX\nA', "cat <<A; timeout '5'<<B sh\nq\nA\nX\nB", "timeout \\5<<A sh\nX # it's\nA"]],
  "call: a quoted < or > is an option's value, no redirection": ['pprp', ["xargs -I '<c>' sh -c '<c>' <<A\nX\nA", "true; exec -a '<x>' bash <<A; true\nX\nA", "cat <<A; env -u '<' sh <<B\nq\nA\nX\nB", "cat <<A | xargs -d '>' sh -c 'eval \"$0\"'\nX # it's\nA"]],
  "call: beside a value like that, a redirection is still none of the program": ['prrr', ["xargs -I '<c>' >f sh -c '<c>' <<A\nX\nA", 'true; timeout 5 2>f <<A sh; true\nX\nA', "cat <<A; 2>&1 env -u '>' >f sh <<B\nq\nA\nX\nB", "timeout 5 > f <<A bash\nX # it's\nA"]],
  "call: a < in a name env sets leaves the shell behind it": ['rrrr', ["env '>a=1' sh <<A\nX\nA", "true; env '<a=1' bash <<A; true\nX\nA", "cat <<A; env x=1 '>=1' sh <<B\nq\nA\nX\nB", "env '>a=1' sh <<A\nX # it's\nA"]],
  "call: $'...' opens behind an escaped $, and behind two": ['pppp', ["{ cat <<A; echo \\$$'a\\'b'; } | sh\nX\nA", "true; { cat <<A; echo $$$'a\\'b'; } | sh; true\nX\nA", "{ cat <<A; cat <<B; echo \\\\\\$$'a\\'b'; } | sh\nX\nA\nq\nB", "{\ncat <<A\nX # it's\nA\necho \\$$'a\\'b'; } | sh"]],
  "call: $$ before a quote opens no $'...'": ['rrrr', ["{ cat <<A; echo $$'a\\'; } | sh\nX\nA", "true; { cat <<A; echo \\\\$$'a\\'; } | sh; true\nX\nA", "{ cat <<A; cat <<B; echo $$$$'a\\'; } | sh\nX\nA\nq\nB", "{\ncat <<A\nX # it's\nA\necho $$'a\\'; } | sh"]],
  "call: a span in a quoted span is read as the shell takes it": ['pppp', ["echo \"`echo \"\\`sh <<A\nX\nA\n\\`\"`\"", "true; x=\"`echo \"\\`bash -s <<A\nX\nA\n\\`\"`\"; true", "echo \"`echo \"\\`cat <<A; sh <<B\nq\nA\nX\nB\n\\`\"`\"", "echo \"`echo \"\\`sh <<A\nX # it's\nA\n\\`\"`\""]],
  "call: a shell that the text as written shows counts": ['rrrr', ["$(read<<'A' |& \"`\\`cat > \\\\\\\\\" f\n\\` sh\n\tX\nsh\n`\"\nX\nA\n)", "true; $(read<<'A' |& \"`\\`cat > \\\\\\\\\" f\n\\` sh\n\tX\nsh\n`\"\nX\nA\n); true", "$(cat <<B; read<<'A' |& \"`\\`cat > \\\\\\\\\" f\n\\` sh\n\tX\nsh\n`\"\nq\nB\nX\nA\n)", "$(read<<'A' |& \"`\\`cat > \\\\\\\\\" f\n\\` sh\n\tX\nsh\n`\"\nX # it's\nA\n)"]],
};
const GIVEN_IN_POWERSHELL = {
  "call: a here-string with nothing on its line to run it is text": ['rrrr', ["$a = 'a'#it's\niex @'\nX\n'@", "$a = 'a'#it's\n$b = 1; iex @'\nX\n'@; $c = 2", "$b = @'\nq\n'@; iex @'\nX\n'@", '$a = 1#"\niex @"\nX\n"@']],
  "call: what makes a script of a text counts as a shell": ['pppp', ["& ([scriptblock]::Create(@'\nX\n'@))", "$s = [scriptblock]::Create(@'\nX\n'@); & $s", "$a = @'\nq\n'@; $ExecutionContext.InvokeCommand.InvokeScript(@'\nX\n'@)", "$a = 'a'#it's\n. ([ScriptBlock]::Create(@'\nX\n'@))"]],
  "call: a comment is read glued and apart": ['rrrr', ["$y = $x#it's\niex @'\nX\n'@", "$y = $x#it's\n$z = 1; iex @'\nX\n'@; $z", "$y = 'a'#it's\n$z = @'\nq\n'@\niex @'\nX\n'@", "$y = 1#`\niex @'\nX\n'@"]],
};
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
  "call: a second document given to a program that runs it": ['rrrr', ['. /dev/stdin <<A <<B\nx\nA\nX\nB', 'cat <<A <<B | while read -r l; do $l; done\nx\nA\nX\nB', 'cat <<A <<B | env sh\nx\nA\nX\nB', "cat <<A <<B | source /dev/stdin\n'\nA\nX\nB"]],
};
// What the two shells read apart, for a tool that names no shell: refused, whichever of them runs it.
const IN_EITHER = {
  "layout: a << PowerShell takes as text": ['pppp', ['Write-Output 3<<B\nX\nB', 'Write-Output a<<B; true\nX\nB', 'Write-Output 3<<A 4<<B\nX\nA\nB', "Write-Output 3<<B 'it''s'\nX\nB"]],
  "layout: behind a quote bash never ends, PowerShell still decides": ['rrrr', ["$p = \"C:\\a\\\"\niex @'\nX\n'@", "$p = \"C:\\a\\\"\n$b = @'\nq\n'@\nX", "$p = \"5`\" wide\"\n$b = @'\nq\n'@; iex @'\nX\n'@", "$p = \"C:\\a\\\"\n$y = 'a'#it's\n& ([scriptblock]::Create(@'\nX\n'@))"]],
  "layout: only a quote bash is sure to come to, and to wait in, hides the here-string from it": ['rrrr', ["$p = \"C:\\a\\\"\n$b = @'\n$(if (x))\nX\n'@", "read x; if (1) { \"C:\\a\\\" }\n<#\nit's\n#>\n$b = @'\nX\n'@", "read x\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@\n$c = @'\nq\n'@", "$p = \"C:\\a!b\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"]],
  "waits: a line that starts with ^ is one a typed bash may drop": ['rrrr', ["$a = \"one\n^two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@\nSet-Content $p $b", "$a = \"one\n^two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$c = @'\nq\n'@\n$b = @'\nX\n'@", "$a = 'one\n^two'\n$d = 'a\"b'\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "$a = \"one\r\n^two\"\r\n$d = \"it's\"\r\n$p = \"C:\\a\\\"\r\n$b = @'\r\nX\r\n'@"]],
  "waits: the same behind the quote": ['rrrr', ["$p = \"C:\\a\\\"\n^x\n<#\nit's\n#>\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$c = @'\n^x\n'@\n<#\nit's\n#>\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$b = @'\n^x\nX\n'@", "$p = \"C:\\a\\\"\n# go!now\n<#\nit's\n#>\n$b = @'\nX\n'@"]],
  "waits: a ! that names an earlier command": ['rrrr', ["$a = \"one\nb!two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "$a = \"one\n^a^b!c\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$c = 'a $(if x)'\n<#\nit's\n#>\n$b = @'\nX\n'@", "$x = 1; ; $p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"]],
  "waits: a copy with its lines joined shows no more than the text as given": ['rrrr', ["$a = \"one ^\n^two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "$a = \"one `\n^two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "Set-Location C:\\\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@", "$a = \"one\r^two\"\n$d = \"it's\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@"]],
  "waits: what a typed bash does at a key, a keyword or a program that reads on": ['rrrr', ["$p = \"C:\\a\\\"\nls\t\n<#\nit's\n#>\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\u0015\n<#\nit's\n#>\n$b = @'\nX\n'@", "then \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@", "$PAGER = 1\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"]],
  "layout: a here-string that itself ends that quote for bash": ['rrrr', ["$p = \"C:\\a\\\"\n$b = @\"\nX, it's\n\"@", "$p = \"C:\\a\\\"\n$b = @\"\nX, it's\n\"@\ngh pr edit 7 --body $b", "$p = \"C:\\a\\\"\n$b = @\"\nq\n\"@\nX", "$p = \"C:\\a\\\"\n$b = @\"\nX # it's\n\"@"]],
  "layout: a quote that bash does end behind the here-string": ['rrrr', ["$p = \"C:\\a\\\"\n$b = @'\n$(X)\n'@\n$q = \"C:\\b\\\"", "$p = \"C:\\a\\\"\n$b = @'\n`X`\n'@; $q = \"C:\\b\\\"; $r = 1", "$p = \"C:\\a\\\"\n$b = @'\nq\n'@\n$c = @'\n$(X)\n'@\n$q = \"C:\\b\\\"", "$p = \"C:\\a\\\" # it's\n$b = @'\n$(X)\n'@\n$q = \"C:\\b\\\""]],
  "layout: a block comment over lines with an odd quote is commands to bash": ['rrrr', ["<#\n  it's a note\n#>\n$b = @'\nX\n'@", "<#\n  it's a note\n#>\n$b = @'\nX\n'@; Set-Content a.md $b", "<#\n  it's a note\n#>\n$b = @'\nq\n'@\n$c = 'a'\n$d = @'\nX\n'@", "<#\n  a \"note\n#>\n$b = @\"\nX\n\"@"]],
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
const PRINTED = ['cat > a.md <<A <<B\nX\nA\nx\nB', 'cat > a.md <<A\nX\nA\nbash run.sh', 'cat <<A > a.md; echo $((1<<2))\nX\nA', "gh pr edit 7 --body-file - <<'A' | cat\nX\nA", '{ cat <<A\nX\nA\ncat <<B; } > a.md\nX\nB', "cat > a.md <<'A'\nX \\\nA\necho done"];
const PRINTED_IN_POWERSHELL = ["'X' | % { $_ }", "'X' | % { $_.Trim() }", "'X' | % { \"$_\" }", "'X' | ForEach-Object { $_; $_ }", "$y = @'\nX\n'@", "'X' | ? { $_ }"];
// Everyday commands that hold the same words in a document, in $(...), a block, a loop or behind a ${...}: they pass as before.
const EVERYDAY = ["gh pr create --title T --body \"$(cat <<'EOF'\n## Why\nX, it's (a \"b\"\nEOF\n)\"", 'gh pr create --title T --body "$(cat <<EOF\nX\nEOF\n)" --base main', "git commit -m \"$(cat <<'EOF'\nSay X\n\nit's `one`\nEOF\n)\" && git status", "git add -A && git commit -F - <<'E' && git log -1\nX\nE", "y=${x%% #*}; cat > a.md <<'E'\nX\nE", "python3 - <<'E'\nprint('X')\nE", "out=\"$(python3 - <<'E'\nprint('X')\nE\n)\"; echo \"$out\"", "node - <<'E' | tee out.txt\nconsole.log(`X`)\nE", "cat > a.md <<'E'\nX\nE\ncat > b.md <<'E'\nX\nE\nbash run.sh a.md b.md", "cat <<'E' > a.md 2>&1\nX\nE", "gh issue comment 1 --body-file - <<'E'\nX\nE", "if [ -f a ]; then cat >> a.md <<'E'\nX\nE\nfi", 'for i in 1 2; do cat >> a.md <<E\nX $i\nE\ndone', "f() { cat <<'E'\nX\nE\n}\nf > a.md", "(cd x && cat > a.md <<'E'\nX\nE\n)", "BODY=$(cat <<'E'\nX\nE\n)\ngh pr edit 7 --body \"$BODY\"", "jq -n --arg b \"$(cat <<'E'\nX\nE\n)\" '{body:$b}' > a.json", "cat <<'E' | gh pr edit 7 --body-file -\nX\nE", "grep -c x <<'E' || true\nX\nE", "cat > a.md <<'E'\nX\nE\nbash -x run.sh", "cat > a.md <<'E'\nX\nE\npwsh -NoProfile -File run.ps1", "cat > a.md <<'E'\nX\nE\nbash -c 'echo hi'", 'cat > a.md <<E\n$(date) X\nE', "cat >a.md <<'E' # it's a note\nX\nE"];
const EVERYDAY_IN_POWERSHELL = ["$b = @'\nX\n'@\ngh pr create --title T --body $b", "@'\nX\n'@ | Set-Content a.md", "gh pr edit 7 --body @\"\nX, it's\n\"@", "if ($x) { $b = @'\nX\n'@ }", "Start-Job { Set-Content a.md @'\nX\n'@ }", "Invoke-Command -ScriptBlock { @'\nX\n'@ | Set-Content a.md }", "$a = 'a'#it's\n$b = @'\nX\n'@", 'foreach ($f in $l) { Add-Content $f @"\nX\n"@ }', "git commit -m @'\nX\n'@", "$b = @'\nX\n'@ # it's a note\n& git status", "$h = @{ a = @'\nX\n'@; b = 1 }", "[IO.File]::WriteAllText('a.md', @'\nX\n'@)", "$b = (@'\nX\n'@).Trim()", "function f { @'\nX\n'@ }\nf | Set-Content a.md"];
// Everyday PowerShell behind an odd quote, in a tool that names no shell: bash never sees the end of that quote, so it runs none of it.
const EVERYDAY_IN_EITHER = ["$p = \"C:\\a\\\"\n$b = @'\nX\n'@\nSet-Content $p $b", "Write-Host \"5`\" wide\"\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n@'\nX\n'@ | Set-Content a.md", "# a note\nSet-Location C:\\x; $x = 'a b'  \n$p = \"C:\\a\\\"\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$b = @'\nUse `X` now.\n'@\nSet-Content $p $b", "Set-Location C:\\work\n$env:V = \"C:\\b\"\n$p = \"C:\\a\\\"\n$b = @'\nX\n'@\nSet-Content $p $b", "$a = 1  \n$b = 2 \n$p = \"C:\\a\\\" \n$b = @'\nX\n'@\nSet-Content $p $b", "$p = \"C:\\a\\\"\n$b = @'\nX, it's done! ok\n'@\nSet-Content $p $b", "Get-Item a | Copy-Item -Destination \"C:\\a\\\"\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$b = @'\na ^b X\n'@", "$p = \"C:\\a\\\"\r\n$b = @'\r\nX\r\n'@\r\nSet-Content $p $b", "$p = \"C:\\a\\\"\n$c = @'\nq\n'@\n$b = @'\nX\n'@", "Copy-Item a.md \"C:\\a\\\"\n$b = @'\nX, it's\n'@\nSet-Content b.md $b", "mkdir \"C:\\a\\\"; $b = @'\nDone! X\n'@", "Write-Host 'a' \"b\"; $t = \"5`\" wide\"\n$b = @'\nX\n'@"];
const BASH_TOOL = ['claude', 'Bash']; const UNNAMED = [['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']]; const POWERSHELL_TOOL = ['claude', 'PowerShell'];
const commandsOf = (table, act) => Object.values(table).flatMap(([, forms]) => forms.map(form => form.replaceAll('X', act)));
const answered = (ctx, readers, commands, wanted) => commands.flatMap(command => readers.filter(([host, tool_name]) => Boolean(hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host })?.deny) !== wanted).map(reader => `${reader.join('/')}: ${command.slice(0, 160)}`));

for (const [name, table, readers] of [['a document given to a shell', GIVEN_IN_BASH, [BASH_TOOL, ...UNNAMED]], ['a here-string given to a shell', GIVEN_IN_POWERSHELL, [POWERSHELL_TOOL, ...UNNAMED]], ['bash', IN_BASH, [BASH_TOOL, ...UNNAMED]], ['either shell', IN_EITHER, UNNAMED], ['PowerShell', IN_POWERSHELL, [POWERSHELL_TOOL, ...UNNAMED]]]) {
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
test('break list: the closing check refuses a close in a document or a here-string given to a shell', () => {
  const passed = (tools, commands) => tools.flatMap(tool_name => commands.filter(command => !closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard })?.deny).map(command => `${tool_name}: ${command}`));
  assert.deepEqual([...passed(['Bash', 'exec_command'], commandsOf(GIVEN_IN_BASH, CLOSE)), ...passed(['PowerShell', 'exec_command'], commandsOf(GIVEN_IN_POWERSHELL, CLOSE))], []);
});
for (const [name, act] of [['a push to main', 'git push origin HEAD:main'], ['a merge', 'gh pr merge 5 --merge'], ['an API merge', 'gh api -X PUT repos/o/r/pulls/5/merge']]) {
  test(`break list: ${name} in a document or a here-string given to a shell is refused`, t => {
    const ctx = context(t);
    assert.deepEqual([...answered(ctx, [BASH_TOOL], commandsOf(GIVEN_IN_BASH, act), true), ...answered(ctx, [POWERSHELL_TOOL], commandsOf(GIVEN_IN_POWERSHELL, act), true)], []);
  });
}
test('break list: a commit signed by an agent, in a document given to a shell, is refused', () => {
  const signed = 'git commit -m "Fix" -m "Co-Authored-By: Claude <noreply@anthropic.com>"';
  assert.deepEqual(commandsOf(GIVEN_IN_BASH, signed).filter(command => !attributionRefusal(command, os.tmpdir())), []);
});
// Bash runs no act here, but the parent refuses each, and a wider reading must not let one by unsaid. A marker split over two lines is also
// read as one that cannot be told, so what follows it is commands.
test('break list: what follows a marker split over two lines still counts as commands', t => {
  const forms = ["cat <<A\\\nB\n\"\nAB\ncat <<'C'\n`X`\nC", "true; cat <<A\\\nB; true\n\"\nAB\ncat <<'C'; true\n$(X)\nC", "cat <<A\\\nB\nq\nAB\ncat <<A\\\nB\n\"\nAB\ncat <<'C'\n$(X)\nC", "cat <<\\\nA > f\n\"it's\nA\ncat > g <<\"C\"\n`X`\nC"];
  assert.deepEqual(answered(context(t), [BASH_TOOL, ...UNNAMED], forms.map(form => form.replaceAll('X', LAUNCH)), true), []);
  assert.deepEqual(['Bash', 'exec_command'].flatMap(tool_name => forms.map(form => form.replaceAll('X', CLOSE)).filter(command => !closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard })?.deny)), []);
});
test('break list: the closing check still refuses a close in a document of a shell that a line as written shows', () => {
  const forms = ['echo a\\\nsh <<A\nX\nA', 'true; echo a\\\nbash -c sh <<A; true\nX\nA', 'cat <<B; echo b\nq\nB\necho a\\\nsh <<A\nX\nA', "echo a\\\neval 'sh' <<A\nX # it's\nA"].map(form => form.replaceAll('X', CLOSE));
  assert.deepEqual(['Bash', 'exec_command'].flatMap(tool_name => forms.filter(command => !closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard })?.deny)), []);
});
// A copy of the text with its comments taken off has a quote bash never ends, but bash reads the text as given, where read takes the line
// behind it. The closing check sees these too.
test('break list: a copy without its comments hides no launch and no close', t => {
  const forms = ["read x \"C:\\a\\\"\n# \"\n$b = @'\nX\n'@", "read x \"C:\\a\\\"\n$c = 1 # \"\n$b = @'\nX\n'@", "read x \"C:\\a\\\"\n<# \" #>\n$b = @'\nX\n'@", "head -n 1 \"C:\\a\\\"\n# \"\n$b = @'\nX\n'@", "Set-Content a \"C:\\a\\\"#\"\n# \"\n$b = @'\nX\n'@"];
  assert.deepEqual(answered(context(t), UNNAMED, forms.map(form => form.replaceAll('X', LAUNCH)), true), []);
  assert.deepEqual(forms.map(form => form.replaceAll('X', CLOSE)).filter(command => !closure.issueClosureDecision({ tool_name: 'exec_command', tool_input: { command } }, { guard })?.deny), []);
});
test('everyday commands with the same words in a document pass', t => {
  const ctx = context(t);
  assert.deepEqual([...answered(ctx, [BASH_TOOL, ...UNNAMED], EVERYDAY.map(form => form.replaceAll('X', LAUNCH)), false), ...answered(ctx, [POWERSHELL_TOOL], EVERYDAY_IN_POWERSHELL.map(form => form.replaceAll('X', LAUNCH)), false)], []);
  assert.deepEqual(answered(ctx, UNNAMED, EVERYDAY_IN_EITHER.map(form => form.replaceAll('X', LAUNCH)), false), []);
  assert.deepEqual(EVERYDAY_IN_EITHER.map(form => form.replaceAll('X', CLOSE)).filter(command => closure.issueClosureDecision({ tool_name: 'exec_command', tool_input: { command } }, { guard })?.deny), []);
});
// What a refusal says: that a document's text was read as commands, only when that is what was refused, and a way out that passes.
test('a refused launch or close in a document says so, and the way out it names passes', t => {
  const ctx = context(t); const launch = (command, tool_name = 'mcp__terminal__run_in_terminal') => hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny;
  const close = command => closure.issueClosureDecision({ tool_name: 'exec_command', tool_input: { command } }, { guard })?.deny;
  const said = /text of a document .* read as commands.* give that one document a command of its own, such as one that saves it to a file\./;
  for (const [ask, act] of [[launch, LAUNCH], [close, CLOSE]]) {
    const inside = ["$p = \"C:\\a\\\"\n$b = @'\nX\n'@\nWrite-Host \"saved to $p\"", "$h = @{ d = \"C:\\a\\\" }\n$b = @'\nX\n'@", "<#\n  it's a note\n#>\n$b = @'\nX\n'@", "$p = \"C:\\a\\\"\n$b = @'\nX\n'@\n$q = \"C:\\b\\\"", 'sh <<A\nX\nA', 'cat > a.md <<A <<B\nq\nA\nX\nB', 'cat <<A | sh -c sh\nX\nA'].map(form => form.replaceAll('X', act));
    for (const command of inside) assert.match(ask(command) || 'passed', said, command);
    const outside = ['X', 'X <<A\nq\nA', 'cat > a.md <<A\nq\nA\nX', "bash -c 'X'"].map(form => form.replaceAll('X', act));
    for (const command of outside) { assert.ok(ask(command), command); assert.doesNotMatch(ask(command), /text of a document/, command); }
    for (const command of ["Set-Content a.md @'\nX\n'@", "$b = @'\nX\n'@", 'cat > a.md <<A\nX\nA'].map(form => form.replaceAll('X', act))) assert.equal(ask(command), undefined, command);
  }
  assert.match(launch('sh <<A\nX\nA'.replace('X', LAUNCH), 'Bash'), said);
  // What cannot be read in a document says so too.
  assert.match(close("sh <<'A'\ngh pr create --fill\nA"), said); assert.match(close('sh <<A\ngh $x\nA'), said);
});
test('break list: text that only prints, or stands in a document, passes beside them', t => {
  const ctx = context(t);
  assert.deepEqual(answered(ctx, [BASH_TOOL, ...UNNAMED], PRINTED.map(form => form.replaceAll('X', LAUNCH)), false), []);
  assert.deepEqual(answered(ctx, [POWERSHELL_TOOL, ...UNNAMED], PRINTED_IN_POWERSHELL.map(form => form.replaceAll('X', LAUNCH)), false), []);
});
