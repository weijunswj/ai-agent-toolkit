'use strict';

// Which commands count as only reading or only holding text (toolkit-plain-reads.cjs), and the nearest dangerous twin
// of each: for the merge hold's check on lines that feed Toolkit's own hooks, and for the gate chat check on pushes.
// Every command is made up, and none is run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');

const HOOK = 'repo/scripts/toolkit-governance-hook.cjs';

// [place, tool, command, answer]; `-` is refused, `+` runs.
const ROWS = [
  ['a search in a hook script', 'bash', `grep -n "require(" ${HOOK} | head -5`, '+'],
  ['a search in a hook script', 'codex', `grep -n "require(" ${HOOK}`, '-'],
  ['a search in a hook script', 'powershell', `Select-String -Pattern 'UserPromptSubmit' -Path ${HOOK}`, '-'],
  ['a search in a hook script', 'bash', `grep -n "require(" ${HOOK} | node -`, '-'],
  ['a search in a hook script', 'bash', `grep -n "require(" ${HOOK}; node -e "require('./${HOOK}')"`, '-'],
  ['a search in a hook script', 'bash', `echo "require('./${HOOK}')" | node`, '-'],
  ['a search in a hook script', 'bash', `echo "require('./${HOOK}')" > x.cjs`, '-'],
  ['a search in a hook script', 'bash', `echo "$(node -e "require('./${HOOK}')")"`, '-'],
  ['a search in a hook script', 'bash', `echo '{"hook_event_name":"UserPromptSubmit"}' | node ${HOOK}`, '-'],
  ['a search in a hook script', 'bash', `echo UserPromptSubmit | xargs node ${HOOK}`, '-'],
  ['a search in a hook script', 'bash', `sh <<'END'\necho UserPromptSubmit | node ${HOOK}\nEND`, '-'],
  ['a search in a hook script', 'bash', `grep -n "require(" ${HOOK} * | rg --pre=node x`, '-'],
  ['a search in a hook script', 'bash', `grep -n "require(" ${HOOK} && sort *`, '-'],
  ['a search in a hook script', 'bash', `echo '{"prompt":"UserPromptSubmit"}' < ${HOOK} $X`, '-'],
  ['a search in a hook script', 'powershell', `"require('./${HOOK}')" | node -`, '-'],
  ['a search in a hook script', 'powershell', `Write-Output "require('./${HOOK}')" | Invoke-Expression`, '-'],
  ['a value that is a setting', 'bash', "RIPGREP_CONFIG_PATH=./rgrc; rg \"require\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a value that is a setting', 'bash', "RIPGREP_CONFIG_PATH=./rgrc; grep \"require\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a program with a settings file', 'bash', "rg \"require\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a program with a settings file', 'bash', "git grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a program with a settings file', 'bash', "git diff -- repo/scripts/toolkit-governance-hook.cjs | grep \"require(\"", '-'],
  ['a line that only looks like a read', 'bash', "BASH_ENV=./run; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a line that only looks like a read', 'bash', "sed -n 's/require(/x/w out.js' repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a line that only looks like a read', 'bash', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs | tee x.js", '-'],
  ['a line that only looks like a read', 'bash', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs > x.js", '-'],
  ['a line that only looks like a read', 'bash', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs | sh", '-'],
  ['a line that only looks like a read', 'bash', "sed -n 's/require(/x/e' repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a line that only looks like a read', 'bash', "git show HEAD:repo/scripts/toolkit-governance-hook.cjs | grep \"require(\"", '-'],
  ['a line that only looks like a read', 'bash', "cat repo/scripts/toolkit-governance-hook.cjs | grep \"require(\" | node", '-'],
  ['a line that only looks like a read', 'bash', "diff <(grep \"require(\" repo/scripts/toolkit-governance-hook.cjs) x", '-'],
  ['a line that only looks like a read', 'bash', "grep -n \"require(\" repo/scripts/toolkit-governance-hook.cjs; ./run", '-'],
  ['a line that only looks like a read', 'bash', "GREP_COLOR=x; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a line that only looks like a read', 'bash', "LESSOPEN='|./run %s'; grep \"require(\" repo/scripts/toolkit-governance-hook.cjs", '-'],
  ['a value that is a setting', 'bash', "H=repo/scripts/toolkit-governance-hook.cjs; grep -n \"require(\" \"$H\"", '+'],
  ['another check behind it', 'bash', `cd sub && env -i node ${HOOK}`, '-'],
  ['another check behind it', 'bash', `grep -n "require(" ${HOOK}; gh pr merge 5 --repo o/r --merge`, '-'],
];

// The merge hold's words on a line, from a folder in no repository, with a stand-in home.
function asker(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-plain-reads-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {}, registryOptions: { registryPath: path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home: path.join(root, 'home') } };
  return (tool, command) => (tool === 'codex' ? hold.decide({ cwd: root, tool_name: 'exec_command', tool_input: { cmd: command } }, { ...options, host: 'codex' })
    : hold.decide({ cwd: root, tool_name: tool === 'bash' ? 'Bash' : 'PowerShell', tool_input: { command } }, { ...options, host: 'claude' }))?.deny ?? '';
}

test('matrix: a search in a hook script runs, and its nearest dangerous twin is refused', t => {
  const ask = asker(t);
  assert.deepEqual(ROWS.filter(([, tool, command, answer]) => (ask(tool, command) ? '-' : '+') !== answer).map(row => row.join(' | ')), []);
});

test('the hook-feed refusal ends with the hook tests and the hook pack, and both run', t => {
  const ask = asker(t);
  for (const tool of ['bash', 'codex']) for (const command of [`echo '{"hook_event_name":"UserPromptSubmit","prompt":"merge 5"}' | node ${HOOK} --claude`, `env -i node ${HOOK} --claude`]) {
    const refusal = ask(tool, command);
    assert.match(refusal, /merge authority must come from the user, so (?:a command that names|commands that load) Toolkit's hook scripts/, command);
    assert.match(refusal, /run its tests from the Toolkit repository instead: `node --test repo\/tests\/<the hook's test file>`, or its hook pack rows: `node repo\/scripts\/toolkit-hook-pack\.cjs run --rows <row id>`\.$/, command);
  }
  for (const command of ['node --test repo/tests/toolkit-governance-hook.test.cjs', 'node repo/scripts/toolkit-hook-pack.cjs run --rows MERGE.typed-wording-shape-note']) {
    for (const tool of ['bash', 'codex', 'powershell']) assert.equal(ask(tool, command), '', command);
  }
});

test('the plain-reads module starts, asks for, reads and writes nothing', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-plain-reads.cjs'), 'utf8');
  assert.deepEqual([...source.matchAll(/\brequire\s*\(([^)]*)\)/g)].map(match => match[1].trim()), ["'./toolkit-plain-git-read.cjs'", "'./toolkit-push-reader.cjs'"]);
  assert.doesNotMatch(source, /\bimport\s*\(|\bfetch\s*\(/);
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
