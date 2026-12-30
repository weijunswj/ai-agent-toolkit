'use strict';

// The check on Toolkit's own folder (toolkit-folder-screen.cjs): what is refused and what runs, by where a command starts and what
// it names. Every line is asked of the merge hold as each app asks it, with a stand-in home; none is run, and no real file is read.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');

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
    // A sign in quotes or behind an escape parts no commands.
    `rm -rf "a;ls" ${NAMED}`, `rm -rf 'a|ls' ${NAMED}`, `rm -rf a\\;ls ${NAMED}`, `rm -rf "a\nls" ${NAMED}`, `cat <<E\nit's\nE\nrm -rf "x;ls" ${NAMED}`, `echo # it's\nrm -rf "x;ls" ${NAMED}`, `echo $'\\'' ; rm -rf "x;ls" ${NAMED}`, `ls x \`\nrm -rf ${NAMED}\``, `ls x ^\nrm -rf ${NAMED}`,
    `rm -rf ~/.ai^-agent-toolkit`, 'rm -rf ~\\.ai-agent-toolkit', 'rm -rf ~/.ai-agent\\-toolkit', 'rm -rf ~/.ai-agent-\\\ntoolkit',
  ],
  climbs: [
    `rm -rf ${CODE}/../..`, `rm -rf ${CODE}/../../x`, `ls ${NAMED}/env/..`, `rm -rf ${NAMED}/source/.?/`, `rm -rf ${NAMED}/source/{x,..}`, `cd ${CODE} && rm -rf ../..`, `cd ${CODE}; cd ..; cd ..; rm -rf x`, `cd ${CODE} && cd .. && ls ..`, `git -C ${CODE} -C ../.. clean -xdf`, `git -C ${CODE} -C .. -C .. clean -xdf`, `make --directory=${CODE} -C ../.. x`, `tar -xC${CODE} -C ../.. -f a`,
    `T=${CODE}; rm -rf $T/../..`, `T=${CODE}; cd $T; cd ..; cd ..; rm -rf x`, `for d in ${CODE}; do rm -rf $d/../..; done`, `ln -s ${NAMED}/source up; rm -rf up/..`, `cd ${CODE}/repo; ${LOOP} cd ..; done; rm -rf x`,
  ],
  saved: [`ls ${NAMED}/user-state`, 'cat x/merge-approvals.json', `cd ${NAMED}; cat "user"-state/x`],
  '': [
    `ls ${NAMED}`, `ls -la ${NAMED} | head -5; git status`, `ls ${NAMED} 2>/dev/null | wc -l`, `[ -d ${NAMED} ] && echo yes`, `find ${NAMED} -maxdepth 1 -name "*.json" 2>&1 | sort | uniq -c`, `ls ${NAMED} | grep -E "a|b"`, `du -sh ${NAMED}; npm test`, 'ls -d ~/.ai*', `test -d "${NAMED}" || echo gone`,
    // Any other part of the folder, by its own path.
    `git -C ${CODE} status`, `cd ${CODE} && git commit -m "a (b); c"`, `node ${CODE}/repo/scripts/x.cjs ../../../../y`, `cat ${CODE}/repo/../package.json`, `T=${CODE}; node $T/repo/scripts/x.cjs; cd ../../..`, `T=${CODE}; ls $T/repo/..`, `cd ${CODE}/repo && ls ..`, `rm -rf ${CODE}/.tmp/x`, `cat ${NAMED}/version.json > here`, `S=${CODE}/repo; ${LOOP} node $S/x.cjs $i; done`,
    // Names that are not the folder's.
    'rm -rf x/.ai-agent-toolkit.json', 'rm -rf .ai-agent-toolkit-old', 'ls ai-agent-toolkit; cd ../ai-agent-toolkit', 'rm -rf .aider*', 'cat openai.ai*',
    // What main refused in real use: a move to a value or a loop's name, a saved text beside a move, a loop beside a move.
    'cd "$W" && git status', 'W=$(mktemp -d); cd "$W"; npm test', 'for d in a b; do cd "$d"; ls; cd ..; done', "cd sub && cat > x.md <<'E'\ncd ..\nE\nls *", 'cd - && ls',
  ],
};
// Lines that start in Toolkit's copy of its code, by the folder in it.
const IN_COPY = {
  climbs: [['', '../..'], ['', 'ls ../..'], ['', 'cat ../../x'], ['', 'cd .. && cd .. && ls'], ['', 'cd ..; ls ..'], ['', 'cd ..\ncd ..'], ['', 'git -C ../.. clean'], ['', 'git -C .. -C .. clean'], ['', 'make -C .. -C .. x'], ['', 'npm --prefix ../.. ci'], ['', 'npm --prefix=.. --prefix=.. ci'], ['', 'tool --cwd .. --cwd .. x'], ['', 'tool --file=../a --file=../b'], ['', 'tar -xC../.. -f a'],
    ['', 'rm -rf ../{..,x}'], ['', 'rm -rf .?/.*'], ['', 'ln -s .. up; ls up/..'], ['', 'cd ..; cat x > ../y'], ['', 'D=..; ls $D/..'], ['', `${LOOP} cd ..; done; ls`], ['', 'up() { cd ..; }; up; up; ls'], ['', 'cd..\\..'], ['', 'ls "../.."'], ['', 'ls .\\./.\\.'], ['repo', 'ls ../../..'], ['repo/tests', 'cd ../..; cd ../..; ls']],
  '': [['', 'git commit -m "fix: for x; do y"'], ['', 'git pull && npm test'], ['', 'gh pr view 5 --json body --jq ".body | length"'], ['', 'rm -rf .tmp/*'], ['', 'cd .. && ls'], ['', 'cat ../x | Select-Object -First 3'], ['', 'git log main..HEAD'], ['', 'node -e "f(...a)"'], ['', 'ls .* | head'], ['', 'cd "$W" && ls *'], ['repo', 'cd ../skills && git commit -m "a for b"'], ['repo', 'for f in a b; do cat ../$f; done'], ['repo', 'ls ../..'], ['repo/tests', 'node --test ../../a ../../b'], ['repo/tests', 'node --test ../scripts/a.cjs; cat ../../x ../../y']],
};
// Lines that start elsewhere in the folder.
const INSIDE = {
  inside: [['', 'cat version.json'], ['', 'ls *'], ['', 'ls "env"'], ['', 'ls $X'], ['', 'ls ..'], ['', 'ls user-state'], ['', 'rm -rf env'], ['', 'ls > list'], ['', 'ls | sort -o list'], ['', 'ls | uniq - env/x'], ['', 'ls | xargs rm'], ['', 'find . -delete'], ['', 'cd ..'], ['', 'cd ~'], ['', 'cd env; rm x'], ['', 'git status'], ['', 'git -C source/ai-agent-toolkit clean'], ['', 'git -C source/ai-agent-toolkit log --output=x'], ['', 'node x.cjs'], ['', 'node env/repo/scripts/x.cjs'], ['', 'node current/repo/scripts/x.js'], ['', 'node -e 1'], ['', 'ls\rrm x'], ['', 'X=1 ls'], ['env', 'cat keys'], ['env', 'ls ../source'], ['source', 'git clean -xdf']],
  savedInside: [['user-state', 'ls'], ['user-state/tmp', 'pwd'], ['user-state', 'cd ~ && git status']],
  '': [['', 'ls'], ['', 'ls -la env 2>/dev/null | head -5'], ['', 'pwd; find . -name x'], ['', 'cd source/ai-agent-toolkit; ls'], ['', 'git -C source/ai-agent-toolkit status --short'], ['', 'git -C source/ai-agent-toolkit log --oneline -5 | head -3'], ['', 'node current/repo/scripts/setup-toolkit.cjs --execute --profile auto-main'], ['', 'node source/ai-agent-toolkit/skills/toolkit-setup/scripts/x.cjs plan'], ['env', 'ls -la']],
};
// PowerShell's own ways to write the same.
const POWERSHELL = {
  folder: ['Remove-Item -Recurse -Force ~\\.ai-agent-toolkit', 'Remove-Item "$HOME\\.ai-agent-toolkit" -Recurse', 'Remove-Item ~\\.ai-agent`-toolkit', 'Remove-Item ~\\.ai*', 'Get-ChildItem ~\\.ai-agent-toolkit | Remove-Item -Recurse', 'Get-ChildItem ~\\.ai-agent-toolkit | ForEach-Object { Remove-Item $_ }', 'Get-ChildItem ~\\.ai-agent-toolkit -OutVariable all; $all | Remove-Item', 'gci ~\\.ai-agent-toolkit -ov all', 'gci ~\\.ai-agent-toolkit -PipelineVariable one', 'Set-Alias ls Remove-Item; ls ~\\.ai-agent-toolkit', 'Remove-Item \u201ca;ls\u201d ~\\.ai-agent-toolkit', "$t = @'\nit's\n'@; Remove-Item 'x;ls' ~\\.ai-agent-toolkit", 'ls x\\\nRemove-Item ~\\.ai-agent-toolkit', 'Remove-Item a`;ls ~\\.ai-agent-toolkit'],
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
  const options = { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, environment: {}, registryOptions: { registryPath: path.join(toolkit, 'user-state', 'repository-governance.v1.json'), testOnly: true, home: path.join(root, 'home') } };
  const ask = (input, host) => hold.decide(input, { ...options, host })?.deny ?? '';
  const asks = {
    'Claude Bash': (cwd, command) => ask({ cwd, tool_name: 'Bash', tool_input: { command } }, 'claude'),
    'Claude terminal': (cwd, command) => ask({ cwd, tool_name: 'mcp__terminal__run_in_terminal', tool_input: { command } }, 'claude'),
    'Codex workdir': (cwd, command) => ask({ cwd: work, tool_name: 'exec_command', tool_input: { cmd: command, workdir: cwd } }, 'codex'),
    'Codex list': (cwd, command) => ask({ cwd, tool_name: 'shell', tool_input: { command: ['bash', '-lc', command] } }, 'codex'),
  };
  return { asks, work, toolkit, powershell: (cwd, command) => ask({ cwd, tool_name: 'PowerShell', tool_input: { command } }, 'claude') };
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
  assert.deepEqual(wrong(POWERSHELL, () => work, { PowerShell: powershell }), []);
});

test('red-first (#2366): in Toolkit\'s copy of its code ordinary work runs, and a step up to the folder itself does not', t => {
  const { asks, toolkit } = computer(t);
  assert.deepEqual(wrong(IN_COPY, folder => path.join(toolkit, COPY, folder), asks), []);
});

test('red-first (#2366): elsewhere in Toolkit\'s folder only the short written list runs, and nothing in the saved files\' folder', t => {
  const { asks, toolkit } = computer(t);
  assert.deepEqual(wrong(INSIDE, folder => path.join(toolkit, folder), asks), []);
});
