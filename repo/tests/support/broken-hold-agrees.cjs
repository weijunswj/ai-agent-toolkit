'use strict';

// Loaded first by a test file whose tables ask the merge hold. Each shell call that the hold refuses there is asked again of the
// app's own hook while the hold breaks off, and while its file is gone (toolkit-merge-stand-in.cjs then answers); once the file's
// tests are through, none may have run. Failure it guards: with the hold broken a merge or a push ran that the working hold stops,
// in forms that stand in these tables, while only the hook pack's rows were asked of the broken one (#2366).

const assert = require('node:assert/strict');
const test = require('node:test');

const file = require.resolve('../../scripts/toolkit-merge-hold.cjs');
const whole = require(file);
const claude = require('../../scripts/toolkit-governance-hook.cjs');
const codex = require('../../scripts/toolkit-codex-helper-hook.cjs');
const { REFUSALS } = require('../../scripts/toolkit-folder-screen.cjs');

const boom = () => { throw new Error('the merge hold broke off'); };
const BROKEN = { 'broke off': { ...whole, decide: boom }, gone: { decide: boom, mayMerge: boom } };
const CLAUDE_SHELLS = new Set(['Bash', 'PowerShell', 'Monitor', 'mcp__terminal__run_in_terminal']);
// Long lines time the hold; they hold nothing that a short one does not.
const LONGEST = 3000;
// Refused though it lands nothing: asking the hold how a merge stands.
const NO_LANDING = /tanding merge check \(read-only/;
// The folder rule reads the test's own home while the hold works, and this computer's while it is broken: its own tests ask it both ways.
const FOLDER = Object.values(REFUSALS).map(text => `Toolkit: ${text}`);

const seen = new Set();
const ran = [];
function decide(input, options = {}) {
  const answer = whole.decide(input, options);
  const line = JSON.stringify(input?.tool_input ?? '');
  const onCodex = options.host === 'codex'; const tool = input?.tool_name;
  const key = `${onCodex} ${tool} ${input?.cwd} ${line}`;
  if (!answer?.deny || NO_LANDING.test(answer.deny) || FOLDER.includes(answer.deny) || line.length > LONGEST || seen.has(key) || !(onCodex ? codex.SHELL_TOOL_NAMES : CLAUDE_SHELLS).has(tool)) return answer;
  seen.add(key);
  const wrapped = require.cache[file].exports;
  for (const [how, mergeHold] of Object.entries(BROKEN)) {
    require.cache[file].exports = mergeHold;
    try { if (!(onCodex ? codex.mergeDecision(input, {}) : claude.mergeDecision(input, { mergeHold, environment: {} }))?.deny) ran.push(`${how} | ${onCodex ? 'codex' : 'claude'} ${tool} | ${line}`); }
    finally { require.cache[file].exports = wrapped; }
  }
  return answer;
}
require.cache[file].exports = { ...whole, decide };

test.after(() => {
  assert.deepEqual(ran, [], 'refused by the working merge hold, and run while it is broken');
});
