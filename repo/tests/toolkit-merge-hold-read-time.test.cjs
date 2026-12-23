'use strict';

// How long the merge hold, the closing check and the screens take to read long odd text: in step with its length. A read
// that goes back over its text can outlast its hook. What the hold decides on such text is tested in
// toolkit-merge-hold-unread-landing.test.cjs. Every case uses a temporary user-state folder and a temporary git repository,
// and nothing here runs a command.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const codex = require('../scripts/toolkit-codex-helper-hook.cjs');
const closure = require('../scripts/toolkit-issue-closure.cjs');
const landing = require('../scripts/toolkit-landing-reader.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const closureGuard = { checkPullRequest: () => ({ status: 'allowed' }) };

const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';

// A clone-shaped repository on a feature branch, origin on github.com, and a temporary home.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-merge-hold-read-time-'));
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
  return { repo, options: { closureGuard, registryOptions: { registryPath, testOnly: true, home: path.join(root, 'home') } } };
}

const BASH = [['claude', 'Bash'], ['claude', 'mcp__terminal__run_in_terminal'], ['codex', 'Bash']];
const decide = (ctx, [host, tool], command) => hold.decide({ cwd: ctx.repo, tool_name: tool, tool_input: { command } }, { ...ctx.options, environment: {}, host })?.deny || '';

// Every read below starts at a text long enough for a read that goes back over its text to show (#1807 row 76).
const growth = (read, build, options) => hostile.timing(read, build, { startSize: 8192, ...options });

