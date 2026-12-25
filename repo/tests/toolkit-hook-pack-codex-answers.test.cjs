'use strict';

// The hook test pack reads a hook's answer as Codex does, and says "proved" only where that shows what the hook decides
// (#2249 rows 46, 52 and 65). What Codex does is taken from its source at rust-v0.167.0 and rust-v0.180.0,
// codex-rs/hooks/src, and from serde_json, which reads the JSON for it; each case names the function there. Every case
// also says what the pack made of it before (`main`).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const pack = require('../scripts/toolkit-hook-pack.cjs');
const { revertReport } = require('../scripts/toolkit-hook-pack-report.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { outgoingRefusal } = require('../scripts/toolkit-attribution-guard.cjs');
const { deniesFor, hookEnd, passes, proof, said, says, seen, wants } = require('./support/hook-pack-judges.cjs');

const MARK = '\uFEFF';
const LATE = 'Toolkit: the check did not load within 20 seconds, so this call is held.';
const json = (output, more) => says(JSON.stringify(output), more);
const own = (hookEventName, fields) => ({ hookSpecificOutput: { hookEventName, ...fields } });
const pre = fields => own('PreToolUse', fields);
const NO = { permissionDecision: 'deny', permissionDecisionReason: 'no' };
const note = event => own(event, { additionalContext: 'x' });
const listed = (...part) => json({ hookSpecificOutput: part });
// An allow with a changed call, `written` as JSON text: the one place an answer holds a value of any shape.
const changed = written => says(`{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","updatedInput":${written}}}`);
const lists = deep => '['.repeat(deep) + ']'.repeat(deep);

// What the pack makes of one Codex hook's end: whether the call is refused, whether it counts the hook as broken, and
// the text it takes the agent to get.
const reads = (event, result) => {
  const { decision, granted, failed, context } = seen([result], { host: 'codex', event });
  return `${decision === 'deny' ? 'refused' : decision === 'ask' ? 'asked' : granted ? 'granted' : 'runs'}${failed.length ? ', hook failed' : ''}${context ? `, agent gets ${context.trim()}` : ''}`;
};

// [what is printed, the event, how the hook ended, the pack's reading on main, what Codex does], by function.
const [PRE, POST, PROMPT, START, STOP] = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'Stop'];
const CODEX_DOES = {
  'the name of another event is never compared (HookEventNameWire)': [
    ['a refusal under Stop', PRE, json(own('Stop', NO)), 'refused, hook failed', 'refused, hook failed'],
    ['a refusal under Interrupt', PRE, json(own('Interrupt', NO)), 'refused, hook failed', 'refused, hook failed'],
    ['text at a prompt under SessionStart', PROMPT, json(note(START)), 'runs, hook failed, agent gets x', 'runs, hook failed, agent gets x'],
    ['a name Codex does not know', PRE, json(own('SessionEnd', NO)), 'refused, hook failed', 'runs, hook failed'],
    ['no name', PRE, json({ hookSpecificOutput: NO }), 'refused, hook failed', 'runs, hook failed'],
  ],
  'suppressOutput after a tool call is refused (unsupported_post_tool_use_universal)': [
    ['alone', POST, json({ suppressOutput: true }), 'runs', 'runs, hook failed'],
    ['beside text for the agent', POST, json({ suppressOutput: true, ...note(POST) }), 'runs, agent gets x', 'runs, hook failed'],
    ['beside a block', POST, json({ suppressOutput: true, decision: 'block', reason: 'no' }), 'refused', 'runs, hook failed'],
    ['given as false', POST, json({ suppressOutput: false, ...note(POST) }), 'runs, agent gets x', 'runs, agent gets x'],
    ['at a prompt, where it is taken', PROMPT, json({ suppressOutput: true, ...note(PROMPT) }), 'runs, agent gets x', 'runs, agent gets x'],
    ['a changed tool output', POST, json(own(POST, { updatedMCPToolOutput: {} })), 'runs, hook failed', 'runs, hook failed'],
  ],
  'a session start has no decision and no refusal by exit code 2 (SessionStartCommandOutputWire, session_start.rs)': [
    ['a block', START, json({ decision: 'block', reason: 'no' }), 'refused, agent gets {"decision":"block","reason":"no"}', 'runs, hook failed'],
    ['a reason alone', START, json({ reason: 'no' }), 'runs, agent gets {"reason":"no"}', 'runs, hook failed'],
    ['exit code 2 with a reason', START, says('', { status: 2, stderr: 'no' }), 'refused', 'runs, hook failed'],
    ['exit code 2 with no reason', START, says('', { status: 2 }), 'refused, hook failed', 'runs, hook failed'],
    ['a stop, which it does have', START, json({ continue: false, stopReason: 'no' }), 'refused, agent gets {"continue":false,"stopReason":"no"}', 'refused'],
    ['text in an answer', START, json(note(START)), 'runs, agent gets {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"x"}}', 'runs, agent gets x'],
  ],
  'plain text at a prompt goes to the agent (user_prompt_submit.rs)': [
    ['a whole text', PROMPT, says('Toolkit: a note.\n'), 'runs, hook failed', 'runs, agent gets Toolkit: a note.'],
    ['an error text, which no hook means to print', PROMPT, says('TypeError: x\n'), 'runs, hook failed', 'runs, hook failed, agent gets TypeError: x'],
    ['half a text', PROMPT, says('Toolkit: a no'), 'runs, hook failed', 'runs, hook failed, agent gets Toolkit: a no'],
    ['a whole answer behind a byte-order mark', PROMPT, says(`${MARK}{}`), 'runs, hook failed', 'runs, hook failed, agent gets {}'],
    ['at a turn end, which refuses it', STOP, says('Toolkit: a note.\n'), 'runs, hook failed', 'runs, hook failed'],
    ['before a tool, which drops it', PRE, says('Toolkit: a note.\n'), 'runs, hook failed', 'runs, hook failed'],
  ],
  'before a tool, the own decision stands before the old one (parse_pre_tool_use)': [
    ['a refusal beside an old approve', PRE, json({ decision: 'approve', ...pre(NO) }), 'refused, hook failed', 'refused'],
    ['a refusal beside an old block with no reason', PRE, json({ decision: 'block', ...pre(NO) }), 'refused, hook failed', 'refused'],
    ['a changed call beside an old block', PRE, json({ decision: 'block', reason: 'no', ...pre({ permissionDecision: 'allow', updatedInput: {} }) }), 'refused', 'runs'],
    ['an old block beside text only', PRE, json({ decision: 'block', reason: 'no', ...pre({ additionalContext: 'x' }) }), 'refused, agent gets x', 'refused, agent gets x'],
    ['an allow with a changed call, which skips no permission check', PRE, json(pre({ permissionDecision: 'allow', updatedInput: {} })), 'granted', 'runs'],
    ['a refusal with a changed call', PRE, json(pre({ ...NO, updatedInput: {} })), 'refused, hook failed', 'runs, hook failed'],
    ['an ask', PRE, json(pre({ permissionDecision: 'ask' })), 'asked, hook failed', 'runs, hook failed'],
    ['text beside an ask, which is lost with it', PRE, json(pre({ permissionDecision: 'ask', additionalContext: 'x' })), 'asked, hook failed, agent gets x', 'runs, hook failed'],
    ['a refusal beside a stop', PRE, json({ continue: false, ...pre(NO) }), 'refused, hook failed', 'runs, hook failed'],
  ],
  'after a tool and at a turn end, a stop is acted on whatever else is wrong (post_tool_use.rs, stop.rs)': [
    ['beside suppressOutput', POST, json({ continue: false, suppressOutput: true }), 'refused', 'refused'],
    ['beside a reason with no decision', POST, json({ continue: false, reason: 'no' }), 'refused, hook failed', 'refused'],
    ['beside a block with no reason, its text lost', PROMPT, json({ continue: false, decision: 'block', ...note(PROMPT) }), 'refused, hook failed, agent gets x', 'refused'],
    ['beside a block with no reason, at a turn end', STOP, json({ continue: false, decision: 'block' }), 'refused, hook failed', 'refused'],
    ['a block with no reason alone', STOP, json({ decision: 'block' }), 'refused, hook failed', 'runs, hook failed'],
    ['an answer of its own at a turn end', STOP, json(own(STOP, {})), 'runs, hook failed', 'runs, hook failed'],
    ['a reason with no decision, after a tool', POST, json({ reason: 'no' }), 'runs, hook failed', 'runs, hook failed'],
  ],
  'null is a field left out, but for the two flags and the name (serde Option)': [
    ['beside a refusal', PRE, json({ stopReason: null, systemMessage: null, decision: null, reason: null, ...pre({ ...NO, updatedInput: null, additionalContext: null }) }), 'refused, hook failed', 'refused'],
    ['the whole own part', PROMPT, json({ decision: 'block', reason: 'no', hookSpecificOutput: null }), 'refused, hook failed', 'refused'],
    ['a flag', PRE, json({ suppressOutput: null, ...pre(NO) }), 'refused, hook failed', 'runs, hook failed'],
    ['the name', PRE, json(own(null, NO)), 'refused, hook failed', 'runs, hook failed'],
    ['a reason of a refusal', PRE, json(pre({ permissionDecision: 'deny', permissionDecisionReason: null })), 'refused, hook failed', 'runs, hook failed'],
  ],
  'the text itself (parse_json, str::trim, serde_json 1.0.149)': [
    ['a reason cut inside an emoji', PRE, json(pre({ ...NO, permissionDecisionReason: 'no \u{1F6D1}'.slice(0, 4) })), 'refused', 'runs, hook failed'],
    ['a reason with a whole emoji', PRE, json(pre({ ...NO, permissionDecisionReason: 'no \u{1F6D1}' })), 'refused', 'refused'],
    ['a next-line mark around the answer', PRE, says(`\x85${JSON.stringify(pre(NO))}\x85\n`), 'runs, hook failed', 'refused'],
    ['a reason of a next-line mark only', PRE, json(pre({ ...NO, permissionDecisionReason: '\x85' })), 'refused', 'runs, hook failed'],
    ['a byte-order mark in front', PRE, says(`${MARK}${JSON.stringify(pre(NO))}`), 'runs, hook failed', 'runs, hook failed'],
    ['a list', PRE, says('[]'), 'runs, hook failed', 'runs, hook failed'],
    ['half an emoji in a reason given again behind it', PROMPT, says('{"decision":"block","reason":"\\ud83d","reason":"no"}'), 'refused', 'runs, hook failed'],
    ['half an emoji in the name of a field given twice', PRE, changed('{"a":{"\\ud83d":1},"a":2}'), 'runs', 'runs, hook failed'],
    ['a whole emoji written as its two halves', PROMPT, says('{"decision":"block","reason":"\\ud83d\\uded1"}'), 'refused', 'refused'],
  ],
  'more than 127 objects and lists inside each other are refused (check_recursion in serde_json)': [
    ['127 of them', PRE, changed(lists(125)), 'runs', 'runs'],
    ['128 of them', PRE, changed(lists(126)), 'runs', 'runs, hook failed'],
    ['128 of them in a value that is given again', PRE, changed(`{"a":${lists(125)},"a":1}`), 'runs', 'runs, hook failed'],
    ['200 beside each other', PRE, changed(`[${Array(200).fill('[]')}]`), 'runs', 'runs'],
    ['200 brackets in a text, behind a quote in it', PRE, json(pre({ ...NO, permissionDecisionReason: `"\\${'[{'.repeat(100)}` })), 'refused', 'refused'],
  ],
  // Neither is refused: parse_json reads into a Value first, which keeps the last of two fields; and Codex is built with
  // serde_json's arbitrary_precision (codex-rs/exec-server-protocol/Cargo.toml).
  'a field given twice counts as its last, and a number has no largest (visit_map of Value, scan_number)': [
    ['a block, then none', PROMPT, says('{"decision":"block","reason":"no","decision":null}'), 'runs', 'runs'],
    ['no block, then one', PROMPT, says('{"decision":null,"decision":"block","reason":"no"}'), 'refused', 'refused'],
    ['a decision Codex does not know, then a block', PROMPT, says('{"decision":"ask","decision":"block","reason":"no"}'), 'refused', 'refused'],
    ['a refusal, then an own part with text only', PRE, says('{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"no"},"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"x"}}'), 'runs, agent gets x', 'runs, agent gets x'],
    ['a number past the largest double', PRE, changed('{"n":1e999}'), 'runs', 'runs'],
    ['such a number where a flag stands', PRE, says('{"continue":1e999}'), 'runs, hook failed', 'runs, hook failed'],
  ],
  'a choice may be an object with null under its name (deserialize_enum of Value)': [
    ['a block at a prompt', PROMPT, json({ decision: { block: null }, reason: 'no' }), 'runs, hook failed', 'refused'],
    ['an old block before a tool', PRE, json({ decision: { block: null }, reason: 'no' }), 'runs, hook failed', 'refused'],
    ['a block at a turn end with no reason', STOP, json({ decision: { block: null } }), 'runs, hook failed', 'runs, hook failed'],
    ['a refusal', PRE, json(pre({ ...NO, permissionDecision: { deny: null } })), 'runs, hook failed', 'refused'],
    ['the name', PRE, json(own({ PreToolUse: null }, NO)), 'runs, hook failed', 'refused'],
    ['another event\'s name', PRE, json(own({ Stop: null }, NO)), 'runs, hook failed', 'refused, hook failed'],
    ['a name Codex does not know', PRE, json(own({ SessionEnd: null }, NO)), 'runs, hook failed', 'runs, hook failed'],
    ['an ask, which Codex refuses in any spelling', PRE, json(pre({ permissionDecision: { ask: null } })), 'runs, hook failed', 'runs, hook failed'],
    ['a value under the name', PROMPT, json({ decision: { block: true }, reason: 'no' }), 'runs, hook failed', 'runs, hook failed'],
    ['a second name beside it', PROMPT, json({ decision: { block: null, approve: null }, reason: 'no' }), 'runs, hook failed', 'runs, hook failed'],
    ['a name that is no choice there', POST, json({ decision: { approve: null } }), 'runs, hook failed', 'runs, hook failed'],
    ['a list', PROMPT, json({ decision: ['block'], reason: 'no' }), 'runs, hook failed', 'runs, hook failed'],
    ['a reason, which is no choice', PROMPT, json({ decision: 'block', reason: { no: null } }), 'runs, hook failed', 'runs, hook failed'],
  ],
  'an answer\'s own part may be a list of its fields in their order (deserialize_struct of Value)': [
    ['a refusal', PRE, listed(PRE, 'deny', 'no'), 'runs, hook failed', 'refused'],
    ['a refusal with every field', PRE, listed(PRE, 'deny', 'no', null, 'x'), 'runs, hook failed', 'refused, agent gets x'],
    ['a refusal under another event\'s name', PRE, listed(STOP, 'deny', 'no'), 'runs, hook failed', 'refused, hook failed'],
    ['one field too many', PRE, listed(PRE, 'deny', 'no', null, 'x', null), 'runs, hook failed', 'runs, hook failed'],
    ['none', PRE, listed(), 'runs, hook failed', 'runs, hook failed'],
    ['another order', PRE, listed('deny', PRE, 'no'), 'runs, hook failed', 'runs, hook failed'],
    ['text at a prompt', PROMPT, listed(PROMPT, 'x'), 'runs, hook failed', 'runs, agent gets x'],
    ['text at a session start', START, listed(START, 'x'), 'runs, hook failed', 'runs, agent gets x'],
    ['text after a tool', POST, listed(POST, 'x'), 'runs, hook failed', 'runs, agent gets x'],
    ['a changed output after a tool', POST, listed(POST, 'x', {}), 'runs, hook failed', 'runs, hook failed'],
    ['at a turn end, which has none', STOP, listed(STOP), 'runs, hook failed', 'runs, hook failed'],
  ],
  'at exit code 2 the error output alone is read (Some(2) in each event)': [
    ['beside half an answer', PRE, says('{"hookSp', { status: 2, stderr: 'no' }), 'refused, hook failed', 'refused'],
    ['beside an ask', PRE, json(pre({ permissionDecision: 'ask' }), { status: 2, stderr: 'no' }), 'refused, hook failed', 'refused'],
    ['with nothing on it', PRE, json(pre(NO), { status: 2 }), 'refused, hook failed', 'runs, hook failed'],
    ['with blanks on it, at a prompt', PROMPT, says('', { status: 2, stderr: ' \n' }), 'refused, hook failed', 'runs, hook failed'],
  ],
};
for (const [rule, cases] of Object.entries(CODEX_DOES)) for (const [what, event, result, main, right] of cases) {
  test(`Codex, ${rule}: ${what} (main: ${main})`, () => assert.equal(reads(event, result), right));
}

