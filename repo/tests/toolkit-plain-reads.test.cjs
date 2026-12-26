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

const hold = require('../scripts/toolkit-merge-hold.cjs');

const slashed = folder => folder.replaceAll('\\', '/');
const HOOK = 'repo/scripts/toolkit-governance-hook.cjs';

// A temporary computer: a managed checkout with a link out of it, a key and a file named like an option, and
// a working folder outside Toolkit's.
function computer(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-plain-reads-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  // `~` is this home too.
  for (const name of ['HOME', 'USERPROFILE']) {
    const before = process.env[name];
    process.env[name] = home;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const toolkit = path.join(home, '.ai-agent-toolkit');
  const checkout = path.join(toolkit, 'source', 'ai-agent-toolkit');
  const work = path.join(root, 'work');
  for (const folder of [path.join(toolkit, 'user-state'), path.join(toolkit, 'env'), path.join(checkout, 'repo'), path.join(checkout, 'keys'), path.join(checkout, 'odd'), path.join(checkout, 'links'), path.join(checkout, 'lines'), path.join(checkout, '.git'), path.join(work, 'clean'), path.join(work, 'sub')]) fs.mkdirSync(folder, { recursive: true });
  for (const file of ['README.md', 'package.json', '.env', 'repo/a.cjs', 'keys/a.md', 'keys/a.key', 'odd/-a.md', 'links/a.md']) fs.writeFileSync(path.join(checkout, file), 'x\n');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(checkout, 'links', 'out.md'), 'junction');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(checkout, 'lines', 'a\u2028b.txt'), 'junction');
  fs.symlinkSync(home, path.join(work, 'uplink'), 'junction');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(work, 'sub', 'inlink'), 'junction');
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {},
    registryOptions: { registryPath: path.join(toolkit, 'user-state', 'repository-governance.v1.json'), testOnly: true, home } };
  const ask = (input, host) => hold.decide(input, { ...options, host })?.deny || '';
  const names = { '{checkout}': slashed(checkout), '{toolkit}': slashed(toolkit), '{work}': slashed(work), '{home}': slashed(home) };
  const filled = text => text.replace(/\{\w+\}/g, name => names[name] ?? name);
  const tools = {
    bash: (cwd, command) => ask({ cwd, tool_name: 'Bash', tool_input: { command } }, 'claude'),
    powershell: (cwd, command) => ask({ cwd, tool_name: 'PowerShell', tool_input: { command } }, 'claude'),
    codex: (cwd, command) => ask({ cwd: os.tmpdir(), tool_name: 'exec_command', tool_input: { cmd: command, workdir: cwd } }, 'codex'),
  };
  const starts = { checkout, work, home };
  return { run: ([, tool, from, command]) => tools[tool](starts[from], filled(command)) };
}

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
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$X\"", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$HOME\"/.ai*", '-', '-'],
  ['a word that leads back', 'bash', 'work', "S=\"{work}\"; cd \"$S/sub\" && rm -rf \"$(cat list.txt)\"", '-', '-'],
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
  ['a value not known before a wildcard', 'bash', 'work', "S=\"{work}\"; cd \"$S/clean\" && N=1; head -\"$N\" *.md", '-', '-'],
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

test('matrix: what only reads or holds text runs, and its nearest dangerous twin is refused', (t) => {
  const c = computer(t);
  const wrong = ROWS.filter(row => (c.run(row) ? '-' : '+') !== row[5]).map(row => `${row.slice(0, 4).join(' | ')}: expected ${row[5]}`);
  assert.deepEqual(wrong, []);
  // Each place lets something through or belongs to one that does, and no row turned stricter.
  assert.deepEqual(ROWS.filter(row => row[4] === '+' && row[5] === '-'), []);
});

// Each folder and file costs a look at the disk, so past a limit nothing more is looked up.
test('a line of more moves or files than Toolkit reads is refused', (t) => {
  const c = computer(t);
  const moves = `S="{work}"; ${Array.from({ length: 5000 }, (_, at) => `cd "$S/a${at}"`).join('; ')}; ls *`;
  assert.notEqual(c.run(['', 'bash', 'work', moves]), '');
  assert.notEqual(c.run(['', 'bash', 'checkout', `cat ${Array.from({ length: 5000 }, (_, at) => `a${at}*.md`).join(' ')}`]), '');
});

test('the plain-reads module starts, asks for and writes nothing', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-plain-reads.cjs'), 'utf8');
  assert.deepEqual([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()), ["'node:fs'", "'node:path'", "'./toolkit-checkout-exit.cjs'", "'./toolkit-plain-git-read.cjs'", "'./toolkit-push-reader.cjs'", "'./toolkit-shell-call.cjs'"]);
  assert.deepEqual([...source.matchAll(/\bfs\.(\w+)/g)].map(match => match[1]), ['readdirSync', 'readdirSync']);
  assert.doesNotMatch(source, /\bimport\s*\(|child_process|\bfetch\s*\(|node:https?\b|node:net\b/);
});

module.exports = { ROWS, computer };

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
