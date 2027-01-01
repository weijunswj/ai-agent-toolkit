#!/usr/bin/env node
'use strict';

// Claude Code gate launch check, on the desktop app's start_session tool. The failure it prevents: a
// controller starts a gate session (G0, G1, G2) whose brief lacks a valid Gate, Route or Assignment
// line, or whose launch call does not pin the route's model and effort, and the gate fails only at its
// first state-changing tool, or runs unchecked (23 November 2026: two G2 launches without Gate and
// Route lines were refused at their first effect and relaunched, and 13 G2 starts needed their effort
// raised by hand).
//
//   PreToolUse   refuses the start, naming the exact fix, when its brief declares a gate and
//                - its Route line is missing, malformed or off the stack-registry pin, read by
//                  checkBriefRoute in toolkit-gate-route.cjs, the same reader the started session's
//                  own route check uses, so a brief that passes here is one that session accepts;
//                - it has no `Assignment: <id>` line (the id `programme.cjs assign` recorded, which
//                  the session binds to) or `Assignment: none` for a gate outside a programme;
//                - it is a fork (a gate starts fresh, and a fork takes no pinned model or effort);
//                - the call's model is missing or not the pin's, or its effort is missing, above the
//                  pin, or below both the pin and this session's own effort.
//                A brief declares a gate with a `Gate:` line naming one, or by a title that starts
//                with G0, G1 or G2 (then a missing or unknown Gate line is refused); `Gate: none`
//                declares none. The brief is read as the started session reads its first prompt: the
//                background, then the prompt.
//   PostToolUse  after a gate start or proposal card, prints the next steps with the session id
//                filled in: when this session runs another model than the pin's, a get_session check
//                that the gate got the pin's model; when the start runs below the pin (a G0 or G2
//                from a controller at high, for their xhigh pins), a READY-only first turn, then
//                set_session_effort to the pin, then the go-ahead; and the record step
//                (`programme.cjs assign`) for the brief's assignment, whose session records itself (recordStart). start_session caps an effort
//                above the caller's own without an error, so a start that asks for more runs at the
//                caller's; with the caller's effort unknown, the steps say to read it first. For a gate
//                that starts at once, the last step parks its next gate in the same turn. The note
//                ends with one line (WAKE_LINE) on being woken for each gate, not only for the last.
//   PostToolUseFailure  after the app refused a start that waits for the owner's next message, tells the
//                controller to keep chained background work short until it starts and never to retry it
//                this turn (refusalContext in toolkit-claude-waiting-launches.cjs, which says where it
//                applies). Claude Code sends an MCP tool's error result here, not to PostToolUse.
//
// It reads only exact fields: the tool name, the title, the call's context, target, model and effort,
// and the brief's first Gate, Route, Route override, Review class and Assignment lines, never the
// rest of the brief's wording. A failure of the check itself lets the start through with a note
// to the agent that made the call, with what to do by hand (fail open): the started gate's own route check still refuses an off-pin session.
// Running out of time is not let through: after CHECK_MS a start whose title or brief declares a gate is refused, with
// that said (toolkit-claude-time-limit.cjs), and any other start goes ahead with the note. Where even this process was
// too slow to start, the app refuses the start at its own limit (`onFailure: "block"` in hooks.json, whose command line
// ends with `exit 0`, so that only time blocks). A plain retry works both ways.
//
// Accepted gaps: a start by proposal id alone carries no brief, so it is checked when the card is
// proposed, and an offer card's brief sent with its proposal id has only its lines checked (that call
// may carry no model or effort); a cloud start pins nothing in the call, so only its lines are checked; an assignment id
// is checked for shape, not looked up in the programme state; a brief that names no gate and has an
// ordinary title is not read.

const fs = require('node:fs');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };

const TOOL = /^mcp__ccd_session__start_session$/;
const TITLE_GATE = /^[ \t]*(?:\*\*)?G([012])\b/i;
const CLAUDE_MODEL = /^(?:opus|sonnet|haiku|fable)-\d/;
const PREFIX = 'Toolkit gate launch check: ';
// Counted from the process start: how long the launch check may take. The app stops this hook at 120 seconds.
const CHECK_MS = 60000;

