'use strict';

// Toolkit's startup text: what Claude Code, Codex and the Claude apps load from Toolkit before the
// first prompt, measured part by part, and the real app limits each part must stay under. Toolkit sets
// no size budget of its own here (owner records INT-TK421-1686 and INT-TK2068-1): every limit below is
// the app's own, cited beside the number, and a limit that could not be confirmed is left out (listed
// in NOT_CHECKED). Text whose size changes from session to session is capped at 95% of the limit, as
// INT-TK421-1686 asks; a fixed field the app reads as written is checked at the limit itself.
//
// The session text is what the hooks themselves send: each entry point (the Claude Code hook's session
// start and message, Codex's session start) runs on stubbed state in a scratch folder, with each line it
// can add that this file drives at its longest wording (sessionTexts). Lines it does not drive are named
// in NOT_CHECKED.
//
// node repo/tests/support/startup-text.cjs prints the measurement as Markdown, for the evidence store.
// repo/tests/startup-text-limits.test.cjs fails CI when a part passes its limit, naming the part.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPTS = path.join(ROOT, 'repo', 'scripts');
const HARD_CAP = 0.95;

// Estimated tokens: Codex's own approximation, 4 UTF-8 bytes a token (APPROX_BYTES_PER_TOKEN in
// openai/codex codex-rs/utils/string/src/truncate.rs, main 0fc835be7b8d, read 18 December 2026).
const BYTES_PER_TOKEN = 4;

const LIMITS = Object.freeze({
  // Claude Code: "A hook's additionalContext ... are capped at 10,000 characters"; over it the text is saved
  // to a file and Claude sees a 2,000-character preview (code.claude.com/docs/en/hooks, "Hook output",
  // read 18 December 2026). Codex: hook additional context over DEFAULT_HOOK_OUTPUT_TOKEN_LIMIT (2,500
  // tokens at 4 bytes each, so 10,000 UTF-8 bytes) is spilled to a file with a preview (openai/codex
  // codex-rs/hooks/src/output_spill.rs, main 0fc835be7b8d). Counted in UTF-8 bytes, never fewer than
  // characters, so one number holds for both apps.
  hookText: 10000,
  // Claude Code: each skill's description and when_to_use text together "is truncated at 1,536
  // characters in the skill listing" (code.claude.com/docs/en/skills, frontmatter reference; the
  // skillListingMaxDescChars default, settings-reference; read 18 December 2026).
  claudeCodeListingEntry: 1536,
  // Claude apps (claude.ai skills, the Claude API): description "Maximum 1,024 characters", name
  // "Maximum 64 characters" (platform.claude.com/docs/en/agents-and-tools/agent-skills/overview, read
  // 18 December 2026; the Agent Skills specification at agentskills.io/specification says the same).
  // Codex's skill list cuts a description over MAX_CATALOG_SKILL_DESCRIPTION_CHARS (1,024) to 1,021
  // characters and "..." (truncate_catalog_skill_description in openai/codex
  // codex-rs/ext/skills/src/render.rs, main 0fc835be7b8d).
  skillDescription: 1024,
  // Codex refuses to load a skill whose SKILL.md name passes MAX_NAME_LEN (openai/codex
  // codex-rs/skills/src/parser.rs, main 0fc835be7b8d); the Claude apps take the same 64 (above).
  skillName: 64,
  // Codex ignores an agents/openai.yaml interface.display_name over MAX_NAME_LEN (64) and a
  // short_description or default_prompt over MAX_DESCRIPTION_LEN (1,024) characters (openai/codex
  // codex-rs/skills/src/interface.rs, main 0fc835be7b8d).
  codexDisplayName: 64,
  codexInterfaceText: 1024,
  // Claude Code warns in /status on an instruction file (a CLAUDE.md, rules file or import loaded at
  // session start) over 40,000 characters with a 200K context window (code.claude.com/docs/en/memory,
  // "My CLAUDE.md is too large", read 18 December 2026; also read in the bundled code of 2.1.329).
  claudeInstructionFile: 40000,
  // Codex reads AGENTS.md text up to project_doc_max_bytes (32 KiB by default); Codex desktop 26.1016
  // cut the repository rules off where the user file and the repository file together reached it (UAT,
  // 22 October 2026). With the owner's yes, setup raises it to 65,536 (DOC_LIMIT_TARGET in
  // repo/scripts/toolkit-global-rules.cjs).
  codexAgentsFiles: 64 * 1024,
});

