'use strict';

// Random command lines for the push reader (toolkit-push-reader.cjs), made from hostile pieces with a few
// characters changed, and what a real shell makes of each line the reader accepts.
//
// Bash lines are run, with nothing but stand-ins to run: PATH holds only a stand-in git, gh and cat, the
// home folder is the line's own scratch folder, and the runner stops at once when a shell, a Windows
// program or anything but the stand-in git can be found. No piece names a folder outside its own.
//
// PowerShell lines are never run, only parsed by PowerShell's own parser (parse-powershell-lines.ps1).
// Running generated ones once opened Windows programs on a person's screen: `$B = main` runs `main`.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { readPushes } = require('../../scripts/toolkit-push-reader.cjs');
const { POWERSHELL_QUOTES: Q } = require('./hostile-inputs.cjs');

const SHARED_JOINTS = ['\n', '\n', '; ', ' && ', ' || ', ' | ', ' & ', ' ', '\n\n', '\n#', '\t', ';', '&&'];

const BASH = {
  pushes: ['git push', 'git push origin feature', 'git push --force origin feature', 'git push origin HEAD:main', 'git push origin $B', 'git push origin "$B"', 'git push origin ${B}',
    "git push origin 'fea'ture", 'git push origin +feature', 'git "push" origin x', 'git pu\\sh origin x', 'git -C sub push origin feature', 'git -c core.pager=cat push origin x',
    "git $'push' origin x", 'git push origin feature # note', "git push origin feature # it's", 'git push origin feature 2>&1 | tail -3', 'git push origin feature >out 2>&1',
    'git push \\\n  origin feature', 'git push origin feature && git status', 'git push $X origin feature', 'git push --dry-run origin feature\\ ', '"git" push origin x',
    'git push origin $(echo feature)', 'git push origin `echo x`', 'git push origin {a,b}', 'git push origin a{b', 'git push origin fe*', 'git push origin ~', 'git push origin "a b"', 'git push origin a\\\nb',
    'A=$B git push origin $B', 'git push origin 12>&1 x', "git push origin $''", 'git push $B\\\nX origin', 'git push "$B\\\nX" origin', 'git push "$\\\nB" origin', 'git push --forc{e.\\\n.f} origin', 'git push "a \\\nb"', 'git push $B origin {B}>f', 'git push $B origin 2\\\n>f'],
  others: ['', 'B=main', 'B=feature', 'export B=other', 'export B', 'B=feature; B=$(echo x)', 'false && B=main', 'true || B=main', 'B=a git status', 'B=old; B=main X=$B', 'B=main | cat', '(B=main)', 'X=--force', "X=''", 'cd sub', 'cd "sub"',
    'cd sub || exit 1', 'set -e', 'set -euo pipefail', 'set +e', "echo it's", "echo a # it's", "# it's", "echo 'x", 'echo "a', 'echo "a # b"', 'echo a#b', 'echo $#', 'echo ${#B}', 'echo ${B#x}', 'echo $((1+1))',
    'echo $((1<<2))', 'echo \\', "echo \\'", 'echo "\\"', "echo $'a\\'b'", 'echo $"x"', 'git config alias.p push', 'git status', 'true', 'false', 'test -f x', '[ -f x ]', 'if true; then', 'for i in 1 2; do', 'f() {', '{', '(',
    'case x in', 'x)', 'alias git=echo', 'eval', 'exec', 'bash -c', "bash <<'EOF'", "cat <<'EOF'", 'cat <<EOF', 'cat <<-EOF', "cat <<'E OF'", 'cat <<\\EOF', "cat <<'EOF' | bash", "cat <<'EOF' > f", 'cat <<A <<B',
    "git commit -m \"$(cat <<'EOF'", "git commit -F - <<'EOF'", 'echo "$(cat <<EOF', 'cat <<< x', 'cat < f', 'echo > "f f"', 'echo git push origin z', "printf 'git push\\n' > s.sh", 'printf -v B main', '. ./s.sh', 'echo git push origin z | bash',
    'xargs git', 'while read l; do', 'read B', 'time', '!', 'command', 'env', 'sudo', 'nohup', 'timeout 5', 'EOF', 'EOF\n)"', '\tEOF', 'EOF ', ' EOF', 'EOF)"', ')"', 'A\nB', 'E OF', 'fi', 'done', 'esac', ';;', '}', ')', "'", '"',
    'echo done', 'git p origin x', 'cat f', '# end', 'BX=--force', 'B=main export B', 'B=main export BX', 'B=main :', 'POSIXLY_CORRECT=1', 'echo {B}>f', 'echo {a[0]}>f', 'echo ${B}>f', "printf 'a%n' B", "printf '%%n' B", 'printf "$B" B', "[ -v 'a[B=5]' ]", "test -v 'a[B=5]'", "B='-v a[B=5]'", '[ $B ]', '[ -n "$B" ]',
    'wait -n -p B', 'export B=other >no/f', 'B=other >no/f', 'cd sub >no/f', 'cd sub 2>/dev/null', 'echo "$\\\n(git push origin z)"', "[ -v 'a[$(git push origin z)]' ]", "printf '%n' 'a[$(git push origin z)]'"],
  joints: [...SHARED_JOINTS, ' \\\n'],
  characters: ['"', "'", '\\', '$', '(', ')', '#', ' ', '\n', ';', '&', '|', '<', '>', '{', '}', '`', '\t', '!', '*', '=', '$(', '"$(', ')"', "$'", 'EOF', '<<EOF\n', '~', '[', ']', '\r', '1', ','],
};

