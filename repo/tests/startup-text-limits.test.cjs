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
      name: 'the governed rules grow every hook text that carries them past 95% of the 10,000 hook limit',
      change: input => {
        const grown = `${input.governedRules}\n${'- A new governed rule line of a typical length.\n'.repeat(100)}`;
        const sessions = input.sessions.map(session => ({ ...session, text: session.text.replace(input.governedRules, grown), pieces: session.pieces.map(([name, text]) => [name, name === 'governed rules' ? grown : text]) }));
        return { ...input, governedRules: grown, sessions };
      },
      expect: [
        /^Claude Code: session start after a compaction, ENABLED repository on a computer \(desktop app\) is [\d,]+ bytes, over 9,500 \(95% of the app's 10,000\); made of governed rules [\d,]+, ENABLED line [\d,]+, stale-copy line [\d,]+, catch-up line [\d,]+, slow-CI line [\d,]+, desktop asking line [\d,]+, other text [\d,]+\. /,
        /^Claude Code: session start after a compaction in a chat a scheduled task started, ENABLED repository on a computer \(desktop app\) is [\d,]+ bytes, over 9,500 .*desktop asking line [\d,]+, scheduled chat line [\d,]+, other text /,
        /^Claude Code: first message of a chat, ENABLED repository on a computer \(the governed rules\) is [\d,]+ bytes, over 9,500 .*; made of governed rules /,
        /^Claude Code: message after Toolkit moved during the chat .* is [\d,]+ bytes, over 9,500 .*; made of governed rules [\d,]+, stale-copy line /,
        /^Claude Code: session start, cloud session with one ENABLED repository is [\d,]+ bytes, over 9,500 .*; made of governed rules [\d,]+, ENABLED line \(age recorded\) [\d,]+, stale-copy line [\d,]+, cloud line /,
        /^Codex: session start, ENABLED repository on a computer \(whole output\) is [\d,]+ bytes, over 9,500 .*; made of governed rules [\d,]+, ENABLED line [\d,]+, stale-copy line [\d,]+, catch-up line [\d,]+, slow-CI line [\d,]+, Codex bridge warning [\d,]+, permissions line [\d,]+, other text [\d,]+\. /,
        /^Codex: session start with held global rules and an update that needs action, ENABLED repository on a computer \(whole output\) is [\d,]+ bytes, over 9,500 .*; made of governed rules [\d,]+, .*, permissions line [\d,]+, held global rules line [\d,]+, update problem line \(Codex\) [\d,]+, other text [\d,]+\. /,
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
        /^Codex: user AGENTS\.md and this repository's AGENTS\.md together, with CRLF is [\d,]+ bytes, .*root AGENTS\.md 38,\d{3}, /,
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
    // What a failure says it is made of adds up to its size: the named pieces and the other text.
    for (const problem of problems.filter(each => each.includes('; made of '))) {
      const [, size] = problem.match(/ is ([\d,]+) /);
      const sizes = problem.split('; made of ')[1].replace(/\. Shorten it.*$/, '').split(', ').map(each => Number(each.match(/([\d,]+)$/)[1].replace(/,/g, '')));
      assert.equal(sizes.reduce((sum, each) => sum + each, 0), Number(size.replace(/,/g, '')), problem);
    }
  }
});

// A line the check does not know of shows as other text: the failure says how much of the size no
// named piece accounts for.
test('a new line in a session text fails, its size shown as other text', () => {
  const extra = `New line. ${'x'.repeat(390)}`;
  const problems = problemsWith(input => ({ ...input, sessions: input.sessions.map((session, index) => (index === 0 ? { ...session, text: `${session.text}${extra}\n` } : session)) }));
  assert.equal(problems.length, 1, JSON.stringify(problems));
  const other = Number(problems[0].match(/, other text ([\d,]+)\. /)[1].replace(/,/g, ''));
  assert.ok(other >= 401, problems[0]);
});

test('a fixed field exactly at its app limit passes', () => {
  const skill = longest().folder;
  const problems = problemsWith(input => { const found = input.skills.find(each => each.folder === skill); found.description = 'd'.repeat(1024); found.name = 'n'.repeat(64); found.shortDescription = 's'.repeat(1024); return input; });
  assert.deepEqual(problems, []);
});

