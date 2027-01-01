'use strict';

// Toolkit's startup text: what Claude Code, Codex and the Claude apps load from Toolkit before the
// first prompt, measured part by part, and the real app limits each part must stay under. Toolkit sets
// no size budget of its own here (owner records INT-TK421-1686 and INT-TK2068-1): every limit below is
// the app's own, cited beside the number, and a limit that could not be confirmed is left out (listed
// in NOT_CHECKED). Text whose size changes from session to session is capped at 95% of the limit, as
// INT-TK421-1686 asks; a fixed field the app reads as written is checked at the limit itself.
//
// The session text is what the hooks themselves send: each entry point (the Claude Code hook's session
// start and message, Codex's session start, the bridge's update problem line) runs on stubbed state in a
// scratch folder, with each line it can add that this file drives at its longest wording (sessionTexts).
// Every line the scanned senders (SCANNED) can word is listed in SENT_LINES as driven, named in NOT_CHECKED
// or never sent there, and a test reads their code (sentLines) so a new line fails until it is listed.
//
// node repo/tests/support/startup-text.cjs prints the measurement as Markdown, for the evidence store.
// repo/tests/startup-text-limits.test.cjs fails CI when a part passes its limit, naming the part.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { parseScript } = require('./pinned-parser.cjs');
const { quietGit } = require('./quiet-git.cjs');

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

