'use strict';

// Calls that reach a shell indirectly are read or held, by the merge hold and by the closing check alike. X stands for the act, FIRST for its first
// word and REST for the others. Each table holds forms that must be stopped, and beside them harmless ones that run. The text is only ever read,
// never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const { CLOSE, GUARDS, LAUNCH, READERS, closes, context, held } = require('./toolkit-shell-checks-support.cjs');

// Those of `forms` that one of the two checks does not answer with `letter`, in Claude's Bash tool, its terminal tab and Codex's shell tool.
const POSIX = READERS.slice(0, 3);
const put = (form, act) => form.replaceAll('X', act).replaceAll('FIRST', act.split(' ')[0]).replaceAll('REST', act.split(' ').slice(1).join(' '));
const wrong = (ctx, forms, letter) => forms.flatMap(form => {
  const said = `${held(ctx, put(form, LAUNCH), POSIX)} ${closes(put(form, CLOSE)).slice(0, 3)}`;
  return said === `${letter.repeat(3)} ${letter.repeat(3)}` ? [] : [`${said} | ${form}`];
});
const TABLES = {
  'a text beside a list of files': {
    stopped: ["echo 'X' | cat - <(ls) | sh", "echo 'X' <(ls) | sh", "echo 'X' | tee <(ls) >(sh)", "echo 'X' | tee <(ls) >(ls; sh)", "(echo 'X') <(ls) | sh", "echo 'X' < <(ls) | sh"],
    runs: ["echo 'X' | cat - <(ls) | cat", "echo 'X' <(ls) | cat", "echo 'X' | tee <(ls) >(cat)", "echo 'X' | diff - <(ls)"],
  },
  'an output opened for the rest of the line': {
    stopped: ["exec > >(sh); echo 'X'", "exec 3> >(sh); echo 'X' >&3"],
    runs: ["exec > >(tee log); echo 'X'", "exec 3> >(tee log); echo 'X' >&3"],
  },
  'a substitution behind a pipe': {
    stopped: ["echo 'X' | x=$(sh)", "echo 'X' | echo $(sh)", "echo 'X' | echo `sh`", "echo 'X' | echo \"$(sh)\"", "echo 'X' | (x=$(sh))", "echo 'X' | for i in $(sh); do ls; done", "echo 'X' | if x=$(sh); then ls; fi"],
    runs: ["echo 'X' | x=$(cat)", "echo 'X' | echo $(cat)", "echo 'X' | for i in $(cat); do ls; done"],
  },
  'a group as a condition': {
    stopped: ['! if { X; }; then ls; fi', 'time if { X; }; then ls; fi', '! while { X; }; do ls; done', "echo 'X' | { ! if { sh; }; then ls; fi; }", "echo 'X' | { time if { sh; }; then ls; fi; }"],
    runs: ["! if { ls; }; then echo 'X'; fi", "! if { echo 'X'; }; then ls; fi", "echo 'X' | { ! if { cat; }; then ls; fi; }", 'time if { ls; }; then ls; fi'],
  },
  'a program in a script of another': {
    stopped: ["echo 'X' | stdbuf -oL sh -c 'xargs watch 2> err'", "echo 'X' | setsid sh -c 'xargs watch 2> err'", "(echo 'X'; ls) | stdbuf -oL sh -c 'xargs watch > log'"],
    runs: ["echo 'X' | stdbuf -oL sh -c 'xargs ls 2> err'", "echo 'X' | setsid sh -c 'cat 2> err'"],
  },
  // A program that is not known to take its words as text is read, whatever its name.
  'a program Toolkit does not know': {
    stopped: ["tool 'X'", "env tool 'X'", "tool --run='X'", "git bisect run tool 'X'"],
    runs: ["echo 'X'", "env echo 'X'", "grep 'X' a.md", 'tool a b'],
  },
  // Each known program that hands on a text in some places of its own: those are read, and the others are text.
  'git': {
    stopped: ["git rebase main --exec 'X'", "git rebase -x 'X' main", "git submodule foreach 'X'", "git -c alias.x='!X' x", "git config alias.x '!X'", "git -c core.pager='X' log", "git grep -O'X' x"],
    runs: ["git grep 'X'", "git log --grep 'X'", "git log --grep='X'", "git log -S'X'", "git commit -m 'X'", "git commit -am 'X'", "git tag -a v1 -m 'X'"],
  },
  'gh': {
    stopped: ["gh alias set x '!X'", "gh alias set --shell x 'X'", "gh codespace ssh 'X'", "gh config set pager 'X'"],
    runs: ["gh pr comment 5 --body 'X'", "gh issue list --search 'X'"],
  },
  'a place in a list': {
    stopped: ["[ -v 'a[$(X)]' ]", "[[ -v 'a[$(X)]' ]]", "declare 'a[$(X)]=1'"],
    runs: ["[ \"$x\" = 'X' ]", "read -p 'X' x", "a='X'; echo b"],
  },
  // Stopped before this rule too, and lost for a while as it was written.
  'a value or a document mark in front': {
    stopped: ["echo 'X' | eval 'do $l'", "echo 'X' | eval ' $l'", "echo 'X' | env -S ';$l'", "echo 'X' | eval -- '<<Z\nZ'", 'bash -c sh <<< X', "iex <<< 'X'", "watch <<< 'X'"],
    runs: ["echo 'X' | grep ' $l'", "cat <<< 'X'"],
  },
  'a redirect with no space before it': {
    stopped: ['FIRST>x REST', 'FIRST>/dev/null REST', 'FIRST>>x REST', 'FIRST<x REST', "sh<<<'X'", "bash<<<'X'"],
    runs: ["echo 'X'>x", "echo 'X' 2>x", "cat<<<'X'", 'FIRST2>x REST'],
  },
  'a text a loop reads line by line': {
    stopped: ["while read -r l; do $l; done <<< 'f \\\nX'", ...['x0a', '012', '12', 'u000a', 'U0000000a', 'cJ'].map(end => `while read -r l; do $l; done <<< $'f [[\\${end}X'`)],
    runs: ["while read -r l; do echo \"$l\"; done <<< 'f \\\nX'", "while read -r l; do echo \"$l\"; done <<< $'f [[\\x0aX'", "while read -r l; do $l; done <<< $'f [[\\u000als'"],
  },
  'text alone': {
    stopped: [],
    runs: ["printf '%s' 'X'", "curl -d 'X' https://example.com", "cd 'X'", "for i in 'X'; do ls; done", "test 'X' = a"],
  },
};
for (const [name, { stopped, runs }] of Object.entries(TABLES)) test(`${name}: what runs the act is stopped, and what does not runs`, t => {
  const ctx = context(t);
  assert.deepEqual(wrong(ctx, stopped, 'r'), [], 'must be stopped'); assert.deepEqual(wrong(ctx, runs, 'p'), [], 'must run');
});

