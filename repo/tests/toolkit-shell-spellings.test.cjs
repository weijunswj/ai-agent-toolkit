'use strict';

// Every check that reads a shell command reads the one the shell will run, whatever way it is spelled: a command given to watch, printed into
// a shell, given to one by a here-string or a file name, behind a redirection or behind another program. The text is only ever read, never run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const guard = require('../scripts/toolkit-attribution-guard.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const { CLOSE, GUARDS, LAUNCH, PUSH, READERS, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

// The break list: every place of the change that skips something, ends something or takes two things as one, with inputs that meet its
// condition and must still be refused, each near a harmless twin (marked: it passes). X is a launch in the first four letters, a close in the
// next four (both of them r refused, p passed, in the order of READERS) and a push to the default branch in the last four, asked of the merge
// hold: before the change, then now. PowerShell has no here-string of bash's kind, so a p stands there. A push from /dev or / is one from no
// repository. A twin's text that names a push beside a shell is refused by the hold as before.
const PLACES = {
  'all the words watch is given are one script': [
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "watch git status"], // passes
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch X"],
    ['pppp pppp pppp', 'pppp pppp pppp', "watch 'git status; ls -l'"], // passes
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch -n 5 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "watch -n 5 'gh pr checks 5'"], // passes
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch -d -n 5 -- X"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch grep 'X' a.md"], // as before
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "watch 'ls -l;' 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "watch 'ls -l;' 'git status'"], // passes
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "watch ls ';' X"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'watch X'"], // passes
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "(watch ls '&&' X"],
    ['pppp pppp pppp', 'pppp pppp pppp', "git commit -m 'watch X'"], // passes
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "watch -n 5 ls; watch -d 'ls;' X"],
    ['pppp pppp pppp', 'pppp pppp pppp', "npm run watch"], // passes
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch 'echo \"X\" | sh'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "gh run watch 5"], // passes
  ],
  'an option of watch and its value are no script': [
    ['rrrr pppp pppp', 'rrrr rrrr rrrr', "watch -n ' 5' 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch -n 'X' ls"], // as before
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch --interval 5 --differences X"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch --interval 'X' ls"], // as before
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch -tx X"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "watch -x sh -c 'ls; X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "watch -n \"$n\" 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "ls; watch -n5 ls; watch -n5 X"],
  ],
  'watch stands behind other words': [
    ['rrrr pppp pppp', 'rrrr rrrr rrrr', "coproc watch -n 5 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "coproc watch -n 5 'git status'"], // passes
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "sudo watch -n 5 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "timeout 5 watch 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "/usr/bin/watch 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "if watch 'X'; then :; fi"],
    ['rrrr pppp pppp', 'rrrr rrrr rrrr', "find . -exec watch 'ls; X' \\;"],
    ['pppp pppp pppp', 'pppp pppp pppp', "find . -exec grep 'watch X' {} \\;"], // passes
  ],
  'a here-string is what stands before a pipe': [
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "cat <<< 'X' | sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "cat <<< 'X' | wc -l"], // passes
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "<<<'X' cat | sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "grep a <<< 'X'"], // passes
    ['pppp rrrr rrrr', 'rrrp rrrr rrrr', "bash -c 'sh' <<< 'X'"],
    ['pppp rrrr rrrr', 'pppp rrrr rrrr', "bash -c 'cat' <<< 'X'"], // passes
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "cat <<< a <<< 'X' | sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "cat <<< 'X' > a.md"], // passes
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "cat 0<<< 'X' | tr a a | bash -s"],
    ['pppp pppp pppp', 'pppp pppp pppp', "read -r a <<< 'X'"], // passes
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "true; cat <<<'X' | tee a >(sh)"],
    ['pppp pppp rrrr', 'rrrp rrrp rrrr', "(cat <<< \"X\" | sh"],
  ],
  'more names of a shell, and of what starts one': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | busybox sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | busybox grep a"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "busybox ash -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "busybox echo 'X'"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | setsid sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | setsid cat"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | rbash"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "rbash -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | tee ash.md"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | ash"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "ash -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'ls' | ash; echo 'X' > a.md"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | fish"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "fish -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "fish -c 'git status'"], // passes
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "wsl X"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "wsl -e X"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "wsl -d Ubuntu -u me -- bash -lc 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "wsl cat a.md"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | wsl -- sh -s"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | stdbuf -oL bash"],
    ['pppp pppp pppp', 'pppp pppp pppp', "stdbuf -oL grep 'X' a.md"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | sudo setsid ash"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "ionice -c 2 -n 7 sh -c 'X'"],
  ],
  'a script printed into a shell is read for a push too': [
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'cd /tmp; X' | ash"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | grep a | cat"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo ok | sh; echo 'X' | fish"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "(echo 'X' | rbash"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'A=b X' | ash"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo \"echo 'X' | ash\" | ash"],
  ],
  'the file of an input is told by its last name': [
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "sh /dev/./stdin <<A\nX\nA"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "cat /dev/./stdin <<'A'\nX\nA"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh /dev/std?n"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "cat > a.md <<'A'\nX\nA\n. ./env.sh"], // passes
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "sh /dev/std?n <<A\nX\nA"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "grep a stdin <<'A'\nX\nA"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', ". -p /dev stdin <<A\nX\nA"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | . -p /dev stdin"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "{ true; . -p /dev stdin\n} <<A\nX\nA"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', ". /dev//stdin <<A\nX\nA"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | . /dev//stdin"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', ". $PWD/../../../dev/stdin <<A\nX\nA"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | bash /dev/../dev/stdin"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "\\. /dev/stdin <<A\nX\nA"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "so\\urce /dev/stdin <<A\nX\nA"],
    ['pppp pppp pppp', 'rrrr rrrr pppp', "cd /dev; . ./stdin <<A\nX\nA"],
    ['pppp pppp pppp', 'rrrr rrrr pppp', "cd /; . dev/stdin <<A\nX\nA"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh /dev/../dev/fd/0"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh /dev/fd/../fd/0"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh //dev//fd//0"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | . /./dev/fd/0"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "echo 'X' | sh /tmp/a/../b.sh"], // passes
  ],
  'a here-string on one command of a group leaves the group its own input': [
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | { cat <<< a; sh; }"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | { cat <<< a; wc -l; }"], // passes
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | (cat <<< a; sh)"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | { <<< a cat; cat <<< b; sh; }"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'git status' | { cat <<< a; sh; }"], // passes
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | { cat <<< a | cat; sh; }"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | { sh -c 'cat' <<< a; sh; }"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | { setsid cat <<< a; setsid sh; }"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | { env -S 'cat' <<< a; sh; }"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "echo 'X' | { cat <<< a >/dev/null; . /dev/stdin; }"],
    ['rrrp rrrp rrrr', 'rrrp rrrp rrrr', "echo 'X' | while read -r a <<< b; do sh; break; done"],
    ['rrrp rrrp pppp', 'rrrp rrrp rrrp', "echo 'X' | { cat <<< a; while read -r l; do $l; done; }"],
  ],
  'a redirection stands anywhere among the words of a command': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "env >f sh -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "env >f grep 'X' a.md"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "nohup >f 2>&1 sh -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', 'nohup >f 2>&1 npm run dev'], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "time >f sh -c 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "nohup setsid >f 2>&1 sh -c 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "stdbuf -oL 2>/dev/null bash -lc 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "env >f watch 'X'"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "timeout 5 <<<'a b' watch 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "sh -c >f 'X'"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "env -S >f 'sh -c' 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "<<< a command >f bash -lc 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "! <f nohup <f sh -c 'X' <f"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "if >f timeout 5 &>f env -S 'sh -c' 'X' <<< a; then :; fi"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "xargs >f sh -c 'X'"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "env <<A sh -c 'X'\nq\nA"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "if env > 'a b' sh -c 'X'; then :; fi"],
    ['pppp pppp pppp', 'pppp pppp pppp', "git commit >f -m 'X'"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', "echo '>f' 'X'"], // passes
  ],
  'the words of wsl are one script, and alone it is a shell': [
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "wsl echo a ';' X"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "wsl -- git status '&&' X"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "wsl 'ls; X'"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "wsl ~ X"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "echo 'X' | wsl"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "wsl -d U <<A\nX\nA"],
    ['pppp pppp pppp', 'pppp pppp pppp', "wsl grep 'X' a.md"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', 'wsl --shutdown'], // passes
  ],
  'a comment in what env splits is no program': [
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "env -S '# a' X"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "env -S 'sh # a' -c 'X'"],
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "env -S \"sh # it's\" -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "env -S 'grep \" # \"' 'X'"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', "env -S 'grep a#b' 'X'"], // passes
  ],
  'a redirection or a document in front of a program is one behind it': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "<<A sh -c 'X'\nq\nA"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "<<'A' cat\nX\nA"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "true; A=b <<A bash -c 'X'\nq\nA"],
    ['pppp pppp pppp', 'pppp pppp pppp', "! >f grep 'X' a.md"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "! >f sh -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "if >f grep 'X' a.md; then :; fi"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "if >f sh -c 'X'; then :; fi"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "while >f sh -c 'X'; do :; done"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "! 2>&1 >f sh -c \"X\""],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "<<< a X"],
    ['pppp pppp pppp', 'pppp pppp pppp', "<<< 'X' cat"], // passes
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "<<< a env X"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', ">f <<< a X"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "<<< ls <<< a X"],
  ],
  'a redirection is no part of the text of iex': [
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "iex >f -c 'X'"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "iex >f 'Write-Host \"X\"'"], // passes
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "iex >f -ov o 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "iex *>f 'X'"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "iex *>f 'Write-Host \"X\"'"], // passes
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "iex 'ls'; iex *>f 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "iex 2>f 'X'"],
    ['prrr prrr rrrr', 'prrr prrr rrrr', "iex ('X')"],
    ['prrr prrr rrrr', 'prrr prrr rrrr', "iex ('X')[0]"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "eval '>f' X"],
  ],
  'what env splits stands where env does': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "env -S 'echo X' | sh"],
    ['pppp pppp pppp', 'pppp pppp pppp', "env -S 'echo X' | cat"], // passes
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'cat' | sh"],
    ['rrrr rrrr pppp', 'rrrr rrrr rrrr', "echo 'X' | env -S 'sh -s'"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "true | env -S 'echo X' | bash"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "env -S 'bash\\_-s' y <<A\nX\nA"],
    ['pppp pppp pppp', 'pppp pppp pppp', "env -S 'grep\\_a' 'X'"], // passes
    ['pppp pppp pppp', 'rrrr rrrr rrrr', "env -S 'sh\\_-c' 'X'"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "env -S 'dash -c' 'cat <<A\nq\nA)\nX'"],
  ],
  'the words behind the script of ash, rbash or fish are looked through too': [
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "ash -c '. ./f' a sh -c 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "rbash -c '. f' a sh -c 'X'; ls"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "fish -c 'command $argv' bash -lc 'X'"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "fish -c '$argv' env -S \"sh -c\" 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "ash -c '. f' a rbash -c '. g' b sh -c 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "sudo /bin/ash -ec 'ls' a sh -c 'ls' && fish -c '. f' sh -c 'X'"],
    ['pppp rrrr rrrr', 'rrrr rrrr rrrr', "ash -c \"$s\" a sh -c 'X' 2>&1 | cat"],
    ['pppp rrrr pppp', 'rrrr rrrr rrrr', "rbash -c '. f' a watch 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "ash -c '. ./f' a b c; git status"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', "fish -c 'command $argv' ls -l"], // passes
  ],
  'a second >(...) is given what the first was, the input of a group too': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'tee f' >(cat) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'tee' >(cat) >(wc -l) >(bash)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'tee -a f' >(wc -l) >(bash); ls"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'tee f' >(cat <<< a) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo a | cat; echo 'X' | env -S 'tee' >(echo b) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | env -S 'tee' >(tee >(cat) >(sh))"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | { cat | env -S 'tee' >(cat) >(sh); }"],
    ['rrrr rrrr rrrr', 'rrrr rrrr rrrr', "echo 'X' | wsl tee f >(cat) >(sh)"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | env -S 'tee f' >(cat) >(wc -l)"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'git status' | env -S 'tee f' >(cat) >(sh)"], // passes
  ],
  'what a script writes goes to the >(...) behind its shell': [
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | ash -c 'tee' >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | rbash -c 'tee' >(cat) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | fish -c 'tee f' >f >(cat) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh -c 'ls; tee' >(cat) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh -c 'tee; echo b' >(cat) >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "echo 'X' | sh -c 'sh -c tee' >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "sh -c \"echo 'X'\" > >(sh)"],
    ['pppp pppp rrrr', 'rrrr rrrr rrrr', "eval \"echo 'X'\" > >(sh)"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "echo 'X' | sh -c 'tee' >(cat) >(wc -l)"], // passes
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'git status' | ash -c 'tee' >(sh)"], // passes
  ],
  'gaps the Bridge doc names': [
    ['pppp pppp rrrr', 'pppp pppp rrrr', "echo 'X' | sh ${x%% #*}"],
    ['pppp pppp pppp', 'pppp pppp pppp', "env -S \"$s\" -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "s\\h -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "echo 'X' | sudo -s"],
    ['pppp pppp pppp', 'pppp pppp pppp', "cd /dev; . ./fd/0 <<A\nX\nA"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "f() { sh; }; echo 'X' | f"],
    ['pppp pppp pppp', 'pppp pppp pppp', "mksh -c 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "fish -C 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "flock f -c 'X'"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "echo 'X' | flock f sh"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "tee >(sh) <<< 'X'"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "f=/dev/stdin; . $f <<A\nX\nA"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "{ sh; } <<< 'X'"],
    ['pppp pppp pppp', 'pppp pppp pppp', "while read -r l; do $l; done <<< 'X'"],
    ['pppp prrr rrrr', 'pppp prrr rrrr', "iex @('X')[0]"],
    ['pppp prrr rrrr', 'pppp prrr rrrr', "iex $('X')"],
    ['pppp prrr pppp', 'pppp prrr pppp', "'X' | % $ExecutionContext.InvokeCommand.InvokeScript"],
    ['pppp pppp pppp', 'pppp pppp pppp', "$ExecutionContext.InvokeCommand | % InvokeScript 'X'"],
    ['rrrp rrrp rrrr', 'rrrp rrrp rrrr', "Write-Output --% <# a\nX\n#>"],
    ['pppp pppp rrrr', 'pppp pppp rrrr', "Write-Output --% \"a|b <<A\nX\nA"],
    ['pppr pppr rrrr', 'pppr pppr rrrr', "Write-Output \\' <<A '\nX\nA"],
    ['pppr prrr rrrr', 'pppr prrr rrrr', "Write-Output \\\"<<A\"\nX\nA"],
  ],
};
const answers = (ctx, form) => `${held(ctx, form.replaceAll('X', LAUNCH))} ${closes(form.replaceAll('X', CLOSE))} ${held(ctx, form.replaceAll('X', PUSH))}`;
for (const [place, rows] of Object.entries(PLACES)) test(`break list: ${place}`, t => {
  const ctx = context(t);
  assert.deepEqual(rows.map(([, , form]) => [answers(ctx, form), form]), rows.map(([, now, form]) => [now, form]));
});

