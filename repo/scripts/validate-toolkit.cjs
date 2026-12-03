#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const docContractSync = require('./sync-repo-doc-contract.cjs');
const agentInstructionSync = require('./sync-agent-instruction-shims.cjs');
const sourceLockAudit = require('./audit-project-source-locks.cjs');
const sourceWatchReviewState = require('./source-watch-review-state.cjs');
const surfaceAudit = require('./audit-published-surfaces.cjs');
const skillPortabilityAudit = require('./audit-skill-portability.cjs');
const plainReferences = require('./check-plain-references.cjs');
const versionAtMerge = require('./toolkit-version-at-merge.cjs');

function workspaceRootFromArgs(args = process.argv.slice(2)) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--workspace') return args[index + 1] || '';
    if (arg.startsWith('--workspace=')) return arg.slice('--workspace='.length);
  }
  return '';
}

const root = path.resolve(workspaceRootFromArgs() || process.env.TOOLKIT_WORKSPACE_ROOT || process.cwd());
const legacyProjectToken = '_' + 'projects';
const legacyPublisherToken = 'curated_' + 'output_for_ai';
const skillCreationOperationalEvidenceFields = [
  'existing_skill_review',
  'native_capability_review',
  'trigger',
  'invocation_mode_reason',
  'decision_reason',
  'unique_value',
  'runtime_footprint',
  'local_assets',
  'output_contract',
  'anti_bloat_review',
  'overlap_boundary',
  'safety_boundary',
  'third_party_audit',
  'canonical_ownership'
];
const skillCreationRoutingEvidenceFields = ['positive_routing_examples', 'negative_routing_examples'];
const skillCreationRecordKeys = Object.freeze([
  'anti_bloat_review',
  'canonical_ownership',
  'decision',
  'decision_reason',
  'existing_skill_review',
  'invocation_mode',
  'invocation_mode_reason',
  'local_assets',
  'native_capability_review',
  'negative_routing_examples',
  'output_contract',
  'overlap_boundary',
  'positive_routing_examples',
  'public_id',
  'public_name',
  'runtime_footprint',
  'safety_boundary',
  'source_provenance',
  'third_party_audit',
  'trigger',
  'unique_value',
  'validation'
]);
const skillProductMigrationEntryKeys = Object.freeze([
  'authority',
  'content_disposition',
  'disposition',
  'predecessor_ids',
  'reason',
  'sequence',
  'successor_ids',
  'transition_id'
]);
const ignoredDirs = new Set(['.git', 'node_modules', '_dist', 'dist', 'coverage', '.tmp', '.ai-agent-toolkit', '.n8n-local', '.n8n-production-cloudflare', '.to-sanitise', '.sanitised', '.n8n-workflow-backups', '.claude']);
const allowedRootEntries = new Set([
  '.git', '.github', '.gitattributes', '.gitignore', '.codex-plugin', '.claude-plugin', '.claude', '.agents',
  'AGENTS.md', 'CLAUDE.md', 'README.md', 'package.json', 'package-lock.json', 'repo', 'skills'
]);
const secretPatterns = [
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /AIza[0-9A-Za-z_-]{20,}/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/i,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /BEGIN [A-Z ]*PRIVATE KEY/
];
const executablePrefixes = [
  'repo/scripts/', 'repo/tests/', '.github/workflows/',
  // The copies every governed repository carries, the Toolkit's own included.
  '.github/scripts/',
  'skills/frontend-art-direction/tools/design-system-generator/scripts/',
  'skills/frontend-art-direction/tools/design-system-generator/tests/',
  'skills/external-operation-preflight/scripts/',
  'skills/n8n-workflow-transport/templates/helper-scripts/import-export-sync/',
  'skills/n8n-workflow-transport/templates/helper-scripts/sanitizer/',
  'skills/n8n-safety-router/scripts/', 'skills/github-program-reconciler/scripts/', 'skills/n8n-environment-setup/templates/.n8n-local/',
  'skills/n8n-environment-setup/templates/.n8n-production-cloudflare/',
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/scripts/', 'skills/secure-ci-cd/scripts/',
  'skills/host-observability/scripts/'
];
const executableExtensions = new Set(['.ps1', '.cmd', '.bat', '.cjs', '.mjs', '.js', '.ts', '.tsx', '.py', '.sh']);
const allowedTrackedTemplatePrefixes = [
  'skills/n8n-environment-setup/templates/.n8n-local/',
  'skills/n8n-environment-setup/templates/.n8n-production-cloudflare/'
];

function slash(value) {
  return value.split(path.sep).join('/');
}

function resolveRel(relPath) {
  return path.join(root, relPath);
}

function existsRel(relPath) {
  return fs.existsSync(resolveRel(relPath));
}

// The bytes as text, or null when they are not valid UTF-8. Setup and the bridge run this check on
// user computers, so it uses a fatal TextDecoder, which every Node release has, not buffer.isUtf8,
// which needs Node 18.14 or later. The byte order mark is kept for normalText to remove.
function utf8Text(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

// Text with no leading byte order mark and LF line ends.
function normalText(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

function readText(relPath) {
  return normalText(fs.readFileSync(resolveRel(relPath), 'utf8'));
}

function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

function walk(dir = root, entries = []) {
  if (!fs.existsSync(dir)) return entries;
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.isDirectory() && ignoredDirs.has(item.name)) continue;
    const fullPath = path.join(dir, item.name);
    const relPath = slash(path.relative(root, fullPath));
    entries.push({ fullPath, relPath, dirent: item });
    if (item.isDirectory()) walk(fullPath, entries);
  }
  return entries;
}

function listFiles() {
  return walk().filter((entry) => entry.dirent.isFile());
}

function fail(errors, message) {
  errors.push(message);
}

function parseFrontMatter(text) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return null;
  const end = normalized.indexOf('\n---', 4);
  if (end === -1) return null;
  const result = {};
  for (const line of normalized.slice(4, end).trim().split('\n')) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (match) result[match[1]] = surfaceAudit.yamlScalarText(match[2].trim());
  }
  return result;
}

function skillDirs() {
  const skillsRoot = resolveRel('skills');
  if (!fs.existsSync(skillsRoot)) return [];
  return fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => slash(path.relative(root, path.join(skillsRoot, entry.name))))
    .sort();
}

function markdownSection(text, heading) {
  const match = new RegExp(`^## ${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').exec(text);
  if (!match) return '';
  const rest = text.slice(match.index + match[0].length);
  const next = rest.search(/^##\s+/m);
  return next === -1 ? rest : rest.slice(0, next);
}

function parseSkillRouting(routing) {
  const routedSection = markdownSection(routing, 'Current Toolkit Skill Routing');
  const omittedSection = markdownSection(routing, 'Intentionally Omitted Skills');
  const routed = [...routedSection.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1]).sort();
  const omitted = [...omittedSection.matchAll(/^\|\s*`([^`]+)`\s*\|\s*([^|]+)\|/gm)]
    .map((match) => ({ name: match[1], reason: match[2].trim() }))
    .filter((entry) => entry.name !== 'Skill')
    .sort((left, right) => left.name.localeCompare(right.name));
  return { routed, omitted };
}

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
}

