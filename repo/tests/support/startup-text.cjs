'use strict';

// Toolkit's startup text: what Claude Code, Codex and the Claude apps load from Toolkit before the
// first prompt, measured part by part, and the real app limits each part must stay under. Toolkit sets
// no size budget of its own here (owner records INT-TK421-1686 and INT-TK2068-1): every limit below is
// the app's own, cited beside the number, and a limit that could not be confirmed is left out (listed
// in NOT_CHECKED). Text whose size changes from session to session is capped at 95% of the limit, as
// INT-TK421-1686 asks; a fixed field the app reads as written is checked at the limit itself.
//
// node repo/tests/support/startup-text.cjs prints the measurement as Markdown, for the evidence store.
// repo/tests/startup-text-limits.test.cjs fails CI when a part passes its limit, naming the part.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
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

// Limits and text left out, each with why: the app's own documentation or source gives no number
// Toolkit could check against, or the text is not measured.
const NOT_CHECKED = Object.freeze([
  'Claude Code skill listing total: a character budget that scales at 1% of the model\'s context window (skillListingBudgetFraction, code.claude.com/docs/en/skills); the docs do not say how 1% of the window becomes characters, and the budget is shared with every other plugin\'s skills. Over it, Claude Code drops the least-used skills\' descriptions. Measured, not checked.',
  'Codex skill list total: 2% of the context window in estimated tokens, or 8,000 characters when the window is not known; a configured max_context_tokens replaces both (skill_metadata_budget in openai/codex codex-rs/ext/skills/src/render.rs, 0fc835be7b8d), shared with every other skill Codex sees. Over it, Codex shortens descriptions, then leaves skills out. Measured, not checked.',
  'Session-start lines that come only some of the time, in both apps on a computer: the local catch-up line that leads the text, the held-setup block, the setup-finish lines, the line that this computer has not checked the Governance App and the evidence store yet, the setup-parts lines, the stale-copy line, the no-controller line, the checkpoint lines, the slow-CI line and, after a compaction, the facts kept for the chat. Only the checkpoint lines shrink or drop to fit (fitLines in toolkit-governance-gate.cjs verdictLine), and the kept facts take only the room left; the others are joined whole. None of them is measured; the 95% cap leaves 500 bytes for them.',
  'Claude Code alone, on a computer: after a compaction, the line on a governance question still waiting for the owner, in the room left. It never gets the out-of-date permissions line at the start (its turn-end check shows that), and over 10,000 bytes the hook leaves out the desktop asking line. In a cloud session: the stale-copy lines under a repository and the lines of further repositories, which shrink or drop to fit, and, at the first compaction, the one line that this computer\'s records hold nothing for the chat, in the room left.',
  'Claude Code alone, the bridge hook: its own session-start output, a hook output of its own with its own 10,000-byte limit, so it takes no room from the governance text. It comes only from a copy that is not the installed plugin: the line that this Claude app chat runs the Toolkit copy from the claude.ai account, then what the bridge of this PC\'s Toolkit folder prints; the uninstalled-copy line; the line that this copy is older than the Toolkit repository it works in, in a cloud session too; and the app copy\'s refresh reminder. None of them is measured, shortened or dropped.',
  'Codex alone: the out-of-date permissions line, joined whole, and the bridge\'s own output (or its one-line warning), printed first. Codex takes one hook run\'s whole output under one 2,500-token limit, so all of it shares the limit with the governance text.',
]);

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const bytes = text => Buffer.byteLength(text, 'utf8');
const tokens = text => Math.ceil(bytes(text) / BYTES_PER_TOKEN);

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

