'use strict';
require('./toolkit-test-temp-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const hook = require('../scripts/toolkit-claude-agent-hook.cjs');
const control = require('../scripts/toolkit-agent-control.cjs');
const { governedRepo } = require('../scripts/toolkit-governed-repo.cjs');
const { managedAgentsDirectory } = require('../scripts/toolkit-claude-helper-policy.cjs');
const { governedHome, makeGoverned, recordAbsent } = require('./toolkit-governed-fixture-support.cjs');

function scratch(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-helper-policy-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A governed repository, an empty Claude config agents folder, an empty control root and
// the lead's transcript (it read agent-cost-control and serves on Opus high) for calls outside a gate
// run, and a fresh gate lead transcript for each call in one.
// `environment` is a Toolkit gate run (a launcher marker, a G1 lead), the only session the helper-route
// policy applies to; `open` is any other session.
function fixture(t) {
  const dir = scratch(t);
  const repo = path.join(dir, 'repo'), plain = path.join(dir, 'plain'), configDir = path.join(dir, 'claude'), controlRoot = path.join(dir, 'control');
  for (const r of [repo, plain]) fs.mkdirSync(path.join(r, '.git'), { recursive: true });
  makeGoverned(repo, 'helper-policy');
  fs.writeFileSync(path.join(plain, 'AGENTS.md'), '# Project rules\n');
  fs.mkdirSync(path.join(configDir, 'agents'), { recursive: true });
  const transcript = path.join(dir, 'lead.jsonl');
  fs.writeFileSync(transcript, [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 't', name: 'Skill', input: { skill: 'agent-cost-control' } }] }, effort: 'high' },
    { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }] }, effort: 'high' }].map(entry => JSON.stringify(entry)).join('\n') + '\n');
  // A gate run's lead (Opus high on its brief's route), written fresh for each call so it is never
  // older than a helper file a test rewrote; a call that names its own transcript keeps it.
  let leads = 0;
  const gateLead = () => {
    const file = path.join(dir, `gate-lead-${leads += 1}.jsonl`);
    fs.writeFileSync(file, [{ type: 'user', message: { role: 'user', content: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n\nBuild it.' } },
      { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }] }, effort: 'high' }].map(entry => JSON.stringify(entry)).join('\n') + '\n');
    return file;
  };
  const open = { CLAUDE_CONFIG_DIR: configDir };
  const environment = { ...open, TOOLKIT_GATE_ROLE: 'G1' };
  const decide = (input, env = environment) => hook.decision({ tool_name: 'Agent', hook_event_name: 'PreToolUse', cwd: repo, transcript_path: env.TOOLKIT_GATE_ROLE ? gateLead() : transcript, ...input },
    { root: controlRoot, environment: env, helper_policy: {} });
  return { dir, repo, plain, configDir, controlRoot, environment, open, decide, gateLead };
}

const denied = output => output?.hookSpecificOutput?.permissionDecision === 'deny';
const reason = output => output.hookSpecificOutput.permissionDecisionReason;

