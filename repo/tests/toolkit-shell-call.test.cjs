'use strict';

const closureReader = require('../scripts/toolkit-shell-call.cjs');
require('node:test')('executable closure reader separates scripts from data without changing generic words', () => {
  const assert = require('node:assert/strict');
  for (const command of ['echo "gh issue close 1"', 'grep -rn "gh pr create" docs', "cat <<'EOF'\ngh issue close later\nEOF", "Write-Output @'\ngh pr edit later\n'@", 'for x in a b; do echo "gh pr edit $x"; done']) assert.equal(closureReader.closureWriteCandidate({ tool_name:'Bash',tool_input:{command} }), false, command);
  for (const command of ['bash -c "gh issue close 1"', "bash <<'EOF'\ngh issue close 1\nEOF", 'for x in a b; do gh issue close 1; done', '& { gh pr edit 7 --body Safe }']) assert.equal(closureReader.closureWriteCandidate({ tool_name:'Bash',tool_input:{command} }), true, command);
  assert.equal(closureReader.executableCommands('git push origin feature && gh pr create --title T --body B')[1].movesTarget, false);
  assert.equal(closureReader.executableCommands('cd another; gh pr edit 7 --body B')[1].movesTarget, true);
  for (const prefix of ['export GH_REPO=other.test/app', 'unset GH_REPO', "eval 'cd another'", "eval 'GH_REPO=other.test/app'"]) assert.equal(closureReader.executableCommands(prefix + '; gh pr edit 7 --body B').at(-1).movesTarget, true, prefix);
  assert.equal(closureReader.executableCommands("eval 'echo GH_REPO=example.test/app'; gh pr edit 7 --body B").at(-1).movesTarget, false);
  assert.equal(closureReader.executableCommands('NOTE=GH_REPO; gh pr create --title T --body B').at(-1).movesTarget, false);
  assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command:"gh pr create --title 'Closes #1' --body '--help'"}}), true);
  assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command:'gh pr create --help'}}), false);
  for (const command of ['echo { gh pr edit later }', 'Write-Output {\n gh pr edit later\n}', 'Write-Output { echo { gh pr edit later } }']) assert.equal(closureReader.closureWriteCandidate({tool_name:'PowerShell',tool_input:{command}}), false, command);
  assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command:'# an unmatched { in a comment\ngh issue close 1'}}), true);
});
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

const { SHELL_TOOL_NAMES, UNREADABLE, ShellCall, argvText, plainGitLine } = require('../scripts/toolkit-shell-call.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const SPELLINGS = [
  'gh -R toolkit-test-fixture/fixture issue close 1', 'gh --repo toolkit-test-fixture/fixture issue close 1',
  'gh issue -R toolkit-test-fixture/fixture close 1', 'gh issue --repo=toolkit-test-fixture/fixture close 1',
  'gh.exe issue close 1', 'C:/tools/gh.exe issue close 1', 'gh pr new --title x',
  'gh -R toolkit-test-fixture/fixture pr new --title x', 'gh pr -R toolkit-test-fixture/fixture edit 7 --body x',
  'gh --repo toolkit-test-fixture/fixture pr create --title x --body y', 'GH   ISSUE   CLOSE 1',
];
const CONTROLS = ['gh issue list', 'gh issue view 5', 'gh issue view 5 --json closedAt,state',
  'gh issue list --state closed', 'gh pr view 7', 'gh pr list --state closed', 'gh pr checks 7',
  'gh pr diff 7', 'gh pr view 7 --json mergeable,mergedAt', 'gh auth status', 'gh run list',
  'gh repo view', 'rg -n closing docs', 'echo issue closed', 'git status'];

test('AT7: M3 readable call shapes preserve closure decisions across Codex shell names', () => {
  const { IssueClosureGuard } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
  const github = new FakeGitHub({ repository: 'example.test/app' });
  github.addIssue(9001); github.addIssue(9002, { parent: 9001 });
  const guard = new IssueClosureGuard({ repository: 'example.test/app', transport: github });
  const closure = require('../scripts/toolkit-issue-closure.cjs');
  const close = 'gh issue close 9001 -R example.test/app';
  const cases = [
    ['git status', false], ['gh pr view 7', false], ['echo "gh issue close 9001"', false], ['git log --grep=push', false],
    [close, true], ['gh issue close 9002 -R example.test/app', true],
    ['gh pr create --title T --body "Closes #9001"', true], ['gh pr create --title T --body "Refs #9001"', true],
    // The merge hold refuses this, asserted by CLOSURE.m3-merge-tools-shapes.
    ['gh pr merge 7', false], ['gh api repos/example.test/app/issues/9001 -X PATCH -f state=closed', true],
    ['git commit -m "Co-Authored-By: Example <a@example.test>"', false], ['git push origin main', false], ['git push origin side', false],
  ];
  // Candidate means inspect, not refuse: leaf closures and Refs writes are permitted by the hook.
  for (const tool_name of ['Bash', 'exec_command', 'shell', 'local_shell', 'PowerShell']) {
    for (const [command, candidate] of cases) {
      for (const tool_input of [{ command }, { cmd: command }, { command, workdir: process.cwd() }, { command: [tool_name === 'PowerShell' ? 'pwsh' : 'bash', '-c', command] }]) {
        assert.equal(closureReader.closureWriteCandidate({ tool_name, tool_input }, { host: 'codex' }), candidate, `${tool_name}: ${command}`);
        const guarded = command.includes('issue close 9001') && !command.startsWith('echo') || command.includes('Closes #9001') || command.startsWith('gh api');
        const withRepo = { ...tool_input };
        // Explicit identity keeps this decision table offline, including the PR text cases.
        if (command.startsWith('gh pr create')) {
          if (typeof withRepo.command === 'string') withRepo.command += ' -R example.test/app';
          else if (typeof withRepo.cmd === 'string') withRepo.cmd += ' -R example.test/app';
          else withRepo.command = [...withRepo.command.slice(0, 2), withRepo.command[2] + ' -R example.test/app'];
        }
        assert.equal(Boolean(closure.issueClosureDecision({ tool_name, tool_input: withRepo }, { host: 'codex', guard })?.deny), guarded, `${tool_name}: closure decision for ${command}`);
      }
    }
  }
});

test('AT7b: M3 rows 7, 9, 10 and 11 read the same under every Codex shell name and input shape', () => {
  const work = os.tmpdir();
  for (const command of ['gh pr merge 5 --merge', 'git commit -m x -m "Co-Authored-By: Claude <noreply@anthropic.com>"',
    'git push origin HEAD:main', 'git push --force origin feature', 'git push origin feature']) {
    for (const tool_name of ['Bash', 'exec_command', 'shell', 'local_shell', 'PowerShell']) {
      for (const tool_input of [{ command }, { cmd: command }, { command, workdir: work },
        { command: [tool_name === 'PowerShell' ? 'pwsh' : 'bash', '-c', command] }]) {
        const call = ShellCall.from({ tool_name, cwd: work, tool_input });
        assert.equal(call.text, command);
        assert.equal(call.folder, work);
      }
    }
  }
});

test('AT8: Codex Bash gets the PowerShell alternate reading without changing Claude Bash', () => {
  const command = String.raw`echo "a\" ; gh issue close 9001 ; echo \"b"`;
  const input = { tool_name: 'Bash', tool_input: { command } };
  assert.throws(() => closureReader.closureCommands(input, { host: 'codex' }), /shell quoting/);
  assert.equal(closureReader.closureWriteCandidate(input, { host: 'claude' }), false);
  assert.equal(closureReader.closureWriteCandidate({ ...input, tool_input: { command, shell: 'bash' } }, { host: 'codex' }), false, 'a named POSIX shell is unambiguous');
  const issue = require('../scripts/toolkit-issue-closure.cjs');
  const deny = issue.issueClosureDecision(input, { host: 'codex' }).deny;
  assert.equal(deny, 'Toolkit: The shell quoting around this GitHub write can be read two ways, so it was refused. Run the GitHub write as its own command, without backslash-escaped quotes around it.');
  assert.doesNotMatch(deny, /Toolkit: Toolkit|explicit repository, PR or issue number/);
});

test('AT9: alternate reading retains ordinary escaped quotes, reads and Refs text', () => {
  for (const command of [String.raw`echo "a\"b"`, 'gh pr view 7', String.raw`gh pr create --title T --body "Refs #9001 \"quoted\""`]) {
    assert.doesNotThrow(() => closureReader.closureCommands({ tool_name: 'Bash', tool_input: { command } }, { host: 'codex' }), command);
  }
});

test('AT11: unreadable shapes with issue close refuse; harmless unreadable shapes pass', () => {
  const shapes = s => [{ command: { a: s } }, { command: [s, 7] }, { command: 7, hint: s }, { hint: s }, s];
  for (const tool_name of ['Bash', 'exec_command', 'shell', 'local_shell', 'PowerShell']) {
    for (const command of SPELLINGS) for (const tool_input of shapes(command)) {
      assert.ok(ShellCall.from({ tool_name, tool_input }).refusal(), `${tool_name}: ${command}`);
    }
    for (const command of CONTROLS) for (const tool_input of shapes(command)) {
      assert.equal(Boolean(ShellCall.from({ tool_name, tool_input }).refusal()), false, `${tool_name}: ${command}`);
    }
    for (const tool_input of [{ command: { a: 'gh issue close 9001' } }, { command: ['gh issue close 9001', 7] }, { command: 7, hint: 'gh issue close 9001' }, { hint: 'gh issue close 9001' }, 'gh issue close 9001']) {
      assert.equal(Boolean(ShellCall.from({ tool_name, tool_input }).refusal()), true, `${tool_name}: ${JSON.stringify(tool_input)}`);
    }
    for (const tool_input of [{ command: 7 }, { command: { a: 'git status' } }, null]) assert.equal(Boolean(ShellCall.from({ tool_name, tool_input }).refusal()), false);
  }
  // Shared hostile inputs supply line break and BOM variants of the guarded raw shape.
  for (const { id, text } of hostile.variants('gh issue close 9001\n')) assert.ok(ShellCall.from({ tool_name: 'Bash', tool_input: { command: { text } } }).refusal(), id);
});

test('unreadable shapes with a git word spelled with quotes, escapes or PowerShell quote marks refuse', () => {
  // Named failure (#1005, PR 1865 G2 L5): the screen read only raw text, so `g"it" push` passed it.
  const q = hostile.POWERSHELL_QUOTES;
  for (const word of ['g"it"', "g'it'", 'gi\\t', "$'git'", 'Git', `g${q['left-double']}it${q['right-double']}`]) {
    for (const command of [`${word} push origin feature`, `${word} commit -m x`]) {
      assert.ok(ShellCall.from({ tool_name: 'Bash', tool_input: { command: { a: command } } }).refusal(), command);
    }
  }
  assert.equal(ShellCall.from({ tool_name: 'Bash', tool_input: { command: { a: 'g"it" status' } } }).refusal(), '');
});