// What the installed plugin's bridge prints at a Claude Code session start, and when: each with the
// script that prints it and words it prints (the test checks the words are there), for the bridge note.
const BRIDGE_INSTALLED_LINES = Object.freeze([
  { when: 'a note on this repository\'s Toolkit files (instruction copies from an older setup, broken markers, or checks or rules that differ from the running copy or may come from a newer one), at every start while it holds', file: 'toolkit-local-bridge.cjs', prints: 'Toolkit note: ' },
  { when: 'two lines while another session start holds the update lock', file: 'toolkit-local-bridge.cjs', prints: 'Toolkit: another session start is updating Toolkit on this computer now.' },
  { when: 'one line while an update waits or needs action', file: 'toolkit-local-bridge.cjs', prints: 'in the Toolkit update-report folder.' },
  { when: 'the update notice after this start moved Toolkit, with the memory tidy line after it', file: 'toolkit-local-bridge.cjs', prints: 'if (notice) console.log(notice);' },
  { when: 'one line while automatic updates are turned off', file: 'toolkit-local-bridge.cjs', prints: 'auto-sync disabled; run node repo/scripts/toolkit-local-bridge.cjs --audit for status.' },
  { when: 'one line while Bash is missing', file: 'toolkit-git-bash.cjs', prints: 'Bash (part of Git for Windows) is missing on this computer.' },
  { when: 'one line when the hook run was skipped', file: 'toolkit-local-bridge.cjs', prints: 'Toolkit local bridge hook skipped: ' },
]);

// Limits and text left out, each with why: the app's own documentation or source gives no number
// Toolkit could check against, or the entry point can send the line but sessionTexts does not drive it.
// The 95% cap leaves 500 bytes of each hook text for the lines named here.
const NOT_CHECKED = Object.freeze([
  'Claude Code skill listing total: a character budget that scales at 1% of the model\'s context window (skillListingBudgetFraction, code.claude.com/docs/en/skills); the docs do not say how 1% of the window becomes characters, and the budget is shared with every other plugin\'s skills. Over it, Claude Code drops the least-used skills\' descriptions. Measured, not checked.',
  'Codex skill list total: 2% of the context window in estimated tokens, or 8,000 characters when the window is not known; a configured max_context_tokens replaces the context window in that 2% (skill_metadata_budget in openai/codex codex-rs/ext/skills/src/render.rs, 0fc835be7b8d), and the budget is shared with every other skill Codex sees. Over it, Codex shortens descriptions, then leaves skills out. Measured, not checked.',
  'Session-start lines not driven, on a computer in both apps (verdictLine in toolkit-governance-gate.cjs): the held-setup block, which replaces the setup-finish lines and the Governance App and evidence store lines; the setup-finish lines; the first-check line (this computer has not checked the Governance App and the evidence store yet); the Governance App and evidence store lines; the no-controller line; the checkpoint lines, which shrink or drop to fit; and the catch-up line that names the untracked files it replaced, a list of up to 256 names with no cap of its own. Only the checkpoint lines shrink to fit; the others are joined whole.',
  'Claude Code alone, on a computer, not driven: after a compaction, the line on a governance question still waiting for the owner and the facts kept for the chat, each only in the room left; in the first message, the waiting-start, merge-approval, typed-command and open-question lines, which take room before the rules and leave a one-line pointer to the rules file when the rules no longer fit; in a later message, the setup rows a newer release added with no value here, said once. Claude Code\'s session start never sends the out-of-date permissions line (its turn-end check shows that), and over 10,000 bytes the hook leaves out the desktop asking line.',
  'Claude Code alone, in a cloud session, not driven: the lines of further repositories, which shrink or drop to fit, and, at the first compaction, the one line that this computer\'s records hold nothing for the chat, in the room left.',
  `Claude Code alone, the bridge hook: its own session-start output, a hook output of its own with its own 10,000-byte limit, so it takes no room from the governance text. The installed plugin's bridge prints only when something needs saying: ${BRIDGE_INSTALLED_LINES.map(line => line.when).join('; ')} (toolkit-local-bridge.cjs). A copy that is not the installed plugin also prints the line that this Claude app chat runs the Toolkit copy from the claude.ai account, then what the bridge of this PC's Toolkit folder prints; the uninstalled-copy line; the line that this copy is older than the Toolkit repository it works in, in a cloud session too; and the app copy's refresh reminder. None of them is measured, shortened or dropped.`,
  'Codex alone, not driven: the bridge\'s own output, printed first; only its one-line warning, printed when the bridge fails, is measured in its place. Codex takes one hook run\'s whole output under one 2,500-token limit, so all of it shares the limit with the governance text, and the governance text is not told the room the bridge took. After a compaction, the facts kept for the chat, in the room left of 8,000 bytes.',
]);

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const bytes = text => Buffer.byteLength(text, 'utf8');
const tokens = text => Math.ceil(bytes(text) / BYTES_PER_TOKEN);
const script = name => require(path.join(SCRIPTS, name));

