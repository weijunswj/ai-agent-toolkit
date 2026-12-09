'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');

// Every text input is normalised (BOM and CRLF/CR) before extraction or comparison,
// so Windows checkouts with core.autocrlf=true read the same content as LF checkouts.
const normalise = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const rawRead = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const lfRead = (relative) => rawRead(relative).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); // independent of normalise()
const windowsRead = (relative) => `\uFEFF${lfRead(relative).replace(/\n/g, '\r\n')}`;
const readers = { checkout: rawRead, lf: lfRead, windows: windowsRead };

// The governed rules carry the gate-specific half of the rule.
const GOVERNED_COPIES = Object.freeze([
  'repo/contracts/agent-rules/toolkit-governed-rules.md',
  'AGENTS.md'
]);
const N8N_PREFIXED_DERIVATIVES = Object.freeze([
  'skills/n8n-environment-setup/references/n8n-safety-rules.md'
]);
const EXCEPTION_FIELDS = Object.freeze(['consumer', 'owner', 'necessity', 'removal']);

// Retained exceptions follow the shared rule: current consumer, owner, present necessity and
// removal condition. A stale entry fails the suite so it is removed with its last use.
const LABEL_EXCEPTIONS = Object.freeze([]);

// Internal programme/version codes such as N5 or V3 are unexplained unless a parenthetical of
// at least two words follows them. Toolkit gate names G0/G1/G2 are deliberately not matched.
const PRODUCT_LABEL = /\b([NV]\d+)\b(?!\s*\([^()\s]+(?:\s+[^()\s]+)+\))/g;
const unexplainedLabels = (text) => [...normalise(String(text || '')).matchAll(PRODUCT_LABEL)].map((match) => match[1]);

function frontmatterFields(text) {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(normalise(text));
  const fields = {};
  for (const line of block ? block[1].split('\n') : []) {
    const match = /^(name|description):\s*(.*)$/.exec(line);
    if (match) fields[match[1]] = match[2].trim();
  }
  return fields;
}

function skillFindings(file, text, exceptions = LABEL_EXCEPTIONS) {
  const findings = [];
  const fields = frontmatterFields(text);
  for (const field of ['name', 'description']) {
    if (!fields[field]) findings.push(`${file}: missing ${field}`);
    for (const token of unexplainedLabels(fields[field])) {
      const excepted = exceptions.some((entry) => entry.file === file && entry.field === field && entry.token === token);
      if (!excepted) findings.push(`${file}: unexplained ${token} in ${field}`);
    }
  }
  return findings;
}

const publishedSkills = () => fs.readdirSync(path.join(root, 'skills'))
  .map((name) => `skills/${name}/SKILL.md`)
  .filter((file) => fs.existsSync(path.join(root, file)));
function checkDefaultRules(load) {
  const source = normalise(load('repo/contracts/agent-rules/global-rules.md'));
  const law = source.split('## Human-readable Work\n')[1]?.split('\n## ')[0] || '';
  assert.match(law, /New or changed human-facing work/);
  for (const item of ['labels', 'errors', 'documents', 'n8n', 'historical receipts', 'not internal programme, release or run labels', 'misleading text is a real defect']) assert.ok(law.includes(item), item);
  assert.match(law, /retained unclear label names its consumer, owner, need and removal condition/);
  // The gate review duties are gate mechanics, so they sit in the gate rules every gate session reads.
  const gate = normalise(load('repo/contracts/agent-rules/gate-rules.md'));
  assert.match(gate, /G1 checks the actual user or operator surface for clarity during validation and UAT, and G2 treats unsafe or misleading text as a real finding/);
  assert.match(gate, /Gate names `G0`, `G1` and `G2` are fine where the reader needs them/);
}