// Named failure (#1005, PR 1900 G2 L5): bash runs $'\x67it', gi<line continuation>t, /usr/bin/gi\t and
// {git,push} as git, but the reader and its screens read them as other words, so a push hid in them.
// The hooks keep their own copy of the spelling readings, since this module may be what failed to
// load; a screen with an older copy would be narrower than the reader. Same lines, character for character.
test('the hooks copy the spelling readings exactly', () => {
  const fs = require('node:fs');
  const source = file => fs.readFileSync(path.join(__dirname, '..', 'scripts', file), 'utf8').replace(/\r\n/g, '\n');
  const copied = file => ['SPELLING_MARKS', 'LINE_CONTINUATION', 'CHARACTER_ESCAPE', 'BRACE_SEQUENCE'].map(name => source(file).match(new RegExp(`^const ${name} = .*$`, 'm'))?.[0])
    .concat(['braceSequence\\(inner\\)', 'braceReading\\(text, joiner\\)', 'spellingReadings\\(text\\)'].map(signature => source(file).match(new RegExp(`^function ${signature} \\{\\n[\\s\\S]*?\\n\\}$`, 'm'))?.[0]));
  assert.ok(copied('toolkit-shell-call.cjs').every(Boolean));
  for (const hook of ['toolkit-governance-hook.cjs', 'toolkit-codex-helper-hook.cjs', 'toolkit-claude-attribution-hook.cjs']) assert.deepEqual(copied(hook), copied('toolkit-shell-call.cjs'), hook);
});

test('git and gh words are read as the shell runs them: escapes, continuations, paths and braces', () => {
  const words = (text, options) => closureReader.shellCommands(text, options).map(command => command.words);
  assert.deepEqual(words('{git,push} origin feature'), [['git', 'push', 'origin', 'feature']]);
  assert.deepEqual(words('git pu{sh,} origin'), [['git', 'push', 'pu', 'origin']]);
  assert.deepEqual(words('gi\\\nt push'), [['git', 'push']]);
  // Quoted braces, ${...}, PowerShell's @{...}, a group with no comma, and any PowerShell reading stay as written.
  assert.deepEqual(words('echo "{a,b}" ${x,y} stash@{0,1} {a} {}'), [['echo', '{a,b}', '${x,y}', 'stash@{0,1}', '{a}', '{}']]);
  assert.deepEqual(words('{git,push} x', { powershell: true }), [['{git,push}', 'x']]);
  assert.deepEqual(words('{git,push} x', { cmd: true }), [['{git,push}', 'x']]);
  // A word that would expand without end keeps its first words, quickly; one whose words are all
  // empty cannot be read within the brace budget, so its reading is refused (PR 1967 G2 M3).
  const started = Date.now();
  assert.ok(words(`${'{a,b}'.repeat(40)} x`)[0].length <= 65);
  assert.throws(() => words(`${'{,}'.repeat(40)} x`), { code: 'SHELL_BRACE_LIMIT' });
  assert.ok(Date.now() - started < 1000);
  for (const word of ["$\\x67it", "$\\147it", "$\\U00000067it", '/usr/bin/gi\\t', 'g\\it', 'C:\\tools\\git.exe']) assert.equal(closureReader.runsProgram(word, 'git'), true, word);
  for (const word of ['g\\h', '$gh', "$\\x67h", '/usr/bin/g\\h']) assert.equal(closureReader.runsProgram(word, 'gh'), true, word);
  for (const word of ['digit', 'gitk', '$\\U99999999', 'legit']) assert.equal(closureReader.runsProgram(word, 'git'), false, word);
  for (const [word, read] of [['pu\\sh', 'push'], ["pus$\\x68", 'push'], ['p\\165sh', 'push'], ['s\\ubmodule', 'submodule'], ['commit', 'commit']]) assert.equal(closureReader.commandWord(word), read, word);
  for (const text of ["$'\\x67it' push", 'gi\\\nt push', 'git pu{sh,} origin', '{git,push} origin', 'gi\\\\\\nt push']) assert.ok(closureReader.mentions(/\bgit\b[\s\S]*\bpush\b/, text), text);
  // The unreadable-call screen reads them too.
  for (const command of ["$'\\x67it' push origin feature", 'gi\\\nt push origin feature', 'git pu{sh,} origin', 'gi{t..t} push origin feature', '{{gh,pr},merge} 7']) {
    assert.ok(ShellCall.from({ tool_name: 'Bash', tool_input: { command: { a: command } } }).refusal(), command);
  }
});

test('brace sequences and nested groups are read as bash expands them (PR 1967 G2 L1)', () => {
  // Named failure: only the comma form was read, and a nested group inside out, so g{h..h},
  // gi{t..t} and {{gh,pr},merge} ran git and gh unread.
  const words = text => closureReader.shellCommands(text).map(command => command.words);
  assert.deepEqual(words('{{gh,pr},merge} 7'), [['gh', 'pr', 'merge', '7']]);
  assert.deepEqual(words('g{h..h} pr mer{g..g}e 7'), [['gh', 'pr', 'merge', '7']]);
  assert.deepEqual(words('echo {a..c} {3..1} {01..03} {1..9..4} x{a{b,c}}'), [['echo', 'a', 'b', 'c', '3', '2', '1', '01', '02', '03', '1', '5', '9', 'x{ab}', 'x{ac}']]);
  assert.deepEqual(words('echo {a..} {1..z} {..}'), [['echo', '{a..}', '{1..z}', '{..}']]);
  assert.deepEqual(closureReader.scriptCommands('{g..g}it push origin main', {}).map(command => command.words), [['git', 'push', 'origin', 'main']]);
  for (const text of ['gi{t..t} push', 'git pu{s..s}h', '{{git,x},push}']) assert.ok(closureReader.mentions(/\bgit\b[\s\S]*\bpush\b/, text), text);
  assert.ok(closureReader.mentions(/\bgh\b[\s\S]*\bpr\b[\s\S]*\bmerge\b/, '{{gh,pr},merge} 7'));
});

