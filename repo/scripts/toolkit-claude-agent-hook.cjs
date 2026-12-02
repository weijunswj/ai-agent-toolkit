#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
// Decision modules load inside the guarded path: a missing or broken module becomes a
// handled deny, not a process crash that Claude Code treats as a non-blocking error.
const control = () => require('./toolkit-agent-control.cjs');
const nativeAdapter = () => require('./toolkit-v3-native-helper-adapter.cjs');
const governedRepo = () => require('./toolkit-governed-repo.cjs');
const helperPolicy = () => require('./toolkit-claude-helper-policy.cjs');
const agentRoute = () => require('./toolkit-claude-agent-route.cjs');

// Normal-folder refusal for an agent launched by a subagent. It lives here, not in a decision
// module, so the module-failure path can give the same plain reason.
const ONE_LAYER_DENIAL = Object.freeze({ hookSpecificOutput: Object.freeze({ hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: "Toolkit: a subagent can't start another agent (one layer only). Do the work in this subagent, or hand it back to the main session." }) });

// Claude Code runs this hook only for the Agent|Task matcher, so input that is not a JSON object,
// or names no tool, is an agent launch Toolkit cannot check. A Toolkit gate run refuses it;
// elsewhere it is left to Claude Code, as any main-session launch is.
const UNREADABLE_DENIAL = Object.freeze({ hookSpecificOutput: Object.freeze({ hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: 'Toolkit could not read this agent launch, so it cannot check it; do the work in this session.' }) });
const LAUNCHER_MARKERS = Object.freeze(['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256']);

