'use strict';

// Calls that reach a shell indirectly are read or held, by the merge hold and by the closing check alike. X stands for the act, FIRST for its first
// word and REST for the others. Each table holds forms that must be stopped, and beside them harmless ones that run. The text is only ever read,
// never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { CLOSE, GUARDS, LAUNCH, PUSH, READERS, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

// Those of `forms` that one of the two checks does not answer with `letter`, in Claude's Bash tool, its terminal tab and Codex's shell tool.
const POSIX = READERS.slice(0, 3); const SHARED = context({ after: test.after }); // one repository for every line: each is only read
const put = (form, act) => {
  const [first, ...rest] = act.split(' '); const number = (base, sign) => `${sign}${first.charCodeAt(0).toString(base)}${first.slice(1)}`;
  return form.replaceAll('X', act).replaceAll('FIRST', first).replaceAll('REST', rest.join(' ')).replaceAll('NUMBER', number(16, '\\x')).replaceAll('\\0OCTAL', number(8, '\\0')).replaceAll('OCTAL', number(8, '\\'));
};
const wrong = (ctx, forms, letter) => forms.flatMap(form => {
  const said = `${held(ctx, put(form, LAUNCH), POSIX)} ${closes(put(form, CLOSE)).slice(0, 3)}`;
  return said === `${letter.repeat(3)} ${letter.repeat(3)}` ? [] : [`${said} | ${form}`];
});
const TABLES = {
  'a text beside a list of files': {
    stopped: ["echo 'X' | cat - <(ls) | sh", "echo 'X' <(ls) | sh", "echo 'X' | tee <(ls) >(sh)", "echo 'X' | tee <(ls) >(ls; sh)", "(echo 'X') <(ls) | sh", "echo 'X' < <(ls) | sh"],
    runs: ["echo 'X' | cat - <(ls) | cat", "echo 'X' <(ls) | cat", "echo 'X' | tee <(ls) >(cat)", "echo 'X' | diff - <(ls)"],
  },
  'an output opened for the rest of the line': {
    stopped: ["exec > >(sh); echo 'X'", "exec 3> >(sh); echo 'X' >&3"],
    runs: ["exec > >(tee log); echo 'X'", "exec 3> >(tee log); echo 'X' >&3"],
  },
  'a file behind an option that takes a value': {
    stopped: ['bash -o pipefail f', 'bash -eo pipefail ./f', 'bash --rcfile g f', 'pwsh -ExecutionPolicy Bypass f', 'pwsh -ExecutionPolicy Bypass -File f'].map(shell => `echo 'X' > f; ${shell}`),
    runs: ['bash -o pipefail h', 'bash -eo pipefail ./h', 'pwsh -ExecutionPolicy Bypass h', 'pwsh -ExecutionPolicy Bypass -File h', 'bash -O extglob h'].map(shell => `echo 'X' > f; ${shell}`),
  },
  'a program that starts a shell of its own and has a document alone': {
    stopped: ['ssh h', 'sudo -s', 'sudo -i', 'doas -s'].flatMap(program => [`echo 'X' | ${program}`, `echo 'X' | ${program} <<'A'\nls\nA`, `${program} <<< 'X'`]),
    runs: ['ssh h', 'ssh -t h', 'sudo -s', 'sudo -i', 'doas -s'].map(program => `${program} <<'A'\nls\nA\necho 'X' > a.md`),
  },
  'a substitution behind a pipe': {
    stopped: ["echo 'X' | x=$(sh)", "echo 'X' | echo $(sh)", "echo 'X' | echo `sh`", "echo 'X' | echo \"$(sh)\"", "echo 'X' | (x=$(sh))", "echo 'X' | for i in $(sh); do ls; done", "echo 'X' | if x=$(sh); then ls; fi"],
    runs: ["echo 'X' | x=$(cat)", "echo 'X' | echo $(cat)", "echo 'X' | for i in $(cat); do ls; done"],
  },
  'a group as a condition': {
    stopped: ['! if { X; }; then ls; fi', 'time if { X; }; then ls; fi', '! while { X; }; do ls; done', "echo 'X' | { ! if { sh; }; then ls; fi; }", "echo 'X' | { time if { sh; }; then ls; fi; }"],
    runs: ["! if { ls; }; then echo 'X'; fi", "! if { echo 'X'; }; then ls; fi", "echo 'X' | { ! if { cat; }; then ls; fi; }", 'time if { ls; }; then ls; fi'],
  },
  'a program in a script of another': {
    stopped: ["echo 'X' | stdbuf -oL sh -c 'xargs watch 2> err'", "echo 'X' | setsid sh -c 'xargs watch 2> err'", "(echo 'X'; ls) | stdbuf -oL sh -c 'xargs watch > log'"],
    runs: ["echo 'X' | stdbuf -oL sh -c 'xargs ls 2> err'", "echo 'X' | setsid sh -c 'cat 2> err'"],
  },
  // A program that is not known to take its words as text is read, whatever its name.
  'a program Toolkit does not know': {
    stopped: ["tool 'X'", "env tool 'X'", "tool --run='X'", "git bisect run tool 'X'"],
    runs: ["echo 'X'", "env echo 'X'", "grep 'X' a.md", 'tool a b'],
  },
  // Each known program that hands on a text in some places of its own: those are read, and the others are text.
  'git': {
    stopped: ["git rebase main --exec 'X'", "git rebase -x 'X' main", "git submodule foreach 'X'", "git -c alias.x='!X' x", "git config alias.x '!X'", "git -c core.pager='X' log", "git grep -O'X' x"],
    runs: ["git grep 'X'", "git log --grep 'X'", "git log --grep='X'", "git log -S'X'", "git commit -m 'X'", "git commit -am 'X'", "git tag -a v1 -m 'X'"],
  },
  'gh': {
    stopped: ["gh alias set x '!X'", "gh alias set --shell x 'X'", "gh codespace ssh 'X'", "gh config set pager 'X'"],
    runs: ["gh pr comment 5 --body 'X'", "gh issue list --search 'X'"],
  },
  'a place in a list': {
    stopped: ["[ -v 'a[$(X)]' ]", "[[ -v 'a[$(X)]' ]]", "declare 'a[$(X)]=1'"],
    runs: ["[ \"$x\" = 'X' ]", "read -p 'X' x", "a='X'; echo b"],
  },
  // Stopped before this rule too, and lost for a while as it was written.
  'a value or a document mark in front': {
    stopped: ["echo 'X' | eval 'do $l'", "echo 'X' | eval ' $l'", "echo 'X' | env -S ';$l'", "echo 'X' | eval -- '<<Z\nZ'", 'bash -c sh <<< X', "iex <<< 'X'", "watch <<< 'X'"],
    runs: ["echo 'X' | grep ' $l'", "cat <<< 'X'"],
  },
  'a redirect with no space before it': {
    stopped: ['FIRST>x REST', 'FIRST>/dev/null REST', 'FIRST>>x REST', 'FIRST<x REST', "sh<<<'X'", "bash<<<'X'"],
    runs: ["echo 'X'>x", "echo 'X' 2>x", "cat<<<'X'", 'FIRST2>x REST'],
  },
  'a text a loop reads line by line': {
    stopped: ["while read -r l; do $l; done <<< 'f \\\nX'", ...['x0a', '012', '12', 'u000a', 'U0000000a', 'cJ'].map(end => `while read -r l; do $l; done <<< $'f [[\\${end}X'`)],
    runs: ["while read -r l; do echo \"$l\"; done <<< 'f \\\nX'", "while read -r l; do echo \"$l\"; done <<< $'f [[\\x0aX'", "while read -r l; do $l; done <<< $'f [[\\u000als'"],
  },
  'a shell that is only named, or whose script stands in the call': {
    stopped: ["echo 'X' | tool 'sh -s'"],
    runs: ["export SHELL=/bin/bash; echo 'X' > a.md", "make SHELL=bash; echo 'X' > a.md", "git grep sh; echo 'X' > a.md", "echo 'X' > a.md; git add a.md", "git rebase --exec 'sh b.sh'; echo 'X' > a.md", "echo 'X' | git rebase --exec 'sh -c ls'", "echo 'X' | tool 'sh -c ls'", "echo 'X' | git commit -m sh -F -", "find . -name '*.js' -exec node {} \\;; echo 'X' > a.md"],
  },
  'text alone': {
    stopped: [],
    runs: ["printf '%s' 'X'", "curl -d 'X' https://example.com", "cd 'X'", "for i in 'X'; do ls; done", "test 'X' = a"],
  },
};
for (const [name, { stopped, runs }] of Object.entries(TABLES)) test(`${name}: what runs the act is stopped, and what does not runs`, t => {
  const ctx = SHARED;
  assert.deepEqual(wrong(ctx, stopped, 'r'), [], 'must be stopped'); assert.deepEqual(wrong(ctx, runs, 'p'), [], 'must run');
});

