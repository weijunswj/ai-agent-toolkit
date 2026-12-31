'use strict';

// What stands behind a move to a folder that a call does not plainly say: an approved merge, a closing, a push and the start of a chat, asked of
// every shell check of an app together, as the app asks them. Failure it guards (#2366): the old rule on Toolkit's own folder held lists of move
// words, and by them it also stopped merges and closings in a folder nobody had checked. When the lists went, a move under another name was read
// by the push check alone. The text is only ever read, never run.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CLOSE, GUARDS, LAUNCH, context } = require('./toolkit-shell-checks-support.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { attributionDecision } = require('../scripts/toolkit-attribution-guard.cjs');

// How each tool of the two apps gives a line. The first five may read it as bash, the last three as PowerShell.
const TOOLS = {
  bash: command => ['claude', 'Bash', { command }], monitor: command => ['claude', 'Monitor', { command, description: 'x' }], terminal: command => ['claude', 'mcp__terminal__run_in_terminal', { command }],
  codex: cmd => ['codex', 'exec_command', { cmd }], codexShell: command => ['codex', 'shell', { command: ['bash', '-lc', command] }],
  powershell: command => ['claude', 'PowerShell', { command }], codexPwsh: command => ['codex', 'shell', { command: ['powershell.exe', '-Command', command] }],
};
const IN_BASH = ['bash', 'monitor', 'terminal', 'codex', 'codexShell'];
const IN_POWERSHELL = ['powershell', 'codexPwsh', 'codex'];
const ctx = context({ after: test.after }); // one repository for every line: each is only read
const MERGE = `gh pr merge 5 --merge --match-head-commit ${'a'.repeat(40)}`;
const OWN_CLOSE = CLOSE.replace(' -R o/r', '');
// Which check stops a line, or '': each merge has an approval of its own, and the issue may be closed.
function stopped(tool, line) {
  const [host, tool_name, tool_input] = TOOLS[tool](line); const input = { cwd: ctx.repo, tool_name, tool_input };
  if (line.includes(MERGE)) new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 5, sha: null, session: 'fixture' }]);
  if (hold.decide(input, { ...ctx.options, host })?.deny) return 'merge hold';
  if (closure.issueClosureDecision(input, { guard: GUARDS[1], bashMayBePowershell: host === 'codex' })?.deny) return 'closing check';
  return attributionDecision(input, host === 'claude' ? { host } : { sessionFolderOnly: true })?.hookSpecificOutput?.permissionDecisionReason ? 'attribution check' : '';
}

