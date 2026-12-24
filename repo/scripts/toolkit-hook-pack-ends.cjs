'use strict';

// How one hook process of the hook test pack ended (repo/scripts/toolkit-hook-pack.cjs), and whether what it left is
// an answer. A hook answers with nothing at all, or with one whole answer. Anything else is a hook that broke, which
// the host may run the call past, so the pack never reads it as "allow".

const path = require('node:path');

const S = String.raw;
const STOPPED = 'stopped at its timeout';
const CUT = 'its answer cut off';
const ERROR_TEXT = 'only an error text, no answer';
const UNKNOWN = 'no answer this host knows';
const NO_REASON = 'a refusal with no reason';
const OTHER_EVENT = 'an answer under another event\'s name';
const NO_TEXT = 'a refusal with nothing on its error output';
const LATE = 'it says this computer ran out of time or memory';
const UNSAID = 'its check failed without saying why, as one short of memory does';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string';
const isFlag = value => typeof value === 'boolean';
const among = (...known) => value => known.includes(value);
// The fields of an answer, each with the values every host takes. Past any other field or value a host drops the field
// or the whole answer, and may run the call.
const FIELDS = { continue: isFlag, stopReason: isText, suppressOutput: isFlag, systemMessage: isText, decision: among('block', 'approve'), reason: isText, hookSpecificOutput: isObject };
const EVENT_FIELDS = {
  PreToolUse: { permissionDecision: among('allow', 'deny', 'ask'), permissionDecisionReason: isText, updatedInput: isObject, additionalContext: isText },
  PermissionDenied: { retry: isFlag },
};
const holdsOnly = (value, fields) => Object.entries(value).every(([key, held]) => Object.hasOwn(fields, key) && fields[key](held));
const knows = (output, event) => isObject(output) && holdsOnly(output, FIELDS) && (output.hookSpecificOutput === undefined
  || (output.hookSpecificOutput.hookEventName === event && holdsOnly(output.hookSpecificOutput, { hookEventName: isText, ...(EVENT_FIELDS[event] || { additionalContext: isText }) })));
const gaveNoReason = ({ decision, reason, hookSpecificOutput: own = {} }) => (decision === 'block' && !reason?.trim())
  || (own.permissionDecision === 'deny' && !own.permissionDecisionReason?.trim());
const parses = text => { try { JSON.parse(text); return true; } catch { return false; } };
// What a host reads its own way: { trimmed(stdout), refuses(output, event), actsOnName(event name) }, from the host's own file.
const readingOf = host => require(path.join(__dirname, `toolkit-${host}-hook-answers.cjs`));