// The failure it prevents: the app continues a controller's chat only once none of the sessions it
// started is working, so with two gates running the first result waits for the second (25 November 2026:
// 34 minutes). The turn-end check asks for one waiter for all of them (toolkit-claude-session-waiter.cjs), which
// sees sessions on this computer only, so the GitHub watch stays for the rest. That check runs only where Toolkit
// governance is on; elsewhere the host's idle notice does it, by a session's listed name (its id is refused).
const WAKE_LINE = 'While sessions on this computer are at work, the turn-end check gives one command to run in the background that wakes this chat when any of them returns: no watch per session. Where that check does not run (Toolkit governance off), ask for this session\'s idle notice once it is at work: SendMessage to the exact name ListAgents shows for it, never its local_ id, with notify_when_idle true and no message. For a cloud session or one on another computer, watch GitHub in the background for its verdict comment or pull request. The app continues this chat by itself only once no session it started is working.';

const gateRoute = () => require('./toolkit-gate-route.cjs');
const programmeCommand = args => require('./toolkit-user-state.cjs').programmeCommand(args);
const assignmentId = () => require('../../skills/github-program-reconciler/scripts/programme-state.cjs').ASSIGNMENT_ID;

// The host model id for a registry model: `opus-5.5` -> `claude-opus-5-5`; null for a model Claude
// Code cannot run.
function hostModel(model) {
  return CLAUDE_MODEL.test(model) ? `claude-${model.replace(/\./g, '-')}` : null;
}

// One `Route:` line per profile for a gate, for a refusal that names the fix.
function routeLines(registry, gate, { claudeOnly = false } = {}) {
  const route = gateRoute();
  const lines = [];
  for (const [profile, stack] of Object.entries(registry.profiles || {})) {
    const members = gate === 'G2' ? (stack.reviewers || []).map(entry => entry.reviewer_id) : [route.ROLE_MEMBER[gate]];
    for (const member of members) {
      const pin = route.pinFor(registry, profile, member);
      if (pin && (!claudeOnly || hostModel(pin.model))) lines.push(`\`Route: ${profile} ${member} ${pin.model}/${pin.effort}\``);
    }
  }
  return lines.join(' or ');
}

// Whether a start declares a gate, as launchCheck finds it, for the answer when that runs out of time. It reads the lines
// with the brief reader itself (toolkit-gate-brief.cjs, which loads at most the page reader), since any other test also refuses ordinary
// starts: "Investigate the slow page" holds the letters of a gate. Accepted gap: a brief that quotes a Projects relay
// counts with any line in it that names a gate, where launchCheck first works out which part is the brief.
function mayBeGate(input) {
  const { briefFields } = require('./toolkit-gate-brief.cjs');
  const call = input?.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  if (typeof call.prompt !== 'string' || !call.prompt.trim()) return false;
  const brief = `${call.context !== 'fork' && typeof call.background === 'string' ? call.background : ''}\n\n${call.prompt}`;
  const names = gate => typeof gate === 'string' && gate !== 'none';
  if (brief.includes('<relay') && brief.split(/\r?\n|<note>/).some(line => names(briefFields([line.trim()]).gate))) return true;
  const { gate } = briefFields(brief.split(/\r?\n/));
  return gate !== 'none' && (names(gate) || (typeof call.title === 'string' && TITLE_GATE.test(call.title)));
}

// The launch check's own time limit, with what is printed when it runs out; none where its module cannot load.
function checkLimit(input) {
  try {
    const { lateRefusal, lateText, timeLimit } = require('./toolkit-claude-time-limit.cjs');
    return timeLimit({ ms: CHECK_MS, answer: mayBeGate(input) ? lateRefusal('Toolkit gate launch check', CHECK_MS, { call: 'gate start', fine: 'the brief', again: 'start' })
      : `${JSON.stringify(failed('PreToolUse', lateText(CHECK_MS)))}\n` });
  } catch { return () => {}; }
}

const rank = effort => gateRoute().EFFORTS.indexOf(effort);
const deny = problem => ({ deny: `${PREFIX}${problem}` });

