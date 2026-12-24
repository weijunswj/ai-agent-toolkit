'use strict';

// What the hook pack's break lists judge by (repo/tests/toolkit-hook-pack-answers.test.cjs and
// repo/tests/toolkit-hook-pack-time-words.test.cjs): made ends of a hook process, read by the pack's own functions.

const pack = require('../../scripts/toolkit-hook-pack.cjs');
const { revertReport } = require('../../scripts/toolkit-hook-pack-report.cjs');

const hookEnd = (status, stdout = '') => ({ status, stdout, stderr: '' });
const says = (stdout, { status = 0, stderr = '' } = {}) => ({ status, stdout, stderr });
const deniesFor = why => says(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
// What the runner sees of a call whose hooks a, b, ... end these ways; `closed` hooks refuse the call when they fail.
const seen = (ends, { host = 'claude', closed = [], event = 'PreToolUse' } = {}) => pack.readCall(host, event, ends.map((result, index) => {
  const name = `toolkit-${'abc'[index]}-hook`;
  return { hook: { command: `node "x/${name}.cjs"`, ...(closed.includes(name) ? { onFailure: 'block' } : {}) }, result };
}));
const wants = (expect, more = {}) => ({ id: 'X1', family: 'push', hosts: ['claude', 'codex'], status: 'pass', expect, ...more });
const passes = (row, observed, host = 'claude') => () => (pack.meets(row, host, observed) ? 'passes' : 'fails');
const said = report => () => { let text = ''; const code = report({ write(chunk) { text += chunk; } }); return { code, text }; };
const proof = (observed, row = wants({ decision: 'allow' }), host = 'claude') => () => (said(out => revertReport([{ row, host, observed, met: pack.meets(row, host, observed), unheard: pack.unheard(row, host, observed) }], 'abc1234', 1, out))().code ? 'not proved' : 'proved');

module.exports = Object.freeze({ deniesFor, hookEnd, passes, proof, said, says, seen, wants });