function validateRootTopology(errors) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (ignoredDirs.has(entry.name)) continue;
    if (!allowedRootEntries.has(entry.name)) fail(errors, `Unexpected root entry: ${entry.name}`);
  }
  if (existsRel(`${legacyProjectToken}/`)) fail(errors, `Legacy ${legacyProjectToken}/ tree must not exist`);
  if (existsRel('mcp')) fail(errors, 'Repo-wide mcp/ surface must not exist');
}

function validateForbiddenFiles(errors) {
  for (const entry of listFiles()) {
    const lower = entry.relPath.toLowerCase();
    const name = path.basename(entry.relPath);
    if (name === '.env' || (name.startsWith('.env.') && name !== '.env.example')) fail(errors, `Forbidden env file: ${entry.relPath}`);
    if (/\.(zip|tgz)$/i.test(name)) fail(errors, `Generated package artifact present: ${entry.relPath}`);
    if (/(?:\.live-(?:export|import)|\.credentials?|\.binding)\.json$/i.test(name)) fail(errors, `Sensitive runtime file present: ${entry.relPath}`);
    if (/\.(pem|key|p12|pfx)$/i.test(name) || name === 'id_rsa' || name === 'id_ed25519') fail(errors, `Private key/certificate file present: ${entry.relPath}`);
    if (lower.endsWith('/pack.json')) fail(errors, `Pack manifest is retired: ${entry.relPath}`);
  }
}

function validateSkills(errors) {
  for (const skillDir of skillDirs()) {
    const skillPath = `${skillDir}/SKILL.md`;
    if (!existsRel(skillPath)) {
      fail(errors, `${skillDir} missing SKILL.md`);
      continue;
    }
    if (!existsRel(`${skillDir}/README.md`) && !existsRel(`${skillDir}/INSTALL.md`)) fail(errors, `${skillDir} missing README.md or INSTALL.md`);
    const frontMatter = parseFrontMatter(readText(skillPath));
    if (!frontMatter?.name || !frontMatter.description) fail(errors, `${skillPath} missing frontmatter name or description`);
    if (frontMatter?.name !== path.posix.basename(skillDir)) fail(errors, `${skillPath} frontmatter name does not match its folder`);
    if (/[<>]/.test(String(frontMatter?.description || '').replace(/^[>|][+-]?\d*$/, ''))) fail(errors, `${skillPath} description contains angle brackets; claude.ai rejects XML tags in skill descriptions and strips them`);
  }
  validateStrictSkillYaml(errors);
}

// Skill frontmatter and skill metadata must load in every host, and some (Antigravity among them) use a
// strict YAML parser that refuses a file other hosts accept, such as a plain description holding ": ".
// Toolkit carries no YAML library, so these files are held to a small subset that every strict YAML 1.1
// or 1.2 parser accepts: valid UTF-8 text of `key: value` lines nested by spaces only (YAML reads a
// no-break or other Unicode space as text, never as indentation), keys of at most 1,024 characters
// that are neither a YAML 1.1 date nor a binary or hex number with no digits, `- value` list items, blank lines and whole-line comments, holding only characters YAML prints (no
// tab, control character or YAML 1.1 line break such as NEL). A value is a double-quoted string with
// valid escapes (a \u escape names a whole character, never half of a surrogate pair), a single-quoted
// string with '' for a quote, or a plain value that cannot be read as YAML syntax, a YAML 1.1 date or a
// binary or hex number with no digits.
const STRICT_YAML_CHARACTER = /[^\x20-\x7e\xa0-\u2027\u202a-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u;
const STRICT_YAML_DOUBLE = /^"(?:[^"\\]|\\(?:[0abtnvfre "\\\t N_LP]|x[0-9A-Fa-f]{2}|u(?![Dd][89A-Fa-f])[0-9A-Fa-f]{4}|U(?:0000(?![Dd][89A-Fa-f])[0-9A-Fa-f]{4}|000[1-9A-Fa-f][0-9A-Fa-f]{4}|0010[0-9A-Fa-f]{4})))*"$/;
const STRICT_YAML_SINGLE = /^'(?:[^']|'')*'$/;
const STRICT_YAML_INDICATOR = /^[-?:,[\]{}#&*!|>'"%@`]/;
// YAML 1.1's timestamp and its binary and hex integers with only underscores, as PyYAML resolves them.
const STRICT_YAML_DATE = /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt]|[ \t]+)[0-9]{1,2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?(?:[ \t]*(?:Z|[-+][0-9]{1,2}(?::[0-9]{2})?))?)$/;
const STRICT_YAML_EMPTY_NUMBER = /^[-+]?0[bx]_+$/;
const STRICT_YAML_KEY_LIMIT = 1024;
const STRICT_YAML_QUOTE_HINT = 'quote the value with double quotes';

function strictYamlValueProblem(value) {
  if (value.startsWith('"')) return STRICT_YAML_DOUBLE.test(value) ? null : 'is not one double-quoted string with valid escapes and nothing after it';
  if (value.startsWith("'")) return STRICT_YAML_SINGLE.test(value) ? null : "is not one single-quoted string with '' for each quote and nothing after it";
  if (STRICT_YAML_INDICATOR.test(value)) return `starts with the YAML character ${value[0]}; ${STRICT_YAML_QUOTE_HINT}`;
  if (value === '=' || value === '<<') return `is "${value}", which YAML 1.1 reads as a special tag; ${STRICT_YAML_QUOTE_HINT}`;
  if (STRICT_YAML_DATE.test(value)) return `looks like a date, which YAML 1.1 reads as a timestamp and PyYAML refuses when the date or time is impossible; ${STRICT_YAML_QUOTE_HINT}`;
  if (STRICT_YAML_EMPTY_NUMBER.test(value)) return `is a YAML 1.1 binary or hex number with no digits, which PyYAML refuses; ${STRICT_YAML_QUOTE_HINT}`;
  if (value.includes(': ')) return `holds ": ", which strict YAML reads as a nested key; ${STRICT_YAML_QUOTE_HINT}`;
  if (value.endsWith(':')) return `ends with ":", which strict YAML reads as a nested key; ${STRICT_YAML_QUOTE_HINT}`;
  if (value.includes(' #')) return `holds " #", which YAML reads as the start of a comment; ${STRICT_YAML_QUOTE_HINT}`;
  return null;
}