test('an unclosed brace with many commas is read in linear time (PR 1967 G2 M1)', () => {
  // Named failure: the brace pattern backtracked over every comma after an unclosed {, so a long
  // comment held a push past the Codex hook's timeout and Codex ran it.
  const tail = ` # {${','.repeat(200000)}`;
  const word = `{${','.repeat(200000)}`;
  const started = Date.now();
  closureReader.spellingReadings(`git push origin main${tail}`);
  closureReader.shellCommands(`git push origin main ${word}`);
  closureReader.scriptCommands(`${word} x`, {});
  ShellCall.from({ tool_name: 'Bash', tool_input: { command: { a: `git push origin main${tail}` } } }).refusal();
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test('many short braced words share one brace budget, and spending it refuses the command (PR 1967 G2 M3)', () => {
  // Named failure: each braced word had its own budget of about 65,000 steps and an empty result did
  // not count toward its 64-word cap, so `git push origin main` and 26,000 words of thirteen empty
  // groups ({,}) took minutes to read and Codex ran the push past its hook's timeout.
  const text = `git push origin main${` ${'{,}'.repeat(13)}`.repeat(26000)}`;
  assert.ok(text.length < 1024 * 1024);
  for (const read of [() => closureReader.shellCommands(text), () => closureReader.scriptCommands(text, {})]) {
    const started = Date.now();
    assert.throws(read, { code: 'SHELL_BRACE_LIMIT', message: /brace expansions/ });
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  }
  // A command with ordinary brace words is read in full, the budget shared by them all.
  const ordinary = `mkdir -p ${Array.from({ length: 200 }, (_, at) => `d${at}/{a,b,c}/{x,y}`).join(' ')} && git pu{sh,} origin feature`;
  const commands = closureReader.shellCommands(ordinary);
  assert.equal(commands[0].words.length, 2 + 200 * 6);
  assert.deepEqual(commands[1].words, ['git', 'push', 'pu', 'origin', 'feature']);
});

test('nested scripts share their command\'s one brace budget (PR 1967 G2d L5)', () => {
  // Named failure: each nested script (bash -c, $(...), backticks) was read with a fresh brace budget
  // of about 65,000 steps, so 10,000 `bash -c 'true <12 empty groups>'` scripts (530,020 characters)
  // took 20.7 s to read.
  const groups = '{,}'.repeat(12);
  for (const text of [Array(10000).fill(`bash -c 'true ${groups}'`).join('; '), Array(10000).fill(`echo $(true ${groups})`).join('; '), Array(10000).fill(`echo \`true ${groups}\``).join('; ')]) {
    assert.ok(text.length < 1024 * 1024);
    const started = Date.now();
    assert.throws(() => closureReader.scriptCommands(text, {}), { code: 'SHELL_BRACE_LIMIT' }, text.slice(0, 20));
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  }
  // Ordinary brace words in many nested scripts are still read in full.
  const ordinary = `${Array.from({ length: 200 }, (_, at) => `bash -c 'mkdir -p d${at}/{a,b}'`).join('; ')}; bash -c 'git pu{sh,} origin feature'`;
  assert.deepEqual(closureReader.scriptCommands(ordinary, {}).at(-1).words, ['git', 'push', 'pu', 'origin', 'feature']);
});

test('AT20: the launcher and reader screens use the same wide gh patterns', () => {
  // Named failure: the broken launcher and unreadable reader missed global repo flags and pr new.
  const launcher = require('node:fs').readFileSync(path.join(__dirname, '../scripts/toolkit-codex-helper-hook.ps1'), 'utf8');
  const line = launcher.split(/\r?\n/).find(text => text.trimStart().startsWith('$guardedShell ='));
  const patterns = [...line.matchAll(/-match '([^']+)'/g)].map(match => match[1].replace(/\(\?s\)/g, '').replace(/\.\*/g, '[\\s\\S]*'));
  assert.ok(Array.isArray(closureReader.GUARDED_SCREEN));
  for (const pattern of closureReader.GUARDED_SCREEN) assert.ok(patterns.includes(pattern.source), pattern.source);
  for (const command of SPELLINGS) assert.ok(closureReader.GUARDED_SCREEN.some(pattern => pattern.test(command)), command);
});

test('AT12: shipped matchers cover nested shell calls but not the outer code cell or stdin', () => {
  const fs = require('node:fs');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../.codex-plugin/hooks/hooks.json'), 'utf8'));
  const matchers = manifest.hooks.PreToolUse.map(group => new RegExp(group.matcher));
  for (const tool of ['Bash', 'exec_command', 'shell', 'local_shell', 'PowerShell']) assert.ok(matchers.some(m => m.test(tool)), tool);
  for (const tool of ['exec', 'code_mode_exec', 'wait', 'write_stdin']) assert.equal(matchers.some(m => m.test(tool)), false, tool);
});
// Closure scans are linear. timing() times the smaller size as four runs in one sample, in turn with
// the larger size, so a busy machine that preempts long samples slows both alike. Start at 16K, grow
// until the smaller run takes 15ms, and keep the best of up to five pairs; the closing-reference timing in
// toolkit-issue-closure.test.cjs uses the same shape.
// On a fast runner the growth reaches a 256K sample, so the larger sample is 1M characters: exactly
// the reader's input bound (SCAN_BOUND). scanInput never builds past the size it is asked for, so no
// timed input crosses the bound; the bound refusal itself is proven by its own test below.
const SCAN_BOUND = 1024 * 1024;
const SCAN_TIMING = Object.freeze({ startSize: 16384, maxSize: SCAN_BOUND, minMs: 15, runs: 5 });
// Repeats unit (then closer, as a pair) as many whole times as fit in size with tail, never more.
const scanInput = (size, unit, tail = '', closer = '') => {
  const count = Math.floor((size - tail.length) / (unit.length + closer.length));
  return unit.repeat(count) + closer.repeat(count) + tail;
};

test('scan timing inputs stay within the read bound, and the bound still refuses', () => {
  // The largest sample timing() can take is four times the largest size its growth loop reaches.
  let size = SCAN_TIMING.startSize;
  while (size * 16 <= SCAN_TIMING.maxSize) size *= 4;
  const largest = size * 4;
  assert.equal(largest, SCAN_BOUND, 'a fast runner still times a sample at the full bound');
  for (const [unit, tail, closer] of [['time ', ''], ['<<EOF\n', '\tEOF'], ['x gh ', ''], ['f { ', '', '} '], ['a<<b ', '']]) {
    const input = scanInput(largest, unit, tail, closer);
    assert.ok(input.length <= SCAN_BOUND && input.length > SCAN_BOUND - unit.length - (closer || '').length - tail.length, JSON.stringify(unit));
  }
  const atBound = scanInput(SCAN_BOUND, 'x gh ');
  assert.doesNotThrow(() => closureReader.scriptCommands(atBound));
  assert.throws(() => closureReader.scriptCommands(atBound + 'x'.repeat(SCAN_BOUND - atBound.length + 1)), /bound exceeded/);
  assert.throws(() => closureReader.scriptCommands('gh ' + 'x'.repeat(SCAN_BOUND)), /bound exceeded/);
  assert.deepEqual(closureReader.scriptCommands('x'.repeat(SCAN_BOUND + 1)), [], 'text past the bound with no gh is not a closure command');
});

test('a lone & ends a command, glued or not; redirection & and the call operator stay words (#1467 row 68)', () => {
  const read = (source, options) => closureReader.shellCommands(source, options).map(({ words, offsets }) => ({ words, offsets }));
  assert.deepEqual(read('git push origin f&echo sent'), [{ words: ['git','push','origin','f'], offsets: [0,4,9,16] }, { words: ['echo','sent'], offsets: [18,23] }]);
  assert.deepEqual(read('echo a&git push'), [{ words: ['echo','a'], offsets: [0,5] }, { words: ['git','push'], offsets: [7,11] }]);
  assert.deepEqual(read('git push f&>out.log 2>&1 <&3'), [{ words: ['git','push','f','&>out.log','2>&1','<&3'], offsets: [0,4,9,10,20,25] }]);
  assert.deepEqual(read('& git push', { powershell: true }), [{ words: ['&','git','push'], offsets: [0,2,6] }]);
  for (const source of ['echo "a&b"', "echo 'a&b'", 'echo a\\&b']) assert.deepEqual(read(source).map(({ words }) => words), [['echo','a&b']], source);
  assert.deepEqual(read('echo a`&b', { powershell: true }).map(({ words }) => words), [['echo','a&b']]);
});

// #1467 row 115 (PR 2064 G2d L3): an escaped `>` or `<` is text, so a lone `&` after it still ends the
// command. Both readers looked only at the character before the `&`, so `echo \>&git push` and
// `echo \>&gh pr merge 5` hid the push or merge inside echo's words while bash runs it.
test('an escaped < or > before a lone & is text, so the & still ends the command (#1467 row 115)', () => {
  const words = (source, options) => closureReader.shellCommands(source, options).map((command) => command.words);
  assert.deepEqual(words('echo \\>&git push origin f'), [['echo','>'], ['git','push','origin','f']]);
  assert.deepEqual(words('echo \\<&git push origin f'), [['echo','<'], ['git','push','origin','f']]);
  assert.deepEqual(words('echo a\\>&git push'), [['echo','a>'], ['git','push']]);
  // Controls: an escaped backslash leaves the `>` a redirection, and a quoted one is text.
  assert.deepEqual(words('echo \\\\>&2'), [['echo','\\>&2']]);
  assert.deepEqual(words('echo ">"&git push'), [['echo','>'], ['git','push']]);
  assert.deepEqual(words('git push f 2>&1 <&3'), [['git','push','f','2>&1','<&3']]);
  for (const source of ['echo \\>&gh pr merge 5 --merge', 'echo \\<&gh pr merge 5 --merge']) {
    assert.ok(closureReader.scriptCommands(source).some((command) => command.words[0] === 'gh' && command.words[2] === 'merge'), source);
  }
  assert.ok(!closureReader.scriptCommands('echo \\\\>&2 gh pr merge 5').some((command) => command.words[0] === 'gh'), 'control: a real 2>&2-style redirection joins its word');
});

test('generic token values and offsets stay pinned while expansion follows quoting', () => {
  const source = "echo '$body' \"$body\" '\u0060literal\u0060' \\$body \"$ \"; gh pr edit 7";
  const commands = closureReader.shellCommands(source);
  assert.deepEqual(commands.map(({ words, offsets }) => ({ words, offsets })), [
    { words: ['echo','$body','$body','`literal`','\\$body','$ '], offsets: [0,5,13,21,33,40] },
    { words: ['gh','pr','edit','7'], offsets: [46,49,52,57] },
  ]);
  assert.deepEqual(commands[0].expanding, [false,false,true,false,false,false]);
  assert.equal(closureReader.wordText({ words:['__heredoc_999__'], expanding:[false] },0).unresolved,true);
});

test('closure commands read supported positions, wrapper chains and nested scripts', () => {
  const gh='gh issue close 1 -R example.test/app';
  for(const command of [`if ${gh}`,`while ${gh}`,`until ${gh}`,`elif ${gh}`,`! ${gh}`,`time -p ${gh}`,`sudo -u me nohup timeout -k 5 30 ${gh}`,`env -u X ${gh}`,`nice -n 5 ${gh}`,`echo 1 | xargs ${gh}`,`cmd /c ${gh}`,`powershell -Command ${gh}`,`powershell ${gh}`,`x="$(${gh})"`,'x=`'+gh+'`',`cd x && bash <<'EOF'\n${gh}\nEOF`,`cat <<'EOF' | bash\n${gh}\nEOF`,`f() { ${gh}; }`,`1 | % { ${gh} }`,`switch (1) { 1 { ${gh} } }`]) {
    assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command}}),true,command);
  }
  assert.deepEqual(closureReader.executableCommands('bash -c "bash -c \'bash -c echo\'"',5),[]);
  assert.throws(()=>closureReader.executableCommands(gh,5),/bound exceeded/);
});

test('literal document text survives CRLF, tab-stripped heredocs and here-strings', () => {
  for(const command of ["gh pr edit 7 --body \"$(cat <<'EOF'\nRefs #1\nEOF\n)\"", "gh pr edit 7 --body \"$(cat <<-EOF\r\n\tRefs #1\r\n\tEOF\r\n)\"", "gh pr edit 7 --body @'\nRefs #1\n'@"]) {
    const read=closureReader.scriptCommands(command)[0];
    assert.equal(closureReader.wordText(read,read.words.indexOf('--body')+1).value,'Refs #1',command);
  }
  assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command:'cat <<< "gh issue close later"'}}),false);
  assert.equal(closureReader.closureWriteCandidate({tool_name:'PowerShell',tool_input:{command:'echo "a`ngh issue close 1`n"'}}),false,'PowerShell backticks escape instead of substituting');
});

test('closure scanner stays bounded on missing documents, substitutions and braces', () => {
  for(const unit of ['a<<b ','<<a\n',"@'\n",'"$(', 'x{','{} ','`x ']) {
    const result=hostile.timing(text=>closureReader.scriptCommands(text),size=>scanInput(size,unit),SCAN_TIMING);
    assert.ok(result.ok,`${unit}: ${result.message}`);
  }
});

const base = path.resolve(os.tmpdir(), 'toolkit-shell-call-session');
const other = path.resolve(os.tmpdir(), 'toolkit-shell-call-other');
const read = (tool, toolInput, extra = {}) => ShellCall.from({ tool_name: tool, cwd: base, tool_input: toolInput, ...extra });

test('plain git lines are one git command with no substitutions or unquoted shell operators', () => {
  const allowed = [
    'git push origin feature', 'git push origin HEAD', 'git.exe push', '/usr/bin/git push',
    String.raw`"C:\Program Files\Git\bin\git.exe" push origin feature`,
    'git commit --allow-empty -m bash -m "Document -c git push handling"',
    'git commit -m "Refuse bash -c git push wrappers"',
    'git commit -m "literal ; & | ( ) { } %NAME%"', "git commit -m 'it''s quoted'",
    'git commit -m "line one\nline two"', String.raw`git commit -m "quoted \"bash\""`,
  ];
  const refused = [
    '', 'gitty push', '/usr/bin/notgit push', 'env git push', 'echo git push',
    'git status; git push', 'git status && git push', 'git push & echo ready',
    'git push | cat', '(git push)', '{git push}', 'git push\n', 'git push\r\n',
    'git push %NAME%', 'git push "unfinished', "git push 'unfinished",
    String.raw`git push \\; echo ready`, 'git push \\\norigin HEAD',
    ...['$(run)', '${VALUE}', '`run`', '<(run)', '>(run)'].flatMap(value => [
      `git push ${value}`, `git commit -m "${value}"`, `git commit -m '${value}'`,
    ]),
  ];
  for (const command of allowed) assert.equal(plainGitLine(command), true, command);
  for (const command of refused) assert.equal(plainGitLine(command), false, command);
  hostile.expectDefaultDeny(assert, plainGitLine, hostile.cases(hostile.FAMILIES, ['shell']));
  assert.equal(plainGitLine(read('shell', { command: ['bash', '-lc', 'git push origin work'] }).text), true, 'host wrapper is unwrapped first');
});