// Every line the senders below can put in a session text or a message in an ENABLED repository, found
// in their code by sentLines, with how this check treats it: 'driven' (measured at its longest by
// sessionTexts, under its piece name), 'named' (in NOT_CHECKED, under its group) or 'other' (never in
// that text, with why; `guard` is words the condition that keeps it out holds). A line in the code with
// no entry fails the test, so a new line is named before it ships. Keyed by file, the function or
// constant it is in, and its opening words (entryFor).
const SENT_LINES = Object.freeze([
  // toolkit-governance-gate.cjs: the computer session start (verdictLine) and the cloud one.
  { file: 'toolkit-governance-gate.cjs', fn: 'verdictLine', opens: 'Toolkit governance: not decided yet, so this repository coun', how: 'other', why: 'an undecided repository, never an ENABLED one' },
  { file: 'toolkit-governance-gate.cjs', fn: 'verdictLine', opens: 'Checkpoint: ${} more session${} here also failed their last ', how: 'named', group: 'computer', name: 'the checkpoint lines, which shrink or drop to fit' },
  { file: 'toolkit-governance-gate.cjs', fn: 'programmeLines', opens: 'Checkpoint: last turn\'s record failed for ${}: ${} (${}); s', how: 'named', group: 'computer', name: 'the checkpoint lines, which shrink or drop to fit' },
  { file: 'toolkit-governance-gate.cjs', fn: 'UNCHECKED_LINE', opens: 'Toolkit governance: this computer has not checked the Govern', how: 'named', group: 'computer', name: 'the first-check line (this computer has not checked the Governance App and the evidence store yet)' },
  { file: 'toolkit-governance-gate.cjs', fn: 'heldBlock', opens: 'Toolkit governance: held until setup is complete. In your fi', how: 'named', group: 'computer', name: 'the held-setup block' },
  { file: 'toolkit-governance-gate.cjs', fn: 'heldBlock', opens: 'Held: ${}', how: 'named', group: 'computer', name: 'the held-setup block' },
  { file: 'toolkit-governance-gate.cjs', fn: 'heldBlock', opens: 'Local copy: ${}', how: 'named', group: 'computer', name: 'the held-setup block' },
  { file: 'toolkit-governance-gate.cjs', fn: 'heldBlock', opens: 'Setup: ${}', how: 'named', group: 'computer', name: 'the held-setup block' },
  { file: 'toolkit-governance-ready.cjs', fn: 'HELD', opens: 'Governance is on but held until setup is complete: programme', how: 'named', group: 'computer', name: 'the held-setup block' },
  { file: 'toolkit-governance-gate.cjs', fn: 'permissionsLine', opens: 'Toolkit permissions: ${}\'s Toolkit permission lines ${} are ', how: 'driven', name: 'permissions line' },
  { file: 'toolkit-governance-gate.cjs', fn: 'NO_CONTROLLER_LINE', opens: 'No controller yet: type controller takeover in a new chat to', how: 'named', group: 'computer', name: 'the no-controller line' },
  { file: 'toolkit-governance-gate.cjs', fn: 'stalePinLines', opens: '\u26a0\ufe0f Stale Toolkit copies: a refresh would change ${}${}. Cont', how: 'driven', name: 'stale-copy line' },
  { file: 'toolkit-governance-gate.cjs', fn: 'stalePinLines', opens: '\u26a0\ufe0f Toolkit checkout shallow: ${} ${} made by a Toolkit commi', how: 'named', group: 'computer', name: 'the stale-copy line\'s other two forms (Toolkit checkout shallow, Toolkit checkout behind)' },
  { file: 'toolkit-governance-gate.cjs', fn: 'stalePinLines', opens: '\u26a0\ufe0f Toolkit checkout behind: this computer\'s Toolkit checkout', how: 'named', group: 'computer', name: 'the stale-copy line\'s other two forms (Toolkit checkout shallow, Toolkit checkout behind)' },
  { file: 'toolkit-governance-gate.cjs', fn: 'unavailableText', opens: 'Toolkit: couldn\'t check governance (${}). Continue with the ', how: 'named', group: 'short', name: 'the line that governance could not be checked' },
  { file: 'toolkit-governance-gate.cjs', fn: 'governedRules', opens: 'Toolkit could not read its governed rules, so this session h', how: 'named', group: 'short', name: 'the line that this copy could not read its governed rules' },
  { file: 'toolkit-governance-gate.cjs', fn: 'CLOUD_UNDECIDED', opens: 'Toolkit governance: not decided yet, so this repository coun', how: 'other', why: 'an undecided repository, never an ENABLED one' },
  { file: 'toolkit-governance-gate.cjs', fn: 'cloudSessionText', opens: 'Repositories in this session:\n${}${}${}', how: 'driven', name: 'cloud repository lines' },
  // toolkit-governance-parts.cjs and toolkit-governance-finish.cjs: lines verdictLine joins whole.
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: the Governance App is not set up on ${} ', how: 'named', group: 'computer', name: 'the Governance App lines (not set up, partly set up)' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: the Governance App is only partly set up', how: 'named', group: 'computer', name: 'the Governance App lines (not set up, partly set up)' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: the evidence store ${} named in the prog', how: 'named', group: 'computer', name: 'the evidence store line' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: ${}\'s settings have drifted from what go', how: 'named', group: 'computer', name: 'the settings-drift line' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Once you have done what the user asked, run node ${} setup', how: 'named', group: 'computer', name: 'the settings-drift line' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'In your first reply, tell the user once, in one line, what d', how: 'named', group: 'computer', name: 'the settings-drift line' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: Toolkit cannot confirm default-branch pr', how: 'named', group: 'computer', name: 'the line that default-branch protection cannot be confirmed because of workflow files' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: GitHub refused to start ${}: GitHub stop', how: 'named', group: 'computer', name: 'the line that GitHub refused to start a workflow' },
  { file: 'toolkit-governance-parts.cjs', fn: 'sessionLines', opens: 'Toolkit governance: toolkit governance could not read ${} on', how: 'named', group: 'computer', name: 'the line for rows that could not be read' },
  { file: 'toolkit-governance-finish.cjs', fn: 'sessionLines', opens: 'Toolkit: the last governance setup run here stopped without ', how: 'named', group: 'computer', name: 'the setup-finish lines' },
  { file: 'toolkit-governance-finish.cjs', fn: 'sessionLines', opens: 'Toolkit: the governance turn-on is merged, so Toolkit is fin', how: 'named', group: 'computer', name: 'the setup-finish lines' },
  // The catch-up and slow-CI lines.
  { file: 'toolkit-repo-catchup.cjs', fn: 'behindLine', opens: 'Toolkit: local ${} is ${} behind origin/${} and was not move', how: 'driven', name: 'catch-up line' },
  { file: 'toolkit-repo-catchup.cjs', fn: 'movedLine', opens: 'Toolkit: brought local ${} up to date with origin/${} (${} t', how: 'named', group: 'computer', name: 'the catch-up line for a checkout it moved, which names the untracked files it replaced, up to 256 with no cap of its own' },
  { file: 'toolkit-slow-ci.cjs', fn: 'sessionStartLine', opens: 'Toolkit CI check: ${}. If this repository\'s CI is part of yo', how: 'driven', name: 'slow-CI line' },
  // Claude Code's hook and the rules refresh it sends with a message.
  { file: 'toolkit-governance-hook.cjs', fn: 'ASKING_LINE', opens: 'Asking the owner (the Claude desktop app; this stands over y', how: 'driven', name: 'desktop asking line' },
  { file: 'toolkit-claude-desktop-chat.cjs', fn: 'SCHEDULED_CHAT_LINE', opens: 'A scheduled task started this chat. To message another chat,', how: 'driven', name: 'scheduled chat line' },
  { file: 'toolkit-governance-hook.cjs', fn: 'CLOUD_LINE', opens: 'Toolkit governance (cloud session): the merge hold runs as o', how: 'driven', name: 'cloud line' },
  { file: 'toolkit-governance-hook.cjs', fn: 'respondSteady', opens: 'Toolkit could not record merge approvals from this message. ', how: 'named', group: 'claude', name: 'the line that merge approvals could not be recorded' },
  { file: 'toolkit-governance-hook.cjs', fn: 'firstRules', opens: 'Toolkit governance: ENABLED for this repository, but the Too', how: 'named', group: 'claude', name: 'the one-line pointer to the rules file, sent when the rules do not fit in the first message' },
  { file: 'toolkit-governance-hook.cjs', fn: 'TREE_MOVING', opens: 'Toolkit: an update was still writing Toolkit\'s files after 1', how: 'named', group: 'short', name: 'the line that an update was still writing Toolkit\'s files' },
  { file: 'toolkit-governance-hook.cjs', fn: 'failed', opens: 'Toolkit: the governance check failed, so nothing runs in thi', how: 'named', group: 'short', name: 'the line that the governance check failed' },
  { file: 'toolkit-session-rules.cjs', fn: 'refreshText', opens: 'Toolkit changed in this chat from ${} to ${}: ${} the ones g', how: 'driven', name: 'rules refresh head' },
  { file: 'toolkit-session-rules.cjs', fn: 'refreshText', opens: 'Toolkit\'s governed rules changed in this chat (Toolkit ${}):', how: 'named', group: 'claude', name: 'the refresh head for a rules change with no new version' },
  { file: 'toolkit-session-rules.cjs', fn: 'NOTES_UNREAD', opens: 'Repository notes: start a new chat to see them.', how: 'named', group: 'claude', name: 'the refresh\'s one-line notes, when the notes could not be read, do not fit or are none' },
  { file: 'toolkit-session-rules.cjs', fn: 'NOTES_NONE', opens: 'Repository notes: none from this Toolkit copy.', how: 'named', group: 'claude', name: 'the refresh\'s one-line notes, when the notes could not be read, do not fit or are none' },
  { file: 'toolkit-codex-session-start.cjs', fn: 'WARNING', opens: 'Toolkit SessionStart skipped optional maintenance safely. Ru', how: 'driven', name: 'Codex bridge warning' },
  // The bridge: everything it prints (PRINTS), at a session start or not.
  { file: 'toolkit-local-bridge.cjs', fn: 'printHelp', opens: 'expr:[\n    \'Toolkit Local Bridge updater\',\n    \'\',\n    \'Dry-', how: 'other', why: 'the --help text' },
  { file: 'toolkit-local-bridge.cjs', fn: 'maybePrintAgentRulesPreflight', opens: 'expr:seen.count > 1 ? `${message} (Seen at ${seen.count} ses', how: 'named', group: 'installed', name: 'a note on this repository\'s Toolkit files (instruction copies from an older setup, broken markers, or checks or rules that differ from the running copy or may come from a newer one), at every start while it holds' },
  { file: 'toolkit-local-bridge.cjs', fn: 'printGlobalRulesLine', opens: 'Toolkit global rules: ${}', how: 'driven', name: 'held global rules line' },
  { file: 'toolkit-local-bridge.cjs', fn: 'maybeRefreshCodexGlobalRules', opens: 'Toolkit global rules could not be refreshed (${}). Run `setu', how: 'named', group: 'codex', name: 'the line that the global rules could not be refreshed' },
  { file: 'toolkit-local-bridge.cjs', fn: 'printUpdateReportLine', opens: 'Toolkit: ${} (${}): ${}. ${}${}', how: 'driven', name: 'update problem line' },
  { file: 'toolkit-local-bridge.cjs', fn: 'printUpdateReportLine', opens: 'Toolkit local bridge sync complete.', how: 'named', group: 'installed', name: 'the sync complete line, after it wrote an update report that needs no action' },
  { file: 'toolkit-local-bridge.cjs', fn: 'runStagingReconciliation', opens: 'expr:output', how: 'other', why: 'a --reconcile-staging run, which the hooks never start' },
  { file: 'toolkit-local-bridge.cjs', fn: 'hookSafeWarning', opens: 'Toolkit local bridge hook skipped: ${}', how: 'named', group: 'installed', name: 'one line when the hook run was skipped or stopped with no update problem line' },
  { file: 'toolkit-local-bridge.cjs', fn: '(top)', opens: 'expr:hookSkipLine(error.message, recordHookSkip(process.argv', how: 'named', group: 'installed', name: 'one line when the hook run was skipped or stopped with no update problem line' },
  { file: 'toolkit-local-bridge.cjs', fn: 'runDelegatedRepoSync', opens: 'expr:result.stdout.trim()', how: 'other', why: 'a run that is not the hook', guard: '!args.hook' },
  { file: 'toolkit-local-bridge.cjs', fn: 'updateRepository', opens: 'Toolkit local bridge: ${}; skipping repo auto-update.', how: 'named', group: 'installed', name: 'two lines while another session start holds the update lock' },
  { file: 'toolkit-local-bridge.cjs', fn: 'updateRepository', opens: 'Toolkit: another session start is updating Toolkit on this c', how: 'named', group: 'installed', name: 'two lines while another session start holds the update lock' },
  { file: 'toolkit-local-bridge.cjs', fn: 'finalReport', opens: 'Toolkit already up to date.', how: 'other', why: 'a run that is not the hook', guard: '!args.hook' },
  { file: 'toolkit-local-bridge.cjs', fn: 'finalReport', opens: 'expr:JSON.stringify(finalAudit, null, 2)', how: 'other', why: 'an --audit run', guard: 'args.audit' },
  { file: 'toolkit-local-bridge.cjs', fn: 'printNotice', opens: 'expr:notice', how: 'named', group: 'installed', name: 'the update notice after this start moved Toolkit, with the memory tidy line after it' },
  { file: 'toolkit-local-bridge.cjs', fn: 'printNotice', opens: 'expr:removedNotes', how: 'named', group: 'installed', name: 'the update notice after this start moved Toolkit, with the memory tidy line after it' },
  { file: 'toolkit-local-bridge.cjs', fn: 'persistActiveWrite', opens: 'Toolkit local bridge: ${}; skipping sync.', how: 'named', group: 'installed', name: 'one line while another session holds the lock when this one comes to save its sync' },
  { file: 'toolkit-local-bridge.cjs', fn: 'persistActiveWrite', opens: 'Toolkit local bridge sync complete.', how: 'other', why: 'a run that is not the hook', guard: '!args.hook' },
  { file: 'toolkit-local-bridge.cjs', fn: 'isolatedProjectCommand', opens: 'expr:result', how: 'other', why: 'a --copy-antigravity-skills run, which the hooks never start' },
  { file: 'toolkit-local-bridge.cjs', fn: 'lockedSync', opens: 'Toolkit local bridge: ${}; skipping sync.', how: 'named', group: 'installed', name: 'one line while another session holds the lock when this one comes to save its sync' },
  { file: 'toolkit-local-bridge.cjs', fn: 'lockedSync', opens: 'expr:JSON.stringify(finalAudit, null, 2)', how: 'other', why: 'an --audit run', guard: 'args.audit' },
  { file: 'toolkit-local-bridge.cjs', fn: 'lockedSync', opens: 'Toolkit local bridge sync complete.', how: 'other', why: 'a run that is not the hook', guard: '!args.hook' },
  { file: 'toolkit-local-bridge.cjs', fn: 'lastRemoteCheck', opens: 'Toolkit: the record of the last update check could not be re', how: 'named', group: 'installed', name: 'one line when the record of the last update check could not be read' },
  { file: 'toolkit-local-bridge.cjs', fn: 'mendHub', opens: 'Toolkit local bridge: ${}; skipping sync.', how: 'named', group: 'installed', name: 'one line while another session holds the lock when this one comes to put the update record back' },
  { file: 'toolkit-local-bridge.cjs', fn: 'uninstalledClaudeCopy', opens: 'expr:line', how: 'named', group: 'copy', name: 'its own lines' },
  { file: 'toolkit-local-bridge.cjs', fn: 'uninstalledClaudeCopy', opens: 'expr:refreshReminder(lines, steps)', how: 'named', group: 'copy', name: 'its own lines' },
  { file: 'toolkit-local-bridge.cjs', fn: 'execute', opens: 'Toolkit local bridge: auto-sync disabled; run node repo/scri', how: 'named', group: 'installed', name: 'one line while automatic updates are turned off' },
  { file: 'toolkit-local-bridge.cjs', fn: 'execute', opens: 'expr:this.#mended', how: 'named', group: 'installed', name: 'one line when the update record was put back or made anew' },
  { file: 'toolkit-local-bridge.cjs', fn: 'execute', opens: 'expr:MISSING_LINE', how: 'named', group: 'installed', name: 'one line while Bash is missing' },
  { file: 'toolkit-local-bridge.cjs', fn: 'execute', opens: 'expr:JSON.stringify(audit, null, 2)', how: 'other', why: 'an --audit or dry run', guard: 'args.audit || !args.write' },
  { file: 'toolkit-local-bridge.cjs', fn: 'execute', opens: 'Toolkit local bridge: nothing configured to sync.', how: 'other', why: 'a run that is not the hook', guard: '!args.hook' },
]);