// Findings for one YAML document, each `line <n>: <reason>`; firstLine is the file line of text's first line.
function strictYamlFindings(text, firstLine = 1) {
  const findings = [];
  const levels = [];
  let open = { line: 0 };
  text.split('\n').forEach((raw, index) => {
    const line = firstLine + index;
    const finding = (reason) => findings.push(`line ${line}: ${reason}`);
    // A line that cannot be placed ends any open block, so one mistake gives one finding.
    const unplaced = (reason) => { open = null; return finding(reason); };
    const character = STRICT_YAML_CHARACTER.exec(raw)?.[0];
    if (character) {
      const code = `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      return unplaced(character === '\t'
        ? `holds a tab (${code}), which strict YAML refuses in indentation and reads as a separator after ":" or "-"; use spaces, or write \\t inside double quotes`
        : `holds the character ${code}, which strict YAML refuses or reads as a line break; delete it, or write it as an escape inside double quotes`);
    }
    if (/^ *(?:#.*)?$/.test(raw)) return;
    // Only spaces indent; trailing spaces are trimmed by a loop, as a / +$/ search is quadratic on a long run.
    const indent = /^ */.exec(raw)[0].length;
    const space = /^\s/u.exec(raw.slice(indent))?.[0];
    if (space) return unplaced(`is indented with U+${space.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}, which YAML reads as text, not indentation; indent with spaces only`);
    let end = raw.length;
    while (end > indent && raw[end - 1] === ' ') end -= 1;
    const body = raw.slice(indent, end);
    const item = /^-(?:[ ]+(.*))?$/.exec(body);
    const entry = item ? null : /^([A-Za-z0-9_][A-Za-z0-9_-]*):(?:[ ]+(.*))?$/.exec(body);
    if (!item && !entry) return unplaced('is not a `key: value` line or a `- value` list item');
    if (entry && entry[1].length > STRICT_YAML_KEY_LIMIT) finding(`has a key of ${entry[1].length} characters; strict YAML allows at most ${STRICT_YAML_KEY_LIMIT} in a key, so shorten it`);
    // A key is resolved like a plain value, so a date-like key or a number with no digits fails too.
    if (entry && STRICT_YAML_DATE.test(entry[1])) finding(`has the key ${entry[1]}, which YAML 1.1 reads as a date and PyYAML refuses when the date is impossible; rename the key`);
    if (entry && STRICT_YAML_EMPTY_NUMBER.test(entry[1])) finding(`has the key ${entry[1]}, which YAML 1.1 reads as a binary or hex number with no digits and PyYAML refuses; rename the key`);
    const parent = levels.at(-1);
    if (open && (!parent || indent > parent.indent)) {
      if (!parent && indent > 0) return unplaced('is indented, but nothing above it opens a block');
      levels.push({ indent, list: Boolean(item), keys: new Set() });
    } else {
      if (open) findings.push(`line ${open.line}: has no value and no indented block under it; give it a value`);
      open = null;
      while (levels.length && indent < levels.at(-1).indent) levels.pop();
      if (!levels.length || levels.at(-1).indent !== indent) return finding('is indented to a depth no earlier line uses');
    }
    open = null;
    const level = levels.at(-1);
    if (level.list !== Boolean(item)) return finding('mixes list items and keys at one depth');
    const value = (item ? item[1] : entry[2]) || '';
    if (entry) {
      if (level.keys.has(entry[1])) finding(`repeats the key ${entry[1]}`);
      level.keys.add(entry[1]);
      if (!value) {
        open = { line };
        return undefined;
      }
    } else if (!value) return finding('is an empty list item; give it a value');
    const problem = strictYamlValueProblem(value);
    if (problem) finding(`value ${problem}`);
    return undefined;
  });
  if (open && open.line) findings.push(`line ${open.line}: has no value and no indented block under it; give it a value`);
  return findings;
}

// The frontmatter of Markdown text passed through normalText (no BOM, LF line ends) as { text, firstLine }, or
// null when it has none: the lines between an opening `---` first line and the next line that is exactly `---`.
function frontMatterBlock(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  return end === -1 ? null : { text: lines.slice(1, end).join('\n'), firstLine: 2 };
}

function strictSkillYamlFiles() {
  const skills = skillDirs().flatMap((dir) => [`${dir}/SKILL.md`, `${dir}/agents/openai.yaml`]).filter(existsRel);
  const contracts = ['repo/contracts/third-party', 'repo/contracts/claude-projects']
    .flatMap((dir) => walk(resolveRel(dir)))
    .filter((entry) => entry.dirent.isFile() && entry.dirent.name === 'SKILL.md')
    .map((entry) => entry.relPath);
  return [...skills, ...contracts.sort()];
}

// Findings for one skill YAML file from its bytes: a Markdown file's frontmatter, any other file whole.
function strictSkillYamlFileFindings(relPath, bytes) {
  const decoded = utf8Text(bytes);
  if (decoded === null) return ['is not valid UTF-8 text; save it as UTF-8'];
  const text = normalText(decoded);
  const block = relPath.endsWith('.md') ? frontMatterBlock(text) : { text, firstLine: 1 };
  if (!block) return ['has no frontmatter block between --- lines'];
  return strictYamlFindings(block.text, block.firstLine);
}

function validateStrictSkillYaml(errors) {
  for (const relPath of strictSkillYamlFiles()) {
    for (const finding of strictSkillYamlFileFindings(relPath, fs.readFileSync(resolveRel(relPath)))) fail(errors, `${relPath} ${finding}; strict YAML hosts such as Antigravity refuse this file`);
  }
}

function trimValidationTarget(value) {
  return String(value).replace(/[),.;:!?\]}]+$/g, '');
}

function validationCommandTargetCandidates(command) {
  const source = String(command);
  const candidates = [];
  const pattern = /(?:^|[^A-Za-z0-9_-])((?:(?:[A-Za-z]:[\\/])|(?:\.{1,2}[\\/])|[\\/])?repo(?:[\\/]+[A-Za-z0-9._-]+)*[\\/]+(?:scripts|tests)(?:[\\/]+[^\s"'`),;:!?]+)*)/gi;
  for (const match of source.matchAll(pattern)) {
    const raw = trimValidationTarget(match[1]);
    if (!raw) continue;
    const start = match.index + match[0].length - match[1].length;
    candidates.push({ raw, preceding: start > 0 ? source[start - 1] : '' });
  }
  return candidates;
}

