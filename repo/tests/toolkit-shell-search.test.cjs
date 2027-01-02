'use strict';

// A random search with fixed seeds: lines that give a shell a text in ways nobody wrote down, asked of the merge hold and of the closing check in all
// four readers, and as lists of words. Every line that was stopped stays stopped (the numbers in toolkit-shell-search-held.json), and no way out stands in front of the two
// questions that each command of a shell's script is asked. The lines (toolkit-shell-search-support.cjs) are only ever read, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const hold = require('../scripts/toolkit-merge-hold.cjs'); const closure = require('../scripts/toolkit-issue-closure.cjs');
const { executableCommands, scriptContext } = require('../scripts/toolkit-shell-call.cjs');
const { SHELLS, readsStdin } = require('../scripts/toolkit-shell-piped.cjs');
const { CLOSE, GUARDS, LAUNCH, READERS, closes, context, held } = require('./toolkit-shell-checks-support.cjs');
const { LINES, LISTS, load, save, unpacked } = require('./toolkit-shell-search-support.cjs');

const SHARED = context({ after: test.after }); // one repository for every line: each is only read
const put = (line, text) => line.replace(/(?<![\w$-])T(?!\w)/g, () => text);
const given = (list, text) => ({ cwd: SHARED.repo, tool_name: 'shell', tool_input: { command: list.map(word => put(word, text)) } });
const CHECKS = {
  launch: line => held(SHARED, put(line, LAUNCH)), close: line => closes(put(line, CLOSE)),
  list: list => `${hold.decide(given(list, LAUNCH), { ...SHARED.options, host: 'codex' })?.deny ? 'r' : 'p'}${closure.issueClosureDecision(given(list, CLOSE), { guard: GUARDS[0], bashMayBePowershell: true })?.deny ? 'r' : 'p'}`,
};
const ALL = { launch: LINES, close: LINES, list: LISTS };
const PARTS = 4; const answers = Object.fromEntries(Object.keys(CHECKS).map(check => [check, []])); // in parts, so that a slow computer shows how far it came
const ask = (check, at) => (answers[check][at] ??= CHECKS[check](ALL[check][at]));