test('every host shape of a shell call gives the same text and the folder the command runs in', () => {
  const rows = [
    ['R1 Claude Bash command', read('Bash', { command: 'git push origin main' }), 'git push origin main', base],
    ['R2 Claude PowerShell command', read('PowerShell', { command: 'git push origin main' }), 'git push origin main', base],
    ['R3 Codex Bash command, cwd is the run folder', read('Bash', { command: 'git push origin main', workdir: base }), 'git push origin main', base],
    ['R4 Codex Bash cmd and workdir', read('Bash', { cmd: 'git push origin main', workdir: other }), 'git push origin main', other],
    ['R5 Codex exec_command cmd and workdir', read('exec_command', { cmd: 'git push origin main', workdir: other }), 'git push origin main', other],
    ['R6 Codex shell argv with bash -lc', read('shell', { command: ['bash', '-lc', 'git push origin main'], workdir: other }), 'git push origin main', other],
    ['R6 Codex local_shell argv with pwsh -Command', read('local_shell', { command: ['pwsh.exe', '-NoProfile', '-Command', 'git', 'push', 'origin', 'main'] }), 'git push origin main', base],
    ['R6 cmd /c argv', read('shell', { cmd: ['C:\\Windows\\System32\\cmd.exe', '/c', 'git push origin main'] }), 'git push origin main', base],
    ['R7 argv without a shell', read('shell', { command: ['git', 'push', '--force', 'x'] }), 'git push --force x', base],
    ['R8 relative workdir', read('exec_command', { cmd: 'git push', workdir: 'sub' }), 'git push', path.join(base, 'sub')],
    ['R8 tool cwd when there is no workdir', read('Bash', { command: 'git push', cwd: other }), 'git push', other],
    ['R9 both command and cmd', read('Bash', { command: 'git status', cmd: 'git push --force' }), 'git status\ngit push --force', base],
  ];
  for (const [name, call, text, folder] of rows) {
    assert.equal(call.isShell, true, name);
    assert.equal(call.text, text, name);
    assert.equal(call.folder, folder, name);
    assert.equal(call.unreadable, false, name);
    assert.equal(call.refusal(), '', name);
  }
  assert.deepEqual(read('Bash', { command: 'x', workdir: other, cwd: base }).folders, [other, base], 'every folder the call names');
  // No folder in the call: the session folder, else this process's folder.
  assert.equal(ShellCall.from({ tool_name: 'Bash', tool_input: { command: 'x' } }).folder, process.cwd());
});

test('argument lists keep their words: quoting reads back, and a shell wrapper hands over its script only', () => {
  assert.equal(argvText(['git', 'commit', '-m', "it's done"]), "git commit -m 'it''s done'");
  assert.equal(argvText(['git', '-C', 'C:\\work\\repo', 'push']), "git -C 'C:\\work\\repo' push");
  assert.equal(argvText(['git', 'commit', '-m', '']), "git commit -m ''");
  assert.equal(argvText(['bash', '-c', 'git push', 'argument']), 'git push', 'later words are the script\'s own arguments');
  assert.equal(argvText(['/bin/zsh', '-ic', 'git push']), 'git push');
  for (const options of [['-c', '-e'], ['-lc', '--']]) {
    assert.equal(argvText(['bash', ...options, 'git push origin HEAD:main']), 'git push origin HEAD:main');
  }
  for (const option of ['-c', '-Co', '-Comm', '-Command']) {
    assert.equal(argvText(['pwsh', '-NoProfile', option, 'git push']), 'git push', option);
  }
  for (const command of [['bash', '-c', '-e'], ['bash', '-c', '-o', 'pipefail', 'git push'],
    ['bash', '--rcfile', 'config', '-c', 'git push'], ['bash', '-c', '-e', '']]) {
    assert.equal(argvText(command), command.join(' '), 'an uncertain wrapper keeps every word');
  }
  assert.equal(argvText(['bash', '--login']), 'bash --login', 'no script option: the words themselves');
  assert.equal(argvText(['bash', 'script.sh', '-c', 'x']), 'bash script.sh -c x', 'a script file ends the options');
  assert.equal(argvText(['powershell', '-c']), 'powershell -c', 'a script option with no script');
});

test('shellPath reads the home folder, Git Bash drive paths and /tmp as the shell does, and leaves every other path to Node', () => {
  const { shellPath } = require('../scripts/toolkit-shell-call.cjs');
  const base = 'C:\\Users\\u\\work';
  const windows = { platform: 'win32', home: 'C:\\Users\\u', temp: 'C:\\Users\\u\\AppData\\Local\\Temp' };
  for (const [value, expected] of [
    ['~', 'C:\\Users\\u'],
    ['~/repo', 'C:\\Users\\u\\repo'],
    ['~\\repo\\sub', 'C:\\Users\\u\\repo\\sub'],
    ['~other/repo', 'C:\\Users\\u\\work\\~other\\repo'],
    ['/tmp', 'C:\\Users\\u\\AppData\\Local\\Temp'],
    ['/tmp/scratch', 'C:\\Users\\u\\AppData\\Local\\Temp\\scratch'],
    ['/tmpfiles/x', 'C:\\tmpfiles\\x'],
    ['$HOME/repo', 'C:\\Users\\u\\work\\$HOME\\repo'],
    ['/c/Users/u/repo', 'C:\\Users\\u\\repo'],
    ['/C/Users/u/repo/', 'C:\\Users\\u\\repo'],
    ['/d', 'D:\\'],
    ['/d/', 'D:\\'],
    ['/cygdrive/e/data', 'E:\\data'],
    ['/c/Users/u/../v', 'C:\\Users\\v'],
    ['C:/Users/u/repo', 'C:\\Users\\u\\repo'],
    ['sub', 'C:\\Users\\u\\work\\sub'],
    ['..\\other', 'C:\\Users\\u\\other'],
    ['/cd/x', 'C:\\cd\\x'],
  ]) assert.equal(shellPath(base, value, windows), expected, value);
  // Elsewhere /c and /tmp are real folders; ~ is still the home folder.
  assert.equal(shellPath('/home/u', '/c/Users', { platform: 'linux' }), path.resolve('/home/u', '/c/Users'));
  assert.equal(shellPath('/home/u', '/tmp/x', { platform: 'linux', temp: '/var/elsewhere' }), path.resolve('/tmp/x'));
  assert.equal(shellPath('/srv', '~/repo', { platform: 'linux', home: '/home/u' }), path.resolve('/home/u', 'repo'));
});

test('the shell tool list is the one the gate, the merge hold and the Codex hook use', () => {
  assert.deepEqual(SHELL_TOOL_NAMES, ['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal', 'exec_command', 'shell', 'local_shell']);
  for (const name of SHELL_TOOL_NAMES) assert.equal(ShellCall.isShellTool(name), true, name);
  for (const name of ['bash', 'write_stdin', 'apply_patch', 'Edit', '', undefined, 7]) assert.equal(ShellCall.isShellTool(name), false, String(name));
  assert.equal(ShellCall.from({ tool_name: 'Edit', tool_input: { command: 'git push' } }).isShell, false);
  assert.equal(ShellCall.from({ tool_name: 'Edit', tool_input: { command: 'git push' } }, { shell: true }).isShell, true, 'a caller that routed it as a shell call');
});

test('R10: an unreadable shell call is refused when its raw input could commit, push or touch a pull request', () => {
  const guarded = ['git push --force origin main', 'git commit -m x', 'gh pr create --fill', 'gh pr merge 5', 'gh api repos/o/r/pulls/5/merge', 'gh repo sync o/r'];
  const shapes = [
    text => ({ cmd: { script: text } }),
    text => ({ command: { argv: [text] } }),
    text => ({ command: ['git', 7, text] }),
    text => ({ cmd: text, workdir: { path: other } }),
    text => ({ script: text }),
    text => text,
  ];
  for (const shape of shapes) {
    for (const text of guarded) {
      const call = read('exec_command', shape(text));
      assert.equal(call.unreadable, true, JSON.stringify(shape(text)));
      assert.equal(call.refusal(), UNREADABLE, JSON.stringify(shape(text)));
    }
    const harmless = read('exec_command', shape('ls -la'));
    assert.equal(harmless.unreadable, true);
    assert.equal(harmless.refusal(), '', 'any other unreadable call runs');
  }
  // Tabs and continued lines still separate words for the screen.
  for (const text of ['git\tpush --force x', 'git \\\npush --force x', 'git `\r\npush x', 'gh pr\tmerge 5', 'gh pr \\\nmerge 5', 'gh pr ^\r\ncreate --fill']) {
    assert.equal(read('exec_command', { cmd: { script: text } }).refusal(), UNREADABLE, JSON.stringify(text));
  }
  // Deeper than the walk reads, the whole input is still screened.
  let deep = 'git push --force x';
  for (let depth = 0; depth < 40; depth += 1) deep = { inner: deep };
  assert.equal(read('exec_command', { cmd: deep }).refusal(), UNREADABLE, 'deeply nested');
  assert.equal(read('Bash', undefined).refusal(), '', 'no input at all has nothing to refuse');
  assert.equal(ShellCall.from({ tool_name: 'Edit', tool_input: { cmd: { x: 'git push' } } }).refusal(), '', 'only shell calls are judged');
  assert.match(UNREADABLE, /could not read this shell command, so it was refused\. Retry it; if this repeats, run `setup toolkit`\./);
});

test('hostile shell texts inside an unreadable shape are refused with the push in front of them', () => {
  const list = hostile.cases(hostile.FAMILIES, ['shell']);
  hostile.expectDefaultDeny(assert, text => read('exec_command', { cmd: { script: `git push origin main ${text}` } }).refusal() === '', list);
  hostile.expectDefaultDeny(assert, text => read('shell', { command: ['git', null, `${text}\ngit commit -m x`] }).refusal() === '', list);
});

