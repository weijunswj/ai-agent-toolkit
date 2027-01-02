'use strict';

// A shell's words are read in one place (shellParts): which word is the shell, which option holds its script, which ones take a value, where the script
// stands and which file it runs. Whatever that place says, each command of a script is still asked by itself whether it runs the text that the call
// brings. T is an act. The lines are put together from the words below and are only ever read, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CLOSE, LAUNCH, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

const SHARED = context({ after: test.after }); // one repository for every line: each is only read
const put = (line, text) => line.replace(/(?<![\w$-])T(?!\w)/g, () => text);
const said = line => `${held(SHARED, put(line, LAUNCH))} ${closes(put(line, CLOSE))}`;
// Those of `lines` that get another answer than `want`, for a launch and then for a close, in all four readers.
const others = (lines, want) => [...new Set(lines)].flatMap(line => { const got = said(line); return got === want ? [] : [`${got} | ${line}`]; });
const ALL = 'rrrr rrrr';
const each = (...lists) => lists.reduce((rows, list) => rows.flatMap(row => list.map(one => [...row, one])), [[]]);
// Every way a call brings a text to a shell.
const FED = shell => [`echo 'T' | ${shell}`, `'T' | & ${shell}`, `v='T'; echo "$v" | ${shell}`, `echo 'T' > f; cat f | ${shell}`, `${shell} <<< 'T'`, `cat <<'B' | ${shell}\nT\nB`];
const WAYS = shell => [`echo 'T' | ${shell}`, `${shell} <<< 'T'`, `${shell} <<'B'\nT\nB`, `echo 'T' > f; ${shell} < f`];

const SPACED = { pwsh: '"C:/Program Files/PowerShell/7/pwsh.exe"', powershell: '"C:/Program Files/w/powershell.exe"', bash: '"C:/Program Files/Git/bin/bash.exe"', sh: '"/opt/my tools/sh"', zsh: "'/opt/my tools/zsh'", cmd: '"C:/Program Files/w/cmd.exe"', 'a blank behind a backslash': '/opt/my\\ tools/bash' };
const READS = { pwsh: ['-Command { $input | iex }', "-Command '$input | iex'", '-NoProfile -Command { $input | iex }', '-'], powershell: ['-Command { $input | iex }', "-Command '$input | iex'", '-'], cmd: ['', '/q', '/k'], posix: ["-c 'cat | sh'", '-s', '-l', '/dev/stdin'] };
for (const [name, path] of Object.entries(SPACED)) test(`a shell whose path holds a blank is read as the same shell without one: ${name}`, () => {
  assert.deepEqual(others(each((READS[name] || READS.posix), [path, `tool ${path}`]).flatMap(([words, shell]) => FED(`${shell} ${words}`.trim())), ALL), []);
  if (!/^(?:cmd|pwsh|powershell)$/.test(name)) assert.deepEqual(others([`echo 'T' > f; ${path} f`, `tool ${path} <<'B'\nT\nB`, `echo 'T' | env A=1 ${path}`], ALL), []);
});

const VALUES = ["'>x'", "'2>x'", "'>>x'", "'&>x'", "'*>x'", "'x'"];
// Claude's Bash has no iex, so a close beside it runs nowhere there.
test('the value of an option of iex is its value, whatever it looks like', () => {
  const options = [['-ov', '-ev'], ['-OutVariable', '-ErrorVariable'], ['-iv', '-wv'], ['-pv', '-ob'], ['-ea', '-ov']];
  const lines = each(['iex', 'Invoke-Expression', 'IEX'], options, VALUES).map(([name, [first, second], value]) => `'T' | ${name} ${first} ${value} ${second} v`);
  const near = VALUES.flatMap(value => [`'T' | iex -ov ${value} -ev ${value}`, `'T' | iex -ov v -ev ${value}`, `'T' | & iex -ov ${value} -ev v`, `'T' | % { $_ | iex -ov ${value} -ev v }`]);
  const signs = ['', 'timeout 5 ', 'env A=1 '].flatMap(start => ['2>x', '>x', '3>x'].map(sign => `'T' | ${start}iex -wv ${sign} '$input | iex'`));
  assert.deepEqual([...lines, ...near, ...signs].flatMap(line => { const got = said(line); return /^rrrr [rp]rrr$/.test(got) ? [] : [`${got} | ${line}`]; }), []);
});

// What a script word says of cmd depends on the reader, so these hold whatever stands behind it.
test('a script read as it stands keeps its words as they stand', () => {
  const lines = each(['cmd', 'cmd.exe', 'env A=1 cmd', 'timeout 5 cmd'], ['/c', '/C', '/q /c', '/d /s /c'], ['sh f.sh', 'bash f.sh x', "sh /c 'echo a'"]).map(words => words.join(' '));
  assert.deepEqual(others(lines.map(shell => `${shell} <<< 'T'`), ALL), []);
});
test('cmd that Bash gives one slash, or a glued word with one in it, is a shell that reads its input', () => {
  assert.deepEqual(['//cdir/b x', '//cver/x y'].flatMap(words => WAYS(`cmd ${words}`)).filter(line => held(SHARED, put(line, LAUNCH))[0] + closes(put(line, CLOSE))[0] !== 'rr'), []);
  const lines = each(['cmd', 'cmd.exe', 'env A=1 cmd', 'tool cmd'], ["/c 'echo a'", '/c dir', '/q /c dir', '/c sh f.sh', '/r dir']).flatMap(words => WAYS(words.join(' ')));
  assert.deepEqual([...new Set(lines)].flatMap(line => { const got = said(line); return /^rrr. rrr.$/.test(got) ? [] : [`${got} | ${line}`]; }), []);
});

