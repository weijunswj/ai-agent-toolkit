'use strict';

// How Codex reads what a hook printed, for the hook test pack (repo/scripts/toolkit-hook-pack-ends.cjs, which judges
// what each host's own file reads). Taken from Codex's source at rust-v0.167.0, codex-rs/hooks/src: the fields it knows
// from schema.rs, what it refuses from engine/output_parser.rs, and what it then does from events/<event>.rs. The same
// files at rust-v0.180.0 read every answer here alike. An answer Codex refuses marks the hook failed, and the call runs.

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const isFlag = value => typeof value === 'boolean';
const isAnything = () => true;
// A field that may be left out may also be null, which says the same. The two flags may not.
const orNull = check => value => value === null || check(value);
const among = (...known) => orNull(value => known.includes(value));
const TEXT = orNull(isText);
const holdsOnly = (value, fields) => Object.entries(value).every(([key, held]) => Object.hasOwn(fields, key) && fields[key](held));

// Blanks around an answer are dropped (str::trim), a byte-order mark is not: Codex cannot read an answer behind one.
const trimmed = text => text.replace(/^(?:(?!\uFEFF)[\s\x85])+/, '').replace(/(?:(?!\uFEFF)[\s\x85])+$/, '');
const isBlank = reason => reason === undefined || !trimmed(reason);

// The value Codex reads, or a throw where it cannot (parse_json): a text with half of a character pair in it, such as
// a reason cut inside an emoji, is no JSON to it.
const parse = text => JSON.parse(text, (key, value) => {
  if (!key.isWellFormed() || (isText(value) && !value.isWellFormed())) throw new SyntaxError('half of a character pair');
  return value;
});

// The names an answer may carry (HookEventNameWire). Codex never compares one with the event it asked about, so it acts
// on an answer that carries another of these. Any other name makes it refuse the whole answer, until a version knows it.
const EVENTS = ['PreToolUse', 'PermissionRequest', 'PostToolUse', 'PreCompact', 'PostCompact', 'SessionStart', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt'];

// The fields of an answer to each event Toolkit has a Codex hook for (<Event>CommandOutputWire).
const ANSWER = { continue: isFlag, stopReason: TEXT, suppressOutput: isFlag, systemMessage: TEXT };
const BLOCK = { decision: among('block'), reason: TEXT };
const own = (fields = {}) => ({ hookSpecificOutput: orNull(value => isObject(value) && isText(value.hookEventName) && holdsOnly(value, { hookEventName: isText, additionalContext: TEXT, ...fields })) });
const FIELDS = {
  PreToolUse: { ...ANSWER, decision: among('approve', 'block'), reason: TEXT, ...own({ permissionDecision: among('allow', 'deny', 'ask'), permissionDecisionReason: TEXT, updatedInput: isAnything }) },
  PostToolUse: { ...ANSWER, ...BLOCK, ...own({ updatedMCPToolOutput: isAnything }) },
  UserPromptSubmit: { ...ANSWER, ...BLOCK, ...own() },
  SessionStart: { ...ANSWER, ...own() },
  Stop: { ...ANSWER, ...BLOCK },
};
const given = value => Object.fromEntries(Object.entries(value || {}).filter(([, held]) => held !== null));

// Before a tool runs (parse_pre_tool_use): the answer's own decision stands before the old top-level one, which is then
// never read. A changed call is taken with "allow" only, and still goes through Codex's own permission check.
function beforeTool(answer, { permissionDecision, permissionDecisionReason, updatedInput }) {
  if (answer.continue === false || answer.stopReason !== undefined || answer.suppressOutput) return { fault: 'unknown' };
  if (permissionDecision === undefined && permissionDecisionReason === undefined && updatedInput === undefined) {
    if (answer.decision === 'block') return isBlank(answer.reason) ? { fault: 'no reason' } : { blocks: answer.reason };
    return answer.decision === 'approve' || answer.reason !== undefined ? { fault: 'unknown' } : {};
  }
  if (permissionDecision === 'allow' && updatedInput !== undefined) return {};
  if (permissionDecision !== 'deny' || updatedInput !== undefined) return { fault: 'unknown' };
  return isBlank(permissionDecisionReason) ? { fault: 'no reason' } : { blocks: permissionDecisionReason };
}

// Every other event (parse_post_tool_use and its siblings). A stop is acted on whatever else is wrong with the answer,
// which then only loses its text for the agent.
function afterwards(event, answer, { updatedMCPToolOutput }) {
  const [stops, blocks, afterTool] = [answer.continue === false, answer.decision === 'block', event === 'PostToolUse'];
  const fault = afterTool && (answer.suppressOutput || updatedMCPToolOutput !== undefined) ? 'unknown'
    : blocks && isBlank(answer.reason) ? 'no reason' : afterTool && !stops && !blocks && answer.reason !== undefined ? 'unknown' : null;
  if (stops) return { stops: isBlank(answer.reason) ? answer.stopReason : answer.reason, wrong: fault !== null };
  return fault ? { fault } : blocks ? { blocks: answer.reason } : {};
}

// What Codex does with a whole answer: { output, fault }. `output` holds only what it acts on; `fault` is why it refuses
// the answer ('unknown', 'no reason' or 'new event'), 'other event' for one it acts on under another event's name, or null.
function read(printed, event) {
  if (!Object.hasOwn(FIELDS, event) || !isObject(printed) || !holdsOnly(printed, FIELDS[event])) return { output: null, fault: 'unknown' };
  const answer = given(printed);
  const { hookEventName: name = event, additionalContext, ...decided } = given(answer.hookSpecificOutput);
  if (!EVENTS.includes(name)) {
    const { fault } = read({ ...answer, hookSpecificOutput: { ...answer.hookSpecificOutput, hookEventName: event } }, event);
    return { output: null, fault: fault || 'new event' };
  }
  const { systemMessage } = answer;
  const does = event === 'PreToolUse' ? beforeTool(answer, decided) : afterwards(event, answer, decided);
  return {
    fault: does.fault || (name === event ? null : 'other event'),
    output: {
      ...(systemMessage === undefined ? {} : { systemMessage }),
      ...('stops' in does ? { continue: false, reason: does.stops } : {}),
      ...('blocks' in does ? { decision: 'block', reason: does.blocks } : {}),
      ...(additionalContext === undefined || does.fault || does.wrong ? {} : { hookSpecificOutput: { hookEventName: event, additionalContext } }),
    },
  };
}

// A session start or a prompt hands the agent any text that does not open like JSON, as it stands.
const takesText = event => ['SessionStart', 'UserPromptSubmit'].includes(event);
// Exit code 2 refuses the call by the error output alone, and nothing else the hook printed is read. A session start
// has no such refusal: there it is a failed hook like any other exit code.
const refusesByCode = (event, stderr) => event !== 'SessionStart' && !isBlank(stderr);
const readsBesideCode = false;

module.exports = Object.freeze({ parse, read, readsBesideCode, refusesByCode, takesText, trimmed });