function checkController(load) {
  const controller = normalise(load('repo/controller/gates.md'));
  assert.equal(controller.includes('## Historical compatibility reference'), false);
  const active = controller;
  assert.match(active, /### Human-readable product and operational text/);
  assert.match(active, /n8n include a meaningful workflow name/);
  assert.match(active, /G0.*G1.*G2.*remain valid/);
  assert.match(active, /retained exception .* current consumer, accountable owner, present behavioural necessity and removal condition/);
  const standard = normalise(load('repo/docs/PROJECT-MODULE-STANDARD.md'));
  assert.match(standard, /Human-facing quality standard/);
  assert.match(standard, /human-readable-deliverables/);
}

function checkN8nRules(load) {
  const n8nSource = `${normalise(load('repo/contracts/agent-rules/n8n-safety-rules.md')).trimEnd()}\n`;
  for (const item of ['Human-readable workflow presentation is mandatory', 'business-purpose name', 'major nodes', 'when the workflow starts', 'input/source', 'results are sent or written', 'duplicates, retries and errors', 'manual recovery/owner', 'expression and connection references', 'G0, G1 and G2', 'current consumer', 'removal condition']) assert.ok(n8nSource.includes(item), item);
  const direct = normalise(load('skills/n8n-safety-router/n8n-safety-rules.md'));
  assert.equal(direct, n8nSource);
  for (const file of N8N_PREFIXED_DERIVATIVES) {
    const derivative = normalise(load(file));
    assert.ok(derivative.endsWith(direct), file);
    assert.match(derivative.slice(0, -direct.length), /n8n Safety Rules Cross-Product Reference/);
  }
}

for (const [label, load] of Object.entries(readers)) {
  test(`${label} input: default rules require readable work, valid gate names and exception records`, () => checkDefaultRules(load));
  test(`${label} input: controller and skill standard carry the same quality floor`, () => checkController(load));
  test(`${label} input: n8n rules and every derivative match the canonical source`, () => checkN8nRules(load));
  test(`${label} input: published skill frontmatter passes`, () => {
    for (const file of publishedSkills()) assert.deepEqual(skillFindings(file, load(file)), [], file);
  });
}

test('raw Windows input breaks unnormalised extraction, which the shared normaliser repairs', () => {
  const windows = windowsRead('repo/contracts/agent-rules/global-rules.md');
  assert.equal(windows.split('## Human-readable Work\n').length, 1);
  assert.notEqual(windowsRead('skills/n8n-safety-router/n8n-safety-rules.md'), lfRead('skills/n8n-safety-router/n8n-safety-rules.md'));
  assert.equal(normalise(windows), lfRead('repo/contracts/agent-rules/global-rules.md'));
});

test('skill frontmatter rejects unexplained programme labels and keeps gate names and explained codes', () => {
  const skill = (description) => `---\nname: example-skill\ndescription: ${description}\n---\n# Example\n`;
  assert.deepEqual(skillFindings('skills/example/SKILL.md', skill('Run the V3 intake helper.')), ['skills/example/SKILL.md: unexplained V3 in description']);
  assert.deepEqual(skillFindings('skills/example/SKILL.md', skill('Prepare N5 reconciliation.')), ['skills/example/SKILL.md: unexplained N5 in description']);
  assert.deepEqual(skillFindings('skills/example/SKILL.md', '---\nname: v3-helper\n---\n'), ['skills/example/SKILL.md: missing description']);
  assert.deepEqual(skillFindings('skills/example/SKILL.md', skill('Use during G0 discovery, G1 build and G2 review.')), []);
  assert.deepEqual(skillFindings('skills/example/SKILL.md', skill('Migrate V3 (the third contract generation) records.')), []);
  assert.deepEqual(skillFindings('skills/example/SKILL.md', `\uFEFF${skill('Plain description.').replace(/\n/g, '\r\n')}`), []);
});

test('label exceptions are complete, narrow and not stale', () => {
  for (const entry of LABEL_EXCEPTIONS) {
    for (const field of EXCEPTION_FIELDS) assert.ok(String(entry[field] || '').trim().length > 20, `${entry.file} ${field}`);
    const fields = frontmatterFields(rawRead(entry.file));
    assert.ok(unexplainedLabels(fields[entry.field]).includes(entry.token), `stale exception: ${entry.file} ${entry.token}`);
    assert.deepEqual(skillFindings(entry.file, rawRead(entry.file), []), [`${entry.file}: unexplained ${entry.token} in ${entry.field}`]);
  }
  const elsewhere = `---\nname: other-skill\ndescription: Do not route N5 programme reconciliation.\n---\n`;
  assert.deepEqual(skillFindings('skills/other-skill/SKILL.md', elsewhere), ['skills/other-skill/SKILL.md: unexplained N5 in description']);
});