// The brief of one start_session call, and the lines of it that launchCheck reads and passed over as quoted.
function briefOf(call) {
  const background = call.context !== 'fork' && typeof call.background === 'string' ? call.background : '';
  const brief = gateRoute().parseBrief(background ? `${background}\n\n${call.prompt}` : call.prompt, { opening: false });
  return { ...brief, over: brief.quoted.filter(name => ['Gate', 'Route', 'Assignment'].includes(name)) };
}

// The launch decision for one start_session call: { gate: null } for a start that is not a gate
// brief, { deny } for one that must not start, or the gate's pinned launch.
function launchCheck(toolInput, { registry, callerEffort = null } = {}) {
  const route = gateRoute();
  const call = toolInput && typeof toolInput === 'object' ? toolInput : {};
  const prompt = typeof call.prompt === 'string' ? call.prompt : '';
  if (!prompt.trim()) return { gate: null };
  const fork = call.context === 'fork';
  const brief = briefOf(call);
  const titled = TITLE_GATE.exec(typeof call.title === 'string' ? call.title : '');
  if (brief.gate === 'none') return { gate: null };
  registry = registry || route.loadRegistry();
  if (brief.gate && brief.gate.unknown !== undefined) {
    if (!titled) return { gate: null };
    return deny(`the brief's Gate line "${brief.gate.unknown}" names no gate. Use one of \`Gate: G0\`, \`Gate: G1\`, \`Gate: G2\`, \`Gate: G2 recheck\`, \`Gate: delta review\` or \`Gate: design challenge\`, or \`Gate: none\` for a session that is not a gate.`);
  }
  if (!brief.gate) {
    if (!titled) return { gate: null };
    const named = `G${titled[1]}`;
    return deny(`the title names a ${named} but its brief has no \`Gate:\` line, so the started session would run unchecked. Add \`Gate: ${named}\`, its Route line (${routeLines(registry, named, { claudeOnly: true })}) and \`Assignment: <id>\`, or \`Gate: none\` if it is not a gate.`);
  }
  const gate = brief.gate;
  if (fork) return deny(`a ${gate} starts fresh (gate rules: fresh contexts), and a fork takes no pinned model or effort. Start it with context "fresh" and a background.`);
  const checked = route.checkBriefRoute(registry, gate, brief);
  if (checked.problem) return deny(brief.route ? checked.problem : `${checked.problem} For this ${gate}: ${routeLines(registry, gate, { claudeOnly: true })}.`);
  const { pin } = checked;
  const model = hostModel(pin.model);
  if (!model) return deny(`${pin.profile}/${pin.member} runs ${pin.model}, and ${pin.model} is not a Claude model, so a Claude Code session cannot run this ${gate}. Start it where that model runs, or name a Claude route: ${routeLines(registry, gate, { claudeOnly: true })}.`);
  let assignment = null;
  if (brief.assignment === null) return deny(`this ${gate} brief has no \`Assignment:\` line. Add \`Assignment: <id>\` naming the assignment the controller recorded with \`${programmeCommand(`assign --issue <n> --role ${gate} --assignment <id>`)}\` (the session binds to it), or \`Assignment: none\` for a gate outside a programme.`);
  const id = brief.assignment.replace(/[`*]/g, '').trim().split(/\s+/)[0] || '';
  if (id.toLowerCase() !== 'none') {
    if (!assignmentId().test(id)) return deny(`\`Assignment: ${brief.assignment}\` is not an assignment id (letters, digits, dot, dash or underscore, up to 60). Use \`Assignment: <id>\` or \`Assignment: none\`.`);
    assignment = id;
  }
  const caller = route.EFFORTS.includes(callerEffort) ? callerEffort : null;
  const launch = { gate, pin, assignment, effort: null, model, cloud: call.target === 'cloud', held: brief.held };
  // A cloud start takes no model or effort (the app ignores them there).
  if (launch.cloud) return launch;
  // An offer card's brief goes with its proposal id, which may carry no model or effort: its lines
  // are checked, and it starts at this session's effort.
  if (typeof call.proposal_id === 'string' && call.proposal_id) { launch.effort = caller; return launch; }
  const pinned = `${pin.profile}/${pin.member} is ${pin.model}/${pin.effort}`;
  if (typeof call.model !== 'string' || !call.model.trim()) return deny(`pass \`model: "${model}"\` in the launch call: a ${gate} runs on its pinned model (${pinned}), and an inherited model is not pinned.`);
  if (route.registryModel(call.model) !== route.registryModel(pin.model)) return deny(`the launch call asks for ${route.registryModel(call.model)}, but the ${pin.profile}/${pin.member} pin is ${pin.model}. Pass \`model: "${model}"\`.`);
  const want = caller && rank(caller) < rank(pin.effort) ? caller : pin.effort;
  const wantText = want === pin.effort ? `pass \`effort: "${want}"\`` : `pass \`effort: "${want}"\`, the highest this session can give, and raise it after the start`;
  if (!route.EFFORTS.includes(call.effort)) return deny(`${wantText} in the launch call: a ${gate} runs on its pinned effort (${pinned}), and an inherited effort is not pinned.`);
  if (rank(call.effort) > rank(pin.effort)) return deny(`the launch call's effort ${call.effort} is above its pin ${pin.model}/${pin.effort}; ${wantText}.`);
  // With the caller's effort unknown, a start below the pin may be its cap: the steps after it say how to raise it.
  if (caller && rank(call.effort) < rank(want)) return deny(`the launch call's effort ${call.effort} is below the ${pin.profile}/${pin.member} pin ${pin.model}/${pin.effort}; ${wantText}.`);
  // start_session takes an effort at or below this session's own and caps one above it without an
  // error (23 Nov: every G2 started at high with the pin's xhigh needed a raise), so such a start
  // runs at this session's effort.
  launch.effort = caller && rank(call.effort) > rank(caller) ? caller : call.effort;
  return launch;
}

