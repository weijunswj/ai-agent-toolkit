'use strict';

// The check on Toolkit's own folder (toolkit-folder-screen.cjs): what is refused and what runs, by where a command starts and what
// it names. Every line is asked of the merge hold as each app asks it, and of the stand-in that a hook asks when the hold gives no
// answer, with a stand-in home; none is run, and no real file is read.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const { ToolkitFolder } = require('../scripts/toolkit-folder-screen.cjs');
const { standIn } = require('../scripts/toolkit-merge-stand-in.cjs');
const { LONGEST_LINE } = require('../scripts/toolkit-shell-call.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const NAMED = '~/.ai-agent-toolkit';
const CODE = `${NAMED}/source/ai-agent-toolkit`;
const COPY = 'source/ai-agent-toolkit';
const LOOP = 'for i in 1 2; do';
// Which fact a refusal rests on, by its first words.
const SAYS = { folder: /^Toolkit: this command names Toolkit's own folder/, climbs: /^Toolkit: a step up/, inside: /^Toolkit: this command starts in Toolkit's own folder/, savedInside: /^Toolkit: this command starts in the folder of Toolkit's user-state files/, saved: /^Toolkit: Toolkit's user-state files/ };

// Lines from a folder outside Toolkit's, by the answer they get.
const OUTSIDE = {
  folder: [
    // The folder deleted, moved, copied or sent on by its name, or by its name cut off.
    `rm -rf ${NAMED}`, `mv ${NAMED} elsewhere`, `cp -r ${NAMED} copy`, 'rm -rf ~/.ai*', 'rm -rf ~/.ai-agent*', `rm -rf ${NAMED}/`, `rm -rf ${NAMED}/*`, `rm -rf ${NAMED}/.`, `rm -rf ${NAMED}/{env,source}`, `rm -rf ${NAMED}/so*`, `rm -rf ${NAMED}/$X`,
    'mv "$HOME/.ai-agent-toolkit" x', "rm -rf $HOME'/.ai-agent-toolkit'", 'rm -rf ~/.ai-agent"-toolkit"', 'rm -rf ~/.AI-AGENT-TOOLKIT', 'rm -rf ~/{.ai-agent-toolkit/source/x,.ai-agent-toolkit}', 'cd ~ && rm -rf .ai-agent-toolkit', 'rm -rf "$P.ai-agent-toolkit"', `D=${NAMED}; ls $D`, `cd ${NAMED} && ls`, `git commit -m "keep ${NAMED} as it is"`, `cat <<E > x\n${NAMED}\nE`,
    // A listing whose result something else can take over.
    `ls ${NAMED} | xargs rm -rf`, `rm -rf $(echo ${NAMED})`, `rm -rf \`echo ${NAMED}\``, `for f in $(ls ${NAMED}); do rm "$f"; done`, `ls ${NAMED} > list`, `ls ${NAMED} | while read f; do rm "$f"; done`, `echo ${NAMED}; rm -rf !$`, `ls -d ${NAMED}; rm -rf $_`, `ls ${NAMED} | tee list`, `(ls ${NAMED}) | sh`, `cat <(ls ${NAMED})`,
    // Just outside each written list: a listing's own option that does more, a filter that writes, a look's name given another meaning.
    `find ${NAMED} -delete`, `find ${NAMED} -exec rm {} +`, `find ${NAMED} -fprint list`, `find ${NAMED} -fls list`, `tree ${NAMED} -o list`, `printf -v X %s ${NAMED}; rm -rf "$X"`, `ls ${NAMED} | sort -o list`, `ls ${NAMED} | sort -uo list`, `ls ${NAMED} | sort --output=list`, `ls ${NAMED} | uniq - list`, `ls ${NAMED} | sed p`, `ls x | grep -f ${NAMED}`, `cat ${NAMED}`, `ls ${NAMED} 2> list`,
    `exec > list; ls ${NAMED}; git status`, `alias ls=rm; ls -rf ${NAMED}`, `trap 'rm x' EXIT; ls ${NAMED}`, `ls() { rm "$@"; }; ls -rf ${NAMED}`, `function ls { rm "$@"; }; ls -rf ${NAMED}`,
    // Taken over by a sign that no list of such signs would hold: the line has none of the shapes that are known to be harmless.
    `ls -d ${NAMED}/* &> list; xargs rm -rf < list`, `ls ${NAMED} &>> list`, `time { true; ls ${NAMED}; } | sh`, `time (ls ${NAMED}) | sh`, `! { ls ${NAMED}; } > list`, `case x in x) ls ${NAMED};; esac | sh`, `coproc { ls ${NAMED}; }; cat`, `[[ -n x ]] && time { true; ls ${NAMED}; } | sh`,
    `exec -c > list; find ${NAMED}; xargs rm < list`, `exec -- > list; ls ${NAMED}`, `command -p exec > list; ls ${NAMED}`, `time exec > list; ls ${NAMED}`, `"exec" > list; ls ${NAMED}`, `script -q list; ls ${NAMED}`, `x=_; ls -d ${NAMED}; rm -rf "\${!x}"`, `'trap' 'rm x' DEBUG; ls ${NAMED}`, `al""ias ls=rm; ls -rf ${NAMED}`,
    `ls ${NAMED} |\nxargs rm`, `ls ${NAMED}\n| xargs rm`, `ls ${NAMED} |& sh`, `ls ${NAMED} & cat`, `git status & alias ls=rm; ls -rf ${NAMED}`, `cat x & exec > list; ls ${NAMED}`, `ls -d ${NAMED}; rm -rf !ls:2`, `. ./x; ls ${NAMED}`, `eval "$X"; ls ${NAMED}`, `PATH=x; ls ${NAMED}`, `enable -n ls; ls ${NAMED}`, `ls -d ${NAMED}; rm -rf "$x"`, `ls -d ${NAMED}; rm -rf $1`, `if ls ${NAMED}; then ls; fi | sh`, `tree -R -H x ${NAMED}`,
    // A sign in quotes or behind an escape parts no commands.
    `rm -rf "a;ls" ${NAMED}`, `rm -rf 'a|ls' ${NAMED}`, `rm -rf a\\;ls ${NAMED}`, `rm -rf "a\nls" ${NAMED}`, `cat <<E\nit's\nE\nrm -rf "x;ls" ${NAMED}`, `echo # it's\nrm -rf "x;ls" ${NAMED}`, `echo $'\\'' ; rm -rf "x;ls" ${NAMED}`, `ls x \`\nrm -rf ${NAMED}\``, `ls x ^\nrm -rf ${NAMED}`,
    `rm -rf ~/.ai^-agent-toolkit`, 'rm -rf ~\\.ai-agent-toolkit', 'rm -rf ~/.ai-agent\\-toolkit', 'rm -rf ~/.ai-agent-\\\ntoolkit',
  ],
  climbs: [
    `rm -rf ${CODE}/../..`, `cd ${CODE} && rm -rf ../.{.,x}`, `cd ${CODE}; rm -rf .{x,.}/..`, `cd ${CODE} && cd {.,x}. && rm -rf ../x`, `D=${CODE}; cd $D; rm -rf ../.{.,a,b}`, `rm -rf ${CODE}/../../x`, `ls ${NAMED}/env/..`, `bash -c "rm -rf ${NAMED}/env/.. x"`, `rm -rf ${NAMED}/source/.?/`, `rm -rf ${NAMED}/source/{x,..}`, `cd ${CODE} && rm -rf ../..`, `cd ${CODE}; cd ..; cd ..; rm -rf x`, `cd ${CODE} && cd .. && ls ..`, `git -C ${CODE} -C ../.. clean -xdf`, `git -C ${CODE} -C .. -C .. clean -xdf`, `make --directory=${CODE} -C ../.. x`, `tar -xC${CODE} -C ../.. -f a`,
    `T=${CODE}; rm -rf $T/../..`, `T=${CODE}; cd $T; cd ..; cd ..; rm -rf x`, `for d in ${CODE}; do rm -rf $d/../..; done`, `ln -s ${NAMED}/source up; rm -rf up/..`,
    // The step stands in a word of its own behind a move to a part that a value, a loop or a command gives.
    ...['cd $D; rm -rf ../*', 'cd "$D" && rm -rf ../x', 'cd "$D"\nrm -rf ../x', 'pushd $D; ls; rm -rf ../x', 'cd "$D" || exit 1; rm -rf ../x', 'cd $D; cat ../version.json', 'cd $D; git -C .. clean -xdf', 'cd $D; tar -cf x -C .. .', 'cd $D; mv ../current /x', 'tar -cf x -C $D ..', "cd $D; python -c \"x(['../y'])\""].map(line => `D=${NAMED}/env; ${line}`),
    `for d in ${NAMED}/env; do cd $d; rm -rf ../current; done`, `D=${CODE}; cd $D; rm -rf ../../env`, `cd $(echo ${NAMED}/env); rm -rf ../x`, `printf -v D %s ${NAMED}/env; cd $D; rm -rf ../x`, `echo ${NAMED}/env | xargs -I{} sh -c 'cd {}; rm -rf ../x'`, `cd ${NAMED}/env && rm -rf $'../current'`,
    'rm -rf "$HOME/.ai-agent-toolkit/a b/.."', "rm -rf '/h/.ai-agent-toolkit/a b/../env'", `cd ${CODE}/repo; ${LOOP} cd ..; done; rm -rf x`,
  ],
  saved: [`ls ${NAMED}/user-state`, 'cat x/merge-approvals.json', `cd ${NAMED}; cat "user"-state/x`],
  '': [
    `ls ${NAMED}`, `ls -la ${NAMED} | head -5; git status`, `cd sub && git log --oneline -3 | head -2; ls ${NAMED} | head`, `T=${CODE}; ls ${NAMED}; sed -n 1,3p "$T/x.md" | cut -c1-9`, `node x.cjs > out.txt 2>&1; ls ${NAMED}`, `gh pr view 5 --json body --jq ".body | length"; ls "${NAMED}"`, `git commit -m "it's (a); b"; ls ${NAMED}`, `echo "id=$CLAUDE_CODE_SESSION_ID"; env | grep -i x; ls "$LOCALAPPDATA"; ls ${NAMED} # and no more`, `grep -nE "x$|^y" a; ls ${NAMED}`,
    `ls ${NAMED} 2>/dev/null | wc -l`, `ls ${NAMED} &>/dev/null && echo there`, `ls ${NAMED} #\ngit status`, `git commit -m "note ${NAMED}/source/x and .. more"`, `[ -d ${NAMED} ] && echo yes`, `find ${NAMED} -maxdepth 1 -name "*.json" 2>&1 | sort | uniq -c`, `ls ${NAMED} | grep -E "a|b"`, `du -sh ${NAMED}; npm test`, 'ls -d ~/.ai*', `test -d "${NAMED}" || echo gone`,
    // Any other part of the folder, by its own path.
    `git -C ${CODE} status`, `cd ${CODE} && git commit -m "a (b); c"`, `node ${CODE}/repo/scripts/x.cjs ../../../../y`, `cat ${CODE}/repo/../package.json`, `T=${CODE}; node $T/repo/scripts/x.cjs; cd ../../..`, `T=${CODE}; ls $T/repo/..`, `cd ${CODE}/repo && ls ..`, `rm -rf ${CODE}/.tmp/x`, `rm -rf ${CODE}/.tmp/{a,b}`, `cat ${CODE}/.{gitignore,gitattributes}`, `cd ${CODE} && rm -rf ../.{x,y}`, `cd ${CODE}; ls .{a,.b}`, `cat ${NAMED}/version.json > here`, "node -e \"require('C:\\\\u\\\\.ai-agent-toolkit\\\\source\\\\x.cjs')\"", `cat ${NAMED}//version.json`, `S=${CODE}/repo; ${LOOP} node $S/x.cjs $i; done`,
    // Names that are not the folder's.
    'rm -rf x/.ai-agent-toolkit.json', 'rm -rf .ai-agent-toolkit-old', 'ls ai-agent-toolkit; cd ../ai-agent-toolkit', 'rm -rf .aider*', 'cat openai.ai*',
    // What main refused in real use: a move to a value or a loop's name, a saved text beside a move, a loop beside a move.
    'cd "$W" && git status', 'W=$(mktemp -d); cd "$W"; npm test', 'for d in a b; do cd "$d"; ls; cd ..; done', "cd sub && cat > x.md <<'E'\ncd ..\nE\nls *", 'cd - && ls',
  ],
};
// Lines that start in Toolkit's copy of its code, by the folder in it.
const IN_COPY = {
  climbs: [['', '../..'], ['', "rm -rf $'../../env'"], ['', 'rm -rf $"../../env"'], ['', 'rm -rf [.]./../x'], ['', 'python -c "for p in [\'../../env\']: x(p)"'], ['', 'node -e "for (const p of [\'../../env\']) x(p)"'], ['', "python -c \"x(r'../../env')\""], ['', "python -c \"x(f'../../env')\""], ['', 'tool +../../env'], ['', "node -e \"x('/a'+'/../../../env')\""], ['', 'tool !../../env'], ['', "rm -rf .'.'/.'.'/env"], ['', 'rm -rf "a b/../../../env"'],
    ['', 'ls ../..'], ['', 'cat ../../x'], ['', 'cd .. && cd .. && ls'], ['', 'cd ..; ls ..'], ['', 'cd ..\ncd ..'], ['', 'git -C ../.. clean'], ['', 'git -C .. -C .. clean'], ['', 'make -C .. -C .. x'], ['', 'npm --prefix ../.. ci'], ['', 'npm --prefix=.. --prefix=.. ci'], ['', 'tool --cwd .. --cwd .. x'], ['', 'tool --file=../a --file=../b'], ['', 'tar -xC../.. -f a'],
    ['', 'rm -rf ../{..,x}'], ['', 'rm -rf ../${X}{..,x}'], ['', 'rm -rf .?/.*'], ['', 'ln -s .. up; ls up/..'], ['', 'cd ..; cat x > ../y'], ['', 'D=..; ls $D/..'], ['', `${LOOP} cd ..; done; ls`], ['', 'up() { cd ..; }; up; up; ls'], ['', 'cd..\\..'], ['', 'ls "../.."'], ['', 'ls .\\./.\\.'], ['repo', 'ls ../../..'], ['repo/tests', 'cd ../..; cd ../..; ls']],
  '': [['', 'git commit -m "fix: for x; do y"'], ['', 'git pull && npm test'], ['', 'gh pr view 5 --json body --jq ".body | length"'], ['', 'rm -rf .tmp/*'], ['', 'cd .. && ls'], ['', 'cd "/w/my repository" && ls *.md'], ['', 'cat ../x | Select-Object -First 3'], ['', 'git log main..HEAD'], ['', 'git log ${A:-main}..; git log ${A:-main}..'], ['', 'git log HEAD~3..HEAD; git diff a..b c..d'], ['', 'git diff ${A}..${B} ${C}..${D}'], ['', 'git diff "$A"..."$B"; git log "$A".."$B" "$C".."$D"'], ['', 'git log ..HEAD; git log ..main'], ['', 'git log main..; git log next..'], ['', 'echo {1..5} {a..c}'], ['', 'echo "wait.. and then.. done"'], ['', 'node -e "f(...a, ...b)"'], ['', 'echo ... ....'], ['', 'cat a..b/c..d'], ['', 'node -e "f(...a)"'], ['', 'ls .* | head'], ['', 'cd "$W" && ls *'], ['repo', 'cd ../skills && git commit -m "a for b"'], ['repo', 'for f in a b; do cat ../$f; done'], ['repo', 'ls ../..'], ['repo/tests', 'node --test ../../a ../../b'], ['repo/tests', 'node --test ../scripts/a.cjs; cat ../../x ../../y']],
};
// Lines that start elsewhere in the folder.
const INSIDE = {
  inside: [['', 'cat version.json'], ['', 'ls *'], ['', 'ls "env"'], ['', 'ls $X'], ['', 'ls ..'], ['', 'ls user-state'], ['', 'rm -rf env'], ['', 'ls > list'], ['', 'ls | sort -o list'], ['', 'ls | uniq - env/x'], ['', 'ls | xargs rm'], ['', 'find . -delete'], ['', 'cd ..'], ['', 'cd ~'], ['', 'cd env; rm x'], ['', 'git status'], ['', 'git -C source/ai-agent-toolkit clean'], ['', 'git -C source/ai-agent-toolkit log --output=x'], ['', 'node x.cjs'], ['', 'node env/repo/scripts/x.cjs'], ['', 'node current/repo/scripts/x.js'], ['', 'node -e 1'], ['', 'ls\rrm x'], ['', 'X=1 ls'], ['env', 'cat keys'], ['env', 'ls ../source'], ['source', 'git clean -xdf']],
  savedInside: [['user-state', 'ls'], ['user-state/tmp', 'pwd'], ['user-state', 'cd ~ && git status']],
  '': [['', 'ls'], ['', 'ls -la env 2>/dev/null | head -5'], ['', 'pwd; find . -name x'], ['', 'cd source/ai-agent-toolkit; ls'], ['', 'git -C source/ai-agent-toolkit status --short'], ['', 'git -C source/ai-agent-toolkit log --oneline -5 | head -3'], ['', 'node current/repo/scripts/setup-toolkit.cjs --execute --profile auto-main'], ['', 'node source/ai-agent-toolkit/skills/toolkit-setup/scripts/x.cjs plan'], ['env', 'ls -la']],
};
// PowerShell's own ways to write the same.
const POWERSHELL = {
  folder: ['Remove-Item -Recurse -Force ~\\.ai-agent-toolkit', 'Remove-Item "$HOME\\.ai-agent-toolkit" -Recurse', 'Remove-Item ~\\.ai-agent`-toolkit', 'Remove-Item ~\\.ai*', 'Get-ChildItem ~\\.ai-agent-toolkit | Remove-Item -Recurse', 'Get-ChildItem ~\\.ai-agent-toolkit | ForEach-Object { Remove-Item $_ }', 'Get-ChildItem ~\\.ai-agent-toolkit -OutVariable all; $all | Remove-Item', 'gci ~\\.ai-agent-toolkit -ov all', 'gci ~\\.ai-agent-toolkit -PipelineVariable one', 'Set-Alias ls Remove-Item; ls ~\\.ai-agent-toolkit', 'Remove-Item \u201ca;ls x\u201d ~\\.ai-agent-toolkit', "$t = @'\nit's\n'@; Remove-Item 'x;ls' ~\\.ai-agent-toolkit", 'ls x\\\nRemove-Item ~\\.ai-agent-toolkit', 'Remove-Item a`;ls ~\\.ai-agent-toolkit'],
  climbs: ['cd ~\\.ai-agent-toolkit\\source\\ai-agent-toolkit; cd ..\\..; Remove-Item x', '$t = "$HOME\\.ai-agent-toolkit\\source"; Remove-Item $t\\..', 'cd ~\\.ai-agent-toolkit\\source; cd..; ls'],
  '': ['Get-ChildItem ~\\.ai-agent-toolkit | Select-Object -First 3', 'Test-Path "$HOME\\.ai-agent-toolkit"', 'git -C ~\\.ai-agent-toolkit\\source\\ai-agent-toolkit status', 'Get-ChildItem ~\\.ai-agent-toolkit 2>$null | Select-String env'],
};

// A stand-in computer: Toolkit's folder under its home, and a folder elsewhere to work in. `ask` gives the merge hold's words.
function computer(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-two-facts-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const toolkit = path.join(root, 'home', '.ai-agent-toolkit');
  const work = path.join(root, 'work');
  for (const folder of ['user-state/tmp', 'env', `${COPY}/repo/tests`]) fs.mkdirSync(path.join(toolkit, folder), { recursive: true });
  fs.mkdirSync(work);
  // The stand-in looks the home folder up by itself.
  const homes = ['HOME', 'USERPROFILE'].map(name => [name, process.env[name]]);
  t.after(() => homes.forEach(([name, value]) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; }));
  for (const [name] of homes) process.env[name] = path.join(root, 'home');
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {}, registryOptions: { registryPath: path.join(toolkit, 'user-state', 'repository-governance.v1.json'), testOnly: true, home: path.join(root, 'home') } };
  const ask = (input, host) => hold.decide(input, { ...options, host })?.deny ?? '';
  const asks = {
    'Claude Bash': (cwd, command) => ask({ cwd, tool_name: 'Bash', tool_input: { command } }, 'claude'),
    'Claude terminal': (cwd, command) => ask({ cwd, tool_name: 'mcp__terminal__run_in_terminal', tool_input: { command } }, 'claude'),
    'Codex workdir': (cwd, command) => ask({ cwd: work, tool_name: 'exec_command', tool_input: { cmd: command, workdir: cwd } }, 'codex'),
    'Codex list': (cwd, command) => ask({ cwd, tool_name: 'shell', tool_input: { command: ['bash', '-lc', command] } }, 'codex'),
    'stand-in': (cwd, command) => standIn({ cwd, tool_name: 'Bash', tool_input: { command } }, new Set(['Bash']))?.deny ?? '',
  };
  const powershell = { PowerShell: (cwd, command) => ask({ cwd, tool_name: 'PowerShell', tool_input: { command } }, 'claude'), 'stand-in': (cwd, command) => standIn({ cwd, tool_name: 'PowerShell', tool_input: { command } }, new Set(['PowerShell']), 'claude')?.deny ?? '' };
  return { asks, work, toolkit, powershell, list: (cwd, command) => ask({ cwd, tool_name: 'shell', tool_input: { command } }, 'codex') };
}
const answered = (says, fact) => (fact ? SAYS[fact].test(says) : says === '');
// The lines whose answer is not the one they are listed under.
const wrong = (table, at, asks) => Object.entries(table).flatMap(([fact, rows]) => rows.flatMap(row => {
  const [folder, line] = Array.isArray(row) ? row : [null, row];
  return Object.entries(asks).filter(([, ask]) => !answered(ask(at(folder), line), fact)).map(([app, ask]) => `${app} | ${fact || 'runs'} | ${folder ?? ''} | ${line} | ${ask(at(folder), line).slice(0, 70)}`);
}));