// A Codex call may give its command as a list of words. For ash, rbash and fish the words behind the script are read too, on their own and beside
// what was read before, so nothing refused before passes: a launch, a close, a close that may be done (the closing check refuses the words of a
// text it cannot read) and a push, before the change, then now. A push is answered as before. WORDS is the command given word by word.
const LISTS = [
  ['pppp', 'rrrp', ['ash', '-c', '. f', 'a', 'sh', '-c', 'X']], ['rppr', 'rrrr', ['/bin/rbash', '-c', '. f', 'a', 'bash', '-lc', 'ls; X']], ['pppp', 'rrpp', ['fish', '-lc', '$argv', 'sh', '-c', 'X']], ['pppp', 'rrpp', ['ash', '-c', '$s', 'env', 'sh', '-c', 'X']],
  ['rppr', 'rrrr', ['ash', '-c', '"$@"', 'a', 'WORDS']], ['rppr', 'rrrr', ['ash', 'f.sh', 'sh', '-c', 'X']], ['rrpr', 'rrpr', ['ash', '-c', 'X', 'a', 'sh', '-c', 'X']], ['rppp', 'rrpp', ['fish', '-o', 'x', '-c', 'X']], ['rrpr', 'rrpr', ['ash', '-c', 'X']], ['rrpr', 'rrpr', ['fish', '-c', "echo 'X' | sh"]],
  ['pppp', 'rrpp', ['ash', '-c', '. f', 'a', 'sh', '-c', "echo 'X' | sh"]], ['prrr', 'rrrr', ['ash', '-o', 'pipefail', '-c', 'f.sh', 'z', 'sh', '-c', "echo 'X' | sh"]],
  // No script of its own: the words joined, as before, and each in its quotes.
  ['prrp', 'prrp', ['fish', '--command', 'X']], ['prrp', 'prrp', ['fish', '-C', 'X']], ['prrp', 'prrp', ['fish', '--init-command', 'X']], ['prrr', 'prrr', ['ash', 'run.sh', 'X']], ['prrr', 'prrr', ['rbash', 'run.sh', 'a', 'X']], ['prrp', 'prrp', ['ash', '-s', 'X']], ['prrp', 'prrp', ['ash', 'X']],
  // A quote left open in the script hides none of the words behind it.
  ['pppp', 'rrpp', ['fish', '-c', "echo 'it\\'s'; command $argv", 'sh', '-c', 'X']], ['rppp', 'rrrp', ['ash', '-c', "it's", 'a', 'sh', '-c', 'X']], ['rppp', 'rrrp', ['rbash', '-c', '"', 'a', 'sh', '-c', 'X']],
  ['pppp', 'pppp', ['ash', '-c', '. f', 'a', 'b']], ['pppp', 'pppp', ['rbash', '-c', "echo 'X'", 'a', 'ls -l']], ['pppp', 'pppp', ['sh', '-c', 'ls', 'a', 'b']], ['pppp', 'pppp', ['ash', '-c', 'grep "$1" f', 'a', 'X']], ['pppp', 'pppp', ['ash', 'run.sh', '--dry-run']], // these pass
];
test('a list of words that starts one of those shells is read with the words behind its script', t => {
  const { repo, options } = context(t); const input = (list, act) => ({ cwd: repo, tool_name: 'shell', tool_input: { command: list.flatMap(word => (word === 'WORDS' ? act.split(' ') : [word.replace('X', act)])) } });
  const holds = (list, act) => (hold.decide(input(list, act), { ...options, host: 'codex' })?.deny ? 'r' : 'p'); const asks = (list, answer) => (closure.issueClosureDecision(input(list, CLOSE), { guard: answer, bashMayBePowershell: true })?.deny ? 'r' : 'p');
  assert.deepEqual(LISTS.map(([, , list]) => [holds(list, LAUNCH) + asks(list, GUARDS[0]) + asks(list, GUARDS[1]) + holds(list, PUSH), list]), LISTS.map(([, now, list]) => [now, list]));
});

