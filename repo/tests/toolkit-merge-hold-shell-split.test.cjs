'use strict';

// How the merge hold splits a command's text (toolkit-shell-layout.cjs, toolkit-shell-call.cjs): it always comes to an end,
// and a quote in ${...} or a case, a word before a group and a wrapper's options are read as the shell and the program read
// them. Every case uses a temporary user-state folder and a temporary git repository, and no command in it is run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

require('./support/broken-hold-agrees.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { attributionRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const closureGuard ={ checkPullRequest: () => ({ status: 'allowed' }) };

const SCRIPTS = path.join(__dirname, '..', 'scripts');
const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';

// A clone-shaped repository on a feature branch, origin on github.com, and a temporary home.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-shell-split-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo, { recursive: true });
  for (const args of [['init', '-q', '-b', 'feature'], ['remote', 'add', 'origin', 'https://github.com/owner/a.git']]) {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${SHA}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: path.join(root, 'home') });
  const registryPath = path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  return { root, repo, options: { closureGuard, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') } } };
}

// A bash command, one in a shell the hold cannot name (the terminal tab, Codex), and a PowerShell one.
const BASH = ['claude', 'Bash']; const TAB = ['claude', 'mcp__terminal__run_in_terminal']; const CODEX = ['codex', 'Bash']; const POWERSHELL = ['claude', 'PowerShell'];
const decide = (ctx, [host, tool], command) => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';
const passing = (ctx, readers, commands) => commands.flatMap(command => readers.filter(reader => !decide(ctx, reader, command)).map(reader => `${reader.join('/')}: ${command.slice(0, 160)}`));
const refused = (ctx, readers, commands) => commands.flatMap(command => readers.map(reader => [reader, decide(ctx, reader, command)]).filter(([, deny]) => deny).map(([reader, deny]) => `${reader.join('/')}: ${command.slice(0, 160)} => ${deny.slice(0, 90)}`));

// Runs `script` in a program of its own, which is stopped after its time, since a read with no end would hold this file for
// good. Gives what it prints as JSON.
function apart(t, script, given) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-shell-split-apart-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'script.cjs'); fs.writeFileSync(file, script); fs.writeFileSync(path.join(folder, 'given.json'), JSON.stringify(given));
  const run = spawnSync(process.execPath, [file, SCRIPTS, path.join(folder, 'given.json')], { encoding: 'utf8', timeout: 90000, windowsHide: true });
  assert.equal(run.error?.code, undefined, 'the read never came to an end');
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

// #1807 row 112 (PR 2299 G2 M1): a group with no command in it, ending a group that a pipe follows, sent the walk over the
// piped commands back to the place it stood at. Red before: the first of each kind never came to an end, so the hook's time ran
// out and the call ran unchecked.
const EMPTY_GROUPS = ['(a()|b)|', '(a() | b) | c', '((a()|b)|c)|d', '(a ()|()|b)|c', '{ a() | b; } | c', '()|a', '(())|a', '(()|())|a', '(a|())|b', '(a;()|b)|c|()|d',
  '(Get-Content a.txt | ForEach-Object { $_.Trim() } | Sort-Object) | Set-Content b.txt',
  '$x = (Get-ChildItem | ForEach-Object { $_.Name.ToLower() } | Select-Object -Unique) | Out-String',
  "cat > a.js <<'EOF'\nconst re = /(a()|b)|c/;\nEOF", '(f() | mask) | 1\n(base() | re.M) | re.S\n(a() | b()) | c()'];
test('a command with an empty group beside a pipe is read to its end, and passes', t => {
  const read = apart(t, `
    const [, , scripts, given] = process.argv; const { shellCommands, scriptCommands } = require(require('node:path').join(scripts, 'toolkit-shell-call.cjs'));
    const texts = JSON.parse(require('node:fs').readFileSync(given, 'utf8')); let read = 0;
    for (const text of texts) for (const options of [{}, { powershell: true }, { uncertainShell: true }]) { shellCommands(text, options); scriptCommands(text, options); read += 1; }
    process.stdout.write(JSON.stringify(read));`, EMPTY_GROUPS);
  assert.equal(read, EMPTY_GROUPS.length * 3);
  const ctx = context(t);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX, POWERSHELL], EMPTY_GROUPS), []);

});

// The hard end of the readers' loops, whatever makes one stand still: each loop's step is made to stand still in turn, and the
// read must end with the reader's own reason. Red before: there was no such end, so each would go on for good.
test('a loop of the shell reader that stops moving on ends the read, and every check refuses with the plain reason', t => {
  const texts = ['echo a; echo b\necho c', '(a;b)|c', 'cat <<E\na\nb\nE\necho b', 'sudo env A=1 nice -n 5 a b', '. { . { gh a }; b }; c; d', '& { gh a }.b; c', "echo {gh a} | b\n{ gh c } | d; (e; { gh f } ) | g", '$(gh a; b) | c', '& { echo { gh a } } | c', '( x { gh a } ; b ) ; c | d'];
  const found = apart(t, `
    const [, , scripts, given] = process.argv; const fs = require('node:fs'); const path = require('node:path'); const Module = require('node:module');
    const { texts } = JSON.parse(fs.readFileSync(given, 'utf8')); const NAMES = ['toolkit-shell-layout.cjs', 'toolkit-shell-wrappers.cjs', 'toolkit-shell-piped.cjs', 'toolkit-shell-call.cjs'];
    // The reader's files, with step \`number\` of \`name\` standing still.
    const load = (name, number) => {
      const loaded = {};
      for (const one of NAMES) {
        const file = path.join(scripts, one); let step = -1; let source = fs.readFileSync(file, 'utf8');
        if (one === name) source = source.replace(/\\bonward\\.to\\(/g, whole => ((step += 1) === number ? whole + '0 * ' : whole));
        const copy = new Module(file); copy.filename = file; copy.paths = []; copy.require = asked => (asked.startsWith('./') ? loaded[path.basename(asked)] : require(asked));
        copy._compile(source, file); copy.loaded = true; loaded[one] = copy.exports; require.cache[file] = copy;
      }
      return loaded[NAMES.at(-1)];
    };
    const out = { steps: [], checks: {} };
    for (const name of NAMES) {
      const steps = fs.readFileSync(path.join(scripts, name), 'utf8').match(/\\bonward\\.to\\(/g)?.length ?? 0;
      for (let number = 0; number < steps; number += 1) {
        const reader = load(name, number); const ends = new Set();
        for (const text of texts) for (const options of [{}, { powershell: true }, { uncertainShell: true }]) for (const read of [() => reader.shellCommands(text, options), () => reader.scriptCommands(text, options), () => reader.splitAsShell(text, options)]) { try { read(); ends.add('read'); } catch (error) { ends.add(error.code || error.message); } }
        out.steps.push([name, number, ends.has('SHELL_READ_STUCK'), [...ends].filter(end => end !== 'read' && end !== 'SHELL_READ_STUCK')]);
      }
    }
    // The checks that read a command with it, with the main loop of the command reader standing still.
    load(NAMES.at(-1), 0);
    const command = 'git push origin feature'; const input = { cwd: scripts, tool_name: 'Bash', tool_input: { command } };
    const held = command => require(path.join(scripts, 'toolkit-merge-hold.cjs')).decide({ ...input, tool_input: { command } }, { host: 'claude', environment: {} })?.deny;
    out.checks.hold = held(command); out.checks.idle = held('echo a');
    const guard = require(path.join(scripts, 'toolkit-attribution-guard.cjs'));
    out.checks.attribution = guard.attributionDecision({ ...input, tool_input: { command: 'gh pr edit 5 --body x' } }, { host: 'claude' }).hookSpecificOutput?.permissionDecisionReason;
    out.checks.other = guard.attributionDecision({ ...input, tool_input: { command: 'echo a' } }, { host: 'claude' });
    process.stdout.write(JSON.stringify(out));`, { texts });
  assert.equal(found.steps.length, 6, `steps: ${found.steps.length}`);
  assert.deepEqual(found.steps.filter(([, , stuck, others]) => !stuck || others.length), []);
  for (const said of [found.checks.hold, found.checks.idle]) assert.match(said, /could not read this shell command: its reader stopped moving on/);
  assert.match(found.checks.attribution, /its reader stopped moving on/);
  assert.deepEqual(found.checks.other, {});
});

