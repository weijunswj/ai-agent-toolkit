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
  assert.ok(shipped.governedRules.startsWith('# Toolkit-Governed Repository Rules'), 'the governed rules are read');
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
        /^Claude Code and Codex: session-start text, ENABLED repository on a computer \(desktop app\) is [\d,]+ bytes, over 9,500 \(95% of the app's 10,000\); made of governed rules [\d,]+, ENABLED line/,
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
      name: 'a skill description one character past the Claude apps\' 1,024',
      change: input => at(input, found => { found.description = 'd'.repeat(1025); }),
      expect: [new RegExp(`^Claude apps: skill description: ${skill} is 1,025 characters, over 1,024\\. `)],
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
