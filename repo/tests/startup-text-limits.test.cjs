'use strict';

// Toolkit's startup text against the real limits of the apps that load it (repo/tests/support/startup-text.cjs
// holds each limit with its source). No budget of Toolkit's own: owner records INT-TK421-1686 and
// INT-TK2068-1. A failure names the app, the part, its size and what it is made of.
const assert = require('node:assert/strict');
const test = require('node:test');
const startup = require('./support/startup-text.cjs');

const shipped = startup.load();
const problemsWith = change => startup.check(startup.measure(change(structuredClone(shipped))));
const longest = () => shipped.skills.reduce((most, skill) => (skill.description.length > most.description.length ? skill : most));

test('Toolkit\'s startup text and skill fields stay under every real app limit', () => {
  const problems = startup.check(startup.measure(shipped));
  assert.equal(problems.length, 0, `\n${problems.join('\n')}`);
  assert.ok(shipped.skills.length >= 20, `${shipped.skills.length} skills read`);
  assert.ok(shipped.governedRules.includes('\n\n# Toolkit-Governed Repository Rules'), 'the governed rules are read');
  for (const skill of shipped.skills) assert.ok(skill.description.length > 0, `${skill.folder} has a description`);
});

test('a part grown past its app limit fails, naming the app and the part', () => {
  const skill = longest().folder;
  const at = (input, edit) => { const found = input.skills.find(each => each.folder === skill); edit(found); return input; };
  const cases = [
    {
      name: 'the governed rules grow the session-start text past 95% of the 10,000 hook limit',
      change: input => ({ ...input, governedRules: `${input.governedRules}\n${'- A new governed rule line of a typical length.\n'.repeat(100)}` }),
      expect: [
        /^Claude Code: session-start text, ENABLED repository on a computer \(desktop app\) is [\d,]+ bytes, over 9,500 \(95% of the app's 10,000\); made of governed rules [\d,]+, ENABLED line [\d,]+, desktop asking line /,
        /^Codex: session-start text, ENABLED repository on a computer is [\d,]+ bytes, over 9,500 \(95% of the app's 10,000\); made of governed rules [\d,]+, ENABLED line [\d,]+\. /,
        /^Claude Code: session-start text, cloud session with one ENABLED repository is [\d,]+ bytes, over 9,500 .*; made of governed rules /,
      ],
    },
    {
      name: 'the global rules block grows the user CLAUDE.md past 95% of Claude Code\'s 40,000 warning',
      change: input => ({ ...input, globalBlock: `${input.globalBlock}\n${'- A new global rule line of a typical length here.\n'.repeat(220)}` }),
      expect: [/^Claude Code: user CLAUDE\.md with the global rules block is [\d,]+ characters, over 38,000 \(95% of the app's 40,000\); made of global rules block /],
    },
    {
      name: 'the global rules block grows the Codex instruction files past 95% of 65,536 bytes',
      change: input => ({ ...input, globalBlock: `${input.globalBlock}\n${'- A new global rule line.\n'.repeat(1000)}` }),
      expect: [
        /^Claude Code: user CLAUDE\.md with the global rules block is /,
        /^Codex: user AGENTS\.md and this repository's AGENTS\.md together, with CRLF is [\d,]+ bytes, over 62,259 \(95% of the app's 65,536\); made of global rules block /,
      ],
    },
    {
      name: 'this repository\'s AGENTS.md passes 95% of Claude Code\'s 40,000 warning',
      change: input => ({ ...input, rootAgents: `${input.rootAgents}${'x'.repeat(38001 - input.rootAgents.length)}` }),
      expect: [
        /^Claude Code: this repository's AGENTS\.md is 38,001 characters, over 38,000 /,
        /^Codex: user AGENTS\.md and this repository's AGENTS\.md together, with CRLF is [\d,]+ bytes, .*root AGENTS\.md 38,001/,
      ],
    },
    {
      name: 'a skill description one character past the 1,024 of the Claude apps and Codex\'s skill list',
      change: input => at(input, found => { found.description = 'd'.repeat(1025); }),
      expect: [new RegExp(`^Claude apps and Codex: skill description: ${skill} is 1,025 characters, over 1,024\\. `)],
    },
    {
      name: 'a when_to_use that takes a listing entry past Claude Code\'s 1,536',
      change: input => at(input, found => { found.whenToUse = 'w'.repeat(1536 - found.description.length); }),
      expect: [new RegExp(`^Claude Code: skill listing entry \\(description and when_to_use\\): ${skill} is 1,537 characters, over 1,536\\. `)],
    },
    {
      name: 'a skill name one character past 64',
      change: input => at(input, found => { found.name = 'n'.repeat(65); }),
      expect: [new RegExp(`^Claude apps and Codex: skill name: ${skill} is 65 characters, over 64\\. `)],
    },
    {
      name: 'an agents/openai.yaml display_name past Codex\'s 64',
      change: input => at(input, found => { found.displayName = 'D'.repeat(65); }),
      expect: [new RegExp(`^Codex: agents/openai\\.yaml display_name: ${skill} is 65 characters, over 64\\. `)],
    },
    {
      name: 'an agents/openai.yaml short_description and default_prompt past Codex\'s 1,024',
      change: input => at(input, found => { found.shortDescription = 's'.repeat(1025); found.defaultPrompt = 'p'.repeat(1025); }),
      expect: [
        new RegExp(`^Codex: agents/openai\\.yaml short_description: ${skill} is 1,025 characters, over 1,024\\. `),
        new RegExp(`^Codex: agents/openai\\.yaml default_prompt: ${skill} is 1,025 characters, over 1,024\\. `),
      ],
    },
  ];
  for (const { name, change, expect } of cases) {
    const problems = problemsWith(change);
    assert.equal(problems.length, expect.length, `${name}: ${JSON.stringify(problems)}`);
    expect.forEach((pattern, index) => assert.match(problems[index], pattern, name));
  }
});

test('a fixed field exactly at its app limit passes', () => {
  const skill = longest().folder;
  const problems = problemsWith(input => { const found = input.skills.find(each => each.folder === skill); found.description = 'd'.repeat(1024); found.name = 'n'.repeat(64); found.shortDescription = 's'.repeat(1024); return input; });
  assert.deepEqual(problems, []);
});

test('the session-start text is measured as the hooks send it', () => {
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  const hook = require('../scripts/toolkit-governance-hook.cjs');
  // Every session gets the rules with their version header (governedRulesCopy), not the bare file.
  assert.equal(shipped.governedRules, gate.governedRulesCopy().text);
  assert.match(shipped.governedRules, /^Toolkit-governed rules \(Toolkit \d+\.\d+\.\d+; /);
  // The ENABLED line measured is the longest one decidedLine words: no other ENABLED state is longer.
  const others = [
    { state: 'ENABLED', notes: [] },
    { state: 'ENABLED', governed_effects_hold: true, notes: [] },
    { state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: 'refresh-busy' } },
    { state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: 'cache-unwritable', fetched_at: new Date(Date.now() - 119 * 60000).toISOString() } },
    { state: 'ENABLED', notes: ['could-not-check-governance'], merged: { refresh_error: 'SOME_CODE' } },
  ];
  for (const state of others) {
    const line = gate.decidedLine(state);
    assert.ok(Buffer.byteLength(shipped.enabledLine) >= Buffer.byteLength(line), `measured ENABLED line is shorter than: ${line}`);
  }
  // Only the Claude Code hook adds the desktop asking line; Codex gets the governance text alone.
  const parts = startup.measure(shipped);
  const claude = parts.find(part => part.host === 'Claude Code' && /^session-start text, ENABLED repository on a computer/.test(part.part));
  const codex = parts.find(part => part.host === 'Codex' && /^session-start text, ENABLED repository on a computer/.test(part.part));
  assert.ok(claude && codex, 'one computer session-start row for each app');
  assert.equal(claude.text, [shipped.enabledLine, shipped.governedRules, hook.ASKING_LINE].join('\n\n'));
  assert.equal(codex.text, [shipped.enabledLine, shipped.governedRules].join('\n\n'));
});

test('the typical user section is about the size of a real one', () => {
  // Both instruction-file checks hold this section beside Toolkit's block; a smaller one would loosen them unseen.
  assert.ok(Buffer.byteLength(startup.USER_SECTION.replace(/\n/g, '\r\n'), 'utf8') >= 4900, 'the user section is realistic');
});

test('the Codex limit is the one setup raises project_doc_max_bytes to', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'toolkit-global-rules.cjs'), 'utf8');
  assert.match(source, new RegExp(`const DOC_LIMIT_TARGET = ${startup.LIMITS.codexAgentsFiles};`));
});

test('a skill description is read as the apps show it', () => {
  const skill = description => `---\nname: example\ndescription: ${description}\n---\n\n# Example\n`;
  assert.equal(startup.frontmatterField(skill('"Use for: quoted text."'), 'description'), 'Use for: quoted text.');
  assert.equal(startup.frontmatterField(skill('>\n  First line\n  second line.'), 'description'), 'First line second line.');
  assert.equal(startup.frontmatterField(skill('Plain.').replace(/\n/g, '\r\n'), 'description'), 'Plain.');
  assert.equal(startup.frontmatterField(skill('Plain.'), 'when_to_use'), '');
});