const POWERSHELL = {
  pushes: ['git push', 'git push origin feature', 'git push --force origin feature', 'git push origin HEAD:main', 'git push origin $B', 'git push origin "$B"', 'git push origin ${B}', "git push origin 'fea'ture", 'git push origin "fea"ture',
    'git push origin +feature', 'git "push" origin x', 'git pu`sh origin x', 'git -C sub push origin feature', 'git push origin feature # note', "git push origin feature # it's", 'git push origin feature 2>&1 | Out-String',
    'git push origin feature *> out', 'git push `\n  origin feature', 'git push origin feature && git status', 'git push @a', 'git push @("a","b")', 'git push origin a,b', 'git push origin $(echo feature)', 'git push origin (echo x)',
    '& git push origin x', "& 'git' push origin x", 'git push origin "a b"', 'git push origin a#b', 'git push --% origin %B%', 'git push -- origin x', 'git push origin "x$B"', 'git push origin $B.x', 'git push origin "$B:x"', 'git push origin "$:x"',
    'git push origin "${B}:x"', 'git push origin $env:B', 'git push origin a\\', 'git push origin {x}', "git push origin 'it''s'"],
  others: ['', "$B = 'main'", '$B = "feature"', '$B = main', "$b = 'other'", '$B = git status', "$B += 'x'", "$B, $C = 'a', 'b'", "[string]$B = 'x'", "$env:B = 'z'", "$env:GIT_DIR = 'z'", "$global:B = 'main'", "$B = 'a' + 'b'",
    "$B = 'a','b'", "$B='main'", 'false && $B', "$B = 'x'; $B = $null", 'Set-Location sub', 'cd sub', "cd 'sub'", 'cd..', "echo 'x", 'echo "a', "echo it's", "echo a # it's", "# it's", '<# a', '#>', "@'", "'@", '@"', '"@', "$x = @'",
    'echo $("a', 'echo `"', "echo 'a''b'", 'echo "a""b"', `echo ${Q['left-single']}a`, `echo ${Q['left-double']}a`, 'if ($true) {', '}', '{', '(', ')', 'foreach ($i in 1) {', 'function git {', 'Set-Alias git echo', 'Invoke-Expression',
    'iex', "'git push' | iex", 'echo git push origin z', "echo 'git push' > f.txt", 'Get-Content f.txt', '. ./f.ps1', '& { git push origin q }', 'git status', 'try {', '} catch {}', 'return', 'exit', 'echo ${B}', 'echo $B[0]', 'echo $($B)',
    'echo --%', 'Write-Output x', 'Write-Output main -OutVariable B', 'Set-Variable B main', "Write-Output $($B = 'main')", '"$(cd sub)"', 'Invoke-WebRequest x -SessionVariable B', 'Write-Output main > variable:B'],
  joints: [...SHARED_JOINTS, ' `\n'],
  characters: ['"', "'", '`', '$', '(', ')', '#', ' ', '\n', ';', '&', '|', '<', '>', '{', '}', '@', '\t', '!', ',', '=', '$(', '"$(', ')"', "''", '""', '\\', '[', ']', '.', '-', '%', Q['right-single'], Q['right-double'], String.fromCodePoint(0x2013), String.fromCodePoint(0xa0)],
};

