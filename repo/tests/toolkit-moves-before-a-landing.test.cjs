'use strict';

// What stands behind a move to a folder that a call does not plainly say: an approved merge, a closing, a push and the start of a chat, asked of
// every shell check of an app together, as the app asks them. Failure it guards (#2366): a merge or a closing that names no repository is judged for
// the folder the chat is in, and lands in another one. The text is only ever read, never run.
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
// Which check stops a line, or '': each merge has an approval of its own, the issue may be closed, and a busy computer gets a minute to say so.
function stopped(tool, line) {
  const [host, tool_name, tool_input] = TOOLS[tool](line); const input = { cwd: ctx.repo, tool_name, tool_input };
  if (line.includes(MERGE)) new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 5, sha: null, session: 'fixture' }]);
  if (hold.decide(input, { ...ctx.options, host })?.deny) return 'merge hold';
  if (closure.issueClosureDecision(input, { guard: GUARDS[1], bashMayBePowershell: host === 'codex', timeoutMs: 60000, deadline: performance.now() + 60000 })?.deny) return 'closing check';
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
  'a move at a signal': ["trap 'cd ../b' DEBUG;", 'trap "cd ../b" DEBUG\n', "trap -- 'cd ../b' ERR\n", "trap 'X=1 cd ../b' RETURN\n", "trap 'pushd ../b' EXIT DEBUG\n"],
  'a move with a redirect on its word': ['cd>/dev/null ../b;', 'cd>/dev/null ../b\n', 'cd>>x ../b;', 'cd</dev/null ../b;', 'cd>&2 "$S";', 'cd>x;', 'pushd>/dev/null ../b;', 'chdir>x ../b;', 'if cd>x ../b; then :; fi;', 'f() { cd>x ../b; }; f;', "eval 'cd>x ../b';", 'pushd$() ../b;'],
  'a name with a redirect on its word': ['alias>/dev/null g=cd\ng ../b\n', 'alias</dev/null g=cd\ng ../b\n', 'alias>|x g=cd\ng ../b\n', '"alias">x g=cd\ng ../b\n', "alias>x g='cd ../b'\ng\n", "D=cd; alias>x g='$D'\ng ../b\n", 'if alias>x g=cd; then :; fi\ng ../b\n'],
  'a name set behind a sign that the reader takes for the program': ['a+=1 "alias" g=cd\ng ../b\n', "a[0]=1 'alias' g=cd\ng ../b\n", '>|x a\\lias g=cd\ng ../b\n', '$X al""ias g=cd\ng ../b\n'],
  'a trap for the end of a function, which zsh runs there': ["function f { trap 'cd \"$X\"' EXIT; }; f;", 'f() { trap cd EXIT; }; f;', "f() { trap 'cd -' EXIT; }; f;", 'eval trap cd EXIT >|x DEBUG;'],
  // What a name or a trap keeps is not read: the word that keeps it counts, whatever stands behind it.
  'a name for a value, with something in front of it': ['', '>/dev/null ', '2>/dev/null ', '</dev/null ', '&>x ', '3<f ', 'command -p ', 'time -p ', 'X="a b" ', 'a+=x ', 'X=1 >x ', 'c"ommand" '].flatMap(lead => [`D=cd; alias g='${lead}$D'\ng ../b\n`, `D=c; alias g='ls; ${lead}\${D}d'\ng ../b\n`]),
  'a name or a trap that reads as harmless': ["alias ll='ls -l'\n", 'alias a=b c=d;', 'alias -p;', 'alias "$A"\ng ../b\n', "trap 'echo x' ERR;", 'trap - DEBUG;', 'trap cleanup EXIT INT;', 'trap f 0 USR1;', "trap 'cd ../b' \"$S\";", "trap 'cd ../b' {EXIT,DEBUG};", "trap 'cd ../b' EXIT; trap f DEBUG;", "(trap 'cd ../b' EXIT; trap f ERR; true);"],
};
const ACTS = { 'an approved merge': MERGE, 'a closing': OWN_CLOSE, 'a push': 'git push origin feature', 'the start of a chat that may merge': LAUNCH };
for (const [act, line] of Object.entries(ACTS)) test(`${line !== LAUNCH ? 'red-first (#2366): ' : ''}${act} behind a move that the line does not plainly say is stopped`, () => {
  const ran = [];
  // A push from a folder that the line writes out is judged in that folder, and no repository stands there.
  const moves = Object.entries(MOVES).filter(([kind]) => act !== 'a push' || /name|signal|on its word/.test(kind)).flatMap(([, forms]) => forms);
  for (const move of moves) for (const tool of IN_BASH) if (!stopped(tool, `${move} ${line}`)) ran.push(`${tool} | ${move}`);
  assert.deepEqual(ran, []);
});
test('red-first (#2366): the same acts behind a move in PowerShell are stopped, also where a lone carriage return ends the move', () => {
  const ran = []; const moves = ['cd ../b;', 'cd ../b\n', 'cd ../b\r', 'chdir ../b;', 'sl ../b;', 'pushd ../b;', 'Set-Location ../b;', 'Push-Location ../b\r', '# note\rcd ../b;', 'cd ../b # note\r', "$a = @'\rx\r'@; cd ../b\r", '"a\rb"; cd ../b;', 'if ($true) { cd ../b };', '"cd" | iex; cd ../b;'];
  for (const act of ['an approved merge', 'a closing', 'the start of a chat that may merge']) for (const move of moves) for (const tool of IN_POWERSHELL) if (!stopped(tool, `${move}${ACTS[act]}`)) ran.push(`${act} | ${tool} | ${move}`);
  assert.deepEqual(ran, []);
});
test("a trap for the shell's own end, a removed name and a line that names no word for a move stop nothing", () => {
  const held = [];
  // A push beside any alias or trap is stopped by the attribution check, whatever they say.
  const harmless = ['unalias g;', 'trap\n', "trap 'rm -f x' EXIT;", "trap -- 'rm -f x' EXIT;", 'trap "rm -f $T" EXIT;', 'trap cleanup 0\n', "(trap 'rm -f x' EXIT; true);", 'cat cd.txt x-cd cd_x .cd abcd;', "trap 'rm -f x' EXIT; trap - EXIT;", 'ls trap;', 'echo "mind the trap";']; const ask = (act, tool, lead) => { const by = stopped(tool, `${lead} ${ACTS[act]}`); if (by) held.push(`${act} | ${tool} | ${by} | ${lead}`); return by; };
  // All in one line, and each alone only when that line is stopped.
  for (const act of ['an approved merge', 'a closing']) for (const tool of IN_BASH) if (ask(act, tool, harmless.join(' '))) for (const lead of harmless) ask(act, tool, lead);
  for (const act of ['an approved merge', 'a closing', 'a push']) for (const tool of IN_BASH) ask(act, tool, '');
  // Before a push only a redirect on the word itself counts, not the word as a value. Beside a redirect the attribution check stops a push in the other tools.
  for (const [lead, tools] of [['sleep 5;', IN_BASH], ['abcd>x ../b;', ['bash']], ['ls>x ../b;', ['bash']], ['echo chdir>x;', ['bash']], ['ls ./chdir;', IN_BASH], ['echo "then chdir ../b";', IN_BASH]]) for (const tool of tools) ask('a push', tool, lead);
  // The attribution check stops these, as it did before; the merge hold has nothing to say of them.
  for (const lead of ['(cd ../b && ls);', '(cd ../b && for s in 7 11; do echo $s; done); ls\n']) for (const tool of IN_BASH) if (stopped(tool, `${lead} ${ACTS['a push']}`) === 'merge hold') held.push(`a push | ${tool} | merge hold | ${lead}`);
  assert.deepEqual(held, []);
});
// No reading of a line into words settles whether such a word runs, so none is asked: the word is enough, also where it only stands in a text (#2366).
// These moved from the list above: each is harmless and refused, and each runs with its repository named.
const ONLY_NAMED = ['alias\n', 'gh alias list;', "trap -- 'cd ../b' EXIT;", "(trap 'cd ../b' EXIT; true);", 'echo "then cd ../b";', "grep -n 'pushd' notes.md;", 'ls ./cd;', "echo 'Set-Location is a word';"];
test('red-first (#2366): a word for a move is enough to refuse a merge or a closing that names no repository, the refusal says so, and one that names it runs', () => {
  const wrong = []; const [host, tool_name] = ['claude', 'Bash']; const said = line => [hold.decide({ cwd: ctx.repo, tool_name, tool_input: { command: line } }, { ...ctx.options, host }), closure.issueClosureDecision({ cwd: ctx.repo, tool_name, tool_input: { command: line } }, { guard: GUARDS[1] })].map(one => one?.deny || '').join('');
  for (const lead of [...ONLY_NAMED, 'cd>/dev/null ../b\n', 'alias>x g=cd\ng ../b\n']) for (const [act, line, named] of [['merge', MERGE, `${MERGE} --repo owner/a`], ['merge by its address', MERGE, MERGE.replace(' 5 ', ' https://github.com/owner/a/pull/5 ')], ['closing', OWN_CLOSE, `${OWN_CLOSE} -R o/r`]]) {
    for (const tool of IN_BASH) { if (!stopped(tool, `${lead} ${line}`)) wrong.push(`ran | ${act} | ${tool} | ${lead}`); const by = stopped(tool, `${lead} ${named}`); if (by) wrong.push(`stopped by the ${by} | ${act}, named | ${tool} | ${lead}`); }
    if (!/changes folder or GH_REPO.*or may: .*alias anywhere in it is enough, even in a quoted text.*--repo owner\/name/.test(said(`${lead} ${line}`))) wrong.push(`words | ${act} | ${lead} | ${said(`${lead} ${line}`)}`);
  }
  assert.deepEqual(wrong, []);
});
test('red-first (#2366): an approved merge is stopped where a text that the line prints or hands on may give a name or set a trap', () => {
  const ran = [];
  for (const lead of ['eval "$(echo alias g=cd)"\ng ../b\n', `eval "$(echo "alias g='ls; cd'")"\ng ../b\n`, '. <(echo alias g=cd)\ng ../b\n', 'source /dev/stdin <<< "alias -- g=cd"\ng ../b\n', 'echo alias g=cd > f; . ./f\ng ../b\n', 'set -- alias g=cd; "$@"\ng ../b\n', `eval "$(echo "trap 'cd ../b' DEBUG")"\n`, `eval "$(echo "trap 'cd ../b' DEBUG; trap - EXIT")"\n`, 'eval "$(echo trap f DEBUG)"\n',
    // Its break list: a word that only ends in one of the two, one with nothing behind it, and a trap for the shell's own end, each with a real one behind it.
    "eval \"$(echo \"unalias -a;alias g=cd\")\"\ng ../b\n", "eval \"$(echo \"x-alias a; alias g=cd\")\"\ng ../b\n", "X='alias g=cd'; eval \"$X\"\ng ../b\n", "eval \"$(printf 'alias\\tg=cd')\"\nalias\tg=cd\ng ../b\n", "eval \"$(echo \"alias; alias g=cd\")\"\ng ../b\n", "eval \"$(echo \"alias -- 'g=cd'\")\"\ng ../b\n", "eval \"$(printf 'alias g=cd')\"\ng ../b\n", ". <(printf \"alias \\\\\\ng=cd\")\ng ../b\n", "eval \"$(echo \"trap 'x' EXIT; trap f DEBUG\")\"\n", "eval \"$(echo \"trap 'x' EXIT DEBUG\")\"\n", "eval \"$(echo \"trap -- 'x' 0 ERR\")\"\n", "eval \"$(echo \"trap 'x' EXIT\\$S\")\"\n"]) for (const tool of IN_BASH) if (!stopped(tool, `${lead} ${MERGE}`)) ran.push(`${tool} | ${lead}`);
  assert.deepEqual(ran, []);
});

