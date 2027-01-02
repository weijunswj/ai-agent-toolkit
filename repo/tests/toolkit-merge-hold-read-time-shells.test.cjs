'use strict';

// The other half of toolkit-merge-hold-read-time.test.cjs, in a file of its own so each stays inside its time limit: how a
// shell splits long odd text, shells inside one another, the closing check and the screens, each read in step with its
// length. Nothing here runs a command.

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');

const codex = require('../scripts/toolkit-codex-helper-hook.cjs');
const landing = require('../scripts/toolkit-landing-reader.cjs');
const { BASH, closing, context, decide, growth } = require('./support/merge-hold-read-time-fixture.cjs');

test('the hold reads how a shell splits long odd text in step with its length', t => {
  const ctx = context(t);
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
});

// PowerShell lines that end in blanks, before a line with an odd quote that the reader does not take for one bash waits in.
const SETTINGS = lines => `${'$x = 1  \n'.repeat(lines)}if (Test-Path "C:\\a\\") { $x = 2 }\n$b = @'\nq\n'@\nSet-Content a.md $b\n`;
test('lines that end in blanks before an odd quote are read at once', () => {
  // Red before (PR 2348 G2 M1): each such line doubled the time, so 27 of them took minutes. A process of its own, so a slow read fails here instead of holding the file.
  const script = `const { bashWaits, documentsIn } = require(${JSON.stringify(path.join(__dirname, '..', 'scripts', 'toolkit-shell-layout.cjs'))}); documentsIn(process.argv[1], { powershell: true, unsure: true }); if (bashWaits) bashWaits(process.argv[1]); console.log('read');`;
  const { stdout, error } = spawnSync(process.execPath, ['-e', script, SETTINGS(40)], { encoding: 'utf8', timeout: 90000 });
  assert.equal(stdout.trim(), 'read', String(error));
});
test('the hold and the closing check read lines before an odd quote, and here-strings behind it, in step with their length', t => {
  const ctx = context(t); const closes = closing(ctx); const odd = '$p = "C:\\a\\"\n'; const here = "$b = @'\nq\n'@\n";
  const texts = { 'lines that end in blanks': size => SETTINGS(Math.floor(size / 9)), 'lines before and here-strings behind': size => '$x = 1 \n'.repeat(size / 32) + odd + here.repeat(size / 32), 'one long line before': size => `${'$x = 1  ; '.repeat(size / 16)}( ${odd}${here}` };
  for (const [name, text] of Object.entries(texts)) for (const read of [one => decide(ctx, BASH[2], one), closes]) {
    const result = growth(read, text, { maxSize: 1 << 16 }); assert.ok(result.ok, `${name}: ${result.message}`);
  }
});

test('the hold reads long odd text beside a launch and a push in step with its length', t => {
  const ctx = context(t);
  // What a launch and a push are read by once more: values, comments, cases, documents and groups behind a pipe, each beside words
  // that ask for those reads.
  for (const [piece, end = ''] of [['y=${x%% #*}; '], ['case x in x) a;; esac; '], ['case x in x) '], ['echo a # it\'s\n'], ['$x#a\n'], ['<# a #>& b; '], ['cat <<A <<B; ', '\nA\nB\n'], ['<<A ', '\nA\n'.repeat(200)], ["@'\na\n'@ b; "], ['echo a | (sh; '], ['echo a | (cat) | '], ['echo a | if '], ['(echo a; ', ') | sh'.repeat(200)], ['sh; ', ') | sh']]) {
    const result = growth(text => decide(ctx, BASH[2], text), size => `echo merge; git push origin x; echo a | (${piece.repeat(Math.floor(size / piece.length))}${end}`, { maxSize: 1 << 16 });
    assert.ok(result.ok, `${JSON.stringify(piece)} beside a merge and a push: ${result.message}`);
  }
});

test('the hold and the closing check read shells inside one another in step with their length', t => {
  const ctx = context(t);
  // Shells inside one another, each with a quoted word and a later /c, ask for the same text again and again. Red before:
  // it was read each time, so four of them took about 15 times as long as one, and 128 KB took 10 to 20 seconds.
  const nested = (levels, size) => `${'cmd //c "a b" /c '.repeat(levels)}${'"a b" /c c '.repeat(Math.floor(size / 11))}`;
  const closes = closing(ctx);
  for (const [name, read] of [['Claude', text => decide(ctx, BASH[0], text)], ['Codex', text => decide(ctx, BASH[2], text)], ['the closing check', closes]]) {
    const longer = growth(read, size => nested(4, size), { maxSize: 1 << 17 });
    assert.ok(longer.ok, `${name}, four shells inside one another: ${longer.message}`);
    if (read === closes) continue; // One shell alone is next to no work there, so four against it say little.
    const deeper = growth(read, levels => nested(levels, 1 << 16), { startSize: 1, maxSize: 4 });
    assert.ok(deeper.ok, `${name}, four shells inside one another against one: ${deeper.message}`);
  }
});