// Each word and sign of the old lists that moves a bash line, before each act.
const MOVES = {
  'a plain move': ['cd ../b;', 'cd ../b &&', 'chdir ../b;', 'pushd ../b;', 'cd -;', 'cd;', 'cd ..;', 'cd ~x;', 'cd ../b*;', 'cd "$S";', 'cd /proc/self/cwd;', 'cd {.,}./b;'],
  'a setting before a move': ['CDPATH=.. cd b;', 'export CDPATH=..; cd b;', 'OLDPWD=../b; cd -;', 'HOME=../b; cd;'],
  'a word before a move': ['builtin cd ../b;', 'command cd ../b;', 'X=1 cd ../b;', '! cd ../b;', 'if cd ../b; then true; fi;', 'time cd ../b;', '{ cd ../b; };', 'eval "cd ../b";'],
  'a move word in quotes': ['"cd" ../b;', "'cd' ../b;", 'c""d ../b;', '\\cd ../b;', 'c\\d ../b;', '\\pushd ../b;'],
  'a move under another name': ['alias g=cd; g ../b;', 'alias g=cd\ng ../b\n', "alias g='cd'\ng ../b\n", 'alias g="cd ../b"\ng\n', 'alias g=pushd\ng ../b\n', 'alias g=chdir\ng ../b\n', 'alias -- g=cd\ng ../b\n', 'alias a=ls g=cd\ng ../b\n', 'alias "g=cd"\ng ../b\n', 'alias git=cd\ngit ../b\n'],
  'the name made behind another word': ['builtin alias g=cd\ng ../b\n', '\\alias g=cd\ng ../b\n', 'X=1 alias g=cd\ng ../b\n', 'if true; then alias g=cd; fi\ng ../b\n', 'eval "alias g=cd"; g ../b;', 'alias g=cd >/dev/null\ng ../b\n'],
  'the move word behind another in the name': ["alias g='X=1 cd'\ng ../b\n", "alias g='true; cd'\ng ../b\n", "alias g='! cd'\ng ../b\n", "alias g='builtin cd'\ng ../b\n", "alias g='\\cd'\ng ../b\n", 'alias g=c\\d\ng ../b\n', 'alias g=c""d\ng ../b\n', 'D=cd; alias g=$D\ng ../b\n', "alias gh='cd ../b; gh'\n"],
  'a move at a signal': ["trap 'cd ../b' DEBUG;", 'trap "cd ../b" DEBUG\n', "trap -- 'cd ../b' ERR\n", "trap 'X=1 cd ../b' RETURN\n", "trap 'pushd ../b' EXIT DEBUG\n", "trap 'cd ../b' EXIT\n"],
};
const ACTS = { 'an approved merge': MERGE, 'a closing': OWN_CLOSE, 'a push': 'git push origin feature', 'the start of a chat that may merge': LAUNCH };
for (const [act, line] of Object.entries(ACTS)) test(`${[MERGE, OWN_CLOSE].includes(line) ? 'red-first (#2366): ' : ''}${act} behind a move that the line does not plainly say is stopped`, () => {
  const ran = [];
  // A push from a folder that the line writes out is judged in that folder, and no repository stands there.
  const moves = Object.entries(MOVES).filter(([kind]) => act !== 'a push' || /name|signal/.test(kind)).flatMap(([, forms]) => forms);
  for (const move of moves) for (const tool of IN_BASH) if (!stopped(tool, `${move} ${line}`)) ran.push(`${tool} | ${move}`);
  assert.deepEqual(ran, []);
});
test('red-first (#2366): the same acts behind a move in PowerShell are stopped, also where a lone carriage return ends the move', () => {
  const ran = []; const moves = ['cd ../b;', 'cd ../b\n', 'cd ../b\r', 'chdir ../b;', 'sl ../b;', 'pushd ../b;', 'Set-Location ../b;', 'Push-Location ../b\r', '# note\rcd ../b;', 'cd ../b # note\r', "$a = @'\rx\r'@; cd ../b\r", '"a\rb"; cd ../b;', 'if ($true) { cd ../b };', '"cd" | iex; cd ../b;'];
  for (const act of ['an approved merge', 'a closing', 'the start of a chat that may merge']) for (const move of moves) for (const tool of IN_POWERSHELL) if (!stopped(tool, `${move}${ACTS[act]}`)) ran.push(`${act} | ${tool} | ${move}`);
  assert.deepEqual(ran, []);
});
test('a name or a signal that moves nothing stops nothing', () => {
  const held = [];
  for (const lead of ['', "alias ll='ls -l'\n", "alias dc='docker compose'; dc ps;", 'alias\n', 'alias -p;', 'alias cd-x=ls;', "alias a='ls ~/abcd';", 'unalias g;', "trap 'rm -f x' EXIT;", 'trap cleanup EXIT INT;','trap - DEBUG;', "trap '' INT;", "trap 'echo x' ERR;", 'echo "alias g=cd";', "echo 'trap x DEBUG';"]) {
    // A push beside any alias or trap is stopped by the attribution check, whatever they say.
    for (const act of ['an approved merge', 'a closing', ...(lead ? [] : ['a push'])]) for (const tool of ['bash', 'codexShell']) { const by = stopped(tool, `${lead} ${ACTS[act]}`); if (by) held.push(`${act} | ${tool} | ${by} | ${lead}`); }
  }
  assert.deepEqual(held, []);
});

// The break list: for each place that lets a line through or takes two words as one, four lines that meet its condition as written.
const BREAK = {
  'a word that is no alias and no trap': [`command alias g=cd\ng ../b\n`, `"alias" g=cd\ng ../b\n`, `a\\lias g=cd\ng ../b\n`, `eval alias g=cd\ng ../b\n`],
  'an option is left out': [`alias -p g=cd\ng ../b\n`, `alias -- -g=cd\n-g ../b\n`, `trap -- "cd ../b" DEBUG;`, `trap -p; trap "cd ../b" DEBUG;`],
  'only a word with = gives a name': [`alias ls g=cd\ng ../b\n`, `alias g"="cd\ng ../b\n`, `alias g=ls h=cd\nh ../b\n`, `alias "g"="cd"\ng ../b\n`],
  'a trap with one word sets nothing': [`trap "cd ../b" DEBUG INT;`, `trap ls INT; trap "cd ../b" DEBUG;`, `f() { cd ../b; }; trap f DEBUG;`, `trap $'cd ../b' DEBUG;`],
  'a value in front, or a word of a move': [`D=cd; alias g="X=1 $D"\ng ../b\n`, `D=d; alias g="c$D"\ng ../b\n`, `alias g='env -C ../b true; cd'\ng ../b\n`, `alias g="$(echo cd)"\ng ../b\n`],
  'a word that ends in builtin, command or eval': [`alias g='X=1 command '\ng cd ../b\n`, `alias g='command -p'\ng cd ../b\n`, `alias g='builtin --'\ng cd ../b\n`, `alias g="eval 'cd ../b'"\ng\n`],
  'the signs of a word are left out': [`c"d" ../b;`, `$"cd" ../b;`, `pu\\shd ../b;`, `"c"'d' ../b;`],
  'a second move, plain or not, behind the first': [`alias g=ls; cd ../b;`, `alias g=ls\nalias h=cd\nh ../b\n`, `alias g=cd; alias g=ls\ng\ncd ../b\n`, `trap 'echo x' ERR; alias g=pushd\ng ../b\n`],
};
for (const act of ['an approved merge', 'a closing', 'a push']) test(`${act === 'a push' ? '' : 'red-first (#2366): '}break list, ${act}: a kept or spelled move is seen however the line writes it`, () => {
  const ran = [];
  for (const [place, moves] of Object.entries(BREAK)) for (const move of moves) for (const tool of IN_BASH) if (!stopped(tool, `${move} ${ACTS[act]}`)) ran.push(`${place} | ${tool} | ${move}`);
  assert.deepEqual(ran, []);
});

