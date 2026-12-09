'use strict';

// Proposal-contract coverage only; this does not prove runtime enforcement.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const directive = fs.readFileSync(path.join(__dirname, '..', 'docs', 'TOOLKIT-DELIVERY.md'), 'utf8');
// Checkpoints and successor launch have one home: the gate rules (V3 points there).
// Windows checkouts may convert text files to CRLF; the contracts are about the words, not line ends.
const gateRules = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'agent-rules', 'gate-rules.md'), 'utf8').replace(/\r\n/g, '\n');

function section(text, number) {
  const heading = new RegExp(`^## ${number}\\. .+$`, 'm');
  const start = text.search(heading);
  assert.notEqual(start, -1, `missing section ${number}`);
  const remainder = text.slice(start);
  const next = remainder.slice(1).search(/^## \d+\. /m);
  return next === -1 ? remainder : remainder.slice(0, next + 1);
}

function discussionContract(text) {
  const discovery = section(text, 5);
  assert.match(discovery, /mandatory consideration, conditional discussion/);
  assert.match(discovery, /Before discovery, the same G0 main agent considers the proposed goal and approach/);
  assert.match(discovery, /material alternative, disagreement or question.*returns it to the accountable controller for discussion and agreement before proceeding/s);
  assert.match(discovery, /agrees and the scope is clear, it proceeds directly with discovery without a forced extra turn/);
  assert.match(discovery, /must not choose an unresolved direction autonomously or manufacture a debate/);
  assert.match(discovery, /After discovery, G0 records the evidence and recommended direction in the current release brief/);
  assert.match(discovery, /Resolve material deviations.*before G1/s);
  assert.match(discovery, /Genuine owner boundaries.*remain owner decisions/);
}

test('G0 considers every proposed goal but discusses only a material issue', () => {
  discussionContract(directive);
  for (const [before, after] of [
    ['mandatory consideration, conditional discussion', 'optional consideration'],
    ['for discussion and agreement before proceeding', 'while proceeding without agreement'],
    ['proceeds directly with discovery without a forced extra turn', 'always waits for another discussion turn'],
    ['must not choose an unresolved direction autonomously or manufacture a debate', 'may choose an unresolved direction autonomously'],
    ['before G1', 'after G1'],
    ['remain owner decisions', 'become executor decisions']
  ]) {
    assert.ok(directive.includes(before), `mutation target exists: ${before}`);
    assert.throws(() => discussionContract(directive.replace(before, after)), `reject contract regression: ${before}`);
  }
});

function authorisedContinuationContract(text) {
  const discovery = section(text, 5);
  assert.match(discovery, /Routine technical decisions remain with the strong lead/);
  assert.match(discovery, /records the evidence and recommended direction in the current release brief/);
  assert.match(discovery, /within approved scope and current authority, continue already-authorised G1 without renewed semantic approval/);
  assert.match(discovery, /Preserve the actual G0-to-G1 role\/context handoff/);
  assert.match(discovery, /material scope, trust, security, risk, spend, consent or acceptance changes, remain owner decisions/);
  const acceptance = section(text, 18);
  assert.match(acceptance, /\| G0 consideration and discussion \| Section 5's discussion and continuation rules hold in a real run/);
  assert.match(acceptance, /approved direction continues into a fresh G1/);
}

test('approved G0 direction is recorded and continues into G1 without another semantic approval', () => {
  authorisedContinuationContract(directive);
  for (const [before, after] of [
    ['Routine technical decisions remain with the strong lead', 'Routine technical decisions require owner approval'],
    ['records the evidence and recommended direction in the current release brief', 'keeps the evidence and recommended direction only in chat'],
    ['within approved scope and current authority, continue already-authorised G1 without renewed semantic approval', 'within approved scope and current authority, wait for renewed semantic approval before G1'],
    ['Preserve the actual G0-to-G1 role/context handoff', 'Omit the G0-to-G1 role/context handoff'],
    ['material scope, trust, security, risk, spend, consent or acceptance changes, remain owner decisions', 'material scope, trust, security, risk, spend, consent or acceptance changes, become executor decisions'],
    ['approved direction continues into a fresh G1', 'approved direction waits for another semantic approval']
  ]) {
    assert.ok(directive.includes(before), `mutation target exists: ${before}`);
    assert.throws(() => authorisedContinuationContract(directive.replace(before, after)), `reject continuation regression: ${before}`);
  }
});

function checkpointContinuationContract(rules, text) {
  const fresh = rules.match(/## Fresh contexts\n([\s\S]*?)(?=\n## )/)?.[1] || '';
  assert.match(fresh, /Planned G1 segment completion alone checkpoints and continues in the same session/);
  // A segment never carries a G1 chat into the next pull request (G2 round 1 on the one-chat-per-job rule, L2).
  assert.match(fresh, /Planned G1 segment completion alone checkpoints and continues in the same session, within its pull request\./);
  assert.doesNotMatch(fresh, /after each planned G1 segment/);
  // One gate chat per job (owner, 4 Dec 2026): G0 per planning job, G1 per pull request, G2 per review round.
  assert.match(fresh, /^One gate chat per job: G0 plans one new task or new-design row \(fixes need none\) until its hand-off;/m);
  assert.match(fresh, /G1 builds one pull request with its fix rounds, main merges and CI fixes until it lands;/);
  assert.match(fresh, /G2 does one review round, so every recheck is a fresh chat\./);
  assert.match(fresh, /"Same task" never justifies reuse\./);
  // A successor only when the old chat cannot be reused or found, or a route switch needs one.
  assert.match(fresh, /A second chat comes only when the controller cannot reuse or find the old one \(failed, stopped, gone or faulty\) or a required model, effort or harness switch needs one; it marks the old one lost\./);
  // No rotation at a release or a compaction, and no renewal at an instruction revision: on 4 Dec builders ran
  // across six Toolkit releases while the rules said they should renew, and the owner dropped both points.
  assert.match(fresh, /A Toolkit release or compaction never rotates a chat\./);
  assert.doesNotMatch(fresh, /forced compaction|activated instruction or profile revision|runtime or environment replacement/);
  assert.match(fresh, /ordinary commit, test, helper return, tool call, milestone or evidence upload never requires renewal/);
  assert.match(fresh, /is not a terminal outcome: the executor continues its next dependency-ready authorised step/);
  assert.match(section(text, 7), /Fresh executor contexts are mandatory between G0 and G1, for initial G2 and at the other renewal boundaries in the gate rules/);
  assert.match(section(text, 18), /Planned G1 segment completion alone checkpoints and continues the approved whole-phase Core in the same session; actual required renewal and fresh independent review remain binding/);
  const builder = rules.split('\n').find(line => line.startsWith('- **G1 Builder**')) || '';
  assert.match(builder, /The assignment owns the whole approved outcome across corrections, checkpoints and pull requests, each new G1 chat starting from the handover file;/);
  assert.doesNotMatch(builder, /One builder owns/);
}

test('whole-phase G1 checkpoints and continues while genuine renewal boundaries remain', () => {
  checkpointContinuationContract(gateRules, directive);
  for (const [target, before, after] of [
    ['rules', 'Planned G1 segment completion alone checkpoints and continues in the same session', 'Planned G1 segment completion always requires a fresh executor'],
    ['rules', 'G1 builds one pull request with its fix rounds', 'G1 builds the task\'s pull requests with their fix rounds'],
    ['rules', 'so every recheck is a fresh chat', 'so a recheck may reuse the reviewer chat'],
    ['rules', '"Same task" never justifies reuse.', '"Same task" justifies reuse.'],
    ['rules', 'or a required model, effort or harness switch needs one;', 'or a new Toolkit release needs one;'],
    ['rules', 'A Toolkit release or compaction never rotates a chat.', 'A chat rotates after forced compaction.'],
    ['rules', 'One gate chat per job: G0', 'G0'],
    ['rules', 'in the same session, within its pull request.', 'in the same session, across the task\'s pull requests.'],
    ['rules', 'The assignment owns the whole approved outcome', 'One builder owns the whole approved outcome'],
    ['rules', 'never requires renewal', 'requires renewal'],
    ['rules', 'is not a terminal outcome', 'is a terminal outcome'],
    ['text', 'Planned G1 segment completion alone checkpoints and continues the approved whole-phase Core in the same session; actual required renewal and fresh independent review remain binding', 'Every planned segment launches a fresh executor']
  ]) {
    const source = target === 'rules' ? gateRules : directive;
    assert.ok(source.includes(before), `mutation target exists: ${before}`);
    const mutated = source.replace(before, after);
    assert.throws(() => checkpointContinuationContract(target === 'rules' ? mutated : gateRules, target === 'text' ? mutated : directive),
      `reject renewal regression: ${before}`);
  }
  assert.throws(() => checkpointContinuationContract(gateRules.replace(
    'One gate chat per job:',
    'One gate chat per job, and a fresh one after each planned G1 segment before the next:'
  ), directive), 'reject contradictory segment-only mandatory renewal');
});

function conditionalSuccessorContract(rules, text) {
  const fresh = rules.match(/## Fresh contexts\n([\s\S]*?)(?=\n## )/)?.[1] || '';
  assert.match(fresh, /When renewal is actually required, reconcile any existing successor or uncertain launch, verify custody, stop the old writer and launch exactly one successor/);
  assert.match(fresh, /A failed checkpoint save is a recovery boundary, never an automatic successor launch/);
  const acceptance = section(text, 18);
  assert.match(acceptance, /Test the actual supported controller\/launcher continuation path when section 7 requires renewal/);
  assert.match(acceptance, /\| 1\. Required renewal at a completed segment \| An actual section 7 renewal trigger, verified checkpoint, stopped old writer, satisfied dependencies and an already-authorised next segment cause exactly one successor/);
  assert.match(acceptance, /Renew only when section 7 requires it, into authorised repair\/validation when safe/);
}

test('successor launch and its acceptance cases require an actual renewal trigger', () => {
  conditionalSuccessorContract(gateRules, directive);
  for (const [target, before, after] of [
    ['rules', 'When renewal is actually required, reconcile', 'Always reconcile'],
    ['rules', 'launch exactly one successor', 'launch a successor after every segment'],
    ['rules', 'never an automatic successor launch', 'an automatic successor launch'],
    ['text', 'continuation path when section 7 requires renewal', 'continuation path after every planned segment'],
    ['text', 'An actual section 7 renewal trigger, verified checkpoint', 'A verified checkpoint'],
    ['text', 'Renew only when section 7 requires it, into authorised repair/validation when safe', 'Always renew into authorised repair/validation']
  ]) {
    const source = target === 'rules' ? gateRules : directive;
    assert.ok(source.includes(before), `mutation target exists: ${before}`);
    const mutated = source.replace(before, after);
    assert.throws(() => conditionalSuccessorContract(target === 'rules' ? mutated : gateRules, target === 'text' ? mutated : directive),
      `reject successor regression: ${before}`);
  }
});

test('Discuss shares Discovery agent and selected route without a peer or new gate', () => {
  const discovery = section(directive, 5);
  const routing = section(directive, 10);
  assert.match(discovery, /same main agent and exact stack-selected model\/effort binding as G0\.Discovery/);
  assert.match(discovery, /no separate gate, standing peer agent or additional model route/);
  assert.match(routing, /G0\.Discuss resolves to the same selected lead binding as G0\.Discovery/);
  assert.match(routing, /no separate registry role or hardcoded provider\/model/);
  for (const stack of ['owner-gpt', 'owner-claude']) {
    assert.ok(routing.includes(`\`${stack}\``), `retained explicit stack: ${stack}`);
  }
  for (const removed of ['claude-projects-stack', 'owner-mixed', 'owner-mixed-claude-gpt']) assert.equal(routing.includes(`\`${removed}\``), false, `the mixed profile ${removed} is removed`);
  const addedPolicy = discovery.slice(discovery.indexOf('**G0.Discuss'), discovery.indexOf('G0 is a strong reasoning lead.'));
  assert.doesNotMatch(addedPolicy, /Claude|Opus|Sol|Luna|Haiku|Astra/);
});

test('context-dependent discussion may reuse G0 while G1 and final review stay fresh', () => {
  const context = section(directive, 7);
  assert.match(context, /G0\.Discuss and G0\.Discovery may reuse the same G0 session because discussion depends on the goal and discovery findings/);
  assert.match(context, /does not remove the fresh-context boundary between G0 and G1/);
  assert.match(context, /Fresh executor contexts are mandatory between G0 and G1/);
  const review = section(directive, 8);
  assert.match(review, /fresh independent reviewer contexts/);
  assert.match(review, /Every assigned reviewer independently reviews the complete approved scope and implementation/);
  assert.match(review, /G2 does not spawn subagents/);
});

test('the contract keeps the three-role workflow current and leaves dated history to git', () => {
  assert.equal((directive.match(/^## \d+\. /gm) || []).length, 20);
  assert.match(section(directive, 1), /G0 Discuss\/Discovery.*G1 Builder, including UAT.*G2 Review/);
  assert.match(section(directive, 1), /Every new task, repository or environment starts with G0; only LIGHT edits and fixes inside an already-discovered task skip it\. Otherwise the risk tier of the changed paths .* sets only the depth of UAT and review/);
  assert.match(section(directive, 18), /G0 consideration and discussion/);
  const history = section(directive, 20);
  assert.match(history, /in git history at commit `[0-9a-f]{7}`/);
  assert.match(history, /History is evidence, never a competing current instruction/);
  // No dated amendments, deadlines or handover packets return to the current contract.
  assert.doesNotMatch(directive, /\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d\b/);
  assert.deepEqual(directive.match(/\bpackets?\b/gi), ['packet'], 'the only packet mention is the rule that there is none');
  assert.match(section(directive, 7), /There is no handover packet/);
});

// No chat rotates because it compacted (owner, 8 Dec 2026): not gate chats, controllers, non-gate workers
// or the Projects scheduled home threads. Milestone, age and run-out-of-context rebuilds stay.
const REPO = path.join(__dirname, '..', '..');
// "fresh chats" and "new sessions" count as well as the singular. "Restart" counts only as a verb with the
// chat it restarts, as its object ("restart the chat") or its subject ("a controller restarts"): the noun
// ("a session restart keeps ...") and "it restarts" (a bridge, a host) are not rotations.
const ROTATE = /\brotat|\brenew|\brebuild|RESET DUE|\bsuccessor|\b(?:fresh|new) (?:thread|chat|session|conversation)s?\b|new home|\bhand(?:s|ed|ing)? (?:it )?(?:off|over)\b|\brestart(?:s|ed|ing)? (?:the |a |its |this |that )?(?:chat|thread|session|conversation|controller|worker)s?\b|\b(?:chat|thread|session|conversation|controller|worker)s? restart(?:s|ed)\b|\b(?:chat|thread|session|conversation|controller|worker)s restart\b/i;
// Bare "compact" stays out: "compact JSON" beside "a new chat" is not a compaction. The verb counts after
// a subject or modal word ("before it would compact"), and so do a nearly full window and its wordings.
// "Out of context" stays out: a home thread that ran out of context is rebuilt as failure recovery.
const COMPACTED = /\bcompact(?:ed|ion|s|ing)\b|\b(?:to|would|will|may|might|can|could|must|should|it|they|chats?|threads?|sessions?|host|context) compact\b|\bauto-?compact|\bcompress(?:ed|es|ion)\b|\bsummari[sz](?:ed|es)\b|\d+\s?(?:%|percent) (?:of the (?:context )?window|full\b)|context use|\b(?:nearly|almost|close to|mostly) full\b|\blow on context\b|\bcontext (?:is |gets |runs |running |ran |was )?low\b|\b(?:nears?|nearing|approach(?:es|ing)?|hits?|reach(?:es)?) (?:the |its )?context limit\b/i;
const ALLOWED = [/A Toolkit release or compaction never rotates a chat\./, /A compaction alone never rotates a thread: it carries on with its summary\./];
// A sentence that points back at the compaction named just before it ("The second one rotates it.").
// "The next one" stays out: the cost-control rule hands off to "the next one" thread after a milestone.
// "Then" and its kin count only as the sentence's first words: "approve in a fresh chat then" is not one.
// A sentence that names its own trigger ("Then, at a milestone, it hands off") points back at nothing.
const BACK_REFERENCE = /\bthe (?:second|third|fourth|later|following) (?:one|time)\b|^\W*(?:then|after that|after it|when it does|once it does|if it does|when that happens|at that point)\b/i;
const OWN_TRIGGER = /\b(?:milestones?|merges?|releases?|review rounds?|day old|out of context|resum(?:e|es|ed|ing))\b/i;
// A list item, heading, table row, quote or code fence starts a new unit; any other non-blank line
// continues the unit above it, so a rule wrapped over two lines is read whole.
const UNIT_START = /^\s*(?:[-*+]\s|\d+[.)]\s|#|\||>|```)/;
// A sentence ends at . ! or ? before a capital, a backtick, a quote, a bold mark or a bracket.
const SENTENCE_END = /(?<=[.!?])\s+(?=[A-Z`"*(])/;

const walkFiles = (rel, ends, files, skip = () => false) => {
  for (const entry of fs.readdirSync(path.join(REPO, rel), { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (skip(child)) continue;
    if (entry.isDirectory()) walkFiles(child, ends, files, skip); else if (ends.some(end => entry.name.endsWith(end))) files.push(child);
  }
  return files;
};

// Rules and contracts are read a whole unit at a time. Other docs are read a sentence at a time: their long
// paragraphs mix topics ("session marks still rotate on resume" beside "clear and compaction keep the run").
// The changelog is left out: it records what changed, the rotations this guard removed included. Text a
// hook or script prints is read a statement at a time. Text built at run time (from variables or files
// the guard does not read) stays out of reach of a word check.
function ruleFiles() {
  const files = ['AGENTS.md', 'repo/CONTROLLER.md', 'repo/docs/TOOLKIT-DELIVERY.md', 'repo/docs/HOST-CONTRACT.md'];
  for (const root of ['skills', 'repo/contracts', 'repo/controller', 'repo/docs/agent-playbooks']) walkFiles(root, ['.md'], files, child => child === 'repo/contracts/third-party');
  return files;
}
function docFiles() {
  const rules = new Set(ruleFiles());
  return walkFiles('repo/docs', ['.md'], ['README.md', 'repo/ARCHITECTURE.md'], child => child === 'repo/docs/CHANGELOG.md' || child === 'repo/docs/changelog.d').filter(file => !rules.has(file));
}
// Scripts, and the JSON and YAML a host or script reads (a Codex agent prompt in skills/*/agents/openai.yaml,
// contract data), a statement at a time.
const CODE_ENDS = ['.cjs', '.js', '.mjs', '.ps1', '.sh', '.py', '.cmd', '.json', '.yaml', '.yml'];
const codeFiles = () => ['repo/scripts', 'skills', 'repo/contracts'].flatMap(root => walkFiles(root, CODE_ENDS, [], child => child === 'repo/contracts/third-party'));
const scanned = { rules: ruleFiles(), docs: docFiles(), code: codeFiles() };

function units(text) {
  const found = [];
  text.replace(/\r\n/g, '\n').split('\n').forEach((line, index) => {
    if (!line.trim()) { found.push(null); return; }
    const last = found[found.length - 1];
    if (last && !UNIT_START.test(line)) last.text += ` ${line.trim()}`; else found.push({ line: index + 1, text: line });
  });
  return found.filter(Boolean);
}
// Script text is read a line at a time, and also joined where a message spans lines: in JavaScript, the
// string and template parts of one expression ('Start a new chat ' + 'after this compaction.', an array of
// message parts, a template over several lines), found by acorn's tokenizer so regular expressions,
// comments and code never join; elsewhere, a shell, Python, PowerShell or cmd line continuation, a leading
// +, or a run of lines that are each one whole string literal. Each joined unit is at most three adjacent
// parts (a template counts a part per line), so a long array of file names never becomes one unit.
const acorn = require('acorn');
const JOINS_STRINGS = new Set(['+/-', ',', '[', ']', '(', ')', '`']);
const JOINED_PARTS = 3;
// Chains of string parts that belong to one expression: [{ line, text }, ...] with two or more parts.
function stringChains(text, file) {
  const chains = [];
  let chain = [];
  let depth = 0;
  const flush = () => { if (chain.length > 1) chains.push(chain); chain = []; };
  const tokens = acorn.tokenizer(text, { ecmaVersion: 'latest', sourceType: file.endsWith('.mjs') ? 'module' : 'script', allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, locations: true });
  for (const token of tokens) {
    const label = token.type.label;
    if (label === 'string' || label === 'template' || label === 'invalidTemplate') {
      String(token.value ?? '').split('\n').forEach((part, index) => chain.push({ line: token.loc.start.line + index, text: part }));
    } else if (label === '${') depth += 1;
    else if (depth > 0) { if (label === '{') depth += 1; else if (label === '}') depth -= 1; }
    else if (!(JOINS_STRINGS.has(label) && (label !== '+/-' || token.value === '+'))) flush();
  }
  flush();
  return chains;
}
const STRING_LINE = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*[,+]?$/;
function continuedChains(lines, file) {
  const continuation = file.endsWith('.ps1') ? /[+`]$/ : file.endsWith('.cmd') ? /[+^]$/ : /[+\\]$/;
  const chains = [];
  lines.forEach((line, index) => {
    const previous = index > 0 ? lines[index - 1].trim() : '';
    const last = chains[chains.length - 1];
    if (!(index > 0 && (continuation.test(previous) || /^\s*\+/.test(line) || (STRING_LINE.test(previous) && STRING_LINE.test(line.trim()))))) return;
    if (last && last[last.length - 1].line === index) last.push({ line: index + 1, text: line.trim() });
    else chains.push([{ line: index, text: previous }, { line: index + 1, text: line.trim() }]);
  });
  return chains;
}
// Each line, and each window of up to three adjacent parts of a chain.
function statements(text, file) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const single = lines.map((line, index) => ({ line: index + 1, end: index + 1, text: line }));
  const chains = /\.[cm]?js$/.test(file) ? stringChains(text, file) : continuedChains(lines, file);
  const joined = [];
  for (const chain of chains) {
    const size = Math.min(JOINED_PARTS, chain.length);
    for (let first = 0; first + size <= chain.length; first += 1) {
      const parts = chain.slice(first, first + size);
      joined.push({ line: parts[0].line, end: parts[parts.length - 1].line, text: parts.map(part => part.text).join(' ').replace(/\s+/g, ' ') });
    }
  }
  return { single, joined };
}
// A window spans a few lines; one that spans more means the reader joined code or comments.
const JOINED_LINES_LIMIT = 12;
const rotates = text => {
  if (!ROTATE.test(text) || !COMPACTED.test(text)) return false;
  return !ALLOWED.some(allowed => allowed.test(text)) || COMPACTED.test(ALLOWED.reduce((rest, allowed) => rest.replace(allowed, ''), text));
};
// A rotation in the sentence after a compaction, pointing back at it, an allowed sentence included.
const rotatesAfter = text => text.split(SENTENCE_END).some((sentence, index, all) => index > 0 && COMPACTED.test(all[index - 1]) && ROTATE.test(sentence) && BACK_REFERENCE.test(sentence) && !OWN_TRIGGER.test(sentence));
const flags = unit => rotates(unit.text) || rotatesAfter(unit.text);

// The guard over every scanned file, or over `only` (the files a mutation row edits).
function compactionRotations(read, only = null) {
  const found = [];
  const pick = files => (only ? files.filter(file => only.includes(file)) : files);
  for (const file of pick(scanned.rules)) for (const unit of units(read(file))) if (flags(unit)) found.push(`${file}:${unit.line}`);
  for (const file of pick(scanned.docs)) for (const unit of units(read(file))) if (unit.text.split(SENTENCE_END).some(rotates) || rotatesAfter(unit.text)) found.push(`${file}:${unit.line}`);
  for (const file of pick(scanned.code)) {
    const { single, joined } = statements(read(file), file);
    // One finding per place: a window is skipped where a flagged line or an earlier flagged window lies.
    const hit = single.filter(flags).map(unit => ({ line: unit.line, end: unit.line }));
    for (const run of joined) if (!hit.some(other => other.line <= run.end && run.line <= other.end) && flags(run)) hit.push(run);
    hit.forEach(unit => found.push(`${file}:${unit.line}`));
  }
  return found;
}

const ruleText = new Map();
const readRule = file => { if (!ruleText.has(file)) ruleText.set(file, fs.readFileSync(path.join(REPO, file), 'utf8')); return ruleText.get(file); };

test('no rule or contract rotates or rebuilds a chat because it compacted', () => {
  const files = ruleFiles();
  for (const watched of ['skills/agent-cost-control/SKILL.md', 'repo/contracts/agent-rules/gate-rules.md', 'repo/CONTROLLER.md', 'repo/controller/roles-and-routes.md',
    'repo/contracts/claude-projects/web-controller-projects/SKILL.md', 'repo/contracts/claude-projects/web-controller-projects/reference/periodic-runs.md',
    'repo/contracts/claude-projects/web-controller-projects/tasks/hourly-nudge.md', 'repo/contracts/claude-projects/web-controller-projects/tasks/run-setup.md']) {
    assert.ok(files.includes(watched), `scanned: ${watched}`);
  }
  for (const watched of ['README.md', 'repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'repo/docs/FOR_AI_AGENTS.md']) assert.ok(scanned.docs.includes(watched), `scanned: ${watched}`);
  assert.ok(!scanned.docs.some(file => file === 'repo/docs/CHANGELOG.md' || file.startsWith('repo/docs/changelog.d/')), 'the changelog is history, not a rule');
  for (const watched of ['repo/scripts/toolkit-keep-this.cjs', 'repo/scripts/toolkit-codex-session-start.cjs', 'repo/scripts/toolkit-governance-hook.cjs']) assert.ok(scanned.code.includes(watched), `scanned: ${watched}`);
  assert.deepEqual(compactionRotations(readRule), []);
  // The non-gate triggers that stay: milestones, age, and a home thread that ran out of context.
  const cost = readRule('skills/agent-cost-control/SKILL.md');
  assert.match(cost, /\*\*Rotate long-lived workers automatically\*\* \(integrators, review runners, record keepers\): after each milestone \(a merge, a release, a finished review round\)\. A compaction alone never rotates a thread: it carries on with its summary\./);
  const projects = 'repo/contracts/claude-projects/web-controller-projects';
  assert.match(readRule(`${projects}/SKILL.md`), /and at the latest at 15 PRs, records or review rounds or a day old:/);
  assert.match(readRule(`${projects}/tasks/hourly-nudge.md`), /have handled 15 or more PRs, records or review rounds or started over a day ago, with the count or age as evidence;/);
  assert.match(readRule(`${projects}/tasks/run-setup.md`), /If a step could not finish for lack of context, write \{\{report_dir\}\}\/handoff\.md/);
  assert.match(readRule(`${projects}/reference/periodic-runs.md`), /`CONTEXT RESET DUE` from the nudge \(out of context or `\(age\)`\):/);
  assert.match(readRule(`${projects}/tasks/hourly-nudge.md`), /7\. Age rebuild:/);
});

test('the compaction-rotation guard catches each trigger coming back', () => {
  for (const [file, line] of [
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker when the thread shows its context was summarised.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker where the host reports context use, past about 40% of the window.'],
    ['repo/contracts/claude-projects/web-controller-projects/SKILL.md', '- Rotate every standing thread at a day old or summarised context.'],
    ['repo/contracts/claude-projects/web-controller-projects/tasks/run-setup.md', 'If earlier context was compacted, start the first line with "CONTEXT RESET DUE | ".'],
    ['repo/contracts/claude-projects/web-controller-projects/reference/periodic-runs.md', '- `CONTEXT RESET DUE` from the nudge (compacted): rebuild it this turn.'],
    ['repo/contracts/agent-rules/gate-rules.md', 'A Toolkit release or compaction never rotates a chat. A chat rotates after forced compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- A compaction alone never rotates a thread: it carries on with its summary. Rotate it at its second compaction.'],
    ['repo/docs/agent-playbooks/INDEX.md', '- A controller renews its chat at its second compaction.'],
    ['repo/CONTROLLER.md', '- A controller renews its chat at its second compaction.'],
    ['repo/controller/roles-and-routes.md', '- A controller renews its chat at its second compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- After a compaction, the worker hands off to a new thread.'],
    ['repo/CONTROLLER.md', '- A controller starts a successor after its second compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- A record keeper moves to a new chat once its context was summarised.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker past about 40 percent of the window.'],
    // Plurals, the verb, and other wordings of a compaction or a new chat.
    ['skills/agent-cost-control/SKILL.md', '- Standing threads move to fresh chats after a compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- Open fresh sessions for workers whose context was summarised.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate the chat before it would compact.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker when the host is about to compact it.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker that keeps compacting.'],
    ['repo/CONTROLLER.md', '- A controller hands over to a new controller after a compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- Start a new conversation once the context was compacted.'],
    ['skills/agent-cost-control/SKILL.md', '- After the context is compressed, open a fresh chat.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate the thread once auto-compact fires.'],
    ['repo/CONTROLLER.md', '- Restart the chat after its second compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker when the context window is nearly full.'],
    // A rule wrapped over two lines, a doc outside the rules, and text a script prints.
    ['skills/agent-cost-control/SKILL.md', '- Rotate a long-lived worker\n  after its second compaction.'],
    ['repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'Clear keeps the run. Rotate a worker once its context was compacted.'],
    ['README.md', '- A controller renews its chat at its second compaction.'],
    ['repo/scripts/toolkit-keep-this.cjs', "console.log('Start a new chat after this compaction.');"],
    // Restart as the subject's verb, other full-window wordings, a back-reference after a compaction.
    ['repo/CONTROLLER.md', '- A controller restarts after its second compaction.'],
    ['skills/agent-cost-control/SKILL.md', '- When the context window is 90% full, rotate the worker.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker that runs low on context.'],
    ['skills/agent-cost-control/SKILL.md', '- Rotate a worker as it nears the context limit.'],
    ['skills/agent-cost-control/SKILL.md', '- A compaction alone never rotates a thread: it carries on with its summary. The second one rotates it.'],
    ['repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'A worker may compact once. Then it hands off to a new thread.'],
    // Strings split over source lines, and files outside the Markdown and script set.
    ['repo/scripts/toolkit-keep-this.cjs', "console.log('Start a new chat ' +\n  'after this compaction.');"],
    ['repo/scripts/toolkit-keep-this.cjs', "const lines = [\n  'Start a new chat',\n  'after this compaction.'\n].join(' ');"],
    ['repo/scripts/toolkit-keep-this.cjs', 'const note = `Start a new chat\n  after this compaction.`;'],
    ['repo/scripts/toolkit-codex-session-start.ps1', "Write-Output ('Start a new chat ' + `\n  'after this compaction.')"],
    ['skills/agent-cost-control/agents/openai.yaml', '  default_prompt: "Rotate the thread after its second compaction."'],
    ['repo/contracts/hooks/hook-scope.json', '  "why_note": "Start a new chat after a compaction."'],
    ['skills/frontend-art-direction/tools/design-system-generator/scripts/core.py', "print('Start a new chat after this compaction.')"],
    ['skills/n8n-environment-setup/templates/.n8n-local/_n8n-local.cmd', 'echo Start a new chat after this compaction.'],
    ['repo/ARCHITECTURE.md', 'A controller renews its chat at its second compaction.'],
    // "windows" as well as "window".
    ['skills/agent-cost-control/SKILL.md', '- Rotate workers past about 40% of the context windows they use.']
  ]) {
    const found = compactionRotations(name => name === file ? `${readRule(name)}\n${line}\n` : readRule(name), [file]);
    assert.equal(found.length, 1, `caught: ${line}`);
    assert.ok(found[0].startsWith(`${file}:`), found[0]);
  }
  // Controls: compact as a plain adjective, a re-read after compaction and a restart that keeps the session
  // are not rotations; in other docs, a sentence about rotating marks beside one about a compaction is not.
  for (const [file, line] of [['repo/CONTROLLER.md', '- A replacement controller (a new chat included) writes orders as compact JSON.'],
    ['repo/CONTROLLER.md', '- After a compaction, re-read the handover file before acting.'],
    ['repo/CONTROLLER.md', '- A resume after a restart and a compaction keep the session id.'],
    ['repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'Starting or resuming a session rotates its mark. Clear and compaction keep the run.'],
    ['repo/scripts/toolkit-keep-this.cjs', "const note = 'Compact JSON keeps the new chat list short.';"],
    // A home thread that ran out of context is rebuilt (failure recovery); a hand-off to "the next one"
    // after a milestone; a restart that keeps its chat; separate statements stay separate.
    ['repo/contracts/claude-projects/web-controller-projects/reference/periodic-runs.md', '- A home thread that ran out of context is rebuilt this turn.'],
    ['skills/agent-cost-control/SKILL.md', '- A compaction alone never rotates a thread: it carries on with its summary. At a milestone the next one starts a fresh thread.'],
    ['repo/CONTROLLER.md', '- After a restart, the chat keeps its compaction summary.'],
    ['repo/scripts/toolkit-keep-this.cjs', "const a = 'Start a new chat';\nconst b = 'after this compaction';"],
    // A backtick in a regular expression opens no template, so code and comments after it stay apart;
    // JSON fields on their own lines stay apart.
    ['repo/scripts/toolkit-keep-this.cjs', "const fence = /`{3}/;\n// Rebuild the allow list from the config on every run.\nconst limit = 1;\n// Claude Code may compact the transcript later; the owed list is read from disk, not from it."],
    ['repo/contracts/hooks/hook-scope.json', '  "mark_note": "Starting or resuming a session rotates its mark.",\n  "clear_note": "Clear and compaction keep the run."'],
    // "Restart" as a noun or of something other than the chat; a lead-in sentence with its own trigger.
    ['repo/CONTROLLER.md', '- A session restart keeps the compaction summary.'],
    ['repo/CONTROLLER.md', '- A resume after a session restart and a compaction keep the session id.'],
    ['repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'If the bridge fails, it restarts and the chat keeps its compaction summary.'],
    ['repo/docs/TOOLKIT-LOCAL-BRIDGE.md', 'Clear and compaction keep the run. Each time a session resumes, its mark rotates.'],
    ['skills/agent-cost-control/SKILL.md', '- A compaction alone never rotates a thread: it carries on with its summary. Then, at a milestone, it hands off to a new thread.']]) {
    assert.deepEqual(compactionRotations(name => name === file ? `${readRule(name)}\n${line}\n` : readRule(name), [file]), [], line);
  }
});

// A joined run is one message: a run that grows past a few lines means the reader joined code or comments.
test('the compaction-rotation guard joins only short runs of script text', () => {
  const long = [];
  for (const file of scanned.code) for (const run of statements(readRule(file), file).joined) if (run.end - run.line + 1 > JOINED_LINES_LIMIT) long.push(`${file}:${run.line}-${run.end}`);
  assert.deepEqual(long, []);
});