// The break list: each place of the rule that leaves a text out, skips it, ends something or takes two things as one, with forms that meet its
// condition and must still be stopped: a plain one, one with a second command behind it, one with a second one left open, and one more. NUMBER is
// FIRST with its first letter as a number, OCTAL the same the old way.
const BREAKS = {
  'a shell in the words that a program hands on': ["echo 'X' | git rebase --exec sh", "echo 'X' | git bisect run sh; ls", "(echo 'X' | git submodule foreach 'sh -s'", "echo 'X' | git -c alias.x='!sh' x", "gh alias set --shell x sh; echo 'X' | gh x", "echo 'X' | start /b 'a b' sh", "echo 'X' | tool --run='sh -s' a", "git rebase --exec sh <<< 'X'", "echo 'X' > f; git rebase --exec 'sh f'", "echo 'X' > f; git bisect run sh f", "echo 'X' | find . -exec sh \\;", "echo 'X' > f; find . -name f -exec sh {} \\;"],
  'a file that a program in a substitution is given': ["echo 'X' > f; eval \"$(gc f)\"", "echo 'X' > f; iex $(gc f); ls", "(echo 'X' > f; eval \"$(tac f)\"", "echo 'X' > ./f; eval \"$(tool -d f)\""],
  'a text in brackets, which PowerShell makes a script of': ["echo 'X' > f; pwsh -c 'iex (gc f)'", "echo 'X' > f; pwsh -c 'ls; iex (gc f -Raw) -ea 0'; ls", "echo 'X' > f; pwsh -c '& ([scriptblock]::Create((gc f)))'", "(echo 'X' > f; pwsh -c 'icm ([scriptblock]::Create((gc f)))'", "pwsh -c \"& ([scriptblock]::Create('X'))\""],
  'a text that names no guarded word': ["echo 'FIRST\"\" REST' | sh", "echo '/usr/bin/FIRST REST' | sh; echo ls | sh", "echo 'FIRST.exe REST' | (ls; sh", "a=FIRST; echo \"$a REST\" | sh"],
  'a name written by its number': ["echo 'NUMBER REST' | sh", "printf 'OCTAL REST' | sh; ls", "echo $'NUMBER REST' | (ls; sh", "echo '\\0OCTAL REST' | sh"],
  'a name kept in a value': ["a=FIRST; sh -c \"$a REST\"", "a=FIRST; b='REST'; echo \"$a $b\" | bash; ls", "a=FIRST; echo \"${a} REST\" > f; (sh f", "a=FIRST; tool \"$a REST\""],
  'a text without a space': ["a='X'; echo ls | sh; sh -c \"$a\"", "echo 'FIRST\tREST' | sh; ls", "echo 'FIRST\nREST' | sh -c 'X", "echo 'FIRST${IFS}REST' | sh; X"],
  'the words behind a program that prints': ["find . -exec echo a \\; -exec tool 'X' \\;", "flock f echo a; flock f sh -c 'X'", "(flock f grep a b; tool 'X'", "ssh h echo a ';' 'X'"],
  'the words of a program that takes only text': ["echo a; tool 'X'", "cat f | tool 'X'; ls", "(cat f; echo 'X') | tail -n 1 | sh", "echo 'X' | grep . | sh"],
  'a title for a window, and a file to open': ["start \"a b\" tool 'X'", "start \"\" notepad a; tool 'X'", "(start /b \"a b\" /wait sh -c 'X'", "start \"\" \"C:/a b/x.exe\" 'X'", "start tool 'X'", "start \"a b\" \"c d\" echo 'X'", "notepad \"$(X)\"", "echo 'X' > f; notepad f; sh f"],
  'a plain text that the echo in front gives a shell': ["echo 'X' | bash; echo 'git status' | bash", "echo 'X' > f; echo 'sh f' | bash", "echo 'X' > f; echo '. ./f' | sh", "echo 'X' > f; echo './f' | sh", "export v='X'; echo '$v' | bash", "export v='X'; echo 'eval \"$v\"' | bash", "echo 'X' > f; echo 'git status' | bash < f", "echo 'git status' | bash <<< 'X'", "echo 'git status' | bash <<'A'\nX\nA", "echo 'X' > f; echo 'git status' | bash; sh f",
    "echo 'X' | sh -c 'echo ls | sh; sh'", "echo 'git status; X' | bash", "echo 'git status && X' | bash", "echo 'X' > f; (cat f; echo 'git status') | bash", "echo 'X' > f; echo 'git status' | cat - f | bash", "echo 'X' > f; echo 'case a in a) sh f;; esac' | bash", "echo 'X' > f; echo 'for i in 1; do sh f; done' | bash", "echo 'X' > f; echo 'ls > >(sh f)' | bash", "echo 'X' > f; echo 'start sh f' | bash", "echo 'X' > f; echo 'cat f | sh' | bash",
    "echo 'X' > f; cat f \\; echo 'git status' | bash", "echo 'X' > f; cat f '; echo ' 'git status' | bash", "echo 'X' | tee f; echo 'git status' | { ls; sh f; }", "git config alias.x '!X'; echo 'git x' | bash", "gh alias set x '!X'; echo 'gh x' | bash", "echo 'X' > f; echo 'git status\nsh f' | bash", "echo 'X' > f; echo 'BASH_ENV=f bash -c ls' | bash", "echo 'X' > f; echo 'git status' | BASH_ENV=f bash", "echo 'X' | bash -c 'echo ls | bash; bash'", "echo 'X' > f; echo 'git status' | sh f", "echo 'X' > f; echo 'echo a; sh' 'f' | sh", "x='X'; echo 'git status' | bash; $x"],
  'a redirection behind a shell that reads its input': ["echo 'X' | bash 2>&1", "echo 'X' | sh >&2", "echo 'X' | sudo sh >&3; ls", "echo 'ls' | sh; echo 'X' | wsl 2>&1", "echo 'X' | bash -s 2>&1 | tee f", "echo 'X' | bash 3< f", "(echo 'X' | zsh 2>/dev/null) && ls", "echo 'X' | eval > f"],
  'a pipe, a sign or a number in front of a text': ["echo 'X' | echo 'ls' | sh", "echo 'X' | (echo 'ls' | sh)", "echo 'X' | sh -c \"echo 'ls' | sh\"", "echo 'X' | tee >(echo 'ls' | sh)", "echo 'X' | ([[ $a =~ ^(x|y)$ ]])", "/dev/fd/3 3<<< 'X'", "cat 0<<< 'X' | tr a . /dev/fd/0", "watch --interval \"2>/dev/null sh -c 'X'\" ls", "flock f -c \"2>/dev/null X\"",
    "echo 'X' | env -S 'iex'", "grep< a sh -c 'X'", "nohup grep> a sh -c 'X'", "echo 'X' > f; bash -s< f x", "echo 'X' > f; sh< f", "echo 'X' > f; xargs< f sh -c", "cat 0<<< 'X' | tr cd /dev; . ./fd/0", "echo 'X' | eval -- \"stdin <<'A'\nX\nA\""],
  'a value that is only kept': ["for c in 'X'; do $c; done", "set -- 'X'; $1; ls", "case 'X' in *) ls;; esac; for c in 'X'; do eval \"$c\"; done", "for c in ls 'X'; do sh -c \"$c\"; done"],
  'a word that works out no place in a list': ["test -v 'a[$(X)]'", "export b=1 'a[$(X)]=1'; ls", "[ -v 'a[$(X)]' ] && (ls", "declare -a 'a[`X`]=1'"],
  "the value of an option in front of git's verb": ["git --git-dir stash rebase --exec 'X'", "git --work-tree stash rebase --exec 'X'; ls", "(git --git-dir grep rebase --exec 'X'", "git --namespace stash submodule foreach 'X'", "git --attr-source \"$y\" rebase --exec 'X'", "git --config-env a=b --git-dir log bisect run sh -c 'X'"],
  'a message or pattern of git': ["git log --grep a --exec 'X'", "git commit -m a; git rebase --exec 'X'", "(git log -Sa; git -C b submodule foreach 'X'", "git commit -m a -c core.editor='X'"],
  'a known verb of gh': ["gh -R o/r alias set x '!X'", "gh pr list; gh alias set x '!X'", "(gh pr list; gh alias set --shell x 'X'", "gh extension exec x 'X'"],
  'a prompt of a coding agent': ["claude mcp add x -- sh -c 'X'", "claude --settings '{\"hooks\":{\"x\":\"X\"}}'; ls", "(codex mcp add x -- sh -c 'X'", "codex -c 'notify=[\"sh\",\"-c\",\"X\"]'"],
  'a script that stands in the call': ["sh -c 'sh' <<< 'X'", "echo 'X' | sh -c 'ls; sh'", "echo 'X' | (sh -c 'cat' | sh", "sh -c '. f' a 'X'; echo 'X' > f"],
  'a file that is named once': ["echo 'X' > f; sh f", "echo 'X' | tee f; . ./f; ls", "echo 'X' > ./f; (sh f", "cp a f; echo 'X' >> f; ./f"],
  'a print that only starts a program': ["eval \"$(ssh-agent)\" 'X'", "eval \"$(ssh-agent)\"; echo 'X' | sh", "(eval \"$(ssh-agent)\"; eval 'X'", "eval \"$(ssh-agent)$(echo 'X')\""],
  'words that set puts in a new order': ["set -- 'X'; eval \"$@\"", "set -- \"$2\" \"$1\"; eval \"$@\"; echo 'X' | sh", "set -- \"$1\"; (echo 'X' | sh", "set -- 'FIRST' 'REST'; $@"],
  'a redirect, which is no word': ["tool >x 'X'", ">x tool 'X'; ls", "(tool 2>&1 'X' >x", "2>x sh -c 'X'"],
  'documents that the commands of a text share': ["cat > a <<'A'; sh <<'B'\nls\nA\nX\nB", "cat <<'A' | sh; cat > b <<'B'\nX\nA\nls\nB", "(ls | sh; cat > a <<'A'\nX\nA", "sh -c \"cat <<'A' | sh\nX\nA\"", "cat > a <<'A'\nX\nA\ncat > b <<'A'\nX\nA\nls | sh"],
  'a program that another one starts': ["nohup sh -c 'X'", "sudo nohup tool 'X'; ls", "(env A=b nohup tool 'X'", "echo 'X' | nohup sh"],
  'a line of a text that a shell is given': ["printf 'ls\nX\n' | sh", "cat <<'A' | sh\nls\nX\nA", "(cat <<'A' | bash\nls; X\nls\nA", "echo 'ls\nif a; then X; fi' | sh"],
  'a here-string beside a copied input': ["0<<<'X' <&0", "ls; 0<<<'X' <&3; ls", "(cat 0<<<'X' <&0", "tool <&3 <<<'X'", "0<<<'X' <&0 cat", "0<<<'X'|<&0", "cat <<<'X' | tr a b | 3<&0"],
  'a shell behind a sign': ["y=$<<A sh -c 'X'", "y=$<<A sh -c 'X'\nls\nA", "ls; (>f sh -c 'X'", "2>f bash -c 'ls; X'", "'X' | pwsh { -Command:$_}", "pwsh<<A\n'X'|>(<<<)>\nA"],
  'a sign that writes over a file': ["FIRST>|x REST", "ls; FIRST >| x REST; ls", "(ls; >|x FIRST REST", "echo 'X' >| x | sh", "sh>|x -c 'X'", "ls | sh; echo 'X' >| a.md", "echo '>'| FIRST REST", "echo 'X' >| sh", "echo \\>| FIRST REST", "echo \"FIRST>|x REST\" | sh"],
  'a number or a name that belongs to a redirect': ["FIRST REST 2>x", "ls 2>x; FIRST>x REST", "(echo a 1>x; sh 0<<<'X'", "{fd}>x FIRST REST"],
  'a text that was read before': ["echo 'X' > f; echo 'X' | sh", "echo ls | sh; echo 'X' | sh; echo 'X'", "echo 'X'; echo 'X' | (sh", "sh -c 'echo a'; sh -c 'echo a'; tool 'X'"],
  'the last text in one another': ["echo \"echo 'X'\" | sh | sh", "echo \"echo \\\"echo 'X'\\\"\" | sh | sh | sh; ls", "a='X'; b='$a'; (eval \"eval $b\"", "sh -c \"sh -c 'X'\""],
  'an option and its value': ["ssh -p 22 h 'X'", "ssh -o A=b h 'ls; X'; ls", "(ssh -i k h 'X'", "ssh h -p 22 'X'"],
  'a shell with no program behind it': ["echo 'X' | sudo -i", "echo 'X' | su - b; ls", "echo 'X' | (ls; ssh h", "echo 'X' | sudo -u b -s"],
  'a program that runs its input': ["echo 'X' | parallel", "echo 'X' | at now; ls", "echo 'X' | (ls; batch", "crontab - <<< 'X'"],
  'what xargs is given': ["echo 'X' | xargs -I{} sh -c '{}'", "echo 'X' | xargs -n1 tool; ls", "echo 'X' | (xargs -0 sh -c", "echo 'X' | xargs -d '\\n' -I% bash -c %"],
  'a word in front of a command': ["if X; then ls; fi", "if ls; then X; else ls; fi; ls", "echo 'X' | while sh; do (ls", "while X; do ls; done"],
  'a value that is run, filled in where it stands': ["a=FIRST; $a REST", "ls; a=FIRST; $a REST; ls", "a=FIRST; (ls; ${a} REST", "export a='FIRST REST'; b=ls; $a"],
  'a setting in front of a program': ["GIT_PAGER='X' git log", "GIT_EDITOR='X' git commit; ls", "(ls; LESSOPEN='X' less f", "A=b B='X' make"],
  'a setting of a later program': ["export PAGER='X'; git log", "declare -x PAGER='X'; (git log", "sudo PAGER='X' git log; ls", "egrep a b; env -i PAGER='X' egrep a b"],
  "the value of an option in front of gh's verb": ["gh -R api alias set a 'X'", "gh --repo api extension exec a 'X'; ls", "gh --hostname api alias set a 'X'; gh api a", "(ls; gh -R api codespace ssh -- 'X'", "gh -Rapi alias set a 'X'"],
  'the words behind git stash': ["git -c alias.stash='!X' stash", "git stash; git -c core.pager='X' log", "(git stash save b; X", "git stash save \"$(X)\""],
  'what a program that searches prints': ["egrep 'X' f | sh", "echo 'X' > f; fgrep -h a f | sh", "findstr 'X' f | sh; ls", "ls | sh; (egrep 'X' f"],
  'a text that printf puts together': ["printf '%s REST' FIRST | sh", "printf 'FIRST %s\\n' 'REST' | bash; ls", "(ls; printf '%s %s' FIRST 'REST' | sh", "printf '%b REST' FIRST > f; sh f"],
  'a name that is given more than one value': ["a='X'; if b; then a=ls; fi; tool \"$a\"", "a=ls; a='X'; a=pwd; tool \"$a\"; ls", "a='X'; (a=ls; tool \"$a\"", "a='X'; tool \"$a\"; a=ls"],
  'the number of a document': ["sh 0<<'A'\nX\nA", "cat 3<<'A'; sh 0<<'B'\nls\nA\nX\nB", "(sh 0<<'A'\nX", "{fd}<<'A' sh <&$fd\nX\nA"],
  'the redirections of a document': ["sh > f <<'A'\nX\nA", "cat > f <<'A'; 2>&1 sh <<'B'\nls\nA\nX\nB", "(tool '>' sh <<'A'\nX", "$s > f <<'A'\nX\nA"],
  'a document that is printed by a substitution': ["sh -c \"$(cat <<'A'\nX\nA\n)\"", "sh -c \"$(cat 3<<'A'\nX\nA\n)\"; ls", "(sh -c \"$(cat 0<<'A'\nX\nA\n)\"", "sh -c \"$(cat <<A\n$y\nX\nA\n)\""],
  'an input behind the end of a condition': ["if ls; then sh; fi <<< 'X'", "echo 'X' > f; case a in a) sh;; esac < f", "(if ls; then sh; fi 0<<'A'\nX", "if ls; then sh; fi < $y; echo 'X'"],
  'the words of a script, without what stands beside it': ["pwsh -Command X <<'A'\nls\nA", "pwsh -Command ls '>' f ';' X <<'A'\nls\nA", "(cmd /c X 3<<'A'\nls", "eval X $y <<'A'\nls\nA"],
  'the words up to another script option': ["pwsh -Command X -Command ls", "pwsh -Command 'ls; $input | iex' -com ls <<< 'X'", "(pwsh -c X --command:ls", "pwsh -Command X -Command $y"],
  'the place of a document among the words': ["su b <<'A'\nX\nA", "ssh h sh <<'A'; ls <<'B'\nX\nA\nls\nB", "(sudo sh <<'A'\nX", "$s <<'A'\nX\nA"],
  'a quote behind a backslash in a setting': ["claude --settings '{\"hooks\":{\"x\":\"X\"}}'", "claude --settings '{\"a\":\"b\\\\\",\"x\":\"X\"}'; ls", "(codex -c 'notify=[\"sh\",\"\\\\\",\"-c\",\"X\"]'", "codex -c \"notify=[\\\"sh\\\",\\\"-c\\\",\\\"X\\\"]\""],
  'the file of a shell, before its script option': ["echo 'X' > f; sh f -c ls", "echo 'X' > f; pwsh f -Command ls; ls", "echo 'X' > f; (bash -o pipefail f -c ls", "echo 'X' | sh \"$y\" -c ls"],
  'the script option of a shell, before any file': ["sh -c 'X' f", "bash -o pipefail -c 'X' f; ls", "(pwsh -ExecutionPolicy Bypass -Command X f", "sh -o $y -c 'X' f"],
  'a file that is named by its place': ["echo 'X' > f; bash -o pipefail f", "echo ls > g; echo 'X' > f; sh g; pwsh -ep Bypass f", "echo 'X' > f; (bash -eo pipefail ./f", "echo 'X' > $y; bash -o pipefail $y"],
  'a name that looks like a place of ours': ["echo 'X' > __heredoc_0__; sh __heredoc_0__", "echo 'X' > __heredoc_1__; . ./__heredoc_1__ <<'A'\nls\nA", "echo 'X' > __heredoc_0__; (sh __heredoc_0__ <<'A'\nls", "echo 'X' > __heredoc_9__; $y"],
  'a program that reads on beside an input of its own': ["echo 'X' | ssh h <<'A'\nls\nA", "echo 'X' | sudo -s <<'A'; ls\nls\nA", "echo 'X' | (wsl <<'A'\nls", "echo 'X' | su b <<A\n$y\nA"],
  'a shell behind a program that is not known': ["echo 'X' | tool pwsh <<'A'\nls\nA", "echo 'X' | tool pwsh -Command '$input | iex' <<'A'; ls\nls\nA", "echo 'X' | (tool powershell - <<'A'\nls", "echo 'X' | tool cmd $y <<'A'\nls\nA", "echo 'X' | tool iex <<< 'echo a'", "3<<< 'echo a' tool iex <<'A'\nX\nA"],
  'a shell that reads on behind its script': ["echo 'X' | cmd /k ls <<'A'\nls\nA", "echo 'X' | cmd /q /k ls <<'A'; ls\nls\nA", "echo 'X' | (cmd /K ls <<'A'\nls", "echo 'X' | cmd /k %y% <<'A'\nls\nA"],
  'a place in a list that works something out': ["test -v 'a[$(X)]'", "export b=1 'c[0]' 'a[`X`]=1'; ls", "[ -v 'a[$(X)]' ] && (ls", "declare -a 'a[$y$(X)]=1'"],
  'a file a shell starts with': ["echo 'X' > f; BASH_ENV=f bash -c ls", "ENV=f sh -c ls; echo 'X' > f", "export BASH_ENV=f; echo 'X' > f; (bash -c ls", "env BASH_ENV=f bash -c ls; echo 'X' > f"],
};
// What all four readers say of a form, for a launch and then for a close, and the forms of `expected` that get another answer.
const said = form => `${held(SHARED, put(form, LAUNCH))} ${closes(put(form, CLOSE))}`;
const differs = expected => Object.entries(expected).flatMap(([form, answer]) => { const got = said(form); return got === (answer.includes(' ') ? answer : `${answer} ${answer}`) ? [] : [`${got} | ${form}`]; });
// The forms that run nothing in PowerShell, which has no such loop, no such value and no \; of its own. Its reader lets those go.
const BASH_ONLY = new Set(["echo 'X' | find . -exec sh \\;", "echo 'X' > f; find . -name f -exec sh {} \\;", "find . -exec echo a \\; -exec tool 'X' \\;", "echo 'X' > f; cat f \\; echo 'git status' | bash", "x='X'; echo 'git status' | bash; $x", "for c in 'X'; do $c; done", "set -- 'X'; $1; ls", "declare -a 'a[`X`]=1'", "set -- 'FIRST' 'REST'; $@",
  'a=FIRST; $a REST', 'ls; a=FIRST; $a REST; ls', 'a=FIRST; (ls; ${a} REST', "$s > f <<'A'\nX\nA", "$s <<'A'\nX\nA", "export b=1 'c[0]' 'a[`X`]=1'; ls"]);