// A skill's frontmatter field as the apps show it: YAML quotes removed, and a block scalar
// (`description: >` or `|`) read as its indented lines joined by spaces.
function frontmatterField(text, field) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const { parseFrontMatter } = require('../../scripts/validate-toolkit.cjs');
  let value = parseFrontMatter(normalized)?.[field];
  if (/^[>|][+-]?\d*$/.test(value || '')) {
    const block = normalized.match(new RegExp(`^${field}:[^\\n]*\\n((?:[ \\t]+[^\\n]*(?:\\n|$))+)`, 'm'));
    value = block ? block[1].split('\n').map(line => line.trim()).filter(Boolean).join(' ') : '';
  }
  return value || '';
}

// One agents/openai.yaml interface field, or '' when absent.
function interfaceField(text, field) {
  const { yamlScalarText } = require('../../scripts/audit-published-surfaces.cjs');
  const match = text.replace(/\r\n/g, '\n').match(new RegExp(`^  ${field}:[ \\t]*(.*)$`, 'm'));
  return match ? yamlScalarText(match[1].trim()) : '';
}

function rulesCopy(gate) {
  const copy = gate.governedRulesCopy();
  if (!copy) throw new Error('the governed rules could not be read (governedRulesCopy returned nothing)');
  return copy;
}

// The ENABLED state whose line decidedLine words longest: each state that keeps the rules, each read
// failure it can name and each way it words the age of the read that stands. `aged` keeps only the
// states with the read's age recorded, as this computer's cache of the binding always has it.
function longestEnabledState(gate, { aged = false } = {}) {
  const { REFRESH_CAUSES, TRANSIENT_REFRESH_ERRORS } = script('toolkit-governance-binding.cjs');
  const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
  const states = [{ state: 'ENABLED', notes: [] }, { state: 'ENABLED', governed_effects_hold: true, notes: [] }];
  for (const code of TRANSIENT_REFRESH_ERRORS) {
    for (const fetched of [...(aged ? [] : [undefined]), ago(0), ago(118.5), ago(23 * 60 + 30)]) states.push({ state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: code, fetched_at: fetched } });
  }
  for (const code of [...Object.keys(REFRESH_CAUSES), 'UNKNOWN_CODE', 'unknown-code', null]) states.push({ state: 'ENABLED', notes: ['could-not-check-governance'], merged: { refresh_error: code } });
  return states.reduce((most, state) => (bytes(gate.decidedLine(state)) > bytes(gate.decidedLine(most)) ? state : most));
}

// A hand-written user section about the size of the owner's own (4,924 bytes): the user CLAUDE.md
// and ~/.codex/AGENTS.md hold it beside Toolkit's global block.
const USER_SECTION = `# My rules\n${'- A hand-written preference line of a typical length here.\n'.repeat(85)}`;
// A repository name of the longest usual length (GitHub allows 100 characters for the name).
const REPOSITORY = `example-owner/${'a'.repeat(86)}`;
// A home folder that names no real person, for the commands the lines print.
const HOME = '/home/example-user';

// Every copy row a refresh changes, as the installer plans them for an empty repository, each at its
// longest state wording and pinned to an older Toolkit commit: the longest stale-copy line.
function worstCopyRows() {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-startup-copies-'));
  try {
    const head = childProcess.execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    const rows = script('toolkit-cloud-workflows.cjs').plan({ repo: empty, root: ROOT, commit: head, defaultBranch: 'main' }).rows;
    if (rows.length < 5) throw new Error(`the installer planned ${rows.length} copy rows`);
    return rows.map(row => ({ file: row.file, state: 'edited', pin: '1'.repeat(40), pinned: true, head, refreshable: true }));
  } finally { fs.rmSync(empty, { recursive: true, force: true }); }
}