test('the governed-repo predicate walks to the first .git and follows the governance state, or a launcher marker', t => {
  const dir = scratch(t);
  assert.equal(governedRepo(dir, {}).governed, false, 'no git root');
  assert.equal(governedRepo(dir, { TOOLKIT_GATE_ROLE: 'G1' }).reason, 'launcher-marker');
  const managed = makeGoverned(path.join(dir, 'managed'), 'predicate');
  fs.mkdirSync(path.join(managed, 'src', 'deep'), { recursive: true });
  assert.equal(governedRepo(path.join(managed, 'src', 'deep'), {}).reason, 'governance-enabled');
  // Only the merged binding decides: removing the working tree's copy changes nothing.
  fs.rmSync(path.join(managed, '.github'), { recursive: true });
  assert.equal(governedRepo(managed, {}).reason, 'governance-enabled');
  // A missing observation cannot supply governance authority.
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const bindingCache = require('../scripts/toolkit-governance-binding.cjs');
  fs.rmSync(bindingCache.cacheFileFor(governance.userStateDirectory({ userHome: governedHome(), testOnly: true }), governance.readIdentity(managed).repository_id));
  assert.deepEqual([governedRepo(managed, {}).governed, governedRepo(managed, {}).reason], [false, 'governance-unavailable']);
  // Confirmed absence on the default branch asks the repository owner.
  const unasked = makeGoverned(path.join(dir, 'unasked'), 'predicate-unasked', { enable: false });
  recordAbsent(unasked);
  assert.deepEqual([governedRepo(unasked, {}).governed, governedRepo(unasked, {}).reason], [false, 'governance-undecided']);
  // Declined: the block is ignored.
  const registryPath = path.join(dir, 'state', 'repository-governance.v1.json');
  const declined = makeGoverned(path.join(dir, 'declined'), 'predicate-declined', { enable: false });
  const childProcess = require('node:child_process');
  childProcess.execFileSync('git', ['-C', declined, 'init', '--quiet']);
  const options = { registryPath, testOnly: true };
  require('./support/governance-observations.cjs').seedMerged(declined, 'disable', { registryOptions: options });
  assert.equal(governedRepo(declined, {}, { registryOptions: options }).reason, 'governance-disabled');
  // A nested repository (here a worktree-style `.git` file) stops the walk before the managed parent.
  const nested = path.join(managed, 'vendor', 'lib');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, '.git'), 'gitdir: ../../.git/worktrees/lib\n');
  const inner = governedRepo(nested, {});
  assert.equal(inner.governed, false); assert.equal(inner.root, nested);
  assert.equal(governedRepo(ROOT, {}).governed, false, 'the Toolkit checkout is asked like any other repository');
});

const NOT_CHEAPER = /not cheaper than this agent's opus-5\.5\/high/;
const GATE_REFUSED = /in a gate run a helper must be/;

test('outside a gate run a main-session launch runs with no prompt only when cheaper than the lead, in a governed repository too; others ask', t => {
  const f = fixture(t);
  for (const cwd of [f.plain, f.dir, f.repo]) {
    for (const tool_input of [{ subagent_type: 'general-purpose', model: 'haiku' }, { model: 'sonnet' }, { subagent_type: 'Explore', model: 'haiku', effort: 'low' }]) {
      assert.deepEqual(f.decide({ cwd, tool_input }, f.open), {}, `${cwd} ${JSON.stringify(tool_input)}`);
      assert.deepEqual(f.decide({ cwd, tool_name: 'Task', tool_input }, f.open), {}, `${cwd} Task ${JSON.stringify(tool_input)}`);
    }
    for (const tool_input of [{ subagent_type: 'general-purpose' }, {}, { subagent_type: 'Explore' }, { subagent_type: 'Explore', model: 'opus' }]) {
      for (const tool_name of ['Agent', 'Task']) {
        const output = f.decide({ cwd, tool_name, tool_input }, f.open);
        assert.equal(output.hookSpecificOutput.permissionDecision, 'ask', `${cwd} ${tool_name} ${JSON.stringify(tool_input)}`);
        assert.match(reason(output), NOT_CHEAPER);
      }
    }
    // A main session started with --agent carries agent_type but no agent_id; it is still the main session.
    assert.deepEqual(f.decide({ cwd, agent_type: 'security-reviewer', tool_input: { subagent_type: 'Explore', model: 'haiku' } }, f.open), {}, `${cwd} --agent main session`);
    assert.match(reason(f.decide({ cwd, agent_type: 'security-reviewer', tool_input: { subagent_type: 'Explore' } }, f.open)), NOT_CHEAPER, `${cwd} --agent main session, no model`);
  }
  // The same launch in a gate run there gets the helper-route policy.
  assert.match(reason(f.decide({ tool_input: { subagent_type: 'Explore' } })), GATE_REFUSED);
  assert.deepEqual(hook.decision({ tool_name: 'Read', cwd: f.repo }, { root: f.controlRoot, environment: f.environment }), {});
});

const COULD_NOT_CHECK = /Toolkit could not tell this launch's route or this agent's own, so it cannot show the launch is cheaper/;
const asked = output => output?.hookSpecificOutput?.permissionDecision === 'ask';

// Where Claude Code keeps a subagent's own transcript: beside the main one, under <session>/subagents/.
function subagentTranscriptFile(f, agentId, { model = 'claude-haiku-5-5', effort = 'xhigh' } = {}) {
  const file = path.join(f.dir, 'lead', 'subagents', `agent-${agentId}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ type: 'assistant', isSidechain: true, message: { model, content: [{ type: 'text', text: 'ok' }] }, effort })}\n`);
  return file;
}