// The break list: for each place that lets a line through or takes two words as one, four lines that meet its condition as written.
const BREAK = {
  'a word that is no alias and no trap': [`command alias g=cd\ng ../b\n`, `"alias" g=cd\ng ../b\n`, `a\\lias g=cd\ng ../b\n`, `eval alias g=cd\ng ../b\n`],
  'an alias with nothing behind it gives no name': [`alias; alias g=cd\ng ../b\n`, `alias >x g=cd\ng ../b\n`, `alias \\\ng=cd\ng ../b\n`, `alias "\${a[@]}"\ng ../b\n`],
  'an option is left out': [`trap -- "cd ../b" DEBUG;`, `trap -- -- DEBUG;`, `trap -p; trap "cd ../b" DEBUG;`, `trap -- f EXIT; trap -- f DEBUG;`],
  'the first word of a trap is its text': [`trap EXIT DEBUG;`, `trap '' DEBUG;`, `trap {f,DEBUG} EXIT;`, `f() { cd ../b; }; trap f DEBUG;`],
  "a trap for the shell's own end": [`trap 'cd ../b' EXIT DEBUG;`, `trap 'cd ../b' EXIT; trap 'cd ../b' ERR;`, `trap 'cd ../b' EXIT; cd ../b;`, `trap 'cd ../b' EXIT$S;`],
  'the signs of a word are left out': [`c"d" ../b;`, `$"cd" ../b;`, `pu\\shd ../b;`, `t""rap f DEBUG;`],
  'a second move, plain or not, behind the first': [`alias g=ls; cd ../b;`, `alias g=ls\nalias h=cd\nh ../b\n`, `alias g=cd; unalias g\ncd ../b\n`, `trap 'echo x' EXIT; alias g=pushd\ng ../b\n`],
};
for (const act of ['an approved merge', 'a closing', 'a push']) test(`${act === 'a push' ? '' : 'red-first (#2366): '}break list, ${act}: a kept or spelled move is seen however the line writes it`, () => {
  const ran = [];
  for (const [place, moves] of Object.entries(BREAK)) for (const move of moves) for (const tool of IN_BASH) if (!stopped(tool, `${move} ${ACTS[act]}`)) ran.push(`${place} | ${tool} | ${move}`);
  assert.deepEqual(ran, []);
});