// Where sentLines looks: the functions and constants that word session text and messages, and every
// print of the bridge (its session-start output is what it prints). A sender outside this list is
// named in NOT_CHECKED by hand.
const SCANNED = Object.freeze([
  { file: 'toolkit-governance-gate.cjs', names: ['verdictLine', 'heldBlock', 'permissionsLine', 'programmeLines', 'stalePinLines', 'unavailableText', 'governedRules', 'cloudSessionText', 'UNCHECKED_LINE', 'NO_CONTROLLER_LINE', 'CLOUD_UNDECIDED'] },
  { file: 'toolkit-governance-parts.cjs', names: ['sessionLines'] },
  { file: 'toolkit-governance-finish.cjs', names: ['sessionLines'] },
  { file: 'toolkit-governance-ready.cjs', names: ['partLines', 'HELD'] },
  { file: 'toolkit-repo-catchup.cjs', names: ['behindLine', 'movedLine'] },
  { file: 'toolkit-slow-ci.cjs', names: ['sessionStartLine'] },
  { file: 'toolkit-governance-hook.cjs', names: ['respondSteady', 'firstRules', 'failed', 'slowCiLine', 'TREE_MOVING', 'ASKING_LINE', 'CLOUD_LINE'] },
  { file: 'toolkit-claude-desktop-chat.cjs', names: ['SCHEDULED_CHAT_LINE'] },
  { file: 'toolkit-session-rules.cjs', names: ['refreshText', 'NOTES_UNREAD', 'NOTES_NONE'] },
  { file: 'toolkit-codex-session-start.cjs', names: ['sessionLines', 'main', 'WARNING'] },
  { file: 'toolkit-local-bridge.cjs', prints: true },
]);