test('C7: the governance gate lets a Codex call into an undecided run folder through under every shell shape, and still refuses the governance decision under each', (t) => {
  const fs = require('node:fs');
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-shell-call-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const undecided = path.join(dir, 'undecided');
  const session = path.join(dir, 'session');
  for (const folder of [undecided, session]) fs.mkdirSync(folder);
  const registryOptions = { registryPath: path.join(dir, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true };
  const stateReader = folder => (path.resolve(folder) === undecided ? { state: 'UNDECIDED', rule: 'R4', repository_id: 'synthetic-undecided' } : { state: 'DISABLED', rule: 'R1' });
  const decide = input => new gate.ToolGate({ registryOptions, stateReader }).decide(input);
  const rows = [
    ['R4', command => ({ tool_name: 'Bash', cwd: session, tool_input: { cmd: command, workdir: undecided } })],
    ['R5', command => ({ tool_name: 'exec_command', cwd: session, tool_input: { cmd: command, workdir: undecided } })],
    ['R6', command => ({ tool_name: 'shell', cwd: session, tool_input: { command: ['bash', '-lc', command], workdir: undecided } })],
    ['R7', command => ({ tool_name: 'shell', cwd: session, tool_input: { command: command.split(' '), workdir: undecided } })],
    ['R8', command => ({ tool_name: 'local_shell', cwd: dir, tool_input: { cmd: command, workdir: 'undecided' } })],
  ];
  if (process.platform === 'win32') {
    // A Git Bash drive path to the undecided folder, in cd, git -C, an absolute word and a Codex workdir.
    const drive = `/${undecided[0].toLowerCase()}${undecided.slice(2).replace(/\\/g, '/')}`;
    for (const input of [
      { tool_name: 'Bash', cwd: session, tool_input: { command: `cd ${drive} && git status` } },
      { tool_name: 'Bash', cwd: session, tool_input: { command: `git -C ${drive} status` } },
      { tool_name: 'Bash', cwd: session, tool_input: { command: `ls ${drive}` } },
      { tool_name: 'exec_command', cwd: session, tool_input: { cmd: 'git status', workdir: drive } },
    ]) assert.equal(decide(input), null, JSON.stringify(input.tool_input));
  }
  for (const [row, shape] of rows) {
    assert.equal(decide(shape('git status')), null, row);
    assert.equal(decide({ ...shape('git status'), tool_input: { ...shape('git status').tool_input, workdir: session } }), null, `${row}: another run folder`);
    assert.match(decide(shape('node repo/scripts/toolkit-governance.cjs enable'))?.deny || '', /only the user answers the governance question/, `${row}: the decision command`);
  }
});

test('reading a large argument list stays linear', () => {
  const result = hostile.timing(argv => ShellCall.from({ tool_name: 'shell', tool_input: { command: argv } }).text, size => Array.from({ length: size }, (_, index) => `word ${index}'`));
  assert.ok(result.ok, result.message);
});

test('unknown executable positions mark guarded words hidden and keep data consumers inert', () => {
  const close='gh issue close 1 -R example.test/app';
  const hidden=[`$x = ${close}`,`$x=${close}`,`[string]$x += ${close}`,`stdbuf -oL ${close}`,`wsl bash -c '${close}'`,`$r = iex '${close}'`,`1 | Where-Object { ${close} }`,`W { ${close} }`];
  for(const command of hidden)for(const powershell of [false,true]) {
    const commands=closureReader.executableCommands(command,0,{powershell});
    assert.ok(commands.some(command=>command.hidden && closureReader.ghCommand(command.words)?.verb==='close'),command);
  }
  for(const program of ['echo','printf','Write-Output','Write-Host','grep','rg','Select-String','cat','Get-Content','git','command -v']) {
    assert.equal(closureReader.closureWriteCandidate({tool_name:'PowerShell',tool_input:{command:`$x = ${program} ${close}`}}),false,program);
  }
  for(const command of ["$x = 'gh issue close 1'",'node x "gh issue close 1"','gh pr view 7']) assert.equal(closureReader.closureWriteCandidate({tool_name:'PowerShell',tool_input:{command}}),false,command);
  hostile.expectDefaultDeny(assert,text=>{
    try{return !closureReader.closureWriteCandidate({tool_name:'PowerShell',tool_input:{command:`$x = ${close} ${text}`}});}catch{return false;}
  },hostile.cases(hostile.FAMILIES,['shell']));
});

test('closure shell quoting, braces, documents and script options retain the executable boundary',()=>{
  const close='gh issue close 1 -R example.test/app';
  assert.equal(closureReader.shellCommands('cd "C:\\x\\"; '+close,{powershell:true}).length,2);
  for(const command of [`echo {\n${close}`,`echo { ; ${close} ; }`,`foo { ; ${close} ; }`,`bash <<< '${close}'`,`bash <<<'${close}'`,`bash -ce '${close}'`,`bash -c -- '${close}'`,`bash -c -o pipefail '${close}'`,`cmd /c "gh issue ^\nclose 1 -R example.test/app"`]) assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command}}),true,command);
  assert.throws(()=>closureReader.closureWriteCandidate({tool_name:'exec_command',tool_input:{cmd:'cd "C:\\x\\"; '+close}}),/shell quoting/);
  assert.equal(closureReader.scriptCommands('gh api repos/{owner}/{repo}/issues/1')[0].words.at(-1),'repos/{owner}/{repo}/issues/1');
  for(const marker of ["'PR-BODY'",'\\EOF']) {
    const end=marker==="'PR-BODY'"?'PR-BODY':'EOF';
    assert.equal(closureReader.closureWriteCandidate({tool_name:'Bash',tool_input:{command:`cat <<${marker}\n${close}\n${end}`}}),false);
  }
});

test('wrapper, hidden-position and document scans grow within their existing bound',()=>{
  for(const [unit,powershell,tail]of [['time ',false,''],['<<EOF\n',false,'\tEOF'],['x gh ',false,''],['$x = ',true,''],['$x=',true,''],['W { ',true,''],['command ',false,''],['x bash ',false,'']]) {
    const result=hostile.timing(text=>closureReader.scriptCommands(text,{powershell}),size=>scanInput(size,unit,tail),SCAN_TIMING);
    assert.ok(result.ok,`${unit}: ${result.message}`);
  }
});

test('attached gh words, variable commands and shell option spellings remain guarded on every shell', () => {
  const close = 'gh issue close 1 -R example.test/app';
  const commands = [
    `$sb={${close}}`, `?{${close}}`, `Where-Object{${close}}`, `Sort-Object{${close}}`,
    `Select-Object @{n='x';e={${close}}}`, `$h=@{a={${close}}}`, '$sb={gh pr create}',
    `$sb={gh api -X PATCH repos/example.test/app/issues/1 -f state=closed}`,
    `$r = if ($a) {${close}}`, `$r = try {${close}} catch {0}`, `1 | Where-Object {${close}}`,
    `Start-ThreadJob {${close}}`, `foo {${close}}`, `foo {gh api repos/example.test/app/issues/1} {${close}}`,
    `?{${close}`, `$x =${close}`, `$x +=${close}`, `$r =bash -c '${close}'`,
    `gh --% issue close 1`, `gh issue --% close 1`, `gh pr --% create --title T --body Safe`,
    'gh --% api -X PATCH repos/example.test/app/issues/1 -f state=closed',
    `pwsh -Command 'gh --% issue close 1'`, 'gh issue $v 1', 'gh $n close', 'gh @a', '& gh $a',
    'gh "$@"', 'gh "${a[@]}"', 'gh pr $v 7', 'function g { gh @args }; g issue close 1',
    'g() { gh "$@"; }; g issue close 1', 'stdbuf -oL gh $n close 1',
    `<# note #> ${close}`, `<# a\nb #> ${close}`, `gh pr view 7 <# x #>; ${close}`,
    `cmd /c"${close}"`, `pwsh /c '${close}'`, `pwsh --command '${close}'`,
    `pwsh -Command:'${close}'`, `pwsh -cwa '${close}'`, `stdbuf -oL pwsh --command '${close}'`,
    `env -iS '${close}'`, `env --split-string='${close}'`,
  ];
  for (const tool_name of ['PowerShell', 'Bash', 'exec_command']) for (const command of commands) {
    assert.equal(closureReader.closureWriteCandidate({tool_name,tool_input:{command}}), true, `${tool_name}: ${command}`);
  }
});

test('word-level controls preserve read commands, data owners and generic stop-parsing words', () => {
  const close = 'gh issue close 1 -R example.test/app';
  for (const tool_name of ['PowerShell','Bash','exec_command']) for (const command of [
    '$h=@{a=1}', '{a,b}', 'foo {a,b}', '$x = {gh pr view 7}', '$x={gh pr view 7}', '$h=@{a={gh pr view 7}}',
    `echo {${close}}`, `echo a={${close}}`, 'echo {gh pr view 7}', 'node x --name=gh issue close 1',
    'gh run list --limit $n', 'gh pr list --search $q', 'foo ${gh}', '<# note #> gh pr view 7',
    "echo '<# a #>'", 'gh --% pr view 7', 'gh --% pr list --assignee @me', 'echo --%',
    "pwsh /c 'gh pr view 7'", 'pwsh -ConfigurationName x -File y', "env -S 'gh pr view 7'",
    `Write-Warning ${close}`, `Write-Error ${close}`, `Write-Verbose ${close}`, `<# ${close} #> gh pr view 7`,
  ]) assert.equal(closureReader.closureWriteCandidate({tool_name,tool_input:{command}}), false, `${tool_name}: ${command}`);
  assert.ok(closureReader.shellCommands('gh --% issue close 1')[0].words.includes('--%'));
  assert.deepEqual(closureReader.scriptCommands('gh --% issue close 1')[0].words, ['gh','issue','close','1']);
  assert.ok(closureReader.scriptCommands("gh '--%' pr view 7")[0].words.includes('--%'));
  const attached = closureReader.scriptCommands('$x =gh pr view 7')[0];
  assert.equal(attached.words[0], 'gh'); assert.equal(attached.hidden, true);
  for (const command of ['gh api repos/{owner}/{repo}/pulls/7', 'gh --% api repos/{owner}/{repo}/pulls/7']) {
    assert.equal(closureReader.scriptCommands(command)[0].words.at(-1), 'repos/{owner}/{repo}/pulls/7');
  }
});

test('attached blocks, comments and stop-parsing scans retain the hostile input bound', () => {
  for (const [unit,powershell] of [['x {gh ',false],['a{gh} ',false],['<# ',true],['--% ',true],['$x =y ',true],['f { ',false]]) {
    const result = hostile.timing(text => {
      try { closureReader.scriptCommands(text,{powershell}); }
      catch (error) { assert.match(error.message,/bound exceeded/); }
    }, size => scanInput(size, unit, '', unit === 'f { ' ? '} ' : ''), SCAN_TIMING);
    assert.ok(result.ok, `${unit}: ${result.message}`);
  }
});