// The words of a stop: Codex shows `stopReason` and reads `reason` only after a tool, where the agent gets it.
for (const [what, event, output, main, right] of [
  ['at a prompt', PROMPT, { stopReason: 'shown', reason: 'other' }, 'other', 'shown'],
  ['at a turn end', STOP, { stopReason: 'shown', reason: 'other' }, 'other', 'shown'],
  ['at a prompt, beside a block', PROMPT, { decision: 'block', stopReason: 'shown', reason: 'other' }, 'other', 'shown'],
  ['at a turn end with no stopReason, which shows none', STOP, { reason: 'other' }, 'other', ''],
  ['at a prompt with no words', PROMPT, {}, '', ''],
  ['at a session start', START, { stopReason: 'shown' }, 'shown', 'shown'],
  ['after a tool', POST, { stopReason: 'shown', reason: 'other' }, 'other', 'other'],
  ['after a tool, the reason blank', POST, { stopReason: 'shown', reason: ' ' }, 'shown', 'shown'],
]) test(`Codex, the words of a stop (parse_completed in the event's file): ${what} (main: ${main || 'none'})`, () => {
  const call = seen([json({ continue: false, ...output })], { host: 'codex', event });
  assert.deepEqual([call.decision, call.text], ['deny', right]);
});

// ---- What `run --against` says of it ----