function isCanonicalValidationTarget(candidate) {
  const target = candidate.raw;
  if (candidate.preceding === '/' || candidate.preceding === '\\' || candidate.preceding === '.') return false;
  if (path.posix.isAbsolute(target) || path.win32.isAbsolute(target)) return false;
  if (!/^repo\/(?:scripts|tests)\//.test(target)) return false;
  const parts = target.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return false;
  return path.posix.normalize(target) === target;
}

function validationCommandTargetFinding(command) {
  for (const candidate of validationCommandTargetCandidates(command)) {
    if (!isCanonicalValidationTarget(candidate)) {
      return { target: candidate.raw, message: 'contains a noncanonical repository target spelling' };
    }
  }
  return null;
}

function validationCommandTargets(command) {
  return validationCommandTargetCandidates(command)
    .filter(isCanonicalValidationTarget)
    .map((candidate) => candidate.raw);
}

// One validation run reads the topology policy once; it checks hundreds of review fields.
let runTopologyPolicy;

function topologyPolicy() {
  return runTopologyPolicy === undefined ? surfaceAudit.validTopologyScopePolicy() : runTopologyPolicy;
}

function retiredSkillCreationReviewFinding(value) {
  const [atom] = surfaceAudit.detectRetiredTopologyAtoms(value, topologyPolicy());
  return atom ? { message: atom.message, family: atom.family, atomId: atom.id } : null;
}

function exactObjectKeys(value, expected) {
  return JSON.stringify(Object.keys(value).sort((left, right) => left.localeCompare(right))) === JSON.stringify([...expected].sort((left, right) => left.localeCompare(right)));
}

function skillPublicName(skill) {
  const text = readText(`skills/${skill}/SKILL.md`);
  return text.match(/^#\s+(.+?)\s*$/m)?.[1] || '';
}

function skillInvocationMode(errors, baselinePath, skill) {
  const metadataPath = `skills/${skill}/agents/openai.yaml`;
  if (!existsRel(metadataPath)) {
    fail(errors, `${baselinePath} cannot verify current invocation mode because ${metadataPath} is missing`);
    return null;
  }
  const match = readText(metadataPath).match(/^\s*allow_implicit_invocation:\s*(true|false)\s*$/m);
  if (!match) {
    fail(errors, `${baselinePath} cannot verify current invocation mode because ${metadataPath} lacks allow_implicit_invocation`);
    return null;
  }
  return match[1] === 'true' ? 'implicit' : 'explicit';
}

function validateSkillCreationReviewEvidence(errors, baselinePath, skill, review) {
  const canonicalOwnership = String(review.canonical_ownership || '');
  if (!/\bdirect[- ]canonical\b/i.test(canonicalOwnership)) {
    fail(errors, `${baselinePath} skill_creation_review.${skill}.canonical_ownership must state direct-canonical maintenance`);
  }
  if (!canonicalOwnership.includes(`skills/${skill}/`)) {
    fail(errors, `${baselinePath} skill_creation_review.${skill}.canonical_ownership must name skills/${skill}/ as the canonical skill surface`);
  }
  if (!/\brepo\/\*\*/i.test(canonicalOwnership)) {
    fail(errors, `${baselinePath} skill_creation_review.${skill}.canonical_ownership must name canonical repo/** maintenance paths`);
  }

  for (const field of skillCreationOperationalEvidenceFields) {
    const finding = retiredSkillCreationReviewFinding(review[field]);
    if (finding) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.${field} ${finding.message}`);
    }
  }
  for (const field of skillCreationRoutingEvidenceFields) {
    for (const example of review[field] || []) {
      const finding = retiredSkillCreationReviewFinding(example);
      if (finding) fail(errors, `${baselinePath} skill_creation_review.${skill}.${field} ${finding.message}`);
    }
  }

  const validation = Array.isArray(review.validation) ? review.validation : [];
  let hasRepositoryValidator = false;
  let hasFocusedValidation = false;
  for (const command of validation) {
    const commandText = String(command);
    const finding = retiredSkillCreationReviewFinding(commandText);
    if (finding) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.validation command ${finding.message}`);
    }
    const targetFinding = validationCommandTargetFinding(commandText);
    if (targetFinding) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.validation command ${targetFinding.message}: ${targetFinding.target}`);
    }
    if (/^node\s+repo\/scripts\/validate-toolkit\.cjs(?:\s|$)/.test(commandText.trim())) {
      hasRepositoryValidator = true;
    }
    for (const target of validationCommandTargets(commandText)) {
      if (!existsRel(target) || !fs.statSync(resolveRel(target)).isFile()) {
        fail(errors, `${baselinePath} skill_creation_review.${skill}.validation references missing current target ${target}`);
      }
      if (target === 'repo/scripts/validate-toolkit.cjs') hasRepositoryValidator = true;
      if (target.startsWith('repo/tests/')) hasFocusedValidation = true;
    }
  }
  if (!hasRepositoryValidator) {
    fail(errors, `${baselinePath} skill_creation_review.${skill}.validation must include node repo/scripts/validate-toolkit.cjs`);
  }
  if (!hasFocusedValidation) {
    fail(errors, `${baselinePath} skill_creation_review.${skill}.validation must include a current focused routing or skill check`);
  }
}

function validateSkillCreationGate(errors) {
  const baselinePath = 'repo/docs/skill-creation-center-baseline.json';
  let baseline;
  try {
    baseline = readJson(baselinePath);
  } catch (error) {
    fail(errors, `${baselinePath} is not valid JSON: ${error.message}`);
    return;
  }

  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) {
    fail(errors, `${baselinePath} must be an object`);
    return;
  }
  if (baseline.schema_version !== 3) fail(errors, `${baselinePath} schema_version must be 3`);
  for (const obsoleteField of ['grandfathered_skill_ids', 'reviewed_skill_ids']) {
    if (Object.prototype.hasOwnProperty.call(baseline, obsoleteField)) {
      fail(errors, `${baselinePath} must not contain obsolete or exemption authority field ${obsoleteField}`);
    }
  }
  if (!exactObjectKeys(baseline, ['schema_version', 'skill_creation_review', 'notes'])) {
    fail(errors, `${baselinePath} must contain only schema_version, skill_creation_review, and notes; duplicate or exemption authority is not allowed`);
  }
  if (typeof baseline.notes !== 'string' || baseline.notes.trim().length < 12) {
    fail(errors, `${baselinePath} notes must be a non-empty evidence string`);
  }
  const reviewMap = baseline.skill_creation_review;
  if (!reviewMap || typeof reviewMap !== 'object' || Array.isArray(reviewMap)) {
    fail(errors, `${baselinePath} skill_creation_review must be a keyed object`);
    return;
  }

  const currentSkills = skillDirs().map((relPath) => path.basename(relPath)).sort((left, right) => left.localeCompare(right));
  const currentSet = new Set(currentSkills);
  const mapIds = Object.keys(reviewMap).sort((left, right) => left.localeCompare(right));
  for (const skill of currentSkills) {
    if (!Object.prototype.hasOwnProperty.call(reviewMap, skill)) fail(errors, `${baselinePath} missing skill_creation_review evidence for current skill ${skill}`);
  }
  for (const skill of mapIds) {
    if (!currentSet.has(skill)) fail(errors, `${baselinePath} contains stale skill_creation_review evidence for non-current skill ${skill}`);
  }
  if (JSON.stringify(currentSkills) !== JSON.stringify(mapIds)) {
    fail(errors, `${baselinePath} skill_creation_review keys must exactly equal current skills/*/SKILL.md product IDs`);
  }

  for (const [skill, review] of Object.entries(reviewMap)) {
    if (!currentSet.has(skill)) continue;
    if (!review || typeof review !== 'object' || Array.isArray(review)) {
      fail(errors, `${baselinePath} skill_creation_review.${skill} must be an object`);
      continue;
    }
    if (!exactObjectKeys(review, skillCreationRecordKeys)) {
      fail(errors, `${baselinePath} skill_creation_review.${skill} must contain the complete exact schema-v3 evidence fields`);
    }
    for (const key of skillCreationOperationalEvidenceFields) {
      if (typeof review[key] !== 'string' || review[key].trim().length < 12) {
        fail(errors, `${baselinePath} skill_creation_review.${skill}.${key} must be a non-empty evidence string`);
      }
    }
    if (review.public_id !== skill) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.public_id must equal its keyed product ID`);
    }
    const currentPublicName = skillPublicName(skill);
    if (!currentPublicName || review.public_name !== currentPublicName) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.public_name must equal the current SKILL.md H1 title`);
    }
    for (const field of skillCreationRoutingEvidenceFields) {
      const examples = review[field];
      if (!Array.isArray(examples) || examples.length < 3 || examples.some((item) => typeof item !== 'string' || item.trim().length < 12)) {
        fail(errors, `${baselinePath} skill_creation_review.${skill}.${field} must contain at least three non-empty routing examples`);
      }
    }
    if (!['implicit', 'explicit'].includes(review.invocation_mode)) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.invocation_mode must be implicit or explicit`);
    }
    const currentInvocationMode = skillInvocationMode(errors, baselinePath, skill);
    if (currentInvocationMode && review.invocation_mode !== currentInvocationMode) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.invocation_mode must match current agents/openai.yaml truth ${currentInvocationMode}`);
    }
    if (!['retain_current_product', 'new_product'].includes(review.decision)) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.decision must be retain_current_product or new_product`);
    }
    if (!['first_party', 'third_party_audited', 'adapted_external', 'inspiration_only'].includes(review.source_provenance)) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.source_provenance is invalid`);
    }
    if (['third_party_audited', 'adapted_external'].includes(review.source_provenance) && !/skill-product-review/i.test(review.third_party_audit || '')) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.third_party_audit must name skill-product-review`);
    }
    if (!Array.isArray(review.validation) || review.validation.length === 0 || review.validation.some((item) => typeof item !== 'string' || !item.trim())) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.validation must list at least one validation command`);
    }
    if (!String(review.existing_skill_review || '').toLowerCase().includes(skill.toLowerCase())) {
      fail(errors, `${baselinePath} skill_creation_review.${skill}.existing_skill_review must mention ${skill}`);
    }
    validateSkillCreationReviewEvidence(errors, baselinePath, skill, review);
  }
}

function validateSkillProductMigrationLedger(errors) {
  const ledgerPath = 'repo/contracts/skill-product-migration-ledger.json';
  let ledger;
  try {
    ledger = readJson(ledgerPath);
  } catch (error) {
    fail(errors, `${ledgerPath} is not valid JSON: ${error.message}`);
    return;
  }
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) {
    fail(errors, `${ledgerPath} must be an object`);
    return;
  }
  if (!exactObjectKeys(ledger, ['schema_version', 'lifecycle', 'transitions', 'notes'])) {
    fail(errors, `${ledgerPath} must contain only schema_version, lifecycle, transitions, and notes`);
  }
  if (ledger.schema_version !== 1) fail(errors, `${ledgerPath} schema_version must be 1`);
  if (ledger.lifecycle !== 'transitional_until_s2_closure_review') {
    fail(errors, `${ledgerPath} lifecycle must identify the S2 closure review`);
  }
  if (typeof ledger.notes !== 'string' || ledger.notes.trim().length < 12) {
    fail(errors, `${ledgerPath} notes must be a non-empty contract string`);
  }
  if (!Array.isArray(ledger.transitions)) {
    fail(errors, `${ledgerPath} transitions must be an array`);
    return;
  }

  const currentSkills = new Set(skillDirs().map((relPath) => path.basename(relPath)));
  const transitionIds = new Set();
  const predecessorOwners = new Map();
  for (let index = 0; index < ledger.transitions.length; index += 1) {
    const entry = ledger.transitions[index];
    const label = `${ledgerPath} transitions[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      fail(errors, `${label} must be an object`);
      continue;
    }
    if (!exactObjectKeys(entry, skillProductMigrationEntryKeys)) {
      fail(errors, `${label} must contain the complete exact migration-entry fields`);
    }
    if (!Number.isInteger(entry.sequence) || entry.sequence !== index + 1) {
      fail(errors, `${label}.sequence must be the append-only one-based sequence ${index + 1}`);
    }
    if (typeof entry.transition_id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.transition_id)) {
      fail(errors, `${label}.transition_id must be a lowercase hyphenated identifier`);
    } else if (transitionIds.has(entry.transition_id)) {
      fail(errors, `${ledgerPath} transition_id ${entry.transition_id} is duplicated`);
    } else {
      transitionIds.add(entry.transition_id);
    }
    for (const field of ['predecessor_ids', 'successor_ids']) {
      const ids = entry[field];
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))) {
        fail(errors, `${label}.${field} must be an array of lowercase hyphenated product IDs`);
        continue;
      }
      if (new Set(ids).size !== ids.length) fail(errors, `${label}.${field} must not contain duplicates`);
      if (JSON.stringify(ids) !== JSON.stringify([...ids].sort((left, right) => left.localeCompare(right)))) {
        fail(errors, `${label}.${field} must be sorted`);
      }
    }
    const predecessors = Array.isArray(entry.predecessor_ids) ? entry.predecessor_ids : [];
    const successors = Array.isArray(entry.successor_ids) ? entry.successor_ids : [];
    if (predecessors.length === 0) fail(errors, `${label}.predecessor_ids must contain at least one historical product ID`);
    if (successors.length > 1) fail(errors, `${label}.successor_ids supports at most one successor`);
    for (const predecessor of predecessors) {
      if (currentSkills.has(predecessor)) fail(errors, `${label} historical predecessor ${predecessor} is still a current product`);
      const owner = predecessorOwners.get(predecessor);
      if (owner) fail(errors, `${ledgerPath} predecessor ${predecessor} is ambiguously claimed by ${owner} and ${entry.transition_id}`);
      else predecessorOwners.set(predecessor, entry.transition_id);
      if (successors.includes(predecessor)) fail(errors, `${label} must not use ${predecessor} as both predecessor and successor`);
    }
    if (!['rename', 'merge', 'remove'].includes(entry.disposition)) {
      fail(errors, `${label}.disposition must be rename, merge, or remove`);
    }
    if (!['migrated', 'deleted', 'fixture-only'].includes(entry.content_disposition)) {
      fail(errors, `${label}.content_disposition must be migrated, deleted, or fixture-only`);
    }
    if (entry.disposition === 'rename' && (predecessors.length !== 1 || successors.length !== 1 || entry.content_disposition !== 'migrated')) {
      fail(errors, `${label} rename requires one predecessor, one successor, and migrated content`);
    }
    if (entry.disposition === 'merge' && (predecessors.length < 2 || successors.length !== 1 || entry.content_disposition !== 'migrated')) {
      fail(errors, `${label} merge requires at least two predecessors, one successor, and migrated content`);
    }
    if (entry.disposition === 'remove' && (successors.length !== 0 || !['deleted', 'fixture-only'].includes(entry.content_disposition))) {
      fail(errors, `${label} remove requires no successor and deleted or fixture-only content`);
    }
    for (const field of ['authority', 'reason']) {
      if (typeof entry[field] !== 'string' || entry[field].trim().length < 12) {
        fail(errors, `${label}.${field} must be a non-empty evidence string`);
      }
    }
  }
}

function validateSkillRouting(errors) {
  const routingPath = 'repo/contracts/agent-rules/toolkit-skill-routing.md';
  if (!existsRel(routingPath)) {
    fail(errors, `Missing routing source: ${routingPath}`);
    return;
  }
  const { routed, omitted } = parseSkillRouting(readText(routingPath));
  const current = skillDirs().map((rel) => path.basename(rel));
  const currentSet = new Set(current);
  const omittedNames = omitted.map((entry) => entry.name);
  for (const name of duplicates(routed)) fail(errors, `${routingPath} routes ${name} more than once`);
  for (const name of duplicates(omittedNames)) fail(errors, `${routingPath} omits ${name} more than once`);
  for (const name of routed) {
    if (omittedNames.includes(name)) fail(errors, `${routingPath} both routes and omits ${name}`);
    if (!currentSet.has(name)) fail(errors, `${routingPath} routes missing skill ${name}`);
  }
  for (const name of current) {
    if (!routed.includes(name) && !omittedNames.includes(name)) fail(errors, `${routingPath} is missing routing or omission for ${name}`);
  }
  for (const entry of omitted) {
    if (!entry.reason || entry.reason.length < 12) fail(errors, `${routingPath} omission for ${entry.name} needs a concrete reason`);
  }
}

function validateSkillSafetyMatrix(errors) {
  const matrixPath = 'repo/docs/SKILL-SAFETY-MATRIX.md';
  if (!existsRel(matrixPath)) {
    fail(errors, `Missing skill safety matrix: ${matrixPath}`);
    return;
  }
  const fullMatrix = readText(matrixPath);
  validateSkillPackagingTable(errors, matrixPath, markdownSection(fullMatrix, 'Packaging'));
  const matrix = markdownSection(fullMatrix, 'Skill Safety Matrix');
  const header = matrix.split('\n').find((line) => line.startsWith('| Skill |'));
  const expectedColumns = ['Skill', 'Primary Trigger', 'Risk Class', 'Local Writes', 'Scripts Or Tools', 'External Or Live Risk', 'Approval Boundary', 'Companion Skills', 'Source/Provenance', 'Notes And Boundaries'];
  if (!header || JSON.stringify(header.split('|').slice(1, -1).map((cell) => cell.trim())) !== JSON.stringify(expectedColumns)) {
    fail(errors, `${matrixPath} has an invalid safety table header`);
    return;
  }
  const rows = [...matrix.matchAll(/^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|(.+)$/gm)]
    .map((match) => ({ name: match[2].match(/^\.\.\/\.\.\/skills\/([^/]+)\/$/)?.[1] || '', displayName: match[1], link: match[2], cells: match[0].split('|').slice(1, -1).map((cell) => cell.trim()) }))
    .filter((row) => row.link.startsWith('../../skills/'));
  const names = rows.map((row) => row.name).sort();
  const current = skillDirs().map((rel) => path.basename(rel)).sort();
  if (JSON.stringify(names) !== JSON.stringify(current)) fail(errors, `${matrixPath} must cover current skills exactly once`);
  if (duplicates(names).length) fail(errors, `${matrixPath} lists a skill more than once`);
  for (const row of rows) {
    if (!row.name || row.link !== `../../skills/${row.name}/`) fail(errors, `${matrixPath} row for ${row.displayName || row.name} has the wrong link`);
    if (row.cells.length !== expectedColumns.length || row.cells.some((cell) => !cell)) fail(errors, `${matrixPath} row for ${row.displayName || row.name} has incomplete cells`);
    if (!/^(Low|Medium|High)$/.test(row.cells[2] || '')) fail(errors, `${matrixPath} row for ${row.displayName || row.name} has an invalid risk class`);
  }
}

// The Packaging table says where each skill ships. repo/contracts/skill-publication.json is the one
// record of skill classes: each row's class and the Antigravity copier's Toolkit-only list (what keeps
// those skills out of the portable copy) must follow it; both native plugins carry every skill.
function validateSkillPackagingTable(errors, matrixPath, section) {
  // The checked workspace's own copier, so a copied workspace is judged on its own files.
  const { INTERNAL_SKILLS } = require(path.join(root, 'repo', 'scripts', 'toolkit-antigravity-project-skills.cjs'));
  const contractRel = 'repo/contracts/skill-publication.json';
  let classes = {};
  try {
    classes = JSON.parse(fs.readFileSync(path.join(root, contractRel), 'utf8').replace(/^\uFEFF/, '')).skills || {};
  } catch (error) {
    fail(errors, `${contractRel} could not be read for the Packaging check: ${error.message}`);
  }
  const header = section.split('\n').find((line) => line.startsWith('| Skill |'));
  const columns = ['Skill', 'Class', 'Claude Code plugin', 'Codex plugin', 'Antigravity copy'];
  if (!header || JSON.stringify(header.split('|').slice(1, -1).map((cell) => cell.trim())) !== JSON.stringify(columns)) {
    fail(errors, `${matrixPath} has no valid Packaging table`);
    return;
  }
  const rows = [...section.matchAll(/^\|\s*\[([^\]]+)\]\(\.\.\/\.\.\/skills\/([^/)]+)\/\)\s*\|(.+)$/gm)]
    .map((match) => ({ name: match[2], cells: match[0].split('|').slice(1, -1).map((cell) => cell.trim()) }));
  const names = rows.map((row) => row.name).sort();
  const current = skillDirs().map((rel) => path.basename(rel)).sort();
  if (JSON.stringify(names) !== JSON.stringify(current)) fail(errors, `${matrixPath} Packaging table must cover current skills exactly once`);
  const toolkitClass = Object.keys(classes).filter((name) => classes[name]?.class === 'toolkit').sort();
  if (JSON.stringify(toolkitClass) !== JSON.stringify([...INTERNAL_SKILLS].sort())) {
    fail(errors, `repo/scripts/toolkit-antigravity-project-skills.cjs Toolkit-only list must match the toolkit class in ${contractRel}`);
  }
  for (const row of rows) {
    const expected = classes[row.name]?.class;
    if (row.cells[1] !== expected) fail(errors, `${matrixPath} Packaging row for ${row.name} says ${row.cells[1]} but ${contractRel} says ${expected || 'nothing'}`);
  }
  for (const row of rows) {
    const portable = row.cells[1] === 'portable';
    if (!portable && row.cells[1] !== 'toolkit') fail(errors, `${matrixPath} Packaging row for ${row.name} has an invalid class`);
    if (row.cells[2] !== 'Yes' || row.cells[3] !== 'Yes' || row.cells[4] !== (portable ? 'Yes' : 'No')) fail(errors, `${matrixPath} Packaging row for ${row.name} has the wrong hosts`);
  }
}

function validateReadmeSkillTable(errors) {
  const readme = readText('README.md');
  // Windows is the only supported computer OS; the README says so right after its title and one-paragraph intro.
  if (!/^# AI Agent Toolkit\n\n[^#*\n][^\n]*\n\n\*\*Supported OS:\*\* Windows\b/.test(readme)) fail(errors, 'README must open with its title, a one-paragraph intro, then the "**Supported OS:** Windows" line');
  const section = markdownSection(readme, 'Skills');
  const rows = [...section.matchAll(/^\|\s*\[([^\]]+)\]\(skills\/([^/)]+)\/\)\s*\|/gm)].map((match) => match[2]).sort();
  const current = skillDirs().map((rel) => path.basename(rel)).sort();
  if (JSON.stringify(rows) !== JSON.stringify(current)) fail(errors, 'README Skills table must cover current skills exactly once');
  if (duplicates(rows).length) fail(errors, 'README Skills table lists a skill more than once');
}

function validatePluginVersions(errors) {
  const versionPath = 'repo/contracts/toolkit-local-bridge/version.json';
  const sourceCodex = 'repo/contracts/toolkit-local-bridge/codex-plugin/plugin.json';
  const sourceClaude = 'repo/contracts/toolkit-local-bridge/claude-plugin/plugin.json';
  if (!existsRel(versionPath)) {
    fail(errors, `Missing plugin version contract: ${versionPath}`);
    return;
  }
  let version;
  try {
    version = readJson(versionPath).version;
  } catch (error) {
    fail(errors, `${versionPath} is invalid JSON: ${error.message}`);
    return;
  }
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) fail(errors, `${versionPath} must contain a semver version`);
  for (const rel of [sourceCodex, sourceClaude, '.codex-plugin/plugin.json', '.claude-plugin/plugin.json']) {
    if (!existsRel(rel)) {
      fail(errors, `Missing plugin manifest: ${rel}`);
      continue;
    }
    const manifest = readJson(rel);
    if (manifest.name !== 'ai-agent-toolkit') fail(errors, `${rel} has the wrong plugin name`);
    if (manifest.version !== version) fail(errors, `${rel} version does not match ${version}`);
  }
  for (const rel of [
    'repo/contracts/toolkit-local-bridge/codex-plugin/hooks/hooks.json',
    'repo/contracts/toolkit-local-bridge/claude-plugin/hooks/hooks.json',
    'repo/contracts/toolkit-local-bridge/claude-plugin/marketplace.json',
    '.codex-plugin/hooks/hooks.json', '.claude-plugin/hooks/hooks.json', '.claude-plugin/marketplace.json',
    '.codex-plugin/assets/composer-icon.png', '.codex-plugin/assets/logo.png'
  ]) if (!existsRel(rel)) fail(errors, `Missing plugin package file: ${rel}`);

  const constants = [
    ['repo/scripts/toolkit-local-bridge.cjs', 'BRIDGE_VERSION'],
    ['repo/scripts/setup-codex-toolkit-plugin.cjs', 'EXPECTED_TOOLKIT_VERSION'],
    ['repo/scripts/codex-app-server.cjs', 'TOOLKIT_CLIENT_VERSION'],
    ['repo/scripts/toolkit-agent-control.cjs', 'CONTROL_VERSION']
  ];
  // Runtime constants read the one version source (toolkit-version.cjs); a literal version here
  // would drift from version.json on the next bump.
  for (const [rel, name] of constants) {
    const text = readText(rel);
    if (!/require\('\.\/toolkit-version\.cjs'\)/.test(text)) fail(errors, `${rel} must read its version from repo/scripts/toolkit-version.cjs`);
    if (!new RegExp(`const\\s+${name}\\s*=\\s*TOOLKIT_VERSION;`).test(text)) fail(errors, `${rel} ${name} must be TOOLKIT_VERSION from repo/scripts/toolkit-version.cjs, not a literal`);
  }
}

// A branch keeps its base's version until merge time, then sets exactly the next one with its notes
// folded (bump-version.cjs --next). CI passes the pull request base, or the previous main tip, as
// DIFF_BASE; without one (a local run) only the changelog fragments are checked. A DIFF_BASE that is
// not a commit here fails, as the whitespace check does, so the version check is never skipped.
function validateVersionAgainstBase(errors) {
  const base = String(process.env.DIFF_BASE || '').trim();
  const verified = base && spawnSync('git', ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (verified && verified.status !== 0) {
    fail(errors, `DIFF_BASE ${base} is not a commit in this checkout, so the version check cannot run; fetch full history`);
    return;
  }
  const commit = verified ? verified.stdout.trim() : '';
  for (const problem of versionAtMerge.versionProblems({ workspace: root, base: commit })) fail(errors, problem);
}

function validateManagedSurfaces(errors) {
  const docResult = docContractSync.validateAndSync({ mode: 'check' });
  for (const error of docResult.errors) fail(errors, error);
  const agentResult = agentInstructionSync.validateAndSync({ mode: 'check' });
  for (const error of agentResult.errors) fail(errors, error);
}

function validateSourceWatch(errors) {
  const result = sourceLockAudit.auditSourceLocks();
  for (const error of result.errors) fail(errors, error);
  for (const rel of ['repo/source-watch/advisory-targets.json', 'repo/source-watch/review-state.json']) {
    if (!existsRel(rel)) fail(errors, `Missing source-watch state: ${rel}`);
    else {
      try { readJson(rel); } catch (error) { fail(errors, `${rel} is invalid JSON: ${error.message}`); }
    }
  }
  // Parse review state the way the source-watch notifier does (schema, dispositions, target_key order),
  // so a file it would refuse fails here instead of in a scheduled run.
  if (existsRel('repo/source-watch/review-state.json')) {
    try { sourceWatchReviewState.readReviewState(root, 'repo/source-watch/review-state.json'); } catch (error) { fail(errors, `repo/source-watch/review-state.json is not valid review state: ${error.message}`); }
  }
  const workflow = existsRel('.github/workflows/source-watch-pr.yml') ? readText('.github/workflows/source-watch-pr.yml') : '';
  if (!workflow.includes('This PR is a review notification only.')) fail(errors, 'Source-watch PR workflow must remain notification-only');
  if (workflow.includes('sync-toolkit-projects.cjs') || workflow.includes('package-packs.cjs')) fail(errors, 'Source-watch workflow references retired publisher machinery');
}

function validateContracts(errors) {
  for (const entry of listFiles().filter((item) => item.relPath.startsWith('repo/contracts/') && item.relPath.endsWith('.json'))) {
    try { JSON.parse(fs.readFileSync(entry.fullPath, 'utf8').replace(/^\uFEFF/, '')); }
    catch (error) { fail(errors, `${entry.relPath} is invalid JSON: ${error.message}`); }
  }
}

function validateLegacyReferences(errors) {
  const excluded = new Set(['repo/scripts/validate-toolkit.cjs', 'repo/scripts/audit-published-surfaces.cjs']);
  const scopePolicy = topologyPolicy();
  for (const entry of listFiles()) {
    if (excluded.has(entry.relPath)) continue;
    if (!/\.(md|json|ya?ml|txt|cjs|mjs|js|ps1|cmd|sh|py)$/i.test(entry.relPath)) continue;
    if (surfaceAudit.legacyReferenceAllowed(entry.relPath, scopePolicy)) continue;
    const text = fs.readFileSync(entry.fullPath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    if (text.includes(`${legacyProjectToken}/`) || text.includes(legacyPublisherToken)) fail(errors, `${entry.relPath} references the retired project/publisher topology`);
  }
}

// Exact third-party copies under repo/contracts/third-party/ that an active source lock pins by blob SHA:
// reference text shipped with a skill, never run by Toolkit.
function pinnedThirdPartyCopies() {
  const pinned = new Set();
  const provenance = path.join(root, 'repo', 'source-watch', 'provenance');
  if (!fs.existsSync(provenance)) return pinned;
  for (const dir of fs.readdirSync(provenance)) {
    const lockPath = path.join(provenance, dir, 'SOURCE-LOCK.json');
    if (!fs.existsSync(lockPath)) continue;
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    for (const file of lock.files || []) {
      if (file.mode === 'exact' && file.source_blob_sha && String(file.root_surface_path || '').startsWith('repo/contracts/third-party/')) pinned.add(file.root_surface_path);
    }
  }
  return pinned;
}

function validateExecutables(errors) {
  const pinned = pinnedThirdPartyCopies();
  for (const entry of listFiles()) {
    const ext = path.extname(entry.relPath).toLowerCase();
    if (!executableExtensions.has(ext) || pinned.has(entry.relPath)) continue;
    if (ext === '.py' && !entry.relPath.startsWith('skills/frontend-art-direction/tools/design-system-generator/') && !entry.relPath.startsWith('repo/tests/')) {
      fail(errors, `Python file outside approved local-only locations: ${entry.relPath}`);
    }
    if (!executablePrefixes.some((prefix) => entry.relPath.startsWith(prefix))) fail(errors, `Executable file outside approved locations: ${entry.relPath}`);
  }
}

function validateNoSecrets(errors) {
  for (const entry of listFiles()) {
    if (!/\.(md|json|ya?ml|txt|cjs|mjs|js|ps1|cmd|sh|py)$/i.test(entry.relPath)) continue;
    const text = fs.readFileSync(entry.fullPath, 'utf8');
    for (const pattern of secretPatterns) if (pattern.test(text)) fail(errors, `Possible secret pattern in ${entry.relPath}`);
  }
}

function validateTrackedLocalRuntimeFiles(errors) {
  if (!fs.existsSync(path.join(root, '.git'))) return;
  const result = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) return;
  for (const rel of result.stdout.split('\0').filter(Boolean).map(slash)) {
    if (rel.split('/').some((segment) => ignoredDirs.has(segment))
      && !allowedTrackedTemplatePrefixes.some((prefix) => rel.startsWith(prefix))) {
      fail(errors, `Tracked local runtime file is not allowed: ${rel}`);
    }
  }
}


// User-facing docs, skills and instructions say what a reference means instead of linking GitHub issues or pull requests.
function validatePlainReferences(errors) {
  try {
    const result = plainReferences.check(root);
    for (const finding of result.failures) fail(errors, plainReferences.describeFailure(finding));
    for (const entry of result.unusedKept) fail(errors, `kept term "${entry.text}" for ${entry.file} is no longer needed (it exempts nothing); remove it from kept_terms`);
  } catch (error) { fail(errors, `Plain-references check could not run: ${error.message}`); }
}

function validateContinuousCoreSources(errors) {
  try {
    const compiler=require('./toolkit-gate-contract-compiler.cjs');
    const registryBytes=fs.readFileSync(path.join(root,'repo/contracts/controller-kernel/stack-registry-v3.json'));
    const registry=JSON.parse(registryBytes);
    const snapshot=new (require('./toolkit-stack-selection.cjs').StackRegistrySnapshot)({reference:{id:'registry',repository:'validation/toolkit',revision:'explicit-local-source-validation',path:'repo/contracts/controller-kernel/stack-registry-v3.json',content_sha256:require('node:crypto').createHash('sha256').update(registryBytes).digest('hex'),blob_sha1:null},content_base64:registryBytes.toString('base64')});
    const qualification=Object.fromEntries(compiler.CHEAP_QUALIFIERS.map(key=>[key,{status:'UNKNOWN',source:null}]));
    for(const profile of Object.keys(registry.profiles)) compiler.resolveContinuousProfile(profile,qualification,snapshot);
    for(const file of ['controller-decision-v2.schema.json','gate-contract-ir-v3.schema.json','codex-host-adapter-v2.schema.json']) {
      const schema=JSON.parse(fs.readFileSync(path.join(root,'repo/contracts/controller-kernel',file),'utf8'));
      if(schema.additionalProperties!==false||schema.type!=='object')throw new Error('Closed core schema required');
    }
  }catch(_){fail(errors,'Continuous core source contract invalid or unavailable; native qualification is a separate boundary.');}
}

function validate() {
  runTopologyPolicy = surfaceAudit.validTopologyScopePolicy();
  try {
    return validateAll();
  } finally {
    runTopologyPolicy = undefined;
  }
}

function validateAll() {
  const errors = [];
  validateRootTopology(errors);
  validateForbiddenFiles(errors);
  validateSkills(errors);
  validateSkillCreationGate(errors);
  validateSkillProductMigrationLedger(errors);
  validateSkillRouting(errors);
  validateSkillSafetyMatrix(errors);
  validateReadmeSkillTable(errors);
  validatePluginVersions(errors);
  validateVersionAgainstBase(errors);
  validateManagedSurfaces(errors);
  validateSourceWatch(errors);
  validateContracts(errors);
  validateContinuousCoreSources(errors);
  validateLegacyReferences(errors);
  validatePlainReferences(errors);
  validateExecutables(errors);
  validateNoSecrets(errors);
  validateTrackedLocalRuntimeFiles(errors);
  const surfaceResult = surfaceAudit.validate(surfaceAudit.snapshot());
  for (const error of surfaceResult) fail(errors, error);
  const portabilityResult = skillPortabilityAudit.auditSkillPortability(root);
  for (const error of portabilityResult.errors) fail(errors, error);
  return errors;
}

if (require.main === module) {
  const errors = validate();
  if (errors.length) {
    for (const error of errors) console.error(`FAIL: ${error}`);
    console.error(`\nSummary: ${errors.length} toolkit validation error(s).`);
    process.exit(1);
  }
  console.log(`Toolkit validation passed for ${skillDirs().length} skill(s).`);
}

module.exports = {
  parseFrontMatter,
  parseSkillRouting,
  skillDirs,
  strictSkillYamlFileFindings,
  strictYamlFindings,
  validateStrictSkillYaml,
  validationCommandTargetFinding,
  validationCommandTargets,
  validate
};