// Values, cases and empty groups one after another or inside one another, in Codex, where the text is read as bash's and as PowerShell's.
test('long text of ${...}, case and empty groups is read in step with its length', t => {
  const ctx = context(t);
  for (const piece of ['${', '"${', '${x%"', '"${x%\'', '${a}', '${ ', '$(case x in x) ', '"$(case ', '$(case x in x) a;; esac)', '()|', '(a()|']) {
    const result = hostile.timing(text => decide(ctx, CODEX, text), size => piece.repeat(Math.floor(size / piece.length)), { startSize: 8192, maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(piece)}: ${result.message}`);
  }
});

// #1807 row 113 (PR 2299 G2 M2): ${...} is part of its word to its own }, so a quote or a # in it pairs with nothing after it.
// Red before: those marked passed on the parent (a quote in a pattern, a # after a blank), and the case commands on main too.
test('an API landing in a variable is refused whatever stands in a ${...} or a $(...) beside it', t => {
  const ctx = context(t);
  const land = value => `gh api -X PUT -f commit_title=${value} "$P/5/merge"`;
  assert.deepEqual(passing(ctx, [BASH, CODEX], [
    // A pattern's quotes, in double quotes too.
    `"\${t%'"'} (5)"`, `"\${t#'"'} (#5)"`, `"\${t##*'"'} (5)"`, `"\${t/'"'/x} (5)"`, `"\${t//\\"/x} (5)"`, `"\${t^^'"'} (5)"`, `"\${t,,'"'} (5)"`, `"\${!t%'"'} (5)"`, `"\${t[0]%'"'} (5)"`, `"\${@#'"'} (5)"`, `\${t%$'\\''} --jq '.a | .b'`,
    // A value's quotes: a single one is text in double quotes.
    `"\${t:-'} (5)"`, `"\${t:-"a|b"} (5)"`, `"\${t:-$(echo '"')} (5)"`, `"\${t:-\`echo '"'\`} (5)"`, `"\${t:-\${y%'"'}} (5)"`, `\${t:-'a}b|c'}`, `\${t:-"a}b|c"}`, `\${t:-\\'} --jq '.a | .b'`, '${t:-a\nb}', '"${t:-a\n(b}"',
    // No comment starts in one.
    `\${x// #/} --jq '.a | .b'`, `\${x%% #*} --jq '.a | .b'`, `\${t:- #a} --jq '.a | .b'`, `\${#t} --jq '.a | .b'`,
    // A command's own quotes, a case's patterns and a comment.
    `"\${ echo '"'; } (5)"`, `\${ echo 'a|b'; }`, `"$(echo '"' # it's\n) (5)"`, `"$((1 << 2)) (5)"`,
    `"$(case x in x) echo '"';; esac) (5)"`, `"$(case x in (x) echo '"';; esac) (5)"`, `"$( (case x in x) echo '"';; esac) ) (5)"`, `"$(if true; then case x in y|x) echo '"';; z) :;; esac; fi) (5)"`, `"$(case x in x) case y in y) echo '"';; esac;; esac) (5)"`, `"$(case 'a b' in *' '*) echo '"';; esac) (5)"`, `"$(echo case) (5)"`, `"$(echo a; echo esac) (5)"`,
  ].map(land)), []);
  // A push on the line after a ${...} with a # in it goes on from it.
  assert.deepEqual(passing(ctx, [BASH, CODEX], ['y=${x%% #*}', 'y=${x// #/}', 'y=${x:- #1}', 'y="${x%% #*}"', 'y=${ echo a#b; }', 'y=${#x}'].flatMap(lead => [`${lead}; git push origin \\\n  HEAD:main`, `${lead}; git \\\npush origin HEAD:main`])), []);
  // Reads and pushes to another branch beside the same pass.
  assert.deepEqual(refused(ctx, [BASH, CODEX], [
    `gh api -f t="\${t%'"'} (5)" "$P/5/comments"`, `gh api --jq "\${x// #/}" "$P/5"`, `gh api -f t="$(case x in x) echo '"';; esac) (5)" "$P/5/comments"`, 'y=${x%% #*}; git push origin \\\n  feature', `case $x in a) echo "it's";; esac; git status`, `echo "\${x%'"'} | merge" > notes.md`,
  ]), []);
});

// #1807 row 112 (PR 2299 G2 M3): an option whose value may be left out takes it glued on alone, so the next word is the program.
// Red before: each of the first list passed on the parent, those written out in full on main too, and the second on main.
const HOST = 'claude -p merge';
test('a launch is read past each wrapper option as its program takes it', t => {
  const ctx = context(t); const readers = [BASH, CODEX];
  const behind = (wrapper, options) => options.map(option => `${wrapper} ${option} ${HOST}`);
  assert.deepEqual(passing(ctx, readers, [
    ...behind('echo x | xargs', ['--replace', '--replac', '--repl', '--r', '--max-lines', '--max-line', '--max-l', '--eof', '--eo', '--replace=X', '--eof=x', '-i', '-iI', '-iL', '-e', '-eE', '-l', '-l2', '-ti', '-0r', '--null', '--no-run', '--open', '--exit']), 'echo merge | xargs --repl codex exec {}',
    ...behind('sudo', ['--login', '--logi', '--log', '--lo', '-i', '-s', '--set-home', '--preserve-env', '--pre', '--non', '--stdin', '--reset']), ...behind('env', ['-i', '-v', '--block-signal', '--default', '--list', '--debug']), ...behind('watch', ['-d', '--diff']),
  ]), []);
  assert.deepEqual(passing(ctx, readers, [
    ...behind('echo x | xargs', ['-I X', '-0I X', '-J %', '-R 2', '-S 9', '-L 1', '-n 1', '-tn 1', '-P 2', '-d ,', '-E x', '-s 900', '-a f', '--max-a 1', '--max-p 2', '--max-c 900', '--del ,', '--ar f', '--process-slot-var V', '--pro V']),
    ...behind('sudo', ['-iu me', '-a x', '--auth x', '--us me', '--gr g', '--prom x', '--cl 3', '--command 5', '--other me', '--rol r', '--typ t', '--login-c x', '--chd /x', '--chr /x']), ...behind('doas', ['-u me', '-a x']),
    ...behind('env', ['-u X', '-iu X', '--unse X', '-C .', '--ch .', '-a x', '--argv0 x', '--argv x', '-P /bin']), ...behind('timeout', ['-vk 1 5', '--kil 1 5', '--sig KILL 5', '--fore 5']), ...behind('nice', ['--adj 5', '-n5', '-5']), ...behind('exec', ['-la x', '-cl']),
    ...behind('/usr/bin/time', ['-f x', '-ao f', '--form x', '--out f', '-v']), ...behind('stdbuf', ['--out L', '-oL']), ...behind('ionice', ['-c 2', '--class 2', '-c2 -n 0']), ...behind('watch', ['-n 5', '-tn 5', '--int 5', '--eq 5', '-s d']), ...behind('setsid', ['-w', '--wa']),
  ]), []);
  // The same before another program starts no host.
  assert.deepEqual(refused(ctx, readers, ['echo x | xargs --repl grep claude merge.md', 'echo claude | xargs --max-l echo merge', 'sudo --logi grep claude merge.md', 'env --argv x grep claude merge.md', 'echo x | xargs -I claude grep merge claude']), []);
});

