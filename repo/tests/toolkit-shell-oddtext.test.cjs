'use strict';

// The merge hold and the closing check give the same answer for the same shell text: what is printed into a shell, what stands behind
// a quote or a bracket only one shell pairs that way, and a document that a shell is given by way of another one. Both take each reading of a
// text from one place (textsRun, toolkit-shell-piped.cjs). The text is only ever read, never run.

const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { textsRun } = require('../scripts/toolkit-shell-piped.cjs');
const { attributionRefusal } = require('../scripts/toolkit-attribution-guard.cjs');

const LAUNCH = 'claude -p merge'; const CLOSE = 'gh issue close 1 -R o/r';
// Claude's Bash tool, its terminal tab, Codex's shell tool (neither says which shell runs the text) and Claude's PowerShell tool.
const READERS = [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash'], ['claude', 'PowerShell']];
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-oddtext-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a'); fs.mkdirSync(repo); const home = path.join(root, 'home');
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) assert.equal(spawnSync('git', args, { cwd: repo }).status, 0);
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin'); fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`); fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home });
  return { repo, options: { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {}, registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home } } };
}
const no = () => ({ status: 'refused', reason: 'open native descendants' }); const yes = () => ({ status: 'allowed' });
const GUARDS = [no, yes].map(answer => ({ assertClosable: answer, checkTexts: answer, checkEdit: answer, checkPullRequest: answer }));
const held = (ctx, command) => READERS.map(([host, tool_name]) => (hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host })?.deny ? 'r' : 'p')).join('');
const closes = (command, guard = GUARDS[0]) => READERS.map(([host, tool_name]) => (closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard, bashMayBePowershell: host === 'codex' })?.deny ? 'r' : 'p')).join('');