// The one reading of what a hook printed, as its host reads it: { output, fault }. `output` is the answer as an object,
// or null; `fault` is what makes it no whole answer, or null, and stands whatever decision the answer carries.
function readAnswer(host, event, { status, stdout, stderr }) {
  const reading = readingOf(host);
  const text = reading.trimmed(stdout);
  let printed, whole = true;
  try { printed = JSON.parse(text); } catch { whole = false; }
  const output = isObject(printed) ? printed : null;
  const fault = () => {
    // At exit code 0 a hook with nothing to say says nothing.
    if (!text) return status === 0 && stderr.trim() ? ERROR_TEXT : null;
    // A session start's plain text goes to the agent as it stands. Toolkit's own starts with its name and ends its last
    // line; one cut off exactly between two lines cannot be told from a whole one, so a row names the text it needs.
    // Codex reads nothing behind a byte-order mark, so a whole answer there is one it does not know, and half of one is
    // cut off like any other.
    const bare = text.replace(/^\uFEFF/, '');
    if (event === 'SessionStart' && !/^[[{]/.test(bare)) return !/^Toolkit\b/.test(text) ? ERROR_TEXT : stdout.endsWith('\n') ? null : CUT;
    if (!/^[[{]/.test(bare)) return ERROR_TEXT;
    if (!whole) return bare !== text && parses(bare) ? UNKNOWN : CUT;
    const taken = answer => knows(answer, event) && !reading.refuses(answer, event);
    if (taken(output)) return gaveNoReason(output) ? NO_REASON : null;
    const own = output?.hookSpecificOutput;
    const renamed = isObject(own) && reading.actsOnName(own.hookEventName) ? { ...output, hookSpecificOutput: { ...own, hookEventName: event } } : null;
    return renamed && taken(renamed) && !gaveNoReason(renamed) ? OTHER_EVENT : UNKNOWN;
  };
  // A refusal by exit code 2 gives its reason on stderr. Without one a host may run the call.
  return { output, fault: fault() || (status === 2 && !stderr.trim() ? NO_TEXT : null) };
}

// The signal an exit code stands for, or undefined: a shell reports a hook ended by signal N as 128 + N, and Git Bash
// itself ended by one as N * 256. The numbers are the shells' own, the same on both systems; Node names fewer on
// Windows, where it also ends itself with 134 when its memory runs out.
const SIGNALS = { 1: 'SIGHUP', 2: 'SIGINT', 3: 'SIGQUIT', 4: 'SIGILL', 5: 'SIGTRAP', 6: 'SIGABRT', 7: 'SIGBUS', 8: 'SIGFPE', 9: 'SIGKILL', 11: 'SIGSEGV', 13: 'SIGPIPE', 14: 'SIGALRM', 15: 'SIGTERM' };
const signalOf = status => SIGNALS[status - 128] || SIGNALS[status / 256];
// Windows ends a program it cannot go on with, for want of memory too, by a status with its two highest bits set.
const endedByWindows = status => status >= 0xC0000000;

// A command that ends `; exit 0 # <words>` hides its hook's exit code (hook-design.md), so Node's own crash text tells it.
const hidCrash = (result, command) => /"; exit 0 # /.test(command) && !result.stdout.trim() && /^Node\.js v\d/m.test(result.stderr) && !ranOut(result);
const HIDDEN = 'exit 0, hiding its own error';
// How a hook failed, as the pack names it behind the hook's own name, or null when it gave an answer or had nothing to say.
function failureOf(result, event, host, command = '') {
  if (result.status === null) return result.signal ? `ended by signal ${result.signal}` : STOPPED;
  if (result.status === 0 && hidCrash(result, command)) return HIDDEN;
  if (result.status === 0 || result.status === 2) { const { fault } = readAnswer(host, event, result); return fault && `exit ${result.status}, ${fault}`; }
  const signal = signalOf(result.status);
  return `exit ${result.status}${signal ? `, as after signal ${signal}` : endedByWindows(result.status) ? ', ended by Windows' : ''}`;
}
// Of the failures above: a crash of the hook's own, and an answer that is none. The rest came from outside the hook.
const crashed = how => how === HIDDEN || /^exit \d+$/.test(how);
const brokenAnswer = how => [CUT, ERROR_TEXT, UNKNOWN, OTHER_EVENT, NO_REASON, NO_TEXT].some(fault => how.endsWith(`, ${fault}`));
// A whole answer from a hook that ended well, which its host refuses. Only the hook's own code makes one: a computer
// short of time or memory cuts an answer off, or loses it.
const refusedByHost = how => [UNKNOWN, NO_REASON].some(fault => how === `exit 0, ${fault}`);

// Whether a hook says, in its refusal, its text or its error output, that time or memory ran out: its own, a read's or
// another program's. A busy computer brings that on, so it says nothing of what the hook decides. These are the words
// Toolkit's own scripts use, and the ones Node, git and gh print (toolkit-hook-pack-ends.test.cjs reads them there).
const RAN_OUT = new RegExp([
  'out of (?:\\S+ ){0,3}?(?:time|memory|seconds)\\b', 'time(?:d)?[-_ ]?outs?(?!side)', '\\btime limits?\\b', '\\b(?:time|hook|lookup) budget\\b', '\\btoo slow\\b', '\\btime (?:is|was) up\\b', '\\bno time left\\b',
  '\\bdeadline (?:\\S+ )?(?:passed|expired|exceeded)\\b', '\\b(?:passed|exceeded) (?:its|the) (?:\\S+ ){0,2}deadline\\b', '\\bt(?:ook|akes?) (?:too long|(?:(?:longer|more) than|over) [\\d.]+ ?(?:s|seconds?|minutes?|ms))\\b',
  '\\bnot (?:\\S+ ){1,8}?(?:in (?:\\S+ ){0,3}?time\\b|(?:with)?in (?:its |the )?[\\d.]+ ?(?:s|seconds?|minutes?|ms)\\b)', '\\bstill (?:\\S+ ){1,8}?after [\\d.]+ ?(?:s|seconds?|minutes?|ms)\\b',
  '\\bbusy\\b', '\\b(?:ENOMEM|EAGAIN|EMFILE|ENFILE)\\b', 'allocation failed',
].join('|'), 'i');
// What Node prints of a crash beside its message: the line of code it came from, under its file and over a mark, and
// the stack lines, which name Node's timers ("Timeout._onTimeout"). Code and names say nothing of time running out.
const CRASH_CODE = /^\S.*:\d+\r?\n.*\r?\n[ \t]*\^+[ \t]*$/gm;
const STACK_LINE = /^[ \t]+at .*(?::\d+:\d+\)?|\((?:<anonymous>|native|index \d+)\))(?: \{)?$/gm;
// A quoted command that starts with the program `timeout` gives that command a time. Only the program and its number are
// left out, so what the quote says behind them still counts; "timeout 30 seconds" and "timeout 30 exceeded" are no command.
const TIMEOUT_COMMAND = /`timeout \d+(?:\.\d+)?[smhd]? (?!(?:m?s|secs?|seconds?|mins?|minutes?|milliseconds?|exceeded|expired|reached|passed|elapsed|hit|was|is|ended)\b)(?=[\w./~"'$-][^`]*`)/g;
// What a refusal quotes of the call or of the code it read is no word of the hook's: the program a merge runs through
// (wrappedMerge in toolkit-merge-hold.cjs), a line the merge scope check cannot follow (toolkit-hook-graph.cjs) and a
// file's name.
const QUOTED = [
  /(?<=\bruns `[^`]{1,40}` through `)[^`]{1,43}(?=`)/g,
  /(?<=\bthe hook load graph could not be followed: )[^\s:]+: .{1,600}? cannot be followed and dynamic_\w+ does not declare it/g,
  /(?<![\w./\\-])[\w./\\-]+\.(?:[cm]?js|json|exe|ps1|sh|py|md|ya?ml)\b/g,
];
// The push check's advice under every refusal of a push it could not check (UNCHECKED_WAY in toolkit-attribution-guard.cjs),
// left out where it stands behind a cause, which speaks for itself.
const PUSH_ADVICE = /(?<=\), so it refused it\. Fix that cause, then retry: )for a check that took too long or read too much,/g;
// A check Toolkit could not make, by the cause it names. A check that is a program of its own, or its git, fails for want
// of memory without a word of it, so only these causes are known to be something else: git is not there, no base branch,
// too much to read, a mistake in the code, and a check that could not load in the hook's own process, which a lack of
// memory ends instead.
const KNOWN_CAUSE = [
  'git was not found', 'no base branch was found on origin', S`git wrote more than \d+ MB, more than the check reads`,
  S`(?:git could not run|the check could not start) \(ENOENT\)`, S`the check failed \((?:Type|Reference|Syntax)Error\)`,
].join('|');
const UNSAID_CAUSE = new RegExp(S`\bToolkit could not check this [\w, ]{1,90} \((?!(?:${KNOWN_CAUSE})\), so it|the check could not load\), so it refused it\. Retry it;)|\bthe hook load graph could not be followed: git [\w-]+ failed\b`);
// A line break is two characters inside an answer, and may fall between any two words.
const wordsOf = ({ stdout, stderr }) => `${stdout}\n${stderr.replace(CRASH_CODE, '').replace(STACK_LINE, '')}`.replace(/\\[nrt]|\s+/g, ' ');
const ranOut = result => RAN_OUT.test([...QUOTED, PUSH_ADVICE].reduce((text, part) => text.replace(part, ''), wordsOf(result).replace(TIMEOUT_COMMAND, '`')));
// Why a hook's words are no sure sign of what it decides: time or memory ran out, or may have. Null when they are one.
const whyUnsure = result => (ranOut(result) ? LATE : UNSAID_CAUSE.test(wordsOf(result)) ? UNSAID : null);

module.exports = Object.freeze({ LATE, STOPPED, UNSAID, brokenAnswer, crashed, failureOf, ranOut, readAnswer, refusedByHost, whyUnsure });