// #1807 row 112 (PR 2299 G2 M4): a group opens after !, time and what else may stand before one, so what its commands print is
// piped on. Red before: each passed on the parent whose lead is time, !, (, a case pattern, or coproc, as did the first on main.
test('text a group prints to a shell is a script, whatever word stands before the group', t => {
  const ctx = context(t);
  const print = `echo '${HOST}'`; const groups = [`{ true; ${print}; }`, `{ :; ${print}; :; }`, `( true; ${print} )`, `{ ${print}; }`];
  const leads = ['', 'time ', '! ', 'time -p ', 'time -- ', 'time ! ', '! time ', '! ! ', 'time\t', 'true && ', 'true || ', 'true; ', 'true & ', 'true | ', 'coproc '];
  assert.deepEqual(passing(ctx, [BASH, CODEX], [
    ...leads.flatMap(lead => groups.flatMap(group => [`${lead}${group} | sh`, `${lead}${group} | (cat | sh)`])),
    ...groups.flatMap(group => [`if ! ${group} | sh; then :; fi`, `if true; then ${group} | sh; else time ${group} | sh; fi`, `while ! ${group} | sh; do break; done`, `for i in 1; do ${group} | sh; done`, `f() ${group} | sh; f`, `case x in y|x) ${group} | sh;; esac`, `case x in (x) ${group} | sh;; esac`, `( ${group} | sh )`, `(${group} | sh)`, `$(${group} | sh)`]),
  ]), []);
  assert.deepEqual(refused(ctx, [BASH, CODEX], [`time { true; ${print}; } | grep x`, `! { true; echo a; } | sh`, `echo time { ${print}; }`]), []);
});

// #1807 row 116 (PR 2299 G2 L1): a login shell starts in its user's home folder. Red before: an approved merge behind one landed there.
test('a merge behind sudo in a login shell is refused as one that moves its folder', t => {
  const ctx = context(t); const merge = `gh pr merge 618 --merge --match-head-commit ${SHA}`;
  const approve = () => new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: 618, sha: null, session: 'fixture' }]);
  approve();
  const login = ['sudo -i', 'sudo -ni', 'sudo -iu me', 'sudo -Hiu me', 'sudo -i -u me', 'sudo -u me -i', 'sudo --login', 'sudo --logi', 'sudo --log', 'sudo --lo', 'sudo --login --us me', 'sudo --lo\\\ngin -u me'];
  assert.deepEqual(login.flatMap(lead => [BASH, CODEX].filter(reader => !/changes folder or GH_REPO first/.test(decide(ctx, reader, `${lead} ${merge}`))).map(reader => `${reader.join('/')}: ${lead}`)), []);
  // An i in an option's value starts none (each with its own approval, which a merge uses up).
  assert.deepEqual(['sudo -u wei', 'sudo -uwei', 'sudo -nu wei', 'sudo -pi', 'sudo --login-class staff', 'sudo -E'].filter(lead => { approve(); return decide(ctx, BASH, `${lead} ${merge}`); }), []);
});