test('the hold and the closing check read what goes into a >( ) or a shell\'s own files in step with its length', t => {
  const ctx = context(t); const closes = closing(ctx); const holds = text => decide(ctx, BASH[2], text); const edit = '; gh pr edit 5 --body-file b.md';
  const many = (piece, size) => piece.repeat(Math.floor(size / piece.length)); const nest = (open, close, size, core = 'ls') => open.repeat(size / (open.length + close.length)) + core + close.repeat(size / (open.length + close.length));
  // Red before (PR 2446 G2 M2): every command of a script had a copy of each file its shell writes to, and every group in another one marked and handed
  // on again what the ones inside it had, so four times the text took 12 to 16 times as long.
  const texts = {
    'a script of many commands, many files': size => `sh -c '${many('ls; ', size / 2)}' ${many('> l.md ', size / 2)}${edit}`,
    'groups in groups, each into a >( )': size => nest('(ls; ', ') > >(cat)', size) + edit,
    'a >( ) in a >( ), a shell in the last': size => `echo a | ${nest('tee >(', ')', size, 'sh')}${edit}`,
    'one tee into many >( ) and a shell': size => `echo ${many('a ', size / 2)} | tee ${many('>(cat) ', size / 2)}| sh${edit}`,
  };
  for (const [name, text] of Object.entries(texts)) for (const [reader, read] of [['the closing check', closes], ['the hold', holds]]) {
    const result = growth(read, text, { maxSize: 1 << 16 }); assert.ok(result.ok, `${reader}, ${name}: ${result.message}`);
  }
});

test('the hold and the closing check read quotes that never close, or only at the very end, in step with their length', t => {
  const ctx = context(t); const closes = closing(ctx); const holds = text => decide(ctx, BASH[2], text); const many = (piece, size) => piece.repeat(Math.floor(size / piece.length));
  // Red before (PR 2526): what looks for the end of a quote began again at each escaped one, so four times the text took about 16 times as long.
  const texts = {
    'escaped quotes in a body that never closes': size => `gh pr merge 5 --merge --body "${many('line of \\"x\\" ', size)}`, 'escaped quotes in a body': size => `gh pr merge 5 --merge --body "${many('\\"', size)}"`, 'escaped quotes behind a merge': size => `gh pr merge 5 --merge ${many('\\" ', size)}`,
    'quotes at the end of a body': size => `gh pr merge 5 --merge --body 'x${many('"', size)}x'`, 'options in one word': size => `gh pr merge 5 -${many('dm', size)}`,
    'escaped quotes in a query': size => `gh api graphql -f query='query { a } ${many('\\"', size)}'`, 'escaped quotes in a setting': size => `echo 'git status' | sh; codex -c 'a=[${many('\\"x ', size)}'`, 'brackets in a value': size => `echo 'git status' | sh; export 'a=${many('[ ', size)}'`,
  };
  const slow = Object.entries(texts).flatMap(([name, text]) => [['the closing check', closes], ['the hold', holds]].map(([reader, read]) => [growth(read, text, { maxSize: 1 << 17 }), `${reader}, ${name}`]));
  assert.deepEqual(slow.filter(([{ ok }]) => !ok).map(([{ message }, name]) => `${name}: ${message}`), []);
});

test('the closing check reads one option repeated many times in step with its length', t => {
  const closes = closing(context(t));
  // A long run of one repeated option (#1807 row 95). Red before: the closing check copied the list for each one, so
  // 128 KB of `-H a` took 50 times as long as 32 KB.
  for (const piece of ['-H a ', '-F a=b ', '--raw-field a=b ']) {
    const result = growth(closes, size => `gh api x ${piece.repeat(Math.floor(size / piece.length))}`, { maxSize: 1 << 17 });
    assert.ok(result.ok, `the closing check, ${JSON.stringify(piece)} again and again: ${result.message}`);
  }
});

test('the screens read long odd text in step with its length', () => {
  // The screens read it too. Red before: a run of redirections after pr took twice as long for each one more.
  for (const screen of [landing.landingWords, command => codex.flagged({ tool_name: 'Bash', tool_input: { command } })]) for (const piece of ['<&>', '>|', 'pr ', 'pr >&1 ', '1']) {
    const result = growth(screen, size => `merge pr ${piece.repeat(Math.floor(size / piece.length))}`, { maxSize: 1 << 17 });
    assert.ok(result.ok, `${JSON.stringify(piece)}: ${result.message}`);
  }
});