// The model this session last ran on, from the newest assistant entry in its own transcript, or null.
function callerModel(input) {
  const file = input && typeof input.transcript_path === 'string' ? input.transcript_path : '';
  if (!file) return null;
  try { return gateRoute().readTranscript(file, { brief: false, served: true }).model || null; } catch { return null; }
}

function callerEffortOf(input, environment) {
  const level = input && input.effort && typeof input.effort === 'object' ? input.effort.level : null;
  return [level, environment.CLAUDE_EFFORT].find(value => typeof value === 'string' && value) || null;
}

// This check's own failure, as a note for the agent whose start it is: what was not done, and how to do it by
// hand. A note that cannot be built says nothing, never a hook error line.
const FAILED = Object.freeze({
  // The command is named in words when the helper that builds it is what broke.
  get assign() { try { return `\`${programmeCommand('assign --issue <n> --role <gate> --assignment <id>')}\``; } catch { return 'the programme script\'s assign command'; } },
  PreToolUse: ['the launch check could not run', 'The start goes ahead unchecked: compare the brief\'s Gate, Route and Assignment lines and the call\'s model and effort with the route\'s pin yourself, and confirm what it runs on with get_session. The started gate\'s own route check still applies.'],
  get PostToolUse() { return ['the next steps could not be worked out', `If this started a gate, do them by hand: read its effort with get_session, raise it to its Route line's with set_session_effort once its first turn ends, record its assignment (${this.assign}) if that has not run, then send the go-ahead.`]; },
  PostToolUseFailure: ['what to do about this refused start could not be worked out', 'Read the refusal itself: do not retry this turn a start the app holds for the owner\'s next message; fix any other cause and start it again.'],
});
function failed(event, error) {
  try {
    const [what, step] = FAILED[event];
    const why = String((error && error.message) || error).split('\n')[0].slice(0, 200);
    return require('./toolkit-claude-hook-route.cjs').toAgent(event, `${PREFIX}${what} (${why}).`, step);
  } catch { return {}; }
}

function preToolUse(input, { environment = process.env, registry } = {}) {
  if (!TOOL.test(String(input && input.tool_name || ''))) return {};
  try {
    const decision = launchCheck(input.tool_input, { registry, callerEffort: callerEffortOf(input, environment) });
    const { gate, over } = decision.deny || !decision.gate && input.tool_input?.prompt?.trim?.() ? briefOf(input.tool_input) : { over: [] };
    const said = over.length ? require('./toolkit-gate-brief.cjs').passedOver(over, 'this brief') : '';
    if (decision.deny) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${decision.deny}${said && ` Here ${said}.`}` } };
    return gate === null && over.includes('Gate') ? require('./toolkit-claude-hook-route.cjs').toAgent('PreToolUse', `${PREFIX}${said}, so this start was checked as no gate's and the started chat runs with no gate check.`, 'If it is to be a gate, stop it and start it again with its own lines outside the block; else carry on.') : {};
  } catch (error) { return failed('PreToolUse', error); }
}