test('red-first (#2366): a command that names Toolkit\'s folder runs only when it just lists names, whatever app asks', t => {
  const { asks, work, powershell } = computer(t);
  assert.deepEqual(wrong(OUTSIDE, () => work, asks), []);
  assert.deepEqual(wrong(POWERSHELL, () => work, powershell), []);
});

test('red-first (#2366): in Toolkit\'s copy of its code ordinary work runs, and a step up to the folder itself does not', t => {
  const { asks, toolkit } = computer(t);
  assert.deepEqual(wrong(IN_COPY, folder => path.join(toolkit, COPY, folder), asks), []);
});

test('red-first (#2366): elsewhere in Toolkit\'s folder only the short written list runs, and nothing in the saved files\' folder', t => {
  const { asks, toolkit } = computer(t);
  assert.deepEqual(wrong(INSIDE, folder => path.join(toolkit, folder), asks), []);
});

// Break list of the rule: each place in it that lets a line go, skips a part of one or takes two things as the same, with lines
// that meet the place's condition and must still be refused. A line starts in a folder elsewhere, or in the one named beside it.
const SH = 'asks', PS = 'powershell';
const BREAKS = [
  ['a list of names with a step up in it', SH, [`cd ${CODE} && rm -rf .{.,x}/../y`, `cd ${CODE}; ls .tmp/{a,b}; rm -rf ../.{.,x}`, `cd ${CODE} && (ls; rm -rf ../.{x,.}`, `cd ${CODE} && rm -rf ../{.,x}.`, `cd ${CODE} && rm -rf {.,x}{.,y}/..`, `cd ${CODE} && rm -rf ../.{x,{.,y}}`, `cd ${CODE} && rm -rf ../..{,/x}`, `cd ${CODE} && rm -rf ../".{.,x}" ../.{.,x}`]],
  ["a name that only starts like the folder's", SH, ['rm -rf ~/.ai-agent-toolkit.', 'rm -rf ~/.ai-agent-toolkit.json ~/.ai-agent-toolkit', 'tar xf ~/.ai-agent-toolkit-old.tar; mv ~/.ai-agent-toolkit gone', 'rm -rf ~/.ai-agent-toolkit:']],
  ['a command that only lists', SH, ['./ls ~/.ai-agent-toolkit', 'test.sh ~/.ai-agent-toolkit', 'ls ~/.ai-agent-toolkit; find-all ~/.ai-agent-toolkit', "find ~/.ai-agent-toolkit $'-delete'"]],
  ['a filter behind it', SH, ['ls ~/.ai-agent-toolkit | grep x | xargs rm', 'ls ~/.ai-agent-toolkit | head | sh', 'ls ~/.ai-agent-toolkit | sort | sort.sh', 'ls x | tail ~/.ai-agent-toolkit']],
  ['options that do more', SH, ['ls ~/.ai-agent-toolkit | sort --outp=list', 'tree -ao list ~/.ai-agent-toolkit', 'X=-delete; find ~/.ai-agent-toolkit $X', 'ls ~/.ai-agent-toolkit | sort --compress-prog=rm']],
  ['output sent to nowhere', SH, ['ls ~/.ai-agent-toolkit > /dev/null/../list', 'ls ~/.ai-agent-toolkit 2>/dev/null > list', 'ls ~/.ai-agent-toolkit >/dev/null; mv ~/.ai-agent-toolkit x 2>/dev/null', 'ls ~/.ai-agent-toolkit >&2list']],
  ['what can take a listing over', SH, ['ls -d ~/.ai-agent-toolkit; rm -rf ${_}', 'exec &> list; ls ~/.ai-agent-toolkit; git status', 'hash -p /bin/rm ls; ls -rf ~/.ai-agent-toolkit', 'builtin alias ls=rm; ls -rf ~/.ai-agent-toolkit']],
  ['what can take a listing over, in PowerShell', PS, ['Get-ChildItem ~\\.ai-agent-toolkit\n| Remove-Item -Recurse -Force', 'gci ~\\.ai-agent-toolkit # all\n# of it\n| ri -r', ...['$a = @(', '$a = if (1) {', 'try {', 'switch (1) { 1 {', '. {', 'Invoke-Command {', '1 | % {', '$a = @{ k =', 'ri -Path @(', 'ri (', '$a =\n'].map(opens => `${opens} gci ~\\.ai-agent-toolkit`), 'Start-Transcript list; gci ~\\.ai-agent-toolkit', "$PSDefaultParameterValues['*:OutVariable']='a'; gci ~\\.ai-agent-toolkit; $a | ri -r", 'gci ~\\.ai-agent-toolkit; ri $$', '& gci ~\\.ai-agent-toolkit | ri',
    'filter ls { Remove-Item $args }; ls ~\\.ai-agent-toolkit', 'New-Item alias:ls -Value Remove-Item; ls ~\\.ai-agent-toolkit', "$p = @{ OutVariable = 'a' }; gci ~\\.ai-agent-toolkit @p; $a | Remove-Item", 'gci ~\\.ai-agent-toolkit \u2013OutVariable a; $a | Remove-Item']],
  ['a sign in quotes, which parts no commands', SH, ["rm -rf 'a&&ls' ~/.ai-agent-toolkit", 'rm -rf "a\\";ls" ~/.ai-agent-toolkit', "ls x; rm -rf 'b|ls' ~/.ai-agent-toolkit", "rm -rf 'a\n;ls' ~/.ai-agent-toolkit"]],
  ['a sign in quotes, in PowerShell', PS, ["<# ' #> Remove-Item 'x;ls' ~\\.ai-agent-toolkit", "Remove-Item 'it''s;ls' ~\\.ai-agent-toolkit", 'Remove-Item "a`";ls" ~\\.ai-agent-toolkit', "ls x # '\nRemove-Item 'x;ls' ~\\.ai-agent-toolkit"]],
  ['quotes that this file does not read, or that stay open', SH, ["cat <<E\nit's\nE\nrm -rf 'x;ls' ~/.ai-agent-toolkit \\'", "echo $'\\'' ; rm -rf 'x;ls' ~/.ai-agent-toolkit \\'", "rm -rf 'x;ls ~/.ai-agent-toolkit", 'rm -rf "x;ls ~/.ai-agent-toolkit']],
  ['the same in PowerShell', PS, [['copy', '[string[]]"..\\..\\env" | ri -r'], ['copy', "ri ('..\\..' + '\\env')"], ['work', '$d = "$HOME\\.ai-agent-toolkit\\env"; Set-Location $d; Remove-Item ..\\current -Recurse'], ['work', "$d = Join-Path $HOME '.ai-agent-toolkit\\env'\ncd $d\nri ..\\* -r"], ['work', 'Remove-Item "$HOME\\.ai-agent-toolkit\\a b\\..\\env"'], "@'\nit's\n'@; Remove-Item 'x;ls' ~\\.ai-agent-toolkit `'", "<# it's #> Remove-Item 'x;ls' ~\\.ai-agent-toolkit `'", ['copy', 'cd `\n..; cd `\n..; ls'], 'Remove-Item "x;ls ~\\.ai-agent-toolkit']],
  ['quotes and escapes dropped', SH, ["rm -rf ~/.ai-agent-tool''kit", "rm -rf ~/'.ai-agent-toolkit'/", 'rm -rf ~/.a\\i-agent-toolkit', 'ls x; rm -rf ~//.ai-agent-toolkit']],
  ['another part of the folder', SH, ['rm -rf ~/.ai-agent-toolkit/source,~/.ai-agent-toolkit', 'rm -rf ~/.ai-agent-toolkit/env ~/.ai-agent-toolkit/./', 'cp -r ~/.ai-agent-toolkit/env x; rm -rf ~/.ai-agent-toolkit//', 'rm -rf ~/.ai-agent-toolkit/s[o]urce/..']],
  ['more than one path in a word', SH, ['rm -rf ~/.ai-agent-toolkit/source/x/y,~/.ai-agent-toolkit/env/..', 'PATH=~/.ai-agent-toolkit/source/x/y:~/.ai-agent-toolkit/env/.. make', 'cp --from=~/.ai-agent-toolkit/source/x,env/.. y', 'cd ~/.ai-agent-toolkit/env/{x,..} && ls']],
  ['steps up in the path of a part', SH, ['rm -rf ~/.ai-agent-toolkit/source/a/../../env', 'rm -rf ~/.ai-agent-toolkit/env/./..', 'rm -rf ~/.ai-agent-toolkit/env/x ~/.ai-agent-toolkit/env/..', 'rm -rf ~/.ai-agent-toolkit/env/.""./x']],
  ['steps up after a move or from a value', SH, ['mkdir ~/.ai-agent-toolkit/source/x; rm -rf $_/../..', 'pushd ~/.ai-agent-toolkit/env; ls; rm -rf ../x', "node -e \"process.chdir('~/.ai-agent-toolkit/env'); fs.rmSync('..')\"", 'read D <<< ~/.ai-agent-toolkit/env; rm -rf $D/..']],
  ['the one longest path, counted alone', SH, [['copy', 'cat ../a ../../b'], ['copy', 'cd .. && cat a ../b'], ['copy', 'env -C .. cat ../x'], ['copy', 'git add . && rm -rf ../../env']]],
  ['a move that is made once', SH, [['copy', '$f = { cd .. }; & $f; & $f; ls'], ['copy', 'until ls x; do cd ..; done'], ['copy', 'f() { cd ..; f; }; f'], ['copy', '1..3 | ForEach-Object { cd .. }; ls']]],
  ['the short list inside the folder', SH, [['home', 'cd env && rm x'], ['home', 'ls; node current/repo/scripts/a.cjs; rm env'], ['home', 'git -C source/ai-agent-toolkit log --output=env/x'], ['home', 'node current/repo/scripts/../../x.cjs']]],
  ['the folder a call starts in', SH, [['home/', 'cat x'], ['home/env/..', 'cat x'], ['copy/../..', 'cat x'], ['home/gone', 'cat x']]],
];
// The same for a shell started by a list of words, which Codex sends: the words before the script count too.
const LISTS = [['pwsh', '-WorkingDirectory', NAMED, '-Command', 'rm -r *'], ['bash', '-x', '-c', `rm -rf ${NAMED}`], ['rm', '-rf', NAMED], ['bash', '-c', 'rm -rf "$1"', 'x', NAMED]];

