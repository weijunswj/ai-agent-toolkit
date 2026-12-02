'use strict';

// The Claude Code launch matrix (rows A1-A27) for the in-process test
// (repo/tests/toolkit-claude-helper-matrix.test.cjs). Row IDs are stable so a review can tick them.
// Each row says how it is proved:
//   hook          the real hook command, run as a process with recorded stdin, in a scratch context
//   config        the shipped plugin hook registration
//   other-test    proved by the named test file
//   waits         depends on work that has not merged yet; `on` names it
//   other-host    a Codex row; the Codex lane owns it
//   retired       the row checked the Toolkit helper presets, which are retired (owner decision on
//                 #1466); its note says what decides that launch now
// A hook row's expected result is `deny` (a deny decision), `ask` (Claude Code's permission prompt) or
// `pass` (no decision, so Claude Code's own permissions apply, which is how an allowed launch looks).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPTS = path.join(ROOT, 'repo', 'scripts');
const AGENT_HOOK = path.join(SCRIPTS, 'toolkit-claude-agent-hook.cjs');
const GOVERNANCE_HOOK = path.join(SCRIPTS, 'toolkit-governance-hook.cjs');
const MODULE_BLOCKER = path.join(__dirname, '..', 'toolkit-test-module-blocker-preload.cjs');
const { makeGoverned } = require('../toolkit-governed-fixture-support.cjs');
// Variables that change a launch's route or mark a launcher session; a scratch context starts without them.
const CLEARED = Object.freeze(['CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE', 'CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_EFFORT',
  'TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_NATIVE_HELPER_BINDING_SHA256', 'TOOLKIT_NATIVE_HELPER_IDENTITY',
  'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256', 'TOOLKIT_HOOK_DECISION_LOG', 'AI_AGENT_TOOLKIT_CONTROL_ROOT', 'CLAUDE_CONFIG_DIR']);

// A scratch governed repository (ENABLED by its governance state), an ungoverned folder, a declined
// and an undecided repository, an empty Claude config agents folder, a private user home for
// governance decisions and an empty Toolkit control root. Nothing outside `base`.
class ClaudeMatrixContext {
  constructor({ baseDir = os.tmpdir(), environment = process.env } = {}) {
    this.base = fs.realpathSync.native(fs.mkdtempSync(path.join(baseDir, 'toolkit-claude-matrix-')));
    this.repo = path.join(this.base, 'governed');
    this.plain = path.join(this.base, 'plain');
    this.configDir = path.join(this.base, 'claude-config');
    this.controlRoot = path.join(this.base, 'control');
    this.declined = path.join(this.base, 'declined');
    this.undecided = path.join(this.base, 'undecided');
    this.home = path.join(this.base, 'home');
    for (const dir of [this.repo, this.plain]) fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
    makeGoverned(this.repo, 'matrix', { home: this.home });
    makeGoverned(this.declined, 'matrix-declined', { enable: false });
    makeGoverned(this.undecided, 'matrix-undecided', { enable: false });
    fs.rmSync(path.join(this.undecided, '.github'), { recursive: true });
    fs.writeFileSync(path.join(this.plain, 'AGENTS.md'), '# Project rules\n');
    this.#decline(this.declined);
    require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs')).recordAbsent(this.undecided, { home: this.home });
    fs.mkdirSync(this.controlRoot);
    this.agentsDir = path.join(this.configDir, 'agents');
    fs.mkdirSync(this.agentsDir, { recursive: true });
    this.environment = { ...environment };
    for (const name of CLEARED) delete this.environment[name];
    Object.assign(this.environment, { CLAUDE_CONFIG_DIR: this.configDir, AI_AGENT_TOOLKIT_CONTROL_ROOT: this.controlRoot, HOME: this.home, USERPROFILE: this.home });
    delete this.environment.CLAUDE_CODE_REMOTE;
    this.reset();
  }

  // Records the user's decline in this context's private registry, as the governance gate would.
  #decline(repo) {
    const support = require(path.join(ROOT, 'repo', 'tests', 'toolkit-governed-fixture-support.cjs'));
    support.recordMerged(repo, { home: this.home, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'toolkit-test-fixture/matrix-declined', governance: 'disabled' }) });
  }

  // Removes anything a row added.
  reset() {
    for (const file of fs.readdirSync(this.agentsDir)) fs.rmSync(path.join(this.agentsDir, file), { recursive: true, force: true });
    fs.rmSync(path.join(this.repo, '.claude'), { recursive: true, force: true });
    fs.rmSync(path.join(this.repo, 'packages'), { recursive: true, force: true });
    fs.rmSync(path.join(this.controlRoot, 'profiles'), { recursive: true, force: true });
  }

  remove() { fs.rmSync(this.base, { recursive: true, force: true }); }
}