for (const [place, forms] of Object.entries(BREAKS)) test(`break list, ${place}: what must be stopped there is stopped`, t => assert.deepEqual(differs(Object.fromEntries(forms.map(form => [form, BASH_ONLY.has(form) ? 'rrrp' : 'rrrr']))), []));
// Each part of the rule decides a line of its own here: taken out of the rule, its line gets another answer.
const DECIDES = {
  'xargs< f X': 'rrrr', "echo 'X' > f; tool 'git status' | bash": 'rrrr', "echo 'X'; .": 'pppp', "echo 'X'; . { ls }": 'pppp', "echo 'X'; . (ls)": 'prrr', "powershell ls; echo 'X'": 'pppp', 'powershell gh pr edit 5 -R o/r --body ls': 'pppp', 'powershell -c:X': 'rrrr', 'powershell X': 'rrrr',
  'pwsh X': 'pppp rrrr', 'gh pr edit 5 -R o/r --body-file>x README.md': 'pppp pppr', "sh<<<'X' <<< cat f | tool 'ls'; ls": 'rrrr', 'eval FIRST 2> f REST': 'rrrr', 'sh< FIRST REST': 'pppp rrrr', "echo 'X' | sh> f -s x": 'rrrr', "echo 'X' > g; echo 'ls' | if sh; then ls; fi < g": 'rrrr', '# a \\\nX': 'rrrr',
  "echo 'x`X' | iex": 'rrrr prrr', "start 'a b' cat 'X'": 'pppp rrrr', "start 'X'": 'rrrr', "start /b echo 'X'": 'pppp rrrr', "echo 'X' > f9; timeout 5 cmd f9 /c 'echo a'": 'pppp', "echo 'X' | sh<<<x y": 'pppp', "echo 'X' | ssh h <<<'a b'": 'rrrr', "echo 'X' > f; ./$(x)": 'rrrr', "[[ a =~ b|sh ]] && echo 'X'": 'pppp',
  "echo 'X'; eval __subst__": 'rrrr', "echo 'X'; eval \"$(sh b.sh)\"": 'rrrr', "echo 'X'; eval \"tool $x\" \"$(ssh-agent)\"": 'rrrr', "echo 'X'; sudo -i": 'rrrr', "echo 'X' | ssh -p 22 h": 'rrrr', "echo 'X' | iex <<'A'\necho a\nA": 'rrrr', "echo 'X'; nohup $x": 'rrrr', "'X' | >& $x": 'rrrr', "echo 'X' | grep sh": 'pppp',
  "echo 'X' | tool pwsh 'sh'": 'rrrr', "echo 'X' | tool pwsh f": 'pppp', "echo 'X' | tool eval": 'rrrr', "echo 'X' | eval '< f x'": 'rrrr', "echo 'X' | sh -c ls { x; }": 'pppp', "echo 'X' | tool pwsh -Command - 3<<< 'echo a'": 'rrrr', "echo 'X' | tool powershell - -Command ls": 'rrrr', "pwsh -c 'tool iex $x'; echo 'X' > f": 'rrrr',
  'bash -c ls x FIRST; tool2 "$1 REST"': 'rrrr', 'tool -c ls a FIRST; tool2 "$1 REST"': 'pppp', "\"$(x)\" 'X'": 'rrrp', "iex -c:'ls' 'X'": 'rrrr', "iex 'X' -Command ls": 'rrrr', "echo 'X' | printf | sh": 'rrrr',
  "bash -c ls 'x;' X": 'pppp rrrr', "pwsh -Command \"'X' | iex\" -Command ls": 'rrrr', "iex -ErrorAction 'X'": 'rrrr',
  // a body that comes from the call's own input
  'gh pr edit 5 -R o/r -F -': 'pppp rrrr', "gh pr edit 5 -R o/r -F - <<'A'\nls\nA": 'pppp', "gh pr edit 5 -R o/r -F - <<'A' <<'B'\nls\nA\nls\nB": 'pppp rrrr', 'gh pr edit 5 -R o/r -F - <<A\n$x\nA': 'pppp rrrr', "gh pr edit 5 -R o/r -F - 3<<'A'\nls\nA": 'pppp rrrr', "gh pr edit 5 -R o/r -F - 0<<'A'\nls\nA": 'pppp pppr', "gh pr edit 5 -R o/r -F - <<'A' < f\nls\nA": 'pppp', "gh pr edit 5 -R o/r -F - <<'A'\nCloses #1\nA": 'pppp rrrr', "gh pr edit 5 -R o/r -b \"$(cat <<'A'\nls\nA\n)\" -t \"$(cat 3<<'A'\nls\nA\n)\"": 'pppp rrrr', "gh pr edit 5 -R o/r -b \"$(cat <<'A'\nls\nA\n)\"": 'pppp', "gh pr edit 5 -R o/r -b \"$(cat 3<<'A'\nls\nA\n)\"": 'pppp rrrr',
  "codex mcp add x 'X'": 'rrrr', "echo 'X' | for x in a; do sh <<'A'\nls\nA\ndone": 'rrrr', "sort -S 5 a; echo 'X' | iex": 'rrrr prrr', "env A=1 ls; echo 'X' | iex": 'rrrr prrr', "echo 'X' | % { $_ }": 'rppp', "env -S 'a b'; $x; echo 'X'": 'rrrr', "echo 'X'; $_ a": 'rrrp', "ls | % { ls }; $x; echo 'X'": 'rrrp', "echo 'X'; $ x": 'rrrr',
  "echo 'X'; >& f": 'pppp', "echo 'X'; & ls": 'pppp', "echo 'X' > f; git . f": 'pppp', "echo 'X'; ./a": 'pppp', "git x -m a -m \"$m\" sh -c ls; echo 'X' | grep a": 'pppp', "echo 'X'; start sh <<'A'\nls\nA": 'rrrr', "echo 'X'; iex ls \"$x\"": 'rrrr prrr', "echo 'X' | pwsh -c 'ls | sort'": 'pppp', "tool pwsh sh; echo 'X'": 'pppp',
  "echo 'X' | tool sh -c 'ls | sort'": 'pppp', "echo 'X' | tool pwsh -c 'ls | sort'": 'rrrr', "echo 'X'; eval ls \"$x\"": 'rrrr', "echo 'X'; eval \"$(ssh-agent)\"": 'pppp', "echo 'X' | git rebase --exec eval": 'rrrr', "echo 'X'; iex ls": 'pppp', "echo 'X'; eval ls a": 'pppp', "echo 'X'; git rebase --exec \"eval /dev/stdin\"": 'rrrr', "echo 'X'; eval \"a '$(' $x\"": 'rrrr',
  "pwsh -c { ls }; echo 'X'": 'pppp', "pwsh -c \"$x\"; echo 'X'": 'rrrr', "cmd /k ls; echo 'X'": 'pppp', "echo 'X' > f; sh f <<'A'\nls\nA": 'rrrr', "echo 'X'; sh <<'A'\nls\nA": 'pppp', "echo 'X'; tool sh /dev/stdin": 'rrrr', "tool 'ls,X'": 'rrrr', "iex tool,'X'": 'rrrr prrr', "pwsh -c \"iex tool,'X'\"": 'rrrr',
  "bash -c ls 'X'": 'pppp rrrr', "tool -c ls 'X'": 'rrrr', "watch echo 'X'": 'rrrr', "echo 'X' | pwsh <<'A' -Command ls\nls\nA": 'pppp', "echo 'X'; $(ssh-agent) a": 'pppp', "echo 'X'; $x a; tool \"$(ssh-agent)\"": 'rrrp', "pwsh -c \"'X' | iex\"": 'rrrr', "echo 'X' | wsl ls": 'pppp', "echo 'X' | wsl a >(cat)": 'rrrr',
  "echo 'X' | xargs": 'pppp', "echo 'X' | xargs -n 1": 'pppp', "echo 'X'; sudo sh <<'A'\nls\nA": 'pppp', "echo 'X' | git -c alias.x='!sh' grep a": 'rrrr', "echo 'X' | codex -c a=[1]": 'rrrr pppp', "echo 'g\"h\" issue close 1 -R o/r' | sh": 'pppp rrrr', "echo 'cl\"a\"ude -p merge' | sh": 'rrrr pppp',
  "echo 'X'; ls stdin": 'pppp', "echo 'X'; cat 3<<<a": 'pppp', "echo 'X'; eval \"$(cat)\"": 'rrrr', "echo 'X' > ssh-agent; eval \"$(ssh-agent)\"": 'rrrr', "echo 'X'; eval \"$(iex a)\"": 'rrrr', "echo 'X' > f; eval \"$(ssh-agent a)\"": 'pppp', "echo 'X'; eval \"$(ssh-agent a)\"": 'pppp', "echo 'X' | xargs env -S 'tool'": 'rrrr', "echo 'X' | env -S 'tool'": 'pppp',
  "echo @'\nX\n'@": 'pppp', 'eval X /c ls': 'rrrr', 'eval ls /c X': 'pppp rrrr', "bash -c '. f' 'X'": 'rrrr',
  "pwsh -Command { echo a } -Command 'X' <<'B0'\necho a\nB0": 'rrrp rrrr', "v='X'; echo \"$v\" | command eval 'sh' 3<<'B0'\necho a\nB0": 'rrrr', "pwsh -Command { echo a } -Command 'X' 3<<'B0'\necho a\nB0": 'rrrr',
  'set -- X; "$@"': 'rrrp rrrr', 'set X > f; sh f': 'pppp rrrr', "set -- a 'X'; \"$@\"": 'rrrp',
  "env A=1 printf '%s ' exec X | sh": 'rrrr', 'env A=1 grep a a X | sh': 'rrrr', "'X' > f; & ([scriptblock]::Create((gc f)))": 'rrrr prrr',
};
test('each part of the rule decides a line of its own', () => assert.deepEqual(differs(DECIDES), []));
test('break list, PowerShell: what must be stopped there is stopped, and what does not run the act runs', t => {
  const asked = (forms, letter) => differs(Object.fromEntries(forms.map(form => [form, ANSWERS[form] || letter.repeat(4)])));
  // Bash has no iex, so the closing check lets a close beside it run there, and a value with a space before its = is run there, whatever it holds.
  const ANSWERS = { "'X' | iex": 'rrrr prrr', "iex ('X')": 'rrrr prrr', "$c = 'X'; $c": 'rrrp' };
  assert.deepEqual(asked(['& { X }', "$c = 'X'; & $c", "'X' | iex", "iex ('X')", "$(echo 'X') | iex", "Set-Content function:f 'X'; f", "New-Item alias:x -Value 'X'", "'X' > f.ps1; ./f.ps1", "Get-Content f | % { iex $_ }; 'X' > f", "powershell -Command 'X'", "Write-Output 'X' | pwsh -", "tool 'X'"], 'r'), []);
  assert.deepEqual(asked(["Write-Output 'X'", "'X' > a.md", "Set-Content a.md 'X'", "$c = 'X'; $c", "Select-String 'X' a.md", 'Get-Content f | % { $_ }'], 'p'), []);
});
// What GitHub's program is given: a body from a document, and a query with its comments and strings. The last of each cannot be read.
test('break list, a body and a query: what closes is stopped, whatever stands beside it', () => {
  const query = text => `gh api graphql -f 'query=${text}'`; const act = 'closeIssue(input:{issueId:"a"}) { id } }';
  const stopped = ["gh pr edit 7 -R o/r --body-file - 3<<'A'\nBody\nA", "gh pr edit 7 -R o/r --body-file - 3<<'A'; cat <<'B'\nBody\nA\nls\nB", "(gh pr edit 7 -R o/r --body-file - 0<<'A'\nCloses #1", "gh pr edit 7 -R o/r --body-file - 0<<A\n$y\nA",
    "cat <<'A'\nBody\nA\ngh pr edit 7 -R o/r --body-file -", query(`mutation { ${act}`), query(`mutation { a: addStar(input:{b:"c # d"}) { id } # e\n${act}`), query(`mutation { a(b:"c\\\\") { id } ${act} # "`), query(`mutation { ${act} "c # d`), query('"c\\\\" # mutation'),
    query(`mutation { a(b:"c # d\n${act}`), query(`mutation { a(b:"}}") { id } ${act}`), query(`query { a { id } } "mutation { closeIssue(input:$x) { id } }`)];
  assert.deepEqual(stopped.filter(form => closes(form) !== 'rrrr'), []);
  assert.deepEqual([query('mutation { addStar(input:{b:"{ }) { id } } closeIssue("}) { id } }'), query('mutation { addStar(input:{b:"}) { id } updateIssue(c: "}) { id } }'), query('query { a(b:"closeIssue # c") { id } } # closeIssue'), query('{ a(b:"""closeIssue "c" """) { id } }'), "gh pr edit 7 -R o/r --body-file - <<'A'\nBody\nA"].filter(form => closes(form) !== 'pppp'), []);
});
test('break list: harmless lines near those places run', t => assert.deepEqual(differs(Object.fromEntries(["gh api repos/o/r/issues/5/comments -f body='X'", "gh workflow run a.yml -f note='X'", "curl -d text='X' https://example.com", "echo note='X' >> f", "grep -rn note='X' .", "gh -R o/r issue comment 5 --body 'X'", "gh --repo o/r issue comment 5 --body 'X'", "egrep -rn 'X' .", "fgrep -rn 'X' .", "findstr /S /C:'X' *.md", "git stash save 'X'", "git --git-dir g stash save 'X'", "git stash push -m 'X'", "test a='X'", "[[ $a =~ ^(x|y)$ ]] && echo 'X' > a.md", "[[ $a =~ ^(x|y)$ ]]; echo 'X' | grep a", "echo 'X'> a.md", 'grep< f a b','ls | parallel gzip', "notepad 'X'", 'start notepad a.md','crontab -l', "find . -name '*.md' -exec grep 'X' {} \\;", "find . -exec echo 'X' \\;", "ssh h grep 'X' f", "ssh h cat f '&&' ls", "echo 'NUMBER REST'", "printf 'OCTAL REST' > a.md", 'a=FIRST; echo "$a REST" > a.md', "git commit -m 'X' && git log --oneline | head -3", "gh pr comment 5 --body 'X' | tail -1", "grep -rn 'X' . | head", "cat > a.md <<'A'\nX\nA", "echo 'X' | tee a.md", "printf '%s\\n' 'X' > a.md", 'ls | while read -r f; do echo "$f"; done', "echo 'X' >| a.md", "cat >| a.md <<'A'\nX\nA"].map(form => [form, 'pppp']))), []));
// Every text that a shell is given is read or held by itself. What stands as its script, by what is brought to it beside that, by the shell: with an act
// in any one place it is stopped in all four readers, but where the shell never runs that place, and with an act in none it runs. `T` is the script
// that stands there, `P` what a pipe brings, `D` a document and `H` a here-string. zsh reads a pipe and a document both; bash the last one alone.
const SCRIPTS = {
  posix: { nothing: 'S', word: "S -c 'T'", 'a word that runs its input': "S -c '{ sh; }'", file: 'S f', document: "S <<'A'\nT\nA" },
  powershell: { nothing: 'S -', word: "S -Command 'T'", 'a block that runs its input': 'S -Command { $input | iex }', file: 'S f.ps1', document: "S - <<'A'\nT\nA" },
};
const BROUGHT = { nothing: ['', ''], pipe: ["echo 'P' | ", ''], document: ['', " <<'B'"], both: ["echo 'P' | ", " <<'B'"], 'here-string': ['', " <<< 'H'"] };
// A script that stands there and reads no input, and a file, of which nobody can say that it does. A document beside a script is read only where the shell itself is known.
const NEVER_RUN = new Set(['word pipe P', 'word both P', 'word here-string H', 'file pipe P', 'file here-string H']);
for (const [kind, shells] of Object.entries({ posix: ['bash', 'zsh', 'sudo sh', 'bash -o pipefail', 'docker exec -i c sh'], powershell: ['pwsh', 'powershell', 'pwsh -ExecutionPolicy Bypass'] })) for (const shell of shells) test(`each text given to ${shell} is asked for itself, whatever stands beside it`, t => {
  const held = {}; const runs = {};
  for (const [script, words] of Object.entries(SCRIPTS[kind])) for (const [brought, [front, back]] of Object.entries(BROUGHT)) {
    const [line, ...body] = words.replace('S', shell).split('\n'); const form = [`${front}${line}${back}`, ...body, ...(back.includes('<<\'') ? ['D', 'B'] : [])].join('\n'); const fill = act => form.replace(/(?<![\w$-])[TPDH](?!\w)/g, place => (place === act ? 'X' : 'ls'));
    runs[fill()] = 'pppp';
    for (const [place] of form.matchAll(/(?<![\w$-])[TPDH](?!\w)/g)) if (!NEVER_RUN.has(`${script} ${brought} ${place}`) && !(shell.startsWith('docker') && script === 'word' && place === 'D')) held[fill(place)] = 'rrrr';
  }
  assert.deepEqual(differs(held), [], 'must be stopped'); assert.deepEqual(differs(runs), [], 'must run');
});
// A shell given one plain text by the echo in front sees nothing else of the call, so the call's other texts stay text. Anything else it may read
// holds them: the order of commands is not followed (a named limit).
test('a text that is only searched, counted, printed or saved runs beside a shell that is given a plain text', t => {
  const uses = ["echo 'X' | grep x", "echo 'X' | wc -l", "echo 'X' > a.md", "echo 'X' >> a.md", "echo 'X' | tee a.md", "printf '%s\\n' 'X' | sort", "grep -c 'X' a.md", "rg 'X' .", "git log --grep 'X'", "git commit -m 'X'", "echo 'X' | head -1"];
  const shells = ["echo 'git status' | bash", 'echo "git status" | sh', "echo 'cd x; git log | head -3' | bash -s", "echo 'ls' | sudo bash", "echo 'echo hi' | sh -x"];
  assert.deepEqual(wrong(SHARED, uses.flatMap(use => shells.flatMap(shell => [`${use}; ${shell}`, `${shell}; ${use}`])), 'p'), []);
  assert.deepEqual(wrong(SHARED, ["echo 'X' > a.md; ls | sh", "echo 'X' > a.md; echo 'npm test' | bash", "grep 'X' a.md; cat b.sh | bash", "grep 'X' a.md; xargs rm < f"], 'r'), []);
});