if (process.argv.includes('--write')) {
  for (const check of Object.keys(CHECKS)) for (const at of ALL[check].keys()) ask(check, at);
  save(answers);
} else {
  const stopped = load();
  for (const check of Object.keys(CHECKS)) for (let part = 0; part < PARTS; part += 1) test(`random lines, ${check}, part ${part + 1} of ${PARTS}: each that was stopped is stopped`, () => {
    const freed = []; let asked = 0;
    for (const [readers, numbers] of Object.entries(stopped[check])) for (const at of unpacked(numbers)) { if (at % PARTS !== part) continue; asked += 1; const said = ask(check, at); if ([...readers].some(reader => said[reader - 1] !== 'r')) freed.push(`${said}, and was stopped in ${readers}: ${JSON.stringify(ALL[check][at])}`); }
    assert.ok(asked > ALL[check].length / PARTS / 4, 'the lines were asked'); assert.deepEqual(freed, []);
  });
  // The break list: each place of the one reader, and of what asks it, that passes a word over, ends a reading or lets a line go, with four lines that it
  // must not let go by. A list of words is asked as one app gives it, a line in all four readers.
  const BREAK = {
    'a printed text that bash is given as it stands': ["echo 'T' | bash -c '$SHELL -s; true'", "echo 'T' | bash -c \"sh --norc; echo x\"", "echo 'T' | pwsh -c \"pwsh -NoLogo -\"", "printf '%s' 'T' | sh -c 'env A=1 dash'"],
    'iex in bash': ["'T' | pwsh -c 'ls; $input | iex -wv w'", "'T' | pwsh -c '& { $input | iex }'", "'T' | bash -c 'pwsh -c \"iex \\$input\"'", "'T' | powershell -Comma 'if (1) { iex $input }'"],
    'cmd that runs its script and no more': ["echo 'T' | cmd /s /k dir", "echo 'T' | cmd //k dir", "echo 'T' | cmd.exe /v:on /k ver", "echo 'T' | cmd /k"],
    'the value of an option': ["echo 'T' | bash -O extglob", "echo 'T' | bash +O extglob -o pipefail", "echo 'T' | pwsh -custom p -NoProfile", "echo 'T' | pwsh --inputformat Text -"],
    'the script of a list of words': [['bash', '-o', 'pipefail', '-c', 'T'], ['sh', '-ec', 'T', 'x'], ['pwsh', '-wd', 'x', '-c', 'T'], ['cmd', '/d', '/v:on', '/s', '/c', 'T']],
    'a value in the place of a command': ["echo 'T' | bash -c '$(cat)' x", "echo 'T' | sh -c \"$(cat)\"", "echo 'T' | pwsh -c \"$(cat)\"", "echo 'T' | bash -c '. /dev/stdin' a b"],
    'the words behind a script': ["bash -c '$3' a b c 'T'", "bash -c 'eval \"$2\"' a b 'T'", "sh -c '\"$@\"' x T", "bash -o pipefail -c 'sh -c \"$1\"' x 'T'"],
    'a script that is told': ["echo 'T' | bash <(cat)", "cat <<'B' | bash -c 'sh'\nT\nB", "(echo 'T'; echo ls) | bash -c 'timeout 9 bash'", "v=$(cat <<'B'\nT\nB\n); bash -c \"$v\""],
    'a document in a document': ["bash <<'A'\nsh <<'B'\nT\nB\nA", "sh -x <<'A'\nbash +x <<'B'\nT\nB\nA", "bash -s a <<'A'\ncat <<'B' | sh -\nT\nB\nA", "cat <<'A' | bash +e\nsh -c \"$(cat <<'B'\nT\nB\n)\"\nA"],
    'which word is the shell': ["echo 'T' | tool \"/opt/b c/sh\" -x", "echo 'T' | tool '/opt/b c/bash' --norc", "echo 'T' | xargs -0 '/opt/b c/sh' -c", "'T' | & 'C:/a b/pwsh.exe' -NoLogo -"],
    'a program that passes its input on': ["echo 'T' | start /wait sh", "echo 'T' | start \"a b\" bash -s", "echo 'T' | start /b cmd /q", "echo 'T' | cat | start pwsh -"],
    'how far behind a program is looked': ['tool sh -e -u -x -v -f -n +x -c T', 'tool a b sh --norc --noprofile -e -u -x -o pipefail -c T', 'tool pwsh -NoLogo -NoProfile -NonInteractive -ep Bypass -w Hidden -c T', 'tool bash -e sh -e -u -x -v -f -n +x -c T'],
    'a redirection that is only a word': ["cmd /c '>x' sh -c 'T'", 'cmd //c "2>x" T', "cmd /c bash f.sh '<<<' 'T'", "env A=1 cmd /q/c '>x' T"],
    'the file of a shell': ["echo 'T' | pwsh -File f.ps1 -; echo 'T' | sh", "echo 'T' > f.sh; bash f.sh -c ls", "echo 'T' > f.ps1; pwsh -o Text f.ps1", "echo 'T' > a; bash --rcfile a -i"],
    'a script that no one sees': ["echo 'T' | bash -c '$X'", "printf 'T' | sh -c 'nice \"$X\"'", "printf '%s' \"T\" | bash -c 'timeout 5 $(cat)'", "echo \"T\" | pwsh -c '& $X'"],
    'a stored text beside a shell with two script options': ["cat > a <<'B'\nT\nB\nbash -lc -c ./a", "<<B\nT\nB\nsh -c -e ls", "bash 3x -o pipefail\ncat > 3x <<'B'\nT\nB", "cat > a <<'B'\nT\nB\nls; pwsh -c -Command ./a"],
    'a shell that su starts': ["echo 'T' | su me", "echo 'T' | su - me /c", "echo 'T' | su -l me --shell /bin/sh", "echo 'T' | su me -s /bin/bash"],
  };
  for (const [place, lines] of Object.entries(BREAK)) test(`break list, ${place}: none of four lines gets by`, () => {
    assert.equal(lines.length, 4); const ask = line => (Array.isArray(line) ? CHECKS.list(line) : CHECKS.launch(line) + CHECKS.close(line));
    assert.deepEqual(lines.filter(line => ask(line).includes('p')).map(line => `${ask(line)} | ${JSON.stringify(line)}`), []);
  });

  // The two questions are asked here of every command that the shared reader gives, in the same words as the rule: does it read its input, and, in the
  // script of a shell, does a value stand in its place. A line with one that says yes is stopped, whatever else is said of it. Left out are the two
  // ways out, each with a test of its own below: what bash is given by an echo in front as one plain text, and iex in bash for the closing check.
  test('a line with a command that runs its input is stopped, whatever stands around that command', () => {
    const freed = []; let asked = 0;
    for (const [at, line] of LINES.entries()) if (!/ # a [^]*T/.test(line)) for (const [reader, [host, tool_name]] of READERS.entries()) {
      const calls = executableCommands(put(line, LAUNCH), 0, scriptContext({ tool_name }, { bashMayBePowershell: host === 'codex' })).calls;
      const runs = calls.some(({ program, inside, plain }) => !(plain && plain !== LAUNCH) && (readsStdin(program.filter(word => !/^__heredoc_\d+__$/.test(word))) || (inside && /^["']?\$[\w{]/.test(program[0] || '')))); if (!runs) continue;
      asked += 1; if (ask('launch', at)[reader] !== 'r') freed.push(`${tool_name}: ${line}`);
    }
    assert.ok(asked > LINES.length, 'the lines were asked'); assert.deepEqual(freed, []);
  });
  test('the first way out: iex in Claude\'s Bash, for the closing check only, and only as a program that bash itself is given', () => {
    const said = line => `${CHECKS.launch(line)} ${CHECKS.close(line)}`;
    for (const line of ["echo 'T' | iex", "sh -c \"echo 'T' | iex\""]) assert.equal(said(line), 'rrrr prrr', line);
    for (const line of ["echo 'T' | pwsh -Command '$input | iex'", "echo 'T' | pwsh -Command iex", "echo 'T' | sh", "echo 'T' | eval", "echo 'T' | env -S 'iex'", "echo 'T' | iex; cat f | sh", "echo \"echo 'T' | iex\" | pwsh -"]) assert.equal(said(line), 'rrrr rrrr', line);
  });
  test('the second way out: one plain text of an echo in front that starts only programs that print', () => {
    const said = line => `${CHECKS.launch(line)} ${CHECKS.close(line)}`;
    assert.equal(said("echo 'T' > a.md; echo 'git status' | bash"), 'pppp pppp');
    for (const beside of ["echo 'sh f' | bash", "echo 'git status; ./f' | bash", "echo 'ls $(sh f)' | bash", "echo \"$v\" | bash", "cat g | bash", "printf 'ls' | bash", "echo 'ls' 'sh f' | bash", "echo ls | cat - g | bash", "echo 'ls' | bash < g", "echo 'ls' | bash <<< \"$v\"", "cat g | echo 'ls' | bash", "echo 'ls' || bash < g", "echo 'ls'; cat g | bash"]) assert.equal(said(`echo 'T' > a.md; ${beside}`), 'rrrr rrrr', beside);
  });
  test('each shell of the shared list is drawn or stands in the closed test', () => {
    const { KINDS } = require('./toolkit-shell-closed-support.cjs'); assert.ok(Object.keys(KINDS).every(name => SHELLS.test(name) || /^(?:\.|source)$/.test(name))); assert.equal(new Set(LINES).size, LINES.length);
  });
}