test('outside a gate run a subagent\'s launch takes the cost test against its own route, in a governed repository too; with no subagent transcript it asks', t => {
  const f = fixture(t);
  for (const cwd of [f.plain, f.dir, f.repo]) {
    for (const tool_name of ['Agent', 'Task']) {
      for (const caller of [{ agent_id: 'a1', agent_type: 'Explore' }, { agent_id: 'a2' }]) {
        // No subagent transcript exists: the route cannot be told, so Claude Code's permission prompt, never a refusal.
        const output = f.decide({ cwd, tool_name, ...caller, tool_input: { subagent_type: 'general-purpose', model: 'haiku', prompt: 'y' } }, f.open);
        assert.ok(asked(output), `${cwd} ${tool_name} ${JSON.stringify(caller)}`);
        assert.equal(denied(output), false);
        assert.match(reason(output), COULD_NOT_CHECK);
        assert.doesNotMatch(reason(output), /one layer|G0|G1|helper/);
      }
    }
    // Non-agent tools inside a subagent are untouched.
    assert.deepEqual(f.decide({ cwd, tool_name: 'Read', agent_id: 'a1', agent_type: 'Explore', tool_input: {} }, f.open), {});
  }
});

test('outside a gate run a subagent whose own transcript serves Haiku may launch a cheaper agent, and is asked about any other', t => {
  const f = fixture(t);
  subagentTranscriptFile(f, 'a3');
  for (const cwd of [f.plain, f.dir, f.repo]) {
    for (const tool_name of ['Agent', 'Task']) {
      const launch = tool_input => f.decide({ cwd, tool_name, agent_id: 'a3', agent_type: 'Explore', tool_input }, f.open);
      assert.deepEqual(launch({ subagent_type: 'general-purpose', model: 'haiku', effort: 'low', prompt: 'y' }), {}, `${cwd} ${tool_name} cheaper`);
      // The main session's Opus route in the lead transcript is not the subagent's: a Sonnet launch is not cheaper than Haiku.
      const dearer = launch({ subagent_type: 'general-purpose', model: 'sonnet', prompt: 'y' });
      assert.ok(asked(dearer), `${cwd} ${tool_name} sonnet`);
      assert.match(reason(dearer), /not cheaper than this agent's haiku-5\.5\/xhigh/);
      assert.match(reason(launch({ subagent_type: 'general-purpose' })), /not cheaper than this agent's haiku-5\.5\/xhigh/, `${cwd} ${tool_name} no model inherits`);
    }
  }
});

test('broader native behaviour leaves a subagent\'s launch to Claude Code outside governed repositories; a missing or unreadable profile keeps the cost test; a gate run is unchanged', async t => {
  const f = fixture(t);
  const nested = cwd => f.decide({ cwd, agent_id: 'a1', agent_type: 'Explore', tool_input: { subagent_type: 'general-purpose' } }, f.open);
  // Missing profile: unconfigured reads as root-only, so the subagent's launch takes the cost test (no transcript: it asks).
  assert.match(reason(nested(f.plain)), COULD_NOT_CHECK);
  // Unreadable profile: same fail-safe.
  const profileFile = control.profilePath('claude-code', { root: f.controlRoot });
  fs.mkdirSync(path.dirname(profileFile), { recursive: true });
  fs.writeFileSync(profileFile, '{ not json');
  assert.match(reason(nested(f.plain)), COULD_NOT_CHECK);
  // Broader native: Claude's own defaults outside Toolkit repos, so no decision.
  control.configureProfile('claude-code', { topology: control.TOPOLOGIES.BROADER_NATIVE, capacity_mode: control.CAPACITY_MODES.ROOT_ONLY }, { root: f.controlRoot });
  assert.equal(control.readProfile('claude-code', { root: f.controlRoot }).topology, control.TOPOLOGIES.BROADER_NATIVE);
  for (const cwd of [f.plain, f.dir]) {
    assert.deepEqual(nested(cwd), {}, cwd);
    assert.deepEqual(f.decide({ cwd, tool_name: 'Task', agent_id: 'a2', tool_input: {} }, f.open), {}, `${cwd} Task`);
  }
  assert.match(reason(nested(f.repo)), COULD_NOT_CHECK, 'a governed repository keeps the cost test');
  assert.match(reason(f.decide({ tool_name: 'Task', agent_id: 'a2', tool_input: {} }, f.open)), COULD_NOT_CHECK, 'Task keeps the cost test too');
  assert.deepEqual(f.decide({ tool_input: { subagent_type: 'general-purpose', model: 'haiku' } }, f.open), {}, 'the main session may launch a cheaper agent');
  assert.match(reason(f.decide({ tool_input: { subagent_type: 'general-purpose' } }, f.open)), NOT_CHEAPER, 'and is asked about one on its own route');
  // A gate run under broader native without a launcher binding gets the gate-run helper policy: a
  // subagent caller is refused, the lead may launch a cheaper agent, and with no gate brief to show
  // its own route nothing else.
  assert.match(reason(await f.decide({ agent_id: 'a1', agent_type: 'Explore', tool_input: { subagent_type: 'toolkit-g0-helper' } })), /a helper cannot launch another agent/);
  assert.deepEqual(await f.decide({ tool_input: { subagent_type: 'Explore', model: 'haiku', prompt: 'y' } }), {});
  assert.match(reason(await f.decide({ tool_input: { subagent_type: 'general-purpose' } })), GATE_REFUSED);
});

test('in governed work a main session started with --agent is the lead; only an agent_id caller is a helper', t => {
  const f = fixture(t);
  // agent_type without agent_id: a --agent main session, judged like any lead launch.
  assert.deepEqual(f.decide({ agent_type: 'security-reviewer', tool_input: { subagent_type: 'Explore', model: 'haiku', prompt: 'y' } }), {});
  assert.match(reason(f.decide({ agent_type: 'security-reviewer', tool_input: { subagent_type: 'general-purpose' } })),
    GATE_REFUSED);
  for (const caller of [{ agent_id: 'a1', agent_type: 'toolkit-g1-helper' }, { agent_id: 'a2' }]) {
    const output = f.decide({ ...caller, tool_input: { subagent_type: 'toolkit-g0-helper' } });
    assert.equal(reason(output), 'Toolkit: a helper cannot launch another agent. Only the main session launches helpers.', JSON.stringify(caller));
  }
});

test('a brief-declared gate is a gate run: not-cheaper launches are refused, G2 and design challenge launch nothing; other briefs are unchanged', t => {
  const f = fixture(t);
  let n = 0;
  const lead = (first, { model = 'claude-opus-5-5', effort = 'high' } = {}) => {
    const file = path.join(f.dir, `brief-${n += 1}.jsonl`);
    const entries = first === null ? [] : [{ type: 'user', message: { role: 'user', content: first } }];
    entries.push({ type: 'assistant', message: { model, content: [{ type: 'tool_use', id: 't', name: 'Skill', input: { skill: 'agent-cost-control' } }] }, effort });
    fs.writeFileSync(file, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n');
    return file;
  };
  const G0 = 'Gate: G0\nRoute: owner-claude DISCOVERY opus-5.5/high\n\nPlan it.';
  const G1 = 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n\nBuild it.';
  const G2 = 'Gate: G2\nRoute: owner-claude opus opus-5.5/xhigh\n\nReview it.';
  const DC = 'Gate: design challenge\nRoute: owner-claude DESIGN_CHALLENGE opus-5.5/xhigh\n\nChallenge it.';
  // A spawn relay as Claude desktop writes it: the whole first message, the host's text before the note.
  const RELAY = '<relay from="coordinator" session="s" current-time="2026-12-04T07:40:25Z" reason="spawn">\n  Started for you by the coordinator.\n  <note>\nGate: G1\n\nBuild it.\n  </note>\n</relay>';
  const inherit = { subagent_type: 'general-purpose' };
  const cheaper = { subagent_type: 'general-purpose', model: 'haiku', effort: 'xhigh' };
  const decide = (transcript_path, input, { cwd = f.repo, env = f.open } = {}) => hook.decision({ tool_name: 'Agent', hook_event_name: 'PreToolUse', cwd, transcript_path, ...input },
    { root: f.controlRoot, environment: env, helper_policy: {} });
  const decisionOf = output => output?.hookSpecificOutput?.permissionDecision || 'allow';
  const xhigh = { effort: 'xhigh' };
  const cases = [
    // [label, transcript, input, expected decision, reason pattern, options]
    ['G0 brief, inherited model', lead(G0), { tool_input: inherit }, 'deny', GATE_REFUSED],
    ['G0 brief, same route', lead(G0), { tool_input: { model: 'opus', effort: 'high' } }, 'deny', GATE_REFUSED],
    ['G0 brief, max effort', lead(G0), { tool_input: { model: 'haiku', effort: 'max' } }, 'deny', /in a gate run no helper runs at max effort/],
    ['G0 brief, fork', lead(G0), { tool_input: { subagent_type: 'fork' } }, 'deny', /^Toolkit: /],
    ['G1 brief, strictly cheaper', lead(G1), { tool_input: cheaper }, 'allow'],
    ['G1 brief via Task, strictly cheaper', lead(G1), { tool_name: 'Task', tool_input: cheaper }, 'allow'],
    ['G1 brief, unknown agent', lead(G1), { tool_input: { subagent_type: 'some-plugin:reviewer' } }, 'deny', GATE_REFUSED],
    ['G1 brief, helper caller', lead(G1), { agent_id: 'a1', tool_input: cheaper }, 'deny', /a helper cannot launch another agent/],
    ['G1 brief, unreadable launch', lead(G1), { tool_name: '', tool_input: cheaper }, 'deny', /could not read this agent launch/],
    ['G1 Projects spawn relay without a Route line', lead(RELAY), { tool_input: inherit }, 'deny', GATE_REFUSED],
    ['G2 brief, cheaper launch', lead(G2, xhigh), { tool_input: cheaper }, 'deny', /G2 review sessions launch no helpers/],
    ['design challenge brief, cheaper launch', lead(DC, xhigh), { tool_input: cheaper }, 'deny', /design challenge sessions launch no helpers/],
    ['launcher G1 with a G2 brief', lead(G2, xhigh), { tool_input: cheaper }, 'deny', /G2 review sessions launch no helpers/, { env: f.environment }],
    // Briefs that declare no gate: the outside-gate cost check decides, unchanged.
    ['Route line with no Gate line', lead('Route: owner-claude BUILDER opus-5.5/high\n\nBuild it.'), { tool_input: inherit }, 'ask', NOT_CHEAPER],
    ['Gate line without a Route line', lead('Gate: G1\n\nBuild it.'), { tool_input: inherit }, 'ask', NOT_CHEAPER],
    ['Gate line naming no gate', lead('Gate: please check\nRoute: owner-claude BUILDER opus-5.5/high'), { tool_input: inherit }, 'ask', NOT_CHEAPER],
    ['Gate: none', lead('Gate: none\nRoute: owner-claude BUILDER opus-5.5/high'), { tool_input: inherit }, 'ask', NOT_CHEAPER],
    ['no brief at all', lead(null), { tool_input: inherit }, 'ask', NOT_CHEAPER],
    ['no brief, cheaper launch', lead(null), { tool_input: cheaper }, 'allow'],
    ['G1 brief outside a governed repository', lead(G1), { tool_input: inherit }, 'ask', NOT_CHEAPER, { cwd: f.plain }],
    ['G1 brief outside a governed repository, unreadable launch', lead(G1), { tool_name: '', tool_input: cheaper }, 'allow', null, { cwd: f.plain }],
  ];
  for (const [label, transcript, input, expected, pattern, options] of cases) {
    const output = decide(transcript, input, options);
    assert.equal(decisionOf(output), expected, `${label}: ${JSON.stringify(output)}`);
    if (pattern) assert.match(reason(output), pattern, label);
  }
  // A brief that cannot be read declares nothing (A5): the governed repository decides exactly as a
  // folder Toolkit does not govern, through the outside-gate cost check, never the gate refusal.
  const binary = path.join(f.dir, 'binary.jsonl');
  fs.writeFileSync(binary, Buffer.from([0, 255, 254, 10, 123, 10]));
  for (const [label, transcript] of [['a folder', f.dir], ['a missing file', path.join(f.dir, 'missing.jsonl')], ['not text', binary], ['not a string', 42], ['empty', '']]) {
    for (const input of [{ tool_input: inherit }, { tool_input: cheaper }]) {
      const governed = decide(transcript, input);
      assert.deepEqual(governed, decide(transcript, input, { cwd: f.plain }), `transcript path is ${label}: ${JSON.stringify(input)}`);
      if (governed.hookSpecificOutput) assert.doesNotMatch(reason(governed), /gate run|launch no helpers/, `transcript path is ${label}`);
    }
  }
});

// S1 of #1466 (owner decision INT-TK421-1283): the presets are retired, so in a gate run a launch named
// toolkit-g0-helper or toolkit-g1-helper is decided by the cost rule like any agent (plan rows B3 and
// the closure matrix's preset row): its route comes from whatever definition Claude Code would load, and
// with none the route cannot be told, so it is refused.
test('in a gate run the retired preset names are decided by the cost rule like any agent', t => {
  const f = fixture(t);
  const agentFile = (dir, name, model) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: Policy test agent.\n${model ? `model: ${model}\n` : ''}---\n\nReply OK.\n`);
  };
  const user = path.join(f.configDir, 'agents');
  const decisionOf = output => output?.hookSpecificOutput?.permissionDecision || 'allow';
  const cases = [
    // [label, setup, input, expected decision, reason pattern]
    ['no definition: route unknown', () => {}, { tool_input: { subagent_type: 'toolkit-g1-helper', prompt: 'y' } }, 'deny', /toolkit-g1-helper launch's route or the lead's own cannot be told/],
    ['a user definition on haiku runs', () => agentFile(user, 'toolkit-g1-helper', 'claude-haiku-5-5'), { tool_input: { subagent_type: 'toolkit-g1-helper', prompt: 'y' } }, 'allow'],
    ['the same through Task', () => agentFile(user, 'toolkit-g1-helper', 'claude-haiku-5-5'), { tool_name: 'Task', tool_input: { subagent_type: 'toolkit-g1-helper', prompt: 'y' } }, 'allow'],
    ['a user definition on the lead model is refused', () => agentFile(user, 'toolkit-g0-helper', 'claude-opus-5-5'), { tool_input: { subagent_type: 'toolkit-g0-helper' } }, 'deny', GATE_REFUSED],
    ['a call may now set a cheaper model', () => {}, { tool_input: { subagent_type: 'toolkit-g0-helper', model: 'haiku', effort: 'low' } }, 'allow'],
    ['a call setting the lead model is refused', () => {}, { tool_input: { subagent_type: 'toolkit-g0-helper', model: 'opus' } }, 'deny', GATE_REFUSED],
    ['resume is still refused', () => agentFile(user, 'toolkit-g1-helper', 'claude-haiku-5-5'), { tool_input: { subagent_type: 'toolkit-g1-helper', resume: 'agent-1' } }, 'deny', /cannot resume or fork/],
    ['a helper caller is still refused', () => agentFile(user, 'toolkit-g0-helper', 'claude-haiku-5-5'), { agent_id: 'a1', agent_type: 'toolkit-g1-helper', tool_input: { subagent_type: 'toolkit-g0-helper' } }, 'deny', /a helper cannot launch another agent/],
    // Inherited object keys are agent names like any other, never a preset or a crash.
    ['constructor', () => {}, { tool_input: { subagent_type: 'constructor' } }, 'deny', /this constructor launch's route/],
    ['__proto__', () => {}, { tool_input: { subagent_type: '__proto__' } }, 'deny', /this __proto__ launch's route/],
  ];
  for (const [label, setup, input, expected, pattern] of cases) {
    fs.rmSync(user, { recursive: true, force: true });
    fs.mkdirSync(user, { recursive: true });
    setup();
    const output = f.decide(input);
    assert.equal(decisionOf(output), expected, `${label}: ${JSON.stringify(output)}`);
    if (pattern) { assert.match(reason(output), pattern, label); assert.match(reason(output), /^Toolkit: /, label); }
  }
  assert.match(reason(f.decide({ tool_input: { subagent_type: 'Explore', model: 'haiku' } }, { ...f.environment, TOOLKIT_GATE_ROLE: 'G2' })), /G2 review sessions launch no helpers/);
});

// Claude Code's own variables still change a launch's route, so a gate run reads them in the cost test:
// one that would run a cheap call on the lead's route, or at max effort, is refused; off values change nothing.
test('in a gate run the subagent model and effort variables count in the cost test', t => {
  const f = fixture(t);
  const launch = env => f.decide({ tool_input: { subagent_type: 'Explore', model: 'haiku', prompt: 'y' } }, { ...f.environment, ...env });
  for (const env of [{ CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1', CLAUDE_CODE_SUBAGENT_MODEL: 'opus' }, { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: 'true', CLAUDE_CODE_SUBAGENT_MODEL: 'claude-opus-5-5' }]) {
    assert.match(reason(launch(env)), GATE_REFUSED, JSON.stringify(env));
  }
  assert.match(reason(launch({ CLAUDE_CODE_EFFORT_LEVEL: 'max' })), /no helper runs at max effort/);
  for (const env of [{}, { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '0', CLAUDE_CODE_SUBAGENT_MODEL: 'opus' }, { CLAUDE_CODE_SUBAGENT_MODEL: 'opus' }, { CLAUDE_CODE_EFFORT_LEVEL: '' }]) {
    assert.deepEqual(launch(env), {}, JSON.stringify(env));
  }
});

// A14: Claude Code loads the managed folder first, then every project folder from the working directory
// up to the git root, then the user folder; the definition it would load sets the route the cost test reads.
test('A14: the cost test reads the definition Claude Code would load: managed, then project folders upward, then the user folder', t => {
  const f = fixture(t);
  const managed = path.join(f.dir, 'managed', '.claude', 'agents');
  const decide = (cwd = f.repo) => hook.decision({ tool_name: 'Agent', hook_event_name: 'PreToolUse', cwd, transcript_path: f.gateLead(), tool_input: { subagent_type: 'toolkit-g1-helper', prompt: 'y' } },
    { root: f.controlRoot, environment: f.environment, helper_policy: { managedAgentsDirectory: managed } });
  const write = (dir, model) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'toolkit-g1-helper.md'), `---\nname: toolkit-g1-helper\ndescription: x\nmodel: ${model}\n---\n\nReply OK.\n`); };
  write(path.join(f.configDir, 'agents'), 'claude-haiku-5-5');
  assert.deepEqual(decide(), {}, 'the user copy on haiku runs');
  const deep = path.join(f.repo, 'packages', 'app', 'src');
  fs.mkdirSync(deep, { recursive: true });
  write(path.join(f.repo, 'packages', '.claude', 'agents'), 'claude-opus-5-5');
  assert.match(reason(decide(deep)), GATE_REFUSED, 'a copy between the working directory and the root outranks the user copy');
  assert.deepEqual(decide(f.repo), {}, 'a folder below the working directory is not loaded');
  write(managed, 'claude-opus-5-5');
  assert.match(reason(decide()), GATE_REFUSED, 'a managed copy outranks every other location');
});

test('the managed agents folder follows the documented managed settings folder on each platform', () => {
  assert.equal(managedAgentsDirectory('win32'), 'C:\\Program Files\\ClaudeCode\\.claude\\agents');
  assert.equal(managedAgentsDirectory('darwin'), '/Library/Application Support/ClaudeCode/.claude/agents');
  assert.equal(managedAgentsDirectory('linux'), '/etc/claude-code/.claude/agents');
});

test('the named-helpers topology is a supported profile that older Toolkit hooks read as deny-all', t => {
  const f = fixture(t);
  const profile = control.configureProfile('claude-code', { topology: control.TOPOLOGIES.NAMED_HELPERS, capacity_mode: control.CAPACITY_MODES.ROOT_ONLY }, { root: f.controlRoot });
  assert.equal(profile.topology, 'toolkit-named-helpers');
  assert.equal(profile.enforcement, 'native-agent-hook-named-helpers');
  assert.equal(control.readProfile('claude-code', { root: f.controlRoot }).supported, true);
  assert.deepEqual(f.decide({ tool_input: { subagent_type: 'Explore', model: 'haiku' } }), {});
  assert.ok(denied(f.decide({ tool_input: { subagent_type: 'general-purpose' } })));
  // 2.10.x knew only root-only and broader-native, so any other stored value reads as unsupported root-only.
  assert.equal(['root-only', 'broader-native'].includes(profile.topology), false);
});

test('only the Claude Agent hook blocks on hook failure; SessionStart stays non-blocking, and both hook copies agree', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
  const contract = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'toolkit-local-bridge', 'claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
  assert.deepEqual(contract, plugin);
  const agent = plugin.hooks.PreToolUse.find(group => group.matcher === 'Agent|Task');
  assert.equal(agent.hooks[0].onFailure, 'block');
  for (const group of plugin.hooks.SessionStart) for (const handler of group.hooks) assert.equal(Object.hasOwn(handler, 'onFailure'), false);
});