// Two starts of a session that are refused whatever they say: with an emptied environment, and Toolkit's own start script.
test('a session start of either kind is refused wherever a shell is given it, and runs as text', t => {
  const ctx = context(t); const asked = (forms, letter) => ['env -i claude -p x', 'node /x/toolkit-codex-session-start.cjs'].flatMap(act => forms.map(form => form.replaceAll('X', act)).filter(line => held(ctx, line, POSIX) !== letter.repeat(3)));
  assert.deepEqual(asked(['X', "echo 'X' | sh", "sh -c 'X'", "while read -r l; do $l; done <<< 'X'", "v='X'; $v", "sh -c \"sh -c 'X'\""], 'r'), [], 'must be stopped');
  assert.deepEqual(asked(["echo 'X'", "echo 'X' > a.md", "grep 'X' a.md", "git commit -m 'X'"], 'p'), [], 'must run');
});

// Codex may give its command as a list of words. Both checks ask all of its words, so a list gets the answer its line gets typed plainly.
test('a list of words is asked as its line is, by both checks', t => {
  const ctx = context(t); const call = command => ({ cwd: ctx.repo, tool_name: 'shell', tool_input: { command } }); const words = (list, act) => list.map(word => word.replace('X', act));
  const holds = command => (hold.decide(call(command), { ...ctx.options, host: 'codex' })?.deny ? 'r' : 'p'); const asks = (command, guard) => (closure.issueClosureDecision(call(command), { guard, bashMayBePowershell: true })?.deny ? 'r' : 'p');
  const said = list => `${holds(words(list, LAUNCH))}${asks(words(list, CLOSE), GUARDS[0])}`;
  const stopped = [['bash', '-o', 'pipefail', '-c', 'X'], ['bash', '-c', '$1', 'a', 'X'], ['sh', '-c', 'eval "$1"', 'a', 'X'], ['bash', '-c', '"$@"', 'a', 'sh', '-c', 'X'], ['tool', 'X'], ['env', 'tool', 'X']];
  assert.deepEqual(stopped.filter(list => said(list) !== 'rr'), []);
  assert.deepEqual([['echo', 'X'], ['git', 'commit', '-m', 'X'], ['bash', '-c', 'ls "$1"', 'a', 'b'], ['bash', '-o', 'pipefail', '-c', 'ls | wc -l']].filter(list => said(list) !== 'pp'), []);
  // A move in a later word, before an act that names no repository: the guard would let the act go.
  const acts = [`gh pr merge 5 --merge --match-head-commit ${'a'.repeat(40)}`, CLOSE.replace(' -R o/r', '')]; const last = (script, word) => ['bash', '-c', script, 'a', word];
  for (const word of ['cd ../b', 'cd>x ../b', 'pushd ../b']) assert.deepEqual([holds(last(`. ./f; ${acts[0]}`, word)), asks(last(`. ./f; ${acts[1]}`, word), GUARDS[1])], ['r', 'r'], word);
  assert.equal(asks(last(`ls; ${acts[1]}`, 'b'), GUARDS[1]), 'p');
});

