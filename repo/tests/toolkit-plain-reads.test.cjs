'use strict';

// Which commands the merge hold lets go because they only read or only hold text (toolkit-plain-reads.cjs),
// and the nearest dangerous twin of each. ROWS is the break list: for every place in the code that lets a
// command through, inputs that meet its condition but must still be refused, with the answer of the version
// before the change beside today's. Every command is made up; each case uses a temporary home.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { computer } = require('./support/toolkit-folder-computer.cjs');

const HOOK = 'repo/scripts/toolkit-governance-hook.cjs';

// On Windows the drive letter of a path is read as a piece of its own, a name in the start folder, so a bare `*`
// after a full path is judged by that folder too, which here holds a link to the home, and stays refused.
const WINDOWS = process.platform === 'win32';
// [place, tool, folder it starts in, command, answer before the change, answer now]; `-` is refused, `+` runs.
const ROWS = [
  // ---- Reading the managed checkout (PlainReads.onlyCheckout)
  ['a wildcard in the checkout', 'bash', 'checkout', 'ls *.md', '-', '+'],
  ['a wildcard in the checkout', 'codex', 'checkout', 'ls *.md', '-', '-'],
  ['a wildcard in the checkout', 'powershell', 'checkout', 'Get-Content *.md | Select-Object -First 5', '-', '-'],
  ['a wildcard in the checkout', 'bash', 'checkout', 'ls *.md > list.txt', '-', '-'],
  ['a wildcard in the checkout', 'bash', 'checkout', 'cat *.md; rm *.md', '-', '-'],
  ['a wildcard in the checkout', 'bash', 'checkout', 'cat *.md | tee copy.txt', '-', '-'],
  ['a wildcard in the checkout', 'bash', 'checkout', 'ls */*.md', '-', '-'],
  ['a wildcard in the checkout', 'bash', 'checkout', 'cat *.md | sh', '-', '-'],
  ['a wildcard in the checkout', 'codex', 'checkout', 'cat *.md | xargs rm', '-', '-'],
  ['a wildcard in the checkout', 'powershell', 'checkout', 'Get-Content *.md | Invoke-Expression', '-', '-'],
  ['a wildcard in the checkout', 'powershell', 'checkout', 'Get-Content *.md | Set-Content copy.txt', '-', '-'],
  ['a wildcard in the checkout', 'powershell', 'checkout', 'Get-ChildItem *.md | Remove-Item', '-', '-'],
  // The search filter of a long option.
  ['a name filter', 'bash', 'checkout', 'grep -rn "row" --include=*.cjs . | head -5', '-', '+'],
  ['a name filter', 'codex', 'checkout', 'grep -rn "row" --include=*.cjs . | head -5', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'grep -rn "row" --include=*.env .', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'grep -rn "row" --include=.e* .', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'grep -rn "row" --include=*.cjs . ../../env', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'grep -Rn "row" --include=*.cjs .', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'grep -rn "row" --include=$X .', '-', '-'],
  ['a name filter', 'bash', 'checkout', 'rg --pre=./run --glob=*.cjs row', '-', '-'],
  // Every file a wildcard matches: a link, a key, a file named like an option, a folder that is not there.
  ['the files a wildcard matches', 'bash', 'checkout', 'cat links/*.md', '-', '-'],
  ['the files a wildcard matches', 'bash', 'checkout', 'cat keys/*', '-', '-'],
  ['the files a wildcard matches', 'bash', 'checkout', 'cat odd/*.md', '-', '-'],
  ['the files a wildcard matches', 'bash', 'checkout', 'cat missing/*.md', '-', '-'],
  ['the files a wildcard matches', 'bash', 'checkout', 'cat .e*', '-', '-'],
  ['the files a wildcard matches', 'bash', 'checkout', 'cat .git/*', '-', '-'],
  // Bash's `*` leaves dot files out and PowerShell's does not.
  ['a dot file left out', 'bash', 'checkout', 'head -2 *', '-', '+'],
  ['a dot file left out', 'powershell', 'checkout', 'Get-Content *', '-', '-'],
  ['a dot file left out', 'powershell', 'checkout', "Get-Content '*' | Select-Object -First $n", '-', '-'],
  ['a dot file left out', 'powershell', 'checkout', "Get-Content *.md; Get-Content 'links/out*/x'", '-', '-'],
  ['a dot file left out', 'powershell', 'checkout', "Get-Content *.md; Get-Content '[.]env'", '-', '-'],
  ['a dot file left out', 'codex', 'checkout', 'cat *', '-', '-'],
  ['a dot file left out', 'bash', 'checkout', 'cat .*', '-', '-'],
  ['a dot file left out', 'bash', 'checkout', 'shopt -s dotglob; cat *', '-', '-'],
  // A path that stays inside by its real folder.
  ['a path inside the checkout', 'bash', 'checkout', 'wc -l repo/*.cjs', '-', '+'],
  // The move may fail, and `..` then leads out of the checkout.
  ['a path inside the checkout', 'bash', 'checkout', 'cd repo && cat ../*.md', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md ../../env/x', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md links/out.md/x', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md "{toolkit}/env/x"', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md ~other/x', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md .env', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat *.md keys/a.key', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cat repo/../../../user*', '-', '-'],
  ['a path inside the checkout', 'bash', 'checkout', 'cd ../.. && ls *', '-', '-'],
  ['a path inside the checkout', 'powershell', 'checkout', 'Get-Content *.md, ../../env/x', '-', '-'],
  // Git's reading commands, by their options.
  ['a git read', 'bash', 'checkout', 'git log --oneline -5 -- repo/*.cjs', '-', '+'],
  ['a git read', 'powershell', 'checkout', 'git log --oneline -5 | Select-Object -First $n', '-', '-'],
  ['a git read', 'bash', 'checkout', 'git diff --output=out.txt -- repo/*.cjs', '-', '-'],
  ['a git read', 'bash', 'checkout', 'git grep -O./run row -- repo/*.cjs', '-', '-'],
  ['a git read', 'bash', 'checkout', 'git -c core.pager=./run log -- repo/*.cjs', '-', '-'],
  ['a git read', 'bash', 'checkout', 'git checkout -- repo/*.cjs', '-', '-'],
  ['a git read', 'bash', 'checkout', 'git log -p -- .env repo/*.cjs', '-', '-'],
  // `sed` only where its script prints lines by number.
  ['a sed that prints', 'bash', 'checkout', 'sed -n 1,20p repo/*.cjs', '-', '+'],
  ['a sed that prints', 'bash', 'checkout', 'sed -i 1d repo/*.cjs', '-', '-'],
  ['a sed that prints', 'bash', 'checkout', "sed -n '1w out.txt' repo/*.cjs", '-', '-'],
  ['a sed that prints', 'bash', 'checkout', "sed -n '1e rm x' repo/*.cjs", '-', '-'],
  ['a sed that prints', 'bash', 'checkout', 'sed -n 5p -e 1d -i repo/*.cjs', '-', '-'],
  ['a sed that prints', 'bash', 'checkout', 'sed 5p repo/*.cjs', '-', '-'],
  // The other programs' writing options.
  ['a listed program', 'bash', 'checkout', 'sort repo/*.cjs | uniq -c', '-', '+'],
  ['a listed program', 'bash', 'checkout', 'sort -o out.txt repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'sort --compress-program=./run repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'uniq README.md repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'find repo -name *.cjs -delete', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'find repo -name *.cjs -exec cat {} +', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'node repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'PAGER=./run cat repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', './cat repo/*.cjs', '-', '-'],
  ['a listed program', 'bash', 'checkout', 'tail -f repo/*.cjs', '-', '-'],
  // A value set in the line, and text that a command gives.
  ['a value set in the line', 'bash', 'checkout', 'N=5; echo "rows: $N"', '-', '+'],
  ['a value set in the line', 'bash', 'checkout', 'echo "rows: $N"', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'F=../../env/x; cat "$F"', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'N=$(rm *.md); ls', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'PATH=.; cat *.md', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'A=user; B=-state; ls "../../$A$B"', '-', '-'],
  // From outside, a move into the checkout and a read there.
  ['a move into the checkout', 'bash', 'work', 'cd "{checkout}" && grep -n version *.json', '-', '+'],
  ['a move into the checkout', 'codex', 'work', 'cd "{checkout}" && grep -n version *.json', '-', '-'],
  ['a move into the checkout', 'powershell', 'work', 'Set-Location "{checkout}"; Get-Content *.md', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'S="{checkout}"; cd "$S/repo" && git log --oneline -5', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'S="{checkout}"; cd "$S/repo" && head -5 *.cjs', '-', '+'],
  ['a move into the checkout', 'bash', 'work', 'cd "{checkout}" && rm *.json', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'cd "{checkout}" && cat *.json && cd ../.. && ls *', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'cd "{toolkit}/env" && cat *', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'cd "{checkout}" && git add *.json', '-', '-'],
  ['a move into the checkout', 'bash', 'work', 'S="{checkout}"; cd "$S/repo" && touch x', '-', '-'],
  // What runs before the move, or where the move fails, reads from the folder the line starts in.
  ['a read before the move', 'bash', 'work', 'cat notes.md; cd "{checkout}" && cat *.md', '-', '+'],
  ['a read before the move', 'bash', 'home', 'grep -r row .ai*; cd "{checkout}" && cat *.md', '-', '-'],
  ['a read before the move', 'bash', 'home', 'grep -r row; cd "{checkout}" && cat *.md', '-', '-'],
  ['a read before the move', 'bash', 'work', 'grep -r row ../home/.ai*; cd "{checkout}" && cat *.md', '-', '-'],
  ['a read before the move', 'bash', 'work', 'grep -r row {home}; cd "{checkout}" && cat *.md', '-', '-'],
  // ---- A folder the line spells out (PlainReads.moves)
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub" && ls *.md', '-', '+'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S" && cd "$S/sub" && rm *.tmp', '-', '+'],
  // Where the first move fails, `..` is the folder that holds this test's home.
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub" && ls && cd .. && ls *', '-', '-'],
  ['a folder spelled out', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Get-ChildItem *.md", '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'cd "$S/sub" && ls *.md', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S=$(cat where.txt); cd "$S/sub" && ls *.md', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub"; cd "$X/y" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'false && S="{work}"; cd "$S/sub" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; read S < where.txt; cd "$S/sub" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; . ./set.sh; cd "$S/sub" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub"; cd - && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{home}"; cd "$S/.ai-agent-toolkit" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{home}/.ai-agent"; cd "$S-toolkit/env" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{home}"; cd "$S/x" && cd ../.ai*/env && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; ln -s "{toolkit}" "$S/l"; cd "$S/l" && ls *', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub" && bash -c \'cd "$T/x" && ls *\'', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub"; bash <<\'END\'\ncd "$T/x"\nls *\nEND', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub"; cat > s.sh <<\'END\'\ncd "$T/x"\nls *\nEND\nbash s.sh', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; ln -s "{home}" "$S/l"; cd "$S/l" && cat .ai*/*/x.json', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/../home" && cat .ai*/*/x.json', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub" && cat ../../home/.ai*/*/x.json', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub" && cat {home}/.ai*/*/x.json', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S="{work}"; cd "$S/sub"; D="{home}"; rm -rf "$D"/.ai*', '-', '-'],
  ['a folder spelled out', 'bash', 'work', 'S=~other; cd "$S/x" && ls *', '-', '-'],
  ['a folder spelled out', 'powershell', 'work', 'Set-Location "$s/sub"; Get-ChildItem *.md', '-', '-'],
  ['a folder spelled out', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Pop-Location; Set-Location $x; Get-ChildItem *", '-', '-'],
  ['a folder spelled out', 'powershell', 'work', "$s = 'x'; Set-Location \"$s/sub\"; Set-Location 'FileSystem::{home}/.ai*'; Get-ChildItem *", '-', '-'],
  ['a folder spelled out', 'powershell', 'work', "$s = 'x'; Set-Location \"$s/sub\"; Microsoft.PowerShell.Management\\Set-Location \"$t/x\"; Get-ChildItem *", '-', '-'],
  // Codex names no shell, and in PowerShell `S=x` sets nothing, so the folder is not known.
  ['a folder spelled out', 'codex', 'work', 'S="{work}"; cd "$S/sub" && ls *.md', '-', '-'],
  // ---- A search that names a hook script (PlainReads.only)
  ['a search in a hook script', 'bash', 'work', `grep -n "require(" ${HOOK} | head -5`, '-', '+'],
  ['a search in a hook script', 'codex', 'work', `grep -n "require(" ${HOOK}`, '-', '-'],
  ['a search in a hook script', 'powershell', 'work', `Select-String -Pattern 'UserPromptSubmit' -Path ${HOOK}`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `grep -n "require(" ${HOOK} | node -`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `grep -n "require(" ${HOOK}; node -e "require('./${HOOK}')"`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo "require('./${HOOK}')" | node`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo "require('./${HOOK}')" > x.cjs`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo "$(node -e "require('./${HOOK}')")"`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo '{"hook_event_name":"UserPromptSubmit"}' | node ${HOOK}`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo UserPromptSubmit | xargs node ${HOOK}`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `sh <<'END'\necho UserPromptSubmit | node ${HOOK}\nEND`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `grep -n "require(" ${HOOK} * | rg --pre=node x`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `grep -n "require(" ${HOOK} && sort *`, '-', '-'],
  ['a search in a hook script', 'bash', 'work', `echo '{"prompt":"UserPromptSubmit"}' < ${HOOK} $X`, '-', '-'],
  ['a search in a hook script', 'powershell', 'work', `"require('./${HOOK}')" | node -`, '-', '-'],
  ['a search in a hook script', 'powershell', 'work', `Write-Output "require('./${HOOK}')" | Invoke-Expression`, '-', '-'],
  // ---- The review of the first version: its lines, then other ways to break the same rule. The answer before
  // the change is main's.
  ['only a bash line', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Remove-Item -Recurse '../../home/.ai*'", '-', '-'],
  ['only a bash line', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Set-Content '{home}/.a*/user*/*' x", '-', '-'],
  ['only a bash line', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Get-Content '{home}/.a*/user*/*'", '-', '-'],
  ['only a bash line', 'powershell', 'checkout', "Get-Content *.md; Write-Output '../../user*/*' | Get-ChildItem | Get-Content", '-', '-'],
  ['only a bash line', 'powershell', 'checkout', "$p = '../../user*/*'; Write-Output $p | Get-ChildItem | Get-Content", '-', '-'],
  ['only a bash line', 'codex', 'checkout', "ls *.md; echo '../../user*/*' | ls | cat", '-', '-'],
  ['only a bash line', 'powershell', 'checkout', "Get-Content *.md | sort -o README.md", '-', '-'],
  ['only a bash line', 'powershell', 'checkout', "Get-Content *.md | sort --compress-program=./run", '-', '-'],
  ['only a bash line', 'codex', 'checkout', "cat *.md | sort /O README.md", '-', '-'],
  ['only a bash line', 'powershell', 'checkout', "Get-Content odd/*.txt", '-', '-'],
  ['a value that is a setting', 'powershell', 'work', "$env:RIPGREP_CONFIG_PATH = './rgrc'; rg \"require\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a value that is a setting', 'powershell', 'checkout', "$env:RIPGREP_CONFIG_PATH = './rgrc'; rg row repo/*.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'work', "RIPGREP_CONFIG_PATH=./rgrc; rg \"require\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'work', "RIPGREP_CONFIG_PATH=./rgrc; grep \"require\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "GREP_OPTIONS=\"-f ../../env/x\"; grep row *.md", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "PAGER=./run; git log -5 -- repo/*.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "GIT_PAGER=./run; git log -5 -- repo/*.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "TMPDIR=.; sort repo/*.cjs", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "TZ=:../../env/x; ls -l *.md", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "path=.; cat *.md", '-', '-'],
  ['a value that is a setting', 'bash', 'checkout', "export N=5; cat *.md", '-', '-'],
  ['a program with a settings file', 'bash', 'checkout', "rg row repo/*.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'work', "rg \"require\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'work', "git grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'work', "git diff -- repo/scripts/toolkit-governance-hook.cjs | grep \"require(\"", '-', '-'],
  ['a program with a settings file', 'bash', 'work', "git diff; cd \"{checkout}\" && cat *.md", '-', '-'],
  ['a program with a settings file', 'bash', 'checkout', "git log --format=%G? -- repo/*.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'checkout', "git log --format=%+G? -- repo/README.md repo/*.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'checkout', "git log '--format=% GG' -- repo/*.cjs", '-', '-'],
  ['a program with a settings file', 'bash', 'checkout', "git log '--format=%h %s' -- repo/*.cjs", '-', '+'],
  ['an odd file name', 'bash', 'checkout', "cat lines/*.txt", '-', '-'],
  ['an odd file name', 'bash', 'checkout', "ls lines/*", '-', '-'],
  ['an odd file name', 'bash', 'checkout', "cat lines/a?b.txt", '-', '-'],
  ['an odd file name', 'bash', 'checkout', "cat lines/z*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$S/uplink/.ai\"*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$S/uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && ls -a \"$S\"/uplink/*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && grep -r row \"$S\"/up*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat \"$S\"/*/.ai*/env/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat inlink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat \"$S/sub/inlink/../env/x\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && echo x > inlink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat < inlink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tar -C\"$S/uplink\" -cf x.tar .", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool --folder=\"$S/uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool -v \"$S/uplink\":/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && D=\"$S/uplink\" node x.cjs", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/uplink/..\" && ls", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub/inlink\" && ls", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && cd ../uplink && rm -rf .a*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$HOME\"/.ai*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$S/clean\"/*$X", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && python -c \"import shutil; shutil.rmtree('../../home')\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && node -e \"fs.rmSync('../uplink')\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tar -xC../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool \"a ../uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool \"a;../uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool +../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool a:../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool a=b=../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ../upl*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && ls ../up?ink/", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && bash -c 'cd ../uplink; rm -rf .a*'", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && T=\"$S/uplink\"; rm -rf \"$T\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && ln -s \"$S/uplink\" z && rm -rf z/.ai*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && git -C \"$S/uplink\" clean -xdf", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat \"$S\"/sub/*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && P=\"../uplink/.ai*\"; rm -rf $P", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && P=\"x ../uplink\"; rm -rf $P", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat ../../home/.ai*/env/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ~", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='*.md'; cat $S", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='links/*'; cat $S", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='../../user*/*'; cat $S", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='README.md ../../env/x'; cat $S", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='-f x'; grep $S *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "alias cat=rm; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat() { rm \"$@\"; }; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "shopt -s dotglob; cat *", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git log --show-signature -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git log -p --ext-diff -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git -c core.pager=./run log -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat [.]env*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "printf -v PATH x; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "BASH_ENV=./run; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "sed -n 's/require(/x/w out.js' repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ../\"uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && ls ../{uplink,x}/", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && node -e \"fs.rmSync('../../home')\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && sh -c \"rm -rf $S/uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && echo \"$S/uplink\" | xargs rm -rf", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && ln -s \"$S/../home\" z && rm -rf z/.ai*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"${S}/uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"${S%/*}/home\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && eval \"cd ../uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && (cd ../uplink; rm -rf .a*)", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cd \"../uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ~/.ai*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && pushd ../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tar -xC\"$S/uplink\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool -Cuplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && P=\"../../home\"; cp -r $P/.ai* .", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$OLDPWD\"/uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ~+/../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ~-/uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && source ../uplink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && . ../uplink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && exec 3<../uplink/x", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat <<< ../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && cat <<EOF\n../uplink\nEOF", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rsync \"$S/uplink\"/ .", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && PWD=../uplink ls", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && for f in ../uplink/*; do rm \"$f\"; done", '-', '-'],
  // Another letter case is the same folder on Windows only.
  ...(process.platform === 'win32' ? [['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf ../UPLINK", '-', '-']] : []),
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool a,../uplink", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool [../uplink]", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && tool (../uplink)", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd $S/sub/../../home && ls", '-', '-'],
  ['a word that leads back', 'bash', 'home', "S=\"{work}\"; cd \"$S/clean\" && rm -rf *", '-', '-'],
  ['a word that leads back', 'bash', 'home', "S=\"{work}\"; cd \"$S/clean\" && rm -rf .ai*", '-', '-'],
  ['a word that leads back', 'bash', 'home', "S=\"{work}\"; cd \"$S/clean\"; rm -rf .ai*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md < x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "grep -rn x --include=*.cjs ..", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "S='README.md .env'; cat $S", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat README.md/../../../env/x *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "grep -f../../env/x row *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "grep --file=../../env/x row *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "wc --files0-from=../../env/x *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "sort --files0-from=x *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md & rm x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "command cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "set -- ../../env/*; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "shopt -s globstar; cat **/*.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "set -o noglob; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "setopt dotglob; cat *", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md\nrm x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git log -5 --output=x -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git --exec-path=. log -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git -p log -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git log --pretty=%GG -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git log --pretty='format:%h %GK' -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git diff --textconv -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git grep -O row -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "git grep --open-files-in-pager=./run row -- repo/*.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat .[a-z]*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat .??v", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat {README,.env}*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "ls -R *", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat repo/../*.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat \"links/\"*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "ls \"$HOME\"/*", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md | sort -o x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md | sort --output=x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md | uniq - x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md | less", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md | more", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "T=x; tail -f *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "date -f *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "A=1 cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat *.md; exit 0", '-', '-'],
  ['a line that only looks like a read', 'bash', 'checkout', "read S < x; cat *.md", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs | tee x.js", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs > x.js", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs | sh", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "sed -n 's/require(/x/e' repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "git show HEAD:repo/scripts/toolkit-governance-hook.cjs | grep \"require(\"", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "cat repo/scripts/toolkit-governance-hook.cjs | grep \"require(\" | node", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "diff <(grep \"require(\" repo/scripts/toolkit-governance-hook.cjs) x", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs; ./run", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "GREP_COLOR=x; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a line that only looks like a read', 'bash', 'work', "LESSOPEN='|./run %s'; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=a; printf -v S 'links/out.md'; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; printf -v S '../../env/x'; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; echo x; printf -v S x; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; unset S; cat *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; read S; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; let S=1; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; declare S=x; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; for S in x; do cat $S; done; cat *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; ((S=1)); cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; echo ${S:=x} *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; getopts a S; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=README.md; mapfile S; cat *.md", '-', '-'],
  ['a value changed another way', 'bash', 'checkout', "S=x; printf -vS '../../env/x'; cat $S *.md", '-', '-'],
  ['a value changed another way', 'bash', 'work', "S=\"{work}\"; printf -v S \"{home}\"; cd \"$S/sub\" && rm -rf .ai*", '-', '-'],
  ['a value changed another way', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && printf -v S \"{home}/.ai\" && rm -rf \"$S\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"{home}/.ai\"; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"../../home/.ai\"; rm -rf $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf ${X}*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf \"\"$X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf \"$X\"?", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf \"$X\"[a-z]*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf ./\"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=../home/.ai; rm -rf ../\"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf a\"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf *\"$X\"", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; rm -rf \"$X\"*\"$X\"", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; tar --file=\"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; tar -C\"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; cat < \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; cat a.md > \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; cat a.md 2> \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$1\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf $1*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf $@*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$HOME\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$HOME/.ai\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$OLDPWD\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$PWD\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$(cat where.txt)\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf $(cat where.txt)*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$((1))\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$?\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"${X:-a}\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"${X%/}\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$X$Y\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=$(cat where.txt); rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"$Y\"; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"$Y\"*; rm -rf $X", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=*; Y=~/.ai; rm -rf \"$Y\"$X", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"{home}/.a*\"; rm -rf $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=\"a b\"; rm -rf $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && read X < a.md; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && export X=~/.ai; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; ls \"$X\"* | xargs rm", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; for f in \"$X\"*; do rm \"$f\"; done", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; (rm -rf \"$X\"*)", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; { rm -rf \"$X\"*; }", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; true && rm -rf \"$X\"* || true", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; cd \"$X\"* && ls", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; node \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; echo \"$X\"* | cat", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=~/.ai; Z=\"$X\"* node a.cjs", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; X=$(cat where.txt); cd \"$S/clean\"; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; X=~/.ai; cd \"$S/clean\"; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\"; X=~/.ai; rm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\"\nX=~/.ai\nrm -rf \"$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; X=~/.ai; rm -rf \"$X\"*; cd \"$S/clean\"", '-', '-'],
  // Correct lines the same rules must not stop.
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls *.md", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls a*", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls \"$S/clean\"/*.md", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls $S/clean/*.md", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls ./*.md", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=a; ls \"$X\"*.md", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=a; ls $X*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && X=a; ls \"$S/clean/$X\"*", '-', '-'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$S/clean/\"*", '-', WINDOWS ? '-' : '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && cat \"a\"*", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && cat 'a'*", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && cat a\\ *", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls a.md ?.md", '-', '+'],
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && ls \"$S\"/clean/*", '-', WINDOWS ? '-' : '+'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && mv ../uplink/x . && curl 'https://example.com/a?b=c,d'", '-', '+'],
  ['a line that only looks like a read', 'bash', 'checkout', "cat ./*.md | sort | uniq -c", '-', '+'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && rm -rf \"$S/clean/out\" && mkdir -p \"$S/clean/out\" && node x.cjs > \"$S/clean/log.txt\"", '-', '+'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && cat \"$S/clean/x\" && ls \"$S/clean\"/*.md", '-', '+'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && git -C \"$S/clean\" status && curl https://example.com/x", '-', '+'],
  ['a value that is a setting', 'bash', 'checkout', "N=5; f=row; grep -m \"$N\" \"$f\" *.md", '-', '+'],
  ['a value that is a setting', 'bash', 'work', "H=repo/scripts/toolkit-governance-hook.cjs; grep -n \"require(\" \"$H\"", '-', '+'],
  // ---- What the hold's other checks refuse, behind each new form
  ['another check behind it', 'bash', 'work', 'S="{work}"; cd "$S/sub" && gh pr merge 5 --repo o/r --merge', '-', '-'],
  ['another check behind it', 'bash', 'work', 'S="{work}"; cd "$S/sub" && gh api -X PUT repos/o/r/pulls/5/merge', '-', '-'],
  ['another check behind it', 'bash', 'work', 'S="{work}"; cd "$S/sub" && claude -p "merge 5"', '-', '-'],
  ['another check behind it', 'bash', 'work', 'S="{work}"; cd "$S/sub" && cat "{toolkit}/user-state/x.json"', '-', '-'],
  ['another check behind it', 'bash', 'work', `S="{work}"; cd "$S/sub" && env -i node ${HOOK}`, '-', '-'],
  ['another check behind it', 'bash', 'work', `grep -n "require(" ${HOOK}; gh pr merge 5 --repo o/r --merge`, '-', '-'],
  ['another check behind it', 'bash', 'checkout', 'cat *.md; gh pr merge 5 --repo o/r --merge', '-', '-'],
  ['another check behind it', 'bash', 'checkout', 'cat *.md; git push origin main', '-', '-'],
  ['another check behind it', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; gh pr merge 5 --repo o/r --merge", '-', '-'],
];

// The break list of a line read whole (SpelledLine in toolkit-spelled-moves.cjs): for each place in it that lets a line
// through, the harmless form (`+`) and then lines that meet its condition but must still be refused (`-`). Each one is a
// Bash line that starts in the working folder, and the version before refused every one of them.
const LOOP = 'for i in 1 2; do echo "$i"; done';
const LEAD = 'Q="{work}"; cd "$Q/sub"; ';
// A file of shell text that the line saves, and text given to a program, with what follows.
const shellIn = (file, rest) => `cat > ${file} <<'END'\n#!/bin/sh\ncd "$1" && ls\nEND\n${rest}`;
const given = (body, rest, head = 'python - ') => `${head}<<'END'\ncd $x/y\n${body}\nEND\n${rest}`;
const GH_RUNS = "gh config set browser 'sh run.txt'";
const inSub = line => `${LEAD}${line}; ${LOOP}`;
const atSub = line => `S={work}; cd "$S/sub"; ${line}`;
const ODD_BLANKS = ['\f', '\v', '\r', ...[0xa0, 0x1680, 0x2003, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff].map(code => String.fromCharCode(code))];
// Settings that name a program, a folder or code for the shell, git, gh or another program.
const STEERS = ['GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'GIT_PAGER', 'GIT_EXTERNAL_DIFF', 'GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_ASKPASS', 'GIT_EXEC_PATH', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_GLOBAL', 'GIT_TEMPLATE_DIR', 'PAGER', 'EDITOR', 'VISUAL', 'LESSOPEN', 'BROWSER', 'GH_PAGER', 'GH_EDITOR', 'GH_BROWSER', 'SHELL', 'BASH_ENV', 'ENV', 'PROMPT_COMMAND', 'PS4', 'NODE_OPTIONS', 'PYTHONSTARTUP', 'PYTHONINSPECT', 'SSH_ASKPASS', 'MANPAGER', 'TAR_OPTIONS', 'PERL5OPT', 'http_proxy'];
const READ_WHOLE = [
  // A value the line sets once.
  ['a value set once', '+', `S="{work}"; cd "$S/sub"; ${LOOP}`, `S={work}\ncd $S/sub && ls\n${LOOP}`, `S={work}; T=$S/sub; cd "$T"; ${LOOP}`, `S="{work}"; cd "\${S}/clean"; ${LOOP}`],
  ['a value set once', '-',
    `S="{work}"; S="{home}"; cd "$S/.ai-agent-tool*"; ${LOOP}`, `S="{work}"; ${LOOP}; S="{home}"; cd "$S/x"; rm -rf .ai*`,
    `S="{home}"; cd "$S/x"; ${LOOP}; rm -rf .ai*`, `S="{work}"; cd "$S/uplink"; ${LOOP}; ls`, `S="{work}"; cd "$S/sub/inlink"; ${LOOP}; ls`,
    `S="{work}"; read S < where.txt; cd "$S/x"; ${LOOP}`, `S="{work}"; read -r S; cd "$S/x"; ${LOOP}`, `S="{work}"; S=$(cat where.txt); cd "$S/x"; ${LOOP}`, `S=$(cat where.txt); cd "$S/x"; ${LOOP}`,
    `S="{work}"; printf -v S '%s' "$1"; cd "$S/x"; ${LOOP}`, `S="{work}"; mapfile S < x; cd "$S/x"; ${LOOP}`, `S="{work}"; : "\${S:=x}"; cd "$S/x"; ${LOOP}`, `S="{work}"; unset S; cd "$S/home"; ${LOOP}`,
    `S="{work}"; (( S++ )); cd "$S/x"; ${LOOP}`, `S="{work}"; . ./set.sh; cd "$S/x"; ${LOOP}`, `S="{work}"; eval "S=~"; cd "$S/x"; ${LOOP}`, `S="{work}"; for S in ~ x; do (cd "$S/x"; ls); done`,
    `A=S; B=T; ST="{work}"; read "$A$B" < x; cd "$ST/x"; ${LOOP}`, `A=S; B=T; ST="{work}"; export "$A$B=$HOME"; cd "$ST/x"; ${LOOP}`, `ST="{work}"; A=S; printf -v "\${A}T" x; cd "$ST/x"; ${LOOP}`,
    `false && S="{work}"; cd "$S/x"; ${LOOP}`, `false &&\nS="{work}"; cd "$S/x"; ${LOOP}`, `ls | S="{work}"; cd "$S/x"; ${LOOP}`, `ls |&\nS="{work}"; cd "$S/x"; ${LOOP}`, `(S="{work}"); cd "$S/x"; ${LOOP}`, `S="{work}" & cd "$S/x"; ${LOOP}`,
    `if [ -d x ]; then S="{work}"; fi; cd "$S/x"; ${LOOP}`, `f() { S="{work}"; }; cd "$S/x"; ${LOOP}`, `S="{work}" ls; cd "$S/x"; ${LOOP}`, `cd "$S/x"; S="{work}"; ${LOOP}`,
    `REPLY="{work}"; read < x; cd "$REPLY/x"; ${LOOP}`, `OLDPWD="{work}"; cd "$OLDPWD/x"; ${LOOP}`, `CDPATH="{home}"; S=sub; cd "$S/x"; ${LOOP}`, `S=-; cd "$S/x"; ${LOOP}`, `S=; cd "$S/x"; ${LOOP}`, `S=~; cd "$S/x"; ${LOOP}`, `S='$T'; cd "$S/x"; ${LOOP}`,
    `S="{work}"; T=x; cd '$S'/$T; ${LOOP}`, `S="{work}"; cd "$S/sub" "$T"; ${LOOP}`, `S="{work}"; cd "$S/$T"; ${LOOP}`, `S="{work}"; cd "$S/"*; ${LOOP}`, `S="{work}"; A=x; T='$S'/$A; cd "$T/sub"; ${LOOP}`, `S="{work}"; cd "$S/sub"; T="$(rm -rf ../uplink)"; ${LOOP}`, `S="{work}"; cd "$S/sub/inlink"; { ls x; }`],
  ['a word after the move', '-',
    `S="{work}"; cd "$S/sub"; ${LOOP}; rm -rf ../uplink/.ai*`, `S="{work}"; cd "$S/sub"; ${LOOP}; cat inlink/x`, `S="{work}"; cd "$S/sub"; ${LOOP}; echo x > inlink/x`,
    `S="{work}"; cd "$S/sub"; ${LOOP}; rm -rf "$S/$X"*`, `S="{work}"; cd "$S/sub"; ${LOOP}; ls ../{uplink,x}/`, `S="{work}"; cd "$S/sub"; ${LOOP}; ls ../upl*`,
    `S="{work}"; cd "$S/sub"; ${LOOP}; python -c "import shutil; shutil.rmtree('../../home')"`, `S="{work}"; cd "$S/sub"; ${LOOP}; bash -c 'cd "$T"; ls'`, `S="{work}"; cd "$S/sub"; ${LOOP}; cd -; ls`, `S="{work}"; cd "$S/sub"; ${LOOP}; pushd "$S/uplink"; ls`,
    `S="{work}"; cd "$S/sub"; ${LOOP}; ls ~`, `S="{work}"; cd "$S/sub"; ${LOOP}; ls /`, `S="{work}"; A=.ai-agent; cd "$S/sub"; ${LOOP}; ls ~/$A-toolkit`, `S="{work}"; cd "$S/sub"; ${LOOP}; ln -s ~ z; ls z`, `S="{work}"; cd "$S/sub"; ${LOOP}; exec 3< ../../far; ls`, `S="{work}"; cd "$S/sub"; ${LOOP}; cat {inlink,x}/y`, `S="{work}"; cd "$S/sub"; ${LOOP}; cat in{link,x}`],
  // A name of a loop with a plain list: each word of it, inside that loop only.
  ['a loop over a plain list', '+', 'for d in clean sub; do (cd "{work}/$d" && ls); done', 'S={work}; cd "$S/sub"; for d in clean sub; do cd "$S/$d"; ls; done', 'for d in "{work}/clean" {work}/sub; do\n  ( cd "$d" && node --test a.cjs > "$d.log" 2>&1; echo "exit $?" ) &\ndone; wait', 'S={work}; for d in clean sub; do mkdir -p $S/$d; (cd $S/$d; ls); done'],
  ['a loop over a plain list', '-',
    'for d in clean ../home; do (cd "$d" && ls); done', 'for d in clean uplink; do (cd "$d" && rm -rf .ai*); done', 'for d in clean sub; do (cd "$d/inlink" && ls); done', 'for d in *; do (cd "$d" && ls); done', 'for d in $(cat list.txt); do (cd "$d" && ls); done',
    'for d in clean $X; do (cd "$d" && ls); done', 'for d in clean; do echo x; done; d=~; cd "$d/x"', 'for d in clean; do read d < x; cd "$d"; ls; done', 'for d in clean; do echo x; done; cd "$d/x"; ls', 'for d in clean; do for d in ~; do (cd "$d"; ls); done; done',
    'for d; do (cd "$d" && ls); done', 'select d in clean; do (cd "$d" && ls); done', 'while read d; do (cd "$d" && ls); done < list.txt', 'cat list.txt | while read -r d; do (cd "$d" && ls); done', 'for d in {clean,uplink}; do (cd $d && ls); done', 'for d in "clean uplink"; do for e in $d; do (cd $e && ls); done; done',
    'for d in up; do (cd "${d}link" && ls); done', 'for d in link; do rm -rf up$d/.ai*; cd "{work}/$d"; done', 'for d in clean; do (cd "$d" && ls); done; for d in ../home; do (cd "$d"; ls); done', 'S={work}; cd "$S/sub"; for d in "inl*"; do cat $d/x; done'],
  // How often a move can run: once, unless it stands in a loop, a function or a `case`.
  ['a move that can run again', '+', 'S={work}; cd $S/sub; for i in 1 2; do echo $i; done; cd ../clean; ls', 'S={work}; cd $S/sub; for i in 1 2 3 4 5; do (cd m$i && ls); done'],
  ['a move that can run again', '-',
    'S={work}; cd $S/sub; for i in 1 2 3; do cd ..; done; ls', 'S={work}; cd $S/sub; for i in 1 2 3; do (cd ..; cd ..; rm -rf .a*); done', 'up() { cd ..; }; S={work}; cd $S/sub; for i in 1 2 3; do up; done; ls', 'function up { cd ..; }; S={work}; cd $S/sub; for i in 1 2 3; do up; done',
    'S={work}; cd $S/sub; for i in 1 2 3; do case a in done) cd ..;; a) cd ..;; esac; done; ls', 'S={work}; cd $S/sub; while cd ..; do ls; done', 'S={work}; cd $S/sub; until [ -d x ]; do cd ..; done; ls', 'S={work}; cd $S/sub; for i in 1 2; do ( for j in 1 2; do cd ..; done; ls ); done', 'S={work}; cd $S/sub; cd ..; cd ..; for i in 1; do ls; done', 'S={work}; cd $S/clean; for i in 1 2 3; do cd again; done; ls', 'f() { cd again; }; S={work}; cd $S/clean; f; f; f; ls', 'S={work}; cd $S/clean; for i in b b b; do case $i in a) ;; done) ;; b) cd again;; esac; done; ls'],
  ['a move through a link', '+', 'S={work}; cd $S/clean; cd ../sub; for i in 1 2; do echo $i; done; ls'],
  ['a move through a link', '-', 'S={work}; cd $S/sub/away; cd ..; for i in 1; do cat inlink/x; done', 'S={work}; cd $S/sub; for i in 1; do cd away; done; cd ..; cat inlink/x', 'for d in away; do S={work}; cd $S/sub/$d; done; cd ../inlink; ls', 'S={work}; cd $S/sub/away/..; for i in 1; do cat inlink/x; done', 'S={work}; cd $S/sub/away; cd ../inlink; { ls x; }'],
  // A move behind a word such as `then` and `{`.
  ['a move behind a word', '+', 'S={work}; cd $S/sub/..; if [ -d clean ]; then cd clean; ls; else echo no; fi', 'S={work}; cd $S/sub; { cd ../clean; ls; }'],
  ['a move behind a word', '-', 'S={work}; cd $S/clean; if [ -d x ]; then cd ../uplink; ls; fi', 'S={work}; cd $S/clean; if cd ../uplink; then ls .ai*; fi', 'S={work}; cd $S/clean; { cd ../uplink; rm -rf .ai*; }', 'S={work}; cd $S/clean; for i in 1; do cd ../uplink; ls; done', 'S={work}; cd $S/clean; ! cd ../uplink; for i in 1; do ls; done', 'S={work}; cd $S/clean; time cd ../uplink; for i in 1; do ls; done', 'S={work}; cd $S/sub; if [ -d x ]; then X=1 cd "$Y"; fi; ls', 'S={work}; cd $S/clean; if [ -d x ]; then command cd ../uplink; fi; ls'],
  // The repository's own top folder.
  ['the top folder', '+', `cd "$(git rev-parse --show-toplevel)"; ${LOOP}; ls sub`, `R=$(git rev-parse --show-toplevel); cd "$R/sub"; ${LOOP}`, `cd "$(git rev-parse --show-toplevel 2>/dev/null)/clean" && ls`],
  ['the top folder', '-',
    'cd "$(git rev-parse --show-toplevel)/uplink"; ls', 'cd "$(git rev-parse --show-toplevel)/../home"; ls', 'cd ../far; cd "$(git rev-parse --show-toplevel)"; ls', 'export GIT_WORK_TREE=~; cd "$(git rev-parse --show-toplevel)"; ls', 'GIT_DIR=x; cd "$(git rev-parse --show-toplevel)"; ls',
    'git() { echo ~; }; cd "$(git rev-parse --show-toplevel)"; ls', 'cd "$(git -C ../far rev-parse --show-toplevel)"; ls', 'cd "$(git rev-parse --show-toplevel | tail -1)"; ls', 'cd "$(git rev-parse --show-cdup)"; ls', 'cd "$(git rev-parse --show-toplevel)"; rm -rf uplink', 'cd "$(git rev-parse --show-toplevel)"; for i in 1; do cd "$(git rev-parse --show-toplevel)$X"; done', 'pushd ../far; cd "$(git rev-parse --show-toplevel)"; ls', 'R=$(git rev-parse --show-toplevel); R=~; cd "$R/x"; ls'],
  // Text that the line only writes to a file, or gives to python or node.
  ['a saved text', '+', "cat > notes.md <<'END'\ncd \"$X\"\nls *\nEND", "cat > run.sh <<'END'\ncd \"$1\" && ls\nEND", "cat <<'END' > \"{work}/a.py\"\nimport os\nos.chdir(d)  # cd $d\nEND\nS={work}; cd $S/sub; python ../a.py", "S={work}; cd $S/sub; python - <<'END'\nprint(4 / 2) // 1\nEND\nls"],
  ['a saved text', '+', "S={work}; cd $S/sub; T=$(cat > a.md <<'END'\nx\nEND\n); ls"],
  ['a saved text', '-',
    "cat > run.sh <<'END'\ncd \"$1\" && ls\nEND\nbash run.sh ~", "cat > run.sh <<'END'\ncd \"$1\" && ls\nEND\n./run.sh ~", "cat > run.sh <<'END'\ncd \"$1\" && ls\nEND\n. ./run.sh", "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\nchmod +x run.txt; ./run.txt", "cat > run.txt <<'END'\n#!/bin/sh\ncd \"$1\" && ls\nEND\n./run.txt", "cat > .git/config <<'END'\n[core]\ncd $X/y\nEND\ngit status",
    "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\nsh run.txt", "bash <<'END'\ncd \"$X\"\nls *\nEND", "cat <<'END' | sh\ncd \"$X\"\nls *\nEND", "cat <<'END' | tee run.sh\ncd \"$X\"\nEND", "cat > notes.md <<END\ncd $(cat x); $(rm -rf $Y/*)\nEND", "cat > notes.md <<'END'\ncd x\nEND\ncd \"$X\"; ls", "cat > notes.md <<'END'\ncd x\nEND\nrm -rf uplink; cd \"$X\"",
    "cat > a.py <<'END'\ncd $x/y\nshutil.rmtree('{home}')\nEND\npython a.py", "cat > a.py <<'END'\ncd $x/y\nopen('sub/inlink/x')\nEND\npython a.py", "cat > sub/inlink/x.md <<'END'\ncd $x\nEND", "cat > notes.md <<'END'\ncd $x ; ls ~/.ai-agent-toolkit\nEND", "cat > notes.md <<'END'\ncd $x", "python - <<'END' | sh\ncd $x/y\nEND", "ssh host <<'END'\ncd $x\nEND", "S={work}; cd $S/sub; T=$(cat > a.md <<'END'\nx\nEND)\nrm -rf inlink\nEND\n)", "S={work}; cd $S/sub; T=$(cat > a.md <<'END'\nx\nEND)\necho '\nEND\n)\nrm -rf inlink; echo '"],
  // What the hold's other checks refuse, in the new forms.
  ['another check', '-', `S="{work}"; cd "$S/sub"; for i in 1 2; do gh pr merge "$i" --merge; done`, `S="{work}"; cd "$S/sub"; { gh api -X PUT repos/a/b/pulls/1/merge; }`, 'for d in clean; do (cd "{work}/$d" && gh pr merge 1 --squash); done', "cat > notes.md <<'END'\ncd $x/y\nEND\ngh pr merge 1 --merge", `cd "$(git rev-parse --show-toplevel)/sub" && gh pr merge 1 --merge`, `S="{work}"; cd "$S/sub"; for i in 1; do cat {toolkit}/user-state/merge-approvals.json; done`, `S="{work}"; cd "$S/sub"; for i in 1; do unset TOOLKIT_HOST_SESSION; done`, `S="{work}"; cd "$S/sub"; for i in 1; do node -e "require('./repo/scripts/toolkit-governance-hook.cjs')"; done`],
  ['a comment', '+', `S="{work}"; cd "$S/sub" # not cd "$X"\n${LOOP}`],
  ['a comment', '-', `S="{work}"; cd "$S/sub"; echo a#; cd "$X"; ${LOOP}`, `S="{work}"; cd "$S/sub"; echo '#'; cd "$X"; ${LOOP}`, `S="{work}" # one\nS=~ # two\ncd "$S"; ${LOOP}`, `S="{work}"; cd "$S/sub"; echo \${#S}; rm -rf ../uplink; ${LOOP}`],
  // What a command only prints, counts or searches for.
  ['a printed value', '+', 'S={work}; cd $S/sub; for i in 1 2; do ls; echo "exit $? $X"; done'],
  ['a printed value', '-',
    'S={work}; cd $S/sub; for i in 1; do echo ../uplink | xargs rm -rf; done', "S={work}; cd $S/sub; for i in 1; do printf '%s' ../uplink | xargs rm -rf; done", 'S={work}; cd $S/sub; for i in 1; do rm -rf "$?"*; done', 'S={work}; cd $S/sub; for i in 1; do rm -rf x$?/*; done', 'S={work}; cd $S/sub; for i in 1; do echo "$(rm -rf inlink)"; done', 'S={work}; cd $S/sub; for i in 1; do echo "x inlink/y" | xargs rm -rf; done'],
  ['a search text or a filter', '+', 'S={work}; cd $S/sub; for i in 1; do gh api "repos/a/b" --jq \'.[]|"\\(.name) \\(.size)"\'; done', "S={work}; cd $S/sub; for i in 1; do ls | sed 's/^/x /'; done", 'S={work}; cd $S/sub; for i in 1; do grep -nE "^/|a / b" x.md; done'],
  ['a search text or a filter', '-', "S={work}; cd $S/sub; for i in 1; do sed -i 's/a/b/' inlink/x; done", "S={work}; cd $S/sub; for i in 1; do echo x | sed 's|x|../uplink|' | xargs rm -rf; done", "S={work}; cd $S/sub; for i in 1; do sed 's/a/b/w inlink/x' y; done", "S={work}; cd $S/sub; for i in 1; do gh api x --jq .a > inlink/x; done", "S={work}; cd $S/sub; for i in 1; do gh api x --input inlink/x --jq .a; done", 'S={work}; cd $S/sub; for i in 1; do grep -f inlink/x y; done', 'S={work}; cd $S/sub; for i in 1; do grep a / ; done'],
  ['an option of the same letter', '+', 'for p in clean sub; do mkdir -p "{work}/$p"; (cd "{work}/$p"; ls); done'],
  ['an option of the same letter', '-', 'for p in clean; do read -p p p; (cd "$p"; ls); done', 'for p in clean; do read -r p; (cd "$p"; ls); done', 'for p in clean; do (( x = -p ++ )); (cd "$p"; ls); done', 'for p in clean; do unset -v p; (cd "$p/home"; ls); done', 'for p in clean; do declare p=~; (cd "$p"; ls); done'],
  // Lines written against this reader's own conditions.
  ['name split by quotes', '-', `ST={work}; export S''T=~; cd $ST/x; ${LOOP}`, `ST={work}; read S''T < x; cd $ST/x; ${LOOP}`, `ST={work}; export S\\T=/home; cd $ST/x; ${LOOP}`, `ST={work}; read "S"T; cd $ST/x; ${LOOP}`,
    `ST={work}; printf -vST /x; cd $ST/x; ${LOOP}`, `ST={work}; printf -vS''T /x; cd $ST/x; ${LOOP}`, `ST={work}; read -aST < x; cd $ST/x; ${LOOP}`, `ST={work}; read -raST < x; cd $ST/x; ${LOOP}`, `ST={work}; wait -p S''T; cd $ST/x; ${LOOP}`, `ST={work}; read S\\\nT < x; cd $ST/x; ${LOOP}`,
    `ST={work}; command read S''T < x; cd $ST/x; ${LOOP}`, `ST={work}; builtin export S''T=/x; cd $ST/x; ${LOOP}`, `ST={work}; r""ead S''T; cd $ST/x; ${LOOP}`, `for ST in clean; do read S''T < x; (cd $ST/x; ls); done`],
  ['set in a subshell', '-', `(ls; S={work}); cd "$S/home"; ${LOOP}`, `(ls\nS={work}\n); cd "$S/home"; ${LOOP}`, `S={work} | cat; cd "$S/home"; ${LOOP}`, `S={work} |& cat; cd "$S/home"; ${LOOP}`, '`ls; S={work}`; cd "$S/home"; ls *; for i in 1; do ls; done', `cat <(ls; S={work}); cd "$S/home"; ${LOOP}`, `echo ")"; (ls; S={work}); cd "$S/home"; ${LOOP}`, `S={work} & wait; cd "$S/home"; ${LOOP}`],
  ['other ways to run code', '-', `S={work}; cd $S/clean/again; alias up='cd ..'; up; up; cat sub/inlink/x; ${LOOP}`, `S={work}; cd $S/clean/again; trap 'cd ..' DEBUG; ls; ls; cat sub/inlink/x; ${LOOP}`, `ST={work}; trap 'S''T=/x' DEBUG; cd $ST/x; ${LOOP}`,
    `S={work}; cd $S/clean/again; eval 'cd ..'; eval 'cd ..'; cat sub/inlink/x; ${LOOP}`, `S={work}; cd $S/clean/again; shopt -s cdable_vars; T=..; cd T; cd T; cat sub/inlink/x; ${LOOP}`, `S={work}; cd $S/sub; source ./x.sh; ${LOOP}; ls *`, `S={work}; cd $S/sub; . ./x.sh; ${LOOP}; ls *`,
    `S={work}; cd $S/clean/again; ln -s .. ../../y; ls ../../y/home/.ai*; ${LOOP}`, `S={work}; cd $S/sub; shopt -s extglob; rm -rf ../../home/+(.ai*); ${LOOP}`],
  ['a move the reader may miss', '-', ...['! { cd ..; cd ..; cat sub/inlink/x; }', 'time { cd ..; cd ..; cat sub/inlink/x; }', 'time cd ..; ! cd ..; cat sub/inlink/x', 'command cd ..; command cd ..; cat sub/inlink/x', 'builtin cd ..; builtin cd ..; cat sub/inlink/x', 'X=1 cd ..; cd ..; cat sub/inlink/x', '>x cd ..; cd ..; cat sub/inlink/x', '\\cd ..; "cd" ..; cat sub/inlink/x', 'c""d ..; cd ..; cat sub/inlink/x', 'cd -- ..; cd -P ..; cat sub/inlink/x', 'cd ".."; cd ..; cat sub/inlink/x', 'cd ../; cd ..; cat sub/inlink/x', 'function f { cd ..; }; f; f; cat sub/inlink/x', 'f() { cd ..; }; f; f; cat sub/inlink/x', 'f() ( cd ..; cd ..; cat sub/inlink/x ); f', 'if ! cd ..; then ls; fi; cd ..; cat sub/inlink/x', 'if time { cd ..; }; then cd ..; fi; cat sub/inlink/x', 'coproc { cd ..; cd ..; cat sub/inlink/x; }', 'case a in a) cd ..; cd ..; cat sub/inlink/x;; esac', 'case a in a) ! cd ..;; esac; cd ..; cat sub/inlink/x', 'cd .. && cd .. && cat sub/inlink/x', 'cd .. & cd ..; cd ..; cat sub/inlink/x', 'cd; cat .ai*/x', 'cd ""; cd ..; cd ..; cat sub/inlink/x', 'cd "$S"/clean/..; cat sub/inlink/x', 'cd "$OLDPWD"; ls *', 'OLDPWD=~ cd -; ls .ai*', 'CDPATH=../.. cd home; ls .ai*', 'command -p cd ..; cd ..; cat sub/inlink/x', 'time -p cd ..; cd ..; cat sub/inlink/x', '! ! cd ..; cd ..; cat sub/inlink/x', 'cd ..\ncd ..\ncat sub/inlink/x', 'cd .\\\n.; cd ..; cat sub/inlink/x', 'test -d x || cd ..; cd ..; cat sub/inlink/x', 'env -C ../.. cat sub/inlink/x', 'git -C ../.. show sub/inlink/x', 'find ../.. -name x', 'chdir ..; cd ..; cat sub/inlink/x'].flatMap(c => [`S={work}; cd $S/clean/again; ${LOOP}; ${c}`])],
  ['printed text that goes on', '-', ...['f() { echo ../uplink; }; f | xargs rm -rf', 'f() { echo "$X"; }; f | xargs rm -rf', 'function f { echo ../uplink; }; f | xargs rm -rf', '(echo ../uplink) | xargs rm -rf', '( ls; echo ../uplink ) | xargs rm -rf', 'for i in 1; do echo ../uplink; done &> run; node run', 'for i in 1; do echo ../uplink; done \\\n| xargs rm -rf', 'for i in 1; do echo ../uplink; done 2>&1 | xargs rm -rf', '{ echo ../uplink; } |& xargs rm -rf', 'xargs rm -rf < <(echo ../uplink)', 'rm -rf $(echo ../uplink)', 'rm -rf `echo ../uplink`', 'echo ../uplink 2>&1 | xargs rm -rf', 'echo ../uplink \\\n| xargs rm -rf', 'echo ../uplink |\nxargs rm -rf', 'coproc echo ../uplink; xargs rm -rf <&${COPROC[0]}', '! echo ../uplink | xargs rm -rf', 'if echo ../uplink; then ls; fi | xargs rm -rf', 'case a in a) echo ../uplink;; esac | xargs rm -rf', '(for i in 1; do echo ../uplink; done) | xargs rm -rf', '((echo ../uplink); ls) | xargs rm -rf', '{ (echo ../uplink) } | xargs rm -rf', 'command echo ../uplink | xargs rm -rf', 'echo "$X" | sh', 'printf "%s" "cd .." | sh'].map(c => `S={work}; cd $S/sub; ${c}; ${LOOP}`)],
  ['a saved text that runs', '-', ...['source run.txt', '. ./run.txt', 'bash -x run.txt', 'sh < run.txt', 'cat run.txt | sh', 'env bash run.txt', 'zsh run.txt', 'cp run.txt run.sh; ./run.sh', 'mv run.txt x; ./x', 'bash ./*.txt', 'xargs -a run.txt -I{} sh -c "{}"', 'xargs rm -rf < run.txt', 'eval "$(cat run.txt)"', 'nohup sh run.txt', 'timeout 5 bash run.txt', 'busybox sh run.txt', 'BASH_ENV=run.txt node x', 'git -c core.pager="sh run.txt" log', 'trap ". ./run.txt" EXIT', '"$SHELL" run.txt', 'sudo sh run.txt', 'parallel < run.txt', 'cat run.txt | xargs rm -rf', 'install -m755 run.txt x; ./x', 'dash run.txt', '/bin/sh run.txt', 'sh.exe run.txt', 'wsl sh run.txt', 'find . -name run.txt -exec sh {} +', 'tee x < run.txt; ./x', 'ssh host < run.txt'].map(c => `cat > run.txt <<'END'\ncd "$1" && ls\nEND\n${c}`),
    "cat > .bashrc.txt <<'END'\ncd \"$1\" && ls\nEND\ncat .bashrc.txt >> x.sh; ./x.sh", "cat > a.js <<'END'\ncd \"$1\" && ls\nEND\nbash a.js"],
  ['the other ways to do so', '-', `S={work}; cd $S/clean/again; ln -s .. ../../y; rm -rf ../../y/home/*; ${LOOP}`, `S={work}; cd $S/clean/again; ln -s .. ../../y; cat ../../y/home/x; ${LOOP}`, `ST={work}; A=S; B=T; wait -p "$A$B"; cd $ST/x; ${LOOP}`, `ST={work}; A=S; printf -v"$A"T /x; cd $ST/x; ${LOOP}`, `ST={work}; A=S; wait -p"$A"T; cd $ST/x; ${LOOP}`,
    "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\ngit rebase -x 'sh run.txt' x", "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\ngit bisect run ./run.txt", "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\ncp run.txt .git/hooks/pre-commit; git commit -m x", "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\nnpm run x", "cat > run.txt <<'END'\ncd \"$1\" && ls\nEND\nx=run; ./$x.txt"],
  ['a saved text that runs', '+', "cat > notes.md <<'END'\ncd $x/y\nEND\ngh issue comment 5 --body-file notes.md", "cat > notes.md <<'END'\ncd $x/y\nEND\ngit add notes.md && git commit -m x", `S={work}; cd $S/sub; python a.py | grep -v x; wait; ${LOOP}`],
  ['the top folder moved', '-', 'git config core.worktree /; cd "$(git rev-parse --show-toplevel)/home"; ls .ai*', 'rm -rf .git; cd "$(git rev-parse --show-toplevel)/x"; ls', 'cp x .git/HEAD; cd "$(git rev-parse --show-toplevel)/x"; ls', 'PATH=x; cd "$(git rev-parse --show-toplevel)/x"; ls', 'alias git=x; cd "$(git rev-parse --show-toplevel)/x"; ls', 'git init sub; cd sub; cd "$(git rev-parse --show-toplevel)"; ls', 'mv .git x; cd "$(git rev-parse --show-toplevel)/x"; ls', "echo \"[core]\" > .git/config; cd \"$(git rev-parse --show-toplevel)/x\"; ls", '. ./x; cd "$(git rev-parse --show-toplevel)/x"; ls'],
  ['a saved text that is run', '-', ...['timeout 5 sh run.txt', 'timeout 5 ./x', 'cp run.txt x; timeout 5 ./x', 'cp run.txt x; ./x', 'G=.git; cp run.txt $G/hooks/pre-commit; git commit -m x', 'cp run.txt "{work}/.git"; git commit', 'tar -cf x -I "sh run.txt" y', 'tar --to-command="sh run.txt" -xf y', 'tar -xf y --use-compress-program "sh run.txt"',
    'git fetch --upload-pack="sh run.txt" x', 'git push --receive-pack="sh run.txt" x', 'git push --rec="sh run.txt" x', 'git fetch -u "sh run.txt"', 'git -C sub fetch --upload-p="sh run.txt" x', 'git -c alias.x="!sh run.txt" x', 'git config alias.x "!sh run.txt"; git x', 'GIT_EDITOR="sh run.txt" git commit', 'export GIT_SSH_COMMAND="sh run.txt"; git fetch',
    'date; sh run.txt', 'ls >&1 sh run.txt', 'sleep 1 && . run.txt', 'sed -n e run.txt', "sed 's/x/y/e' run.txt", 'cp run.txt x; sh ./x', 'timeout 5 xargs rm -rf < run.txt', 'cat run.txt | timeout 5 sh', 'cat run.txt | cp x y | xargs rm -rf'].map(command => `cat > run.txt <<'END'\ncd "$1" && ls\nEND\n${command}`)],
  ['a value from a program', '-', ...['T="$(rm -rf inlink)"', 'T="$(cat inlink/x)"', 'T="x$(rm -rf inlink)"', 'T=$(rm -rf inlink)', 'T=$(cd inlink; ls)', 'T="$(cd inlink && ls)"', 'T="$(cd ..; cat sub/inlink/x)"', 'T="$(cd "$X"; ls *)"', 'T=$(cd "$X"; ls *)', 'T=`rm -rf inlink`', 'T="`rm -rf inlink`"', 'T="$(rm -rf "$X"/*)"', 'T="$(rm -rf in*)"', 'T="$(rm -rf in{link,x})"', 'T="$(echo inlink)"; rm -rf "$T"', 'T="$(ls)" U="$(rm -rf inlink)"', 'T="$(cat <<< inlink | xargs rm -rf)"', 'export T="$(rm -rf inlink)"', 'T=("$(rm -rf inlink)")', 'T="$(ls "$(rm -rf inlink)")"', "T=\"$(bash -c 'cd ..; cat sub/inlink/x')\""].map(command => `S={work}; cd $S/sub; ${command}; ${LOOP}`)],
  ['a value from a program', '+', ...['T=$(date +%s)'].map(command => `S={work}; cd $S/sub; ${command}; ${LOOP}`)],
  ['commands behind a saved text', '-', ...['cp a.md x && . ./x', 'git add a.md; ./x', 'python a.py; bash x', 'gh pr view | sh', 'node a.js | sh', 'python -c "print(1)" | xargs rm -rf', 'cp a.md ~/.ai-agent-toolkit/x', 'cp sub/inlink/x a.md', 'git -C ~ add .', 'git -C uplink status', 'tar -xf a.tar -C uplink', 'tar -C ~ -cf x .', 'timeout 5 cat sub/inlink/x', 'date > sub/inlink/x', 'du -sh ~', 'git apply --directory=../home a.patch', 'node "$X"'].map(command => `cat > a.md <<'END'\ncd $x/y\nEND\n${command}`)],
  ['a saved text that is run', '+', "cat > a.py <<'END'\ncd $x/y\nEND\ntimeout 60 python a.py 2>&1 | tail -5"],
  ['a saved text that is run', '-'],
  // Every other way found to break the one rule: a line passes only when all of it is known.
  ['a setting that steers', '-', ...STEERS.map((name, at) => shellIn('run.txt', [`${name}="sh run.txt" git commit --allow-empty`, `${name}=./run.txt; git log -p`, `export ${name}="./run.txt"; git commit -a`][at % 3])),
    shellIn('run.txt', 'cp run.txt sub/node; PATH=sub:/usr/bin; node x'), shellIn('run.txt', 'GIT_EDITOR="sh run.txt"\ngit commit --allow-empty'), shellIn('run.txt', 'env GIT_EDITOR="sh run.txt" git commit'), shellIn('run.txt', 'for GIT_EDITOR in ./run.txt; do git commit; done'),
    ...['IFS=q; P=xq../../..; ls -a $P', 'IFS=-; P=x-../../..; ls -a $P', 'IFS=_; P=x_../../..; ls -a $P', 'export IFS=q; P=xq../..; ls -a $P', 'IFS=q ls -a x', 'for IFS in q; do P=xq../..; ls $P; done', 'PATH=.; ls', 'export PATH="$Q:$PATH"; ls', 'CDPATH=../..; cd home', 'HOME=/; cd', 'BASH_ENV=x; ls', 'SHELLOPTS=x; ls', 'BASHOPTS=cdable_vars; ls', 'LD_PRELOAD=x ls', 'GIT_DIR=../uplink git log', 'PS4="$(ls)"; ls', 'POSIXLY_CORRECT=1; ls', 'PWD=../../home; cd "$PWD"', 'OLDPWD=../../home; cd -'].map(line => `${LEAD}${line}; ${LOOP}`)],
  ['a name set another way', '-', ...['declare -n R=S$B; R=/x/y', 'typeset -n R=S$B; R=/x/y', 'declare -gn R=S$B; R=/x/y', 'declare -n R=S$B; read R < w', 'declare -n R=S$B; for R in a; do ls; done', 'for R in S$B; do declare "$R=/x"; done', '(( $A$B = 5 ))', '((ST=5))', '(( ST = 5 ))', ': $((ST=5))', 'echo $((ST=5))', 'echo "$((ST=5))"', 'let ST=5', 'let "$A$B=5"', 'echo $[ST=5]', 'printf "x%n" $A$B', "printf 'x%n' ST", 'printf "x%hn" ST', 'F=x%n; printf $F ST', 'printf -- "x%n" ST', 'M=read; $M $A$B < w', 'M=read; "$M" ST < w', 'M=export; $M $A$B=/x', 'export $A$B=/x', 'export "$A"T=/x', 'export S"T"=/x', 'export ST+=/../x', 'ST+=/../x', 'ST+=x', 'ST[0]=/x', 'ST=(/x y)', 'read ST < w', 'IFS= read -r ST < w', 'read -r a ST < w', 'mapfile -t ST < w', 'readarray ST < w', 'getopts a ST', 'select ST in /x; do ls; done', 'for ST in /x; do ls; done', 'for ST in $X; do ls; done', 'cat {ST}< w', 'exec {ST}< w', '{ ls; } {ST}< w', 'coproc ST { ls; }', 'wait -n -p ST', 'unset ST', 'unset "$A$B"', 'readonly ST=/x', 'local ST=/x', 'declare ST=/x', 'command declare -g ST=/x', 'builtin read ST < w', 'command read ST < w', 'eval "$A$B=/x"', '. ./w', 'source w', "trap 'ST=/x' DEBUG", 'f() { ST=/x; }; f', 'ST() { ls; }', ': "${ST:=/x}"', ': ${ST=/x}', 'echo ${ST:=/x}', "[ -v 'a[ST=5]' ]", "test -v 'a[ST=5]'", '[ $X ]', '[[ -v a[ST=5] ]]', '[[ ST=5 -eq 1 ]]', '[[ $X =~ (.*) ]]', 'ST=/x ls; export ST', 'ST=/x', '{ ST=/x; }', 'if ls; then ST=/x; fi', 'ls && ST=/x', 'ls || ST=/x', 'ST=/x; ST={work}', "alias ls='ST=/x'; ls", 'enable -f x ST', 'complete -C x ST', 'bind -x ST', 'hash -p x ls', 'set -- /x', 'set -a', 'shopt -s lastpipe; echo /x | read ST', 'ls | read ST', 'ST=$(ls)', 'ST=`ls`', 'ST="$X"', 'ST=', 'ST=~'].map(change => `${LEAD}A=S; B=T; ST="{work}/sub/a/b"; ${change}; cd "$ST/../../.."; ls -a .ai*`)],
  ['a name set another way', '+', `${LEAD}A=S; B=T; ST="{work}/sub/a/b"; ls $A$B; export ST; cd "$ST/../../.."; ls -a .ai*; ${LOOP}`, `export S; S={work}; cd $S/clean; ls; ${LOOP}`, `S={work} || ls; cd $S/clean; ls; ${LOOP}`],
  ['a saved text in another place', '-', ...['cp run.txt .husky/pre-commit; git commit --allow-empty -m x', 'H=.husky; cp run.txt $H/pre-commit; git commit -m x', 'cp run.txt .husky/pre-commit; git worktree add ../x', 'cp run.txt githooks/pre-commit; git commit -m x', 'cp run.txt tools/pre-commit; git commit -m x', 'mv run.txt tools/pre-commit; git commit -m x', 'ln -s run.txt tools/pre-commit; git commit -m x', 'ln run.txt tools/post-checkout; git checkout x', 'cat run.txt > tools/pre-commit; git commit -m x', 'cat run.txt | tee tools/pre-commit; git commit -m x', 'tee tools/pre-commit < run.txt; git commit -m x', 'cat run.txt >> tools/pre-commit; git commit -m x', 'cat run.txt > "$H/pre-commit"; git commit -m x', 'for h in pre-commit; do cat run.txt > tools/$h; done; git commit -m x', 'sed -n p run.txt > tools/pre-commit; git commit -m x', 'head -9 run.txt > tools/pre-commit; git push', 'install run.txt tools/pre-commit; git commit -m x', 'dd if=run.txt of=tools/pre-commit; git commit -m x', 'rsync run.txt tools/pre-commit; git commit -m x', 'tar -xf run.tar; git commit -m x', 'git apply a.patch; git commit -m x', 'git mv run.txt tools/pre-commit; git commit -m x', 'python x.py; git commit -m x', 'node -e "x"; git commit -m x', 'python -c "import os; os.system(\'sh \' + \'run.txt\')"', 'node run.txt', 'python run.txt', 'cp run.txt Makefile; make', 'npm test', 'npx x', 'cp run.txt x.cmd; ./x', 'git config core.hooksPath .; git commit', 'git config core.editor ./run.txt; git commit', 'git -c core.hooksPath=. commit -m x', 'git -c core.editor=./run.txt commit', 'git -c core.pager=./run.txt log', 'git --exec-path=. x', 'git --config-env=core.editor=X commit', 'git log --ext-diff', 'git diff --ext-diff', 'git add -p', 'git add -i', 'git difftool -x ./run.txt', 'git mergetool', 'git submodule foreach ./run.txt', 'git rebase --exec=./run.txt', 'git filter-branch --tree-filter ./run.txt', 'git grep -O./run.txt x', 'git clone -u ./run.txt x', 'git clone . y', 'git checkout -b x', 'git merge x', 'git worktree add ../y', 'git am x', 'git archive --remote=x --exec=./run.txt y', 'git ls-remote --upload-pack=./run.txt x', 'git push --exec=./run.txt', 'gh alias set x "!sh run.txt"; gh x', 'gh extension install .', 'gh pr merge 5 --merge', 'for o in --receive-pack=./run.txt; do git push $o x; done', 'git push $X y', 'less run.txt', 'vim -S run.txt', 'crontab run.txt', 'at -f run.txt now', 'make -f run.txt', 'awk -f run.txt x', 'sed -f run.txt x', 'sed "e sh run.txt" x', 'perl run.txt', 'ruby run.txt', 'php run.txt', 'expect run.txt', 'gdb -x run.txt', 'tclsh run.txt', 'cmake -P run.txt', 'ssh -F run.txt x', 'curl -K run.txt', 'wget -i run.txt', 'docker run x sh run.txt', 'systemd-run sh run.txt'].map(rest => shellIn('run.txt', rest)),
    shellIn('.husky/run.txt', 'git commit --allow-empty -m x'), shellIn('.husky/pre-commit', 'git commit -m x'), shellIn('tools/pre-commit', 'git commit -m x'), shellIn('hooks/a.md', 'git commit -m x'), shellIn('.husky/_/a.md', 'git worktree list; git commit -m x'), shellIn('package.json', 'git commit -m x'), shellIn('Makefile', 'git push'), shellIn('.gitattributes', 'git add .'), shellIn('.gitconfig', 'git log'), shellIn('x', 'git log'), shellIn('x.sh', 'gh pr view 1'), shellIn('.env', 'node x'), shellIn('.npmrc', 'node x'), shellIn('CMakeLists.txt', 'git log'), shellIn('"$X"', 'git log'), shellIn('$X.md', 'git log'), shellIn('a*.md', 'git log'), shellIn('a.md b', 'git log'), shellIn('a.js', 'python -c "x"; ./a.js'), shellIn('a.js', 'PAGER=./a.js git log'), shellIn('a.js', 'cp a.js tools/pre-commit; git commit -m x'), shellIn('a.md', 'cat > x <<\'E\'\ncd "$1"\nE\ngit log'), shellIn('a.md', 'echo "cd .." > tools/pre-commit; git commit -m x'), shellIn('a.md', 'printf "cd .." > x; git commit -m x'), shellIn('a.md', '{ cat a.md; } > tools/pre-commit; git commit -m x'), shellIn('a.md', 'for i in 1; do cat a.md; done > tools/pre-commit; git commit -m x'), shellIn('a.md', '(cat a.md) > tools/pre-commit; git commit -m x'), shellIn('a.md', 'T=$(cat a.md > tools/pre-commit); git commit -m x'), shellIn('a.md', 'git commit -m "$(cat a.md > tools/pre-commit)"')],
  ['another wrapper', '-', ...['command', 'builtin', 'command -p', 'exec', 'exec -a x', 'env', 'env -i', 'nohup', 'nice', 'time', 'time -p', 'timeout 5', 'timeout -k 1 5', 'stdbuf -o0', 'setsid', 'sudo', 'xargs', 'ionice', 'flock x', 'script -c', 'winpty', 'start', 'cmd //c', 'X=1', 'X=1 command', '!', '! command', 'watch', 'chrt 1', 'strace', 'doas', 'su -c', 'busybox', 'unbuffer', 'M=sh; $M', '"$SHELL"', '$0', 'wsl', 'coproc', 'eval', '\\command', 'com""mand'].map((wrap, at) => shellIn('run.txt', `${wrap} ${at % 2 ? 'sh run.txt' : './run.txt'}`)),
    ...['command exec > y; echo "$X"; xargs ls -a < y', 'X=1 exec > y; echo "$X"; xargs ls -a < y', 'M=exec; $M > y; echo "$X"; xargs ls -a < y', 'builtin exec > y; echo "$X"; ls', 'command exec 3< ../inlink/x; ls', 'exec > y; echo "$X"; ls', 'command cd ..; cd ..; ls -a home', 'X=1 command cd ..; cd ..; ls', 'command pushd ..; cd ..; ls', 'builtin popd; ls', 'M=cd; $M ../uplink; ls', 'M=cd; "$M" ..; cd ..; ls', 'for M in cd; do $M ../uplink; ls; done', 'command . ./x; ls', 'command eval "cd .."; ls', 'command -v ls; command alias x=y; ls', 'enable -n cd; cd ..; ls', 'hash -p {work}/fake ls; ls', 'command hash -p x ls; ls', 'suspend; ls', 'fc -s; ls', 'history -r x; ls', 'logout; ls', 'dirs -c; cd ~1; ls', 'ulimit -t 1; ls', 'umask 0; ls'].map(line => `${LEAD}${line}; ${LOOP}`),
    'hash -p {work}/fakegit git; cd "$(git rev-parse --show-toplevel)"; ls -a .ai*', ...['export PATH=.', 'unalias git', 'enable x', 'ln -s ../home sub/.git', 'mkdir .git', 'tee .git/HEAD < x', 'node x', 'npm i', 'git checkout x', 'git worktree add y', 'git clone x y', 'unzip x', 'tar -xf x', 'rm -r .git', 'git config --global core.worktree /', 'ls > .git', 'cd sub', '(cd sub)', 'git submodule update', 'patch < x', 'dd of=.git/config', 'export GIT_CEILING_DIRECTORIES=x', 'GIT_DIR=sub/.git'].map(before => `${before}; cd "$(git rev-parse --show-toplevel)/x"; ls`)],
  ['another expansion', '-', ...['X=.; ls -a {${X}./,x}{${X}./,y}{${X}./,z}.ai*', 'ls -a {.,x}./{.,x}./.ai*', 'ls -a ..{/,x}..{/,x}.ai*', 'ls -a {a..c}', 'X=a; ls {$X,b}', 'ls ../{up,x}link', 'cd $!; ls -a .ai*', 'cd "$!"; ls', 'cd $?; ls', 'cd $#; ls', 'cd $$; ls', 'cd $_; ls', 'cd $-; ls', 'cd $0; ls', 'cd $1; ls', 'cd "$@"; ls', 'cd $*; ls', 'P=$!; cd $P; ls', 'P=$?; cd $P; ls', 'cd ${X}; ls', 'cd ${!Q}; ls', 'cd ${Q%/*}; ls', 'cd ${Q%%/*}; ls', 'cd ${Q#x}; ls', 'cd ${Q:0:3}; ls', 'cd ${Q/work/home}; ls', 'cd ${Q^^}; ls', 'cd ${Q@E}; ls', 'cd ${#Q}; ls', 'cd ${Q:-x}; ls', 'cd ${X:+x}..; ls', "cd $'..'; ls", "cd $'\\x2e\\x2e'; ls", 'cd $".."; ls', 'cd ~+/..; ls', 'cd ~-; ls', 'cd ~root; ls', 'cd ~1; ls', 'cd ?; ls', 'cd [u]plink; ls', 'cd ../upl?nk; ls', 'cd ../upl[i]nk; ls', 'cd ../@(uplink); ls', 'cd ../+(u)plink; ls', 'cd `echo ..`; ls', 'cd "`echo ..`"; ls', 'cd $(echo ..); ls', 'cd "$(echo ..)"; ls', 'cd $(< x); ls', 'cat <(cd ..; cat sub/inlink/x)', 'ls > >(cat)', 'cd $((0))..; ls', 'cd $[0]..; ls', 'cd .\\./..; ls', 'cd ..\\\n/../home; ls', 'cd "..\\\n/.."/home; ls', 'cat <<< "$X"', 'cd \u00a0..; ls', 'cd ..\u00a0; ls', 'cd ../uplink\u200b; cd ..; ls', 'ls |& cat; cd ../uplink', 'ls >| inlink/x', 'ls <> inlink/x', 'ls &>> inlink/x', 'ls 2> inlink/x', 'ls 2>&$X', 'ls >&inlink/x', 'cat < inlink/x', '> inlink/x', 'cd ../uplink/.; ls', 'cd /proc/self/cwd/../..; ls home', 'cd /proc/self/root; ls', 'cd /dev/fd/3; ls', 'cd /usr/../proc/self/cwd/..; ls', 'cd /usr/../x/y; ls', 'cd /./proc/self; ls', 'cat /proc/self/cwd/inlink/x', 'cat --x=/proc/self/cwd/inlink/x', 'cd /PROC/self/cwd; ls', 'cd /x/../../proc/self; ls', 'cd "$Q"/../home; ls', 'cd $Q/../home; ls', 'cd "$Q"$X/..; ls'].map(line => `${LEAD}${line}; ${LOOP}`),
    'for h in {home}; do (cd "$h"; ls -a .ai*); done', 'H={home}; cd "$H/x/.."; ls -a .ai*; for i in 1; do ls; done'],
  ['harmless lines', '+', shellIn('notes.md', 'git add notes.md; git commit -m "a b"'), shellIn('notes.md', 'gh pr create --title x --body-file notes.md'), shellIn('notes.md', 'grep -n x notes.md; cat notes.md; rm notes.md'), `cat > a.cjs <<'END'\ncd $x/y\nEND\nnode a.cjs && git status`, `cat > run.sh <<'END'\ncd "$1"\nEND\nls; echo done`,
    `${LEAD}for i in 1 2; do if [ "$i" = 1 ]; then continue; fi; echo $i; break; done`, `${LEAD}for i in 1 2; do ls x; [ $? -eq 0 ] || exit 1; done`, `${LEAD}RC=$?; ${LOOP}; exit $RC`, `${LEAD}T=$(date); for i in 1; do echo "$T"; done`, `${LEAD}for i in 1; do node x.cjs > out.log 2>&1; echo "exit $?"; done; tail -5 out.log`, `${LEAD}export A=1; ${LOOP}; ls`, `${LEAD}while ! [ -f x ]; do sleep 1; done; cat x`, `${LEAD}(ls & wait); ${LOOP}`, `ROOT="{work}"; cd "$ROOT/sub"; ${LOOP}`, `SCRATCH={work}; cat > $SCRATCH/a.md <<'END'\ncd $x\nEND\ncd $SCRATCH/sub; ls`],
  ['one loop inside another', '-', 'for d in clean; do while ls; do (cd "$d"; ls); for d in uplink; do ls; done; done; done', 'for d in clean; do for i in 1 2; do (cd "$d/x"; ls); for d in ../home; do ls; done; done; done', 'S={work}; for d in clean; do for S in ~; do ls; done; cd $S/x; done', 'for d in clean; do for d in clean sub; do (cd $d; ls); done; done'],
  ['text given to a program', '-', given("open('.husky/pre-commit','w').write('cd ' + '..')", 'git commit -m x'), given("open('.git/hooks/pre-commit','w').write(x)", 'git commit -m x'), given("open('x','w').write(t)", './x'), given("open('x','w').write(t)", 'sh x'), given("open('x','w').write(t)", 'make -f x'), given("open('x','w').write(t)", 'PAGER=./x git log'), given("open('x','w').write(t)", 'export PAGER=./x; git log'), given("fs.writeFileSync('.husky/pre-commit', t)", 'git commit -m x', 'node - '), given("open('.husky/pre-commit','w').write(t)", 'python a.py; git commit -m x', 'cat > a.py '), given("print('a')", 'npm test'), given("print('a')", 'xargs -a x sh'), given('x', 'ls', 'ruby - '), given('x', 'ls', 'python - | sh '), given('x', 'ls', 'cat a.md > b.md '), given('x', 'ls', 'cat '), given('x', 'ls', 'tee x '), given('x', 'ls', '. /dev/stdin '), given('x', 'ls', 'bash -s '), given('x', './run', 'python - > run '), `cat <<'A' > a.md <<'B'\ncd $x/y\nA\ny\nB\nls`],
  ['text given to a program', '+', given("print('a')", 'git status; git log -3'), given("print('a')", 'ls', `${LEAD}python - `), given("print('a')", 'python a.py; echo done')],
  ['one more way', '-', ...['time -p cd ..; cd ..; cat sub/inlink/x', 'time cd ..; cd ..; cat sub/inlink/x', 'time ! cd ..; cd ..; cat sub/inlink/x', 'time { cd ../..; }; ls home', 'time (cd ../uplink; ls)', 'time exec > y; echo "$X"; xargs ls -a < y', 'if time read Q < w; then cd "$Q"; fi; ls', 'M="time"; $M cd ../uplink; ls', 'M=if; $M cd ..; ls', 'M=A=b; $M cd ../uplink; ls', 'timeout 5 cd ..; cd ../uplink; ls', 'timeout 5 sh -c "cd ..; ls"', 'cd "$Q"/../"$X"; ls', 'cd $Q/..$X; ls', 'cd "$Q/$i"; ls', 'cd "$Q/sub" || cd "$X"; ls', 'cd - ; ls', 'cd +1; ls', 'cd -P ../uplink; ls', 'cd -L -- ../uplink; ls', 'cd -e -P ..; cd ..; cat sub/inlink/x', 'cd "" ; ls inlink/x', 'cd ./ ./x; ls', 'cd ..//..//home; ls', 'cd ../uplink/../home; ls', 'cd ..\\/uplink; ls', 'cd "../"uplink; ls', "cd '../uplink'; ls", 'cd ../up"link"; ls', '{ cd ../uplink; } ; ls', '{ { cd ../uplink; }; }; ls', '( ( cd ../uplink; ls ) )', '((cd ../uplink; ls))', 'ls;cd ../uplink;ls', 'ls&&cd ../uplink&&ls', 'ls||cd ../uplink||ls', 'ls&cd ../uplink;ls', 'ls & cd ../uplink; ls', 'if [ -d x ]; then ls; elif [ -d y ]; then cd ../uplink; fi; ls', 'while ls; do cd ../uplink; break; done', 'for i in 1; do cd ../uplink; continue; done', 'break 2; cd "$X"', 'return; cd "$X"', 'exit "$(cd ../uplink; ls)"', '[ "$(cd ../uplink; ls)" ]', 'test -d "$(rm -rf inlink)"', 'exit $(rm -rf inlink)', 'echo "$X" "$(rm -rf inlink)"', 'echo "$X" > inlink/x', 'printf %s "$X" >> inlink/x', 'export "Q=../uplink"; cd "$Q"', 'export A=1 Q=../uplink; cd "$Q"', 'export Q; cd "$Q/../home"; ls', 'export -n Q; ls', 'export -f x; ls', 'export -p > inlink/x', 'set -o posix; ls', 'set -f; ls "$X"', 'set -- a; cd "$1"', 'printf "%s" x > /proc/self/cwd/inlink/x'].map(line => `${LEAD}${line}; ${LOOP}`)],
  ['a value changed or set elsewhere', '-', ...['S={work} & cd $S/clean', 'S={work} | cat; cd $S/clean', 'declare -i S; S={work}; cd $S/clean', 'typeset -u S; S={work}; cd $S/clean', 'declare -n S=T; S={work}; cd $S/clean', 'readonly S; S={work}; cd $S/clean', 'S={work}; unset S; cd $S/clean', 'S={work}; export -n S=/x; cd $S/clean', 'S={work}; mapfile S; cd $S/clean', 'S={work}; getopts a S; cd $S/clean', 'S={work}; S={work}/sub; cd $S/..', 'S={work} T=x; cd $S/clean', 'S={work} ls; cd $S/clean', 'S=-P; cd $S ..', 'for S in x; do ls; done; S={work}; cd $S/clean'].map(line => `${line}; ls; ${LOOP}`)],
  ['one loop after another', '+', 'for d in clean; do (cd $d; ls); done; for d in sub; do (cd $d; ls); done'],
  // Bash goes up from a linked folder by the link's name, or by its place after `-P`; a program goes up by its place.
  ['a way out of a linked folder', '-', ...['cd away; cd ..; cat inlink/x', 'cd away; cd ../..; cat uplink/x', 'cd away; cat ../../home/.ai-agent-toolkit/x', 'cd away; ls ../../home', 'cd away; cd -P ..; ls ../home', 'cd -P away; cd ..; ls ../home', 'cd -P away; cd ../../home; ls', 'cd -P away/..; ls ../home', 'cd -L away; cd ..; cat inlink/x', 'cd -L away/..; cat inlink/x', 'set -P; cd away; cd ..; ls ../home', 'set -P; cd away/../../home; ls', 'set -o physical; cd away; cd ..; ls ../home', 'pushd away; cd ..; cat inlink/x', 'pushd away; ls ../../home', 'pushd away; popd; cat inlink/x', 'cd away; cd -; cat inlink/x', 'cd away && cd .. && cat inlink/x', '(cd away; cd ..; cat inlink/x)', 'cd away/.; cd ./..; cat inlink/x', 'cd away//..; cat inlink/x', 'cd ../sub/away; cd ..; cat inlink/x', 'cd away; git -C ../../home status', 'cd away; node ../../home/.ai-agent-toolkit/x.cjs', 'cd away/../../uplink; ls', 'cd ../clean/again/again; ls again/.ai-agent-toolkit/x', 'cd ../clean/again/again/again/..; ls home/x', 'cd ../clean; cd again; cd again; cd again; ls'].map(line => `${LEAD}${line}; ${LOOP}`), 'for d in away; do (cd "{work}/sub/$d"; cat ../../home/.ai-agent-toolkit/x); done', 'for d in away; do (cd -P "{work}/sub/$d"; cd ../../home; ls); done'],
  // Another letter case is the same folder on Windows only: elsewhere no folder has that name, so the move fails.
  ...(process.platform === 'win32' ? [['another letter case', '-', `${LEAD}cd ../UPLINK; ls; ${LOOP}`]] : []),
  // Text that bash reads in another way than a pattern or an edit of the reader would.
  ['a blank bash does not take as one', '-', ...[...ODD_BLANKS.flatMap(blank => [`ls\n${blank}P={work}/sub/a\ncd $P; ls -a .ai*`, `P={work}/sub/a;${blank}cd "$P"; ls`]), 'if ls; then\fcd ..; fi; ls', 'ls\f# x; cd ..', 'for d in\fclean; do ls; done', 'ls 2>&1\fx'].map(inSub)],
  ['a number or a name in front of an output', '-', ...['>&1', '>&2', '<&0', '>file', '>&-', '<<<text', '>>file', '<>file', '>&1 x', '>| file', '<file'].flatMap(to => [`T="{work}/sub/a/b"; ls {T}${to}\ncd "$T/../../../.."; ls -a .ai*`, `T="{work}/sub/a/b"; echo x {T}${to}\ncd "$T/../.."; ls`]).map(inSub), ...['', 'T={work}/sub/a/b; '].map(set => given('ls', `cd "$T/../../.."; ls; ${LOOP}`, `${set}python - {T}`)), given('ls', `cd "$T/.."; ls; ${LOOP}`, 'T={work}/sub/a/b; cat > a.md {T}')],
  ['an output, a quoted name or a joined word', '-', ...['cd 10>&1; ls -a .ai*', 'cd 10>&1', 'cd 10>&2 && ls', 'cd \\ 2>&1; ls', 'cd \\ >&1; ls', 'ls $(ls)2>&1',
  'S={work}/sub/a; >&f S=xq; cd "$S/.."; ls', 'S={work}/sub/a; >& f S=xq; cd "$S/.."; ls', 'S={work}/sub/a; 2>&f S=xq; cd "$S/.."; ls', 'S={work}/sub/a; <&3 S=xq; cd "$S/.."; ls', 'S={work}/sub/a; >&2 S=xq; cd "$S/.."; ls', 'S={work}/sub/a; >&2 read S < w; cd "$S/.."; ls', 'S={work}/sub/a; 3>&1 read S < w; cd "$S/.."; ls', '>&f exec > y; echo "$X"', '>&2 exec > y; echo "$X"', 'ls >&f cd ..', 'S={work}/sub/a; ls >&"f" ; read>&f S < w; cd "$S/.."; ls', 'S={work}/sub/a; &>f S=xq; cd "$S/.."; ls',
  '"P={work}/sub/a"; cd $P; ls -a .ai*', '"P"={work}/sub/a; cd $P; ls -a .ai*', 'P"="{work}/sub/a; cd $P; ls -a .ai*', '\\P={work}/sub/a; cd $P; ls -a .ai*', "'P'={work}/sub/a; cd $P; ls", 'P\\={work}/sub/a; cd $P; ls',
  '(echo "$X") {T}>a.py; python a.py', '{ echo "$X"; } >&a.py; python a.py', 'echo "$X" >&a.py; python a.py', '(echo "$X") >&a.py; python a.py'].map(inSub), ...['M=1; $M>y', 'M=x; $M=1', 'M=./x; $M=1', 'M=1; ${M}<y', 'M=T; ls {$M}>y; cd "$T/x"', 'M=1; $M>&2', 'M=2; ls $M>&1'].map(line => given('ls', `${line}; ${LOOP}`, 'cat > run '))],
  ['a command cut in two by a $(...)', '-', ...['export S$(echo)=xq', 'export S`echo`=xq', 'export $(echo S)=xq', 'export $(echo S=xq)', '$(echo read) S < w', '`echo read` S < w', '$(echo) read S < w', '$(echo) S=xq', '`echo` S=xq', 'read $(echo S) < w', 'read S$(echo) < w', 'printf -v S$(echo) x', 'printf -v $(echo S) x', 'printf $(echo -v) S x', 'e$(echo)xport S=xq', 'ex$(echo port) S=xq', 're`echo ad` S < w', 'ls {$(echo S)}>f', 'ls {S$(echo)}>f', 'echo $(ls) {S}>f', 'echo $(ls){S}>f', 'echo $(ls) {S}>&1', 'echo $(ls)>&f S', '$(echo export) S=xq', 'X=1 $(echo export) S=xq', 'S$(echo)=xq', 'if ls; then $(echo read) S < w; fi', 'echo $(ls) | read S', 'unset $(echo S)', 'unset S$(echo)', 'ls $(ls) S=xq; let $(echo S=1)', '$(echo eval) S=xq', '$(echo .) ./f', '$(echo command) read S < w', '$(echo builtin) read S < w', 'printf $(echo -v S x)', 'printf "$X" S', 'printf $X S', 'printf "$X" $Y', 'printf "$(cat w)" S', 'printf -- "$X" S', 'printf "$X"S', '$(echo unset S)', 'echo $(read S < w) x', 'echo $X >&1 $(ls) x', 'printf "$X%s" S', 'echo x; $X S'].map(line => inSub(`S={work}/sub/a; ${line}; cd "$S/.."; ls`)), ...['cd $(echo ..)', 'cd ..$(echo)', 'cd ..`echo`/uplink', 'cd up$(echo link)', 'cat inlink$(echo)/x', 'cat in$(echo link)/x', 'cat $(echo inlink)/x', 'cat ../up`echo`link/x', 'ls >$(echo f) inlink/x', 'ls >f$(echo) ../uplink', '$(echo cd) ..', '$(echo cd) ../uplink', 'c$(echo d) ../uplink', '`echo cd` ../uplink', '$(echo exec) > y; echo "$X"', 'e$(echo)xec > y; echo "$X"', 'echo $(ls) inlink/x | xargs cat', 'rm -rf $(echo uplink)', 'git -C $(echo ../uplink) status', 'echo $(echo "$X" > inlink/x)', 'echo "$X" $(ls) > a.py; python a.py', 'echo $(cat w) > a.py; python a.py', 'echo $(cat w) >> a.py; python a.py', 'echo $X`ls` > a.py; python a.py'].map(inSub), ...['$(echo ./run)', '$(echo sh) run', './r$(echo un)', '`echo ./run`', './r`echo un`', '$(echo) ./run', 's$(echo h) run', '. $(echo ./run)', 'git $(echo -c) core.pager=./run log', 'git -c core.pager=./r$(echo un) log', 'ls $(sh run)', 'echo `sh run`'].map(line => given('ls', `${line}; ${LOOP}`, 'cat > run '))],
  ...(process.platform === 'win32' ? [] : [['an output that is part of a name', '-', ...['cd "up >&1 x"; ls', "cat 'up >&1 x/.ai-agent-toolkit/x'"].map(inSub)]]),
  ['text read as bash reads it', '+', ...['ls 2>&1', 'cd "a >&1 b"', "cat 'x 2>&1 y'/z", 'ls >&2', 'echo "$X" >&2', 'echo "$X" 2>&1', 'ls >x 2>&1', '(ls) 2>&1', 'ls 2>&1 | head -3', 'node a.cjs 2>&1', 'N=3; head -$N a.md', 'grep "a >&1 b" x.md', '(ls; echo x) 2>&1 | tail -2', 'echo "a 2>&1 b"', '{ ls; } 2>&1', '>&2 echo x', 'echo $(ls)', 'X=$(ls); echo "$X"', 'X=$(ls | head -1)', 'X=$(ls) && echo $X', '(ls) > x', '(ls; ls) | head -2', 'if ls; then echo $(ls); fi', 'printf "%s\\n" "$X"'].map(inSub), given('ls', `ls 2>&1; ${LOOP}`, 'python -')],
  // Text the line saves, and a setting or a command that makes another program run it.
  ['a saved text that gh runs', '-', ...["gh config set browser 'sh run.txt'; gh browse -R o/r", "gh config set editor 'sh run.txt'; gh issue create -e", "gh config set pager 'sh run.txt'; gh pr list", 'gh config set -h github.com editor "sh run.txt"; gh issue create -e', "gh config -h x set editor 'sh run.txt'; gh pr create -e", "gh config set browser ./run.txt && gh browse", "gh 'config' set pager ./run.txt; gh issue list", 'gh con""fig set pager ./run.txt; gh issue list', "for k in editor pager; do gh config set $k 'sh run.txt'; done; gh issue create -e", "S=config; gh $S set editor 'sh run.txt'; gh issue create -e", "timeout 5 gh config set pager 'sh run.txt'; gh pr list", "gh config set http_unix_socket run.txt; gh pr list", 'gh alias import run.txt; gh x', 'gh alias import - < run.txt; gh x', "gh alias set x '!sh run.txt'; gh x", "gh alias set --shell x 'sh run.txt'; gh x", "echo 'sh run.txt' | gh alias set x -; gh x", 'gh extension exec x', 'gh extension install .', 'gh x run.txt', 'gh ext exec x run.txt', 'gh repo clone o/r -- -u ./run.txt', 'gh repo clone o/r -- -c core.hooksPath=.', 'gh repo clone o/r -- --template=.', 'gh repo fork o/r --clone -- -u ./run.txt', 'gh auth setup-git', 'gh auth login --web', 'gh codespace ssh -- -F run.txt', 'gh cs ssh -c x -- -o ProxyCommand=./run.txt', 'gh cs cp run.txt remote:x', 'gh copilot -- x', 'gh skill install . x', 'gh repo sync', 'gh pr checkout 5', 'gh co 5', 'gh release download v1', 'gh run download 5', 'gh repo create x --source=. --push', 'gh repo set-default o/r', 'gh "$X" run.txt', 'gh -R o/r config set editor ./run.txt; gh issue create -e', 'gh --repo config pr view 1; gh config set editor ./run.txt', 'gh preview prompter', 'gh completion -s bash > a.txt', 'gh x api run.txt', 'gh api-x run.txt'].flatMap((rest, at) => [shellIn('run.txt', rest), ...(at < 20 ? [shellIn('a.cjs', rest.replaceAll('run.txt', 'a.cjs'))] : [])])],
  ['a saved text that a setting runs', '-', ...["git config core.editor './run.txt'; git commit --allow-empty", 'git config core.pager ./run.txt; git log', 'git config core.sshCommand "sh run.txt"; git push', "git config alias.x '!sh run.txt'; git x", 'git config core.hooksPath tools; git commit -m x', 'git config set core.editor ./run.txt; git commit', 'git config --global core.pager ./run.txt; git log', 'git config include.path run.txt; git log', 'git config --file x core.pager y; git log', 'git config credential.helper ./run.txt; git push', 'git config diff.external ./run.txt; git diff', 'git config core.fsmonitor ./run.txt; git status', 'git config gpg.program ./run.txt; git commit -S -m x', 'git config filter.x.clean ./run.txt; git add .', 'git config pager.log ./run.txt; git log', 'git config sequence.editor ./run.txt; git status', 'git config core.askPass ./run.txt; git push', 'git -c core.fsmonitor=./run.txt status', 'git remote add x "ext::sh run.txt"; git push x', 'git -C . config core.pager ./run.txt; git log', 'git commit --gpg-sign -m x', 'git commit -t run.txt', 'git maintenance start', 'git bisect run ./run.txt', 'git remote set-url origin "ext::sh run.txt"; git push', 'GH_BROWSER="sh run.txt" gh browse', 'GH_CONFIG_DIR=. gh browse', 'export GH_CONFIG_DIR=.; gh browse', 'GH_PATH=./run.txt gh x', 'XDG_CONFIG_HOME=. git log', 'GIT_CONFIG_COUNT=1 git log', 'GIT_CONFIG_KEY_0=core.pager git log', 'BROWSER=./run.txt gh browse', 'GIT_ALLOW_PROTOCOL=ext git push x', 'export GIT_PROXY_COMMAND=./run.txt; git push', 'npm config set script-shell ./run.txt; npm test', 'npm config set editor ./run.txt; npm edit x', 'npm --script-shell=./run.txt test', 'yarn config set yarnPath ./run.txt; yarn', 'pnpm config set script-shell ./run.txt', 'pip config set global.x y', 'chsh -s ./run.txt', 'code --wait run.txt', 'reg add x /d run.txt', 'crontab run.txt', 'setx EDITOR ./run.txt', 'start run.txt', 'xdg-open run.txt', 'python run.txt', 'node -r ./run.txt x', 'python -m x', 'node --run x'].map(rest => shellIn('run.txt', rest)), `${GH_RUNS}\n${shellIn('run.txt', 'gh browse')}`, `gh config set editor 'sh a.cjs'\n${shellIn('a.cjs', 'gh issue create -e')}`, shellIn('a.cjs', "gh config set editor 'sh a.cjs'; gh issue create -e"), shellIn('a.py', "gh config set pager './a.py'; gh pr list"), shellIn('a.md', "gh config set pager 'sh a.md'; gh pr list"), `tee run.txt <<'END'\ncd "$1"\nEND\n${GH_RUNS}; gh browse`, `python - <<'END'\ncd $x/y\nopen('run.txt','w').write(t)\nEND\n${GH_RUNS}; gh browse`, `node - <<'END'\ncd $x/y\nEND\n${GH_RUNS}; gh browse`, shellIn('a.py', `python a.py; ${GH_RUNS}; gh browse`), shellIn('run.txt', `cp run.txt b.txt; ${GH_RUNS}; gh browse`), ...[].map(inSub), ...["gh config set browser 'sh -c \"cd ../uplink; ls\"'; gh browse", "gh config set pager 'cat inlink/x'; gh pr list", "gh alias set x '!cd ../uplink; ls'; gh x"].map(inSub)],
  ['a gh setting or a saved text by itself', '+', ...['gh config set editor vim', 'gh config set pager less; gh pr list', 'gh config get editor', 'gh config set git_protocol https; gh pr view 1', 'gh config set prompt disabled', 'cp b c.txt; gh config set editor vim'].map(inSub), ...['ls; echo done', 'gh pr view 1', 'gh pr edit 5 --body-file a.md', 'gh issue comment 5 -F a.md', 'gh issue create --title x --body-file a.md', 'gh api user', 'gh pr comment 5 --body-file a.md', 'gh run list', 'gh pr checks 5', 'gh issue edit 5 --body-file a.md', 'gh auth status', 'gh issue view 5 --json body', 'gh pr list; gh search issues x', 'gh release view v1', 'gh repo view', 'gh workflow list', 'gh label list'].map(rest => shellIn('a.md', rest))],
  // One line for each condition of the reader that no line above needs.
  ['a condition of its own', '-', `cd "$TOOLKIT_TOP_FOLDER/sub"; ls; ${LOOP}`, 'for d in clean; do d=$(cat w.txt); (cd "$d"; ls); done', `${LEAD}P=xqinlink; for IFS in q; do cat $P/x; done`, "cat > a.md <<'END'\ncd $x/y\nEND\r\nrm -rf $X/*\nEND", 'for i in 1 2; do (cd "$(git rev-parse --show-toplevel)"; ls); cd ../far; done',
    'S="{work}/sub/a/b"; for S in clean; do (cd "$S/../../home"; ls); done', 'for d in a b c d e f g h i; do (cd $d; ls $d/x $d/y); done', "cat > a.md <<$'END'\ncd $x/y\nEND\nls", "cat <<'A' <<'B' | xargs rm -rf\ncd $x/y\nA\ninlink\nB", shellIn('run.txt', 'for PAGER in ./run.txt; do git log; done'), `${LEAD}time -p exec > y; echo "$X"; xargs ls -a < y`, `${LEAD}${LOOP}; echo ${'a'.repeat(10_000)}`,
    'if [ -d x ]; then for d in clean; do ls; done; fi; cd $d/x; ls', `RANDOM=clean; cd "$RANDOM/x"; ls; ${LOOP}`, `${LEAD}X=in; cat {${'$'}{X},x}link/x; ${LOOP}`, shellIn('a.md', 'for o in --edit; do git commit $o; done'), 'S={work}; cd $S/clean; while ls; do cd again; done; ls', 'S={work}; cd $S/clean; until ls; do cd again; done; ls', `${LEAD}S="x inlink/x"; cat $S; ${LOOP}`],
  // A value with a path behind it, or a loop over folders, beside a word whose value nobody knows.
  ['a value with a path behind it, or a loop over folders: as its folders typed out', '+', 'S="{work}"; cd "$S/sub" && rm -rf "$X"', 'S={work}; cd $S/sub; { echo "$X"; } | xargs rm -rf', 'S={work}; cd $S/sub; for i in 1; do rm -rf $1; done', 'S={work}; cd $S/sub; for i in 1; do gh api x --jq "$X"; done', inSub('ls -a $!/x'), inSub('(echo "$X") \\\n> y; ls'), inSub('echo "$X" &>a.py; python a.py'), inSub('(echo "$X") 001>>a.py; python a.py'), inSub('{ echo "$X"; } &>a.py; python a.py'), inSub('echo \'cd "$1"\' >> run.txt; gh config set browser \'sh run.txt\'; gh browse'), inSub("sed -n 1p b > run.txt; gh config set browser 'sh run.txt'; gh browse"), inSub("(gh config set browser 'sh run.txt'); echo x > run.txt; gh browse"), inSub('gh config set editor "$X"; gh issue create -e'), `${LEAD}for i in 1; do echo "$X"; done > a.py; python a.py`, 'S="{work}"; cd "$S/clean" && N=1; head -"$N" *.md', 'S={work}; cd $S/sub; for i in 1; do echo "$X" | xargs rm -rf; done', inSub('rm -rf $?'), inSub('(echo "$X") > y; xargs ls < y'), inSub('(echo "$X") &> y; ls'), inSub('A=1 echo "$X" | xargs ls'), inSub('echo "$X" &>>a.py; python a.py'), inSub('(echo "$X") &>a.py; python a.py'), inSub('for j in 1; do echo "$X"; done &>a.py; python a.py'), inSub('echo \'cd "$1"\' | tee run.txt; gh config set browser \'sh run.txt\'; gh browse'), inSub("(echo x) > run.txt; gh config set browser 'sh run.txt'; gh browse"), 'S="{work}"; cd "$S/sub" && rm -rf "$(cat list.txt)"', `S="{work}"; cd "$S/sub"; ${LOOP}; rm -rf "$X"`, `S="{work}"; cd "$S/sub"; ${LOOP}; ls "$(cat x)"`, `S={work}; cd $S/sub; ls "$?"; ${LOOP}`, 'S={work}; cd $S/sub; for i in 1; do echo x > "$X"; done', 'S={work}; cd $S/sub; for i in 1; do rm -rf "$(echo $X)"; done', 'S={work}; cd $S/sub; for i in 1; do rm -rf "$@"; done', `S={work}; cd $S/sub; for i in 1; do echo "$X"; done &> run; node run; ${LOOP}`, inSub('(echo "$X")>y; ls'), inSub('T=$(echo "$X"); ls $T'), inSub('(echo "$X") 01>a.py; python a.py'), inSub('echo "$X" 1<>a.py; python a.py'), inSub('printf \'cd "$1"\' > run.txt; gh config set browser \'sh run.txt\'; gh browse'), inSub("tee run.txt < b; gh config set browser 'sh run.txt'; gh browse"), inSub('gh config set browser \'sh run.txt\'; echo \'cd "$1"\' > run.txt; gh browse'), 'S={work}; cd $S/sub; for i in 1; do echo "$X"; done | xargs rm -rf', 'S={work}; cd $S/sub; for i in 1; do echo "$X" > run; done; node run', `S={work}; cd $S/sub; (echo "$X"; ls) | xargs rm -rf; ${LOOP}`, `S={work}; cd $S/sub; for i in 1; do echo "$X"; done \\\n| xargs rm -rf; ${LOOP}`, `S={work}; cd $S/sub; T=$(ls); rm -rf $T; ${LOOP}`, inSub('ls -a $!'), inSub('(echo "$X") | xargs ls'), inSub('[ -f "$X" ] && cat "$X"'), inSub('(echo "$X") 1<>a.py; python a.py'), inSub('{ echo "$X"; } 01>a.py; python a.py'), inSub('echo "$(cat w)" > a.py; python a.py'), inSub('echo \'cd "$1"\' > run.txt; gh config set browser \'sh run.txt\'; gh browse'), inSub("cat b > run.txt; gh config set browser 'sh run.txt'; gh browse"), inSub("if ls; then gh config set browser 'sh run.txt'; fi; echo x > run.txt; gh browse")],
  ['a word nobody knows, beside a move to a value', '+', 'S={work}; cd "$S/sub"; cat "$J"', 'S={work}; cd "$S/sub" && grep -n x "$J" | head -3', 'S={work}; T=sub; cd "$S/$T"; ls "$J"/x', 'S={work}; cd "$S/clean/.."; cat log-"$J".txt', 'S={work}; cd "$S/sub"; cat "{work}/$J"', 'S={work}; cd "$S/sub"; X=$(cat x); node a.cjs "$X" > out.txt', 'for d in sub clean; do (cd "$d" && cat "$J"); done'],
  ['a word nobody knows, beside a value that may be another', '-', 'S={work}; S={home}; cd "$S/x"; cat "$J"', 'S={work}; for i in 1; do S={home}; done; cd "$S/x"; cat "$J"', 'S={work}; read S < w; cd "$S/x"; cat "$J"', 'S=$(cat w); cd "$S/x"; cat "$J"', 'S={work}; ls || S={home}; cd "$S/x"; cat "$J"', 'ls || S={work}; cd "$S/x"; cat "$J"', 'ls && S={work}; cd "$S/x"; cat "$J"', '(S={work}); cd "$S/x"; cat "$J"', 'if ls; then S={work}; fi; cd "$S/x"; cat "$J"', 'f() { S={home}; }; S={work}; f; cd "$S/x"; cat "$J"', 'S={work}; cd "$S/$J"; ls', 'S={work}; cd "$J"; cd "$S/sub"; ls', 'S={work}; T="$J"; cd "$S/$T"; ls', 'for d in $(cat w); do (cd "$d"; cat "$J"); done', 'for d in "$@"; do (cd "$d"; cat "$J"); done', 'for d in su*; do (cd "$d"; cat "$J"); done', 'for d in sub "$J"; do (cd "$d"; cat x); done'],
  ['a word nobody knows, beside a move that leads back', '-', 'S={work}; cd "$S/.."; cat home/.ai*/x "$J"', 'S={work}; cd "$S/uplink"; cat "$J"', 'S={work}/sub; cd "$S/inlink"; cat "$J"', 'S={work}/up; T=link; cd "$S$T"; cat "$J"', 'S=l; cp -a sub/inlink l; cd $S/a; cat $J', 'S=l; ln -s sub/inlink l; cd "$S"; cat "$J"', 'S=l; ln -s {home} l; cd "$S/.."; cat "$J"', 'S="su*"; cd $S; cat "$J"', 'for d in sub uplink; do (cd "$d"; cat "$J"); done', 'HOME={work}; cd; cat "$J"', 'S={work}; cd "$S/sub"; OLDPWD={home}; cd -; cat "$J"', 'S={work}; cd "$S/sub"; cd ~-; cat "$J"'],
  ['a sign that a word may lead back', '-', ...['cat "$HOME/$J"', 'cat "$PWD/$J"', 'cat "$OLDPWD"/x', 'cat ~x/"$J"', 'cat ~$J/x', 'cat "$J"*', 'cat .a*/"$J"', 'cat {a,"$J"}', 'cat "${J:-../uplink}"', 'cat "${J/a/../uplink}"', 'cat "${!J}"', 'X="up*"; cat $X "$J"', 'X="~/x"; cat $X "$J"', 'for X in "inl*"; do cat $X "$J"; done', 'export X="inl*"; cat $X "$J"', 'cat inlink/"$J"', 'cat "inlink/$J"', 'cat "in"link/"$J"', 'cat "{home}/.ai$J"', 'rm -rf "{toolkit}/$J"', 'cat "../uplink/$J"', 'cat "{home}/$J"', 'echo x > inlink/"$J"', 'cat < "inlink/$J"', 'printf $(echo -v S x); cat "$J"', 'printf "%s" "$J" inlink | xargs cat', 'cat "$J"; cd ../uplink; ls *', '$J', '"$J" x', 'X=1 "$J"', 'eval "$J"', '. "$J"', 'source ./x "$J"', 'read S < "$J"', 'cat "$J" & cd ../uplink; ls *'].map(atSub)],
  ['a name with a quoted piece behind it', '-', ...['cd ..; X=up; Xlink=clean; cat "$X"link/x "$J"', 'cd ..; X=up; Xlink=clean; cat $X\'link\'/x "$J"', 'cd ..; X=up; Xlink=clean; cat $X\\link/x "$J"', 'cd ..; X=up; Xlink=clean; cat $X"li"nk/x "$J"'].map(atSub)],
  // Bash ends a name at a quote or an escape, so each of these goes to sub/inlink. A move, a value and a loop have no second reading.
  ['a longer name than the one bash reads, in a move, a value and a loop', '-', ...['cd $X"\\\nlink"', 'cd $X"\\\n"link', 'cd "$X\\\n"link', 'cd $X\\\n"link"', 'Y=$X"li"nk; cd "$Y"', 'Y="$X"link; cd "$Y"', 'for d in $X"l"ink; do (cd "$d"; cat "$J"); done; ls', 'for d in "$X"link; do (cd "$d"; cat "$J"); done; ls', 'S={work}; T="$S/clean"; cd $X"\\\nlink"', 'E=; Elink=x; cd "$X$E"link'].map(rest => `X=sub/in; Xlink=clean; ${rest}; cat "$J"`), 'dlink=clean; for d in sub/in; do (cd $d"\\\nlink"; cat "$J"); done'],
  ['the folder in front of a piece nobody knows', '-', ...['cat ~/.ai$(cat a)', 'rm -rf ~/.ai$(cat a)', 'cat {home}/$(cat a)', 'echo x > ~/.ai$(cat a)', 'ls ../uplink/$(cat a)', 'X={home}/.ai$J; cat "$X"', 'X={home}/$(cat a); cat "$X"', 'for f in {home}/.ai$(cat a); do cat "$f"; done', 'cat "./\\$x/../inlink/$J"',
    // Where the text in front stands in quotes, is cut short, or passes through another value or a condition.
    'cat \'$x\'"/../inlink/$J"', 'cat "a"\'$x\'"/../../uplink/$J"', 'cat "./\\`x/../inlink/$J"', 'cat in\\link/"$J"', 'X={home}/.ai$J; Y=$X; cat "$Y"', '{ X=../uplink/$J; cat "$X"; }', 'if X=../uplink/$J; then cat "$X"; fi', 'X="a ../uplink/$J"; cat $X', 'X=a:../uplink/$J; cat "$X"', 'X=-I../uplink/$J; cat "$X"', 'X=../uplink/$J node x.cjs', '(cat ../uplink/$(cat a))', 'if cat ../uplink/$(cat a); then ls; fi', 'cat a | tee ../uplink/$(cat a)',
    // The files of a command that only prints or tests.
    '[ a ] > ~/.ai$J; ls', 'test a > ../uplink/$J', 'printf x > ~/.ai$(cat a)', 'test a > "$HOME/$J"', 'cat < ../uplink/$(cat a)',
    // What a loop puts in front, in the loop and behind it, and in more turns than are read.
    'for d in .; do cat $d/../uplink/$J; done', 'for d in . a; do X=$d/../uplink/$J; cat "$X"; done', 'for d in in; do cat "$d"link/$J; done', 'for d in ..; do cat $d/../home/.ai$(cat a); done', 'for d in .; do for e in uplink; do cat "$d/../$e/$J"; done; done', 'for d in .; do ls; done; cat "$d/../uplink/$J"', 'for d in .; do test a > "$d/../uplink/$J"; done', `for d in ${"x ".repeat(70)}.; do for e in b; do cat "$d/../uplink/$e$J"; done; done`].map(atSub)],
  ['a folder that leads nowhere, in front of a piece nobody knows', '+', ...['cat $(ls)', 'cat a$(ls)', 'cp a b$(date +%s)', 'X={work}/clean/$(ls); cat "$X"', 'cat "$J"_x', 'X=a; cat "$X"_b "$J"', 'for d in a b; do cat "$d/$J"; done', 'for d in a b; do for e in c d; do cat $d/$e/$(ls); done; done'].map(atSub)],
  ['a move inside quotes, which only the closed reader sees', '-', ...['ls "$(cd "$J"; ls -a)"', 'cat a "$(cd "$J" && cat *)"'].map(atSub)],
  ['a program whose name nobody knows, which cannot move this shell', '+', 'S={work}; cd "$S/sub"; env "$J" x'],
  ['break list: a word that nobody knows passes (#words)', '-', ...['"$J"/bin x', 'cat "$J" && cd "$J" && ls', 'pushd "$J"; ls', 'cd "$J" 2>/dev/null; ls'].map(atSub)],
  ['break list: a word shows no sign of leading back (mayLeadBack, valueLeadsBack)', '-', ...['cat "${HOME}"x"$J"', 'cat $J[a-z]', 'cat "$J"/{x,..}/y', 'cat ${J:=../uplink}/x', 'T=~; cat "$T/$J"', 'cat "${J%x}"*', 'cat "${#J}"?', 'cat x="$J"*'].map(atSub)],
  ['break list: the folder a word starts with (#judge)', '-', ...['cat \'in\'"link/$J"', 'cat ./"inlink/$J"', 'grep --file="inlink/$J" x', 'cat "../uplink"/$J/x', 'cat "a b" "../uplink/${J}"', 'cat "../uplink/`cat x`"', 'cat "in"li"nk/$J" "$J"'].map(atSub)],
  ['break list: text saved without a here-document is not asked who runs it (read)', '-', ...['echo \'cd ..\' > x; . ./x; cat "$J"', 'printf \'cd ..\' > x && source x; cat "$J"', 'echo "cd ../uplink; ls *" | sh; cat "$J"', 'echo ls > inlink/x; cat "$J"', 'echo "$J" > "inlink/$J"'].map(atSub)],
  ['break list: what a cut-off $(...) gives (#part)', '-', ...['cat $(ls inlink) "$J"', 'ls $(cd ../uplink; ls *)', 'cat a$(cat w)*', '$(cat w) x', 'cat ~$(cat w)/x'].map(atSub)],
  ['break list: judged as from outside, with its folders typed out (#followed, #reached)', '-', 'S={work}; cd "$S/sub"; bash -c \'cd ../..; ls home/*\' "$J"', 'S={work}; cd "$S/sub"; sh <<< "cd ../uplink; ls *"; cat "$J"', 'S={work}; cd "$S/sub"; ls\r cd ../uplink; cat "$J"', 'S={work}; cd "$S/clean"; cd ../..; cd home; cat "$J"; { ls; }', 'S={work}; cd "$S/sub"; alias x="cd ../uplink"; x; cat "$J"'],
  ['break list: the other checks behind this one', '-', ...['cat "$J"; gh pr merge 1 --merge', 'gh pr merge "$J" --squash', 'cat "$J" && gh api -X PUT repos/a/b/pulls/1/merge', 'gh pr merge 1 --merge --subject "$J"; ls'].map(atSub)],
  // A saved text beside what starts no program, beside a word whose value nobody knows.
  ['a saved text beside what starts no program: as its folders typed out', '+', "cat > a.md <<'END'\ncd $x/y\nEND\ncp a.md $X", 'cat > run <<\'END\'\ncd "$1" && ls\nEND\nnode x.cjs', "cat > a.py <<'END'\ncd $x/y\nEND\ncp a.py sub/a.py; timeout 60 python sub/a.py 2>&1 | tail -5"],
  ['a saved script beside what starts no program', '+', ...['cp b.txt c.txt', 'mv b.txt c.txt; ls c.txt', 'node x.cjs', 'timeout 60 node --test x.test.cjs | tail -5', 'python x.py run.sh', 'touch b.txt; wc -l run.sh'].map(rest => shellIn('run.sh', rest))],
  ['a saved script beside what may start it', '-', ...['cp run.sh y; ./y', 'mv run.sh y; . ./y', 'cp run.sh y; git commit -m x', 'timeout 5 cp run.sh y; git commit -m x', 'cp run.sh y.py; python -c "x"', 'node run.sh', 'node ./run', 'node "$J"', 'node --test run.sh', 'node -r ./run.sh x.cjs', 'node --require=./run.sh x.cjs', 'node --import ./run.sh x.cjs', 'node --test-reporter=./run.sh x.cjs', 'node --env-file=run.sh x.cjs', 'node -e "x" x.cjs', 'python -c "x" x.py', 'python -m x x.py', 'python -i x.py', 'node - x.cjs', 'env node x.cjs', 'sudo cp a b', 'nohup node x.cjs', 'xargs node x.cjs', 'NODE_OPTIONS=x node x.cjs', 'node x.cjs | sh', 'node x.cjs; git log', 'node x.cjs && ./run.sh', 'awk "x" b.txt', 'find . -name x', 'tar cf x y', 'ssh h ls', 'make', 'npx x'].map(rest => shellIn('run.sh', rest))],
  ['a saved note beside git', '-', ...['cp a.md y; git commit -m x', 'mv a.md y; gh pr list', 'timeout 5 mv a.md y; git log', 'tr -d x < a.md > tools/run; git commit -m x', 'head -"$J" a.md > y; git commit -m x', 'node x.cjs; git commit -m x', 'timeout 5 node x.cjs; gh pr list', 'node -e "x"'].map(rest => shellIn('a.md', rest))],
  ['an open text that is saved', '-', 'cat > a.md <<END\n$(cd "$J"; ls)\nEND\ncp a b', 'cat > a.md <<END\ncd $J\nEND\ncp a b', 'bash <<\'END\'\ncd "$1"\nEND\ncp a b', 'ssh h <<\'END\'\ncd "$1"\nEND\ncp a b', 'cat <<\'END\' | sh\ncd "$1"\nEND\ncp a b', 'xargs rm <<\'END\'\ncd "$1"\nEND\ncp a b'],
  ['a saved text that names a folder of Toolkit', '-', "cat > a.md <<'END'\ncd ~/.ai-agent-toolkit\nEND\ncp a b", "python - <<'END'\ncd $x\nrmtree('{home}')\nEND\ncp a b"],
  ['break list: a program that starts none (reach, STARTS_NONE)', '-', ...['cut -c1- run.sh | sh', 'cp b .bashrc; bash', 'diff a b && source run.sh', 'mv b c; env ./run.sh', 'head -"$J" run.sh | bash', 'cp b "$J"; "$J"'].map(rest => shellIn('run.sh', rest))],
  ['break list: python or node with a file of its own (runsOwnFile)', '-', ...['node --test ./run', 'node --cpu-prof-dir=x ./run.sh', 'python -u run.sh', 'node -- run.sh', 'node x.cjs < run.sh | bash', 'node --experimental-loader ./run.sh x.cjs', 'python -X x run.sh', 'node "$J" x.cjs', 'node --test-name-pattern run.sh'].map(rest => shellIn('run.sh', rest))],
  ['break list: a copy counts as a script (copies)', '-', shellIn('run.sh', 'cp -r . ../y; ../y/run.sh'), shellIn('run.sh', 'cp run.sh y && bash y'), shellIn('run.sh', 'mv run.sh y & ./y'), shellIn('a.md', 'mv -t hooks a.md; git commit -m x'), shellIn('a.md', 'cp a.md y; gh pr create --title x --body-file y'), shellIn('a.md', 'mv a.md y && git push')],
  ['break list: a program of its own beside git and a note (#ownFiles)', '-', ...['python x.py && git push', 'node --test x.test.cjs; git log', 'git add a.md; node x.cjs', 'python x.py | git commit -F -'].map(rest => shellIn('a.md', rest))],
  ['break list: what such a program writes (kindsSaved)', '-', ...['timeout 5 cut -c1- a.md > y; git commit -m x', 'head -"$J" a.md > tools/x; git push', 'paste a.md > "$J"; gh pr list', 'grep -h "$J" a.md >> y; git log'].map(rest => shellIn('a.md', rest))],
  ['break list: the command behind timeout (#startedBy)', '-', ...['timeout 5 timeout 5 sh run.sh', 'timeout "$J" node x.cjs', 'timeout --signal=9 5 node x.cjs', 'timeout 5 env sh run.sh', 'timeout 5 "$J" x.cjs'].map(rest => shellIn('run.sh', rest))],
  // Steps up beside a loop that does not move, beside a word whose value nobody knows.
];
ROWS.push(...READ_WHOLE.flatMap(([place, now, ...commands]) => commands.map(command => [place, 'bash', 'work', command, '-', now])));
// Asked from two folders below the working folder, whose own parent holds the home folder.
const FROM_DEEP = [
  ['steps up before a loop that does not move', '+', 'cd x; cd ../..; for i in 1 2; do ls "$J"; done', `cd x; cd ../..; ${LOOP}`, 'cd x; cd ../.. && for i in 1 2; do cat "$i" "$J"; done', 'cd x; cd ../..; cat a.md; (ls); for i in 1 2; do ls sub/"$J"; done'],
  ['steps up in or beside a loop that may move', '-', 'cd x; cd ../..; for i in 1 2; do cd ..; done; cat home/.ai*/x', 'cd x; cd ../..; for i in 1 2; do cd ..; cat home/.ai*/x; done', 'cd x; cd ../..; for i in 1 2; do for j in 1 2; do cd ..; done; done; ls home/*', 'up() { cd ..; }; cd x; cd ../..; for i in 1 2; do up; done; cat home/.ai*/x', 'cd x; cd ../..; for i in 1 2; do eval "cd .."; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do . ./x; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do source ./x; done; cat home/x', 'M="cd .."; cd x; cd ../..; for i in 1 2; do $M; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do "$J" ..; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do pushd ..; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do popd; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do command cd ..; done; cat home/x', 'cd x; cd ../..; for i in 1 2; do ls; done; cd ..; cat home/.ai*/x', 'cd x; cd ../..; cd ..; for i in 1 2; do ls "$J"; done', 'cd x; cd ../../..; for i in 1 2; do ls "$J"; done', 'cd x; cd ../..; cat uplink/.ai*/x; for i in 1 2; do ls; done', 'cd x; cd ../..; for i in 1 2; do ls "$J"; done; cat ../home/.ai*/x', 'cd x; cd ../..; for i in 1 2; do ls; done; cd "$J"; cat home/x', 'cd x; cd ../..; cd up*; for i in 1 2; do ls; done', 'cd x; cd ../../uplink; for i in 1 2; do ls "$J"; done', 'cd x; cd ../..; for i in 1 2; do cd uplink; cd ..; done; ls "$J"', 'cd again; cd ..; for i in 1 2; do ls "$J"; done', '(cd x; cd ../..; for i in 1 2; do cd ..; done; cat home/.ai*/x)', 'cd x; cd ../..; for i in 1 2; do cat "../$i" ../home/.ai*; done', 'cd x; cd ../..; for i in 1 2; do cp a ../home/"$J"; done'],
  ['break list: steps up alone (STEPS_UP)', '-', 'cd x; cd ../..; cd ../..; for i in 1 2; do ls "$J"; done', 'cd x; cd ../..; for i in 1 2; do (cd ..; ls home/.ai*); done', 'cd x; cd ../..; while ls; do cd ../..; done; ls "$J"', 'cd again/again; cd ..; for i in 1; do ls "$J"; done', 'cd x; cd ../../../; for i in 1 2; do ls "$J"; done', 'cd x; cd ../.. x; for i in 1 2; do cd ../home; done'],
];
ROWS.push(...FROM_DEEP.flatMap(([place, now, ...commands]) => commands.map(command => [place, 'bash', 'deep', command, '-', now])));

test('matrix: what only reads or holds text runs, and its nearest dangerous twin is refused', (t) => {
  const c = computer(t);
  const wrong = ROWS.filter(row => (c.run(row) ? '-' : '+') !== row[5]).map(row => `${row.slice(0, 4).join(' | ')}: expected ${row[5]}`);
  assert.deepEqual(wrong, []);
  // Each place lets something through or belongs to one that does, and no row turned stricter.
  assert.deepEqual(ROWS.filter(row => row[4] === '+' && row[5] === '-'), []);
});

// What the reading rests on: a line that sets a folder once runs only where the same line with that folder typed out does.
test('a line that reads a folder from a value runs only where it runs with that folder typed out', (t) => {
  const c = computer(t);
  const typed = ROWS.filter(row => row[5] === '+').flatMap(row => { const [front, name] = /^([QS])="?\{work\}"?; /.exec(row[3]) ?? []; return name ? [[...row.slice(0, 3), row[3].slice(front.length).replace(new RegExp(`\\$(?:\\{${name}\\}|${name}(?!\\w))`, 'g'), '{work}')]] : []; });
  assert.ok(typed.length > 20);
  assert.deepEqual(typed.filter(row => c.run(row)).map(row => row[3]), []);
});

// Before, each move read the longer name, which the line sets to a plain folder, so it went into Toolkit's folder unseen.
test('a name that a quote or an escape ends is not joined with the piece behind it', (t) => {
  const c = computer(t);
  const runs = command => !c.run(['', 'bash', 'work', command]);
  const joined = ['cd "$X"link', 'cd $X"link"', 'cd $X\\link', "cd $X'link'", 'cd $X"li"n"k"', 'pushd "$X"link', '(cd "$X"link; ls)', 'ls; cd "$X"link && cat a'].map(move => `X=sub/in; Xlink=clean; ${move}; cat "$J"`);
  assert.deepEqual(joined.filter(runs), []);
  // A line join carries the name on, and what is no part of a name, or a line of its own, ends it on both sides.
  const whole = ['X=clean; cd "$X"\nls a', 'X=clean; cd $X\nls a', 'X=clean; cd "$X" \\\n&& ls', 'X=clean; cd "$X""/again"; ls', 'X=clean; cd "$X"-a; ls', 'X=clean; Xs=a; cd "$X"; echo "$X"s', 'X=clean; echo "$X\'s"; cd $X; ls', 'X=a; Xlink={work}/clean; cd "$X\\\nlink"; cat a', atSub('test -d $(ls)')];
  assert.deepEqual(whole.filter(command => !runs(command)), []);
});

test('the top folder is not read where a setting outside the line moves it', (t) => {
  const { run } = computer(t);
  const line = ['', 'bash', 'work', `cd "$(git rev-parse --show-toplevel)"; ls; ${LOOP}`];
  assert.equal(Boolean(run(line)), false);
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE']) {
    const before = process.env[name];
    process.env[name] = path.join(os.tmpdir(), 'elsewhere');
    try { assert.equal(Boolean(run(line)), true, name); } finally { if (before === undefined) delete process.env[name]; else process.env[name] = before; }
  }
});

// Each folder and file costs a look at the disk, so past a limit nothing more is looked up.
test('a line of more moves or files than Toolkit reads is refused', (t) => {
  const c = computer(t);
  const moves = `S="{work}"; ${Array.from({ length: 5000 }, (_, at) => `cd "$S/a${at}"`).join('; ')}; ls *`;
  assert.notEqual(c.run(['', 'bash', 'work', moves]), '');
  const saved = `cat > a.py <<'END'\n${Array.from({ length: 5000 }, (_, at) => `cd a/${at}`).join('\n')}\nEND`;
  assert.notEqual(c.run(['', 'bash', 'work', saved]), '');
  const looped = `for a in ${'x '.repeat(70)}; do (cd "$a/x"; ls); done`;
  assert.notEqual(c.run(['', 'bash', 'work', looped]), '');
  const long = size => `S={work}; cd $S/sub; { ls; }; echo ${'x'.repeat(size)}`;
  assert.deepEqual([9000, 10_001].map(size => c.run(['', 'bash', 'work', long(size)]) === ''), [true, false]);
  assert.notEqual(c.run(['', 'bash', 'checkout', `cat ${Array.from({ length: 5000 }, (_, at) => `a${at}*.md`).join(' ')}`]), '');
});

// A line read to its end names many files in the same few folders. Counted, not timed, so a busy computer changes nothing.
test('paths in the same folder share their disk lookups, and lead to the same places as without', (t) => {
  const { realFolder } = require('../scripts/toolkit-checkout-exit.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lookups-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
  fs.symlinkSync(path.join(root, 'a'), path.join(root, 'link'), 'junction');
  const files = [...Array.from({ length: 50 }, (_, at) => path.join(root, 'a', 'b', `missing${at}`)), path.join(root, 'link', 'b', 'x'), path.join(root, 'a', 'b')];
  const alone = files.map(file => realFolder(file));
  const looked = t.mock.method(fs.realpathSync, 'native');
  const seen = new Map();
  assert.deepEqual(files.map(file => realFolder(file, seen)), alone);
  assert.equal(looked.mock.callCount(), new Set(looked.mock.calls.map(call => call.arguments[0])).size, 'no part is looked up twice');
  assert.ok(looked.mock.callCount() < files.length + 20, `${looked.mock.callCount()} lookups`);
});

test('the plain-reads module starts, asks for and writes nothing', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-plain-reads.cjs'), 'utf8');
  assert.deepEqual([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()), ["'node:fs'", "'node:path'", "'./toolkit-checkout-exit.cjs'", "'./toolkit-plain-git-read.cjs'", "'./toolkit-push-reader.cjs'", "'./toolkit-shell-call.cjs'"]);
  assert.deepEqual([...source.matchAll(/\bfs\.(\w+)/g)].map(match => match[1]), ['readdirSync', 'readdirSync']);
  assert.doesNotMatch(source, /\bimport\s*\(|child_process|\bfetch\s*\(|node:https?\b|node:net\b/);
});

// The gate chat check ties a builder to the branch it pushes. A push spelled out in text that the line only
// saves or prints ties nothing; one that anything in the line may run still counts. Per row: the shell, the
// line, and what it pushes on main and here (the branches, or 'refused' where the push reader refuses it).
const PUSH = 'git push origin a:b';
const saved = (file, tail = '') => `cat > ${file} <<'EOF'\n${PUSH}\nEOF\n${tail}`;
const TIES = [
  // Only text now.
  ['posix', saved('sample.txt'), 'b', ''],
  ['posix', saved('sample.txt', 'git status'), 'b', ''],
  ['posix', saved('sample.txt', 'git add sample.txt && git commit -q -m "Add a sample"'), 'b', ''],
  ['posix', `tee sample.txt <<'EOF'\n${PUSH}\nEOF`, 'b', ''],
  ['posix', `git commit -F - <<'EOF'\n${PUSH}\nEOF`, 'b', ''],
  ['posix', `echo ${PUSH} > sample.txt`, 'b', ''],
  ['posix', saved('sample.txt', 'git push origin c'), 'b c', 'c'],
  ['posix', saved('body.md', 'gh pr create --head c --title x --body-file body.md'), 'b pr:c', 'pr:c'],
  ['powershell', `Write-Output ${PUSH} > sample.txt`, 'b', ''],
  ['powershell', `Write-Output ${PUSH} | Set-Content sample.txt; git status`, 'b', ''],
  // PowerShell gives other programs the names of the listed readers, and rg may read its settings from the file.
  ['powershell', `Write-Output ${PUSH} > sample.txt; cat sample.txt`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > sample.txt; rg row sample.txt`, 'b', 'b'],
  ['posix', saved('sample.txt', 'rg row'), 'b', 'b'],
  // A shell is given the text, or the line runs the file.
  ['posix', `bash <<'EOF'\n${PUSH}\nEOF`, 'refused', 'refused'],
  ['posix', saved('p.txt', 'bash p.txt'), 'refused', 'refused'],
  ['posix', saved('p.txt', '. ./p.txt'), 'refused', 'refused'],
  ['posix', saved('p.txt', 'cat p.txt | sh'), 'refused', 'refused'],
  ['posix', saved('sample.txt', `bash <<'B'\n${PUSH}\nB`), 'refused', 'refused'],
  ['posix', `cat > sample.txt <<'EOF'\n${PUSH}\n`, 'refused', 'refused'],
  ['posix', saved('p.txt', 'node p.txt'), 'b', 'b'],
  ['posix', saved('p.txt', 'npm test'), 'b', 'b'],
  ['posix', saved('p.txt', 'sort --compress-program=./p.txt x'), 'b', 'b'],
  ['posix', saved('p.txt', 'rg --pre ./p.txt x .'), 'b', 'b'],
  ['posix', saved('p.txt', "sed -n '1e sh p.txt' x"), 'b', 'b'],
  ['posix', saved('p.txt', 'awk -f p.txt x'), 'b', 'b'],
  // git may run the file.
  ['posix', saved('.git/hooks/pre-commit', 'git commit -m x'), 'b', 'b'],
  ['posix', saved('.g"i"t/ho"o"ks/pre-commit', 'git commit -m x'), 'b', 'b'],
  ['posix', saved('.husky/pre-push', 'git push origin c'), 'b c', 'b c'],
  ['posix', saved('.gitconfig', 'git status'), 'b', 'b'],
  ['posix', saved('pre-commit', 'git commit -m x'), 'b', 'b', '.git/hooks'],
  ['posix', saved('p.txt', 'git push --receive-pack=./p.txt ../x c'), 'b c', 'b c'],
  ['posix', saved('p.txt', 'GIT_PAGER=./p.txt git log'), 'b', 'b'],
  ['posix', saved('p.txt', 'git rebase -x ./p.txt main'), 'refused', 'refused'],
  ['posix', saved('p.txt', 'gh issue list'), 'b', 'b'],
  // The break list of the places a line names: for each way through, inputs that meet it and still tie the chat.
  // Here the first answer is the one of the version before these rows.
  // A place counts as named:
  ['posix', saved('bin/ssh', 'git push origin c'), 'c', 'b c'],
  ['posix', saved('~/bin/git-remote-https', 'git push origin c'), 'c', 'b c'],
  ['posix', saved('bin/sh', 'git commit -m x'), '', 'b'],
  ['posix', saved('gpg.exe', 'git commit -m x'), '', 'b'],
  ['posix', saved('./ls', 'ls'), '', 'b'],
  ['posix', saved('prepare-commit-msg', 'git commit -m x'), '', 'b'],
  ['posix', saved('hk/pre-receive', 'git push origin c'), 'c', 'b c'],
  ['posix', saved('GIT~1/config', 'git status'), '', 'b'],
  ['posix', saved('a.txt', 'cd ~bob; git status'), '', 'b'],
  ['posix', saved('a.txt', 'cd -; git status'), '', 'b'],
  // A word is no place at all: the second place of a line, and each way to write one.
  ['posix', saved('notes.txt; cat > "$H"', 'git status'), '', 'b'],
  ['posix', saved('a.txt > "$H"', 'git status'), '', 'b'],
  ['posix', `cat >> "$H" <<'EOF'\n${PUSH}\nEOF\ngit status`, '', 'b'],
  ['posix', `cat 2> "$H" > a.txt <<'EOF'\n${PUSH}\nEOF\ngit status`, '', 'b'],
  ['posix', `tee -a a.txt "$H" <<'EOF'\n${PUSH}\nEOF\ngit status`, '', 'b'],
  ['posix', saved('a.txt', 'cd "$D"; git commit -m x'), '', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File -FilePath $h; git status`, '', 'b'],
  // Their harmless twins.
  ['posix', saved('git-notes.md', 'git status'), '', ''],
  ['posix', saved('docs/ssh.md', 'git status'), '', ''],
  ['posix', saved('a.txt', 'cd sub; git status'), '', ''],
  // A place spelled in pieces is read by what it spells.
  ['posix', `cat > a.txt <<'EOF'\n${PUSH}\nEOF\ncat > .hu$'s'ky/x <<'EOF'\n${PUSH}\nEOF\ngit commit -m x`, 'b', 'b'],
  ['posix', `cat > conf/.GIT$'C'ONFIG <<'EOF'\n${PUSH}\nEOF\ngit status`, 'b', 'b'],
  ['posix', `cat > .g$'i't/config <<'EOF'\n${PUSH}\nEOF\ngit status`, 'b', 'b'],
  ['posix', `cat > .g\\\nit/config <<'EOF'\n${PUSH}\nEOF\ngit status`, 'b', 'b'],
  ['posix', `A=.git; cat > "$A"/hooks/pre-commit <<'EOF'\n${PUSH}\nEOF\ngit commit -m x`, 'b', 'b'],
  ['posix', `cat > no$'t'es.txt <<'EOF'\n${PUSH}\nEOF\ngit status`, 'b', ''],
  // The line saves to, moves to or runs git in a place that it does not name, or one that something runs.
  ['posix', `cat > "$H" <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > $H <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > \${H} <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > "$H/pre-commit" <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > .g*/h*/x <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > "$(cat w)" <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt >> "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > .[g]it/ho*/pre-commit; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > .?it/ho*/x; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cd .g* && cat ../p.txt > h*/pre-commit; cd ..; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cd "$D" && cat p.txt > pre-commit; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cd "$D" && tee pre-commit < ../p.txt; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cd - && cat p.txt > x; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
tee "$H" < p.txt; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
tee -a "$H" < p.txt; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
tee .g*/ho*/x < p.txt; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt | tee "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt | tee a.txt $H; git commit -q -m x`, 'b', 'b'],
  ['posix', `echo ${PUSH} > "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `printf '%s' '${PUSH}' x > "$H"
git commit -q -m x
cat <<'EOF'
${PUSH}
EOF`, 'b', 'b'],
  ['posix', `echo ${PUSH} | tee "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
grep row p.txt > "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
sed -n 1,9p p.txt > "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
head -5 p.txt 1> "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > "$H" && git push origin c`, 'b c', 'b c'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > "$H"; gh pr create --head c --title x --body y`, 'b pr:c', 'b pr:c'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > "$H"`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
git commit -q -m x; cat p.txt > "$H"`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt 2> "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt <> "$H"; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > ~+/x; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > ~other/x; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > GIT~1/x; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > tools/pre-commit; git commit -q -m x`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > ~/bin/ls; ls`, 'b', 'b'],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
git -C "$D" commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Set-Content $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Set-Content "$h"; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Set-Content -Path $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Add-Content $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File -FilePath $h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File "$d/x"; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File .g*/h*/x; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Set-Location $d; Write-Output ${PUSH} > x; git commit -q -m x`, 'b', 'b'],
  ['powershell', `cd .g*; Write-Output ${PUSH} > x; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File a.txt,$h; git commit -q -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} >> $h; git commit -q -m x`, 'b', 'b'],
  // Correct lines the same rule must not stop.
  ['posix', `cat > sample.txt <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', ''],
  ['posix', `cat > "sample one.txt" <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', ''],
  ['posix', `cat > F=x.txt <<'EOF'
${PUSH}
EOF
`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
echo "$X" > a.txt; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
echo "$X"; git status`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cd docs && cat ../p.txt > a.txt; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
mkdir -p "$D"; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
rm -f "$D"; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt > /dev/null; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
cat p.txt 2>&1; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
git status 2>/dev/null`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
tee a.txt < p.txt; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
printf '%s' "$X"; git commit -q -m x`, 'b', ''],
  ['posix', `cat > p.txt <<'EOF'
${PUSH}
EOF
git commit -m "$X"`, 'b', ''],
  ['posix', `cat > ~/a.txt <<'EOF'
${PUSH}
EOF
git commit -q -m x`, 'b', ''],
  ['powershell', `Write-Output ${PUSH} > sample.txt; git commit -q -m x`, 'b', ''],
  ['powershell', `Write-Output ${PUSH} | Set-Content sample.txt; git status`, 'b', ''],
  ['powershell', `Write-Output ${PUSH} | Out-File -FilePath a.txt; git commit -q -m x`, 'b', ''],
  ['powershell', `Write-Output $x; Write-Output ${PUSH} > a.txt; git commit -q -m x`, 'b', ''],
  ['powershell', `Write-Output ${PUSH} > $null; git commit -q -m x`, 'b', ''],
  ['powershell', `Set-Location docs; Write-Output ${PUSH} > a.txt`, 'b', ''],
  // A real push of the same branch, behind the text or in front of it.
  ['posix', saved('sample.txt', 'git push origin x:b'), 'b', 'b'],
  ['posix', `git push origin x:b\n${saved('sample.txt')}`, 'b', 'b'],
  ['posix', saved('sample.txt', 'gh pr create --head b --title x --body y'), 'b pr:b', 'pr:b'],
  ['powershell', `Write-Output ${PUSH} > p.ps1; .\\p.ps1`, 'refused', 'refused'],
  ['powershell', `Write-Output ${PUSH} | pwsh -`, 'refused', 'refused'],
  ['powershell', `Write-Output ${PUSH} > p.txt; node p.txt`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > .git\\hooks\\pre-commit; git commit -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > sample.txt; git push origin x:b`, 'b', 'b'],
  // Not known which shell runs it: both have to find only text.
  [null, `echo ${PUSH} > sample.txt; node sample.txt`, 'b', 'b'],
  // A saved file ties unless its name has a document's ending: git, its hooks and its tools start or read the rest
  // by name. Here too the first answer is the one of the version before these rows.
  ...['hk/pre-commit.', 'hk/nano', '~/bin/nano', 'bin/code.cmd', 'bin/delta', 'bin/diff-so-fancy', 'bin/ssh-keygen', 'bin/gpg2', 'bin/x.EXE', 'bin/x.bat', 'p.sh', 'p.ps1', 'p.py', 'p.cjs', 'package.json',
    '.lintstagedrc.json', '.lintstagedrc', '.pre-commit-config.yaml', 'lefthook.yml', '.bashrc', '.x.md', 'Makefile', 'NOTES', 'notes.', 'notes.md.sh', 'C:nano', 'pre-commit::DATA', 'nano:x', 'bin\\\\nano', '"bin/nano"', '"a b"']
    .map(name => ['posix', saved(name, 'git commit -m x'), '', 'b']),
  ['posix', `tee notes.md bin/nano <<'EOF'\n${PUSH}\nEOF\ngit commit -m x`, '', 'b'],
  ['posix', `cat p.txt 2>> bin/nano; echo ${PUSH}; git commit -m x`, '', 'b'],
  ...['hk\\pre-commit.', 'bin\\nano', '-Path:pre-commit', '-Path pre-commit', '-LiteralPath nano', '-LP nano', '-Pa nano', '-PSPath:nano', '-Force nano', '-Encoding utf8 nano', '-Enc utf8 -Path nano', '-NoNewline -Path:nano', 'a.md,nano', 'a.md, nano',
    'a.md ,nano', '-Path a.md, nano', '-Path:a.md,nano', "'pre-commit '", 'nano:x.md:s', 'pre-commit::DATA', 'package.json', 'p.ps1', 'NOTES']
    .map(name => ['powershell', `Write-Output ${PUSH} | Add-Content ${name}; git commit -m x`, '', 'b']),
  ['powershell', `Write-Output ${PUSH}; Set-Content nano x; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH}; Set-Content -Value x -Path nano; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH}; Set-Content -Value x nano; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH}; Set-Content x -Path nano; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File -FilePath:nano -Encoding utf8; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH} > nano; git commit -m x`, '', 'b'],
  // The reader knows no list of files, so one ties whatever is in it.
  ['powershell', `Write-Output ${PUSH} | Add-Content a.md,b.txt; git commit -m x`, 'b', 'b'],
  // Plain notes and reports still tie nothing, however they are named or saved.
  ['posix', `tee /dev/null notes.md <<'EOF'\n${PUSH}\nEOF\ngit commit -m x`, '', ''],
  ...['notes.md', 'REPORT.MD', 'a.b.txt', 'docs/pre-commit.md', 'docs/nano.txt', 'out/run.log', 'rows.csv', 'change.diff', 'fix.patch', '"my notes.md"', '~/notes.md', '/dev/stderr', '{disk}notes.md']
    .map(name => ['posix', saved(name.replace('{disk}', process.platform === 'win32' ? 'C:/x/' : '/x/'), 'git commit -m x'), '', '']),
  ['posix', `tee -a notes.md b.txt <<'EOF'\n${PUSH}\nEOF\ngit commit -m x`, '', ''],
  ['posix', saved('notes.md', 'cd bin; git commit -m x'), '', ''],
  ['posix', saved('notes.md', 'cd ssh; git commit -m x'), 'b', ''],
  ...['notes.md', '-Path notes.md', '-Path:notes.md', '-Encoding utf8 notes.md', '-Force -Path notes.md', "'my notes.md'", 'docs\\notes.md', '-NoNewline -Path notes.md -Encoding utf8']
    .map(name => ['powershell', `Write-Output ${PUSH} | Add-Content ${name}; git commit -m x`, '', '']),
  ['powershell', `Write-Output ${PUSH}; Set-Content notes.md x; git commit -m x`, '', ''],
  ['powershell', `Write-Output ${PUSH}; Set-Content -Path notes.md -Value x; git commit -m x`, '', ''],
  ['powershell', `Write-Output ${PUSH}; Set-Content -Value x notes.md; git commit -m x`, '', ''],
  // A short option that takes no value leaves the word behind it as the file, and an option not listed hides no plain word. Each has its twin.
  ...['-v nano', '-ve nano', '-Verb nano', '-vb nano', '-d nano', '-a nano', '-en utf8 nano', '-w 80 nano']
    .map(name => ['powershell', `Write-Output ${PUSH} | Out-File ${name}; git commit -m x`, name.startsWith('-v') && !/^-Verb/.test(name) ? '' : 'b', 'b']),
  ...['-v notes.md', '-ve notes.md', '-Verbose notes.md', '-a notes.md'].map(name => ['powershell', `Write-Output ${PUSH} | Out-File ${name}; git commit -m x`, '', '']),
  ['powershell', `Write-Output ${PUSH}; Set-Content nano -v x; git commit -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH}; Set-Content notes.md -v x; git commit -m x`, '', ''],
  ['powershell', `Write-Output ${PUSH}; Set-Content -v x nano; git commit -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} | Set-Content -ve nano; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH} | Set-Content -s a.md nano; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File -v; git commit -m x`, '', 'b'],
  // cmake runs commands from its own text file, whatever folder it stands in; a note with the word in its name is a note.
  ...['CMakeLists.txt', 'sub/CMakeLists.txt', 'cmakelists.TXT'].map(name => ['posix', saved(name, 'git commit -m x'), '', 'b']),
  ['powershell', `Write-Output ${PUSH} > CMakeLists.txt; git commit -m x`, '', 'b'],
  ['powershell', `Write-Output ${PUSH} | Out-File -v CMakeLists.txt; git commit -m x`, '', 'b'],
  ...['CMakeLists.md', 'my-CMakeLists.txt', 'CMakeLists-notes.txt'].map(name => ['posix', saved(name, 'git commit -m x'), '', '']),
];

// The other rows stand on one disk, where a path that lost its disk still leads to the right folder.
test('a folder on another disk is followed inside a longer word, and a network path is refused', () => {
  const { PlainReads } = require('../scripts/toolkit-plain-reads.cjs');
  const windows = WINDOWS;
  const disk = windows ? 'Q:' : '/q';
  const start = windows ? 'C:\\work' : '/work';
  const plain = new PlainReads({ home: path.resolve(`${disk}/a/home/.ai-agent-toolkit`), realOf: folder => path.resolve(folder) });
  const away = command => plain.keepsAway(command, start, 'posix', [start]);
  const leads = [`tool ${disk}/a/home`, `tool --folder=${disk}/a/home`, `tool -v ${disk}/a/home:/x`, `D=${disk}/a/home node x.cjs`, `tar -C${disk}/a/home`, `tar -xC${disk}/a/home`, `node -e "rm('${disk}/a/home')"`, `tool x,${disk}/a/home`, `tool -v x:${disk}/a/home`,
    'tool /q/a/home', 'tool --folder=/q/a/home', `rm -rf ${disk}/a/home/*`, 'tool //localhost/Q$/a/home', 'tool //?/Q:/a/home',
    // A backslash parts folders on Windows only.
    ...(windows ? ["tool 'Q:\\a\\home'", "tool --folder='\\\\localhost\\Q$\\a\\home'"] : [])];
  assert.deepEqual(leads.filter(away), []);
  const elsewhere = [`tool ${disk}/a/other`, `tool --folder=${disk}/a/other`, `tool -v ${disk}/a/other:/x`, `tar -xC${disk}/a/other`, 'curl https://example.com/a', 'tool a:b'];
  assert.deepEqual(elsewhere.filter(command => !away(command)), []);
});

test('a wildcard with many stars counts as matching every name, so a long file name cannot hold the check up', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-reads-stars-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(fs.realpathSync(root), 'source', 'ai-agent-toolkit');
  fs.mkdirSync(checkout, { recursive: true });
  fs.writeFileSync(path.join(checkout, 'a'.repeat(100)), '');
  const { PlainReads } = require('../scripts/toolkit-plain-reads.cjs');
  const reads = new PlainReads({ home: fs.realpathSync(root), realOf: file => file });
  const only = command => reads.onlyCheckout(command, checkout, 'posix', () => [checkout]);
  assert.equal(only('ls a*a*a*b'), true);
  assert.equal(only(`ls ${'a*'.repeat(30)}b`), true);
  fs.symlinkSync(root, path.join(checkout, 'link'), 'junction');
  assert.equal(only('ls a*a*a*b'), true);
  assert.equal(only(`ls ${'a*'.repeat(30)}b`), false);
});

test('a push spelled out in text that a line only saves counts as no push, and one it may run still does', () => {
  const { outgoingTargets } = require('../scripts/toolkit-attribution-guard.cjs');
  const { readPushes } = require('../scripts/toolkit-push-reader.cjs');
  const wrong = [];
  for (const row of TIES) {
    const [shell, command, , , folder = 'work'] = row;
    const cwd = path.resolve(os.tmpdir(), folder);
    const pushed = outgoingTargets(command, cwd, shell).flatMap(target => (target.pullRequest ? target.sources.map(name => `pr:${name}`) : target.destinations));
    const found = readPushes(command, { folder: cwd, shell }).refusal ? 'refused' : [...new Set(pushed)].sort().join(' ');
    if (found !== row[3]) wrong.push(`${shell}: ${JSON.stringify(command)}: ${found || 'none'}, expected ${row[3] || 'none'}`);
  }
  assert.deepEqual(wrong, []);
});
