'use strict';

// Claude Code helper policy for Toolkit gate runs. Only the main session (the G0 or G1 lead) may
// launch a helper, and G2 and design challenge sessions launch none. A helper may be any agent: it
// runs only when strictly cheaper than the lead (toolkit-claude-agent-route.cjs), and is refused
// otherwise, never asked, so an unattended gate never waits on an approval (owner decisions on
// #1466). There are no Toolkit helper presets any more: a launch named toolkit-g0-helper or
// toolkit-g1-helper is decided like any other agent. An allowed launch returns no hook decision, so
// Claude Code's own permissions still apply.

const path = require('node:path');

const agentRoute = () => require('./toolkit-claude-agent-route.cjs');
const TRANSITION_FIELDS = Object.freeze(['resume', 'fork', 'fork_context', 'fork_turns', 'session_id', 'sessionID']);

// Values that leave a Claude Code on/off variable off.
const OFF_VALUES = new Set(['0', 'false', 'no', 'off']);

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Toolkit: ${reason}` } };
}

// A resumed or forked agent keeps the route it already has, so a gate helper launch is always a fresh
// session: any transition field is refused before the cost check, whatever model the launch names.
// The qualification task session's precheck uses the same check.
function transitionDenial(input) {
  const args = input && input.tool_input && typeof input.tool_input === 'object' && !Array.isArray(input.tool_input) ? input.tool_input : {};
  const transition = TRANSITION_FIELDS.filter(field => Object.hasOwn(args, field));
  return transition.length ? deny(`helper launches cannot resume or fork a session (${transition.join(', ')}); launch a fresh helper.`) : null;
}

// The managed settings directory per platform (Claude Code managed settings docs).
function managedSettingsDirectory(platform = process.platform) {
  return platform === 'win32' ? 'C:\\Program Files\\ClaudeCode'
    : platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code';
}

// Managed agents live in the managed directory's `.claude/agents` and outrank every other file location.
function managedAgentsDirectory(platform = process.platform) {
  return (platform === 'win32' ? path.win32 : path.posix).join(managedSettingsDirectory(platform), '.claude', 'agents');
}

class ClaudeGateHelperPolicy {
  #environment; #managedDirectory;
  constructor({ environment = process.env, managedAgentsDirectory: managed = managedAgentsDirectory() } = {}) {
    this.#environment = environment || {};
    this.#managedDirectory = managed;
  }

  decide(input, governance) {
    // `agent_id` marks a subagent or teammate caller. `agent_type` alone also comes from a
    // main session started with --agent, which is the lead, not a helper.
    if (input.agent_id) return deny('a helper cannot launch another agent. Only the main session launches helpers.');
    if (governance.gate_role === 'G2') return deny('G2 review sessions launch no helpers; do the review in this session.');
    if (governance.gate_role === 'DESIGN_CHALLENGE') return deny('design challenge sessions launch no helpers; do the challenge in this session.');
    return transitionDenial(input) || agentRoute().gateCostDecision(input, { environment: this.#environment, managedAgentsDirectory: this.#managedDirectory });
  }
}

module.exports = Object.freeze({ ClaudeGateHelperPolicy, OFF_VALUES, managedAgentsDirectory, managedSettingsDirectory, transitionDenial });