// The catch-up line at its longest wording (a checkout behind with uncommitted changes), from the real
// catch-up with git's answers scripted.
function worstCatchUp(root) {
  const from = '2'.repeat(40), target = '3'.repeat(40);
  const answers = [
    [['symbolic-ref'], 0, 'refs/heads/main'], [['rev-parse', '--verify'], 0, from], [['merge-base'], 1, ''], [['rev-list', '--count'], 0, '99999'],
    [['config', '--get', 'branch.main.remote'], 0, 'origin'], [['config', '--get', 'branch.main.merge'], 0, 'refs/heads/main'],
    [['rev-parse', '--absolute-git-dir'], 0, path.join(root, '.git')], [['--no-optional-locks', 'status'], 0, ' M AGENTS.md\0'],
  ];
  const runGit = args => {
    const found = answers.find(([start]) => start.every((word, index) => args[index] === word));
    return { status: found ? found[1] : 1, stdout: Buffer.from(found ? found[2] : ''), stderr: Buffer.alloc(0) };
  };
  const line = script('toolkit-repo-catchup.cjs').catchUp({ refreshed: true, root, default_branch: 'main', commit: target }, { runGit, controlRoot: path.join(root, 'control'), pluginRoot: path.join(root, 'plugin') });
  if (!/ was not moved: uncommitted changes\. /.test(line || '')) throw new Error(`the catch-up gave no line for a dirty checkout: ${line}`);
  return line;
}

// The slow-CI line's note at its longest: three lopsided findings with names at the 120-character cap.
const SLOW_CI_NOTE = Object.freeze({ name: REPOSITORY, findings: [1, 2, 3].map(n => ({ code: 'speed.lopsided', slow: `${n}${'s'.repeat(119)}`, slow_seconds: 7200, fast: `${n}${'f'.repeat(119)}`, fast_seconds: 60 })) });

// A scratch git repository with REPOSITORY as its origin, whose merged binding this computer read last
// with a later read failed (the ENABLED line at its longest), in a scratch user state.
function scratchRepository(folder, state) {
  const repo = path.join(folder, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = args => childProcess.execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '--quiet']);
  git(['remote', 'add', 'origin', `https://github.com/${REPOSITORY}.git`]);
  const registryPath = path.join(folder, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const registryOptions = { registryPath, testOnly: true, home: path.join(folder, 'home') };
  const governance = script('toolkit-governance-state.cjs');
  const cache = script('toolkit-governance-binding.cjs');
  const identity = governance.readIdentity(repo);
  const text = JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: REPOSITORY, governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-EX-' }],
    store: { kind: 'github', repository: 'example-owner/evidence-store', branch: 'main', path: 'state/' }, required_checks: ['validate'] });
  cache.writeCache(path.dirname(registryPath), { schema: cache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical, default_branch: 'main',
    commit: '0'.repeat(40), fetched_at: state.merged?.fetched_at || new Date().toISOString(), status: 'present', text, problem: null,
    bytes_sha256: require('node:crypto').createHash('sha256').update(text, 'utf8').digest('hex'),
    ...(state.merged?.refresh_error ? { refresh_error: state.merged.refresh_error, refresh_error_at: new Date().toISOString() } : {}) });
  return { repo, registryOptions, identity };
}

