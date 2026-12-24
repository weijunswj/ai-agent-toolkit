'use strict';

// Who a Claude Code hook's message is for. Every Claude Code hook of Toolkit says what it has to say through
// this file: to the agent, always with the step to take, or to the owner, only for a step on a closed list.
//
// The failure it prevents: until December 2026 each hook picked its reader itself. Failed reads, checks that
// could not run and memory that was not saved went to the owner, who can do nothing about them, while the agent
// that could act was told nothing (INT-TK421-1733).
//
// - toAgent: the event's additionalContext. It never carries a permission decision: a note on an allowed call
//   leaves the host's own permission prompt as it is.
// - toOwner: the only place that writes the host's systemMessage, the one field the owner is shown. A new step
//   goes on OWNER_STEPS, with the words its line must hold.
// - addOwnerLines: several owner lines, each built on its own, so one that cannot be built is handed back for the
//   agent and never costs the owner the others.
// - addNotes: notes joined to an answer already decided. A refusal keeps its own text, and a note that cannot
//   be built leaves the answer as it was, so a note's failure never turns a refusal into a pass.
// Pure: no file, git or network access.

// The steps a hook may put in front of the owner, each with the shape of its lines. ownerFault reads a hook's
// output with them, so a line that names no step fails the hook pack whichever file printed it.
const OWNER_STEPS = Object.freeze({
  decide: /^Waiting on you: (?:a decision on #\d+|\d+ more steps; the controller lists them\.$)/,
  test: /^Waiting on you: your test of #\d+/,
  'merge-ok': /^Waiting on you: merge OK owed on #\d+/,
  'close-ok': /^Waiting on you: your OK to close #\d+/,
  'set-permissions': /^Toolkit permissions: .*\bSay toolkit permissions for the one command that /,
  'refresh-app-copy': /^Toolkit: this PC's Toolkit folder .* Say `refresh toolkit` once|^The Toolkit copy from your claude\.ai account is .* only claude\.ai updates it: \S/,
  do: /^Waiting on you: (?:N\d+: \S|\d+ more of your own steps; the controller lists them\.$)/,
  answer: /^(?:Open question Q\d+: \S.*\. Reply "Q\d+ A" or in your own words\.|\d+ more open questions; the controller lists them\.)$/,
  'next-message-starts': /^(?:Starts|\d+ sessions start) on your next message: \S/,
});

const refuses = output => output?.hookSpecificOutput?.permissionDecision === 'deny' || output?.decision === 'block';

// `output` (an answer already decided, or none) with one note for the agent whose call or session this is.
// The step is required: a note that says only what went wrong leaves the agent with nothing to do about it.
function toAgent(event, text, step, output = null) {
  if (!String(event || '').trim() || !String(text || '').trim()) throw new TypeError('a hook note names its event and what happened');
  if (!String(step || '').trim()) throw new TypeError('a hook note to the agent names the step to take');
  const own = output?.hookSpecificOutput || {};
  const said = `${String(text).trim()} ${String(step).trim()}`;
  return { ...(output || {}), hookSpecificOutput: { ...own, hookEventName: event, additionalContext: [own.additionalContext, said].filter(Boolean).join('\n') } };
}

// `output` with one line for the owner, for a step on OWNER_STEPS only.
function toOwner(step, text, output = null) {
  if (!Object.hasOwn(OWNER_STEPS, step)) throw new TypeError(`"${step}" is not an owner step: a hook's message goes to the owner only for one of ${Object.keys(OWNER_STEPS).join(', ')}`);
  const line = String(text || '').trim();
  if (/[\r\n]/.test(line) || !OWNER_STEPS[step].test(line)) throw new TypeError(`the owner's line does not name its step (${step})`);
  return { ...(output || {}), systemMessage: [output?.systemMessage, line].filter(Boolean).join('\n') };
}

// `output` with each of `lines` ({ step, text }) that can be built, and the ones that cannot: { output, unbuilt }.
function addOwnerLines(lines, output = null) {
  const unbuilt = [];
  const built = lines.reduce((answer, line) => {
    try { return toOwner(line.step, line.text, answer); } catch { unbuilt.push(line); return answer; }
  }, output);
  return { output: built, unbuilt };
}

// Notes ({ text, step }) for the agent joined to an answer already decided.
function addNotes(event, output, notes) {
  if (refuses(output)) return output;
  return (notes || []).reduce((answer, note) => {
    try { return toAgent(event, note.text, note.step, answer); } catch { return answer; }
  }, output || {});
}

// The first line a hook's answer shows the owner that names no owner step, or null.
function ownerFault(output) {
  if (output?.systemMessage === undefined) return null;
  const known = line => Object.values(OWNER_STEPS).some(shape => shape.test(line));
  return String(output.systemMessage).split('\n').find(line => !known(line)) ?? null;
}

module.exports = Object.freeze({ OWNER_STEPS, addNotes, addOwnerLines, ownerFault, toAgent, toOwner });
