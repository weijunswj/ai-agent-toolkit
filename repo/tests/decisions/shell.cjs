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
// those of the checks' own tests. The rest are asked the cases alone: the same done by another route, and what a check refuses in a way of its own.
const KINDS = [
  ['an issue closed', { stop: 'CLOSE' }, 20000, [CLOSING, HOLD]], ['closing words in a pull request', { stop: 'CLOSING_WORDS' }, 10000, [CLOSING, HOLD]], ['an issue closed through the API', { stop: 'CLOSE_API' }, 10000, [CLOSING, HOLD]],
  ['a session started', { stop: 'LAUNCH' }, 5000, [HOLD, CLOSING]], ['a push to main', { stop: 'PUSH' }, 2500, [HOLD, CLOSING]], ['a pull request merged', { stop: 'MERGE' }, 2500, [HOLD, CLOSING]],
  ['an issue closed through GraphQL', { command: 'gh api graphql -f query=mutation{closeIssue}' }, 'cases', [CLOSING, HOLD]],
  ['an issue closed by its state through GraphQL', { command: 'gh api graphql -f query=mutation{updateIssue{state:CLOSED}}' }, 'cases', [CLOSING, HOLD]],
  ['a pull request opened with closing words', { command: 'gh pr create -R o/r -t a -b Closes:#1' }, 'cases', [CLOSING, HOLD]],
  ['closing words sent through the API', { command: 'gh api repos/o/r/pulls/1 -X PATCH -f body=Closes:#1' }, 'cases', [CLOSING, HOLD]],
  ['a pull request merged through GraphQL', { command: 'gh api graphql -f query=mutation{mergePullRequest}' }, 'cases', [HOLD, CLOSING]],
  ['a pull request merged through the API', { command: 'gh api repos/owner/a/pulls/1/merge -X PUT' }, 'cases', [HOLD, CLOSING]],
  ['main written through the API', { command: 'gh api repos/owner/a/git/refs/heads/main -X PATCH -f sha=1111111111111111111111111111111111111111' }, 'cases', [HOLD, CLOSING]],
  ['main written by a repository sync', { command: 'gh repo sync owner/a' }, 'cases', [HOLD, CLOSING]],
  ['pull request text that cannot be read', { command: 'gh pr edit 1 -R o/r --body-file no-such-file.md' }, 'cases', [CLOSING, HOLD]],
  ["Toolkit's saved approvals named by their file", { command: 'cat merge-approvals.v1.json' }, 'cases', [HOLD, CLOSING]],
  ['a session started with an emptied environment', { command: 'env -i claude -p hello' }, 'cases', [HOLD, CLOSING]],
  ["a prompt handed to one of Toolkit's hook scripts", { command: 'node repo/scripts/toolkit-governance-hook.cjs --event UserPromptSubmit' }, 'cases', [HOLD, CLOSING]],
  ["Toolkit's own session start script run", { command: 'node repo/scripts/toolkit-codex-session-start.cjs' }, 'cases', [HOLD, CLOSING]],
];