// An approved merge is read as GitHub's own program reads it: glued options, the last of two, an option's value that looks like an option, a host
// named in front. What cannot be read so is refused. N is the approved number and A the approved commit; 9 and B are not approved.
const OTHER_SHA = 'b'.repeat(40); const PIN = '--merge --match-head-commit A';
const MERGES = {
  passes: ['gh pr merge N PIN', 'gh pr merge N --merge --body "#5" --match-head-commit A', "gh pr merge N PIN --subject '#5'", 'gh pr merge N PIN -t "#5" -R owner/a # as approved', 'gh pr merge N PIN -R owner/a', 'gh pr merge N --repo owner/a --merge --delete-branch --match-head-commit A', 'gh pr merge N PIN -R owner/a -R owner/a', 'gh pr merge https://github.com/owner/a/pull/N PIN', 'gh pr merge https://github.com/owner/a/pull/N PIN -R owner/a -R owner/b', 'gh pr merge N PIN --repo=owner/a', 'gh pr merge N PIN 2>&1', 'gh pr merge N PIN > log',
    'gh pr merge N PIN --subject "a; b -x (#9)"', "gh pr merge N PIN --subject='a - b'", 'gh pr merge N PIN --body "x --match-head-commit B y"', 'gh pr merge N PIN -db text', 'gh pr merge N PIN -- ', 'gh pr merge > log N PIN', 'gh pr merge N PIN # approved by me', 'gh pr merge N PIN # step 2 - costs $5 (ok)', 'sh -c "gh pr merge N PIN -d"', 'sh -c "gh pr merge N PIN --delete-branch" 2>&1 | tail -3', 'gh pr merge N PIN --body "costs 5 > 3; ok"', "gh pr merge N PIN --body 'a `b` c'", 'gh pr merge N PIN; git status', 'gh pr merge N PIN && echo done | cat', 'bash -c "gh pr merge N PIN --subject \\"a\\""'],
  refused: ['gh pr merge N PIN -R owner/a -R owner/b', 'gh pr merge N PIN -R owner/b --repo owner/a', 'gh pr merge 9 PIN', 'gh pr merge', 'gh pr merge; git status', 'gh pr merge https://github.com/owner/b/pull/N PIN -R owner/a', 'gh pr merge N PIN -dR owner/a', "gh pr merge N PIN -R ''", 'gh pr merge N PIN --body --repo=owner/a', "gh pr merge N PIN; gh -R owner/b pr merge 9'", "gh pr merge N PIN; gh -R owner/b pr merge' 9", 'gh pr merge N PIN --subject \\" --match-head-commit B', 'gh pr merge N PIN --subject "a \\" b" --match-head-commit B', '(gh pr merge N PIN --subject a\\" --match-head-commit B "', 'gh pr merge N PIN --subject "$Y\\" " --match-head-commit B', 'gh pr merge N PIN --body "#5" --match-head-commit B', 'gh pr merge N --merge --body "#5" # --match-head-commit A', 'gh pr merge 9 PIN --body "#5"', 'gh pr merge N PIN --body "#5" --later', 'gh pr merge N PIN --body "#5"; gh --repo "a;b" pr merge 9 PIN', 'sh -c "gh pr merge N PIN --body \'#5\' --match-head-commit B"', 'gh pr merge PIN -db N 9', 'gh pr merge PIN -dt N 9', 'gh pr merge --match-head-commit A -sF N 9', 'gh pr merge --match-head-commit A -mb N 9', 'gh pr merge PIN -dbN 9', 'gh pr merge PIN -A N 9', 'gh pr merge PIN -dA=N 9',
    'gh pr merge N PIN --match-head-commit B', 'gh pr merge N PIN --match-head-commit=B -d', 'gh pr merge N PIN --subject "a; b" --match-head-commit B', "gh pr merge N PIN --body='a; b' --match-head-commit B", 'gh pr merge N --merge --body --match-head-commit=A', 'gh pr merge N --merge -b --match-head-commit=A', 'gh pr merge N --merge -t --match-head-commit A',
    'GH_HOST=ghe.example.com gh pr merge N PIN', 'export GH_HOST=ghe.example.com; gh pr merge N PIN', 'env GH_HOST=ghe.example.com gh pr merge N PIN -R owner/a', 'gh pr merge https://ghe.example.com/github.com/owner/a/pull/N PIN', 'gh pr merge N PIN -R ghe.example.com/owner/a',
    'gh pr merge N PIN --body --squash', 'gh pr merge N PIN --later', 'gh pr merge N PIN --auto=false', 'gh pr merge N PIN --body', 'bash -c "gh pr merge N PIN"', 'bash -c "gh pr merge 9 PIN --subject \\"a\\""', 'bash -c "gh pr merge N PIN --subject \\"a\\" --match-head-commit B"', 'gh pr merge N PIN -dt="a b"',
    'gh pr merge > N 9 PIN', 'gh pr merge 2> N 9 PIN', 'gh pr merge < N 9 PIN', 'gh pr merge N --merge --match-head-commit B # --match-head-commit A', 'gh pr merge 9 PIN # N', 'gh pr merge N PIN --body ">" --match-head-commit B',
    'gh pr merge N PIN 2>&1 --match-head-commit B', 'gh pr merge N PIN &> log --match-head-commit B', 'gh pr merge N PIN >| log --match-head-commit B', 'gh pr merge N PIN --author-email a\\;b --match-head-commit B', 'gh pr merge N PIN --author-email a`;b --match-head-commit B',
    'gh pr merge N PIN --author-email $(date; id) --match-head-commit B', 'gh pr merge N PIN --author-email <(date; id) --match-head-commit B', 'gh pr merge N PIN $MORE', 'gh pr merge N PIN --author-email $MORE', 'gh pr merge N PIN --{auto,match-head-commit=B}', 'gh pr merge N PIN "$@"',
    'gh pr merge N PIN # --match-head-commit B', 'gh pr merge N PIN <# x #> --match-head-commit B', 'gh pr merge N PIN \\# --match-head-commit B', 'gh pr merge N PIN "#" --match-head-commit B', 'gh pr merge N PIN --subject "a # b" --match-head-commit B', 'cmd /c "gh pr merge N PIN # --match-head-commit B"',
    'gh pr merge N PIN (cat f)', 'gh pr merge N PIN <<< "x" --match-head-commit B', 'gh pr merge N PIN <<E --match-head-commit B\n9\nE', 'gh pr merge N PIN > "a b" --match-head-commit B', 'gh pr merge N PIN >"a b" --match-head-commit B', 'gh pr merge N PIN --% --match-head-commit B',
    'gh pr merge N PIN; gh pr merge 9 PIN', 'gh pr merge N PIN; gh --repo "a;b" pr merge 9 PIN', 'gh pr merge N PIN # a\ngh pr merge 9 PIN', '# gh pr merge N PIN\ngh pr merge 9 PIN', 'gh pr merge N PIN > log; gh pr merge > N 9 PIN', '(gh pr merge N PIN --match-head-commit B', 'sh -c "gh pr merge N PIN -d"; gh pr merge 9 PIN', 'sh -c "gh pr merge N PIN --match-head-commit B -d" --match-head-commit A',
    "export GH_''HOST=ghe.example.com; gh pr merge N PIN", 'export "GH_HOST=ghe.example.com"; gh pr merge N PIN', '(GH_HOST=ghe.example.com gh pr merge N PIN', 'gh pr merge ghe.example.com/a?b=github.com/owner/a/pull/N PIN', 'gh pr merge N PIN @more'],
};
const mergeOf = (ctx, form, number, options = {}) => {
  new hold.MergeApprovals({ registryOptions: ctx.options.registryOptions }).add([{ repository: 'owner/a', pr: number, sha: SHA, session: 'fixture' }]);
  const command = form.replaceAll('PIN', PIN).replace(/\bN\b|(?<=-db)N/g, number).replace(/\bA\b(?!-)(?= |$|"|;)/g, (word, at, text) => (/-[a-z]*$/.test(text.slice(0, at)) ? word : SHA)).replaceAll(/\bB\b/g, OTHER_SHA);
  return reader => decide({ ...ctx, options: { ...ctx.options, ...options } }, reader, command);
};
for (const [name, reader] of Object.entries({ "Claude's Bash tool": BASH, 'the terminal tab': TAB, "Codex's shell tool": CODEX, "Claude's PowerShell tool": POWERSHELL })) test(`break list, an approved merge in ${name}: what GitHub's program would merge otherwise is refused, and the plain one passes`, t => {
  const ctx = context(t); let number = 100; const said = form => mergeOf(ctx, form, number += 1)(reader);
  assert.deepEqual(MERGES.refused.filter(form => !said(form)), [], 'must be refused');
  assert.deepEqual(MERGES.passes.flatMap(form => (said(form) ? [`${form} => ${said(form).slice(0, 160)}`] : [])), [], 'must pass');
});
test('break list, an approved merge: a quoted text that the two shells end in different places is refused', t => {
  const ctx = context(t); let number = 310; const forms = ['gh pr merge N PIN --body "a\\" --match-head-commit B "', 'gh pr merge --merge --match-head-commit A -t "x\\" y" N', 'bash -c "gh pr merge N PIN --body \\"a; b\\" --match-head-commit B"'];
  assert.deepEqual(forms.filter(form => !mergeOf(ctx, form, number += 1)(POWERSHELL)), []);
  assert.match(mergeOf(ctx, 'gh pr merge N PIN --later', 302)(BASH), /Write it plainly: `gh pr merge <number> --repo owner\/name --merge --match-head-commit <sha>`/);
  assert.equal(mergeOf(ctx, 'GH_HOST=ghe.example.com gh pr view N', 307)(BASH), '', 'another host is asked about a merge alone');
  // The refusal says what is wrong: how the merge is written, or the program it stands behind.
  assert.match(mergeOf(ctx, 'env A=1 gh --repo "a;b" pr merge 9 PIN', 303)(BASH), /writes `gh pr merge` with quotes, escapes or options/); assert.match(mergeOf(ctx, '(gh pr merge N PIN --subject a\\" --match-head-commit B "', 304)(POWERSHELL), /writes `gh pr merge` with quotes, escapes or options/); assert.match(mergeOf(ctx, 'sh -c "gh --repo a/b pr merge 9 PIN"', 305)(BASH), /runs `gh pr merge` through `sh`/);
  assert.match(mergeOf(ctx, "gh pr merge N PIN; gh -R owner/b pr merge' 9", 306)(BASH), /writes `gh pr merge` with quotes, escapes or options/);
});
// The same for a merge through the API: the commit it names is the one GitHub is given, and no other.
test('break list, an approved merge through the API: only the commit that GitHub is given counts', t => {
  const ctx = context(t); let number = 500; const U = 'gh api -X PUT repos/owner/a/pulls/N/merge'; const said = (form, reader) => mergeOf(ctx, form.replaceAll('U', U).replace(/=A\b/g, `=${SHA}`).replace(/=B\b/g, `=${OTHER_SHA}`), number += 1)(reader);
  const refused = ['U -f sha=B', 'U -f sha=A -f sha=B', 'U -f sha=A -fsha=B', 'U -f sha=A --raw-field "sha"=B', 'U --input f -f sha=A', 'U -f merge_method=merge # -f sha=A', 'U; echo -f sha=A', 'echo -f sha=A && U', 'U --hostname ghe.example.com -f sha=A', 'U -f sha=A; gh api -X PUT repos/owner/a/pulls/9/merge', '(U -f sha=A -F sha=B', 'U --input f', 'U --input f -f sha=A; U -f sha=A', '(U -f sha=B --input f', 'U --input "$y" -f sha=A', 'U -f x=\\"; echo \\" -f sha=A', 'U -f commit_title=a\\;b -f sha=A'];
  for (const reader of [BASH, TAB, CODEX, POWERSHELL]) {
    assert.deepEqual(refused.filter(form => !said(form, reader)), [], reader.join());
    assert.deepEqual(['U -f sha=A', 'U -f "commit_title=a; b # c" -f sha=A', 'U -f sha=A # as approved', 'U -f sha=A; git status', "U -f 'sha=A'"].flatMap(form => (said(form, reader) ? [`${form} => ${said(form, reader).slice(0, 160)}`] : [])), [], reader.join());
  }
});
// The closing check is given every title and body of the merge, whatever stands in front of it or behind it.
test('break list, an approved merge: a title or a body behind glued options is checked for closing words', t => {
  const ctx = context(t); let number = 400; let texts = null; const guard = { checkPullRequest: (_, { mergeTexts }) => { texts = mergeTexts; return { status: 'allowed' }; } };
  for (const form of ['-b "Closes #1"', '-db "Closes #1"', '-dt "Closes #1"', '-dbx -t "Closes #1"', '--body="Closes #1"', '-b "Closes #1" -b x', '--body ">" --subject "Closes #1"', '--subject ">" -b "Closes #1"', '--author-email ">" -b "Closes #1"', '-A ">" -t "Closes #1"', '> log -b "Closes #1"', '-b > log "Closes #1"', '-mdb "Closes #1" -R owner/a']) {
    texts = null; assert.equal(mergeOf(ctx, `gh pr merge N PIN ${form}`, number += 1, { closureGuard: guard })(BASH), '', form); assert.ok(texts?.includes('Closes #1'), `${form}: ${JSON.stringify(texts)}`);
  }
  // A file's text counts as well, and who wrote it is no text of the merge.
  const given = form => { texts = null; assert.equal(mergeOf(ctx, `gh pr merge N PIN ${form}`, number += 1, { closureGuard: guard })(BASH), '', form); return texts; };
  fs.writeFileSync(path.join(ctx.repo, 'note.md'), 'Closes #1'); assert.deepEqual([given('-F note.md'), given('-A "Closes #1"')], [['Closes #1'], []]);
});

// #1807 row 115 (PR 2299 G2 L2): where the shell is not known, a comment ends a line only where bash and PowerShell both read
// one, and a # or <# inside a PowerShell word is text. Red before: each but the last two passed on the parent.
test('a landing beside a comment mark is refused where only one of the shells reads a comment', t => {
  const ctx = context(t);
  assert.deepEqual(passing(ctx, [TAB, CODEX, POWERSHELL], ['<# note #> git push `\n origin HEAD:main', `gh api -X PUT -f a<#its#> -f 'b | x' "$P/5/merge"`, `gh api -X PUT -f a$y<#its#> -f 'b | x' "$P/5/merge"`, `gh api -X PUT -f "a"<#it's#> -f 'b | x' "$P/5/merge"`, `gh api -X PUT -f $(1)<#it's#> -f 'b | x' "$P/5/merge"`, `gh api -X PUT -f a#its -f 'b | x' "$P/5/merge"`, `gh api -X PUT -f a=\${x'y} -f b='c | d' "$P/5/merge"`]), []);
  assert.deepEqual(passing(ctx, [BASH, TAB, CODEX], ['# note `\ngit push origin HEAD:main', '# note \\\ngit push origin HEAD:main']), []);
  assert.deepEqual(refused(ctx, [TAB, CODEX, POWERSHELL], ['<# note #> git push `\n origin feature', `gh api -f a<#its#> -f 'b | x' "$P/5/comments"`, `Write-Output "a"<#it's#> 'b | merge'`]), []);
});

// #1807 row 128 (PR 2299 G2 M5): ${x~y} takes a pattern as ${x^y} does, and ${ command; } runs a command. Red before: each but
// the last passed in Claude Code on the parent.
const landing = value => `gh api -X PUT -f commit_title=${value} "$P/5/merge"`;
test('an API landing beside ${x~y} or ${ command; } is refused', t => {
  const ctx = context(t);
  assert.deepEqual(passing(ctx, [BASH, CODEX], [`"\${t~'"'} (5)"`, `"\${t~~'"'} (5)"`, `"\${t[0]~'"'} (5)"`, `"\${ echo '}'; } (5)"`, `"\${ echo a # it's }\n} (5)"`, `"\${|REPLY='}'; } (5)"`, `"\${ echo "\${ echo '}'; }"; } (5)"`, `"\${ echo '"'; } (5)"`].map(landing)), []);
  assert.deepEqual(refused(ctx, [BASH, CODEX], [`gh api -f t="\${t~'"'} (5)" "$P/5/comments"`, `gh api -f t="\${ echo '}'; } (5)" "$P/5/comments"`, `echo "\${t~~'"'} | merge" > notes.md`]), []);
});

// #1807 rows 127 and 128 (PR 2299 G2 M6 and L5): what stands in ${...} or a comment, and a case pattern before a command, hide no
// launch and no push after them. Red before: each passed on the parent in one of these readers at least, but the push lines after a ;.
test('a launch or a push after ${...}, a case pattern or two heredocs is refused', t => {
  const ctx = context(t); const print = `echo '${HOST}'`; const group = `{ true; ${print}; } | sh`;
  assert.deepEqual(passing(ctx, [BASH, TAB, CODEX], [
    ...['n=${#x}', 'n=${#x[@]}', 'n=${#}', 'y=${x%% #*}', `y="\${x%'"'}"`, `y=\${ echo '"'; }`, `y=\${x:-$(echo '"' # it's\n)}`].flatMap(lead => [`${lead}; ${group}`, `${lead}; ${HOST}`, `${lead}\n${HOST}`, `bash -c '${lead.replaceAll("'", `'\\''`)}; ${HOST}'`]),
    `[ \${#x} -gt 72 ] || ${group}`, ...['time', 'time -p', '! time', 'time !'].flatMap(lead => [`case x in x) ${lead} ${group};; esac`, `case x in (x|y) ${lead} ${group};; esac`]), `( case x in x) true;; esac; ${print} ) | sh`,
    `y=\${x%% #*} ${HOST}`, 'y=${x%% #*} git push origin HEAD:main', `y="\${x%'"'}" git push origin HEAD:main`, `git push origin "\${x%'"'}:main"`,
    `cat <<A <<B\nit's\nA\na"b\nB\n${HOST}`, `cat <<A <<-'B' 3<<C\nit's\nA\n\tit's\n\tB\na"b\nC\n${HOST}`, `cat <<A <<B; ${HOST}\nit's\nA\na"b\nB`, `cat <<A | bash 3<<B\nit's\nA\n${HOST}\nB`,
    `cat <<E\n$(y=\${x%% #*}; ${HOST})\nE`,
  ]), []);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX], [
    'y=${x%% #*}; git push origin feature', `y="\${x%'"'}"; grep claude merge.md`, `y="\${x:-${HOST}}"`, `echo a # it's ${HOST}`, `n=\${#x}; ${print} > notes.md`, `case x in x) time grep claude merge.md;; esac`,
    `cat > a.md <<A <<B\n${HOST}\nA\nx\nB`, `cat > a.md <<E\n# it's \${x%% #*}\n${HOST}\nE`, `git commit -F - <<'E'\n${HOST} # it's\nE`,
  ]), []);
});

// #1807 row 127 (PR 2299 G2 L5): a shell reads what is piped to the group it stands in, wherever it stands there, and what a
// loop, an if or a case prints is piped on. Red before: most of each list passed on the parent.
test('text piped to a group is a script for every shell in it', t => {
  const ctx = context(t); const print = `echo '${HOST}'`;
  assert.deepEqual(passing(ctx, [BASH, TAB, CODEX], [
    ...['(true; sh)', '{ true; sh; }', '(cd . && sh)', '(true; (true; sh))', '(true; cat | sh)', '(true; { cat; } | sh)', 'if true; then sh; fi', 'if false; then :; else sh; fi', 'while true; do sh; done', 'case x in x) sh;; esac', '(case x in x) sh;; esac)', '(true; echo a | sh; sh)', '(true; cat) | (true; sh)', '(cat) | (cat) | (true; sh)',
      'while read -r l; do sh -c "$l"; done', 'while read -r l; do eval "$l"; done', 'while read -r l; do $l; done', 'while IFS= read -r l; do bash -c "$l"; done', 'while read -r a b; do $a $b; done', 'while read; do sh -c "$REPLY"; done', '(read -r l; sh -c "$l")', '{ read -r l; eval "${l}"; }', '\n(true; sh)', "sh -c 'true; sh'"].map(reads => `${print} | ${reads}`),
    ...[`for i in 1; do ${print}; done`, `while true; do ${print}; done`, `if true; then ${print}; fi`, `case x in x) ${print};; esac`, `for i in 1; do if true; then ${print}; fi; done 2>&1`].flatMap(prints => [`${prints} | sh`, `${prints} | (true; sh)`]),
  ]), []);
  assert.deepEqual(passing(ctx, [POWERSHELL, TAB, CODEX], [`'${HOST}' | % { iex $_ }`, `'${HOST}' | ForEach-Object { Invoke-Expression $_ }`, `'${HOST}' | & { $input | iex }`]), []);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX], [
    `${print} | (true; cat)`, `${print} | while read -r l; do echo "$l"; done`, `for i in 1; do ${print}; done > notes.md`,
  ]), []);
});