// Governance that cannot be read here reads as off: the parking step is advice.
function governedHere(cwd, governanceState) {
  try { return typeof cwd === 'string' && require('./toolkit-claude-waiting-launches.cjs').governed(cwd, governanceState); } catch { return false; }
}

// Records a started gate's own session, or says why it does not (programme-gate-starts.cjs noteStart, #2366 row 4), in a
// repository whose governance is on; null where nothing here can be recorded. A cloud start names no session of this app.
// The start belongs to the programme of the folder its chat opens in: `root` is that one's checkout where it is not this
// chat's own, for the commands.
function recordStart(input, { assignment, cloud }, { environment, governanceState, starts }) {
  if (!assignment || cloud) return null;
  const { programmeOf } = require('./toolkit-claude-gate-starts.cjs');
  const [own, at] = [programmeOf(null, input.cwd, governanceState), programmeOf(input.tool_input, input.cwd, governanceState)];
  if (!own && !at) return null;
  const root = at && at.repository.toLowerCase() !== own?.repository.toLowerCase() ? at.root : null;
  return { ...require('../../skills/github-program-reconciler/scripts/programme-gate-starts.cjs').noteStart(input, { assignment, repository: at?.repository ?? null, root, environment, deps: starts }), root };
}

// The next steps after a gate start or proposal card, or {}. `starts` is where the start notes are kept and how the
// background write is started, for the tests.
function postToolUse(input, { environment = process.env, registry, governanceState, starts = {} } = {}) {
  if (!TOOL.test(String(input && input.tool_name || ''))) return {};
  try {
    const decision = launchCheck(input.tool_input, { registry, callerEffort: callerEffortOf(input, environment) });
    if (!decision.gate || decision.deny) return {};
    const result = JSON.stringify(input.tool_response === undefined ? '' : input.tool_response);
    const session = /session_id: (local_[A-Za-z0-9-]+)/.exec(result);
    const card = session ? null : /task_id: (task_[A-Za-z0-9_-]+)/.exec(result);
    if (!session && !card) return {};
    const id = session ? session[1] : '<its session id>';
    const { gate, pin, assignment } = decision;
    const record = session ? recordStart(input, decision, { environment, governanceState, starts }) : null;
    const steps = [];
    // The brief line that keeps a below-pin first turn quiet: with it the route check tells the session to
    // reply READY and wait; without it, to ask for a fresh launch.
    const firstTurn = decision.held ? 'its `First turn:` line holds it to READY' : `its brief has no \`${require('./toolkit-gate-brief.cjs').FIRST_TURN_LINE}\` line, so its route check tells it to ask for a fresh launch instead: put that line in every below-pin brief`;
    // The failure it prevents: start_session ignores a model above the caller's own without an error, so a
    // controller still on an older model (one started before a pin moved, such as Opus 5.5 to 5.6) may start
    // a gate on its own model, which that gate's route check then refuses.
    const own = session && !decision.cloud ? callerModel(input) : null;
    if (own && gateRoute().registryModel(own) !== gateRoute().registryModel(pin.model)) {
      steps.push(`this session runs ${gateRoute().registryModel(own)} and start_session may not start a session above its own model, so confirm with get_session that ${id} runs ${decision.model}; if it runs another, switch it with mcp__ccd_session_mgmt__set_session_model (session_id ${id}, model ${decision.model}) before the go-ahead.`);
    }
    if (decision.effort && rank(decision.effort) < rank(pin.effort)) {
      steps.push(`its first turn runs at ${decision.effort}, below its ${pin.model}/${pin.effort} pin (start_session cannot go above this session's own effort), so its route check refuses its tools until the raise: let that first turn end (${firstTurn}), then call mcp__ccd_session_mgmt__set_session_effort with session_id ${id} and effort ${pin.effort}, confirm it with get_session, and only then send it the go-ahead.`);
    } else if (!decision.effort && !decision.cloud) {
      steps.push(`this session's effort is unknown here, so read its effort with get_session; if it is below its ${pin.model}/${pin.effort} pin, let its first turn end (${firstTurn}), call mcp__ccd_session_mgmt__set_session_effort with session_id ${id} and effort ${pin.effort}, and only then send it the go-ahead.`);
    }
    if (assignment && ['G0', 'G1', 'G2'].includes(gate)) {
      if (record?.said === 'writing') steps.push(`its session is being recorded in the background for assignment ${assignment}, so no gate-session is needed. Should that write not land, the turn-end check lists it with the command.`);
      else if (record?.said === 'over') steps.push(`assignment ${assignment} is closed or over on this computer's record, so nothing records this session for it: give the work a new assignment, and name that chat on it (${record.args}).`);
      else {
        steps.push(`it binds to assignment ${assignment}, and bind refuses until that assignment is recorded: if \`${programmeCommand(`assign --issue <n> --role ${gate} --assignment ${assignment}${record?.root ? ` --repo-root ${quotedPath(record.root)}` : ''}`)}\` has not run yet, run it now${record?.said === 'noted' ? ` from this chat; that assign records this session too, so no gate-session is needed. If it ran where this computer does not see it, run \`${programmeCommand(record.args)}\`` : ''}.`);
        if (record?.said === 'by-hand') steps.push(`its session does NOT record itself (${record.why}): with the assignment recorded, and if this is the session that has it, run \`${programmeCommand(record.args)}\`.`);
      }
    }
    // The failure it prevents: in a later turn the app may refuse the next gate's start, and its work then waits.
    // Only where GitHub governance is on: elsewhere nothing asks for a parked gate or tells of its work.
    if (session && assignment && !decision.held && ['G0', 'G1', 'G2'].includes(gate) && governedHere(input.cwd, governanceState)) {
      const next = { G0: 'the build (unless a build or plan is parked already: the project keeps one, the next in lane order)', G1: 'its review (a LIGHT change has none)', G2: 'a recheck in case this one fails (none when this is a recheck)' }[gate];
      steps.push(`in this same turn, start ${next} beside it, parked: ${require('./toolkit-owed-parked-gates.cjs').PARK}. The app may refuse a start in a later turn, while a go-ahead is a message it allows in any.`);
    }
    if (!steps.length) return {};
    const head = session ? `Toolkit gate launch: ${gate} session ${id} started.` : `Toolkit gate launch: ${gate} card ${card[1]} is proposed; once it starts, take its session id from the linked sessions note.`;
    const text = `${head} ${steps.map((step, index) => `${index + 1}) ${step[0].toUpperCase()}${step.slice(1)}`).join(' ')} ${WAKE_LINE}`;
    return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } };
  } catch (error) { return failed('PostToolUse', error); }
}