// What each entry point sends in an ENABLED repository, built by the entry points themselves on stubbed
// state, with the lines this file drives at their longest: [{ host, part, text, pieces }], `pieces`
// naming the known lines the text holds, for the failure message.
function sessionTexts(gate) {
  const hook = script('toolkit-governance-hook.cjs');
  const codexStart = script('toolkit-codex-session-start.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-startup-text-'));
  const saved = { PLUGIN_ROOT: process.env.PLUGIN_ROOT, log: console.log };
  try {
    const worst = longestEnabledState(gate);
    // The cloud text reads the state from this computer's cache, where the read's age is recorded.
    const aged = longestEnabledState(gate, { aged: true });
    const { repo, registryOptions, identity } = scratchRepository(folder, aged);
    const state = { ...worst, programme_records_bind: true, repository: REPOSITORY, repository_id: identity.repository_id, root: repo };
    const rows = worstCopyRows();
    const programmeDeps = { home: HOME, cloudWorkflowFindings: () => rows, permissions: () => ({ checked: true, app: 'Codex', missing: 99, stale: 99, repo: { missing: 1, stale: 1 } }) };
    const staleLines = gate.staleCopyLines(state, registryOptions, programmeDeps);
    const catchUp = worstCatchUp(folder);
    const slowLine = script('toolkit-slow-ci.cjs').sessionStartLine(SLOW_CI_NOTE);
    const copy = rulesCopy(gate);
    // The entry points' own gate, with this session start's GitHub reads and records left out.
    const base = { ...gate, startSession() {}, waitingQuestionLine: () => '' };
    const options = {
      gate: base, registryOptions, home: path.join(folder, 'home'), userHome: path.join(folder, 'home'), stateReader: () => state, programmeDeps,
      repoCatchUp: { catchUp: () => catchUp }, slowCi: { peek: () => ({ note: SLOW_CI_NOTE, markShown: () => true }) }, keepThis: { text: () => '' },
      mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) },
    };
    const desktop = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' };
    const contextOf = output => output?.hookSpecificOutput?.additionalContext || '';
    const start = (source, environment) => contextOf(hook.respond('SessionStart', { cwd: repo, session_id: 'startup-text', source }, { ...options, environment, sessionRules: { record() {}, forget() {} } }));
    const message = given => contextOf(hook.respond('UserPromptSubmit', { cwd: repo, session_id: 'startup-text', prompt: 'Carry on.' }, {
      ...options, environment: {}, deadline: require('node:perf_hooks').performance.now() + 60000, staleNotes: () => staleLines,
      sessionRules: { given: () => given, record() {}, forget() {} } }));
    const cloudGate = { ...base, cloudSessionText: (cwd, given) => gate.cloudSessionText(cwd, { ...given, staleCopies: target => gate.staleCopyLines(target, registryOptions, programmeDeps) }) };
    const cloud = contextOf(hook.respond('SessionStart', { cwd: repo, session_id: 'startup-text', source: 'startup' }, { ...options, gate: cloudGate, environment: { CLAUDE_CODE_REMOTE: 'true' } }));
    // Codex prints its whole output; the bridge fails here, so its one-line warning stands in for it.
    const printed = [];
    console.log = (...args) => printed.push(args.join(' '));
    try {
      codexStart.main(codexStart.HOOK_ARGS, { bridge: { run: () => ({ status: 1 }) }, input: { hook_event_name: 'SessionStart', session_id: 'startup-text', source: 'startup', cwd: repo }, environment: {},
        gate: { ...base, sessionLine: (cwd, given) => gate.sessionLine(cwd, { ...given, registryOptions, stateReader: () => state, programmeDeps }) },
        catchUp: { catchUp: () => catchUp }, slowCi: { note: () => SLOW_CI_NOTE } });
    } finally { console.log = saved.log; }
    const lines = {
      'governed rules': copy.text, 'ENABLED line': gate.decidedLine(state, null, 'the Toolkit-governed rules below'), 'ENABLED line (age recorded)': gate.decidedLine(aged),
      'ENABLED line (rules with the message)': gate.decidedLine(state, null, 'the Toolkit-governed rules, which Toolkit adds to the first message after a chat starts or resumes'),
      'stale-copy line': staleLines.join('\n'), 'catch-up line': catchUp, 'slow-CI line': slowLine, 'desktop asking line': hook.ASKING_LINE, 'cloud line': hook.CLOUD_LINE,
      'Codex bridge warning': codexStart.WARNING,
    };
    const entries = [
      ['Claude Code', 'session start after a compaction, ENABLED repository on a computer (desktop app)', start('compact', desktop)],
      ['Claude Code', 'session start of a new chat, ENABLED repository on a computer (desktop app)', start('startup', desktop)],
      ['Claude Code', 'first message of a chat, ENABLED repository on a computer (the governed rules)', message(null)],
      ['Claude Code', 'message after Toolkit moved during the chat (the governed rules again, with the stale-copy notes)', message(`0.0.1:${'0'.repeat(12)}`)],
      ['Claude Code', 'session start, cloud session with one ENABLED repository', cloud],
      ['Codex', 'session start, ENABLED repository on a computer (whole output)', `${printed.join('\n')}\n`],
    ];
    return entries.map(([host, part, text]) => {
      if (!text.trim()) throw new Error(`${host}: ${part} sent nothing`);
      // The permissions line names this computer's own places, so it is found in the text.
      const permissions = text.match(/Toolkit permissions: [^\n]*?nothing waits on it\./);
      const known = { ...lines, 'permissions line': permissions ? permissions[0] : null };
      const pieces = Object.entries(known).filter(([, piece]) => piece && text.includes(piece));
      return { host, part, text, pieces };
    });
  } finally {
    process.env.PLUGIN_ROOT = saved.PLUGIN_ROOT;
    if (saved.PLUGIN_ROOT === undefined) delete process.env.PLUGIN_ROOT;
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

// What Toolkit ships, read from a checkout: the inputs measure() takes.
function load(root = ROOT) {
  const { renderBlock } = require('../../scripts/toolkit-managed-block.cjs');
  const { globalRulesBlock } = require('../../scripts/toolkit-global-rules.cjs');
  const gate = require('../../scripts/toolkit-governance-gate.cjs');
  const skillsRoot = path.join(root, 'skills');
  const skills = fs.readdirSync(skillsRoot).sort().filter(name => fs.existsSync(path.join(skillsRoot, name, 'SKILL.md'))).map(name => {
    const skill = fs.readFileSync(path.join(skillsRoot, name, 'SKILL.md'), 'utf8');
    const yamlFile = path.join(skillsRoot, name, 'agents', 'openai.yaml');
    const yaml = fs.existsSync(yamlFile) ? fs.readFileSync(yamlFile, 'utf8') : '';
    return {
      folder: name,
      name: frontmatterField(skill, 'name') || name,
      description: frontmatterField(skill, 'description'),
      whenToUse: frontmatterField(skill, 'when_to_use'),
      displayName: interfaceField(yaml, 'display_name'),
      shortDescription: interfaceField(yaml, 'short_description'),
      defaultPrompt: interfaceField(yaml, 'default_prompt'),
    };
  });
  return {
    globalBlock: renderBlock(globalRulesBlock(root)),
    rootAgents: read('AGENTS.md'),
    // The rules as every session gets them: the file with its version header (governedRulesCopy).
    governedRules: rulesCopy(gate).text,
    sessions: sessionTexts(gate),
    skills,
  };
}

// Each part of the startup text: { host, part, text, pieces, group, limit?, unit?, cap? }. A part with
// a limit is checked; `pieces` name what the text is made of, for the failure message; `group` gathers
// one field of every skill into one report row.
function measure(input) {
  const parts = [];
  const add = (host, part, text, check = null, pieces = null, group = null) => parts.push({ host, part, text, pieces, group, ...(check || {}) });
  // Instruction files: the user file with Toolkit's global block, as each app reads it, and this
  // repository's own AGENTS.md, which Claude Code also loads at session start here.
  const userFile = `${USER_SECTION}\n${input.globalBlock}\n`;
  add('Claude Code', 'global rules block (user CLAUDE.md)', input.globalBlock);
  add('Claude Code', 'user CLAUDE.md with the global rules block', userFile, { limit: LIMITS.claudeInstructionFile, unit: 'characters', cap: HARD_CAP }, [['global rules block', input.globalBlock], ['a typical user section', USER_SECTION]]);
  add('Claude Code', 'this repository\'s AGENTS.md', input.rootAgents, { limit: LIMITS.claudeInstructionFile, unit: 'characters', cap: HARD_CAP });
  const codexFiles = `${USER_SECTION}\n${input.globalBlock}\n\n${input.rootAgents}`.replace(/\n/g, '\r\n');
  add('Codex', 'global rules block (~/.codex/AGENTS.md)', input.globalBlock);
  add('Codex', 'user AGENTS.md and this repository\'s AGENTS.md together, with CRLF', codexFiles, { limit: LIMITS.codexAgentsFiles, unit: 'bytes', cap: HARD_CAP }, [['global rules block', input.globalBlock], ['root AGENTS.md', input.rootAgents], ['a typical user section', USER_SECTION]]);
  // Session text: what the entry points send in an ENABLED repository (sessionTexts).
  add('Claude Code and Codex', 'governed rules', input.governedRules);
  for (const session of input.sessions) add(session.host, session.part, session.text, { limit: LIMITS.hookText, unit: 'bytes', cap: HARD_CAP }, session.pieces);
  // Skills: each listing entry and each field an app checks.
  const listing = input.skills.map(skill => `- ${skill.name}: ${[skill.description, skill.whenToUse].filter(Boolean).join(' ')}`).join('\n');
  add('Claude Code', `skill listing, all ${input.skills.length} Toolkit skills`, listing);
  const field = (host, group, skill, text, limit) => add(host, `${group}: ${skill.folder}`, text, { limit, unit: 'characters', cap: 1 }, null, group);
  for (const skill of input.skills) {
    field('Claude Code', 'skill listing entry (description and when_to_use)', skill, [skill.description, skill.whenToUse].filter(Boolean).join(' '), LIMITS.claudeCodeListingEntry);
    field('Claude apps and Codex', 'skill description', skill, skill.description, LIMITS.skillDescription);
    field('Claude apps and Codex', 'skill name', skill, skill.name, LIMITS.skillName);
    if (skill.displayName) field('Codex', 'agents/openai.yaml display_name', skill, skill.displayName, LIMITS.codexDisplayName);
    if (skill.shortDescription) field('Codex', 'agents/openai.yaml short_description', skill, skill.shortDescription, LIMITS.codexInterfaceText);
    if (skill.defaultPrompt) field('Codex', 'agents/openai.yaml default_prompt', skill, skill.defaultPrompt, LIMITS.codexInterfaceText);
  }
  return parts;
}

// Characters are JavaScript string length, as Claude Code counts them; Codex counts characters as
// code points, never more than that.
const sizeIn = (text, unit) => (unit === 'bytes' ? bytes(text) : text.length);

// One line for each part over its limit, naming the app, the part, its size and what it is made of.
function check(parts) {
  const problems = [];
  for (const part of parts) {
    if (!part.limit) continue;
    const allowed = Math.floor(part.limit * part.cap);
    const size = sizeIn(part.text, part.unit);
    if (size <= allowed) continue;
    const of = part.cap < 1 ? ` (${Math.round(part.cap * 100)}% of the app's ${part.limit.toLocaleString('en-US')})` : '';
    const pieces = part.pieces ? `; made of ${part.pieces.map(([name, text]) => `${name} ${sizeIn(text, part.unit).toLocaleString('en-US')}`).join(', ')}` : '';
    problems.push(`${part.host}: ${part.part} is ${size.toLocaleString('en-US')} ${part.unit}, over ${allowed.toLocaleString('en-US')}${of}${pieces}. Shorten it, or move detail into a file read when needed.`);
  }
  return problems;
}

// The measurement as Markdown: every part with its characters, UTF-8 bytes, estimated tokens and,
// where it is checked, the limit it is checked against; one skill field is one row, its largest.
function report(parts) {
  const number = value => value.toLocaleString('en-US');
  const shown = [];
  for (const part of parts) {
    if (!part.group) { shown.push(part); continue; }
    const members = parts.filter(other => other.group === part.group);
    if (members[0] !== part) continue;
    const largest = members.reduce((most, other) => (sizeIn(other.text, other.unit) > sizeIn(most.text, most.unit) ? other : most));
    shown.push({ ...largest, part: `${part.group}, largest of ${members.length} (${largest.part.slice(part.group.length + 2)})` });
  }
  const rows = shown.map(part => `| ${part.host} | ${part.part} | ${number(part.text.length)} | ${number(bytes(part.text))} | ${number(tokens(part.text))} | ${part.limit ? `${number(Math.floor(part.limit * part.cap))} ${part.unit}${part.cap < 1 ? ` (95% of ${number(part.limit)})` : ''}` : 'not checked'} |`);
  return [
    '| App | Part | Characters | UTF-8 bytes | Est. tokens | Checked against |',
    '|---|---|---:|---:|---:|---|',
    ...rows,
    '',
    `Estimated tokens are UTF-8 bytes / ${BYTES_PER_TOKEN}, Codex's own approximation. Session text is what the entry points sent on stubbed state, each driven line at its longest.`,
    '',
    'Not checked:',
    ...NOT_CHECKED.map(line => `- ${line}`),
  ].join('\n');
}

module.exports = Object.freeze({ BRIDGE_INSTALLED_LINES, HARD_CAP, LIMITS, NOT_CHECKED, USER_SECTION, check, frontmatterField, load, measure, report, tokens });

if (require.main === module) process.stdout.write(`${report(measure(load()))}\n`);