test('the hold, the closing check and the screens read long odd text in step with its length', t => {
  const ctx = context(t);
  for (const piece of ['$(', '`', '${x', '$a ', 'gh pr ', 'gh $a ', '$a $b pr ', 'gh api pulls/', 'mutation{', '(', 'a.$b/', "'x', ",
    '*', 'gh alias set ', 'gh api ', '--repo=gh ', '>gh ', '$a --repo=x ', 'x pr merge 5 ',
    // Red before: a run of digits, and an option or a redirection beside many gh words, took four times as
    // long for twice the text.
    '1', '-R gh ', '-R $a ', '> gh ', '< gh ', '--repo gh ', '> ', '>"', '<(', 'alias a=gh ', 'f() gh f ', 'alias.a=gh a ', 'xargs -I% ', 'gh api repos/$a/$b ', 'gh pr -x ',
    // What the later rules look for: a function's body, a renamed gh, a git alias and a fed name with {} in it.
    'f() { echo ', 'f() { echo "', 'f() { echo "$a0', 'f() { echo a; ', 'x api -X PUT ', 'x repo sync ', 'api ', 'Alias.m= git m ', 'xargs -I {}x ', 'x api -X PUT $U;', 'x gh;', 'x api -X PUT $U /a/repos/b;', '{branch}', 'gh api $O $O ', 'gh api $O a/b ', 'gh api $O -H a ', 'cmd /q/c ', '-X ', 'echo a | bash -o ', 'echo a | tee >(bash) | ', 'cmd //c "a b" c; ', 'cmd //c cmd /c "a b" ']) {
    const result = growth(text => decide(ctx, BASH[0], text), size => piece.repeat(Math.floor(size / piece.length)), { maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(piece)}: ${result.message}`);
  }
  // How a shell splits a text (comments, documents, spans and groups inside one another), in Codex, where it is read as bash's and as PowerShell's.
  for (const piece of ["# it's\n", '# \\\n', '<<A\n', '<<A ', "cat <<E\nit's\nE\n", 'cat <<E\n$(cat <<F\nF\n)\nE\n', '$(cat <<E\n', "`'`", '\\`', "`$(`", '(a)|', '((a)|', '{ a; }|', "@'\n", "@'\n'@\n", '<#', '<# #>', '"$(', "$'a", 'x\\\n']) {
    const result = growth(text => decide(ctx, BASH[2], text), size => piece.repeat(Math.floor(size / piece.length)), { maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(piece)}: ${result.message}`);
  }
  // Red before (#1807 row 129, PR 2299 G2 L6): a long run of one escape beside a line that goes on, and many heredocs in one
  // backtick span whose marker stands after it, each took four times as long and more for twice the text.
  for (const [lead, piece, end] of [['echo a\\\n', '\\', ' b'], ['echo a^\n', '^', ' b'], ['echo a`\n', '`', ' b'], ['x=`', 'cat <<A\n', '`\nA\n']]) {
    const result = growth(text => decide(ctx, BASH[2], text), size => lead + piece.repeat(Math.floor(size / piece.length)) + end, { maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(lead + piece)}: ${result.message}`);
  }
  // What a launch and a push are read by once more: values, comments, cases, documents and groups behind a pipe, each beside words
  // that ask for those reads.
  for (const [piece, end = ''] of [['y=${x%% #*}; '], ['case x in x) a;; esac; '], ['case x in x) '], ['echo a # it\'s\n'], ['$x#a\n'], ['<# a #>& b; '], ['cat <<A <<B; ', '\nA\nB\n'], ['<<A ', '\nA\n'.repeat(200)], ["@'\na\n'@ b; "], ['echo a | (sh; '], ['echo a | (cat) | '], ['echo a | if '], ['(echo a; ', ') | sh'.repeat(200)], ['sh; ', ') | sh']]) {
    const result = growth(text => decide(ctx, BASH[2], text), size => `echo merge; git push origin x; echo a | (${piece.repeat(Math.floor(size / piece.length))}${end}`, { maxSize: 1 << 16 });
    assert.ok(result.ok, `${JSON.stringify(piece)} beside a merge and a push: ${result.message}`);
  }
  // The same beside what makes the reader look for a hidden word: a write to a filled-in path, or a command
  // that is all holes. Red before: these took four times as long for twice the text, since each git or gh
  // read every option after it again (only long commands show it, so the sizes start large).
  for (const [lead, piece] of [['W=merge; gh api -X PUT repos/o/a/$W ', 'git -x;'], ['$G $P $V ', 'gh -x;']]) {
    const result = growth(text => decide(ctx, BASH[0], text), size => lead + piece.repeat(Math.floor(size / piece.length)), { startSize: 1 << 16, maxSize: 1 << 18 });
    assert.ok(result.ok, `${JSON.stringify(lead + piece)}: ${result.message}`);
  }
  // However many methods gh api is given, its path is read a few times at most (PR 2215 G2 L1). Red before: it was read
  // again for each new one, so twice the text took four times as long, after a variable and without one.
  const letters = number => [...number.toString(26)].map(digit => String.fromCharCode(97 + parseInt(digit, 26))).join('');
  for (const lead of ['gh api $O ', 'gh api ', 'gh api --unknown x ']) {
    const build = size => { let text = lead; for (let count = 0; text.length < size; count += 1) text += `-X${letters(count)} `; return text; };
    const result = growth(text => decide(ctx, BASH[0], text), build, { maxSize: 1 << 17 });
    assert.ok(result.ok, `${lead}with a new method each time: ${result.message}`);
  }
  // Shells inside one another, each with a quoted word and a later /c, ask for the same text again and again. Red before:
  // it was read each time, so four of them took about 15 times as long as one, and 128 KB took 10 to 20 seconds.
  const nested = (levels, size) => `${'cmd //c "a b" /c '.repeat(levels)}${'"a b" /c c '.repeat(Math.floor(size / 11))}`;
  const closes = text => closure.issueClosureDecision({ cwd: ctx.repo, tool_name: 'Bash', tool_input: { command: text } }, { bashMayBePowershell: true, guard: { assertClosable: () => ({ status: 'allowed' }), checkEdit: () => ({ status: 'allowed' }), checkTexts: () => ({ status: 'allowed' }) } });
  for (const [name, read] of [['Claude', text => decide(ctx, BASH[0], text)], ['Codex', text => decide(ctx, BASH[2], text)], ['the closing check', closes]]) {
    const longer = growth(read, size => nested(4, size), { maxSize: 1 << 17 });
    assert.ok(longer.ok, `${name}, four shells inside one another: ${longer.message}`);
    if (read === closes) continue; // One shell alone is next to no work there, so four against it say little.
    const deeper = growth(read, levels => nested(levels, 1 << 16), { startSize: 1, maxSize: 4 });
    assert.ok(deeper.ok, `${name}, four shells inside one another against one: ${deeper.message}`);
  }
  // A long run of one repeated option (#1807 row 95). Red before: the closing check copied the list for each one, so
  // 128 KB of `-H a` took 50 times as long as 32 KB.
  for (const piece of ['-H a ', '-F a=b ', '--raw-field a=b ']) {
    const result = growth(closes, size => `gh api x ${piece.repeat(Math.floor(size / piece.length))}`, { maxSize: 1 << 17 });
    assert.ok(result.ok, `the closing check, ${JSON.stringify(piece)} again and again: ${result.message}`);
  }
  // The screens read it too. Red before: a run of redirections after pr took twice as long for each one more.
  for (const screen of [landing.landingWords, command => codex.flagged({ tool_name: 'Bash', tool_input: { command } })]) for (const piece of ['<&>', '>|', 'pr ', 'pr >&1 ', '1']) {
    const result = growth(screen, size => `merge pr ${piece.repeat(Math.floor(size / piece.length))}`, { maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(piece)}: ${result.message}`);
  }
});
