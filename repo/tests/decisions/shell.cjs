'use strict';

// Shell commands, for toolkit-compare-main.cjs: the case tables of the tests that own them, and the two checks that read a
// command. X in a case is the command to stop. The texts are only ever read, never run.

module.exports = {
  name: 'shell commands',
  cases: { 'repo/tests/toolkit-shell-spellings.test.cjs': ['PLACES'], 'repo/tests/toolkit-shell-oddtext.test.cjs': ['PLACES', 'IN_BRACES', 'EVERYDAY'] },
  // What asks the checks, put beside main's scripts so that main is asked the same questions.
  asks: ['repo/tests/toolkit-shell-checks-support.cjs', 'repo/tests/toolkit-governed-fixture-support.cjs', 'repo/tests/support'],
  readers: [
    {
      name: 'closing check', texts: 40000, settings: ['Bash', 'terminal tab', 'Codex', 'PowerShell'],
      open() { const { CLOSE, closes } = require('../toolkit-shell-checks-support.cjs'); return text => closes(text.replaceAll('X', CLOSE)); },
    },
    {
      // Four times slower a text, and it reads with the same shared parts, so it is asked fewer, in Claude's Bash tool.
      name: 'merge hold', texts: 10000, settings: ['Bash'],
      open() { const { LAUNCH, READERS, context, held } = require('../toolkit-shell-checks-support.cjs'); const ctx = context({ after() {} }); return text => held(ctx, text.replaceAll('X', LAUNCH), READERS.slice(0, 1)); },
    },
  ],
  // Lost answers a change means to lose: { texts: [the shortened texts as printed], why }. Take an entry out once main has the change.
  meant: [],
};
