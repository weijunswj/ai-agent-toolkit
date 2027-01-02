'use strict';

// A merge that is approved, and a closing that is allowed, are both for the repository the chat is in. Behind a move to another one each is
// stopped, in every shell tool, whatever way the move is written; behind a line that moves nothing both run. The lists are cases of
// toolkit-compare-main.cjs too (repo/tests/decisions/shell.cjs), so a move that a changed reader no longer sees is a lost stop there.
// The text is only ever read, never run.
const assert = require('node:assert/strict');
const test = require('node:test');
const support = require('./toolkit-shell-checks-support.cjs');
const { GUARDS, OWN_CLOSE, OWN_MERGE, OWN_WORDS, approving, closes, held, sending, sent } = support;

// Each kind of move, X being what stands behind it.
const MOVES = {
  'a plain move': ['cd ../b; X', 'cd ../b && X', 'cd ../b\nX', 'true && cd ../b; X', 'cd ../b || true; X', 'cd "../b"; X', 'cd ../b 2>f; X', 'D=../b; cd "$D"; X'],
  'another word for it': ['pushd ../b; X', 'chdir ../b; X', 'Set-Location ../b; X', 'sl ../b; X', 'Push-Location ../b; X', 'Set-Location -LiteralPath ../b; X'],
  'a word in front of it': ['builtin cd ../b; X', 'command cd ../b; X', 'A=b cd ../b; X', '! cd ../b; X', 'time cd ../b; X'],
  'in a group, a condition or a loop': ['(cd ../b; X)', '{ cd ../b; X; }', 'if cd ../b; then X; fi', 'while cd ../b; do X; break; done', 'for d in ../b; do cd $d; X; done', 'case a in a) cd ../b;; esac; X'],
  'in a function or a text that is run': ['go() { cd ../b; }; go; X', 'go() { cd "$1"; }; go ../b; X', "eval 'cd ../b'; X", "trap 'cd ../b' DEBUG; X"],
  'under a name of its own': ['alias go=cd\ngo ../b\nX', "alias go='cd ../b'\ngo\nX", 'if true; then alias go=pushd; fi\ngo ../b\nX', 'Set-Alias go cd; go ../b; X'],
  'an option of the program in front': ['env -C ../b X', 'env --chdir=../b X', 'env --chdir ../b X', 'sudo -D ../b X', 'sudo --chdir ../b X', 'timeout 5 env -C ../b X'],
  'the repository named beside it': ['export GH_REPO=o/r; X', 'GH_REPO=o/r X', 'export A=b GH_REPO=o/r; X', "$env:GH_REPO = 'o/r'; X"],
  'cut by a line that goes on': ['c\\\nd ../b && X', 'pu\\\nshd ../b; X', 'export GH_RE\\\nPO=o/r; X'],
};
// Lines that move nothing, near the ones above.
const STAYS = ['X', 'ls ../b; X', 'git -C ../b status; X', 'mkdir -p ../b && X', 'A=b X', 'export A=b; X', 'true && X', 'if true; then X; fi', 'timeout 5 X', 'env A=b X', 'D=../b; ls "$D"; X', 'echo cdrom; X', 'X; ls ../b'];

// Both checks together, as an app asks them: a call runs only where neither stops it.
const either = (...answers) => [...answers[0]].map((one, at) => (answers.some(said => said[at] === 'r') ? 'r' : 'p')).join('');
const shut = (ctx, act) => text => either(closes(text.replaceAll('X', act), GUARDS[1]), held(ctx, text.replaceAll('X', act)));
const asks = ctx => [text => held(ctx, text.replaceAll('X', OWN_MERGE)), shut(ctx, OWN_CLOSE), shut(ctx, OWN_WORDS)];

for (const [kind, moves] of Object.entries(MOVES)) test(`an approved merge and an allowed closing are stopped behind a move: ${kind}`, t => {
  for (const ask of asks(approving(t, 'merge 5'))) assert.deepEqual(moves.map(move => [move, ask(move)]), moves.map(move => [move, 'rrrr']));
});
test('behind a line that moves nothing each of them runs', t => {
  for (const ask of asks(approving(t, 'merge 5'))) assert.deepEqual(STAYS.map(line => [line, ask(line)]), STAYS.map(line => [line, 'pppp']));
});
// A loss in one of these stops shows in the comparison only where no other check stops the same line, and where the line runs without its reason.
test('what the commit and push check stops is stopped by it alone, and the same without its reason runs', t => {
  const ctx = approving(t, 'merge 5'), plain = sending(t, false), secret = sending(t, true);
  const all = command => [sent(plain, command), sent(secret, command), either(closes(command), held(ctx, command))];
  const rows = [['FORCED', ['rrrr', 'rrrr', 'pppp']], ['TO_STORE', ['rrrr', 'rrrr', 'pppp']], ['SIGNED', ['rrrr', 'rrrr', 'pppp']], ['SIGNED_PR', ['rrrr', 'rrrr', 'pppp']], ['SENT', ['pppp', 'rrrr', 'pppp']], ['SENT_PR', ['pppp', 'rrrr', 'pppp']]];
  assert.deepEqual(rows.map(([name]) => [name, all(support[name])]), rows);
  for (const command of ['git commit -m words', support.FORCED.replace(' --force', ''), support.TO_STORE.replace('evidence-store', 'another')]) assert.equal(sent(plain, command), 'pppp', command);
});
test('an approval counts for its own pull request, repository and commit alone', t => {
  const rows = [['merge 5', 'pppp'], [`merge 5 at ${'a'.repeat(40)}`, 'pppp'], [`merge 5 at ${'b'.repeat(40)}`, 'rrrr'], ['merge 6', 'rrrr'], ['merge owner/b#5', 'rrrr'], ['', 'rrrr']];
  assert.deepEqual(rows.map(([line]) => [line, held(approving(t, line), OWN_MERGE)]), rows);
});