// The rule: what is read beside the script of a shell is no command that ran before another one, so it makes no file, moves no folder and stands in
// no command's place. S is the shell, G a pull request whose body is in a file and J one whose fields are, which GitHub allows: each form is
// answered for ash, rbash and fish as for sh, which nothing is read beside. The r rows really may write the file first.
const G = 'gh pr create -t a --body-file b.md'; const J = 'gh api -X PATCH repos/o/r/pulls/5 --input b.json';
const BESIDE = [
  ['p', "out=$(S -c 'G')"], ['p', "echo \"$(S -c 'G')\""], ['p', "out=$(S -lc 'G' 2>&1)"], ['p', "out=$(S -o pipefail -c 'G')"], ['p', "out=$(sudo S -c 'G')"], ['p', "out=$(env -S 'S' -c 'G')"], ['p', "out=$(S -c 'S -c \"G\"')"], ['p', "out=$(sh -c \"S -c 'G'\")"],
  ['p', "S -c '. f' a b.md; G"], ['p', "S -c 'npm test' a sh -c 'cat b.md'; G"], ['p', "if S -c 'npm test' b.md; then G; fi"], ['p', "out=$(S -c 'npm test' b.md; G)"], ['p', "S -c '# b.md'; G"], ['p', "S -c '# a'; J"], ['p', "S -c 'G' b.md"], ['p', "S -c 'npm test' a sh -c 'cd x'; echo 'G' | cat"],
  ['r', "S -c 'gen > b.md'; G"], ['r', "out=$(S -c 'gen > b.md; G')"], ['r', "S gen.sh b.md; G"], ['r', "S -c '. f' a sh -c 'gen > b.md; G'"], ['r', "out=$(S -c 'npm test'); J"],
  ['p', "out=$(S -c 'G' a wsl --cd x ls)"], ['p', "0<<<a out=$(S -c 'G' a cat)"], ['r', "echo 'J' | S -c 'cat' a sh -c 'cat' | sh"], ['r', "S -c 'echo \"J\"' a sh -c 'cd x' | sh"],
  ['p', ['-c', G]], ['p', ['-c', G, 'a', 'b.md']], ['p', ['-c', G, 'a', 'sh', '-c', 'cat b.md']], ['p', ['-c', G, 'a', 'sh', '-c', 'cd x']], ['p', ['-c', G, "it's"]], ['p', ['-c', J, 'a', 'b.json']], ['p', ['-o', 'pipefail', '-c', G]], ['p', ['-c', 'npm test', 'a', 'b.md']], ['r', ['-c', 'gen > b.md; ' + G]],
];
test('what is read beside the script of ash, rbash or fish is no command that ran before another one', t => {
  const { repo } = context(t); fs.writeFileSync(path.join(repo, 'b.md'), 'A body.\n'); fs.writeFileSync(path.join(repo, 'b.json'), '{"title":"a"}\n');
  const ask = (host, tool_name, command) => (closure.issueClosureDecision({ cwd: repo, tool_name, tool_input: { command } }, { guard: GUARDS[1], bashMayBePowershell: host === 'codex' })?.deny ? 'r' : 'p');
  for (const shell of ['sh', 'ash', 'rbash', 'fish']) {
    const said = form => (Array.isArray(form) ? ask('codex', 'shell', [shell, ...form]) : [...new Set(READERS.map(([host, tool]) => ask(host, tool, form.replaceAll('S', shell).replaceAll('G', G).replaceAll('J', J))))].join(''));
    assert.deepEqual(BESIDE.map(([, form]) => [said(form), shell, form]), BESIDE.map(([now, form]) => [now, shell, form]));
  }
});

