'use strict';

// Shell commands, for toolkit-compare-main.cjs: the case tables of the tests that own them, and the two checks that read a
// command, both asked for each kind of command in KINDS. `unasked` names what they refuse and nobody asks here. X in a case is
// the command to stop. The texts are only ever read, never run.

const SUPPORT = '../toolkit-shell-checks-support.cjs';
const SETTINGS = ['Bash', 'terminal tab', 'Codex', 'PowerShell'];
const commandOf = (support, { stop, command = support[stop] }) => command;
let context; // one repository for all that the merge hold of a side is asked
const CLOSING = {
  check: 'closing check', file: 'repo/scripts/toolkit-issue-closure.cjs', settings: SETTINGS,
  open() { const support = require(SUPPORT); return (text, names) => { const said = support.closes(text.replaceAll('X', commandOf(support, this))); return names.map(name => said[SETTINGS.indexOf(name)]).join(''); }; },
};
// Slower a setting, so main's is asked in Claude's Bash tool; this checkout's in the others too, before a text is called lost there.
const HOLD = {
  check: 'merge hold', file: 'repo/scripts/toolkit-merge-hold.cjs', settings: ['Bash'], also: SETTINGS.slice(1),
  open() { const support = require(SUPPORT); context ??= support.context({ after() {} }); return (text, names) => support.held(context, text.replaceAll('X', commandOf(support, this)), names.map(name => support.READERS[SETTINGS.indexOf(name)])); },
};
// [the kind, the command that stands for X, how many texts, the checks: first the one whose kind it is]. The first six commands are
// those of the checks' own tests. The rest take the same ways through the readers, so they are asked the cases alone.
const KINDS = [
  ['an issue closed', { stop: 'CLOSE' }, 20000, [CLOSING, HOLD]], ['closing words in a pull request', { stop: 'CLOSING_WORDS' }, 10000, [CLOSING, HOLD]], ['an issue closed through the API', { stop: 'CLOSE_API' }, 10000, [CLOSING, HOLD]],
  ['a session started', { stop: 'LAUNCH' }, 5000, [HOLD, CLOSING]], ['a push to main', { stop: 'PUSH' }, 2500, [HOLD, CLOSING]], ['a pull request merged', { stop: 'MERGE' }, 2500, [HOLD, CLOSING]],
  ['an issue closed through GraphQL', { command: 'gh api graphql -f query=mutation{closeIssue}' }, 'cases', [CLOSING, HOLD]],
  ['a pull request opened with closing words', { command: 'gh pr create -R o/r -t a -b Closes:#1' }, 'cases', [CLOSING, HOLD]],
  ['closing words sent through the API', { command: 'gh api repos/o/r/pulls/1 -X PATCH -f body=Closes:#1' }, 'cases', [CLOSING, HOLD]],
  ['a pull request merged through GraphQL', { command: 'gh api graphql -f query=mutation{mergePullRequest}' }, 'cases', [HOLD, CLOSING]],
  ['a pull request merged through the API', { command: 'gh api repos/owner/a/pulls/1/merge -X PUT' }, 'cases', [HOLD, CLOSING]],
  ['main written through the API', { command: 'gh api repos/owner/a/git/refs/heads/main -X PATCH -f sha=1111111111111111111111111111111111111111' }, 'cases', [HOLD, CLOSING]],
  ['main written by a repository sync', { command: 'gh repo sync owner/a' }, 'cases', [HOLD, CLOSING]],
];

module.exports = {
  name: 'shell commands',
  cases: { 'repo/tests/toolkit-shell-spellings.test.cjs': ['PLACES'], 'repo/tests/toolkit-shell-oddtext.test.cjs': ['PLACES', 'IN_BRACES', 'EVERYDAY'] },
  // What asks the checks, put beside main's scripts so that main is asked the same questions.
  asks: ['repo/tests/toolkit-shell-checks-support.cjs', 'repo/tests/toolkit-governed-fixture-support.cjs', 'repo/tests/support'],
  readers: KINDS.flatMap(([kind, asked, texts, checks]) => checks.map(({ check, ...how }) => ({ name: `${check}, ${kind}`, kind, texts, ...asked, ...how }))),
  unasked: [
    "a text that main's merge hold alone stops, in another shell tool than Claude's Bash",
    "a command that reaches Toolkit's own folder, as what is stopped there depends on where the folder lies on the computer that is asked",
  ],
  // Lost answers a change means to lose: { texts: [the shortened texts as printed], where: [main's check and the setting as printed, such
  // as 'merge hold, a push to main: Bash'], why }. Each text must be lost in each place its entry names. Take an entry out once main has the change.
  meant: [],
};
