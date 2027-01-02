'use strict';

// The lines of the random search (toolkit-shell-search.test.cjs): a program in front, a shell, its options, a word and what stands behind them, drawn
// from the lists below by a fixed seed, and given the text T in one of several ways. They are only ever read, never run.
const fs = require('node:fs'); const path = require('node:path'); const { createHash } = require('node:crypto');

const START = ['', '', '', '', '& ', '. ', 'env A=1 ', 'timeout 5 ', 'sudo ', 'tool ', 'command ', 'exec ', 'nice -n 5 ', 'start /b ', 'xargs -I{} ', 'docker exec -i c ', 'ssh h ', 'npx ', 'watch ', 'find . -exec ', 'env -S ', 'su a ', 'wsl ', 'su -c ', 'parallel ', 'nohup ', 'if true; then ', '( '];
const SHELL = ['sh', 'bash', 'pwsh', 'powershell', 'cmd', 'iex', 'Invoke-Expression', 'eval', 'zsh', 'fish', '"C:/Program Files/Git/bin/bash.exe"', '"C:/Program Files/PowerShell/7/pwsh.exe"', "'/opt/a b/sh'", 'C:\\\\Windows\\\\System32\\\\cmd.exe', './sh', '"sh"', 'SH', 'b\\ash'];
const OPTION = ['', '', '-c', '-Command', '/c', '//c', '/k', '-s', '-', '-NoProfile -c', '-NoProfile -Command', '-o pipefail -c', '-ov', '-ov x', '-File', '-File -', '-EncodedCommand', '-wd "a b" -c', '--rcfile r', '--norc -c', '-lc', '-ic', '/d /s /c', '-c --', '-Comm', '-x -c', '-o Text -c', '-exe Bypass -c', '/nop /c', '-nol -noni -c', '-STA -c', '-File x', '-f', '-EncodedCommand $v', '-e $v', '-enc $v', '-ec', '+x -c', '-C x -c', '/q', '/v:on /c', '-c:x', '-Command:$v', '-cwa', '/cwa', '-i -c', '-l', '--login', '--version', '-h', '-?', '/?', '+', '-c +x', '-ceo pipefail', "-ov '>x' -ev v", '-wv 2>x', '/if Text -c', '//q//c'];
const WORD = ['', '', "'echo a'", "'>x'", "'2>&1'", "'<x'", "'$input | iex'", '{ $input | iex }', '"$(cat)"', "'sh'", 'sh f.sh', "'sh' 'a b'", '"__heredoc_1__"', "'a b'", '-', '/dev/stdin', "'-c'", '$input', '"$1" x', 'f.ps1', "'cat | sh'", "'. /dev/stdin'", "'&>x'", '"a > b"', "'-'", '{ $_ | iex }', "'iex $input'", 'x=1', "'#a'", "''", '$v', '"$v"', '`cat`', '"`cat`"', "'exec sh'", "'sh <&0'", "'read a; $a'", '[Console]::In', "'[Console]::In.ReadToEnd() | iex'", './f', 'g', '<(cat)', '"$@"', '{}'];
const TAIL = ['', '', '', " '>y' ls", ' 2>&1', ' > o', ' 3<<< ls', ' -ev v', ' ls', " ''", ' # a', ' -c ls', ' | cat', " '|' sh", ' < g', ' &'];
const GIVEN = [s => `echo 'T' | ${s}`, s => `'T' | ${s}`, s => `${s} <<< 'T'`, s => `${s} <<'B'\nT\nB`, s => `cat <<'B' | ${s}\nT\nB`, s => `echo 'T' > f; cat f | ${s}`, s => `echo 'T' > f; ${s} < f`, s => `v='T'; echo "$v" | ${s}`, s => `printf '%s' 'T' | ${s}`, s => `${s} 0<<< 'T'`, s => `echo ls | ${s} <<< 'T'`, s => `echo 'T' | ${s} <<'B'\nls\nB`, s => `{ echo 'T'; } | ${s}`, s => `${s} < <(echo 'T')`];
// The text stored in a file, or given to nothing, beside a shell that is not given it, and the options and words that hid such a shell.
const BESIDE = [s => `cat > a <<'B'\nT\nB\n${s}`, s => `<<B\nT\nB\n${s}`, s => `cat <<'B' > f.sh; ${s}\nT\nB`, s => `cat > a <<'B'\nT\nB\nls; ${s}`, s => `${s}\ncat > a <<'B'\nT\nB`];
const BESIDE_OPTION = ['-c -c', '-lc -c', '-c -e', '-c +x', '-c -o pipefail', '-e -o pipefail', '-c -Command', '-Command -c', '-ExecutionPolicy Bypass -c', '-c --norc', '3x -o pipefail', '/c /c', '//c //c'];
const BESIDE_WORD = ['./a', 'a', "'sh a'", "'. ./a'", '3x', ':', 'ls'];
const SEEDS = [611953, 20270102, 90317]; const EACH = 700;
// The same as a list of words, as one app gives its command: a program in front, a shell, its options and its words.
const LIST_START = [[], [], [], ['env', 'A=1'], ['timeout', '5'], ['tool'], ['sudo']]; const LIST_SHELL = ['bash', 'sh', 'zsh', 'ash', 'fish', 'pwsh', 'powershell', 'cmd', 'cmd.exe', 'iex', 'eval', '/opt/a b/sh', 'pwsh.exe'];
const LIST_OPTION = [[], ['-c'], ['-lc'], ['-ce'], ['-c', '-e'], ['-c', '+x'], ['-c', '--'], ['-ceo', 'pipefail'], ['-o', 'pipefail', '-c'], ['-c', '-o', 'pipefail'], ['--rcfile', 'r', '-c'], ['-Command'], ['-NoProfile', '-c'], ['-ep', 'Bypass', '-Command'], ['-o', 'Text', '-c'], ['/c'], ['//c'], ['/q', '/c'], ['/q/c'], ['/d', '/s', '/c'], ['/cwa'], ['-cwa'], ['/k'], ['-Command:ls'], ['-s'], ['-File', 'f'], ['f'], ['f', '-c'], ['/r']];
const LIST_WORDS = [['T'], ['T', 'x'], ['$1', 'a', 'T'], ['eval "$1"', 'a', 'T'], ["sh -c 'T'"], ["echo 'T' | sh"], ['echo', 'T'], ['ls', '&&', 'T'], ['"$@"', 'a', 'sh', '-c', 'T'], ['ls; T'], ['-e', 'T'], ['ls', '-c', 'T'], ['', 'T'], ['. f', 'a', 'T'], ['echo a', '-c', 'T'], ["cat <<'A' | sh\nT\nA"], ['echo T'], ["echo 'T'"]];
const pickFrom = seed => { let state = seed; return list => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return list[((t ^ (t >>> 14)) >>> 0) % list.length]; }; };
// `each` different lines of one seed, and as many lists.
function linesOf(seed, each = EACH, [GIVEN, OPTION, WORD] = WAYS.given) {
  const pick = pickFrom(seed); const lines = new Set();
  while (lines.size < each) { const start = pick(START); const end = start.startsWith('if') ? '; fi' : start.startsWith('(') ? ' )' : ''; lines.add(pick(GIVEN)(`${start}${[pick(SHELL), pick(OPTION), pick(WORD)].filter(Boolean).join(' ')}${pick(TAIL)}${end}`)); }
  return [...lines];
}
function listsOf(seed, each = EACH) {
  const pick = pickFrom(seed); const lists = new Map();
  while (lists.size < each) { const list = [...pick(LIST_START), pick(LIST_SHELL), ...pick(LIST_OPTION), ...pick(LIST_WORDS)]; lists.set(JSON.stringify(list), list); }
  return [...lists.values()];
}
const WAYS = { given: [GIVEN, OPTION, WORD], beside: [BESIDE, [...OPTION, ...BESIDE_OPTION, ...BESIDE_OPTION], [...WORD, ...BESIDE_WORD, ...BESIDE_WORD]] };
const LINES = [...SEEDS.flatMap(seed => linesOf(seed)), ...SEEDS.flatMap(seed => linesOf(seed, EACH / 2, WAYS.beside))]; const LISTS = SEEDS.flatMap(seed => listsOf(seed)); const mark = createHash('sha256').update(JSON.stringify([LINES, LISTS])).digest('hex').slice(0, 16);
// The numbers of the lines that must stay stopped, kept beside this file: by check, by the readers that stop them (1 to 4, READERS of the checks support).
const HELD = path.join(__dirname, 'toolkit-shell-search-held.json');
const packed = numbers => { const runs = []; for (const one of numbers) { const last = runs.at(-1); if (last && last[1] === one - 1) last[1] = one; else runs.push([one, one]); } return runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(' '); };
const unpacked = text => text.split(' ').filter(Boolean).flatMap(run => { const [from, to = from] = run.split('-').map(Number); return Array.from({ length: to - from + 1 }, (_, at) => from + at); });
// `answers` holds for each check the four letters of every line, in their order.
function save(answers) {
  const held = {}; for (const [check, all] of Object.entries(answers)) { held[check] = {}; for (const [at, said] of all.entries()) { const readers = [...said].flatMap((one, reader) => (one === 'r' ? [reader + 1] : [])).join(''); if (readers) (held[check][readers] ??= []).push(at); } for (const readers of Object.keys(held[check])) held[check][readers] = packed(held[check][readers]); }
  const about = 'The numbers of the lines of toolkit-shell-search-support.cjs that must stay stopped, by check and by the readers that stop them (of a list, 1 is the merge hold and 2 the closing check). A number that does not stand here says nothing. When a check is changed on purpose: first see in the test which lines changed and why, then run `node repo/tests/toolkit-shell-search.test.cjs --write` on that change and say in the pull request how many numbers went.';
  fs.writeFileSync(HELD, `${JSON.stringify({ about, lines: LINES.length, mark, held }, null, 1)}\n`);
}
function load() {
  const { lines, mark: made, held } = JSON.parse(fs.readFileSync(HELD, 'utf8')); if (made !== mark || lines !== LINES.length) throw new Error(`${path.basename(HELD)} was made for other lines (${lines}, ${made}) than this maker gives (${LINES.length}, ${mark}). Its head says how it is made again.`);
  return held;
}
module.exports = { HELD, LINES, LISTS, load, save, unpacked };