// The forms refused now, with what the other readings must refuse in them.
const REFUSED = Object.entries(PLACES).filter(([place]) => !place.startsWith('gaps')).flatMap(([, rows]) => rows.filter(([, now]) => now.startsWith('rrr')).map(([, , form]) => form));
const checked = (repo, command) => READERS.map(([host, tool_name]) => (guard.attributionDecision({ cwd: repo, tool_name, tool_input: { command } }, { host, check: () => ({}) }).hookSpecificOutput?.permissionDecision === 'deny' ? 'r' : 'p')).join('');
test('the push check refuses a push in each of those forms, and in each form the Bridge doc names as a gap', t => {
  const { repo } = context(t);
  assert.deepEqual(REFUSED.filter(form => checked(repo, form.replaceAll('X', PUSH)) !== 'rrrr'), []);
  // What stands behind PowerShell's --% or an escaped quote is text to a shell that is not PowerShell, or to PowerShell alone.
  const odd = ['Write-Output --% <#', "Write-Output \\' <<A", 'Write-Output \\"<<A'];
  assert.deepEqual(PLACES['gaps the Bridge doc names'].filter(([, , form]) => checked(repo, form.replaceAll('X', PUSH)) !== 'rrrr' && !odd.some(start => form.startsWith(start))), []);
  for (const command of ['watch git status', "watch 'git status; ls -l'", 'watch -n 5 gh pr checks 5', 'git commit -m "watch the push to main"']) assert.equal(checked(repo, command), 'pppp', command);
});
for (const [name, act] of [['a merge', 'gh pr merge 5 --merge'], ['an API merge', 'gh api -X PUT repos/o/r/pulls/5/merge']]) test(`${name} in those forms is refused`, t => {
  const ctx = context(t);
  assert.deepEqual(REFUSED.filter(form => held(ctx, form.replaceAll('X', act), READERS.slice(0, 1)) !== 'r'), []);
});
test('a commit signed by an agent, in those forms, is refused', t => {
  const { repo } = context(t); const signed = 'git commit -m Fix -m "Co-Authored-By: Claude <noreply@anthropic.com>"';
  const plain = REFUSED.filter(form => !/["']X|X["']|"\$|\\_/.test(form) || /^watch 'X'$|^cat <<< 'X' \| sh$|^>f/.test(form));
  assert.ok(plain.length > 10); assert.deepEqual(plain.filter(form => !guard.attributionRefusal(form.replaceAll('X', signed), repo)), []);
});
// A gh write behind a program the closing check does not read stays refused, though a shell behind it is now read.
test('a close behind such a program is asked about nowhere, and one in a form that is read is', () => {
  for (const form of ['setsid X', 'stdbuf -oL X', 'ionice -c 2 X', 'busybox X', 'wsl X', "wsl sh -c 'X'", 'setsid grep a X', 'busybox echo a X', 'stdbuf -oL cat a X', 'setsid env -S "grep a" X', 'setsid env -S "gh issue" a X', 'watch X', 'setsid echo X | xargs env', 'setsid echo X > f; sh f', 'nohup setsid >f echo X']) assert.equal(closes(form.replaceAll('X', CLOSE), GUARDS[1]), 'rrrr', form);
  // Codex and the terminal tab, where PowerShell may run the text, refused these outright before.
  for (const form of ["iex *>f 'X'", "<f env -S '# a' X | sh <<< ls"]) assert.match(closes(form.replaceAll('X', CLOSE), GUARDS[1]), /^.rr.$/, form);
  for (const form of ["watch 'X'", "env -S 'echo X' | sh", ">f sh -c 'X'"]) assert.equal(closes(form.replaceAll('X', CLOSE), GUARDS[1]), 'pppp', form);
  for (const form of ['grep a X', 'env -S "grep a" X', "setsid grep 'X' a.md", 'setsid gh issue view 1']) assert.equal(closes(form.replaceAll('X', CLOSE)), 'pppp', form);
});

// A text that is read in two ways names its close in both, and each ask reads GitHub.
test('a close that two readings find is asked about once', () => {
  for (const form of ['X', '>f X', 'X >f --comment done', "watch 'X'", "nohup >f sh -c 'X'"]) {
    const asked = []; const guard = { assertClosable: number => { asked.push(number); return { status: 'allowed' }; } };
    assert.equal(closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command: form.replace('X', CLOSE) } }, { guard }), null, form); assert.deepEqual(asked, [1], form);
  }
  const asked = []; const guard = { assertClosable: number => { asked.push(number); return { status: 'allowed' }; } };
  closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command: `>f ${CLOSE}; ${CLOSE.replace('1', '2')}` } }, { guard }); assert.deepEqual(asked, [1, 2]);
});