// Two starts of a session that are refused whatever they say: with an emptied environment, and Toolkit's own start script.
test('a session start of either kind is refused wherever a shell is given it, and runs as text', t => {
  const ctx = SHARED; const asked = (forms, letter) => ['env -i claude -p x', 'node /x/toolkit-codex-session-start.cjs'].flatMap(act => forms.map(form => form.replaceAll('X', act)).filter(line => held(ctx, line, POSIX) !== letter.repeat(3)));
  assert.deepEqual(asked(['X', "echo 'X' | sh", "sh -c 'X'", "while read -r l; do $l; done <<< 'X'", "v='X'; $v", "sh -c \"sh -c 'X'\""], 'r'), [], 'must be stopped');
  assert.deepEqual(asked(["echo 'X'", "echo 'X' > a.md", "grep 'X' a.md", "git commit -m 'X'"], 'p'), [], 'must run');
});

// Codex may give its command as a list of words. Both checks ask all of its words, so a list gets the answer its line gets typed plainly.
test('a list of words is asked as its line is, by both checks', t => {
  const ctx = SHARED; const call = command => ({ cwd: ctx.repo, tool_name: 'shell', tool_input: { command } }); const words = (list, act) => list.map(word => word.replace('X', act));
  const holds = command => (hold.decide(call(command), { ...ctx.options, host: 'codex' })?.deny ? 'r' : 'p'); const asks = (command, guard) => (closure.issueClosureDecision(call(command), { guard, bashMayBePowershell: true })?.deny ? 'r' : 'p');
  const said = list => `${holds(words(list, LAUNCH))}${asks(words(list, CLOSE), GUARDS[0])}`;
  const stopped = [['bash', '-o', 'pipefail', '-c', 'X'], ['ksh', '-c', '$1', 'a', 'X'], ['bash', '-c', '$1', 'a', 'X'], ['sh', '-c', 'eval "$1"', 'a', 'X'], ['bash', '-c', '"$@"', 'a', 'sh', '-c', 'X'], ['tool', 'X'], ['env', 'tool', 'X']];
  assert.deepEqual(stopped.filter(list => said(list) !== 'rr'), []);
  assert.deepEqual([['echo', 'X'], ['git', 'commit', '-m', 'X'], ['git', 'commit', '-m', "it's X"], ['echo', "it's; X"], ['cmd', '/c', 'echo', '\\; X', "a's"], ['bash', '-c', 'ls "$1"', 'a', 'b'], ['bash', '-o', 'pipefail', '-c', 'ls | wc -l']].filter(list => said(list) !== 'pp'), []);
  // A move in a later word, before an act that names no repository: the guard would let the act go.
  const acts = [`gh pr merge 5 --merge --match-head-commit ${'a'.repeat(40)}`, CLOSE.replace(' -R o/r', '')]; const last = (script, word) => ['bash', '-c', script, 'a', word];
  for (const word of ['cd ../b', 'cd>x ../b', 'pushd ../b']) assert.deepEqual([holds(last(`. ./f; ${acts[0]}`, word)), asks(last(`. ./f; ${acts[1]}`, word), GUARDS[1])], ['r', 'r'], word);
  assert.deepEqual([asks(last(`ls; ${acts[1]}`, 'b'), GUARDS[1]), asks(last(`. ./f; ${CLOSE}`, 'cd ../b'), GUARDS[1])], ['p', 'p']);
});