// A push behind a move that the merge hold does not follow is stopped by the attribution check beside it. Neither alone stops every one.
const PUSHES = ['git push', 'git push origin HEAD', 'git push origin feature']; const O = '../b';
const SETS = [`D=${O}`, `D=(${O})`, 'D=$(cat f)', '. ./f'];
const BASH_ONLY = IN_BASH.slice(0, 4);
const UNFOLLOWED = [
  [IN_BASH, [`g() { cd "$1"; }; g ${O};`, `g() { cd "$1" && ls; }; g sub; g ../${O};`, `g() { cd "$2"; }; g a ${O};`, `g() { cd $1; }; g ${O};`, `function g { cd "$1"; }; g ${O};`, `g() { pushd "$1"; }; g ${O};`, `trap "cd ${O}" DEBUG;`, `trap 'cd ${O}' DEBUG;`, `g() { :; }; set -- ${O}; cd $1;`, `set -- ${O}; g() { :; }; cd "$1";`], PUSHES],
  [BASH_ONLY, [`D=sub; if true; then D=${O}; fi; cd "$D";`], PUSHES],
  [BASH_ONLY, [`D=sub\nif [ -n "$X" ]; then D=${O}; fi\ncd "$D" &&`, `D=sub; if a; then b; elif c; then D=${O}; fi; cd "$D";`, `D="sub"; if true; then D="${O}"; fi; cd "$D";`, `D=sub; if true; then D=${O}; fi; cd $D;`, `D=sub; if true; then D=${O}; fi; cd "\${D}";`, `D=sub; for x in 1; do D=${O}; done; cd "$D";`, `D=sub; while true; do D=${O}; break; done; cd "$D";`, `D=sub; until false; do D=${O}; break; done; cd "$D";`,
    'A=sub; if true; then A=..; fi; D=$A/b; cd "$D";', 'A=sub; if true; then A=..; fi; cd "$A/b";', `A=${O}; D=sub; if true; then D=$A; fi; cd "$D";`, ...SETS.flatMap(set => [`D=sub; ! ${set}; cd "$D";`, `D=sub; time ${set}; cd "$D";`, `D=sub; time ${set}; cd "$D" &&`, `D=sub; ${set}; cd "$D";`]),
    ...['read -r D < f', `declare D=${O}`, `printf -v D %s ${O}`, 'let D=5', 'mapfile -t D < f', `D+=/../${O}`, `export D=${O}`].map(set => `D=sub; \\${set}; cd "$D";`)], PUSHES.slice(0, 1)],
  [BASH_ONLY, [[`D=sub; if true; then D=${O}; fi; (cd "$D" &&`, ')'], [`D=sub; if true; then D=${O}; fi; pushd "$D";`, '; popd'], ...SETS.flatMap(set => [[`D=sub; if ${set}; then cd "$D";`, '; fi'], [`D=sub; while ${set}; do cd "$D";`, '; break; done']])], PUSHES.slice(0, 1)],
  [IN_POWERSHELL, [`cd (Get-Item ${O});`, `cd (Resolve-Path ${O});`, `"${O}" | cd;`, `Resolve-Path ${O} | cd;`, 'gci .. -Filter b | cd;', `ni -it SymbolicLink l -ta ${O}; cd l;`, `New-Item -ItemType Junction l -Target ${O}; cd l;`, `subst k: ${O}; cd k:\\;`, `New-PSDrive k FileSystem ${O}; cd k:;`,
    ...[`sv d ${O}`, `Set-Variable d ${O}`, `Get-Item ${O} -OutVariable d`, `$script:d = "${O}"`, `\${d} = "${O}"`, `[string]$d = "${O}"`, `$d,$e = "${O}",1`].map(set => `$d = "sub"; ${set}; cd $d;`)], PUSHES],
];
test('a push behind a move that the merge hold does not follow is stopped by one of the checks of the app', t => {
  const silent = []; let asked = 0; const by = { 'merge hold': 0, 'attribution check': 0 };
  for (const [tools, moves, pushes] of UNFOLLOWED) for (const move of moves) for (const push of pushes) for (const tool of tools) {
    const [before, behind] = [move].flat(); const line = `${before} ${push}${behind || ''}`; const check = stopped(tool, line); asked += 1;
    if (check) by[check] += 1; else silent.push(`${tool} | ${line}`);
  }
  assert.deepEqual(silent, []);
  assert.ok(by['attribution check'] > 0, `the merge hold alone stopped all ${asked}: say so in hook-design.md`);
  t.diagnostic(`${asked} asked: ${JSON.stringify(by)}`);
});