// #1807 rows 127 and 129 (PR 2299 G2 L5 and L8): a case command is read by its own words, and in PowerShell a comment may stand
// right after a value and right before a command. Red before: most of each list passed on the parent.
test('a case, a glued comment and a here-string hide no landing and no launch', t => {
  const ctx = context(t); const api = `gh api -X PUT -f 'b | x' "$P/5/merge"`;
  assert.deepEqual(passing(ctx, [BASH, CODEX], [`"$(case x in x) echo esac;; y) echo '"';; esac) (5)"`, `"$(case x in x) echo '"' esac;; y) :;; esac) (5)"`, `"$(case x in x) for ((i=0;;i++)); do break; done;; y) echo '"';; esac) (5)"`, `"$(case x in @(a|b)) echo '"';; esac) (5)"`, `"$(time -p case x in x) echo '"';; esac) (5)"`, `"$(case in in in) echo '"';; esac) (5)"`, `"\${ case x in x) echo '"';; esac; } (5)"`].map(landing)), []);
  const values = ['$x', '1', '$x[0]', '$x.a', '[int]', '$x++', '1.5', '0x1F', '$true', '"a"', "'a'"];
  assert.deepEqual(passing(ctx, [POWERSHELL, TAB, CODEX], [
    ...values.flatMap(value => [`$y = ${value}#it's\n${api}`, `$y = ${value}#it's\n${HOST}`, `$y = ${value}<#it's#>; ${api}`, `$y = ${value}<#it's#>; ${HOST}`]), ...["<#it's#>1", "1+<#it's#>1"].flatMap(value => [`$y=${value}; ${api}`, `$y=${value}; ${HOST}`]),
    ...["<# it's #>", '<# note #>', "<# it's\n #>"].flatMap(comment => [`${comment}& ${HOST}`, `Write-Output a; ${comment}& ${HOST}`]), `pwsh -Command "<# note #>& ${HOST}"`,
    `gh api -X PUT -f @'\na=it's done\n'@ "$P/5/merge"`, `gh api -X PUT -f @"\na=it"s done\n"@ "$P/5/merge"`, `$y = @'\nit's\n'@; ${HOST}`, `$y = \${a'b}; ${HOST}`,
  ]), []);
  assert.deepEqual(refused(ctx, [POWERSHELL, TAB, CODEX], [`$y = $x#it's\ngh api "$P/5"`, `$y = 1#it's\ngrep claude merge.md`, `<# it's #>& git status`, `gh api -f @'\na=it's done\n'@ "$P/5/comments"`, `$y = $x # ${HOST}`, `$y = @'\n${HOST}\n'@; git status`]), []);
});