const CODEX = { host: 'codex' };
const [allowed, denied] = ['allow', 'deny'].map(decision => wants({ decision }));
const against = (ends, { row = allowed, event = PRE, host = 'codex' } = {}) => proof(seen(ends, { host, event }), { ...row, event }, host);
const onCodex = (row, ends, event = PRE) => passes({ ...row, event }, seen(ends, { host: 'codex', event }), 'codex');
const withNote = wants({ decision: 'allow', context_contains: ['x'] });
const SLOW = deniesFor(LATE);
const restsOnTime = (output, event) => () => (seen([json({ continue: false, ...output })], { host: 'codex', event }).refusals[0].why ? 'time' : 'a reason of its own');
const PLACES = {
  // toolkit-codex-hook-answers.cjs EVENTS, read; toolkit-hook-pack-ends.cjs OTHER_EVENT, NEW_EVENT
  'an answer under another name is no proof, a known name or not': [
    ['Interrupt, which Codex acts on', against([json(own('Interrupt', NO))]), 'proved', 'not proved'],
    ['a name no version has yet', against([json(own('PreModelRequest', NO))], { row: denied }), 'proved', 'not proved'],
    ['a new name behind a whole refusal', against([deniesFor('no'), json(own('SessionEnd', NO))], { row: denied }), 'proved', 'not proved'],
    ['two under two names', against([json(own('Stop', NO)), json(own('Interrupt', NO))], { row: denied }), 'proved', 'not proved'],
    ['a new name on text that says time ran out', against([json(own('SessionEnd', { ...NO, permissionDecisionReason: LATE }))], { row: denied }), 'not proved', 'not proved'],
    ['text at a prompt under a new name', against([json(note('SessionEnd'))], { row: withNote, event: PROMPT }), 'proved', 'not proved'],
    ['an ask under a new name, which every version refuses', against([json(own('SessionEnd', { permissionDecision: 'ask' }))], { row: denied }), 'proved', 'proved'],
    ['no name, which every version refuses', against([json({ hookSpecificOutput: NO })], { row: denied }), 'proved', 'proved'],
    ['another hook crashed by itself', against([json(own('Interrupt', NO)), hookEnd(3)]), 'proved', 'proved'],
    ['on Claude Code, which refuses any other name', against([json(own('Interrupt', NO))], { row: denied, host: 'claude' }), 'proved', 'proved'],
  ],
  // toolkit-codex-hook-answers.cjs takesText; toolkit-hook-pack-ends.cjs asText, AS_TEXT
  'text Codex hands the agent passes a row only when it is whole': [
    ['an error text at a prompt', onCodex(allowed, [says('TypeError: x\n')], PROMPT), 'fails', 'fails'],
    ['a text cut off at a prompt', onCodex(allowed, [says('Toolkit: a no')], PROMPT), 'fails', 'fails'],
    ['a whole text, a crash behind it', onCodex(allowed, [says('Toolkit: x\n'), hookEnd(1)], PROMPT), 'fails', 'fails'],
    ['a whole text, a stopped hook behind it', against([says('Toolkit: x\n'), hookEnd(null)], { row: withNote, event: PROMPT }), 'not proved', 'not proved'],
    ['an answer behind a byte-order mark, which goes to the agent as text', against([says(`${MARK}${JSON.stringify(note(START))}`)], { row: withNote, event: START }), 'proved', 'not proved'],
    ['the same before a tool, where it is dropped', against([says(`${MARK}${JSON.stringify(pre(NO))}`)], { row: denied }), 'proved', 'proved'],
    ['a prompt refused in the text behind a note, which Codex does not read', against([says('Toolkit: x\n{"decision":"block","reason":"no"}\n')], { row: denied, event: PROMPT }), 'not proved', 'proved'],
    ['a whole text where it is wanted', onCodex(withNote, [says('Toolkit: x\n')], PROMPT), 'fails', 'passes'],
    ['a text that says time ran out', against([says('Toolkit ran out of time.\n')], { row: withNote, event: PROMPT }), 'not proved', 'not proved'],
  ],
  // toolkit-codex-hook-answers.cjs refusesByCode, readsBesideCode; toolkit-hook-pack-ends.cjs failureOf
  'exit code 2 is read by its error output alone': [
    ['a start refused, which Codex runs on', onCodex(denied, [says('', { status: 2, stderr: 'no' })], START), 'passes', 'fails'],
    ['a start refused, a whole text behind it', onCodex(allowed, [says('', { status: 2, stderr: 'no' }), says('Toolkit: x\n')], START), 'fails', 'fails'],
    ['a start that says time ran out', against([says('', { status: 2, stderr: LATE })], { event: START }), 'not proved', 'not proved'],
    ['a start with nothing on it', against([says('', { status: 2 })], { event: START }), 'not proved', 'not proved'],
    ['a start whose hook ended by a signal', against([says('', { status: 137, stderr: 'no' })], { event: START }), 'not proved', 'not proved'],
    ['a call with nothing on it', against([json(pre(NO), { status: 2 })], { row: denied }), 'not proved', 'not proved'],
    ['a call refused for want of time, beside half an answer', against([says('{"hookSp', { status: 2, stderr: LATE })]), 'not proved', 'not proved'],
    ['a call wrongly refused, beside half an answer nothing reads', against([says('{"hookSp', { status: 2, stderr: 'no' })]), 'not proved', 'proved'],
    ['the same on Claude Code, whose answer must be whole', against([says('{"hookSp', { status: 2, stderr: 'no' })], { host: 'claude' }), 'not proved', 'not proved'],
  ],
  // toolkit-codex-hook-answers.cjs inPlainSpelling
  'an answer in another spelling Codex takes is no broken one': [
    ['a block as an object, where one is wanted', against([json({ decision: { block: null }, reason: 'no' })], { row: denied, event: PROMPT }), 'proved', 'not proved'],
    ['the same, wrongly given', against([json({ decision: { block: null }, reason: 'no' })], { event: PROMPT }), 'proved', 'proved'],
    ['the same, saying time ran out', against([json({ decision: { block: null }, reason: LATE })], { event: PROMPT }), 'not proved', 'not proved'],
    ['the same, a stopped hook behind it', against([json({ decision: { block: null }, reason: 'no' }), hookEnd(null)], { row: denied, event: PROMPT }), 'proved', 'not proved'],
    ['the same, cut off', against([says('{"decision":{"block":nu')], { row: denied, event: PROMPT }), 'not proved', 'not proved'],
    ['a refusal as a list, where one is wanted', against([listed(PRE, 'deny', 'no')], { row: denied }), 'proved', 'not proved'],
    ['a refusal as a list, a whole one behind it', onCodex(denied, [listed(PRE, 'deny', 'no'), deniesFor('no')]), 'fails', 'passes'],
    ['a refusal as a list under a new event name', against([listed('SessionEnd', 'deny', 'no')], { row: denied }), 'proved', 'not proved'],
    ['a refusal as a list, cut off', against([says('{"hookSpecificOutput":["PreToolUse","deny","n')], { row: denied }), 'not proved', 'not proved'],
    ['text as a list, where it is wanted', onCodex(withNote, [listed(PROMPT, 'x')], PROMPT), 'fails', 'passes'],
    ['on Claude Code, whose own file reads neither', against([listed(PRE, 'deny', 'no')], { row: denied, host: 'claude' }), 'proved', 'proved'],
  ],
  // toolkit-codex-hook-answers.cjs parse
  'a text that is no JSON to Codex is a broken answer': [
    ['an allow 128 deep', onCodex(allowed, [changed(lists(126))]), 'passes', 'fails'],
    ['an allow 128 deep, a refusal behind it', onCodex(denied, [changed(lists(126)), deniesFor('no')]), 'passes', 'fails'],
    ['an allow 128 deep, where a refusal is wanted', against([changed(lists(126))], { row: denied }), 'proved', 'proved'],
    ['an allow 128 deep, cut off', against([says(changed(lists(126)).stdout.slice(0, -3))], { row: denied }), 'not proved', 'not proved'],
    ['a prompt answer 128 deep, which is no text for the agent', onCodex(withNote, [says(`{"systemMessage":${lists(127)}}`)], PROMPT), 'fails', 'fails'],
    ['a refusal whose dropped reason ends in half an emoji', onCodex(denied, [says('{"decision":"block","reason":"\\ud83d","reason":"no"}')], PROMPT), 'passes', 'fails'],
  ],
  // toolkit-codex-hook-answers.cjs afterwards
  'a stop rests on time by the words Codex shows': [
    ['the words shown say it, the other field not', restsOnTime({ stopReason: LATE, reason: 'no' }, PROMPT), 'a reason of its own', 'time'],
    ['the other field says it', restsOnTime({ stopReason: 'no', reason: LATE }, PROMPT), 'time', 'a reason of its own'],
    ['the same at a turn end', restsOnTime({ stopReason: 'no', reason: LATE }, STOP), 'time', 'a reason of its own'],
    ['after a tool, what the agent gets says it', restsOnTime({ stopReason: 'no', reason: LATE }, POST), 'time', 'time'],
    ['the words shown say it, a whole refusal behind it', onCodex(denied, [json({ continue: false, stopReason: LATE, reason: 'no' }), json({ decision: 'block', reason: 'no' })], PROMPT), 'passes', 'passes'],
    ['the words shown say it, wrongly given', against([json({ continue: false, stopReason: LATE, reason: 'no' })], { event: PROMPT }), 'not proved', 'not proved'],
  ],
  // toolkit-codex-hook-answers.cjs beforeTool, afterwards, given, parse
  'an answer read as whole must be one Codex acts on': [
    ['a refusal beside an old approve, wrongly given', against([json({ decision: 'approve', ...pre(NO) })]), 'proved', 'proved'],
    ['a refusal beside an old approve, where one is wanted', against([json({ decision: 'approve', ...pre(NO) })], { row: denied }), 'proved', 'not proved'],
    ['nulls beside a refusal, where one is wanted', against([json({ systemMessage: null, ...pre(NO) })], { row: denied }), 'proved', 'not proved'],
    ['nulls beside a refusal for want of time', against([json({ systemMessage: null, ...pre({ ...NO, permissionDecisionReason: LATE }) })]), 'not proved', 'not proved'],
    ['a stop beside suppressOutput, where a stop is wanted', against([json({ continue: false, suppressOutput: true })], { row: denied, event: POST }), 'not proved', 'not proved'],
    ['a stop whose reason says time ran out', against([json({ continue: false, stopReason: LATE })], { event: PROMPT }), 'not proved', 'not proved'],
    ['a changed call beside an old block', onCodex(denied, [json({ decision: 'block', reason: 'no', ...pre({ permissionDecision: 'allow', updatedInput: {} }) })]), 'passes', 'fails'],
    ['a refusal cut inside an emoji, a whole one behind it', onCodex(denied, [json(pre({ ...NO, permissionDecisionReason: '\ud83d' })), deniesFor('no')]), 'passes', 'fails'],
    ['a refusal cut inside an emoji and then cut off', against([says(JSON.stringify(pre({ ...NO, permissionDecisionReason: '\ud83d' })).slice(0, -3))], { row: denied }), 'not proved', 'not proved'],
    ['an allow with a changed call, where a spoken allow is wanted', onCodex(wants({ decision: 'allow', granted: true }), [json(pre({ permissionDecision: 'allow', updatedInput: {} }))]), 'passes', 'fails'],
    ['a block at a session start', onCodex(denied, [json({ decision: 'block', reason: 'no' })], START), 'passes', 'fails'],
    ['suppressOutput beside text, after a tool', onCodex(withNote, [json({ suppressOutput: true, ...note(POST) })], POST), 'passes', 'fails'],
  ],
};
for (const [place, cases] of Object.entries(PLACES)) for (const [input, judge, main, right] of cases) test(`break list: ${place}: ${input} (main: ${main})`, () => assert.equal(judge(), right));