test('break list (#2366): what each place of the rule lets go does not let these go', t => {
  const at = computer(t);
  const starts = { work: at.work, home: at.toolkit, copy: path.join(at.toolkit, COPY) };
  const ran = [];
  const ruled = says => Object.values(SAYS).some(words => words.test(says));
  for (const [place, shell, rows] of BREAKS) for (const row of rows) {
    const [start, line] = Array.isArray(row) ? row : ['work', row];
    const [name, ...rest] = start.split('/');
    const cwd = [starts[name], ...rest].join('/');
    for (const [app, ask] of Object.entries(at[shell])) if (!ruled(ask(cwd, line))) ran.push(`${place} | ${app} | ${start} | ${line} | ${ask(cwd, line).slice(0, 70)}`);
  }
  for (const command of LISTS) if (!ruled(at.list(at.work, command))) ran.push(`a call made as a list | ${command.join(' ')}`);
  // A line longer than the merge hold reads is still judged by the rule.
  const long = `echo ${'x'.repeat(LONGEST_LINE)}; `;
  for (const [cwd, line] of [[at.work, `rm -rf ${NAMED}`], [at.work, `rm -rf ${CODE}/../..`], [starts.copy, 'rm -rf ../../env'], [at.toolkit, 'rm env']]) { const says = at.asks['Claude Bash'](cwd, long + line); if (!ruled(says)) ran.push(`a very long line | ${line} | ${says.slice(0, 90)}`); };
  assert.deepEqual(ran, []);
});