// Issue 779 remaining reader gaps, as the G0 closure matrix. Readings: PS is the PowerShell tool,
// EXEC and CXB are where PowerShell may run the command (Codex exec_command and Codex Bash), CB is
// Claude Bash (POSIX only). The guard allows every write it is shown, so each refusal below comes from
// the reader itself; `judged` means the guard was shown the write.
const MATRIX_READINGS = { PS: ['PowerShell', 'claude'], EXEC: ['exec_command', 'codex'], CXB: ['Bash', 'codex'], CB: ['Bash', 'claude'] };
const AMB_ONLY = { PS: 'refuse', EXEC: 'refuse', CXB: 'refuse', CB: 'allow' };
const ALL = { PS: 'refuse', EXEC: 'refuse', CXB: 'refuse', CB: 'refuse' };
const NONE = { PS: 'allow', EXEC: 'allow', CXB: 'allow', CB: 'allow' };
function matrixDecide(reading, command) {
  const closure = require('../scripts/toolkit-issue-closure.cjs');
  const seen = [];
  const guard = { assertClosable: n => { seen.push(`close ${n}`); return { status: 'allowed' }; }, checkTexts: () => { seen.push('texts'); return { status: 'allowed' }; }, checkEdit: () => { seen.push('edit'); return { status: 'allowed' }; } };
  const [tool_name, host] = MATRIX_READINGS[reading];
  const result = closure.issueClosureDecision({ tool_name, tool_input: { command } }, { host, guard });
  return result?.deny ? 'refuse' : seen.length ? 'judged' : 'allow';
}
function matrixWrong(rows) {
  const wrong = [];
  for (const [name, command, expected] of rows) for (const [reading, want] of Object.entries(expected)) {
    const got = matrixDecide(reading, command);
    if (got !== want) wrong.push(`${name} on ${reading}: ${got}, expected ${want}`);
  }
  return wrong;
}
test('779 closure matrix: piped data blocks, -c argument order, built iex text and two-reading write sets', () => {
  const close = 'gh issue close 1 -R example.test/app';
  const rows = [
    // L4r: a data command's block piped on to any further stage may be invoked there.
    ['L4r |% Invoke', `Write-Output {${close}} |% Invoke`, AMB_ONLY],
    ['L4r | foreach Invoke', `Write-Output {${close}} | foreach Invoke`, AMB_ONLY],
    ['L4r | Where-Object', `Write-Output {${close}} | Where-Object { $_.Invoke() }`, AMB_ONLY],
    ['L4r | Select-Object', `echo {${close}} | Select-Object { $_.Invoke() }`, AMB_ONLY],
    ['L4r | Select-Object @{e=...}', `Write-Output {${close}} | Select-Object @{e={$_.Invoke()}}`, AMB_ONLY],
    ['L4r | Out-String | iex', `Write-Output {${close}} | Out-String | iex`, AMB_ONLY],
    ['L4r attached |%{...} (attached gh refused everywhere)', `Write-Output{${close}}|%{$_.Invoke()}`, ALL],
    ['L4r | Out-Null (accepted false refusal)', `Write-Output {${close}} | Out-Null`, AMB_ONLY],
    ['L4r control: block alone', `Write-Output {${close}}`, NONE],
    ['L4r control: pipe in a later statement', `Write-Output {${close}}; gh pr view 7 | Out-String`, NONE],
    ['L4r control: chain operator', `Write-Output {${close}} || echo failed`, NONE],
    // Quoted text, comments and an escaped line break stay in the statement; a next line that starts
    // with | carries the pipeline on in PowerShell 7.
    ['L4r quoted ||', `Write-Output {${close}} 'a||b' |% Invoke`, AMB_ONLY],
    ['L4r quoted ;', `Write-Output {${close}} 'a;b' |% Invoke`, AMB_ONLY],
    ['L4r quoted &', `Write-Output {${close}} "a&b" |% Invoke`, AMB_ONLY],
    ['L4r block comment', `Write-Output {${close}} <# ; #> |% Invoke`, AMB_ONLY],
    ['L4r line comment ends the line, next line pipes', `Write-Output {${close}} # a; b\n|% Invoke`, AMB_ONLY],
    ['L4r backtick continuation', `Write-Output {${close}} \`\n|% Invoke`, AMB_ONLY],
    ['L4r next line starts with |', `Write-Output {${close}}\n| % Invoke`, AMB_ONLY],
    ['L4r control: pipe inside a later group', `Write-Output {${close}} (Get-Date | Out-String)`, NONE],
    ['L4r control: next line is another statement', `Write-Output {${close}}\ngh pr view 7 | Out-String`, NONE],
    // L7: positional parameters of a -c script, in any order or glued, including to the script's own text.
    ['L7 $2 $1', `sh -c '$2 $1' x 'issue close 1 -R example.test/app' gh`, ALL],
    ['L7 $1$2', `sh -c '$1$2' x g 'h issue close 1 -R example.test/app'`, ALL],
    ['L7 ${2}${1}', `sh -c '\${2}\${1}' x 'h issue close 1 -R example.test/app' g`, ALL],
    ['L7 $0', `sh -c '$0 issue close 1 -R example.test/app' gh`, ALL],
    ['L7 glued to script text', `sh -c 'g$1 issue close 1 -R example.test/app' x h`, ALL],
    ['L7 reordered by set', `bash -c 'set -- $2 $1; $@' x 'issue close 1 -R example.test/app' gh`, ALL],
    ['L7 reordered by shift', `sh -c 'shift; $1$2 issue close 1 -R example.test/app' x y g h`, ALL],
    ['L7 control: quoted "$@" keeps each word whole', `bash -c 'set -- "$2" "$1"; "$@"' x 'issue close 1 -R example.test/app' gh`, NONE],
    ['L7 escaped \\$ in a nested -c script', String.raw`sh -c 'sh -c "\$1\$2 \$3" x "$1" "$2" "$3"' _ g h 'issue close 1 -R example.test/app'`, ALL],
    ['L7 control: echo $1', `sh -c 'echo $1' x hello`, NONE],
    // Words count only whole: gh inside high or ghost, pr inside priority and api inside a URL are not gh writes.
    ['L7 control: commit message', `sh -c 'git commit -m "$1"' _ 'Fix high-priority bug in new parser'`, NONE],
    ['L7 control: echo a sentence', `sh -c 'echo "$1"' _ 'Fix high-priority bug in new parser'`, NONE],
    ['L7 control: file names', `sh -c 'mv "$1" "$2"' _ ghost.txt project-new.txt`, NONE],
    ['L7 control: many file names', `bash -c 'wc -l "$@"' _ src/graph.js src/http.js src/process.js a.js b.js c.js d.js e.js`, NONE],
    ['L7 control: URL', `bash -c 'curl -s "$1"' _ https://ghcr.io/v2/api/tags`, NONE],
    ['L7 control: word edges', `sh -c 'echo $1$2' x debug hello`, NONE],
    ['L7 control: read-only gh', `sh -c 'echo $1' x 'gh pr view 7'`, NONE],
    // L8: iex of a substitution or a built string, and script blocks created from text.
    ['L8 iex $()', `iex $('${close}')`, AMB_ONLY],
    ['L8 Invoke-Expression $()', `Invoke-Expression $('${close}')`, AMB_ONLY],
    ['L8 & scriptblock Create', `& ([scriptblock]::Create('${close}'))`, AMB_ONLY],
    ['L8 . scriptblock Create', `. ([ScriptBlock]::Create('${close}'))`, AMB_ONLY],
    ['L8 scriptblock in a variable', `$sb = [scriptblock]::Create('${close}'); & $sb`, AMB_ONLY],
    ['L8 InvokeCommand.InvokeScript', `$ExecutionContext.InvokeCommand.InvokeScript('${close}')`, AMB_ONLY],
    ['L8 char builder', `iex ([char]103 + 'h issue close 1 -R example.test/app')`, AMB_ONLY],
    ['L8 -join', `iex (-join ('g','h issue close 1 -R example.test/app'))`, AMB_ONLY],
    ['L8 Insert', `iex ('h issue close 1 -R example.test/app'.Insert(0,'g'))`, AMB_ONLY],
    ['L8 subexpression in a string', `iex "$('g')h issue close 1 -R example.test/app"`, AMB_ONLY],
    ['L8 control: iex of a substitution without gh', `iex $('Get-Date')`, NONE],
    ['L8 control: script block without gh', `& ([scriptblock]::Create('Get-Date'))`, NONE],
  ];
  // 785-L1: two readings that see different writes (noun, verb or target) are refused where PowerShell
  // may run the command; the same write in both readings is read as usual (clean Refs text needs no
  // lookup), and a write only the judged reading sees is judged.
  const H6 = String.raw`echo \" ; gh pr create --repo example.test/app --title T --body Refs ; echo \" ; echo "a\" ; ${close} ; echo \"b"`;
  const target = String.raw`echo \" ; gh issue close 1 -R example.test/app ; echo \" ; echo "a\" ; gh issue close 2 -R example.test/app ; echo \"b"`;
  rows.push(
    ['785-L1 H6 noun differs', H6, { EXEC: 'refuse', CXB: 'refuse' }],
    ['785-L1 target differs', target, { EXEC: 'refuse', CXB: 'refuse' }],
    ['785-L1 control: one write, both readings', String.raw`gh pr create --title T --body "Refs #9001 \"quoted\"" -R example.test/app`, { EXEC: 'allow', CXB: 'allow' }],
    // The key holds what decides closure: API method and fields, and closing references in PR text.
    ['785-L1 API method and state differ', String.raw`echo \" ; gh api repos/example.test/app/issues/1 ; echo \" ; echo "a\" ; gh api -X PATCH repos/example.test/app/issues/1 -f state=closed ; echo \"b"`, { EXEC: 'refuse', CXB: 'refuse' }],
    ['785-L1 PR body closing reference differs', String.raw`echo \" ; gh pr create -R example.test/app --title T --body Refs ; echo \" ; echo "a\" ; gh pr create -R example.test/app --title T --body 'Closes #1' ; echo \"b"`, { EXEC: 'refuse', CXB: 'refuse' }],
    ['785-L1 PR edit body differs', String.raw`echo \" ; gh pr edit 7 -R example.test/app --body Refs ; echo \" ; echo "a\" ; gh pr edit 7 -R example.test/app --body 'Fixes #1' ; echo \"b"`, { EXEC: 'refuse', CXB: 'refuse' }],
    ['785-L1 control: same close in both readings', String.raw`echo \" ; gh issue close 2 -R example.test/app ; echo \" ; echo "a\" ; gh issue close 2 -R example.test/app ; echo \"b"`, { EXEC: 'judged', CXB: 'judged' }],
    ['785-L1 control: same API read in both readings', String.raw`echo \" ; gh api repos/example.test/app/issues/1 ; echo \" ; echo "a\" ; gh api repos/example.test/app/issues/1 ; echo \"b"`, { EXEC: 'allow', CXB: 'allow' }],
    ['785-L1 control: write only the judged reading sees', String.raw`echo "a\"b" ; ${close}`, { EXEC: 'judged', CXB: 'judged' }],
  );
  assert.deepEqual(matrixWrong(rows), []);
});

test('779 new refusals hold under hostile suffixes and stay bounded', () => {
  for (const [command, powershell] of [['Write-Output {gh issue close 1} |% Invoke', true], ["sh -c '$2 $1' x 'issue close 1' gh", false], ["iex $('gh issue close 1')", true]]) {
    hostile.expectDefaultDeny(assert, text => {
      try { return !closureReader.closureWriteCandidate({ tool_name: powershell ? 'PowerShell' : 'Bash', tool_input: { command: `${command} ${text}` } }); } catch { return false; }
    }, hostile.cases(hostile.FAMILIES, ['shell']));
  }
  for (const [unit, powershell] of [['echo {gh} | ', true], ["sh -c '$1$2' x g h ", false], ['iex $(gh) ', true]]) {
    const result = hostile.timing(text => { try { closureReader.scriptCommands(text, { powershell }); } catch (error) { assert.match(error.message, /bound exceeded/); } }, size => scanInput(size, unit), SCAN_TIMING);
    assert.ok(result.ok, `${unit}: ${result.message}`);
  }
  // One long argument after a -c script, read the way Codex Bash reads it (both readings).
  for (const [head, unit] of [["sh -c '$1' x '", '"gh"'], ["sh -c '$1' x '", 'gh '], ["sh -c 'g$1 $2' x '", 'h issue close ']]) {
    const result = hostile.timing(text => { try { closureReader.closureWriteCandidate({ tool_name: 'Bash', tool_input: { command: text } }, { host: 'codex' }); } catch (error) { assert.match(error.message, /bound exceeded|two ways/); } }, size => head + unit.repeat(Math.floor((size - head.length - 1) / unit.length)) + "'", SCAN_TIMING);
    assert.ok(result.ok, `${head}${unit}: ${result.message}`);
  }
});

