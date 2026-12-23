'use strict';

// How long the merge hold, the closing check and the screens take to read long odd text: in step with its length. A read
// that goes back over its text can outlast its hook. What the hold decides on such text is tested in
// toolkit-merge-hold-unread-landing.test.cjs; how a shell splits text, shells inside one another, the closing check and
// the screens are in toolkit-merge-hold-read-time-shells.test.cjs. Every case uses a temporary user-state folder and a
// temporary git repository, and nothing here runs a command.

const assert = require('node:assert/strict');
const test = require('node:test');

const { BASH, context, decide, growth } = require('./support/merge-hold-read-time-fixture.cjs');

test('the hold reads long odd text in step with its length', t => {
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
});

test('the hold reads long odd text beside a hidden word, and many methods, in step with its length', t => {
  const ctx = context(t);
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
});