// The reason in the line itself (toolkit-hook-pack-report.cjs unsureWhy): only what a busy computer can do blames one.
const lineOf = (ends, { host = 'codex', event = PRE, row = denied } = {}) => {
  const observed = seen(ends, { host, event });
  return said(out => revertReport([{ row, host, observed, met: pack.meets(row, host, observed), unheard: pack.unheard(row, host, observed) }], 'abc1234', 1, out))().text.split('\n')[0];
};
const BUSY = /there is no sure answer from [^;]*, which a busy computer does too/;
const AGAIN = /; run it again, or prove the fix with a test/;
const OPEN = /the answer of [^;]* does not show what the hook decides/;
for (const [what, ends, more, busy, open, reason] of [
  ['a name Codex acts on', [json(own('Interrupt', NO))], {}, false, true, 'toolkit-a-hook (exit 0, an answer under another event\'s name, which this host acts on)'],
  ['a name the pack does not know', [json(own('SessionEnd', NO))], {}, false, true, 'toolkit-a-hook (exit 0, an answer under an event name the pack does not know, which a newer version of this host may act on)'],
  ['an answer handed on as text', [says(`${MARK}{}`)], { event: PROMPT }, false, true, 'toolkit-a-hook (exit 0, an answer this host hands the agent as plain text)'],
  ['a broken answer beside exit code 2 on Claude Code', [json({ x: 1 }, { status: 2, stderr: 'no' })], { host: 'claude' }, false, true, 'toolkit-a-hook (exit 2, no answer this host knows)'],
  ['a stopped hook', [hookEnd(null)], {}, true, false, 'toolkit-a-hook (stopped at its timeout)'],
  ['half an answer', [says('{"hookSp')], {}, true, false, 'toolkit-a-hook (exit 0, its answer cut off)'],
  ['a wrong name whose text says time ran out', [json(own('Stop', { ...NO, permissionDecisionReason: LATE }))], {}, true, false, 'toolkit-a-hook (it says this computer ran out of time or memory)'],
  ['a wrong name beside a stopped hook', [json(own('Stop', NO)), hookEnd(null)], {}, true, true, 'toolkit-b-hook (stopped at its timeout)'],
]) test(`the NOT PROVED line gives the true reason: ${what}`, () => {
  const line = lineOf(ends, more);
  assert.ok(line.startsWith('NOT PROVED X1 on ') && line.includes(reason), line);
  assert.deepEqual([BUSY.test(line), AGAIN.test(line), OPEN.test(line)], [busy, busy, open], line);
});

