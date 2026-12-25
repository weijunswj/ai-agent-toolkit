'use strict';

// How Codex reads what a hook printed, for the hook test pack (repo/scripts/toolkit-hook-pack-ends.cjs, which judges
// what each host's own file reads). Taken from Codex's source at rust-v0.167.0, codex-rs/hooks/src: the fields it knows
// from schema.rs, what it refuses from engine/output_parser.rs, and what it then does from events/<event>.rs. An
// answer Codex refuses marks the hook failed, and the call runs. The same files at rust-v0.180.0 decide alike on every
// answer here, with two things new: the person also sees a prompt's `reason` beside `continue: true`, which stops
// nothing (parse_user_prompt_submit), and a hook set to `onFailure: block`, as none of Toolkit's Codex hooks is, refuses
// the call when it fails (apply_failure_policy in events/common.rs).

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

// The value Codex reads, or a throw where it cannot (parse_json, by serde_json 1.0.149 and 1.0.157). Two texts are JSON
// here and not to it: one with half of a character pair anywhere in it, such as a reason cut inside an emoji, and one with
// more than DEEPEST objects and lists inside each other (check_recursion). The rest it reads alike: of a field given
// twice the last one counts (visit_map of Value), and a number may have any size (its arbitrary_precision is on).
const DEEPEST = 127;
function parse(text) {
  const value = JSON.parse(text);
  let deep = 0;
  for (const [part] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[[\]{}]/g)) {
    if (part.startsWith('"')) { if (!JSON.parse(part).isWellFormed()) throw new SyntaxError('half of a character pair'); }
    else if ((deep += '[{'.includes(part) ? 1 : -1) > DEEPEST) throw new SyntaxError('too deep');
  }
  return value;
}

// The names an answer may carry (HookEventNameWire). Codex never compares one with the event it asked about, so it acts
// on an answer that carries another of these. Any other name makes it refuse the whole answer, until a version knows it.
const EVENTS = ['PreToolUse', 'PermissionRequest', 'PostToolUse', 'PreCompact', 'PostCompact', 'SessionStart', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt'];

// The fields of an answer to each event Toolkit has a Codex hook for (<Event>CommandOutputWire).
const ANSWER = { continue: isFlag, stopReason: TEXT, suppressOutput: isFlag, systemMessage: TEXT };
const BLOCK = { decision: among('block'), reason: TEXT };
// The fields of an answer's own part, in the order of Codex's own list of them (<Event>HookSpecificOutputWire).
const NOTE = { hookEventName: isText, additionalContext: TEXT };
const OWN = {
  PreToolUse: { hookEventName: isText, permissionDecision: among('allow', 'deny', 'ask'), permissionDecisionReason: TEXT, updatedInput: isAnything, additionalContext: TEXT },
  PostToolUse: { ...NOTE, updatedMCPToolOutput: isAnything },
  UserPromptSubmit: NOTE,
  SessionStart: NOTE,
};
const own = event => ({ hookSpecificOutput: orNull(value => isObject(value) && isText(value.hookEventName) && holdsOnly(value, OWN[event])) });
const FIELDS = {
  PreToolUse: { ...ANSWER, decision: among('approve', 'block'), reason: TEXT, ...own('PreToolUse') },
  PostToolUse: { ...ANSWER, ...BLOCK, ...own('PostToolUse') },
  UserPromptSubmit: { ...ANSWER, ...BLOCK, ...own('UserPromptSubmit') },
  SessionStart: { ...ANSWER, ...own('SessionStart') },
  Stop: { ...ANSWER, ...BLOCK },
};
const given = value => Object.fromEntries(Object.entries(value || {}).filter(([, held]) => held !== null));

// The answer in its plain spelling. Codex takes two others (serde_json's Value): a choice as an object with null under
// its name, {"block":null} (deserialize_enum), and an answer's own part as a list of its fields in their order, the last
// ones left out or not (deserialize_struct).
const CHOICES = ['decision', 'permissionDecision', 'hookEventName'];
const chosen = value => (isObject(value) && Object.keys(value).length === 1 && Object.values(value)[0] === null ? Object.keys(value)[0] : value);
const withChoices = value => Object.fromEntries(Object.entries(value).map(([key, held]) => [key, CHOICES.includes(key) ? chosen(held) : held]));
function inPlainSpelling(printed, event) {
  const answer = withChoices(printed);
  const [part, names] = [answer.hookSpecificOutput, Object.keys(OWN[event] || {})];
  const named = Array.isArray(part) && part.length <= names.length ? Object.fromEntries(part.map((held, index) => [names[index], held])) : part;
  return isObject(named) ? { ...answer, hookSpecificOutput: withChoices(named) } : answer;
}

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
// which then only loses its text for the agent. Its words are `stopReason`; after a tool the agent gets `reason` instead,
// where there is one (parse_completed in each event's file).
function afterwards(event, answer, { updatedMCPToolOutput }) {
  const [stops, blocks, afterTool] = [answer.continue === false, answer.decision === 'block', event === 'PostToolUse'];
  const fault = afterTool && (answer.suppressOutput || updatedMCPToolOutput !== undefined) ? 'unknown'
    : blocks && isBlank(answer.reason) ? 'no reason' : afterTool && !stops && !blocks && answer.reason !== undefined ? 'unknown' : null;
  if (stops) return { stops: afterTool && !isBlank(answer.reason) ? answer.reason : answer.stopReason, wrong: fault !== null };
  return fault ? { fault } : blocks ? { blocks: answer.reason } : {};
}

// What Codex does with a whole answer: { output, fault }. `output` holds only what it acts on; `fault` is why it refuses
// the answer ('unknown', 'no reason' or 'new event'), 'other event' for one it acts on under another event's name, or null.
function read(printed, event) {
  const plain = isObject(printed) ? inPlainSpelling(printed, event) : null;
  if (!Object.hasOwn(FIELDS, event) || !plain || !holdsOnly(plain, FIELDS[event])) return { output: null, fault: 'unknown' };
  const answer = given(plain);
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