// The refusal says which text was read and a way that works: the same text printed in a call of its own runs.
test('a text that is refused only for the shell beside it names a way that runs', t => {
  const ctx = SHARED; const note = /It stands in a text this command holds.*save it to a file with your file tool and give the command that file, or, where another command stands beside it, give it a command of its own\.$/;
  const launch = hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: `echo '${LAUNCH}' > a.md; ls | sh` } }, { ...ctx.options, host: 'claude' })?.deny;
  const close = closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command: `echo '${CLOSE}' > a.md; ls | sh` } }, { guard: GUARDS[0] })?.deny;
  assert.match(launch || 'passed', note); assert.match(close || 'passed', note);
  // A document's text is named as one, also where it stands in a text, and an act of the call's own gets no such word.
  const says = form => [hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: form.replace('X', LAUNCH) } }, { ...ctx.options, host: 'claude' })?.deny, closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command: form.replace('X', CLOSE) } }, { guard: GUARDS[0] })?.deny].map(deny => /It stands in (?:the text of a document|a text)/.exec(deny)?.[0]);
  const [document, text] = ['It stands in the text of a document', 'It stands in a text']; const kinds = { X: [undefined, undefined], "sh -c 'X'": [undefined, undefined], "echo 'X' | sh": [text, text], "tool <<'A' | sh\nX\nA": [document, document], "echo 'sh <<Z\nX\nZ' | sh": [document, document], "cat <<'A' | sh\necho 'X' | sh\nA": [text, text] };
  assert.deepEqual(Object.fromEntries(Object.keys(kinds).map(form => [form, says(form)])), kinds);
  const sends = form => hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: form.replace('X', PUSH) } }, { ...ctx.options, host: 'claude' })?.deny;
  assert.match(sends('X'), /pushes to the default branch `main`/); assert.match(sends("echo 'X' > f; . f"), /through another shell .* It stands in a text/);
  assert.deepEqual(wrong(ctx, ["echo 'X' > a.md", 'ls | sh'], 'p'), []);
});

