'use strict';

// Decision tags in the lookup come from the repository's own programme file, never from Toolkit's code,
// and a repository with none is searched and linked just as well.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { commitFixture, makeGoverned, recordAbsent, recordMerged } = require('./toolkit-governed-fixture-support.cjs');
const { LookupWorld, REPOSITORY, rawFixture } = require('./support/lookup-world.cjs');
const { RecordNames } = require('../scripts/toolkit-lookup-names.cjs');
const { RecordFinder } = require('../scripts/toolkit-lookup-finder.cjs');
const { CommitSource, DocumentSource, sectionsOf } = require('../scripts/toolkit-lookup-sources.cjs');
const { contextOf } = require('../scripts/toolkit-lookup.cjs');

function worldOf(t, options) {
  const world = new LookupWorld(options);
  t.after(() => world.close());
  return world;
}

test('the same records under another prefix give the same answers', async t => {
  const answers = [];
  // Another shape of the same length, made of no word a question holds: only the programme file tells them apart.
  for (const start of ['INT-TK', 'ZQ/DR.']) {
    const { fixture, issues, comments } = rawFixture('questions.json', text => text.replaceAll('INT-TK', start));
    const world = worldOf(t, { issues, comments, parents: fixture.parents, now: fixture.now });
    const finder = new RecordFinder({ names: world.names, set: await world.records(), nowMs: world.now });
    const tagged = new Map();
    answers.push(fixture.questions.map(([question, answer]) => finder.closest(question).map(hit => {
      tagged.set(hit.record.tag, true);
      return `${hit.record.key}${hit.record.tag === answer ? ' ANSWER' : ''}`;
    })));
    assert.ok([...tagged.keys()].filter(Boolean).every(tag => tag.startsWith(start)) && tagged.size > 10);
  }
  assert.deepEqual(answers[1], answers[0]);
});

test('a task has a tag of its own only where the prefix carries the parent\'s number, and only on that task', () => {
  const names = new RecordNames({ parents: [{ issue: 12, record_prefix: 'INT-FX12-' }] });
  assert.equal(names.opening('INT-FX12-4 OWNER-DECISION: a', 30), 'INT-FX12-4', 'the parent\'s tag, on any task');
  assert.equal(names.opening('**INT-FX30-2** DECISION: b', 30), 'INT-FX30-2');
  assert.equal(names.opening('INT-FX30-2 DECISION: b', 31), null, 'on another task it is ordinary words');
  assert.deepEqual(names.named('see INT-FX30-2, INT-FX12-4 and XINT-FX12-5 or INT-FX12-6a'), ['INT-FX30-2', 'INT-FX12-4']);
  for (const prefix of ['DEC-', 'RULE-112-']) {
    const other = new RecordNames({ parents: [{ issue: 12, record_prefix: prefix }] });
    assert.equal(other.opening(`${prefix}7 c`, 30), `${prefix}7`);
    assert.equal(other.opening('DEC30-1 c', 30), null);
    assert.equal(other.opening('RULE-30-1 c', 30), null);
  }
  assert.deepEqual(new RecordNames({ parents: [{ issue: 12, record_prefix: 'A+B(' }] }).named('A+B(3 and AAB(3'), ['A+B(3'], 'a prefix is plain text, never a pattern');
});

