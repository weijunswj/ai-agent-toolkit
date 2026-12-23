'use strict';

// How one hook process of the hook test pack ended (repo/scripts/toolkit-hook-pack.cjs), and whether what it left is
// an answer. A hook answers with nothing at all, or with one whole answer. Anything else is a hook that broke, which
// the host may run the call past, so the pack never reads it as "allow".

const { constants } = require('node:os');

const STOPPED = 'stopped at its timeout';
const CUT = 'its answer cut off';
const ERROR_TEXT = 'only an error text, no answer';
const UNKNOWN = 'no answer a host knows';
const LATE = 'it says its time ran out';

// The fields both hosts read in a hook's answer. Codex refuses an answer with any other, and Claude Code drops it.
const FIELDS = new Set(['continue', 'stopReason', 'suppressOutput', 'systemMessage', 'decision', 'reason', 'hookSpecificOutput']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const oneOf = (value, known) => value === undefined || known.includes(value);

// What is wrong with what a hook printed at exit code 0 or 2, or null for nothing or a whole answer.
function answerFault({ status, stdout, stderr }, event) {
  const text = stdout.trim();
  // A refusal by exit code 2 gives its reason on stderr; at exit code 0 a hook with nothing to say says nothing.
  if (!text) return status === 0 && stderr.trim() ? ERROR_TEXT : null;
  // A session start's plain text goes to the agent as it stands. Toolkit's own starts with its name and ends its last
  // line; one cut off exactly between two lines cannot be told from a whole one, so a row names the text it needs.
  if (event === 'SessionStart' && !/^[[{]/.test(text)) return !/^Toolkit\b/.test(text) ? ERROR_TEXT : stdout.endsWith('\n') ? null : CUT;
  let output;
  try { output = JSON.parse(text); } catch { return /^[[{]/.test(text) ? CUT : ERROR_TEXT; }
  const specific = isObject(output) ? output.hookSpecificOutput : undefined;
  return isObject(output) && Object.keys(output).every(key => FIELDS.has(key)) && oneOf(output.decision, ['block', 'approve'])
    && (specific === undefined || (isObject(specific) && oneOf(specific.permissionDecision, ['allow', 'deny', 'ask']))) ? null : UNKNOWN;
}

// The signal an exit code stands for, or undefined: a shell reports a hook ended by signal N as 128 + N, and Git Bash
// itself ended by one as N * 256.
const signalOf = status => Object.keys(constants.signals).find(name => status === 128 + constants.signals[name] || status === 256 * constants.signals[name]);

// How a hook failed, as the pack names it behind the hook's own name, or null when it gave an answer or had nothing to say.
function failureOf(result, event) {
  if (result.status === null) return result.signal ? `ended by signal ${result.signal}` : STOPPED;
  if (result.status === 0 || result.status === 2) { const fault = answerFault(result, event); return fault && `exit ${result.status}, ${fault}`; }
  const signal = signalOf(result.status);
  return signal ? `exit ${result.status}, as after signal ${signal}` : `exit ${result.status}`;
}
// Of the failures above: a crash of the hook's own, and an answer that is none. The rest came from outside the hook.
const crashed = how => /^exit \d+$/.test(how);
const brokenAnswer = how => [CUT, ERROR_TEXT, UNKNOWN].some(fault => how.endsWith(`, ${fault}`));

// Whether a hook says, in its refusal, its text or its error output, that time ran out: its own limit, a read's or
// another process's. A busy computer brings that on, so it says nothing of what the hook decides.
const TIME_RAN_OUT = /\bout of time\b|\btime(?:d)?[- ]?outs?\b|\btime limits?\b|\btoo slow for\b|\bnot (?:\S+ ){1,8}?(?:in time\b|in this check's time\b|within (?:its |the )?[\d.]+ ?(?:s|seconds?|minutes?|ms)\b)/i;
const ranOutOfTime = ({ stdout, stderr }) => TIME_RAN_OUT.test(`${stdout}\n${stderr}`);

module.exports = Object.freeze({ LATE, STOPPED, brokenAnswer, crashed, failureOf, ranOutOfTime });