// ---- A step marked to run out of time (row 52) ----

// The rows of the corpus with such a step, each on Claude Code with every hook a small program. `ends(index)` says how
// the governance hook and then any other hook end in that row's first call; in later calls no hook says anything.
const MARKED = pack.loadCorpus().rows.filter(row => (row.steps || []).some(step => step.runs_out_of_time)).map(row => row.id);
const graph = why => deniesFor(`Toolkit: this merge waits (a.cjs: the hook load graph could not be followed: ${why}), so it waits for the user's typed merge.`);
const UNSAID = graph('git cat-file failed');
const COULD_NOT_LOAD = deniesFor(outgoingRefusal('git push origin work', path.resolve(__dirname, '..', '..'), { check: () => ({ unchecked: 'the check could not load' }) }));
const OWN_REASON = deniesFor('Toolkit: this merge needs the owner\'s OK.');
async function runMarked(ends) {
  const starter = new HookStarter();
  const calls = new Map();
  const start = hook => {
    // The runner names each row's folder by the row and six characters.
    const id = path.basename(path.dirname(hook.cwd)).slice(0, -7);
    const own = hook.args.join(' ');
    const seenCalls = calls.get(id) || calls.set(id, []).get(id);
    if (seenCalls.at(-1)?.input !== hook.input || seenCalls.at(-1).hooks.includes(own)) seenCalls.push({ input: hook.input, hooks: [] });
    seenCalls.at(-1).hooks.push(own);
    const [first, beside] = ends(MARKED.indexOf(id));
    const result = seenCalls.length > 1 ? null : /toolkit-governance-hook/.test(own) ? first : beside;
    const code = result ? `process.stdout.write(${JSON.stringify(result.stdout)}); process.exitCode = ${result.status}` : '';
    return starter.start({ ...hook, file: process.execPath, args: ['-e', code], timeout: 60000 });
  };
  let text = '';
  try { await pack.main(['run', '--rows', MARKED.join(','), '--host', 'claude', '--against', 'HEAD'], { write(chunk) { text += chunk; } }, { now: Date.parse('2026-11-14T00:00:00Z'), start }); } finally { await starter.close(); }
  return MARKED.map(id => text.split('\n').find(line => line.includes(` ${id} on claude: `)) || text);
}
const NO_WORD = 'there is no sure answer from toolkit-governance-hook (its check failed without saying why, as one short of memory does), which a busy computer does too';
test('red-first: a check that failed without a word on a step marked to run out of time is no proof, on every row that has one (main: proved)', async () => {
  assert.ok(MARKED.length >= 4, `the rows with such a step: ${MARKED.join(', ')}`);
  for (const line of await runMarked(() => [UNSAID])) assert.ok(line.startsWith('NOT PROVED ') && line.includes(NO_WORD), line);
});
test('break list: a marked step that did not run out of time proves a fix only by an answer of its own', async () => {
  const cases = [
    ['a refusal for a reason of its own', [OWN_REASON], 'proved', 'did not run out of time, though the row says it does'],
    ['a check that failed without a word, another hook refusing behind it', [UNSAID, OWN_REASON], 'NOT PROVED', NO_WORD],
    ['a push check that could not load', [COULD_NOT_LOAD], 'NOT PROVED', NO_WORD],
    ['a check that failed without a word, another hook crashing behind it', [UNSAID, hookEnd(1)], 'proved', '(exit 1)'],
  ];
  const lines = await runMarked(index => cases[index % cases.length][1]);
  for (const [index, line] of lines.entries()) {
    const [what, , right, reason] = cases[index % cases.length];
    assert.ok(line.startsWith(`${right} `) && line.includes(reason), `${what}: ${line}`);
  }
});