// A seeded generator: the same seed gives the same lines on every system.
function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// `count` lines the reader accepts, each with the pushes it read, and a few that name no push.
function acceptedLines({ pushes, others, joints, characters }, { seed, count, shell, folder }) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const lines = [];
  const tried = new Set();
  while (lines.length < count) {
    assert.ok(tried.size < count * 400, 'the generator still finds lines the reader accepts');
    let text = '';
    for (let pieces = 1 + Math.floor(next() * 5); pieces > 0; pieces -= 1) text += pick(next() < 0.45 ? pushes : others) + pick(joints);
    for (let changes = Math.floor(next() * 4); changes > 0; changes -= 1) {
      const at = Math.floor(next() * text.length);
      text = next() < 0.6 ? text.slice(0, at) + pick(characters) + text.slice(at) : text.slice(0, at) + text.slice(at + 1);
    }
    const keep = next();
    if (tried.has(text)) continue;
    tried.add(text);
    const read = readPushes(text, { folder, shell });
    if (read.refusal || (!read.readings.length && keep > 0.02)) continue;
    lines.push({ text, pushes: read.readings.flat().filter((entry) => entry.sub === 'push' && !entry.stored) });
  }
  return lines;
}

// ---- bash --------------------------------------------------------------------------------------

// The bash beside git on Windows, and its folder of core programs.
function bashProgram() {
  if (process.platform !== 'win32') return '/usr/bin/bash';
  return path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'usr', 'bin', 'bash.exe');
}
// The names of every command bash runs itself, which are the ones that can change its variables or folder.
const bashBuiltins = () => execFileSync(bashProgram(), ['--noprofile', '--norc', '-c', 'compgen -b'], { encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean);
const posixPath = (file) => file.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`);

// Each stand-in writes a file of its own (its process), since two that run at once would mix in one.
const STAND_IN = (name) => `#!/usr/bin/bash\n{ printf '%s\\037${name}' "\${PWD#"$LINE_FOLDER"}"; printf '\\037%s' "$@"; printf '\\036'; } >> "$LINE_LOG.$$"\n`;
const CAT = '#!/usr/bin/bash\nif [ $# -gt 0 ]; then exec < "$1" || exit 1; fi\nwhile IFS= read -r line || [ -n "$line" ]; do printf "%s\\n" "$line"; done\n';
const RUNNER = (programs) => `export PATH="${programs}"
for name in main start mintty ssh cygstart powershell pwsh cmd explorer bash sh curl; do command -v "$name" >/dev/null && exit 9; done
[ "$(command -v git)" = "${programs}/git" ] || exit 9
for file in "$1"/*/line.sh; do
  folder="\${file%/line.sh}"
  cd "$folder/work" || exit 1
  HOME="$folder/work" LINE_FOLDER="$folder/work" LINE_LOG="$folder/log" /usr/bin/timeout 10 /usr/bin/bash --noprofile --norc "$file" </dev/null >/dev/null 2>&1
done
exit 0
`;

// Runs each of `lines` ({ text }) in bash and returns what `read` makes of them, each one now with its
// `folder` and its `records`: the folder, program and words of every stand-in it started, as [place,
// program, ...words]. A stand-in the time limit stopped before it had written its end is no record.
async function inBash(lines, read, jobs = Math.max(2, Math.min(8, os.availableParallelism()))) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-push-lines-')));
  try {
    const programs = path.join(scratch, 'programs');
    fs.mkdirSync(programs);
    for (const [name, text] of [['git', STAND_IN('git')], ['gh', STAND_IN('gh')], ['cat', CAT]]) fs.writeFileSync(path.join(programs, name), text, { mode: 0o755 });
    const runner = path.join(scratch, 'runner.sh');
    fs.writeFileSync(runner, RUNNER(posixPath(programs)));
    lines.forEach((line, index) => {
      line.folder = path.join(scratch, `job${index % jobs}`, String(index).padStart(6, '0'));
      fs.mkdirSync(path.join(line.folder, 'work', 'sub'), { recursive: true });
      fs.writeFileSync(path.join(line.folder, 'line.sh'), line.text);
    });
    await Promise.all(Array.from({ length: Math.min(jobs, lines.length) }, (_, job) => new Promise((resolve, reject) => {
      const child = spawn(bashProgram(), ['--noprofile', '--norc', posixPath(runner), posixPath(path.join(scratch, `job${job}`))], { env: { ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}), PATH: '' }, stdio: 'ignore', windowsHide: true });
      child.on('error', reject);
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`the line runner stopped with code ${code}: a program other than the stand-ins was found`))));
    })));
    for (const line of lines) {
      const logs = fs.readdirSync(line.folder).filter((name) => name.startsWith('log.'));
      line.records = logs.flatMap((name) => fs.readFileSync(path.join(line.folder, name), 'utf8').split('\x1e').slice(0, -1)).map((record) => record.split('\x1f'));
    }
    return read(lines);
  } finally { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); }
}

// What the stand-ins of each bash line in `texts` recorded: [program, ...words] for each one it started.
const bashRecords = (texts) => inBash(texts.map((text) => ({ text })), (lines) => lines.map(({ records }) => records.map(([, ...words]) => words)));