// Each hook text is what its entry point sent (sessionTexts), not text put together here: each line the
// entry point adds that the check drives is in it, at its longest.
test('the session text is what the entry points send, with each driven line in it at its longest', () => {
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  const byPart = Object.fromEntries(shipped.sessions.map(session => [`${session.host}: ${session.part}`, session]));
  const names = key => (byPart[key] || assert.fail(`no session text for ${key}: ${Object.keys(byPart).join('; ')}`)).pieces.map(([name]) => name);
  const all = ['governed rules', 'ENABLED line', 'stale-copy line', 'catch-up line', 'slow-CI line'];
  assert.deepEqual(names('Claude Code: session start after a compaction, ENABLED repository on a computer (desktop app)'), [...all, 'desktop asking line']);
  assert.deepEqual(names('Claude Code: session start after a compaction in a chat a scheduled task started, ENABLED repository on a computer (desktop app)'), [...all.filter(name => name !== 'slow-CI line'), 'desktop asking line', 'scheduled chat line'], 'the slow-CI line is for chats the owner started');
  assert.deepEqual(names('Claude Code: session start of a new chat, ENABLED repository on a computer (desktop app)'), ['ENABLED line (rules with the message)', 'stale-copy line', 'catch-up line', 'slow-CI line', 'desktop asking line']);
  assert.deepEqual(names('Claude Code: first message of a chat, ENABLED repository on a computer (the governed rules)'), ['governed rules', 'ENABLED line']);
  assert.deepEqual(names('Claude Code: message after Toolkit moved during the chat (the governed rules again, with the stale-copy notes)'), ['governed rules', 'stale-copy line']);
  assert.deepEqual(names('Claude Code: session start, cloud session with one ENABLED repository'), ['governed rules', 'ENABLED line (age recorded)', 'stale-copy line', 'cloud line']);
  assert.deepEqual(names('Codex: session start, ENABLED repository on a computer (whole output)'), [...all, 'Codex bridge warning', 'permissions line']);
  assert.deepEqual(names('Claude Code: session start, the bridge hook\'s own output with an update that needs action'), ['update problem line']);
  assert.deepEqual(names('Codex: session start with held global rules and an update that needs action, ENABLED repository on a computer (whole output)'), [...all, 'permissions line', 'held global rules line', 'update problem line (Codex)']);
  // Every session gets the rules with their version header (governedRulesCopy), not the bare file.
  assert.equal(shipped.governedRules, gate.governedRulesCopy().text);
  assert.match(shipped.governedRules, /^Toolkit-governed rules \(Toolkit \d+\.\d+\.\d+; /);
  // The ENABLED line is the longest one decidedLine words: no other ENABLED state is longer.
  const enabled = shipped.sessions[0].pieces.find(([name]) => name === 'ENABLED line')[1];
  const others = [
    { state: 'ENABLED', notes: [] },
    { state: 'ENABLED', governed_effects_hold: true, notes: [] },
    { state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: 'refresh-busy' } },
    { state: 'ENABLED', notes: ['last-refresh-failed'], merged: { refresh_error: 'cache-unwritable', fetched_at: new Date(Date.now() - 119 * 60000).toISOString() } },
    { state: 'ENABLED', notes: ['could-not-check-governance'], merged: { refresh_error: 'SOME_CODE' } },
  ];
  for (const state of others) assert.ok(Buffer.byteLength(enabled) >= Buffer.byteLength(gate.decidedLine(state)), `measured ENABLED line is shorter than: ${gate.decidedLine(state)}`);
  // The stale-copy line names every copy a refresh changes, the catch-up line is its longest wording,
  // and the slow-CI line names three findings.
  const piece = name => shipped.sessions[0].pieces.find(([each]) => each === name)[1];
  assert.equal((piece('stale-copy line').match(/\(edited by hand\)/g) || []).length >= 5, true, piece('stale-copy line'));
  assert.match(piece('catch-up line'), / was not moved: uncommitted changes\. The agent lists the changed files/);
  assert.equal(piece('slow-CI line').split('; ').length >= 3, true, piece('slow-CI line'));
  // The bridge's lines are measured at the limits the bridge sets them, and the longest ones met come close: a
  // limit far above every real line would take room from the rules for nothing.
  const { GLOBAL_RULES_LINE_LIMIT, UPDATE_LINE_LIMIT } = require('../scripts/toolkit-local-bridge.cjs');
  const bridgeLine = name => shipped.sessions.flatMap(session => session.pieces).find(([each]) => each === name)[1];
  const update = /^Toolkit: action needed \(99999 session starts in a row since 2026-12-01\): .* This start ran out of time before it could check that again\. .*Update report: toolkit-update-20261222-000000-99\.md in the Toolkit update-report folder\. Tell the owner before other work\.$/;
  for (const [name, limit, words] of [
    ['update problem line', UPDATE_LINE_LIMIT, update], ['update problem line (Codex)', UPDATE_LINE_LIMIT, update],
    ['held global rules line', GLOBAL_RULES_LINE_LIMIT, /^Toolkit global rules: Codex .*: held, .*More in `setup toolkit`\.$/],
  ]) {
    const line = bridgeLine(name);
    assert.equal(Buffer.byteLength(line, 'utf8'), limit, name);
    assert.match(line.trimEnd(), words);
    assert.ok(line.trimEnd().length > limit - 20, `${name}: ${line.trimEnd().length} of ${limit}`);
  }
  // Claude Code's session start never sends the out-of-date permissions line; Codex's does.
  for (const session of shipped.sessions) assert.equal(/Toolkit permissions: /.test(session.text), session.host === 'Codex', `${session.host}: ${session.part}`);
});