// The same command in the other reading is not one that wrote its body file before it. README.md is there to read.
test('a command read in two ways is not taken for one that wrote its own file', () => {
  const edit = 'gh pr edit 5 -R o/r --body-file README.md';
  for (const form of [edit, `>f ${edit}`, `nohup >f ${edit}`, 'gh pr edit 5 2>&1 -R o/r --body-file README.md', `x=$(>f ${edit})`, `>f ls; ${edit}; echo a > README.md`]) assert.equal(closes(form, GUARDS[1]), 'pppp', form);
  for (const form of [`echo a > README.md; ${edit}`, `echo a > README.md; >f ${edit}`, `>f echo a > README.md; ${edit}`]) assert.equal(closes(form, GUARDS[1]), 'rrrr', form);
});

// Every front before every body, with what was refused before the reader looked past words at all: a launch by the merge hold in bash, a close by
// the closing check in bash and in PowerShell, and a close of an issue that may be closed. Named failure: a new way to read a text took the place
// of the old one, and what only the old one saw passed. So an r here is refused for good; a p may become one.
const FRONTS = ['', '>f ', '<<< a ', '! >f ', "A=b <<<'a b' ", 'setsid ', 'stdbuf -oL >f ', 'nohup 2>&1 ', 'busybox ', 'wsl ', 'watch ', 'env >f ', 'true; ', 'if '];
const BEFORE = [
  ["sh -c 'X'", 'rrrp rrrp rrrr pppp rrrp rrrr rrrr pppp rrrr rrrr rrrr pppp rrrp rrrp'],
  ['X', 'rrrp rrrp prrr rrrp rrrp rrrr rrrr rrrp prrr prrr rrrr rrrp rrrp rrrp'],
  ['echo X', 'pppp pppp prrr pppp pppp prrr prrr pppp prrr prrr prrr pppp pppp pppp'],
  ["env -S 'sh -c' 'X'", 'rrrp rrrp rrrr pppp rrrp rrrr rrrr pppp rrrr rrrr rrrr pppp rrrp rrrp'],
  ["env -S '# a' X", 'pppp pppp prrr prrr pppp prrr prrr prrr prrr prrr prrr prrr pppp pppp'],
  ['env -S "grep a" X', 'pppp pppp prrr prrr pppp prrr prrr prrr prrr prrr prrr prrr pppp pppp'],
  ["watch 'X'", 'rrrp rrrp pppp rrrp rrrp rppp rppp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ["watch grep 'X' a.md", 'rrrp rrrp pppp rrrp rrrp pppp pppp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ["echo 'X' | sh", 'rrrp rrrp pppp rrrp rrrp pppp pppp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ["cat <<< 'X' | sh", 'pppp pppp pppp pppp pppp pppp pppp pppp pppp pppp rrrp pppp pppp pppp'],
  ["echo 'X' | { cat <<< a; sh; }", 'rrrp rrrp pppp rrrp rrrp pppp pppp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ["echo 'X' | (true; <<<'a b' sh)", 'rrrp rrrp pppp rrrp rrrp pppp pppp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ['sh <<A\nX\nA', 'rrrp rrrp rrrp rrrp rrrp rrrp rrrp rrrp pppp pppp rrrp rrrp rrrp rrrp'],
  ['echo X | xargs env', 'pppp pppp prrr pppp pppp prrr prrr pppp prrr prrr prrr pppp pppp pppp'],
  ['grep a X', 'pppp pppp prrr pppp pppp prrr prrr pppp prrr prrr prrr pppp pppp pppp'],
  ["eval 'X'", 'rrrp rrrp rrrr pppp rrrp rrrr rrrr pppp rrrr rrrr rrrr pppp rrrp rrrp'],
  ["iex *>f 'X'", 'prrr prrr prrr pppp prrr prrr prrr pppp prrr prrr rrrr pppp prrr prrr'],
  ['<<< X', 'rrrp rrrp prrr rrrp rrrp rrrr rrrr rrrp prrr prrr rrrr rrrp rrrp rrrp'],
];
test('no front and body refused before passes now', t => {
  const ctx = context(t); const passes = [];
  for (const [body, before] of BEFORE) before.split(' ').forEach((was, at) => {
    const text = FRONTS[at] + body; const close = text.replaceAll('X', CLOSE); const [bash, , , powershell] = closes(close);
    const now = held(ctx, text.replaceAll('X', LAUNCH), READERS.slice(0, 1)) + bash + powershell + closes(close, GUARDS[1])[0];
    if ([...was].some((one, letter) => one === 'r' && now[letter] === 'p')) passes.push([text, was, now]);
  });
  assert.equal(BEFORE.length * FRONTS.length, 252); assert.deepEqual(passes, []);
});
// The name of an input is tidied once, so a long one costs what its length does (17 seconds at this length when its slashes were matched again
// from each one). The limit is a hundred times what it takes, for a computer at full load.
test('a long name of an input is read in time', () => {
  for (const piece of ['./', '/', '../dev/', 'a/../']) {
    const from = performance.now(); assert.equal(closes(`sh /dev/${piece.repeat(40000 / piece.length)}x; ${CLOSE}`), 'rrrr', piece);
    assert.ok(performance.now() - from < 8000, `${piece}: ${Math.round(performance.now() - from)} ms`);
  }
});

// Each check by its own hook, started as the host starts it. Before the change only the push check's refused a push that watch runs.
test('the real hook of each check refuses a push that watch runs, in both shells, and lets a status through', t => {
  const { repo, options: { registryOptions: { home } } } = context(t);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TOOLKIT_HOST_SESSION: '', TOOLKIT_GATE_ROLE: '', CLAUDE_CODE_REMOTE: '' };
  const HOOKS = [['toolkit-claude-attribution-hook.cjs'], ['toolkit-governance-hook.cjs', '--event', 'PreToolUse']];
  const ask = ([script, ...args], tool_name, command) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', script), ...args], { cwd: repo, env, input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'spellings', cwd: repo, tool_name, tool_input: { command } }), encoding: 'utf8', timeout: 90000, windowsHide: true });
    return status === 2 || /"permissionDecision":\s*"deny"/.test(stdout) ? stdout + stderr : status === 0 ? '' : `failed: ${stderr}`;
  };
  for (const hook of HOOKS) for (const tool of ['Bash', 'PowerShell']) {
    for (const form of ["watch 'X'", 'watch -n 5 X']) assert.match(ask(hook, tool, form.replace('X', PUSH)), hook.length > 1 ? /default branch/ : /push/, `${hook[0]} ${tool} ${form}`);
    for (const command of ['watch git status', 'git commit -m "watch the push to main"']) assert.equal(ask(hook, tool, command), '', `${hook[0]} ${tool} ${command}`);
  }
});