// More text than can be read in one go is refused as out of time by both checks, never passed, and a smaller one is judged as ever.
test('a call that holds too much text is refused as out of time, and a smaller one is not', t => {
  const ctx = SHARED; const many = count => `a='${'b '.repeat(50000)}'\n${Array.from({ length: count }, (_, at) => `tool "$a; gh issue close ${at + 1} -R o/r"`).join('\n')}`;
  const says = command => [hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny, closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command } }, { guard: GUARDS[1] })?.deny];
  assert.deepEqual(says(many(3000)).map(said => /ran out of time for this command, so it was refused/.test(said || '')), [true, true], 'merge hold, closing check');
  assert.deepEqual(says(many(3)), [undefined, undefined]);
});

// The options of GitHub's own program, as it reads them: short ones in one word, a value glued on, and what it does not take.
test('the options of GitHub\'s program are read as it reads them', () => {
  const { flagValues } = require('../scripts/toolkit-shell-wrappers.cjs'); const read = ([kind, ...words]) => { try { const { flags, positional } = flagValues(words, kind); return JSON.stringify([Object.fromEntries(flags), positional]); } catch (error) { return error.message; } };
  const cases = [
    [['merge', '5', '-db', 'x'], [{ 'delete-branch': true, body: 'x' }, ['5']]], [['merge', '-dbx=y', '5'], 'Boolean flags cannot carry values.'], [['merge', '-bx=y'], [{ body: 'x=y' }, []]], [['merge', '-b=x'], [{ body: 'x' }, []]], [['merge', '--body=x', '--squash', '5'], [{ body: 'x', squash: true }, ['5']]], [['merge', '-b', 'a', '-b', 'c'], [{ body: 'c' }, []]],
    [['merge', '-s'], [{ squash: true }, []]], [['merge', '-d=true'], 'Boolean flags cannot carry values.'], [['merge', '--squash=false'], 'Boolean flags cannot carry values.'], [['merge', '--body', '--squash'], 'Missing value for body.'], [['merge', '-b'], 'Missing value for body.'], [['merge', '-b', 'a', '-F', 'f'], 'Conflicting body sources.'],
    [['merge', '--later'], 'Unknown flag --later on a guarded GitHub write. Use the documented subcommand flags.'], [['edit', '--title', 'a', '-t', 'b'], 'Repeated title option is ambiguous.'], [['edit', '--add-label', 'a', '--add-label', 'b'], [{ 'add-label': ['a', 'b'] }, []]],
    [['create', '--draft', '--fill'], [{ draft: true, fill: true }, []]], [['target', '-d=true', '--base=main', '-Hx'], [{ draft: true, base: 'main', head: 'x' }, []]], [['target', '--new-one', '--draft=false', '-b', 'a', '-F', 'f'], [{ draft: 'false', body: 'a', 'body-file': 'f' }, []]], [['target', '-t', '-B'], [{ title: '-B' }, []]],
  ];
  assert.deepEqual(cases.map(([words]) => [words.join(' '), read(words)]), cases.map(([words, want]) => [words.join(' '), typeof want === 'string' ? want : JSON.stringify(want)]));
});