// The controller's context after a refused start, or {}. Like postToolUse it never fails: a module an
// update left half-written gives the note above rather than a hook error line (#1467 row 74).
function postToolUseFailure(input, { environment = process.env } = {}) {
  if (!TOOL.test(String(input && input.tool_name || ''))) return {};
  try {
    const text = require('./toolkit-claude-waiting-launches.cjs').refusalContext(input, { environment });
    return text ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: text } } : {};
  } catch (error) { return failed('PostToolUseFailure', error); }
}

function main(argv = process.argv.slice(2), stdin = () => fs.readFileSync(0, 'utf8'), write = text => process.stdout.write(text)) {
  const at = argv.indexOf('--event');
  const event = at >= 0 ? argv[at + 1] : null;
  let input = null;
  try { const parsed = JSON.parse(stdin()); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed; } catch { /* said below */ }
  const mine = event === 'PreToolUse' && input && TOOL.test(String(input.tool_name || '')) ? checkLimit(input) : () => {};
  const output = !input ? failed(event, 'the call could not be read') : event === 'PreToolUse' ? preToolUse(input) : event === 'PostToolUse' ? postToolUse(input) : event === 'PostToolUseFailure' ? postToolUseFailure(input) : {};
  mine();
  write(`${JSON.stringify(output)}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ CHECK_MS, launchCheck, main, mayBeGate, postToolUse, postToolUseFailure, preToolUse });