// Runs the hook command as Claude Code does: a fresh process, the event JSON on stdin.
// `blocked` names decision modules the test preload makes unloadable; `args` follow the hook file.
// Each case is a Toolkit gate run (a G1 lead's launcher marker), unless its `environment` sets
// TOOLKIT_GATE_ROLE (empty for no gate run).
function runHook(context, event, { environment = {}, hook = AGENT_HOOK, args = [], blocked = null } = {}) {
  const input = { hook_event_name: 'PreToolUse', session_id: 'matrix-session', tool_name: 'Agent', cwd: context.repo, ...event };
  const started = process.hrtime.bigint();
  const argv = blocked ? ['--require', MODULE_BLOCKER, hook, ...args] : [hook, ...args];
  const env = { ...context.environment, TOOLKIT_GATE_ROLE: 'G1', ...environment, ...(blocked ? { TOOLKIT_TEST_BLOCKED_MODULES: blocked } : {}) };
  const result = spawnSync(process.execPath, argv, { input: JSON.stringify(input), env, encoding: 'utf8', timeout: 20000 });
  const elapsed_ms = Number(process.hrtime.bigint() - started) / 1e6;
  let output = null;
  try { output = JSON.parse((result.stdout || '').trim() || '{}'); } catch { /* recorded as unreadable below */ }
  const decision = output?.hookSpecificOutput?.permissionDecision;
  return { exit: result.status, elapsed_ms, result: output === null ? 'unreadable' : decision === 'deny' ? 'deny' : decision ? decision : 'pass',
    reason: output?.hookSpecificOutput?.permissionDecisionReason || null, stderr: (result.stderr || '').slice(-400) };
}