function readInput() {
  try {
    const parsed = JSON.parse(fs.readFileSync(0, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

// The gate the session's brief declares (G0, G1, G2 or DESIGN_CHALLENGE), read as the gate route
// check reads it (toolkit-gate-route.cjs parseBrief and declaredGate): a first prompt's `Gate:` line
// naming a gate, with any `Route:` line, or inside a Projects spawn relay the note's Gate line alone.
// Desktop gate sessions a controller starts with start_session carry no launcher marker, only this
// brief (owner pick 1A on #1466). A brief that cannot be read declares nothing, so an unreadable
// transcript never turns a session into a gate run or out of one. A brief reader that cannot load, or
// loads with no exports (a 0-byte file mid-update), is a hook failure, not "no gate": only a file
// read error (one with an error code) reads as no brief; anything else throws, and the failure path decides.
function briefGate(input) {
  const file = typeof input?.transcript_path === 'string' ? input.transcript_path : '';
  if (!file) return null;
  const route = require('./toolkit-gate-route.cjs');
  try {
    return route.declaredGate(route.parseBrief(route.readTranscript(file, { brief: true, served: false }).brief));
  } catch (error) {
    if (typeof error?.code === 'string') return null;
    throw error;
  }
}

// The failure path's gate: the brief's, or, when the brief reader itself cannot load, UNKNOWN in a
// governed repository (whether this is a gate run cannot be told, and a gate run must refuse), so the
// launch is refused there. Accepted gap: if the governance reader is broken too, it stays an ask.
function failureGate(input) {
  try { return briefGate(input); } catch {
    try { return governedRepo().governedRepo(input?.cwd, process.env).governed ? 'UNKNOWN' : null; } catch { return null; }
  }
}

// A Toolkit gate run: a session a Toolkit launcher started, which sets a launcher marker, or one
// whose brief declares a gate. Only these get the gate-run helper policy (in a governed repository);
// in any other session the rules let the main session start subagents under the cost check.
function gateRun(environment = process.env, gate = null) {
  return LAUNCHER_MARKERS.some(name => Boolean(environment[name])) || Boolean(gate);
}

// The role the helper policy reads: a launcher's role, except that a brief declaring a G2 or a
// design challenge makes it a review session, which launches no helpers, whatever the marker says.
function gateRole(governance, gate) {
  return gate === 'G2' || gate === 'DESIGN_CHALLENGE' ? gate : governance.gate_role || gate || null;
}

function decision(input, options = {}) {
  const toolName = String(input.tool_name || input.toolName || '');
  if (!toolName) {
    const environment = options.environment || process.env;
    if (gateRun(environment)) return UNREADABLE_DENIAL;
    return (options.governance || governedRepo().governedRepo(input.cwd, environment)).governed && briefGate(input) ? UNREADABLE_DENIAL : {};
  }
  if (!/^(Agent|Task)$/.test(toolName)) return {};
  const taskPin = options.task_profile_sha256 || process.env.TOOLKIT_CLAUDE_TASK_PROFILE_SHA256;
  if (taskPin) {
    const task = require('./toolkit-claude-task-session.cjs');
    const root = options.root || process.env.AI_AGENT_TOOLKIT_CONTROL_ROOT;
    const authorityPins = options.authority_pins || {};
    const taskProfile = task.readPinnedTaskProfile(root, taskPin, authorityPins);
    const context = taskProfile.qualification_override ? options.context_observation || task.readPinnedContextObservation(root,
      options.context_report_sha256 || process.env.TOOLKIT_CLAUDE_CONTEXT_REPORT_SHA256) : undefined;
    return task.taskPrecheck(input, { profile: taskProfile, native_guard: {
      binding_path: process.env.TOOLKIT_NATIVE_HELPER_BINDING,
      binding_sha256: process.env.TOOLKIT_NATIVE_HELPER_BINDING_SHA256,
      ...options.native_guard
    }, authority_pins: authorityPins, context_observation: context,
      expected_launch_fingerprint: options.expected_launch_fingerprint || process.env.TOOLKIT_CLAUDE_LAUNCH_FINGERPRINT });
  }
  // Outside a Toolkit gate run only one layer applies, in a governed repository too: a subagent never
  // launches another unless the owner chose broader native behaviour outside governed repositories,
  // and a main-session launch goes through the cost check (toolkit-claude-agent-route.cjs): the
  // agent-cost-control skill first, then no prompt only for a launch strictly cheaper than the
  // caller, Claude Code's permission prompt otherwise. A missing or unreadable profile reads as root-only, so
  // the refusal stays. `agent_id` marks a subagent or teammate caller;
  // `agent_type` alone also appears in a main session started with --agent.
  const environment = options.environment || process.env;
  const governance = options.governance || governedRepo().governedRepo(input.cwd, environment);
  const { readProfile, TOPOLOGIES } = control();
  const gate = governance.governed ? briefGate(input) : null;
  if (!governance.governed || !gateRun(environment, gate)) {
    if (!input.agent_id) return agentRoute().costDecision(input, { environment, ...options.agent_route });
    return !governance.governed && readProfile('claude-code', options).topology === TOPOLOGIES.BROADER_NATIVE ? {} : ONE_LAYER_DENIAL;
  }
  // The pinned binding path applies only when a launcher bound this session to a helper route
  // (it sets TOOLKIT_NATIVE_HELPER_BINDING). Setup writes no binding, so without one a broader-native
  // profile gets the same gate-run helper policy as every other profile.
  const profile = readProfile('claude-code', options);
  const bindingPath = options.native_guard?.binding_path ?? environment.TOOLKIT_NATIVE_HELPER_BINDING;
  if (profile.topology === TOPOLOGIES.BROADER_NATIVE && bindingPath) return nativeAdapter().commandDecision(input, 'claude-code', {
    binding_path: bindingPath,
    binding_sha256: environment.TOOLKIT_NATIVE_HELPER_BINDING_SHA256,
    helper_identity: environment.TOOLKIT_NATIVE_HELPER_IDENTITY,
    ...options.native_guard
  });
  // Root-only, named-helpers, unconfigured and unbound broader-native profiles all get the gate-run
  // helper policy: leaves only, no helpers in G2, and only launches strictly cheaper than the lead.
  const { ClaudeGateHelperPolicy } = helperPolicy();
  return new ClaudeGateHelperPolicy({ environment, ...options.helper_policy }).decide(input, { ...governance, gate_role: gateRole(governance, gate) });
}

// Outside a gate run, a main-session launch the cost check could not decide goes to the person.
const COULD_NOT_CHECK_ASK = Object.freeze({ hookSpecificOutput: Object.freeze({ hookEventName: 'PreToolUse', permissionDecision: 'ask',
  permissionDecisionReason: "Toolkit could not tell this launch's route or this agent's own, so it cannot show the launch is cheaper. Allow only if you expect it to be." }) });

const CHECK_FAILED_DENIAL = Object.freeze({ hookSpecificOutput: Object.freeze({ hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: 'Toolkit could not check this helper launch safely; do the work in this session. If this repeats, run `setup toolkit` to repair the Toolkit plugin.' }) });

// After a decision failure, refuse only what a working hook could refuse: an Agent/Task call, or
// one whose tool name is unreadable, in a gate run (launcher-marked or brief-declared) or where a
// broken brief reader leaves that unknown in a governed repository (failureGate; governance is read
// only then, so a readable gate brief counts even where it would not); elsewhere a subagent's call
// gets the plain one-layer reason, since the profile that could lift it was not read, and a
// main-session call gets Claude Code's permission prompt, since the cost check could not show the
// launch is cheaper.
function outputAfterFailure(input) {
  const toolName = String(input?.tool_name || input?.toolName || '');
  if (toolName && !/^(Agent|Task)$/.test(toolName)) return {};
  if (gateRun(process.env, failureGate(input))) return toolName ? CHECK_FAILED_DENIAL : UNREADABLE_DENIAL;
  return input?.agent_id ? ONE_LAYER_DENIAL : toolName ? COULD_NOT_CHECK_ASK : {};
}

// Optional qualification evidence: when a launcher sets TOOLKIT_HOOK_DECISION_LOG to an
// absolute path, append one privacy-minimised line per decision (no prompt text).
function traceDecision(input, output) {
  const target = process.env.TOOLKIT_HOOK_DECISION_LOG;
  if (!target || !require('node:path').isAbsolute(target)) return;
  const args = input?.tool_input || {};
  const line = { at: new Date().toISOString(), host: 'claude-code', hook: 'PreToolUse', session_id: input?.session_id || null,
    tool_name: input?.tool_name || null, subagent_type: args.subagent_type ?? args.agent_type ?? null,
    requested_model: typeof args.model === 'string' ? args.model : null, caller_agent_id: input?.agent_id || null,
    decision: output?.hookSpecificOutput?.permissionDecision || 'none', reason: output?.hookSpecificOutput?.permissionDecisionReason || null };
  try { fs.appendFileSync(target, `${JSON.stringify(line)}\n`); } catch { /* tracing never changes the decision */ }
}

if (require.main === module) {
  const input = process.argv[2] === '--print-helper-definition' ? null : readInput();
  Promise.resolve().then(() => input === null
    ? nativeAdapter().renderNativeHelperDefinition('claude-code', process.argv[3], nativeAdapter().readNativeSelectionFromEnvironment()) : decision(input)).then(output => {
    if (input !== null) traceDecision(input, output);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  }).catch(() => {
    const output = input === null ? CHECK_FAILED_DENIAL : outputAfterFailure(input);
    if (input !== null) traceDecision(input, output);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  });
}

module.exports = { decision };
