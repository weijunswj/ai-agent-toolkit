'use strict';

// How Claude Code reads what a hook printed, for the hook test pack (repo/scripts/toolkit-hook-pack-ends.cjs, which
// judges what each host's own file reads).

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const isFlag = value => typeof value === 'boolean';
const among = (...known) => value => known.includes(value);
const holdsOnly = (value, fields) => Object.entries(value).every(([key, held]) => Object.hasOwn(fields, key) && fields[key](held));

// The fields of an answer, each with the values it takes. Past any other field or value it drops the field or the whole
// answer, and may run the call.
const FIELDS = { continue: isFlag, stopReason: isText, suppressOutput: isFlag, systemMessage: isText, decision: among('block', 'approve'), reason: isText, hookSpecificOutput: isObject };
const EVENT_FIELDS = {
  PreToolUse: { permissionDecision: among('allow', 'deny', 'ask'), permissionDecisionReason: isText, updatedInput: isObject, additionalContext: isText },
  PermissionDenied: { retry: isFlag },
};
// An answer that carries the name of another event is refused whole.
const knows = (answer, event) => holdsOnly(answer, FIELDS) && (answer.hookSpecificOutput === undefined
  || (answer.hookSpecificOutput.hookEventName === event && holdsOnly(answer.hookSpecificOutput, { hookEventName: isText, ...(EVENT_FIELDS[event] || { additionalContext: isText }) })));
const gaveNoReason = ({ decision, reason, hookSpecificOutput: own = {} }) => (decision === 'block' && !reason?.trim())
  || (own.permissionDecision === 'deny' && !own.permissionDecisionReason?.trim());

// The answer as printed, with what is wrong with it: 'unknown', 'no reason' or null.
const read = (output, event) => ({ output, fault: !knows(output, event) ? 'unknown' : gaveNoReason(output) ? 'no reason' : null });

// Blanks around an answer are dropped, a byte-order mark among them.
const trimmed = stdout => stdout.trim();
const parse = text => JSON.parse(text);
// A row reads the text for the agent from the answer alone.
const takesText = () => false;
// Exit code 2 refuses the call, and an answer printed beside it must still be whole.
const refusesByCode = () => true;
const readsBesideCode = true;

module.exports = Object.freeze({ parse, read, readsBesideCode, refusesByCode, takesText, trimmed });
