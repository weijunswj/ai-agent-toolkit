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
  const toolkit = path.join(home, '.ai-agent-toolkit');
  const checkout = path.join(toolkit, 'source', 'ai-agent-toolkit');
  const work = path.join(root, 'work');
  for (const folder of [path.join(toolkit, 'user-state'), path.join(toolkit, 'env'), path.join(checkout, 'repo'), path.join(checkout, 'keys'), path.join(checkout, 'odd'), path.join(checkout, 'links'), path.join(checkout, '.git'), path.join(work, 'sub')]) fs.mkdirSync(folder, { recursive: true });
  for (const file of ['README.md', 'package.json', '.env', 'repo/a.cjs', 'keys/a.md', 'keys/a.key', 'odd/-a.md', 'links/a.md']) fs.writeFileSync(path.join(checkout, file), 'x\n');
  fs.symlinkSync(path.join(toolkit, 'env'), path.join(checkout, 'links', 'out.md'), 'junction');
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

// [place, tool, folder it starts in, command, answer before the change, answer now]; `-` is refused, `+` runs.
const ROWS = [
  // ---- Reading the managed checkout (PlainReads.onlyCheckout)
  ['a wildcard in the checkout', 'bash', 'checkout', 'ls *.md', '-', '+'],
  ['a wildcard in the checkout', 'codex', 'checkout', 'ls *.md', '-', '+'],
  ['a wildcard in the checkout', 'powershell', 'checkout', 'Get-Content *.md | Select-Object -First 5', '-', '+'],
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
  ['a name filter', 'codex', 'checkout', 'grep -rn "row" --include=*.cjs . | head -5', '-', '+'],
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
  // A cmdlet's options, and the word after one that takes a value.
  ['a cmdlet', 'powershell', 'checkout', "Select-String -Pattern 'row' -Path repo/*.cjs", '-', '+'],
  ['a cmdlet', 'powershell', 'checkout', 'Get-ChildItem -Recurse *.md', '-', '-'],
  ['a cmdlet', 'powershell', 'checkout', "Select-String -Pattern 'row' -Path ../../env/*.cjs", '-', '-'],
  ['a cmdlet', 'powershell', 'checkout', 'Get-Content *.md -OutVariable x', '-', '-'],
  ['a cmdlet', 'powershell', 'checkout', 'Get-Content -Tail $n *.md', '-', '-'],
  // A value set in the line, and text that a command gives.
  ['a value set in the line', 'bash', 'checkout', 'N=5; echo "rows: $N"', '-', '+'],
  ['a value set in the line', 'bash', 'checkout', 'echo "rows: $N"', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'F=../../env/x; cat "$F"', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'N=$(rm *.md); ls', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'PATH=.; cat *.md', '-', '-'],
  ['a value set in the line', 'bash', 'checkout', 'A=user; B=-state; ls "../../$A$B"', '-', '-'],
  // From outside, a move into the checkout and a read there.
  ['a move into the checkout', 'bash', 'work', 'cd "{checkout}" && grep -n version *.json', '-', '+'],
  ['a move into the checkout', 'codex', 'work', 'cd "{checkout}" && grep -n version *.json', '-', '+'],
  ['a move into the checkout', 'powershell', 'work', 'Set-Location "{checkout}"; Get-Content *.md', '-', '+'],
  ['a move into the checkout', 'bash', 'work', 'S="{checkout}"; cd "$S/repo" && git log --oneline -5', '-', '+'],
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
  ['a folder spelled out', 'powershell', 'work', "$s = '{work}'; Set-Location \"$s/sub\"; Get-ChildItem *.md", '-', '+'],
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
  ['a search in a hook script', 'codex', 'work', `grep -n "require(" ${HOOK}`, '-', '+'],
  ['a search in a hook script', 'powershell', 'work', `Select-String -Pattern 'UserPromptSubmit' -Path ${HOOK}`, '-', '+'],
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
  assert.deepEqual([...source.matchAll(/\bfs\.(\w+)/g)].map(match => match[1]), ['readdirSync']);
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
  // A shell is given the text, or the line runs the file.
  ['posix', `bash <<'EOF'\n${PUSH}\nEOF`, 'refused', 'refused'],
  ['posix', saved('p.sh', 'bash p.sh'), 'refused', 'refused'],
  ['posix', saved('p.sh', '. ./p.sh'), 'refused', 'refused'],
  ['posix', saved('p.sh', 'cat p.sh | sh'), 'refused', 'refused'],
  ['posix', saved('sample.txt', `bash <<'B'\n${PUSH}\nB`), 'refused', 'refused'],
  ['posix', `cat > sample.txt <<'EOF'\n${PUSH}\n`, 'refused', 'refused'],
  ['posix', saved('p.cjs', 'node p.cjs'), 'b', 'b'],
  ['posix', saved('p.sh', 'npm test'), 'b', 'b'],
  ['posix', saved('p.sh', 'sort --compress-program=./p.sh x'), 'b', 'b'],
  ['posix', saved('p.sh', 'rg --pre ./p.sh x .'), 'b', 'b'],
  ['posix', saved('p.sh', "sed -n '1e sh p.sh' x"), 'b', 'b'],
  ['posix', saved('p.sh', 'awk -f p.sh x'), 'b', 'b'],
  // git may run the file.
  ['posix', saved('.git/hooks/pre-commit', 'git commit -m x'), 'b', 'b'],
  ['posix', saved('.g"i"t/ho"o"ks/pre-commit', 'git commit -m x'), 'b', 'b'],
  ['posix', saved('.husky/pre-push', 'git push origin c'), 'b c', 'b c'],
  ['posix', saved('.gitconfig', 'git status'), 'b', 'b'],
  ['posix', saved('pre-commit', 'git commit -m x'), 'b', 'b', '.git/hooks'],
  ['posix', saved('p.sh', 'git push --receive-pack=./p.sh ../x c'), 'b c', 'b c'],
  ['posix', saved('p.sh', 'GIT_PAGER=./p.sh git log'), 'b', 'b'],
  ['posix', saved('p.sh', 'git rebase -x ./p.sh main'), 'refused', 'refused'],
  ['posix', saved('p.sh', 'gh issue list'), 'b', 'b'],
  // A real push of the same branch, behind the text or in front of it.
  ['posix', saved('sample.txt', 'git push origin x:b'), 'b', 'b'],
  ['posix', `git push origin x:b\n${saved('sample.txt')}`, 'b', 'b'],
  ['posix', saved('sample.txt', 'gh pr create --head b --title x --body y'), 'b pr:b', 'pr:b'],
  ['powershell', `Write-Output ${PUSH} > p.ps1; .\\p.ps1`, 'refused', 'refused'],
  ['powershell', `Write-Output ${PUSH} | pwsh -`, 'refused', 'refused'],
  ['powershell', `Write-Output ${PUSH} > p.cjs; node p.cjs`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > .git\\hooks\\pre-commit; git commit -m x`, 'b', 'b'],
  ['powershell', `Write-Output ${PUSH} > sample.txt; git push origin x:b`, 'b', 'b'],
  // Not known which shell runs it: both have to find only text.
  [null, `echo ${PUSH} > sample.txt; node sample.txt`, 'b', 'b'],
];

test('a wildcard with many stars is not matched, so a long file name cannot hold the check up', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-reads-stars-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const checkout = path.join(fs.realpathSync(root), 'source', 'ai-agent-toolkit');
  fs.mkdirSync(checkout, { recursive: true });
  fs.writeFileSync(path.join(checkout, 'a'.repeat(100)), '');
  const { PlainReads } = require('../scripts/toolkit-plain-reads.cjs');
  const reads = new PlainReads({ home: fs.realpathSync(root), realOf: file => file });
  const only = command => reads.onlyCheckout(command, checkout, 'posix', () => [checkout]);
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