// Every line the senders can word is listed (SENT_LINES), and every entry is a line they still word: a
// new line fails here until it is driven or named, so the notes stay exact as the code changes.
test('every line the senders can send has an entry, and every entry is one they send', () => {
  const found = startup.sentLines();
  assert.ok(found.length >= 60, `${found.length} lines found`);
  const used = new Set();
  for (const line of found) {
    const entry = startup.entryFor(line);
    assert.ok(entry, `${line.file} ${line.fn} can send a line with no entry in SENT_LINES; drive it in sessionTexts or name it in NOT_CHECKED: ${line.text.slice(0, 120)}`);
    used.add(entry);
    if (entry.guard) assert.ok(line.guard.includes(entry.guard), `${entry.fn} ${entry.opens}: printed under ${line.guard || 'no condition'}, not ${entry.guard}`);
  }
  for (const entry of startup.SENT_LINES) assert.ok(used.has(entry), `no longer sent, remove the entry: ${entry.file} ${entry.fn} ${entry.opens}`);
});

// Each listed line is measured, named in the notes, or one the session text never gets, with why.
test('each listed line is driven, named in the notes, or kept out with a reason', () => {
  const notes = startup.NOT_CHECKED.join('\n');
  // A text holds a driven line's opening words when it holds their fixed parts in order (each ${} is a value).
  const holds = (text, opens) => { let at = 0; return opens.split('${}').every(part => { const found = text.indexOf(part, at); at = found + part.length; return found >= 0; }); };
  for (const entry of startup.SENT_LINES) {
    if (entry.how === 'named') assert.ok(notes.includes(entry.name), `NOT_CHECKED does not name ${entry.name}`);
    else if (entry.how === 'driven') assert.ok(shipped.sessions.some(session => holds(session.text, entry.opens)), `no session text holds the driven line ${entry.opens}`);
    else assert.ok(entry.how === 'other' && entry.why, `${entry.fn} ${entry.opens}: driven, named or other with a reason`);
  }
  // The lines the notes once left out are named now.
  for (const name of [/the settings-drift line/, /default-branch protection cannot be confirmed because of workflow files/, /GitHub refused to start a workflow/, /rows that could not be read/, /the sync complete line, after it wrote an update report/]) assert.match(notes, name);
  // Measured, so not listed as left out: the catch-up, slow-CI and permissions lines.
  assert.doesNotMatch(notes, /catch-up line that leads|slow-CI line|out-of-date permissions line, joined whole/);
  // Claude Code's start never sends the permissions line, and its notes say so instead of listing it.
  assert.match(notes, /Claude Code's session start never sends the out-of-date permissions line/);
  // The bridge note says which copies print what.
  assert.match(notes, /The installed plugin's bridge prints these lines, each only in its case: /);
  assert.match(notes, /A copy that is not the installed plugin prints its own lines: /);
  // The update problem line has a limit and is measured at it, so nothing can make it longer.
  assert.doesNotMatch(notes, /one line while an update waits or needs action/);
  assert.match(notes, /only the update problem line has a limit of its own, and it is measured alone, at that limit/);
  assert.match(notes, /on held global rules and on that problem, each at its own limit, are measured in its place/);
  // The Codex skill list budget note is whole: a configured max_context_tokens replaces the window.
  assert.match(notes, /Codex skill list total: 2% of the context window .*, or 8,000 characters when the window is not known; a configured max_context_tokens replaces the context window in that 2%/);
});

// The named pieces are whole: what no piece accounts for is the separators and a few fixed words, so a
// piece found only in part would leave its rest here.
test('what the named pieces leave over is separators and fixed words', () => {
  const fixed = ['Toolkit changed in this chat from ', 'Repositories in this session:', '- example-owner/', 'The Toolkit-governed rules below bind only '];
  for (const session of shipped.sessions) {
    for (const line of startup.leftOver(session.text, session.pieces).split('\n').map(each => each.trim()).filter(Boolean)) {
      assert.ok(fixed.some(words => line.startsWith(words)), `${session.host}: ${session.part}: text no piece accounts for: ${line.slice(0, 120)}`);
    }
  }
});

// The paths the lines print are fixed, so the size is the same on every computer.
test('no session text names a folder of this computer', () => {
  const os = require('node:os');
  const places = [os.tmpdir(), os.homedir()].flatMap(place => [place, place.replace(/\\/g, '/')]);
  for (const session of shipped.sessions) for (const place of places) assert.ok(!session.text.includes(place), `${session.host}: ${session.part} names ${place}`);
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