// Runs `count` accepted bash lines and returns { lines, pushed, missed }: how many pushes the stand-in git
// got, and each one the reader did not report word for word in the same folder.
function runBashLines({ seed, count }) {
  const start = path.resolve(os.tmpdir(), 'toolkit-push-lines-start');
  return inBash(acceptedLines(BASH, { seed, count, shell: 'posix', folder: start }), (lines) => {
    let pushed = 0;
    const missed = [];
    for (const { text, folder, pushes, records } of lines) {
      for (const [place, program, ...words] of records) {
        if (program !== 'git') continue;
        let at = 0;
        let target = path.join(start, place);
        for (; at < words.length && words[at].startsWith('-'); at += 1) { if (words[at] === '-C') target = path.resolve(target, words[at += 1] ?? ''); else if (words[at] === '-c') at += 1; }
        // `p` is the alias one piece writes for push: the stand-in shows it would have pushed.
        if (words[at] !== 'push' && !(words[at] === 'p' && /alias\.p push/.test(text))) continue;
        pushed += 1;
        const args = JSON.stringify(words.slice(at + 1));
        // A folder under ~ is the case's own home there and this computer's here, and a folder that is not
        // there is refused by the push check, so for those only the words are compared.
        const placed = (push) => text.includes('~') || path.resolve(push.folder) === target || !fs.existsSync(path.join(folder, 'work', path.relative(start, push.folder)));
        if (!pushes.some((push) => JSON.stringify(push.args) === args && placed(push))) missed.push(`${JSON.stringify(text)} pushed ${args} in ${place || 'its folder'}, read as ${JSON.stringify(pushes.map((push) => push.args))}`);
      }
    }
    return { lines: lines.length, pushed, missed };
  });
}

// ---- PowerShell --------------------------------------------------------------------------------

// PowerShell's own short names for its commands: [name, command].
const powershellAliases = () => execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', "Get-Alias | ForEach-Object { $_.Name + '=' + $_.Definition }"], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).filter(Boolean).map((line) => line.split('='));
const hasPowerShell = () => spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Version'], { encoding: 'utf8', windowsHide: true }).status === 0;

// Parses `count` accepted PowerShell lines and returns { lines, pushed, missed }: how many pushes
// PowerShell's parser finds, and each one the reader did not report. A value only a variable holds counts
// as a match, since the parser does not know it.
function parsePowerShellLines({ seed, count }) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-push-lines-'));
  try {
    const folder = path.join(scratch, 'start');
    const lines = acceptedLines(POWERSHELL, { seed, count, shell: 'powershell', folder });
    const [from, to] = ['lines.json', 'parsed.json'].map((name) => path.join(scratch, name));
    fs.writeFileSync(from, JSON.stringify(lines.map((line) => line.text)));
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'parse-powershell-lines.ps1'), '-LinesFile', from, '-OutputFile', to], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(fs.readFileSync(to, 'utf8').replace(/^\ufeff/, ''));
    assert.equal(parsed.length, lines.length, 'every line was parsed');
    let pushed = 0;
    const missed = [];
    lines.forEach(({ text, pushes }, index) => {
      // PowerShell runs nothing of a line it cannot parse.
      if (parsed[index].errors) return;
      for (const { name, words, variables, offset } of parsed[index].commands) {
        const values = words.map((word) => word.value);
        if (name ? !/^git(?:\.exe)?$/i.test(name) : !values.includes('push')) continue;
        let at = 1;
        let target = folder;
        for (; typeof values[at] === 'string' && values[at].startsWith('-'); at += 1) { if (values[at] === '-C') target = path.resolve(folder, values[at += 1] ?? ''); else if (values[at] === '-c') at += 1; }
        // A command the parser does not know counts only before the last push in the line, where reading stops.
        if (values[at] !== 'push' && !((values[at] === null || values[at] === '?') && /push/i.test(text.slice(offset)))) continue;
        pushed += 1;
        const args = values.slice(at + 1);
        const same = (push) => variables.every((variable) => /^(?:env:)?\w+$/.test(variable)) && push.args.length === args.length && args.every((arg, word) => arg === null || arg === push.args[word]) && (/(?:cd|location)/i.test(text.replace(/["']/g, '')) || path.resolve(push.folder) === target);
        if (!pushes.some(same)) missed.push(`${JSON.stringify(text)} pushes ${JSON.stringify(args)}, read as ${JSON.stringify(pushes.map((push) => push.args))}`);
      }
    });
    return { lines: lines.length, pushed, missed };
  } finally { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); }
}

module.exports = Object.freeze({ bashBuiltins, bashProgram, bashRecords, hasPowerShell, parsePowerShellLines, powershellAliases, runBashLines });