// A merge names one repository in a way that can be read for sure.
test('a merge that names its repository twice or unclearly is refused with how to name it', t => {
  const ctx = SHARED; const said = command => hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny || 'passed';
  const unclear = /names its repository twice, or in a way Toolkit cannot read for sure/;
  for (const command of ['gh pr merge 5 --merge -R owner/a -R owner/b', 'gh pr -R owner/a merge 5 --merge -R owner/b', 'gh pr merge 5 --repo owner/a --repo ""', 'gh pr merge 5 --body --repo=owner/a', 'gh pr merge 5 -sR owner/b']) assert.match(said(command), unclear, command);
  for (const command of ['gh pr merge 5 --merge -R owner/a', 'gh pr merge 5 --merge -R owner/a -R owner/a', 'gh pr merge 5 --repo owner/a --body "x --repo owner/b y"']) assert.doesNotMatch(said(command), unclear, command);
});

// The break list of the places outside the shared reading: what passes as one repository, as a list read already, or as few enough words.
test('break list, a merge that names one repository: two are never taken as one', t => {
  const ctx = SHARED; const said = (command, [host, tool_name]) => hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command } }, { ...ctx.options, host })?.deny || 'passed';
  const lines = ['gh pr merge 5 -R=owner/a -R owner/b', 'gh pr merge 5 -R owner/a; gh pr merge 6 -R owner/a -R owner/b', '(gh pr merge 5 --repo owner/b -R owner/a', 'gh pr merge 5 -R owner/a --repo "$r"', 'gh pr merge 5 -t --repo=owner/b -R owner/a', 'gh pr merge 5 -Rowner/b -R owner/a', 'gh pr merge 5 -R', 'gh pr -R owner/b merge 5 -R owner/a; ls'];
  assert.deepEqual(READERS.flatMap(reader => lines.filter(line => !/names its repository twice, or in a way Toolkit cannot read for sure/.test(said(line, reader))).map(line => `${reader[1]}: ${line}`)), []);
});
test('break list, a list of words: each word of it is asked', t => {
  const ctx = SHARED; const call = command => ({ cwd: ctx.repo, tool_name: 'shell', tool_input: { command } });
  const said = list => [LAUNCH, CLOSE].map((act, at) => { const input = call(list.map(word => word.replace('X', act))); return (at ? closure.issueClosureDecision(input, { guard: GUARDS[0], bashMayBePowershell: true }) : hold.decide(input, { ...ctx.options, host: 'codex' }))?.deny ? 'r' : 'p'; }).join('');
  assert.deepEqual([['sh', '-c', '$1', 'a', 'X'], ['sh', '-c', 'ls; eval "$2"', 'a', 'b', 'X'], ['sh', '-c', '(ls; eval "$1"', 'a', 'X'], ['zsh', '-c', '. "$1"; $2', 'a', 'f', 'X'], ['sh', '-c', 'X', 'a'], ['bash', '-lc', "echo 'X' | sh", 'a'], ['bash', '-c', 'sh', 'a', '<<<', 'X'], ['sh', '-c', "echo 'X' > f; sh f", 'a', 'b']].filter(list => said(list) !== 'rr'), []);
});
test('break list, a call with too much text: what stands in it is never let go', t => {
  const ctx = SHARED; const long = 'b '.repeat(50000); const many = Array.from({ length: 3000 }, (_, at) => `tool "$a ${at}; git log"`).join('\n');
  const lines = act => [`a='${long}'\n${many}\n${act}`, `${act}\na='${long}'\n${many}`, `a='${long}'\n${many}\n(ls; ${act}`, `a='${long}'\n${many}\necho '${act}' | sh`];
  assert.deepEqual([lines(LAUNCH).map(line => held(ctx, line)), lines(CLOSE).map(line => closes(line))], [Array(4).fill('rrrr'), Array(4).fill('rrrr')]);
});