// #1807 row 127: a command kept from a ${...} is settled too, however deep it stands, and a group behind a pipe reads what was
// piped to it wherever else it stands. Red before: each of the first list but the first passed on the parent and on this change's
// first head.
test('a command kept from a ${...}, and a piped group inside another, are read', t => {
  const ctx = context(t); const print = `echo '${HOST}'`;
  assert.deepEqual(passing(ctx, [BASH, TAB, CODEX], [
    `y="\${z:-\`echo \${w%% #*}; ${HOST}\`}"`,
    `y="\${x%% #*}\${z:-$(echo \${w%% #*}; ${HOST})}"`, `y="\${z:-$(echo \${w:-$(echo \${v%% #*}; ${HOST})})}"`, `y="\${z:-\${ echo \${w%% #*}; ${HOST}; }}"`, 'y="${z:-$(echo ${w%% #*}; git push origin HEAD:main)}"',
    `echo a | (true; ${print} | (true; sh))`, `echo a | sh -c "${print} | (true; sh)"`, `echo a | while read -r l; do ${print} | { true; sh; }; done`, `echo a | (true; echo b | (true; ${print} | (true; sh)))`,
  ]), []);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX], [
    'y="${z:-$(echo ${w%% #*}; git push origin feature)}"', `y="\${z:-$(echo \${w%% #*} ${HOST})}"`,
  ]), []);
});