// Long lines, each a run of one thing that the rule looks for, by its length.
const LONG = {
  commands: n => 'echo ok; '.repeat(n / 9), slashes: n => '/'.repeat(n), backslashes: n => '\\'.repeat(n), carets: n => '^'.repeat(n), steps: n => '../'.repeat(n / 3), 'steps apart': n => '.. '.repeat(n / 3), 'open braces': n => `.${'{'.repeat(n)}`, 'dots and braces': n => '.{'.repeat(n / 2),
  names: n => `echo ${`${CODE}/a `.repeat(n / 46)}`, 'names in one word': n => '/.ai-agent-toolkit/a'.repeat(n / 20), 'long part name': n => `cat ${NAMED}/${'a'.repeat(n)}*`, 'cut names': n => '.ai-agent'.repeat(n / 9), listings: n => `$(ls); ${`ls ${NAMED}; `.repeat(n / 24)}`, pipes: n => `ls ${NAMED}${' | head'.repeat(n / 7)}`,
  blanks: n => ' '.repeat(n), 'blank lines': n => '\n'.repeat(n), sent: n => '>'.repeat(n), 'sent, blanks': n => `ls >${' '.repeat(n)}x`, digits: n => '1'.repeat(n), quotes: n => '"'.repeat(n), 'open quotes': n => '"a\'b'.repeat(n / 4), 'escaped quotes': n => `"${'\\"'.repeat(n / 2)}`, comments: n => '#'.repeat(n), 'comments apart': n => ' #'.repeat(n / 2),
  'git parts': n => `git -C ${'a/'.repeat(n / 2)}`, uniq: n => `ls ${NAMED} | uniq ${'- '.repeat(n / 2)}`, sort: n => `ls ${NAMED} | sort ${'-a '.repeat(n / 3)}`, options: n => `cd ..; ${'-C'.repeat(n / 2)}`, 'long option': n => `-${'dir'.repeat(n / 3)}`, 'function signs': n => '('.repeat(n), 'signs before': n => ';'.repeat(n), 'saved name': n => `.ai-agent-toolkit ${'user-stat '.repeat(n / 10)}`,
};
test('the rule reads a line in step with its length, up to the longest one a check reads', t => {
  const { toolkit } = computer(t);
  const folder = new ToolkitFolder(), cwd = path.join(toolkit, COPY);
  // From the code copy the rule asks all it can ask of a line.
  const read = text => folder.refusal({ cwd, tool_name: 'Bash', tool_input: { command: text } });
  const slow = [];
  for (const [kind, build] of Object.entries(LONG)) {
    const grown = hostile.timing(read, build, { startSize: 1 << 13, maxSize: LONGEST_LINE >> 3 });
    if (!grown.ok) slow.push(`${kind}: ${grown.message}`);
  }
  // The two dearest of them at the full length.
  for (const kind of ['commands', 'names']) {
    const whole = hostile.paceWithin(read, LONG[kind](LONGEST_LINE), 6000);
    if (!whole.ok) slow.push(`${kind}: ${whole.message}`);
  }
  assert.deepEqual(slow, []);
});
