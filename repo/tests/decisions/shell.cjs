'use strict';

// Shell commands, for toolkit-compare-main.cjs: the case tables of the tests that own them, and the two checks that read a
// command, each asked for every kind of command it refuses. X in a case is the command to stop. The texts are only ever read,
// never run.

const SUPPORT = '../toolkit-shell-checks-support.cjs';
const closing = (kind, stop, texts) => ({
  name: `closing check, ${kind}`, texts, settings: ['Bash', 'terminal tab', 'Codex', 'PowerShell'],
  open() { const support = require(SUPPORT); return text => support.closes(text.replaceAll('X', support[stop])); },
});
// Many times slower a text, and it reads with the same shared parts, so it is asked fewer, in Claude's Bash tool.
const hold = (kind, stop, texts) => ({
  name: `merge hold, ${kind}`, texts, settings: ['Bash'],
  open() { const support = require(SUPPORT); const ctx = support.context({ after() {} }); return text => support.held(ctx, text.replaceAll('X', support[stop]), support.READERS.slice(0, 1)); },
});

module.exports = {
  name: 'shell commands',
  cases: { 'repo/tests/toolkit-shell-spellings.test.cjs': ['PLACES'], 'repo/tests/toolkit-shell-oddtext.test.cjs': ['PLACES', 'IN_BRACES', 'EVERYDAY'] },
  // What asks the checks, put beside main's scripts so that main is asked the same questions.
  asks: ['repo/tests/toolkit-shell-checks-support.cjs', 'repo/tests/toolkit-governed-fixture-support.cjs', 'repo/tests/support'],
  readers: [
    closing('an issue closed', 'CLOSE', 20000), closing('closing words in a pull request', 'CLOSING_WORDS', 10000), closing('an issue closed through the API', 'CLOSE_API', 10000),
    hold('a session started', 'LAUNCH', 5000), hold('a push to main', 'PUSH', 2500), hold('a pull request merged', 'MERGE', 2500),
  ],
  // Lost answers a change means to lose: { texts: [the shortened texts as printed], where: [the check and setting as printed, such as
  // 'merge hold, a push to main: Bash'], why }. Each text must be lost in each place its entry names. Take an entry out once main has the change.
  meant: [],
};