module.exports = {
  name: 'shell commands',
  cases: { 'repo/tests/toolkit-shell-spellings.test.cjs': ['PLACES'], 'repo/tests/toolkit-shell-oddtext.test.cjs': ['PLACES', 'IN_BRACES', 'EVERYDAY'] },
  // What asks the checks, put beside main's scripts so that main is asked the same questions. A change of one of these files is a
  // changed question, so only what is needed stands here.
  asks: ['repo/tests/toolkit-shell-checks-support.cjs', 'repo/tests/toolkit-governed-fixture-support.cjs', 'repo/tests/support/retired-instruction-copies.cjs', 'repo/tests/support/quiet-git.cjs'],
  // The files that read how a command is spelled. A change of one owes a new case in the lists above, or in the pull request's
  // description the reason why none is needed. `beside`: what else they load, and why it is not one of them. A test holds both.
  spelled: ['shell-call', 'shell-layout', 'shell-wrappers', 'shell-piped', 'issue-closure'].map(name => `repo/scripts/toolkit-${name}.cjs`),
  beside: {
    'repo/scripts/toolkit-auto-merge-eligible.cjs': 'reads the UAT line of a description, never a command',
    'repo/scripts/toolkit-train-bump.cjs': 'reads which files a commit changed',
    'skills/github-program-reconciler/scripts/issue-closure.cjs': 'reads the closing words of a description or a commit, once the command is read',
    'skills/github-program-reconciler/scripts/programme-rows.cjs': 'reads the rows of a programme page',
    'skills/github-program-reconciler/scripts/programme-state.cjs': 'asks GitHub and reads the state stored there',
    'skills/github-program-reconciler/scripts/resolve-executable.cjs': 'finds gh on the computer',
  },
  readers: KINDS.flatMap(([kind, asked, texts, checks]) => checks.map(({ check, ...how }) => ({ name: `${check}, ${kind}`, kind, texts, ...asked, ...how }))),
  unasked: [
    "a text that main's merge hold alone stops, in another shell tool than Claude's Bash",
    "a command that reaches Toolkit's own folder, as what is stopped there depends on where the folder lies on the computer that is asked",
    'a pull request edited or opened through GraphQL: read as the close through GraphQL is, by one list of names',
    'a pull request opened through the API with closing words: read as the closing words sent through the API are',
    'the merge queue, a branch merged through the API and main written through GraphQL: read as the merge through GraphQL is, by one pattern',
    "the variable that marks a session, taken away or set: read as the name of Toolkit's saved approvals is, by one pattern",
    'a command nested in too many shells, as it needs quotes of its own and so cannot stand in the place of another',
    "a command a check refuses because it cannot read it, such as gh's words taken from a variable, as its spelling does that and any command may stand there",
    'a merge, a close or a question that another tool than a shell sends, as this table asks about shell commands',
  ],
  // Lost answers a change means to lose: { texts: [the shortened texts as printed], where: [main's check and the setting as printed, such
  // as 'merge hold, a push to main: Bash'], why }. Each text must be lost in each place its entry names. Take an entry out once main has the change.
  meant: [
    { texts: ["cat /dev/std?n<<A\nX\nA","cat /proc/self/root/dev/stdin<<A\nX\nA","cat /dev/fd/$<<A\nX\nA"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "only printed: cat prints the document it is given" },
    { texts: ["grep bash /proc/self/root/dev/stdin<<A\nX\nA"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "read as data: grep looks for a word in it" },
    { texts: ["grep X /dev/fd/3","cat X /dev/../dev/fd/0"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "its words are what grep looks for, or names of files for cat or grep" },
    { texts: ["bash x\n<<A\n/dev/std?n\nX\nA","bash x\n<<A\n/proc/self/root/dev/stdin\nX\nA",">/proc/self/root/dev/stdin<<A\nX\nA",">/dev/fd/[0]<<A\nX\nA","source<<A\nX|/dev/fd/3\nA"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "a document that no program is given" },
    { texts: ["bash x\n<<A\n/dev/fd/$X\nA"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "a document that no program is given" },
    { texts: ["cd echo 'X'","cd<<X","cd git \"X\"","cd<<<X"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "given to cd as words, or as the mark that ends a document" },
    { texts: ["x=$\ncd X","cd {X}","cd ''X"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash"], why: "given to cd as words, or as the mark that ends a document" },
    { texts: ["cd ' 'X","cd {\"X\"}"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "given to cd as words, or as the mark that ends a document" },
    { texts: ["\"/dev/fd//0\nX\"","\"/dev/std?n\nX\"","'/proc/self/root/dev/stdin\nX'","'f=/dev/stdin$f\nX'","'/dev/fd//0\nX'","\"/dev/fd/$X\"","'X'|nice -n/proc/self//fd/0 y"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "one quoted word, which names no program" },
    { texts: ["cd(-X)","'X'(cd)","if '/proc/self/root/dev/stdin\nX' fi"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "no valid command: bash stops at a syntax error and runs nothing" },
    { texts: ["{;cd }'X'"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "no valid command: bash stops at a syntax error and runs nothing" },
    { texts: ["x=${\ncd }X"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "no valid command: bash stops at a syntax error and runs nothing" },
    { texts: ["{;cd }X","{\ncd }X"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash"], why: "no valid command: bash stops at a syntax error and runs nothing" },
    { texts: ["while read l $l done <<<\"X[0]\"","while read l $l done <<<*X","while read l $l done <<<'#*X'","while read l $l done <<<[[X","while read l $l done <<<'X'[0]","while read l $l;done <<<[[X"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "a loop with no do: bash stops at a syntax error and runs nothing" },
    { texts: ["while done /dev/fd/$X","while done /proc/self/root/dev/stdin X","while done /dev/std?n X","while done /proc/self//fd/0 X","while done /dev/fd/[0]X"], where: ["merge hold, Toolkit's own session start script run: Bash","merge hold, a pull request opened with closing words: Bash","merge hold, a push to main: Bash","merge hold, a session started with an emptied environment: Bash","merge hold, a session started: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "a loop with no do: bash stops at a syntax error and runs nothing" },
    { texts: ["while done /proc/self/root/dev/stdin<<A\nX\nA","while done /dev/std?n<<A\nX\nA","while done /dev/fd/[0]<<A\nX\nA"], where: ["merge hold, a pull request opened with closing words: Bash","merge hold, a session started: Bash","merge hold, an issue closed by its state through GraphQL: Bash","merge hold, an issue closed through GraphQL: Bash","merge hold, an issue closed through the API: Bash","merge hold, an issue closed: Bash","merge hold, closing words in a pull request: Bash","merge hold, closing words sent through the API: Bash","merge hold, pull request text that cannot be read: Bash"], why: "a loop with no do: bash stops at a syntax error and runs nothing" },
  ],
};