// Regression rows for the second G2 recheck of the 779 reader fixes (H1, M-b, M-c, M-d), each refused
// or judged where the reader used to let the close through.
test('779 recheck: gh among -c words, nested placements, piped block groups and moved targets', () => {
  const close = 'gh issue close 1 -R example.test/app';
  const rows = [
    // H1: a guarded gh among the words after a -c script (here a plain read) used to stop the reader
    // before it read the script, its placed reading and its reorders.
    ['H1 script close, gh api read among the words', `sh -c '${close}' x gh api user`, { PS: 'judged', EXEC: 'judged', CXB: 'judged', CB: 'judged' }],
    ['H1 $2 $1 plus gh api read', `sh -c '$2 $1' x 'issue close 1 -R example.test/app' gh api user`, ALL],
    ['H1 $1$2 plus gh api read', `sh -c '$1$2' x g 'h issue close 1 -R example.test/app' gh api user`, ALL],
    ['H1 $0 plus gh api read', `sh -c '$0 issue close 1 -R example.test/app' gh gh api user`, ALL],
    ['H1 shift plus gh api read', `sh -c 'shift; $1$2 issue close 1 -R example.test/app' x y g h gh api user`, ALL],
    ['H1 control: gh api read after a harmless script', `sh -c 'echo $1' x gh api user`, NONE],
    // M-c: a block group run inline (., %, Invoke-Command) outputs the inner block, which a later
    // stage of the statement around the group can invoke, even after a ; inside the group.
    ['M-c . { } piped', `. { Write-Output {${close}} } | % Invoke`, AMB_ONLY],
    ['M-c % { } piped', `1 | % { Write-Output {${close}} } | % Invoke`, AMB_ONLY],
    ['M-c Invoke-Command { } piped', `Invoke-Command { Write-Output {${close}} } | ForEach-Object Invoke`, AMB_ONLY],
    ['M-c later statement in the group', `. { Write-Output {${close}}; 1 } | % Invoke`, AMB_ONLY],
    ['M-c two groups out', `. { & { Write-Output {${close}} } } | % Invoke`, AMB_ONLY],
    ['M-c $( ) piped', `$(Write-Output {${close}}) | % Invoke`, AMB_ONLY],
    ['M-c control: group not piped', `& { Write-Output {${close}} }`, NONE],
    ['M-c control: pipe in a later statement after the group', `. { Write-Output {${close}} }; gh pr view 7 | Out-String`, NONE],
    ['M-c control: pipe inside a later statement of the group', `. { Write-Output {${close}}; gh pr view 7 | Out-String }`, NONE],
    ['M-c control: function body, next line pipes another command', `function f { Write-Output {${close}} }\ngh pr view 7 | Out-String`, NONE],
  ];
  assert.deepEqual(matrixWrong(rows), []);
  // M-d: without -R, a folder change or GH_REPO decides the repository, so a move only the PowerShell
  // reading runs makes the two readings name different writes.
  const twoWays = (tool_name, command) => {
    try { closureReader.closureCommands({ tool_name, tool_input: { command } }, { host: 'codex' }); return false; } catch (error) { return /two ways/.test(error.message); }
  };
  for (const tool of ['exec_command', 'Bash']) {
    for (const move of [`$env:GH_REPO='other.test/app'`, String.raw`cd ..\other`, String.raw`Set-Location C:\other`]) {
      assert.equal(twoWays(tool, String.raw`echo "a\" ; ` + move + String.raw` ; echo \"b" ; gh issue close 1`), true, `${tool}: ${move}`);
      // With -R the move does not decide the repository, so both readings name the same write.
      assert.equal(twoWays(tool, String.raw`echo "a\" ; ` + move + String.raw` ; echo \"b" ; gh issue close 1 -R example.test/app`), false, `${tool}: ${move} with -R`);
    }
    assert.equal(twoWays(tool, String.raw`echo "a\" ; echo \"b" ; gh issue close 1`), false, `${tool}: no move`);
  }
});

test('779 recheck: repeated and nested -c placements stay inside one budget', () => {
  // M-b: a script that repeats $1, nested inside another that repeats $1, multiplies the placed text.
  // Every placed reading shares the command's budget, so these stay quick and the close is still judged.
  const close = 'gh issue close 1 -R example.test/app';
  const nested = (outer, k, r, len) => `${close} ; ` + Array.from({ length: outer }, () => `sh -c '${'$1 ; '.repeat(k)}' x "sh -c '${'\\$1 '.repeat(r)}' y ${'a'.repeat(len)}"`).join(' ; ');
  const flat = (calls, reps, len) => `${close} ; ` + Array.from({ length: calls }, () => `sh -c '${'$1 '.repeat(reps)}' x ${'a'.repeat(len)}`).join(' ; ');
  for (const [name, command] of [['nested', nested(7, 100, 200, 3000)], ['flat', flat(100, 200, 4500)], ['spaced flat', flat(120, 200, 4500).replace(/\$1 /g, '$1  ')]]) {
    for (const reading of ['CXB', 'CB']) {
      const started = process.hrtime.bigint();
      const got = matrixDecide(reading, command);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      assert.equal(got, 'judged', `${name} on ${reading}`);
      assert.ok(ms < 5000, `${name} on ${reading} took ${Math.round(ms)} ms`);
    }
  }
  // A placement past the budget that may make gh is refused, not skipped.
  const glued = `sh -c '${'g$1 '.repeat(400)}' x ${'h'.repeat(6000)}`;
  assert.equal(matrixDecide('CB', glued), 'refuse');
  // A placement past the budget with no gh in reach is not read and not refused.
  assert.equal(matrixDecide('CB', `sh -c '${'echo $1 ; '.repeat(400)}' x ${'a'.repeat(6000)}`), 'allow');
});

test('779 round 4: every placement is charged the script and words it reads', () => {
  // M1: a script of empty slots builds almost no text but each reorder step still reads the whole
  // script (or every word, when $@ is escaped), so 2048 steps were charged nearly nothing.
  const close = 'gh issue close 1 -R example.test/app';
  const tail = `$1$2$3' x g h issue close pr new`;
  for (const [name, command] of [
    ['empty $9 slots', `${close} ; sh -c '${'$9'.repeat(30720)}${tail}`],
    ['empty ${9} slots', `${close} ; sh -c '${'${9}'.repeat(15360)}${tail}`],
    ['escaped $@ and many words', `${close} ; sh -c '\\$@ ${tail} ${'a '.repeat(40000)}`],
  ]) {
    for (const reading of ['CXB', 'CB']) {
      const started = process.hrtime.bigint();
      const got = matrixDecide(reading, command);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      assert.equal(got, 'refuse', `${name} on ${reading}`);
      assert.ok(ms < 5000, `${name} on ${reading} took ${Math.round(ms)} ms`);
    }
  }
  // Empty slots with no gh in reach are still read as plain commands, quickly.
  const started = process.hrtime.bigint();
  assert.equal(matrixDecide('CB', `sh -c '${'$9'.repeat(30720)}echo $1' x hello`), 'allow');
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 5000);
});

// Every Claude Code tool whose input carries a command line, from the host's own tool list (the
// desktop app's Terminal panel tools included). A tool that runs a command but is not a shell tool
// skips the merge hold, the push and attribution checks and the user-state guard, as the Terminal
// panel tool did before it joined the list.
const CLAUDE_COMMAND_TOOLS = Object.freeze(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal']);
const CLAUDE_NO_COMMAND_TOOLS = Object.freeze(['mcp__terminal__open_terminal_tab', 'mcp__terminal__list_terminal_tabs', 'mcp__terminal__stop_terminal_tab', 'mcp__terminal__read_terminal']);

test('every tool that runs a command line is a shell tool and reaches every Claude shell guard', () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..');
  for (const name of CLAUDE_COMMAND_TOOLS) assert.ok(SHELL_TOOL_NAMES.includes(name), `${name} runs a command but is not a shell tool`);
  for (const name of CLAUDE_NO_COMMAND_TOOLS) assert.equal(ShellCall.isShellTool(name), false, name);
  // Any tool a hook-pack row sends with a string `command` is a shell tool too, so a row added for a
  // new command tool fails here until the tool joins the list.
  const corpus = path.join(root, 'repo', 'tests', 'hook-pack', 'corpus');
  const seen = new Set();
  const walk = item => {
    if (Array.isArray(item)) item.forEach(walk);
    else if (item && typeof item === 'object') {
      if (typeof item.tool_name === 'string' && item.tool_input && typeof item.tool_input.command === 'string') seen.add(item.tool_name);
      Object.values(item).forEach(walk);
    }
  };
  for (const file of fs.readdirSync(corpus).filter(name => name.endsWith('.json'))) walk(JSON.parse(fs.readFileSync(path.join(corpus, file), 'utf8')));
  assert.ok(seen.has('mcp__terminal__run_in_terminal'));
  for (const name of seen) assert.ok(ShellCall.isShellTool(name), `hook-pack rows send ${name} a command, but it is not a shell tool`);
  // Each Claude command tool reaches the attribution hook and the blocking governance hook (merge
  // hold, push and user-state checks) through the real matchers of both plugin copies.
  for (const file of [['.claude-plugin', 'hooks', 'hooks.json'], ['repo', 'contracts', 'toolkit-local-bridge', 'claude-plugin', 'hooks', 'hooks.json']]) {
    const groups = JSON.parse(fs.readFileSync(path.join(root, ...file), 'utf8')).hooks.PreToolUse;
    const reaching = (script, blocking = false) => groups.filter(group => group.hooks.some(hook => hook.command.includes(script) && (!blocking || hook.onFailure === 'block')));
    const matches = (group, name) => (/^[A-Za-z0-9_|]+$/.test(group.matcher) ? group.matcher.split('|').includes(name) : new RegExp(group.matcher).test(name));
    for (const name of CLAUDE_COMMAND_TOOLS) {
      assert.ok(reaching('attribution-hook.cjs').some(group => matches(group, name)), `${file.join('/')}: ${name} skips the attribution hook`);
      assert.ok(reaching('governance-hook.cjs" --event PreToolUse', true).some(group => matches(group, name)), `${file.join('/')}: ${name} skips the blocking governance hook`);
    }
  }
});

