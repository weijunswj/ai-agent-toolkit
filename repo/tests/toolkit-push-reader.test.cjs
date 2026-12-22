'use strict';

// The closed push reader (toolkit-push-reader.cjs): what it reads, word for word, and everything else
// it refuses. The checks that judge its pushes have their own tests (toolkit-attribution-guard,
// toolkit-store-push-guard, toolkit-merge-hold), and the hook pack runs the main shapes through both
// hosts' real hooks (hook-pack/corpus/push.json).

const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { outgoingChanges } = require('../scripts/toolkit-attribution-guard.cjs');
const { readPushes } = require('../scripts/toolkit-push-reader.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { bashBuiltins, bashRecords, hasPowerShell, parsePowerShellLines, powershellAliases, runBashLines } = require('./support/push-lines.cjs');

const HOME = path.resolve(os.tmpdir(), 'push-reader-start');
const B = '`';
const NBSP = String.fromCodePoint(0xa0);
const read = (line, shell, options = {}) => readPushes(line, { folder: HOME, shell, ...options });
const isPush = (entry) => entry.sub === 'push' || entry.kind === 'pullRequest';
const label = (shell, line) => `${shell}: ${JSON.stringify(line)}`;

// The pushes and pull requests of a line that is read: each one's words, with its folder first when the
// line moved it.
function pushes(line, shell) {
  const { readings, refusal } = read(line, shell);
  assert.equal(refusal, '', label(shell, line));
  return readings.flat().filter((entry) => isPush(entry) && !entry.stored).map(({ folder, args }) => (folder === HOME ? args : [`in ${path.relative(HOME, folder).replace(/\\/g, '/')}`, ...args]));
}
function refused(line, shell, reason) {
  const { readings, refusal } = read(line, shell);
  assert.deepEqual(readings, [], label(shell, line));
  assert.ok(refusal.includes(`because of ${reason}`), `${label(shell, line)}: ${refusal || 'was read'}`);
}
const reads = (shell, rows) => { for (const [line, ...expected] of rows) assert.deepEqual(pushes(line, shell), expected, label(shell, line)); };
const refuses = (shell, rows) => { for (const [line, reason] of rows) refused(line, shell, reason); };

const FEATURE = ['origin', 'feature'];

test('a push in the stated set is read word for word, in both shells', () => {
  for (const shell of ['posix', 'powershell']) {
    reads(shell, [
      ['git push', []],
      ['git push -u origin feature', ['-u', ...FEATURE]],
      ["git push origin 'feature'", FEATURE],
      ['git push "origin" "feature"', FEATURE],
      ['git.exe push origin HEAD:feature', ['origin', 'HEAD:feature']],
      ['git -C lane push origin feature', ['in lane', ...FEATURE]],
      ['git --no-pager -c core.autocrlf=false push origin feature', FEATURE],
      ['git add -A; git commit -m x; git push origin feature', FEATURE],
      ['git add -A && git commit -m x && git push origin feature || echo failed', FEATURE],
      ['git status\ngit push origin feature\ngit log -1', FEATURE],
      ['git push origin feature 2>&1 | tail -3', FEATURE],
      ['git push origin feature > push.log', FEATURE],
      ["git push origin feature # it's done", FEATURE],
      ['cd lane; git push origin feature', ['in lane', ...FEATURE]],
      ['cd "lane one" && git push', ['in lane one']],
      ['git push origin a; git push origin b', ['origin', 'a'], ['origin', 'b']],
      ['git symbolic-ref -q HEAD; git push origin feature', FEATURE],
      ['git config user.name Fixture; git push origin feature', FEATURE],
      ['git config --get remote.origin.url; git push origin feature', FEATURE],
      ['gh pr create --base main --head topic --title "A title" --body-file body.md', ['--base', 'main', '--head', 'topic', '--title', 'A title', '--body-file', 'body.md']],
      ['gh pr new --fill', ['--fill']],
      ['gh -R owner/name pr create --fill', ['-R', 'owner/name', '--fill']],
    ]);
  }
  reads('posix', [
    ['git pu\\sh origin feat\\ure', FEATURE],
    ['git push origin \\\n  feature', FEATURE],
    ["git push origin $'feature'", FEATURE],
    ['FOO=1 git push origin feature', FEATURE],
    // A quoted path after a number is a word, not a redirection.
    ["git push origin feature 2'/dev/null'", [...FEATURE, '2/dev/null']],
    ['set -euo pipefail\ngit push origin feature', FEATURE],
    ['cd lane || exit 1\ngit push origin feature', ['in lane', ...FEATURE]],
    ['h=$(git rev-parse HEAD); echo "$h"; git push origin feature', FEATURE],
    ['echo "$(basename "$(dirname "$(pwd)")")"; git push origin feature', FEATURE],
    ['gh pr create --title "$(git log -1 --format=%s)" --body "$BODY"', ['--title', '', '--body', '']],
  ]);
  reads('powershell', [
    ['Set-Location lane; git push origin feature', ['in lane', ...FEATURE]],
    ["Write-Output 'ready'; git push origin feature", FEATURE],
    ['$note = git log -1; git push origin feature', FEATURE],
    ['git push origin feature *> push.log', FEATURE],
  ]);
});

test('a variable in a push is read at its latest value, and refused when the line does not settle it', () => {
  reads('posix', [
    ['B=feature; git push origin $B', FEATURE],
    ['B=feature; B=main; git push origin $B', ['origin', 'main']],
    ['export B=main; B=feature; git push origin "${B}"', FEATURE],
    ['A=main; B=x$A; git push origin "$B"', ['origin', 'xmain']],
    ['B=main; echo "$(B=other; echo $B)"; git push origin $B', ['origin', 'main']],
    // A quoted NAME=value is a program's name, not a value.
    ['B=main; test "B=other"; git push origin $B', ['origin', 'main']],
  ]);
  reads('powershell', [
    ["$b = 'feature'; $B = 'main'; git push origin $b", ['origin', 'main']],
    ["$folder = 'lane'; git -C $folder push origin feature", ['in lane', ...FEATURE]],
  ]);
  const unsettled = 'a push word that is worked out when the line runs';
  refuses('posix', [
    ['git push origin $B', unsettled],
    ['B=$(git branch --show-current); git push origin $B', unsettled],
    ['git push origin $(git branch --show-current)', unsettled],
    // What a chain may skip, a pipe's own shell, and the other side of ||.
    ['B=feature; false && B=main; git push origin $B', unsettled],
    ['B=feature; true || B=main; git push origin $B', unsettled],
    ['B=main | cat; git push origin $B', unsettled],
    // The value before a command is read before that command's own settings.
    ['B=main X=$B; git push origin $X', unsettled],
    ['B=feature; B+=x; git push origin $B', unsettled],
    // Values the shell sets itself.
    ['_=main; git push origin $_', unsettled],
    // Parted at a space, or a wildcard, outside quotes.
    ["B='a b'; git push origin $B", unsettled],
    ["B='*'; git push origin $B", unsettled],
    ['B=""; git push $B origin feature', unsettled],
  ]);
  refuses('powershell', [
    ['git push origin $b', unsettled],
    ['$b = git branch --show-current; git push origin $b', unsettled],
    ["$global:b = 'main'; git push origin $b", 'a PowerShell property, index, scope or `=` on a variable'],
    ["git status && $b = 'main'; git push origin $b", 'a PowerShell value set inside a `&&` or `||` chain'],
    ["$b = 'a' + 'b'; git push origin $b", 'a PowerShell expression'],
    ['$b = ; git push origin $b', 'a PowerShell value that is not a quoted word'],
    ['Write-Output main -OutVariable b; git push origin $b', 'a PowerShell command that writes a variable'],
    ['Copy-Item a Microsoft.PowerShell.Core\\Variable::b; git push origin $b', 'a PowerShell command that writes a variable'],
    // PowerShell passes these as written, or as two words.
    ["$b = 'f'; git push origin -f$b", 'a quoted piece or a variable inside a PowerShell option or label'],
    ["$b = 'f'; git push origin :a$b", 'a quoted piece or a variable inside a PowerShell option or label'],
    ['git push origin ."a b"', 'text joined to a quoted word or a variable in PowerShell'],
    ["$b = 'f'; git push origin $b=x", 'a PowerShell property, index, scope or `=` on a variable'],
    ['git push origin $b?x', 'a variable name that is not plain letters, digits and _'],
    ['git push origin -a.b', unsettled],
  ]);
});

// Named failure: `F=x; FX=--force; git push $F\` + line break + `X` pushed with --force and was read as `xX`.
test('a backslash and a line break are dropped before a word, a name, a quote or a brace list is read', () => {
  const J = '\\\n';
  const FORCE = ['--force', ...FEATURE];
  reads('posix', [
    [`F=x; FX=--force; git push $F${J}X origin feature`, FORCE],
    [`F=x; FX=--force; git push "$F${J}X" origin feature`, FORCE],
    [`F=--force; git push "$${J}F" origin feature`, FORCE],
    [`F=--force; git push "$${J}{F}" origin feature`, FORCE],
    [`F=--force; git push "it's" $${J}{${J}F} origin feature`, ["it's", ...FORCE]],
    [`F=x; F1=--force; git push 'a'$F${J}${J}1 origin feature`, ['a--force', ...FEATURE]],
    [`B=a; B${J}=feature; git push origin $B`, FEATURE],
    [`git push origin feature 2${J}>log`, FEATURE],
    [`gi${J}t pu${J}sh ori${J}gin feature`, FEATURE],
    // An escaped backslash, a comment, single quotes and a here-document keep theirs.
    [`git commit -m "a \\\\\nb"; git push origin feature`, FEATURE],
    [`# note ${J}git push origin feature`, FEATURE],
    [`echo "$(echo 'a${J}b')" # it's${J}git push origin feature`, FEATURE],
    [`${document("cat > notes.md <<'EOF'", `a${J}b`)}\ngit push origin feature`, FEATURE],
  ]);
  refuses('posix', [
    [`git push --forc{e.${J}.f} origin feature`, 'a brace list'],
    [`echo "$${J}(git push --force origin feature)"`, 'a push inside $(...)'],
    [`echo {B${J}}>log; git push`, 'a file number kept in a variable'],
    [`git push ${`a${J}b `.repeat(1001)}`, 'more words parted by a backslash and a line break'],
  ]);
  reads('posix', [
    [`git push ${J}  -u origin ${J}feature`, ['-u', ...FEATURE]],
    [`git push${J} origin feature${J}; git status`, FEATURE],
    [`git add x &&${J}git push origin feature`, FEATURE],
    [`git commit -m "one ${J}two${J} three"; git push origin feature`, FEATURE],
    [`git commit -m 'one${J}two'; git push origin feature`, FEATURE],
  ]);
});

// Named failures: `$f = '-v'; Write-Output $($f = '--force'); git push $f` and `B=feature; B=main export B;
// git push origin $B` were read at the old value. One rule holds for both shells: a value, and the folder,
// is known only past steps known to leave it alone.
test('a value or folder that a step may have changed unseen is not known', () => {
  const unsettled = 'a push word that is worked out when the line runs';
  const folder = 'a folder that is worked out when the line runs';
  const push = 'git push origin $B';
  refuses('posix', [
    ...['B=main export B', 'B=main export X=1', 'B=main :', 'B=main git status', 'B=main cd .', "printf 'a%n' B", "printf -- '%5n' B", "printf '%%%n' B", "printf 'x'$FORMAT B", '[ $X ]', 'test $X', 'export B=main >no/log'].map((step) => [`B=feature; ${step}; ${push}`, unsettled]),
    ['cd lane >no/log; git push', folder],
    ...['{B}>log', '{a[0]}>log', '{B}<log'].map((to) => [`B=feature; echo ${to}; ${push}`, 'a file number kept in a variable']),
    ...["[ -v 'a[B=5]' ]", "test -v 'a[B=5]'", "[ ! -v 'a[B=5]' ]", "V=-v; [ $V 'a[B=5]' ]", "[ \"$X\" 'a[B=5]' ]", "X='-v a[B=5]'; [ $X ]", '[ -v "$X" ]'].map((step) => [`B=feature; ${step}; ${push}`, 'a test that works out a variable name']),
    ...['wait -n -p B', 'wait -p B', 'wait "$X"'].map((step) => [`B=feature; ${step}; ${push}`, 'a `wait` that may write a variable']),
    [`POSIXLY_CORRECT=1; B=feature; B=main :; ${push}`, 'a setting that changes what git runs or reads'],
  ]);
  refuses('powershell', [
    ...["Write-Output $($B = 'main')", "Write-Output \"$($B = 'main')\"", "git commit -m \"$($b = 'main')\"", '$x = "$($B = git branch)"', 'Invoke-WebRequest x -SessionVariable B', 'irm x -ResponseHeadersVariable B', 'iwr x -SessionVariable B', 'curl x -SessionVariable B', 'tools/build.ps1', 'tools/build', 'build.ps1', 'Set-Content $path main', 'Copy-Item a* $path', 'Set-Content C:\\log,variable:B main', 'Write-Output main > $path', '$x = Invoke-Build'].map((step) => [`$B = 'feature'; ${step}; git -C "${path.join(HOME, 'lane')}" push origin $B`, unsettled]),
    ...['$s = "$(cd ../guarded; git rev-parse HEAD)"', 'Write-Output $(Set-Location lane)', 'tools/build.ps1', 'Invoke-Build x'].map((step) => [`${step}; git push origin feature`, folder]),
    ["$B = 'feature'; Write-Output main > variable:B; git push origin $B", 'a PowerShell command that writes a variable'],
    ["$B = 'feature'; git push origin $B > \"$($B = 'main')\"", 'a value set inside the same command as the push'],
  ]);
  reads('posix', [
    ...['printf "%s\\n" B', "printf '%%n' B", '[ -n "$X" ]', '[ $? -eq 0 ]', '[ -v B ]', "[ \"$X\" = 'a[1]' ]", 'wait', 'wait 12', 'node build.js', 'echo $B', 'echo ${B}>log', 'export B', 'B=other | cat; B=feature', 'X=1 git status', 'export B=feature 2>/dev/null'].map((step) => [`B=feature; ${step}; ${push}`, FEATURE]),
    ['cd lane >/dev/null 2>&1; git push', ['in lane']],
  ]);
  reads('powershell', [
    ...['Write-Output $B', 'Get-Content x | Select-Object -First 2', 'npm test', 'Write-Output "$(Get-Date)"', 'Set-Content log.txt done', 'Copy-Item C:\\out\\* C:\\kept', 'Copy-Item ./out/* C:\\kept\\$x', 'timeout 5 node x.js', 'docker ps', 'python3.11 x.py', 'Write-Output done > $null', '$x = git status'].map((step) => [`$B = 'feature'; ${step}; ${push}`, FEATURE]),
    ['cd lane; Get-ChildItem; Copy-Item a* $path; git push', ['in lane']],
  ]);
});

test('no short name of PowerShell itself leaves a value known unless it only reads', { skip: !process.env.CI && !hasPowerShell() && 'PowerShell 7 (pwsh) is not installed here' }, () => {
  const aliases = powershellAliases();
  assert.ok(aliases.length > 60, `${aliases.length} names`);
  const harmless = /^(?:Get-(?!Variable|PSBreakpoint)\w+|(?:Select|Where|Sort|Compare|Group|Measure|ForEach)-Object|Select-String|Convert-Path|Resolve-Path|Format-\w+|Out-\w+|Write-Output|Wait-Job|Start-Sleep|Clear-(?:Host|History)|Stop-Process|help)$/;
  const kept = aliases.filter(([name]) => !read(`$B = 'feature'; ${name} $x; git push origin $B`, 'powershell').refusal);
  assert.deepEqual(kept.filter(([, command]) => !harmless.test(command)), []);
});

// Keeps the rule complete: a command bash runs itself is refused, or is one checked here to leave values alone.
test('no command of bash itself leaves a value known unless it is one that cannot change it', () => {
  const builtins = bashBuiltins();
  assert.ok(builtins.length > 50, `${builtins.length} commands`);
  const harmless = [':', '[', 'cd', 'echo', 'exit', 'export', 'false', 'help', 'logout', 'printf', 'pwd', 'test', 'true', 'type'];
  const kept = builtins.filter((name) => !read(`B=feature; ${name} B; git push origin $B`, 'posix').refusal);
  assert.deepEqual(kept.filter((name) => !harmless.includes(name)), []);
});

// Named failures: `[ -v 'a[$(git push --force origin feature)]' ]` runs the push, and git runs what
// EDITOR or VISUAL holds. Both went out unread.
test('push text in a test, a count or a variable that other programs read is refused', () => {
  const push = 'git push --force origin feature';
  const read = 'push text in a variable that other programs read';
  refuses('posix', [
    ...[`[ -v 'a[$(${push})]' ]`, `test -v 'a[$(${push})]'`, `[ x -o -v 'a[$(${push})]' ]`, `X='a[$(${push})]'; [ -v "$X" ]`, `true || X='a[$(${push})]'; [ -v "$X" ]`, `X='-v a[$(${push})]'; [ $X ]`, `true || X='-v a[$(${push})]'; [ $X ]`].map((line) => [line, 'a test that works out a variable name']),
    [`printf '%n' 'a[$(${push})]'`, 'push text given to a program that may run it'],
    ...['EDITOR', 'VISUAL', 'BROWSER', 'GIT_EDITOR'].flatMap((name) => [`export ${name}='${push} #'; git commit`, `${name}='${push} #'; git commit`, `${name}='${push} #' git commit`]).map((line) => [line, 'a setting that changes what git runs or reads']),
    ...[`export PAGER='${push} #'; git log`, `X='${push}'; export X; git log`, `true || X='${push}'; export X`, `true || X='${push}'; export Y="$X"`].map((line) => [line, read]),
  ]);
  refuses('powershell', [[`$env:EDITOR = '${push} #'; git commit`, 'a setting that changes what git runs or reads'], [`$env:PAGER = '${push} #'; git log`, read]]);
  for (const line of [`[ "$X" = "${push}" ]`, `X='${push}'; echo "$X"`, `X='${push}'; [ -n "$X" ]`, 'export PAGER=cat; git push origin feature']) assert.equal(readPushes(line, { folder: HOME, shell: 'posix' }).refusal, '', line);
});

// Named failure: notes as JSON that hold backticks were read twice on one brace budget, so they were refused
// at half the length.
test('a document read in two quotings has a brace budget for each', () => {
  const notes = (count) => JSON.stringify(Array.from({ length: count }, (_, at) => ({ replace: `- [ ] Row ${at} starts`, line: `- [ ] ${B}docs/${at}.md${B} names the workflows (guard, push scan, sweep), as git does, and the check reports no gaps.` })));
  for (const count of [4, 8, 12]) assert.equal(read(document("cat > notes.json <<'EOF'", notes(count)), 'posix').refusal, '', `${count} notes`);
});

test('a push line outside the stated set is refused with its reason', () => {
  const computed = 'a git command or option that is worked out when the line runs';
  const given = 'push text given to a program that may run it';
  const steering = 'a setting that changes what git runs or reads';
  const order = 'a shell word that changes how the rest of the line runs';
  for (const shell of ['posix', 'powershell']) {
    refuses(shell, [
      [`git push origin ${B}echo feature${B}`, 'a backtick'],
      [`echo "${B}git push origin feature${B}"`, 'a backtick'],
      ['git push origin feature & git status', shell === 'posix' ? 'a background `&`' : '`&`'],
      ['(git push origin feature)', 'a group in parentheses'],
      ['git push origin feature)', 'a `)` with no opening'],
      ['git push origin fea(ture', 'a `(` inside a word'],
      ["git push origin 'feature", 'a quote that is not closed'],
      ['git push origin "feature', 'a quote that is not closed'],
      ['git push origin $((1+1))', '`$((`'],
      [`git push${NBSP}origin feature`, 'an unusual white-space character'],
      ['git push origin feature\rgit status', 'an unusual white-space character'],
      ['git push origin "fea\rture"', 'an unusual white-space character'],
      ['git push origin feature \0', 'a NUL character'],
      ['git push origin *', 'a push word that is worked out when the line runs'],
      ['git push origin ~', 'a push word that is worked out when the line runs'],
      ['git push origin "a\nb"', 'a push word that is worked out when the line runs'],
      ['echo $(git push origin feature)', 'a push inside $(...)'],
      ['echo $(echo $(echo $(echo $(echo x)))); git push', '$(...) nested more than three deep'],
      ['echo $(git status; git push', 'a push inside $(...)'],
      ['git push origin feature && && git push', 'an operator with no command beside it'],
      // Git before the push word.
      ['git --git-dir=other/.git push origin feature', 'a git option before the command other than'],
      ['git --exec-path=x push origin feature', 'a git option before the command other than'],
      ['git -c remote.origin.url=x push origin feature', 'a `-c` setting that may change the push'],
      ['git $sub origin main; git push origin feature', computed],
      ['git $(echo push) origin feature; git push', computed],
      ['git "pu sh" origin feature; git push', 'a git command name that is not a plain word'],
      ['$tool push origin feature; git push', shell === 'posix' ? 'a command name that is worked out when the line runs' : 'a PowerShell expression'],
      // Settings and remotes the push would follow.
      ['git config alias.p push', 'push text written to git settings'],
      ['git config hook.x.command "git push origin main"', 'push text written to git settings'],
      ['git config push.default matching; git push', 'a change to git settings or remotes before the push in the same line'],
      ['git config remote.origin.url elsewhere; git push', 'a change to git settings or remotes before the push in the same line'],
      ['git remote set-url origin elsewhere; git push', 'a change to git settings or remotes before the push in the same line'],
      ['git branch -u origin/main; git push', 'a change to git settings or remotes before the push in the same line'],
      ['git -c alias.p=push p origin main', 'push text given to a git command that may run it'],
      ['git rebase --exec "git push" main', 'push text given to a git command that may run it'],
      ['git submodule foreach "git push"', 'push text given to a git command that may run it'],
      // Folders the line works out.
      ['cd $(pwd)/x; git push', 'a folder that is worked out when the line runs'],
      ['git -C "$FOLDER" push', 'a folder that is worked out when the line runs'],
      ['cd -; git push', 'a folder that is worked out when the line runs'],
      ['true && cd lane; git push', 'a folder that is worked out when the line runs'],
      // Other programs.
      ...['bash -c', 'pwsh -Command', 'cmd /c', 'ssh host', 'xargs', 'sudo', 'timeout 5', 'env', 'nohup', 'node_modules/.bin/run'].map((program) => [`${program} "git push origin feature"`, given]),
      ...['bash -c', 'xargs', 'sudo', 'timeout 5', 'env', 'nohup'].map((program) => [`${program} git push origin feature`, given]),
      // gh beside the pull request.
      ['gh pr create --base $base --fill', 'a pull request branch, base, repository or option that is worked out'],
      ['gh pr create --title $title', 'a pull request branch, base, repository or option that is worked out'],
      ['gh $verb create; gh pr create --fill', 'a gh command that is worked out when the line runs'],
      ['gh alias set p "pr create"; gh pr create --fill', 'a gh alias or extension command'],
    ]);
  }
  refuses('posix', [
    ["git push origin $'\\x66eature'", "an escape inside $'...'"],
    ['git push origin {a,b}', 'a brace list'],
    ['git push origin ${B:-main}', 'a `$` form other than'],
    ['git push origin $"feature"', 'a `$` form other than'],
    ['git push origin feature |& cat', '`|&`'],
    ['git push origin feature >| log', '`>|`'],
    ['git push origin feature >& log', 'an unusual redirection'],
    ['git push <<< feature', 'a here-string or process substitution'],
    ['git push origin <(echo x)', 'a here-string or process substitution'],
    ['git push origin feature \\', 'a backslash at the end'],
    ['case x in\nx) git push;; esac', order],
    ['git status;; git push', '`;;`'],
    ...['eval', 'exec', 'source x;', '. x;', 'alias git=echo;', 'trap x EXIT;', 'if true; then', 'for b in a; do', 'while true; do', 'f() {', '!', 'time', 'command', 'builtin cd x;', 'read B;', 'shopt -s extglob;', 'unset B;'].map((word) => [`${word} git push origin feature`, /^f\(/.test(word) ? 'a `(` inside a word' : order]),
    ['set -- a b; git push origin feature', 'a `set` that changes how the line runs'],
    ['printf -v B main; git push origin $B', 'a `printf` that may write a variable'],
    ...['PATH=x', 'GIT_DIR=x', 'HOME=x', 'IFS=x', 'BASH_ENV=x', 'GH_REPO=x/y', 'export GIT_SSH_COMMAND=x;'].map((setting) => [`${setting} git push origin feature`, steering]),
    ['export "$X"; git push origin feature', 'an `export` that is not NAME or NAME=value'],
    ['X="git push" run', 'push text in a setting for another command'],
    ['"B=main" git push origin feature', 'a NAME=value whose name is not written plainly'],
    ['{ git push origin feature; }', 'a command name that is worked out when the line runs'],
    ['$(echo git) push origin feature', 'a command name that is worked out when the line runs'],
    ['xargs git push < branches', given],
  ]);
  refuses('powershell', [
    ['& git push origin feature', '`&`'],
    ['git push --% origin feature', '`--%`'],
    ['git push @words', 'a PowerShell `@`'],
    ['git push {x}', 'a PowerShell script block'],
    ["git push origin 'fea'ture", 'text joined to a quoted word in PowerShell'],
    ["git push origin 'it''s'", 'a quote mark inside a quoted PowerShell word'],
    ['git push origin feature>log', 'a `>` inside a word'],
    ['git push origin feature 2>&-', 'an unusual redirection'],
    ['git push origin $b.x', 'a PowerShell property, index, scope or `=` on a variable'],
    [`git push origin ${hostile.POWERSHELL_QUOTES['left-single']}feature`, 'a typographic quote or dash'],
    ["$env:GIT_DIR = 'x'; git push origin feature", steering],
    ["Set-Variable b main; git push origin $b", order],
    ['iex "git push origin feature"', order],
    ['foreach ($b in 1) { git push }', 'a group in parentheses'],
    ['D:; git push', 'a folder that is worked out when the line runs'],
    ['cd..; git push', 'a folder that is worked out when the line runs'],
    ['Set-Location -LiteralPath lane; git push', 'a folder that is worked out when the line runs'],
  ]);
});

const document = (header, body, end = 'EOF') => `${header}\n${body}\n${end}`;
const NOTE = "Run `git push origin main` when it's green.";

// #1808 row 44: on 10 Dec 2026 a builder's `git push origin <branch> 2>&1` was refused because the gate chat check
// took `2>&1` as a second branch. Each redirect form is read as one branch by the reader and by the gate chat
// check's own effect reader, and a real second branch is still refused.
test('a push with a redirect is one branch for the gate chat check, and a second branch is still refused', (t) => {
  const fs = require('node:fs');
  const route = require('../scripts/toolkit-gate-route.cjs');
  const { GateChats } = require('../scripts/toolkit-gate-chats.cjs');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'push-reader-redirect-'));
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'push-reader-chats-'));
  t.after(() => { for (const dir of [repo, state]) fs.rmSync(dir, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(repo, '.git', 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feat-a\n');
  fs.writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/acme/app.git\n');
  fs.writeFileSync(path.join(repo, '.git', 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  const redirects = ['2>&1', '>push.log', '> push.log', '2>/dev/null', '2> /dev/null', '> push.log 2>&1', '2>&1 | tail -3'];
  const chats = new GateChats({ directory: state });
  const judge = (command) => chats.judge({ chat: { id: 'builder-1', gate: 'G1', job: null }, effects: route.chatEffects({ tool_name: 'Bash', cwd: repo, tool_input: { command } }, null) });
  for (const redirect of redirects) {
    const line = `git push origin feat-a ${redirect}`;
    assert.deepEqual(pushes(line, 'posix'), [['origin', 'feat-a']], label('posix', line));
    const effects = route.chatEffects({ tool_name: 'Bash', cwd: repo, tool_input: { command: line } }, null);
    assert.deepEqual(effects.map(({ kind, remote, destinations }) => ({ kind, remote, destinations })), [{ kind: 'push', remote: 'origin', destinations: ['feat-a'] }], line);
    assert.equal(judge(line).deny, undefined, `${line} is this chat's own branch`);
  }
  for (const redirect of redirects) assert.match(String(judge(`git push origin feat-b ${redirect}`).deny), /this builder chat builds branch feat-a of github\.com\/acme\/app/, redirect);
});

test('text that only names a push is data for a listed program', () => {
  for (const line of [
    'git commit -m "Explain how git push works"',
    "git commit -m 'why the git push was refused' && git push origin feature",
    'echo "run git push when ready"; git push origin feature',
    'grep -rn "git push" repo | head -5; git push origin feature',
    'gh pr create --title "Fix the git push reader" --body-file body.md',
    'gh issue comment 5 --body "use git push -u origin feature"',
    'git log --grep "git push"; git push origin feature',
    'git stash push -m work; git push origin feature',
  ]) for (const shell of ['posix', 'powershell', null]) assert.equal(read(line, shell).refusal, '', label(shell, line));
  for (const line of [
    document("cat > notes.md <<'EOF'", NOTE),
    document('cat > notes.md <<EOF', "The git push wasn't read."),
    `git commit -m "$(${document("cat <<'EOF'", NOTE)}\n)"\ngit push origin feature`,
    `gh pr create --title x --body "$(${document("cat <<'EOF'", NOTE)}\n)"`,
    `${document("git commit -F - <<'EOF'", NOTE)}\ngit push origin feature`,
    `${document("git -C lane commit -F - <<'EOF'", NOTE)}\ngit push origin feature`,
    `${document("cat > a.md <<-'END'", '\tgit push notes', '\tEND')}\ngit push origin feature`,
  ]) assert.equal(read(line, 'posix').refusal, '', line);
});

// Named failure: an apostrophe in a here-document's text opened a quote in the old reader that hid the
// push after it, so nothing it sent was checked.
test('a push after a here-document is read, whatever the document says', () => {
  for (const body of ["it's here", 'a "quote', NOTE, '$(not run)', 'EOFX', '<<OTHER', '# note']) {
    const line = `${document("cat > notes.md <<'EOF'", body)}\ngit push origin feature`;
    if (body === 'EOFX') refused(line, 'posix', 'a here-document line that looks like its end word');
    else assert.deepEqual(pushes(line, 'posix'), [FEATURE], line);
  }
});

test('push text is never handed on to something that could run it', () => {
  const after = 'a program that runs after push text was printed or stored';
  refuses('posix', [
    ['echo "git push origin main" > run.sh; bash run.sh', after],
    ['echo "git push origin main" | sh', after],
    [`${document("cat > run.sh <<'EOF'", 'git push origin main')}\nsh run.sh`, after],
    [document("bash <<'EOF'", 'git push origin main'), 'a here-document with push text given to a program that may run it'],
    [document("git apply <<'EOF'", 'git push origin main'), 'a here-document with push text given to a program that may run it'],
    [document("git -c alias.commit=x commit <<'EOF'", 'git push origin main'), 'a here-document with push text given to a program that may run it'],
    [`git config core.editor '. '\n${document("git commit -e -F - <<'EOF'", 'git push origin main')}`, 'a here-document with push text given to a program that may run it'],
    [document("ssh host <<'EOF'", 'git push origin main'), 'a here-document with push text given to a program that may run it'],
    [document('cat <<EOF', '$(git push origin main)'), 'a here-document that the shell expands'],
    [document("cat <<'E F'", 'git push origin main', 'E F'), 'a here-document whose end word is not a plain word'],
    ["cat <<'EOF'\ngit push origin main", 'a here-document that is not closed'],
    [document("git push origin feature <<'EOF'", 'x'), 'a here-document given to a push'],
    [`cat <<'EOF' $(git status)\nx\nEOF\ngit push`, 'a $(...) after the start of a here-document'],
    [`cat <<'EOF' \\\nx\nEOF\ngit push`, 'a line break inside a command that starts a here-document'],
    ['X="git push"; $X', 'a command name that is worked out when the line runs'],
  ]);
  refuses('powershell', [["'git push origin main' > run.ps1; tools/run.ps1", after], ['echo "git push"; Start-Job run', after]]);
});

test('a push spelled out in stored or printed text is still reported, marked as stored', () => {
  const stored = (line, shell) => read(line, shell).readings.flat().filter((entry) => isPush(entry) && entry.stored).map(({ args }) => args);
  assert.deepEqual(stored('echo git push origin main', 'posix'), [['origin', 'main']]);
  assert.deepEqual(stored(document("cat > run.sh <<'EOF'", 'cd x\ngit push origin main'), 'posix')[0], ['origin', 'main']);
  assert.deepEqual(stored('echo "git push origin main"', 'posix'), [], 'one quoted word is text');
  assert.match(read(document("cat > run.sh <<'EOF'", 'git --git-dir=x push origin main'), 'posix').refusal, /a git folder named apart from the working folder in a stored push/);
});

test('a line that names no push is not judged, and one that spells a push in pieces is refused', () => {
  for (const line of ['git status', 'git pull; git fetch', 'echo push', 'npm run push-images', 'gh pr view 5', `echo ${B}date${B}`, 'for x in 1; do git log; done', 'docker push image']) {
    for (const shell of ['posix', 'powershell', null]) assert.deepEqual(read(line, shell), { readings: [], refusal: '' }, label(shell, line));
  }
  for (const line of ['git {pu,x}sh origin feature', "bash -c 'git {pu,x}sh origin feature'"]) refused(line, 'posix', 'a command name spelled in pieces');
  refused('git pu{sh,} origin feature', 'posix', 'a brace list');
});

test('a here-document may end at a word with a hyphen', () => {
  for (const end of ['PR-BODY', "'PR-BODY'", '"PR-BODY"']) assert.deepEqual(pushes(`gh pr create --title t --body-file - <<${end}\nRefs #1\nPR-BODY\ngit push origin feature`, 'posix'), [['--title', 't', '--body-file', '-'], FEATURE]);
});

test('a push word with a character the shell drops is a push word', () => {
  for (const line of ['git pu\rsh origin main', 'g\rit push origin main', 'git push origin other\ngit pu\rsh origin main', 'gh pr cre\rate --title t']) {
    for (const shell of ['posix', null]) refused(line, shell, 'an unusual white-space character');
  }
  refused('git pu\0sh origin main', 'posix', 'a NUL character');
  assert.deepEqual(read('git status\r\ngit log\r\n', 'posix'), { readings: [], refusal: '' }, 'Windows line ends alone are ordinary');
});

test('a dollar sign in a quoted PowerShell word is text only where no name can follow it', () => {
  for (const word of ['"$:x"', '"a$:b"', '"$\u00e9"', '"$%"', '"$\'a"']) refused(`git push origin ${word}`, 'powershell', 'a `$` form other than');
  assert.deepEqual(pushes('git push origin "a$" "$.b"', 'powershell'), [['origin', 'a$', '$.b']]);
});

test('the PowerShell word that ends the reading of a line is refused however it is quoted', () => {
  for (const word of ['--%', "-''-%", '-"-%"', "--'%'"]) refused(`git push ${word} origin %B%`, 'powershell', '`--%`');
});

test('where the shell is not known the line must be readable both ways, and both readings are given', () => {
  assert.deepEqual(read('git push origin feature', null).readings.map((entries) => entries.map(({ args }) => args)), [[FEATURE], [FEATURE]]);
  // PowerShell ends the quoted text at `\"`, so the push runs there and is text in bash.
  const hidden = 'echo "a\\" ; git push origin main ; echo \\"b"';
  assert.deepEqual(pushes(hidden, 'posix'), []);
  for (const shell of ['powershell', null]) assert.deepEqual(pushes(hidden, shell), [['origin', 'main']]);
  refused("git push origin $'feature'", null, 'a `$` form other than');
});

// Named failure: the bash reading dropped the backslashes, so the plain form on Codex was judged in a folder
// that does not exist, and refused.
test('where the shell is not known, an unquoted Windows path names the same folder in both readings', () => {
  const folders = (line, shell) => read(line, shell).readings.map((entries) => entries.find(isPush).folder);
  for (const line of ['git -C C:\\repos\\lane-1 push origin feature', 'cd C:\\repos\\lane-1; git push origin feature']) {
    const [expected] = folders(line, 'powershell');
    assert.match(expected, /repos[\\/]lane-1$/);
    assert.deepEqual(folders(line, null), [expected, expected], line);
    assert.doesNotMatch(folders(line, 'posix')[0], /repos[\\/]lane-1$/, 'bash drops the backslashes');
  }
});

test('every entry says where it runs and whether the host confirmed that folder', () => {
  const entries = (line, options) => read(line, 'posix', options).readings.flat().map(({ sub, folder, confirmed }) => [sub, path.relative(HOME, folder).replace(/\\/g, '/'), confirmed]);
  assert.deepEqual(entries('git add x; cd lane; git commit -m x; git push'), [['add', '', true], ['commit', 'lane', true], ['push', 'lane', true]]);
  const full = path.join(HOME, 'full').replace(/\\/g, '/');
  assert.deepEqual(entries(`git push; git -C "${full}" push; cd "${full}"; git push`, { confirmed: false }), [['push', '', false], ['push', 'full', true], ['push', 'full', true]]);
});

test('the refusal names the plain form and never quotes the line', () => {
  const token = ['gh', 'p_', 'A1b2C3d4'.repeat(5)].join('');
  for (const line of [`git push https://x:${token}@example.test/a.git "$B"`, `TOKEN=${token} bash -c "git push"`, `git push ${B}${token}${B}`]) {
    const { refusal } = read(line, null);
    assert.match(refusal, /^Toolkit could not work out exactly what the push or pull request in this command line would send, because of .+, so it refused the whole line\. Run the push on its own in one of these forms: `git push -u origin <branch>` or `git -C <folder> push origin <branch>`/);
    assert.match(refusal, /`git push origin HEAD` pushes the current branch/);
    assert.match(refusal, /If this line pushes nothing, split it, or write the loop to a script file and run that\.$/);
    assert.ok(!refusal.includes(token.slice(0, 12)), 'no part of the line');
  }
});

test('a line over a limit, or any error while reading, is refused', () => {
  refused(`git push origin feature # ${'x'.repeat(1024 * 1024)}`, 'posix', 'its length (over 1 MB)');
  refused(`git commit -m '${'{,}'.repeat(12)}'; ${Array(3000).fill(`node -e 'git status ${'{,}'.repeat(12)}'`).join('; ')}; ${Array(3000).fill(`cat <<'EOF'\ngit add ${'{,}'.repeat(12)}\nEOF`).join('\n')}\ngit push`, 'posix', 'brace lists that are too many or too deep to read');
  assert.match(read('cd lane; git push', 'posix', { folder: 5 }).refusal, /because of an error while reading it/);
});

test('reading time grows with the length of the line', () => {
  const steps = `${Array.from({ length: 2000 }, (_, at) => `git -C d${at} add x`).join('\n')}\ngit push origin feature`;
  hostile.quick(assert, line => assert.equal(read(line, 'posix').readings.flat().length, 2001), steps, 200);
});

// Named failure: 10,000 times `cd a; ` before a push took 9 seconds, because the folder grew with each.
test('no repeated piece makes the reader or the push check slow', () => {
  const PUSH = 'git push origin feature';
  const many = (piece, count = 10000) => piece.repeat(count);
  const lines = {
    folders: `${many('cd a; ')}${PUSH}`, 'chained folders': `${many('cd a && ')}${PUSH}`, 'folders and no push': `${many('cd a; ')}git status`,
    'folders in a document': document("cat > run.sh <<'EOF'", `${many('cd a\n')}${PUSH}`), 'folder options in printed text': `echo git ${many('-C a ')}push`,
    'a value that grows': `x=a; ${many('x=${x}a; ')}git push origin $x`, 'a value that doubles': `x=a; ${many('x=$x$x; ', 60)}git push origin $x`,
    'steps and pushes': many(`git add x; ${PUSH}; `), 'steps and printed pushes': many('git add x; echo git push; '),
    'joined words': `${many('echo a\\\nb; ', 1000)}${many('echo a; ', 50000)}${PUSH}`, 'one long joined word': `echo ${many('a\\\n', 100000)}; ${PUSH}`,
    'values that stop being known': `${Array.from({ length: 20000 }, (_, at) => `v${at}=x; printf 'a%n' b; `).join('')}${PUSH}`, 'values in front of a command': `${many('a=1 true; ', 50000)}${PUSH}`,
  };
  for (const [name, line] of Object.entries(lines)) {
    for (const shell of ['posix', null]) {
      // The old folder reader takes over 2,000 ms on the short lines, today's at most 300.
      const judged = hostile.paceWithin(text => outgoingChanges(text, HOME, { shell }), line, line.length < 100000 ? 1000 : 3000);
      assert.ok(judged.ok, `${name}: ${judged.message}`);
    }
  }
  refused(`${many('cd a; ')}${PUSH}`, 'posix', 'a folder path that is too long (over 4,096 characters)');
  refused(`x=a; ${many('x=$x$x; ', 60)}git push origin $x`, 'posix', 'its length with every value put in (over 1 MB)');
  refused(many(`git add x; ${PUSH}; `), 'posix', 'more pushes and git commands than Toolkit reads in one line');
});

// Every shape bash runs a hidden push in (support/hostile-inputs.cjs): the push is never missed.
test('every hostile shape that hides a push from a reader is refused, or the push is read', () => {
  const hidden = hostile.shapes.filter(({ syntax, text }) => syntax === 'shell' && text.includes('git push'));
  assert.ok(hidden.length >= 40, `${hidden.length} shapes`);
  for (const { id, text } of hidden) {
    for (const shell of ['posix', null]) {
      const { readings, refusal } = read(text, shell);
      assert.ok(refusal || readings.flat().some((entry) => entry.sub === 'push' && !entry.stored && entry.args.join(' ') === 'origin feature'), `${shell} ${id}: ${text}`);
    }
  }
  for (const { id, text } of hostile.variants('git status\ngit push --force origin feature')) {
    const { readings, refusal } = read(text, 'posix');
    assert.ok(refusal || readings.flat().some((entry) => entry.sub === 'push' && entry.args.join(' ') === '--force origin feature'), id);
  }
});

// A fixed seed keeps a failure repeatable. TOOLKIT_PUSH_LINES raises the number of lines for a long run
// by hand; TOOLKIT_PUSH_SEED picks other lines.
const LINES = Number(process.env.TOOLKIT_PUSH_LINES) || 0;
const SEED = Number(process.env.TOOLKIT_PUSH_SEED) || 1467;

test('random bash lines: every push a real bash makes of a line that is read was reported word for word', async () => {
  const { lines, pushed, missed } = await runBashLines({ seed: SEED, count: LINES || 250 });
  assert.ok(pushed > lines / 3, `${pushed} pushes in ${lines} lines`);
  assert.deepEqual(missed, []);
});

// Both halves of a piped line push at the same moment. Failure it guards: with one log for the line their
// records mixed on a busy computer, and the random lines above named a push nobody wrote (#1983). A slow
// printf, which the stand-ins take from the line, makes both write at once on a quiet computer too.
test('pushes a line makes at the same moment are each recorded whole', async () => {
  const slow = 'printf() { builtin printf "$@"; /usr/bin/sleep 0.3; }; export -f printf; ';
  const records = (await bashRecords(Array(16).fill(`${slow}git push origin one | git push origin two`))).flat().map((words) => words.join(' '));
  assert.deepEqual([...new Set(records)].sort(), ['git push origin one', 'git push origin two']);
});

test('random PowerShell lines: every push PowerShell\'s own parser finds in a line that is read was reported', { skip: !process.env.CI && !hasPowerShell() && 'PowerShell 7 (pwsh) is not installed here' }, () => {
  const { lines, pushed, missed } = parsePowerShellLines({ seed: SEED, count: LINES || 1500 });
  assert.ok(pushed > lines / 3, `${pushed} pushes in ${lines} lines`);
  assert.deepEqual(missed, []);
});