// The longest line decidedLine words for an ENABLED repository: each state that keeps the rules, each
// read failure it can name and each way it words the age of the read that stands.
function longestEnabledLine(gate) {
  const { REFRESH_CAUSES, TRANSIENT_REFRESH_ERRORS } = require('../../scripts/toolkit-governance-binding.cjs');
  const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
  const states = [{ state: 'ENABLED', notes: [] }, { state: 'ENABLED', governed_effects_hold: true, notes: [] }];
  for (const code of TRANSIENT_REFRESH_ERRORS) {
    for (const fetched of [undefined, ago(0), ago(119), ago(23 * 60 + 30)]) states.push({ state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: code, fetched_at: fetched } });
  }
  for (const code of [...Object.keys(REFRESH_CAUSES), 'UNKNOWN_CODE', 'unknown-code', null]) states.push({ state: 'ENABLED', notes: ['could-not-check-governance'], merged: { refresh_error: code } });
  return states.map(state => gate.decidedLine(state)).reduce((most, line) => (bytes(line) > bytes(most) ? line : most));
}

// What Toolkit ships, read from a checkout: the inputs measure() takes.
function load(root = ROOT) {
  const { renderBlock } = require('../../scripts/toolkit-managed-block.cjs');
  const { globalRulesBlock } = require('../../scripts/toolkit-global-rules.cjs');
  const gate = require('../../scripts/toolkit-governance-gate.cjs');
  const hook = require('../../scripts/toolkit-governance-hook.cjs');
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
    enabledLine: longestEnabledLine(gate),
    askingLine: hook.ASKING_LINE,
    cloudLine: hook.CLOUD_LINE,
    skills,
  };
}

// A hand-written user section about the size of the owner's own (4,924 bytes): the user CLAUDE.md
// and ~/.codex/AGENTS.md hold it beside Toolkit's global block.
const USER_SECTION = `# My rules\n${'- A hand-written preference line of a typical length here.\n'.repeat(85)}`;
// A repository name of the longest usual length, for the cloud text's one repository line.
const CLOUD_REPOSITORY = `example-owner/${'a'.repeat(86)}`;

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
  // Session-start text in an ENABLED repository: the parts every session gets, at their longest. The
  // lines that come only some of the time are in NOT_CHECKED. Only the Claude Code hook adds the desktop
  // asking line (withAskingLine in toolkit-governance-hook.cjs); Codex gets the governance text alone.
  add('Claude Code and Codex', 'governed rules', input.governedRules);
  const computer = [input.enabledLine, input.governedRules, input.askingLine].join('\n\n');
  add('Claude Code', 'session-start text, ENABLED repository on a computer (desktop app)', computer, { limit: LIMITS.hookText, unit: 'bytes', cap: HARD_CAP }, [['governed rules', input.governedRules], ['ENABLED line', input.enabledLine], ['desktop asking line', input.askingLine]]);
  const codexStart = [input.enabledLine, input.governedRules].join('\n\n');
  add('Codex', 'session-start text, ENABLED repository on a computer', codexStart, { limit: LIMITS.hookText, unit: 'bytes', cap: HARD_CAP }, [['governed rules', input.governedRules], ['ENABLED line', input.enabledLine]]);
  const cloudHead = `Repositories in this session:\n- ${CLOUD_REPOSITORY}: ${input.enabledLine}\n\nThe Toolkit-governed rules below bind only ${CLOUD_REPOSITORY}.`;
  const cloud = [input.cloudLine, cloudHead, input.governedRules].join('\n\n');
  add('Claude Code', 'session-start text, cloud session with one ENABLED repository', cloud, { limit: LIMITS.hookText, unit: 'bytes', cap: HARD_CAP }, [['governed rules', input.governedRules], ['cloud line', input.cloudLine], ['repository lines', cloudHead]]);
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
    `Estimated tokens are UTF-8 bytes / ${BYTES_PER_TOKEN}, Codex's own approximation.`,
    '',
    'Not checked:',
    ...NOT_CHECKED.map(line => `- ${line}`),
  ].join('\n');
}

module.exports = Object.freeze({ HARD_CAP, LIMITS, NOT_CHECKED, USER_SECTION, check, frontmatterField, load, measure, report, tokens });

if (require.main === module) process.stdout.write(`${report(measure(load()))}\n`);