test('the Terminal panel tool is read as an unknown shell, so both the bash and PowerShell readings judge it', () => {
  const { shellOf, scriptContext } = require('../scripts/toolkit-shell-call.cjs');
  const input = { tool_name: 'mcp__terminal__run_in_terminal', cwd: os.tmpdir(), tool_input: { command: 'gh pr merge 5 --merge', cwd: path.join(os.tmpdir(), 'tab'), title: 'merge' } };
  const call = ShellCall.from(input);
  assert.equal(call.isShell, true);
  assert.equal(call.unreadable, false);
  assert.equal(call.text, 'gh pr merge 5 --merge');
  assert.equal(call.folder, path.join(os.tmpdir(), 'tab'));
  assert.equal(shellOf(input, 'claude'), null);
  assert.equal(scriptContext(input, { host: 'claude' }).uncertainShell, true);
  // A Terminal call with no command at all cannot be read; one that could merge is refused.
  assert.equal(ShellCall.from({ tool_name: 'mcp__terminal__run_in_terminal', tool_input: { cwd: os.tmpdir(), title: 'gh pr merge 5' } }).refusal(), UNREADABLE);
});

// PR 2089 G2 L1 and L4: `substitutions` keeps each command substitution whole in its word, marked
// expanding, and lists the text it runs; the bash reading also reads a backtick span's text (its
// escapes undone as bash undoes them) and an ANSI-C quote. Without the option the words are as before.
test('shellCommands lists the text each command substitution runs, and reads an ANSI-C quote in bash', () => {
  const { shellCommands } = require('../scripts/toolkit-shell-call.cjs');
  const B = String.fromCharCode(96); const BS = String.fromCharCode(92); const Q = String.fromCharCode(39);
  const read = (text, options) => shellCommands(text, { substitutions: true, ...options }).map(({ words, expanding, substitutions }) => ({ words, expanding, substitutions }));
  assert.deepEqual(read('echo "$(echo "x"; git status)" done'), [{ words: ['echo', '$(echo "x"; git status)', 'done'], expanding: [false, true, false], substitutions: ['echo "x"; git status'] }]);
  assert.deepEqual(read('git push origin $(git branch --show-current)'), [{ words: ['git', 'push', 'origin', '$(git branch --show-current)'], expanding: [false, false, false, true], substitutions: ['git branch --show-current'] }]);
  assert.deepEqual(read(`echo ${B}x; git status ${B}`, { bash: true })[0].substitutions, ['x; git status ']);
  assert.deepEqual(read(`echo ${B}echo ${BS}${B}git status${BS}${B}${B}`, { bash: true })[0].substitutions, [`echo ${B}git status${B}`]);
  assert.deepEqual(read(`echo "${B}echo ${BS}"a${BS}"${B}"`, { bash: true })[0].substitutions, ['echo "a"']);
  assert.deepEqual(read(`echo ${B}unclosed git status`, { bash: true })[0].substitutions, ['unclosed git status']);
  assert.deepEqual(read('echo $(unclosed git status')[0].substitutions, ['unclosed git status']);
  assert.deepEqual(read(`echo '$(git status)'`), [{ words: ['echo', '$(git status)'], expanding: [false, false], substitutions: undefined }]);
  // PowerShell's backtick escapes inside a subexpression; it never opens a span.
  assert.deepEqual(read(`echo "$(echo ${B}) ; git status)"`, { powershell: true })[0].substitutions, [`echo ${B}) ; git status`]);
  // ANSI-C: the escaped quote mark does not end the quote, and a `$$` before a quote is no ANSI-C quote.
  assert.deepEqual(read(`echo $${Q}${BS}${Q}${Q} ; git status ; echo ${Q}${Q}`, { bash: true }).map(({ words }) => words), [['echo', `$${BS}${Q}`], ['git', 'status'], ['echo', '']]);
  assert.deepEqual(read(`echo $$${Q}a ; b${Q}`, { bash: true }).map(({ words }) => words), [['echo', '$$a ; b']]);
  // Without the option, nothing changes: an unquoted $( still splits the command.
  assert.deepEqual(shellCommands('git push origin $(git branch --show-current)').map(({ words }) => words), [['git', 'push', 'origin', '$'], ['git', 'branch', '--show-current']]);
});

// A `<<` inside a parameter expansion or an arithmetic expression is no here-document, as bash reads
// it: the lines after it run, so the closure reader and the push reader read them as commands.
test('readDocuments takes no here-document from a << inside ${...} or arithmetic', () => {
  const { readDocuments, executableCommands } = require('../scripts/toolkit-shell-call.cjs');
  for (const opener of ["echo ${x:-<<'EOF'}", 'echo $((1<<EOF))', '(( x = 1<<EOF ))', 'echo $[1<<EOF]']) {
    const text = `${opener}\ngh issue close 1\nEOF`;
    assert.equal(readDocuments(text).docs.size, 0, opener);
    assert.ok(executableCommands(text).some(({ words }) => words.join(' ') === 'gh issue close 1'), opener);
  }
  // Controls: a here-document after a closed expansion, or inside $(...), is still one.
  assert.equal(readDocuments("echo ${x} && cat <<'EOF'\ngh issue close 1\nEOF").docs.size, 1);
  assert.equal(readDocuments("echo \"$(cat <<'EOF'\ngh issue close 1\nEOF\n)\"").docs.size, 1);
  // commandsOnly keeps a here-document's opener and takes out its body, which it lists as a script.
  const kept = readDocuments("cat <<'EOF' | bash\ngit status\nEOF\necho done", { commandsOnly: true });
  assert.equal(kept.source, "cat <<'EOF' | bash\necho done");
  assert.deepEqual(kept.nested, ['git status']);
});

// The push reader reads every here-document body as a script unless the document is shown to be a
// message git or gh writes (PR 2104 G2 M1): a shell named by a variable or a path, `source
// /dev/stdin`, a git alias or `$(cat <<'EOF')` as a command or a value may run it.
test('readDocuments commandsOnly lists a body unless git or gh reads it as a message', () => {
  const { readDocuments } = require('../scripts/toolkit-shell-call.cjs');
  const body = 'git push origin feature';
  const listed = (header, after = '') => readDocuments(`${header}\n${body}\nEOF${after}`, { commandsOnly: true }).nested.includes(body);
  for (const header of ["$SHELL <<'EOF'", "${SHELL} <<'EOF'", "\"$BASH\" -s <<'EOF'", '$SHELL <<EOF', "source /dev/stdin <<'EOF'",
    ". /dev/stdin <<'EOF'", "source /dev/fd/0 <<'EOF'", "git -c alias.p='!sh' p <<'EOF'", "s=$(cat <<'EOF'", "$(cat <<'EOF'",
    "cat > x.sh <<'EOF'", "eval \"$(cat <<'EOF'", "git commit -m x; \"$(cat <<'EOF'", "git commit -m \"$(cat x <<'EOF'"]) {
    assert.equal(listed(header, '\n)'), true, header);
  }
  // PR 2104 G2 round 2 (M3, L9, L10): a substitution after a finished commit, a header bash quotes
  // differently, anything after the opener, or an editor that may run the message.
  for (const header of ["git commit -m x && $(cat <<'EOF'", "git commit -m x; $(cat <<'EOF'", "git commit -m x | $(cat <<'EOF'",
    "git commit -m x & $(cat <<'EOF'", 'git commit -m x`"<<EOF"`', "git commit -m $'\\'<<EOF'", "git commit -m \"$(cat <<'EOF' | . /dev/stdin",
    "git commit -F - <<'EOF' | sh", "(sh; git commit -F -) <<'EOF'", "git commit -e -F - <<'EOF'", "git commit --edit -F - <<'EOF'",
    "gh pr create --editor --body-file - <<'EOF'"]) {
    assert.equal(listed(header, '\n)"'), true, header);
  }
  // PR 2104 G2 round 3 (M4, L11): only exact allowed options and plain words are data. git takes any
  // unambiguous prefix of a long option (`--edi`), a variable or glob can become one, and an option
  // after the substitution closes counts too; a commit with no `-F -` does not read its standard input.
  for (const header of ["git commit --edi -F - <<'EOF'", "git commit --ed -F - <<'EOF'", "git commit --e -F - <<'EOF'",
    "git tag -a v1 --edi -F - <<'EOF'", "git commit $E -F - <<'EOF'", "git commit -F - --e* <<'EOF'", "git commit -F - * <<'EOF'",
    "git commit '-e' -F - <<'EOF'", "git commit --allow-empty <<'EOF'", "/usr/bin/git commit -F - <<'EOF'", "git notes add -F - <<'EOF'"]) {
    assert.equal(listed(header), true, header);
  }
  for (const after of ['\n)" -e', '\n)" | sh', '\n)"x -e', '\n) -e', '']) {
    assert.equal(listed("git commit -m \"$(cat <<'EOF'", after), true, after);
  }
  assert.equal(listed("git commit -m $(cat <<'EOF'", '\n)'), true);
  // PR 2104 G2 round 3 (M4, L12): a line that may redefine git or cat (changesLookup) reads every body.
  const { changesLookup } = require('../scripts/toolkit-shell-call.cjs');
  for (const line of ['git() { . /dev/stdin; }', 'function git { :; }', "alias git='. /dev/stdin'", 'shopt -s expand_aliases',
    'cat() { . /dev/stdin; }', 'hash -p /tmp/x git', 'PATH=/tmp/x:$PATH', 'source ./x.sh', '. ./x.sh', 'eval x', 'enable -n cat',
    'Set-Alias git iex', 'sal cat iex', '$env:Path = "x"']) {
    assert.equal(changesLookup(line), true, line);
  }
  assert.equal(changesLookup("git commit -m \"$(cat <<'EOF'\nfix: x\nEOF\n)\" && git push origin feature"), false);
  assert.equal(readDocuments(`cat() { . /dev/stdin; }\ngit commit -m "$(cat <<'EOF'\n${body}\nEOF\n)"`, { commandsOnly: true, messageData: false }).nested.includes(body), true);
  // A PowerShell here-string opens one only in the PowerShell reading: in bash `x@'` is a word and a quote.
  assert.equal(readDocuments(`git commit -m x@'\n${body}\n'@`, { commandsOnly: true }).docs.size, 0);
  // A header carried on from the line before (a continued command) is not read as data.
  assert.equal(readDocuments(`git commit \\\n-F - <<'EOF'\n${body}\nEOF`, { commandsOnly: true }).nested.includes(body), true);
  // Controls: a commit, tag or pull request message, as git or gh reads it, is data.
  for (const header of ["git commit -F - <<'EOF'", "git -C ../wt commit -F - <<'EOF'", "gh pr create --body-file - <<'EOF'",
    "git commit -m \"$(cat <<'EOF'", "gh pr create --title t --body \"$(cat <<'EOF'", "git tag -a v1 -F - <<'EOF'"]) {
    assert.equal(listed(header, '\n)"'), false, header);
  }
  for (const after of ['\n)" && git push origin feature', '\n)"; echo done', '\n)" || exit 1']) {
    assert.equal(listed("git commit -m \"$(cat <<'EOF'", after), false, after);
  }
  assert.equal(listed("cd repo && git commit -a -F - <<'EOF'"), false);
  assert.deepEqual(readDocuments(`git commit -m @'\n${body}\n'@`, { commandsOnly: true, powershell: true }).nested, []);
  assert.deepEqual(readDocuments(`$m = @'\n${body}\n'@`, { commandsOnly: true, powershell: true }).nested, [body]);
});
