'use strict';

// How Codex reads what a hook printed, for the hook test pack (repo/scripts/toolkit-hook-pack-ends.cjs, which holds
// what every host reads the same way): the text it takes as the answer, and the answers it refuses though it knows
// each of their fields. It then marks the hook failed and runs the call.

// Blanks around an answer are dropped, a byte-order mark is not: Codex cannot read an answer behind one.
const trimmed = stdout => stdout.replace(/^[^\S\uFEFF]+|[^\S\uFEFF]+$/g, '');

const refuses = ({ hookSpecificOutput: own, ...output }, event) => output.decision === 'approve' || (event === 'Stop' && own !== undefined)
  || (['PreToolUse', 'PostToolUse'].includes(event) && output.reason !== undefined && output.decision === undefined && own?.permissionDecision === undefined)
  || (event === 'PreToolUse' && (output.continue === false || output.stopReason !== undefined || output.suppressOutput === true
    || own?.permissionDecision === 'ask' || (own?.permissionDecision === 'allow') !== (own?.updatedInput !== undefined)
    || (own?.permissionDecision === undefined && own?.permissionDecisionReason !== undefined)));

// Codex acts on an answer that carries the name of another of its events, so the pack knows it by a fault of its own.
const EVENTS = ['PreToolUse', 'PermissionRequest', 'PostToolUse', 'PreCompact', 'PostCompact', 'SessionStart', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop'];
const actsOnName = name => EVENTS.includes(name);

module.exports = Object.freeze({ actsOnName, refuses, trimmed });