// The break list of the word itself, before a merge and a closing: ACT is the act, NAMED the same act with its repository named, REPO the naming alone.
const WORD_BREAK = {
  'a sign in front makes it another word': ['ls x-cd; cd>x ../b; ACT', 'ls .cd; alias>x g=cd\ng ../b\nACT', 'ls ./cd; cd>x ../b; ACT', 'x.cd; "cd">x ../b; ACT'],
  'a sign behind makes it another word': ['ls cd.txt; cd>x ../b; ACT', 'cd-x; alias>x g=cd\ng ../b\nACT', 'cat cd_x alias.md; cd<x ../b; ACT', 'cd.; cd>x ../b; ACT'],
  'the signs of a word are left out': ['c"d">x ../b; ACT', 'c\\d>x ../b; ACT', 'al\\\nias>x g=cd\ng ../b\nACT', "$'\\x63d'>x ../b; ACT"],
  'the caret of cmd is left out': ["cmd /c 'c^d>x ..\\b & ACT'", "cmd /c 'c^\nd ..\\b & ACT'", 'echo ^; cd>x ../b; ACT', 'echo a^b; alias>x g=cd\ng ../b\nACT'],
  'a printed name is found by the word alone': [`eval "$X"'alias g=cd'\ng ../b\nACT`, `eval "$(echo -- 'alias g=cd')"\ng ../b\nACT`, `eval "$(printf 'x\\nalias g=cd')"\ng ../b\nACT`, `eval "$(printf '\\141lias g=cd')"\ng ../b\nACT`],
  "a printed trap for the shell's end": ['eval "$(echo "trap f EXIT")"; cd>x ../b; ACT', 'eval "$(echo "trap f EXIT; alias>x g=cd")"\ng ../b\nACT', 'eval "$(echo "trap cd EXIT")"\nACT', 'eval "$(echo "trap f 0")"\nalias>x g=cd\ng ../b\nACT'],
  'the text that is asked': ["bash -c 'cd>x ../b; ACT'", "bash <<'A'\ncd>x ../b\nACT\nA\n", '# cd\ncd>x ../b\nACT', 'ACT; cd>x ../b; ACT'],
  'a repository that is named': ['gh pr view 3 REPO; cd>x ../b; ACT', 'cd>x ../b; NAMED; ACT', 'cd>x ../b; echo REPO; ACT', 'cd>x ../b; ACT --repo ""'],
};
test('red-first (#2366): break list, a word for a move is found however the line writes it, and only a repository named for the act itself lets it go', () => {
  const ran = [];
  for (const [act, repo] of [[MERGE, '--repo owner/a'], [OWN_CLOSE, '-R o/r']]) for (const [place, lines] of Object.entries(WORD_BREAK)) for (const line of lines) for (const tool of IN_BASH)
    if (!stopped(tool, line.replaceAll('NAMED', () => `${act} ${repo}`).replaceAll('REPO', repo).replaceAll('ACT', act))) ran.push(`${place} | ${tool} | ${line}`);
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