test('with no tags the closest tasks and pull requests are found and linked by GitHub\'s own numbers', async t => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/toolkit-lookup/no-tags.json'), 'utf8'));
  const world = worldOf(t, { issues: fixture.issues, now: fixture.now });
  const finder = new RecordFinder({ names: world.names, set: await world.records(), nowMs: world.now });
  const missed = fixture.questions.filter(([question, answers]) => !finder.closest(question).slice(0, 5).some(hit => answers.includes(hit.record.number))).map(([question]) => question);
  const found = fixture.questions.length - missed.length;
  t.diagnostic(`${found} of ${fixture.questions.length} in the first five; missed: ${missed.join(' | ')}`);
  assert.ok(found >= 0.7 * fixture.questions.length, `${found} of ${fixture.questions.length}`);
  const { code, text } = await world.command('--find', 'timeout for each attempt');
  assert.equal(code, 0);
  assert.match(text, /^- PR #9, closed, 22 Feb 2026: Count the timeout per attempt, add totalTimeout pull\/9; mentions #8$/m);
  assert.doesNotMatch(text, /\btags?\b|No record found/i);
  assert.match((await world.command('--name', '#8')).text, /Named by:\n- PR #9/);
});

test('a ticket key from another tracker finds the pull requests that carry it', async t => {
  const pulls = [[101, 'CSV-288: Fix delimiter of several characters'], [102, 'CSV-196: Track the byte position of a record'], [103, '[CSV-288] Delimiter with a shared first letter'], [104, 'Bump plugins'], [105, 'CSV-28: Trailing delimiter'], [106, 'CSV-304: Header comments']];
  const world = worldOf(t, { issues: pulls.map(([number, title]) => ({ number, title, pull: true, merged: true, association: 'CONTRIBUTOR', body: 'Adds tests.' })) });
  const { text } = await world.command('--find', 'CSV-288');
  assert.deepEqual([...text.matchAll(/^- PR #(\d+)/gm)].slice(0, 2).map(match => match[1]).sort(), ['101', '103'], text);
});

test('documents with one name in two folders are linked by path and line, and unfinished ones are left out', async t => {
  const world = worldOf(t);
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(world.directory, file)), { recursive: true }); fs.writeFileSync(path.join(world.directory, file), text); };
  write('billing/README.md', '# Billing\n\nIntro.\n\n## Rounding\n\nAmounts are rounded per line, half up.\n');
  write('reports/README.md', '# Reports\n\n```\n## Rounding in code is no heading\n```\n\n## Rounding\n\nTotals are rounded once, at the end.\n');
  write('CHANGELOG.md', '## Rounding\n\nRounding changed.\n');
  execFileSync('git', ['init', '--quiet', world.directory], { windowsHide: true });
  commitFixture(world.directory);
  write('draft/README.md', '## Rounding\n\nA private draft about rounding.\n');
  world.extras = [new DocumentSource({ root: world.directory }), new CommitSource({ root: world.directory })];
  const { text } = await world.command('--find', 'how are amounts and totals rounded');
  assert.match(text, /^- Document section: Rounding billing\/README\.md:5$/m);
  assert.match(text, /^- Document section: Rounding reports\/README\.md:7$/m);
  assert.doesNotMatch(text, /draft|CHANGELOG/);
});

test('headings are read in one pass, with their closing marks left out', () => {
  assert.deepEqual(sectionsOf('a.md', 'Opening.\n# One #\ntext\n## Two ## \nmore\n### Three # four\nlast').map(({ title, path: place }) => [title, place]), [['a.md', 'a.md:1'], ['One', 'a.md:2'], ['Two', 'a.md:4'], ['Three # four', 'a.md:6']]);
  const started = performance.now();
  sectionsOf('a.md', `# a${' #'.repeat(200000)}b\ntext`);
  assert.ok(performance.now() - started < 5000, 'one endless heading does not hold the search');
});

test('the tags in use are read from the merged programme file, and an unreadable one is said', async t => {
  const world = worldOf(t);
  const repo = path.join(world.directory, 'work');
  makeGoverned(repo, 'lookup-names');
  const binding = JSON.parse(fs.readFileSync(path.join(repo, '.github', 'toolkit-programme.json'), 'utf8'));
  const prefixOf = value => (value.parents ? value.parents[0].record_prefix : value.record_prefix);
  assert.deepEqual(contextOf(repo).names.named(`${prefixOf(binding)}3`), [`${prefixOf(binding)}3`]);
  const renamed = JSON.stringify(binding).replaceAll(JSON.stringify(prefixOf(binding)), '"HOUSE-"');
  recordMerged(repo, { text: renamed });
  assert.deepEqual(contextOf(repo).names.named('HOUSE-3'), ['HOUSE-3']);
  assert.equal(contextOf(repo).governed, true);
  recordMerged(repo, { text: '{ "schema": "toolkit.programme-binding.v2", ' });
  const context = contextOf(repo);
  assert.equal(context.governed, false);
  assert.equal(context.names.inUse, false);
  world.names = context.names;
  world.context = { ...context, repository: REPOSITORY };
  world.add({ id: 7, issue: 1, body: 'HOUSE-3 OWNER-DECISION: paint it blue' });
  const { text } = await world.command('--find', 'what colour do we paint it');
  assert.match(text, /^- Comment on #1, .*paint it blue/m);
  assert.match(text, /^Decision tags were not used: the programme file could not be read\. Records are linked by GitHub's own links only\.$/m);
  const other = path.join(world.directory, 'other');
  makeGoverned(other, 'lookup-off', { enable: false });
  execFileSync('git', ['init', '--quiet', other], { windowsHide: true });
  recordAbsent(other);
  assert.deepEqual([contextOf(other).governed, contextOf(other).names.inUse, contextOf(other).names.reason, contextOf(other).problem], [false, false, null, undefined]);
  assert.match(contextOf(world.directory).problem, /not in a Git repository/);
});