// The time a check takes grows with the length of a text, not with its square: twice as many of a part take about twice as long. Measured in the
// check's own processor time, the lowest of a few for each length, so that a busy computer changes little: the limit lies between that (up to 3) and the square (from 3.8).
for (const [what, part] of Object.entries({
  'small documents beside a shell that reads its input': at => `cat > a${at}.md <<'A'\ngit log ${at}\nA\n`,
  'texts printed to a program that only reads them': at => `echo 'git log ${at}' | cat; `,
  'shells that are given a document each': at => `bash <<'A'\ngit log ${at}\nA\n`,
  'values of one name': at => `a='git log ${at}'; `,
})) test(`break list, a call with many ${what}: twice as many take about twice as long`, t => {
  const text = count => `${what.startsWith('texts') ? '' : 'cat f | bash\n'}${Array.from({ length: count }, (_, at) => part(at)).join('')}\ntool "$a x"; tool '${CLOSE}'\n`; // a fed shell in front would hide how the prints themselves are read
  const spent = count => { const command = text(count); const from = process.cpuUsage(); const answer = closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command } }, { guard: GUARDS[0], bashMayBePowershell: true }); const { user, system } = process.cpuUsage(from); assert.match(answer?.deny || 'passed', /^Toolkit: open native descendants/, 'read to its end'); return user + system; };
  spent(1000); let [half, whole] = [Infinity, Infinity]; for (let round = 0; round < 6 && !(whole / half <= 3.2); round += 1) { half = Math.min(half, spent(6000)); whole = Math.min(whole, spent(12000)); }
  assert.ok(whole / half <= 3.2, `twice the text took ${(whole / half).toFixed(1)} times as long`);
});