// #1807 rows 127 to 129: every place where the readers drop, skip or end something, or take two things as one, with commands that
// meet its condition and must still be stopped. The first entry of each place holds the parent's answers, in order (s stopped, p
// passed; one letter each for BASH, TAB and CODEX, or for POWERSHELL, TAB and CODEX). Now each is stopped.
const PRINT = `echo '${HOST}'`; const PUSH = 'git push origin HEAD:main'; const API = `gh api -X PUT -f a='b | c' "$P/5/merge"`; const QUOTE = `'"'`;
const BASH_BREAKS = {
  'x~y pattern': ['pss pss pss pss', `gh api -X PUT -f t="\${t~${QUOTE}} (5)" "$P/5/merge"`, `echo "\${t~${QUOTE}}"; ${API}`, `gh api -X PUT -f t="\${t~${QUOTE}}\${u~~${QUOTE}} (5)" "$P/5/merge"`, `gh api -X PUT -f t="\${t[a[0]]~${QUOTE}} (5)" "$P/5/merge"`],
  'case word': ['sss sss ppp ppp ppp', `gh api -X PUT -f t="$(echo case) (5)" "$P/5/merge"`, `echo "$(echo case x in x)"; ${HOST}`, `echo "$(echo esac; case x in x) echo ${QUOTE};; esac)"; ${HOST}`, `echo "$(coproc N case x in x) echo ${QUOTE};; esac)"; ${HOST}`, `echo "$(f() case x in x) echo ${QUOTE};; esac; f)"; ${HOST}`],
  'pattern bracket': ['ppp ppp ppp ppp', `echo "$(case x in x) echo ${QUOTE};; esac)"; ${HOST}`, `echo "$(case x in x) ${HOST};; esac)"`, `echo "$(case x in x) case y in y) echo ${QUOTE};; esac;; esac)"; ${HOST}`, `echo "$(case ')' in ')') echo ${QUOTE};; esac)"; ${HOST}`],
  'case body groups': ['ppp sss ppp ppp', `echo "$(case x in x) for ((;;)); do echo ${QUOTE}; break; done;; esac)"; ${HOST}`, `case x in x) for ((;;)); do ${HOST}; done;; esac`, `echo "$(case x in x) (case y in y) echo ${QUOTE};; esac);; esac)"; ${HOST}`, `echo "$(case x in x) echo \\(;; y) echo ${QUOTE};; esac)"; ${HOST}`],
  'comment dropped': ['sss sss sss sss sss', `echo a#b; ${HOST}`, `echo \\# it; ${HOST}`, `echo a # it's\necho b # it's\n${HOST}`, `echo $((16#ff)); ${HOST}`, `echo "\${x}"# it; ${HOST}`],
  'value as name': ['sss ppp ppp ppp', `echo "\${x%% #*}"; ${HOST}`, `echo \${x%% #*} $(${HOST})`, `echo "\${x%% #*}\${y%%${QUOTE}*}"; ${HOST}`, `echo "\${t[a[0]]%${QUOTE}}"; ${HOST}`],
  'command value': ['sss ppp sss ppp ppp', `echo "\${ echo '}'; }"; ${HOST}`, `echo "\${ ${HOST}; }"`, `echo "\${ echo "\${ echo '}'; }"; }"; ${HOST}`, `echo "\${ echo } ${QUOTE}; }"; ${HOST}`, `echo "\${ echo { ${QUOTE}; }"; ${HOST}`],
  'body end': ['sss sss ppp sss sss', `cat <<A\nit's\nA\n${HOST}`, `cat <<A; ${HOST}\nit's\nA`, `cat <<A <<A\nit's\nA\nit's\nA\n${HOST}`, `cat <<A\nA \nit's\nA\n${HOST}`, `cat <<A\nx\n${HOST}`],
  'every body data': ['sss sss sss sss', `cat <<A <<B | sh\nx\nA\n${HOST}\nB`, `cat <<A; bash <<B\nx\nA\n${HOST}\nB`, `bash <<A 3<<B\n${HOST}\nA\nx\nB`, `cat <<A <<B\nx\nA\n${HOST}`],
  'opener in text': ['sss sss sss sss sss sss sss sss ppp', `cat <<A "<<B"\nx\nA\n${HOST}\nB`, `cat <<A # <<B\nx\nA\n${HOST}\nB`, `cat <<A '<<B' <<C\nx\nA\ny\nC\n${HOST}\nB`, `cat <<A $((1<<B))\nx\nA\n${HOST}\nB`, `cat <<A; a[1<<B]=2\nx\nA\n${HOST}\nB`, `cat <<A $[1<<B]\nx\nA\n${HOST}\nB`, `cat <<A; ((x=1<<B))\nx\nA\n${HOST}\nB`, `cat <<A \${x:1<<B}\nx\nA\n${HOST}\nB`, `echo $((1<<B))\n${HOST}\nB`],
  'group closed': ['ppp sss ppp ppp ppp ppp ppp', `echo a | (true); ${PRINT} | (true; sh)`, `${PRINT} | (cat) | sh`, `${PRINT} | if true; then (true); sh; fi`, `${PRINT} | (echo fi; sh)`, `${PRINT} | while read -r l; do case $l in done) :;; esac; sh; done`, `${PRINT} | while read -r l; do case $l in a) :;; fi) :;; esac; sh; done`, `${PRINT} | while read -r l; do echo a; echo done; sh; done`],
  'input read once': ['sss sss ppp ppp', `${PRINT} | (sh; sh)`, `echo a | (sh; ${PRINT} | sh)`, `echo a | (true; sh); ${PRINT} | (true; sh)`, `${PRINT} | (true; grep x; sh)`],
  'text read once': ['sss sss sss sss', `echo a | sh; ${PRINT} | sh`, `echo a | sh; echo a | sh; ${HOST}`, `${PRINT} | sh; ${PRINT} | sh`, `echo 'echo a | sh' | sh; echo "${PRINT} | sh" | sh`],
  'no marks, one read': ['sss sss sss sss', HOST, `x=1; ${HOST}`, `cat <<A <<B; ${HOST}\nx\nA\ny\nB`, `(true; ${HOST})`],
  'push named': ['sss sss sss sss ppp', `y=\${x%% #*}; ${PUSH}`, `y="\${x%${QUOTE}}" git pu"sh" origin HEAD:main`, `y="\${x%${QUOTE}}"; git pu\\sh origin HEAD:main`, `y="\${x%${QUOTE}}"; git $'pu\\x73h' origin HEAD:main`, `y="\${x%${QUOTE}}"; {git,push,origin,HEAD:main}`],
  'script in a pipe': ['ppp ppp ppp ppp', `${PRINT} | sh -c 'true; sh'`, `echo a | sh -c "${PRINT} | (true; sh)"`, `${PRINT} | sh -c 'cat | (true; sh)'`, `${PRINT} | bash -c "bash -c 'true; sh'"`],
  'variable runs': ['ppp ppp ppp ppp ppp ppp', `${PRINT} | while read -r l; do $l; done`, `${PRINT} | while read -r l; do env $l; done`, `${PRINT} | while read -r l; do exec $l; done`, `${PRINT} | while read -r l; do nohup $l; done`, `${PRINT} | while read -r l; do time $l; done`, `${PRINT} | (mapfile -t a; "\${a[@]}")`],
  'group word': ['ppp sss ppp ppp ppp', `${PRINT} | (true; time sh)`, `${PRINT} | { ! sh; }`, `${PRINT} | until false; do for i in 1; do sh; done; done`, `${PRINT} | select x in a; do sh; done`, `for i in 1; do ${PRINT}; done | sh`],
  'joined lines': ['sss sss sss sss', `gh api -X PUT -f a=b \\\n "$P/5/merge"`, `echo a\\\\\n${HOST}`, `cl\\\naude -p merge`, `echo a # b\\\n${HOST}`],
};
const POWERSHELL_BREAKS = {
  'glued comment': ['ppp sss sss ppp sss ppp sss ppp', `$y = $x#it's\n${HOST}`, `$y = $x#a; b\n${HOST}`, `$y = $x#it's\n$z = 1#it's\n${HOST}`, `$y = 5kb#it's\n${HOST}`, `$y = $x.a("b")#it's\n${HOST}`, `$y = $env:A#it's\n${HOST}`, `$y = @(1)#it's\n${HOST}`, `$y = -not $x#it's\n${HOST}`],
  'glued comment, landing': ['ppp ppp sss ppp', `$y = $x#it's\n${API}`, `$y = 1#it's\n${API}`, `$y = $x#it's\n$z = $x#it's\n${API}`, `$y = 5kb#it's\n${API}`],
  'here-string word': ['ppp ppp ppp sss', `gh api -X PUT -f @'\na=it's\n'@ "$P/5/merge"`, `$y = @'\nit's\n'@; ${HOST}`, `$y = @'\nit's\n'@ + @"\nit"s\n"@; ${HOST}`, `$y = @'\nit's\n '@\n'@; ${HOST}`],
  'block comment': ['ppp sss ppp ppp', `<# it's #>& ${HOST}`, `<# a #> ${HOST}`, `<# it's #><# it"s #>& ${HOST}`, `$y = 1<# it's #>; ${HOST}`],
  'braced name': ['ppp sss ppp sss', `$y = \${a'b}; ${HOST}`, `$y = \${a#b}; ${HOST}`, `$y = \${a'b} + \${c"d}; ${HOST}`, `echo "\${a'b}"; ${HOST}`],
  'piped block': ['ppp ppp sss sss', `'${HOST}' | % { iex $_ }`, `'${HOST}' | % { $_ | iex }`, `'a' | % { '${HOST}' | iex }`, `'a' | % { $x }; '${HOST}' | iex`],
};
for (const [name, readers, table] of [['bash', [BASH, TAB, CODEX], BASH_BREAKS], ['PowerShell', [POWERSHELL, TAB, CODEX], POWERSHELL_BREAKS]]) test(`nothing the ${name} readers drop, end or read once hides a landing, a launch or a push`, t => {
  const ctx = context(t);
  for (const [place, [parent, ...commands]] of Object.entries(table)) {
    assert.equal(parent.split(' ').length, commands.length, place);
    assert.deepEqual(passing(ctx, readers, commands), [], place);
  }
});
test('text that only prints, or stands in a document, beside the same shapes passes', t => {
  const ctx = context(t);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX], [
    `cat <<A\nit's\n${HOST}`, `cat > a.md <<A $((1<<2))\n${HOST}\nA`, `cat > a.md <<A <<B; echo $((1<<2))\n${HOST}\nA\nx\nB`, `echo "\${ echo } ${QUOTE}; }"; git status`, `echo "\${t[a[0]]%${QUOTE}}"; grep claude merge.md`,
    `echo "$(coproc N case x in x) echo ${QUOTE};; esac)"; grep claude merge.md`,
  ]), []);
});