// Each line the SCANNED code can word: [{ file, fn, text, guard }]. In the named functions and
// constants, every string that starts a sentence (a capital letter, the warning sign or a bracket, with
// a space in it); in a file read for its prints, the first argument of each call in PRINTS, with the
// condition of the nearest if around it as `guard`. `text` is the string (a template's texts joined by
// `${}`), or `expr:` and the code of an argument that is not text. The repository's
// scripts are read with the acorn dev dependency, as the readers-first check reads them, never run. A
// string that starts with a value (a template that opens with ${}) is not found.
const PRINTS = Object.freeze(['console.log', 'say.log', 'say.json']);
function sentLines() {
  const found = [];
  for (const { file, names = [], prints = false } of SCANNED) {
    const source = fs.readFileSync(path.join(SCRIPTS, file), 'utf8').replace(/\r\n/g, '\n');
    const { tree } = parseScript(`repo/scripts/${file}`, source);
    const code = node => source.slice(node.start, node.end);
    const owner = parents => {
      const fn = [...parents].reverse().find(node => node.type === 'FunctionDeclaration' || node.type === 'MethodDefinition');
      if (fn) return fn.type === 'MethodDefinition' ? fn.key.name : fn.id.name;
      const constant = parents.find(node => node.type === 'VariableDeclarator');
      return constant && parents.indexOf(constant) === 2 ? constant.id.name : '(top)';
    };
    const textOf = node => (node.type === 'TemplateLiteral' ? node.quasis.map(quasi => quasi.value.cooked).join('${}') : node.type === 'Literal' && typeof node.value === 'string' ? node.value : null);
    const walk = (node, parents) => {
      if (!node || typeof node.type !== 'string') return;
      if (prints && node.type === 'CallExpression' && PRINTS.includes(code(node.callee))) {
        const argument = node.arguments[0];
        const text = textOf(argument);
        const condition = [...parents].reverse().find(each => each.type === 'IfStatement');
        found.push({ file, fn: owner(parents), text: text !== null ? text : `expr:${code(argument)}`, guard: condition ? code(condition.test) : '' });
      } else if (!prints && parents.at(-1)?.type !== 'TemplateLiteral') {
        const text = textOf(node);
        const name = text === null ? null : owner(parents);
        if (text !== null && names.includes(name) && /^[A-Z\u26a0(]/u.test(text) && / /.test(text)) found.push({ file, fn: name, text, guard: '' });
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(child => walk(child, [...parents, node]));
        else if (value && typeof value.type === 'string') walk(value, [...parents, node]);
      }
    };
    walk(tree, []);
  }
  return found;
}

// The SENT_LINES entry for a line sentLines found: the one in its file and function whose opening words
// start its text and hold at least its first 40 characters (all of it when shorter), so a new line that
// only shares a short start with a listed one has no entry; else undefined.
const OPENS_AT_LEAST = 40;
const entryFor = line => SENT_LINES.find(entry => entry.file === line.file && entry.fn === line.fn && line.text.startsWith(entry.opens) && entry.opens.length >= Math.min(line.text.length, OPENS_AT_LEAST));

const namesIn = group => [...new Set(SENT_LINES.filter(line => line.how === 'named' && line.group === group).map(line => line.name))].join('; ');

// Limits and text left out, each with why: the app's own documentation or source gives no number
// Toolkit could check against, or a sender can send the line but sessionTexts does not drive it (the
// SENT_LINES groups, and by hand the lines of senders SCANNED does not read). The 95% cap leaves 500
// bytes of each hook text, and the lines named here can need more than that together.
const NOT_CHECKED = Object.freeze([
  'Claude Code skill listing total: a character budget that scales at 1% of the model\'s context window (skillListingBudgetFraction, code.claude.com/docs/en/skills); the docs do not say how 1% of the window becomes characters, and the budget is shared with every other plugin\'s skills. Over it, Claude Code drops the least-used skills\' descriptions. Measured, not checked.',
  'Codex skill list total: 2% of the context window in estimated tokens, or 8,000 characters when the window is not known; a configured max_context_tokens replaces the context window in that 2% (skill_metadata_budget in openai/codex codex-rs/ext/skills/src/render.rs, 0fc835be7b8d), and the budget is shared with every other skill Codex sees. Over it, Codex shortens descriptions, then leaves skills out. Measured, not checked.',
  `Session-start lines not driven, on a computer in both apps, each while its case holds (verdictLine in toolkit-governance-gate.cjs): ${namesIn('computer')}. The held-setup block takes the place of the setup-finish lines, the Governance App and evidence store lines, a catch-up line for a checkout that could not move, and the permissions line when the permission lines are a missing part; the other lines come beside it. Only the checkpoint lines shrink to fit; the others are joined whole.`,
  `Claude Code alone, on a computer, not driven: ${namesIn('claude')}; after a compaction, the line on a governance question still waiting for the owner and the facts kept for the chat, each only in the room left; in the first message, the waiting-start, typed-command and open-question lines, which take room before the rules; in a later message, the setup rows a newer release added with no value here, said once. Claude Code's session start never sends the out-of-date permissions line (its turn-end check shows that), and over 10,000 bytes the hook leaves out the desktop asking line.`,
  'Claude Code alone, in a cloud session, not driven: the lines of further repositories, which shrink or drop to fit, and, at the first compaction, the one line that this computer\'s records hold nothing for the chat, in the room left.',
  `Lines sent in place of the usual text, far below any limit: ${namesIn('short')}.`,
  `Claude Code alone, the bridge hook: its own session-start output, a hook output of its own with its own 10,000-byte limit, so it takes no room from the governance text. The installed plugin's bridge prints these lines, each only in its case: ${namesIn('installed')} (toolkit-local-bridge.cjs). A copy that is not the installed plugin prints ${namesIn('copy')}: the line that this Claude app chat runs the Toolkit copy from the claude.ai account, then what the bridge of this PC's Toolkit folder prints; the uninstalled-copy line; the line that this copy is older than the Toolkit repository it works in, in a cloud session too; and the app copy's refresh reminder. Of all these only the update problem line has a limit of its own, and it is measured alone, at that limit; no other one is shortened or dropped.`,
  `Codex alone, not driven: the bridge's own output, printed first (the installed plugin's lines above, ${namesIn('codex')}, and, at the one start that restored the global rules while nothing held them, or changed Codex's instruction limit, a line that says so in full); only its one-line warning, printed when the bridge fails, or the two lines an update problem can keep it printing together, on held global rules and on that problem, each at its own limit, are measured in its place. Codex takes one hook run's whole output under one 2,500-token limit, so all of it shares the limit with the governance text, and the governance text is not told the room the bridge took. After a compaction, the facts kept for the chat, in the room left of 8,000 bytes.`,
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
// A home folder that names no real person, and the paths the printed commands name under it: the
// repository's checkout and the installed Toolkit checkout. Fixed, so the size is the same on every
// computer and not that of a scratch folder.
const HOME = '/home/example-user';
const CHECKOUT = `${HOME}/work/${REPOSITORY.split('/')[1]}`;
const TOOLKIT_CHECKOUT = `${HOME}/.ai-agent-toolkit/source/ai-agent-toolkit`;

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

// The bridge's line for an update that needs action, for one app: its longest one when every check, the update
// (in one way, then in another) and the app's copy failed and stay open, then every start runs out of time, so
// the line has more to say than it has room for. The problems come from the bridge's own record of them
// (toolkit-update-report-causes.cjs), met by one start after another, and the bridge prints the line, here at
// its longest count. Every pair of ways the update can fail and every step that can run out of time after them
// is tried, and a line over the bridge's own limit for it fails here.
const UPDATE_APPS = Object.freeze({
  'claude-plugin': { appName: 'Claude Code', checks: ['update-record', 'helpers', 'global-rules', 'depth', 'env', 'antigravity-skills'], copy: '' },
  'codex-plugin': { appName: 'Codex', checks: ['global-rules', 'antigravity-skills'], copy: 'refresh-failed' },
});
function worstUpdateLine(app) {
  const { OpenProblems, REPO_ERRORS, lookedAt, problemsIn } = script('toolkit-update-report-causes.cjs');
  const { UPDATE_LINE_LIMIT, printUpdateReportLine } = script('toolkit-local-bridge.cjs');
  const { appName, checks, copy } = UPDATE_APPS[app];
  const report = '/toolkit-update-20261222-000000-99.md';
  const failedChecks = { status: 'action-required', looked: [], checks: checks.map(id => ({ id, status: 'action-required' })) };
  const failures = [...Object.values(REPO_ERRORS).filter(error => error !== REPO_ERRORS.READERS_BUSY).map(error => ({ status: 'skipped', error })),
    { status: 'validation-failed' }, { status: 'sync-delegation-failed' }];
  // What one start can run out of time on: a step of the update (the copy is then only compared, or its refresh
  // runs out of time too), or, in Claude Code, the check of the installation.
  const late = [...['git-out-of-time', 'validation-out-of-time'].map(status => ({ repo: { status }, nativePluginCache: { status: copy && 'stale' } })),
    { repo: { status: 'sync-out-of-time' }, nativePluginCache: { status: copy && 'refresh-out-of-time' } },
    ...(copy ? [] : [{ repo: { status: 'up-to-date' }, installCheck: { status: 'action-required', outOfTime: true } }])];
  const longer = (most, line) => (bytes(line) > bytes(most) ? line : most);
  const longestOver = starts => {
    let stored = null, longest = '';
    starts.forEach((context, index) => {
      const now = new Date(Date.UTC(2026, 11, 1, index)).toISOString();
      const open = new OpenProblems(stored, app);
      const found = problemsIn(context, { app, appName, retries: true, open, now });
      open.settle(found, lookedAt(context, app));
      const problems = open.ranked(found, now);
      open.meet(problems, { now, written: open.unwritten(problems, () => true), path: report });
      stored = open.value();
      // One of a long row of starts.
      longest = longer(longest, printedBy(() => printUpdateReportLine({ hook: true }, { actionRequired: { ...open.notice(problems, { written: report, now }), sessions: 99999 } })).trimEnd());
    });
    return longest;
  };
  const compared = { nativePluginCache: { status: copy && 'stale' } };
  const line = failures.flatMap(repo => failures.flatMap(next => late.map(stopped => longestOver([
    { repo: { status: 'up-to-date' }, installCheck: failedChecks, nativePluginCache: { status: copy, kind: 'helper-failed' } },
    { repo, ...compared }, { repo: next, ...compared }, stopped, stopped, stopped])))).reduce(longer);
  return atLimit(line, UPDATE_LINE_LIMIT);
}

// The bridge's line on Codex's global rules while something holds them, in each way they can be held, and at the
// start that also put back an edited block.
function worstRulesLine() {
  const { GLOBAL_RULES_LINE_LIMIT, printGlobalRulesLine } = script('toolkit-local-bridge.cjs');
  const rules = { harness: 'codex', display: '~/.codex/AGENTS.md', state: 'current', action: 'unchanged' };
  const broken = 'BEGIN GLOBAL-RULES without END';
  const limit = (state, detail) => ({ state, detail, action: 'held', display: '~/.codex/config.toml' });
  const held = [
    { files: [{ ...rules, state: 'broken', detail: broken }] },
    { files: [{ ...rules, state: 'not-utf8', detail: 'the file is not UTF-8 text (for example UTF-16), so Toolkit will not rewrite it' }] },
    { files: [rules], doc_limit: limit('invalid', `config.toml does not parse as TOML (${'an unexpected character '.repeat(20)})`) },
    { files: [rules], doc_limit: limit('ineffective', `project_doc_max_bytes is also set under ${Array.from({ length: 20 }, (each, index) => `profiles.example-${index}`).join(', ')}`) },
    { files: [{ ...rules, state: 'broken', detail: broken }], doc_limit: limit('broken', broken) },
    { files: [{ ...rules, action: 'restored' }], doc_limit: limit('broken', broken), backup_display: '~/.ai-agent-toolkit/backups/global-rules/2026-12-22T00-00-00-000Z' },
  ];
  const lines = held.map(result => printedBy(() => printGlobalRulesLine({ status: 'held', covered: [], ...result })).trimEnd());
  return atLimit(lines.reduce((most, line) => (bytes(line) > bytes(most) ? line : most)), GLOBAL_RULES_LINE_LIMIT);
}

// A line measured at the limit the bridge sets it: the longest one met, filled up to the limit.
function atLimit(line, limit) {
  if (bytes(line) > limit) throw new Error(`a line of the bridge is ${bytes(line)} bytes, over its limit of ${limit}: ${line}`);
  return line + ' '.repeat(limit - bytes(line));
}

// What `run` prints, through console.log or straight to standard output.
function printedBy(run) {
  const saved = { log: console.log, write: process.stdout.write };
  let printed = '';
  console.log = (...args) => { printed += `${args.join(' ')}\n`; };
  process.stdout.write = chunk => { printed += Buffer.from(chunk).toString('utf8'); return true; };
  try { run(); } finally { console.log = saved.log; process.stdout.write = saved.write; }
  return printed;
}

// A scratch git repository with REPOSITORY as its origin, whose merged binding this computer read last
// with a later read failed (the ENABLED line at its longest), in a scratch user state.
function scratchRepository(folder, state) {
  const repo = path.join(folder, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = args => childProcess.execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '--quiet']);
  quietGit(repo);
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

// What `withLine` holds that `without` does not: the text between their common start and end.
function added(without, withLine) {
  let start = 0;
  while (start < without.length && without[start] === withLine[start]) start += 1;
  let end = 0;
  while (end < without.length - start && without.at(-1 - end) === withLine.at(-1 - end)) end += 1;
  return withLine.slice(start, withLine.length - end).replace(/^\n+|\n+$/g, '');
}

// What each entry point sends in an ENABLED repository, built by the entry points themselves on stubbed
// state, with the lines this file drives at their longest: [{ host, part, text, pieces }], `pieces`
// naming the known lines the text holds, for the failure message.
function sessionTexts(gate) {
  const hook = script('toolkit-governance-hook.cjs');
  const codexStart = script('toolkit-codex-session-start.cjs');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-startup-text-'));
  const saved = { PLUGIN_ROOT: process.env.PLUGIN_ROOT };
  try {
    const worst = longestEnabledState(gate);
    // The cloud text reads the state from this computer's cache, where the read's age is recorded.
    const aged = longestEnabledState(gate, { aged: true });
    const { repo, registryOptions, identity } = scratchRepository(folder, aged);
    const state = { ...worst, programme_records_bind: true, repository: REPOSITORY, repository_id: identity.repository_id, root: CHECKOUT };
    const rows = worstCopyRows();
    const programmeDeps = { home: HOME, toolkitRoot: TOOLKIT_CHECKOUT, cloudWorkflowFindings: () => rows, permissions: () => ({ checked: true, app: 'Codex', missing: 99, stale: 99, repo: { missing: 1, stale: 1 } }) };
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
    // A scratch home for every entry point, so no marker in this computer's own home (an update running
    // beside the test) changes what it sends.
    const home = path.join(folder, 'home');
    const environment = extra => ({ HOME: home, USERPROFILE: home, ...extra });
    const desktop = environment({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' });
    // A chat a scheduled task started, by the app's own record of it in the scratch home.
    const chat = 'local_00000000-0000-4000-8000-000000000000';
    const localAppData = path.join(folder, 'local');
    const records = path.join(localAppData, 'Claude-Data', 'claude_fixture', 'claude-code-sessions', 'a', 'b');
    fs.mkdirSync(records, { recursive: true });
    fs.writeFileSync(path.join(records, `${chat}.json`), JSON.stringify({ sessionId: chat, scheduledTaskId: 'fixture-task' }));
    const scheduled = { ...desktop, CLAUDE_CODE_HOST_SESSION_ID: chat };
    const contextOf = output => output?.hookSpecificOutput?.additionalContext || '';
    const start = (source, environment) => contextOf(hook.respond('SessionStart', { cwd: repo, session_id: 'startup-text', source }, { ...options, environment, localAppData, sessionRules: { record() {}, forget() {} } }));
    const message = given => contextOf(hook.respond('UserPromptSubmit', { cwd: repo, session_id: 'startup-text', prompt: 'Carry on.' }, {
      ...options, environment: environment(), deadline: require('node:perf_hooks').performance.now() + 60000, staleNotes: () => staleLines,
      sessionRules: { given: () => given, record() {}, forget() {} } }));
    const cloudGate = { ...base, cloudSessionText: (cwd, given) => gate.cloudSessionText(cwd, { ...given, staleCopies: target => gate.staleCopyLines({ ...target, root: CHECKOUT }, registryOptions, programmeDeps) }) };
    const cloud = contextOf(hook.respond('SessionStart', { cwd: repo, session_id: 'startup-text', source: 'startup' }, { ...options, gate: cloudGate, environment: environment({ CLAUDE_CODE_REMOTE: 'true' }) }));
    // Codex prints its whole output, the bridge's first: here its one-line warning, when the bridge fails, or
    // the lines it prints together, at every start, while its rules are held and an update problem is open.
    const rulesLine = worstRulesLine();
    const updateLines = Object.fromEntries(Object.keys(UPDATE_APPS).map(app => [app, worstUpdateLine(app)]));
    const codex = run => printedBy(() => {
      codexStart.main(codexStart.HOOK_ARGS, { bridge: { run }, input: { hook_event_name: 'SessionStart', session_id: 'startup-text', source: 'startup', cwd: repo }, environment: environment(),
        gate: { ...base, sessionLine: (cwd, given) => gate.sessionLine(cwd, { ...given, registryOptions, stateReader: () => state, programmeDeps }) },
        catchUp: { catchUp: () => catchUp }, slowCi: { note: () => SLOW_CI_NOTE } });
    });
    // The permissions line whole: what Codex's session line holds with it and not without it.
    const codexLine = permissionsAtStart => gate.sessionLine(repo, { registryOptions, stateReader: () => state, programmeDeps, host: 'codex', permissionsAtStart });
    const permissions = added(codexLine(false), codexLine(true));
    if (!permissions.startsWith('Toolkit permissions: ')) throw new Error(`the permissions line was not found: ${permissions.slice(0, 80)}`);
    const lines = {
      'governed rules': copy.text, 'ENABLED line': gate.decidedLine(state, null, 'the Toolkit-governed rules below'), 'ENABLED line (age recorded)': gate.decidedLine(aged),
      'ENABLED line (rules with the message)': gate.decidedLine(state, null, 'the Toolkit-governed rules, which Toolkit adds to the first message after a chat starts or resumes'),
      'stale-copy line': staleLines.join('\n'), 'catch-up line': catchUp, 'slow-CI line': slowLine, 'desktop asking line': hook.ASKING_LINE, 'scheduled chat line': script('toolkit-claude-desktop-chat.cjs').SCHEDULED_CHAT_LINE, 'cloud line': hook.CLOUD_LINE,
      'Codex bridge warning': codexStart.WARNING, 'permissions line': permissions,
      'held global rules line': rulesLine, 'update problem line': updateLines['claude-plugin'], 'update problem line (Codex)': updateLines['codex-plugin'],
    };
    const entries = [
      ['Claude Code', 'session start after a compaction, ENABLED repository on a computer (desktop app)', start('compact', desktop)],
      ['Claude Code', 'session start after a compaction in a chat a scheduled task started, ENABLED repository on a computer (desktop app)', start('compact', scheduled)],
      ['Claude Code', 'session start of a new chat, ENABLED repository on a computer (desktop app)', start('startup', desktop)],
      ['Claude Code', 'first message of a chat, ENABLED repository on a computer (the governed rules)', message(null)],
      ['Claude Code', 'message after Toolkit moved during the chat (the governed rules again, with the stale-copy notes)', message(`0.0.1:${'0'.repeat(12)}`)],
      ['Claude Code', 'session start, cloud session with one ENABLED repository', cloud],
      ['Claude Code', 'session start, the bridge hook\'s own output with an update that needs action', `${updateLines['claude-plugin']}\n`],
      ['Codex', 'session start, ENABLED repository on a computer (whole output)', codex(() => ({ status: 1 }))],
      ['Codex', 'session start with held global rules and an update that needs action, ENABLED repository on a computer (whole output)', codex(() => { console.log(rulesLine); console.log(updateLines['codex-plugin']); return { status: 0 }; })],
    ];
    return entries.map(([host, part, text]) => {
      if (!text.trim()) throw new Error(`${host}: ${part} sent nothing`);
      const pieces = Object.entries(lines).filter(([, piece]) => piece && text.includes(piece));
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
  add('Codex', 'user AGENTS.md and this repository\'s AGENTS.md together, with CRLF', codexFiles, { limit: LIMITS.codexAgentsFiles, unit: 'bytes', cap: HARD_CAP }, [['global rules block', input.globalBlock], ['root AGENTS.md', input.rootAgents], ['a typical user section', USER_SECTION]].map(([name, text]) => [name, text.replace(/\n/g, '\r\n')]));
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

// The text with each named piece taken out once, longest first: what no piece accounts for.
function leftOver(text, pieces) {
  let rest = text;
  for (const [, piece] of [...pieces].sort((a, b) => b[1].length - a[1].length)) {
    const at = rest.indexOf(piece);
    if (at >= 0) rest = rest.slice(0, at) + rest.slice(at + piece.length);
  }
  return rest;
}

// One line for each part over its limit, naming the app, the part, its size and what it is made of:
// its named pieces and, as `other text`, the rest.
function check(parts) {
  const problems = [];
  for (const part of parts) {
    if (!part.limit) continue;
    const allowed = Math.floor(part.limit * part.cap);
    const size = sizeIn(part.text, part.unit);
    if (size <= allowed) continue;
    const of = part.cap < 1 ? ` (${Math.round(part.cap * 100)}% of the app's ${part.limit.toLocaleString('en-US')})` : '';
    const pieces = part.pieces ? `; made of ${[...part.pieces, ['other text', leftOver(part.text, part.pieces)]].map(([name, text]) => `${name} ${sizeIn(text, part.unit).toLocaleString('en-US')}`).join(', ')}` : '';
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

module.exports = Object.freeze({ HARD_CAP, LIMITS, NOT_CHECKED, SENT_LINES, USER_SECTION, check, entryFor, frontmatterField, leftOver, load, measure, report, sentLines, tokens });

if (require.main === module) process.stdout.write(`${report(measure(load()))}\n`);
