'use strict';

// The lines of a gate brief (its Gate, Route, Assignment, Job, Agent UAT and Review class lines) and the
// gate they declare, read the same way on every host. The gate route check (toolkit-gate-route.cjs) finds
// the brief in its host's opening message and reads it here; Codex's session start
// (toolkit-codex-session-start.cjs) reads its chat's opening prompt here, so a Codex gate chat no one
// marked or recorded is still known as one. It loads only the reader of a page, for a text with such a
// line, and never reads a file.

const LINE = name => new RegExp(`^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*)?${name}:(?:\\*\\*)?[ \\t]*(.*?)[ \\t]*$`, 'i');

// For each line of a text, whether it is quoted for certain: drawn as code, or not drawn at all. A line the page reader is not
// sure of, and every line where it cannot run, is the text's own: a brief's own line passed over is a check not made.
function quotedLines(lines) {
  try {
    return require('../../skills/github-program-reconciler/scripts/github-page.cjs').readPage(lines.map(line => line.replaceAll('\r', ' ')).join('\n')).lines.map(line => line.sure && (line.kind === 'code' || line.hidden));
  } catch { return []; }
}

// The lines of a relay's note, without the six blanks the host may set each in by (every set-in opening of 3,945 was such a note,
// by six). Set in by more, or by less, all of it is a block of code its writer quoted.
function noteLines(note) {
  const lines = note.split(/\r?\n/), inset = Math.min(...lines.filter(line => line.trim()).map(line => line.search(/[^ ]/)));
  return inset === 6 ? lines.map(line => line.slice(6)) : lines;
}

// The brief's fields from its lines, each from the first such line that is not quoted for certain: an old brief in a code block
// once tied a chat to its job. `quoted` names each field whose first line was passed over so, whatever other one the brief has:
// that one may be the chat's order, so the chat is told (passedOver). One exception, Gate: the first Gate line
// that names a gate (or none) wins over an earlier one that names nothing, so a note above the brief
// such as "Gate: please check" never hides the brief's own Gate line.
function briefFields(lines) {
  const out = { gate: null, route: null, override: null, assignment: null, job: null, jobs: [], task: null, agentUat: null, wording: false, held: false, quoted: [] };
  let quoted = null;
  const all = name => {
    const found = lines.map((line, at) => [at, LINE(name).exec(line)?.[1]]).filter(([, value]) => value !== undefined);
    if (found.length) quoted ??= quotedLines(lines);
    if (found.length && quoted[found[0][0]] && !name.startsWith('`')) out.quoted.push(name);
    return found.filter(([at]) => !quoted[at]).map(([, value]) => value);
  };
  const first = name => all(name)[0] ?? null;
  const gates = all('Gate').map(gate => {
    const match = /^(g0|g1|g2 recheck|g2|delta review|delta g2|recheck|design challenge|none)\b/.exec(gate.toLowerCase().replace(/[`*]/g, '').trim());
    return !match ? { unknown: gate } : match[1] === 'g0' ? 'G0' : match[1] === 'g1' ? 'G1' : match[1] === 'design challenge' ? 'DESIGN_CHALLENGE' : match[1] === 'none' ? 'none' : 'G2';
  });
  if (gates.length) out.gate = gates.find(gate => typeof gate === 'string') ?? gates[0];
  const route = first('Route');
  if (route !== null) {
    const match = /^`?([a-z0-9-]+) ([A-Za-z0-9_-]+) ([A-Za-z0-9._-]+)\/(low|medium|high|xhigh|max)`?$/.exec(route);
    out.route = match ? { profile: match[1], member: match[2], model: match[3], effort: match[4] } : { malformed: route };
  }
  const reviewClass = first('Review class');
  out.wording = reviewClass !== null && reviewClass.toLowerCase().replace(/[`*]/g, '').trim() === 'wording-only';
  out.override = first('Route override');
  out.assignment = first('Assignment');
  // The job this gate chat is for (toolkit-gate-chats.cjs parseJob reads it default-deny).
  // `jobs` holds each, for the pull request a go-ahead names; one in ticks counts there, behind the others.
  const jobs = all('Job');
  out.job = jobs[0] ?? null;
  out.jobs = [...jobs, ...all('`Job')];
  out.task = first('task');
  // The task an agent UAT start is for (#1430 S4): the first `Agent UAT:` line, read default-deny as
  // `#<n>` with an optional ` at <full head SHA>`; anything else is no task.
  const agentUat = /^#([1-9]\d{0,8})(?: at ([0-9a-f]{40}))?$/.exec(String(first('Agent UAT') ?? '').replace(/`/g, ''));
  out.agentUat = agentUat ? { issue: Number(agentUat[1]), head: agentUat[2] || null } : null;
  // The `First turn:` line (FIRST_TURN_LINE) holds the started session at its first turn when it names READY, in capitals,
  // whatever else it says. The owed check (toolkit-owed-check-hook.cjs) owes a held gate's record only after its go-ahead; the
  // route check (toolkit-gate-route.cjs) tells a held gate started below its pin to reply READY and wait.
  out.held = /\bREADY\b/.test(first('First turn') ?? '');
  return out;
}

// What a chat is told of the fields `names` whose first line was passed over as quoted.
const passedOver = (names, where = 'this chat\'s brief') => `the first ${names.map(name => `\`${name}:\``).join(', ').replace(/, ([^,]*)$/, ' and $1')} ${names.length > 1 ? 'lines' : 'line'} of ${where} ${names.length > 1 ? 'stand' : 'stands'} in a code block or a comment, where none counts`;

// The gate a parsed brief declares (G0, G1, G2 or DESIGN_CHALLENGE), or null.
function declaredGate(brief) {
  // A Gate line that names no gate (an owner's "Gate: please check" in a first message) declares
  // nothing: refusing it would stop every tool of an ordinary session. Its verdicts stamp UNVERIFIED.
  if (!brief.gate || brief.gate === 'none' || brief.gate.unknown !== undefined) return null;
  // Outside a Projects spawn relay, a first prompt declares a gate only with both lines, so an
  // owner's own first message that happens to start a line with "Gate:" stops nothing.
  return brief.relay || brief.route ? brief.gate : null;
}

// The line a controller writes in a brief that starts below its pin (host contract, Parked reviewer).
const FIRST_TURN_LINE = 'First turn: reply only READY, then stop. The controller sends the go-ahead.';

// Whether a message gives the chat it goes to work: it has an Assignment or a Job line, as every go-ahead and fix order does.
const givesJob = message => (({ assignment, job }) => assignment !== null || job !== null)(briefFields(String(message || '').split(/\r?\n/)));

module.exports = Object.freeze({ FIRST_TURN_LINE, briefFields, declaredGate, givesJob, noteLines, passedOver, quotedLines });