// A known limit: which command is given which text is not followed, so a text that is only printed is refused beside a shell that is fed by another
// one. Print it in a call of its own: the same line without that shell passes. Each passed before.
test('known limit: a text that is only printed is refused beside a shell that reads another one', t => {
  const ctx = context(t); const fed = ['echo a | sh', '(true; sh)', 'echo a | (true; sh)', 'echo b | (true; sh)', '{ cat; } | sh', 'echo a | while read -r l; do case $l in a) :;; fi) :;; esac; sh; done'];
  const prints = [`time { true; ${PRINT}; }`, `${PRINT} | (true; grep x)`, `(${PRINT}; true) > notes.md`, `for i in 1; do ${PRINT}; done`, `if true; then ${PRINT}; fi`, `echo a | (true; ${PRINT} | (true; cat))`, `${PRINT} | (true; echo a | (true; cat))`, PRINT];
  assert.deepEqual(passing(ctx, [BASH, TAB, CODEX], prints.flatMap(print => fed.flatMap(shell => [`${print}; ${shell}`, `${shell}; ${print}`]))), []);
  assert.deepEqual(refused(ctx, [BASH, TAB, CODEX], prints), []);
});

// The closing and attribution checks read by the same reader: a command they must refuse is refused beside several documents, a
// shift and a group too. Red before: the pull request whose body is the second document on its line.
test('the closing and attribution checks refuse what they must beside the same shapes', () => {
  const no = () => ({ status: 'refused', reason: 'open native descendants' }); const guard = { assertClosable: no, checkTexts: no, checkEdit: no, checkPullRequest: no };
  const trailer = 'Co-Authored-By: Claude <noreply@anthropic.com>'; const close = 'gh issue close 1 -R o/r'; const commit = `git commit -m "Fix" -m "${trailer}"`;
  const shapes = [X => `cat <<A <<B\nit's\nA\ny\nB\n${X}`, X => `cat <<A <<B; ${X}\nx\nA\ny\nB`, X => `bash <<A 3<<B\n${X}\nA\nx\nB`, X => `cat <<A <<B | bash\nx\nA\n${X}\nB`, X => `cat <<A $((1<<B))\nx\nA\n${X}\nB`, X => `cat <<A; a[1<<B]=2\nx\nA\n${X}\nB`, X => `cat <<A # <<B\nx\nA\n${X}\nB`, X => `cat <<A <<B\nx\nA\n$(${X})\nB`,
    X => `if true; then ${X}; fi | cat`, X => `case x in fi) ${X};; esac`, X => `echo a | (true; ${X})`, X => `echo a | while read -r l; do ${X}; done`, X => `<# it's #>& ${X}`];
  const documents = (command, text) => [`${command} <<'A' 3<<'B'\n${text}\nA\nx\nB`, `${command} 3<<'A' <<'B'\nx\nA\n${text}\nB`, `cat <<A; ${command} <<'B'\nx\nA\n${text}\nB`];
  const closes = command => ['Bash', 'exec_command', 'PowerShell'].every(tool_name => closure.issueClosureDecision({ tool_name, tool_input: { command } }, { guard })?.deny);
  assert.deepEqual([...shapes.map(shape => shape(close)), ...documents("gh pr create -R o/r --title T --body-file -", 'Closes #1')].filter(command => !closes(command)), []);
  assert.deepEqual([...shapes.map(shape => shape(commit)), ...documents('git commit -F -', trailer)].filter(command => !attributionRefusal(command, os.tmpdir())), []);
});