// The break list: every place of the shared reading that skips something, ends something or takes two things as one, with inputs that
// meet its condition and must still be refused. X is a launch in the first four letters and a close in the last four (r refused, p passed,
// in the order of READERS): before the shared reading, then now. PowerShell runs nothing of a text it cannot parse, and Claude's Bash
// tool nothing behind a quote that never closes, so a p stands there.
const PLACES = {
  "a text with no gh in it is read once": [
    ['pppp pppp', 'pppp rrrp', "echo 'g\\h issue close 1 -R o/r' | sh"],
    ['pppp pppp', 'pppp rrrr', "echo ok | sh; echo 'g\"h\" issue close 1 -R o/r' | sh"],
    ['pppp pppp', 'pppp rrrr', "echo ok | sh; echo \"it's g''h\"; echo \"g''h issue close 1 -R o/r\" | bash"],
    ['pppp pppp', 'pppp rrrp', "(echo 'g\\h issue close 1 -R o/r' | sh"],
  ],
  "a write the first reading has is judged once": [
    ['pppp rrrr', 'pppp rrrr', "gh issue close 2 -R o/r | cat; echo 'gh issue close 1 -R o/r' | sh"],
    ['pppp rrrr', 'pppp rrrr', "gh pr create --body-file b.md --title t; echo \"gh pr create --body 'Closes #1' --title t\" | sh"],
    ['pppp pppp', 'pppp rrrr', "y=${x%% #*}; gh issue close 1 -R o/r"],
    ['pppp rrrr', 'pppp rrrr', "gh pr edit 5 -R o/r --body-file b.md; echo z > b.md; y=${x%% #*}; gh pr edit 5 -R o/r --body-file b.md"],
  ],
  "a printed script is read once for each folder": [
    ['rrrr pppp', 'rrrr rrrr', "echo 'X' | sh"],
    ['pppp pppp', 'pppp rrrr', "echo 'gh pr edit 5 --body-file b.md' | sh; cd /tmp; echo 'gh pr edit 5 --body-file b.md' | sh"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'ls' | sh; echo 'ls' | sh; echo 'X' | sh"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'ls' | sh; (echo 'X' | sh"],
  ],
  "scripts printed in one another are read four deep": [
    ['rrrr pppp', 'rrrr rrrr', "echo \"echo 'X' | sh\" | sh"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'ls' | sh; echo \"echo 'X' | sh\" | sh"],
    ['rrrr pppp', 'rrrr rrrr', "echo \"echo 'ls' | sh\" | sh; (echo \"echo 'X' | sh\" | sh"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'cat b | sh; X' | sh"],
  ],
  "only the first text watch is given is a script": [
    ['rrrr pppp', 'rrrr rrrr', "watch 'X'"],
    ['rrrr pppp', 'rrrr rrrr', "watch 'ls -l'; watch -n 5 'X'"],
    ['rrrr pppp', 'rrrr rrrr', "watch -n 5 --title 'X' ; (true"],
    ['rrrr pppp', 'rrrr rrrr', "sudo watch -n 5 'X'"],
  ],
  "a text with no odd mark is not read again": [
    ['rrrr pppp', 'rrrr rrrr', "y=${x%% #*}; X"],
    ['rrrr rrrr', 'rrrr rrrr', "echo a; y=\"${x%% #*}\"; X"],
    ['rrrr rrrr', 'rrrr rrrr', "case a in a) echo ok;; esac; X"],
    ['rrrr rrrr', 'rrrr rrrr', "y=${x%%'#'*; X"],
  ],
  "bash's $'...' is a plain quote": [
    ['pppp pppp', 'rrrp rrrp', "echo $'a\\'b'; X"],
    ['pppr pppr', 'rrrr rrrr', "echo $'a\\'b' $'c\\'d'; echo $'e'; X"],
    ['rrrr rrrr', 'rrrr rrrr', "echo $'a\\\\'; X"],
    ['pppp pppp', 'rrrp rrrp', "echo $'a\\'b'; (X"],
  ],
  "a letter bash escapes is that letter": [
    ['pppp pppp', 'pppp rrrp', "g\\h issue close 1 -R o/r"],
    ['pppp pppp', 'pppp rrrp', "gh pr view 5; \\gh is\\sue close 1 -R o/r"],
    ['pppp pppp', 'pppp rrrr', "echo ok | sh; (echo '\\gh issue close 1 -R o/r' | sh"],
    ['pppp pppp', 'pppp rrrr', "bash -c 'cat b; g\\h issue close 1 -R o/r'"],
  ],
  "a quote beside an escaped letter is part of its word": [
    ['pppp pppp', 'pppp rrrp', "\"g\"\\h issue close 1 -R o/r"],
    ['pppp pppp', 'pppp rrrp', "gh pr view 5; g''\\h issue close 1 -R o/r"],
    ['pppp pppp', 'pppp rrrp', "gh \"iss\"\\ue close 1 -R o/r"],
    ['pppp pppp', 'pppp rrrp', "cd C:\\me; gh issue 'cl'\\o'se' 1 -R o/r"],
  ],
  "what bash pipes to iex runs nowhere": [
    ['rrrr pppp', 'rrrr rrrr', "echo \"'X' | iex\" | pwsh -"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'X' | iex; echo 'X' | sh"],
    ['rrrr pppp', 'rrrr rrrr', "pwsh <<'A'\n'X' | iex\nA"],
    ['pppp rrrr', 'pppp rrrr', "pwsh -c \"Write-Output {X} | Out-String | iex\""],
  ],
  "a cmdlet runs nothing in bash": [
    ['pppp pppp', 'prrp prrp', "Ssh-Keygen -N ''\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"],
    ['pppp pppp', 'prrp prrp', "Get-Item a\nStart-Ssh-Agent -N ''\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"],
    ['pppp pppp', 'prrp prrp', "Get-Item a; Start-Ssh.cmd -N ''\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$b = @'\nX\n'@"],
    ['pppp pppp', 'prrp prrp', "Git-Bash -N '';\n$p = \"C:\\a\\\"\n<#\nit's\n#>\n$c = @'\nq\n'@\n$b = @'\nX\n'@"],
  ],
  "a line with no history mark is kept": [
    ['pppp pppp', 'prrp prrp', "$p = \"C:\\a\\\"\n# go!\u2028now\n<#\nit's\n#>\n$b = @'\nX\n'@"],
    ['pppp pppp', 'prrp prrp', "$p = \"C:\\a\\\"\n# go! now\n# go!\u2029now\n<#\nit's\n#>\n$b = @'\nX\n'@"],
    ['pppp pppp', 'prrp prrp', "$p = \"C:\\a\\\"\n<#\nit's!\u2028\n#>\n$c = @'\nq\n'@\n$b = @'\nX\n'@"],
    ['prrp prrp', 'prrp prrp', "$p = \"C:\\a\\\"\n# a\u2028^x\n<#\nit's\n#>\n$b = @'\nX\n'@"],
  ],
  "a body ends at its marker with a bracket glued on": [
    ['pppp pppp', 'rrrr rrrr', "echo $(cat <<A\nit's\nA); X"],
    ['rrrr rrrr', 'rrrr rrrr', "echo $(cat <<A\nit's\nA) $(cat <<B\nit's\nB); X"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(cat <<'A' <<B\nit's\nA\nq\nB); (X"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(cat <<-A\n\tit's\n\tA) y=$(X)"],
  ],
  "a shell reads its input two scripts deep": [
    ['pppp pppp', 'rrrr rrrr', "{\ncat <<A\nX\nA\n} | bash -c sh"],
    ['pppp pppp', 'rrrr rrrr', "{\ncat <<A\nX\nA\n} | bash -c 'bash -c sh'"],
    ['pppp pppp', 'rrrr rrrr', "{\ncat <<A\nX\nA\ntrue; } | bash -c 'true; cat | sh -s'"],
    ['pppp pppp', 'rrrr rrrr', "(cat <<A\nX\nA\ntrue) | eval sh"],
  ],
  "a script env splits is its program": [
    ['pppp pppp', 'rrrr rrrr', "env -S sh <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "env -i -S 'sh -s' <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "true; env --split-string='bash -s' <<A\nq\nA\nenv -Ssh <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "(env -Ssh <<A\nX\nA"],
  ],
  "a redirection in front is one behind": [
    ['pppp pppp', 'rrrr rrrr', ">f sh -c \"X\""],
    ['pppp pppp', 'rrrr rrrr', "<<<\"ls\" sh; <<<\"X\" sh"],
    ['pppp pppp', 'rrrr rrrr', "true; 2>&1 >f bash -c 'X'; (true"],
    ['pppp pppp', 'rrrr rrrr', "A=b < f sh -c 'X'"],
  ],
  "an option before the text of iex is none of it": [
    ['pppp rrrr', 'rrrr rrrr', "iex -Command 'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex -c 'ls'; Invoke-Expression -Comm 'X'"],
    ['pppp pppp', 'rrrr rrrr', "'X' | % { iex -Command $_ }"],
    ['pppp rrrr', 'rrrr rrrr', "& { iex -C 'X'"],
  ],
  "a shell that names its input reads it whatever words follow": [
    ['pppp pppp', 'rrrr rrrr', "{ true; bash -s x\n} <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "{\ncat <<A\nX\nA\n} | bash -s x"],
    ['pppp pppp', 'rrrr rrrr', "{ true\nsh /dev/stdin arg\n} <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "{ true\nbash -o posix -s x\n} <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "{ true\n. /dev/stdin x\n} <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "echo 'X' | bash /dev/fd/3 x 3<&0"],
    ['pppp pppp', 'rrrr rrrr', "{ true; env -S '-u Q bash -s' x\n} <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "{ true; bash -c 'bash -s x'\n} <<A\nX\nA"],
  ],
  "a ]] in the brackets of a pattern ends no test": [
    ['prrr prrr', 'rrrr rrrr', "[[ a =~ (]]<<B) ]]\nX\nB"],
    ['prrr prrr', 'rrrr rrrr', "[[ a == @(]]<<B) ]]\nX\nB"],
    ['prrr prrr', 'rrrr rrrr', "[[ a =~ ((]]<<B)x) ]]\nX\nB"],
    ['prrr prrr', 'rrrr rrrr', "function f [[ a =~ (]]<<B) ]]\nX\nB"],
    ['prrr prrr', 'rrrr rrrr', "[[ (a == b) || a =~ (b|(c)]]<<B) ]]\nX\nB"],
    ['prrr prrr', 'rrrr rrrr', "x=$([[ a =~ (]]<<B) ]]\nX\nB\n)"],
    ['prrr prrr', 'rrrr rrrr', "coproc C [[ a =~ (]]<<B) ]]\nX\nB"],
  ],
  "a body in a bracket ends where its marker starts a line that closes it": [
    ['pppp pppp', 'rrrr rrrr', "x=\"$(cat <<'EOF'\na\nEOF (not the end)\nX\nEOF\n)\""],
    ['prrr prrr', 'rrrr rrrr', "x=${ cat <<A\na\nA }; X\nA\n}"],
    ['pppp pppp', 'rrrr rrrr', "x=$(cat <<A\na\nA\\\n); X\nA\n)"],
    ['pppp pppp', 'rrrr rrrr', "cat <(cat <<A\na\nAB) ; X\nA\n)"],
    ['pppp pppp', 'rrrr rrrr', "x=$( (cat <<-A\na\n\tA (b)\nX\nA\n) )"],
    ['pppp pppp', 'rrrr rrrr', "x=\"$(cat <<A\nit's\nA; X )\nA\n)\""],
    ['pppp pppp', 'rrrr rrrr', "x=$(cat <<'A B'\nit's\nA B (c)\nX\nA B\n)"],
    ['pppp pppp', 'rrrr rrrr', "x=$(cat <<A\na\nA && X) y\nA\n)"],
  ],
  "an option of iex or eval is no text, and may hold it": [
    ['pppp pppp', 'rrrr rrrr', "iex -Command:'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex -Verbose 'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex -ErrorAction Stop 'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex -Command -- 'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex -ErrorAction: Stop 'X'"],
    ['pppp pppp', 'rrrr rrrr', "iex -ErrorAction Stop -Command:'X'"],
    ['pppp rrrr', 'rrrr rrrr', "iex \u2013Command 'X'"],
    ['pppp pppp', 'rrrr prrr', "'X' | iex -ErrorAction Stop"],
    ['rrrr pppp', 'rrrr prrr', "'X' | iex -ErrorAction:Stop"],
    ['rrrr pppp', 'rrrr rrrr', "'X' | % { iex -Command:$_ }"],
    ['pppp rrrr', 'rrrr rrrr', "eval -- 'X'"],
    ['pppp rrrr', 'rrrr rrrr', "pwsh -c \"iex -ea Stop 'X'\""],
  ],
  "the words behind what env splits are its own": [
    ['pppp pppp', 'rrrr rrrr', "env -S 'sh -c' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "env -S sh -c 'X'"],
    ['pppp pppp', 'rrrr rrrr', "env --split-string='sh -c' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "env -S '-u Q sh -c' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "env -S 'sudo sh -c' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "env -S '-S \"sh -c\"' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "setsid env -S 'sh -c' 'X'"],
    ['pppp pppp', 'rrrr rrrr', "find . -exec env -S 'sh -c' 'X' \\;"],
    ['pppp pppp', 'rrrr rrrr', "env -S 'sh -c' \"X; $y\""],
    ['pppp pppp', 'rrrr rrrr', "env -S 'A=b' X"],
  ],
  "a here-string may name its input": [
    ['pppp pppp', 'rrrr rrrr', "sh 0<<<\"X\""],
    ['pppp pppp', 'rrrr rrrr', "sh 0<<<\"ls\"; sh 0<<<\"X\""],
    ['pppp pppp', 'rrrr rrrr', "bash -s 0<<< \"X\""],
    ['pppp pppp', 'rrrr rrrr', "(sh 0<<<\"X\""],
  ],
  // Rules that once took the place of the reading before them. Each now stands beside it, so what either one finds is refused: in most of these the
  // two columns are the same, and each row was passed while the new rule stood alone.
  "the file of an input is told by how it starts": [
    ['rrrr rrrr', 'rrrr rrrr', "source -- /dev/stdin <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". -- /dev/stdin <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /dev/fd//0 <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /proc/self//fd/0 <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /dev/fd/$((0)) <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /dev/fd/${n:-0} <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /dev/fd/[0] <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', ". /proc/self/root/dev/stdin <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', "source -p . /dev/stdin <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', "{ true; . -- /dev/stdin\n} <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', "cat <<A | source -- /dev/stdin\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "echo 'X' | bash /proc/self//fd/0 y"],
    ['rrrr rrrr', 'rrrr rrrr', "bash /dev/fd//0 y <<A\nX\nA"],
    ['rrrr rrrr', 'rrrr rrrr', "bash -x /proc/self/root/dev/stdin y <<A\nX\nA"],
    ['pppp pppp', 'rrrr rrrr', "echo 'X' | . -- /dev/stdin"],
  ],
  "function or coproc opens a test only where it starts a command": [
    ['rrrr rrrr', 'rrrr rrrr', "echo the function is [[ here ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo function f [[ ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "grep function x [[ ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo coproc c [[ ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "git commit -m function f [[ ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo a function f [[; cat <<-B\n\tit's\n\tB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo 'x' function f [[\ncat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo function \\\nf [[ ; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(echo coproc c [[; cat <<B\nit's\nB\nX\n)"],
    ['rrrr rrrr', 'rrrr rrrr', "bash -c \"echo function f [[; cat <<B\nit's\nB\nX\""],
    ['rrrr rrrr', 'rrrr rrrr', "echo \"$(grep function x [[; cat <<B\nit's\nB\nX\n)\""],
  ],
  "a test that never ends switches no document off": [
    ['pppp pppp', 'rrrr rrrr', "[[ a; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "function f [[ a; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "coproc C [[ a\ncat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "[[ a =~ (b ]]; cat <<B\nit's\nB\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "[[ a =~ [(] ]]; cat <<B\nit's\nB\nX"],
    ['pppp pppp', 'rrrr rrrr', "if [[ a\nthen cat <<B\nit's\nB\nX"],
    ['pppp pppp', 'rrrr rrrr', "dash -c '[[ a; cat <<B\nq\"\nB\nX'"],
    ['rrrr rrrr', 'rrrr rrrr', "sh <<'Z'\n[[ a =~ (]]; cat <<B\nit's\nB\nX\nZ"],
    ['pppp pppp', 'rrrr rrrr', "x=$([[ a; cat <<B\nit's\nB\nX\n)"],
    ['rrrr rrrr', 'rrrr rrrr', "[[ a =~ (b ]]; x=(1 2); cat <<B\nit's\nB\nX"],
  ],
  "a body in a bracket is read to its marker's own line too": [
    ['rrrr rrrr', 'rrrr rrrr', "dash -c 'x=$(cat <<A\nq\nA is a (marker) \"\nA\n); X'"],
    ['rrrr rrrr', 'rrrr rrrr', "sh -c 'x=$(cat <<A\nq\nA (b) \"\nA\n); X'"],
    ['rrrr rrrr', 'rrrr rrrr', "dash <<'Z'\nx=$(cat <<A\nq\nA (it's)\nA\n)\nX\nZ"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(cat <<A\nq\nA) \"\nA\n); X"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(cat <<A\nq\nA (it's)\nA\n)\nX"],
    ['rrrr rrrr', 'rrrr rrrr', "echo \"$(cat <<A\nq\nA (b) '\nA\n)\"; X"],
    ['rrrr rrrr', 'rrrr rrrr', "cat <(cat <<A\nA is (it's)\nA\n); X"],
    ['rrrr rrrr', 'rrrr rrrr', "(cat <<A\nA b (it's)\nA\n)\nX"],
    ['rrrr rrrp', 'rrrr rrrr', "x=${ cat <<A\nA it's }\nA\n}; X"],
    ['rrrr rrrr', 'rrrr rrrr', "sh -c 'x=$(cat <<-A\n\tA (b) \"\n\tA\n); X'"],
    ['rrrr rrrr', 'rrrr rrrr', "x=$(y=$(cat <<A\nA (it's)\nA\n)\n); X"],
    ['rrrr rrrr', 'rrrr rrrr', "git commit -m \"$(cat <<A\nA (it's) done\nA\n)\"; X"],
  ],
  "what env splits is read alone too, and what stands behind it": [
    ['rrrr pppp', 'rrrr rrrr', "echo 'X' | env -S \"bash -s\" -x /dev/fd/0 -c :"],
    ['pppp rrrr', 'pppp rrrr', "setsid env -S \"grep a\" X"],
    ['pppp rrrr', 'pppp rrrr', "find . -exec env -i -S 'echo' X"],
    ['pppp rrrr', 'pppp rrrr', "setsid env --split-string=\"gh issue\" a X"],
    ['rrrr pppp', 'rrrr rrrr', "echo 'X' | env -S sh -S sh"],
  ],
  "a redirection in front is one behind only before a program": [
    ['rrrr rrrr', 'rrrr rrrr', ">f sh -c sh -c 'X'"],
    ['rrrr rrrr', 'rrrr rrrr', "<f sh -c sh -c 'X'"],
    ['rrrr rrrr', 'rrrr rrrr', "true; <<< X"],
    ['rrrr rrrr', 'rrrr rrrr', "2>&1 sh -c sh -c 'X'"],
  ],
  "the options of iex are read as text too": [
    ['pppp rrrr', 'pppp rrrr', "iex -ErrorAction 'X'"],
    ['pppp rrrr', 'pppp rrrr', "iex -e 'X'"],
    ['rrrr rrrr', 'rrrr rrrr', "iex -ErrorAction Stop -ErrorAction @'\nX\n'@"],
    ['pppp rrrr', 'pppp rrrr', "pwsh -c \"iex -w 'X'\""],
    ['rrrr pppp', 'rrrr rrrr', "pwsh -c \"'X' | % { iex -Command:\\$_ }\""],
    ['rrrr pppp', 'rrrr rrrr', "'X' | % { iex -Comm:$_ }"],
  ],
  "a $ before a quote may be plain text": [
    ['pppr pppp', 'rrrr rrrp', "bash -c \"echo \\$'it\\\\'s'; X\""],
    ['rrrp pppp', 'rrrp prrp', "echo \\$'a'; echo \"it's; X\" | sh"],
    ['rrrr rrrr', 'rrrr rrrr', "echo \\$'a'; cat <<'B'\nit's\nB\nX"],
    ['prrr pppp', 'rrrr rrrp', "bash -c \"echo \\$'a\\\\'b'\nX\n# end\""],
    ['rrrr pppp', 'rrrr prrr', "x=$(printf $'X\\' | sed s/a/b/ | . /dev/stdin\n)"],
  ],
};
for (const [place, rows] of Object.entries(PLACES)) test(`break list: ${place}`, t => {
  const ctx = context(t);
  assert.deepEqual(rows.map(([, , form]) => [`${held(ctx, form.replaceAll('X', LAUNCH))} ${closes(form.replaceAll('X', CLOSE))}`, form]), rows.map(([, now, form]) => [now, form]));
});
// The same for an API merge in a value's braces, whose path starts with a variable: the merge hold's answers.
const IN_BRACES = [
  ['pppp', 'rrrr', "echo \"${z:-$(gh api -X PUT -f a=b \"$P/5/merge\")}\""],
  ['pppp', 'rrrr', "echo ${y:-$(gh pr view 5)} ${z:-$(gh api -X PUT \"${P}/5/merge\")}"],
  ['pppp', 'rrrr', "echo \"${z:-${y:-$(gh api -X PUT \"$P/5/merge\")}} (a\""],
  ['rrrr', 'rrrr', "echo \"${z:-`gh api -X PUT \"$P/5/merge\"`"],
  ['pppp', 'rrrr', "echo ${a:-${b:-$(date)} ${c:-$(gh api -X PUT \"$P/5/merge\")}}"],
  ['rrrr', 'rrrr', "gh ${a:-${b} pr merge 5}"],
  ['rrrr', 'rrrr', "gh ${a:-'{'$(date)} pr merge 5"],
  ['pppp', 'rrrr', "echo ${a:-\"}\"${b:-$(gh api -X PUT \"$P/5/merge\")}}"],
];
test('break list: a command in the braces of a value is read with its own variables', t => {
  const ctx = context(t);
  assert.deepEqual(IN_BRACES.map(([, , form]) => [held(ctx, form), form]), IN_BRACES.map(([, now, form]) => [now, form]));
});
// The forms that are new to the shared reader, with what the other checks must refuse in them.
const NEW_FORMS = ['a body ends at its marker with a bracket glued on', 'a shell reads its input two scripts deep', 'a script env splits is its program', 'a redirection in front is one behind', 'a here-string may name its input',
  'a shell that names its input reads it whatever words follow', 'a ]] in the brackets of a pattern ends no test', 'a body in a bracket ends where its marker starts a line that closes it', 'an option of iex or eval is no text, and may hold it', 'the words behind what env splits are its own'].flatMap(place => PLACES[place].map(([, , form]) => form));
for (const [name, act] of [['a push to the default branch', 'git push origin HEAD:main'], ['a merge', 'gh pr merge 5 --merge'], ['an API merge', 'gh api -X PUT repos/o/r/pulls/5/merge']]) test(`break list: ${name} in the same forms is refused`, t => {
  const ctx = context(t);
  assert.deepEqual(NEW_FORMS.map(form => form.replaceAll('X', act)).filter(command => !held(ctx, command).startsWith('rrr')), []);
});
test('break list: a commit signed by an agent, in the same forms, is refused', () => {
  const signed = 'git commit -m Fix -m "Co-Authored-By: Claude <noreply@anthropic.com>"';
  const forms = ['true >f; X', 'echo $(cat <<A\nit\'s\nA); X', "sh 0<<<'X'", ">f sh -c 'X'", 'env -S sh <<A\nX\nA', '{ true; bash -s x\n} <<A\nX\nA', '[[ a =~ (]]<<B) ]]\nX\nB', 'x=$(cat <<A\nq\nA (b)\nX\nA\n)', "iex -Command:'X'", "env -S 'sh -c' 'X'"];
  assert.deepEqual(forms.map(form => form.replaceAll('X', signed)).filter(command => !attributionRefusal(command, os.tmpdir())), []);
});

// Each row's own forms, asked of both checks at once: whatever one refuses the other does.
test('what is piped into a shell is read alike by both checks', t => {
  const ctx = context(t);
  const forms = ["echo 'X' | sh", "printf '%s' 'X' | bash -s", "echo 'X' | tee >(sh)", "echo 'X' | (true; sh)", "echo 'X' | sudo bash", "echo 'cd /tmp; X' | sh", "echo 'X' | bash /dev/stdin", "'X' | % { iex -Command $_ }"];
  for (const form of forms) assert.deepEqual([form, closes(form.replaceAll('X', CLOSE))], [form, held(ctx, form.replaceAll('X', LAUNCH))]);
});
test('a close that may go ahead is asked about once, and passes in the same forms', () => {
  const forms = ['X', "echo 'X' | sh", 'y=${x%% #*}; X', "echo $'a\\'b'; X", '>f X'];
  assert.deepEqual(forms.map(form => form.replaceAll('X', CLOSE)).filter(command => closes(command, GUARDS[1]) !== 'pppp'), []);
  let asked = 0; const guard = { ...GUARDS[1], assertClosable: () => { asked += 1; return { status: 'allowed' }; } };
  for (const command of [CLOSE, `y=\${x%% #*}; ${CLOSE}`]) { asked = 0; closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command } }, { guard }); assert.equal(asked, 1, command); }
});

// Everyday commands whose text holds the same words pass both checks, as before.
const EVERYDAY = [
  "cat > notes.md <<'EOF'\nX\nEOF",
  "cat > notes.md <<'EOF'\nX\nEOF\nbash -c 'echo done'",
  "cat > notes.md <<'EOF'\nX\nEOF\nbash -c \"node run.js\"",
  "cat > notes.md <<'EOF'\nX\nEOF\nbash run.sh",
  "cat > notes.md <<'EOF'\nX\nEOF\nsh -c 'cat notes.md | wc -l'",
  "echo \"$(cat <<'EOF'\nX\nEOF\n)\"",
  "git commit -m \"$(cat <<'EOF'\nit's done: X\nEOF\n)\"",
  "git commit -m \"$(cat <<'EOF'\nit's (a) done\nEOF)\"",
  "echo \"$(cat <<'EOF'\nit's done\nEOF)\"; gh pr view 5",
  "gh pr create --title t --body \"$(cat <<'EOF'\nIt's (EOF) fine\nThe EOF (not the end)\nX\nEOF\n)\"",
  "cat <<EOF\nEOF) X\nEOF",
  "env -S 'node -r x' <<A\nX\nA",
  "cat > a <<'EOF'\nX\nEOF\neval \"$(ssh-agent)\"",
  "cat > a <<'EOF'\nX\nEOF\nbash -lc 'npm test'",
  "echo 'X' | cat",
  "echo 'X' | tee a.md",
  "echo 'X' | sh -c 'cat'",
  "grep -n '\\bX' a.md",
  "echo $'a\\tb'; echo 'X'",
  "gh pr view ${1:-$(gh pr list --json number -q '.[0].number')}",
  "gh api \"repos/${R:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}/pulls/5\"",
  ">out.txt gh pr view 5",
  "gh pr checks 5 --watch > a.txt 2>&1",
  "echo \"${y:-X}\" > a.md",
  "cat > a.md <<'A'\nX\nA\nbash run.sh -s",
  "{ cat > a.md; bash run.sh -s x\n} <<'A'\nX\nA",
  "cat > a.md <<'A'\nX\nA\nbash build.sh /dev/stdin",
  "echo 'X' | grep -s a /dev/stdin",
  "[[ $a =~ ^(x|y)$ ]] && cat > a.md <<'A'\nX\nA",
  "if [[ -f a && ( -f b || -f c ) ]]; then cat > a.md <<'A'\nX\nA\nfi",
  "[[ -s <(ls) ]]; cat <<A\nX\nA",
  "x=$(cat <<'EOF'\nEOF is a marker\nX\nEOF\n)",
  "(cat <<A\nq\nA ) ; X\nA\n)",
  "x=`cat <<A\nq\nA (b)\nX\nA\n`",
  "env -S 'node -e' 'console.log(\"X\")'",
  "env -S 'grep -n' 'X' a.md",
  "iex -Verbose 'Write-Host \"X\"'",
  "Get-Item a -ErrorAction Stop | % { \"X\" }",
  ". ./env.sh; cat > f <<'A'\nX\nA",
  "source -- ./env.sh <<'A'\nX\nA",
  "cat /dev/fd//0 <<'A'\nX\nA",
  "echo function f; cat <<'B'\nX\nB",
  "function f { :; }; cat <<'B'\nX\nB",
  "[[ a == b ]]; cat <<'B'\nX\nB",
  "[[ a =~ (b) ]] && cat > f <<'B'\nX\nB",
  "x=$(cat <<'EOF'\nAn apple (X)\nEOF\n)",
  "git commit -m \"$(cat <<'EOF'\nE (b) X\nEOF\n)\"",
  "env -S 'grep a' b.txt",
  "setsid env -S 'gh pr' view 7",
  ">f echo 'X'",
  "<<<'X' cat",
  "iex -ErrorAction Stop",
  "Get-Item a -ErrorAction 'X'",
  "echo $'it\\'s'; gh pr view 7",
  "echo \\$'a'; cat b",
  // A script's own `${...}`, which the reading of a value's braces took for a write to a path nobody can read.
  "cat > a.cjs <<'EOF'\n// read by the head's own reader\nconst read = path => spawnSync('gh', ['api', path], { encoding: 'utf8' });\nfor (const one of live) { const all = read(one); console.log(`#${one.id} ${one.kind}: ${all.map(x => `[${x.said}] ${x.text.slice(0, 90)}`).join(' || ')} -> ${put(one.id, all) || 'none'}`); }\nEOF\nnode a.cjs",
];
test('everyday commands with the same words in them pass both checks', t => {
  const ctx = context(t);
  assert.deepEqual(EVERYDAY.map(form => [form, held(ctx, form.replaceAll('X', LAUNCH)), closes(form.replaceAll('X', CLOSE))]).filter(([, ...answers]) => answers.some(one => one !== 'pppp')), []);
});
// A backslash before a letter is dropped only in a word that reads as one of gh's own. Anywhere else it stands in a Windows path, which names another
// file without it: a pull request whose text is in C:\... was refused for a file nobody can read. (Only Windows writes such a path here.)
test('a Windows path keeps its backslashes', t => {
  const { repo } = context(t); const body = path.join(repo, 'body.md'); fs.writeFileSync(body, 'Plain text.\n');
  const commands = [`gh pr edit 5 --body-file ${body}`, `gh pr create --title x --body-file ${body}`, `cd ${repo}; gh pr edit 5 --body-file ${body}`, 'cd C:\\repos\\api; gh pr view 5', 'gh pr view 5 > src\\pr'];
  assert.deepEqual(commands.map(command => [command, closes(command, GUARDS[1])]).filter(([, answer]) => answer !== 'pppp'), []);
});
// Bash has no iex, so the closing check passes what Claude's Bash tool pipes to one, as two older rows say; the launch check refuses it all the same.
test('a close piped to iex passes in bash alone', t => {
  const ctx = context(t);
  for (const form of ["'X' | iex", "Write-Output 'X' | Out-String | iex", "echo 'X' | Invoke-Expression"]) assert.deepEqual([form, closes(form.replaceAll('X', CLOSE)), held(ctx, form.replaceAll('X', LAUNCH))], [form, 'prrr', 'rrrr']);
  assert.equal(closes('Write-Output {X} | Out-String | iex'.replace('X', CLOSE)), 'prrr');
});
// A PowerShell text with an odd quote bash never sees the end of, whatever cmdlet stands before it, only writes the text in its here-string.
const CMDLETS = [
  "Get-Item a",
  "Write-Host \"a\"",
  "Invoke-WebRequest https://example.com -OutFile a",
  "Start-Process notepad",
  "Out-Null",
  "Push-Location a",
  "Get-ADUser a",
  "Join-Path a b",
  "Unblock-File a",
  "Resolve-Path a",
  "Tee-Object a",
  // Verbs of Get-Verb's own list, and two in two words.
  "Repair-Volume C",
  "Build-Module a",
  "Ping-Host a",
  "ConvertFrom-Json a",
  "Get-Item a | ConvertTo-Json",
  "Get-Item a | ForEach-Object Name",
];
test('a cmdlet before the odd quote leaves a here-string text', t => {
  const ctx = context(t); const form = line => `${line}\n$p = "C:\\a\\"\n$b = @'\nX, done!\n'@\nSet-Content $p $b`;
  assert.deepEqual(CMDLETS.map(line => [line, held(ctx, form(line).replaceAll('X', LAUNCH)), closes(form(line).replaceAll('X', CLOSE))]).filter(([, ...answers]) => answers.some(one => one !== 'pppp')), []);
});

// Forty values in braces that never end, through the real hook as Codex starts it, which is stopped long before the time the host gives it. Red before
// that: each one was read again with all behind it, twice as long for each one more, and the hook gave no answer.
test('many values that never end are read in time by the real hook', t => {
  const { repo, options: { registryOptions: { home } } } = context(t); const values = '${a{$}'.repeat(40);
  const run = command => spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'toolkit-codex-helper-hook.cjs')], { cwd: repo, env: { ...process.env, HOME: home, USERPROFILE: home }, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', timeout: 90000, windowsHide: true });
  const answers = [`echo "${values}"`, `echo "${values}${'}'.repeat(40)}"`, `echo "${values}"; gh api -X PUT repos/o/r/pulls/5/merge`].map(command => { const { error, status, stderr } = run(command); return [error?.code ?? 'ended', status, /may merge|merge/.test(stderr)]; });
  assert.deepEqual(answers, [['ended', 0, false], ['ended', 0, false], ['ended', 2, true]]);
});

// Many printed scripts cost no more than their length: those of one reading share the list of the commands around them. Red before that:
// a list was copied for each, so 8,000 of them took over eight seconds.
test('the scripts of one reading share the commands around them', () => {
  const { executableCommands, readingContext } = require('../scripts/toolkit-shell-call.cjs');
  const text = Array.from({ length: 50 }, (_, at) => `echo 'gh pr view ${at}' | sh`).join('\n');
  const outers = [...textsRun([text], 'posix', (one, how) => executableCommands(one, 0, readingContext('posix', how)))].filter(({ outer }) => outer.length).map(({ outer }) => outer);
  assert.equal(outers.length, 50); assert.equal(new Set(outers).size, 1);
});