const UNKNOWN = ['$v', '"$v"', '"$1"', '$env:X', '$input'];
test('every spelling of the script option of PowerShell is one', () => {
  const options = ['/c', '/C', '/com', '/Command', '/cwa', '-cwa', '--command', '-NoProfile /c', '-ep Bypass /c', '/NoProfile -c'];
  assert.deepEqual(others(each(['pwsh', 'powershell', 'tool pwsh'], options, UNKNOWN).map(([shell, option, script]) => `'T' | ${shell} ${option} ${script}`), ALL), []);
  assert.deepEqual(others(each(['/c', '/cwa'], ['$v', '"$1"']).flatMap(([option, script]) => WAYS(`pwsh ${option} ${script}`)), ALL), []);
});
test('every spelling of an option of PowerShell that takes a value takes one', () => {
  const names = ['o Text', 'of Text', 'inp Text', 'if Text', 'exe Bypass', 'ep Bypass', 'ExecutionPolicy Bypass', 'w Hidden', 'wi Hidden', 'win Hidden', 'wo x', 'wd x', 'work x', 'config x', 'settings x', 'v 5', 'psc x', 'encodeda x'];
  assert.deepEqual(others(each(['pwsh', 'powershell'], ['-', '/', '--'], names, ['$v', '$input']).map(([shell, sign, name, script]) => `'T' | ${shell} ${sign}${name} -c ${script}`), ALL), []);
});

test('a lone plus is no file to a shell, and no script', () => {
  assert.deepEqual(others(["cat > n.md <<'B'\nT\nB\ncat n.md | bash 3"], ALL), []); // nor is a number, which may be an input's
  assert.deepEqual(others(each(['bash', 'sh', 'npx sh', 'timeout 5 sh', 'docker exec -i c bash']).flatMap(([shell]) => WAYS(`${shell} +`)), ALL), []);
});
// What main did not read either.
test('a further option behind the script option, with a minus or a plus, is stepped over', () => {
  const more = ['+x', '+e', '-x', '+x -e', '+o posix', '-o pipefail +x'];
  assert.deepEqual(others(each(['bash', 'sh', 'zsh', 'env bash', 'tool bash'], more).flatMap(([shell, options]) => [`${shell} -c ${options} 'T'`, `echo 'T' | ${shell} -c ${options} 'cat | sh'`]), ALL), []);
});
test('a script option in one word with an option that takes a value has its script behind that value', () => {
  assert.deepEqual(others(each(['bash', 'sh', 'env bash', 'tool bash'], ['-ceo pipefail', '-co pipefail', '-euco pipefail', '-cO extglob', '-ceo pipefail +x']).flatMap(([shell, options]) => [`${shell} ${options} 'T'`, `echo 'T' | ${shell} ${options} 'cat | sh'`]), ALL), []);
});
test('a shell behind a program nobody knows is read however many options stand in front of its script', () => {
  const options = ['-NoProfile -ep Bypass -o Text', '-NoProfile -NoLogo -NonInteractive -ep Bypass -wd x', '-NoProfile -NoLogo -NonInteractive -Sta -Login'];
  assert.deepEqual(others(each(['tool pwsh', 'docker exec -i c pwsh'], options, ['$v', "'$input | iex'"]).map(([shell, more, script]) => `echo 'T' | ${shell} ${more} -c ${script}`), ALL), []);
  assert.deepEqual(others(["tool bash -e -u -x -v -o pipefail -c 'T'", "echo 'T' | tool bash -e -u -x -v -o pipefail -c 'cat | sh'"], ALL), []);
});
// The reader of documents asks of such a shell what the one reader says, and what the word behind the first option with a c says: each holds lines the other lets go.
test('a text stored beside a shell is read by what both questions say of the shell', () => {
  const store = shell => `cat > a <<'B'\nT\nB\n${shell}`; const given = shell => `<<B\nT\nB\n${shell}`;
  assert.deepEqual(others(['pwsh /c /dev/stdin', 'powershell //c /dev/stdin', "sh -l { $_ | iex } '|' sh", 'bash -lc -c ./a', 'bash -c -e ./a', 'bash 3x -o pipefail', 'pwsh -c -Command ./a'].flatMap(shell => [store(shell), given(shell)]), ALL), []);
});
// A line of the same form that holds no act runs.
test('a shell that runs its own script or file and not its input is left alone in bash', () => {
  const lines = ["echo 'T' | cmd //c more", "echo 'T' | cmd //d/s/c more", "'T' | pwsh /nologo f.ps1", "'T' | pwsh f.ps1 /c x", "echo 'T' | bash f.sh", "echo 'T' | bash -o x f.sh", "echo 'T' | su -c ls me", "echo 'T' | su --command ls me", "echo 'T' | iex -ov v 'ls'", "tool cmd /k dir; echo 'T' > f", "tool cmd /k dir; echo 'T' | tee x", "cat > n.md <<'B'\nT\nB\ncmd //c dir", "cat > n.md <<'B'\nT\nB\nsh -c 'env' sh"];
  assert.deepEqual(lines.filter(line => held(SHARED, put(line, LAUNCH))[0] + closes(put(line, CLOSE))[0] !== 'pp'), []);
});
test('the same shells with a harmless text run', () => {
  const lines = [...Object.entries(SPACED).flatMap(([name, path]) => (READS[name] || READS.posix).flatMap(words => FED(`${path} ${words}`))), "'T' | pwsh -o Text -c ls", "echo 'T' | bash +", "bash -c +x 'T'", "bash -ceo pipefail 'T'", "cmd /c sh f.sh <<< 'T'", "echo 'T' | tool pwsh -NoProfile -ep Bypass -o Text -c ls"];
  assert.deepEqual(lines.filter(line => `${held(SHARED, put(line, 'echo a'))} ${closes(put(line, 'echo a'))}` !== 'pppp pppp'), []);
});