const launch = (name, extra = {}) => ({ tool_input: { subagent_type: name, description: 'matrix', prompt: 'Reply OK', ...extra } });
// The retired Toolkit helper preset names: a launch under either is decided like any other agent.
const G0 = 'toolkit-g0-helper', G1 = 'toolkit-g1-helper';
const HAIKU = Object.freeze({ model: 'haiku' });
// A gate run refuses any agent not shown cheaper than the lead (with no transcript, the lead's route is not known).
const GATE_REFUSED = /in a gate run (?:a helper must be|no helper runs at max)/;
// A session no Toolkit launcher started: no launcher marker.
const NO_GATE = Object.freeze({ TOOLKIT_GATE_ROLE: '' });
// A definition with this front-matter name and model line (none when model is null), in the user folder or a project folder.
const userAgent = (name, model) => c => fs.writeFileSync(path.join(c.agentsDir, `${name}.md`), agentText(name, model));
const projectAgent = (name, model, folder = []) => c => {
  const dir = path.join(c.repo, ...folder, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), agentText(name, model));
};
const agentText = (name, model) => `---\nname: ${name}\ndescription: Matrix agent.\n${model ? `model: ${model}\n` : ''}---\n\nReply OK.\n`;
const NOT_CHEAPER = /not cheaper than this agent's opus-5\.5\/high/;
const GATE_NOT_CHEAPER = /not cheaper than the lead's opus-5\.5\/high/;
const SKILL_FIRST = /read the agent-cost-control skill before starting a subagent/;
// Transcripts a case can name in its `transcript` option: the lead read agent-cost-control and served
// on Opus high, the same without the skill read, a G1 gate brief on the owner-claude stack, and the same
// brief with a lead that served on Haiku xhigh.
const said = { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }] }, effort: 'high' };
const TRANSCRIPTS = Object.freeze({
  'skill-opus': [{ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_m', name: 'Skill', input: { skill: 'ai-agent-toolkit:agent-cost-control' } }] }, effort: 'high' }, said],
  'opus-no-skill': [said],
  'gate-brief': [{ type: 'user', message: { role: 'user', content: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n\nBuild it.' } }, said],
  'gate-brief-haiku-lead': [{ type: 'user', message: { role: 'user', content: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.5/high\n\nBuild it.' } },
    { type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'ok' }] }, effort: 'xhigh' }],
});
const COULD_NOT_CHECK = /could not tell this launch's route or this agent's own/;
// A subagent's own transcript, which a case names in `subagentTranscript`: a sidechain that served Haiku xhigh.
const SUBAGENT_TRANSCRIPTS = Object.freeze({
  'haiku-xhigh': [{ type: 'assistant', isSidechain: true, message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'ok' }] }, effort: 'xhigh' }],
});
const READ = Object.freeze({ environment: NO_GATE, transcript: 'skill-opus' });
const SUBAGENT = Object.freeze({ environment: NO_GATE, transcript: 'skill-opus', subagentTranscript: 'haiku-xhigh' });
const BRIEF = Object.freeze({ transcript: 'gate-brief' });
const BINDING_ONLY = Object.freeze({ environment: { TOOLKIT_GATE_ROLE: '', TOOLKIT_NATIVE_HELPER_BINDING: 'retired-binding.json' }, transcript: 'opus-no-skill', cwd: c => c.plain });
const configureTopology = topology => c => require(path.join(SCRIPTS, 'toolkit-agent-control.cjs'))
  .configureProfile('claude-code', { topology, capacity_mode: 'root-only' }, { root: c.controlRoot });

// One entry per hook case: [row, case, event, expected, reason pattern, options]. Options: `environment`,
// `setup(context)`, `cwd(context)`, `transcript` (a TRANSCRIPTS name), `subagentTranscript` (a SUBAGENT_TRANSCRIPTS name, written where Claude Code keeps the calling subagent's own transcript), `brokenHook` (the decision module
// fails to load), `gate` (the governance hook's PreToolUse event runs instead of the agent hook).
const HOOK_CASES = [
  ['A1', 'G0 lead launches a cheaper built-in agent', launch('Explore', HAIKU), 'pass', null, BRIEF],
  ['A2', 'G1 lead launches a cheaper general-purpose agent', launch('general-purpose', HAIKU), 'pass', null, BRIEF],
  ['A2', 'broader-native profile without a launcher binding: a cheaper agent is allowed', launch('general-purpose', HAIKU), 'pass', null, { setup: configureTopology('broader-native'), ...BRIEF }],
  // The retired helper binding variable alone still marks a gate run, even in an ungoverned folder with no
  // brief or skill read: a cheaper agent runs (outside a gate run it would wait on the skill read) and a
  // launch on the lead's own model is refused, never asked.
  ['A2', 'a session marked only by the retired helper binding variable: a cheaper agent is allowed', launch('general-purpose', HAIKU), 'pass', null, BINDING_ONLY],
  ['A2', 'a session marked only by the retired helper binding variable: the lead\'s own model is refused', launch('general-purpose', { model: 'opus' }), 'deny', GATE_NOT_CHEAPER, BINDING_ONLY],
  ['A5', 'CLAUDE_CODE_SUBAGENT_MODEL forced to the lead model: a haiku launch would run on opus, so refused', launch('general-purpose', HAIKU), 'deny', GATE_NOT_CHEAPER,
    { ...BRIEF, environment: { CLAUDE_CODE_SUBAGENT_MODEL: 'opus', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' } }],
  ['A5', 'CLAUDE_CODE_EFFORT_LEVEL at max: refused, whatever the model', launch('general-purpose', HAIKU), 'deny', /no helper runs at max/,
    { ...BRIEF, environment: { CLAUDE_CODE_EFFORT_LEVEL: 'max' } }],
  ['A6', 'call omits model and effort; a user definition under a retired preset name supplies a cheaper model', launch(G1), 'pass', null, { ...BRIEF, setup: userAgent(G1, 'claude-haiku-5-5') }],
  ['A7', 'call carries a cheaper model and effort', launch(G1, { model: 'haiku', effort: 'low' }), 'pass', null, BRIEF],
  ['A8', 'decision module throws in governed work', launch('general-purpose', HAIKU), 'deny', /could not check this helper launch safely; do the work in this session\. If this repeats, run `setup toolkit` to repair the Toolkit plugin\./, { brokenHook: true }],
  ['A8', 'decision module throws outside a gate run: the main session launch is asked about', launch('general-purpose', HAIKU), 'ask', COULD_NOT_CHECK, { ...READ, brokenHook: true }],
  ['A8', 'decision module throws outside a gate run: a subagent Agent call is asked about too, not refused', { agent_id: 'sub-1', ...launch('general-purpose', HAIKU) }, 'ask', COULD_NOT_CHECK, { ...READ, brokenHook: true }],
  ['A8', 'decision module throws outside a gate run: a subagent Task call is asked about too', { agent_id: 'sub-1', tool_name: 'Task', ...launch('general-purpose', HAIKU) }, 'ask', COULD_NOT_CHECK, { ...READ, brokenHook: true }],
  ['A13', 'resume an earlier helper', launch(G1, { resume: 'agent-1' }), 'deny', /cannot resume or fork/],
  ['A13', 'fork the conversation', launch('Explore', { fork_context: true }), 'deny', /cannot resume or fork/],
  ['A14', 'Task alias with a cheaper agent', { tool_name: 'Task', ...launch('Explore', HAIKU) }, 'pass', null, BRIEF],
  ['A14', 'project copy with no model outranks a cheaper user copy: it inherits the lead route, so refused', launch(G0), 'deny', GATE_NOT_CHEAPER,
    { ...BRIEF, setup: c => { userAgent(G0, 'claude-haiku-5-5')(c); projectAgent(G0, null)(c); } }],
  ['A14', 'project copy between the working directory and the root outranks the root copy', launch(G1), 'pass', null,
    { ...BRIEF, setup: c => { projectAgent(G1, null)(c); projectAgent(G1, 'claude-haiku-5-5', ['packages'])(c); fs.mkdirSync(path.join(c.repo, 'packages', 'app'), { recursive: true }); },
      cwd: c => path.join(c.repo, 'packages', 'app') }],
  ['A14', 'plugin-scoped agent with a retired preset name', launch(`some-plugin:${G0}`), 'deny', GATE_REFUSED],
  ['A15', 'a helper launches another agent', { agent_id: 'helper-1', agent_type: G1, ...launch('Explore', HAIKU) }, 'deny', /a helper cannot launch another agent/],
  ['A15', 'a G2 session launches a helper', launch('Explore', HAIKU), 'deny', /G2 review sessions launch no helpers/, { environment: { TOOLKIT_GATE_ROLE: 'G2' } }],
  ['A17', 'built-in Explore agent with no model', launch('Explore'), 'deny', GATE_REFUSED],
  ['A17', 'built-in general-purpose agent with no model', launch('general-purpose'), 'deny', GATE_REFUSED],
  ['A17', 'default agent (no subagent_type)', { tool_input: { prompt: 'Reply OK' } }, 'deny', /this default \(general-purpose\) launch's route or the lead's own cannot be told/],
  ['A17', 'a retired preset name with no definition: its route cannot be told, so refused', launch(G0), 'deny', /cannot be told/, BRIEF],
  ['A17', 'broader-native profile without a launcher binding: a built-in agent is refused', launch('general-purpose'), 'deny', GATE_REFUSED,
    { setup: configureTopology('broader-native') }],
  ['A18', 'ungoverned folder, lead launches a cheaper agent after the skill', launch('general-purpose', HAIKU), 'pass', null, { ...READ, cwd: c => c.plain }],
  ['A18', 'ungoverned folder, lead launches an agent with no model: it would run on the lead route, so the person is asked', launch('general-purpose'), 'ask', NOT_CHEAPER, { ...READ, cwd: c => c.plain }],
  ['A18', 'ungoverned folder, lead has not read the skill', launch('general-purpose', HAIKU), 'deny', SKILL_FIRST, { environment: NO_GATE, transcript: 'opus-no-skill', cwd: c => c.plain }],
  ['A18', 'ungoverned folder, a retired preset name no longer skips the skill read', launch(G0), 'deny', SKILL_FIRST,
    { environment: NO_GATE, transcript: 'opus-no-skill', cwd: c => c.plain, setup: userAgent(G0, 'claude-haiku-5-5') }],
  ['A18', 'ungoverned folder, a subagent with no transcript of its own launches another agent: its route cannot be told, so the person is asked', { agent_id: 'sub-1', ...launch('general-purpose', HAIKU) }, 'ask', COULD_NOT_CHECK, { ...READ, cwd: c => c.plain }],
  ['A18', 'ungoverned folder, a subagent whose own transcript serves Haiku xhigh launches a cheaper Haiku at low effort', { agent_id: 'sub-1', ...launch('general-purpose', { model: 'haiku', effort: 'low' }) }, 'pass', null, { ...SUBAGENT, cwd: c => c.plain }],
  ['A18', 'ungoverned folder, a subagent on Haiku launches Sonnet: not cheaper than its own route, though the lead is on Opus, so the person is asked', { agent_id: 'sub-1', ...launch('general-purpose', { model: 'sonnet' }) }, 'ask', /not cheaper than this agent's haiku-5\.5\/xhigh/, { ...SUBAGENT, cwd: c => c.plain }],
  ['A18', 'ungoverned folder, broader native behaviour chosen: a subagent\'s launch is left to Claude Code', { agent_id: 'sub-1', ...launch('general-purpose') }, 'pass', null,
    { cwd: c => c.plain, setup: configureTopology('broader-native'), environment: NO_GATE }],
  ['A18', 'ENABLED repository outside a gate run, lead launches a cheaper built-in agent', launch('Explore', HAIKU), 'pass', null, READ],
  ['A18', 'ENABLED repository outside a gate run, lead launches a built-in agent with no model', launch('Explore'), 'ask', NOT_CHEAPER, READ],
  ['A18', 'ENABLED repository outside a gate run, a subagent with no transcript of its own launches another agent: the person is asked', { agent_id: 'sub-1', ...launch('Explore', HAIKU) }, 'ask', COULD_NOT_CHECK, READ],
  ['A18', 'ENABLED repository outside a gate run, a subagent whose own transcript serves Haiku xhigh launches a cheaper Haiku at low effort', { agent_id: 'sub-1', ...launch('Explore', { model: 'haiku', effort: 'low' }) }, 'pass', null, SUBAGENT],
  ['A18', 'ENABLED repository outside a gate run, broader native chosen, a subagent with no transcript of its own is still asked', { agent_id: 'sub-1', ...launch('Explore') }, 'ask', COULD_NOT_CHECK,
    { ...READ, setup: configureTopology('broader-native') }],
  ['A22', 'ENABLED repository is governed: a built-in agent is refused', launch('general-purpose'), 'deny', GATE_REFUSED],
  ['A22', 'DISABLED repository is ungoverned: the lead launches a cheaper agent after the skill', launch('general-purpose', HAIKU), 'pass', null, { ...READ, cwd: c => c.declined }],
  ['A22', 'UNDECIDED repository counts as off: the governance gate lets the launch through', launch('Explore', HAIKU), 'pass', null,
    { cwd: c => c.undecided, gate: true }],
  ['A22', 'ENABLED repository passes the governance gate', launch('Explore', HAIKU), 'pass', null, { gate: true }],
  ['A27', 'outside a gate run, general-purpose with no model and CLAUDE_CODE_SUBAGENT_MODEL=haiku is cheaper', launch('general-purpose'), 'pass', null,
    { ...READ, cwd: c => c.plain, environment: { TOOLKIT_GATE_ROLE: '', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' } }],
  ['A27', 'outside a gate run, Explore with only CLAUDE_CODE_SUBAGENT_MODEL set still inherits', launch('Explore'), 'ask', NOT_CHEAPER,
    { ...READ, cwd: c => c.plain, environment: { TOOLKIT_GATE_ROLE: '', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' } }],
  ['A27', 'outside a gate run, Explore with the model variable forced', launch('Explore'), 'pass', null,
    { ...READ, cwd: c => c.plain, environment: { TOOLKIT_GATE_ROLE: '', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' } }],
  ['A27', 'outside a gate run, a fork with the model variable forced still runs on the lead route', launch('fork'), 'ask', /this fork would run on opus-5\.5\/high/,
    { ...READ, cwd: c => c.plain, environment: { TOOLKIT_GATE_ROLE: '', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' } }],
  ['A27', 'outside a gate run, a user agent that pins sonnet', launch('matrix-reader'), 'pass', null, { ...READ, setup: userAgent('matrix-reader', 'sonnet') }],
  ['A27', 'outside a gate run, a user agent with model inherit', launch('matrix-reader'), 'ask', NOT_CHEAPER, { ...READ, setup: userAgent('matrix-reader', 'inherit') }],
  ['A27', 'outside a gate run, a project agent with no model outranks a user agent that pins sonnet', launch('matrix-reader'), 'ask', NOT_CHEAPER,
    { ...READ, setup: c => { userAgent('matrix-reader', 'sonnet')(c); projectAgent('matrix-reader', null)(c); } }],
  ['A27', 'a gate lead on a Haiku route starts Haiku at the same effort: not cheaper, so refused', launch('Explore', { model: 'haiku', effort: 'xhigh' }), 'deny', /not cheaper than the lead's haiku-5\.5\/xhigh/, { transcript: 'gate-brief-haiku-lead' }],
  ['A27', 'a gate lead whose transcript cannot be read starts a cheaper agent: refused', launch('Explore', HAIKU), 'deny', /cannot be told/],
  ['A27', 'a gate lead starts a cheaper Explore', launch('Explore', { model: 'haiku', effort: 'high' }), 'pass', null, BRIEF],
  ['A27', 'a gate lead starts general-purpose on its own route: refused, not asked', launch('general-purpose'), 'deny', GATE_NOT_CHEAPER, BRIEF],
];

const RETIRED = 'Checked a Toolkit helper preset against the definition rendered from the stack; the presets are retired, so a launch under that name is decided by the cost rule (A6, A14, A17).';
// How every other row is proved. Hook rows above are listed by the test, not here.
const OTHER_ROWS = Object.freeze({
  A3: { proof: 'retired', note: `Definition edited to another model. ${RETIRED}` },
  A4: { proof: 'retired', note: `Definition edited to another effort. ${RETIRED}` },
  A9: { proof: 'config', note: 'The Agent|Task hook is registered with onFailure "block", so Claude Code blocks the launch when the hook times out or fails (hooks docs).' },
  A10: { proof: 'other-test', file: 'repo/tests/toolkit-install-health.test.cjs', note: 'Setup\'s install check reports a missing, disabled or stale plugin as action required and says its hooks are not enforced. A disabled plugin runs no SessionStart hook, so only setup can report it.' },
  A11: { proof: 'retired', note: `Helper definition not a valid agent file. ${RETIRED}` },
  A12: { proof: 'retired', note: 'Definition rewritten after the session started. The presets are retired; the cost check reads any definition as it is on disk now, so one edited mid-session is judged by its new route (an accepted gap, named in the cost check and the bridge doc).' },
  A16: { proof: 'retired', note: 'A live run with no helper requested; the live runner checked the presets\' served routes and is retired with them.' },
  A19: { proof: 'other-host', note: 'Codex managed-block repositories.' },
  A20: { proof: 'other-host', note: 'Codex Windows launcher exit codes.' },
  A21: { proof: 'retired', note: `Installed definition rendered from another registry revision. ${RETIRED}` },
  A23: { proof: 'other-test', file: 'repo/tests/toolkit-claude-attribution-hook.test.cjs', note: 'Attribution hook failure refuses only commit and PR commands.' },
  A24: { proof: 'retired', note: 'Live launch latency; the hook rows still record per-process time, and the live runner is retired with the presets.' },
  A25: { proof: 'waits', on: 'checkpoint writer (custody release)', note: 'Stop hook in a bound and an unbound session.' },
  A26: { proof: 'retired', note: 'A headless run launching one Toolkit helper on its pin; the presets are retired.' },
});
const ROW_IDS = Object.freeze(Array.from({ length: 27 }, (_, i) => `A${i + 1}`));

// Runs one hook case in `context` and returns its verdict; the context is reset afterwards. `hook`
// is the hook command file to run, such as the copy an installed plugin uses.
function runHookCase(context, [row, name, event, expected, pattern, options = {}], { hook = AGENT_HOOK } = {}) {
  try {
    options.setup?.(context);
    const cwd = options.cwd ? options.cwd(context) : context.repo;
    let input = { ...event, cwd };
    if (options.transcript) {
      const file = path.join(context.base, `lead-${process.hrtime.bigint()}.jsonl`);
      fs.writeFileSync(file, `${TRANSCRIPTS[options.transcript].map(entry => JSON.stringify(entry)).join('\n')}\n`);
      input = { ...input, transcript_path: file };
      // A subagent's own transcript sits beside the lead's, under <session>/subagents/.
      if (options.subagentTranscript) {
        const own = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents', `agent-${event.agent_id}.jsonl`);
        fs.mkdirSync(path.dirname(own), { recursive: true });
        fs.writeFileSync(own, `${SUBAGENT_TRANSCRIPTS[options.subagentTranscript].map(entry => JSON.stringify(entry)).join('\n')}\n`);
      }
    }
    const observed = runHook(context, input, { environment: options.environment,
      hook: options.gate ? path.join(path.dirname(hook), path.basename(GOVERNANCE_HOOK)) : hook, args: options.gate ? ['--event', 'PreToolUse'] : [],
      blocked: options.brokenHook ? 'toolkit-agent-control.cjs' : null });
    const pass = observed.exit === 0 && observed.result === expected && (!pattern || pattern.test(observed.reason || ''));
    return { row, case: name, expected, observed, pass };
  } finally { context.reset(); }
}

module.exports = Object.freeze({ ClaudeMatrixContext, runHook, runHookCase, HOOK_CASES, OTHER_ROWS, ROW_IDS, AGENT_HOOK, CLEARED });