// The refusal says which text was read and a way that works: the same text printed in a call of its own runs.
test('a text that is refused only for the shell beside it names a way that runs', t => {
  const ctx = context(t); const note = /It stands in a text this command holds.*save it to a file with your file tool, or give it a command of its own\.$/;
  const launch = hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: `echo '${LAUNCH}' > a.md; ls | sh` } }, { ...ctx.options, host: 'claude' })?.deny;
  const close = closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command: `echo '${CLOSE}' > a.md; ls | sh` } }, { guard: GUARDS[0] })?.deny;
  assert.match(launch || 'passed', note); assert.match(close || 'passed', note);
  assert.deepEqual(wrong(ctx, ["echo 'X' > a.md", 'ls | sh'], 'p'), []);
});

// More text than can be read in one go is refused as out of time by both checks, never passed, and a smaller one is judged as ever.
test('a call that holds too much text is refused as out of time, and a smaller one is not', t => {
  const ctx = context(t); const many = count => `a='${'b '.repeat(50000)}'\n${Array.from({ length: count }, (_, at) => `tool "$a; gh issue close ${at + 1} -R o/r"`).join('\n')}`;
  const says = command => [hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny, closure.issueClosureDecision({ tool_name: 'Bash', tool_input: { command } }, { guard: GUARDS[1] })?.deny];
  assert.deepEqual(says(many(3000)).map(said => /ran out of time for this command, so it was refused/.test(said || '')), [true, true], 'merge hold, closing check');
  assert.deepEqual(says(many(3)), [undefined, undefined]);
});

// A merge names one repository in a way that can be read for sure.
test('a merge that names its repository twice or unclearly is refused with how to name it', t => {
  const ctx = context(t); const said = command => hold.decide({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command } }, { ...ctx.options, host: 'claude' })?.deny || 'passed';
  const unclear = /names its repository twice, or in a way Toolkit cannot read for sure/;
  for (const command of ['gh pr merge 5 --merge -R owner/a -R owner/b', 'gh pr -R owner/a merge 5 --merge -R owner/b', 'gh pr merge 5 --repo owner/a --repo ""', 'gh pr merge 5 --body --repo=owner/a', 'gh pr merge 5 -sR owner/b']) assert.match(said(command), unclear, command);
  for (const command of ['gh pr merge 5 --merge -R owner/a', 'gh pr merge 5 --merge -R owner/a -R owner/a', 'gh pr merge 5 --repo owner/a --body "x --repo owner/b y"']) assert.doesNotMatch(said(command), unclear, command);
});
